'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { Jam } = require('./jam');
const { JamServer, isAllowedAddress, guestAddresses, parseIp, inCidr } = require('./jam-server');

const IFACES = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, cidr: '127.0.0.1/8' }],
  eth0: [
    { address: '192.168.1.20', family: 'IPv4', internal: false, cidr: '192.168.1.20/24' },
    { address: '2001:db8:1234:5600::20', family: 'IPv6', internal: false, cidr: '2001:db8:1234:5600::20/64' },
  ],
  docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false, cidr: '172.17.0.1/16' }],
  tailscale0: [{ address: '100.64.0.2', family: 'IPv4', internal: false, cidr: '100.64.0.2/32' }],
};

test('Adressfilter: Heimnetz, Tailnet und eigenes IPv6-Netz ja, Internet nein', () => {
  for (const ok of ['127.0.0.1', '::1', '192.168.1.31', '::ffff:192.168.1.31', '10.1.2.3', '172.20.0.5', '100.64.12.34',
    'fd7a:115c:a1e0::1234', 'fe80::1%eth0', '2001:db8:1234:5600::abcd']) assert.equal(isAllowedAddress(ok, IFACES), true, ok);
  for (const bad of ['8.8.8.8', '::ffff:8.8.8.8', '2001:db8:1234:5601::1', '2001:4860:4860::8888', '100.128.0.1', 'kaputt', '', undefined])
    assert.equal(isAllowedAddress(bad, IFACES), false, String(bad));
});

test('IP-Zerlegung und Netze', () => {
  assert.deepEqual(parseIp('::'), { v: 6, n: 0n });
  assert.equal(parseIp('1::2::3'), null);
  assert.equal(parseIp('256.1.1.1'), null);
  assert.equal(inCidr(parseIp('::ffff:10.0.0.1'), '10.0.0.0/8'), true);
  assert.equal(inCidr(parseIp('64:ff9b::1.2.3.4'), '64:ff9b::/96'), true);
});

test('Gast-Adressen: Heimnetz-IPv4 und Tailnet, keine Docker-Netze', () => {
  assert.deepEqual(guestAddresses(IFACES), { lan: '192.168.1.20', tailnet: '100.64.0.2' });
});

// ---------- Server ----------

const TRACKS = [1, 2, 3].map((n) => ({ kind: 'track', id: 't' + n, title: 'Lied ' + n, artist: 'Band', album: 'Platte', duration: 200, cover: 'alb', coverTag: 'x' }));
const source = {
  name: 'Test',
  search: async (q) => ({ tracks: TRACKS.filter((t) => t.title.toLowerCase().includes(String(q).toLowerCase())), albums: [{ kind: 'album', id: 'alb', title: 'Platte', cover: 'alb' }], artists: [] }),
  album: async () => ({ tracks: TRACKS }),
  artist: async () => ({ albums: [], tracks: [] }),
  cover: async (id) => (id === 'alb' ? { type: 'image/png', data: Buffer.from('png') } : null),
};

async function setup() {
  const jam = new Jam();
  const volumes = [];
  jam.start();
  const server = new JamServer({ jam, source, host: { setVolume: async (v) => volumes.push(v), extras: () => ({ volume: { volume: 30 } }) }, interfaces: () => IFACES });
  const port = await server.start(0);
  const base = `http://127.0.0.1:${port}/j/${jam.token}/`;
  const jar = {};
  async function req(path, { method = 'GET', body, cookie = 'a', headers = {} } = {}) {
    const res = await fetch(path.startsWith('http') ? path : base + path, {
      method, redirect: 'manual',
      headers: { ...(jar[cookie] ? { Cookie: jar[cookie] } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) jar[cookie] = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
  }
  return { jam, server, port, base, req, volumes, jar, close: () => server.stop() };
}

test('Falscher Schlüssel: nichts zu sehen; Seite mit Sicherheitsköpfen', async () => {
  const s = await setup();
  try {
    const wrong = await s.req(`http://127.0.0.1:${s.port}/j/${'A'.repeat(22)}/api/state`);
    assert.equal(wrong.status, 404);
    assert.equal((await s.req(`http://127.0.0.1:${s.port}/`)).status, 404);
    const page = await s.req('');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    const noSlash = await s.req(s.base.slice(0, -1));
    assert.equal(noSlash.status, 302);
  } finally { await s.close(); }
});

test('Beitreten, suchen, anhängen, verschieben, löschen, rückgängig, überspringen', async () => {
  const s = await setup();
  try {
    let st = await s.req('api/state');
    assert.equal(st.body.state.needsName, true);
    assert.equal((await s.req('api/search?q=lied')).status, 403); // erst Namen eingeben
    const j = await s.req('api/join', { method: 'POST', body: { name: 'Anna' } });
    assert.equal(j.status, 200);
    assert.match(j.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    assert.equal(j.body.state.you.name, 'Anna');
    await s.req('api/join', { method: 'POST', body: { name: 'Ben' }, cookie: 'b' });

    const found = await s.req('api/search?q=lied');
    assert.equal(found.body.tracks.length, 3);
    assert.equal(found.body.tracks[0].coverTag, undefined);
    // Unbekannte ID (nicht aus der Suche) wird abgelehnt
    assert.equal((await s.req('api/action', { method: 'POST', body: { type: 'add', trackId: 'geheim' } })).status, 400);
    for (const id of ['t1', 't2', 't3']) await s.req('api/action', { method: 'POST', body: { type: 'add', trackId: id } });
    st = (await s.req('api/state', { cookie: 'b' })).body.state;
    assert.equal(st.current.title, 'Lied 1');
    assert.deepEqual(st.queue.map((e) => e.title), ['Lied 2', 'Lied 3']);
    assert.equal(st.queue[0].by, 'Anna');

    // Ben schiebt Annas Lied 3 nach vorne
    let r = await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'move', entryId: st.queue[1].id, to: 0, version: st.version } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.state.queue.map((e) => e.title), ['Lied 3', 'Lied 2']);
    // Veralteter Stand → 409 mit aktuellem Zustand
    r = await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'move', entryId: st.queue[1].id, to: 1, version: st.version } });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'stale');
    assert.ok(r.body.state.queue);

    r = await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'remove', entryId: r.body.state.queue[0].id } });
    assert.ok(r.body.undo);
    r = await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'undo', undo: r.body.undo } });
    assert.equal(r.body.state.queue.length, 2);

    const cur = r.body.state.current.id;
    await s.req('api/action', { method: 'POST', body: { type: 'skip', entryId: cur } });
    r = await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'skip', entryId: cur } });
    assert.equal(r.status, 409); // Doppeltipp überspringt nicht zwei Songs
    assert.equal(r.body.state.current.title, 'Lied 3');

    r = await s.req('api/action', { method: 'POST', body: { type: 'volume', value: 100 } });
    assert.equal(r.body.volume, 70);
    assert.deepEqual(s.volumes, [70]);
  } finally { await s.close(); }
});

test('Cover nur für bekannte IDs; Album nur aus Ergebnissen', async () => {
  const s = await setup();
  try {
    await s.req('api/join', { method: 'POST', body: { name: 'Anna' } });
    assert.equal((await s.req('cover/alb')).status, 404);
    assert.equal((await s.req('api/album?id=alb')).status, 404);
    await s.req('api/search?q=lied');
    const c = await s.req('cover/alb');
    assert.equal(c.status, 200);
    assert.equal(c.headers.get('content-type'), 'image/png');
    assert.equal((await s.req('api/album?id=alb')).body.tracks.length, 3);
  } finally { await s.close(); }
});

test('Fremde Herkunft, falscher Inhaltstyp und zu große Anfragen werden abgelehnt', async () => {
  const s = await setup();
  try {
    const evil = await s.req('api/join', { method: 'POST', body: { name: 'X' }, headers: { Origin: 'http://boese.example' } });
    assert.equal(evil.status, 403);
    const form = await fetch(s.base + 'api/join', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"name":"X"}' });
    assert.equal(form.status, 415);
    const big = await fetch(s.base + 'api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(10000) }) }).catch(() => ({ status: 'abgebrochen' }));
    assert.ok(big.status === 400 || big.status === 'abgebrochen');
  } finally { await s.close(); }
});

test('Sperre: Gast fliegt aus dem Live-Strom und kann nichts mehr', async () => {
  const s = await setup();
  try {
    await s.req('api/join', { method: 'POST', body: { name: 'Anna' }, cookie: 'b' });
    const guestId = [...s.jam.guests.keys()][0];
    const events = [];
    const done = new Promise((resolve) => {
      http.get(s.base + 'api/events', { headers: { Cookie: s.jar.b } }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (d) => events.push(d));
        res.on('end', resolve);
      });
    });
    await new Promise((r) => setTimeout(r, 100));
    s.jam.block(guestId);
    await done;
    const last = JSON.parse(events.join('').trim().split('\n\n').at(-1).split('data: ')[1]);
    assert.equal(last.you.blocked, true);
    await s.req('api/search?q=lied', { cookie: 'b' });
    assert.equal((await s.req('api/action', { method: 'POST', cookie: 'b', body: { type: 'skip' } })).status, 403);
    // Neu beitreten mit derselben Kennung hilft nicht
    assert.equal((await s.req('api/join', { method: 'POST', body: { name: 'Anna2' }, cookie: 'b' })).status, 403);
  } finally { await s.close(); }
});

test('Neuer Link: alter Link ungültig, Warteschlange bleibt', async () => {
  const s = await setup();
  try {
    await s.req('api/join', { method: 'POST', body: { name: 'Anna' } });
    await s.req('api/search?q=lied');
    await s.req('api/action', { method: 'POST', body: { type: 'add', trackId: 't1' } });
    await s.req('api/action', { method: 'POST', body: { type: 'add', trackId: 't2' } });
    s.jam.rotate();
    assert.equal((await s.req('api/state')).status, 404);
    assert.equal(s.jam.snapshot('host').queue[0].by, 'Anna');
  } finally { await s.close(); }
});

test('Aus dem Internet: abgelehnt, bevor der Schlüssel geprüft wird', async () => {
  const jam = new Jam(); jam.start();
  const server = new JamServer({ jam, source, host: { setVolume: async () => {} }, interfaces: () => ({}) });
  // Filter direkt prüfen: ohne passende Schnittstelle zählt nur der feste private Bereich
  assert.equal(isAllowedAddress('203.0.113.9', {}), false);
  const port = await server.start(0);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/j/${jam.token}/api/state`);
    assert.equal(res.status, 200); // 127.0.0.1 ist erlaubt
  } finally { await server.stop(); }
});
