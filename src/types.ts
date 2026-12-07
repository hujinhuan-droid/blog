/// <reference types="@cloudflare/workers-types" />
// Worker 运行时绑定集中定义：解除 api / routes / ai / worker 之间的类型环。
import type { AuthEnv } from "./auth";
import type { DB } from "./db";

export interface Env extends AuthEnv {
  DB: DB;
  BUCKET: R2Bucket;
  AI: any;
  VECTORIZE?: VectorizeIndex;
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  GEMINI_API_KEY?: string;
  GEMINI_BASE_URL?: string;
  DEEPSEEK_API_KEY?: string;
}
