'use strict';
// Musik über Navidrome für Oberfläche, Player und Jam – mit den Daten des gewählten Profils.
// Gleiche Form wie music-source.js (Jellyfin), damit der Jam beide Quellen gleich behandelt:
// search, album, artist, allowedTracks, cover, recentAlbums.
const { isNd, raw } = require('./navidrome');

const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const uniqueById = (list) => { const seen = new Set(); return list.filter((t) => t?.id && !seen.has(t.id) && seen.add(t.id)); };

/** Reihenfolge ohne denselben Künstler kurz hintereinander (Abstand `gap`), sonst zufällig. */
function spreadArtists(tracks, gap = 3) {
  const rest = shuffle(tracks);
  const out = [];
  while (rest.length) {
    const recent = new Set(out.slice(-gap).map((t) => t.artist));
    const i = rest.findIndex((t) => !recent.has(t.artist));
    out.push(...rest.splice(i < 0 ? 0 : i, 1));
  }
  return out;
}

class NavidromeMusic {
  /** @param profiles MusicProfiles (liefert den Navidrome-Client des aktiven Profils) */
  constructor(profiles, { log = () => {} } = {}) {
    this.profiles = profiles;
    this.log = log;
    this.meta = new Map(); // Titel-ID → Titel (für Warteschlange und Jam)
  }

  get name() { return 'Navidrome'; }
  get nd() {
    const c = this.profiles.client();
    if (!c) throw new Error('Kein Musik-Profil gewählt.');
    return c;
  }

  remember(tracks) {
    for (const t of tracks || []) if (t?.id) this.meta.set(t.id, t);
    if (this.meta.size > 5000) this.meta = new Map([...this.meta].slice(-3000));
    return tracks;
  }

  // ---------- Jam-Schnittstelle (wie JellyfinMusic) ----------

  async search(term) {
    const q = String(term || '').trim().slice(0, 80);
    if (q.length < 2) return { tracks: [], albums: [], artists: [] };
    const r = await this.nd.search(q);
    this.remember(r.tracks);
    return r;
  }
  async album(id) { const r = await this.nd.album(id); this.remember(r.tracks); return r; }
  async artist(id) {
    const r = await this.nd.artist(id);
    if (!r.tracks.length && r.albums.length) { // ohne Internet keine „Top-Songs“: Titel der neuesten Alben
      const parts = await Promise.all(r.albums.slice(0, 4).map((a) => this.nd.album(a.id).then((x) => x.tracks).catch(() => [])));
      r.tracks = parts.flat().slice(0, 40);
    }
    this.remember(r.tracks);
    return r;
  }
  async recentAlbums(size = 24) { return this.nd.albumList('newest', { size }); }

  /** Titel prüfen und auflösen (alles in Navidrome ist für das Profil hörbar). */
  async allowedTracks(ids, { lenient = false } = {}) {
    const out = await this.tracks(ids);
    if (!lenient && out.some((t) => !t)) throw new Error('Dieser Titel ist in Navidrome nicht verfügbar.');
    return out;
  }

  /** Titel zu IDs (aus dem Zwischenspeicher, sonst einzeln bei Navidrome). */
  async tracks(ids) {
    const missing = [...new Set(ids.filter((id) => isNd(id) && !this.meta.has(id)))];
    for (let i = 0; i < missing.length; i += 8) {
      await Promise.all(missing.slice(i, i + 8).map((id) => this.nd.song(id).then((t) => { if (t.id) this.meta.set(id, t); }).catch(() => {})));
    }
    return ids.map((id) => this.meta.get(id) || null);
  }

  async cover(id, size = 300) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id || ''))) return null;
    const res = await fetch(this.nd.coverUrl(id, size), { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
    const data = Buffer.from(await res.arrayBuffer());
    return data.length <= 3_000_000 ? { type, data } : null;
  }

  // ---------- Oberfläche ----------

  /** Startseite Musik: Mixe des Profils, zuletzt gehört, neu, meistgehört, Lieblinge, Playlists, Genres. */
  async home() {
    const nd = this.nd;
    const [recent, newest, frequent, starred, playlists, genres] = await Promise.all([
      nd.albumList('recent', { size: 24 }).catch(() => []),
      nd.albumList('newest', { size: 24 }).catch(() => []),
      nd.albumList('frequent', { size: 24 }).catch(() => []),
      nd.starred().catch(() => ({ tracks: [], albums: [], artists: [] })),
      nd.playlists().catch(() => []),
      nd.genres().catch(() => []),
    ]);
    const tag = (p) => (/^couchdeck:(daily|smart|share|top)/.exec(p.comment || '') || [])[1] || null;
    const daily = playlists.filter((p) => tag(p) === 'daily').sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
    const smart = playlists.filter((p) => tag(p) === 'smart');
    const own = playlists.filter((p) => !['daily', 'smart'].includes(tag(p)));
    return { recent, newest, frequent, starred, daily, smart, playlists: own, genres: genres.slice(0, 30) };
  }

  async playlist(id) { const r = await this.nd.playlist(id); this.remember(r.tracks); return r; }
  async genreTracks(genre) { return this.remember(shuffle(await this.nd.genreTracks(genre, 300)).slice(0, 100)); }
  async randomAll(size = 100) { return this.remember(await this.nd.randomTracks({ size })); }
  async starredTracks() { return this.remember((await this.nd.starred()).tracks); }
  async artists() { return this.nd.artists(); }

  /** Titelliste für trackListScreen. */
  async listTracks({ kind, id }) {
    if (kind === 'playlist') return (await this.playlist(id)).tracks;
    if (kind === 'genre') return this.genreTracks(id);
    if (kind === 'starred') return this.starredTracks();
    if (kind === 'album') return (await this.album(id)).tracks;
    if (kind === 'artist') return (await this.artist(id)).tracks;
    if (kind === 'all') return this.randomAll();
    throw new Error('Unbekannte Liste.');
  }

  // ---------- Radio ----------

  /**
   * Radio ab einem Titel, Album oder Künstler: gleiche Genres, ähnliche Zeit, benachbarte Künstler (gleiche
   * Genres), dazu Navidromes „ähnliche Titel“. Gemischt, Künstler mit Abstand, ohne schon Gespieltes.
   * Ohne Startpunkt: zufällig aus aller Musik.
   */
  async radio(seed, { count = 25, exclude = new Set() } = {}) {
    const nd = this.nd;
    if (!seed) return this.remember((await nd.randomTracks({ size: count * 2 })).filter((t) => !exclude.has(t.id)).slice(0, count));
    let base = null;
    if (seed.kind === 'track') base = (await this.tracks([seed.id]))[0];
    else if (seed.kind === 'album') base = (await this.album(seed.id)).tracks[0];
    else if (seed.kind === 'artist') base = (await this.artist(seed.id)).tracks[0];
    if (!base) return this.radio(null, { count, exclude });
    const year = base.year;
    const parts = await Promise.all([
      base.genre ? nd.genreTracks(base.genre, 300).catch(() => []) : [],
      year ? nd.randomTracks({ size: 60, fromYear: year - 5, toYear: year + 5, genre: base.genre || undefined }).catch(() => []) : [],
      nd.similar(base.id, 60).catch(() => []),
      base.artistId ? this.artist(base.artistId).then((a) => a.tracks).catch(() => []) : [],
    ]);
    const [byGenre, byYear, similar, sameArtist] = parts;
    // Gewichtung über Häufigkeit in der Auswahl: ähnliche Zeit/ähnliche Titel doppelt, eigener Künstler sparsam
    const pool = uniqueById([...shuffle(byYear), ...shuffle(similar), ...shuffle(byGenre).slice(0, 120), ...shuffle(sameArtist).slice(0, 6)])
      .filter((t) => !exclude.has(t.id) && t.id !== base.id);
    const picked = spreadArtists(pool.length ? pool : await nd.randomTracks({ size: count }), 3).slice(0, count);
    return this.remember(picked);
  }
}

module.exports = { NavidromeMusic, spreadArtists, shuffle, raw };
