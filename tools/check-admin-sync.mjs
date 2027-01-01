// 校验后台 JS 模块源码与压缩产物一致，避免「改了源码忘记重跑 assets」导致线上仍是旧逻辑。
// 用法：node tools/check-admin-sync.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODULES = ["admin-core", "admin-content", "admin-extra", "admin-features"];
const OPTS = { minify: true, charset: "utf8", legalComments: "none", target: "esnext" };

let bad = 0;
for (const m of MODULES) {
  const src = fs.readFileSync(path.join(ROOT, "public/js", `${m}.js`), "utf8");
  const minPath = path.join(ROOT, "public/js", `${m}.min.js`);
  if (!fs.existsSync(minPath)) {
    console.error(`✗ ${m}.min.js 缺失`);
    bad++;
    continue;
  }
  const expected = (await transform(src, { ...OPTS, loader: "js" })).code;
  const actual = fs.readFileSync(minPath, "utf8");
  if (expected !== actual) {
    console.error(`✗ ${m}.min.js 与源码不同步（请运行 npm run assets）`);
    bad++;
  } else console.log(`✓ ${m}.min.js 与源码同步`);
}
if (bad) process.exit(1);
