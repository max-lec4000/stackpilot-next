#!/usr/bin/env node
'use strict';
// Weboberfläche im Browser prüfen (WebKit = Safari-Technik, und Chromium) – nur in der Test-VM.
// Startet den echten Webdienst (web-server.js, web-devices.js) mit einem Schein-Couchdeck (Zustand, Befehle)
// und bedient die Seite wie ein iPad: Stufen ohne Koppeln, koppeln, Start-Kacheln, Farbwelten, Wischen, Steuerkreuz/Touchpad,
// Texteingabe, „Läuft gerade“, Schicken (Dateien, Text, Liste „Geschickt“, Zeigen am TV), Stöbern, Status.
//   node scripts/testvm/couchdeck-web-ui-check.cjs <playwright-ordner> [bilder-ordner]
// Playwright liegt außerhalb des Repos (z. B. ~/cd-web-pw, `npm i playwright` + `npx playwright install --with-deps webkit chromium`).
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');

assert.ok(['sp-test', 'test-ubuntu'].includes(os.hostname()), 'Nur in einer Test-VM');
const PW = process.argv[2];
const SHOTS = process.argv[3] || '';
assert.ok(PW && fs.existsSync(path.join(PW, 'node_modules', 'playwright')), 'Playwright-Ordner angeben');
const { webkit, chromium } = require(path.join(PW, 'node_modules', 'playwright'));
const root = path.join(__dirname, '..', '..', 'apps', 'couchdeck', 'src', 'main');
const { WebServer } = require(path.join(root, 'web-server.js'));
const { Devices } = require(path.join(root, 'web-devices.js'));
const { Inbox } = require(path.join(root, 'web-inbox.js'));

// ---------- Schein-Couchdeck ----------
const host = new EventEmitter();
const log = [];
let paused = false; let pos = 42; let vol = 35; let textOpen = false; let textValue = '';
const QUEUE = ['Erster Ton', 'Zweiter Ton', 'Dritter Ton', 'Vierter Ton', 'Fünfter Ton'];
let index = 1;
let openMode = 'send'; // Einstellung „ohne Koppeln“
let showState = { open: false };
let theme = 'holz'; // Farbwelt (web.theme)
let pointerOk = true; // Zeiger möglich (kein Video im Vollbild)
let ptr = { x: 0, y: 0, clicks: [], wheel: 0 };
// W2b: Film am TV (statt Musik), Jam, Wecker
let filmMode = false; let filmSkip = 'Intro'; let filmSleep = null;
const FILM = {
  chapters: [{ name: 'Anfang', start: 0 }, { name: 'Mitte', start: 600 }, { name: 'Ende', start: 3000 }],
  audio: [{ index: 1, label: 'Deutsch', on: true }, { index: 2, label: 'Englisch', on: false }],
  subs: [{ index: -1, label: 'Aus', on: true }, { index: 3, label: 'Deutsch', on: false }],
  trick: { width: 320, w: 320, h: 180, cols: 10, rows: 10, count: 540, interval: 10 },
};
let jamOn = false; let jamVer = 1;
let jamQueue = [];
const jamView = () => (jamOn ? { active: true, sessionId: 's1', url: 'http://192.0.2.5:8765/j/abc', qr: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="2" height="2"/><rect x="2" y="2" width="2" height="2"/></svg>').toString('base64'),
  version: jamVer, current: { id: 'e0', trackId: 't0', title: 'Jam-Song', artist: 'Band', cover: 'nd:al-1', by: 'Flo' }, queue: jamQueue, volumeLimit: 70,
  guests: [{ id: 'g1', name: 'Flo', blocked: false }], mode: 'playing' } : { active: false });
let alarmList = [];
const alarmView = () => ({ items: alarmList.map((a) => ({ ...a, label: (a.days.length ? 'Mo–Fr' : 'einmal') + ' ' + a.time, next: a.on ? Date.now() + 3600e3 : null })),
  next: alarmList.find((a) => a.on) ? { at: Date.now() + 3600e3, label: 'Mo–Fr ' + alarmList.find((a) => a.on).time, name: alarmList.find((a) => a.on).source.name } : null });
const PL = (id, title, pinned = false) => ({ type: 'music', kind: 'playlist', id, title, sub: '3 Titel', image: null, pinned });
const pins = new Set();
const PLAYLISTS = [['nd-p1', 'Morgens'], ['nd-p2', 'Abends am Fluss'], ['nd-p3', 'Sport schnell'], ['nd-p4', 'Putzmusik']];
const plItems = () => PLAYLISTS.map(([id, t]) => PL(id, t, pins.has(id)));
const alb = (i, why) => ({ type: 'music', kind: 'album', id: `nd-x${i}`, title: `Album ${i}`, sub: 'Band · 2001', image: 'nd:al-1', ...(why ? { why } : {}) });
let tipRound = 0;
const musicHome = () => ({ source: 'nd', radio: true, cats: ['playlists', 'albums', 'artists', 'tracks', 'genres'],
  daily: [1, 2, 3].map((n) => ({ ...PL(`nd-d${n}`, `Tagesmix ${n}`), sub: '25 Titel', image: 'nd:al-1' })), smart: [],
  favorites: plItems().filter((x) => x.pinned), recent: [alb(1), PL('nd-p3', 'Sport schnell'), alb(2)],
  tips: [0, 1, 2, 3].map((n) => alb(10 + n + tipRound * 10, ['Länger nicht gehört', 'Neu in der Bibliothek', 'Überraschung', 'Aus deinen Playlists'][n])),
  playlists: plItems(),
  mixes: [{ type: 'mix', kind: 'starred', id: 'starred', title: 'Lieblinge', sub: '♥ markierte Titel', image: null }, { type: 'mix', kind: 'all', id: 'all', title: 'Zufall aus allem', sub: '', image: null }],
  genres: [{ type: 'mix', kind: 'genre', id: 'Hip Hop', title: 'Hip Hop', sub: '40 Titel', image: null }] });
const musicList = (a) => {
  if (a.kind === 'playlists') return { groups: [{ title: 'Deine Playlists', items: plItems() }, { title: 'Automatische Mixe', items: [PL('nd-d1', 'Tagesmix 1')] }], more: false };
  if (a.kind === 'genres') return { items: musicHome().genres, more: false };
  const o = a.offset || 0; const n = Math.min(60, 150 - o);
  return { items: Array.from({ length: n }, (_, i) => (a.kind === 'tracks' ? { ...B_TRACK, id: `nd-t${o + i}`, title: `Lied ${o + i}` } : { ...alb(o + i), kind: a.kind === 'artists' ? 'artist' : 'album' })), more: o + n < 150 };
};
const inbox = new Inbox({
  dir: fs.mkdtempSync(path.join(os.tmpdir(), 'cd-web-ui-')) + '/geschickt',
  thumb: (buf) => ({ data: buf, width: 640, height: 480 }), // Vorschau = Foto selbst (ohne Electron)
  pdf: { info: async () => ({ pages: 3 }), render: async () => { throw new Error('ohne Poppler'); } },
});
const svgCover = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c96"/><circle cx="5" cy="5" r="3" fill="#335"/></svg>');
host.state = () => ({
  screen: true,
  theme,
  pointer: pointerOk,
  now: filmMode ? { front: 'video', music: false, title: 'Testfilm', artist: null, paused, pos, duration: 5400, source: 'jellyfin', itemId: 'a'.repeat(32), cover: 'nd:al-1', skip: filmSkip, nextEp: true, sleep: filmSleep }
    : { front: 'music', music: true, title: QUEUE[index], artist: 'Testband', paused, pos, duration: 200, source: 'navidrome', itemId: 'nd-x' + index, cover: 'nd:al-1' },
  jam: { active: jamOn, version: jamVer, guests: jamOn ? 1 : 0, queued: jamQueue.length },
  alarm: alarmView().next,
  queue: { active: true, index, queued: 1, count: QUEUE.length, shuffle: false, repeat: 'all' },
  volume: { volume: vol, mute: false },
  text: { open: textOpen, label: 'Suche', secret: false, value: textValue },
  show: showState,
  sent: { count: inbox.items.length, last: inbox.items.reduce((m, it) => Math.max(m, it.at), 0) },
});
host.send = async ({ data, name, show }, d) => {
  const item = await inbox.add({ data, name, from: d.name });
  log.push(`send:${item.kind}:${d.name}:${show ? 'zeigen' : 'ablegen'}`);
  if (show) { showState = { open: true, id: item.id, kind: item.kind, name: item.name, page: 1, pages: item.pages, zoom: 1, slideshow: false }; }
  host.emit('state');
  return { item, shown: !!show, note: show ? null : 'Liegt am Fernseher unter „Geschickt“.' };
};
host.sentList = () => inbox.list();
host.sentThumb = (id) => { const it = inbox.get(id); return it?.thumb ? { type: 'image/jpeg', data: fs.readFileSync(inbox.filePath(it, 'thumb')) } : null; };
host.input = async (a) => { log.push('input:' + a); };
host.pointer = async (p) => {
  if (!pointerOk) { if (p.click) log.push('input:' + (p.click === 'right' ? 'back' : 'select')); return { pointer: false }; }
  if (p.move) { ptr.x += p.move[0]; ptr.y += p.move[1]; }
  if (p.click) ptr.clicks.push(p.click);
  if (p.wheel) ptr.wheel += p.wheel[1];
  return { pointer: true };
};
host.text = ({ value, submit }) => { if (!textOpen) return false; textValue = value; log.push(`text:${value}${submit ? ':⏎' : ''}`); host.emit('state'); return true; };
host.coverAllowed = (ref) => ref === 'nd:al-1';
host.cover = async () => ({ type: 'image/svg+xml', data: svgCover });
host.trickTile = async (w, i) => (w === 320 && i < 6 ? { type: 'image/svg+xml', data: svgCover } : null);
host.command = async (name, arg, who) => {
  log.push('cmd:' + name + (arg !== undefined ? ':' + JSON.stringify(arg) : ''));
  if (name.startsWith('browse-')) return browseCommand(name, arg, who);
  if (name === 'music-home') { if (arg?.refresh) tipRound += 1; return musicHome(); }
  if (name === 'music-list') return musicList(arg);
  if (name === 'music-pin') { if (arg.on) pins.add(arg.id); else pins.delete(arg.id); return { pinned: arg.on, note: arg.on ? 'Bei den Lieblings-Playlists' : 'Entfernt' }; }
  if (name === 'film') return FILM;
  if (name === 'film-act') {
    if (arg.skip) filmSkip = null;
    if (arg.sleep) filmSleep = filmSleep ? null : '15 min';
    if (arg.audio != null) for (const a of FILM.audio) a.on = a.index === arg.audio;
    if (arg.sub != null) for (const a of FILM.subs) a.on = a.index === arg.sub;
    host.emit('state');
    return arg.skip || arg.next ? null : FILM;
  }
  if (name === 'alarms') return alarmView();
  if (name === 'alarm-save') { const a = { ...arg, id: arg.id || 'abcdef0123' + String(alarmList.length).padStart(2, '0') }; alarmList = [...alarmList.filter((x) => x.id !== a.id), a]; host.emit('state'); return alarmView(); }
  if (name === 'alarm-on') { alarmList = alarmList.map((x) => (x.id === arg.id ? { ...x, on: arg.on } : x)); host.emit('state'); return alarmView(); }
  if (name === 'alarm-remove') { alarmList = alarmList.filter((x) => x.id !== arg); host.emit('state'); return alarmView(); }
  if (name === 'jam') return jamView();
  if (name === 'jam-start') { jamOn = true; jamVer++; jamQueue = [{ id: 'e1', trackId: 't1', title: 'Wunsch Eins', artist: 'A', cover: null, by: 'Flo' }, { id: 'e2', trackId: 't2', title: 'Wunsch Zwei', artist: 'B', cover: 'nd:al-1', by: 'Max' }]; host.emit('state'); return jamView(); }
  if (name === 'jam-stop') { jamOn = false; jamVer++; host.emit('state'); return jamView(); }
  if (name === 'jam-act') { if (arg.type === 'remove') jamQueue = jamQueue.filter((e) => e.id !== arg.entryId); jamVer++; host.emit('state'); return jamView(); }
  if (name === 'jam-pick') return { tracks: arg?.q ? [{ id: 'c'.repeat(32), title: 'Gefundenes Lied', artist: 'Band', cover: 'nd:al-1' }] : [], albums: [{ id: 'd'.repeat(32), title: 'Neues Album', artist: 'Band', cover: 'nd:al-1' }] };
  if (name === 'jam-album') return { tracks: [{ id: 'e'.repeat(32), title: 'Albumtitel', artist: 'Band', cover: null }] };
  if (name === 'jam-add') { jamQueue = [...jamQueue, { id: 'e' + (jamQueue.length + 3), trackId: arg.trackId, title: 'Gefundenes Lied', artist: 'Band', cover: null, by: null }]; jamVer++; host.emit('state'); return jamView(); }
  if (name === 'control' && arg.cmd === 'toggle') { paused = !paused; host.emit('state'); }
  if (name === 'control' && arg.cmd === 'next') { index = Math.min(index + 1, QUEUE.length - 1); pos = 0; host.emit('state'); }
  if (name === 'seek') { pos = arg.to; host.emit('state'); }
  if (name === 'volume') { vol = arg; host.emit('state'); }
  if (name === 'queue-jump') { index = arg; host.emit('state'); }
  if (name === 'queue') return { index, queued: 1, shuffle: false, repeat: 'all', items: QUEUE.map((t, i) => ({ i, title: t, artist: 'Testband', duration: 180 + i, cover: 'nd:al-1', queued: i === index + 1 })) };
  if (name === 'info') return { lyrics: { synced: true, source: 'Test', lines: [{ at: 0, text: 'Erste Zeile' }, { at: 40, text: 'Jetzt läuft diese Zeile' }, { at: 60, text: 'Danach diese' }] } };
  if (name === 'theme') { theme = arg; host.emit('state'); return null; }
  if (name === 'sent-remove') { inbox.remove(arg); host.emit('state'); return null; }
  if (name === 'sent-show') { const it = inbox.get(arg); showState = { open: true, id: it.id, kind: it.kind, name: it.name, page: 1, pages: it.pages, zoom: 1, slideshow: false }; host.emit('state'); return null; }
  if (name === 'status') return { storage: { free: 7.09e12, total: 7.8e12, state: 'ok' }, services: [{ name: 'Jellyfin', up: true, ms: 8, error: null }, { name: 'Seerr', up: false, ms: null, error: 'nicht erreichbar' }] };
  return null;
};

// Stöbern (W2): nachgebaute Antworten von web-browse.js
const B_FILM = { type: 'jf', kind: 'movie', id: 'a'.repeat(32), title: 'Testfilm', sub: '2020 · Film', image: 'nd:al-1', progress: 0.05, later: false };
const B_SERIES = { type: 'jf', kind: 'series', id: 'b'.repeat(32), title: 'Testserie', sub: 'Serie', image: null, later: true };
const B_ALBUM = { type: 'music', kind: 'album', id: 'nd-al1', title: 'Platte', sub: 'Band · 1999', image: 'nd:al-1' };
const B_TRACK = { type: 'music', kind: 'track', id: 'nd-t1', title: 'Lied', sub: 'Band · Platte', albumId: 'nd-al1', image: 'nd:al-1' };
const B_SEERR = { type: 'seerr', kind: 'movie', id: 603, title: 'Neu im Kino', sub: '2024 · Film', image: null, status: 1 };
const B_LID = { type: 'lidarr', kind: 'album', id: '11111111-1111-1111-1111-111111111111', title: 'Wunschalbum', sub: 'Band · 2001', image: null, state: null };
let browseLater = false;
function browseCommand(name, arg, who) {
  const musicOnly = !who.rights.has('browse');
  if (name === 'browse-home') return musicOnly ? { resume: [], later: [], ytLater: [], requests: null, wishes: null, seerr: true, lidarr: true, youtube: false }
    : { resume: [B_FILM], later: [B_SERIES], ytLater: [], requests: [{ ...B_SEERR, status: 2, requestStatus: 1 }], wishes: null, seerr: true, lidarr: true, youtube: false };
  if (name === 'browse-search') {
    if (arg.scope === 'lidarr') return { q: arg.q, lidarr: [B_LID] };
    const found = plItems().filter((x) => x.title.toLowerCase().includes(arg.q.toLowerCase()));
    const k = arg.kind; const music = { playlists: !k || k === 'playlists' ? found : [], artists: [], albums: !k || k === 'albums' ? [B_ALBUM] : [], tracks: !k || k === 'tracks' ? [B_TRACK] : [] };
    return musicOnly || arg.scope === 'music' ? { q: arg.q, music } : { q: arg.q, video: [{ ...B_FILM, later: browseLater }, B_SERIES], music, seerr: [B_SEERR] };
  }
  if (name === 'browse-detail') {
    if (arg.type === 'jf') return { ...B_FILM, later: browseLater, overview: 'Eine Handlung.', year: 2020, runtime: 100, genres: ['Drama'], resume: 300 };
    if (arg.type === 'music') return { ...(arg.kind === 'playlist' ? { pinned: pins.has(arg.id) } : {}), tracks: [B_TRACK, { ...B_TRACK, id: 'nd-t2', title: 'Zwei' }] };
    if (arg.type === 'seerr') return { ...B_SEERR, overview: 'Neu.' };
    return {};
  }
  if (name === 'browse-act') {
    if (arg.action === 'later') { browseLater = !browseLater; return { later: browseLater, note: browseLater ? 'Für später am TV gemerkt' : 'Von der Merkliste entfernt' }; }
    return { note: { play: 'Läuft am Fernseher', next: 'Kommt als Nächstes', queue: 'In der Warteschlange', request: 'Angefragt', want: 'Gewünscht – Lidarr sucht das Album.' }[arg.action] || 'ok', state: arg.action === 'want' ? 'searching' : undefined };
  }
  return undefined;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* weiter */ } await sleep(150); }
  throw new Error(what + ' nicht erreicht');
}
const results = [];
// Bereich wechseln: die Bereichsliste ist unsichtbar (keine Punkte unten) – wie Wischen/Kachel über die Liste selbst
const tabTo = (page, tab) => page.$eval(`.tab[data-tab=${tab}]`, (b) => b.click());
async function step(name, fn) {
  try { await fn(); results.push(true); console.log('✓', name); } catch (e) { results.push(false); console.log('✗', name, '–', process.env.CD_DEBUG ? e.message.split('\n').slice(0, 14).join('\n    ') : e.message.split('\n')[0]); }
}

(async () => {
  const devices = new Devices();
  const server = new WebServer({ devices, host, openMode: () => openMode });
  const port = await server.start(0);
  const base = `http://127.0.0.1:${port}`;
  // WebKit-Bildschirmfotos von Playwright schleusen ein eigenes Stylesheet ein, das die CSP der Seite (richtig) ablehnt.
  // Diese Meldungen entstehen nur während eines Fotos und werden dort ausgefiltert; ohne Fotos läuft die Prüfung ohne Filter.
  let shooting = false;
  const shot = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    shooting = true;
    try { await page.screenshot({ path: path.join(SHOTS, name + '.png'), caret: 'initial', animations: 'allow' }); await page.waitForTimeout(100); }
    finally { shooting = false; }
  };

  for (const [engine, browserType] of [['webkit', webkit], ['chromium', chromium]]) {
    index = 1; pos = 42; paused = false; vol = 35; openMode = 'send'; showState = { open: false }; theme = 'holz'; pointerOk = true;
    filmMode = false; filmSkip = 'Intro'; filmSleep = null; jamOn = false; jamQueue = []; alarmList = []; // gleicher Ausgangszustand je Browser
    for (const it of inbox.list()) inbox.remove(it.id);
    const browser = await browserType.launch();
    const errors = [];
    // iPad 8. Generation: 810×1080 CSS-Pixel (hoch), 1080×810 (quer), Touch
    const ctx = await browser.newContext({ viewport: { width: 1080, height: 810 }, deviceScaleFactor: 2, hasTouch: true, isMobile: engine === 'webkit',
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !(shooting && /Refused to apply a stylesheet/.test(m.text()))) errors.push(m.text()); });
    const tag = (n) => `${engine}: ${n}`;

    await step(tag('Ohne Koppeln (Nur Schicken): nur Schicken/Status; Koppeln per Code (falscher, dann richtiger)'), async () => {
      await page.goto(base + '/');
      await page.waitForSelector('#tabs:not([hidden])', { state: 'attached' });
      assert.equal(await page.isVisible('#tabs'), false, 'keine Punkte unten');
      const visible = await page.$$eval('.tab', (b) => b.filter((x) => !x.hidden).map((x) => x.dataset.tab));
      assert.deepEqual(visible, ['home', 'send', 'status'], 'Stufe „Nur Schicken“');
      await tabTo(page, 'status');
      await page.click('#pair-start');
      await page.waitForSelector('#screen-pair:not([hidden])');
      assert.equal(await page.isVisible('#pair-skip'), true, 'ohne Koppeln weiter möglich');
      assert.equal(await page.inputValue('#name-input'), 'iPad', 'Name vorbelegt');
      const p = devices.startPairing();
      await page.fill('#code-input', p.code === '000000' ? '000001' : '000000');
      await page.click('#pair-form button[type=submit]');
      await page.waitForSelector('#pair-error:not([hidden])');
      if (engine === 'webkit') await shot(page, 'web-koppeln-ipad');
      await page.fill('#code-input', p.code);
      await page.fill('#name-input', 'iPad ' + engine);
      await page.click('#pair-form button[type=submit]');
      await page.waitForSelector('#tabs:not([hidden])', { state: 'attached' });
      assert.equal(devices.list().at(-1).name, 'iPad ' + engine);
      await until(async () => (await page.$$eval('.tab', (b) => b.filter((x) => !x.hidden).length)) === 6, 3000, 'alle Bereiche nach dem Koppeln');
    });

    await step(tag('Start: Kacheln, Läuft gerade mit Lautstärke −/+, Weiterschauen, Materialverzierung, Kachel → Bereich, Wischen'), async () => {
      await tabTo(page, 'home');
      await page.waitForSelector('#screen-home:not([hidden])');
      await until(async () => (await page.textContent('#h-title')) === QUEUE[index], 3000, 'Titel in der Kachel');
      await until(() => page.evaluate(() => document.getElementById('h-cover').naturalWidth > 0), 3000, 'Cover in der Kachel');
      await until(async () => (await page.textContent('#h-resume-title')) === 'Testfilm', 3000, 'Weiterschauen');
      const tiles = await page.$$eval('#screen-home .tile.small', (b) => b.filter((x) => !x.hidden).map((x) => x.querySelector('.tlabel').textContent).join());
      assert.equal(tiles, 'Kino,Musik,Geschickt,Merkliste,Status', 'Kacheln (YouTube aus)');
      assert.equal(await page.textContent('#t-later-sub'), '1 für später');
      await until(() => page.evaluate(() => !!document.querySelector('#deko symbol#holz-hero') && !!document.querySelector('#h-now use[href="#holz-hero"]') && !!document.querySelector('#wall use[href="#holz-wall"]')), 4000, 'Holz-Verzierung geladen');
      log.length = 0;
      await page.click('#h-now .vol-step[data-step="5"]');
      await until(() => log.includes('cmd:volume:40'), 3000, 'Lauter in 5er-Schritten');
      assert.equal(await page.textContent('#h-now .vol-num'), '40 %');
      await page.click('#h-play');
      await until(() => log.includes('cmd:control:{"cmd":"toggle"}'), 3000, 'Pause von der Startseite');
      await until(async () => (await page.getAttribute('#h-play', 'aria-label')) === 'Abspielen', 3000, 'Pause angezeigt');
      await page.click('#h-play');
      await until(async () => (await page.getAttribute('#h-play', 'aria-label')) === 'Pause', 3000, 'läuft wieder');
      await shot(page, `web-start-${engine}`);
      await page.click('#screen-home [data-go="browse:video"]');
      await page.waitForSelector('#screen-browse:not([hidden])');
      assert.equal(await page.getAttribute('#br-scopes [data-scope=video]', 'aria-pressed'), '', 'Kino → Filme & Serien');
      assert.equal(await page.textContent('#area-title'), 'Stöbern');
      await page.click('#go-home');
      await page.waitForSelector('#screen-home:not([hidden])');
      // Wischen nach links = nächster Bereich (Läuft gerade), nach rechts zurück
      const swipe = (dx) => page.evaluate((d) => {
        const mk = (x) => [new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 400 })];
        document.body.dispatchEvent(new TouchEvent('touchstart', { touches: mk(600), changedTouches: mk(600), bubbles: true }));
        document.body.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: mk(600 + d), bubbles: true }));
        return true;
      }, dx).catch(() => false);
      if (await swipe(-200)) {
        await page.waitForSelector('#screen-now:not([hidden])');
        await swipe(200);
        await page.waitForSelector('#screen-home:not([hidden])');
      } else console.log('  (Wischen: TouchEvent hier nicht nachstellbar – übersprungen)');
    });

    await step(tag('Farbwelt wählen (Status): Ziegel lädt seine Verzierung, Schlicht ohne, zurück zu Holz'), async () => {
      await tabTo(page, 'status');
      log.length = 0;
      await page.click('.swatch[data-theme=ziegel]');
      await until(() => log.includes('cmd:theme:"ziegel"'), 3000, 'Befehl theme');
      assert.equal(await page.getAttribute('body', 'data-theme'), 'ziegel');
      await until(() => page.evaluate(() => !!document.querySelector('#deko symbol#ziegel-s1') && !!document.querySelector('use[href="#ziegel-wall"]')), 4000, 'Ziegel-Verzierung');
      if (engine === 'webkit') await shot(page, 'web-status-ziegel-ipad');
      await page.click('.swatch[data-theme=moos]');
      await until(() => page.evaluate(() => !!document.querySelector('use[href="#moos-wall"]')), 4000, 'Moos-Verzierung');
      await tabTo(page, 'home');
      if (engine === 'webkit') { await sleep(600); await shot(page, 'web-start-moos-ipad'); }
      await tabTo(page, 'status');
      await page.click('.swatch[data-theme=messing]');
      await until(() => page.evaluate(() => !!document.querySelector('use[href="#messing-wall"]')), 4000, 'Messing-Verzierung');
      await tabTo(page, 'home');
      if (engine === 'webkit') { await sleep(600); await shot(page, 'web-start-messing-ipad'); }
      await tabTo(page, 'status');
      await page.click('.swatch[data-theme=grau]');
      await until(() => page.evaluate(() => !document.querySelector('use[href]') && !document.querySelector('#deko svg')), 3000, 'Schlicht ohne Verzierung');
      await tabTo(page, 'home');
      if (engine === 'webkit') { await sleep(600); await shot(page, 'web-start-schlicht-ipad'); }
      await tabTo(page, 'status');
      await page.click('.swatch[data-theme=holz]');
      await until(() => page.evaluate(() => !!document.querySelector('use[href="#holz-wall"]')), 4000, 'wieder Holz');
      assert.equal(await page.evaluate(() => localStorage.getItem('cdweb.theme')), 'holz');
    });

    await step(tag('Fernbedienung: Touchpad bewegt den Zeiger (relativ, beschleunigt), tippen = Klick; Video: wischen = Richtung; Steuerkreuz daneben'), async () => {
      await tabTo(page, 'remote');
      await page.waitForSelector('#mini:not([hidden])');
      assert.equal(await page.textContent('#mini-title'), QUEUE[index]);
      await until(() => page.evaluate(() => document.getElementById('mini-cover').naturalWidth > 0), 3000, 'Cover in der Mini-Leiste');
      assert.equal(await page.isVisible('#touchpad'), true, 'Touchpad ist die große Fläche');
      assert.equal(await page.isVisible('#dpad'), true, 'Steuerkreuz daneben');
      const pad = await page.locator('#touchpad').boundingBox(); const dp = await page.locator('#dpad').boundingBox();
      assert.ok(dp.x >= pad.x + pad.width || dp.y >= pad.y + pad.height, 'Steuerkreuz liegt nicht im Touchpad');
      assert.match(await page.textContent('#pad-hint'), /tippen = klicken/);
      const cx = pad.x + pad.width / 2; const cy = pad.y + pad.height / 2;
      ptr = { x: 0, y: 0, clicks: [], wheel: 0 };
      // langsam 100 px nach rechts, dann schnell 100 px nach links: schnell = weiter (Beschleunigung)
      await page.mouse.move(cx - 50, cy); await page.mouse.down();
      for (let i = 1; i <= 20; i++) { await page.mouse.move(cx - 50 + i * 5, cy); await sleep(16); }
      await page.mouse.up();
      await until(() => ptr.x >= 150, 3000, 'Zeiger bewegt sich (langsam): ' + ptr.x);
      const slow = ptr.x;
      await page.mouse.move(cx + 50, cy + 20); await page.mouse.down(); await page.mouse.move(cx - 50, cy + 20, { steps: 2 }); await page.mouse.up();
      await sleep(300);
      assert.ok(slow - ptr.x > slow * 1.2, `schnell weiter als langsam (langsam ${slow}, danach ${ptr.x})`);
      assert.ok(Math.abs(ptr.y) < 20, 'waagrecht bleibt waagrecht: ' + ptr.y);
      await page.mouse.click(cx, cy);
      await until(() => ptr.clicks.includes('left'), 3000, 'Tippen = Klick');
      log.length = 0;
      await page.click('.dpad [data-key=up]');
      await page.click('.keys [data-key=back]');
      await until(() => log.includes('input:up') && log.includes('input:back'), 3000, 'Steuerkreuz und Tasten');
      await shot(page, `web-fernbedienung-${engine}`);
      // Video im Vollbild am TV: kein Zeiger → wischen = Richtung, tippen = OK
      pointerOk = false; host.emit('state');
      await until(async () => /Video läuft/.test(await page.textContent('#pad-hint')), 3000, 'Hinweis „Video läuft“');
      log.length = 0;
      await page.mouse.move(cx - 60, cy); await page.mouse.down(); await page.mouse.move(cx + 60, cy, { steps: 8 }); await page.mouse.up();
      await page.mouse.click(cx, cy);
      await until(() => log.includes('input:select'), 3000, 'Tippen = OK');
      assert.ok(log.filter((x) => x === 'input:right').length >= 2, 'wischen = Richtung: ' + log.join(','));
      pointerOk = true; host.emit('state');
      await until(async () => /tippen = klicken/.test(await page.textContent('#pad-hint')), 3000, 'wieder Zeiger');
    });

    await step(tag('Texteingabe öffnet sich, wenn am TV ein Textfeld offen ist'), async () => {
      textOpen = true; textValue = ''; host.emit('state');
      await page.waitForSelector('#text-sheet:not([hidden])');
      await page.fill('#text-input', 'Matrix');
      await until(() => textValue === 'Matrix', 3000, 'Text am TV');
      if (engine === 'webkit') await shot(page, 'web-tippen-ipad');
      await page.press('#text-input', 'Enter');
      await until(() => log.includes('text:Matrix:⏎'), 3000, 'Bestätigen');
      assert.equal(await page.isHidden('#text-sheet'), true);
      textOpen = false; host.emit('state');
    });

    await step(tag('Läuft gerade: Cover, Zeitleiste, Pause, Lautstärke, Warteschlange, Liedtext'), async () => {
      await tabTo(page, 'now');
      await page.waitForSelector('#now:not([hidden])');
      assert.equal(await page.textContent('#now-title'), QUEUE[index]);
      await until(() => page.evaluate(() => document.getElementById('now-cover').naturalWidth > 0), 3000, 'Cover geladen');
      assert.match(await page.textContent('#area-badge'), /Musik am Fernseher/);
      await until(async () => (await page.locator('#next-list li').count()) === 2, 3000, 'Als Nächstes (Vorschau)');
      assert.match(await page.textContent('#next-list'), new RegExp(QUEUE[index + 1]));
      log.length = 0;
      await page.click('#now-play');
      await until(() => log.includes('cmd:control:{"cmd":"toggle"}'), 3000, 'Pause');
      await until(async () => (await page.getAttribute('#now-play', 'aria-label')) === 'Abspielen', 3000, 'Pause angezeigt');
      const sb = await page.locator('#seek').boundingBox();
      await page.mouse.click(sb.x + sb.width * 0.5, sb.y + sb.height / 2);
      await until(() => log.some((x) => /^cmd:seek:\{"to":(99|100|101),"target":"music"\}$/.test(x)), 3000, 'Spulen auf die Mitte');
      await page.evaluate(() => { const v = document.getElementById('vol'); v.value = '60'; v.dispatchEvent(new Event('input', { bubbles: true })); });
      await until(() => log.includes('cmd:volume:60'), 3000, 'Lautstärke');
      await until(async () => (await page.textContent('#h-now .vol-num')) === '60 %', 3000, 'gleicher Wert auf dem Start');
      await shot(page, `web-laeuft-gerade-${engine}`);
      await page.click('#next-tile');
      await page.waitForSelector('#now-sheet:not([hidden])');
      await until(async () => (await page.locator('#queue .qrow').count()) >= 3, 3000, 'Warteschlange');
      assert.match(await page.textContent('#queue .qrow.current'), new RegExp(QUEUE[index]));
      await page.click('#queue .qrow:nth-child(3) .qtext');
      await until(() => log.some((x) => x.startsWith('cmd:queue-jump:')), 3000, 'Springen');
      await page.click('.side-tab[data-side=lyrics]');
      await until(async () => (await page.locator('#lyrics .lline').count()) === 3, 3000, 'Liedtext');
      pos = 45; host.emit('state');
      await until(async () => (await page.textContent('#lyrics .lline.on')) === 'Jetzt läuft diese Zeile', 6000, 'aktuelle Zeile');
      if (engine === 'webkit') await shot(page, 'web-liedtext-ipad');
      await page.click('.side-tab[data-side=queue]');
      await page.click('#now-sheet-close');
      await page.waitForSelector('#now-sheet', { state: 'hidden' });
    });

    await step(tag('Film am TV (Zweitbildschirm): Intro überspringen, Schlaf-Timer, Kapitel, Ton/Untertitel, Ziehen mit Vorschaubild'), async () => {
      filmMode = true; filmSkip = 'Intro'; filmSleep = null; pos = 300; host.emit('state');
      await tabTo(page, 'now');
      await until(async () => (await page.textContent('#now-title')) === 'Testfilm', 3000, 'Film läuft');
      await page.waitForSelector('#film-row:not([hidden])');
      assert.equal(await page.textContent('#film-skip'), 'Intro überspringen');
      assert.equal(await page.isVisible('#film-next'), true, 'Nächste Folge');
      await until(async () => (await page.locator('#seek-marks .mark').count()) === 2, 3000, 'Kapitelmarken auf der Zeitleiste');
      log.length = 0;
      await page.click('#film-skip');
      await until(() => log.includes('cmd:film-act:{"skip":true}'), 3000, 'Überspringen');
      await page.waitForSelector('#film-skip', { state: 'hidden' });
      await page.click('#film-sleep');
      await until(async () => /15 min/.test(await page.textContent('#film-sleep')), 3000, 'Schlaf-Timer');
      // Ziehen auf der Zeitleiste: Vorschaubild + Zeit, Loslassen spult
      const sb = await page.locator('#seek').boundingBox();
      await page.mouse.move(sb.x + sb.width * 0.2, sb.y + sb.height / 2); await page.mouse.down();
      await page.mouse.move(sb.x + sb.width * 0.25, sb.y + sb.height / 2, { steps: 4 });
      try {
        await page.waitForSelector('#seek-tip:not([hidden])');
        assert.match(await page.evaluate(() => document.getElementById('seek-pic').style.backgroundImage), /\/trick\?w=320&i=1/);
        assert.match(await page.textContent('#seek-time'), /^2[0-4]:\d\d$/, 'Zeit beim Ziehen (etwa 22:30)');
        await until(() => page.evaluate(() => fetch('/trick?w=320&i=1').then((r) => r.ok)), 3000, 'Vorschaubild ladbar');
        await shot(page, `web-film-${engine}`);
      } finally { await page.mouse.up(); }
      await until(() => log.some((x) => /^cmd:seek:\{"to":1[2-4]\d\d,"target":"video"\}$/.test(x)), 3000, 'Spulen nach dem Ziehen');
      await page.waitForSelector('#seek-tip', { state: 'hidden' });
      await page.click('#film-open');
      await page.waitForSelector('#now-sheet:not([hidden])');
      await until(async () => (await page.locator('#chapters .chapter').count()) === 3, 3000, 'Kapitelliste');
      await page.click('#chapters .chapter:nth-child(2)');
      await until(() => log.includes('cmd:seek:{"to":600,"target":"video"}'), 3000, 'Kapitel anspringen');
      await until(async () => /Mitte/.test(await page.textContent('#chapters .chapter.current')), 3000, 'aktuelles Kapitel markiert');
      await page.click('#film-tabs .side-tab[data-side=tracks]');
      await page.locator('#tracks button', { hasText: 'Englisch' }).click();
      await until(() => log.includes('cmd:film-act:{"audio":2}'), 3000, 'Tonspur');
      await until(async () => (await page.locator('#tracks button.on', { hasText: 'Englisch' }).count()) === 1, 3000, 'Tonspur markiert');
      if (engine === 'webkit') await shot(page, 'web-film-spuren-ipad');
      await page.click('#now-sheet-close');
      filmMode = false; pos = 42; host.emit('state');
      await until(async () => (await page.textContent('#now-title')) === QUEUE[index], 3000, 'wieder Musik');
      assert.equal(await page.isVisible('#film-row'), false);
    });

    await step(tag('Musik: Radio, Tagesmixe, Playlist ab Titel, Genre-Mix; Musik-Wecker anlegen/ausschalten; Jam als Gastgeber'), async () => {
      await tabTo(page, 'browse');
      await page.click('#br-scopes [data-scope=music]');
      await page.waitForSelector('#br-body .music-top');
      await until(async () => (await page.locator('#br-body .br-sec').count()) === 4, 3000, 'Tagesmixe, Lieblings-Playlists, Zuletzt gespielt, Für dich');
      pins.clear();
      const nav = (t) => page.locator('#br-body .music-nav .chip', { hasText: new RegExp(`^${t}$`) });
      assert.equal(await page.locator('#br-body .music-nav .chip').allTextContents().then((l) => l.join()), 'Übersicht,Playlists,Alben,Künstler,Titel,Genres');
      const tip = () => page.locator('#br-body .br-sec', { hasText: 'Für dich' }).locator('.ptile b').first().textContent();
      const t0 = await tip();
      await page.locator('.sec-head button').click();
      await until(async () => (await tip()) !== t0, 3000, 'andere Vorschläge');
      log.length = 0;
      await page.locator('.music-top button', { hasText: 'Radio' }).click();
      await until(() => log.some((x) => x.startsWith('cmd:browse-act:') && x.includes('"type":"mix"') && x.includes('"kind":"radio"')), 3000, 'Radio');
      await shot(page, `web-musik-${engine}`);
      // Kategorie Playlists → Playlist öffnen, zu den Lieblingen
      await nav('Playlists').click();
      await until(async () => (await page.locator('#br-body .ptile').count()) === 5, 3000, 'alle Playlists');
      assert.equal(await page.getAttribute('#br-q', 'placeholder'), 'Playlists suchen');
      await page.locator('#br-body .ptile', { hasText: 'Morgens' }).click();
      await until(async () => (await page.locator('#br-detail .br-tracks .qrow').count()) === 2, 3000, 'Titel der Playlist');
      await page.click('#br-detail .br-tracks .qrow:nth-child(2) .qtext');
      await until(() => log.some((x) => x.includes('"kind":"playlist"') && x.includes('"index":1') && x.includes('"action":"play"')), 3000, 'Playlist ab dem 2. Titel');
      await page.locator('#br-detail button', { hasText: 'Gemischt' }).click();
      await until(() => log.some((x) => x.includes('"action":"shuffle"')), 3000, 'Gemischt');
      await page.locator('#br-detail button', { hasText: '☆ Lieblings-Playlist' }).click();
      await page.waitForSelector('#br-detail button:has-text("★ Lieblings-Playlist")');
      await page.click('#br-close');
      await until(async () => (await page.locator('#br-body .ptile b', { hasText: '★ Morgens' }).count()) === 1, 3000, 'Stern in der Liste');
      await shot(page, `web-musik-playlists-${engine}`);
      // Suche nur in dieser Kategorie, dann nach Alben
      await page.fill('#br-q', 'abend');
      await until(async () => (await page.locator('#br-body .ptile b').allTextContents()).join() === 'Abends am Fluss', 4000, 'Playlist gefunden');
      assert.ok(log.some((x) => x.startsWith('cmd:browse-search:') && x.includes('"kind":"playlists"')), 'nur Playlists gesucht');
      await shot(page, `web-musik-suche-${engine}`);
      await nav('Alben').click();
      await until(async () => (await page.locator('#br-body .ptile b').allTextContents()).join() === 'Platte', 4000, 'Album gefunden');
      await nav('Alles').click();
      await until(async () => (await page.locator('#br-body .br-sec').count()) === 3, 4000, 'Playlists, Alben, Titel');
      await page.fill('#br-q', '');
      await until(async () => (await page.locator('#br-body .br-sec h3').allTextContents()).join() === 'Tagesmixe,Lieblings-Playlists,Zuletzt gespielt,Für dich', 4000, 'wieder Übersicht');
      assert.equal(await page.locator('#br-body .br-sec', { hasText: 'Lieblings-Playlists' }).locator('.ptile').count(), 1);
      await page.evaluate(() => document.querySelector('#br-body').scrollIntoView()); await shot(page, `web-musik-start-${engine}`);
      // Alben: sortieren und nachladen
      await nav('Alben').click();
      await until(async () => (await page.locator('#br-body .ptile').count()) >= 60, 4000, 'erste Alben');
      await page.locator('#br-body .music-sort .chip', { hasText: 'A–Z' }).click();
      await until(() => log.some((x) => x.startsWith('cmd:music-list:') && x.includes('"sort":"az"')), 3000, 'sortiert');
      await until(async () => (await page.locator('#br-body .ptile').count()) >= 60, 4000, 'neu sortierte Alben');
      for (const n of [120, 150]) { await page.evaluate(() => { const l = [...document.querySelectorAll('#br-body .ptile')].at(-1); l.scrollIntoView(); }); await until(async () => (await page.locator('#br-body .ptile').count()) >= n, 5000, `${n} Alben`); }
      assert.equal(await page.locator('#br-body button', { hasText: 'Mehr anzeigen' }).count(), 0, 'alles geladen');
      await shot(page, `web-musik-alben-${engine}`);
      await page.evaluate(() => document.querySelector('#br-q').scrollIntoView());
      await nav('Genres').click();
      await page.waitForSelector('#br-body .ptile:has-text("Hip Hop")');
      await page.locator('#br-body .ptile').first().click();
      await page.locator('#br-detail button', { hasText: 'Abspielen' }).click();
      await until(() => log.some((x) => x.includes('"type":"mix"') && x.includes('Hip Hop')), 3000, 'Genre-Mix');
      await page.click('#br-close');
      await nav('Übersicht').click(); await page.waitForSelector('#br-body .music-top');

      // Wecker
      await page.locator('.music-top button', { hasText: 'Wecker' }).click();
      await page.waitForSelector('#x-sheet:not([hidden])');
      await page.locator('#x-body button', { hasText: 'Neuer Wecker' }).click();
      await page.waitForSelector('.alarm-form');
      await page.fill('.alarm-form input[type=time]', '06:45');
      await page.locator('.alarm-form select').first().selectOption({ label: 'Morgens' });
      await page.locator('.alarm-form button', { hasText: 'Speichern' }).click();
      await until(() => log.some((x) => x.startsWith('cmd:alarm-save:') && x.includes('"time":"06:45"') && x.includes('"days":[1,2,3,4,5]') && x.includes('"kind":"playlist","id":"nd-p1"')), 3000, 'Wecker gespeichert');
      await until(async () => (await page.locator('#x-body .alarm').count()) === 1, 3000, 'Wecker in der Liste');
      if (engine === 'webkit') await shot(page, 'web-wecker-ipad');
      await page.locator('#x-body .alarm button', { hasText: 'An' }).click();
      await until(() => log.some((x) => x.startsWith('cmd:alarm-on:') && x.includes('"on":false')), 3000, 'Wecker aus');
      await until(async () => (await page.locator('#x-body .alarm.off').count()) === 1, 3000, 'als aus angezeigt');
      await page.click('#x-close');
      await page.waitForSelector('#x-sheet', { state: 'hidden' });

      // Jam
      await page.locator('.music-top button', { hasText: 'Musik-Jam' }).click();
      await page.waitForSelector('#x-sheet:not([hidden])');
      await page.locator('#x-body button', { hasText: 'Jam starten' }).click();
      await page.waitForSelector('#x-body .jam-qr');
      assert.match(await page.textContent('#x-body .jam-link'), /192\.0\.2\.5:8765/);
      await until(async () => (await page.locator('#jam-main .jam-queue .qrow').count()) === 2, 3000, 'Warteschlange');
      await page.click('#jam-main .jam-queue .qrow:nth-child(1) .qrm:last-child');
      await until(() => log.some((x) => x === 'cmd:jam-act:{"type":"remove","entryId":"e1"}'), 3000, 'Wunsch entfernt');
      await until(async () => (await page.locator('#jam-main .jam-queue .qrow').count()) === 1, 3000, 'neu geladen');
      await until(async () => (await page.locator('#jam-add .ptile').count()) === 1, 3000, 'neue Alben zum Hinzufügen');
      await page.fill('#jam-add input[type=search]', 'gefunden');
      await page.press('#jam-add input[type=search]', 'Enter');
      await until(async () => /Gefundenes Lied/.test(await page.textContent('#jam-add')), 3000, 'Suchergebnis');
      await page.locator('#jam-add .qrow .qrm').first().click();
      await until(() => log.some((x) => x.startsWith('cmd:jam-add:') && x.includes('c'.repeat(32))), 3000, 'Wunsch hinzugefügt');
      await until(async () => (await page.locator('#jam-main .jam-queue .qrow').count()) === 2, 3000, 'in der Warteschlange');
      await shot(page, `web-jam-${engine}`);
      page.once('dialog', (d) => d.accept());
      await page.locator('#x-body button', { hasText: 'Jam beenden' }).click();
      await until(() => log.includes('cmd:jam-stop'), 3000, 'Jam beendet');
      await page.waitForSelector('#x-body button:has-text("Jam starten")');
      await page.click('#x-close');
      await page.click('#br-scopes [data-scope=all]');
    });

    await step(tag('Schicken: PDF + Foto auswählen, Text, Liste mit Vorschau, Zeigen-Steuerung, Löschen, HEIC abgelehnt'), async () => {
      await tabTo(page, 'send');
      assert.equal(await page.inputValue('#sc-url'), base + '/api/send', 'Adresse für den Kurzbefehl');
      const jpeg = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d');
        g.fillStyle = '#e8a25a'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#3b2f8f'; g.beginPath(); g.arc(320, 240, 150, 0, 7); g.fill(); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; }), 'base64');
      log.length = 0;
      await page.setInputFiles('#send-files', [{ name: 'Brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Test') },
        { name: 'Garten.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
      await until(async () => (await page.locator('#send-progress li.good').count()) === 2, 5000, 'zwei Dateien geschickt');
      assert.deepEqual(log.filter((x) => x.startsWith('send:')), ['send:pdf:iPad ' + engine + ':zeigen', 'send:image:iPad ' + engine + ':ablegen'], 'nur die erste wird gleich gezeigt');
      await until(async () => (await page.locator('#sent-list .sent-item').count()) === 2, 3000, 'Liste');
      await until(() => page.evaluate(() => [...document.querySelectorAll('#sent-list img.sent-thumb')].every((i) => i.complete && i.naturalWidth > 0)), 3000, 'Vorschau geladen');
      await page.waitForSelector('#show-ctl:not([hidden])');
      assert.match(await page.textContent('#show-what'), /Brief\.pdf · Seite 1 \/ 3/);
      await page.click('#show-ctl [data-key=rb]');
      await until(() => log.includes('input:rb'), 3000, 'Blättern übers iPad');
      await page.fill('#send-text', 'https://example.org/rezept');
      await page.click('#send-text-form button[type=submit]');
      await until(async () => (await page.locator('#sent-list .sent-item').count()) === 3, 3000, 'Link in der Liste');
      assert.equal(await page.inputValue('#send-text'), '', 'Feld geleert');
      await page.setInputFiles('#send-files', [{ name: 'IMG_1.HEIC', mimeType: 'image/heic', buffer: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(64)]) }]);
      await until(async () => /HEIC/.test(await page.textContent('#send-progress li.bad') || ''), 3000, 'HEIC-Hinweis');
      await shot(page, `web-schicken-${engine}`);
      page.once('dialog', (d) => d.accept());
      await page.click('#sent-list .sent-item:first-child button[aria-label=Löschen]');
      await until(async () => (await page.locator('#sent-list .sent-item').count()) === 2, 3000, 'gelöscht');
      showState = { open: false }; host.emit('state');
      await page.waitForSelector('#show-ctl', { state: 'hidden' });
    });

    await step(tag('Stöbern: Startseite, Suche, Blatt (Fortsetzen, Merken), Album als Nächstes, Seerr anfragen, Album wünschen'), async () => {
      browseLater = false;
      await tabTo(page, 'browse');
      await until(async () => (await page.locator('#br-body .br-sec').count()) === 3, 3000, 'Startseite (Weiterschauen, Später, Anfragen)');
      await page.fill('#br-q', 'test');
      await until(async () => (await page.locator('#br-body .ptile').count()) === 4, 4000, 'Ergebnisse');
      assert.equal(await page.locator('#br-body .br-tracks .qrow').count(), 1, 'Titel als Liste');
      await until(() => page.evaluate(() => [...document.querySelectorAll('#br-body img.tile-pic')].every((i) => i.complete && i.naturalWidth > 0)), 3000, 'Cover geladen');
      await shot(page, `web-stoebern-${engine}`);
      log.length = 0;
      await page.locator('#br-body .ptile').first().click();
      await page.waitForSelector('#br-sheet:not([hidden])');
      await until(async () => /Fortsetzen \(5:00\)/.test(await page.textContent('#br-detail')), 3000, 'Fortsetzen');
      await page.locator('#br-detail button', { hasText: 'Fortsetzen' }).click();
      await until(() => log.some((x) => x.startsWith('cmd:browse-act:') && x.includes('"action":"play"')), 3000, 'Abspielen');
      await until(async () => (await page.textContent('#toast')) === 'Läuft am Fernseher', 3000, 'Hinweis');
      await page.locator('#br-detail button', { hasText: 'Später am TV' }).click();
      await until(async () => /Gemerkt/.test(await page.textContent('#br-detail')), 3000, 'Gemerkt');
      if (engine === 'webkit') await shot(page, 'web-stoebern-blatt-ipad');
      await page.click('#br-close');
      await page.locator('#br-body .ptile.square').first().click();
      await until(async () => (await page.locator('#br-detail .br-tracks .qrow').count()) === 2, 3000, 'Titelliste im Album');
      await page.locator('#br-detail button', { hasText: 'Als Nächstes' }).click();
      await until(() => log.some((x) => x.includes('"action":"next"') && x.includes('nd-al1')), 3000, 'Als Nächstes');
      await page.click('#br-detail .br-tracks .qrow:nth-child(2) .qrm');
      await until(() => log.some((x) => x.includes('"action":"queue"') && x.includes('nd-t2')), 3000, 'Titel zur Warteschlange');
      await page.click('#br-close');
      await page.locator('#br-body .br-sec', { hasText: 'Seerr' }).locator('.ptile').first().click();
      await page.locator('#br-detail button', { hasText: 'Anfragen' }).click();
      await until(() => log.some((x) => x.includes('"action":"request"') && x.includes('603')), 3000, 'Anfrage');
      await page.click('#br-close');
      log.length = 0;
      await page.click('#br-scopes [data-scope=lidarr]');
      await sleep(700);
      assert.ok(!log.some((x) => x.startsWith('cmd:browse-search')), 'Lidarr erst auf „Suchen“');
      await page.click('#br-form button[type=submit]');
      await until(async () => /Wunschalbum/.test(await page.textContent('#br-body')), 3000, 'Lidarr-Ergebnis');
      await page.locator('#br-body .ptile').first().click();
      await page.locator('#br-detail button', { hasText: 'Album wünschen' }).click();
      await until(() => log.some((x) => x.includes('"action":"want"')), 3000, 'Wunsch');
      await until(async () => /Wird gesucht/.test(await page.textContent('#br-detail')), 3000, 'Stand nach dem Wunsch');
      await page.click('#br-close');
      await page.click('#br-scopes [data-scope=all]');
      await page.fill('#br-q', '');
      await until(async () => (await page.locator('#br-body .br-sec').count()) === 3, 3000, 'zurück zur Startseite');
    });

    await step(tag('Hochformat und Status'), async () => {
      // großer Bildschirm (Laptop/Browserfenster): Cover und Schrift wachsen mit, keine leere Fläche
      await page.setViewportSize({ width: 1820, height: 1060 });
      await tabTo(page, 'now');
      await sleep(600);
      const big = await page.evaluate(() => { const c = document.querySelector('.now-cover-box').getBoundingClientRect(); const h = document.querySelector('.now-hero').getBoundingClientRect(); return { c: c.height, h: h.height }; });
      assert.ok(big.c > big.h * 0.5, `Cover füllt die große Kachel (${Math.round(big.c)} von ${Math.round(big.h)} px)`);
      if (engine === 'chromium') await shot(page, 'web-laeuft-gerade-gross');
      await tabTo(page, 'home');
      await sleep(600);
      if (engine === 'chromium') await shot(page, 'web-start-gross');
      await page.setViewportSize({ width: 810, height: 1080 });
      await tabTo(page, 'home');
      await sleep(600);
      if (engine === 'webkit') await shot(page, 'web-start-hoch-ipad');
      await tabTo(page, 'now');
      await sleep(600);
      if (engine === 'webkit') await shot(page, 'web-laeuft-gerade-hoch-ipad');
      await tabTo(page, 'status');
      await until(async () => /7,1 TB frei/.test(await page.textContent('#st-storage')), 3000, 'Speicher');
      assert.match(await page.textContent('#st-services'), /Seerr/);
      if (engine === 'webkit') await shot(page, 'web-status-hoch-ipad');
      await tabTo(page, 'remote');
      await sleep(600);
      if (engine === 'webkit') await shot(page, 'web-fernbedienung-hoch-ipad');
      await tabTo(page, 'send');
      await sleep(600);
      if (engine === 'webkit') await shot(page, 'web-schicken-hoch-ipad');
      await tabTo(page, 'browse');
      await page.fill('#br-q', 'test');
      await until(async () => (await page.locator('#br-body .ptile').count()) === 4, 4000, 'Ergebnisse hoch');
      if (engine === 'webkit') await shot(page, 'web-stoebern-hoch-ipad');
      await page.fill('#br-q', '');
      await page.setViewportSize({ width: 1080, height: 810 });
    });

    await step(tag('Gerät am TV entfernt → ohne Koppeln weiter (Alles); Einstellung „Nur Schicken“ greift sofort'), async () => {
      openMode = 'all';
      const id = devices.list().at(-1).id;
      devices.remove(id); server.kick(id);
      await until(async () => (await page.$$eval('.tab', (b) => b.filter((x) => !x.hidden).length)) === 6, 5000, 'alle Bereiche ohne Koppeln');
      await tabTo(page, 'remote');
      log.length = 0;
      await page.click('.keys [data-key=home]');
      await until(() => log.includes('input:home'), 3000, 'Fernbedienung ohne Koppeln');
      openMode = 'music-send'; server.refreshRights();
      await until(async () => (await page.$$eval('.tab', (b) => b.filter((x) => !x.hidden).map((x) => x.dataset.tab).join())) === 'home,now,browse,send,status', 5000, 'Musik + Schicken');
      await tabTo(page, 'browse');
      await until(async () => (await page.$$eval('#br-scopes .chip', (b) => b.filter((x) => !x.hidden).map((x) => x.dataset.scope).join())) === 'music', 3000, 'nur Musik suchbar');
      await page.fill('#br-q', 'test');
      await until(async () => (await page.locator('#br-body .ptile').count()) === 1, 4000, 'nur Musik-Ergebnisse');
      await page.fill('#br-q', '');
      openMode = 'send'; server.refreshRights();
      await until(async () => (await page.$$eval('.tab', (b) => b.filter((x) => !x.hidden).map((x) => x.dataset.tab).join())) === 'home,send,status', 5000, 'nur noch Schicken/Status');
      assert.equal(await page.isVisible('#screen-home'), true, 'auf den Start gewechselt');
      const left = await page.$$eval('#screen-home .tile.small', (b) => b.filter((x) => !x.hidden).map((x) => x.querySelector('.tlabel').textContent).join());
      assert.equal(left, 'Geschickt,Status', 'nur Schicken- und Status-Kachel');
    });

    await step(tag('Keine Skriptfehler, keine CSP-Verstöße'), async () => {
      const bad = errors.filter((e) => !/EventSource|status of (401|403|415)/i.test(e)); // 403: ohne Koppeln bzw. falscher Code; 415: HEIC absichtlich
      assert.equal(bad.length, 0, bad.slice(0, 4).join(' || ').slice(0, 600));
    });
    await browser.close();
  }
  await server.stop();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} Schritte bestanden`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
