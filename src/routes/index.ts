/// <reference types="@cloudflare/workers-types" />
// API 域统一出口：保留历史 handleApi(req, env, seg, method, user) 直调能力，
// 内部只做按域分发，业务逻辑全部落在 routes/*.ts，彻底消除 worker ↔ api 循环依赖。
import type { Env } from "../types";
import { currentUser } from "../auth";
import { json } from "../util";
import type { ApiContext } from "./context";
import { handlePosts } from "./posts";
import { handleAuth } from "./auth";
import { handleAdmin } from "./admin";
import { handleAi } from "./ai";
import { handleSite } from "./site";

export { postsRoutes } from "./posts";
export { authRoutes } from "./auth";
export { adminRoutes } from "./admin";
export { aiRoutes } from "./ai";
export { siteRoutes } from "./site";

/** 兼容直调入口：Hono 未匹配的路径仍返回与历史一致的 404 JSON。 */
export async function handleApi(
  req: Request,
  env: Env,
  path: string[],
  method: string,
  preUser?: any
): Promise<Response> {
  const ctx: ApiContext = {
    req,
    env,
    seg: path,
    method,
    user: preUser !== undefined ? preUser : await currentUser(req, env),
  };
  return (
    (await handleSite(ctx)) ??
    (await handleAdmin(ctx)) ??
    (await handlePosts(ctx)) ??
    (await handleAuth(ctx)) ??
    (await handleAi(ctx)) ??
    json({ error: "Not Found" }, 404)
  );
}
