'use strict';
/* Couchdeck – Oberfläche: Kino: Startseite, Spotlight, Downloads/neu verfügbar, Bibliothek, Suche.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Home ----------

// Musik und Playlists haben im Kino keinen Reiter – dafür ist der Bereich Musik da.
const KINO_HIDDEN_VIEWS = new Set(['music', 'playlists']);

// Filme und Serien teilen sich die Reihe „Neu hinzugefügt“ (neueste zuerst); andere Bibliotheken behalten „Neu in …“.
const NEW_MIXED = new Set(['movies', 'tvshows']);

/** Neueste Filme und Serien gemischt: nach Datum der zuletzt hinzugefügten Datei, höchstens 30. */
function newlyAdded(latest) {
  const when = (it) => Date.parse(it.DateLastMediaAdded || it.DateCreated || '') || 0;
  const seen = new Set();
  return latest.filter(({ view }) => NEW_MIXED.has(view.CollectionType)).flatMap(({ items }) => items)
    .filter((it) => { const k = it.SeriesId || it.Id; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => when(b) - when(a)).slice(0, 30);
}

function homeScreen() {
  const node = h('div', { class: 'screen' });
  const content = h('div', {}, h('div', { class: 'spinner' }));
  const scroll = h('div', { class: 'scroll' }, content);
  node.append(scroll);
  let spot = null;

  async function load() {
    let data; let later = [];
    try { [data, later] = await Promise.all([cd.call('jf:home'), cd.call('later:list').catch(() => [])]); } catch (e) {
      content.textContent = '';
      content.append(h('div', { class: 'empty' }, 'Bibliothek konnte nicht geladen werden: ' + e.message),
        h('div', { class: 'navrow' }, h('button', { class: 'chip focusable', oncdselect: load }, 'Erneut versuchen')));
      focusFirst(screen);
      return;
    }
    const keep = focused && node.contains(focused) ? focused.item?.Id : null;
    content.textContent = '';
    const VIEW_ICON = { movies: '🎞', tvshows: '📺', boxsets: '🗂', music: '♪', homevideos: '🏠' };
    const nav = h('div', { class: 'navrow' },
      h('button', { class: 'chip focusable', oncdselect: () => push(searchScreen()) }, h('span', { class: 'ci' }, '🔍'), 'Suche'),
      h('button', { class: 'chip focusable', oncdselect: () => push(seerrScreen()) }, h('span', { class: 'ci' }, '➕'), 'Anfragen'),
      data.views.filter((v) => !KINO_HIDDEN_VIEWS.has(v.CollectionType)).map((v) => h('button', { class: 'chip focusable', oncdselect: () => push(libraryScreen(v)) },
        h('span', { class: 'ci' }, VIEW_ICON[v.CollectionType] || '▤'), v.Name)),
      h('button', { class: 'chip focusable', oncdselect: openMenu }, h('span', { class: 'ci' }, '☰'), 'Menü'));
    // Kino ohne Musik: Neuheiten nur aus Film-/Serien-/sonstigen Videobibliotheken
    const latest = data.latest.filter(({ view }) => !KINO_HIDDEN_VIEWS.has(view.CollectionType));
    const freshAll = newlyAdded(latest);
    // Spotlight: Weiterschauen zuerst, dann Neuheiten – nur Titel mit Hintergrundbild
    const pool = [...data.resume, ...data.nextUp, ...freshAll];
    const seenIds = new Set();
    const featured = pool.filter((it) => {
      const key = it.SeriesId || it.Id;
      if (seenIds.has(key) || !backdropUrl(it)) return false;
      seenIds.add(key); return true;
    }).slice(0, 7);
    spot?.destroy();
    spot = featured.length ? spotlight(featured.map((it) => jfSlide(it, data))) : null;
    content.append(...[nav,
      spot?.node,
      activityRows(),
      row('Weiterschauen', data.resume, { wide: true, onSelect: (it) => play([it.Id]) }),
      row('🆕 Neu hinzugefügt', freshAll),
      row('📌 Später ansehen', later),
      row('🆕 Neue Folgen deiner Serien', data.newEpisodes || [], { wide: true, onSelect: (it) => play([it.Id]) }),
      row('Nächste Folgen', data.nextUp, { wide: true, onSelect: (it) => play([it.Id]) }),
      ...latest.filter(({ view }) => !NEW_MIXED.has(view.CollectionType)).map(({ view, items }) => row(`Neu in ${view.Name}`, items))].filter(Boolean));
    if (!data.resume.length && !data.nextUp.length && !latest.some((l) => l.items.length)) {
      content.append(h('div', { class: 'empty' }, 'Noch nichts in der Bibliothek.'));
    }
    const again = keep && [...node.querySelectorAll('.card')].find((c) => c.item?.Id === keep);
    if (again) setFocus(again, { scroll: false });
    else {
      const first = spot?.focusEl || node.querySelector('.row .card') || node.querySelector('.chip');
      if (first) setFocus(first, { scroll: false });
    }
  }

  const screen = {
    node,
    render: load,
    refresh: load,
    kinoHome: true,
    destroy: () => spot?.destroy(),
    onAction() { return false; },
  };
  return screen;
}

// ---------- Spotlight (großes Banner oben) ----------

/** Folie aus einem Jellyfin-Titel. */
function jfSlide(it) {
  const ud = it.UserData || {};
  const resume = ud.PlaybackPositionTicks > 0;
  const isEp = it.Type === 'Episode';
  return {
    key: it.Id,
    bg: backdropUrl(it),
    logo: logoUrl(it, 260),
    title: isEp ? it.SeriesName : it.Name,
    kicker: resume ? 'Weiterschauen' : isEp ? 'Nächste Folge' : it.Type === 'Series' ? 'Neue Serie' : 'Neu in der Bibliothek',
    meta: [isEp ? `${epCode(it)} · ${it.Name}` : null, it.ProductionYear, it.RunTimeTicks ? runtime(it.RunTimeTicks) : null,
      it.OfficialRating, it.CommunityRating ? `★ ${it.CommunityRating.toFixed(1)}` : null],
    text: it.Overview || '',
    progress: resume ? ud.PlayedPercentage : null,
    playLabel: resume ? '▶ Fortsetzen' : PLAYABLE.has(it.Type) ? '▶ Abspielen' : 'Öffnen',
    onPlay: () => (PLAYABLE.has(it.Type) ? play([it.Id]) : openItem(it)),
    onOpen: () => openItem(it),
    infoCard: { item: it, dispatchEvent: () => openItem(it) },
  };
}

/** Folie aus einem YouTube-Video. */
function ytSlide(e, list) {
  return {
    key: e.id,
    bg: `https://i.ytimg.com/vi/${e.id}/maxresdefault.jpg`,
    bgFallback: e.thumb,
    title: e.title,
    kicker: `Neu von ${e.channel || 'deinen Kanälen'}`,
    meta: [fmtDur(e.duration), fmtViews(e.views), fmtAgo(e.timestamp)],
    text: '',
    playLabel: '▶ Abspielen',
    onPlay: () => ytPlay(list, list.indexOf(e)),
    onOpen: () => ytPlay(list, list.indexOf(e)),
    infoCard: { ytItem: e, dispatchEvent: () => ytPlay(list, list.indexOf(e)) },
  };
}

/**
 * Banner mit automatisch wechselnden Folien.
 * Fokus liegt auf dem ganzen Banner: ←/→ blättern, A abspielen, X Infos.
 */
function spotlight(slides) {
  let idx = 0; let timer = null;
  const bgA = h('div', { class: 'spot-bg' }); const bgB = h('div', { class: 'spot-bg' });
  let front = bgA;
  const kicker = h('div', { class: 'spot-kicker' });
  const titleBox = h('div', { class: 'spot-title' });
  const meta = h('div', { class: 'spot-meta' });
  const text = h('p', { class: 'spot-text' });
  const prog = h('div', { class: 'spot-progress' }, h('i'));
  const playBtn = h('span', { class: 'spot-btn primary', onclick: (e) => { e.stopPropagation(); slides[idx].onPlay(); } });
  const infoBtn = h('span', { class: 'spot-btn', onclick: (e) => { e.stopPropagation(); slides[idx].onOpen(); } }, 'ⓘ Details');
  const dots = h('div', { class: 'spot-dots' }, slides.map((_, i) => h('span', { onclick: (e) => { e.stopPropagation(); go(i); } })));
  const prevA = h('span', { class: 'spot-arrow left', onclick: (e) => { e.stopPropagation(); go(idx - 1); } }, '‹');
  const nextA = h('span', { class: 'spot-arrow right', onclick: (e) => { e.stopPropagation(); go(idx + 1); } }, '›');
  const body = h('div', { class: 'spot-body' }, kicker, titleBox, meta, text, prog, h('div', { class: 'spot-actions' }, playBtn, infoBtn));
  const node = h('button', { class: 'spotlight focusable', tabindex: -1, oncdselect: () => slides[idx].onPlay() },
    bgA, bgB, h('div', { class: 'spot-shade' }), body, slides.length > 1 ? [prevA, nextA, dots] : null);

  function draw() {
    const sl = slides[idx];
    const back = front === bgA ? bgB : bgA;
    const url = sl.bg;
    const pre = new Image();
    pre.onload = () => { back.style.backgroundImage = `url("${url}")`; back.classList.add('on'); front.classList.remove('on'); front = back; };
    pre.onerror = () => { if (sl.bgFallback) { back.style.backgroundImage = `url("${sl.bgFallback}")`; back.classList.add('on'); front.classList.remove('on'); front = back; } };
    pre.src = url;
    kicker.textContent = sl.kicker;
    titleBox.textContent = '';
    if (sl.logo) {
      const im = h('img', { class: 'logo', src: sl.logo, alt: sl.title });
      im.addEventListener('error', () => im.replaceWith(h('h1', {}, sl.title)));
      titleBox.append(im);
    } else titleBox.append(h('h1', {}, sl.title));
    meta.textContent = '';
    for (const m of sl.meta.filter(Boolean)) meta.append(h('span', {}, m));
    text.textContent = sl.text;
    text.hidden = !sl.text;
    prog.hidden = sl.progress == null;
    prog.firstChild.style.width = `${sl.progress || 0}%`;
    playBtn.textContent = sl.playLabel;
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === idx));
    body.classList.remove('swap'); void body.offsetWidth; body.classList.add('swap');
    node.infoCard = sl.infoCard;
    node.item = sl.infoCard.item; node.ytItem = sl.infoCard.ytItem; // X zeigt Infos
    if (sl.infoCard.ytItem && node.classList.contains('focused')) ytPrefetchSoon(sl.infoCard.ytItem, node);
  }
  function go(i) { idx = (i + slides.length) % slides.length; draw(); restart(); }
  function restart() {
    clearInterval(timer);
    if (slides.length > 1) timer = setInterval(() => { if (!node.classList.contains('focused') && document.contains(node)) go(idx + 1); }, 9000);
  }
  node.onAdjust = (d) => go(idx + d); // ←/→ blättern
  node.addEventListener('cdfocus', () => { const y = slides[idx]?.infoCard?.ytItem; if (y) ytPrefetchSoon(y, node); });
  draw(); restart();
  return { node, focusEl: node, destroy: () => clearInterval(timer) };
}

// ---------- Downloads & neu verfügbare Anfragen (Seerr) ----------

let activityCache = null;
const activityHost = h('div', { class: 'activity' });

function fmtEta(iso) {
  if (!iso) return '';
  const min = Math.round((new Date(iso) - Date.now()) / 60000);
  if (min <= 0) return 'gleich fertig';
  return min < 60 ? `noch ${min} min` : `noch ${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Kachel, deren Daten für das Info-Fenster (X) erst bei Bedarf geladen werden. */
function withLazyInfo(node, loader) {
  node.lazyInfo = loader;
  return node;
}

function drawActivity() {
  const a = activityCache;
  const keep = focused && activityHost.contains(focused) ? focused.dataset.key : null;
  activityHost.textContent = '';
  if (!a) return;
  if (a.downloads.length) {
    const items = h('div', { class: 'row-items' });
    for (const d of a.downloads) {
      const pct = Math.round(d.progress * 100);
      items.append(withLazyInfo(h('button', { class: 'card wide dl focusable', tabindex: -1, data: { key: 'dl-' + d.key },
        oncdselect: () => push(seerrDetailScreen({ id: d.tmdbId, mediaType: d.mediaType, title: d.title })) },
      h('div', { class: 'img', style: d.backdrop ? { backgroundImage: `url("${d.backdrop}")` } : {} },
        h('div', { class: 'dl-pct' }, `${pct} %`),
        h('div', { class: 'progress' }, h('i', { style: { width: `${pct}%` } }))),
      h('div', { class: 'title' }, d.title),
      h('div', { class: 'sub' }, [fmtEta(d.eta), d.parts > 1 ? `${d.parts} Dateien` : null].filter(Boolean).join(' · '))),
      async () => ({ seerrItem: await cd.call('seerr:details', { mediaType: d.mediaType, id: d.tmdbId }) })));
    }
    activityHost.append(h('section', { class: 'row' }, h('h2', {}, '⬇ Wird geladen'), items));
  }
  const fresh = a.available.filter((x) => x.jellyfinId && x.updatedAt && Date.now() - new Date(x.updatedAt) < 7 * 864e5);
  if (fresh.length) {
    const items = h('div', { class: 'row-items' });
    for (const x of fresh) {
      items.append(withLazyInfo(h('button', { class: 'card focusable', tabindex: -1, data: { key: 'av-' + x.key },
        oncdselect: () => push(detailScreen({ Id: x.jellyfinId })) },
      h('div', { class: 'img', style: x.poster ? { backgroundImage: `url("${x.poster}")` } : {} },
        h('div', { class: 'badge done wide-badge' }, x.status === 4 ? 'Teilweise da' : 'Neu da')),
      h('div', { class: 'title' }, x.title),
      h('div', { class: 'sub' }, 'Deine Anfrage')),
      async () => ({ item: await cd.call('jf:item', x.jellyfinId) })));
    }
    activityHost.append(h('section', { class: 'row' }, h('h2', {}, '✨ Neu für dich'), items));
  }
  const again = keep && activityHost.querySelector(`[data-key="${CSS.escape(keep)}"]`);
  if (again) setFocus(again, { scroll: false });
}

function activityRows() {
  cd.call('seerr:activity').then((a) => { activityCache = a; drawActivity(); }).catch(() => {});
  drawActivity();
  return activityHost;
}

cd.on('activity', (a) => { activityCache = a; drawActivity(); });

// ---------- Bibliothek ----------

function libraryScreen(view) {
  const node = h('div', { class: 'screen' });
  const grid = h('div', { class: 'grid' });
  const filters = [
    ['Alle', {}],
    ['Ungesehen', { isPlayed: false }],
    ['Favoriten', { isFavorite: true }],
  ];
  const SORTS = [
    ['Name', { sortBy: 'SortName', sortOrder: 'Ascending' }],
    ['Neu hinzugefügt', { sortBy: 'DateCreated', sortOrder: 'Descending' }],
    ['Jahr', { sortBy: 'ProductionYear,SortName', sortOrder: 'Descending' }],
    ['Bewertung', { sortBy: 'CommunityRating,SortName', sortOrder: 'Descending' }],
    ['Laufzeit (kurz zuerst)', { sortBy: 'Runtime,SortName', sortOrder: 'Ascending' }],
  ];
  let filter = filters[0][1];
  let sortIdx = 0;
  let genre = null; // { Id, Name }
  let start = 0; let total = 0; let loading = false;

  const types = {
    movies: 'Movie', tvshows: 'Series', boxsets: 'BoxSet', music: 'MusicAlbum', musicvideos: 'MusicVideo', homevideos: 'Video,Photo',
  }[view.CollectionType];

  const sortChip = h('button', { class: 'tab focusable', oncdselect: () => { sortIdx = (sortIdx + 1) % SORTS.length; drawChips(); reset(); } });
  const genreChip = h('button', { class: 'tab focusable', oncdselect: pickGenre });
  const randomChip = h('button', { class: 'tab focusable', oncdselect: randomPick }, '🎲 Zufällig');
  function drawChips() {
    sortChip.textContent = `Sortierung: ${SORTS[sortIdx][0]}`;
    genreChip.textContent = `Genre: ${genre ? genre.Name : 'alle'}`;
    genreChip.classList.toggle('active', !!genre);
  }
  drawChips();
  const tabs = h('div', { class: 'tabs' }, filters.map(([name, f], i) =>
    h('button', { class: `tab focusable${i === 0 ? ' active' : ''}`, oncdselect: (e) => {
      for (const t of tabs.querySelectorAll('.filter')) t.classList.remove('active');
      e.currentTarget.classList.add('active');
      filter = f; reset();
    } }, name)), sortChip, genreChip, randomChip);
  for (const t of [...tabs.children].slice(0, filters.length)) t.classList.add('filter');
  const count = h('span', { style: { color: 'var(--muted)', fontSize: '1.2rem', marginLeft: '1rem' } });
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, view.Name, count), tabs, grid));

  const query = () => ({
    parentId: view.Id, recursive: !!types, includeItemTypes: types,
    ...SORTS[sortIdx][1], ...filter, ...(genre ? { genreIds: genre.Id } : {}),
  });

  async function more() {
    if (loading || (total && start >= total)) return;
    loading = true;
    try {
      const res = await cd.call('jf:items', { ...query(), startIndex: start, limit: 120 });
      total = res.TotalRecordCount; start += res.Items.length;
      count.textContent = `${total}`;
      const first = !grid.children.length;
      for (const it of res.Items) {
        const c = cardFor(it);
        c.addEventListener('cdfocus', () => { if ([...grid.children].indexOf(c) > grid.children.length - 24) more(); });
        grid.append(c);
      }
      // Beim ersten Laden direkt auf die erste Kachel (statt auf den Filter)
      if (first && grid.firstChild && (!node.contains(focused) || focused.classList.contains('tab'))) setFocus(grid.firstChild, { scroll: false });
      if (!total) grid.append(h('div', { class: 'empty' }, 'Keine Einträge.'));
    } finally { loading = false; }
  }
  function reset() { start = 0; total = 0; grid.textContent = ''; more(); }

  async function randomPick() {
    const res = await call('jf:items', { ...query(), sortBy: 'Random', limit: 1 });
    const it = res.Items?.[0];
    if (it) openItem(it); else toast('Nichts gefunden');
  }

  async function pickGenre() {
    const res = await call('jf:genres', view.Id);
    const list = h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, 'Genre'),
      h('button', { class: 'chip focusable close', oncdselect: closeOverlay }, '✕ Schließen')));
    const choose = (g) => { genre = g; closeOverlay(); drawChips(); reset(); };
    list.append(h('button', { class: 'setting focusable', 'data-autofocus': !genre || null, oncdselect: () => choose(null) },
      h('span', {}, 'Alle Genres'), h('span', { class: `val${!genre ? ' on' : ''}` }, !genre ? '●' : '')));
    for (const g of res.Items || []) {
      const on = genre?.Id === g.Id;
      list.append(h('button', { class: 'setting focusable', 'data-autofocus': on || null, oncdselect: () => choose({ Id: g.Id, Name: g.Name }) },
        h('span', {}, g.Name), h('span', { class: `val${on ? ' on' : ''}` }, on ? '●' : '')));
    }
    showOverlay(list, { onAction: (a) => (a === 'back' ? (closeOverlay(), true) : false), hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Schließen']] });
  }

  return { node, render: more, refresh: () => {} };
}

function personScreen(person) {
  const node = h('div', { class: 'screen' });
  const grid = h('div', { class: 'grid' }, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, person.Name), grid));
  return {
    node,
    async render() {
      const res = await call('jf:person', person.Id);
      grid.textContent = '';
      for (const it of res.Items || []) grid.append(cardFor(it));
      if (!res.Items?.length) grid.append(h('div', { class: 'empty' }, 'Keine weiteren Titel in der Bibliothek.'));
      focusFirst(this);
    },
  };
}

function detailScreen(stub, { seasonId } = {}) {
  const node = h('div', { class: 'screen' });
  const scroll = h('div', { class: 'scroll' }, h('div', { class: 'spinner' }));
  node.append(scroll);
  const screen = { node, itemId: stub.Id, render: load, refresh: load };
  let item = null;

  async function load() {
    try { item = await cd.call('jf:item', stub.Id); } catch { return; }
    screen.backdrop = backdropUrl(item);
    setBackdrop(screen.backdrop);
    const keepId = focused && node.contains(focused) ? focused.dataset.key : null;
    scroll.textContent = '';
    const ud = item.UserData || {};
    const streams = item.MediaStreams || item.MediaSources?.[0]?.MediaStreams || [];
    const video = streams.find((s) => s.Type === 'Video');
    const audios = streams.filter((s) => s.Type === 'Audio');
    const subs = streams.filter((s) => s.Type === 'Subtitle');

    const actions = h('div', { class: 'actions' });
    if (PLAYABLE.has(item.Type)) {
      if (ud.PlaybackPositionTicks > 0) {
        actions.append(
          h('button', { class: 'action primary focusable', 'data-autofocus': true, data: { key: 'resume' }, oncdselect: () => play([item.Id]) },
            `▶ Fortsetzen (${runtime(ud.PlaybackPositionTicks)})`),
          h('button', { class: 'action focusable', data: { key: 'restart' }, oncdselect: () => play([item.Id], { startTicks: 0 }) }, '↺ Von vorn'));
      } else {
        actions.append(h('button', { class: 'action primary focusable', 'data-autofocus': true, data: { key: 'play' }, oncdselect: () => play([item.Id], { startTicks: 0 }) }, '▶ Abspielen'));
      }
    } else if (item.Type === 'Series') {
      actions.append(h('button', { class: 'action primary focusable', 'data-autofocus': true, data: { key: 'play' }, oncdselect: playSeries }, '▶ Abspielen'),
        h('button', { class: 'action focusable', data: { key: 'shuffle' }, oncdselect: async () => {
          const res = await call('jf:items', { parentId: item.Id, recursive: true, includeItemTypes: 'Episode', limit: 500 });
          const ids = res.Items.map((i) => i.Id).sort(() => Math.random() - 0.5);
          if (ids.length) play(ids, { startTicks: 0 });
        } }, '⤮ Zufällig'));
    }
    actions.append(
      h('button', { class: 'action focusable', data: { key: 'played' }, oncdselect: async () => {
        await call('jf:setPlayed', { id: item.Id, played: !ud.Played }); load();
      } }, ud.Played ? '✓ Gesehen' : '○ Als gesehen markieren'),
      h('button', { class: 'action focusable', data: { key: 'fav' }, oncdselect: async () => {
        await call('jf:setFavorite', { id: item.Id, fav: !ud.IsFavorite }); load();
      } }, ud.IsFavorite ? '♥ Favorit' : '♡ Favorit'));
    if (PLAYABLE.has(item.Type) || item.Type === 'Series') {
      const later = await cd.call('later:has', item.Id).catch(() => false);
      actions.append(h('button', { class: 'action focusable', data: { key: 'later' }, oncdselect: async () => {
        const on = await call('later:toggle', { id: item.Id, title: item.Name });
        toast(on ? `„${item.Name}“ auf „Später ansehen“` : 'Von „Später ansehen“ entfernt'); load();
      } }, later ? '📌 Gemerkt' : '📌 Später ansehen'));
    }

    scroll.append(h('div', { class: 'detail' },
      h('div', { class: 'poster', style: { backgroundImage: `url("${posterUrl(item, 720)}")` } }),
      h('div', { class: 'info' },
        titleNode(item, item.Type === 'Episode' ? item.SeriesName : item.Name),
        h('div', { class: 'meta' },
          item.Type === 'Episode' ? h('span', {}, `${epCode(item)} · ${item.Name}`) : null,
          item.ProductionYear ? h('span', {}, item.ProductionYear) : null,
          item.RunTimeTicks ? h('span', {}, runtime(item.RunTimeTicks)) : null,
          item.OfficialRating ? h('span', {}, item.OfficialRating) : null,
          item.CommunityRating ? h('span', {}, `★ ${item.CommunityRating.toFixed(1)}`) : null,
          item.Genres?.length ? h('span', {}, item.Genres.slice(0, 3).join(', ')) : null),
        actions,
        item.Overview ? h('p', {}, item.Overview) : null,
        video ? h('div', { class: 'tracks' }, [video.DisplayTitle,
          audios.length ? `${audios.length} Tonspur${audios.length > 1 ? 'en' : ''}` : null,
          subs.length ? `${subs.length} Untertitel` : null].filter(Boolean).join(' · ')) : null)));

    if (item.Type === 'Series') await seriesPart();
    castRow();
    await similarRow();
    const again = keepId && node.querySelector(`[data-key="${CSS.escape(keepId)}"]`);
    if (again) setFocus(again, { scroll: false }); else focusFirst(screen);
  }

  /** Besetzung (Schauspieler mit Rolle); Auswahl zeigt deren Filme/Serien. */
  function castRow() {
    const people = (item.People || []).filter((p) => p.Type === 'Actor' || p.Type === 'Director').slice(0, 20);
    if (!people.length) return;
    const row = h('div', { class: 'row-items' });
    for (const p of people) {
      const url = p.PrimaryImageTag ? img(p.Id, 'Primary', p.PrimaryImageTag, 300) : '';
      const c = h('button', { class: 'card person focusable', tabindex: -1, data: { key: 'p-' + p.Id }, oncdselect: () => push(personScreen(p)) },
        h('div', { class: 'img', style: url ? { backgroundImage: `url("${url}")` } : {} }, url ? null : h('div', { class: 'fallback' }, '👤')),
        h('div', { class: 'title' }, p.Name),
        h('div', { class: 'sub' }, p.Type === 'Director' ? 'Regie' : (p.Role || '')));
      row.append(c);
    }
    scroll.append(h('section', { class: 'row' }, h('h2', {}, 'Besetzung'), row));
  }

  async function similarRow() {
    try {
      const res = await cd.call('jf:similar', item.Id);
      const r = row('Ähnliche Titel', res.Items || []);
      if (r) scroll.append(r);
    } catch { /* optional */ }
  }

  async function playSeries() {
    const res = await call('jf:items', { parentId: item.Id, recursive: true, includeItemTypes: 'Episode', isPlayed: false, limit: 1, sortBy: 'ParentIndexNumber,IndexNumber' });
    const first = res.Items[0] || (await call('jf:items', { parentId: item.Id, recursive: true, includeItemTypes: 'Episode', limit: 1, sortBy: 'ParentIndexNumber,IndexNumber' })).Items[0];
    if (first) play([first.Id]);
  }

  async function seriesPart() {
    const seasons = (await call('jf:seasons', item.Id)).Items || [];
    if (!seasons.length) return;
    let current = seasons.find((s) => s.Id === seasonId)
      || seasons.find((s) => (s.UserData?.UnplayedItemCount || 0) > 0 && s.IndexNumber > 0) || seasons[0];
    const tabs = h('div', { class: 'tabs' });
    const eps = h('div', { class: 'episodes' });
    for (const s of seasons) {
      tabs.append(h('button', { class: `tab focusable${s.Id === current.Id ? ' active' : ''}`, data: { key: 'season-' + s.Id }, oncdselect: (e) => {
        for (const t of tabs.children) t.classList.remove('active');
        e.currentTarget.classList.add('active');
        current = s; seasonId = s.Id; showEpisodes();
      } }, s.Name));
    }
    scroll.append(tabs, eps);
    async function showEpisodes() {
      eps.textContent = '';
      const list = (await call('jf:episodes', { seriesId: item.Id, seasonId: current.Id })).Items || [];
      list.forEach((ep, i) => {
        const ud = ep.UserData || {};
        const pct = ud.PlayedPercentage && !ud.Played ? ud.PlayedPercentage : 0;
        const n = h('button', { class: 'list-item focusable', data: { key: 'ep-' + ep.Id }, oncdselect: () =>
          play(list.slice(i).map((x) => x.Id)) },
        h('div', { class: 'thumb', style: { backgroundImage: `url("${wideUrl(ep, 300)}")` } },
          ud.Played ? h('div', { class: 'badge done' }, '✓') : null,
          pct ? h('div', { class: 'progress' }, h('i', { style: { width: `${pct}%` } })) : null),
        h('div', {}, h('h3', {}, `${ep.IndexNumber ?? ''}. ${ep.Name}`),
          h('p', {}, [runtime(ep.RunTimeTicks), ep.Overview].filter(Boolean).join(' · '))));
        eps.append(n);
      });
    }
    await showEpisodes();
  }

  return screen;
}

// ---------- Suche ----------

function searchScreen() {
  const node = h('div', { class: 'screen' });
  const results = h('div', { class: 'grid' });
  let t = null; let seq = 0; let scope = 'video'; let term = '';
  async function run() {
    const my = ++seq;
    if (term.length < 2) { results.textContent = ''; return; }
    const res = await call('jf:search', { term, scope });
    if (my !== seq) return;
    results.textContent = '';
    for (const it of res.Items) results.append(cardFor(it));
    if (!res.Items.length) results.append(h('div', { class: 'empty' }, scope === 'music' ? 'Keine Musik gefunden.' : 'Keine Filme oder Serien gefunden.'));
  }
  const kb = keyboard((v) => {
    clearTimeout(t);
    term = v.trim();
    t = setTimeout(run, 350);
  });
  // Standard: nur Filme und Serien; Musik auf Wunsch als eigener Reiter
  const SCOPES = [['video', '🎞 Filme & Serien'], ['music', '♪ Musik']];
  const tabs = h('div', { class: 'tabs search-scope' }, SCOPES.map(([key, name]) =>
    h('button', { class: `tab focusable${key === scope ? ' active' : ''}`, data: { scope: key }, oncdselect: (e) => {
      if (scope === key) return;
      scope = key;
      for (const b of tabs.children) b.classList.toggle('active', b === e.currentTarget);
      clearTimeout(t); run();
    } }, name)));
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'Suche'),
    h('div', { class: 'search-layout' }, kb.node, h('div', { class: 'search-results' }, tabs, results))));
  return {
    node, keyboard: kb,
    onAction(a) {
      const onKeys = focused?.closest('.osk');
      if (a === 'west' && onKeys) { kb.backspace(); return true; }
      if (a === 'north' && onKeys) { kb.type(' '); return true; }
      return false;
    },
    hints: () => [['A', 'a', 'Auswählen'], ['X', 'x', 'Löschen / Info'], ['Y', 'y', 'Leerzeichen'], ['B', 'b', 'Zurück']],
  };
}
