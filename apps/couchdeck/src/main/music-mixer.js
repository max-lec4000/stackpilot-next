'use strict';
// Mixe je Navidrome-Nutzer – erscheinen in der Navidrome-App am Mobilgerät und in Couchdeck am TV:
//   • Smart-Playlists (Navidrome rechnet selbst nach): Lieblinge, Meistgehört, Lange nicht gehört,
//     Noch nie gehört, Neu in der Bibliothek, Jahrzehnte, Top-Genres
//   • Tagesmixe nach Stil (täglich neu): ~60 % Bekanntes, ~40 % selten/nie Gehörtes aus demselben Genre
//   • Playlist-Freigaben (Schritt B): Playlists/Ordner des Admins als eigene Kopie für andere Nutzer
// Alles, was Couchdeck anlegt, trägt im Kommentar „couchdeck:<art>:<schlüssel>“ – nur das wird geändert.
// Kommandozeile (im Container, wie das Hörprotokoll): node music-mixer.js serve | run
const fs = require('fs');
const path = require('path');
const { Navidrome, raw } = require('./navidrome');
const { spreadArtists, shuffle } = require('./music-nd');

const DECADES = [[1960, '60er'], [1970, '70er'], [1980, '80er'], [1990, '90er'], [2000, '2000er'], [2010, '2010er'], [2020, '2020er']];

/** Feste Smart-Playlists (Regeln im Format von Navidrome, Felder klein geschrieben). */
function smartDefinitions() {
  return [
    { key: 'lieblinge', name: 'Deine Lieblinge', rules: { all: [{ is: { loved: true } }], sort: 'random', limit: 500 } },
    { key: 'meistgehoert', name: 'Meistgehört', rules: { all: [{ gt: { playcount: 0 } }], sort: 'playcount', order: 'desc', limit: 100 } },
    { key: 'lange-nicht', name: 'Lange nicht gehört', rules: { all: [{ gt: { playcount: 1 } }, { notInTheLast: { lastplayed: 90 } }], sort: 'random', limit: 100 } },
    { key: 'nie', name: 'Noch nie gehört', rules: { all: [{ is: { playcount: 0 } }], sort: 'random', limit: 100 } },
    { key: 'neu', name: 'Neu in der Bibliothek', rules: { all: [{ inTheLast: { dateadded: 30 } }], sort: 'dateadded', order: 'desc', limit: 200 } },
  ];
}
const decadeRule = (from) => ({ all: [{ inTheRange: { year: [from, from + 9] } }], sort: 'random', limit: 200 });
const genreRule = (g) => ({ all: [{ is: { genre: g } }], sort: 'random', limit: 200 });

const tagOf = (p) => (/^couchdeck:([a-z]+):(.+)$/.exec(p.comment || '') || []).slice(1);

/** Eigene (vom Profil besessene) Playlists mit Couchdeck-Merker einer Art. */
async function ownTagged(nd, kind) {
  const all = await nd.allPlaylists();
  return all.filter((p) => (p.owner || '').toLowerCase() === String(nd.user).toLowerCase() && tagOf(p)[0] === kind);
}

/** Smart-Playlists des Nutzers anlegen bzw. anpassen; Jahrzehnte/Genres nur, wenn es Musik dazu gibt. */
async function ensureSmart(nd, { genres = 6 } = {}) {
  const want = smartDefinitions();
  for (const [from, label] of DECADES) {
    const some = await nd.randomTracks({ size: 1, fromYear: from, toYear: from + 9 }).catch(() => []);
    if (some.length) want.push({ key: `jahre-${from}`, name: label, rules: decadeRule(from) });
  }
  for (const g of (await nd.genres().catch(() => [])).filter((x) => x.songCount >= 10).slice(0, genres)) {
    want.push({ key: `genre-${g.name.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-')}`, name: g.name, rules: genreRule(g.name) });
  }
  const have = await ownTagged(nd, 'smart');
  let created = 0; let updated = 0; let removed = 0;
  for (const d of want) {
    const comment = `couchdeck:smart:${d.key}`;
    const cur = have.find((p) => p.comment === comment);
    if (!cur) { await nd.savePlaylist({ name: d.name, comment, rules: d.rules }); created++; }
    else if (cur.title !== d.name || JSON.stringify(cur.rules || {}) !== JSON.stringify(d.rules)) {
      await nd.savePlaylist({ id: cur.id, name: d.name, comment, rules: d.rules }); updated++;
    }
  }
  for (const p of have) if (!want.some((d) => p.comment === `couchdeck:smart:${d.key}`)) { await nd.removePlaylist(p.id); removed++; }
  return { created, updated, removed, total: want.length };
}

/** Gewichtete Auswahl ohne Zurücklegen (Gewicht = Hörzahl + 1). */
function weightedPick(list, n, weight = (t) => (t.playCount || 0) + 1) {
  const pool = [...list]; const out = [];
  while (pool.length && out.length < n) {
    const total = pool.reduce((s, t) => s + weight(t), 0);
    let r = Math.random() * total; let i = 0;
    for (; i < pool.length - 1; i++) { r -= weight(pool[i]); if (r <= 0) break; }
    out.push(...pool.splice(i, 1));
  }
  return out;
}

/** Höchstens `max` Titel je Künstler. */
function capArtists(list, max = 3) {
  const n = new Map();
  return list.filter((t) => { const c = n.get(t.artist) || 0; if (c >= max) return false; n.set(t.artist, c + 1); return true; });
}

/**
 * Tagesmixe berechnen: Top-Genres aus den Hörzahlen (ohne Hördaten: größte Genres der Bibliothek), je Genre
 * ~60 % Bekanntes (nach Hörzahl gewichtet) und ~40 % selten/nie Gehörtes, Künstler gestreut.
 */
async function computeDailyMixes(nd, { count = 5, size = 50 } = {}) {
  const played = (await nd.songsBy({ sort: 'play_count', order: 'DESC', end: 2000 }).catch(() => [])).filter((t) => t.playCount > 0);
  const score = new Map();
  for (const t of played) for (const g of (t.genres?.length ? t.genres : [t.genre]).filter(Boolean)) score.set(g, (score.get(g) || 0) + t.playCount);
  let top = [...score].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  if (top.length < count) {
    const lib = (await nd.genres().catch(() => [])).filter((g) => g.songCount >= 15).map((g) => g.name);
    top = [...new Set([...top, ...lib])];
  }
  const mixes = [];
  const used = new Set();
  for (const genre of top.slice(0, count)) {
    const known = played.filter((t) => (t.genres?.length ? t.genres : [t.genre]).includes(genre) && !used.has(t.id));
    const pool = (await nd.genreTracks(genre, 500).catch(() => [])).filter((t) => !used.has(t.id));
    const rare = shuffle(pool.filter((t) => (t.playCount || 0) <= 1 && !known.some((k) => k.id === t.id)));
    const nKnown = Math.min(known.length, Math.round(size * 0.6));
    let pick = [...capArtists(weightedPick(known, nKnown * 2), 3).slice(0, nKnown), ...capArtists(rare, 3).slice(0, size - nKnown)];
    if (pick.length < size) pick = [...pick, ...shuffle(pool).filter((t) => !pick.some((p) => p.id === t.id))].slice(0, size);
    pick = capArtists(pick, 4);
    if (pick.length < 10) continue; // zu wenig Musik in diesem Genre
    for (const t of pick) used.add(t.id);
    mixes.push({ genre, tracks: spreadArtists(pick, 3) });
  }
  return mixes;
}

/** Tagesmixe als Playlists des Nutzers schreiben (vorhandene ersetzen, überzählige entfernen). */
async function writeDailyMixes(nd, mixes) {
  const have = await ownTagged(nd, 'daily');
  for (const [i, m] of mixes.entries()) {
    const comment = `couchdeck:daily:${i + 1}`;
    const name = `Tagesmix ${i + 1} · ${m.genre}`;
    const cur = have.find((p) => p.comment === comment);
    const id = cur ? await nd.savePlaylist({ id: cur.id, name, comment }) : await nd.savePlaylist({ name, comment });
    await nd.setPlaylistTracks(id, m.tracks.map((t) => t.id));
  }
  for (const p of have) if (Number(tagOf(p)[1]) > mixes.length) await nd.removePlaylist(p.id);
  return mixes.length;
}

/**
 * Was freigegeben werden kann: alle aus Dateien importierten Playlists (.m3u, Besitzer ist bei Navidrome der erste
 * Admin – auf Hexmax „media_admin“) und die eigenen Playlists des Admin-Profils; nie Couchdeck-Mixe/-Kopien.
 */
const shareSources = (all, me) => all.filter((p) => !tagOf(p)[0] && (p.path || p.ownerId === me?.id));

/** Ordner einer importierten Playlist (Pfad der .m3u, relativ: letzter Ordnername). */
const folderOf = (p) => (p.path ? path.posix.dirname(p.path) : null);

/**
 * Playlist-Freigaben: für jeden Navidrome-Nutzer die gewählten Ordner bzw. Playlists des Admins als eigene
 * Kopie anlegen und aktuell halten (nicht mehr gewählte Kopien entfernen).
 * shares: { <nutzer-id>: { folders: ['/music/Playlists/Spotify-Export', …], playlists: ['nd-…'] } }
 */
async function syncShares(admin, shares = {}) {
  await admin.ensureLogin();
  const [all, users] = await Promise.all([admin.allPlaylists(), admin.users()]);
  const me = users.find((u) => u.userName.toLowerCase() === String(admin.user).toLowerCase());
  const sources = shareSources(all, me);
  const report = [];
  for (const u of users) {
    const share = shares[u.id] || {};
    // nie dem Besitzer selbst eine Kopie seiner Playlist
    const want = sources.filter((p) => p.ownerId !== u.id && ((share.folders || []).includes(folderOf(p) || '') || (share.playlists || []).includes(p.id)));
    const copies = all.filter((p) => p.ownerId === u.id && tagOf(p)[0] === 'share');
    if (!shares[u.id] && !copies.length) continue;
    let changed = 0;
    for (const src of want) {
      const comment = `couchdeck:share:${raw(src.id)}`;
      const copy = copies.find((c) => c.comment === comment);
      const ids = (await admin.playlistTrackRows(src.id)).map((r) => r.mediaFileId);
      if (copy) {
        const now = (await admin.playlistTrackRows(copy.id)).map((r) => r.mediaFileId);
        if (copy.title === src.title && JSON.stringify(now) === JSON.stringify(ids)) continue;
        await admin.savePlaylist({ id: copy.id, name: src.title, comment, ownerId: u.id });
        await admin.setPlaylistTracks(copy.id, ids);
      } else {
        const id = await admin.savePlaylist({ name: src.title, comment, ownerId: u.id });
        await admin.setPlaylistTracks(id, ids);
      }
      changed++;
    }
    let removed = 0;
    for (const c of copies) if (!want.some((s) => c.comment === `couchdeck:share:${raw(s.id)}`)) { await admin.removePlaylist(c.id); removed++; }
    report.push({ user: u.userName, shared: want.length, changed, removed });
  }
  return report;
}

/** Übersicht für die Freigabe-Ansicht: Ordner und Playlists des Admins, Nutzer, aktuelle Auswahl. */
async function shareOverview(admin, shares = {}) {
  await admin.ensureLogin();
  const [all, users] = await Promise.all([admin.allPlaylists(), admin.users()]);
  const me = users.find((u) => u.userName.toLowerCase() === String(admin.user).toLowerCase());
  const sources = shareSources(all, me);
  const folders = new Map();
  for (const p of sources) {
    const f = folderOf(p) || '';
    if (!folders.has(f)) folders.set(f, { path: f, name: f ? path.posix.basename(f) : 'Ohne Ordner', playlists: [] });
    folders.get(f).playlists.push({ id: p.id, title: p.title, songCount: p.songCount });
  }
  return {
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
    users: users.map((u) => ({ ...u, share: shares[u.id] || { folders: [], playlists: [] } })),
  };
}

// ---------- Hintergrunddienst: einmal täglich (ab 5 Uhr) für alle Profile ----------

function readConfig(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')); } catch { return {}; }
}

/** Ein Durchlauf für alle Profile: Smart-Playlists, Tagesmixe, Freigaben. Fehler je Profil, nicht gesamt. */
async function runAll({ settings, makeClient = (o) => new Navidrome(o), log = () => {} }) {
  const url = process.env.COUCHDECK_NAVIDROME_URL?.trim().replace(/\/$/, '') || settings?.url;
  const profiles = (settings?.profiles || []).filter((p) => p?.user && p.password);
  const out = { at: new Date().toISOString(), profiles: {} };
  if (!url || !profiles.length) return out;
  for (const p of profiles) {
    const nd = makeClient({ url, user: p.user, password: p.password, log });
    const r = {};
    try {
      r.smart = await ensureSmart(nd);
      if (settings.dailyMixes !== false) r.daily = await writeDailyMixes(nd, await computeDailyMixes(nd));
    } catch (e) { r.error = e.message; }
    out.profiles[p.user] = r;
    log(`Musik-Mixe ${p.user}: ${r.error ? 'Fehler – ' + r.error : `Smart ${r.smart.total}, Tagesmixe ${r.daily ?? '–'}`}`);
  }
  const admin = profiles.find((p) => p.isAdmin);
  if (admin && settings.shares && Object.keys(settings.shares).length) {
    try { out.shares = await syncShares(makeClient({ url, user: admin.user, password: admin.password, log }), settings.shares); }
    catch (e) { out.sharesError = e.message; log('Playlist-Freigaben: ' + e.message); }
  }
  return out;
}

if (require.main === module) {
  const dir = process.env.COUCHDECK_CONFIG_DIR || path.join(process.env.HOME || '/data', '.config', 'couchdeck');
  const stateFile = path.join(dir, 'musik-mixe.json');
  const log = (m) => console.log(`[musik-mixe] ${m}`);
  const once = async () => {
    const res = await runAll({ settings: readConfig(dir).navidrome, log });
    try { fs.writeFileSync(stateFile, JSON.stringify(res, null, 2), { mode: 0o600 }); } catch { /* Ordner fehlt */ }
    return res;
  };
  const cmd = process.argv[2] || 'serve';
  if (cmd === 'run') once().then((r) => { console.log(JSON.stringify(r, null, 2)); }).catch((e) => { console.error(e.message); process.exit(1); });
  else if (cmd === 'serve') {
    const due = () => {
      let last = null;
      try { last = JSON.parse(fs.readFileSync(stateFile, 'utf8')).at; } catch { /* noch nie */ }
      const now = new Date();
      return now.getHours() >= 5 && (!last || new Date(last).toDateString() !== now.toDateString());
    };
    const tick = () => { if (due()) once().catch((e) => log(e.message)); };
    setTimeout(tick, 120000);
    setInterval(tick, 30 * 60000);
    log('bereit (täglich ab 5 Uhr)');
  } else { console.error('Aufruf: music-mixer.js serve | run'); process.exit(2); }
}

module.exports = { ensureSmart, computeDailyMixes, writeDailyMixes, syncShares, shareOverview, runAll, smartDefinitions, weightedPick, capArtists, folderOf, tagOf };
