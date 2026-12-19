'use strict';
/* Couchdeck – Oberfläche: Anfragen (Seerr) und Kurzinfo.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Anfragen (Seerr) ----------

const SEERR_STATUS = { 2: 'Angefragt', 3: 'In Bearbeitung', 4: 'Teilweise da', 5: 'Verfügbar', 6: 'Gelöscht' };
const REQUEST_STATUS = { 1: 'Wartet auf Freigabe', 2: 'Freigegeben', 3: 'Abgelehnt', 4: 'Fehlgeschlagen', 5: 'Erledigt' };

function seerrCard(it, onSelect) {
  if (it.mediaType === 'person') {
    const node = h('button', { class: 'card person focusable', tabindex: -1 },
      h('div', { class: 'img', style: it.poster ? { backgroundImage: `url("${it.poster}")` } : {} }, it.poster ? null : h('div', { class: 'fallback' }, '👤')),
      h('div', { class: 'title' }, it.title),
      h('div', { class: 'sub' }, it.knownFor?.length ? `bekannt aus ${it.knownFor.join(', ')}` : 'Person'));
    node.addEventListener('cdselect', () => push(seerrPersonScreen(it)));
    return node;
  }
  const label = SEERR_STATUS[it.status];
  const node = h('button', { class: 'card focusable', tabindex: -1 },
    h('div', { class: 'img', style: it.poster ? { backgroundImage: `url("${it.poster}")` } : {} },
      it.poster ? null : h('div', { class: 'fallback' }, it.title),
      label ? h('div', { class: `badge${it.status === 5 ? ' done' : ''} wide-badge` }, label) : null),
    h('div', { class: 'title' }, it.title),
    h('div', { class: 'sub' }, it.role ? `${it.role}${it.year ? ' · ' + it.year : ''}`
      : [it.year, it.mediaType === 'tv' ? 'Serie' : 'Film', it.rating >= 1 ? `★ ${it.rating.toFixed(1).replace('.', ',')}` : null].filter(Boolean).join(' · ')));
  node.seerrItem = it;
  node.addEventListener('cdselect', () => (onSelect || ((x) => push(seerrDetailScreen(x))))(it));
  return node;
}

function seerrScreen() {
  const node = h('div', { class: 'screen' });
  const info = h('span', { class: 'quota' });
  const body = h('div', {});
  const tabs = h('div', { class: 'tabs' });
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'Anfragen', info), tabs, body));
  let current = null;
  const screen = { node, render: init, refresh: () => current?.refresh?.() };

  async function init() {
    let st;
    try { st = await cd.call('seerr:status'); } catch (e) {
      body.append(h('div', { class: 'empty' }, 'Seerr nicht erreichbar: ' + e.message));
      return;
    }
    if (!st.configured) {
      body.append(h('div', { class: 'empty' },
        h('p', {}, 'Seerr ist noch nicht mit Couchdeck verbunden.'),
        h('p', {}, 'Auf dem Server einmal ausführen und den API-Key aus Seerr (Einstellungen → Allgemein) einfügen:'),
        h('code', { class: 'cmd' }, 'sudo bash /opt/couchdeck/app/deploy/set-seerr-key.sh')));
      return;
    }
    const q = st.quota;
    const fmtQ = (x, label) => (x && x.limit ? `${label}: ${x.remaining ?? '–'} von ${x.limit} frei` : null);
    info.textContent = [st.user?.name, fmtQ(q?.movie, 'Filme'), fmtQ(q?.tv, 'Staffeln')].filter(Boolean).join(' · ');
    const views = [['Entdecken', discoverView], ['Suche', searchView], ['Meine Anfragen', mineView]];
    views.forEach(([name, fn], i) => tabs.append(h('button', {
      class: `tab focusable${i === 0 ? ' active' : ''}`, 'data-autofocus': i === 0 ? true : null,
      oncdselect: (e) => {
        for (const t of tabs.children) t.classList.remove('active');
        e.currentTarget.classList.add('active');
        show(fn);
      },
    }, name)));
    show(discoverView);
    focusFirst(screen);
  }

  function show(fn) {
    current?.destroy?.();
    body.textContent = '';
    screen.keyboard = null;
    current = fn();
    body.append(current.node);
  }

  /**
   * Entdecken: eine ruhige Zeile mit eingeklappten Gruppen – Art, Sortierung, Genre, Zeitraum. Ein Druck klappt nur diese
   * Gruppe auf (die anderen bleiben zu), die Wahl klappt sie wieder zu; B schließt sie ohne Änderung. Genre und Zeitraum
   * erscheinen nur, wo Seerr sie anwenden kann. Die Wahl bleibt gemerkt. Lädt beim Blättern weiter (Controller und Maus).
   */
  const DISC = Object.assign({ type: 'all', sort: 'trends', genre: null, genreName: null, decade: null },
    (() => { try { return JSON.parse(localStorage.getItem('cd-entdecken') || '{}'); } catch { return {}; } })());
  function discoverView() {
    const grid = h('div', { class: 'grid' });
    const bar = h('div', { class: 'tabs disc-bar' });
    const node = h('div', {}, bar, grid);
    const GROUPS = {
      type: { options: [['all', 'Filme & Serien'], ['movie', 'Filme'], ['tv', 'Serien']] },
      sort: { options: [['trends', 'Trends'], ['popular', 'Beliebt'], ['top', 'Bestbewertet'], ['upcoming', 'Demnächst']] },
      genre: { options: null, label: () => DISC.genreName || 'Alle Genres' },
      decade: { options: [[null, 'Alle Jahre'], ['2020', '2020er'], ['2010', '2010er'], ['2000', '2000er'], ['1990', '90er'], ['1980', '80er'], ['old', 'Älter']] },
    };
    let open = null; // aufgeklappte Gruppe
    let page = 0; let total = 1; let loading = false; let seq = 0;

    const visible = () => ['type', 'sort', ...(DISC.sort !== 'trends' && DISC.type !== 'all' ? ['genre'] : []),
      ...(DISC.sort !== 'trends' && DISC.sort !== 'upcoming' ? ['decade'] : [])];
    const current = (g) => (g === 'genre' ? GROUPS.genre.label() : (GROUPS[g].options.find(([k]) => k === DISC[g]) || GROUPS[g].options[0])[1]);

    function drawBar(focusGroup = null) {
      const parts = [];
      for (const g of visible()) {
        if (g === open) {
          for (const [k, l] of GROUPS[g].options) {
            const on = (g === 'genre' ? DISC.genre : DISC[g]) === k;
            parts.push(h('button', { class: `tab focusable disc-opt${on ? ' active' : ''}`, 'data-group': g, 'data-on': on ? '1' : null,
              oncdselect: () => choose(g, k, l) }, l));
          }
        } else {
          const changed = g === 'genre' ? !!DISC.genre : g === 'decade' ? !!DISC.decade : false;
          parts.push(h('button', { class: `tab focusable disc-pill${changed ? ' active' : ''}`, 'data-group': g, oncdselect: () => toggle(g) }, current(g), h('span', { class: 'disc-caret' }, ' ▾')));
        }
      }
      fill(bar, parts);
      const target = focusGroup && (bar.querySelector(`[data-group="${focusGroup}"][data-on]`) || bar.querySelector(`[data-group="${focusGroup}"]`));
      if (target && S.stack.at(-1) === screen && !S.overlay) setFocus(target, { scroll: false });
    }
    async function toggle(g) {
      if (g === 'genre' && !GROUPS.genre.options) {
        try { GROUPS.genre.options = [[null, 'Alle Genres'], ...(await call('seerr:genres', DISC.type)).map((x) => [x.id, x.name])]; } catch { return; }
      }
      open = open === g ? null : g;
      drawBar(g);
    }
    function choose(g, k, l) {
      open = null;
      if (g === 'genre') { DISC.genre = k; DISC.genreName = k ? l : null; } else DISC[g] = k;
      if (g === 'type') { DISC.genre = null; DISC.genreName = null; GROUPS.genre.options = null; }
      try { localStorage.setItem('cd-entdecken', JSON.stringify(DISC)); } catch { /* egal */ }
      drawBar(g); reload();
    }
    // B bei aufgeklappter Gruppe: erst zuklappen
    screen.onAction = (a) => { if (a === 'back' && open) { const g = open; open = null; drawBar(g); return true; } return false; };

    async function more() {
      if (loading || page >= total) return;
      loading = true;
      const my = seq;
      try {
        const res = await call('seerr:discover', { ...DISC, page: page + 1 });
        if (my !== seq) return;
        page = res.page; total = res.totalPages;
        for (const it of res.results) {
          const c = seerrCard(it);
          c.addEventListener('cdfocus', () => { if ([...grid.children].indexOf(c) > grid.children.length - 14) more(); });
          grid.append(c);
        }
        if (!grid.childElementCount) grid.append(h('div', { class: 'empty' }, 'Hier gibt es gerade nichts.'));
      } catch { /* call zeigt den Fehler */ } finally { if (my === seq) loading = false; }
      fillUp();
    }
    // Maus/Mausrad: nachladen, sobald das Ende in Sicht kommt
    function fillUp() {
      const sc = node.closest('.scroll');
      if (sc && page < total && !loading && sc.scrollTop + sc.clientHeight * 2 > sc.scrollHeight) more();
    }
    function reload() { seq += 1; loading = false; page = 0; total = 1; grid.textContent = ''; more(); }
    let sc = null;
    const onScroll = () => fillUp();
    requestAnimationFrame(() => { sc = node.closest('.scroll'); sc?.addEventListener('scroll', onScroll, { passive: true }); });
    drawBar();
    reload();
    return { node, destroy: () => sc?.removeEventListener('scroll', onScroll) };
  }

  function searchView() {
    const results = h('div', { class: 'grid' });
    let t = null; let seq = 0; let last = []; let kind = 'all';
    const KINDS = [['all', 'Alle'], ['movie', 'Filme'], ['tv', 'Serien'], ['person', 'Personen']];
    const kinds = h('div', { class: 'tabs', style: { padding: '0 0 0.8rem' } }, KINDS.map(([k, label], i) =>
      h('button', { class: `tab focusable${i === 0 ? ' active' : ''}`, oncdselect: (e) => {
        for (const x of kinds.children) x.classList.remove('active');
        e.currentTarget.classList.add('active'); kind = k; draw();
      } }, label)));
    function draw() {
      results.textContent = '';
      const list = kind === 'all' ? last : last.filter((it) => it.mediaType === kind);
      for (const it of list) results.append(seerrCard(it));
      if (!list.length && last.length) results.append(h('div', { class: 'empty' }, 'In dieser Kategorie nichts gefunden.'));
      else if (!list.length) results.append(h('div', { class: 'empty' }, 'Nichts gefunden.'));
    }
    const kb = keyboard((v) => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const my = ++seq;
        if (v.trim().length < 2) { results.textContent = ''; last = []; return; }
        try {
          const res = await cd.call('seerr:search', { query: v.trim() });
          if (my !== seq) return;
          last = res.results; draw();
        } catch (e) { if (my === seq) { results.textContent = ''; results.append(h('div', { class: 'empty' }, 'Suche fehlgeschlagen: ' + e.message)); } }
      }, 500);
    });
    screen.keyboard = kb;
    return { node: h('div', { class: 'search-layout' }, kb.node, h('div', { class: 'search-results' }, kinds, results)) };
  }

  function mineView() {
    const list = h('div', { class: 'episodes' }, h('div', { class: 'spinner' }));
    async function load() {
      const items = await call('seerr:mine');
      list.textContent = '';
      if (!items.length) list.append(h('div', { class: 'empty' }, 'Noch keine Anfragen.'));
      for (const r of items) {
        const state = r.status === 5 ? 'Verfügbar' : r.requestStatus === 2 ? (SEERR_STATUS[r.status] || 'Freigegeben') : REQUEST_STATUS[r.requestStatus] || '';
        list.append(h('div', { class: 'req-row' },
          h('button', { class: 'list-item focusable', oncdselect: () => push(seerrDetailScreen({ id: r.tmdbId, mediaType: r.mediaType, title: r.title })) },
            h('div', { class: 'thumb poster-thumb', style: r.poster ? { backgroundImage: `url("${r.poster}")` } : {} }),
            h('div', {}, h('h3', {}, r.title),
              h('p', {}, [r.mediaType === 'tv' ? `Serie${r.seasons.length ? ' · Staffel ' + r.seasons.join(', ') : ''}` : 'Film',
                new Date(r.createdAt).toLocaleDateString('de-DE')].join(' · ')),
              h('p', { class: `req-state s${r.status} r${r.requestStatus}` }, state))),
          r.canCancel && r.status !== 5
            ? h('button', { class: 'action danger focusable', oncdselect: () => cancelSeerrRequest(r, load) }, '✕ Zurückziehen')
            : null));
      }
    }
    load().catch(() => { list.textContent = ''; list.append(h('div', { class: 'empty' }, 'Anfragen konnten nicht geladen werden.')); });
    return { node: list, refresh: load };
  }

  screen.onAction = (a) => {
    const onKeys = focused?.closest('.osk');
    if (screen.keyboard && onKeys && a === 'west') { screen.keyboard.backspace(); return true; }
    if (screen.keyboard && onKeys && a === 'north') { screen.keyboard.type(' '); return true; }
    return false;
  };
  return screen;
}

function cancelSeerrRequest(r, after) {
  const approved = r.requestStatus && r.requestStatus !== 1;
  confirmDialog('Anfrage zurückziehen?',
    `Die Anfrage für „${r.title}“ wird in Seerr gelöscht.` +
    (approved ? ' Sie ist bereits freigegeben – ein laufender Download in Sonarr/Radarr wird dadurch nicht automatisch gestoppt.' : ''),
    'Zurückziehen', async () => {
      try { await cd.call('seerr:cancel', r.id); toast(`Anfrage für „${r.title}“ zurückgezogen`); after?.(); } catch (e) { toast(e.message, 'error'); }
    });
}

function chooseSeriesCancellations(requests, submit) {
  const choices = requests.map(request => {
    const seasons = (request.seasons || []).filter(n => Number.isSafeInteger(n) && n >= 0).sort((a, b) => a - b);
    return { request, seasons, partial: request.status === 1 && seasons.length > 1 && seasons[0] > 0, selected: new Set() };
  });
  const panel = h('div', { class: 'dialog' }, h('h2', {}, 'Serienanfragen zurückziehen'));
  const options = h('div', { class: 'series-cancel-options' });
  const proceed = h('button', { class: 'action primary focusable', disabled: true,
    oncdselect: () => {
      const selected = choices.filter(choice => choice.selected.size).map(choice => {
        const { request, seasons, partial } = choice;
        const whole = !partial || choice.selected.size === seasons.length;
        return { requestId: request.id, expected: { status: request.status, seasons },
          seasons: whole ? null : seasons.filter(n => choice.selected.has(n)),
          label: whole ? `Anfrage #${request.id} vollständig` :
            `Anfrage #${request.id} · Staffel ${seasons.filter(n => choice.selected.has(n)).join(', ')}` };
      });
      if (!selected.length) return;
      confirmDialog('Auswahl bestätigen', selected.map(item => item.label).join('\n') +
        '\nLaufende Downloads und vorhandene Dateien werden dadurch nicht entfernt.',
      'Auswahl zurückziehen', () => submit(selected));
      $('#overlay .dialog p')?.classList.add('series-cancel-review');
    },
  }, 'Weiter zur Bestätigung');
  for (const { request, seasons, partial, selected } of choices) {
    const group = h('fieldset', {}, h('legend', {}, `Anfrage #${request.id}${request.status === 1 ? ' · Offen' : ''}`));
    const actions = h('div', { class: 'actions' });
    for (const value of partial ? seasons : [null]) {
      const label = value !== null ? `Staffel ${value}` :
        seasons.length ? `Ganze Anfrage · Staffel ${seasons.join(', ')}` : 'Ganze Anfrage';
      const button = h('button', { class: 'action focusable', 'aria-pressed': 'false',
        oncdselect: () => {
          if (selected.has(value)) selected.delete(value); else selected.add(value);
          button.setAttribute('aria-pressed', String(selected.has(value)));
          proceed.disabled = !choices.some(choice => choice.selected.size);
        },
      }, label);
      actions.append(button);
    }
    options.append(append(group, actions));
  }
  panel.append(options, h('div', { class: 'actions' }, proceed,
    h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen')));
  const reopen = () => showOverlay(panel, { centered: true, reopen,
    onAction: (a) => a === 'back' ? (closeOverlay(), true) : false });
  reopen();
}

function upcomingEpisode(episode) {
  if (episode.hasFile || typeof episode.airDate !== 'string') return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(episode.airDate) ? episode.airDate + 'T00:00:00' : episode.airDate);
  return date.getTime() > Date.now()
    ? `Voraussichtlich am ${new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium' }).format(date)}`
    : null;
}

/** Person aus Seerr: alle Filme/Serien, direkt anfragbar. */
function seerrPersonScreen(stub) {
  const node = h('div', { class: 'screen' });
  const grid = h('div', { class: 'grid' }, h('div', { class: 'spinner' }));
  const head = h('div', { class: 'detail yt-head' },
    stub.poster ? h('div', { class: 'poster round', style: { backgroundImage: `url("${stub.poster}")` } }) : null,
    h('div', { class: 'info' }, h('h1', {}, stub.title), h('div', { class: 'meta' }, h('span', {}, 'Person'))));
  const tabs = h('div', { class: 'tabs' });
  node.append(h('div', { class: 'scroll' }, head, tabs, grid));
  let items = []; let filter = 'all';
  function draw() {
    grid.textContent = '';
    const list = items.filter((it) => filter === 'all' || (filter === 'missing' ? it.status !== 5 && it.status !== 4 : it.mediaType === filter));
    for (const it of list) grid.append(seerrCard(it));
    if (!list.length) grid.append(h('div', { class: 'empty' }, 'Keine Einträge.'));
  }
  return {
    node,
    async render() {
      let p;
      try { p = await cd.call('seerr:person', stub.id); } catch (e) { grid.textContent = ''; grid.append(h('div', { class: 'empty' }, e.message)); return; }
      items = p.items;
      const info = head.querySelector('.info');
      info.querySelector('.meta').textContent = '';
      append(info.querySelector('.meta'), h('span', {}, p.department === 'Acting' ? 'Schauspiel' : p.department === 'Directing' ? 'Regie' : (p.department || 'Person')), h('span', {}, `${items.length} Titel`));
      if (p.biography) info.append(h('p', {}, p.biography));
      [['all', 'Alle'], ['movie', 'Filme'], ['tv', 'Serien'], ['missing', 'Noch nicht vorhanden']].forEach(([k, label], i) =>
        tabs.append(h('button', { class: `tab focusable${i === 0 ? ' active' : ''}`, oncdselect: (e) => {
          for (const x of tabs.children) x.classList.remove('active');
          e.currentTarget.classList.add('active'); filter = k; draw();
        } }, label)));
      draw();
      if (grid.firstChild?.classList?.contains('card')) setFocus(grid.firstChild, { scroll: false }); else focusFirst(this);
    },
  };
}

function seerrDetailScreen(stub) {
  const node = h('div', { class: 'screen' });
  const scroll = h('div', { class: 'scroll' }, h('div', { class: 'spinner' }));
  node.append(scroll);
  const screen = { node, render: load, refresh: load };
  const chosen = new Set();
  let busy = false; // eine Anfrage nach der anderen
  let lastRequestId = null; // nach dem Anfragen: Fokus auf "Zurückziehen" statt auf den nächsten Anfrage-Knopf

  async function load() {
    let d;
    try { d = await cd.call('seerr:details', { mediaType: stub.mediaType, id: stub.id }); } catch (e) {
      scroll.textContent = ''; scroll.append(h('div', { class: 'empty' }, e.message)); return;
    }
    screen.backdrop = d.backdrop; setBackdrop(d.backdrop);
    scroll.textContent = '';
    const actions = h('div', { class: 'actions' });
    const requestable = (st) => st === 1 || st === 6;
    const openSeasons = (d.seasons || []).filter((x) => requestable(x.status));

    async function doSend(seasons) {
      if (busy) return;
      busy = true;
      lockSelect(1500); // ein zweites A darf nicht den nächsten Knopf auslösen
      try {
        const r = await cd.call('seerr:request', { mediaType: d.mediaType, mediaId: d.id, seasons });
        if (r.warning) toast(r.warning, 'error');
        else toast(r.status === 2 ? `„${d.title}“ angefragt und freigegeben` : `„${d.title}“ angefragt – wartet auf Freigabe`);
        chosen.clear();
        lastRequestId = r.id;
        await load();
        lockSelect(700);
      } catch (e) { toast('Anfrage fehlgeschlagen: ' + e.message, 'error'); } finally { busy = false; }
    }
    /** Ab 3 Staffeln erst nachfragen – Serien wie South Park haben fast 30 Staffeln. */
    function send(seasons) {
      if (busy) return;
      if (d.mediaType !== 'tv' || !seasons || seasons.length < 3) { doSend(seasons); return; }
      const nums = [...seasons].sort((a, b) => a - b);
      const eps = (d.seasons || []).filter((x) => nums.includes(x.number)).reduce((n, x) => n + (x.episodes || 0), 0);
      const range = nums.length > 6 ? `${nums[0]}–${nums[nums.length - 1]}` : nums.join(', ');
      confirmDialog(`${nums.length} Staffeln anfragen?`,
        `„${d.title}“: Staffel ${range}${eps ? ` – insgesamt ${eps} Folgen` : ''}. Sonarr beginnt danach sofort mit dem Herunterladen.`,
        `${nums.length} Staffeln anfragen`, () => doSend(nums));
    }

    if (d.jellyfinId && (d.status === 5 || d.status === 4)) {
      actions.append(h('button', { class: 'action primary focusable', 'data-autofocus': true,
        oncdselect: () => push(detailScreen({ Id: d.jellyfinId })) }, '▶ In der Bibliothek öffnen'));
    }
    if (d.managed && d.mediaType === 'movie') {
      const cap = await cd.call('seerr:film-limit');
      actions.append(h('button', { class: 'action focusable', oncdselect: () => editFilmLimit(cap, load) },
        cap ? `Filmstandard: höchstens ${cap} GiB` : 'Film-Größenstandard einstellen'));
    }
    if (d.mediaType === 'movie' && requestable(d.status)) {
      actions.append(h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => send() }, '+ Film anfragen'));
    }
    if (d.mediaType === 'tv' && openSeasons.length) {
      actions.append(h('button', { class: 'action primary focusable', 'data-autofocus': !d.jellyfinId || null,
        oncdselect: () => send(openSeasons.map((x) => x.number)) },
      openSeasons.length === d.seasons.length ? '+ Alle Staffeln anfragen' :
        openSeasons.length === 1 ? '+ Fehlende Staffel anfragen' : `+ Fehlende ${openSeasons.length} Staffeln anfragen`));
      actions.append(h('button', { class: 'action focusable', oncdselect: () => {
        if (!chosen.size) { toast('Erst unten Staffeln auswählen'); return; }
        send([...chosen]);
      } }, '+ Auswahl anfragen'));
    }
    const ownRequests = (d.requests || []).filter((x) => x.mine && x.canCancel);
    if (d.mediaType === 'tv' && ownRequests.length) {
      actions.append(h('button', { class: 'action danger focusable', 'data-series-cancel': true,
        oncdselect: () => {
          if (busy) return;
          chooseSeriesCancellations(ownRequests, async (selection) => {
            if (busy) return;
            busy = true;
            const outcomes = [];
            try {
              for (const { label, ...target } of selection) {
                try {
                  await cd.call(target.seasons ? 'seerr:cancel-season' : 'seerr:cancel-selected', target);
                  outcomes.push(`${label} · zurückgezogen`);
                } catch (error) { outcomes.push(`${label} · ${error.message}`); }
              }
              await load();
              if (S.stack.at(-1) === screen && !S.overlay)
                showOverlay(h('div', { class: 'dialog' }, h('h2', {}, 'Ergebnis'),
                  ...outcomes.map(line => h('p', {}, line)),
                  h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen')), { centered: true });
            } finally { busy = false; }
          });
        },
      }, '✕ Anfragen zurückziehen'));
    } else if (d.mediaType === 'movie') for (const rq of ownRequests) {
      actions.append(h('button', { class: 'action danger focusable', 'data-req': rq.id, oncdselect: () =>
        cancelSeerrRequest({ id: rq.id, title: d.title, requestStatus: rq.status }, load) }, '✕ Anfrage zurückziehen'));
    }
    const state = SEERR_STATUS[d.status];
    scroll.append(h('div', { class: 'detail' },
      h('div', { class: 'poster', style: d.poster ? { backgroundImage: `url("${d.poster}")` } : {} }),
      h('div', { class: 'info' },
        h('h1', {}, d.title),
        h('div', { class: 'meta' },
          h('span', {}, d.mediaType === 'tv' ? 'Serie' : 'Film'),
          d.mediaType === 'tv' && d.seasons?.length
            ? h('span', {}, d.seasons.length === 1 ? '1 Staffel insgesamt' : `${d.seasons.length} Staffeln insgesamt`) : null,
          d.year ? h('span', {}, d.year) : null,
          d.runtime ? h('span', {}, `${d.runtime} min`) : null,
          d.rating ? h('span', {}, `★ ${d.rating.toFixed(1)}`) : null,
          d.genres?.length ? h('span', {}, d.genres.slice(0, 3).join(', ')) : null,
          state ? h('span', { class: `req-state s${d.status}` }, state) : null),
        actions,
        d.overview ? h('p', {}, d.overview) : null)));

    if (d.mediaType === 'tv' && d.seasons?.length) {
      const list = h('div', { class: 'episodes' });
      for (const sn of d.seasons) {
        const can = requestable(sn.status);
        const row = h('button', { class: 'list-item focusable season-item',
          'aria-expanded': 'false', oncdselect: () => void toggleEpisodes() },
          h('span', { class: 'check', 'aria-hidden': 'true' }, '▸'),
          h('div', {}, h('h3', {}, sn.name || `Staffel ${sn.number}`),
            h('p', {}, [`${sn.episodes} Folgen`, SEERR_STATUS[sn.status]].filter(Boolean).join(' · '))));
        const approvedRequest = (d.requests || []).find((r) =>
          r.mine && r.status === 2 && r.seasons.includes(sn.number));
        const ownSeriesRequest = approvedRequest || (d.requests || []).find((r) =>
          r.mine && [2, 5].includes(r.status));
        const seasonContent = h('div', { class: 'seerr-season-content' });
        seasonContent.hidden = true;
        const episodeList = h('div', {});
        let loaded = false, loadingEpisodes = false, capGiB = 0;
        async function toggleEpisodes() {
          const show = seasonContent.hidden;
          seasonContent.hidden = !show;
          row.setAttribute('aria-expanded', String(show));
          row.firstElementChild.textContent = show ? '▾' : '▸';
          if (!show) { setFocus(row, { scroll: false }); return; }
          if (loaded || loadingEpisodes) return;
          loadingEpisodes = true;
            episodeList.textContent = 'Folgen werden geladen …';
            try {
              const episodes = await cd.call('seerr:season-episodes', {
                seriesId: d.id, season: sn.number, requestId: ownSeriesRequest?.id, episodeCount: sn.episodes,
              });
              episodeList.textContent = '';
              if (episodes.some((episode) => episode.canSearch)) {
                const limitButton = h('button', { class: 'action focusable', oncdselect: () =>
                  editSizeLimit(capGiB, 'Größenlimit für Folge oder Staffelpaket', (value) => {
                    capGiB = value;
                    limitButton.textContent = capGiB ? `Größenlimit: ${capGiB} GiB` : 'Größenlimit festlegen';
                  }),
                }, 'Größenlimit festlegen');
                episodeList.append(limitButton);
              }
              if (approvedRequest && episodes.some((episode) => episode.canSearchSeason && episode.canSearch)) episodeList.append(h('button', {
                class: 'action focusable',
                oncdselect: async () => {
                  if (busy) return;
                  busy = true;
                  try {
                    const result = await cd.call('seerr:season-search', { requestId: approvedRequest.id, season: sn.number, capGiB });
                    if (!result) throw new Error('StackPilot ist für dieses Konto nicht verbunden');
                    toast(result.grabbed ? 'Staffelpaket an qBittorrent übergeben' : result.alreadyRunning ? 'Suche läuft bereits' : `Suche für Staffel ${sn.number} gestartet`);
                  } catch (e) { toast(e.message, 'error'); } finally { busy = false; }
                },
              }, `Nur Staffel ${sn.number} suchen`));
              for (const episode of episodes) {
                const upcoming = upcomingEpisode(episode);
                const selection = { requestId: ownSeriesRequest?.id, season: sn.number, episodeId: episode.id };
                const info = h('div', {}, h('p', {},
                  `Folge ${episode.number}${episode.title ? ' · ' + episode.title : ''}`));
                if (upcoming) info.append(h('p', { class: 'muted' }, upcoming));
                if (episode.canSearch && !upcoming) info.append(h('button', { class: 'action focusable',
                  oncdselect: async () => {
                    if (busy) return;
                    busy = true;
                    try {
                      const result = await cd.call('seerr:episode-search', { ...selection, capGiB });
                      if (!result) throw new Error('StackPilot ist für dieses Konto nicht verbunden');
                      toast('Einzelfolge an den Downloadclient übergeben');
                    } catch (e) { toast(e.message, 'error'); } finally { busy = false; }
                  },
                }, `Folge ${episode.number} herunterladen`));
                if (!upcoming && !episode.canSearch && !episode.hasFile && episode.searchBlocker) info.append(h('p', {}, episode.searchBlocker));
                if (episode.removableFileId) info.append(h('button', { class: 'action danger focusable',
                  oncdselect: () => confirmDialog(`Datei von Folge ${episode.number} löschen?`,
                    'Die Datei wird aus der Mediathek entfernt. Sonarr kann eine überwachte Folge erneut laden.',
                    'Datei löschen', async () => {
                      if (busy) return;
                      busy = true;
                      try {
                        const result = await cd.call('seerr:episode-delete', { ...selection, fileId: episode.removableFileId });
                        if (!result) throw new Error('StackPilot ist für dieses Konto nicht verbunden');
                        toast('Folgendatei entfernt');
                        await load();
                      } catch (e) { toast(e.message, 'error'); } finally { busy = false; }
                    }),
                }, `Datei von Folge ${episode.number} löschen`));
                episodeList.append(info);
              }
              if (!episodes.length) episodeList.textContent = 'Keine Folgen gemeldet.';
              loaded = true;
            } catch (e) { episodeList.textContent = e.message; }
            finally { loadingEpisodes = false; }
        }
        list.append(row, seasonContent);
        if (can) {
          const selectSeason = h('button', { class: 'action focusable', oncdselect: () => {
            if (chosen.has(sn.number)) chosen.delete(sn.number); else chosen.add(sn.number);
            selectSeason.textContent = chosen.has(sn.number)
              ? `Staffel ${sn.number} aus Auswahl nehmen` : `Staffel ${sn.number} auswählen`;
          } }, chosen.has(sn.number) ? `Staffel ${sn.number} aus Auswahl nehmen` : `Staffel ${sn.number} auswählen`);
          seasonContent.append(selectSeason);
        }
        if (approvedRequest && d.managed) {
          const changePackage = async (remove) => {
            if (busy) return;
            try {
              const requestId = approvedRequest.id, season = sn.number;
              const transfer = await cd.call('seerr:season-transfer', { requestId, season, remove });
              if (!transfer) return;
              const verb = remove ? 'entfernen' : 'pausieren';
              const consequence = remove ? 'Sonarr kann das Paket erneut finden.' : '';
              confirmDialog(`Staffelpaket ${verb}?`,
                `„${transfer.name}“: Geladene Dateien bleiben erhalten. ${consequence}`.trim(),
                remove ? 'Entfernen' : 'Pausieren', async () => {
                  if (busy) return;
                  busy = true;
                  try {
                    await cd.call('seerr:season-change', { requestId, season, review: transfer.review, remove });
                    toast(remove ? 'Staffelpaket aus qBittorrent entfernt' : 'Staffelpaket pausiert');
                  } catch (e) { toast(e.message, 'error'); } finally { busy = false; }
                });
            } catch (e) { toast(e.message, 'error'); }
          };
          seasonContent.append(
            h('button', { class: 'action focusable', oncdselect: () => changePackage(false) }, 'Staffelpaket pausieren …'),
            h('button', { class: 'action focusable', oncdselect: () => changePackage(true) }, 'Pausiertes Staffelpaket entfernen …'),
          );
        }
        seasonContent.append(episodeList);
      }
      scroll.append(h('h2', { class: 'screen-title', style: { fontSize: '1.5rem', marginTop: '1.6rem' } }, 'Staffeln'), list);
    }
    // Nach einer Anfrage nicht auf "Alle/Fehlende Staffeln anfragen" landen (ein zweites A
    // fragte sonst sofort alle übrigen Staffeln an), sondern auf "Zurückziehen" der neuen Anfrage.
    const undo = lastRequestId != null && (scroll.querySelector(`[data-req="${lastRequestId}"]`) || scroll.querySelector('[data-series-cancel]'));
    lastRequestId = null;
    if (undo) setFocus(undo, { scroll: false }); else focusFirst(screen);
  }
  return screen;
}

function editFilmLimit(current, after) {
  editSizeLimit(current, 'Standard für neue Couchdeck-Filmanfragen', async (value) => {
    await cd.call('seerr:film-limit', value);
    await after();
  });
}

function editSizeLimit(current, title, save) {
  let value = current || 0;
  const label = h('p', {});
  const display = () => { label.textContent = value ? `Höchstens ${value} GiB` : 'Kein zusätzliches Limit'; };
  display();
  const adjust = (delta) => { value = Math.max(0, Math.min(200, value + delta)); display(); };
  showOverlay(h('div', { class: 'dialog' }, h('h2', {}, title), label,
    h('div', { class: 'actions' },
      ...[-5, -0.5, 0.5, 5].map((delta) => h('button', {
        class: 'action focusable', oncdselect: () => adjust(delta),
      }, `${delta > 0 ? '+' : ''}${delta} GiB`))),
    h('button', { class: 'action primary focusable', oncdselect: async () => {
      try { await save(value); closeOverlay(); }
      catch (e) { toast(e.message, 'error'); }
    } }, 'Speichern'),
    h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen')));
}

// ---------- Kurzinfo (X auf einer Kachel) ----------

function showInfo(card) {
  const it = card.item; const sr = card.seerrItem;
  let title; let sub; let meta; let overview; let extra = null;
  if (it) {
    title = it.Type === 'Episode' ? it.SeriesName : it.Name;
    sub = it.Type === 'Episode' ? `${epCode(it)} · ${it.Name}` : null;
    const ud = it.UserData || {};
    meta = [
      { Movie: 'Film', Series: 'Serie', Episode: 'Folge', BoxSet: 'Sammlung', MusicAlbum: 'Album', Season: 'Staffel' }[it.Type],
      it.ProductionYear,
      it.RunTimeTicks ? runtime(it.RunTimeTicks) : null,
      it.Type === 'Series' && it.ChildCount ? `${it.ChildCount} Staffel${it.ChildCount > 1 ? 'n' : ''}` : null,
      it.OfficialRating,
      it.CommunityRating ? `★ ${it.CommunityRating.toFixed(1)}` : null,
    ];
    overview = it.Overview;
    const genres = (it.Genres || []).slice(0, 3).join(', ');
    const state = ud.Played ? '✓ Gesehen'
      : ud.PlayedPercentage ? `${Math.round(ud.PlayedPercentage)} % gesehen`
        : ud.UnplayedItemCount ? `${ud.UnplayedItemCount} ungesehen` : null;
    extra = [genres, state].filter(Boolean).join(' · ');
  } else {
    title = sr.title;
    meta = [sr.mediaType === 'tv' ? 'Serie' : 'Film', sr.year, sr.rating ? `★ ${sr.rating.toFixed(1)}` : null];
    overview = sr.overview;
    extra = SEERR_STATUS[sr.status] || 'Noch nicht vorhanden';
  }
  const poster = it ? posterUrl(it, 360) : sr.poster;
  const open = () => { closeOverlay(); (card.infoCard || card).dispatchEvent(new CustomEvent('cdselect')); };
  const box = h('div', { class: 'infopop' },
    h('div', { class: 'ip-poster', style: poster ? { backgroundImage: `url("${poster}")` } : {} }),
    h('div', { class: 'ip-body' },
      h('h2', {}, title),
      sub ? h('div', { class: 'ip-sub' }, sub) : null,
      h('div', { class: 'meta' }, meta.filter(Boolean).map((m) => h('span', {}, m))),
      extra ? h('div', { class: 'ip-extra' }, extra) : null,
      h('p', {}, overview || 'Keine Beschreibung vorhanden.'),
      h('div', { class: 'actions' },
        h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: open }, 'Öffnen'),
        h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen'),
        it?.CanDelete ? h('button', { class: 'action danger focusable', oncdselect: () => confirmDelete(it) }, '🗑 Löschen') : null)));
  showOverlay(box, {
    centered: true,
    onAction: (a) => {
      if (a === 'west' || a === 'back' || a === 'menu' || a === 'home') { closeOverlay(); return true; }
      if (a === 'info') { if (it) { closeOverlay(); openItem(it); } else open(); return true; } // Daumentaste nochmal: Detailseite
      return false;
    },
    hints: () => [['A', 'a', 'Öffnen'], ['X', 'x', 'Schließen'], ['B', 'b', 'Schließen']],
  });
}

function confirmDelete(it) {
  const what = it.Type === 'Series' ? `die Serie „${it.Name}“ mit allen Staffeln und Folgen`
    : it.Type === 'Season' ? `„${it.SeriesName} – ${it.Name}“ mit allen Folgen`
      : it.Type === 'Episode' ? `die Folge „${it.SeriesName} ${epCode(it)} – ${it.Name}“` : `„${it.Name}“`;
  confirmDialog('Wirklich löschen?',
    `Damit wird ${what} vom Server gelöscht – die Dateien sind danach endgültig weg. ` +
    'Hinweis: Wird der Titel in Sonarr/Radarr noch überwacht, kann er erneut heruntergeladen werden.',
    'Endgültig löschen', async () => {
      try {
        await cd.call('jf:delete', it.Id);
        toast(`Gelöscht: ${it.Type === 'Episode' ? it.SeriesName + ' ' + epCode(it) : it.Name}`);
        S.stack.at(-1)?.refresh?.();
      } catch (e) { toast('Löschen fehlgeschlagen: ' + e.message, 'error'); }
    });
}
