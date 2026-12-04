'use strict';
// Lidarr-Client für Musikwünsche (Weboberfläche W2): Album suchen, wünschen, Stand der eigenen Wünsche.
// Zugang über den API-Key aus lidarr.json (oder von StackPilot über integration.json). Couchdeck legt nur
// Alben an bzw. schaltet sie auf „überwacht“ und startet die Suche – gelöscht oder umbenannt wird nichts.
const fs = require('fs');
const path = require('path');
const config = require('./config');

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_WISHES = 100;

const coverOf = (images) => {
  const img = (images || []).find((i) => i.coverType === 'cover') || (images || [])[0];
  const url = img?.remoteUrl || img?.url || '';
  return /^https:\/\//.test(url) ? url : null;
};

/** Häufigster Wert (z. B. Qualitätsprofil der vorhandenen Künstler). */
function mostCommon(values) {
  const n = new Map();
  for (const v of values) if (v != null && v !== '') n.set(v, (n.get(v) || 0) + 1);
  let best = null; let max = 0;
  for (const [v, c] of n) if (c > max) { best = v; max = c; }
  return best;
}

class Lidarr {
  /**
   * @param fetchFn  fetch (Tests: Ersatz)
   * @param file     lidarr.json (url, apiKey)
   * @param wishFile lidarr-wuensche.json (eigene Wünsche, ohne Geheimnisse)
   */
  constructor({ fetchFn = fetch, file = path.join(config.DIR, 'lidarr.json'), wishFile = path.join(config.DIR, 'lidarr-wuensche.json'),
    integration = () => config.integration(), env = process.env, now = () => Date.now(), log = () => {} } = {}) {
    Object.assign(this, { fetchFn, file, wishFile, integration, env, now, log });
    this.artistCache = null; // { at, list }
  }

  get settings() {
    const link = this.integration()?.lidarr;
    let k = link?.url ? link : null;
    if (!k) { try { k = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { k = null; } }
    return { url: String(k?.url || this.env.COUCHDECK_LIDARR_URL || 'http://127.0.0.1:8686').replace(/\/$/, ''), apiKey: k?.apiKey || null };
  }

  get configured() { return !!this.settings.apiKey; }

  async request(method, p, { query, body } = {}) {
    const { url, apiKey } = this.settings;
    if (!apiKey) throw new Error('Lidarr ist noch nicht mit Couchdeck verbunden.');
    const qs = Object.entries(query || {}).filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
    let res;
    try {
      res = await this.fetchFn(`${url}/api/v1${p}${qs ? '?' + qs : ''}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('Lidarr ist nicht erreichbar.'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status === 401) throw new Error('Lidarr lehnt den Schlüssel ab.');
    if (!res.ok) {
      const msg = Array.isArray(data) ? data.map((e) => e.errorMessage).filter(Boolean).join(' ') : data?.message;
      throw Object.assign(new Error(msg ? `Lidarr: ${msg}` : `Lidarr: HTTP ${res.status}`), { status: res.status });
    }
    return data;
  }

  async status() {
    if (!this.configured) return { configured: false };
    try { const s = await this.request('GET', '/system/status'); return { configured: true, ok: true, version: s?.version || null }; } catch (e) { return { configured: true, ok: false, error: e.message }; }
  }

  async artists() {
    if (this.artistCache && this.now() - this.artistCache.at < 5 * 60_000) return this.artistCache.list;
    const list = await this.request('GET', '/artist');
    this.artistCache = { at: this.now(), list: Array.isArray(list) ? list : [] };
    return this.artistCache.list;
  }

  /** Stand eines Albums in Lidarr (null = nicht in Lidarr). */
  static albumState(a) {
    if (!a?.id) return null;
    const s = a.statistics || {};
    if (s.totalTrackCount > 0 && s.trackFileCount >= s.totalTrackCount) return 'have';
    if (s.trackFileCount > 0) return a.monitored ? 'partial' : 'partial-off';
    return a.monitored ? 'missing' : 'off';
  }

  static publicAlbum(a, local = null) {
    const artist = a.artist || {};
    return {
      id: a.foreignAlbumId,
      title: String(a.title || '').slice(0, 200),
      artist: String(artist.artistName || a.artistName || '').slice(0, 200),
      year: a.releaseDate ? Number(String(a.releaseDate).slice(0, 4)) || null : null,
      type: a.albumType || null,
      cover: coverOf(a.images),
      tracks: local?.statistics?.totalTrackCount || null,
      state: Lidarr.albumState(local),
    };
  }

  /** Album suchen (MusicBrainz über Lidarr) mit Stand in der eigenen Sammlung. */
  async lookup(term) {
    const q = String(term || '').trim().slice(0, 100);
    if (q.length < 2) return [];
    const found = (await this.request('GET', '/album/lookup', { query: { term: q } })) || [];
    const top = found.filter((a) => MBID.test(a?.foreignAlbumId || '')).slice(0, 15);
    const local = await Promise.all(top.map((a) => this.local(a.foreignAlbumId).catch(() => null)));
    return top.map((a, i) => Lidarr.publicAlbum(a, local[i]));
  }

  async local(foreignAlbumId) {
    const list = await this.request('GET', '/album', { query: { foreignAlbumId } });
    return (Array.isArray(list) ? list : [])[0] || null;
  }

  /** Vorgaben für neue Künstler: wie die meisten vorhandenen, sonst das erste Profil/der erste Ordner. */
  async defaults() {
    const artists = await this.artists();
    let quality = mostCommon(artists.map((a) => a.qualityProfileId));
    let meta = mostCommon(artists.map((a) => a.metadataProfileId));
    let root = mostCommon(artists.map((a) => a.rootFolderPath));
    if (!quality) quality = ((await this.request('GET', '/qualityprofile')) || [])[0]?.id;
    if (!meta) meta = ((await this.request('GET', '/metadataprofile')) || []).find((m) => m.name !== 'None')?.id;
    if (!root) root = ((await this.request('GET', '/rootfolder')) || [])[0]?.path;
    if (!quality || !meta || !root) throw new Error('Lidarr ist noch nicht eingerichtet (Profil oder Musikordner fehlt).');
    return { qualityProfileId: quality, metadataProfileId: meta, rootFolderPath: root };
  }

  /** Album wünschen: neu anlegen und suchen, bzw. vorhandenes überwachen und suchen. */
  async want(foreignAlbumId, { from = '' } = {}) {
    if (!MBID.test(String(foreignAlbumId || ''))) throw new Error('Unbekanntes Album.');
    let album = await this.local(foreignAlbumId);
    let result;
    if (album) {
      const state = Lidarr.albumState(album);
      if (state === 'have') return { state, album: Lidarr.publicAlbum(album, album), note: 'Das Album ist schon da.' };
      if (!album.monitored) await this.request('PUT', '/album/monitor', { body: { albumIds: [album.id], monitored: true } });
      await this.request('POST', '/command', { body: { name: 'AlbumSearch', albumIds: [album.id] } });
      album = { ...album, monitored: true };
      result = { state: 'searching', album: Lidarr.publicAlbum(album, album), note: 'Lidarr sucht das Album.' };
    } else {
      const found = (await this.request('GET', '/album/lookup', { query: { term: `lidarr:${foreignAlbumId}` } })) || [];
      const a = found.find((x) => x.foreignAlbumId === foreignAlbumId);
      if (!a) throw new Error('Album bei MusicBrainz nicht gefunden.');
      const known = (await this.artists()).find((x) => x.foreignArtistId === a.artist?.foreignArtistId);
      const body = { ...a, monitored: true, addOptions: { searchForNewAlbum: true } };
      if (known) {
        body.artist = known; body.artistId = known.id;
      } else {
        const d = await this.defaults();
        body.artist = { ...a.artist, ...d, monitored: true, monitorNewItems: 'none', addOptions: { monitor: 'none', searchForMissingAlbums: false }, tags: [] };
      }
      const added = await this.request('POST', '/album', { body });
      this.artistCache = null;
      result = { state: 'searching', album: Lidarr.publicAlbum({ ...a, ...(added || {}) }, null), note: 'Gewünscht – Lidarr sucht das Album.' };
      result.album.state = 'missing';
    }
    this.remember({ ...result.album, from: String(from).slice(0, 60) });
    this.log(`Lidarr-Wunsch: ${result.album.artist} – ${result.album.title} (${from || '?'})`);
    return result;
  }

  readWishes() {
    try { const w = JSON.parse(fs.readFileSync(this.wishFile, 'utf8')); return Array.isArray(w) ? w : []; } catch { return []; }
  }

  remember(album) {
    const list = this.readWishes().filter((w) => w.id !== album.id);
    list.unshift({ id: album.id, title: album.title, artist: album.artist, year: album.year, cover: album.cover, from: album.from || '', at: this.now() });
    const tmp = this.wishFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list.slice(0, MAX_WISHES)), { mode: 0o600 });
    fs.renameSync(tmp, this.wishFile);
  }

  /** Eigene Wünsche mit aktuellem Stand (wird geladen, ist da, …). */
  async wishes() {
    const list = this.readWishes().slice(0, 30);
    if (!list.length) return [];
    const queue = await this.request('GET', '/queue', { query: { pageSize: 200, includeAlbum: true } }).catch(() => null);
    const loading = new Set((queue?.records || []).map((r) => r.album?.foreignAlbumId).filter(Boolean));
    const local = await Promise.all(list.map((w) => this.local(w.id).catch(() => null)));
    return list.map((w, i) => {
      let state = Lidarr.albumState(local[i]) || 'gone';
      if (state !== 'have' && loading.has(w.id)) state = 'loading';
      return { ...w, state };
    });
  }
}

module.exports = { Lidarr, mostCommon, MBID };
