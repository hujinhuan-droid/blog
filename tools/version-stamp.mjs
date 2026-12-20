// 资源版本戳（P0-2）：一次生成、四处复用，彻底告别手工同步 v28/v29/v32。
//
//   prepare  生成 src/version.generated.ts（ASSET_VERSION）
//   apply    把 public/index.html 与 public/sw.js 的 __ASSET_VERSION__ 占位符
//            写入构建产物（Astro 6: dist/client；Astro 7: .cloudflare/output/.../assets），
//            不污染 public/ 源文件。自动探测产物布局，兼容两代 adapter。
//
// 版本 = Git 短提交号 + 渲染相关「源文件」内容哈希。前者标识部署来源，后者保证
// 本地未提交改动也会刷新 SW 缓存与 SSR 缓存 key，避免「部署了但仍是旧页面」。
//
// 只哈希会影响页面输出的文件（src / astro / 前端 js·css 源码 / SPA 外壳 / SW /
// 构建配置）。public 下的图片、音频、独立 HTML 页面是纯静态素材，不参与哈希——
// 它们通过 SW 网络优先自行更新，改一首睡前故事不应让全站缓存失效。
// min 产物由 assets 脚本从源码确定性生成，也不纳入（prepare 阶段它们可能还是旧的）。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GENERATED = path.join(ROOT, "src/version.generated.ts");
const VERSION_FILE = path.join(ROOT, ".version-stamp");

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if ([".git", "node_modules", "dist", ".wrangler", ".astro"].includes(ent.name)) continue;
      walk(p, out);
    } else if (ent.isFile() && !/\.min\.(js|css)$/.test(ent.name) && ent.name !== "version.generated.ts") {
      out.push(p);
    }
  }
  return out;
}

/**
 * 定位含 index.html / sw.js 的静态产物目录。
 * Astro 6 + @astrojs/cloudflare 13 → dist/client
 * Astro 7 + @astrojs/cloudflare 15 → .cloudflare/output/v1/workers/default/assets
 * 同时探测两者，避免升级 adapter 后版本戳写入旧目录导致占位符泄漏到线上。
 */
function findClientDir() {
  const candidates = [
    path.join(ROOT, ".cloudflare/output/v1/workers/default/assets"),
    path.join(ROOT, "dist/client"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html")) && fs.existsSync(path.join(dir, "sw.js"))) {
      return dir;
    }
  }
  throw new Error("未找到含 index.html/sw.js 的产物目录（已查找 .cloudflare/output 与 dist/client），请先运行 astro build");
}

function computeVersion() {
  let commit = "nogit";
  try {
    commit = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || "nogit";
  } catch {}

  const files = [
    ...walk(path.join(ROOT, "src")),
    ...walk(path.join(ROOT, "astro")),
    ...walk(path.join(ROOT, "public", "js")),
    ...walk(path.join(ROOT, "public", "css")),
    path.join(ROOT, "public", "index.html"),
    path.join(ROOT, "public", "sw.js"),
    path.join(ROOT, "package.json"),
    path.join(ROOT, "astro.config.mjs"),
  ].filter((f) => fs.existsSync(f)).sort();

  const hash = crypto.createHash("sha256");
  for (const f of files) {
    hash.update(path.relative(ROOT, f).replace(/\\/g, "/") + "\0");
    hash.update(fs.readFileSync(f));
    hash.update("\0");
  }
  return `${commit}-${hash.digest("hex").slice(0, 8)}`;
}

const mode = process.argv[2] || "prepare";
if (mode === "prepare") {
  const version = computeVersion();
  fs.writeFileSync(
    GENERATED,
    `// 自动生成，请勿手改；由 tools/version-stamp.mjs 在每次构建前写入。\n` +
    `export const ASSET_VERSION = ${JSON.stringify(version)};\n`
  );
  fs.writeFileSync(VERSION_FILE, version + "\n");
  console.log(`资源版本戳: ${version}`);
} else if (mode === "apply") {
  const version = (fs.existsSync(VERSION_FILE) ? fs.readFileSync(VERSION_FILE, "utf8") : "").trim();
  if (!version) throw new Error("缺少版本戳，请先运行 npm run version:stamp");
  const clientDir = findClientDir();
  const rel = path.relative(ROOT, clientDir).replace(/\\/g, "/");
  for (const name of ["index.html", "sw.js"]) {
    const src = fs.readFileSync(path.join(ROOT, "public", name), "utf8");
    const out = src.replaceAll("__ASSET_VERSION__", version);
    if (out.includes("__ASSET_VERSION__")) throw new Error(`${name} 仍含未替换的占位符`);
    fs.writeFileSync(path.join(clientDir, name), out);
    console.log(`已写入 ${rel}/${name} (${version})`);
  }
} else {
  throw new Error("用法: node tools/version-stamp.mjs prepare|apply");
}
