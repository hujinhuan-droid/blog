/** Astro 前台数据层：直接复用 D1 访问函数，不引入 Content Collections 文件数据源。 */
import { env as cfEnv } from "cloudflare:workers";
import {
  listPosts,
  listTags,
  getSettings,
  getPostBySlug,
  parseTags,
  type PostRow,
} from "../../src/db";
import { cardOf } from "../../src/util";

export interface SiteEnv {
  DB: D1Database;
  APP_URL?: string;
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}

export const env = cfEnv as unknown as SiteEnv;

export async function settings(): Promise<Record<string, string>> {
  try {
    return await getSettings(env.DB);
  } catch {
    return {};
  }
}

export async function publicPosts(): Promise<PostRow[]> {
  try {
    return await listPosts(env.DB, { admin: false });
  } catch {
    return [];
  }
}

export async function publicPost(slug: string): Promise<PostRow | null> {
  try {
    return await getPostBySlug(env.DB, slug, { admin: false });
  } catch {
    return null;
  }
}

export async function allTags(): Promise<Array<{ tag: string; count: number }>> {
  try {
    return await listTags(env.DB);
  } catch {
    return [];
  }
}

export function tagsOf(post: PostRow): string[] {
  return parseTags(post.tags);
}

export function baseOf(req: Request): string {
  return String(env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
}

/** 构造前端 SPA 首屏数据：与 Worker 原注入契约完全一致，app.js 无需改动。 */
export function initialData(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    settings: extra.settings ?? {},
    tags: extra.tags ?? [],
    ...extra,
  };
}

export function serializeInitial(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export { cardOf };
