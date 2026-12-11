/**
 * Звуки оружия. Синтезируются в браузере (OfflineAudioContext), файлов нет.
 * Играют в звуковом контексте Foundry «Окружение» (его громкость — ползунок «Окружение»),
 * с поправкой на расстояние до слушателя, стены, среду и скорость звука.
 *
 * Слушатель — выбранный токен; у игрока без выбора — его токены; у мастера без выбора — центр экрана.
 * В вакууме чужие выстрелы не слышны; своё оружие слышно глухо, через руки и скафандр.
 */
import { MODULE_ID } from "../const.js";
import { envAt } from "./env.js";

const SR = 44100;
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---------- синтез (как на стенде «Эффекты оружия») ---------- */

function ev(p, t, a, g, d, lin = 0, h = 0) {
  p.setValueAtTime(lin ? 0 : .0001, t);
  if (lin) p.linearRampToValueAtTime(g, t + a); else p.exponentialRampToValueAtTime(g, t + a);
  if (h) p.setValueAtTime(g, t + a + h);
  p.exponentialRampToValueAtTime(.0001, t + a + h + d);
}
function nz(o, { t = 0, a = .002, d = .1, g = .5, ty = "bandpass", f = 1000, f2 = 0, q = .8, lin = 0 }) {
  const c = o.c, s = c.createBufferSource(); s.buffer = o.nb;
  const fl = c.createBiquadFilter(); fl.type = ty; fl.frequency.setValueAtTime(f, t);
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + d);
  fl.Q.value = q;
  const gn = c.createGain(); gn.gain.value = 0; ev(gn.gain, t, a, g, d, lin);
  s.connect(fl); fl.connect(gn); gn.connect(o.out); s.start(t, Math.random() * o.dur); s.stop(t + a + d + .02);
}
function tn(o, { t = 0, a = .002, d = .1, g = .3, ty = "sine", f = 440, f2 = 0, lp = 0, h = 0 }) {
  const c = o.c, s = c.createOscillator(); s.type = ty; s.frequency.setValueAtTime(f, t);
  if (f2) s.frequency.exponentialRampToValueAtTime(f2, t + a + h + d);
  const gn = c.createGain(); gn.gain.value = 0; ev(gn.gain, t, a, g, d, 0, h);
  let n = s;
  if (lp) { const fl = c.createBiquadFilter(); fl.type = "lowpass"; fl.frequency.value = lp; s.connect(fl); n = fl; }
  n.connect(gn); gn.connect(o.out); s.start(t); s.stop(t + a + h + d + .02);
}
function hum(o, { f = 100, g = .14, lp = 500, on = [[0, .42], [.55, .62]] }) {
  const c = o.c, s = c.createOscillator(); s.type = "sawtooth"; s.frequency.value = f;
  const fl = c.createBiquadFilter(); fl.type = "lowpass"; fl.frequency.value = lp;
  const gn = c.createGain(); gn.gain.setValueAtTime(0, 0);
  for (const [a, b] of on) {
    gn.gain.setValueAtTime(0, a); gn.gain.linearRampToValueAtTime(g, a + .04);
    gn.gain.setValueAtTime(g, b); gn.gain.linearRampToValueAtTime(0, b + .008);
  }
  s.connect(fl); fl.connect(gn); gn.connect(o.out); s.start(0); s.stop(on[on.length - 1][1] + .05);
}
function crk(o, { t = 0, d = .3, n = 20, g = .3, f = 3000, q = 2 }) {
  for (let i = 0; i < n; i++) {
    const tt = t + Math.random() * d;
    nz(o, { t: tt, a: .0005, d: .004 + Math.random() * .012, g: g * (.3 + Math.random() * .7) * (1 - (tt - t) / d * .7), f: f * (.6 + Math.random() * .8), q });
  }
}
function buzz(o, { t = 0, a = .01, d = .3, g = .2, f = 150, f2 = 0, am = 40, ty = "sawtooth", lp = 0, lin = 0, h = 0 }) {
  const c = o.c, s = c.createOscillator(); s.type = ty; s.frequency.setValueAtTime(f, t);
  if (f2) s.frequency.exponentialRampToValueAtTime(f2, t + a + h + d);
  const m = c.createGain(); m.gain.value = .5;
  const l = c.createOscillator(); l.frequency.value = am;
  const lg = c.createGain(); lg.gain.value = .5; l.connect(lg); lg.connect(m.gain);
  const gn = c.createGain(); gn.gain.value = 0; ev(gn.gain, t, a, g, d, lin, h);
  s.connect(m);
  if (lp) { const fl = c.createBiquadFilter(); fl.type = "lowpass"; fl.frequency.value = lp; m.connect(fl); fl.connect(gn); }
  else m.connect(gn);
  gn.connect(o.out); s.start(t); l.start(t); s.stop(t + a + h + d + .02); l.stop(t + a + h + d + .02);
}

/** Имя → [длительность, синтез]. Тот же набор, что на стенде. */
export const SND = {
  needle: [.6, o => { nz(o, { a: .035, d: .2, g: .85, ty: "bandpass", f: 910, f2: 455, q: .7, lin: 1 }); nz(o, { a: .03, d: .115, g: .4, ty: "lowpass", f: 315, lin: 1 }); }],
  blaster: [.55, o => { buzz(o, { a: .015, d: .17, g: .34, f: 150, f2: 240, am: 55, lp: 1400, lin: 1 }); nz(o, { t: .03, a: .001, d: .05, g: .85, f: 1800, q: .6 }); tn(o, { t: .03, d: .16, g: .65, f: 140, f2: 45 }); nz(o, { t: .04, d: .2, g: .06, ty: "highpass", f: 3000, q: .3 }); }],
  blasterShot: [.5, o => { nz(o, { t: .03, a: .001, d: .05, g: .85, f: 1800, q: .6 }); tn(o, { t: .03, d: .16, g: .65, f: 140, f2: 45 }); nz(o, { t: .04, d: .2, g: .06, ty: "highpass", f: 3000, q: .3 }); }],
  blasterHum: [1, o => buzz(o, { a: .015, h: .3, d: .17, g: .34, f: 150, f2: 240, am: 55, lp: 1400, lin: 1 })],
  blasterHeavy: [.9, o => { buzz(o, { a: .02, d: .28, g: .4, f: 100, f2: 170, am: 45, lp: 1100, lin: 1 }); nz(o, { t: .05, a: .001, d: .09, g: 1, f: 1300, q: .5 }); tn(o, { t: .05, d: .3, g: .9, f: 105, f2: 34 }); nz(o, { t: .06, d: .4, g: .1, ty: "highpass", f: 2500, q: .3 }); crk(o, { t: .08, d: .4, n: 10, g: .08, f: 3000 }); }],
  blasterHit: [.6, o => { nz(o, { a: .001, d: .12, g: .9, ty: "lowpass", f: 1400, f2: 300 }); tn(o, { d: .18, g: .6, f: 130, f2: 45 }); crk(o, { t: .01, d: .2, n: 10, g: .2, f: 3500 }); }],
  laserFire: [.6, o => { tn(o, { d: .012, g: .15, f: 3200 }); tn(o, { a: .006, h: .25, d: .2, g: .05, f: 9000, f2: 11000 }); }],
  laserClick: [.05, o => tn(o, { d: .012, g: .15, f: 3200 })],
  laserHum: [.8, o => tn(o, { a: .006, h: .45, d: .2, g: .05, f: 9000, f2: 11000 })],
  laserCharge: [.9, o => { tn(o, { a: .6, d: .08, g: .06, f: 2500, f2: 9500 }); tn(o, { a: .6, d: .08, g: .03, ty: "triangle", f: 1250, f2: 4700 }); }],
  laserHit: [.5, o => { nz(o, { a: .0005, d: .03, g: 1, ty: "highpass", f: 1800, q: .4 }); tn(o, { a: .001, d: .04, g: .4, f: 1100, f2: 180 }); nz(o, { t: .01, d: .35, g: .12, ty: "highpass", f: 6500, q: .3 }); crk(o, { t: .01, d: .25, n: 12, g: .12, f: 7000 }); }],
  plasma: [.8, o => { tn(o, { a: .004, d: .25, g: .9, f: 190, f2: 45 }); nz(o, { a: .02, d: .3, g: .45, ty: "lowpass", f: 300, f2: 2200, q: 1 }); tn(o, { a: .01, d: .45, g: .12, ty: "sawtooth", f: 90, f2: 60 }); crk(o, { t: .02, d: .35, n: 18, g: .15, f: 2500 }); }],
  plasmaHit: [1.4, o => { nz(o, { a: .005, d: .5, g: .8, ty: "bandpass", f: 300, f2: 1600, q: .7 }); tn(o, { d: .3, g: .5, f: 120, f2: 40 }); crk(o, { t: .05, d: 1.2, n: 50, g: .22, f: 2200 }); }],
  plasmaFizzle: [.6, o => { crk(o, { d: .4, n: 30, g: .18, f: 4000 }); nz(o, { a: .01, d: .3, g: .15, ty: "highpass", f: 3000, q: .3 }); }],
  fire: [2.2, o => { nz(o, { a: .15, d: 1.9, g: .25, ty: "lowpass", f: 700, q: .5 }); crk(o, { t: .05, d: 2, n: 70, g: .2, f: 1800 }); }],
  gyro: [.9, o => { nz(o, { a: .001, d: .05, g: .8, f: 1200, q: .6 }); nz(o, { t: .03, a: .05, d: .7, g: .35, ty: "bandpass", f: 900, f2: 3000, q: 1.2 }); }],
  explosion: [2.6, o => { nz(o, { a: .003, d: 1.8, g: 1, ty: "lowpass", f: 2200, f2: 120, q: .4 }); tn(o, { a: .005, d: .9, g: 1, f: 70, f2: 28 }); crk(o, { t: .1, d: 1.4, n: 40, g: .18, f: 1500 }); nz(o, { a: .001, d: .05, g: .8, ty: "highpass", f: 2500 }); }],
  explosionSmall: [1.5, o => { nz(o, { a: .002, d: .9, g: .9, ty: "lowpass", f: 2600, f2: 200, q: .4 }); tn(o, { d: .5, g: .8, f: 95, f2: 35 }); crk(o, { t: .05, d: .6, n: 16, g: .15, f: 2000 }); }],
  explosionBig: [3.4, o => { nz(o, { a: .004, d: 2.6, g: 1, ty: "lowpass", f: 1600, f2: 80, q: .5 }); tn(o, { a: .01, d: 1.4, g: 1, f: 55, f2: 22 }); nz(o, { t: .25, a: .2, d: 2, g: .3, ty: "lowpass", f: 500, q: .3 }); crk(o, { t: .2, d: 2, n: 60, g: .12, f: 1200 }); }],
  gunshot: [1.3, o => { nz(o, { a: .001, d: .16, g: 1, ty: "lowpass", f: 3500, f2: 600, q: .3 }); tn(o, { d: .15, g: .8, f: 160, f2: 55 }); nz(o, { t: .05, a: .03, d: .9, g: .12, ty: "lowpass", f: 900, q: .3 }); }],
  rifle: [1.8, o => { nz(o, { a: .001, d: .22, g: 1, ty: "lowpass", f: 4500, f2: 500, q: .3 }); tn(o, { d: .2, g: .9, f: 130, f2: 42 }); nz(o, { a: .0005, d: .02, g: .6, ty: "highpass", f: 3000 }); nz(o, { t: .08, a: .05, d: 1.4, g: .16, ty: "lowpass", f: 700, q: .3 }); }],
  bolt: [.35, o => { nz(o, { a: .001, d: .025, g: .6, f: 2200, q: 3 }); nz(o, { t: .12, a: .001, d: .03, g: .7, f: 1600, q: 3 }); tn(o, { t: .12, d: .04, g: .1, ty: "square", f: 700 }); }],
  casing: [.4, o => { tn(o, { d: .15, g: .15, f: 4200 }); tn(o, { d: .1, g: .1, f: 6100 }); tn(o, { t: .11, d: .08, g: .08, f: 4300 }); }],
  bulletHit: [.4, o => { nz(o, { a: .001, d: .07, g: .7, ty: "lowpass", f: 2000, f2: 400 }); crk(o, { d: .12, n: 6, g: .18, f: 3000 }); }],
  throw: [.4, o => nz(o, { a: .08, d: .22, g: .25, ty: "bandpass", f: 500, f2: 1800, q: 1.5 })],
  bounce: [.3, o => { nz(o, { a: .001, d: .05, g: .6, ty: "lowpass", f: 1200 }); tn(o, { d: .06, g: .3, f: 520, f2: 300 }); nz(o, { t: .13, a: .001, d: .04, g: .3, ty: "lowpass", f: 1200 }); }],
  launcher: [.5, o => { tn(o, { a: .002, d: .18, g: .9, f: 150, f2: 55 }); nz(o, { a: .001, d: .09, g: .5, ty: "lowpass", f: 700 }); nz(o, { t: .05, d: .25, g: .12, ty: "bandpass", f: 1500, f2: 600 }); }],
  smokePop: [3, o => { nz(o, { a: .001, d: .06, g: .6, ty: "lowpass", f: 1500 }); nz(o, { t: .05, a: .1, d: 2.7, g: .3, ty: "highpass", f: 2500, q: .3 }); }],
  flashbang: [2.2, o => { nz(o, { a: .0005, d: .5, g: 1, ty: "lowpass", f: 6000, f2: 200, q: .3 }); tn(o, { d: .4, g: 1, f: 90, f2: 30 }); nz(o, { a: .0005, d: .06, g: 1, ty: "highpass", f: 2000 }); }],
  tinnitus: [3.2, o => tn(o, { a: .3, d: 2.8, g: .08, f: 3800 })],
  emp: [1.2, o => { tn(o, { a: .003, d: .25, g: .8, f: 85, f2: 38 }); nz(o, { a: .001, d: .08, g: .5, ty: "lowpass", f: 700 }); for (let i = 0; i < 7; i++) { const t = .05 + Math.random() * .7; nz(o, { t, a: .001, d: rnd(.03, .08), g: .35 * (1 - t), f: rnd(1800, 3500), q: 1.2 }); } hum(o, {}); }],
  incendiary: [1, o => { nz(o, { a: .003, d: .4, g: .8, ty: "lowpass", f: 1800, f2: 300 }); nz(o, { t: .05, a: .1, d: .7, g: .4, ty: "bandpass", f: 400, f2: 1200 }); }],
  plasmaBoom: [2.2, o => { tn(o, { a: .01, d: .9, g: .9, f: 220, f2: 35 }); nz(o, { a: .01, d: 1.4, g: .6, ty: "bandpass", f: 200, f2: 2500, q: .8 }); crk(o, { t: .1, d: 1.6, n: 50, g: .2, f: 2800 }); }],
  swing: [.35, o => nz(o, { a: .06, d: .14, g: .4, ty: "bandpass", f: 700, f2: 2600, q: 2 })],
  slashHit: [.3, o => { nz(o, { a: .001, d: .08, g: .6, ty: "lowpass", f: 900 }); tn(o, { d: .1, g: .4, f: 160, f2: 70 }); }],
  vibroOn: [.6, o => buzz(o, { a: .12, d: .4, g: .18, f: 120, f2: 190, am: 47 })],
  vibroHit: [.6, o => { buzz(o, { a: .003, d: .4, g: .3, f: 190, am: 60, ty: "square" }); nz(o, { a: .005, d: .35, g: .35, f: 2800, q: 3 }); crk(o, { d: .3, n: 20, g: .12, f: 5000 }); }],
  stun: [.7, o => { crk(o, { d: .45, n: 60, g: .5, f: 3000, q: 1.2 }); buzz(o, { a: .005, d: .45, g: .2, f: 120, am: 35 }); }]
};

const BUF = {};
let preparing = null;

function render(dur, fn) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const c = new OAC(1, Math.ceil(SR * dur), SR);
  const nb = c.createBuffer(1, c.length * 2, SR);
  const ch = nb.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  fn({ c, nb, dur, out: c.destination });
  return c.startRendering();
}

/** Синтезировать все звуки (по два варианта каждого). Один раз на клиент. */
export function prepareSounds() {
  if (preparing) return preparing;
  if (!(window.OfflineAudioContext || window.webkitOfflineAudioContext)) return (preparing = Promise.resolve());
  preparing = Promise.all(Object.entries(SND).map(([k, v]) =>
    Promise.all([render(...v), render(...v)]).then(b => { BUF[k] = b; }).catch(err => console.warn(`${MODULE_ID} | звук ${k}:`, err))
  ));
  return preparing;
}

/* ---------- вывод ---------- */

let chain = null;

const volume = () => {
  try { return game.settings.get(MODULE_ID, "fxVolume"); } catch { return .8; }
};

function output() {
  const ctx = game.audio?.environment;
  if (!ctx || game.audio.locked) return null;
  if (chain?.ctx === ctx) return chain;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 5;
  const vol = ctx.createGain(); vol.gain.value = volume();
  vol.connect(comp);
  comp.connect(ctx.gainNode ?? ctx.destination);
  chain = { ctx, input: vol };
  return chain;
}

export function setVolume(v) { if (chain) chain.input.gain.value = v; }

/** Метров в одной клетке сцены (в SWADE 1″ = 2 м, если сцена не в метрах). */
function metersPerSquare() {
  const g = canvas.scene?.grid;
  return g && /^(м|m)/i.test(g.units ?? "") && g.distance > 0 ? g.distance : 2;
}

function listeners() {
  const ctl = canvas.tokens?.controlled ?? [];
  if (ctl.length) return ctl.map(t => ({ x: t.center.x, y: t.center.y, token: t }));
  if (!game.user.isGM) {
    const own = (canvas.tokens?.placeables ?? []).filter(t => t.isOwner && t.actor?.hasPlayerOwner);
    if (own.length) return own.map(t => ({ x: t.center.x, y: t.center.y, token: t }));
  }
  const p = canvas.stage.pivot;
  return [{ x: p.x, y: p.y, token: null, free: true }];
}

/**
 * Проиграть звук в точке сцены.
 * @param {string} name   имя из SND
 * @param {object} o
 * @param {number} o.x,o.y  где звучит
 * @param {Token}  [o.src]  чьё это оружие: его владелец слышит звук «изнутри», и в вакууме тоже
 * @param {Token}  [o.on]   в кого попало: этот токен тоже слышит удар через тело
 * @param {number} [o.gain]
 */
export function play(name, { x, y, src = null, on = null, gain = 1 } = {}) {
  const out = output();
  const bufs = BUF[name];
  if (!out || !bufs || !canvas.ready || x == null) return;
  const cs = canvas.grid.size;
  const L = listeners().reduce((best, l) => !best || Math.hypot(l.x - x, l.y - y) < Math.hypot(best.x - x, best.y - y) ? l : best, null);
  const self = !!(L.token && ((src && L.token.id === src.id) || (on && L.token.id === on.id)));
  const vacS = envAt(x, y) === "vacuum";
  const vacL = L.token ? envAt(L.x, L.y) === "vacuum" : vacS;

  const ctx = out.ctx;
  const s = ctx.createBufferSource();
  s.buffer = bufs[Math.random() * bufs.length | 0];
  let node = s, g = gain, delay = 0, pan = 0, lowpass = 0;

  if (self) {
    if (vacS || vacL) { lowpass = 320; g *= .8; }
  } else {
    if (vacS || vacL) return;
    const d = Math.hypot(x - L.x, y - L.y) / cs;
    g *= 1 / (1 + (d / 12) ** 1.6);
    if (g < .015) return;
    delay = d * metersPerSquare() / 340;
    const span = L.free ? canvas.app.renderer.screen.width / 2 / canvas.stage.scale.x : cs * 12;
    pan = Math.max(-.8, Math.min(.8, (x - L.x) / span * .8));
    if (!L.free && d > .5) {
      try {
        const backend = CONFIG.Canvas.polygonBackends.sound;
        if (backend.testCollision({ x: L.x, y: L.y }, { x, y }, { type: "sound", mode: "any" })) { lowpass = 600; g *= .55; }
      } catch (err) { /* нет стен */ }
    }
  }

  if (lowpass) {
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = lowpass;
    node.connect(f); node = f;
  }
  const gn = ctx.createGain(); gn.gain.value = g; node.connect(gn); node = gn;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); node = p;
  }
  node.connect(out.input);
  s.start(ctx.currentTime + delay);
}
