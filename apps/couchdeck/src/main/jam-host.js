'use strict';
// Musik-Jam im Couchdeck-Hauptprozess: verbindet Jam (Warteschlange), Gastserver, Musikquelle,
// Player (mpv) und Systemlautstärke. Unabhängig vom Rechner: gleich auf dem heutigen Server,
// im HexOS-Container (Host-Netz) oder auf einem eigenen Client am Fernseher.
const { EventEmitter } = require('events');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Jam, HOST, JamError } = require('./jam');
const { JamServer } = require('./jam-server');
const { JellyfinMusic } = require('./music-source');

function qrDataUri(text) {
  return new Promise((resolve) => {
    execFile('qrencode', ['-t', 'PNG', '-s', '10', '-m', '2', '-o', '-', text],
      { encoding: 'buffer', timeout: 3000, maxBuffer: 65536 },
      (err, stdout) => resolve(err ? null : 'data:image/png;base64,' + stdout.toString('base64')));
  });
}

class JamHost extends EventEmitter {
  /**
   * @param stateFile Sicherung des laufenden Jams (überdauert Neustarts, z. B. Fernseher aus/an).
   */
  /**
   * @param player      Musik-Player (eigener mpv, siehe playback.js)
   * @param otherActive () => true, solange ein Video hörbar läuft – dann wartet der Jam
   */
  constructor({ jf, player, system, config, log = () => {}, source = null, now = () => Date.now(), stateFile = null, otherActive = () => false }) {
    super();
    Object.assign(this, { jf, player, system, config, log, now, stateFile, otherActive });
    this.frozen = false; // nach suspend(): keine Ereignisse und keine Sicherung mehr
    this.jam = new Jam({ now });
    this.source = source || new JellyfinMusic(jf, { libraries: () => this.settings.libraries || [] });
    this.server = new JamServer({
      jam: this.jam, source: this.source, log,
      host: { setVolume: (v) => this.applyVolume(v), extras: () => this.extras() },
    });
    this.playing = null; // { entryId, trackId } – was der Jam gerade an mpv gegeben hat
    this.failures = 0;
    this.volume = null;
    this.qr = { url: null, image: null };
    this.lastPaused = null;

    this.jam.on('play', (e) => { this.play(e).catch((err) => this.log('Jam: ' + err.message)); });
    this.jam.on('silence', () => {
      if (this.playing && this.player.current?.item.Id === this.playing.trackId) this.player.stop().catch(() => {});
      this.playing = null;
    });
    this.jam.on('changed', () => { this.scheduleSave(); this.emit('changed'); });
    this.jam.on('ended', reason => { this.closing = this.onEnded(reason).catch(() => {}); });

    player.on('started', (s) => { if (!this.frozen) this.onPlayerStarted(s); });
    player.on('ended', (e) => { if (!this.frozen) this.onPlayerEnded(e); });
    player.on('state', (s) => { if (!this.frozen) this.onPlayerState(s); });
    // Solange ein Jam läuft, bestimmt er die Reihenfolge (Mischen/Wiederholen des Players ruhen)
    player.queueOwner = () => (this.jam.active && !this.frozen ? 'jam' : null);
    // ⏭ im Mini-Player, RB oder „Nächster Titel“ aus Jellyfin: im Jam = überspringen
    player.nextHook = () => {
      if (this.frozen || !this.jam.active || !this.isJamPlayback()) return false;
      try { this.jam.skip(HOST); } catch { /* nichts zu überspringen */ }
      return true;
    };
  }

  get settings() { return this.config.get().jam || {}; }
  get active() { return this.jam.active; }

  // ---------- Lebenszyklus ----------

  async start({ fromPlayer = false } = {}) {
    if (this.closing) await this.closing;
    if (this.opening) return this.opening;
    if (this.jam.active) return this.status();
    this.opening = this.startSession(fromPlayer);
    try { return await this.opening; } finally { this.opening = null; }
  }

  async startSession(fromPlayer) {
    const p = this.player;
    const current = p.current;
    const libraryChoice = JSON.stringify(this.settings.libraries || []);
    let tracks = [];
    let ids;
    let skipped = 0;
    if (fromPlayer) {
      if (current?.item.Type !== 'Audio' || !current.started || current.endReason) throw new Error('Der Musiktitel ist noch nicht bereit.');
      ids = p.queue.slice(p.index);
      if (ids.length - 1 > this.jam.limits.queueMax) throw new Error('Der Albumrest ist zu groß für die Jam-Warteschlange.');
      // Nicht freigegebene Titel der Warteschlange überspringen; nur der laufende Titel muss freigegeben sein
      const checked = await this.source.allowedTracks(ids, { lenient: true });
      if (!checked[0]) throw new Error('Der laufende Titel liegt in keiner für den Jam freigegebenen Bibliothek.');
      const left = checked.map((t, i) => (t ? null : ids[i])).filter(Boolean);
      skipped = left.length;
      if (skipped) this.log(`Jam-Übernahme: ${skipped} Titel nicht freigegeben, übersprungen (${left.slice(0, 5).join(', ')}${skipped > 5 ? ' …' : ''})`);
      tracks = checked.filter(Boolean);
    }
    await this.open(() => {
      if (fromPlayer && (p.current !== current || current.endReason || p.queue[p.index] !== current.item.Id ||
        JSON.stringify(p.queue.slice(p.index)) !== JSON.stringify(ids) || JSON.stringify(this.settings.libraries || []) !== libraryChoice)) {
        throw new Error('Die Wiedergabe oder Bibliotheksfreigabe hat sich geändert. Bitte erneut starten.');
      }
      this.jam.start({ volumeLimit: this.settings.volumeLimit ?? 70, playingTracks: tracks });
      if (fromPlayer) {
        p.queue = [current.item.Id];
        p.index = 0; p.queued = 0;
        this.playing = { entryId: this.jam.current.id, trackId: current.item.Id };
      }
    });
    this.log(`Jam gestartet (Port ${this.server.port})`);
    this.emit('changed');
    return skipped ? { ...this.status(), skipped } : this.status();
  }

  /** Gastserver und Zeitgeber für einen (neuen oder wiederhergestellten) Jam starten. */
  async open(onListening) {
    const port = Number.isInteger(this.settings.port) ? this.settings.port : 8765;
    try {
      await this.server.start(port);
      onListening?.();
    } catch (e) {
      await this.server.stop().catch(() => {});
      this.jam.reset();
      this.clearSaved();
      this.emit('changed');
      throw new Error(e.code === 'EADDRINUSE'
        ? `Port ${port} ist schon belegt – in den Einstellungen einen anderen wählen.`
        : 'Jam konnte nicht starten: ' + e.message);
    }
    this.frozen = false;
    this.failures = 0;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 10_000);
    this.timer.unref?.();
    await this.refreshVolume();
    await this.refreshQr();
    this.saveNow();
  }

  /**
   * Gesicherten Jam fortsetzen (nach Neustart, Wechsel zwischen Fernseher und „ohne Bild“).
   * Lief gerade ein Song, geht er an der gesicherten Stelle weiter. Liefert true, wenn ein Jam lief.
   */
  async restore() {
    if (this.jam.active || !this.stateFile) return false;
    let data = null;
    try { data = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch { return false; }
    if (!data?.keepAlive || !this.jam.load(data.jam)) { this.clearSaved(); return false; }
    await this.open();
    const pos = Number.isFinite(data.position) ? Math.max(0, data.position - 2) : 0; // 2 s Überlappung
    this.log(`Jam fortgesetzt (${this.jam.queue.length} in der Warteschlange${this.jam.current ? `, „${this.jam.current.track.title}“ ab ${Math.round(pos)} s` : ''})`);
    if (this.jam.current && ['playing', 'interrupted'].includes(this.jam.mode)) {
      this.jam.mode = 'playing';
      await this.play(this.jam.current, pos);
    }
    this.emit('changed');
    return true;
  }

  /**
   * Vor dem Beenden von Couchdeck: Stand sichern und den Jam einfrieren (Ereignisse des Players
   * beim Herunterfahren ändern ihn nicht mehr). keepAlive=false beendet ihn dauerhaft.
   */
  async suspend({ keepAlive = true } = {}) {
    if (!this.jam.active) { this.clearSaved(); return; }
    if (!keepAlive) { this.jam.stop('host'); return; }
    this.saveNow(true);
    this.frozen = true;
    clearInterval(this.timer);
    await this.server.stop().catch(() => {});
  }

  // ---------- Sicherung ----------

  scheduleSave() {
    if (this.frozen || !this.stateFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveNow(); }, 500);
  }

  /** Synchron schreiben – funktioniert auch beim Herunterfahren. */
  saveNow(force = false) {
    clearTimeout(this.saveTimer); this.saveTimer = null;
    if (!this.stateFile || (this.frozen && !force)) return;
    if (!this.jam.active) { this.clearSaved(); return; }
    const data = { keepAlive: true, savedAt: new Date(this.now()).toISOString(), position: this.isJamPlayback() ? Math.round(this.player.state?.pos || 0) : 0, jam: this.jam.toJSON() };
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(tmp, this.stateFile);
    } catch (e) { this.log('Jam-Sicherung: ' + e.message); }
  }

  clearSaved() {
    if (this.stateFile) try { fs.unlinkSync(this.stateFile); } catch { /* nicht vorhanden */ }
  }

  async stop() {
    if (!this.jam.active) return this.status();
    this.jam.stop('host');
    await this.closing;
    return this.status();
  }

  /** Neuer Link: alle Gäste müssen neu scannen; Warteschlange bleibt. */
  async rotate() {
    this.jam.rotate();
    await this.refreshQr();
    this.emit('changed');
    return this.status();
  }

  async onEnded(reason) {
    clearInterval(this.timer);
    this.clearSaved();
    const lastPlayerItem = this.isJamPlayback() ? this.player.current : null;
    this.playing = null;
    await this.server.stop().catch(() => {});
    await this.playTask;
    if (lastPlayerItem && this.player.current === lastPlayerItem) await this.player.stop().catch(() => {});
    this.qr = { url: null, image: null };
    this.log(`Jam beendet (${reason === 'idle' ? 'lange nichts los' : 'Gastgeber'})`);
    this.emit('changed');
  }

  tick() {
    if (this.frozen) return;
    if (this.jam.expireIfIdle()) return;
    if (this.isJamPlayback()) this.saveNow(); // Position sichern
    this.refreshVolume().then(() => this.server.schedulePush()).catch(() => {});
  }

  // ---------- Wiedergabe ----------

  isJamPlayback() {
    const it = this.player.current?.item;
    return !!(it && this.playing && it.Id === this.playing.trackId && this.jam.current?.id === this.playing.entryId);
  }

  /** Läuft gerade etwas anderes als der Jam (Film, YouTube, Musik vom Fernseher)? */
  otherPlayback() {
    if (!this.starting && this.otherActive()) return true; // Video läuft (eigener Player)
    if (this.starting || !(this.player.active || this.player.loading)) return false;
    // Der vorige Jam-Song läuft noch (z. B. beim Überspringen) → gehört zum Jam
    const id = this.player.current?.item?.Id;
    return !(id && this.playing && id === this.playing.trackId);
  }

  play(entry, startSeconds = 0) {
    const run = () => this.playEntry(entry, startSeconds);
    this.playTask = (this.playTask || Promise.resolve()).then(run, run);
    return this.playTask;
  }

  async playEntry(entry, startSeconds) {
    if (this.frozen || !this.active || this.jam.current?.id !== entry.id) return;
    if (this.otherPlayback()) { this.jam.interrupted(); return; } // nach dem Film geht es weiter
    this.playing = { entryId: entry.id, trackId: entry.track.id };
    this.starting = true;
    try {
      await this.player.playItems([entry.track.id], { startTicks: Math.round(startSeconds * 10_000_000) });
      if ((!this.active || !this.jam.current) && this.player.current?.item.Id === entry.track.id) {
        await this.player.stop();
      }
      this.failures = 0;
    } catch (e) {
      this.log(`Jam: „${entry.track.title}“ lässt sich nicht abspielen: ${e.message}`);
      this.skipAfterFailure(entry);
    } finally { this.starting = false; }
  }

  /** Song klappt nicht: nächsten nehmen – nach drei Fehlern in Folge anhalten statt im Kreis zu laufen. */
  skipAfterFailure(entry) {
    this.failures += 1;
    if (this.failures >= 3) { this.jam.stopped(); this.emit('notice', 'Jam angehalten: mehrere Songs ließen sich nicht abspielen.'); return; }
    setTimeout(() => { if (this.jam.active && this.jam.current?.id === entry.id) this.jam.advance(); }, 1500);
  }

  onPlayerStarted(s) {
    if (!this.jam.active || this.starting) return;
    if (this.playing && s.itemId === this.playing.trackId) return;
    if (this.jam.current || this.jam.queue.length) this.jam.interrupted();
  }

  onPlayerEnded({ item, reason } = {}) {
    if (!this.jam.active) return;
    const ours = this.playing && item?.Id === this.playing.trackId && this.jam.current?.id === this.playing.entryId;
    if (ours) {
      if (reason === 'stop') { this.jam.stopped(); return; }
      if (reason === 'error') { this.skipAfterFailure(this.jam.current); return; }
      this.jam.advance(); // Song zu Ende
      return;
    }
    // Film/Video ist vorbei → Jam macht weiter
    if (this.jam.mode === 'interrupted') {
      setTimeout(() => { if (this.jam.active && this.jam.mode === 'interrupted' && !this.player.active) this.jam.resume(); }, 1500);
    }
  }

  /**
   * Ein Video ist zu Ende. War der Jam unterbrochen (Song kam während des Videos), geht er nur bei
   * „Musik läuft weiter“ von selbst weiter; sonst bleibt er unterbrochen (Fortsetzen im Jam-Bildschirm).
   * Ein pausierter Jam-Song entscheidet playback.js.
   */
  afterVideo(mode) {
    if (this.frozen || !this.jam.active || this.jam.mode !== 'interrupted') return;
    if (mode === 'offer') this.emit('notice', 'Video zu Ende – der Jam wartet. Weiter im Jam-Bildschirm mit „Fortsetzen“.');
    if (mode !== 'resume') return;
    setTimeout(() => {
      if (this.jam.active && this.jam.mode === 'interrupted' && !this.player.active && !this.otherActive()) this.jam.resume();
    }, 1500);
  }

  onPlayerState(s) {
    if (!this.jam.active || !this.isJamPlayback()) return;
    // Nur Pause/Dauer an die Gäste melden – die Position rechnet die Seite selbst weiter
    const key = `${s.paused}|${Math.round(s.duration || 0)}`;
    if (key !== this.lastPaused) { this.lastPaused = key; this.server.schedulePush(); }
  }

  extras() {
    const playing = this.isJamPlayback();
    const st = this.player.state || {};
    return {
      progress: playing ? { pos: st.pos || 0, duration: st.duration || this.jam.current?.track.duration || 0, paused: !!st.paused, at: this.now() } : null,
      volume: this.volume,
    };
  }

  // ---------- Lautstärke ----------

  async refreshVolume() {
    try { this.volume = await this.system.getVolume(); } catch { /* Ausgang gerade weg */ }
  }

  async applyVolume(v) {
    this.volume = await this.system.setVolume(v);
    this.emit('volume', this.volume);
    return this.volume;
  }

  // ---------- Gastgeber (Fernseher, später StackPilot) ----------

  async hostAction(a = {}) {
    const j = this.jam;
    switch (a.type) {
      case 'skip': j.skip(HOST); break;
      case 'remove': j.remove(HOST, String(a.entryId)); break;
      case 'move': j.move(HOST, String(a.entryId), Number(a.to)); break;
      case 'play-now': {
        const i = j.queue.findIndex((e) => e.id === a.entryId);
        if (i < 0) throw new JamError('gone', 'Dieser Song ist nicht mehr in der Warteschlange.');
        if (i > 0) j.move(HOST, a.entryId, 0);
        if (j.current) j.skip(HOST); else j.advance();
        break;
      }
      case 'resume': j.resume(); break;
      case 'block': j.block(String(a.guestId)); break;
      case 'unblock': j.unblock(String(a.guestId)); break;
      case 'limit': j.setVolumeLimit(Number(a.value)); this.config.update({ jam: { volumeLimit: j.volumeLimit } }); break;
      default: throw new JamError('unknown', 'Unbekannte Aktion.');
    }
    return this.status();
  }

  // ---------- Anzeige ----------

  async selectTrack({ sessionId, trackId, playNow }) {
    const check = () => {
      if (!this.active || this.jam.id !== sessionId) throw new Error('Dieser Jam ist vorbei oder hat einen neuen Link.');
    };
    check();
    const libraries = JSON.stringify(this.settings.libraries || []);
    const [track] = await this.source.allowedTracks([trackId]);
    check();
    if (libraries !== JSON.stringify(this.settings.libraries || [])) throw new Error('Bibliotheksfreigabe geändert.');
    this.jam.add(HOST, track, { playNow: playNow === true });
    return this.status();
  }

  async refreshQr() {
    const urls = this.server.urls();
    const url = urls?.lan || urls?.tailnet || null;
    if (url !== this.qr.url) this.qr = { url, image: url ? await qrDataUri(url) : null };
  }

  status() {
    if (!this.jam.active) return { active: false, port: Number(this.settings.port) || 8765 };
    return {
      active: true,
      sessionId: this.jam.id,
      port: this.server.port,
      urls: this.server.urls(),
      qr: this.qr.image,
      qrUrl: this.qr.url,
      state: this.jam.snapshot(HOST),
      ...this.extras(),
    };
  }

  /** Musikbibliotheken für die Auswahl (StackPilot): alle Musikbibliotheken mit Markierung. */
  async libraries() {
    const chosen = this.settings.libraries || [];
    const all = ((await this.jf.views())?.Items || []).filter((v) => v.CollectionType === 'music');
    return all.map((v) => ({ id: v.Id, name: v.Name, selected: !chosen.length || chosen.includes(v.Id) }));
  }

  async setLibraries(ids) {
    const known = new Set((await this.libraries()).map((l) => l.id));
    const list = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && known.has(id));
    if (!list.length) throw new JamError('bad-libraries', 'Mindestens eine Musikbibliothek auswählen.');
    // Alle gewählt = leer speichern (neue Bibliotheken kommen dann automatisch dazu)
    this.config.update({ jam: { libraries: list.length === known.size ? [] : list } });
    return this.libraries();
  }

  async shutdown() {
    if (this.jam.active && !this.frozen) this.jam.stop('host');
    await this.server.stop().catch(() => {});
  }
}

module.exports = { JamHost, qrDataUri };
