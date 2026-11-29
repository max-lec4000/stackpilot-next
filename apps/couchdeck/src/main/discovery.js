'use strict';
// Entdecken-Feed für den YouTube-Bereich (Phase A aus DISCOVERY_FEED_CODEX.md).
// Kandidaten kommen aus menschlichen Quellen (Hacker News, The Kid Should See This, optional Reddit
// und gepflegte Playlists) und aus gezielten Themensuchen. YouTubes eigene Empfehlungen (Startseite,
// ähnliche Videos, Watch-Next, Mixe, Trends) werden NIE verwendet – YouTube dient nur zum Suchen, zum
// Lesen bewusst ausgewählter Playlists und für Metadaten (oEmbed).
// Alles bleibt lokal in discovery.json; nach außen gehen nur Suchbegriffe aus dem Themenpool.
const fs = require('fs');
const crypto = require('crypto');
const { CATEGORIES, PHRASES, allTopics } = require('./discovery-topics');

const H = 3600 * 1000;
const DAY = 24 * H;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const UA = 'Couchdeck-Discovery/1.0 (personal media client)';
const MAX_POOL = 1500;
const QUOTAS = { community: 0.30, topic: 0.25, curated: 0.20, longtail: 0.15, random: 0.10 };
const GROUP_ORDER = ['community', 'topic', 'curated', 'longtail', 'random'];
const WEIGHTS = { quality: 0.30, interest: 0.15, novelty: 0.20, longtail: 0.15, fresh: 0.10, random: 0.10 };
// Filter oben im Bereich: Kategorien + deutscher Sprachraum + „Gerade im Gespräch“ (frische Community-Funde)
const FILTERS = [['all', 'Alles'], ['talk', 'Gerade im Gespräch'], ...Object.entries(CATEGORIES), ['dach', 'Deutscher Sprachraum']];
// Automatische YouTube-Listen (Mixe, Likes, Uploads) sind keine menschliche Kuration
const AUTO_LIST = /^(RD|UL|LL|WL|UU|FL|OLAK)/;

// ---------- Video-IDs ----------

/** YouTube-Video-ID aus einer URL (watch, youtu.be, embed, shorts, live) oder null. */
function normalizeVideoId(raw) {
  let u;
  try { u = new URL(String(raw || '').trim().replace(/&amp;/g, '&').replace(/^\/\//, 'https://')); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = /^\/(embed|shorts|live|v)\/([^/?#]+)/.exec(u.pathname); if (m) id = m[2]; }
  } else return null;
  return id && ID_RE.test(id) ? id : null;
}

/** Alle YouTube-Video-IDs in einem Text/HTML (Reihenfolge bleibt, ohne Doppelte). */
function extractVideoIds(text) {
  const re = /(?:https?:)?\/\/(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?[^\s"'<>]*?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)[A-Za-z0-9_-]{11}/g;
  const out = [];
  for (const m of String(text || '').match(re) || []) {
    const id = normalizeVideoId(m.startsWith('//') ? 'https:' + m : m);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** HTML-Text aus externen Quellen als reinen Text (Entitäten, keine Tags). */
function plainText(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
  return String(s || '').replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { const c = parseInt(n, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}

// ---------- Einordnung ----------

const KEYWORDS = [
  ['essays', /\b(video[ -]?essay|essay)\b/i],
  ['nature', /\b(animals?|tiere?n?|birds?|vögel|vogel|wildlife|forest|wald|ocean|meer|fish|fische?|plants?|pflanzen?|insects?|insekten?|nature|natur|whales?|wale?|bees?|bienen?|coral|koralle|octopus|wolf|wölfe|bear|bär)\b/i],
  ['history', /\b(history|historic(al)?|geschichte|ancient|antike?|medieval|mittelalter|century|jahrhundert|archaeolog\w*|archäolog\w*|empire|war|krieg|roman|römer|vikings?|wikinger)\b/i],
  ['science', /\b(physics|physik|math\w*|chemi\w*|biolog\w*|space|weltraum|astro\w*|planets?|planeten?|quantum|science|wissenschaft|brain|gehirn|cells?|zellen?|dna|experiment\w*|galax\w*|telescope|teleskop)\b/i],
  ['tech', /\b(computers?|software|chips?|engineer\w*|robots?|roboter|programm\w*|code|coding|linux|cpu|hardware|technik|technology|rockets?|raketen?|machines?|maschinen?|electric\w*|elektr\w*|ai|keyboard|internet|3d|printer|drucker)\b/i],
  ['culture', /\b(art|kunst|music|musik|films?|movies?|painting|malerei|design|architect\w*|architektur|dance|tanz|crafts?|handwerk|instruments?|museum|photograph\w*|fotograf\w*|animation|books?|bücher|buch|guitar|gitarre|piano|klavier)\b/i],
  ['society', /\b(city|cities|stadt|städte|econom\w*|wirtschaft|psycholog\w*|language|sprache|philosoph\w*|politic\w*|politik|society|gesellschaft|law|recht|money|geld|work|arbeit|transport|verkehr)\b/i],
];
function classify(title, fallback) {
  for (const [cat, re] of KEYWORDS) if (re.test(title || '')) return cat;
  return fallback;
}

/** Deutschsprachiger Titel? (Näherung für „deutscher Sprachraum“ – Herkunftsland kennt nur YouTube.) */
function looksGerman(title) {
  const t = String(title || '').toLowerCase();
  const words = (t.match(/\b(der|die|das|und|nicht|ist|wie|warum|wieso|mit|für|ein|eine|einen|wir|ich|auf|zum|zur|über|unter|vom|bei|doku|dokumentation|erklärt|geschichte)\b/g) || []).length;
  return words >= 2 || (/[äöüß]/.test(t) && words >= 1);
}

// ---------- Zufall mit Startwert ----------

function seededRandom(seed) {
  let a = crypto.createHash('sha256').update(String(seed)).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashUnit = (s) => crypto.createHash('sha256').update(s).digest().readUInt32LE(0) / 4294967296;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

// ---------- Netz ----------

async function getText(fetchFn, url, { timeout = 12000, max = 3 * 1024 * 1024 } = {}) {
  const res = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, headers: res.headers });
  const text = await res.text();
  if (text.length > max) throw new Error('Antwort zu groß');
  return { text, headers: res.headers };
}

// ---------- Quellen (gleiche Schnittstelle: fetch(ctx) → Kandidaten) ----------
// Kandidat: { id, title, channel?, channelId?, duration?, views?, timestamp?, source: { type, name, label,
//   group, quality (0..1 oder null), date, category, topic?, points? } }

const SOURCES = {
  /** Hacker News über die öffentliche Algolia-API: frische Funde (im Gespräch) und ältere Perlen. */
  hn: {
    ttl: 6 * H,
    async fetch(ctx) {
      const now = ctx.now();
      const fresh = ctx.state.cursor !== 'archive';
      ctx.state.cursor = fresh ? 'archive' : 'fresh'; // abwechselnd
      const query = ctx.rng() < 0.7 ? 'youtube' : 'youtu.be';
      const filter = fresh ? `points>15,created_at_i>${Math.floor((now - 30 * DAY) / 1000)}` : 'points>40';
      const page = fresh ? 0 : Math.floor(ctx.rng() * 10);
      const url = `https://hn.algolia.com/api/v1/${fresh ? 'search_by_date' : 'search'}?query=${encodeURIComponent(query)}` +
        `&restrictSearchableAttributes=url&tags=story&numericFilters=${encodeURIComponent(filter)}&hitsPerPage=100&page=${page}`;
      const data = JSON.parse((await getText(ctx.fetch, url)).text);
      const out = [];
      for (const hit of data.hits || []) {
        const id = normalizeVideoId(hit.url);
        if (!id || !Number.isFinite(hit.points)) continue;
        const title = plainText(hit.title).replace(/\s*\[video\]\s*$/i, '');
        out.push({ id, title, source: { type: 'hn', name: 'hn', label: `Hacker News · ${hit.points} Punkte`, group: 'community',
          quality: clamp(Math.log1p(hit.points) / Math.log1p(1000)), points: hit.points, date: (hit.created_at_i || 0) * 1000,
          category: classify(title, 'tech') } });
      }
      return out;
    },
  },

  /** The Kid Should See This: redaktionell kuratierte Wissens-, Natur- und Kunstvideos (WordPress-API). */
  tksst: {
    ttl: 12 * H,
    async fetch(ctx) {
      const pages = Number(ctx.state.pages) || 300;
      const page = ctx.state.cursor !== 'archive' ? 1 : 2 + Math.floor(ctx.rng() * Math.max(1, pages - 1));
      ctx.state.cursor = ctx.state.cursor === 'archive' ? 'fresh' : 'archive';
      const url = `https://thekidshouldseethis.com/wp-json/wp/v2/posts?per_page=20&page=${page}&_fields=link,title,date,content`;
      const { text, headers } = await getText(ctx.fetch, url);
      const total = Number(headers?.get?.('x-wp-totalpages'));
      if (Number.isFinite(total) && total > 0) ctx.state.pages = total;
      const out = [];
      for (const post of JSON.parse(text) || []) {
        const id = extractVideoIds(post?.content?.rendered)[0]; // erstes eingebettetes Video = das vorgestellte
        if (!id) continue;
        const title = plainText(post.title?.rendered);
        out.push({ id, title, source: { type: 'tksst', name: 'tksst', label: 'Kuratiert · The Kid Should See This', group: 'curated',
          quality: 0.7, date: Date.parse(post.date) || null, category: classify(title, 'science'), evergreen: true } });
      }
      return out;
    },
  },

  /** Reddit (optional, Standard aus): ohne Anmeldung derzeit meist gesperrt (403/429) – dann still aus. */
  reddit: {
    ttl: 12 * H,
    async fetch(ctx) {
      const subs = (ctx.settings.reddit || []).filter((s) => /^[A-Za-z0-9_]{2,30}$/.test(s));
      if (!subs.length) return [];
      const i = (Number(ctx.state.next) || 0) % subs.length;
      ctx.state.next = i + 1;
      const sub = subs[i];
      const xml = (await getText(ctx.fetch, `https://www.reddit.com/r/${sub}/top/.rss?t=month&limit=50`)).text;
      const out = [];
      for (const entry of xml.split('<entry>').slice(1)) {
        const id = extractVideoIds(entry.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))[0];
        if (!id) continue;
        const title = plainText((/<title>([\s\S]*?)<\/title>/.exec(entry) || [])[1]);
        const date = Date.parse((/<updated>([^<]+)</.exec(entry) || [])[1]) || null;
        out.push({ id, title, source: { type: 'reddit', name: `r/${sub}`, label: `Community-Fund · r/${sub}`, group: 'community',
          quality: 0.6, date, category: classify(title, 'society') } });
      }
      return out;
    },
  },

  /** Von Menschen gepflegte öffentliche Playlists (Museen, Unis, Archive) – eine je Aktualisierung. */
  playlists: {
    ttl: 24 * H,
    async fetch(ctx) {
      const lists = (ctx.settings.playlists || []).filter((p) => {
        try { const l = new URL(p.url).searchParams.get('list'); return l && !AUTO_LIST.test(l); } catch { return false; }
      });
      if (!lists.length) return [];
      const i = (Number(ctx.state.next) || 0) % lists.length;
      ctx.state.next = i + 1;
      const pl = lists[i];
      const r = await ctx.yt.playlist({ url: pl.url }, 60);
      return (r.entries || []).filter((e) => e.kind === 'video' && ID_RE.test(e.id)).map((e) => ({
        id: e.id, title: e.title, channel: e.channel, channelId: e.channelId, duration: e.duration, views: e.views, timestamp: e.timestamp,
        source: { type: 'playlist', name: pl.url, label: `Kuratiert · ${plainText(pl.title || r.title || 'Playlist')}`, group: 'curated',
          quality: 0.65, date: null, category: pl.category || classify(e.title, 'culture'), evergreen: true },
      }));
    },
  },

  /** Themensuche: wenige gezielte Suchen je Aktualisierung; YouTubes Reihenfolge zählt nicht. */
  topics: {
    ttl: 6 * H,
    async fetch(ctx) {
      const topics = pickTopics(ctx, ctx.settings.searchesPerRefresh || 3);
      const out = [];
      for (const t of topics) {
        const phrases = PHRASES[t.lang];
        const query = phrases[Math.floor(ctx.rng() * phrases.length)].replace('{t}', t[t.lang]);
        let res;
        try { res = await ctx.yt.search(query, 'video'); } catch (e) { if (e.code === 'YOUTUBE_BOT_CHECK') throw e; continue; }
        const vids = (res.entries || []).filter((e) => e.kind === 'video' && ID_RE.test(e.id) && !e.live &&
          !(e.duration && e.duration < 120) && !/\/shorts\//.test(e.url || ''));
        // zufällige Auswahl statt der obersten Treffer
        for (const e of shuffle(vids, ctx.rng).slice(0, 10)) {
          const label = t[t.lang];
          out.push({ id: e.id, title: e.title, channel: e.channel, channelId: e.channelId, duration: e.duration, views: e.views, timestamp: e.timestamp,
            source: { type: 'topic', name: t.id, label: t.independent ? `Neues Thema: ${label}` : `Thema: ${label}`,
              group: t.independent ? 'random' : 'topic', quality: null, date: null, category: t.category, topic: t.id,
              lang: t.lang } });
        }
      }
      return out;
    },
  },
};

function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * Themen geschichtet zufällig: eines nahe an den Interessen (positive Rückmeldungen), die übrigen
 * bewusst unabhängig aus verschiedenen Kategorien. Mindestens eine Suche auf Deutsch.
 */
function pickTopics(ctx, n) {
  const all = allTopics();
  const recent = ctx.state.recent || [];
  const fresh = all.filter((t) => !recent.includes(t.id));
  const pool = fresh.length >= n ? fresh : all;
  const weights = ctx.interest || {};
  const liked = Object.entries(weights).filter(([, v]) => v > 0.05).map(([c]) => c);
  const langs = (ctx.settings.languages || ['de', 'en']).filter((l) => PHRASES[l]);
  const out = []; const usedCats = new Set();
  for (let i = 0; i < n; i++) {
    const independent = i > 0 || !liked.length;
    let cands = pool.filter((t) => !out.includes(t) && (independent ? !usedCats.has(t.category) : liked.includes(t.category)));
    if (!cands.length) cands = pool.filter((t) => !out.includes(t));
    const t = cands[Math.floor(ctx.rng() * cands.length)];
    if (!t) break;
    usedCats.add(t.category);
    const lang = i === 0 && langs.includes('de') ? 'de' : langs[Math.floor(ctx.rng() * langs.length)] || 'en';
    out.push({ ...t, independent, lang });
  }
  ctx.state.recent = [...out.map((t) => t.id), ...recent].slice(0, 120);
  return out;
}

// ---------- Bewertung und Auswahl (rein, ohne Netz – gut testbar) ----------

/** Rückmeldungen klingen langsam ab (Halbwertszeit ~3 Wochen). */
function decayed(entry, now) {
  if (!entry) return 0;
  return entry.v * Math.pow(0.5, Math.max(0, now - entry.at) / (21 * DAY));
}

function primaryGroup(v) {
  const groups = v.sources.map((s) => s.group);
  for (const g of ['community', 'curated', 'topic', 'random']) if (groups.includes(g)) return g;
  return 'topic';
}

function categoryOf(v) {
  const order = ['community', 'curated', 'topic', 'random'];
  const s = [...v.sources].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))[0];
  return s?.category || 'society';
}

function scoreVideo(v, ctx) {
  const now = ctx.now;
  const cat = categoryOf(v);
  const group = primaryGroup(v);
  const qualities = v.sources.map((s) => s.quality).filter((q) => Number.isFinite(q));
  // Mehrfachbelege aus verschiedenen Quellen sind ein gutes Zeichen
  const quality = qualities.length ? clamp(Math.max(...qualities) + 0.1 * (new Set(v.sources.map((s) => s.name)).size - 1)) : null;
  const topics = v.sources.map((s) => s.topic).filter(Boolean);
  const pref = decayed(ctx.feedback.cat?.[cat], now) + Math.max(0, ...topics.map((t) => decayed(ctx.feedback.topic?.[t], now)));
  const interest = group === 'random' ? 0.5 : clamp(0.5 + 0.5 * pref);
  const shownAt = ctx.shown[v.id];
  const novelty = !shownAt ? 1 : now - shownAt < 3 * DAY ? 0.1 : 0.5;
  const date = Math.max(...v.sources.map((s) => s.date || 0), (v.timestamp || 0) * 1000);
  const ageDays = date ? (now - date) / DAY : null;
  let longtail = null;
  if (Number.isFinite(v.views) && v.views >= 0) longtail = clamp(1 - Math.log10(v.views + 1) / 7);
  else if (ageDays != null && ageDays > 3 * 365) longtail = 0.7;
  const evergreen = v.sources.some((s) => s.evergreen);
  const fresh = ageDays != null && ageDays < 30 ? 1 : evergreen ? 0.8 : 0.5;
  const random = hashUnit(`${ctx.seed}:${v.id}`);
  const parts = { quality, interest, novelty, longtail, fresh, random };
  let sum = 0; let wsum = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) if (parts[k] != null) { sum += w * parts[k]; wsum += w; }
  return { score: wsum ? sum / wsum : 0, parts, cat, group, ageDays };
}

/** Plätze je Gruppe nach Quoten, Rundung so, dass die Summe stimmt. */
function quotaCounts(size) {
  const raw = GROUP_ORDER.map((g) => [g, QUOTAS[g] * size]);
  const counts = Object.fromEntries(raw.map(([g, x]) => [g, Math.floor(x)]));
  let rest = size - Object.values(counts).reduce((a, b) => a + b, 0);
  for (const [g] of [...raw].sort((a, b) => (b[1] % 1) - (a[1] % 1))) { if (rest-- <= 0) break; counts[g] += 1; }
  return counts;
}

/**
 * Feed bauen: ausschließen (gesehen, ausgeblendet, Kanal ausgeblendet, nicht verfügbar), bewerten,
 * nach Gruppenquoten wählen (max. 1 Video je Kanal, max. 3 je Thema), freie Plätze auffüllen,
 * Gruppen mischen. Lieber kürzer als mit Doppelten oder Unbrauchbarem aufgefüllt.
 */
function buildFeed(videos, opts) {
  const { size = 40, filter = 'all', seed = 'x', now = Date.now(), watched = new Set(), hidden = {}, hiddenChannels = {},
    exclude = new Set(), feedback = {}, shown = {}, channelLimit = 1, topicLimit = 3 } = opts;
  const ctx = { now, seed, feedback, shown };
  let cands = videos.filter((v) => v && ID_RE.test(v.id) && !v.unavailable && !watched.has(v.id) && !hidden[v.id] &&
    !(v.channelId && hiddenChannels[v.channelId]) && !(v.channel && hiddenChannels[`name:${v.channel}`]) && v.title);
  const scored = cands.map((v) => ({ v, ...scoreVideo(v, ctx) }));
  let pool = scored;
  if (filter === 'talk') {
    // „Gerade im Gespräch“: Community-Funde der letzten 3 Wochen nach der Hacker-News-Formel (Punkte / Alter^1,8)
    pool = scored.filter((x) => x.group === 'community' && x.ageDays != null && x.ageDays < 21).map((x) => {
      const pts = Math.max(...x.v.sources.map((s) => s.points || 0), 1);
      return { ...x, score: (pts - 1) / Math.pow(x.ageDays * 24 + 2, 1.8) };
    });
  } else if (filter === 'dach') pool = scored.filter((x) => x.v.sources.some((s) => s.lang === 'de') || looksGerman(x.v.title));
  else if (filter !== 'all') pool = scored.filter((x) => x.cat === filter);
  // Neu mischen: die zuletzt gezeigten zurückstellen, solange genug andere da sind
  const notExcluded = pool.filter((x) => !exclude.has(x.v.id));
  if (notExcluded.length >= Math.min(size, 12)) pool = notExcluded;
  pool.sort((a, b) => b.score - a.score);

  const picked = []; const pickedIds = new Set(); const perChannel = new Map(); const perTopic = new Map(); const perCat = new Map();
  const catLimit = filter === 'all' ? Math.max(4, Math.ceil(size * 0.4)) : Infinity; // keine Kategorie beherrscht „Alles“
  const topicsOf = (x) => new Set(x.v.sources.map((s) => s.topic).filter(Boolean)); // konkrete Themen (Themensuche)
  const channelKey = (v) => v.channelId || (v.channel ? `name:${v.channel}` : `id:${v.id}`); // Unbekannt ≠ ein Kanal
  const fits = (x, relax) => {
    if (pickedIds.has(x.v.id)) return false;
    if (relax === 2) return (perChannel.get(channelKey(x.v)) || 0) < channelLimit + 1; // nur noch Kanal-Grenze
    if ((perChannel.get(channelKey(x.v)) || 0) >= channelLimit + (relax ? 1 : 0)) return false;
    for (const t of topicsOf(x)) if ((perTopic.get(t) || 0) >= topicLimit + (relax ? 2 : 0)) return false;
    if ((perCat.get(x.cat) || 0) >= catLimit + (relax ? 4 : 0)) return false;
    return true;
  };
  const take = (x, group) => {
    picked.push({ ...x, slot: group });
    pickedIds.add(x.v.id);
    perChannel.set(channelKey(x.v), (perChannel.get(channelKey(x.v)) || 0) + 1);
    for (const t of topicsOf(x)) perTopic.set(t, (perTopic.get(t) || 0) + 1);
    perCat.set(x.cat, (perCat.get(x.cat) || 0) + 1);
  };

  if (filter === 'talk') {
    for (const x of pool) { if (picked.length >= size) break; if (fits(x, false)) take(x, 'community'); }
  } else {
    const counts = quotaCounts(size);
    for (const g of GROUP_ORDER) {
      let need = counts[g];
      const inGroup = g === 'longtail'
        ? [...pool].filter((x) => x.parts.longtail != null && x.parts.longtail >= 0.55)
          .sort((a, b) => (b.parts.longtail + b.score) - (a.parts.longtail + a.score))
        : pool.filter((x) => x.group === g);
      for (const x of inGroup) { if (need <= 0) break; if (fits(x, false)) { take(x, g); need -= 1; } }
    }
    // Freie Plätze (leere oder ausgefallene Quellen) mit den übrigen besten füllen, dann Grenzen etwas lockern
    for (const relax of [false, true, 2]) {
      for (const x of pool) { if (picked.length >= size) break; if (fits(x, relax)) take(x, x.group); }
    }
  }

  // Mischen: Gruppen abwechselnd, damit oben schon verschiedene Arten von Funden stehen
  const byGroup = new Map(GROUP_ORDER.map((g) => [g, picked.filter((p) => p.slot === g)]));
  const mixed = [];
  while (mixed.length < picked.length) for (const g of GROUP_ORDER) { const x = byGroup.get(g).shift(); if (x) mixed.push(x); }
  return mixed.map((x) => toEntry(x));
}

function toEntry(x) {
  const v = x.v;
  const order = ['community', 'curated', 'topic', 'random'];
  const src = [...v.sources].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))[0];
  const why = (x.slot === 'longtail' ? 'Wenig beachtet · ' : '') + (src?.label || 'Entdeckung') +
    (v.sources.length > 1 ? ` · +${v.sources.length - 1}` : '');
  return {
    kind: 'video', id: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, channel: v.channel || '',
    channelId: v.channelId || null, channelUrl: v.channelUrl || null, duration: v.duration || null, views: v.views ?? null,
    timestamp: v.timestamp || null, thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
    discovery: { why, group: x.slot, category: x.cat, topic: src?.topic || null },
  };
}

// ---------- Zustand, Aktualisierung, Rückmeldungen ----------

const DEFAULT_SETTINGS = {
  sources: { hn: true, tksst: true, reddit: false, playlists: true, topics: true },
  reddit: ['Documentaries', 'DeepIntoYouTube', 'ObscureMedia', 'lectures', 'mealtimevideos'],
  playlists: [], // [{ url: 'https://www.youtube.com/playlist?list=…', title, category }]
  languages: ['de', 'en'],
  searchesPerRefresh: 3,
  oembedPerHour: 30,
  size: 40,
};

class Discovery {
  /**
   * @param {object} o
   * @param {string} o.file        Speicherort (discovery.json im Couchdeck-Datenordner)
   * @param {object} o.yt          vorhandener YouTube-Client: nur search() und playlist() werden genutzt
   * @param {() => object} o.settings  Einstellungen (config.discovery)
   * @param {() => Set} o.watched  bereits angesehene Video-IDs
   */
  constructor({ file, yt, settings = () => ({}), watched = () => new Set(), fetch = globalThis.fetch, now = () => Date.now(), log = () => {} }) {
    Object.assign(this, { file, yt, settingsFn: settings, watchedFn: watched, fetch, now, log });
    this.refreshing = null;
    this.state = this.load();
  }

  get settings() {
    const s = this.settingsFn() || {};
    return { ...DEFAULT_SETTINGS, ...s, sources: { ...DEFAULT_SETTINGS.sources, ...(s.sources || {}) } };
  }

  load() {
    const empty = { version: 1, videos: {}, sources: {}, feedback: { cat: {}, topic: {} }, hidden: {}, hiddenChannels: {}, shown: {}, gen: null, oembed: [] };
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return d?.version === 1 ? { ...empty, ...d, feedback: { ...empty.feedback, ...(d.feedback || {}) } } : empty;
    } catch { return empty; }
  }

  save() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) { this.log('Entdecken: speichern fehlgeschlagen: ' + e.message); }
  }

  /** Quellen, deren Zwischenspeicher abgelaufen ist (und die nicht gerade pausieren). */
  staleSources() {
    const now = this.now();
    return Object.keys(SOURCES).filter((k) => this.settings.sources[k] &&
      !((this.state.sources[k]?.nextRefresh || 0) > now));
  }

  get empty() { return Object.keys(this.state.videos).length === 0; }

  /** Abgelaufene Quellen nacheinander abrufen. Fehler einer Quelle blockieren die anderen nicht. */
  refresh({ force = false } = {}) {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const keys = force ? Object.keys(SOURCES).filter((k) => this.settings.sources[k]) : this.staleSources();
      const rng = seededRandom(`${this.now()}:${Math.random()}`);
      const interest = Object.fromEntries(Object.entries(this.state.feedback.cat || {}).map(([c, e]) => [c, decayed(e, this.now())]));
      let added = 0;
      for (const key of keys) {
        const st = this.state.sources[key] || (this.state.sources[key] = {});
        const ctx = { fetch: this.fetch, yt: this.yt, now: this.now, rng, settings: this.settings, state: st, interest };
        try {
          const cands = await SOURCES[key].fetch(ctx);
          added += this.merge(cands);
          Object.assign(st, { lastSuccess: this.now(), lastError: null, count: cands.length, nextRefresh: this.now() + SOURCES[key].ttl });
        } catch (e) {
          const pause = e.status === 429 || e.status === 403 ? 24 * H : e.code === 'YOUTUBE_BOT_CHECK' ? 12 * H : 2 * H;
          Object.assign(st, { lastError: e.status ? `HTTP ${e.status}` : e.code === 'YOUTUBE_BOT_CHECK' ? 'YouTube-Sperre' : 'nicht erreichbar', nextRefresh: this.now() + pause });
          this.log(`Entdecken: Quelle ${key}: ${st.lastError}`);
          if (e.code === 'YOUTUBE_BOT_CHECK') break; // keine weiteren YouTube-Abrufe
        }
      }
      this.prune();
      this.save();
      return { added };
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Kandidaten in den Pool übernehmen: je Video ein Eintrag, Herkunft aus mehreren Quellen bleibt erhalten. */
  merge(cands) {
    let added = 0;
    for (const c of cands || []) {
      if (!c || !ID_RE.test(c.id) || !c.source) continue;
      let v = this.state.videos[c.id];
      if (!v) { v = this.state.videos[c.id] = { id: c.id, sources: [], firstSeen: this.now() }; added += 1; }
      for (const k of ['title', 'channel', 'channelId', 'duration', 'views', 'timestamp']) if (c[k] != null && c[k] !== '' && v[k] == null) v[k] = c[k];
      const i = v.sources.findIndex((s) => s.type === c.source.type && s.name === c.source.name);
      const src = { ...c.source, fetchedAt: this.now() };
      if (i >= 0) v.sources[i] = src; else v.sources.push(src);
      v.sources = v.sources.slice(-6);
    }
    return added;
  }

  /** Pool begrenzen: älteste zuerst raus; Themenfunde nach 30 Tagen. */
  prune() {
    const now = this.now();
    for (const [id, v] of Object.entries(this.state.videos)) {
      v.sources = v.sources.filter((s) => s.group === 'curated' || s.group === 'community' || now - s.fetchedAt < 30 * DAY);
      if (!v.sources.length) delete this.state.videos[id];
    }
    const list = Object.values(this.state.videos);
    if (list.length > MAX_POOL) {
      list.sort((a, b) => Math.max(...a.sources.map((s) => s.fetchedAt)) - Math.max(...b.sources.map((s) => s.fetchedAt)));
      for (const v of list.slice(0, list.length - MAX_POOL)) delete this.state.videos[v.id];
    }
    for (const [id, at] of Object.entries(this.state.shown)) if (now - at > 30 * DAY) delete this.state.shown[id];
  }

  /**
   * Feed liefern (sofort, aus dem Zwischenspeicher). newMix: neue Mischung, zuletzt Gezeigtes zurückstellen.
   */
  feed({ filter = 'all', newMix = false } = {}) {
    const now = this.now();
    if (!FILTERS.some(([k]) => k === filter)) filter = 'all';
    const prev = this.state.gen;
    const reuse = !newMix && prev && prev.filter === filter && now - prev.at < H;
    const seed = reuse ? prev.seed : crypto.randomBytes(6).toString('hex');
    if (reuse && Array.isArray(prev.items)) {
      // gleiche Mischung wie eben – nur inzwischen Gesehenes/Ausgeblendetes fällt heraus
      const watched = this.watchedFn();
      const items = prev.items.filter((e) => {
        const v = this.state.videos[e.id];
        return v && !v.unavailable && !watched.has(e.id) && !this.state.hidden[e.id] &&
          !(e.channelId && this.state.hiddenChannels[e.channelId]) && !(e.channel && this.state.hiddenChannels[`name:${e.channel}`]);
      }).map((e) => { const v = this.state.videos[e.id]; return { ...e, channel: e.channel || v.channel || '', channelUrl: e.channelUrl || v.channelUrl || null }; });
      return { items, filter, filters: FILTERS.map(([key, label]) => ({ key, label })), status: this.status() };
    }
    const items = buildFeed(Object.values(this.state.videos), {
      size: this.settings.size, filter, seed, now, watched: this.watchedFn(), hidden: this.state.hidden,
      hiddenChannels: this.state.hiddenChannels, exclude: newMix && prev ? new Set(prev.ids) : new Set(),
      feedback: this.state.feedback, shown: this.state.shown,
    });
    if (!reuse) {
      for (const e of items) this.state.shown[e.id] = now;
      this.state.gen = { seed, filter, at: now, ids: items.map((e) => e.id), items };
      this.save();
    }
    return { items, filter, filters: FILTERS.map(([key, label]) => ({ key, label })), status: this.status() };
  }

  status() {
    const s = this.settings;
    return {
      refreshing: !!this.refreshing, pool: Object.keys(this.state.videos).length,
      sources: Object.keys(SOURCES).map((k) => ({ key: k, enabled: !!s.sources[k], lastSuccess: this.state.sources[k]?.lastSuccess || null,
        lastError: this.state.sources[k]?.lastError || null, count: this.state.sources[k]?.count ?? null })),
      feedbackCount: Object.keys(this.state.feedback.cat).length + Object.keys(this.state.feedback.topic).length +
        Object.keys(this.state.hidden).length + Object.keys(this.state.hiddenChannels).length,
    };
  }

  /**
   * Rückmeldung zu einem Feed-Eintrag: more | less | hide (nicht interessiert) | hideChannel | unhideChannel.
   * Wirkt maßvoll (±0,25 je Kategorie/Thema, begrenzt auf ±1, klingt ab) – nie ein kompletter Themenwechsel.
   */
  feedbackFor(entry, kind) {
    const now = this.now();
    const v = this.state.videos[entry?.id];
    const cat = entry?.discovery?.category || (v ? categoryOf(v) : null);
    const topic = entry?.discovery?.topic || null;
    const bump = (map, key, d) => {
      if (!key) return;
      const cur = decayed(map[key], now);
      map[key] = { v: clamp(cur + d, -1, 1), at: now };
    };
    const fb = this.state.feedback;
    if (kind === 'more') { bump(fb.cat, cat, 0.25); bump(fb.topic, topic, 0.25); } else if (kind === 'less') { bump(fb.cat, cat, -0.25); bump(fb.topic, topic, -0.25); } else if (kind === 'hide') { if (ID_RE.test(entry?.id || '')) this.state.hidden[entry.id] = now; bump(fb.cat, cat, -0.1); } else if (kind === 'hideChannel') {
      const key = entry?.channelId || (entry?.channel ? `name:${entry.channel}` : null);
      if (!key) throw new Error('Kanal unbekannt');
      this.state.hiddenChannels[key] = entry.channel || key;
    } else if (kind === 'unhideChannel') delete this.state.hiddenChannels[entry?.key];
    else throw new Error('Unbekannte Rückmeldung');
    this.save();
    return this.status();
  }

  hiddenChannels() { return Object.entries(this.state.hiddenChannels).map(([key, name]) => ({ key, name })); }

  resetFeedback() {
    Object.assign(this.state, { feedback: { cat: {}, topic: {} }, hidden: {}, hiddenChannels: {} });
    this.save();
    return this.status();
  }

  /**
   * Kanal und Verfügbarkeit über YouTubes oEmbed nachtragen (nur für gezeigte Einträge ohne Kanal,
   * gedeckelt je Stunde, 7 Tage gültig). 404 = Video weg/privat → künftig ausgeschlossen.
   */
  async verify(ids) {
    const now = this.now();
    this.state.oembed = (this.state.oembed || []).filter((t) => now - t < H);
    const limit = this.settings.oembedPerHour;
    let changed = false;
    for (const id of ids) {
      const v = this.state.videos[id];
      if (!v || v.channel || (v.metaAt && now - v.metaAt < 7 * DAY)) continue;
      if (this.state.oembed.length >= limit) break;
      this.state.oembed.push(now);
      try {
        const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
        const d = JSON.parse((await getText(this.fetch, url, { timeout: 8000, max: 64 * 1024 })).text);
        v.channel = plainText(d.author_name) || v.channel;
        if (typeof d.author_url === 'string' && /^https:\/\/www\.youtube\.com\/(@[\w.-]+|channel\/[\w-]+)$/.test(d.author_url)) v.channelUrl = d.author_url;
        if (!v.title && d.title) v.title = plainText(d.title);
        v.metaAt = now; changed = true;
      } catch (e) {
        if (e.status === 404 || e.status === 400) { v.unavailable = true; v.metaAt = now; changed = true; } else if (e.status === 429) break;
      }
    }
    if (changed) this.save();
    return changed;
  }
}

module.exports = { Discovery, buildFeed, scoreVideo, quotaCounts, normalizeVideoId, extractVideoIds, plainText, classify, looksGerman, seededRandom, pickTopics, SOURCES, FILTERS, DEFAULT_SETTINGS };
