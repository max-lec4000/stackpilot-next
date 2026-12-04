'use strict';
// Gekoppelte Geräte der Weboberfläche (iPad, Handy, Laptop).
// Koppeln nur, solange am Fernseher „Gerät koppeln“ offen ist: QR-Code (Koppel-Link) oder 6-stelliger Code.
// Gespeichert wird je Gerät nur der SHA-256-Hash seines Schlüssels (Datei mit Rechten 600).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PAIR_MS = 5 * 60_000; // so lange gilt ein Koppelvorgang
const PAIR_TRIES = 5; // falsche Codes, danach ist der Vorgang beendet
const MAX_DEVICES = 20;
const SEEN_SAVE_MS = 10 * 60_000; // „zuletzt gesehen“ höchstens alle 10 min schreiben

class PairError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const hash = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

function cleanName(name) {
  const n = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32);
  if (!n) throw new PairError('bad-name', 'Bitte einen Namen für das Gerät eingeben.');
  return n;
}

class Devices {
  constructor({ file = null, now = () => Date.now(), random = (n) => crypto.randomBytes(n), onChange = () => {} } = {}) {
    Object.assign(this, { file, now, random, onChange });
    this.devices = [];
    this.pairing = null; // { code, token, expires, tries }
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.devices = (Array.isArray(data.devices) ? data.devices : [])
        .filter((d) => d && /^[0-9a-f]{16}$/.test(d.id) && /^[0-9a-f]{64}$/.test(d.hash))
        .map(({ id, name, hash: h, created, lastSeen }) => ({ id, name: String(name || 'Gerät').slice(0, 32), hash: h, created: Number(created) || 0, lastSeen: Number(lastSeen) || 0 }));
    } catch { this.devices = []; }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ devices: this.devices }, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** Öffentliche Liste (ohne Hashes). */
  list() {
    return this.devices.map(({ id, name, created, lastSeen }) => ({ id, name, created, lastSeen }));
  }

  // ---------- Koppeln ----------

  /** Koppeln am Fernseher öffnen: neuer Code und Koppel-Link, alter Vorgang verfällt. */
  startPairing() {
    const n = this.random(4).readUInt32BE(0) % 1_000_000;
    this.pairing = {
      code: String(n).padStart(6, '0'),
      token: this.random(16).toString('base64url'),
      expires: this.now() + PAIR_MS,
      tries: 0,
    };
    this.onChange('pairing');
    return { code: this.pairing.code, token: this.pairing.token, expires: this.pairing.expires };
  }

  cancelPairing() {
    if (!this.pairing) return;
    this.pairing = null;
    this.onChange('pairing');
  }

  pairingOpen() {
    if (this.pairing && this.now() > this.pairing.expires) this.pairing = null;
    return !!this.pairing;
  }

  /** Gültiger Koppel-Link? (Seite fragt dann nur noch nach dem Namen) */
  checkPairToken(token) {
    return this.pairingOpen() && typeof token === 'string' && safeEqual(token, this.pairing.token);
  }

  /**
   * Gerät koppeln: mit Koppel-Link (token) oder Code. Gibt { device, key } zurück; key geht nur an das Gerät.
   * Ein erfolgreicher Vorgang schließt das Koppeln (ein Gerät je Vorgang).
   */
  pair({ code, token, name } = {}) {
    if (!this.pairingOpen()) throw new PairError('closed', 'Am Fernseher ist gerade kein Koppeln offen (Menü → Weboberfläche → Gerät koppeln).');
    const okToken = typeof token === 'string' && token && safeEqual(token, this.pairing.token);
    const okCode = typeof code === 'string' && /^\d{6}$/.test(code) && safeEqual(code, this.pairing.code);
    if (!okToken && !okCode) {
      this.pairing.tries += 1;
      if (this.pairing.tries >= PAIR_TRIES) { this.pairing = null; this.onChange('pairing'); throw new PairError('closed', 'Zu viele falsche Codes – bitte am Fernseher neu koppeln.'); }
      throw new PairError('bad-code', 'Der Code stimmt nicht.');
    }
    const clean = cleanName(name);
    if (this.devices.length >= MAX_DEVICES) throw new PairError('full', `Höchstens ${MAX_DEVICES} Geräte – bitte am Fernseher eines entfernen.`);
    const key = this.random(32).toString('base64url');
    const device = { id: this.random(8).toString('hex'), name: clean, hash: hash(key), created: this.now(), lastSeen: this.now() };
    this.devices.push(device);
    this.pairing = null;
    this.save();
    this.onChange('paired', { id: device.id, name: device.name });
    return { device: { id: device.id, name: device.name }, key };
  }

  // ---------- Prüfen und Entfernen ----------

  /** Geräteschlüssel → Gerät (oder null). */
  verify(key) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(key)) return null;
    const h = hash(key);
    const d = this.devices.find((x) => safeEqual(x.hash, h));
    if (!d) return null;
    const t = this.now();
    if (t - d.lastSeen > SEEN_SAVE_MS) { d.lastSeen = t; try { this.save(); } catch { /* nur Anzeige */ } }
    return { id: d.id, name: d.name };
  }

  remove(id) {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length === before) return false;
    this.save();
    this.onChange('removed', { id });
    return true;
  }

  rename(id, name) {
    const d = this.devices.find((x) => x.id === id);
    if (!d) return false;
    d.name = cleanName(name);
    this.save();
    this.onChange('renamed', { id });
    return true;
  }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { Devices, PairError, PAIR_MS, PAIR_TRIES, MAX_DEVICES, hash };
