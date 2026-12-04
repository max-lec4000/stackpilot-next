'use strict';
// Couchdeck-Weboberfläche (iPad, Handy, Laptop). Ohne fremde Bibliotheken; alle Texte nur als Text.
(() => {
  const $ = (id) => document.getElementById(id);
  const S = { state: null, tab: localStorage.getItem('cdweb.tab') || 'remote', side: 'queue', queueRev: null, infoFor: null, es: null, device: null };

  // ---------- Hilfen ----------

  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const res = await fetch('/api/' + path, { credentials: 'same-origin', ...opt });
    const data = await res.json().catch(() => ({ ok: false, error: 'Keine Antwort' }));
    if (res.status === 401 && data.code === 'unpaired') { boot(); throw new Error(data.error); }
    if (!data.ok) throw new Error(data.error || 'Fehler');
    return data;
  }
  const cmd = (name, arg) => api('cmd', arg === undefined ? { name } : { name, arg }).then((d) => d.data).catch((e) => { toast(e.message); throw e; });
  let toastTimer = null;
  function toast(text) {
    const t = $('toast'); t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  const fmt = (s) => {
    if (!Number.isFinite(s) || s < 0) return '0:00';
    s = Math.floor(s); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const coverUrl = (ref, s = 300) => `/cover?ref=${encodeURIComponent(ref)}&s=${s}`;
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  }

  // ---------- Koppeln ----------

  const pairToken = (location.pathname.match(/^\/k\/([A-Za-z0-9_-]{8,64})$/) || [])[1] || null;

  async function boot() {
    let me;
    try { me = await api('me' + (pairToken ? '?t=' + encodeURIComponent(pairToken) : '')); } catch (e) { show('screen-pair'); $('pair-error').textContent = e.message; $('pair-error').hidden = false; return; }
    S.paired = !!me.paired; S.rights = new Set(me.rights || []); S.device = me.name;
    if (me.paired) { if (pairToken) history.replaceState(null, '', '/'); return startApp(); }
    if (pairToken || S.wantPair || !S.rights.size) { S.me = me; return showPair(me); }
    return startApp(); // ohne Koppeln erlaubt (Einstellung am Fernseher)
  }

  function showPair(me = {}) {
    S.es?.close(); S.es = null;
    $('tabs').hidden = true;
    show('screen-pair');
    const viaLink = pairToken && me.linkValid;
    $('code-input').hidden = $('code-label').hidden = !!viaLink;
    $('pair-hint').textContent = viaLink ? 'Fast fertig: gib diesem Gerät einen Namen.'
      : (pairToken && me.linkValid === false) ? 'Der Koppel-Link ist abgelaufen. Am Fernseher neu koppeln oder den Code eingeben.'
        : 'Am Fernseher: Menü → Weboberfläche → Gerät koppeln. Dann den Code hier eingeben.';
    if (!$('name-input').value) $('name-input').value = /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : '';
    $('pair-skip').hidden = !S.rights?.size;
    (viaLink ? $('name-input') : $('code-input')).focus();
  }
  $('pair-skip').addEventListener('click', () => { S.wantPair = false; if (pairToken) history.replaceState(null, '', '/'); startApp(); });

  $('pair-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('pair-error').hidden = true;
    const viaLink = !$('code-input').hidden ? null : pairToken;
    try {
      const r = await api('pair', viaLink ? { token: viaLink, name: $('name-input').value } : { code: $('code-input').value.trim(), name: $('name-input').value });
      S.wantPair = false;
      history.replaceState(null, '', '/');
      boot();
    } catch (e) { $('pair-error').textContent = e.message; $('pair-error').hidden = false; }
  });

  // ---------- App ----------

  const TAB_RIGHT = { remote: 'remote', now: 'player', browse: ['browse', 'music'], send: 'send', status: 'status' };
  const canTab = (t) => [].concat(TAB_RIGHT[t] || []).some((r) => S.rights?.has(r));
  function startApp() {
    $('tabs').hidden = false;
    for (const b of document.querySelectorAll('.tab')) b.hidden = !canTab(b.dataset.tab);
    $('show-ctl').dataset.allowed = S.rights.has('remote') ? '1' : '';
    setTab(S.tab);
    connect();
  }

  function setTab(tab) {
    const tabs = ['remote', 'now', 'browse', 'send', 'status'].filter(canTab);
    S.tab = tabs.includes(tab) ? tab : tabs[0] || 'send';
    localStorage.setItem('cdweb.tab', S.tab);
    for (const b of document.querySelectorAll('.tab')) b.toggleAttribute('aria-current', b.dataset.tab === S.tab);
    show('screen-' + S.tab);
    if (S.tab === 'now') { S.queueRev = null; render(); }
    if (S.tab === 'status') loadStatus();
    if (S.tab === 'send') loadSent();
    if (S.tab === 'browse') loadBrowse();
  }
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => setTab(b.dataset.tab));

  function connect() {
    S.es?.close();
    const es = new EventSource('/api/events');
    S.es = es;
    es.addEventListener('state', (ev) => { S.state = JSON.parse(ev.data); $('conn').className = 'conn on'; render(); });
    es.addEventListener('unpaired', () => { es.close(); S.es = null; toast('Dieses Gerät wurde am Fernseher entfernt.'); boot(); });
    es.addEventListener('rights', () => { es.close(); S.es = null; boot(); }); // Einstellung „ohne Koppeln“ geändert
    es.onerror = () => {
      $('conn').className = 'conn off';
      if (es.readyState === EventSource.CLOSED) setTimeout(() => { if (S.es === es) boot(); }, 1500);
    };
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.es && S.es.readyState === EventSource.CLOSED) connect(); });

  // ---------- Fernbedienung ----------

  const press = (action) => api('input', { action }).catch((e) => toast(e.message));
  for (const b of document.querySelectorAll('[data-key]')) b.addEventListener('click', () => press(b.dataset.key));
  for (const b of document.querySelectorAll('[data-ctl]')) b.addEventListener('click', () => cmd('control', { cmd: b.dataset.ctl }).catch(() => {}));

  $('pad-toggle').addEventListener('click', () => {
    const dpad = $('dpad').hidden;
    $('dpad').hidden = !dpad; $('touchpad').hidden = dpad;
    $('pad-toggle').textContent = dpad ? 'Touchpad' : 'Steuerkreuz';
    localStorage.setItem('cdweb.dpad', dpad ? '1' : '');
  });
  if (localStorage.getItem('cdweb.dpad')) { $('dpad').hidden = false; $('touchpad').hidden = true; $('pad-toggle').textContent = 'Touchpad'; }

  // Touchpad: wischen = Richtung (lange Wischer = mehrere Schritte), tippen = OK, zwei Finger tippen = Zurück
  (() => {
    const pad = $('touchpad');
    const STEP = 46;
    let start = null; let moved = false; let fingers = 0; let t0 = 0;
    const flash = (dir) => { pad.dataset.dir = dir; clearTimeout(pad._t); pad._t = setTimeout(() => { delete pad.dataset.dir; }, 140); };
    pad.addEventListener('touchstart', (e) => { fingers = Math.max(fingers, e.touches.length); }, { passive: true });
    pad.addEventListener('pointerdown', (e) => {
      if (e.isPrimary === false) return;
      pad.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY }; moved = false; t0 = Date.now();
      if (e.pointerType !== 'touch') fingers = 1;
    });
    pad.addEventListener('pointermove', (e) => {
      if (!start || e.isPrimary === false) return;
      const dx = e.clientX - start.x; const dy = e.clientY - start.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < STEP) return;
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      press(dir); flash(dir);
      start = { x: e.clientX, y: e.clientY }; moved = true;
    });
    const end = (e) => {
      if (!start || e.isPrimary === false) return;
      const tap = !moved && Date.now() - t0 < 450;
      start = null;
      if (tap) { const a = fingers >= 2 ? 'back' : 'select'; press(a); flash(a); }
      fingers = 0;
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', () => { start = null; fingers = 0; });
  })();

  // Tastatur am Laptop: Pfeile, Enter, Esc/Backspace
  document.addEventListener('keydown', (e) => {
    if (S.tab !== 'remote' || !$('text-sheet').hidden || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'select', Escape: 'back', Backspace: 'back' };
    if (map[e.key]) { e.preventDefault(); press(map[e.key]); }
  });

  // ---------- Texteingabe ----------

  let textTimer = null; let sheetManual = false; let lastSent = null;
  function openSheet(manual) {
    sheetManual = manual;
    const t = S.state?.text || {};
    $('text-label').textContent = t.open ? (t.label || 'Eingabe am Fernseher') : 'Kein Textfeld am Fernseher offen';
    $('text-note').textContent = t.open ? (t.secret ? 'Geheimes Feld: die Eingabe wird am Fernseher nur als Punkte gezeigt.' : 'Der Text erscheint direkt am Fernseher. ⏎ bestätigt.')
      : 'Öffne am Fernseher eine Suche oder ein Textfeld – dann geht es hier los.';
    const inp = $('text-input');
    inp.type = t.secret ? 'password' : 'text';
    inp.disabled = !t.open;
    if ($('text-sheet').hidden) { inp.value = t.secret ? '' : (t.value || ''); lastSent = inp.value; }
    $('text-sheet').hidden = false;
    if (t.open) inp.focus();
  }
  function closeSheet() { $('text-sheet').hidden = true; $('text-input').blur(); sheetManual = false; }
  function sendText(submit = false) {
    const value = $('text-input').value;
    if (!submit && value === lastSent) return;
    lastSent = value;
    api('text', { value, submit }).catch((e) => toast(e.message));
  }
  $('text-input').addEventListener('input', () => { clearTimeout(textTimer); textTimer = setTimeout(() => sendText(false), 180); });
  $('text-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(textTimer); sendText(true); closeSheet(); } });
  $('text-close').addEventListener('click', () => { clearTimeout(textTimer); sendText(false); closeSheet(); });
  $('text-open').addEventListener('click', () => openSheet(true));

  // ---------- Darstellung ----------

  function render() {
    const st = S.state;
    if (!st) return;
    // Textfeld am TV geöffnet → Eingabe anbieten (einmal je Öffnen)
    const tOpen = !!st.text?.open;
    if (tOpen && !S.textWasOpen && S.tab === 'remote') openSheet(false);
    if (!tOpen && S.textWasOpen && !$('text-sheet').hidden && !sheetManual) closeSheet();
    else if (!$('text-sheet').hidden) { $('text-input').disabled = !tOpen; }
    S.textWasOpen = tOpen;

    const now = st.now;
    // Mini-Leiste auf der Fernbedienung
    $('mini').hidden = !now;
    if (now) {
      $('mini-title').textContent = now.title || '';
      $('mini-sub').textContent = [now.artist, now.paused ? 'pausiert' : null].filter(Boolean).join(' · ');
      setCover($('mini-cover'), now.cover, 120);
    }
    if (S.tab === 'now') renderNow(st);
    renderShow(st);
    const sentKey = `${st.sent?.count}|${st.sent?.last}`;
    if (S.tab === 'send' && sentKey !== S.sentKey) loadSent();
    S.sentKey = sentKey;
  }

  function setCover(img, ref, size) {
    if (!ref) { img.hidden = true; img.removeAttribute('src'); return false; }
    const src = coverUrl(ref, size);
    if (img.getAttribute('src') !== src) img.src = src;
    img.hidden = false;
    return true;
  }

  function renderNow(st) {
    const now = st.now;
    $('now-empty').hidden = !!now; $('now').hidden = !now;
    if (!now) return;
    const has = setCover($('now-cover'), now.cover, 600);
    $('now-cover-none').hidden = has;
    $('now-cover-none').textContent = now.music ? '♪' : '🎞';
    $('now-source').textContent = { navidrome: 'Musik', jellyfin: now.music ? 'Musik' : 'Film / Serie', youtube: 'YouTube' }[now.source] || '';
    $('now-title').textContent = now.title || '';
    $('now-sub').textContent = [now.artist, now.album].filter(Boolean).join(' · ');
    $('now-play').textContent = now.paused ? '▶' : '⏸';
    const pct = now.duration ? Math.min(100, (now.pos / now.duration) * 100) : 0;
    $('seek-fill').style.width = pct + '%';
    $('t-pos').textContent = fmt(now.pos); $('t-dur').textContent = fmt(now.duration);
    const v = st.volume || {};
    // Beim Ziehen (iPad: Regler bekommt keinen Fokus) nicht vom Live-Zustand zurücksetzen lassen
    const dragging = Date.now() - (S.volTouched || 0) < 1500;
    if (!dragging && Number.isFinite(v.volume)) $('vol').value = v.volume;
    if (!dragging) $('vol-val').textContent = v.mute ? 'stumm' : Number.isFinite(v.volume) ? v.volume + ' %' : '';
    const q = st.queue || {};
    $('music-toggles').hidden = !now.music;
    $('shuffle').toggleAttribute('aria-pressed', !!q.shuffle);
    $('shuffle').classList.toggle('on', !!q.shuffle);
    $('repeat').textContent = '🔁 Wiederholen: ' + ({ off: 'aus', one: 'Titel', all: 'alles', radio: 'offen gemischt' }[q.repeat] || 'aus');
    $('repeat').classList.toggle('on', q.repeat && q.repeat !== 'off');
    document.querySelector('.side-tabs').hidden = !now.music;
    $('info').hidden = now.music;
    if (!now.music) {
      $('queue').hidden = true; $('lyrics').hidden = true;
      if (S.infoFor !== now.itemId) loadVideoInfo(now.itemId);
    } else {
      $('queue').hidden = S.side !== 'queue'; $('lyrics').hidden = S.side !== 'lyrics';
    }
    if (now.music) {
      const rev = `${q.index}|${q.count}|${q.queued}|${q.shuffle}|${q.repeat}|${now.itemId}`;
      if (rev !== S.queueRev) { S.queueRev = rev; loadQueue(); }
      if (S.side === 'lyrics' && S.infoFor !== now.itemId) loadInfo(now.itemId);
      highlightLyric(now.pos);
    }
  }

  // Spulen per Tippen auf die Zeitleiste
  $('seek').addEventListener('click', (e) => {
    const now = S.state?.now; if (!now?.duration) return;
    const r = $('seek').getBoundingClientRect();
    const to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * now.duration;
    cmd('seek', { to: Math.round(to), target: now.front }).catch(() => {});
  });

  let volTimer = null;
  $('vol').addEventListener('input', () => {
    clearTimeout(volTimer);
    S.volTouched = Date.now();
    const value = Number($('vol').value);
    $('vol-val').textContent = value + ' %';
    volTimer = setTimeout(() => { S.volTouched = Date.now(); cmd('volume', value).catch(() => {}); }, 120);
  });
  $('shuffle').addEventListener('click', () => cmd('shuffle', !S.state?.queue?.shuffle).catch(() => {}));
  const REPEAT_NEXT = { off: 'all', all: 'one', one: 'radio', radio: 'off' };
  $('repeat').addEventListener('click', () => cmd('repeat', REPEAT_NEXT[S.state?.queue?.repeat || 'off'] || 'off').catch(() => {}));
  $('stop').addEventListener('click', () => cmd('control', { cmd: 'stop', target: S.state?.now?.front }).catch(() => {}));

  for (const b of document.querySelectorAll('.side-tab')) {
    b.addEventListener('click', () => {
      S.side = b.dataset.side;
      for (const x of document.querySelectorAll('.side-tab')) x.toggleAttribute('aria-current', x === b);
      $('queue').hidden = S.side !== 'queue';
      $('lyrics').hidden = S.side !== 'lyrics';
      if (S.side === 'lyrics') { S.infoFor = null; render(); }
    });
  }

  async function loadQueue() {
    let q;
    try { q = await cmd('queue'); } catch { return; }
    const list = $('queue');
    list.textContent = '';
    for (const it of q.items) {
      if (it.i < q.index) continue;
      const li = el('li', 'qrow' + (it.i === q.index ? ' current' : '') + (it.queued ? ' queued' : ''));
      const img = el('img', 'qcover'); img.alt = ''; img.loading = 'lazy';
      if (it.cover) img.src = coverUrl(it.cover, 120); else img.hidden = true;
      const txt = el('div', 'qtext'); txt.append(el('b', null, it.title || '…'), el('span', 'muted', it.artist || ''));
      const dur = el('span', 'muted small', it.duration ? fmt(it.duration) : '');
      li.append(img, txt, dur);
      if (it.i !== q.index) {
        const rm = el('button', 'qrm', '✕'); rm.setAttribute('aria-label', 'Entfernen');
        rm.addEventListener('click', (e) => { e.stopPropagation(); cmd('queue-remove', it.i).then(() => { S.queueRev = null; }).catch(() => {}); });
        li.append(rm);
        li.addEventListener('click', () => cmd('queue-jump', it.i).catch(() => {}));
      }
      list.append(li);
      if (list.children.length >= 80) break;
    }
    if (!list.children.length) list.append(el('li', 'muted', 'Die Warteschlange ist leer.'));
  }

  let lyricLines = [];
  async function loadInfo(itemId) {
    S.infoFor = itemId;
    const box = $('lyrics'); box.textContent = '…'; lyricLines = [];
    let info;
    try { info = await cmd('info'); } catch { box.textContent = 'Liedtext konnte nicht geladen werden.'; return; }
    if (S.infoFor !== itemId) return;
    box.textContent = '';
    const l = info?.lyrics;
    if (!l?.lines?.length) { box.append(el('p', 'muted', l?.instrumental ? 'Instrumental.' : 'Kein Liedtext gefunden.')); return; }
    for (const line of l.lines) {
      const p = el('p', 'lline', line.text || ' ');
      if (l.synced && Number.isFinite(line.at)) p.dataset.at = line.at;
      box.append(p);
      lyricLines.push(p);
    }
    if (l.source) box.append(el('p', 'muted small', 'Quelle: ' + l.source));
    // Zustand kann während des Ladens gekommen sein (pausiert: kein weiterer) → gleich markieren
    S.lastLyric = null;
    highlightLyric(S.state?.now?.pos);
  }
  async function loadVideoInfo(itemId) {
    S.infoFor = itemId;
    const box = $('info'); box.textContent = '';
    if (!itemId) return;
    let info;
    try { info = await cmd('info'); } catch { return; }
    if (S.infoFor !== itemId || !info) return;
    if (info.series) box.append(el('div', 'muted small', info.series));
    if (info.year) box.append(el('div', 'muted small', String(info.year)));
    if (info.overview) box.append(el('p', 'overview', info.overview));
    if (info.people?.length) {
      box.append(el('h3', null, 'Darsteller'));
      const ul = el('ul', 'plain people');
      for (const p of info.people) { const li = el('li'); li.append(el('b', null, p.name), el('span', 'muted', p.role ? ' – ' + p.role : '')); ul.append(li); }
      box.append(ul);
    }
  }

  function highlightLyric(pos) {
    if (S.side !== 'lyrics' || !lyricLines.length || !lyricLines[0].dataset.at) return;
    let cur = null;
    for (const p of lyricLines) { if (Number(p.dataset.at) <= pos + 0.3) cur = p; else break; }
    for (const p of lyricLines) p.classList.toggle('on', p === cur);
    if (cur && cur !== S.lastLyric) { S.lastLyric = cur; cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }

  // ---------- Status ----------

  async function loadStatus() {
    $('st-device').textContent = S.paired ? `Gekoppelt als „${S.device}“.` : `Nicht gekoppelt (${S.device}). Ohne Koppeln geht, was am Fernseher erlaubt ist.`;
    $('unpair').hidden = !S.paired; $('pair-start').hidden = S.paired;
    let st;
    try { st = await cmd('status'); } catch { return; }
    const s = st.storage;
    $('st-storage').textContent = s?.free != null ? `${gb(s.free)} frei${s.total ? ' von ' + gb(s.total) : ''}` : 'unbekannt';
    const ul = $('st-services'); ul.textContent = '';
    for (const x of st.services || []) {
      const li = el('li', x.up ? 'up' : 'down');
      li.append(el('span', 'dot'), el('span', null, x.name), el('span', 'muted small', x.up ? `${x.ms} ms` : x.error || 'aus'));
      ul.append(li);
    }
  }
  const gb = (b) => (b >= 1e12 ? (b / 1e12).toFixed(1).replace('.', ',') + ' TB' : Math.round(b / 1e9) + ' GB');

  $('unpair').addEventListener('click', async () => {
    if (!confirm('Dieses Gerät entkoppeln? Danach muss es am Fernseher neu gekoppelt werden.')) return;
    await api('unpair', {}).catch(() => {});
    S.es?.close(); S.es = null;
    boot();
  });
  $('pair-start').addEventListener('click', () => { S.es?.close(); S.es = null; S.wantPair = true; showPair(S.me || {}); });

  // ---------- Schicken ----------

  const sendShow = () => $('send-show').checked;
  $('send-pick').addEventListener('click', () => $('send-files').click());
  $('send-files').addEventListener('change', async () => {
    const files = [...$('send-files').files];
    $('send-files').value = '';
    let first = true;
    for (const f of files) {
      const ok = await upload(f, f.name, f.type, sendShow() && first);
      if (ok) first = false;
    }
  });
  $('send-text-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = $('send-text').value.trim();
    if (!v) return;
    if (await upload(new Blob([v], { type: 'text/plain;charset=utf-8' }), v.length > 40 ? v.slice(0, 40) + '…' : v, 'text/plain;charset=utf-8', sendShow())) $('send-text').value = '';
  });

  /** Eine Datei bzw. einen Text schicken (XHR wegen Fortschritt). */
  function upload(body, name, type, showIt) {
    const li = el('li', null); const label = el('span', null, name); const st = el('span', 'muted small', '0 %');
    li.append(label, st); $('send-progress').prepend(li);
    while ($('send-progress').children.length > 8) $('send-progress').lastChild.remove();
    return new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open('POST', '/api/send');
      x.setRequestHeader('Content-Type', type || 'application/octet-stream');
      x.setRequestHeader('X-Name', encodeURIComponent(name || ''));
      x.setRequestHeader('X-Show', showIt ? '1' : '0');
      x.upload.onprogress = (e) => { if (e.lengthComputable) st.textContent = Math.round((e.loaded / e.total) * 100) + ' %'; };
      x.onload = () => {
        let d = null; try { d = JSON.parse(x.responseText); } catch { /* leer */ }
        if (x.status === 401 && d?.code === 'unpaired') { boot(); resolve(false); return; }
        if (!d?.ok) { li.className = 'bad'; st.textContent = d?.error || `Fehler ${x.status}`; resolve(false); return; }
        li.className = 'good'; st.textContent = d.shown ? '✓ am Fernseher' : '✓ ' + (d.note || 'geschickt');
        loadSent(); resolve(true);
      };
      x.onerror = () => { li.className = 'bad'; st.textContent = 'Verbindung abgebrochen'; resolve(false); };
      x.send(body);
    });
  }

  const daysLeft = (it) => Math.max(0, Math.ceil((it.expires - Date.now()) / 86400000));
  const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 2 ? 'gerade eben' : m < 60 ? `vor ${m} min` : m < 2880 ? `vor ${Math.round(m / 60)} h` : `vor ${Math.round(m / 1440)} Tagen`; };
  const ICON = { pdf: '📄', image: '🖼', link: '🔗', text: '📝' };
  let sentLoading = false;
  async function loadSent() {
    if (sentLoading) return; sentLoading = true;
    try {
      const { items } = await api('sent');
      const ul = $('sent-list'); ul.textContent = '';
      $('sent-empty').hidden = items.length > 0;
      for (const it of items) {
        const li = el('li', 'sent-item');
        if (it.thumb) { const im = el('img', 'sent-thumb'); im.alt = ''; im.loading = 'lazy'; im.src = `/sent/${it.id}/thumb`; li.append(im); } else li.append(el('span', 'sent-thumb icon', ICON[it.kind] || '📥'));
        const txt = el('div', 'sent-text');
        txt.append(el('b', null, it.name), el('span', 'muted small', [it.kind === 'pdf' && it.pages ? `${it.pages} S.` : null, it.from, ago(it.at), `noch ${daysLeft(it)} ${daysLeft(it) === 1 ? 'Tag' : 'Tage'}`].filter(Boolean).join(' · ')));
        const showB = el('button', 'pill', 'Zeigen'); showB.addEventListener('click', () => cmd('sent-show', it.id).then(() => toast('Am Fernseher')).catch(() => {}));
        const del = el('button', 'pill subtle', '✕'); del.setAttribute('aria-label', 'Löschen');
        del.addEventListener('click', () => { if (confirm(`„${it.name}“ löschen?`)) cmd('sent-remove', it.id).then(loadSent).catch(() => {}); });
        li.append(txt, showB);
        if (S.rights.has('manage')) li.append(del);
        ul.append(li);
      }
    } catch { /* Meldung kam schon */ } finally { sentLoading = false; }
  }

  function renderShow(st) {
    const sh = st.show || {};
    $('show-ctl').hidden = !sh.open || !['pdf', 'image'].includes(sh.kind) || !$('show-ctl').dataset.allowed;
    if ($('show-ctl').hidden) return;
    $('show-what').textContent = [sh.name, sh.kind === 'pdf' && sh.pages ? `Seite ${sh.page} / ${sh.pages}` : null, sh.zoom > 1.01 ? `${Math.round(sh.zoom * 100)} %` : null, sh.slideshow ? 'Diashow' : null].filter(Boolean).join(' · ');
    $('show-select').textContent = sh.kind === 'pdf' ? 'Seitenbreite' : (sh.slideshow ? 'Diashow aus' : 'Diashow');
  }

  // Kurzbefehl fürs Teilen-Menü: Adresse zum Kopieren (kein Schlüssel nötig, Schicken ist ohne Koppeln erlaubt)
  $('sc-url').value = location.origin + '/api/send';
  $('sc-url-later').value = location.origin + '/api/send?merken=1';
  for (const id of ['sc-url', 'sc-url-later']) $(id).addEventListener('focus', () => { $(id).select(); try { if (document.execCommand('copy')) toast('Adresse kopiert'); } catch { /* manuell kopieren */ } });

  // ---------- Stöbern (W2) ----------

  const BR = { scope: 'all', q: '', seq: 0, home: null, stack: [] };
  const imgSrc = (x, s = 300) => (!x ? null : /^https:\/\//.test(x) ? x : coverUrl(x, s));
  const SEERR_LABEL = { 2: 'Angefragt', 3: 'In Bearbeitung', 4: 'Teilweise da', 5: 'In der Mediathek' };
  const REQ_LABEL = { 1: 'wartet auf Freigabe', 2: 'freigegeben', 3: 'abgelehnt', 4: 'fehlgeschlagen', 5: 'erledigt' };
  const WISH_LABEL = { have: 'Schon da', partial: 'Teilweise da', 'partial-off': 'Teilweise da', missing: 'Wird gesucht', searching: 'Wird gesucht', off: 'In Lidarr, nicht gesucht', loading: 'Lädt herunter', gone: 'Nicht mehr in Lidarr' };
  const canBrowse = () => S.rights?.has('browse');

  function img(src, cls, fallback) {
    if (src) { const i = el('img', cls); i.alt = ''; i.loading = 'lazy'; i.decoding = 'async'; i.src = src; i.addEventListener('error', () => { i.replaceWith(el('div', cls + ' none', fallback)); }); return i; }
    return el('div', cls + ' none', fallback);
  }
  const BR_ICON = { jf: '🎞', music: '♪', yt: '▶', seerr: '＋', lidarr: '💿' };

  function tile(it, { wide = false, push = false } = {}) {
    const b = el('button', 'tile' + (wide || it.type === 'yt' || it.kind === 'episode' ? ' wide' : '') + (it.type === 'music' ? ' square' : ''));
    const box = el('div', 'tile-img');
    box.append(img(imgSrc(it.image, wide ? 480 : 300), 'tile-pic', BR_ICON[it.type] || '•'));
    const badge = it.type === 'seerr' ? SEERR_LABEL[it.status] : it.type === 'lidarr' ? WISH_LABEL[it.state] : it.later ? '📌' : null;
    if (badge) box.append(el('span', 'tile-badge', badge));
    if (it.progress > 0 && it.progress < 1) { const p = el('div', 'tile-prog'); const f = el('div'); f.style.width = Math.round(it.progress * 100) + '%'; p.append(f); box.append(p); }
    if (it.duration && it.type === 'yt') box.append(el('span', 'tile-dur', fmt(it.duration)));
    b.append(box, el('b', null, it.title || '–'), el('span', 'muted', it.sub || ''));
    b.addEventListener('click', () => openBrSheet(it, { push }));
    return b;
  }

  function trackRow(t, { album = null } = {}) {
    const li = el('li', 'qrow');
    const text = el('button', 'qtext'); text.append(el('b', null, t.title), el('span', 'muted', t.sub || ''));
    text.addEventListener('click', () => act({ ...t, albumId: t.albumId || album }, 'play'));
    const add = el('button', 'qrm', '＋'); add.title = 'Zur Warteschlange'; add.setAttribute('aria-label', `„${t.title}“ zur Warteschlange`);
    add.addEventListener('click', () => act(t, 'queue'));
    li.append(text, add);
    return li;
  }

  function section(title, items, opts = {}) {
    if (!items?.length) return null;
    const s = el('section', 'br-sec');
    s.append(el('h3', null, title));
    if (opts.tracks) { const ul = el('ul', 'queue br-tracks'); for (const t of items) ul.append(trackRow(t)); s.append(ul); return s; }
    const row = el('div', 'br-row' + (opts.grid ? ' grid' : ''));
    for (const it of items) row.append(tile(it, opts));
    s.append(row);
    return s;
  }

  function hint(text) { return el('p', 'muted br-hint', text); }

  async function loadBrowse() {
    for (const c of document.querySelectorAll('#br-scopes .chip')) {
      const sc = c.dataset.scope;
      c.hidden = !canBrowse() && sc !== 'music';
      c.toggleAttribute('aria-pressed', sc === BR.scope);
    }
    if (!canBrowse() && BR.scope !== 'music') BR.scope = 'music';
    $('br-q').placeholder = { all: 'Filme, Serien, Musik …', video: 'Film oder Serie', music: 'Album, Künstler, Titel', youtube: 'Auf YouTube suchen', lidarr: 'Album oder Künstler (MusicBrainz)' }[BR.scope];
    if (BR.q) return runSearch();
    const body = $('br-body');
    const my = ++BR.seq;
    if (!body.childElementCount) body.append(el('div', 'spinner'));
    let h;
    try { h = await cmd('browse-home'); } catch { return; }
    if (my !== BR.seq) return;
    BR.home = h;
    for (const c of document.querySelectorAll('#br-scopes .chip')) {
      if (c.dataset.scope === 'youtube' && !h.youtube) c.hidden = true;
      if (c.dataset.scope === 'lidarr' && !h.lidarr) c.hidden = true;
    }
    body.textContent = '';
    if (!canBrowse()) { body.append(hint('Ohne Koppeln ist hier nur Musik freigegeben: suchen, abspielen und zur Warteschlange.')); return; }
    const later = [...(h.later || []), ...(h.ytLater || [])];
    const parts = [
      section('Weiterschauen', h.resume, { wide: true }),
      section('📌 Später am TV', later),
      section('Meine Anfragen (Seerr)', (h.requests || []).map((r) => ({ ...r, sub: [r.sub, REQ_LABEL[r.requestStatus]].filter(Boolean).join(' · ') }))),
      section('Meine Musikwünsche', h.wishes),
    ].filter(Boolean);
    if (!parts.length) parts.push(hint('Suche oben nach Filmen, Serien oder Musik. Mit 📌 merkst du etwas für später am Fernseher.'));
    body.append(...parts);
  }

  async function runSearch() {
    const q = BR.q;
    const body = $('br-body');
    const my = ++BR.seq;
    body.textContent = ''; body.append(el('div', 'spinner'));
    let r;
    try { r = await cmd('browse-search', { q, scope: BR.scope }); } catch { body.textContent = ''; return; }
    if (my !== BR.seq) return;
    body.textContent = '';
    const m = r.music || {};
    const parts = [
      section('Filme & Serien', r.video, { grid: true }),
      section('Künstler', m.artists),
      section('Alben', m.albums, { grid: true }),
      section('Titel', m.tracks, { tracks: true }),
      section('Nicht in der Mediathek – anfragen (Seerr)', r.seerr, { grid: true }),
      section('YouTube', r.youtube, { grid: true }),
      section('Album wünschen (Lidarr)', r.lidarr, { grid: true }),
    ].filter(Boolean);
    for (const e of [r.videoError, r.musicError, r.seerrError, r.youtubeError, r.lidarrError].filter(Boolean)) parts.push(el('p', 'error small', e));
    if (!parts.length) parts.push(hint(BR.scope === 'all' && canBrowse() ? 'Nichts gefunden. Oben „YouTube“ oder „Album wünschen“ wählen, um dort zu suchen.' : 'Nichts gefunden.'));
    if (BR.scope === 'music' && canBrowse() && BR.home?.lidarr) {
      const more = el('button', 'pill', 'Nicht dabei? Album wünschen (Lidarr) …');
      more.addEventListener('click', () => setScope('lidarr', true));
      parts.push(more);
    }
    body.append(...parts);
  }

  function setScope(sc, search = false) {
    BR.scope = sc;
    for (const c of document.querySelectorAll('#br-scopes .chip')) c.toggleAttribute('aria-pressed', c.dataset.scope === sc);
    $('br-q').placeholder = { all: 'Filme, Serien, Musik …', video: 'Film oder Serie', music: 'Album, Künstler, Titel', youtube: 'Auf YouTube suchen', lidarr: 'Album oder Künstler (MusicBrainz)' }[sc];
    // YouTube und Lidarr nur auf ausdrücklichen Wunsch (Taste „Suchen“), die übrigen gleich
    if (BR.q && (search || !['youtube', 'lidarr'].includes(sc))) runSearch();
    else if (!BR.q) loadBrowse();
    else { $('br-body').textContent = ''; $('br-body').append(hint('„Suchen“ tippen, um ' + (sc === 'youtube' ? 'auf YouTube' : 'bei MusicBrainz (Lidarr)') + ' zu suchen.')); }
  }
  for (const c of document.querySelectorAll('#br-scopes .chip')) c.addEventListener('click', () => setScope(c.dataset.scope));

  let brTimer = null;
  $('br-q').addEventListener('input', () => {
    clearTimeout(brTimer);
    const v = $('br-q').value.trim();
    if (!v) { BR.q = ''; loadBrowse(); return; }
    if (['youtube', 'lidarr'].includes(BR.scope) || v.length < 2) return;
    brTimer = setTimeout(() => { BR.q = v; runSearch(); }, 450);
  });
  $('br-form').addEventListener('submit', (ev) => {
    ev.preventDefault(); clearTimeout(brTimer);
    BR.q = $('br-q').value.trim();
    if (BR.q.length >= 2) { $('br-q').blur(); runSearch(); } else if (!BR.q) loadBrowse();
  });

  // Blatt mit Details und Aktionen
  async function act(it, action, extra = {}) {
    try {
      const r = await cmd('browse-act', { type: it.type, id: it.id, kind: it.kind, ...(it.albumId ? { albumId: it.albumId } : {}), action, ...extra });
      if (r?.note) toast(r.note);
      return r;
    } catch { return null; }
  }

  function openBrSheet(it, { push = false } = {}) {
    if (push && BR.current) BR.stack.push(BR.current); else if (!push) BR.stack = [];
    BR.current = it;
    $('br-back').hidden = !BR.stack.length;
    $('br-sheet').hidden = false;
    renderBrSheet(it);
  }
  function closeBrSheet() { $('br-sheet').hidden = true; BR.stack = []; BR.current = null; }
  $('br-close').addEventListener('click', closeBrSheet);
  $('br-back').addEventListener('click', () => { const prev = BR.stack.pop(); if (prev) { BR.current = prev; $('br-back').hidden = !BR.stack.length; renderBrSheet(prev); } });
  $('br-sheet').addEventListener('click', (ev) => { if (ev.target === $('br-sheet')) closeBrSheet(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('br-sheet').hidden) closeBrSheet(); });

  function button(label, fn, cls = 'pill') { const b = el('button', cls, label); b.addEventListener('click', fn); return b; }

  async function renderBrSheet(it) {
    const box = $('br-detail');
    BR.sheetSeq = (BR.sheetSeq || 0) + 1; const my = BR.sheetSeq;
    box.textContent = '';
    const head = el('div', 'br-head');
    head.append(img(imgSrc(it.image, 600), 'br-pic' + (it.type === 'yt' || it.kind === 'episode' ? ' wide' : it.type === 'music' ? ' square' : ''), BR_ICON[it.type] || '•'));
    const txt = el('div', 'br-txt');
    const title = el('h2', null, it.title); title.id = 'br-title';
    txt.append(title, el('p', 'muted', it.sub || ''));
    const actions = el('div', 'br-actions');
    const more = el('div', 'br-more');
    txt.append(actions);
    head.append(txt);
    box.append(head, more);
    if (it.type === 'lidarr') {
      if (it.state) txt.insertBefore(el('p', 'br-state', WISH_LABEL[it.state] || ''), actions);
      if (it.state !== 'have') actions.append(button('＋ Album wünschen', async () => { const r = await act(it, 'want'); if (r) { it.state = r.state; renderBrSheet(it); } }, 'pill primary-pill'));
      return;
    }
    actions.append(el('span', 'spinner small'));
    let d = {};
    try { d = await cmd('browse-detail', { type: it.type, id: it.id, kind: it.kind }) || {}; } catch { /* nur Grundangaben */ }
    if (my !== BR.sheetSeq) return;
    actions.textContent = '';
    const x = { ...it, ...d };
    if (x.type === 'jf') {
      const meta = [x.year, x.runtime ? `${x.runtime} min` : null, (x.genres || []).join(', ') || null, x.rating ? `★ ${x.rating}` : null].filter(Boolean).join(' · ');
      if (meta) txt.insertBefore(el('p', 'muted small', meta), actions);
      if (['movie', 'episode'].includes(x.kind)) {
        if (x.resume > 0) {
          actions.append(button(`▶ Fortsetzen (${fmt(x.resume)})`, () => act(x, 'play'), 'pill primary-pill'), button('↺ Von vorn', () => act(x, 'restart')));
        } else actions.append(button('▶ Am TV abspielen', () => act(x, 'play'), 'pill primary-pill'));
      } else if (x.kind === 'series') {
        actions.append(button(x.next ? `▶ Weiterschauen: ${x.next.sub?.split(' · ').pop() || ''} ${x.next.title}` : '▶ Abspielen', () => act(x, 'play'), 'pill primary-pill'));
      }
      actions.append(button('📺 Am TV öffnen', () => act(x, 'open')));
      if (['movie', 'episode', 'series'].includes(x.kind)) {
        const lb = button(x.later ? '📌 Gemerkt' : '📌 Später am TV', async () => { const r = await act(x, 'later'); if (r) { x.later = r.later; lb.textContent = r.later ? '📌 Gemerkt' : '📌 Später am TV'; } });
        actions.append(lb);
      }
      if (x.overview) more.append(el('p', 'br-overview', x.overview));
    } else if (x.type === 'music') {
      if (x.kind === 'artist') {
        actions.append(button('▶ Zufällig abspielen', () => act(x, 'play'), 'pill primary-pill'));
        const a = section('Alben', x.albums, { grid: true, push: true }); // Album im selben Blatt, mit „Zurück“
        if (a) more.append(a);
        const s = section('Beliebte Titel', x.tracks, { tracks: true }); if (s) more.append(s);
      } else {
        actions.append(button('▶ Abspielen', () => act(x, 'play'), 'pill primary-pill'), button('Als Nächstes', () => act(x, 'next')), button('Zur Warteschlange', () => act(x, 'queue')));
        if (x.kind === 'album' && x.tracks?.length) {
          const ul = el('ul', 'queue br-tracks');
          for (const t of x.tracks) ul.append(trackRow(t, { album: x.id }));
          more.append(ul);
        }
      }
    } else if (x.type === 'yt') {
      actions.append(button('▶ Am TV abspielen', () => act(x, 'play'), 'pill primary-pill'));
      const lb = button(x.later ? '📌 Gemerkt' : '📌 Später am TV', async () => { const r = await act(x, 'later'); if (r) { x.later = r.later; lb.textContent = r.later ? '📌 Gemerkt' : '📌 Später am TV'; } });
      actions.append(lb);
    } else if (x.type === 'seerr') {
      const st = SEERR_LABEL[x.status];
      if (st) txt.insertBefore(el('p', 'br-state', st), actions);
      const open = (x.seasons || []).filter((s) => s.status === 1 || s.status === 6);
      if (x.kind === 'movie' && (x.status === 1 || x.status === 6)) actions.append(button('＋ Anfragen', async () => { if (await act(x, 'request')) { x.status = 2; renderBrSheet(x); } }, 'pill primary-pill'));
      if (x.kind === 'tv' && open.length) actions.append(button(open.length === (x.seasons || []).length ? '＋ Alle Staffeln anfragen' : `＋ Fehlende Staffeln anfragen (${open.length})`, async () => { if (await act(x, 'request', { seasons: open.map((s) => s.n) })) { x.status = 2; renderBrSheet(x); } }, 'pill primary-pill'));
      actions.append(button('📺 Am TV öffnen', () => act(x, 'open')));
      if (x.overview) more.append(el('p', 'br-overview', x.overview));
    }
  }

  boot();
})();
