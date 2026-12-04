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
    $('seek-fill').style.width = pct + '%';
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
      if (!now.music && S.side !== 'info') openNowSheet('info');
      if (now.music && S.side === 'info') openNowSheet('queue');
    }
  }

  // Spulen per Tippen auf die Zeitleiste
  $('seek').addEventListener('click', (e) => {
    const now = S.state?.now; if (!now?.duration) return;
    const r = $('seek').getBoundingClientRect();
    const to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * now.duration;
    cmd('seek', { to: Math.round(to), target: now.front }).catch(() => {});
  });
  for (const b of document.querySelectorAll('[data-seek]')) b.addEventListener('click', () => cmd('seek', { by: Number(b.dataset.seek), target: S.state?.now?.front }).catch(() => {}));

  $('shuffle').addEventListener('click', () => cmd('shuffle', !S.state?.queue?.shuffle).catch(() => {}));
  const REPEAT_NEXT = { off: 'all', all: 'one', one: 'radio', radio: 'off' };
  $('repeat').addEventListener('click', () => cmd('repeat', REPEAT_NEXT[S.state?.queue?.repeat || 'off'] || 'off').catch(() => {}));
  const stop = () => cmd('control', { cmd: 'stop', target: S.state?.now?.front }).catch(() => {});
  $('stop').addEventListener('click', stop);
  $('stop-video').addEventListener('click', stop);
  $('lyrics-open').addEventListener('click', () => openNowSheet('lyrics'));
  $('info-open').addEventListener('click', () => openNowSheet('info'));
  const openNext = () => openNowSheet(S.state?.now?.music === false ? 'info' : 'queue');
  $('next-tile').addEventListener('click', openNext);
  $('next-tile').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNext(); } });

  // Blatt: Warteschlange / Liedtext (Musik) bzw. Infos (Film)
  function openNowSheet(side) {
    S.side = side;
    const info = side === 'info';
    document.querySelector('.side-tabs').hidden = info;
    $('info-head').hidden = !info;
    for (const x of document.querySelectorAll('.side-tab')) x.toggleAttribute('aria-current', x.dataset.side === side);
    $('queue').hidden = side !== 'queue';
    $('lyrics').hidden = side !== 'lyrics';
    $('info').hidden = !info;
    $('now-sheet').hidden = false;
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

  const BR = { scope: 'all', q: '', seq: 0, home: null, stack: [], focus: null };
  const imgSrc = (x, s = 300) => (!x ? null : /^https:\/\//.test(x) ? x : coverUrl(x, s));
  const SEERR_LABEL = { 2: 'Angefragt', 3: 'In Bearbeitung', 4: 'Teilweise da', 5: 'In der Mediathek' };
  const REQ_LABEL = { 1: 'wartet auf Freigabe', 2: 'freigegeben', 3: 'abgelehnt', 4: 'fehlgeschlagen', 5: 'erledigt' };
  const WISH_LABEL = { have: 'Schon da', partial: 'Teilweise da', 'partial-off': 'Teilweise da', missing: 'Wird gesucht', searching: 'Wird gesucht', off: 'In Lidarr, nicht gesucht', loading: 'Lädt herunter', gone: 'Nicht mehr in Lidarr' };
  const PLACEHOLDER = { all: 'Filme, Serien, Musik …', video: 'Film oder Serie', music: 'Album, Künstler, Titel', youtube: 'Auf YouTube suchen', lidarr: 'Album oder Künstler (MusicBrainz)' };
  const canBrowse = () => S.rights?.has('browse');

  function img(src, cls, fallback) {
    if (src) { const i = el('img', cls); i.alt = ''; i.loading = 'lazy'; i.decoding = 'async'; i.src = src; i.addEventListener('error', () => { i.replaceWith(el('div', cls + ' none', fallback)); }); return i; }
    return el('div', cls + ' none', fallback);
  }
  const BR_ICON = { jf: '🎞', music: '♪', yt: '▶', seerr: '＋', lidarr: '💿' };

  function tile(it, { wide = false, push = false } = {}) {
    const b = el('button', 'ptile' + (wide || it.type === 'yt' || it.kind === 'episode' ? ' wide' : '') + (it.type === 'music' ? ' square' : ''));
    const box = el('div', 'tile-img');
    box.append(img(imgSrc(it.image, wide ? 480 : 300), 'tile-pic', BR_ICON[it.type] || '•'));
    const badge = it.type === 'seerr' ? SEERR_LABEL[it.status] : it.type === 'lidarr' ? WISH_LABEL[it.state] : it.later ? '📌' : null;
    if (badge) box.append(el('span', 'tile-badge', badge));
    if (it.progress > 0 && it.progress < 1) { const p = el('div', 'tile-prog'); const f = el('div'); f.style.width = Math.round(it.progress * 100) + '%'; p.append(f); box.append(p); }
    if (it.duration && it.type === 'yt') box.append(el('span', 'tile-dur', fmt(it.duration)));
    b.append(box, el('b', null, it.title || '–'), el('span', null, it.sub || ''));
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
    $('br-q').placeholder = PLACEHOLDER[BR.scope];
    if (BR.q) return runSearch();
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
  function closeBrSheet() { $('br-sheet').hidden = true; BR.stack = []; BR.current = null; if (S.tab === 'home') loadHome(); }
  $('br-close').addEventListener('click', closeBrSheet);
  $('br-back').addEventListener('click', () => { const prev = BR.stack.pop(); if (prev) { BR.current = prev; $('br-back').hidden = !BR.stack.length; renderBrSheet(prev); } });
  $('br-sheet').addEventListener('click', (ev) => { if (ev.target === $('br-sheet')) closeBrSheet(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (!$('br-sheet').hidden) closeBrSheet();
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
