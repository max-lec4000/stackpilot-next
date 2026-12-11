'use strict';
// Ende einer Folge: Abspann aus Kapiteln, Szene nach dem Abspann, Countdown-Zeitpunkt, „Abbrechen“.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.COUCHDECK_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ende-'));
const config = require('./config');
const { Player, endingFromChapters } = require('./player');

const T = 10_000_000;
const ch = (sec, Name) => ({ StartPositionTicks: sec * T, Name });
// Wie Smiling Friends S03E01: Abspann 10:42, Szene danach 10:53, Länge 11:19
const SMILING = [ch(0, 'Intro'), ch(6, 'Silly Samuel'), ch(642, 'Credits'), ch(653, 'Post-credits scene')];

test('Kapitel: Abspann und Szene danach erkannt; Vorspann zählt nicht als Abspann', () => {
  const e = endingFromChapters(SMILING, 679 * T);
  assert.deepEqual([e.outro.Type, e.outro.StartTicks / T, e.outro.EndTicks / T, e.postAt], ['Outro', 642, 653, 653]);
  const plain = endingFromChapters([ch(0, 'Opening Credits'), ch(60, 'Scene 1'), ch(1300, 'End Credits')], 1350 * T);
  assert.deepEqual([plain.outro.StartTicks / T, plain.outro.EndTicks / T, plain.postAt], [1300, 1350, null]);
  assert.equal(endingFromChapters([ch(0, 'Opening Credits'), ch(30, 'Credits')], 1350 * T).outro, null, 'Abspann nur in der zweiten Hälfte');
  assert.equal(endingFromChapters([ch(0, 'Kapitel 1'), ch(600, 'Kapitel 2')], 1200 * T).outro, null);
  assert.deepEqual(endingFromChapters(null, 0), { outro: null, postAt: null });
});

function setup({ segments = [], postCreditsAt = null, dur = 679 } = {}) {
  config.update({ player: { autoplayNext: true, upNextSeconds: 10 } });
  const p = new Player({ nextEpisode: async () => ({ Id: 'folge-2', Name: 'Folge 2' }), item: async () => null });
  const st = { osc: [], osd: [], played: [] };
  p.queue = ['folge-1']; p.index = 0;
  p.current = { item: { Id: 'folge-1', Type: 'Episode' }, segments, postCreditsAt, skippedSegments: new Set() };
  p.state.duration = dur;
  p.osc = (...a) => st.osc.push(a);
  p.osd = (m) => st.osd.push(m);
  p.report = async () => {};
  p.next = async () => { st.played.push('next'); };
  p.playCurrent = async () => { st.played.push(p.queue[p.index]); p.current = { item: { Id: p.queue[p.index], Type: 'Episode' }, segments: [] }; };
  p.seekAbsolute = async (s) => { st.sought = s; };
  return { p, st };
}
const at = (p, pos) => { p.state.pos = pos; p.onTime(); };

test('Szene nach dem Abspann: kein Countdown im Abspann, Knopf „Abspann überspringen“ springt zur Szene, Countdown erst am Ende', () => {
  const e = endingFromChapters(SMILING, 679 * T);
  const { p, st } = setup({ segments: [e.outro], postCreditsAt: e.postAt });
  at(p, 645);
  assert.equal(p.upNextActive, false, 'im Abspann noch kein Countdown');
  assert.ok(st.osd.includes('Nach dem Abspann kommt noch eine Szene'));
  assert.ok(st.osc.some((a) => a[0] === 'skip' && a[1] === 'Abspann'), 'Überspringen-Knopf');
  p.skipSegment();
  assert.equal(st.sought, 653, 'springt zur Szene, nicht zur nächsten Folge');
  assert.deepEqual(st.played, []);
  at(p, 660);
  assert.equal(p.upNextActive, false, 'während der Szene kein Countdown');
  at(p, 668);
  assert.equal(p.upNextActive, true, 'Countdown in den letzten 11 s');
});

test('Abspann ohne Szene danach: Countdown ab Abspann (wie bisher); ohne Abspann-Angabe erst ganz am Ende', () => {
  const plain = endingFromChapters([ch(0, 'Scene 1'), ch(1300, 'End Credits')], 1350 * T);
  const a = setup({ segments: [plain.outro], dur: 1350 });
  at(a.p, 1302);
  assert.equal(a.p.upNextActive, true);
  const b = setup({ dur: 1350 });
  at(b.p, 1330);
  assert.equal(b.p.upNextActive, false, 'früher schon 25 s vor Schluss – schnitt das Ende ab');
  at(b.p, 1340);
  assert.equal(b.p.upNextActive, true);
});

test('Jellyfin-Abspann-Segment mit ≥ 5 s Inhalt danach gilt als Szene nach dem Abspann', () => {
  const { p } = setup({ segments: [{ Id: 's', Type: 'Outro', StartTicks: 600 * T, EndTicks: 640 * T }] });
  assert.equal(p.endingOf(p.current).post, 640);
  at(p, 610);
  assert.equal(p.upNextActive, false);
});

test('Abbrechen: Folge läuft zu Ende, danach startet trotzdem die nächste Folge', async () => {
  const { p, st } = setup({ dur: 1350 });
  at(p, 1340);
  assert.equal(p.upNextActive, true);
  p.cancelUpNext();
  assert.equal(p.upNextActive, false);
  assert.match(st.osd.at(-1), /danach geht es weiter/);
  at(p, 1345);
  assert.equal(p.upNextActive, false, 'Countdown kommt nicht wieder');
  await p.onEof();
  assert.deepEqual(st.played, ['folge-2'], 'nächste Folge statt Player schließen');
});

test('Schlaf-Timer „Ende der Folge“ hält weiterhin am Ende an', async () => {
  const { p, st } = setup({ dur: 1350 });
  p.current.stopAfter = true;
  let ended = false;
  p.on('ended', () => { ended = true; });
  p.mpv = { set: async () => {} };
  await p.onEof();
  assert.deepEqual(st.played, []);
  assert.equal(ended, true);
});
