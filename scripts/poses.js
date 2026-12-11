/**
 * Позы токена: картинки одного героя (боевая, расслабленная, сидит…) и переключатель на панели токена.
 *
 * Список поз — флаг swm-core.poses у актёра (или у самого токена, он важнее):
 *   [{ "name": "Боевая", "img": "swm/tokens/strelok-combat.webp" }, …]
 * На панели токена появляется кнопка с фигуркой: открывает ряд картинок, щелчок — сменить позу.
 * Переключать может владелец токена; меняется только картинка этого токена.
 */
import { MODULE_ID } from "./const.js";

const PALETTE = "swm-poses";

/** Позы токена (или его актёра). */
export function posesOf(token) {
  const doc = token?.document ?? token;
  const list = doc?.flags?.[MODULE_ID]?.poses ?? doc?.actor?.flags?.[MODULE_ID]?.poses;
  return Array.isArray(list) ? list.filter(p => p && typeof p.img === "string" && p.img) : [];
}

/** Поставить токену позу (картинку). */
export async function setPose(token, img) {
  const doc = token?.document ?? token;
  if (!doc?.isOwner || !img || doc.texture?.src === img) return;
  await doc.update({ "texture.src": img });
}

function onRenderHUD(hud, html) {
  const token = hud.object, poses = posesOf(token);
  const root = html instanceof HTMLElement ? html : html?.[0] ?? hud.element;
  if (!root || poses.length < 2 || !token?.document?.isOwner) return;
  if (root.querySelector(`[data-palette="${PALETTE}"]`)) return;
  const col = root.querySelector(".col.right") ?? root.querySelector(".col.left");
  if (!col) return;
  const label = game.i18n.localize("SWM.Poses.Label"), cur = token.document.texture.src;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "control-icon";
  btn.dataset.action = "togglePalette";
  btn.dataset.palette = PALETTE;
  btn.dataset.tooltip = "";
  btn.setAttribute("aria-label", label);
  btn.innerHTML = `<i class="fa-solid fa-person" inert></i>`;

  const pal = document.createElement("div");
  pal.className = `palette ${PALETTE}`;
  pal.dataset.palette = PALETTE;
  for (const p of poses) {
    const img = document.createElement("img");
    img.className = "swm-pose" + (p.img === cur ? " active" : "");
    img.src = p.img;
    img.dataset.tooltipText = p.name ?? "";
    img.setAttribute("aria-label", p.name ?? "");
    img.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      setPose(token, p.img);
    });
    pal.append(img);
  }
  col.append(btn, pal);
}

let hookId = null;

/** Подключить переключатель. Возвращает функцию отключения (для отладки). */
export function initPoses() {
  if (hookId === null) hookId = Hooks.on("renderTokenHUD", onRenderHUD);
  const module = game.modules.get(MODULE_ID);
  if (module) { module.api ??= {}; module.api.poses = { posesOf, setPose }; }
  return () => { if (hookId !== null) Hooks.off("renderTokenHUD", hookId); hookId = null; };
}
