'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Discovery, buildFeed, quotaCounts, normalizeVideoId, extractVideoIds, plainText, looksGerman, pickTopics, seededRandom, SOURCES } = require('./discovery');
const { allTopics } = require('./discovery-topics');

const NOW = Date.parse('2026-11-30T12:00:00Z');
const DAY = 86400000;
const vid = (n) => `vid${String(n).padStart(8, '0')}`.slice(0, 11);

test('Video-IDs: alle URL-Formen ergeben dieselbe ID, fremde/kaputte Links nicht', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [`https://www.youtube.com/watch?v=${id}`, `https://youtu.be/${id}?t=3`, `https://m.youtube.com/watch?feature=x&v=${id}`,
    `https://www.youtube-nocookie.com/embed/${id}?rel=0`, `//www.youtube.com/embed/${id}`, `https://youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}`]) {
    assert.equal(normalizeVideoId(u), id, u);
  }
  for (const u of ['https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://www.youtube.com/watch?v=kurz', 'https://www.youtube.com/playlist?list=PL123', '', null])
    assert.equal(normalizeVideoId(u), null, String(u));
  const html = `<iframe src="https://www.youtube-nocookie.com/embed/${id}"></iframe> <a href="https://youtu.be/${id}">x</a> <a href="https://www.youtube.com/watch?v=abcdefghijk&amp;t=1">y</a>`;
  assert.deepEqual(extractVideoIds(html), [id, 'abcdefghijk']);
  assert.equal(plainText('Tom &amp; Jerry&#8217;s <b>Haus</b>'), 'Tom & Jerry’s Haus');
  assert.equal(looksGerman('Wie funktioniert die Tiefsee? Doku'), true);
  assert.equal(looksGerman('How the deep sea works'), false);
});

function makeVideos() {
  const v = [];
  let n = 0;
  const add = (group, type, extra = {}) => {
    n += 1;
    v.push({ id: vid(n), title: `${type} ${n}`, channel: extra.channel ?? `Kanal ${n}`, channelId: extra.channelId ?? `UC${n}`, views: extra.views ?? null, timestamp: null,
      sources: [{ type, name: extra.name || type, label: type, group, quality: extra.quality ?? (group === 'topic' || group === 'random' ? null : 0.6),
        date: extra.date ?? NOW - 400 * DAY, category: extra.category || 'science', topic: extra.topic || null, points: extra.points || null, fetchedAt: NOW }] });
  };
  for (let i = 0; i < 40; i++) add('community', 'hn', { points: 50 + i, category: i % 2 ? 'tech' : 'science' });
  for (let i = 0; i < 40; i++) add('curated', 'tksst', { category: i % 2 ? 'nature' : 'culture', date: NOW - 5 * 365 * DAY });
  for (let i = 0; i < 40; i++) add('topic', 'topic', { topic: `t${i % 8}`, category: 'history', views: 100000 + i });
  for (let i = 0; i < 40; i++) add('random', 'topic', { topic: `r${i % 10}`, category: 'society', views: 2000 + i });
  return v;
}

test('Quoten 30/25/20/15/10 bei genug Kandidaten; max. 1 je Kanal, max. 3 je Thema', () => {
  assert.deepEqual(quotaCounts(40), { community: 12, topic: 10, curated: 8, longtail: 6, random: 4 });
  const feed = buildFeed(makeVideos(), { seed: 's1', now: NOW });
  assert.equal(feed.length, 40);
  const groups = feed.reduce((m, e) => ({ ...m, [e.discovery.group]: (m[e.discovery.group] || 0) + 1 }), {});
  assert.deepEqual(groups, { community: 12, topic: 10, curated: 8, longtail: 6, random: 4 });
  const ch = feed.map((e) => e.channelId);
  assert.equal(new Set(ch).size, ch.length, 'ein Video je Kanal');
  const perTopic = {};
  for (const e of feed) if (e.discovery.topic) perTopic[e.discovery.topic] = (perTopic[e.discovery.topic] || 0) + 1;
  assert.ok(Object.values(perTopic).every((c) => c <= 3), JSON.stringify(perTopic));
  // Oben schon verschiedene Gruppen
  assert.equal(new Set(feed.slice(0, 5).map((e) => e.discovery.group)).size, 5);
  // Nie YouTubes Reihenfolge/Aufrufe als Hauptmaß: wenig gesehene Videos können vorkommen
  assert.ok(feed.some((e) => e.views != null && e.views < 5000));
});

test('Gleicher Startwert → gleicher Feed; anderer → andere Mischung', () => {
  const v = makeVideos();
  assert.deepEqual(buildFeed(v, { seed: 'a', now: NOW }).map((e) => e.id), buildFeed(v, { seed: 'a', now: NOW }).map((e) => e.id));
  assert.notDeepEqual(buildFeed(v, { seed: 'a', now: NOW }).map((e) => e.id), buildFeed(v, { seed: 'b', now: NOW }).map((e) => e.id));
});

test('Ausschlüsse: gesehen, nicht interessiert, Kanal ausgeblendet, nicht verfügbar, ohne Titel', () => {
  const v = makeVideos();
  v[0].unavailable = true; v[1].title = '';
  const feed = buildFeed(v, { seed: 's', now: NOW, watched: new Set([v[2].id]), hidden: { [v[3].id]: NOW }, hiddenChannels: { [v[4].channelId]: 'x' } });
  for (const i of [0, 1, 2, 3, 4]) assert.ok(!feed.some((e) => e.id === v[i].id), `Video ${i} ausgeschlossen`);
});

test('Fehlende Metadaten stürzen nicht ab; unbekannte Kanäle zählen nicht als ein Kanal', () => {
  const v = Array.from({ length: 10 }, (_, i) => ({ id: vid(i + 1), title: `T${i}`, sources: [{ type: 'hn', name: 'hn', group: 'community', label: 'HN', quality: null, date: null, category: 'tech', fetchedAt: NOW }] }));
  const feed = buildFeed(v, { seed: 'x', now: NOW, size: 10 });
  assert.equal(feed.length, 10);
});

test('Viel „Mehr davon“ zu einem Thema: unabhängige Entdeckungen bleiben vertreten', () => {
  const feedback = { cat: { history: { v: 1, at: NOW } }, topic: { t0: { v: 1, at: NOW } } };
  const feed = buildFeed(makeVideos(), { seed: 's', now: NOW, feedback });
  assert.ok(feed.filter((e) => e.discovery.group === 'random').length >= 4);
  assert.ok(feed.filter((e) => e.discovery.category === 'history').length <= 16, 'keine Kategorie beherrscht „Alles“');
});

test('Herkunft aus mehreren Quellen bleibt erhalten, ein Eintrag je Video', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt: {}, now: () => NOW });
  d.merge([{ id: 'dQw4w9WgXcQ', title: 'A', source: { type: 'hn', name: 'hn', group: 'community', quality: 0.5, label: 'HN' } }]);
  d.merge([{ id: 'dQw4w9WgXcQ', title: 'B', channel: 'Kanal', source: { type: 'tksst', name: 'tksst', group: 'curated', quality: 0.7, label: 'TKSST' } }]);
  const v = d.state.videos.dQw4w9WgXcQ;
  assert.equal(Object.keys(d.state.videos).length, 1);
  assert.deepEqual(v.sources.map((s) => s.type), ['hn', 'tksst']);
  assert.equal(v.title, 'A'); assert.equal(v.channel, 'Kanal');
});

test('„Gerade im Gespräch“: nur frische Community-Funde, nach der HN-Formel', () => {
  const v = [
    { id: vid(1), title: 'alt', channelId: 'a', sources: [{ type: 'hn', name: 'hn', group: 'community', quality: 0.9, points: 900, date: NOW - 60 * DAY, category: 'tech', fetchedAt: NOW }] },
    { id: vid(2), title: 'neu viele', channelId: 'b', sources: [{ type: 'hn', name: 'hn', group: 'community', quality: 0.6, points: 300, date: NOW - 1 * DAY, category: 'tech', fetchedAt: NOW }] },
    { id: vid(3), title: 'neu wenige', channelId: 'c', sources: [{ type: 'hn', name: 'hn', group: 'community', quality: 0.4, points: 40, date: NOW - 2 * DAY, category: 'tech', fetchedAt: NOW }] },
    { id: vid(4), title: 'kuratiert', channelId: 'd', sources: [{ type: 'tksst', name: 'tksst', group: 'curated', quality: 0.7, date: NOW - DAY, category: 'nature', fetchedAt: NOW }] },
  ];
  assert.deepEqual(buildFeed(v, { filter: 'talk', seed: 's', now: NOW }).map((e) => e.title), ['neu viele', 'neu wenige']);
});

// ---------- Quellen mit nachgebautem Netz ----------

function fakeFetch(routes, calls) {
  return async (url) => {
    calls.push(url);
    for (const [re, fn] of routes) if (re.test(url)) return fn(url);
    throw new Error('offline');
  };
}
const json = (body, headers = {}) => ({ ok: true, status: 200, headers: new Map(Object.entries(headers)), text: async () => JSON.stringify(body) });
const status = (code) => ({ ok: false, status: code, headers: new Map(), text: async () => '' });

const HN = { hits: [
  { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Ein Video [video]', points: 420, created_at_i: Math.floor(NOW / 1000) - 3600 },
  { url: 'https://youtu.be/abcdefghijk', title: 'Zweites', points: 60, created_at_i: Math.floor(NOW / 1000) - 86400 },
  { url: 'https://example.com/kein-video', title: 'Blog', points: 900, created_at_i: 1 },
] };
const TK = [
  { link: 'https://thekidshouldseethis.com/post/a', title: { rendered: 'Octopus &amp; friends' }, date: '2020-01-01T00:00:00', content: { rendered: '<iframe src="https://www.youtube-nocookie.com/embed/AAAAAAAAAAA"></iframe>' } },
  { link: 'https://thekidshouldseethis.com/post/b', title: { rendered: 'Nur Vimeo' }, date: '2020-01-01T00:00:00', content: { rendered: '<iframe src="https://player.vimeo.com/video/1"></iframe>' } },
];

/** YouTube-Client-Attrappe: erlaubt NUR search() und playlist(); alles andere ist ein Fehler. */
function strictYt(log) {
  const allowed = {
    search: async (q, kind) => { log.push(['search', q, kind]); return { entries: Array.from({ length: 30 }, (_, i) => ({ kind: 'video', id: `S${String(i).padStart(2, '0')}${q.length.toString().padStart(2, '0')}abcdef`.slice(0, 11), title: `${q} ${i}`, channel: `K${i}`, channelId: `UCs${i}${q.length}`, duration: i === 0 ? 30 : 600, views: 1000 * i })) }; },
    playlist: async (fav, limit) => { log.push(['playlist', fav.url, limit]); return { title: 'Museum', entries: [{ kind: 'video', id: 'PPPPPPPPPPP', title: 'Restaurierung', channel: 'Museum', channelId: 'UCm', duration: 900 }] }; },
  };
  return new Proxy(allowed, { get: (t, k) => { if (k in t) return t[k]; if (k === 'then') return undefined; throw new Error(`Verbotener YouTube-Zugriff: ${String(k)}`); } });
}

test('Aktualisierung: nur erlaubte Quellen und Zugriffe, Reddit-Sperre stört nichts, Feed entsteht', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  const calls = []; const ytLog = [];
  const fetchFn = fakeFetch([
    [/^https:\/\/hn\.algolia\.com\/api\/v1\//, () => json(HN)],
    [/^https:\/\/thekidshouldseethis\.com\/wp-json\/wp\/v2\/posts\?/, () => json(TK, { 'x-wp-totalpages': '360' })],
    [/^https:\/\/www\.reddit\.com\/r\//, () => status(403)],
  ], calls);
  const settings = { sources: { reddit: true }, playlists: [{ url: 'https://www.youtube.com/playlist?list=PLmuseum123', title: 'Museum' }, { url: 'https://www.youtube.com/playlist?list=RDmix', title: 'Mix' }] };
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt: strictYt(ytLog), settings: () => settings, fetch: fetchFn, now: () => NOW });
  await d.refresh();
  // Erlaubte Ziele: Algolia, TKSST, Reddit – sonst nichts (insbesondere keine YouTube-Seiten)
  for (const u of calls) assert.match(u, /^https:\/\/(hn\.algolia\.com|thekidshouldseethis\.com|www\.reddit\.com)\//, u);
  // YouTube nur für Suche (höchstens 3) und die eine menschliche Playlist – kein Mix
  assert.ok(ytLog.filter((c) => c[0] === 'search').length <= 3);
  assert.deepEqual(ytLog.filter((c) => c[0] === 'playlist').map((c) => c[1]), ['https://www.youtube.com/playlist?list=PLmuseum123']);
  for (const [, q] of ytLog.filter((c) => c[0] === 'search')) assert.doesNotMatch(q, /^:yt|ytrec|feed\/|watch\?|related/i);
  assert.equal(d.state.sources.reddit.lastError, 'HTTP 403');
  assert.ok(d.state.sources.reddit.nextRefresh >= NOW + 24 * 3600000, 'gesperrte Quelle pausiert einen Tag');
  assert.equal(d.state.sources.tksst.pages, 360);
  const v = d.state.videos.dQw4w9WgXcQ;
  assert.equal(v.title, 'Ein Video');
  assert.ok(d.state.videos.AAAAAAAAAAA, 'TKSST-Einbettung übernommen');
  assert.ok(!Object.values(d.state.videos).some((x) => x.duration && x.duration < 120), 'keine Shorts aus der Suche');
  const f = d.feed();
  assert.ok(f.items.length >= 8);
  assert.ok(f.items.every((e) => e.discovery?.why && e.thumb.startsWith('https://i.ytimg.com/vi/')));
  // zweiter Aufruf ohne abgelaufene Quellen: kein weiterer Abruf
  const before = calls.length; const ytBefore = ytLog.length;
  await d.refresh();
  assert.equal(calls.length, before); assert.equal(ytLog.length, ytBefore);
  // gespeichert, nur für Couchdeck lesbar
  assert.equal(fs.statSync(path.join(dir, 'd.json')).mode & 0o777, 0o600);
});

test('Offline und YouTube-Sperre: kein Absturz, Vorrat bleibt nutzbar, keine weiteren YouTube-Abrufe', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  let t = NOW; let searches = 0;
  const yt = { search: async () => { searches += 1; throw Object.assign(new Error('Bot'), { code: 'YOUTUBE_BOT_CHECK' }); }, playlist: async () => ({ entries: [] }) };
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt, settings: () => ({ sources: { playlists: false } }), fetch: async () => { throw new Error('offline'); }, now: () => t });
  d.merge(makeVideos().slice(0, 30).map((v) => ({ ...v, source: v.sources[0] })));
  await d.refresh();
  assert.equal(searches, 1, 'nach der Sperre keine weitere Suche');
  assert.equal(d.state.sources.topics.lastError, 'YouTube-Sperre');
  assert.equal(d.state.sources.hn.lastError, 'nicht erreichbar');
  assert.ok(d.feed().items.length > 0);
  t += 3 * 3600000;
  assert.ok(!d.staleSources().includes('topics'), 'Themensuche pausiert nach der Sperre');
});

test('Rückmeldungen: maßvoll, abklingend, zurücksetzbar; Kanal ausblenden und wieder zeigen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt: {}, now: () => NOW });
  const e = { id: 'dQw4w9WgXcQ', channelId: 'UCx', channel: 'X', discovery: { category: 'nature', topic: 'nature-1' } };
  for (let i = 0; i < 10; i++) d.feedbackFor(e, 'more');
  assert.equal(d.state.feedback.cat.nature.v, 1);
  d.feedbackFor(e, 'hide');
  assert.ok(d.state.hidden.dQw4w9WgXcQ);
  d.feedbackFor(e, 'hideChannel');
  assert.deepEqual(d.hiddenChannels(), [{ key: 'UCx', name: 'X' }]);
  d.feedbackFor({ key: 'UCx' }, 'unhideChannel');
  assert.deepEqual(d.hiddenChannels(), []);
  assert.throws(() => d.feedbackFor(e, 'quatsch'));
  d.resetFeedback();
  assert.deepEqual(d.state.feedback, { cat: {}, topic: {} });
  assert.deepEqual(d.state.hidden, {});
});

test('Neue Mischung stellt die zuletzt gezeigten zurück; gleicher Filter behält die Mischung', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt: {}, now: () => NOW, settings: () => ({ size: 20 }) });
  d.merge(makeVideos().map((v) => ({ ...v, source: v.sources[0] })));
  const a = d.feed().items.map((e) => e.id);
  assert.deepEqual(d.feed().items.map((e) => e.id), a);
  const b = d.feed({ newMix: true }).items.map((e) => e.id);
  assert.equal(a.filter((id) => b.includes(id)).length, 0);
});

test('Prüfung über oEmbed: Kanal nachtragen, gelöschte Videos ausschließen, gedeckelt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-disc-'));
  const calls = [];
  const fetchFn = fakeFetch([
    [/oembed.*AAAAAAAAAAA/, () => json({ title: 'T', author_name: 'Kanal A', author_url: 'https://www.youtube.com/@kanala' })],
    [/oembed.*BBBBBBBBBBB/, () => status(404)],
    [/oembed/, () => json({ author_name: 'Z' })],
  ], calls);
  const d = new Discovery({ file: path.join(dir, 'd.json'), yt: {}, fetch: fetchFn, now: () => NOW, settings: () => ({ oembedPerHour: 3 }) });
  for (const id of ['AAAAAAAAAAA', 'BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD']) d.merge([{ id, title: id, source: { type: 'hn', name: 'hn', group: 'community', quality: 0.5 } }]);
  await d.verify(['AAAAAAAAAAA', 'BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD']);
  assert.equal(calls.length, 3, 'Obergrenze je Stunde');
  for (const u of calls) assert.match(u, /^https:\/\/www\.youtube\.com\/oembed\?format=json&url=/);
  assert.equal(d.state.videos.AAAAAAAAAAA.channel, 'Kanal A');
  assert.equal(d.state.videos.AAAAAAAAAAA.channelUrl, 'https://www.youtube.com/@kanala');
  assert.equal(d.state.videos.BBBBBBBBBBB.unavailable, true);
  assert.ok(!d.feed().items.some((e) => e.id === 'BBBBBBBBBBB'));
});

test('Themenwahl: geschichtet, verschiedene Kategorien, eine Suche auf Deutsch, Pool groß genug', () => {
  assert.ok(allTopics().length >= 200);
  const state = {};
  const t = pickTopics({ rng: seededRandom('x'), settings: { languages: ['de', 'en'] }, state, interest: {} }, 3);
  assert.equal(t.length, 3);
  assert.equal(new Set(t.map((x) => x.category)).size, 3);
  assert.equal(t[0].lang, 'de');
  assert.ok(t.every((x) => x.independent));
  const liked = pickTopics({ rng: seededRandom('y'), settings: {}, state: {}, interest: { nature: 0.5 } }, 3);
  assert.equal(liked[0].category, 'nature'); assert.equal(liked[0].independent, false);
  assert.ok(liked.slice(1).every((x) => x.independent));
});

test('Kein Adapter nutzt YouTube-Empfehlungsquellen', () => {
  const src = Object.values(SOURCES).map((s) => s.fetch.toString()).join('\n');
  assert.doesNotMatch(src, /ytrec|:ythome|feed\/(trending|explore|recommended)|related|watch_next|RDMM|list=RD|start_radio/i);
});
