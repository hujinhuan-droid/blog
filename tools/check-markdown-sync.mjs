// 校验 src/markdown.ts 与 public/js/markdown.js 的渲染输出逐字节一致。
// R28 真 hydration 依赖：服务端 Astro 直出的正文 DOM 必须与浏览器 markdown.js 完全相同，
// 否则 app.js 跳过重绘后，标题锚点 / 代码块结构 / 目录会与客户端预期失配。
// 用法：node tools/check-markdown-sync.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---- 服务端 TS 版本：用 typescript 去掉类型标注后加载 ----
const tsSrc = readFileSync(join(root, "src/markdown.ts"), "utf8");
const jsFromTs = ts.transpileModule(tsSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const tsMod = { exports: {} };
new Function("exports", "module", "require", jsFromTs)(tsMod.exports, tsMod, () => { throw new Error("no require in markdown.ts"); });
const tsRender = tsMod.exports.renderMarkdown;

// ---- 浏览器 JS 版本：截取纯渲染核心（escapeHtml -> renderMarkdown 结束）----
const jsSrc = readFileSync(join(root, "public/js/markdown.js"), "utf8");
const start = jsSrc.indexOf("function escapeHtml");
const end = jsSrc.indexOf("\n// 代码块复制按钮", start);
if (start < 0 || end < 0) throw new Error("无法定位 markdown.js 的渲染核心函数边界");
const core = jsSrc.slice(start, end);
const jsRender = new Function(`${core}\nreturn renderMarkdown;`)();

// ---- 压缩产物 JS 版本：线上实际加载的是 markdown.min.js（由 build-assets 生成）----
// 用 vm 沙箱加载整个 min 文件，注入 window/document 桩，取出顶层函数 renderMarkdown。
const minPath = join(root, "public/js/markdown.min.js");
let minRender = null;
try {
  const minSrc = readFileSync(minPath, "utf8");
  const sandbox = {
    window: {},
    document: { createElement: () => ({}), head: { appendChild: () => {} }, body: {} },
    navigator: {},
    setTimeout: () => {},
    Promise, Map, Set, Error, String, Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${minSrc}\n;globalThis.__renderMarkdown = renderMarkdown;`, sandbox);
  minRender = sandbox.__renderMarkdown;
} catch (e) {
  // 压缩产物缺失视为失败——线上会加载它，不能跳过校验
  console.error(`✗ 无法加载 public/js/markdown.min.js：${e.message}`);
  process.exit(1);
}

// ---- 样例集：覆盖代码块、标题锚点、表格对齐、TOC、行内样式、引用、列表、中文、重复 slug ----
const samples = {
  h1_toc: "# 标题一\n\n## 小节A\n\ntext\n\n## 小节B\n",
  code_lang: '# T\n\n```js\nconst a = 1 < 2 && "x";\n```\n',
  code_nolang: '# T\n\n```\nplain <text> & "q"\n```\n',
  table: "| 列A | 列B |\n| :-- | --: |\n| a | b |\n| **c** | `d` |\n",
  toc_tag: "# 主标题\n\n[TOC]\n\n## 一\n\n## 二\n",
  inline: "这是 **粗体** 和 *斜体* 和 `code`，还有 [链接](https://x.com) 与 ![图](a.png)。\n",
  quote_list: "> 引用一行\n> 第二行\n\n- item1\n- item2\n\n1. one\n2. two\n",
  hr: "# T\n\n---\n\n段落\n",
  dup_slug: "# 标题\n\n## 重复\n\n## 重复\n\n## 重复\n",
  chinese: "# 中文标题\n\n## 目录测试\n\n内容 <tag> & 符号\n\n## 第二个\n",
  empty: "",
  no_trailing_nl: "## A\n\nbody",
  block_code_heading: "# Real\n\n```\n## Fake Heading\n```\n\n## Real Two\n",
};

let diffs = 0;
for (const opts of [undefined, { toc: false }, { toc: true }]) {
  for (const [name, md] of Object.entries(samples)) {
    const a = tsRender(md, opts);
    const b = jsRender(md, opts);
    const c = minRender(md, opts);
    if (a !== b || a !== c) {
      diffs++;
      console.error(`DIFF [opts=${JSON.stringify(opts)}] sample=${name}`);
      if (a !== b) { console.error("  TS :", JSON.stringify(a)); console.error("  JS :", JSON.stringify(b)); }
      if (a !== c) { console.error("  TS :", JSON.stringify(a)); console.error("  MIN:", JSON.stringify(c)); }
    }
  }
}

if (diffs) {
  console.error(`\n✗ markdown 渲染不同步：${diffs} 处差异。`);
  console.error("  请同步 src/markdown.ts / public/js/markdown.js，然后重跑 npm run assets 生成 min 产物。");
  process.exit(1);
}
console.log(`✓ markdown 渲染逐字节一致（TS 源码 / JS 源码 / min 产物，${Object.keys(samples).length} 组样例 × 3 种 opts）`);
