// Echter Electron-Renderer, Jellyfin-Fixture und stummes mpv in sp-test.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { _electron, chromium } = require(process.env.STACKPILOT_PLAYWRIGHT_MODULE);
const { setTimeout: delay } = require('node:timers/promises');

async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await delay(120); }
  throw new Error(label);
}

async function main() {
  assert.equal(os.hostname(), 'sp-test');
  const cfg = JSON.parse(fs.readFileSync(path.join(process.env.COUCHDECK_CONFIG_DIR, 'config.json')));
  assert.ok(cfg.player.extraArgs.includes('--ao=null'));
  const app = await _electron.launch({ executablePath: '/opt/couchdeck/electron/electron',
    args: ['--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', path.resolve('apps/couchdeck'), '--windowed'] });
  let browser;
  try {
    const tv = await app.firstWindow();
    tv.setDefaultTimeout(8000);
    const ipc = (channel, arg) => tv.evaluate(([c, a]) => window.cd.call(c, a), [channel, arg]);
    const player = async () => (await ipc('app:state')).player;
    const jam = () => ipc('jam:status');
    const text = s => tv.getByText(s, { exact: true }).filter({ visible: true });
    await tv.locator('.sec-music').click();
    await text('Hohe Töne').click();
    await ipc('sys:setting', { section: 'player', key: 'autoplayNext', value: true });
    await text('▶ Album abspielen').click();
    await until(async () => (await player()).pos > 0.3, 'Kein Audiofortschritt');
    assert.match((await player()).title, /Erster Ton/);
    assert.equal((await jam()).active, false);
    await until(async () => /Zweiter Ton/.test((await player()).title), 'Albumwechsel bei Serien-Autoplay an');
    await until(async () => /Dritter Ton/.test((await player()).title), 'Album vollständig bei Serien-Autoplay an');
    await until(async () => !(await player()).active, 'Albumende bei Serien-Autoplay an');
    await tv.getByRole('button', { name: /Dritter Ton/ }).click();
    await until(async () => /Dritter Ton/.test((await player()).title) && (await player()).pos > 0.3, 'Start beim letzten Titel');
    await ipc('player:stop');
    await ipc('sys:setting', { section: 'player', key: 'autoplayNext', value: false });
    await tv.getByRole('button', { name: /Zweiter Ton/ }).click();
    await until(async () => (await player()).pos > 0.4 && /Zweiter Ton/.test((await player()).title), 'Start in Albummitte');
    await until(async () => /Dritter Ton/.test((await player()).title), 'Titelende ohne Serien-Autoplay');
    await until(async () => !(await player()).active, 'Album endet nicht');
    console.log('OK Albumanfang, Start bei Titel 2, echtes EOF und Albumende bei ausgeschaltetem Serien-Autoplay');

    await tv.getByRole('button', { name: /Zweiter Ton/ }).click();
    await until(async () => (await player()).pos > 1, 'Position vor Übergabe');
    await tv.locator('#mini').getByText('⏯').click();
    await until(async () => (await player()).paused, 'Pause vor Übergabe');
    const before = await player();
    await tv.locator('#mini').getByText('Jam starten').click();
    await text('Musik auswählen').waitFor();
    const st = await jam();
    assert.equal(st.state.current.title, 'Zweiter Ton');
    assert.deepEqual(st.state.queue.map(e => e.title), ['Dritter Ton']);
    assert.ok(st.progress.paused && Math.abs(st.progress.pos - before.pos) < 0.3);
    console.log('OK Mini-Player übernimmt laufenden Titel, Pause, Position und Albumrest');

    browser = await chromium.launch({ args: ['--no-sandbox'] });
    const guests = [];
    for (const name of ['Anna', 'Ben']) {
      const page = await browser.newPage();
      await page.goto('http://127.0.0.1:' + st.port + new URL(st.qrUrl).pathname);
      await page.fill('#name-input', name);
      await page.click('#name-form button');
      await page.waitForSelector('#screen-jam', { state: 'visible' });
      guests.push(page);
    }
    await text('Musik auswählen').click();
    await tv.keyboard.type('Brummen');
    await tv.getByRole('button', { name: /Brummen/ }).click();
    await text('An den Jam anhängen').click();
    for (const g of guests) await g.locator('#queue').getByText('Brummen').waitFor();
    await tv.keyboard.press('Escape');
    await text('Musik auswählen').click();
    await tv.getByRole('button', { name: 'Album · Tiefer Bass' }).click();
    await tv.getByRole('button', { name: /Grollen/ }).click();
    // Erste Aktion im Dialog ist Anhängen. Unten + A/Enter wählt Sofortspielen.
    await tv.keyboard.press('ArrowDown');
    assert.equal(await tv.locator('#overlay .focused').textContent(), 'Jetzt im Jam spielen');
    await tv.keyboard.press('Enter');
    await until(async () => (await jam()).state.current?.title === 'Grollen', 'Gastgeberauswahl wurde nicht übernommen');
    await until(async () => /Grollen/.test((await player()).title) && (await player()).pos > 0, 'Sofortspielen im Jam');
    for (const g of guests) {
      assert.equal(await g.locator('#now .title').textContent(), 'Grollen');
      assert.deepEqual(await g.locator('#queue .qitem .title').allTextContents(), ['Dritter Ton', 'Brummen']);
    }
    console.log('OK Gastgeber-Suche, Albumwahl, Anhängen, Controller-Sofortspielen und beide Gastansichten');
    await ipc('jam:stop');
    await until(async () => !(await player()).active, 'Jam-Stopp');
  } finally { await browser?.close(); await app.close(); }
}
main().catch(e => { console.error(String(e.message).replace(/\/j\/[\w-]+/g, '/j/[privat]')); process.exitCode = 1; });
