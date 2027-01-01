/// <reference types="@cloudflare/workers-types" />
/** API 层（R26 阶段 1 → P0-1 收敛完成）：Hono 统一承载入口、中间件与按域路由。
 *  设计约束：
 *  1. worker.ts 只做「API / 文档 / 静态资源」三类分发，不再持有任何业务分支；
 *  2. 建表兜底 / 用户解析 / 写后失效 / 错误兜底集中为中间件，单一职责；
 *  3. routes/ 下按 posts / auth / admin / ai / site 分域，业务代码与入口零循环依赖。
 */
import { Hono } from "hono";
import { currentUser, parseCookies, clearSessionCookie, isSecureRequest } from "./auth";
import { json, anonCache, isAdmin } from "./util";
import { getSettings, listTags } from "./db";
import { purgeEdgeCache } from "./cache";
import { notificationForWrite, pushNotification } from "./notify";
import type { Env } from "./types";
import type { ApiHonoEnv } from "./routes/context";
import { handleApi } from "./routes";
import { postsRoutes } from "./routes/posts";
import { authRoutes } from "./routes/auth";
import { adminRoutes } from "./routes/admin";
import { aiRoutes } from "./routes/ai";
import { siteRoutes } from "./routes/site";
import { featuresRoutes } from "./routes/features";
import { gameRoutes } from "./routes/game";

let schema2faReady = false;
let schemaVisitReady = false;
let schemaSummaryReady = false;

/** 兜底建表（幂等）：与迁移 0012/0013/0014/0015 等价，避免迁移未 apply 时接口失败。 */
async function ensureSchema(env: Env): Promise<void> {
  if (!schema2faReady) {
    try {
      const cols = await env.DB.prepare("PRAGMA table_info(users)").all() as any;
      const names = new Set((cols.results || []).map((c: any) => String(c.name)));
      if (!names.has("totp_secret")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
      if (!names.has("totp_enabled")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
      if (!names.has("totp_backups")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_backups TEXT NOT NULL DEFAULT '[]'");
      if (!names.has("totp_pending_backups")) await env.DB.exec("ALTER TABLE users ADD COLUMN totp_pending_backups TEXT NOT NULL DEFAULT '[]'");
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
  // 0016 访问质量字段：迁移未 apply 时也幂等补齐，避免上报/聚合因缺列失败
  if (!schemaVisitReady) {
    try {
      const cols = await env.DB.prepare("PRAGMA table_info(visit_log)").all() as any;
      const names = new Set((cols.results || []).map((c: any) => String(c.name)));
      if (!names.has("duration")) await env.DB.exec("ALTER TABLE visit_log ADD COLUMN duration INTEGER NOT NULL DEFAULT 0");
      if (!names.has("is_return")) await env.DB.exec("ALTER TABLE visit_log ADD COLUMN is_return INTEGER NOT NULL DEFAULT 0");
      schemaVisitReady = true;
    } catch {}
  }
  // 0017 AI 摘要表：迁移未 apply 时同样幂等建立
  if (!schemaSummaryReady) {
    try {
      await env.DB.exec("CREATE TABLE IF NOT EXISTS ai_summary (post_id INTEGER PRIMARY KEY, tldr TEXT NOT NULL DEFAULT '', points TEXT NOT NULL DEFAULT '[]', model TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0)");
      schemaSummaryReady = true;
    } catch {}
  }
  // 0019/0020 新功能表兜底
  try {
    await env.DB.exec(
      "CREATE TABLE IF NOT EXISTS ai_ask_log (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 0, has_reference INTEGER NOT NULL DEFAULT 0, unanswered INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS short_links (code TEXT PRIMARY KEY, target TEXT NOT NULL, channel TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', clicks INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '');" +
      "CREATE TABLE IF NOT EXISTS crawl_log (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL DEFAULT 'all', total INTEGER NOT NULL DEFAULT 0, broken INTEGER NOT NULL DEFAULT 0, details TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL DEFAULT 'system', title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'info', read INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS site_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '');" +
      "CREATE TABLE IF NOT EXISTS viewer_tokens (token TEXT PRIMARY KEY, label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_used INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0);" +
      "CREATE TABLE IF NOT EXISTS image_alts (key TEXT PRIMARY KEY, alt TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);" +
      // 0022 打怪拾荒小游戏排行榜（迁移未 apply 时幂等兜底）
      "CREATE TABLE IF NOT EXISTS game_scores (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '匿名猎人', score INTEGER NOT NULL DEFAULT 0, coins INTEGER NOT NULL DEFAULT 0, kills INTEGER NOT NULL DEFAULT 0, duration INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'manual', ip TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_game_score ON game_scores (score DESC, created_at);" +
      "CREATE INDEX IF NOT EXISTS idx_game_ip ON game_scores (ip, created_at);"
    );
  } catch {}
}

export const apiApp = new Hono<ApiHonoEnv>();

// 统一错误兜底：详细错误只写服务端日志，客户端只拿到通用文案，避免泄露内部错误/DB 结构。
apiApp.onError((err, c) => {
  console.error("[api] unhandled error", c.req.method, new URL(c.req.url).pathname, err);
  return json({ error: "服务器内部错误，请稍后重试" }, 500);
});

// 建表兜底：仅 API 请求需要，集中于此
apiApp.use("/api/*", async (c, next) => {
  await ensureSchema(c.env);
  await next();
});

// 写请求同源校验（CSRF 加固）：同源浏览器写请求会带 Origin；
// 无 Origin 的非浏览器调用放行，但显式声明跨站 Sec-Fetch-Site 的请求一律拒绝。
apiApp.use("/api/*", async (c, next) => {
  const m = c.req.method;
  if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS") {
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    const self = new URL(c.req.url).origin;
    if (origin && origin !== self) return json({ error: "跨站请求已拒绝" }, 403);
    if (!origin && site && site !== "same-origin" && site !== "none") return json({ error: "跨站请求已拒绝" }, 403);
  }
  await next();
});

// 用户解析：一次解析写入 context，显式路由与兼容 handler 共用
apiApp.use("/api/*", async (c, next) => {
  c.set("user", await currentUser(c.req.raw, c.env));
  await next();
});

// 写后失效 + 站内通知：任何成功的写操作都 purge feed/sitemap/robots + 爬虫 SSR 缓存，
// 并按业务动作生成一条后台通知（best-effort，不影响主流程）
apiApp.use("/api/*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.status < 400) {
    await purgeEdgeCache(c.req.raw);
    const n = notificationForWrite(c.req.method, new URL(c.req.url).pathname, c.res.status);
    if (n) await pushNotification(c.env.DB, n);
  }
});

// ── 显式路由：公开读取与登录态（高频、无需建表业务分支）──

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
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(isSecureRequest(c.req.raw)) });
});

// ── 按域路由：worker.ts 不再感知任何业务路径 ──
// 新功能域显式路由优先于旧域的 /* 通配兼容分发
apiApp.route("/api", featuresRoutes);
apiApp.route("/api", gameRoutes);
apiApp.route("/api", postsRoutes);
apiApp.route("/api", authRoutes);
apiApp.route("/api", adminRoutes);
apiApp.route("/api", aiRoutes);
apiApp.route("/api", siteRoutes);

// ── 兼容兜底：未匹配路径交给统一分发，返回与历史一致的 404 JSON ──
apiApp.all("/api/*", (c) => {
  const seg = new URL(c.req.url).pathname.split("/").filter(Boolean);
  return handleApi(c.req.raw, c.env, seg, c.req.method, c.get("user"));
});
