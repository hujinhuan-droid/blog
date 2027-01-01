// 鉴权：GitHub OAuth + 账号密码登录 + 会话 cookie

import { UserRow, DB, createSession, upsertGithubUser, getSettings } from "./db";

const SESSION_COOKIE = "sid";
const VIEWER_COOKIE = "viewer";
const OAUTH_STATE_COOKIE = "oauth_state";
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_PEPPER = "ai-agent-blog::login"; // 固定盐，防止相同密码在多处哈希一致

export interface AuthEnv {
  DB: DB;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  APP_URL?: string;
}

/** 请求是否来自 HTTPS：线上 CF 边缘为 https，本地 wrangler dev / preview 为 http。 */
export function isSecureRequest(req: Request): boolean {
  return new URL(req.url).protocol === "https:" || req.headers.get("cf-visitor")?.includes('"scheme":"https"') === true;
}

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.get("cookie");
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

// Secure 标志：线上 HTTPS 必须带；本地 wrangler dev / preview 是 http，带了会导致浏览器拒绝写入 cookie。
// 由调用方按请求协议决定是否追加，默认带 Secure（生产安全优先），本地调用显式传 false。
const secureFlag = (secure: boolean) => (secure ? "; Secure" : "");

export function sessionCookie(token: string, maxAge = 60 * 60 * 24 * 30, secure = true): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secureFlag(secure)}`;
}

export function clearSessionCookie(secure = true): string {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag(secure)}`;
}

/** 只读访客口令 Cookie：仅授予 GET 只读权限，不能进入管理后台或调用任何写接口 */
export function viewerCookie(token: string, maxAge = 60 * 60 * 24 * 30, secure = true): string {
  return `${VIEWER_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secureFlag(secure)}`;
}

export function clearViewerCookie(secure = true): string {
  return `${VIEWER_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag(secure)}`;
}

// OAuth state：一次性随机串，写 HttpOnly cookie，回调时比对，防登录 CSRF。
export function oauthStateCookie(state: string, secure = true): string {
  return `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600${secureFlag(secure)}`;
}

export function clearOauthStateCookie(secure = true): string {
  return `${OAUTH_STATE_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag(secure)}`;
}

export async function currentUser(req: Request, env: AuthEnv): Promise<UserRow | null> {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) {
    const s = (await env.DB
      .prepare("SELECT user_id FROM sessions WHERE token = ? AND (expires_at IS NULL OR expires_at > ?)")
      .bind(token, Date.now())
      .first()) as { user_id: number } | null;
    if (s) return (await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(s.user_id).first()) as UserRow | null;
  }
  // 只读访客口令：role=viewer，所有写接口与后台管理入口仍然拒绝
  const vt = cookies[VIEWER_COOKIE];
  if (vt) {
    try {
      const row = await env.DB.prepare("SELECT token FROM viewer_tokens WHERE token = ? AND expires_at > ?").bind(vt, Date.now()).first();
      if (row) {
        await env.DB.prepare("UPDATE viewer_tokens SET hits = hits + 1, last_used = ? WHERE token = ?").bind(Date.now(), vt).run().catch(() => {});
        return { id: 0, username: "viewer", role: "viewer", avatar: "" } as unknown as UserRow;
      }
    } catch {}
  }
  return null;
}

/** 生成 GitHub 授权跳转地址；未配置 OAuth 时返回 null（前端改用密码登录） */
export function githubAuthorizeUrl(env: AuthEnv, state?: string): string | null {
  if (!env.GITHUB_CLIENT_ID || !env.APP_URL) return null;
  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: `${env.APP_URL.replace(/\/$/, "")}/api/auth/callback`,
    scope: "read:user",
  });
  if (state) params.set("state", state);
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

/** 生成一次性 OAuth state（128bit 随机串） */
export function newOAuthState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function exchangeGithubCode(code: string, env: AuthEnv): Promise<UserRow> {
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "ai-agent-blog-oauth",
    },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
    }),
  });
  const tokenText = await tokenRes.text();
  let tokenJson: { access_token?: string; error?: string; error_description?: string };
  try {
    tokenJson = JSON.parse(tokenText);
  } catch {
    throw new Error("GitHub token 端点返回异常 (HTTP " + tokenRes.status + ")");
  }
  if (!tokenJson.access_token) {
    throw new Error("GitHub 授权失败 (HTTP " + tokenRes.status + ")：" + (tokenJson.error_description || tokenJson.error || "未获取到 access_token"));
  }
  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      authorization: `Bearer ${tokenJson.access_token}`,
      accept: "application/json",
      "user-agent": "ai-agent-blog-oauth",
      "x-github-api-version": "2022-11-28",
    },
  });
  const userText = await userRes.text();
  let gh: { id: number; login: string; avatar_url: string; email: string | null };
  try {
    gh = JSON.parse(userText);
  } catch {
    throw new Error("GitHub 用户信息端点返回异常 (HTTP " + userRes.status + ")");
  }
  if (!gh?.id) throw new Error("GitHub 用户信息无效 (HTTP " + userRes.status + ")：" + (userText.slice(0, 200)));
  return upsertGithubUser(env.DB, {
    github_id: String(gh.id),
    username: gh.login,
    avatar: gh.avatar_url,
    email: gh.email || "",
  });
}

// ---------------- 密码哈希（Web Crypto PBKDF2） ----------------

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/** 返回 `pbkdf2$<saltHex>$<hashHex>` */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]),
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(PBKDF2_PEPPER)));
  return `pbkdf2$${toHex(salt)}$${toHex(sig)}`;
}

export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  if (!stored || !stored.startsWith("pbkdf2$")) return false;
  const [, saltHex, sigHex] = stored.split("$");
  if (!saltHex || !sigHex) return false;
  const salt = fromHex(saltHex);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]),
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(PBKDF2_PEPPER)));
  return toHex(sig) === sigHex;
}

/**
 * 确保存在一个可用「账号密码」登录的管理员账号。
 * 账号 = ADMIN_USERNAME（默认 admin），密码 = ADMIN_PASSWORD。
 * 仅在配置了 ADMIN_PASSWORD 时生效；若账号已存在但缺哈希，则补写哈希。
 */
export async function ensureAdminAccount(env: AuthEnv): Promise<void> {
  const username = (env.ADMIN_USERNAME || "admin").trim();
  const password = (env.ADMIN_PASSWORD || "").trim();
  if (!password) return; // 未配置密码，不创建可登录账号（保持已有账号不变）

  const existing = (await env.DB
    .prepare("SELECT * FROM users WHERE username = ? AND role = 'admin'")
    .bind(username)
    .first()) as (UserRow & { password_hash?: string | null }) | null;

  const hash = await hashPassword(password);
  if (existing) {
    // 环境变量 ADMIN_PASSWORD 为权威来源：始终覆盖，确保与线上 secret 一致
    // （修复早期随机密码遗留的哈希导致“账号密码错误”的问题）
    await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, existing.id).run();
    return;
  }
  await env.DB
    .prepare("INSERT INTO users (username, role, password_hash, created_at) VALUES (?, 'admin', ?, ?)")
    .bind(username, hash, Date.now())
    .run();
}

/** 账号密码登录：校验 username + password，返回管理员用户 */
export async function passwordLogin(env: AuthEnv, username: string, password: string): Promise<UserRow | null> {
  const u = (username || "").trim();
  const pw = (password || "").trim();
  if (!u || !pw) return null;
  const row = (await env.DB
    .prepare("SELECT * FROM users WHERE username = ? AND role = 'admin'")
    .bind(u)
    .first()) as (UserRow & { password_hash?: string | null }) | null;
  if (!row || !row.password_hash) return null;
  const ok = await verifyPassword(row.password_hash, pw);
  return ok ? row : null;
}

/**
 * 修改密码：校验当前密码正确后，写入新的 password_hash。
 * 返回 "ok" | "wrong" | "weak"（weak=新密码过短）。
 */
export async function changePassword(
  env: AuthEnv,
  userId: number,
  currentPassword: string,
  newPassword: string
): Promise<"ok" | "wrong" | "weak"> {
  const np = (newPassword || "").trim();
  if (np.length < 6) return "weak";
  const cp = (currentPassword || "").trim();
  if (!cp) return "wrong";
  const row = (await env.DB
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .bind(userId)
    .first()) as { password_hash?: string | null } | null;
  if (!row || !row.password_hash) return "wrong";
  const ok = await verifyPassword(row.password_hash, cp);
  if (!ok) return "wrong";
  const hash = await hashPassword(np);
  await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, userId).run();
  return "ok";
}

export interface LoginResult {
  user: UserRow;
  token: string;
  cookie: string;
}

export async function startSession(env: AuthEnv, user: UserRow, secure = true): Promise<LoginResult> {
  // 会话有效期：读取 settings.session_ttl（天），为空或 <=0 时默认 30 天（保持旧行为）
  let ttlDays = 30;
  try {
    const settings = await getSettings(env.DB);
    const raw = parseInt(settings.session_ttl || "", 10);
    if (Number.isFinite(raw) && raw > 0) ttlDays = raw;
  } catch {}
  // 顺手清理过期会话，并限制单用户最多保留 5 个有效会话，避免反复登录导致 sessions 膨胀
  try {
    const now = Date.now();
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?").bind(now).run();
    const active = await env.DB.prepare(
      "SELECT token FROM sessions WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC"
    ).bind(user.id, now).all() as any;
    for (const row of (active.results || []).slice(5)) {
      await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(row.token).run();
    }
  } catch {}
  const expiresAt = Date.now() + ttlDays * 86400000;
  const token = await createSession(env.DB, user.id, expiresAt);
  return { user, token, cookie: sessionCookie(token, ttlDays * 86400, secure) };
}
