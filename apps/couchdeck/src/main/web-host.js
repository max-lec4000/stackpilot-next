'use strict';
// Verbindung Weboberfläche ↔ Couchdeck-Hauptprozess: Zustand (gekürzt, ohne Zugangsdaten), Eingaben,
// Texteingabe ins Textfeld am Fernseher und die freigegebenen Befehle (siehe COMMANDS in web-server.js).
const { EventEmitter } = require('events');
const fs = require('fs');
const { classifyLink, SendError } = require('./web-inbox');

const REF_ID = /^[A-Za-z0-9_-]{1,80}$/;
const TICKS = 10_000_000;

/** Cover-Verweis für die Weboberfläche (nd:<Navidrome-Cover> | jf:<Jellyfin-ID>) oder null. */
function coverRef(kind, id) {
  return id && REF_ID.test(String(id)) ? `${kind}:${id}` : null;
}

function nowCover(s) {
  if (!s?.active) return null;
  if (s.source === 'navidrome') return coverRef('nd', s.cover);
  if (s.source === 'jellyfin') return coverRef('jf', s.audio ? (s.albumId || s.itemId) : s.itemId);
  return null; // YouTube: Vorschaubild läge bei YouTube – nicht über Couchdeck
}

function queueCover(it) {
  if (it.NdCover) return coverRef('nd', it.NdCover);
  if (it.AlbumId && it.AlbumPrimaryImageTag) return coverRef('jf', it.AlbumId);
  if (it.ImageTags?.Primary) return coverRef('jf', it.Id);
  return null;
}

/** Speicherangabe für die Status-Kachel (nur Zahlen). */
function storageBrief(s) {
  const m = s?.media || s;
  if (!m || !Number.isFinite(m.freeBytes)) return null;
  return { free: m.freeBytes, total: Number.isFinite(m.totalBytes) ? m.totalBytes : null, state: m.state || null };
}

class WebHost extends EventEmitter {
  /**
   * @param deps { playback, musicPlayer, system, handlers, queueView, lyricsFor, mediaStorage, jfItem,
   *               coverNd(id, size), coverJf(id, size), input(action), sendText({ value, submit }), notify(text), headless,
   *               inbox (web-inbox.js), show(item, { device }) → true, wenn am Fernseher gezeigt,
   *               browse (web-browse.js), watchlist, yt, ytTitle(id) → Titel (für „Später am TV“ per Kurzbefehl),
   *               theme() / setTheme(name) – Farbwelt der Oberfläche (web.theme),
   *               W2b: filmBrief() → { skip, next, sleep } (laufendes Video), film() → Angaben für den Zweitbildschirm,
   *               filmAct(a), trickTile(width, index) → { type, data } | null, alarms (alarms.js), jam (jam-host.js) }
   */
  constructor(deps) {
    super();
    this.d = deps;
    this.volume = { volume: null, mute: false };
    this.textFocus = { open: false, label: '', secret: false, value: '' };
    this.allowed = new Set(); // Cover, die die Weboberfläche laden darf (Laufendes + zuletzt gezeigte Warteschlange)
    this.lastNotice = new Map();
    this.show = { open: false }; // „Zeigen“ am Fernseher (meldet der Renderer)
  }

  /** Renderer meldet, was am Fernseher gezeigt wird (Seite, Zoom, Diashow). */
  setShow(s) {
    const int = (x, max) => (Number.isInteger(x) && x >= 0 && x <= max ? x : null);
    const next = s?.open ? {
      open: true, id: /^[0-9a-f]{16}$/.test(s.id || '') ? s.id : null, kind: ['pdf', 'image', 'link', 'text'].includes(s.kind) ? s.kind : null,
      name: String(s.name || '').slice(0, 120), page: int(s.page, 10_000), pages: int(s.pages, 10_000), zoom: Number.isFinite(s.zoom) ? Math.round(s.zoom * 100) / 100 : 1,
      slideshow: !!s.slideshow,
    } : { open: false };
    if (JSON.stringify(next) === JSON.stringify(this.show)) return;
    this.show = next;
    this.emit('state');
  }

  /** Aus main.js bei jeder Meldung an die Oberfläche (player-state, player-queue, volume …). */
  touch(channel, payload) {
    if (channel === 'volume' && payload && typeof payload === 'object') this.volume = { volume: Number.isFinite(payload.volume) ? payload.volume : null, mute: !!payload.mute };
    this.emit('state');
  }

  /** Renderer meldet das fokussierte Textfeld (Bildschirmtastatur offen/zu). */
  setTextFocus(f) {
    const next = {
      open: !!f?.open,
      label: String(f?.label || '').slice(0, 60),
      secret: !!f?.secret,
      value: f?.secret ? '' : String(f?.value || '').slice(0, 200),
    };
    if (JSON.stringify(next) === JSON.stringify(this.textFocus)) return;
    this.textFocus = next;
    this.emit('state');
  }

  state() {
    const ps = this.d.playback.publicState();
    let now = null;
    if (ps.active) {
      const cover = nowCover(ps);
      if (cover) this.allowed.add(cover);
      now = {
        front: ps.front || ps.role || null,
        music: !!ps.audio,
        title: ps.title || null,
        artist: ps.artist || null,
        paused: !!ps.paused,
        pos: Number.isFinite(ps.pos) ? Math.round(ps.pos * 10) / 10 : 0,
        duration: Number.isFinite(ps.duration) ? Math.round(ps.duration) : 0,
        source: ps.source || null,
        itemId: ps.itemId && REF_ID.test(ps.itemId) ? ps.itemId : null,
        cover,
      };
      if (now.music && /^nd-/.test(now.itemId || '')) now.liked = this.d.likedOf?.(now.itemId) ?? null; // aus dem Zwischenspeicher, ohne Abfrage
      if (!now.music) Object.assign(now, this.d.filmBrief?.() || {}); // Intro überspringen, nächste Folge, Schlaf-Timer
    }
    const jam = this.d.jam;
    const js = jam?.active ? jam.jam.snapshot() : null;
    const q = this.d.musicPlayer.queueInfo();
    return {
      screen: !this.d.headless,
      now,
      queue: { active: !!q.active, index: q.index, queued: q.queued || 0, count: q.ids.length, shuffle: !!q.shuffle, repeat: q.repeat || 'off' },
      volume: this.volume,
      text: this.textFocus,
      show: this.show,
      sent: this.sentBrief(),
      theme: this.d.theme?.() || 'holz',
      pointer: !!this.d.pointer?.usable(), // Zeiger möglich (kein Video im Vollbild)
      jam: js ? { active: true, version: js.version, guests: js.guests, queued: js.queue.length } : { active: false },
      alarm: this.alarmBrief(),
    };
  }

  /**
   * Zeiger (Touchpad wie Maus): { move: [dx, dy] } | { click: 'left'|'right' } | { wheel: [dx, dy] }.
   * Liegt ein Video im Vollbild über der Oberfläche, gibt es keinen Zeiger: ein Klick wird zu OK (bzw. Zurück).
   */
  pointer(p) {
    const ptr = this.d.pointer;
    if (ptr?.usable()) {
      if (p.move) ptr.move(p.move[0], p.move[1]);
      else if (p.click) ptr.click(p.click);
      else if (p.wheel) ptr.wheel(p.wheel[0], p.wheel[1]);
      return { pointer: true };
    }
    if (p.click) this.d.input(p.click === 'right' ? 'back' : 'select');
    return { pointer: false };
  }

  input(action, device) {
    this.d.input(action);
    this.notice(device, { playpause: 'Pause/Weiter', stop: 'Stopp' }[action]);
  }

  text({ value, submit }) {
    if (!this.textFocus.open) return false;
    this.d.sendText({ value, submit });
    if (!this.textFocus.secret) this.textFocus = { ...this.textFocus, value };
    return true;
  }

  // ---------- Schicken und Zeigen (W3) ----------

  sentBrief() {
    const items = this.d.inbox?.items || [];
    return { count: items.length, last: items.reduce((m, it) => Math.max(m, it.at || 0), 0) };
  }

  sentList() { return this.d.inbox ? this.d.inbox.list() : []; }

  sentThumb(id) {
    const it = this.d.inbox?.get(id);
    const file = it?.thumb && this.d.inbox.filePath(it, 'thumb');
    if (!file) return null;
    return { type: file.endsWith('.png') ? 'image/png' : 'image/jpeg', data: fs.readFileSync(file) };
  }

  /** Datei/Link/Text annehmen und (wenn gewünscht und möglich) gleich am Fernseher zeigen. */
  async send({ data, name, show }, device) {
    const item = await this.d.inbox.add({ data, name, from: device.name });
    let shown = false;
    if (show) shown = !!(await this.d.show(item, { device }));
    if (!shown) this.notice(device, `„${item.name}“ geschickt`);
    return { item, shown, note: shown ? null : (this.d.headless ? 'Der Fernseher ist aus – liegt unter „Geschickt“.' : 'Liegt am Fernseher unter „Geschickt“.') };
  }

  /** Kurzbefehl „Später am TV“: YouTube- bzw. Jellyfin-Link auf die Merkliste. */
  async remember({ data }, device) {
    const text = Buffer.isBuffer(data) ? data.toString('utf8').trim() : '';
    const link = text && !/\s/.test(text) && text.length <= 2000 ? classifyLink(text) : null;
    if (link?.type === 'youtube') {
      const title = await Promise.resolve(this.d.ytTitle?.(link.id)).catch(() => null);
      const entry = { kind: 'video', id: link.id, url: `https://www.youtube.com/watch?v=${link.id}`, title: title?.title || 'YouTube-Video', channel: title?.channel || '', thumb: `https://i.ytimg.com/vi/${link.id}/hqdefault.jpg` };
      if (!this.d.yt.isWatchLater(link.id)) this.d.yt.toggleWatchLater(entry);
      this.notice(device, 'für später gemerkt');
      return { later: true, note: `„${entry.title}“ steht am Fernseher unter YouTube → Später ansehen.` };
    }
    if (link?.type === 'jellyfin') {
      const it = await this.d.jfItem(link.id).catch(() => null);
      if (!it) throw new SendError('not-found', 'Diesen Eintrag gibt es in Jellyfin nicht.', 404);
      this.d.watchlist.add({ id: link.id, title: it.Name || '', from: device.name });
      this.notice(device, 'für später gemerkt');
      return { later: true, note: `„${it.Name}“ steht am Fernseher unter Kino → Später ansehen.` };
    }
    throw new SendError('not-later', 'Merken geht für YouTube- und Jellyfin-Links.', 400);
  }

  // ---------- W2b: Film-Zweitbildschirm, Wecker, Jam ----------

  alarmBrief() {
    const v = this.d.alarms?.view();
    return v?.next ? { at: v.next.at, label: v.next.label, name: v.next.name } : null;
  }

  async trickTile(width, index) { return this.d.trickTile ? this.d.trickTile(width, index) : null; }

  jamTrack(t) {
    if (!t) return null;
    const cover = coverRef('jf', t.cover);
    if (cover) this.allow(cover);
    return { id: t.id, title: t.title || '', artist: t.artist || '', duration: t.duration || 0, cover, by: t.by || null };
  }

  /** Gastgeberansicht des Jams: ohne Gäste-IDs nach außen außer für Sperren, Cover über Couchdeck. */
  jamView(st) {
    if (!st?.active) return { active: false };
    const s = st.state || {};
    const entry = (e) => e && { ...this.jamTrack(e), id: e.id, trackId: e.trackId, by: e.by };
    return {
      active: true, sessionId: st.sessionId, url: st.qrUrl || st.urls?.lan || st.urls?.tailnet || null, qr: typeof st.qr === 'string' && st.qr.startsWith('data:image/') ? st.qr : null,
      version: s.version, current: entry(s.current), queue: (s.queue || []).slice(0, 100).map(entry), volumeLimit: s.volumeLimit,
      guests: (s.guestList || []).slice(0, 50).map((g) => ({ id: g.id, name: g.name, blocked: !!g.blocked })),
      mode: ['idle', 'playing', 'stopped', 'interrupted'].includes(s.mode) ? s.mode : 'idle',
    };
  }

  async jamPick(term) {
    const h = this.d.handlers;
    const r = await h['jam:pick'](term || null);
    const tracks = (r.tracks || []).slice(0, 30).map((t) => this.jamTrack(t)).filter(Boolean);
    const albums = (r.albums || []).slice(0, 24).map((a) => { const cover = coverRef('jf', a.cover); if (cover) this.allow(cover); return { id: a.id, title: a.title || '', artist: a.artist || '', cover }; });
    return { tracks, albums };
  }

  coverAllowed(ref) { return this.allowed.has(ref); }
  allow(ref) {
    this.allowed.add(ref);
    if (this.allowed.size > 3000) this.allowed = new Set([...this.allowed].slice(-1500));
  }

  async cover(ref, size) {
    const [kind, id] = [ref.slice(0, 2), ref.slice(3)];
    return kind === 'nd' ? this.d.coverNd(id, size) : this.d.coverJf(id, size);
  }

  async command(name, arg, device) {
    const h = this.d.handlers;
    switch (name) {
      case 'control': {
        const r = await h['player:control'](arg);
        if (arg.cmd === 'stop') this.notice(device, 'Wiedergabe beendet');
        return r ?? null;
      }
      case 'seek': await h['player:seek'](arg); return null;
      case 'queue': return this.queue();
      case 'queue-jump': await h['player:queue-jump'](arg); return null;
      case 'queue-remove': await h['player:queue-remove'](arg); return null;
      case 'shuffle': await h['player:shuffle'](arg); return null;
      case 'repeat': await h['player:repeat'](arg); return null;
      case 'volume': return h['sys:setVolume'](arg);
      case 'mute': return h['sys:toggleMute']();
      case 'info': return this.info();
      case 'theme': this.d.setTheme(arg); this.emit('state'); return null;
      case 'status': {
        const [storage, services] = await Promise.all([this.d.mediaStorage().catch(() => null), this.d.system.serviceStatus().catch(() => [])]);
        const v = this.d.version?.() || null;
        return { storage: storageBrief(storage), services: services.map((s) => ({ name: s.name, up: !!s.up, ms: s.ms ?? null, error: s.error || null })),
          version: v ? { version: v.version, latest: v.latest || null, update: !!v.update } : null };
      }
      case 'sent-show': {
        const it = this.d.inbox?.get(arg);
        if (!it) throw new Error('Nicht (mehr) vorhanden.');
        const ok = await this.d.show(this.d.inbox.publicItem(it), { device, explicit: true });
        if (!ok) throw new Error(this.d.headless ? 'Der Fernseher ist aus.' : 'Am Fernseher läuft gerade ein Film.');
        return null;
      }
      case 'sent-remove': {
        if (!this.d.inbox?.remove(arg)) throw new Error('Nicht (mehr) vorhanden.');
        return null;
      }
      case 'browse-home': return this.d.browse.home(device.rights);
      case 'browse-search': return this.d.browse.search(arg, device.rights);
      case 'browse-detail': return this.d.browse.detail(arg, device.rights);
      case 'browse-act': return this.d.browse.act(arg, device);
      case 'music-home': return this.d.browse.musicHome(device.rights, arg || {});
      case 'music-list': return this.d.browse.musicList(arg, device.rights);
      case 'music-pin': return this.d.browse.musicPin(arg, device.rights);
      case 'display-mixes': return this.d.browse.displayMixes(device.rights);
      case 'like': {
        // Herz für den laufenden Titel (nur Navidrome; dort gehören Herzen dem Musik-Profil)
        const ps = this.d.playback.publicState();
        if (!ps.active || !ps.audio || !/^nd-/.test(ps.itemId || '')) throw new Error('Ein Herz gibt es nur bei Musik über Navidrome.');
        const on = typeof arg?.on === 'boolean' ? arg.on : !(await h['nd:starred'](ps.itemId)).starred;
        await h['nd:star']({ id: ps.itemId, on });
        this.emit('state');
        return { liked: on };
      }
      case 'film': return this.d.film();
      case 'film-act': {
        const r = await this.d.filmAct(arg);
        if (arg.skip) this.notice(device, 'übersprungen');
        if (arg.next) this.notice(device, 'nächste Folge');
        this.emit('state');
        return r ?? null;
      }
      case 'alarms': return this.d.alarms.view();
      case 'alarm-save': { const v = this.d.alarms.upsert(arg); this.emit('state'); return v; }
      case 'alarm-on': { const v = this.d.alarms.setOn(arg.id, arg.on); this.emit('state'); return v; }
      case 'alarm-remove': { const v = this.d.alarms.remove(arg); this.emit('state'); return v; }
      case 'jam': return this.jamView(await h['jam:status']());
      case 'jam-start': {
        const st = await h[arg?.fromPlayer ? 'jam:from-player' : 'jam:start']();
        this.notice(device, 'Musik-Jam gestartet');
        return this.jamView(st);
      }
      case 'jam-stop': return this.jamView(await h['jam:stop']());
      case 'jam-rotate': return this.jamView(await h['jam:rotate']());
      case 'jam-act': return this.jamView(await h['jam:action'](arg));
      case 'jam-pick': return this.jamPick(arg?.q);
      case 'jam-album': {
        const r = await h['music:album']({ albumId: arg, forJam: true });
        return { tracks: (r.tracks || []).slice(0, 200).map((t) => this.jamTrack(t)).filter(Boolean) };
      }
      case 'jam-add': {
        const st = await h['jam:status']();
        if (!st.active) throw new Error('Gerade läuft kein Jam.');
        return this.jamView(await h['jam:select-track']({ sessionId: st.sessionId, trackId: arg.trackId, playNow: arg.playNow === true }));
      }
      default: throw new Error('Unbekannter Befehl.');
    }
  }

  async queue() {
    const v = await this.d.queueView();
    const qd = v.queued || 0;
    const items = v.items.map((it, i) => {
      const cover = queueCover(it);
      if (cover) this.allowed.add(cover);
      return {
        i,
        title: it.Name || null,
        artist: (it.Artists || [])[0] || it.AlbumArtist || null,
        duration: it.RunTimeTicks ? Math.round(it.RunTimeTicks / TICKS) : 0,
        cover,
        queued: i > v.index && i <= v.index + qd,
      };
    });
    if (this.allowed.size > 2000) this.allowed = new Set([...this.allowed].slice(-1000));
    return { index: v.index, queued: qd, shuffle: !!v.shuffle, repeat: v.repeat || 'off', items };
  }

  async info() {
    const ps = this.d.playback.publicState();
    if (!ps.active || !ps.itemId) return null;
    if (ps.audio) {
      const l = await this.d.lyricsFor(ps.itemId).catch(() => null);
      return { lyrics: l ? { synced: !!l.synced, instrumental: !!l.instrumental, source: l.source || null, lines: (l.lines || []).slice(0, 400).map((x) => ({ at: Number.isFinite(x.at) ? x.at : null, text: String(x.text ?? '').slice(0, 300) })) } : null };
    }
    if (ps.source !== 'jellyfin') return null;
    const it = await this.d.jfItem(ps.itemId).catch(() => null);
    if (!it) return null;
    return {
      overview: String(it.Overview || '').slice(0, 2000) || null,
      year: it.ProductionYear || null,
      series: it.SeriesName || null,
      people: (it.People || []).filter((p) => p.Type === 'Actor').slice(0, 12).map((p) => ({ name: p.Name, role: p.Role || null })),
    };
  }

  /** Kurzer Hinweis am Fernseher, wer etwas auslöst (höchstens alle 20 s je Gerät und Art). */
  notice(device, what) {
    if (!what || !device) return;
    const key = device.id + what;
    const t = Date.now();
    if (t - (this.lastNotice.get(key) || 0) < 20_000) return;
    this.lastNotice.set(key, t);
    this.d.notify(`${device.name}: ${what}`);
  }
}

module.exports = { WebHost, coverRef, nowCover, queueCover, storageBrief };
