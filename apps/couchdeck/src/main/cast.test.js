'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CastReceiver, queueNeighbours } = require('./cast');

/** Nachbau der Bibliothek yt-cast-receiver (nur die genutzte Schnittstelle). */
function fakeLib(log) {
  class Player {
    constructor() { this.status = -1; this.calls = []; }
    async notifyExternalStateChange(s) { this.calls.push(['notify', s]); if (s != null) this.status = s; }
    async pause() { this.calls.push(['pause']); }
    async next() { this.calls.push(['next']); }
  }
  class PlaylistRequestHandler {}
  class DataStore {}
  class Receiver {
    constructor(player, options) { this.player = player; this.options = options; this.handlers = {}; log.receiver = this; }
    on(ev, fn) { this.handlers[ev] = fn; }
    async start() { log.started = true; }
    async stop() { log.stopped = true; }
    getConnectedSenders() { return [{ name: 'Max’ Handy' }]; }
  }
  return { default: Receiver, Player, PlaylistRequestHandler, DataStore, Constants: { PLAYER_STATUSES: { PLAYING: 1, PAUSED: 2, STOPPED: 4 }, LOG_LEVELS: { WARN: 'warn' } } };
}

function setup({ blocked = null, start = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-cast-'));
  const log = { played: [], notes: [], fetches: [] };
  const player = {
    current: null, state: { pos: 12, duration: 300, paused: false },
    async playYouTube(entries) { log.played.push(entries); this.current = { item: { Id: entries[0].id } }; },
    async setPause(p) { log.pause = p; }, async seekAbsolute(p) { log.seek = p; }, async stop() { log.stop = true; this.current = null; },
  };
  const system = { async setVolume(v) { log.volume = v; }, async getVolume() { return { volume: 40, mute: false }; } };
  const fetch = async (url) => { log.fetches.push(url); return { ok: true, json: async () => ({ title: 'Ein Titel', author_name: 'Kanal' }) }; };
  const cast = new CastReceiver({ player, system, dataFile: path.join(dir, 'cast.json'), blocked: () => blocked, notify: (m) => log.notes.push(m),
    lanAddresses: () => ['192.168.1.20'], fetch,
    load: async () => { const lib = fakeLib(log); if (start) lib.default.prototype.start = start; return lib; },
    timers: { set: (fn, ms) => { log.timer = { fn, min: ms / 60000 }; return log.timer; }, clear: () => { log.timer = null; } } });
  return { cast, log, player, dir };
}

const refused = () => Object.assign(new Error('Failed to start YouTubeApp'), { cause: new Error('(YouTube) Query string test failed') });

test('Anmeldung scheitert: wachsende Pausen statt Endlosschleife, abgelehnte Kennung wird vergessen', async () => {
  let tries = 0; let ok = false;
  const { cast, log } = setup({ start: async () => { tries += 1; if (!ok) throw refused(); } });
  fs.writeFileSync(cast.dataFile, JSON.stringify({ 'app.pid': 'p', 'mdxContext.cl': { deviceId: 'd', screenId: 's', screenIdSecret: 'g' } }));
  const st = await cast.start();
  assert.equal(st.running, false);
  assert.equal(st.error, 'Anmeldung bei YouTube gescheitert');
  assert.deepEqual(JSON.parse(fs.readFileSync(cast.dataFile, 'utf8')), { 'app.pid': 'p', 'mdxContext.cl': { deviceId: 'd' } });
  const pauses = [log.timer.min];
  for (let i = 0; i < 5; i += 1) { log.timer.fn(); await cast.starting; pauses.push(log.timer.min); }
  assert.deepEqual(pauses, [1, 5, 30, 120, 360, 360]);
  assert.equal(tries, 6);
  ok = true; log.timer.fn(); await cast.starting;
  assert.equal(cast.status().running, true);
  assert.equal(cast.status().error, null);
});

test('Ohne Internet bleibt die gemerkte Kennung erhalten; Ausschalten beendet die Versuche', async () => {
  const { cast, log } = setup({ start: async () => { throw Object.assign(new Error('Failed to start YouTubeApp'), { cause: new Error('Connection error in getting lounge token') }); } });
  const kept = JSON.stringify({ 'mdxContext.cl': { deviceId: 'd', screenId: 's', screenIdSecret: 'g' } });
  fs.writeFileSync(cast.dataFile, kept);
  await cast.start();
  assert.equal(fs.readFileSync(cast.dataFile, 'utf8'), kept);
  assert.equal(log.timer.min, 1);
  await cast.stop();
  assert.equal(log.timer, null);
});

test('Verbindung im Betrieb verloren: sauber aus, später neuer Versuch', async () => {
  const { cast, log } = setup();
  await cast.start();
  log.receiver.handlers.terminate(new Error('weg'));
  assert.equal(cast.status().running, false);
  assert.equal(log.timer.min, 1);
  log.timer.fn(); await cast.starting;
  assert.equal(cast.status().running, true);
});

test('Ausschalten während des Starts: Empfänger bleibt aus', async () => {
  let go;
  const { cast, log } = setup({ start: () => new Promise((r) => { go = r; }) });
  const p = cast.start();
  while (!go) await new Promise((r) => setImmediate(r));
  const stopped = cast.stop(); go(); await p; await stopped;
  assert.equal(cast.status().running, false);
  assert.equal(log.stopped, true);
});

test('Warteschlange nur aus der Auswahl am Handy – nie YouTubes „Als Nächstes“', () => {
  const t = { id: 'bbbbbbbbbbb', client: 'YT' };
  assert.deepEqual(queueNeighbours(t, ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']),
    { previous: { id: 'aaaaaaaaaaa', client: 'YT' }, next: { id: 'ccccccccccc', client: 'YT' } });
  assert.deepEqual(queueNeighbours(t, ['bbbbbbbbbbb']), { previous: null, next: null });
  assert.deepEqual(queueNeighbours(t, []), { previous: null, next: null });
});

test('Ohne installierte Bibliothek: kein Absturz, Streamen aus', async () => {
  const cast = new CastReceiver({ player: {}, system: {}, dataFile: '/tmp/x', load: async () => { throw new Error('Cannot find module'); } });
  const st = await cast.start();
  assert.equal(st.running, false);
  assert.equal(st.error, 'nicht installiert');
});

test('Start: Autoplay aus, eigene Warteschlange, DIAL nur im Heimnetz, Name „Couchdeck“', async () => {
  const { cast, log } = setup();
  const st = await cast.start();
  assert.equal(st.running, true);
  const o = log.receiver.options;
  assert.equal(o.app.enableAutoplayOnConnect, false);
  assert.deepEqual(await o.app.playlistRequestHandler.getPreviousNextVideos({ id: 'aaaaaaaaaaa', client: 'c' }, { videoIds: ['aaaaaaaaaaa'] }), { previous: null, next: null });
  assert.deepEqual(o.dial, { port: 8099, bindToAddresses: ['192.168.1.20'] });
  assert.equal(o.device.name, 'Couchdeck');
  assert.deepEqual(st.senders, ['Max’ Handy']);
  // Gerätekennung bleibt gespeichert (nur für Couchdeck lesbar)
  await o.dataStore.set('app.pid', 'abc');
  assert.equal(await o.dataStore.get('app.pid'), 'abc');
  assert.equal(await o.dataStore.get('fehlt'), null);
  assert.equal(fs.statSync(cast.dataFile).mode & 0o777, 0o600);
});

test('DIAL-Webserver lauscht nur an der Heimnetz-Adresse (nicht auf allen Schnittstellen)', async () => {
  const http = require('http');
  const log = {};
  const lib = fakeLib(log);
  lib.default = class extends lib.default {
    async start() { this.server = http.createServer(() => {}); await new Promise((r) => this.server.listen(this.options.dial.port, r)); }
    async stop() { this.server.close(); }
  };
  const cast = new CastReceiver({ player: {}, system: {}, dataFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cd-cast-')), 'c.json'),
    settings: () => ({ port: 0 }), lanAddresses: () => ['127.0.0.1'], load: async () => lib });
  // Port 0 = beliebig; die Bindung erkennt den eigenen Port
  await cast.start();
  assert.equal(log.receiver.server.address().address, '127.0.0.1');
  // Danach ist listen() wieder unverändert
  const other = http.createServer(() => {});
  await new Promise((r) => other.listen(0, r));
  assert.notEqual(other.address().address, '127.0.0.1');
  other.close();
  await cast.stop();
});

test('Abspielen vom Mobilgerät: Titel über oEmbed, Startstelle übernommen, Steuerung nur für das eigene Video', async () => {
  const { cast, log, player } = setup();
  await cast.start();
  const p = log.receiver.player;
  assert.equal(await p.doPlay({ id: 'dQw4w9WgXcQ', client: 'YT' }, 200), true);
  const e = log.played[0][0];
  assert.equal(e.id, 'dQw4w9WgXcQ'); assert.equal(e.title, 'Ein Titel'); assert.equal(e.channel, 'Kanal'); assert.equal(e.startAt, 200); assert.equal(e.cast, true);
  assert.match(log.fetches[0], /^https:\/\/www\.youtube\.com\/oembed\?/);
  assert.equal(await p.doPause(), true); assert.equal(log.pause, true);
  assert.equal(await p.doSeek(42), true); assert.equal(log.seek, 42);
  assert.equal(await p.doGetPosition(), 12); assert.equal(await p.doGetDuration(), 300);
  assert.equal(await p.doSetVolume({ level: 63.4, muted: false }), true); assert.equal(log.volume, 63);
  assert.deepEqual(await p.doGetVolume(), { level: 40, muted: false });
  // Etwas anderes am TV gestartet → Handy steuert es nicht
  player.current = { item: { Id: 'jellyfin-film' } };
  assert.equal(await p.doPause(), false);
  assert.equal(await p.doGetPosition(), 0);
  assert.equal(await p.doPlay({ id: 'kaputt' }, 0), false);
});

test('Musik-Jam hat Vorrang: Cast wird abgelehnt und erklärt', async () => {
  const { cast, log } = setup({ blocked: 'Musik-Jam läuft' });
  await cast.start();
  assert.equal(await log.receiver.player.doPlay({ id: 'dQw4w9WgXcQ' }, 0), false);
  assert.deepEqual(log.played, []);
  assert.deepEqual(log.notes, ['Musik-Jam läuft']);
});

test('Ende am TV: nächstes aus der Handy-Warteschlange; Stopp am TV meldet „gestoppt“; Pause wird gemeldet', async () => {
  const { cast, log } = setup();
  await cast.start();
  const p = log.receiver.player;
  await p.doPlay({ id: 'dQw4w9WgXcQ' }, 0);
  cast.onPlayerState({ paused: true });
  assert.deepEqual(p.calls.at(-1), ['notify', 2]);
  await cast.onPlayerEnded({ item: { Id: 'dQw4w9WgXcQ' } });
  assert.deepEqual(p.calls.slice(-2), [['pause'], ['next']]);
  await cast.onPlayerEnded({ item: { Id: 'dQw4w9WgXcQ' }, reason: 'stop' });
  assert.deepEqual(p.calls.at(-1), ['notify', 4]);
  // fremdes Ende ignorieren
  const n = p.calls.length;
  await cast.onPlayerEnded({ item: { Id: 'anderes' } });
  assert.equal(p.calls.length, n);
  await cast.stop();
  assert.equal(log.stopped, true);
  assert.equal(cast.status().running, false);
});
