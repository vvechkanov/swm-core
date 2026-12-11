/**
 * Ролики JB2A для взрывов, огня и дыма. Играются через Sequencer только у себя (каждый клиент
 * сам проигрывает свой эффект). Нет Sequencer или файлов JB2A — движок рисует всё сам, как на стенде.
 *
 * Файлы берутся по пути из модуля jb2a_patreon; сам модуль JB2A можно не включать.
 */
import { MODULE_ID } from "../const.js";

const ROOTS = ["modules/jb2a_patreon/Library/Generic/", "modules/JB2A_DnD5e/Library/Generic/"];

/** Ролики. Пути от Library/Generic. */
export const JB = {
  frag: "Explosion/SharpnelGrenade03_01_Regular_Orange_800x800.webm",
  he: "Explosion/Explosion_05_Regular_Orange_1200x1200.webm",
  small: "Explosion/Explosion_01_Orange_400x400.webm",
  plasma: "Explosion/Explosion_01_Purple_400x400.webm",
  inc: "Explosion/Explosion_04_Regular_Orange_400x400.webm",
  flames: ["Fire/Flame/Flames03_01_Regular_Orange_10x10ft_400x400.webm", "Fire/Flame/Flames03_02_Regular_Orange_10x10ft_400x400.webm"],
  smokePuff: "Smoke/SmokePuff01_01_Regular_Grey_400x400.webm",
  smokeLoop: [
    "Smoke/SmokePlumesLoop01_01_Regular_Grey_400x400.webm",
    "Smoke/SmokePlumesLoop01_02_Regular_Grey_400x400.webm",
    "Smoke/SmokePlumesLoop01_03_Regular_Grey_400x400.webm"
  ]
};

let root = null;
let checked = null;

/** Проверить один раз: есть ли Sequencer и файлы JB2A. */
export function checkJB() {
  if (checked) return checked;
  checked = (async () => {
    if (!game.modules.get("sequencer")?.active || typeof Sequence !== "function") return false;
    for (const r of ROOTS) {
      try {
        const res = await fetch(foundry.utils.getRoute(r + JB.small), { method: "HEAD" });
        if (res.ok) { root = r; return true; }
      } catch { /* нет файла */ }
    }
    return false;
  })();
  return checked;
}

/** Загрузить ролики заранее (≈7 МБ, дальше из кэша браузера), чтобы первый взрыв не ждал загрузки. */
export function preloadJB() {
  if (!jbOn()) return;
  const files = Object.values(JB).flat().map(f => root + f);
  try { Sequencer.Preloader.preload(files, false); } catch (err) { console.warn(`${MODULE_ID} | JB2A preload:`, err); }
}

/** Можно ли сейчас играть ролики. */
export function jbOn() {
  if (!root) return false;
  try { return game.settings.get(MODULE_ID, "fxJB2A"); } catch { return true; }
}

const pick = f => Array.isArray(f) ? f[Math.random() * f.length | 0] : f;

/**
 * Проиграть ролик у себя.
 * @param {string|string[]} file  путь от Library/Generic (или список — возьмётся случайный)
 * @param {object} o
 * @param {number} o.x,o.y     центр, в пикселях сцены
 * @param {number} o.size      ширина и высота кадра, в пикселях сцены
 * @param {number} [o.duration]  мс; дольше ролика — ролик повторяется
 * @param {boolean} [o.below]    под токенами
 * @param {string} [o.name]      имя, чтобы потом снять ролик (endVid)
 * @param {boolean} [o.persist]  играть, пока не снимут (только у себя, в сцену не сохраняется)
 */
export function vid(file, { x, y, size, duration = 0, fadeIn = 0, fadeOut = 0, below = false, opacity = 1, rotate = null, rate = 1, delay = 0, name = null, persist = false } = {}) {
  if (!root) return false;
  try {
    const seq = new Sequence({ moduleName: MODULE_ID, softFail: true });
    const e = seq.effect()
      .file(root + pick(file))
      .atLocation({ x, y })
      .size(Math.max(8, size))
      .belowTokens(!!below)
      .opacity(opacity)
      .locally(true);
    if (duration) e.duration(duration);
    if (fadeIn) e.fadeIn(fadeIn);
    if (fadeOut) e.fadeOut(fadeOut);
    if (rotate === null) e.randomRotation(); else if (rotate) e.rotate(rotate);
    if (rate !== 1) e.playbackRate(rate);
    if (delay) e.delay(delay);
    if (name) e.name(name);
    if (persist) e.persist();
    seq.play();
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | JB2A:`, err);
    return false;
  }
}

/** Снять ролики с этим именем (с затуханием, если оно задано). */
export function endVid(name) {
  try { Sequencer.EffectManager.endEffects({ name }); } catch { /* нет Sequencer */ }
}
