/// <reference types="@cloudflare/workers-types" />
// API 路由公共上下文：Hono Context 与既有 handler 之间的薄适配层。
// 业务域 handler 只依赖这组原始字段，不依赖 Hono，便于单测与复用。
import type { Context } from "hono";
import type { Env } from "../types";

export type ApiHonoEnv = {
  Bindings: Env;
  Variables: { user: any; schemaReady: boolean };
};

export interface ApiContext {
  req: Request;
  env: Env;
  /** 路径分段，与历史 handleApi 的 seg 完全一致：['api', ...] */
  seg: string[];
  method: string;
  user: any;
}

export function contextOf(c: Context<ApiHonoEnv>): ApiContext {
  return {
    req: c.req.raw,
    env: c.env,
    seg: new URL(c.req.url).pathname.split("/").filter(Boolean),
    method: c.req.method,
    user: c.get("user"),
  };
}
