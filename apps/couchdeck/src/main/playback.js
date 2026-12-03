'use strict';
// Zwei Player, nur einer hörbar (D7/D8): „video“ (Filme, Serien, YouTube, Cast) und „music“.
// Startet der eine oder geht er per ⏯ weiter, pausiert der andere – er bleibt geladen und läuft
// später an derselben Stelle weiter. Nach einem Video entscheidet `music.afterVideo`:
//   offer  – Musik bleibt pausiert, Hinweis „fortsetzen?“ (Standard)
//   resume – Musik läuft nach kurzer Pause von selbst weiter
//   stay   – Musik bleibt pausiert, ohne Hinweis
// Ein pausiertes Video startet nie von selbst; nach 4 h Pause wird es entladen (YouTube-Adressen
// laufen ohnehin ab, Jellyfin hat die Stelle).
const { EventEmitter } = require('events');

const AFTER_VIDEO = ['offer', 'resume', 'stay'];
const UNLOAD_VIDEO_MS = 4 * 3600 * 1000;
const MUSIC_TYPES = new Set(['Audio', 'MusicAlbum', 'MusicArtist', 'MusicGenre', 'AudioBook']);

class Playback extends EventEmitter {
  /**
   * @param o.video  Player für Bild (role 'video')
   * @param o.music  Player für Musik (role 'music')
   * @param o.jf     Jellyfin (für die Zuordnung von IDs zu Musik oder Video)
   * @param o.settings () => config.music
   */
  constructor({ video, music, jf = null, settings = () => ({}), log = () => {}, timers = { setTimeout, clearTimeout } }) {
    super();
    Object.assign(this, { video, music, jf, settings, log, timers });
    this.front = null; // zuletzt hörbarer Player ('video' | 'music')
    this.heldBy = { video: null, music: null }; // wer wen pausiert hat
    this.lastPaused = { video: null, music: null };
    this.resumeTimer = null;
    this.unloadTimer = null;
    for (const role of ['video', 'music']) {
      const p = this.players[role];
      p.on('state', (s) => this.onState(role, s));
      p.on('started', () => { this.takeOver(role).catch((e) => this.log('Wiedergabe: ' + e.message)); });
      p.on('ended', (ev) => this.onEnded(role, ev));
      p.beforePlay = () => this.takeOver(role).catch((e) => this.log('Wiedergabe: ' + e.message));
    }
  }

  get players() { return { video: this.video, music: this.music }; }
  other(role) { return role === 'video' ? 'music' : 'video'; }
  afterVideo() { const v = this.settings()?.afterVideo; return AFTER_VIDEO.includes(v) ? v : 'offer'; }

  /** Player, der Tasten wie ⏯/⏭ bekommt: der hörbare, sonst der, der überhaupt etwas geladen hat. */
  get frontPlayer() {
    const f = this.front && this.players[this.front];
    if (f && (f.active || f.loading)) return f;
    if (this.video.active || this.video.loading) return this.video;
    return this.music;
  }

  get active() { return this.video.active || this.music.active; }

  /**
   * `role` wird hörbar: den anderen pausieren (bleibt geladen). Ein vom Nutzer schon pausierter
   * Player wird nur gehalten, aber später nicht von selbst fortgesetzt.
   */
  async takeOver(role) {
    this.timers.clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    this.front = role;
    const o = this.other(role);
    const op = this.players[o];
    if (!op.active || op.held) return;
    this.heldBy[o] = op.state?.paused ? null : role;
    await op.hold();
    if (o === 'video') this.scheduleUnload();
    this.emit('held', { role: o, by: role });
  }

  /** Gehaltenes Video nach langer Pause entladen (Stelle ist bei Jellyfin bzw. im YouTube-Verlauf). */
  scheduleUnload() {
    this.timers.clearTimeout(this.unloadTimer);
    this.unloadTimer = this.timers.setTimeout(() => {
      this.unloadTimer = null;
      if (!this.video.active || !this.video.held) return;
      this.log('Pausiertes Video nach 4 h entladen');
      this.video.stop().catch(() => {});
    }, UNLOAD_VIDEO_MS);
  }

  onState(role, s) {
    const was = this.lastPaused[role];
    this.lastPaused[role] = s.active ? !!s.paused : null;
    if (role === 'video' && this.unloadTimer && s.active && !s.paused) { this.timers.clearTimeout(this.unloadTimer); this.unloadTimer = null; }
    // ⏯ beim pausierten Player gedrückt → er wird hörbar, der andere pausiert
    if (s.active && !s.paused && was === true && role !== this.front) {
      this.takeOver(role).catch((e) => this.log('Wiedergabe: ' + e.message));
    }
  }

  onEnded(role) {
    this.lastPaused[role] = null;
    if (role === 'video') { this.timers.clearTimeout(this.unloadTimer); this.unloadTimer = null; }
    this.heldBy[role] = null;
    const o = this.other(role);
    const op = this.players[o];
    if (this.front === role) this.front = op.active ? o : null;
    if (role === 'video') {
      const mode = this.afterVideo();
      const musicWaiting = op.active && this.heldBy.music === 'video';
      this.heldBy.music = null;
      this.emit('video-ended', { mode, musicWaiting });
      if (!musicWaiting) return;
      if (mode === 'resume') {
        this.timers.clearTimeout(this.resumeTimer);
        this.resumeTimer = this.timers.setTimeout(() => {
          this.resumeTimer = null;
          if (this.music.active && this.music.state.paused && !this.video.active && !this.video.loading) this.music.setPause(false);
        }, 1500);
      } else if (mode === 'offer') this.emit('offer', { role: 'music', title: op.publicState().title });
    } else if (op.active && this.heldBy.video === 'music') {
      this.heldBy.video = null;
      this.emit('offer', { role: 'video', title: op.publicState().title }); // Video startet nie von selbst
    }
  }

  /** Gehört diese Liste zur Musik? (erste ID entscheidet; Playlists nach ihrem Medientyp) */
  async roleFor(ids) {
    if (!this.jf || !ids?.length) return 'video';
    const it = await this.jf.item(ids[0]).catch(() => null);
    if (!it) return 'video';
    if (MUSIC_TYPES.has(it.Type) || it.MediaType === 'Audio') return 'music';
    if (it.Type === 'Playlist' && /audio/i.test(it.MediaType || '')) return 'music';
    return 'video';
  }

  /** Abspielen über den passenden Player (Fernstart, „Abspielen“ in der Oberfläche). */
  async playItems(ids, opts = {}) {
    const role = await this.roleFor(ids);
    await this.players[role].playItems(ids, opts); // beforePlay hält den anderen an
    return role;
  }

  /** Steuerbefehl an einen Player: target 'music' | 'video' | (leer = vorderer). */
  target(t) {
    if (t === 'music' || t === 'video') return this.players[t];
    return this.frontPlayer;
  }

  /** Beide Player beenden (Ausschalten, Neustart, Schlaf-Timer). */
  async stopAll() {
    this.timers.clearTimeout(this.resumeTimer);
    await Promise.all([this.video, this.music].filter((p) => p.active || p.loading).map((p) => p.stop().catch(() => {})));
  }

  /** Zustand für die Oberfläche: Musik hat die Mini-Leiste, sonst das Video. */
  publicState() {
    const v = this.video.publicState();
    const m = this.music.publicState();
    const brief = (s) => (s.active ? { active: true, title: s.title, paused: !!s.paused, held: !!s.held, pos: s.pos, duration: s.duration, itemId: s.itemId, albumId: s.albumId, cover: s.cover || null, source: s.source || null } : null);
    return { ...(m.active ? m : v), front: this.front, video: brief(v), music: brief(m) };
  }
}

module.exports = { Playback, AFTER_VIDEO, UNLOAD_VIDEO_MS };
