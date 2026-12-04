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
  now: { front: 'music', music: true, title: QUEUE[index], artist: 'Testband', paused, pos, duration: 200, source: 'navidrome', itemId: 'nd-x' + index, cover: 'nd:al-1' },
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
host.command = async (name, arg, who) => {
  log.push('cmd:' + name + (arg !== undefined ? ':' + JSON.stringify(arg) : ''));
  if (name.startsWith('browse-')) return browseCommand(name, arg, who);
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
    const music = { artists: [], albums: [B_ALBUM], tracks: [B_TRACK] };
    return musicOnly ? { q: arg.q, music } : { q: arg.q, video: [{ ...B_FILM, later: browseLater }, B_SERIES], music, seerr: [B_SEERR] };
  }
  if (name === 'browse-detail') {
    if (arg.type === 'jf') return { ...B_FILM, later: browseLater, overview: 'Eine Handlung.', year: 2020, runtime: 100, genres: ['Drama'], resume: 300 };
    if (arg.type === 'music') return { tracks: [B_TRACK, { ...B_TRACK, id: 'nd-t2', title: 'Zwei' }] };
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
    index = 1; pos = 42; paused = false; vol = 35; openMode = 'send'; showState = { open: false }; theme = 'holz'; pointerOk = true; // gleicher Ausgangszustand je Browser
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
