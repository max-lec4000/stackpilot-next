'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store, createServer, toEntry, summary, isPrivate } = require('./hoerprotokoll');

const NOW = Date.parse('2026-12-03T12:00:00Z');
async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoer-'));
  const store = new Store(dir);
  const max = store.addUser('Max'); const flo = store.addUser('flo');
  const srv = createServer({ store, now: () => NOW });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const base = `http://127.0.0.1:${port}/1/`;
  const req = (p, token, body) => fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Token ${token}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
  return { dir, store, max, flo, req, close: () => srv.close() };
}
const listen = (track, at, extra = {}) => ({ listened_at: at, track_metadata: { artist_name: 'Epica', track_name: track, release_name: 'Ωmega',
  additional_info: { duration_ms: 241000, tracknumber: 3, recording_mbid: 'rec-1', artist_mbids: ['a-1'], release_mbid: 'rel-1', submission_client: 'Navidrome', ...extra } } });

test('Token prüfen wie ListenBrainz (Navidrome prüft beim Eintragen)', async () => {
  const s = await setup();
  try {
    assert.deepEqual((await s.req('validate-token', s.max)).body, { code: 200, message: 'Token valid.', valid: true, user_name: 'max' });
    assert.equal((await s.req('validate-token', 'falsch')).body.valid, false);
    assert.equal((await s.req('validate-token')).body.valid, false);
  } finally { s.close(); }
});

test('Wiedergaben je Nutzer getrennt, je Monat eine Datei, „läuft gerade“ wird nicht gespeichert', async () => {
  const s = await setup();
  try {
    const nov = Date.parse('2026-11-30T23:00:00Z') / 1000; const dec = Date.parse('2026-12-01T08:00:00Z') / 1000;
    assert.deepEqual((await s.req('submit-listens', s.max, { listen_type: 'single', payload: [listen('Kingdom of Heaven', nov)] })).body, { status: 'ok' });
    await s.req('submit-listens', s.max, { listen_type: 'import', payload: [listen('Code of Life', dec), listen('Twilight Reverie', dec + 300)] });
    await s.req('submit-listens', s.flo, { listen_type: 'single', payload: [listen('Andere', dec)] });
    await s.req('submit-listens', s.max, { listen_type: 'playing_now', payload: [listen('Läuft', dec)] });
    const maxListens = [...s.store.listens('max')];
    assert.deepEqual(maxListens.map((e) => e.track), ['Kingdom of Heaven', 'Code of Life', 'Twilight Reverie']);
    assert.deepEqual(fs.readdirSync(path.join(s.dir, 'wiedergaben', 'max')).sort(), ['2026-11.jsonl', '2026-12.jsonl']);
    assert.deepEqual([...s.store.listens('flo')].map((e) => e.track), ['Andere']);
    const e = maxListens[0];
    assert.equal(e.user, 'max'); assert.equal(e.durationMs, 241000); assert.equal(e.recordingMbid, 'rec-1'); assert.equal(e.client, 'Navidrome');
    assert.equal(fs.statSync(path.join(s.dir, 'wiedergaben', 'max', '2026-12.jsonl')).mode & 0o777, 0o600);
    assert.match(summary(s.store)[0], /^max: 3 Wiedergaben.*Epica \(3\)/);
  } finally { s.close(); }
});

test('Ohne gültigen Token, kaputte oder zu große Daten: abgelehnt, nichts gespeichert', async () => {
  const s = await setup();
  try {
    assert.equal((await s.req('submit-listens', 'falsch', { listen_type: 'single', payload: [listen('x', 1)] })).status, 401);
    assert.equal((await s.req('submit-listens', s.max, { listen_type: 'quatsch', payload: [] })).status, 400);
    const huge = { listen_type: 'single', payload: Array.from({ length: 2000 }, (_, i) => listen('x'.repeat(200) + i, 1764576000)) };
    const r = await s.req('submit-listens', s.max, huge).catch(() => ({ status: 'abgebrochen' }));
    assert.ok(r.status === 413 || r.status === 'abgebrochen', String(r.status));
    assert.deepEqual([...s.store.listens('max')], []);
    // ohne Titel/Künstler wird nichts gespeichert, Felder begrenzt
    assert.equal(toEntry({ track_metadata: { track_name: '', artist_name: 'x' } }, { user: 'max', now: NOW }), null);
    const e = toEntry({ listened_at: 5, track_metadata: { track_name: 'a'.repeat(900), artist_name: 'b' } }, { user: 'max', now: NOW, source: 'test' });
    assert.equal(e.track.length, 500); assert.equal(e.at, NOW / 1000, 'unplausible Zeit → Empfangszeit'); assert.equal(e.client, 'test');
  } finally { s.close(); }
});

test('Nutzerverwaltung: Token nur als Prüfsumme, Namen geprüft, Entfernen behält Daten', async () => {
  const s = await setup();
  try {
    const raw = fs.readFileSync(path.join(s.dir, 'nutzer.json'), 'utf8');
    assert.ok(!raw.includes(s.max) && !raw.includes(s.flo), 'kein Klartext-Token');
    assert.throws(() => s.store.addUser('max'), /gibt es schon/);
    assert.throws(() => s.store.addUser('../böse'), /Name/);
    await s.req('submit-listens', s.flo, { listen_type: 'single', payload: [listen('Bleibt', 1764576000)] });
    s.store.removeUser('flo');
    assert.equal(s.store.userFor(s.flo), null);
    assert.equal([...s.store.listens('flo')].length, 1);
  } finally { s.close(); }
});

test('Nur aus privaten Netzen erreichbar', () => {
  for (const a of ['127.0.0.1', '::ffff:192.168.1.20', '10.0.0.2', '172.17.0.1', '100.64.0.2', '::1', 'fd7a:115c:a1e0::1']) assert.equal(isPrivate(a), true, a);
  for (const a of ['8.8.8.8', '::ffff:1.1.1.1', '2001:4860::1', '', undefined]) assert.equal(isPrivate(a), false, String(a));
});
