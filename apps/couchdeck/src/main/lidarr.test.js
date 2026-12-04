'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Lidarr, mostCommon } = require('./lidarr');

const A1 = '11111111-1111-1111-1111-111111111111'; // nicht in Lidarr, Künstler neu
const A2 = '22222222-2222-2222-2222-222222222222'; // in Lidarr, nicht überwacht
const A3 = '33333333-3333-3333-3333-333333333333'; // schon da
const A4 = '44444444-4444-4444-4444-444444444444'; // nicht in Lidarr, Künstler bekannt
const ART_NEW = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ART_KNOWN = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function fakeLidarr() {
  const calls = [];
  const local = {
    [A2]: { id: 12, foreignAlbumId: A2, title: 'Zwei', monitored: false, statistics: { totalTrackCount: 10, trackFileCount: 0 }, artist: { artistName: 'Bekannt' } },
    [A3]: { id: 13, foreignAlbumId: A3, title: 'Drei', monitored: true, statistics: { totalTrackCount: 8, trackFileCount: 8 }, artist: { artistName: 'Bekannt' } },
  };
  const lookup = [
    { foreignAlbumId: A1, title: 'Eins', releaseDate: '2001-05-01T00:00:00Z', albumType: 'Album', images: [{ coverType: 'cover', remoteUrl: 'https://coverartarchive.org/x.jpg' }], artist: { foreignArtistId: ART_NEW, artistName: 'Neu' } },
    { foreignAlbumId: A2, title: 'Zwei', artist: { foreignArtistId: ART_KNOWN, artistName: 'Bekannt' }, images: [{ coverType: 'cover', remoteUrl: 'http://unsicher/x.jpg' }] },
    { foreignAlbumId: A3, title: 'Drei', artist: { foreignArtistId: ART_KNOWN, artistName: 'Bekannt' } },
    { foreignAlbumId: A4, title: 'Vier', artist: { foreignArtistId: ART_KNOWN, artistName: 'Bekannt' } },
    { foreignAlbumId: 'kaputt', title: 'ohne MBID' },
  ];
  const artists = [
    { id: 5, foreignArtistId: ART_KNOWN, artistName: 'Bekannt', qualityProfileId: 2, metadataProfileId: 3, rootFolderPath: '/music' },
    { id: 6, foreignArtistId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', qualityProfileId: 2, metadataProfileId: 3, rootFolderPath: '/music' },
    { id: 7, foreignArtistId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', qualityProfileId: 9, metadataProfileId: 3, rootFolderPath: '/anders' },
  ];
  const fetchFn = async (url, opt) => {
    const u = new URL(url);
    const body = opt.body ? JSON.parse(opt.body) : null;
    calls.push({ method: opt.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, key: opt.headers['X-Api-Key'] });
    const json = (d, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(d) });
    if (opt.headers['X-Api-Key'] !== 'geheim') return json({ message: 'nein' }, 401);
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/album/lookup') {
      const t = u.searchParams.get('term');
      return json(t.startsWith('lidarr:') ? lookup.filter((a) => a.foreignAlbumId === t.slice(7)) : lookup);
    }
    if (p === '/album' && opt.method === 'GET') return json(local[u.searchParams.get('foreignAlbumId')] ? [local[u.searchParams.get('foreignAlbumId')]] : []);
    if (p === '/album' && opt.method === 'POST') return json({ ...body, id: 99 }, 201);
    if (p === '/album/monitor') return json(null, 202);
    if (p === '/command') return json({ id: 1 }, 201);
    if (p === '/artist') return json(artists);
    if (p === '/queue') return json({ records: [{ album: { foreignAlbumId: A1 } }] });
    if (p === '/system/status') return json({ version: '2.9' });
    return json({ message: 'unbekannt' }, 404);
  };
  return { calls, fetchFn };
}

function setup({ key = 'geheim' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-lidarr-'));
  const file = path.join(dir, 'lidarr.json');
  if (key) fs.writeFileSync(file, JSON.stringify({ url: 'http://lidarr.test:8686/', apiKey: key }));
  const f = fakeLidarr();
  const l = new Lidarr({ fetchFn: f.fetchFn, file, wishFile: path.join(dir, 'w.json'), integration: () => null, env: {} });
  return { l, ...f, dir };
}

test('mostCommon nimmt den häufigsten Wert', () => {
  assert.equal(mostCommon([2, 2, 9, null, '']), 2);
  assert.equal(mostCommon([]), null);
});

test('ohne Schlüssel: nicht verbunden, keine Anfrage', async () => {
  const { l, calls } = setup({ key: null });
  assert.equal(l.configured, false);
  assert.deepEqual(await l.status(), { configured: false });
  await assert.rejects(l.lookup('abc'), /nicht mit Couchdeck verbunden/);
  assert.equal(calls.length, 0);
});

test('falscher Schlüssel → verständlicher Fehler', async () => {
  const { l } = setup({ key: 'falsch' });
  await assert.rejects(l.lookup('abc'), /lehnt den Schlüssel ab/);
});

test('Suche: nur gültige MBIDs, Stand je Album, nur https-Bilder', async () => {
  const { l, calls } = setup();
  const r = await l.lookup('  test  ');
  assert.deepEqual(r.map((a) => [a.id, a.state]), [[A1, null], [A2, 'off'], [A3, 'have'], [A4, null]]);
  assert.equal(r[0].cover, 'https://coverartarchive.org/x.jpg');
  assert.equal(r[0].year, 2001);
  assert.equal(r[1].cover, null);
  assert.equal(calls[0].query.term, 'test');
  assert.ok(calls.every((c) => c.key === 'geheim'));
  assert.deepEqual(await l.lookup('x'), []);
});

test('Wunsch: neuer Künstler mit Vorgaben der meisten, nichts weiter überwacht', async () => {
  const { l, calls } = setup();
  const r = await l.want(A1, { from: 'iPad' });
  assert.equal(r.state, 'searching');
  const post = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/album');
  assert.equal(post.body.foreignAlbumId, A1);
  assert.equal(post.body.monitored, true);
  assert.deepEqual(post.body.addOptions, { searchForNewAlbum: true });
  assert.equal(post.body.artist.qualityProfileId, 2);
  assert.equal(post.body.artist.metadataProfileId, 3);
  assert.equal(post.body.artist.rootFolderPath, '/music');
  assert.equal(post.body.artist.monitorNewItems, 'none');
  assert.deepEqual(post.body.artist.addOptions, { monitor: 'none', searchForMissingAlbums: false });
  assert.equal(post.body.artistId, undefined);
});

test('Wunsch: bekannter Künstler → Album an den vorhandenen Künstler', async () => {
  const { l, calls } = setup();
  await l.want(A4);
  const post = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/album');
  assert.equal(post.body.artistId, 5);
  assert.equal(post.body.artist.id, 5);
});

test('Wunsch: vorhanden, nicht überwacht → überwachen und suchen; schon da → nichts', async () => {
  const { l, calls } = setup();
  const r = await l.want(A2);
  assert.equal(r.state, 'searching');
  assert.deepEqual(calls.find((c) => c.path === '/api/v1/album/monitor').body, { albumIds: [12], monitored: true });
  assert.deepEqual(calls.find((c) => c.path === '/api/v1/command').body, { name: 'AlbumSearch', albumIds: [12] });
  const n = calls.length;
  const have = await l.want(A3);
  assert.equal(have.state, 'have');
  assert.ok(calls.slice(n).every((c) => c.method === 'GET'));
  await assert.rejects(l.want('../../system'), /Unbekanntes Album/);
});

test('Wünsche: gemerkt (600), mit Stand aus Lidarr und Warteschlange', async () => {
  const { l, dir } = setup();
  await l.want(A1, { from: 'iPad' });
  await l.want(A2, { from: 'Laptop' });
  assert.equal(fs.statSync(path.join(dir, 'w.json')).mode & 0o777, 0o600);
  const w = await l.wishes();
  assert.deepEqual(w.map((x) => [x.id, x.state, x.from]), [[A2, 'off', 'Laptop'], [A1, 'loading', 'iPad']]);
  assert.ok(!JSON.stringify(w).includes('geheim'));
});
