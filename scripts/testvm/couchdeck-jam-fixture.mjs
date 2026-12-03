// Musik-Jam: Testmusik in der Test-VM anlegen bzw. wieder entfernen (nur sp-test).
//   node scripts/testvm/couchdeck-jam-fixture.mjs setup <laufordner>     (als StackPilot-Benutzer, z. B. ubuntu)
//   node scripts/testvm/couchdeck-jam-fixture.mjs cleanup <laufordner>
// setup: erzeugt sechs kurze Sinuston-Titel (8 s, zwei Künstler/Alben, mit Cover) im Jellyfin-
// Container, legt dafür eine Musikbibliothek „Jam-Test“ an und schreibt eine Couchdeck-
// Konfiguration (Jellyfin-Adresse + Sitzung, Tonausgabe aus) in den Laufordner (Rechte 600).
// Dazu ein 60-s-Testfilm (Testbild + Ton) in einer eigenen Filmbibliothek „Film-Test“ – für die
// Prüfung „Musik ↔ Video“ (zwei Player, einer pausiert).
// Es wird nichts heruntergeladen und nichts ausgegeben, was einen Zugang verrät.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StateStore } from '../../apps/server/state.js';
import { Vault } from '../../apps/server/vault.js';
import { DeploymentEngine } from '../../apps/server/installer.js';
import { MediaHub } from '../../apps/server/media-hub.js';

assert.equal(os.hostname(), 'sp-test', 'Nur in der Test-VM');
const [mode, runDir] = process.argv.slice(2);
assert.ok(['setup', 'cleanup'].includes(mode) && runDir, 'Aufruf: setup|cleanup <laufordner>');

const CONTAINER = 'stackpilot-jellyfin-1';
const MUSIC = '/data/media/music/Jam-Test';
const LIB = 'Jam-Test';
const FILMS = '/data/media/couchdeck-filmtest';
const FILM_LIB = 'Film-Test';
const FILM = 'Couchdeck Testfilm';
const TRACKS = [
  ['Sinus-Quartett', 'Hohe Töne', 1, 'Erster Ton', 440],
  ['Sinus-Quartett', 'Hohe Töne', 2, 'Zweiter Ton', 494],
  ['Sinus-Quartett', 'Hohe Töne', 3, 'Dritter Ton', 523],
  ['Die Rauschenden', 'Tiefer Bass', 1, 'Brummen', 110],
  ['Die Rauschenden', 'Tiefer Bass', 2, 'Grollen', 123],
  ['Die Rauschenden', 'Tiefer Bass', 3, 'Summen im Keller', 131],
];

const store = new StateStore('/var/lib/stackpilot');
const engine = new DeploymentEngine(store, new Vault(store));
const hub = new MediaHub(engine, { check: async () => ({ state: 'connected' }) });
const { s, plan } = await hub.context(['Jellyfin']);
const login = await s.additional.jellyfinLogin('couchdeck-jam-test');
const auth = { Authorization: `MediaBrowser Client="StackPilot", Device="couchdeck-jam-test", DeviceId="stackpilot-couchdeck-jam-test", Version="0.1.0", Token="${login.AccessToken}"` };
const jf = (p, opts = {}) => s.request('Jellyfin', p, { ...opts, headers: { ...auth, ...(opts.headers || {}) } });
// Docker nur über sudo (der StackPilot-Benutzer hat keinen direkten Zugriff auf den Docker-Socket)
const dexec = (...cmd) => execFileSync('sudo', ['-n', 'docker', 'exec', CONTAINER, ...cmd], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const marker = path.join(runDir, 'library-created');
const filmMarker = path.join(runDir, 'film-library-created');
// Medien sind im Container nur lesbar eingebunden: Titel im Cache erzeugen, auf der VM kopieren
const mounts = JSON.parse(execFileSync('sudo', ['-n', 'docker', 'inspect', CONTAINER, '--format', '{{json .Mounts}}']).toString());
const hostOf = (dest) => mounts.find((m) => m.Destination === dest)?.Source;
const HOST_MEDIA = hostOf('/data/media'); const HOST_CACHE = hostOf('/cache');
assert.ok(HOST_MEDIA && HOST_CACHE, 'Jellyfin-Einbindungen nicht gefunden');
const HOST_MUSIC = path.join(HOST_MEDIA, MUSIC.slice('/data/media/'.length));
const HOST_FILMS = path.join(HOST_MEDIA, FILMS.slice('/data/media/'.length));
const GEN = '/cache/jam-test-gen';

async function waitForTracks() {
  const titles = new Set(TRACKS.map((t) => t[3]));
  for (let i = 0; i < 60; i++) {
    const r = await jf(`/Items?recursive=true&includeItemTypes=Audio&limit=500&userId=${login.User.Id}`);
    const n = (r.Items || []).filter((x) => titles.has(x.Name)).length;
    if (n >= titles.size) return n;
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('Jellyfin hat die Testtitel nicht eingelesen');
}

async function waitForFilm() {
  for (let i = 0; i < 60; i++) {
    const r = await jf(`/Items?recursive=true&includeItemTypes=Movie&searchTerm=${encodeURIComponent(FILM)}&userId=${login.User.Id}`);
    if ((r.Items || []).length) return true;
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('Jellyfin hat den Testfilm nicht eingelesen');
}

if (mode === 'setup') {
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  // Titel im Container erzeugen (jellyfin-ffmpeg ist dort vorhanden)
  for (const [artist, album, no, title, hz] of TRACKS) {
    const dir = `${GEN}/${artist}/${album}`;
    dexec('mkdir', '-p', dir);
    dexec('/usr/lib/jellyfin-ffmpeg/ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=8`,
      '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album_artist=${artist}`, '-metadata', `album=${album}`,
      '-metadata', `track=${no}`, '-metadata', `genre=${artist.startsWith('Sinus') ? 'Ambient' : 'Rock'}`,
      '-c:a', 'libmp3lame', '-b:a', '96k', `${dir}/0${no}.mp3`);
    dexec('/usr/lib/jellyfin-ffmpeg/ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
      `color=c=${artist.startsWith('Sinus') ? '0x25C585' : '0xC8E86A'}:s=300x300`, '-frames:v', '1', `${dir}/cover.jpg`);
  }
  fs.mkdirSync(HOST_MUSIC, { recursive: true });
  execFileSync('sudo', ['-n', 'cp', '-r', '--no-preserve=ownership', path.join(HOST_CACHE, 'jam-test-gen') + '/.', HOST_MUSIC]);
  execFileSync('sudo', ['-n', 'chown', '-R', `${process.getuid()}:${process.getgid()}`, HOST_MUSIC]);
  // Testfilm: 60 s Testbild mit leisem Ton, klein (320×180)
  const filmDir = `${GEN}/films/${FILM} (2026)`;
  dexec('mkdir', '-p', filmDir);
  dexec('/usr/lib/jellyfin-ffmpeg/ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=60',
    '-f', 'lavfi', '-i', 'sine=frequency=300:duration=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest',
    '-metadata', `title=${FILM}`, `${filmDir}/${FILM} (2026).mkv`);
  fs.mkdirSync(HOST_FILMS, { recursive: true });
  execFileSync('sudo', ['-n', 'cp', '-r', '--no-preserve=ownership', path.join(HOST_CACHE, 'jam-test-gen', 'films') + '/.', HOST_FILMS]);
  execFileSync('sudo', ['-n', 'chown', '-R', `${process.getuid()}:${process.getgid()}`, HOST_FILMS]);
  execFileSync('sudo', ['-n', 'rm', '-rf', path.join(HOST_MUSIC, 'films')]);
  dexec('rm', '-rf', GEN);
  const folders = await jf('/Library/VirtualFolders');
  const covered = folders.some((f) => f.CollectionType === 'music' && (f.Locations || []).some((l) => MUSIC.startsWith(l.replace(/\/$/, '') + '/') || l === MUSIC));
  if (!covered) {
    await jf(`/Library/VirtualFolders?name=${encodeURIComponent(LIB)}&collectionType=music&refreshLibrary=true&paths=${encodeURIComponent(MUSIC)}`, {
      method: 'POST', body: { LibraryOptions: { EnableRealtimeMonitor: false } },
    });
    fs.writeFileSync(marker, 'ja\n');
  } else {
    await jf('/Library/Refresh', { method: 'POST' });
  }
  const films = await jf('/Library/VirtualFolders');
  if (!films.some((f) => (f.Locations || []).includes(FILMS))) {
    await jf(`/Library/VirtualFolders?name=${encodeURIComponent(FILM_LIB)}&collectionType=movies&refreshLibrary=true&paths=${encodeURIComponent(FILMS)}`, {
      method: 'POST', body: { LibraryOptions: { EnableRealtimeMonitor: false } },
    });
    fs.writeFileSync(filmMarker, 'ja\n');
  } else await jf('/Library/Refresh', { method: 'POST' });
  const n = await waitForTracks();
  await waitForFilm();
  // Couchdeck-Konfiguration für den Testlauf (Ton und Bild aus – nie echte Ausgabe)
  const cfg = {
    jellyfinUrl: `http://127.0.0.1:${plan.ports.Jellyfin}`,
    deviceName: 'Couchdeck Jam-Test', deviceId: 'couchdeck-jamtest01',
    auth: { userId: login.User.Id, userName: login.User.Name, token: login.AccessToken },
    player: { hwdec: 'no', extraArgs: ['--ao=null', '--vo=null', '--no-config'] },
    audio: { startVolume: null }, jam: { port: 8765, volumeLimit: 70, libraries: [] },
    configVersion: 2,
  };
  fs.writeFileSync(path.join(runDir, 'config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  console.log(`Testmusik bereit: ${n} Titel gefunden, Bibliothek ${covered ? 'vorhanden (neu eingelesen)' : 'angelegt'}; Testfilm bereit`);
} else {
  if (fs.existsSync(marker)) {
    await jf(`/Library/VirtualFolders?name=${encodeURIComponent(LIB)}&refreshLibrary=true`, { method: 'DELETE' }).catch((e) => console.log('Bibliothek: ' + e.message));
  }
  if (fs.existsSync(filmMarker)) {
    await jf(`/Library/VirtualFolders?name=${encodeURIComponent(FILM_LIB)}&refreshLibrary=true`, { method: 'DELETE' }).catch((e) => console.log('Filmbibliothek: ' + e.message));
  }
  fs.rmSync(HOST_FILMS, { recursive: true, force: true });
  fs.rmSync(HOST_MUSIC, { recursive: true, force: true });
  if (!fs.existsSync(marker)) await jf('/Library/Refresh', { method: 'POST' }).catch(() => {}); // Testtitel aus der vorhandenen Bibliothek austragen
  // Sitzungen des Testlaufs abmelden (die aus setup und die eben geöffnete), Laufordner löschen
  let old = null;
  try { old = JSON.parse(fs.readFileSync(path.join(runDir, 'config.json'), 'utf8')).auth?.token || null; } catch { /* schon weg */ }
  if (old) await s.request('Jellyfin', '/Sessions/Logout', { method: 'POST', headers: { Authorization: `MediaBrowser Token="${old}"` } }).catch(() => {});
  await jf('/Sessions/Logout', { method: 'POST' }).catch(() => {});
  fs.rmSync(runDir, { recursive: true, force: true });
  console.log('Testmusik, Testfilm, Bibliotheken und Laufordner entfernt');
}
