'use strict';
// Wiedergabe über mpv (JSON-IPC). Kümmert sich um Warteschlange, Fortschritts-
// meldungen an Jellyfin, Spur-Zuordnung, Intro/Abspann-Segmente und Autoplay.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const net = require('net');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { TICKS } = require('./jellyfin');
const sound = require('./sound');
const config = require('./config');
const { HlsTrimmer } = require('./hls');
const { ytVariant, langBase } = require('./youtube-tracks');

const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
const socketPath = (role) => path.join(runtimeDir, `couchdeck-mpv-${process.pid}${role === 'music' ? '-musik' : ''}.sock`);
const INPUT_CONF = path.join(__dirname, '..', '..', 'deploy', 'mpv-input.conf');
const OSC_SCRIPT = path.join(__dirname, '..', '..', 'deploy', 'couchdeck_osc.lua');

class Mpv extends EventEmitter {
  /** role: 'video' (Fenster, Bedienleiste) oder 'music' (eigener Prozess ohne Fenster, nur Ton). */
  constructor(role = 'video') {
    super();
    this.role = role;
    this.socket = socketPath(role);
    this.proc = null;
    this.sock = null;
    this.reqId = 0;
    this.pending = new Map();
    this.buf = '';
  }

  async start() {
    if (this.proc) return;
    try { fs.unlinkSync(this.socket); } catch { /* nicht vorhanden */ }
    const p = config.get().player;
    const args = [
      '--idle=yes', '--force-window=no', '--keep-open=no',
      `--input-ipc-server=${this.socket}`,
      '--fullscreen', '--quiet', '--msg-level=all=warn,ytdl_hook=warn', '--term-osd=no', '--term-status-msg=', '--osd-level=1', '--osd-bar=no', // keine zweite (weiße) Fortschrittsleiste
      `--hwdec=${p.hwdec}`, '--vo=gpu', '--ao=pipewire,pulse,alsa',
      '--cache=yes', '--demuxer-max-bytes=300MiB', '--demuxer-readahead-secs=30',
      '--sub-auto=no', '--audio-file-auto=no', '--volume-max=100',
      '--title=Couchdeck Player', '--wayland-app-id=couchdeck-player',
      '--auto-window-resize=no', // Fenstergröße bestimmt Couchdeck/sway (Bild-in-Bild), nicht das Video
      `--input-conf=${INPUT_CONF}`,
      // Keine mpv-Standardtasten: sonst gäbe es eine zweite, eigene mpv-Lautstärke (9/0, Lautstärketasten …)
      '--input-default-bindings=no', '--volume=100',
      '--osc=no', `--script=${OSC_SCRIPT}`, // eigene Bedienleiste statt Standard-OSC
      '--osd-font-size=42', '--osd-duration=2500', '--sub-font-size=46',
      ...(this.extra || []), // z. B. yt-dlp-Einstellungen für YouTube
      ...(p.extraArgs || []),
      // Ohne Bild (Fernseher aus, nur Musik-Jam): kein Videoausgang
      ...(this.headless ? ['--vo=null', '--force-window=no', '--no-fullscreen'] : []),
      // Musik-Player: nie ein Fenster (eingebettete Cover nicht anzeigen), keine Bedienleiste
      ...(this.role === 'music' ? ['--vid=no', '--vo=null', '--force-window=no', '--no-fullscreen', '--osc=no', '--wayland-app-id=couchdeck-musik', '--title=Couchdeck Musik'] : []),
    ];
    if (this.role === 'music') { const i = args.indexOf(`--script=${OSC_SCRIPT}`); if (i >= 0) args.splice(i, 1); }
    // YouTube läuft je Datei über den Couchdeck-Weiterleiter (http-proxy); lokale Adressen nie.
    const env = { ...process.env, no_proxy: '127.0.0.1,localhost,::1', NO_PROXY: '127.0.0.1,localhost,::1' };
    this.proc = spawn('mpv', args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    this.proc.stdout.on('data', (d) => this.emit('log', d.toString().trim()));
    this.proc.stderr.on('data', (d) => this.emit('log', d.toString().trim()));
    this.proc.on('exit', (code) => {
      this.emit('log', `mpv beendet (${code})`);
      this.proc = null;
      this.sock = null;
      for (const { reject } of this.pending.values()) reject(new Error('mpv beendet'));
      this.pending.clear();
      this.emit('exit');
    });
    this.proc.on('error', (e) => this.emit('log', 'mpv-Start fehlgeschlagen: ' + e.message));
    await this.connect();
  }

  async connect() {
    for (let i = 0; i < 50; i++) {
      try {
        await new Promise((resolve, reject) => {
          const s = net.createConnection(this.socket);
          s.once('connect', () => { this.sock = s; resolve(); });
          s.once('error', reject);
        });
        break;
      } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    if (!this.sock) throw new Error('mpv-IPC nicht erreichbar');
    this.sock.setEncoding('utf8');
    this.sock.on('data', (chunk) => {
      this.buf += chunk;
      let idx;
      while ((idx = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.request_id && this.pending.has(msg.request_id)) {
          const { resolve, reject } = this.pending.get(msg.request_id);
          this.pending.delete(msg.request_id);
          if (msg.error === 'success') resolve(msg.data); else reject(new Error(msg.error));
        } else if (msg.event) {
          this.emit('event', msg);
        }
      }
    });
  }

  command(...cmd) {
    if (!this.sock) return Promise.reject(new Error('mpv läuft nicht'));
    const id = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sock.write(JSON.stringify({ command: cmd, request_id: id }) + '\n');
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('mpv-Timeout')); }
      }, 10000);
    });
  }

  set(prop, value) { return this.command('set_property', prop, value); }
  get(prop) { return this.command('get_property', prop); }
  observe(id, prop) { return this.command('observe_property', id, prop); }

  stopProcess() {
    if (this.proc) this.proc.kill('SIGTERM');
  }
}

const { chooseTracks, langOf } = require('./series-prefs');

// Lautheitsangleich für Musik (dynamischer loudnorm, danach wieder 48 kHz – loudnorm rechnet intern mit 192 kHz)
const LEVEL_FILTER = 'loudnorm=I=-18:TP=-2:LRA=11,aresample=48000';

const SKIPPABLE = ['Intro', 'Outro', 'Recap', 'Preview', 'Sponsor', 'SelfPromo', 'Interaction'];

// Abspann und Szene nach dem Abspann aus Kapitelnamen – für Folgen, zu denen Jellyfin keine Segmente kennt.
const CREDITS_CHAPTER = /^(end ?credits|closing credits|credits|outro|ending|abspann|nachspann)$|\((end )?credits\)$/i;
const POST_CHAPTER = /(post|mid|after)[- ]?credits?|stinger|nach dem abspann/i;

/** { outro: Segment (Type Outro) oder null, postAt: Sekunde der Szene nach dem Abspann oder null } */
function endingFromChapters(chapters, runTicks) {
  const run = Number(runTicks) || 0;
  const ch = (chapters || []).filter((c) => Number.isFinite(c?.StartPositionTicks))
    .sort((a, b) => a.StartPositionTicks - b.StartPositionTicks);
  let outro = null; let postAt = null;
  if (!run) return { outro, postAt };
  ch.forEach((c, i) => {
    const name = String(c.Name || '').trim();
    const end = Math.min(ch[i + 1]?.StartPositionTicks ?? run, run);
    if (!outro && c.StartPositionTicks > run * 0.5 && end > c.StartPositionTicks && CREDITS_CHAPTER.test(name)) {
      outro = { Id: 'kapitel-abspann', Type: 'Outro', StartTicks: c.StartPositionTicks, EndTicks: end };
    } else if (outro && postAt == null && POST_CHAPTER.test(name)) {
      postAt = c.StartPositionTicks / 10_000_000;
    }
  });
  return { outro, postAt };
}
// Vorspann aus Kapitelnamen (in Max' Bibliothek: „Opening Credits“, „Opening Theme“, „Intro“, „Title Sequence“).
const INTRO_CHAPTER = /^(intro|opening|opening credits|opening theme|opening titles|opening sequence|title sequence|main titles?|theme song|vorspann|titelsequenz)$/i;

/** Intro-Segmente aus Kapiteln: Name passt, in den ersten 60 % der Folge, 5 s bis 4 min lang. */
function introsFromChapters(chapters, runTicks) {
  const run = Number(runTicks) || 0;
  if (!run) return [];
  const ch = (chapters || []).filter((c) => Number.isFinite(c?.StartPositionTicks))
    .sort((a, b) => a.StartPositionTicks - b.StartPositionTicks);
  const out = [];
  ch.forEach((c, i) => {
    const end = Math.min(ch[i + 1]?.StartPositionTicks ?? run, run);
    const len = (end - c.StartPositionTicks) / 10_000_000;
    if (INTRO_CHAPTER.test(String(c.Name || '').trim()) && c.StartPositionTicks < run * 0.6 && len >= 5 && len <= 240) {
      out.push({ Id: `kapitel-intro-${out.length}`, Type: 'Intro', StartTicks: c.StartPositionTicks, EndTicks: end });
    }
  });
  return out;
}

const SEGMENT_LABELS = {
  Intro: 'Intro', Outro: 'Abspann', Recap: 'Rückblick', Preview: 'Vorschau',
  Sponsor: 'Werbung', SelfPromo: 'Eigenwerbung', Interaction: 'Abo-Aufruf',
};

const OBSERVED = ['time-pos', 'pause', 'duration', 'volume', 'mute', 'aid', 'sid', 'idle-active'];

/** Fisher-Yates (gleichmäßig gemischt). */
function shuffleList(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

class Player extends EventEmitter {
  /** role: 'video' (Filme, Serien, YouTube) oder 'music' – zwei Player, von playback.js abgestimmt. */
  constructor(jf, yt = null, { role = 'video' } = {}) {
    super();
    this.jf = jf;
    this.yt = yt;
    this.role = role;
    this.held = false; // pausiert, weil der andere Player hörbar ist
    this.mpv = new Mpv(role);
    this.mpv.on('log', (l) => this.emit('log', l));
    this.mpv.on('event', (e) => this.onEvent(e));
    this.mpv.on('exit', () => {
      this.state.idle = null; // beendeter Prozess spielt nichts mehr
      this.soundKey = null; // neuer mpv-Prozess hat keine Filter mehr
      this.levelKey = null;
      if (this.mpvRestarting) return; // gewollter Neustart (restartMpv)
      if (this.current) this.finish('error');
      // Neustart mit wachsender Pause, damit ein fehlendes mpv nicht im Sekundentakt neu versucht wird
      this.restarts = (this.restarts || 0) + 1;
      const delay = Math.min(60000, 2000 * 2 ** Math.min(this.restarts, 5));
      setTimeout(() => this.ensureMpv().then(() => { this.restarts = 0; }).catch(() => {}), delay);
    });
    this.queue = [];
    this.index = 0;
    this.current = null; // { item, info, audioMap, subMap, segments, ... }
    this.state = { pos: 0, paused: false, duration: 0, volume: 100, mute: false, aid: null, sid: null };
    this.progressTimer = null;
    this.ready = false;
    this.hls = new HlsTrimmer(); // gekürzte YouTube-Playlists (Start/Sprung tief im Video)
  }

  get active() { return !!this.current; }

  async ensureMpv() {
    if (this.mpv.proc && this.mpv.sock) return;
    this.mpv.extra = this.yt ? await this.yt.mpvArgs().catch(() => []) : [];
    await this.mpv.start();
    for (const [i, prop] of OBSERVED.entries()) await this.mpv.observe(i + 1, prop);
    this.ready = true;
  }

  /**
   * mpv-Prozess frisch starten. Hängt ein YouTube-HLS-Stream (ffmpeg), bleiben die hängenden
   * Verbindungen bzw. der Decoder im Prozess zurück – danach blieb bei jedem weiteren Video das
   * Bild schwarz, obwohl der Ton lief. Ein neuer Prozess startet sauber (~0,3 s).
   */
  async restartMpv(reason) {
    this.emit('log', `mpv wird neu gestartet (${reason})`);
    this.mpvTainted = false;
    const proc = this.mpv.proc;
    if (proc) {
      this.mpvRestarting = true;
      const gone = new Promise((r) => proc.once('exit', r));
      proc.kill('SIGTERM');
      const hard = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* schon weg */ } }, 3000);
      await gone;
      clearTimeout(hard);
      this.mpvRestarting = false;
    }
    this.soundKey = null;
    await this.ensureMpv();
  }

  // ---------- Steuerung von außen ----------

  /** Spielt eine Liste von Item-IDs ab (aus der Oberfläche oder per Fernstart). */
  async playItems(ids, { startIndex = 0, startTicks, audioIndex, subtitleIndex, mediaSourceId } = {}) {
    if (!ids?.length) return;
    // Ordner/Serien/Staffeln zu abspielbaren Items auflösen
    const resolved = [];
    for (const id of ids) resolved.push(...(await this.expand(id)));
    if (!resolved.length) throw new Error('Nichts Abspielbares gefunden');
    await this.playResolved(resolved, startIndex, { startTicks, audioIndex, subtitleIndex, mediaSourceId });
  }

  async playResolved(resolved, startIndex, opts) {
    await this.beforePlay?.(); // anderen Player gleich anhalten (playback.js), nicht erst nach dem Laden
    if (this.current || this.loading) await this.stop({ silent: true });
    this.order = null; // Reihenfolge vor dem Mischen
    this.radioIds = new Set(); // „offen gemischt“ angehängte Titel
    this.radioSeed = opts?.radioSeed || null; // Radio ab Titel/Album/Künstler (Navidrome)
    this.queue = resolved;
    this.queued = 0;
    this.index = Math.min(startIndex, resolved.length - 1);
    try { await this.playCurrent(opts); }
    catch (e) { this.setLoading(false); throw e; }
  }

  /**
   * Eingereihte Titel (wie bei Spotify): sie stehen als „Warteschlange“ direkt nach dem laufenden Titel und
   * kommen vor dem Rest des Albums/der Liste. next = ganz vorn in die Warteschlange, sonst an ihr Ende.
   * this.queued zählt sie (Positionen index+1 … index+queued).
   */
  enqueue(ids, next) {
    if (!this.current) return this.playItems(ids);
    const queued = this.queued || 0;
    this.queue.splice(this.index + 1 + (next ? 0 : queued), 0, ...ids);
    this.queued = queued + ids.length;
    if (this.order) this.order.push(...ids);
    this.osd(next ? 'Wird als Nächstes gespielt' : 'In der Warteschlange');
    this.emit('queue');
  }

  /** Zum Titel i wechseln; die Warteschlange (eingereihte Titel) wandert mit. */
  goTo(i) {
    const d = i - this.index;
    if (d > 0) this.queued = Math.max(0, (this.queued || 0) - d);
    else if (d < 0 && this.queued) this.queued -= d; // zurück: die Warteschlange bleibt vor dem Rest
    this.index = i;
  }

  // ---------- Musik: Warteschlange, Mischen, Wiederholen ----------
  // Gilt nur für Musik, die Couchdeck selbst abspielt. Im Musik-Jam bestimmt der Jam die Reihenfolge.

  musicMode() {
    const m = config.get().music || {};
    return { shuffle: !!m.shuffle, repeat: ['off', 'one', 'all', 'radio'].includes(m.repeat) ? m.repeat : 'off' };
  }

  ownsMusic() { return this.current?.item?.Type === 'Audio' && !this.queueOwner?.(); }

  /** Mischen an/aus: der laufende Titel bleibt, die übrigen werden gemischt bzw. wieder geordnet. */
  setShuffle(on) {
    config.update({ music: { shuffle: !!on } });
    if (!this.ownsMusic() || this.queue.length < 2) { this.emit('queue'); return this.queueInfo(); }
    const cur = this.queue[this.index];
    const q = this.queued || 0;
    const waiting = this.queue.slice(this.index + 1, this.index + 1 + q); // Warteschlange bleibt vorn, ungemischt
    if (on) {
      this.order = [...this.queue];
      const rest = this.queue.filter((_, i) => i !== this.index && !(i > this.index && i <= this.index + q));
      this.queue = [cur, ...waiting, ...shuffleList(rest)];
      this.index = 0;
    } else if (this.order) {
      const extra = this.queue.filter((id) => !this.order.includes(id)); // inzwischen angehängt
      const rest = [...this.order, ...extra];
      for (const id of waiting) { const k = rest.lastIndexOf(id); if (k >= 0) rest.splice(k, 1); }
      this.index = Math.max(0, rest.indexOf(cur));
      rest.splice(this.index + 1, 0, ...waiting);
      this.queue = rest;
      this.order = null;
    }
    this.emit('queue');
    return this.queueInfo();
  }

  setRepeat(mode) {
    if (!['off', 'one', 'all', 'radio'].includes(mode)) throw new Error('Unbekannte Wiederholung');
    config.update({ music: { repeat: mode } });
    if (mode === 'radio' && this.ownsMusic()) this.fillRadio(3).catch(() => {});
    if (mode !== 'radio' && this.radioIds?.size) {
      // „Offen gemischt“ aus: noch nicht gespielte Zufallstitel wieder herausnehmen
      const ahead = (id, i) => i > this.index + (this.queued || 0) && this.radioIds.has(id);
      this.queue = this.queue.filter((id, i) => !ahead(id, i));
      if (this.order) this.order = this.order.filter((id) => this.queue.includes(id));
    }
    this.emit('queue');
    return this.queueInfo();
  }

  /**
   * „Offen gemischt“: zufällige Titel aus der ganzen Musik anhängen, so dass immer mindestens `min`
   * davon nach dem laufenden Titel stehen (als Vorschau „Danach“ in der Warteschlange sichtbar).
   */
  async fillRadio(min = 3) {
    this.radioIds ||= new Set();
    const ahead = this.queue.slice(this.index + 1).filter((id) => this.radioIds.has(id)).length;
    if (ahead >= min || this.radioFilling) return 0;
    this.radioFilling = true;
    try {
      const have = new Set(this.queue.filter((x) => typeof x === 'string'));
      // Navidrome: Radio ab Startpunkt (radioSeed) bzw. zufällig; Jellyfin: zufällig aus aller Musik
      const fromSource = this.radioSource ? await this.radioSource({ seed: this.radioSeed || null, exclude: have, count: 25 }) : null;
      const ids = (fromSource || ((await this.jf.items({ recursive: true, includeItemTypes: 'Audio', sortBy: 'Random', limit: 25, enableImages: false })).Items || [])
        .map((it) => it.Id)).filter((id) => id && !have.has(id));
      this.radioIds ||= new Set();
      for (const id of ids) this.radioIds.add(id);
      this.queue.push(...ids);
      if (this.order) this.order.push(...ids);
      if (ids.length) this.emit('queue');
      return ids.length;
    } finally { this.radioFilling = false; }
  }

  /** Nächster Musiktitel nach Modus; -1 = Ende. manual: ⏭ gedrückt (dann kein „Titel wiederholen“). */
  async musicNextIndex(manual) {
    const m = this.musicMode();
    if (!manual && m.repeat === 'one') return this.index;
    if (this.index + 1 < this.queue.length) return this.index + 1;
    if (m.repeat === 'all' && this.queue.length) {
      if (m.shuffle && this.queue.length > 2) { // neue Runde, neu gemischt (nicht derselbe Titel zweimal hintereinander)
        const last = this.queue[this.index];
        const rest = shuffleList(this.queue.filter((_, i) => i !== this.index));
        this.queue = [...rest, last];
        this.emit('queue');
      }
      return 0;
    }
    if (m.repeat === 'radio' && (await this.fillRadio(1))) return this.index + 1;
    return -1;
  }

  /** Warteschlange für die Anzeige (nur IDs; Titel/Cover ergänzt der Hauptprozess). */
  queueInfo() {
    const m = this.musicMode();
    return {
      active: this.current?.item?.Type === 'Audio', owner: this.queueOwner?.() || null, index: this.index, queued: this.queued || 0,
      ids: this.queue.map((x) => (typeof x === 'string' ? x : null)), radio: [...(this.radioIds || [])],
      shuffle: m.shuffle, repeat: m.repeat,
    };
  }

  /** In der Warteschlange springen. */
  async jumpTo(i) {
    if (!this.ownsMusic() || !Number.isInteger(i) || i < 0 || i >= this.queue.length) throw new Error('Titel nicht in der Warteschlange');
    if (i === this.index) return this.seekAbsolute(0);
    await this.finishForSwitch();
    this.goTo(i);
    await this.playCurrent({ startTicks: 0 });
  }

  /** Titel aus der Warteschlange nehmen (der laufende: weiter zum nächsten). */
  async removeAt(i) {
    if (!this.ownsMusic() || !Number.isInteger(i) || i < 0 || i >= this.queue.length) throw new Error('Titel nicht in der Warteschlange');
    if (i === this.index) return this.next();
    const [id] = this.queue.splice(i, 1);
    if (i > this.index && i <= this.index + (this.queued || 0)) this.queued -= 1;
    if (i < this.index) this.index -= 1;
    if (this.order) { const k = this.order.indexOf(id); if (k >= 0) this.order.splice(k, 1); }
    this.radioIds?.delete(id);
    this.emit('queue');
    return this.queueInfo();
  }

  async expand(id) {
    if (typeof id === 'string' && id.startsWith('nd-')) return [id]; // Navidrome-Titel
    const item = await this.jf.item(id);
    if (['Series', 'Season', 'BoxSet', 'Folder', 'MusicAlbum', 'Playlist'].includes(item.Type)) {
      const res = await this.jf.items({
        parentId: id, recursive: true, isFolder: false, mediaTypes: 'Video,Audio',
        sortBy: item.Type === 'BoxSet' ? 'ProductionYear,SortName' : 'ParentIndexNumber,IndexNumber,SortName',
      });
      return (res.Items || []).map((i) => i.Id);
    }
    return [id];
  }

  /** YouTube-Videos abspielen (Liste aus Suche, Kanal oder Playlist). */
  async playYouTube(entries, startIndex = 0) {
    if (!entries?.length) return;
    await this.beforePlay?.();
    if (this.current) await this.stop({ silent: true });
    this.queue = entries.map((e) => ({ yt: true, ...e }));
    this.queued = 0;
    this.index = Math.min(startIndex, this.queue.length - 1);
    await this.playCurrent();
  }

  async playYtCurrent(entry, { start = null, recoveries = 0, pick = null } = {}) {
    const t0 = Date.now();
    await this.ensureMpv();
    // SponsorBlock parallel abfragen – nicht auf die Antwort warten
    const segP = this.yt.sponsorSegments(entry.id).catch(() => []);
    this.current = {
      yt: true,
      item: { Id: entry.id, Name: entry.title, Type: 'YouTube', channel: entry.channel },
      entry, info: null, audioMap: new Map(), subMap: new Map(), segments: [],
      audioIndex: null, subtitleIndex: -1, started: false, skippedSegments: new Set(), endReason: null,
      recoveries, pick, // pick: im Player gewählte Tonspur/Auflösung (nur dieses Video)
    };
    const cur = this.current;
    segP.then((segs) => { if (this.current === cur) cur.segments = segs; });
    this.state.pos = 0;
    const t = this.title(cur.item);
    await this.mpv.set('http-header-fields', []).catch(() => {});
    // Weiterschauen: an der gemerkten Stelle fortsetzen
    const resume = start != null ? Math.floor(start) : this.yt.resumePosition(entry.id);
    // Schneller Weg: vorab ermittelte direkte Stream-Adressen; sonst wie bisher über den ytdl-Hook
    const gen = this.loadGen;
    let resolveError = null;
    const direct = ytVariant(await this.yt.resolve(entry).catch((e) => { resolveError = e; return null; }), pick);
    if (this.current !== cur || gen !== this.loadGen) return; // inzwischen abgebrochen oder etwas anderes gestartet
    if (resolveError && (resolveError.code === 'YOUTUBE_BOT_CHECK' || /sign in/i.test(resolveError.message))) {
      const botCheck = resolveError.code === 'YOUTUBE_BOT_CHECK';
      this.emit('log', botCheck ? 'YouTube: Bot-Prüfung mit Anmeldeaufforderung.' : 'YouTube: Anmeldung erforderlich.');
      await this.finish('error');
      if (botCheck) this.emit('youtube-bot-check', entry.id, entry);
      else this.emit('error', 'YouTube verlangt für diesen Abruf eine Anmeldung.');
      return;
    }
    // YouTube-HLS: keine Verbindungs-Wiederverwendung – YouTube verteilt Segmente auf wechselnde
    // Server; mit Keepalive scheiterten auf medienserver 71 Segmente pro Minute (kein Ton bzw.
    // "no audio or video data played"), ohne: 0.
    cur.titleOpts = `force-media-title=%${Buffer.byteLength(t)}%${t},demuxer-lavf-o=%17%http_persistent=0`;
    if (direct?.video) {
      cur.direct = direct;
      // Segmentliste holen → Start/Sprünge über gekürzte Playlists (siehe hls.js)
      cur.trim = await this.ytPrepare(direct);
      if (this.current !== cur || gen !== this.loadGen) return;
      cur.fullDuration = cur.trim?.total || direct.duration || 0;
      if (cur.fullDuration) { this.state.duration = cur.fullDuration; this.osc('duration', cur.fullDuration); }
      const [url, opts] = this.ytLoadArgs(cur, resume);
      await this.mpv.command('loadfile', url, 'replace', opts);
    } else {
      const opts = cur.titleOpts + (resume ? `,start=${resume}` : '');
      await this.mpv.set('ytdl-format', this.yt.formatString()).catch(() => {});
      // Gleicher Abrufweg wie sonst (IPv4/IPv6/VPN) und ggf. die Anmeldung in Couchdeck
      const route = this.yt.currentRoute();
      const raw = await this.yt.ytdlRawOptions(route).catch(() => '');
      if (raw) await this.mpv.set('ytdl-raw-options', raw).catch(() => {});
      const proxy = route ? this.yt.routes.url(route) : '';
      await this.mpv.command('loadfile', entry.url, 'replace', opts + (proxy ? `,http-proxy=%${Buffer.byteLength(proxy)}%${proxy}` : ''));
    }
    this.emit('log', `YouTube: Adressen ${direct?.video ? (cur.trim ? 'direkt, gekürzte Playlist' : 'direkt') : 'über ytdl-Hook'} nach ${Date.now() - t0} ms${resume ? `, Start bei ${resume} s` : ''}`);
    // Sicherheitsnetz: Bei sehr langen Videos hängt der Start tief im Video in ffmpeg manchmal.
    // Kommt beim Fortsetzen nach 20 s kein Bild, von vorn starten statt ewig zu warten.
    // Neustart von mpv + frische Adressen statt nur neu laden: der hängende Stream blockiert sonst
    // auch alle weiteren Videos.
    if (direct?.video) {
      cur.startTimer = setTimeout(() => {
        if (this.current !== cur || !this.loading) return;
        if (resume) this.emit('notice', 'Fortsetzen klappt bei diesem Video gerade nicht – es startet von vorn.');
        this.ytRecover(cur, resume ? `Fortsetzen bei ${resume} s hängt` : 'Start hängt', 0);
      }, 20000);
    }
    this.startYtHealth(cur);
    if (resume) this.osd(`Fortgesetzt bei ${Math.floor(resume / 60)}:${String(Math.floor(resume % 60)).padStart(2, '0')}`);
    this.osc('theme', 'yt'); // Bedienleiste in YouTube-Rot
    this.publishYt();
    await this.mpv.set('volume', 100).catch(() => {});
    await this.mpv.set('pause', false).catch(() => {});
    this.yt.addHistory(entry);
    this.emit('started', this.publicState());
    // nächstes Video der Warteschlange schon vorbereiten
    const next = this.queue[this.index + 1];
    if (next && typeof next === 'object' && next.yt) this.yt.prefetch(next, { queued: true });
  }

  async playCurrent(opts = {}) {
    const gen = this.loadGen = (this.loadGen || 0) + 1;
    this.held = false;
    const id = this.queue[this.index];
    this.setLoading(true, id && typeof id === 'object' ? id.title : '');
    if (this.mpvTainted) await this.restartMpv('vorige YouTube-Wiedergabe hing').catch(() => {});
    await this.ensureMpv();
    this.osc('series', ''); // Serienangaben im Menü nur bei Jellyfin-Folgen (werden unten neu gesetzt)
    this.osc('yt', ''); // Tonspuren/Qualität nur bei YouTube
    this.osc('info', ''); // Tafel des vorigen Videos
    // startAt: Startstelle (z. B. vom Mobilgerät übernommen, das gerade bei 3:20 war)
    if (id && typeof id === 'object' && id.yt) return this.playYtCurrent(id, id.startAt != null ? { start: id.startAt } : {});
    if (typeof id === 'string' && id.startsWith('nd-')) return this.playNdCurrent(id, opts, gen);
    const item = await this.jf.item(id);
    const resumeTicks = opts.startTicks ?? (item.UserData?.PlaybackPositionTicks || 0);
    const info = await this.jf.playbackInfo(id, {
      startTicks: resumeTicks, audioIndex: opts.audioIndex,
      subtitleIndex: opts.subtitleIndex, mediaSourceId: opts.mediaSourceId,
    });
    if (gen !== this.loadGen) return; // inzwischen abgebrochen
    const streams = info.source.MediaStreams || [];
    // Jellyfin-Stream-Index -> mpv-Track-ID
    const audioMap = new Map();
    streams.filter((s) => s.Type === 'Audio' && !s.IsExternal).forEach((s, i) => audioMap.set(s.Index, i + 1));
    const subMap = new Map();
    const embeddedSubs = streams.filter((s) => s.Type === 'Subtitle' && !s.IsExternal);
    embeddedSubs.forEach((s, i) => subMap.set(s.Index, i + 1));
    info.externalSubs.forEach((s, i) => subMap.set(s.index, embeddedSubs.length + i + 1));

    let segments = (await this.jf.mediaSegments(id)).Items || [];
    if (gen !== this.loadGen) return;
    const ending = endingFromChapters(item.Chapters, item.RunTimeTicks);
    if (ending.outro && !segments.some((x) => x.Type === 'Outro')) segments = [...segments, ending.outro];
    if (!segments.some((x) => x.Type === 'Intro')) segments = [...segments, ...introsFromChapters(item.Chapters, item.RunTimeTicks)];

    // Spuren: Originalton und Untertitel nach Regel, bei Serien die zuletzt gewählte Sprache (series-prefs.js)
    const seriesId = item.Type === 'Episode' ? item.SeriesId || null : null;
    const prefs = seriesId ? (this.seriesPrefs?.get(seriesId) || {}) : {};
    const playable = streams.filter((s) => (s.Type === 'Audio' && audioMap.has(s.Index)) || (s.Type === 'Subtitle' && subMap.has(s.Index)));
    const picked = chooseTracks(playable, prefs, {
      fallbackAudio: info.source.DefaultAudioStreamIndex, fallbackSub: info.source.DefaultSubtitleStreamIndex ?? -1,
    });

    this.current = {
      item, info, audioMap, subMap, segments, postCreditsAt: ending.postAt,
      audioIndex: opts.audioIndex ?? picked.audioIndex,
      subtitleIndex: opts.subtitleIndex ?? picked.subtitleIndex ?? -1,
      started: false, skippedSegments: new Set(), endReason: null,
      seriesId, seriesName: item.SeriesName || '', prefs,
    };
    this.state.pos = resumeTicks / TICKS;

    // Token zusätzlich als HTTP-Header an mpv geben (Stream + externe Untertitel)
    await this.mpv.set('http-header-fields', [info.authHeader]).catch(() => {});
    const start = resumeTicks > 0 ? `,start=${(resumeTicks / TICKS).toFixed(2)}` : '';
    const aid = audioMap.get(this.current.audioIndex);
    const sid = this.current.subtitleIndex >= 0 ? subMap.get(this.current.subtitleIndex) : null;
    const t = this.title(item);
    const opt = [`force-media-title=%${Buffer.byteLength(t)}%${t}`]; // mpv-Escaping für Sonderzeichen
    if (item.Type === 'Audio') opt.push('vid=no'); // eingebettete Cover dürfen den Mini-Player nicht verdecken
    if (item.Type === 'Audio') await this.applyLevel();
    if (aid) opt.push(`aid=${aid}`);
    opt.push(`sid=${sid || 'no'}`);
    await this.mpv.command('loadfile', info.streamUrl, 'replace', -1, opt.join(',') + start).catch(async () =>
      // ältere mpv-Versionen: Optionen als 3. Parameter
      this.mpv.command('loadfile', info.streamUrl, 'replace', opt.join(',') + start));
    this.osc('theme', item.MediaType === 'Audio' ? 'music' : 'kino'); // Bedienleiste in Bereichsfarbe
    this.osc('duration', 0); // Dauer wieder von mpv
    this.publishSeries();
    for (const s of info.externalSubs) {
      await this.mpv.command('sub-add', s.url, 'auto', s.title || 'Extern', s.lang || '').catch(() => {});
    }
    if (sid) await this.mpv.set('sid', sid).catch(() => {});
    else await this.mpv.set('sid', 'no').catch(() => {});
    // mpv-interne Lautstärke immer 100 % – geregelt wird nur die Systemlautstärke
    await this.mpv.set('volume', 100).catch(() => {});
    await this.mpv.set('mute', false).catch(() => {});
    await this.mpv.set('pause', false).catch(() => {});
    this.emit('started', this.publicState());
  }

  /**
   * Navidrome-Titel abspielen (Musik-Player mit Profil): Stream direkt von Navidrome, Wiedergabe dort
   * melden (zählt für das Profil und geht über ListenBrainz ins Hörprotokoll).
   */
  async playNdCurrent(id, opts = {}, gen = this.loadGen) {
    const nd = this.navidrome?.();
    if (!nd) throw new Error('Navidrome ist nicht eingerichtet.');
    const meta = (await this.trackMeta?.(id).catch(() => null)) || await nd.song(id);
    if (gen !== this.loadGen) return;
    if (!meta?.id) throw new Error('Titel in Navidrome nicht gefunden.');
    const startS = opts.startTicks ? opts.startTicks / TICKS : 0;
    this.current = {
      nd: true, ndClient: nd, meta,
      item: { Id: id, Name: meta.title, Type: 'Audio', MediaType: 'Audio', AlbumId: meta.albumId, Album: meta.album, Artists: meta.artist ? [meta.artist] : [], cover: meta.cover, artist: meta.artist },
      info: null, audioMap: new Map(), subMap: new Map(), segments: [],
      audioIndex: null, subtitleIndex: -1, started: false, skippedSegments: new Set(), endReason: null,
    };
    this.state.pos = startS;
    this.state.duration = meta.duration || 0;
    const t = meta.artist ? `${meta.artist} · ${meta.title}` : meta.title;
    const opt = [`force-media-title=%${Buffer.byteLength(t)}%${t}`, 'vid=no'].join(',') + (startS > 0 ? `,start=${startS.toFixed(2)}` : '');
    const url = nd.streamUrl(id);
    await this.applyLevel();
    await this.mpv.set('http-header-fields', []).catch(() => {});
    await this.mpv.command('loadfile', url, 'replace', -1, opt).catch(async () => this.mpv.command('loadfile', url, 'replace', opt));
    await this.mpv.set('volume', 100).catch(() => {});
    await this.mpv.set('mute', false).catch(() => {});
    await this.mpv.set('pause', false).catch(() => {});
    this.emit('started', this.publicState());
  }

  title(item) {
    if (item.Type === 'YouTube') return item.channel ? `${item.channel} · ${item.Name}` : item.Name;
    if (item.Type === 'Episode') {
      const se = `S${String(item.ParentIndexNumber ?? 0).padStart(2, '0')}E${String(item.IndexNumber ?? 0).padStart(2, '0')}`;
      return `${item.SeriesName} · ${se} · ${item.Name}`;
    }
    return item.ProductionYear ? `${item.Name} (${item.ProductionYear})` : item.Name;
  }

  async stop({ silent } = {}) {
    this.loadGen = (this.loadGen || 0) + 1; // laufende Starts abbrechen
    if (!this.current) { this.setLoading(false); await this.mpv.command('stop').catch(() => {}); return; }
    this.current.endReason = 'stop';
    await this.mpv.command('stop').catch(() => {});
    await this.finish('stop', silent);
  }

  pauseToggle() { return this.mpv.command('cycle', 'pause').catch(() => {}); }

  /**
   * Pausieren, weil der andere Player hörbar wird. Bleibt geladen; Jellyfin bekommt „beendet“ mit der
   * Stelle (Weiterschauen stimmt, nur eine Wiedergabe je Gerät). Weiter geht es mit ⏯ (siehe release).
   */
  async hold() {
    if (!this.current) return;
    const wasHeld = this.held;
    this.held = true;
    await this.setPause(true);
    if (wasHeld) return;
    clearInterval(this.progressTimer);
    if (this.current?.started) await this.report('stopped');
  }

  /** Weiter nach hold(): wieder als laufende Wiedergabe melden. */
  release() {
    if (!this.held) return;
    this.held = false;
    if (!this.current?.started) return;
    this.report('start');
    clearInterval(this.progressTimer);
    this.progressTimer = setInterval(() => this.report('progress'), 10000);
  }
  setPause(p) { return this.mpv.set('pause', p).catch(() => {}); }
  // Spulen ohne mpv-eigene Fortschrittsanzeige – stattdessen kurz die Couchdeck-Leiste zeigen
  /** Relativ spulen; fast = Sprung zum nächsten Schlüsselbild (deutlich schneller als framegenau). */
  seekRelative(s, { fast = false } = {}) {
    if (this.current?.yt && this.current.direct) return this.ytSeekTo((this.current.pendingSeek ?? this.state.pos) + s);
    return this.mpv.command('seek', s, fast ? 'relative+keyframes' : 'relative+exact').then(() => this.osc('show')).catch(() => {});
  }
  seekAbsolute(s) {
    if (this.current?.yt && this.current.direct) return this.ytSeekTo(s);
    return this.mpv.command('seek', s, 'absolute').then(() => this.osc('show')).catch(() => {});
  }

  /**
   * YouTube-Spulen. ffmpeg bleibt bei YouTube-HLS hängen, wenn während der Wiedergabe
   * außerhalb des bereits geladenen Bereichs gesprungen wird (auf medienserver: > 150 s ohne
   * Ergebnis), startet aber direkt an einer Stelle in ~2–3 s. Daher: innerhalb des Puffers
   * normal springen, sonst den Stream an der Zielposition neu laden. Mehrere Spulschritte
   * hintereinander werden zusammengefasst.
   */
  async ytSeekTo(target) {
    const cur = this.current;
    const dur = this.state.duration || cur.direct?.duration || 0;
    target = Math.max(0, dur ? Math.min(target, dur - 3) : target);
    const ranges = (await this.mpv.get('demuxer-cache-state').catch(() => null))?.['seekable-ranges'] || [];
    if (cur.pendingSeek == null && ranges.some((r) => target >= r.start && target <= r.end - 1)) {
      return this.mpv.command('seek', target, 'absolute+exact').then(() => this.osc('show')).catch(() => {});
    }
    cur.pendingSeek = target;
    const hms = (x) => { x = Math.floor(x); const h = Math.floor(x / 3600); const m = Math.floor((x % 3600) / 60); const s2 = x % 60;
      return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s2).padStart(2, '0')}`; };
    this.osd(`→ ${hms(target)}`, 1500);
    clearTimeout(cur.seekTimer);
    cur.seekTimer = setTimeout(async () => {
      if (this.current !== cur) return;
      const to = cur.pendingSeek;
      cur.pendingSeek = null;
      await this.ytReload(cur, to, {
        text: `Springe zu ${hms(to)} …`, why: `Sprung auf ${Math.round(to)} s hängt`,
        notice: 'Dorthin springen klappt gerade nicht – zurück zur alten Stelle.',
      });
    }, 450);
  }

  /** YouTube-Stream an Sekunde `to` neu laden (Spulen außerhalb des Puffers, andere Tonspur/Auflösung). */
  async ytReload(cur, to, { text, why, notice }) {
    cur.endReason = 'switch'; // end-file des alten Streams nicht als Ende werten
    cur.reloading = true;
    cur.didReload = true;
    await this.mpv.set('force-window', 'yes').catch(() => {}); // Fenster bleibt offen (kein Flackern zur Oberfläche)
    const [url, opts] = this.ytLoadArgs(cur, to);
    const from = this.state.pos;
    this.state.pos = to;
    cur.seekStarted = Date.now();
    await this.mpv.command('loadfile', url, 'replace', opts).catch((e) => this.emit('log', 'YouTube-Neuladen: ' + e.message));
    this.osd(text, 3000);
    // Sicherheitsnetz: kommt nach 20 s kein Bild, mpv frisch starten und zurück an die alte Stelle
    const started = cur.seekStarted;
    clearTimeout(cur.seekWatch);
    cur.seekWatch = setTimeout(() => {
      if (this.current !== cur || cur.seekStarted !== started || !cur.reloading) return;
      this.emit('notice', notice);
      this.ytRecover(cur, why, from);
    }, 20000);
  }

  /** Segmentliste holen – über denselben Weg, über den die Adressen abgefragt wurden. */
  ytPrepare(direct) {
    const fetchText = direct.route ? (u, t) => this.yt.routes.fetchText(direct.route, u, t) : null;
    return this.hls.prepare(direct, { fetchText }).catch(() => null);
  }

  /** Tonspuren und Auflösungen des laufenden YouTube-Videos (Player-Menü, Weboberfläche). */
  ytInfo() {
    const d = this.current?.yt ? this.current.direct : null;
    if (!d) return null;
    return {
      audio: (d.audios || []).map((a, i) => ({ index: i + 1, label: a.label, on: a.key === d.audioKey })),
      quality: (d.videos || []).map((v) => ({ index: v.height, label: v.label, on: v.height === d.height })),
    };
  }

  publishYt() {
    const info = this.ytInfo();
    return this.osc('yt', info ? JSON.stringify(info) : '');
  }

  /** Tonspur nach Nummer aus ytInfo(). */
  ytSetAudio(index) {
    const a = this.current?.direct?.audios?.[Number(index) - 1];
    if (!a) return Promise.resolve(false);
    return this.ytSwitch({ audio: a.key }, `Ton: ${a.label}`);
  }

  ytSetQuality(height) {
    const v = this.current?.direct?.videos?.find((x) => x.height === Number(height));
    if (!v) return Promise.resolve(false);
    return this.ytSwitch({ height: v.height }, `Qualität: ${v.label} (nur dieses Video)`);
  }

  /**
   * Tonspur/Auflösung wechseln: an derselben Stelle mit anderen Adressen neu laden. Klappt das nicht,
   * geht es mit der vorherigen Wahl weiter. Gilt nur für das laufende Video.
   */
  async ytSwitch(change, text) {
    const cur = this.current;
    if (!cur?.yt || !cur.direct) return false;
    if (this.loading || cur.reloading || cur.recovering || cur.switching) { this.osd('Einen Moment, das Video lädt noch …'); return false; }
    const pick = { ...(cur.pick || {}), ...change };
    const direct = ytVariant(cur.direct, pick);
    if (direct.video === cur.direct.video && direct.audio === cur.direct.audio) { this.osd(text); return true; }
    cur.switching = true;
    this.osd(`${text} …`, 5000);
    const trim = await this.ytPrepare(direct);
    cur.switching = false;
    if (this.current !== cur || cur.recovering) return false; // inzwischen beendet oder neu gestartet
    if (cur.trim && !trim) { this.osd('Das lässt sich gerade nicht laden – es bleibt, wie es war.', 4000); return false; }
    cur.prevPick = cur.pick;
    cur.hasPrev = true;
    cur.pick = pick; cur.direct = direct; cur.trim = trim;
    this.emit('log', `YouTube: ${text}`);
    this.publishYt();
    this.emit('state', this.publicState());
    if (cur.pendingSeek != null) return true; // gerade gespult: der Sprung lädt schon die neue Wahl
    await this.ytReload(cur, this.state.pos, { text, why: 'Umschalten hängt', notice: 'Umschalten klappt gerade nicht – zurück zur vorherigen Wahl.' });
    return true;
  }
  /**
   * loadfile-Adresse + Optionen für YouTube ab Sekunde `at`. Mit Segmentliste: gekürzte
   * Playlists ab dem Zielsegment (ffmpeg springt nur innerhalb des ersten Segments
   * zuverlässig), absolute Zeitstempel (rebase-start-time=no) → time-pos = echte Position.
   */
  ytLoadArgs(cur, at) {
    const len = (u) => Buffer.byteLength(u);
    let opts = cur.titleOpts + ',ytdl=no';
    // Stream-Adressen gelten nur über den Weg, über den sie abgefragt wurden
    if (cur.direct?.proxy) opts += `,http-proxy=%${len(cur.direct.proxy)}%${cur.direct.proxy}`;
    if (cur.trim) {
      const p = cur.trim.at(at || 0);
      opts += ',rebase-start-time=no';
      if (p.start != null) opts += `,start=${p.start.toFixed(2)}`;
      if (p.audio) opts += `,audio-file=%${len(p.audio)}%${p.audio}`;
      return [p.video, opts];
    }
    if (at) opts += `,start=${Math.floor(at)}`;
    if (cur.direct.audio) opts += `,audio-file=%${len(cur.direct.audio)}%${cur.direct.audio}`;
    return [cur.direct.video, opts];
  }

  /**
   * YouTube-Selbstheilung: mpv neu starten, frische Stream-Adressen holen und an der Stelle `at`
   * weiterspielen. Höchstens zweimal pro Video, dann Fehlermeldung.
   */
  async ytRecover(cur, why, at) {
    if (this.current !== cur || cur.recovering) return;
    const n = (cur.recoveries || 0) + 1;
    this.emit('log', `YouTube: ${why} – starte Player neu (Versuch ${n})`);
    this.yt?.forget(cur.entry);
    this.hls.forget(cur.direct);
    this.clearYtTimers(cur);
    if (n > 2) {
      this.emit('error', 'Dieses YouTube-Video hängt gerade immer wieder. Bitte später nochmal probieren.');
      this.mpvTainted = true;
      await this.finish('error');
      return;
    }
    cur.recovering = true;
    cur.endReason = 'switch';
    this.setLoading(true, cur.entry.title);
    await this.restartMpv(why).catch((e) => this.emit('log', 'mpv-Neustart: ' + e.message));
    if (this.current !== cur) return; // inzwischen abgebrochen
    // Scheitert gerade ein Umschalten, zurück zur Wahl davor
    const pick = cur.hasPrev ? cur.prevPick : cur.pick;
    await this.playYtCurrent(cur.entry, { start: Math.max(0, at || 0), recoveries: n, pick })
      .catch((e) => { this.emit('error', e.message); this.finish('error'); });
  }

  clearYtTimers(cur) {
    if (!cur) return;
    clearTimeout(cur.seekTimer); clearTimeout(cur.seekWatch); clearTimeout(cur.startTimer);
    clearInterval(cur.healthTimer);
  }

  /**
   * Wächter während YouTube-Wiedergabe: läuft der Ton weiter, aber das Bild steht (oder es gibt
   * gar kein Bild), wird nach ~6 s neu gestartet – an der Stelle, an der der Ton gerade ist.
   */
  startYtHealth(cur) {
    clearInterval(cur.healthTimer);
    cur.healthTimer = setInterval(async () => {
      if (this.current !== cur) { clearInterval(cur.healthTimer); return; }
      const props = ['audio-pts', 'time-pos', 'vo-configured', 'pause', 'paused-for-cache', 'avsync'];
      const [apts, tpos, vo, pause, pfc, avsync] = await Promise.all(props.map((p) => this.mpv.get(p).catch(() => null)));
      if (this.current !== cur) return;
      const busy = this.loading || cur.reloading || cur.recovering || cur.pendingSeek != null;
      if (busy || pause || pfc || typeof apts !== 'number') {
        cur.stall = 0; cur.lastA = apts; cur.lastT = tpos; return;
      }
      const da = typeof cur.lastA === 'number' ? apts - cur.lastA : 0;
      const dt = typeof tpos === 'number' && typeof cur.lastT === 'number' ? tpos - cur.lastT : 0;
      cur.lastA = apts; cur.lastT = tpos;
      const audioRuns = da > 1.2; // Prüfung alle 2 s
      const frozen = audioRuns && (vo === false || dt < 0.3 || Math.abs(Number(avsync) || 0) > 3);
      cur.stall = frozen ? (cur.stall || 0) + 1 : 0;
      if (cur.stall >= 3) {
        this.emit('log', `YouTube: Bild steht (vo=${vo}, Δton=${da.toFixed(1)}, Δbild=${dt.toFixed(1)}, avsync=${avsync})`);
        this.emit('notice', 'Bild hing – Player wird neu gestartet …');
        this.ytRecover(cur, 'Bild hängt, Ton läuft', apts);
      }
    }, 2000);
  }

  setVolume(v) { return this.mpv.set('volume', Math.max(0, Math.min(100, v))).catch(() => {}); }
  changeVolume(d) { return this.mpv.command('add', 'volume', d).then(() => this.osd(`Lautstärke ${Math.round(this.state.volume + d)} %`)).catch(() => {}); }
  setMute(m) { return this.mpv.set('mute', m).catch(() => {}); }
  osd(text, ms = 2500) { return this.mpv.command('show-text', text, ms).catch(() => {}); }
  /**
   * Klangprofil anwenden (feste Filterkette, kein dynamisches Nachregeln → kein Pumpen).
   * Die Kanalzahl der Quelle bestimmt, ob der Center (Dialog) einer 5.1-Spur angehoben wird.
   */
  async applySound(profile) {
    this.soundProfile = profile || this.soundProfile;
    const ch = Number(await this.mpv.get('audio-params/channel-count').catch(() => 2)) || 2;
    const graph = sound.buildFilter(this.soundProfile, ch);
    const key = `${graph}`;
    if (key === this.soundKey) { this.osc('sound', this.soundProfile?.name || 'Standard'); return; }
    this.soundKey = key;
    await this.mpv.command('af', 'remove', '@sound').catch(() => {});
    await this.mpv.command('af', 'remove', '@night').catch(() => {}); // alter Nachtmodus
    if (graph) {
      await this.mpv.command('af', 'add', `@sound:lavfi=[${graph}]`)
        .catch((e) => this.emit('log', 'Klangprofil: ' + e.message));
    }
    this.osc('sound', this.soundProfile?.name || 'Standard');
  }

  /**
   * Musik gleich laut (music.levelMatch): Lautheitsangleich nur im Musik-Player – jeder Titel auf etwa
   * −18 LUFS (Bezugswert von ReplayGain 2), auch ohne ReplayGain-Angaben in den Dateien (die haben nur ~20 %).
   */
  async applyLevel(on = !!config.get().music?.levelMatch) {
    if (this.role !== 'music') return;
    const key = on ? 'an' : 'aus';
    if (key === this.levelKey) return;
    this.levelKey = key;
    await this.mpv.command('af', 'remove', '@level').catch(() => {});
    if (on) {
      await this.mpv.command('af', 'add', `@level:lavfi=[${LEVEL_FILTER}]`)
        .catch((e) => { this.levelKey = null; this.emit('log', 'Musik gleich laut: ' + e.message); });
    }
  }

  setAudioDelay(sec) {
    return this.mpv.set('audio-delay', Math.round(sec * 100) / 100).catch(() => {});
  }

  /** Nachricht an die Bedienleiste (couchdeck_osc.lua). */
  osc(...args) { return this.mpv.command('script-message-to', 'couchdeck_osc', ...args.map(String)).catch(() => {}); }

  /** mpv-Spur-ID -> Jellyfin-Index (für Auswahl über die Bedienleiste). */
  setAudioByMpvId(aid) {
    if (!this.current) return;
    if (this.current.yt) return this.mpv.set('aid', Number(aid)).catch(() => {});
    for (const [jf, id] of this.current.audioMap) if (id === Number(aid)) return this.setAudioStream(jf);
  }

  setSubByMpvId(sid) {
    if (!this.current) return;
    if (this.current.yt) return this.mpv.set('sid', sid === 'no' ? 'no' : Number(sid)).catch(() => {});
    if (sid === 'no') return this.setSubtitleStream(-1);
    for (const [jf, id] of this.current.subMap) if (id === Number(sid)) return this.setSubtitleStream(jf);
  }

  async next() {
    if (this.nextHook?.()) return; // Musik-Jam: „Nächster“ = im Jam überspringen
    if (this.index + 1 < this.queue.length) {
      await this.finishForSwitch();
      this.goTo(this.index + 1);
      await this.playCurrent({ startTicks: 0 });
    } else if (this.current?.item.Type === 'Audio') {
      const i = this.ownsMusic() ? await this.musicNextIndex(true) : -1;
      if (i >= 0) { await this.finishForSwitch(); this.goTo(i); await this.playCurrent({ startTicks: 0 }); }
      else this.osd('Letzter Titel');
    } else if (this.current) {
      const nxt = await this.jf.nextEpisode(this.current.item).catch(() => null);
      if (nxt) { await this.finishForSwitch(); this.queue.push(nxt.Id); this.index++; await this.playCurrent({ startTicks: 0 }); }
      else this.osd('Keine weitere Folge');
    }
  }

  async previous() {
    if (this.state.pos > 15 || this.index === 0) return this.seekAbsolute(0);
    await this.finishForSwitch();
    this.goTo(this.index - 1);
    await this.playCurrent({ startTicks: 0 });
  }

  async finishForSwitch() {
    if (!this.current) return;
    this.current.endReason = 'switch';
    this.clearYtTimers(this.current);
    await this.report('stopped');
    this.current = null;
  }

  async setAudioStream(jfIndex) {
    if (!this.current) return;
    const aid = this.current.audioMap.get(jfIndex);
    if (!aid) return;
    this.current.audioIndex = jfIndex;
    await this.mpv.set('aid', aid).catch(() => {});
    this.report('progress');
    const s = this.streamOf(jfIndex);
    if (s) this.rememberSeries({ audio: langOf(s) });
  }

  async setSubtitleStream(jfIndex) {
    if (!this.current) return;
    this.current.subtitleIndex = jfIndex;
    const sid = jfIndex >= 0 ? this.current.subMap.get(jfIndex) : null;
    await this.mpv.set('sid', sid || 'no').catch(() => {});
    this.report('progress');
    const s = jfIndex >= 0 ? this.streamOf(jfIndex) : null;
    if (jfIndex < 0) this.rememberSeries({ sub: 'off' });
    else if (s && langOf(s)) this.rememberSeries({ sub: { lang: langOf(s), forced: !!s.IsForced } });
  }

  streamOf(jfIndex) {
    return (this.current?.info?.source?.MediaStreams || []).find((s) => s.Index === jfIndex) || null;
  }

  /** Wahl für die ganze Serie merken (Ton/Untertitel) – mit einmaligem Hinweis je Folge. */
  rememberSeries(patch) {
    const c = this.current;
    if (!c?.seriesId || !this.seriesPrefs) return;
    if (patch.audio === null) return; // Spur ohne Sprachangabe – nichts zu merken
    c.prefs = this.seriesPrefs.set(c.seriesId, { ...patch, name: c.seriesName || undefined });
    this.publishSeries();
    if (!c.prefNoted) {
      c.prefNoted = true;
      setTimeout(() => this.osd(`Gilt jetzt für alle Folgen${c.seriesName ? ' von ' + c.seriesName : ''}`), 2600);
    }
  }

  /** Einstellung je Serie aus dem Player-Menü: intro ('auto'|'ask'|null), upNext ('end'|null), reset. */
  setSeriesOption(key, value) {
    const c = this.current;
    if (!c?.seriesId || !this.seriesPrefs) return null;
    const patch = key === 'reset-tracks' ? { audio: null, sub: null } : { [key]: value ?? null };
    c.prefs = this.seriesPrefs.set(c.seriesId, { ...patch, name: c.seriesName || undefined });
    if (key === 'upNext' && c.upNext) { c.upNext = null; this.osc('upnext', 'clear'); }
    this.publishSeries();
    return c.prefs;
  }

  /** Effektive Intro-Einstellung: je Serie, sonst global. */
  introAuto(c = this.current) {
    const own = c?.prefs?.intro;
    return own ? own === 'auto' : !!config.get().player.autoSkipIntro;
  }

  /** Serien-Angaben für das Player-Menü (Bedienleiste). */
  publishSeries() {
    const c = this.current;
    if (!c || !c.seriesId) return this.osc('series', '');
    const p = c.prefs || {};
    const tracks = [p.audio ? 'Ton ' + p.audio.toUpperCase() : null,
      p.sub === 'off' ? 'UT aus' : p.sub?.lang ? 'UT ' + p.sub.lang.toUpperCase() + (p.sub.forced ? ' (erzwungen)' : '') : null].filter(Boolean);
    return this.osc('series', JSON.stringify({
      name: c.seriesName || 'Serie',
      intro: this.introAuto(c) ? 'auto' : 'ask', introOwn: !!p.intro,
      upNext: p.upNext === 'end' ? 'end' : 'auto',
      tracks: tracks.join(' · '),
    }));
  }

  async cycle(kind) {
    if (!this.current) return;
    if (this.current.yt) {
      if (kind === 'audio' && this.current.direct) {
        // Taste wechselt nur zwischen Original, Deutsch und Englisch – manche Videos haben über 20 Spuren
        const list = this.current.direct.audios || [];
        if (list.length < 2) return this.osd(list[0]?.lang ? `Nur eine Tonspur: ${list[0].label}` : 'Nur eine Tonspur');
        const quick = list.filter((a) => a.key === this.current.direct.audioKey || a.kind === 'original'
          || (a.kind !== 'descriptive' && ['de', 'en'].includes(langBase(a.lang))));
        if (quick.length < 2) return this.osd('Weitere Tonspuren im Menü');
        const n = quick[(quick.findIndex((a) => a.key === this.current.direct.audioKey) + 1) % quick.length];
        return this.ytSetAudio(list.indexOf(n) + 1);
      }
      const type = kind === 'audio' ? 'audio' : 'sub';
      const count = ((await this.mpv.get('track-list').catch(() => null)) || []).filter((t) => t.type === type).length;
      if (count < (kind === 'audio' ? 2 : 1)) return this.osd(kind === 'audio' ? 'Nur eine Tonspur' : 'Keine Untertitel');
      await this.mpv.command('cycle', kind === 'audio' ? 'aid' : 'sid').catch(() => {});
      return this.osd(kind === 'audio' ? 'Tonspur gewechselt' : 'Untertitel gewechselt');
    }
    const streams = this.current.info.source.MediaStreams || [];
    if (kind === 'audio') {
      const list = streams.filter((s) => s.Type === 'Audio' && this.current.audioMap.has(s.Index));
      if (list.length < 2) return this.osd('Nur eine Tonspur');
      const i = list.findIndex((s) => s.Index === this.current.audioIndex);
      const n = list[(i + 1) % list.length];
      await this.setAudioStream(n.Index);
      this.osd('Ton: ' + (n.DisplayTitle || n.Language || n.Index));
    } else {
      const list = [{ Index: -1, DisplayTitle: 'Aus' },
        ...streams.filter((s) => s.Type === 'Subtitle' && this.current.subMap.has(s.Index))];
      const i = list.findIndex((s) => s.Index === this.current.subtitleIndex);
      const n = list[(i + 1) % list.length];
      await this.setSubtitleStream(n.Index);
      this.osd('Untertitel: ' + (n.DisplayTitle || n.Language || n.Index));
    }
  }

  /** Aktives Intro/Abspann-Segment an der aktuellen Position. */
  activeSegment() {
    if (!this.current) return null;
    const t = this.state.pos * TICKS;
    return this.current.segments.find((s) => SKIPPABLE.includes(s.Type)
      && t >= s.StartTicks && t < s.EndTicks - TICKS) || null;
  }

  skipSegment() {
    const seg = this.activeSegment();
    if (!seg) return false;
    this.current.skippedSegments.add(seg.Id || seg.StartTicks);
    this.osc('skip', 'clear');
    if (seg.Type === 'Outro' && config.get().player.autoplayNext && this.hasNextCandidate() && this.endingOf(this.current).post == null) {
      this.next();
    } else {
      this.seekAbsolute(seg.EndTicks / TICKS);
    }
    return true;
  }

  hasNextCandidate() {
    return this.index + 1 < this.queue.length || (!this.current?.yt && this.current?.item.Type === 'Episode');
  }

  // ---------- mpv-Ereignisse ----------

  onEvent(e) {
    if (e.event === 'property-change') {
      const v = e.data;
      switch (e.name) {
        case 'time-pos':
          if (typeof v === 'number') {
            // Läuft die Zeit, ist das erste Bild da – auch wenn mpv kein playback-restart meldet.
            // Sonst blieb der Ladezustand hängen und Eingaben gingen an die Oberfläche.
            if (this.loading && this.current) {
              if (this.loading.pos == null) this.loading.pos = v;
              else if (v > this.loading.pos + 0.5) {
                this.emit('log', 'Ladeanzeige beendet: Wiedergabe läuft (ohne playback-restart).');
                this.setLoading(false);
              }
            }
            this.state.pos = v; this.onTime();
          }
          break;
        case 'idle-active': this.state.idle = !!v; break;
        case 'pause':
          this.state.paused = !!v;
          if (!v && this.held) this.release();
          else if (this.current?.started && !this.held) this.report('progress');
          break;
        case 'duration': this.state.duration = this.current?.fullDuration || v || 0; break;
        case 'volume': this.state.volume = v ?? 100; break;
        case 'mute': this.state.mute = !!v; break;
        case 'aid': this.state.aid = v; break;
        case 'sid': this.state.sid = v; break;
        default: break;
      }
      this.emit('state', this.publicState());
    } else if (e.event === 'audio-reconfig') {
      if (this.current && this.soundProfile) this.applySound().catch(() => {});
    } else if (e.event === 'playback-restart') {
      this.setLoading(false); // erstes Bild ist da
      if (this.current?.reloading) { this.current.reloading = false; this.current.endReason = null; this.current.hasPrev = false; }
    } else if (e.event === 'file-loaded') {
      if (this.current?.reloading) this.osc('show');
      if (this.current?.fullDuration) this.osc('duration', this.current.fullDuration); // nach mpv-Neustart erneut
      if (this.current && !this.current.started) {
        this.current.started = true;
        this.report('start');
        clearInterval(this.progressTimer);
        this.progressTimer = setInterval(() => this.report('progress'), 10000);
      }
    } else if (e.event === 'start-file') {
      // mpv-Eintragsnummer der aktuellen Datei merken (siehe end-file)
      if (this.current && e.playlist_entry_id != null) this.current.mpvEntry = e.playlist_entry_id;
    } else if (e.event === 'end-file') {
      const c = this.current;
      if (!c) return;
      // Bei „loadfile replace“ meldet mpv das Ende der alten Datei erst, wenn die neue Wiedergabe
      // schon eingetragen ist. Ohne diese Prüfung galt das als Stopp der neuen (Überspringen im
      // Jam, nächste Folge per RB).
      if (e.playlist_entry_id != null && c.mpvEntry !== e.playlist_entry_id) return;
      // YouTube: Laden/Neuladen (Fortsetzen, Spulen) gescheitert → mpv neu + frische Adressen.
      // Früher wurde ein Fehler beim Neuladen ignoriert und der Player hing für immer.
      if (c.yt && e.reason === 'error' && !c.recovering && (c.endReason === 'switch' ? c.reloading : true)) {
        this.ytRecover(c, `Laden fehlgeschlagen (${e.file_error || 'unbekannt'})`, this.state.pos);
        return;
      }
      if (c.endReason === 'switch') return;
      if (e.reason === 'eof') this.onEof();
      else if (e.reason === 'error') { this.emit('error', 'Wiedergabe fehlgeschlagen: ' + (e.file_error || 'unbekannt')); this.finish('error'); }
      else if (e.reason === 'quit' || e.reason === 'stop') {
        if (this.current.endReason !== 'stop') this.finish('stop');
      }
    } else if (e.event === 'client-message' && e.args?.[0] === 'couchdeck') {
      this.emit('mpv-key', e.args[1], e.args.slice(2));
    }
  }

  onTime() {
    if (!this.current) return; // mpv meldet noch Zeiten, obwohl die Wiedergabe schon beendet ist
    this.checkUpNext();
    const seg = this.activeSegment();
    const key = seg && (seg.Id || seg.StartTicks);
    // Beim Abspann übernimmt der Countdown zur nächsten Folge
    const upNextHandles = seg?.Type === 'Outro' && this.upNextEnabled() && this.endingOf(this.current).post == null;
    if (seg && !upNextHandles && !this.current.skippedSegments.has(key)) {
      const ytAuto = this.current.yt && this.yt?.settings.sponsorAuto && ['Sponsor', 'SelfPromo', 'Interaction'].includes(seg.Type);
      if ((seg.Type === 'Intro' && this.introAuto()) || ytAuto) {
        this.skipSegment();
        this.osd(`${SEGMENT_LABELS[seg.Type]} übersprungen`);
      } else if (this.current.promptedSegment !== key) {
        this.current.promptedSegment = key;
        const label = SEGMENT_LABELS[seg.Type] || 'Abschnitt';
        this.osc('skip', label); // klickbarer Knopf in der Bedienleiste, A/Enter überspringt
      }
    } else if (this.current.promptedSegment) {
      this.current.promptedSegment = null;
      this.osc('skip', 'clear');
    }
  }

  // ---------- Countdown zur nächsten Folge ----------

  upNextEnabled() {
    const c = this.current;
    return !!c && c.item.Type !== 'Audio' && config.get().player.autoplayNext && !c.upNextDismissed && !c.stopAfter && this.hasNextCandidate();
  }

  /**
   * Wie endet die Folge? outro = Abspann (Jellyfin-Segment oder Kapitel), post = Sekunde einer Szene nach dem
   * Abspann (Kapitel „Post-credits scene“ o. Ä., oder ≥ 5 s Inhalt nach dem Abspann-Segment), sonst null.
   */
  endingOf(c, dur = this.state.duration || 0) {
    if (!c) return { outro: null, post: null };
    const outro = c.segments.find((x) => x.Type === 'Outro' && x.StartTicks / TICKS > dur * 0.5) || null;
    let post = c.postCreditsAt ?? null;
    if (post == null && outro && dur && dur - outro.EndTicks / TICKS >= 5) post = outro.EndTicks / TICKS;
    const scene = post != null; // echte Szene nach dem Abspann (für den Hinweis)
    // Serie auf „Nächste Folge erst am Ende“: Countdown nie im Abspann, Überspringen springt ans Abspann-Ende
    if (post == null && outro && c.prefs?.upNext === 'end') post = outro.EndTicks / TICKS;
    return { outro, post, scene };
  }

  /**
   * Countdown zur nächsten Folge: ab dem Abspann (Segment oder Kapitel); kommt nach dem Abspann noch eine Szene
   * oder ist kein Abspann bekannt, erst ganz am Ende – so wird nichts abgeschnitten.
   */
  checkUpNext() {
    const c = this.current;
    const dur = this.state.duration;
    if (!c || !dur || dur < 120 || !this.upNextEnabled()) {
      if (c?.upNext) { c.upNext = null; this.osc('upnext', 'clear'); }
      return;
    }
    const { outro, post, scene } = this.endingOf(c, dur);
    if (scene && outro && !c.postHinted && this.state.pos >= outro.StartTicks / TICKS && this.state.pos < post) {
      c.postHinted = true;
      this.osd('Nach dem Abspann kommt noch eine Szene');
    }
    const atEnd = dur - config.get().player.upNextSeconds - 1;
    const startAt = outro && post == null && c.prefs?.upNext !== 'end' ? outro.StartTicks / TICKS : atEnd;
    if (this.state.pos < startAt) {
      if (c.upNext) { c.upNext = null; this.osc('upnext', 'clear'); } // zurückgespult
      return;
    }
    if (!c.upNext) {
      c.upNext = { deadline: Date.now() + config.get().player.upNextSeconds * 1000, shown: -1, title: '' };
      this.nextTitle().then((t) => { if (c.upNext) c.upNext.title = t; });
    }
    const left = Math.max(0, Math.ceil((c.upNext.deadline - Date.now()) / 1000));
    if (left !== c.upNext.shown) {
      c.upNext.shown = left;
      this.osc('upnext', left, c.upNext.title || '');
    }
    if (left === 0 && !c.upNext.fired) { c.upNext.fired = true; this.next(); }
  }

  async nextTitle() {
    try {
      const id = this.queue[this.index + 1];
      const it = id ? await this.jf.item(id) : await this.jf.nextEpisode(this.current.item);
      return it ? this.title(it) : '';
    } catch { return ''; }
  }

  get upNextActive() { return !!this.current?.upNext; }

  /** Countdown weg, die Folge läuft zu Ende; danach startet die nächste trotzdem (Wunsch Max). */
  cancelUpNext() {
    if (!this.current) return;
    this.current.upNextDismissed = true;
    this.current.upNext = null;
    this.osc('upnext', 'clear');
    this.osd(this.hasNextCandidate() ? 'Folge läuft zu Ende – danach geht es weiter' : 'Countdown abgebrochen');
  }

  async onEof() {
    const cur = this.current;
    cur.endReason = 'eof';
    this.clearYtTimers(cur);
    if (cur.yt && (cur.recoveries || cur.didReload)) this.mpvTainted = true;
    this.state.pos = this.state.duration || this.state.pos;
    await this.report('stopped');
    if (this.current !== cur) return;
    clearInterval(this.progressTimer);
    const music = cur.item.Type === 'Audio';
    if (music && !this.queueOwner?.() && !cur.stopAfter) {
      const i = await this.musicNextIndex(false);
      if (i >= 0) {
        this.current = null;
        this.goTo(i);
        try { await this.playCurrent({ startTicks: 0 }); return; } catch (err) { this.emit('error', err.message); }
      }
    } else if ((music || config.get().player.autoplayNext) && !cur.stopAfter) {
      let nextId = this.queue[this.index + 1];
      if (!nextId && !music) {
        const nxt = await this.jf.nextEpisode(cur.item).catch(() => null);
        if (nxt) { this.queue.push(nxt.Id); nextId = nxt.Id; }
      }
      if (nextId) {
        this.current = null;
        this.goTo(this.index + 1);
        try { await this.playCurrent({ startTicks: 0 }); return; } catch (err) { this.emit('error', err.message); }
      }
    }
    this.current = null;
    this.setLoading(false);
    this.mpv.set('force-window', 'no').catch(() => {});
    this.emit('ended', { item: cur.item });
  }

  async finish(reason, silent) {
    const cur = this.current;
    if (!cur) return;
    clearInterval(this.progressTimer);
    this.clearYtTimers(cur);
    // YouTube mit Hängern/Abbruch beim Laden/Neuladen: vor dem nächsten Video mpv frisch starten
    if (cur.yt && (reason === 'error' || this.loading || cur.reloading || cur.recoveries || cur.didReload)) this.mpvTainted = true;
    if (!this.held) await this.report('stopped'); // gehalten: schon als beendet gemeldet
    this.held = false;
    this.current = null;
    this.setLoading(false);
    this.mpv.set('force-window', 'no').catch(() => {});
    // Nach einem Fehler darf mpv nicht im Hintergrund weiterladen (sonst kam Minuten später
    // plötzlich Ton). YouTube: hängender Stream → Prozess gleich frisch starten.
    if (reason === 'error') {
      if (cur.yt && this.mpv.proc) this.restartMpv('Fehler bei YouTube-Wiedergabe').catch(() => {});
      else this.mpv.command('stop').catch(() => {});
    }
    if (!silent) this.emit('ended', { item: cur.item, reason });
  }

  /** Lade-Zustand (bis zum ersten Bild) – die Oberfläche zeigt dann eine Ladeanzeige mit Abbrechen. */
  setLoading(on, title = '') {
    if (!!this.loading === !!on) return;
    this.loading = on ? { title, since: Date.now() } : null;
    this.emit('loading', this.loading);
  }

  stateBody() {
    const c = this.current;
    return {
      ItemId: c.item.Id,
      MediaSourceId: c.info.source.Id,
      PlaySessionId: c.info.playSessionId,
      PositionTicks: Math.round(this.state.pos * TICKS),
      IsPaused: this.state.paused,
      IsMuted: this.state.mute,
      VolumeLevel: Math.round(this.state.volume),
      AudioStreamIndex: c.audioIndex,
      SubtitleStreamIndex: c.subtitleIndex,
      PlayMethod: 'DirectPlay',
      CanSeek: true,
      RepeatMode: 'RepeatNone',
      NowPlayingQueue: this.queue.map((id, i) => ({ Id: id, PlaylistItemId: `q${i}` })),
      PlaylistItemId: `q${this.index}`,
    };
  }

  report(kind) {
    if (!this.current) return Promise.resolve();
    if (this.current.nd) {
      // Navidrome: „läuft gerade“ beim Start, „gehört“ ab der Hälfte bzw. 4 Minuten (wie Last.fm/ListenBrainz)
      const c = this.current;
      if (kind === 'start') return c.ndClient.scrobble(c.item.Id, false).catch(() => {});
      if (kind === 'stopped' && !c.ndSubmitted) {
        const heard = this.state.pos || 0; const dur = this.state.duration || c.meta?.duration || 0;
        if (heard >= 240 || (dur && heard >= dur * 0.5)) {
          c.ndSubmitted = true;
          return c.ndClient.scrobble(c.item.Id, true, Date.now() - Math.round(heard * 1000)).catch(() => {});
        }
      }
      return Promise.resolve();
    }
    if (this.current.yt) {
      // YouTube: nichts an Jellyfin melden, aber Position für "Weiterschauen" merken
      if (kind !== 'start' && this.current.started) this.yt.saveProgress(this.current.entry, this.state.pos, this.state.duration);
      return Promise.resolve();
    }
    const body = this.stateBody();
    if (kind === 'start') return this.jf.reportStart(body);
    if (kind === 'stopped') return this.jf.reportStopped(body);
    return this.jf.reportProgress(body);
  }

  publicState() {
    const c = this.current;
    return {
      active: !!c,
      title: c ? this.title(c.item) : null,
      audio: !!c && (c.item.MediaType === 'Audio' || c.item.Type === 'Audio'),
      itemId: c?.item.Id || null,
      albumId: c?.item.AlbumId || null,
      cover: c?.item.cover || null, // Navidrome-Cover-ID (cdcover://)
      artist: c?.item.artist || (c?.item.Artists || []).join(', ') || null,
      source: c ? (c.nd ? 'navidrome' : c.yt ? 'youtube' : 'jellyfin') : null,
      role: this.role,
      held: this.held,
      ...this.state,
    };
  }

  shutdown() {
    clearInterval(this.progressTimer);
    this.mpv.stopProcess();
  }
}

module.exports = { Player, shuffleList, endingFromChapters, introsFromChapters, LEVEL_FILTER };
