'use strict';
// Hörprotokoll: kleiner, ListenBrainz-kompatibler Empfänger für Wiedergabemeldungen („Scrobbles“).
// Navidrome (und andere Apps) melden jede gehörte Wiedergabe mit dem Token des jeweiligen Nutzers.
// Gespeichert wird je Nutzer und Monat eine Datei mit einer JSON-Zeile je Wiedergabe – Grundlage für
// den späteren Rückblick („Wrapped“). Keine Abhängigkeiten, nichts verlässt das NAS.
//
// Schnittstelle (wie api.listenbrainz.org/1/):
//   GET  /1/validate-token          Authorization: Token <token>  → { valid, user_name }
//   POST /1/submit-listens          Authorization: Token <token>  → { status: "ok" }
// Verwaltung (nur auf dem NAS, per Kommandozeile): node hoerprotokoll.js add-user|list-users|remove-user|stats
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BODY = 256 * 1024;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/** Nur aus privaten Netzen (Heimnetz, Docker-Netze, Tailnet, lokal) – Navidrome meldet vom NAS aus. */
function isPrivate(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (a === '::1' || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127);
}

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.usersFile = path.join(dir, 'nutzer.json');
  }

  users() { try { return JSON.parse(fs.readFileSync(this.usersFile, 'utf8')).users || []; } catch { return []; } }

  saveUsers(users) {
    const tmp = this.usersFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ users }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.usersFile);
  }

  /** Neuer Nutzer mit frischem Token; der Token wird nur hier einmal zurückgegeben. */
  addUser(name) {
    const n = String(name || '').toLowerCase();
    if (!NAME_RE.test(n)) throw new Error('Name: Kleinbuchstaben, Ziffern, . _ - (max. 40)');
    const users = this.users();
    if (users.some((u) => u.name === n)) throw new Error(`Nutzer „${n}“ gibt es schon (remove-user, dann neu anlegen)`);
    const token = crypto.randomBytes(24).toString('base64url');
    users.push({ name: n, tokenHash: hash(token), created: new Date().toISOString() });
    this.saveUsers(users);
    return token;
  }

  removeUser(name) {
    const users = this.users();
    const left = users.filter((u) => u.name !== name);
    if (left.length === users.length) throw new Error('Unbekannter Nutzer');
    this.saveUsers(left); // gesammelte Wiedergaben bleiben erhalten
  }

  /** Nutzer zum Token (zeitkonstanter Vergleich der Prüfsummen) oder null. */
  userFor(token) {
    if (!token || token.length > 200) return null;
    const h = Buffer.from(hash(token), 'hex');
    for (const u of this.users()) {
      const x = Buffer.from(u.tokenHash, 'hex');
      if (x.length === h.length && crypto.timingSafeEqual(x, h)) return u.name;
    }
    return null;
  }

  append(user, entries) {
    const byMonth = new Map();
    for (const e of entries) {
      const month = new Date(e.at * 1000).toISOString().slice(0, 7);
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push(JSON.stringify(e));
    }
    const dir = path.join(this.dir, 'wiedergaben', user);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [month, lines] of byMonth) fs.appendFileSync(path.join(dir, `${month}.jsonl`), lines.join('\n') + '\n', { mode: 0o600 });
  }

  /** Alle Wiedergaben eines Nutzers (für Auswertungen; Monatsdateien nacheinander). */
  * listens(user) {
    const dir = path.join(this.dir, 'wiedergaben', user);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort(); } catch { return; }
    for (const f of files) {
      for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
        if (!line) continue;
        try { yield JSON.parse(line); } catch { /* beschädigte Zeile überspringen */ }
      }
    }
  }
}

const str = (v, max = 500) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const strList = (v) => (Array.isArray(v) ? v.map((x) => str(x, 64)).filter(Boolean).slice(0, 20) : null);

/** ListenBrainz-Meldung → gespeicherter Eintrag (nur bekannte Felder, Längen begrenzt). */
function toEntry(listen, { user, now, source }) {
  const m = listen?.track_metadata || {};
  const info = m.additional_info || {};
  const track = str(m.track_name); const artist = str(m.artist_name);
  if (!track || !artist) return null;
  const at = Number.isInteger(listen.listened_at) && listen.listened_at > 946684800 && listen.listened_at < now / 1000 + 86400
    ? listen.listened_at : Math.floor(now / 1000);
  const durMs = Number(info.duration_ms ?? (info.duration != null ? info.duration * 1000 : NaN));
  return {
    at, user, track, artist, album: str(m.release_name),
    durationMs: Number.isFinite(durMs) && durMs > 0 ? Math.round(durMs) : null,
    trackNumber: Number.isInteger(Number(info.tracknumber)) ? Number(info.tracknumber) : null,
    recordingMbid: str(info.recording_mbid, 64), releaseMbid: str(info.release_mbid, 64),
    artistMbids: strList(info.artist_mbids), releaseGroupMbid: str(info.release_group_mbid, 64),
    client: str(info.submission_client || info.media_player, 80) || source, clientVersion: str(info.submission_client_version, 40),
    received: new Date(now).toISOString(),
  };
}

function createServer({ store, now = () => Date.now(), log = () => {} }) {
  const json = (res, code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const tokenOf = (req) => {
    const m = /^Token\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    return m ? m[1] : null;
  };
  return http.createServer((req, res) => {
    if (!isPrivate(req.socket.remoteAddress)) return json(res, 403, { code: 403, error: 'Forbidden' });
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace(/\/+$/, '');
    if (req.method === 'GET' && p === '/1/validate-token') {
      const user = store.userFor(tokenOf(req) || url.searchParams.get('token'));
      return json(res, 200, user ? { code: 200, message: 'Token valid.', valid: true, user_name: user }
        : { code: 200, message: 'Token invalid.', valid: false });
    }
    if (req.method === 'POST' && p === '/1/submit-listens') {
      const user = store.userFor(tokenOf(req));
      if (!user) return json(res, 401, { code: 401, error: 'Invalid authorization token.' });
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { json(res, 413, { code: 413, error: 'Too large' }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(res, 400, { code: 400, error: 'Invalid JSON' }); }
        const type = body?.listen_type;
        if (!['single', 'import', 'playing_now'].includes(type) || !Array.isArray(body.payload)) return json(res, 400, { code: 400, error: 'Invalid listen' });
        if (type === 'playing_now') return json(res, 200, { status: 'ok' }); // „läuft gerade“ wird nicht gespeichert
        const entries = body.payload.slice(0, 1000).map((l) => toEntry(l, { user, now: now(), source: 'unbekannt' })).filter(Boolean);
        try { store.append(user, entries); } catch (e) { log('Hörprotokoll: speichern fehlgeschlagen: ' + e.message); return json(res, 500, { code: 500, error: 'Storage' }); }
        log(`Hörprotokoll: ${entries.length} Wiedergabe(n) von ${user}`);
        return json(res, 200, { status: 'ok' });
      });
      return undefined;
    }
    return json(res, 404, { code: 404, error: 'Not found' });
  });
}

/** Kurzübersicht je Nutzer (für die Kommandozeile): Anzahl, erste/letzte Wiedergabe, Top-Künstler. */
function summary(store) {
  return store.users().map((u) => {
    let n = 0; let first = null; let last = null; const artists = new Map();
    for (const e of store.listens(u.name)) {
      n += 1; first = first == null ? e.at : Math.min(first, e.at); last = last == null ? e.at : Math.max(last, e.at);
      artists.set(e.artist, (artists.get(e.artist) || 0) + 1);
    }
    const top = [...artists].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a, c]) => `${a} (${c})`);
    const d = (t) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '–');
    return `${u.name}: ${n} Wiedergaben, ${d(first)} … ${d(last)}${top.length ? ', meist: ' + top.join(', ') : ''}`;
  });
}

if (require.main === module) {
  const dir = process.env.HOERPROTOKOLL_DIR || path.join(process.env.HOME || '/data', 'hoerprotokoll');
  const store = new Store(dir);
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'add-user') {
      const token = store.addUser(arg);
      process.stdout.write(`Nutzer „${String(arg).toLowerCase()}“ angelegt. Token (nur jetzt sichtbar) – in Navidrome unter\n` +
        `Persönlich → „Scrobble zu ListenBrainz“ eintragen:\n\n${token}\n\n`);
    } else if (cmd === 'list-users') {
      for (const u of store.users()) console.log(`${u.name}  (angelegt ${u.created.slice(0, 10)})`);
    } else if (cmd === 'remove-user') {
      store.removeUser(arg); console.log(`Nutzer „${arg}“ entfernt (Wiedergaben bleiben gespeichert).`);
    } else if (cmd === 'stats') {
      for (const line of summary(store)) console.log(line);
    } else if (cmd === 'serve' || !cmd) {
      const port = Number(process.env.HOERPROTOKOLL_PORT) || 4180;
      const host = process.env.HOERPROTOKOLL_BIND || '0.0.0.0';
      createServer({ store, log: (m) => console.log(m) }).listen(port, host, () => console.log(`Hörprotokoll: bereit auf ${host}:${port} (${dir})`));
    } else {
      console.error('Aufruf: hoerprotokoll.js [serve] | add-user <name> | list-users | remove-user <name> | stats');
      process.exit(2);
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { Store, createServer, toEntry, summary, hash, isPrivate };
