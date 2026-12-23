/// <reference types="@cloudflare/workers-types" />
/** 同构视图模板：Astro 服务端与浏览器 app.js 共用，保证 SSR 直出 DOM 与 SPA 渲染结构一致。
 *
 *  这是 R28 真 hydration 的基础：Astro 首屏渲染完整 DOM（与 SPA 逐字节一致），
 *  app.js 检测到 __ASTRO_SSR__ 后跳过重建、只绑定事件，从而消除首屏重复渲染。
 *
 *  本模块只放纯函数（字符串 → 字符串 / HTML），不依赖 DOM、localStorage 或运行时全局。
 *  i18n 字典从 app.js 同步而来；语言偏好在客户端由 localStorage 决定，服务端默认 zh。
 */

export type Lang = "zh" | "zht" | "en";

export const I18N: Record<Lang, Record<string, string>> = {
  zh: {
    m_posts: "文章", m_timeline: "时间轴", m_feed: "动态", m_tags: "标签", m_friends: "朋友们", m_about: "关于",
    nav_admin: "管理后台", nav_login: "登录", nav_logout: "退出", search_ph: "搜索文章…",
    hero_eyebrow: "欢迎来到", stat_posts: "篇文章", stat_tags: "个标签", stat_days: "天运行", cat_all: "全部",
    featured_tag: "✨ 精选", read_more: "阅读全文 →", prev: "← 上一页", next: "下一页 →", pager_of: "第 {0} / {1} 页",
    pager_jump: "跳转", pager_jump_aria: "输入页码跳转到指定页", pager_jump_invalid: "请输入有效页码",
    loading: "加载中…", empty_posts: "还没有文章，去管理后台写第一篇吧。", empty_cat: "该分类下还没有文章。",
    not_found: "文章不存在或无权访问。", private: "私密", related: "相关文章", related_empty: "暂无相关推荐。", related_fail: "相关推荐加载失败",
    comment_title: "评论", comment_form_title: "发表评论", c_author_ph: "昵称（必填）", c_email_ph: "邮箱（选填，不会公开）",
    c_content_ph: "说点什么…（必填）", c_submit: "提交评论", c_success: "评论已发布", c_success_hp: "提交成功",
    c_fill: "请填写昵称和评论内容", c_fail: "提交失败", c_empty: "还没有评论，来抢沙发吧。", c_load_fail: "评论加载失败",
    timeline_title: "时间轴", timeline_empty: "暂无文章", feed_title: "动态", feed_empty: "还没有动态，去管理后台发点什么吧。",
    search_title: "搜索", search_empty_q: "请输入关键词。", search_back: "← 返回", search_none: "没有找到相关文章。",
    tags_title: "标签", tags_empty: "还没有标签，去文章编辑器加标签或用「AI 分类」吧。", tags_fail: "标签加载失败", post_load_fail: "文章加载失败",
    tag_back: "← 全部标签", tag_empty: "该标签下还没有文章。", friends_title: "朋友们", about_title: "关于",
    tts_read: "🔊 朗读", tts_stop: "⏹ 停止", like: "赞", favorite: "收藏", views: "阅读 {0}", translate: "翻译", orig: "原文", trans: "译文",
    ask_title: "站内问答", ask_ph: "问我关于博客的任何问题…", send: "发送", rss: "RSS", sitemap: "站点地图",
    side_about: "关于本站", side_popular: "热门文章", side_tags: "标签", side_all_tags: "全部标签",
    post_back: "← 全部文章", all_posts: "全部文章", side_l_posts: "篇文章", side_l_tags: "个标签", side_l_days: "天运行", side_l_views: "次阅读",
  },
  zht: {
    m_posts: "文章", m_timeline: "時間軸", m_feed: "動態", m_tags: "標籤", m_friends: "朋友們", m_about: "關於",
    nav_admin: "管理後台", nav_login: "登錄", nav_logout: "退出", search_ph: "搜尋文章…",
    hero_eyebrow: "歡迎來到", stat_posts: "篇文章", stat_tags: "個標籤", stat_days: "天運行", cat_all: "全部",
    featured_tag: "✨ 精選", read_more: "閱讀全文 →", prev: "← 上一頁", next: "下一頁 →", pager_of: "第 {0} / {1} 頁",
    pager_jump: "跳轉", pager_jump_aria: "輸入頁碼跳轉到指定頁", pager_jump_invalid: "請輸入有效頁碼",
    loading: "載入中…", empty_posts: "還沒有文章，去管理後台寫第一篇吧。", empty_cat: "該分類下還沒有文章。",
    not_found: "文章不存在或無權訪問。", private: "私密", related: "相關文章", related_empty: "暫無相關推薦。", related_fail: "相關推薦載入失敗",
    comment_title: "評論", comment_form_title: "發表評論", c_author_ph: "暱稱（必填）", c_email_ph: "信箱（選填，不會公開）",
    c_content_ph: "說點什麼…（必填）", c_submit: "提交評論", c_success: "評論已發佈", c_success_hp: "提交成功",
    c_fill: "請填寫暱稱和評論內容", c_fail: "提交失敗", c_empty: "還沒有評論，來搶沙發吧。", c_load_fail: "評論載入失敗",
    timeline_title: "時間軸", timeline_empty: "暫無文章", feed_title: "動態", feed_empty: "還沒有動態，去管理後台發點什麼吧。",
    search_title: "搜尋", search_empty_q: "請輸入關鍵詞。", search_back: "← 返回", search_none: "沒有找到相關文章。",
    tags_title: "標籤", tags_empty: "還沒有標籤，去文章編輯器加標籤或用「AI 分類」吧。", tags_fail: "標籤載入失敗", post_load_fail: "文章載入失敗",
    tag_back: "← 全部標籤", tag_empty: "該標籤下還沒有文章。", friends_title: "朋友們", about_title: "關於",
    tts_read: "🔊 朗讀", tts_stop: "⏹ 停止", like: "讚", favorite: "收藏", views: "閱讀 {0}", translate: "翻譯", orig: "原文", trans: "譯文",
    ask_title: "站內問答", ask_ph: "問我關於部落格的任何問題…", send: "傳送", rss: "RSS", sitemap: "網站地圖",
    side_about: "關於本站", side_popular: "熱門文章", side_tags: "標籤", side_all_tags: "全部標籤",
    post_back: "← 全部文章", all_posts: "全部文章", side_l_posts: "篇文章", side_l_tags: "個標籤", side_l_days: "天運行", side_l_views: "次閱讀",
  },
  en: {
    m_posts: "Posts", m_timeline: "Timeline", m_feed: "Feed", m_tags: "Tags", m_friends: "Friends", m_about: "About",
    nav_admin: "Admin", nav_login: "Login", nav_logout: "Logout", search_ph: "Search posts…",
    hero_eyebrow: "Welcome to", stat_posts: "posts", stat_tags: "tags", stat_days: "days running", cat_all: "All",
    featured_tag: "✨ Featured", read_more: "Read →", prev: "← Prev", next: "Next →", pager_of: "Page {0} / {1}",
    pager_jump: "Go", pager_jump_aria: "Enter a page number to jump", pager_jump_invalid: "Enter a valid page number",
    loading: "Loading…", empty_posts: "No posts yet — write the first one in the admin panel.", empty_cat: "No posts in this category.",
    not_found: "Post not found or no access.", private: "Private", related: "Related posts", related_empty: "No related posts.", related_fail: "Failed to load related posts",
    comment_title: "Comments", comment_form_title: "Leave a comment", c_author_ph: "Name (required)", c_email_ph: "Email (optional, private)",
    c_content_ph: "Say something… (required)", c_submit: "Post comment", c_success: "Comment published", c_success_hp: "Submitted",
    c_fill: "Please fill in name and comment", c_fail: "Submission failed", c_empty: "No comments yet. Be the first!", c_load_fail: "Failed to load comments",
    timeline_title: "Timeline", timeline_empty: "No posts", feed_title: "Feed", feed_empty: "No feed updates yet.",
    search_title: "Search", search_empty_q: "Please enter a keyword.", search_back: "← Back", search_none: "No matching posts found.",
    tags_title: "Tags", tags_empty: "No tags yet. Add tags in the editor or use 'AI category'.", tags_fail: "Failed to load tags", post_load_fail: "Failed to load posts",
    tag_back: "← All tags", tag_empty: "No posts with this tag.", friends_title: "Friends", about_title: "About",
    tts_read: "🔊 Read", tts_stop: "⏹ Stop", like: "👍 Like", favorite: "Save", views: "{0} views", translate: "Translate", orig: "Original", trans: "Translation",
    ask_title: "Ask the blog", ask_ph: "Ask me anything about this blog…", send: "Send", rss: "RSS", sitemap: "Sitemap",
    side_about: "About", side_popular: "Popular", side_tags: "Tags", side_all_tags: "All tags",
    post_back: "← All posts", all_posts: "All posts", side_l_posts: " posts", side_l_tags: " tags", side_l_days: " days", side_l_views: " views",
  },
};

export function translator(lang: Lang) {
  return (key: string, ...args: Array<string | number>): string => {
    let s = (I18N[lang] && I18N[lang][key]) || I18N.zh[key] || key;
    if (args.length) s = s.replace(/\{(\d+)\}/g, (_, i) => (args[Number(i)] != null ? String(args[Number(i)]) : ""));
    return s;
  };
}

export function escHtml(s: unknown): string {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function fmtDate(ts: unknown): string {
  if (!ts) return "";
  const d = new Date(String(ts));
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseTags(t: unknown): string[] {
  if (!t) return [];
  try {
    const a = JSON.parse(String(t));
    if (Array.isArray(a)) return a.map((x) => String(x).trim()).filter(Boolean);
  } catch {}
  return String(t).split(/[,，]/).map((x) => x.trim()).filter(Boolean);
}

export function calcReadTime(p: { content_length?: unknown; content?: unknown }): string {
  let n = Number(p && p.content_length) || 0;
  if (!n && p && p.content) n = String(p.content).replace(/\s+/g, "").length;
  if (!n) return "";
  return `约 ${Math.max(1, Math.round(n / 400))} 分钟`;
}

/** 主导航与首页侧栏运行天数基准（对齐 app.js 的 STARTED 常量） */
export const STARTED_AT = "2026-08-13";
export function runningDays(now = Date.now()): number {
  return Math.max(1, Math.floor((now - Date.parse(STARTED_AT)) / 86400000) + 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// 首页模板（逐字对齐 app.js 的 postCardHtml / featuredHtml / tagsHtml / renderHomeSide / renderHomeBody 片段）
// 所有链接使用 hash 路由（#/post/...），与 SPA 内部跳转一致；服务端直出后客户端无需改写。
// ─────────────────────────────────────────────────────────────────────────────

type PostCard = {
  id?: number; slug: string; title: string; excerpt?: string; tags?: unknown;
  visibility?: string; created_at?: unknown; views?: unknown; comment_count?: unknown;
  content_length?: unknown; content?: unknown; cover?: string;
};
type Ctx = (key: string, ...args: Array<string | number>) => string;

export function tagsHtml(p: PostCard): string {
  const tags = parseTags(p && p.tags);
  if (!tags.length) return "";
  const chips = tags.map((x) => `<a class="tag" href="#/tags/${encodeURIComponent(x)}">${escHtml(x)}</a>`).join("");
  return `<div class="tags">${chips}</div>`;
}

export function postCardHtml(p: PostCard, t: Ctx): string {
  const cat = parseTags(p.tags)[0] || "";
  const read = calcReadTime(p);
  return `<article class="post-card">
    <div class="post-submeta">
      ${cat ? `<span class="post-cat">${escHtml(cat)}</span>` : ""}
      <span class="post-date">${fmtDate(p.created_at)}</span>
      ${read ? `<span class="post-sep">·</span><span class="post-read">${read}</span>` : ""}
      ${p.visibility === "private" ? `<span class="badge">${t("private")}</span>` : ""}
    </div>
    <h2><a href="#/post/${encodeURIComponent(p.slug)}">${escHtml(p.title)}</a></h2>
    ${p.excerpt ? `<p class="excerpt">${escHtml(p.excerpt)}</p>` : ""}
    ${tagsHtml(p)}
  </article>`;
}

export function featuredHtml(p: PostCard, t: Ctx): string {
  const cat = parseTags(p.tags)[0] || "";
  const read = calcReadTime(p);
  return `<article class="post-card featured">
    <span class="featured-tag">${t("featured_tag")}</span>
    <h2><a href="#/post/${encodeURIComponent(p.slug)}">${escHtml(p.title)}</a>${
      p.visibility === "private" ? `<span class="badge">${t("private")}</span>` : ""
    }</h2>
    <p class="excerpt">${escHtml(p.excerpt || "")}</p>
    <div class="featured-foot">
      <div class="post-submeta">
        ${cat ? `<span class="post-cat">${escHtml(cat)}</span>` : ""}
        <span class="post-date">${fmtDate(p.created_at)}</span>
        ${read ? `<span class="post-sep">·</span><span class="post-read">${read}</span>` : ""}
      </div>
      <a class="featured-cta" href="#/post/${encodeURIComponent(p.slug)}">${t("read_more")}</a>
    </div>
  </article>`;
}

export type HomeParts = {
  posts: PostCard[];
  settings: Record<string, string>;
  t: Ctx;
  sort?: "" | "views" | "comments";
  page?: number;
  perPage?: number;
};

/** 首页主体：精选大卡 + 两列网格 + 分页（对齐 renderHomeBody 首屏输出，sort 为空、page=1）。 */
export function homeBodyHtml(opts: HomeParts): string {
  const { posts, t, sort = "", page = 1, perPage = 10 } = opts;
  const src = posts.slice();
  if (sort === "views") src.sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
  else if (sort === "comments") src.sort((a, b) => (Number(b.comment_count) || 0) - (Number(a.comment_count) || 0));
  const showFeatured = !sort && page === 1;
  const rest = showFeatured ? src.slice(1) : src;
  const pageCount = Math.max(1, Math.ceil(rest.length / perPage));
  const cur = Math.min(page, pageCount);
  const start = (cur - 1) * perPage;
  const slice = rest.slice(start, start + perPage);

  let html = "";
  if (showFeatured && src[0]) html += featuredHtml(src[0], t);
  if (slice.length) html += `<div class="post-list">${slice.map((p) => postCardHtml(p, t)).join("")}</div>`;
  else if (!showFeatured) html += `<div class="empty">${t("empty_cat")}</div>`;

  if (pageCount > 1) {
    const ofText = t("pager_of", cur, pageCount);
    const at = ofText.indexOf(String(cur));
    const ofBefore = at >= 0 ? ofText.slice(0, at) : "";
    const ofAfter = at >= 0 ? ofText.slice(at + String(cur).length) : "";
    html += `
      <div class="pager">
        <button class="btn btn-sm" id="pg-prev" ${cur <= 1 ? "disabled" : ""}>${t("prev")}</button>
        <label class="pager-of">
          ${escHtml(ofBefore)}<input class="pager-jump-input" id="pg-jump-input" type="text" inputmode="numeric" autocomplete="off" value="${cur}" aria-label="${escHtml(t("pager_jump_aria"))}" />${escHtml(ofAfter)}
        </label>
        <button class="btn btn-sm" id="pg-jump-btn">${t("pager_jump")}</button>
        <button class="btn btn-sm" id="pg-next" ${cur >= pageCount ? "disabled" : ""}>${t("next")}</button>
      </div>`;
  }
  return html;
}

/** 首页侧栏：关于本站 / 热门文章 / 标签（对齐 renderHomeSide）。 */
export function homeSideHtml(opts: HomeParts): string {
  const { posts, settings, t } = opts;
  const title = settings.site_title || "AI Agent 博客";
  const sub = settings.seo_description || settings.site_subtitle || "记录 AI Agent 的探索、实践与思考";
  const logo = String(settings.site_logo || "").trim();
  const initial = (title || "A").trim().charAt(0).toUpperCase();
  const days = runningDays();
  const views = posts.reduce((s, x) => s + (Number(x.views) || 0), 0);

  const popular = posts.slice().filter((p) => (Number(p.views) || 0) > 0)
    .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0)).slice(0, 5);
  const counts = new Map<string, number>();
  posts.forEach((p) => parseTags(p.tags).forEach((x) => x && counts.set(x, (counts.get(x) || 0) + 1)));
  const tagList = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);

  return `
    <div class="side-card side-about">
      <div class="side-ava">${logo ? `<img src="${escHtml(logo)}" alt="" />` : escHtml(initial)}</div>
      <div>
        <div class="side-name">${escHtml(title)}</div>
        <p class="side-desc">${escHtml(sub)}</p>
      </div>
      <div class="side-stats">
        <span><b>${posts.length}</b>${t("side_l_posts")}</span>
        <span><b>${counts.size}</b>${t("side_l_tags")}</span>
        <span><b>${days}</b>${t("side_l_days")}</span>
        <span><b>${views.toLocaleString()}</b>${t("side_l_views")}</span>
      </div>
    </div>
    ${popular.length ? `<div class="side-card">
      <h3>${t("side_popular")}</h3>
      <ol class="side-ranks">
        ${popular.map((p) => `<li><a href="#/post/${encodeURIComponent(p.slug)}">${escHtml(p.title)}</a></li>`).join("")}
      </ol>
    </div>` : ""}
    ${tagList.length ? `<div class="side-card">
      <h3>${t("side_tags")}</h3>
      <div class="side-tags">
        ${tagList.map(([tag, n]) => `<a href="#/tags/${encodeURIComponent(tag)}">${escHtml(tag)}<i>${n}</i></a>`).join("")}
      </div>
      <a class="side-more" href="#/tags">${t("side_all_tags")} →</a>
    </div>` : ""}`;
}

/** 首页 3D 舞台 + 分类过滤（对齐 renderHome 的 hero-stage / renderCatFilter）。 */
export function heroStageHtml(): string {
  return `<div class="hero-stage" aria-hidden="true">
            <div class="stage-floor"></div>
            <div class="stage-stack">
              <div class="stage-card sc-back"></div>
              <div class="stage-card sc-mid"></div>
              <div class="stage-card sc-front">
                <div class="sc-thumb"></div>
                <div class="sc-line w80"></div>
                <div class="sc-line w60"></div>
                <div class="sc-line w40"></div>
                <div class="sc-chiprow"><span class="sc-chip"></span><span class="sc-chip"></span><span class="sc-chip"></span></div>
              </div>
            </div>
          </div>`;
}

export function catFilterHtml(t: Ctx): string {
  const sorts = [
    { key: "", label: "全部" },
    { key: "views", label: "最多观看" },
    { key: "comments", label: "最多互动" },
  ];
  return sorts
    .map((s) => `<button type="button" class="cat-chip${s.key === "" ? " active" : ""}" data-sort="${escHtml(s.key)}">${escHtml(s.label)}</button>`)
    .join("");
}

/** 完整首页 app 内容（对齐 renderHome 的最终 app.innerHTML）。 */
export function homeAppHtml(opts: HomeParts): string {
  const { posts, settings, t } = opts;
  const tagSet = new Set<string>();
  posts.forEach((p) => parseTags(p.tags).forEach((x) => x && tagSet.add(x)));
  const title = settings.site_title || "AI Agent 博客";
  const sub = settings.seo_description || settings.about_content || "记录 AI Agent 的探索、实践与思考";
  const days = runningDays();
  return `<div class="home">
      <div class="home-main">
        <section class="hero">
          <div class="hero-inner">
            <p class="hero-eyebrow">${t("hero_eyebrow")}</p>
            <h1 class="hero-title">${escHtml(title)}</h1>
            <p class="hero-sub">${escHtml(sub)}</p>
            <div class="hero-stats">
              <span><b>${posts.length}</b> ${t("stat_posts")}</span>
              <span class="dot">·</span>
              <span><b>${tagSet.size}</b> ${t("stat_tags")}</span>
              <span class="dot">·</span>
              <span><b>${days}</b> ${t("stat_days")}</span>
            </div>
            <div style="margin-top:20px;display:flex;gap:10px;flex-wrap:wrap">
              <a class="btn btn-primary" href="bedtime-stories.html">睡前故事 · 哄睡儿歌</a>
            </div>
          </div>
          ${heroStageHtml()}
        </section>
        <div class="cat-filter" id="catFilter">${catFilterHtml(t)}</div>
        <div id="homeBody">${homeBodyHtml(opts)}</div>
      </div>
      <aside class="home-side" id="homeSide">${homeSideHtml(opts)}</aside>
    </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 文章页模板（逐字对齐 app.js renderPost 生成的 detail.innerHTML 骨架）
// 动态区块（目录内容 / 相关文章 / 评论 / 邻居 / 点赞数）保留空容器，交给客户端 hydrate 填充。
// ─────────────────────────────────────────────────────────────────────────────

function stripText(s: unknown): string {
  return String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
function safeAvatar(u: unknown): string {
  const v = String(u || "").trim();
  return /^(https?:\/\/|\/)/i.test(v) ? v : "";
}
function authorCardHtml(settings: Record<string, string>): string {
  const s = settings || {};
  const name = stripText(s.author_name) || stripText(s.site_title) || "AI Agent 博客";
  const raw = stripText(s.author_bio) || stripText(s.about_content) || stripText(s.seo_description) || "记录 AI Agent 的探索、实践与思考";
  const bio = raw.length > 64 ? raw.slice(0, 64) + "…" : raw;
  const avatar = safeAvatar(s.author_avatar || s.site_logo);
  return `<div class="rail-sec rail-author">
      <div class="rail-avatar">${avatar
        ? `<img src="${escHtml(avatar)}" alt="" loading="lazy" />`
        : `<span>${escHtml(name.slice(0, 1).toUpperCase())}</span>`}</div>
      <div class="rail-author-txt"><b>${escHtml(name)}</b>${bio ? `<span>${escHtml(bio)}</span>` : ""}</div>
    </div>
    <a class="rail-about" href="#/about">关于我 <span aria-hidden="true">↗</span></a>`;
}
function railTagsHtml(p: PostCard): string {
  const tags = parseTags(p && p.tags).slice(0, 8);
  if (!tags.length) return "";
  return `<div class="rail-sec rail-tags"><h4>本文标签</h4><div class="rail-chips">${tags
    .map((x) => `<a href="#/tags/${encodeURIComponent(x)}">${escHtml(x)}</a>`)
    .join("")}</div></div>`;
}
function railShareHtml(p: PostCard, origin: string): string {
  const u = encodeURIComponent(origin + "/post/" + encodeURIComponent(p.slug));
  const text = encodeURIComponent(String(p.title || "").slice(0, 80));
  return `<div class="rail-sec rail-share"><h4>分享本文</h4><div class="rail-share-grid">
      <button type="button" class="rail-share-btn" data-share="copy"><span data-copy-label>复制链接</span></button>
      <a class="rail-share-btn" target="_blank" rel="noopener noreferrer" href="https://service.weibo.com/share/share.php?title=${text}&url=${u}">微博</a>
      <a class="rail-share-btn" target="_blank" rel="noopener noreferrer" href="https://twitter.com/intent/tweet?text=${text}&url=${u}">X</a>
      <a class="rail-share-btn" target="_blank" rel="noopener noreferrer" href="https://t.me/share/url?url=${u}&text=${text}">Telegram</a>
    </div></div>`;
}
export function railExtraHtml(p: PostCard, settings: Record<string, string>, origin: string): string {
  return `<div class="rail-extra">${authorCardHtml(settings)}${railTagsHtml(p)}${railShareHtml(p, origin)}</div>`;
}
export function articleEndCardHtml(p: PostCard, settings: Record<string, string>, origin: string): string {
  return `<div class="article-endcard">${authorCardHtml(settings)}${railShareHtml(p, origin)}</div>`;
}
/** HTML 实体解码（对齐浏览器 textContent 行为）：服务端从正文 HTML 提取标题文本时必须解码，
 *  否则客户端 buildArticleNav 从 DOM 读到的 textContent 与服务端不同，hydration 会失配。 */
function decodeEntities(s: string): string {
  return s
    .replace(/<[^>]*>/g, "") // 剥离 inline 标签（**粗体**、`code` 等）
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export type TocItem = { id: string; text: string; lvl: 2 | 3 };

/** 从已渲染的正文 HTML 提取 h2/h3，生成目录项（对齐 app.js buildArticleNav 的 heads 逻辑）。 */
export function extractTocItems(contentHtml: string): TocItem[] {
  const items: TocItem[] = [];
  const re = /<h([23])\s+id="([^"]+)">([\s\S]*?)<\/h\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(contentHtml))) {
    const text = decodeEntities(m[3]).trim().slice(0, 64);
    if (text.length > 1) items.push({ id: m[2], text, lvl: (m[1] === "3" ? 3 : 2) as 2 | 3 });
  }
  return items;
}

/** 目录列表 HTML（侧栏与小屏折叠目录共用同一份，对齐 app.js 的 listHtml）。 */
export function tocListHtml(items: TocItem[]): string {
  return `<ol class="toc-list">${items
    .map((it) => `<li class="toc-i lv${it.lvl}"><a href="#${escHtml(it.id)}" data-toc="${escHtml(it.id)}">${escHtml(it.text)}</a></li>`)
    .join("")}</ol>`;
}

/** 右侧悬浮目录 + rail 附加信息，服务端直出（R28 首屏完整 DOM）。
 *  items.length < 2 时降级为 no-toc（只有作者卡/标签/分享）。 */
export function articleNavHtml(items: TocItem[], p: PostCard, settings: Record<string, string>, origin: string): string {
  const extra = railExtraHtml(p, settings, origin);
  if (items.length < 2) return extra;
  const list = tocListHtml(items);
  return `<div class="toc-head">
      <span class="toc-label">目录</span>
      <span class="toc-ring" id="tocRing" style="--p:0" aria-hidden="true"><b>0</b></span>
    </div>
    ${list}
    <div class="toc-foot"><span id="tocNow">共 ${items.length} 节</span></div>
    ${extra}`;
}

export function neighborsSkeletonHtml(): string {
  const cell = (kind: string) => `<span class="pn-card pn-skeleton pn-${kind}" aria-hidden="true">
      <span class="pn-thumb"></span>
      <span class="pn-body"><span class="pn-label">&nbsp;</span><strong>&nbsp;</strong><span class="pn-meta">&nbsp;</span></span>
    </span>`;
  return cell("prev") + cell("next");
}

export type PostView = PostCard & {
  ai_notes?: string;
  ai_summary?: { tldr?: string; points?: string[]; model?: string; updated_at?: number } | null;
  updated_at?: unknown;
};

/** 文章页 AI 速读卡片（TL;DR + 关键要点），与 app.js 逐字同构；无摘要时输出空串 */
export function aiSummaryHtml(p: PostView): string {
  const s = p && p.ai_summary;
  if (!s || (!s.tldr && !(s.points || []).length)) return "";
  const points = (s.points || []).filter(Boolean).slice(0, 5);
  return `<section class="ai-summary" aria-label="AI 摘要">
      <div class="ai-summary-head"><i data-lucide="sparkles"></i> AI 速读</div>
      ${s.tldr ? `<p class="ai-summary-tldr">${escHtml(s.tldr)}</p>` : ""}
      ${points.length ? `<ul class="ai-summary-points">${points.map((x) => `<li>${escHtml(x)}</li>`).join("")}</ul>` : ""}
    </section>`;
}
export type PostPageOpts = {
  post: PostView;
  settings: Record<string, string>;
  t: Ctx;
  origin: string;
  /** 已渲染的正文 HTML（Astro 用 renderMarkdown 产出） */
  contentHtml: string;
  /** 合集总页数（>1 时渲染翻页控件） */
  pageCount?: number;
  /** 相关文章 HTML（服务端 computed，可选；缺省时客户端 loadRelated 填充） */
  relatedHtml?: string;
};

/** 文章页 detail 骨架（对齐 renderPost 的 detail.innerHTML）。
 *  正文与右侧悬浮目录均由服务端直出，作为首屏完整 DOM 不再重建；
 *  邻居/reactions 等依赖运行时数据的空容器由客户端 hydrate 填充。 */
export function postDetailHtml(opts: PostPageOpts): string {
  const { post: p, settings, t, origin, contentHtml } = opts;
  const tocItems = extractTocItems(contentHtml);
  const navHtml = articleNavHtml(tocItems, p, settings, origin);
  const inlineHtml = tocItems.length >= 2
    ? `<details class="toc-inline" id="tocInline"><summary><i data-lucide="list"></i> 目录 · 共 ${tocItems.length} 节</summary>${tocListHtml(tocItems)}</details>`
    : `<details class="toc-inline" id="tocInline" hidden></details>`;
  const cat = parseTags(p.tags)[0] || "";
  const read = calcReadTime(p);
  const pageCount = opts.pageCount || 1;
  const coverHtml = p.cover
    ? `<figure class="article-cover" data-cover>
        <img src="${escHtml(p.cover)}" alt="${escHtml(p.title)}" loading="eager" fetchpriority="high" decoding="async" />
        <span class="cover-sheen" aria-hidden="true"></span>
      </figure>`
    : "";
  const notes = p.ai_notes && String(p.ai_notes).trim()
    ? `<section class="ai-notes">
      <div class="ai-notes-head"><i data-lucide="bot"></i> AI 备注</div>
      <div class="ai-notes-body">${String(p.ai_notes)}</div>
    </section>`
    : "";
  return `<div class="post-detail">
    <a class="post-back" href="#/">${t("post_back")}</a>
    <div class="article-stage">
      <header class="article-head">
        <div class="post-submeta">
          ${cat ? `<span class="post-cat">${escHtml(cat)}</span>` : ""}
          <span class="post-date">${fmtDate(p.created_at)}</span>
          ${read ? `<span class="post-sep">·</span><span class="post-read">${read}</span>` : ""}
          ${p.visibility === "private" ? `<span class="badge">${t("private")}</span>` : ""}
        </div>
        <h1>${escHtml(p.title)}</h1>
        <div class="post-actions">
          <button type="button" class="tts-btn" id="ttsBtn">${t("tts_read")}</button>
          <button type="button" class="react-btn" id="likeBtn"><i data-lucide="thumbs-up"></i> <span id="likeCount">0</span></button>
          <button type="button" class="react-btn" id="favBtn"><i data-lucide="star"></i> <span id="favCount">0</span></button>
          <button type="button" class="react-btn" id="shareBtn"><i data-lucide="share-2"></i> <span>复制链接</span></button>
          <span class="post-views" id="postViews"></span>
        </div>
      </header>
      ${aiSummaryHtml(p)}
      ${inlineHtml}
      ${coverHtml}
      <div class="content" id="postContent">${contentHtml}</div>
      ${pageCount > 1 ? `<nav class="article-pager" id="articlePager" aria-label="合集翻页">
        <button type="button" class="btn btn-sm" id="apPrev" disabled>← 上一页</button>
        <span class="article-pager-info">第 <b id="apCur">1</b> / ${pageCount} 页</span>
        <button type="button" class="btn btn-sm" id="apNext">下一页 →</button>
      </nav>` : ""}
      ${notes}
      ${tagsHtml(p)}
      ${articleEndCardHtml(p, settings, origin)}
      <nav class="post-neighbors" id="postNeighbors" aria-label="上一篇与下一篇">${neighborsSkeletonHtml()}</nav>
    </div>
    <aside class="article-toc${tocItems.length < 2 ? " no-toc" : ""}" id="articleToc" aria-label="文章目录与文章信息">${navHtml}</aside>
    </div>`;
}
