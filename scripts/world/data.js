/**
 * Данные карты мира: места (журналы с флагом world.place) и геометрия кругов (флаг сцены world.worldMap).
 * Источник правды — world_map.json в хранилище кампании; сборщик кладёт его в документы Foundry.
 *
 * Флаг сцены world.worldMap = {
 *   px,            // пикселей сцены на св. год
 *   x0, y1,        // левый и верхний край сцены в св. годах (ось y — вверх, на север)
 *   rings:   [{ r, color, alpha, label }],                    // кольца вокруг Земли
 *   circles: [{ id, name, kind, x, y, r, color }]             // круги Ядра и узлов
 * }
 * Флаг журнала world.place = {
 *   id, kind, x, y, zone,
 *   pub: { shape, color, size } | null,   // что знает мир (значок игроков)
 *   gm:  { shape, color, size },          // правда (значок мастера)
 *   ark, arkPos, targetPos,               // для промахов: где ковчег на самом деле / куда летел
 *   truth                                  // true — игроки видят правду (значок мастера)
 * }
 */

export const isWorldMapScene = scene => !!scene?.getFlag?.("world", "worldMap");

export function worldMapScene() {
  if (isWorldMapScene(canvas?.scene)) return canvas.scene;
  return game.scenes.find(s => isWorldMapScene(s)) ?? null;
}

const LIMITED = () => CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
const OBSERVER = () => CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;

/** Видно ли место хоть одному игроку (не мастеру). */
export function visibleToPlayers(journal) {
  return game.users.some(u => !u.isGM && journal.testUserPermission(u, LIMITED()));
}

/**
 * Режим взгляда:
 *  - "gm"      — мастер видит правду: все места, значок мастера, скрытые от игроков — бледнее;
 *  - "players" — что видят игроки: места, видимые хоть одному игроку, значок игроков;
 *  - user      — конкретный игрок (сам игрок или api.previewAs).
 */
export function readPlaces(view) {
  const out = [];
  for (const j of game.journal) {
    const f = j.flags?.world?.place;
    if (!f || typeof f !== "object" || !Number.isFinite(Number(f.x)) || !Number.isFinite(Number(f.y))) continue;
    let canSee, truthView, canOpen;
    if (view === "gm") { canSee = true; truthView = true; canOpen = true; }
    else if (view === "players") { canSee = visibleToPlayers(j); truthView = false; canOpen = true; }
    else {
      canSee = view.isGM || j.testUserPermission(view, LIMITED());
      truthView = view.isGM;
      canOpen = view.isGM || j.testUserPermission(view, OBSERVER());
    }
    if (!canSee) continue;
    const icon = truthView || f.truth || !f.pub ? f.gm : f.pub;
    if (!icon) continue;
    out.push({
      id: String(f.id),
      kind: String(f.kind ?? ""),
      zone: f.zone ?? null,
      name: j.name,
      journal: j,
      x: Number(f.x), y: Number(f.y),
      icon: { shape: String(icon.shape ?? "dot"), color: String(icon.color ?? "#ffffff"), size: Number(icon.size) || 40 },
      ark: f.ark ?? null,
      arkPos: Array.isArray(f.arkPos) ? f.arkPos : null,
      truth: !!f.truth,
      hasPub: !!f.pub,
      canOpen,
      hiddenFromPlayers: view === "gm" ? !visibleToPlayers(j) : false
    });
  }
  return out;
}

/** Подписи значков для легенды и таблички наведения: «форма|цвет» → текст. */
export const ICON_MEANING = {
  "earth|#4dabf7": "Земля",
  "dia|#4dd2ff": "успешный узел",
  "dia|#ffd43b": "новый узел (строится)",
  "dia|#ff6b6b": "наша станция",
  "dia|#ced4da": "планы компании",
  "dot|#51cf66": "колония жива, на связи",
  "ring|#51cf66": "колония на связи",
  "ring|#fab005": "колония замолчала",
  "ring|#8d96a8": "только запись о запуске",
  "ring|#5c677d": "ковчег сюда не долетел",
  "dia|#69db7c": "сигнал оттуда, куда не посылали",
  "dia-o|#fab005": "неожиданный сигнал, замолчал",
  "cross|#c46a6a": "руины колонии",
  "cross|#ff6b6b": "колония мертва",
  "sq|#748ffc": "вторая волна: колония",
  "sq-o|#748ffc": "вторая волна: аванпост или заявка",
  "tri|#3bc9db": "скитальцы живы",
  "tri-o|#3a5560": "скитальцы вымерли",
  "dot|#7a2a2a": "обломки ковчега",
  "dot|#8d96a8": "свободная цель (замечена)",
  "dot|#b197fc": "девственный мир"
};

export const iconKey = ic => `${ic.shape}|${String(ic.color).toLowerCase()}`;

export function meaning(ic) {
  return ICON_MEANING[iconKey(ic)] ?? "";
}
