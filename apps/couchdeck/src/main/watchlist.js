'use strict';
// Merkliste „Später am TV“ für Filme, Serien und Folgen aus Jellyfin (YouTube nutzt „Später ansehen“ in youtube.js).
// Gespeichert werden nur IDs, Titel und wer gemerkt hat; die Zeile am Fernseher holt die Daten frisch aus Jellyfin.
const fs = require('fs');

const JF_ID = /^[0-9a-f]{32}$/;
const MAX = 200;

class Watchlist {
  constructor({ file, now = () => Date.now(), onChange = () => {} }) {
    Object.assign(this, { file, now, onChange });
    this.items = this.read();
  }

  read() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(d) ? d.filter((x) => JF_ID.test(x?.id || '')).slice(0, MAX) : [];
    } catch { return []; }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.items), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.onChange();
  }

  has(id) { return this.items.some((x) => x.id === id); }
  ids() { return this.items.map((x) => x.id); }

  add({ id, title = '', from = '' }) {
    if (!JF_ID.test(String(id || ''))) throw new Error('Unbekannter Eintrag.');
    this.items = [{ id, title: String(title).slice(0, 200), from: String(from).slice(0, 60), at: this.now() }, ...this.items.filter((x) => x.id !== id)].slice(0, MAX);
    this.save();
    return true;
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length === before) return false;
    this.save();
    return true;
  }

  toggle(entry) {
    if (this.has(entry.id)) { this.remove(entry.id); return false; }
    this.add(entry);
    return true;
  }
}

module.exports = { Watchlist, JF_ID };
