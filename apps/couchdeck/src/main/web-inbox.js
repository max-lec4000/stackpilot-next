'use strict';
// „Geschickt“: Dateien, Links und Texte, die gekoppelte Geräte an Couchdeck schicken (Weboberfläche, Kurzbefehl).
// Keine Ablage: alles ist nach 30 Tagen weg. Typ wird am Inhalt erkannt (PDF, JPEG, PNG), nie an Endung oder Angabe.
// Ordner mit Rechten 700, Dateien 600, zufällige Namen; ausgeliefert wird nur über Couchdeck.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEEP_MS = 30 * 24 * 3600_000;
const MAX_FILE = 50 * 1024 * 1024;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const MAX_ITEMS = 500;
const MAX_TEXT = 4000;
const ID = /^[0-9a-f]{16}$/;
const EXT = { pdf: 'pdf', jpeg: 'jpg', png: 'png' };

class SendError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

/** Dateityp am Inhalt: 'pdf' | 'jpeg' | 'png' | 'heic' | null. */
function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf.subarray(0, 1024).indexOf('%PDF-', 0, 'latin1') !== -1) return 'pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif)$/.test(buf.toString('latin1', 8, 12))) return 'heic';
  return null;
}

/** Ein geschickter Link: YouTube-Video, Jellyfin-Eintrag oder sonstige Webseite. */
function classifyLink(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.href.length > 2000 || u.username || u.password) return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const yt = (id) => (/^[A-Za-z0-9_-]{11}$/.test(id || '') ? { type: 'youtube', id, url: u.href } : null);
  if (host === 'youtu.be') { const r = yt(u.pathname.slice(1).split('/')[0]); if (r) return r; }
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    const v = u.searchParams.get('v');
    const m = /^\/(shorts|live|embed)\/([^/?#]+)/.exec(u.pathname);
    const r = yt(u.pathname === '/watch' ? v : m?.[2]);
    if (r) return r;
  }
  const jf = /details\?(?:[^#]*&)?id=([0-9a-f]{32})\b/i.exec(u.hash || '') || /\/details\?(?:.*&)?id=([0-9a-f]{32})\b/i.exec(u.pathname + u.search);
  if (jf) return { type: 'jellyfin', id: jf[1].toLowerCase(), url: u.href };
  // Film/Serie bei TMDB oder IMDb → am Fernseher in Seerr (anfragen)
  const tmdb = host === 'themoviedb.org' && /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(movie|tv)\/(\d{1,9})(?:[-/]|$)/.exec(u.pathname);
  if (tmdb) return { type: 'tmdb', mediaType: tmdb[1], id: Number(tmdb[2]), url: u.href };
  const imdb = (host === 'imdb.com' || host.endsWith('.imdb.com')) && /^\/(?:[a-z]{2}\/)?title\/(tt\d{5,10})(?:\/|$)/.exec(u.pathname);
  if (imdb) return { type: 'imdb', id: imdb[1], url: u.href };
  return { type: 'web', url: u.href };
}

function cleanName(name, fallback) {
  const n = String(name ?? '').replace(/[\u0000-\u001f\u007f<>\\/]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return n || fallback;
}

class Inbox {
  /**
   * @param dir    Ordner für Geschicktes (wird mit 700 angelegt)
   * @param thumb  (Buffer) → { data: JPEG-Buffer, width, height } | null   (Bild prüfen + Vorschau, Electron nativeImage)
   * @param pdf    { info(file) → { pages }, render(file, page, width) → PNG-Buffer }
   */
  constructor({ dir, thumb = () => null, pdf = null, now = () => Date.now(), random = (n) => crypto.randomBytes(n), log = () => {}, onChange = () => {} }) {
    Object.assign(this, { dir, thumb, pdf, now, random, log, onChange });
    this.items = [];
    this.cache = new Map(); // Seitenbilder: id|seite|breite → PNG
    this.index = path.join(dir, 'index.json');
    this.load();
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(this.dir, 0o700); } catch { /* fremder Besitzer */ }
    try {
      const data = JSON.parse(fs.readFileSync(this.index, 'utf8'));
      this.items = (Array.isArray(data.items) ? data.items : []).filter((it) => it && ID.test(it.id) && ['pdf', 'image', 'link', 'text'].includes(it.kind));
    } catch { this.items = []; }
    this.cleanup();
  }

  save() {
    const tmp = this.index + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 1) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, this.index);
  }

  /** Abgelaufenes und Verwaistes entfernen (beim Start und regelmäßig). */
  cleanup() {
    const t = this.now();
    const before = this.items.length;
    const gone = this.items.filter((it) => t - it.at > KEEP_MS || (it.file && !fs.existsSync(path.join(this.dir, it.file))));
    for (const it of gone) this.removeFiles(it);
    this.items = this.items.filter((it) => !gone.includes(it));
    const keep = new Set(this.items.flatMap((it) => [it.file, it.thumb]).filter(Boolean));
    for (const f of fs.readdirSync(this.dir)) {
      if (/^[0-9a-f]{16}(\.t)?\.(pdf|jpg|png)$/.test(f) && !keep.has(f)) fs.rmSync(path.join(this.dir, f), { force: true });
    }
    if (this.items.length !== before) { this.save(); this.log(`Geschickt: ${before - this.items.length} abgelaufen bzw. entfernt`); this.onChange('cleanup'); }
    return before - this.items.length;
  }

  total() { return this.items.reduce((s, it) => s + (it.size || 0), 0); }

  /** Für Oberfläche und Weboberfläche (ohne Dateinamen auf der Platte). */
  publicItem(it) {
    if (!it) return null;
    const { id, kind, name, from, at, size, pages, page, url, link, text, width, height } = it;
    return { id, kind, name, from, at, expires: at + KEEP_MS, size: size || 0, pages: pages || null, page: page || 1, url: url || null, link: link || null,
      text: text ?? null, width: width || null, height: height || null, thumb: !!it.thumb };
  }

  list() { return this.items.slice().sort((a, b) => b.at - a.at).map((it) => this.publicItem(it)); }

  get(id) { return typeof id === 'string' && ID.test(id) ? this.items.find((it) => it.id === id) || null : null; }

  filePath(it, which = 'file') { return it?.[which] ? path.join(this.dir, it[which]) : null; }

  // ---------- Hinzufügen ----------

  /** Rohdaten (Upload oder Kurzbefehl): Datei, Link oder Text. */
  async add({ data, name, from }) {
    if (!Buffer.isBuffer(data) || !data.length) throw new SendError('empty', 'Es kam nichts an.');
    if (data.length > MAX_FILE) throw new SendError('too-big', 'Die Datei ist größer als 50 MB.', 413);
    const type = sniff(data);
    if (type === 'heic') throw new SendError('heic', 'HEIC-Fotos gehen nicht – am iPad als JPEG schicken (Einstellungen → Kamera → Formate → „Maximale Kompatibilität“, oder über die Weboberfläche auswählen).', 415);
    if (type) return this.addFile({ data, type, name, from });
    const s = data.length <= MAX_TEXT * 4 ? data.toString('utf8') : null;
    if (s == null || s.includes('�') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) {
      throw new SendError('type', 'Nur PDFs, Fotos (JPEG, PNG), Links oder Text.', 415);
    }
    return this.addText(s, from);
  }

  async addFile({ data, type, name, from }) {
    this.makeRoom(data.length);
    const id = this.random(8).toString('hex');
    const ext = EXT[type];
    const file = `${id}.${ext}`;
    const full = path.join(this.dir, file);
    const kind = type === 'pdf' ? 'pdf' : 'image';
    const item = { id, kind, name: cleanName(name, kind === 'pdf' ? 'Dokument.pdf' : `Foto.${ext}`), from: cleanName(from, 'Gerät').slice(0, 40), at: this.now(), size: data.length, file };
    fs.writeFileSync(full, data, { mode: 0o600 });
    try {
      if (kind === 'image') {
        const t = await this.thumb(data);
        if (!t?.data) throw new SendError('image', 'Das Bild lässt sich nicht lesen.', 415);
        Object.assign(item, { width: t.width || null, height: t.height || null });
        fs.writeFileSync(path.join(this.dir, `${id}.t.jpg`), t.data, { mode: 0o600 });
        item.thumb = `${id}.t.jpg`;
      } else if (this.pdf) {
        try { item.pages = (await this.pdf.info(full)).pages; } catch (e) { throw new SendError('pdf', e.message, 415); }
        try {
          const png = await this.pdf.render(full, 1, 300);
          fs.writeFileSync(path.join(this.dir, `${id}.t.png`), png, { mode: 0o600 });
          item.thumb = `${id}.t.png`;
        } catch { /* ohne Vorschau */ }
      }
    } catch (e) {
      this.removeFiles(item);
      throw e;
    }
    return this.push(item);
  }

  addText(raw, from) {
    const s = String(raw).replace(/\r\n?/g, '\n').trim();
    if (!s) throw new SendError('empty', 'Es kam nichts an.');
    if (s.length > MAX_TEXT) throw new SendError('too-long', `Text ist länger als ${MAX_TEXT} Zeichen.`, 413);
    const who = cleanName(from, 'Gerät').slice(0, 40);
    const link = !/\s/.test(s) ? classifyLink(s) : null;
    const id = this.random(8).toString('hex');
    if (link) {
      const label = { youtube: 'YouTube-Video', jellyfin: 'Jellyfin', tmdb: 'TMDB', imdb: 'IMDb' }[link.type] || new URL(link.url).hostname;
      return this.push({ id, kind: 'link', name: label, from: who, at: this.now(), size: 0, url: link.url,
        link: { type: link.type, id: link.id || null, ...(link.mediaType ? { mediaType: link.mediaType } : {}) } });
    }
    return this.push({ id, kind: 'text', name: s.split('\n')[0].slice(0, 60), from: who, at: this.now(), size: 0, text: s });
  }

  push(item) {
    this.items.push(item);
    while (this.items.length > MAX_ITEMS) this.drop(this.oldest());
    this.save();
    this.log(`Geschickt: ${item.kind} von ${item.from}${item.size ? ` (${Math.round(item.size / 1024)} KB)` : ''}`);
    this.onChange('added', this.publicItem(item));
    return this.publicItem(item);
  }

  /** 2 GB gesamt: älteste Dateien weichen (keine Ablage). */
  makeRoom(bytes) {
    while (this.total() + bytes > MAX_TOTAL) {
      const old = this.oldest((it) => it.size > 0);
      if (!old) break;
      this.drop(old);
    }
  }

  oldest(filter = () => true) { return this.items.filter(filter).sort((a, b) => a.at - b.at)[0] || null; }

  drop(it) {
    if (!it) return;
    this.removeFiles(it);
    this.items = this.items.filter((x) => x !== it);
  }

  removeFiles(it) {
    for (const f of [it.file, it.thumb]) if (f) fs.rmSync(path.join(this.dir, f), { force: true });
    for (const k of [...this.cache.keys()]) if (k.startsWith(it.id + '|')) this.cache.delete(k);
  }

  remove(id) {
    const it = this.get(id);
    if (!it) return false;
    this.drop(it);
    this.save();
    this.onChange('removed', { id });
    return true;
  }

  /** Zuletzt gezeigte Seite merken. */
  setPage(id, page) {
    const it = this.get(id);
    if (!it || it.kind !== 'pdf' || !Number.isInteger(page) || page < 1 || page > (it.pages || 1)) return false;
    if (it.page === page) return true;
    it.page = page;
    this.save();
    return true;
  }

  /** PDF-Seite als PNG (zwischengespeichert). */
  async pageImage(id, page, width) {
    const it = this.get(id);
    if (!it || it.kind !== 'pdf' || !this.pdf) return null;
    const p = Math.max(1, Math.min(it.pages || 1, Math.floor(page) || 1));
    const w = Math.max(200, Math.min(4000, Math.round(width / 100) * 100 || 1600));
    const key = `${id}|${p}|${w}`;
    let png = this.cache.get(key);
    if (!png) {
      png = await this.pdf.render(this.filePath(it), p, w);
      this.cache.set(key, png);
      if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value);
    }
    return png;
  }
}

module.exports = { Inbox, SendError, sniff, classifyLink, KEEP_MS, MAX_FILE, MAX_TOTAL, MAX_TEXT };
