'use strict';
// Zwei Player, nur einer hörbar (playback.js): Pausieren, Tauschen, Verhalten nach einem Video.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { Playback, UNLOAD_VIDEO_MS } = require('./playback');

/** Player-Attrappe: nur was playback.js braucht. */
class FakePlayer extends EventEmitter {
  constructor(role) { super(); this.role = role; this.current = null; this.loading = null; this.held = false; this.state = { paused: false }; this.calls = []; }
  get active() { return !!this.current; }
  publicState() { return { active: this.active, title: this.current?.title || null, paused: this.state.paused, held: this.held, pos: 1, duration: 2, role: this.role }; }
  async start(title) { await this.beforePlay?.(); this.current = { title }; this.state.paused = false; this.emit('started', this.publicState()); this.emit('state', this.publicState()); }
  async playItems(ids) { this.calls.push(['play', ids]); await this.start(ids[0]); }
  async hold() { this.held = true; await this.setPause(true); }
  async setPause(p) { if (!p) this.held = false; this.state.paused = p; this.emit('state', this.publicState()); }
  pauseToggle() { return this.setPause(!this.state.paused); }
  async stop() { const cur = this.current; this.current = null; this.held = false; this.emit('ended', { item: cur, reason: 'stop' }); }
}

function setup(afterVideo = 'offer', items = {}) {
  const video = new FakePlayer('video');
  const music = new FakePlayer('music');
  const timers = { pending: [], setTimeout(fn, ms) { fn.ms = ms; this.pending.push(fn); return fn; }, clearTimeout(t) { this.pending = this.pending.filter((x) => x !== t); } };
  const jf = { item: async (id) => items[id] || { Type: 'Movie' } };
  const pb = new Playback({ video, music, jf, settings: () => ({ afterVideo }), timers });
  const events = [];
  for (const e of ['held', 'offer', 'video-ended']) pb.on(e, (d) => events.push([e, d]));
  const tick = () => new Promise((r) => setImmediate(r));
  return { video, music, pb, timers, events, tick };
}

test('Video startet → Musik pausiert (bleibt geladen), vorne ist das Video', async () => {
  const { video, music, pb, events, tick } = setup();
  await music.start('Song');
  await video.start('Film');
  await tick();
  assert.equal(music.active, true);
  assert.equal(music.state.paused, true);
  assert.equal(music.held, true);
  assert.equal(pb.front, 'video');
  assert.deepEqual(events.find((e) => e[0] === 'held')[1], { role: 'music', by: 'video' });
  assert.equal(pb.frontPlayer, video);
});

test('⏯ bei der pausierten Musik → Musik spielt, Video pausiert (Tauschen) und zurück', async () => {
  const { video, music, pb, tick } = setup();
  await music.start('Song');
  await video.start('Film');
  await tick();
  await music.setPause(false); // ⏯ in der Musik-Leiste
  await tick();
  assert.equal(pb.front, 'music');
  assert.equal(video.state.paused, true);
  assert.equal(video.held, true);
  assert.equal(music.state.paused, false);
  await video.setPause(false); // ⏯ am Video
  await tick();
  assert.equal(pb.front, 'video');
  assert.equal(music.state.paused, true);
});

test('Nach dem Video: „anbieten“ → Musik bleibt pausiert, Hinweis', async () => {
  const { video, music, events, timers, tick } = setup('offer');
  await music.start('Song');
  await video.start('Film');
  await tick();
  await video.stop();
  assert.equal(music.state.paused, true);
  assert.equal(timers.pending.length, 0);
  assert.deepEqual(events.find((e) => e[0] === 'offer')[1], { role: 'music', title: 'Song' });
  assert.deepEqual(events.find((e) => e[0] === 'video-ended')[1], { mode: 'offer', musicWaiting: true });
});

test('Nach dem Video: „läuft weiter“ → Musik spielt nach kurzer Pause weiter', async () => {
  const { video, music, pb, events, timers, tick } = setup('resume');
  await music.start('Song');
  await video.start('Film');
  await tick();
  await video.stop();
  assert.equal(timers.pending.length, 1);
  timers.pending[0]();
  assert.equal(music.state.paused, false);
  assert.equal(pb.front, 'music');
  assert.equal(events.filter((e) => e[0] === 'offer').length, 0);
});

test('Nach dem Video: „bleibt pausiert“ → kein Hinweis, kein Weiter', async () => {
  const { video, music, events, timers, tick } = setup('stay');
  await music.start('Song');
  await video.start('Film');
  await tick();
  await video.stop();
  assert.equal(music.state.paused, true);
  assert.equal(timers.pending.length, 0);
  assert.equal(events.filter((e) => e[0] === 'offer').length, 0);
});

test('Vom Nutzer pausierte Musik geht nach dem Video nicht von selbst weiter', async () => {
  const { video, music, events, timers, tick } = setup('resume');
  await music.start('Song');
  await music.setPause(true);
  await video.start('Film');
  await tick();
  await video.stop();
  assert.equal(music.state.paused, true);
  assert.equal(timers.pending.length, 0);
  assert.equal(events.find((e) => e[0] === 'video-ended')[1].musicWaiting, false);
});

test('Musik endet → pausiertes Video startet nie von selbst, nur Hinweis', async () => {
  const { video, music, pb, events, tick } = setup('resume');
  await video.start('Film');
  await music.start('Song');
  await tick();
  assert.equal(video.state.paused, true);
  await music.stop();
  assert.equal(video.state.paused, true);
  assert.equal(pb.front, 'video');
  assert.deepEqual(events.find((e) => e[0] === 'offer')[1], { role: 'video', title: 'Film' });
});

test('Ein neues Video während „läuft weiter“-Wartezeit bricht das Fortsetzen ab', async () => {
  const { video, music, timers, tick } = setup('resume');
  await music.start('Song');
  await video.start('Film');
  await tick();
  await video.stop();
  assert.equal(timers.pending.length, 1);
  await video.start('Folge 2');
  await tick();
  assert.equal(timers.pending.length, 0);
  assert.equal(music.state.paused, true);
});

test('Zuordnung: Musik-IDs an den Musik-Player, sonst Video; Steuerziel', async () => {
  const { video, music, pb } = setup('offer', { a1: { Type: 'Audio' }, al: { Type: 'MusicAlbum' }, pl: { Type: 'Playlist', MediaType: 'Audio' }, m: { Type: 'Movie' } });
  assert.equal(await pb.playItems(['a1']), 'music');
  assert.equal(await pb.playItems(['al']), 'music');
  assert.equal(await pb.playItems(['pl']), 'music');
  assert.equal(await pb.playItems(['m']), 'video');
  assert.equal(music.calls.length, 3);
  assert.equal(video.calls.length, 1);
  assert.equal(pb.target('music'), music);
  assert.equal(pb.target('video'), video);
  assert.equal(pb.target(), video); // zuletzt gestartet
  const st = pb.publicState();
  assert.equal(st.role, 'music', 'Musik hat die Mini-Leiste');
  assert.equal(st.video.title, 'm');
  assert.equal(st.music.paused, true);
});

test('Ungültige Einstellung → „anbieten“', () => {
  const { pb } = setup('quatsch');
  assert.equal(pb.afterVideo(), 'offer');
});

test('Gehaltenes Video wird nach 4 h entladen; ⏯ vorher hebt das auf', async () => {
  const { video, music, timers, tick } = setup();
  await video.start('Film');
  await music.start('Song');
  await tick();
  const unload = timers.pending.find((t) => t.ms === UNLOAD_VIDEO_MS);
  assert.ok(unload, 'Entladen geplant');
  timers.pending = timers.pending.filter((t) => t !== unload); // abgelaufen
  unload();
  await tick();
  assert.equal(video.active, false, 'Video entladen');
  // zweiter Durchlauf: vorher fortgesetzt → kein Entladen
  await video.start('Film 2');
  await tick();
  await music.setPause(false);
  await tick();
  assert.ok(timers.pending.some((t) => t.ms === UNLOAD_VIDEO_MS));
  await video.setPause(false);
  await tick();
  assert.equal(timers.pending.some((t) => t.ms === UNLOAD_VIDEO_MS), false);
});
