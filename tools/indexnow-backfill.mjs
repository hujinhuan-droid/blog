// IndexNow 批量回填：拉取站内全部公开已发布文章，一次性提交给 IndexNow（Bing 等）。
// 用法：
//   node tools/indexnow-backfill.mjs --dry-run   # 只统计并打印样例，不发起提交
//   node tools/indexnow-backfill.mjs             # 正式提交
// key 与 host 从 src/worker.ts 读取，避免与发布/更新时的单篇推送配置漂移。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workerSrc = readFileSync(join(root, "src/worker.ts"), "utf8");
const KEY = workerSrc.match(/const\s+INDEXNOW_KEY\s*=\s*"([^"]+)"/)?.[1];
const HOST = workerSrc.match(/const\s+SITE_HOST\s*=\s*"([^"]+)"/)?.[1];
if (!KEY || !HOST) throw new Error("无法从 src/worker.ts 读取 INDEXNOW_KEY / SITE_HOST");

const SITE = `https://${HOST}`;
const dryRun = process.argv.includes("--dry-run");

const resp = await fetch(`${SITE}/api/posts?limit=200`, {
  headers: { accept: "application/json" },
  signal: AbortSignal.timeout(30000),
});
if (!resp.ok) throw new Error(`文章列表 HTTP ${resp.status}`);
const posts = await resp.json();
if (!Array.isArray(posts)) throw new Error("文章列表响应不是数组");

const urls = posts
  .filter((p) => p.visibility === "public" && p.status === "published" && p.slug)
  .map((p) => `${SITE}/post/${p.slug}`);

console.log(`公开已发布文章: ${urls.length}`);
urls.slice(0, 3).forEach((u) => console.log(`  ${u}`));
if (dryRun) {
  console.log("dry-run 结束，未发起提交");
  process.exit(0);
}
if (!urls.length) throw new Error("没有可提交的公开文章");

// IndexNow 单次最多 10000 个 URL；分片以适配未来增长。
let submitted = 0;
const CHUNK = 10000;
for (let i = 0; i < urls.length; i += CHUNK) {
  const batch = i / CHUNK + 1;
  const urlList = urls.slice(i, i + CHUNK);
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: `${SITE}/${KEY}.txt`,
      urlList,
    }),
    signal: AbortSignal.timeout(60000),
  });
  const body = await res.text().catch(() => "");
  console.log(`批次 ${batch}: ${urlList.length} 个 URL / HTTP ${res.status}${body ? ` / ${body.slice(0, 200)}` : ""}`);
  // IndexNow：200=已接收；202=已接收、key 验证待定，均视为提交成功。
  if (res.status !== 200 && res.status !== 202) {
    throw new Error(`IndexNow 提交失败 HTTP ${res.status}: ${body.slice(0, 500)}`);
  }
  submitted += urlList.length;
}
console.log(`IndexNow 回填完成: ${submitted} 个 URL`);
