'use strict';
// Seerr-Client: Entdecken, Suchen, Details, Anfragen stellen und eigene Anfragen anzeigen.
// Zugang über den API-Key (X-Api-Key) aus seerr.json; Anfragen werden im Namen des
// Seerr-Benutzers gestellt, der zum angemeldeten Jellyfin-Benutzer gehört (nicht als Admin).
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { modeOf, seerrTitle, needsGerman } = require('./titles');

const KEY_FILE = path.join(config.DIR, 'seerr.json');
const TITLE_FILE = path.join(config.DIR, 'seerr-titel.json'); // deutsche Titel (Zwischenspeicher)
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
// Seerr-Berechtigungen (Bitmaske)
const REQ_PENDING = 1;
// Entdecken: Sortierungen und Zeiträume (Seerr reicht sie an TMDB weiter)
const DISCOVER_SORT = { popular: 'popularity.desc', top: 'vote_average.desc' };
const DECADES = { 2020: ['2020-01-01', '2029-12-31'], 2010: ['2010-01-01', '2019-12-31'], 2000: ['2000-01-01', '2009-12-31'],
  1990: ['1990-01-01', '1999-12-31'], 1980: ['1980-01-01', '1989-12-31'], old: ['1900-01-01', '1979-12-31'] };
// Serien, die unter „Beliebt“ nur stören: Nachrichten, Reality, Soaps, Talkshows (TMDB-Genre-IDs)
const TV_NOISE = new Set([10763, 10764, 10766, 10767]);

function requestMatches(request, expected) {
  return request.status === expected.status &&
    JSON.stringify((request.seasons || []).map(entry => entry.seasonNumber).sort((a, b) => a - b)) ===
      JSON.stringify(expected.seasons);
}

function readKeyFile() {
  try { return JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')); } catch { return null; }
}

class Seerr {
  constructor(jf) {
    this.jf = jf;
    this.userCache = null; // { jellyfinUserId, seerrUser }
  }

  get settings() {
    // Zugang von StackPilot (integration.json) hat Vorrang; seerr.json bleibt der Weg ohne StackPilot.
    const link = config.integration()?.seerr;
    const k = link?.url ? link : readKeyFile();
    return { url: (k?.url || process.env.COUCHDECK_SEERR_URL || 'http://127.0.0.1:5055').replace(/\/$/, ''), apiKey: k?.apiKey || null, personal: k?.personalSession === true };
  }

  get configured() { return this.settings.personal || !!this.settings.apiKey; }

  async personalSession(url) {
    const token = this.jf.token;
    if (!token || !this.jf.userId) throw new Error('Zuerst bei Jellyfin anmelden');
    if (this.session?.token === token && this.session?.url === url) return this.session;
    if (this.sessionLogin?.token === token && this.sessionLogin?.url === url) return this.sessionLogin.promise;
    const login = { token, url };
    login.promise = (async () => {
      const state = { token, url, cookies: new Map() };
      await this.send(url, 'GET', '/status', {}, state);
      const { code, secret } = await this.send(url, 'POST', '/auth/jellyfin/quickconnect/initiate', {}, state);
      if (!/^\d{6}$/.test(code) || typeof secret !== 'string' || !secret)
        throw new Error('Seerr hat keinen Quick-Connect-Code geliefert');
      if (this.jf.token !== token) throw new Error('Jellyfin-Konto wurde gewechselt');
      await this.jf.post('/QuickConnect/Authorize', undefined, { code });
      await this.send(url, 'POST', '/auth/jellyfin/quickconnect/authenticate', { body: { secret } }, state);
      const me = await this.send(url, 'GET', '/auth/me', {}, state);
      const norm = (value) => String(value || '').toLowerCase().replaceAll('-', '');
      if (this.jf.token !== token || !me.jellyfinUserId ||
          norm(me.jellyfinUserId) !== norm(this.jf.userId) || (me.permissions & 3) !== 0)
        throw new Error('Seerr-Konto stimmt nicht mit dem Wohnzimmer-Konto überein');
      this.session = state;
      return state;
    })();
    this.sessionLogin = login;
    try { return await login.promise; }
    finally { if (this.sessionLogin === login) this.sessionLogin = null; }
  }

  async request(method, p, options = {}) {
    const { url, apiKey, personal } = this.settings;
    if (!personal && !apiKey) throw new Error('Seerr ist noch nicht verbunden');
    const session = personal ? await this.personalSession(url) : null;
    try { return await this.send(url, method, p, options, session, apiKey); }
    catch (error) {
      if (error.status === 401 && this.session === session) this.session = null;
      throw error;
    }
  }

  async send(url, method, p, { query, body }, session, apiKey) {
    // Wie die Seerr-Weboberfläche: Werte mit encodeURIComponent (Leerzeichen = %20).
    // URLSearchParams würde Leerzeichen als "+" schicken – Seerr antwortet darauf mit einer HTML-Fehlerseite.
    const qs = Object.entries(query || {}).filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
    const u = url + '/api/v1' + p + (qs ? `?${qs}` : '');
    const res = await fetch(u, {
      method,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        ...(session ? {
          Cookie: [...session.cookies].map(([key, value]) => `${key}=${value}`).join('; '),
          ...(session.cookies.has('XSRF-TOKEN') ? {
            'XSRF-TOKEN': decodeURIComponent(session.cookies.get('XSRF-TOKEN')),
          } : {}),
        } : apiKey ? { 'X-Api-Key': apiKey } : {}),
      },
      redirect: 'error',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (session) for (const header of res.headers.getSetCookie()) {
      const pair = header.split(';')[0], index = pair.indexOf('=');
      if (index > 0) session.cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) throw Object.assign(new Error(data?.message || `Seerr: HTTP ${res.status}`), { status: res.status });
    return data;
  }

  /** Seerr-Benutzer zum angemeldeten Jellyfin-Benutzer finden. */
  async currentUser() {
    const jfId = this.jf.userId;
    const jfName = this.jf.cfg.auth?.userName;
    if (!jfId) throw new Error('Nicht bei Jellyfin angemeldet');
    if (this.settings.personal) return this.request('GET', '/auth/me');
    if (this.userCache?.jellyfinUserId === jfId) return this.userCache.seerrUser;
    const norm = (s) => String(s || '').toLowerCase().replace(/-/g, '');
    let found = null;
    for (let skip = 0; skip < 1000 && !found; skip += 100) {
      const res = await this.request('GET', '/user', { query: { take: 100, skip } });
      const list = res?.results || [];
      found = list.find((u) => norm(u.jellyfinUserId) === norm(jfId))
        || list.find((u) => jfName && [u.jellyfinUsername, u.username, u.displayName].some((n) => norm(n) === norm(jfName)));
      if (list.length < 100) break;
    }
    if (!found) throw new Error(`Kein Seerr-Benutzer für „${jfName}“ gefunden – einmal in Seerr anmelden bzw. importieren`);
    this.userCache = { jellyfinUserId: jfId, seerrUser: found };
    return found;
  }

  async status() {
    if (!this.configured) return { configured: false };
    const me = await this.currentUser();
    let quota = null;
    try { quota = await this.request('GET', `/user/${me.id}/quota`); } catch { /* optional */ }
    return { configured: true, managed: this.managed, user: { id: me.id, name: me.displayName || me.username || me.jellyfinUsername }, quota };
  }

  static simplify(r) {
    if (r?.mediaType === 'person') {
      return {
        id: r.id,
        mediaType: 'person',
        title: r.name || '',
        poster: r.profilePath ? TMDB_IMG + 'w300' + r.profilePath : '',
        knownFor: (r.knownFor || []).map((k) => k.title || k.name).filter(Boolean).slice(0, 3),
        status: 1,
      };
    }
    if (!r || (r.mediaType !== 'movie' && r.mediaType !== 'tv')) return null;
    const date = r.releaseDate || r.firstAirDate || '';
    return {
      id: r.id,
      mediaType: r.mediaType,
      title: r.title || r.name || r.originalTitle || r.originalName,
      origTitle: r.originalTitle || r.originalName || '',
      origLang: r.originalLanguage || '',
      year: date ? date.slice(0, 4) : '',
      overview: r.overview || '',
      poster: r.posterPath ? TMDB_IMG + 'w342' + r.posterPath : '',
      backdrop: r.backdropPath ? TMDB_IMG + 'w1280' + r.backdropPath : '',
      rating: r.voteAverage || null,
      status: r.mediaInfo?.status || 1,
      jellyfinId: r.mediaInfo?.jellyfinMediaId || null,
    };
  }

  /** Person (Schauspieler/Regie) mit allen Filmen und Serien, inkl. Verfügbarkeit. */
  async person(id) {
    const [p, credits] = await Promise.all([
      this.request('GET', `/person/${Number(id)}`, { query: { language: 'de' } }),
      this.request('GET', `/person/${Number(id)}/combined_credits`, { query: { language: 'de' } }),
    ]);
    const seen = new Set();
    const items = [...(credits?.cast || []), ...(credits?.crew || []).filter((c) => c.job === 'Director')]
      .filter((c) => (c.mediaType === 'movie' || c.mediaType === 'tv') && !seen.has(c.mediaType + c.id) && seen.add(c.mediaType + c.id))
      .map((c) => ({ ...Seerr.simplify(c), role: c.character || c.job || '', popularity: c.popularity || 0 }))
      .sort((a, b) => (b.popularity - a.popularity));
    return {
      id: p.id, name: p.name, biography: p.biography || '', department: p.knownForDepartment || '',
      photo: p.profilePath ? TMDB_IMG + 'w300' + p.profilePath : '', items,
    };
  }

  async trending(page = 1) {
    const res = await this.request('GET', '/discover/trending', { query: { page, language: 'de' } });
    return { page: res.page, totalPages: res.totalPages, results: await this.titled((res.results || []).map(Seerr.simplify).filter(Boolean)) };
  }

  /**
   * Titel nach der Einstellung Titelsprache setzen. Seerr liefert englisch; deutsche Titel kommen aus /movie|tv/<id>
   * mit language=de, werden gemerkt (seerr-titel.json) und höchstens ~2,5 s abgewartet – der Rest folgt beim nächsten Mal.
   */
  async titled(list) {
    const mode = modeOf(config.get());
    const cache = this.titleCache();
    const missing = list.filter((it) => needsGerman(it, mode) && !cache.has(`${it.mediaType}:${it.id}`));
    if (missing.length) {
      const jobs = [];
      let i = 0;
      const worker = async () => {
        while (i < missing.length) {
          const it = missing[i++];
          const d = await this.request('GET', `/${it.mediaType}/${it.id}`, { query: { language: 'de' } }).catch(() => null);
          const t = d && (d.title || d.name);
          if (t) cache.set(`${it.mediaType}:${it.id}`, t);
        }
      };
      for (let k = 0; k < 6; k++) jobs.push(worker());
      const all = Promise.all(jobs).then(() => this.saveTitles());
      await Promise.race([all, new Promise((res) => setTimeout(res, 2500))]);
    }
    for (const it of list) {
      if (it.mediaType !== 'movie' && it.mediaType !== 'tv') continue;
      it.deTitle = cache.get(`${it.mediaType}:${it.id}`) || null;
      it.title = seerrTitle(it, mode);
    }
    return list;
  }

  titleCache() {
    if (!this.titles) {
      this.titles = new Map();
      try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(TITLE_FILE, 'utf8')))) if (typeof v === 'string') this.titles.set(k, v); } catch { /* noch keine */ }
    }
    return this.titles;
  }

  saveTitles() {
    const m = this.titles;
    if (!m) return;
    while (m.size > 8000) m.delete(m.keys().next().value);
    try {
      const tmp = TITLE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(m)), { mode: 0o600 });
      fs.renameSync(tmp, TITLE_FILE);
    } catch { /* nur ein Zwischenspeicher */ }
  }

  /**
   * Entdecken: type 'all' | 'movie' | 'tv', sort 'trends' | 'popular' | 'top' | 'upcoming', Genre (TMDB-ID, nur mit Art)
   * und Jahrzehnt. Wichtig: kein language=de – das filtert bei Seerr auf deutsche Originalsprache.
   * „Alle“ (außer Trends) mischt Filme und Serien derselben Seite.
   */
  async discover({ type = 'all', sort = 'trends', page = 1, genre = null, decade = null } = {}) {
    page = Math.max(1, Math.min(500, Number(page) || 1));
    if (sort === 'trends') {
      const r = await this.trending(page);
      return { ...r, results: r.results.filter((x) => (type === 'all' || x.mediaType === type) && x.status !== 5) };
    }
    const one = async (t) => {
      const q = { page };
      if (sort !== 'upcoming') q.sortBy = DISCOVER_SORT[sort] || DISCOVER_SORT.popular;
      if (sort === 'top') q.voteCountGte = t === 'tv' ? 500 : 2000;
      if (sort === 'popular' && t === 'tv') q.voteCountGte = 100;
      if (genre && type !== 'all') q.genre = Number(genre);
      const span = DECADES[decade];
      if (span && sort !== 'upcoming') Object.assign(q, t === 'tv' ? { firstAirDateGte: span[0], firstAirDateLte: span[1] } : { primaryReleaseDateGte: span[0], primaryReleaseDateLte: span[1] });
      const base = t === 'tv' ? '/discover/tv' : '/discover/movies';
      const res = await this.request('GET', sort === 'upcoming' ? `${base}/upcoming` : base, { query: q });
      const list = (res.results || []).filter((x) => t !== 'tv' || !(x.genreIds || []).some((g) => TV_NOISE.has(g)));
      const items = list.map((x) => Seerr.simplify({ mediaType: t, ...x })).filter((x) => x && x.status !== 5); // schon Vorhandenes raus
      return { page: res.page || page, totalPages: res.totalPages || 1, results: await this.titled(items) };
    };
    if (type !== 'all') return one(type);
    const [m, t] = await Promise.all([one('movie'), one('tv')]);
    const results = [];
    for (let i = 0; i < Math.max(m.results.length, t.results.length); i++) results.push(...[m.results[i], t.results[i]].filter(Boolean));
    return { page, totalPages: Math.max(m.totalPages, t.totalPages), results };
  }

  /** Genres für Filme bzw. Serien (deutsch, kurz gemerkt). */
  async genres(type) {
    const t = type === 'tv' ? 'tv' : 'movie';
    this.genreCache ||= {};
    if (!this.genreCache[t]) {
      const list = await this.request('GET', `/genres/${t}`, { query: { language: 'de' } });
      this.genreCache[t] = (list || []).filter((g) => !TV_NOISE.has(g.id) && g.name !== 'TV-Film').map((g) => ({ id: g.id, name: g.name }));
    }
    return this.genreCache[t];
  }

  async search(query, page = 1) {
    const res = await this.request('GET', '/search', { query: { query, page, language: 'de' } });
    return { page: res.page, totalPages: res.totalPages, results: await this.titled((res.results || []).map(Seerr.simplify).filter(Boolean)) };
  }

  async details(mediaType, id) {
    const me = await this.currentUser().catch(() => null);
    const d = await this.request('GET', `/${mediaType === 'tv' ? 'tv' : 'movie'}/${id}`, { query: { language: 'de' } });
    const base = Seerr.simplify({ ...d, mediaType });
    // language=de: d.title ist schon deutsch; Original/Englisch nach der Einstellung
    base.deTitle = base.title;
    base.title = seerrTitle(base, modeOf(config.get()));
    const seasonStatus = new Map((d.mediaInfo?.seasons || []).map((s) => [s.seasonNumber, s.status]));
    // offene Anfragen (Staffeln) mitzählen
    for (const req of d.mediaInfo?.requests || []) {
      if (req.status === 3) continue; // abgelehnt
      for (const s of req.seasons || []) if (!seasonStatus.has(s.seasonNumber)) seasonStatus.set(s.seasonNumber, 2);
    }
    return {
      ...base,
      managed: this.managed,
      genres: (d.genres || []).map((g) => g.name),
      runtime: d.runtime || d.episodeRunTime?.[0] || null,
      seasons: mediaType === 'tv'
        ? (d.seasons || []).filter((s) => s.seasonNumber > 0).map((s) => ({
          number: s.seasonNumber, name: s.name, episodes: s.episodeCount, status: seasonStatus.get(s.seasonNumber) || 1,
        }))
        : null,
      requests: (d.mediaInfo?.requests || []).map((r) => ({
        id: r.id, status: r.status, by: r.requestedBy?.displayName,
        mine: me ? r.requestedBy?.id === me.id : false, canCancel: me ? this.canCancel(me, r) : false,
        seasons: (r.seasons || []).map((x) => x.seasonNumber),
      })),
    };
  }

  /**
   * Darf der aktuelle Benutzer diese Anfrage zurückziehen? Eigene Anfragen immer – auch schon
   * freigegebene: Couchdecks Benutzer bekommt Anfragen meist automatisch freigegeben, sonst
   * ließe sich eine versehentliche Anfrage nie zurücknehmen. (Couchdeck spricht Seerr mit dem
   * API-Schlüssel an und darf das.) Fremde Anfragen bleiben tabu.
   */
  canCancel(me, req) {
    if (!req || req.requestedBy?.id !== me.id) return false; // nur eigene Anfragen
    // Mit eigener Seerr-Sitzung (ohne API-Schlüssel) zieht nur StackPilot freigegebene Anfragen zurück
    return !(this.settings.personal && req.status !== REQ_PENDING && !this.managed);
  }

  async cancelRequest(requestId, expected) {
    const me = await this.currentUser();
    const req = await this.request('GET', `/request/${Number(requestId)}`);
    if (req?.requestedBy?.id !== me.id) throw new Error('Nur eigene Anfragen können zurückgezogen werden');
    if (expected && !requestMatches(req, expected)) throw new Error('Die Anfrage wurde inzwischen geändert. Erneut auswählen.');
    if (this.settings.personal && req.status !== REQ_PENDING) {
      const result = await this.managedMedia({ action: 'request-cancel', requestId, confirmation: 'OK', expected });
      if (!result) throw new Error('Freigegebene Anfragen lassen sich nur in Seerr selbst zurückziehen');
    } else await this.request('DELETE', `/request/${Number(requestId)}`);
    return { ok: true, wasApproved: req.status !== REQ_PENDING };
  }

  get managed() {
    return !!this.jf.token && this.jf.token === config.integration?.()?.auth?.token;
  }

  filmLimit(value) {
    if (value !== undefined) {
      if (!this.managed || !Number.isFinite(value) || value < 0 || value > 200 ||
          !Number.isInteger(value * 2)) throw new Error('Ungültige Film-Größenobergrenze');
      config.update({ filmMaxGiB: value });
    }
    return this.managed ? config.get().filmMaxGiB || 0 : null;
  }

  async managedMedia(body) {
    if (!this.managed) return null;
    const response = await fetch('http://127.0.0.1:5173/api/couchdeck/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Couchdeck-Token': this.jf.token },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
    });
    if ([401, 403, 404].includes(response.status) && body.action === 'episodes') return null;
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'StackPilot konnte die Folge nicht bearbeiten');
    return result;
  }

  async seasonEpisodes({ seriesId, season, requestId, episodeCount }) {
    if (!Number.isSafeInteger(seriesId) || seriesId < 1 ||
        !Number.isSafeInteger(season) || season < 1) throw new Error('Ungültige Serie oder Staffel');
    let confirmed = null;
    if (Number.isSafeInteger(requestId) && requestId > 0) {
      const managed = await this.managedMedia({ action: 'episodes', requestId, season });
      if (managed) {
        confirmed = managed.episodes;
        if (!Number.isSafeInteger(episodeCount) || confirmed.length >= episodeCount) return confirmed;
      }
    }
    try {
      const data = await this.request('GET', `/tv/${seriesId}/season/${season}`, { query: { language: 'de' } });
      if (!Array.isArray(data?.episodes)) throw new Error('Seerr meldet keine Folgenliste');
      const metadata = data.episodes.map(episode => ({
        number: episode.episodeNumber, title: episode.name || '', airDate: episode.airDate || episode.air_date || null,
        // Ohne StackPilot gibt es keine Einzelfolgen-Downloads – dann auch keinen Hinweis darauf.
        searchBlocker: confirmed ? 'Sonarr meldet diese Folge noch nicht.' : !this.managed ? null :
          'Für den Einzelfolgen-Download braucht diese Serie eine genehmigte eigene Anfrage im verwalteten Stack.',
      }));
      if (!confirmed) return metadata;
      const byNumber = new Map(metadata.filter(episode => Number.isSafeInteger(episode.number) && episode.number > 0)
        .map(episode => [episode.number, episode]));
      for (const episode of confirmed)
        byNumber.set(episode.number, { ...episode, airDate: episode.airDate || byNumber.get(episode.number)?.airDate || null });
      return [...byNumber.values()].sort((a, b) => a.number - b.number);
    } catch (error) {
      if (confirmed) return confirmed;
      throw error;
    }
  }

  async cancelSeason({ requestId, seasons, expected }) {
    if (!Number.isSafeInteger(requestId) || requestId < 1 ||
        !Array.isArray(seasons) || !seasons.length || seasons.length > 100 ||
        seasons.some(number => !Number.isSafeInteger(number) || number < 1))
      throw new Error('Ungültige Staffelauswahl oder Anfrage');
    const me = await this.currentUser();
    const norm = (value) => String(value || '').toLowerCase().replace(/-/g, '');
    if (!this.jf.userId || norm(me.jellyfinUserId) !== norm(this.jf.userId))
      throw new Error('Jellyfin-Konto konnte nicht eindeutig zugeordnet werden');
    const route = `/request/${requestId}`;
    const request = await this.request('GET', route);
    if (request?.requestedBy?.id !== me.id || request.media?.mediaType !== 'tv' ||
        request.status !== REQ_PENDING) throw new Error('Nur eigene, noch offene Serienanfragen sind bearbeitbar');
    if (!expected || !requestMatches(request, expected)) throw new Error('Die Anfrage wurde inzwischen geändert. Erneut auswählen.');
    const selected = request.seasons?.map((entry) => entry.seasonNumber);
    const remaining = selected?.filter((number) => !seasons.includes(number));
    if (!remaining?.length || !seasons.every(number => selected.includes(number)))
      throw new Error('Die Auswahl muss zu einer offenen Anfrage gehören und mindestens eine Staffel übrig lassen.');
    const body = { mediaType: 'tv', seasons: remaining };
    for (const key of ['serverId', 'profileId', 'rootFolder', 'languageProfileId', 'tags']) {
      if (request[key] != null) body[key] = request[key];
    }
    await this.request('PUT', route, { body });
    const saved = await this.request('GET', route);
    if (saved?.seasons?.length !== remaining.length ||
        !remaining.every((number) => saved.seasons.some((entry) => entry.seasonNumber === number)))
      throw new Error('Seerr hat die verbleibenden Staffeln nicht bestätigt');
    return { ok: true };
  }

  async createRequest({ mediaType, mediaId, seasons }) {
    const me = await this.currentUser();
    const capGiB = mediaType === 'movie' ? this.filmLimit() : 0;
    if (capGiB) {
      const result = await this.managedMedia({ action: 'film-request', mediaId: Number(mediaId), userId: me.id, capGiB });
      if (!result) throw new Error('StackPilot konnte die Größenobergrenze nicht anwenden');
      return result;
    }
    const body = { mediaType, mediaId: Number(mediaId), ...(this.settings.personal ? {} : { userId: me.id }), is4k: false };
    if (mediaType === 'tv') body.seasons = seasons?.length ? seasons.map(Number) : 'all';
    const r = await this.request('POST', '/request', { body });
    return { id: r?.id, status: r?.status };
  }

  /**
   * Aktivität der eigenen Anfragen: laufende Downloads (aus Sonarr/Radarr über Seerr)
   * und kürzlich verfügbar gewordene Titel.
   */
  async activity() {
    const me = await this.currentUser();
    const res = await this.request('GET', '/request', { query: { take: 40, sort: 'modified', requestedBy: me.id } });
    this.titleCache ||= new Map();
    const title = async (m) => {
      const key = `${m.mediaType}:${m.tmdbId}`;
      if (!this.titleCache.has(key)) {
        try {
          const d = await this.request('GET', `/${m.mediaType === 'tv' ? 'tv' : 'movie'}/${m.tmdbId}`, { query: { language: 'de' } });
          this.titleCache.set(key, { title: d.title || d.name, poster: d.posterPath ? TMDB_IMG + 'w342' + d.posterPath : '', backdrop: d.backdropPath ? TMDB_IMG + 'w780' + d.backdropPath : '' });
        } catch { this.titleCache.set(key, { title: `TMDB ${m.tmdbId}`, poster: '', backdrop: '' }); }
      }
      return this.titleCache.get(key);
    };
    const downloads = []; const available = []; const seen = new Set();
    for (const r of res?.results || []) {
      const m = r.media || {};
      const key = `${m.mediaType}:${m.tmdbId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const dl = (m.downloadStatus || []).filter((x) => x.size > 0);
      if (dl.length) {
        const size = dl.reduce((a, x) => a + x.size, 0);
        const left = dl.reduce((a, x) => a + (x.sizeLeft || 0), 0);
        const eta = dl.map((x) => x.estimatedCompletionTime).filter(Boolean).sort().at(-1) || null;
        downloads.push({ key, mediaType: m.mediaType, tmdbId: m.tmdbId, ...(await title(m)), progress: size ? 1 - left / size : 0, eta, parts: dl.length });
      } else if (m.status === 5 || m.status === 4) {
        available.push({ key, mediaType: m.mediaType, tmdbId: m.tmdbId, jellyfinId: m.jellyfinMediaId || null, status: m.status, updatedAt: m.updatedAt, ...(await title(m)) });
      }
    }
    return { downloads, available };
  }

  async myRequests() {
    const me = await this.currentUser();
    const res = await this.request('GET', '/request', { query: { take: 30, sort: 'added', requestedBy: me.id } });
    const out = await Promise.all((res?.results || []).map(async (r) => {
      const m = r.media || {};
      let title = ''; let poster = '';
      try {
        const d = await this.request('GET', `/${m.mediaType === 'tv' ? 'tv' : 'movie'}/${m.tmdbId}`, { query: { language: 'de' } });
        title = d.title || d.name; poster = d.posterPath ? TMDB_IMG + 'w342' + d.posterPath : '';
      } catch { /* Titel optional */ }
      return {
        canCancel: this.canCancel(me, r),
        id: r.id, requestStatus: r.status, status: m.status || 1, mediaType: m.mediaType, tmdbId: m.tmdbId,
        title: title || `TMDB ${m.tmdbId}`, poster, createdAt: r.createdAt,
        seasons: (r.seasons || []).map((x) => x.seasonNumber), jellyfinId: m.jellyfinMediaId || null,
      };
    }));
    return out;
  }
}

module.exports = { Seerr, KEY_FILE, DECADES };
