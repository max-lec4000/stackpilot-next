'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { Navidrome, NavidromeError, ndTrack, wrap, raw, isNd } = require('./navidrome');
const { MusicProfiles } = require('./music-profiles');

/** Antwort wie fetch (json/text/status). */
const reply = (body, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[k.toLowerCase()] || null },
  json: async () => body, text: async () => JSON.stringify(body),
});
const subOk = (x) => reply({ 'subsonic-response': { status: 'ok', ...x } });

test('IDs: Präfix nd- und zurück', () => {
  assert.equal(wrap('abc'), 'nd-abc');
  assert.equal(raw('nd-abc'), 'abc');
  assert.equal(raw('abc'), 'abc');
  assert.ok(isNd('nd-x'));
  assert.ok(!isNd('0123456789abcdef'));
  assert.equal(wrap(null), null);
});

test('restUrl: Prüfsumme statt Passwort, ID-Parameter ohne Präfix (auch Listen)', () => {
  const nd = new Navidrome({ url: 'http://nd:4533/', user: 'max', password: 'geheim' });
  const u = new URL(nd.restUrl('createPlaylist', { name: 'X', songId: ['nd-a1', 'nd-b2'], playlistId: 'nd-p' }));
  assert.equal(u.origin + u.pathname, 'http://nd:4533/rest/createPlaylist');
  assert.deepEqual(u.searchParams.getAll('songId'), ['a1', 'b2']);
  assert.equal(u.searchParams.get('playlistId'), 'p');
  assert.equal(u.searchParams.get('name'), 'X');
  assert.equal(u.searchParams.get('u'), 'max');
  assert.ok(!u.toString().includes('geheim'));
  const salt = u.searchParams.get('s');
  assert.equal(u.searchParams.get('t'), crypto.createHash('md5').update('geheim' + salt).digest('hex'));
});

test('setPlaylistTracks: auch lange Playlists werden ganz ersetzt, obwohl Navidrome nach jedem Löschen neu nummeriert', async () => {
  let list = Array.from({ length: 443 }, (_, i) => `alt${i}`);
  const nd = new Navidrome({ url: 'http://nd', user: 'max', password: 'x' });
  nd.api = async (method, p, body) => {
    if (method === 'GET') return list.map((mediaFileId, i) => ({ id: String(i + 1), mediaFileId }));
    if (method === 'DELETE') { const pos = new Set(new URLSearchParams(p.split('?')[1]).getAll('id').map(Number)); list = list.filter((_, i) => !pos.has(i + 1)); }
    if (method === 'POST') list.push(...body.ids);
    return null;
  };
  const neu = Array.from({ length: 450 }, (_, i) => `n${i}`);
  await nd.setPlaylistTracks('nd-p', neu.map(wrap));
  assert.deepEqual(list, neu);
});

test('sub: falsches Passwort → verständlicher Fehler mit Code', async () => {
  const nd = new Navidrome({ url: 'http://nd', user: 'max', password: 'x',
    fetchImpl: async () => reply({ 'subsonic-response': { status: 'failed', error: { code: 40, message: 'Wrong username or password' } } }) });
  await assert.rejects(nd.ping(), (e) => e instanceof NavidromeError && e.code === 40 && /Name oder Passwort falsch/.test(e.message));
});

test('ndTrack: IDs mit Präfix, Cover-ID roh, Standardwerte', () => {
  const t = ndTrack({ id: 'm1', title: 'Lied', artist: 'A', artistId: 'ar1', albumId: 'al1', album: 'Alb', duration: 200, year: 1999, genre: 'Rock', starred: '2026-01-01' });
  assert.equal(t.id, 'nd-m1');
  assert.equal(t.albumId, 'nd-al1');
  assert.equal(t.artistId, 'nd-ar1');
  assert.equal(t.cover, 'al-al1');
  assert.equal(t.starred, true);
  assert.equal(t.disc, 1);
});

test('api: meldet sich an und versucht es nach 401 einmal neu', async () => {
  const calls = [];
  let logins = 0;
  const nd = new Navidrome({ url: 'http://nd', user: 'max', password: 'pw', fetchImpl: async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url.replace('http://nd', '')}`);
    if (url.endsWith('/auth/login')) { logins++; return reply({ token: `jwt${logins}`, id: 'u1', isAdmin: true, name: 'Max' }); }
    if (opts.headers?.['x-nd-authorization'] === 'Bearer jwt1') return reply({}, { status: 401 });
    return reply([{ id: 'p1', name: 'L', ownerId: 'u1', ownerName: 'max' }]);
  } });
  const list = await nd.allPlaylists();
  assert.equal(logins, 2);
  assert.equal(list[0].id, 'nd-p1');
  assert.equal(list[0].ownerId, 'nd-u1');
  assert.ok(calls.filter((c) => c.startsWith('GET /api/playlist')).length === 2);
});

test('savePlaylist: neu mit Besitzer → POST, dann PUT mit rohem ownerId', async () => {
  const seen = [];
  const nd = new Navidrome({ url: 'http://nd', user: 'admin', password: 'pw', fetchImpl: async (url, opts = {}) => {
    if (url.endsWith('/auth/login')) return reply({ token: 'j', id: 'a', isAdmin: true });
    seen.push({ method: opts.method, path: url.replace('http://nd', ''), body: opts.body ? JSON.parse(opts.body) : null });
    return reply(opts.method === 'POST' ? { id: 'new1' } : {});
  } });
  const id = await nd.savePlaylist({ name: 'Mix', comment: 'couchdeck:share:x', ownerId: 'nd-u2' });
  assert.equal(id, 'nd-new1');
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['POST /api/playlist', 'PUT /api/playlist/new1']);
  assert.equal(seen[1].body.ownerId, 'u2');
  assert.equal(seen[1].body.comment, 'couchdeck:share:x');
});

test('lyrics: synchronisierter Text bevorzugt, Zeiten in Sekunden', async () => {
  const nd = new Navidrome({ url: 'http://nd', user: 'm', password: 'p', fetchImpl: async () => subOk({ lyricsList: { structuredLyrics: [
    { synced: false, line: [{ value: 'a' }] }, { synced: true, line: [{ start: 1500, value: 'eins' }, { start: 4000, value: 'zwei' }] }] } }) });
  const l = await nd.lyrics('nd-m1');
  assert.equal(l.synced, true);
  assert.deepEqual(l.lines, [{ at: 1.5, text: 'eins' }, { at: 4, text: 'zwei' }]);
});

// ---------- Profile ----------

function fakeConfig(initial = {}) {
  let cur = { navidrome: { url: 'http://nd', profiles: [], active: null, shares: {} }, ...initial };
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return o; };
  return { get: () => cur, update: (p) => { cur = merge(cur, p); return cur; } };
}
const fakeClient = (users) => (o) => ({
  url: o.url, user: o.user,
  async login() { const u = users[o.user]; if (!u || u.password !== o.password) throw new NavidromeError('Navidrome: Name oder Passwort falsch', 40); return { id: u.id, isAdmin: !!u.isAdmin, name: u.name }; },
  async ping() { return true; },
});

test('Profile: anlegen prüft die Anmeldung, Passwort nie in der öffentlichen Liste', async () => {
  const config = fakeConfig();
  const profiles = new MusicProfiles({ config, makeClient: fakeClient({ max: { password: 'a', id: 'u1', isAdmin: true, name: 'Max' }, flo: { password: 'b', id: 'u2' } }) });
  assert.equal(profiles.enabled, false);
  await assert.rejects(profiles.add({ user: 'max', password: 'falsch' }), /Passwort falsch/);
  const list = await profiles.add({ user: 'max', password: 'a' });
  assert.equal(profiles.enabled, true);
  assert.equal(list[0].name, 'Max');
  assert.equal(list[0].isAdmin, true);
  assert.equal(list[0].active, true);
  assert.ok(!JSON.stringify(list).includes('"a"'));
  await assert.rejects(profiles.add({ user: 'MAX', password: 'a' }), /schon ein Profil/);
  await profiles.add({ name: 'Flo', user: 'flo', password: 'b' });
  assert.equal(profiles.active().user, 'max'); // erstes Profil bleibt aktiv
  const flo = profiles.list().find((p) => p.user === 'flo');
  profiles.setActive(flo.id);
  assert.equal(profiles.active().user, 'flo');
  assert.equal(profiles.client().user, 'flo');
  assert.equal(profiles.adminClient().user, 'max');
  profiles.remove(flo.id);
  assert.equal(profiles.active().user, 'max');
  assert.throws(() => profiles.setActive('gibtsnicht'), /Unbekanntes Profil/);
});

test('Profile: ohne Navidrome-Adresse kein Anlegen', async () => {
  const profiles = new MusicProfiles({ config: fakeConfig({ navidrome: { url: null, profiles: [] } }), makeClient: fakeClient({}) });
  await assert.rejects(profiles.add({ user: 'x', password: 'y' }), /Adresse fehlt/);
});

test('login: bei 429 warten und erneut versuchen', async () => {
  let n = 0; const waited = [];
  const nd = new Navidrome({ url: 'http://nd', user: 'm', password: 'p', wait: async (ms) => { waited.push(ms); },
    fetchImpl: async () => (++n < 3 ? reply({}, { status: 429, headers: { 'retry-after': '12' } }) : reply({ token: 't', id: 'u', isAdmin: false })) });
  const me = await nd.login();
  assert.equal(me.id, 'u');
  assert.deepEqual(waited, [12000, 12000]);
});

test('ensureLogin: gleichzeitige Anfragen melden sich nur einmal an', async () => {
  let logins = 0;
  const nd = new Navidrome({ url: 'http://nd', user: 'm', password: 'p', fetchImpl: async (url) => {
    if (url.endsWith('/auth/login')) { logins++; await new Promise((r) => setTimeout(r, 5)); return reply({ token: 't', id: 'u' }); }
    return reply([]);
  } });
  await Promise.all([nd.users(), nd.users(), nd.allPlaylists()]);
  assert.equal(logins, 1);
});
