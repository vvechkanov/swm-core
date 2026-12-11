/**
 * Среда на карте: воздух, вакуум или дым. От неё зависят звук и эффекты оружия.
 *
 * Сцена задаёт среду по умолчанию (флаг swm-core.env), регион может её переопределить
 * (тот же флаг на регионе). Выбор добавлен прямо в окна настройки сцены и региона.
 */
import { MODULE_ID } from "../const.js";

export const ENVS = { air: "Воздух", vacuum: "Вакуум", smoke: "Дым" };

/** Среда сцены по умолчанию. */
export function sceneEnv(scene = canvas?.scene) {
  const e = scene?.flags?.[MODULE_ID]?.env;
  return e in ENVS ? e : "air";
}

let cache = new Map();
let cacheFrame = -1;

/** Среда в точке сцены (координаты в пикселях сцены). */
export function envAt(x, y, elevation = 0) {
  const scene = canvas?.scene;
  if (!scene) return "air";
  const frame = canvas.app?.ticker?.lastTime ?? 0;
  if (frame !== cacheFrame) { cache = new Map(); cacheFrame = frame; }
  const step = (canvas.grid?.size ?? 100) / 4;
  const key = `${Math.round(x / step)},${Math.round(y / step)},${elevation}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let env = null;
  for (const region of scene.regions) {
    const e = region.flags?.[MODULE_ID]?.env;
    if (!(e in ENVS)) continue;
    try {
      if (region.testPoint({ x, y, elevation })) { env = e; break; }
    } catch (err) { /* регион без формы */ }
  }
  env ??= sceneEnv(scene);
  cache.set(key, env);
  return env;
}

export const isAir = (x, y) => envAt(x, y) !== "vacuum";

/* -------------------------------------------- */
/*  Выбор среды в окнах сцены и региона          */
/* -------------------------------------------- */

function select(name, value, { inherit }) {
  const opts = [];
  if (inherit) opts.push(`<option value="">Как у сцены</option>`);
  for (const [k, label] of Object.entries(ENVS)) {
    if (!inherit && k === "smoke") continue;
    opts.push(`<option value="${k}" ${value === k ? "selected" : ""}>${label}</option>`);
  }
  return `<select name="${name}">${opts.join("")}</select>`;
}

function group({ label, hint, control }) {
  const div = document.createElement("div");
  div.className = "form-group swm-env";
  div.innerHTML = `<label>${label}</label><div class="form-fields">${control}</div><p class="hint">${hint}</p>`;
  return div;
}

function rootOf(html) {
  if (html instanceof HTMLElement) return html;
  return html?.[0] ?? null;
}

function injectRegion(app, html) {
  if (game.system?.id !== "swade" || !game.user.isGM) return;
  const root = rootOf(html) ?? app.element;
  if (!root || root.querySelector(".swm-env")) return;
  const doc = app.document;
  const value = doc?.flags?.[MODULE_ID]?.env ?? "";
  const el = group({
    label: "Среда",
    hint: "Swm-core: внутри региона звук и эффекты оружия считаются для этой среды. В вакууме чужие выстрелы не слышны.",
    control: select(`flags.${MODULE_ID}.env`, value, { inherit: true })
  });
  // .tab — сам раздел; кнопка вкладки в навигации тоже несёт data-tab, но без класса tab
  const tab = root.querySelector('.tab[data-tab="identity"]') ?? root.querySelector("form") ?? root;
  const anchor = tab.querySelector(".form-group:last-of-type");
  if (anchor) anchor.after(el); else tab.prepend(el);
}

function injectScene(app, html) {
  if (game.system?.id !== "swade" || !game.user.isGM) return;
  const root = rootOf(html) ?? app.element;
  if (!root || root.querySelector(".swm-env")) return;
  const doc = app.document;
  const el = group({
    label: "По умолчанию",
    hint: "Воздух внутри кораблей и станций, вакуум снаружи. Отдельные места можно переопределить регионами.",
    control: select(`flags.${MODULE_ID}.env`, sceneEnv(doc), { inherit: false })
  });
  // Отдельный блок в конце вкладки «Основное». Искать раздел (.tab), а не кнопку вкладки:
  // у кнопки в навигации тот же data-tab, и поле раньше попадало прямо в неё.
  const block = document.createElement("fieldset");
  block.innerHTML = "<legend>Среда (swm-core)</legend>";
  block.append(el);
  const tab = root.querySelector('.tab[data-tab="basics"]') ?? root.querySelector("form") ?? root;
  tab.append(block);
}

export function registerEnvHooks(on) {
  on("renderRegionConfig", injectRegion);
  on("renderSceneConfig", injectScene);
  // регион появился, сдвинулся или пропал — среда в точках могла измениться
  for (const h of ["createRegion", "updateRegion", "deleteRegion", "updateScene"]) on(h, () => { cache = new Map(); });
}
