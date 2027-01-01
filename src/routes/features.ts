/// <reference types="@cloudflare/workers-types" />
/** 后台新功能域（P0–P2）：合集章节编排 / AI 选题工坊 / Markdown 导入 /
 *  短链归因 / 全站巡检与推送中心 / 站内通知 / 站点时光机 / 媒体压缩 / 内容健康分 / 访客角色。
 *  全部采用 Hono 显式路由，挂载在 adminRoutes 之前，互不干扰既有契约。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiHonoEnv } from "./context";
import type { Env } from "../types";
import { json, isAdmin, readJson } from "../util";
import { createPost, getPostById, logAudit } from "../db";
import { COLLECTION_MARK, PAGEBREAK } from "../merge";
import { callAI, embedText, genCoverImage, upsertVector } from "../ai";
import { submitIndexNow, SITE_HOST } from "../site-notify";
import { pushNotification, listNotifications } from "../notify";
import { resolveShortLinkTarget, newShortCode } from "../shortlink";
import { viewerCookie, clearViewerCookie } from "../auth";

export const featuresRoutes = new Hono<ApiHonoEnv>();

const admin = (c: Context<ApiHonoEnv>) => isAdmin(c.get("user"));
const deny = () => json({ error: "需要管理员权限" }, 401);

/** 英文无文字封面提示词，避免 FLUX 生成中文乱码 */
function coverPrompt(title: string, tags: string): string {
  const t = `${title} ${tags}`;
  const health = /养生|健康|中医|食疗|睡眠|气血|穴位|茶|粥|调理|减脂/.test(t);
  const kali = /kali|渗透|安全|黑客|linux|漏洞/i.test(t);
  const game = /游戏|ai 代理|agent|python/.test(t);
  if (health) return `Minimal editorial illustration for a wellness blog, soft sage green and warm cream, botanical leaves and ceramic tea cup, abundant negative space, flat vector style, no text, no letters, no words, 16:9`;
  if (kali) return `Minimal cyber security editorial illustration, deep navy and neon teal, glowing shield and radar rings over abstract terminal grid, flat vector style, abundant negative space, no text, no letters, no words, 16:9`;
  if (game) return `Minimal tech editorial illustration, indigo and violet gradient, friendly small robot with game controller over abstract grid map, flat vector style, abundant negative space, no text, no letters, no words, 16:9`;
  return `Minimal modern tech editorial illustration, deep blue and violet gradient, abstract neural network nodes and geometric lines, flat vector style, abundant negative space, no text, no letters, no words, 16:9`;
}

/* ═══════════════════════════════════════════════════════════════════
   ① 合集章节编排：读取 / 重排 / 拆出 / 插入
   正文格式沿用 merge.ts：首行 <!--COLLECTION:[ids]-->，章节间 <!--PAGEBREAK-->
   ═══════════════════════════════════════════════════════════════════ */

interface CollectionDoc {
  ids: number[];
  pages: string[];
  titles: string[];
}

function parseCollectionDoc(raw: string): CollectionDoc | null {
  const src = String(raw || "");
  const m = src.match(/^<!--COLLECTION:(\[[^\]]*\])-->\s*/);
  if (!m) return null;
  let ids: number[] = [];
  try { ids = JSON.parse(m[1]).filter((n: any) => Number.isFinite(Number(n))).map(Number); } catch {}
  const pages = src.slice(m[0].length).split(PAGEBREAK).map((s) => s.trim()).filter(Boolean);
  if (pages.length < 2) return null;
  const titles = pages.map((p, i) => {
    const h = p.match(/^##\s+([^\r\n]+)/);
    return (h ? h[1] : `第 ${i + 1} 章`).trim();
  });
  return { ids, pages, titles };
}

function serializeCollectionDoc(ids: number[], pages: string[]): string {
  return `${COLLECTION_MARK}${JSON.stringify(ids)}-->\n\n${pages.join(`\n\n${PAGEBREAK}\n\n`)}\n`;
}

async function collectionDetail(env: Env, id: number) {
  const p = await getPostById(env.DB, id);
  if (!p || p.deleted_at != null) return null;
  const doc = parseCollectionDoc(p.content);
  if (!doc) return null;
  const srcRows = doc.ids.length
    ? await env.DB.prepare(`SELECT id, slug, title, deleted_at FROM posts WHERE id IN (${doc.ids.map(() => "?").join(",")})`).bind(...doc.ids).all() as any
    : { results: [] };
  const srcMap = new Map<number, any>((srcRows.results || []).map((r: any) => [Number(r.id), r]));
  const chapters = doc.pages.map((page, i) => {
    const src = srcMap.get(doc.ids[i]);
    return {
      index: i,
      title: doc.titles[i],
      sourceId: doc.ids[i] ?? null,
      sourceSlug: src?.slug ?? null,
      sourceTrashed: src ? src.deleted_at != null : null,
      chars: page.length,
      page,
    };
  });
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    cover: p.cover,
    status: p.status,
    chapterCount: chapters.length,
    totalChars: chapters.reduce((n, c) => n + c.chars, 0),
    chapters,
  };
}

featuresRoutes.get("/collections", async (c) => {
  if (!admin(c)) return deny();
  const rows = await c.env.DB.prepare(
    "SELECT id FROM posts WHERE deleted_at IS NULL AND content LIKE ? ORDER BY id DESC"
  ).bind(`${COLLECTION_MARK}%`).all() as any;
  const list = [];
  for (const r of (rows.results || []) as any[]) {
    const d = await collectionDetail(c.env, Number(r.id));
    if (d) list.push({ ...d, chapters: undefined });
  }
  return json({ collections: list, count: list.length });
});

featuresRoutes.get("/collections/:id", async (c) => {
  if (!admin(c)) return deny();
  const id = Number(c.req.param("id"));
  const d = Number.isFinite(id) ? await collectionDetail(c.env, id) : null;
  return d ? json(d) : json({ error: "合集不存在" }, 404);
});

featuresRoutes.post("/collections/:id/reorder", async (c) => {
  if (!admin(c)) return deny();
  const id = Number(c.req.param("id"));
  const p = Number.isFinite(id) ? await getPostById(c.env.DB, id) : null;
  const doc = p ? parseCollectionDoc(p.content) : null;
  if (!doc) return json({ error: "合集不存在" }, 404);
  const body = await readJson(c.req.raw);
  const order = Array.isArray(body.order) ? body.order.map(Number) : [];
  if (order.length !== doc.pages.length || new Set(order).size !== doc.pages.length || order.some((n: number) => !Number.isInteger(n) || n < 0 || n >= doc.pages.length)) {
    return json({ error: "章节顺序无效" }, 400);
  }
  const pages = order.map((i: number) => doc.pages[i]);
  const ids = order.map((i: number) => doc.ids[i] ?? 0);
  await c.env.DB.prepare("UPDATE posts SET content = ?, updated_at = ? WHERE id = ?")
    .bind(serializeCollectionDoc(ids, pages), Date.now(), id).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "collection_reorder", target: `#${id} ${p!.title}`, detail: order.map((i: number) => i + 1).join(",") });
  return json({ ok: true, chapterCount: pages.length });
});

featuresRoutes.post("/collections/:id/chapter", async (c) => {
  if (!admin(c)) return deny();
  const id = Number(c.req.param("id"));
  const p = Number.isFinite(id) ? await getPostById(c.env.DB, id) : null;
  const doc = p ? parseCollectionDoc(p.content) : null;
  if (!doc) return json({ error: "合集不存在" }, 404);
  const body = await readJson(c.req.raw);
  const action = String(body.action || "");
  const index = Number(body.index);

  if (action === "extract") {
    if (!Number.isInteger(index) || index < 0 || index >= doc.pages.length) return json({ error: "章节序号无效" }, 400);
    if (doc.pages.length <= 2) return json({ error: "合集至少保留 2 章" }, 400);
    const page = doc.pages[index];
    const srcId = doc.ids[index];
    let article: any = null;
    if (srcId > 0) {
      const orig = await getPostById(c.env.DB, srcId);
      if (orig && orig.deleted_at != null) {
        await c.env.DB.prepare("UPDATE posts SET deleted_at = NULL WHERE id = ?").bind(srcId).run();
        article = await getPostById(c.env.DB, srcId);
      }
    }
    if (!article) {
      const title = doc.titles[index];
      const content = page.replace(/^##\s+[^\r\n]*(?:\r?\n|$)/, "").trim();
      article = await createPost(c.env.DB, {
        title, content, status: "draft", author_id: c.get("user")!.id,
        excerpt: content.replace(/[#>*`\-\s]/g, "").slice(0, 120),
      });
    }
    const pages = doc.pages.filter((_, i) => i !== index);
    const ids = doc.ids.filter((_, i) => i !== index);
    await c.env.DB.prepare("UPDATE posts SET content = ?, updated_at = ? WHERE id = ?")
      .bind(serializeCollectionDoc(ids, pages), Date.now(), id).run();
    await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "collection_extract", target: `#${id} ${p!.title}`, detail: `拆出「${doc.titles[index]}」→ #${article.id}` });
    return json({ ok: true, articleId: article.id, articleSlug: article.slug, chapterCount: pages.length });
  }

  if (action === "insert") {
    const srcId = Number(body.sourceId);
    const src = Number.isFinite(srcId) ? await getPostById(c.env.DB, srcId) : null;
    if (!src || src.deleted_at != null || String(src.content || "").startsWith(COLLECTION_MARK)) {
      return json({ error: "来源文章不可用或本身就是合集" }, 400);
    }
    const pos = Number.isInteger(index) && index >= 0 && index <= doc.pages.length ? index : doc.pages.length;
    const newPage = `## ${String(src.title || "未命名文章").trim()}\n\n${String(src.content || "").replace(/^#\s+[^\r\n]*(?:\r?\n|$)/, "").trim()}`;
    const pages = [...doc.pages];
    const ids = [...doc.ids];
    pages.splice(pos, 0, newPage);
    ids.splice(Math.min(pos, ids.length), 0, srcId);
    await c.env.DB.prepare("UPDATE posts SET content = ?, updated_at = ? WHERE id = ?")
      .bind(serializeCollectionDoc(ids, pages), Date.now(), id).run();
    await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "collection_insert", target: `#${id} ${p!.title}`, detail: `插入 #${srcId} ${src.title}` });
    return json({ ok: true, chapterCount: pages.length });
  }

  return json({ error: "未知章节操作" }, 400);
});

/* ═══════════════════════════════════════════════════════════════════
   ② AI 选题工坊：聚合搜索/问答/流量知识缺口 → 生成选题 → 存草稿
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/topics", async (c) => {
  if (!admin(c)) return deny();
  const days = Math.min(180, Math.max(1, Number(c.req.query("days")) || 30));
  const since = Date.now() - days * 86400000;
  const gaps: Array<{ source: string; query: string; count: number; lastAt: number }> = [];
  try {
    const s = await c.env.DB.prepare(
      "SELECT keyword, COUNT(*) AS n, MAX(created_at) AS last FROM search_log WHERE created_at >= ? AND hits = 0 GROUP BY keyword ORDER BY n DESC LIMIT 12"
    ).bind(since).all() as any;
    for (const r of (s.results || []) as any[]) gaps.push({ source: "零结果搜索", query: String(r.keyword), count: Number(r.n), lastAt: Number(r.last) });
  } catch {}
  try {
    const a = await c.env.DB.prepare(
      "SELECT question, COUNT(*) AS n, MAX(created_at) AS last FROM ai_ask_log WHERE created_at >= ? AND unanswered = 1 GROUP BY question ORDER BY n DESC LIMIT 12"
    ).bind(since).all() as any;
    for (const r of (a.results || []) as any[]) gaps.push({ source: "问答缺口", query: String(r.question), count: Number(r.n), lastAt: Number(r.last) });
  } catch {}
  let trending: any[] = [];
  try {
    const v = await c.env.DB.prepare(
      "SELECT slug, COUNT(*) AS n FROM visit_log WHERE ts >= ? AND slug != '' GROUP BY slug ORDER BY n DESC LIMIT 8"
    ).bind(since).all() as any;
    const titles = await c.env.DB.prepare("SELECT slug, title FROM posts WHERE deleted_at IS NULL").all() as any;
    const tmap = new Map((titles.results || []).map((r: any) => [String(r.slug), String(r.title)]));
    trending = (v.results || []).map((r: any) => ({ slug: r.slug, title: tmap.get(String(r.slug)) || r.slug, views: Number(r.n) }));
  } catch {}
  let recentQuestions: any[] = [];
  try {
    const q = await c.env.DB.prepare("SELECT question, hits, has_reference, unanswered, created_at FROM ai_ask_log ORDER BY id DESC LIMIT 10").all() as any;
    recentQuestions = q.results || [];
  } catch {}
  gaps.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  return json({ days, gaps: gaps.slice(0, 16), trending, recentQuestions, generatedAt: Date.now() });
});

featuresRoutes.post("/admin/topics", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const question = String(body.question || "").trim().slice(0, 300);
  if (!question) return json({ error: "请输入选题方向或读者问题" }, 400);
  const fallback = () => ({
    title: question.endsWith("？") || question.endsWith("?") ? question.replace(/[？?]$/, "") : `${question}：完整实践指南`,
    outline: [`${question}的背景与常见问题`, "核心概念与关键步骤", "实战示例与避坑清单", "总结与延伸阅读"],
    lead: `围绕「${question}」，本文从原理到实践梳理一套可直接落地的思路，帮助读者快速建立完整认知。`,
    tags: ["AI", "实践"],
    degraded: true,
  });
  try {
    const raw = await callAI(
      c.env,
      '你是中文技术博客的主编。根据选题方向输出严格 JSON：{"title":"25字以内标题","outline":["章节1","章节2","章节3","章节4"],"lead":"120字以内开篇导语","tags":["标签1","标签2","标签3"]}。只输出 JSON，不要其它文字。',
      `选题/读者问题：${question}`
    );
    const m = String(raw || "").match(/\{[\s\S]*\}/);
    if (!m) return json(fallback());
    const j = JSON.parse(m[0]);
    const title = String(j.title || "").trim().slice(0, 80) || fallback().title;
    const outline = Array.isArray(j.outline) ? j.outline.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 8) : fallback().outline;
    const lead = String(j.lead || "").trim().slice(0, 400) || fallback().lead;
    const tags = Array.isArray(j.tags) ? j.tags.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 6) : fallback().tags;
    return json({ title, outline, lead, tags, degraded: false });
  } catch {
    return json(fallback());
  }
});

featuresRoutes.post("/admin/topics/draft", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const title = String(body.title || "").trim();
  if (!title) return json({ error: "标题不能为空" }, 400);
  const outline = Array.isArray(body.outline) ? body.outline.map(String).filter(Boolean) : [];
  const lead = String(body.lead || "").trim();
  const content = [
    lead,
    ...outline.map((h: string, i: number) => `## ${i + 1}. ${h}\n\n（待补充：围绕「${h}」展开原理、示例与实操要点。）`),
  ].join("\n\n");
  const tags = Array.isArray(body.tags) ? body.tags.map(String).filter(Boolean).join(",") : "";
  const row = await createPost(c.env.DB, {
    title, content, excerpt: lead.slice(0, 200) || undefined, tags,
    status: "draft", author_id: c.get("user")!.id,
  });
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "topic_draft", target: `#${row.id} ${title}` });
  return json({ ok: true, id: row.id, slug: row.slug, editHash: `#/admin/edit/${row.id}` }, 201);
});

/* ═══════════════════════════════════════════════════════════════════
   ③ Markdown 批量导入：frontmatter / 去重 / 草稿入库 / 可选自动配图
   ═══════════════════════════════════════════════════════════════════ */

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const text = String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n---\s*\n?/);
  const meta: Record<string, string> = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^([A-Za-z0-9_\-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      let v = kv[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      meta[kv[1].toLowerCase()] = v;
    }
  }
  return { meta, body: m ? text.slice(m[0].length).trim() : text.trim() };
}

featuresRoutes.post("/admin/import", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const items = Array.isArray(body.items) ? body.items.slice(0, 20) : [];
  if (!items.length) return json({ error: "没有可导入的 Markdown 文件" }, 400);
  const defaultStatus = body.status === "published" ? "published" : "draft";
  const autoCover = !!body.autoCover;
  const existing = await c.env.DB.prepare("SELECT id, title, slug FROM posts").all() as any;
  const titleSet = new Set((existing.results || []).map((r: any) => String(r.title).trim().toLowerCase()));
  const slugSet = new Set((existing.results || []).map((r: any) => String(r.slug).trim().toLowerCase()));
  const imported: any[] = [];
  const skipped: any[] = [];
  const failed: any[] = [];
  let coverUsed = 0;

  for (const it of items) {
    const filename = String(it?.filename || "未命名.md");
    const raw = String(it?.content || "");
    const { meta, body: md } = parseFrontmatter(raw);
    const h1 = md.match(/^#\s+([^\r\n]+)/);
    const title = (meta.title || (h1 ? h1[1] : "") || filename.replace(/\.md$/i, "")).trim();
    if (!title) { failed.push({ filename, error: "无法解析标题" }); continue; }
    const tkey = title.toLowerCase();
    if (titleSet.has(tkey) || (meta.slug && slugSet.has(String(meta.slug).toLowerCase()))) {
      skipped.push({ filename, title, reason: "已存在同名文章" });
      continue;
    }
    try {
      const tags = meta.tags || meta.category || "";
      const status = meta.status === "published" || meta.status === "private" ? meta.status : defaultStatus;
      let cover = meta.cover || "";
      if (!cover && autoCover && coverUsed < 3) {
        try { cover = await genCoverImage(c.env, coverPrompt(title, tags)); coverUsed++; } catch {}
      }
      const emb = await embedText(c.env, `${title}\n${md.slice(0, 6000)}`);
      const row = await createPost(c.env.DB, {
        title, content: md,
        excerpt: meta.excerpt || undefined,
        cover: cover || undefined,
        status, visibility: status === "private" ? "private" : "public",
        tags, embedding: emb || undefined,
        author_id: c.get("user")!.id,
      });
      if (emb && row?.slug) await upsertVector(c.env, row.slug, emb, { title: row.title, tags: row.tags, cover: row.cover });
      titleSet.add(tkey);
      if (row.slug) slugSet.add(String(row.slug).toLowerCase());
      imported.push({ filename, id: row.id, title, slug: row.slug, status, cover: !!row.cover });
    } catch (e: any) {
      failed.push({ filename, title, error: (e && e.message) || "导入失败" });
    }
  }
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "md_import", target: `${imported.length} 篇`, detail: `跳过 ${skipped.length} / 失败 ${failed.length}` });
  return json({ ok: true, imported, skipped, failed, counts: { imported: imported.length, skipped: skipped.length, failed: failed.length } });
});

/* ═══════════════════════════════════════════════════════════════════
   ④ 短链 /s/:code 与渠道追踪
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/shortlinks", async (c) => {
  if (!admin(c)) return deny();
  const rows = await c.env.DB.prepare("SELECT * FROM short_links ORDER BY created_at DESC LIMIT 100").all() as any;
  return json({ links: rows.results || [], host: SITE_HOST });
});

featuresRoutes.post("/admin/shortlinks", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const target = String(body.target || "").trim();
  if (!resolveShortLinkTarget(target, "", "x")) return json({ error: "目标需为站内路径或 http(s) 链接" }, 400);
  const channel = String(body.channel || "").trim().slice(0, 40);
  const title = String(body.title || "").trim().slice(0, 120);
  let code = String(body.code || "").trim().toLowerCase();
  if (code) {
    if (!/^[a-z0-9_-]{3,24}$/.test(code)) return json({ error: "短码仅支持 3–24 位字母、数字、下划线或连字符" }, 400);
    const exists = await c.env.DB.prepare("SELECT code FROM short_links WHERE code = ?").bind(code).first();
    if (exists) return json({ error: "该短码已存在" }, 409);
  } else {
    for (let i = 0; i < 4; i++) {
      code = newShortCode();
      const exists = await c.env.DB.prepare("SELECT code FROM short_links WHERE code = ?").bind(code).first();
      if (!exists) break;
    }
  }
  await c.env.DB.prepare(
    "INSERT INTO short_links (code, target, channel, title, clicks, created_at, created_by) VALUES (?, ?, ?, ?, 0, ?, ?)"
  ).bind(code, target, channel, title, Date.now(), c.get("user")!.username).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "shortlink_create", target: code, detail: `${channel || "direct"} → ${target}` });
  return json({ ok: true, code, url: `/s/${code}`, fullUrl: resolveShortLinkTarget(target, channel, code) }, 201);
});

featuresRoutes.delete("/admin/shortlinks/:code", async (c) => {
  if (!admin(c)) return deny();
  const code = String(c.req.param("code") || "");
  await c.env.DB.prepare("DELETE FROM short_links WHERE code = ?").bind(code).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "shortlink_delete", target: code });
  return json({ ok: true });
});

/* ═══════════════════════════════════════════════════════════════════
   ⑤ 全站巡检与推送状态中心
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/crawl", async (c) => {
  if (!admin(c)) return deny();
  const rows = await c.env.DB.prepare("SELECT id, scope, total, broken, created_at FROM crawl_log ORDER BY id DESC LIMIT 20").all() as any;
  return json({ history: rows.results || [] });
});

featuresRoutes.post("/admin/crawl", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const scope = String(body.scope || "all");
  const posts = await c.env.DB.prepare("SELECT id, slug, title, cover, content FROM posts WHERE deleted_at IS NULL").all() as any;
  const targets = new Map<string, string>();
  for (const p of (posts.results || []) as any[]) {
    const from = `#${p.id} ${p.title}`;
    if (p.cover && (scope === "all" || scope === "images")) targets.set(String(p.cover), from);
    const text = String(p.content || "");
    if (scope === "all" || scope === "images") {
      for (const m of text.matchAll(/\/api\/files\/[A-Za-z0-9._\/-]+/g)) targets.set(m[0], from);
    }
    if (scope === "all" || scope === "links") {
      for (const m of text.matchAll(/\/post\/([^\s"')\]]+)/g)) targets.set(`/post/${m[1].split("?")[0]}`, from);
    }
  }
  const entries = [...targets.entries()].slice(0, 80);
  const broken: Array<{ url: string; status: number; from: string }> = [];
  // 直接查 R2 与 D1，不通过公网回环请求自身（避免边缘代理 522 误报，且更快更准）
  const slugRows = await c.env.DB.prepare("SELECT slug FROM posts WHERE deleted_at IS NULL").all() as any;
  const slugSet = new Set((slugRows.results || []).map((r: any) => String(r.slug)));
  for (let i = 0; i < entries.length; i += 4) {
    const batch = entries.slice(i, i + 4);
    await Promise.all(batch.map(async ([url, from]) => {
      if (url.startsWith("/api/files/")) {
        const key = url.slice("/api/files/".length);
        try { if (!(await c.env.BUCKET.get(key))) broken.push({ url, status: 404, from }); }
        catch { broken.push({ url, status: 0, from }); }
      } else if (url.startsWith("/post/")) {
        let slug = url.slice("/post/".length).split("?")[0];
        try { slug = decodeURIComponent(slug); } catch {}
        if (!slugSet.has(slug)) broken.push({ url, status: 404, from });
      }
    }));
  }
  await c.env.DB.prepare("INSERT INTO crawl_log (scope, total, broken, details, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(scope, entries.length, broken.length, JSON.stringify(broken.slice(0, 50)), Date.now()).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "site_crawl", target: scope, detail: `${entries.length} 项，异常 ${broken.length}` });
  if (broken.length) await pushNotification(c.env.DB, { type: "crawl", title: `全站巡检发现 ${broken.length} 处异常`, body: "请查看「全站巡检」明细", level: "warning" });
  return json({ ok: true, scope, total: entries.length, brokenCount: broken.length, broken, checkedAt: Date.now() });
});

featuresRoutes.get("/admin/push-status", async (c) => {
  if (!admin(c)) return deny();
  const idx = await c.env.DB.prepare("SELECT * FROM indexnow_log ORDER BY created_at DESC LIMIT 30").all() as any;
  const stat = await c.env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 200 THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN status != 200 THEN 1 ELSE 0 END) AS failed FROM indexnow_log"
  ).first() as any;
  const hooks = await c.env.DB.prepare("SELECT * FROM audit_log WHERE action = 'webhook_fire' ORDER BY id DESC LIMIT 20").all() as any;
  const crawl = await c.env.DB.prepare("SELECT id, scope, total, broken, created_at FROM crawl_log ORDER BY id DESC LIMIT 1").first() as any;
  return json({
    indexnow: { items: idx.results || [], total: Number(stat?.total) || 0, ok: Number(stat?.ok) || 0, failed: Number(stat?.failed) || 0 },
    webhooks: hooks.results || [],
    lastCrawl: crawl || null,
  });
});

featuresRoutes.post("/admin/push/retry", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const url = String(body.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return json({ error: "请提供完整的 http(s) URL" }, 400);
  await submitIndexNow(c.env, [url]);
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "indexnow_retry", target: url });
  return json({ ok: true });
});

/* ═══════════════════════════════════════════════════════════════════
   ⑥ 站内通知中心
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/notifications", async (c) => {
  if (!admin(c)) return deny();
  return json(await listNotifications(c.env.DB, 30));
});

featuresRoutes.post("/admin/notifications/read", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const id = Number(body.id);
  if (Number.isFinite(id) && id > 0) await c.env.DB.prepare("UPDATE notifications SET read = 1 WHERE id = ?").bind(id).run();
  else await c.env.DB.prepare("UPDATE notifications SET read = 1 WHERE read = 0").run();
  return json({ ok: true });
});

/* ═══════════════════════════════════════════════════════════════════
   ⑦ 站点时光机：带备注快照 / 差异对比 / 确认后一键回滚
   ═══════════════════════════════════════════════════════════════════ */

interface SnapshotPayload {
  posts: any[];
  settings: Record<string, string>;
  comments: any[];
}

featuresRoutes.get("/admin/snapshots", async (c) => {
  if (!admin(c)) return deny();
  const rows = await c.env.DB.prepare("SELECT id, label, created_at, created_by, length(payload) AS bytes FROM site_snapshots ORDER BY id DESC LIMIT 20").all() as any;
  const list = (rows.results || []).map((r: any) => ({
    id: r.id, label: r.label, created_at: r.created_at, created_by: r.created_by, bytes: r.bytes,
  }));
  return json({ snapshots: list });
});

featuresRoutes.post("/admin/snapshots", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const label = String(body.label || "").trim().slice(0, 120) || `快照 ${new Date().toLocaleString("zh-CN")}`;
  const posts = await c.env.DB.prepare(
    "SELECT id, slug, title, content, excerpt, cover, tags, status, visibility, created_at, updated_at FROM posts WHERE deleted_at IS NULL"
  ).all() as any;
  const settings = await c.env.DB.prepare("SELECT key, value FROM settings").all() as any;
  const comments = await c.env.DB.prepare("SELECT id, post_slug, author, content, status, created_at FROM comments").all() as any;
  const payload: SnapshotPayload = {
    posts: (posts.results || []).map((p: any) => ({ ...p })),
    settings: Object.fromEntries((settings.results || []).map((r: any) => [r.key, r.value])),
    comments: (comments.results || []) as any[],
  };
  await c.env.DB.prepare("INSERT INTO site_snapshots (label, payload, created_at, created_by) VALUES (?, ?, ?, ?)")
    .bind(label, JSON.stringify(payload), Date.now(), c.get("user")!.username).run();
  // 最多保留 10 份快照
  await c.env.DB.prepare("DELETE FROM site_snapshots WHERE id NOT IN (SELECT id FROM site_snapshots ORDER BY id DESC LIMIT 10)").run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "snapshot_create", target: label, detail: `${payload.posts.length} 篇` });
  await pushNotification(c.env.DB, { type: "snapshot", title: "站点快照已创建", body: label, level: "success" });
  return json({ ok: true, label, posts: payload.posts.length }, 201);
});

featuresRoutes.get("/admin/snapshots/:id/diff", async (c) => {
  if (!admin(c)) return deny();
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT * FROM site_snapshots WHERE id = ?").bind(id).first() as any;
  if (!row) return json({ error: "快照不存在" }, 404);
  let snap: SnapshotPayload;
  try { snap = JSON.parse(row.payload); } catch { return json({ error: "快照损坏" }, 500); }
  const cur = await c.env.DB.prepare("SELECT id, slug, title, content, excerpt, tags, status, updated_at FROM posts WHERE deleted_at IS NULL").all() as any;
  const curMap = new Map<number, any>((cur.results || []).map((p: any) => [Number(p.id), p]));
  const snapMap = new Map<number, any>((snap.posts || []).map((p: any) => [Number(p.id), p]));
  const changed: any[] = [];
  const added: any[] = [];
  for (const p of snap.posts || []) {
    const now = curMap.get(Number(p.id));
    if (!now) { changed.push({ id: p.id, title: p.title, kind: "快照中有、当前已删除" }); continue; }
    const diffs: string[] = [];
    if (now.title !== p.title) diffs.push("标题");
    if (now.content !== p.content) diffs.push("正文");
    if (now.excerpt !== p.excerpt) diffs.push("摘要");
    if (now.tags !== p.tags) diffs.push("标签");
    if (now.status !== p.status) diffs.push("状态");
    if (diffs.length) changed.push({ id: p.id, title: now.title, kind: diffs.join(" / ") });
  }
  for (const p of (cur.results || []) as any[]) if (!snapMap.has(Number(p.id))) added.push({ id: p.id, title: p.title });
  return json({ id: row.id, label: row.label, created_at: row.created_at, snapshotPosts: (snap.posts || []).length, currentPosts: (cur.results || []).length, changed, added });
});

featuresRoutes.post("/admin/snapshots/:id/restore", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  if (body.confirm !== true) return json({ error: "请确认回滚操作" }, 400);
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT * FROM site_snapshots WHERE id = ?").bind(id).first() as any;
  if (!row) return json({ error: "快照不存在" }, 404);
  let snap: SnapshotPayload;
  try { snap = JSON.parse(row.payload); } catch { return json({ error: "快照损坏" }, 500); }
  let updated = 0, inserted = 0;
  for (const p of snap.posts || []) {
    const ex = await c.env.DB.prepare("SELECT id FROM posts WHERE id = ?").bind(p.id).first();
    if (ex) {
      await c.env.DB.prepare(
        "UPDATE posts SET slug = ?, title = ?, content = ?, excerpt = ?, cover = ?, tags = ?, status = ?, visibility = ?, updated_at = ? WHERE id = ?"
      ).bind(p.slug, p.title, p.content, p.excerpt, p.cover, p.tags, p.status, p.visibility, Date.now(), p.id).run();
      updated++;
    } else {
      await c.env.DB.prepare(
        "INSERT INTO posts (id, slug, title, content, excerpt, cover, tags, status, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(p.id, p.slug, p.title, p.content, p.excerpt, p.cover, p.tags, p.status, p.visibility, p.created_at || Date.now(), Date.now()).run();
      inserted++;
    }
  }
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "snapshot_restore", target: `#${id} ${row.label}`, detail: `更新 ${updated} / 补回 ${inserted}` });
  return json({ ok: true, updated, inserted, note: "快照后新增的文章不会被自动删除" });
});

/* ═══════════════════════════════════════════════════════════════════
   ⑨ 内容健康分与互动排行
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/health", async (c) => {
  if (!admin(c)) return deny();
  const posts = await c.env.DB.prepare(
    "SELECT id, slug, title, excerpt, cover, tags, status, views, updated_at, created_at, " +
    "LENGTH(COALESCE(content,'')) AS content_len FROM posts WHERE deleted_at IS NULL"
  ).all() as any;
  const reacts = await c.env.DB.prepare("SELECT post_id, COUNT(*) AS n FROM reactions GROUP BY post_id").all() as any;
  const comms = await c.env.DB.prepare("SELECT post_slug, COUNT(*) AS n FROM comments WHERE status='approved' GROUP BY post_slug").all() as any;
  const sum = await c.env.DB.prepare("SELECT post_id FROM ai_summary").all() as any;
  const rMap = new Map<number, number>((reacts.results || []).map((r: any) => [Number(r.post_id), Number(r.n)]));
  const cMap = new Map<string, number>((comms.results || []).map((r: any) => [String(r.post_slug), Number(r.n)]));
  const sSet = new Set<number>((sum.results || []).map((r: any) => Number(r.post_id)));
  const now = Date.now();
  const items = ((posts.results || []) as any[]).map((p) => {
    const tags = String(p.tags || "[]");
    let quality = 0;
    if (p.cover) quality += 10;
    if (p.excerpt) quality += 10;
    if (tags !== "[]" && tags.length > 2) quality += 10;
    if (Number(p.content_len) >= 300) quality += 10;
    if (sSet.has(Number(p.id))) quality += 5;
    const views = Number(p.views) || 0;
    const react = rMap.get(Number(p.id)) || 0;
    const comments = cMap.get(String(p.slug)) || 0;
    const traffic = Math.min(20, Math.round(Math.log10(views + 1) * 7));
    const engage = Math.min(15, react * 3 + comments * 5);
    const ageDays = (now - (Number(p.updated_at) || Number(p.created_at) || now)) / 86400000;
    const fresh = ageDays <= 90 ? 10 : ageDays <= 180 ? 5 : 0;
    const score = Math.min(100, quality + traffic + engage + fresh);
    return { id: p.id, slug: p.slug, title: p.title, status: p.status, views, reactions: react, comments, hasSummary: sSet.has(Number(p.id)), ageDays: Math.round(ageDays), score };
  });
  items.sort((a, b) => b.score - a.score);
  const avg = items.length ? Math.round(items.reduce((s, x) => s + x.score, 0) / items.length) : 0;
  const median = items.length ? [...items].sort((a, b) => a.views - b.views)[Math.floor(items.length / 2)].views : 0;
  return json({
    average: avg,
    total: items.length,
    top: items.filter((x) => x.score >= 75).slice(0, 10),
    highTrafficLowEngagement: items.filter((x) => x.views >= Math.max(median, 10) && x.reactions + x.comments === 0).slice(0, 10),
    stale: items.filter((x) => x.ageDays > 180).sort((a, b) => b.views - a.views).slice(0, 10),
    all: items.slice(0, 40),
  });
});

/* ═══════════════════════════════════════════════════════════════════
   ⑩ 只读访客口令 / viewer 角色
   ═══════════════════════════════════════════════════════════════════ */

featuresRoutes.get("/admin/viewer", async (c) => {
  if (!admin(c)) return deny();
  const rows = await c.env.DB.prepare("SELECT token, label, created_at, expires_at, last_used, hits FROM viewer_tokens ORDER BY created_at DESC").all() as any;
  return json({ tokens: rows.results || [] });
});

featuresRoutes.post("/admin/viewer", async (c) => {
  if (!admin(c)) return deny();
  const body = await readJson(c.req.raw);
  const label = String(body.label || "只读访客").trim().slice(0, 80);
  const days = Math.min(365, Math.max(1, Number(body.days) || 30));
  const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  await c.env.DB.prepare("INSERT INTO viewer_tokens (token, label, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(token, label, now, now + days * 86400000).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "viewer_create", target: label, detail: `${days} 天` });
  return json({ ok: true, token, label, expiresAt: now + days * 86400000 }, 201);
});

featuresRoutes.delete("/admin/viewer/:token", async (c) => {
  if (!admin(c)) return deny();
  await c.env.DB.prepare("DELETE FROM viewer_tokens WHERE token = ?").bind(String(c.req.param("token"))).run();
  await logAudit(c.env.DB, { actor: c.get("user")!.username, action: "viewer_revoke", target: String(c.req.param("token")).slice(0, 8) + "…" });
  return json({ ok: true });
});

featuresRoutes.post("/auth/viewer/login", async (c) => {
  const body = await readJson(c.req.raw);
  const token = String(body.token || "").trim();
  if (!token) return json({ error: "请输入访客口令" }, 400);
  const row = await c.env.DB.prepare("SELECT token FROM viewer_tokens WHERE token = ? AND expires_at > ?").bind(token, Date.now()).first();
  if (!row) return json({ error: "口令无效或已过期" }, 401);
  const secure = new URL(c.req.url).protocol === "https:" || c.req.header("cf-visitor")?.includes('"scheme":"https"') === true;
  return json({ ok: true, role: "viewer" }, 200, { "set-cookie": viewerCookie(token, 60 * 60 * 24 * 30, secure) });
});

featuresRoutes.post("/auth/viewer/logout", async (c) => {
  const secure = new URL(c.req.url).protocol === "https:" || c.req.header("cf-visitor")?.includes('"scheme":"https"') === true;
  return json({ ok: true }, 200, { "set-cookie": clearViewerCookie(secure) });
});

/** 只读数据总览：管理员与 viewer 均可读取，不含任何写操作 */
featuresRoutes.get("/viewer/overview", async (c) => {
  const u = c.get("user");
  if (!u || (u.role !== "admin" && u.role !== "viewer")) return deny();
  const posts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE deleted_at IS NULL").first() as any;
  const views = await c.env.DB.prepare("SELECT COALESCE(SUM(views),0) AS n FROM posts WHERE deleted_at IS NULL").first() as any;
  const comments = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE status='approved'").first() as any;
  const search = await c.env.DB.prepare("SELECT keyword, COUNT(*) AS n FROM search_log GROUP BY keyword ORDER BY n DESC LIMIT 8").all() as any;
  const audit = await c.env.DB.prepare("SELECT action, target, created_at FROM audit_log ORDER BY id DESC LIMIT 10").all() as any;
  const visits = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM visit_log WHERE ts >= ?").bind(Date.now() - 30 * 86400000).all() as any;
  return json({
    posts: Number(posts?.n) || 0,
    views: Number(views?.n) || 0,
    comments: Number(comments?.n) || 0,
    visits30d: Number((visits.results || [])[0]?.n) || 0,
    topKeywords: search.results || [],
    recentAudit: audit.results || [],
    role: u.role,
  });
});
