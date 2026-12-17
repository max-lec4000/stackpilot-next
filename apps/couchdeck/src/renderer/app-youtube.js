'use strict';
/* Couchdeck – Oberfläche: YouTube, YouTube-Anmeldung, Entdecken.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- YouTube ----------

function fmtDur(sec) {
  if (!sec) return '';
  sec = Math.round(sec);
  const h2 = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s2 = sec % 60;
  return h2 ? `${h2}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}` : `${m}:${String(s2).padStart(2, '0')}`;
}

function fmtViews(n) {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',')} Mio. Aufrufe`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} Tsd. Aufrufe`;
  return `${n} Aufrufe`;
}

function fmtAgo(ts) {
  if (!ts) return '';
  const d = (Date.now() / 1000 - ts) / 86400;
  if (d < 1) return 'heute';
  if (d < 2) return 'gestern';
  const n = (v, one, many) => `vor ${v} ${v === 1 ? one : many}`;
  if (d < 30) return n(Math.floor(d), 'Tag', 'Tagen');
  if (d < 365) return n(Math.floor(d / 30), 'Monat', 'Monaten');
  return n(Math.floor(d / 365), 'Jahr', 'Jahren');
}

/** Karte für ein YouTube-Video, einen Kanal oder eine Playlist. list = Kontext für Autoplay. */
function ytCard(e, list = null) {
  const isVid = e.kind === 'video';
  const node = h('button', { class: `card ${isVid || e.kind === 'playlist' ? 'wide' : 'channel'} yt focusable`, tabindex: -1 },
    h('div', { class: 'img', style: e.thumb ? { backgroundImage: `url("${e.thumb}")` } : {} },
      e.thumb ? null : h('div', { class: 'fallback' }, e.title),
      isVid && e.duration ? h('div', { class: 'dur' }, fmtDur(e.duration)) : null,
      e.live ? h('div', { class: 'dur live' }, 'LIVE') : null,
      e.kind === 'playlist' ? h('div', { class: 'dur' }, `☰ ${e.count || ''} Playlist`) : null,
      isVid && e.watched && !e.progress ? h('div', { class: 'badge done' }, '✓') : null,
      isVid && e.progress ? h('div', { class: 'progress' }, h('i', { style: { width: `${Math.round(e.progress * 100)}%` } })) : null),
    h('div', { class: 'title' }, e.title),
    h('div', { class: 'sub' }, isVid ? [e.channel, fmtViews(e.views), fmtAgo(e.timestamp)].filter(Boolean).join(' · ')
      : e.kind === 'channel' ? 'Kanal' : e.channel || ''),
    e.discovery?.why ? h('div', { class: 'why' }, e.discovery.why) : null);
  node.ytItem = e;
  // Schneller Start: nach kurzem Verweilen die Stream-Adressen im Hintergrund vorbereiten
  if (isVid) {
    node.addEventListener('cdfocus', () => ytPrefetchSoon(e, node));
  }
  node.addEventListener('cdselect', () => {
    if (e.kind === 'channel') push(ytChannelScreen(e));
    else if (e.kind === 'playlist') push(ytPlaylistScreen(e));
    else ytPlay(list || [e], list ? list.indexOf(e) : 0);
  });
  return node;
}

// Stream-Adressen vorbereiten, aber erst wenn die Kachel 1,5 s markiert bleibt: jeder Abruf zählt
// bei YouTubes Bot-Prüfung, schnelles Durchblättern soll keine Abrufe auslösen.
let ytPrefetchTimer = null;
function ytPrefetchSoon(entry, node) {
  clearTimeout(ytPrefetchTimer);
  ytPrefetchTimer = setTimeout(() => { if (focused === node && node.ytItem?.id === entry.id) cd.call('yt:prefetch', entry).catch(() => {}); }, 1500);
}

async function ytPlay(entries, startIndex = 0) {
  toast('YouTube wird geladen …');
  try { await cd.call('yt:play', { entries: entries.filter((x) => x.kind === 'video'), startIndex: Math.max(0, startIndex) }); } catch (e) { toast('YouTube: ' + e.message, 'error'); }
}

function showYouTubeLink(id, blocked = false, signedIn = false, vpn = null) {
  const result = h('div', { class: 'yt-share-result' }, 'Link wird vorbereitet …');
  // Auswege in dieser Reihenfolge: VPN-Tunnel (falls eingerichtet), QR-Code, zuletzt Anmeldung
  const vpnOffer = blocked && vpn?.available && !vpn.active;
  const useVpn = vpnOffer ? h('button', { class: 'action primary focusable', 'data-autofocus': true,
    oncdselect: async () => {
      closeOverlay();
      try { await cd.call('yt:use-vpn'); toast('YouTube läuft jetzt einige Stunden über den VPN-Tunnel.'); }
      catch (e) { toast('VPN: ' + e.message, 'error'); }
    } }, 'Über VPN versuchen') : null;
  const login = blocked ? h('button', { class: 'action focusable', 'data-autofocus': !vpnOffer || undefined,
    oncdselect: () => { closeOverlay(); openYouTubeLogin({ autoFinish: true }); } },
  signedIn ? 'Anmeldung erneuern' : 'Bei YouTube anmelden') : null;
  const why = !blocked ? null
    : signedIn ? 'YouTube verlangt trotz Anmeldung eine neue Bestätigung.'
    : vpn?.active ? 'YouTube sperrt gerade auch den VPN-Tunnel.'
    : 'YouTube sperrt gerade die Internetadressen dieses Servers (IPv4 und IPv6).';
  const options = !blocked ? null
    : vpnOffer ? 'Du kannst es über den VPN-Tunnel versuchen, das Video auf einem Mobilgerät ansehen oder dich als letzte Möglichkeit bei YouTube anmelden.'
    : 'Sieh das Video auf einem Mobilgerät an oder melde dich als letzte Möglichkeit bei YouTube an. Couchdeck versucht es später von selbst wieder.';
  const panel = h('div', { class: 'dialog yt-share' + (blocked ? ' blocked' : '') },
    h('h2', {}, blocked ? 'YouTube möchte eine Bestätigung' : 'Auf YouTube ansehen'),
    h('div', { class: 'yt-share-body' },
      result,
      h('div', { class: 'yt-share-side' },
        why ? h('p', {}, why) : null,
        options ? h('p', { class: 'muted' }, options) : null,
        h('div', { class: 'actions' }, useVpn, login,
          h('button', { class: blocked ? 'action focusable' : 'action primary focusable', 'data-autofocus': !blocked || undefined, oncdselect: closeOverlay }, 'Schließen')))));
  showOverlay(panel, { centered: true, onAction: (a) => a === 'back' ? (closeOverlay(), true) : false,
    hints: () => [['A', 'a', blocked ? 'Auswählen' : 'Schließen'], ['B', 'b', 'Zurück']] });
  cd.call('yt:share', id).then(({ url, image }) => {
    if (!result.isConnected) return;
    result.textContent = '';
    if (image) result.append(h('img', { class: 'yt-share-code', src: image, alt: 'QR-Code zum YouTube-Video' }),
      h('p', {}, 'Mit der Kamera eines Mobilgeräts scannen'));
    result.append(h('p', {}, h('code', {}, url)));
  }).catch(() => { result.textContent = 'Der YouTube-Link konnte nicht erstellt werden.'; });
}

// ---------- YouTube-Anmeldung ----------
// Die echte Google/YouTube-Seite liegt oben über der Oberfläche (eigene Sitzung, im
// Hauptprozess). Hier unten: Bedienhinweise und auf Wunsch die Bildschirmtastatur.
let ytLoginState = null;
async function openYouTubeLogin({ autoFinish = false } = {}) {
  if (ytLoginState) return;
  let typed = '';
  const kb = keyboard((v) => {
    // Nur die Änderung an die Seite schicken: neue Zeichen tippen, gelöschte zurücknehmen
    if (v.startsWith(typed)) { const add = v.slice(typed.length); if (add) cd.call('yt:login-text', add).catch(() => {}); }
    else if (typed.startsWith(v)) cd.call('yt:login-backspace', typed.length - v.length).catch(() => {});
    else cd.call('yt:login-backspace', typed.length).then(() => v && cd.call('yt:login-text', v)).catch(() => {});
    typed = v;
  }, null, { secretField: true, extraKeys: ['@', '.', '_', '+', '!', '?', '#', '$', '%', '&', '*'] });
  const status = h('p', { class: 'yt-login-status' }, 'Google-Anmeldung wird geladen …');
  const kbWrap = h('div', { class: 'yt-login-kb', hidden: true }, kb.node);
  const bar = h('div', { class: 'yt-login-bar' }, status, kbWrap);
  const state = { keyboard: false, autoFinish };
  ytLoginState = state;
  const setKeyboard = (open) => {
    state.keyboard = open;
    kbWrap.hidden = !open;
    bar.classList.toggle('with-kb', open);
    if (open) {
      typed = ''; kb.set(''); typed = '';
      const first = focusables(kbWrap)[0];
      if (first) setFocus(first, { scroll: false });
    }
    cd.call('yt:login-keyboard', open).catch(() => {});
    updateHints();
  };
  const finish = async () => {
    status.textContent = 'Anmeldung wird übernommen …';
    try { await cd.call('yt:login-finish'); } catch (e) { toast('YouTube-Anmeldung: ' + e.message, 'error'); }
  };
  showOverlay(bar, {
    destroy() { ytLoginState = null; },
    onAction(a) {
      if (a === 'menu') { finish(); return true; }
      if (a === 'north') { setKeyboard(!state.keyboard); return true; }
      if (state.keyboard) {
        if (a === 'back') { setKeyboard(false); return true; }
        if (a === 'west') { kb.backspace(); return true; }
        return false; // Kreuz/A bedienen die Bildschirmtastatur
      }
      if (a === 'back') { cd.call('yt:login-cancel').catch(() => {}); return true; }
      cd.call('yt:login-key', a).catch(() => {}); // Kreuz: nächstes/voriges Feld, A: bestätigen
      return true;
    },
    hints: () => state.keyboard
      ? [['A', 'a', 'Taste'], ['X', 'x', 'Löschen'], ['Y', 'y', 'Tastatur zu'], ['☰', 'menu', 'Fertig'], ['B', 'b', 'Tastatur zu']]
      : [['✚', 'dir', 'Nächstes Feld'], ['A', 'a', 'Bestätigen'], ['Y', 'y', 'Tastatur'], ['☰', 'menu', 'Fertig'], ['B', 'b', 'Abbrechen']],
  });
  bar.classList.add('yt-login-open');
  $('#overlay').classList.add('yt-login');
  try {
    const r = await cd.call('yt:login-open', { autoFinish });
    status.textContent = r.loggedIn
      ? 'Du bist bei YouTube angemeldet. Zeigt die Seite eine Bestätigung, folge ihr. ☰ übernimmt die Anmeldung.'
      : 'Mit einem Google-Konto anmelden (am besten ein eigenes nur für Couchdeck). Y öffnet die Tastatur, ✚ springt zum nächsten Feld.';
  } catch (e) {
    toast('YouTube-Anmeldung: ' + e.message, 'error');
    closeOverlay();
  }
}

function ytLoginEvent(p) {
  if (!p) return;
  if (p.state === 'ready' && ytLoginState) {
    const s = document.querySelector('.yt-login-status');
    if (s) s.textContent = ytLoginState.autoFinish ? 'Angemeldet – das Video wird gleich fortgesetzt …' : 'Angemeldet. ☰ drücken, um zu übernehmen.';
  }
  if (p.state === 'done') toast(p.loggedIn ? 'YouTube-Anmeldung übernommen.' : 'Keine YouTube-Anmeldung erkannt.', p.loggedIn ? 'info' : 'error');
  if ((p.state === 'closed' || p.state === 'done') && ytLoginState) { $('#overlay').classList.remove('yt-login'); closeOverlay(); }
}

function ytLoginRow() {
  const val = h('span', { class: 'val' }, '…');
  const b = h('button', { class: 'setting focusable', oncdselect: async () => {
    const st = await cd.call('yt:login-status').catch(() => null);
    if (st?.signedIn) confirmDialog('YouTube abmelden?', 'Couchdeck vergisst die Google-Anmeldung. Danach kann YouTube wieder eine Bestätigung verlangen.', 'Abmelden',
      async () => { await cd.call('yt:login-logout').catch(() => {}); refresh(); });
    else openYouTubeLogin();
  } }, h('span', {}, 'Google-Anmeldung für YouTube'), val);
  const refresh = () => cd.call('yt:login-status').then((st) => { val.textContent = st.signedIn ? 'angemeldet · abmelden' : 'nicht angemeldet · anmelden'; }).catch(() => { val.textContent = '–'; });
  refresh();
  return b;
}

function ytRow(title, entries, { list } = {}) {
  if (!entries?.length) return null;
  return h('section', { class: 'row' }, h('h2', {}, title),
    h('div', { class: 'row-items' }, entries.map((e) => ytCard(e, list || entries))));
}

function ytMissing() {
  return h('div', { class: 'empty yt-missing' },
    h('h2', {}, 'YouTube ist noch nicht eingerichtet'),
    h('p', {}, 'Dafür wird das Programm yt-dlp gebraucht. Das Installationsskript fragt beim nächsten Durchlauf, ob es installiert werden soll:'),
    h('code', { class: 'cmd' }, "ssh -t medienserver 'sudo bash ~/couchdeck-staging/deploy/install.sh'"));
}

/** Kompakter Bereichskopf: Symbol-Plakette, Titel und Untertitel in einer Zeile. */
function sectionHead(icon, title, sub) {
  return h('div', { class: 'section-head' }, h('span', { class: 'sh-badge' }, icon),
    h('div', {}, h('div', { class: 'sh-title' }, title), h('div', { class: 'sh-sub' }, sub)));
}

/**
 * YouTube-Startseite – geordnet nach Nutzen:
 * Weiterschauen → Später ansehen → Neu von deinen Kanälen → je Lieblingskanal eine Reihe
 * → Deine Kanäle / Playlists → Zuletzt angesehen. Kein Banner (wiederholte nur den Feed).
 */
function ytHomeScreen() {
  const node = h('div', { class: 'screen' });
  const content = h('div', {}, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('▶', 'YouTube', 'Ohne Werbung · Sponsor-Abschnitte überspringbar'), content));
  // Bei Rückkehr (z. B. nach ★ Merken) neu laden, damit Änderungen sofort erscheinen
  const screen = { node, render: load, refresh: load, onShow: () => load({ keepFocus: true }), onAction: () => false };

  /** Feed aufbereiten: Shorts raus, ungesehene zuerst (sonst nach Datum). */
  function cleanFeed(feed) {
    return feed.filter((e) => !(e.duration && e.duration < 70) && !e.live)
      .sort((a, b) => (Number(!!a.watched) - Number(!!b.watched)) || ((b.timestamp || 0) - (a.timestamp || 0)));
  }

  /** Eine Reihe je Kanal (aus den bereits geladenen Feed-Daten, keine Zusatzabfragen). */
  function channelRows(feed, chans) {
    return chans.map((c) => {
      const vids = feed.filter((e) => (c.id && e.channelId === c.id) || (e.channel && e.channel === c.title)).slice(0, 10);
      if (!vids.length) return null;
      const r = ytRow(c.title, vids);
      const more = h('button', { class: 'card wide more-card focusable', tabindex: -1, oncdselect: () => push(ytChannelScreen(c)) },
        h('div', { class: 'img' }, h('div', { class: 'fallback' }, 'Alle Videos ›')), h('div', { class: 'title' }, c.title), h('div', { class: 'sub' }, 'Kanal öffnen'));
      r.querySelector('.row-items').append(more);
      return r;
    });
  }

  async function load({ keepFocus = false } = {}) {
    const st = await call('yt:status');
    const keepId = keepFocus && focused && node.contains(focused) ? focused.ytItem?.id || focused.textContent : null;
    const nav = h('div', { class: 'navrow' },
      h('button', { class: 'chip focusable', oncdselect: () => push(ytSearchScreen()) }, h('span', { class: 'ci' }, '🔍'), 'Suchen'),
      h('button', { class: 'chip focusable', oncdselect: () => push(ytDiscoverScreen()) }, h('span', { class: 'ci' }, '🧭'), 'Entdecken'),
      st.available ? h('button', { class: 'chip focusable', oncdselect: () => loadDiscover(true) }, h('span', { class: 'ci' }, '↻'), 'Neue Vorschläge') : null,
      h('button', { class: 'chip focusable', oncdselect: () => push(ytWatchLaterScreen()) }, h('span', { class: 'ci' }, '🕒'), 'Später ansehen'),
      h('button', { class: 'chip focusable', oncdselect: openMenu }, h('span', { class: 'ci' }, '☰'), 'Menü'));
    if (!st.available) { content.textContent = ''; content.append(nav, ytMissing()); focusFirst(screen); return; }
    const favs = st.favorites || [];
    const chans = favs.filter((f) => f.kind === 'channel');
    const lists = favs.filter((f) => f.kind === 'playlist');
    const [history, cont, later] = await Promise.all([
      call('yt:history').catch(() => []), call('yt:continue').catch(() => []), call('yt:watchLater').catch(() => [])]);
    const feedHost = h('div', {});
    const discoverHost = h('div', {});
    content.textContent = '';
    append(content, nav,
      ytRow('▶ Weiterschauen', cont),
      ytRow('🕒 Später ansehen', later.slice(0, 20)),
      discoverHost,
      chans.length ? feedHost : null,
      ytRow('Deine Kanäle', chans),
      ytRow('Deine Playlists', lists),
      ytRow('Zuletzt angesehen', history.slice(0, 20)),
      !favs.length ? h('div', { class: 'empty' }, 'Tipp: Suche einen Kanal oder eine Playlist und merke sie dir mit ★ – dann erscheinen hier ihre neuesten Videos, ganz ohne Tippen.') : null);
    if (chans.length) feedHost.append(h('section', { class: 'row' }, h('h2', {}, 'Neu von deinen Kanälen'), h('div', { class: 'spinner small' })));
    const refocus = () => {
      const again = keepId && [...node.querySelectorAll('.focusable')].find((n) => (n.ytItem?.id || n.textContent) === keepId);
      if (again) setFocus(again, { scroll: false }); else if (!node.contains(focused)) focusFirst(screen);
    };
    refocus();
    // Entdecken-Vorschau nur aus dem Zwischenspeicher (füllt sich beim ersten Öffnen von „Entdecken“)
    // „Neue Vorschläge“ (newMix) mischt sie neu und stellt die eben gezeigten zurück
    const loadDiscover = (newMix = false) => cd.call('yt:discover', { peek: true, newMix }).then((d) => {
      const items = (d.items || []).slice(0, 14);
      if (!items.length) { if (newMix) toast('Vorschläge werden gesucht – gleich nochmal versuchen'); return; }
      const r = ytRow('🧭 Entdecken', items);
      r.querySelector('.row-items').append(h('button', { class: 'card wide more-card focusable', tabindex: -1, oncdselect: () => push(ytDiscoverScreen()) },
        h('div', { class: 'img' }, h('div', { class: 'fallback' }, 'Mehr entdecken ›')), h('div', { class: 'title' }, 'Entdecken'), h('div', { class: 'sub' }, 'Filter, neue Mischung')));
      discoverHost.textContent = ''; discoverHost.append(r); refocus();
      if (newMix) { const first = r.querySelector('.focusable'); if (first) setFocus(first); toast('Neue Vorschläge geladen'); }
    }).catch((e) => { if (newMix) toast(e.message, 'error'); });
    loadDiscover();
    if (chans.length) {
      try {
        const feed = cleanFeed(await cd.call('yt:feed'));
        feedHost.textContent = '';
        append(feedHost, ytRow('Neu von deinen Kanälen', feed.slice(0, 24)), ...channelRows(feed, chans));
        refocus();
      } catch { feedHost.textContent = ''; }
    }
  }
  return screen;
}

/** Eigene Seite "Später ansehen" (Raster, alle Einträge). */
function ytWatchLaterScreen() {
  const node = h('div', { class: 'screen' });
  const grid = h('div', { class: 'grid wide-grid' }, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, '🕒 Später ansehen'), grid));
  async function load() {
    const list = await call('yt:watchLater').catch(() => []);
    grid.textContent = '';
    for (const e of list) grid.append(ytCard(e, list));
    if (!list.length) grid.append(h('div', { class: 'empty' }, 'Noch nichts vorgemerkt. Im Info-Fenster eines Videos (X) gibt es „🕒 Später ansehen“.'));
    focusFirst(screen);
  }
  const screen = { node, render: load, onShow: load };
  return screen;
}

function ytSearchScreen() {
  const node = h('div', { class: 'screen' });
  const results = h('div', { class: 'grid wide-grid' });
  let kind = 'video'; let t = null; let seq = 0; let lastQuery = '';
  const KINDS = [['video', 'Videos'], ['channel', 'Kanäle'], ['playlist', 'Playlists']];
  const kinds = h('div', { class: 'tabs', style: { padding: '0 0 0.8rem' } }, KINDS.map(([k, label], i) =>
    h('button', { class: `tab focusable${i === 0 ? ' active' : ''}`, oncdselect: (e) => {
      for (const x of kinds.children) x.classList.remove('active');
      e.currentTarget.classList.add('active'); kind = k; run(lastQuery, true);
    } }, label)));
  async function run(v, now) {
    clearTimeout(t);
    lastQuery = v;
    t = setTimeout(async () => {
      const my = ++seq;
      if (v.trim().length < 2) { results.textContent = ''; return; }
      results.textContent = ''; results.append(h('div', { class: 'spinner' }));
      try {
        const res = await cd.call('yt:search', { query: v.trim(), kind });
        if (my !== seq) return;
        results.textContent = '';
        for (const e of res.entries) results.append(ytCard(e, res.entries));
        if (!res.entries.length) results.append(h('div', { class: 'empty' }, 'Nichts gefunden.'));
      } catch (e) { if (my === seq) { results.textContent = ''; results.append(h('div', { class: 'empty' }, e.message)); } }
    }, now ? 0 : 900); // yt-dlp ist langsamer: erst nach kurzer Tipp-Pause suchen
  }
  const kb = keyboard((v) => run(v));
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'YouTube durchsuchen'),
    h('div', { class: 'search-layout' }, kb.node, h('div', { class: 'search-results' }, kinds, results))));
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

function ytCollectionScreen(entry, loader, { playlist = false } = {}) {
  const node = h('div', { class: 'screen' });
  const grid = h('div', { class: 'grid wide-grid' }, h('div', { class: 'spinner' }));
  const favBtn = h('button', { class: 'action focusable', oncdselect: toggleFav });
  const actions = h('div', { class: 'actions' });
  let entries = [];
  // Kanal: Reiter Videos | Playlists
  const tabs = playlist ? null : h('div', { class: 'tabs' });
  function drawFav(on) { favBtn.textContent = on ? '★ Gemerkt' : '☆ Merken'; favBtn.classList.toggle('primary', !on); }
  async function toggleFav() {
    const r = await call('yt:toggleFavorite', entry);
    drawFav(r.favorite);
    toast(r.favorite ? `„${entry.title}“ gemerkt – erscheint jetzt auf der YouTube-Startseite` : 'Aus den Favoriten entfernt');
  }
  node.append(h('div', { class: 'scroll' },
    h('div', { class: 'detail yt-head' },
      entry.thumb ? h('div', { class: `poster ${playlist ? 'wide' : 'round'}`, style: { backgroundImage: `url("${entry.thumb}")` } }) : null,
      h('div', { class: 'info' }, h('h1', {}, entry.title || entry.channel), h('div', { class: 'meta' }, h('span', {}, playlist ? 'Playlist' : 'Kanal')), actions)),
    tabs, grid));

  async function showList(load, { videos = true } = {}) {
    grid.textContent = ''; grid.append(h('div', { class: 'spinner' }));
    try {
      const res = await load(entry);
      const list = res.entries.filter((e) => (videos ? e.kind === 'video' : e.kind === 'playlist'));
      if (videos) entries = list;
      grid.textContent = '';
      for (const e of list) grid.append(ytCard(e, videos ? list : null));
      if (!list.length) grid.append(h('div', { class: 'empty' }, videos ? 'Keine Videos gefunden.' : 'Dieser Kanal hat keine öffentlichen Playlists.'));
    } catch (e) { grid.textContent = ''; grid.append(h('div', { class: 'empty' }, e.message)); }
  }

  const screen = {
    node,
    channelId: playlist ? null : entry.id,
    async render() {
      const st = await call('yt:status');
      drawFav((st.favorites || []).some((f) => f.id === entry.id));
      append(actions,
        h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => ytPlay(entries, 0) }, playlist ? '▶ Alle abspielen' : '▶ Neueste abspielen'),
        playlist ? h('button', { class: 'action focusable', oncdselect: () => ytPlay([...entries].sort(() => Math.random() - 0.5), 0) }, '⤮ Zufällig') : null,
        favBtn);
      if (tabs) {
        const TABS = [['Videos', () => showList(loader)], ['Playlists', () => showList((x) => cd.call('yt:channelPlaylists', x), { videos: false })]];
        TABS.forEach(([label, fn], i) => tabs.append(h('button', { class: `tab focusable${i === 0 ? ' active' : ''}`, oncdselect: (e) => {
          for (const t of tabs.children) t.classList.remove('active');
          e.currentTarget.classList.add('active'); fn();
        } }, label)));
      }
      focusFirst(screen);
      await showList(loader);
    },
  };
  return screen;
}

const ytChannelScreen = (e) => ytCollectionScreen({ ...e, kind: 'channel' }, (x) => cd.call('yt:channel', x));
const ytPlaylistScreen = (e) => ytCollectionScreen({ ...e, kind: 'playlist' }, (x) => cd.call('yt:playlist', x), { playlist: true });

/** Kanal eines Videos zum Öffnen oder Merken (null, wenn er unbekannt ist). */
const ytChannelOf = (e) => (e.channelId || e.channelUrl ? { kind: 'channel', id: e.channelId, url: e.channelUrl, title: e.channel, thumb: null } : null);

/** Kanalseite im Bereich YouTube öffnen – nicht doppelt, wenn sie schon offen ist. */
function openChannel(chan) {
  switchSection('yt');
  if (!S.stack.at(-1)?.channelId || S.stack.at(-1).channelId !== chan.id) push(ytChannelScreen(chan));
}

async function ytToggleLater(e) {
  const r = await call('yt:toggleWatchLater', e);
  toast(r.watchLater ? `„${e.title}“ auf „Später ansehen“` : 'Von „Später ansehen“ entfernt');
  S.stack.at(-1)?.onShow?.();
}

async function ytToggleFavorite(e) {
  const r = await call('yt:toggleFavorite', e);
  const what = e.kind === 'channel' ? `Kanal „${e.title}“` : `„${e.title}“`;
  toast(r.favorite ? `${what} gemerkt` : `${what} entfernt`);
}

function showYtInfo(card) {
  const e = card.ytItem;
  const video = e.kind === 'video';
  let chan = ytChannelOf(e);
  const visit = () => { if (chan) { closeOverlay(); openChannel(chan); } };
  const meta = h('div', { class: 'meta' }, [e.channel, fmtDur(e.duration), fmtViews(e.views), fmtAgo(e.timestamp)].filter(Boolean).map((m) => h('span', {}, m)));
  const more = h('div', { class: 'ip-more' });
  const text = h('p', { class: 'long' });
  text.hidden = true;
  const chanBtns = video ? [
    h('button', { class: 'action focusable', oncdselect: visit }, 'Kanal besuchen'),
    h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); ytToggleFavorite(chan); } }, '★ Kanal merken'),
  ] : [];
  for (const b of chanBtns) b.hidden = !chan;
  const box = h('div', { class: 'infopop yt' },
    h('div', { class: 'ip-poster yt', style: e.thumb ? { backgroundImage: `url("${e.thumb}")` } : {} }),
    h('div', { class: 'ip-body' },
      h('h2', {}, e.title), meta, more, text,
      h('div', { class: 'actions' },
        h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => { closeOverlay(); (card.infoCard || card).dispatchEvent(new CustomEvent('cdselect')); } },
          video ? '▶ Abspielen' : 'Öffnen'),
        ...chanBtns,
        video ? h('button', { class: 'action focusable wl-btn', oncdselect: () => { closeOverlay(); ytToggleLater(e); } }, '🕒 Später ansehen') : null,
        video ? h('button', { class: 'action focusable', oncdselect: () => showYouTubeLink(e.id) }, 'Auf Mobilgerät ansehen') : null,
        video ? null : h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); ytToggleFavorite(e); } }, '★ Merken / entfernen'),
        ...(e.discovery ? discoveryButtons(e) : []),
        h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen'))));
  showOverlay(box, {
    centered: true,
    onAction: (a) => {
      if (a === 'west' || a === 'back') { closeOverlay(); return true; }
      if (a === 'info') { if (video) visit(); else { closeOverlay(); card.dispatchEvent(new CustomEvent('cdselect')); } return true; } // Daumentaste nochmal: Kanal
      if (a === 'lt' || a === 'rt') { text.scrollBy({ top: a === 'rt' ? 160 : -160, behavior: 'smooth' }); return true; }
      return false;
    },
    hints: () => [['A', 'a', 'Auswählen'], ['X', 'x', 'Schließen']],
  });
  if (!video) return;
  // Beschriftung passend zum Listenstatus
  cd.call('yt:isWatchLater', e.id).then((on) => { const b = box.querySelector('.wl-btn'); if (b && on) b.textContent = '🕒 Von „Später ansehen“ entfernen'; }).catch(() => {});
  // Genaues Datum, Abonnenten, Likes, Beschreibung: aus dem Vorbereiten des Videos (mit dessen Sparregeln) –
  // gibt es gerade nichts, bleibt es bei den bekannten Angaben
  cd.call('yt:details', e).then((d) => {
    if (!d || !box.isConnected) return;
    if (d.channel) { chan = d.channel; for (const b of chanBtns) b.hidden = false; }
    meta.textContent = '';
    for (const m of [d.channel?.title || e.channel, d.subscribers]) if (m) meta.append(h('span', {}, m));
    for (const [k, v] of d.facts) more.append(h('span', {}, k), h('b', {}, v));
    if (d.description) { text.textContent = d.description; text.hidden = false; }
  }).catch(() => {});
}

// ---------- Entdecken (YouTube) ----------
// Funde aus menschlichen Quellen und Themensuchen – nie YouTubes eigene Empfehlungen (docs/entdecken.md).

const discoveryWatchers = new Set();
cd.on('discovery', (msg) => { for (const fn of discoveryWatchers) fn(msg); });

const DISCOVERY_FEEDBACK = [
  ['more', '👍 Mehr davon', 'Mehr in dieser Richtung'],
  ['less', '👎 Weniger davon', 'Weniger in dieser Richtung'],
  ['hide', '✕ Nicht interessiert', 'Video ausgeblendet'],
  ['hideChannel', '⊘ Kanal ausblenden', 'Kanal ausgeblendet'],
];

async function discoveryFeedback(e, kind) {
  try {
    await cd.call('yt:discover-feedback', { entry: e, kind });
    toast(DISCOVERY_FEEDBACK.find(([k]) => k === kind)?.[2] || 'Gemerkt');
    S.stack.at(-1)?.onFeedback?.(e, kind);
  } catch (err) { toast(err.message, 'error'); }
}

function discoveryButtons(e) {
  return DISCOVERY_FEEDBACK.filter(([k]) => k !== 'hideChannel' || e.channelId || e.channel).map(([kind, label]) =>
    h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); discoveryFeedback(e, kind); } }, label));
}

function discoveryFeedbackDialog(e) {
  showOverlay(h('div', { class: 'dialog' }, h('h2', {}, e.title),
    e.discovery?.why ? h('p', { class: 'muted' }, e.discovery.why) : null,
    h('div', { class: 'actions' }, ...discoveryButtons(e),
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
}

function ytDiscoverScreen() {
  const node = h('div', { class: 'screen' });
  const tabs = h('div', { class: 'tabs discover-tabs' });
  const grid = h('div', { class: 'grid wide-grid' }, h('div', { class: 'spinner' }));
  const info = h('p', { class: 'discover-info' });
  let filter = 'all'; let seq = 0;
  const actions = h('div', { class: 'navrow' },
    h('button', { class: 'chip focusable', oncdselect: () => load({ newMix: true }) }, h('span', { class: 'ci' }, '↻'), 'Neue Vorschläge'),
    h('button', { class: 'chip focusable', oncdselect: openHiddenChannels }, h('span', { class: 'ci' }, '⊘'), 'Ausgeblendete Kanäle'),
    h('button', { class: 'chip focusable', oncdselect: () => confirmDialog('Rückmeldungen zurücksetzen?',
      'Alle „Mehr/Weniger davon“, ausgeblendeten Videos und Kanäle werden vergessen. Der Feed startet wieder neutral.', 'Zurücksetzen', async () => {
        await cd.call('yt:discover-reset'); toast('Rückmeldungen zurückgesetzt'); load({ newMix: true });
      }) }, h('span', { class: 'ci' }, '↺'), 'Zurücksetzen'));
  node.append(h('div', { class: 'scroll' },
    sectionHead('🧭', 'Entdecken', 'Funde aus Communities, Kuratierung und neuen Themen – ohne YouTube-Empfehlungen'),
    actions, tabs, info, grid));

  function sourceInfo(st) {
    const names = { hn: 'Hacker News', tksst: 'The Kid Should See This', reddit: 'Reddit', playlists: 'Playlists', topics: 'Themensuche' };
    const bad = st.sources.filter((s) => s.enabled && s.lastError).map((s) => `${names[s.key]}: ${s.lastError}`);
    return [st.refreshing ? 'Neue Funde werden gesucht …' : `${st.pool} Funde im Vorrat`, ...bad].join(' · ');
  }

  async function load({ newMix = false, keepFocus = false } = {}) {
    const my = ++seq;
    const keepId = keepFocus && focused && node.contains(focused) ? focused.ytItem?.id : null;
    if (!keepFocus) { grid.textContent = ''; grid.append(h('div', { class: 'spinner' })); }
    let d;
    try { d = await cd.call('yt:discover', { filter, newMix }); } catch (e) {
      if (my !== seq) return;
      grid.textContent = ''; grid.append(h('div', { class: 'empty' }, 'Entdecken nicht verfügbar: ' + e.message)); return;
    }
    if (my !== seq) return;
    tabs.textContent = '';
    for (const f of d.filters) {
      tabs.append(h('button', { class: `tab focusable${f.key === filter ? ' active' : ''}`, oncdselect: () => { if (filter !== f.key) { filter = f.key; load(); } } }, f.label));
    }
    info.textContent = sourceInfo(d.status);
    grid.textContent = '';
    for (const e of d.items) grid.append(ytCard(e, d.items));
    if (!d.items.length) grid.append(h('div', { class: 'empty' }, d.status.refreshing ? 'Neue Funde werden gesucht – gleich nochmal öffnen.'
      : filter === 'all' ? 'Noch keine Funde. Später erneut öffnen (die Quellen werden sparsam abgefragt).' : 'In diesem Filter gerade nichts – anderen Filter wählen oder „Neue Vorschläge“.'));
    const again = keepId && [...grid.querySelectorAll('.focusable')].find((n) => n.ytItem?.id === keepId);
    if (again) setFocus(again, { scroll: false }); else if (!keepFocus || !node.contains(focused)) focusFirst(screen);
  }

  const onMsg = () => { if (S.stack.at(-1) === screen && !S.overlay) load({ keepFocus: true }); };
  const screen = {
    node, render: () => { discoveryWatchers.add(onMsg); return load(); },
    destroy: () => discoveryWatchers.delete(onMsg),
    onFeedback: (e, kind) => {
      if (kind === 'hide' || kind === 'hideChannel') {
        for (const card of [...grid.children]) {
          const x = card.ytItem;
          if (x && (x.id === e.id || (kind === 'hideChannel' && ((e.channelId && x.channelId === e.channelId) || (e.channel && x.channel === e.channel))))) card.remove();
        }
        if (!node.contains(focused)) focusFirst(screen);
      }
    },
    onAction(a) {
      if (a === 'north' && focused?.ytItem?.discovery && node.contains(focused)) { discoveryFeedbackDialog(focused.ytItem); return true; }
      return false;
    },
    hints: () => [['A', 'a', 'Abspielen'], ['X', 'x', 'Info'], ['Y', 'y', 'Mehr/Weniger davon'], ['B', 'b', 'Zurück']],
  };
  return screen;
}

async function openHiddenChannels() {
  const list = await cd.call('yt:discover-channels').catch(() => []);
  const box = h('div', { class: 'dialog' }, h('h2', {}, 'Ausgeblendete Kanäle'));
  if (!list.length) box.append(h('p', {}, 'Keine Kanäle ausgeblendet.'));
  for (const c of list) {
    box.append(h('button', { class: 'action focusable', oncdselect: async () => {
      await cd.call('yt:discover-feedback', { entry: { key: c.key }, kind: 'unhideChannel' }); closeOverlay(); toast(`„${c.name}“ wieder sichtbar`);
    } }, `↺ ${c.name} wieder zeigen`));
  }
  box.append(h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen'));
  showOverlay(box, { centered: true });
}
