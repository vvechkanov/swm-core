/**
 * Эффекты оружия: запуск по броскам атаки SWADE.
 *
 * Кто бросает атаку (навык с оружием), тот помечает сообщение в чате: чем стреляли, кто, в кого
 * и какие кубы стрельбы попали. Каждый клиент, получив это сообщение, дожидается конца анимации
 * кубов (Dice So Nice) и проигрывает эффект у себя. Выстрелов столько, сколько брошено кубов
 * стрельбы (RoF), каждый попадает или мажет по своему кубу.
 *
 * Скрытые броски (шёпот мастеру) остальным игрокам не приходят — их эффект автор рассылает
 * через сокет модуля.
 *
 * Бросок ловится двумя путями: хук системы swadePreRollSkill и хук swadeAction модуля swade-tools
 * (его окно оружия бросает своим кодом, мимо системы).
 */
import { MODULE_ID } from "../const.js";
import { registerEnvHooks, envAt, sceneEnv } from "./env.js";
import { prepareSounds, play, setVolume } from "./audio.js";
import { engine } from "./engine.js";
import { checkJB, preloadJB } from "./jb2a.js";
import { registerSmokeHooks, createScreen } from "./smoke.js";

const FLAG = "fx";
const SOCKET = `module.${MODULE_ID}`;
const HOOKS = [];
let PENDING = null;
let ticking = false;

const enabled = () => { try { return game.settings.get(MODULE_ID, "fxEnabled"); } catch { return true; } };

/* -------------------------------------------- */
/*  Какой эффект у оружия                        */
/* -------------------------------------------- */

/**
 * Настройки эффекта для предмета. Флаг swm-core.fx на предмете важнее названия:
 * например {k:"laser", p:2, charge:.7}. Пустой объект во флаге {k:""} — без эффекта.
 */
export function presetFor(item) {
  if (!item) return null;
  const own = item.flags?.[MODULE_ID]?.[FLAG];
  const base = byName(item);
  if (own && typeof own === "object") {
    if ("k" in own && !own.k) return null;
    return own.k && own.k !== base?.k ? { ...own } : { ...(base ?? {}), ...own };
  }
  return base;
}

function byName(item) {
  const n = (item.name ?? "").toLowerCase().replace(/ё/g, "е");
  const has = re => re.test(n);
  if (has(/гранат/)) {
    const launcher = has(/гранатомет|подствол/);
    const wh = has(/дым/) ? "smoke" : has(/оглуш|свето|ослеп/) ? "flash" : has(/эми|emp|электромагн/) ? "emp"
      : has(/зажиг|напалм|термит/) ? "inc" : has(/плазм/) ? "plasma" : has(/фугас|\bhe\b/) ? "he" : "frag";
    return { k: "grenade", wh, launcher: launcher ? 1 : 0 };
  }
  if (has(/флешет|иглом|игольн/)) return { k: "needle" };
  if (has(/бластер/)) {
    if (has(/пулемет|автомат/)) return { k: "blaster", s: .9, climb: 1 };
    if (has(/винтовк|карабин/)) return { k: "blaster", s: has(/тяж/) ? 2.3 : 1.6 };
    return { k: "blaster", s: has(/тяж/) ? 1.35 : 1 };
  }
  if (has(/лазер/)) {
    if (has(/снайпер/)) return { k: "laser", p: 2, charge: .7 };
    if (has(/пулемет|автомат/)) return { k: "laser", p: .8, gap: .07 };
    if (has(/винтовк|карабин/)) return { k: "laser", p: 1.4, gap: .09 };
    return { k: "laser", p: 1 };
  }
  if (has(/плазм/)) {
    if (has(/дробов/)) return { k: "plasma", R: 9, r: .26, fan: 7 };
    if (has(/винтовк|карабин/)) return { k: "plasma", R: 40, r: .75 };
    return { k: "plasma", R: 20, r: .5 };
  }
  if (has(/гироджет|гиро-/)) return { k: "gyro" };
  if (has(/вибро/)) return { k: "melee", m: "vibro", s: has(/меч|топор|секир/) ? 1.4 : .8 };
  if (has(/дубин|шокер|электрошок|станнер|парализ|оглуш/)) return { k: "melee", m: "stun" };
  if (has(/нож|кинжал|клинок|меч|топор|мачете|кастет|кулак|бит[аы]|монтировк/)) return { k: "melee", m: "knife" };
  if (has(/винтовк|карабин|ружь|дробов/)) return { k: "gun", s: 1.4, bolt: has(/охотн|затвор/) ? 1 : 0 };
  if (has(/револьвер|пистолет|автомат|пулемет/)) return { k: "gun", s: 1 };
  if (item.type !== "weapon") return null;
  const range = String(item.system?.range ?? "").trim();
  return range && range !== "0" ? { k: "gun", s: 1 } : { k: "melee", m: "knife" };
}

/* -------------------------------------------- */
/*  Попадания по кубам                           */
/* -------------------------------------------- */

/**
 * По каждому кубу стрельбы: попал или нет. Кубов столько, сколько активных результатов в пуле.
 * @param {number} [tn]  порог; по умолчанию — из броска (4). В ближнем бою — Защита цели.
 */
export function hitsFromRoll(roll, tn = null) {
  if (!roll) return [true];
  tn = Number(tn ?? roll.targetNumber ?? roll.options?.targetNumber ?? 4);
  const terms = roll.terms ?? [];
  const PoolTerm = foundry.dice?.terms?.PoolTerm;
  const OperatorTerm = foundry.dice?.terms?.OperatorTerm;
  const idx = terms.findIndex(t => (PoolTerm && t instanceof PoolTerm) || Array.isArray(t?.rolls));
  if (idx < 0) return [Number(roll.total ?? 0) >= tn];
  const pool = terms[idx];
  let vals = (pool.results ?? []).filter(r => r.active !== false && !r.discarded).map(r => Number(r.result));
  if (!vals.length) return [Number(roll.total ?? 0) >= tn];
  // swade-tools бросает «{1d8x,1d8x,1dw6}» без kh: дикий куб заменяет худший, выстрелов — по числу кубов умения
  const wild = d => d?.constructor?.name === "WildDie";
  const trait = (pool.rolls ?? []).filter(r => !(r.dice ?? []).some(wild)).length;
  if (trait > 0 && trait < vals.length && trait < (pool.rolls ?? []).length) vals = vals.sort((a, b) => b - a).slice(0, trait);
  let mod = 0, sign = 1;
  for (const t of terms.slice(idx + 1)) {
    if ((OperatorTerm && t instanceof OperatorTerm) || typeof t?.operator === "string") { sign = t.operator === "-" ? -1 : 1; continue; }
    const v = Number(t?.total ?? t?.number);
    if (Number.isFinite(v)) mod += sign * v;
  }
  const crit = !!roll.isCritfail;
  return vals.sort((a, b) => b - a).map(v => !crit && v + mod >= tn);
}

/* -------------------------------------------- */
/*  Токены                                       */
/* -------------------------------------------- */

function tokenOf(actor) {
  if (!actor || !canvas.ready) return null;
  const ctl = canvas.tokens.controlled.find(t => t.actor === actor || t.actor?.id === actor.id);
  if (ctl) return ctl;
  if (actor.isToken) return actor.token?.object ?? null;
  return actor.getActiveTokens?.(true)?.[0] ?? null;
}

const tokenById = id => (id && canvas.ready ? canvas.tokens.get(id) : null) ?? null;

/* -------------------------------------------- */
/*  Гранаты: куда упала                          */
/* -------------------------------------------- */

/*
 * Шаблон взрыва SWADE 6 на Foundry v14 — это регион с флагом swade.preset (sbt/mbt/lbt…)
 * и swade.origin = uuid предмета. По нему и узнаём, куда упала граната и какой радиус взрыва.
 */
const recentBlasts = [];
const waiting = new Set();

function blastOf(region, userId) {
  const sw = region?.flags?.swade;
  if (!sw?.preset || !region.parent) return null;
  const sh = region.shapes?.[0];
  if (!sh) return null;
  let x = sh.x, y = sh.y, r = Number(sh.radius) || 0;
  if (sh.type !== "circle") {
    const b = region.object?.bounds;
    if (b) { x = b.x + b.width / 2; y = b.y + b.height / 2; r = Math.min(b.width, b.height) / 2; }
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { scene: region.parent.id, origin: sw.origin ?? null, user: userId ?? null, x, y, r, at: Date.now() };
}

const matches = (w, b) => (!w.scene || w.scene === b.scene)
  && ((w.origin && b.origin) ? w.origin === b.origin : (!w.user || !b.user || w.user === b.user));

function onRegion(region, options, userId) {
  const b = blastOf(region, userId);
  if (!b) return;
  recentBlasts.push(b);
  while (recentBlasts.length > 8) recentBlasts.shift();
  for (const w of [...waiting]) if (matches(w, b)) { waiting.delete(w); w.resolve(b); }
}

/**
 * Куда летит граната: шаблон этой гранаты (или этого игрока) за последние 30 с,
 * иначе ждём, пока его положат: 20 с, а если есть цель — 3 с, потом бросаем в цель.
 */
function grenadeBlast(data) {
  const w = { scene: data.scene ?? null, origin: data.item ?? null, user: data.user ?? null };
  const fresh = [...recentBlasts].reverse().find(b => matches(w, b) && Date.now() - b.at < 30000);
  if (fresh) return Promise.resolve(fresh);
  return new Promise(resolve => {
    w.resolve = resolve;
    waiting.add(w);
    setTimeout(() => { if (waiting.delete(w)) resolve(null); }, data.targets?.length ? 3000 : 20000);
  });
}

/* -------------------------------------------- */
/*  Запуск                                       */
/* -------------------------------------------- */

/**
 * Проиграть атаку у себя.
 * @param {object} o
 * @param {Item|object} [o.item]   оружие (эффект возьмётся из флага или названия)
 * @param {object} [o.cfg]         или сразу настройки эффекта
 * @param {Token|string} o.shooter токен или его id
 * @param {(Token|string)[]} [o.targets]
 * @param {boolean[]} [o.hits]     по кубу стрельбы; по умолчанию — один выстрел, попал, если есть цель
 * @param {{x:number,y:number}} [o.point]
 */
export function fire(o = {}) {
  if (!enabled() || !canvas.ready) return;
  const cfg = o.cfg ?? presetFor(o.item);
  const shooter = typeof o.shooter === "string" ? tokenById(o.shooter) : o.shooter;
  const targets = (o.targets ?? []).map(t => typeof t === "string" ? tokenById(t) : t).filter(Boolean);
  if (!cfg || !shooter) return;
  lastFire = { cfg, shooter: shooter.id, targets: targets.map(t => t.id), point: o.point ?? null, at: Date.now() };
  engine.fireAttack({ cfg, shooter, targets, hits: o.hits, point: o.point });
}

let lastFire = null;

async function playData(data, { waitDice = null } = {}) {
  if (!enabled() || !canvas.ready || data.scene !== canvas.scene?.id) return;
  if (waitDice) await waitDice;
  let point = data.point ?? null, cfg = data.cfg;
  // дымовую завесу поставит мастер — своё облако короткое, дальше дым держит завеса
  if (isSmoke(cfg) && game.users.activeGM) cfg = { ...cfg, screen: 1 };
  if (cfg?.k === "grenade" && !point) {
    const b = await grenadeBlast(data);
    if (b) { point = { x: b.x, y: b.y }; if (b.r) cfg = { ...cfg, blastR: b.r }; }
  }
  fire({ cfg, shooter: data.shooter, targets: data.targets, hits: data.hits, point });
}

const isSmoke = cfg => cfg?.k === "grenade" && cfg.wh === "smoke";

/**
 * Дымовая граната: активный мастер ставит завесу туда, где лёг шаблон, — когда граната взорвётся.
 * Не зависит от того, включены ли у мастера эффекты и какую сцену он смотрит.
 */
async function screenFrom(data, wait) {
  if (!isSmoke(data.cfg) || !game.users.activeGM?.isSelf) return;
  const scene = game.scenes.get(data.scene);
  if (!scene) return;
  if (wait) await wait;
  const b = data.point ? { x: data.point.x, y: data.point.y, r: 0 } : await grenadeBlast(data);
  if (!b) return;
  // ручная: запал ≈2,6 с; из гранатомёта — меньше секунды полёта
  setTimeout(() => createScreen(scene, { x: b.x, y: b.y, r: b.r }), data.cfg.launcher ? 800 : 2600);
}

function diceDone(message) {
  const d3 = game.dice3d;
  if (!d3 || !message.rolls?.length) return null;
  try { if (typeof d3.isEnabled === "function" && !d3.isEnabled()) return null; } catch { /* */ }
  return new Promise(resolve => {
    let id = null;
    const done = () => { if (id !== null) Hooks.off("diceSoNiceRollComplete", id); clearTimeout(timer); resolve(); };
    id = Hooks.on("diceSoNiceRollComplete", mid => { if (mid === message.id) done(); });
    const timer = setTimeout(done, 7000);
  });
}

/* -------------------------------------------- */
/*  Хуки                                         */
/* -------------------------------------------- */

function on(hook, fn) { HOOKS.push([hook, Hooks.on(hook, fn)]); }

function onPreRoll(actor, skill, roll, modifiers, options) {
  const item = options?.item ?? null;
  PENDING = item && enabled() ? { actor, item, token: tokenOf(actor), time: Date.now() } : null;
}

/** swade-tools: бросок с предмета. action — «formula», «formula2»… (навык, RoF), «damage» или id действия. */
function onSwadeAction(actor, item, action, roll, userId) {
  if (userId !== game.user.id) return;
  const a = String(action ?? ""), extra = item?.system?.actions?.additional?.[a];
  const attack = /^formula/.test(a) || extra?.type === "trait";
  PENDING = item && attack && enabled() ? { actor, item, token: tokenOf(actor), time: Date.now() } : null;
}

function onPreCreateMessage(message, data, options, userId) {
  if (userId !== game.user.id || !PENDING) return;
  const p = PENDING;
  if (Date.now() - p.time > 180000) { PENDING = null; return; }
  const roll = message.rolls?.[0];
  if (!roll) return;
  const sp = message.speaker ?? {};
  if (sp.actor && sp.actor !== p.actor.id && sp.actor !== p.actor.parent?.id && sp.token !== p.actor.token?.id) return;
  PENDING = null;
  const cfg = presetFor(p.item);
  const shooter = p.token ?? tokenOf(p.actor);
  if (!cfg || !shooter || shooter.document?.parent !== canvas.scene) return;
  const targets = [...game.user.targets].filter(t => t.document?.parent === canvas.scene);
  // в ближнем бою порог — Защита цели (SWADE оставляет в броске 4)
  const melee = cfg.k === "melee" || (p.item.system?.isMelee && !p.item.system?.isRanged);
  const parry = melee ? Number(targets[0]?.actor?.system?.stats?.parry?.value) : NaN;
  const fx = {
    v: 1,
    cfg,
    item: p.item.uuid ?? null,
    scene: canvas.scene.id,
    shooter: shooter.id,
    targets: targets.map(t => t.id),
    hits: hitsFromRoll(roll, Number.isFinite(parry) && parry > 0 ? parry : null),
    user: game.user.id
  };
  message.updateSource({ [`flags.${MODULE_ID}.${FLAG}`]: fx });
}

function onCreateMessage(message) {
  const data = message.flags?.[MODULE_ID]?.[FLAG];
  if (!data?.cfg) return;
  const wait = diceDone(message);
  playData(data, { waitDice: wait });
  screenFrom(data, wait);
  // скрытый бросок не дошёл до остальных — разослать
  const author = message.author?.id ?? message.user?.id;
  if (author === game.user.id && (message.whisper?.length || message.blind)) {
    Promise.resolve(wait).then(() => {
      try { game.socket.emit(SOCKET, { t: "fx", id: message.id, data }); } catch { /* */ }
    });
  }
}

function onSocket(msg) {
  if (msg?.t !== "fx" || !msg.data) return;
  if (game.messages.get(msg.id)) return; // сообщение пришло — эффект уже играет
  playData(msg.data);
}

function attach() {
  if (ticking || !canvas.ready) return;
  canvas.app.ticker.add(engine.tick);
  ticking = true;
}
function detach() {
  if (ticking) { try { canvas.app?.ticker?.remove(engine.tick); } catch { /* */ } }
  ticking = false;
  engine.reset();
}

/* -------------------------------------------- */
/*  Регистрация                                  */
/* -------------------------------------------- */

function registerSettings() {
  if (game.settings.settings.has(`${MODULE_ID}.fxEnabled`)) return; // повторная загрузка при отладке
  game.settings.register(MODULE_ID, "fxEnabled", {
    name: "SWM.Settings.Fx.Name",
    hint: "SWM.Settings.Fx.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: v => { if (!v) engine.reset(); }
  });
  game.settings.register(MODULE_ID, "fxVolume", {
    name: "SWM.Settings.FxVolume.Name",
    hint: "SWM.Settings.FxVolume.Hint",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 0, max: 1, step: .05 },
    default: .8,
    onChange: v => setVolume(v)
  });
  game.settings.register(MODULE_ID, "fxQuality", {
    name: "SWM.Settings.FxQuality.Name",
    hint: "SWM.Settings.FxQuality.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: { "1": "SWM.Settings.FxQuality.High", "0.75": "SWM.Settings.FxQuality.Medium", "0.5": "SWM.Settings.FxQuality.Low" },
    default: "0.75",
    onChange: v => engine.setQuality(v)
  });
  game.settings.register(MODULE_ID, "fxJB2A", {
    name: "SWM.Settings.FxJB2A.Name",
    hint: "SWM.Settings.FxJB2A.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

function start() {
  try { engine.setQuality(game.settings.get(MODULE_ID, "fxQuality")); } catch { /* */ }
  setTimeout(() => prepareSounds(), 1500);
  checkJB().then(ok => ok && setTimeout(preloadJB, 4000));
  try { game.socket.on(SOCKET, onSocket); } catch { /* */ }
  attach();
}

/** Подключить эффекты. Вызывается из main.js в init (dev: в уже открытом мире, ready = true). */
export function initFx({ ready = false } = {}) {
  registerSettings();
  registerEnvHooks(on);
  on("swadePreRollSkill", onPreRoll);
  on("swadeAction", onSwadeAction);
  on("preCreateChatMessage", onPreCreateMessage);
  on("createChatMessage", onCreateMessage);
  on("createRegion", onRegion);
  on("canvasReady", attach);
  on("canvasTearDown", detach);
  registerSmokeHooks(on, { ready });
  if (ready) start(); else Hooks.once("ready", start);

  const module = game.modules.get(MODULE_ID);
  const api = {
    fire,
    presetFor,
    hitsFromRoll,
    envAt,
    sceneEnv,
    /** Звук в точке сцены: api.fx.sound("blaster", {x, y}). */
    sound: (name, o) => play(name, o),
    /** Облако дыма в точке (у себя). */
    smoke: (x, y) => engine.smokeCloud(x, y),
    /** Дымовая завеса на сцене (только мастер): api.fx.smokeScreen({x, y, r}). */
    smokeScreen: (at, scene = canvas.scene) => createScreen(scene, at),
    /** Для отладки: шаг кадра вручную и сводка состояния. */
    debug: { tick: () => engine.tick(), state: () => engine.state(), last: () => lastFire }
  };
  if (module) { module.api ??= {}; module.api.fx = api; }
  return api;
}

/** Снять все хуки (для перезагрузки в режиме отладки). */
export function teardownFx() {
  for (const [hook, id] of HOOKS.splice(0)) Hooks.off(hook, id);
  try { game.socket.off(SOCKET, onSocket); } catch { /* */ }
  detach();
}
