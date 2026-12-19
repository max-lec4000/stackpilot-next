// Couchdeck als TrueNAS-App (Container) in der Test-VM prüfen – ohne StackPilot-Übergabe, ohne Ton.
//   sudo docker build -f apps/couchdeck/deploy/truenas/Dockerfile -t couchdeck:cdtest .
//   node scripts/testvm/couchdeck-jam-fixture.mjs setup <lauf>        (sp-test: Testmusik + config.json)
//   node scripts/testvm/couchdeck-fixture-standalone.mjs setup <lauf> (test-ubuntu: eigenes Test-Jellyfin)
//   node scripts/testvm/couchdeck-container-check.cjs <lauf> [abbild] [--ohne-entdecken]
// Ganze Runde auf test-ubuntu vom Laptop aus: scripts/testvm/couchdeck-check-test-ubuntu.sh
// CD_JELLYFIN_CONTAINER: Jellyfin-Container, dessen Abbild das ffmpeg für die Navidrome-Testmusik liefert.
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
const { execFileSync, spawn } = require('node:child_process');
const http = require('node:http');

assert.ok(['sp-test', 'test-ubuntu'].includes(os.hostname()), 'Nur in einer Test-VM (sp-test, test-ubuntu)');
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
/** Kleine, gültige PDF mit n Seiten (für Poppler im Abbild). */
function makePdf(n = 2) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>'];
  objs.push(`<< /Type /Pages /Kids [${Array.from({ length: n }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) {
    const s = `BT /F1 64 Tf 72 700 Td (Seite ${i + 1}) Tj ET 0.4 0.3 0.9 rg 72 120 451 420 re f`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${3 + n * 2} 0 R >> >> >>`);
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  }
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* weiter */ } await sleep(400); }
  throw new Error(`${what} nicht erreicht`);
}
const results = [];
// Beim Entwickeln: CD_NUR=<Suchmuster> führt nur passende Schritte aus (der Start läuft immer)
const ONLY = process.env.CD_NUR ? new RegExp(process.env.CD_NUR) : null;
async function step(name, fn) {
  if (ONLY && results.length >= 2 && !ONLY.test(name)) return;
  try { await fn(); results.push(true); console.log('✓', name); } catch (e) {
    results.push(false); console.log('✗', name, '–', e.message);
    if (results.filter((x) => !x).length === 1) logTail(40, true); // beim ersten Fehler: was sagt Couchdeck?
  }
}
// Test-Navidrome (nur 127.0.0.1, Testdaten, wird am Ende entfernt)
const ND = 'cd-container-nd'; const ND_PORT = 14546; const ND_BASE = `http://127.0.0.1:${ND_PORT}`;
const ND_IMAGE = 'deluan/navidrome:0.65.0';
const hasNdImage = (() => { try { docker('image', 'inspect', ND_IMAGE); return true; } catch { return false; } })();
async function startNavidrome() {
  const dir = path.join(T, 'nd'); fs.mkdirSync(path.join(dir, 'music', 'Playlists'), { recursive: true }); fs.mkdirSync(path.join(dir, 'data'));
  const ff = docker('inspect', '-f', '{{.Config.Image}}', process.env.CD_JELLYFIN_CONTAINER || 'stackpilot-jellyfin-1').trim();
  const gen = 'for a in 1 2; do for t in 1 2 3; do d="/m/ND Band $a/ND Album $a"; mkdir -p "$d"; ' +
    '/usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i "sine=frequency=$((300+a*50+t*20)):duration=40" ' +
    '-metadata title="ND Lied $a.$t" -metadata artist="ND Band $a" -metadata album="ND Album $a" -metadata genre=Rock ' +
    '-metadata date=199$a -metadata track=$t "$d/0$t.mp3"; done; done; ' +
    // weitere kurze Alben mit Cover, damit Startseite, Kategorien und Suche etwas zu zeigen haben
    'i=0; for c in 8a4fff 2f9e8f d9822b c2416b 3b6fd1 6aa84f b5533c 7d6b91 168aad e0a458 5e548e 9c6644; do i=$((i+1)); n=$(printf %02d $i); d="/m/Cover Band $n/Cover Album $n"; mkdir -p "$d"; ' +
    '/usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i "color=c=0x$c:s=300x300" -frames:v 1 "$d/cover.jpg"; ' +
    '/usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i "sine=frequency=$((300+i*30)):duration=20" ' +
    '-metadata title="Lied $n" -metadata artist="Cover Band $n" -metadata album="Cover Album $n" -metadata genre=Jazz -metadata date=20$n -metadata track=1 "$d/01.mp3"; done';
  const uid = `${process.getuid()}:${process.getgid()}`;
  docker('run', '--rm', '--user', uid, '--entrypoint', '/bin/sh', '-v', `${path.join(dir, 'music')}:/m`, ff, '-c', gen);
  fs.writeFileSync(path.join(dir, 'music', 'Playlists', 'Test-Export.m3u'), '#EXTM3U\n../ND Band 1/ND Album 1/01.mp3\n../ND Band 2/ND Album 2/02.mp3\n');
  try { docker('rm', '-f', ND); } catch { /* keiner da */ }
  docker('run', '-d', '--name', ND, '--dns', '127.0.0.1', '-p', `127.0.0.1:${ND_PORT}:4533`, '-v', `${path.join(dir, 'music')}:/music:ro`, '-v', `${path.join(dir, 'data')}:/data`,
    '--user', uid, '-e', 'ND_SCANSCHEDULE=0', '-e', 'ND_LOGLEVEL=warn', ND_IMAGE);
  await until(async () => (await fetch(`${ND_BASE}/ping`)).ok, 60000, 'Navidrome');
  const r = await fetch(`${ND_BASE}/auth/createAdmin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'max', password: 'geheim123' }) });
  await r.text();
  const sub = (x) => fetch(`${ND_BASE}/rest/${x}?u=max&p=geheim123&v=1.16.1&c=test&f=json`).then((y) => y.json()).then((y) => y['subsonic-response']);
  await sub('startScan');
  await until(async () => { const st = (await sub('getScanStatus')).scanStatus; return !st.scanning && st.count >= 18; }, 60000, 'Navidrome-Scan');
}
const data = path.join(T, 'data'); const link = path.join(T, 'link'); const ctl = path.join(link, 'control');
const rd = (p) => sudo('cat', p);
const appLog = () => { try { return rd(path.join(data, 'session.log')); } catch { return ''; } };
/** Bei Fehlern: Ende des Couchdeck-Protokolls (ohne Zeilen mit Schlüsseln/Tokens). */
function logTail(n = 40, quiet = false) {
  const noise = /mod\.rt|module-rt|jackdbus|libcamera|wp-device|dbus\/bus\.cc|rtkit/;
  const lines = appLog().split('\n').filter((l) => !/token|api_key|password|passwort|cookie/i.test(l) && !(quiet && noise.test(l))).slice(-n);
  console.log('---- session.log (Ende) ----\n' + lines.join('\n') + '\n----');
}
const status = () => JSON.parse(rd(path.join(ctl, 'status.json')));

function start({ display, withLink, flags = '' }) {
  try { docker('rm', '-f', NAME); } catch { /* keiner da */ }
  const args = ['run', '-d', '--name', NAME, '--network', 'host', '--read-only', '--stop-timeout', '30',
    '--cap-drop', 'ALL', '--cap-add', 'SETUID', '--cap-add', 'SETGID', '--security-opt', 'no-new-privileges:true',
    '--tmpfs', '/tmp:exec,mode=1777', '--tmpfs', '/run/couchdeck:uid=568,gid=568,mode=0700',
    '-v', `${data}:/data`, '-v', '/run/udev:/run/udev:ro', '-e', 'COUCHDECK_MEDIA_DIRS=/media/Music',
    '-v', `${T}:/media/Music:ro`];
  args.push('-v', '/dev/input:/dev/input', '--device-cgroup-rule', 'c 13:* rmw');
  if (display) {
    args.push('--device', '/dev/dri:/dev/dri');
    // Test-VM ohne 3D-Treiber (nur simpledrm, kein renderD128): wlroots sonst „Software rendering detected“
    // bzw. „Failed to commit output“ (simpledrm kann nur Dumb-Buffer) → Pixman-Renderer.
    // Nur in dieser Prüfung, das Abbild selbst bleibt unverändert.
    if (!fs.existsSync('/dev/dri/renderD128')) {
      args.push('-e', 'WLR_RENDERER_ALLOW_SOFTWARE=1', '-e', 'WLR_RENDERER=pixman', '-e', 'WLR_DRM_NO_ATOMIC=0');
    }
  } else args.push('--tmpfs', '/sys/class/drm:ro');   // kein Bildschirm (Fernseher aus)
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
  await step('Streamen vom Mobilgerät: Empfänger läuft (DIAL im Heimnetz), Menü zeigt ihn', async () => {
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
    // Testtitel sind nur 8 s lang: erst auf einen frischen Titel warten, damit kein Titelwechsel das Fenster schließt
    const mehr = await evaluate(9333, `(async () => {
      for (let i = 0; i < 60 && !(S.player?.duration && S.player.pos < 2); i++) ${pause(150)}
      [...document.querySelectorAll('.now-playing:not([hidden]) .np-tool')].find((b) => /Mehr/.test(b.textContent)).dispatchEvent(new CustomEvent('cdselect')); ${pause(800)}
      return document.querySelectorAll('#overlay:not([hidden]) .np-more .setting').length; })()`, 20000);
    assert.ok(mehr > 0, 'Mehr-Fenster offen');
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
      mouseAct('menu', { target: row }); // Menü-Taste der Maus (Vorgabe: Daumen hinten)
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
  await step('Maus mit echten Tasten: Rechtsklick = zurück, Daumen hinten = Menü, vorn = Infos, Rad – an Oberfläche, Player und kleinem Video; ein Klick beendet nie', async () => {
    const sw = 'export WAYLAND_DISPLAY=wayland-1 SWAYSOCK=$(ls /run/couchdeck/sway-ipc.*.sock | head -1); ';
    // Virtuelle Fünf-Tasten-Maus (uinput): echte Tasten wie von Max' Maus; den Zeiger setzt sway
    const mouse = spawn('sudo', ['-n', 'python3', path.join(__dirname, 'vmaus.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
    const answers = []; let buf = '';
    mouse.stdout.on('data', (d) => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) answers.shift()?.(x); });
    const reply = () => Promise.race([new Promise((res) => answers.push(res)), sleep(5000).then(() => { throw new Error('virtuelle Maus antwortet nicht'); })]);
    const tell = async (x) => { const a = reply(); mouse.stdin.write(`${x}\n`); await a; };
    const press = (b) => tell(`p ${b}`);
    const wheel = (n) => tell(`w ${n}`);
    let mpv = () => {};
    try {
    await reply();
    await until(() => /Fünf|Dongle/.test(dexec(`${sw}swaymsg -t get_inputs -r`)), 8000, 'Maus in sway');
    const pointAt = async (x, y) => { dexec(`${sw}swaymsg -q 'seat - cursor set ${Math.round(x)} ${Math.round(y)}'`); await tell('m 1 1'); await sleep(150); };
    const ui = (js) => evaluate(9333, js);
    const sock = dexec("pgrep -a -x mpv | grep -v -- '-musik' | grep -o 'input-ipc-server=[^ ]*' | head -1").trim().split('=')[1];
    mpv = (...cmd) => {
      const js = `const s=require('net').connect('${sock}');let b='';s.on('connect',()=>s.write(JSON.stringify({command:${JSON.stringify(cmd)},request_id:77})+String.fromCharCode(10)));`
        + `s.on('data',(d)=>{b+=d;for(const l of b.split(String.fromCharCode(10))){try{const m=JSON.parse(l);if(m.request_id===77){console.log(JSON.stringify(m.data??null));process.exit(0);}}catch{}}});setTimeout(()=>process.exit(1),4000);`;
      return JSON.parse(dexec(`ELECTRON_RUN_AS_NODE=1 /opt/couchdeck/electron/electron -e '${js.replace(/'/g, "'\\''")}'`).trim() || 'null');
    };
    const open = () => mpv('get_property', 'user-data/couchdeck/open');
    const running = async () => (await ui('!!S.player?.video?.active')) === true;
    const shot = (name) => {
      if (!SHOTS) return;
      mpv('screenshot-to-file', `/tmp/${name}.png`, 'window');
      fs.mkdirSync(SHOTS, { recursive: true });
      try { fs.writeFileSync(path.join(SHOTS, `${name}.png`), execFileSync('sudo', ['docker', 'exec', '-u', '568', NAME, 'cat', `/tmp/${name}.png`], { maxBuffer: 64e6 })); } catch (e) { console.log('  kein Bild', name, e.message.split('\n')[0]); }
    };

    // 1) Oberfläche: Kachel unter dem Zeiger, nicht die markierte
    // Testfilm wieder „ungesehen“ (frühere Schritte haben ihn gespielt), sonst fehlt er auf der Startseite
    await ui("cd.call('jf:items', { recursive: true, includeItemTypes: 'Movie', searchTerm: 'Couchdeck Testfilm' }).then((r) => cd.call('jf:setPlayed', { id: r.Items[0].Id, played: false })).then(() => { switchSection('kino', { reset: true }); })");
    await sleep(1500);
    const cards = await until(() => ui(`(() => { if (S.overlay) closeOverlay(); switchSection('kino'); while (S.stack.length > 1) pop();
      const l = [...S.stack[0].node.querySelectorAll('.card.focusable')].filter((c) => c.item && c.offsetParent);
      if (!l.length) return null; l[0].scrollIntoView({ block: 'center' }); setFocus(S.stack[0].node.querySelector('.focusable'), { scroll: false });
      const r = l[0].getBoundingClientRect(); return { n: l.length, id: l[0].item.Id, title: l[0].item.SeriesName || l[0].item.Name, x: r.left + r.width / 2, y: r.top + r.height / 3 }; })()`), 15000, 'Kachel im Kino');
    await sleep(700);
    const at = await ui(`(() => { const c = [...S.stack[0].node.querySelectorAll('.card.focusable')].find((x) => x.item?.Id === '${cards.id}'); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 3 }; })()`);
    await pointAt(at.x, at.y);
    await press('extra');
    assert.equal(await until(() => ui("document.querySelector('#overlay .infopop h2')?.textContent"), 5000, 'Daumen vorn: Infos'), cards.title);
    await press('extra');
    await until(() => ui(`!S.overlay && S.stack.length === 2 && S.stack.at(-1).itemId === '${cards.id}'`), 5000, 'Daumen vorn nochmal: Detailseite');
    await press('right');
    await until(() => ui('S.stack.length === 1'), 5000, 'Rechtsklick: zurück');
    await sleep(700);
    await pointAt(at.x, at.y);
    await press('side');
    assert.match(await until(() => ui("document.querySelector('#overlay .queue-dialog')?.innerText"), 5000, 'Daumen hinten: Menü zur Kachel'), /Abspielen[\s\S]*Detailseite[\s\S]*Infos/);
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'maus-kachelmenue.png'));
    await press('right');
    await until(() => ui('!S.overlay && S.stack.length === 1'), 5000, 'Rechtsklick schließt das Menü');
    await pointAt(12, 500);
    await press('side');
    await until(() => ui("!!document.querySelector('#overlay .panel')"), 5000, 'Daumen hinten auf freier Fläche: Hauptmenü');
    await press('side');
    await until(() => ui('!S.overlay'), 5000, 'Daumen hinten schließt das Hauptmenü');
    // Seite „Tastenbelegung“ mit Maus-Spalte
    const ctl = await ui("(async () => { push(controlsScreen()); await new Promise((r) => setTimeout(r, 300)); const t = S.stack.at(-1).node.innerText; return t; })()");
    assert.match(ctl, /Rechtsklick[\s\S]*Zurück[\s\S]*Daumen hinten[\s\S]*Menü[\s\S]*Daumen vorn/);
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'maus-tastenbelegung.png'));
    await ui('pop()');

    // 2) Player im Vollbild (die Testeinstellungen spielen sonst ohne Fenster: --vo=null; der Ton bleibt stumm)
    mpv('set_property', 'vo', 'wlshm');
    mpv('set_property', 'loop-file', 'inf'); // der Testfilm ist nur 60 s lang
    await ui("cd.call('sys:setting', { section: 'player', key: 'autoplayNext', value: false }).then(() => cd.call('jf:items', { recursive: true, includeItemTypes: 'Movie', searchTerm: 'Couchdeck Testfilm' })).then((r) => cd.call('player:play', { ids: [r.Items[0].Id], startTicks: 0 }))");
    await until(() => ui('S.player?.video?.active && !S.player.video.paused && S.player.video.pos > 0.5'), 20000, 'Film läuft');
    const out = JSON.parse(dexec(sw + 'swaymsg -t get_outputs -r')).find((o) => o.active).rect;
    const k = out.height / 1080;
    await pointAt(out.width * 0.3, out.height * 0.4);
    await press('right'); await sleep(600);
    assert.equal(await running(), true, 'ein Rechtsklick (zurück) beendet nicht');
    await sleep(3200);
    await press('side');
    await until(() => open() === 'menu', 4000, 'Daumen hinten: Player-Menü');
    await wheel(-2); await sleep(300); shot('maus-player-menue');
    await press('right');
    await until(() => open() === '', 4000, 'Rechtsklick schließt das Player-Menü');
    await press('side'); await until(() => open() === 'menu', 4000, 'Menü auf'); await press('side'); await until(() => open() === '', 4000, 'Daumen hinten schließt das Menü');
    await press('extra');
    await until(() => open() === 'info', 4000, 'Daumen vorn: Infos im Video');
    await sleep(400); shot('maus-infos-film');
    await press('right');
    await until(() => open() === '', 4000, 'Rechtsklick schließt die Infos');
    assert.equal(await running(), true, 'Film läuft noch');
    // Rad über der Zeitleiste spult (2 Rasten = 20 s)
    mpv('set_property', 'pause', true);
    const before = mpv('get_property', 'time-pos');
    await pointAt(out.width * 0.5, out.height - 172 * k); await sleep(400);
    await wheel(2); await sleep(1500);
    const after = mpv('get_property', 'time-pos');
    assert.ok(Math.abs(after - before - 20) < 3, `Rad über der Zeitleiste spult 20 s vor (${before} → ${after})`);
    mpv('set_property', 'pause', false);

    // 3) Infos nochmal: Detailseite, Film läuft klein weiter
    await pointAt(out.width * 0.3, out.height * 0.4);
    await press('extra'); await until(() => open() === 'info', 4000, 'Infos'); await press('extra');
    await until(() => ui('S.pip?.active && S.stack.length === 2 && !!S.stack.at(-1).itemId'), 10000, 'Detailseite neben dem kleinen Video');
    assert.equal(await running(), true, 'Film läuft klein weiter');
    if (SHOTS) { await sleep(600); await screenshot(9333, path.join(SHOTS, 'maus-detail-neben-video.png')); }
    const r = await ui('S.pip.rect');
    const small = () => pointAt(r.x + r.w / 2, r.y + r.h / 2);
    const focusUi = () => { const f = (n) => (n.focused ? n : (n.nodes || []).concat(n.floating_nodes || []).map(f).find(Boolean)); return f(JSON.parse(dexec(sw + 'swaymsg -t get_tree -r')))?.app_id !== 'couchdeck-player'; };
    await small(); await press('right');
    await until(() => ui('S.stack.length === 1'), 5000, 'Rechtsklick über dem kleinen Video: Oberfläche geht zurück');
    await until(focusUi, 3000, 'Tastatur bleibt bei der Oberfläche');
    await press('side'); await until(() => ui("!!document.querySelector('#overlay .panel')"), 5000, 'Daumen hinten über dem kleinen Video: Hauptmenü');
    await press('right'); await until(() => ui('!S.overlay'), 5000, 'Menü zu');
    await press('extra'); await until(() => ui("!!document.querySelector('#overlay .infopop')"), 5000, 'Daumen vorn über dem kleinen Video: Infos');
    await press('right'); await until(() => ui('!S.overlay'), 5000, 'Infos zu');
    assert.equal(await running(), true, 'Film läuft nach allen Klicks auf das kleine Video');
    await press('middle'); await until(() => ui('!S.pip?.active'), 8000, 'Rad drücken: zurück ins Vollbild');
    await pointAt(out.width * 0.3, out.height * 0.4); await sleep(500);
    await press('middle'); await until(() => ui('!!S.pip?.active'), 8000, 'Rad drücken: Bild-in-Bild');
    await small(); await press('middle'); await until(() => ui('!S.pip?.active'), 8000, 'und zurück');
    await pointAt(out.width * 0.3, out.height * 0.4); await sleep(3200);

    // 4) Daumentasten tauschen und zweimal „zurück“ beendet
    await ui("cd.call('sys:setting', { section: 'mouse', key: 'swap', value: true })");
    await press('side'); await until(() => open() === 'info', 4000, 'vertauscht: hinten = Infos');
    await press('extra'); await until(() => open() === 'menu', 4000, 'vertauscht: vorn = Menü');
    await press('right'); await until(() => open() === '', 4000, 'Rechtsklick schließt (Tauschen betrifft ihn nicht)');
    await ui("cd.call('sys:setting', { section: 'mouse', key: 'swap', value: false })");
    await sleep(3200);
    await press('right'); await sleep(700);
    assert.equal(await running(), true, 'erst Rückfrage');
    await press('right');
    await until(async () => !(await running()), 8000, 'zweimal Rechtsklick beendet');
    await ui("cd.call('sys:setting', { section: 'player', key: 'autoplayNext', value: true })");
    // Der kurze Film gilt nach dem Schritt oft als gesehen; dann fiele er später zu Recht von „Später ansehen“
    await sleep(2000);
    await ui(`cd.call('jf:setPlayed', { id: '${cards.id}', played: false })`);
    } finally { mouse.stdin.end(); mpv('set_property', 'vo', 'null'); mpv('set_property', 'loop-file', 'no'); }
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
    await longPlaylist();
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
      const homeOk = await wait(() => top()?.querySelectorAll('.nd-card').length >= 4 && !top().querySelector('.spinner'));
      const homeText = top().innerText;
      const album = (await cd.call('nd:find', { term: 'ND Album 1', kind: 'albums' })).albums[0];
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
      return { before, wrong, profiles: st.profiles.length, mixes: mixes.profiles?.max, homeOk, homeText: homeText.slice(0, 1500), cover, albumButtons,
        playing, npCover, rows, heart, starred, lyrics, moreRows, sleepOn, sleepOff, pos0 };
    })()`, 90000);
    assert.equal(r.before.configured, true, 'Navidrome-Adresse aus der Umgebung');
    assert.equal(r.before.enabled, false, 'ohne Profil bleibt Musik bei Jellyfin');
    assert.match(r.wrong, /Passwort falsch/);
    assert.equal(r.profiles, 1);
    assert.ok(r.mixes && !r.mixes.error && r.mixes.smart.total >= 6, 'Mixe: ' + JSON.stringify(r.mixes));
    assert.equal(r.homeOk, true, 'Startseite mit Karten');
    assert.match(r.homeText, /Es hört: Max/);
    for (const re of [/Suchen/, /Playlists/, /Alben/, /Künstler/, /Titel/, /Genres/, /Mehr/, /Lieblings-Playlists/, /Für dich/]) assert.match(r.homeText, re);
    for (const re of [/Lieblingsalben/, /Rückblick/, /Musik-Einstellungen/]) assert.doesNotMatch(r.homeText, re, 'Startseite bleibt schlank');
    assert.ok(r.cover.ok && r.cover.w > 0, 'Cover über cdcover://: ' + JSON.stringify(r.cover));
    assert.ok(r.albumButtons.some((t) => /Radio ab Album/.test(t)) && !r.albumButtons.some((t) => /Albumdetails/.test(t)), r.albumButtons.join('|'));
    assert.equal(r.playing, true, 'Navidrome-Titel läuft im Musik-Player');
    assert.match(r.npCover, /cdcover:/, 'Cover in „Läuft gerade“');
    assert.ok(r.rows >= 2, 'Warteschlange mit Titeln: ' + r.rows);
    assert.equal(r.heart, true); assert.equal(r.starred, true, 'Herz in Navidrome gesetzt');
    assert.match(r.lyrics, /Kein Liedtext/);
    for (const re of [/Zum Album/, /Zum Künstler/, /Radio ab diesem Titel/, /Zu einer Playlist/]) assert.ok(r.moreRows.some((t) => re.test(t)), 'Mehr (Navidrome): ' + r.moreRows.join('|'));
    assert.equal(r.sleepOn, true, 'Schlaf-Timer 15 min'); assert.equal(r.sleepOff, true, 'Schlaf-Timer wieder aus');
    await musicPagesStep();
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
  /** Abgleich langer Playlists gegen das echte Navidrome (es nummeriert nach jedem Löschen neu). */
  async function longPlaylist() {
    const { Navidrome } = require('../../apps/couchdeck/src/main/navidrome.js');
    const nd = new Navidrome({ url: ND_BASE, user: 'max', password: 'geheim123' });
    const ids = (await nd.songsBy({ end: 18 })).map((t) => t.id);
    const many = (n, from) => Array.from({ length: n }, (_, i) => ids[(i + from) % ids.length]);
    const id = await nd.savePlaylist({ name: 'Lang', comment: '' });
    for (const want of [many(443, 0), many(454, 5), many(3, 1)]) {
      await nd.setPlaylistTracks(id, want);
      assert.deepEqual((await nd.playlistTrackRows(id)).map((r) => `nd-${r.mediaFileId}`), want, `Playlist mit ${want.length} Titeln`);
    }
    await nd.removePlaylist(id);
  }
  /** Startseite, Lieblings-Playlists, Kategorien und Suche, wie sie jemand am Fernseher bedient. */
  async function musicPagesStep() {
    const js = `const wait = async (fn, ms = 15000) => { for (let i = 0; i < ms / 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 200)); return !!fn(); };
      const top = () => [...document.querySelectorAll('.screen:not([hidden])')].at(-1);
      const fire = (b) => b.dispatchEvent(new Event('cdselect'));
      const btn = (re, root = top()) => [...root.querySelectorAll('button.focusable')].find((b) => re.test(b.textContent));
      const row = (re) => [...top().querySelectorAll('.row')].find((r) => re.test(r.querySelector('h2')?.textContent || ''));
      const titles = (root) => [...root.querySelectorAll('.card .title')].map((t) => t.textContent);
      const ready = (fn) => wait(() => !top().querySelector('.spinner') && fn());`;
    const run = (body, ms = 40000) => evaluate(9333, `(async () => { ${js} ${body} })()`, ms);
    const pic = async (name) => { if (SHOTS) { await sleep(900); await screenshot(9333, path.join(SHOTS, `musik-${name}.png`)); } };
    const a = await run(`
      const ids = (await cd.call('nd:list', { kind: 'tracks', sort: 'az' })).items.map((t) => t.id);
      for (const [n, k] of [['Café am Abend', 6], ['Sport schnell', 9], ['Putzmusik', 12]]) await cd.call('nd:playlist-create', { name: n, ids: ids.slice(0, k) });
      switchSection('music', { reset: true });
      await ready(() => row(/Lieblings-Playlists/));
      fire(btn(/☰ Playlists/));
      await ready(() => top().querySelectorAll('.grid .card').length >= 4);
      return { cards: titles(top()), groups: [...top().querySelectorAll('.nd-group')].map((x) => x.textContent) };`);
    assert.deepEqual(a.groups, ['Deine Playlists', 'Automatische Mixe']);
    for (const n of ['Café am Abend', 'Sport schnell', 'Putzmusik', 'Test-Export']) assert.equal(a.cards.filter((x) => x === n).length, 1, `${n} genau einmal: ` + a.cards.join('|'));
    const b = await run(`
      const card = [...top().querySelectorAll('.card')].find((c) => /Café am Abend/.test(c.textContent));
      setFocus(card); fire(card);
      await ready(() => btn(/Lieblings-Playlist/) && top().querySelectorAll('.list-item').length >= 6);
      fire(btn(/Lieblings-Playlist/));
      const star = await wait(() => btn(/★ Lieblings-Playlist/), 5000);
      fire(btn(/^▶/)); await wait(() => S.player?.music?.active, 10000);
      pop(); await wait(() => /★ Café am Abend/.test(top().textContent), 5000);
      const inList = titles(top()).filter((t) => /★/.test(t));
      const other = [...top().querySelectorAll('.card')].find((c) => /Putzmusik/.test(c.textContent));
      setFocus(other); await musicCardMenu(other);
      const menu = [...document.querySelectorAll('#overlay button')].map((x) => x.textContent);
      fire([...document.querySelectorAll('#overlay button')].find((x) => /Lieblings-Playlists/.test(x.textContent)));
      await wait(() => titles(top()).filter((t) => /★/.test(t)).length === 2, 5000);
      const marked = titles(top()).filter((t) => /★/.test(t)).length;
      return { star, inList, menu, marked };`);
    assert.equal(b.star, true); assert.deepEqual(b.inList, ['★ Café am Abend']);
    assert.ok(b.menu.some((t) => /☆ Zu den Lieblings-Playlists/.test(t)) && b.menu.some((t) => /Warteschlange/.test(t)), b.menu.join('|'));
    assert.equal(b.marked, 2, 'Stern aus dem Kachelmenü');
    await pic('playlists');
    await run("pop(); await ready(() => /Café am Abend/.test(row(/Zuletzt gespielt/)?.textContent || '')); focusFirst(S.stack.at(-1)); return true;");
    await pic('start-oben');
    const c = await run(`
      await ready(() => /Café am Abend/.test(row(/Zuletzt gespielt/)?.textContent || ''));
      const tips = titles(row(/Für dich/)); fire(btn(/Andere Vorschläge/));
      await wait(() => titles(row(/Für dich/)).join() !== tips.join(), 8000);
      return { rows: [...top().querySelectorAll('.row h2')].map((x) => x.textContent), fav: titles(row(/Lieblings-Playlists/)), recent: titles(row(/Zuletzt gespielt/)), tips, tips2: titles(row(/Für dich/)),
        why: [...row(/Für dich/).querySelectorAll('.why')].length, focusOk: !!focused?.isConnected };`);
    assert.deepEqual(c.rows.filter((x) => x !== 'Tagesmixe'), ['Lieblings-Playlists', 'Zuletzt gespielt', 'Für dich']); // Tagesmixe erst ab genug Hörverlauf
    assert.deepEqual(c.fav, ['Café am Abend', 'Putzmusik', 'Weitere aussuchen']);
    assert.equal(c.recent[0], 'Café am Abend');
    assert.ok(c.tips.length >= 5 && c.why >= 4 && c.focusOk, JSON.stringify(c)); assert.notDeepEqual(c.tips2, c.tips);
    await pic('start');
    const d = {};
    for (const [key, re, min] of [['albums', /💿 Alben/, 14], ['artists', /👤 Künstler/, 14], ['tracks', /♪ Titel/, 18], ['genres', /♫ Genres/, 2]]) {
      d[key] = await run(`fire(btn(${re})); await ready(() => top().querySelectorAll('.grid .card, .nd-tracks .list-item').length >= ${min});
        const sort = btn(/^A–Z$/); if (sort && !sort.classList.contains('active')) { fire(sort); await ready(() => top().querySelectorAll('.grid .card, .nd-tracks .list-item').length >= ${min}); }
        return { n: top().querySelectorAll('.grid .card, .nd-tracks .list-item').length, text: top().innerText.slice(0, 400) };`);
      assert.ok(d[key].n >= min, `${key}: ${JSON.stringify(d[key])}`);
      await pic(key);
      await run('pop(); await ready(() => row(/Für dich/)); return true;');
    }
    const s = await run(`fire(btn(/Suchen/)); await wait(() => top().querySelector('.osk'));
      const type = (v) => top().querySelector('.osk').cdKeyboard.set(v);
      type('cafe'); await wait(() => /Café am Abend/.test(top().querySelector('.nd-results').textContent), 8000);
      const all = top().querySelector('.nd-results').innerText;
      type('cover'); await wait(() => top().querySelectorAll('.nd-results .card').length >= 8, 8000);
      return { all, heads: [...top().querySelectorAll('.list-head')].map((x) => x.textContent) };`);
    assert.match(s.all, /Playlists\s+(☰\s+)?Café am Abend/);
    assert.deepEqual(s.heads, ['Alben', 'Künstler', 'Titel'].filter((x) => s.heads.includes(x))); assert.ok(s.heads.includes('Alben'));
    await pic('suche-alles');
    const s2 = await run(`const tab = (re) => fire([...top().querySelectorAll('.tab')].find((t) => re.test(t.textContent)));
      tab(/^Alben$/); await wait(() => top().querySelectorAll('.list-head').length === 1 && top().querySelectorAll('.nd-results .card').length >= 12, 8000);
      const albums = top().querySelectorAll('.nd-results .card').length;
      tab(/^Playlists$/); top().querySelector('.osk').cdKeyboard.set('sport'); await wait(() => /Sport schnell/.test(top().querySelector('.nd-results').textContent), 8000);
      return { albums, text: top().querySelector('.nd-results').innerText, heads: [...top().querySelectorAll('.list-head')].map((x) => x.textContent) };`);
    assert.ok(s2.albums >= 12, 'Alben-Reiter: ' + s2.albums); assert.match(s2.text, /Sport schnell/); assert.deepEqual(s2.heads, ['Playlists']);
    await pic('suche-playlists');
    for (const t of [a, b, c, d, s, s2].map((x) => JSON.stringify(x))) assert.doesNotMatch(t, /\[object |undefined/, t.slice(0, 200));
    await run("pop(); await cd.call('music:play', { albumId: (await cd.call('nd:find', { term: 'ND Album 1', kind: 'albums' })).albums[0].id }); await wait(() => S.player?.music?.active && /^ND/.test(S.player.music.title || 'ND')); return true;");
  }
  await step('Weboberfläche: einschalten, koppeln, Fernbedienung bewegt den Fokus, Zeiger (Bewegung, Hover, Klick, Mausrad, Rechtsklick), Text ins Suchfeld, Läuft gerade live, Gerät entfernen, aus', async () => {
    const pause = (ms) => sleep(ms);
    const st = await evaluate(9333, "cd.call('web:enable', true)");
    assert.equal(st.running, true, 'Webdienst läuft');
    const base = `http://127.0.0.1:${st.port}`;
    const flag = path.join(data, '.config', 'couchdeck', 'web-on');
    assert.equal(sudo('sh', '-c', `test -f ${flag} && echo ja || echo nein`).trim(), 'ja', 'Merker für „ohne Bild“');
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || '', /script-src 'self'/);
    assert.match(await page.text(), /Mit Couchdeck koppeln/);
    // Einstellung „ohne Koppeln“: Nur Schicken → Fernbedienung gesperrt; Standard „Alles“
    await evaluate(9333, "cd.call('web:open', 'send').then(() => true)");
    assert.equal((await fetch(base + '/api/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"up"}' })).status, 403, 'ohne Koppeln keine Fernbedienung');
    await evaluate(9333, "cd.call('web:open', 'all').then(() => true)");
    assert.deepEqual((await (await fetch(base + '/api/me')).json()).rights, ['remote', 'player', 'send', 'manage', 'status', 'browse', 'music']);

    // TV-Dialog: Koppeln zeigt QR-Code und Code
    const dlg = await evaluate(9333, `(async () => {
      openWebDialog(); await new Promise((r) => setTimeout(r, 800));
      const pairBtn = [...document.querySelectorAll('#overlay .focusable')].find((n) => n.dataset.key === 'pair');
      pairBtn.dispatchEvent(new CustomEvent('cdselect')); await new Promise((r) => setTimeout(r, 1200));
      const o = document.querySelector('#overlay');
      return { text: o.innerText, qr: !!o.querySelector('img.jam-code')?.src?.startsWith('data:image/png'), code: o.querySelector('.web-code')?.textContent || '' };
    })()`);
    assert.match(dlg.text, /Weboberfläche/);
    assert.equal(dlg.qr, true, 'QR-Code am TV');
    const code = dlg.code.replace(/\s/g, '');
    assert.match(code, /^\d{6}$/);
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'web-koppeln-tv.png'));

    const post = async (p, body, cookie) => {
      const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
    };
    assert.equal((await post('/api/pair', { code: code === '000000' ? '000001' : '000000', name: 'falsch' })).status, 403);
    const paired = await post('/api/pair', { code, name: 'Test-iPad' });
    assert.equal(paired.status, 200, JSON.stringify(paired.body));
    const cookie = paired.cookie;
    const get = async (p) => { const r = await fetch(base + p, { headers: { Cookie: cookie } }); return { status: r.status, body: await r.json().catch(() => null) }; };
    assert.equal((await get('/api/me')).body.name, 'Test-iPad');
    const after = await evaluate(9333, `(async () => { await new Promise((r) => setTimeout(r, 600)); return { overlay: document.querySelector('#overlay').innerText, devices: (await cd.call('web:status')).devices.map((d) => d.name) }; })()`);
    assert.deepEqual(after.devices, ['Test-iPad']);
    assert.match(after.overlay, /Test-iPad/, 'Dialog zeigt das neue Gerät');
    await evaluate(9333, 'closeOverlay(), true');

    // Fernbedienung: Fokus bewegt sich auf der Startseite (vorher alles stoppen – ein gehaltenes Video
    // bekäme die Tasten wie beim Controller über seine Bedienleiste)
    await evaluate(9333, `(async () => { for (const target of ['video', 'music']) await cd.call('player:control', { cmd: 'stop', target }).catch(() => {}); return true; })()`);
    await until(() => evaluate(9333, '!S.player?.active && "ok"'), 8000, 'nichts läuft');
    // Ruhige Seite (Einstellungen) statt Startseite: die lädt nach dem Stoppen neu und setzt den Fokus zurück.
    // Bildschirmschoner beenden – er würde die erste Taste schlucken (wie beim Controller).
    await evaluate(9333, `(() => { window.__webInputs = []; if (!window.__webSpy) { window.__webSpy = true; cd.on('input', (a) => window.__webInputs.push(a)); }
      noteActivity(); closeOverlay(); replaceRoot(homeScreen()); push(settingsScreen()); return true; })()`);
    await pause(1500);
    const where = () => evaluate(9333, '(() => { const r = focused?.getBoundingClientRect(); return r ? Math.round(r.left) + ":" + Math.round(r.top) + " " + (focused.textContent || "").slice(0, 30) : null; })()');
    const f0 = await where();
    assert.equal((await post('/api/input', { action: 'down' }, cookie)).status, 200);
    await pause(600);
    const f1 = await where();
    const seen = await evaluate(9333, 'JSON.stringify(window.__webInputs)');
    assert.notEqual(f1, f0, `Fokus bewegt (${f0} → ${f1}; am TV angekommen: ${seen})`);

    // Zeiger (Touchpad wie Maus): relative Bewegung, Hover, Klick, Mausrad, Rechtsklick = Zurück – echte Mausereignisse
    assert.equal((await get('/api/state')).body.state.pointer, true, 'Zeiger möglich (kein Video)');
    assert.equal((await post('/api/pointer', { move: [0, 0] }, cookie)).status, 200);
    const cur = () => evaluate(9333, `(() => { const v = document.getElementById('vcursor'); const m = /translate\\((-?\\d+)px, (-?\\d+)px\\)/.exec(v.style.transform); return v.hidden || !m ? null : [+m[1], +m[2]]; })()`);
    const c0 = await until(cur, 3000, 'Zeiger am TV sichtbar');
    const target = await evaluate(9333, `(() => { const els = [...activeRoot().querySelectorAll('.focusable')].filter((e) => e !== focused && e.getBoundingClientRect().height > 20);
      const e = els[2] || els[0]; e.id ||= 'zeiger-ziel'; const r = e.getBoundingClientRect(); return { id: e.id, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    assert.equal((await post('/api/pointer', { move: [target.x - c0[0], target.y - c0[1]] }, cookie)).status, 200);
    await until(async () => { const c = await cur(); return c && c[0] === target.x && c[1] === target.y; }, 3000, 'Zeiger am Ziel');
    assert.equal(await until(() => evaluate(9333, `document.getElementById('${target.id}').matches(':hover') && 'ok'`), 3000, 'Hover über dem Ziel'), 'ok');
    await evaluate(9333, `(() => { window.__ptr = { click: null, wheel: null };
      window.addEventListener('click', (e) => { __ptr.click = e.target.closest('.focusable')?.id || '?'; e.stopImmediatePropagation(); e.preventDefault(); }, { capture: true, once: true });
      window.addEventListener('wheel', (e) => { __ptr.wheel = e.deltaY; e.stopImmediatePropagation(); e.preventDefault(); }, { capture: true, once: true, passive: false });
      return true; })()`);
    assert.equal((await post('/api/pointer', { click: 'left' }, cookie)).status, 200);
    assert.equal(await until(() => evaluate(9333, '__ptr.click'), 3000, 'Klick am TV'), target.id, 'Klick trifft das Element unter dem Zeiger');
    assert.equal((await post('/api/pointer', { wheel: [0, -40] }, cookie)).status, 200);
    const wy = await until(() => evaluate(9333, '__ptr.wheel'), 3000, 'Mausrad am TV');
    assert.ok(wy > 0, `Finger nach oben = Inhalt scrollt nach unten (deltaY ${wy})`);
    const depth = await evaluate(9333, 'S.stack.length');
    assert.equal((await post('/api/pointer', { click: 'right' }, cookie)).status, 200);
    await until(async () => (await evaluate(9333, 'S.stack.length')) < depth, 3000, 'Rechtsklick = Zurück');
    assert.equal((await post('/api/input', { action: 'sys:power' }, cookie)).status, 400, 'nur Controller-Tasten');

    // Tippen statt Bildschirmtastatur: Suche öffnen, Text vom „iPad“
    await evaluate(9333, 'push(searchScreen()), true');
    await until(async () => (await get('/api/state')).body.state.text.open, 5000, 'Textfeld gemeldet');
    assert.equal((await post('/api/text', { value: 'Ton', submit: false }, cookie)).status, 200);
    const typed = await until(() => evaluate(9333, "activeKeyboard()?.cdKeyboard.value() === 'Ton' && 'ok'"), 4000, 'Text am TV');
    assert.equal(typed, 'ok');
    await post('/api/input', { action: 'back' }, cookie);
    await until(async () => !(await get('/api/state')).body.state.text.open, 5000, 'Textfeld zu');
    assert.equal((await post('/api/text', { value: 'x' }, cookie)).status, 409, 'ohne Textfeld kein Text');

    // Läuft gerade: Musik starten, Zustand über die Live-Verbindung, Cover und Warteschlange
    await evaluate(9333, `(async () => { const a = await cd.call('jf:items', { recursive: true, includeItemTypes: 'MusicAlbum', limit: 1 }); await cd.call('music:play', { albumId: a.Items[0].Id }); return true; })()`);
    const now = await until(async () => { const s = (await get('/api/state')).body.state; return s.now?.music && s.now.duration > 0 && s.now; }, 20000, 'Musik im Zustand');
    assert.ok(now.title);
    if (now.cover) assert.equal((await fetch(`${base}/cover?ref=${encodeURIComponent(now.cover)}&s=200`, { headers: { Cookie: cookie } })).status, 200, 'Cover über Couchdeck');
    const q = await post('/api/cmd', { name: 'queue' }, cookie);
    assert.equal(q.status, 200);
    assert.ok(q.body.data.items.length >= 2, 'Warteschlange');
    assert.doesNotMatch(JSON.stringify(q.body), /api_key|Token=|password|ImageTags/i, 'keine Zugangsdaten/Rohdaten');
    const ev = await fetch(base + '/api/events', { headers: { Cookie: cookie } });
    const reader = ev.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /event: state/);
    reader.cancel().catch(() => {});
    assert.equal((await post('/api/cmd', { name: 'control', arg: { cmd: 'toggle' } }, cookie)).status, 200);
    await until(async () => (await get('/api/state')).body.state.now?.paused, 5000, 'Pause übers iPad');
    // Lautstärke: Anzeige im Menü folgt Web-App, Mausrad und Stummschalten; die Web-App erfährt Änderungen am TV
    await evaluate(9333, 'openMenu().then(() => true)');
    const shown = () => evaluate(9333, "document.querySelector('#overlay .setting.volume .val')?.textContent || ''");
    await until(async () => /%|stumm/.test(await shown()), 5000, 'Lautstärke im Menü');
    assert.equal((await post('/api/cmd', { name: 'volume', arg: 30 }, cookie)).status, 200);
    await until(async () => (await shown()) === '30 %', 4000, 'Menü zeigt 30 % nach der Web-App');
    await evaluate(9333, "document.querySelector('#overlay .setting.volume').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })) || true");
    await until(async () => (await shown()) === '35 %', 4000, 'Menü zeigt 35 % nach dem Mausrad');
    await until(async () => (await get('/api/state')).body.state.volume?.volume === 35, 4000, 'Web-App erfährt das Mausrad');
    assert.equal((await post('/api/cmd', { name: 'mute' }, cookie)).status, 200);
    await until(async () => (await shown()) === 'stumm', 4000, 'Menü zeigt stumm nach der Web-App');
    await evaluate(9333, "cd.call('sys:toggleMute').then(() => true)");
    await until(async () => (await get('/api/state')).body.state.volume?.mute === false, 4000, 'Web-App erfährt Stumm aus');
    await evaluate(9333, 'closeOverlay() || true');
    assert.equal((await post('/api/cmd', { name: 'sys:power', arg: 'reboot' }, cookie)).status, 400, 'nur freigegebene Befehle');
    const stat = await post('/api/cmd', { name: 'status' }, cookie);
    assert.equal(stat.status, 200);
    assert.ok(Array.isArray(stat.body.data.services));
    await post('/api/cmd', { name: 'control', arg: { cmd: 'stop' } }, cookie);

    // Gerät am TV entfernen → Zugriff weg; Weboberfläche aus → Merker weg
    const id = (await evaluate(9333, "cd.call('web:status')")).devices[0].id;
    await evaluate(9333, `cd.call('web:remove', '${id}').then(() => true)`);
    assert.equal((await get('/api/me')).body.paired, false, 'Cookie gilt nicht mehr');
    const off = await evaluate(9333, "cd.call('web:enable', false)");
    assert.equal(off.running, false);
    assert.equal(sudo('sh', '-c', `test -f ${flag} && echo ja || echo nein`).trim(), 'nein');
    await assert.rejects(fetch(base + '/'), 'Port zu');
    assert.doesNotMatch(appLog(), new RegExp(cookie.split('=')[1]), 'Geräteschlüssel nicht im Protokoll');
    assert.equal(sudo('stat', '-c', '%a', path.join(data, '.config', 'couchdeck', 'web-devices.json')).trim(), '600');
  });
  await evaluate(9333, "cd.call('web:open', 'all').then(() => cd.call('web:enable', false)).then(() => true)").catch(() => {}); // auch nach einem Fehler: aus
  await step('Schicken und Zeigen: PDF blättern/zoomen, Foto mit Vorschau, Link mit QR, Liste „Geschickt“, Rechte-Stufen, Dateirechte', async () => {
    const st = await evaluate(9333, "cd.call('web:enable', true)");
    assert.equal(st.open, 'all', 'Standard: ohne Koppeln alles');
    const base = `http://127.0.0.1:${st.port}`;
    await evaluate(9333, `(async () => { for (const target of ['video', 'music']) await cd.call('player:control', { cmd: 'stop', target }).catch(() => {});
      noteActivity(); closeOverlay(); replaceRoot(homeScreen()); return true; })()`);
    await until(() => evaluate(9333, '!S.player?.active && "ok"'), 8000, 'nichts läuft');
    const UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const send = async (buf, type, name, show = true) => {
      const r = await fetch(base + '/api/send', { method: 'POST', headers: { 'Content-Type': type, 'X-Name': encodeURIComponent(name), 'X-Show': show ? '1' : '0', 'User-Agent': UA }, body: buf });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const post = async (p, body) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(body) })).status;
    const state = async () => (await (await fetch(base + '/api/state')).json()).state;
    const me = await (await fetch(base + '/api/me')).json();
    assert.deepEqual([me.paired, me.rights], [false, ['remote', 'player', 'send', 'manage', 'status', 'browse', 'music']]);

    // PDF: gleich am TV, Seite als Bild aus Couchdeck (Poppler), blättern, zoomen, Seite gemerkt
    const pdf = await send(makePdf(3), 'application/pdf', 'Brief.pdf');
    assert.equal(pdf.status, 200, JSON.stringify(pdf.body));
    assert.deepEqual([pdf.body.shown, pdf.body.item.kind, pdf.body.item.pages, pdf.body.item.thumb], [true, 'pdf', 3, true]);
    await until(async () => { const s = (await state()).show; return s.open && s.kind === 'pdf' && s.page === 1 && 'ok'; }, 8000, 'PDF am TV');
    await until(() => evaluate(9333, "(() => { const i = document.querySelector('.show-img'); return i && i.complete && i.naturalWidth > 300 && i.dataset.src.includes('/1?w=') && 'ok'; })()"), 20000, 'Seite 1 gerendert');
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w3-pdf-tv.png'));
    assert.equal(await post('/api/input', { action: 'rb' }), 200);
    await until(async () => (await state()).show.page === 2 && 'ok', 5000, 'Seite 2');
    await until(() => evaluate(9333, "(() => { const i = document.querySelector('.show-img'); return i.complete && i.dataset.src.includes('/2?w=') && i.naturalWidth > 300 && 'ok'; })()"), 20000, 'Seite 2 gerendert');
    assert.equal(await post('/api/input', { action: 'rt' }), 200);
    await until(async () => (await state()).show.zoom > 1 && 'ok', 5000, 'Zoom');
    assert.equal(await post('/api/input', { action: 'back' }), 200);
    await until(async () => !(await state()).show.open && 'ok', 5000, 'Zeigen zu');
    await until(async () => (await (await fetch(base + '/api/sent')).json()).items[0].page === 2 && 'ok', 5000, 'Seite gemerkt');
    assert.equal((await fetch(`${base}/sent/${pdf.body.item.id}/thumb`)).headers.get('content-type'), 'image/png', 'PDF-Vorschau');

    // Foto (JPEG aus dem Renderer): Größe erkannt, Vorschau, am TV
    const b64 = await evaluate(9333, `(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 1600, 1000); gr.addColorStop(0, '#3b2f8f'); gr.addColorStop(1, '#e8a25a'); g.fillStyle = gr; g.fillRect(0, 0, 1600, 1000);
      g.fillStyle = '#fff'; g.font = 'bold 120px sans-serif'; g.fillText('Testfoto', 520, 540); return c.toDataURL('image/jpeg', 0.85).split(',')[1]; })()`);
    const foto = await send(Buffer.from(b64, 'base64'), 'image/jpeg', 'Urlaub.jpg');
    assert.equal(foto.status, 200, JSON.stringify(foto.body));
    assert.deepEqual([foto.body.item.kind, foto.body.item.width, foto.body.item.height, foto.body.shown], ['image', 1600, 1000, true]);
    await until(() => evaluate(9333, "document.querySelector('.show-img')?.naturalWidth === 1600 && 'ok'"), 8000, 'Foto am TV');
    const th = await fetch(`${base}/sent/${foto.body.item.id}/thumb`);
    assert.deepEqual([th.status, th.headers.get('content-type')], [200, 'image/jpeg']);
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w3-foto-tv.png'));

    // Link: groß mit QR-Code; HEIC abgelehnt
    const link = await send(Buffer.from('https://example.org/rezept'), 'text/plain;charset=utf-8', '');
    assert.equal(link.body.item.kind, 'link');
    await until(() => evaluate(9333, "document.querySelector('.show-link .show-qr')?.src?.startsWith('data:image/png') && 'ok'"), 8000, 'QR am TV');
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w3-link-tv.png'));
    const heic = await send(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(64)]), 'image/heic', 'IMG.HEIC');
    assert.deepEqual([heic.status, heic.body.code], [415, 'heic']);

    // Liste „Geschickt“ am TV, Löschen vom iPad aktualisiert sie
    assert.equal(await post('/api/input', { action: 'back' }), 200);
    await until(async () => !(await state()).show.open && 'ok', 5000, 'Link zu');
    const titles = await evaluate(9333, `(async () => { push(sentScreen()); await new Promise((r) => setTimeout(r, 1200)); return [...document.querySelectorAll('.sent-card .title')].map((n) => n.textContent); })()`);
    assert.deepEqual(titles, ['example.org', 'Urlaub.jpg', 'Brief.pdf']);
    if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w3-geschickt-tv.png'));
    assert.equal(await post('/api/cmd', { name: 'sent-remove', arg: link.body.item.id }), 200);
    await until(() => evaluate(9333, "document.querySelectorAll('.sent-card').length === 2 && 'ok'"), 5000, 'Liste aktualisiert');

    // Dateien: Ordner 700, Dateien 600, zufällige Namen
    const dir = path.join(data, '.config', 'couchdeck', 'geschickt');
    assert.equal(sudo('stat', '-c', '%a', dir).trim(), '700');
    const files = sudo('sh', '-c', `cd ${dir} && stat -c '%a %n' *`).trim().split('\n');
    assert.ok(files.length >= 5 && files.every((l) => /^600 ([0-9a-f]{16}(\.t)?\.(pdf|jpg|png)|index\.json)$/.test(l)), files.join(' | '));

    // Stufe „Nur Schicken“: Fernbedienung und Steuerung gesperrt, Schicken geht
    await evaluate(9333, "cd.call('web:open', 'send').then(() => true)");
    assert.equal(await post('/api/input', { action: 'down' }), 403);
    assert.equal(await post('/api/cmd', { name: 'control', arg: { cmd: 'toggle' } }), 403);
    assert.equal((await send(Buffer.from('Nur Schicken geht'), 'text/plain;charset=utf-8', '', false)).status, 200);
    await evaluate(9333, "cd.call('web:open', 'all').then(() => true)");
    await evaluate(9333, 'pop(), true');
    assert.equal((await evaluate(9333, "cd.call('web:enable', false)")).running, false);
  });
  await evaluate(9333, "cd.call('web:open', 'all').then(() => cd.call('web:enable', false)).then(() => true)").catch(() => {});
  await step('Anfragen → Entdecken: eingeklappte Auswahl (Art, Sortierung, Genre, Zeitraum), Vorhandenes ausgeblendet, Titel im Original, Nachladen beim Scrollen', async () => {
    // Nachgebautes Seerr (nur 127.0.0.1, nur in dieser Prüfung). Seerr liefert Titel englisch (wie auf Hexmax).
    const auth = JSON.parse(sudo('cat', path.join(data, '.config', 'couchdeck', 'config.json'))).auth || {};
    const calls = [];
    const item = (kind, sort, page, i) => {
      const base = { id: page * 100 + i, originalLanguage: 'en' };
      if (i === 0) Object.assign(base, { originalLanguage: 'fr', originalTitle: 'Le Film', originalName: 'Le Film' }); // nicht en/de → deutscher Titel
      if (i === 1) Object.assign(base, { originalTitle: `Original ${page}.${i}`, originalName: `Original ${page}.${i}` }); // englisches Original
      if (i === 2) base.mediaInfo = { status: 5 }; // schon in der Mediathek
      return kind === 'tv' ? { ...base, name: `${sort} Serie ${page}.${i}`, originalName: base.originalName || `${sort} Serie ${page}.${i}`, firstAirDate: '2015-01-01', voteAverage: 7.84 }
        : { ...base, title: `${sort} Film ${page}.${i}`, originalTitle: base.originalTitle || `${sort} Film ${page}.${i}`, releaseDate: '2012-01-01', voteAverage: 7.84 };
    };
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const j = (d) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
      const p = u.pathname.replace('/api/v1', ''); const q = Object.fromEntries(u.searchParams); const page = Number(q.page || 1);
      calls.push({ p, q });
      if (p === '/user') return j({ results: [{ id: 7, username: auth.userName || 'test', jellyfinUserId: auth.userId }] });
      if (p === '/user/7/quota') return j({});
      if (p.startsWith('/genres/')) return j([{ id: 35, name: 'Komödie' }, { id: 18, name: 'Drama' }, { id: 10767, name: 'Talk' }]);
      const det = /^\/(movie|tv)\/(\d+)$/.exec(p);
      if (det) return j({ id: Number(det[2]), title: `Deutsch ${det[2]}`, name: `Deutsch ${det[2]}` });
      const kind = p.includes('/tv') ? 'tv' : 'movie';
      const sort = p.includes('upcoming') ? 'Demnächst' : p.includes('trending') ? 'Trend' : q.sortBy === 'vote_average.desc' ? 'Top' : 'Beliebt';
      const results = Array.from({ length: 20 }, (_, i) => (p.includes('trending') ? { mediaType: i % 2 ? 'tv' : 'movie', ...item(i % 2 ? 'tv' : 'movie', sort, page, i) } : item(kind, sort, page, i)));
      return j({ page, totalPages: 4, results });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const keyFile = path.join(data, '.config', 'couchdeck', 'seerr.json');
    fs.writeFileSync(path.join(T, 'seerr.json'), JSON.stringify({ url: `http://127.0.0.1:${srv.address().port}`, apiKey: 'test-schluessel' }));
    sudo('install', '-o', '568', '-g', '568', '-m', '600', path.join(T, 'seerr.json'), keyFile);
    try {
      const pic = async (name) => { if (SHOTS) { await sleep(700); await screenshot(9333, path.join(SHOTS, `anfragen-${name}.png`)); } };
      const js = `const wait = async (fn, ms = 10000) => { for (let i = 0; i < ms / 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 200)); return !!fn(); };
        const top = () => S.stack.at(-1).node;
        const fire = (b) => b.dispatchEvent(new Event('cdselect'));
        const pill = (g) => top().querySelector('.disc-bar [data-group="' + g + '"]');
        const opt = (g, re) => [...top().querySelectorAll('.disc-bar .disc-opt[data-group="' + g + '"]')].find((b) => re.test(b.textContent));
        const bar = () => [...top().querySelectorAll('.disc-bar .tab')].map((t) => t.textContent.replace(' ▾', '')).join('|');
        const cards = () => [...top().querySelectorAll('.grid .card')].map((c) => c.querySelector('.title').textContent + ' / ' + c.querySelector('.sub').textContent);`;
      const run = (body) => evaluate(9333, `(async () => { ${js} ${body} })()`, 60000);
      const r = await run(`localStorage.removeItem('cd-entdecken');
        if (S.overlay) closeOverlay(); switchSection('kino', { reset: true });
        await wait(() => document.querySelector('.navrow .chip'));
        const kinoChip = [...document.querySelectorAll('.navrow .chip')].find((c) => /Anfragen/.test(c.textContent)).textContent;
        push(seerrScreen());
        await wait(() => cards().length >= 15);
        const tabs = [...top().querySelectorAll('.tabs:not(.disc-bar) .tab')].map((t) => t.textContent);
        const start = { bar: bar(), cards: cards() };
        fire(pill('type')); await wait(() => opt('type', /^Filme$/));
        const typeOpen = bar();
        fire(opt('type', /^Filme$/)); await wait(() => /^Filme\\|/.test(bar()) && cards().length && cards().every((t) => / Film$|Film ·/.test(t)));
        fire(pill('sort')); await wait(() => opt('sort', /Beliebt/)); fire(opt('sort', /Beliebt/));
        await wait(() => cards()[2]?.startsWith('Beliebt'));
        const beliebt = bar();
        fire(pill('genre')); await wait(() => opt('genre', /Komödie/));
        const genres = [...top().querySelectorAll('.disc-opt[data-group="genre"]')].map((b) => b.textContent);
        fire(opt('genre', /Komödie/)); await wait(() => /Komödie/.test(bar()));
        fire(pill('decade')); await wait(() => opt('decade', /2010er/));
        S.stack.at(-1).onAction('back'); await wait(() => !top().querySelector('.disc-opt'));
        const closed = bar();
        fire(pill('decade')); await wait(() => opt('decade', /2010er/)); fire(opt('decade', /2010er/));
        await wait(() => /2010er/.test(bar()) && cards().length >= 15);
        const filtered = { bar: bar(), cards: cards().slice(0, 3) };
        const saved = JSON.parse(localStorage.getItem('cd-entdecken'));
        const sc = top().querySelector('.scroll'); sc.scrollTop = sc.scrollHeight;
        await wait(() => cards().length >= 35);
        const more = cards().length; sc.scrollTop = 0;
        return { kinoChip, tabs, start, typeOpen, beliebt, genres, closed, filtered, saved, more };`);
      assert.match(r.kinoChip, /➕/, 'Anfragen-Chip mit sichtbarem Symbol (vorher U+FF0B, fehlt in der Schrift)');
      assert.deepEqual(r.tabs, ['Entdecken', 'Suche', 'Meine Anfragen']);
      assert.equal(r.start.bar, 'Filme & Serien|Trends', 'eingeklappt: nur zwei Knöpfe');
      assert.equal(r.typeOpen, 'Filme & Serien|Filme|Serien|Trends', 'nur die Gruppe klappt auf');
      assert.ok(!r.start.cards.some((c) => /\.2 /.test(c)), 'schon Vorhandenes (Status 5) ausgeblendet: ' + r.start.cards.slice(0, 4).join(' | '));
      assert.match(r.start.cards[0], /^Deutsch 100 /, 'französisches Original → deutscher Titel');
      assert.match(r.start.cards[1], /^Original 1\.1 /, 'englisches Original → Originaltitel');
      assert.match(r.start.cards[0], /★ 7,8/);
      assert.equal(r.beliebt, 'Filme|Beliebt|Alle Genres|Alle Jahre');
      assert.deepEqual(r.genres, ['Alle Genres', 'Komödie', 'Drama'], 'ohne Talk');
      assert.equal(r.closed, 'Filme|Beliebt|Komödie|Alle Jahre', 'B klappt zu, ohne zu ändern');
      assert.equal(r.filtered.bar, 'Filme|Beliebt|Komödie|2010er');
      assert.deepEqual([r.saved.type, r.saved.sort, r.saved.genre, r.saved.decade], ['movie', 'popular', 35, '2010'], 'Wahl gemerkt');
      assert.ok(r.more >= 35, 'lädt beim Scrollen nach: ' + r.more);
      const disc = calls.filter((c) => c.p.startsWith('/discover/movies'));
      assert.ok(disc.length && disc.every((c) => !c.q.language), 'ohne language=de (wäre Filter auf deutsche Originalsprache)');
      assert.ok(disc.some((c) => c.q.genre === '35' && c.q.primaryReleaseDateGte === '2010-01-01' && c.q.sortBy === 'popularity.desc'), JSON.stringify(disc.at(-1)));
      assert.ok(calls.some((c) => /^\/movie\/\d+$/.test(c.p) && c.q.language === 'de'), 'deutsche Titel nachgeholt');
      await pic('entdecken');
      await run("fire(pill('sort')); await wait(() => opt('sort', /Demnächst/)); return true;");
      await pic('aufgeklappt');
      await run("S.stack.at(-1).onAction('back'); pop(); localStorage.removeItem('cd-entdecken'); return true;");
      if (SHOTS) { await sleep(600); await screenshot(9333, path.join(SHOTS, 'kino-chips.png')); }
    } finally {
      sudo('rm', '-f', keyFile, path.join(data, '.config', 'couchdeck', 'seerr-titel.json'));
      srv.close();
    }
  });
  await step('Stöbern: Suche (Mediathek, Musik), Details, Merkliste am TV, Am TV öffnen, Musik spielen, Album wünschen (Lidarr), Merken per Kurzbefehl, Wecker, Film-Spuren, Jam-Gastgeber, Rechte', async () => {
    // Nachgebautes Lidarr (nur 127.0.0.1, nur in dieser Prüfung): Suche, Anlegen, Stand
    const MB = '9e1b2b7c-1111-4222-8333-444455556666';
    const lid = { calls: [], added: false };
    const lalbum = { foreignAlbumId: MB, title: 'Testalbum', releaseDate: '2020-01-01T00:00:00Z', albumType: 'Album', images: [], artist: { foreignArtistId: '1a2b3c4d-1111-4222-8333-444455556666', artistName: 'Testkünstler' } };
    const srv = http.createServer((req, res) => {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => {
        const u = new URL(req.url, 'http://x');
        const j = (d, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
        lid.calls.push({ m: req.method, p: u.pathname, key: req.headers['x-api-key'], body: b ? JSON.parse(b) : null });
        if (req.headers['x-api-key'] !== 'test-schluessel') return j({ message: 'nein' }, 401);
        const p = u.pathname.replace('/api/v1', '');
        if (p === '/album/lookup') return j([lalbum]);
        if (p === '/album' && req.method === 'GET') return j(lid.added ? [{ ...lalbum, id: 7, monitored: true, statistics: { totalTrackCount: 10, trackFileCount: 0 } }] : []);
        if (p === '/album' && req.method === 'POST') { lid.added = true; return j({ ...lalbum, id: 7 }, 201); }
        if (p === '/artist') return j([]);
        if (p === '/qualityprofile') return j([{ id: 1, name: 'Lossless' }]);
        if (p === '/metadataprofile') return j([{ id: 1, name: 'None' }, { id: 2, name: 'Standard' }]);
        if (p === '/rootfolder') return j([{ id: 1, path: '/music' }]);
        if (p === '/queue') return j({ records: [] });
        return j({ message: 'unbekannt' }, 404);
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const cfgDir = path.join(data, '.config', 'couchdeck');
    const lidFile = path.join(cfgDir, 'lidarr.json');
    fs.writeFileSync(path.join(T, 'lidarr.json'), JSON.stringify({ url: `http://127.0.0.1:${srv.address().port}`, apiKey: 'test-schluessel' }));
    sudo('install', '-o', '568', '-g', '568', '-m', '600', path.join(T, 'lidarr.json'), lidFile);
    try {
      const st = await evaluate(9333, "cd.call('web:enable', true)");
      const base = `http://127.0.0.1:${st.port}`;
      await evaluate(9333, `(async () => { for (const target of ['video', 'music']) await cd.call('player:control', { cmd: 'stop', target }).catch(() => {});
        noteActivity(); closeOverlay(); if (S.section !== 'kino') switchSection('kino'); replaceRoot(homeScreen()); return true; })()`);
      await until(() => evaluate(9333, '!S.player?.active && "ok"'), 8000, 'nichts läuft');
      // Kino: keine Reiter für Musik/Playlists; Suche standardmäßig nur Filme & Serien, Musik als eigener Reiter
      await until(() => evaluate(9333, "document.querySelector('.navrow .chip') && 'ok'"), 15000, 'Kino-Startseite');
      const chips = await evaluate(9333, "[...document.querySelectorAll('.navrow .chip')].map((c) => c.textContent)");
      assert.ok(chips.some((c) => /Suche/.test(c)) && !chips.some((c) => /Musik|Playlists/.test(c)), 'Kino-Reiter: ' + chips.join(' | '));
      const ks = await evaluate(9333, `(async () => {
        const v = await cd.call('jf:search', { term: 'Tiefer Bass', scope: 'video' });
        const m = await cd.call('jf:search', { term: 'Tiefer Bass', scope: 'music' });
        const f = await cd.call('jf:search', { term: 'Couchdeck Testfilm' });
        push(searchScreen());
        const tabs = [...document.querySelectorAll('.search-scope .tab')].map((b) => [b.dataset.scope, b.classList.contains('active')]);
        pop();
        return { v: v.Items.map((x) => x.Type), m: m.Items.map((x) => x.Type), f: f.Items.map((x) => x.Type), tabs };
      })()`);
      assert.ok(!ks.v.includes('MusicAlbum') && ks.m.includes('MusicAlbum') && ks.f.includes('Movie'), 'Kino-Suche: ' + JSON.stringify(ks));
      assert.deepEqual(ks.tabs, [['video', true], ['music', false]]);
      const UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
      const call = async (name, arg) => {
        const r = await fetch(base + '/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(arg === undefined ? { name } : { name, arg }) });
        const j = await r.json();
        return { status: r.status, ok: j.ok, data: j.data, error: j.error };
      };
      const cmd = async (name, arg) => { const r = await call(name, arg); assert.ok(r.ok, `${name}: ${r.error}`); return r.data; };
      const state = async () => (await (await fetch(base + '/api/state')).json()).state;
      const me = await (await fetch(base + '/api/me')).json();
      assert.ok(me.rights.includes('browse') && me.rights.includes('music'), me.rights.join());

      const home = await cmd('browse-home');
      assert.deepEqual([home.lidarr, home.seerr], [true, false], 'Lidarr verbunden, Seerr nicht');
      const s = await cmd('browse-search', { q: 'Couchdeck Testfilm', scope: 'all' });
      const film = (s.video || []).find((x) => x.kind === 'movie');
      assert.ok(film, 'Testfilm gefunden: ' + JSON.stringify(s).slice(0, 300));
      if (film.image) assert.match((await fetch(`${base}/cover?ref=${encodeURIComponent(film.image)}&s=300`)).headers.get('content-type') || '', /^image\//);
      // Musik läuft hier über Jellyfin (das Navidrome-Profil entfernt sein Schritt wieder)
      const m = await cmd('browse-search', { q: 'Tiefer Bass', scope: 'music' });
      assert.ok(m.music?.albums?.length, 'Musik gefunden: ' + JSON.stringify(m).slice(0, 300));
      const d = await cmd('browse-detail', { type: 'jf', id: film.id, kind: 'movie' });
      assert.equal(d.title, film.title);

      // Merkliste: Zeile „Später ansehen“ am TV, Knopf „Gemerkt“ in den Details (Am TV öffnen)
      assert.equal((await cmd('browse-act', { type: 'jf', id: film.id, kind: 'movie', action: 'later' })).later, true);
      await until(() => evaluate(9333, "[...document.querySelectorAll('.row h2')].some((h) => h.textContent.includes('Später ansehen')) && 'ok'"), 8000, 'Zeile „Später ansehen“');
      if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w2-merkliste-tv.png'));
      assert.match((await cmd('browse-act', { type: 'jf', id: film.id, kind: 'movie', action: 'open' })).note, /geöffnet/);
      await until(() => evaluate(9333, "document.querySelector('[data-key=later]')?.textContent.includes('Gemerkt') && 'ok'"), 8000, 'Details mit „Gemerkt“');
      if (SHOTS) await screenshot(9333, path.join(SHOTS, 'w2-details-tv.png'));
      assert.equal(sudo('stat', '-c', '%a', path.join(cfgDir, 'merkliste.json')).trim(), '600');
      assert.equal((await cmd('browse-act', { type: 'jf', id: film.id, kind: 'movie', action: 'later' })).later, false);
      await evaluate(9333, 'pop(), true');

      // Musik vom iPad: Album spielt, dann aus
      const alb = m.music.albums[0];
      await cmd('browse-act', { type: 'music', kind: 'album', id: alb.id, action: 'play' });
      await until(async () => (await state()).now?.music && 'ok', 15000, 'Album läuft');
      await cmd('control', { cmd: 'stop', target: 'music' });

      // Album wünschen: Suche über Lidarr, Anlegen mit Profil/Ordner, Stand unter „Meine Musikwünsche“
      const l = await cmd('browse-search', { q: 'Testalbum', scope: 'lidarr' });
      assert.deepEqual(l.lidarr.map((x) => [x.id, x.title, x.state]), [[MB, 'Testalbum', null]]);
      const w = await cmd('browse-act', { type: 'lidarr', id: MB, action: 'want' });
      assert.equal(w.state, 'searching');
      const added = lid.calls.find((c) => c.m === 'POST' && c.p === '/api/v1/album');
      assert.deepEqual([added.body.artist.qualityProfileId, added.body.artist.metadataProfileId, added.body.artist.rootFolderPath, added.body.addOptions.searchForNewAlbum], [1, 2, '/music', true]);
      assert.ok(lid.calls.every((c) => c.key === 'test-schluessel'));
      const home2 = await cmd('browse-home');
      assert.deepEqual(home2.wishes.map((x) => [x.id, x.state]), [[MB, 'missing']]);

      // Kurzbefehl „Später am TV“ mit einem Jellyfin-Link
      const later = await fetch(base + '/api/send?merken=1', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': 'Shortcuts' }, body: `http://127.0.0.1:8096/web/#/details?id=${film.id}` });
      assert.equal(later.status, 200, await later.clone().text());
      assert.deepEqual((await cmd('browse-home')).later.map((x) => x.id), [film.id]);
      await cmd('browse-act', { type: 'jf', id: film.id, kind: 'movie', action: 'later' });

      // TMDB-Link ohne Seerr-Verbindung: als Link mit QR-Code
      const tm = await fetch(base + '/api/send', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': UA }, body: 'https://www.themoviedb.org/movie/603-matrix' });
      assert.equal((await tm.json()).item.link.type, 'tmdb');
      await until(async () => (await state()).show.kind === 'link' && 'ok', 8000, 'TMDB-Link am TV');
      await fetch(base + '/api/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'back' }) });

      // W2b: Musik-Startseite (Jellyfin), Wecker, Film-Zweitbildschirm, Jam-Gastgeber
      const mh = await cmd('music-home');
      assert.equal(mh.source, 'jf');
      assert.ok(Array.isArray(mh.playlists) && Array.isArray(mh.mixes) && mh.radio === false, JSON.stringify(mh).slice(0, 300));
      const wv = await cmd('alarm-save', { time: '03:17', days: [], source: { kind: 'all', name: 'Zufall' }, volume: 30, ramp: 5 });
      assert.equal(wv.items.length, 1);
      assert.equal(wv.items[0].label, 'einmal 03:17');
      assert.equal(sudo('stat', '-c', '%a', path.join(cfgDir, 'wecker.json')).trim(), '600');
      assert.equal((await state()).alarm?.label, 'einmal 03:17');
      assert.equal((await cmd('alarm-on', { id: wv.items[0].id, on: false })).next, null);
      assert.equal((await cmd('alarm-remove', wv.items[0].id)).items.length, 0);
      assert.match((await call('alarm-save', { time: '25:00', days: [], source: { kind: 'all' }, volume: 30, ramp: 0 })).error || '', /Ungültig|Uhrzeit/);

      await evaluate(9333, `cd.call('player:play', { ids: [${JSON.stringify(film.id)}], startTicks: 0 }).then(() => true)`);
      await until(async () => { const n = (await state()).now; return n && !n.music && n.pos > 0 && 'ok'; }, 20000, 'Film läuft');
      const fi = await cmd('film');
      assert.ok(fi && fi.audio.length >= 1 && fi.subs[0].label === 'Aus', 'Spuren: ' + JSON.stringify(fi).slice(0, 300));
      assert.ok(Array.isArray(fi.chapters));
      const fs1 = await cmd('film-act', { sleep: true });
      assert.ok(fs1.sleep, 'Schlaf-Timer an');
      for (let i = 0; i < 10 && (await state()).now?.sleep; i++) await cmd('film-act', { sleep: true });
      assert.equal((await state()).now?.sleep ?? null, null, 'Schlaf-Timer wieder aus');
      assert.equal((await call('film-act', { audio: 1, sub: 2 })).status, 400, 'nur eine Aktion je Aufruf');
      if (fi.trick) assert.match((await fetch(`${base}/trick?w=${fi.trick.width}&i=0`)).headers.get('content-type') || '', /^image\//);
      await cmd('control', { cmd: 'stop', target: 'video' });
      await until(async () => !(await state()).now && 'ok', 10000, 'Film aus');

      const j1 = await cmd('jam-start', { fromPlayer: false });
      assert.equal(j1.active, true);
      assert.match(j1.url || '', /^https?:\/\//);
      assert.ok(!j1.qr || /^data:image\//.test(j1.qr));
      assert.equal((await state()).jam?.active, true);
      assert.equal((await cmd('jam-stop')).active, false);
      await until(async () => !(await state()).jam?.active && 'ok', 8000, 'Jam aus');

      // Stufe „Musik + Schicken“: nur Musik suchen/spielen, Filme und Merken gesperrt
      await evaluate(9333, "cd.call('web:open', 'music-send').then(() => true)");
      assert.match((await call('browse-search', { q: 'Couchdeck Testfilm', scope: 'video' })).error, /Nur Musik/);
      assert.ok((await cmd('browse-search', { q: 'Tiefer Bass', scope: 'all' })).music.albums.length);
      assert.equal((await call('browse-act', { type: 'jf', id: film.id, kind: 'movie', action: 'later' })).status, 409);
      await evaluate(9333, "cd.call('web:open', 'all').then(() => true)");
      assert.equal((await evaluate(9333, "cd.call('web:enable', false)")).running, false);
    } finally {
      srv.close();
      sudo('rm', '-f', lidFile);
    }
  });
  await evaluate(9333, "cd.call('web:open', 'all').then(() => cd.call('web:enable', false)).then(() => true)").catch(() => {});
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

  if (results.includes(false)) logTail();
  try { docker('rm', '-f', NAME); } catch { /* weg */ }
  try { docker('rm', '-f', ND); } catch { /* weg */ }
  sudo('rm', '-rf', T);
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} Schritte ok`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error('Abbruch:', e.message);
  logTail();
  try { docker('rm', '-f', NAME); } catch { /* weg */ }
  try { docker('rm', '-f', ND); } catch { /* weg */ }
  try { sudo('rm', '-rf', T); } catch { /* weg */ }
  process.exit(2);
});
