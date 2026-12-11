/**
 * Касание токенов на сценах без сетки. В SWADE ближний бой — когда подставки касаются.
 *
 * - Сквозь врага (другое отношение, не нейтральный) токен не проходит: останавливается вплотную, край к краю.
 * - Сквозь своих и нейтральных проходит, но закончить ход на чужой подставке не может — отъезжает назад по пути.
 * - Ход закончился почти вплотную к врагу (зазор меньше доли клетки из настройки) — токен прилипает к нему.
 *
 * Когда действует — настройка мира «Касание токенов»: вместе с подставками (пока они видны — по умолчанию),
 * только в бою (на сцене есть бой), всегда, выключено.
 *
 * Встаёт туда же, где Foundry останавливает токен у стены (Token#constrainMovementPath): работают
 * предпросмотр при перетаскивании, ход с клавиатуры и move() из макросов. Мастер с «Перемещением без
 * ограничений» ходит свободно. Невидимые игроку токены его не останавливают, чтобы не выдать себя.
 * Подставка — круг по меньшей стороне токена; высота — глубина токена над его высотой.
 */
import { MODULE_ID } from "./const.js";

const TOL = 2; // px: касание после округления ещё не наложение
const TARGET = "foundry.canvas.placeables.Token.prototype.constrainMovementPath";

const setting = (key, fallback) => { try { return game.settings.get(MODULE_ID, key); } catch { return fallback; } };

/** Центр, радиус и размер подставки токена в точке пути (или там, где он стоит). */
function body(doc, wp, gs) {
  const w = (wp?.width ?? doc.width) * gs, h = (wp?.height ?? doc.height) * gs;
  const x = wp?.x ?? doc.x, y = wp?.y ?? doc.y;
  return { x: x + w / 2, y: y + h / 2, r: Math.min(w, h) / 2, w, h };
}

/** Радиус подставки токена в пикселях (им же рисуется подставка в bases.js). */
export const bodyRadius = doc => Math.min(doc.width, doc.height) * doc.parent.grid.size / 2;

/** Бои этой сцены (и бои без сцены — они идут везде). */
export const combatsOf = scene => game.combats.filter(c => c.combatants.size && (!c.scene || c.scene === scene));

/** Включено ли по режиму «combat / always / off» на этой сцене (режимы подставок и касания). */
export const activeOn = (scene, mode) => mode === "always" || (mode === "combat" && combatsOf(scene).length > 0);

const CONTACT_MODES = ["bases", "combat", "always", "off"];

/** Режим касания; «вместе с подставками» — режим подставок. */
function contactMode() {
  const m = setting("contact", "bases");
  return m === "bases" || !CONTACT_MODES.includes(m) ? setting("bases", "combat") : m;
}

const lerp = (A, B, t) => ({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t });
const dist = (A, B) => Math.hypot(A.x - B.x, A.y - B.y);

/** Сквозь кого нельзя пройти: другое отношение и не нейтральный. */
function hostile(mover, other) {
  const N = CONST.TOKEN_DISPOSITIONS.NEUTRAL;
  return other.disposition !== N && other.disposition !== mover.disposition;
}

/** Токены, о которые можно споткнуться: тот же уровень, пересечение по высоте, видны ходящему, не выбыли. */
function obstacles(token, wp0) {
  const doc = token.document, scene = doc.parent, gs = scene.grid.size, units = scene.grid.distance;
  const dead = CONFIG.specialStatusEffects?.DEFEATED;
  const level = wp0.level ?? doc.level;
  const e0 = wp0.elevation ?? doc.elevation, h0 = (wp0.depth ?? doc.depth ?? 1) * units;
  const out = [];
  for (const d of scene.tokens) {
    if (d.id === doc.id || d.object?.isDragged) continue;
    if (level && d.level && d.level !== level) continue;
    if (!game.user.isGM && (d.hidden || !d.object?.visible)) continue;
    if (dead && d.hasStatusEffect?.(dead)) continue;
    const e = d.elevation, h = (d.depth ?? 1) * units;
    if (!(e0 < e + h && e < e0 + h0)) continue;
    out.push({ ...body(d, null, gs), hostile: hostile(doc, d) });
  }
  return out;
}

/**
 * Наименьшая доля отрезка A→B, на которой центр подходит к центру c ближе S (вход в круг).
 * Уже касается и идёт внутрь — 0; идёт наружу или мимо — null.
 */
function entry(A, B, c, S) {
  const dx = B.x - A.x, dy = B.y - A.y, fx = A.x - c.x, fy = A.y - c.y;
  const a = dx * dx + dy * dy;
  if (a < 1e-6) return null;
  const b = 2 * (dx * fx + dy * fy), k = fx * fx + fy * fy - S * S;
  if (k <= 0) return b < 0 ? 0 : null;
  const disc = b * b - 4 * a * k;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/** Поставить точку пути так, чтобы центр подставки встал в c. */
function place(wp, c, ref) {
  wp.x = Math.round(c.x - ref.w / 2);
  wp.y = Math.round(c.y - ref.h / 2);
  wp.snapped = false;
}

/** Поправить путь, уже обрезанный стенами. null — трогать нечего. */
function adjust(token, path) {
  const doc = token.document, gs = doc.parent.grid.size;
  const obs = obstacles(token, path[0]);
  if (!obs.length) return null;
  const P = path.map(wp => body(doc, wp, gs));
  const r0 = P[0].r;
  const teleport = wp => !!CONFIG.Token.movement?.actions?.[wp.action]?.teleport;
  let out = path.map(wp => ({ ...wp }));
  let cut = false;

  // 1. Сквозь врага — нет: первая точка касания на пути.
  let hit = null;
  for (let i = 1; i < path.length && !hit; i++) {
    if (teleport(path[i])) continue;
    for (const o of obs) {
      if (!o.hostile) continue;
      const t = entry(P[i - 1], P[i], o, r0 + o.r);
      if (t !== null && (!hit || t < hit.t)) hit = { i, t };
    }
  }
  if (hit) {
    cut = true;
    if (hit.t <= 1e-6) out = out.slice(0, hit.i);
    else {
      out = out.slice(0, hit.i + 1);
      place(out[hit.i], lerp(P[hit.i - 1], P[hit.i], hit.t), P[hit.i]);
    }
  } else if (!teleport(path.at(-1))) {
    // 2. Почти вплотную к врагу — прилипнуть.
    const m = setting("contactMagnet", 0.35) * gs, D = P.at(-1);
    let best = null;
    for (const o of obs) {
      if (!o.hostile) continue;
      const gap = dist(D, o) - (r0 + o.r);
      if (gap > TOL && gap <= m && (!best || gap < best.gap)) best = { gap, o };
    }
    if (best) {
      const { o } = best, d = dist(D, o), S = r0 + o.r;
      const c = { x: o.x + (D.x - o.x) / d * S, y: o.y + (D.y - o.y) / d * S };
      if (!obs.some(q => q !== o && dist(c, q) < r0 + q.r - TOL)) place(out.at(-1), c, D);
    }
  }

  // 3. Не заканчивать ход на чужой подставке: отъехать назад по последнему отрезку.
  for (let n = 0; n < 6 && out.length > 1; n++) {
    const last = out.length - 1, D = body(doc, out[last], gs), A = body(doc, out[last - 1], gs);
    // кто уже стоял на подставке в начале отрезка — с того не сгоняем
    const over = obs.filter(o => dist(D, o) < r0 + o.r - TOL && dist(A, o) >= r0 + o.r - TOL);
    if (!over.length) break;
    cut = true;
    let t = null;
    for (const o of over) {
      const te = entry(A, D, o, r0 + o.r);
      if (te !== null) t = t === null ? te : Math.min(t, te);
    }
    if (t === null || t <= 1e-6) out.pop();
    else place(out[last], lerp(A, D, t), D);
  }
  return { path: out, cut };
}

function constrain(wrapped, waypoints, options = {}) {
  const res = wrapped(waypoints, options);
  if (options.ignoreWalls) return res;
  const scene = this.document?.parent;
  if (scene?.grid?.type !== CONST.GRID_TYPES.GRIDLESS || !activeOn(scene, contactMode())) return res;
  const [path, constrained] = res;
  if (!Array.isArray(path) || path.length < 2) return res;
  try {
    const out = adjust(this, path);
    if (out) return [out.path, constrained || out.cut];
  } catch (err) {
    console.warn(`${MODULE_ID} | касание токенов`, err);
  }
  return res;
}

let unpatch = null;

/** Настройки — в init; обёртка — в setup (libWrapper к этому времени готов). */
export function initContact() {
  registerContactSettings();
  Hooks.once("setup", patchContact);
}

export function registerContactSettings() {
  game.settings.register(MODULE_ID, "contact", {
    name: "SWM.Settings.Contact.Name",
    hint: "SWM.Settings.Contact.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: Object.fromEntries(CONTACT_MODES.map(m => [m, `SWM.Settings.Contact.${m[0].toUpperCase()}${m.slice(1)}`])),
    default: "bases"
  });
  game.settings.register(MODULE_ID, "contactMagnet", {
    name: "SWM.Settings.ContactMagnet.Name",
    hint: "SWM.Settings.ContactMagnet.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 1, step: 0.05 },
    default: 0.35
  });
}

/** Обернуть Token#constrainMovementPath. Возвращает снятие обёртки (для отладки). */
export function patchContact() {
  if (unpatch) return unpatch;
  if (typeof libWrapper === "function") {
    libWrapper.register(MODULE_ID, TARGET, constrain, "WRAPPER");
    unpatch = () => { libWrapper.unregister(MODULE_ID, TARGET, false); unpatch = null; };
  } else {
    const proto = foundry.canvas.placeables.Token.prototype, orig = proto.constrainMovementPath;
    proto.constrainMovementPath = function (...args) { return constrain.call(this, orig.bind(this), ...args); };
    unpatch = () => { proto.constrainMovementPath = orig; unpatch = null; };
  }
  return unpatch;
}
