/**
 * Эффекты оружия на карте — перенос стенда «Эффекты оружия».
 *
 * Частицы и эффекты живут в координатах сцены. Каждый кадр они рисуются на два 2D-холста
 * размером с экран (обычный слой и слой сложения света), а холсты показываются спрайтами PIXI
 * в группе interface поверх карты. У игроков спрайты закрыты маской зрения: в тумане войны
 * выстрелов не видно, но слышно.
 *
 * Все размеры заданы в клетках (cs) или в «пикселях стенда» (×K, там клетка была ~40 px).
 */
import { envAt } from "./env.js";
import { play } from "./audio.js";
import { JB, jbOn, vid, endVid } from "./jb2a.js";

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

let cs = 100;
let K = 2.5;
let T = 0;
let P = [], FX = [], Q = [], CLOUDS = [];
const ANIM = new Map();

function grid() { cs = canvas.grid?.size ?? 100; K = cs / 40; }
const at = (d, fn) => Q.push({ t: T + d, fn });
const AIR = (x, y) => envAt(x, y) !== "vacuum";

/* ---------- спрайты-градиенты ---------- */

function hexA(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; }
const SPR = {};
function grad(key, stops) {
  if (SPR[key]) return SPR[key];
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return SPR[key] = c;
}
const spr = (col, core = 1) => grad(col + core, core
  ? [[0, "rgba(255,255,255,1)"], [.2, hexA(col, 1)], [.5, hexA(col, .3)], [1, hexA(col, 0)]]
  : [[0, hexA(col, 1)], [.5, hexA(col, .3)], [1, hexA(col, 0)]]);
const soft = col => grad("s" + col, [[0, hexA(col, .9)], [.5, hexA(col, .45)], [1, hexA(col, 0)]]);
const scorchSpr = rgb => grad("c" + rgb, [[0, `rgba(${rgb},1)`], [.6, `rgba(${rgb},.45)`], [1, `rgba(${rgb},0)`]]);
const sp = (c, img, x, y, s) => { if (s > 0) c.drawImage(img, x - s, y - s, s * 2, s * 2); };
function ln(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l));
  return Math.hypot(px - x1 - dx * u, py - y1 - dy * u);
}

/* ---------- токены ---------- */

const radius = t => Math.min(t.w, t.h) / 2;
function anim(tok) {
  let s = ANIM.get(tok.id);
  if (!s) { s = { tok, ox: 0, oy: 0, lx: 0, ly: 0, dx: 0, dy: 0, shake: 0, flash: 0, burn: 0, daze: 0, zap: 0, tw: 0 }; ANIM.set(tok.id, s); }
  return s;
}
function tokPos(tok) {
  const c = tok.center, s = ANIM.get(tok.id);
  return s ? { x: c.x + s.ox + s.lx + s.dx, y: c.y + s.oy + s.ly + s.dy } : { x: c.x, y: c.y };
}
function hitTok(tok, p = 1, a = 0, o = {}) {
  if (!tok || tok.destroyed) return;
  const s = anim(tok);
  s.ox += Math.cos(a) * cs * .14 * p; s.oy += Math.sin(a) * cs * .14 * p;
  s.shake = Math.max(s.shake, .25 * p); s.flash = 1;
  if (o.burn) s.burn = Math.max(s.burn, o.burn);
  if (o.daze) s.daze = Math.max(s.daze, o.daze);
  if (o.zap) s.zap = Math.max(s.zap, o.zap);
}
function tween(o, k, to, d) {
  // состояние могло уйти из ANIM, пока токен стоял спокойно: вернуть, иначе движение потеряется
  if (o.tok && ANIM.get(o.tok.id) !== o) { o.base = null; ANIM.set(o.tok.id, o); }
  const from = o[k]; let t = 0; o.tw = (o.tw ?? 0) + 1;
  FX.push({ u(dt) { t += dt; const u = Math.min(1, t / d); o[k] = from + (to - from) * (1 - (1 - u) ** 3); if (u >= 1) { o.tw--; return false; } return true; } });
}

/* ---------- геометрия выстрела ---------- */

const tgOf = (C, i) => C.tg.length ? C.tg[C.ti?.[i] ?? i % C.tg.length] : null;
/** Очередь по k целям: n/k выстрелов каждой, остаток — первой; лучшие кубы — первой цели, худшие — последней. */
function spread(n, k) {
  if (!k) return [];
  const p = Math.floor(n / k), out = [];
  for (let j = 0; j < k; j++) for (let c = j ? p : p + n % k; c > 0; c--) out.push(j);
  return out;
}
/** Куда ведут ствол: к следующей цели очереди (для последней — дальше в ту же сторону). */
function sweepSide(C, i, m, base) {
  const j = C.ti?.[i];
  if (j == null || C.tg.length < 2) return Math.random() < .5 ? -1 : 1;
  const b = tokPos(C.tg[j + 1] ?? C.tg[j - 1]);
  let d = Math.atan2(b.y - m.y, b.x - m.x) - base;
  while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU;
  return (j + 1 < C.tg.length ? 1 : -1) * (d < 0 ? -1 : 1) || 1;
}
function ahead(C, cells = 8) {
  const s = tokPos(C.sh), a = Math.toRadians((C.sh.document.rotation ?? 0) + 90);
  return { x: s.x + Math.cos(a) * cs * cells, y: s.y + Math.sin(a) * cs * cells };
}
function tgPt(C, i) { const t = tgOf(C, i); return t ? tokPos(t) : (C.pt ?? ahead(C)); }
function muzzle(C, i = 0) {
  const s = tokPos(C.sh), t = tgPt(C, i), a = Math.atan2(t.y - s.y, t.x - s.x), r = radius(C.sh) * 1.05;
  return { x: s.x + Math.cos(a) * r, y: s.y + Math.sin(a) * r, a };
}
/** Сколько пролетит снаряд из (x,y) по углу a, не дальше L: край сцены и стены. */
function limit(x, y, a, L) {
  const r = canvas.dimensions.sceneRect, c = Math.cos(a), s = Math.sin(a);
  let t = L;
  if (c > 1e-6) t = Math.min(t, (r.right - x) / c); if (c < -1e-6) t = Math.min(t, (r.x - x) / c);
  if (s > 1e-6) t = Math.min(t, (r.bottom - y) / s); if (s < -1e-6) t = Math.min(t, (r.y - y) / s);
  try {
    const hit = CONFIG.Canvas.polygonBackends.move.testCollision({ x, y }, { x: x + c * t, y: y + s * t }, { type: "move", mode: "closest" });
    if (hit) t = Math.min(t, Math.hypot(hit.x - x, hit.y - y) - 2);
  } catch (err) { /* без стен */ }
  return Math.max(0, t);
}
/** Куда уйдёт выстрел i: попадание — в токен цели, промах — мимо, дальше, до стены. */
function aim(C, i = 0, dev = 0) {
  const m = muzzle(C, i), tok = tgOf(C, i), t = tgPt(C, i);
  const d0 = Math.max(cs * .3, Math.hypot(t.x - m.x, t.y - m.y)), base = Math.atan2(t.y - m.y, t.x - m.x);
  const hit = !!tok && C.hit(i), rT = tok ? radius(tok) : cs * .4;
  let off = (Math.random() - .5) * dev * cs;
  if (hit) off = Math.max(-rT * .5, Math.min(rT * .5, off));
  else off = (rT + cs * rnd(.6, 1.4)) * sweepSide(C, i, m, base);
  const a = base + Math.atan2(off, d0);
  const L = hit ? Math.max(cs * .2, d0 - rT * .6) : limit(m.x, m.y, a, d0 + cs * rnd(3, 7));
  return { m, a, L, hit, tok: hit ? tok : null, ex: m.x + Math.cos(a) * L, ey: m.y + Math.sin(a) * L };
}
function recoil(C, k) { const m = muzzle(C), s = anim(C.sh); s.ox -= Math.cos(m.a) * cs * k; s.oy -= Math.sin(m.a) * cs * k; }

/* ---------- частицы и примитивы ---------- */

function part(o) {
  if (P.length > 3000) return;
  o.t = 0; o.life = o.life || .5; o.vx = o.vx || 0; o.vy = o.vy || 0; o.drag = o.drag ?? 2; o.s = o.s || 4 * K; o.gs = o.gs || 0;
  P.push(o);
}
const flash = (x, y, r, col, life = .12) => part({ k: "glow", x, y, s: r, gs: -r / life * .6, life, col, a: 1, drag: 0 });
const light = (x, y, r, col, life, a = .5) => part({ k: "light", x, y, s: r, life, col, a, drag: 0 });
function sparks(x, y, n, { col = "#ffd27a", sp: v0 = 300, ang = null, spread = TAU, life = .35, w = 1.5 } = {}) {
  const drag = AIR(x, y) ? 3 : .3;
  for (let i = 0; i < n; i++) {
    const a = ang == null ? Math.random() * TAU : ang + (Math.random() - .5) * spread, v = v0 * rnd(.3, 1.2);
    part({ k: "spark", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * rnd(.5, 1.4), drag, col, w });
  }
}
function puff(x, y, n, { col = "#8796a8", s = cs * .3, gs = cs * .8, life = 1.2, sp: v0 = 40, a = .35, dir = null } = {}) {
  if (!AIR(x, y)) { gs *= 5; life *= .2; a *= .7; }
  for (let i = 0; i < n; i++) {
    const q = Math.random() * TAU, v = v0 * rnd(.2, 1);
    let vx = Math.cos(q) * v, vy = Math.sin(q) * v;
    if (dir != null) { vx = vx * .4 + Math.cos(dir) * v0 * rnd(.4, 1.2); vy = vy * .4 + Math.sin(dir) * v0 * rnd(.4, 1.2); }
    part({ k: "smoke", x: x + rnd(-3, 3) * K, y: y + rnd(-3, 3) * K, vx, vy, s: s * rnd(.7, 1.3), gs, life: life * rnd(.7, 1.3), col, a, drag: 1.5 });
  }
}
function debris(x, y, n) {
  const drag = AIR(x, y) ? 4 : .4;
  for (let i = 0; i < n; i++) {
    const q = Math.random() * TAU, v = cs * rnd(2, 6);
    part({ k: "debris", x, y, vx: Math.cos(q) * v, vy: Math.sin(q) * v, rot: Math.random() * 6, vr: rnd(-15, 15), s: rnd(2, 4.5) * K, life: rnd(.6, 1.2), drag, col: "#3b4656" });
  }
}
/** Подпалина на полу: тает через полминуты. */
const scorch = (x, y, r, col = "0,0,0", a = .55) => part({ k: "scorch", x, y, s: r, col, a, life: 30, drag: 0 });
function bolt(c, x1, y1, x2, y2, col, a) {
  const n = 7, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, px = -dy / L, py = dx / L;
  c.beginPath(); c.moveTo(x1, y1);
  for (let i = 1; i < n; i++) { const u = i / n, o = (Math.random() - .5) * L * .35; c.lineTo(x1 + dx * u + px * o, y1 + dy * u + py * o); }
  c.lineTo(x2, y2); c.strokeStyle = col; c.globalAlpha = a * .35; c.lineWidth = 4 * K; c.stroke(); c.globalAlpha = a; c.lineWidth = 1.4 * K; c.stroke();
}
function streak(c, hx, hy, tx, ty, w, col) {
  if (Math.hypot(hx - tx, hy - ty) < 1) return;
  const g = c.createLinearGradient(hx, hy, tx, ty);
  g.addColorStop(0, "#ffffff"); g.addColorStop(.2, col); g.addColorStop(1, hexA(col, 0));
  c.lineCap = "round"; c.strokeStyle = g; c.globalAlpha = .4; c.lineWidth = w * 3.2; ln(c, hx, hy, tx, ty);
  c.globalAlpha = 1; c.lineWidth = w; ln(c, hx, hy, tx, ty); sp(c, spr("#ffd2a0"), hx, hy, w * 4);
}
function shot(o) {
  let tr = 0; const ca = Math.cos(o.a), sa = Math.sin(o.a);
  FX.push({
    u(dt) {
      const pr = tr; tr = Math.min(o.L, tr + o.v * dt);
      if (o.trail) for (let q = pr; q < tr; q += cs * .2) { const x = o.sx + ca * q, y = o.sy + sa * q; o.trail(x, y, !AIR(x, y)); }
      if (tr >= o.L) { o.end(o.sx + ca * o.L, o.sy + sa * o.L); return false; }
      return true;
    },
    d(c) {
      const hx = o.sx + ca * tr, hy = o.sy + sa * tr, l = Math.min(tr, o.len), tx = hx - ca * l, ty = hy - sa * l;
      o.draw ? o.draw(c, hx, hy, tx, ty, !AIR(hx, hy)) : streak(c, hx, hy, tx, ty, o.w, o.col);
    }
  });
}
function explode(x, y, sc = 1, o = {}) {
  const air = AIR(x, y);
  if (air && o.jb && jbOn()) {
    // огненный шар и дым — ролик JB2A; свои только вспышка, свет, осколки и подпалина
    vid(JB[o.jb], { x, y, size: cs * (o.jbSize ?? 5) * sc });
    flash(x, y, cs * 1.2 * sc, "#ffffff", .1); light(x, y, cs * 4.5 * sc, "#ff8a3c", .7, .6);
    sparks(x, y, Math.round((o.frag ?? 30) * sc * .7), { sp: cs * 14 * sc, life: .35, col: "#ffd9a0", w: 1.6 });
    debris(x, y, Math.round(8 * sc));
    scorch(x, y, cs * 1.3 * sc, "0,0,0", .6);
    return;
  }
  flash(x, y, cs * 1.5 * sc, "#ffffff", .12); light(x, y, cs * 4.5 * sc, "#ff8a3c", .7, .7);
  for (let i = 0; i < 5; i++) part({ k: "glow", x: x + rnd(-.3, .3) * cs * sc, y: y + rnd(-.3, .3) * cs * sc, s: cs * rnd(.4, .7) * sc, gs: cs * 1.5 * sc, life: rnd(.3, .55), col: i < 2 ? "#ffd27a" : "#ff6a2a", a: .9, drag: 0 });
  if (air) part({ k: "ring", x, y, s: cs * .3 * sc, s2: cs * 3 * sc, life: .35, col: "#ffe2c2", a: .6, w: 3 * sc });
  sparks(x, y, Math.round((o.frag ?? 30) * sc), { sp: cs * 14 * sc, life: .35, col: "#ffd9a0", w: 1.6 });
  debris(x, y, Math.round(10 * sc));
  for (let i = 0; i < Math.round(10 * sc); i++) { const q = Math.random() * TAU; part({ k: "ember", x, y, vx: Math.cos(q) * cs * rnd(2, 6), vy: Math.sin(q) * cs * rnd(2, 6), life: rnd(.5, 1.2), col: "#ffb36b", s: 1.6, drag: air ? 2 : 0 }); }
  puff(x, y, Math.round(10 * sc), { col: "#4b525c", s: cs * .45 * sc, gs: cs * .6 * sc, life: 3.2, sp: cs * 2 * sc, a: .5 });
  scorch(x, y, cs * 1.3 * sc, "0,0,0", .6);
}
function pool(x, y, R, life) {
  if (AIR(x, y) && jbOn()) {
    // горящее пятно: несколько пятен пламени JB2A, повёрнутых как попало, — вместе получается круг
    const ms = life * 1000, out = Math.min(1500, ms / 2);
    const n = R < cs * .9 ? 1 : Math.max(3, Math.min(6, Math.round((R / cs) ** 2 * 1.6)));
    const q0 = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      const q = q0 + i / Math.max(1, n - 1) * TAU, r = i && n > 1 ? R * rnd(.42, .55) : 0;
      vid(JB.flames, { x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, size: n > 1 ? R * 1.15 : R * 2, duration: ms, fadeIn: 250, fadeOut: out, delay: i * 90 });
    }
    let t = 0;
    FX.push({ u(dt) { t += dt; return t < life; }, d(c) { c.globalAlpha = .22 * Math.max(0, 1 - t / life) * rnd(.8, 1); sp(c, spr("#ff7a2a", 0), x, y, R * 2.4); } });
    return;
  }
  let t = 0, acc = 0;
  FX.push({
    u(dt) {
      t += dt; acc += dt * R / cs * 55 * Math.max(0, 1 - t / life);
      while (acc >= 1) {
        acc--; const q = Math.random() * TAU, r = Math.sqrt(Math.random()) * R;
        part({ k: "flame", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, vx: rnd(-6, 6) * K, vy: -cs * rnd(.3, .8), s: cs * rnd(.12, .28), gs: -cs * .15, life: rnd(.35, .8), drag: 1 });
        if (AIR(x, y) && Math.random() < .08) part({ k: "smoke", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, vx: rnd(-5, 5) * K, vy: -cs * .6, s: cs * .2, gs: cs * .5, life: 2, col: "#2f3238", a: .35, drag: .5 });
      }
      return t < life;
    },
    d(c) { c.globalAlpha = .28 * Math.max(0, 1 - t / life) * rnd(.8, 1); sp(c, spr("#ff7a2a", 0), x, y, R * 2.2); }
  });
}
/** Облако дыма на время. brief — короткое: следом появится дымовая завеса (lastingCloud). */
function smokeCloud(x, y, R = cs * 3, { brief = false } = {}) {
  const air = AIR(x, y), life = air ? (brief ? 4 : 16) : 1.4;
  CLOUDS.push({ x, y, R, until: T + life });
  if (air && jbOn()) {
    // облако — ролики JB2A: хлопок и клубы по всей площади, держатся life секунд
    const ms = life * 1000;
    vid(JB.smokePuff, { x, y, size: R * 2.6 });
    const n = 7;
    for (let k = 0; k < n; k++) {
      const q = k / (n - 1) * TAU + rnd(-.3, .3), r = k ? R * rnd(.5, .62) : 0;
      vid(JB.smokeLoop, { x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, size: R * 2.1, duration: ms - k * 150, fadeIn: 1200, fadeOut: 3500, opacity: .9, delay: 150 + k * 150 });
    }
    return;
  }
  let t = 0, acc = 0;
  FX.push({
    u(dt) {
      t += dt; const grow = Math.min(1, t / 2.2); acc += dt * (air ? 70 : 220);
      while (acc >= 1 && t < life - (air ? 3.5 : .6)) {
        acc--; const q = Math.random() * TAU, r = Math.sqrt(Math.random()) * R * grow * .85;
        part({ k: "smoke", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, vx: Math.cos(q) * cs * (air ? .3 : 5), vy: Math.sin(q) * cs * (air ? .3 : 5), s: cs * rnd(.55, 1), gs: cs * (air ? .25 : 2), life: air ? rnd(3.5, 5) : .5, col: "#8b9db0", a: air ? .5 : .3, drag: air ? .6 : 0 });
      }
      acc = Math.min(acc, 1);
      if (air && t < life - 2 && Math.random() < .8) { const q = Math.random() * TAU, r = Math.sqrt(Math.random()) * R * grow * .8; part({ k: "ember", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, life: rnd(.3, .8), col: "#bff4ff", s: 1.4, drag: 0 }); }
      return t < life;
    }
  });
}
const cloudOnLine = (x1, y1, x2, y2) => CLOUDS.some(c => segDist(c.x, c.y, x1, y1, x2, y2) < c.R * .8);
/** Луч идёт через дым: облако на пути или регион со средой «дым» (проверка через клетку). */
function smokeOnLine(x1, y1, x2, y2) {
  if (cloudOnLine(x1, y1, x2, y2)) return true;
  const n = Math.min(60, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / cs));
  for (let i = 0; i <= n; i++) if (envAt(x1 + (x2 - x1) * i / (n || 1), y1 + (y2 - y1) * i / (n || 1)) === "smoke") return true;
  return false;
}

/*
 * Дымовая завеса: облако, которое держится, пока его не снимут (регион завесы удалили).
 * Ролики JB2A крутятся по кругу; без них движок сам подбрасывает клубы дыма.
 */
const LASTING = new Map();
function lastingCloud(id, x, y, R) {
  endCloud(id);
  const c = { id, x, y, R, until: Infinity };
  LASTING.set(id, c);
  CLOUDS.push(c);
  if (jbOn()) {
    // без задержек: отложенный ролик, не начавшийся к удалению завесы, остался бы висеть
    const n = 7;
    for (let k = 0; k < n; k++) {
      const q = k / (n - 1) * TAU + rnd(-.3, .3), r = k ? R * rnd(.5, .62) : 0;
      vid(JB.smokeLoop, { x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, size: R * 2.1, fadeIn: 1500, fadeOut: 3500, opacity: .9, name: `swm-smoke-${id}`, persist: true });
    }
    return;
  }
  let acc = 0;
  FX.push({
    u(dt) {
      if (LASTING.get(id) !== c) return false;
      acc = Math.min(acc + dt * 22, 3);
      while (acc >= 1) {
        acc--; const q = Math.random() * TAU, r = Math.sqrt(Math.random()) * R * .85;
        part({ k: "smoke", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, vx: Math.cos(q) * cs * .25, vy: Math.sin(q) * cs * .25, s: cs * rnd(.7, 1.1), gs: cs * .2, life: rnd(4, 5.5), col: "#8b9db0", a: .45, drag: .6 });
      }
      return true;
    }
  });
}
function endCloud(id) {
  const c = LASTING.get(id);
  if (!c) return;
  LASTING.delete(id);
  CLOUDS = CLOUDS.filter(o => o !== c);
  endVid(`swm-smoke-${id}`);
}
/** Затемнение вокруг ЭМИ: свет на палубе мигает. */
function dim(x, y, R, life) {
  let t = 0;
  FX.push({ u(dt) { t += dt; return t < life; }, n(c) { c.globalAlpha = Math.min(.7, (1 - t / life) * .8) * (Math.random() < .25 ? .3 : 1); sp(c, grad("dim", [[0, "rgba(0,0,0,1)"], [.7, "rgba(0,0,0,.8)"], [1, "rgba(0,0,0,0)"]]), x, y, R); } });
}

/* ---------- попадания ---------- */

function impactB(x, y, A, s) {
  flash(x, y, cs * .6 * s, "#ffe6c0", .09); light(x, y, cs * 2.2 * s, "#ff8a3c", .25, .45);
  sparks(x, y, Math.round(12 * s), { ang: A.a + Math.PI, spread: 2.4, sp: cs * 8, life: .35, col: "#ffcf7a", w: 1.6 });
  debris(x, y, Math.round(4 * s));
  puff(x, y, Math.round(3 * s), { col: "#7b8594", s: cs * .15 * s, gs: cs * .6, life: 1.1, sp: cs * .8, a: .35 });
  if (AIR(x, y)) part({ k: "ring", x, y, s: cs * .1, s2: cs * .7 * s, life: .2, col: "#ffd2a0", a: .5, w: 2 });
  play("blasterHit", { x, y, on: A.tok, gain: Math.min(1.2, .7 + .2 * s) });
  if (A.hit) hitTok(A.tok, .8 * s, A.a); else scorch(x, y, cs * .22 * s);
}
function plasmaEnd(x, y, st, kind, a, sc, tok) {
  const air = AIR(x, y);
  if (kind === "fizzle") {
    for (let i = 0; i < Math.round(16 * sc) + 4; i++) { const q = Math.random() * TAU; part({ k: "ember", x, y, vx: Math.cos(q) * cs * rnd(1, 3) + Math.cos(a) * cs * 2, vy: Math.sin(q) * cs * rnd(1, 3) + Math.sin(a) * cs * 2, life: rnd(.3, .7), col: "#d9a6ff", s: 1.6, drag: 2 }); }
    part({ k: "ring", x, y, s: cs * .3 * sc, s2: cs * .9 * sc, life: .25, col: "#c56bff", a: .5, w: 2 });
    puff(x, y, 2, { col: "#9d86c0", s: cs * .15, gs: cs * .5, life: .8, sp: cs * .4, a: .2 });
    play("plasmaFizzle", { x, y, gain: .3 + .7 * sc });
    return;
  }
  const k = Math.max(.4, st) * sc;
  flash(x, y, cs * .9 * k, "#f3e6ff", .12); light(x, y, cs * 3 * k, "#a35cff", .35, .6);
  part({ k: "ring", x, y, s: cs * .2, s2: cs * 1.3 * k, life: .4, col: "#ff9a4a", a: .7, w: 3 * k });
  for (let i = 0; i < Math.round(14 * k); i++) part({ k: "flame", x: x + rnd(-.4, .4) * cs * k, y: y + rnd(-.4, .4) * cs * k, vx: rnd(-1, 1) * cs * 1.5, vy: rnd(-1, 1) * cs * 1.5, s: cs * rnd(.15, .3) * k, gs: -cs * .2, life: rnd(.4, .9), drag: 3 });
  sparks(x, y, Math.round(10 * k), { ang: a + Math.PI, spread: 3, sp: cs * 6, life: .3, col: "#e2b8ff" });
  play("plasmaHit", { x, y, on: tok, gain: .6 + .4 * k });
  if (kind === "hit") { hitTok(tok, 1.3 * k, a, { burn: air ? 3 * k : 0 }); if (air) at(.15, () => play("fire", { x, y, gain: .6 })); }
  else { scorch(x, y, cs * .6 * k, "30,8,40", .6); if (air) pool(x, y, cs * .5 * k, 1.6); }
}
function ring(o) {
  let tr = 0, ph = Math.random() * TAU, x = o.sx, y = o.sy, u = 0;
  const ca = Math.cos(o.a), sa = Math.sin(o.a);
  FX.push({
    u(dt) {
      tr = Math.min(o.L, tr + o.v * dt); ph += dt * 18; u = Math.min(1, tr / o.Lmax); x = o.sx + ca * tr; y = o.sy + sa * tr;
      if (Math.random() < .8) part({ k: "ember", x: x + (Math.random() - .5) * o.r, y: y + (Math.random() - .5) * o.r, vx: -ca * o.v * .15, vy: -sa * o.v * .15, life: .35, col: "#d79bff", s: 1.6, drag: 4 });
      if (tr >= o.L) { o.end(x, y, 1 - u * .6); return false; }
      return true;
    },
    d(c) {
      const rr = o.r * (1 + .8 * u), al = 1 - .7 * u;
      c.save(); c.translate(x, y); c.rotate(o.a); c.globalAlpha = al * .8; sp(c, spr("#a35cff", 0), 0, 0, rr * 1.7);
      const el = (w, col, a) => { c.globalAlpha = a * al; c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.ellipse(0, 0, rr * .34, rr, 0, 0, TAU); c.stroke(); };
      el(rr * .55, "#7a3cff", .25); el(rr * .25, "#c56bff", .8); el(Math.max(1.5 * K, rr * .09), "#f6ecff", 1);
      c.fillStyle = "#ffffff";
      for (let i = 0; i < 4; i++) { const q = ph + i * Math.PI / 2; c.globalAlpha = al * (.5 + .5 * Math.sin(q)); c.beginPath(); c.arc(Math.cos(q) * rr * .34, Math.sin(q) * rr, Math.max(K, rr * .07), 0, TAU); c.fill(); }
      c.restore();
    }
  });
}
function lob(o) {
  let t = 0; const g = { x: o.sx, y: o.sy, z: 0 };
  FX.push({
    u(dt) { t += dt; const u = Math.min(1, t / o.dur); g.x = o.sx + (o.tx - o.sx) * u; g.y = o.sy + (o.ty - o.sy) * u; g.z = o.h * 4 * u * (1 - u); if (u >= 1) { o.land(g.x, g.y); return false; } return true; },
    n(c) { nade(c, g.x, g.y, g.z); },
    d(c) { if (o.blink) blink(c, g.x, g.y - g.z * .7); }
  });
}
function nade(c, x, y, z) {
  const r = cs * .12 * (1 + z / cs * .15);
  c.globalAlpha = .45; c.fillStyle = "#000"; c.beginPath(); c.ellipse(x + z * .15, y + z * .1, r * 1.1, r * .8, 0, 0, TAU); c.fill();
  c.globalAlpha = 1; const yy = y - z * .7;
  c.fillStyle = "#4f5d40"; c.beginPath(); c.arc(x, yy, r, 0, TAU); c.fill();
  c.fillStyle = "#d9a441"; c.fillRect(x - r, yy - r * .18, r * 2, r * .36);
  c.fillStyle = "rgba(255,255,255,.35)"; c.beginPath(); c.arc(x - r * .35, yy - r * .35, r * .3, 0, TAU); c.fill();
}
function blink(c, x, y) { if (Math.sin(T * 24) > 0) { c.globalAlpha = .9; sp(c, spr("#ff4a3a"), x, y, cs * .13); } }
function slash(C, a, sc, m) {
  const R = radius(C.sh) * 1.7 * sc, dur = .16, a0 = a - 1.2, a1 = a + 1.2, col = m === "vibro" ? "#8fdcff" : m === "stun" ? "#bfe4ff" : "#eef6ff";
  let t = 0;
  FX.push({
    u(dt) { t += dt; return t < dur + .18; },
    d(c) {
      const p = tokPos(C.sh), u = Math.min(1, t / dur), fade = t > dur ? 1 - (t - dur) / .18 : 1, head = a0 + (a1 - a0) * u, tail = Math.max(a0, head - 1.4);
      c.strokeStyle = col; c.lineCap = "round";
      for (let k = 0; k < (m === "vibro" ? 3 : 1); k++) {
        const j = m === "vibro" ? (Math.random() - .5) * cs * .09 : 0;
        c.globalAlpha = fade * (m === "vibro" ? .55 : .9); c.lineWidth = cs * .07 * sc; c.beginPath(); c.arc(p.x, p.y, R + j, tail, head); c.stroke();
      }
      c.globalAlpha = fade * .3; c.lineWidth = cs * .22 * sc; c.beginPath(); c.arc(p.x, p.y, R, tail, head); c.stroke();
    }
  });
}

/* ---------- оружие ---------- */

const FIRE = {
  needle(C) {
    for (let i = 0; i < C.n; i++) at(i * .13, () => {
      const m = muzzle(C, i); recoil(C, .04);
      puff(m.x + Math.cos(m.a) * cs * .15, m.y + Math.sin(m.a) * cs * .15, 4, { col: "#dfe6ee", s: cs * .1, gs: cs * 1.1, life: .5, sp: cs * 1.4, a: .32, dir: m.a });
      play("needle", { x: m.x, y: m.y, src: C.sh });
      const A = aim(C, i, .15); let done = false;
      for (let j = 0; j < 6; j++) {
        const a = A.a + rnd(-.05, .05), L = A.hit ? A.L + rnd(-.15, .15) * cs : limit(m.x, m.y, a, A.L);
        shot({
          sx: m.x, sy: m.y, a, L, v: cs * rnd(26, 32), len: cs * .32,
          draw: (c, hx, hy, tx, ty) => { c.globalAlpha = .85; c.strokeStyle = "#dfe8f2"; c.lineWidth = 1.1 * K; ln(c, hx, hy, tx, ty); },
          end: (x, y) => { sparks(x, y, 2, { sp: cs * 4, life: .15, col: "#fff6d8", w: 1 }); if (!done) { done = true; if (A.hit) hitTok(A.tok, .35, A.a); } if (!A.hit) scorch(x, y, cs * .05, "0,0,0", .5); }
        });
      }
    });
  },
  blaster(C) {
    const s = C.w.s || 1, B = C.n;
    if (B > 1) { const m = muzzle(C); play("blasterHum", { x: m.x, y: m.y, src: C.sh }); }
    for (let i = 0; i < B; i++) at(i * .1, () => {
      const A = aim(C, i, .05 + (C.w.climb ? i * .5 : 0)), m = A.m;
      for (let k = 0; k < 3; k++) at(k * .012, () => part({ k: "ring", x: m.x - Math.cos(A.a) * cs * (.32 - k * .12), y: m.y - Math.sin(A.a) * cs * (.32 - k * .12), s: cs * .04, s2: cs * .15 * s, life: .12, col: "#8fdcff", a: .9, w: 1.5 }));
      at(.036, () => {
        flash(m.x, m.y, cs * .5 * s, "#ffb36b", .09);
        sparks(m.x, m.y, Math.round(5 * s), { ang: A.a, spread: .7, sp: cs * 6, life: .12, col: "#ffe2b0" });
        light(m.x, m.y, cs * 2.2 * s, "#ff9a4a", .18, .35); recoil(C, .12 * s);
        play(B > 1 ? "blasterShot" : s > 1.5 ? "blasterHeavy" : "blaster", { x: m.x, y: m.y, src: C.sh });
        shot({
          sx: m.x, sy: m.y, a: A.a, L: A.L, v: cs * 55, len: cs * (1.6 + s * .8),
          draw: (c, hx, hy, tx, ty, vac) => { if (vac) { c.globalAlpha = .7; sp(c, spr("#ffd9b0"), hx, hy, cs * .06); } else streak(c, hx, hy, tx, ty, 2.2 * s * K, "#ff8a3c"); },
          trail: (x, y, vac) => { if (!vac) part({ k: "glow", x: x + rnd(-1, 1) * K, y: y + rnd(-1, 1) * K, s: cs * .13 * s, life: rnd(.18, .32), col: "#ff6a2a", a: .3, drag: 0 }); },
          end: (x, y) => impactB(x, y, A, s)
        });
      });
    });
  },
  laser(C) {
    const p = C.w.p || 1, B = C.n;
    const go = () => {
      if (B > 1) { const m = muzzle(C); play("laserHum", { x: m.x, y: m.y, src: C.sh }); }
      for (let i = 0; i < B; i++) at(i * (C.w.gap || 0), () => {
        const A = aim(C, i, .04), m = A.m, x = A.ex, y = A.ey;
        const smoky = smokeOnLine(m.x, m.y, x, y), pw = smoky ? p * .5 : p;
        flash(m.x, m.y, cs * .28, "#c9f6ff", .06);
        play(B > 1 ? "laserClick" : "laserFire", { x: m.x, y: m.y, src: C.sh });
        if (smoky) {
          let t = 0;
          FX.push({ u(dt) { t += dt; return t < .12; }, d(c) { const u = t / .12; c.lineCap = "round"; c.strokeStyle = "#7ff3ff"; c.globalAlpha = (1 - u) * .35; c.lineWidth = 6 * K; ln(c, m.x, m.y, x, y); c.globalAlpha = 1 - u; c.lineWidth = 1.6 * K; c.strokeStyle = "#e6fdff"; ln(c, m.x, m.y, x, y); } });
          const L = Math.hypot(x - m.x, y - m.y);
          for (let k = 0; k < L / (cs * .4); k++) { const u = Math.random(); part({ k: "ember", x: m.x + (x - m.x) * u + rnd(-3, 3) * K, y: m.y + (y - m.y) * u + rnd(-3, 3) * K, life: rnd(.2, .6), col: "#bff8ff", s: 1.4, drag: 0 }); }
        }
        flash(x, y, cs * .5 * pw, "#ffffff", .06); light(x, y, cs * 1.8 * pw, "#dff6ff", .12, .55);
        sparks(x, y, Math.round(7 * pw) + 1, { ang: A.a + Math.PI, spread: 2.8, sp: cs * 9, life: .2, col: "#fff0c8", w: 1.2 });
        puff(x, y, 3, { col: "#c3cfdc", s: cs * .07, gs: cs * .9, life: .8, sp: cs * .5, a: .4 });
        part({ k: "hot", x: x + rnd(-1, 1) * K, y: y + rnd(-1, 1) * K, s: cs * .09 * Math.sqrt(pw), life: 2.4, drag: 0 });
        if (!A.hit) scorch(x, y, cs * .06, "0,0,0", .7);
        play("laserHit", { x, y, on: A.tok, gain: .6 + .25 * pw });
        if (A.hit) hitTok(A.tok, .45 * pw, A.a);
      });
    };
    if (C.w.charge) {
      const m0 = muzzle(C); play("laserCharge", { x: m0.x, y: m0.y, src: C.sh });
      let t = 0, mm = null;
      FX.push({
        u(dt) { t += dt; mm = muzzle(C); if (Math.random() < .6) { const q = Math.random() * TAU, r = cs * .6; part({ k: "ember", x: mm.x + Math.cos(q) * r, y: mm.y + Math.sin(q) * r, vx: -Math.cos(q) * r * 3, vy: -Math.sin(q) * r * 3, life: .3, col: "#9feeff", drag: 0, s: 1.5 }); } return t < C.w.charge; },
        d(c) { if (!mm) return; const u = Math.min(1, t / C.w.charge); c.globalAlpha = u; sp(c, spr("#9feeff"), mm.x, mm.y, cs * (.1 + .35 * u)); }
      });
      at(C.w.charge, go);
    } else go();
  },
  plasma(C, i = 0) {
    const m = muzzle(C, i), Lmax = (C.w.R || 20) * cs;
    play("plasma", { x: m.x, y: m.y, src: C.sh });
    flash(m.x, m.y, cs * .7, "#e7d2ff", .1); light(m.x, m.y, cs * 2.4, "#a35cff", .25, .5); recoil(C, .14);
    puff(m.x, m.y, 3, { col: "#cdb8e8", s: cs * .12, gs: cs * .8, life: .6, sp: cs, a: .25, dir: m.a });
    if (C.w.fan) {
      const fan = C.w.fan;
      for (let k = 0; k < fan; k++) {
        const a = m.a + (k / (fan - 1) - .5) * .62 + rnd(-.03, .03), ca = Math.cos(a), sa = Math.sin(a);
        let best = null;
        for (const tok of C.tg) {
          const t = tokPos(tok), dx = t.x - m.x, dy = t.y - m.y, along = dx * ca + dy * sa, perp = Math.abs(-dx * sa + dy * ca);
          if (C.hit(i) && along > 0 && along < Lmax && perp < radius(tok) * .9 && (!best || along < best.along)) best = { tok, along };
        }
        const L = best ? best.along - radius(best.tok) * .6 : limit(m.x, m.y, a, Lmax);
        const kind = best ? "hit" : L >= Lmax - 1 ? "fizzle" : "floor";
        ring({ sx: m.x, sy: m.y, a, L, Lmax, r: (C.w.r || .26) * cs * rnd(.85, 1.15), v: cs * rnd(20, 26), end: (x, y, st) => plasmaEnd(x, y, st, kind, a, .5, best?.tok) });
      }
      return;
    }
    const A = aim(C, i, 0);
    let L = A.L, kind = "floor";
    if (A.hit) kind = "hit"; else if (A.L >= Lmax) { L = Lmax; kind = "fizzle"; }
    ring({ sx: m.x, sy: m.y, a: A.a, L, Lmax, r: (C.w.r || .5) * cs, v: cs * 24, end: (x, y, st) => plasmaEnd(x, y, st, kind, A.a, 1, A.tok) });
  },
  gyro(C, i = 0) {
    const A = aim(C, i, 0), m = A.m, tok = tgOf(C, i), miss = !A.hit, t0 = tgPt(C, i), goal = { x: t0.x, y: t0.y };
    play("gyro", { x: m.x, y: m.y, src: C.sh });
    flash(m.x, m.y, cs * .4, "#ffd27a", .07);
    puff(m.x, m.y, 4, { col: "#9aa1aa", s: cs * .15, gs: cs * .8, life: 1.3, sp: cs * 1.2, a: .4 });
    if (miss) {
      if (tok) {
        const st = anim(tok), pa = A.a + (Math.random() < .5 ? 1 : -1) * Math.PI / 2;
        at(.28, () => { tween(st, "dx", Math.cos(pa) * cs * .9, .2); tween(st, "dy", Math.sin(pa) * cs * .9, .2); at(1.4, () => { tween(st, "dx", 0, .4); tween(st, "dy", 0, .4); }); });
      }
      goal.x += Math.cos(A.a) * cs * 2.5; goal.y += Math.sin(A.a) * cs * 2.5;
    }
    const r = { x: m.x, y: m.y, h: A.a + rnd(-.5, .5), v: cs * 5, t: 0 }, rect = canvas.dimensions.sceneRect;
    FX.push({
      u(dt) {
        r.t += dt; r.v = Math.min(cs * 32, r.v + cs * 70 * dt);
        const tp = !miss && tok ? tokPos(tok) : goal, want = Math.atan2(tp.y - r.y, tp.x - r.x);
        let dh = want - r.h; while (dh > Math.PI) dh -= TAU; while (dh < -Math.PI) dh += TAU;
        r.h += Math.max(-5 * dt, Math.min(5 * dt, dh));
        const px = r.x, py = r.y; r.x += Math.cos(r.h) * r.v * dt; r.y += Math.sin(r.h) * r.v * dt;
        const tx = r.x - Math.cos(r.h) * cs * .15, ty = r.y - Math.sin(r.h) * cs * .15;
        if (AIR(tx, ty)) part({ k: "smoke", x: tx, y: ty, vx: rnd(-8, 8) * K, vy: rnd(-8, 8) * K, s: cs * .07, gs: cs * .35, life: 1.6, col: "#a3a9b2", a: .4, drag: 1 });
        const dist = Math.hypot(tp.x - r.x, tp.y - r.y);
        let wall = false;
        if (r.t > .1) try { wall = !!CONFIG.Canvas.polygonBackends.move.testCollision({ x: px, y: py }, { x: r.x, y: r.y }, { type: "move", mode: "any" }); } catch (err) { /* */ }
        if (dist < cs * .35 || r.t > 3 || wall || !rect.contains(r.x, r.y)) {
          explode(r.x, r.y, .55, { frag: 14, jb: "small", jbSize: 3.5 });
          const hit = !miss && tok && dist < cs * .6 + radius(tok);
          play("explosionSmall", { x: r.x, y: r.y, on: hit ? tok : null });
          if (hit) hitTok(tok, 1.4, r.h);
          return false;
        }
        return true;
      },
      n(c) { c.save(); c.translate(r.x, r.y); c.rotate(r.h); c.globalAlpha = 1; c.fillStyle = "#c9ced6"; c.fillRect(-cs * .14, -1.5 * K, cs * .2, 3 * K); c.restore(); },
      d(c) { c.globalAlpha = .9; sp(c, spr("#ffb36b"), r.x - Math.cos(r.h) * cs * .16, r.y - Math.sin(r.h) * cs * .16, cs * .16); }
    });
  },
  gun(C, i = 0) {
    const s = C.w.s || 1, A = aim(C, i, .05), m = A.m;
    flash(m.x, m.y, cs * .7 * s, "#ffe08a", .07);
    sparks(m.x, m.y, 7, { ang: A.a, spread: .8, sp: cs * 7, life: .09, col: "#ffe7a1", w: 2 });
    light(m.x, m.y, cs * 2.5 * s, "#ffc36b", .12, .55);
    puff(m.x + Math.cos(A.a) * cs * .2, m.y + Math.sin(A.a) * cs * .2, Math.round(6 * s), { col: "#a7adb6", s: cs * .16, gs: cs * .9, life: 2.4, sp: cs * 1.6, a: .42, dir: A.a });
    recoil(C, .16 * s);
    play(s > 1.2 ? "rifle" : "gunshot", { x: m.x, y: m.y, src: C.sh });
    shot({
      sx: m.x, sy: m.y, a: A.a, L: A.L, v: cs * 85, len: cs * 1.3,
      draw: (c, hx, hy, tx, ty) => { c.globalAlpha = .45; c.strokeStyle = "#fff3c4"; c.lineWidth = 1.2 * K; ln(c, hx, hy, tx, ty); },
      end: (x, y) => {
        sparks(x, y, 5, { ang: A.a + Math.PI, spread: 2, sp: cs * 6, life: .2, col: "#ffe0a0" }); debris(x, y, 4);
        puff(x, y, 3, { col: "#8a8f96", s: cs * .12, gs: cs * .5, life: 1, sp: cs * .6, a: .35 });
        play("bulletHit", { x, y, on: A.tok });
        if (A.hit) hitTok(A.tok, .9 * s, A.a); else scorch(x, y, cs * .08, "0,0,0", .6);
      }
    });
    if (C.w.bolt) at(.5, () => {
      const mm = muzzle(C), s0 = tokPos(C.sh), pa = mm.a + Math.PI / 2;
      play("bolt", { x: mm.x, y: mm.y, src: C.sh });
      part({ k: "casing", x: s0.x + Math.cos(mm.a) * cs * .2, y: s0.y + Math.sin(mm.a) * cs * .2, vx: Math.cos(pa) * cs * rnd(3, 4.5), vy: Math.sin(pa) * cs * rnd(3, 4.5), rot: 0, vr: rnd(15, 25), s: 5 * K, life: 1.4, drag: 3.5, col: "#d9a441" });
      at(.28, () => play("casing", { x: mm.x, y: mm.y, src: C.sh }));
    });
  },
  grenade(C) {
    const hand = !C.w.launcher, s0 = tokPos(C.sh), tp = C.pt ?? tgPt(C, 0);
    const a0 = Math.atan2(tp.y - s0.y, tp.x - s0.x), r0 = radius(C.sh) * 1.05, m = { x: s0.x + Math.cos(a0) * r0, y: s0.y + Math.sin(a0) * r0, a: a0 };
    const tx = tp.x, ty = tp.y, d = Math.hypot(tx - m.x, ty - m.y), max = cs * 10;
    if (hand) {
      const fuse = 2.4, fly = .45 + Math.min(1, d / max) * .4;
      part({ k: "casing", x: m.x, y: m.y, vx: rnd(-1, 1) * cs * 3, vy: -cs * rnd(2, 3), rot: 0, vr: rnd(-20, 20), s: 6 * K, life: .9, drag: 3, col: "#9aa4b0" });
      at(.18, () => {
        play("throw", { x: m.x, y: m.y, src: C.sh });
        lob({
          sx: m.x, sy: m.y, tx, ty, dur: fly, h: cs * (1.2 + Math.min(1, d / max) * 1.6), blink: 1,
          land: (x, y) => {
            play("bounce", { x, y });
            const a = Math.atan2(y - m.y, x - m.x), g = { x, y }, rx = x + Math.cos(a) * cs * .3, ry = y + Math.sin(a) * cs * .3, left = Math.max(.5, fuse - .18 - fly);
            let tt = 0;
            FX.push({ u(dt) { tt += dt; const e = 1 - (1 - Math.min(1, tt / .4)) ** 2; g.x = x + (rx - x) * e; g.y = y + (ry - y) * e; if (tt >= left) { boom(C, C.w.wh, tx, ty); return false; } return true; }, n(c) { nade(c, g.x, g.y, 0); }, d(c) { blink(c, g.x, g.y); } });
          }
        });
      });
    } else {
      play("launcher", { x: m.x, y: m.y, src: C.sh });
      flash(m.x, m.y, cs * .5, "#ffd27a", .08);
      puff(m.x, m.y, 5, { col: "#9aa1aa", s: cs * .15, gs: cs * .9, life: 1.4, sp: cs * 1.4, a: .4, dir: m.a });
      recoil(C, .2);
      lob({ sx: m.x, sy: m.y, tx, ty, dur: .2 + d / (cs * 35), h: cs * (.6 + d / cs * .1), land: (x, y) => boom(C, C.w.wh, x, y) });
    }
  },
  melee(C) {
    const tok = tgOf(C, 0), s0 = tokPos(C.sh), t = tok ? tokPos(tok) : ahead(C, 1.2);
    const a = Math.atan2(t.y - s0.y, t.x - s0.x), d = Math.hypot(t.x - s0.x, t.y - s0.y);
    const reach = radius(C.sh) + (tok ? radius(tok) : cs * .4), L = Math.max(cs * .2, d - reach * .95);
    const sc = C.w.s || 1, run = .16 + L / cs * .035, pre = C.w.m === "vibro" ? .25 : .05, st = anim(C.sh), hit = !!tok && C.hit(0);
    if (C.w.m === "vibro") play("vibroOn", { x: s0.x, y: s0.y, src: C.sh });
    at(pre, () => { tween(st, "lx", Math.cos(a) * L, run); tween(st, "ly", Math.sin(a) * L, run); });
    at(pre + run - .04, () => { play("swing", { x: t.x, y: t.y, src: C.sh }); slash(C, a, sc, C.w.m); });
    at(pre + run + .06, () => {
      const tt = tok ? tokPos(tok) : t, ex = tt.x - Math.cos(a) * cs * .35, ey = tt.y - Math.sin(a) * cs * .35;
      if (!hit) {
        if (tok) { const ts = anim(tok), pa = a + Math.PI / 2 * (Math.random() < .5 ? 1 : -1); tween(ts, "dx", Math.cos(pa) * cs * .7, .15); tween(ts, "dy", Math.sin(pa) * cs * .7, .15); at(.7, () => { tween(ts, "dx", 0, .3); tween(ts, "dy", 0, .3); }); }
        return;
      }
      if (C.w.m === "vibro") { play("vibroHit", { x: tt.x, y: tt.y, src: C.sh, on: tok }); sparks(ex, ey, Math.round(14 * sc), { col: "#bfefff", sp: cs * 5, life: .25, ang: a + Math.PI, spread: 2 }); hitTok(tok, 1.1 * sc, a); }
      else if (C.w.m === "stun") { play("stun", { x: tt.x, y: tt.y, src: C.sh, on: tok }); for (let i = 0; i < 5; i++) part({ k: "arc", x: ex, y: ey, x2: tt.x + rnd(-.4, .4) * cs, y2: tt.y + rnd(-.4, .4) * cs, life: .25 + i * .06, col: "#9fd8ff", drag: 0 }); flash(ex, ey, cs * .6, "#9fd8ff", .12); light(ex, ey, cs * 2, "#6fb8ff", .3, .5); hitTok(tok, .6, a, { zap: 1.2, daze: 1.6 }); }
      else { play("slashHit", { x: tt.x, y: tt.y, src: C.sh, on: tok }); sparks(ex, ey, 3, { col: "#ffffff", sp: cs * 3, life: .15 }); hitTok(tok, .8, a); }
    });
    at(pre + run + .4, () => { tween(st, "lx", 0, .3); tween(st, "ly", 0, .3); });
  }
};

/** Токены в радиусе (в клетках) от точки. */
function tokensNear(x, y, R) {
  return (canvas.tokens?.placeables ?? []).filter(t => Math.hypot(t.center.x - x, t.center.y - y) <= R * cs + radius(t) * .5);
}
function boom(C, wh, x, y) {
  const air = AIR(x, y);
  // радиус взрыва — из шаблона SWADE, если игрок его положил; иначе средний (2 клетки)
  const rB = C.w.blastR || cs * 2, k = rB / (cs * 2), RB = rB / cs;
  const each = (R, fn) => { for (const t of tokensNear(x, y, R)) fn(t, Math.atan2(t.center.y - y, t.center.x - x)); };
  if (wh === "frag") { explode(x, y, k, { frag: 46, jb: "frag", jbSize: 6 }); play("explosion", { x, y }); each(RB, (t, a) => hitTok(t, 2, a)); }
  else if (wh === "he") {
    explode(x, y, 1.3 * k, { frag: 10, jb: "he", jbSize: 6.5 });
    if (air) { for (let i = 0; i < 30; i++) { const q = i / 30 * TAU + rnd(-.1, .1); part({ k: "smoke", x: x + Math.cos(q) * cs * .4, y: y + Math.sin(q) * cs * .4, vx: Math.cos(q) * cs * rnd(5, 8), vy: Math.sin(q) * cs * rnd(5, 8), s: cs * .3, gs: cs * .5, life: 2.4, col: "#6b6f76", a: .45, drag: 2.2 }); } part({ k: "ring", x, y, s: cs * .5, s2: cs * 4.5, life: .5, col: "#ffffff", a: .35, w: 5 }); }
    play("explosionBig", { x, y }); each(RB, (t, a) => hitTok(t, 2.4, a));
  }
  else if (wh === "smoke") { flash(x, y, cs * .4, "#ffffff", .06); play("smokePop", { x, y }); smokeCloud(x, y, C.w.blastR || cs * 3, { brief: !!C.w.screen }); }
  else if (wh === "flash") {
    flash(x, y, cs * 3, "#ffffff", .25); light(x, y, cs * 12, "#ffffff", .5, .9);
    if (air) part({ k: "ring", x, y, s: cs * .2, s2: cs * 2.5, life: .3, col: "#ffffff", a: .5, w: 3 });
    puff(x, y, 4, { col: "#c9ccd2", s: cs * .2, gs: cs * .8, life: 2, sp: cs, a: .35 });
    play("flashbang", { x, y }); at(.2, () => play("tinnitus", { x, y, gain: .9 }));
    scorch(x, y, cs * .4, "0,0,0", .35); each(6, t => { anim(t).daze = 3.5; });
  }
  else if (wh === "emp") {
    flash(x, y, cs * 1.2, "#bfeaff", .12); light(x, y, cs * 6, "#6fd6ff", .4, .6);
    part({ k: "ring", x, y, s: cs * .2, s2: cs * 4.5, life: .35, col: "#8fdcff", a: .9, w: 4 });
    at(.08, () => part({ k: "ring", x, y, s: cs * .2, s2: cs * 3.5, life: .4, col: "#e6f9ff", a: .6, w: 2 }));
    for (let i = 0; i < 14; i++) { const q = Math.random() * TAU, r = cs * rnd(.5, 3.5), q2 = q + rnd(-.5, .5), r2 = r + cs * rnd(-.8, .8); at(rnd(0, .5), () => part({ k: "arc", x: x + Math.cos(q) * r, y: y + Math.sin(q) * r, x2: x + Math.cos(q2) * r2, y2: y + Math.sin(q2) * r2, life: rnd(.15, .35), col: "#bfeaff", drag: 0 })); }
    dim(x, y, cs * 6, 1.4); play("emp", { x, y }); each(4.5, t => { anim(t).zap = 2.2; });
  }
  else if (wh === "inc") {
    flash(x, y, cs * 1.2, "#ffe2a0", .1); light(x, y, cs * 4, "#ff7a2a", .5, .6);
    if (air && jbOn()) vid(JB.inc, { x, y, size: rB * 2.2 });
    else for (let i = 0; i < 22; i++) { const q = Math.random() * TAU; part({ k: "flame", x, y, vx: Math.cos(q) * cs * rnd(3, 7), vy: Math.sin(q) * cs * rnd(3, 7), s: cs * rnd(.12, .22), gs: -cs * .05, life: rnd(.4, .8), drag: 5 }); }
    scorch(x, y, rB * .8, "20,10,5", .6); pool(x, y, rB * .8, air ? 6 : .9); play("incendiary", { x, y });
    if (air) { at(.2, () => play("fire", { x, y })); at(2.3, () => play("fire", { x, y })); at(4.2, () => play("fire", { x, y, gain: .7 })); }
    each(RB * .9, (t, a) => hitTok(t, 1.2, a, { burn: air ? 5 : 0 }));
  }
  else if (wh === "plasma") {
    flash(x, y, cs * 1.8, "#ffffff", .12);
    if (air && jbOn()) vid(JB.plasma, { x, y, size: rB * 2.6 });
    else for (let i = 0; i < 4; i++) part({ k: "glow", x, y, s: cs * (.5 + i * .3), gs: cs * 2.2, life: .5 + i * .1, col: i % 2 ? "#c56bff" : "#e9d4ff", a: .8, drag: 0 });
    part({ k: "ring", x, y, s: cs * .4, s2: cs * 3, life: .45, col: "#ff9a4a", a: .7, w: 4 });
    sparks(x, y, 30, { sp: cs * 10, life: .4, col: "#e2b8ff" }); light(x, y, cs * 5, "#a35cff", .6, .7);
    scorch(x, y, cs * 1.8, "35,8,45", .65); if (air) pool(x, y, cs * 1.2, 2.5);
    play("plasmaBoom", { x, y }); each(RB, (t, a) => hitTok(t, 2, a, { burn: air ? 3 : 0 }));
  }
}

/** Виды, у которых очередь своя (сплошной звук, свой шаг); остальные повторяются по одному выстрелу. */
const NATIVE = { needle: 1, blaster: 1, laser: 1 };
const GAP = { gun: .12, gyro: .3, plasma: .45 };

/**
 * Проиграть атаку.
 * @param {object} o
 * @param {object} o.cfg       настройки эффекта оружия (k — вид, s, p, R, r, fan, gap, climb, bolt, charge, m, wh, launcher)
 * @param {Token}  o.shooter
 * @param {Token[]} [o.targets]
 * @param {boolean[]} [o.hits]   по выстрелу на куб стрельбы: попал или нет
 * @param {{x:number,y:number}} [o.point]  куда (для гранат и выстрелов без цели)
 */
export function fireAttack({ cfg, shooter, targets = [], hits = null, point = null }) {
  if (!canvas.ready || !shooter || shooter.destroyed || !cfg?.k || !FIRE[cfg.k]) return;
  grid(); ensureOverlay();
  const tg = targets.filter(t => t && !t.destroyed && t !== shooter);
  const list = hits?.length ? hits : [tg.length > 0];
  const C = { w: cfg, sh: shooter, tg, hits: list, n: list.length, pt: point, hit: i => !!list[i % list.length], ti: spread(list.length, tg.length) };
  const k = cfg.k;
  if (NATIVE[k] || C.n < 2 || k === "melee" || k === "grenade") FIRE[k](C, 0);
  else for (let i = 0; i < C.n; i++) at(i * (GAP[k] || .15), () => FIRE[k](C, i));
}

/* ---------- кадр и отрисовка ---------- */

const NORM = { smoke: 1, debris: 1, casing: 1, scorch: 1 };
const ADD = { glow: 1, spark: 1, ember: 1, ring: 1, hot: 1, flame: 1, arc: 1 };

function drawP(c, p) {
  const u = p.t / p.life;
  switch (p.k) {
    case "light": c.globalAlpha = p.a * (1 - u) ** 2; sp(c, spr(p.col, 0), p.x, p.y, p.s); break;
    case "glow": c.globalAlpha = p.a * (1 - u) ** 1.5; sp(c, spr(p.col), p.x, p.y, p.s); break;
    case "spark": c.globalAlpha = 1 - u; c.strokeStyle = p.col; c.lineWidth = (p.w || 1.5) * K; c.lineCap = "round"; ln(c, p.x, p.y, p.x - p.vx * .035, p.y - p.vy * .035); break;
    case "ember": c.globalAlpha = (1 - u) * rnd(.5, 1); sp(c, spr(p.col), p.x, p.y, (p.s || 1.5) * 2.2 * K); break;
    case "ring": { const r = p.s + (p.s2 - p.s) * (1 - (1 - u) ** 2); c.globalAlpha = p.a * (1 - u); c.strokeStyle = p.col; c.lineWidth = (p.w || 2) * (1 - u * .5) * K; c.beginPath(); c.arc(p.x, p.y, r, 0, TAU); c.stroke(); break; }
    case "hot": { const col = u < .08 ? "#ffffff" : u < .3 ? "#ffd27a" : u < .6 ? "#ff7a2a" : "#b3261e"; c.globalAlpha = (1 - u) ** 1.2; sp(c, spr(col), p.x, p.y, p.s * (1.6 - u * .6)); break; }
    case "flame": { const col = u < .3 ? "#ffd27a" : u < .6 ? "#ff8a3c" : "#ff4a1a"; c.globalAlpha = (1 - u) * .85; sp(c, spr(col, 0), p.x, p.y, p.s); if (u < .4) { c.globalAlpha = (1 - u / .4) * .7; sp(c, spr("#ffe7a8"), p.x, p.y, p.s * .45); } break; }
    case "arc": bolt(c, p.x, p.y, p.x2, p.y2, p.col, 1 - u); break;
    case "smoke": c.globalAlpha = Math.max(0, p.a * (1 - u) * Math.min(1, p.t * 6)); sp(c, soft(p.col), p.x, p.y, p.s); break;
    case "debris": case "casing": c.globalAlpha = p.k === "debris" ? 1 - u * u : 1 - u ** 4; c.fillStyle = p.col; c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillRect(-p.s / 2, -p.s * .25, p.s, p.s * .5); c.restore(); break;
    case "scorch": c.globalAlpha = p.a * Math.min(1, (1 - u) / .3); sp(c, scorchSpr(p.col), p.x, p.y, p.s); break;
  }
}

/** Что творится с токенами: красная вспышка попадания (обычный слой). */
function tokensNormal(c) {
  for (const s of ANIM.values()) {
    if (!(s.flash > 0) || s.tok.destroyed || !s.tok.visible) continue;
    const p = tokPos(s.tok), r = radius(s.tok);
    c.globalAlpha = s.flash * .8; c.strokeStyle = "#ff5a4a"; c.lineWidth = cs * .1; c.beginPath(); c.arc(p.x, p.y, r * .95, 0, TAU); c.stroke();
  }
}
/** Оглушение и разряды на токенах (слой света). */
function tokensAdd(c) {
  for (const s of ANIM.values()) {
    if (s.tok.destroyed || !s.tok.visible) continue;
    const p = tokPos(s.tok), r = radius(s.tok);
    if (s.daze > 0) for (let i = 0; i < 3; i++) { const q = T * 4 + i * 2.09; c.globalAlpha = Math.min(1, s.daze); sp(c, spr("#fff4c2"), p.x + Math.cos(q) * r * 1.2, p.y + Math.sin(q) * r * .6 - r * .85, cs * .1); }
    if (s.zap > 0 && Math.random() < .6) { const q = Math.random() * TAU, q2 = q + rnd(1.5, 3); bolt(c, p.x + Math.cos(q) * r, p.y + Math.sin(q) * r, p.x + Math.cos(q2) * r, p.y + Math.sin(q2) * r, "#bfeaff", .9); }
  }
}

function updateTokens(dt) {
  const e = Math.exp(-10 * dt);
  for (const [id, s] of ANIM) {
    const tok = s.tok;
    if (tok.destroyed) { ANIM.delete(id); continue; }
    s.ox *= e; s.oy *= e;
    s.shake = Math.max(0, s.shake - dt * 1.2); s.flash = Math.max(0, s.flash - dt * 3);
    s.daze = Math.max(0, s.daze - dt); s.zap = Math.max(0, s.zap - dt);
    if (s.burn > 0) {
      s.burn -= dt; const p = tokPos(tok), r = radius(tok);
      if (Math.random() < .7) part({ k: "flame", x: p.x + rnd(-.7, .7) * r, y: p.y + rnd(-.7, .7) * r, vx: rnd(-5, 5) * K, vy: -cs * rnd(.4, .9), s: cs * rnd(.1, .2), gs: -cs * .12, life: rnd(.35, .7), drag: 1 });
    }
    let offx = s.ox + s.lx + s.dx, offy = s.oy + s.ly + s.dy;
    if (s.shake > 0) { offx += (Math.random() - .5) * s.shake * cs * .25; offy += (Math.random() - .5) * s.shake * cs * .25; }
    const idle = Math.abs(offx) + Math.abs(offy) < .3 && !s.tw && !(s.flash > 0) && !(s.daze > 0) && !(s.zap > 0) && !(s.burn > 0);
    const mesh = tok.mesh;
    if (mesh && !mesh.destroyed) {
      if (!s.base || mesh.x !== s.setX || mesh.y !== s.setY) s.base = { x: mesh.x, y: mesh.y };
      if (idle) mesh.position.set(s.base.x, s.base.y);
      else mesh.position.set(s.base.x + offx, s.base.y + offy);
      s.setX = mesh.x; s.setY = mesh.y;
    }
    if (idle) ANIM.delete(id);
  }
}

/* ---------- слой поверх карты ---------- */

const OV = { q: .75, cN: null, cA: null, xN: null, xA: null, tN: null, tA: null, root: null, sN: null, sA: null, mask: null };

function ensureOverlay() {
  if (!OV.cN) {
    OV.cN = document.createElement("canvas"); OV.cA = document.createElement("canvas");
    OV.xN = OV.cN.getContext("2d"); OV.xA = OV.cA.getContext("2d");
    OV.cN.width = OV.cA.width = OV.cN.height = OV.cA.height = 16;
    OV.tN = PIXI.Texture.from(OV.cN); OV.tA = PIXI.Texture.from(OV.cA);
  }
  if (OV.root && !OV.root.destroyed && OV.root.parent) return;
  const root = new PIXI.Container(); root.eventMode = "none"; root.name = "swmWeaponFx";
  OV.sN = root.addChild(new PIXI.Sprite(OV.tN));
  OV.sA = root.addChild(new PIXI.Sprite(OV.tA)); OV.sA.blendMode = PIXI.BLEND_MODES.ADD;
  OV.mask = root.addChild(new PIXI.Sprite(PIXI.Texture.EMPTY));
  OV.root = root;
  canvas.interface.addChild(root);
}

function setQuality(q) { OV.q = Math.max(.35, Math.min(1, Number(q) || .75)); }

function draw() {
  const r = canvas.app.renderer.screen, q = OV.q, W = Math.max(16, Math.ceil(r.width * q)), H = Math.max(16, Math.ceil(r.height * q));
  if (OV.cN.width !== W || OV.cN.height !== H) {
    for (const cv of [OV.cN, OV.cA]) { cv.width = W; cv.height = H; }
    // текстура PIXI сама не узнаёт о новом размере холста
    for (const t of [OV.tN, OV.tA]) t.baseTexture.setRealSize(W, H);
  }
  const wt = canvas.stage.worldTransform;
  for (const c of [OV.xN, OV.xA]) {
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = "source-over"; c.globalAlpha = 1; c.clearRect(0, 0, W, H);
    c.setTransform(q * wt.a, q * wt.b, q * wt.c, q * wt.d, q * wt.tx, q * wt.ty);
  }
  // обычный слой: дым, обломки, подпалины, гранаты, вспышки попаданий
  const n = OV.xN;
  for (const p of P) if (NORM[p.k]) drawP(n, p);
  for (const f of FX) if (f.n) { n.globalAlpha = 1; f.n(n); }
  tokensNormal(n);
  // слой света: всё светящееся складывается
  const a = OV.xA; a.globalCompositeOperation = "lighter";
  for (const p of P) if (p.k === "light") drawP(a, p);
  for (const p of P) if (ADD[p.k]) drawP(a, p);
  for (const f of FX) if (f.d) { a.globalAlpha = 1; f.d(a); }
  tokensAdd(a);
  OV.tN.baseTexture.update(); OV.tA.baseTexture.update();

  // спрайты закрывают экран: начало — в левом верхнем углу экрана, масштаб обратный масштабу сцены
  const o = OV.root.toLocal(new PIXI.Point(0, 0)), sc = canvas.stage.scale.x;
  for (const s of [OV.sN, OV.sA]) { s.position.set(o.x, o.y); s.scale.set(1 / (q * sc)); }
  const vis = canvas.visibility, useMask = !!vis?.tokenVision && (!game.user.isGM || (canvas.effects?.visionSources?.size ?? 0) > 0);
  const rt = canvas.masks?.vision?.renderTexture;
  if (useMask && rt) {
    if (OV.mask.texture !== rt) OV.mask.texture = rt;
    OV.mask.position.set(o.x, o.y); OV.mask.scale.set(1 / sc);
    OV.root.mask = OV.mask;
  } else OV.root.mask = null;
}

const active = () => P.length || FX.length || Q.length || ANIM.size;

function tick() {
  if (!canvas.ready) return;
  if (!active()) { if (OV.root && !OV.root.destroyed) OV.root.visible = false; return; }
  ensureOverlay(); OV.root.visible = true;
  grid();
  const dt = Math.min(.05, canvas.app.ticker.deltaMS / 1000);
  T += dt;
  if (Q.length) {
    const due = Q.filter(q => q.t <= T);
    if (due.length) { Q = Q.filter(q => q.t > T); due.sort((a, b) => a.t - b.t); for (const q of due) { try { q.fn(); } catch (err) { console.error("swm-core | эффект:", err); } } }
  }
  const old = FX; FX = [];
  for (const f of old) { let keep = false; try { keep = f.u(dt) !== false; } catch (err) { console.error("swm-core | эффект:", err); } if (keep) FX.push(f); }
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i]; p.t += dt;
    if (p.t >= p.life) { P[i] = P[P.length - 1]; P.pop(); continue; }
    const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; p.x += p.vx * dt; p.y += p.vy * dt;
    p.s = Math.max(0, p.s + p.gs * dt); if (p.rot != null) p.rot += p.vr * dt;
  }
  CLOUDS = CLOUDS.filter(c => c.until > T);
  updateTokens(dt);
  try { draw(); } catch (err) { console.error("swm-core | отрисовка эффектов:", err); P = []; FX = []; Q = []; }
}

/** Всё сбросить (смена сцены). */
function reset() {
  for (const s of ANIM.values()) { const m = s.tok?.mesh; if (s.base && m && !m.destroyed) m.position.set(s.base.x, s.base.y); }
  P = []; FX = []; Q = []; CLOUDS = []; ANIM.clear();
  for (const id of LASTING.keys()) endVid(`swm-smoke-${id}`);
  LASTING.clear();
  if (OV.root && !OV.root.destroyed) { OV.root.parent?.removeChild(OV.root); OV.root.destroy({ children: true }); }
  OV.root = null;
}

function state() {
  return { P: P.length, FX: FX.length, Q: Q.length, ANIM: ANIM.size, T, q: OV.q, root: !!OV.root && !OV.root.destroyed, canvas: OV.cN ? [OV.cN.width, OV.cN.height] : null, tex: OV.tN ? [OV.tN.width, OV.tN.height] : null };
}

export const engine = {
  tick, reset, setQuality, fireAttack, state,
  smokeCloud: (x, y) => { grid(); ensureOverlay(); smokeCloud(x, y); },
  lastingCloud: (id, x, y, R) => { grid(); ensureOverlay(); lastingCloud(id, x, y, R); },
  endCloud
};
