'use strict';
// Couchdeck-Weboberfläche für Mobilgeräte (Entwurf B4: Kacheln, Farbwelten mit Materialverzierung).
// Bereiche: Start, Läuft gerade, Stöbern, Schicken, Status, Fernbedienung – über Kacheln, Punkte unten oder Wischen.
// Ohne fremde Bibliotheken; alle Texte nur als Text, keine Inline-Stile (CSP).
(() => {
  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const AREAS = ['home', 'now', 'browse', 'send', 'status', 'remote'];
  const AREA_TITLE = { now: 'Läuft gerade', browse: 'Stöbern', send: 'Schicken', status: 'Status', remote: 'Fernbedienung' };
  const S = { state: null, tab: localStorage.getItem('cdweb.tab') || 'home', side: 'queue', queueRev: null, infoFor: null, es: null, device: null, rights: new Set() };

  // ---------- Hilfen ----------

  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const res = await fetch('/api/' + path, { credentials: 'same-origin', ...opt });
    const data = await res.json().catch(() => ({ ok: false, error: 'Keine Antwort' }));
    if (res.status === 401 && data.code === 'unpaired') { boot(); throw new Error(data.error); }
    if (!data.ok) throw new Error(data.error || 'Fehler');
    return data;
  }
  const quiet = (name, arg) => api('cmd', arg === undefined ? { name } : { name, arg }).then((d) => d.data);
  const cmd = (name, arg) => quiet(name, arg).catch((e) => { toast(e.message); throw e; });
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
  function icon(d) {
    const svg = document.createElementNS(SVGNS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); svg.append(p); return svg;
  }
  const P_PLAY = 'M7 4v16l13-8z';
  const P_PAUSE = 'M7 5h4v14H7zM13 5h4v14h-4z';
  function setPlay(btn, paused) {
    if (btn.dataset.p === String(paused)) return;
    btn.dataset.p = String(paused);
    btn.replaceChildren(icon(paused ? P_PLAY : P_PAUSE));
    btn.setAttribute('aria-label', paused ? 'Abspielen' : 'Pause');
  }
  function show(id, dir = 0) {
    for (const s of document.querySelectorAll('.screen')) {
      const on = s.id === id;
      const was = !s.hidden;
      s.hidden = !on;
      s.classList.remove('enter-next', 'enter-prev');
      if (on && !was && dir) { void s.offsetWidth; s.classList.add(dir > 0 ? 'enter-next' : 'enter-prev'); }
    }
  }

  // ---------- Farbwelt und Materialverzierung ----------

  const THEMES = ['holz', 'ziegel', 'moos', 'messing', 'grau'];
  const THEME_BG = { holz: '#1a130e', ziegel: '#1c1110', moos: '#15160f', messing: '#1d1915', grau: '#161513' };
  const dekoCache = new Map();

  /** Jede Fläche mit data-slot bekommt die passende Verzierung (Symbol <farbwelt>-<slot> aus deko-<farbwelt>.svg). */
  function decorate(root = document) {
    for (const host of root.querySelectorAll('[data-slot]:not(use)')) {
      if (host.querySelector(':scope > svg.deco')) continue;
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'deco'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
      const u = document.createElementNS(SVGNS, 'use');
      u.setAttribute('data-slot', host.dataset.slot); u.setAttribute('width', '100%'); u.setAttribute('height', '100%');
      svg.append(u); host.prepend(svg);
    }
    setSlots(S.dekoReady || null);
  }
  function setSlots(theme) {
    for (const u of document.querySelectorAll('use[data-slot]')) {
      if (theme) u.setAttribute('href', `#${theme}-${u.getAttribute('data-slot')}`); else u.removeAttribute('href');
    }
  }
  function applyTheme(t) {
    if (!THEMES.includes(t)) t = 'holz';
    if (S.theme === t) return;
    S.theme = t;
    document.body.dataset.theme = t;
    localStorage.setItem('cdweb.theme', t);
    $('theme-color').setAttribute('content', THEME_BG[t]);
    for (const b of document.querySelectorAll('.swatch')) b.setAttribute('aria-pressed', String(b.dataset.theme === t));
    if (t === 'grau') { S.dekoReady = null; $('deko').textContent = ''; setSlots(null); return; }
    let p = dekoCache.get(t);
    if (!p) {
      p = fetch(`/deko-${t}.svg`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then((txt) => new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement);
      dekoCache.set(t, p);
      p.catch(() => dekoCache.delete(t));
    }
    p.then((svg) => {
      if (S.theme !== t) return;
      $('deko').replaceChildren(document.importNode(svg, true));
      S.dekoReady = t;
      setSlots(t);
    }).catch(() => { /* ohne Verzierung weiter */ });
  }
  decorate();
  applyTheme(localStorage.getItem('cdweb.theme') || 'holz');

  for (const b of document.querySelectorAll('.swatch')) {
    b.addEventListener('click', () => {
      const t = b.dataset.theme;
      S.themeSetAt = Date.now();
      applyTheme(t);
      cmd('theme', t).catch(() => {});
    });
  }

  // ---------- Uhr ----------

  function tick() {
    const d = new Date();
    $('clock').textContent = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const day = d.toLocaleDateString('de-DE', { weekday: 'long' });
    $('clock-sub').textContent = [day, S.state ? (S.state.screen ? 'Fernseher an' : 'Fernseher aus') : null].filter(Boolean).join(' · ');
  }
  tick();
  setInterval(tick, 10_000);

  // ---------- Koppeln ----------

  const pairToken = (location.pathname.match(/^\/k\/([A-Za-z0-9_-]{8,64})$/) || [])[1] || null;

  async function boot() {
    let me;
    try { me = await api('me' + (pairToken ? '?t=' + encodeURIComponent(pairToken) : '')); } catch (e) { show('screen-pair'); $('pair-error').textContent = e.message; $('pair-error').hidden = false; return; }
    S.paired = !!me.paired; S.rights = new Set(me.rights || []); S.device = me.name;
    for (const img of document.querySelectorAll('img[data-failed]')) img.dataset.failAt = '0'; // neue Rechte → Cover gleich neu versuchen
    if (me.paired) { if (pairToken) history.replaceState(null, '', '/'); return startApp(); }
    if (pairToken || S.wantPair || !S.rights.size) { S.me = me; return showPair(me); }
    return startApp(); // ohne Koppeln erlaubt (Einstellung am Fernseher)
  }

  function showPair(me = {}) {
    S.es?.close(); S.es = null;
    $('tabs').hidden = true;
    $('top').dataset.mode = 'home';
    $('go-search').hidden = true; $('go-remote').hidden = true;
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
      await api('pair', viaLink ? { token: viaLink, name: $('name-input').value } : { code: $('code-input').value.trim(), name: $('name-input').value });
      S.wantPair = false;
      history.replaceState(null, '', '/');
      boot();
    } catch (e) { $('pair-error').textContent = e.message; $('pair-error').hidden = false; }
  });

  // ---------- Bereiche ----------

  const TAB_RIGHT = { now: 'player', browse: ['browse', 'music'], send: 'send', status: 'status', remote: 'remote' };
  const canTab = (t) => (t === 'home' ? S.rights?.size > 0 : [].concat(TAB_RIGHT[t] || []).some((r) => S.rights?.has(r)));
  const areas = () => AREAS.filter(canTab);

  function startApp() {
    for (const b of document.querySelectorAll('.tab')) b.hidden = !canTab(b.dataset.tab);
    $('tabs').hidden = areas().length < 2;
    $('go-search').hidden = !canTab('browse');
    $('go-remote').hidden = !canTab('remote');
    $('show-ctl').dataset.allowed = S.rights.has('remote') ? '1' : '';
    BR.home = null; S.homeAt = 0; S.statusAt = 0;
    setTab(S.tab);
    connect();
  }

  function setTab(tab, dir = 0) {
    const list = areas();
    const next = list.includes(tab) ? tab : list[0] || 'send';
    if (!dir && S.tab && next !== S.tab && list.includes(S.tab)) dir = Math.sign(list.indexOf(next) - list.indexOf(S.tab));
    S.tab = next;
    localStorage.setItem('cdweb.tab', S.tab);
    for (const b of document.querySelectorAll('.tab')) b.toggleAttribute('aria-current', b.dataset.tab === S.tab);
    show('screen-' + S.tab, dir);
    $('top').dataset.mode = S.tab === 'home' ? 'home' : 'area';
    $('area-title').textContent = AREA_TITLE[S.tab] || '';
    $('area-badge').hidden = true;
    if (S.tab === 'home') loadHome();
    if (S.tab === 'now') { S.queueRev = null; render(); }
    if (S.tab === 'status') loadStatus();
    if (S.tab === 'send') loadSent();
    if (S.tab === 'browse') loadBrowse();
    window.scrollTo(0, 0);
  }
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => setTab(b.dataset.tab));
  $('go-home').addEventListener('click', () => setTab('home'));
  $('go-remote').addEventListener('click', () => setTab('remote'));
  $('go-search').addEventListener('click', () => { BR.focus = null; setTab('browse'); $('br-q').focus(); });

  function go(where) {
    const [area, sc] = where.split(':');
    if (area === 'browse') {
      BR.q = ''; $('br-q').value = '';
      BR.focus = sc === 'later' ? 'later' : null;
      BR.scope = !sc || sc === 'later' ? 'all' : sc;
      if (!canBrowse()) BR.scope = 'music';
    }
    setTab(area);
  }
  for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => go(b.dataset.go));

  // Wischen links/rechts wechselt den Bereich (nicht auf Reglern, Listen zum Seitwärtsblättern, Touchpad und in Blättern)
  (() => {
    let sw = null;
    const SKIP = '.br-row, input, textarea, .touchpad, .dpad, .fader-box, .seek, .sheet';
    document.addEventListener('touchstart', (e) => {
      sw = null;
      if (e.touches.length !== 1 || !S.es || e.target.closest?.(SKIP)) return;
      sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    document.addEventListener('touchend', (e) => {
      if (!sw) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sw.x; const dy = t.clientY - sw.y; const dt = Date.now() - sw.t;
      sw = null;
      if (Math.abs(dx) < 80 || Math.abs(dx) < 2 * Math.abs(dy) || dt > 800) return;
      const list = areas(); const i = list.indexOf(S.tab); const n = list[i + (dx < 0 ? 1 : -1)];
      if (n) setTab(n, dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (S.es && S.es.readyState === EventSource.CLOSED) connect();
    if (S.tab === 'home') loadHome();
  });

  // ---------- Fernbedienung ----------

  const press = (action) => api('input', { action }).catch((e) => toast(e.message));
  for (const b of document.querySelectorAll('[data-key]')) b.addEventListener('click', () => press(b.dataset.key));
  for (const b of document.querySelectorAll('[data-ctl]')) b.addEventListener('click', () => cmd('control', { cmd: b.dataset.ctl }).catch(() => {}));

  // Touchpad wie am Laptop: ein Finger bewegt den Zeiger am Fernseher (schnell = weiter), tippen = klicken,
  // zwei Finger scrollen, mit zwei Fingern tippen = Zurück. Liegt am TV ein Video im Vollbild (kein Zeiger),
  // gilt wie früher: wischen = Richtung, tippen = OK.
  const usePointer = () => S.state?.pointer !== false;
  let hintMode = null;
  function padHint() {
    if (hintMode === usePointer()) return;
    hintMode = usePointer();
    $('pad-hint').textContent = '';
    const lines = usePointer() ? ['Finger bewegen · tippen = klicken', 'zwei Finger: scrollen · tippen = zurück']
      : ['Video läuft: wischen = Richtung', 'tippen = OK · zwei Finger tippen = zurück'];
    lines.forEach((t, i) => { if (i) $('pad-hint').append(document.createElement('br')); $('pad-hint').append(t); });
  }
  (() => {
    const pad = $('touchpad');
    const STEP = 46; // Wischweg je Richtungsschritt (ohne Zeiger)
    const TAP_MS = 320; const TAP_PX = 10;
    const pts = new Map(); // Finger → letzte Lage
    let maxFingers = 0; let t0 = 0; let travel = 0; let swipeFrom = null; let swiped = false;
    const out = { mx: 0, my: 0, wx: 0, wy: 0 }; let busy = false; let lastSend = 0; let timer = 0;
    const flash = (dir) => { pad.dataset.dir = dir; clearTimeout(pad._t); pad._t = setTimeout(() => { delete pad.dataset.dir; }, 140); };
    const take = (k) => { const v = Math.trunc(out[k]); out[k] -= v; return v; };
    // höchstens eine Anfrage unterwegs und alle 25 ms; Bewegungen dazwischen werden zusammengefasst
    function flush() {
      if (busy) return;
      const wait = 25 - (Date.now() - lastSend);
      if (wait > 0) { clearTimeout(timer); timer = setTimeout(flush, wait); return; }
      let msg = null;
      const mx = take('mx'); const my = take('my');
      if (mx || my) msg = { move: [mx, my] };
      else { const wx = take('wx'); const wy = take('wy'); if (wx || wy) msg = { wheel: [wx, wy] }; }
      if (!msg) return;
      busy = true; lastSend = Date.now();
      api('pointer', msg).catch(() => {}).finally(() => { busy = false; if (Math.abs(out.mx) >= 1 || Math.abs(out.my) >= 1 || Math.abs(out.wx) >= 1 || Math.abs(out.wy) >= 1) flush(); });
    }
    const center = () => { let x = 0; let y = 0; for (const q of pts.values()) { x += q.x; y += q.y; } return { x: x / pts.size, y: y / pts.size }; };
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      if (!pts.size) { maxFingers = 0; t0 = Date.now(); travel = 0; swiped = false; swipeFrom = { x: e.clientX, y: e.clientY }; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      maxFingers = Math.max(maxFingers, pts.size);
      pad.classList.add('active');
    });
    pad.addEventListener('pointermove', (e) => {
      const q = pts.get(e.pointerId);
      if (!q) return;
      const before = pts.size > 1 ? center() : null;
      const dx = e.clientX - q.x; const dy = e.clientY - q.y; const dt = Math.max(1, e.timeStamp - q.t);
      q.x = e.clientX; q.y = e.clientY; q.t = e.timeStamp;
      travel += Math.hypot(dx, dy);
      if (!usePointer()) {
        if (pts.size > 1 || !swipeFrom) return;
        const sx = e.clientX - swipeFrom.x; const sy = e.clientY - swipeFrom.y;
        if (Math.max(Math.abs(sx), Math.abs(sy)) < STEP) return;
        const dir = Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 'right' : 'left') : (sy > 0 ? 'down' : 'up');
        press(dir); flash(dir); swipeFrom = { x: e.clientX, y: e.clientY }; swiped = true;
        return;
      }
      if (pts.size > 1) { // zwei Finger: scrollen (Mitte der Finger)
        const after = center();
        out.wx += (after.x - before.x) * 3; out.wy += (after.y - before.y) * 3;
      } else { // ein Finger: Zeiger mit Beschleunigung wie am Laptop
        const v = Math.hypot(dx, dy) / dt; // px je ms
        const gain = 1.7 + Math.min(3.6, v * 2.4);
        out.mx += dx * gain; out.my += dy * gain;
      }
      flush();
    });
    const end = (e) => {
      if (!pts.delete(e.pointerId) || pts.size) return;
      pad.classList.remove('active');
      const tap = Date.now() - t0 < TAP_MS && travel < TAP_PX * maxFingers && !swiped;
      if (!tap) return;
      const two = maxFingers >= 2;
      flash(two ? 'back' : 'select');
      if (usePointer()) api('pointer', { click: two ? 'right' : 'left' }).catch((err) => toast(err.message));
      else press(two ? 'back' : 'select');
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); if (!pts.size) pad.classList.remove('active'); });
  })();

  // Tastatur (Laptop, Tablet mit Tastatur): Pfeile, Enter, Esc/Backspace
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

  const SOURCE = (now) => ({ navidrome: 'Musik', jellyfin: now.music ? 'Musik' : 'Film / Serie', youtube: 'YouTube' }[now.source] || (now.music ? 'Musik' : 'Video'));

  function render() {
    const st = S.state;
    if (!st) return;
    if (st.theme && Date.now() - (S.themeSetAt || 0) > 3000) applyTheme(st.theme);
    tick();
    // Textfeld am TV geöffnet → Eingabe anbieten (einmal je Öffnen)
    const tOpen = !!st.text?.open;
    if (tOpen && !S.textWasOpen && canTab('remote')) openSheet(false);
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
    renderVol(st);
    if (S.tab === 'home') renderHome();
    if (S.tab === 'now') renderNow(st);
    if (S.tab === 'remote') padHint();
    renderShow(st);
    if (S.x === 'jam' && st.jam && (st.jam.version !== S.jamSeen || !!st.jam.active !== !!S.jamV?.active)) { S.jamSeen = st.jam.version; loadJam(); }
    const sentKey = `${st.sent?.count}|${st.sent?.last}`;
    if (S.tab === 'send' && sentKey !== S.sentKey) loadSent();
    S.sentKey = sentKey;
  }

  const COVER_RIGHTS = ['player', 'remote', 'browse', 'music']; // wie /cover im Webdienst
  function setCover(img, ref, size) {
    if (!ref || !COVER_RIGHTS.some((r) => S.rights?.has(r))) { img.hidden = true; img.removeAttribute('src'); delete img.dataset.base; return false; }
    const base = coverUrl(ref, size);
    // neu laden, wenn sich das Cover ändert oder der letzte Versuch fehlschlug – höchstens alle 10 s und mit Zähler,
    // weil WebKit eine Fehlantwort für dieselbe Adresse sonst wiederverwendet
    const retry = img.dataset.failed === base && Date.now() - Number(img.dataset.failAt || 0) > 10000;
    if (img.dataset.base !== base || retry) {
      img.dataset.base = base; delete img.dataset.failed;
      img.src = retry ? `${base}&r=${Date.now() % 1e6}` : base;
    }
    img.hidden = false;
    return true;
  }
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && img.dataset.base) { img.dataset.failed = img.dataset.base; img.dataset.failAt = String(Date.now()); }
  }, true);

  // Lautstärke: alle Regler (Start und Läuft gerade) zeigen denselben Wert; beim Ziehen nicht vom Live-Zustand zurücksetzen
  function setFader(box, val, mute) {
    const inp = box.querySelector('.fader');
    if (val != null && Number(inp.value) !== val) inp.value = val;
    box.querySelector('.fader-fill').style.width = (val ?? 0) + '%';
    box.classList.toggle('high', (val ?? 0) >= 42);
    box.querySelector('.vol-num').textContent = mute ? 'stumm' : val != null ? val + ' %' : '–';
  }
  function renderVol(st) {
    if (Date.now() - (S.volTouched || 0) < 1500) return;
    const v = st.volume || {};
    for (const box of document.querySelectorAll('.fader-box')) setFader(box, Number.isFinite(v.volume) ? v.volume : null, v.mute);
  }
  let volTimer = null;
  function setVolume(value) {
    value = Math.max(0, Math.min(100, Math.round(value)));
    S.volTouched = Date.now(); S.volValue = value;
    for (const box of document.querySelectorAll('.fader-box')) setFader(box, value, false);
    clearTimeout(volTimer);
    volTimer = setTimeout(() => { S.volTouched = Date.now(); cmd('volume', value).catch(() => {}); }, 120);
  }
  for (const inp of document.querySelectorAll('.fader')) inp.addEventListener('input', () => setVolume(Number(inp.value)));
  for (const b of document.querySelectorAll('.vol-step')) {
    b.addEventListener('click', () => {
      const cur = Date.now() - (S.volTouched || 0) < 1500 && S.volValue != null ? S.volValue : S.state?.volume?.volume ?? 50;
      setVolume(cur + Number(b.dataset.step));
    });
  }

  // ---------- Start ----------

  async function loadHome() {
    renderHome();
    const t = Date.now();
    if (S.rights.has('browse') && t - (S.homeAt || 0) > 60_000) {
      S.homeAt = t;
      try { BR.home = await quiet('browse-home'); } catch { S.homeAt = 0; }
      renderHome();
    }
    if (S.rights.has('status') && t - (S.statusAt || 0) > 120_000) {
      S.statusAt = t;
      try { S.statusBrief = await quiet('status'); } catch { S.statusAt = 0; }
      renderHome();
    }
  }

  function renderHome() {
    const st = S.state; const h = BR.home;
    for (const t of document.querySelectorAll('#screen-home [data-need]')) t.hidden = !t.dataset.need.split(' ').some((r) => S.rights?.has(r));
    if (h && !h.youtube) $('t-youtube').hidden = true;
    $('h-now').hidden = !canTab('now');
    $('h-resume').hidden = !S.rights?.has('browse');
    // Weiterschauen (sonst das Erste von der Merkliste)
    const later = [...(h?.later || []), ...(h?.ytLater || [])];
    const res = h?.resume?.[0] || null;
    const it = res || later[0] || null;
    S.homeItem = it;
    $('h-resume-eyebrow').textContent = res || !it ? 'Weiterschauen' : 'Später am TV';
    $('h-resume-title').textContent = it ? it.title || '–' : h ? 'Nichts angefangen' : '…';
    $('h-resume-sub').textContent = it ? it.sub || '' : h ? 'Im Kino etwas aussuchen' : '';
    const src = it ? imgSrc(it.image, 480) : null;
    const im = $('h-resume-img');
    if (src) { if (im.getAttribute('src') !== src) im.src = src; im.hidden = false; } else { im.hidden = true; im.removeAttribute('src'); }
    $('h-resume-none').hidden = !!src;
    $('h-resume-none').textContent = it?.type === 'yt' ? '▶' : '🎞';
    $('h-resume-bar').hidden = !(it?.progress > 0);
    $('h-resume-fill').style.width = Math.round((it?.progress || 0) * 100) + '%';
    // Unterzeilen der Kacheln
    $('t-later-sub').textContent = h ? (later.length ? `${later.length} für später` : 'Noch leer') : 'Später am TV';
    $('t-youtube-sub').textContent = h?.ytLater?.length ? `${h.ytLater.length} für später` : 'Suchen und schauen';
    const n = st?.sent?.count || 0;
    $('t-sent-sub').textContent = n ? `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}` : 'Fotos, PDFs, Links';
    const sv = S.statusBrief?.services;
    const bad = sv ? sv.filter((x) => !x.up).length : 0;
    $('t-status-sub').textContent = sv ? (bad ? `${bad} ${bad === 1 ? 'Dienst' : 'Dienste'} gestört` : 'Alles in Ordnung') : 'Speicher und Dienste';
    if (st && canTab('now')) renderHomeNow(st);
  }
  $('h-resume').addEventListener('click', () => (S.homeItem ? openBrSheet(S.homeItem) : go('browse:video')));
  $('h-now-open').addEventListener('click', () => setTab('now'));

  function renderHomeNow(st) {
    const now = st.now;
    $('h-now-open').hidden = !now; $('h-transport').hidden = !now; $('h-idle').hidden = !!now;
    if (!now) return;
    const has = setCover($('h-cover'), now.cover, 300);
    $('h-cover-none').hidden = has;
    $('h-cover-none').textContent = now.music ? '♪' : '🎞';
    $('h-eyebrow').textContent = now.paused ? 'Läuft gerade · Pause' : 'Läuft gerade';
    $('h-title').textContent = now.title || '';
    $('h-artist').textContent = now.artist || '';
    $('h-meta').textContent = `${SOURCE(now)} · ${fmt(now.pos)}${now.duration ? ' von ' + fmt(now.duration) : ''}`;
    setPlay($('h-play'), !!now.paused);
  }

  // ---------- Läuft gerade ----------

  function renderNow(st) {
    const now = st.now;
    $('now-empty').hidden = !!now; $('now').hidden = !now;
    const badge = $('area-badge');
    badge.hidden = !now;
    if (!now) return;
    badge.textContent = `${now.music ? 'Musik' : now.source === 'youtube' ? 'YouTube' : 'Film'} am Fernseher${now.paused ? ' · Pause' : ''}`;
    const has = setCover($('now-cover'), now.cover, 600);
    $('now-cover-none').hidden = has;
    $('now-cover-none').textContent = now.music ? '♪' : now.source === 'youtube' ? '▶' : '🎞';
    $('now-source').textContent = SOURCE(now);
    $('now-title').textContent = now.title || '';
    $('now-sub').textContent = [now.artist, now.album].filter(Boolean).join(' · ');
    setPlay($('now-play'), !!now.paused);
    const pct = now.duration ? Math.min(100, (now.pos / now.duration) * 100) : 0;
    if (!$('seek').classList.contains('drag')) $('seek-fill').style.width = pct + '%';
    // Film: überspringen, nächste Folge, Schlaf-Timer (Kurzangaben im Zustand)
    $('film-row').hidden = now.music;
    if (!now.music) {
      $('film-skip').hidden = !now.skip;
      $('film-skip').textContent = SKIP_LABEL[now.skip] || 'Überspringen';
      $('film-next').hidden = !now.nextEp;
      $('film-sleep').textContent = `☾ Schlaf-Timer: ${now.sleep || 'aus'}`;
      $('film-sleep').classList.toggle('on', !!now.sleep);
      if (S.filmFor !== (now.itemId || now.title)) loadFilm();
    } else { S.filmFor = null; S.film = null; $('seek-marks').textContent = ''; }
    $('t-pos').textContent = fmt(now.pos); $('t-dur').textContent = fmt(now.duration);
    const q = st.queue || {};
    $('music-toggles').hidden = !now.music;
    $('video-toggles').hidden = now.music;
    $('shuffle').toggleAttribute('aria-pressed', !!q.shuffle);
    $('shuffle').classList.toggle('on', !!q.shuffle);
    $('repeat').textContent = { off: 'Wiederh. aus', one: 'Wiederh. Titel', all: 'Wiederh. alle', radio: 'Endlos-Mix' }[q.repeat] || 'Wiederh. aus';
    $('repeat').classList.toggle('on', !!q.repeat && q.repeat !== 'off');
    $('next-eyebrow').textContent = now.music ? 'Als Nächstes' : 'Infos';
    $('next-list').hidden = !now.music; $('next-text').hidden = now.music;
    $('next-tile').setAttribute('aria-label', now.music ? 'Warteschlange öffnen' : 'Infos öffnen');
    if (!now.music) {
      if (S.infoFor !== now.itemId) loadVideoInfo(now.itemId);
    } else {
      const rev = `${q.index}|${q.count}|${q.queued}|${q.shuffle}|${q.repeat}|${now.itemId}`;
      if (rev !== S.queueRev) { S.queueRev = rev; loadQueue(); }
      if (!$('now-sheet').hidden && S.side === 'lyrics' && S.infoFor !== now.itemId) loadInfo(now.itemId);
      highlightLyric(now.pos);
    }
    if (!$('now-sheet').hidden) {
      if (!now.music && !FILM_SIDES.includes(S.side)) openNowSheet('info');
      if (now.music && FILM_SIDES.includes(S.side)) openNowSheet('queue');
      if (S.side === 'chapters') markChapter(now.pos);
    }
  }
  const FILM_SIDES = ['chapters', 'tracks', 'info'];
  const SKIP_LABEL = { Intro: 'Intro überspringen', Outro: 'Abspann überspringen', Recap: 'Rückblick überspringen', Preview: 'Vorschau überspringen', Commercial: 'Werbung überspringen' };

  // Film-Zweitbildschirm: Kapitel, Ton/Untertitel, Vorschaubilder (Trickplay)
  async function loadFilm() {
    const now = S.state?.now;
    if (!now || now.music) return;
    const key = now.itemId || now.title;
    S.filmFor = key;
    let f;
    try { f = await quiet('film'); } catch { return; }
    if (S.filmFor !== key) return;
    S.film = f || null;
    renderMarks();
    if (!$('now-sheet').hidden) renderFilmSide();
  }
  function renderMarks() {
    const box = $('seek-marks'); box.textContent = '';
    const dur = S.state?.now?.duration;
    if (!dur) return;
    for (const c of (S.film?.chapters || []).slice(1)) {
      if (!(c.start > 0 && c.start < dur)) continue;
      const m = el('span', 'mark'); m.style.left = ((c.start / dur) * 100).toFixed(2) + '%'; box.append(m);
    }
  }
  function renderFilmSide() {
    const f = S.film || {};
    if (S.side === 'chapters') {
      const ul = $('chapters'); ul.textContent = '';
      for (const [i, c] of (f.chapters || []).entries()) {
        const li = el('li', 'qrow chapter'); li.dataset.start = c.start;
        const t = el('div', 'qtext'); t.append(el('b', null, c.name), el('span', 'muted', fmt(c.start)));
        li.append(el('span', 'chap-n', String(i + 1)), t);
        li.addEventListener('click', () => cmd('seek', { to: c.start, target: S.state?.now?.front }).catch(() => {}));
        ul.append(li);
      }
      if (!ul.children.length) ul.append(el('li', 'muted', f.youtube ? 'YouTube-Videos haben hier keine Kapitel.' : 'Dieses Video hat keine Kapitel.'));
      markChapter(S.state?.now?.pos || 0);
    }
    if (S.side === 'tracks') {
      const box = $('tracks'); box.textContent = '';
      if (!f.audio?.length && !f.subs?.length && !f.quality?.length) { box.append(el('p', 'muted', 'Für dieses Video gibt es keine Auswahl.')); return; }
      const group = (title, list, key) => {
        box.append(el('h3', null, title));
        const row = el('div', 'track-list');
        for (const x of list) {
          const b = button(x.label, async () => { try { const r = await cmd('film-act', { [key]: x.index }); if (r) { S.film = r; renderFilmSide(); } } catch { /* Meldung kam */ } }, 'pill track' + (x.on ? ' on' : ''));
          b.toggleAttribute('aria-pressed', !!x.on);
          row.append(b);
        }
        box.append(row);
      };
      if (f.quality?.length) group('Qualität (nur dieses Video)', f.quality, 'quality');
      if (f.audio?.length || !f.youtube) group(f.youtube && f.audio.length === 1 ? 'Ton (nur eine Spur vorhanden)' : 'Ton', f.audio || [], 'audio');
      if (!f.youtube) group('Untertitel', f.subs || [], 'sub');
    }
  }
  function markChapter(pos) {
    const rows = [...$('chapters').querySelectorAll('.chapter')];
    let cur = null;
    for (const r of rows) { if (Number(r.dataset.start) <= pos + 0.5) cur = r; }
    for (const r of rows) r.classList.toggle('current', r === cur);
  }
  $('film-skip').addEventListener('click', () => cmd('film-act', { skip: true }).catch(() => {}));
  $('film-next').addEventListener('click', () => cmd('film-act', { next: true }).catch(() => {}));
  $('film-sleep').addEventListener('click', () => cmd('film-act', { sleep: true }).catch(() => {}));
  $('film-open').addEventListener('click', () => openNowSheet(S.film?.chapters?.length ? 'chapters' : 'tracks'));

  // Spulen: Zeitleiste tippen oder ziehen; beim Ziehen Vorschaubild (Trickplay) und Zeit über dem Finger
  (() => {
    const seek = $('seek');
    let drag = null;
    const frac = (e) => { const r = seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    function tip(f) {
      const now = S.state?.now; if (!now?.duration) return;
      const t = f * now.duration;
      $('seek-time').textContent = fmt(t);
      const tr = S.film?.trick; const pic = $('seek-pic');
      pic.hidden = !tr || now.music;
      if (tr && !now.music) {
        const n = Math.min(tr.count - 1, Math.floor(t / tr.interval)); const per = tr.cols * tr.rows;
        const k = n % per; const sc = 200 / tr.w;
        pic.style.width = '200px'; pic.style.height = Math.round(tr.h * sc) + 'px';
        pic.style.backgroundImage = `url("/trick?w=${tr.width}&i=${Math.floor(n / per)}")`;
        pic.style.backgroundSize = `${Math.round(tr.cols * tr.w * sc)}px ${Math.round(tr.rows * tr.h * sc)}px`;
        pic.style.backgroundPosition = `${-Math.round((k % tr.cols) * tr.w * sc)}px ${-Math.round(Math.floor(k / tr.cols) * tr.h * sc)}px`;
      }
      const box = $('seek-tip'); box.hidden = false;
      const w = seek.clientWidth; const tw = box.offsetWidth;
      box.style.left = Math.max(0, Math.min(w - tw, f * w - tw / 2)) + 'px';
      $('seek-fill').style.width = (f * 100) + '%';
    }
    seek.addEventListener('pointerdown', (e) => {
      if (!S.state?.now?.duration) return;
      drag = { f: frac(e) };
      try { seek.setPointerCapture(e.pointerId); } catch { /* egal */ }
      seek.classList.add('drag'); tip(drag.f); e.preventDefault();
    });
    seek.addEventListener('pointermove', (e) => { if (drag) { drag.f = frac(e); tip(drag.f); } });
    const end = (commit) => {
      if (!drag) return;
      const f = drag.f; drag = null;
      seek.classList.remove('drag'); $('seek-tip').hidden = true;
      const now = S.state?.now;
      if (commit && now?.duration) cmd('seek', { to: Math.round(f * now.duration), target: now.front }).catch(() => {});
    };
    seek.addEventListener('pointerup', () => end(true));
    seek.addEventListener('pointercancel', () => end(false));
  })();
  for (const b of document.querySelectorAll('[data-seek]')) b.addEventListener('click', () => cmd('seek', { by: Number(b.dataset.seek), target: S.state?.now?.front }).catch(() => {}));

  $('shuffle').addEventListener('click', () => cmd('shuffle', !S.state?.queue?.shuffle).catch(() => {}));
  const REPEAT_NEXT = { off: 'all', all: 'one', one: 'radio', radio: 'off' };
  $('repeat').addEventListener('click', () => cmd('repeat', REPEAT_NEXT[S.state?.queue?.repeat || 'off'] || 'off').catch(() => {}));
  const stop = () => cmd('control', { cmd: 'stop', target: S.state?.now?.front }).catch(() => {});
  $('stop').addEventListener('click', stop);
  $('stop-video').addEventListener('click', stop);
  $('lyrics-open').addEventListener('click', () => openNowSheet('lyrics'));
  const openNext = () => openNowSheet(S.state?.now?.music === false ? 'info' : 'queue');
  $('next-tile').addEventListener('click', openNext);
  $('next-tile').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNext(); } });

  // Blatt: Warteschlange / Liedtext (Musik) bzw. Infos (Film)
  function openNowSheet(side) {
    S.side = side;
    const film = FILM_SIDES.includes(side);
    $('music-tabs').hidden = film;
    $('film-tabs').hidden = !film;
    for (const x of document.querySelectorAll('.side-tab')) x.toggleAttribute('aria-current', x.dataset.side === side);
    $('queue').hidden = side !== 'queue';
    $('lyrics').hidden = side !== 'lyrics';
    $('info').hidden = side !== 'info';
    $('chapters').hidden = side !== 'chapters';
    $('tracks').hidden = side !== 'tracks';
    $('now-sheet').hidden = false;
    if (side === 'chapters' || side === 'tracks') { renderFilmSide(); loadFilm(); }
    if (side === 'lyrics') { S.infoFor = null; render(); }
    if (side === 'queue') { S.queueRev = null; render(); }
  }
  function closeNowSheet() { $('now-sheet').hidden = true; S.side = 'queue'; }
  $('now-sheet-close').addEventListener('click', closeNowSheet);
  $('now-sheet').addEventListener('click', (ev) => { if (ev.target === $('now-sheet')) closeNowSheet(); });
  for (const b of document.querySelectorAll('.side-tab')) b.addEventListener('click', () => openNowSheet(b.dataset.side));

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
    // Vorschau in der Kachel „Als Nächstes“
    const nl = $('next-list'); nl.textContent = '';
    for (const it of q.items.filter((x) => x.i > q.index).slice(0, 2)) {
      const li = el('li');
      if (it.cover) { const im = el('img'); im.alt = ''; im.loading = 'lazy'; im.src = coverUrl(it.cover, 120); li.append(im); } else li.append(el('span', 'ncover'));
      const t = el('div', 'ntext'); t.append(el('b', null, it.title || '…'), el('span', null, [it.artist, it.duration ? fmt(it.duration) : null].filter(Boolean).join(' · ')));
      li.append(t); nl.append(li);
    }
    if (!nl.children.length) nl.append(el('li', 'muted', 'Danach ist Schluss.'));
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
    $('next-text').textContent = '';
    if (!itemId) { $('next-text').textContent = 'Keine Infos.'; return; }
    let info;
    try { info = await cmd('info'); } catch { return; }
    if (S.infoFor !== itemId || !info) { if (S.infoFor === itemId) $('next-text').textContent = 'Keine Infos.'; return; }
    if (info.series) box.append(el('div', 'muted small', info.series));
    if (info.year) box.append(el('div', 'muted small', String(info.year)));
    if (info.overview) box.append(el('p', 'overview', info.overview));
    if (info.people?.length) {
      box.append(el('h3', null, 'Darsteller'));
      const ul = el('ul', 'plain people');
      for (const p of info.people) { const li = el('li'); li.append(el('b', null, p.name), el('span', 'muted', p.role ? ' – ' + p.role : '')); ul.append(li); }
      box.append(ul);
    }
    $('next-text').textContent = info.overview || [info.series, info.year].filter(Boolean).join(' · ') || 'Keine Infos.';
  }

  function highlightLyric(pos) {
    if (S.side !== 'lyrics' || $('now-sheet').hidden || !lyricLines.length || !lyricLines[0].dataset.at) return;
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
    S.statusBrief = st; S.statusAt = Date.now();
    const s = st.storage;
    $('st-storage').textContent = s?.free != null ? `${gb(s.free)} frei${s.total ? ' von ' + gb(s.total) : ''}` : 'unbekannt';
    const v = st.version;
    $('st-version').textContent = v ? `Couchdeck ${v.version}${v.update ? ` · neu: ${v.latest} – auf dem NAS die App aktualisieren` : ''}` : '';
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

  const BR = { scope: 'all', q: '', mcat: null, msort: {}, seq: 0, home: null, stack: [], focus: null };
  const imgSrc = (x, s = 300) => (!x ? null : /^https:\/\//.test(x) ? x : coverUrl(x, s));
  const SEERR_LABEL = { 2: 'Angefragt', 3: 'In Bearbeitung', 4: 'Teilweise da', 5: 'In der Mediathek' };
  const REQ_LABEL = { 1: 'wartet auf Freigabe', 2: 'freigegeben', 3: 'abgelehnt', 4: 'fehlgeschlagen', 5: 'erledigt' };
  const WISH_LABEL = { have: 'Schon da', partial: 'Teilweise da', 'partial-off': 'Teilweise da', missing: 'Wird gesucht', searching: 'Wird gesucht', off: 'In Lidarr, nicht gesucht', loading: 'Lädt herunter', gone: 'Nicht mehr in Lidarr' };
  const PLACEHOLDER = { all: 'Filme, Serien, Musik …', video: 'Film oder Serie', music: 'Playlist, Album, Künstler, Titel', youtube: 'Auf YouTube suchen', lidarr: 'Album oder Künstler (MusicBrainz)' };
  const canBrowse = () => S.rights?.has('browse');

  function img(src, cls, fallback) {
    if (src) { const i = el('img', cls); i.alt = ''; i.loading = 'lazy'; i.decoding = 'async'; i.src = src; i.addEventListener('error', () => { i.replaceWith(el('div', cls + ' none', fallback)); }); return i; }
    return el('div', cls + ' none', fallback);
  }
  const BR_ICON = { jf: '🎞', music: '♪', mix: '✦', yt: '▶', seerr: '＋', lidarr: '💿' };

  function tile(it, { wide = false, push = false } = {}) {
    const b = el('button', 'ptile' + (wide || it.type === 'yt' || it.kind === 'episode' ? ' wide' : '') + (it.type === 'music' || it.type === 'mix' ? ' square' : '') + (it.type === 'mix' ? ' mix' : ''));
    const box = el('div', 'tile-img');
    box.append(img(imgSrc(it.image, wide ? 480 : 300), 'tile-pic', BR_ICON[it.type] || '•'));
    const badge = it.type === 'seerr' ? SEERR_LABEL[it.status] : it.type === 'lidarr' ? WISH_LABEL[it.state] : it.later ? '📌' : null;
    if (badge) box.append(el('span', 'tile-badge', badge));
    if (it.progress > 0 && it.progress < 1) { const p = el('div', 'tile-prog'); const f = el('div'); f.style.width = Math.round(it.progress * 100) + '%'; p.append(f); box.append(p); }
    if (it.duration && it.type === 'yt') box.append(el('span', 'tile-dur', fmt(it.duration)));
    b.append(box, el('b', null, (it.pinned ? '★ ' : '') + (it.title || '–')), el('span', null, it.sub || ''));
    if (it.why) b.append(el('span', 'why', it.why));
    b.addEventListener('click', () => openBrSheet(it, { push }));
    return b;
  }

  function trackRow(t, { album = null, playlist = null, index = 0 } = {}) {
    const li = el('li', 'qrow');
    const text = el('button', 'qtext'); text.append(el('b', null, t.title), el('span', 'muted', t.sub || ''));
    // in einer Playlist: ab diesem Titel die Playlist spielen, sonst das Album ab diesem Titel
    text.addEventListener('click', () => (playlist ? act(playlist, 'play', { index }) : act({ ...t, albumId: t.albumId || album }, 'play')));
    const add = el('button', 'qrm', '＋'); add.title = 'Zur Warteschlange'; add.setAttribute('aria-label', `„${t.title}“ zur Warteschlange`);
    add.addEventListener('click', () => act(t, 'queue'));
    li.append(text, add);
    return li;
  }

  function section(title, items, opts = {}) {
    if (!items?.length) return null;
    const s = el('section', 'br-sec');
    if (opts.id) s.id = opts.id;
    s.append(el('h3', null, title));
    if (opts.tracks) { const ul = el('ul', 'queue br-tracks'); for (const t of items) ul.append(trackRow(t)); s.append(ul); return s; }
    const row = el('div', 'br-row' + (opts.grid ? ' grid' : ''));
    for (const it of items) row.append(tile(it, opts));
    s.append(row);
    return s;
  }

  function hint(text) { return el('p', 'muted br-hint', text); }

  async function loadBrowse() {
    if (!canBrowse() && BR.scope !== 'music') BR.scope = 'music';
    for (const c of document.querySelectorAll('#br-scopes .chip')) {
      const sc = c.dataset.scope;
      c.hidden = !canBrowse() && sc !== 'music';
      c.toggleAttribute('aria-pressed', sc === BR.scope);
    }
    if (BR.scope === 'music') musicPlaceholder(); else $('br-q').placeholder = PLACEHOLDER[BR.scope];
    if (BR.q) return runSearch();
    if (BR.scope === 'music') return BR.mcat ? loadMusicList() : loadMusicHome();
    const body = $('br-body');
    const my = ++BR.seq;
    if (!body.childElementCount) body.append(el('div', 'spinner'));
    let h;
    try { h = await cmd('browse-home'); } catch { return; }
    if (my !== BR.seq) return;
    if (canBrowse()) { BR.home = h; S.homeAt = Date.now(); }
    for (const c of document.querySelectorAll('#br-scopes .chip')) {
      if (c.dataset.scope === 'youtube' && !h.youtube) c.hidden = true;
      if (c.dataset.scope === 'lidarr' && !h.lidarr) c.hidden = true;
    }
    body.textContent = '';
    if (!canBrowse()) { body.append(hint('Ohne Koppeln ist hier nur Musik freigegeben: suchen, abspielen und zur Warteschlange.')); return; }
    const later = [...(h.later || []), ...(h.ytLater || [])];
    const parts = [
      section('Weiterschauen', h.resume, { wide: true }),
      section('📌 Später am TV', later, { id: 'br-later' }),
      section('Meine Anfragen (Seerr)', (h.requests || []).map((r) => ({ ...r, sub: [r.sub, REQ_LABEL[r.requestStatus]].filter(Boolean).join(' · ') }))),
      section('Meine Musikwünsche', h.wishes),
    ].filter(Boolean);
    if (!parts.length) parts.push(hint('Suche oben nach Filmen, Serien oder Musik. Mit 📌 merkst du etwas für später am Fernseher.'));
    body.append(...parts);
    if (BR.focus === 'later') {
      BR.focus = null;
      const sec = $('br-later');
      if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' }); else toast('Die Merkliste ist leer.');
    }
  }

  // Musik: Startseite mit dem Wichtigsten, alles Weitere in Kategorien. Dieselbe Leiste grenzt bei einer Suche die Treffer ein.
  const MCAT = {
    playlists: { name: 'Playlists' },
    albums: { name: 'Alben', sorts: [['newest', 'Neu'], ['az', 'A–Z'], ['frequent', 'Meistgehört'], ['recent', 'Zuletzt gehört'], ['starred', '♥ Lieblinge']] },
    artists: { name: 'Künstler', sorts: [['az', 'A–Z'], ['starred', '♥ Lieblinge']] },
    tracks: { name: 'Titel', sorts: [['frequent', 'Meistgehört'], ['az', 'A–Z'], ['starred', '♥ Lieblinge']] },
    genres: { name: 'Genres' },
  };
  const hasCats = () => BR.music?.source !== 'jf';

  function musicNav() {
    const nav = el('div', 'chips music-nav');
    const add = (key, label) => {
      const b = el('button', 'chip', label);
      b.toggleAttribute('aria-pressed', BR.mcat === key);
      b.addEventListener('click', () => setMusicCat(key));
      nav.append(b);
    };
    add(null, BR.q ? 'Alles' : 'Übersicht');
    for (const [k, c] of Object.entries(MCAT)) if (!(BR.q && k === 'genres')) add(k, c.name);
    return nav;
  }
  function musicPlaceholder() { $('br-q').placeholder = BR.mcat && BR.mcat !== 'genres' ? `${MCAT[BR.mcat].name} suchen` : PLACEHOLDER.music; }
  function setMusicCat(key) {
    BR.mcat = key; musicPlaceholder();
    $('br-body').textContent = '';
    if (BR.q) runSearch(); else loadBrowse();
  }

  /** Musik-Startseite: Tagesmixe, Lieblings-Playlists, zuletzt gespielt, ein paar Vorschläge. */
  async function loadMusicHome({ refresh = false } = {}) {
    const body = $('br-body');
    const my = ++BR.seq;
    if (!body.childElementCount) body.append(el('div', 'spinner'));
    let h;
    try { h = await cmd('music-home', refresh ? { refresh: true } : undefined); } catch { if (my === BR.seq && !refresh) body.textContent = ''; return; }
    if (my !== BR.seq) return;
    BR.music = h;
    body.textContent = '';
    const jf = h.source === 'jf';
    const extra = el('div', 'music-top');
    if (h.radio) extra.append(button('📻 Radio', () => act({ type: 'mix', kind: 'radio', id: 'radio' }, 'play')));
    if (S.rights.has('player')) {
      const jam = S.state?.jam;
      extra.append(button(jam?.active ? `👥 Musik-Jam läuft · ${jam.guests} ${jam.guests === 1 ? 'Gast' : 'Gäste'}` : '👥 Musik-Jam', openJam, 'pill' + (jam?.active ? ' on' : '')));
      const al = S.state?.alarm;
      extra.append(button(al ? `⏰ Wecker · ${al.label}` : '⏰ Wecker', openAlarms, 'pill' + (al ? ' on' : '')));
    }
    const fav = section('Lieblings-Playlists', h.favorites);
    const tips = section('Für dich', h.tips);
    if (tips) {
      const again = button('↻ Andere', () => { again.disabled = true; loadMusicHome({ refresh: true }).finally(() => { again.disabled = false; }); }, 'pill subtle');
      const hd = el('div', 'sec-head'); const t = tips.querySelector('h3'); t.replaceWith(hd); hd.append(t, again);
    }
    const parts = (jf ? [
      section('Mixe', h.mixes), section('Playlists', h.playlists), section('Genres', h.genres),
    ] : [
      section('Tagesmixe', h.daily),
      fav || pinHint(),
      section('Zuletzt gespielt', h.recent),
      tips,
    ]).filter(Boolean);
    if (jf && !parts.length) parts.push(hint('Oben nach Alben, Künstlern oder Titeln suchen.'));
    if (!jf) body.append(musicNav());
    body.append(...parts, extra);
  }
  function pinHint() {
    const s = el('section', 'br-sec');
    s.append(el('h3', null, 'Lieblings-Playlists'), hint('Öffne eine Playlist und tippe auf „☆ Lieblings-Playlist“, dann steht sie hier und am Fernseher.'), button('Playlists ansehen', () => setMusicCat('playlists')));
    return s;
  }

  /** Eine Kategorie, seitenweise nachgeladen. */
  async function loadMusicList() {
    const body = $('br-body');
    const my = ++BR.seq;
    const kind = BR.mcat; const cat = MCAT[kind];
    const sort = cat.sorts ? BR.msort[kind] || cat.sorts[0][0] : null;
    body.textContent = '';
    body.append(musicNav());
    if (cat.sorts) {
      const row = el('div', 'chips music-sort');
      for (const [k, label] of cat.sorts) {
        const b = el('button', 'chip', label);
        b.toggleAttribute('aria-pressed', k === sort);
        b.addEventListener('click', () => { BR.msort[kind] = k; loadMusicList(); });
        row.append(b);
      }
      body.append(row);
    }
    const host = el('div'); const spin = el('div', 'spinner');
    body.append(host, spin);
    const more = button('Mehr anzeigen', () => next(), 'pill');
    let offset = 0; let box = null; let busy = false;
    const watch = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) next(); }, { rootMargin: '600px' });
    async function next() {
      if (busy) return;
      busy = true;
      let r;
      try { r = await cmd('music-list', { kind, ...(sort ? { sort } : {}), offset }); } catch { busy = false; spin.remove(); if (offset) body.append(more); return; }
      if (my !== BR.seq) { watch.disconnect(); return; }
      spin.remove();
      if (r.groups) host.append(...r.groups.map((g) => section(g.title, g.items, { grid: true })).filter(Boolean));
      else if (kind === 'tracks') { box ||= host.appendChild(el('ul', 'queue br-tracks')); for (const t of r.items) box.append(trackRow(t)); }
      else { box ||= host.appendChild(el('div', 'br-row grid')); for (const it of r.items) box.append(tile(it)); }
      offset += r.items?.length || 0;
      if (!host.querySelector('.ptile, .qrow')) host.append(hint(sort === 'starred' ? 'Noch nichts mit ♥ markiert.' : 'Hier ist noch nichts.'));
      busy = false;
      if (r.more) { body.append(more); watch.unobserve(more); watch.observe(more); } else { watch.disconnect(); more.remove(); }
    }
    next();
  }

  async function runSearch() {
    const q = BR.q;
    const body = $('br-body');
    const my = ++BR.seq;
    body.textContent = ''; body.append(el('div', 'spinner'));
    let r;
    const only = BR.scope === 'music' && BR.mcat && BR.mcat !== 'genres' && hasCats() ? BR.mcat : null;
    try { r = await cmd('browse-search', { q, scope: BR.scope, ...(only ? { kind: only } : {}) }); } catch { body.textContent = ''; return; }
    if (my !== BR.seq) return;
    body.textContent = '';
    if (BR.scope === 'music' && hasCats()) body.append(musicNav());
    const m = r.music || {};
    const parts = [
      section('Filme & Serien', r.video, { grid: true }),
      section('Playlists', m.playlists, { grid: !!only }),
      section('Alben', m.albums, { grid: true }),
      section('Künstler', m.artists, { grid: !!only }),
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
    BR.scope = sc; BR.mcat = null;
    for (const c of document.querySelectorAll('#br-scopes .chip')) c.toggleAttribute('aria-pressed', c.dataset.scope === sc);
    $('br-q').placeholder = PLACEHOLDER[sc];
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
    if (!v) { if (BR.q) { BR.q = ''; loadBrowse(); } return; }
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
      if (action === 'later') S.homeAt = 0; // Merkliste auf dem Start neu laden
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
  function closeBrSheet() {
    $('br-sheet').hidden = true; BR.stack = []; BR.current = null;
    if (BR.dirty) { BR.dirty = false; if (S.tab === 'browse' && BR.scope === 'music' && !BR.q) loadBrowse(); } // Sterne und Startseite nachziehen
    if (S.tab === 'home') loadHome();
  }
  $('br-close').addEventListener('click', closeBrSheet);
  $('br-back').addEventListener('click', () => { const prev = BR.stack.pop(); if (prev) { BR.current = prev; $('br-back').hidden = !BR.stack.length; renderBrSheet(prev); } });
  $('br-sheet').addEventListener('click', (ev) => { if (ev.target === $('br-sheet')) closeBrSheet(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (!$('x-sheet').hidden) closeX();
    else if (!$('br-sheet').hidden) closeBrSheet();
    else if (!$('now-sheet').hidden) closeNowSheet();
  });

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
    } else if (x.type === 'mix') {
      actions.append(button(x.kind === 'radio' ? '📻 Radio starten' : '▶ Abspielen (gemischt)', () => act(x, 'play'), 'pill primary-pill'));
    } else if (x.type === 'music') {
      const radio = () => (BR.music?.radio && x.kind !== 'playlist' ? [button('📻 Radio', () => act(x, 'radio'))] : []);
      if (x.kind === 'artist') {
        actions.append(button('▶ Zufällig abspielen', () => act(x, 'play'), 'pill primary-pill'), ...radio());
        const a = section('Alben', x.albums, { grid: true, push: true }); // Album im selben Blatt, mit „Zurück“
        if (a) more.append(a);
        const s = section('Beliebte Titel', x.tracks, { tracks: true }); if (s) more.append(s);
      } else {
        actions.append(button('▶ Abspielen', () => act(x, 'play'), 'pill primary-pill'));
        if (x.kind === 'playlist' || x.kind === 'album') actions.append(button('⤮ Gemischt', () => act(x, 'shuffle')));
        if (typeof x.pinned === 'boolean') {
          const star = () => `${x.pinned ? '★' : '☆'} Lieblings-Playlist`;
          const pb = button(star(), async () => {
            let r; try { r = await cmd('music-pin', { id: x.id, on: !x.pinned }); } catch { return; }
            x.pinned = r.pinned; it.pinned = r.pinned; pb.textContent = star(); if (r.note) toast(r.note);
            BR.dirty = true;
          });
          actions.append(pb);
        }
        actions.append(button('Als Nächstes', () => act(x, 'next')), button('Zur Warteschlange', () => act(x, 'queue')), ...radio());
        if ((x.kind === 'album' || x.kind === 'playlist') && x.tracks?.length) {
          const ul = el('ul', 'queue br-tracks');
          x.tracks.forEach((t, i) => ul.append(trackRow(t, x.kind === 'playlist' ? { playlist: x, index: i } : { album: x.id })));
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

  // ---------- Blatt für Musik-Jam und Wecker ----------

  function openX(kind, title) {
    S.x = kind;
    $('x-title').textContent = title;
    $('x-body').textContent = '';
    $('x-body').append(el('div', 'spinner'));
    $('x-sheet').hidden = false;
  }
  function closeX() {
    $('x-sheet').hidden = true; S.x = null;
    if (S.tab === 'browse' && BR.scope === 'music' && !BR.q && !BR.mcat) loadMusicHome();
  }
  $('x-close').addEventListener('click', closeX);
  $('x-sheet').addEventListener('click', (ev) => { if (ev.target === $('x-sheet')) closeX(); });

  // ---------- Musik-Jam: Gastgeberansicht ----------

  function openJam() { S.jamV = null; openX('jam', 'Musik-Jam'); loadJam(); }

  async function loadJam() {
    let v;
    try { v = await cmd('jam'); } catch { return; }
    if (S.x !== 'jam') return;
    S.jamV = v; S.jamSeen = v.version;
    const body = $('x-body');
    let main = $('jam-main'); let add = $('jam-add');
    if (!v.active) {
      body.textContent = '';
      body.append(el('p', 'muted', 'Beim Musik-Jam wünschen sich Gäste mit dem eigenen Handy Musik – über einen QR-Code, ohne Koppeln. Gespielt wird hier am Fernseher.'));
      const acts = el('div', 'br-actions');
      const start = (arg) => cmd('jam-start', arg).then(() => loadJam()).catch(() => {});
      acts.append(button('▶ Jam starten', () => start(), 'pill primary-pill'));
      if (S.state?.now?.music) acts.append(button('Mit der laufenden Musik starten', () => start({ fromPlayer: true })));
      body.append(acts);
      return;
    }
    if (!main) { body.textContent = ''; main = el('div'); main.id = 'jam-main'; add = el('div', 'jam-add'); add.id = 'jam-add'; body.append(main, add); jamAddBox(add); }
    main.textContent = '';
    const jact = (a) => cmd('jam-act', a).then(() => loadJam()).catch(() => {});
    const head = el('div', 'jam-head');
    if (v.qr) { const q = el('img', 'jam-qr'); q.alt = 'QR-Code zum Mitmachen'; q.src = v.qr; head.append(q); }
    const ht = el('div', 'jam-link');
    ht.append(el('b', null, 'Mitmachen: QR-Code mit dem Handy scannen'), el('span', 'muted', v.url || ''));
    const guests = v.guests || [];
    ht.append(el('span', 'muted small', guests.length ? `${guests.length} ${guests.length === 1 ? 'Gast' : 'Gäste'}: ${guests.map((g) => g.name + (g.blocked ? ' (gesperrt)' : '')).join(', ')}` : 'Noch keine Gäste.'));
    head.append(ht);
    main.append(head);

    const now = el('section', 'br-sec');
    now.append(el('h3', null, 'Läuft'));
    if (v.current) {
      const ul = el('ul', 'queue'); ul.append(jamRow(v.current, [button('⏭ Überspringen', () => jact({ type: 'skip' }), 'pill')]));
      now.append(ul);
    } else if (v.mode === 'stopped' || v.mode === 'interrupted') now.append(button('▶ Weiter', () => jact({ type: 'resume' }), 'pill primary-pill'));
    else now.append(el('p', 'muted', 'Gerade läuft nichts – wünsch dir unten etwas.'));
    main.append(now);

    const q = el('section', 'br-sec');
    q.append(el('h3', null, `Warteschlange (${v.queue.length})`));
    const ul = el('ul', 'queue jam-queue');
    v.queue.forEach((e, i) => ul.append(jamRow(e, [
      ...(i > 0 ? [button('⤒', () => jact({ type: 'move', entryId: e.id, to: 0 }), 'qrm')] : []),
      button('▶', () => jact({ type: 'play-now', entryId: e.id }), 'qrm'),
      button('✕', () => jact({ type: 'remove', entryId: e.id }), 'qrm'),
    ])));
    if (!v.queue.length) ul.append(el('li', 'muted', 'Leer.'));
    q.append(ul);
    main.append(q);

    if (guests.length) {
      const g = el('section', 'br-sec');
      g.append(el('h3', null, 'Gäste'));
      const row = el('div', 'br-actions');
      for (const x of guests) row.append(button(x.blocked ? `${x.name} freigeben` : `${x.name} sperren`, () => jact({ type: x.blocked ? 'unblock' : 'block', guestId: x.id }), 'pill' + (x.blocked ? ' on' : '')));
      g.append(row);
      main.append(g);
    }

    const opts = el('section', 'br-sec');
    opts.append(el('h3', null, 'Einstellungen'));
    const lim = el('label', 'field'); lim.append(el('span', null, 'Lautstärke für Gäste höchstens'));
    const sel = el('select');
    for (let x = 30; x <= 100; x += 10) { const o = el('option', null, x + ' %'); o.value = x; if (x === v.volumeLimit) o.selected = true; sel.append(o); }
    sel.addEventListener('change', () => jact({ type: 'limit', value: Number(sel.value) }));
    lim.append(sel);
    const acts = el('div', 'br-actions');
    acts.append(
      button('Neuer Link', () => { if (confirm('Neuen Link erzeugen? Der alte QR-Code gilt dann nicht mehr.')) cmd('jam-rotate').then(() => loadJam()).catch(() => {}); }),
      button('Jam beenden', () => { if (confirm('Den Musik-Jam beenden?')) cmd('jam-stop').then(() => loadJam()).catch(() => {}); }, 'pill subtle'),
    );
    opts.append(lim, acts);
    main.append(opts);
  }

  function jamRow(e, buttons) {
    const li = el('li', 'qrow');
    const im = el('img', 'qcover'); im.alt = ''; im.loading = 'lazy';
    if (e.cover) im.src = coverUrl(e.cover, 120); else im.hidden = true;
    const t = el('div', 'qtext');
    t.append(el('b', null, e.title || '…'), el('span', 'muted', [e.artist, e.by ? 'gewünscht von ' + e.by : null].filter(Boolean).join(' · ')));
    li.append(im, t, ...buttons);
    return li;
  }

  /** „Musik hinzufügen“: Suche (Titel, Alben) aus den für den Jam freigegebenen Bibliotheken. */
  function jamAddBox(box) {
    box.append(el('h3', null, 'Musik hinzufügen'));
    const form = el('form', 'br-search'); form.setAttribute('role', 'search');
    const input = el('input'); input.type = 'search'; input.placeholder = 'Titel, Album, Künstler'; input.maxLength = 80; input.enterKeyHint = 'search';
    form.append(input, el('button', 'pill', 'Suchen'));
    const out = el('div', 'jam-results');
    box.append(form, out);
    const addRow = (t) => jamRow({ ...t, by: null }, [
      button('＋', () => cmd('jam-add', { trackId: t.id }).then(() => { toast('Gewünscht'); loadJam(); }).catch(() => {}), 'qrm'),
      button('▶', () => cmd('jam-add', { trackId: t.id, playNow: true }).then(() => loadJam()).catch(() => {}), 'qrm'),
    ]);
    const show = async (q) => {
      out.textContent = ''; out.append(el('div', 'spinner'));
      let r;
      try { r = await cmd('jam-pick', q ? { q } : null); } catch { out.textContent = ''; return; }
      out.textContent = '';
      if (r.tracks?.length) { const ul = el('ul', 'queue'); for (const t of r.tracks) ul.append(addRow(t)); out.append(ul); }
      if (r.albums?.length) {
        out.append(el('h3', null, q ? 'Alben' : 'Neue Alben'));
        const row = el('div', 'br-row grid');
        for (const a of r.albums) {
          const b = el('button', 'ptile square');
          const pic = el('div', 'tile-img'); pic.append(img(a.cover ? coverUrl(a.cover, 300) : null, 'tile-pic', '♪'));
          b.append(pic, el('b', null, a.title), el('span', null, a.artist || ''));
          b.addEventListener('click', async () => {
            let al; try { al = await cmd('jam-album', a.id); } catch { return; }
            out.textContent = '';
            out.append(button('‹ Zurück', () => show(q), 'pill subtle'), el('h3', null, a.title));
            const ul = el('ul', 'queue'); for (const t of al.tracks || []) ul.append(addRow(t)); out.append(ul);
          });
          row.append(b);
        }
        out.append(row);
      }
      if (!out.childElementCount) out.append(hint('Nichts gefunden.'));
    };
    form.addEventListener('submit', (ev) => { ev.preventDefault(); input.blur(); show(input.value.trim()); });
    show('');
  }

  // ---------- Musik-Wecker ----------

  const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  function openAlarms() { openX('alarm', 'Musik-Wecker'); loadAlarms(); }

  async function loadAlarms(v) {
    if (!v) { try { v = await cmd('alarms'); } catch { return; } }
    if (S.x !== 'alarm') return;
    const body = $('x-body'); body.textContent = '';
    body.append(el('p', 'muted', 'Startet zur Uhrzeit Musik und wird langsam lauter – auch wenn der Fernseher aus ist (über den eingestellten Tonausgang). Ein Film oder ein Musik-Jam wird nicht unterbrochen.'));
    const ul = el('ul', 'queue alarms');
    for (const a of v.items) {
      const li = el('li', 'qrow alarm' + (a.on ? '' : ' off'));
      const t = el('div', 'qtext');
      t.append(el('b', 'alarm-time', a.time), el('span', 'muted', [a.label.replace(' ' + a.time, ''), a.source.name || '', a.ramp ? `langsam lauter (${a.ramp} min) bis ${a.volume} %` : `${a.volume} %`].filter(Boolean).join(' · ')));
      const tog = button(a.on ? 'An' : 'Aus', () => cmd('alarm-on', { id: a.id, on: !a.on }).then(loadAlarms).catch(() => {}), 'pill' + (a.on ? ' on' : ''));
      tog.setAttribute('aria-pressed', a.on ? 'true' : 'false');
      li.append(t, tog, button('Ändern', () => alarmForm(a), 'pill subtle'),
        button('✕', () => { if (confirm(`Wecker ${a.time} löschen?`)) cmd('alarm-remove', a.id).then(loadAlarms).catch(() => {}); }, 'qrm'));
      ul.append(li);
    }
    if (!v.items.length) ul.append(el('li', 'muted', 'Noch kein Wecker.'));
    body.append(ul);
    if (v.next) body.append(el('p', 'muted small', `Nächster: ${new Date(v.next.at).toLocaleString('de-AT', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} – ${v.next.name || 'Musik'}`));
    if (v.items.length < 10) body.append(button('＋ Neuer Wecker', () => alarmForm(null), 'pill primary-pill'));
  }

  async function alarmForm(a) {
    const body = $('x-body'); body.textContent = ''; body.append(el('div', 'spinner'));
    let h = BR.music;
    if (!h) { try { h = await cmd('music-home'); BR.music = h; } catch { h = { radio: false, daily: [], smart: [], playlists: [], mixes: [], genres: [] }; } }
    if (S.x !== 'alarm') return;
    body.textContent = '';
    const form = el('form', 'alarm-form');
    const tf = el('label', 'field'); tf.append(el('span', null, 'Uhrzeit'));
    const time = el('input'); time.type = 'time'; time.required = true; time.value = a?.time || '07:00'; tf.append(time);
    const days = new Set(a ? a.days : [1, 2, 3, 4, 5]);
    const df = el('div', 'field'); df.append(el('span', null, 'Tage (keiner = einmal)'));
    const chips = el('div', 'chips day-chips');
    DAYS.forEach((d, i) => {
      const c = el('button', 'chip', d); c.type = 'button';
      c.toggleAttribute('aria-pressed', days.has(i + 1));
      c.addEventListener('click', () => { if (days.has(i + 1)) days.delete(i + 1); else days.add(i + 1); c.toggleAttribute('aria-pressed', days.has(i + 1)); });
      chips.append(c);
    });
    df.append(chips);
    const mf = el('label', 'field'); mf.append(el('span', null, 'Musik'));
    const sel = el('select'); const srcs = new Map();
    const opt = (group, kind, id, name) => {
      const key = `${kind}|${id ?? ''}`; srcs.set(key, { kind, id: id ?? null, name });
      const o = el('option', null, name); o.value = key; group.append(o);
      if (a && a.source.kind === kind && (a.source.id ?? '') === (id ?? '')) o.selected = true;
    };
    const grp = (label) => { const g = document.createElement('optgroup'); g.label = label; sel.append(g); return g; };
    const g0 = grp('Allgemein');
    if (h.radio) opt(g0, 'radio', null, 'Radio (Zufall, passend gemischt)');
    for (const m of h.mixes || []) opt(g0, m.kind, m.kind === 'mood' ? m.id : null, m.title);
    if (h.daily?.length) { const g = grp('Tagesmixe'); for (const x of h.daily) opt(g, 'playlist', x.id, x.title); }
    const pls = [...(h.smart || []), ...(h.playlists || [])];
    if (pls.length) { const g = grp('Playlists'); for (const x of pls) opt(g, 'playlist', x.id, x.title); }
    if (h.genres?.length) { const g = grp('Genres'); for (const x of h.genres) opt(g, 'genre', x.id, x.title); }
    if (!srcs.size) opt(g0, 'all', null, 'Zufall aus allem');
    mf.append(sel);
    const vf = el('label', 'field'); const vl = el('span', null, '');
    const vol = el('input'); vol.type = 'range'; vol.min = 5; vol.max = 100; vol.step = 5; vol.value = a?.volume || 35;
    const vtxt = () => { vl.textContent = `Lautstärke am Ende: ${vol.value} %`; };
    vol.addEventListener('input', vtxt); vtxt();
    vf.append(vl, vol);
    const rf = el('label', 'field'); rf.append(el('span', null, 'Langsam lauter'));
    const ramp = el('select');
    for (const m of [0, 5, 10, 15, 30]) { const o = el('option', null, m ? `in ${m} Minuten` : 'nein, gleich so laut'); o.value = m; if (m === (a ? a.ramp : 10)) o.selected = true; ramp.append(o); }
    rf.append(ramp);
    const acts = el('div', 'br-actions');
    const save = el('button', 'pill primary-pill', 'Speichern'); save.type = 'submit';
    acts.append(save, button('Abbrechen', (ev) => { ev.preventDefault(); loadAlarms(); }, 'pill subtle'));
    form.append(tf, df, mf, vf, rf, acts);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const src = srcs.get(sel.value);
      const arg = { on: true, time: time.value, days: [...days].sort(), source: src, volume: Number(vol.value), ramp: Number(ramp.value) };
      if (a?.id) arg.id = a.id;
      let v;
      try { v = await cmd('alarm-save', arg); } catch { return; }
      toast('Wecker gespeichert');
      loadAlarms(v);
    });
    body.append(form);
  }

  boot();
})();
