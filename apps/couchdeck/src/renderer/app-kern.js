'use strict';
/* Couchdeck – Oberfläche: Grundlagen: Zustand S, Helfer, Fokus und räumliche Navigation, Screens, Karten, Anmeldung, Bildschirmtastatur.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

const $ =(sel, root = document) => root.querySelector(sel);

const S = {
  imgBase: 'http://127.0.0.1:8096',
  auth: { loggedIn: false },
  settings: null,
  stack: [],
  overlay: null, // { node, onAction, lastFocus }
  stacks: {}, // gespeicherte Verläufe der anderen Bereiche
  player: { active: false },
};

// ---------- Helfer ----------

function h(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'data') Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

/** Wie node.append, ignoriert aber null/false und flacht Listen ab. */
function append(node, ...children) {
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

function img(id, type, tag, height) {
  if (!id) return '';
  const u = new URL(`${S.imgBase}/Items/${id}/Images/${type}`);
  if (tag) u.searchParams.set('tag', tag);
  if (height) u.searchParams.set('fillHeight', height);
  u.searchParams.set('quality', '88');
  return u.toString();
}

function posterUrl(it, height = 480) {
  if (it.NdCover) return ndCover(it.NdCover, Math.min(900, height)); // Navidrome (music-nd.js)
  if (it.ImageTags?.Primary) return img(it.Id, 'Primary', it.ImageTags.Primary, height);
  if (it.SeriesPrimaryImageTag) return img(it.SeriesId, 'Primary', it.SeriesPrimaryImageTag, height);
  if (it.AlbumPrimaryImageTag) return img(it.AlbumId, 'Primary', it.AlbumPrimaryImageTag, height);
  return '';
}

function wideUrl(it, height = 360) {
  if (it.Type === 'Episode' && it.ImageTags?.Primary) return img(it.Id, 'Primary', it.ImageTags.Primary, height);
  if (it.ImageTags?.Thumb) return img(it.Id, 'Thumb', it.ImageTags.Thumb, height);
  if (it.ParentThumbImageTag) return img(it.ParentThumbItemId, 'Thumb', it.ParentThumbImageTag, height);
  if (it.BackdropImageTags?.length) return img(it.Id, 'Backdrop', it.BackdropImageTags[0], height);
  if (it.ParentBackdropImageTags?.length) return img(it.ParentBackdropItemId, 'Backdrop', it.ParentBackdropImageTags[0], height);
  return posterUrl(it, height);
}

/** Titel-Logo (falls vorhanden) – bei Folgen das Logo der Serie. */
function logoUrl(it, height = 220) {
  if (it?.ImageTags?.Logo) return img(it.Id, 'Logo', it.ImageTags.Logo, height);
  if (it?.ParentLogoImageTag && it.ParentLogoItemId) return img(it.ParentLogoItemId, 'Logo', it.ParentLogoImageTag, height);
  return '';
}

/** Titel als Logo-Bild mit Text-Fallback (falls das Bild nicht lädt). */
function titleNode(it, text, cls = '') {
  const url = logoUrl(it);
  const h1 = h('h1', { class: cls }, text);
  if (!url) return h1;
  const im = h('img', { class: 'logo', src: url, alt: text });
  im.addEventListener('error', () => im.replaceWith(h1));
  return im;
}

function backdropUrl(it) {
  if (!it) return '';
  if (it.BackdropImageTags?.length) return img(it.Id, 'Backdrop', it.BackdropImageTags[0], 1080);
  if (it.ParentBackdropImageTags?.length) return img(it.ParentBackdropItemId, 'Backdrop', it.ParentBackdropImageTags[0], 1080);
  return '';
}

function runtime(ticks) {
  if (!ticks) return '';
  const m = Math.round(ticks / 600_000_000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function epCode(it) {
  if (it.Type !== 'Episode') return '';
  return `S${String(it.ParentIndexNumber ?? 0).padStart(2, '0')}E${String(it.IndexNumber ?? 0).padStart(2, '0')}`;
}

function bytes(n) {
  if (n == null) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i >= 3 ? 1 : 0)} ${u[i]}`;
}

/** Speicherplatz in Dezimal-Einheiten (wie auf Festplatten aufgedruckt: 8 TB = 8·10¹² Byte). */
function bytesDec(n) {
  if (n == null) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return `${n.toLocaleString('de-DE', { maximumFractionDigits: i >= 3 ? 1 : 0 })} ${u[i]}`;
}
const MEDIA_NAMES = { Movies: 'Filme', Shows: 'Serien', Music: 'Musik', Photos: 'Fotos' };

function toast(text, kind = 'info') {
  const t = h('div', { class: `toast ${kind}` }, text);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 7000 : 4000);
}

async function call(ch, arg) {
  try { return await cd.call(ch, arg); } catch (e) { toast(e.message, 'error'); throw e; }
}

const PLAYABLE = new Set(['Movie', 'Episode', 'Video', 'MusicVideo', 'Audio', 'Trailer']);

// ---------- Fokus & räumliche Navigation ----------

function activeRoot() {
  if (S.overlay) return S.overlay.node;
  return S.stack.at(-1)?.node || document.body;
}

function focusables(root = activeRoot()) {
  return [...root.querySelectorAll('.focusable')].filter((n) => n.offsetParent !== null && !n.disabled);
}

let focused = null;
function setFocus(node, { scroll = true } = {}) {
  if (!node) return;
  if (focused) focused.classList.remove('focused');
  focused = node;
  node.classList.add('focused');
  node.focus({ preventScroll: true });
  if (scroll) {
    const row = node.closest('.row-items, .tabs');
    if (row) {
      const r = node.getBoundingClientRect(); const rr = row.getBoundingClientRect();
      if (r.left < rr.left + 40 || r.right > rr.right - 40) {
        row.scrollTo({ left: node.offsetLeft - row.clientWidth / 2 + node.clientWidth / 2, behavior: 'smooth' });
      }
    }
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    const sc = node.closest('.scroll');
    if (sc) {
      const r = node.getBoundingClientRect(); const sr = sc.getBoundingClientRect();
      if (r.top < sr.top + sr.height * 0.25 || r.bottom > sr.bottom - sr.height * 0.15) {
        sc.scrollTo({ top: sc.scrollTop + (r.top - sr.top) - sr.height * 0.35, behavior: 'smooth' });
      }
    }
  }
  node.dispatchEvent(new CustomEvent('cdfocus', { bubbles: true }));
  updateHints();
}

function move(dir) {
  const list = focusables();
  if (!list.length) return;
  if (!focused || !list.includes(focused)) return setFocus(list[0]);
  const a = focused.getBoundingClientRect();
  // Sehr breite Elemente (Banner): vom linken Bereich aus messen, damit ↑/↓ links landet
  const ax = a.width > window.innerWidth * 0.5 ? a.left + 120 : a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best = null; let bestScore = Infinity;
  for (const n of list) {
    if (n === focused) continue;
    const b = n.getBoundingClientRect();
    const bx = b.left + b.width / 2; const by = b.top + b.height / 2;
    let primary; let secondary;
    if (dir === 'left') { if (b.right > a.left + 4 && bx >= ax) continue; primary = ax - bx; secondary = Math.abs(by - ay); }
    if (dir === 'right') { if (b.left < a.right - 4 && bx <= ax) continue; primary = bx - ax; secondary = Math.abs(by - ay); }
    if (dir === 'up') { if (b.bottom > a.top + 4 && by >= ay) continue; primary = ay - by; secondary = Math.abs(bx - ax); }
    if (dir === 'down') { if (b.top < a.bottom - 4 && by <= ay) continue; primary = by - ay; secondary = Math.abs(bx - ax); }
    // Ziel muss eindeutig in der Richtung liegen (mind. halbe eigene Größe versetzt) –
    // sonst gelten z. B. minimal höhere Nachbarknöpfe als "weiter unten"
    const minStep = (dir === 'left' || dir === 'right') ? a.width / 2 : a.height / 2;
    if (primary < minStep) continue;
    // Seitwärts nur innerhalb derselben Zeile (vertikale Überlappung)
    if ((dir === 'left' || dir === 'right') && (b.bottom <= a.top + 4 || b.top >= a.bottom - 4)) continue;
    // Senkrecht: gleiche Spalte bevorzugen; waagerecht: gleiche Zeile stark bevorzugen
    const score = (dir === 'left' || dir === 'right') ? primary + secondary * 4 : primary + secondary * 0.6;
    if (score < bestScore) { bestScore = score; best = n; }
  }
  if (best) setFocus(best);
  else if (dir === 'up' && !S.overlay) enterBar(); // ganz oben: in die Bereichsleiste
  else if (dir === 'down' && !S.overlay && !S.pip?.active) enterMini(); // ganz unten: in den Mini-Player (falls Musik läuft)
  else if (dir === 'right' && !S.overlay && S.pip?.active) enterMini(); // ganz rechts: zur Bild-in-Bild-Spalte
}

// ---------- Screens ----------

function push(screen) {
  const cur = S.stack.at(-1);
  if (cur) { cur.lastFocus = focused; cur.node.hidden = true; }
  S.stack.push(screen);
  if (screen.backdrop || S.section !== 'kino') setBackdrop(screen.backdrop || '');
  screen.node.classList.add('enter');
  $('#screens').append(screen.node);
  screen.render?.();
  focusFirst(screen);
  drawMini(S.player);
  updateHints();
}

function pop() {
  if (S.stack.length <= 1) return false;
  const old = S.stack.pop();
  old.node.remove();
  old.destroy?.();
  const cur = S.stack.at(-1);
  cur.node.hidden = false;
  cur.node.classList.remove('enter'); void cur.node.offsetWidth; cur.node.classList.add('enter');
  if (cur.lastFocus && cur.node.contains(cur.lastFocus)) setFocus(cur.lastFocus); else focusFirst(cur);
  cur.onShow?.();
  if (cur.needsRefresh) { cur.needsRefresh = false; cur.refresh?.(); }
  setBackdrop(cur.backdrop);
  drawMini(S.player);
  updateHints();
  return true;
}

function replaceRoot(screen) {
  if (bar.active) { bar.active = false; bar.el?.classList.remove('expanded'); }
  while (S.stack.length) { const s = S.stack.pop(); s.node.remove(); s.destroy?.(); }
  push(screen);
}

/** Alle Bereichs-Verläufe verwerfen (z. B. bei An-/Abmeldung). */
function resetAllSections() {
  for (const [k, st] of Object.entries(S.stacks)) { if (k !== S.section) st.forEach((sc) => { sc.node.remove(); sc.destroy?.(); }); }
  S.stacks = {};
}

function focusFirst(screen) {
  const pref = screen.node.querySelector('.focusable[data-autofocus]') || focusables(screen.node)[0];
  if (pref) setFocus(pref, { scroll: false });
}

let bdTimer = null;
function setBackdrop(url) {
  S.backdropUrl = url || '';
  clearTimeout(bdTimer);
  bdTimer = setTimeout(() => {
    const b = $('#backdrop-img');
    if (!url) { b.classList.remove('on'); return; }
    const pre = new Image();
    pre.onload = () => { b.style.backgroundImage = `url("${url}")`; b.classList.add('on'); };
    pre.src = url;
  }, 250);
}

const HINT_ACTIONS = { a: 'select', b: 'back', x: 'west', y: 'north', menu: 'menu' };

/** Tastenhinweis unten rechts – per Maus/Touch anklickbar. */
function hint(glyph, cls, text) {
  const action = HINT_ACTIONS[cls];
  return h('button', {
    class: 'hint',
    onmousedown: (e) => e.preventDefault(), // Fokus nicht verlieren
    onclick: (e) => { e.stopPropagation(); if (action) handleAction(action, { fromMouse: true }); },
  }, h('span', { class: `btn-glyph ${cls}` }, glyph), text);
}

/**
 * Tastenhinweise unten rechts – passend zum markierten Element, damit man
 * sieht, was gerade möglich ist (z. B. ←→ blättert im Banner).
 */
let lastHintKey = '';
function contextHints() {
  if (S.overlay?.hints) return S.overlay.hints();
  if (bar.active) return [['←→', 'dir', 'Bereich wechseln'], ['↓', 'dir', 'Zum Inhalt'], ['LB RB', 'menu', 'Bereich']];
  const f = focused;
  const scr = S.stack.at(-1);
  if (scr?.hintsFixed) return scr.hints();
  const search = ['Y', 'y', 'Suche'];
  const back = S.stack.length > 1 ? ['B', 'b', 'Zurück'] : null;
  if (f?.closest?.('.osk')) return [['A', 'a', 'Taste'], ['X', 'x', 'Löschen'], ['Y', 'y', 'Leerzeichen'], ['B', 'b', 'Zurück']];
  if (f?.classList.contains('spotlight')) return [['A', 'a', 'Abspielen'], ['←→', 'dir', 'Blättern'], ['X', 'x', 'Info'], search];
  if (f?.onAdjust) return [['←→', 'dir', 'Ändern'], ['A', 'a', f.classList.contains('volume') ? 'Stumm' : 'Weiter'], back || ['☰', 'menu', 'Menü']].filter(Boolean);
  if (f && (f.item || f.ytItem || f.seerrItem || f.lazyInfo)) return [['A', 'a', 'Öffnen'], ['X', 'x', 'Info'], search, back || ['LB RB', 'menu', 'Bereich']].filter(Boolean);
  if (scr?.hints) return scr.hints();
  return [['A', 'a', 'Auswählen'], search, back || ['☰', 'menu', 'Menü']].filter(Boolean);
}

function updateHints() {
  $('#hints').hidden = !S.settings?.ui?.hints; // Einstellung „Tastenhinweise“ (standardmäßig aus)
  document.body.classList.toggle('no-chrome', !!S.stack.at(-1)?.noChrome); // Zeigen: ohne Kopfzeile
  const list = contextHints();
  const key = JSON.stringify(list);
  if (key === lastHintKey) return;
  lastHintKey = key;
  const f = $('#hints'); f.textContent = '';
  for (const [g, c, t] of list) f.append(hint(g, c, t));
}

// ---------- Karten ----------

/** Folge in den letzten 7 Tagen hinzugekommen und noch nicht gesehen? */
function isNewEpisode(it) {
  return it.Type === 'Episode' && !it.UserData?.Played && it.DateCreated && Date.now() - new Date(it.DateCreated) < 7 * 864e5;
}

function cardFor(it, { wide = false, onSelect } = {}) {
  const url = wide ? wideUrl(it) : posterUrl(it);
  const ud = it.UserData || {};
  const pct = ud.PlayedPercentage && !ud.Played ? ud.PlayedPercentage : 0;
  const title = it.Type === 'Episode' ? it.SeriesName : it.Name;
  const sub = it.Type === 'Episode' ? `${epCode(it)} · ${it.Name}`
    : [it.ProductionYear, it.Type === 'Series' && it.ChildCount ? `${it.ChildCount} Staffeln` : null].filter(Boolean).join(' · ');
  const node = h('button', { class: `card focusable${wide ? ' wide' : ''}`, tabindex: -1 },
    h('div', { class: 'img', style: url ? { backgroundImage: `url("${url}")` } : {} },
      url ? null : h('div', { class: 'fallback' }, it.Name),
      ud.Played ? h('div', { class: 'badge done' }, '✓')
        : ud.UnplayedItemCount ? h('div', { class: 'badge' }, ud.UnplayedItemCount) : null,
      isNewEpisode(it) ? h('div', { class: 'badge new' }, 'NEU') : null,
      pct ? h('div', { class: 'progress' }, h('i', { style: { width: `${pct}%` } })) : null),
    h('div', { class: 'title' }, title),
    sub ? h('div', { class: 'sub' }, sub) : null);
  node.item = it;
  node.addEventListener('cdselect', () => (onSelect || openItem)(it));
  node.addEventListener('cdfocus', () => {
    if (S.section === 'kino') setBackdrop(backdropUrl(it)); // nur Kino: Bild des markierten Titels
    S.stack.at(-1)?.onItemFocus?.(it);
  });
  return node;
}

function row(title, items, opts = {}) {
  if (!items?.length) return null;
  return h('section', { class: 'row' }, h('h2', {}, title),
    h('div', { class: 'row-items' }, items.map((it) => cardFor(it, opts))));
}

function openItem(it) {
  if (it.Type === 'MusicAlbum') { push(albumScreen(it)); return; }
  if (it.Type === 'CollectionFolder' || it.Type === 'UserView' || it.Type === 'Folder' || it.Type === 'BoxSet') {
    push(libraryScreen(it));
  } else if (it.Type === 'Season') {
    push(detailScreen({ Id: it.SeriesId, Type: 'Series' }, { seasonId: it.Id }));
  } else {
    push(detailScreen(it));
  }
}

async function play(ids, opts = {}) {
  toast('Wird gestartet …');
  try { await cd.call('player:play', { ids, ...opts }); } catch (e) { toast('Wiedergabe fehlgeschlagen: ' + e.message, 'error'); }
}

// ---------- Login ----------

function loginScreen() {
  const node = h('div', { class: 'screen' });
  let secret = null; let timer = null;
  const body = h('div', { class: 'login' });
  node.append(body);

  async function start() {
    clearInterval(timer);
    body.textContent = '';
    body.append(h('div', {}, h('div', { class: 'spinner' })));
    let qc;
    try {
      qc = await cd.call('jf:qcInitiate');
    } catch (e) {
      body.textContent = '';
      body.append(h('div', {},
        h('h1', {}, 'Jellyfin nicht erreichbar'),
        h('p', {}, e.message),
        h('div', { class: 'actions', style: { justifyContent: 'center' } },
          h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: start }, 'Erneut versuchen'))));
      focusFirst(screen);
      return;
    }
    secret = qc.Secret;
    body.textContent = '';
    body.append(h('div', {},
      h('h1', {}, 'Mit Jellyfin verbinden'),
      h('p', {}, 'Öffne Jellyfin auf einem Mobilgerät oder im Browser und gib diesen Code ein:'),
      h('div', { class: 'code' }, qc.Code),
      h('ol', {},
        h('li', {}, 'Profilbild antippen → „Quick Connect“'),
        h('li', {}, 'Code eingeben und bestätigen')),
      h('div', { class: 'actions', style: { justifyContent: 'center' } },
        h('button', { class: 'action focusable', 'data-autofocus': true, oncdselect: start }, 'Neuer Code'),
        h('button', { class: 'action focusable', oncdselect: () => push(passwordScreen()) }, 'Mit Passwort anmelden'))));
    focusFirst(screen);
    timer = setInterval(async () => {
      try {
        const r = await cd.call('jf:qcPoll', secret);
        if (r.authenticated) { clearInterval(timer); }
      } catch { /* weiter warten */ }
    }, 3000);
  }

  const screen = { node, render: start, destroy: () => clearInterval(timer), hints: () => [['A', 'a', 'Auswählen']] };
  return screen;
}

function passwordScreen() {
  const node = h('div', { class: 'screen' });
  const vals = { username: '', password: '' };
  let field = 'username';
  const userF = h('button', { class: 'setting focusable', oncdselect: () => { field = 'username'; draw(); } });
  const passF = h('button', { class: 'setting focusable', oncdselect: () => { field = 'password'; draw(); } });
  const kb = keyboard((v) => { vals[field] = v; draw(); }, () => vals[field], { secretField: () => field === 'password' });
  function draw() {
    userF.textContent = ''; passF.textContent = '';
    userF.append(h('span', {}, 'Benutzer'), h('span', { class: 'val' }, (vals.username || '–') + (field === 'username' ? ' ✎' : '')));
    passF.append(h('span', {}, 'Passwort'), h('span', { class: 'val' }, ('•'.repeat(vals.password.length) || '–') + (field === 'password' ? ' ✎' : '')));
    kb.sync();
  }
  const submit = h('button', { class: 'action primary focusable', oncdselect: async () => {
    try { await cd.call('jf:login', vals); } catch (e) { toast('Anmeldung fehlgeschlagen: ' + e.message, 'error'); }
  } }, 'Anmelden');
  node.append(h('div', { class: 'scroll' },
    h('h1', { class: 'screen-title' }, 'Mit Passwort anmelden'),
    h('div', { class: 'search-layout' }, kb.node,
      h('div', { style: { width: '30rem' } }, userF, passF, h('div', { class: 'actions' }, submit)))));
  draw();
  return { node };
}

// ---------- Bildschirmtastatur ----------

function keyboard(onChange, getValue, { secretField = false, extraKeys = [], onSubmit = null } = {}) {
  const field = h('div', { class: 'field' });
  const keys = [...'abcdefghijklmnopqrstuvwxyzäöüß1234567890'.split(''), ...extraKeys];
  let value = '';
  let upper = false;
  const grid = h('div', { class: 'keys' });
  const keyNodes = [];
  for (const k of keys) {
    const b = h('button', { class: 'key focusable', oncdselect: () => set(value + (upper ? k.toUpperCase() : k)) }, k);
    b.dataset.k = k; keyNodes.push(b); grid.append(b);
  }
  grid.append(
    h('button', { class: 'key focusable', oncdselect: () => { upper = !upper; redraw(); } }, '⇧'),
    h('button', { class: 'key focusable', oncdselect: () => set(value + '-') }, '-'),
    h('button', { class: 'key span2 focusable', oncdselect: () => set(value + ' ') }, 'Leer'),
    h('button', { class: 'key span2 focusable', oncdselect: () => set(value.slice(0, -1)) }, '⌫'),
    h('button', { class: 'key focusable', oncdselect: () => set('') }, '✕'));
  function redraw() {
    for (const b of keyNodes) b.textContent = upper ? b.dataset.k.toUpperCase() : b.dataset.k;
    field.textContent = '';
    const secret = typeof secretField === 'function' ? secretField() : secretField;
    field.append(secret ? '•'.repeat(value.length) : value, h('span', { class: 'caret' }));
  }
  function set(v) { value = v; redraw(); onChange(v); }
  const node = h('div', { class: 'osk' }, field, grid);
  // Für die Weboberfläche (Mobilgerät tippt ins offene Feld): Wert setzen, Geheimfeld?, Bestätigen
  node.cdKeyboard = {
    set: (v) => set(String(v)),
    value: () => value,
    secret: () => !!(typeof secretField === 'function' ? secretField() : secretField),
    submit: () => onSubmit?.(value),
  };
  return {
    node, set,
    sync() { value = getValue ? getValue() : value; redraw(); },
    backspace() { set(value.slice(0, -1)); },
    type(ch) { set(value + ch); },
  };
}
