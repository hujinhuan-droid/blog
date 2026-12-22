# AI Agent 博客平台（重写版 · MVP）

参照原 `hujinhuan-droid/blog` 的 Cloudflare 架构，从零重写的独立项目。
前端 + 后端 + 图形界面，开箱即跑。

## 架构

| 层 | 技术 |
|----|------|
| 前台 | Astro 7 SSR + 真 hydration（`astro/`，首屏跳过重绘） |
| 后端 | Hono 分域路由（`src/routes/`）+ Cloudflare Worker 入口（`src/worker.ts`，薄分发） |
| 数据库 | Cloudflare D1（SQLite） |
| 图床 | Cloudflare R2 |
| AI | Workers AI + Vectorize（文章语义检索） |
| 鉴权 | GitHub OAuth（第一个登录用户自动成为管理员），可选密码登录便于本地调试 |
| 部署 | Cloudflare 统一 CLI `cf`（Astro 7 链路，`cf deploy --prebuilt`） |

## 目录结构

```
.
├── cloudflare.config.ts    # 部署配置（Worker + D1 + R2 + Vectorize + AI + assets）
├── astro/                  # Astro 前台页面与 SSR 数据层
├── src/
│   ├── worker.ts           # Worker 薄入口（API / Astro / 静态资源分发）
│   ├── api.ts              # Hono app 装配
│   ├── routes/             # 分域路由：posts / auth / admin / ai / site
│   ├── db.ts / auth.ts / ai.ts / cache.ts / util.ts
│   └── types.ts / site-notify.ts
├── public/                 # 静态资源（前端 JS/CSS、SW、manifest）
├── migrations/             # D1 建表 + 示例文章
├── tools/                  # 构建/校验/部署脚本（版本戳、minify、同步门禁）
└── package.json
```

## 本地运行

```bash
npm install                 # 安装依赖（astro / cf / wrangler / hono）
npm run migrate:local       # 初始化本地 D1（建表 + 示例文章）
npm run dev                 # cf dev，默认 http://localhost:8787
```

首次使用 `cf dev` 需先登录（二选一）：在项目根 `.env` 里写 `CLOUDFLARE_API_TOKEN=xxx`，或执行 `npx cf auth login` 走浏览器授权。

打开终端提示的地址（默认 http://localhost:8787）即可看到读者端；点右上角「登录」进入管理后台。

### 本地调试管理员（无需 GitHub OAuth）

不配置 GitHub OAuth 也能体验管理员功能：

```bash
wrangler secret put ADMIN_PASSWORD   # 输入一个调试密码
npm run dev
```

登录时选择「密码登录」，输入该密码即可获得管理员身份（会自动创建一个 admin 用户）。

### 启用 GitHub OAuth（线上/正式）

本站已配置 GitHub OAuth（OAuth App: AI Agent Blog），登录页默认走 GitHub 授权：

1. 在 https://github.com/settings/developers 新建 OAuth App
   - Homepage URL: `https://hujinhuan.cc.cd`
   - Authorization callback URL: `https://hujinhuan.cc.cd/api/auth/callback`
2. 设置密钥（用新的 `cf` CLI，旧 `wrangler secret put` 已不适用）：
   ```bash
   npx cf workers secrets update GITHUB_CLIENT_ID --type secret_text --text '<client-id>' --worker ai-agent-blog
   npx cf workers secrets update GITHUB_CLIENT_SECRET --type secret_text --text '<client-secret>' --worker ai-agent-blog
   ```
   查看已有密钥：`npx cf workers secrets list --worker ai-agent-blog`
3. `cloudflare.config.ts` 里 `APP_URL` 需为你的域名（D1 / R2 / Vectorize 绑定同在该文件配置）。
4. 管理员判定：`users` 表首个 GitHub 登录用户自动成为 admin；若表内已有 admin（如密码登录创建的），需把该 GitHub ID 预绑定到 admin 行，否则新登录会落成 member：
   ```sql
   UPDATE users SET github_id='<你的 GitHub user id>' WHERE id=<admin 行 id> AND role='admin';
   ```
5. 排错：token 端点缺 `User-Agent` 会被 GitHub 拒绝（返回纯文本而非 JSON），代码里两个 GitHub fetch 均已带 `user-agent` 并做健壮解析。短期反复登录可能触发 GitHub 滥用检测（HTTP 522 / Request forbidden），等待十分钟后单点重试即可。

## 部署到 Cloudflare

前置准备（一次性）：

1. 在项目根 `.env` 写入 `CLOUDFLARE_API_TOKEN=xxx`（已被 gitignore，不会提交），或执行 `npx cf auth login` 走浏览器授权。
2. 确认 `cloudflare.config.ts` 里的 D1 / R2 / Vectorize 资源已创建（id / name 见该文件）。首次新建资源可执行 `bash scripts/deploy.sh`。
3. 迁移线上 D1（建表 + 示例文章）：`npm run migrate:remote`。

日常发布只需一条命令：

```bash
npm run deploy
```

它会自动完成：版本戳 → 类型/同步门禁 → 构建 → Worker 压缩 → `cf deploy --prebuilt`（跳过内置 build，保留自定义版本戳与压缩）。部署后可用 `npm run deploy:verify` 做线上回归。

### 首次建资源脚本

```bash
bash scripts/deploy.sh
```

脚本完成：安装依赖 → `cf` 认证检查 → 建 R2 桶 → 建 D1 库 → 迁移数据库 → 部署。D1 id 需按脚本提示填进 `cloudflare.config.ts`。

### 配置管理员登录（二选一）

- **密码登录（调试/本地）**：`npx wrangler secret put ADMIN_PASSWORD`，登录页选「密码登录」即获管理员。
- **GitHub OAuth（正式）**：
  1. github.com/settings/developers 新建 OAuth App，回调 `https://你的域名/api/auth/callback`
  2. `npx wrangler secret put GITHUB_CLIENT_ID` 与 `npx wrangler secret put GITHUB_CLIENT_SECRET`
  3. 确认 `cloudflare.config.ts` 中 `APP_URL` 为你的域名，再 `npm run deploy`
  4. 第一个用 GitHub 登录的用户自动成为管理员。

## 关于「替换旧项目」

本项目已在 2026-08-13 通过 `git push --force` 覆盖到 GitHub 仓库 `hujinhuan-droid/blog` 的 `main` 分支（旧历史被替换）。如需再次推送：

```bash
git add -A && git commit -m "update: ..."
git push --force origin main             # ⚠️ 仍会覆盖远程历史
```
