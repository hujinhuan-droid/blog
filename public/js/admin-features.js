// 管理后台新功能域：合集章节编排 / AI 选题工坊 / Markdown 批量导入（后续迭代继续扩展）

async function renderCollections() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const r = await api("/collections");
  const j = await r.json().catch(() => ({}));
  const list = j.collections || [];
  const wrap = el(`<div class="form">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h2 style="margin:0">合集章节编排</h2>
      <span class="muted">共 ${list.length} 篇合集 · 可调整章节顺序、拆出单篇或插入新文</span>
    </div>
    ${list.length ? `<div id="col-list" style="display:grid;gap:12px;margin-top:14px">${list.map((c) => `
      <div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div><b>#${c.id} ${escHtml(c.title)}</b><div class="muted" style="font-size:12px;margin-top:4px">${c.chapterCount} 章 · ${(c.totalChars || 0).toLocaleString()} 字 · <a href="#/post/${encodeURIComponent(c.slug)}" target="_blank">查看合集 →</a></div></div>
        <button type="button" class="btn btn-sm" data-col-open="${c.id}">编排章节</button>
      </div>`).join("")}</div>` : `<p class="muted" style="margin-top:16px">暂无合集，可在「文章」页使用合并功能生成。</p>`}
    <div id="col-detail" style="margin-top:18px"></div>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  wrap.querySelectorAll("[data-col-open]").forEach((b) => {
    b.onclick = () => openCollectionEditor(Number(b.getAttribute("data-col-open")));
  });
}

async function openCollectionEditor(id) {
  const box = document.getElementById("col-detail");
  if (!box) return;
  box.innerHTML = `<p class="muted">加载章节…</p>`;
  const d = await (await api(`/collections/${id}`)).json().catch(() => ({}));
  if (!d.chapters) { box.innerHTML = `<p class="muted">加载失败</p>`; return; }
  const live = await (await api("/posts?summary=1")).json().catch(() => []);
  const candidates = (Array.isArray(live) ? live : []).filter((p) => p.id !== id && !String(p.content || "").startsWith("<!--COLLECTION:"));
  box.innerHTML = `
    <fieldset class="set-group">
      <legend>#${d.id} ${escHtml(d.title)} · 章节顺序（${d.chapterCount} 章）</legend>
      <p class="muted">上移 / 下移会立即更新合集正文与来源 ID 顺序；「拆出」优先恢复回收站原文为草稿，否则以该章内容新建草稿。</p>
      <div id="chapters" style="display:grid;gap:8px">${d.chapters.map((ch, i) => `
        <div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px">
          <div style="min-width:0;flex:1">
            <b>${String(i + 1).padStart(2, "0")}. ${escHtml(ch.title)}</b>
            <div class="muted" style="font-size:12px">${ch.chars.toLocaleString()} 字${ch.sourceId ? ` · 来源 #${ch.sourceId}${ch.sourceTrashed ? "（回收站）" : ""}` : ""}${ch.sourceSlug ? ` · <a href="#/post/${encodeURIComponent(ch.sourceSlug)}" target="_blank">原文</a>` : ""}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-sm" data-move="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn btn-sm" data-move="${i}" data-dir="1" ${i === d.chapterCount - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn btn-sm" data-extract="${i}">拆出</button>
          </div>
        </div>`).join("")}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:14px">
        <select id="col-insert-id" style="max-width:340px">${candidates.map((p) => `<option value="${p.id}">#${p.id} ${escHtml(p.title)}</option>`).join("")}</select>
        <select id="col-insert-pos">${d.chapters.map((_, i) => `<option value="${i}">插在第 ${i + 1} 章前</option>`).join("")}<option value="${d.chapterCount}" selected>追加到末尾</option></select>
        <button type="button" class="btn btn-sm btn-primary" id="col-insert-btn">插入章节</button>
      </div>
    </fieldset>`;
  const reload = () => openCollectionEditor(id);
  box.querySelectorAll("[data-move]").forEach((b) => {
    b.onclick = async () => {
      const i = Number(b.getAttribute("data-move"));
      const dir = Number(b.getAttribute("data-dir"));
      const order = d.chapters.map((_, k) => k);
      [order[i], order[i + dir]] = [order[i + dir], order[i]];
      const rr = await api(`/collections/${id}/reorder`, { method: "POST", body: JSON.stringify({ order }) });
      if (rr.ok) { toast("章节顺序已更新"); reload(); } else toast((await rr.json().catch(() => ({}))).error || "调整失败");
    };
  });
  box.querySelectorAll("[data-extract]").forEach((b) => {
    b.onclick = async () => {
      const i = Number(b.getAttribute("data-extract"));
      if (!confirm(`确定拆出「${d.chapters[i].title}」为独立草稿？`)) return;
      const rr = await api(`/collections/${id}/chapter`, { method: "POST", body: JSON.stringify({ action: "extract", index: i }) });
      const j = await rr.json().catch(() => ({}));
      if (rr.ok) { toast(`已拆出为草稿 #${j.articleId}`); reload(); } else toast(j.error || "拆出失败");
    };
  });
  const ins = document.getElementById("col-insert-btn");
  if (ins) ins.onclick = async () => {
    const sourceId = Number(document.getElementById("col-insert-id")?.value);
    const index = Number(document.getElementById("col-insert-pos")?.value);
    const rr = await api(`/collections/${id}/chapter`, { method: "POST", body: JSON.stringify({ action: "insert", sourceId, index }) });
    const j = await rr.json().catch(() => ({}));
    if (rr.ok) { toast("已插入章节"); reload(); } else toast(j.error || "插入失败");
  };
}

async function renderTopics() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const d = await (await api("/admin/topics")).json().catch(() => ({}));
  const gaps = d.gaps || [];
  const trending = d.trending || [];
  const wrap = el(`<div class="form">
    <h2 style="margin:0">AI 选题工坊</h2>
    <p class="muted">从零结果搜索、站内问答缺口与热门文章反哺选题；生成大纲后可一键存为草稿进入编辑器。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">
      <input type="text" id="topic-q" placeholder="输入读者问题或选题方向，例如：如何用 AI 自动化交付文档？" style="flex:1;min-width:280px" />
      <button type="button" class="btn btn-primary" id="topic-gen"><i data-lucide="sparkles"></i> 生成选题</button>
    </div>
    <div id="topic-result"></div>
    <fieldset class="set-group" style="margin-top:18px">
      <legend>知识缺口（近 ${d.days || 30} 天）</legend>
      ${gaps.length ? `<div style="display:grid;gap:8px">${gaps.map((g) => `
        <div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px">
          <div><b>${escHtml(g.query)}</b><div class="muted" style="font-size:12px">${escHtml(g.source)} · ${g.count} 次 · ${fmtDate(g.lastAt)}</div></div>
          <button type="button" class="btn btn-sm" data-topic-use="${escHtml(g.query)}">据此选题</button>
        </div>`).join("")}</div>` : `<p class="muted">暂无零结果搜索或未回答的站内提问。</p>`}
    </fieldset>
    ${trending.length ? `<fieldset class="set-group"><legend>热门文章（流量反哺）</legend>${trending.map((t) => `<div class="muted" style="padding:4px 0">🔥 ${escHtml(t.title)} <span>(${t.views} 次)</span></div>`).join("")}</fieldset>` : ""}
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  const gen = async (q) => {
    q = String(q || "").trim();
    if (!q) { toast("请输入选题方向"); return; }
    const box = document.getElementById("topic-result");
    box.innerHTML = `<p class="muted">正在生成选题大纲…</p>`;
    const r = await api("/admin/topics", { method: "POST", body: JSON.stringify({ question: q }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { box.innerHTML = `<p class="muted">${escHtml(j.error || "生成失败")}</p>`; return; }
    box.innerHTML = `
      <fieldset class="set-group">
        <legend>选题方案${j.degraded ? "（降级大纲）" : ""}</legend>
        <label>标题</label><input type="text" id="tp-title" value="${escHtml(j.title)}" />
        <label>开篇导语</label><textarea id="tp-lead" style="min-height:80px">${escHtml(j.lead)}</textarea>
        <label>章节大纲（每行一章）</label><textarea id="tp-outline" style="min-height:120px">${escHtml((j.outline || []).join("\n"))}</textarea>
        <label>标签（逗号分隔）</label><input type="text" id="tp-tags" value="${escHtml((j.tags || []).join(","))}" />
        <button type="button" class="btn btn-primary" id="tp-save" style="margin-top:12px">存为草稿并编辑 →</button>
      </fieldset>`;
    const save = document.getElementById("tp-save");
    save.onclick = async () => {
      const payload = {
        title: document.getElementById("tp-title").value.trim(),
        lead: document.getElementById("tp-lead").value.trim(),
        outline: document.getElementById("tp-outline").value.split("\n").map((x) => x.trim()).filter(Boolean),
        tags: document.getElementById("tp-tags").value.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
      };
      const rr = await api("/admin/topics/draft", { method: "POST", body: JSON.stringify(payload) });
      const jj = await rr.json().catch(() => ({}));
      if (rr.ok) { toast(`已创建草稿 #${jj.id}`); location.hash = jj.editHash; }
      else toast(jj.error || "保存失败");
    };
  };
  document.getElementById("topic-gen").onclick = () => gen(document.getElementById("topic-q").value);
  wrap.querySelectorAll("[data-topic-use]").forEach((b) => {
    b.onclick = () => { document.getElementById("topic-q").value = b.getAttribute("data-topic-use"); gen(b.getAttribute("data-topic-use")); };
  });
}

async function renderImport() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const wrap = el(`<div class="form">
    <h2 style="margin:0">Markdown 批量导入</h2>
    <p class="muted">支持选择多个 .md 文件，或直接粘贴多份 Markdown（用 <code>---FILE: 文件名.md---</code> 分隔）。自动识别 frontmatter（title / tags / excerpt / cover / status），按标题去重。</p>
    <fieldset class="set-group">
      <legend>导入内容</legend>
      <label>选择 .md 文件（可多选）</label>
      <input type="file" id="imp-files" accept=".md,.markdown,text/markdown" multiple />
      <label style="margin-top:12px">或粘贴 Markdown 文本</label>
      <textarea id="imp-text" style="min-height:200px;font-family:monospace" placeholder="---FILE: 第一篇.md---&#10;---&#10;title: 标题&#10;tags: AI,Python&#10;---&#10;# 标题&#10;正文…&#10;&#10;---FILE: 第二篇.md---&#10;# 另一篇&#10;正文…"></textarea>
      <label style="display:flex;gap:16px;flex-wrap:wrap;margin-top:12px;cursor:pointer">
        <span>状态：<select id="imp-status"><option value="draft" selected>草稿（推荐）</option><option value="published">直接发布</option></select></span>
        <span><input type="checkbox" id="imp-cover" /> 为前 3 篇自动生成 AI 封面</span>
      </label>
      <button type="button" class="btn btn-primary" id="imp-run" style="margin-top:14px"><i data-lucide="upload"></i> 开始导入</button>
    </fieldset>
    <div id="imp-result"></div>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  document.getElementById("imp-run").onclick = async () => {
    const items = [];
    const files = [...(document.getElementById("imp-files").files || [])];
    for (const f of files) items.push({ filename: f.name, content: await f.text() });
    const raw = document.getElementById("imp-text").value.trim();
    if (raw) {
      const chunks = raw.split(/^---FILE:\s*(.+?)\s*---\s*$/m);
      if (chunks.length > 1) {
        for (let i = 1; i < chunks.length; i += 2) items.push({ filename: chunks[i], content: (chunks[i + 1] || "").trim() });
      } else items.push({ filename: "粘贴内容.md", content: raw });
    }
    if (!items.length) { toast("请选择文件或粘贴 Markdown"); return; }
    const btn = document.getElementById("imp-run");
    btn.disabled = true;
    btn.textContent = `导入中（${items.length} 篇）…`;
    const box = document.getElementById("imp-result");
    box.innerHTML = `<p class="muted">解析与入库中，请稍候…</p>`;
    try {
      const r = await api("/admin/import", {
        method: "POST",
        body: JSON.stringify({ items, status: document.getElementById("imp-status").value, autoCover: document.getElementById("imp-cover").checked }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { box.innerHTML = `<p class="muted">${escHtml(j.error || "导入失败")}</p>`; toast(j.error || "导入失败"); return; }
      const c = j.counts || {};
      box.innerHTML = `<fieldset class="set-group"><legend>导入结果：成功 ${c.imported || 0} · 跳过 ${c.skipped || 0} · 失败 ${c.failed || 0}</legend>
        ${(j.imported || []).map((x) => `<div style="padding:4px 0">✅ #${x.id} ${escHtml(x.title)} <span class="muted">(${x.status}${x.cover ? " · 含封面" : ""})</span> <a href="#/admin/edit/${x.id}">编辑</a></div>`).join("")}
        ${(j.skipped || []).map((x) => `<div class="muted" style="padding:4px 0">⏭ ${escHtml(x.filename)}：${escHtml(x.reason)}</div>`).join("")}
        ${(j.failed || []).map((x) => `<div style="padding:4px 0;color:var(--danger)">❌ ${escHtml(x.filename)}：${escHtml(x.error)}</div>`).join("")}
      </fieldset>`;
      toast(`导入完成：${c.imported || 0} 篇`);
    } catch { toast("请求异常"); }
    finally { btn.disabled = false; btn.innerHTML = `<i data-lucide="upload"></i> 开始导入`; }
  };
}

async function renderShortlinks() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const d = await (await api("/admin/shortlinks")).json().catch(() => ({}));
  const links = d.links || [];
  const wrap = el(`<div class="form">
    <h2 style="margin:0">短链与渠道追踪</h2>
    <p class="muted">生成 <code>/s/短码</code> 分享链接，访问自动带 UTM 参数（utm_source / utm_medium / utm_campaign）并计入流量中心。</p>
    <fieldset class="set-group">
      <legend>新建短链</legend>
      <label>目标地址（站内路径如 /post/xxx，或完整 http(s) 链接）</label>
      <input type="text" id="sl-target" placeholder="/post/你的文章-slug" />
      <label>渠道名称（用于 UTM 与来源归因，如 wechat / gzh / zhihu）</label>
      <input type="text" id="sl-channel" placeholder="wechat" />
      <label>备注标题（选填）</label>
      <input type="text" id="sl-title" placeholder="公众号推文引流" />
      <label>自定义短码（选填，留空自动生成）</label>
      <input type="text" id="sl-code" placeholder="3–24 位字母数字" />
      <button type="button" class="btn btn-primary" id="sl-create" style="margin-top:12px">创建短链</button>
    </fieldset>
    <fieldset class="set-group">
      <legend>已有短链（${links.length}）</legend>
      ${links.length ? `<div style="display:grid;gap:8px">${links.map((l) => `
        <div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px">
          <div style="min-width:0;flex:1">
            <b><a href="/s/${escHtml(l.code)}" target="_blank">${escHtml(d.host || location.host)}/s/${escHtml(l.code)}</a></b>
            <div class="muted" style="font-size:12px">${escHtml(l.title || l.target)} · 渠道 ${escHtml(l.channel || "direct")} · <b>${l.clicks || 0}</b> 次点击 · ${fmtDate(l.created_at)}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-sm" data-sl-copy="${escHtml(l.code)}">复制链接</button>
            <button type="button" class="btn btn-sm" data-sl-del="${escHtml(l.code)}">删除</button>
          </div>
        </div>`).join("")}</div>` : `<p class="muted">暂无短链。</p>`}
    </fieldset>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  document.getElementById("sl-create").onclick = async () => {
    const body = {
      target: document.getElementById("sl-target").value.trim(),
      channel: document.getElementById("sl-channel").value.trim(),
      title: document.getElementById("sl-title").value.trim(),
      code: document.getElementById("sl-code").value.trim(),
    };
    const r = await api("/admin/shortlinks", { method: "POST", body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { toast(`已创建 /s/${j.code}`); renderShortlinks(); }
    else toast(j.error || "创建失败");
  };
  wrap.querySelectorAll("[data-sl-copy]").forEach((b) => {
    b.onclick = async () => {
      const url = `${location.origin}/s/${b.getAttribute("data-sl-copy")}`;
      try { await navigator.clipboard.writeText(url); toast("短链已复制"); } catch { toast(url); }
    };
  });
  wrap.querySelectorAll("[data-sl-del]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm("确定删除这条短链？")) return;
      const r = await api(`/admin/shortlinks/${encodeURIComponent(b.getAttribute("data-sl-del"))}`, { method: "DELETE" });
      if (r.ok) { toast("已删除"); renderShortlinks(); }
    };
  });
}

async function renderCrawlCenter() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const [crawl, push] = await Promise.all([
    (await api("/admin/crawl")).json().catch(() => ({})),
    (await api("/admin/push-status")).json().catch(() => ({})),
  ]);
  const history = crawl.history || [];
  const ix = push.indexnow || { items: [], total: 0, ok: 0, failed: 0 };
  const hooks = push.webhooks || [];
  const wrap = el(`<div class="form">
    <h2 style="margin:0">全站巡检与推送状态</h2>
    <p class="muted">按需检查站内链接与图片可达性，并集中查看 IndexNow / Webhook 投递结果，支持失败补推。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">
      <button type="button" class="btn btn-primary" id="crawl-run" data-scope="all"><i data-lucide="scan-search"></i> 全站巡检（链接 + 图片）</button>
      <button type="button" class="btn" id="crawl-links" data-scope="links">仅查内链</button>
      <button type="button" class="btn" id="crawl-images" data-scope="images">仅查图片</button>
    </div>
    <div id="crawl-result"></div>
    <fieldset class="set-group">
      <legend>推送状态 · IndexNow（成功 ${ix.ok} / 失败 ${ix.failed} / 共 ${ix.total}）</legend>
      ${ix.items.length ? `<div style="max-height:260px;overflow:auto">${ix.items.map((x) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:12px">
          <span>${x.status === 200 ? "✅" : "❌"} ${escHtml(x.url)} <span class="muted">${escHtml(String(x.resp || "").slice(0, 60))}</span></span>
          <span style="display:flex;gap:6px"><span class="muted">${fmtDate(x.created_at)}</span>${x.status === 200 ? "" : `<button type="button" class="btn btn-sm" data-retry="${escHtml(x.url)}">补推</button>`}</span>
        </div>`).join("")}</div>` : `<p class="muted">暂无 IndexNow 推送记录。</p>`}
    </fieldset>
    ${hooks.length ? `<fieldset class="set-group"><legend>Webhook 投递（最近 ${hooks.length} 条）</legend>
      ${hooks.map((h) => `<div style="padding:4px 0;font-size:12px">${String(h.detail || "").includes("err:") ? "❌" : "✅"} ${escHtml(h.target)} <span class="muted">${escHtml(h.detail || "")} · ${fmtDate(h.created_at)}</span></div>`).join("")}
    </fieldset>` : ""}
    <fieldset class="set-group">
      <legend>巡检历史</legend>
      ${history.length ? history.map((h) => `<div class="muted" style="padding:4px 0">${h.broken ? "⚠️" : "✅"} ${fmtDate(h.created_at)} · ${escHtml(h.scope)} · 检查 ${h.total} 项 · 异常 ${h.broken}</div>`).join("") : `<p class="muted">尚未执行巡检。</p>`}
    </fieldset>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  const run = async (scope) => {
    const btn = wrap.querySelector(`[data-scope="${scope}"]`);
    const box = document.getElementById("crawl-result");
    btn.disabled = true;
    box.innerHTML = `<p class="muted">巡检中，正在并发检测链接与图片…</p>`;
    try {
      const r = await api("/admin/crawl", { method: "POST", body: JSON.stringify({ scope }) });
      const j = await r.json().catch(() => ({}));
      box.innerHTML = `<fieldset class="set-group"><legend>本次巡检：检查 ${j.total || 0} 项，异常 ${j.brokenCount || 0} 项</legend>
        ${(j.broken || []).length ? (j.broken || []).map((b) => `<div style="padding:4px 0;color:var(--danger);font-size:12px">❌ ${escHtml(b.url)} (${b.status || "网络错误"}) · ${escHtml(b.from)}</div>`).join("") : `<p class="muted">全部可达，未发现死链或坏图。</p>`}
      </fieldset>`;
      toast(`巡检完成：${j.brokenCount || 0} 处异常`);
    } catch { toast("巡检请求异常"); }
    finally { btn.disabled = false; }
  };
  wrap.querySelectorAll("[data-scope]").forEach((b) => { b.onclick = () => run(b.getAttribute("data-scope")); });
  wrap.querySelectorAll("[data-retry]").forEach((b) => {
    b.onclick = async () => {
      const r = await api("/admin/push/retry", { method: "POST", body: JSON.stringify({ url: b.getAttribute("data-retry") }) });
      toast(r.ok ? "已补推 IndexNow" : "补推失败");
      if (r.ok) renderCrawlCenter();
    };
  });
}

async function renderNotifications() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const d = await (await api("/admin/notifications")).json().catch(() => ({}));
  const items = d.items || [];
  const wrap = el(`<div class="form">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h2 style="margin:0">站内通知中心</h2>
      <button type="button" class="btn btn-sm" id="nt-readall">全部标为已读</button>
    </div>
    <p class="muted">未读 ${d.unread || 0} 条 · 由发布、评论、导入、AI 批量与巡检自动触发。</p>
    ${items.length ? `<div style="display:grid;gap:8px">${items.map((n) => `
      <div class="dash-card" style="padding:10px 12px;opacity:${n.read ? 0.65 : 1}">
        <div style="display:flex;justify-content:space-between;gap:10px">
          <b>${n.read ? "·" : "🔔"} ${escHtml(n.title)}</b>
          <span class="muted" style="font-size:12px">${fmtDate(n.created_at)}</span>
        </div>
        <div class="muted" style="font-size:12px;margin-top:4px">${escHtml(n.body || "")}</div>
      </div>`).join("")}</div>` : `<p class="muted">暂无通知。</p>`}
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  document.getElementById("nt-readall").onclick = async () => {
    await api("/admin/notifications/read", { method: "POST", body: "{}" });
    toast("已全部标为已读");
    renderNotifications();
    loadBellBadge();
  };
}

// 顶栏通知铃铛：未读徽标 + 点击展开最近 10 条
async function loadBellBadge() {
  const badge = document.getElementById("adminBellBadge");
  if (!badge) return;
  try {
    const d = await (await api("/admin/notifications")).json();
    badge.textContent = d.unread > 0 ? String(d.unread > 99 ? "99+" : d.unread) : "";
    badge.style.display = d.unread > 0 ? "inline-flex" : "none";
  } catch {}
}

function bindAdminBell() {
  const bell = document.getElementById("adminBell");
  if (!bell || bell.dataset.bound) return;
  bell.dataset.bound = "1";
  loadBellBadge();
  bell.onclick = async () => {
    const panel = document.getElementById("adminBellPanel");
    if (!panel) return;
    const show = panel.hidden;
    panel.hidden = !show;
    if (!show) return;
    panel.innerHTML = `<div class="muted" style="padding:12px">加载中…</div>`;
    const d = await (await api("/admin/notifications")).json().catch(() => ({}));
    const items = (d.items || []).slice(0, 10);
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid var(--border)">
        <b>站内通知</b>
        <button type="button" class="btn btn-sm" id="bell-read">全部已读</button>
      </div>
      <div style="max-height:320px;overflow:auto">${items.length ? items.map((n) => `
        <div style="padding:9px 12px;border-bottom:1px solid var(--border);opacity:${n.read ? 0.65 : 1}">
          <div style="font-size:13px;font-weight:${n.read ? 400 : 600}">${n.read ? "" : "🔔 "}${escHtml(n.title)}</div>
          <div class="muted" style="font-size:11px;margin-top:2px">${escHtml(n.body || "")} · ${fmtDate(n.created_at)}</div>
        </div>`).join("") : `<div class="muted" style="padding:14px">暂无通知</div>`}</div>
      <a href="#/admin/notifications" class="admin-menu-item" id="bell-more">查看全部通知 →</a>`;
    const rd = document.getElementById("bell-read");
    if (rd) rd.onclick = async () => {
      await api("/admin/notifications/read", { method: "POST", body: "{}" });
      panel.hidden = true;
      loadBellBadge();
    };
    const more = document.getElementById("bell-more");
    if (more) more.onclick = () => { panel.hidden = true; };
  };
  document.addEventListener("click", (e) => {
    const panel = document.getElementById("adminBellPanel");
    if (panel && !panel.hidden && !bell.contains(e.target) && !panel.contains(e.target)) panel.hidden = true;
  });
}

async function renderSnapshots() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const d = await (await api("/admin/snapshots")).json().catch(() => ({}));
  const list = d.snapshots || [];
  const wrap = el(`<div class="form">
    <h2 style="margin:0">站点时光机</h2>
    <p class="muted">创建带备注的整站快照（文章、设置、评论），可预览差异并确认后一键回滚；回滚不会删除快照之后新增的文章。最多保留 10 份。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">
      <input type="text" id="snap-label" placeholder="快照备注，例如：合集改版前" style="flex:1;min-width:240px" />
      <button type="button" class="btn btn-primary" id="snap-create"><i data-lucide="camera"></i> 创建快照</button>
    </div>
    <div id="snap-diff"></div>
    <fieldset class="set-group">
      <legend>历史快照（${list.length}）</legend>
      ${list.length ? `<div style="display:grid;gap:8px">${list.map((s) => `
        <div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px">
          <div><b>#${s.id} ${escHtml(s.label)}</b><div class="muted" style="font-size:12px">${fmtDate(s.created_at)} · ${s.created_by} · ${((s.bytes || 0) / 1024).toFixed(0)} KB</div></div>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-sm" data-snap-diff="${s.id}">对比差异</button>
            <button type="button" class="btn btn-sm" data-snap-restore="${s.id}">回滚</button>
          </div>
        </div>`).join("")}</div>` : `<p class="muted">暂无快照，建议在做批量改动前先创建一份。</p>`}
    </fieldset>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  const reload = () => renderSnapshots();
  document.getElementById("snap-create").onclick = async () => {
    const r = await api("/admin/snapshots", { method: "POST", body: JSON.stringify({ label: document.getElementById("snap-label").value.trim() }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { toast(`已创建快照：${j.posts} 篇文章`); reload(); } else toast(j.error || "创建失败");
  };
  wrap.querySelectorAll("[data-snap-diff]").forEach((b) => {
    b.onclick = async () => {
      const id = b.getAttribute("data-snap-diff");
      const box = document.getElementById("snap-diff");
      box.innerHTML = `<p class="muted">计算差异…</p>`;
      const j = await (await api(`/admin/snapshots/${id}/diff`)).json().catch(() => ({}));
      box.innerHTML = `<fieldset class="set-group"><legend>快照 #${id} ${escHtml(j.label || "")} 与当前对比</legend>
        <p class="muted">快照 ${j.snapshotPosts || 0} 篇 / 当前 ${j.currentPosts || 0} 篇 · 变更 ${(j.changed || []).length} 篇 · 快照后新增 ${(j.added || []).length} 篇</p>
        ${(j.changed || []).map((x) => `<div style="padding:3px 0;font-size:12px">✏️ #${x.id} ${escHtml(x.title)}：${escHtml(x.kind)}</div>`).join("")}
        ${(j.added || []).map((x) => `<div class="muted" style="padding:3px 0;font-size:12px">➕ #${x.id} ${escHtml(x.title)}（快照后新增，回滚不删）</div>`).join("")}
      </fieldset>`;
    };
  });
  wrap.querySelectorAll("[data-snap-restore]").forEach((b) => {
    b.onclick = async () => {
      const id = b.getAttribute("data-snap-restore");
      if (!confirm(`确定回滚到快照 #${id}？当前已存在的文章会被快照内容覆盖，此操作不可撤销。`)) return;
      if (!confirm("再次确认：真的要执行整站回滚吗？")) return;
      const r = await api(`/admin/snapshots/${id}/restore`, { method: "POST", body: JSON.stringify({ confirm: true }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { toast(`已回滚：更新 ${j.updated} / 补回 ${j.inserted}`); reload(); } else toast(j.error || "回滚失败");
    };
  });
}

async function renderHealth() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const d = await (await api("/admin/health")).json().catch(() => ({}));
  const card = (title, rows, empty) => `<fieldset class="set-group"><legend>${title}</legend>
    ${rows.length ? rows.map((x) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px">
      <span><a href="#/admin/edit/${x.id}">${escHtml(x.title)}</a> <span class="muted">· ${x.views} 阅读 / ${x.reactions} 赞 / ${x.comments} 评 / ${x.ageDays} 天未更新</span></span>
      <b>${x.score} 分</b></div>`).join("") : `<p class="muted">${empty}</p>`}
  </fieldset>`;
  const wrap = el(`<div class="form">
    <h2 style="margin:0">内容健康分与互动排行</h2>
    <p class="muted">全站均分 <b>${d.average || 0}</b> / 100 · 基于基础质量 45 分 + 流量 20 分 + 互动 15 分 + 新鲜度 10 分（合计 90 分按比例归一化）。</p>
    ${card("🏆 优质内容（≥75 分）", d.top || [], "暂无高分文章")}
    ${card("⚠️ 高流量低互动", d.highTrafficLowEngagement || [], "没有高流量零互动文章")}
    ${card("🕰 待更新老文章（>180 天）", d.stale || [], "全部文章都在半年内更新过")}
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
}

async function renderViewer() {
  const app = adminMain();
  app.innerHTML = adminSkeleton();
  const [tokens, ov] = await Promise.all([
    (await api("/admin/viewer")).json().catch(() => ({})),
    (await api("/viewer/overview")).json().catch(() => ({})),
  ]);
  const list = tokens.tokens || [];
  const wrap = el(`<div class="form">
    <h2 style="margin:0">只读访客口令（viewer 角色）</h2>
    <p class="muted">口令持有者只能查看只读数据总览（<code>#/viewer</code>），无法进入后台管理或调用任何写接口。可随时吊销。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">
      <input type="text" id="vw-label" placeholder="访客备注，例如：给编辑朋友看" style="flex:1;min-width:200px" />
      <select id="vw-days"><option value="7">7 天</option><option value="30" selected>30 天</option><option value="90">90 天</option></select>
      <button type="button" class="btn btn-primary" id="vw-create">生成口令</button>
    </div>
    <div id="vw-new"></div>
    <fieldset class="set-group"><legend>已发口令（${list.length}）</legend>
      ${list.length ? list.map((t) => `<div class="dash-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px">
        <div><b>${escHtml(t.label)}</b><div class="muted" style="font-size:12px">${escHtml(t.token.slice(0, 8))}… · 到期 ${fmtDate(t.expires_at)} · 使用 ${t.hits} 次${t.last_used ? ` · 最近 ${fmtDate(t.last_used)}` : ""}</div></div>
        <button type="button" class="btn btn-sm" data-vw-del="${escHtml(t.token)}">吊销</button>
      </div>`).join("") : `<p class="muted">尚未生成访客口令。</p>`}
    </fieldset>
    <fieldset class="set-group"><legend>只读总览预览</legend>
      <div class="muted">文章 ${ov.posts || 0} · 累计阅读 ${ov.views || 0} · 评论 ${ov.comments || 0} · 近 30 天访问 ${ov.visits30d || 0}</div>
    </fieldset>
  </div>`);
  app.innerHTML = "";
  app.appendChild(wrap);
  document.getElementById("vw-create").onclick = async () => {
    const r = await api("/admin/viewer", { method: "POST", body: JSON.stringify({ label: document.getElementById("vw-label").value.trim(), days: Number(document.getElementById("vw-days").value) }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      document.getElementById("vw-new").innerHTML = `<div class="dash-card" style="padding:12px"><b>新口令（仅显示一次）：</b><code id="vw-token">${escHtml(j.token)}</code><div class="muted" style="font-size:12px;margin-top:6px">访客在 <a href="#/viewer">#/viewer</a> 页面输入即可进入只读总览。</div></div>`;
      toast("口令已生成"); renderViewer();
    } else toast(j.error || "生成失败");
  };
  wrap.querySelectorAll("[data-vw-del]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm("确定吊销该访客口令？")) return;
      await api(`/admin/viewer/${encodeURIComponent(b.getAttribute("data-vw-del"))}`, { method: "DELETE" });
      toast("已吊销"); renderViewer();
    };
  });
}

// 只读访客看板：viewer 登录后进入，不加载任何后台管理模块与写操作
async function renderViewerBoard() {
  const app = document.getElementById("app");
  const d = await (await api("/viewer/overview")).json().catch(() => ({}));
  if (!d.role) {
    app.innerHTML = `<div class="login-card form">
      <h2>只读访客入口</h2>
      <p class="muted">输入管理员提供的访客口令，查看站点只读数据总览。</p>
      <label>访客口令</label>
      <input type="password" id="viewer-pass" placeholder="粘贴口令" />
      <button type="button" class="btn btn-primary" id="viewer-login" style="margin-top:12px">进入只读总览</button>
      <div id="viewer-err" class="muted" style="margin-top:8px"></div>
      <button type="button" class="btn" id="viewer-back" style="margin-top:16px">← 返回首页</button>
    </div>`;
    document.getElementById("viewer-login").onclick = async () => {
      const r = await api("/auth/viewer/login", { method: "POST", body: JSON.stringify({ token: document.getElementById("viewer-pass").value.trim() }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) renderViewerBoard();
      else document.getElementById("viewer-err").textContent = j.error || "口令无效";
    };
    document.getElementById("viewer-back").onclick = () => { location.hash = "#/"; };
    return;
  }
  app.innerHTML = `<div class="form" style="max-width:860px;margin:40px auto">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h2 style="margin:0">站点只读总览</h2>
      <button type="button" class="btn btn-sm" id="viewer-out">退出访客模式</button>
    </div>
    <div class="muted" style="margin-top:6px">当前身份：只读访客（viewer）· 仅可阅读，不能修改任何内容</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:18px 0">
      ${[["文章", d.posts], ["累计阅读", d.views], ["已通过评论", d.comments], ["近 30 天访问", d.visits30d]].map(([k, v]) => `<div class="dash-card" style="padding:14px"><div class="muted" style="font-size:12px">${k}</div><div style="font-size:24px;font-weight:700;margin-top:4px">${v || 0}</div></div>`).join("")}
    </div>
    <fieldset class="set-group"><legend>热门搜索词</legend>
      ${(d.topKeywords || []).length ? (d.topKeywords || []).map((k) => `<div class="muted" style="padding:4px 0">${escHtml(k.keyword)} · ${k.n} 次</div>`).join("") : `<p class="muted">暂无搜索记录</p>`}
    </fieldset>
    <fieldset class="set-group"><legend>最近操作（只读审计）</legend>
      ${(d.recentAudit || []).map((a) => `<div class="muted" style="padding:4px 0;font-size:12px">${fmtDate(a.created_at)} · ${escHtml(a.action)} · ${escHtml(a.target || "")}</div>`).join("") || `<p class="muted">暂无记录</p>`}
    </fieldset>
  </div>`;
  document.getElementById("viewer-out").onclick = async () => {
    await api("/auth/viewer/logout", { method: "POST", body: "{}" });
    location.hash = "#/";
  };
}
