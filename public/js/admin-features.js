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
