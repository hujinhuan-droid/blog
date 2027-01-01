/// <reference types="@cloudflare/workers-types" />
/** API 域：站点：设置 / 上传 / 阅读量 / 互动 / 统计 / 搜索 / 相关推荐 / 媒体库。
 *  由 R26 阶段 1 的 handleApi 按路径原样拆出，契约与兜底顺序保持不变。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiContext } from "./context";
import { contextOf, type ApiHonoEnv } from "./context";
import { json, anonCache, isAdmin, readJson, cardOf, classifyDevice, classifySource, visitorHash, securityHeaders } from "../util";
import { listPosts, getPostBySlug, getSettings, setSettings, listComments, listCommentsByStatus, setCommentStatus, createComment, listTags, parseTags, getMeta, getReactionCounts, toggleReaction, getTotalViews, logAudit, listAudit, getPopularPosts, getRefererStats, listIndexNowLog, logSearch, getNeighbors } from "../db";
import { embedText, cosine, queryVectors, parseEmbedding } from "../ai";

export const siteRoutes = new Hono<ApiHonoEnv>();

export async function handleSite({ req, env, seg, method, user }: ApiContext): Promise<Response | undefined> {
if (method === "PUT" && seg.length === 2 && seg[1] === "settings") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "无效数据" }, 400);
  }
  const clean: Record<string, string> = {};
  for (const k of [
    "site_title",
    "site_subtitle",
    "footer_text",
    "nav",
    "theme_primary",
    "theme_preset",
    "theme_dark",
    "ai_model",
    "ai_provider",
    "ai_enabled",
    "deepseek_api_key",
    "gemini_api_key",
    "gemini_base_url",
    "about_content",
    "comments_enabled",
    "posts_per_page",
    "seo_title",
    "seo_description",
    "seo_keywords",
    "moderation_enabled",
    "banned_words",
    "custom_css",
    "maintenance_mode",
    "maintenance_text",
    "rss_title",
    "rss_count",
    "rss_full",
    "cache_ttl",
    "session_ttl",
    "site_logo",
    "social_links",
    "beian_icp",
    "beian_gongan",
    "privacy_url",
    "friend_links",
    "login_lock_enabled",
    "login_max_attempts",
    "login_lock_minutes",
    "og_image",
    "sitemap_enabled",
    "extra_head",
    "stats_code",
    "motion_level",
    // —— 文章页作者名片（C 组） ——
    "author_name",
    "author_bio",
    "author_avatar",
  ]) {
    if (body[k] !== undefined && body[k] !== null) clean[k] = String(body[k]);
  }
  await setSettings(env.DB, clean);
  await logAudit(env.DB, { actor: user ? user.username : "admin", action: "settings_update", target: Object.keys(clean).join(",") });
  return json({ ok: true });
}

// Llama vision 模型首次使用需提交 prompt='agree' 接受社区许可（账号级一次性生效）
let visionAgreed = false;
async function ensureVisionAgreed(env: any): Promise<void> {
  if (visionAgreed || !env.AI) return;
  try {
    await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { prompt: "agree" });
  } catch {}
  visionAgreed = true;
}

if (method === "POST" && seg.length === 2 && seg[1] === "upload") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  if (!body.data || !body.name) return json({ error: "缺少数据" }, 400);
  const contentType = String(body.type || "image/png");
  const safeName = String(body.name).replace(/\.[^.]+$/, "").replace(/[^\w.\-]/g, "_").slice(0, 60) + (contentType === "image/webp" ? ".webp" : "");
  const key = `images/${Date.now()}-${safeName}`;
  const binary = Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0));
  await env.BUCKET.put(key, binary, { httpMetadata: { contentType } });
  // AI alt 描述：Workers AI 图像理解，best-effort 不阻塞上传；结果落库供 SEO 复用
  let alt = "";
  if (body.aiAlt !== false && env.AI && /^image\//i.test(contentType) && !/svg|gif/i.test(contentType)) {
    try {
      await ensureVisionAgreed(env);
      const out: any = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", {
        image: Array.from(binary),
        prompt: "Write ONE concise sentence in Simplified Chinese describing this image for a website image alt attribute. Respond ONLY in Simplified Chinese, no English, no quotes, no prefix, no explanation.",
        max_tokens: 96,
      });
      const textOf = (v: any): string => {
        if (typeof v === "string") return v;
        if (Array.isArray(v)) return v.map(textOf).find(Boolean) || "";
        if (v && typeof v === "object") return textOf(v.response ?? v.result ?? v.description ?? v.caption ?? v.output ?? v.text ?? v.content ?? v.choices?.[0]?.message?.content);
        return "";
      };
      alt = textOf(out).replace(/^["'「]|["'」]$/g, "").trim().slice(0, 200);
      if (alt) await env.DB.prepare("INSERT INTO image_alts (key, alt, created_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET alt = excluded.alt").bind(key, alt, Date.now()).run();
    } catch {}
  }
  return json({ url: `/api/files/${key}`, key, alt, bytes: binary.length }, 201);
}

if (method === "POST" && seg.length === 2 && seg[1] === "view") {
  const body = await readJson(req);
  const slug = (body.slug || "").toString().trim();
  if (!slug) return json({ error: "缺少 slug" }, 400);
  await env.DB.prepare("UPDATE posts SET views = views + 1 WHERE slug = ? AND visibility = 'public'").bind(slug).run();
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  // 同步累加每日访问量（兜底：表不存在时忽略）
  try {
    await env.DB.prepare("INSERT INTO views_daily (day, views) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET views = views + 1").bind(day).run();
  } catch {}
  // 访问明细：供后台按来源 / 设备 / 落地页筛选趋势 + 访问质量（回访 / 停留时长）
  let logId = 0;
  try {
    const ua = req.headers.get("user-agent") || "";
    const selfHost = new URL(req.url).hostname.toLowerCase();
    const { source, referer } = classifySource(req.headers.get("referer") || "", selfHost);
    const visitor = await visitorHash((req.headers.get("cf-connecting-ip") || "") + "|" + ua);
    const isReturn = body.is_return === true || body.is_return === 1 ? 1 : 0;
    const ins = await env.DB
      .prepare("INSERT INTO visit_log (day, ts, slug, path, device, source, referer, visitor, is_return) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(day, now, slug, String(body.path || "").slice(0, 200), classifyDevice(ua), source, referer, visitor, isReturn)
      .run();
    try { logId = Number((ins as any)?.meta?.last_row_id) || 0; } catch {}
    // 低频清理：只保留最近 180 天明细，避免 D1 无限增长
    if (Math.random() < 0.01) {
      await env.DB.prepare("DELETE FROM visit_log WHERE day < ?")
        .bind(new Date(now - 180 * 86400000).toISOString().slice(0, 10)).run();
    }
  } catch {}
  const r = (await env.DB.prepare("SELECT views FROM posts WHERE slug = ?").bind(slug).first()) as any;
  return json({ views: r ? Number(r.views) || 0 : 0, logId });
}

// 停留时长补报：pagehide 时 sendBeacon 携带 logId 与秒数，按主键更新，不重复计数。
if (method === "POST" && seg.length === 3 && seg[1] === "view" && seg[2] === "duration") {
  const body = await readJson(req);
  const logId = Number(body.logId) || 0;
  const duration = Math.max(0, Math.min(86400, Math.round(Number(body.duration) || 0)));
  if (!logId) return json({ error: "缺少 logId" }, 400);
  try {
    await env.DB.prepare("UPDATE visit_log SET duration = ? WHERE id = ?").bind(duration, logId).run();
  } catch {}
  return json({ ok: true });
}

// 点赞 / 收藏计数与切换
if (method === "GET" && seg.length === 2 && seg[1] === "reactions") {
  const slug = new URL(req.url).searchParams.get("slug") || "";
  if (!slug) return json({ error: "缺少 slug" }, 400);
  const post = await getPostBySlug(env.DB, slug, { admin: false });
  if (!post) return json({ error: "文章不存在" }, 404);
  return json(await getReactionCounts(env.DB, post.id));
}
if (method === "POST" && seg.length === 2 && seg[1] === "reactions") {
  const body = await readJson(req);
  const slug = (body.slug || "").toString().trim();
  const kind = body.kind === "favorite" ? "favorite" : "like";
  const userKey = (body.user_key || "").toString().trim();
  if (!slug || !userKey) return json({ error: "缺少参数" }, 400);
  const post = await getPostBySlug(env.DB, slug, { admin: false });
  if (!post) return json({ error: "文章不存在" }, 404);
  return json(await toggleReaction(env.DB, post.id, kind, userKey));
}

if (method === "GET" && seg.length === 2 && seg[1] === "stats") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const posts = await listPosts(env.DB, { admin: true });
  const total = posts.length;
  const publicCount = posts.filter((p) => p.visibility === "public").length;
  const cRow = (await env.DB.prepare("SELECT COUNT(*) c FROM comments").first()) as any;
  const comments = cRow ? Number(cRow.c) || 0 : 0;
  const tagList = await listTags(env.DB, { admin: true });
  const aiUsage = await getMeta(env.DB, "ai_usage_count");
  const totalViews = await getTotalViews(env.DB);
  let todayViews = 0;
  try {
    const day = new Date().toISOString().slice(0, 10);
    const tv = (await env.DB.prepare("SELECT views v FROM views_daily WHERE day = ?").bind(day).first()) as any;
    if (tv) todayViews = Number(tv.v) || 0;
  } catch {}
  const since = Date.now() - 7 * 86400000;
  const rows = (await env.DB
    .prepare("SELECT DATE(created_at/1000,'unixepoch') d, COUNT(*) c FROM posts WHERE created_at >= ? GROUP BY d ORDER BY d")
    .bind(since)
    .all()) as any;
  const byDay: Record<string, number> = {};
  for (const r of rows.results || []) byDay[r.d] = r.c;
  const recent7: { date: string; count: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    recent7.push({ date: key, count: byDay[key] || 0 });
  }
  return json({ total, public: publicCount, private: total - publicCount, comments, tags: tagList.length, aiUsage, totalViews, todayViews, recent7 });
}

// 语义搜索（公开）：向量检索 + 关键词兜底
if (method === "GET" && seg.length === 2 && seg[1] === "search") {
  const q = new URL(req.url).searchParams.get("q") || "";
  const query = q.trim();
  if (!query) return json({ results: [] });
  const all = await listPosts(env.DB, { admin: false });
  const qEmb = await embedText(env, query);
  const ql = query.toLowerCase();
  const results = all
    .map((p: any) => {
      const kwMatch = ((p.title || "") + " " + (p.content || "") + " " + (p.tags || "")).toLowerCase().includes(ql) ? 0.6 : 0;
      const emb = parseEmbedding(p.embedding);
      const vec = emb && qEmb ? cosine(qEmb, emb) : 0;
      const score = emb && qEmb ? Math.max(kwMatch, 0.4 + 0.6 * vec) : kwMatch;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
    .map((x) => cardOf(x.p));
  // 搜索分析：记录关键词与「字面命中数」。
  // 注意不能记语义结果数——向量检索几乎总能返回近似结果，会把「搜不到」全部掩盖，
  // 而真正有价值的是「没有任何文章字面提到这个词」的内容缺口。
  const literalHits = all.filter((p: any) =>
    ((p.title || "") + " " + (p.content || "") + " " + (p.tags || "")).toLowerCase().includes(ql)
  ).length;
  await logSearch(env.DB, query, literalHits);
  return json({ results });
}

// 相邻文章（公开）：按发布时间轴取前/后各一篇，供文末导航使用
// 用 /api/neighbors?slug= 而非 /api/posts/:slug/neighbors，避免与回收站的四段路由冲突
if (method === "GET" && seg.length === 2 && seg[1] === "neighbors") {
  const slug = new URL(req.url).searchParams.get("slug") || "";
  if (!slug) return json({ prev: null, next: null });
  return json(await getNeighbors(env.DB, decodeURIComponent(slug)), 200, anonCache(user, 60));
}

// 相关文章（公开）：优先走 Vectorize 加速；失败/无结果回退 D1 + JS cosine（行为保持）
if (method === "GET" && seg.length === 2 && seg[1] === "related") {
  const slug = new URL(req.url).searchParams.get("slug") || "";
  if (!slug) return json({ results: [] });
  const cur = await getPostBySlug(env.DB, decodeURIComponent(slug), { admin: false });
  if (!cur) return json({ results: [] });
  const curEmb = parseEmbedding(cur.embedding);
  // 优先：向量索引检索（近 O(log n)），多取几条以便剔除自身与无效行
  if (curEmb) {
    const hits = await queryVectors(env, curEmb, 8);
    if (hits && hits.length) {
      const bySlug = new Map<string, any>();
      for (const h of hits) if (h.slug !== cur.slug) bySlug.set(h.slug, h.score);
      if (bySlug.size) {
        const all = await listPosts(env.DB, { admin: false });
        const picked = all
          .filter((p: any) => bySlug.has(String(p.slug)))
          .sort((a: any, b: any) => (bySlug.get(String(b.slug)) || 0) - (bySlug.get(String(a.slug)) || 0))
          .slice(0, 3);
        if (picked.length) return json({ results: picked.map((p: any) => cardOf(p)), source: "vectorize" });
      }
    }
  }
  // 回退：原 D1 全表 cosine / 标签兜底逻辑
  const all = await listPosts(env.DB, { admin: false });
  let scored: { p: any; score: number }[];
  if (curEmb) {
    scored = all
      .filter((p: any) => p.slug !== cur.slug)
      .map((p: any) => ({ p, score: (() => { const e = parseEmbedding(p.embedding); return e ? cosine(curEmb, e) : 0; })() }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  } else {
    const curTags = parseTags(cur.tags);
    scored = all
      .filter((p: any) => p.slug !== cur.slug)
      .map((p: any) => ({ p, score: curTags.filter((t: string) => parseTags(p.tags).includes(t)).length }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }
  return json({ results: scored.map((x) => cardOf(x.p)), source: "fallback" });
}

// 媒体库（管理员）：列出 / 删除 R2 对象
if (method === "GET" && seg.length === 2 && seg[1] === "media") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const url = new URL(req.url);
  const prefix = url.searchParams.get("prefix") || "";
  const cursor = url.searchParams.get("cursor") || undefined;
  const listed = await env.BUCKET.list({ prefix, cursor, limit: 200 });
  const referenced = new Set<string>();
  const allPosts = (await env.DB.prepare("SELECT content, cover, excerpt FROM posts").all()).results as any[];
  const re = /\/api\/files\/([^\s"'<>)+?]+)/g;
  for (const p of allPosts) {
    for (const field of [p.content, p.cover, p.excerpt]) {
      if (!field) continue;
      let m: RegExpExecArray | null;
      while ((m = re.exec(field))) referenced.add(m[1]);
    }
  }
  const objects = (listed.objects || [])
    .map((o: any) => ({
      key: o.key,
      size: o.size,
      uploaded: o.uploaded ? new Date(o.uploaded).getTime() : null,
      url: `/api/files/${o.key}`,
      orphan: !referenced.has(o.key),
    }))
    .sort((a: any, b: any) => (b.uploaded || 0) - (a.uploaded || 0));
  const totalSize = (listed.objects || []).reduce((s: number, o: any) => s + (o.size || 0), 0);
  return json({ objects, truncated: !!listed.truncated, cursor: (listed as any).cursor || null, totalSize });
}
if (method === "DELETE" && seg.length === 2 && seg[1] === "media") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  if (!body.key) return json({ error: "缺少 key" }, 400);
  await env.BUCKET.delete(body.key);
  return json({ ok: true });
}

// 读取 R2 图片
if (method === "GET" && seg.length >= 3 && seg[1] === "files") {
  const key = seg.slice(2).join("/");
  const obj = await env.BUCKET.get(key);
  if (!obj) return json({ error: "文件不存在" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": obj.httpMetadata?.contentType || "application/octet-stream",
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      ...securityHeaders(),
    },
  });
}

// 读取文章评论（公开）；管理员可用 ?status=pending 拉取待审核、?status=approved 已通过
if (method === "GET" && seg.length === 2 && seg[1] === "comments") {
  const url = new URL(req.url);
  const slug = url.searchParams.get("post");
  const status = url.searchParams.get("status");
  if (!slug) {
    // 管理员：不下钻时按 status 获取评论（用于审核队列 / 看板下钻）
    if (!isAdmin(user)) return json({ error: "需要 post 参数或管理员权限" }, 400);
    if (status) {
      return json(await listCommentsByStatus(env.DB, status));
    }
    const rows = (await env.DB.prepare("SELECT * FROM comments ORDER BY created_at DESC").all()) as any;
    return json(rows.results || []);
  }
  const rows = await listComments(env.DB, slug, { status: status || undefined });
  return json(rows);
}

// 评论批量操作（管理员）：approve / delete
if (method === "POST" && seg.length === 3 && seg[1] === "comments" && seg[2] === "bulk") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const ids = Array.isArray(body.ids) ? body.ids.map((x: any) => Number(x)).filter((x: number) => x) : [];
  const action = body.action;
  if (!ids.length || (action !== "approve" && action !== "delete")) {
    return json({ error: "参数无效" }, 400);
  }
  let n = 0;
  for (const id of ids) {
    if (action === "approve") {
      if (await setCommentStatus(env.DB, id, "approved")) n++;
    } else {
      const r = await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
      if ((r.meta?.changes ?? 0) > 0) n++;
    }
  }
  await logAudit(env.DB, { actor: user!.username, action: "comment_bulk", target: action, detail: `${n} 条` });
  return json({ ok: true, count: n });
}

// 提交评论（公开；含蜜罐字段防机器人；支持 parent_id 嵌套回复）
if (method === "POST" && seg.length === 2 && seg[1] === "comments") {
  const body = await readJson(req);
  // 蜜罐：隐藏字段被填写说明是机器人，静默成功但不存储
  if (body.hp) return json({ ok: true });
  const slug = (body.post_slug || "").toString().trim();
  const author = (body.author || "").toString().trim();
  const content = (body.content || "").toString().trim();
  const email = body.email ? String(body.email).toString().trim() : null;
  const parent_id = Number(body.parent_id) || 0;
  if (!slug || !author || !content) return json({ error: "请填写昵称和评论内容" }, 400);
  if (author.length > 40 || content.length > 1000) return json({ error: "内容过长" }, 400);
  const post = await getPostBySlug(env.DB, slug);
  if (!post) return json({ error: "文章不存在" }, 404);
  // 审核开关：开启时新评论先进入「待审核」，避免不当内容直接公开
  const settings = await getSettings(env.DB);
  const moderated = settings.moderation_enabled !== "0";
  const row = await createComment(env.DB, {
    post_slug: slug,
    author,
    email,
    content,
    parent_id,
    status: moderated ? "pending" : "approved",
  });
  return json({ ...row, pending: moderated }, 201);
}

// 删除评论（管理员）
if (method === "DELETE" && seg.length === 3 && seg[1] === "comments") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const id = Number(seg[2]);
  if (!id) return json({ error: "缺少评论 id" }, 400);
  await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

// 审计日志（管理员）
if (method === "GET" && seg.length === 2 && seg[1] === "audit") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  return json(await listAudit(env.DB, 300));
}

// 数据备份导出（管理员）：导出全部文章（含回收站）、评论、设置
if (method === "GET" && seg.length === 3 && seg[1] === "backup" && seg[2] === "export") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const posts = (await env.DB.prepare("SELECT * FROM posts ORDER BY id ASC").all()).results as any[];
  const comments = (await env.DB.prepare("SELECT * FROM comments ORDER BY id ASC").all()).results as any[];
  const settings = await getSettings(env.DB);
  const audit = await listAudit(env.DB, 500);
  return json({
    type: "ai-agent-blog-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    posts,
    comments,
    settings,
    audit,
  });
}

// 数据备份导入（管理员）：合并/更新（不会删除备份中不存在的记录）
if (method === "POST" && seg.length === 3 && seg[1] === "backup" && seg[2] === "import") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  if (!body || body.type !== "ai-agent-blog-backup") return json({ error: "备份文件格式不正确" }, 400);
  let nPosts = 0, nComments = 0, nSettings = 0;
  if (Array.isArray(body.posts)) {
    for (const p of body.posts) {
      const existing = await env.DB.prepare("SELECT id FROM posts WHERE id = ?").bind(p.id).first();
      if (existing) {
        await env.DB.prepare(
          "UPDATE posts SET slug=?, title=?, content=?, excerpt=?, cover=?, visibility=?, status=?, scheduled_at=?, ai_notes=?, tags=?, embedding=?, created_at=?, updated_at=?, deleted_at=? WHERE id=?"
        ).bind(p.slug, p.title, p.content, p.excerpt, p.cover, p.visibility, p.status, p.scheduled_at, p.ai_notes, p.tags, p.embedding, p.created_at, p.updated_at, p.deleted_at ?? null, p.id).run();
      } else {
        await env.DB.prepare(
          "INSERT INTO posts (id, slug, title, content, excerpt, cover, visibility, status, scheduled_at, ai_notes, tags, embedding, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
        ).bind(p.id, p.slug, p.title, p.content, p.excerpt, p.cover, p.visibility, p.status, p.scheduled_at, p.ai_notes, p.tags, p.embedding, p.created_at, p.updated_at, p.deleted_at ?? null).run();
      }
      nPosts++;
    }
  }
  if (Array.isArray(body.comments)) {
    for (const c of body.comments) {
      const existing = await env.DB.prepare("SELECT id FROM comments WHERE id = ?").bind(c.id).first();
      if (existing) {
        await env.DB.prepare("UPDATE comments SET post_slug=?, author=?, email=?, content=?, parent_id=?, status=?, created_at=? WHERE id=?")
          .bind(c.post_slug, c.author, c.email, c.content, c.parent_id, c.status, c.created_at, c.id).run();
      } else {
        await env.DB.prepare("INSERT INTO comments (id, post_slug, author, email, content, parent_id, status, created_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(c.id, c.post_slug, c.author, c.email, c.content, c.parent_id, c.status, c.created_at).run();
      }
      nComments++;
    }
  }
  if (body.settings && typeof body.settings === "object") {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.settings)) clean[k] = String(v);
    await setSettings(env.DB, clean);
    nSettings = Object.keys(clean).length;
  }
  await logAudit(env.DB, { actor: user!.username, action: "backup_import", target: `posts=${nPosts},comments=${nComments},settings=${nSettings}` });
  return json({ ok: true, posts: nPosts, comments: nComments, settings: nSettings });
}

// 数据分析（管理员）：热门文章 / 流量来源 / IndexNow 日志 / 概览计数
if (method === "GET" && seg.length === 2 && seg[1] === "analytics") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const popular = await getPopularPosts(env.DB, 10);
  const referers = await getRefererStats(env.DB, 30);
  const indexnow = await listIndexNowLog(env.DB, 50);
  const idxRow = (await env.DB.prepare("SELECT COUNT(*) c FROM indexnow_log").first()) as any;
  const refRow = (await env.DB.prepare("SELECT COALESCE(SUM(cnt),0) c FROM referer_daily").first()) as any;
  return json({
    popular,
    referers,
    indexnow,
    indexnowTotal: idxRow ? Number(idxRow.c) || 0 : 0,
    refererTotal: refRow ? Number(refRow.c) || 0 : 0,
  });
}

// 媒体库：列出 R2 对象 + 孤儿检测（实现见上方 GET /api/media，已统一）

// 媒体库：批量删除（管理员）
if (method === "POST" && seg.length === 3 && seg[1] === "media" && seg[2] === "delete") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const keys = Array.isArray(body.keys) ? body.keys.map((x: any) => String(x)).filter(Boolean) : [];
  if (!keys.length) return json({ error: "请选择文件" }, 400);
  let n = 0;
  for (const k of keys) {
    await env.BUCKET.delete(k);
    n++;
  }
  await logAudit(env.DB, { actor: user!.username, action: "media_delete", target: `${n} 个文件` });
  return json({ ok: true, count: n });
}

// 媒体库：清理孤儿文件（未被任何文章引用）
if (method === "POST" && seg.length === 3 && seg[1] === "media" && seg[2] === "cleanup") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  // 复用上面的引用收集 + 列表逻辑
  const referenced = new Set<string>();
  const allPosts = (await env.DB.prepare("SELECT content, cover, excerpt FROM posts").all()).results as any[];
  const re = /\/api\/files\/([^\s"'<>)+?]+)/g;
  for (const p of allPosts) {
    for (const field of [p.content, p.cover, p.excerpt]) {
      if (!field) continue;
      let m: RegExpExecArray | null;
      while ((m = re.exec(field))) referenced.add(m[1]);
    }
  }
  let cursor: string | undefined;
  let n = 0;
  do {
    const listed = await env.BUCKET.list({ cursor, limit: 500 });
    for (const o of listed.objects || []) {
      if (!referenced.has(o.key)) {
        await env.BUCKET.delete(o.key);
        n++;
      }
    }
    cursor = listed.truncated ? listed.cursor || undefined : undefined;
  } while (cursor);
  await logAudit(env.DB, { actor: user!.username, action: "media_cleanup", target: `${n} 个孤儿` });
  return json({ ok: true, count: n });
}
  return undefined;
}

const run = async (c: Context<ApiHonoEnv>) => (await handleSite(contextOf(c))) ?? json({ error: "Not Found" }, 404);
siteRoutes.all("/settings", run);
siteRoutes.all("/settings/*", run);
siteRoutes.all("/upload", run);
siteRoutes.all("/view", run);
siteRoutes.all("/view/duration", run);
siteRoutes.all("/reactions", run);
siteRoutes.all("/stats", run);
siteRoutes.all("/search", run);
siteRoutes.all("/neighbors", run);
siteRoutes.all("/related", run);
siteRoutes.all("/media", run);
siteRoutes.all("/media/*", run);
siteRoutes.all("/files/*", run);
siteRoutes.all("/audit", run);
siteRoutes.all("/backup/*", run);
siteRoutes.all("/analytics", run);
siteRoutes.all("/comments", run);
siteRoutes.all("/comments/*", run);
