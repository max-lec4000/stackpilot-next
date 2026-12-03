'use strict';
// Prüft Couchdeck-Module (Profile, Musikquelle, Mixe, Freigaben, Liedtexte-Weg) gegen ein echtes Navidrome.
// Start über couchdeck-navidrome-check.sh (legt Navidrome mit Testmusik an und räumt danach auf).
const path = require('path');
const [base, root] = process.argv.slice(2);
const src = (m) => require(path.join(root, 'apps/couchdeck/src/main', m));
const { Navidrome } = src('navidrome');
const { MusicProfiles } = src('music-profiles');
const { NavidromeMusic } = src('music-nd');
const mixer = src('music-mixer');

let failed = 0;
const ok = (cond, label, extra = '') => { console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ' – ' + extra : ''}`); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const maxOnly = (p) => p.owner && p.owner !== 'flo';

function memoryConfig() {
  let cur = { navidrome: { url: base, profiles: [], active: null, shares: {}, dailyMixes: true }, music: {} };
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return o; };
  return { get: () => cur, update: (p) => { cur = merge(cur, p); return cur; } };
}

(async () => {
  // Navidrome einrichten: Admin max, Nutzer flo, Bibliothek einlesen
  let r = await fetch(`${base}/auth/createAdmin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'max', password: 'geheim123' }) });
  const adm = await r.json();
  const admin = new Navidrome({ url: base, user: 'max', password: 'geheim123' });
  await admin.sub('startScan', { fullScan: true });
  for (let i = 0; i < 60; i++) { await sleep(1000); const s = await admin.sub('getScanStatus'); if (!s.scanStatus.scanning && s.scanStatus.count >= 24) break; }
  r = await fetch(`${base}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-nd-authorization': `Bearer ${adm.token}` },
    body: JSON.stringify({ userName: 'flo', name: 'Flo', password: 'flo12345', isAdmin: false }) });
  await r.text();

  // Profile
  const config = memoryConfig();
  const profiles = new MusicProfiles({ config });
  await profiles.add({ user: 'max', password: 'geheim123' }).catch((e) => ok(false, 'Profil max', e.message));
  const wrong = await profiles.add({ user: 'flo', password: 'falsch' }).then(() => null, (e) => e.message);
  ok(/Passwort falsch/.test(wrong || ''), 'falsches Passwort wird abgelehnt', wrong);
  await profiles.add({ name: 'Flo', user: 'flo', password: 'flo12345' });
  const list = profiles.publicList();
  ok(list.length === 2 && list.find((p) => p.user === 'max').isAdmin && !list.find((p) => p.user === 'flo').isAdmin, 'zwei Profile, max ist Admin');
  ok(!JSON.stringify(list).includes('geheim'), 'keine Passwörter in der Profilliste');

  const music = new NavidromeMusic(profiles);
  // wie im Hauptprozess: Mixe nutzen die schon angemeldeten Verbindungen der Profile
  const reuse = (o) => profiles.client(profiles.list().find((x) => x.user === o.user));
  // Stöbern
  const home = await music.home();
  ok(home.newest.length >= 8 && home.genres.some((g) => g.name === 'Rock'), 'Startseite: neueste Alben und Genres', `${home.newest.length} Alben`);
  const found = await music.search('Jazz Lied');
  ok(found.tracks.length > 0 && found.tracks.every((t) => t.id.startsWith('nd-')), 'Suche liefert nd-IDs', `${found.tracks.length} Titel`);
  const alb = await music.album(home.newest[0].id);
  ok(alb.tracks.length === 3, 'Album mit 3 Titeln');
  const art = await music.artist(alb.tracks[0].artistId);
  ok(art.tracks.length >= 3, 'Künstler: Titel (ohne Internet aus den Alben)', `${art.tracks.length}`);
  const tr = alb.tracks[0];

  // Stream und Cover
  r = await fetch(profiles.client().streamUrl(tr.id));
  const audio = Buffer.from(await r.arrayBuffer());
  ok(r.ok && audio.length > 10000, 'Stream liefert Audio', `${audio.length} Bytes, ${r.headers.get('content-type')}`);
  const cover = await music.cover(tr.cover, 200);
  ok(!cover || /^image\//.test(cover.type), 'Cover (oder keins) ohne Fehler', cover ? cover.type : 'kein Cover');

  // Radio
  const radio = await music.radio({ kind: 'track', id: tr.id }, { count: 10, exclude: new Set([tr.id]) });
  ok(radio.length >= 8 && !radio.some((t) => t.id === tr.id), 'Radio ab Titel', `${radio.length} Titel, ${new Set(radio.map((t) => t.genre)).size} Genres`);

  // Wiedergabe melden und Herz – nur für das aktive Profil
  const max = profiles.client();
  await max.scrobble(tr.id, true, Date.now() - 60000);
  await max.star(tr.id, true);
  const plays = await max.songsBy({ sort: 'play_count', order: 'DESC', end: 5 });
  ok(plays[0]?.id === tr.id && plays[0].playCount === 1, 'Wiedergabe zählt für max');
  const floId = profiles.list().find((p) => p.user === 'flo').id;
  const flo = profiles.client(profiles.list().find((p) => p.user === 'flo'));
  const floPlays = await flo.songsBy({ sort: 'play_count', order: 'DESC', end: 5 });
  ok(!floPlays.some((t) => t.playCount > 0), 'flo hat keine Wiedergaben');
  ok((await max.starred()).tracks.some((t) => t.id === tr.id) && !(await flo.starred()).tracks.length, 'Herz gehört max');

  // Eigene Playlist am TV
  const pl = await max.createPlaylist('Couchdeck Test', [tr.id]);
  await max.addToPlaylist(pl.id, [alb.tracks[1].id]);
  const plFull = await music.playlist(pl.id);
  ok(plFull.tracks.length === 2, 'Playlist anlegen und erweitern');

  // Mixe für beide Profile
  const res = await mixer.runAll({ settings: config.get().navidrome, makeClient: reuse });
  ok(!res.profiles.max.error && res.profiles.max.smart.total >= 7, 'Smart-Playlists max', JSON.stringify(res.profiles.max));
  ok(!res.profiles.flo.error && res.profiles.flo.smart.created >= 7, 'Smart-Playlists flo', JSON.stringify(res.profiles.flo));
  ok(res.profiles.max.daily >= 1, 'Tagesmixe max', String(res.profiles.max.daily));
  const again = await mixer.runAll({ settings: config.get().navidrome, makeClient: reuse });
  ok(again.profiles.max.smart.created === 0 && again.profiles.max.smart.updated === 0, 'zweiter Lauf ändert keine Smart-Playlists');
  profiles.setActive(floId);
  const floHome = await music.home();
  // Tagesmixe für flo: ohne Hördaten nur aus großen Genres (≥ 15 Titel) – die Testbibliothek hat je Genre 12
  ok(floHome.smart.length >= 7 && !floHome.smart.some((p) => maxOnly(p)), 'flo sieht eigene Smart-Playlists', `${floHome.smart.length} smart, ${floHome.daily.length} Tagesmixe`);
  const lieblinge = await music.playlist(floHome.smart.find((p) => p.title === 'Deine Lieblinge').id);
  ok(lieblinge.tracks.length === 0, 'Lieblinge von flo leer (Herz war von max)');
  profiles.setActive(list.find((p) => p.user === 'max').id);
  const maxHome = await music.home();
  const maxLieb = await music.playlist(maxHome.smart.find((p) => p.title === 'Deine Lieblinge').id);
  ok(maxLieb.tracks.length === 1, 'Lieblinge von max enthält das Herz');

  // Freigaben: Ordner Spotify-Export für flo
  const ov = await mixer.shareOverview(profiles.adminClient(), {});
  const folder = ov.folders.find((f) => /Spotify-Export$/.test(f.path));
  ok(folder && folder.playlists.length === 2, 'Freigabe-Übersicht: Ordner Spotify-Export mit 2 Playlists', folder?.path);
  const floUser = ov.users.find((u) => u.userName === 'flo');
  const rep = await mixer.syncShares(profiles.adminClient(), { [floUser.id]: { folders: [folder.path], playlists: [] } });
  ok(rep[0]?.shared === 2, 'Freigabe angelegt', JSON.stringify(rep));
  const floLists = await flo.playlists();
  const copies = floLists.filter((p) => /^couchdeck:share:/.test(p.comment));
  ok(copies.length === 2 && copies.every((p) => p.owner === 'flo'), 'flo besitzt 2 Kopien');
  const sommer = await flo.playlist(copies.find((p) => p.title === 'Sommer').id);
  ok(sommer.tracks.length === 2, 'Kopie hat die Titel');
  const rep2 = await mixer.syncShares(profiles.adminClient(), { [floUser.id]: { folders: [], playlists: [] } });
  ok(rep2[0]?.removed === 2 && !(await flo.playlists()).some((p) => /^couchdeck:share:/.test(p.comment)), 'Freigabe zurückgenommen');

  console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen` : 'Navidrome-Prüfung: alles in Ordnung');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('Abbruch:', e.stack || e.message); process.exit(1); });
