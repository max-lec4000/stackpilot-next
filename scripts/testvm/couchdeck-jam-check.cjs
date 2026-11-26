// Musik-Jam: Ende-zu-Ende-Prüfung in der Test-VM (nur sp-test, ohne Tonausgabe).
// Voraussetzung: node scripts/testvm/couchdeck-jam-fixture.mjs setup <laufordner>
//   COUCHDECK_CONFIG_DIR=<laufordner> COUCHDECK_LINK_DIR=<laufordner>/kein-stackpilot \
//   STACKPILOT_PLAYWRIGHT_MODULE=<pfad>/playwright SHOT_DIR=<ordner> node scripts/testvm/couchdeck-jam-check.cjs
// Echtes Jellyfin, echtes mpv (--ao=null --vo=null), zwei Gäste im Browser (Handy-Größe),
// Gastgeber-Aktionen über JamHost, dazu die Fernseher-Ansicht mit den Testdaten aus dev/mock.js.
'use strict';
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

assert.equal(os.hostname(), 'sp-test', 'Nur in der Test-VM');
const cfgDir = process.env.COUCHDECK_CONFIG_DIR;
assert.ok(cfgDir && fs.existsSync(path.join(cfgDir, 'config.json')), 'Zuerst couchdeck-jam-fixture.mjs setup');
const cfgFile = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
assert.ok(cfgFile.player.extraArgs.includes('--ao=null'), 'Tonausgabe muss aus sein');

const { chromium } = require(process.env.STACKPILOT_PLAYWRIGHT_MODULE || 'playwright');
const shots = process.env.SHOT_DIR || path.join(cfgDir, 'shots');
fs.mkdirSync(shots, { recursive: true });
const root = path.join(__dirname, '..', '..', 'apps', 'couchdeck');
const config = require(path.join(root, 'src/main/config'));
const { Jellyfin } = require(path.join(root, 'src/main/jellyfin'));
const { Player } = require(path.join(root, 'src/main/player'));
const { JamHost } = require(path.join(root, 'src/main/jam-host'));

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('✓', name); } catch (e) { results.push(['FEHLER', name, e.message]); console.log('✗', name, '–', e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000, what = 'Bedingung') {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch { /* weiter */ } await sleep(200); }
  throw new Error(`${what} nicht erreicht`);
}

(async () => {
  config.get();
  const jf = new Jellyfin();
  const player = new Player(jf, null);
  const vol = { volume: 40, mute: false };
  const system = { getVolume: async () => ({ ...vol }), setVolume: async (v) => { vol.volume = v; return { ...vol }; } };
  const host = new JamHost({ jf, player, system, config, log: (m) => console.log('  [jam]', m) });
  const started = [];
  player.on('started', (s) => started.push(s.title));
  player.on('error', (e) => console.log('  [player]', e));
  player.on('log', (l) => { if (l && !/mpv beendet/.test(l)) console.log('  [mpv]', String(l).slice(0, 160)); });
  await player.ensureMpv();

  const st = await host.start();
  const url = `http://127.0.0.1:${st.port}/j/${host.jam.token}/`;
  await step('Jam startet mit QR-Code und Heimnetz-Adresse', async () => {
    assert.ok(st.qr?.startsWith('data:image/png;base64,'), 'QR-Code fehlt');
    assert.ok(st.urls.lan || st.urls.tailnet, 'keine Gast-Adresse');
    assert.match(st.qrUrl, /^http:\/\/[\d.]+:8765\/j\/[A-Za-z0-9_-]{22}\/$/);
  });

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'de-DE' };
  const ca = await browser.newContext(phone); const cb = await browser.newContext(phone);
  const anna = await ca.newPage(); const ben = await cb.newPage();
  const errors = [];
  for (const [n, p] of [['Anna', anna], ['Ben', ben]]) {
    p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(`${n}: ${m.text()}`); });
  }
  const queueTitles = (p) => p.$$eval('#queue .qitem .title', (n) => n.map((x) => x.textContent));
  const nowTitle = (p) => p.$eval('#now .title', (n) => n.textContent).catch(() => null);
  const join = async (p, name) => {
    await p.goto(url);
    await p.waitForSelector('#name-input', { state: 'visible' });
    await p.fill('#name-input', name);
    await p.click('#name-form button');
    await p.waitForSelector('#screen-jam', { state: 'visible' });
  };

  await step('Gast öffnet die Seite und gibt einen Namen ein', async () => {
    await anna.goto(url);
    await anna.waitForSelector('#name-input', { state: 'visible' });
    await anna.screenshot({ path: path.join(shots, 'gast-1-name.png') });
    await anna.fill('#name-input', 'Anna');
    await anna.click('#name-form button');
    await anna.waitForSelector('#screen-jam', { state: 'visible' });
    assert.equal(await anna.textContent('#me'), 'Anna');
    // Nur der Jam-Bereich ist sichtbar (Ladeanzeige, Namensfeld und „vorbei“ nicht)
    for (const id of ['#screen-loading', '#screen-name', '#screen-gone']) assert.equal(await anna.isVisible(id), false, id + ' sichtbar');
  });

  await step('Suche findet Titel aus Jellyfin, erster Song startet sofort in mpv', async () => {
    await anna.fill('#search', 'Ton');
    await anna.waitForSelector('#results .ritem');
    await anna.screenshot({ path: path.join(shots, 'gast-2-suche.png') });
    await anna.click('#results .ritem:has-text("Erster Ton") .icon.add');
    await until(async () => (await nowTitle(anna)) === 'Erster Ton', 8000, '„Erster Ton“ läuft');
    await until(() => started.some((t) => /Erster Ton/.test(t)), 8000, 'mpv-Start');
    assert.equal(player.current?.item?.Name, 'Erster Ton');
  });

  await step('Zweiter Gast hängt über ein Album an, alle sehen es sofort', async () => {
    await join(ben, 'Ben');
    await ben.fill('#search', 'Tiefer');
    await ben.waitForSelector('#results .ritem.group');
    await ben.click('#results .ritem.group:has-text("Tiefer Bass")');
    await ben.waitForSelector('#results .ritem:has-text("Grollen")');
    await ben.click('#results .ritem:has-text("Brummen") .icon.add');
    await ben.click('#results .ritem:has-text("Grollen") .icon.add');
    await until(async () => JSON.stringify(await queueTitles(anna)) === '["Brummen","Grollen"]', 5000, 'Live-Aktualisierung bei Anna');
    assert.match(await anna.textContent('#queue .qitem:first-child .sub'), /von Ben/);
  });

  await step('Cover kommen über Couchdeck', async () => {
    const w = await until(() => anna.$eval('#now img.cover', (i) => i.complete && i.naturalWidth), 5000, 'Cover geladen');
    assert.ok(w >= 100);
  });

  await step('Jeder darf verschieben: Anna setzt Bens Song als Nächstes', async () => {
    await anna.click('#queue .qitem:nth-child(2) .icon[title="Als Nächstes"]');
    await until(async () => JSON.stringify(await queueTitles(ben)) === '["Grollen","Brummen"]', 5000, 'neue Reihenfolge bei Ben');
  });

  await step('Löschen mit Rückgängig', async () => {
    await ben.click('#queue .qitem:has-text("Brummen") .icon.danger');
    await until(async () => (await queueTitles(anna)).length === 1, 5000, 'gelöscht');
    await ben.click('#toast .toast-btn');
    await until(async () => (await queueTitles(anna)).includes('Brummen'), 5000, 'zurückgeholt');
  });

  await anna.screenshot({ path: path.join(shots, 'gast-3-jam.png'), fullPage: true });

  await step('Song endet in mpv → nächster Song startet von selbst', async () => {
    await until(async () => (await nowTitle(anna)) === 'Grollen', 14000, 'Wechsel nach Dateiende');
    await until(() => player.current?.item?.Name === 'Grollen', 5000, 'mpv spielt „Grollen“');
  });

  await step('Überspringen durch einen Gast; Doppeltipp überspringt nur einmal', async () => {
    const id = host.jam.current.id;
    const r = await Promise.all([anna, ben].map((p) => p.evaluate(async (entryId) => (await fetch('api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'skip', entryId }) })).status, id)));
    assert.deepEqual(r.sort(), [200, 409]);
    await until(() => player.current?.item?.Name === 'Brummen', 8000, 'mpv spielt „Brummen“');
  });

  await step('Lautstärke: Gäste höchstens bis zur Grenze (70 %)', async () => {
    const r = await anna.evaluate(async () => (await (await fetch('api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'volume', value: 100 }) })).json()).volume);
    assert.equal(r, 70);
    assert.equal(vol.volume, 70);
    await anna.$eval('#volume', (el) => { el.value = '35'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await until(() => vol.volume === 35, 3000, 'Regler → 35 %');
  });

  await step('Gastgeber sperrt Ben: Ben sieht den Hinweis und kann nichts mehr', async () => {
    const benId = host.status().state.guestList.find((g) => g.name === 'Ben').id;
    await host.hostAction({ type: 'block', guestId: benId });
    await ben.waitForSelector('#screen-gone', { state: 'visible', timeout: 5000 });
    assert.equal(await ben.isVisible('#screen-jam'), false, 'Jam-Bereich nach Sperre noch sichtbar');
    assert.match(await ben.textContent('#gone-title'), /nicht mehr dabei/);
    const s = await ben.evaluate(async () => (await fetch('api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'skip' }) })).status);
    assert.equal(s, 403);
  });

  await step('Neuer Link: alter Link zeigt „vorbei“, Warteschlange bleibt', async () => {
    const before = host.jam.queue.length;
    await host.rotate();
    // Live-Verbindung bricht ab, die Seite prüft nach und zeigt „vorbei“ (ohne Neuladen)
    await anna.waitForSelector('#screen-gone', { state: 'visible', timeout: 10000 });
    assert.equal(await anna.isVisible('#screen-jam'), false, 'Jam-Bereich nach neuem Link noch sichtbar');
    assert.equal(host.jam.queue.length, before);
  });

  await step('Jam beenden stoppt die Musik und schließt den Server', async () => {
    await host.stop();
    await until(() => !player.active, 5000, 'Wiedergabe gestoppt');
    const r = await fetch(url).then((x) => x.status).catch(() => 'zu');
    assert.equal(r, 'zu');
  });

  // Fernseher-Ansicht (Oberfläche mit Testdaten aus dev/mock.js)
  await step('Fernseher: Jam-Ansicht mit QR-Code und Warteschlange', async () => {
    const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    tv.on('pageerror', (e) => errors.push('TV: ' + e.message));
    await tv.goto('file://' + path.join(root, 'dev', 'mock.html'));
    await tv.waitForTimeout(1200);
    await tv.keyboard.press('PageDown'); await tv.keyboard.press('PageDown'); // → Musik
    await tv.waitForSelector('.jam-chip', { state: 'visible' });
    await tv.click('.jam-chip');
    await tv.waitForSelector('.jam-start');
    await tv.screenshot({ path: path.join(shots, 'tv-1-start.png') });
    await tv.click('.jam-start .action.primary');
    await tv.waitForSelector('.jam-code');
    await tv.waitForTimeout(400);
    await tv.screenshot({ path: path.join(shots, 'tv-2-jam.png') });
    // Controller: zur Warteschlange, X löscht, LT verschiebt nicht über den Anfang hinaus
    for (let i = 0; i < 6 && !(await tv.$('.jam-row.focused')); i++) await tv.keyboard.press('ArrowDown');
    assert.ok(await tv.$('.jam-row.focused'), 'Warteschlange per Kreuz erreichbar');
    const hints = await tv.textContent('#hints');
    assert.match(hints, /Jetzt spielen/); assert.match(hints, /Gast sperren/);
    await tv.screenshot({ path: path.join(shots, 'tv-3-zeile.png') });
    await tv.evaluate(() => window.cd.emit('input', 'west'));
    await tv.waitForTimeout(300);
    assert.equal(await tv.evaluate(() => window.lastJamAction?.type), 'remove');
    await tv.close();
  });

  await step('Keine Seitenfehler', async () => { assert.deepEqual(errors, []); });

  await browser.close();
  await host.shutdown();
  player.shutdown();
  const failed = results.filter((r) => r[0] !== 'ok');
  console.log(`\n${results.length - failed.length}/${results.length} Schritte ok`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('Abbruch:', e); process.exit(2); });
