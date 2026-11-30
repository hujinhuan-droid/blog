/** SEO 端点实现（Astro 接管）：robots / sitemap / feed。
 *  从 ssr.ts 平移，保持响应体与缓存头契约不变；Worker 仍负责 Cache API 包裹与发布联动 purge。 */
import { listPosts, getSettings, parseTags } from "../../src/db";
import { absUrl, escXml, cacheControlHeader } from "../../src/util";

type Db = D1Database;

function baseOf(req: Request, appUrl?: string): string {
  return String(appUrl || new URL(req.url).origin).replace(/\/$/, "");
}

export async function robotsTxt(db: Db, req: Request, appUrl?: string): Promise<Response> {
  let settings: Record<string, string> = {};
  try { settings = await getSettings(db); } catch {}
  const base = baseOf(req, appUrl);
  const sitemapLine = settings.sitemap_enabled === "0" ? "" : `Sitemap: ${base}/sitemap.xml\n`;
  const txt = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n${sitemapLine}`;
  return new Response(txt, {
    headers: { "content-type": "text/plain; charset=utf-8", "Cache-Control": cacheControlHeader(settings) },
  });
}

export async function handleFeed(db: Db, req: Request, appUrl?: string): Promise<Response> {
  let settings: Record<string, string> = {};
  try { settings = await getSettings(db); } catch {}
  const posts = await listPosts(db, { admin: false });
  const base = baseOf(req, appUrl);
  const feedUrl = `${base}/feed.xml`;
  const feedTitle = settings.rss_title || settings.site_title || "AI Agent Blog";
  const feedDesc = settings.seo_description || settings.about_content || "AI Agent 博客";
  const count = Math.max(1, Math.min(200, parseInt(settings.rss_count || "", 10) || 50));
  const full = settings.rss_full === "1";
  const channelImage = absUrl(settings.og_image, base) || `${base}/og-default.png`;
  const items = posts
    .slice(0, count)
    .map((p: any) => {
      const link = `${base}/post/${encodeURIComponent(p.slug)}`;
      const cover = absUrl(p.cover, base) || `${base}/og-default.png`;
      const rawDesc = full ? (p.content || "") : (p.excerpt || "");
      const desc = escXml(rawDesc);
      const cats = (parseTags(p.tags) as string[])
        .map((t) => `      <category>${escXml(t)}</category>`)
        .join("\n");
      return `    <item>
      <title>${escXml(p.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(p.created_at).toUTCString()}</pubDate>
      <description>${desc}</description>
      <image>${escXml(cover)}</image>
      <media:thumbnail url="${escXml(cover)}" />
${cats}
    </item>`;
    })
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escXml(feedTitle)}</title>
    <link>${base}/</link>
    <atom:link href="${feedUrl}" rel="self" type="application/rss+xml" />
    <description>${escXml(feedDesc)}</description>
    <language>zh-CN</language>
    <image>
      <url>${channelImage}</url>
      <title>${escXml(feedTitle)}</title>
      <link>${base}/</link>
    </image>
${items}
  </channel>
</rss>`;
  return new Response(xml, {
    headers: {
      "content-type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=600, stale-while-revalidate=3600",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "SAMEORIGIN",
    },
  });
}

export async function handleSitemap(db: Db, req: Request, appUrl?: string): Promise<Response> {
  let settings: Record<string, string> = {};
  try { settings = await getSettings(db); } catch {}
  if (settings.sitemap_enabled === "0") {
    return new Response("sitemap disabled", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const posts = await listPosts(db, { admin: false });
  const base = baseOf(req, appUrl);
  const urls = posts
    .map((p: any) => `  <url><loc>${base}/post/${encodeURIComponent(p.slug)}</loc><lastmod>${new Date(p.updated_at).toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`)
    .join("\n");
  const tagSet = new Set<string>();
  for (const p of posts as any[]) (parseTags(p.tags) || []).forEach((t: string) => t && tagSet.add(t));
  const tagUrls = [...tagSet]
    .map((t) => `  <url><loc>${base}/tag/${encodeURIComponent(t)}</loc><changefreq>weekly</changefreq><priority>0.5</priority></url>`)
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
${tagUrls}
  <url><loc>${base}/</loc></url>
</urlset>`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8" } });
}
