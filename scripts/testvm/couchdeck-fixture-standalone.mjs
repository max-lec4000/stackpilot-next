// Couchdeck-Containerprüfung ohne StackPilot: eigenes Test-Jellyfin mit Testmusik und Testfilm
// (für die Ubuntu-Test-VM „test-ubuntu“ auf Hexmax; Gegenstück zu couchdeck-jam-fixture.mjs in sp-test).
//   node scripts/testvm/couchdeck-fixture-standalone.mjs setup <laufordner>
//   node scripts/testvm/couchdeck-fixture-standalone.mjs cleanup <laufordner>
// setup: startet den Container „cd-test-jellyfin“ (nur 127.0.0.1:18096, läuft als aufrufender Benutzer,
// alle Daten im Laufordner), erzeugt mit dem ffmpeg aus dem Jellyfin-Abbild sechs Sinuston-Titel
// (8 s, zwei Künstler/Alben, mit Cover) und einen 60-s-Testfilm, richtet Jellyfin ohne Oberfläche ein
// (Testkonto mit Zufallspasswort), legt die Bibliotheken „Jam-Test“ und „Film-Test“ an und schreibt die
// Couchdeck-Konfiguration (Adresse + Sitzung, Ton und Bild aus) als <laufordner>/config.json (Rechte 600).
// cleanup: Container weg, Laufordner weg. Docker über `sudo -n docker`.
// Es wird nichts ausgegeben, was einen Zugang verrät. Umgebung: CD_JELLYFIN_IMAGE (Vorgabe unten).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

assert.ok(['test-ubuntu'].includes(os.hostname()), 'Nur in der Test-VM test-ubuntu');
const [mode, runArg] = process.argv.slice(2);
assert.ok(['setup', 'cleanup'].includes(mode) && runArg, 'Aufruf: setup|cleanup <laufordner>');
const runDir = path.resolve(runArg);

const CONTAINER = 'cd-test-jellyfin';
const IMAGE = process.env.CD_JELLYFIN_IMAGE || 'jellyfin/jellyfin:12.4';
const PORT = 18096;
const BASE = `http://127.0.0.1:${PORT}`;
const FFMPEG = '/usr/lib/jellyfin-ffmpeg/ffmpeg';
const LIB = 'Jam-Test'; const MUSIC = '/media/music';
const FILM_LIB = 'Film-Test'; const FILMS = '/media/filme';
const FILM = 'Couchdeck Testfilm';
const TRACKS = [
  ['Sinus-Quartett', 'Hohe Töne', 1, 'Erster Ton', 440],
  ['Sinus-Quartett', 'Hohe Töne', 2, 'Zweiter Ton', 494],
  ['Sinus-Quartett', 'Hohe Töne', 3, 'Dritter Ton', 523],
  ['Die Rauschenden', 'Tiefer Bass', 1, 'Brummen', 110],
  ['Die Rauschenden', 'Tiefer Bass', 2, 'Grollen', 123],
  ['Die Rauschenden', 'Tiefer Bass', 3, 'Summen im Keller', 131],
];
const USER = 'couchdeck-test';
const CLIENT = 'MediaBrowser Client="Couchdeck-Test", Device="couchdeck-fixture", DeviceId="couchdeck-fixture-test", Version="0.1.0"';

const docker = (...a) => execFileSync('sudo', ['-n', 'docker', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = `${process.getuid()}:${process.getgid()}`;
const media = path.join(runDir, 'media');

async function jf(p, { method = 'GET', body, token } = {}) {
  const headers = { Authorization: token ? `${CLIENT}, Token="${token}"` : CLIENT };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p.split('?')[0]}: HTTP ${r.status}`);
  return text ? JSON.parse(text) : null;
}
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(1000); }
  throw new Error(`${what} nicht erreicht${last ? ` (${last.message})` : ''}`);
}

/** Testmedien mit dem ffmpeg aus dem Jellyfin-Abbild erzeugen (als aufrufender Benutzer, ohne Netz). */
function makeMedia() {
  const lines = [];
  for (const [artist, album, no, title, hz] of TRACKS) {
    const dir = `/out/music/${artist}/${album}`;
    const genre = artist.startsWith('Sinus') ? 'Ambient' : 'Rock';
    lines.push(`mkdir -p '${dir}'`,
      `${FFMPEG} -nostdin -loglevel error -y -f lavfi -i 'sine=frequency=${hz}:duration=8' -metadata 'title=${title}' -metadata 'artist=${artist}' ` +
      `-metadata 'album_artist=${artist}' -metadata 'album=${album}' -metadata 'track=${no}' -metadata 'genre=${genre}' -c:a libmp3lame -b:a 96k '${dir}/0${no}.mp3'`,
      `[ -f '${dir}/cover.jpg' ] || ${FFMPEG} -nostdin -loglevel error -y -f lavfi -i 'color=c=${artist.startsWith('Sinus') ? '0x25C585' : '0xC8E86A'}:s=300x300' -frames:v 1 '${dir}/cover.jpg'`);
  }
  const fdir = `/out/filme/${FILM} (2026)`;
  lines.push(`mkdir -p '${fdir}'`,
    `${FFMPEG} -nostdin -loglevel error -y -f lavfi -i testsrc=size=320x180:rate=10:duration=60 -f lavfi -i sine=frequency=300:duration=60 ` +
    `-c:v libx264 -preset ultrafast -c:a aac -shortest -metadata 'title=${FILM}' '${fdir}/${FILM} (2026).mkv'`);
  docker('run', '--rm', '--network', 'none', '--user', uid, '--entrypoint', '/bin/sh', '-v', `${media}:/out`, IMAGE, '-c', lines.join(' && '));
}

if (mode === 'setup') {
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(runDir, 0o700);
  for (const d of ['jellyfin/config', 'jellyfin/cache', 'media']) fs.mkdirSync(path.join(runDir, d), { recursive: true });
  makeMedia();
  try { docker('rm', '-f', CONTAINER); } catch { /* keiner da */ }
  // Kein Internet nötig: DNS sofort ablehnen statt auf das (für die VM unerreichbare) Heimnetz-DNS zu warten.
  docker('run', '-d', '--name', CONTAINER, '--user', uid, '--dns', '127.0.0.1', '-p', `127.0.0.1:${PORT}:8096`,
    '-v', `${path.join(runDir, 'jellyfin/config')}:/config`, '-v', `${path.join(runDir, 'jellyfin/cache')}:/cache`,
    '-v', `${media}:/media:ro`, '-e', 'JELLYFIN_PublishedServerUrl=' + BASE, IMAGE);
  const info = await until(async () => { const i = await jf('/System/Info/Public'); return i?.Version && i; }, 180000, 'Jellyfin');
  // Einrichtung ohne Oberfläche (nur beim ersten Start)
  const password = crypto.randomBytes(18).toString('base64url');
  if (!info.StartupWizardCompleted) {
    await jf('/Startup/Configuration', { method: 'POST', body: { UICulture: 'de-DE', MetadataCountryCode: 'DE', PreferredMetadataLanguage: 'de' } });
    await until(() => jf('/Startup/User'), 30000, 'Erstbenutzer');
    await jf('/Startup/User', { method: 'POST', body: { Name: USER, Password: password } });
    await jf('/Startup/RemoteAccess', { method: 'POST', body: { EnableRemoteAccess: true, EnableAutomaticPortMapping: false } });
    await jf('/Startup/Complete', { method: 'POST' });
  } else throw new Error('Jellyfin schon eingerichtet – zuerst cleanup');
  const login = await until(() => jf('/Users/AuthenticateByName', { method: 'POST', body: { Username: USER, Pw: password } }), 60000, 'Anmeldung');
  const token = login.AccessToken;
  for (const [name, type, p] of [[LIB, 'music', MUSIC], [FILM_LIB, 'movies', FILMS]]) {
    await jf(`/Library/VirtualFolders?name=${encodeURIComponent(name)}&collectionType=${type}&refreshLibrary=true&paths=${encodeURIComponent(p)}`, {
      method: 'POST', token, body: { LibraryOptions: { EnableRealtimeMonitor: false, PathInfos: [{ Path: p }] } },
    });
  }
  // Jellyfin startet nach dem ersten Hochfahren selbst einen Scan; fallen die neuen Bibliotheken da hinein,
  // wird ihr eigener Scan still übergangen → Gesamtscan anstoßen und wiederholen, solange etwas fehlt.
  let lastRefresh = 0;
  const refresh = async () => {
    if (Date.now() - lastRefresh < 20000) return;
    lastRefresh = Date.now();
    await jf('/Library/Refresh', { method: 'POST', token }).catch(() => {});
  };
  await sleep(3000);
  await refresh();
  const titles = new Set(TRACKS.map((t) => t[3]));
  const n = await until(async () => {
    const r = await jf(`/Items?recursive=true&includeItemTypes=Audio&limit=500&userId=${login.User.Id}`, { token });
    const k = (r.Items || []).filter((x) => titles.has(x.Name)).length;
    if (k < titles.size) await refresh();
    return k >= titles.size && k;
  }, 180000, 'Testtitel in Jellyfin');
  await until(async () => {
    const k = (await jf(`/Items?recursive=true&includeItemTypes=Movie&searchTerm=${encodeURIComponent(FILM)}&userId=${login.User.Id}`, { token })).Items?.length;
    if (!k) await refresh();
    return k;
  }, 180000, 'Testfilm in Jellyfin');
  // Couchdeck-Konfiguration für den Testlauf (Ton und Bild aus – nie echte Ausgabe)
  const cfg = {
    jellyfinUrl: BASE,
    deviceName: 'Couchdeck Jam-Test', deviceId: 'couchdeck-jamtest01',
    auth: { userId: login.User.Id, userName: login.User.Name, token },
    player: { hwdec: 'no', extraArgs: ['--ao=null', '--vo=null', '--no-config'] },
    audio: { startVolume: null }, jam: { port: 8765, volumeLimit: 70, libraries: [] },
    configVersion: 2,
  };
  fs.writeFileSync(path.join(runDir, 'config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  console.log(`Test-Jellyfin ${info.Version} bereit (${CONTAINER}, ${BASE}): ${n} Testtitel, Testfilm, Konfiguration im Laufordner`);
} else {
  try { docker('rm', '-f', CONTAINER); } catch { /* schon weg */ }
  // Alles im Laufordner gehört dem aufrufenden Benutzer (Jellyfin lief mit --user)
  fs.rmSync(runDir, { recursive: true, force: true });
  console.log('Test-Jellyfin, Testmedien und Laufordner entfernt');
}
