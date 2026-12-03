'use strict';
// Musik-Jam: gemeinsame Warteschlange für Gäste (reine Logik, ohne Netz und ohne Wiedergabe).
// Regeln (Entscheidung Max, 26.11.2026): strikt nach Eingang; jeder darf verschieben, löschen,
// überspringen und die Lautstärke bis zur Grenze des Gastgebers ändern. Der Gastgeber sperrt
// Gäste und beendet bzw. startet den Jam neu (neuer Link).
const { EventEmitter } = require('events');
const crypto = require('crypto');

const HOST = 'host';
const LIMITS = {
  nameMax: 24,
  perGuestQueued: 20, // eigene, noch nicht gespielte Songs je Gast
  queueMax: 300,
  actionsPerMinute: 30,
  undoMs: 10_000,
  historyMax: 30,
  idleEndMs: 3 * 3600_000, // ohne Musik und ohne Aktivität endet der Jam
};

class JamError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const randomId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');

/** Anzeigename: Steuerzeichen raus, Leerraum zusammenfassen, Länge begrenzen. */
function cleanName(name) {
  const s = String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ').trim();
  return [...s].slice(0, LIMITS.nameMax).join('');
}

/** Titelangaben aus der Musikquelle auf die bekannten Felder beschränken. */
function cleanTrack(t) {
  if (!t || typeof t.id !== 'string' || !t.id) throw new JamError('bad-track', 'Unbekannter Titel');
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
  return {
    id: t.id,
    title: str(t.title) || 'Unbekannter Titel',
    artist: str(t.artist),
    album: str(t.album),
    duration: Number.isFinite(t.duration) ? Math.max(0, Math.round(t.duration)) : 0,
    cover: typeof t.cover === 'string' ? t.cover : null,
    coverTag: typeof t.coverTag === 'string' ? t.coverTag : null,
  };
}

class Jam extends EventEmitter {
  constructor({ now = () => Date.now(), limits = {} } = {}) {
    super();
    this.now = now;
    this.limits = { ...LIMITS, ...limits };
    this.reset();
  }

  reset() {
    this.active = false;
    this.id = null;
    this.token = null;
    this.guests = new Map(); // id → { id, name, joinedAt, actions: [] }
    this.blocked = new Set();
    this.queue = []; // { id, track, by, at }
    this.current = null; // { id, track, by, at, startedAt }
    this.mode = 'idle'; // idle | playing | stopped | interrupted
    this.version = 0;
    this.history = [];
    this.undo = new Map(); // undoId → { entry, index, by, until }
    this.volumeLimit = 70;
    this.lastActivity = this.now();
  }

  // ---------- Lebenszyklus ----------

  start({ volumeLimit, playingTracks = [] } = {}) {
    const entries = playingTracks.map(track => this.entry({ id: HOST, name: 'Gastgeber' }, track));
    this.reset();
    this.active = true;
    this.id = randomId(6);
    this.token = randomId(16); // 128 Bit, steht im Link bzw. QR-Code
    if (Number.isFinite(volumeLimit)) this.volumeLimit = clampPercent(volumeLimit);
    if (entries.length) {
      this.current = { ...entries.shift(), startedAt: this.now() };
      this.queue = entries;
      this.mode = 'playing';
    }
    this.log(HOST, 'start');
    this.changed();
    return this.token;
  }

  /**
   * Neuer Link: alle Gäste sind draußen (müssen neu scannen), Warteschlange und laufender
   * Song bleiben – angezeigt mit dem Namen, den der Gast beim Anhängen hatte.
   */
  rotate() {
    this.requireActive();
    this.id = randomId(6);
    this.token = randomId(16);
    this.guests.clear();
    this.blocked.clear();
    this.undo.clear();
    this.log(HOST, 'rotate');
    this.emit('rotated');
    this.changed();
    return this.token;
  }

  stop(reason = 'host') {
    if (!this.active) return;
    this.active = false;
    this.emit('ended', reason);
    this.changed();
  }

  /** Ohne Musik und ohne Aktivität seit idleEndMs: Jam beenden. */
  expireIfIdle() {
    if (!this.active || this.mode === 'playing') return false;
    if (this.now() - this.lastActivity < this.limits.idleEndMs) return false;
    this.stop('idle');
    return true;
  }

  checkToken(token) {
    if (!this.active || typeof token !== 'string' || token.length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.token));
  }

  // ---------- Gäste ----------

  join(name, guestId = null) {
    this.requireActive();
    if (guestId && this.blocked.has(guestId)) throw new JamError('blocked', 'Du wurdest vom Gastgeber gesperrt.');
    const clean = cleanName(name);
    if (!clean) throw new JamError('bad-name', 'Bitte gib einen Namen ein.');
    let g = guestId ? this.guests.get(guestId) : null;
    if (g) { g.name = clean; this.changed(); return g; }
    if (this.guests.size >= 200) throw new JamError('full', 'Zu viele Gäste in diesem Jam.');
    g = { id: randomId(16), name: clean, joinedAt: this.now(), actions: [] };
    this.guests.set(g.id, g);
    this.log(g.id, 'join');
    this.changed();
    return g;
  }

  guest(id) {
    if (id === HOST) return { id: HOST, name: 'Gastgeber' };
    return this.guests.get(id) || null;
  }

  nameOf(id) { return this.guest(id)?.name || 'Jemand'; }

  block(guestId, by = HOST) {
    if (by !== HOST) throw new JamError('forbidden', 'Nur der Gastgeber kann Gäste sperren.');
    const g = this.guests.get(guestId);
    if (!g) throw new JamError('unknown-guest', 'Gast nicht gefunden.');
    this.blocked.add(guestId);
    this.log(HOST, 'block', { name: g.name });
    this.changed();
    this.emit('blocked', guestId);
  }

  unblock(guestId, by = HOST) {
    if (by !== HOST) throw new JamError('forbidden', 'Nur der Gastgeber kann Sperren aufheben.');
    if (this.blocked.delete(guestId)) this.changed();
  }

  // ---------- Aktionen (Gäste und Gastgeber) ----------

  /** Gemeinsame Prüfung jeder Aktion: Jam aktiv, Gast bekannt und nicht gesperrt, Tempo. */
  actor(guestId) {
    this.requireActive();
    if (guestId === HOST) return this.guest(HOST);
    const g = this.guests.get(guestId);
    if (!g) throw new JamError('unknown-guest', 'Bitte zuerst einen Namen eingeben.');
    if (this.blocked.has(guestId)) throw new JamError('blocked', 'Du wurdest vom Gastgeber gesperrt.');
    const t = this.now();
    g.actions = g.actions.filter((x) => t - x < 60_000);
    if (g.actions.length >= this.limits.actionsPerMinute) throw new JamError('slow-down', 'Kurz durchatmen – zu viele Aktionen in einer Minute.');
    g.actions.push(t);
    this.lastActivity = t;
    return g;
  }

  entry(actor, track) {
    return { id: randomId(6), track: cleanTrack(track), by: actor.id, byName: actor.name, at: this.now() };
  }

  add(guestId, track, { playNow = false } = {}) {
    const g = this.actor(guestId);
    if (this.queue.length >= this.limits.queueMax) throw new JamError('queue-full', 'Die Warteschlange ist voll.');
    if (g.id !== HOST && this.queue.filter((e) => e.by === g.id).length >= this.limits.perGuestQueued) {
      throw new JamError('too-many', `Du hast schon ${this.limits.perGuestQueued} Songs in der Warteschlange.`);
    }
    const entry = this.entry(g, track);
    if (playNow && g.id === HOST) this.queue.unshift(entry);
    else this.queue.push(entry);
    this.log(g.id, 'add', { title: entry.track.title });
    // Nichts läuft gerade → sofort spielen (nicht, wenn der Gastgeber angehalten hat oder etwas anderes läuft)
    if ((playNow && g.id === HOST) || (!this.current && this.mode === 'idle')) this.advance();
    else this.changed();
    return entry;
  }

  /** Eintrag an Position `to` (0 = als Nächstes) verschieben. `version` = Stand, den der Gast sah. */
  move(guestId, entryId, to, version) {
    const g = this.actor(guestId);
    if (version != null && version !== this.version) throw new JamError('stale', 'Die Warteschlange hat sich gerade geändert.');
    const from = this.queue.findIndex((e) => e.id === entryId);
    if (from < 0) throw new JamError('gone', 'Dieser Song ist nicht mehr in der Warteschlange.');
    const target = Math.max(0, Math.min(this.queue.length - 1, Math.trunc(Number(to) || 0)));
    if (target === from) return;
    const [entry] = this.queue.splice(from, 1);
    this.queue.splice(target, 0, entry);
    this.log(g.id, target === 0 ? 'next' : target < from ? 'up' : 'down', { title: entry.track.title });
    this.changed();
  }

  /** Song aus der Warteschlange löschen. Liefert eine Rückgängig-Kennung (10 s, nur für den Löschenden). */
  remove(guestId, entryId) {
    const g = this.actor(guestId);
    const index = this.queue.findIndex((e) => e.id === entryId);
    if (index < 0) throw new JamError('gone', 'Dieser Song ist nicht mehr in der Warteschlange.');
    const [entry] = this.queue.splice(index, 1);
    const undoId = randomId(6);
    this.pruneUndo();
    this.undo.set(undoId, { entry, index, by: g.id, until: this.now() + this.limits.undoMs });
    this.log(g.id, entry.by === g.id ? 'withdraw' : 'remove', { title: entry.track.title });
    this.changed();
    return undoId;
  }

  undoRemove(guestId, undoId) {
    const g = this.actor(guestId);
    this.pruneUndo();
    const u = this.undo.get(undoId);
    if (!u || u.by !== g.id) throw new JamError('gone', 'Rückgängig ist nicht mehr möglich.');
    this.undo.delete(undoId);
    this.queue.splice(Math.min(u.index, this.queue.length), 0, u.entry);
    this.log(g.id, 'undo', { title: u.entry.track.title });
    this.changed();
  }

  /** Den laufenden Song überspringen. `entryId` verhindert, dass zwei gleichzeitige Tipper zwei Songs überspringen. */
  skip(guestId, entryId) {
    const g = this.actor(guestId);
    if (!this.current) throw new JamError('nothing', 'Gerade läuft nichts.');
    if (entryId && entryId !== this.current.id) throw new JamError('stale', 'Der Song wurde schon übersprungen.');
    this.log(g.id, 'skip', { title: this.current.track.title });
    this.advance();
  }

  /** Lautstärke wünschen – liefert den erlaubten Wert (Gäste bis zur Grenze, Gastgeber frei). */
  volume(guestId, percent) {
    const g = this.actor(guestId);
    const v = clampPercent(percent);
    const allowed = g.id === HOST ? v : Math.min(v, this.volumeLimit);
    this.log(g.id, 'volume', { value: allowed });
    this.changed();
    return allowed;
  }

  setVolumeLimit(percent, by = HOST) {
    if (by !== HOST) throw new JamError('forbidden', 'Nur der Gastgeber setzt die Grenze.');
    this.volumeLimit = clampPercent(percent);
    this.changed();
  }

  // ---------- Wiedergabe ----------

  /** Nächsten Song holen (Ende des laufenden, Überspringen oder erster Song). */
  advance() {
    this.current = null;
    const next = this.queue.shift();
    if (next) {
      this.current = { ...next, startedAt: this.now() };
      this.mode = 'playing';
      this.emit('play', this.current);
    } else {
      this.mode = 'idle';
      this.emit('silence');
    }
    this.lastActivity = this.now();
    this.changed();
  }

  /** Wiedergabe wurde außerhalb des Jams gestoppt (z. B. Stopp am Fernseher). */
  stopped() {
    if (this.mode !== 'playing') return;
    this.mode = 'stopped';
    this.changed();
  }

  /** Etwas anderes (Film, YouTube) läuft – der Jam wartet. */
  interrupted() {
    if (this.mode === 'interrupted') return;
    this.mode = 'interrupted';
    this.changed();
  }

  /** Nach Anhalten/Unterbrechung weiter: laufenden Song neu starten bzw. nächsten holen. */
  resume() {
    this.requireActive();
    if (this.current) {
      this.current.startedAt = this.now();
      this.mode = 'playing';
      this.emit('play', this.current);
      this.changed();
    } else this.advance();
  }

  // ---------- Zustand ----------

  /** Ansicht für einen Gast (oder den Gastgeber): nur Anzeigedaten, keine Kennungen anderer Gäste. */
  snapshot(viewer = null) {
    const isHost = viewer === HOST;
    const entry = (e) => e && {
      ...e.track, trackId: e.track.id, id: e.id, by: this.guest(e.by)?.name || e.byName || 'Jemand', mine: e.by === viewer,
      ...(isHost ? { guestId: e.by } : {}),
    };
    return {
      active: this.active,
      version: this.version,
      mode: this.mode,
      current: entry(this.current),
      queue: this.queue.map(entry),
      history: this.history.slice(-10).map((h) => ({ ...h, who: this.nameOf(h.who) })),
      guests: [...this.guests.values()].filter((g) => !this.blocked.has(g.id)).length,
      volumeLimit: this.volumeLimit,
      ...(isHost ? {
        guestList: [...this.guests.values()].map((g) => ({ id: g.id, name: g.name, blocked: this.blocked.has(g.id) })),
      } : {}),
      you: viewer && viewer !== HOST && this.guests.get(viewer)
        ? { name: this.guests.get(viewer).name, blocked: this.blocked.has(viewer) } : null,
    };
  }

  // ---------- Sichern und Wiederherstellen ----------
  // Damit der Jam einen Neustart von Couchdeck übersteht (Fernseher aus → ohne Bild weiter,
  // Fernseher an → wieder mit Oberfläche). Link, Gäste und Sperren bleiben gültig.

  toJSON() {
    if (!this.active) return null;
    return {
      version: 1, id: this.id, token: this.token, mode: this.mode, volumeLimit: this.volumeLimit,
      lastActivity: this.lastActivity, history: this.history, queue: this.queue, current: this.current,
      guests: [...this.guests.values()].map(({ id, name, joinedAt }) => ({ id, name, joinedAt })),
      blocked: [...this.blocked],
    };
  }

  /** Gesicherten Jam übernehmen; false, wenn die Daten nicht passen oder zu alt sind. */
  load(d) {
    const ok = d && d.version === 1 && typeof d.id === 'string' && typeof d.token === 'string' && d.token.length >= 20
      && Array.isArray(d.queue) && Array.isArray(d.guests) && Number.isFinite(d.lastActivity)
      && this.now() - d.lastActivity < this.limits.idleEndMs;
    if (!ok) return false;
    this.reset();
    const entry = (e) => (e && typeof e.id === 'string' && e.track ? { id: e.id, track: cleanTrack(e.track), by: String(e.by || ''), byName: cleanName(e.byName), at: Number(e.at) || 0 } : null);
    try {
      this.queue = d.queue.map(entry).filter(Boolean).slice(0, this.limits.queueMax);
      this.current = d.current ? { ...entry(d.current), startedAt: this.now() } : null;
    } catch { this.reset(); return false; }
    for (const g of d.guests.slice(0, 200)) {
      if (typeof g?.id === 'string' && cleanName(g.name)) this.guests.set(g.id, { id: g.id, name: cleanName(g.name), joinedAt: Number(g.joinedAt) || 0, actions: [] });
    }
    for (const b of Array.isArray(d.blocked) ? d.blocked : []) if (typeof b === 'string') this.blocked.add(b);
    Object.assign(this, {
      active: true, id: d.id, token: d.token, volumeLimit: clampPercent(d.volumeLimit ?? 70),
      mode: this.current ? (['playing', 'stopped', 'interrupted'].includes(d.mode) ? d.mode : 'stopped') : 'idle',
      history: Array.isArray(d.history) ? d.history.slice(-this.limits.historyMax) : [],
      lastActivity: d.lastActivity,
    });
    this.changed();
    return true;
  }

  // ---------- intern ----------

  requireActive() {
    if (!this.active) throw new JamError('ended', 'Der Jam ist vorbei.');
  }

  pruneUndo() {
    const t = this.now();
    for (const [k, u] of this.undo) if (u.until < t) this.undo.delete(k);
  }

  log(who, kind, extra = {}) {
    this.history.push({ at: this.now(), who, kind, ...extra });
    if (this.history.length > this.limits.historyMax) this.history.splice(0, this.history.length - this.limits.historyMax);
  }

  changed() {
    this.version++;
    this.emit('changed', this.version);
  }
}

function clampPercent(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

module.exports = { Jam, JamError, HOST, LIMITS, cleanName };
