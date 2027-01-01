/// <reference types="@cloudflare/workers-types" />
/** 短链公共工具：Worker 入口跳转与后台创建共用，避免入口持有业务实现。 */
import { SITE_HOST } from "./site-notify";

export function resolveShortLinkTarget(target: string, channel: string, code: string): string | null {
  let t = String(target || "").trim();
  if (!t) return null;
  if (t.startsWith("/")) {
    if (t.startsWith("//")) return null;
    t = `https://${SITE_HOST}${t}`;
  } else if (!/^https?:\/\//i.test(t)) return null;
  let u: URL;
  try { u = new URL(t); } catch { return null; }
  if (channel && !u.searchParams.has("utm_source")) {
    u.searchParams.set("utm_source", channel);
    u.searchParams.set("utm_medium", "shortlink");
    u.searchParams.set("utm_campaign", code);
  }
  return u.toString();
}

export function newShortCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}
