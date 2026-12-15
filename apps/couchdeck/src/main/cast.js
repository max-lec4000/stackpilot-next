'use strict';
// YouTube vom Mobilgerät an Couchdeck streamen („Cast“ in der YouTube-App, gleiches WLAN).
// Grundlage: yt-cast-receiver (DIAL + YouTubes Lounge-Protokoll, wie bei Smart-TVs). Abgespielt
// wird mit dem vorhandenen YouTube-Player (yt-dlp/mpv, SponsorBlock, Bot-Ausweg).
// Keine YouTube-Empfehlungen: „Als Nächstes“ kommt nur aus der Warteschlange am Mobilgerät, Autoplay aus.
const fs = require('fs');
const http = require('http');

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
/** Pausen bis zum nächsten Versuch, wenn YouTube die Anmeldung ablehnt oder das Internet fehlt (danach alle 6 Stunden). */
const RETRY_MIN = [1, 5, 30, 120, 360];
const STABLE_MS = 10 * 60000; // so lange muss der Empfänger laufen, bis die Pausen wieder von vorn beginnen

/** Ursachenkette eines Fehlers als kurzer Text (die Bibliothek nennt außen nur „Failed to start YouTubeApp“). */
function causeText(e) {
  const out = [];
  for (let c = e; c && out.length < 5; c = c.cause) out.push(c.message || String(c));
  return out.join(' ← ');
}

/** Warteschlange nur aus den vom Mobilgerät gewählten Videos (statt YouTubes „Als Nächstes“). */
function queueNeighbours(target, videoIds) {
  const ids = Array.isArray(videoIds) ? videoIds : [];
  const i = ids.indexOf(target?.id);
  const mk = (id) => (id && ID_RE.test(id) ? { id, client: target.client } : null);
  return { previous: i > 0 ? mk(ids[i - 1]) : null, next: i >= 0 && i + 1 < ids.length ? mk(ids[i + 1]) : null };
}

class CastReceiver {
  /**
   * @param {object} o
   * @param {object} o.player   Couchdeck-Player (playYouTube, setPause, seekAbsolute, stop, state, events)
   * @param {object} o.system   setVolume/getVolume
   * @param {() => object} o.settings  config.cast
   * @param {string} o.dataFile  gemerkte Gerätekennung (damit das Mobilgerät Couchdeck wiedererkennt)
   * @param {() => string|null} o.blocked  Grund, warum gerade nicht gecastet werden darf (z. B. Musik-Jam)
   * @param {(msg: string) => void} o.notify  kurzer Hinweis am TV
   * @param {() => string[]} o.lanAddresses  Adressen im Heimnetz (DIAL nur dort, nicht im Tailnet)
   */
  constructor({ player, system, settings = () => ({}), dataFile, blocked = () => null, notify = () => {}, log = () => {}, lanAddresses = () => [], fetch = globalThis.fetch, load = () => import('yt-cast-receiver'), timers = { set: setTimeout, clear: clearTimeout } }) {
    Object.assign(this, { player, system, settingsFn: settings, dataFile, blocked, notify, log, lanAddresses, fetch, load, timers });
    this.starting = null; // laufender Start (nie zwei gleichzeitig)
    this.run = 0;         // zählt bei jedem stop() hoch: ein Start von davor gilt dann nicht mehr
    this.retries = 0;
    this.retryTimer = null;
    this.receiver = null;
    this.castPlayer = null;
    this.castVideoId = null; // gerade vom Mobilgerät gestartetes Video
    this.pairing = null;
    this.lastError = null;
  }

  get settings() { return { enabled: true, name: 'Couchdeck', port: 8099, ...(this.settingsFn() || {}) }; }

  /** Titel/Kanal über oEmbed (eine kleine Abfrage), damit Couchdeck nicht „YouTube“ anzeigt. */
  async meta(id) {
    try {
      const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
      const r = await this.fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return {};
      const d = await r.json();
      return { title: String(d.title || '').slice(0, 200), channel: String(d.author_name || '').slice(0, 100) };
    } catch { return {}; }
  }

  start() {
    this.starting ||= this.begin().finally(() => { this.starting = null; });
    return this.starting;
  }

  /** Später erneut versuchen, mit wachsenden Pausen (nie dicht hintereinander bei YouTube anfragen). */
  retryLater() {
    this.clearRetry();
    const min = RETRY_MIN[Math.min(this.retries, RETRY_MIN.length - 1)];
    this.retries += 1;
    this.retryTimer = this.timers.set(() => { this.retryTimer = null; this.start().catch((e) => this.log('Cast: ' + e.message)); }, min * 60000);
    this.retryTimer?.unref?.();
    this.log(`Cast: nächster Versuch in ${min} min`);
  }

  clearRetry() { if (this.retryTimer) this.timers.clear(this.retryTimer); this.retryTimer = null; }

  /** Abgelehnte Bildschirm-Kennung vergessen, damit der nächste Versuch eine neue holt. */
  forgetScreens() {
    try {
      const d = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      for (const [k, v] of Object.entries(d)) if (k.startsWith('mdxContext.') && v) { delete v.screenId; delete v.screenIdSecret; }
      fs.writeFileSync(this.dataFile, JSON.stringify(d), { mode: 0o600 });
    } catch { /* noch nichts gemerkt */ }
  }

  async begin() {
    const s = this.settings;
    if (!s.enabled || this.receiver) return this.status();
    this.clearRetry();
    const run = this.run;
    let lib;
    try { lib = await this.load(); } catch (e) {
      this.lastError = 'nicht installiert';
      this.log('Cast: yt-cast-receiver fehlt – Streamen vom Mobilgerät aus (' + e.message + ')');
      return this.status();
    }
    const Lib = lib.default ? lib : { default: lib };
    const { Player, PlaylistRequestHandler, DataStore, Constants } = lib;
    const self = this;

    class CouchdeckCastPlayer extends Player {
      async doPlay(video, position) {
        const why = self.blocked();
        if (why) { self.notify(why); return false; }
        if (!ID_RE.test(video?.id || '')) return false;
        const m = await self.meta(video.id);
        self.castVideoId = video.id;
        const entry = { kind: 'video', id: video.id, url: `https://www.youtube.com/watch?v=${video.id}`, title: m.title || 'YouTube',
          channel: m.channel || '', thumb: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`, cast: true,
          startAt: Number.isFinite(position) && position > 1 ? position : null };
        try { await self.player.playYouTube([entry], 0); return true; } catch (e) { self.log('Cast: ' + e.message); return false; }
      }
      async doPause() { if (!self.ours()) return false; await self.player.setPause(true); return true; }
      async doResume() { if (!self.ours()) return false; await self.player.setPause(false); return true; }
      async doStop() { if (self.ours()) await self.player.stop(); self.castVideoId = null; return true; }
      async doSeek(position) { if (!self.ours()) return false; await self.player.seekAbsolute(position); return true; }
      async doSetVolume(volume) {
        const level = Math.max(0, Math.min(100, Math.round(volume?.level ?? 0)));
        await self.system.setVolume(volume?.muted ? 0 : level);
        return true;
      }
      async doGetVolume() {
        let v = {};
        try { v = (await self.system.getVolume()) || {}; } catch { /* kein Ton */ }
        return { level: Number.isFinite(v.volume) ? v.volume : 0, muted: !!v.mute };
      }
      async doGetPosition() { return self.ours() ? Number(self.player.state?.pos) || 0 : 0; }
      async doGetDuration() { return self.ours() ? Number(self.player.state?.duration) || 0 : 0; }
    }

    class QueueOnlyHandler extends PlaylistRequestHandler {
      async getPreviousNextVideos(target, playlist) { return queueNeighbours(target, playlist.videoIds); }
    }

    class FileStore extends DataStore {
      read() { try { return JSON.parse(fs.readFileSync(self.dataFile, 'utf8')); } catch { return {}; } }
      async set(key, value) {
        const d = this.read(); d[key] = value;
        try { fs.writeFileSync(self.dataFile, JSON.stringify(d), { mode: 0o600 }); } catch { /* egal */ }
      }
      async get(key) { const d = this.read(); return d[key] ?? null; }
    }

    const castPlayer = new CouchdeckCastPlayer();
    const bind = this.lanAddresses().filter(Boolean);
    const options = {
      app: { playlistRequestHandler: new QueueOnlyHandler(), enableAutoplayOnConnect: false },
      dial: { port: s.port, ...(bind.length ? { bindToAddresses: bind } : {}) },
      device: { name: s.name, screenName: s.name, brand: 'Couchdeck', model: 'TV' },
      dataStore: new FileStore(),
      logLevel: Constants?.LOG_LEVELS?.WARN ?? 'warn',
    };
    const receiver = new Lib.default(castPlayer, options);
    receiver.on('senderConnect', (sender) => this.notify(`📱 ${sender?.name || 'Mobilgerät'} verbunden`));
    receiver.on('senderDisconnect', (sender) => this.notify(`📱 ${sender?.name || 'Mobilgerät'} getrennt`));
    receiver.on('error', (e) => this.log('Cast: ' + (e?.message || e)));
    // Verbindung zu YouTube endgültig verloren: Die Bibliothek hat sich beendet, später neu anmelden
    let startedAt = null;
    receiver.on('terminate', (e) => {
      if (this.receiver !== receiver) return;
      this.stopPairing();
      this.receiver = null; this.castPlayer = null; this.castVideoId = null;
      this.lastError = 'Verbindung zu YouTube verloren';
      this.log('Cast: beendet – ' + causeText(e));
      if (Date.now() - startedAt > STABLE_MS) this.retries = 0;
      this.retryLater();
    });
    // Die Bibliothek bindet nur SSDP an die Heimnetz-Adresse; ihren DIAL-Webserver (express) startet sie
    // ohne Adresse – also auf allen Schnittstellen (auch Tailscale). Für diesen einen Start die Adresse
    // mitgeben.
    const origListen = http.Server.prototype.listen;
    if (bind.length) {
      http.Server.prototype.listen = function listen(port, ...rest) {
        if (port === s.port && (typeof rest[0] === 'function' || rest.length === 0)) return origListen.call(this, port, bind[0], ...rest);
        return origListen.call(this, port, ...rest);
      };
    }
    try {
      await receiver.start();
    } catch (e) {
      const why = causeText(e);
      this.log('Cast: Start fehlgeschlagen – ' + why);
      if (run !== this.run) return this.status();
      this.lastError = 'Anmeldung bei YouTube gescheitert';
      if (/Query string test failed/.test(why)) this.forgetScreens();
      this.retryLater();
      return this.status();
    }
    finally { http.Server.prototype.listen = origListen; }
    if (run !== this.run) { await receiver.stop().catch(() => {}); return this.status(); } // inzwischen ausgeschaltet
    startedAt = Date.now();
    this.receiver = receiver;
    this.castPlayer = castPlayer;
    this.lastError = null;
    this.statuses = Constants?.PLAYER_STATUSES || {};
    this.log(`Cast: bereit als „${s.name}“ (DIAL-Port ${s.port}${bind.length ? ', nur ' + bind.join(', ') : ''})`);
    return this.status();
  }

  /** Läuft gerade das vom Mobilgerät gestartete Video? */
  ours() { return !!this.castVideoId && this.player.current?.item?.Id === this.castVideoId; }

  /** Zustandsänderungen am TV (Pause mit dem Controller, Ende, Stopp) ans Mobilgerät melden. */
  onPlayerState(st) {
    if (!this.castPlayer || !this.ours()) return;
    const S = this.statuses;
    const want = st.paused ? S.PAUSED : S.PLAYING;
    if (want && this.castPlayer.status !== want) this.castPlayer.notifyExternalStateChange(want).catch(() => {});
  }

  async onPlayerEnded(ev) {
    if (!this.castPlayer || !this.castVideoId || ev?.item?.Id !== this.castVideoId) return;
    if (!ev.reason) {
      // Video zu Ende: nächstes aus der Warteschlange am Mobilgerät (keine YouTube-Vorschläge)
      try { await this.castPlayer.pause(); await this.castPlayer.next(); } catch (e) { this.log('Cast: ' + e.message); }
    } else {
      this.castVideoId = null;
      this.castPlayer.notifyExternalStateChange(this.statuses.STOPPED).catch(() => {});
    }
  }

  /** „Mit TV-Code verbinden“: Code anzeigen (wird alle 5 Minuten erneuert). */
  pairingCode(onCode) {
    if (!this.receiver) throw new Error('Streamen vom Mobilgerät ist aus');
    this.stopPairing();
    const svc = this.receiver.getPairingCodeRequestService();
    svc.on('response', (code) => onCode(String(code).replace(/(\d{3})(?=\d)/g, '$1 ')));
    svc.on('error', (e) => { this.log('Cast-Code: ' + (e?.message || e)); onCode(null); });
    svc.start();
    this.pairing = svc;
  }

  stopPairing() { try { this.pairing?.stop(); } catch { /* egal */ } this.pairing = null; }

  async stop() {
    this.run += 1;
    this.retries = 0;
    this.lastError = null;
    this.clearRetry();
    this.stopPairing();
    const r = this.receiver; this.receiver = null; this.castPlayer = null; this.castVideoId = null;
    if (r) await r.stop().catch(() => {});
    if (this.starting) await this.starting.catch(() => {});
  }

  status() {
    const s = this.settings;
    return {
      enabled: !!s.enabled, running: !!this.receiver, name: s.name, error: this.lastError,
      senders: this.receiver ? (this.receiver.getConnectedSenders?.() || []).map((x) => x.name || 'Mobilgerät') : [],
    };
  }
}

module.exports = { CastReceiver, queueNeighbours };
