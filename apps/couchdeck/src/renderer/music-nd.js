'use strict';
/* Couchdeck – Musik über Navidrome: „Wer hört?“, Startseite mit Mixen, Künstler, Suche, Liedtexte,
   Herzen, Radio, Playlists, Schlaf-Timer, Rückblick und Playlist-Freigaben.
   Klassisches Skript nach app.js: nutzt dessen Helfer (h, call, push, keyboard …) im gemeinsamen Bereich. */
/* global cd, S, h, append, call, push, pop, toast, focusFirst, focusables, sectionHead, showOverlay, closeOverlay,
   confirmDialog, keyboard, fmtDur, queueable, queueAction, queueHints, nowPlayingScreen, jamChip, openMenu,
   albumScreen, trackListScreen, switchSection, focused, setFocus, queueDialog, jamScreen */

const isNdId = (id) => typeof id === 'string' && id.startsWith('nd-');
/** Cover über den Hauptprozess (Zugangsdaten bleiben dort). */
function ndCover(id, size = 300) { return id ? `cdcover://nd/${encodeURIComponent(id)}?s=${size}` : ''; }
/** Navidrome-Titel → Form der Jellyfin-Titel (Titellisten, Warteschlange). */
function ndItem(t) {
  return { Id: t.id, Name: t.title, Type: 'Audio', Album: t.album, AlbumId: t.albumId, AlbumArtist: t.artist, ArtistId: t.artistId,
    Artists: t.artist ? [t.artist] : [], RunTimeTicks: Math.round((t.duration || 0) * 1e7), NdCover: t.cover, starred: !!t.starred };
}
const ndAlbumStub = (a) => ({ Id: a.id, Name: a.title, AlbumArtist: a.artist, ArtistId: a.artistId, NdCover: a.cover, Type: 'MusicAlbum' });
/** Inhalt ersetzen; Listen werden flach, null/false fallen weg (natives replaceChildren schriebe „null“). */
const fill = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

S.nd = null;
cd.on('nd', (st) => { S.nd = st; });
const sleepWatchers = new Set();
cd.on('sleep', (s) => { for (const fn of sleepWatchers) fn(s); });

/** Musik-Startseite neu aufbauen (nach Profilwechsel / erstem Profil). */
function reloadMusicHome() { if (S.section === 'music') switchSection('music', { reset: true }); }

/** Kachel mit Navidrome-Cover (oder Symbol auf Farbverlauf, falls es keins gibt). */
function ndCard({ title, sub, why, cover, icon = '♪', onSelect, cls = '' }) {
  const url = cover ? ndCover(cover, 300) : '';
  const node = h('button', { class: `card mix-card nd-card focusable ${cls}`, tabindex: -1 },
    h('div', { class: 'img mix-img', style: url ? { backgroundImage: `url("${url}")` } : {} }, url ? null : h('span', { class: 'mix-icon' }, icon)),
    h('div', { class: 'title' }, title || ''), sub ? h('div', { class: 'sub' }, sub) : null, why ? h('div', { class: 'why' }, why) : null);
  node.addEventListener('cdselect', onSelect);
  return node;
}
const ndSection = (title, cards) => (cards.length ? h('section', { class: 'row' }, h('h2', {}, title), h('div', { class: 'row-items' }, cards)) : null);
const albumCard = (a) => {
  const c = ndCard({ title: a.title, sub: [a.artist, a.year].filter(Boolean).join(' · '), why: a.why, cover: a.cover, onSelect: () => push(albumScreen(ndAlbumStub(a))) });
  c.musicMenu = { title: a.title, play: () => call('music:play', { albumId: a.id }), ids: async () => (await call('nd:album', a.id)).tracks.map((t) => t.id) };
  return c;
};
const artistCard = (a) => ndCard({ title: a.title, sub: a.albumCount ? `${a.albumCount} ${a.albumCount === 1 ? 'Album' : 'Alben'}` : 'Künstler', cover: a.cover, icon: '👤', cls: 'channel', onSelect: () => push(ndArtistScreen(a)) });
const playlistCard = (p, icon = '☰', sub = null) => {
  const c = ndCard({ title: p.title, sub: sub || (p.songCount ? `${p.songCount} Titel` : 'Playlist'), why: p.why, cover: p.cover, icon,
    onSelect: () => push(trackListScreen({ title: p.title, sub: sub || 'Playlist', kind: 'playlist', id: p.id, nd: true })) });
  const ids = async () => (await call('nd:list-tracks', { kind: 'playlist', id: p.id })).map((t) => t.id);
  c.musicMenu = { title: p.title, playlist: p.id, ids, play: async () => ndPlayIds(await ids(), { from: { kind: 'playlist', id: p.id } }) };
  return c;
};
const genreCard = (g) => ndCard({ title: g.title || g.name, sub: g.songCount ? `${g.songCount} Titel` : 'Genre', icon: '♫',
  onSelect: () => push(trackListScreen({ title: g.title || g.name, sub: 'Genre · zufällige Auswahl', kind: 'genre', id: g.id || g.name, nd: true })) });
/** Kachel passend zur Art des Eintrags (Navidrome liefert Genres ohne kind). */
const ndAnyCard = (x) => (x.kind === 'playlist' ? playlistCard(x) : x.kind === 'album' ? albumCard(x) : x.kind === 'artist' ? artistCard(x) : genreCard(x));

/** Playlist bei den Lieblings-Playlists der Startseite ein-/austragen. */
async function ndTogglePin(id, title) {
  const r = await call('nd:pin', { id });
  toast(r.pinned ? `★ „${title}“ ist bei den Lieblings-Playlists` : `„${title}“ von den Lieblings-Playlists entfernt`);
  for (const sc of [...(S.stacks?.music || []), ...S.stack]) sc.onPins?.();
  return r.pinned;
}

const musicHints = () => [['A', 'a', 'Auswählen'], ['X', 'x', 'Mehr'], ['B', 'b', 'Zurück']];

/** Menü zu einer Musikkachel (Rechtsklick, X, Daumen vorn). */
async function musicCardMenu(card) {
  const m = card.musicMenu;
  const pins = m.playlist ? await cd.call('nd:pinned').catch(() => []) : [];
  const run = (fn) => async () => { closeOverlay(); try { await fn(); } catch { /* call zeigt den Fehler */ } };
  const b = (label, fn, first) => h('button', { class: `action${first ? ' primary' : ''} focusable`, 'data-autofocus': first || null, oncdselect: fn }, label);
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, m.title), h('div', { class: 'actions vertical' },
    b('▶ Abspielen', run(m.play), true),
    b('Öffnen', run(() => card.dispatchEvent(new CustomEvent('cdselect')))),
    m.playlist ? b(pins.includes(m.playlist) ? '★ Aus den Lieblings-Playlists entfernen' : '☆ Zu den Lieblings-Playlists', run(() => ndTogglePin(m.playlist, m.title))) : null,
    b('+ In die Warteschlange …', async () => { closeOverlay(); try { queueDialog({ ids: await m.ids(), title: m.title }); } catch { /* call zeigt den Fehler */ } }),
    b('Schließen', closeOverlay))), { centered: true });
}

async function ndRadio(seed) {
  toast('Radio wird zusammengestellt …');
  try { await call('nd:radio', seed || {}); if (!S.stack.at(-1)?.nowPlaying) push(nowPlayingScreen()); } catch { /* call zeigt den Fehler */ }
}

async function ndPlayIds(ids, { index = 0, shuffle = false, from = null } = {}) {
  if (!ids.length) return;
  try { await call('music:play-ids', { ids, index, shuffle, from }); } catch { /* call zeigt den Fehler */ }
}

// ---------- Startseite ----------

/** Musik-Startseite mit Navidrome-Profil. false = kein Profil (dann Jellyfin wie bisher). */
async function ndMusicHome(screen, content, head) {
  const st = S.nd = await cd.call('nd:status').catch(() => S.nd);
  if (!st?.enabled) return false;
  head.querySelector('.sh-sub').textContent = `Es hört: ${st.active?.name || '–'}`;
  const chip = (label, fn, cls = '') => h('button', { class: `chip focusable ${cls}`, oncdselect: fn }, label);
  const nav = h('div', { class: 'navrow' },
    chip('🔎 Suchen', () => push(ndSearchScreen()), 'accent'),
    ...Object.entries(ND_CATEGORIES).map(([key, c]) => chip(`${c.icon} ${c.name}`, () => push(ndCategoryScreen(key)))),
    S.player?.music?.active || (S.player?.active && S.player.audio) ? chip('♪ Läuft gerade', () => push(nowPlayingScreen())) : null,
    S.jam?.active ? jamChip() : null,
    chip('⋯ Mehr', ndMoreMenu));
  content.replaceChildren(nav, h('div', { class: 'spinner' }));
  const host = h('div', {});
  let home;

  async function load({ refresh = false } = {}) {
    home = await call('nd:home', { refresh });
    draw();
  }
  function draw() {
    const noMixes = !home.daily.length && !home.smart.length;
    const tips = ndSection('Für dich', home.tips.map(ndAnyCard));
    tips?.querySelector('.row-items').append(ndCard({ title: 'Andere Vorschläge', sub: 'Neu mischen', icon: '↻', cls: 'tips-new', onSelect: async () => {
      try { await load({ refresh: true }); } catch { return; /* call zeigt den Fehler */ }
      const first = host.querySelector('.tips .card');
      if (first && S.stack.at(-1) === screen) setFocus(first);
    } }));
    tips?.classList.add('tips');
    fill(host,
      noMixes ? ndSection('Deine Mixe', [ndCard({ title: 'Mixe erstellen', sub: st.mixesRunning ? 'wird gerade erstellt …' : 'Tagesmixe und Smart-Playlists', icon: '✨',
        onSelect: async () => { toast('Mixe werden erstellt – das dauert einen Moment …'); try { await call('nd:mixes-run'); toast('Mixe fertig'); reloadMusicHome(); } catch { /* call zeigt den Fehler */ } } })]) : null,
      ndSection('Tagesmixe', home.daily.map((p) => playlistCard(p, '☀'))),
      ndSection('Lieblings-Playlists', [...home.favorites.map((p) => playlistCard(p)),
        ndCard({ title: home.favorites.length ? 'Weitere aussuchen' : 'Lieblinge aussuchen', sub: home.favorites.length ? 'Alle Playlists' : 'Playlist öffnen, dann ☆', icon: '☆', onSelect: () => push(ndCategoryScreen('playlists')) })]),
      ndSection('Zuletzt gespielt', home.recent.map(ndAnyCard)),
      tips);
  }
  try { await load(); } catch { content.replaceChildren(nav); focusFirst(screen); return true; }
  fill(content, nav, host);
  focusFirst(screen);
  // Zurück auf der Startseite: Lieblinge und „Zuletzt gespielt“ nachziehen, ohne die Markierung zu verlieren
  let stale = false;
  screen.onPins = () => { stale = true; if (S.stack.at(-1) === screen) screen.onShow(); };
  screen.onShow = async () => {
    const old = JSON.stringify([home.favorites, home.recent]);
    const next = await cd.call('nd:home', {}).catch(() => null);
    if (!next || (!stale && JSON.stringify([next.favorites, next.recent]) === old)) return;
    stale = false;
    const title = node2title(focused, host);
    home = next; draw();
    if (S.stack.at(-1) !== screen || S.overlay) return;
    const again = title && [...host.querySelectorAll('.card')].find((c) => node2title(c, host) === title);
    if (again) setFocus(again, { scroll: false }); else if (!focused?.isConnected) focusFirst(screen);
  };
  return true;
}
/** Kachel wiederfinden: Reihe + Titel. */
const node2title = (n, host) => (n && host.contains(n) ? `${n.closest('.row')?.querySelector('h2')?.textContent}|${n.querySelector('.title')?.textContent}` : null);

/** Alles, was man seltener braucht. */
function ndMoreMenu() {
  const b = (label, fn, first) => h('button', { class: `action${first ? ' primary' : ''} focusable`, 'data-autofocus': first || null, oncdselect: () => { closeOverlay(); fn(); } }, label);
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, 'Mehr Musik'), h('div', { class: 'actions vertical' },
    b('∞ Radio aus aller Musik', () => ndRadio(null), true),
    b('♥ Lieblingssongs', () => push(trackListScreen({ title: 'Deine Lieblingssongs', sub: 'Mit Herz markiert', kind: 'starred', nd: true }))),
    b(S.jam?.active ? '🎉 Musik-Jam läuft' : '🎉 Musik-Jam', () => push(jamScreen())),
    b('📅 Rückblick', () => push(rueckblickScreen())),
    b(`👤 Wer hört? (${S.nd?.active?.name || '–'})`, ndWhoListens),
    b('⚙ Musik-Einstellungen', () => push(ndSettingsScreen())),
    b('☰ Menü', openMenu),
    b('Schließen', () => {}))), { centered: true });
}

// ---------- Kategorien ----------

const ND_CATEGORIES = {
  playlists: { name: 'Playlists', icon: '☰' },
  albums: { name: 'Alben', icon: '💿', sorts: [['newest', 'Neu'], ['az', 'A–Z'], ['frequent', 'Meistgehört'], ['recent', 'Zuletzt gehört'], ['starred', '♥ Lieblinge']] },
  artists: { name: 'Künstler', icon: '👤', sorts: [['az', 'A–Z'], ['starred', '♥ Lieblinge']] },
  tracks: { name: 'Titel', icon: '♪', sorts: [['frequent', 'Meistgehört'], ['az', 'A–Z'], ['starred', '♥ Lieblinge']] },
  genres: { name: 'Genres', icon: '♫' },
};

/** Alle Einträge einer Kategorie, seitenweise nachgeladen. */
function ndCategoryScreen(key) {
  const cat = ND_CATEGORIES[key];
  const body = h('div', {}); const tabs = h('div', { class: 'tabs' });
  const scroll = h('div', { class: 'scroll' }, sectionHead(cat.icon, cat.name, 'Musik'), tabs, body);
  const node = h('div', { class: 'screen' }, scroll);
  let sort = cat.sorts?.[0][0] || null; let offset = 0; let more = false; let busy = false; let seq = 0; let list = null; let pins = new Set();
  let tracks = [];

  function drawTabs() {
    fill(tabs, key === 'genres' ? null : h('button', { class: 'tab focusable', oncdselect: () => push(ndSearchScreen(key)) }, `🔎 ${cat.name} suchen`),
      (cat.sorts || []).map(([k, label]) => h('button', { class: `tab focusable${k === sort ? ' active' : ''}`, 'data-sort': k, oncdselect: () => {
        if (k === sort) return;
        sort = k; for (const t of tabs.querySelectorAll('[data-sort]')) t.classList.toggle('active', t.dataset.sort === k); reset();
      } }, label)));
  }
  const card = (x) => {
    if (key === 'tracks') {
      const i = tracks.push(x) - 1; // A spielt ab hier die geladene Liste, X bietet die Warteschlange
      return ndTrackRow(x, () => ndPlayIds(tracks.map((t) => t.id).slice(0, 2000), { index: i }));
    }
    const c = ndAnyCard(x);
    if (x.kind === 'playlist' && pins.has(x.id)) c.querySelector('.title').prepend('★ ');
    return c;
  };
  async function next() {
    if (busy) return;
    busy = true; const my = seq;
    try {
      const r = await call('nd:list', { kind: key, sort, offset });
      if (my !== seq) return;
      const first = !offset;
      if (r.groups) {
        fill(body, r.groups.map((g) => [h('h2', { class: 'nd-group' }, g.title), h('div', { class: 'grid' }, g.items.map(card))]));
        if (!r.groups.length) body.append(h('div', { class: 'empty' }, 'Noch keine Playlists.'));
      } else {
        if (first) { list = h('div', { class: key === 'tracks' ? 'nd-tracks' : 'grid' }); fill(body, list); }
        list.append(...r.items.map(card));
        if (first && !r.items.length) fill(body, h('div', { class: 'empty' }, sort === 'starred' ? 'Noch nichts mit ♥ markiert.' : 'Keine Einträge.'));
        offset += r.items.length; more = r.more;
      }
      if (first && S.stack.at(-1) === screen && !S.overlay && !(focused?.isConnected && node.contains(focused))) focusFirst(screen);
    } catch (e) { if (my === seq && !offset) fill(body, h('div', { class: 'empty' }, e.message)); more = false; } finally { if (my === seq) busy = false; }
    fillUp();
  }
  /** Nachladen, solange das Ende in Sicht ist (Controller, Mausrad und Zeiger). */
  function fillUp() { if (more && !busy && scroll.scrollTop + scroll.clientHeight * 2 > scroll.scrollHeight) next(); }
  function reset() { seq += 1; busy = false; offset = 0; more = false; tracks = []; fill(body, h('div', { class: 'spinner' })); next(); }
  scroll.addEventListener('scroll', fillUp, { passive: true });
  const loadPins = async () => { if (key === 'playlists') pins = new Set(await cd.call('nd:pinned').catch(() => [])); };
  let dirty = false;
  const screen = {
    node,
    async render() { drawTabs(); fill(body, h('div', { class: 'spinner' })); await loadPins(); reset(); },
    onPins: () => { dirty = key === 'playlists'; if (S.stack.at(-1) === screen) screen.onShow(); },
    async onShow() { // Sterne nach „☆“ auf der Playlist-Seite nachziehen
      if (!dirty) return;
      dirty = false; await loadPins();
      for (const c of body.querySelectorAll('.card')) {
        const t = c.querySelector('.title'); const id = c.musicMenu?.playlist;
        if (id) t.textContent = (pins.has(id) ? '★ ' : '') + c.musicMenu.title;
      }
    },
    onAction: queueAction, hints: key === 'tracks' ? queueHints : musicHints,
  };
  return screen;
}

// ---------- Profile ----------

function ndWhoListens() {
  const st = S.nd;
  if (!st) return;
  const pick = async (p) => {
    closeOverlay();
    if (p.active) return;
    try { S.nd = await call('nd:profile-active', p.id); toast(`Jetzt hört: ${p.name}`); reloadMusicHome(); } catch { /* call zeigt den Fehler */ }
  };
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, 'Wer hört?'),
    h('p', {}, 'Herzen, Mixe, Hörzahlen und Rückblick gehören dem gewählten Profil.'),
    h('div', { class: 'actions vertical' },
      st.profiles.map((p) => h('button', { class: `action focusable${p.active ? ' primary' : ''}`, 'data-autofocus': p.active || null, oncdselect: () => pick(p) },
        `${p.active ? '✓ ' : ''}${p.name}`)),
      h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); push(ndProfileAddScreen()); } }, '+ Profil hinzufügen'),
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
}

/** Formular mit mehreren Feldern und Bildschirmtastatur (Feld wählen, dann tippen). */
function textForm({ title, intro, fields, submitLabel, onSubmit }) {
  const node = h('div', { class: 'screen' });
  const vals = Object.fromEntries(fields.map((f) => [f.key, f.value || '']));
  let field = fields[0].key;
  const secretNow = () => !!fields.find((f) => f.key === field)?.secret;
  const kb = keyboard((v) => { vals[field] = v; draw(); }, () => vals[field], { secretField: secretNow, extraKeys: ['.', '_', '@'] });
  const buttons = Object.fromEntries(fields.map((f) => [f.key, h('button', { class: 'setting focusable', oncdselect: () => { field = f.key; draw(); } })]));
  function draw() {
    for (const f of fields) {
      buttons[f.key].replaceChildren(h('span', {}, f.label),
        h('span', { class: 'val' }, (f.secret ? '•'.repeat(vals[f.key].length) : vals[f.key]) || '–', field === f.key ? ' ✎' : ''));
    }
    kb.sync();
  }
  let busy = false;
  const submit = h('button', { class: 'action primary focusable', oncdselect: async () => {
    if (busy) return;
    busy = true; submit.textContent = 'Einen Moment …';
    try { await onSubmit(vals); } catch { /* call zeigt den Fehler */ } finally { busy = false; submit.textContent = submitLabel; }
  } }, submitLabel);
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, title), intro ? h('p', { class: 'muted form-intro' }, intro) : null,
    h('div', { class: 'search-layout' }, kb.node, h('div', { style: { width: '32rem' } }, Object.values(buttons), h('div', { class: 'actions' }, submit)))));
  draw();
  return { node, keyboard: kb,
    onAction(a) {
      if (!focused?.closest('.osk')) return false;
      if (a === 'west') { kb.backspace(); return true; }
      return false;
    } };
}

function ndProfileAddScreen() {
  return textForm({
    title: 'Musik-Profil hinzufügen',
    intro: 'Je Person ein Navidrome-Konto. Name und Passwort wie in Navidrome – das Passwort bleibt nur auf diesem Gerät.',
    fields: [{ key: 'user', label: 'Navidrome-Name' }, { key: 'password', label: 'Passwort', secret: true }, { key: 'name', label: 'Anzeigename (optional)' }],
    submitLabel: 'Profil anlegen',
    async onSubmit(v) {
      const wasEnabled = !!S.nd?.enabled;
      S.nd = await call('nd:profile-add', { name: v.name.trim() || v.user.trim(), user: v.user.trim(), password: v.password });
      toast('Profil angelegt – Mixe werden erstellt');
      pop();
      if (!wasEnabled) reloadMusicHome();
    },
  });
}

function ndNewPlaylistScreen(ids, title) {
  return textForm({
    title: 'Neue Playlist', intro: ids.length ? `Mit „${title}“ (${ids.length} Titel).` : null,
    fields: [{ key: 'name', label: 'Name' }], submitLabel: 'Anlegen',
    async onSubmit(v) {
      const pl = await call('nd:playlist-create', { name: v.name, ids });
      toast(`Playlist „${pl.title || v.name}“ angelegt`);
      pop();
    },
  });
}

/** Titel zu einer eigenen Playlist hinzufügen (oder neue anlegen). */
async function addToPlaylistDialog(ids, title) {
  let lists = [];
  try { lists = await call('nd:playlists-own'); } catch { return; }
  const add = async (p) => {
    closeOverlay();
    try { await call('nd:playlist-add', { playlistId: p.id, ids }); toast(`Zu „${p.title}“ hinzugefügt`); } catch { /* call zeigt den Fehler */ }
  };
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, `„${title}“ zu einer Playlist`),
    h('div', { class: 'actions vertical dialog-list' },
      h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => { closeOverlay(); push(ndNewPlaylistScreen(ids, title)); } }, '+ Neue Playlist …'),
      lists.map((p) => h('button', { class: 'action focusable', oncdselect: () => add(p) }, `${p.title} (${p.songCount})`)),
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
}

/** Aktionen für einen einzelnen Titel (A in Suche/Künstler). */
function ndTrackDialog(t) {
  const run = (fn) => async () => { closeOverlay(); try { await fn(); } catch { /* call zeigt den Fehler */ } };
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, t.title), h('p', { class: 'muted' }, [t.artist, t.album].filter(Boolean).join(' · ')),
    h('div', { class: 'actions vertical' },
      h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: run(() => call('music:play-ids', { ids: [t.id] })) }, '▶ Jetzt spielen'),
      h('button', { class: 'action focusable', oncdselect: run(async () => { await call('music:enqueue', { ids: [t.id], next: true }); toast('Wird als Nächstes gespielt'); }) }, '⏭ Als Nächstes'),
      h('button', { class: 'action focusable', oncdselect: run(async () => { await call('music:enqueue', { ids: [t.id] }); toast('In der Warteschlange'); }) }, '+ Zur Warteschlange'),
      h('button', { class: 'action focusable', oncdselect: run(() => ndRadio({ kind: 'track', id: t.id })) }, '📻 Radio ab diesem Titel'),
      h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); addToPlaylistDialog([t.id], t.title); } }, '☰ Zu einer Playlist'),
      t.albumId ? h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); push(albumScreen(ndAlbumStub({ id: t.albumId, title: t.album, artist: t.artist, artistId: t.artistId, cover: t.cover }))); } }, '💿 Zum Album') : null,
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
}

const trackButton = (t) => ndTrackRow(t, () => ndTrackDialog(t));
function ndTrackRow(t, onSelect) {
  const b = h('button', { class: 'list-item focusable np-row', oncdselect: onSelect },
    h('span', { class: 'np-thumb', style: t.cover ? { backgroundImage: `url("${ndCover(t.cover, 90)}")` } : {} }),
    h('span', { class: 'np-row-title' }, `${t.starred ? '♥ ' : ''}${t.title}`), h('span', { class: 'np-row-sub' }, [t.artist, t.album, t.duration && fmtDur(t.duration)].filter(Boolean).join(' · ')));
  return queueable(b, () => ({ ids: [t.id], title: t.title }));
}

/** Zusätzliche Knöpfe auf der Album-Seite (Navidrome). */
function ndAlbumActions(item, getTracks) {
  const ids = () => getTracks().map((t) => t.id);
  return [
    h('button', { class: 'action focusable', oncdselect: () => ndPlayIds(ids(), { shuffle: true }) }, '⤮ Gemischt'),
    h('button', { class: 'action focusable', oncdselect: () => ndRadio({ kind: 'album', id: item.Id }) }, '📻 Radio ab Album'),
    h('button', { class: 'action focusable', oncdselect: () => getTracks().length && addToPlaylistDialog(ids(), item.Name) }, '☰ Zu einer Playlist'),
    item.ArtistId ? h('button', { class: 'action focusable', oncdselect: () => push(ndArtistScreen({ id: item.ArtistId, title: item.AlbumArtist })) }, '👤 Künstler') : null,
  ].filter(Boolean);
}

// ---------- Künstler und Suche ----------

function ndArtistScreen(a) {
  const node = h('div', { class: 'screen' });
  const body = h('div', {}, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('👤', a.title || 'Künstler', 'Künstler'), body));
  const screen = {
    node,
    async render() {
      let r;
      try { r = await call('nd:artist', a.id); } catch (e) { body.textContent = e.message; return; }
      let starred = !!r.artist?.starred;
      const ids = r.tracks.map((t) => t.id);
      const star = h('button', { class: 'action focusable', oncdselect: async () => {
        try { await call('nd:star', { id: a.id, on: !starred }); starred = !starred; star.textContent = starred ? '♥ Lieblingskünstler' : '♡ Herz'; } catch { /* call zeigt den Fehler */ }
      } }, starred ? '♥ Lieblingskünstler' : '♡ Herz');
      fill(body,
        h('div', { class: 'actions' },
          h('button', { class: 'action primary focusable', oncdselect: () => ndPlayIds(ids) }, '▶ Titel abspielen'),
          h('button', { class: 'action focusable', oncdselect: () => ndPlayIds(ids, { shuffle: true }) }, '⤮ Gemischt'),
          h('button', { class: 'action focusable', oncdselect: () => ndRadio({ kind: 'artist', id: a.id }) }, '📻 Radio ab Künstler'), star),
        ndSection('Alben', r.albums.map(albumCard)),
        r.tracks.length ? h('h2', { class: 'list-head' }, 'Titel') : null,
        h('div', {}, r.tracks.map(trackButton)));
      if (S.stack.at(-1) === screen) focusFirst(screen);
    },
    onAction: queueAction, hints: musicHints,
  };
  return screen;
}

/** Musik suchen; kind = nur diese Kategorie (aus „Alben suchen“ usw.), umschaltbar über die Reiter. */
function ndSearchScreen(kind = null) {
  const results = h('div', { class: 'nd-results' });
  const tabs = h('div', { class: 'tabs' });
  let seq = 0; let timer; let last = '';
  const SCOPES = [[null, 'Alles'], ['playlists', 'Playlists'], ['albums', 'Alben'], ['artists', 'Künstler'], ['tracks', 'Titel']];
  for (const [k, label] of SCOPES) {
    tabs.append(h('button', { class: `tab focusable${k === kind ? ' active' : ''}`, oncdselect: (e) => {
      kind = k; for (const t of tabs.children) t.classList.toggle('active', t === e.currentTarget); search(last, ++seq);
    } }, label));
  }
  async function search(term, version) {
    last = term;
    if (term.trim().length < 2) { fill(results, h('p', { class: 'muted' }, kind ? `${ND_CATEGORIES[kind].name} suchen …` : 'Playlist, Album, Künstler oder Titel eingeben …')); return; }
    try {
      const r = await cd.call('nd:find', { term: term.trim(), kind });
      if (version !== seq) return;
      const cards = (title, list, card) => (list.length ? [h('h2', { class: 'list-head' }, title), h('div', { class: 'grid' }, list.slice(0, kind ? 60 : 8).map(card))] : null);
      fill(results,
        cards('Playlists', r.playlists, (x) => playlistCard(x)),
        cards('Alben', r.albums, albumCard),
        cards('Künstler', r.artists, artistCard),
        r.tracks.length ? [h('h2', { class: 'list-head' }, 'Titel'), r.tracks.map(trackButton)] : null);
      if (!results.childElementCount) results.textContent = 'Keine Treffer.';
    } catch (e) { if (version === seq) results.textContent = e.message; }
  }
  const kb = keyboard((value) => { clearTimeout(timer); const version = ++seq; timer = setTimeout(() => search(value, version), 300); });
  const node = h('div', { class: 'screen' }, h('div', { class: 'scroll' }, sectionHead('🔎', 'Musik suchen', 'Playlists, Alben, Künstler und Titel'),
    h('div', { class: 'search-layout' }, kb.node, h('div', { class: 'search-results' }, tabs, results))));
  return { node, keyboard: kb, render: () => search('', ++seq), destroy() { clearTimeout(timer); seq++; },
    onAction(a) {
      if (queueAction(a)) return true;
      if (!focused?.closest('.osk')) return false;
      if (a === 'west') { kb.backspace(); return true; }
      if (a === 'north') { kb.type(' '); return true; }
      return false;
    } };
}

// ---------- Läuft gerade: Herz, Liedtext, Radio, Playlist, Schlaf-Timer ----------

function nowPlayingExtras({ onLyricsOpen, onSleep } = {}) {
  let item = null; let lyrics = null; let open = false; let lastLine = -1; let starred = false; let sleep = null;
  const heart = h('button', { class: 'np-heart focusable', title: 'Herz', onclick: (e) => { e.stopPropagation(); toggleStar(); } }, '♡');
  heart.addEventListener('cdselect', () => toggleStar());
  const panel = h('div', { class: 'np-lyrics' });
  panel.hidden = true;
  function drawSleep(s) { sleep = s?.on && s.music ? s : null; onSleep?.(sleep); }
  sleepWatchers.add(drawSleep);
  cd.call('music:sleep-state').then(drawSleep).catch(() => {});
  function drawHeart() { heart.textContent = starred ? '♥' : '♡'; heart.classList.toggle('on', starred); }
  async function toggleStar() {
    if (!item) return;
    const want = !starred;
    try { await call('nd:star', { id: item.Id, on: want }); starred = want; drawHeart(); toast(want ? 'Zu deinen Lieblingssongs' : 'Herz entfernt'); } catch { /* call zeigt den Fehler */ }
  }
  function setLyrics(on) {
    open = !!on;
    panel.hidden = !open;
    if (open) { onLyricsOpen?.(); loadLyrics(); }
  }
  async function loadLyrics() {
    const it = item;
    if (!it) return;
    panel.replaceChildren(h('div', { class: 'spinner' }));
    const r = await cd.call('nd:lyrics', it.Id).catch(() => ({ none: true, lines: [] }));
    if (item !== it) return;
    lyrics = r; lastLine = -1;
    if (!r.lines?.length) { panel.replaceChildren(h('p', { class: 'muted np-empty' }, r.instrumental ? 'Instrumental – ohne Text.' : 'Kein Liedtext gefunden.')); return; }
    panel.replaceChildren(...r.lines.map((l) => h('p', { class: `np-line${r.synced ? '' : ' plain'}` }, l.text || '♪')),
      h('p', { class: 'np-lyrics-src' }, `Quelle: ${r.source || 'Navidrome'}${r.synced ? '' : ' · ohne Zeitangaben'}`));
  }
  const isNd = () => !!item && isNdId(item.Id) && !!S.nd?.enabled;
  function track(it) {
    if (!it || it.Id === item?.Id) return;
    item = it; lyrics = null; lastLine = -1;
    heart.hidden = !isNd();
    starred = !!it.starred; drawHeart();
    if (isNd()) cd.call('nd:starred', it.Id).then((r) => { if (item === it) { starred = r.starred; drawHeart(); } }).catch(() => {});
    if (open) loadLyrics();
  }
  function state(p) {
    if (!open || !lyrics?.synced || !lyrics.lines?.length) return;
    const t = (p.pos || 0) + 0.3;
    let i = -1;
    for (let k = 0; k < lyrics.lines.length; k++) { if (lyrics.lines[k].at <= t) i = k; else break; }
    if (i === lastLine) return;
    lastLine = i;
    const lines = panel.querySelectorAll('.np-line');
    lines.forEach((n, k) => n.classList.toggle('now', k === i));
    lines[Math.max(0, i)]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  return {
    heart, panel, track, state, setLyrics, isNd,
    lyricsOpen: () => open,
    sleep: () => sleep,
    cycleSleep: async () => { try { drawSleep(await call('music:sleep')); } catch { /* call zeigt den Fehler */ } return sleep; },
    radio: () => item && ndRadio({ kind: 'track', id: item.Id }),
    toPlaylist: () => item && addToPlaylistDialog([item.Id], item.Name),
    destroy() { sleepWatchers.delete(drawSleep); },
  };
}

// ---------- Einstellungen, Freigaben ----------

function ndSettingsScreen() {
  const node = h('div', { class: 'screen' });
  const body = h('div', {});
  node.append(h('div', { class: 'scroll' }, sectionHead('⚙', 'Musik-Einstellungen', 'Profile, Mixe, Liedtexte, Freigaben'), body));
  const row = (label, val, fn) => h('button', { class: 'setting focusable', oncdselect: fn }, h('span', {}, label), h('span', { class: 'val' }, val));
  function profileDialog(p) {
    showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, p.name), h('p', { class: 'muted' }, `Navidrome-Nutzer ${p.user}${p.isAdmin ? ' (Admin)' : ''}`),
      h('div', { class: 'actions vertical' },
        p.active ? null : h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: async () => {
          closeOverlay(); try { draw(await call('nd:profile-active', p.id)); toast(`Jetzt hört: ${p.name}`); } catch { /* call zeigt den Fehler */ }
        } }, '👤 Dieses Profil hört jetzt'),
        h('button', { class: 'action focusable', oncdselect: () => confirmDialog('Profil entfernen?',
          `„${p.name}“ wird nur auf diesem Fernseher entfernt. In Navidrome bleibt alles erhalten.`, 'Entfernen',
          async () => { try { draw(await call('nd:profile-remove', p.id)); } catch { /* call zeigt den Fehler */ } }) }, 'Entfernen'),
        h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
  }
  function draw(st) {
    const wasEnabled = !!S.nd?.enabled;
    S.nd = st;
    const keep = focused && body.contains(focused) ? focusables(body).indexOf(focused) : -1;
    body.textContent = '';
    if (!st?.configured) {
      body.append(h('p', {}, 'Navidrome ist nicht eingerichtet (Umgebungsvariable COUCHDECK_NAVIDROME_URL fehlt). Musik läuft über Jellyfin.'));
    } else {
      const last = st.mixes?.at ? new Date(st.mixes.at).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'noch nie';
      append(body, h('h2', {}, 'Wer hört? (je Person ein Navidrome-Konto)'),
        st.profiles.map((p) => row(`${p.active ? '✓ ' : ''}${p.name}`, `${p.user}${p.isAdmin ? ' · Admin' : ''}`, () => profileDialog(p))),
        row('+ Profil hinzufügen', '', () => push(ndProfileAddScreen())),
        h('h2', {}, 'Mixe'),
        row('Tagesmixe (jeden Morgen neu)', st.dailyMixes ? 'An' : 'Aus', async () => { try { draw(await call('nd:settings', { dailyMixes: !st.dailyMixes })); } catch { /* call zeigt den Fehler */ } }),
        row('Mixe und Smart-Playlists jetzt erneuern', st.mixesRunning ? 'läuft …' : `zuletzt ${last}`, async () => {
          if (!st.enabled) return;
          toast('Mixe werden erstellt …');
          try { await call('nd:mixes-run'); toast('Mixe erneuert'); } catch { /* call zeigt den Fehler */ }
          draw(await cd.call('nd:status').catch(() => st));
        }),
        h('h2', {}, 'Liedtexte'),
        row('Liedtexte aus dem Internet (LRCLIB)', st.lyricsOnline ? 'An' : 'Aus', async () => { try { draw(await call('nd:settings', { lyricsOnline: !st.lyricsOnline })); } catch { /* call zeigt den Fehler */ } }),
        h('p', { class: 'muted' }, 'Fehlt ein Liedtext in Navidrome, fragt Couchdeck bei lrclib.net nach. Dorthin gehen nur Titel, Künstler, Album und Dauer.'),
        st.hasAdmin ? [h('h2', {}, 'Freigaben'), row('Playlists für andere freigeben', 'Ordner oder einzelne Playlists', () => push(ndSharesScreen()))] : null);
    }
    const nodes = focusables(body);
    if (keep >= 0 && nodes.length) setFocus(nodes[Math.min(keep, nodes.length - 1)], { scroll: false });
    else if (S.stack.at(-1) === screen) focusFirst(screen);
    if (wasEnabled !== !!st?.enabled) reloadMusicHomeLater = true;
  }
  let reloadMusicHomeLater = false;
  const screen = {
    node,
    async render() { draw(await cd.call('nd:status').catch(() => S.nd)); },
    refresh() { return this.render(); },
    onShow() { this.render(); },
    destroy() { if (reloadMusicHomeLater) setTimeout(reloadMusicHome, 50); },
  };
  return screen;
}

function ndSharesScreen() {
  const node = h('div', { class: 'screen' });
  const body = h('div', {}, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('🤝', 'Playlists freigeben', 'Jede Person bekommt eine eigene Kopie – wird jeden Morgen abgeglichen'), body));
  let data = null; const open = new Set();
  async function save(u, share) {
    try {
      await call('nd:shares-set', { userId: u.id, folders: share.folders, playlists: share.playlists });
      u.share = share;
      toast(`Freigabe für ${u.name || u.userName} gespeichert`);
    } catch { /* call zeigt den Fehler */ }
    draw();
  }
  function draw() {
    const keep = focused && body.contains(focused) ? focusables(body).indexOf(focused) : -1;
    body.textContent = '';
    if (!data.users.length) { body.append(h('p', {}, 'In Navidrome gibt es noch keine weiteren Nutzer.')); return; }
    if (!data.folders.length) { body.append(h('p', {}, 'Das Admin-Profil hat noch keine Playlists.')); return; }
    for (const u of data.users) {
      const share = { folders: [...(u.share.folders || [])], playlists: [...(u.share.playlists || [])] };
      body.append(h('h2', {}, `Für ${u.name || u.userName}`));
      for (const f of data.folders) {
        const has = share.folders.includes(f.path);
        const key = `${u.id}|${f.path}`;
        body.append(h('div', { class: 'share-row' },
          h('button', { class: 'setting focusable', oncdselect: () => save(u, { ...share, folders: has ? share.folders.filter((x) => x !== f.path) : [...share.folders, f.path] }) },
            h('span', {}, `${has ? '✓' : '○'} 📁 ${f.name}`), h('span', { class: 'val' }, `${f.playlists.length} Playlists${has ? ' · alle freigegeben' : ''}`)),
          has ? null : h('button', { class: 'chip focusable', oncdselect: () => { if (open.has(key)) open.delete(key); else open.add(key); draw(); } }, open.has(key) ? 'Einzeln ▾' : 'Einzeln ▸')));
        if (!has && open.has(key)) {
          for (const p of f.playlists) {
            const on = share.playlists.includes(p.id);
            body.append(h('button', { class: 'setting focusable indent', oncdselect: () => save(u, { ...share, playlists: on ? share.playlists.filter((x) => x !== p.id) : [...share.playlists, p.id] }) },
              h('span', {}, `${on ? '✓' : '○'} ${p.title}`), h('span', { class: 'val' }, `${p.songCount} Titel`)));
          }
        }
      }
    }
    const nodes = focusables(body);
    if (keep >= 0 && nodes.length) setFocus(nodes[Math.min(keep, nodes.length - 1)], { scroll: false });
    else focusFirst(screen);
  }
  const screen = {
    node,
    async render() {
      try { data = await call('nd:shares'); } catch (e) { body.textContent = e.message; return; }
      draw();
    },
  };
  return screen;
}

// ---------- Rückblick ----------

function rueckblickScreen() {
  const node = h('div', { class: 'screen rb' });
  const chips = h('div', { class: 'navrow' });
  const body = h('div', {}, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('📅', 'Rückblick', `Was ${S.nd?.active?.name || 'du'} gehört hat – aus dem Hörprotokoll`), chips, body));
  let periods = []; let sel = null;
  const chip = (label, on, fn) => h('button', { class: `chip focusable${on ? ' active' : ''}`, oncdselect: fn }, label);
  function drawChips() {
    const months = periods.find((p) => p.year === sel.year)?.months || [];
    chips.replaceChildren(
      ...periods.map((p) => chip(String(p.year), sel.year === p.year && !sel.month, () => { sel = { year: p.year, month: null }; drawChips(); load(); })),
      ...months.map((m) => chip(MONTHS[m - 1].slice(0, 3), sel.month === m, () => { sel = { year: sel.year, month: m }; drawChips(); load(); })));
  }
  async function load() {
    const want = { ...sel };
    body.replaceChildren(h('div', { class: 'spinner' }));
    let r;
    try { r = await call('rb:review', want); } catch { return; }
    if (sel.year !== want.year || sel.month !== want.month) return;
    draw(r);
  }
  function draw(r) {
    const label = sel.month ? `${MONTHS[sel.month - 1]} ${sel.year}` : String(sel.year);
    const n = (x) => Number(x || 0).toLocaleString('de-DE');
    const stat = (num, text) => h('div', { class: 'rb-stat' }, h('div', { class: 'rb-num' }, num), h('div', { class: 'rb-label' }, text));
    const card = (title, ...children) => h('section', { class: 'rb-card focusable', tabindex: -1 }, h('h2', {}, title), children);
    const list = (title, items, fmt) => (items.length ? card(title, h('ol', {}, items.map((x) => h('li', {}, fmt(x))))) : null);
    const bars = (title, values, labels) => {
      const max = Math.max(1, ...values);
      return card(title, h('div', { class: 'rb-chart' }, values.map((v, i) => h('div', { class: 'rb-bar', title: `${labels[i]}: ${v}` },
        h('i', { style: { height: `${(v / max) * 100}%` } }), h('span', {}, labels[i])))));
    };
    if (!r.plays) { body.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, `${label}: noch nichts gehört`))); focusFirst(screen); return; }
    const save = h('button', { class: 'action primary focusable', oncdselect: async () => {
      save.textContent = 'Wird angelegt …';
      try { const x = await call('rb:playlist', sel); toast(`Playlist „${x.playlist.title}“ mit ${x.count} Titeln angelegt`); } catch { /* call zeigt den Fehler */ }
      save.textContent = '☰ Top-Songs als Playlist speichern';
    } }, '☰ Top-Songs als Playlist speichern');
    fill(body,
      h('div', { class: 'rb-stats' }, stat(n(r.minutes), 'Minuten Musik'), stat(n(r.plays), 'Wiedergaben'), stat(n(r.activeDays), 'Tage mit Musik'),
        stat(n(r.streak.days), 'Tage am Stück'), stat(n(r.newArtists.count), 'Künstler neu entdeckt')),
      h('div', { class: 'actions' }, save),
      h('div', { class: 'rb-grid' },
        list('Top-Künstler', r.topArtists, (x) => [h('b', {}, x.artist), h('span', { class: 'muted' }, ` · ${n(x.plays)}× · ${n(x.minutes)} min`)]),
        list('Top-Songs', r.topTracks, (x) => [h('b', {}, x.track), h('span', { class: 'muted' }, ` · ${x.artist} · ${n(x.plays)}×`)]),
        list('Top-Alben', r.topAlbums, (x) => [h('b', {}, x.album), h('span', { class: 'muted' }, ` · ${x.artist} · ${n(x.plays)}×`)])),
      h('div', { class: 'rb-grid' },
        bars(r.peakHour != null ? `Tageszeit · am meisten um ${r.peakHour} Uhr` : 'Tageszeit', r.hours, r.hours.map((_, i) => (i % 3 === 0 ? String(i) : ''))),
        bars('Wochentage', r.weekdays, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']),
        r.months ? bars('Monate (Minuten)', r.months, MONTHS.map((m) => m.slice(0, 3))) : null),
      r.newArtists.examples.length ? card('Neu entdeckt', h('p', {}, r.newArtists.examples.join(' · '))) : null,
      r.streak.days > 1 ? h('p', { class: 'muted' }, `Längste Serie: ${r.streak.days} Tage (${r.streak.from} bis ${r.streak.to}).`) : null);
  }
  const screen = {
    node,
    async render() {
      try { periods = await call('rb:periods'); } catch (e) { body.textContent = e.message; return; }
      if (!periods.length) {
        body.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'Noch nichts gesammelt'),
          h('p', {}, 'Der Rückblick entsteht aus dem Hörprotokoll: Jede über Navidrome gehörte Wiedergabe wird gesammelt. Nach ein paar Tagen Musik steht hier, was am häufigsten lief.')));
        focusFirst(screen);
        return;
      }
      sel = { year: periods[0].year, month: null };
      drawChips();
      await load();
      focusFirst(screen);
    },
  };
  return screen;
}
