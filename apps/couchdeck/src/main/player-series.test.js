'use strict';
// Intro aus Kapiteln, Spurwahl nach Regel (Originalton, Untertitel nur de/en), Wahl je Serie gemerkt,
// Einstellungen je Serie (Intro überspringen, nächste Folge erst am Ende).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.COUCHDECK_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-serie-'));
const config = require('./config');
const { Player, introsFromChapters, endingFromChapters } = require('./player');
const { SeriesPrefs, chooseTracks, langOf } = require('./series-prefs');

const T = 10_000_000;
const ch = (sec, Name) => ({ StartPositionTicks: sec * T, Name });

test('Intro-Kapitel: Namen aus der Bibliothek, nur vorne, 5 s bis 4 min', () => {
  const run = 1320 * T;
  const a = introsFromChapters([ch(0, 'Cold Open'), ch(41, 'Opening Credits'), ch(61, 'Scene 1'), ch(1250, 'End Credits')], run);
  assert.deepEqual(a.map((s) => [s.Type, s.StartTicks / T, s.EndTicks / T]), [['Intro', 41, 61]]);
  assert.equal(introsFromChapters([ch(0, 'Opening Theme'), ch(45, 'Kapitel 2')], run)[0].EndTicks / T, 45);
  assert.equal(introsFromChapters([ch(0, 'Intro'), ch(6, 'Silly Samuel')], 679 * T).length, 1, 'kurzes Intro (6 s) zählt');
  assert.equal(introsFromChapters([ch(0, 'Intro'), ch(3, 'A')], run).length, 0, 'unter 5 s nicht');
  assert.equal(introsFromChapters([ch(0, 'Title Sequence'), ch(300, 'A')], run).length, 0, 'über 4 min nicht');
  assert.equal(introsFromChapters([ch(0, 'A'), ch(900, 'Opening Credits'), ch(920, 'B')], run).length, 0, 'nicht im hinteren Teil');
  assert.equal(introsFromChapters([ch(0, 'Episode Title'), ch(3, 'Studio Logo'), ch(11, 'A')], run).length, 0);
  // zwei Geschichten je Folge (Zeichentrick): beide Vorspänne
  assert.equal(introsFromChapters([ch(0, 'Opening Credits'), ch(20, 'A'), ch(650, 'Opening Credits'), ch(670, 'B')], run).length, 2);
  assert.deepEqual(introsFromChapters(null, 0), []);
  // „Opening Credits“ ist kein Abspann
  assert.equal(endingFromChapters([ch(0, 'Opening Credits'), ch(30, 'A')], run).outro, null);
});

const A = (Index, Language, extra = {}) => ({ Type: 'Audio', Index, Language, ...extra });
const U = (Index, Language, extra = {}) => ({ Type: 'Subtitle', Index, Language, ...extra });

test('Spurwahl: Originalton (Standard-Markierung), Untertitel nur de/en nach Regel', () => {
  assert.equal(langOf('ger'), 'de'); assert.equal(langOf('eng'), 'en'); assert.equal(langOf('und'), null);
  const enFilm = [A(1, 'eng', { IsDefault: true }), A(2, 'ger'), U(3, 'ger'), U(4, 'eng'), U(5, 'ger', { IsForced: true })];
  assert.deepEqual(chooseTracks(enFilm, {}, { fallbackAudio: 2, fallbackSub: 3 }), { audioIndex: 1, subtitleIndex: 5 },
    'Original Englisch statt Jellyfins deutschem Vorschlag; nur erzwungene Untertitel');
  assert.deepEqual(chooseTracks([A(1, 'eng', { IsDefault: true }), U(3, 'ger'), U(4, 'eng')], {}), { audioIndex: 1, subtitleIndex: -1 });
  const anime = [A(1, 'jpn', { IsDefault: true }), A(2, 'ger'), U(3, 'eng'), U(4, 'ger'), U(5, 'ger', { IsForced: true })];
  assert.deepEqual(chooseTracks(anime, {}), { audioIndex: 1, subtitleIndex: 4 }, 'fremder Originalton → deutsche Untertitel');
  assert.deepEqual(chooseTracks([A(1, 'jpn', { IsDefault: true }), U(3, 'eng')], {}), { audioIndex: 1, subtitleIndex: 3 });
  // gemerkte Wahl der Serie geht vor
  assert.deepEqual(chooseTracks(anime, { audio: 'de', sub: 'off' }), { audioIndex: 2, subtitleIndex: -1 });
  assert.deepEqual(chooseTracks(enFilm, { sub: { lang: 'en', forced: false } }), { audioIndex: 1, subtitleIndex: 4 });
  assert.deepEqual(chooseTracks(enFilm, { audio: 'fr', sub: { lang: 'fr' } }), { audioIndex: 1, subtitleIndex: 5 },
    'gemerkte Sprache fehlt in dieser Folge → wieder nach Regel');
  // ohne Markierung und Sprache: Jellyfins Vorschlag
  assert.deepEqual(chooseTracks([A(7, null), A(8, null)], {}, { fallbackAudio: 8, fallbackSub: -1 }), { audioIndex: 8, subtitleIndex: -1 });
});

test('Serien-Einstellungen: gespeichert mit Rechten 600, null entfernt, leere Serie fällt weg', () => {
  const file = path.join(config.DIR, 'serien-test.json');
  const s = new SeriesPrefs({ file });
  assert.deepEqual(s.get('x'), {});
  s.set('x', { audio: 'en', name: 'Smiling Friends', bogus: 1 });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(new SeriesPrefs({ file }).get('x'), { audio: 'en', name: 'Smiling Friends' });
  s.set('x', { audio: null });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

// Player mit nachgebautem Jellyfin und mpv
function fakePlayer(prefsFile) {
  const streams = [A(1, 'eng', { IsDefault: true }), A(2, 'ger'), U(3, 'ger'), U(4, 'eng'), U(5, 'ger', { IsForced: true })];
  const jf = {
    item: async (id) => ({ Id: id, Type: 'Episode', SeriesId: 'serie-1', SeriesName: 'Testserie', Name: id, RunTimeTicks: 1320 * T,
      Chapters: [ch(0, 'Cold Open'), ch(41, 'Opening Credits'), ch(61, 'A'), ch(1250, 'End Credits')], UserData: {} }),
    playbackInfo: async () => ({ source: { MediaStreams: streams, DefaultAudioStreamIndex: 2, DefaultSubtitleStreamIndex: 3 },
      externalSubs: [], streamUrl: 'http://x/stream', authHeader: 'Authorization: x' }),
    mediaSegments: async () => ({ Items: [] }),
  };
  const p = new Player(jf);
  const st = { osc: [], osd: [], mpv: [] };
  p.seriesPrefs = new SeriesPrefs({ file: prefsFile });
  p.mpv = { set: async (k, v) => { st.mpv.push([k, v]); }, command: async (...a) => { st.mpv.push(a); } };
  p.ensureMpv = async () => {};
  p.setLoading = () => {};
  p.publicState = () => ({});
  p.osc = (...a) => st.osc.push(a);
  p.osd = (m) => st.osd.push(m);
  p.report = async () => {};
  return { p, st };
}

test('Player: Folge startet im Originalton; Tonwechsel gilt für die nächste Folge der Serie', async () => {
  const file = path.join(config.DIR, 'serien-player.json');
  const { p, st } = fakePlayer(file);
  p.queue = ['f1', 'f2']; p.index = 0;
  await p.playCurrent();
  assert.equal(p.current.audioIndex, 1, 'Original Englisch');
  assert.equal(p.current.subtitleIndex, 5, 'nur erzwungene deutsche Untertitel');
  assert.ok(p.current.segments.some((s) => s.Type === 'Intro' && s.StartTicks === 41 * T), 'Intro aus Kapitel');
  const series = st.osc.filter((a) => a[0] === 'series' && a[1]).at(-1);
  assert.equal(JSON.parse(series[1]).name, 'Testserie');

  await p.setAudioStream(2);
  await p.setSubtitleStream(-1);
  assert.deepEqual(new SeriesPrefs({ file }).get('serie-1'), { audio: 'de', sub: 'off', name: 'Testserie' });
  assert.match(JSON.parse(st.osc.filter((a) => a[0] === 'series').at(-1)[1]).tracks, /Ton DE · UT aus/);

  p.index = 1;
  await p.playCurrent();
  assert.deepEqual([p.current.audioIndex, p.current.subtitleIndex], [2, -1], 'nächste Folge übernimmt die Wahl');
  // ausdrücklich gewählte Spur (z. B. vom Zweitbildschirm) geht vor
  await p.playCurrent({ audioIndex: 1, subtitleIndex: 4 });
  assert.deepEqual([p.current.audioIndex, p.current.subtitleIndex], [1, 4]);
  // vergessen
  p.setSeriesOption('reset-tracks');
  assert.deepEqual(new SeriesPrefs({ file }).get('serie-1'), {});
});

function playing(prefs, segments, dur = 1320) {
  config.update({ player: { autoplayNext: true, upNextSeconds: 10, autoSkipIntro: false } });
  const p = new Player({ nextEpisode: async () => ({ Id: 'f2', Name: 'F2' }), item: async () => null });
  const st = { osc: [], osd: [], played: [] };
  p.seriesPrefs = new SeriesPrefs({ file: path.join(config.DIR, 'serien-' + Math.random() + '.json') });
  p.queue = ['f1']; p.index = 0;
  p.current = { item: { Id: 'f1', Type: 'Episode' }, segments, skippedSegments: new Set(), seriesId: 's', seriesName: 'S', prefs };
  p.state.duration = dur;
  p.osc = (...a) => st.osc.push(a);
  p.osd = (m) => st.osd.push(m);
  p.report = async () => {};
  p.next = async () => { st.played.push('next'); };
  p.seekAbsolute = async (s) => { st.sought = s; };
  return { p, st };
}
const at = (p, pos) => { p.state.pos = pos; p.onTime(); };
const INTRO = { Id: 'kapitel-intro-0', Type: 'Intro', StartTicks: 41 * T, EndTicks: 61 * T };
const CREDITS = { Id: 'kapitel-abspann', Type: 'Outro', StartTicks: 1250 * T, EndTicks: 1320 * T };

test('Intro je Serie: global „fragen“, Serie „überspringen“ → springt automatisch; umgekehrt nur Knopf', () => {
  const a = playing({ intro: 'auto' }, [INTRO]);
  at(a.p, 45);
  assert.equal(a.st.sought, 61);
  assert.ok(a.st.osd.includes('Intro übersprungen'));
  const b = playing({}, [INTRO]);
  at(b.p, 45);
  assert.equal(b.st.sought, undefined);
  assert.ok(b.st.osc.some((x) => x[0] === 'skip' && x[1] === 'Intro'));
  config.update({ player: { autoSkipIntro: true } });
  const c = playing({ intro: 'ask' }, [INTRO]);
  config.update({ player: { autoSkipIntro: true } });
  at(c.p, 45);
  assert.equal(c.st.sought, undefined, 'Serie sagt „Knopf zeigen“, obwohl global automatisch');
  // Umschalten im Player-Menü
  c.p.setSeriesOption('intro', 'auto');
  assert.equal(c.p.introAuto(), true);
  config.update({ player: { autoSkipIntro: false } });
});

test('Nächste Folge je Serie „erst am Ende“: kein Countdown im Abspann, Überspringen springt ans Ende', () => {
  const a = playing({}, [CREDITS]);
  at(a.p, 1255);
  assert.equal(a.p.upNextActive, true, 'automatisch: ab dem Abspann');
  const b = playing({ upNext: 'end' }, [CREDITS]);
  at(b.p, 1255);
  assert.equal(b.p.upNextActive, false);
  assert.ok(!b.st.osd.includes('Nach dem Abspann kommt noch eine Szene'), 'kein falscher Szenen-Hinweis');
  assert.ok(b.st.osc.some((x) => x[0] === 'skip' && x[1] === 'Abspann'));
  b.p.skipSegment();
  assert.equal(b.st.sought, 1320);
  assert.deepEqual(b.st.played, []);
  at(b.p, 1310);
  assert.equal(b.p.upNextActive, true, 'Countdown in den letzten Sekunden');
});

test('Musik gleich laut: Filter nur im Musik-Player, einmal gesetzt, abschaltbar, nach mpv-Neustart neu', async () => {
  const { LEVEL_FILTER } = require('./player');
  const cmds = [];
  const m = new Player({}, null, { role: 'music' });
  m.mpv = { command: async (...a) => { cmds.push(a.join(' ')); } };
  await m.applyLevel(true);
  await m.applyLevel(true);
  assert.deepEqual(cmds, ['af remove @level', `af add @level:lavfi=[${LEVEL_FILTER}]`]);
  await m.applyLevel(false);
  assert.equal(cmds.at(-1), 'af remove @level');
  m.levelKey = null; // wie nach einem mpv-Neustart
  await m.applyLevel(false);
  assert.equal(cmds.length, 4);
  const v = new Player({});
  v.mpv = { command: async (...a) => { cmds.push(a.join(' ')); } };
  await v.applyLevel(true);
  assert.equal(cmds.length, 4, 'Video-Player bleibt unverändert');
});
