// Worker 入口体积优化：Astro 的 SSR bundle 默认不压缩，故在 astro build 之后对 server bundle 做二次 minify。
// 产物目录随 adapter 版本变化，自动探测：
//   Astro 6 + @astrojs/cloudflare 13 → dist/server
//   Astro 7 + @astrojs/cloudflare 15 → .cloudflare/output/v1/workers/default/bundle
// 效果（字节口径复测）：worker-entry 749.7KB → 410.5KB（-45.2%），gzip 181.8KB → 125.5KB（-31%）；
// views 中文密集 chunk 21.1KB → 18.4KB（-12.8%，其中 UTF-8 charset 贡献 -21.7% 的转义消除）；
// 全部 server 870KB → 469KB（-46%），gzip 221KB → 156KB（-29%）。
// 用法：node tools/minify-worker.mjs   （由 npm run deploy 自动调用）
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { transformSync } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// 探测 server bundle 目录：优先新布局，回退旧布局。两者都以「含 entry.mjs」为判据。
function findServerDir() {
  const candidates = [
    join(root, ".cloudflare/output/v1/workers/default/bundle"),
    join(root, "dist/server"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "entry.mjs"))) return dir;
  }
  throw new Error("未找到含 entry.mjs 的 server bundle 目录（已查找 .cloudflare/output 与 dist/server）");
}
const serverDir = findServerDir();
const chunksDir = join(serverDir, "chunks");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".mjs") || name.endsWith(".js")) out.push(p);
  }
  return out;
}

const files = [...walk(serverDir)];
let totalBefore = 0, totalAfter = 0, gzipBefore = 0, gzipAfter = 0;
let processed = 0;

const MARK = "[minified-by-build]";

for (const file of files) {
  const src = readFileSync(file, "utf8");
  // 幂等：已处理过的文件开头有标记，直接跳过（避免二次 minify 破坏 sourcemap 链）
  if (src.includes(MARK)) continue;
  // 小于 1KB 的入口/中间件文件无需压缩（加标记行反而变大）
  if (src.length < 1024) continue;

  const result = transformSync(src, {
    minify: true,
    format: "esm",
    target: "es2022",
    // 默认 ascii charset 会把中文转成 \uXXXX（6 字节/字），UTF-8 只需 3 字节。
    // views chunk 有 918 处中文转义，切 UTF-8 后 raw 21.1KB→16.5KB（-21.7%）。
    charset: "utf8",
    sourcemap: "external",
    sourcefile: file.replace(root + "/", ""),
    // Cloudflare Workers 需要保留顶层 import/export 语义，esbuild 的 esm 输出天然保留
  });

  // sourceMappingURL 必须是相对文件名，不能用完整路径（Windows 下会写成 C:\... 导致线上找不到 map）
  const baseName = file.replace(/\\/g, "/").split("/").pop();
  const outCode = `// ${MARK}\n` + result.code + `\n//# sourceMappingURL=${baseName}.map\n`;
  writeFileSync(file, outCode, "utf8");
  writeFileSync(`${file}.map`, result.map, "utf8");

  totalBefore += src.length;
  totalAfter += outCode.length;
  gzipBefore += gzipSync(src).length;
  gzipAfter += gzipSync(outCode).length;
  processed++;
}

const kb = (n) => `${(n / 1024).toFixed(1)}KB`;
const cut = (b, a) => b ? `-${((1 - a / b) * 100).toFixed(1)}%` : "跳过（已处理）";
console.log(`[minify-worker] 处理 ${processed} 个 server 文件`);
console.log(`[minify-worker] 体积 ${kb(totalBefore)} → ${kb(totalAfter)} (${cut(totalBefore, totalAfter)})`);
console.log(`[minify-worker] gzip ${kb(gzipBefore)} → ${kb(gzipAfter)} (${cut(gzipBefore, gzipAfter)})`);
