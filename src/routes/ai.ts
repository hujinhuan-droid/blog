/// <reference types="@cloudflare/workers-types" />
/** API 域：AI：正文处理 / 批注 / 标签 / 封面 / 写作 / 向量化 / 翻译 / 问答 / 连通性测试。
 *  由 R26 阶段 1 的 handleApi 按路径原样拆出，契约与兜底顺序保持不变。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiContext } from "./context";
import { contextOf, type ApiHonoEnv } from "./context";
import { json, isAdmin, readJson } from "../util";
import { listPosts, getPostById, updatePost, getSettings, getAiSummary, saveAiSummary, deleteAiSummary } from "../db";
import { GEMINI_MODEL, callAI, callGemini, callDeepSeek, callGeminiChat, resolveAiKeys, extractJsonArray, embedText, genCoverImage, buildCoverPrompt, cosine, upsertVector, parseEmbedding, generateAiSummary } from "../ai";
import type { AiAction } from "../ai";

export const aiRoutes = new Hono<ApiHonoEnv>();

export async function handleAi({ req, env, seg, method, user }: ApiContext): Promise<Response | undefined> {
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "process") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const action: AiAction =
    body.action === "annotate"
      ? "annotate"
      : body.action === "moderate"
      ? "moderate"
      : body.action === "classify"
      ? "classify"
      : body.action === "summarize"
      ? "summarize"
      : "optimize";
  const title = (body.title || "").toString();
  const content = (body.content || "").toString();
  const model = (body.model || GEMINI_MODEL).toString();
  if (!content.trim()) return json({ error: "正文不能为空" }, 400);
  // 违禁词检测：把作者在「健康管理」里自定义的排查词作为额外指令注入
  let extra: string | undefined;
  if (action === "moderate") {
    const settings = await getSettings(env.DB);
    if (settings.banned_words && settings.banned_words.trim()) {
      extra = `作者自定义重点排查词（出现即标注）：\n${settings.banned_words.trim()}`;
    }
  }
  try {
    const result = await callGemini(env, action, title, content, model, extra);
    // 分类：解析模型返回的 JSON 数组，直接返回标签列表
    if (action === "classify") {
      const tags = extractJsonArray(result);
      if (!tags.length) return json({ error: "AI 未返回有效标签" }, 502);
      return json({ tags });
    }
    // 摘要/SEO：解析模型返回的 JSON，返回 excerpt / seo_description / seo_keywords
    if (action === "summarize") {
      let data: any = null;
      try { data = JSON.parse(result); } catch {}
      if (data && data.excerpt) {
        return json({ excerpt: data.excerpt, seo_description: data.seo_description || "", seo_keywords: data.seo_keywords || "" });
      }
      return json({ excerpt: result, seo_description: "", seo_keywords: "" });
    }
    return json({ result });
  } catch (e: any) {
    return json({ error: e.message || "AI 调用失败" }, 502);
  }
}

// 批量 AI 备注（管理员）：对多篇文章依次生成 AI 备注并写库，避免前端串行多次调用
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "batch-notes") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const ids: number[] = Array.isArray(body.ids)
    ? body.ids.map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x > 0)
    : [];
  if (!ids.length) return json({ error: "未选择文章" }, 400);
  if (ids.length > 30) return json({ error: "单次最多处理 30 篇" }, 400);
  const settings = await getSettings(env.DB);
  const model = (settings.ai_model || GEMINI_MODEL).toString();
  const results: any[] = [];
  for (const id of ids) {
    const post = await getPostById(env.DB, id, { admin: true });
    if (!post) {
      results.push({ id, ok: false, error: "文章不存在" });
      continue;
    }
    if (!post.content || !post.content.trim()) {
      results.push({ id, ok: false, error: "正文为空" });
      continue;
    }
    try {
      const notes = await callGemini(env, "annotate", post.title, post.content, model);
      await updatePost(env.DB, id, { ai_notes: notes });
      results.push({ id, ok: true, title: post.title });
    } catch (e: any) {
      results.push({ id, ok: false, error: e.message || "AI 调用失败" });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  return json({ ok: okCount, total: results.length, results });
}

// 批量 AI 分类（管理员）：对多篇文章依次生成标签并写库，避免前端串行多次调用
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "batch-tags") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const ids: number[] = Array.isArray(body.ids)
    ? body.ids.map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x > 0)
    : [];
  if (!ids.length) return json({ error: "未选择文章" }, 400);
  if (ids.length > 30) return json({ error: "单次最多处理 30 篇" }, 400);
  const settings = await getSettings(env.DB);
  const model = (settings.ai_model || GEMINI_MODEL).toString();
  const results: any[] = [];
  for (const id of ids) {
    const post = await getPostById(env.DB, id, { admin: true });
    if (!post) {
      results.push({ id, ok: false, error: "文章不存在" });
      continue;
    }
    if (!post.content || !post.content.trim()) {
      results.push({ id, ok: false, error: "正文为空" });
      continue;
    }
    try {
      const raw = await callGemini(env, "classify", post.title, post.content, model);
      const tags = extractJsonArray(raw);
      if (!tags.length) {
        results.push({ id, ok: false, error: "AI 未返回有效标签" });
        continue;
      }
      await updatePost(env.DB, id, { tags: JSON.stringify(tags) });
      results.push({ id, ok: true, title: post.title, tags });
    } catch (e: any) {
      results.push({ id, ok: false, error: e.message || "AI 调用失败" });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  return json({ ok: okCount, total: results.length, results });
}

// 单篇 AI 配图（管理员）：Workers AI FLUX 生成封面 → R2 → 返回 URL
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "cover") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const title = (body.title || "").toString();
  const tags = Array.isArray(body.tags) ? body.tags.join("、") : (body.tags || "").toString();
  const prompt =
    (body.prompt && body.prompt.trim()) ||
    buildCoverPrompt(title, tags);
  try {
    const url = await genCoverImage(env, prompt);
    return json({ url });
  } catch (e: any) {
    return json({ error: e.message || "配图生成失败" }, 502);
  }
}

// AI 写作助手（管理员）：用 Workers AI 文本模型做 续写/扩写/缩写/润色/换语气/按指令
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "compose") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const task = (body.task || "continue").toString();
  const text = (body.text || "").toString();
  const instruction = (body.instruction || "").toString();
  if (task !== "instruction" && !text.trim()) return json({ error: "请提供正文内容" }, 400);
  if (task === "instruction" && !instruction.trim()) return json({ error: "请填写写作指令" }, 400);
  const prompts: Record<string, string> = {
    continue: "你是中文写作助手。请基于下面的正文，自然地续写后续内容（1–2 段），保持原文风格与 Markdown 格式，只返回续写部分，不要重复原文，不要任何额外解释或前后缀。",
    expand: "你是中文写作助手。请在不改变原意的前提下，把下面这段内容扩写得更充实（补充细节、例子、解释），保持 Markdown 格式，只返回扩写后的全文，不要任何额外解释。",
    shorten: "你是中文写作助手。请把下面这段内容精简压缩，保留核心信息与 Markdown 格式，只返回精简后的内容，不要任何额外解释。",
    polish: "你是中文写作助手与编辑。请润色下面这段内容，让表达更流畅、准确、专业，修正错别字与语病，保持原意与 Markdown 格式，只返回润色后的全文，不要任何额外解释。",
    tone: "你是中文写作助手。请把下面这段内容改写为更生动、有感染力的口语化语气（适合博客/自媒体），保持原意与 Markdown 格式，只返回改写后的全文，不要任何额外解释。",
    instruction: `请按以下要求处理正文：${instruction}\n只返回处理后的结果，保持 Markdown 格式，不要任何额外解释或前后缀。`,
  };
  const sys = prompts[task] || prompts.continue;
  const userText = task === "instruction" ? text : `标题：${(body.title || "(无标题)")}\n\n正文：\n${text}`;
  try {
    const gen = await callAI(env, sys, userText);
    if (!gen) return json({ error: "AI 未返回内容" }, 502);
    return json({ result: gen });
  } catch (e: any) {
    return json({ error: e.message || "AI 调用失败" }, 502);
  }
}

// 批量重建语义搜索向量（管理员）：为全部文章生成 embedding 写库
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "embed-all") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const posts = await listPosts(env.DB, { admin: true });
  let ok = 0, fail = 0;
  for (const p of posts) {
    try {
      const emb = await embedText(env, (p.title || "") + "\n" + (p.content || ""));
      if (emb) {
        await updatePost(env.DB, p.id, { embedding: JSON.stringify(emb) });
        // 同步灌入 Vectorize 索引（best-effort）
        await upsertVector(env, p.slug, emb, { title: p.title, tags: p.tags, cover: p.cover });
        ok++;
      } else fail++;
    } catch {
      fail++;
    }
  }
  return json({ ok, fail, total: posts.length });
}

// Vectorize 回填（管理员）：把 D1 已有 embedding 灌入向量索引，不重算、零 AI 消耗。
// 首次绑定索引后调用一次即可；重复调用幂等（upsert 按 slug 覆盖）。
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "vector-backfill") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  if (!env.VECTORIZE) return json({ error: "未绑定 VECTORIZE 索引" }, 503);
  const posts = await listPosts(env.DB, { admin: true });
  let ok = 0, skipped = 0, fail = 0;
  for (const p of posts) {
    const emb = parseEmbedding(p.embedding);
    if (!emb) { skipped++; continue; }
    const done = await upsertVector(env, p.slug, emb, { title: p.title, tags: p.tags, cover: p.cover });
    if (done) ok++; else fail++;
  }
  return json({ ok, skipped, fail, total: posts.length });
}

if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "translate") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const text = (body.text || "").toString();
  const target = body.target === "en" ? "en" : body.target === "zht" ? "zht" : "zh";
  if (!text.trim()) return json({ error: "正文不能为空" }, 400);
  const langName = target === "en" ? "English" : target === "zht" ? "繁體中文" : "简体中文";
  const sys = `你是一位专业翻译。请将下面的 Markdown 文章正文翻译成${langName}。保持所有 Markdown 格式与占位符不变，只翻译自然语言内容。只返回翻译后的全文，不要任何额外解释或前后缀。`;
  try {
    const gen = await callAI(env, sys, text);
    if (!gen) return json({ error: "翻译失败" }, 502);
    return json({ text: gen });
  } catch (e: any) {
    return json({ error: e.message || "翻译失败" }, 502);
  }
}

// 站内问答（公开）：检索相关文章 + Workers AI 生成中文回答并附引用
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "ask") {
  const body = await readJson(req);
  const question = (body.question || "").toString().trim();
  if (!question) return json({ error: "请输入问题" }, 400);
  const all = await listPosts(env.DB, { admin: false });
  const qEmb = await embedText(env, question);
  const top = all
    .map((p: any) => {
      let emb: number[] | null = null;
      try { emb = p.embedding ? JSON.parse(p.embedding) : null; } catch {}
      const ql = question.toLowerCase();
      const kw = ((p.title || "") + " " + (p.content || "")).toLowerCase().includes(ql) ? 0.5 : 0;
      const vec = emb && qEmb ? cosine(qEmb, emb) : 0;
      return { p, score: emb && qEmb ? Math.max(kw, 0.4 + 0.6 * vec) : kw };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const ctx = top.map((x: any, i: number) => `【文章${i + 1}】${x.p.title}\n${(x.p.content || "").slice(0, 1500)}`).join("\n\n");
  const refs = top.map((x: any) => ({ title: x.p.title, slug: x.p.slug }));
  const sys = `你是本博客的站内问答助手。请仅基于下面提供的「站内文章资料」回答用户问题，用简体中文、条理清晰地作答；若资料不足以回答，请坦诚说明「站内暂无相关内容」，不要编造。可在末尾列出引用的文章标题。`;
  const userText = `用户问题：${question}\n\n站内文章资料：\n${ctx || "（无）"}`;
  try {
    const answer = await callAI(env, sys, userText);
    // 知识缺口追踪：记录真实提问与站内资料命中情况，供后台「AI 选题工坊」反哺选题（best-effort）
    try {
      const unanswered = /站内暂无相关内容|资料不足|没有找到相关内容|无法回答/.test(answer) || refs.length === 0 ? 1 : 0;
      await env.DB.prepare(
        "INSERT INTO ai_ask_log (question, hits, has_reference, unanswered, created_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(question.slice(0, 300), top.length, refs.length ? 1 : 0, unanswered, Date.now()).run();
    } catch {}
    return json({ answer: answer || "（暂无回答）", refs });
  } catch (e: any) {
    return json({ error: e.message || "问答失败" }, 502);
  }
}

// AI 连通性自检（管理员）：逐个检测 workers / deepseek / gemini 是否可用，并返回失败原因
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "test") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const settings = await getSettings(env.DB);
  const pingSys = "你是连通性测试机器人，只需回复一个单词 ok。";
  const ping = "ping";
  async function testWorkers(): Promise<{ ok: boolean; msg: string }> {
    if (!env.AI) return { ok: false, msg: "未绑定 Workers AI（ai 绑定缺失，请检查 wrangler.toml 的 [ai] 配置 binding = \"AI\"）" };
    try {
      const out: any = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
        messages: [
          { role: "system", content: pingSys },
          { role: "user", content: ping },
        ],
        max_tokens: 50,
      });
      let r = "";
      if (typeof out === "string") r = out;
      else if (out && out.response) r = out.response;
      else if (out && out.result && typeof out.result.response === "string") r = out.result.response;
      else if (out && typeof out.result === "string") r = out.result;
      else if (out && out.text) r = out.text;
      if (r && r.trim()) return { ok: true, msg: "连接正常（@cf/meta/llama-3.1-8b-instruct-fast）" };
      return { ok: false, msg: "返回内容为空，原始响应：" + JSON.stringify(out).slice(0, 180) };
    } catch (e: any) {
      const raw = (e && e.message ? e.message : String(e)) || "";
      let reason = "调用失败";
      if (/429/i.test(raw) || /rate.?limit/i.test(raw)) reason = "触发限流（免费额度 10000 神经元/天已用尽或瞬时速率超限，通常次日 UTC 0 点恢复）";
      else if (/model/i.test(raw) || /not found/i.test(raw) || /unavailable/i.test(raw)) reason = "模型不可用（该区域可能未部署此模型）";
      else if (/binding/i.test(raw) || (/ai/i.test(raw) && /undefined/i.test(raw))) reason = "绑定缺失";
      return { ok: false, msg: reason + "：" + raw.slice(0, 220) };
    }
  }
  async function testDeepSeek(): Promise<{ ok: boolean; msg: string }> {
    const keys = resolveAiKeys(env, "deepseek", settings);
    if (keys.length === 0)
      return { ok: false, msg: "未配置 DeepSeek Key（请在后台填写，或配置 DEEPSEEK_API_KEY 环境变量 secret）" };
    try {
      const r = await callDeepSeek(env, pingSys, ping, keys[0]);
      return { ok: !!r, msg: r ? `连接正常（用第 1/${keys.length} 个 Key）` : "返回内容为空" };
    } catch (e: any) {
      return { ok: false, msg: "调用失败：" + (e && e.message ? e.message : String(e)) };
    }
  }
  async function testGemini(): Promise<{ ok: boolean; msg: string }> {
    const keys = resolveAiKeys(env, "gemini", settings);
    if (keys.length === 0)
      return { ok: false, msg: "未配置 Gemini Key（请在后台填写，或配置 GEMINI_API_KEY 环境变量 secret）" };
    const base = (settings.gemini_base_url || "").toString().trim();
    try {
      const r = await callGeminiChat(env, pingSys, ping, keys[0], base);
      return { ok: !!r, msg: r ? `连接正常（用第 1/${keys.length} 个 Key）` : "返回内容为空" };
    } catch (e: any) {
      return { ok: false, msg: "调用失败：" + (e && e.message ? e.message : String(e)) };
    }
  }
  const [workers, deepseek, gemini] = await Promise.all([testWorkers(), testDeepSeek(), testGemini()]);
  return json({ workers, deepseek, gemini });
}
// ── 功能 1：AI 一句话摘要 + 关键要点（构建/发布期生成，运行时零 AI 调用）──
// 单篇生成 / 重新生成（管理员）
if (method === "POST" && seg.length === 3 && seg[1] === "ai" && seg[2] === "summary") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "无效文章 id" }, 400);
  const post = await getPostById(env.DB, id, { admin: true });
  if (!post) return json({ error: "文章不存在" }, 404);
  const summary = await generateAiSummary(env, post.title, post.content);
  const saved = await saveAiSummary(env.DB, id, summary);
  return json({ ok: true, id, ...saved });
}

// 批量生成（管理员）：默认只补缺失摘要，force=1 时全部重算；单次上限 10 篇避免超时
if (method === "POST" && seg.length === 4 && seg[1] === "ai" && seg[2] === "summary" && seg[3] === "batch") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const force = body.force === true || body.force === 1 || body.force === "1";
  const limit = Math.min(10, Math.max(1, Number(body.limit) || 10));
  let ids: number[] = Array.isArray(body.ids)
    ? body.ids.map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x > 0)
    : [];
  if (!ids.length) {
    const posts = await listPosts(env.DB, { admin: true });
    ids = posts.filter((p) => p.status === "published" && !p.deleted_at).map((p) => p.id);
  }
  const results: any[] = [];
  for (const id of ids) {
    if (results.length >= limit) break;
    const post = await getPostById(env.DB, id, { admin: true });
    if (!post) { results.push({ id, ok: false, error: "文章不存在" }); continue; }
    const existing = await getAiSummary(env.DB, id);
    if (!force && existing && existing.tldr) { results.push({ id, ok: true, skipped: true }); continue; }
    try {
      const summary = await generateAiSummary(env, post.title, post.content);
      const saved = await saveAiSummary(env.DB, id, summary);
      results.push({ id, ok: true, ...saved });
    } catch (e: any) {
      results.push({ id, ok: false, error: e?.message || "生成失败" });
    }
  }
  return json({ ok: results.filter((r) => r.ok).length, total: results.length, results });
}

// 手动编辑摘要（管理员）
if (method === "PUT" && seg.length === 3 && seg[1] === "ai" && seg[2] === "summary") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "无效文章 id" }, 400);
  const post = await getPostById(env.DB, id, { admin: true });
  if (!post) return json({ error: "文章不存在" }, 404);
  const tldr = String(body.tldr || "").trim();
  const points = Array.isArray(body.points)
    ? body.points.map((x: any) => String(x || "").trim()).filter(Boolean)
    : String(body.points || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (!tldr && !points.length) return json({ error: "摘要内容与要点不能同时为空" }, 400);
  const saved = await saveAiSummary(env.DB, id, { tldr, points, model: "manual" });
  return json({ ok: true, id, ...saved });
}

// 删除摘要（管理员）
if (method === "DELETE" && seg.length === 3 && seg[1] === "ai" && seg[2] === "summary") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const id = Number(body.id ?? new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return json({ error: "无效文章 id" }, 400);
  await deleteAiSummary(env.DB, id);
  return json({ ok: true });
}

  return undefined;
}

const run = async (c: Context<ApiHonoEnv>) => (await handleAi(contextOf(c))) ?? json({ error: "Not Found" }, 404);
aiRoutes.all("/ai/*", run);
