/// <reference types="@cloudflare/workers-types" />
/** API 层（R26 阶段 1）：用 Hono 统一承载 API 入口、中间件与显式路由。
 *  设计约束：
 *  1. 业务 handler（handleApi）暂保持原样，未显式注册的路由全部由兼容兜底接管，契约零变更；
 *  2. 原 fetch 中的建表兜底 / 用户解析 / 写后失效 / 错误兜底集中为中间件，单一职责；
 *  3. 显式路由逐步从 handleApi 迁移，先迁健康检查、公开读取与登录态相关低风险路由。
 */
import { Hono } from "hono";
import {
  currentUser, parseCookies, clearSessionCookie,
} from "./auth";
import { json, anonCache, isAdmin } from "./util";
import { getSettings, listTags } from "./db";
import { purgeEdgeCache } from "./cache";
import { handleApi, type Env } from "./worker";

type ApiBindings = { Bindings: Env; Variables: { user: any; schemaReady: boolean } };

let schema2faReady = false;

/** 兜底建表（幂等）：与迁移 0012/0013/0014/0015 等价，避免迁移未 apply 时接口失败。 */
async function ensureSchema(env: Env): Promise<void> {
  if (!schema2faReady) {
    try {
      const cols = await env.DB.prepare("PRAGMA table_info(users)").all() as any;
      const names = new Set((cols.results || []).map((c: any) => String(c.name)));
      if (!names.has("totp_secret")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
      if (!names.has("totp_enabled")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
      if (!names.has("totp_backups")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_backups TEXT NOT NULL DEFAULT '[]'");
      await env.DB.exec("CREATE TABLE IF NOT EXISTS login_2fa_challenges (challenge TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_2fa_exp ON login_2fa_challenges (expires_at);");
      schema2faReady = true;
    } catch {}
  }
  try { await env.DB.exec("CREATE TABLE IF NOT EXISTS views_daily (day TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0)"); } catch {}
  try { await env.DB.exec("CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, locked_until INTEGER)"); } catch {}
  try {
    await env.DB.exec(
      "CREATE TABLE IF NOT EXISTS post_revisions (id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', status TEXT, actor TEXT, note TEXT, created_at INTEGER NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_rev_post ON post_revisions (post_id, created_at DESC);" +
      "CREATE TABLE IF NOT EXISTS search_log (id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_search_kw ON search_log (keyword, created_at DESC);" +
      "CREATE TABLE IF NOT EXISTS tag_aliases (alias TEXT PRIMARY KEY, target TEXT NOT NULL, created_at INTEGER NOT NULL);"
    );
  } catch {}
  try {
    await env.DB.exec(
      "CREATE TABLE IF NOT EXISTS visit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, ts INTEGER NOT NULL, slug TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT 'desktop', source TEXT NOT NULL DEFAULT 'direct', referer TEXT NOT NULL DEFAULT '', visitor TEXT NOT NULL DEFAULT '');" +
      "CREATE INDEX IF NOT EXISTS idx_visit_day ON visit_log (day);" +
      "CREATE INDEX IF NOT EXISTS idx_visit_ts ON visit_log (ts DESC);" +
      "CREATE INDEX IF NOT EXISTS idx_visit_slug ON visit_log (slug, day);"
    );
  } catch {}
}

export const apiApp = new Hono<ApiBindings>();

// 统一错误兜底：替代原 fetch 里的 try/catch，返回同构 JSON
apiApp.onError((err) => json({ error: (err as any)?.message || "服务器错误" }, 500));

// 建表兜底：仅 API 请求需要，集中于此
apiApp.use("/api/*", async (c, next) => {
  await ensureSchema(c.env);
  await next();
});

// 用户解析：一次解析写入 context，显式路由与兼容 handler 共用
apiApp.use("/api/*", async (c, next) => {
  c.set("user", await currentUser(c.req.raw, c.env));
  await next();
});

// 写后失效：任何成功的写操作都 purge feed/sitemap/robots + 爬虫 SSR 缓存
apiApp.use("/api/*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.status < 400) {
    await purgeEdgeCache(c.req.raw);
  }
});

// ── 显式路由（已从 handleApi 迁移）──

apiApp.get("/api/health", () => json({ ok: true }));

apiApp.get("/api/settings", async (c) => json(await getSettings(c.env.DB), 200, anonCache(c.get("user"), 60)));

apiApp.get("/api/tags", async (c) => json(await listTags(c.env.DB, { admin: isAdmin(c.get("user")) }), 200, anonCache(c.get("user"), 60)));

apiApp.get("/api/auth/me", (c) => {
  const u = c.get("user");
  return json({ user: u ? { id: u.id, username: u.username, avatar: u.avatar, role: u.role } : null });
});

apiApp.post("/api/auth/logout", async (c) => {
  const token = parseCookies(c.req.raw)["sid"];
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
});

// ── 兼容兜底：未迁移的 API 路由原样交给 handleApi，接口契约不变 ──
apiApp.all("/api/*", (c) => {
  const u = new URL(c.req.url);
  const path = u.pathname.split("/").filter(Boolean);
  return handleApi(c.req.raw, c.env, path, c.req.method, c.get("user"));
});
