/// <reference types="@cloudflare/workers-types" />
/** 同构 Markdown → HTML 渲染器（服务端 Astro 与浏览器 markdown.js 共用同一份逻辑）。
 *
 *  R28：为「真 hydration」把服务端与浏览器的正文渲染统一。输出的 DOM 必须逐字节一致，
 *  否则 app.js 跳过首屏重建后，标题锚点 / 代码块结构 / 目录会与客户端预期失配。
 *  注意：本文件与 public/js/markdown.js 的 renderMarkdown 保持同步；改动其一必须同步另一处。
 */

export function escapeHtml(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

function inlineMd(text: unknown): string {
  let s = escapeHtml(text);
  s = s.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt: string, url: string) => `<img alt="${alt}" src="${url}" loading="lazy" decoding="async" />`);
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t: string, url: string) => `<a href="${url}" target="_blank" rel="noopener">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return s;
}

function slugify(text: string, taken: Set<string>): string {
  let base = String(text).toLowerCase().replace(/[^\w一-龥]+/g, "-").replace(/^-+|-+$/g, "") || "h";
  let slug = base, n = 1;
  while (taken.has(slug)) { slug = base + "-" + n; n++; }
  return slug;
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim());
}

function renderToc(headings: Array<{ level: number; text: string; slug: string }>): string {
  if (!headings.length) return "";
  const minLevel = Math.min(...headings.map((h) => h.level));
  let out = '<nav class="toc"><div class="toc-title">📑 目录</div><ul>';
  for (const h of headings) {
    const lvl = h.level - minLevel + 1;
    out += `<li class="toc-l${lvl}"><a href="#${h.slug}" onclick="event.preventDefault();scrollToAnchor('${h.slug}')">${inlineMd(h.text)}</a></li>`;
  }
  out += "</ul></nav>\n";
  return out;
}

interface MdOptions { toc?: boolean }

export function renderMarkdown(src: string, opts: MdOptions = {}): string {
  if (!src) return "";
  const autoToc = !(opts && opts.toc === false);
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let i = 0;
  let para: string[] = [];

  const headings: Array<{ idx: number; level: number; text: string; slug: string }> = [];
  const slugTaken = new Set<string>();
  {
    let j = 0;
    while (j < lines.length) {
      if (/^```/.test(lines[j])) { j++; while (j < lines.length && !/^```/.test(lines[j])) j++; j++; continue; }
      const m = lines[j].match(/^(#{1,6})\s+(.*)$/);
      if (m) {
        const text = m[2].trim();
        const slug = slugify(text, slugTaken);
        slugTaken.add(slug);
        headings.push({ idx: j, level: m[1].length, text, slug });
      }
      j++;
    }
  }
  const slugMap = new Map<number, string>();
  headings.forEach((h) => slugMap.set(h.idx, h.slug));

  const flushPara = () => {
    if (para.length) {
      html += `<p>${inlineMd(para.join(" "))}</p>\n`;
      para = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      flushPara();
      const langMatch = line.match(/^```\s*([\w+#.-]*)/);
      const lang = langMatch && langMatch[1] ? langMatch[1] : "";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      const cls = lang ? ` class="language-${lang}"` : "";
      const langLabel = lang ? `<span class="code-lang">${lang}</span>` : `<span class="code-lang"></span>`;
      html += `<div class="code-block">` +
        `<div class="code-head">${langLabel}` +
        `<span class="code-tools">` +
        `<button class="code-toggle" type="button" onclick="toggleCodeBlock(this)" title="折叠/展开">▾</button>` +
        `<button class="copy-btn" type="button" onclick="copyCode(this)">复制</button>` +
        `</span></div>` +
        `<pre><code${cls}>${escapeHtml(buf.join("\n"))}</code></pre></div>\n`;
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1])) {
      flushPara();
      const header = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) => {
        const t = c.trim();
        if (t.startsWith(":") && t.endsWith(":")) return "center";
        if (t.endsWith(":")) return "right";
        if (t.startsWith(":")) return "left";
        return "";
      });
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      let t = '<div class="table-wrap"><table>';
      t += "<thead><tr>" + header.map((h, idx) => `<th${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ""}>${inlineMd(h)}</th>`).join("") + "</tr></thead>";
      t += "<tbody>" + rows.map((r) => "<tr>" + r.map((c, idx) => `<td${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ""}>${inlineMd(c)}</td>`).join("") + "</tr>").join("") + "</tbody>";
      t += "</table></div>\n";
      html += t;
      continue;
    }

    if (/^\[TOC\]$/i.test(line.trim())) {
      flushPara();
      html += renderToc(headings);
      i++;
      continue;
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushPara();
      const level = h[1].length;
      const slug = slugMap.get(i) || "";
      html += `<h${level} id="${slug}">${inlineMd(h[2])}</h${level}>\n`;
      i++;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      flushPara();
      html += "<hr/>\n";
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, "")); i++; }
      html += `<blockquote>${inlineMd(buf.join(" "))}</blockquote>\n`;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(`<li>${inlineMd(lines[i].replace(/^[-*]\s+/, ""))}</li>`); i++; }
      html += `<ul>${items.join("")}</ul>\n`;
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(`<li>${inlineMd(lines[i].replace(/^\d+\.\s+/, ""))}</li>`); i++; }
      html += `<ol>${items.join("")}</ol>\n`;
      continue;
    }

    if (line.trim() === "") { flushPara(); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flushPara();

  const subHeadings = headings.filter((h) => h.level >= 2);
  if (autoToc && !html.includes('class="toc"') && subHeadings.length >= 2) {
    const toc = renderToc(subHeadings);
    const m = html.match(/^<h1[^>]*>[\s\S]*?<\/h1>/);
    if (m) html = html.slice(0, m[0].length) + "\n" + toc + html.slice(m[0].length);
    else html = toc + html;
  }
  return html;
}
