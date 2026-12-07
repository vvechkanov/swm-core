/**
 * Слой карты мира. Рисует круги Ядра и узлов, кольца зон и места (журналы с флагом world.place)
 * на сцене с флагом world.worldMap. Заметок и рисунков на сцене нет — всё рисует модуль у каждого клиента.
 *
 * Видимость = права на журнал места (как у карты сектора). Мастер видит правду; кнопкой
 * «Вид игроков» в панели токенов переключается на то, что видят игроки (та же точка и масштаб).
 *
 * Единицы: px сцены. s — масштаб сцены, u = 1/s — пикселей сцены в экранном пикселе
 * (толщины линий и подписи держат экранный размер). Значки — в пикселях сцены из данных,
 * при сильном отдалении слегка растут, чтобы не превращаться в точки.
 */
import { readPlaces, isWorldMapScene, meaning, iconKey, ICON_MEANING } from "./data.js";
import { loadFonts, text, pill } from "../sector/layer.js";
import { toNum, glowTexture, hexA } from "../sector/textures.js";

/** Масштаб, ниже которого прячутся подписи мелких мест. */
const LABEL_SCALE = 0.3;

/** Значок: те же фигуры, что в icons/*.svg хранилища (поле 64×64, центр 32,32). */
function drawShape(g, shape, color, size) {
  const c = toNum(color), k = size / 64;
  const P = pts => pts.map(v => (v - 32) * k);
  const stroke = w => g.lineStyle({ width: w * k, color: c, alpha: 1, join: PIXI.LINE_JOIN.ROUND, cap: PIXI.LINE_CAP.ROUND });
  switch (shape) {
    case "ring": stroke(8); g.drawCircle(0, 0, 24 * k); break;
    case "cross": stroke(10); g.moveTo(...P([10, 10])).lineTo(...P([54, 54])).moveTo(...P([54, 10])).lineTo(...P([10, 54])); break;
    case "tri": g.beginFill(c).drawPolygon(P([32, 6, 58, 54, 6, 54])).endFill(); break;
    case "tri-o": stroke(7); g.drawPolygon(P([32, 10, 55, 52, 9, 52])); break;
    case "dia": g.beginFill(c).drawPolygon(P([32, 3, 61, 32, 32, 61, 3, 32])).endFill(); break;
    case "dia-o": stroke(7); g.drawPolygon(P([32, 7, 57, 32, 32, 57, 7, 32])); break;
    case "sq": g.beginFill(c).drawRect(-24 * k, -24 * k, 48 * k, 48 * k).endFill(); break;
    case "sq-o": stroke(8); g.drawRect(-22 * k, -22 * k, 44 * k, 44 * k); break;
    case "earth":
      g.beginFill(c).drawCircle(0, 0, 18 * k).endFill();
      stroke(4); g.drawCircle(0, 0, 28 * k);
      break;
    default: g.beginFill(c).drawCircle(0, 0, 26 * k).endFill();
  }
  return g;
}

export class WorldMapLayer extends foundry.canvas.layers.CanvasLayer {
  constructor() {
    super();
    this.eventMode = "passive";
    this.interactiveChildren = true;
    this.enabled = false;
    /** Мастеру: показывать вид игроков вместо правды. Живёт до перезагрузки страницы. */
    this.playersView = false;
  }

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, { name: "swmWorld", zIndex: 150 });
  }

  /** Чьими глазами рисуем. */
  get view() {
    if (this.viewAs) return this.viewAs;
    if (game.user.isGM) return this.playersView ? "players" : "gm";
    return game.user;
  }

  /* -------------------------------------------- */
  /*  Жизненный цикл                              */
  /* -------------------------------------------- */

  async _draw(options) {
    this.enabled = game.system.id === "swade" && isWorldMapScene(canvas.scene);
    if (!this.enabled) return;
    await loadFonts();
    if (!isWorldMapScene(canvas.scene)) return;

    const cfg = canvas.scene.getFlag("world", "worldMap") ?? {};
    this.cfg = {
      px: Number(cfg.px) || 40, x0: Number(cfg.x0) || 0, y1: Number(cfg.y1) || 0,
      rings: Array.isArray(cfg.rings) ? cfg.rings : [], circles: Array.isArray(cfg.circles) ? cfg.circles : []
    };
    this.T = 0;
    this.hover = null;
    this._scale = null;

    const view = this.view;
    this.places = readPlaces(view);
    for (const p of this.places) Object.assign(p, this.toScene(p.x, p.y));
    this.byId = new Map(this.places.map(p => [p.id, p]));
    this.truthView = view === "gm" || (view !== "players" && view.isGM);

    this.geoLayer = this.addChild(new PIXI.Container());
    this.lineLayer = this.addChild(new PIXI.Container());
    this.glowLayer = this.addChild(new PIXI.Container());
    this.iconLayer = this.addChild(new PIXI.Container());
    this.labelLayer = this.addChild(new PIXI.Container());
    this.hoverLayer = this.addChild(new PIXI.Container());
    this.hitLayer = this.addChild(new PIXI.Container());
    this.hitLayer.eventMode = "passive";
    this.hudLayer = this.addChild(new PIXI.Container());
    this.hudLayer.eventMode = "none";

    this._buildGeometry();
    this._buildLines();
    this._buildPlaces();
    this._buildHud();
    this._rescale(canvas.stage.scale.x);
    canvas.app.ticker.add(this._tick, this);
  }

  async _tearDown(options) {
    canvas.app?.ticker?.remove(this._tick, this);
    this.hover = null;
    this.enabled = false;
    return super._tearDown(options);
  }

  redraw() {
    if (!canvas.ready) return;
    return this.draw();
  }

  /** Мастеру: переключить «правда ⇄ вид игроков». Точка и масштаб остаются. */
  togglePlayersView(on) {
    if (!game.user.isGM) return;
    this.playersView = on === undefined ? !this.playersView : !!on;
    ui.notifications.info(this.playersView ? "Карта мира: вид игроков" : "Карта мира: вид мастера (правда)");
    ui.controls?.render?.();
    return this.redraw();
  }

  toScene(x, y) {
    const c = this.cfg;
    return { px: (x - c.x0) * c.px, py: (c.y1 - y) * c.px };
  }

  /* -------------------------------------------- */
  /*  Построение                                  */
  /* -------------------------------------------- */

  /** Кольца вокруг Земли и круги узлов. Круг узла виден, если виден сам узел. */
  _buildGeometry() {
    const c = this.cfg, earth = this.toScene(0, 0);
    // кольцо, совпадающее с кругом Ядра, не рисуем — круг уже есть и подписан
    const core = c.circles.find(z => z.id === "earth");
    this.rings = c.rings.filter(r => !core || Number(r.r) !== Number(core.r)).map(r => {
      const label = text(String(r.label ?? "").toUpperCase(), { family: "Unbounded", weight: "500", size: 12, spacing: 2, fill: r.color ?? "#9fc3e4" });
      label.anchor.set(0.5, 1);
      label.alpha = 0.85;
      this.labelLayer.addChild(label);
      return { ...r, R: Number(r.r) * c.px, cx: earth.px, cy: earth.py, label };
    });
    this.circles = [];
    for (const z of c.circles) {
      const node = z.id === "earth" ? this.byId.get("earth") : this.byId.get(`node-${z.id}`);
      if (!node) continue;
      const p = this.toScene(Number(z.x), Number(z.y));
      const label = text(String(z.name ?? "").toUpperCase(), { family: "Unbounded", weight: "500", size: 13, spacing: 2, fill: z.color ?? "#e6f4ff" });
      label.anchor.set(0.5, 1);
      this.labelLayer.addChild(label);
      const fill = new PIXI.Graphics();
      fill.beginFill(toNum(z.color ?? "#4dd2ff"), 0.05).drawCircle(p.px, p.py, Number(z.r) * c.px).endFill();
      this.geoLayer.addChild(fill);
      this.circles.push({ ...z, px: p.px, py: p.py, R: Number(z.r) * c.px, label, faded: node.hiddenFromPlayers });
      if (node.hiddenFromPlayers) { fill.alpha = 0.5; label.alpha = 0.6; }
    }
    this.geoGfx = this.geoLayer.addChild(new PIXI.Graphics());
  }

  /** Мастеру в режиме правды: пунктир «запись о цели → где ковчег на самом деле». */
  _buildLines() {
    this.links = [];
    this.lineGfx = null;
    if (!this.truthView) return;
    for (const p of this.places) {
      if (p.kind !== "record" || !p.ark) continue;
      const a = this.byId.get(String(p.ark));
      if (a) this.links.push([p, a]);
    }
    this.lineGfx = this.lineLayer.addChild(new PIXI.Graphics());
  }

  _buildPlaces() {
    for (const p of this.places) {
      const big = p.kind === "node" || p.kind === "earth";
      const v = new PIXI.Container();
      v.position.set(p.px, p.py);
      if (big) {
        const glow = new PIXI.Sprite(glowTexture(p.icon.color));
        glow.anchor.set(0.5);
        glow.blendMode = PIXI.BLEND_MODES.ADD;
        glow.width = glow.height = p.icon.size * 3;
        glow.alpha = 0.55;
        glow.position.set(p.px, p.py);
        this.glowLayer.addChild(glow);
        p.glow = glow;
      }
      v.addChild(drawShape(new PIXI.Graphics(), p.icon.shape, p.icon.color, p.icon.size));
      const reticle = v.addChild(new PIXI.Graphics());
      reticle.visible = false;
      p.reticle = reticle;
      if (p.hiddenFromPlayers) v.alpha = 0.45;
      this.iconLayer.addChild(v);
      p.view = v;
      p.big = big;

      const lab = new PIXI.Container();
      const t = text(big ? p.name.toUpperCase() : p.name, big
        ? { family: "Unbounded", weight: "700", size: 13, spacing: 1.5, fill: p.icon.color }
        : { size: 11.5, weight: "500", fill: "#cfd6e4" });
      t.anchor.set(0.5, 0);
      lab.addChild(t);
      lab.main = t;
      if (p.hiddenFromPlayers) lab.alpha = 0.6;
      this.labelLayer.addChild(lab);
      p.label = lab;

      const h = new PIXI.Container();
      h.position.set(p.px, p.py);
      h.eventMode = "static";
      h.cursor = "pointer";
      h.on("pointerover", () => this._setHover(p));
      h.on("pointerout", () => { if (this.hover === p) this._setHover(null); });
      h.on("pointerdown", ev => this._onPointerDown(ev, p));
      this.hitLayer.addChild(h);
      p.hit = h;
    }
  }

  /** Заголовок и легенда — неподвижны на экране (пересчитываются каждый кадр). */
  _buildHud() {
    const hud = this.hudLayer;
    const title = new PIXI.Container();
    const t1 = text("КАРТА МИРА", { family: "Unbounded", weight: "500", size: 14, spacing: 2.6, fill: "#f2f9ff" });
    const mode = this.view === "players" ? "ВИД ИГРОКОВ" : this.truthView ? "ПРАВДА МАСТЕРА" : "ЧТО ЗНАЕТ МИР";
    const t2 = text(`РАССЕЯНИЕ · ${mode}`, { size: 12, spacing: 1.7, fill: this.view === "players" ? "#ffb36b" : "#7fa9cf" });
    t2.y = 22;
    title.addChild(t1, t2);
    hud.addChild(title);
    this.hudTitle = title;

    // легенда — только значки, которые есть на карте сейчас, в порядке таблицы
    const present = new Set(this.places.map(p => iconKey(p.icon)));
    const keys = Object.keys(ICON_MEANING).filter(k => present.has(k) && !k.startsWith("dia|") && !k.startsWith("earth|"));
    const leg = new PIXI.Container();
    const bg = leg.addChild(new PIXI.Graphics());
    let y = 0, w = 0;
    for (const k of keys) {
      const [shape, color] = k.split("|");
      const g = drawShape(new PIXI.Graphics(), shape, color, 14);
      g.position.set(9, y + 9);
      const t = text(ICON_MEANING[k], { size: 11.5, fill: "#9fc3e4" });
      t.anchor.set(0, 0.5);
      t.position.set(26, y + 9);
      leg.addChild(g, t);
      w = Math.max(w, 26 + t.width);
      y += 20;
    }
    bg.lineStyle({ width: 1, color: 0x6fd6ff, alpha: 0.25 }).beginFill(0x030914, 0.7)
      .drawRoundedRect(-10, -8, w + 20, y + 14, 8).endFill();
    leg.visible = keys.length > 0;
    hud.addChild(leg);
    this.hudLegend = leg;
    this.hudLegendH = y + 6;
  }

  /* -------------------------------------------- */
  /*  Масштаб и кадр                              */
  /* -------------------------------------------- */

  _rescale(s) {
    this._scale = s;
    const u = this.u = 1 / s;
    const f = this.f = Math.max(1, Math.pow(0.4 / s, 0.75));
    const showSmall = s >= LABEL_SCALE;

    const g = this.geoGfx.clear();
    for (const r of this.rings) {
      g.lineStyle({ width: Math.max(1.5, (r.width ?? 3) * 0.7) * u, color: toNum(r.color ?? "#9fc3e4"), alpha: Number(r.alpha ?? 0.4) });
      g.drawCircle(r.cx, r.cy, r.R);
      const a = 200 * Math.PI / 180;   // подпись — на дуге слева сверху
      r.label.scale.set(u);
      r.label.position.set(r.cx + Math.cos(a) * r.R, r.cy + Math.sin(a) * r.R - 6 * u);
    }
    for (const z of this.circles) {
      const success = z.kind === "success" || z.kind === "earth";
      g.lineStyle({ width: (success ? 2.4 : 1.8) * u, color: toNum(z.color ?? "#4dd2ff"), alpha: (z.faded ? 0.4 : 1) * (success ? 0.9 : 0.7) });
      g.drawCircle(z.px, z.py, z.R);
      z.label.scale.set(u);
      z.label.position.set(z.px, z.py - z.R - 8 * u);
    }

    if (this.lineGfx) {
      const l = this.lineGfx.clear();
      const dash = 8 * u, gap = 6 * u;
      l.lineStyle({ width: 1.6 * u, color: 0x8d96a8, alpha: 0.7 });
      for (const [a, b] of this.links) {
        const dx = b.px - a.px, dy = b.py - a.py, L = Math.hypot(dx, dy);
        if (L < 1) continue;
        const ux = dx / L, uy = dy / L;
        for (let t = 0; t < L; t += dash + gap) {
          const e = Math.min(L, t + dash);
          l.moveTo(a.px + ux * t, a.py + uy * t).lineTo(a.px + ux * e, a.py + uy * e);
        }
      }
    }

    for (const p of this.places) {
      p.view.scale.set(f);
      const r = p.icon.size * f / 2;
      p.hit.hitArea = new PIXI.Circle(0, 0, Math.max(r, 9 * u));
      p.label.scale.set(u);
      p.label.position.set(p.px, p.py + r + 3 * u);
      p.label.visible = p.kind === "earth" || (p.kind !== "node" && showSmall) || this.hover === p;
      if (p.glow) p.glow.width = p.glow.height = p.icon.size * 3 * f;
    }
    if (this.hover) this._placeHoverPill();
  }

  _tick() {
    if (!this.enabled || !this.hudLayer || this.hudLayer.destroyed) return;
    const s = canvas.stage.scale.x;
    if (!this._scale || Math.abs(s - this._scale) / this._scale > 0.01) this._rescale(s);
    this.T += Math.min(0.05, canvas.app.ticker.deltaMS / 1000);
    this._placeHud();
    const h = this.hover;
    if (h?.reticle) {
      const rr = h.icon.size / 2 + 10 / this.f * this.u + Math.sin(this.T * 3) * 1.5 * this.u / this.f;
      const g = h.reticle.clear();
      g.lineStyle({ width: 1.6 * this.u / this.f, color: 0x7fe3ff, alpha: 0.95 });
      for (let q = 0; q < 4; q++) {
        const b = q * Math.PI / 2 + this.T * 0.5;
        g.moveTo(Math.cos(b - 0.32) * rr, Math.sin(b - 0.32) * rr).arc(0, 0, rr, b - 0.32, b + 0.32);
      }
    }
  }

  /** HUD в экранных координатах: слева сверху заголовок, слева снизу легенда. */
  _placeHud() {
    const s = canvas.stage.scale.x, u = 1 / s;
    const scr = canvas.app.renderer.screen;
    const left = canvas.stage.pivot.x - scr.width / 2 * u;
    const top = canvas.stage.pivot.y - scr.height / 2 * u;
    const bottom = canvas.stage.pivot.y + scr.height / 2 * u;
    this.hudTitle.scale.set(u);
    this.hudTitle.position.set(left + 110 * u, top + 18 * u);
    this.hudLegend.scale.set(u);
    this.hudLegend.position.set(left + 120 * u, bottom - (this.hudLegendH + 90) * u);
  }

  /* -------------------------------------------- */
  /*  Ввод                                        */
  /* -------------------------------------------- */

  _onPointerDown(ev, p) {
    ev.stopPropagation();
    const button = ev.button ?? ev.data?.button ?? 0;
    if (button === 2) {
      if (game.user.isGM) Hooks.callAll("swmWorldContext", p);
      return;
    }
    if (button !== 0) return;
    if (p.canOpen) p.journal.sheet.render(true);
  }

  _setHover(p) {
    if (this.hover === p) return;
    const old = this.hover;
    if (old?.reticle) { old.reticle.clear(); old.reticle.visible = false; }
    this.hover = p;
    this.hoverLayer.removeChildren().forEach(c => c.destroy({ children: true }));
    this.hoverPill = null;
    if (old) old.label.visible = old.kind === "earth" || (old.kind !== "node" && (this._scale ?? 0) >= LABEL_SCALE);
    if (!p) return;
    p.reticle.visible = true;
    p.label.visible = true;
    const lines = [{ text: p.name, weight: "600", size: 12.5, fill: "#f2f9ff" }];
    const m = meaning(p.icon);
    if (m) lines.push({ text: m, size: 11, fill: hexA(p.icon.color, 1) });
    const dE = Math.hypot(p.x, p.y);
    const zone = this.circles.find(z => z.id === p.zone);
    let where = p.kind === "earth" ? "центр Ядра" : `${dE.toFixed(0)} св. л. от Земли`;
    if (zone && zone.id !== "earth" && p.kind !== "node") where += ` · ${Math.hypot(p.x - zone.x, p.y - zone.y).toFixed(1)} до узла`;
    lines.push({ text: where, size: 11, fill: "#9fc3e4" });
    if (this.truthView && game.user.isGM) {
      if (p.hiddenFromPlayers) lines.push({ text: "скрыто от игроков", size: 10.5, fill: "#ffb36b" });
      else if (p.hasPub && !p.truth && iconKey(p.icon) !== iconKey(p.journal.flags.world.place.pub)) {
        lines.push({ text: `игроки видят: ${meaning(p.journal.flags.world.place.pub) || "другое"}`, size: 10.5, fill: "#ffb36b" });
      }
    }
    const pl = pill(lines, { border: hexA(p.icon.color, 0.6), radius: 12, padX: 10, padY: 5 });
    this.hoverLayer.addChild(pl);
    this.hoverPill = pl;
    this._placeHoverPill();
  }

  _placeHoverPill() {
    const p = this.hover, pl = this.hoverPill;
    if (!p || !pl || pl.destroyed) return;
    const u = this.u ?? 1;
    pl.scale.set(u);
    const r = p.icon.size * (this.f ?? 1) / 2;
    pl.position.set(p.px + r + (pl.pillWidth / 2 + 14) * u, p.py - r - (pl.pillHeight / 2) * u);
  }
}
