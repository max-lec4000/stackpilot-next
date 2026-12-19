'use strict';
// Couchdeck-Weboberfläche für Mobilgeräte – siehe docs/weboberflaeche.md.
// Eigener Port (Standard 8766), nur Heimnetz und Tailnet (gleicher Netzfilter wie der Jam).
//   /                  Oberfläche (Koppeln bzw. Fernbedienung)
//   /k/<koppel-link>   Oberfläche mit Koppel-Link aus dem QR-Code am Fernseher
//   /api/me|pair|unpair            Koppeln
//   /api/state|events|input|text|cmd   gekoppelte Geräte (Cookie cdweb) alles; ohne Koppeln je nach Einstellung web.open
//   /cover?ref=…&s=…   Cover (Laufendes, Warteschlange, Stöbern) über Couchdeck, nur bekannte Verweise
//   /api/send          Datei/Link/Text schicken (Rohdaten; auch vom Kurzbefehl im Teilen-Menü)
//   /api/sent, /sent/<id>/thumb   Liste „Geschickt“, Vorschaubild
// Die Oberfläche bekommt nie Zugangsdaten; Befehle gehen nur über die Freigabeliste COMMANDS.
const http = require('http');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { isAllowedAddress, guestAddresses, readJson } = require('./jam-server');
const { PairError } = require('./web-devices');
const { SendError, MAX_FILE } = require('./web-inbox');

const STATIC_DIR = path.join(__dirname, '..', 'web');
const STATIC = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'style.css': 'text/css; charset=utf-8',
  'icon.svg': 'image/svg+xml',
  // Materialverzierungen der Farbwelten (tools/web-deko.py)
  'deko-holz.svg': 'image/svg+xml',
  'deko-ziegel.svg': 'image/svg+xml',
  'deko-moos.svg': 'image/svg+xml',
  'deko-messing.svg': 'image/svg+xml',
};
/** Farbwelten der Oberfläche (Einstellung web.theme, gilt für alle Geräte). */
const THEMES = ['holz', 'ziegel', 'moos', 'messing', 'grau'];
const COOKIE = 'cdweb';
const REF = /^(nd|jf):[A-Za-z0-9_-]{1,80}$/;

/** Tasten wie am Controller (gehen in dieselbe Eingabe wie das Gamepad). */
/** Zeiger-Nachricht prüfen: genau eine von move/wheel (zwei ganze Zahlen) oder click. */
function isPointer(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  const keys = Object.keys(p);
  if (keys.length !== 1) return false;
  const pair = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && Math.abs(x) <= 2000);
  if (keys[0] === 'move' || keys[0] === 'wheel') return pair(p[keys[0]]);
  if (keys[0] === 'click') return p.click === 'left' || p.click === 'right';
  return false;
}

const INPUT = new Set(['up', 'down', 'left', 'right', 'select', 'back', 'home', 'menu', 'north', 'west', 'lb', 'rb', 'lt', 'rt',
  'playpause', 'next', 'previous', 'stop', 'volup', 'voldown', 'rewind', 'fastforward', 'view']);

const isIndex = (a) => Number.isInteger(a) && a >= 0 && a < 10_000;
const isTarget = (t) => t == null || t === 'music' || t === 'video';
/** Name (Genre, Stimmung): 1–80 Zeichen ohne Steuerzeichen. */
const isName = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 80 && !/[\u0000-\u001f\u007f]/.test(v);
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isToken = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const only = (a, keys) => !!a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).every((k) => keys.includes(k));
/** Film-Zweitbildschirm: genau eine Angabe. */
const isFilmAct = (a) => only(a, ['audio', 'sub', 'quality', 'skip', 'next', 'sleep']) && Object.keys(a).length === 1
  && (a.audio == null || isInt(a.audio, 0, 999)) && (a.sub == null || isInt(a.sub, -1, 999))
  && (a.quality == null || isInt(a.quality, 1, 9999))
  && [a.skip, a.next, a.sleep].every((x) => x == null || x === true);
/** Wecker: Form prüft hier, Inhalt prüft alarms.js. */
const isAlarm = (a) => only(a, ['id', 'on', 'time', 'days', 'source', 'volume', 'ramp']) && JSON.stringify(a).length < 600
  && only(a.source, ['kind', 'id', 'name']);
const JAM_ACTS = ['skip', 'remove', 'move', 'play-now', 'resume', 'block', 'unblock', 'limit'];
const isJamAct = (a) => only(a, ['type', 'entryId', 'to', 'guestId', 'value']) && JAM_ACTS.includes(a.type)
  && (a.entryId == null || isToken(a.entryId)) && (a.guestId == null || isToken(a.guestId))
  && (a.to == null || isInt(a.to, 0, 1000)) && (a.value == null || isInt(a.value, 0, 100));
const isId = (a) => typeof a === 'string' && /^[0-9a-f]{16}$/.test(a);
const SEND_PER_MIN = 20;

/** Rechte ohne Koppeln (Einstellung web.open); gekoppelte Geräte haben immer „all“. */
const OPEN_MODES = {
  all: ['remote', 'player', 'send', 'manage', 'status', 'browse', 'music'],
  'music-send': ['player', 'send', 'status', 'music'],
  send: ['send', 'status'],
};
// Recht je Befehl (Liste = eines davon genügt); sonst 'player'. Stöbern: „music“ darf nur Musik (prüft web-browse.js).
const COMMAND_RIGHT = { status: 'status', theme: 'status', 'sent-show': 'send', 'sent-remove': 'manage',
  'browse-home': ['browse', 'music'], 'browse-search': ['browse', 'music'], 'browse-detail': ['browse', 'music'], 'browse-act': ['browse', 'music'],
  'music-home': ['browse', 'music'], 'music-list': ['browse', 'music'], 'music-pin': ['browse', 'music'], 'display-mixes': ['browse', 'music'] };
const MUSIC_KINDS = ['playlists', 'albums', 'artists', 'tracks', 'genres'];
const hasRight = (who, name) => [].concat(COMMAND_RIGHT[name] || 'player').some((r) => who.rights.has(r));

// Stöbern (W2): Verweise auf Einträge je Art und erlaubte Aktionen
const MUSIC_REF = /^[A-Za-z0-9_-]{1,80}$/;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BROWSE_REF = {
  jf: (a) => /^[0-9a-f]{32}$/.test(a.id ?? '') && (a.kind == null || ['movie', 'series', 'episode', 'boxset', 'season'].includes(a.kind)),
  music: (a) => MUSIC_REF.test(a.id ?? '') && ['album', 'artist', 'track', 'playlist'].includes(a.kind) && (a.albumId == null || MUSIC_REF.test(a.albumId)),
  mix: (a) => ['mood', 'genre', 'starred', 'all', 'radio'].includes(a.kind) && isName(a.id),
  yt: (a) => /^[A-Za-z0-9_-]{11}$/.test(a.id ?? ''),
  seerr: (a) => Number.isInteger(a.id) && a.id > 0 && a.id < 1e9 && ['movie', 'tv'].includes(a.kind),
  lidarr: (a) => MBID.test(a.id ?? ''),
};
const BROWSE_ACTIONS = { jf: ['play', 'restart', 'open', 'later'], music: ['play', 'next', 'queue', 'shuffle', 'radio'], mix: ['play'], yt: ['play', 'later'], seerr: ['request', 'open'], lidarr: ['want'] };
const isBrowseRef = (a) => !!a && typeof a === 'object' && typeof a.type === 'string' && Object.hasOwn(BROWSE_REF, a.type) && BROWSE_REF[a.type](a);
const isSeasons = (s) => s == null || (Array.isArray(s) && s.length <= 100 && s.every((n) => Number.isInteger(n) && n > 0 && n < 1000));

/** Name für Geräte ohne Koppeln (nur Anzeige, z. B. „iPad: Pause“). */
function guessName(ua = '') {
  if (/Shortcuts|WorkflowKit|BackgroundShortcutRunner/i.test(ua)) return 'Kurzbefehl';
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac/iPad';
  if (/Windows/.test(ua)) return 'PC';
  if (/Linux|CrOS/.test(ua)) return 'Laptop';
  return 'Gast';
}

/** Freigabeliste: Befehlsname → Prüfung des Arguments. Alles andere wird abgelehnt. */
const COMMANDS = {
  control: (a) => !!a && ['toggle', 'next', 'prev', 'stop'].includes(a.cmd) && isTarget(a.target),
  seek: (a) => !!a && isTarget(a.target) && ((Number.isFinite(a.to) && a.to >= 0 && a.to < 1e6 && a.by == null) ||
    (Number.isFinite(a.by) && Math.abs(a.by) <= 3600 && a.to == null)),
  queue: (a) => a == null,
  'queue-jump': isIndex,
  'queue-remove': isIndex,
  shuffle: (a) => typeof a === 'boolean',
  repeat: (a) => ['off', 'one', 'all', 'radio'].includes(a),
  volume: (a) => Number.isFinite(a) && a >= 0 && a <= 100,
  mute: (a) => a == null,
  info: (a) => a == null,
  status: (a) => a == null,
  theme: (a) => THEMES.includes(a),
  'sent-show': isId,
  'sent-remove': isId,
  'browse-home': (a) => a == null,
  'browse-search': (a) => !!a && typeof a.q === 'string' && a.q.length <= 100 && ['all', 'video', 'music', 'youtube', 'seerr', 'lidarr'].includes(a.scope ?? 'all') &&
    (a.kind == null || MUSIC_KINDS.slice(0, 4).includes(a.kind)),
  'browse-detail': (a) => isBrowseRef(a) && a.type !== 'lidarr',
  'browse-act': (a) => isBrowseRef(a) && BROWSE_ACTIONS[a.type].includes(a.action) && isSeasons(a.seasons) && (a.index == null || isInt(a.index, 0, 5000)),
  // W2b: Musik am Mobilgerät, Film-Zweitbildschirm, Musik-Wecker, Jam-Gastgeber
  'music-home': (a) => a == null || (only(a, ['refresh']) && typeof a.refresh === 'boolean'),
  'music-list': (a) => only(a, ['kind', 'sort', 'offset']) && MUSIC_KINDS.includes(a.kind) && (a.sort == null || ['newest', 'az', 'frequent', 'recent', 'starred'].includes(a.sort)) &&
    (a.offset == null || isInt(a.offset, 0, 200000)),
  'display-mixes': (a) => a == null,
  like: (a) => a == null || (only(a, ['on']) && typeof a.on === 'boolean'),
  'music-pin': (a) => only(a, ['id', 'on']) && MUSIC_REF.test(a.id ?? '') && typeof a.on === 'boolean',
  film: (a) => a == null,
  'film-act': isFilmAct,
  alarms: (a) => a == null,
  'alarm-save': isAlarm,
  'alarm-on': (a) => only(a, ['id', 'on']) && /^[0-9a-f]{12}$/.test(a.id ?? '') && typeof a.on === 'boolean',
  'alarm-remove': (a) => typeof a === 'string' && /^[0-9a-f]{12}$/.test(a),
  jam: (a) => a == null,
  'jam-start': (a) => a == null || (only(a, ['fromPlayer']) && typeof a.fromPlayer === 'boolean'),
  'jam-stop': (a) => a == null,
  'jam-rotate': (a) => a == null,
  'jam-act': isJamAct,
  'jam-pick': (a) => a == null || (only(a, ['q']) && typeof a.q === 'string' && a.q.length <= 80),
  'jam-album': (a) => typeof a === 'string' && MUSIC_REF.test(a),
  'jam-add': (a) => only(a, ['trackId', 'playNow']) && MUSIC_REF.test(a.trackId ?? '') && (a.playNow == null || typeof a.playNow === 'boolean'),
};

class WebServer {
  /**
   * @param devices  Devices (web-devices.js)
   * @param host     EventEmitter mit state(device), input(action, device), text({ value, submit }, device),
   *                 command(name, arg, device), pointer(p, device), cover(ref, size) → { type, data } | null, coverAllowed(ref);
   *                 meldet 'state' bei jeder Änderung
   */
  constructor({ devices, host, log = () => {}, staticDir = STATIC_DIR, interfaces = () => os.networkInterfaces(), now = () => Date.now(), openMode = () => 'all' }) {
    Object.assign(this, { devices, host, log, staticDir, interfaces, now, openMode });
    this.server = null;
    this.port = null;
    this.clients = new Set(); // { res, device }
    this.files = new Map();
    this.bad = new Map(); // IP → [Zeitpunkte] falscher Codes/Schlüssel
    this.rate = new Map(); // Gerät → [Zeitpunkte]
    this.sendRate = new Map(); // Gerät → [Zeitpunkte] (Schicken)
    this.pushTimer = null;
    this.onState = () => this.schedulePush();
  }

  async start(port) {
    if (this.server) return this.port;
    for (const [file, type] of Object.entries(STATIC)) {
      const data = fs.readFileSync(path.join(this.staticDir, file));
      this.files.set(file, { type, data, gz: zlib.gzipSync(data, { level: 9 }), etag: '"' + crypto.createHash('sha256').update(data).digest('base64url').slice(0, 22) + '"' });
    }
    this.host.on('state', this.onState);
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.log('Weboberfläche: ' + e.message);
        if (!res.headersSent) this.json(res, 500, { ok: false, error: 'Interner Fehler' });
        else res.end();
      });
    });
    server.headersTimeout = 10_000;
    server.requestTimeout = 300_000; // Hochladen bis 50 MB auch im langsamen WLAN
    const listen = (hostAddr) => new Promise((resolve, reject) => {
      const onErr = (e) => { server.off('listening', onOk); reject(e); };
      const onOk = () => { server.off('error', onErr); resolve(); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(port, hostAddr);
    });
    try { await listen('::'); } catch (e) {
      if (e.code !== 'EAFNOSUPPORT' && e.code !== 'EADDRNOTAVAIL') { this.host.off('state', this.onState); throw e; }
      await listen('0.0.0.0');
    }
    this.server = server;
    this.port = server.address().port;
    return this.port;
  }

  async stop() {
    this.host.off('state', this.onState);
    clearTimeout(this.pushTimer); this.pushTimer = null;
    this.closeAll();
    const s = this.server;
    this.server = null; this.port = null;
    if (s) await new Promise((r) => { s.close(() => r()); s.closeAllConnections?.(); });
  }

  get running() { return !!this.server; }

  /** Adressen für den QR-Code am Fernseher (Heimnetz, Tailnet), optional mit Koppel-Link. */
  urls(pairToken = null) {
    if (!this.port) return null;
    const { lan, tailnet } = guestAddresses(this.interfaces());
    const tail = pairToken ? `/k/${pairToken}` : '/';
    const make = (a) => (a ? `http://${a}:${this.port}${tail}` : null);
    return { lan: make(lan), tailnet: make(tailnet) };
  }

  /** Gerät entfernt: offene Verbindungen sofort trennen. */
  kick(deviceId) {
    for (const c of [...this.clients]) {
      if (c.device.id !== deviceId) continue;
      c.res.write('event: unpaired\ndata: {}\n\n');
      c.res.end();
      this.clients.delete(c);
    }
  }

  /** Einstellung „ohne Koppeln“ geändert: offene Seiten laden ihre Rechte neu. */
  refreshRights() {
    for (const c of this.clients) { c.res.write('event: rights\ndata: {}\n\n'); c.res.end(); }
    this.clients.clear();
  }

  closeAll() {
    for (const c of this.clients) c.res.end();
    this.clients.clear();
  }

  // ---------- Anfragen ----------

  async handle(req, res) {
    const remote = req.socket.remoteAddress;
    if (!isAllowedAddress(remote, this.interfaces())) {
      this.log(`Weboberfläche: Anfrage von außerhalb abgelehnt (${remote})`);
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      return res.end('Nur im Heimnetz oder Tailnet erreichbar.');
    }
    const url = new URL(req.url, 'http://web.invalid');
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || /^\/k\/[A-Za-z0-9_-]{8,64}$/.test(p))) return this.serveStatic(req, res, 'index.html');
    if (req.method === 'GET' && STATIC[p.slice(1)] && p !== '/index.html') return this.serveStatic(req, res, p.slice(1));
    if (p === '/favicon.ico') return this.plain(res, 404, '');

    const who = this.who(req);
    const deny = () => this.json(res, 403, { ok: false, code: 'forbidden', error: 'Ohne Koppeln nicht erlaubt – am Fernseher koppeln (Menü → Weboberfläche → Gerät koppeln).' });
    if (p === '/cover') return ['player', 'remote', 'browse', 'music'].some((r) => who.rights.has(r)) ? this.serveCover(res, url) : this.plain(res, 403, 'Nicht erlaubt.');
    if (p === '/trick' && req.method === 'GET') return who.rights.has('player') ? this.serveTrick(res, url) : this.plain(res, 403, 'Nicht erlaubt.');
    const thumb = /^\/sent\/([0-9a-f]{16})\/thumb$/.exec(p);
    if (thumb && req.method === 'GET') return who.rights.has('send') ? this.serveThumb(res, thumb[1]) : this.plain(res, 403, 'Nicht erlaubt.');
    if (p === '/api/send') return who.rights.has('send') ? this.send(req, res, url, who) : deny();
    if (!p.startsWith('/api/')) return this.plain(res, 404, 'Nicht gefunden.');
    const api = p.slice(5);

    if (req.method === 'GET' && api === 'me') {
      const t = url.searchParams.get('t');
      return this.json(res, 200, { ok: true, paired: !who.guest, name: who.name, rights: [...who.rights], open: this.openMode(),
        pairingOpen: this.devices.pairingOpen(), linkValid: t ? this.devices.checkPairToken(t) : null });
    }
    if (req.method === 'POST') {
      if (!this.sameOrigin(req)) return this.json(res, 403, { ok: false, error: 'Ungültige Herkunft.' });
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return this.json(res, 415, { ok: false, error: 'JSON erwartet.' });
      let body;
      try { body = await readJson(req); } catch (e) { return this.json(res, 400, { ok: false, error: e.message }); }
      if (api === 'pair') return this.pair(req, res, body, remote);
      // Zeiger: eigene, höhere Grenze (Bewegungen kommen bis zu ~30-mal je Sekunde)
      if (api === 'pointer') {
        if (this.tooFast(who.id, 'pointer', 4000)) return this.json(res, 429, { ok: false, error: 'Zu viele Anfragen – kurz warten.' });
        if (!who.rights.has('remote')) return deny();
        if (!isPointer(body)) return this.json(res, 400, { ok: false, error: 'Ungültige Zeigerangabe.' });
        return this.json(res, 200, { ok: true, ...(await this.host.pointer(body, who)) });
      }
      if (this.tooFast(who.id)) return this.json(res, 429, { ok: false, error: 'Zu viele Anfragen – kurz warten.' });
      if (api === 'unpair') {
        if (who.guest) return this.json(res, 400, { ok: false, error: 'Dieses Gerät ist nicht gekoppelt.' });
        this.devices.remove(who.id);
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
        return this.json(res, 200, { ok: true });
      }
      if (api === 'input') {
        if (!who.rights.has('remote')) return deny();
        if (!INPUT.has(body?.action)) return this.json(res, 400, { ok: false, error: 'Unbekannte Taste.' });
        await this.host.input(body.action, who);
        return this.json(res, 200, { ok: true });
      }
      if (api === 'text') {
        if (!who.rights.has('remote')) return deny();
        const value = body?.value;
        if (typeof value !== 'string' || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) return this.json(res, 400, { ok: false, error: 'Ungültiger Text.' });
        const r = await this.host.text({ value, submit: body.submit === true }, who);
        return this.json(res, r === false ? 409 : 200, r === false ? { ok: false, error: 'Am Fernseher ist kein Textfeld offen.' } : { ok: true });
      }
      if (api === 'cmd') {
        const name = body?.name;
        const check = typeof name === 'string' && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
        if (!check) return this.json(res, 400, { ok: false, error: 'Unbekannter Befehl.' });
        if (!hasRight(who, name)) return deny();
        if (!check(body.arg)) return this.json(res, 400, { ok: false, error: 'Ungültige Angabe.' });
        try {
          const data = await this.host.command(name, body.arg, who);
          return this.json(res, 200, { ok: true, data: data ?? null });
        } catch (e) { return this.json(res, 409, { ok: false, error: String(e.message || e).slice(0, 200) }); }
      }
      return this.json(res, 404, { ok: false, error: 'Unbekannt.' });
    }
    if (req.method !== 'GET') return this.json(res, 405, { ok: false, error: 'Nicht erlaubt.' });
    if (api === 'state') return this.json(res, 200, { ok: true, device: who.name, state: this.host.state(who) });
    if (api === 'events') return this.events(req, res, who);
    if (api === 'sent') return who.rights.has('send') ? this.json(res, 200, { ok: true, items: this.host.sentList() }) : deny();
    return this.json(res, 404, { ok: false, error: 'Unbekannt.' });
  }

  /**
   * Wer fragt? Gekoppeltes Gerät (Cookie) darf alles, was der Controller darf. Ohne Koppeln gilt die Einstellung
   * „ohne Koppeln“ (web.open): all = alles · music-send = Musik + Schicken · send = nur Schicken.
   */
  who(req) {
    const d = this.deviceFromCookie(req);
    if (d) return { ...d, guest: false, rights: new Set(OPEN_MODES.all) };
    const mode = OPEN_MODES[this.openMode()] ? this.openMode() : 'send';
    return { id: 'gast:' + req.socket.remoteAddress, name: guessName(req.headers['user-agent']), guest: true, rights: new Set(OPEN_MODES[mode]) };
  }

  pair(req, res, body, ip) {
    if (this.tooManyBad(ip)) return this.json(res, 429, { ok: false, error: 'Zu viele Versuche – bitte später noch einmal.' });
    try {
      const { device, key } = this.devices.pair({ code: body?.code, token: body?.token, name: body?.name });
      res.setHeader('Set-Cookie', `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
      this.log(`Weboberfläche: Gerät gekoppelt (${device.name})`);
      return this.json(res, 200, { ok: true, name: device.name });
    } catch (e) {
      if (!(e instanceof PairError)) throw e;
      if (e.code === 'bad-code' || e.code === 'closed') this.noteBad(ip);
      return this.json(res, e.code === 'bad-name' ? 400 : 403, { ok: false, code: e.code, error: e.message });
    }
  }

  /**
   * Schicken: Rohdaten im Rumpf (PDF, JPEG, PNG oder UTF-8-Text/Link). Name in X-Name (URL-kodiert) oder ?name=,
   * „gleich zeigen“ in X-Show bzw. ?show= (Standard: ja). Der Kurzbefehl im Teilen-Menü schickt genauso.
   * Mit X-Merken bzw. ?merken=1 (Kurzbefehl „Später am TV“): YouTube-/Jellyfin-Link auf die Merkliste (Recht „browse“).
   */
  async send(req, res, url, who) {
    if (req.method !== 'POST') return this.json(res, 405, { ok: false, error: 'Nicht erlaubt.' });
    if (!this.sameOrigin(req)) return this.json(res, 403, { ok: false, error: 'Ungültige Herkunft.' });
    if (this.tooManySends(who.id)) return this.json(res, 429, { ok: false, error: `Höchstens ${SEND_PER_MIN} Sendungen pro Minute.` });
    const len = Number(req.headers['content-length']);
    if (Number.isFinite(len) && len > MAX_FILE) { res.setHeader('Connection', 'close'); return this.json(res, 413, { ok: false, error: 'Die Datei ist größer als 50 MB.' }); }
    const merken = /^(1|true|ja|yes)$/i.test(String(req.headers['x-merken'] ?? url.searchParams.get('merken') ?? ''));
    if (merken && !who.rights.has('browse')) return this.json(res, 403, { ok: false, code: 'forbidden', error: 'Merken ist ohne Koppeln nicht freigegeben.' });
    let data;
    try { data = await readBody(req, MAX_FILE); } catch (e) {
      res.setHeader('Connection', 'close');
      return this.json(res, e.status || 400, { ok: false, error: e.message });
    }
    let name = url.searchParams.get('name') || '';
    try { if (req.headers['x-name']) name = decodeURIComponent(String(req.headers['x-name'])); } catch { /* Name bleibt leer */ }
    const showRaw = String(req.headers['x-show'] ?? url.searchParams.get('show') ?? '1');
    try {
      const r = merken ? await this.host.remember({ data }, who) : await this.host.send({ data, name, show: !/^(0|false|nein|no)$/i.test(showRaw) }, who);
      return this.json(res, 200, { ok: true, ...r });
    } catch (e) {
      if (!(e instanceof SendError)) throw e;
      return this.json(res, e.status, { ok: false, code: e.code, error: e.message });
    }
  }

  async serveThumb(res, id) {
    const img = await Promise.resolve(this.host.sentThumb(id)).catch(() => null);
    if (!img) return this.plain(res, 404, 'Kein Bild.');
    res.writeHead(200, { ...this.headers(), 'Content-Type': img.type, 'Cache-Control': 'private, max-age=86400' });
    return res.end(img.data);
  }

  async serveCover(res, url) {
    const ref = url.searchParams.get('ref') || '';
    const size = Math.max(40, Math.min(1200, Number(url.searchParams.get('s')) || 300));
    if (!REF.test(ref) || !this.host.coverAllowed(ref)) return this.plain(res, 404, 'Kein Bild.');
    const img = await this.host.cover(ref, size).catch(() => null);
    if (!img) return this.plain(res, 404, 'Kein Bild.');
    res.writeHead(200, { ...this.headers(), 'Content-Type': img.type, 'Cache-Control': 'private, max-age=86400' });
    return res.end(img.data);
  }

  /** Vorschaubild-Kachel (Trickplay) des laufenden Films: /trick?w=<Breite>&i=<Kachel>. */
  async serveTrick(res, url) {
    const w = Number(url.searchParams.get('w')); const i = Number(url.searchParams.get('i'));
    if (!isInt(w, 1, 2000) || !isInt(i, 0, 100_000)) return this.plain(res, 400, 'Ungültig.');
    const img = await Promise.resolve(this.host.trickTile(w, i)).catch(() => null);
    if (!img) return this.plain(res, 404, 'Kein Bild.');
    res.writeHead(200, { ...this.headers(), 'Content-Type': img.type, 'Cache-Control': 'private, max-age=3600' });
    return res.end(img.data);
  }

  serveStatic(req, res, file) {
    const f = this.files.get(file);
    const head = { ...this.headers(), 'Content-Type': f.type, 'Cache-Control': 'no-cache', ETag: f.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, head); return res.end(); }
    const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, gz ? { ...head, 'Content-Encoding': 'gzip' } : head);
    res.end(gz ? f.gz : f.data);
  }

  // ---------- Live-Ereignisse ----------

  events(req, res, device) {
    if (this.clients.size >= 50) return this.json(res, 503, { ok: false, error: 'Zu viele Verbindungen.' });
    res.writeHead(200, { ...this.headers(), 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const client = { res, device };
    this.clients.add(client);
    this.sendState(client);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); this.clients.delete(client); });
  }

  sendState(c) {
    let state;
    try { state = this.host.state(c.device); } catch (e) { this.log('Weboberfläche: Zustand: ' + e.message); return; }
    c.res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
  }

  schedulePush() {
    if (this.pushTimer || !this.clients.size) return;
    this.pushTimer = setTimeout(() => { this.pushTimer = null; this.pushNow(); }, 150);
  }

  pushNow() {
    clearTimeout(this.pushTimer); this.pushTimer = null;
    for (const c of this.clients) this.sendState(c);
  }

  // ---------- Hilfen ----------

  deviceFromCookie(req) {
    const want = COOKIE + '=';
    for (const part of String(req.headers.cookie || '').split(';')) {
      const s = part.trim();
      if (s.startsWith(want)) return this.devices.verify(s.slice(want.length));
    }
    return null;
  }

  sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  tooManyBad(ip) {
    const t = this.now();
    const list = (this.bad.get(ip) || []).filter((x) => t - x < 600_000);
    this.bad.set(ip, list);
    return list.length >= 10;
  }

  noteBad(ip) {
    (this.bad.get(ip) || this.bad.set(ip, []).get(ip)).push(this.now());
    if (this.bad.size > 1000) this.bad.delete(this.bad.keys().next().value);
  }

  /** Höchstens 600 Befehle je Minute und Gerät; Zeigerbewegungen haben einen eigenen Zähler (4000/min). */
  tooFast(id, kind = 'cmd', max = 600) {
    const t = this.now();
    const key = kind + ':' + id;
    const list = (this.rate.get(key) || []).filter((x) => t - x < 60_000);
    list.push(t);
    this.rate.set(key, list);
    return list.length > max;
  }

  tooManySends(id) {
    const t = this.now();
    const list = (this.sendRate.get(id) || []).filter((x) => t - x < 60_000);
    list.push(t);
    this.sendRate.set(id, list);
    return list.length > SEND_PER_MIN;
  }

  headers() {
    return {
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    };
  }

  json(res, status, body) {
    res.writeHead(status, { ...this.headers(), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  plain(res, status, text) {
    res.writeHead(status, { ...this.headers(), 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
  }
}

/** Rumpf als Buffer mit Obergrenze. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let done = false;
    const fail = (status, message) => { if (done) return; done = true; const e = new Error(message); e.status = status; reject(e); req.resume(); };
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) { fail(413, 'Die Datei ist größer als 50 MB.'); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', () => fail(400, 'Übertragung abgebrochen.'));
    req.on('aborted', () => fail(400, 'Übertragung abgebrochen.'));
  });
}

module.exports = { isFilmAct, isJamAct, isAlarm, WebServer, COMMANDS, INPUT, COOKIE, OPEN_MODES, THEMES, readBody, guessName, isPointer };
