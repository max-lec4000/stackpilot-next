'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Browse } = require('./web-browse');
const { Watchlist } = require('./watchlist');

const MOVIE = 'a'.repeat(32);
const SERIES = 'b'.repeat(32);
const EP = 'c'.repeat(32);
const ALL = new Set(['browse', 'music']);
const MUSIC = new Set(['music']);

function setup({ screen = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-browse-'));
  const log = [];
  const items = {
    [MOVIE]: { Id: MOVIE, Type: 'Movie', Name: 'Testfilm', ProductionYear: 2020, ImageTags: { Primary: 'x' }, Overview: 'Handlung', RunTimeTicks: 6e10, UserData: { PlaybackPositionTicks: 3e9, PlayedPercentage: 5 } },
    [SERIES]: { Id: SERIES, Type: 'Series', Name: 'Testserie', ImageTags: { Primary: 'x' }, UserData: {} },
    [EP]: { Id: EP, Type: 'Episode', Name: 'Folge 2', SeriesName: 'Testserie', SeriesId: SERIES, ParentIndexNumber: 1, IndexNumber: 2, UserData: { PlaybackPositionTicks: 0 } },
  };
  const jf = {
    userId: 'u',
    items: async (q) => { log.push(['items', q]); if (q.ids) return { Items: q.ids.split(',').map((id) => items[id]).filter(Boolean) }; return { Items: [items[MOVIE], items[SERIES], { Id: 'kurz', Type: 'Movie' }] }; },
    item: async (id) => { if (!items[id]) throw new Error('nicht da'); return items[id]; },
    resume: async () => ({ Items: [items[MOVIE]] }),
    nextUp: async () => ({ Items: [items[EP], items[MOVIE]] }),
    get: async (p, q) => { log.push(['get', p, q]); return p === '/Shows/NextUp' ? { Items: [items[EP]] } : null; },
  };
  const pins = new Set();
  const source = {
    find: async (q, { kind }) => { log.push(['find', q, kind]); return { ...(await source.search()), playlists: [{ kind: 'playlist', id: 'nd-p1', title: 'Morgens', songCount: 3 }] }; },
    search: async () => ({ artists: [{ kind: 'artist', id: 'nd-ar1', title: 'Band', cover: 'ar-1' }], albums: [{ kind: 'album', id: 'nd-al1', title: 'Platte', artist: 'Band', year: 1999, cover: 'al-1' }], tracks: [{ kind: 'track', id: 'nd-t1', title: 'Lied', artist: 'Band', album: 'Platte', albumId: 'nd-al1', cover: 'al-1', duration: 200.4 }] }),
    album: async () => ({ tracks: [{ kind: 'track', id: 'nd-t1', title: 'Lied', cover: 'al-1' }, { kind: 'track', id: 'nd-t2', title: 'Zwei', cover: 'al-1' }] }),
    artist: async () => ({ albums: [{ kind: 'album', id: 'nd-al1', title: 'Platte', cover: 'al-1' }], tracks: [{ kind: 'track', id: 'nd-t1', title: 'Lied' }] }),
  };
  const wl = [];
  const yt = {
    available: true,
    settings: { watchLater: [{ kind: 'video', id: 'dQw4w9WgXcQ', title: 'Später', channel: 'K' }] },
    decorate: (l) => l,
    search: async () => { log.push(['yt-search']); return { entries: [{ kind: 'video', id: 'abcdefghijk', title: 'Video', channel: 'Kanal', duration: 61, thumb: 'https://i.ytimg.com/vi/abcdefghijk/hq.jpg' }, { kind: 'channel', id: 'UC1' }] }; },
    isWatchLater: (id) => wl.includes(id),
    toggleWatchLater: (e) => { const i = wl.indexOf(e.id); if (i >= 0) { wl.splice(i, 1); return { watchLater: false }; } wl.push(e.id); return { watchLater: true }; },
  };
  const seerr = {
    configured: true,
    search: async () => ({ results: [{ id: 5, mediaType: 'movie', title: 'Neu', year: '2024', poster: 'https://image.tmdb.org/p.jpg', status: 1 }, { id: 6, mediaType: 'movie', title: 'Da', status: 5 }, { id: 7, mediaType: 'person', title: 'P' }] }),
    details: async (t, id) => ({ id, mediaType: t, title: 'Serie X', status: 4, seasons: [{ seasonNumber: 0, status: 1 }, { seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 1 }] }),
    createRequest: async (r) => { log.push(['request', r]); return { id: 1 }; },
    myRequests: async () => [{ tmdbId: 5, mediaType: 'movie', title: 'Neu', status: 2, requestStatus: 1 }],
  };
  const lidarr = { configured: false, wishes: async () => [], want: async (id, o) => { log.push(['want', id, o]); return { state: 'searching', note: 'Gewünscht' }; }, lookup: async () => [] };
  const handlers = new Proxy({}, { get: (_, name) => async (arg) => { log.push([name, arg]); return name === 'music:enqueue' ? { queued: true } : null; } });
  const allowed = new Set();
  const opened = [];
  const watchlist = new Watchlist({ file: path.join(dir, 'merkliste.json') });
  const start = { isPinned: (id) => pins.has(id), pin: (id, on) => { if (on) pins.add(id); else pins.delete(id); return { pinned: on }; } };
  const b = new Browse({ jf, yt, seerr, lidarr, watchlist, handlers, start, music: () => ({ source, kind: 'nd' }), screen: () => screen,
    openOnTv: (p) => opened.push(p), pendingFile: path.join(dir, 'auftrag.json'), allow: (r) => allowed.add(r), notify: () => {} });
  return { b, log, allowed, opened, watchlist, dir, wl };
}
const who = (rights = ALL) => ({ id: 'd1', name: 'iPad', rights });

test('Startseite: Weiterschauen ohne Doppelte, Merkliste, Anfragen; nur Musik → leer', async () => {
  const { b, watchlist } = setup();
  watchlist.add({ id: SERIES, title: 'Testserie' });
  const h = await b.home(ALL);
  assert.deepEqual(h.resume.map((x) => x.id), [MOVIE, EP]);
  assert.equal(h.resume[0].progress, 0.05);
  assert.equal(h.resume[1].sub, 'Testserie · S1E2');
  assert.equal(h.resume[1].image, 'jf:' + SERIES);
  assert.deepEqual(h.later.map((x) => [x.id, x.later]), [[SERIES, true]]);
  assert.deepEqual(h.ytLater.map((x) => x.id), ['dQw4w9WgXcQ']);
  assert.equal(h.requests[0].id, 5);
  assert.equal(h.wishes, null);
  const m = await b.home(MUSIC);
  assert.deepEqual([m.resume, m.later, m.requests], [[], [], null]);
});

test('Suche „Alles“: Mediathek, Musik, Seerr ohne Vorhandenes; kein YouTube; Cover freigegeben', async () => {
  const { b, log, allowed } = setup();
  const r = await b.search({ q: 'test', scope: 'all' }, ALL);
  assert.deepEqual(r.video.map((x) => x.kind), ['movie', 'series']);
  assert.deepEqual(r.music.albums.map((x) => [x.id, x.sub, x.image]), [['nd-al1', 'Band · 1999', 'nd:al-1']]);
  assert.equal(r.music.tracks[0].albumId, 'nd-al1');
  assert.deepEqual(r.seerr.map((x) => x.id), [5]);
  assert.equal(r.youtube, undefined);
  assert.ok(!log.some((x) => x[0] === 'yt-search'));
  assert.ok(allowed.has('jf:' + MOVIE) && allowed.has('nd:al-1'));
  assert.equal(log.find((x) => x[0] === 'items')[1].includeItemTypes, 'Movie,Series,Episode,BoxSet');
});

test('Suche nur Musik ohne „browse“; anderes abgelehnt; YouTube nur ausdrücklich', async () => {
  const { b, log } = setup();
  const r = await b.search({ q: 'test', scope: 'all' }, MUSIC);
  assert.equal(r.video, undefined); assert.equal(r.seerr, undefined); assert.ok(r.music);
  await assert.rejects(b.search({ q: 'test', scope: 'youtube' }, MUSIC), /Nur Musik/);
  const y = await b.search({ q: 'test', scope: 'youtube' }, ALL);
  assert.deepEqual(y.youtube.map((x) => x.id), ['abcdefghijk']);
  assert.equal(log.filter((x) => x[0] === 'yt-search').length, 1);
  const l = await b.search({ q: 'test', scope: 'lidarr' }, ALL);
  assert.match(l.lidarrError, /nicht mit Couchdeck verbunden/);
  assert.deepEqual(await b.search({ q: 'x' }, ALL), { q: 'x' });
});

test('Details: Film mit Fortsetzen, Serie mit nächster Folge, Seerr-Staffeln ohne Specials', async () => {
  const { b } = setup();
  const f = await b.detail({ type: 'jf', id: MOVIE }, ALL);
  assert.deepEqual([f.resume, f.runtime, f.overview], [300, 100, 'Handlung']);
  const s = await b.detail({ type: 'jf', id: SERIES }, ALL);
  assert.equal(s.next.id, EP);
  const t = await b.detail({ type: 'seerr', id: 9, kind: 'tv' }, ALL);
  assert.deepEqual(t.seasons, [{ n: 1, status: 5 }, { n: 2, status: 1 }]);
  await assert.rejects(b.detail({ type: 'jf', id: MOVIE }, MUSIC), /Nicht freigegeben/);
  const a = await b.detail({ type: 'music', kind: 'album', id: 'nd-al1' }, MUSIC);
  assert.equal(a.tracks.length, 2);
});

test('Abspielen: Film setzt fort, „Von vorn“ bei 0, Serie spielt die nächste Folge', async () => {
  const { b, log } = setup();
  assert.equal((await b.act({ type: 'jf', id: MOVIE, action: 'play' }, who())).note, 'Läuft am Fernseher');
  assert.deepEqual(log.at(-1), ['player:play', { ids: [MOVIE], startTicks: 3e9 }]);
  await b.act({ type: 'jf', id: MOVIE, action: 'restart' }, who());
  assert.deepEqual(log.at(-1), ['player:play', { ids: [MOVIE], startTicks: 0 }]);
  await b.act({ type: 'jf', id: SERIES, action: 'play' }, who());
  assert.deepEqual(log.at(-1), ['player:play', { ids: [EP], startTicks: 0 }]);
});

test('Fernseher aus: Auftrag wird gemerkt (600) und beim Einschalten ausgeführt, nur 10 Minuten', async () => {
  const { b, log, opened, dir } = setup({ screen: false });
  const r = await b.act({ type: 'jf', id: MOVIE, action: 'open' }, who());
  assert.equal(r.pending, true);
  assert.match(r.note, /Fernseher einschalten/);
  assert.equal(fs.statSync(path.join(dir, 'auftrag.json')).mode & 0o777, 0o600);
  assert.equal(opened.length, 0);
  assert.equal(await b.runPending(), 'jf');
  assert.deepEqual(opened, [{ type: 'jf', id: MOVIE }]);
  assert.equal(await b.runPending(), null);
  await b.act({ type: 'jf', id: MOVIE, action: 'play' }, who());
  b.d.now = () => Date.now() + 11 * 60_000;
  assert.equal(await b.runPending(), null);
  assert.ok(!log.some((x) => x[0] === 'player:play'));
});

test('Musik: Album, Titel im Album, Künstler zufällig, Warteschlange – auch mit nur „music“', async () => {
  const { b, log } = setup();
  const m = who(MUSIC);
  await b.act({ type: 'music', kind: 'album', id: 'nd-al1', action: 'play' }, m);
  assert.deepEqual(log.at(-1), ['music:play', { albumId: 'nd-al1' }]);
  await b.act({ type: 'music', kind: 'track', id: 'nd-t2', albumId: 'nd-al1', action: 'play' }, m);
  assert.deepEqual(log.at(-1), ['music:play', { albumId: 'nd-al1', trackId: 'nd-t2' }]);
  await b.act({ type: 'music', kind: 'artist', id: 'nd-ar1', action: 'play' }, m);
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-t1'], shuffle: true }]);
  const q = await b.act({ type: 'music', kind: 'album', id: 'nd-al1', action: 'next' }, m);
  assert.deepEqual(log.at(-1), ['music:enqueue', { ids: ['nd-t1', 'nd-t2'], next: true }]);
  assert.equal(q.note, 'Kommt als Nächstes');
  await assert.rejects(b.act({ type: 'jf', id: MOVIE, action: 'play' }, m), /Nicht freigegeben/);
});

test('Merken: Film auf die Merkliste und zurück; YouTube über „Später ansehen“', async () => {
  const { b, watchlist, wl } = setup();
  assert.equal((await b.act({ type: 'jf', id: MOVIE, action: 'later' }, who())).later, true);
  assert.deepEqual(watchlist.items.map((x) => [x.id, x.title, x.from]), [[MOVIE, 'Testfilm', 'iPad']]);
  assert.equal((await b.act({ type: 'jf', id: MOVIE, action: 'later' }, who())).later, false);
  await b.search({ q: 'x y', scope: 'youtube' }, ALL);
  assert.equal((await b.act({ type: 'yt', id: 'abcdefghijk', action: 'later' }, who())).later, true);
  assert.deepEqual(wl, ['abcdefghijk']);
});

test('Merkliste: Gesehenes fällt heraus (Serien bleiben)', async () => {
  const { b, watchlist } = setup();
  watchlist.add({ id: MOVIE }); watchlist.add({ id: SERIES });
  b.d.jf.items = async () => ({ Items: [{ Id: MOVIE, Type: 'Movie', UserData: { Played: true } }, { Id: SERIES, Type: 'Series', UserData: { Played: true } }] });
  assert.deepEqual((await b.laterRaw()).map((x) => x.Id), [SERIES]);
  assert.deepEqual(watchlist.ids(), [SERIES]);
});

test('Seerr anfragen (Staffeln) und Lidarr wünschen mit Gerätenamen', async () => {
  const { b, log } = setup();
  await b.act({ type: 'seerr', kind: 'tv', id: 9, action: 'request', seasons: [2] }, who());
  assert.deepEqual(log.at(-1), ['request', { mediaType: 'tv', mediaId: 9, seasons: [2] }]);
  await b.act({ type: 'seerr', kind: 'movie', id: 5, action: 'request' }, who());
  assert.deepEqual(log.at(-1), ['request', { mediaType: 'movie', mediaId: 5, seasons: undefined }]);
  const r = await b.act({ type: 'lidarr', id: '11111111-1111-1111-1111-111111111111', action: 'want' }, who());
  assert.equal(r.state, 'searching');
  assert.deepEqual(log.at(-1), ['want', '11111111-1111-1111-1111-111111111111', { from: 'iPad' }]);
});

test('Musik am Mobilgerät (Navidrome): Tagesmixe, Playlists, Mixe, Genres; Abspielen, Mischen, Radio', async () => {
  const { b, log } = setup();
  const src = b.d.music().source;
  let fresh = null;
  b.d.start.home = async (o) => { fresh = o.refresh; return { favorites: [{ kind: 'playlist', id: 'nd-p1', title: 'Morgens', songCount: 3 }], recent: [{ kind: 'genre', id: 'Rock', title: 'Rock' }, { kind: 'album', id: 'nd-al1', title: 'Platte', artist: 'Band' }],
    tips: [{ kind: 'album', id: 'nd-al2', title: 'Neu', artist: 'B', why: 'Überraschung' }], daily: [{ kind: 'playlist', id: 'nd-d1', title: 'Tagesmix 1', songCount: 25, cover: 'pl-d1' }], smart: [], playlists: [{ kind: 'playlist', id: 'nd-p1', title: 'Morgens', songCount: 3, cover: 'pl-p1' }], genres: [{ name: 'Hip Hop', songCount: 40 }] }; };
  Object.assign(src, {
    list: async (a) => { log.push(['list', a]); return a.kind === 'playlists' ? { groups: [{ title: 'Deine Playlists', items: [{ kind: 'playlist', id: 'nd-p1', title: 'Morgens' }] }], more: false } : { items: [{ name: 'Hip Hop', songCount: 40 }], more: true }; },
    playlist: async () => ({ tracks: [{ kind: 'track', id: 'nd-t1', title: 'Lied', cover: 'al-1' }, { kind: 'track', id: 'nd-t2', title: 'Zwei', cover: 'al-1' }] }),
    genreTracks: async (g) => { log.push(['genre', g]); return [{ id: 'nd-g1' }, { id: 'nd-g2' }]; },
    starredTracks: async () => [{ id: 'nd-s1' }],
    randomAll: async () => [{ id: 'nd-r1' }],
  });
  const h = await b.musicHome(MUSIC);
  assert.equal(h.source, 'nd'); assert.equal(h.radio, true);
  assert.equal(h.daily[0].title, 'Tagesmix 1'); assert.equal(h.daily[0].sub, '25 Titel');
  assert.equal(h.playlists[0].kind, 'playlist');
  assert.deepEqual(h.genres[0], { type: 'mix', kind: 'genre', id: 'Hip Hop', title: 'Hip Hop', sub: '40 Titel', image: null });
  assert.deepEqual(h.mixes.map((m) => m.kind), ['starred', 'all']);
  assert.deepEqual(h.recent.map((x) => [x.type, x.kind]), [['mix', 'genre'], ['music', 'album']]);
  assert.equal(h.tips[0].why, 'Überraschung'); assert.equal(h.favorites[0].pinned, false); assert.equal(fresh, false);
  await b.musicHome(MUSIC, { refresh: true }); assert.equal(fresh, true);
  await assert.rejects(b.musicHome(new Set(['send'])), /Nicht freigegeben/);
  // Couchdeck-Display: nur Tagesmixe (Genre aus dem Namen) und Genre-Mixe, keine Jahrzehnte
  src.playlists = async () => ({ daily: [{ id: 'nd-d1', title: 'Tagesmix 2 · Rock' }], own: [],
    smart: [{ id: 'nd-s1', title: '80er', comment: 'couchdeck:smart:jahre-1980' }, { id: 'nd-s2', title: 'Hip Hop', comment: 'couchdeck:smart:genre-hip-hop' }] });
  assert.deepEqual((await b.displayMixes(MUSIC)).mixes, [
    { type: 'music', kind: 'playlist', id: 'nd-d1', name: 'Rock', group: 'daily' },
    { type: 'music', kind: 'playlist', id: 'nd-s2', name: 'Hip Hop', group: 'genre' }]);
  await assert.rejects(b.displayMixes(new Set(['send'])), /Nicht freigegeben/);
  // Kategorien und Lieblings-Playlists
  assert.equal((await b.musicPin({ id: 'nd-p1', on: true }, MUSIC)).pinned, true);
  assert.equal((await b.musicList({ kind: 'playlists' }, MUSIC)).groups[0].items[0].pinned, true);
  const g = await b.musicList({ kind: 'genres' }, MUSIC);
  assert.deepEqual([g.items[0].id, g.more], ['Hip Hop', true]);
  await assert.rejects(b.musicList({ kind: 'albums' }, new Set(['send'])), /Nicht freigegeben/);
  await assert.rejects(b.musicPin({ id: 'nd-p1', on: true }, new Set(['send'])), /Nicht freigegeben/);
  const f = (await b.search({ q: 'morgens', scope: 'music' }, MUSIC)).music;
  assert.deepEqual([f.playlists[0].title, f.albums.length], ['Morgens', 1]);
  const fp = (await b.search({ q: 'morgens', scope: 'music', kind: 'playlists' }, MUSIC)).music;
  assert.deepEqual([fp.playlists.length, fp.albums.length, fp.tracks.length], [1, 0, 0]);
  const d = await b.detail({ type: 'music', kind: 'playlist', id: 'nd-p1' }, MUSIC);
  assert.deepEqual(d.tracks.map((t) => t.id), ['nd-t1', 'nd-t2']);
  const who = { name: 'iPad', rights: MUSIC };
  await b.act({ type: 'music', kind: 'playlist', id: 'nd-p1', action: 'play' }, who);
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-t1', 'nd-t2'], index: 0, from: { kind: 'playlist', id: 'nd-p1' } }]);
  await b.act({ type: 'music', kind: 'playlist', id: 'nd-p1', action: 'play', index: 1 }, who);
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-t1', 'nd-t2'], index: 1, from: { kind: 'playlist', id: 'nd-p1' } }]);
  await b.act({ type: 'mix', kind: 'radio', id: 'radio', action: 'play' }, who);
  assert.deepEqual(log.at(-1), ['nd:radio', {}]);
  await b.act({ type: 'music', kind: 'playlist', id: 'nd-p1', action: 'shuffle' }, who);
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-t1', 'nd-t2'], shuffle: true, from: { kind: 'playlist', id: 'nd-p1' } }]);
  await b.act({ type: 'mix', kind: 'genre', id: 'Hip Hop', action: 'play' }, who);
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-g1', 'nd-g2'], shuffle: true, from: { kind: 'genre', id: 'Hip Hop' } }]);
  await b.act({ type: 'music', kind: 'album', id: 'nd-al1', action: 'radio' }, who);
  assert.deepEqual(log.at(-1), ['nd:radio', { kind: 'album', id: 'nd-al1' }]);
  await assert.rejects(b.act({ type: 'music', kind: 'playlist', id: 'nd-p1', action: 'radio' }, who), /Titel, Album oder Künstler/);
  await b.playSource({ kind: 'radio' });
  assert.deepEqual(log.at(-1), ['nd:radio', {}]);
  await b.playSource({ kind: 'starred' });
  assert.deepEqual(log.at(-1), ['music:play-ids', { ids: ['nd-s1'], shuffle: true }]);
  await assert.rejects(b.playSource({ kind: 'mood', id: 'party' }), /gibt es hier nicht/);
});

test('Musik am Mobilgerät (Jellyfin): Stimmungen und Playlists, kein Radio', async () => {
  const { b, log } = setup();
  const PL = 'd'.repeat(32);
  b.d.music = () => ({ source: {}, kind: 'jf' });
  b.d.mixes = {
    overview: async () => ({ moods: [{ id: 'party', name: 'Party', icon: '✦' }], genres: [{ name: 'Rock', count: 9 }], playlists: [{ Id: PL, Name: 'Liste', ChildCount: 2, ImageTags: { Primary: 'x' } }, { Id: '../x', Name: 'böse' }] }),
    tracks: async (a) => { log.push(['mix', a]); return [{ Id: 'e'.repeat(32), Name: 'T', Artists: ['A'] }]; },
  };
  const h = await b.musicHome(ALL);
  assert.equal(h.radio, false);
  assert.deepEqual(h.playlists.map((p) => p.id), [PL]);
  assert.equal(h.playlists[0].image, 'jf:' + PL);
  assert.equal(h.mixes[0].kind, 'mood');
  b.d.music = () => ({ source: { search: async () => ({ albums: [], artists: [], tracks: [] }) }, kind: 'jf' });
  assert.deepEqual((await b.search({ q: 'list', scope: 'music' }, ALL)).music.playlists.map((p) => p.id), [PL]);
  await assert.rejects(b.musicList({ kind: 'albums' }, ALL), /Navidrome/);
  await b.act({ type: 'mix', kind: 'mood', id: 'party', action: 'play' }, { name: 'x', rights: ALL });
  assert.deepEqual(log.at(-2), ['mix', { kind: 'mood', id: 'party' }]);
  await assert.rejects(b.act({ type: 'music', kind: 'album', id: 'nd-al1', action: 'radio' }, { name: 'x', rights: ALL }), /Navidrome/);
  await b.playSource({ kind: 'radio' });
  assert.deepEqual(log.at(-1), ['music:random-all', undefined]);
});
