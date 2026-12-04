'use strict';
// Webseite und Schnittstelle für Jam-Gäste. Läuft nur während eines Jams und nimmt nur
// Anfragen aus dem Heimnetz bzw. Tailnet an. Jeder Pfad enthält den Jam-Schlüssel:
//   /j/<schlüssel>/               Gastseite (index.html, app.js, style.css)
//   /j/<schlüssel>/api/…          Zustand, Beitreten, Live-Ereignisse (SSE), Suche, Aktionen
//   /j/<schlüssel>/cover/<id>     Cover über Couchdeck (der Jellyfin-Zugang bleibt hier)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HOST, JamError } = require('./jam');

const STATIC_DIR = path.join(__dirname, '..', 'jam');
const STATIC = { '': ['index.html', 'text/html; charset=utf-8'], 'app.js': ['app.js', 'text/javascript; charset=utf-8'], 'style.css': ['style.css', 'text/css; charset=utf-8'] };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const BODY_MAX = 4096;

// ---------- Netzfilter ----------

/** Adresse → { v: 4|6, n: BigInt } oder null. IPv4 in IPv6 (::ffff:a.b.c.d) zählt als IPv4. */
function parseIp(addr) {
  if (typeof addr !== 'string') return null;
  let a = addr.split('%')[0].toLowerCase();
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) a = mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) {
    const p = a.split('.').map(Number);
    if (p.some((x) => x > 255)) return null;
    return { v: 4, n: p.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n) };
  }
  if (!a.includes(':')) return null;
  let tail = [];
  const v4 = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]].map((x) => x.toString(16));
    a = a.slice(0, -v4[1].length) + '0:0';
  }
  const halves = a.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  let groups = [...head, ...Array(Math.max(0, fill)).fill('0'), ...rest];
  if (tail.length) groups = [...groups.slice(0, -2), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return { v: 6, n: groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n) };
}

function inCidr(ip, cidr) {
  const [base, bitsStr] = cidr.split('/');
  const b = parseIp(base);
  if (!ip || !b || ip.v !== b.v) return false;
  const width = ip.v === 4 ? 32 : 128;
  const bits = BigInt(Number(bitsStr ?? width));
  const shift = BigInt(width) - bits;
  return (ip.n >> shift) === (b.n >> shift);
}

const PRIVATE_NETS = [
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16',
  '100.64.0.0/10', // Tailnet (Tailscale vergibt Adressen aus diesem Bereich)
  '::1/128', 'fc00::/7', 'fe80::/10', 'fd7a:115c:a1e0::/48',
];

/** Heimnetz oder Tailnet? Zusätzlich gelten die Netze der eigenen Schnittstellen (z. B. öffentliche IPv6-Präfixe im LAN). */
function isAllowedAddress(addr, interfaces = os.networkInterfaces()) {
  const ip = parseIp(addr);
  if (!ip) return false;
  if (PRIVATE_NETS.some((c) => inCidr(ip, c))) return true;
  for (const list of Object.values(interfaces || {})) {
    for (const i of list || []) {
      if (!i.internal && i.cidr && inCidr(ip, i.cidr)) {
        // Ein zu großes Netz (z. B. /0 oder /8 bei IPv6) zählt nicht als Heimnetz
        const bits = Number(i.cidr.split('/')[1]);
        if ((ip.v === 4 && bits >= 16) || (ip.v === 6 && bits >= 48)) return true;
      }
    }
  }
  return false;
}

/** Adressen, unter denen Gäste den Jam erreichen: Heimnetz (IPv4) und Tailnet. */
function guestAddresses(interfaces = os.networkInterfaces()) {
  const skip = /^(lo|docker|br-|veth|virbr|lxd|lxc|cni|flannel|kube|podman|incus)/;
  let lan = null; let tailnet = null;
  for (const [name, list] of Object.entries(interfaces || {})) {
    for (const i of list || []) {
      if (i.internal || i.family !== 'IPv4') continue;
      const ip = parseIp(i.address);
      if (inCidr(ip, '100.64.0.0/10')) { tailnet ||= i.address; continue; }
      if (skip.test(name)) continue;
      if (['192.168.0.0/16', '10.0.0.0/8', '172.16.0.0/12'].some((c) => inCidr(ip, c))) {
        // 192.168.x.x bevorzugen (typisches Heimnetz), sonst die erste private Adresse
        if (!lan || (inCidr(ip, '192.168.0.0/16') && !inCidr(parseIp(lan), '192.168.0.0/16'))) lan = i.address;
      }
    }
  }
  return { lan, tailnet };
}

// ---------- Server ----------

class JamServer {
  /**
   * @param jam      Jam (jam.js)
   * @param source   Musikquelle (music-source.js)
   * @param host     { setVolume(percent) → Promise, extras() → { progress, volume } }
   */
  constructor({ jam, source, host, log = () => {}, staticDir = STATIC_DIR, interfaces = () => os.networkInterfaces() }) {
    Object.assign(this, { jam, source, host, log, staticDir, interfaces });
    this.server = null;
    this.port = null;
    this.clients = new Set(); // { res, guestId }
    this.files = new Map();
    this.resetSeen();
    this.badTokens = new Map(); // IP → [Zeitpunkte]
    this.searches = new Map(); // Gast → [Zeitpunkte]
    this.coverCache = new Map();
    this.pushTimer = null;
    this.onChanged = () => this.schedulePush();
    this.onBlocked = (id) => this.kick(id);
    this.onEnded = () => { this.pushNow(); this.closeAll(); };
    this.onRotated = () => this.closeAll(); // alter Link ungültig – Seiten zeigen das beim nächsten Abruf
  }

  resetSeen() {
    this.tracks = new Map(); // id → Titel aus Suche/Album/Künstler (nur diese dürfen angehängt werden)
    this.albums = new Set();
    this.artists = new Set();
    this.covers = new Set();
  }

  async start(port) {
    if (this.server) return this.port;
    for (const [key, [file, type]] of Object.entries(STATIC)) {
      this.files.set(key, { type, data: fs.readFileSync(path.join(this.staticDir, file)) });
    }
    this.resetSeen();
    this.jam.on('changed', this.onChanged);
    this.jam.on('blocked', this.onBlocked);
    this.jam.on('ended', this.onEnded);
    this.jam.on('rotated', this.onRotated);
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.log('Jam-Server: ' + e.message);
        if (!res.headersSent) this.json(res, 500, { ok: false, error: 'Interner Fehler' });
        else res.end();
      });
    });
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    const listen = (hostAddr) => new Promise((resolve, reject) => {
      const onErr = (e) => { server.off('listening', onOk); reject(e); };
      const onOk = () => { server.off('error', onErr); resolve(); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(port, hostAddr);
    });
    try { await listen('::'); } catch (e) {
      if (e.code !== 'EAFNOSUPPORT' && e.code !== 'EADDRNOTAVAIL') { this.detach(); throw e; }
      await listen('0.0.0.0'); // ohne IPv6 (z. B. in manchen Containern)
    }
    this.server = server;
    this.port = server.address().port;
    return this.port;
  }

  async stop() {
    this.detach();
    this.closeAll();
    clearTimeout(this.pushTimer);
    const s = this.server;
    this.server = null;
    if (s) await new Promise((r) => { s.close(() => r()); s.closeAllConnections?.(); });
  }

  detach() {
    this.jam.off('changed', this.onChanged);
    this.jam.off('blocked', this.onBlocked);
    this.jam.off('ended', this.onEnded);
    this.jam.off('rotated', this.onRotated);
  }

  closeAll() {
    for (const c of this.clients) c.res.end();
    this.clients.clear();
  }

  /** Links für den QR-Code und für StackPilot. */
  urls() {
    if (!this.jam.active || !this.port) return null;
    const { lan, tailnet } = guestAddresses(this.interfaces());
    const make = (a) => (a ? `http://${a}:${this.port}/j/${this.jam.token}/` : null);
    return { lan: make(lan), tailnet: make(tailnet) };
  }

  // ---------- Anfragen ----------

  async handle(req, res) {
    const remote = req.socket.remoteAddress;
    if (!isAllowedAddress(remote, this.interfaces())) {
      this.log(`Jam-Server: Anfrage von außerhalb abgelehnt (${remote})`);
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      return res.end('Nur im Heimnetz oder Tailnet erreichbar.');
    }
    const url = new URL(req.url, 'http://jam.invalid');
    const m = url.pathname.match(/^\/j\/([A-Za-z0-9_-]{8,64})(\/.*)?$/);
    if (!m) return this.plain(res, 404, 'Kein Jam unter dieser Adresse. Scanne den QR-Code am Fernseher.');
    const [, token, rest = ''] = m;
    if (this.tooManyBadTokens(remote)) return this.plain(res, 429, 'Zu viele ungültige Versuche. Bitte später noch einmal.');
    if (!this.jam.checkToken(token)) {
      this.noteBadToken(remote);
      return this.plain(res, 404, 'Dieser Jam ist vorbei oder der Link ist nicht mehr gültig.');
    }
    if (rest === '') { res.writeHead(302, { Location: `/j/${token}/` }); return res.end(); }
    const sub = rest.slice(1);
    const guestId = this.guestFromCookie(req);

    if (req.method === 'GET' && STATIC[sub] !== undefined) return this.serveStatic(res, sub);
    if (req.method === 'GET' && sub.startsWith('cover/')) return this.serveCover(res, sub.slice(6));
    if (!sub.startsWith('api/')) return this.plain(res, 404, 'Nicht gefunden.');
    const api = sub.slice(4);

    if (req.method === 'POST') {
      if (!this.sameOrigin(req)) return this.json(res, 403, { ok: false, error: 'Ungültige Herkunft.' });
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return this.json(res, 415, { ok: false, error: 'JSON erwartet.' });
      let body;
      try { body = await readJson(req); } catch (e) { return this.json(res, 400, { ok: false, error: e.message }); }
      if (api === 'join') return this.join(res, body, guestId);
      if (api === 'action') return this.action(res, body, guestId);
      return this.json(res, 404, { ok: false, error: 'Unbekannt.' });
    }
    if (req.method !== 'GET') return this.json(res, 405, { ok: false, error: 'Nicht erlaubt.' });
    if (api === 'state') return this.json(res, 200, { ok: true, state: this.state(guestId) });
    if (api === 'events') return this.events(req, res, guestId);
    const g = guestId && this.jam.guests.get(guestId);
    if (!g || this.jam.blocked.has(guestId)) return this.json(res, 403, { ok: false, code: g ? 'blocked' : 'unknown-guest', error: g ? 'Du wurdest vom Gastgeber gesperrt.' : 'Bitte zuerst einen Namen eingeben.' });
    if (api === 'search') return this.search(res, url.searchParams.get('q'), guestId);
    if (api === 'album' || api === 'artist') {
      const id = url.searchParams.get('id') || '';
      if (!ID.test(id) || !(api === 'album' ? this.albums : this.artists).has(id)) return this.json(res, 404, { ok: false, error: 'Nicht gefunden.' });
      const r = api === 'album' ? await this.source.album(id) : await this.source.artist(id);
      return this.json(res, 200, { ok: true, ...this.remember(r) });
    }
    return this.json(res, 404, { ok: false, error: 'Unbekannt.' });
  }

  state(guestId) {
    const known = guestId && this.jam.guests.has(guestId);
    const snap = this.jam.snapshot(known ? guestId : null);
    return { ...snap, needsName: !known, source: this.source.name, ...(this.host.extras?.() || {}) };
  }

  join(res, body, guestId) {
    try {
      // Bekannter (oder gesperrter) Gast behält seine Kennung – so bleibt eine Sperre bestehen
      const known = guestId && (this.jam.guests.has(guestId) || this.jam.blocked.has(guestId)) ? guestId : null;
      const g = this.jam.join(body?.name, known);
      res.setHeader('Set-Cookie', `${this.cookieName()}=${g.id}; Path=/j/${this.jam.token}/; HttpOnly; SameSite=Strict; Max-Age=86400`);
      return this.json(res, 200, { ok: true, state: this.state(g.id) });
    } catch (e) { return this.fail(res, e, guestId); }
  }

  async action(res, body, guestId) {
    const g = guestId && this.jam.guests.get(guestId);
    if (!g) return this.json(res, 403, { ok: false, code: 'unknown-guest', error: 'Bitte zuerst einen Namen eingeben.', state: this.state(null) });
    try {
      const type = body?.type;
      const out = {};
      if (type === 'add') {
        const t = typeof body.trackId === 'string' && this.tracks.get(body.trackId);
        if (!t) throw new JamError('bad-track', 'Diesen Titel kenne ich nicht – bitte neu suchen.');
        this.jam.add(g.id, t);
      } else if (type === 'move') this.jam.move(g.id, String(body.entryId || ''), Number(body.to), Number.isFinite(body.version) ? body.version : null);
      else if (type === 'remove') out.undo = this.jam.remove(g.id, String(body.entryId || ''));
      else if (type === 'undo') this.jam.undoRemove(g.id, String(body.undo || ''));
      else if (type === 'skip') this.jam.skip(g.id, typeof body.entryId === 'string' ? body.entryId : null);
      else if (type === 'volume') {
        const allowed = this.jam.volume(g.id, body.value);
        await this.host.setVolume(allowed);
        out.volume = allowed;
      } else throw new JamError('unknown', 'Unbekannte Aktion.');
      return this.json(res, 200, { ok: true, ...out, state: this.state(g.id) });
    } catch (e) { return this.fail(res, e, g.id); }
  }

  async search(res, q, guestId) {
    const t = Date.now();
    const list = (this.searches.get(guestId) || []).filter((x) => t - x < 2000);
    if (list.length >= 4) return this.json(res, 429, { ok: false, error: 'Langsamer tippen – kurz warten.' });
    list.push(t);
    this.searches.set(guestId, list);
    const r = await this.source.search(q);
    return this.json(res, 200, { ok: true, ...this.remember(r) });
  }

  /** Ergebnisse merken: nur diese Titel dürfen angehängt, nur diese Cover geladen werden. */
  remember(r) {
    for (const t of r.tracks || []) {
      this.tracks.delete(t.id);
      this.tracks.set(t.id, t);
      if (t.cover) this.covers.add(t.cover);
    }
    while (this.tracks.size > 5000) this.tracks.delete(this.tracks.keys().next().value);
    for (const a of r.albums || []) { this.albums.add(a.id); if (a.cover) this.covers.add(a.cover); }
    for (const a of r.artists || []) { this.artists.add(a.id); if (a.cover) this.covers.add(a.cover); }
    const strip = ({ coverTag, ...x }) => x; // eslint-disable-line no-unused-vars
    return { tracks: (r.tracks || []).map(strip), albums: (r.albums || []).map(strip), artists: (r.artists || []).map(strip) };
  }

  async serveCover(res, id) {
    if (!ID.test(id) || !(this.covers.has(id) || this.jam.current?.track.cover === id ||
      this.jam.queue.some(e => e.track.cover === id))) return this.plain(res, 404, 'Kein Bild.');
    let img = this.coverCache.get(id);
    if (!img) {
      img = await this.source.cover(id).catch(() => null);
      if (!img) return this.plain(res, 404, 'Kein Bild.');
      this.coverCache.set(id, img);
      if (this.coverCache.size > 200) this.coverCache.delete(this.coverCache.keys().next().value);
    }
    res.writeHead(200, { ...this.headers(), 'Content-Type': img.type, 'Cache-Control': 'private, max-age=3600' });
    return res.end(img.data);
  }

  serveStatic(res, key) {
    const f = this.files.get(key);
    res.writeHead(200, { ...this.headers(), 'Content-Type': f.type, 'Cache-Control': 'no-cache' });
    res.end(f.data);
  }

  // ---------- Live-Ereignisse (Server-Sent Events) ----------

  events(req, res, guestId) {
    if (this.clients.size >= 300) return this.json(res, 503, { ok: false, error: 'Zu viele Verbindungen.' });
    res.writeHead(200, { ...this.headers(), 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const client = { res, guestId: guestId && this.jam.guests.has(guestId) ? guestId : null };
    this.clients.add(client);
    this.sendState(client);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); this.clients.delete(client); });
  }

  sendState(c) {
    c.res.write(`event: state\ndata: ${JSON.stringify(this.state(c.guestId))}\n\n`);
  }

  schedulePush() {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => { this.pushTimer = null; this.pushNow(); }, 80);
  }

  pushNow() {
    clearTimeout(this.pushTimer); this.pushTimer = null;
    for (const c of this.clients) this.sendState(c);
  }

  /** Gesperrter Gast: letzte Meldung schicken, Verbindung schließen. */
  kick(guestId) {
    for (const c of [...this.clients]) {
      if (c.guestId !== guestId) continue;
      this.sendState(c);
      c.res.end();
      this.clients.delete(c);
    }
  }

  // ---------- Hilfen ----------

  cookieName() { return `cdjam_${this.jam.id}`; }

  guestFromCookie(req) {
    const want = this.cookieName() + '=';
    for (const part of String(req.headers.cookie || '').split(';')) {
      const p = part.trim();
      if (p.startsWith(want)) { const v = p.slice(want.length); return ID.test(v) ? v : null; }
    }
    return null;
  }

  sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // Seite selbst schickt bei fetch() gleicher Herkunft nicht immer Origin
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  tooManyBadTokens(ip) {
    const t = Date.now();
    const list = (this.badTokens.get(ip) || []).filter((x) => t - x < 600_000);
    this.badTokens.set(ip, list);
    return list.length >= 30;
  }

  noteBadToken(ip) {
    (this.badTokens.get(ip) || this.badTokens.set(ip, []).get(ip)).push(Date.now());
    if (this.badTokens.size > 1000) this.badTokens.delete(this.badTokens.keys().next().value);
  }

  headers() {
    return {
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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

  fail(res, e, guestId) {
    if (!(e instanceof JamError)) throw e;
    const status = { blocked: 403, forbidden: 403, 'unknown-guest': 403, 'slow-down': 429, stale: 409, gone: 409, ended: 410 }[e.code] || 400;
    return this.json(res, status, { ok: false, code: e.code, error: e.message, state: this.state(guestId) });
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) { reject(new Error('Anfrage zu groß.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('Ungültiges JSON.')); }
    });
    req.on('error', reject);
  });
}

module.exports = { JamServer, isAllowedAddress, guestAddresses, parseIp, inCidr, readJson, HOST };
