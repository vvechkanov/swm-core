/**
 * Подставка под токеном — тот самый круг, о который упирается касание (contact.js).
 *
 * Диск (assets/base.webp — подставка миниатюры сверху: доски и чёрный бортик). Бортик подкрашен цветом
 * отношения: свои голубые, враги красные, нейтральные жёлтые, скрытые серые. Краска — отдельная картинка
 * бортика в оттенках серого (assets/base-rim.webp) с тинтом, поэтому блики и тени бортика остаются.
 * У того, чей сейчас ход, вокруг подставки ореол.
 * Когда видна — настройка мира «Подставки»: только в бою (на сцене есть бой), всегда, выключено.
 * Только на сценах без сетки, как и касание.
 *
 * Лежит в основной группе холста слоем 699: под всеми токенами той же высоты, над тайлами и рисунками,
 * освещается вместе с полом. Каждый кадр догоняет фигуру токена (ход, анимация, перетаскивание)
 * и повторяет её видимость: что не видно игроку, того и подставки не видно.
 */
import { MODULE_ID } from "./const.js";
import { bodyRadius, combatsOf } from "./contact.js";

const SORT_LAYER = 699;
let texDir = `modules/${MODULE_ID}/assets`;
let textures = null;         // { disc, rim }: null — ещё не грузили, false в поле — нет картинки, рисуем сами
let modeOverride = null;     // для отладки без настроек
const bases = new Map();     // Token → { root, disc, rim, key }
let ticking = false;

function mode() {
  if (modeOverride) return modeOverride;
  try { return game.settings.get(MODULE_ID, "bases"); } catch { return "combat"; }
}

/**
 * Краска бортика по отношению. Подставка освещается вместе с полом, а свет сцены поднимает тёмные каналы
 * (насыщенный красный становится розовым), поэтому цвета взяты темнее, чем должны выглядеть.
 */
function rimColor(doc) {
  const D = CONST.TOKEN_DISPOSITIONS;
  return { [D.FRIENDLY]: 0x1478b4, [D.HOSTILE]: 0xa01408, [D.NEUTRAL]: 0x9a7408 }[doc.disposition] ?? 0x4a525c;
}

/** Состояние подставки токена: показывать ли, радиус, цвет, его ли ход. */
function stateOf(token, m) {
  const src = token.isPreview ? (token._original ?? token) : token;
  const doc = src.document, scene = doc?.parent;
  if (!scene || scene.grid?.type !== CONST.GRID_TYPES.GRIDLESS || m === "off") return null;
  const fights = combatsOf(scene);
  if (m !== "always" && !fights.length) return null;
  const turn = fights.some(c => c.started && c.combatant?.tokenId === doc.id);
  return { r: bodyRadius(token.document), color: rimColor(doc), turn };
}

const sprite = tex => { const s = new PIXI.Sprite(tex); s.anchor.set(0.5); return s; };

function make() {
  const root = new PIXI.Container();
  root.name = "swm-base";
  root.sortLayer = SORT_LAYER;
  root.eventMode = "none";
  const glow = new PIXI.Graphics();
  const disc = textures.disc ? sprite(textures.disc) : new PIXI.Graphics();
  const rim = textures.rim ? sprite(textures.rim) : new PIXI.Graphics();
  root.addChild(glow, disc, rim);
  canvas.primary.addChild(root);
  return { root, glow, disc, rim, key: "" };
}

function draw(b, { r, color, turn }) {
  if (b.disc instanceof PIXI.Sprite) b.disc.width = b.disc.height = r * 2;
  else b.disc.clear().beginFill(0x5a3426).drawCircle(0, 0, r).endFill();
  if (b.rim instanceof PIXI.Sprite) { b.rim.width = b.rim.height = r * 2; b.rim.tint = color; }
  else b.rim.clear().lineStyle({ width: Math.max(3, r * 0.09), color, alpha: 1, alignment: 0 }).drawCircle(0, 0, r);
  b.glow.clear();
  if (turn) for (const [k, a] of [[0.2, 0.18], [0.12, 0.3], [0.06, 0.45]])
    b.glow.lineStyle({ width: r * k, color, alpha: a, alignment: 1 }).drawCircle(0, 0, r);
}

function drop(token) {
  const b = bases.get(token);
  if (!b) return;
  bases.delete(token);
  if (!b.root.destroyed) b.root.destroy({ children: true });
}

function sync() {
  if (!canvas.ready) return;
  const m = mode();
  for (const token of canvas.tokens.placeables.concat(canvas.tokens.preview?.children ?? [])) {
    if (!token.mesh || token.destroyed) continue;
    const st = stateOf(token, m);
    let b = bases.get(token);
    if (!st) { if (b) b.root.visible = false; continue; }
    if (!b) bases.set(token, b = make());
    const key = `${st.r}|${st.color}|${st.turn}`;
    if (b.key !== key) { draw(b, st); b.key = key; }
    const mesh = token.mesh;
    b.root.visible = token.visible && mesh.visible && !mesh.destroyed;
    if (!b.root.visible) continue;
    b.root.position.set(mesh.x, mesh.y);
    b.root.elevation = mesh.elevation;
    b.root.alpha = mesh.alpha;
  }
  for (const token of bases.keys()) if (token.destroyed || !token.mesh || token.mesh.destroyed) drop(token);
}

async function start() {
  if (textures === null) {
    const load = async f => { try { return await foundry.canvas.loadTexture(`${texDir}/${f}`) || false; } catch { return false; } };
    const [disc, rim] = await Promise.all([load("base.webp"), load("base-rim.webp")]);
    textures = { disc, rim };
  }
  if (!ticking) { canvas.app.ticker.add(sync, null, PIXI.UPDATE_PRIORITY.LOW + 1); ticking = true; }
}

function stop() {
  if (ticking) { canvas.app?.ticker?.remove(sync); ticking = false; }
  for (const token of [...bases.keys()]) drop(token);
}

/** Настройка и хуки. Возвращает снятие (для отладки). */
export function initBases({ register = true } = {}) {
  if (register) game.settings.register(MODULE_ID, "bases", {
    name: "SWM.Settings.Bases.Name",
    hint: "SWM.Settings.Bases.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: { combat: "SWM.Settings.Bases.Combat", always: "SWM.Settings.Bases.Always", off: "SWM.Settings.Bases.Off" },
    default: "combat"
  });
  const ids = [["canvasReady", () => start()], ["canvasTearDown", () => stop()], ["destroyToken", t => drop(t)]]
    .map(([h, fn]) => [h, Hooks.on(h, fn)]);
  if (canvas?.ready) start();
  return () => { stop(); for (const [h, id] of ids) Hooks.off(h, id); };
}

/** Отладка: другая папка с картинками подставки, другой режим без настройки. */
export function debugBases({ tex, mode: m } = {}) {
  if (tex) { texDir = tex; textures = null; stop(); start(); }
  if (m !== undefined) modeOverride = m;
}
