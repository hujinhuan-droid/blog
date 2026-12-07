/// <reference types="@cloudflare/workers-types" />
/** API 域：后台：同类文章合并 / 标签 / 搜索与流量分析 / 审计 / 备份 / SEO 体检 / 运维。
 *  由 R26 阶段 1 的 handleApi 按路径原样拆出，契约与兜底顺序保持不变。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiContext } from "./context";
import { contextOf, type ApiHonoEnv } from "./context";
import { json, isAdmin, readJson } from "../util";
import { listPosts, getPostBySlug, getPostById, createPost, getSettings, parseTags, stringifyTags, logAudit, getSearchStats, listTagStats, renameTag, mergeTags, deleteTag, getTrafficStats } from "../db";
import { callAI, embedText, upsertVector, vectorStats } from "../ai";
import { purgeEdgeCache, purgeKey, cacheStats } from "../cache";
import { buildMergedContent, COLLECTION_MARK } from "../merge";
import { submitIndexNow, fireWebhooks, SITE_HOST } from "../site-notify";

export const adminRoutes = new Hono<ApiHonoEnv>();

export async function handleAdmin({ req, env, seg, method, user }: ApiContext): Promise<Response | undefined> {
// ── 同类文章合并（管理员）：原文章保留，生成一篇带翻页标记的合集新文 ──
const loadMergeSources = async (ids: any): Promise<{ sources: any[]; error?: string }> => {
  if (!Array.isArray(ids) || ids.length < 2) return { sources: [], error: "至少选择 2 篇文章" };
  if (ids.length > 50) return { sources: [], error: "单次最多合并 50 篇" };
  const clean = Array.from(new Set(ids.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)));
  if (clean.length < 2) return { sources: [], error: "至少选择 2 篇有效文章" };
  const sources: any[] = [];
  for (const id of clean) {
    const row = await getPostById(env.DB, id);
    // 合集新文不再作为合并源，避免「合集的合集」嵌套
    if (row && row.deleted_at == null && !String(row.content || "").startsWith(COLLECTION_MARK)) sources.push(row);
  }
  if (sources.length < 2) return { sources: [], error: "有效文章不足 2 篇" };
  return { sources };
};

// GET /api/merge/candidates?tag=xxx  列出该标签下的文章
if (method === "GET" && seg.length === 3 && seg[1] === "merge" && seg[2] === "candidates") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const tag = (new URL(req.url).searchParams.get("tag") || "").trim();
  if (!tag) return json({ error: "请选择标签" }, 400);
  const rows = await listPosts(env.DB, { admin: true });
  const list = rows
    .filter((p) => parseTags(p.tags).includes(tag) && !String(p.content || "").startsWith(COLLECTION_MARK))
    .map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      status: p.status,
      visibility: p.visibility,
      updated_at: p.updated_at,
      chars: String(p.content || "").length,
    }));
  return json({ tag, list });
}

// POST /api/merge/preview  预览合并结果，不写库
if (method === "POST" && seg.length === 3 && seg[1] === "merge" && seg[2] === "preview") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const { sources, error } = await loadMergeSources(body?.ids);
  if (error) return json({ error }, 400);
  const tag = String(body?.tag || parseTags(sources[0].tags)[0] || "文章").trim() || "文章";
  const built = buildMergedContent(sources);
  return json({
    title: String(body?.title || `${tag}文章合集（${sources.length} 篇）`).trim(),
    tag,
    count: sources.length,
    pageCount: built.pageCount,
    chars: built.chars,
    pages: sources.map((p: any) => ({ id: p.id, title: p.title })),
    contentPreview: built.content.slice(0, 2000),
  });
}

// POST /api/merge/publish  生成合集新文并发布
if (method === "POST" && seg.length === 3 && seg[1] === "merge" && seg[2] === "publish") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const { sources, error } = await loadMergeSources(body?.ids);
  if (error) return json({ error }, 400);
  const tag = String(body?.tag || parseTags(sources[0].tags)[0] || "文章").trim() || "文章";
  const title = String(body?.title || `${tag}文章合集（${sources.length} 篇）`).trim();
  if (!title) return json({ error: "标题不能为空" }, 400);
  const built = buildMergedContent(sources);
  const tags = String(body?.tags || tag).trim() || tag;
  const visibility = String(body?.visibility || "public") === "private" ? "private" : "public";
  const emb = await embedText(env, title + "\n" + built.content.slice(0, 6000));
  const row = await createPost(env.DB, {
    title,
    content: built.content,
    excerpt: String(body?.excerpt || `${tag}专题合集：收录 ${sources.length} 篇文章，共 ${built.chars} 字。`).trim().slice(0, 200),
    visibility,
    status: "published",
    author_id: user!.id,
    tags,
    embedding: emb || undefined,
  });
  if (emb && (row as any)?.slug) {
    await upsertVector(env, (row as any).slug, emb, { title: row.title, tags: row.tags, cover: row.cover });
  }
  await submitIndexNow(env, [`https://${SITE_HOST}/post/${(row as any).slug}`]);
  await fireWebhooks(env, row);
  await logAudit(env.DB, {
    actor: user!.username,
    action: "post_merge",
    target: `#${(row as any).id} ${title}`,
    detail: `来源 #${sources.map((p: any) => p.id).join(",#")}`,
  });
  await purgeEdgeCache(req);
  return json({ ...row, pageCount: built.pageCount, sourceCount: sources.length }, 201);
}

/* ── 标签管理（管理员）：重命名 / 合并 / 删除 ─────────────────────────
   GET  /api/admin/tags            带文章数的标签清单
   POST /api/admin/tags            { action: rename|merge|delete, ... } */
if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "tags") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  return json({ tags: await listTagStats(env.DB) });
}

if (method === "POST" && seg.length === 3 && seg[1] === "admin" && seg[2] === "tags") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const action = String(body.action || "");
  let r: { ok: boolean; msg: string; changed: number };
  if (action === "rename") r = await renameTag(env.DB, body.from, body.to);
  else if (action === "merge") r = await mergeTags(env.DB, Array.isArray(body.from) ? body.from : [], body.to);
  else if (action === "delete") r = await deleteTag(env.DB, body.name);
  else return json({ error: "未知操作" }, 400);
  if (r.ok) {
    await logAudit(env.DB, { actor: user!.username, action: `tag_${action}`, target: r.msg, detail: `${r.changed} 篇` });
  }
  return json(r, r.ok ? 200 : 400);
}

/* ── 站内搜索分析（管理员）────────────────────────────────────────── */
if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "search-stats") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const days = Math.min(180, Math.max(1, Number(new URL(req.url).searchParams.get("days")) || 30));
  try {
    return json(await getSearchStats(env.DB, days));
  } catch {
    // 表还没建（旧库）：返回空统计而不是 500，前端照常显示「暂无数据」
    return json({ total: 0, unique: 0, emptyRate: 0, top: [], empty: [], daily: [] });
  }
}

/* ── 访问趋势（管理员）：按天/设备/来源/落地页筛选，空数据回退 views_daily ── */
if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "traffic") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const q = new URL(req.url).searchParams;
  const data = await getTrafficStats(env.DB, {
    days: Number(q.get("days")) || 30,
    device: q.get("device") || "",
    source: q.get("source") || "",
    slug: q.get("slug") || "",
  });
  return json(data);
}

/* ── 系统状态（管理员）：各表行数 / 存储用量 / 关键开关 ─────────────── */
if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "system") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const countOf = async (table: string): Promise<number> => {
    try {
      const r = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()) as any;
      return Number(r?.n) || 0;
    } catch { return -1; }
  };
  const names = ["posts", "comments", "users", "sessions", "audit_log", "search_log", "post_revisions", "tag_aliases", "login_attempts", "referer_daily", "views_daily", "visit_log"];
  const tables: Record<string, number> = {};
  for (const t of names) tables[t] = await countOf(t);

  let r2 = { objects: 0, bytes: 0, truncated: false };
  try {
    const list = await env.BUCKET.list({ limit: 1000 });
    r2.objects = list.objects.length;
    r2.bytes = list.objects.reduce((sum, o: any) => sum + (Number(o.size) || 0), 0);
    r2.truncated = !!list.truncated;
  } catch {}

  const st = await getSettings(env.DB);
  return json({
    tables,
    r2,
    config: {
      cache_ttl: st.cache_ttl || "默认",
      maintenance_mode: st.maintenance_mode === "1",
      comments_enabled: st.comments_enabled !== "0",
      session_ttl: st.session_ttl || "默认",
      theme: st.theme_preset || "default",
      rss_count: st.rss_count || "默认",
    },
    now: Date.now(),
  });
}

if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "insights") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const all = await env.DB.prepare(
    "SELECT id, slug, title, excerpt, cover, tags, content, status FROM posts WHERE deleted_at IS NULL"
  ).all() as any;
  const posts: any[] = (all.results || []) as any[];
  const titleCount = new Map<string, number>();
  for (const p of posts) {
    const t = String(p.title || "").trim().toLowerCase();
    titleCount.set(t, (titleCount.get(t) || 0) + 1);
  }
  const issues: any[] = [];
  const counter: Record<string, number> = { critical: 0, warning: 0, info: 0 };
  for (const p of posts) {
    const items: Array<{ level: string; label: string }> = [];
    const add = (level: string, label: string) => { items.push({ level, label }); counter[level]++; };
    const title = String(p.title || "").trim();
    const excerpt = String(p.excerpt || "").trim();
    const cover = String(p.cover || "").trim();
    const tags = parseTags(p.tags);
    const content = String(p.content || "");
    const plain = content
      .replace(/```[\s\S]*?```/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#>*`_~\[\]()\-]/g, "")
      .replace(/\s+/g, "");
    if (title.length < 10 || title.length > 60) add("warning", `标题长度 ${title.length} 字（建议 10–60）`);
    if (!excerpt) add("warning", "缺少摘要，影响列表与分享卡片");
    if (!cover) add("warning", "缺少封面图");
    if (!tags.length) add("info", "未设置标签");
    if (plain.length < 300) add("warning", `正文约 ${plain.length} 字（建议 ≥300）`);
    const noAlt = (content.match(/!\[\s*\]\(/g) || []).length;
    if (noAlt) add("info", `${noAlt} 张图片缺少 alt 描述`);
    if ((titleCount.get(title.toLowerCase()) || 0) > 1) add("critical", "标题与其他文章重复");
    if (p.status === "published" && !p.slug) add("critical", "已发布文章缺少 slug");
    if (items.length) issues.push({ id: p.id, slug: p.slug, title: p.title, status: p.status, items });
  }
  const weight: Record<string, number> = { critical: 2, warning: 1, info: 0 };
  issues.sort((a, b) => {
    const sa = Math.max(0, ...a.items.map((i: any) => weight[i.level] || 0));
    const sb = Math.max(0, ...b.items.map((i: any) => weight[i.level] || 0));
    return sb - sa || b.items.length - a.items.length;
  });
  return json({ total: posts.length, affected: issues.length, counter, issues, scannedAt: Date.now() });
}

// ── 后台增强：AI 批量补元数据（只出建议，不写库） ──
if (method === "POST" && seg.length === 3 && seg[1] === "admin" && seg[2] === "enrich") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const ids = (Array.isArray(body.ids) ? body.ids : [])
    .map((x: any) => Number(x)).filter((n: number) => Number.isFinite(n)).slice(0, 20);
  if (!ids.length) return json({ error: "请先选择文章（单次最多 20 篇）" }, 400);
  const rows = await env.DB.prepare(
    `SELECT id, slug, title, tags, content FROM posts WHERE id IN (${ids.map(() => "?").join(",")})`
  ).bind(...ids).all() as any;
  const suggestions: any[] = [];
  const failures: string[] = [];
  for (const p of (rows.results || []) as any[]) {
    try {
      const raw = await callAI(
        env,
        '你是中文技术博客的编辑。根据标题和正文输出严格 JSON：{"excerpt":"60-110字摘要","tags":["标签1","标签2","标签3"]}。只输出 JSON，不要其它文字。',
        `标题：${p.title}\n正文节选：${String(p.content || "").slice(0, 2500)}\n现有标签：${p.tags || ""}`
      );
      const m = String(raw || "").match(/\{[\s\S]*\}/);
      if (!m) { failures.push(String(raw || "").slice(0, 160) || "AI 返回为空"); continue; }
      const parsed = JSON.parse(m[0]);
      const excerpt = String(parsed.excerpt || parsed.summary || parsed.description || "").trim().slice(0, 200);
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 6) : [];
      if (!excerpt && !tags.length) { failures.push("AI 返回缺少 excerpt/tags 字段"); continue; }
      suggestions.push({ id: p.id, title: p.title, slug: p.slug, excerpt, tags });
    } catch (e: any) {
      failures.push((e && e.message) || "解析失败");
    }
  }
  return json({ suggestions, count: suggestions.length, failures });
}

// ── 后台增强：人工确认后批量应用元数据 ──
if (method === "POST" && seg.length === 4 && seg[1] === "admin" && seg[2] === "enrich" && seg[3] === "apply") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const items = Array.isArray(body.items) ? body.items : [];
  let n = 0;
  for (const it of items) {
    const id = Number(it?.id);
    if (!Number.isFinite(id)) continue;
    const sets: string[] = [];
    const vals: any[] = [];
    if (typeof it.excerpt === "string" && it.excerpt.trim()) {
      sets.push("excerpt = ?"); vals.push(it.excerpt.trim().slice(0, 300));
    }
    if (Array.isArray(it.tags) && it.tags.length) {
      sets.push("tags = ?"); vals.push(stringifyTags(it.tags.map(String)));
    }
    if (!sets.length) continue;
    sets.push("updated_at = ?");
    vals.push(Date.now(), id);
    await env.DB.prepare(`UPDATE posts SET ${sets.join(", ")} WHERE id = ?`).bind(...vals).run();
    n++;
  }
  await logAudit(env.DB, { actor: user!.username, action: "ai_enrich_apply", target: `${n} 篇` });
  await purgeEdgeCache(req);
  return json({ ok: true, count: n });
}

// ── 后台增强：缓存 / 向量运维面板 ──
if (method === "GET" && seg.length === 3 && seg[1] === "admin" && seg[2] === "ops") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  let vector = { available: false, count: 0, dimensions: 0, metric: "" };
  try {
    if (env.VECTORIZE) {
      const d: any = await env.VECTORIZE.describe();
      vector = {
        available: true,
        count: Number(d.vectorCount || d.count) || 0,
        dimensions: Number(d.dimensions) || 0,
        metric: String(d.metric || ""),
      };
    }
  } catch {}
  let total = 0, embedded = 0;
  try {
    const a: any = await env.DB.prepare("SELECT COUNT(*) n FROM posts WHERE deleted_at IS NULL").first();
    const b: any = await env.DB.prepare("SELECT COUNT(*) n FROM posts WHERE deleted_at IS NULL AND embedding IS NOT NULL AND embedding != ''").first();
    total = Number(a?.n) || 0;
    embedded = Number(b?.n) || 0;
  } catch {}
  return json({
    cache: cacheStats(),
    vector,
    coverage: { total, embedded, percent: total ? Math.round((embedded / total) * 100) : 0 },
    vectorRuntime: { ...vectorStats },
    now: Date.now(),
  });
}

// ── 后台增强：手动清除缓存（单个 key 或全部动态缓存） ──
if (method === "POST" && seg.length === 4 && seg[1] === "admin" && seg[2] === "ops" && seg[3] === "purge") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const key = String(body.key || "").trim();
  if (key) await purgeKey(req, key);
  else await purgeEdgeCache(req);
  await logAudit(env.DB, { actor: user!.username, action: "cache_purge", target: key || "all" });
  return json({ ok: true, scope: key || "all" });
}

// ── 后台增强：发布前全量预检（死链 / 图片 alt / 字数 / 禁用词） ──
if (method === "POST" && seg.length === 3 && seg[1] === "admin" && seg[2] === "preflight") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const id = Number(body.id);
  let p: any = null;
  if (Number.isFinite(id) && id > 0) p = await getPostById(env.DB, id);
  else if (body.slug) p = await getPostBySlug(env.DB, String(body.slug));
  if (!p) return json({ error: "文章不存在" }, 404);
  const content = String(p.content || "");
  const checks: Array<{ ok: boolean; label: string; detail?: string }> = [];
  const title = String(p.title || "").trim();
  const plain = content.replace(/```[\s\S]*?```/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, "");
  checks.push({ ok: title.length >= 10 && title.length <= 60, label: "标题长度", detail: `${title.length} 字（建议 10–60）` });
  checks.push({ ok: !!String(p.excerpt || "").trim(), label: "摘要完整", detail: String(p.excerpt || "").trim() ? "已填写" : "缺少摘要" });
  checks.push({ ok: !!String(p.cover || "").trim(), label: "封面图", detail: String(p.cover || "").trim() ? "已设置" : "缺少封面" });
  checks.push({ ok: plain.length >= 300, label: "正文字数", detail: `约 ${plain.length} 字（建议 ≥300）` });
  const noAlt = (content.match(/!\[\s*\]\(/g) || []).length;
  checks.push({ ok: noAlt === 0, label: "图片替代文本", detail: noAlt ? `${noAlt} 张图片无 alt` : "全部有 alt" });
  let dead: string[] = [];
  try {
    const allSlugs = await env.DB.prepare("SELECT slug FROM posts WHERE deleted_at IS NULL").all() as any;
    const set = new Set((allSlugs.results || []).map((r: any) => String(r.slug)));
    const links = [...content.matchAll(/\/post\/([^\s"')\]]+)/g)].map((m) => {
      try { return decodeURIComponent(m[1]); } catch { return m[1]; }
    });
    dead = [...new Set(links)].filter((s) => s && !set.has(s));
  } catch {}
  checks.push({ ok: dead.length === 0, label: "站内链接有效", detail: dead.length ? `失效：${dead.slice(0, 5).join("、")}` : "无死链" });
  let hit: string[] = [];
  try {
    const st = await getSettings(env.DB);
    const banned = String(st.banned_words || "").split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);
    const hay = title + content;
    hit = banned.filter((w) => hay.includes(w));
  } catch {}
  checks.push({ ok: hit.length === 0, label: "敏感词", detail: hit.length ? `命中：${hit.slice(0, 5).join("、")}` : "未命中" });
  const passed = checks.filter((c) => c.ok).length;
  const score = Math.round((passed / checks.length) * 100);
  await logAudit(env.DB, { actor: user!.username, action: "preflight", target: String(p.slug || p.id), detail: `score=${score}` });
  return json({ ok: score >= 80, score, checks, title: p.title, slug: p.slug });
}
  return undefined;
}

const run = async (c: Context<ApiHonoEnv>) => (await handleAdmin(contextOf(c))) ?? json({ error: "Not Found" }, 404);
adminRoutes.all("/merge/*", run);
adminRoutes.all("/admin/*", run);
