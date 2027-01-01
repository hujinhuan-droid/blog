/// <reference types="@cloudflare/workers-types" />
// Worker 入口（P0-1）：只负责三类分发 —— API 交 Hono、文档交 Astro、其余交静态资源。
// 所有业务分支已按域拆分到 src/routes/，本文件不再导入任何业务 handler。
import { apiApp } from "./api";
import { currentUser } from "./auth";
import {
  getSettings,
  listPosts,
  listTags,
  getPostBySlug,
  recordReferer,
} from "./db";
import {
  cardOf,
  escHtmlS,
  absUrl,
  securityHeaders,
  assetCacheControl,
  classifyDevice,
  classifySource,
} from "./util";
import { resolveShortLinkTarget } from "./shortlink";
// R27 阶段2：前台文档由 Astro 渲染；SSG 端点（robots/sitemap/feed）也迁至 Astro。
import { handle as astroHandle } from "@astrojs/cloudflare/handler";
import { maintenancePage } from "./maintenance";
import { cachedResponse, SSR_CACHE_VERSION } from "./cache";
import type { Env } from "./types";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.split("/").filter(Boolean); // ['api', ...] 或 []

    // 站点地图与 RSS（公开）：读多写少，走边缘缓存；发布联动会主动失效。
    // 响应体由 Astro 端点生成，Worker 仍保留缓存与 purge 语义。
    const astroRender = () => astroHandle(req, env, ctx);
    if (path[0] === "robots.txt") return await cachedResponse(req, "/robots.txt", 600, astroRender);
    if (path[0] === "sitemap.xml") return await cachedResponse(req, "/sitemap.xml", 300, astroRender);
    if (path[0] === "feed.xml") return await cachedResponse(req, url.search ? "/feed.xml" + url.search : "/feed.xml", 300, astroRender);

    // API 请求统一交给 Hono：建表兜底 / 用户解析 / 写后失效 / 错误兜底均为其中间件，
    // 业务路由已按 posts/auth/admin/ai/site/features 分域挂载于 apiApp，契约不变。
    if (path[0] === "api") return apiApp.fetch(req, env);

    // 短链跳转 /s/:code：只做查表、计数与渠道归因，管理路由仍在 features 域
    if (path[0] === "s" && path.length === 2) {
      const code = path[1].toLowerCase();
      const row = await env.DB.prepare("SELECT target, channel FROM short_links WHERE code = ?").bind(code).first() as any;
      if (!row) return new Response("短链不存在", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...securityHeaders() } });
      await env.DB.prepare("UPDATE short_links SET clicks = clicks + 1 WHERE code = ?").bind(code).run();
      const target = resolveShortLinkTarget(row.target, row.channel, code) || "/";
      try {
        const now = Date.now();
        const day = new Date(now).toISOString().slice(0, 10);
        const u = new URL(target);
        const slug = decodeURIComponent(u.pathname.split("/").filter(Boolean)[1] || "");
        const cs = classifySource(req.headers.get("referer") || "", u.hostname.toLowerCase());
        await env.DB.prepare(
          "INSERT INTO visit_log (day, ts, slug, path, device, source, referer, visitor) VALUES (?, ?, ?, ?, ?, ?, ?, '')"
        ).bind(day, now, slug, `/s/${code}`, classifyDevice(req.headers.get("user-agent") || ""), cs.source, row.channel ? `shortlink/${row.channel}` : "shortlink").run();
      } catch {}
      return Response.redirect(target, 302);
    }

    // 维护模式：非管理员访问内容页（爬虫与真人一致） → 返回维护页（含管理员登录框）
    const user = await currentUser(req, env);
    let docSettings: Record<string, string> = {};
    try { docSettings = await getSettings(env.DB); } catch {}
    if (docSettings.maintenance_mode === "1" && !user) {
      return new Response(maintenancePage(docSettings), {
        headers: { "content-type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...securityHeaders() },
      });
    }

    const lastSeg = path[path.length - 1] || "";
    // /index.html 也视为文档（SW 会预缓存它），否则离线回退拿到的是没有默认 OG 的旧外壳
    const isDocRoute = !/\.[a-z0-9]+$/i.test(lastSeg) || lastSeg.toLowerCase() === "index.html";
    // 流量来源采集：仅记录来自外部/搜索引擎的访问（同站内部跳转不计），按天+域名聚合，写入 referer_daily
    if (isDocRoute) {
      try {
        const ref = req.headers.get("referer");
        if (ref) {
          const refHost = new URL(ref).host.toLowerCase();
          const selfHost = new URL(req.url).host.toLowerCase();
          if (refHost && refHost !== selfHost && !refHost.endsWith("." + selfHost) && !selfHost.endsWith("." + refHost)) {
            await recordReferer(env.DB, refHost);
          }
        }
      } catch {}
    }

    // R27：前台页面（首页 / 文章 / 标签）由 Astro 渲染。所有 UA 拿到同一份完整 HTML，
    // 不再按爬虫 UA 分裂两套模板；边缘缓存仍按路径缓存，发布联动 purge 继续生效。
    const isAstroRoute =
      path.length === 0 ||
      (path[0] === "post" && path.length === 2) ||
      (path[0] === "tag" && path.length === 2);
    if (isAstroRoute) {
      try {
        const safeSeg = (v: string) => { try { return encodeURIComponent(decodeURIComponent(v)); } catch { return encodeURIComponent(v); } };
        const key = path.length === 0 ? "/" : "/" + path[0] + "/" + safeSeg(path[1]);
        // 资源版本进入缓存身份，避免新部署后读到含旧 ?v= 的 SSR HTML。
        const versionedKey = `${key}?__ssr_v=${SSR_CACHE_VERSION}`;
        const astroResp = await cachedResponse(req, versionedKey, 600, astroRender);
        const h = new Headers(astroResp.headers);
        h.set("Cache-Control", "no-store");
        for (const [k, v] of Object.entries(securityHeaders())) h.set(k, v);
        h.delete("content-length");
        return new Response(astroResp.body, { status: astroResp.status, headers: h });
      } catch (e) {
        // Astro 渲染异常时降级到原静态 SPA 外壳 + 首屏注入，保证站点不中断。
      }
    }

    // 非 API 请求：交给静态资源（SPA 回退由 wrangler.toml 的 not_found_handling 处理）
    const assetResp = await env.ASSETS.fetch(req);
    if (isDocRoute) {
      const h = new Headers(assetResp.headers);
      h.set("Cache-Control", "no-store");
      for (const [k, v] of Object.entries(securityHeaders())) h.set(k, v);
      // SPA shell 本身只有 title/canonical，OG 标签由前端 JS 动态生成；但微信 / QQ / 微博等
      // 分享抓取器不执行 JS，必须在文档里直接给一组带绝对地址的默认标签。前端 applySeo /
      // applyPostSeo 会按当前路由更新同一组 property 标签，不会产生重复。
      const base = (env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
      const siteTitle = docSettings.seo_title || docSettings.site_title || "AI Agent Blog";
      const siteDesc = docSettings.seo_description || "记录 AI Agent 的探索、实践与思考";
      const shareImage = absUrl(docSettings.og_image, base) || base + "/og-default.png";
      // 路径式文章 / 标签入口（/post/slug、/tag/name）在未执行 JS 时也应指向自己的规范地址，
      // 而不是笼统归到首页；hash 路由对服务端不可见，仍由前端按路由更新。
      const safeSeg = (v: string) => { try { return encodeURIComponent(decodeURIComponent(v)); } catch { return encodeURIComponent(v); } };
      const canonicalPath =
        path.length === 0 || path[0] === "index.html" ? "/" :
        path[0] === "post" && path.length === 2 ? "/post/" + safeSeg(path[1]) :
        path[0] === "tag" && path.length === 2 ? "/tag/" + safeSeg(path[1]) : "/";
      const canonicalUrl = base + canonicalPath;
      const defaultOg = [
        `<meta name="description" content="${escHtmlS(siteDesc)}" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:title" content="${escHtmlS(siteTitle)}" />`,
        `<meta property="og:description" content="${escHtmlS(siteDesc)}" />`,
        `<meta property="og:url" content="${escHtmlS(canonicalUrl)}" />`,
        `<meta property="og:site_name" content="${escHtmlS(docSettings.site_title || siteTitle)}" />`,
        `<meta property="og:image" content="${escHtmlS(shareImage)}" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:title" content="${escHtmlS(siteTitle)}" />`,
        `<meta name="twitter:description" content="${escHtmlS(siteDesc)}" />`,
        `<meta name="twitter:image" content="${escHtmlS(shareImage)}" />`,
      ].join("\n");
      // 首屏数据内联：把真实用户首屏所需的站点设置（及首页文章列表、标签）直接写进 HTML，
      // 前端即可跳过 /api/settings、/api/posts、/api/tags 三次往返、立即渲染（首页 LCP 不再等接口）。
      // 仅真实用户受益（爬虫已在上面返回预渲染页、不执行 JS，无需内联；这里不会执行到）。
      let inlineData = "";
      let preloadImg = "";
      try {
        if (docSettings && Object.keys(docSettings).length) {
          const initData: Record<string, unknown> = { settings: docSettings };
          if (path.length === 0 || path[0] === "index.html") {
            const rows = await listPosts(env.DB, { admin: false });
            initData.posts = rows.map(cardOf);
            // 首篇即首页精选大卡封面，通常是 LCP 元素；提前预加载，与 HTML/CSS 并行下载，压缩首屏绘制时间
            const cover = rows[0] && rows[0].cover;
            if (cover) preloadImg = `<link rel="preload" as="image" href="${escHtmlS(absUrl(cover, base))}" />`;
          }
          // R21 Islands：文章路径直通首屏把正文随文档内联，前端 renderPost 免一次 /api/posts/:slug 往返。
          // 剔除 embedding（768 维大数组）避免 HTML 膨胀；公开可见性由 admin:false 保证。
          if (path[0] === "post" && path.length === 2) {
            try {
              const slugParam = decodeURIComponent(path[1]);
              const postRow = await getPostBySlug(env.DB, slugParam, { admin: false });
              if (postRow) {
                const inlinePost: Record<string, unknown> = {};
                for (const [k, v] of Object.entries(postRow)) if (k !== "embedding") inlinePost[k] = v;
                initData.post = inlinePost;
                if (postRow.cover) preloadImg = `<link rel="preload" as="image" href="${escHtmlS(absUrl(postRow.cover, base))}" />`;
              }
            } catch {}
          }
          initData.tags = await listTags(env.DB);
          inlineData = `<script>window.__INITIAL__=${JSON.stringify(initData).replace(/</g, "\\u003c")}</script>`;
        }
      } catch (e) { inlineData = ""; }
      // 注入自定义 CSS（设置页 ⑪ 高级自定义）：在 </head> 前插入，作用于前端 SPA 整站
      const customCss = docSettings.custom_css || "";
      const styleTag = customCss ? `<style data-custom-css>\n${customCss}\n</style>` : "";
      const txt = await assetResp.text();
      const injected = txt
        .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escHtmlS(siteTitle)}</title>`)
        .replace(/<link\s+rel="canonical"[^>]*>/i, `<link rel="canonical" href="${escHtmlS(canonicalUrl)}" />`)
        .replace("</head>", `${defaultOg}\n${styleTag}\n${preloadImg}\n${inlineData}\n</head>`);
      // 文档已被改写，原 content-length 失效，交给运行时重算（否则可能被截断）
      h.delete("content-length");
      return new Response(injected, { status: assetResp.status, headers: h });
    }
    // 静态资源（带扩展名：/css、/js、/vendor、图片等）：按类型注入缓存与安全头
    const assetHeaders = new Headers(assetResp.headers);
    assetHeaders.set("Cache-Control", assetCacheControl(new URL(req.url).pathname));
    for (const [k, v] of Object.entries(securityHeaders())) assetHeaders.set(k, v);
    return new Response(assetResp.body, { status: assetResp.status, headers: assetHeaders });
  },
} satisfies ExportedHandler<Env>;

