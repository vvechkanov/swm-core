/**
 * swm-core — точка входа.
 * Модуль работает только в мирах системы SWADE: модули на сервере общие с другими мирами.
 */
import { MODULE_ID, VIEW } from "./const.js";
import { SectorLayer } from "./sector/layer.js";
import { isSectorScene } from "./sector/data.js";
import * as gm from "./sector/gm.js";
import { WorldMapLayer } from "./world/layer.js";
import { isWorldMapScene } from "./world/data.js";
import * as wgm from "./world/gm.js";
import { registerJournalHooks } from "./theme/journal.js";
import { initFx } from "./fx/index.js";
import { initFireMode } from "./swadetools.js";
import { initPoses } from "./poses.js";
import { initContact } from "./contact.js";
import { initBases } from "./bases.js";

export { MODULE_ID };

const active = () => game.system?.id === "swade";

Hooks.once("init", () => {
  if (!active()) return;
  initPoses();
  initContact();
  initBases();

  game.settings.register(MODULE_ID, "theme", {
    name: "SWM.Settings.Theme.Name",
    hint: "SWM.Settings.Theme.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: applyTheme
  });

  game.settings.register(MODULE_ID, "animate", {
    name: "SWM.Settings.Animate.Name",
    hint: "SWM.Settings.Animate.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: v => canvas.swmSector?.setAnimate(v)
  });

  game.settings.register(MODULE_ID, "nebula", {
    name: "SWM.Settings.Nebula.Name",
    hint: "SWM.Settings.Nebula.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => canvas.swmSector?.redraw()
  });

  const fxApi = initFx();

  CONFIG.Canvas.layers.swmSector = { layerClass: SectorLayer, group: "interface" };
  CONFIG.Canvas.layers.swmWorld = { layerClass: WorldMapLayer, group: "interface" };

  const module = game.modules.get(MODULE_ID);
  module.api = {
    version: module.version,
    /** Эффекты оружия: fire, presetFor, envAt, sound… (см. README). */
    fx: fxApi,
    /** Добавить разведанный маршрут между системами (id из флага world.sys). */
    addRoute: gm.addRoute,
    /** Убрать маршрут. */
    removeRoute: gm.removeRoute,
    /** Открыть систему игрокам (по умолчанию право «Наблюдатель» на журнал). */
    reveal: gm.reveal,
    /** Скрыть систему от игроков. */
    hide: gm.hide,
    /** Перерисовать карту у себя. У остальных она перерисуется сама при изменении данных. */
    redraw: () => { canvas.swmSector?.redraw(); canvas.swmWorld?.redraw(); },
    /** Карта мира: открыть место игрокам, скрыть, показать игрокам правду (id места из флага world.place). */
    world: {
      reveal: wgm.revealPlace,
      hide: wgm.hidePlace,
      setTruth: wgm.setTruth,
      /** То же, что api.playersView. */
      playersView: on => setPlayersView(on)
    },
    /** Мастеру: «вид игроков» на обеих картах — только то, что видят игроки. Без аргумента — переключить. */
    playersView: on => setPlayersView(on),
    /** Окно маршрутов (порт макроса «Маршруты ближнего пояса»). */
    openRoutes: gm.openRoutesDialog,
    /** Убрать временную карту из тайлов и рисунков. По умолчанию только проверка: migrate({dryRun:false}). */
    migrate: gm.migrate,
    /**
     * Мастеру: показать карту у себя так, как её видит игрок (по имени или id). Без аргумента — вернуть свой вид.
     * Меняет только картинку у мастера, документы не трогает.
     */
    previewAs: (user) => {
      if (!game.user.isGM) return;
      const u = user ? (game.users.get(user) ?? game.users.getName(user) ?? null) : null;
      if (user && !u) return ui.notifications.warn(`Нет пользователя «${user}».`);
      for (const layer of [canvas.swmSector, canvas.swmWorld]) if (layer) layer.viewAs = u;
      canvas.swmSector?.redraw(); canvas.swmWorld?.redraw();
    }
  };
});

Hooks.once("ready", () => {
  if (!active()) return;
  applyTheme(game.settings.get(MODULE_ID, "theme"));
  initFireMode();
});

registerJournalHooks();

function applyTheme(on) {
  document.body.classList.toggle("swm-theme", !!on);
}

/* -------------------------------------------- */
/*  Перерисовка карты при изменении данных      */
/* -------------------------------------------- */

const scheduleRedraw = foundry.utils.debounce(() => {
  if (!canvas.ready) return;
  if (isSectorScene(canvas.scene)) canvas.swmSector?.redraw();
  if (isWorldMapScene(canvas.scene)) canvas.swmWorld?.redraw();
}, 150);

const isSystemJournal = (doc, changes) => !!(doc?.flags?.world?.sys || doc?.flags?.world?.contract || doc?.flags?.world?.place
  || changes?.flags?.world?.sys !== undefined || changes?.flags?.world?.contract !== undefined
  || changes?.flags?.world?.place !== undefined);

Hooks.on("createJournalEntry", doc => { if (active() && isSystemJournal(doc)) scheduleRedraw(); });
Hooks.on("deleteJournalEntry", doc => { if (active() && isSystemJournal(doc)) scheduleRedraw(); });
Hooks.on("updateJournalEntry", (doc, changes) => {
  if (!active() || !isSystemJournal(doc, changes)) return;
  if ("name" in changes || "ownership" in changes || changes.flags?.world) scheduleRedraw();
});
Hooks.on("updateScene", (scene, changes) => {
  if (!active() || scene !== canvas.scene) return;
  if (changes.flags?.world || changes.flags?.["-=world"] !== undefined) scheduleRedraw();
});
Hooks.on("updateUser", (user, changes) => {
  if (active() && "role" in changes) scheduleRedraw();
});

// при выборе другого корабля — пересчитать табличку наведения
Hooks.on("controlToken", () => {
  const layer = canvas.swmSector;
  if (layer?.hover) { const h = layer.hover; layer._setHover(null); layer._setHover(h); }
});

Hooks.on("swmSectorContext", s => gm.openSystemDialog(s));
Hooks.on("swmWorldContext", p => wgm.openPlaceDialog(p));

/* -------------------------------------------- */
/*  Вид игроков (мастеру, обе карты)            */
/* -------------------------------------------- */

function setPlayersView(on) {
  if (!game.user.isGM) return;
  VIEW.playersView = on === undefined ? !VIEW.playersView : !!on;
  ui.notifications.info(VIEW.playersView ? "Карты: вид игроков — только то, что видят игроки" : "Карты: вид мастера");
  ui.controls?.render?.();
  if (isSectorScene(canvas.scene)) canvas.swmSector?.redraw();
  if (isWorldMapScene(canvas.scene)) canvas.swmWorld?.redraw();
}

/* -------------------------------------------- */
/*  Кнопка мастера в панели сцены               */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", controls => {
  if (!active() || !game.user.isGM) return;
  const tokens = controls.tokens ?? (Array.isArray(controls) ? controls.find(c => c.name === "token") : null);
  if (!tokens) return;
  const tool = {
    name: "swmRoutes",
    title: "Маршруты сектора",
    icon: "fa-solid fa-route",
    button: true,
    order: 50,
    visible: isSectorScene(canvas?.scene),
    onChange: () => gm.openRoutesDialog()
  };
  const world = {
    name: "swmWorldView",
    title: "Вид игроков: только то, что видят игроки",
    icon: "fa-solid fa-eye",
    toggle: true,
    active: VIEW.playersView,
    order: 51,
    visible: isWorldMapScene(canvas?.scene) || isSectorScene(canvas?.scene),
    onChange: (event, active) => { if (active !== VIEW.playersView) setPlayersView(active); }
  };
  if (Array.isArray(tokens.tools)) tokens.tools.push(tool, world);
  else { tokens.tools.swmRoutes = tool; tokens.tools.swmWorldView = world; }
});

// панель сцены пересобирается при смене сцены — кнопка видна только на карте сектора
Hooks.on("canvasReady", () => { if (active() && game.user.isGM) ui.controls?.render?.(); });
