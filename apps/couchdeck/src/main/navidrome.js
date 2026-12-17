'use strict';
// Navidrome als Musikquelle (Subsonic/OpenSubsonic für Abspielen und Stöbern, Navidromes eigene
// Schnittstelle für Smart-Playlists, Hörzahlen und Playlists anderer Nutzer). Je Couchdeck-Profil ein
// Navidrome-Nutzer – Herzen, Zähler, Mixe und Hörprotokoll gehören dieser Person.
// Zugangsdaten verlassen den Hauptprozess nie: Cover laufen über cdcover://, Streams nur an mpv.
const crypto = require('crypto');

const API = '1.16.1';
const CLIENT = 'couchdeck';
const TIMEOUT = 15000;
// Navidrome-IDs tragen in Couchdeck das Präfix „nd-“ (Warteschlange, Jam, Oberfläche): so ist jede ID eindeutig
// Navidrome oder Jellyfin (Jellyfin-IDs sind Hex) und passt trotzdem zu den Mustern [A-Za-z0-9_-].
const PREFIX = 'nd-';
const wrap = (id) => (id ? PREFIX + id : null);
const raw = (id) => (typeof id === 'string' && id.startsWith(PREFIX) ? id.slice(PREFIX.length) : id);
const isNd = (id) => typeof id === 'string' && id.startsWith(PREFIX);

/** Subsonic-Titel → einheitlicher Musiktitel (wie music-source.js für Jellyfin). */
function ndTrack(s) {
  return {
    kind: 'track', id: wrap(s.id), title: s.title || '',
    artist: s.artist || s.displayArtist || '', artistId: wrap(s.artistId),
    album: s.album || '', albumId: wrap(s.albumId),
    disc: s.discNumber || 1, number: s.track || null,
    duration: s.duration || 0, year: s.year || null, genre: s.genre || (s.genres?.[0]?.name) || '',
    cover: s.coverArt || (s.albumId ? `al-${s.albumId}` : null), starred: !!s.starred,
    playCount: s.playCount || 0, played: s.played || null, mbid: s.musicBrainzId || null,
  };
}
function ndAlbum(a) {
  return {
    kind: 'album', id: wrap(a.id), title: a.name || a.title || '', artist: a.artist || a.displayArtist || '', artistId: wrap(a.artistId),
    year: a.year || null, cover: a.coverArt || `al-${a.id}`, songCount: a.songCount || 0, genre: a.genre || '', starred: !!a.starred,
  };
}
function ndArtist(a) {
  return { kind: 'artist', id: wrap(a.id), title: a.name || '', cover: a.coverArt || `ar-${a.id}`, albumCount: a.albumCount || 0, starred: !!a.starred };
}
function ndPlaylist(p) {
  return {
    kind: 'playlist', id: wrap(p.id), title: p.name || '', songCount: p.songCount || 0, owner: p.owner || p.ownerName || '',
    comment: p.comment || '', readonly: !!p.readonly, cover: p.coverArt || `pl-${p.id}`, path: p.path || '',
  };
}

class NavidromeError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

class Navidrome {
  /**
   * @param o.url      Navidrome-Adresse (z. B. http://127.0.0.1:30043)
   * @param o.user     Navidrome-Nutzer des Profils
   * @param o.password Passwort (nur im Hauptprozess, Konfiguration mit Rechten 600)
   */
  constructor({ url, user, password, fetchImpl = (...a) => fetch(...a), log = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    this.url = String(url || '').replace(/\/$/, '');
    this.user = user;
    this.password = password;
    this.fetch = fetchImpl;
    this.log = log;
    this.wait = wait;
    this.loginP = null;
    this.jwt = null;
    this.userId = null;
    this.isAdmin = false;
  }

  /** Subsonic-Anmeldung je Anfrage: Prüfsumme aus Passwort + frischem Salz (Passwort geht nie über die Leitung). */
  authParams() {
    const s = crypto.randomBytes(8).toString('hex');
    const t = crypto.createHash('md5').update(String(this.password) + s).digest('hex');
    return { u: this.user, t, s, v: API, c: CLIENT };
  }

  restUrl(path, params = {}) {
    const q = new URLSearchParams(this.authParams());
    for (const [k, v] of Object.entries(params)) {
      if (v == null || v === '') continue;
      const isId = /^(id|songId|songIdToAdd|songIndexToRemove|playlistId|albumId|artistId)$/.test(k);
      for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(isId ? raw(x) : x));
    }
    return `${this.url}/rest/${path}?${q}`;
  }

  /** Subsonic-Aufruf (JSON). Fehler von Navidrome als NavidromeError mit Code (40 = falsches Passwort …). */
  async sub(path, params = {}) {
    const res = await this.fetch(this.restUrl(path, { ...params, f: 'json' }), { signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) throw new NavidromeError(`Navidrome antwortet mit ${res.status}`, res.status);
    const body = (await res.json())?.['subsonic-response'];
    if (!body) throw new NavidromeError('Unerwartete Antwort von Navidrome');
    if (body.status !== 'ok') {
      const code = body.error?.code;
      throw new NavidromeError(code === 40 || code === 41 ? 'Navidrome: Name oder Passwort falsch' : `Navidrome: ${body.error?.message || 'Fehler'}`, code);
    }
    return body;
  }

  // ---------- Navidromes eigene Schnittstelle (Smart-Playlists, Hörzahlen, Playlists anderer) ----------

  async login() {
    let res;
    // Navidrome bremst viele Anmeldungen kurz hintereinander (429, Standard 5 je 20 s): warten und erneut versuchen
    for (let attempt = 0; ; attempt++) {
      res = await this.fetch(`${this.url}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: this.user, password: this.password }), signal: AbortSignal.timeout(TIMEOUT),
      });
      if (res.status !== 429 || attempt >= 3) break;
      await res.text?.().catch(() => {});
      const after = Number(res.headers.get?.('retry-after')) || 0;
      await this.wait(Math.min(30, Math.max(after, 8)) * 1000);
    }
    if (res.status === 401) throw new NavidromeError('Navidrome: Name oder Passwort falsch', 40);
    if (!res.ok) throw new NavidromeError(`Navidrome-Anmeldung: ${res.status}`, res.status);
    const d = await res.json();
    this.jwt = d.token; this.userId = d.id; this.isAdmin = !!d.isAdmin; this.displayName = d.name || this.user;
    return { id: d.id, name: this.displayName, isAdmin: this.isAdmin };
  }

  /** Einmal anmelden, auch wenn mehrere Anfragen gleichzeitig starten. */
  async ensureLogin() {
    if (this.jwt) return;
    this.loginP ||= this.login().finally(() => { this.loginP = null; });
    await this.loginP;
  }

  async api(method, path, body, { retry = true } = {}) {
    await this.ensureLogin();
    const res = await this.fetch(`${this.url}/api/${path}`, {
      method, headers: { 'Content-Type': 'application/json', 'x-nd-authorization': `Bearer ${this.jwt}` },
      body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT),
    });
    const fresh = res.headers.get?.('x-nd-authorization');
    if (fresh) this.jwt = fresh.replace(/^Bearer\s+/i, ''); // Navidrome verlängert die Sitzung mit jeder Antwort
    if (res.status === 401 && retry) { this.jwt = null; return this.api(method, path, body, { retry: false }); }
    if (!res.ok) throw new NavidromeError(`Navidrome ${method} ${path.split('?')[0]}: ${res.status}`, res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  // ---------- Stöbern ----------

  async ping() { await this.sub('ping'); return true; }
  async albumList(type, { size = 24, offset = 0, genre, fromYear, toYear } = {}) {
    const r = await this.sub('getAlbumList2', { type, size, offset, genre, fromYear, toYear });
    return (r.albumList2?.album || []).map(ndAlbum);
  }
  async album(id) {
    const a = (await this.sub('getAlbum', { id })).album || {};
    return { album: ndAlbum(a), tracks: (a.song || []).map(ndTrack) };
  }
  async artist(id) {
    const a = (await this.sub('getArtist', { id })).artist || {};
    const top = a.name ? await this.sub('getTopSongs', { artist: a.name, count: 20 }).then((r) => (r.topSongs?.song || []).map(ndTrack)).catch(() => []) : [];
    return { artist: ndArtist(a), albums: (a.album || []).map(ndAlbum), tracks: top };
  }
  async artists() {
    const idx = (await this.sub('getArtists')).artists?.index || [];
    return idx.flatMap((i) => (i.artist || []).map(ndArtist));
  }
  async search(query, { songs = 30, albums = 12, artists = 12 } = {}) {
    const r = (await this.sub('search3', { query, songCount: songs, albumCount: albums, artistCount: artists })).searchResult3 || {};
    return { tracks: (r.song || []).map(ndTrack), albums: (r.album || []).map(ndAlbum), artists: (r.artist || []).map(ndArtist) };
  }
  async genres() {
    return ((await this.sub('getGenres')).genres?.genre || []).map((g) => ({ name: g.value, songCount: g.songCount || 0, albumCount: g.albumCount || 0 }))
      .sort((a, b) => b.songCount - a.songCount);
  }
  async genreTracks(genre, count = 100) {
    return ((await this.sub('getSongsByGenre', { genre, count })).songsByGenre?.song || []).map(ndTrack);
  }
  async randomTracks({ size = 100, genre, fromYear, toYear } = {}) {
    return ((await this.sub('getRandomSongs', { size, genre, fromYear, toYear })).randomSongs?.song || []).map(ndTrack);
  }
  async starred() {
    const s = (await this.sub('getStarred2')).starred2 || {};
    return { tracks: (s.song || []).map(ndTrack), albums: (s.album || []).map(ndAlbum), artists: (s.artist || []).map(ndArtist) };
  }
  async playlists() { return ((await this.sub('getPlaylists')).playlists?.playlist || []).map(ndPlaylist); }
  async playlist(id) {
    const p = (await this.sub('getPlaylist', { id })).playlist || {};
    return { playlist: ndPlaylist(p), tracks: (p.entry || []).map(ndTrack) };
  }
  async song(id) { return ndTrack((await this.sub('getSong', { id })).song || {}); }
  async similar(id, count = 50) {
    return ((await this.sub('getSimilarSongs2', { id, count })).similarSongs2?.song || []).map(ndTrack);
  }
  async lyrics(id) {
    const list = (await this.sub('getLyricsBySongId', { id })).lyricsList?.structuredLyrics || [];
    const best = list.find((l) => l.synced) || list[0];
    if (!best) return null;
    return { synced: !!best.synced, lines: (best.line || []).map((l) => ({ at: l.start != null ? l.start / 1000 : null, text: l.value || '' })) };
  }

  /** Titel mit Hörzahlen dieses Nutzers (eigene Schnittstelle), z. B. sort=play_count. */
  async songsBy({ sort = 'play_count', order = 'DESC', start = 0, end = 500, filter = {} } = {}) {
    const q = new URLSearchParams({ _sort: sort, _order: order, _start: String(start), _end: String(end), ...filter });
    const list = await this.api('GET', `song?${q}`);
    return (list || []).map((s) => ({ ...ndTrack({ ...s, track: s.trackNumber, discNumber: s.discNumber, coverArt: s.albumId ? `al-${s.albumId}` : null, starred: s.starred }),
      playCount: s.playCount || 0, played: s.playDate || null, genres: (s.genres || []).map((g) => g.name) }));
  }

  // ---------- Abspielen, Herzen, Playlists ----------

  streamUrl(id) { return this.restUrl('stream', { id, format: 'raw' }); }
  coverUrl(id, size = 300) { return this.restUrl('getCoverArt', { id, size }); }
  /** Wiedergabe melden: submission=false „läuft gerade“, true = gehört (zählt, geht ans Hörprotokoll). */
  scrobble(id, submission, time = Date.now()) { return this.sub('scrobble', { id, submission, time: submission ? time : undefined }); }
  star(id, on = true) { return this.sub(on ? 'star' : 'unstar', { id }); }
  createPlaylist(name, songIds = []) { return this.sub('createPlaylist', { name, songId: songIds }).then((r) => ndPlaylist(r.playlist || {})); }
  addToPlaylist(id, songIds) { return this.sub('updatePlaylist', { playlistId: id, songIdToAdd: songIds }); }
  deletePlaylist(id) { return this.sub('deletePlaylist', { id }); }

  /** Alle Playlists (eigene Schnittstelle; als Admin auch die anderer Nutzer, mit Pfad der Quelldatei). */
  async allPlaylists() {
    return ((await this.api('GET', 'playlist?_start=0&_end=2000')) || []).map((p) => ({
      ...ndPlaylist(p), ownerId: wrap(p.ownerId), owner: p.ownerName, rules: p.rules || null, public: !!p.public, sync: !!p.sync,
    }));
  }
  async users() { return ((await this.api('GET', 'user')) || []).map((u) => ({ id: wrap(u.id), userName: u.userName, name: u.name, isAdmin: !!u.isAdmin })); }

  /** Playlist (normal oder smart) anlegen bzw. ersetzen. ownerId nur als Admin für andere Nutzer. */
  async savePlaylist({ id, name, comment = '', rules, ownerId, public: pub = false }) {
    const body = { name, comment, public: pub, ...(rules ? { rules } : {}) };
    const existing = raw(id);
    const pid = existing || (await this.api('POST', 'playlist', body)).id;
    // Den Besitzer setzt Navidrome nur beim Ändern (Neues gehört dem Angemeldeten) – ein Admin darf übertragen
    if (existing || ownerId) await this.api('PUT', `playlist/${pid}`, { id: pid, ...body, ...(ownerId ? { ownerId: raw(ownerId) } : {}) });
    return wrap(pid);
  }
  async playlistTrackRows(id) { return (await this.api('GET', `playlist/${raw(id)}/tracks?_start=0&_end=5000`)) || []; }
  /** Titel einer (normalen) Playlist komplett ersetzen – über die eigene Schnittstelle (auch für andere als Admin). */
  async setPlaylistTracks(id, songIds) {
    const rows = await this.playlistTrackRows(id);
    // Von hinten löschen: Navidrome nummeriert die übrigen Titel nach jedem Löschen neu. Von vorn blieb ab 200 Titeln ein
    // Teil stehen, und lange Playlists enthielten nach dem Abgleich Titel doppelt.
    for (let end = rows.length; end > 0; end -= 200) {
      const q = rows.slice(Math.max(0, end - 200), end).map((r) => `id=${encodeURIComponent(r.id)}`).join('&');
      await this.api('DELETE', `playlist/${raw(id)}/tracks?${q}`);
    }
    for (let i = 0; i < songIds.length; i += 200) await this.api('POST', `playlist/${raw(id)}/tracks`, { ids: songIds.slice(i, i + 200).map(raw) });
  }
  removePlaylist(id) { return this.api('DELETE', `playlist/${raw(id)}`); }
}

module.exports = { Navidrome, NavidromeError, ndTrack, ndAlbum, ndArtist, ndPlaylist, wrap, raw, isNd, PREFIX };
