// 校验首页/文章页同构模板函数：服务端 src/views.ts 与客户端 public/js/app.js
// 在相同输入下必须产出完全一致的 HTML。R28 真 hydration 下首屏由服务端直出、
// 客户端只绑事件；但这 13 个函数在翻页/搜索/语言切换等场景会被客户端重绘，
// 一旦两边输出漂移，就会出现内容闪烁或结构不一致。
//
// 分两类校验：
//   A. 纯模板函数（参数签名相同）—— 输出必须逐字节一致。
//   B. 签名分化函数（客户端改用全局桩 SITE_SETTINGS / shareUrlOf / t）——
//      通过「调用适配器」对齐参数后比对输出，只校验视觉结果，不比对源码文本。
// 用法：node tools/check-template-sync.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const viewsTs = readFileSync(join(root, "src/views.ts"), "utf8");
const viewsJs = ts.transpileModule(viewsTs, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const appJs = readFileSync(join(root, "public/js/app.js"), "utf8");

function extractFn(src, name) {
  const m = new RegExp(`function\\s+${name}\\s*\\(`).exec(src);
  if (!m) return null;
  let i = src.indexOf("{", m.index), depth = 0, quote = null, esc = false;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return src.slice(m.index, i + 1); }
  }
  return null;
}
const viewsFn = (name) => extractFn(viewsJs, name);
const appFn = (name) => extractFn(appJs, name);

// ---- 统一依赖：作为 runner 的注入参数，避免与目标函数同名声明冲突 ----
const I18N = { zh: { featured_tag: "精选", private: "私密", read_more: "阅读全文" } };
const SITE_SETTINGS = {
  author_name: "", site_title: "AI Agent 博客", author_bio: "",
  about_content: "", seo_description: "", author_avatar: "", site_logo: "",
};
const locationStub = { origin: "https://example.com" };
const escHtml = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const parseTags = (v) => (v == null ? "" : String(v)).trim().split(/[,，\s]+/).filter(Boolean);
const stripText = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const safeAvatar = (u) => { const v = String(u || "").trim(); return /^(https?:\/\/|\/)/i.test(v) ? v : ""; };
const fmtDate = (ts) => { if (!ts) return ""; const d = new Date(String(ts)); if (Number.isNaN(d.getTime())) return ""; return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const calcReadTime = (p) => { let n = Number(p && p.content_length) || 0; if (!n && p && p.content) n = String(p.content).replace(/\s+/g, "").length; if (!n) return ""; return `约 ${Math.max(1, Math.round(n / 400))} 分钟`; };
const tagsHtml = (p) => { const tags = parseTags(p && p.tags); if (!tags.length) return ""; return `<div class="tags">${tags.map((x) => `<a class="tag" href="#/tags/${encodeURIComponent(x)}">${escHtml(x)}</a>`).join("")}</div>`; };
const t = (key, ...args) => { let s = (I18N.zh[key]) || key; if (args.length) s = s.replace(/\{(\d+)\}/g, (_, i) => (args[i] != null ? String(args[i]) : "")); return s; };
const shareUrlOf = (p) => locationStub.origin + "/post/" + encodeURIComponent(p.slug);

// 注入名 → 值。目标函数体里的自由变量会绑定到同名形参。
const injectNames = ["I18N", "SITE_SETTINGS", "LANG", "location", "escHtml", "parseTags",
  "stripText", "safeAvatar", "fmtDate", "calcReadTime", "tagsHtml", "t", "shareUrlOf"];
const injectValues = [I18N, SITE_SETTINGS, "zh", locationStub, escHtml, parseTags,
  stripText, safeAvatar, fmtDate, calcReadTime, tagsHtml, t, shareUrlOf];

// 用「函数工厂」构造：注入依赖作为外层参数，目标函数作为返回值内的局部声明。
// 这样目标函数即使与某个依赖同名（如校验 fmtDate 本身），也只会在内层遮蔽，不会重复声明。
function buildFn(fnSource, name) {
  const inner = fnSource + `\nreturn ${name};`;
  const factory = new Function(...injectNames, inner);
  return factory(...injectValues);
}

const post = {
  slug: "hello-world", title: "你好，<世界> & 朋友", excerpt: "一段摘要 <b>带标签</b>",
  tags: "AI, 教程", created_at: "2026-01-02T03:04:05Z", content_length: "1200",
  visibility: "public", cover: "/cover.png",
  ai_summary: { tldr: "一句话摘要 <测试>", points: ["要点一", "要点二 & <三>"], model: "workers-ai" },
};

// group A：两边同参；group B：客户端用适配器对齐签名（读全局桩）
const cases = [
  { fn: "calcReadTime", group: "A", args: () => [post] },
  { fn: "stripText", group: "A", args: () => ["<p>Hello <b>world</b></p>  & 空格"] },
  { fn: "safeAvatar", group: "A", args: () => ["https://x.com/a.png"] },
  { fn: "railTagsHtml", group: "A", args: () => [post] },
  { fn: "neighborsSkeletonHtml", group: "A", args: () => [] },
  { fn: "aiSummaryHtml", group: "A", args: () => [post] },
  { fn: "fmtDate", group: "B", args: () => [post.created_at] },
  { fn: "tagsHtml", group: "B", args: () => [post] },
  { fn: "postCardHtml", group: "B", args: () => [post, t] },
  { fn: "featuredHtml", group: "B", args: () => [post, t] },
  { fn: "authorCardHtml", group: "B", args: () => [SITE_SETTINGS] },
  { fn: "railShareHtml", group: "B", args: () => [post, locationStub.origin] },
  { fn: "railExtraHtml", group: "B", args: () => [post, SITE_SETTINGS, locationStub.origin] },
  { fn: "articleEndCardHtml", group: "B", args: () => [post, SITE_SETTINGS, locationStub.origin] },
];
// 客户端签名分化：把统一参数裁剪成客户端实际签名（它改读全局桩）
const clientAdapters = {
  authorCardHtml: () => [],
  railShareHtml: (a) => [a[0]],
  railExtraHtml: (a) => [a[0]],
  articleEndCardHtml: (a) => [a[0]],
};

let diffs = 0, checked = 0;
for (const c of cases) {
  const vSrc = viewsFn(c.fn), aSrc = appFn(c.fn);
  if (!vSrc || !aSrc) {
    console.error(`✗ ${c.fn}: 缺失函数 (views=${!!vSrc}, app=${!!aSrc})`);
    diffs++; continue;
  }
  let vCall, aCall;
  try {
    vCall = buildFn(vSrc, c.fn);
    aCall = buildFn(aSrc, c.fn);
  } catch (e) {
    console.error(`✗ ${c.fn}: 沙箱构建失败 ${e.message}`);
    diffs++; continue;
  }
  const unify = c.args();
  const vArgs = unify;
  const aArgs = clientAdapters[c.fn] ? clientAdapters[c.fn](unify) : unify;
  let vOut, aOut;
  try { vOut = vCall(...vArgs); } catch (e) { vOut = "ERR:" + e.message; }
  try { aOut = aCall(...aArgs); } catch (e) { aOut = "ERR:" + e.message; }
  checked++;
  if (vOut !== aOut) {
    diffs++;
    console.error(`✗ ${c.fn} [${c.group}] 输出漂移`);
    console.error("  views:", String(vOut).slice(0, 240));
    console.error("  app  :", String(aOut).slice(0, 240));
  }
}

if (diffs) {
  console.error(`\n✗ 同构模板校验失败：${checked} 项中 ${diffs} 处不一致。`);
  console.error("  请同步 src/views.ts 与 public/js/app.js 的对应模板函数。");
  process.exit(1);
}
console.log(`✓ 同构模板输出一致（${checked} 个函数，含签名分化适配）`);
