/// <reference types="@cloudflare/workers-types" />
/** 站内通知中心：后台写操作触发的轻量通知，供顶栏铃铛展示（best-effort 不阻塞主流程）。 */
import type { D1Database } from "@cloudflare/workers-types";

export interface NotifyInput {
  type?: string;
  title: string;
  body?: string;
  level?: "info" | "success" | "warning" | "error";
}

export async function pushNotification(db: D1Database, input: NotifyInput): Promise<void> {
  try {
    await db.prepare(
      "INSERT INTO notifications (type, title, body, level, read, created_at) VALUES (?, ?, ?, ?, 0, ?)"
    ).bind(input.type || "system", String(input.title).slice(0, 120), String(input.body || "").slice(0, 300), input.level || "info", Date.now()).run();
    // 只保留最近 100 条，避免无限膨胀
    await db.prepare("DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT 100)").run();
  } catch {}
}

export async function listNotifications(db: D1Database, limit = 30): Promise<{ unread: number; items: any[] }> {
  try {
    const u = await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE read = 0").first() as any;
    const rows = await db.prepare("SELECT * FROM notifications ORDER BY id DESC LIMIT ?").bind(limit).all() as any;
    return { unread: Number(u?.n) || 0, items: rows.results || [] };
  } catch {
    return { unread: 0, items: [] };
  }
}

/** 由写请求路径推导一条通知；公开埋点（/api/view 等）不通知。 */
export function notificationForWrite(method: string, pathname: string, status: number): NotifyInput | null {
  if (status >= 400) return null;
  const seg = pathname.split("/").filter(Boolean).slice(1);
  const key = seg.join("/");
  if (method === "POST" && key === "posts") return { type: "post", title: "文章已创建", body: "新文章已写入草稿或发布", level: "success" };
  if (method === "PUT" && /^posts\/\d+$/.test(key)) return { type: "post", title: "文章已更新", body: `文章 #${seg[1]} 内容已保存`, level: "info" };
  if (method === "POST" && key === "posts/bulk") return { type: "post", title: "批量操作完成", body: "文章批量状态已更新", level: "success" };
  if (method === "POST" && key === "comments") return { type: "comment", title: "收到新评论", body: "请前往「评论审核」处理", level: "warning" };
  if (method === "POST" && key === "admin/import") return { type: "import", title: "Markdown 导入完成", body: "可在「文章」中查看导入结果", level: "success" };
  if (method === "POST" && key === "ai/summary/batch") return { type: "ai", title: "AI 速读批量生成完成", body: "已补齐缺失的速读摘要", level: "success" };
  if (method === "POST" && key.startsWith("collections/")) return { type: "collection", title: "合集章节已调整", body: "合集正文与来源顺序已同步", level: "info" };
  if (method === "POST" && key === "merge/publish") return { type: "collection", title: "新合集已发布", body: "已生成带翻页的分类合集", level: "success" };
  if (method === "POST" && key === "admin/snapshots") return { type: "snapshot", title: "站点快照已创建", body: "可在「站点时光机」中对比与回滚", level: "info" };
  return null;
}
