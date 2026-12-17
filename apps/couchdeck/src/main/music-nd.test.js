'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NavidromeMusic, spreadArtists } = require('./music-nd');
const { capArtists, weightedPick, computeDailyMixes, writeDailyMixes, syncShares, smartDefinitions, ensureSmart } = require('./music-mixer');
const { review, periods } = require('./rueckblick');
const { parseLrc, lrclib } = require('./lyrics');

const track = (id, artist, extra = {}) => ({ kind: 'track', id: `nd-${id}`, title: `T${id}`, artist, genre: 'Rock', year: 1990, playCount: 0, ...extra });

// ---------- Radio, Reihenfolge, Titel ----------

test('spreadArtists: derselbe Künstler nicht direkt hintereinander, wenn es anders geht', () => {
  const list = [];
  for (let i = 0; i < 6; i++) list.push(track(`a${i}`, 'A'), track(`b${i}`, 'B'), track(`c${i}`, 'C'));
  for (let run = 0; run < 20; run++) {
    const out = spreadArtists(list, 2);
    assert.equal(out.length, list.length);
    for (let i = 1; i < out.length; i++) assert.notEqual(out[i].artist, out[i - 1].artist);
  }
});

function fakeNd() {
  const lib = [];
  for (let i = 0; i < 40; i++) lib.push(track(`r${i}`, `K${i % 8}`, { genre: i < 30 ? 'Rock' : 'Jazz', year: 1985 + (i % 10), artistId: `nd-k${i % 8}` }));
  return {
    lib,
    song: async (id) => lib.find((t) => t.id === id) || {},
    album: async () => ({ album: {}, tracks: lib.slice(0, 5) }),
    artist: async (id) => ({ artist: { id }, albums: [], tracks: lib.filter((t) => t.artistId === id) }),
    genreTracks: async (g) => lib.filter((t) => t.genre === g),
    randomTracks: async ({ size = 10, fromYear, toYear } = {}) => lib.filter((t) => !fromYear || (t.year >= fromYear && t.year <= toYear)).slice(0, size),
    similar: async () => lib.slice(10, 15),
  };
}

test('Radio ab Titel: ohne Startitel und Ausgeschlossenes, Anzahl stimmt', async () => {
  const nd = fakeNd();
  const music = new NavidromeMusic({ client: () => nd });
  const exclude = new Set(['nd-r1', 'nd-r2']);
  const out = await music.radio({ kind: 'track', id: 'nd-r0' }, { count: 20, exclude });
  assert.equal(out.length, 20);
  assert.ok(!out.some((t) => t.id === 'nd-r0' || exclude.has(t.id)));
  assert.equal(new Set(out.map((t) => t.id)).size, 20);
  // gemerkt für die Warteschlange
  assert.ok(music.meta.has(out[0].id));
});

test('Radio ohne Startpunkt: zufällig aus aller Musik', async () => {
  const music = new NavidromeMusic({ client: () => fakeNd() });
  const out = await music.radio(null, { count: 5 });
  assert.equal(out.length, 5);
});

test('allowedTracks: fehlender Titel bricht ab, außer lenient', async () => {
  const nd = fakeNd();
  const music = new NavidromeMusic({ client: () => nd });
  const ok = await music.allowedTracks(['nd-r3']);
  assert.equal(ok[0].title, 'Tr3');
  await assert.rejects(music.allowedTracks(['nd-r3', 'nd-weg']), /nicht verfügbar/);
  const soft = await music.allowedTracks(['nd-weg', 'nd-r4'], { lenient: true });
  assert.equal(soft[0], null);
  assert.equal(soft[1].id, 'nd-r4');
});

test('ohne Profil: verständlicher Fehler', async () => {
  const music = new NavidromeMusic({ client: () => null });
  await assert.rejects(music.playlists(), /Kein Musik-Profil/);
});

// ---------- Playlists, Suche, Kategorien ----------

function listNd() {
  const p = (id, title, comment = '') => ({ kind: 'playlist', id: `nd-${id}`, title, comment, owner: 'x' });
  const calls = [];
  return {
    calls,
    playlists: async () => [p('q1', 'Café Abend'), p('k1', 'Café Abend', 'couchdeck:share:q1'), p('k2', 'Sport 10'), p('k3', 'Sport 9'), p('d1', 'Tagesmix 1', 'couchdeck:daily:1'), p('s1', 'Rock Mix', 'couchdeck:smart:rock')],
    search: async (q, n) => { calls.push(n); return { albums: [{ kind: 'album', id: 'nd-a' }], artists: [], tracks: [track('1', 'A')] }; },
    albumList: async (type, o) => { calls.push([type, o.offset]); return Array.from({ length: o.size }, (_, i) => ({ kind: 'album', id: `nd-${type}${o.offset + i}` })); },
    artists: async () => { calls.push('artists'); return Array.from({ length: 70 }, (_, i) => ({ kind: 'artist', id: `nd-k${i}`, albumCount: i ? 1 : 0 })); },
    starred: async () => ({ albums: [], artists: [], tracks: [track('h', 'A')] }),
  };
}

test('Playlists: Vorlage einer eigenen Kopie fällt weg, Mixe getrennt, Zahlen richtig sortiert', async () => {
  const music = new NavidromeMusic({ client: () => listNd() });
  const r = await music.playlists();
  assert.deepEqual(r.own.map((p) => p.id), ['nd-k1', 'nd-k3', 'nd-k2']);
  assert.deepEqual([r.daily.length, r.smart.length], [1, 1]);
});

test('Suche: Playlists ohne Akzente und Großschreibung, einzelne Kategorien', async () => {
  const nd = listNd(); const music = new NavidromeMusic({ client: () => nd });
  const r = await music.find('abend CAFE');
  assert.deepEqual(r.playlists.map((p) => p.id), ['nd-k1']);
  assert.equal(r.albums.length, 1); assert.equal(r.tracks.length, 1);
  nd.calls.length = 0;
  assert.deepEqual((await music.find('sport', { kind: 'playlists' })).playlists.map((p) => p.title), ['Sport 9', 'Sport 10']);
  assert.equal(nd.calls.length, 0, 'Navidrome für Playlists nicht gefragt');
  const a = await music.find('cafe', { kind: 'albums' });
  assert.deepEqual([a.playlists.length, nd.calls[0].albums, nd.calls[0].songs], [0, 60, 0]);
  assert.deepEqual((await music.find('x')).albums, []);
});

test('Kategorien: seitenweise, Künstler nur mit Alben und nur einmal geholt', async () => {
  const nd = listNd(); const music = new NavidromeMusic({ client: () => nd });
  assert.deepEqual((await music.list({ kind: 'playlists' })).groups.map((g) => [g.title, g.items.length]), [['Deine Playlists', 3], ['Automatische Mixe', 2]]);
  const a = await music.list({ kind: 'albums', sort: 'az', offset: 60 });
  assert.deepEqual([a.items[0].id, a.more], ['nd-alphabeticalByName60', true]);
  const k1 = await music.list({ kind: 'artists' }); const k2 = await music.list({ kind: 'artists', offset: 60 });
  assert.deepEqual([k1.items.length, k1.more, k2.items.length, k2.more], [60, true, 9, false]);
  assert.equal(nd.calls.filter((c) => c === 'artists').length, 1);
  assert.equal((await music.list({ kind: 'tracks', sort: 'starred' })).items.length, 1);
  await assert.rejects(music.list({ kind: 'quatsch' }), /Unbekannte Liste/);
});

// ---------- Mixe ----------

test('capArtists und weightedPick', () => {
  const list = [...Array(10)].map((_, i) => track(`x${i}`, i < 7 ? 'A' : 'B', { playCount: i }));
  assert.equal(capArtists(list, 3).filter((t) => t.artist === 'A').length, 3);
  const pick = weightedPick(list, 5);
  assert.equal(pick.length, 5);
  assert.equal(new Set(pick.map((t) => t.id)).size, 5);
  assert.equal(weightedPick(list, 50).length, 10);
});

test('Smart-Playlists: feste Liste plus Jahrzehnte/Genres, Vorhandenes wird nur angepasst', async () => {
  const saved = []; const removed = [];
  const nd = {
    user: 'max',
    randomTracks: async ({ fromYear }) => (fromYear === 1990 ? [track('d', 'A')] : []),
    genres: async () => [{ name: 'Rock', songCount: 50 }, { name: 'Selten', songCount: 3 }],
    allPlaylists: async () => [
      { id: 'nd-s1', title: 'Deine Lieblinge', owner: 'max', comment: 'couchdeck:smart:lieblinge', rules: smartDefinitions()[0].rules },
      { id: 'nd-s2', title: 'Alt', owner: 'max', comment: 'couchdeck:smart:weg' },
      { id: 'nd-f', title: 'Fremd', owner: 'flo', comment: 'couchdeck:smart:nie' },
    ],
    savePlaylist: async (p) => { saved.push(p); return p.id || 'nd-neu'; },
    removePlaylist: async (id) => { removed.push(id); },
  };
  const r = await ensureSmart(nd);
  assert.equal(r.total, 5 + 1 + 1); // 5 feste + 90er + Rock
  assert.equal(r.created, 6); // Lieblinge gab es schon unverändert
  assert.equal(r.updated, 0);
  assert.deepEqual(removed, ['nd-s2']); // fremde Playlists bleiben unberührt
  assert.ok(saved.some((p) => p.comment === 'couchdeck:smart:jahre-1990' && p.name === '90er'));
  assert.ok(saved.some((p) => p.comment === 'couchdeck:smart:genre-rock'));
});

test('Tagesmixe: je Genre, keine Doppelten über Mixe, ersetzen und überzählige entfernen', async () => {
  const lib = [];
  for (let i = 0; i < 120; i++) lib.push(track(`m${i}`, `K${i % 15}`, { genre: i < 60 ? 'Rock' : 'Pop', genres: [i < 60 ? 'Rock' : 'Pop'], playCount: i % 4 === 0 ? 5 : 0 }));
  const nd = {
    user: 'max',
    songsBy: async () => lib.filter((t) => t.playCount > 0),
    genres: async () => [{ name: 'Rock', songCount: 60 }, { name: 'Pop', songCount: 60 }],
    genreTracks: async (g) => lib.filter((t) => t.genre === g),
  };
  const mixes = await computeDailyMixes(nd, { count: 5, size: 30 });
  assert.equal(mixes.length, 2);
  const all = mixes.flatMap((m) => m.tracks.map((t) => t.id));
  assert.equal(new Set(all).size, all.length);
  for (const m of mixes) assert.ok(m.tracks.every((t) => t.genre === m.genre));

  const written = []; const removed = [];
  const writer = {
    user: 'max',
    allPlaylists: async () => [{ id: 'nd-d1', owner: 'max', comment: 'couchdeck:daily:1' }, { id: 'nd-d4', owner: 'max', comment: 'couchdeck:daily:4' }],
    savePlaylist: async (p) => { written.push(p); return p.id || `nd-n${written.length}`; },
    setPlaylistTracks: async () => {},
    removePlaylist: async (id) => removed.push(id),
  };
  assert.equal(await writeDailyMixes(writer, mixes), 2);
  assert.equal(written[0].id, 'nd-d1');
  assert.match(written[0].name, /^Tagesmix 1 · /);
  assert.deepEqual(removed, ['nd-d4']);
});

test('Freigaben: Kopie für den Nutzer anlegen, abgewählte entfernen', async () => {
  const ops = [];
  const admin = {
    user: 'max',
    ensureLogin: async () => {},
    users: async () => [{ id: 'nd-u0', userName: 'media_admin' }, { id: 'nd-u1', userName: 'max' }, { id: 'nd-u2', userName: 'flo' }],
    allPlaylists: async () => [
      { id: 'nd-p1', title: 'Sommer', ownerId: 'nd-u1', path: '/music/Playlists/Spotify-Export/Sommer.m3u', comment: '' },
      { id: 'nd-p2', title: 'Eigen', ownerId: 'nd-u1', comment: '' },
      { id: 'nd-p3', title: 'Import', ownerId: 'nd-u0', path: '/music/Playlists/Spotify-Export/Import.m3u', comment: '' },
      { id: 'nd-p4', title: 'Fremd privat', ownerId: 'nd-u0', comment: '' },
      { id: 'nd-c9', title: 'Alt', ownerId: 'nd-u2', comment: 'couchdeck:share:p7' },
    ],
    playlistTrackRows: async () => [{ mediaFileId: 'a' }, { mediaFileId: 'b' }],
    savePlaylist: async (p) => { ops.push(['save', p.name, p.ownerId, p.comment]); return 'nd-new'; },
    setPlaylistTracks: async (id, ids) => ops.push(['tracks', id, ids.join(',')]),
    removePlaylist: async (id) => ops.push(['remove', id]),
  };
  const report = await syncShares(admin, { 'nd-u2': { folders: ['/music/Playlists/Spotify-Export'], playlists: [] } });
  assert.deepEqual(report, [{ user: 'flo', shared: 2, changed: 2, removed: 1 }]);
  assert.deepEqual(ops, [['save', 'Sommer', 'nd-u2', 'couchdeck:share:p1'], ['tracks', 'nd-new', 'a,b'],
    ['save', 'Import', 'nd-u2', 'couchdeck:share:p3'], ['tracks', 'nd-new', 'a,b'], ['remove', 'nd-c9']]);
  // Max bekommt die importierte Playlist von media_admin, aber keine Kopie seiner eigenen
  ops.length = 0;
  const r2 = await syncShares(admin, { 'nd-u1': { folders: ['/music/Playlists/Spotify-Export'], playlists: [] } });
  assert.deepEqual(r2.map((x) => [x.user, x.shared]), [['max', 1], ['flo', 0]]);
  assert.deepEqual(ops.filter((o) => o[0] === 'save').map((o) => o[1]), ['Import']);
});

// ---------- Rückblick ----------

test('Rückblick: Minuten, Top-Listen, Serie, neu entdeckt, Zeiträume', () => {
  const at = (d, h = 20) => new Date(2026, 10, d, h, 0, 0).getTime() / 1000; // November 2026, Ortszeit
  const listens = [
    { at: new Date(2025, 5, 1, 12).getTime() / 1000, track: 'Alt', artist: 'Früher', durationMs: 180000 },
    { at: at(1), track: 'A', artist: 'X', album: 'AX', durationMs: 240000 },
    { at: at(2), track: 'A', artist: 'X', album: 'AX', durationMs: 240000 },
    { at: at(3, 8), track: 'B', artist: 'Y', durationMs: 120000, client: 'Couchdeck' },
    { at: at(5), track: 'A', artist: 'X', album: 'AX' }, // ohne Dauer: 3,5 min
    { at: at(5), track: 'C', artist: 'Früher', durationMs: 60000 },
  ];
  const r = review(listens, { year: 2026, month: 11 });
  assert.equal(r.plays, 5);
  assert.equal(r.minutes, Math.round((240000 * 2 + 120000 + 210000 + 60000) / 60000));
  assert.equal(r.activeDays, 4);
  assert.deepEqual(r.streak, { days: 3, from: '2026-11-01', to: '2026-11-03' });
  assert.equal(r.topTracks[0].track, 'A');
  assert.equal(r.topTracks[0].plays, 3);
  assert.equal(r.topArtists[0].artist, 'X');
  assert.deepEqual(r.newArtists, { count: 2, examples: ['X', 'Y'] }); // „Früher“ kannte man schon
  assert.equal(r.peakHour, 20);
  assert.equal(r.months, null);
  const year = review(listens, { year: 2026 });
  assert.equal(year.months[10], 4 + 4 + 2 + 4 + 1); // Minuten je Wiedergabe gerundet
  assert.deepEqual(periods(listens), [{ year: 2026, months: [11] }, { year: 2025, months: [6] }]);
  assert.equal(review(listens, { year: 2026 }, { topN: 1 }).topTracks.length, 1);
});

// ---------- Liedtexte ----------

test('parseLrc: mehrere Zeitmarken je Zeile, sortiert, Bruchteile', () => {
  const lines = parseLrc('[ar:X]\n[00:12.50]Zwei\n[00:01.00][00:20.1]Refrain\n\n[01:02.50]Ende');
  assert.deepEqual(lines, [
    { at: 1, text: 'Refrain' }, { at: 12.5, text: 'Zwei' }, { at: 20.1, text: 'Refrain' }, { at: 62.5, text: 'Ende' }]);
});

test('LRCLIB: genaue Abfrage, sonst Suche mit passender Dauer', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(new URL(url).pathname);
    if (url.includes('/get?')) return { ok: false, status: 404, body: null, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => [
      { duration: 300, syncedLyrics: '[00:01.00]Falsch' },
      { duration: 201, plainLyrics: 'nur Text' },
      { duration: 199, syncedLyrics: '[00:02.00]Richtig' }] };
  };
  const r = await lrclib({ title: 'T', artist: 'A', album: 'B', duration: 200 }, { fetchImpl });
  assert.deepEqual(asked, ['/api/get', '/api/search']);
  assert.equal(r.synced, true);
  assert.equal(r.lines[0].text, 'Richtig');
  assert.equal(await lrclib({ title: 'T', artist: '' }, { fetchImpl }), null);
});
