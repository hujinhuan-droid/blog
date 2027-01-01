/// <reference types="@cloudflare/workers-types" />
/** 打怪拾荒小游戏域：排行榜提交与查询（公开读、限频写）。
 *  得分 = coins*10 + kills*100 + duration，服务端只做范围校验，不做反作弊重放检测（小游戏场景）。
 */
import { Hono } from "hono";
import type { ApiHonoEnv } from "./context";
import { json, readJson, anonCache } from "../util";

export const gameRoutes = new Hono<ApiHonoEnv>();

const NAME_RE = /^[\p{L}\p{N} _·-]{1,12}$/u;

gameRoutes.get("/game/leaderboard", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT name, score, coins, kills, duration, mode, created_at FROM game_scores ORDER BY score DESC, created_at DESC LIMIT 20"
  ).all() as any;
  return json({ top: rows.results || [] }, 200, anonCache(c.get("user"), 30));
});

gameRoutes.post("/game/score", async (c) => {
  const body = await readJson(c.req.raw).catch(() => ({} as any));
  const name = String(body.name || "匿名猎人").trim().slice(0, 12) || "匿名猎人";
  const score = Math.floor(Number(body.score) || 0);
  const coins = Math.floor(Number(body.coins) || 0);
  const kills = Math.floor(Number(body.kills) || 0);
  const duration = Math.floor(Number(body.duration) || 0);
  const mode = body.mode === "ai" ? "ai" : "manual";
  // 范围校验：防手滑/脚本灌脏数据
  if (!NAME_RE.test(name)) return json({ error: "署名限 1-12 个文字、数字或空格" }, 400);
  if (score < 0 || score > 9999999 || coins < 0 || coins > 999999 || kills < 0 || kills > 99999 || duration < 0 || duration > 86400) {
    return json({ error: "成绩数值超出范围" }, 400);
  }
  // 轻量限频：同 IP 60 秒内最多 10 条
  const ip = c.req.header("cf-connecting-ip") || "";
  const recent = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM game_scores WHERE ip = ? AND created_at > ?"
  ).bind(ip, Date.now() - 60_000).first() as any;
  if ((recent?.n || 0) >= 10) return json({ error: "提交太频繁，稍后再试" }, 429);
  await c.env.DB.prepare(
    "INSERT INTO game_scores (name, score, coins, kills, duration, mode, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(name, score, coins, kills, duration, mode, ip, Date.now()).run();
  // 只保留每榜前 500 条，避免表无限增长
  await c.env.DB.prepare(
    "DELETE FROM game_scores WHERE id NOT IN (SELECT id FROM game_scores ORDER BY score DESC, created_at DESC LIMIT 500)"
  ).run();
  return json({ ok: true });
});
