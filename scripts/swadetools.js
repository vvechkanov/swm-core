/**
 * Окно броска оружия модуля swade-tools: выбор режима огня вместо отдельных кнопок очередей.
 * «Одиночный / Очередь ×2 / ×3…» до скорострельности оружия. Кнопка «Стрельба» бросает столько
 * кубов, сколько выбрано, списывает заряды по таблице SWADE и даёт отдачу −2 (у лазеров отдачи нет).
 * Работает, пока устройство swade-tools то же: если его классы не найдутся, ничего не меняется.
 */
import { presetFor } from "./fx/index.js";

/** Сколько зарядов уходит на очередь (SWADE). */
const SHOTS = { 2: 5, 3: 10, 4: 20, 5: 40, 6: 50 };
const L = (k, d) => game.i18n.format(`SWM.FireMode.${k}`, d ?? {});

let lastItem = null;
/** Выбор из окна: что бросить при следующей «Стрельбе». */
let pick = null;

const noRecoil = item => { try { return presetFor(item)?.k === "laser"; } catch (e) { return false; } };

export async function initFireMode() {
  if (!game.modules.get("swade-tools")?.active) return;
  let ItemRoll, ItemDialog;
  try {
    const at = f => foundry.utils.getRoute(`modules/swade-tools/scripts/class/${f}`);
    ItemRoll = (await import(at("ItemRoll.js"))).default;
    ItemDialog = (await import(at("ItemDialog.js"))).default;
  } catch (e) {
    console.warn("swm-core | swade-tools не найден, режим огня выключен", e);
    return;
  }
  if (typeof ItemRoll?.prototype?.rollBaseSkill !== "function" || typeof ItemDialog?.prototype?.showDialog !== "function") return;
  if (ItemRoll.prototype.rollBaseSkill.swm) return;

  const show = ItemDialog.prototype.showDialog;
  ItemDialog.prototype.showDialog = function (...args) {
    lastItem = this.item ?? null;
    return show.apply(this, args);
  };

  const roll = ItemRoll.prototype.rollBaseSkill;
  ItemRoll.prototype.rollBaseSkill = async function (rof = 1, ...rest) {
    const p = pick; pick = null;
    const n = p && p.item === this.item?.id && Date.now() - p.at < 10000 ? p.rof : 1;
    if (rof === 1 && n > 1 && typeof this.useShots === "function") {
      this.useShots(SHOTS[n] ?? n);
      if (!noRecoil(this.item) && typeof this.addModifier === "function") this.addModifier(-2, L("Recoil"));
      rof = n;
    }
    return roll.call(this, rof, ...rest);
  };
  ItemRoll.prototype.rollBaseSkill.swm = true;

  Hooks.on("renderDialog", (app, html) => {
    const root = html?.[0] ?? html;
    const item = lastItem;
    if (!root?.querySelector?.(".swadetools-dialog-item") || !item || app.title !== item.name) return;
    const max = Math.min(6, Number(item.system?.rof) || 1);
    if (item.type !== "weapon" || max < 2 || root.querySelector(".swm-firemode")) return;
    const recoil = !noRecoil(item);
    const opts = [`<option value="1">${L("Single")}</option>`];
    for (let d = 2; d <= max; d++) opts.push(`<option value="${d}">${L("Burst", { n: d, shots: SHOTS[d] ?? d })}${recoil ? ` · ${L("RecoilShort")}` : ""}</option>`);
    const row = document.createElement("div");
    row.className = "swadetools-damage-actions swadetools-mod-add swm-firemode";
    row.innerHTML = `<label><strong>${L("Label")}:</strong></label> <select name="swm-firemode">${opts.join("")}</select>`;
    const title = root.querySelector(".swadetools-mid-title");
    if (title) title.before(row);
    else root.querySelector(".swadetools-itemfulldata")?.append(row);
    // нажатие «Стрельбы» — запомнить выбор до того, как swade-tools начнёт бросок
    root.querySelector(".dialog-button.mainSkill")?.addEventListener("click", () => {
      const v = Number(row.querySelector("select").value) || 1;
      pick = v > 1 ? { item: item.id, rof: v, at: Date.now() } : null;
    }, { capture: true });
    app.setPosition?.({ height: "auto" });
  });
}
