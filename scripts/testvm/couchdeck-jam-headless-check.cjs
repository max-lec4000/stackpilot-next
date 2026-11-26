// Musik-Jam J2 in der Test-VM: echtes Electron ohne Bild (--ozone-platform=headless), echtes
// Jellyfin, mpv ohne Ton. Start über den StackPilot-Merker, Gast hängt Songs an, Couchdeck wird
// beendet (wie bei „Fernseher an“) und setzt den Jam beim nächsten Start fort; Beenden über den
// Steuerordner wie in StackPilot.
//   node scripts/testvm/couchdeck-jam-fixture.mjs setup <lauf>      (vorher)
//   ELECTRON=<pfad>/electron node scripts/testvm/couchdeck-jam-headless-check.cjs <lauf>
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

assert.equal(os.hostname(), 'sp-test', 'Nur in der Test-VM');
const run = process.argv[2];
assert.ok(run && fs.existsSync(path.join(run, 'config.json')), 'Zuerst couchdeck-jam-fixture.mjs setup');
assert.ok(JSON.parse(fs.readFileSync(path.join(run, 'config.json'), 'utf8')).player.extraArgs.includes('--ao=null'), 'Ton muss aus sein');
const ELECTRON = process.env.ELECTRON;
assert.ok(ELECTRON && fs.existsSync(ELECTRON), 'ELECTRON=<pfad> setzen');
const app = path.join(__dirname, '..', '..', 'apps', 'couchdeck');
const link = path.join(run, 'link'); const ctl = path.join(link, 'control');
fs.mkdirSync(ctl, { recursive: true });
const stateFile = path.join(run, 'jam-state.json');
const cfg = JSON.parse(fs.readFileSync(path.join(run, 'config.json'), 'utf8'));
/** Was Jellyfin für das Test-Couchdeck gerade als „spielt“ kennt (Titel oder null). */
async function jellyfinNowPlaying() {
  const r = await fetch(cfg.jellyfinUrl.replace(/\/$/, '') + '/Sessions', { headers: { Authorization: `MediaBrowser Token="${cfg.auth.token}"` } });
  const list = await r.json();
  return list.find((x) => x.DeviceId === cfg.deviceId)?.NowPlayingItem?.Name || null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* weiter */ } await sleep(300); }
  throw new Error(`${what} nicht erreicht`);
}
const status = () => JSON.parse(fs.readFileSync(path.join(ctl, 'status.json'), 'utf8'));
let n = 0;
function start() {
  n += 1;
  const log = fs.openSync(path.join(run, `electron-${n}.log`), 'w');
  const p = spawn(ELECTRON, [app, '--ozone-platform=headless', '--disable-gpu', '--headless-jam', '--no-sandbox'], {
    env: { ...process.env, COUCHDECK_CONFIG_DIR: run, COUCHDECK_LINK_DIR: link }, stdio: ['ignore', log, log],
  });
  p.exited = new Promise((r) => p.on('exit', (code) => r(code)));
  return p;
}
const logOf = (i) => fs.readFileSync(path.join(run, `electron-${i}.log`), 'utf8');
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(true); console.log('✓', name); } catch (e) { results.push(false); console.log('✗', name, '–', e.message); }
}

(async () => {
  let cookie = null; let base = null; let token = null; let firstTitle = null;
  const guest = async (p, body) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  // 1) Fernseher aus, StackPilot: „Jam starten“ → Merker → Couchdeck ohne Bild startet den Jam
  fs.writeFileSync(path.join(ctl, 'jam-start'), new Date().toISOString() + '\n');
  let p = start();
  await step('Ohne Bild: Electron startet, Jam über den StackPilot-Merker', async () => {
    const st = await until(() => { const s = status(); return s.jam?.active && s; }, 40000, 'Jam im Zustandsbericht');
    assert.equal(st.mode, 'headless');
    assert.ok(st.jam.qr?.startsWith('data:image/png;base64,'));
    assert.equal(fs.existsSync(path.join(ctl, 'jam-start')), false, 'Merker verbraucht');
    token = st.jam.qrUrl.match(/\/j\/([A-Za-z0-9_-]+)\//)[1];
    base = `http://127.0.0.1:${st.jam.port}/j/${token}/`;
  });
  await step('Gast tritt bei und hängt zwei Songs an – mpv spielt (ohne Ton)', async () => {
    assert.equal((await guest('api/join', { name: 'Anna' })).status, 200);
    const found = (await guest('api/search?q=Ton')).body;
    const tracks = found.tracks.filter((t) => /Erster|Zweiter/.test(t.title)).sort((a, b) => a.title.localeCompare(b.title));
    for (const t of tracks) assert.equal((await guest('api/action', { type: 'add', trackId: t.id })).status, 200);
    const s = (await guest('api/state')).body.state;
    firstTitle = s.current.title;
    assert.equal(s.mode, 'playing');
    await until(() => (guest('api/state').then((r) => r.body.state.progress?.pos > 1)), 8000, 'Wiedergabe läuft');
  });

  // 2) Fernseher wieder an → Startschleife beendet Couchdeck ohne Bild (SIGTERM)
  await step('SIGTERM sichert den Jam (keepAlive, Position), meldet Jellyfin „gestoppt“ und beendet sauber', async () => {
    await sleep(1500);
    assert.equal(await jellyfinNowPlaying(), firstTitle, 'Jellyfin kennt die laufende Wiedergabe');
    p.kill('SIGTERM');
    const code = await Promise.race([p.exited, sleep(15000).then(() => 'hängt')]);
    assert.notEqual(code, 'hängt');
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(saved.keepAlive, true);
    assert.ok(saved.position >= 1, 'Position gesichert: ' + saved.position);
    assert.equal((fs.statSync(stateFile).mode & 0o777), 0o600);
    await until(async () => (await jellyfinNowPlaying()) === null, 5000, 'Jellyfin: keine laufende Wiedergabe mehr');
    assert.match(logOf(1), /Wiedergabe beim Beenden an Jellyfin abgemeldet/);
  });

  // 3) Nächster Start (hier wieder ohne Bild) setzt fort: gleicher Link, gleicher Gast, gleicher Song
  p = start();
  await step('Neustart setzt den Jam fort: gleicher Link, Gast bleibt angemeldet, Song läuft weiter', async () => {
    await until(() => guest('api/state').then((r) => r.status === 200 && r.body.state.progress?.pos > 1 && r.body.state), 40000, 'Jam wieder erreichbar und spielt');
    const s = (await guest('api/state')).body.state;
    assert.equal(s.you?.name, 'Anna');
    assert.equal(s.current.title, firstTitle);
    assert.equal(s.queue.length, 1);
    assert.match(logOf(2), /Jam fortgesetzt/);
  });

  // 4) StackPilot: „Jam beenden“ über den Steuerordner → Couchdeck ohne Bild beendet sich selbst
  await step('Jam beenden über den Steuerordner: Antwort, Sicherung weg, Electron endet selbst', async () => {
    const id = crypto.randomUUID();
    fs.writeFileSync(path.join(ctl, `request-${id}.json`), JSON.stringify({ id, action: 'jam-stop', args: {}, at: new Date().toISOString() }));
    const answer = await until(() => JSON.parse(fs.readFileSync(path.join(ctl, `response-${id}.json`), 'utf8')), 15000, 'Antwort');
    assert.equal(answer.ok, true);
    const code = await Promise.race([p.exited, sleep(15000).then(() => 'läuft noch')]);
    assert.equal(code, 0);
    assert.equal(fs.existsSync(stateFile), false);
  });

  // 5) Ohne Jam startet Couchdeck ohne Bild gar nicht erst
  p = start();
  await step('Ohne Jam: Couchdeck ohne Bild beendet sich sofort', async () => {
    const code = await Promise.race([p.exited, sleep(30000).then(() => 'läuft noch')]);
    assert.equal(code, 0);
    assert.match(logOf(3), /Kein Jam aktiv/);
  });

  for (let i = 1; i <= n; i++) {
    const bad = logOf(i).split('\n').filter((l) => /Unbehandelt|UI-Fehler|TypeError|ReferenceError/.test(l));
    if (bad.length) console.log(`Hinweise in Lauf ${i}:\n  ` + bad.slice(0, 5).join('\n  '));
  }
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} Schritte ok`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error('Abbruch:', e); process.exit(2); });
