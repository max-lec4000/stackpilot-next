'use strict';
/* Musik-Jam – Gastseite. Läuft unter /j/<schlüssel>/ und spricht nur mit Couchdeck. */

const $ = (sel) => document.querySelector(sel);
const S = { state: null, events: null, searchTimer: null, lastQuery: '', results: null, sub: null, volumeTimer: null, volumeDragging: false };

// ---------- Helfer ----------

function h(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c))); // nur Text, nie HTML
  }
  return n;
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function cover(id, cls = 'cover') {
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return h('div', { class: cls + ' none' }, '♪');
  const img = h('img', { class: cls, src: 'cover/' + id, alt: '', loading: 'lazy' });
  img.addEventListener('error', () => img.replaceWith(h('div', { class: cls + ' none' }, '♪')));
  return img;
}

let toastTimer = null;
function toast(text, action = null) {
  const t = $('#toast');
  t.textContent = '';
  t.append(h('span', {}, text));
  if (action) t.append(h('button', { class: 'toast-btn', onclick: () => { t.hidden = true; action.run(); } }, action.label));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 10000 : 3500);
}

async function api(path, body) {
  const opts = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
  let res;
  try { res = await fetch('api/' + path, { ...opts, credentials: 'same-origin', cache: 'no-store' }); } catch {
    throw Object.assign(new Error('Keine Verbindung zum Wohnzimmer.'), { offline: true });
  }
  if (res.status === 404 || res.status === 410) { showGone(); throw new Error('Der Jam ist vorbei.'); }
  const data = await res.json().catch(() => ({ ok: false, error: 'Unerwartete Antwort.' }));
  if (data.state) render(data.state);
  if (!data.ok) throw Object.assign(new Error(data.error || 'Hat nicht geklappt.'), { code: data.code });
  return data;
}

function showScreen(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
}

function showGone(title = 'Der Jam ist vorbei', text = 'Danke fürs Mitmachen! Für einen neuen Jam den QR-Code am Fernseher scannen.') {
  $('#gone-title').textContent = title;
  $('#gone-text').textContent = text;
  showScreen('screen-gone');
  $('#me').hidden = true;
  S.events?.close();
  S.events = null;
}

// ---------- Live-Verbindung ----------

function connect() {
  S.events?.close();
  const es = new EventSource('api/events');
  S.events = es;
  es.addEventListener('state', (ev) => { try { render(JSON.parse(ev.data)); } catch { /* ignorieren */ } });
  es.addEventListener('error', () => {
    // Verbindung weg: prüfen, ob der Jam noch läuft (EventSource versucht es sonst selbst erneut)
    if (es.readyState === EventSource.CLOSED) setTimeout(() => api('state').then(() => connect()).catch(() => {}), 3000);
  });
}

// ---------- Darstellung ----------

function render(st) {
  S.state = st;
  if (!st.active) { showGone(); return; }
  if (st.you?.blocked) { showGone('Du bist nicht mehr dabei', 'Der Gastgeber hat dich aus diesem Jam genommen.'); return; }
  if (st.needsName) { showScreen('screen-name'); $('#me').hidden = true; setTimeout(() => $('#name-input').focus(), 50); return; }
  showScreen('screen-jam');
  $('#me').hidden = false;
  $('#me').textContent = st.you?.name || '';
  renderNow(st);
  renderVolume(st);
  renderQueue(st);
  renderHistory(st);
}

function renderNow(st) {
  const box = $('#now');
  box.textContent = '';
  const c = st.current;
  if (!c) {
    box.append(h('div', { class: 'now-empty' }, h('div', { class: 'eq idle' }, [1, 2, 3, 4, 5].map(() => h('i'))),
      h('div', {}, h('strong', {}, 'Gerade läuft nichts'), h('div', { class: 'muted' }, 'Such dir einen Song aus – der erste startet sofort.'))));
    return;
  }
  const paused = st.progress?.paused || st.mode !== 'playing';
  const status = st.mode === 'interrupted' ? 'Pausiert – am Fernseher läuft gerade etwas anderes'
    : st.mode === 'stopped' ? 'Vom Gastgeber angehalten' : paused ? 'Pausiert' : 'Läuft gerade';
  const bar = h('i');
  const time = h('span', { class: 'time' });
  box.append(
    cover(c.cover, 'cover big'),
    h('div', { class: 'now-info' },
      h('div', { class: 'label' + (paused ? '' : ' live') }, paused ? null : h('span', { class: 'eq' }, [1, 2, 3].map(() => h('i'))), status),
      h('div', { class: 'title' }, c.title),
      h('div', { class: 'sub' }, [c.artist, c.album].filter(Boolean).join(' · ')),
      h('div', { class: 'by' }, c.mine ? 'Von dir' : `Von ${c.by}`),
      h('div', { class: 'progress' }, bar), time,
      h('button', { class: 'btn skip', onclick: () => act({ type: 'skip', entryId: c.id }, 'Übersprungen') }, '⏭ Überspringen')));
  const p = st.progress;
  const update = () => {
    if (!box.contains(bar)) return;
    const dur = p?.duration || c.duration || 0;
    const pos = p ? Math.min(dur || Infinity, p.pos + (p.paused || st.mode !== 'playing' ? 0 : (Date.now() - p.at) / 1000)) : 0;
    bar.style.width = dur ? `${(pos / dur) * 100}%` : '0%';
    time.textContent = dur ? `${fmt(pos)} / ${fmt(dur)}` : '';
  };
  update();
  clearInterval(S.progressTimer);
  S.progressTimer = setInterval(update, 1000);
}

function renderVolume(st) {
  const input = $('#volume');
  input.max = String(st.volumeLimit ?? 70);
  if (!S.volumeDragging && st.volume?.volume != null) input.value = String(Math.min(st.volume.volume, st.volumeLimit ?? 100));
  $('#volume-value').textContent = st.volume?.volume != null ? `${st.volume.volume} %` : '';
}

function renderQueue(st) {
  const list = $('#queue');
  list.textContent = '';
  $('#queue-count').textContent = st.queue.length ? `(${st.queue.length})` : '';
  $('#queue-empty').hidden = st.queue.length > 0;
  st.queue.forEach((e, i) => {
    const last = i === st.queue.length - 1;
    list.append(h('li', { class: 'qitem' + (e.mine ? ' mine' : '') },
      h('span', { class: 'pos' }, String(i + 1)),
      cover(e.cover, 'cover small'),
      h('div', { class: 'qinfo' },
        h('div', { class: 'title' }, e.title),
        h('div', { class: 'sub' }, [e.artist, e.mine ? 'von dir' : `von ${e.by}`].filter(Boolean).join(' · '))),
      h('div', { class: 'qbtns' },
        h('button', { class: 'icon', title: 'Als Nächstes', 'aria-label': `${e.title} als Nächstes`, disabled: i === 0 || null, onclick: () => move(e, 0) }, '⤒'),
        h('button', { class: 'icon', title: 'Nach oben', 'aria-label': `${e.title} nach oben`, disabled: i === 0 || null, onclick: () => move(e, i - 1) }, '↑'),
        h('button', { class: 'icon', title: 'Nach unten', 'aria-label': `${e.title} nach unten`, disabled: last || null, onclick: () => move(e, i + 1) }, '↓'),
        h('button', { class: 'icon danger', title: e.mine ? 'Zurückziehen' : 'Löschen', 'aria-label': `${e.title} ${e.mine ? 'zurückziehen' : 'löschen'}`, onclick: () => remove(e) }, '✕'))));
  });
}

const HISTORY = {
  start: () => 'Jam gestartet', rotate: () => 'Neuer Link – alle mussten neu scannen', join: (x) => `${x.who} ist dabei`,
  add: (x) => `${x.who} hat „${x.title}“ angehängt`, next: (x) => `${x.who} hat „${x.title}“ als Nächstes gesetzt`,
  up: (x) => `${x.who} hat „${x.title}“ nach oben geschoben`, down: (x) => `${x.who} hat „${x.title}“ nach unten geschoben`,
  remove: (x) => `${x.who} hat „${x.title}“ gelöscht`, withdraw: (x) => `${x.who} hat „${x.title}“ zurückgezogen`,
  undo: (x) => `${x.who} hat „${x.title}“ zurückgeholt`, skip: (x) => `${x.who} hat „${x.title}“ übersprungen`,
  volume: (x) => `${x.who} hat die Lautstärke auf ${x.value} % gestellt`, block: (x) => `${x.name} ist nicht mehr dabei`,
};

function renderHistory(st) {
  const ul = $('#history');
  ul.textContent = '';
  for (const x of [...(st.history || [])].reverse()) {
    const text = HISTORY[x.kind]?.(x);
    if (!text) continue;
    ul.append(h('li', {}, h('time', {}, new Date(x.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })), text));
  }
}

// ---------- Aktionen ----------

async function act(body, done) {
  try {
    const r = await api('action', body);
    if (done) toast(done);
    return r;
  } catch (e) {
    toast(e.code === 'stale' ? 'Da war jemand schneller – die Liste ist jetzt aktuell.' : e.message);
    return null;
  }
}

function move(e, to) { return act({ type: 'move', entryId: e.id, to, version: S.state.version }); }

async function remove(e) {
  const r = await act({ type: 'remove', entryId: e.id });
  if (r?.undo) toast(e.mine ? `„${e.title}“ zurückgezogen` : `„${e.title}“ gelöscht`, { label: 'Rückgängig', run: () => act({ type: 'undo', undo: r.undo }, 'Wieder drin') });
}

async function add(t, btn) {
  if (btn) btn.disabled = true;
  const r = await act({ type: 'add', trackId: t.id });
  if (btn) { btn.disabled = false; if (r) { btn.textContent = '✓'; btn.classList.add('done'); } }
  if (r) toast(r.state.current?.id && r.state.queue.length === 0 ? `„${t.title}“ läuft jetzt` : `„${t.title}“ angehängt`);
}

// ---------- Suche ----------

function trackRow(t) {
  const btn = h('button', { class: 'icon add', 'aria-label': `${t.title} anhängen` }, '+');
  btn.addEventListener('click', (ev) => { ev.stopPropagation(); add(t, btn); });
  return h('li', { class: 'ritem', onclick: () => add(t, btn) },
    cover(t.cover, 'cover small'),
    h('div', { class: 'qinfo' }, h('div', { class: 'title' }, t.title),
      h('div', { class: 'sub' }, [t.artist, t.album, t.duration ? fmt(t.duration) : null].filter(Boolean).join(' · '))),
    btn);
}

function groupRow(x, kind) {
  return h('li', { class: 'ritem group', onclick: () => openGroup(x, kind) },
    cover(x.cover, kind === 'artist' ? 'cover small round' : 'cover small'),
    h('div', { class: 'qinfo' }, h('div', { class: 'title' }, x.title),
      h('div', { class: 'sub' }, kind === 'artist' ? 'Künstler' : ['Album', x.artist, x.year].filter(Boolean).join(' · '))),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
}

function renderResults() {
  const box = $('#results');
  box.textContent = '';
  const r = S.sub || S.results;
  if (!r) { box.hidden = true; return; }
  box.hidden = false;
  const head = h('div', { class: 'results-head' });
  if (S.sub) head.append(h('button', { class: 'btn small', onclick: () => { S.sub = null; renderResults(); } }, '‹ Zurück'), h('strong', {}, S.sub.title));
  else head.append(h('strong', {}, `Ergebnisse für „${S.lastQuery}“`));
  head.append(h('button', { class: 'btn small ghost', onclick: closeResults }, 'Schließen'));
  box.append(head);
  const section = (title, items, fn) => {
    if (!items?.length) return;
    box.append(h('h3', {}, title), h('ul', { class: 'rlist' }, items.map(fn)));
  };
  section('Alben', r.albums, (x) => groupRow(x, 'album'));
  section('Künstler', r.artists, (x) => groupRow(x, 'artist'));
  section('Songs', r.tracks, trackRow);
  if (!r.tracks?.length && !r.albums?.length && !r.artists?.length) box.append(h('p', { class: 'muted' }, S.sub ? 'Hier gibt es keine Songs.' : 'Nichts gefunden.'));
}

function closeResults() {
  S.results = null; S.sub = null; S.lastQuery = '';
  $('#search').value = '';
  renderResults();
}

async function openGroup(x, kind) {
  try {
    const r = await api(`${kind}?id=${encodeURIComponent(x.id)}`);
    S.sub = { title: x.title, albums: r.albums, artists: [], tracks: r.tracks };
    renderResults();
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { toast(e.message); }
}

async function runSearch(q) {
  q = q.trim();
  if (q.length < 2) { if (!q) closeResults(); return; }
  if (q === S.lastQuery && S.results) return;
  try {
    const r = await api('search?q=' + encodeURIComponent(q));
    if ($('#search').value.trim() !== q) return; // inzwischen weitergetippt
    S.lastQuery = q; S.results = r; S.sub = null;
    renderResults();
  } catch (e) { toast(e.message); }
}

// ---------- Start ----------

$('#name-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = $('#name-input').value.trim();
  if (!name) return;
  try { await api('join', { name }); connect(); } catch (e) { toast(e.message); }
});

$('#search').addEventListener('input', (ev) => {
  clearTimeout(S.searchTimer);
  S.searchTimer = setTimeout(() => runSearch(ev.target.value), 400);
});
$('#search-form').addEventListener('submit', (ev) => { ev.preventDefault(); clearTimeout(S.searchTimer); runSearch($('#search').value); $('#search').blur(); });

const vol = $('#volume');
vol.addEventListener('input', () => {
  S.volumeDragging = true;
  $('#volume-value').textContent = `${vol.value} %`;
  clearTimeout(S.volumeTimer);
  S.volumeTimer = setTimeout(() => act({ type: 'volume', value: Number(vol.value) }), 250);
});
vol.addEventListener('change', () => { S.volumeDragging = false; });

(async function init() {
  try {
    await api('state');
    if (S.state && !S.state.needsName) connect();
  } catch (e) { if (!S.state) showGone('Keine Verbindung', e.offline ? 'Bist du im Heimnetz (WLAN) oder im Tailnet? Dann QR-Code noch einmal scannen.' : e.message); }
}());
