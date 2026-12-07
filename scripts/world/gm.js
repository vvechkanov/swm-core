/**
 * Карта мира — управление мастера: открыть место игрокам, скрыть, показать игрокам правду.
 * Всё через документы (права и флаг журнала), слой у всех перерисуется по хукам.
 */
import { visibleToPlayers, meaning } from "./data.js";

const esc = s => foundry.utils.escapeHTML ? foundry.utils.escapeHTML(String(s)) : String(s);

export function journalByPlace(id) {
  return game.journal.find(j => j.flags?.world?.place?.id === id) ?? null;
}

const asJournal = p => (p instanceof JournalEntry ? p : p?.journal ?? journalByPlace(p));

/** Открыть место игрокам (по умолчанию «Наблюдатель»: видят значок и открытый текст журнала). */
export async function revealPlace(place, level = "OBSERVER") {
  if (!game.user.isGM) return null;
  const j = asJournal(place);
  if (!j) return ui.notifications.warn(`Нет журнала места «${place}».`);
  const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
  return j.update({ "ownership.default": typeof level === "number" ? level : L[level] ?? L.OBSERVER });
}

/** Скрыть место от игроков: снять право по умолчанию и личные права. */
export async function hidePlace(place) {
  if (!game.user.isGM) return null;
  const j = asJournal(place);
  if (!j) return ui.notifications.warn(`Нет журнала места «${place}».`);
  const NONE = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
  const data = { "ownership.default": NONE };
  for (const uid of Object.keys(j.ownership)) {
    if (uid === "default" || game.users.get(uid)?.isGM) continue;
    data[`ownership.${uid}`] = NONE;
  }
  return j.update(data);
}

/** Игроки видят правду (значок мастера) вместо того, что знает мир. */
export async function setTruth(place, on = true) {
  if (!game.user.isGM) return null;
  const j = asJournal(place);
  if (!j) return null;
  return j.setFlag("world", "place", { truth: !!on });
}

/** Правый клик мастера по месту. */
export async function openPlaceDialog(p) {
  const j = p.journal, f = j.flags.world.place;
  const shown = visibleToPlayers(j);
  const pubText = f.pub ? meaning(f.pub) || "свой значок" : "—";
  const gmText = meaning(f.gm) || "свой значок";
  const buttons = [
    shown
      ? { action: "hide", label: "Скрыть от игроков", icon: "fa-solid fa-eye-slash" }
      : { action: "reveal", label: "Открыть игрокам", icon: "fa-solid fa-eye", default: true },
    { action: "open", label: "Журнал", icon: "fa-solid fa-book-open" }
  ];
  if (f.pub && f.pub.shape + f.pub.color !== f.gm.shape + f.gm.color) {
    buttons.splice(1, 0, f.truth
      ? { action: "untruth", label: "Игрокам — как знает мир", icon: "fa-solid fa-rotate-left" }
      : { action: "truth", label: "Игрокам — правду", icon: "fa-solid fa-magnifying-glass" });
  }
  const act = await foundry.applications.api.DialogV2.wait({
    window: { title: j.name, icon: "fa-solid fa-earth-europe" },
    classes: ["swm-dialog"],
    content: `<p class="swm-kick">${shown ? "Игроки видят это место" : "Скрыто от игроков"}</p>
      <p><b>Что знает мир:</b> ${esc(pubText)}<br><b>Правда:</b> ${esc(gmText)}${f.truth ? "<br><i>Игрокам показана правда.</i>" : ""}</p>`,
    buttons: buttons.map(b => ({ ...b, callback: () => b.action })),
    rejectClose: false
  });
  if (act === "reveal") return revealPlace(j);
  if (act === "hide") return hidePlace(j);
  if (act === "truth") return setTruth(j, true);
  if (act === "untruth") return setTruth(j, false);
  if (act === "open") return j.sheet.render(true);
}
