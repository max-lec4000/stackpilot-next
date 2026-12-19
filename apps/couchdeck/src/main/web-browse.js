'use strict';
// Stöbern in der Weboberfläche (W2): Suche über Filme/Serien, Musik, YouTube, Seerr und Lidarr; Weiterschauen,
// Merkliste „Später am TV“, Anfragen und Musikwünsche. Abgespielt wird immer in Couchdeck – dieselben Wege wie am
// Fernseher (player:play, music:*, yt:play, seerr:request). Die Oberfläche bekommt nur gekürzte Angaben.
const fs = require('fs');

const JF_ID = /^[0-9a-f]{32}$/;
const REF_ID = /^[A-Za-z0-9_-]{1,80}$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const TICKS = 10_000_000;
const PENDING_MS = 10 * 60_000;
const VIDEO_TYPES = 'Movie,Series,Episode,BoxSet';
const str = (v, n = 200) => String(v ?? '').slice(0, n);
const httpsImg = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) && u.length < 600 ? u : null);

/** Fehler, die an die Oberfläche dürfen (Text für Menschen). */
class BrowseError extends Error {}

class Browse {
  /**
   * @param deps { jf, music() → { source, kind: 'nd'|'jf' }, mixes (music-mixes.js), yt, seerr, lidarr, watchlist, handlers,
   *               screen() → true, wenn der Fernseher an ist (Oberfläche läuft), openOnTv(payload),
   *               pendingFile, allow(ref), notify(text), now }
   */
  constructor(deps) {
    this.d = { now: () => Date.now(), ...deps };
    this.ytCache = new Map(); // id → Eintrag (für Abspielen/Merken nach einer Suche)
  }

  // ---------- Umwandeln in Angaben für die Oberfläche ----------

  cover(kind, id) {
    if (!id || !REF_ID.test(String(id))) return null;
    const ref = `${kind}:${id}`;
    this.d.allow(ref);
    return ref;
  }

  video(it) {
    const type = { Movie: 'movie', Series: 'series', Episode: 'episode', BoxSet: 'boxset', Season: 'season' }[it?.Type];
    if (!type || !JF_ID.test(it.Id || '')) return null;
    const ud = it.UserData || {};
    const ep = type === 'episode' && it.IndexNumber != null ? `S${it.ParentIndexNumber ?? '?'}E${it.IndexNumber}` : null;
    return {
      type: 'jf', kind: type, id: it.Id,
      title: str(it.Name),
      sub: type === 'episode' ? [it.SeriesName, ep].filter(Boolean).join(' · ') : [it.ProductionYear, { movie: 'Film', series: 'Serie', boxset: 'Sammlung', season: 'Staffel' }[type]].filter(Boolean).join(' · '),
      image: this.cover('jf', it.ImageTags?.Primary ? it.Id : (it.SeriesId && JF_ID.test(it.SeriesId) ? it.SeriesId : null)),
      progress: Number.isFinite(ud.PlayedPercentage) ? Math.round(ud.PlayedPercentage) / 100 : null,
      played: !!ud.Played,
      later: this.d.watchlist.has(it.Id),
    };
  }

  musicItem(it, kind) {
    if (!it?.id || !REF_ID.test(String(it.id)) || !['album', 'artist', 'track', 'playlist'].includes(it.kind)) return null;
    return {
      type: 'music', kind: it.kind, id: it.id, title: str(it.title),
      sub: it.kind === 'artist' ? 'Künstler' : it.kind === 'playlist' ? (it.songCount ? `${it.songCount} Titel` : 'Playlist')
        : [it.artist, it.kind === 'album' ? it.year : it.album].filter(Boolean).join(' · '),
      albumId: it.albumId && REF_ID.test(String(it.albumId)) ? it.albumId : null,
      duration: Number.isFinite(it.duration) ? Math.round(it.duration) : null,
      image: this.cover(kind, it.cover),
    };
  }

  ytItem(e) {
    if (e?.kind && e.kind !== 'video') return null;
    if (!YT_ID.test(e?.id || '')) return null;
    this.ytCache.set(e.id, { kind: 'video', id: e.id, url: `https://www.youtube.com/watch?v=${e.id}`, title: str(e.title), channel: str(e.channel, 120), channelId: e.channelId || null, channelUrl: e.channelUrl || null, duration: e.duration || null, thumb: httpsImg(e.thumb) || `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg` });
    if (this.ytCache.size > 600) this.ytCache = new Map([...this.ytCache].slice(-300));
    return {
      type: 'yt', kind: 'video', id: e.id, title: str(e.title), sub: str(e.channel, 120),
      duration: Number.isFinite(e.duration) ? e.duration : null, image: httpsImg(e.thumb) || `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`,
      progress: Number.isFinite(e.progress) ? Math.round(e.progress * 100) / 100 : null, later: this.d.yt.isWatchLater(e.id),
    };
  }

  seerrItem(r) {
    if (!r || !['movie', 'tv'].includes(r.mediaType) || !Number.isInteger(r.id)) return null;
    return {
      type: 'seerr', kind: r.mediaType, id: r.id, title: str(r.title), sub: [r.year, r.mediaType === 'tv' ? 'Serie' : 'Film'].filter(Boolean).join(' · '),
      image: httpsImg(r.poster), status: r.status || 1, jellyfinId: JF_ID.test(r.jellyfinId || '') ? r.jellyfinId : null,
    };
  }

  /** Mix (Stimmung, Genre, Lieblinge, alles) als Kachel; id = Genre-/Stimmungsname. */
  mixItem(kind, id, title, sub = '') {
    return { type: 'mix', kind, id: str(id, 80), title: str(title, 80), sub: str(sub, 80), image: null };
  }

  // ---------- Startseite, Suche, Details ----------

  /** Eintrag der Musik-Startseite oder einer Kategorie (Playlist, Album, Künstler, Titel, Genre). */
  ndEntry(x) {
    if (x.kind === 'genre' || x.songCount != null && !x.kind) return this.mixItem('genre', x.id || x.name, x.title || x.name, x.songCount ? `${x.songCount} Titel` : 'Genre');
    const it = this.musicItem(x, 'nd');
    if (!it) return null;
    if (x.kind === 'playlist') it.pinned = this.d.start.isPinned(x.id);
    if (x.why) it.why = x.why;
    return it;
  }

  /**
   * Musik-Startseite am Mobilgerät. Navidrome-Profil: Tagesmixe, Lieblings-Playlists, zuletzt gespielt, Vorschläge; alles
   * Weitere über musicList. Ohne Profil: Stimmungen, Genres und Playlists aus Jellyfin. smart, playlists, mixes und genres
   * braucht auch der Musik-Wecker.
   */
  async musicHome(rights, { refresh = false } = {}) {
    if (!(rights.has('music') || rights.has('browse'))) throw new BrowseError('Nicht freigegeben.');
    const { kind } = this.d.music();
    if (kind === 'nd') {
      const h = await this.d.start.home({ refresh });
      const list = (l, n) => (l || []).slice(0, n).map((x) => this.ndEntry(x)).filter(Boolean);
      return {
        source: 'nd', radio: true, cats: ['playlists', 'albums', 'artists', 'tracks', 'genres'],
        daily: list(h.daily, 20), favorites: list(h.favorites, 60), recent: list(h.recent, 12), tips: list(h.tips, 12),
        smart: list(h.smart, 60), playlists: list(h.playlists, 500),
        mixes: [this.mixItem('starred', 'starred', 'Lieblinge', '♥ markierte Titel'), this.mixItem('all', 'all', 'Zufall aus allem')],
        genres: list(h.genres, 60),
      };
    }
    const o = await this.d.mixes.overview();
    return {
      source: 'jf', radio: false, cats: [], daily: [], smart: [], favorites: [], recent: [], tips: [],
      playlists: (o.playlists || []).filter((p) => JF_ID.test(p.Id || '')).slice(0, 60)
        .map((p) => ({ type: 'music', kind: 'playlist', id: p.Id, title: str(p.Name), sub: p.ChildCount ? `${p.ChildCount} Titel` : 'Playlist', image: p.ImageTags?.Primary ? this.cover('jf', p.Id) : null })),
      mixes: [...(o.moods || []).map((m) => this.mixItem('mood', m.id, m.name, m.icon || '')), this.mixItem('all', 'all', 'Zufall aus allem')],
      genres: (o.genres || []).slice(0, 24).map((g) => this.mixItem('genre', g.name, g.name, g.count ? `${g.count} Titel` : '')),
    };
  }

  /**
   * Mixe fürs Couchdeck-Display (ESP32, wenig Speicher): nur Tagesmixe und Genre-Mixe, knapp beschrieben.
   * Jeder Eintrag trägt, was browse-act zum Abspielen braucht. Ohne Navidrome-Profil: die größten Genres aus Jellyfin.
   */
  async displayMixes(rights) {
    if (!(rights.has('music') || rights.has('browse'))) throw new BrowseError('Nicht freigegeben.');
    const { source, kind } = this.d.music();
    if (kind === 'nd') {
      const { daily, smart } = await source.playlists();
      const genre = (p) => /^couchdeck:smart:genre-/.test(p.comment || '');
      const item = (p, group, name) => ({ type: 'music', kind: 'playlist', id: p.id, name: str(name).slice(0, 40), group });
      return {
        mixes: [
          ...daily.slice(0, 10).map((p) => item(p, 'daily', p.title.replace(/^Tagesmix \d+\s*[·:-]\s*/, '') || p.title)),
          ...smart.filter(genre).slice(0, 20).map((p) => item(p, 'genre', p.title)),
        ].filter((m) => REF_ID.test(m.id)),
      };
    }
    const o = await this.d.mixes.overview();
    return { mixes: (o.genres || []).slice(0, 12).map((g) => ({ type: 'mix', kind: 'genre', id: str(g.name).slice(0, 80), name: str(g.name).slice(0, 40), group: 'genre' })) };
  }

  /** Eine Musik-Kategorie (nur mit Navidrome-Profil): { items, more } bzw. bei Playlists { groups }. */
  async musicList(a, rights) {
    if (!(rights.has('music') || rights.has('browse'))) throw new BrowseError('Nicht freigegeben.');
    const { source, kind } = this.d.music();
    if (kind !== 'nd') throw new BrowseError('Dafür braucht es ein Musik-Profil (Navidrome).');
    const r = await source.list(a);
    const map = (l) => l.map((x) => this.ndEntry(x)).filter(Boolean);
    return r.groups ? { groups: r.groups.map((g) => ({ title: g.title, items: map(g.items) })), more: false } : { items: map(r.items), more: r.more };
  }

  /** Playlist zu den Lieblings-Playlists der Musik-Startseite (auch am Fernseher) bzw. wieder weg. */
  async musicPin({ id, on }, rights) {
    if (!(rights.has('music') || rights.has('browse'))) throw new BrowseError('Nicht freigegeben.');
    if (this.d.music().kind !== 'nd') throw new BrowseError('Dafür braucht es ein Musik-Profil (Navidrome).');
    return { ...this.d.start.pin(id, on), note: on ? 'Bei den Lieblings-Playlists' : 'Von den Lieblings-Playlists entfernt' };
  }

  /** Titel-IDs eines Mixes (zufällig, bis 100). */
  async mixIds({ kind, id }) {
    const { source, kind: ck } = this.d.music();
    if (ck === 'nd') {
      if (kind === 'genre') return (await source.genreTracks(id)).map((t) => t.id);
      if (kind === 'starred') return (await source.starredTracks()).map((t) => t.id);
      if (kind === 'all') return (await source.randomAll(100)).map((t) => t.id);
      throw new BrowseError('Diesen Mix gibt es hier nicht.');
    }
    if (!['genre', 'mood', 'all'].includes(kind)) throw new BrowseError('Diesen Mix gibt es hier nicht.');
    return (await this.d.mixes.tracks({ kind, id })).map((t) => t.Id);
  }

  /** Musik starten (Weboberfläche und Wecker): Playlist, Mix oder Radio. */
  async playSource(src) {
    const h = this.d.handlers;
    if (src.kind === 'radio') {
      if (this.d.music().kind === 'nd') return h['nd:radio']({});
      return h['music:random-all']();
    }
    const ids = src.kind === 'playlist' ? await this.musicIds({ kind: 'playlist', id: src.id }) : await this.mixIds(src);
    if (!ids.length) throw new BrowseError('Keine Musik gefunden.');
    return h['music:play-ids']({ ids, shuffle: src.kind !== 'playlist', ...(['playlist', 'genre'].includes(src.kind) ? { from: { kind: src.kind, id: src.id } } : {}) });
  }


  /** Startseite „Stöbern“: Weiterschauen, Später am TV, eigene Anfragen und Musikwünsche. */
  async home(rights) {
    const out = { resume: [], later: [], ytLater: [], requests: null, wishes: null, seerr: this.d.seerr.configured, lidarr: this.d.lidarr.configured, youtube: !!this.d.yt.available };
    if (!rights.has('browse')) return out;
    const jf = this.d.jf;
    const [resume, nextUp, later] = await Promise.all([
      jf.resume(12).catch(() => ({ Items: [] })), jf.nextUp(12).catch(() => ({ Items: [] })), this.laterItems().catch(() => []),
    ]);
    const seen = new Set();
    out.resume = [...(resume.Items || []), ...(nextUp.Items || [])].filter((it) => !seen.has(it.Id) && seen.add(it.Id)).map((it) => this.video(it)).filter(Boolean).slice(0, 16);
    out.later = later;
    out.ytLater = (this.d.yt.decorate(this.d.yt.settings.watchLater || []) || []).slice(0, 30).map((e) => this.ytItem(e)).filter(Boolean);
    if (this.d.seerr.configured) out.requests = await this.d.seerr.myRequests().then((l) => l.slice(0, 12).map((r) => ({ ...this.seerrItem({ ...r, id: r.tmdbId }), requestStatus: r.requestStatus }))).catch(() => null);
    if (this.d.lidarr.configured) out.wishes = await this.d.lidarr.wishes().then((l) => l.slice(0, 12).map((w) => this.lidarrItem(w))).catch(() => null);
    return out;
  }

  lidarrItem(a) {
    return { type: 'lidarr', kind: 'album', id: a.id, title: str(a.title), sub: [a.artist, a.year].filter(Boolean).join(' · '), image: httpsImg(a.cover), state: a.state || null, from: a.from || null };
  }

  /** Merkliste mit frischen Daten aus Jellyfin (Jellyfin-Einträge); Gesehenes (Filme, Folgen) fällt heraus. */
  async laterRaw() {
    const ids = this.d.watchlist.ids();
    if (!ids.length) return [];
    const r = await this.d.jf.items({ ids: ids.join(','), fields: 'PrimaryImageAspectRatio,UserData' });
    const byId = new Map((r.Items || []).map((it) => [it.Id, it]));
    const out = [];
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) continue;
      if (it.UserData?.Played && it.Type !== 'Series') { this.d.watchlist.remove(id); continue; }
      out.push(it);
    }
    return out;
  }

  async laterItems() { return (await this.laterRaw()).map((it) => this.video(it)).filter(Boolean); }

  /** Suche je Bereich: all (Mediathek + Musik + Seerr), video, music, youtube, seerr, lidarr. */
  async search({ q, scope = 'all', kind: only = null }, rights) {
    const term = String(q || '').trim().slice(0, 100);
    if (term.length < 2) return { q: term };
    const browse = rights.has('browse');
    if (!browse && scope !== 'music' && scope !== 'all') throw new BrowseError('Nur Musik ist ohne Koppeln freigegeben.');
    const want = (s) => scope === s || (scope === 'all' && s !== 'youtube' && s !== 'lidarr');
    const out = { q: term };
    const jobs = [];
    if (browse && want('video')) {
      jobs.push(this.d.jf.items({ searchTerm: term, recursive: true, limit: 40, includeItemTypes: VIDEO_TYPES, fields: 'UserData' })
        .then((r) => { out.video = (r.Items || []).map((it) => this.video(it)).filter(Boolean); }).catch((e) => { out.videoError = e.message; }));
    }
    if (want('music')) {
      const { source, kind } = this.d.music();
      const pick = (k, list, n) => (only && only !== k ? [] : (list || []).slice(0, only ? 60 : n).map((x) => (kind === 'nd' ? this.ndEntry(x) : this.musicItem(x, kind))).filter(Boolean));
      jobs.push((kind === 'nd' ? source.find(term, { kind: only }) : this.jfFind(source, term)).then((r) => {
        out.music = { playlists: pick('playlists', r.playlists, 12), artists: pick('artists', r.artists, 8), albums: pick('albums', r.albums, 16), tracks: pick('tracks', r.tracks, 20) };
      }).catch((e) => { out.musicError = e.message; }));
    }
    if (browse && want('seerr') && this.d.seerr.configured) {
      jobs.push(this.d.seerr.search(term, 1).then((r) => { out.seerr = (r.results || []).map((x) => this.seerrItem(x)).filter((x) => x && x.status !== 5).slice(0, 20); })
        .catch((e) => { out.seerrError = e.message; }));
    }
    if (browse && scope === 'youtube') {
      if (!this.d.yt.available) out.youtubeError = 'YouTube ist an diesem Couchdeck nicht verfügbar.';
      else jobs.push(this.d.yt.search(term, 'video').then((r) => { out.youtube = this.d.yt.decorate(r.entries || []).map((e) => this.ytItem(e)).filter(Boolean); })
        .catch((e) => { out.youtubeError = 'YouTube: ' + e.message; }));
    }
    if (browse && scope === 'lidarr') {
      if (!this.d.lidarr.configured) out.lidarrError = 'Lidarr ist noch nicht mit Couchdeck verbunden.';
      else jobs.push(this.d.lidarr.lookup(term).then((l) => { out.lidarr = l.map((a) => this.lidarrItem(a)); }).catch((e) => { out.lidarrError = e.message; }));
    }
    await Promise.all(jobs);
    return out;
  }

  /** Jellyfin durchsucht Playlists nicht mit: nach Namen aus der Übersicht ergänzen. */
  async jfFind(source, term) {
    const [r, o] = await Promise.all([source.search(term), this.d.mixes?.overview().catch(() => null)]);
    const t = term.toLowerCase();
    return { ...r, playlists: (o?.playlists || []).filter((p) => JF_ID.test(p.Id || '') && String(p.Name || '').toLowerCase().includes(t))
      .map((p) => ({ kind: 'playlist', id: p.Id, title: p.Name, songCount: p.ChildCount, cover: p.ImageTags?.Primary ? p.Id : null })) };
  }

  /** Details für das Blatt am Mobilgerät. */
  async detail({ type, id, kind }, rights) {
    if (type === 'music') {
      const { source, kind: ck } = this.d.music();
      if (kind === 'album') {
        const r = await source.album(id);
        return { tracks: (r.tracks || []).slice(0, 200).map((t) => this.musicItem(t, ck)).filter(Boolean) };
      }
      if (kind === 'playlist') {
        const tracks = ck === 'nd' ? (await source.playlist(id)).tracks.slice(0, 200) : ((await this.d.mixes.tracks({ kind: 'playlist', id })) || []).slice(0, 200)
          .map((t) => ({ kind: 'track', id: t.Id, title: t.Name, artist: (t.Artists || [])[0] || t.AlbumArtist, album: t.Album, albumId: t.AlbumId, duration: t.RunTimeTicks ? t.RunTimeTicks / TICKS : null }));
        return { ...(ck === 'nd' ? { pinned: this.d.start.isPinned(id) } : {}), tracks: tracks.map((t) => this.musicItem({ ...t, kind: 'track' }, ck)).filter(Boolean) };
      }
      if (kind === 'artist') {
        const r = await source.artist(id);
        return { albums: (r.albums || []).slice(0, 60).map((a) => this.musicItem(a, ck)).filter(Boolean), tracks: (r.tracks || []).slice(0, 20).map((t) => this.musicItem(t, ck)).filter(Boolean) };
      }
      return {};
    }
    if (!rights.has('browse')) throw new BrowseError('Nicht freigegeben.');
    if (type === 'jf') {
      const it = await this.d.jf.item(id);
      const base = this.video(it);
      if (!base) throw new BrowseError('Nicht gefunden.');
      const ud = it.UserData || {};
      const d = {
        ...base,
        overview: str(it.Overview, 2000) || null,
        year: it.ProductionYear || null,
        runtime: it.RunTimeTicks ? Math.round(it.RunTimeTicks / TICKS / 60) : null,
        genres: (it.Genres || []).slice(0, 5).map((g) => str(g, 40)),
        resume: ud.PlaybackPositionTicks > 0 ? Math.round(ud.PlaybackPositionTicks / TICKS) : 0,
        rating: Number.isFinite(it.CommunityRating) ? Math.round(it.CommunityRating * 10) / 10 : null,
      };
      if (base.kind === 'series') {
        const n = await this.d.jf.get('/Shows/NextUp', { userId: this.d.jf.userId, seriesId: id, limit: 1, enableResumable: true }).catch(() => null);
        const ep = n?.Items?.[0];
        d.next = ep ? this.video(ep) : null;
      }
      return d;
    }
    if (type === 'seerr') {
      const r = await this.d.seerr.details(kind, id);
      return {
        ...this.seerrItem(r), overview: str(r.overview, 2000) || null,
        seasons: (r.seasons || []).filter((s) => s.seasonNumber > 0).map((s) => ({ n: s.seasonNumber, status: s.status || 1 })),
      };
    }
    if (type === 'yt') {
      const e = this.ytCache.get(id);
      return e ? { ...this.ytItem(e) } : { type: 'yt', id, title: 'YouTube-Video', later: this.d.yt.isWatchLater(id) };
    }
    return {};
  }

  // ---------- Aktionen ----------

  /** Aktion vom Mobilgerät: play | resume | restart | open | next | queue | later | request | want. */
  async act(a, who) {
    const r = who.rights;
    const music = a.type === 'music';
    if (music || a.type === 'mix' ? !(r.has('music') || r.has('browse')) : !r.has('browse')) throw new BrowseError('Nicht freigegeben.');
    const h = this.d.handlers;
    if (a.type === 'mix') {
      if (!(r.has('music') || r.has('browse'))) throw new BrowseError('Nicht freigegeben.');
      await this.playSource({ kind: a.kind, id: a.id });
      return { note: 'Läuft' };
    }
    if (music && a.action === 'radio') {
      if (this.d.music().kind !== 'nd') throw new BrowseError('Radio braucht ein Musik-Profil (Navidrome).');
      if (a.kind === 'playlist') throw new BrowseError('Radio geht ab einem Titel, Album oder Künstler.');
      await h['nd:radio']({ kind: a.kind, id: a.id });
      return { note: 'Radio läuft' };
    }
    if (music) {
      const ids = await this.musicIds(a);
      const from = a.kind === 'playlist' ? { from: { kind: 'playlist', id: a.id } } : {};
      if (a.action === 'shuffle') { await h['music:play-ids']({ ids, shuffle: true, ...from }); return { note: 'Läuft gemischt' }; }
      if (a.action === 'play') {
        if (a.kind === 'album') await h['music:play']({ albumId: a.id });
        else if (a.kind === 'track' && a.albumId) await h['music:play']({ albumId: a.albumId, trackId: a.id });
        else if (a.kind === 'playlist') await h['music:play-ids']({ ids, index: Number.isInteger(a.index) ? Math.min(a.index, ids.length - 1) : 0, ...from });
        else await h['music:play-ids']({ ids, shuffle: a.kind === 'artist' });
        return { note: 'Läuft' };
      }
      if (a.action === 'next' || a.action === 'queue') {
        const res = await h['music:enqueue']({ ids, next: a.action === 'next' });
        return { note: res?.started ? 'Läuft' : a.action === 'next' ? 'Kommt als Nächstes' : 'In der Warteschlange' };
      }
      throw new BrowseError('Unbekannte Aktion.');
    }
    if (a.type === 'jf') {
      if (a.action === 'later') {
        const it = await this.d.jf.item(a.id);
        const on = this.d.watchlist.toggle({ id: a.id, title: it?.Name || '', from: who.name });
        return { later: on, note: on ? 'Für später am TV gemerkt' : 'Von der Merkliste entfernt' };
      }
      return this.onTv({ type: 'jf', action: a.action, id: a.id }, who);
    }
    if (a.type === 'yt') {
      const entry = this.ytCache.get(a.id) || { kind: 'video', id: a.id, url: `https://www.youtube.com/watch?v=${a.id}`, title: 'YouTube-Video', thumb: `https://i.ytimg.com/vi/${a.id}/hqdefault.jpg` };
      if (a.action === 'later') {
        const res = this.d.yt.toggleWatchLater(entry);
        return { later: !!res?.watchLater, note: res?.watchLater ? 'Für später am TV gemerkt' : 'Von der Merkliste entfernt' };
      }
      return this.onTv({ type: 'yt', action: 'play', entry }, who);
    }
    if (a.type === 'seerr') {
      if (a.action === 'request') {
        if (!this.d.seerr.configured) throw new BrowseError('Seerr ist noch nicht mit Couchdeck verbunden.');
        await this.d.seerr.createRequest({ mediaType: a.kind, mediaId: a.id, seasons: a.kind === 'tv' ? (a.seasons?.length ? a.seasons : null) : undefined });
        this.d.notify?.(`${who.name}: angefragt`);
        return { note: 'Angefragt' };
      }
      if (a.action === 'open') return this.onTv({ type: 'seerr', action: 'open', id: a.id, kind: a.kind }, who);
      throw new BrowseError('Unbekannte Aktion.');
    }
    if (a.type === 'lidarr' && a.action === 'want') {
      const res = await this.d.lidarr.want(a.id, { from: who.name });
      if (res.state !== 'have') this.d.notify?.(`${who.name}: Album gewünscht`);
      return { note: res.note, state: res.state };
    }
    throw new BrowseError('Unbekannte Aktion.');
  }

  async musicIds(a) {
    const { source } = this.d.music();
    if (a.kind === 'track') return [a.id];
    if (a.kind === 'playlist') {
      if (this.d.music().kind === 'nd') return (await source.playlist(a.id)).tracks.map((t) => t.id);
      return (await this.d.mixes.tracks({ kind: 'playlist', id: a.id })).map((t) => t.Id);
    }
    if (a.kind === 'album') return (await source.album(a.id)).tracks.map((t) => t.id);
    if (a.kind === 'artist') return (await source.artist(a.id)).tracks.map((t) => t.id);
    throw new BrowseError('Unbekannte Aktion.');
  }

  /** Am Fernseher öffnen/abspielen; ist er aus, merken und beim Einschalten nachholen. */
  async onTv(job, who) {
    if (!this.d.screen()) {
      this.savePending(job);
      this.d.notify?.(`${who.name}: wartet auf den Fernseher`);
      return { pending: true, note: 'Fernseher einschalten – es startet dann von selbst.' };
    }
    await this.run(job);
    return { note: job.action === 'open' ? 'Am Fernseher geöffnet' : 'Läuft am Fernseher' };
  }

  async run(job) {
    const h = this.d.handlers;
    if (job.type === 'yt') return h['yt:play']({ entries: [job.entry], startIndex: 0 });
    if (job.type === 'seerr') return this.d.openOnTv({ type: 'seerr', id: job.id, mediaType: job.kind });
    if (job.type !== 'jf') throw new BrowseError('Unbekannte Aktion.');
    if (job.action === 'open') return this.d.openOnTv({ type: 'jf', id: job.id });
    let it = await this.d.jf.item(job.id);
    if (it.Type === 'Series') {
      const n = await this.d.jf.get('/Shows/NextUp', { userId: this.d.jf.userId, seriesId: it.Id, limit: 1, enableResumable: true }).catch(() => null);
      if (!n?.Items?.[0]) return this.d.openOnTv({ type: 'jf', id: job.id });
      it = n.Items[0];
    }
    if (!['Movie', 'Episode', 'Video', 'MusicVideo'].includes(it.Type)) return this.d.openOnTv({ type: 'jf', id: it.Id });
    const pos = it.UserData?.PlaybackPositionTicks || 0;
    return h['player:play']({ ids: [it.Id], startTicks: job.action === 'restart' ? 0 : pos });
  }

  savePending(job) {
    const tmp = this.d.pendingFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ job, at: this.d.now() }), { mode: 0o600 });
    fs.renameSync(tmp, this.d.pendingFile);
  }

  /** Vom Fernseher beim Start: wartenden Auftrag (höchstens 10 Minuten alt) ausführen. */
  async runPending() {
    let p = null;
    try { p = JSON.parse(fs.readFileSync(this.d.pendingFile, 'utf8')); } catch { return null; }
    fs.rmSync(this.d.pendingFile, { force: true });
    if (!p?.job || !(this.d.now() - p.at < PENDING_MS)) return null;
    await this.run(p.job);
    return p.job.type;
  }
}

module.exports = { Browse, BrowseError, JF_ID, YT_ID };
