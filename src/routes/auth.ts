/// <reference types="@cloudflare/workers-types" />
/** API 域：鉴权：GitHub OAuth / 密码登录 / 2FA / 改密（me、logout 由 api.ts 显式注册）。
 *  由 R26 阶段 1 的 handleApi 按路径原样拆出，契约与兜底顺序保持不变。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ApiContext } from "./context";
import { contextOf, type ApiHonoEnv } from "./context";
import { json, isAdmin, readJson } from "../util";
import { getSettings, logAudit } from "../db";
import { githubAuthorizeUrl, exchangeGithubCode, passwordLogin, verifyPassword, ensureAdminAccount, changePassword, startSession, newOAuthState, oauthStateCookie, clearOauthStateCookie, isSecureRequest, parseCookies } from "../auth";
import { generateSecret, verifyTotp, otpauthUrl, generateBackupCodes, hashBackupCode, consumeBackupCode, newChallenge } from "../totp";

export const authRoutes = new Hono<ApiHonoEnv>();

export async function handleAuth({ req, env, seg, method, user }: ApiContext): Promise<Response | undefined> {
if (method === "GET" && seg.length === 3 && seg[1] === "auth" && seg[2] === "login") {
  const state = newOAuthState();
  const url = githubAuthorizeUrl(env, state);
  if (!url) return json({ error: "未配置 GitHub OAuth，请使用密码登录" }, 400);
  const secure = isSecureRequest(req);
  return new Response(null, {
    status: 302,
    headers: { location: url, "set-cookie": oauthStateCookie(state, secure) },
  });
}

if (method === "POST" && seg.length === 3 && seg[1] === "auth" && seg[2] === "login") {
  const body = await readJson(req);
  // 账号密码登录（主路径）
  if (body.username && body.password) {
    await ensureAdminAccount(env);
    // —— 登录失败锁定（默认开启，仅显式 "0" 关闭；表缺失时安全降级为不锁定） ——
    let lockOn = false, maxAttempts = 5, lockMinutes = 15, key = "";
    try {
      const ls = await getSettings(env.DB);
      lockOn = ls.login_lock_enabled !== "0";
      maxAttempts = Math.max(1, parseInt(ls.login_max_attempts || "", 10) || 5);
      lockMinutes = Math.max(1, parseInt(ls.login_lock_minutes || "", 10) || 15);
    } catch {}
    if (lockOn) {
      try {
        const ip = req.headers.get("CF-Connecting-IP") || "unknown";
        key = ip + ":" + String(body.username || "").trim().slice(0, 64);
        const rec = (await env.DB.prepare("SELECT attempts, locked_until FROM login_attempts WHERE key = ?").bind(key).first()) as { attempts: number; locked_until: number | null } | null;
        if (rec?.locked_until && rec.locked_until > Date.now()) {
          return json({ error: `尝试次数过多，请 ${Math.ceil((rec.locked_until - Date.now()) / 60000)} 分钟后再试` }, 429);
        }
      } catch {}
    }
    const u = await passwordLogin(env, body.username, body.password);
    if (!u) {
      if (lockOn && key) {
        try {
          const rec = (await env.DB.prepare("SELECT attempts, locked_until FROM login_attempts WHERE key = ?").bind(key).first()) as { attempts: number; locked_until: number | null } | null;
          const attempts = rec && (!rec.locked_until || rec.locked_until <= Date.now()) ? (rec.attempts || 0) + 1 : 1;
          await env.DB.prepare("INSERT INTO login_attempts (key, attempts, locked_until) VALUES (?, ?, NULL) ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, locked_until = NULL").bind(key, attempts).run();
          if (attempts >= maxAttempts) {
            await env.DB.prepare("UPDATE login_attempts SET locked_until = ? WHERE key = ?").bind(Date.now() + lockMinutes * 60000, key).run();
            return json({ error: `密码错误次数过多，已锁定 ${lockMinutes} 分钟` }, 429);
          }
          return json({ error: `账号或密码错误（还可尝试 ${maxAttempts - attempts} 次）` }, 401);
        } catch {}
      }
      return json({ error: "账号或密码错误" }, 401);
    }
    if (lockOn && key) {
      try { await env.DB.prepare("DELETE FROM login_attempts WHERE key = ?").bind(key).run(); } catch {}
    }
    // 两步验证：密码正确后先发挑战，校验动态码/备用码才建立会话
    if ((u as any).totp_enabled) {
      try {
        const challenge = newChallenge();
        await env.DB.prepare("INSERT INTO login_2fa_challenges (challenge, user_id, expires_at) VALUES (?, ?, ?)")
          .bind(challenge, u.id, Date.now() + 10 * 60000).run();
        return json({ need2fa: true, challenge });
      } catch {
        return json({ error: "两步验证暂时不可用，请稍后重试" }, 503);
      }
    }
    const s = await startSession(env, u, isSecureRequest(req));
    await logAudit(env.DB, { actor: u.username, action: "login", target: "password" });
    return json({ user: s.user }, 200, { "set-cookie": s.cookie });
  }
  // GitHub OAuth 跳转（兜底）
  const state = newOAuthState();
  const url = githubAuthorizeUrl(env, state);
  if (!url) return json({ error: "未配置 GitHub OAuth，请使用账号密码登录" }, 400);
  const secure = isSecureRequest(req);
  return new Response(null, {
    status: 302,
    headers: { location: url, "set-cookie": oauthStateCookie(state, secure) },
  });
}

// GitHub OAuth 回调
if (method === "GET" && seg.length === 3 && seg[1] === "auth" && seg[2] === "callback") {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (!code) return json({ error: "缺少 code" }, 400);
  // 登录 CSRF 防护：回调 state 必须与跳转时写入的 cookie 一致，且一次性消费。
  const state = url.searchParams.get("state");
  const savedState = parseCookies(req)["oauth_state"];
  const secure = isSecureRequest(req);
  if (!state || !savedState || state !== savedState) {
    return new Response(null, {
      status: 302,
      headers: { location: "/#/admin?error=oauth_state_mismatch", "set-cookie": clearOauthStateCookie(secure) },
    });
  }
  try {
    const u = await exchangeGithubCode(code, env);
    const s = await startSession(env, u, secure);
    const headers = new Headers({ location: "/#/admin" });
    headers.append("set-cookie", s.cookie);
    headers.append("set-cookie", clearOauthStateCookie(secure));
    return new Response(null, { status: 302, headers });
  } catch {
    return json({ error: "GitHub 登录失败" }, 400);
  }
}

// 两步验证：挑战 + 动态码 / 备用码完成登录
if (method === "POST" && seg.length === 4 && seg[1] === "auth" && seg[2] === "login" && seg[3] === "2fa") {
  const body = await readJson(req);
  const ch = String(body.challenge || "");
  const code = String(body.code || "").trim().toUpperCase();
  if (!ch || !code) return json({ error: "缺少挑战或验证码" }, 400);
  let row: any = null;
  try {
    row = await env.DB.prepare("SELECT user_id, expires_at FROM login_2fa_challenges WHERE challenge = ?").bind(ch).first();
  } catch { return json({ error: "两步验证表未就绪，请先执行迁移" }, 503); }
  if (!row) return json({ error: "验证已过期，请重新登录" }, 401);
  if (Number(row.expires_at) < Date.now()) {
    try { await env.DB.prepare("DELETE FROM login_2fa_challenges WHERE challenge = ?").bind(ch).run(); } catch {}
    return json({ error: "验证已过期，请重新登录" }, 401);
  }
  const urow = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(row.user_id).first() as any;
  if (!urow || !urow.totp_enabled || !urow.totp_secret) return json({ error: "两步验证未启用" }, 400);
  let ok = await verifyTotp(urow.totp_secret, code);
  let via = "totp";
  if (!ok) {
    try {
      const backups = JSON.parse(urow.totp_backups || "[]");
      const next = await consumeBackupCode(code, backups);
      if (next) {
        await env.DB.prepare("UPDATE users SET totp_backups = ? WHERE id = ?").bind(JSON.stringify(next), row.user_id).run();
        ok = true;
        via = "backup";
      }
    } catch {}
  }
  if (!ok) return json({ error: "验证码或备用码不正确" }, 401);
  try { await env.DB.prepare("DELETE FROM login_2fa_challenges WHERE challenge = ?").bind(ch).run(); } catch {}
  const s = await startSession(env, urow, isSecureRequest(req));
  await logAudit(env.DB, { actor: urow.username, action: "login", target: "2fa:" + via });
  return json({ user: s.user }, 200, { "set-cookie": s.cookie });
}

// 两步验证状态（管理员）
if (method === "GET" && seg.length === 3 && seg[1] === "auth" && seg[2] === "2fa") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  let enabled = false, backups = 0;
  try {
    const r = await env.DB.prepare("SELECT totp_enabled, totp_backups FROM users WHERE id = ?").bind(user!.id).first() as any;
    enabled = !!r?.totp_enabled;
    backups = Array.isArray(JSON.parse(r?.totp_backups || "[]")) ? JSON.parse(r?.totp_backups || "[]").length : 0;
  } catch {}
  return json({ enabled, backups });
}

// 两步验证：生成密钥与备用码（需当前密码；备用码哈希在服务端暂存，明文仅展示一次）
if (method === "POST" && seg.length === 4 && seg[1] === "auth" && seg[2] === "2fa" && seg[3] === "setup") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const pwRow = await env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user!.id).first() as any;
  if (!(await verifyPassword(pwRow?.password_hash, String(body.password || "")))) {
    return json({ error: "当前密码不正确" }, 400);
  }
  const secret = generateSecret();
  const codes = generateBackupCodes(8);
  const hashes: string[] = [];
  for (const c of codes) hashes.push(await hashBackupCode(c));
  try {
    await env.DB.prepare("UPDATE users SET totp_secret = ?, totp_enabled = 0, totp_pending_backups = ? WHERE id = ?")
      .bind(secret, JSON.stringify(hashes), user!.id).run();
  } catch { return json({ error: "保存密钥失败" }, 500); }
  return json({
    secret,
    uri: otpauthUrl(secret, "AI Agent Blog", user!.username),
    backupCodes: codes,
  });
}

// 两步验证：用验证器动态码确认启用（只认 setup 时服务端暂存的备用码哈希，不信客户端提交）
if (method === "POST" && seg.length === 4 && seg[1] === "auth" && seg[2] === "2fa" && seg[3] === "enable") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const row = await env.DB.prepare("SELECT totp_secret, totp_pending_backups FROM users WHERE id = ?").bind(user!.id).first() as any;
  if (!row?.totp_secret) return json({ error: "请先生成密钥" }, 400);
  if (!(await verifyTotp(row.totp_secret, String(body.code || "")))) return json({ error: "动态码不正确" }, 400);
  let hashes: any = [];
  try { hashes = JSON.parse(row.totp_pending_backups || "[]"); } catch {}
  if (!Array.isArray(hashes) || !hashes.length) return json({ error: "备用码尚未生成，请重新设置" }, 400);
  await env.DB.prepare("UPDATE users SET totp_enabled = 1, totp_backups = ?, totp_pending_backups = '[]' WHERE id = ?")
    .bind(JSON.stringify(hashes), user!.id).run();
  await logAudit(env.DB, { actor: user!.username, action: "2fa_enable", target: "totp" });
  return json({ ok: true, backups: hashes.length });
}

// 两步验证：关闭（需当前密码 + 动态码或备用码）
if (method === "POST" && seg.length === 4 && seg[1] === "auth" && seg[2] === "2fa" && seg[3] === "disable") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const pw = await verifyPassword((await env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(user!.id).first() as any)?.password_hash, String(body.password || ""));
  if (!pw) return json({ error: "当前密码不正确" }, 400);
  const row = await env.DB.prepare("SELECT totp_secret, totp_backups FROM users WHERE id = ?").bind(user!.id).first() as any;
  let ok = row?.totp_secret ? await verifyTotp(row.totp_secret, String(body.code || "")) : false;
  if (!ok) {
    try {
      const next = await consumeBackupCode(String(body.code || ""), JSON.parse(row?.totp_backups || "[]"));
      if (next) ok = true;
    } catch {}
  }
  if (!ok) return json({ error: "动态码或备用码不正确" }, 400);
  await env.DB.prepare("UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_backups = '[]', totp_pending_backups = '[]' WHERE id = ?").bind(user!.id).run();
  await logAudit(env.DB, { actor: user!.username, action: "2fa_disable", target: "totp" });
  return json({ ok: true });
}

// 修改密码（需管理员登录）
if (method === "POST" && seg.length === 3 && seg[1] === "auth" && seg[2] === "change-password") {
  if (!isAdmin(user)) return json({ error: "需要管理员权限" }, 401);
  const body = await readJson(req);
  const res = await changePassword(env, user!.id, body.current_password || "", body.new_password || "");
  if (res === "wrong") return json({ error: "当前密码不正确" }, 400);
  if (res === "weak") return json({ error: "新密码至少 6 位" }, 400);
  await logAudit(env.DB, { actor: user!.username, action: "change_password" });
  return json({ ok: true });
}
  return undefined;
}

const run = async (c: Context<ApiHonoEnv>) => (await handleAuth(contextOf(c))) ?? json({ error: "Not Found" }, 404);
authRoutes.all("/auth/*", run);
