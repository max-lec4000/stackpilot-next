'use strict';
// Musik-Mixe aus der eigenen Bibliothek: Stimmungen (aus Genres abgeleitet), Genres, Playlists,
// Zufallsmix aus aller Musik. Alles aus Jellyfin, keine fremden Empfehlungen.

// Stimmungen: Musikdateien tragen meist keine Stimmungs-Angaben – daher über Genre-Namen zugeordnet
// (so arbeiten auch übliche Mood-Playlists). Ein Genre darf zu mehreren Stimmungen passen.
const MOODS = [
  { id: 'entspannt', name: 'Entspannt', icon: '☾', match: /ambient|chill|acoustic|akustik|folk|jazz|soul|lounge|bossa|downtempo|trip.?hop|singer.?songwriter|easy listening/i },
  { id: 'party', name: 'Party', icon: '✦', match: /dance|\bpop\b|hip.?hop|\brap\b|house|edm|electro|disco|reggaeton|latin|club|r&b|rnb/i },
  { id: 'energie', name: 'Energie', icon: '⚡', match: /rock|metal|punk|grunge|hardcore|drum.?(and|n|&).?bass|techno|dubstep|trance/i },
  { id: 'fokus', name: 'Fokus', icon: '◎', match: /instrumental|classical|klassik|ambient|soundtrack|score|piano|lo.?fi|post.?rock|minimal|neo.?classical/i },
  { id: 'gute-laune', name: 'Gute Laune', icon: '☀', match: /funk|disco|reggae|\bska\b|indie pop|surf|motown|schlager|swing|country|pop rock/i },
  { id: 'melancholisch', name: 'Melancholisch', icon: '☂', match: /blues|emo|slowcore|sad|shoegaze|dream pop|indie folk|ballad|darkwave|gothic/i },
];

/** Genres einer Stimmung (aus den tatsächlich vorhandenen Genre-Namen). */
function moodGenres(moodId, genreNames) {
  const mood = MOODS.find((m) => m.id === moodId);
  if (!mood) return [];
  return [...new Set(genreNames.filter((g) => typeof g === 'string' && mood.match.test(g)))];
}

/** Titel für die Anzeige (gekürzt, nur was die Oberfläche braucht). */
function trackLite(it) {
  return {
    Id: it.Id, Name: it.Name, Type: it.Type, Album: it.Album, AlbumId: it.AlbumId, AlbumArtist: it.AlbumArtist,
    Artists: it.Artists, RunTimeTicks: it.RunTimeTicks, ImageTags: it.ImageTags, AlbumPrimaryImageTag: it.AlbumPrimaryImageTag,
  };
}

class MusicMixes {
  constructor(jf) { this.jf = jf; this.genreCache = null; }

  /** Musik-Genres mit Anzahl der Titel (10 min zwischengespeichert). */
  async genres() {
    if (this.genreCache && Date.now() - this.genreCache.at < 10 * 60000) return this.genreCache.list;
    let items = [];
    try {
      items = (await this.jf.get('/MusicGenres', { userId: this.jf.userId, recursive: true, fields: 'ItemCounts', sortBy: 'SortName' })).Items || [];
    } catch {
      items = (await this.jf.get('/Genres', { userId: this.jf.userId, recursive: true, includeItemTypes: 'Audio', fields: 'ItemCounts' })).Items || [];
    }
    const list = items.map((g) => ({ name: g.Name, count: g.SongCount ?? g.ChildCount ?? null })).filter((g) => g.name)
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.name.localeCompare(b.name));
    this.genreCache = { at: Date.now(), list };
    return list;
  }

  async playlists() {
    const res = await this.jf.items({ includeItemTypes: 'Playlist', recursive: true, sortBy: 'SortName', limit: 300 });
    return (res.Items || []).filter((p) => !p.MediaType || p.MediaType === 'Audio')
      .map((p) => ({ Id: p.Id, Name: p.Name, Type: 'Playlist', ChildCount: p.ChildCount ?? null, ImageTags: p.ImageTags }));
  }

  /** Übersicht für die Musikseite. */
  async overview() {
    const [genres, playlists] = await Promise.all([this.genres().catch(() => []), this.playlists().catch(() => [])]);
    const names = genres.map((g) => g.name);
    const moods = MOODS.map((m) => ({ id: m.id, name: m.name, icon: m.icon, genres: moodGenres(m.id, names) })).filter((m) => m.genres.length);
    return { moods, genres: genres.slice(0, 40), playlists };
  }

  /** Titel eines Mixes: Stimmung/Genre zufällig (bis 100), Playlist in ihrer Reihenfolge, „alle“ zufällig. */
  async tracks({ kind, id }) {
    if (kind === 'playlist') {
      const res = await this.jf.items({ parentId: id, includeItemTypes: 'Audio', limit: 1000 });
      return (res.Items || []).filter((it) => it.Type === 'Audio').map(trackLite);
    }
    let genres = null;
    if (kind === 'mood') genres = moodGenres(id, (await this.genres()).map((g) => g.name));
    else if (kind === 'genre') genres = [String(id || '')];
    else if (kind !== 'all') throw new Error('Unbekannter Mix');
    if (genres && !genres.filter(Boolean).length) return [];
    const res = await this.jf.items({ includeItemTypes: 'Audio', recursive: true, sortBy: 'Random', limit: 100,
      ...(genres ? { genres: genres.join('|') } : {}) });
    return (res.Items || []).map(trackLite);
  }
}

module.exports = { MusicMixes, MOODS, moodGenres, trackLite };
