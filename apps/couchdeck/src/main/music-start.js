'use strict';
// Musik-Startseite (Navidrome) für Fernseher und Weboberfläche: Tagesmixe, gemerkte Lieblings-Playlists, zuletzt Gespieltes
// und ein paar Vorschläge. Alles Übrige steht in den Kategorien (NavidromeMusic.list).
// Navidrome kennt keine Lieblings-Playlists und meldet „zuletzt gehört“ nur je Album – beides merkt sich Couchdeck je Profil.
const fs = require('fs');
const { shuffle } = require('./music-nd');

const DAY = 86400000;
const MAX_PINS = 60;
const MAX_RECENT = 20;
const TIPS = 10;
const KINDS = ['playlist', 'album', 'genre'];

/** Reihum aus den Gruppen nehmen, jeder Eintrag und jeder Titel nur einmal. */
function interleave(groups, max, skip = new Set()) {
  const lists = groups.map((g) => [...g]);
  const out = []; const seen = new Set();
  while (out.length < max && lists.some((l) => l.length)) {
    for (const l of lists) {
      let x;
      while ((x = l.shift()) && (seen.has(x.id) || skip.has(x.id)));
      if (x) { seen.add(x.id); out.push(x); }
      if (out.length >= max) break;
    }
  }
  return out;
}

class MusicStart {
  /** @param o { file, profiles, music (NavidromeMusic), now } */
  constructor({ file, profiles, music, now = () => Date.now(), log = () => {} }) {
    Object.assign(this, { file, profiles, music, now, log });
    this.state = this.read();
    this.tipCache = null; // { key, items }
  }

  read() {
    try { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
  }
  save() {
    const tmp = this.file + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 }); fs.renameSync(tmp, this.file); } catch (e) { this.log('Musik-Startseite nicht gespeichert: ' + e.message); }
  }

  get profileId() { return this.profiles.active()?.id || 'ohne'; }
  get mine() {
    const s = Object.hasOwn(this.state, this.profileId) ? this.state[this.profileId] : {};
    return { pins: Array.isArray(s.pins) ? s.pins : [], recent: Array.isArray(s.recent) ? s.recent : [] };
  }
  set(part) { this.state[this.profileId] = { ...this.mine, ...part }; this.save(); }

  isPinned(id) { return this.mine.pins.includes(id); }
  /** Playlist zu den Lieblingen (neueste hinten) bzw. wieder weg. */
  pin(id, on = !this.isPinned(id)) {
    const rest = this.mine.pins.filter((x) => x !== id);
    this.set({ pins: on ? [...rest, id].slice(-MAX_PINS) : rest });
    return { pinned: on };
  }

  /** In Couchdeck gestartete Playlist, Album oder Genre merken. */
  played(from) {
    if (!from?.id || !KINDS.includes(from.kind)) return;
    const { kind, id, title = '', artist = '', cover = null } = from;
    this.set({ recent: [{ kind, id, title, artist, cover, at: this.now() }, ...this.mine.recent.filter((x) => !(x.kind === kind && x.id === id))].slice(0, MAX_RECENT) });
  }

  /** Zuletzt gespielt: erst was hier gestartet wurde, dann die Alben aus Navidrome (auch vom Mobilgerät). */
  recent(albums, playlists, max = 12) {
    const byId = new Map(playlists.map((p) => [p.id, p]));
    const own = this.mine.recent.filter((x) => this.now() - x.at < 60 * DAY)
      .map((x) => (x.kind === 'playlist' ? byId.get(x.id) : x)).filter(Boolean).slice(0, max / 2);
    const seen = new Set(own.map((x) => x.id));
    return [...own, ...albums.filter((a) => !seen.has(a.id))].slice(0, max);
  }

  /** Vorschläge für heute; refresh mischt neu und lässt die eben gezeigten weg. */
  async tips({ smart, own, recentAlbums, refresh }) {
    const key = `${this.profileId}|${new Date(this.now()).toDateString()}`;
    const old = this.tipCache?.key === key ? this.tipCache.items : null;
    if (old && !refresh) {
      const known = new Set([...smart, ...own].map((p) => p.id));
      return old.filter((x) => x.kind !== 'playlist' || known.has(x.id));
    }
    const nd = this.music.nd;
    const [frequent, newest, random] = await Promise.all([
      nd.albumList('frequent', { size: 120 }).catch(() => []), nd.albumList('newest', { size: 40 }).catch(() => []), nd.albumList('random', { size: 30 }).catch(() => [])]);
    const heard = new Set(recentAlbums.map((a) => a.id));
    const used = new Set([...this.mine.pins, ...this.mine.recent.map((x) => x.id)]);
    const why = (list, text) => shuffle(list).map((x) => ({ ...x, why: text }));
    const groups = [
      why(smart, 'Automatischer Mix'),
      why(frequent.filter((a) => !heard.has(a.id)), 'Länger nicht gehört'),
      why(own.filter((p) => !used.has(p.id)), 'Aus deinen Playlists'),
      why(newest, 'Neu in der Bibliothek'),
      why(random.filter((a) => !heard.has(a.id)), 'Überraschung'),
    ];
    let items = interleave(groups, TIPS, new Set((old || []).map((x) => x.id)));
    if (items.length < 4) items = interleave(groups, TIPS); // kleine Bibliothek: lieber wiederholen als leer
    this.tipCache = { key, items };
    return items;
  }

  async home({ refresh = false } = {}) {
    const [lists, recentAlbums, genres] = await Promise.all([
      this.music.playlists(), this.music.nd.albumList('recent', { size: 50 }).catch(() => []), this.music.genres().catch(() => [])]);
    const { daily, smart, own } = lists;
    const all = [...daily, ...smart, ...own];
    const byId = new Map(all.map((p) => [p.id, p]));
    return {
      daily, smart, playlists: own, genres,
      favorites: this.mine.pins.map((id) => byId.get(id)).filter(Boolean),
      recent: this.recent(recentAlbums, all),
      tips: await this.tips({ smart, own, recentAlbums, refresh }),
    };
  }
}

module.exports = { MusicStart, interleave };
