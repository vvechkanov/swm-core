/**
 * Дымовая завеса: дымовая граната оставляет регион «Дымовая завеса» на месте взрыва.
 *
 * - внутри среда «дым»: лазеры слабеют, как в дыму (env.js);
 * - цель внутри — штраф −4 к атаке (поведение SWADE «Модификаторы атаки», освещение «Темно»;
 *   его учитывает окно броска самой системы, в swade-tools обзор выбирают в окне);
 * - облако рисует каждый клиент сам, пока регион есть.
 *
 * Зрение дым не перекрывает: по правилам он лишь ухудшает обзор (−4, как «Темно»),
 * сквозь облако видно и можно стрелять.
 *
 * Удалить регион — дым рассеется. Подвинуть или изменить регион — облако пойдёт следом.
 * Регион ставит активный мастер.
 */
import { MODULE_ID } from "../const.js";
import { engine } from "./engine.js";
import { envAt, sceneEnv } from "./env.js";

const KEY = "screen";

/** Регион — дымовая завеса. */
export const isScreen = region => !!region?.flags?.[MODULE_ID]?.[KEY];

const isActiveGM = () => !!game.users.activeGM?.isSelf;

/* -------------------------------------------- */
/*  Создание                                     */
/* -------------------------------------------- */

/**
 * Поставить завесу (только активный мастер).
 * @param {Scene} scene
 * @param {{x:number, y:number, r?:number}} at  центр и радиус в пикселях сцены (по умолчанию 3 клетки)
 */
export async function createScreen(scene, { x, y, r = 0 } = {}) {
  if (!isActiveGM() || !scene || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  // в вакууме дым разлетается сразу — завесы нет
  const env = scene === canvas?.scene ? envAt(x, y) : sceneEnv(scene);
  if (env === "vacuum") return null;
  const behaviors = CONFIG.RegionBehavior.dataModels?.attackModifiers
    ? [{ type: "attackModifiers", name: game.i18n.localize("SWM.Smoke.Penalty"), system: { illumination: "dark" } }]
    : [];
  const [region] = await scene.createEmbeddedDocuments("Region", [{
    name: game.i18n.localize("SWM.Smoke.Name"),
    color: "#7d8793",
    shapes: [{ type: "circle", x, y, radius: r > 0 ? r : scene.grid.size * 3 }],
    visibility: CONST.REGION_VISIBILITY.LAYER,
    behaviors,
    flags: { [MODULE_ID]: { env: "smoke", [KEY]: { at: Date.now() } } }
  }]);
  return region ?? null;
}

/* -------------------------------------------- */
/*  Облако                                       */
/* -------------------------------------------- */

function cloudOf(region) {
  const sh = region.shapes?.[0];
  if (region.shapes?.length === 1 && sh?.type === "circle") return { x: sh.x, y: sh.y, R: Number(sh.radius) || 0 };
  const b = region.bounds;
  return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2, R: Math.min(b.width, b.height) / 2 } : null;
}

function showCloud(region) {
  if (!canvas.ready || region.parent !== canvas.scene) return;
  if (!isScreen(region)) { engine.endCloud(region.id); return; }
  const c = cloudOf(region);
  if (c && c.R > 0) engine.lastingCloud(region.id, c.x, c.y, c.R);
}

function showAll() {
  if (!canvas.ready) return;
  for (const region of canvas.scene.regions) if (isScreen(region)) showCloud(region);
}

/* -------------------------------------------- */
/*  Хуки                                         */
/* -------------------------------------------- */

function onCreate(region) {
  if (isScreen(region)) showCloud(region);
}

function onUpdate(region, changes) {
  const flag = foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || foundry.utils.hasProperty(changes, `flags.-=${MODULE_ID}`);
  if (("shapes" in changes) || flag) showCloud(region);
}

function onDelete(region) {
  if (isScreen(region)) engine.endCloud(region.id);
}

/** Подключить завесы. on(hook, fn) — регистратор хуков модуля эффектов. */
export function registerSmokeHooks(on, { ready = false } = {}) {
  on("createRegion", onCreate);
  on("updateRegion", onUpdate);
  on("deleteRegion", onDelete);
  on("canvasReady", showAll);
  if (ready) showAll();
}
