'use strict';
/* Couchdeck – Oberfläche: Bereichsleiste Kino/YouTube/Musik, freier Speicher.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Bereiche: Kino / YouTube / Musik ----------

const SECTIONS = {
  kino: { label: 'Kino', icon: '🎬', sub: 'Filme & Serien', root: () => homeScreen() },
  yt: { label: 'YouTube', icon: '▶', sub: 'Kanäle & Videos', root: () => ytHomeScreen() },
  music: { label: 'Musik', icon: '♪', sub: 'Alben & Playlists', root: () => musicHomeScreen() },
};
const bar = { el: null, pills: new Map(), active: false };

function buildSectionBar() {
  bar.el = document.getElementById('sections');
  bar.el.textContent = '';
  for (const [key, sec] of Object.entries(SECTIONS)) {
    const pill = h('button', { class: `sec sec-${key}`, onclick: (e) => { e.stopPropagation(); switchSection(key); leaveBar(); } },
      h('span', { class: 'sec-icon' }, sec.icon),
      h('span', { class: 'sec-text' }, h('span', { class: 'sec-label' }, sec.label), h('span', { class: 'sec-sub' }, sec.sub)));
    bar.pills.set(key, pill);
    bar.el.append(pill);
  }
}

let mediaFreeReading = false;
async function updateMediaFree() {
  const label = $('#media-free');
  const inCinema = () => S.auth.loggedIn && S.section === 'kino';
  label.hidden = !inCinema() || !label.textContent;
  if (!inCinema() || mediaFreeReading) return;
  mediaFreeReading = true;
  try {
    const free = (await cd.call('sys:media-storage'))?.media?.freeBytes;
    label.textContent = Number.isFinite(free) && free >= 0 ? `${bytesDec(free)} frei` : '';
  } catch { label.textContent = ''; }
  finally {
    mediaFreeReading = false;
    label.hidden = !inCinema() || !label.textContent;
  }
}

function markSection() {
  for (const [key, pill] of bar.pills) pill.classList.toggle('current', key === S.section);
  void updateMediaFree();
  if (document.body.dataset.section === S.section) return;
  document.body.dataset.section = S.section;
  // Licht und Bereichsmotiv weich einblenden
  const bg = $('#bg');
  if (bg) { bg.classList.remove('swap'); void bg.offsetWidth; bg.classList.add('swap'); }
}

/**
 * Bereich wechseln. Jeder Bereich behält seinen eigenen Verlauf (Stapel) und die
 * Fokus-Position – zurück im Bereich ist man genau dort, wo man war.
 */
function switchSection(key, { reset = false } = {}) {
  if (!SECTIONS[key]) return;
  const inBar = bar.active;
  if (key !== S.section) {
    const cur = S.stack.at(-1);
    if (cur) { cur.lastFocus = focused && cur.node.contains(focused) ? focused : cur.lastFocus; cur.node.hidden = true; }
    S.stacks[S.section] = S.stack;
    (S.backdrops ||= {})[S.section] = S.backdropUrl;
    S.section = key;
    markSection();
    S.stack = S.stacks[key] || [];
    if (!S.stack.length || reset) { S.stack.forEach((sc) => { sc.node.remove(); sc.destroy?.(); }); S.stack = []; push(SECTIONS[key].root()); }
    else {
      const top = S.stack.at(-1);
      top.node.hidden = false;
      top.node.classList.remove('enter'); void top.node.offsetWidth; top.node.classList.add('enter');
      if (top.lastFocus && top.node.contains(top.lastFocus)) setFocus(top.lastFocus, { scroll: false }); else focusFirst(top);
      top.onShow?.();
      setBackdrop(top.backdrop || (key === 'kino' ? S.backdrops?.kino : '') || '');
      updateHints();
    }
    if (key !== 'kino' && !S.stack.at(-1)?.backdrop) setBackdrop('');
  } else if (reset) {
    replaceRoot(SECTIONS[key].root());
  }
  if (inBar) enterBar(); // Fokus bleibt in der Leiste
}

/** Zur Startseite des aktuellen Bereichs (Xbox-/Home-Taste). */
function goSectionHome() {
  if (S.stack.length > 1) {
    while (S.stack.length > 1) { const old = S.stack.pop(); old.node.remove(); old.destroy?.(); }
    const root = S.stack[0];
    root.node.hidden = false;
    setBackdrop('');
  }
  const root = S.stack[0];
  root.node.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
  focusFirst(root);
  updateHints();
}

/** Fokus in die Bereichsleiste: sie wird größer, ←/→ wechseln, ↓/A zurück in den Inhalt. */
function enterBar() {
  if (!S.auth.loggedIn || S.overlay) return;
  bar.active = true;
  bar.el.classList.add('expanded');
  if (focused) focused.classList.remove('focused');
  focused = bar.pills.get(S.section);
  focused.classList.add('focused');
  updateHints();
}

function leaveBar() {
  if (!bar.active) return;
  bar.active = false;
  bar.el.classList.remove('expanded');
  bar.pills.get(S.section)?.classList.remove('focused');
  focused = null;
  focusFirst(S.stack.at(-1));
  updateHints();
}

/** LB/RB: Bereich direkt wechseln; Leiste klappt kurz auf als Rückmeldung. */
let barFlashTimer = null;
function stepSection(dir) {
  if (!S.auth.loggedIn) return;
  const keys = Object.keys(SECTIONS);
  const next = keys[(keys.indexOf(S.section) + dir + keys.length) % keys.length];
  if (bar.active) { switchSection(next); return; }
  switchSection(next);
  bar.el.classList.add('expanded', 'flash');
  clearTimeout(barFlashTimer);
  barFlashTimer = setTimeout(() => { if (!bar.active) bar.el.classList.remove('expanded'); bar.el.classList.remove('flash'); }, 1300);
}

function barAction(a) {
  const keys = Object.keys(SECTIONS);
  const i = keys.indexOf(S.section);
  if (a === 'left' || a === 'right' || a === 'lb' || a === 'rb') {
    const next = keys[(i + ((a === 'right' || a === 'rb') ? 1 : -1) + keys.length) % keys.length];
    switchSection(next);
    return true;
  }
  if (a === 'down' || a === 'select' || a === 'back') { leaveBar(); return true; }
  if (a === 'up') return true;
  return false;
}
