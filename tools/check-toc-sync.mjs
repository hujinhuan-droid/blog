// 校验文章页「右侧悬浮目录」的服务端直出与客户端 DOM 读取逻辑一致。
// R28 真 hydration：服务端 Astro 直出目录 DOM 后，app.js 的 buildArticleNav 走 hydrated 分支
// 只绑定事件不重建。若提取/编码规则不一致，目录项文本或锚点会失配。
// 用法：node tools/check-toc-sync.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// 加载 views.ts 的目录函数
const viewsTs = readFileSync(join(root, "src/views.ts"), "utf8");
const viewsJs = ts.transpileModule(viewsTs, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const viewsMod = { exports: {} };
new Function("exports", "module", "require", viewsJs)(viewsMod.exports, viewsMod, () => { throw new Error("no require in views.ts"); });
const { extractTocItems, tocListHtml } = viewsMod.exports;

// 加载 markdown.ts 渲染正文
const mdTs = readFileSync(join(root, "src/markdown.ts"), "utf8");
const mdJs = ts.transpileModule(mdTs, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mdMod = { exports: {} };
new Function("exports", "module", "require", mdJs)(mdMod.exports, mdMod, () => { throw new Error("no require in markdown.ts"); });
const renderMarkdown = mdMod.exports.renderMarkdown;

// 浏览器 textContent + escHtml 的等价实现（对齐 app.js）
const decode = (s) => s
  .replace(/<[^>]*>/g, "")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// 客户端 buildArticleNav 从 DOM 读取标题后生成的 listHtml（对齐 app.js:1462-1465）
function clientListFromHtml(html) {
  const heads = [...html.matchAll(/<h([23])\s+id="([^"]+)">([\s\S]*?)<\/h\1>/g)];
  const items = heads
    .map((x) => ({ id: x[2], text: decode(x[3]).trim().slice(0, 64), lvl: x[1] === "3" ? 3 : 2, el: true }))
    .filter((x) => x.text.length > 1);
  return `<ol class="toc-list">${items
    .map((it) => `<li class="toc-i lv${it.lvl}"><a href="#${it.id}" data-toc="${it.id}">${esc(it.text)}</a></li>`)
    .join("")}</ol>`;
}

const samples = {
  basic: "# 主标题\n\n## 一、环境准备\n\n内容\n\n## 二、核心概念\n\n内容\n",
  inline_fmt: "## 普通\n\n## **粗体** 与 `code` 与 & 符号\n\n### 子节\n",
  entities: '## 使用 & 与 "引号" 和 <标签>\n\n## 第二\n',
  chinese_slug: "## 中文标题测试\n\n## 中文标题测试\n\n## 另一个\n",
  code_fake: "## 真标题\n\n```\n## 假标题\n```\n\n## 另一个真标题\n",
  many: Array.from({ length: 12 }, (_, i) => `## 第 ${i} 节\n\n内容`).join("\n\n"),
};

let diffs = 0;
for (const [name, src] of Object.entries(samples)) {
  const body = renderMarkdown(src, { toc: false });
  const srvItems = extractTocItems(body);
  const srvList = tocListHtml(srvItems);
  const cliList = clientListFromHtml(body);
  if (srvList !== cliList) {
    diffs++;
    console.error(`DIFF sample=${name}`);
    console.error("  SRV:", srvList);
    console.error("  CLI:", cliList);
  }
}

if (diffs) {
  console.error(`\n✗ 目录直出与客户端读取不一致：${diffs} 处差异。`);
  console.error("  请同步 src/views.ts 的 extractTocItems/decodeEntities/tocListHtml 与 app.js buildArticleNav 的标题提取逻辑。");
  process.exit(1);
}
console.log(`✓ 目录直出与客户端读取逐字节一致（${Object.keys(samples).length} 组样例）`);
