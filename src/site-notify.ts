/// <reference types="@cloudflare/workers-types" />
// 发布联动：IndexNow 主动通知 + Webhook 回调。
// 从原 worker.ts 抽出，供 routes/ 下各业务域与 Worker 入口共用，避免入口持有业务实现。
import type { Env } from "./types";
import { getSettings, logAudit, logIndexNow } from "./db";

// ── 站点与 IndexNow 配置 ──
export const SITE_HOST = "hujinhuan.cc.cd";
export const INDEXNOW_KEY = "55cd7fd5fe894eac639af63f0f305d49";

// IndexNow：文章发布/更新为公开时，主动通知 Bing/Naver/Yandex 等搜索引擎。
// 密钥文件公开放置在站点根：/${INDEXNOW_KEY}.txt（已在 public/ 中部署）。
export async function submitIndexNow(env: Env, urls: string[]): Promise<void> {
  if (!urls || !urls.length || !INDEXNOW_KEY) return;
  const body = JSON.stringify({
    host: SITE_HOST,
    key: INDEXNOW_KEY,
    keyLocation: `https://${SITE_HOST}/${INDEXNOW_KEY}.txt`,
    urlList: urls,
  });
  try {
    const resp = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    // 记录推送日志（收录监控）
    try {
      await logIndexNow(env.DB, urls[0], resp.status, resp.status === 200 ? "accepted" : await resp.text().catch(() => ""));
    } catch {}
  } catch (e: any) {
    // 推送失败不影响发布；可稍后通过脚本补推
    try {
      await logIndexNow(env.DB, urls[0], 0, "network error: " + (e?.message || ""));
    } catch {}
  }
}

// 发布联动 Webhook：文章发布/更新为公开时，按设置中的 webhooks 列表逐个回调（best-effort，不阻塞发布）。
export async function fireWebhooks(env: Env, post: any): Promise<void> {
  let hooks: any[] = [];
  try {
    const s = await getSettings(env.DB);
    if (s.webhooks) hooks = JSON.parse(s.webhooks);
  } catch {}
  if (!Array.isArray(hooks) || !hooks.length) return;
  const payload = JSON.stringify({
    event: "post_published",
    post: { id: post.id, slug: post.slug, title: post.title, excerpt: post.excerpt, cover: post.cover, url: `https://${SITE_HOST}/post/${post.slug}` },
  });
  const targets = hooks.filter((h) => h && h.url && (!h.events || h.events.includes("publish")));
  await Promise.all(
    targets.map((h) =>
      fetch(h.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      })
        .then(() => logAudit(env.DB, { action: "webhook_fire", target: h.url, detail: "post_published ok" }))
        .catch((e: any) => logAudit(env.DB, { action: "webhook_fire", target: h.url, detail: "err: " + (e?.message || "") }))
    )
  );
}
