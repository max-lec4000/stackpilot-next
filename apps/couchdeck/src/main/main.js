'use strict';
// Couchdeck – Hauptprozess
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const config = require('./config');
const { Jellyfin, TICKS } = require('./jellyfin');
const { Player } = require('./player');
const { Gamepads } = require('./gamepad');
const system = require('./system');
const { Seerr } = require('./seerr');
const { YouTube } = require('./youtube');
const { Discovery } = require('./discovery');
const { CastReceiver } = require('./cast');
const { Pip } = require('./pip');
const mouse = require('./mouse');
const { channelOf, ytDetails, ytPanel, filmPanel } = require('./video-info');
const { guestAddresses } = require('./jam-server');
const { youtubeShare } = require('./youtube-share');
const { YouTubeLogin } = require('./youtube-login');
const sound = require('./sound');
const { Remote } = require('./remote');
const { JamHost, qrDataUri } = require('./jam-host');
const { WebServer, OPEN_MODES, THEMES } = require('./web-server');
const { Devices } = require('./web-devices');
const { WebHost } = require('./web-host');
const { Pointer } = require('./pointer');
const { Inbox } = require('./web-inbox');
const { Browse } = require('./web-browse');
const { Alarms } = require('./alarms');
const { Watchlist } = require('./watchlist');
const { Lidarr } = require('./lidarr');
const webPdf = require('./web-pdf');
const { JellyfinMusic } = require('./music-source');
const { MusicMixes } = require('./music-mixes');
const { Playback } = require('./playback');
const { MusicProfiles } = require('./music-profiles');
const { NavidromeMusic } = require('./music-nd');
const { MusicStart } = require('./music-start');
const { isNd } = require('./navidrome');
const musicMixer = require('./music-mixer');
const rueckblick = require('./rueckblick');
const { lrclib } = require('./lyrics');
const { SeriesPrefs } = require('./series-prefs');
const { UpdateCheck } = require('./update-check');

// Navidrome-Cover in der Oberfläche: cdcover://nd/<Cover-ID>?s=300 (Zugangsdaten bleiben im Hauptprozess)
// Geschicktes (Weboberfläche): cdsent://f/<id> Bild, cdsent://t/<id> Vorschau, cdsent://p/<id>/<seite>?w=<breite> PDF-Seite
require('electron').protocol.registerSchemesAsPrivileged([
  { scheme: 'cdcover', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'cdsent', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const windowed = process.argv.includes('--windowed');
// Ohne Bild (Fernseher aus): nur Musik-Jam, Fernsteuerung und Jellyfin – kein Fenster, kein Controller.
// Startet die Startschleife (bash_profile) über /opt/couchdeck/couchdeck-headless.
const headless = process.argv.includes('--headless-jam');
// Weboberfläche (Mobilgeräte): wird weiter unten angelegt; send() meldet ihr Änderungen
let webHost = null;
const WEB_CHANNELS = new Set(['player-state', 'player-queue', 'volume', 'refresh', 'jam', 'sleep']);
// Wayland-Backend wird im Startskript per --ozone-platform=wayland gesetzt
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

config.get();
{ const m = mouse.migrate(config.get().mouse); if (m) config.update({ mouse: m }); } // Rechtsklick = Zurück (seit 0.29)
const jf = new Jellyfin();
const yt = new YouTube();
// Entdecken-Feed: menschliche Quellen + Themensuche, nie YouTubes eigene Empfehlungen (docs/entdecken.md)
const discovery = new Discovery({
  file: path.join(config.DIR, 'discovery.json'), yt,
  settings: () => config.get().discovery,
  watched: () => new Set(Object.keys(yt.settings.watched || {})),
  log: (...a) => log(...a),
});
// Zwei Player, nur einer hörbar: `player` für Bild (Filme, Serien, YouTube, Cast), `musicPlayer` für Musik.
// Startet einer, pausiert der andere und bleibt geladen (playback.js).
const player = new Player(jf, yt);
// Ton/Untertitel und Intro/Countdown je Serie (serien.json, nur für Couchdeck lesbar)
player.seriesPrefs = new SeriesPrefs({ file: path.join(config.DIR, 'serien.json'), log: (...a) => log(...a) });
const musicPlayer = new Player(jf, null, { role: 'music' });
const playback = new Playback({ video: player, music: musicPlayer, jf, settings: () => config.get().music, log: (...a) => log(...a) });
const bothPlayers = [player, musicPlayer];
const pads = new Gamepads();
const seerr = new Seerr(jf);
const lidarr = new Lidarr({ log: (...a) => log(...a) });
// Merkliste „Später am TV“ (Filme/Serien; YouTube hat „Später ansehen“ in youtube.js)
const watchlist = new Watchlist({ file: path.join(config.DIR, 'merkliste.json'), onChange: () => send('later', null) });
let win = null;
// Musik über Navidrome: „Wer hört?“ – je Profil ein Navidrome-Nutzer (Herzen, Zähler, Mixe gehören ihm).
// Ohne Navidrome-Profil läuft Musik wie bisher über Jellyfin.
const profiles = new MusicProfiles({ config, log: (...a) => log(...a) });
const ndMusic = new NavidromeMusic(profiles, { log: (...a) => log(...a) });
const musicStart = new MusicStart({ file: path.join(config.DIR, 'musik-start.json'), profiles, music: ndMusic, log: (...a) => log(...a) });
musicPlayer.navidrome = () => profiles.client();
musicPlayer.trackMeta = (id) => ndMusic.tracks([id]).then((r) => r[0]);
// Radio: mit Profil ab Startpunkt über Navidrome, sonst zufällig aus Jellyfin (null = nicht zuständig)
musicPlayer.radioSource = async ({ seed, exclude, count }) => (profiles.enabled ? (await ndMusic.radio(seed, { count, exclude })).map((t) => t.id) : null);
// Jam-Quelle: Suche/Neues aus der aktiven Quelle, einzelne IDs immer bei ihrer Herkunft (nd-… = Navidrome)
const jfJamMusic = new JellyfinMusic(jf, { libraries: () => config.get().jam?.libraries || [] });
const JF_COVER = /^[0-9a-f]{32}$/i;
const jamSource = {
  get name() { return profiles.enabled ? ndMusic.name : jfJamMusic.name; },
  search: (term) => (profiles.enabled ? ndMusic : jfJamMusic).search(term),
  recentAlbums: () => (profiles.enabled ? ndMusic : jfJamMusic).recentAlbums(),
  album: (id) => (isNd(id) ? ndMusic : jfJamMusic).album(id),
  artist: (id) => (isNd(id) ? ndMusic : jfJamMusic).artist(id),
  cover: (id, size) => (JF_COVER.test(String(id)) ? jfJamMusic : ndMusic).cover(id, size),
  async allowedTracks(ids, opts) {
    const ndIds = ids.filter(isNd); const jfIds = ids.filter((x) => !isNd(x));
    const [a, b] = await Promise.all([ndIds.length ? ndMusic.allowedTracks(ndIds, opts) : [], jfIds.length ? jfJamMusic.allowedTracks(jfIds, opts) : []]);
    const found = new Map([...ndIds.map((id, i) => [id, a[i]]), ...jfIds.map((id, i) => [id, b[i]])]);
    return ids.map((id) => found.get(id) || null);
  },
};
// Musik-Jam: Gäste hängen über eine Webseite Songs an (läuft nur, solange ein Jam aktiv ist)
const jam = new JamHost({ jf, player: musicPlayer, system, config, log: (...a) => log(...a), stateFile: require('path').join(config.DIR, 'jam-state.json'),
  source: jamSource, otherActive: () => player.active && !player.state.paused }); // läuft ein Video hörbar, wartet der Jam
const music = new JellyfinMusic(jf);
const mixes = new MusicMixes(jf);
const validIds = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 2000 && ids.every((x) => typeof x === 'string' && /^(nd-[A-Za-z0-9]{1,60}|[0-9a-f-]{8,64})$/i.test(x));
// Bild-in-Bild (nur unter sway): mpv klein in der rechten Spalte, Oberfläche rückt nach links
const pip = new Pip({ log: (...a) => log(...a) });
function publishPip() { send('pip', pip.state()); }
async function togglePip(on = !pip.active) {
  if (on && (!player.active || audioOnly())) return pip.state();
  try { if (on) await pip.enter(); else await pip.exit(); } catch (e) { if (player.active) player.osd(e.message, 4000); else toast(e.message); }
  player.osc('pip', pip.active ? 'yes' : 'no');
  publishPip();
  return pip.state();
}
// YouTube vom Mobilgerät streamen (wie an einen Smart-TV); Musik-Jam hat Vorrang
const cast = new CastReceiver({
  player, system, settings: () => config.get().cast, dataFile: path.join(config.DIR, 'cast.json'),
  blocked: () => (jam.active ? 'Musik-Jam läuft – erst den Jam beenden, dann streamen' : null),
  notify: (msg) => { toast(msg); if (player.active) player.osd(msg, 3000); },
  lanAddresses: () => [guestAddresses().lan].filter(Boolean),
  log: (...a) => log(...a),
});
if (headless) { player.mpv.headless = true; musicPlayer.mpv.headless = true; }

/** Merker „Couchdeck ausschalten“ (gleiche Regel wie in bash_profile). */
function offFlagPath() {
  const fs = require('fs');
  try { fs.accessSync(config.CONTROL_DIR, fs.constants.W_OK); return path.join(config.CONTROL_DIR, 'off'); } catch {
    return path.join(require('os').homedir(), '.local', 'state', 'couchdeck', 'off');
  }
}

/** StackPilot hat „Jam starten“ angefordert, während Couchdeck nicht lief (Merker control/jam-start). */
function takeJamStartFlag() {
  const fs = require('fs');
  const file = path.join(config.CONTROL_DIR, 'jam-start');
  try {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    fs.unlinkSync(file);
    return age < 10 * 60000;
  } catch { return false; }
}
const ytLogin = new YouTubeLogin(() => win);
// Video, das zuletzt an der Bot-Bestätigung scheiterte: nach der Anmeldung weiter abspielen
let ytBlocked = null;

function log(...a) { console.log('[couchdeck]', ...a); }
function send(channel, payload) {
  if (webHost && WEB_CHANNELS.has(channel)) webHost.touch(channel, payload);
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
function toast(text, kind = 'info') { send('toast', { text, kind }); }

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().size;
  win = new BrowserWindow({
    width: windowed ? 1600 : width,
    height: windowed ? 900 : height,
    fullscreen: !windowed,
    frame: windowed,
    backgroundColor: '#0b0d12',
    autoHideMenuBar: true,
    title: 'Couchdeck',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.on('render-process-gone', (_e, d) => { log('Renderer weg:', d.reason); win.reload(); });
  win.webContents.on('unresponsive', () => log('Oberfläche meldet: reagiert nicht'));
  // Keine Navigation weg von der App
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('resize', () => ytLogin.layout());
}

// ---------- Eingaben ----------

// A im Film: gedrückt halten + spulen = schnell spulen. Deshalb löst ein kurzer A-Druck
// (Pause / Überspringen) erst beim Loslassen aus – und nur, wenn währenddessen nicht gespult wurde.
const aHold = { down: false, seeked: false };

/**
 * Sicherheitsnetz: mpv spielt, aber Couchdeck hat keine zugehörige Wiedergabe mehr (sollte nicht
 * vorkommen). Dann gehen Eingaben an mpv statt an die Oberfläche: B beendet, A pausiert, spulen.
 */
let orphanLogged = 0;
function orphanInput(action) {
  if (Date.now() - orphanLogged > 60000) { orphanLogged = Date.now(); log(`Eingabe "${action}": mpv spielt ohne zugeordnete Wiedergabe – Eingaben gehen an mpv.`); }
  const p = config.get().player;
  const mpv = player.mpv;
  switch (action) {
    case 'back': case 'home': case 'stop': mpv.command('stop').catch(() => {}); send('refresh'); break;
    case 'select': case 'playpause': mpv.command('cycle', 'pause').catch(() => {}); break;
    case 'stick-left': case 'lt': case 'rewind': mpv.command('seek', -p.seekBack, 'relative').catch(() => {}); break;
    case 'stick-right': case 'rt': case 'fastforward': mpv.command('seek', p.seekForward, 'relative').catch(() => {}); break;
    case 'left': case 'voldown': volumeStep(-5); break;
    case 'right': case 'volup': volumeStep(5); break;
    default: break;
  }
}

pads.on('action', (action) => {
  if (!player.active && !player.loading && player.state.idle === false) { orphanInput(action); return; }
  if (player.loading || (musicPlayer.loading && !player.active)) { send('input', action.replace(/^stick-/, '')); return; } // Ladeanzeige: B bricht ab
  if (player.active && !audioOnly() && !pip.active) {
    if (action === 'select') { aHold.down = true; aHold.seeked = false; return; }
    player.osc('input', action); // Bedienleiste entscheidet (Menü offen?) und schickt sonst "pad" zurück
  } else send('input', action.replace(/^stick-/, '')); // in der Oberfläche navigiert der Stick wie das Kreuz
});
pads.on('action-up', (action) => {
  if (action !== 'select' || !aHold.down) return;
  aHold.down = false;
  if (!aHold.seeked && player.active && !audioOnly() && !pip.active) player.osc('input', 'select');
});
pads.on('connected', (name) => toast(`Controller verbunden: ${name}`));
pads.on('disconnected', (name) => toast(`Controller getrennt: ${name}`));
pads.on('log', log);
pads.on('raw', (r) => { if (!player.active) send('raw-input', r); });

/** Systemlautstärke (aktiver Ausgang, z. B. WiiM) ändern und anzeigen. */
async function volumeStep(delta) {
  try { publishVolume(await system.changeVolume(delta)); } catch (e) { toast('Lautstärke: ' + e.message, 'error'); }
}

/** Lautstärke an Oberfläche und Bedienleiste melden. */
/** Nachtmodus/Regler an die Player-Leiste melden. */
function publishSound() {
  player.osc('night', sound.isNight() ? 'yes' : 'no');
  player.osc('balance', String(sound.balance()));
}

function publishVolume(v) {
  send('volume', v);
  if (player.active && v) player.osc('volume', v.volume ?? '', v.mute ? 'yes' : 'no');
}

async function publishSinks() {
  const { sinks, default: def } = await system.listSinks();
  player.osc('sinks', JSON.stringify(sinks.map((x) => ({ name: x.name, description: x.description, active: x.name === def }))));
}

/**
 * Controller-Belegung während der Wiedergabe:
 *   Kreuz: ←/→ leiser/lauter · ↓ Audioausgang wählen · ↑ frei (reserviert)
 *   Linker Stick: ←/→ −10 s/+30 s spulen (↑/↓ ohne Funktion)
 *   LT/RT −10 s/+30 s spulen · LB/RB vorherige/nächste Folge
 *   A Pause bzw. Intro überspringen · B/Home beenden · X Untertitel · Y Tonspur · Start Menü
 */
let lastStopPress = 0;

/** Spulen: normal (Einstellungen, z. B. −10/+30 s) oder – mit gehaltenem A – schnell (−2/+5 min). */
function seek(dir) {
  const p = config.get().player;
  if (aHold.down) {
    aHold.seeked = true;
    const now = Date.now();
    if (now - (seek.last || 0) < 300) return; // max. ~3 Sprünge/s, damit Streams nicht überflutet werden
    seek.last = now;
    player.seekRelative(dir < 0 ? -120 : 300, { fast: true });
    player.osd(dir < 0 ? '⏪ −2 min' : '⏩ +5 min', 900);
  } else {
    player.seekRelative(dir < 0 ? -p.seekBack : p.seekForward);
  }
}

/** Wiedergabe ohne Bild (Musik): Bedienung über die Oberfläche statt über die mpv-Leiste. */
function audioOnly() {
  const it = player.current?.item;
  return !!it && (it.MediaType === 'Audio' || it.Type === 'Audio');
}

function handlePlayerInput(action) {
  const p = config.get().player;
  // Während des Countdowns: A = jetzt weiter, B = abbrechen (statt beenden)
  if (player.upNextActive && (action === 'select' || action === 'back')) {
    if (action === 'select') player.next(); else player.cancelUpNext();
    return;
  }
  switch (action) {
    case 'select': if (!player.skipSegment()) player.pauseToggle(); break;
    case 'playpause': player.pauseToggle(); break;
    case 'stop': player.stop(); break;
    case 'back': case 'home': {
      // Schutz vor versehentlichem Beenden: erst Leiste + Hinweis, zweites Drücken beendet
      const now = Date.now();
      if (now - lastStopPress < 3000) { lastStopPress = 0; player.stop(); }
      else { lastStopPress = now; player.osc('show'); player.osd('Nochmal zum Beenden', 2500); }
      break;
    }
    case 'left': case 'voldown': volumeStep(-5); break;
    case 'right': case 'volup': volumeStep(5); break;
    case 'down': player.osc('open-outputs'); break;
    case 'up': togglePip(true); break; // Bild-in-Bild: Video klein nach rechts, Oberfläche bedienbar
    // Linker Stick: ←/→ spulen
    case 'stick-left': seek(-1); break;
    case 'stick-right': seek(1); break;
    case 'stick-up': case 'stick-down': break; // Stick ↑/↓ im Film ohne Funktion (keine Lautstärke)
    case 'lt': case 'rewind': seek(-1); break;
    case 'rt': case 'fastforward': seek(1); break;
    case 'mute': system.toggleMute().then(publishVolume); break;
    case 'west': player.cycle('subtitle'); break;
    case 'north': player.cycle('audio'); break;
    case 'rb': case 'next': player.next(); break;
    case 'lb': case 'previous': player.previous(); break;
    case 'menu': case 'view': player.osc('toggle-menu'); break;
    default: break;
  }
}

// ---------- Maus über dem Player und Infos zum Video ----------

/** Maustaste über dem Player-Fenster (deploy/mpv-input.conf). Ein einzelner Klick beendet nie ein Video. */
function playerMouse(button) {
  const p = config.get().player;
  const action = mouse.playerAction(button, { pip: pip.active }, config.get().mouse);
  if (pip.active && action !== 'pip-exit') pip.focusUi();
  switch (action) {
    case 'back': player.osc('input', 'back'); break; // schließt Infos/Menü, sonst wie B (mit Rückfrage)
    case 'info': player.osc('info-key'); break;
    case 'menu': player.osc('toggle-menu'); break;
    case 'pause': player.pauseToggle(); break;
    case 'pip-enter': togglePip(true); break;
    case 'pip-exit': togglePip(false); break;
    case 'seek-back': player.seekRelative(-p.seekBack); break;
    case 'seek-forward': player.seekRelative(p.seekForward); break;
    case 'ui-back': case 'ui-menu': send('mouse', { fn: action.slice(3) }); break;
    case 'ui-info': { // Infos zum kleinen Video zeigt die Oberfläche
      const c = player.current;
      send('mouse', { fn: 'info', ...(c?.yt ? { yt: ytEntry(c) } : { item: c?.item }) });
      break;
    }
    default: break;
  }
}

const ytInfoOf = (c) => c.direct?.info || yt.infoOf(c.entry.id);

/** Laufendes YouTube-Video als Kachel-Eintrag; Lücken (z. B. vom Mobilgerät gestreamt) füllen die geladenen Infos. */
function ytEntry(c) {
  const { yt: _yt, startAt: _at, ...e } = c.entry;
  const i = ytInfoOf(c) || {};
  return {
    ...e, kind: 'video', title: i.title || e.title, channel: i.channel || e.channel,
    channelId: e.channelId || i.channelId || null, channelUrl: e.channelUrl || i.channelUrl || null,
    duration: e.duration || i.duration || null, views: e.views || i.views || null, timestamp: e.timestamp || i.date || null,
    thumb: e.thumb || `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`,
  };
}

function videoPanel() {
  const c = player.current;
  if (!player.active || !c || audioOnly()) return null;
  if (!c.yt) return c.item && c.info ? filmPanel(c.item, { remaining: (player.state.duration || 0) - (player.state.pos || 0) }) : null;
  const info = ytInfoOf(c);
  const chan = channelOf(c.entry, info);
  const t = player.ytInfo();
  const on = (list) => list?.find((x) => x.on)?.label;
  return ytPanel({
    entry: c.entry, info, pip: pip.available, now: { quality: on(t?.quality), audio: on(t?.audio) },
    state: { favorite: !!chan && yt.isFavorite(chan.id), later: yt.isWatchLater(c.entry.id) },
  });
}

/** Info-Tafel der Bedienleiste öffnen ('open') oder nach einer Änderung neu füllen ('update'). */
function publishInfo(how) {
  const p = videoPanel();
  if (p) player.osc('info', JSON.stringify(p), how);
  else if (how === 'open' && player.active) player.osd('Zu diesem Video gibt es keine Infos');
}

/** Seite in der Oberfläche öffnen, das Video läuft klein weiter (ohne sway: endet, die Stelle ist gemerkt). */
async function openBesideVideo(what) {
  if (!pip.available) await player.stop();
  send('open', what);
  if (pip.available) await togglePip(true);
}

/** Knöpfe der Info-Tafel. */
async function infoAct(key) {
  const c = player.current;
  if (!c) return;
  if (!c.yt) { if (key === 'visit') await openBesideVideo({ item: c.item }); return; }
  const chan = channelOf(c.entry, ytInfoOf(c));
  if (key === 'visit' && chan) await openBesideVideo({ channel: chan });
  else if (key === 'phone' && pip.available) await openBesideVideo({ link: c.entry.id });
  else if (key === 'favorite' && chan) {
    player.osd(yt.toggleFavorite(chan).favorite ? `Kanal „${chan.title}“ gemerkt` : `Kanal „${chan.title}“ entfernt`);
    publishInfo('update');
  } else if (key === 'later') {
    player.osd(yt.toggleWatchLater(ytEntry(c)).watchLater ? 'Auf „Später ansehen“' : 'Von „Später ansehen“ entfernt');
    publishInfo('update');
  }
}

player.on('mpv-key', (k, args = []) => {
  if (k === 'pad') handlePlayerInput(args[0]);
  else if (k === 'mouse') playerMouse(args[0]);
  else if (k === 'info-open') publishInfo('open');
  else if (k === 'info-act') infoAct(args[0]).catch((e) => log('Infos zum Video:', e.message));
  else if (k === 'pip') togglePip(true);
  else if (k === 'pip-exit') togglePip(false);
  else if (k === 'seek-rel') player.seekRelative(Number(args[0]) || 0);
  else if (k === 'seek-abs') player.seekAbsolute(Number(args[0]) || 0);
  else if (k === 'sound-cycle' || k === 'toggle-night') {
    const prof = sound.toggleNight();
    player.applySound(prof);
    publishSound();
    player.osd(sound.isNight() ? 'Nachtmodus an' : 'Nachtmodus aus');
  } else if (k === 'balance-step') {
    const prof = sound.setBalance(sound.balance() + (Number(args[0]) || 0));
    player.applySound(prof);
    publishSound();
    player.osd(`Sprache ↔ Rest: ${prof.speech ? '+' + prof.speech + ' dB' : 'Original'}`);
  } else if (k === 'delay-step') changeDelay(Number(args[0]) || 0);
  else if (k === 'sleep-cycle') cycleSleep();
  else if (k === 'upnext-now') player.next();
  else if (k === 'upnext-cancel') player.cancelUpNext();
  else if (k === 'series-intro') {
    const p = player.setSeriesOption('intro', player.introAuto() ? 'ask' : 'auto');
    if (p) player.osd(p.intro === 'auto' ? 'Intro wird bei dieser Serie übersprungen' : 'Intro: Knopf zum Überspringen');
  } else if (k === 'series-upnext') {
    const p = player.setSeriesOption('upNext', player.current?.prefs?.upNext === 'end' ? null : 'end');
    if (p) player.osd(p.upNext === 'end' ? 'Nächste Folge erst ganz am Ende' : 'Nächste Folge ab dem Abspann');
  } else if (k === 'series-reset-tracks') {
    if (player.setSeriesOption('reset-tracks')) player.osd('Sprachwahl für die Serie vergessen – ab der nächsten Folge wieder nach Regel');
  }
  else if (k === 'volume-step') volumeStep(Number(args[0]) || 0);
  else if (k === 'toggle-mute') system.toggleMute().then(publishVolume).catch(() => {});
  else if (k === 'set-sink') system.setDefaultSink(args[0]).then(async () => {
    await applyStartVolumeOnce(args[0]);
    applyDelay().catch(() => {});
    const { sinks } = await system.listSinks();
    const s = sinks.find((x) => x.name === args[0]);
    if (s) config.update({ audio: { preferredSink: s.description } });
    await publishSinks();
    publishVolume(await system.getVolume());
  }).catch((e) => player.osd('Ausgang: ' + e.message));
  else if (k === 'yt-audio') player.ytSetAudio(args[0]);
  else if (k === 'yt-quality') player.ytSetQuality(args[0]);
  else if (k === 'set-audio') player.setAudioByMpvId(args[0]);
  else if (k === 'set-sub') player.setSubByMpvId(args[0]);
  else if (k === 'stop') player.stop();
  else if (k === 'menu-open') { publishSinks().catch(() => {}); system.getVolume().then(publishVolume); }
  else if (k === 'select') { if (!player.skipSegment()) player.pauseToggle(); }
  else if (k === 'cycle-sub') player.cycle('subtitle');
  else if (k === 'cycle-audio') player.cycle('audio');
  else if (k === 'next') player.next();
  else if (k === 'previous') player.previous();
});

// ---------- Player-Ereignisse ----------

function publishPlayback() { send('player-state', playback.publicState()); }
player.on('state', (s) => { publishPlayback(); cast.onPlayerState(s); });
musicPlayer.on('state', publishPlayback);
musicPlayer.on('queue', () => send('player-queue', musicPlayer.queueInfo()));
player.on('started', () => {
  // Neues Video gestartet: wieder im Vollbild
  if (pip.active) togglePip(false);
  publishPlayback();
  system.getVolume().then(publishVolume).catch(() => {});
  player.applySound(sound.activeProfile());
  publishSound();
  applyDelay().catch(() => {});
  player.osc('sleep', sleepLabel());
});
musicPlayer.on('started', () => {
  send('player-queue', musicPlayer.queueInfo());
  if (musicPlayer.ownsMusic() && musicPlayer.musicMode().repeat === 'radio') musicPlayer.fillRadio().catch(() => {});
  publishPlayback();
  system.getVolume().then(publishVolume).catch(() => {});
  musicPlayer.applySound(sound.activeProfile());
  applyDelay().catch(() => {});
});
// Musik übernimmt, während ein Video im Vollbild steht: Video pausiert ins Bild-in-Bild
// (unter cage gibt es kein Bild-in-Bild – dann endet das Video, Jellyfin merkt die Stelle)
playback.on('held', async ({ role, by }) => {
  publishPlayback();
  if (role !== 'video' || by !== 'music' || pip.active || !player.active) return;
  if (pip.available) await togglePip(true);
  else { await player.stop().catch(() => {}); toast('Video beendet – die Stelle ist gemerkt.'); }
});
playback.on('offer', ({ role, title }) => {
  publishPlayback();
  if (role === 'music') toast(`Musik pausiert${title ? `: „${title}“` : ''} – ⏯ in der Leiste setzt sie fort`);
  else toast(`${title ? `„${title}“` : 'Das Video'} ist pausiert – mit ⏯ am Video geht es weiter`);
});
playback.on('video-ended', ({ mode }) => jam.afterVideo(mode));

// ---------- Ton-Versatz je Ausgang (Lippensynchronität) ----------

async function currentSinkName() {
  const { default: def } = await system.listSinks();
  return def || 'standard';
}

async function applyDelay() {
  const sink = await currentSinkName();
  const d = config.get().audio.delays?.[sink] || 0;
  await Promise.all(bothPlayers.map((p) => p.setAudioDelay(d)));
  return d;
}

async function changeDelay(step) {
  const sink = await currentSinkName();
  const delays = { ...(config.get().audio.delays || {}) };
  const d = Math.max(-5, Math.min(5, Math.round(((delays[sink] || 0) + step) * 100) / 100));
  delays[sink] = d;
  config.update({ audio: { delays } });
  await Promise.all(bothPlayers.map((p) => p.setAudioDelay(d)));
  player.osd(`Ton-Versatz ${d > 0 ? '+' : ''}${d.toFixed(2)} s ${d > 0 ? '(Ton später)' : d < 0 ? '(Ton früher)' : ''}`);
}

// ---------- Schlaf-Timer ----------

const SLEEP_STEPS = [0, 15, 30, 60, 90, 'end'];
let sleep = { step: 0, timer: null, until: 0, music: false };

function sleepLabel() {
  const v = SLEEP_STEPS[sleep.step];
  if (!v) return 'Aus';
  if (v === 'end') return sleep.music ? 'Ende des Titels' : 'Ende der Folge';
  return `${Math.max(1, Math.round((sleep.until - Date.now()) / 60000))} min`;
}
const sleepState = () => ({ on: sleep.step > 0, label: sleepLabel(), music: sleep.music });

/** Schlaf-Timer weiterschalten: Aus → 15 → 30 → 60 → 90 min → Ende der Folge/des Titels (music: aus der Musik-Ansicht). */
function cycleSleep({ music = false } = {}) {
  clearTimeout(sleep.timer);
  sleep.step = (sleep.step + 1) % SLEEP_STEPS.length;
  sleep.music = music;
  const v = SLEEP_STEPS[sleep.step];
  for (const p of bothPlayers) if (p.current) p.current.stopAfter = v === 'end' && p === (music ? musicPlayer : player);
  if (typeof v === 'number' && v > 0) {
    sleep.until = Date.now() + v * 60000;
    sleep.timer = setTimeout(() => {
      log('Schlaf-Timer abgelaufen');
      sleep.step = 0;
      send('sleep', sleepState());
      playback.stopAll();
    }, v * 60000);
  }
  if (!music) {
    player.osc('sleep', sleepLabel());
    player.osd(v ? `Schlaf-Timer: ${sleepLabel()}` : 'Schlaf-Timer aus');
  }
  send('sleep', sleepState());
  return sleepState();
}
player.on('ended', (ev) => { cast.onPlayerEnded(ev).catch(() => {}); if (pip.active) { pip.reset(); player.osc('pip', 'no'); publishPip(); } });
for (const p of bothPlayers) {
  p.on('ended', () => {
    if (SLEEP_STEPS[sleep.step] === 'end' && sleep.music === (p === musicPlayer)) { sleep.step = 0; send('sleep', sleepState()); } publishPlayback(); send('refresh'); if (win) win.focus(); });
  p.on('error', (msg) => toast(msg, 'error'));
}
player.on('youtube-bot-check', (id, entry) => {
  ytBlocked = entry ? { entry, at: Date.now() } : null;
  send('youtube-bot-check', { id, signedIn: yt.signedIn, vpn: yt.vpnStatus() });
});
ytLogin.on('ready', () => send('youtube-login', { state: 'ready' }));
ytLogin.on('blocked', () => toast('Diese Seite ist in der YouTube-Anmeldung nicht erlaubt.', 'error'));
ytLogin.on('closed', () => { send('youtube-login', { state: 'closed' }); win?.webContents.focus(); });
ytLogin.on('done', ({ loggedIn }) => {
  send('youtube-login', { state: 'done', loggedIn });
  if (!loggedIn) return;
  yt.resetBotCheck();
  // Rückkehr zur Wiedergabe: das zuletzt blockierte Video (innerhalb von 30 min) neu starten
  const pending = ytBlocked && Date.now() - ytBlocked.at < 30 * 60000 ? ytBlocked.entry : null;
  ytBlocked = null;
  if (pending) player.playYouTube([pending], 0).catch((e) => toast('YouTube: ' + e.message, 'error'));
});
for (const p of bothPlayers) p.on('loading', (l) => send('player-loading', l));
jam.on('changed', () => {
  send('jam', jam.status());
  remote.poke();
  // Ohne Bild gibt es nur den Jam: ist er vorbei, beendet sich Couchdeck (die Startschleife wartet)
  if (headless && !jam.active && !jam.frozen && !webKeepsAlive()) { clearTimeout(headlessQuit); headlessQuit = setTimeout(() => { if (!jam.active) { log('Jam vorbei – Couchdeck ohne Bild beendet sich'); app.quit(); } }, 1500); }
});
let headlessQuit = null;
jam.on('volume', (v) => publishVolume(v));
jam.on('notice', (msg) => toast(msg));
player.on('notice', (msg) => { toast(msg); player.osd(msg, 4000); });
musicPlayer.on('notice', (msg) => toast(msg));
player.on('log', (l) => { if (l) log('mpv:', l); });
musicPlayer.on('log', (l) => { if (l) log('mpv (Musik):', l); });

// ---------- Fernsteuerung von anderen Jellyfin-Geräten ----------

jf.on('remote-play', async (d) => {
  log('Fernstart:', JSON.stringify(d));
  try {
    const opts = {
      startIndex: d.StartIndex || 0,
      startTicks: d.StartPositionTicks ?? undefined,
      audioIndex: d.AudioStreamIndex ?? undefined,
      subtitleIndex: d.SubtitleStreamIndex ?? undefined,
      mediaSourceId: d.MediaSourceId || undefined,
    };
    if ((d.PlayCommand === 'PlayNext' || d.PlayCommand === 'PlayLast') && (musicPlayer.active || player.active)) {
      await (musicPlayer.active ? musicPlayer : player).enqueue(d.ItemIds, d.PlayCommand === 'PlayNext');
    } else {
      if (d.PlayCommand === 'PlayShuffle') d.ItemIds = [...d.ItemIds].sort(() => Math.random() - 0.5);
      toast('Wiedergabe wird gestartet …');
      await playback.playItems(d.ItemIds, opts);
    }
  } catch (e) { toast('Fernstart fehlgeschlagen: ' + e.message, 'error'); }
});

jf.on('remote-playstate', (d) => {
  const player = playback.frontPlayer; // gilt für den hörbaren Player
  switch (d.Command) {
    case 'Stop': player.stop(); break;
    case 'Pause': player.setPause(true); break;
    case 'Unpause': player.setPause(false); break;
    case 'PlayPause': player.pauseToggle(); break;
    case 'Seek': player.seekAbsolute((d.SeekPositionTicks || 0) / TICKS); break;
    case 'NextTrack': player.next(); break;
    case 'PreviousTrack': player.previous(); break;
    case 'FastForward': player.seekRelative(config.get().player.seekForward); break;
    case 'Rewind': player.seekRelative(-config.get().player.seekBack); break;
    default: break;
  }
});

jf.on('remote-command', (d) => {
  const a = d.Arguments || {};
  const nav = { MoveUp: 'up', MoveDown: 'down', MoveLeft: 'left', MoveRight: 'right', Select: 'select', Back: 'back', GoHome: 'home' };
  if (nav[d.Name]) {
    if (player.active && !pip.active) handlePlayerInput(nav[d.Name]); else send('input', nav[d.Name]);
    return;
  }
  switch (d.Name) {
    case 'SetVolume': system.setVolume(Number(a.Volume)).then(publishVolume); break;
    case 'VolumeUp': volumeStep(5); break;
    case 'VolumeDown': volumeStep(-5); break;
    case 'Mute': case 'Unmute': case 'ToggleMute': system.toggleMute().then(publishVolume); break;
    // Manche Apps schicken den Fernstart als GeneralCommand statt als Play-Nachricht
    case 'Play': case 'PlayNext': case 'PlayMediaSource': {
      const ids = String(a.ItemIds || a.ItemId || '').split(',').filter(Boolean);
      if (ids.length) {
        jf.emit('remote-play', {
          ItemIds: ids,
          PlayCommand: d.Name === 'PlayNext' ? 'PlayNext' : (a.PlayCommand || 'PlayNow'),
          StartPositionTicks: a.StartPositionTicks != null ? Number(a.StartPositionTicks) : undefined,
          StartIndex: a.StartIndex != null ? Number(a.StartIndex) : 0,
          AudioStreamIndex: a.AudioStreamIndex != null ? Number(a.AudioStreamIndex) : undefined,
          SubtitleStreamIndex: a.SubtitleStreamIndex != null ? Number(a.SubtitleStreamIndex) : undefined,
          MediaSourceId: a.MediaSourceId,
        });
      }
      break;
    }
    case 'PlayState':
      if (a.Command) jf.emit('remote-playstate', { Command: a.Command, SeekPositionTicks: Number(a.SeekPositionTicks) || 0 });
      break;
    case 'SetAudioStreamIndex': player.setAudioStream(Number(a.Index)); break;
    case 'SetSubtitleStreamIndex': player.setSubtitleStream(Number(a.Index)); break;
    case 'DisplayMessage': {
      const text = [a.Header, a.Text].filter(Boolean).join(': ');
      if (player.active) player.osd(text, Number(a.TimeoutMs) || 5000); else toast(text);
      break;
    }
    case 'ToggleOsd': player.mpv.command('show-progress').catch(() => {}); break;
    case 'ToggleStats': player.mpv.command('script-binding', 'stats/display-stats-toggle').catch(() => {}); break;
    default: break;
  }
});

jf.on('auth', (s) => send('auth', s));
jf.on('socket', (up) => { send('socket', up); if (up) log('Fernsteuerung bereit'); });
jf.on('library-changed', () => send('refresh'));
jf.on('log', log);

// ---------- IPC für die Oberfläche ----------

const CONTAINER = process.env.COUCHDECK_CONTAINER === '1';

/**
 * Startlautstärke je Ausgang einmal pro Start: für den beim Start aktiven Ausgang und für jeden, der
 * danach zum ersten Mal Standard wird (Wechsel im Menü oder durch WirePlumber, z. B. ein später
 * auftauchender AirPlay-Lautsprecher). Danach bleibt, was eingestellt wurde. Läuft ein Jam, bestimmt
 * er die Lautstärke.
 */
const startVolumeDone = new Set();
async function applyStartVolumeOnce(sinkName) {
  const startVolume = config.get().audio.startVolume;
  if (!sinkName || startVolumeDone.has(sinkName) || windowed) return;
  startVolumeDone.add(sinkName);
  if (startVolume == null || jam.active) return;
  try {
    const v = await system.setVolume(startVolume);
    log(`Startlautstärke ${sinkName}:`, v.volume);
    publishVolume(v);
  } catch { /* Ausgang weg */ }
}

/** Klangprofil an beide Player (nur wo etwas läuft). */
function applySoundAll(profile) { for (const p of bothPlayers) if (p.active) p.applySound(profile); }

const handlers = {
  'app:state': () => ({
    auth: jf.authState(),
    deviceName: config.get().deviceName,
    server: config.get().jellyfinUrl,
    player: playback.publicState(),
    socket: jf.ws?.readyState === 1,
    pads: pads.connectedNames(),
    // Als App auf dem NAS (Container): kein Ein/Aus des Servers, kein Bluetooth vom Host
    container: CONTAINER,
    settings: { player: config.get().player, audio: config.get().audio, ui: config.get().ui, music: config.get().music, mouse: config.get().mouse,
      youtube: { maxHeight: yt.settings.maxHeight, sponsorAuto: yt.settings.sponsorAuto } },
  }),
  'jf:publicInfo': () => jf.publicInfo(),
  'jf:qcInitiate': () => jf.quickConnectInitiate(),
  'jf:qcPoll': (secret) => jf.quickConnectPoll(secret),
  'jf:login': ({ username, password }) => jf.loginWithPassword(username, password),
  'jf:logout': () => jf.logout(),
  'jf:home': async () => {
    const views = (await jf.views()).Items || [];
    const [resume, nextUp, fresh] = await Promise.all([jf.resume(), jf.nextUp(), jf.newEpisodes().catch(() => [])]);
    const latest = await Promise.all(views
      .filter((v) => ['movies', 'tvshows', 'music', 'homevideos', 'boxsets', 'mixed', undefined].includes(v.CollectionType))
      .map(async (v) => ({ view: v, items: await jf.latest(v.Id, 24).catch(() => []) })));
    return { views, resume: resume.Items || [], nextUp: nextUp.Items || [], newEpisodes: fresh, latest };
  },
  'jf:items': (q) => jf.items(q),
  'jf:item': (id) => jf.item(id),
  'jf:similar': (id) => jf.similar(id),
  'jf:genres': (parentId) => jf.genres(parentId),
  'jf:person': (id) => jf.personItems(id),
  'jf:seasons': (id) => jf.seasons(id),
  'jf:episodes': ({ seriesId, seasonId }) => jf.episodes(seriesId, seasonId),
  'jf:search': (a) => (typeof a === 'string' ? jf.search(a) : jf.search(a?.term, a?.scope === 'music' ? 'music' : 'video')),
  'jf:setPlayed': ({ id, played }) => jf.setPlayed(id, played),
  'jf:setFavorite': ({ id, fav }) => jf.setFavorite(id, fav),
  'jf:delete': async (id) => { const r = await jf.deleteItem(id); log('Gelöscht:', r.name, id); return r; },
  'jf:imageBase': () => jf.base,
  'jam:status': () => jam.status(),
  'jam:start': () => jam.start(),
  'jam:from-player': () => jam.start({ fromPlayer: true }),
  'jam:select-track': a => jam.selectTrack(a),
  'jam:pick': async term => {
    if (!jam.active) throw new Error('Der Jam ist vorbei.');
    if (term) return jam.source.search(term);
    return { albums: await jam.source.recentAlbums(), tracks: [] };
  },
  'music:album': ({ albumId, forJam }) => (forJam ? jam.source : isNd(albumId) ? ndMusic : music).album(albumId),
  'music:play': async ({ albumId, trackId }) => {
    const { tracks, album } = await (isNd(albumId) ? ndMusic : music).album(albumId);
    if (jam.active || jam.opening) throw new Error('Bitte den Titel im Jam auswählen.');
    if (!tracks.length) throw new Error('Dieses Album enthält keine verfügbaren Titel.');
    const shuffle = musicPlayer.musicMode().shuffle;
    // „Album abspielen“ bei Mischen: mit einem zufälligen Titel beginnen
    const index = trackId == null ? (shuffle ? Math.floor(Math.random() * tracks.length) : 0) : tracks.findIndex(t => t.id === trackId);
    if (index < 0) throw new Error('Der gewählte Titel ist nicht mehr verfügbar.');
    await musicPlayer.playResolved(tracks.map(t => t.id), index, { startTicks: 0 });
    if (shuffle) musicPlayer.setShuffle(true);
    if (isNd(albumId)) musicStart.played({ ...album, kind: 'album', id: albumId });
  },
  // Mixe: Stimmungen, Genres, Playlists, Zufallsmix aus aller Musik
  'music:mixes': () => mixes.overview(),
  'music:mix-tracks': (a) => mixes.tracks(a || {}),
  // from: woraus gespielt wird ({ kind: 'playlist'|'genre', id }) – für „Zuletzt gespielt“
  'music:play-ids': async ({ ids, index = 0, shuffle = false, from = null } = {}) => {
    if (jam.active || jam.opening) throw new Error('Bitte die Musik im Jam auswählen.');
    if (!validIds(ids)) throw new Error('Keine abspielbaren Titel.');
    const start = shuffle ? Math.floor(Math.random() * ids.length) : Math.max(0, Math.min(ids.length - 1, Number(index) || 0));
    await musicPlayer.playResolved(ids, start, { startTicks: 0 });
    if (shuffle !== musicPlayer.musicMode().shuffle || shuffle) musicPlayer.setShuffle(!!shuffle);
    if (from?.kind === 'playlist' && isNd(from.id)) musicStart.played({ kind: 'playlist', id: from.id });
    else if (from?.kind === 'genre' && profiles.enabled && from.id) musicStart.played({ kind: 'genre', id: String(from.id).slice(0, 80), title: String(from.id).slice(0, 80) });
  },
  'music:random-all': async () => {
    if (jam.active || jam.opening) throw new Error('Bitte die Musik im Jam auswählen.');
    const ids = profiles.enabled ? (await ndMusic.randomAll(100)).map((t) => t.id) : (await mixes.tracks({ kind: 'all' })).map((t) => t.Id);
    if (!ids.length) throw new Error('Keine Musik gefunden.');
    await musicPlayer.playResolved(ids, 0, { startTicks: 0 });
    musicPlayer.setShuffle(false);
    musicPlayer.setRepeat('radio'); // endlos weiter, immer neue Zufallstitel
  },
  // Lied in die Warteschlange (Rechtsklick / X): läuft nichts, startet es sofort
  'music:enqueue': async ({ ids, next = false } = {}) => {
    if (jam.active || jam.opening) throw new Error('Im Jam: über „Musik auswählen“ wünschen.');
    if (!validIds(ids)) throw new Error('Keine abspielbaren Titel.');
    if (musicPlayer.active && !musicPlayer.ownsMusic()) throw new Error('Erst die laufende Wiedergabe beenden.');
    if (!musicPlayer.active) { await musicPlayer.playResolved(ids, 0, { startTicks: 0 }); return { started: true }; }
    musicPlayer.enqueue(ids, next === true);
    return { queued: true, next: next === true };
  },
  // ---------- Musik über Navidrome: Profile, Stöbern, Herzen, Liedtexte, Playlists, Radio, Rückblick ----------
  'nd:status': () => ndStatus(),
  'nd:profile-add': async ({ name, user, password } = {}) => {
    await profiles.add({ name, user, password });
    publishNd();
    runMixes().catch(() => {}); // Smart-Playlists und Tagesmixe für das neue Profil gleich anlegen
    return ndStatus();
  },
  'nd:profile-remove': (id) => { profiles.remove(String(id)); publishNd(); return ndStatus(); },
  'nd:profile-active': (id) => {
    profiles.setActive(String(id));
    ndMusic.meta.clear(); // Herzen/Zähler gehören dem Profil
    lyricsCache.clear();
    publishNd();
    return ndStatus();
  },
  'nd:settings': ({ dailyMixes, lyricsOnline } = {}) => {
    if (typeof dailyMixes === 'boolean') config.update({ navidrome: { dailyMixes } });
    if (typeof lyricsOnline === 'boolean') config.update({ music: { lyricsOnline } });
    return ndStatus();
  },
  'nd:home': ({ refresh } = {}) => musicStart.home({ refresh: refresh === true }),
  'nd:list': ({ kind, sort = null, offset = 0 } = {}) => ndMusic.list({ kind: String(kind), sort, offset: Math.max(0, Number(offset) || 0) }),
  'nd:find': ({ term, kind = null } = {}) => ndMusic.find(term, { kind }),
  'nd:pin': ({ id, on } = {}) => musicStart.pin(ndId(id), typeof on === 'boolean' ? on : undefined),
  'nd:pinned': () => musicStart.mine.pins,
  'nd:album': (id) => ndMusic.album(ndId(id)),
  'nd:artist': (id) => ndMusic.artist(ndId(id)),
  'nd:artists': () => ndMusic.artists(),
  'nd:search': (term) => ndMusic.search(term),
  'nd:list-tracks': ({ kind, id } = {}) => ndMusic.listTracks({ kind: String(kind), id: kind === 'genre' ? String(id || '').slice(0, 80) : id == null ? null : ndId(id) }),
  'nd:star': async ({ id, on = true } = {}) => {
    await ndMusic.nd.star(ndId(id), on !== false);
    const t = ndMusic.meta.get(id);
    if (t) t.starred = on !== false;
    return { starred: on !== false };
  },
  'nd:starred': async (id) => {
    const [t] = await ndMusic.tracks([ndId(id)]);
    return { starred: !!t?.starred };
  },
  'nd:lyrics': (id) => lyricsFor(String(id || '')),
  'nd:playlists-own': async () => {
    const me = (profiles.active()?.user || '').toLowerCase();
    return (await ndMusic.nd.playlists()).filter((p) => !p.readonly && p.owner.toLowerCase() === me && !/^couchdeck:(daily|smart|share)/.test(p.comment));
  },
  'nd:playlist-add': async ({ playlistId, ids } = {}) => {
    if (!validIds(ids) || !ids.every(isNd)) throw new Error('Keine Navidrome-Titel.');
    await ndMusic.nd.addToPlaylist(ndId(playlistId), ids);
    return { added: ids.length };
  },
  'nd:playlist-create': async ({ name, ids = [] } = {}) => {
    const title = String(name || '').trim().slice(0, 80);
    if (!title) throw new Error('Bitte einen Namen eingeben.');
    if (ids.length && (!validIds(ids) || !ids.every(isNd))) throw new Error('Keine Navidrome-Titel.');
    return ndMusic.nd.createPlaylist(title, ids);
  },
  'nd:radio': ({ kind, id } = {}) => startRadio(kind, id),
  'nd:mixes-run': () => runMixes(),
  'nd:shares': async () => {
    const admin = profiles.adminClient();
    if (!admin) throw new Error('Freigaben brauchen ein Musik-Profil mit Navidrome-Adminrechten.');
    return musicMixer.shareOverview(admin, config.get().navidrome?.shares || {});
  },
  'nd:shares-set': async ({ userId, folders = [], playlists = [] } = {}) => {
    const admin = profiles.adminClient();
    if (!admin) throw new Error('Freigaben brauchen ein Musik-Profil mit Navidrome-Adminrechten.');
    if (!isNd(userId) || !Array.isArray(folders) || !Array.isArray(playlists)) throw new Error('Ungültige Freigabe.');
    const share = { folders: folders.map(String).slice(0, 200), playlists: playlists.filter(isNd).slice(0, 2000) };
    config.update({ navidrome: { shares: { [userId]: share } } });
    return musicMixer.syncShares(admin, config.get().navidrome.shares);
  },
  'rb:periods': () => rueckblick.periods(listensOfActive()),
  'rb:review': ({ year, month } = {}) => {
    const y = Number(year); const m = month == null ? null : Number(month);
    if (!Number.isInteger(y) || (m != null && !(m >= 1 && m <= 12))) throw new Error('Ungültiger Zeitraum.');
    return { profile: profiles.active()?.name || null, ...rueckblick.review(listensOfActive(), m ? { year: y, month: m } : { year: y }) };
  },
  'rb:playlist': ({ year, month } = {}) => reviewPlaylist(Number(year), month == null ? null : Number(month)),
  'music:sleep': () => cycleSleep({ music: true }),
  'music:sleep-state': () => sleepState(),
  // Warteschlange (Musik): Anzeige, Springen, Entfernen, Mischen, Wiederholen
  'player:queue': () => queueView(),
  // Spulen aus der Oberfläche (Musik): absolut (Sekunden) oder relativ (by)
  'player:seek': async ({ to, by, target } = {}) => {
    const player = target ? playback.target(target) : (musicPlayer.active ? musicPlayer : playback.frontPlayer);
    if (!player.active) throw new Error('Es läuft nichts.');
    if (Number.isFinite(Number(by)) && by != null) await player.seekRelative(Number(by));
    else if (Number.isFinite(Number(to))) await player.seekAbsolute(Math.max(0, Number(to)));
    return player.publicState();
  },
  'player:queue-jump': (i) => musicPlayer.jumpTo(Number(i)),
  'player:queue-remove': (i) => musicPlayer.removeAt(Number(i)),
  'player:shuffle': (on) => musicPlayer.setShuffle(on === true),
  'player:repeat': (mode) => musicPlayer.setRepeat(String(mode)),
  'jam:stop': () => jam.stop(),
  'jam:rotate': () => jam.rotate(),
  'jam:action': (a) => jam.hostAction(a),
  'player:play': ({ ids, startIndex, startTicks, audioIndex, subtitleIndex }) =>
    playback.playItems(ids, { startIndex, startTicks, audioIndex, subtitleIndex }),
  // Abbrechen der Ladeanzeige bzw. Beenden: der ladende, sonst der hörbare Player
  'player:stop': () => (bothPlayers.find((p) => p.loading) || playback.frontPlayer).stop(),
  // cmd als Text (hörbarer Player) oder { cmd, target: 'music' | 'video' }
  'player:control': (arg) => {
    const { cmd, target } = typeof arg === 'string' ? { cmd: arg } : (arg || {});
    const player = playback.target(target);
    return ({ toggle: () => player.pauseToggle(), next: () => player.next(), prev: () => player.previous(), stop: () => player.stop() }[cmd]?.());
  },
  'sys:sinks': () => system.listSinks(),
  'sys:setSink': async (name) => {
    await system.setDefaultSink(name);
    await applyStartVolumeOnce(name);
    const { sinks } = await system.listSinks();
    const s = sinks.find((x) => x.name === name);
    // Wahl merken, damit sie nach Neustart wieder greift
    if (s) config.update({ audio: { preferredSink: s.description } });
  },
  'sys:volume': () => system.getVolume(),
  // Jede Änderung melden: Regler am TV, Player-Leiste und Web-App zeigen sonst den alten Wert (Mausrad, Trigger, Stumm)
  'sys:changeVolume': async (d) => { const r = await system.changeVolume(Number(d)); publishVolume(r); return r; },
  'sys:setVolume': async (v) => { const r = await system.setVolume(Number(v)); publishVolume(r); return r; },
  'sys:toggleMute': async () => { const r = await system.toggleMute(); publishVolume(r); return r; },
  'bt:devices': () => system.btDevices(),
  'bt:scan': () => system.btScan(30),
  'bt:connect': (mac) => system.btConnect(mac),
  'bt:disconnect': (mac) => system.btDisconnect(mac),
  'bt:remove': (mac) => system.btRemove(mac),
  'yt:status': () => ({ available: yt.available, favorites: yt.settings.favorites, sponsorAuto: yt.settings.sponsorAuto }),
  'yt:search': async ({ query, kind }) => { const r = await yt.search(query, kind); return { ...r, entries: yt.decorate(r.entries) }; },
  'yt:channel': async (fav) => { const r = await yt.channel(fav); return { ...r, entries: yt.decorate(r.entries) }; },
  'yt:channelPlaylists': (fav) => yt.channelPlaylists(fav),
  'yt:playlist': async (fav) => { const r = await yt.playlist(fav); return { ...r, entries: yt.decorate(r.entries) }; },
  'yt:feed': async () => yt.decorate(await yt.feed()),
  'yt:history': () => yt.decorate(yt.settings.history),
  // Entdecken: sofort aus dem Zwischenspeicher; abgelaufene Quellen im Hintergrund (beim ersten Mal abwarten)
  'yt:discover': async ({ filter, newMix, peek } = {}) => {
    if (discovery.empty && peek) { if (!discovery.refreshing) discovery.refresh().catch(() => {}); return { items: [], filters: [], status: discovery.status() }; }
    if (discovery.empty) await Promise.race([discovery.refresh().catch(() => {}), new Promise((r) => setTimeout(r, 90000))]);
    else if (discovery.staleSources().length && !discovery.refreshing) {
      discovery.refresh().then(() => send('discovery', { updated: true })).catch(() => {});
    }
    const r = discovery.feed({ filter, newMix: newMix === true });
    discovery.verify(r.items.map((e) => e.id)).then((changed) => { if (changed) send('discovery', { verified: true }); }).catch(() => {});
    return { ...r, items: yt.decorate(r.items), status: discovery.status() };
  },
  'pip:status': () => pip.state(),
  'pip:enter': () => togglePip(true),
  'pip:exit': () => togglePip(false),
  'cast:status': () => cast.status(),
  'cast:set': async (on) => {
    config.update({ cast: { enabled: on === true } });
    if (on === true) await cast.start(); else await cast.stop();
    return cast.status();
  },
  'cast:pair': () => { cast.pairingCode((code) => send('cast-code', code)); return true; },
  'cast:pair-stop': () => { cast.stopPairing(); return true; },
  'yt:discover-feedback': ({ entry, kind }) => discovery.feedbackFor(entry, kind),
  'yt:discover-reset': () => discovery.resetFeedback(),
  'yt:discover-channels': () => discovery.hiddenChannels(),
  'yt:continue': () => yt.continueWatching(),
  'yt:watchLater': () => yt.decorate(yt.settings.watchLater),
  'yt:toggleWatchLater': (entry) => yt.toggleWatchLater(entry),
  'yt:isWatchLater': (id) => yt.isWatchLater(id),
  'yt:toggleFavorite': (entry) => yt.toggleFavorite(entry),
  'yt:setting': ({ key, value }) => { yt.saveSettings({ [key]: value }); return yt.settings; },
  'yt:play': ({ entries, startIndex }) => player.playYouTube(entries, startIndex),
  'yt:share': (id) => youtubeShare(id),
  'yt:details': async (entry) => ytDetails(entry, await yt.details(entry)),
  'mouse:fn': (button) => mouse.functionOf(button, config.get().mouse),
  'yt:prefetch': (entry) => { yt.prefetch(entry); },
  'yt:login-status': async () => ({ ...(await ytLogin.status()), signedIn: yt.signedIn, open: ytLogin.isOpen }),
  'yt:login-open': (opts) => ytLogin.open({ autoFinish: !!opts?.autoFinish }),
  'yt:login-key': (action) => { ytLogin.input(String(action || '')); },
  'yt:login-text': (text) => { ytLogin.type(text); },
  'yt:login-backspace': (n) => { ytLogin.backspace(Number(n) || 1); },
  'yt:login-keyboard': (open) => { ytLogin.setKeyboard(open); },
  'yt:login-finish': () => ytLogin.finish(),
  'yt:login-cancel': () => { ytLogin.close(); },
  'yt:login-logout': async () => { const r = await ytLogin.logout(); yt.resetBotCheck(); return r; },
  // Ausweg bei gesperrten eigenen Adressen: einige Stunden über den VPN-Tunnel von StackPilot
  'yt:vpn-status': () => yt.vpnStatus(),
  'yt:use-vpn': () => {
    const st = yt.useVpn();
    const pending = ytBlocked && Date.now() - ytBlocked.at < 30 * 60000 ? ytBlocked.entry : null;
    ytBlocked = null;
    if (pending) player.playYouTube([pending], 0).catch((e) => toast('YouTube: ' + e.message, 'error'));
    return st;
  },
  'yt:stop-vpn': () => yt.stopVpn(),
  'seerr:status': () => seerr.status(),
  'seerr:trending': (page) => seerr.trending(page || 1),
  'seerr:discover': (a) => seerr.discover(a || {}),
  'seerr:genres': (type) => seerr.genres(type),
  'seerr:search': ({ query, page }) => seerr.search(query, page || 1),
  'seerr:details': ({ mediaType, id }) => seerr.details(mediaType, id),
  'seerr:person': (id) => seerr.person(id),
  'seerr:request': (req) => seerr.createRequest(req),
  'seerr:mine': () => seerr.myRequests(),
  'seerr:cancel': (id) => seerr.cancelRequest(id),
  'seerr:cancel-selected': ({ requestId, expected }) => seerr.cancelRequest(requestId, expected),
  'seerr:season-episodes': (selection) => seerr.seasonEpisodes(selection),
  'seerr:episode-search': ({ requestId, season, episodeId, capGiB }) =>
    seerr.managedMedia({ action: 'search', requestId, season, episodeId, capGiB }),
  'seerr:season-search': ({ requestId, season, capGiB }) =>
    seerr.managedMedia({ action: 'search-season', requestId, season, capGiB }),
  'seerr:episode-delete': ({ requestId, season, episodeId, fileId }) =>
    seerr.managedMedia({ action: 'delete', requestId, season, episodeId, fileId, confirmation: 'OK' }),
  'seerr:cancel-season': (selection) => seerr.cancelSeason(selection),
  'seerr:film-limit': (value) => seerr.filmLimit(value),
  'seerr:season-transfer': ({ requestId, season, remove }) => seerr.managedMedia({ action: 'season-transfer', requestId, season, remove: remove === true }),
  'seerr:season-change': ({ requestId, season, review, remove }) =>
    seerr.managedMedia({ action: remove === true ? 'season-remove' : 'season-pause', requestId, season, review, confirmation: 'OK' }),
  'seerr:activity': () => lastActivity || refreshActivity(),
  // Nachtmodus + Regler Sprache ↔ Rest
  'sound:state': () => ({ night: sound.isNight(), balance: sound.balance() }),
  'sound:setNight': (on) => { const p = sound.setNight(!!on); applySoundAll(p); publishSound(); return { night: sound.isNight(), balance: sound.balance() }; },
  'sound:setBalance': (db) => { const p = sound.setBalance(db); applySoundAll(p); publishSound(); return { night: sound.isNight(), balance: sound.balance() }; },
  // Klangprofile (intern)
  'sound:list': () => sound.list(),
  'sound:setActive': (id) => { const p = sound.setActive(id); applySoundAll(p); return sound.list(); },
  'sound:update': ({ id, patch }) => {
    const p = sound.update(id, patch);
    if (sound.activeProfile().id === id) applySoundAll(p); // sofort hörbar
    return p;
  },
  'sound:create': (baseId) => sound.create(baseId),
  'sound:remove': (id) => { const r = sound.remove(id); applySoundAll(sound.activeProfile()); return r; },
  'sound:reset': (id) => { const p = sound.reset(id); if (sound.activeProfile().id === id) applySoundAll(p); return p; },
  'sys:status': async () => {
    const [status, storage] = await Promise.all([system.serverStatus(), mediaStorage().catch(() => null)]);
    return { ...status, storage };
  },
  'sys:media-storage': () => mediaStorage(),
  'sys:services': () => system.serviceStatus(),
  'sys:power': (action) => { if (CONTAINER) throw new Error('Auf dem NAS nicht verfügbar'); return system.power(action); },
  'sys:setting': ({ section, key, value }) => {
    config.update({ [section]: { [key]: value } });
    if (section === 'music' && key === 'levelMatch') musicPlayer.applyLevel(!!value).catch(() => {});
    if (section === 'ui' && key === 'updateCheck' && value) updates.check().catch(() => {});
    return config.get()[section];
  },
  'app:version': async ({ refresh = false } = {}) => (refresh ? updates.check() : updates.state()),
  'app:restart': async () => { await jam.suspend(); await stopPlaybackForQuit(2000); app.relaunch(); app.exit(0); },
  'app:heartbeat': (hb) => { watchdog.beat(hb); },
  // Couchdeck ausschalten: Merker setzen, den die Startschleife (bash_profile) auswertet
  'app:off': async () => {
    // Mit StackPilot liegt der Merker im gemeinsamen Steuerordner (gleiche Regel wie in bash_profile)
    const fs = require('fs');
    let dir = config.CONTROL_DIR;
    try { fs.accessSync(dir, fs.constants.W_OK); } catch {
      dir = require('path').join(require('os').homedir(), '.local', 'state', 'couchdeck');
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(require('path').join(dir, 'off'), new Date().toISOString() + '\n');
    log('Ausgeschaltet über das Menü');
    if (jam.active) await jam.stop(); // „Ausschalten“ beendet auch einen laufenden Jam
    if (playback.active) await Promise.race([playback.stopAll(), new Promise((r) => setTimeout(r, 3000))]);
    setTimeout(() => app.quit(), 200);
  },
  // Weboberfläche: Ein/Aus, Koppeln, Geräteliste (nur am Fernseher), Textfeld-Meldung des Renderers
  'web:status': () => webStatus(),
  'web:enable': async (on) => { config.update({ web: { enabled: on === true } }); await applyWeb(); return webStatus(); },
  'web:pair-start': async () => {
    if (!webServer.running) throw new Error('Die Weboberfläche ist aus.');
    const p = devices.startPairing();
    const urls = webServer.urls(p.token);
    const link = urls.lan || urls.tailnet;
    return { ...webStatus(), code: p.code, expires: p.expires, link, tailnetLink: urls.tailnet, qr: link ? await qrDataUri(link) : null };
  },
  'web:pair-cancel': () => { devices.cancelPairing(); return webStatus(); },
  'web:open': (mode) => {
    if (!Object.hasOwn(OPEN_MODES, mode)) throw new Error('Unbekannte Einstellung.');
    config.update({ web: { open: mode } });
    webServer.refreshRights();
    log(`Weboberfläche: ohne Koppeln → ${mode}`);
    return webStatus();
  },
  'web:qr': async () => { const u = webServer.urls(); const link = u?.lan || u?.tailnet; return link ? qrDataUri(link) : null; },
  'web:remove': (id) => { if (typeof id !== 'string' || !devices.remove(id)) throw new Error('Gerät nicht gefunden.'); return webStatus(); },
  'web:text-focus': (f) => { webHost.setTextFocus(f); },
  'web:show-state': (s) => { webHost.setShow(s); },
  // Geschickt: Liste, Löschen, Seite merken, QR-Code für Links/kurze Texte
  'sent:list': () => inbox.list(),
  'sent:remove': (id) => { if (!inbox.remove(id)) throw new Error('Nicht (mehr) vorhanden.'); return inbox.list(); },
  'sent:page': ({ id, page } = {}) => inbox.setPage(id, page),
  'sent:qr': async (id) => {
    const it = inbox.get(id);
    const text = it?.kind === 'link' ? it.url : it?.kind === 'text' && it.text.length <= 1000 ? it.text : null;
    return text ? qrDataUri(text) : null;
  },
  // Merkliste „Später am TV“ (Zeile auf der Kino-Startseite, Knopf in den Details)
  'later:list': () => browse.laterRaw(),
  'later:has': (id) => watchlist.has(String(id)),
  'later:toggle': ({ id, title } = {}) => watchlist.toggle({ id: String(id), title: String(title || ''), from: 'Fernseher' }),
  // Auftrag vom Mobilgerät, während der Fernseher aus war („startet dann von selbst“)
  'web:pending': () => browse.runPending(),
  'seerr:imdb': async (imdbId) => {
    if (!/^tt\d{5,10}$/.test(String(imdbId))) throw new Error('Ungültiger IMDb-Verweis.');
    const r = await seerr.search('imdb:' + imdbId, 1);
    return r.results.find((x) => x.mediaType === 'movie' || x.mediaType === 'tv') || null;
  },
};

// ---------- Weboberfläche (docs/weboberflaeche.md) ----------

const inbox = new Inbox({
  dir: path.join(config.DIR, 'geschickt'),
  pdf: { info: webPdf.pdfInfo, render: webPdf.renderPage },
  thumb: (buf) => {
    const img = require('electron').nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    return { data: img.resize({ width: Math.min(480, width), quality: 'good' }).toJPEG(80), width, height };
  },
  log: (...a) => log(...a),
  onChange: (what, item) => { send('sent', { what, item: item || null }); webHost?.emit('state'); },
});
setInterval(() => { try { inbox.cleanup(); } catch (e) { log('Geschickt: ' + e.message); } }, 6 * 3600_000).unref();

/** Geschicktes am Fernseher zeigen (nicht über einen laufenden Film; YouTube-Links spielen direkt). */
function showSent(item, { explicit = false } = {}) {
  if (headless || !win || win.isDestroyed()) return false;
  const ytLink = item.kind === 'link' && item.link?.type === 'youtube';
  if (player.active && !audioOnly() && !ytLink) return false;
  send('sent-show', { item, explicit });
  return true;
}

/** cdsent://… → Geschicktes für die Oberfläche (nur bekannte IDs, nur Bilder/PDF-Seiten). */
async function sentResponse(url) {
  const none = () => new Response(null, { status: 404 });
  try {
    const u = new URL(url);
    const [id, page] = u.pathname.split('/').filter(Boolean);
    const it = inbox.get(id);
    if (!it) return none();
    const typeOf = (f) => (f.endsWith('.png') ? 'image/png' : 'image/jpeg');
    if (u.hostname === 't' && it.thumb) { const f = inbox.filePath(it, 'thumb'); return new Response(require('fs').readFileSync(f), { headers: { 'Content-Type': typeOf(f) } }); }
    if (u.hostname === 'f' && it.kind === 'image') { const f = inbox.filePath(it); return new Response(require('fs').readFileSync(f), { headers: { 'Content-Type': typeOf(f) } }); }
    if (u.hostname === 'p' && it.kind === 'pdf') {
      const png = await inbox.pageImage(it.id, Number(page), Number(u.searchParams.get('w')));
      if (png) return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' } });
    }
  } catch (e) { log('Geschickt: ' + e.message); }
  return none();
}

const devices = new Devices({
  file: path.join(config.DIR, 'web-devices.json'),
  onChange: (what, d) => {
    if (what === 'paired') toast(`„${d.name}“ ist gekoppelt`);
    if (what === 'removed') webServer?.kick(d.id);
    send('web', webStatus());
  },
});
// Zeiger vom Touchpad der Weboberfläche: nur, wenn die Oberfläche zu sehen ist (kein Video im Vollbild darüber)
const pointer = new Pointer({
  wc: () => (win && !win.isDestroyed() ? win.webContents : null),
  size: () => { const [width, height] = win.getContentSize(); return { width, height }; },
  send: (ch, p) => send(ch, p),
  usable: () => !headless && !(player.active && !audioOnly() && !pip.active),
});
// ---------- Film-Zweitbildschirm (Weboberfläche W2b) ----------

/** Laufendes Jellyfin-Video (kein Musiktitel, kein YouTube) oder null. */
function filmCurrent() {
  const c = player.current;
  return c && !c.yt && !c.nd && c.item?.Type !== 'Audio' && c.info?.source ? c : null;
}

/** Kurzangaben für den Zustand: Intro/Abspann überspringbar, nächste Folge, Schlaf-Timer. */
function filmBrief() {
  if (!player.active) return {};
  const seg = player.activeSegment();
  return { skip: seg ? seg.Type : null, nextEp: player.hasNextCandidate(), sleep: sleep.step > 0 && !sleep.music ? sleepLabel() : null };
}

/** Trickplay-Angaben (Vorschaubilder) einmal je Video laden; Breite um 320 px. */
async function filmTrick(c) {
  if (c.trick !== undefined) return c.trick;
  c.trick = null;
  const it = await jf.get(`/Items/${c.item.Id}`, { userId: jf.userId, fields: 'Trickplay' }).catch(() => null);
  const per = it?.Trickplay?.[c.info.source.Id] || Object.values(it?.Trickplay || {})[0];
  if (!per) return null;
  const widths = Object.keys(per).map(Number).filter((w) => w > 0).sort((a, b) => Math.abs(a - 320) - Math.abs(b - 320));
  const t = per[widths[0]];
  if (!t?.ThumbnailCount || !t.TileWidth || !t.TileHeight || !t.Interval) return null;
  c.trick = { width: widths[0], w: t.Width, h: t.Height, cols: t.TileWidth, rows: t.TileHeight, count: t.ThumbnailCount, interval: t.Interval / 1000 };
  return c.trick;
}

async function filmInfo() {
  const c = filmCurrent();
  if (!c) return player.active && player.current?.yt ? { youtube: true, ...filmBrief(), chapters: [], audio: [], quality: [], ...player.ytInfo(), subs: [], trick: null } : null;
  const streams = c.info.source.MediaStreams || [];
  const name = (x) => String(x.DisplayTitle || x.Title || x.Language || `Spur ${x.Index}`).slice(0, 80);
  return {
    ...filmBrief(),
    chapters: (c.item.Chapters || []).slice(0, 200).map((ch, i) => ({ name: String(ch.Name || `Kapitel ${i + 1}`).slice(0, 80), start: Math.round((ch.StartPositionTicks || 0) / TICKS) })),
    audio: streams.filter((x) => x.Type === 'Audio' && c.audioMap.has(x.Index)).map((x) => ({ index: x.Index, label: name(x), on: x.Index === c.audioIndex })),
    subs: [{ index: -1, label: 'Aus', on: !(c.subtitleIndex >= 0) },
      ...streams.filter((x) => x.Type === 'Subtitle' && c.subMap.has(x.Index)).map((x) => ({ index: x.Index, label: name(x) + (x.IsForced ? ' (erzwungen)' : ''), on: x.Index === c.subtitleIndex }))],
    trick: await filmTrick(c).catch(() => null),
  };
}

async function filmAct(a) {
  if (a.sleep) { cycleSleep(); return filmInfo(); }
  if (!player.active) throw new Error('Gerade läuft kein Video.');
  if (a.skip) { if (!player.skipSegment()) throw new Error('Gerade gibt es nichts zu überspringen.'); return null; }
  if (a.next) { if (!player.hasNextCandidate()) throw new Error('Keine weitere Folge.'); await player.next(); return null; }
  if (player.current?.yt && (a.audio != null || a.quality != null)) {
    const ok = await (a.audio != null ? player.ytSetAudio(a.audio) : player.ytSetQuality(a.quality));
    if (!ok) throw new Error('Das lässt sich gerade nicht umschalten.');
    return filmInfo();
  }
  const c = filmCurrent();
  if (!c) throw new Error('Spuren gibt es nur bei Filmen, Serien und YouTube-Videos.');
  if (a.audio != null) {
    if (!c.audioMap.has(a.audio)) throw new Error('Diese Tonspur gibt es nicht.');
    await player.setAudioStream(a.audio);
  } else if (a.sub != null) {
    if (a.sub >= 0 && !c.subMap.has(a.sub)) throw new Error('Diese Untertitel gibt es nicht.');
    await player.setSubtitleStream(a.sub);
  }
  return filmInfo();
}

async function trickTile(width, index) {
  const c = filmCurrent();
  const t = c?.trick;
  if (!t || width !== t.width || index >= Math.ceil(t.count / (t.cols * t.rows))) return null;
  const res = await jf.request('GET', `/Videos/${c.item.Id}/Trickplay/${t.width}/${index}.jpg`, { query: { mediaSourceId: c.info.source.Id }, raw: true });
  const type = res.headers.get('content-type') || 'image/jpeg';
  if (!/^image\/(jpeg|png|webp)$/.test(type.split(';')[0])) return null;
  return { type: type.split(';')[0], data: Buffer.from(await res.arrayBuffer()) };
}

// ---------- Musik-Wecker (Weboberfläche W2b) ----------

const alarms = new Alarms({
  file: path.join(config.DIR, 'wecker.json'),
  start: (src) => browse.playSource(src),
  canStart: () => {
    if (jam.active || jam.opening) return 'Ein Musik-Jam läuft';
    if (player.active && !audioOnly()) return 'Am Fernseher läuft ein Video';
    return null;
  },
  getVolume: async () => (await system.getVolume()).volume,
  setVolume: (v) => handlers['sys:setVolume'](v),
  notify: (text) => toast(text),
  log: (...a) => log(...a),
});
alarms.startTimer();

webHost = new WebHost({
  playback, musicPlayer, system, handlers, queueView, lyricsFor, mediaStorage, headless,
  likedOf: (id) => { const t = ndMusic.meta.get(id); return t ? !!t.starred : null; },
  filmBrief, film: filmInfo, filmAct, trickTile, alarms, jam,
  version: () => updates.state(),
  jfItem: (id) => jf.item(id),
  coverNd: (id, size) => (profiles.enabled ? ndMusic.cover(id, size) : null),
  coverJf: (id, size) => music.cover(id, size),
  input: (action) => { pads.emit('action', action); pads.emit('action-up', action); },
  pointer,
  sendText: (t) => send('web-text', t),
  notify: (text) => { toast(text); if (player.active && !audioOnly()) player.osd(text, 2500); },
  inbox,
  theme: () => (THEMES.includes(config.get().web?.theme) ? config.get().web.theme : 'holz'),
  setTheme: (t) => { config.update({ web: { theme: t } }); log(`Weboberfläche: Farbwelt → ${t}`); },
  show: (item, opts) => showSent(item, opts),
  watchlist, yt,
  ytTitle: async (id) => {
    // nur Titel/Kanal über die öffentliche oEmbed-Schnittstelle (kein yt-dlp, keine Anmeldung)
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const d = await r.json();
    return { title: String(d.title || '').slice(0, 200), channel: String(d.author_name || '').slice(0, 120) };
  },
});
const browse = new Browse({
  jf, yt, seerr, lidarr, watchlist, handlers, mixes,
  start: musicStart,
  music: () => (profiles.enabled ? { source: ndMusic, kind: 'nd' } : { source: music, kind: 'jf' }),
  screen: () => !headless && !!win && !win.isDestroyed(),
  openOnTv: (payload) => { send('web-open', payload); return null; },
  pendingFile: path.join(config.DIR, 'web-auftrag.json'),
  allow: (ref) => webHost.allow(ref),
  notify: (text) => toast(text),
});
webHost.d.browse = browse;
const webServer = new WebServer({ devices, host: webHost, log: (...a) => log(...a), openMode: () => config.get().web?.open || 'all' });

function webStatus() {
  const w = config.get().web || {};
  return {
    enabled: !!w.enabled, running: webServer.running, port: webServer.port || w.port || 8766, open: Object.hasOwn(OPEN_MODES, w.open) ? w.open : 'all',
    urls: webServer.urls(), devices: devices.list(), pairing: devices.pairingOpen(),
  };
}

/** Ohne Bild weiterlaufen, solange die Weboberfläche an ist (Merker für die Startschleife in bash_profile). */
const WEB_ON_FLAG = path.join(config.DIR, 'web-on');
function webKeepsAlive() { return !!config.get().web?.enabled; }

/** Weboberfläche passend zur Einstellung starten oder beenden. */
async function applyWeb() {
  const w = config.get().web || {};
  try {
    if (w.enabled) require('fs').writeFileSync(WEB_ON_FLAG, new Date().toISOString() + '\n', { mode: 0o600 });
    else require('fs').rmSync(WEB_ON_FLAG, { force: true });
  } catch (e) { log('Weboberfläche: Merker: ' + e.message); }
  if (w.enabled && !webServer.running) {
    try { const port = await webServer.start(w.port || 8766); log(`Weboberfläche: bereit auf Port ${port}`); } catch (e) {
      log('Weboberfläche: ' + e.message);
      toast('Weboberfläche konnte nicht starten: ' + (e.code === 'EADDRINUSE' ? `Port ${w.port || 8766} ist belegt` : e.message), 'error');
    }
  } else if (!w.enabled && webServer.running) {
    devices.cancelPairing();
    await webServer.stop();
    log('Weboberfläche: aus');
    if (headless && !jam.active) { log('Weboberfläche aus – Couchdeck ohne Bild beendet sich'); setTimeout(() => app.quit(), 500); }
  }
  send('web', webStatus());
}

for (const [ch, fn] of Object.entries(handlers)) {
  ipcMain.handle(ch, async (_e, arg) => {
    try { return { ok: true, data: await fn(arg) }; } catch (e) { return { ok: false, error: e.message }; }
  });
}

// ---------- Start ----------

// ---------- Seerr-Aktivität: Downloads + "Deine Anfrage ist da" ----------

let lastActivity = null;
let knownAvailable = null; // Set der Schlüssel, die beim letzten Abruf schon verfügbar waren

async function refreshActivity() {
  if (!seerr.configured || !jf.loggedIn) return { downloads: [], available: [] };
  const act = await seerr.activity();
  const nowAvail = new Set(act.available.filter((a) => a.status === 5).map((a) => a.key));
  if (knownAvailable) {
    for (const a of act.available) {
      if (a.status === 5 && !knownAvailable.has(a.key)) {
        // Oberfläche zeigt „Deine Anfrage ist da“ mit „Jetzt ansehen“ (nach einem laufenden Video)
        if (a.jellyfinId) send('request-ready', { title: a.title, jellyfinId: a.jellyfinId, poster: a.poster || '', mediaType: a.mediaType });
        else toast(`🎉 „${a.title}“ ist jetzt verfügbar`);
        log('Verfügbar geworden:', a.title);
      }
    }
  }
  knownAvailable = nowAvail;
  const changed = JSON.stringify(act) !== JSON.stringify(lastActivity);
  lastActivity = act;
  if (changed) send('activity', act);
  return act;
}

setInterval(() => refreshActivity().catch(() => {}), 60_000);

// ---------- Neue Couchdeck-Version? ----------
const updates = new UpdateCheck({
  current: app.getVersion(),
  enabled: () => config.get().ui?.updateCheck !== false,
  onFound: (s) => { log('Neue Couchdeck-Version veröffentlicht:', s.latest); send('update', s); },
  log: (...a) => log(...a),
});
updates.start();

// ---------- Neue Folgen deiner Serien: Hinweis, sobald eine dazukommt ----------

async function checkNewEpisodes() {
  if (!jf.loggedIn) return;
  const eps = await jf.newEpisodes(2, 30);
  const known = new Set(config.get().ui?.notifiedEpisodes || []);
  const first = !config.get().ui?.notifiedEpisodes; // erster Lauf: nur merken, nicht melden
  const fresh = eps.filter((e) => !known.has(e.Id));
  if (fresh.length && !first) {
    const code = (e) => `S${String(e.ParentIndexNumber ?? 0).padStart(2, '0')}E${String(e.IndexNumber ?? 0).padStart(2, '0')}`;
    if (fresh.length <= 2) fresh.forEach((e) => toast(`🆕 Neue Folge: ${e.SeriesName} ${code(e)}`));
    else toast(`🆕 ${fresh.length} neue Folgen deiner Serien`);
    send('refresh');
    log('Neue Folgen:', fresh.map((e) => `${e.SeriesName} ${code(e)}`).join(', '));
  }
  const ids = [...new Set([...fresh.map((e) => e.Id), ...known])].slice(0, 300);
  config.update({ ui: { notifiedEpisodes: ids } });
}
setTimeout(() => checkNewEpisodes().catch(() => {}), 20_000);
setInterval(() => checkNewEpisodes().catch(() => {}), 15 * 60_000);

// ---------- Selbstheilung ----------
// 1) Oberfläche hängt (kein Lebenszeichen): Renderer neu laden.
// 2) Bild steht, Oberfläche läuft aber (keine requestAnimationFrame-Bilder mehr, z. B. weil
//    der Compositor einen Bildwechsel verloren hat): ganze Anzeige neu starten – Couchdeck
//    beendet sich, die Startschleife startet cage + Couchdeck sofort neu.
/** Sauber beenden (mpv + Controller-Leser mit), die Startschleife startet alles neu. */
function restartSession(reason) {
  log('Selbstheilung: ' + reason);
  jam.suspend().catch(() => {}); // sichert sofort; der Jam geht nach dem Neustart weiter
  // app.exit() läuft nicht über before-quit: Wiedergabe hier an Jellyfin abmelden
  stopPlaybackForQuit(2000).finally(() => {
    try { player.shutdown(); musicPlayer.shutdown(); } catch { /* egal */ }
    try { pads.stop(); } catch { /* egal */ }
    setTimeout(() => app.exit(75), 300);
  });
}

/**
 * Laufende Wiedergabe vor dem Beenden an Jellyfin als „gestoppt“ melden (mit Position), damit
 * „Weiterschauen“ stimmt und die Sitzung nicht als „spielt noch“ hängen bleibt. Höchstens `ms`.
 */
async function stopPlaybackForQuit(ms = 3000) {
  if (!playback.active) return false;
  const done = await Promise.race([playback.stopAll().then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), ms))]);
  log(done ? 'Wiedergabe beim Beenden an Jellyfin abgemeldet' : 'Abmelden der Wiedergabe beim Beenden dauerte zu lange');
  return done;
}

const watchdog = {
  startedAt: Date.now(),
  lastBeat: Date.now(),
  rafAge: 0,
  stuckChecks: 0,
  reloads: [],
  beat(hb) {
    this.lastBeat = Date.now(); this.rafAge = Number(hb?.rafAge) || 0;
    if (process.env.COUCHDECK_WATCHDOG_DEBUG) log(`Herzschlag: letztes Bild vor ${this.rafAge} ms`);
  },
  check() {
    const grace = Number(process.env.COUCHDECK_WATCHDOG_GRACE_MS) || 60000;
    if (!win || win.isDestroyed() || Date.now() - this.startedAt < grace) return;
    const silent = Date.now() - this.lastBeat;
    if (silent > 30000) {
      this.reloads = this.reloads.filter((t) => Date.now() - t < 10 * 60000);
      if (this.reloads.length >= 3) { restartSession('Oberfläche hängt wiederholt – Neustart'); return; }
      this.reloads.push(Date.now());
      log(`Selbstheilung: Oberfläche reagiert seit ${Math.round(silent / 1000)} s nicht – lade neu`);
      this.lastBeat = Date.now();
      try { win.webContents.forcefullyCrashRenderer(); } catch { win.webContents.reload(); }
      return;
    }
    // Bild steht? Nur prüfen, wenn kein Film läuft (dann ist mpv vorne und Couchdeck verdeckt)
    if ((!player.active || pip.active) && this.rafAge > 20000) {
      this.stuckChecks += 1;
      if (this.stuckChecks >= 2) { this.stuckChecks = -1000; restartSession(`seit ${Math.round(this.rafAge / 1000)} s kein neues Bild – starte Anzeige neu`); }
    } else this.stuckChecks = 0;
  },
};
setInterval(() => watchdog.check(), 10000);

/** Belegung der Medien: mit StackPilot von dort, sonst direkt aus den eingebundenen Medienordnern. */
async function mediaStorage() {
  if (seerr.managed) {
    const managed = await seerr.managedMedia({ action: 'storage' }).catch(() => null);
    if (managed) return managed;
  }
  return system.mediaStorage();
}

/** Warteschlange mit Titel, Künstler, Album, Dauer und Cover (Jellyfin, in Blöcken, zwischengespeichert). */
const queueMeta = new Map();
async function queueView() {
  const q = musicPlayer.queueInfo();
  const all = [...new Set(q.ids.filter((id) => id && !queueMeta.has(id)))];
  const ndIds = all.filter(isNd);
  if (ndIds.length && profiles.enabled) {
    for (const t of await ndMusic.tracks(ndIds).catch(() => [])) if (t) queueMeta.set(t.id, ndQueueItem(t));
  }
  const missing = all.filter((id) => !isNd(id));
  for (let i = 0; i < missing.length; i += 80) {
    const res = await jf.items({ ids: missing.slice(i, i + 80).join(','), enableTotalRecordCount: false }).catch(() => ({ Items: [] }));
    for (const it of res.Items || []) {
      queueMeta.set(it.Id, { Id: it.Id, Name: it.Name, Type: it.Type, Album: it.Album, AlbumId: it.AlbumId, AlbumArtist: it.AlbumArtist,
        Artists: it.Artists, RunTimeTicks: it.RunTimeTicks, ImageTags: it.ImageTags, AlbumPrimaryImageTag: it.AlbumPrimaryImageTag });
    }
  }
  if (queueMeta.size > 3000) queueMeta.clear();
  return { ...q, items: q.ids.map((id) => (id && queueMeta.get(id)) || { Id: id, Name: id ? '…' : 'YouTube' }) };
}

/** Navidrome-Titel in der Form der Jellyfin-Warteschlange (NdCover → cdcover:// in der Oberfläche). */
function ndQueueItem(t) {
  return { Id: t.id, Name: t.title, Type: 'Audio', Album: t.album, AlbumId: t.albumId, AlbumArtist: t.artist, ArtistId: t.artistId,
    Artists: t.artist ? [t.artist] : [], RunTimeTicks: Math.round((t.duration || 0) * TICKS), NdCover: t.cover, starred: !!t.starred };
}

// ---------- Musik über Navidrome: Hilfen ----------

const ndId = (id) => {
  const s = String(id || '');
  if (!/^nd-[A-Za-z0-9]{1,60}$/.test(s)) throw new Error('Ungültige Musik-ID.');
  return s;
};
const MIX_STATE = path.join(config.DIR, 'musik-mixe.json');

function mixState() {
  try {
    const s = JSON.parse(require('fs').readFileSync(MIX_STATE, 'utf8'));
    const me = profiles.active()?.user;
    return { at: s.at || null, profile: (me && s.profiles?.[me]) || null };
  } catch { return null; }
}

function ndStatus() {
  const s = config.get().navidrome || {};
  const active = profiles.active();
  return {
    configured: !!profiles.url, enabled: profiles.enabled, profiles: profiles.publicList(),
    active: active ? { id: active.id, name: active.name, isAdmin: !!active.isAdmin } : null,
    hasAdmin: profiles.list().some((p) => p.isAdmin), dailyMixes: s.dailyMixes !== false,
    lyricsOnline: config.get().music?.lyricsOnline !== false, mixes: mixState(), mixesRunning: !!mixRun,
  };
}
function publishNd() { send('nd', ndStatus()); }

/** Smart-Playlists, Tagesmixe und Freigaben jetzt erneuern (sonst täglich ab 5 Uhr im Hintergrunddienst). */
let mixRun = null;
function runMixes() {
  if (mixRun) return mixRun;
  if (!profiles.enabled) return Promise.reject(new Error('Kein Musik-Profil eingerichtet.'));
  publishNd();
  const reuse = (o) => { const p = profiles.list().find((x) => x.user === o.user); return p ? profiles.client(p) : new (require('./navidrome').Navidrome)(o); };
  mixRun = musicMixer.runAll({ settings: { ...config.get().navidrome, url: profiles.url }, makeClient: reuse, log: (m) => log(m) })
    .then((res) => {
      try { require('fs').writeFileSync(MIX_STATE, JSON.stringify(res, null, 2), { mode: 0o600 }); } catch { /* egal */ }
      return res;
    })
    .finally(() => { mixRun = null; publishNd(); send('nd-mixes', {}); });
  return mixRun;
}

/** Radio ab Titel, Album oder Künstler (ohne Startpunkt: zufällig aus aller Musik) – läuft endlos weiter. */
async function startRadio(kind, id) {
  if (jam.active || jam.opening) throw new Error('Bitte die Musik im Jam auswählen.');
  if (!profiles.enabled) throw new Error('Radio braucht ein Musik-Profil (Navidrome).');
  const seed = ['track', 'album', 'artist'].includes(kind) ? { kind, id: ndId(id) } : null;
  const picked = (await ndMusic.radio(seed, { count: 25 })).map((t) => t.id);
  const ids = seed?.kind === 'track' ? [seed.id, ...picked.filter((x) => x !== seed.id)] : picked;
  if (!ids.length) throw new Error('Keine passende Musik gefunden.');
  await musicPlayer.playResolved(ids, 0, { startTicks: 0, radioSeed: seed });
  musicPlayer.setShuffle(false);
  musicPlayer.setRepeat('radio');
  return { count: ids.length };
}

/** Liedtext: Navidrome, sonst LRCLIB (wenn erlaubt). Zwischengespeichert. */
const lyricsCache = new Map();
async function lyricsFor(id) {
  if (lyricsCache.has(id)) return lyricsCache.get(id);
  let out = null; let meta = null;
  if (isNd(id)) {
    out = await ndMusic.nd.lyrics(ndId(id)).catch(() => null);
    if (out) out.source = 'Navidrome';
    meta = (await ndMusic.tracks([id]))[0];
  } else if (/^[0-9a-f]{32}$/i.test(id)) {
    const it = await jf.item(id).catch(() => null);
    if (it) meta = { title: it.Name, artist: (it.Artists || [])[0] || it.AlbumArtist, album: it.Album, duration: it.RunTimeTicks ? it.RunTimeTicks / TICKS : 0 };
  } else throw new Error('Ungültige Musik-ID.');
  if (!out?.lines?.length && meta && config.get().music?.lyricsOnline !== false) {
    out = await lrclib({ title: meta.title, artist: meta.artist, album: meta.album, duration: meta.duration }).catch((e) => { log('Liedtext: ' + e.message); return null; });
  }
  const result = out || { synced: false, lines: [], none: true };
  lyricsCache.set(id, result);
  if (lyricsCache.size > 200) lyricsCache.delete(lyricsCache.keys().next().value);
  return result;
}

/** Wiedergaben des aktiven Profils aus dem Hörprotokoll (nur die eigenen). */
function listensOfActive() {
  const p = profiles.active();
  if (!p) throw new Error('Kein Musik-Profil gewählt.');
  const fs = require('fs');
  const dir = process.env.HOERPROTOKOLL_DIR || path.join(require('os').homedir(), 'hoerprotokoll');
  if (!fs.existsSync(path.join(dir, 'wiedergaben'))) return [];
  const { Store } = require('./hoerprotokoll');
  return [...new Store(dir).listens(String(p.listenUser || p.user).toLowerCase())];
}

/** Playlist „Rückblick …“ aus den meistgehörten Titeln des Zeitraums (in Navidrome gesucht). */
async function reviewPlaylist(year, month) {
  if (!Number.isInteger(year) || (month != null && !(month >= 1 && month <= 12))) throw new Error('Ungültiger Zeitraum.');
  const r = rueckblick.review(listensOfActive(), month ? { year, month } : { year }, { topN: 50 });
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
  const ids = [];
  for (const t of r.topTracks) {
    const found = await ndMusic.nd.search(`${t.artist} ${t.track}`.slice(0, 80), { songs: 8, albums: 0, artists: 0 }).catch(() => ({ tracks: [] }));
    const hit = found.tracks.find((x) => norm(x.title) === norm(t.track)) || found.tracks.find((x) => norm(x.title).startsWith(norm(t.track)));
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
  }
  if (!ids.length) throw new Error('Keiner der Titel wurde in Navidrome gefunden.');
  const label = month ? `${['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][month - 1]} ${year}` : String(year);
  const pl = await ndMusic.nd.createPlaylist(`Rückblick ${label}`, ids);
  return { playlist: pl, count: ids.length, missing: r.topTracks.length - ids.length };
}

/** cdcover://nd/<id>?s=<Größe> → Cover von Navidrome (zwischengespeichert). */
const coverCache = new Map();
async function coverResponse(url) {
  const none = () => new Response(null, { status: 404 });
  try {
    const u = new URL(url);
    const id = decodeURIComponent(u.pathname.replace(/^\//, ''));
    const size = Math.max(40, Math.min(1200, Number(u.searchParams.get('s')) || 300));
    if (u.hostname !== 'nd' || !profiles.enabled) return none();
    const key = `${id}|${size}`;
    let img = coverCache.get(key);
    if (!img) {
      img = await ndMusic.cover(id, size);
      if (!img) return none();
      coverCache.set(key, img);
      if (coverCache.size > 400) coverCache.delete(coverCache.keys().next().value);
    }
    return new Response(img.data, { headers: { 'Content-Type': img.type, 'Cache-Control': 'max-age=86400' } });
  } catch { return none(); }
}

// ---------- Fernsteuerung und Diagnose durch StackPilot (Phase 7.6) ----------

async function connectionChecks() {
  const short = (e) => String(e?.message || e).replace(/https?:\/\/\S+/g, '[Adresse]').slice(0, 160);
  const out = {};
  const t0 = Date.now();
  try {
    await jf.publicInfo();
    out.jellyfin = { ok: true, ms: Date.now() - t0, signedIn: jf.loggedIn, user: jf.cfg.auth?.userName || null };
    if (jf.loggedIn) {
      try { await jf.request('GET', `/Users/${jf.userId}`); } catch (e) { out.jellyfin = { ...out.jellyfin, ok: false, error: 'Anmeldung abgelehnt: ' + short(e) }; }
    }
  } catch (e) { out.jellyfin = { ok: false, error: short(e) }; }
  if (seerr.configured) {
    try { const st = await seerr.status(); out.seerr = { ok: true, user: st.user?.name || null }; } catch (e) { out.seerr = { ok: false, error: short(e) }; }
  } else out.seerr = { ok: false, error: 'Nicht verbunden' };
  out.youtube = { available: !!yt.available };
  out.player = { active: !!playback.active, video: !!player.active, music: !!musicPlayer.active };
  return out;
}
const remote = new Remote({
  dir: config.CONTROL_DIR, system, log, version: app.getVersion(), checks: connectionChecks, jam, mode: headless ? 'headless' : 'ui',
  restart: () => restartSession('Neustart über StackPilot'),
  // Wahl merken, damit sie nach einem Neustart wieder greift (wie in der Oberfläche)
  onSinkChosen: (s) => config.update({ audio: { preferredSink: s.description } }),
});

app.whenReady().then(async () => {
  require('electron').protocol.handle('cdcover', (req) => coverResponse(req.url));
  require('electron').protocol.handle('cdsent', (req) => sentResponse(req.url));
  if (!headless) createWindow();
  else log('Ohne Bild gestartet (nur Musik-Jam)');
  // StackPilot-Steuerordner vorhanden und beschreibbar? Dann Zustand melden und Befehle annehmen.
  if (!windowed) {
    try { require('fs').accessSync(config.CONTROL_DIR, require('fs').constants.W_OK); remote.start(); log('StackPilot-Fernsteuerung aktiv'); } catch { /* ohne StackPilot */ }
  }
  if (!headless) pads.start();
  applyWeb().catch((e) => log('Weboberfläche: ' + e.message));
  if (jf.loggedIn) jf.connectSocket();
  // Streamen vom Mobilgerät (YouTube-App → „Couchdeck“), nur mit Bildschirm und nicht im Entwicklungsmodus
  if (!headless && !windowed) cast.start().catch((e) => log('Cast: ' + e.message));
  await player.ensureMpv().catch((e) => toast('mpv konnte nicht gestartet werden: ' + e.message, 'error'));
  // Laufender Jam von vorhin (Fernseher aus/an, Neustart) oder Startwunsch von StackPilot
  if (!windowed) {
    await jam.restore().catch((e) => log('Jam-Wiederherstellung: ' + e.message));
    if (takeJamStartFlag() && !jam.active) await jam.start().catch((e) => log('Jam-Start: ' + e.message));
  }
  if (headless && !jam.active && !webKeepsAlive()) { log('Kein Jam aktiv – Couchdeck ohne Bild beendet sich'); app.quit(); return; }
  if (headless && !jam.active) log('Ohne Bild für die Weboberfläche');
  // Im Fenster-/Entwicklungsmodus den Standard-Audioausgang des Rechners nicht anfassen
  if (!windowed) {
    // Läuft ein Jam weiter, bleibt seine Lautstärke (keine Startlautstärke)
    // Startlautstärke auf jedem Ausgang, der in dieser Sitzung zum ersten Mal Standard wird – auch wenn
    // WirePlumber ihn selbst wählt (z. B. AirPlay-Lautsprecher, der erst nach dem Start erscheint und
    // mit der zuletzt gemerkten Lautstärke als Standard zurückkommt).
    const watchDefaultSink = () => system.listSinks().then(({ default: def }) => applyStartVolumeOnce(def)).catch(() => {});
    watchDefaultSink();
    setInterval(watchDefaultSink, 3000);
    // Sobald der bevorzugte Ausgang (WiiM) da ist, auch dort die Startlautstärke setzen
    system.applyPreferredSink().then((s) => { if (s) { log('Audioausgang:', s.description); applyStartVolumeOnce(s.name); } });
  }
  // Diagnose: COUCHDECK_SCREENSHOT=/pfad.png speichert nach ein paar Sekunden ein Bild der Oberfläche
  if (process.env.COUCHDECK_SCREENSHOT) {
    setTimeout(async () => {
      const image = await win.webContents.capturePage();
      require('fs').writeFileSync(process.env.COUCHDECK_SCREENSHOT, image.toPNG());
      log('Screenshot gespeichert:', process.env.COUCHDECK_SCREENSHOT);
      if (process.env.COUCHDECK_SCREENSHOT_QUIT) app.quit();
    }, Number(process.env.COUCHDECK_SCREENSHOT_DELAY) || 5000);
  }
  win?.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 3) log('UI-Fehler:', e.message);
  });
});

app.on('window-all-closed', () => app.quit());
let playbackReleased = false;
app.on('before-quit', (event) => {
  // Jam sichern (synchron), bevor irgendetwas endet. Electron beendet sich bei SIGTERM selbst
  // über diesen Weg (der SIGTERM-Handler unten kommt dann nicht zum Zug). Läuft ein Jam, geht er
  // danach weiter (ohne Bild bzw. nach dem nächsten Start) – außer Couchdeck wurde bewusst
  // ausgeschaltet; „Jam beenden“ und „Ausschalten“ haben ihn vorher schon beendet.
  if (jam.active && !jam.frozen) {
    let off = false;
    try { off = require('fs').existsSync(offFlagPath()); } catch { /* egal */ }
    jam.suspend({ keepAlive: !off }).catch(() => {});
  }
  // Läuft noch etwas (Film, Folge, Song): erst an Jellyfin abmelden, dann wirklich beenden.
  // Vorher beendete Jellyfin die Wiedergabe erst beim Verbindungsabbruch, mit der letzten
  // Fortschrittsmeldung (bis zu 10 s alt).
  if (!playbackReleased && playback.active) {
    event.preventDefault();
    playbackReleased = true;
    stopPlaybackForQuit(3000).finally(() => app.quit());
    return;
  }
  playbackReleased = true;
  jam.shutdown().catch(() => {});
  cast.stop().catch(() => {});
  player.shutdown();
  musicPlayer.shutdown();
  pads.stop();
  jf.disconnectSocket();
});
process.on('unhandledRejection', (e) => log('Unbehandelt:', e?.message || e));

// Beenden von außen (z. B. Bildschirm getrennt): Wiedergabe an Jellyfin abmelden, dann schließen
let quitting = false;
process.on('SIGTERM', async () => {
  if (quitting) return;
  quitting = true;
  log('SIGTERM – beende');
  try {
    // Jam sichern, bevor die Wiedergabe endet – außer Couchdeck wurde bewusst ausgeschaltet
    let off = false;
    try { off = require('fs').existsSync(offFlagPath()); } catch { /* egal */ }
    await jam.suspend({ keepAlive: !off }).catch(() => {});
    if (playback.active) await Promise.race([playback.stopAll(), new Promise((r) => setTimeout(r, 3000))]);
  } finally { app.quit(); }
});
