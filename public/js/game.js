/* 打怪拾荒 · 网页版 —— 呼应博客《Python 游戏 AI 代理实战合集》
 * 纯 Canvas + 原生 JS，零素材（emoji 渲染），按需加载（/js/game.min.js）。
 * 玩法：手动模式（WASD/方向键 + 空格攻击，移动端摇杆）与 AI 自动模式
 * （有限状态机 gather→hunt→sell + BFS 网格寻路，对应合集第 5/6 章）。
 * 排行榜走 /api/game/*（Cloudflare D1）。
 */
(function () {
  "use strict";

  const TILE = 32, W = 42, H = 26;
  const AI_MODE = { GATHER: "gather", HUNT: "hunt", SELL: "sell" };
  const KINDS = [
    { emoji: "🟢", name: "史莱姆", speed: 1.6, hp: 30, atk: 8, score: 1, drop: 1 },
    { emoji: "🦇", name: "蝙蝠", speed: 2.6, hp: 20, atk: 6, score: 2, drop: 1 },
    { emoji: "👺", name: "哥布林", speed: 1.9, hp: 55, atk: 14, score: 3, drop: 2 },
  ];
  const LOOT = [
    { emoji: "🪙", value: 5, weight: 6 },
    { emoji: "💵", value: 15, weight: 3 },
    { emoji: "💎", value: 40, weight: 1 },
  ];

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function ri(a, b) { return Math.floor(rnd(a, b + 1)); }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  function weightedLoot() {
    const total = LOOT.reduce((n, l) => n + l.weight, 0);
    let r = Math.random() * total;
    for (const l of LOOT) { if ((r -= l.weight) <= 0) return l; }
    return LOOT[0];
  }

  window.renderGame = function (root) {
    // ── 骨架 ──
    root.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "game-wrap";
    wrap.innerHTML = `
      <div class="game-hud">
        <div class="game-hud-left">
          <span class="game-hp"><i>❤️</i><b id="gHpBar"><span id="gHpFill"></span></b><em id="gHpTxt">100</em></span>
          <span class="game-stat">💰 <b id="gCoins">0</b></span>
          <span class="game-stat">🎒 <b id="gBag">0/12</b></span>
          <span class="game-stat">⚔️ <b id="gKills">0</b></span>
          <span class="game-stat">⏱️ <b id="gTime">0:00</b></span>
        </div>
        <div class="game-hud-right">
          <button type="button" class="btn btn-sm" id="gModeBtn">🤖 AI 自动模式</button>
          <button type="button" class="btn btn-sm" id="gSoundBtn">🔊</button>
        </div>
      </div>
      <div class="game-stage"><canvas id="gCanvas"></canvas>
        <div class="game-touch" id="gTouchUI">
          <button type="button" class="game-atk" id="gAtkBtn">⚔️</button>
        </div>
      </div>
      <p class="game-tip" id="gTip">WASD / 方向键移动 · 空格攻击 · 靠近掉落物自动拾取 · 回到 🏕 商店出售换金币 · 也可以把操作交给 AI（状态机 + 寻路，对应合集第 5、6 章）</p>
      <div class="game-board" id="gBoard">
        <div class="game-board-card">
          <h3>🏆 打怪拾荒排行榜</h3>
          <ol class="game-lb" id="gLb"><li class="muted">加载中…</li></ol>
          <p class="muted game-lb-note">得分 = 金币×10 + 击杀×100 + 存活秒数</p>
        </div>
      </div>
      <div class="game-overlay" id="gOverlay">
        <div class="game-overlay-card">
          <h3 id="gOvTitle">打怪拾荒 · 网页版</h3>
          <div id="gOvBody" class="game-ov-body">
            <p>在沙盒地图里击杀怪物、拾取掉落物，背包满了回 🏕 出售。</p>
            <p class="muted">桌面：WASD / 方向键移动，空格攻击 · 手机：左半屏拖动摇杆，右下按钮攻击。</p>
            <label class="game-name-row">署名 <input id="gName" maxlength="12" placeholder="匿名猎人" /></label>
          </div>
          <div class="game-ov-actions">
            <button type="button" class="btn btn-primary" id="gStart">开始游戏</button>
            <button type="button" class="btn" id="gStartAi">🤖 看 AI 玩</button>
          </div>
        </div>
      </div>`;
    root.appendChild(wrap);

    const $ = (id) => document.getElementById(id);
    const canvas = $("gCanvas"), ctx = canvas.getContext("2d");
    const hpFill = $("gHpFill"), hpTxt = $("gHpTxt"), coinsEl = $("gCoins"), bagEl = $("gBag"), killsEl = $("gKills"), timeEl = $("gTime");
    const overlay = $("gOverlay"), ovTitle = $("gOvTitle"), ovBody = $("gOvBody"), tip = $("gTip");

    // ── 音效（WebAudio 振荡器，零素材）──
    let soundOn = true, actx = null;
    function beep(freq, dur, type, vol) {
      if (!soundOn) return;
      try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = type || "square"; o.frequency.value = freq;
        g.gain.setValueAtTime(vol || 0.04, actx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + (dur || 0.1));
        o.connect(g); g.connect(actx.destination);
        o.start(); o.stop(actx.currentTime + (dur || 0.1));
      } catch {}
    }
    $("gSoundBtn").onclick = () => { soundOn = !soundOn; $("gSoundBtn").textContent = soundOn ? "🔊" : "🔇"; };

    // ── 世界状态 ──
    let world, player, monsters, loots, particles, cam, running = false, aiMode = false, last = 0, raf = 0;
    let keys = {}, joy = { active: false, dx: 0, dy: 0 }, atkHeld = false, sellTimer = 0;
    const SHOP = { x: Math.floor(W / 2), y: Math.floor(H / 2) };

    function genWorld() {
      const solid = new Set();
      const key = (x, y) => x + "," + y;
      // 障碍（树/石）：避开出生点与商店周边
      let placed = 0, guard = 0;
      while (placed < Math.floor(W * H * 0.075) && guard++ < 3000) {
        const x = ri(1, W - 2), y = ri(1, H - 2);
        if (Math.abs(x - SHOP.x) + Math.abs(y - SHOP.y) < 4) continue;
        if (x <= 3 && y <= 3) continue;
        solid.add(key(x, y)); placed++;
      }
      world = { solid, deco: new Map() };
      for (const k of solid) world.deco.set(k, Math.random() < 0.7 ? "🌲" : "🪨");
    }
    const blocked = (x, y) => world.solid.has(x + "," + y) || x < 0 || y < 0 || x >= W || y >= H;

    function reset() {
      genWorld();
      player = { x: 1.5, y: 1.5, hp: 100, maxHp: 100, coins: 0, kills: 0, bag: [], atkCd: 0, hurtCd: 0, face: 1, alive: true, born: performance.now() };
      monsters = []; loots = []; particles = []; cam = { x: 0, y: 0 }; sellTimer = 0;
      for (let i = 0; i < 6; i++) spawnMonster();
    }

    function freeTileAwayFromPlayer() {
      for (let i = 0; i < 200; i++) {
        const x = ri(1, W - 2), y = ri(1, H - 2);
        if (blocked(x, y)) continue;
        if (Math.hypot(x - player.x, y - player.y) < 8) continue;
        return { x, y };
      }
      return { x: W - 2, y: H - 2 };
    }
    function spawnMonster() {
      if (monsters.length >= Math.min(4 + Math.floor(elapsedSec() / 25), 12)) return;
      const tier = elapsedSec() < 30 ? 0 : ri(0, Math.min(2, 1 + Math.floor(elapsedSec() / 60)));
      const k = KINDS[tier], pos = freeTileAwayFromPlayer();
      monsters.push({ ...k, x: pos.x + 0.5, y: pos.y + 0.5, hp: k.hp, maxHp: k.hp, cd: 0, wanderT: 0, wx: 0, wy: 0, flash: 0 });
    }
    function elapsedSec() { return running ? (performance.now() - player.born) / 1000 : (player ? (player.born ? (performance.now() - player.born) / 1000 : 0) : 0); }

    // ── BFS 寻路（网格，返回下一步方向）──
    function nextStep(sx, sy, tx, ty) {
      sx = Math.floor(sx); sy = Math.floor(sy); tx = Math.floor(tx); ty = Math.floor(ty);
      if (sx === tx && sy === ty) return null;
      const key = (x, y) => y * W + x;
      const prev = new Map([[key(sx, sy), -1]]);
      const q = [[sx, sy]];
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      while (q.length) {
        const [cx, cy] = q.shift();
        if (cx === tx && cy === ty) break;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx, ny = cy + dy, k = key(nx, ny);
          if (blocked(nx, ny) || prev.has(k)) continue;
          prev.set(k, key(cx, cy));
          q.push([nx, ny]);
        }
      }
      let cur = key(tx, ty);
      if (!prev.has(cur)) return null;
      while (prev.get(cur) !== key(sx, sy) && prev.get(cur) !== -1) cur = prev.get(cur);
      const px = cur % W, py = Math.floor(cur / W);
      return { dx: px - sx, dy: py - sy };
    }

    // ── 玩家操作 ──
    function moveVec() {
      let dx = 0, dy = 0;
      if (keys.w || keys.ArrowUp) dy -= 1;
      if (keys.s || keys.ArrowDown) dy += 1;
      if (keys.a || keys.ArrowLeft) dx -= 1;
      if (keys.d || keys.ArrowRight) dx += 1;
      if (joy.active) { dx += joy.dx; dy += joy.dy; }
      const len = Math.hypot(dx, dy);
      return len > 1 ? { dx: dx / len, dy: dy / len } : { dx, dy };
    }
    function tryAttack() {
      if (!player.alive || player.atkCd > 0) return;
      player.atkCd = 0.38;
      const target = nearestMonster(player.x, player.y, 2.2);
      beep(target ? 220 : 160, 0.06, "triangle", 0.03);
      const cx = player.x + (target ? (target.x - player.x) : player.face) * 0.8;
      const cy = player.y + (target ? (target.y - player.y) : 0) * 0.8;
      particles.push({ x: cx, y: cy, t: 0.18, kind: "slash" });
      for (const m of monsters) {
        if (Math.hypot(m.x - player.x, m.y - player.y) <= 2.2) {
          m.hp -= 12 + ri(0, 6); m.flash = 0.12;
          if (m.hp <= 0) killMonster(m);
        }
      }
    }
    function nearestMonster(x, y, maxD) {
      let best = null, bd = maxD * maxD;
      for (const m of monsters) { const d = (m.x - x) ** 2 + (m.y - y) ** 2; if (d < bd) { bd = d; best = m; } }
      return best;
    }
    function killMonster(m) {
      monsters.splice(monsters.indexOf(m), 1);
      player.kills++; player.hp = Math.min(player.maxHp, player.hp + 4);
      for (let i = 0; i < m.drop; i++) {
        const l = weightedLoot();
        loots.push({ ...l, x: m.x + rnd(-0.4, 0.4), y: m.y + rnd(-0.4, 0.4), t: 0 });
      }
      particles.push({ x: m.x, y: m.y, t: 0.35, kind: "pop", emoji: m.emoji });
      beep(90, 0.15, "sawtooth", 0.04);
    }
    function pickup() {
      for (let i = loots.length - 1; i >= 0; i--) {
        const l = loots[i];
        if (Math.hypot(l.x - player.x, l.y - player.y) > 1.25) continue;
        if (player.bag.length >= 12) break;
        loots.splice(i, 1); player.bag.push(l.value);
        particles.push({ x: l.x, y: l.y, t: 0.3, kind: "text", txt: "+" + l.value });
        beep(660, 0.08, "sine", 0.03);
      }
    }
    function sell() {
      if (!player.bag.length) return 0;
      const gained = player.bag.reduce((a, b) => a + b, 0);
      player.coins += gained; player.bag = [];
      player.hp = Math.min(player.maxHp, player.hp + 15);
      particles.push({ x: player.x, y: player.y - 0.6, t: 0.6, kind: "text", txt: "+" + gained + " 💰" });
      beep(880, 0.15, "sine", 0.05);
      return gained;
    }
    function damage(amount) {
      if (player.hurtCd > 0) return;
      player.hurtCd = 0.6; player.hp -= amount;
      beep(140, 0.12, "square", 0.05);
      if (player.hp <= 0) { player.hp = 0; endGame(); }
    }

    // ── AI 自动模式：有限状态机（对应合集第 6 章）──
    let aiState = AI_MODE.GATHER, aiPathT = 0;
    function aiStep(dt) {
      const distShop = Math.hypot(player.x - (SHOP.x + 0.5), player.y - (SHOP.y + 0.5));
      const hpLow = player.hp < 40;
      if (aiState !== AI_MODE.SELL && (player.bag.length >= 12 || (hpLow && distShop < 14) || (player.bag.length >= 5 && hpLow))) aiState = AI_MODE.SELL;
      else if (aiState === AI_MODE.SELL && !player.bag.length && !hpLow) aiState = AI_MODE.GATHER;
      else if (aiState === AI_MODE.GATHER && !loots.length && player.bag.length < 8) aiState = AI_MODE.HUNT;
      else if (aiState === AI_MODE.HUNT && (loots.length && Math.random() < 0.02 || player.bag.length >= 10)) aiState = AI_MODE.GATHER;

      let target = null;
      if (aiState === AI_MODE.SELL) target = { x: SHOP.x + 0.5, y: SHOP.y + 0.5 };
      else if (aiState === AI_MODE.GATHER) {
        let bd = Infinity;
        for (const l of loots) { const d = (l.x - player.x) ** 2 + (l.y - player.y) ** 2; if (d < bd) { bd = d; target = l; } }
        if (!target) target = nearestMonster(player.x, player.y, 25);
      } else target = nearestMonster(player.x, player.y, 25);

      if (distShop < 1.6 && player.bag.length) { sell(); if (!hpLow) aiState = AI_MODE.GATHER; }
      if (!target) { const v = moveVecIdle(); applyMove(v.dx, v.dy, dt); return; }
      aiPathT -= dt;
      if (aiPathT <= 0) {
        aiPathT = 0.25;
        const step = nextStep(player.x, player.y, target.x, target.y);
        if (step) { player.aiDir = { dx: step.dx, dy: step.dy }; }
        else player.aiDir = { dx: Math.sign(target.x - player.x), dy: Math.sign(target.y - player.y) };
      }
      const d = player.aiDir || { dx: 0, dy: 0 };
      const dist = Math.hypot(target.x - player.x, target.y - player.y);
      if (aiState === AI_MODE.HUNT || (target.emoji && target.hp !== undefined)) {
        if (dist < 1.9) tryAttack();
        if (dist < 1.2) { applyMove(0, 0, dt); return; } // 贴脸时停住输出
      }
      applyMove(d.dx, d.dy, dt);
    }
    function moveVecIdle() {
      const t = performance.now() / 900;
      return { dx: Math.cos(t), dy: Math.sin(t) };
    }

    function applyMove(dx, dy, dt) {
      const sp = 3.6;
      if (dx) player.face = dx > 0 ? 1 : -1;
      const nx = player.x + dx * sp * dt, ny = player.y + dy * sp * dt;
      if (!blocked(Math.floor(nx), Math.floor(player.y))) player.x = Math.max(0.3, Math.min(W - 0.3, nx));
      if (!blocked(Math.floor(player.x), Math.floor(ny))) player.y = Math.max(0.3, Math.min(H - 0.3, ny));
    }

    // ── 怪物 AI：游荡 + 视野追击（对应合集第 1、6 章）──
    function monsterStep(m, dt) {
      m.cd -= dt; m.wanderT -= dt; if (m.flash > 0) m.flash -= dt;
      const d = Math.hypot(player.x - m.x, player.y - m.y);
      if (player.alive && d < 7) {
        if (d > 0.9) {
          m.pathT = (m.pathT || 0) - dt;
          if (m.pathT <= 0) {
            m.pathT = 0.2;
            const step = nextStep(m.x, m.y, player.x, player.y) || { dx: Math.sign(player.x - m.x), dy: Math.sign(player.y - m.y) };
            m.dir = step;
          }
          const step = m.dir || { dx: Math.sign(player.x - m.x), dy: Math.sign(player.y - m.y) };
          const sp = m.speed * (aiMode ? 0.92 : 1);
          const nx = m.x + step.dx * sp * dt, ny = m.y + step.dy * sp * dt;
          if (!blocked(Math.floor(nx), Math.floor(m.y))) m.x = nx;
          if (!blocked(Math.floor(m.x), Math.floor(ny))) m.y = ny;
        }
        if (d < 1.1 && m.cd <= 0) { m.cd = 0.8; damage(m.atk); }
      } else {
        if (m.wanderT <= 0) { m.wanderT = rnd(0.8, 2.2); m.wx = ri(-1, 1); m.wy = ri(-1, 1); }
        const nx = m.x + m.wx * m.speed * 0.5 * dt, ny = m.y + m.wy * m.speed * 0.5 * dt;
        if (!blocked(Math.floor(nx), Math.floor(m.y))) m.x = nx; else m.wx *= -1;
        if (!blocked(Math.floor(m.x), Math.floor(ny))) m.y = ny; else m.wy *= -1;
      }
    }

    // ── 渲染 ──
    function resize() {
      const stage = canvas.parentElement;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = stage.clientWidth, h = Math.max(320, Math.min(innerHeight - 210, w * 0.62));
      canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
      canvas.style.width = w + "px"; canvas.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      canvas._vw = w; canvas._vh = h;
    }
    window.addEventListener("resize", resize);

    function draw() {
      const vw = canvas._vw || canvas.width, vh = canvas._vh || canvas.height;
      // 摄像机跟随（clamp 到地图边界）
      cam.x = Math.max(0, Math.min(W * TILE - vw, player.x * TILE - vw / 2));
      cam.y = Math.max(0, Math.min(H * TILE - vh, player.y * TILE - vh / 2));
      const ox = -cam.x, oy = -cam.y;
      // 草地棋盘格
      const x0 = Math.floor(cam.x / TILE), y0 = Math.floor(cam.y / TILE);
      const x1 = Math.min(W - 1, x0 + Math.ceil(vw / TILE)), y1 = Math.min(H - 1, y0 + Math.ceil(vh / TILE));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        ctx.fillStyle = (x + y) % 2 ? "#20281f" : "#242e23";
        ctx.fillRect(x * TILE + ox, y * TILE + oy, TILE, TILE);
      }
      // 商店
      ctx.font = TILE - 4 + "px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("🏕", SHOP.x * TILE + TILE / 2 + ox, SHOP.y * TILE + TILE / 2 + oy);
      if (Math.hypot(player.x - SHOP.x - 0.5, player.y - SHOP.y - 0.5) < 1.6 && player.bag.length) {
        ctx.fillStyle = "#ffd76a"; ctx.font = "12px sans-serif";
        ctx.fillText("靠近出售中…", SHOP.x * TILE + TILE / 2 + ox, SHOP.y * TILE - 6 + oy);
      }
      // 障碍
      for (const [k, emo] of world.deco) {
        const [x, y] = k.split(",").map(Number);
        if (x < x0 - 1 || x > x1 + 1 || y < y0 - 1 || y > y1 + 1) continue;
        ctx.font = TILE - 2 + "px serif";
        ctx.fillText(emo, x * TILE + TILE / 2 + ox, y * TILE + TILE / 2 + oy);
      }
      // 掉落物
      for (const l of loots) {
        const bob = Math.sin(performance.now() / 240 + l.x * 7) * 2;
        ctx.font = (TILE - 10) + "px serif";
        ctx.fillText(l.emoji, l.x * TILE + ox, l.y * TILE + bob + oy);
      }
      // 怪物
      for (const m of monsters) {
        ctx.font = (TILE - 4) + "px serif";
        if (m.flash > 0) ctx.filter = "brightness(2.2)";
        ctx.fillText(m.emoji, m.x * TILE + ox, m.y * TILE + oy);
        ctx.filter = "none";
        if (m.hp < m.maxHp) {
          ctx.fillStyle = "rgba(0,0,0,.5)"; ctx.fillRect(m.x * TILE - 12 + ox, m.y * TILE - TILE / 2 - 2 + oy, 24, 4);
          ctx.fillStyle = "#ff5a5a"; ctx.fillRect(m.x * TILE - 12 + ox, m.y * TILE - TILE / 2 - 2 + oy, 24 * (m.hp / m.maxHp), 4);
        }
      }
      // 玩家
      if (player.alive) {
        ctx.save();
        if (player.hurtCd > 0.35) ctx.filter = "brightness(1.8)";
        ctx.font = (TILE - 2) + "px serif";
        ctx.fillText("🤖", player.x * TILE + ox, player.y * TILE + oy);
        ctx.restore(); ctx.filter = "none";
      }
      // 粒子
      for (const p of particles) {
        if (p.kind === "slash") {
          ctx.strokeStyle = "rgba(255,255,255," + (p.t * 4) + ")"; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(player.x * TILE + ox, player.y * TILE + oy, (0.18 - p.t) * 160 + 14, 0, Math.PI * 2); ctx.stroke();
        } else if (p.kind === "pop") {
          ctx.globalAlpha = p.t * 2.5; ctx.font = (TILE - 4) + "px serif";
          ctx.fillText(p.emoji, p.x * TILE + ox, (p.y - (0.35 - p.t) * 2.4) * TILE + oy);
          ctx.globalAlpha = 1;
        } else if (p.kind === "text") {
          ctx.globalAlpha = Math.min(1, p.t * 2); ctx.fillStyle = "#ffe08a"; ctx.font = "13px sans-serif";
          ctx.fillText(p.txt, p.x * TILE + ox, (p.y - (0.6 - p.t) * 1.6) * TILE + oy);
          ctx.globalAlpha = 1;
        }
      }
    }

    function updateHud() {
      hpFill.style.width = (player.hp / player.maxHp * 100) + "%";
      hpTxt.textContent = Math.ceil(player.hp);
      coinsEl.textContent = player.coins;
      bagEl.textContent = player.bag.length + "/12";
      killsEl.textContent = player.kills;
      const s = Math.floor(elapsedSec());
      timeEl.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    }

    // ── 主循环 ──
    function frame(ts) {
      if (!running) return;
      const dt = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts;
      player.atkCd -= dt; player.hurtCd -= dt;
      if (player.alive) {
        if (aiMode) aiStep(dt);
        else { const v = moveVec(); applyMove(v.dx, v.dy, dt); if (atkHeld || keys[" "]) tryAttack(); }
        pickup();
        if (Math.hypot(player.x - SHOP.x - 0.5, player.y - SHOP.y - 0.5) < 1.2) { sellTimer += dt; if (sellTimer > 0.35) { sellTimer = 0; sell(); } }
        else sellTimer = 0;
      }
      for (const m of [...monsters]) monsterStep(m, dt);
      if (monsters.length && Math.random() < dt * 0.6) spawnMonster();
      for (let i = particles.length - 1; i >= 0; i--) { particles[i].t -= dt; if (particles[i].t <= 0) particles.splice(i, 1); }
      draw(); updateHud();
      raf = requestAnimationFrame(frame);
    }

    // ── 排行榜 ──
    async function loadBoard() {
      try {
        const r = await fetch("/api/game/leaderboard");
        const j = await r.json();
        const list = (j.top || []);
        $("gLb").innerHTML = list.length
          ? list.map((x, i) => `<li><span class="game-lb-rank">${["🥇", "🥈", "🥉"][i] || "#" + (i + 1)}</span> <b>${esc(x.name)}</b><span class="muted">${x.mode === "ai" ? "🤖" : "🎮"} ${x.kills}杀 · ${x.coins}💰</span><em>${x.score}</em></li>`).join("")
          : `<li class="muted">还没有记录，来当第一个猎人！</li>`;
      } catch { $("gLb").innerHTML = `<li class="muted">排行榜加载失败</li>`; }
    }

    let finished = false;
    function endGame() {
      running = false; finished = true;
      cancelAnimationFrame(raf);
      const s = Math.floor(elapsedSec());
      const score = player.coins * 10 + player.kills * 100 + s;
      ovTitle.textContent = "💀 猎人阵亡";
      ovBody.innerHTML = `
        <p>存活 <b>${Math.floor(s / 60)}分${s % 60}秒</b> · 击杀 <b>${player.kills}</b> · 金币 <b>${player.coins}</b></p>
        <p class="game-final-score">最终得分 <b>${score}</b>${aiMode ? "（🤖 AI 自动模式）" : ""}</p>
        <label class="game-name-row">署名 <input id="gName2" maxlength="12" placeholder="匿名猎人" /></label>`;
      $("gStart").textContent = "再来一局";
      overlay.style.display = "flex";
      const nameEl = $("gName2");
      nameEl.value = ($("gName").value || "").slice(0, 12);
      beep(70, 0.5, "sawtooth", 0.05);
      const savedName = localStorage.getItem("game_name") || "";
      if (savedName) nameEl.value = savedName;
      submitScore(score, s, nameEl);
    }
    async function submitScore(score, sec, nameEl) {
      const payload = {
        name: (nameEl.value || "匿名猎人").trim().slice(0, 12) || "匿名猎人",
        score, coins: player.coins, kills: player.kills, duration: sec,
        mode: aiMode ? "ai" : "manual",
      };
      localStorage.setItem("game_name", payload.name);
      try {
        await fetch("/api/game/score", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
        loadBoard();
      } catch {}
    }

    // ── 开始 / 结束 ──
    function start(ai) {
      reset(); aiMode = !!ai; running = true; finished = false; last = performance.now();
      overlay.style.display = "none";
      $("gModeBtn").textContent = aiMode ? "🎮 手动模式" : "🤖 AI 自动模式";
      tip.style.display = aiMode ? "none" : "";
      $("gTouchUI").style.display = aiMode ? "none" : "";
      resize();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
      beep(520, 0.12, "sine", 0.04);
    }
    $("gStart").onclick = () => start(false);
    $("gStartAi").onclick = () => start(true);
    $("gModeBtn").onclick = () => { if (!player || !player.alive) return; aiMode = !aiMode; $("gModeBtn").textContent = aiMode ? "🎮 手动模式" : "🤖 AI 自动模式"; tip.style.display = aiMode ? "none" : ""; $("gTouchUI").style.display = aiMode ? "none" : ""; };

    // ── 输入 ──
    const onKey = (e, down) => {
      const raw = e.key === "Spacebar" ? " " : e.key;
      const k = raw.length === 1 ? raw.toLowerCase() : raw;
      if (["w", "a", "s", "d", " ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(k)) {
        if (down && k === " ") e.preventDefault();
        keys[k] = down;
      }
    };
    const kd = (e) => onKey(e, true), ku = (e) => onKey(e, false);
    window.addEventListener("keydown", kd); window.addEventListener("keyup", ku);

    // 移动端摇杆：左半屏拖动
    let joyStart = null;
    canvas.addEventListener("touchstart", (e) => {
      for (const t of e.changedTouches) {
        if (t.clientX < innerWidth / 2 && !joyStart) { joyStart = { id: t.identifier, x: t.clientX, y: t.clientY }; joy.active = true; }
      }
    }, { passive: true });
    canvas.addEventListener("touchmove", (e) => {
      if (!joyStart) return;
      for (const t of e.changedTouches) {
        if (t.identifier !== joyStart.id) continue;
        let dx = (t.clientX - joyStart.x) / 48, dy = (t.clientY - joyStart.y) / 48;
        const len = Math.hypot(dx, dy);
        if (len > 1) { dx /= len; dy /= len; }
        joy.dx = dx; joy.dy = dy;
      }
    }, { passive: true });
    const joyEnd = (e) => {
      for (const t of e.changedTouches) {
        if (joyStart && t.identifier === joyStart.id) { joyStart = null; joy.active = false; joy.dx = joy.dy = 0; }
      }
    };
    canvas.addEventListener("touchend", joyEnd); canvas.addEventListener("touchcancel", joyEnd);
    $("gAtkBtn").addEventListener("pointerdown", (e) => { e.preventDefault(); atkHeld = true; tryAttack(); });
    $("gAtkBtn").addEventListener("pointerup", () => { atkHeld = false; });

    // ── 清理 ──
    window.__gameCleanup && window.__gameCleanup();
    window.__gameCleanup = () => {
      running = false; cancelAnimationFrame(raf);
      window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku);
      window.removeEventListener("resize", resize);
    };
    reset(); resize(); loadBoard();
    raf = requestAnimationFrame(function idle(ts) { if (!running && player) { draw(); updateHud(); raf = requestAnimationFrame(idle); } });
  };
})();
