'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { EventEmitter } = require('events');
const { WebServer, COMMANDS, guessName, isPointer } = require('./web-server');
const { Devices } = require('./web-devices');
const { SendError } = require('./web-inbox');

const IFACES = () => ({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, cidr: '127.0.0.1/8' }],
  eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, cidr: '192.168.1.20/24' }] });

function fakeHost() {
  const h = new EventEmitter();
  h.calls = [];
  h.textOpen = true;
  h.state = (d) => ({ now: { title: 'Lied' }, device: d.name });
  h.input = async (a, d) => { h.calls.push(['input', a, d.name]); };
  h.pointer = async (p) => { h.calls.push(['pointer', JSON.stringify(p)]); return { pointer: true }; };
  h.text = (t) => { h.calls.push(['text', t.value, t.submit]); return h.textOpen; };
  h.command = async (name, arg) => { h.calls.push(['cmd', name, arg]); if (name === 'queue-jump' && arg === 99) throw new Error('Titel nicht in der Warteschlange'); return { name }; };
  h.coverAllowed = (ref) => ref === 'nd:al-1';
  h.cover = async () => ({ type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff]) });
  h.send = async ({ data, name, show }, d) => {
    h.calls.push(['send', data.length, name, show, d.name]);
    if (data.toString('latin1').startsWith('HEIC')) throw new SendError('heic', 'HEIC geht nicht', 415);
    return { item: { id: '0123456789abcdef', name }, shown: show, note: null };
  };
  h.sentList = () => [{ id: '0123456789abcdef', name: 'a.pdf' }];
  h.remember = async ({ data }, d) => { h.calls.push(['remember', data.toString(), d.name]); return { later: true, note: 'gemerkt' }; };
  h.trickTile = async (w, i) => (w === 320 && i === 0 ? { type: 'image/jpeg', data: Buffer.from([9, 9]) } : null);
  h.sentThumb = (id) => (id === '0123456789abcdef' ? { type: 'image/jpeg', data: Buffer.from([1, 2, 3]) } : null);
  return h;
}

function request(port, method, p, { body, cookie, origin, raw, headers: extra = {} } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...extra };
    if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch { /* kein JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.end(raw || Buffer.isBuffer(body) ? body : JSON.stringify(body)); else req.end();
  });
}

async function setup(mode = 'send') {
  const devices = new Devices();
  const host = fakeHost();
  const cfg = { mode };
  const server = new WebServer({ devices, host, interfaces: IFACES, openMode: () => cfg.mode });
  const port = await server.start(0);
  const pair = async (name = 'iPad') => {
    const p = devices.startPairing();
    const r = await request(port, 'POST', '/api/pair', { body: { code: p.code, name } });
    assert.equal(r.status, 200, r.text);
    return r.headers['set-cookie'][0].split(';')[0];
  };
  return { devices, host, server, port, pair, cfg };
}

test('Seite, Koppeln; ohne Cookie nur, was die Einstellung erlaubt', async () => {
  const { server, port, pair, devices } = await setup();
  try {
    const page = await request(port, 'GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /script-src 'self'/);
    assert.match(page.text, /Mit Couchdeck koppeln/);
    assert.equal((await request(port, 'GET', '/k/abcdefgh12345678')).status, 200, 'Koppel-Link liefert die Seite');
    assert.equal((await request(port, 'GET', '/app.js')).headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal((await request(port, 'GET', '/geheim')).status, 404);

    assert.equal((await request(port, 'GET', '/api/state')).status, 200, 'Zustand auch ohne Koppeln');
    const me = await request(port, 'GET', '/api/me');
    assert.deepEqual([me.json.paired, me.json.pairingOpen, me.json.open, me.json.rights], [false, false, 'send', ['send', 'status']]);
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'up' } })).status, 403, 'Fernbedienung nur gekoppelt');

    const cookie = await pair('iPad Wohnzimmer');
    assert.match(cookie, /^cdweb=[A-Za-z0-9_-]{40,}$/);
    const st = await request(port, 'GET', '/api/state', { cookie });
    assert.equal(st.status, 200);
    assert.equal(st.json.state.device, 'iPad Wohnzimmer');
    const meP = (await request(port, 'GET', '/api/me', { cookie })).json;
    assert.deepEqual([meP.name, meP.paired, meP.rights], ['iPad Wohnzimmer', true, ['remote', 'player', 'send', 'manage', 'status', 'browse', 'music']]);

    // Koppeln per Link
    const p = devices.startPairing();
    assert.equal((await request(port, 'GET', '/api/me?t=' + p.token)).json.linkValid, true);
    const viaLink = await request(port, 'POST', '/api/pair', { body: { token: p.token, name: 'Laptop' } });
    assert.equal(viaLink.status, 200);
    assert.equal(devices.list().length, 2);

    // Entkoppeln: Cookie gilt danach nicht mehr
    assert.equal((await request(port, 'POST', '/api/unpair', { body: {}, cookie })).status, 200);
    assert.equal((await request(port, 'GET', '/api/me', { cookie })).json.paired, false);
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'up' }, cookie })).status, 403);
  } finally { await server.stop(); }
});

test('Eingaben, Text und Befehle nur über die Freigabeliste', async () => {
  const { server, port, pair, host } = await setup();
  try {
    const cookie = await pair();
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'up' }, cookie })).status, 200);
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'sys:power' }, cookie })).status, 400);
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'up' }, cookie, origin: 'http://boese.example' })).status, 403);
    const notJson = await request(port, 'POST', '/api/input', { body: 'action=up', raw: true, cookie });
    assert.equal(notJson.status, 400);

    assert.equal((await request(port, 'POST', '/api/text', { body: { value: 'Matrix' }, cookie })).status, 200);
    assert.equal((await request(port, 'POST', '/api/text', { body: { value: 'a\u0000b' }, cookie })).status, 400);
    assert.equal((await request(port, 'POST', '/api/text', { body: { value: 'x'.repeat(201) }, cookie })).status, 400);
    host.textOpen = false;
    assert.equal((await request(port, 'POST', '/api/text', { body: { value: 'zu' }, cookie })).status, 409);

    const ok = await request(port, 'POST', '/api/cmd', { body: { name: 'control', arg: { cmd: 'toggle' } }, cookie });
    assert.deepEqual(ok.json, { ok: true, data: { name: 'control' } });
    for (const bad of [{ name: 'sys:power', arg: 'reboot' }, { name: 'control', arg: { cmd: 'rm' } }, { name: 'volume', arg: 150 },
      { name: 'seek', arg: { to: 10, by: 5 } }, { name: 'queue-jump', arg: -1 }, { name: 'repeat', arg: 'immer' }, { name: '__proto__' }, { name: 'toString' }]) {
      assert.equal((await request(port, 'POST', '/api/cmd', { body: bad, cookie })).status, 400, JSON.stringify(bad));
    }
    const fail = await request(port, 'POST', '/api/cmd', { body: { name: 'queue-jump', arg: 99 }, cookie });
    assert.equal(fail.status, 409);
    assert.equal(fail.json.error, 'Titel nicht in der Warteschlange');
    assert.deepEqual(host.calls.map((c) => c[0] + ':' + c[1]), ['input:up', 'text:Matrix', 'text:zu', 'cmd:control', 'cmd:queue-jump']);
  } finally { await server.stop(); }
});

test('Seitendateien: gzip, ETag/304, Verzierung je Farbwelt; Farbwelt als Befehl', async () => {
  const { server, port, pair, host } = await setup('send');
  try {
    const plain = await request(port, 'GET', '/style.css');
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined, 'ohne Accept-Encoding unkomprimiert');
    const etag = plain.headers.etag;
    assert.ok(etag, 'ETag gesetzt');
    const gz = await request(port, 'GET', '/style.css', { headers: { 'Accept-Encoding': 'gzip, deflate' } });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.match(gz.headers.vary || '', /Accept-Encoding/);
    assert.equal((await request(port, 'GET', '/style.css', { headers: { 'If-None-Match': etag } })).status, 304);
    for (const t of ['holz', 'ziegel', 'moos', 'messing']) {
      const r = await request(port, 'GET', `/deko-${t}.svg`);
      assert.equal(r.status, 200, t);
      assert.equal(r.headers['content-type'], 'image/svg+xml');
      assert.ok(r.text.includes(`id="${t}-wall"`) && r.text.includes(`id="${t}-hero"`), `${t}: Wand und Hauptkachel`);
      assert.ok(!r.text.includes('style='), `${t}: keine Inline-Styles (CSP)`);
    }
    assert.equal((await request(port, 'GET', '/deko-grau.svg')).status, 404, 'Schlicht hat keine Verzierung');
    const cookie = await pair();
    assert.equal((await request(port, 'POST', '/api/cmd', { body: { name: 'theme', arg: 'moos' }, cookie })).status, 200);
    assert.equal((await request(port, 'POST', '/api/cmd', { body: { name: 'theme', arg: 'lila' }, cookie })).status, 400);
    assert.deepEqual(host.calls.at(-1), ['cmd', 'theme', 'moos']);
  } finally { await server.stop(); }
});

test('Zeiger: nur mit Fernbedienungsrecht, geprüfte Angaben, eigene Grenze', async () => {
  const { server, port, pair, host } = await setup('send');
  try {
    assert.equal((await request(port, 'POST', '/api/pointer', { body: { move: [5, 5] } })).status, 403, 'ohne Koppeln (Nur Schicken) kein Zeiger');
    const cookie = await pair();
    const ok = await request(port, 'POST', '/api/pointer', { body: { move: [12, -7] }, cookie });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.pointer, true);
    assert.equal((await request(port, 'POST', '/api/pointer', { body: { click: 'left' }, cookie })).status, 200);
    for (const bad of [{ move: [1.5, 2] }, { move: [1] }, { move: [3000, 0] }, { click: 'middle' }, { move: [1, 1], click: 'left' }, { wheel: '1,2' }, [1, 2]]) {
      assert.equal((await request(port, 'POST', '/api/pointer', { body: bad, cookie })).status, 400, JSON.stringify(bad));
    }
    assert.deepEqual(host.calls.filter((c) => c[0] === 'pointer').map((c) => c[1]), ['{"move":[12,-7]}', '{"click":"left"}']);
    // viele Zeigerbewegungen zählen nicht gegen die Grenze für Tasten und Befehle
    for (let i = 0; i < 700; i++) server.tooFast(server.devices.list()[0].id, 'pointer', 4000);
    assert.equal((await request(port, 'POST', '/api/input', { body: { action: 'up' }, cookie })).status, 200);
  } finally { await server.stop(); }
});

test('Zeigerangaben', () => {
  assert.equal(isPointer({ move: [0, 0] }), true);
  assert.equal(isPointer({ wheel: [-2000, 2000] }), true);
  assert.equal(isPointer({ click: 'right' }), true);
  assert.equal(isPointer({ move: [2001, 0] }), false);
  assert.equal(isPointer({ move: ['1', 2] }), false);
  assert.equal(isPointer(null), false);
  assert.equal(isPointer({}), false);
});

test('Freigabeliste prüft Argumente', () => {
  assert.equal(COMMANDS.seek({ to: 12 }), true);
  assert.equal(COMMANDS.seek({ by: -10, target: 'music' }), true);
  assert.equal(COMMANDS.seek({ by: 99999 }), false);
  assert.equal(COMMANDS.seek({ to: 1, target: 'beides' }), false);
  assert.equal(COMMANDS.shuffle('ja'), false);
  assert.equal(COMMANDS.queue(undefined), true);
  assert.equal(COMMANDS.queue({}), false);
  assert.equal(COMMANDS.theme('holz'), true);
  assert.equal(COMMANDS.theme('grau'), true);
  assert.equal(COMMANDS.theme('<script>'), false);
});

test('Cover nur für freigegebene Verweise; falsche Codes werden gebremst', async () => {
  const { server, port, pair } = await setup();
  try {
    const cookie = await pair();
    assert.equal((await request(port, 'GET', '/cover?ref=nd:al-1&s=300')).status, 403, 'ohne Koppeln (nur Schicken) kein Cover');
    const img = await request(port, 'GET', '/cover?ref=nd:al-1&s=300', { cookie });
    assert.equal(img.status, 200);
    assert.equal(img.headers['content-type'], 'image/jpeg');
    assert.equal((await request(port, 'GET', '/cover?ref=nd:anderes', { cookie })).status, 404);
    assert.equal((await request(port, 'GET', '/cover?ref=../../etc', { cookie })).status, 404);

    let last = null;
    for (let i = 0; i < 11; i++) last = await request(port, 'POST', '/api/pair', { body: { code: '000001', name: 'x' } });
    assert.equal(last.status, 429);
  } finally { await server.stop(); }
});

test('Live-Ereignisse: Zustand bei Änderung, Trennen beim Entfernen des Geräts', async () => {
  const { server, port, pair, host, devices } = await setup();
  try {
    const cookie = await pair('Handy');
    const id = devices.list()[0].id;
    const got = [];
    await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { Cookie: cookie } }, (res) => {
        assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
        let buf = '';
        res.on('data', (c) => {
          buf += c;
          const events = buf.split('\n\n'); buf = events.pop();
          for (const e of events) {
            const name = (e.match(/^event: (.+)$/m) || [])[1];
            if (!name) continue;
            got.push(name);
            if (got.length === 1) host.emit('state');
            if (got.length === 2) { devices.remove(id); server.kick(id); }
          }
        });
        res.on('end', resolve);
        res.on('error', reject);
      });
      req.on('error', reject);
    });
    assert.deepEqual(got, ['state', 'state', 'unpaired']);
  } finally { await server.stop(); }
});

test('Stufen ohne Koppeln: alles · Musik + Schicken · nur Schicken', async () => {
  const { server, port, cfg, host } = await setup('all');
  try {
    const ua = { 'User-Agent': 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' };
    const st = async (path, body) => (await request(port, body === undefined ? 'GET' : 'POST', path, { body, headers: ua })).status;
    assert.equal(await st('/api/input', { action: 'up' }), 200);
    assert.equal(host.calls.at(-1)[2], 'iPad', 'Gastname aus dem Browser');
    assert.equal(await st('/api/cmd', { name: 'sent-remove', arg: '0123456789abcdef' }), 200);
    assert.equal(await st('/cover?ref=nd:al-1'), 200);
    cfg.mode = 'music-send';
    assert.equal(await st('/api/input', { action: 'up' }), 403);
    assert.equal(await st('/api/text', { value: 'x' }), 403);
    assert.equal(await st('/api/cmd', { name: 'control', arg: { cmd: 'toggle' } }), 200);
    assert.equal(await st('/api/cmd', { name: 'sent-remove', arg: '0123456789abcdef' }), 403);
    assert.equal(await st('/api/cmd', { name: 'sent-show', arg: '0123456789abcdef' }), 200);
    cfg.mode = 'send';
    assert.equal(await st('/api/cmd', { name: 'control', arg: { cmd: 'toggle' } }), 403);
    assert.equal(await st('/api/cmd', { name: 'status' }), 200);
    assert.equal(await st('/api/sent'), 200);
    cfg.mode = 'unsinn';
    assert.deepEqual((await request(port, 'GET', '/api/me')).json.rights, ['send', 'status'], 'unbekannte Einstellung = streng');
  } finally { await server.stop(); }
  assert.equal(guessName('Shortcuts/1234 CFNetwork'), 'Kurzbefehl');
  assert.equal(guessName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'), 'iPhone');
  assert.equal(guessName(undefined), 'Gast');
});

test('Schicken: Rohdaten, Name, Zeigen, Grenzen, fremde Herkunft', async () => {
  const { server, port, host } = await setup('send');
  try {
    const pdf = Buffer.from('%PDF-1.4 Test');
    const r = await request(port, 'POST', '/api/send', { body: pdf, headers: { 'Content-Type': 'application/pdf', 'X-Name': encodeURIComponent('Brief Ä.pdf'), 'User-Agent': 'Shortcuts' } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.shown, true);
    assert.deepEqual(host.calls.at(-1), ['send', pdf.length, 'Brief Ä.pdf', true, 'Kurzbefehl']);
    const q = await request(port, 'POST', '/api/send?show=0&name=x.txt', { body: Buffer.from('https://youtu.be/dQw4w9WgXcQ'), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(q.status, 200);
    assert.deepEqual(host.calls.at(-1).slice(2, 4), ['x.txt', false]);
    const heic = await request(port, 'POST', '/api/send', { body: Buffer.from('HEIC....'), headers: { 'Content-Type': 'image/heic' } });
    assert.deepEqual([heic.status, heic.json.code], [415, 'heic']);
    const foreign = await request(port, 'POST', '/api/send', { body: pdf, headers: { 'Content-Type': 'application/pdf' }, origin: 'http://boese.example' });
    assert.equal(foreign.status, 403);
    const big = await request(port, 'POST', '/api/send', { body: Buffer.alloc(10), headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(60 * 1024 * 1024) } }).catch((e) => ({ status: e.code }));
    assert.ok(big.status === 413 || big.status === 'ECONNRESET' || big.status === 'EPIPE', String(big.status));
    assert.equal((await request(port, 'GET', '/api/send')).status, 405);
    assert.equal((await request(port, 'GET', '/sent/0123456789abcdef/thumb')).status, 200);
    assert.equal((await request(port, 'GET', '/sent/ffffffffffffffff/thumb')).status, 404);
    let last;
    for (let i = 0; i < 20; i++) last = await request(port, 'POST', '/api/send', { body: Buffer.from('Hallo ' + i), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(last.status, 429, 'höchstens 20 je Minute');
  } finally { await server.stop(); }
});

test('Stöbern: Freigabeliste und Rechte (Musik + Schicken darf nur Musik-Befehle)', async () => {
  const JF = 'a'.repeat(32);
  const MB = '11111111-1111-1111-1111-111111111111';
  assert.equal(COMMANDS['browse-search']({ q: 'abc', scope: 'music' }), true);
  assert.equal(COMMANDS['browse-search']({ q: 'abc', scope: 'alles' }), false);
  assert.equal(COMMANDS['browse-search']({ q: 'abc', scope: 'music', kind: 'playlists' }), true);
  assert.equal(COMMANDS['browse-search']({ q: 'abc', scope: 'music', kind: 'genres' }), false);
  assert.equal(COMMANDS['music-home'](undefined), true); assert.equal(COMMANDS['music-home']({ refresh: true }), true); assert.equal(COMMANDS['music-home']({ x: 1 }), false);
  assert.equal(COMMANDS['music-list']({ kind: 'albums', sort: 'az', offset: 60 }), true);
  for (const bad of [{}, { kind: 'x' }, { kind: 'albums', sort: 'x' }, { kind: 'albums', offset: -1 }, { kind: 'albums', mehr: 1 }]) assert.equal(COMMANDS['music-list'](bad), false);
  assert.equal(COMMANDS['music-pin']({ id: 'nd-p1', on: true }), true);
  assert.equal(COMMANDS['display-mixes'](undefined), true); assert.equal(COMMANDS['display-mixes']({ x: 1 }), false);
  assert.equal(COMMANDS.like(undefined), true); assert.equal(COMMANDS.like({ on: true }), true);
  for (const bad of [{ on: 'ja' }, { id: 'nd-x' }]) assert.equal(COMMANDS.like(bad), false);
  for (const bad of [{ id: '../x', on: true }, { id: 'nd-p1' }, {}]) assert.equal(COMMANDS['music-pin'](bad), false);
  assert.equal(COMMANDS['browse-search']({ q: 'x'.repeat(101) }), false);
  assert.equal(COMMANDS['browse-detail']({ type: 'jf', id: JF }), true);
  assert.equal(COMMANDS['browse-detail']({ type: 'jf', id: '../x' }), false);
  assert.equal(COMMANDS['browse-detail']({ type: 'lidarr', id: MB }), false);
  assert.equal(COMMANDS['browse-act']({ type: 'jf', id: JF, kind: 'movie', action: 'play' }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'jf', id: JF, action: 'delete' }), false);
  assert.equal(COMMANDS['browse-act']({ type: 'music', kind: 'track', id: 'nd-1', albumId: 'nd-a', action: 'next' }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'music', kind: 'playlist', id: 'nd-1', action: 'play' }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'music', kind: 'single', id: 'nd-1', action: 'play' }), false);
  assert.equal(COMMANDS['browse-act']({ type: 'yt', id: 'dQw4w9WgXcQ', action: 'later' }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'seerr', kind: 'tv', id: 12, action: 'request', seasons: [1, 2] }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'seerr', kind: 'tv', id: 12, action: 'request', seasons: ['alle'] }), false);
  assert.equal(COMMANDS['browse-act']({ type: 'lidarr', id: MB, action: 'want' }), true);
  assert.equal(COMMANDS['browse-act']({ type: 'lidarr', id: 'kein-mbid', action: 'want' }), false);
  const { server, port, cfg, host } = await setup('music-send');
  try {
    const st = async (body) => (await request(port, 'POST', '/api/cmd', { body })).status;
    assert.equal(await st({ name: 'browse-search', arg: { q: 'abc', scope: 'music' } }), 200, 'Suche (Host filtert auf Musik)');
    assert.equal(await st({ name: 'browse-act', arg: { type: 'music', kind: 'album', id: 'nd-a', action: 'play' } }), 200);
    assert.equal((await request(port, 'GET', '/cover?ref=nd:al-1')).status, 200);
    const later = await request(port, 'POST', '/api/send?merken=1', { body: Buffer.from('https://youtu.be/dQw4w9WgXcQ'), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(later.status, 403, 'Merken nur mit „browse“');
    cfg.mode = 'send';
    assert.equal(await st({ name: 'browse-home' }), 403);
    assert.equal((await request(port, 'GET', '/cover?ref=nd:al-1')).status, 403);
    cfg.mode = 'all';
    const ok = await request(port, 'POST', '/api/send', { body: Buffer.from('https://youtu.be/dQw4w9WgXcQ'), headers: { 'Content-Type': 'text/plain', 'X-Merken': '1' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(host.calls.at(-1), ['remember', 'https://youtu.be/dQw4w9WgXcQ', 'Gast']);
    assert.match((await request(port, 'GET', '/')).headers['content-security-policy'], /img-src 'self' data: https:;/);
  } finally { await server.stop(); }
});

test('Einstellung geändert: offene Seiten laden ihre Rechte neu', async () => {
  const { server, port } = await setup('all');
  try {
    const got = [];
    await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/events' }, (res) => {
        let buf = '';
        res.on('data', (c) => {
          buf += c;
          for (const m of buf.matchAll(/^event: (.+)$/gm)) if (!got.includes(m[1])) { got.push(m[1]); if (m[1] === 'state') server.refreshRights(); }
        });
        res.on('end', resolve);
      }).on('error', reject);
    });
    assert.deepEqual(got, ['state', 'rights']);
  } finally { await server.stop(); }
});

test('W2b: Freigabeliste für Musik, Film, Wecker, Jam; Vorschaubilder nur mit Wiedergaberecht', async () => {
  const ok = (n, a) => COMMANDS[n](a);
  assert.equal(ok('browse-act', { type: 'mix', kind: 'genre', id: 'Hip Hop', action: 'play' }), true);
  assert.equal(ok('browse-act', { type: 'mix', kind: 'genre', id: 'x\n', action: 'play' }), false);
  assert.equal(ok('browse-act', { type: 'mix', kind: 'shell', id: 'x', action: 'play' }), false);
  assert.equal(ok('browse-act', { type: 'mix', kind: 'all', id: 'all', action: 'queue' }), false);
  assert.equal(ok('browse-act', { type: 'music', kind: 'artist', id: 'nd-1', action: 'radio' }), true);
  assert.equal(ok('film-act', { audio: 2 }), true);
  assert.equal(ok('film-act', { sub: -1 }), true);
  assert.equal(ok('film-act', { audio: 2, sub: 1 }), false, 'genau eine Angabe');
  assert.equal(ok('film-act', { quality: 1080 }), true, 'YouTube-Auflösung');
  assert.equal(ok('film-act', { quality: '1080' }), false);
  assert.equal(ok('film-act', { skip: true }), true);
  assert.equal(ok('film-act', { skip: 'ja' }), false);
  assert.equal(ok('film-act', { seek: 5 }), false);
  assert.equal(ok('alarm-save', { time: '06:45', days: [1], source: { kind: 'radio' }, volume: 30, ramp: 5 }), true);
  assert.equal(ok('alarm-save', { time: '06:45', days: [1], source: { kind: 'radio', cmd: 'x' }, volume: 30, ramp: 5 }), false);
  assert.equal(ok('alarm-save', { time: '06:45', extra: 1 }), false);
  assert.equal(ok('alarm-on', { id: 'abcdef012345', on: false }), true);
  assert.equal(ok('alarm-remove', '../wecker'), false);
  assert.equal(ok('jam-act', { type: 'remove', entryId: 'Ab_9-x' }), true);
  assert.equal(ok('jam-act', { type: 'limit', value: 70 }), true);
  assert.equal(ok('jam-act', { type: 'limit', value: 170 }), false);
  assert.equal(ok('jam-act', { type: 'kick', guestId: 'a' }), false);
  assert.equal(ok('jam-act', { type: 'block', guestId: '<b>' }), false);
  assert.equal(ok('jam-start', { fromPlayer: true }), true);
  assert.equal(ok('jam-add', { trackId: 'a'.repeat(32), playNow: false }), true);
  assert.equal(ok('jam-add', { trackId: '../x' }), false);
  assert.equal(ok('jam-pick', { q: 'x'.repeat(81) }), false);
  const { server, port, cfg } = await setup('music-send');
  try {
    const st = async (body) => (await request(port, 'POST', '/api/cmd', { body })).status;
    assert.equal(await st({ name: 'music-home' }), 200, 'Musik + Schicken darf Musik');
    assert.equal(await st({ name: 'film' }), 200);
    assert.equal(await st({ name: 'jam' }), 200);
    assert.equal((await request(port, 'GET', '/trick?w=320&i=0')).status, 200);
    assert.equal((await request(port, 'GET', '/trick?w=320&i=1')).status, 404);
    assert.equal((await request(port, 'GET', '/trick?w=abc&i=0')).status, 400);
    cfg.mode = 'send';
    assert.equal(await st({ name: 'music-home' }), 403);
    assert.equal(await st({ name: 'music-list', arg: { kind: 'albums' } }), 403);
    assert.equal(await st({ name: 'music-pin', arg: { id: 'nd-p1', on: true } }), 403);
    assert.equal(await st({ name: 'alarms' }), 403);
    assert.equal(await st({ name: 'jam-stop' }), 403);
    assert.equal((await request(port, 'GET', '/trick?w=320&i=0')).status, 403);
  } finally { await server.stop(); }
});
