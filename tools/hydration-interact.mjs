// R28 交互回归：验证 hydration 后首页排序/跳页、文章页内部跳转仍正常。
import { spawn } from "node:child_process";
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9910 + Math.floor(Math.random() * 60);
const BASE = process.argv[2] || "http://127.0.0.1:8787";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = async (p) => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
  "--no-default-browser-check", `--remote-debugging-port=${PORT}`, "--window-size=1440,1000",
  "--user-data-dir=" + (process.env.TEMP || "/tmp") + "/hyinter-" + Date.now(), "about:blank"], { stdio: "ignore" });
let ws, id = 0; const pending = new Map(); const errors = [];
function send(method, params = {}) { const n = ++id; ws.send(JSON.stringify({ id: n, method, params })); return new Promise((res, rej) => { pending.set(n, { res, rej }); setTimeout(() => { if (pending.has(n)) { pending.delete(n); rej(new Error("timeout " + method)); } }, 30000); }); }
async function ev(expr) { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; }
async function nav(url) { await send("Page.navigate", { url }); await sleep(3000); }
try {
  let t = null; for (let i = 0; i < 40; i++) { try { t = await getJSON("/json/list"); if (t?.length) break; } catch {} await sleep(250); }
  if (!t?.length) throw new Error("Chrome 未就绪");
  ws = new WebSocket(t[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push((m.params.exceptionDetails?.exception?.description || "").split("\n")[0]); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  await send("Runtime.enable"); await send("Page.enable");

  const out = {};
  // 首页：点排序 chip → 列表重绘成功
  await nav(BASE + "/");
  out.homeHydration = await ev(`document.getElementById('app').getAttribute('data-ssr-view')`);
  out.homeSortClick = await ev(`(function(){var c=document.querySelector('.cat-chip[data-sort="views"]');if(!c)return 'no-chip';c.click();return document.querySelectorAll('#homeBody .post-card').length>0?'ok':'empty';})()`);
  // 首页：点文章卡 → 进入文章页
  out.cardNav = await ev(`(function(){var a=document.querySelector('#homeBody .post-card a');if(!a)return 'no-card';a.click();return location.hash;})()`);
  await sleep(2000);
  out.cardNavResult = await ev(`({hash:location.hash,hasPost:!!document.getElementById('postContent')})`);

  // 文章页直达：点返回链接回首页
  await nav(BASE + "/post/hydration-test");
  out.postHydration = await ev(`document.getElementById('app').getAttribute('data-ssr-view')`);
  out.postBackClick = await ev(`(function(){var a=document.querySelector('.post-back');if(!a)return 'no-back';a.click();return location.hash;})()`);
  await sleep(1500);
  out.postBackResult = await ev(`({hash:location.hash,hasHero:!!document.querySelector('.hero')})`);

  console.log(JSON.stringify({ pass: out.homeHydration === "hydrated" && out.homeSortClick === "ok" && out.postHydration === "hydrated" && out.postBackClick === "#/" && out.postBackResult?.hasHero && errors.length === 0, out, errors }, null, 2));
} catch (e) { console.error("INTERACT CHECK FAILED:", e.message); process.exitCode = 1; }
finally { try { chrome.kill("SIGKILL"); } catch {} }
