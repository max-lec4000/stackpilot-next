// Couchdeck als TrueNAS-App (Container) in der Test-VM prüfen – ohne StackPilot-Übergabe, ohne Ton.
//   sudo docker build -f apps/couchdeck/deploy/truenas/Dockerfile -t couchdeck:cdtest .
//   node scripts/testvm/couchdeck-jam-fixture.mjs setup <lauf>        (Testmusik + config.json)
//   node scripts/testvm/couchdeck-container-check.cjs <lauf> [abbild] [--ohne-entdecken]
// Prüft: Rechte (568, keine Capabilities), Oberfläche in cage auf der virtuellen GPU der VM,
// Menü ohne Server-Ein/Aus und Bluetooth, Jam ohne Bild, Jam übersteht „App-Update“ (docker stop/start),
// Start ohne Übergabeordner, Musik über Navidrome (eigenes Test-Navidrome mit 6 Titeln).
// Räumt Container und Ordner am Ende auf (Testmusik: fixture cleanup).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

assert.equal(os.hostname(), 'sp-test', 'Nur in der Test-VM');
const run = process.argv[2];
const IMAGE = process.argv[3] || 'couchdeck:cdtest';
const cfgFile = path.join(run || '', 'config.json');
assert.ok(run && fs.existsSync(cfgFile), 'Zuerst couchdeck-jam-fixture.mjs setup');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
assert.ok(cfg.player.extraArgs.includes('--ao=null'), 'Ton muss aus sein');

const NAME = 'cd-container-test';
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ct-'));
const sudo = (...a) => execFileSync('sudo', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const docker = (...a) => sudo('docker', ...a);
const dexec = (cmd) => docker('exec', '-u', '568', NAME, 'bash', '-c', cmd);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* weiter */ } await sleep(400); }
  throw new Error(`${what} nicht erreicht`);
}
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(true); console.log('✓', name); } catch (e) { results.push(false); console.log('✗', name, '–', e.message); }
}
// Test-Navidrome (nur 127.0.0.1, Testdaten, wird am Ende entfernt)
const ND = 'cd-container-nd'; const ND_PORT = 14546; const ND_BASE = `http://127.0.0.1:${ND_PORT}`;
const ND_IMAGE = 'deluan/navidrome:0.65.0';
const hasNdImage = (() => { try { docker('image', 'inspect', ND_IMAGE); return true; } catch { return false; } })();
async function startNavidrome() {
  const dir = path.join(T, 'nd'); fs.mkdirSync(path.join(dir, 'music', 'Playlists'), { recursive: true }); fs.mkdirSync(path.join(dir, 'data'));
  const ff = docker('inspect', '-f', '{{.Config.Image}}', 'stackpilot-jellyfin-1').trim();
  const gen = 'for a in 1 2; do for t in 1 2 3; do d="/m/ND Band $a/ND Album $a"; mkdir -p "$d"; ' +
    '/usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i "sine=frequency=$((300+a*50+t*20)):duration=40" ' +
    '-metadata title="ND Lied $a.$t" -metadata artist="ND Band $a" -metadata album="ND Album $a" -metadata genre=Rock ' +
    '-metadata date=199$a -metadata track=$t "$d/0$t.mp3"; done; done';
  const uid = `${process.getuid()}:${process.getgid()}`;
  docker('run', '--rm', '--user', uid, '--entrypoint', '/bin/sh', '-v', `${path.join(dir, 'music')}:/m`, ff, '-c', gen);
  fs.writeFileSync(path.join(dir, 'music', 'Playlists', 'Test-Export.m3u'), '#EXTM3U\n../ND Band 1/ND Album 1/01.mp3\n../ND Band 2/ND Album 2/02.mp3\n');
  try { docker('rm', '-f', ND); } catch { /* keiner da */ }
  docker('run', '-d', '--name', ND, '-p', `127.0.0.1:${ND_PORT}:4533`, '-v', `${path.join(dir, 'music')}:/music:ro`, '-v', `${path.join(dir, 'data')}:/data`,
    '--user', uid, '-e', 'ND_SCANSCHEDULE=0', '-e', 'ND_LOGLEVEL=warn', ND_IMAGE);
  await until(async () => (await fetch(`${ND_BASE}/ping`)).ok, 60000, 'Navidrome');
  const r = await fetch(`${ND_BASE}/auth/createAdmin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'max', password: 'geheim123' }) });
  await r.text();
  const sub = (x) => fetch(`${ND_BASE}/rest/${x}?u=max&p=geheim123&v=1.16.1&c=test&f=json`).then((y) => y.json()).then((y) => y['subsonic-response']);
  await sub('startScan');
  await until(async () => { const st = (await sub('getScanStatus')).scanStatus; return !st.scanning && st.count >= 6; }, 60000, 'Navidrome-Scan');
}
const data = path.join(T, 'data'); const link = path.join(T, 'link'); const ctl = path.join(link, 'control');
const rd = (p) => sudo('cat', p);
const appLog = () => { try { return rd(path.join(data, 'session.log')); } catch { return ''; } };
const status = () => JSON.parse(rd(path.join(ctl, 'status.json')));

function start({ display, withLink, flags = '' }) {
  try { docker('rm', '-f', NAME); } catch { /* keiner da */ }
  const args = ['run', '-d', '--name', NAME, '--network', 'host', '--read-only', '--stop-timeout', '30',
    '--cap-drop', 'ALL', '--cap-add', 'SETUID', '--cap-add', 'SETGID', '--security-opt', 'no-new-privileges:true',
    '--tmpfs', '/tmp:exec,mode=1777', '--tmpfs', '/run/couchdeck:uid=568,gid=568,mode=0700',
    '-v', `${data}:/data`, '-v', '/run/udev:/run/udev:ro', '-e', 'COUCHDECK_MEDIA_DIRS=/media/Music',
    '-v', `${T}:/media/Music:ro`];
  args.push('-v', '/dev/input:/dev/input', '--device-cgroup-rule', 'c 13:* rmw');
  if (display) args.push('--device', '/dev/dri:/dev/dri');
  else args.push('--tmpfs', '/sys/class/drm:ro');   // kein Bildschirm (Fernseher aus)
  if (withLink) args.push('-v', `${link}:/var/lib/couchdeck`);
  if (flags) args.push('-e', `COUCHDECK_ELECTRON_FLAGS=${flags}`);
  if (hasNdImage) args.push('-e', `COUCHDECK_NAVIDROME_URL=${ND_BASE}`);
  docker(...args, IMAGE);
}

/** Text der Oberfläche über das Chromium-Debugging (nur 127.0.0.1, nur in diesem Test). */
async function evaluate(port, expression, ms = 10000) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((p) => p.type === 'page' && /index\.html/.test(p.url));
  assert.ok(page, 'Oberflächenseite nicht gefunden');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const answer = new Promise((r) => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d.result?.result?.value); }; });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  const v = await Promise.race([answer, sleep(ms).then(() => { throw new Error('keine Antwort'); })]);
  ws.close();
  return v;
}

/** Bildschirmfoto der Oberfläche (nur mit CD_SHOTS=<Ordner>, zum Ansehen des Layouts). */
const SHOTS = process.env.CD_SHOTS || '';
async function screenshot(port, file) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((p) => p.type === 'page' && /index\.html/.test(p.url));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const answer = new Promise((r) => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d.result?.data); }; });
  ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
  const data = await Promise.race([answer, sleep(10000).then(() => { throw new Error('kein Bild'); })]);
  ws.close();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

(async () => {
  sudo('install', '-d', '-o', '568', '-g', '568', '-m', '0700', data, path.join(data, '.config'), path.join(data, '.config', 'couchdeck'));
  // Startlautstärke für den Test an (in der VM gibt es nur stumme Ausgänge, kein AirPlay)
  const testCfg = path.join(T, 'config.json');
  // Entdecken: echte Quellen, aber sparsam – höchstens 1 YouTube-Suche und 5 oEmbed-Abfragen, keine Playlists
  const discoverySettings = { sources: { playlists: false, reddit: false }, searchesPerRefresh: 1, oembedPerHour: 5 };
  fs.writeFileSync(testCfg, JSON.stringify({ ...cfg, audio: { ...cfg.audio, startVolume: 40 }, discovery: discoverySettings }), { mode: 0o600 });
  sudo('install', '-o', '568', '-g', '568', '-m', '0600', testCfg, path.join(data, '.config', 'couchdeck', 'config.json'));
  sudo('install', '-d', '-o', '568', '-g', '568', '-m', '2770', link, ctl);

  // 1) Fernseher an: Oberfläche in cage (virtuelle GPU der VM), ohne StackPilot-Übergabe
  start({ display: true, withLink: false, flags: '--remote-debugging-port=9333' });
  await step('Start als 568 ohne Capabilities, no_new_privs, PipeWire läuft', async () => {
    await until(() => /Couchdeck-App startet/.test(appLog()), 20000, 'Startmeldung');
    const st = dexec('grep -E "^(Uid|CapEff|CapPrm|NoNewPrivs)" /proc/$(pgrep -o -f /opt/couchdeck/run.sh)/status');
    assert.match(st, /Uid:\s+568\s+568\s+568\s+568/);
    assert.match(st, /CapEff:\s+0+\n/);
    assert.match(st, /CapPrm:\s+0+\n/);
    assert.match(st, /NoNewPrivs:\s+1/);
    // yt-dlp entpackt sich nach /tmp – nur die Version, kein Abruf bei YouTube
    assert.match(dexec('/opt/couchdeck/bin/yt-dlp --version'), /^\d{4}\.\d{2}\.\d{2}/);
    await until(() => dexec('pgrep -x pipewire && pgrep -x wireplumber && pgrep -x dbus-daemon && echo ok').includes('ok'), 15000, 'PipeWire');
    await sleep(4000);
    assert.equal((appLog().match(/disconnected from pipewire/g) || []).length, 0, 'WirePlumber stabil');
    const users = docker('top', NAME, '-eo', 'pid,uid,comm').split('\n').slice(1).filter(Boolean);
    const foreign = users.filter((l) => !/^\s*\d+\s+568\s/.test(l));
    assert.deepEqual(foreign, [], 'kein Prozess als root');
  });
  await step('Oberfläche startet in cage: angemeldet, ohne Server-Ein/Aus und Bluetooth, kein StackPilot-Hinweis', async () => {
    await until(() => dexec('(pgrep -x sway || pgrep -x cage) >/dev/null && echo ok').includes('ok'), 30000, 'sway/cage');
    const text = await until(() => evaluate(9333, 'document.body.innerText.length > 50 && document.body.innerText'), 40000, 'Oberfläche');
    assert.doesNotMatch(text, /Anmelden mit|Quick Connect/, 'sollte angemeldet sein');
    const menu = await evaluate(9333, '(async () => { openMenu(); await new Promise((r) => setTimeout(r, 1500)); const t = document.body.innerText; closeOverlay(); return { t, container: S.container }; })()');
    assert.equal(menu.container, true);
    assert.doesNotMatch(menu.t, /Server herunterfahren|Server neu starten|Bluetooth/);
    assert.doesNotMatch(menu.t, /StackPilot/);
    assert.match(menu.t, /Medienspeicher/, 'Speicher aus dem Medienordner');
    const electron = dexec("pgrep -o -f '^/opt/couchdeck/electron/electron --ozone' >/dev/null && echo ok || echo nein");
    assert.match(electron, /ok/, 'Beenden-Muster passt auf den Electron-Hauptprozess');
  });
  await step('Streamen vom Handy: Empfänger läuft (DIAL im Heimnetz), Menü zeigt ihn', async () => {
    const st = await until(() => evaluate(9333, "cd.call('cast:status').then((s) => s.running && s)"), 30000, 'Cast-Empfänger');
    assert.equal(st.name, 'Couchdeck');
    // DIAL-Port 8099 (hex 1FA3) lauscht (ohne ss im Abbild: direkt aus /proc)
    assert.match(dexec("grep -ci ':1FA3 [0-9A-F:]* 0A ' /proc/net/tcp /proc/net/tcp6 | awk -F: '{s+=$2} END {print s}'"), /^[1-9]/);
    // … aber nur an der Heimnetz-Adresse, nicht auf allen Schnittstellen (0.0.0.0 / ::)
    assert.equal(dexec("grep -ciE ' (00000000|0{32}):1FA3 [0-9A-F:]* 0A ' /proc/net/tcp /proc/net/tcp6 | awk -F: '{s+=$2} END {print s}'").trim(), '0');
    const text = await evaluate(9333, "(async () => { openCastDialog(); await new Promise((r) => setTimeout(r, 800)); const t = document.querySelector('#overlay').innerText; closeOverlay(); return t; })()");
    assert.match(text, /Bereit als „Couchdeck“/);
    assert.doesNotMatch(appLog(), /Cast: (Start fehlgeschlagen|yt-cast-receiver fehlt)/);
  });
  await step('Hörprotokoll läuft im Container (Port 4180, ListenBrainz-Schnittstelle, nur mit Token)', async () => {
    const r = await until(async () => { const x = await fetch('http://127.0.0.1:4180/1/validate-token').then((y) => y.json()); return x; }, 20000, 'Hörprotokoll');
    assert.equal(r.valid, false);
    const add = dexec('/opt/couchdeck/hoerprotokoll add-user prueftest');
    const token = add.split('\n').find((l) => /^[A-Za-z0-9_-]{20,}$/.test(l.trim()))?.trim();
    const ok = await fetch('http://127.0.0.1:4180/1/validate-token', { headers: { Authorization: `Token ${token}` } }).then((y) => y.json());
    assert.equal(ok.user_name, 'prueftest');
    dexec('/opt/couchdeck/hoerprotokoll remove-user prueftest');
  });
  await step('Bild-in-Bild unter sway: Video schwebend in der rechten Spalte, Fokus bei der Oberfläche, zurück ins Vollbild', async () => {
    const sw = 'export WAYLAND_DISPLAY=wayland-1 SWAYSOCK=$(ls /run/couchdeck/sway-ipc.*.sock | head -1); ';
    const tree = () => JSON.parse(dexec(sw + 'swaymsg -t get_tree -r'));
    const find = (n, pred) => (pred(n) ? n : (n.nodes || []).concat(n.floating_nodes || []).map((c) => find(c, pred)).find(Boolean));
    const elPid = Number(dexec("pgrep -o -f '^/opt/couchdeck/electron/electron --ozone'").trim());
    // Das echte mpv von Couchdeck trägt die Fensterkennung, die Bild-in-Bild sucht (letzte Angabe zählt)
    const mpvArgs = dexec("pgrep -a -x mpv | head -1");
    const ids = [...mpvArgs.matchAll(/--wayland-app-id=(\S+)/g)].map((m) => m[1]);
    const { APP_ID } = require(path.join(__dirname, '..', '..', 'apps', 'couchdeck', 'src', 'main', 'pip.js'));
    assert.equal(ids.at(-1), APP_ID, 'mpv: ' + ids.join(','));
    assert.ok(find(tree(), (n) => n.pid === elPid), 'Oberfläche als Fenster unter sway');
    // Testbild (kein Ton, kein Netz) mit derselben Fensterkennung wie der Couchdeck-Player
    docker('exec', '-d', '-u', '568', NAME, 'bash', '-c', sw + 'exec mpv --no-config --ao=null --fullscreen --wayland-app-id=couchdeck-player --loop=inf av://lavfi:testsrc=size=1920x1080:rate=10');
    await until(() => find(tree(), (n) => n.app_id === 'couchdeck-player' && n.fullscreen_mode === 1), 20000, 'Testvideo im Vollbild');
    // Echter Steuerbaustein (pip.js) gegen das echte sway
    const pipJs = (method) => dexec(sw + `ELECTRON_RUN_AS_NODE=1 /opt/couchdeck/electron/electron -e "const { Pip } = require('/opt/couchdeck/app/src/main/pip.js'); new Pip({ pid: ${elPid} }).${method}().then((s) => console.log(JSON.stringify(s)))"`);
    const st = JSON.parse(pipJs('enter').trim().split('\n').at(-1));
    assert.equal(st.active, true);
    const out = JSON.parse(dexec(sw + 'swaymsg -t get_outputs -r')).find((o) => o.active).rect;
    const win = await until(() => find(tree(), (n) => n.app_id === 'couchdeck-player' && n.type === 'floating_con'), 10000, 'schwebendes Video');
    assert.ok(Math.abs(win.rect.width - st.rect.w) <= 2 && Math.abs(win.rect.x + win.rect.width + st.rect.margin - out.width) <= 2, JSON.stringify(win.rect));
    assert.ok(win.rect.width < out.width * 0.35, 'klein');
    assert.equal(find(tree(), (n) => n.focused)?.pid, elPid, 'Fokus bei der Oberfläche');
    // Oberfläche rückt nach links (Spaltenbreite aus der Geometrie)
    const css = await evaluate(9333, `(() => { const b = document.body; b.classList.add('pip'); b.style.setProperty('--pip-col', '${st.rect.column}px');
      const w = document.getElementById('screens').getBoundingClientRect().width; b.classList.remove('pip'); return { w, full: innerWidth }; })()`);
    assert.ok(Math.abs(css.full - css.w - st.rect.column) <= 2, JSON.stringify(css));
    pipJs('exit');
    await until(() => find(tree(), (n) => n.app_id === 'couchdeck-player' && n.fullscreen_mode === 1), 10000, 'zurück im Vollbild');
    dexec("pkill -f 'lavfi[:]testsrc'");
  });
  if (!process.argv.includes('--ohne-entdecken')) await step('Entdecken: echte Quellen (HN, TKSST, 1 Themensuche), Karten mit Herkunft, Rückmeldung wirkt', async () => {
    await evaluate(9333, 'push(ytDiscoverScreen()) && true');
    const cards = await until(() => evaluate(9333, "(() => { const c = [...document.querySelectorAll('.screen:not([hidden]) .grid .card.yt')]; return c.length >= 8 && c.map((n) => n.querySelector('.why')?.textContent || ''); })()"), 120000, 'Entdecken-Karten');
    assert.ok(cards.every((w) => w.length > 0), 'jede Karte mit Herkunft');
    const st = JSON.parse(rd(path.join(data, '.config', 'couchdeck', 'discovery.json')));
    console.log('   Quellen:', Object.entries(st.sources).map(([k, v]) => `${k}=${v.lastError || `ok (${v.count})`}`).join(', '), '· Vorrat', Object.keys(st.videos).length);
    assert.ok(st.sources.hn?.lastSuccess, 'Hacker News erreichbar');
    assert.ok(st.sources.tksst?.lastSuccess, 'TKSST erreichbar');
    assert.equal(st.sources.playlists, undefined, 'Playlists aus');
    assert.ok((st.oembed || []).length <= 5, 'oEmbed gedeckelt');
    const text = await evaluate(9333, "document.querySelector('.screen:not([hidden])').innerText");
    assert.match(text, /Gerade im Gespräch/);
    assert.match(text, /Deutscher Sprachraum/);
    assert.doesNotMatch(text, /StackPilot/);
    // Rückmeldung „Nicht interessiert“ blendet die erste Karte aus
    const first = await evaluate(9333, "(async () => { const card = document.querySelector('.screen:not([hidden]) .grid .card.yt'); const e = card.ytItem; await cd.call('yt:discover-feedback', { entry: e, kind: 'hide' }); const d = await cd.call('yt:discover', { newMix: true }); return { id: e.id, again: d.items.some((x) => x.id === e.id) }; })()");
    assert.equal(first.again, false);
    await evaluate(9333, 'pop() && true');
  });
  await step('Musik: Album spielen, „Läuft gerade“ mit Cover und Warteschlange, Mischen und offen gemischt', async () => {
    const r = await evaluate(9333, `(async () => {
      const albums = await cd.call('jf:items', { recursive: true, includeItemTypes: 'MusicAlbum', limit: 5 });
      const album = albums.Items.find((a) => /Hohe Töne/.test(a.Name)) || albums.Items[0];
      await cd.call('player:repeat', 'off'); await cd.call('player:shuffle', false);
      await cd.call('music:play', { albumId: album.Id });
      for (let i = 0; i < 60 && !(S.player?.active && S.player.audio); i++) await new Promise((r) => setTimeout(r, 250));
      push(nowPlayingScreen({ showQueue: true }));
      await new Promise((r) => setTimeout(r, 2500));
      const scr = document.querySelector('.now-playing:not([hidden])');
      const rows = scr.querySelectorAll('.np-qrow').length;
      const cover = getComputedStyle(scr.querySelector('.np-cover')).backgroundImage;
      const title = scr.querySelector('.np-title').textContent;
      const big = scr.querySelectorAll('.np-controls .np-ctl').length;
      const miniHidden = document.getElementById('mini').hidden;
      // Einreihen: kommt direkt nach dem laufenden Titel (vor dem Rest des Albums), Überschrift „In der Warteschlange“
      const q0 = await cd.call('player:queue');
      const pick = q0.items.at(-1).Id;
      await cd.call('music:enqueue', { ids: [pick] });
      await new Promise((r) => setTimeout(r, 800));
      const q1 = await cd.call('player:queue');
      const queuedNext = q1.queued === 1 && q1.items[q1.index + 1].Id === pick;
      const queuedHead = [...scr.querySelectorAll('.np-queue h3')].map((n) => n.textContent)[0];
      const sh = await cd.call('player:shuffle', true);
      const rad = await cd.call('player:repeat', 'radio');
      await new Promise((r) => setTimeout(r, 2500));
      const q = await cd.call('player:queue');
      const radioRows = [...scr.querySelectorAll('.np-queue h3')].map((n) => n.textContent);
      await cd.call('player:repeat', 'off'); await cd.call('player:shuffle', false);
      await cd.call('player:control', 'stop');
      return { rows, cover, title, big, miniHidden, queuedNext, queuedHead, shuffle: sh.shuffle, repeat: rad.repeat, queueLen: q.items.length, radio: q.radio.length, radioRows };
    })()`);
    assert.ok(r.rows >= 2, 'Warteschlange: ' + r.rows);
    assert.equal(r.big, 3, 'nur ⏮ ⏯ ⏭ groß'); assert.equal(r.miniHidden, true, 'kein zweiter Mini-Player in „Läuft gerade“');
    assert.equal(r.queuedNext, true, 'Eingereihtes kommt als Nächstes'); assert.equal(r.queuedHead, 'In der Warteschlange');
    assert.match(r.cover, /url\(/, 'Albumcover');
    assert.ok(r.title.length > 0);
    assert.equal(r.shuffle, true); assert.equal(r.repeat, 'radio');
    assert.ok(r.radio > 0, 'offen gemischt hängt Titel an');
    assert.ok(r.radioRows.includes('Danach: offen gemischt'), JSON.stringify(r.radioRows));
    assert.doesNotMatch(appLog(), /Lua error|couchdeck_osc.*error/i, 'Player-Leiste (Lua) lädt fehlerfrei');
  });
  await step('Musik-Player: Lautstärke im Player, Spulen über den Balken, Warteschlange bleibt offen', async () => {
    const r = await evaluate(9333, `(async () => {
      const albums = await cd.call('jf:items', { recursive: true, includeItemTypes: 'MusicAlbum', limit: 5 });
      await cd.call('player:repeat', 'off'); await cd.call('player:shuffle', false);
      await cd.call('music:play', { albumId: albums.Items[0].Id });
      for (let i = 0; i < 60 && !(S.player?.active && S.player.audio && S.player.duration); i++) await new Promise((r) => setTimeout(r, 250));
      try { localStorage.setItem('couchdeck.nowPlaying.queueOpen', '0'); } catch {}
      push(nowPlayingScreen());
      await new Promise((r) => setTimeout(r, 1200));
      let scr = document.querySelector('.now-playing:not([hidden])');
      const queueHiddenFirst = scr.querySelector('.np-queue').hidden;
      const solo = scr.querySelector('.np-layout').classList.contains('solo');
      [...scr.querySelectorAll('.np-tool')].find((b) => /Mehr/.test(b.textContent)).dispatchEvent(new CustomEvent('cdselect'));
      await new Promise((r) => setTimeout(r, 300));
      const more = [...document.querySelectorAll('#overlay .np-more .setting')].map((b) => b.textContent);
      closeOverlay();
      const hasVolume = !!scr.querySelector('.np-info .np-vol .volbar');
      const hintsHidden = document.getElementById('hints').hidden;
      const hasSeek = !!scr.querySelector('.seekbar');
      const backdrop = [...scr.querySelectorAll('.np-backdrop.on')].map((n) => getComputedStyle(n).backgroundImage).join('');
      const hasBackdropClass = scr.classList.contains('has-backdrop');
      // Spulen per Klick auf den Balken (Mitte) → Position etwa bei der Hälfte
      const sb = scr.querySelector('.seekbar').getBoundingClientRect();
      const opts = { bubbles: true, clientX: sb.left + sb.width * 0.5, clientY: sb.top + sb.height / 2, pointerId: 1 };
      scr.querySelector('.seekbar').dispatchEvent(new PointerEvent('pointerdown', opts));
      scr.querySelector('.seekbar').dispatchEvent(new PointerEvent('pointerup', opts));
      await new Promise((r) => setTimeout(r, 1500));
      const posAfterSeek = S.player.pos, dur = S.player.duration;
      // Warteschlange öffnen (Y), Ansicht schließen, neu öffnen → wieder offen
      S.stack.at(-1).onAction('north'); await new Promise((r) => setTimeout(r, 300)); pop();
      push(nowPlayingScreen()); await new Promise((r) => setTimeout(r, 800));
      scr = document.querySelector('.now-playing:not([hidden])');
      const queueOpenAgain = !scr.querySelector('.np-queue').hidden;
      pop();
      await cd.call('player:control', 'stop');
      return { queueHiddenFirst, solo, more, hasVolume, hintsHidden, hasSeek, posAfterSeek, dur, queueOpenAgain, backdrop, hasBackdropClass };
    })()`);
    assert.equal(r.hasVolume, true, 'Lautstärke direkt im Player'); assert.equal(r.hasSeek, true);
    assert.equal(r.hintsHidden, true, 'Tastenhinweise standardmäßig aus');
    assert.equal(r.solo, true, 'ohne Warteschlange: Player groß in der Mitte');
    for (const re of [/Zum Album/, /Mischen/, /Wiederholen/, /Schlaf-Timer/, /Jam starten/, /Wiedergabe beenden/]) assert.ok(r.more.some((t) => re.test(t)), 'Mehr: ' + r.more.join('|'));
    assert.ok(r.dur > 0 && r.posAfterSeek >= r.dur * 0.35 && r.posAfterSeek <= r.dur * 0.75, `Spulen: ${r.posAfterSeek} von ${r.dur}`);
    assert.equal(r.queueHiddenFirst, true); assert.equal(r.queueOpenAgain, true, 'Warteschlange bleibt offen');
    assert.match(r.backdrop, /url\(/, 'Hintergrund aus dem Albumcover'); assert.equal(r.hasBackdropClass, true);
  });
  if (SHOTS) await step('Bildschirmfotos „Läuft gerade“ (Warteschlange, groß, Mehr)', async () => {
    const pause = (ms) => `await new Promise((r) => setTimeout(r, ${ms}));`;
    const ok = await evaluate(9333, `(async () => {
      const albums = await cd.call('jf:items', { recursive: true, includeItemTypes: 'MusicAlbum', limit: 5 });
      await cd.call('player:repeat', 'radio'); await cd.call('player:shuffle', false);
      await cd.call('music:play', { albumId: albums.Items[0].Id });
      for (let i = 0; i < 60 && !(S.player?.active && S.player.audio && S.player.duration); i++) ${pause(250)}
      push(nowPlayingScreen({ showQueue: true })); ${pause(2000)}
      const q0 = await cd.call('player:queue');
      await cd.call('music:enqueue', { ids: [q0.items.at(-1).Id] }); ${pause(2500)}
      return !!document.querySelector('.now-playing:not([hidden]) .np-qrow');
    })()`, 40000);
    assert.equal(ok, true, 'Warteschlange sichtbar');
    await screenshot(9333, path.join(SHOTS, 'np-warteschlange.png'));
    const both = await evaluate(9333, `(async () => {
      const scr = document.querySelector('.now-playing:not([hidden])');
      [...scr.querySelectorAll('.np-tool')].find((b) => /Liedtext/.test(b.textContent)).dispatchEvent(new CustomEvent('cdselect')); ${pause(1500)}
      const sides = [...scr.querySelectorAll('.np-side')].filter((n) => !n.hidden && n.getBoundingClientRect().width > 100).length;
      return sides;
    })()`);
    assert.equal(both, 2, 'Warteschlange und Liedtext nebeneinander');
    await screenshot(9333, path.join(SHOTS, 'np-beide.png'));
    await evaluate(9333, `(async () => { [...document.querySelectorAll('.now-playing:not([hidden]) .np-tool')].find((b) => /Liedtext/.test(b.textContent)).dispatchEvent(new CustomEvent('cdselect')); ${pause(500)} return true; })()`);
    await evaluate(9333, `(async () => { S.stack.at(-1).onAction('north'); ${pause(800)} return true; })()`);
    await screenshot(9333, path.join(SHOTS, 'np-gross.png'));
    await evaluate(9333, `(async () => { [...document.querySelectorAll('.now-playing:not([hidden]) .np-tool')].find((b) => /Mehr/.test(b.textContent)).dispatchEvent(new CustomEvent('cdselect')); ${pause(800)} return true; })()`);
    await screenshot(9333, path.join(SHOTS, 'np-mehr.png'));
    await evaluate(9333, `(async () => { closeOverlay(); S.stack.at(-1).onAction('north'); pop(); await cd.call('player:repeat', 'off'); await cd.call('player:control', 'stop'); return true; })()`);
  });
  await step('Musik-Mixe: Stimmungen und Genres, Zufallsmix aus aller Musik, Titel per X/Rechtsklick in die Warteschlange', async () => {
    const r = await evaluate(9333, `(async () => {
      await cd.call('player:control', 'stop');
      const mx = await cd.call('music:mixes');
      const energie = await cd.call('music:mix-tracks', { kind: 'mood', id: 'energie' });
      const ambient = await cd.call('music:mix-tracks', { kind: 'genre', id: 'Ambient' });
      await cd.call('music:random-all');
      for (let i = 0; i < 60 && !(S.player?.active && S.player.audio); i++) await new Promise((r) => setTimeout(r, 250));
      const q1 = await cd.call('player:queue');
      const r2 = await cd.call('music:enqueue', { ids: [energie[0].Id], next: true });
      const q2 = await cd.call('player:queue');
      // Oberfläche: Musikseite zeigt Zufallsmix-Knopf und Stimmungs-Kacheln; Rechtsklick öffnet den Warteschlangen-Dialog
      push(trackListScreen({ title: 'Energie', kind: 'mood', id: 'energie' }));
      await new Promise((r) => setTimeout(r, 1500));
      const row = document.querySelector('.screen:not([hidden]) .np-row');
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 300));
      const dialog = document.querySelector('#overlay:not([hidden]) .queue-dialog')?.innerText || '';
      closeOverlay(); pop();
      await cd.call('player:repeat', 'off'); await cd.call('player:control', 'stop');
      return { moods: mx.moods.map((m) => m.id), genres: mx.genres.map((g) => g.name), energie: energie.map((t) => t.Name),
        ambient: ambient.length, mode: q1.repeat, next: q2.ids[q2.index + 1] === energie[0].Id, queued: r2.queued, dialog };
    })()`);
    assert.ok(r.moods.includes('energie') && r.moods.includes('entspannt'), JSON.stringify(r.moods));
    assert.ok(r.genres.includes('Rock') && r.genres.includes('Ambient'), JSON.stringify(r.genres));
    assert.ok(r.energie.length >= 3 && r.energie.every((n) => /Brummen|Grollen|Summen/.test(n)), JSON.stringify(r.energie));
    assert.equal(r.ambient, 3);
    assert.equal(r.mode, 'radio', 'Zufallsmix = offen gemischt');
    assert.equal(r.queued, true); assert.equal(r.next, true, 'als Nächstes eingereiht');
    assert.match(r.dialog, /Als Nächstes spielen/);
  });
  await step('Jam aus dem Player nach Zufallsmix: Freigabe direkt über Jellyfin, Übernahme klappt', async () => {
    const r = await evaluate(9333, `(async () => {
      await cd.call('music:random-all');
      for (let i = 0; i < 60 && !(S.player?.active && S.player.audio); i++) await new Promise((r) => setTimeout(r, 250));
      await new Promise((r) => setTimeout(r, 1500));
      const q = await cd.call('player:queue');
      let jam, err = null;
      try { jam = await cd.call('jam:from-player'); } catch (e) { err = e.message; }
      const st = await cd.call('jam:status');
      await cd.call('jam:stop').catch(() => {});
      await cd.call('player:repeat', 'off'); await cd.call('player:shuffle', false); await cd.call('player:control', 'stop');
      return { err, active: jam?.active, skipped: jam?.skipped || 0, queueLen: q.ids.length - q.index, jamQueue: st.state?.queue?.length ?? null, current: st.state?.current?.title || null };
    })()`);
    assert.equal(r.err, null, 'Jam-Übernahme: ' + r.err);
    assert.equal(r.active, true);
    assert.equal(r.skipped, 0);
    assert.ok(r.current, 'laufender Titel im Jam');
  });
  await step('Musik ↔ Video: zwei Player, einer pausiert; Tauschen per ⏯; nach dem Video je Einstellung', async () => {
    const r = await evaluate(9333, `(async () => {
      const wait = async (fn, ms = 20000) => { for (let i = 0; i < ms / 250 && !fn(); i++) await new Promise((r) => setTimeout(r, 250)); return !!fn(); };
      const film = (await cd.call('jf:items', { recursive: true, includeItemTypes: 'Movie', searchTerm: 'Couchdeck Testfilm' })).Items[0];
      const albums = await cd.call('jf:items', { recursive: true, includeItemTypes: 'MusicAlbum', limit: 5 });
      await cd.call('player:repeat', 'all'); await cd.call('player:shuffle', false);
      await cd.call('sys:setting', { section: 'music', key: 'afterVideo', value: 'resume' });
      await cd.call('music:play', { albumId: albums.Items[0].Id });
      const musicOn = await wait(() => S.player?.music?.active && !S.player.music.paused && S.player.music.pos > 0.5);
      // Film starten → Musik pausiert, bleibt geladen
      await cd.call('player:play', { ids: [film.Id], startTicks: 0 });
      const videoOn = await wait(() => S.player?.video?.active && !S.player.video.paused && S.player.video.pos > 0.5);
      const a = { front: S.player.front, musicPaused: S.player.music?.paused, musicHeld: S.player.music?.held, musicActive: !!S.player.music?.active };
      const musicPos = S.player.music.pos;
      // ⏯ bei der Musik → Musik läuft, Film pausiert
      await cd.call('player:control', { cmd: 'toggle', target: 'music' });
      await wait(() => S.player.front === 'music' && !S.player.music.paused && S.player.video?.paused);
      await new Promise((r) => setTimeout(r, 1200));
      const b = { front: S.player.front, videoPaused: S.player.video?.paused, videoHeld: S.player.video?.held, musicPaused: S.player.music.paused, musicResumedAt: musicPos, musicPosNow: S.player.music.pos };
      // ⏯ beim Film → Film läuft, Musik pausiert
      await cd.call('player:control', { cmd: 'toggle', target: 'video' });
      await wait(() => S.player.front === 'video' && !S.player.video.paused && S.player.music.paused);
      const c = { front: S.player.front, musicPaused: S.player.music.paused };
      // Film beenden mit „läuft weiter“ → Musik spielt nach ~1,5 s von selbst
      await cd.call('player:control', { cmd: 'stop', target: 'video' });
      const resumed = await wait(() => !S.player.video && S.player.music && !S.player.music.paused, 8000);
      // „anbieten“: Film erneut, beenden → Musik bleibt pausiert
      await cd.call('sys:setting', { section: 'music', key: 'afterVideo', value: 'offer' });
      await cd.call('player:play', { ids: [film.Id], startTicks: 0 });
      await wait(() => S.player?.video?.active && !S.player.video.paused && S.player.music?.paused);
      await cd.call('player:control', { cmd: 'stop', target: 'video' });
      await new Promise((r) => setTimeout(r, 2500));
      const offer = { video: !!S.player.video, musicPaused: S.player.music?.paused, toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ') };
      await cd.call('player:control', { cmd: 'stop', target: 'music' });
      await cd.call('player:repeat', 'off');
      return { film: !!film, musicOn, videoOn, a, b, c, resumed, offer };
    })()`);
    assert.equal(r.film, true, 'Testfilm in Jellyfin');
    assert.equal(r.musicOn, true, 'Musik läuft'); assert.equal(r.videoOn, true, 'Film läuft');
    assert.deepEqual(r.a, { front: 'video', musicPaused: true, musicHeld: true, musicActive: true }, 'Film startet → Musik pausiert');
    assert.equal(r.b.front, 'music'); assert.equal(r.b.videoPaused, true); assert.equal(r.b.videoHeld, true); assert.equal(r.b.musicPaused, false);
    assert.ok(r.b.musicPosNow >= r.b.musicResumedAt, `Musik geht an derselben Stelle weiter (${r.b.musicResumedAt} → ${r.b.musicPosNow})`);
    assert.deepEqual(r.c, { front: 'video', musicPaused: true }, 'Tauschen zurück zum Film');
    assert.equal(r.resumed, true, '„läuft weiter“: Musik spielt nach dem Film');
    assert.equal(r.offer.video, false); assert.equal(r.offer.musicPaused, true, '„anbieten“: Musik bleibt pausiert');
    assert.match(r.offer.toast, /Musik pausiert/, 'Hinweis zum Fortsetzen');
    const procs = dexec("pgrep -fc 'couchdeck-mpv-' || true").trim();
    assert.ok(Number(procs) >= 2, 'zwei mpv-Prozesse (Video + Musik): ' + procs);
    assert.match(dexec("pgrep -fa 'couchdeck-mpv-.*-musik' || true"), /--vid=no/, 'Musik-mpv ohne Bild');
  });
  await step('Startlautstärke gilt auch für einen später auftauchenden Ausgang – einmal je Start', async () => {
    // Stummer Testausgang (gibt nichts aus), mit gemerkter Lautstärke 100 % und von außen zum
    // Standard gemacht – wie WirePlumber, wenn der AirPlay-Lautsprecher nach dem Start auftaucht
    dexec('pactl load-module module-null-sink sink_name=cdtest_sink sink_properties=device.description=CdTest >/dev/null');
    const vol = () => Number(/(\d+)%/.exec(dexec('pactl get-sink-volume cdtest_sink'))[1]);
    dexec('pactl set-sink-volume cdtest_sink 100% && pactl set-default-sink cdtest_sink');
    await until(() => vol() === 40, 10000, '40 % auf dem neuen Standardausgang');
    assert.match(dexec('wpctl get-volume @DEFAULT_AUDIO_SINK@'), /Volume: 0\.40/); // wie auf Hexmax gemessen: pactl 60 % = wpctl 0.60
    await evaluate(9333, "cd.call('sys:setVolume', 70).then(() => true)");
    await sleep(7000);
    assert.equal(vol(), 70, 'eigene Einstellung bleibt');
    assert.match(appLog(), /Startlautstärke cdtest_sink: 40/);
  });
  if (!hasNdImage) console.log('– Navidrome-Schritt übersprungen (Abbild fehlt)');
  else await step('Musik über Navidrome: Profil, Startseite mit Mixen, Cover, Album, Läuft gerade (Herz, Liedtext, Schlaf), Radio, Rückblick, Freigaben', async () => {
    try { await ndStep(); } finally {
      await evaluate(9333, `(async () => { await cd.call('player:control', { cmd: 'stop', target: 'music' }).catch(() => {}); await cd.call('nd:settings', { lyricsOnline: true }).catch(() => {});
        for (const p of (await cd.call('nd:status')).profiles) await cd.call('nd:profile-remove', p.id); switchSection('music', { reset: true }); return true; })()`, 20000).catch(() => {});
    }
  });
  async function ndStep() {
    await startNavidrome();
    const r = await evaluate(9333, `(async () => {
      const wait = async (fn, ms = 20000) => { for (let i = 0; i < ms / 250 && !fn(); i++) await new Promise((r) => setTimeout(r, 250)); return !!fn(); };
      const top = () => document.querySelector('#screens .screen:not([hidden]):last-child') || [...document.querySelectorAll('.screen:not([hidden])')].at(-1);
      const fire = (b) => b.dispatchEvent(new Event('cdselect'));
      const before = await cd.call('nd:status');
      await cd.call('nd:settings', { lyricsOnline: false }); // keine Anfrage an lrclib.net im Test
      const wrong = await cd.call('nd:profile-add', { user: 'max', password: 'falsch' }).then(() => 'angelegt', (e) => e.message);
      const st = await cd.call('nd:profile-add', { user: 'max', password: 'geheim123', name: 'Max' });
      const mixes = await cd.call('nd:mixes-run');
      switchSection('music', { reset: true });
      const homeOk = await wait(() => top()?.querySelectorAll('.nd-card').length >= 4);
      const homeText = top().innerText;
      const home = await cd.call('nd:home');
      const album = home.newest[0];
      // wie die Oberfläche: als Bild (img-src erlaubt cdcover:, Datenabrufe per fetch bleiben gesperrt)
      const cover = await new Promise((res) => { const im = new Image(); im.onload = () => res({ ok: true, w: im.naturalWidth }); im.onerror = () => res({ ok: false }); im.src = 'cdcover://nd/' + encodeURIComponent(album.cover) + '?s=120'; });
      push(albumScreen(ndAlbumStub(album)));
      await wait(() => top().querySelectorAll('.list-item').length >= 3);
      const albumButtons = [...top().querySelectorAll('.actions .action')].map((b) => b.textContent);
      await cd.call('player:repeat', 'off'); await cd.call('player:shuffle', false);
      await cd.call('music:play', { albumId: album.id });
      const playing = await wait(() => S.player?.music?.active && S.player.music.source === 'navidrome' && S.player.music.pos > 0.5);
      push(nowPlayingScreen({ showQueue: true }));
      await new Promise((r) => setTimeout(r, 2500));
      const scr = document.querySelector('.now-playing:not([hidden])');
      const npCover = getComputedStyle(scr.querySelector('.np-cover')).backgroundImage;
      const rows = scr.querySelectorAll('.np-qrow').length;
      const btn = (re) => [...scr.querySelectorAll('.np-heart, .np-tool')].find((b) => re.test(b.textContent) && !b.hidden);
      fire(btn(/^♡$/));
      const heart = await wait(() => btn(/^♥$/), 5000);
      const starred = (await cd.call('nd:starred', S.player.music.itemId)).starred;
      fire(btn(/Liedtext/));
      await wait(() => /Kein Liedtext|Quelle/.test(scr.querySelector('.np-lyrics').textContent), 8000);
      const lyrics = scr.querySelector('.np-lyrics').textContent;
      fire(btn(/Mehr/));
      await new Promise((r) => setTimeout(r, 300));
      const moreRows = [...document.querySelectorAll('#overlay .np-more .setting')].map((b) => b.textContent);
      const sleepRow = () => [...document.querySelectorAll('#overlay .np-more .setting')].find((b) => /Schlaf-Timer/.test(b.textContent));
      fire(sleepRow());
      const status = () => scr.querySelector('.np-status').textContent;
      const sleepOn = await wait(() => /15 min/.test(sleepRow()?.textContent || '') && /Schlaf: 15 min/.test(status()), 3000);
      closeOverlay();
      for (let i = 0; i < 5; i++) await cd.call('music:sleep');
      const sleepOff = await wait(() => !/Schlaf/.test(status()), 3000);
      const pos0 = S.player.music.pos;
      return { before, wrong, profiles: st.profiles.length, mixes: mixes.profiles?.max, homeOk, homeText: homeText.slice(0, 400), cover, albumButtons,
        playing, npCover, rows, heart, starred, lyrics, moreRows, sleepOn, sleepOff, pos0 };
    })()`, 90000);
    assert.equal(r.before.configured, true, 'Navidrome-Adresse aus der Umgebung');
    assert.equal(r.before.enabled, false, 'ohne Profil bleibt Musik bei Jellyfin');
    assert.match(r.wrong, /Passwort falsch/);
    assert.equal(r.profiles, 1);
    assert.ok(r.mixes && !r.mixes.error && r.mixes.smart.total >= 6, 'Mixe: ' + JSON.stringify(r.mixes));
    assert.equal(r.homeOk, true, 'Startseite mit Karten');
    assert.match(r.homeText, /es hört: Max/); assert.match(r.homeText, /Für dich/); assert.match(r.homeText, /Neu in der Bibliothek/);
    assert.ok(r.cover.ok && r.cover.w > 0, 'Cover über cdcover://: ' + JSON.stringify(r.cover));
    assert.ok(r.albumButtons.some((t) => /Radio ab Album/.test(t)) && !r.albumButtons.some((t) => /Albumdetails/.test(t)), r.albumButtons.join('|'));
    assert.equal(r.playing, true, 'Navidrome-Titel läuft im Musik-Player');
    assert.match(r.npCover, /cdcover:/, 'Cover in „Läuft gerade“');
    assert.ok(r.rows >= 2, 'Warteschlange mit Titeln: ' + r.rows);
    assert.equal(r.heart, true); assert.equal(r.starred, true, 'Herz in Navidrome gesetzt');
    assert.match(r.lyrics, /Kein Liedtext/);
    for (const re of [/Zum Album/, /Zum Künstler/, /Radio ab diesem Titel/, /Zu einer Playlist/]) assert.ok(r.moreRows.some((t) => re.test(t)), 'Mehr (Navidrome): ' + r.moreRows.join('|'));
    assert.equal(r.sleepOn, true, 'Schlaf-Timer 15 min'); assert.equal(r.sleepOff, true, 'Schlaf-Timer wieder aus');
    const r2 = await evaluate(9333, `(async () => {
      const wait = async (fn, ms = 20000) => { for (let i = 0; i < ms / 250 && !fn(); i++) await new Promise((r) => setTimeout(r, 250)); return !!fn(); };
      const top = () => [...document.querySelectorAll('.screen:not([hidden])')].at(-1);
      const id = S.player.music.itemId;
      await cd.call('nd:radio', { kind: 'track', id });
      await wait(() => S.player?.music?.itemId === id && S.player.music.pos > 0.3);
      const q = await cd.call('player:queue');
      push(rueckblickScreen());
      await wait(() => /Noch nichts gesammelt|Minuten/.test(top().innerText), 8000);
      const rb = top().innerText;
      push(ndSharesScreen());
      await wait(() => /Für /.test(top().innerText), 8000);
      const shares = top().innerText;
      push(ndSettingsScreen());
      await wait(() => /Wer hört/.test(top().innerText), 8000);
      const settings = top().innerText;
      const ndStatus = await cd.call('nd:status');
      await cd.call('player:control', { cmd: 'stop', target: 'music' });
      await cd.call('nd:settings', { lyricsOnline: true });
      const left = await cd.call('nd:profile-remove', ndStatus.profiles[0].id); // spätere Schritte (Jam) wieder über Jellyfin
      switchSection('music', { reset: true });
      return { q: { n: q.items.length, nd: q.items.every((i) => i.Id.startsWith('nd-')), named: q.items.filter((i) => i.Name && i.Name !== '…').length, repeat: q.repeat },
        rb: rb.slice(0, 300), shares: shares.slice(0, 600), settings: settings.slice(0, 600), enabled: left.enabled };
    })()`, 60000);
    assert.ok(r2.q.n >= 5 && r2.q.nd && r2.q.named === r2.q.n, 'Radio-Warteschlange: ' + JSON.stringify(r2.q));
    assert.equal(r2.q.repeat, 'radio');
    assert.match(r2.rb, /Noch nichts gesammelt/);
    assert.match(r2.shares, /Für max/i); assert.match(r2.shares, /Playlists/);
    assert.match(r2.settings, /Max/); assert.match(r2.settings, /Tagesmixe/); assert.match(r2.settings, /LRCLIB/);
    for (const t of [r.homeText, r2.rb, r2.shares, r2.settings]) assert.doesNotMatch(t, /\[object |\bnull\b|undefined/, 'kein Platzhaltertext: ' + t.slice(0, 120));
    assert.equal(r2.enabled, false, 'Profil entfernt');
    assert.doesNotMatch(appLog(), /geheim123/, 'Passwort nicht im Protokoll');
    assert.equal(sudo('stat', '-c', '%a', path.join(data, '.config', 'couchdeck', 'config.json')).trim(), '600', 'Konfiguration (mit Passwörtern) nur für den Besitzer');
  }
  await step('Kein Fehler im Protokoll (UI-Fehler, Unbehandelt, Sandbox)', async () => {
    const bad = appLog().split('\n').filter((l) => /Unbehandelt|UI-Fehler|TypeError|ReferenceError|FATAL|sandbox/i.test(l));
    assert.deepEqual(bad.slice(0, 5), []);
  });

  // 2) Fernseher aus, „Jam starten“ über den (StackPilot-)Steuerordner → Jam ohne Bild
  docker('stop', NAME);
  sudo('sh', '-c', `date -Is > ${ctl}/jam-start && chown 568:568 ${ctl}/jam-start`);
  start({ display: false, withLink: true });
  let base = null; let cookie = null; let firstTitle = null; let token = null;
  const guest = async (p, body) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await step('Ohne Bild: Jam startet, Gast hängt zwei Songs an, Wiedergabe läuft (ohne Ton)', async () => {
    const st = await until(() => { const s = status(); return s.jam?.active && s; }, 60000, 'Jam aktiv');
    assert.equal(st.mode, 'headless');
    token = st.jam.qrUrl.match(/\/j\/([A-Za-z0-9_-]+)\//)[1];
    base = `http://127.0.0.1:${st.jam.port}/j/${token}/`;
    assert.equal((await guest('api/join', { name: 'Anna' })).status, 200);
    const found = (await guest('api/search?q=Ton')).body;
    for (const t of found.tracks.filter((x) => /Erster|Zweiter/.test(x.title)).sort((a, b) => a.title.localeCompare(b.title)))
      assert.equal((await guest('api/action', { type: 'add', trackId: t.id })).status, 200);
    firstTitle = (await guest('api/state')).body.state.current.title;
    await until(() => guest('api/state').then((r) => r.body.state.progress?.pos > 1), 15000, 'Wiedergabe');
  });
  await step('App-Update (docker stop): Jam gesichert, Wiedergabe an Jellyfin abgemeldet', async () => {
    await sleep(1500);
    docker('stop', NAME);
    const saved = JSON.parse(rd(path.join(data, '.config', 'couchdeck', 'jam-state.json')));
    assert.equal(saved.keepAlive, true);
    if (!(saved.position >= 1)) console.log(appLog().split('\n').filter((l) => /Jam|beend|Beend|SIGTERM|abgemeldet|===/.test(l)).slice(-15).join('\n'));
    assert.ok(saved.position >= 1, 'Position ' + saved.position);
    assert.match(appLog(), /App wird beendet/);
    assert.equal(docker('inspect', '-f', '{{.State.ExitCode}}', NAME).trim(), '0');
    const r = await fetch(cfg.jellyfinUrl.replace(/\/$/, '') + '/Sessions', { headers: { Authorization: `MediaBrowser Token="${cfg.auth.token}"` } });
    assert.equal((await r.json()).find((x) => x.DeviceId === cfg.deviceId)?.NowPlayingItem ?? null, null);
  });
  await step('Nach dem Update: gleicher Link, Gast angemeldet, gleicher Song läuft weiter', async () => {
    docker('start', NAME);
    await until(() => guest('api/state').then((r) => r.status === 200 && r.body.state.progress?.pos > 1), 60000, 'Jam fortgesetzt');
    const s = (await guest('api/state')).body.state;
    assert.equal(s.you?.name, 'Anna');
    assert.equal(s.current.title, firstTitle);
  });
  {
    const id = crypto.randomUUID();
    const tmp = path.join(T, `req-${id}.json`);
    fs.writeFileSync(tmp, JSON.stringify({ id, action: 'jam-stop', args: {}, at: new Date().toISOString() }));
    sudo('install', '-o', '568', '-g', '568', '-m', '0640', tmp, path.join(ctl, `request-${id}.json`));
    await step('Jam beenden über den Steuerordner: Antwort, Sicherung weg, Container wartet ohne Bild', async () => {
      const answer = await until(() => JSON.parse(rd(path.join(ctl, `response-${id}.json`))), 20000, 'Antwort');
      assert.equal(answer.ok, true);
      await until(() => !dexec("pgrep -f '^/opt/couchdeck/electron/electron --ozone' >/dev/null && echo läuft || true").includes('läuft'), 20000, 'Electron beendet');
      assert.equal(docker('inspect', '-f', '{{.State.Running}}', NAME).trim(), 'true');
      assert.throws(() => rd(path.join(data, '.config', 'couchdeck', 'jam-state.json')));
    });
  }

  // 3) Ohne Übergabeordner (kein StackPilot): startet und wartet still
  start({ display: false, withLink: false });
  await step('Ohne StackPilot-Übergabe: Container läuft, wartet auf den Bildschirm', async () => {
    await until(() => (appLog().match(/Couchdeck-App startet/g) || []).length >= 4, 20000, 'Start');
    await until(() => /Kein Bildschirm – warte/.test(appLog().split('Couchdeck-App startet').at(-1)), 20000, 'Warten');
    await sleep(5000);
    assert.equal(docker('inspect', '-f', '{{.State.Running}}', NAME).trim(), 'true');
  });

  try { docker('rm', '-f', NAME); } catch { /* weg */ }
  try { docker('rm', '-f', ND); } catch { /* weg */ }
  sudo('rm', '-rf', T);
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} Schritte ok`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error('Abbruch:', e.message);
  try { docker('rm', '-f', NAME); } catch { /* weg */ }
  try { docker('rm', '-f', ND); } catch { /* weg */ }
  try { sudo('rm', '-rf', T); } catch { /* weg */ }
  process.exit(2);
});
