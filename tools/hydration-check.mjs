// R28 真 hydration 验证：确认 Astro 直出的首屏 DOM 未被 SPA 重绘。
// 原理：用 CDP 在文档创建初期给 #app 的关键子元素打一个哨兵属性；
// 若 SPA 执行了 innerHTML 重建，哨兵随旧 DOM 一起消失；hydration 正确时哨兵保留。
import { spawn } from "node:child_process";
import fs from "node:fs";

const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9700 + Math.floor(Math.random() * 200);
const URL_ = process.argv[2] || "http://127.0.0.1:8787/post/hydration-test";
const EXPECT = process.argv[3] || "post";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = async (p) => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
  "--no-default-browser-check", `--remote-debugging-port=${PORT}`,
  ...(process.argv.includes("--insecure") ? ["--ignore-certificate-errors"] : []),
  "--window-size=1440,1000",
  "--user-data-dir=" + (process.env.TEMP || "/tmp") + "/hydration-" + Date.now(),
  "about:blank",
], { stdio: "ignore" });

let ws; let id = 0;
const pending = new Map();
const errors = [];
function send(method, params = {}) {
  const n = ++id;
  ws.send(JSON.stringify({ id: n, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(n, { resolve, reject });
    setTimeout(() => { if (pending.has(n)) { pending.delete(n); reject(new Error("timeout " + method)); } }, 30000);
  });
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

try {
  let targets = null;
  for (let i = 0; i < 40; i++) {
    try { targets = await getJSON("/json/list"); if (targets?.length) break; } catch {}
    await sleep(250);
  }
  if (!targets?.length) throw new Error("Chrome 未就绪");
  const page = targets.find((t) => t.type === "page") || targets[0];
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || "").split("\n")[0]);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push((m.params.args || []).map((a) => a.value || a.description || "").join(" ").slice(0, 200));
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  };
  await send("Page.enable");
  await send("Runtime.enable");

  // 在文档脚本执行前注入：DOM 就绪后给 #app 直接子元素打哨兵属性（MutationObserver 不可靠，用 DOMContentLoaded 后首个微任务）
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      document.addEventListener("DOMContentLoaded", function () {
        var app = document.getElementById("app");
        if (app && app.firstElementChild) {
          app.firstElementChild.setAttribute("data-hydrate-sentinel", "kept");
          window.__SENTINEL_SET__ = true;
        }
        // 文章页右侧悬浮目录由服务端直出，客户端 hydration 必须保留这两个节点
        var tocList = document.querySelector("#articleToc .toc-list");
        if (tocList) {
          tocList.setAttribute("data-toc-sentinel", "kept");
          window.__TOC_NODE__ = tocList;
          window.__TOC_SENTINEL_SET__ = true;
        }
        var ring = document.getElementById("tocRing");
        if (ring) { ring.setAttribute("data-ring-sentinel", "kept"); window.__RING_NODE__ = ring; }
      });
    `,
  });

  await send("Page.navigate", { url: URL_ });
  await sleep(4000);

  const result = await evaluate(`(function(){
    var app = document.getElementById("app");
    var first = app && app.firstElementChild;
    return {
      sentinelSet: !!window.__SENTINEL_SET__,
      sentinelKept: !!(first && first.getAttribute("data-hydrate-sentinel") === "kept"),
      ssrView: app ? app.getAttribute("data-ssr-view") : null,
      hasHero: !!document.querySelector(".hero"),
      hasPostContent: !!document.getElementById("postContent"),
      hasCodeBlock: !!document.querySelector(".code-block"),
      headingIds: Array.prototype.map.call(document.querySelectorAll(".content h2"), function(h){return h.id;}).slice(0,4),
      tocItems: document.querySelectorAll("[data-toc]").length,
      tocSentinelSet: !!window.__TOC_SENTINEL_SET__,
      tocNodeKept: !!(window.__TOC_NODE__ && document.contains(window.__TOC_NODE__)),
      ringNodeKept: !!(window.__RING_NODE__ && document.contains(window.__RING_NODE__)),
      title: document.title
    };
  })()`);

  // 服务端直出了目录时，客户端必须保留原节点（不得 innerHTML 重建）；短文无目录则不强制
  const tocOk = !result.tocSentinelSet || (result.tocNodeKept && result.ringNodeKept);
  const pass = result.sentinelSet && result.sentinelKept && result.ssrView === "hydrated" && tocOk &&
    (EXPECT === "home" ? result.hasHero : result.hasPostContent);
  console.log(JSON.stringify({ url: URL_, expect: EXPECT, pass, result, errors }, null, 2));
} catch (e) {
  console.error("HYDRATION CHECK FAILED:", e.message);
  process.exitCode = 1;
} finally {
  try { chrome.kill("SIGKILL"); } catch {}
}
