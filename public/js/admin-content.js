// 管理后台内容域：概览、文章列表、媒体库、下钻、编辑器与草稿自动保存
function adminSkeleton(rows = 4) {
  return `<div class="skeleton-wrap"><div class="sk sk-title"></div>
    <div class="sk-grid">${Array.from({ length: 4 }, () => '<div class="sk sk-card"></div>').join("")}</div>
    ${Array.from({ length: rows }, () => '<div class="sk sk-row"></div>').join("")}</div>`;
}
function adminEmpty(icon, title, desc, actionHtml = "") {
  return `<div class="empty-state"><div class="empty-ico"><i data-lucide="${escHtml(icon || "file-text")}"></i></div>
    <div class="empty-title">${escHtml(title || "暂无数据")}</div>
    <div class="empty-desc">${escHtml(desc || "")}</div>${actionHtml}</div>`;
}

// 纯 SVG 迷你趋势（无第三方图表库；数值全为整数，避免 NaN 路径）
function sparkline(values, w = 88, h = 26) {
  const a = (Array.isArray(values) ? values : []).map((n) => Number(n) || 0);
  if (!a.length) return "";
  const max = Math.max(1, ...a), min = Math.min(...a);
  const span = Math.max(1, max - min);
  const pts = a.map((v, i) => {
    const x = a.length === 1 ? w / 2 : (i / (a.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((v - min) / span) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

async function renderDashboard() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const res = await api("/posts?summary=1");
  const posts = await res.json();
  DASH_POSTS = Array.isArray(posts) ? posts : [];
  const wrap = el(`<div class="dash"></div>`);
  const head = el(`<div class="dash-head"></div>`);
  head.innerHTML = `<div>
      <h1 class="dash-title">概览</h1>
      <p class="dash-sub">站点内容总览与最近动态</p>
    </div>
    <a class="btn btn-primary" href="#/admin/new">＋ 新建文章</a>`;
  wrap.appendChild(head);
  // 数据看板
  let stats = null;
  try {
    const sr = await api("/stats");
    if (sr.ok) stats = await sr.json();
  } catch {}
  if (stats) {
    const maxc = Math.max(1, ...stats.recent7.map((d) => d.count));
    const bars = stats.recent7
      .map((d) => `<div class="bar" title="${d.date}: ${d.count} 篇" style="height:${Math.round((d.count / maxc) * 60) + 4}px"><span>${d.count}</span></div>`)
      .join("");
    const counts = stats.recent7.map((d) => Number(d.count) || 0);
    const sum7 = counts.reduce((s, n) => s + n, 0);
    const panel = el(`<div class="stats-panel"></div>`);
    panel.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card clickable" data-drill="all"><div class="kpi-top"><span class="kpi-label">文章总数</span><span class="kpi-ico"><i data-lucide="file-text"></i></span></div><div class="kpi-num">${stats.total}</div><div class="kpi-foot"><span>近 7 天 ${sum7} 篇</span>${sparkline(counts)}</div></div>
        <div class="kpi-card clickable" data-drill="public"><div class="kpi-top"><span class="kpi-label">公开文章</span><span class="kpi-ico"><i data-lucide="globe"></i></span></div><div class="kpi-num">${stats.public}</div><div class="kpi-foot"><span>占总数 ${stats.total ? Math.round((stats.public / stats.total) * 100) : 0}%</span>${sparkline(counts)}</div></div>
        <div class="kpi-card clickable" data-drill="comments"><div class="kpi-top"><span class="kpi-label">评论互动</span><span class="kpi-ico"><i data-lucide="message-square"></i></span></div><div class="kpi-num">${stats.comments}</div><div class="kpi-foot"><span>有评论的文章</span>${sparkline(counts)}</div></div>
        <div class="kpi-card"><div class="kpi-top"><span class="kpi-label">今日访问</span><span class="kpi-ico"><i data-lucide="eye"></i></span></div><div class="kpi-num">${stats.todayViews || 0}</div><div class="kpi-foot"><span>累计 ${stats.totalViews || 0}</span>${sparkline(counts)}</div></div>
      </div>
      <div class="stat-mini-row">
        <div class="stat-mini clickable" data-drill="private">私密 <b>${stats.private}</b></div>
        <div class="stat-mini clickable" data-drill="tags">已打标签 <b>${stats.tags}</b></div>
        <div class="stat-mini clickable" data-drill="ai">AI 调用 <b>${stats.aiUsage}</b></div>
        <div class="stat-mini"><a href="#/admin/insights">SEO 体检 <b>去扫描 →</b></a></div>
      </div>
      <div class="stat-chart"><div class="stat-chart-title">近 7 天发布</div><div class="bars">${bars}</div></div>`;
    wrap.appendChild(panel);
    try { window.lucide && window.lucide.createIcons({ root: wrap }); } catch {}
    // 统计卡片点击下钻到文章标题列表（走正式路由，保证返回/导航按钮可用）
    panel.querySelectorAll("[data-drill].clickable").forEach((card) => {
      card.onclick = () => {
        location.hash = "#/admin/drill/" + card.getAttribute("data-drill");
      };
    });
  }
  // 最近文章
  const recent = DASH_POSTS.slice()
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))
    .slice(0, 5);
  const sec = el(`<div class="dash-section"></div>`);
  sec.innerHTML = `<div class="dash-section-head"><h2>最近文章</h2><a class="link-more" href="#/admin/posts">查看全部 →</a></div>`;
  if (!recent.length) {
    sec.appendChild(el(`<div class="empty">还没有文章，点右上角「＋ 新建文章」开始吧。</div>`));
  } else {
    const list = el(`<div class="mini-list"></div>`);
    for (const p of recent) {
      const row = el(`<a class="mini-item" href="#/admin/edit/${encodeURIComponent(p.slug)}"></a>`);
      const tg = parseTags(p.tags);
      row.innerHTML = `<div class="mini-main">
          <div class="mini-title">${escHtml(p.title)}</div>
          <div class="mini-sub">${p.visibility === "private" ? "私密" : "公开"}${tg.length ? " · " + tg.slice(0, 3).join("、") : ""} · ${fmtDate(p.updated_at)}</div>
        </div>
        <span class="mini-go"><i data-lucide="pencil"></i></span>`;
      list.appendChild(row);
    }
    sec.appendChild(list);
  }
  wrap.appendChild(sec);

  app.innerHTML = "";
  app.appendChild(wrap);
}

// 文章管理：列表 + 勾选批量 AI + 重建索引
async function renderPostsTable() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const res = await api("/posts?summary=1");
  const posts = await res.json();
  DASH_POSTS = Array.isArray(posts) ? posts : [];
  const wrap = el(`<div class="dash"></div>`);

  const head = el(`<div class="dash-head"></div>`);
  head.innerHTML = `<div>
      <h1 class="dash-title">文章管理</h1>
      <p class="dash-sub">共 ${posts.length} 篇 · 勾选后可批量 AI 处理</p>
    </div>
    <a class="btn btn-primary" href="#/admin/new">＋ 新建文章</a>`;
  wrap.appendChild(head);

  const tbar = el(`<div class="posts-toolbar"></div>`);
  tbar.innerHTML = `
    <button class="btn" id="reindex"><i data-lucide="brain"></i> 重建搜索索引</button>
    <button class="btn" id="merge-similar"><i data-lucide="tags"></i> 合并同类文章</button>
    <button class="btn" id="batch-notes" disabled><i data-lucide="bot"></i> 批量 AI 备注</button>
    <button class="btn" id="batch-tags" disabled><i data-lucide="tags"></i> 批量 AI 分类</button>
    <button class="btn" id="batch-summary" disabled><i data-lucide="sparkles"></i> 批量 AI 速读</button>
    <div class="bulk-bar" id="bulkBar" style="display:none">
      <span class="bulk-info">已选 <b id="bulkCount">0</b> 篇：</span>
      <button class="btn btn-sm" data-act="publish">发布</button>
      <button class="btn btn-sm" data-act="draft">转草稿</button>
      <button class="btn btn-sm" data-act="private">转私密</button>
      <button class="btn btn-sm btn-warn" data-act="delete">进回收站</button>
      <button class="btn btn-sm btn-danger" data-act="purge">彻底删除</button>
    </div>`;
  wrap.appendChild(tbar);

  if (!posts.length) {
    wrap.appendChild(el(`<div class="empty">还没有文章。<a href="#/admin/new">新建一篇</a>。</div>`));
    app.innerHTML = "";
    app.appendChild(wrap);
    return;
  }

  const table = el(`<table class="admin-table"></table>`);
  table.innerHTML = `<thead><tr><th style="width:36px"><input type="checkbox" id="sel-all" /></th><th>标题</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead>`;
  const tbody = el(`<tbody></tbody>`);
  for (const p of posts) {
    const tr = el(`<tr></tr>`);
    tr.innerHTML = `
      <td><input type="checkbox" class="row-sel" data-id="${p.id}" /></td>
      <td class="cell-title">${escHtml(p.title)}</td>
      <td><span class="badge ${p.visibility === "private" ? "badge-lock" : "badge-public"}">${p.visibility === "private" ? "私密" : "公开"}</span></td>
      <td>${fmtDate(p.updated_at)}</td>
      <td class="cell-ops">
        <a class="btn btn-sm" href="#/post/${encodeURIComponent(p.slug)}">查看</a>
        <a class="btn btn-sm" href="#/admin/edit/${encodeURIComponent(p.slug)}">编辑</a>
        <button class="btn btn-sm btn-danger" data-id="${p.id}">删除</button>
      </td>`;
    tr.querySelector(".btn-danger").onclick = async () => {
      if (!confirm(`确定将《${p.title}》移入回收站？可在回收站恢复。`)) return;
      const r = await api("/posts/" + p.id, { method: "DELETE" });
      if (r.ok) {
        toast("已移入回收站");
        renderPostsTable();
      } else toast("操作失败");
    };
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  app.innerHTML = "";
  app.appendChild(wrap);

  const batchBtn = document.getElementById("batch-notes");
  const batchTagsBtn = document.getElementById("batch-tags");
  const batchSummaryBtn = document.getElementById("batch-summary");
  const reindexBtn = document.getElementById("reindex");
  const mergeBtn = document.getElementById("merge-similar");
  if (mergeBtn) mergeBtn.onclick = () => { location.hash = "#/admin/merge"; };
  const selAll = document.getElementById("sel-all");
  const updateBatchBtn = () => {
    const n = app.querySelectorAll(".row-sel:checked").length;
    batchBtn.disabled = n === 0;
    batchBtn.innerHTML = n ? `<i data-lucide="bot"></i> 批量 AI 备注(${n})` : `<i data-lucide="bot"></i> 批量 AI 备注`;
    batchTagsBtn.disabled = n === 0;
    batchTagsBtn.innerHTML = n ? `<i data-lucide="tags"></i> 批量 AI 分类(${n})` : `<i data-lucide="tags"></i> 批量 AI 分类`;
    batchSummaryBtn.disabled = n === 0;
    batchSummaryBtn.innerHTML = n ? `<i data-lucide="sparkles"></i> 批量 AI 速读(${n})` : `<i data-lucide="sparkles"></i> 批量 AI 速读`;
    const bar = document.getElementById("bulkBar");
    if (bar) {
      bar.style.display = n ? "inline-flex" : "none";
      const c = document.getElementById("bulkCount");
      if (c) c.textContent = n;
    }
  };
  if (selAll)
    selAll.onchange = () => {
      app.querySelectorAll(".row-sel").forEach((cb) => (cb.checked = selAll.checked));
      updateBatchBtn();
    };
  app.querySelectorAll(".row-sel").forEach((cb) => (cb.onchange = updateBatchBtn));
  batchBtn.onclick = async () => {
    const ids = [...app.querySelectorAll(".row-sel:checked")].map((cb) => Number(cb.dataset.id));
    if (!ids.length) return;
    batchBtn.disabled = true;
    const old = batchBtn.textContent;
    batchBtn.textContent = "处理中…";
    try {
      const res = await api("/ai/batch-notes", { method: "POST", body: JSON.stringify({ ids }) });
      const r = await res.json().catch(() => ({}));
      if (res.ok) toast(`批量完成：${r.ok} 成功 / ${r.total - r.ok} 失败`);
      else toast(r.error || "批量失败");
      renderPostsTable();
    } catch (e) {
      toast("请求异常");
    } finally {
      batchBtn.disabled = false;
      batchBtn.textContent = old;
    }
  };
  batchTagsBtn.onclick = async () => {
    const ids = [...app.querySelectorAll(".row-sel:checked")].map((cb) => Number(cb.dataset.id));
    if (!ids.length) return;
    batchTagsBtn.disabled = true;
    const old = batchTagsBtn.textContent;
    batchTagsBtn.textContent = "分类中…";
    try {
      const res = await api("/ai/batch-tags", { method: "POST", body: JSON.stringify({ ids }) });
      const r = await res.json().catch(() => ({}));
      if (res.ok) toast(`批量分类完成：${r.ok} 成功 / ${r.total - r.ok} 失败`);
      else toast(r.error || "批量分类失败");
      renderPostsTable();
    } catch (e) {
      toast("请求异常");
    } finally {
      batchTagsBtn.disabled = false;
      batchTagsBtn.textContent = old;
    }
  };
  batchSummaryBtn.onclick = async () => {
    const ids = [...app.querySelectorAll(".row-sel:checked")].map((cb) => Number(cb.dataset.id));
    if (!ids.length) return;
    batchSummaryBtn.disabled = true;
    const old = batchSummaryBtn.innerHTML;
    let done = 0, failed = 0;
    try {
      for (let i = 0; i < ids.length; i += 10) {
        batchSummaryBtn.textContent = `生成中 ${Math.min(i + 10, ids.length)}/${ids.length}…`;
        const res = await api("/ai/summary/batch", { method: "POST", body: JSON.stringify({ ids: ids.slice(i, i + 10), force: true }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) { failed += ids.slice(i, i + 10).length; continue; }
        done += r.ok || 0;
        failed += (r.results || []).filter((x) => !x.ok).length;
      }
      toast(`AI 速读完成：${done} 成功${failed ? ` / ${failed} 失败` : ""}`);
      renderPostsTable();
    } catch {
      toast("请求异常");
    } finally {
      batchSummaryBtn.disabled = false;
      batchSummaryBtn.innerHTML = old;
      updateBatchBtn();
    }
  };
  const bulkBar = document.getElementById("bulkBar");
  if (bulkBar)
    bulkBar.onclick = async (e) => {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      const ids = [...app.querySelectorAll(".row-sel:checked")].map((cb) => Number(cb.dataset.id));
      if (!ids.length) return;
      const labels = { publish: "发布", draft: "转草稿", private: "转私密", delete: "移入回收站", purge: "彻底删除" };
      if (!confirm(`确定对选中的 ${ids.length} 篇文章执行「${labels[act]}」？` + (act === "purge" ? "（彻底删除不可恢复）" : ""))) return;
      btn.disabled = true;
      const old = btn.textContent;
      try {
        // 每批 10 篇：按钮实时显示进度，同时避免单请求过长
        const BATCH = 10;
        let okCount = 0, failCount = 0;
        for (let i = 0; i < ids.length; i += BATCH) {
          const slice = ids.slice(i, i + BATCH);
          btn.textContent = `处理中 ${Math.min(i + BATCH, ids.length)}/${ids.length}`;
          const res = await api("/posts/bulk", { method: "POST", body: JSON.stringify({ ids: slice, action: act }) });
          const r = await res.json().catch(() => ({}));
          if (!res.ok) { failCount += slice.length; continue; }
          okCount += Number(r.count) || 0;
          failCount += Array.isArray(r.failed) ? r.failed.length : Math.max(0, slice.length - (Number(r.count) || 0));
        }
        toast(`已${labels[act]} ${okCount} 篇${failCount ? `，${failCount} 项失败` : ""}`);
        renderPostsTable();
      } catch {
        toast("请求异常");
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    };
  reindexBtn.onclick = async () => {
    reindexBtn.disabled = true;
    const old = reindexBtn.textContent;
    reindexBtn.textContent = "重建中…";
    try {
      const r = await api("/ai/embed-all", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (r.ok) toast(`搜索索引已重建：${d.ok} 成功 / ${d.fail} 失败`);
      else toast(d.error || "重建失败");
    } catch {
      toast("请求异常");
    } finally {
      reindexBtn.disabled = false;
      reindexBtn.textContent = old;
    }
  };
}

// 媒体库整页（增强：统计 / 批量删 / 孤儿清理 / 大图预览）
async function renderMediaPage() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const wrap = el(`<div class="dash"></div>`);
  wrap.innerHTML = `<div class="dash-head"><div>
      <h1 class="dash-title">媒体库</h1>
      <p class="dash-sub">管理已上传到 R2 的图片（含孤儿检测与批量清理）</p>
    </div></div>`;
  const tool = el(`<div class="media-toolbar"></div>`);
  tool.innerHTML = `
    <input type="file" id="media-file" accept="image/*" multiple />
    <button class="btn btn-primary" id="media-upload">上传</button>
    <span class="muted" id="media-stats">统计中…</span>
    <span style="flex:1"></span>
    <button class="btn" id="media-clean-orphans">清理孤儿文件</button>
    <button class="btn btn-danger" id="media-bulk-del" disabled>批量删除选中</button>`;
  wrap.appendChild(tool);
  const grid = el(`<div class="media-grid" id="media-grid"></div>`);
  wrap.appendChild(grid);
  app.innerHTML = "";
  app.appendChild(wrap);

  let selected = new Set();

  const fmtSize = (b) => {
    if (!b && b !== 0) return "-";
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
    return (b / 1024 / 1024).toFixed(2) + " MB";
  };

  const load = async () => {
    grid.innerHTML = `<div class="empty">加载中…</div>`;
    const res = await api("/media");
    const d = await res.json().catch(() => ({ objects: [] }));
    const items = d.objects || [];
    selected = new Set();
    const orphans = items.filter((x) => x.orphan).length;
    const stats = document.getElementById("media-stats");
    if (stats) stats.textContent = `共 ${items.length} 个文件 · 占用 ${fmtSize(d.totalSize)} · 孤儿 ${orphans} 个`;
    const bulkBtn = document.getElementById("media-bulk-del");
    if (bulkBtn) bulkBtn.disabled = true;
    if (!items.length) {
      grid.innerHTML = `<div class="empty">还没有图片，先上传一张吧。</div>`;
      return;
    }
    grid.innerHTML = "";
    for (const it of items) {
      const cell = el(`<div class="media-cell ${it.orphan ? "media-orphan" : ""}"></div>`);
      const fname = String(it.key || it.url || "").split("/").pop();
      const sizeStr = fmtSize(it.size);
      cell.innerHTML = `
        <label class="media-check"><input type="checkbox" data-key="${escHtml(it.key)}" /></label>
        <img src="${it.url}" alt="" loading="lazy" />
        <div class="media-meta" title="${escHtml(fname)}">${escHtml(fname)}</div>
        <div class="media-sub">${sizeStr}${it.orphan ? " · <span class='warn'>孤儿</span>" : ""}</div>
        <div class="media-actions">
          <button class="btn btn-sm" data-act="copy">链接</button>
          <button class="btn btn-sm" data-act="preview">预览</button>
          <button class="btn btn-sm btn-danger" data-act="del">删除</button>
        </div>`;
      cell.querySelector("img").onclick = () => previewImage(it.url, fname);
      cell.querySelector('[data-act="preview"]').onclick = () => previewImage(it.url, fname);
      cell.querySelector('[data-act="copy"]').onclick = async () => {
        try {
          await navigator.clipboard.writeText(it.url);
          toast("链接已复制");
        } catch {
          toast(it.url);
        }
      };
      cell.querySelector('[data-act="del"]').onclick = async () => {
        if (!confirm("确定删除该图片？")) return;
        const r = await api("/media", { method: "DELETE", body: JSON.stringify({ key: it.key }) });
        if (r.ok) load();
        else toast("删除失败");
      };
      const cb = cell.querySelector("input[type=checkbox]");
      cb.onchange = () => {
        if (cb.checked) selected.add(it.key);
        else selected.delete(it.key);
        const b = document.getElementById("media-bulk-del");
        if (b) b.disabled = selected.size === 0;
      };
      grid.appendChild(cell);
    }
  };

  document.getElementById("media-bulk-del").onclick = async () => {
    if (!selected.size) return;
    if (!confirm(`确定批量删除选中的 ${selected.size} 个文件？此操作不可恢复。`)) return;
    const r = await api("/media/delete", {
      method: "POST",
      body: JSON.stringify({ keys: Array.from(selected) }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { toast(`已删除 ${d.count || selected.size} 个文件`); load(); }
    else toast(d.error || "批量删除失败");
  };

  document.getElementById("media-clean-orphans").onclick = async () => {
    if (!confirm("将删除所有未被任何文章引用的图片（孤儿文件），不可恢复。继续？")) return;
    const r = await api("/media/cleanup", { method: "POST", body: "{}" });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { toast(`已清理 ${d.count || 0} 个孤儿文件`); load(); }
    else toast(d.error || "清理失败");
  };

  document.getElementById("media-upload").onclick = async () => {
    const input = document.getElementById("media-file");
    const files = Array.from(input.files || []);
    if (!files.length) return toast("请选择文件");
    let ok = 0;
    for (const f of files) {
      const data = await fileToBase64(f);
      const r = await api("/upload", { method: "POST", body: JSON.stringify({ name: fileToBase64.meta.name, type: fileToBase64.meta.type, data, aiAlt: true }) });
      if (r.ok) ok++; else toast("上传失败：" + f.name);
    }
    toast(`已上传 ${ok}/${files.length}`);
    input.value = "";
    load();
  };
  load();
}

// 大图预览
function previewImage(url, name) {
  const ov = el(`<div class="img-preview-overlay"></div>`);
  ov.innerHTML = `<img src="${url}" alt="" /><div class="img-name">${escHtml(name || "")}</div>`;
  ov.onclick = () => ov.remove();
  document.body.appendChild(ov);
}

// 看板统计卡片下钻：按类型过滤文章，列出标题，点标题进入编辑
async function openDrill(type) {
  const app = adminMain();
  // 若直接访问下钻路由（如刷新），确保文章列表已加载
  if (!DASH_POSTS.length) {
    try {
      const pr = await api("/posts?summary=1");
      const arr = pr.ok ? await pr.json() : [];
      DASH_POSTS = Array.isArray(arr) ? arr : [];
    } catch {
      DASH_POSTS = [];
    }
  }
  const TITLES = {
    all: "全部文章",
    public: "公开文章",
    private: "私密文章",
    comments: "有评论的文章",
    tags: "已打标签的文章",
    ai: "使用过 AI 的文章",
  };
  let list = DASH_POSTS.slice();
  if (type === "public") list = list.filter((p) => p.visibility === "public");
  else if (type === "private") list = list.filter((p) => p.visibility !== "public");
  else if (type === "tags") list = list.filter((p) => parseTags(p.tags).length > 0);
  else if (type === "ai") list = list.filter((p) => p.has_ai_notes || (p.ai_notes && String(p.ai_notes).trim()));
  else if (type === "comments") {
    app.innerHTML = adminSkeleton();
    if (!DASH_COMMENTED) {
      try {
        const cr = await api("/comments");
        const arr = cr.ok ? await cr.json() : [];
        DASH_COMMENTED = new Set((Array.isArray(arr) ? arr : []).map((c) => c.post_slug).filter(Boolean));
      } catch {
        DASH_COMMENTED = new Set();
      }
    }
    list = list.filter((p) => DASH_COMMENTED.has(p.slug));
  }
  // 按更新时间倒序
  list.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));

  const wrap = el(`<div></div>`);
  const head = el(`<div class="admin-toolbar"></div>`);
  head.appendChild(el(`<a class="btn" href="#/admin">← 返回看板</a>`));
  head.appendChild(el(`<h2 style="margin:0">${TITLES[type] || "文章"}（${list.length}）</h2>`));
  wrap.appendChild(head);

  if (!list.length) {
    wrap.appendChild(el(`<div class="empty">没有符合条件的文章。</div>`));
    app.innerHTML = "";
    app.appendChild(wrap);
    return;
  }

  const ul = el(`<div class="drill-list"></div>`);
  for (const p of list) {
    const row = el(`<a class="drill-item" href="#/admin/edit/${encodeURIComponent(p.slug)}"></a>`);
    const sub = [];
    sub.push(p.visibility === "private" ? "私密" : "公开");
    const tg = parseTags(p.tags);
    if (tg.length) sub.push("标签：" + tg.slice(0, 3).join("、"));
    if (type === "ai" && (p.has_ai_notes || p.ai_notes)) sub.push("已生成 AI 备注");
    row.innerHTML = `<span class="drill-title">${p.title}</span><span class="drill-sub">${sub.join(" · ")} · ${fmtDate(p.updated_at)}</span>`;
    ul.appendChild(row);
  }
  wrap.appendChild(ul);
  app.innerHTML = "";
  app.appendChild(wrap);
}

async function renderEditor(slug) {
  const app = adminMain();
  let post = null;
  if (slug) {
    app.innerHTML = adminSkeleton();
    const res = await api("/posts/" + encodeURIComponent(slug));
    if (res.ok) post = await res.json();
    else {
      app.innerHTML = `<div class="empty">文章不存在。</div>`;
      return;
    }
  }

  // 读取设置：决定是否显示 AI 按钮、使用哪个模型、是否启用违禁词检测
  let aiEnabled = true;
  let aiModel = "gemini-flash-latest";
  let moderationEnabled = true;
  try {
    const ss = await (await api("/settings")).json();
    if (ss && typeof ss === "object") {
      aiEnabled = ss.ai_enabled !== "0";
      if (ss.ai_model) aiModel = ss.ai_model;
      moderationEnabled = ss.moderation_enabled !== "0";
    }
  } catch {}

  const form = el(`<div class="form"></div>`);
  // 已有文章的标签初始化为「逗号分隔」文本，便于编辑
  let initialTags = "";
  if (post && post.tags) {
    try {
      const arr = JSON.parse(post.tags);
      initialTags = Array.isArray(arr) ? arr.join(", ") : String(arr || "");
    } catch {
      initialTags = "";
    }
  }
  form.innerHTML = `
    <h2>${slug ? "编辑文章" : "新建文章"}</h2>
    <label>标题</label>
    <input type="text" id="f-title" value="${post ? post.title.replace(/"/g, "&quot;") : ""}" />
    <label>可见性</label>
    <select id="f-visibility">
      <option value="public" ${post && post.visibility === "public" ? "selected" : ""}>公开</option>
      <option value="private" ${post && post.visibility === "private" ? "selected" : ""}>仅自己可见</option>
    </select>
    <label>发布状态</label>
    <select id="f-status">
      <option value="published" ${!post || post.status !== "draft" ? "selected" : ""}>立即发布</option>
      <option value="draft" ${post && post.status === "draft" ? "selected" : ""}>存为草稿</option>
    </select>
    <label>定时发布（可选，留空则按上面状态；设置时间后到点自动公开）</label>
    <input type="datetime-local" id="f-scheduled" value="${post && post.scheduled_at ? toLocalInput(post.scheduled_at) : ""}" />
    <label>封面图 URL（可选，可点「AI 配图」自动生成）</label>
    <input type="text" id="f-cover" value="${post && post.cover ? post.cover.replace(/"/g, "&quot;") : ""}" />
    <label>AI 配图提示词（可选，留空则根据标题+标签自动生成）</label>
    <input type="text" id="f-cover-prompt" placeholder="如：水墨风格的晨练插画" />
    <label>摘要（列表页展示，可点「📋 AI 摘要」自动生成；留空则自动截取正文前 120 字）</label>
    <textarea id="f-excerpt" style="min-height:70px" placeholder="留空则自动截取正文前 120 字">${post && post.excerpt ? post.excerpt : ""}</textarea>
    <label>标签（逗号分隔，用于文章分类；可点「AI 分类」自动生成）</label>
    <input type="text" id="f-tags" value="${escHtml(initialTags)}" placeholder="如：睡眠, 饮食, 运动" />
    <label>正文（Markdown，支持工具栏、代码高亮、表情、拖拽图片）</label>
    <div class="editor-toolbar" id="editor-toolbar">
      <button type="button" class="fmt-btn" data-act="bold" title="加粗"><span class="fmt-ico"><b>B</b></span><span class="fmt-label">加粗</span></button>
      <button type="button" class="fmt-btn" data-act="italic" title="斜体"><span class="fmt-ico"><i>I</i></span><span class="fmt-label">斜体</span></button>
      <button type="button" class="fmt-btn" data-act="strike" title="删除线"><span class="fmt-ico"><s>S</s></span><span class="fmt-label">删除线</span></button>
      <div class="fmt-dropdown">
        <button type="button" class="fmt-btn" data-act="h" title="标题"><span class="fmt-ico">H</span><span class="fmt-label">标题</span></button>
        <div class="fmt-menu popover" id="h-menu">
          <button type="button" class="fmt-menu-item" data-h="1">H1 一级标题</button>
          <button type="button" class="fmt-menu-item" data-h="2">H2 二级标题</button>
          <button type="button" class="fmt-menu-item" data-h="3">H3 三级标题</button>
          <button type="button" class="fmt-menu-item" data-h="4">H4 四级标题</button>
        </div>
      </div>
      <button type="button" class="fmt-btn" data-act="quote" title="引用"><span class="fmt-ico"><i data-lucide="quote"></i></span><span class="fmt-label">引用</span></button>
      <button type="button" class="fmt-btn" data-act="ul" title="无序列表"><span class="fmt-ico"><i data-lucide="list"></i></span><span class="fmt-label">列表</span></button>
      <button type="button" class="fmt-btn" data-act="ol" title="有序列表"><span class="fmt-ico"><i data-lucide="list-ordered"></i></span><span class="fmt-label">有序</span></button>
      <button type="button" class="fmt-btn" data-act="task" title="任务列表"><span class="fmt-ico"><i data-lucide="square-check"></i></span><span class="fmt-label">任务</span></button>
      <button type="button" class="fmt-btn" data-act="link" title="链接"><span class="fmt-ico"><i data-lucide="link"></i></span><span class="fmt-label">链接</span></button>
      <button type="button" class="fmt-btn" data-act="code" title="行内代码"><span class="fmt-ico"><i data-lucide="code"></i></span><span class="fmt-label">代码</span></button>
      <button type="button" class="fmt-btn" data-act="codeblock" title="代码块"><span class="fmt-ico"><i data-lucide="square-code"></i></span><span class="fmt-label">代码块</span></button>
      <button type="button" class="fmt-btn" data-act="table" title="表格"><span class="fmt-ico"><i data-lucide="table"></i></span><span class="fmt-label">表格</span></button>
      <button type="button" class="fmt-btn" data-act="hr" title="分割线"><span class="fmt-ico"><i data-lucide="minus"></i></span><span class="fmt-label">分割线</span></button>
      <button type="button" class="fmt-btn" data-act="toc" title="目录"><span class="fmt-ico"><i data-lucide="list"></i></span><span class="fmt-label">目录</span></button>
      <span class="toolbar-sep"></span>
      <button type="button" class="fmt-btn" data-act="emoji" title="插入表情"><span class="fmt-ico"><i data-lucide="smile"></i></span><span class="fmt-label">表情</span></button>
      <button type="button" class="fmt-btn" data-act="image" title="上传并插入图片"><span class="fmt-ico"><i data-lucide="image"></i></span><span class="fmt-label">图片</span></button>
      <button type="button" class="fmt-btn" data-act="aiwrite" title="AI 写作助手"><span class="fmt-ico"><i data-lucide="bot"></i></span><span class="fmt-label">AI</span></button>
    </div>
    <div class="editor-grid" id="editor-grid">
      <textarea id="f-content" placeholder="在此用 Markdown 写作…（可直接把图片拖进来）">${post ? post.content : ""}</textarea>
      <div class="editor-preview"><h3>预览</h3><div id="preview"></div></div>
    </div>
    <input type="file" id="f-toolbar-image" accept="image/*" style="display:none" />
    <div class="emoji-picker popover" id="emoji-picker"></div>
    <div class="ai-compose popover" id="ai-compose"></div>
    <div id="ai-block">
      <label>GEMINI AI 辅助</label>
      <div style="display:flex; gap:10px; margin-bottom:10px; flex-wrap:wrap">
        <button class="btn" id="ai-optimize"><i data-lucide="sparkles"></i> AI 优化正文</button>
        <button class="btn" id="ai-annotate"><i data-lucide="notebook-pen"></i> AI 生成备注</button>
        <button class="btn" id="ai-summarize"><i data-lucide="clipboard-list"></i> AI 摘要/SEO</button>
        <button class="btn" id="ai-cover"><i data-lucide="palette"></i> AI 配图</button>
        <button class="btn" id="ai-moderate"><i data-lucide="shield-alert"></i> AI 检查违禁词</button>
        <button class="btn" id="ai-classify"><i data-lucide="tags"></i> AI 分类</button>
        <button class="btn" id="ai-translate-en"><i data-lucide="languages"></i> 译英</button>
        <button class="btn" id="ai-translate-zht"><i data-lucide="languages"></i> 译繁</button>
      </div>
    </div>
    <div id="ai-result" class="ai-result" style="display:none;"></div>
    <label>AI 备注（保存文章时一并存入）</label>
    <textarea id="f-ai-notes" placeholder="点击「AI 生成备注」自动生成，或手动填写">${post && post.ai_notes ? post.ai_notes : ""}</textarea>
    <label>文章页 AI 速读（TL;DR + 关键要点，保存文章时一并存入）</label>
    <div class="ai-summary-edit">
      <input type="text" id="f-summary-tldr" placeholder="一句话摘要（60–110 字）" value="${post && post.ai_summary && post.ai_summary.tldr ? escHtml(post.ai_summary.tldr) : ""}" />
      <textarea id="f-summary-points" placeholder="关键要点，每行一条（3–5 条）">${post && post.ai_summary && Array.isArray(post.ai_summary.points) ? escHtml(post.ai_summary.points.join("\n")) : ""}</textarea>
      <div style="display:flex; gap:8px; margin-top:6px">
        <button class="btn btn-sm" id="ai-gen-summary" type="button"><i data-lucide="sparkles"></i> AI 生成速读</button>
        <span class="muted" style="font-size:12px;align-self:center">发布/更新正文时自动刷新；手动编辑后不会被覆盖</span>
      </div>
    </div>
    <label>插入图片（上传到 R2）</label>
    <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap">
      <input type="file" id="f-image" accept="image/*" />
      <button class="btn" id="open-media" type="button"><i data-lucide="image"></i> 媒体库</button>
    </div>
    <div style="margin-top:18px; display:flex; gap:10px;">
      <button class="btn btn-primary" id="save">保存</button>
      <button class="btn" id="precheck" type="button"><i data-lucide="shield-check"></i> 发布前 AI 检查</button>
      ${slug ? `<button class="btn" id="open-revisions" type="button"><i data-lucide="history"></i> 历史版本</button>` : ""}
      <a class="btn" href="#/admin/posts">取消</a>
    </div>
    <div class="seo-check" id="seoCheck" style="margin-top:14px"></div>
    <div id="precheckResult" class="muted" style="margin-top:8px"></div>
    ${slug ? `<div id="comment-admin" class="comment-admin"></div>` : ""}`;
  app.innerHTML = "";
  app.appendChild(form);

  // 评论管理：仅编辑已有文章时，拉取其评论并支持删除
  if (slug) {
    const loadCommentAdmin = async () => {
      const box = document.getElementById("comment-admin");
      if (!box) return;
      box.innerHTML = `<h2 style="margin-top:22px">评论管理</h2><div id="comment-admin-list"><div class="empty">加载中…</div></div>`;
      const list = document.getElementById("comment-admin-list");
      try {
        const res = await api("/comments?post=" + encodeURIComponent(slug));
        const cs = await res.json();
        if (!Array.isArray(cs) || !cs.length) { list.innerHTML = '<div class="empty">这篇文章还没有评论。</div>'; return; }
        list.innerHTML = cs.map((c) => `
          <div class="comment-admin-item">
            <div class="ca-head"><span class="ca-author">${escHtml(c.author)}</span><span class="ca-date">${fmtDate(c.created_at)}</span></div>
            <div class="ca-body">${escHtml(c.content)}</div>
            <button class="btn btn-sm btn-danger ca-del" data-cid="${c.id}">删除</button>
          </div>`).join("");
        list.querySelectorAll(".ca-del").forEach((btn) => {
          btn.onclick = async () => {
            if (!confirm("确定删除这条评论？")) return;
            const r = await api("/comments/" + btn.dataset.cid, { method: "DELETE" });
            if (r.ok) { toast("评论已删除"); loadCommentAdmin(); }
            else toast("删除失败");
          };
        });
      } catch { list.innerHTML = '<div class="empty">评论加载失败</div>'; }
    };
    loadCommentAdmin();
  }

  // 设置中关闭了 AI 助手则隐藏编辑器里的 AI 区块
  if (!aiEnabled) {
    const blk = document.getElementById("ai-block");
    if (blk) blk.style.display = "none";
  }
  // 未启用违禁词检测则隐藏对应按钮（AI 总开关关闭时整块已隐藏）
  if (aiEnabled && !moderationEnabled) {
    const mBtn = document.getElementById("ai-moderate");
    if (mBtn) mBtn.style.display = "none";
  }

  const content = document.getElementById("f-content");
  const preview = document.getElementById("preview");
  const updatePreview = () => { preview.innerHTML = renderMarkdown(content.value); window.highlightCode(preview); };
  content.addEventListener("input", updatePreview);
  updatePreview();

  // ---- 正文增强：工具栏 / 表情 / 图片拖拽上传 ----
  const ta = content;

  function insertAtCursor(ta, text) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    ta.selectionStart = ta.selectionEnd = s + text.length;
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }
  function wrapSelection(ta, before, after, placeholder) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    const sel = ta.value.slice(s, e) || placeholder || "";
    ta.value = ta.value.slice(0, s) + before + sel + after + ta.value.slice(e);
    const start = s + before.length;
    ta.selectionStart = start;
    ta.selectionEnd = start + sel.length;
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }
  function prefixLine(ta, prefix) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    const val = ta.value;
    const start = val.slice(0, s).lastIndexOf("\n") + 1;
    // 选区结束不在行尾时，把整行都纳入（含结尾换行前的部分）
    let end = e;
    if (e < val.length && val.slice(e, e + 1) !== "\n") end = val.indexOf("\n", e);
    if (end === -1) end = val.length;
    const block = val.slice(start, end);
    const newBlock = block.split("\n").map((ln) => prefix + ln).join("\n");
    ta.value = val.slice(0, start) + newBlock + val.slice(end);
    ta.selectionStart = start;
    ta.selectionEnd = start + newBlock.length;
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }
  function applyHeading(level) {
    prefixLine(ta, "#".repeat(level) + " ");
  }
  const ACTIONS = {
    bold: () => wrapSelection(ta, "**", "**", "加粗文字"),
    italic: () => wrapSelection(ta, "*", "*", "斜体文字"),
    strike: () => wrapSelection(ta, "~~", "~~", "删除线文字"),
    code: () => wrapSelection(ta, "`", "`", "代码"),
    link: () => wrapSelection(ta, "[", "](https://)", "链接文字"),
    codeblock: () => wrapSelection(ta, "\n```js\n", "\n```\n", "// 在此粘贴代码"),
    table: () => insertAtCursor(ta, "\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 单元格 | 单元格 | 单元格 |\n| 单元格 | 单元格 | 单元格 |\n"),
    toc: () => insertAtCursor(ta, "\n[TOC]\n"),
    h: () => prefixLine(ta, "## "),
    quote: () => prefixLine(ta, "> "),
    ul: () => prefixLine(ta, "- "),
    ol: () => prefixLine(ta, "1. "),
    task: () => prefixLine(ta, "- [ ] "),
    hr: () => insertAtCursor(ta, "\n---\n"),
  };
  const toolbar = document.getElementById("editor-toolbar");
  // ---- 统一锚定弹层（微信风格：在触发按钮原位弹出，带小箭头）----
  function closeAllPopovers() {
    ["emoji-picker", "ai-compose", "h-menu"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.remove("open");
    });
  }
  function placePopover(panel, anchor) {
    panel.classList.add("open");
    const pw = panel.offsetWidth, ph = panel.offsetHeight;
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    let top = r.bottom + 10;
    let arrowDir = "up";
    if (top + ph > vh - 8) { top = r.top - ph - 10; arrowDir = "down"; }
    if (top < 8) top = 8;
    let left = r.left;
    if (left + pw > vw - 8) left = Math.max(8, vw - pw - 8);
    if (left < 8) left = 8;
    panel.style.position = "fixed";
    panel.style.top = top + "px";
    panel.style.left = left + "px";
    const arrowLeft = Math.min(Math.max(r.left + r.width / 2 - left, 16), Math.max(pw - 16, 16));
    panel.style.setProperty("--arrow-left", arrowLeft + "px");
    panel.dataset.arrow = arrowDir;
  }
  function togglePopover(id, anchorAct) {
    const panel = document.getElementById(id);
    const anchor = toolbar.querySelector('[data-act="' + anchorAct + '"]');
    if (!panel || !anchor) return;
    const willOpen = !panel.classList.contains("open");
    closeAllPopovers();
    if (willOpen) placePopover(panel, anchor);
  }
  if (toolbar) {
    toolbar.querySelectorAll(".fmt-btn").forEach((btn) => {
      btn.onclick = () => {
        const act = btn.dataset.act;
        if (act === "emoji") { toggleEmojiPicker(); return; }
        if (act === "image") { document.getElementById("f-toolbar-image").click(); return; }
        if (act === "aiwrite") { toggleAiCompose(); return; }
        if (act === "h") { togglePopover("h-menu", "h"); return; }
        ACTIONS[act] && ACTIONS[act]();
      };
    });
    // 标题下拉菜单项
    const hMenu = document.getElementById("h-menu");
    if (hMenu) {
      hMenu.querySelectorAll(".fmt-menu-item").forEach((mi) => {
        mi.onclick = () => {
          applyHeading(Number(mi.dataset.h));
          closeAllPopovers();
        };
      });
    }
  }

  // 表情选择器（分类）
  const EMOJI_CATS = {
    "笑脸": "😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤔 😅 😉 🙃 😇 🤩 🥳 😴 😭 😡 🤯 😱 🤤 🥺 😏 😶 😐 😬 🙄 😪 🤗 😋 😜 🤓 😈 👿 💀 ☠️ 🤡",
    "手势": "👍 👎 👏 🙌 💪 🤝 ✌️ 🤞 🤟 🤙 👌 👈 👉 ☝️ ✋ 🖐️ 🖖 🫶 🙏 👋 🤘 🤛 🤜 👊",
    "人物": "🧑 👩 👨 👧 👦 👵 👴 👶 🧑‍💻 🧑‍🔬 🧑‍🎨 🧑‍🚀 🦸 🦹 🧙 🧚 🧛 🧜 🧝 👮 💂 🎅",
    "动物": "🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🦄 🐝 🦋 🐢 🐙 🦖 🐠 🐬 🦔",
    "自然": "🌟 ⭐ 🌈 🍀 🌿 🌸 🌺 🍁 🌊 🔥 💧 ⚡ ☀️ 🌙 ☁️ ❄️ 🌍 🌕 🌑 💫 🌱 🍃 🌻",
    "食物": "🍎 🍊 🍋 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🍔 🍟 🍕 🌮 🍜 🍣 🍰 🍩 🍪 ☕ 🍵 🍺 🍻 🍷 🥤 🍦",
    "科技": "💡 💻 🖥️ ⌨️ 🖱️ 💾 💿 🔧 🔨 ⚙️ 📱 📷 📹 🎮 🕹️ 🤖 🛰️ 🚀 🔋 🔌 🖨️ 📡 💽",
    "符号": "✅ ❌ ⚠️ ❓ ❗ ➡️ ⬅️ ⬆️ ⬇️ 🔄 🔁 🔗 📌 📍 💯 💢 💥 🆗 🆕 🔔 📝 📚 📊 📈 📉 💬 💭 🏷️ 🔖",
    "活动": "🎉 🎊 🎁 🏆 🥇 🎯 🎲 ⚽ 🏀 🏈 ⛳ 🎸 🎤 🎧 🎬 🎨 🧩 ♟️ 🏅 🎺 🎻",
    "更多": "😺 🐳 🦋 🌵 🍄 🌶️ 🧄 🥑 🍿 🧋 🥨 🍫 🎈 🎂 🪐 ☄️ 🔭 🧠 📣 📢 🔕 🔒 🔑 🛡️ 🌩️ 💎 🏔️ 🌋 🏝️ 🚗 ✈️ ⏰ 📅 💰 🤑 🎇 🚩 🌠 🎀 🧸",
  };
  const picker = document.getElementById("emoji-picker");
  function buildEmojiPicker() {
    if (picker.dataset.built) return;
    const cats = Object.keys(EMOJI_CATS);
    const tabs = cats.map((c, idx) => `<button type="button" class="emoji-tab${idx === 0 ? " active" : ""}" data-cat="${c}">${c}</button>`).join("");
    picker.innerHTML = `<div class="emoji-tabs">${tabs}</div><div class="emoji-grid"></div>`;
    picker.dataset.built = "1";
    const grid = picker.querySelector(".emoji-grid");
    const renderCat = (cat) => {
      grid.innerHTML = EMOJI_CATS[cat].split(" ").map((e) => `<button type="button" class="emoji-item" data-emoji="${e}">${e}</button>`).join("");
      grid.querySelectorAll(".emoji-item").forEach((b) => {
        b.onclick = () => { insertAtCursor(ta, b.dataset.emoji || b.textContent); };
      });
    };
    renderCat(cats[0]);
    picker.querySelectorAll(".emoji-tab").forEach((t) => {
      t.onclick = () => {
        picker.querySelectorAll(".emoji-tab").forEach((x) => x.classList.remove("active"));
        t.classList.add("active");
        renderCat(t.dataset.cat);
      };
    });
  }
  function toggleEmojiPicker() {
    buildEmojiPicker();
    togglePopover("emoji-picker", "emoji");
  }
  // AI 写作助手面板
  const composeEl = document.getElementById("ai-compose");
  function buildAiCompose() {
    if (composeEl.dataset.built) return;
    composeEl.innerHTML = `
      <div class="ai-compose-row">
        <select id="ai-task" class="ai-compose-sel">
          <option value="continue">✍️ 续写</option>
          <option value="expand">扩写</option>
          <option value="shorten">✂️ 缩写</option>
          <option value="polish">✨ 润色</option>
          <option value="tone">🗣️ 换语气</option>
          <option value="instruction">按指令</option>
        </select>
        <button type="button" class="btn btn-primary" id="ai-gen">生成</button>
      </div>
      <textarea id="ai-instr" class="ai-compose-instr" placeholder="选「按指令」时填写，例如：把这段改成悬念开头"></textarea>
      <div id="ai-compose-out" class="ai-compose-out"></div>`;
    composeEl.dataset.built = "1";
    const sel = composeEl.querySelector("#ai-task");
    const instr = composeEl.querySelector("#ai-instr");
    const out = composeEl.querySelector("#ai-compose-out");
    const genBtn = composeEl.querySelector("#ai-gen");
    sel.onchange = () => { instr.style.display = sel.value === "instruction" ? "block" : "none"; };
    genBtn.onclick = async () => {
      const task = sel.value;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const selText = ta.value.slice(s, e);
      const text = selText || ta.value;
      if (!text.trim() && task !== "instruction") { out.textContent = "请先选中正文，或确保编辑器有内容。"; return; }
      const titleEl = document.getElementById("f-title");
      genBtn.disabled = true; genBtn.textContent = "生成中…"; out.textContent = "";
      try {
        const r = await api("/ai/compose", { method: "POST", body: JSON.stringify({ task, text, instruction: instr.value, title: titleEl ? titleEl.value : "" }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { out.textContent = "❌ " + (d.error || "生成失败"); }
        else {
          const result = d.result || "";
          if (task === "continue") {
            insertAtCursor(ta, result);
          } else if (selText) {
            ta.value = ta.value.slice(0, s) + result + ta.value.slice(e);
            ta.selectionStart = ta.selectionEnd = s + result.length;
            ta.focus(); ta.dispatchEvent(new Event("input"));
          } else {
            ta.value = result;
            ta.focus(); ta.dispatchEvent(new Event("input"));
          }
          out.innerHTML = `<div class="ai-compose-head">✅ 已插入正文</div><pre class="ai-compose-preview"></pre>`;
          out.querySelector("pre").textContent = result;
        }
      } catch (err) { out.textContent = "❌ 请求失败：" + err.message; }
      finally { genBtn.disabled = false; genBtn.textContent = "生成"; }
    };
  }
  function toggleAiCompose() {
    buildAiCompose();
    togglePopover("ai-compose", "aiwrite");
  }
  // 点击弹层外部 / 滚动 / 缩放时关闭（微信风格：弹层脱离按钮即收起）
  function onPopoverOutside(ev) {
    const t = ev.target;
    if (t && t.closest && (t.closest(".popover") || t.closest('[data-act="emoji"],[data-act="aiwrite"],[data-act="h"]'))) return;
    closeAllPopovers();
  }
  if (!window.__popoverDocBound) {
    document.addEventListener("click", onPopoverOutside);
    window.__popoverDocBound = true;
  }
  if (!window.__popoverScrollBound) {
    const close = () => closeAllPopovers();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.__popoverScrollBound = true;
  }

  // 工具栏图片上传
  const toolbarImg = document.getElementById("f-toolbar-image");
  if (toolbarImg) {
    toolbarImg.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      await uploadAndInsert(ta, file);
      toolbarImg.value = "";
    };
  }

  // 图片拖拽上传到正文（拖到编辑区任意位置）
  const grid = document.getElementById("editor-grid");
  if (grid) {
    ["dragenter", "dragover"].forEach((ev) =>
      grid.addEventListener(ev, (e) => { e.preventDefault(); grid.classList.add("dropzone-active"); })
    );
    ["dragleave", "drop"].forEach((ev) =>
      grid.addEventListener(ev, (e) => {
        e.preventDefault();
        if (ev === "dragleave" && e.relatedTarget && grid.contains(e.relatedTarget)) return;
        grid.classList.remove("dropzone-active");
      })
    );
    grid.addEventListener("drop", async (e) => {
      const files = [...(e.dataTransfer ? e.dataTransfer.files : [])].filter((f) => f.type.startsWith("image/"));
      for (const f of files) await uploadAndInsert(ta, f);
    });
  }

  async function uploadAndInsert(ta, file) {
    toast("上传中…");
    const data = await fileToBase64(file);
    const res = await api("/upload", { method: "POST", body: JSON.stringify({ name: fileToBase64.meta.name, type: fileToBase64.meta.type, data, aiAlt: true }) });
    const r = await res.json().catch(() => ({}));
    if (res.ok) {
      insertAtCursor(ta, `\n![${r.alt || file.name.replace(/\.[^.]+$/, "")}](${r.url})\n`);
      toast("图片已插入");
    } else toast(r.error || "上传失败");
  }

  // 图片上传
  document.getElementById("f-image").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const data = await fileToBase64(file);
    const res = await api("/upload", {
      method: "POST",
      body: JSON.stringify({ name: fileToBase64.meta.name, type: fileToBase64.meta.type, data, aiAlt: true }),
    });
    const r = await res.json().catch(() => ({}));
    if (res.ok) {
      content.value += `\n![${r.alt || file.name.replace(/\.[^.]+$/, "")}](${r.url})\n`;
      updatePreview();
      toast("图片已插入");
    } else toast(r.error || "上传失败");
  };

  // GEMINI AI：优化 / 备注
  const aiResult = document.getElementById("ai-result");
  const aiNotes = document.getElementById("f-ai-notes");
  const aiCall = async (action) => {
    const c = content.value;
    if (!c.trim()) {
      toast("正文为空，无法使用 AI");
      return;
    }
    const btn = action === "optimize" ? document.getElementById("ai-optimize") : document.getElementById("ai-annotate");
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "处理中…";
    try {
      const res = await api("/ai/process", {
        method: "POST",
        body: JSON.stringify({ action, title: document.getElementById("f-title").value, content: c, model: aiModel }),
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(r.error || "AI 调用失败");
        return;
      }
      if (action === "optimize") {
        aiResult.style.display = "block";
        aiResult.innerHTML = `<div class="ai-result-head">✨ AI 优化结果（预览，点「应用到正文」替换）</div><pre id="ai-out"></pre>
          <div style="display:flex;gap:10px;margin-top:8px;">
            <button class="btn btn-primary" id="ai-apply">应用到正文</button>
            <button class="btn" id="ai-copy">复制</button>
          </div>`;
        document.getElementById("ai-out").textContent = r.result;
        document.getElementById("ai-apply").onclick = () => {
          content.value = r.result;
          updatePreview();
          aiResult.style.display = "none";
          toast("已应用到正文");
        };
        document.getElementById("ai-copy").onclick = () => {
          navigator.clipboard.writeText(r.result).then(() => toast("已复制"));
        };
      } else {
        aiNotes.value = r.result;
        aiResult.style.display = "block";
        aiResult.innerHTML = `<div class="ai-result-head">📝 AI 备注已生成，已填入下方文本框（保存即存入）</div><pre id="ai-out"></pre>`;
        document.getElementById("ai-out").textContent = r.result;
        toast("备注已生成");
      }
    } catch (e) {
      toast("请求异常");
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  };
  document.getElementById("ai-optimize").onclick = () => aiCall("optimize");
  document.getElementById("ai-annotate").onclick = () => aiCall("annotate");

  // AI 分类：调用 classify 动作，返回标签数组并填入标签输入框
  const classifyBtn = document.getElementById("ai-classify");
  if (classifyBtn) {
    classifyBtn.onclick = async () => {
      const c = content.value;
      if (!c.trim()) {
        toast("正文为空，无法分类");
        return;
      }
      const oldText = classifyBtn.textContent;
      classifyBtn.disabled = true;
      classifyBtn.textContent = "分类中…";
      try {
        const res = await api("/ai/process", {
          method: "POST",
          body: JSON.stringify({ action: "classify", title: document.getElementById("f-title").value, content: c, model: aiModel }),
        });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(r.error || "AI 调用失败");
          return;
        }
        const tagsArr = Array.isArray(r.tags) ? r.tags : [];
        document.getElementById("f-tags").value = tagsArr.join(", ");
        toast("已生成标签：" + (tagsArr.join("、") || "（无）"));
      } catch (e) {
        toast("请求异常");
      } finally {
        classifyBtn.disabled = false;
        classifyBtn.textContent = oldText;
      }
    };
  }

  // AI 摘要/SEO：调用 summarize 动作，填充摘要文本框并提示 SEO 信息
  const summarizeBtn = document.getElementById("ai-summarize");
  if (summarizeBtn) {
    summarizeBtn.onclick = async () => {
      const c = content.value;
      if (!c.trim()) {
        toast("正文为空，无法生成摘要");
        return;
      }
      const oldText = summarizeBtn.textContent;
      summarizeBtn.disabled = true;
      summarizeBtn.textContent = "生成中…";
      try {
        const res = await api("/ai/process", {
          method: "POST",
          body: JSON.stringify({ action: "summarize", title: document.getElementById("f-title").value, content: c, model: aiModel }),
        });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(r.error || "生成失败");
          return;
        }
        if (r.excerpt) document.getElementById("f-excerpt").value = r.excerpt;
        aiResult.style.display = "block";
        aiResult.innerHTML = `<div class="ai-result-head">📋 AI 摘要已生成，已填入摘要框${
          r.seo_keywords ? `；建议 SEO 关键词：${escHtml(r.seo_keywords)}` : ""
        }</div>`;
        toast("摘要已生成");
      } catch (e) {
        toast("请求异常");
      } finally {
        summarizeBtn.disabled = false;
        summarizeBtn.textContent = oldText;
      }
    };
  }

  // AI 配图：调用 FLUX 生成封面，写入 R2 后填入封面 URL
  const coverBtn = document.getElementById("ai-cover");
  if (coverBtn) {
    coverBtn.onclick = async () => {
      const oldText = coverBtn.textContent;
      coverBtn.disabled = true;
      coverBtn.textContent = "生成中…";
      try {
        const tagsVal = document.getElementById("f-tags").value.trim();
        const promptVal = document.getElementById("f-cover-prompt").value.trim();
        const res = await api("/ai/cover", {
          method: "POST",
          body: JSON.stringify({ title: document.getElementById("f-title").value, tags: tagsVal, prompt: promptVal }),
        });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(r.error || "配图失败");
          return;
        }
        document.getElementById("f-cover").value = r.url;
        aiResult.style.display = "block";
        aiResult.innerHTML = `<div class="ai-result-head">🎨 配图已生成</div><img src="${r.url}" alt="cover" style="max-width:240px;border-radius:8px;margin-top:8px" />`;
        toast("配图已生成并填入封面");
      } catch (e) {
        toast("请求异常");
      } finally {
        coverBtn.disabled = false;
        coverBtn.textContent = oldText;
      }
    };
  }

  // 媒体库：列出 / 上传 / 插入 / 删除 R2 图片
  const mediaBtn = document.getElementById("open-media");
  if (mediaBtn) {
    mediaBtn.onclick = () => openMediaLibrary(content);
  }

  // 违禁词检测：调用 AI moderate 动作，解析返回的 JSON 渲染疑似违禁词列表
  const moderateBtn = document.getElementById("ai-moderate");
  if (moderateBtn) {
    moderateBtn.onclick = async () => {
      const c = content.value;
      if (!c.trim()) {
        toast("正文为空，无法检测");
        return;
      }
      const oldText = moderateBtn.textContent;
      moderateBtn.disabled = true;
      moderateBtn.textContent = "检测中…";
      try {
        const res = await api("/ai/process", {
          method: "POST",
          body: JSON.stringify({ action: "moderate", title: document.getElementById("f-title").value, content: c, model: aiModel }),
        });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(r.error || "检测失败");
          return;
        }
        let data = null;
        try {
          data = JSON.parse(r.result);
        } catch {
          data = null;
        }
        aiResult.style.display = "block";
        if (data && data.clean) {
          aiResult.innerHTML = `<div class="ai-result-head ok">✅ 未检测到明显违禁词</div>`;
        } else if (data && Array.isArray(data.items) && data.items.length) {
          const items = data.items
            .map(
              (it) => `<li>
                <b>${escHtml(it.word || "")}</b> <span class="muted">（${escHtml(it.reason || "")}）</span>
                <div class="ctx">上下文：${escHtml(it.context || "")}</div>
                <div class="sug">建议：${escHtml(it.suggestion || "")}</div>
              </li>`
            )
            .join("");
          aiResult.innerHTML = `<div class="ai-result-head warn">🚫 检测到 ${data.items.length} 处疑似违禁词</div><ul class="mod-list">${items}</ul>`;
        } else {
          aiResult.innerHTML = `<div class="ai-result-head">AI 返回：</div><pre id="ai-out"></pre>`;
          const pre = document.getElementById("ai-out");
          if (pre) pre.textContent = r.result;
        }
      } catch (e) {
        toast("请求异常");
      } finally {
        moderateBtn.disabled = false;
        moderateBtn.textContent = oldText;
      }
    };
  }

  // AI 翻译正文：调 Workers AI 翻译全文并替换
  const bindTranslateButton = (target) => {
    const btn = document.getElementById(target === "en" ? "ai-translate-en" : "ai-translate-zht");
    if (!btn) return;
    btn.onclick = async () => {
      const c = content.value;
      if (!c.trim()) { toast("正文为空，无法翻译"); return; }
      const old = btn.textContent;
      btn.disabled = true; btn.textContent = "翻译中…";
      try {
        const res = await api("/ai/translate", { method: "POST", body: JSON.stringify({ text: c, target }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) { toast(r.error || "翻译失败"); return; }
        content.value = r.text || c;
        updatePreview();
        toast("已翻译为正文");
      } catch { toast("请求异常"); }
      finally { btn.disabled = false; btn.textContent = old; }
    };
  };
  bindTranslateButton("en");
  bindTranslateButton("zht");

  // 文章页 AI 速读：生成后回填到编辑框（保存文章时一并写入 D1）
  const genSummaryBtn = document.getElementById("ai-gen-summary");
  if (genSummaryBtn) {
    genSummaryBtn.onclick = async () => {
      if (!post) return toast("请先保存文章，再生成速读摘要");
      genSummaryBtn.disabled = true;
      const old = genSummaryBtn.innerHTML;
      genSummaryBtn.textContent = "生成中…";
      try {
        const res = await api("/ai/summary", { method: "POST", body: JSON.stringify({ id: post.id }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) return toast(r.error || "生成失败");
        document.getElementById("f-summary-tldr").value = r.tldr || "";
        document.getElementById("f-summary-points").value = (r.points || []).join("\n");
        toast("AI 速读已生成，点保存写入");
      } catch { toast("请求异常"); }
      finally { genSummaryBtn.disabled = false; genSummaryBtn.innerHTML = old; }
    };
  }

  // 历史版本：打开版本面板（仅已有文章）
  const revBtn = document.getElementById("open-revisions");
  if (revBtn && post) {
    revBtn.onclick = () => openRevisionPanel(post, () => renderEditor(slug));
  }

  document.getElementById("save").onclick = async () => {
    const scheduledRaw = document.getElementById("f-scheduled").value;
    const scheduled_at = scheduledRaw ? new Date(scheduledRaw).getTime() : null;
    const payload = {
      title: document.getElementById("f-title").value.trim(),
      content: content.value,
      visibility: document.getElementById("f-visibility").value,
      status: document.getElementById("f-status").value,
      scheduled_at: scheduled_at,
      cover: document.getElementById("f-cover").value.trim() || undefined,
      excerpt: document.getElementById("f-excerpt").value.trim() || undefined,
      ai_notes: aiNotes.value.trim() || undefined,
      tags: document.getElementById("f-tags").value.trim() || undefined,
    };
    if (!payload.title) return toast("标题不能为空");
    const opt = { method: post ? "PUT" : "POST", body: JSON.stringify(payload) };
    const res = post ? await api("/posts/" + post.id, opt) : await api("/posts", opt);
    if (res.ok) {
      // 文章页 AI 速读：编辑框有内容时一并保存（标记为 manual，避免后续正文更新覆盖）
      const sTldr = document.getElementById("f-summary-tldr")?.value.trim() || "";
      const sPoints = document.getElementById("f-summary-points")?.value.trim() || "";
      const savedId = post ? post.id : (await res.json().catch(() => ({}))).id;
      if (savedId && (sTldr || sPoints)) {
        await api("/ai/summary", {
          method: "PUT",
          body: JSON.stringify({ id: savedId, tldr: sTldr, points: sPoints.split(/\n+/).map((x) => x.trim()).filter(Boolean) }),
        }).catch(() => {});
      }
      // 保存成功：清除自动草稿
      try { localStorage.removeItem(draftKey); } catch {}
      toast("已保存");
      location.hash = "#/admin/posts";
    } else {
      const r = await res.json().catch(() => ({}));
      toast(r.error || "保存失败");
    }
  };

  // ── SEO 实时体检 + 草稿自动保存 + 发布前 AI 检查 ──
  const draftKey = "draft:" + (slug || "new");
  const seoBox = document.getElementById("seoCheck");
  function runSeoCheck() {
    if (!seoBox) return;
    const title = (document.getElementById("f-title").value || "").trim();
    const excerpt = (document.getElementById("f-excerpt").value || "").trim();
    const cover = (document.getElementById("f-cover").value || "").trim();
    const tags = (document.getElementById("f-tags").value || "").trim();
    const status = document.getElementById("f-status").value;
    const titleLen = [...title].length;
    const checks = [
      { ok: titleLen >= 10 && titleLen <= 60, label: `标题长度合适（${titleLen} 字，建议 10–60）` },
      { ok: !!excerpt, label: "已填写摘要（利于列表与 SEO）" },
      { ok: !!cover, label: "已设置封面图（利于分享卡片）" },
      { ok: !!tags, label: "已添加标签（利于归档与推荐）" },
    ];
    seoBox.innerHTML = `<div class="seo-title">SEO 实时体检 ${status === "published" ? "（发布前建议全部通过）" : ""}</div>` +
      checks.map((c) => `<div class="seo-item ${c.ok ? "ok" : "warn"}">${c.ok ? "✓" : "⚠"} ${c.label}</div>`).join("");
  }
  ["f-title", "f-excerpt", "f-cover", "f-tags", "f-status"].forEach((id) => {
    const elx = document.getElementById(id);
    if (elx) elx.addEventListener("input", runSeoCheck);
    if (elx) elx.addEventListener("change", runSeoCheck);
  });
  runSeoCheck();

  // 草稿自动保存（每 8 秒，仅当内容非空）
  const autosaveTimer = setInterval(() => {
    try {
      const t = (document.getElementById("f-title").value || "").trim();
      const ct = (content && content.value) || "";
      if (!t && !ct) return;
      localStorage.setItem(draftKey, JSON.stringify({
        title: document.getElementById("f-title").value,
        content: ct,
        visibility: document.getElementById("f-visibility").value,
        status: document.getElementById("f-status").value,
        scheduled: document.getElementById("f-scheduled").value,
        cover: document.getElementById("f-cover").value,
        excerpt: document.getElementById("f-excerpt").value,
        tags: document.getElementById("f-tags").value,
        ts: Date.now(),
      }));
    } catch {}
  }, 8000);
  window.addEventListener("hashchange", () => clearInterval(autosaveTimer), { once: true });

  // 打开时若存在本地草稿，提示恢复
  try {
    const raw = localStorage.getItem(draftKey);
    if (raw) {
      const d = JSON.parse(raw);
      const banner = el(`<div class="draft-banner">检测到本地未提交草稿（${new Date(d.ts).toLocaleString()}），<button class="btn btn-sm" id="draft-restore">恢复</button> <button class="btn btn-sm" id="draft-discard">丢弃</button></div>`);
      seoBox.parentNode.insertBefore(banner, seoBox);
      banner.querySelector("#draft-restore").onclick = () => {
        document.getElementById("f-title").value = d.title || "";
        if (content) content.value = d.content || "";
        document.getElementById("f-visibility").value = d.visibility || "public";
        document.getElementById("f-status").value = d.status || "published";
        document.getElementById("f-scheduled").value = d.scheduled || "";
        document.getElementById("f-cover").value = d.cover || "";
        document.getElementById("f-excerpt").value = d.excerpt || "";
        document.getElementById("f-tags").value = d.tags || "";
        runSeoCheck();
        toast("已恢复本地草稿");
        banner.remove();
      };
      banner.querySelector("#draft-discard").onclick = () => {
        localStorage.removeItem(draftKey);
        banner.remove();
      };
    }
  } catch {}

  // 发布前 AI 检查（违禁词 / 错别字预检）
  const precheckBtn = document.getElementById("precheck");
  const precheckRes = document.getElementById("precheckResult");
  if (precheckBtn)
    precheckBtn.onclick = async () => {
      const title = (document.getElementById("f-title").value || "").trim();
      const ct = (content && content.value) || "";
      if (!ct && !title) return toast("请先填写标题或正文");
      precheckBtn.disabled = true;
      const old = precheckBtn.textContent;
      precheckBtn.textContent = "检查中…";
      try {
        const res = await api("/ai/process", { method: "POST", body: JSON.stringify({ action: "moderate", title, content: ct }) });
        const r = await res.json().catch(() => ({}));
        if (res.ok) {
          const flagged = r.result && r.result.flagged ? r.result.flagged : [];
          if (flagged.length) precheckRes.innerHTML = `⚠ 发现可能需留意的词：${flagged.map((w) => `<b>${escHtml(w)}</b>`).join("、")}`;
          else precheckRes.textContent = "✓ 未发现明显违禁词/风险表述。";
        } else precheckRes.textContent = r.error || "检查失败";
      } catch { precheckRes.textContent = "请求异常"; }
      finally { precheckBtn.disabled = false; precheckBtn.textContent = old; }
    };
}

function toLocalInput(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 图片上传前压缩为 WebP（最大边 1600px、质量 0.82），仅当确实更小才替换原文件；
// 元信息挂在函数上供调用方传正确的 name/type，并在服务端生成 AI alt 描述。
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const finish = (blob, name, type) => {
      const reader = new FileReader();
      reader.onload = () => {
        const data = reader.result.split(",")[1];
        fileToBase64.meta = { name, type, data, originalSize: file.size, compressedSize: blob.size };
        resolve(data);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    };
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml" || file.type === "image/gif" || typeof createImageBitmap !== "function") {
      return finish(file, file.name, file.type || "application/octet-stream");
    }
    createImageBitmap(file).then((bmp) => {
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      return new Promise((res) => canvas.toBlob((b) => res(b || file), "image/webp", 0.82));
    }).then((blob) => {
      const use = blob && blob.size < file.size * 0.98 ? blob : file;
      const webp = use !== file;
      finish(use, webp ? file.name.replace(/\.[^.]+$/, "") + ".webp" : file.name, webp ? "image/webp" : file.type);
    }).catch(() => finish(file, file.name, file.type));
  });
}

// 媒体库弹窗：上传 / 列表 / 插入正文 / 设为封面 / 删除
function openMediaLibrary(content) {
  const app = document.getElementById("app");
  const overlay = el(`<div class="modal-overlay"></div>`);
  const modal = el(`<div class="modal media-modal"></div>`);
  modal.innerHTML = `
    <div class="modal-head"><h3>媒体库</h3><button class="btn btn-sm" id="media-close">✕</button></div>
    <div class="modal-body">
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:12px;flex-wrap:wrap">
        <input type="file" id="media-file" accept="image/*" />
        <button class="btn btn-primary" id="media-upload">上传</button>
      </div>
      <div class="media-grid" id="media-grid"><div class="empty">加载中…</div></div>
    </div>`;
  overlay.appendChild(modal);
  app.appendChild(overlay);
  const close = () => overlay.remove();
  modal.querySelector("#media-close").onclick = close;
  overlay.onclick = (e) => {
    if (e.target === overlay) close();
  };

  const grid = modal.querySelector("#media-grid");
  const load = async () => {
    grid.innerHTML = `<div class="empty">加载中…</div>`;
    const res = await api("/media");
    const d = await res.json().catch(() => ({ objects: [] }));
    const items = d.objects || [];
    if (!items.length) {
      grid.innerHTML = `<div class="empty">还没有图片，先上传一张吧。</div>`;
      return;
    }
    grid.innerHTML = "";
    for (const it of items) {
      const cell = el(`<div class="media-cell ${it.orphan ? "media-orphan" : ""}"></div>`);
      cell.innerHTML = `
        <img src="${it.url}" alt="" loading="lazy" />
        <div class="media-actions">
          <button class="btn btn-sm" data-act="insert">插入</button>
          <button class="btn btn-sm" data-act="cover">封面</button>
          <button class="btn btn-sm btn-danger" data-act="del">删除</button>
        </div>`;
      cell.querySelector('[data-act="insert"]').onclick = () => {
        content.value += `\n![image](${it.url})\n`;
        content.dispatchEvent(new Event("input"));
        toast("已插入正文");
      };
      cell.querySelector('[data-act="cover"]').onclick = () => {
        const cov = document.getElementById("f-cover");
        if (cov) cov.value = it.url;
        toast("已设为封面");
      };
      cell.querySelector('[data-act="del"]').onclick = async () => {
        if (!confirm("确定删除该图片？")) return;
        const r = await api("/media", { method: "DELETE", body: JSON.stringify({ key: it.key }) });
        if (r.ok) load();
        else toast("删除失败");
      };
      grid.appendChild(cell);
    }
  };
  modal.querySelector("#media-upload").onclick = async () => {
    const f = modal.querySelector("#media-file").files[0];
    if (!f) return toast("请选择文件");
    const data = await fileToBase64(f);
    const r = await api("/upload", { method: "POST", body: JSON.stringify({ name: fileToBase64.meta.name, type: fileToBase64.meta.type, data, aiAlt: true }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      toast("已上传");
      load();
    } else toast(d.error || "上传失败");
  };
  load();
}

// ---------------- 站点设置 ----------------

function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const SETTINGS_DEFAULT_MENUS = [
  { label: "文章", hash: "#/" },
  { label: "时间轴", hash: "#/timeline" },
  { label: "动态", hash: "#/feed" },
  { label: "标签", hash: "#/tags" },
  { label: "朋友们", hash: "#/friends" },
  { label: "关于", hash: "#/about" },
];

function navToText(jsonStr) {
  let arr = SETTINGS_DEFAULT_MENUS;
  if (jsonStr) {
    try {
      const p = JSON.parse(jsonStr);
      if (Array.isArray(p) && p.length) arr = p;
    } catch {}
  }
  return arr.map((m) => `${m.label}|${m.hash}`).join("\n");
}

function textToNav(text) {
  const arr = [];
  for (const line of String(text || "").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const i = t.indexOf("|");
    if (i < 0) continue;
    const label = t.slice(0, i).trim();
    const hash = t.slice(i + 1).trim();
    if (label && hash) arr.push({ label, hash });
  }
  return arr.length ? arr : SETTINGS_DEFAULT_MENUS;
}

function colorVal(hex) {
  if (!hex) return "#2563eb";
  return hex.startsWith("#") ? hex : "#" + hex;
}

