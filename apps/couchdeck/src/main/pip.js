'use strict';
// Bild-in-Bild: das mpv-Fenster wird über sway (swaymsg) zum schwebenden Fenster oben rechts in einer
// eigenen Spalte; die Oberfläche rückt nach links, damit nichts verdeckt wird. Geht nur unter sway
// (NAS-Abbild); unter cage gibt es immer nur ein Fenster.
const { execFile } = require('child_process');

// Fensterkennung des Couchdeck-Players (player.js: --wayland-app-id=couchdeck-player)
const APP_ID = 'couchdeck-player';
const MPV = `[app_id="${APP_ID}"]`;

/** Spalte rechts: Video 16:9 mit ~30 % der Breite, Rand 2 %. Ganze Pixel. */
function geometry(out) {
  const width = Math.max(320, Math.round(out?.width || 1920));
  const margin = Math.round(width * 0.02);
  const w = Math.round(width * 0.30);
  const h = Math.round((w * 9) / 16);
  return { x: Math.round(out?.x || 0) + width - w - margin, y: Math.round(out?.y || 0) + margin, w, h, margin, column: w + 2 * margin };
}

class Pip {
  constructor({ env = process.env, pid = process.pid, run = null, log = () => {} } = {}) {
    this.env = env; this.pid = pid; this.log = log;
    this.run = run || ((args) => new Promise((resolve, reject) => {
      execFile('swaymsg', args, { timeout: 5000, env: this.env }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    }));
    this.active = false;
    this.rect = null;
    this.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }

  get available() { return !!this.env.SWAYSOCK; }

  async output() {
    try {
      const outs = JSON.parse(await this.run(['-t', 'get_outputs', '-r']));
      const o = outs.find((x) => x.focused && x.active) || outs.find((x) => x.active);
      if (o?.rect) return o.rect;
    } catch { /* Standardgröße */ }
    return { x: 0, y: 0, width: 1920, height: 1080 };
  }

  /** mpv als kleines Fenster in die rechte Spalte, Eingaben zurück an die Oberfläche. */
  async enter() {
    if (!this.available) throw new Error('Bild-in-Bild braucht die neue Startschleife (sway)');
    const g = geometry(await this.output());
    await this.run([`${MPV} fullscreen disable, floating enable, border none, sticky enable`]);
    await this.run([`[pid=${this.pid}] fullscreen disable, focus`]).catch(() => {});
    // mpv wählt nach dem Vollbild selbst eine Fenstergröße (die Videogröße, z. B. 1920×1080) – das kommt
    // oft erst nach unserem Verkleinern an. Deshalb so lange nachstellen, bis sway das Fenster in der Spalte meldet.
    let placed = false;
    for (let i = 0; i < 8 && !placed; i++) {
      await this.run([`${MPV} resize set ${g.w} ${g.h}, move absolute position ${g.x} ${g.y}`]);
      await this.sleep(i < 2 ? 200 : 400);
      const r = await this.mpvRect();
      placed = !!r && Math.abs(r.width - g.w) <= 4 && Math.abs(r.height - g.h) <= 4 && Math.abs(r.x - g.x) <= 4 && Math.abs(r.y - g.y) <= 4;
    }
    if (!placed) this.log('Bild-in-Bild: Fenster ließ sich nicht genau einpassen');
    this.active = true;
    this.rect = g;
    return this.state();
  }

  /** Tastatur zurück an die Oberfläche: sway gibt dem kleinen Video den Fokus, sobald man dort eine Maustaste drückt. */
  async focusUi() {
    if (this.active) await this.run([`[pid=${this.pid}] focus`]).catch(() => {});
  }

  /** Lage des Player-Fensters laut sway (oder null). */
  async mpvRect() {
    try {
      const find = (n) => (n.app_id === APP_ID ? n : (n.nodes || []).concat(n.floating_nodes || []).map(find).find(Boolean));
      return find(JSON.parse(await this.run(['-t', 'get_tree', '-r'])))?.rect || null;
    } catch { return null; }
  }

  /** Zurück ins Vollbild (mpv vorne, Eingaben gehen an den Player). */
  async exit() {
    this.active = false;
    if (this.available) await this.run([`${MPV} floating disable, fullscreen enable, focus`]).catch((e) => this.log('Bild-in-Bild: ' + e.message));
    return this.state();
  }

  /** Wiedergabe zu Ende: mpv-Fenster ist weg, nur den Zustand zurücksetzen. */
  reset() { this.active = false; return this.state(); }

  state() { return { available: this.available, active: this.active, rect: this.active ? this.rect : null }; }
}

module.exports = { Pip, geometry, MPV, APP_ID };
