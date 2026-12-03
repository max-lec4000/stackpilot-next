'use strict';
// Musikquelle für den Jam. Heute Jellyfin; Navidrome (Subsonic-Schnittstelle) kann später mit
// denselben Methoden dazukommen: search, album, artist, cover.
// Gäste bekommen nur aufbereitete Angaben – nie Adressen oder Zugangsdaten der Quelle.

const SEARCH_LIMITS = { tracks: 30, albums: 12, artists: 12 };

/** Jellyfin-Titel → Jam-Titel. */
function jfTrack(it) {
  const cover = it.AlbumPrimaryImageTag && it.AlbumId ? it.AlbumId : (it.ImageTags?.Primary ? it.Id : null);
  const coverTag = it.AlbumPrimaryImageTag && it.AlbumId ? it.AlbumPrimaryImageTag : (it.ImageTags?.Primary || null);
  return {
    kind: 'track',
    id: it.Id,
    title: it.Name || '',
    artist: (it.Artists?.length ? it.Artists.join(', ') : it.AlbumArtist) || '',
    album: it.Album || '',
    disc: it.ParentIndexNumber || 1, number: it.IndexNumber || null,
    duration: it.RunTimeTicks ? it.RunTimeTicks / 10_000_000 : 0,
    cover, coverTag,
  };
}

function jfAlbum(it) {
  return {
    kind: 'album', id: it.Id, title: it.Name || '',
    artist: it.AlbumArtist || (it.Artists || []).join(', '), year: it.ProductionYear || null,
    cover: it.ImageTags?.Primary ? it.Id : null, coverTag: it.ImageTags?.Primary || null,
  };
}

function jfArtist(it) {
  return { kind: 'artist', id: it.Id, title: it.Name || '', cover: it.ImageTags?.Primary ? it.Id : null, coverTag: it.ImageTags?.Primary || null };
}

class JellyfinMusic {
  /**
   * @param jf        Jellyfin-Client (jellyfin.js)
   * @param libraries Funktion → erlaubte Musikbibliotheks-IDs (leer = alle Musikbibliotheken)
   */
  constructor(jf, { libraries = () => [] } = {}) {
    this.jf = jf;
    this.libraries = libraries;
  }

  get name() { return 'Jellyfin'; }

  /** IDs der durchsuchbaren Musikbibliotheken. */
  async views() {
    const all = ((await this.jf.views())?.Items || []).filter((v) => v.CollectionType === 'music');
    const allowed = this.libraries() || [];
    return (allowed.length ? all.filter((v) => allowed.includes(v.Id)) : all).map((v) => ({ id: v.Id, name: v.Name }));
  }

  /** Neueste Alben aller erlaubten Musikbibliotheken. */
  async recentAlbums(size = 24) {
    return this.perView((parentId) => this.jf.items({ parentId, recursive: true, includeItemTypes: 'MusicAlbum',
      sortBy: 'DateCreated', sortOrder: 'Descending', limit: size }).then((r) => (r.Items || []).map(jfAlbum)));
  }

  async perView(fn) {
    const views = await this.views();
    const parts = await Promise.all(views.map((v) => fn(v.id).catch(() => [])));
    return parts.flat();
  }

  async search(term) {
    const q = String(term || '').trim().slice(0, 80);
    if (q.length < 2) return { tracks: [], albums: [], artists: [] };
    const [tracks, albums, artists] = await Promise.all([
      this.perView((parentId) => this.jf.items({ parentId, recursive: true, searchTerm: q, includeItemTypes: 'Audio', limit: SEARCH_LIMITS.tracks })
        .then((r) => (r.Items || []).map(jfTrack))),
      this.perView((parentId) => this.jf.items({ parentId, recursive: true, searchTerm: q, includeItemTypes: 'MusicAlbum', limit: SEARCH_LIMITS.albums })
        .then((r) => (r.Items || []).map(jfAlbum))),
      this.perView((parentId) => this.jf.get('/Artists', { userId: this.jf.userId, parentId, searchTerm: q, limit: SEARCH_LIMITS.artists, enableImages: true })
        .then((r) => (r.Items || []).map(jfArtist))),
    ]);
    return {
      tracks: tracks.slice(0, SEARCH_LIMITS.tracks),
      albums: albums.slice(0, SEARCH_LIMITS.albums),
      artists: dedupe(artists).slice(0, SEARCH_LIMITS.artists),
    };
  }

  /** Titel eines Albums in Reihenfolge der CDs/Titelnummern. */
  async album(id) {
    if (!id) throw new Error('Album fehlt.');
    const groups = await Promise.all((await this.views()).map(async ({ id: parentId }) => {
      const tracks = [];
      for (let startIndex = 0; ; ) {
        const page = await this.jf.items({ parentId, recursive: true, albumIds: id, includeItemTypes: 'Audio',
          sortBy: 'ParentIndexNumber,IndexNumber,SortName', startIndex, limit: 200 });
        const items = page.Items || [];
        tracks.push(...items.filter(it => it.AlbumId === id).map(jfTrack));
        startIndex += items.length;
        if (!items.length || startIndex >= page.TotalRecordCount || (page.TotalRecordCount == null && items.length < 200)) break;
      }
      return tracks;
    }));
    return { tracks: dedupe(groups.flat()).sort((a, b) => a.disc - b.disc || a.number - b.number || a.title.localeCompare(b.title)) };
  }

  /**
   * Titel über die freigegebenen Bibliotheken auflösen: Jellyfin direkt fragen, welche der IDs als Musiktitel in einer
   * freigegebenen Bibliothek liegen (unabhängig von Album oder Name). Die Reihenfolge darf Wiederholungen enthalten.
   * lenient: nicht freigegebene Titel als null liefern statt abzubrechen.
   */
  async allowedTracks(ids, { lenient = false } = {}) {
    const unique = [...new Set(ids)];
    const known = new Map();
    const views = await this.views();
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      for (const v of views) {
        const missing = batch.filter((id) => !known.has(id));
        if (!missing.length) break;
        const res = await this.jf.items({ parentId: v.id, recursive: true, includeItemTypes: 'Audio', ids: missing.join(','), limit: missing.length });
        for (const it of res.Items || []) if (missing.includes(it.Id) && it.Type === 'Audio') known.set(it.Id, jfTrack(it));
      }
    }
    if (!lenient && ids.some((id) => !known.has(id))) throw new Error('Dieser Titel ist für den Jam nicht freigegeben.');
    return ids.map((id) => known.get(id) || null);
  }

  /** Alben und Titel eines Künstlers. */
  async artist(id) {
    const [albums, tracks] = await Promise.all([
      this.perView((parentId) => this.jf.items({ parentId, recursive: true, artistIds: id, includeItemTypes: 'MusicAlbum', sortBy: 'ProductionYear,SortName', sortOrder: 'Descending', limit: 60 })
        .then((r) => (r.Items || []).map(jfAlbum))),
      this.perView((parentId) => this.jf.items({ parentId, recursive: true, artistIds: id, includeItemTypes: 'Audio', sortBy: 'SortName', limit: 100 })
        .then((r) => (r.Items || []).map(jfTrack))),
    ]);
    return { albums, tracks };
  }

  /** Cover als Bild (Antwort mit Inhaltstyp und Daten) – nur für bekannte IDs aufrufen. */
  async cover(id, size = 300) {
    const url = new URL(this.jf.imageUrl(id, 'Primary', { height: size, width: size }));
    const res = await fetch(url, { headers: { Authorization: this.jf.authHeader() }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type.split(';')[0])) return null;
    const data = Buffer.from(await res.arrayBuffer());
    return data.length <= 2_000_000 ? { type: type.split(';')[0], data } : null;
  }
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((x) => (seen.has(x.id) ? false : seen.add(x.id)));
}

module.exports = { JellyfinMusic, jfTrack, jfAlbum, jfArtist };
