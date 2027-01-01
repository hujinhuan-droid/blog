// 管理后台核心：外壳、命令面板、登录、路由与通用状态（依赖 app.js 全局：CURRENT_USER / api / toast / el / fmtDate）

// 看板下钻用的缓存：文章列表 & 有评论的文章 slug 集合
let DASH_POSTS = [];
let DASH_COMMENTED = null; // null=未加载；Set=已加载的 slug 集合


// 后台内容容器（侧边栏布局下为 #admin-main，登录态外退化为 #app）
function adminMain() {
  return document.getElementById("admin-main") || document.getElementById("app");
}

// 构建后台外壳：左侧分类导航 + 右侧内容区，并把前台顶栏/页脚交给 admin-mode 隐藏
function buildAdminShell() {
  const app = document.getElementById("app");
  if (app.querySelector(".admin-shell")) return;
  const u = CURRENT_USER || {};
  const uname = escHtml(u.username || "admin");
  // 后台独立主题：与前台 data-theme 解耦，只作用于 body.admin-mode
  document.documentElement.dataset.adminTheme = "violet";
  try {
    if (localStorage.getItem("admin-collapsed") === "1") document.body.classList.add("admin-collapsed");
  } catch {}
  app.innerHTML = `
    <div class="admin-shell">
      <aside class="admin-sidebar">
        <div class="admin-brand" id="adminBrand">
          <span class="admin-logo"><i data-lucide="bot"></i></span>
          <div class="admin-brand-txt">
            <div class="admin-brand-name">AI Agent</div>
            <div class="admin-brand-sub">管理后台</div>
          </div>
          <button type="button" class="admin-collapse-btn" id="adminCollapseBtn" title="收起侧栏"><i data-lucide="panel-left-close"></i></button>
          <span class="caret brand-caret">▾</span>
          <div class="admin-brand-menu" id="adminBrandMenu" role="menu">
            <button type="button" class="admin-menu-item" id="btnChangePw2"><i data-lucide="key-round"></i> 修改密码</button>
            <button type="button" class="admin-menu-item danger" id="btnLogout2"><i data-lucide="log-out"></i> 登出</button>
          </div>
        </div>
        <nav class="admin-nav">
          <div class="admin-nav-group">
            <div class="admin-nav-label">内容</div>
            <a class="admin-nav-item" href="#/admin" data-nav="overview"><span class="ico"><i data-lucide="layout-dashboard"></i></span><span>概览</span></a>
            <a class="admin-nav-item" href="#/admin/posts" data-nav="posts"><span class="ico"><i data-lucide="file-text"></i></span><span>文章</span></a>
            <a class="admin-nav-item" href="#/admin/media" data-nav="media"><span class="ico"><i data-lucide="images"></i></span><span>媒体库</span></a>
            <a class="admin-nav-item" href="#/admin/collections" data-nav="collections"><span class="ico"><i data-lucide="book-open"></i></span><span>合集编排</span></a>
            <a class="admin-nav-item" href="#/admin/import" data-nav="import"><span class="ico"><i data-lucide="file-up"></i></span><span>Markdown 导入</span></a>
            <a class="admin-nav-item" href="#/admin/trash" data-nav="trash"><span class="ico"><i data-lucide="trash-2"></i></span><span>回收站</span></a>
          </div>
          <div class="admin-nav-group">
            <div class="admin-nav-label">运营</div>
            <a class="admin-nav-item" href="#/admin/comments" data-nav="comments"><span class="ico"><i data-lucide="message-square"></i></span><span>评论审核</span></a>
            <a class="admin-nav-item" href="#/admin/traffic" data-nav="traffic"><span class="ico"><i data-lucide="bar-chart-2"></i></span><span>流量中心</span></a>
            <a class="admin-nav-item" href="#/admin/tags" data-nav="tags"><span class="ico"><i data-lucide="tags"></i></span><span>标签管理</span></a>
            <a class="admin-nav-item" href="#/admin/scheduled" data-nav="scheduled"><span class="ico"><i data-lucide="calendar-clock"></i></span><span>定时发布</span></a>
            <a class="admin-nav-item" href="#/admin/insights" data-nav="insights"><span class="ico"><i data-lucide="scan-search"></i></span><span>SEO 体检</span></a>
            <a class="admin-nav-item" href="#/admin/enrich" data-nav="enrich"><span class="ico"><i data-lucide="wand-sparkles"></i></span><span>AI 补全</span></a>
            <a class="admin-nav-item" href="#/admin/topics" data-nav="topics"><span class="ico"><i data-lucide="lightbulb"></i></span><span>AI 选题工坊</span></a>
            <a class="admin-nav-item" href="#/admin/shortlinks" data-nav="shortlinks"><span class="ico"><i data-lucide="link-2"></i></span><span>短链追踪</span></a>
            <a class="admin-nav-item" href="#/admin/crawl" data-nav="crawl"><span class="ico"><i data-lucide="radar"></i></span><span>巡检与推送</span></a>
            <a class="admin-nav-item" href="#/admin/notifications" data-nav="notifications"><span class="ico"><i data-lucide="bell"></i></span><span>通知中心</span></a>
            <a class="admin-nav-item" href="#/admin/preflight" data-nav="preflight"><span class="ico"><i data-lucide="shield-check"></i></span><span>发布预检</span></a>
          </div>
          <div class="admin-nav-group">
            <div class="admin-nav-label">系统</div>
            <a class="admin-nav-item" href="#/admin/audit" data-nav="audit"><span class="ico"><i data-lucide="shield"></i></span><span>审计日志</span></a>
            <a class="admin-nav-item" href="#/admin/system" data-nav="system"><span class="ico"><i data-lucide="activity"></i></span><span>系统状态</span></a>
            <a class="admin-nav-item" href="#/admin/ops" data-nav="ops"><span class="ico"><i data-lucide="gauge"></i></span><span>运维面板</span></a>
            <a class="admin-nav-item" href="#/admin/2fa" data-nav="2fa"><span class="ico"><i data-lucide="key-round"></i></span><span>两步验证</span></a>
            <a class="admin-nav-item" href="#/admin/snapshots" data-nav="snapshots"><span class="ico"><i data-lucide="history"></i></span><span>站点时光机</span></a>
            <a class="admin-nav-item" href="#/admin/health" data-nav="health"><span class="ico"><i data-lucide="heart-pulse"></i></span><span>内容健康分</span></a>
            <a class="admin-nav-item" href="#/admin/viewer" data-nav="viewer"><span class="ico"><i data-lucide="eye"></i></span><span>访客口令</span></a>
            <a class="admin-nav-item" href="#/admin/settings" data-nav="settings"><span class="ico"><i data-lucide="settings"></i></span><span>设置</span></a>
          </div>
        </nav>
        <div class="admin-side-foot">
          <button type="button" class="admin-user" id="adminUserBtn" aria-haspopup="true" aria-expanded="false">
            <span class="admin-ava">${uname.slice(0, 1).toUpperCase()}</span>
            <div class="admin-user-txt">
              <div class="admin-un">${uname}</div>
              <div class="admin-role">管理员</div>
            </div>
            <span class="caret">▾</span>
          </button>
          <div class="admin-user-menu" id="adminUserMenu" role="menu">
            <button type="button" class="admin-menu-item" id="btnChangePw"><i data-lucide="key-round"></i> 修改密码</button>
            <button type="button" class="admin-menu-item danger" id="btnLogout"><i data-lucide="log-out"></i> 登出</button>
          </div>
        </div>
      </aside>
      <div class="admin-content">
        <header class="admin-topbar">
          <span class="admin-top-title" id="admin-top-title">概览</span>
          <button type="button" class="admin-cmd-trigger" id="adminCmdBtn"><i data-lucide="search"></i><span>搜索文章、标签或执行操作…</span><kbd>Ctrl K</kbd></button>
          <div class="admin-bell-wrap">
            <button type="button" class="admin-bell" id="adminBell" title="站内通知" aria-label="站内通知"><i data-lucide="bell"></i><span class="admin-bell-badge" id="adminBellBadge" style="display:none"></span></button>
            <div class="admin-bell-panel" id="adminBellPanel" hidden></div>
          </div>
          <a class="admin-home-btn" href="#/" title="返回网站首页"><i data-lucide="home"></i> 返回首页</a>
        </header>
        <div class="admin-main" id="admin-main"></div>
      </div>
    </div>`;
  bindAdminUserMenu();
  bindAdminShellExtras();
  if (typeof window.bindAdminBell === "function") window.bindAdminBell();
}

// 侧栏折叠 + 全局命令面板入口
function bindAdminShellExtras() {
  const btn = document.getElementById("adminCollapseBtn");
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.onclick = () => {
      const collapsed = document.body.classList.toggle("admin-collapsed");
      try { localStorage.setItem("admin-collapsed", collapsed ? "1" : "0"); } catch {}
      btn.title = collapsed ? "展开侧栏" : "收起侧栏";
    };
  }
  const cmdBtn = document.getElementById("adminCmdBtn");
  if (cmdBtn) cmdBtn.onclick = openCommandPalette;
  if (!window.__adminCmdBound) {
    window.__adminCmdBound = true;
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key || "").toLowerCase() === "k" && document.body.classList.contains("admin-mode")) {
        e.preventDefault();
        openCommandPalette();
      }
    });
  }
}

// 命令面板：搜索文章/标签 + 快速跳转；数据按需加载并缓存于本次会话
let CMD_CACHE = null;
async function openCommandPalette() {
  if (document.querySelector(".cmd-overlay")) return;
  const ov = el(`<div class="cmd-overlay"><div class="cmd-panel">
    <div class="cmd-input-wrap"><i data-lucide="search"></i><input id="cmdInput" type="text" placeholder="搜索文章、标签或输入操作…" autocomplete="off" /><kbd>ESC</kbd></div>
    <div class="cmd-results" id="cmdResults"><div class="cmd-hint">正在索引…</div></div>
  </div></div>`);
  document.body.appendChild(ov);
  try { window.lucide && window.lucide.createIcons({ root: ov }); } catch {}
  const input = ov.querySelector("#cmdInput");
  const results = ov.querySelector("#cmdResults");
  let active = 0, items = [];

  const actions = [
    { kind: "action", label: "新建文章", hint: "写文章", run: () => { location.hash = "#/admin/new"; } },
    { kind: "action", label: "SEO 体检", hint: "全站扫描", run: () => { location.hash = "#/admin/insights"; } },
    { kind: "action", label: "AI 补全元数据", hint: "批量生成摘要与标签", run: () => { location.hash = "#/admin/enrich"; } },
    { kind: "action", label: "发布前预检", hint: "死链/敏感词检查", run: () => { location.hash = "#/admin/preflight"; } },
    { kind: "action", label: "运维面板", hint: "缓存与向量", run: () => { location.hash = "#/admin/ops"; } },
    { kind: "action", label: "定时发布", hint: "内容日历", run: () => { location.hash = "#/admin/scheduled"; } },
    { kind: "action", label: "流量中心", hint: "数据分析", run: () => { location.hash = "#/admin/traffic"; } },
    { kind: "action", label: "设置", hint: "站点配置", run: () => { location.hash = "#/admin/settings"; } },
  ];

  if (!CMD_CACHE) {
    CMD_CACHE = { posts: [], tags: [] };
    try {
      const r = await api("/posts?summary=1");
      if (r.ok) {
        const d = await r.json();
        CMD_CACHE.posts = Array.isArray(d) ? d : (d.posts || []);
      }
    } catch {}
    try {
      const r = await api("/tags");
      if (r.ok) {
        const d = await r.json();
        CMD_CACHE.tags = Array.isArray(d) ? d : (d.tags || []);
      }
    } catch {}
  }

  const paint = () => {
    const q = (input.value || "").trim().toLowerCase();
    items = [];
    if (!q) {
      items.push(...actions.slice(0, 5));
    } else {
      for (const a of actions) if ((a.label + a.hint).toLowerCase().includes(q)) items.push(a);
      for (const p of CMD_CACHE.posts) {
        if ((String(p.title || "") + String(p.slug || "")).toLowerCase().includes(q)) {
          items.push({ kind: "post", label: String(p.title || p.slug), hint: "编辑文章", post: p,
            run: () => { location.hash = "#/admin/edit/" + encodeURIComponent(p.slug); } });
        }
      }
      for (const t of CMD_CACHE.tags) {
        const name = typeof t === "string" ? t : String(t.name || t.tag || "");
        if (name && name.toLowerCase().includes(q)) {
          items.push({ kind: "tag", label: name, hint: "查看标签文章",
            run: () => { location.hash = "#/tag/" + encodeURIComponent(name); } });
        }
      }
    }
    items = items.slice(0, 12);
    active = Math.min(active, Math.max(0, items.length - 1));
    if (!items.length) {
      results.innerHTML = `<div class="cmd-hint">没有匹配结果</div>`;
      return;
    }
    results.innerHTML = items.map((it, i) => `
      <button type="button" class="cmd-item ${i === active ? "active" : ""}" data-i="${i}">
        <span class="cmd-kind">${it.kind === "post" ? "文章" : it.kind === "tag" ? "标签" : "操作"}</span>
        <span class="cmd-label">${escHtml(it.label)}</span>
        <span class="cmd-hint">${escHtml(it.hint || "")}</span>
      </button>`).join("");
    results.querySelectorAll(".cmd-item").forEach((b) => {
      b.onclick = () => choose(Number(b.dataset.i));
      b.onmouseenter = () => { active = Number(b.dataset.i); paintActive(); };
    });
  };
  const paintActive = () => results.querySelectorAll(".cmd-item").forEach((b, i) => b.classList.toggle("active", i === active));
  const choose = (i) => {
    const it = items[i];
    if (!it) return;
    ov.remove();
    document.removeEventListener("keydown", onKey, true);
    it.run();
  };
  const onKey = (e) => {
    if (e.key === "Escape") { ov.remove(); document.removeEventListener("keydown", onKey, true); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(items.length - 1, active + 1); paintActive(); }
    if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); paintActive(); }
    if (e.key === "Enter") { e.preventDefault(); choose(active); }
  };
  document.addEventListener("keydown", onKey, true);
  ov.addEventListener("click", (e) => { if (e.target === ov) ov.remove(); });
  input.addEventListener("input", () => { active = 0; paint(); });
  paint();
  input.focus();
}

// 绑定侧边栏左下角「管理员」按钮：下拉展示「修改密码 / 登出」，点击外部自动收起
function bindAdminUserMenu() {
  const btn = document.getElementById("adminUserBtn");
  const menu = document.getElementById("adminUserMenu");
  if (!btn || !menu) return;
  if (btn.dataset.bound) return; // 仅绑定一次
  btn.dataset.bound = "1";

  const toggle = (open) => {
    const isOpen = open ?? !menu.classList.contains("open");
    menu.classList.toggle("open", isOpen);
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggle();
  });
  document.addEventListener("click", (e) => {
    if (!menu.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
      toggle(false);
    }
  });

  const btnLogout = document.getElementById("btnLogout");
  if (btnLogout)
    btnLogout.onclick = async () => {
      toggle(false);
      await api("/auth/logout", { method: "POST" });
      CURRENT_USER = null;
      renderNav();
      location.hash = "#/";
    };

  const btnChangePw = document.getElementById("btnChangePw");
  if (btnChangePw) btnChangePw.onclick = () => {
    toggle(false);
    openChangePwModal();
  };

  // 手机端：顶部品牌区「AI Agent 管理后台」点击展开下拉（修改密码 / 登出）
  const brandBtn = document.getElementById("adminBrand");
  const brandMenu = document.getElementById("adminBrandMenu");
  if (brandBtn && brandMenu && !brandBtn.dataset.bound) {
    brandBtn.dataset.bound = "1";
    const toggleBrand = (open) => {
      const isOpen = open ?? !brandMenu.classList.contains("open");
      brandMenu.classList.toggle("open", isOpen);
      brandBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    };
    brandBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleBrand();
    });
    document.addEventListener("click", (e) => {
      if (!brandMenu.contains(e.target) && !brandBtn.contains(e.target)) toggleBrand(false);
    });
    const bLogout2 = document.getElementById("btnLogout2");
    if (bLogout2) bLogout2.onclick = async () => {
      toggleBrand(false);
      await api("/auth/logout", { method: "POST" });
      CURRENT_USER = null;
      renderNav();
      location.hash = "#/";
    };
    const bCpw2 = document.getElementById("btnChangePw2");
    if (bCpw2) bCpw2.onclick = () => {
      toggleBrand(false);
      openChangePwModal();
    };
  }
}

// 修改密码弹窗
function openChangePwModal() {
  const ov = document.createElement("div");
  ov.className = "modal-overlay";
  ov.innerHTML = `
    <div class="modal sm">
      <div class="modal-head">修改密码</div>
      <label>当前密码</label>
      <input type="password" id="cpw-current" autocomplete="current-password" />
      <label>新密码（至少 6 位）</label>
      <input type="password" id="cpw-new" autocomplete="new-password" />
      <label>确认新密码</label>
      <input type="password" id="cpw-confirm" autocomplete="new-password" />
      <div class="modal-err" id="cpw-err"></div>
      <div class="modal-actions">
        <button class="btn" id="cpw-cancel">取消</button>
        <button class="btn btn-primary" id="cpw-submit">保存</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.addEventListener("click", (e) => {
    if (e.target === ov) close();
  });
  ov.querySelector("#cpw-cancel").onclick = close;
  ov.querySelector("#cpw-submit").onclick = async () => {
    const cur = ov.querySelector("#cpw-current").value || "";
    const npw = ov.querySelector("#cpw-new").value || "";
    const conf = ov.querySelector("#cpw-confirm").value || "";
    const errEl = ov.querySelector("#cpw-err");
    errEl.textContent = "";
    if (npw.length < 6) {
      errEl.textContent = "新密码至少 6 位";
      return;
    }
    if (npw !== conf) {
      errEl.textContent = "两次输入的新密码不一致";
      return;
    }
    const submitBtn = ov.querySelector("#cpw-submit");
    submitBtn.disabled = true;
    submitBtn.textContent = "保存中…";
    try {
      const res = await api("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: cur, new_password: npw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "修改失败";
        submitBtn.disabled = false;
        submitBtn.textContent = "保存";
        return;
      }
      toast("密码已修改");
      close();
    } catch (e) {
      errEl.textContent = "网络错误，请重试";
      submitBtn.disabled = false;
      submitBtn.textContent = "保存";
    }
  };
}

// 根据当前 hash 高亮侧边栏对应项，并更新顶部面包屑
function setAdminActive() {
  const hash = location.hash || "#/admin";
  const map = [
    [/^#\/admin\/(edit|new)/, "posts"],
    [/^#\/admin\/merge/, "posts"],
    [/^#\/admin\/posts/, "posts"],
    [/^#\/admin\/drill/, "posts"],
    [/^#\/admin\/comments/, "comments"],
    [/^#\/admin\/trash/, "trash"],
    [/^#\/admin\/(traffic|analytics|search)/, "traffic"],
    [/^#\/admin\/tags/, "tags"],
    [/^#\/admin\/scheduled/, "scheduled"],
    [/^#\/admin\/system/, "system"],
    [/^#\/admin\/audit/, "audit"],
    [/^#\/admin\/media/, "media"],
    [/^#\/admin\/collections/, "collections"],
    [/^#\/admin\/import/, "import"],
    [/^#\/admin\/topics/, "topics"],
    [/^#\/admin\/shortlinks/, "shortlinks"],
    [/^#\/admin\/crawl/, "crawl"],
    [/^#\/admin\/notifications/, "notifications"],
    [/^#\/admin\/snapshots/, "snapshots"],
    [/^#\/admin\/health/, "health"],
    [/^#\/admin\/viewer/, "viewer"],
    [/^#\/admin\/insights/, "insights"],
    [/^#\/admin\/enrich/, "enrich"],
    [/^#\/admin\/preflight/, "preflight"],
    [/^#\/admin\/ops/, "ops"],
    [/^#\/admin\/2fa/, "2fa"],
    [/^#\/admin\/settings/, "settings"],
    [/^#\/admin(\/)?$/, "overview"],
  ];
  let active = "overview";
  for (const [re, name] of map) {
    if (re.test(hash)) {
      active = name;
      break;
    }
  }
  document.querySelectorAll(".admin-nav-item").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("data-nav") === active);
  });
  const titleEl = document.getElementById("admin-top-title");
  if (titleEl) {
    let crumb = "概览";
    if (/^#\/admin\/edit\//.test(hash)) crumb = "编辑文章";
    else if (/^#\/admin\/new/.test(hash)) crumb = "新建文章";
    else if (/^#\/admin\/posts/.test(hash)) crumb = "文章";
    else if (/^#\/admin\/drill/.test(hash)) crumb = "文章列表";
    else if (/^#\/admin\/comments/.test(hash)) crumb = "评论审核";
    else if (/^#\/admin\/trash/.test(hash)) crumb = "回收站";
    else if (/^#\/admin\/(traffic|analytics|search)/.test(hash)) crumb = "流量中心";
    else if (/^#\/admin\/tags/.test(hash)) crumb = "标签管理";
    else if (/^#\/admin\/scheduled/.test(hash)) crumb = "定时发布";
    else if (/^#\/admin\/system/.test(hash)) crumb = "系统状态";
    else if (/^#\/admin\/audit/.test(hash)) crumb = "审计日志";
    else if (/^#\/admin\/media/.test(hash)) crumb = "媒体库";
    else if (/^#\/admin\/collections/.test(hash)) crumb = "合集编排";
    else if (/^#\/admin\/import/.test(hash)) crumb = "Markdown 导入";
    else if (/^#\/admin\/topics/.test(hash)) crumb = "AI 选题工坊";
    else if (/^#\/admin\/shortlinks/.test(hash)) crumb = "短链追踪";
    else if (/^#\/admin\/crawl/.test(hash)) crumb = "巡检与推送";
    else if (/^#\/admin\/notifications/.test(hash)) crumb = "通知中心";
    else if (/^#\/admin\/snapshots/.test(hash)) crumb = "站点时光机";
    else if (/^#\/admin\/health/.test(hash)) crumb = "内容健康分";
    else if (/^#\/admin\/viewer/.test(hash)) crumb = "访客口令";
    else if (/^#\/admin\/settings/.test(hash)) crumb = "设置";
    titleEl.textContent = crumb;
  }
}

// 设置后台顶栏标题
function setTitle(t) {
  const elx = document.getElementById("admin-top-title");
  if (elx) elx.textContent = t;
}

// 后台导航过渡：用 CSS 淡入而非 View Transitions。
// 各后台页的内容是异步加载的，VT 在回调返回时就把「骨架屏」拍成新快照，
// 异步内容到达前会一直冻结在旧画面，表现为点了菜单进不去；嵌套 VT 更会直接冲突。
function renderAdmin() {
  renderAdminInner();
  try {
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const main = document.getElementById("admin-main");
    if (main && !reduce) {
      main.classList.remove("admin-fade");
      void main.offsetWidth; // 强制重排，保证连续导航时动画重新触发
      main.classList.add("admin-fade");
    }
  } catch {}
}

function renderAdminInner() {
  if (!CURRENT_USER || CURRENT_USER.role !== "admin") {
    document.body.classList.remove("admin-mode");
    renderLogin();
    return;
  }
  document.body.classList.add("admin-mode");
  buildAdminShell();
  setAdminActive();
  const hash = location.hash;
  if (hash.startsWith("#/admin/edit/")) {
    renderEditor(decodeURIComponent(hash.slice("#/admin/edit/".length)));
    return;
  }
  if (hash.startsWith("#/admin/new")) {
    renderEditor(null);
    return;
  }
  if (hash.startsWith("#/admin/settings")) {
    renderSettings();
    return;
  }
  if (hash.startsWith("#/admin/media")) {
    renderMediaPage();
    return;
  }
  if (hash.startsWith("#/admin/collections")) {
    renderCollections();
    return;
  }
  if (hash.startsWith("#/admin/import")) {
    renderImport();
    return;
  }
  if (hash.startsWith("#/admin/topics")) {
    renderTopics();
    return;
  }
  if (hash.startsWith("#/admin/shortlinks")) {
    renderShortlinks();
    return;
  }
  if (hash.startsWith("#/admin/crawl")) {
    renderCrawlCenter();
    return;
  }
  if (hash.startsWith("#/admin/notifications")) {
    renderNotifications();
    return;
  }
  if (hash.startsWith("#/admin/snapshots")) {
    renderSnapshots();
    return;
  }
  if (hash.startsWith("#/admin/health")) {
    renderHealth();
    return;
  }
  if (hash.startsWith("#/admin/viewer")) {
    renderViewer();
    return;
  }
  if (hash.startsWith("#/admin/merge")) {
    renderMerge();
    return;
  }
  if (hash.startsWith("#/admin/posts")) {
    renderPostsTable();
    return;
  }
  if (hash.startsWith("#/admin/comments")) {
    renderCommentsModeration();
    return;
  }
  if (hash.startsWith("#/admin/trash")) {
    renderTrash();
    return;
  }
  if (hash.startsWith("#/admin/traffic")) {
    const tab = hash.slice("#/admin/traffic".length).replace(/^\//, "").split(/[?#]/)[0];
    renderTrafficCenter(tab || "trend");
    return;
  }
  // 旧书签 / 外链兼容：静默改写地址后直接渲染，避免二次跳转留下一瞬空白
  if (hash.startsWith("#/admin/analytics")) {
    try { history.replaceState(null, "", "#/admin/traffic"); } catch {}
    renderTrafficCenter("trend");
    return;
  }
  if (hash.startsWith("#/admin/audit")) {
    renderAudit();
    return;
  }
  if (hash.startsWith("#/admin/search")) {
    try { history.replaceState(null, "", "#/admin/traffic/search"); } catch {}
    renderTrafficCenter("search");
    return;
  }
  if (hash.startsWith("#/admin/tags")) {
    renderTagManager();
    return;
  }
  if (hash.startsWith("#/admin/scheduled")) {
    renderScheduled();
    return;
  }
  if (hash.startsWith("#/admin/system")) {
    renderSystemStatus();
    return;
  }
  if (hash.startsWith("#/admin/insights")) {
    renderInsights();
    return;
  }
  if (hash.startsWith("#/admin/enrich")) {
    renderEnrich();
    return;
  }
  if (hash.startsWith("#/admin/preflight")) {
    renderPreflight();
    return;
  }
  if (hash.startsWith("#/admin/ops")) {
    renderOps();
    return;
  }
  if (hash.startsWith("#/admin/2fa")) {
    render2FA();
    return;
  }
  if (hash.startsWith("#/admin/drill/")) {
    openDrill(decodeURIComponent(hash.slice("#/admin/drill/".length)) || "all");
    return;
  }
  renderDashboard();
}

function renderLogin() {
  const app = document.getElementById("app");
  app.innerHTML = `
    <div class="login-card form">
      <h2>管理员登录</h2>
      <p class="muted">使用账号密码进入后台管理</p>
      <label>账号</label>
      <input type="text" id="uname" placeholder="admin" autocomplete="username" />
      <label>密码</label>
      <input type="password" id="pw" placeholder="密码" autocomplete="current-password" />
      <button class="btn btn-primary" id="pwLogin" style="margin-top:14px;width:100%">登录</button>
      <div class="divider">— 或 —</div>
      <a class="btn" href="/api/auth/login">使用 GitHub 登录</a>
    </div>`;
  const doLogin = async () => {
    const uname = (document.getElementById("uname").value || "").trim();
    const pw = (document.getElementById("pw").value || "").trim();
    if (!uname || !pw) {
      toast("请输入账号和密码");
      return;
    }
    const btn = document.getElementById("pwLogin");
    btn.disabled = true;
    btn.textContent = "登录中…";
    try {
      const res = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: uname, password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || "登录失败");
        return;
      }
      if (data.need2fa) {
        const step = el(`<div class="login-card form">
          <h2>两步验证</h2>
          <p class="muted">密码正确，请输入验证器动态码或备用码</p>
          <label>动态码 / 备用码</label>
          <input type="text" id="twoFaLoginCode" placeholder="6 位动态码或备用码" autocomplete="one-time-code" />
          <button class="btn btn-primary" id="twoFaLoginBtn" style="margin-top:14px;width:100%">验证并进入</button>
          <button class="btn" id="twoFaBack" style="margin-top:8px;width:100%">返回</button>
        </div>`);
        app.innerHTML = "";
        app.appendChild(step);
        const submit2fa = async () => {
          const code = (document.getElementById("twoFaLoginCode").value || "").trim();
          if (!code) { toast("请输入验证码"); return; }
          const b = document.getElementById("twoFaLoginBtn");
          b.disabled = true; b.textContent = "验证中…";
          try {
            const rr = await api("/auth/login/2fa", { method: "POST", body: JSON.stringify({ challenge: data.challenge, code }) });
            const jj = await rr.json().catch(() => ({}));
            if (!rr.ok) { toast(jj.error || "验证失败"); return; }
            CURRENT_USER = jj.user;
            renderNav();
            renderAdmin();
          } catch { toast("验证请求失败"); }
          finally { if (b.isConnected) { b.disabled = false; b.textContent = "验证并进入"; } }
        };
        step.querySelector("#twoFaLoginBtn").onclick = submit2fa;
        step.querySelector("#twoFaBack").onclick = renderLogin;
        step.querySelector("#twoFaLoginCode").addEventListener("keydown", (e) => { if (e.key === "Enter") submit2fa(); });
        step.querySelector("#twoFaLoginCode").focus();
        return;
      }
      CURRENT_USER = data.user;
      renderNav();
      renderAdmin();
    } catch (e) {
      toast("登录请求失败：请检查网络，或改用备用域名 ai-agent-blog.hujinhuan.workers.dev 再试");
    } finally {
      btn.disabled = false;
      btn.textContent = "登录";
    }
  };
  document.getElementById("pwLogin").onclick = doLogin;
  app.querySelectorAll("#uname, #pw").forEach((inp) =>
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doLogin();
    })
  );
}

// 统一加载骨架与空状态（后台质感：不用裸「加载中」打断视觉）
