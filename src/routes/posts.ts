/// <reference types="@cloudflare/workers-types" />
/** API 域：文章：列表 / 详情 / 增删改 / 批量 / 回收站 / 版本历史。
 *  由 R26 阶段 1 的 handleApi 按路径原样拆出，契约与兜底顺序保持不变。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiContext } from "./context";
import { contextOf, type ApiHonoEnv } from "./context";
import { json, anonCache, isAdmin, readJson, cardOf } from "../util";
import { listPosts, getPostBySlug, getPostById, createPost, updatePost, softDeletePost, restorePost, purgePost, logAudit, snapshotRevision, listRevisions, getRevision, restoreRevision, getAiSummary, saveAiSummary } from "../db";
import { embedText, upsertVector, generateAiSummary } from "../ai";
import { submitIndexNow, fireWebhooks, SITE_HOST } from "../site-notify";

export const postsRoutes = new Hono<ApiHonoEnv>();

export async function handlePosts({ req, env, seg, method, user }: ApiContext): Promise<Response | undefined> {
// 文章列表
if (method === "GET" && seg.length === 2 && seg[1] === "posts") {
  const url = new URL(req.url);
  const visibility = url.searchParams.get("visibility") || undefined;
  const trash = url.searchParams.get("trash") === "1";
  // 回收站列表仅管理员可见，防止软删除文章被匿名枚举
  if (trash && !isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const rows = await listPosts(env.DB, { admin: isAdmin(user), visibility, trash });
  // summary=1：只返回卡片字段（剔除 content / embedding 等大字段），列表首屏流量下降 90%+
  if (url.searchParams.has("summary")) {
    return json(rows.map(cardOf), 200, anonCache(user, 30));
  }
  return json(rows);
}

// 文章详情（按 slug）
if (method === "GET" && seg.length === 3 && seg[1] === "posts") {
  // Cloudflare Workers 的 url.pathname 不会自动对百分号编码的段解码，
  // 中文 slug 经 encodeURIComponent 后是 %E5%...，需在此 decode 才能匹配库里的中文 slug
  const slug = decodeURIComponent(seg[2]);
  const row = await getPostBySlug(env.DB, slug, { admin: isAdmin(user) });
  return row ? json(row) : json({ error: "文章不存在" }, 404);
}

// 新建文章（管理员）
if (method === "POST" && seg.length === 2 && seg[1] === "posts") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  if (!body.title) return json({ error: "标题不能为空" }, 400);
  const emb = await embedText(env, (body.title || "") + "\n" + (body.content || ""));
  const row = await createPost(env.DB, {
    title: body.title,
    content: body.content || "",
    excerpt: body.excerpt,
    cover: body.cover,
    visibility: body.visibility,
    status: body.status,
    scheduled_at: body.scheduled_at ?? null,
    author_id: user!.id,
    tags: body.tags,
    embedding: emb || undefined,
  });
  // Vectorize 双写：embedding 已在 D1，索引副本 best-effort（失败静默，回退路径完整）
  if (emb && (row as any)?.slug) {
    await upsertVector(env, (row as any).slug, emb, { title: (row as any).title, tags: (row as any).tags, cover: (row as any).cover });
  }
  // 发布期生成 AI 摘要（best-effort，失败不影响发布；手动传入 ai_summary 时优先尊重）
  if ((body.status || "draft") === "published" && (row as any)?.id) {
    try {
      const existing = await getAiSummary(env.DB, (row as any).id);
      if (!existing?.tldr) {
        const summary = await generateAiSummary(env, (row as any).title, (row as any).content);
        await saveAiSummary(env.DB, (row as any).id, summary);
      }
    } catch {}
  }
  if ((body.status || "draft") === "published" && (row as any)?.slug) {
    await submitIndexNow(env, [`https://${SITE_HOST}/post/${(row as any).slug}`]);
    await fireWebhooks(env, row);
  }
  await logAudit(env.DB, { actor: user!.username, action: "post_create", target: `#${(row as any).id} ${(row as any).title}`, detail: body.status || "draft" });
  return json(row, 201);
}

// 更新 / 删除（管理员，按 id）
// 注意：必须排除 bulk，否则 POST /api/posts/bulk 会被下面的 Number("bulk") 判为无效 id
if (seg.length === 3 && seg[1] === "posts" && seg[2] !== "bulk") {
  const id = Number(seg[2]);
  if (!Number.isInteger(id)) return json({ error: "无效 id" }, 400);
  if (method === "PUT") {
    if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
    const body = await readJson(req);
    const existing = await getPostById(env.DB, id, { admin: true });
    if (!existing) return json({ error: "文章不存在" }, 404);
    // 版本历史：改动正文/标题前，把旧状态存一份（内容相同或 90 秒内重复则自动合并）
    const willEdit = (body.content !== undefined && body.content !== existing.content) ||
      (body.title !== undefined && body.title !== existing.title);
    if (willEdit) {
      try { await snapshotRevision(env.DB, id, user!.username); } catch {}
    }
    const emb = await embedText(env, (body.title ?? existing.title) + "\n" + (body.content ?? existing.content));
    const row = await updatePost(env.DB, id, {
      title: body.title,
      content: body.content,
      excerpt: body.excerpt,
      cover: body.cover,
      visibility: body.visibility,
      status: body.status,
      scheduled_at: body.scheduled_at ?? null,
      ai_notes: body.ai_notes,
      tags: body.tags,
      embedding: emb || undefined,
    });
    // Vectorize 双写：仅当本次确实重算了 embedding
    if (emb && row?.slug) {
      await upsertVector(env, row.slug, emb, { title: row.title, tags: row.tags, cover: row.cover });
    }
    // 正文或标题变更时刷新 AI 摘要（手动编辑过的摘要保留，不覆盖；best-effort）
    if (willEdit && row && row.status === "published") {
      try {
        const existing = await getAiSummary(env.DB, id);
        if (!existing || existing.model !== "manual") {
          const summary = await generateAiSummary(env, row.title, row.content);
          await saveAiSummary(env.DB, id, summary);
        }
      } catch {}
    }
    if (row && row.status === "published") {
      await submitIndexNow(env, [`https://${SITE_HOST}/post/${row.slug}`]);
      await fireWebhooks(env, row);
    }
    await logAudit(env.DB, { actor: user!.username, action: "post_update", target: `#${id} ${row?.title || ""}` });
    return row ? json(row) : json({ error: "文章不存在" }, 404);
  }
  if (method === "DELETE") {
    if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
    const existing = await getPostById(env.DB, id, { admin: true });
    if (!existing) return json({ error: "文章不存在" }, 404);
    const ok = await softDeletePost(env.DB, id);
    await logAudit(env.DB, { actor: user!.username, action: "post_delete", target: `#${id} ${existing.title}`, detail: "移入回收站" });
    return ok ? json({ ok: true }) : json({ error: "文章不存在" }, 404);
  }
}

// 回收站：恢复 / 彻底删除（管理员，路径式）
if (seg.length === 4 && seg[1] === "posts") {
  const id = Number(seg[2]);
  if (!Number.isInteger(id)) return json({ error: "无效 id" }, 400);
  if (seg[3] === "restore" && method === "POST") {
    if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
    const existing = await getPostById(env.DB, id, { admin: true, trash: true });
    if (!existing) return json({ error: "文章不存在" }, 404);
    await restorePost(env.DB, id);
    await logAudit(env.DB, { actor: user!.username, action: "post_restore", target: `#${id} ${existing.title}` });
    return json({ ok: true });
  }
  if (seg[3] === "purge" && method === "DELETE") {
    if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
    const existing = await getPostById(env.DB, id, { admin: true, trash: true });
    if (!existing) return json({ error: "文章不存在" }, 404);
    await purgePost(env.DB, id);
    await logAudit(env.DB, { actor: user!.username, action: "post_purge", target: `#${id} ${existing.title}` });
    return json({ ok: true });
  }
}

// 文章批量操作（管理员）：delete(进回收站) / publish / draft / private / purge(彻底删)
if (method === "POST" && seg.length === 3 && seg[1] === "posts" && seg[2] === "bulk") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const ids = Array.isArray(body.ids) ? body.ids.map((x: any) => Number(x)).filter((x: number) => x) : [];
  const action = body.action;
  if (!ids.length || !["delete", "publish", "draft", "private", "purge"].includes(action)) {
    return json({ error: "参数无效" }, 400);
  }
  let n = 0;
  const failed: Array<{ id: number; error: string }> = [];
  for (const id of ids) {
    try {
      const ex = await getPostById(env.DB, id, { admin: true });
      if (!ex) { failed.push({ id, error: "文章不存在" }); continue; }
      if (action === "delete") {
        if (await softDeletePost(env.DB, id)) n++;
        else failed.push({ id, error: "移入回收站失败" });
      } else if (action === "purge") {
        if (await purgePost(env.DB, id)) n++;
        else failed.push({ id, error: "彻底删除失败" });
      } else {
        const newStatus = action === "publish" ? "published" : action === "draft" ? "draft" : "private";
        const vis = action === "private" ? "private" : ex.visibility;
        const row = await updatePost(env.DB, id, { status: newStatus, visibility: vis });
        if (row) {
          n++;
          if (row.status === "published") {
            await submitIndexNow(env, [`https://${SITE_HOST}/post/${row.slug}`]);
            await fireWebhooks(env, row);
          }
        } else failed.push({ id, error: "状态更新失败" });
      }
    } catch {
      failed.push({ id, error: "处理异常" });
    }
  }
  await logAudit(env.DB, { actor: user!.username, action: "post_bulk", target: action, detail: `${n}/${ids.length} 篇` });
  return json({ ok: true, count: n, total: ids.length, failed });
}

/* ── 文章版本历史（管理员）─────────────────────────────────────────────
   GET  /api/posts/:id/revisions            版本列表（轻量，不含正文）
   GET  /api/posts/:id/revisions/:rid       单个版本的完整内容
   POST /api/posts/:id/revisions/:rid/restore  回滚到该版本            */
if (seg.length === 4 && seg[1] === "posts" && seg[3] === "revisions" && method === "GET") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const id = Number(seg[2]);
  if (!Number.isInteger(id)) return json({ error: "无效 id" }, 400);
  return json({ revisions: await listRevisions(env.DB, id) });
}

if (seg.length === 5 && seg[1] === "posts" && seg[3] === "revisions" && method === "GET") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const id = Number(seg[2]);
  const rid = Number(seg[4]);
  if (!Number.isInteger(id) || !Number.isInteger(rid)) return json({ error: "无效 id" }, 400);
  const rev = await getRevision(env.DB, id, rid);
  return rev ? json(rev) : json({ error: "版本不存在" }, 404);
}

if (seg.length === 6 && seg[1] === "posts" && seg[3] === "revisions" && seg[5] === "restore" && method === "POST") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const id = Number(seg[2]);
  const rid = Number(seg[4]);
  if (!Number.isInteger(id) || !Number.isInteger(rid)) return json({ error: "无效 id" }, 400);
  const r = await restoreRevision(env.DB, id, rid, user!.username);
  if (r.ok && r.post) {
    await submitIndexNow(env, [`https://${SITE_HOST}/post/${r.post.slug}`]);
    await logAudit(env.DB, { actor: user!.username, action: "post_restore_version", target: `#${id} ${r.post.title}`, detail: r.msg });
  }
  return json(r, r.ok ? 200 : 400);
}
  return undefined;
}

const run = async (c: Context<ApiHonoEnv>) => (await handlePosts(contextOf(c))) ?? json({ error: "Not Found" }, 404);
postsRoutes.all("/posts", run);
postsRoutes.all("/posts/*", run);
