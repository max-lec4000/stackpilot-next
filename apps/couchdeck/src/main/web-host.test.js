'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WebHost, nowCover, queueCover, storageBrief } = require('./web-host');

function deps(over = {}) {
  const calls = [];
  const d = {
    calls,
    headless: false,
    playback: { publicState: () => ({ active: true, audio: true, source: 'navidrome', title: 'Lied', artist: 'Band', paused: false, pos: 12.345, duration: 200.4, itemId: 'nd-abc', cover: 'al-7', front: 'music' }) },
    musicPlayer: { queueInfo: () => ({ active: true, index: 1, queued: 1, ids: ['a', 'b', 'c', 'd'], shuffle: false, repeat: 'all' }) },
    system: { toggleMute: async () => ({ volume: 40, mute: true }), serviceStatus: async () => [{ name: 'Jellyfin', up: true, ms: 12, status: 200, url: 'geheim' }] },
    handlers: new Proxy({}, { get: (_, name) => async (arg) => { calls.push([name, arg]); return 'ok'; } }),
    queueView: async () => ({ index: 1, queued: 1, shuffle: false, repeat: 'all', items: [
      { Id: 'a', Name: 'Eins', Artists: ['A'], RunTimeTicks: 1_800_000_000, NdCover: 'al-1' },
      { Id: 'b', Name: 'Zwei', AlbumArtist: 'B', AlbumId: 'alb', AlbumPrimaryImageTag: 't' },
      { Id: 'c', Name: 'Drei', ImageTags: { Primary: 'x' } },
      { Id: null, Name: 'YouTube' }] }),
    lyricsFor: async () => ({ synced: true, lines: [{ at: 1.5, text: 'Hallo' }, { at: null, text: 'Welt' }], source: 'Navidrome' }),
    mediaStorage: async () => ({ media: { freeBytes: 7e12, totalBytes: 8e12, state: 'ok', parts: [] } }),
    jfItem: async () => ({ Overview: 'Handlung', ProductionYear: 1999, People: [{ Name: 'Keanu', Type: 'Actor', Role: 'Neo' }, { Name: 'Regie', Type: 'Director' }] }),
    coverNd: async (id) => ({ type: 'image/jpeg', data: Buffer.from(id) }),
    coverJf: async (id) => ({ type: 'image/png', data: Buffer.from(id) }),
    input: (a) => calls.push(['input', a]),
    sendText: (t) => calls.push(['text', t]),
    notify: (text) => calls.push(['notify', text]),
    ...over,
  };
  return d;
}

test('Zustand: gekürzt, Cover als Verweis, keine Zugangsdaten', () => {
  const d = deps();
  const host = new WebHost(d);
  const st = host.state();
  assert.deepEqual(st.now, { front: 'music', music: true, title: 'Lied', artist: 'Band', paused: false, pos: 12.3, duration: 200, source: 'navidrome', itemId: 'nd-abc', cover: 'nd:al-7', liked: null });
  assert.deepEqual(st.queue, { active: true, index: 1, queued: 1, count: 4, shuffle: false, repeat: 'all' });
  assert.equal(st.text.open, false);
  assert.equal(host.coverAllowed('nd:al-7'), true, 'Cover des Laufenden darf geladen werden');
  assert.equal(host.coverAllowed('nd:al-8'), false);
});

test('Cover-Verweise je Quelle', () => {
  assert.equal(nowCover({ active: true, source: 'jellyfin', audio: true, albumId: 'alb', itemId: 'it' }), 'jf:alb');
  assert.equal(nowCover({ active: true, source: 'jellyfin', audio: false, itemId: 'film' }), 'jf:film');
  assert.equal(nowCover({ active: true, source: 'youtube', itemId: 'x' }), null);
  assert.equal(nowCover({ active: true, source: 'navidrome', cover: 'böse/../' }), null);
  assert.equal(queueCover({ Id: 'x' }), null);
  assert.equal(storageBrief({ freeBytes: 5, totalBytes: 10 }).free, 5);
  assert.equal(storageBrief(null), null);
});

test('Text nur, wenn am TV ein Textfeld offen ist; Geheimfelder ohne Wert', () => {
  const d = deps();
  const host = new WebHost(d);
  let changes = 0; host.on('state', () => changes++);
  assert.equal(host.text({ value: 'x', submit: false }), false);
  host.setTextFocus({ open: true, label: 'Suche', value: 'Ma' });
  host.setTextFocus({ open: true, label: 'Suche', value: 'Ma' });
  assert.equal(changes, 1, 'gleiche Meldung zählt nicht doppelt');
  assert.equal(host.text({ value: 'Matrix', submit: true }), true);
  assert.deepEqual(d.calls.at(-1), ['text', { value: 'Matrix', submit: true }]);
  assert.equal(host.state().text.value, 'Matrix');
  host.setTextFocus({ open: true, label: 'Anmelden', secret: true, value: 'geheim' });
  assert.equal(host.state().text.value, '', 'Passwort wird nicht an Geräte verteilt');
});

test('Befehle gehen an die Couchdeck-Handler; Warteschlange und Status gekürzt', async () => {
  const d = deps();
  const host = new WebHost(d);
  const dev = { id: 'd1', name: 'iPad' };
  await host.command('control', { cmd: 'toggle' }, dev);
  await host.command('seek', { to: 30 }, dev);
  await host.command('queue-jump', 2, dev);
  await host.command('volume', 35, dev);
  assert.deepEqual(d.calls.map((c) => c[0]), ['player:control', 'player:seek', 'player:queue-jump', 'sys:setVolume']);

  const q = await host.command('queue', undefined, dev);
  assert.deepEqual(q.items.map((x) => [x.title, x.artist, x.duration, x.cover, x.queued]), [
    ['Eins', 'A', 180, 'nd:al-1', false], ['Zwei', 'B', 0, 'jf:alb', false], ['Drei', null, 0, 'jf:c', true], ['YouTube', null, 0, null, false]]);
  assert.equal(host.coverAllowed('jf:alb'), true, 'Cover der gezeigten Warteschlange freigegeben');
  assert.equal((await host.cover('jf:alb', 120)).type, 'image/png');

  const st = await host.command('status', undefined, dev);
  assert.deepEqual(st, { storage: { free: 7e12, total: 8e12, state: 'ok' }, services: [{ name: 'Jellyfin', up: true, ms: 12, error: null }], version: null });
  d.version = () => ({ version: '0.24.0', latest: '0.25.0', update: true, checkedAt: 1, enabled: true, error: null });
  assert.deepEqual((await host.command('status', undefined, dev)).version, { version: '0.24.0', latest: '0.25.0', update: true },
    'Version mit Update-Hinweis, ohne interne Angaben');

  const info = await host.command('info', undefined, dev);
  assert.deepEqual(info.lyrics.lines, [{ at: 1.5, text: 'Hallo' }, { at: null, text: 'Welt' }]);

  await host.command('mute', undefined, dev);
  assert.deepEqual(d.calls.at(-1), ['sys:toggleMute', undefined], 'über den Handler, damit auch der Fernseher es erfährt');
  host.touch('volume', { volume: 40, mute: true }); // so meldet main.js jede Änderung
  assert.deepEqual(host.state().volume, { volume: 40, mute: true });
  await assert.rejects(host.command('sys:power', 'reboot', dev));
});

test('Farbwelt: Standard Holz, Wahl wird gespeichert und an alle Geräte verteilt', async () => {
  assert.equal(new WebHost(deps()).state().theme, 'holz', 'ohne Einstellung Holz');
  let saved = 'holz';
  const d = deps({ theme: () => saved, setTheme: (t) => { saved = t; } });
  const host = new WebHost(d);
  let changes = 0;
  host.on('state', () => changes++);
  await host.command('theme', 'ziegel', { id: 'd1', name: 'iPad' });
  assert.equal(saved, 'ziegel');
  assert.equal(host.state().theme, 'ziegel');
  assert.ok(changes >= 1, 'Geräte bekommen den neuen Zustand');
});

test('Zeiger: an die Maus des Fernsehers; ohne Zeiger (Video im Vollbild) wird Klick zu OK/Zurück', () => {
  const calls = [];
  let usable = true;
  const pointer = { usable: () => usable, move: (x, y) => calls.push(['move', x, y]), click: (b) => calls.push(['click', b]), wheel: (x, y) => calls.push(['wheel', x, y]) };
  const d = deps({ pointer });
  const host = new WebHost(d);
  assert.equal(host.state().pointer, true);
  assert.deepEqual(host.pointer({ move: [3, 4] }), { pointer: true });
  host.pointer({ click: 'left' }); host.pointer({ wheel: [0, -9] });
  assert.deepEqual(calls, [['move', 3, 4], ['click', 'left'], ['wheel', 0, -9]]);
  usable = false;
  assert.equal(host.state().pointer, false);
  assert.deepEqual(host.pointer({ move: [3, 4] }), { pointer: false });
  host.pointer({ click: 'left' }); host.pointer({ click: 'right' });
  assert.deepEqual(d.calls.filter((c) => c[0] === 'input'), [['input', 'select'], ['input', 'back']]);
  assert.equal(calls.length, 3, 'keine Mausereignisse ohne Zeiger');
});

test('Film-Infos und Hinweis am TV (gedrosselt)', async () => {
  const d = deps({ playback: { publicState: () => ({ active: true, audio: false, source: 'jellyfin', itemId: 'film1', title: 'Matrix' }) } });
  const host = new WebHost(d);
  const info = await host.command('info', undefined, { id: 'x', name: 'iPad' });
  assert.deepEqual(info, { overview: 'Handlung', year: 1999, series: null, people: [{ name: 'Keanu', role: 'Neo' }] });
  await host.command('control', { cmd: 'stop' }, { id: 'x', name: 'iPad' });
  await host.command('control', { cmd: 'stop' }, { id: 'x', name: 'iPad' });
  assert.deepEqual(d.calls.filter((c) => c[0] === 'notify'), [['notify', 'iPad: Wiedergabe beendet']]);
  host.input('up', { id: 'x', name: 'iPad' });
  assert.deepEqual(d.calls.at(-1), ['input', 'up']);
});

test('Schicken: annehmen, gleich zeigen oder Hinweis; Zeigen und Löschen aus der Liste; Zeigen-Zustand', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { Inbox } = require('./web-inbox');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-host-'));
  const inbox = new Inbox({ dir, thumb: () => ({ data: Buffer.from('jpg'), width: 10, height: 10 }) });
  const shows = [];
  let tvFree = true;
  const d = deps({ inbox, show: async (it, o) => { shows.push([it.kind, !!o?.explicit]); return tvFree; } });
  const host = new WebHost(d);
  const dev = { id: 'gast:1', name: 'iPad' };
  const r = await host.send({ data: Buffer.from('Hallo Fernseher'), name: '', show: true }, dev);
  assert.deepEqual([r.item.kind, r.shown, r.note], ['text', true, null]);
  tvFree = false;
  const r2 = await host.send({ data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)]), name: 'a.jpg', show: true }, dev);
  assert.deepEqual([r2.shown, r2.note], [false, 'Liegt am Fernseher unter „Geschickt“.']);
  assert.ok(d.calls.some((c) => c[0] === 'notify' && /„a.jpg“ geschickt/.test(c[1])));
  assert.equal(host.state().sent.count, 2);
  assert.equal(host.sentList().length, 2);
  assert.equal(host.sentThumb(r2.item.id).type, 'image/jpeg');
  assert.equal(host.sentThumb(r.item.id), null, 'Text hat keine Vorschau');
  await assert.rejects(host.command('sent-show', r2.item.id, dev), /Film/);
  tvFree = true;
  await host.command('sent-show', r2.item.id, dev);
  assert.deepEqual(shows.at(-1), ['image', true]);
  await host.command('sent-remove', r.item.id, dev);
  assert.equal(host.sentList().length, 1);
  await assert.rejects(host.command('sent-remove', r.item.id, dev), /Nicht/);

  host.setShow({ open: true, id: r2.item.id, kind: 'image', name: 'a.jpg', page: 1, pages: null, zoom: 1.3456, slideshow: true, böse: 'x' });
  assert.deepEqual(host.state().show, { open: true, id: r2.item.id, kind: 'image', name: 'a.jpg', page: 1, pages: null, zoom: 1.35, slideshow: true });
  host.setShow({ open: false });
  assert.deepEqual(host.state().show, { open: false });
});

test('W2b: Film-Kurzangaben im Zustand, Wecker und Jam als Befehle', async () => {
  const film = { skip: 'Intro', nextEp: true, sleep: '30 min' };
  const snap = { version: 4, mode: 'playing', guests: 2, current: { id: 'e1', trackId: 't1', title: 'Song', artist: 'A', cover: 'c'.repeat(32), by: 'Flo' }, queue: [{ id: 'e2', trackId: 't2', title: 'Zwei', cover: '../x', by: 'Max' }], volumeLimit: 70, guestList: [{ id: 'g1', name: 'Flo', blocked: false }] };
  const jam = { active: true, jam: { snapshot: () => snap } };
  const views = [];
  const alarms = { view: () => ({ items: [], next: { at: 5, label: 'Mo–Fr 06:45', name: 'Morgens' } }), upsert: (a) => { views.push(a); return { items: [a] }; }, setOn: () => ({}), remove: () => ({}) };
  const d = deps({
    playback: { publicState: () => ({ active: true, audio: false, source: 'jellyfin', title: 'Film', itemId: 'f'.repeat(32), pos: 1, duration: 100, front: 'video' }) },
    filmBrief: () => film, film: async () => ({ chapters: [] }), filmAct: async (a) => ({ did: a }), alarms, jam,
  });
  d.handlers = new Proxy({}, { get: (_, name) => async (arg) => { d.calls.push([name, arg]); return name.startsWith('jam:') && name !== 'jam:pick' ? { active: true, sessionId: 's1', qrUrl: 'http://x/j', qr: 'data:image/png;base64,AA', state: snap } : { tracks: [{ id: 't9', title: 'Neu', cover: 'b'.repeat(32) }], albums: [] }; } });
  const host = new WebHost(d);
  const st = host.state();
  assert.equal(st.now.skip, 'Intro'); assert.equal(st.now.nextEp, true); assert.equal(st.now.sleep, '30 min');
  assert.deepEqual(st.jam, { active: true, version: 4, guests: 2, queued: 1 });
  assert.deepEqual(st.alarm, { at: 5, label: 'Mo–Fr 06:45', name: 'Morgens' });
  const who = { id: 'd', name: 'iPad', rights: new Set(['player']) };
  assert.deepEqual(await host.command('film-act', { skip: true }, who), { did: { skip: true } });
  assert.deepEqual(d.calls.at(-1), ['notify', 'iPad: übersprungen']);
  await host.command('alarm-save', { time: '07:00' }, who);
  assert.equal(views[0].time, '07:00');
  const v = await host.command('jam', null, who);
  assert.equal(v.active, true); assert.equal(v.url, 'http://x/j'); assert.equal(v.qr, 'data:image/png;base64,AA');
  assert.equal(v.current.cover, 'jf:' + 'c'.repeat(32));
  assert.equal(host.coverAllowed('jf:' + 'c'.repeat(32)), true);
  assert.equal(v.queue[0].cover, null, 'unsichere Cover-ID fällt weg');
  assert.deepEqual(v.guests, [{ id: 'g1', name: 'Flo', blocked: false }]);
  await host.command('jam-add', { trackId: 't9' }, who);
  assert.deepEqual(d.calls.at(-1), ['jam:select-track', { sessionId: 's1', trackId: 't9', playNow: false }]);
  const pick = await host.command('jam-pick', { q: 'neu' }, who);
  assert.equal(pick.tracks[0].cover, 'jf:' + 'b'.repeat(32));
  await host.command('jam-start', { fromPlayer: true }, who);
  assert.ok(d.calls.some((c) => c[0] === 'jam:from-player'));
});

test('Couchdeck-Display: Herz für den laufenden Navidrome-Titel, sonst Fehler', async () => {
  const d = deps({ likedOf: (id) => id === 'nd-abc' });
  const starred = { v: false };
  d.handlers = new Proxy({}, { get: (_, name) => async (arg) => {
    d.calls.push([name, arg]);
    if (name === 'nd:starred') return { starred: starred.v };
    if (name === 'nd:star') { starred.v = arg.on; return { starred: arg.on }; }
    return null;
  } });
  const host = new WebHost(d);
  assert.equal(host.state().now.liked, true, 'aus dem Zwischenspeicher');
  const dev = { id: 'x', name: 'Display', rights: new Set(['player']) };
  assert.deepEqual(await host.command('like', undefined, dev), { liked: true });
  assert.deepEqual(d.calls.at(-1), ['nd:star', { id: 'nd-abc', on: true }]);
  assert.deepEqual(await host.command('like', { on: false }, dev), { liked: false });
  const film = new WebHost(deps({ playback: { publicState: () => ({ active: true, audio: false, source: 'jellyfin', itemId: 'f'.repeat(32), title: 'Film' }) } }));
  await assert.rejects(film.command('like', undefined, dev), /nur bei Musik über Navidrome/);
  assert.equal(film.state().now.liked, undefined, 'bei Video kein Herz');
});
