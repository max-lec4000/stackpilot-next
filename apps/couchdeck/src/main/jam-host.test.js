'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { JamHost } = require('./jam-host');
const { HOST } = require('./jam');

/** Player-Attrappe: merkt sich, was gespielt wird, und meldet Ereignisse wie player.js. */
class FakePlayer extends EventEmitter {
  constructor() { super(); this.current = null; this.loading = null; this.state = { pos: 0, duration: 0, paused: false }; this.plays = []; this.fail = new Set(); }
  get active() { return !!this.current; }
  async playItems([id]) {
    this.current = null; // wie player.js: Laufendes wird zuerst still beendet
    if (this.fail.has(id)) throw new Error('kaputt');
    this.current = { item: { Id: id, Type: 'Audio', MediaType: 'Audio' } };
    this.plays.push(id);
    this.emit('started', { itemId: id });
  }
  async stop() { const c = this.current; this.current = null; if (c) this.emit('ended', { item: c.item, reason: 'stop' }); }
  end(reason) { const c = this.current; this.current = null; this.emit('ended', { item: c.item, reason }); }
  playOther(id) { this.current = { item: { Id: id, Type: 'Movie' } }; this.emit('started', { itemId: id }); }
  next() { return this.nextHook?.(); }
}

function setup() {
  const player = new FakePlayer();
  const volumes = [];
  const system = { getVolume: async () => ({ volume: 40, mute: false }), setVolume: async (v) => { volumes.push(v); return { volume: v, mute: false }; } };
  const cfg = { jam: { port: 0, volumeLimit: 60 } };
  const config = { get: () => cfg, update: (p) => Object.assign(cfg.jam, p.jam) };
  const source = { name: 'Test', search: async () => ({ tracks: [] }), album: async () => ({}), artist: async () => ({}), cover: async () => null };
  const host = new JamHost({ jf: {}, player, system, config, source });
  return { host, player, volumes, jam: host.jam };
}
const t = (n) => ({ id: 't' + n, title: 'Lied ' + n });
const tick = () => new Promise((r) => setImmediate(r));

function albumPlayback(player) {
  player.current = { item: { Id: 't2', Type: 'Audio' }, started: true };
  player.queue = ['t1', 't2', 't3', 't2'];
  player.index = 1;
  player.state = { pos: 42, paused: true };
}

test('Übernahme ist einmalig, hält Position und erhält wiederholte Einträge', async () => {
  const { host, player, jam } = setup();
  albumPlayback(player);
  host.source.allowedTracks = async ids => ids.map(id => t(id.slice(1)));
  try {
    const [a, b] = await Promise.all([host.start({ fromPlayer: true }), host.start({ fromPlayer: true })]);
    assert.equal(a.sessionId, b.sessionId);
    assert.deepEqual(player.plays, []);
    assert.deepEqual(player.queue, ['t2']);
    assert.equal(a.progress.pos, 42);
    assert.equal(a.progress.paused, true);
    assert.deepEqual(jam.queue.map(e => e.track.id), ['t3', 't2']);
    player.end();
    await tick();
    assert.deepEqual(player.plays, ['t3']);
  } finally { await host.shutdown(); }
});

test('Startfehler lassen den Player samt Albumrest intakt', async () => {
  for (const fail of ['Port', 'Titelwechsel', 'zu groß', 'Bibliothek']) {
    const { host, player } = setup();
    albumPlayback(player);
    const original = player.queue;
    host.source.allowedTracks = async ids => {
      if (fail === 'Bibliothek') throw new Error('Nicht freigegeben');
      if (fail === 'Titelwechsel') player.current.endReason = 'eof';
      return ids.map(id => ({ id }));
    };
    if (fail === 'zu groß') host.jam.limits.queueMax = 1;
    if (fail === 'Port') host.server.start = async () => { throw Object.assign(new Error(), { code: 'EADDRINUSE' }); };
    try {
      await assert.rejects(host.start({ fromPlayer: true }));
      assert.equal(player.queue, original);
      assert.equal(player.index, 1);
      assert.equal(host.active, false);
      assert.equal(host.server.server, null);
    } finally { await host.shutdown(); }
  }
});

test('Gastgeber-Sofortwahl startet einen leeren Jam genau einmal und erhält wartende Wünsche', async () => {
  const { host, player, jam } = setup();
  host.source.allowedTracks = async ([id]) => [{ id }];
  const { sessionId } = await host.start();
  try {
    const select = (trackId, playNow) => host.selectTrack({ sessionId, trackId, playNow });
    await select('t1', true);
    const guest = jam.join('Anna');
    jam.add(guest.id, t(2));
    await select('t3', true);
    await tick();
    assert.deepEqual(player.plays, ['t1', 't3']);
    assert.deepEqual(jam.queue.map(e => e.track.id), ['t2']);
    await player.stop();
    await select('t4', false);
    assert.equal(jam.mode, 'stopped');
    await select('t4', true);
    await tick();
    assert.deepEqual(jam.queue.map(e => e.track.id), ['t2', 't4']);
    player.playOther('film');
    await select('t5', true);
    assert.equal(jam.mode, 'interrupted');
    assert.equal(player.current.item.Id, 'film');
    await host.rotate();
    await assert.rejects(select('t1', true));
  } finally { await host.shutdown(); }
});

test('Song zu Ende → nächster; Stopp am Fernseher hält an; Weiter startet neu', async () => {
  const { host, player, jam } = setup();
  await host.start();
  try {
    const a = jam.join('Anna');
    jam.add(a.id, t(1)); jam.add(a.id, t(2));
    await tick();
    assert.deepEqual(player.plays, ['t1']);
    player.end(undefined); // Ende der Datei
    await tick();
    assert.deepEqual(player.plays, ['t1', 't2']);
    await player.stop();
    assert.equal(jam.mode, 'stopped');
    jam.add(a.id, t(3));
    await tick();
    assert.deepEqual(player.plays, ['t1', 't2']); // angehalten bleibt angehalten
    await host.hostAction({ type: 'resume' });
    await tick();
    assert.deepEqual(player.plays, ['t1', 't2', 't2']);
  } finally { await host.shutdown(); }
});

test('Film unterbricht den Jam, danach geht es weiter; Gäste-Aktionen stoppen den Film nicht', async () => {
  const { host, player, jam } = setup();
  await host.start();
  try {
    const a = jam.join('Anna');
    jam.add(a.id, t(1));
    await tick();
    player.playOther('film');
    assert.equal(jam.mode, 'interrupted');
    jam.add(a.id, t(2));
    jam.skip(a.id); // während des Films: kein Abbruch
    await tick();
    assert.equal(player.current.item.Id, 'film');
    player.end(undefined);
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(player.current.item.Id, 't2');
    assert.equal(jam.mode, 'playing');
  } finally { await host.shutdown(); }
});

test('„Nächster“ im Player = überspringen; Fehler → nächster Song, nach drei Fehlern anhalten', async () => {
  const { host, player, jam } = setup();
  await host.start();
  try {
    const a = jam.join('Anna');
    [1, 2].forEach((n) => jam.add(a.id, t(n)));
    await tick();
    assert.equal(player.next(), true);
    await tick();
    assert.equal(player.current.item.Id, 't2');
    player.fail = new Set(['t3', 't4', 't5']);
    [3, 4, 5, 6].forEach((n) => jam.add(HOST, t(n)));
    jam.skip(HOST);
    await new Promise((r) => setTimeout(r, 3400));
    assert.equal(jam.mode, 'stopped');
    assert.equal(jam.current.track.id, 't5');
  } finally { await host.shutdown(); }
});

test('Lautstärke der Gäste geht an das System; Gastgeber setzt die Grenze', async () => {
  const { host, volumes, jam } = setup();
  await host.start();
  try {
    assert.equal(jam.volumeLimit, 60);
    const a = jam.join('Anna');
    await host.applyVolume(jam.volume(a.id, 90));
    assert.deepEqual(volumes, [60]);
    await host.hostAction({ type: 'limit', value: 40 });
    assert.equal(jam.volume(a.id, 90), 40);
    assert.equal(host.status().active, true);
    await host.stop();
    assert.equal(host.status().active, false);
  } finally { await host.shutdown(); }
});

// ---------- J2: Sichern, Einfrieren, Fortsetzen (Fernseher aus/an, Neustart) ----------

const fs = require('fs');
const os = require('os');
const path = require('path');

test('Jam übersteht einen Neustart: Link, Gäste, Sperre, Warteschlange und Position bleiben', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-jamstate-'));
  const stateFile = path.join(dir, 'jam-state.json');
  try {
    // erster Lauf (z. B. Oberfläche am Fernseher)
    const a = setup();
    a.host.stateFile = stateFile;
    await a.host.start();
    const anna = a.jam.join('Anna'); const ben = a.jam.join('Ben');
    a.jam.add(anna.id, t(1)); a.jam.add(ben.id, t(2)); a.jam.add(anna.id, t(3));
    a.jam.block(ben.id);
    await tick();
    a.player.state.pos = 42;
    const token = a.jam.token;
    // Fernseher aus → SIGTERM: sichern, einfrieren, danach stoppt die Wiedergabe
    await a.host.suspend();
    await a.player.stop();
    assert.equal(a.jam.mode, 'playing', 'Stopp beim Herunterfahren ändert den Jam nicht');
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(saved.keepAlive, true);
    assert.equal(saved.position, 42);
    assert.equal((fs.statSync(stateFile).mode & 0o777), 0o600);
    await a.host.shutdown();
    assert.equal(fs.existsSync(stateFile), true, 'eingefroren: shutdown löscht die Sicherung nicht');

    // zweiter Lauf (z. B. ohne Bild)
    const b = setup();
    b.host.stateFile = stateFile;
    const played = [];
    b.player.playItems = async ([id], opts) => { played.push([id, opts.startTicks]); b.player.current = { item: { Id: id, Type: 'Audio' } }; b.player.emit('started', { itemId: id }); };
    assert.equal(await b.host.restore(), true);
    try {
      assert.equal(b.jam.token, token, 'gleicher Link');
      assert.deepEqual(played, [['t1', 40 * 10_000_000]], 'gleicher Song, 2 s vor der gesicherten Stelle');
      assert.deepEqual(b.jam.queue.map((e) => e.track.id), ['t2', 't3']);
      assert.equal(b.jam.blocked.has(ben.id), true);
      assert.equal(b.jam.guests.get(anna.id).name, 'Anna');
      b.jam.add(anna.id, t(4)); // Annas Kennung gilt weiter
      // Jam regulär beenden → Sicherung weg, nächster Start setzt nichts fort
      await b.host.stop();
      assert.equal(fs.existsSync(stateFile), false);
    } finally { await b.host.shutdown(); }
    const c = setup();
    c.host.stateFile = stateFile;
    assert.equal(await c.host.restore(), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Bewusst ausgeschaltet (keepAlive=false) oder zu alt: kein Fortsetzen', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-jamstate-'));
  const stateFile = path.join(dir, 'jam-state.json');
  try {
    const a = setup();
    a.host.stateFile = stateFile;
    await a.host.start();
    await a.host.suspend({ keepAlive: false });
    assert.equal(a.jam.active, false);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fs.existsSync(stateFile), false);
    await a.host.shutdown();
    // zu alte Sicherung
    fs.writeFileSync(stateFile, JSON.stringify({ keepAlive: true, jam: { version: 1, id: 'x', token: 'y'.repeat(22), queue: [], guests: [], lastActivity: Date.now() - 4 * 3600_000 } }));
    const b = setup();
    b.host.stateFile = stateFile;
    assert.equal(await b.host.restore(), false);
    assert.equal(fs.existsSync(stateFile), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
