'use strict';
/* Couchdeck – Oberfläche: Lautstärke, Bluetooth, Eingabe, Ereignisse aus dem Hauptprozess, Start (init).
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Lautstärke ----------

/** Lautstärke-Regler: ←/→ oder −/+ ändern, Klick auf den Balken setzt den Wert, A / 🔊 schaltet stumm. */
function volumeControl() {
  const bar = h('i', { style: { width: '0%' } });
  const val = h('span', { class: 'val' }, '–');
  // Maus-Elemente: Klick nicht an die Zeile weitergeben (die würde stumm schalten)
  const mouseOnly = (fn) => (e) => { e.stopPropagation(); e.preventDefault(); fn(e); };
  const minus = h('span', { class: 'volbtn', title: 'Leiser', onclick: mouseOnly(() => step(-1)) }, '−');
  const plus = h('span', { class: 'volbtn', title: 'Lauter', onclick: mouseOnly(() => step(1)) }, '+');
  const track = h('div', { class: 'volbar', onclick: mouseOnly((e) => {
    const r = track.getBoundingClientRect();
    const pct = Math.round(((e.clientX - r.left) / r.width) * 20) * 5; // auf 5 % runden
    queue(() => cd.call('sys:setVolume', pct));
  }) }, bar);
  const icon = h('span', { class: 'volicon', title: 'Stumm', onclick: mouseOnly(() => queue(() => cd.call('sys:toggleMute'))) }, '🔊');
  const node = h('button', { class: 'setting volume focusable', oncdselect: () => queue(() => cd.call('sys:toggleMute')) },
    icon, minus, track, plus, val);
  function show(v) {
    if (!v || v.volume == null) { val.textContent = 'nicht verfügbar'; return; }
    bar.style.width = `${v.mute ? 0 : v.volume}%`;
    val.textContent = v.mute ? 'stumm' : `${v.volume} %`;
    val.classList.toggle('on', !v.mute);
    icon.textContent = v.mute ? '🔇' : '🔊';
  }
  let busy = Promise.resolve();
  function queue(fn) { busy = busy.then(async () => show(await fn().catch(() => null))); }
  function step(dir) { queue(() => cd.call('sys:changeVolume', dir * 5)); }
  node.onAdjust = step;
  node.showVolume = show;
  node.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); wheelVolume(e); }, { passive: false });
  cd.call('sys:volume').then(show).catch(() => show(null));
  return node;
}

/** Mausrad = Lautstärke (in 5-%-Schritten, höchstens alle 120 ms ein Schritt). */
let wheelAt = 0;
function wheelVolume(e) {
  if (!e.deltaY || Date.now() - wheelAt < 120) return;
  wheelAt = Date.now();
  cd.call('sys:changeVolume', e.deltaY < 0 ? 5 : -5).catch(() => {});
}

/**
 * Fortschrittsbalken zum Spulen: Klick/Ziehen mit der Maus springt an die Stelle, am Controller ←/→ = −10/+30 s
 * (wie im Film). Der Balken zeigt während des Ziehens die Zielzeit.
 */
function seekBar(barEl, labelEl) {
  const node = h('button', { class: 'seekbar focusable', title: 'Spulen' }, barEl);
  let drag = null;
  const posAt = (x) => {
    const r = node.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width));
  };
  const preview = (frac) => {
    const d = S.player?.duration || 0;
    barEl.style.width = `${frac * 100}%`;
    if (labelEl && d) labelEl.textContent = `${fmtDur(frac * d)} / ${fmtDur(d)}`;
  };
  node.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); drag = posAt(e.clientX); node.setPointerCapture?.(e.pointerId); preview(drag); });
  node.addEventListener('pointermove', (e) => { if (drag != null) { drag = posAt(e.clientX); preview(drag); } });
  node.addEventListener('pointerup', (e) => {
    if (drag == null) return;
    e.stopPropagation();
    const frac = drag; drag = null;
    const d = S.player?.duration || 0;
    if (d) cd.call('player:seek', { to: Math.round(frac * d) }).catch(() => {});
  });
  node.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  node.onAdjust = (dir) => cd.call('player:seek', { by: dir > 0 ? 30 : -10 }).catch(() => {});
  node.dragging = () => drag != null;
  return node;
}

// ---------- Bluetooth ----------

async function openBluetooth() {
  const panel = h('div', { class: 'panel' });
  const list = h('div', {});
  const status = h('div', { class: 'svc' });
  let scanning = false;

  function draw(devices) {
    list.textContent = '';
    if (!devices.length) list.append(h('div', { class: 'svc' }, 'Keine Geräte gefunden.'));
    for (const d of devices) {
      const icon = /input-gaming/.test(d.icon) ? '🎮' : /audio|headset|headphone/.test(d.icon) ? '🎧'
        : /keyboard/.test(d.icon) ? '⌨️' : /mouse/.test(d.icon) ? '🖱' : '🔹';
      const state = d.paired && !d.bonded ? '⚠ neu koppeln'
        : d.connected ? `● verbunden${d.battery ? ` · ${d.battery} %` : ''}` : d.paired ? 'gekoppelt' : 'neu';
      list.append(h('button', { class: 'setting focusable', data: { mac: d.mac }, oncdselect: () => deviceDialog(d) },
        h('span', {}, `${icon} ${d.name}`), h('span', { class: `val${d.connected ? ' on' : ''}` }, state)));
    }
  }

  async function refresh() {
    try { draw(await cd.call('bt:devices')); } catch (e) { status.textContent = 'Bluetooth nicht verfügbar: ' + e.message; }
  }

  async function scan() {
    if (scanning) return;
    scanning = true;
    status.textContent = 'Suche läuft (30 s) … Gerät jetzt in den Kopplungsmodus versetzen.';
    try { draw(await cd.call('bt:scan')); status.textContent = 'Suche beendet. Gerät auswählen zum Verbinden.'; } catch (e) { status.textContent = e.message; }
    scanning = false;
  }

  function deviceDialog(d) {
    const act = async (fn, label) => {
      status.textContent = `${label} …`;
      showBt();
      try { await fn(); status.textContent = `${d.name}: ${label} erledigt.`; } catch (e) { status.textContent = `${label} fehlgeschlagen: ${e.message}`; }
      refresh();
    };
    const needsPair = !d.paired || !d.bonded;
    const box = h('div', { class: 'dialog' }, h('h2', {}, d.name),
      h('p', {}, needsPair
        ? 'Gerät jetzt in den Kopplungsmodus versetzen (Xbox: Kopplungstaste oben gedrückt halten, bis das Logo schnell blinkt), dann „Koppeln“ wählen.'
        : d.mac),
      h('div', { class: 'actions' },
        needsPair
          ? h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => act(() => cd.call('bt:connect', d.mac), 'Koppeln') }, 'Koppeln')
          : d.connected
          ? h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => act(() => cd.call('bt:disconnect', d.mac), 'Trennen') }, 'Trennen')
          : h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => act(() => cd.call('bt:connect', d.mac), d.paired ? 'Verbinden' : 'Koppeln') }, d.paired ? 'Verbinden' : 'Koppeln'),
        h('button', { class: 'action focusable', oncdselect: () => act(() => cd.call('bt:remove', d.mac), 'Entfernen') }, 'Entfernen'),
        h('button', { class: 'action focusable', oncdselect: showBt }, 'Abbrechen')));
    showOverlay(box, { onAction: (a) => (a === 'back' ? (showBt(), true) : false), hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Zurück']] });
  }

  append(panel,
    h('div', { class: 'panel-head' }, h('h2', {}, 'Bluetooth'),
      h('button', { class: 'chip focusable close', oncdselect: () => openMenu() }, '← Zurück')),
    h('button', { class: 'setting focusable', 'data-autofocus': true, oncdselect: scan },
      h('span', {}, '🔍 Nach neuen Geräten suchen'), h('span', { class: 'val' }, '30 s')),
    status, h('h3', {}, 'Geräte'), list);

  function showBt() {
    showOverlay(panel, {
      onAction: (a) => { if (a === 'back') { openMenu(); return true; } if (a === 'menu' || a === 'home') { closeOverlay(); return true; } return false; },
      hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Zurück']],
    });
  }
  showBt();
  refresh();
}

// ---------- Infos und Menü zur Kachel ----------

/** Info-Fenster zu einer Kachel öffnen; false, wenn es dazu keine Infos gibt. */
function infoFor(card) {
  if (card?.musicMenu) { musicCardMenu(card); return true; }
  if (card?.lazyInfo) {
    card.lazyInfo().then((info) => { if (!S.overlay) showInfo({ ...info, infoCard: card }); })
      .catch((e) => toast('Infos konnten nicht geladen werden: ' + e.message, 'error'));
    return true;
  }
  if (card?.ytItem) { showYtInfo(card); return true; }
  if (card?.item || card?.seerrItem) { showInfo(card); return true; }
  return false;
}

/** Rechtsklick auf eine Kachel: was man damit tun kann. false, wenn es keine Kachel ist. */
function cardMenu(card) {
  if (card?.musicMenu) { musicCardMenu(card); return true; }
  if (card?.queuePayload) { queueDialog(card.queuePayload()); return true; }
  const e = card?.ytItem; const it = card?.item;
  if (!e && !it && !card?.seerrItem && !card?.lazyInfo) return false;
  const open = () => card.dispatchEvent(new CustomEvent('cdselect'));
  const list = [];
  if (e) {
    const chan = ytChannelOf(e);
    list.push([e.kind === 'video' ? '▶ Abspielen' : 'Öffnen', open]);
    if (e.kind === 'video') {
      if (chan) list.push(['Kanal besuchen', () => openChannel(chan)]);
      list.push(['🕒 Später ansehen', () => ytToggleLater(e)], ['Auf Mobilgerät ansehen', () => showYouTubeLink(e.id)]);
    } else list.push(['★ Merken / entfernen', () => ytToggleFavorite(e)]);
  } else {
    const played = it?.UserData?.Played;
    if (it && it.Type !== 'Audio' && PLAYABLE.has(it.Type)) list.push(['▶ Abspielen', () => play([it.Id])], ['Detailseite öffnen', () => openItem(it)]);
    else list.push(['Öffnen', open]);
    if (it?.Type === 'MusicAlbum') list.push(['+ Zur Warteschlange …', () => queueDialog({ ids: [it.Id], title: it.Name })]);
    if (it && ['Movie', 'Episode', 'Series', 'Season'].includes(it.Type)) {
      list.push([played ? '○ Als ungesehen markieren' : '✓ Als gesehen markieren', async () => {
        await call('jf:setPlayed', { id: it.Id, played: !played }); S.stack.at(-1)?.refresh?.();
      }]);
    }
  }
  list.push(['Infos', () => infoFor(card)]);
  const title = e?.title || it?.SeriesName || it?.Name || card.seerrItem?.title || '';
  showOverlay(h('div', { class: 'dialog queue-dialog' }, title ? h('h2', {}, title) : null,
    h('div', { class: 'actions vertical' }, list.map(([label, fn], i) => h('button', {
      class: `action${i ? '' : ' primary'} focusable`, 'data-autofocus': i ? undefined : true, oncdselect: () => { closeOverlay(); fn(); },
    }, label)), h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen'))), {
    centered: true, hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Zurück']],
  });
  return true;
}

// ---------- Eingabe ----------

function handleAction(a, { fromMouse = false } = {}) {
  if (noteActivity()) return; // erste Eingabe beendet nur den Bildschirmschoner
  if (!fromMouse) { document.body.classList.remove('mouse'); hideVCursor(); }
  if ((a === 'lb' || a === 'rb') && !S.overlay && !S.stack.at(-1)?.ownsBumpers) { stepSection(a === 'rb' ? 1 : -1); return; }
  if (bar.active && !S.overlay) { if (barAction(a)) return; if (a === 'menu' || a === 'home') leaveBar(); }
  if (!S.overlay && focused && mini.el?.contains(focused) && miniAction(a)) return;
  if (a === 'playpause' && S.player?.active) { cd.call('player:control', 'toggle'); return; }
  if (S.overlay?.onAction?.(a)) return;
  if (!S.overlay && S.stack.at(-1)?.onAction?.(a)) return;
  if (a === 'north' && !S.overlay && S.auth.loggedIn) { openSectionSearch(); return; } // Y: Suche im aktuellen Bereich
  if (a === 'view' && !S.overlay && S.auth.loggedIn) { enterBar(); return; } // View: Bereichsleiste
  if (a === 'west' && !S.overlay && infoFor(focused)) return;
  if ((a === 'left' || a === 'right') && focused?.onAdjust && activeRoot().contains(focused)) {
    focused.onAdjust(a === 'right' ? 1 : -1);
    return;
  }
  switch (a) {
    case 'up': case 'down': case 'left': case 'right': move(a); break;
    case 'select': if (focused && Date.now() >= selectLockUntil) focused.dispatchEvent(new CustomEvent('cdselect')); break;
    case 'back': if (S.overlay) closeOverlay(); else if (!pop()) backAtRoot(); break;
    case 'menu': if (S.overlay) closeOverlay(); else if (S.auth.loggedIn) openMenu(); break;
    case 'home':
      // Xbox-/Home-Taste: zur Startseite des Bereichs; dort nochmal = Menü
      if (S.overlay) closeOverlay();
      else if (S.auth.loggedIn && (S.stack.length > 1 || !atTop())) goSectionHome();
      else if (S.auth.loggedIn) openMenu();
      break;
    case 'lt': case 'rt': {
      // Trigger: schnell springen – in Reihen 6 Kacheln, in Rastern 3 Zeilen
      const dir = a === 'rt' ? 1 : -1;
      const r = focused?.closest('.row-items');
      if (r) { const cards = [...r.children]; const i = cards.indexOf(focused); setFocus(cards[Math.max(0, Math.min(cards.length - 1, i + dir * 6))]); break; }
      if (focused?.closest('.grid')) { for (let k = 0; k < 3; k++) move(dir > 0 ? 'down' : 'up'); }
      break;
    }
    default: break;
  }
}

cd.on('input', (a) => handleAction(a));

// ---------- Maus ----------
// Welche Daumentaste was tut, steht in src/main/mouse.js (Einstellungen → Maus). Tasten wirken auf die Kachel unter dem
// Zeiger, nicht auf die markierte. yt/item: Maustaste über dem kleinen Video – dann geht es um dieses Video.

function mouseAct(fn, { target = null, yt = null, item = null } = {}) {
  if (noteActivity()) return;
  const el = target?.closest?.('.focusable');
  const card = el && activeRoot().contains(el) ? el : null;
  switch (fn) {
    case 'back': handleAction('back', { fromMouse: true }); break;
    case 'info':
      if (S.overlay) S.overlay.onAction?.('info'); // nochmal: Kanal bzw. Detailseite
      else if (yt) showYtInfo(ytCard(yt));
      else if (item) showInfo(cardFor(item, { onSelect: openItem }));
      else if (card) { setFocus(card, { scroll: false }); infoFor(card); }
      break;
    case 'menu':
      if (!S.overlay && card) { setFocus(card, { scroll: false }); if (cardMenu(card)) break; }
      handleAction('menu', { fromMouse: true });
      break;
    case 'pause': if (S.player?.active) cd.call('player:control', 'toggle').catch(() => {}); break;
    case 'pip': if (S.pip?.active) cd.call('pip:exit').catch(() => {}); break;
    case 'seek-back': case 'seek-forward':
      if (S.player?.active) cd.call('player:seek', { by: fn === 'seek-back' ? -(S.settings?.player?.seekBack || 10) : S.settings?.player?.seekForward || 30 }).catch(() => {});
      break;
    default: break;
  }
}
cd.on('mouse', ({ fn, yt, item }) => mouseAct(fn, { yt, item }));

const MOUSE_BUTTONS = { 1: 'middle', 3: 'back', 4: 'forward' };
document.addEventListener('mousedown', (e) => { if (MOUSE_BUTTONS[e.button]) e.preventDefault(); });
document.addEventListener('mouseup', (e) => {
  const b = MOUSE_BUTTONS[e.button];
  if (!b) return;
  e.preventDefault();
  const { target } = e;
  cd.call('mouse:fn', b).then((fn) => mouseAct(fn, { target })).catch(() => {});
});

/** Seite neben dem kleinen Video öffnen (Info-Tafel im Player): Kanal, Film/Serie oder QR-Code. */
cd.on('open', ({ channel, item, link }) => {
  if (!S.auth.loggedIn) return;
  stopSaver();
  if (S.overlay) closeOverlay();
  if (bar.active) leaveBar();
  if (channel) openChannel(channel);
  else if (item) { switchSection('kino'); if (S.stack.at(-1)?.itemId !== item.Id) openItem(item); }
  else if (link) showYouTubeLink(link);
});

const KEYMAP = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'select', Escape: 'back', BrowserBack: 'back', ContextMenu: 'menu', F1: 'menu', Home: 'home',
  PageUp: 'lb', PageDown: 'rb',
};
// Lautstärketasten / USB-Drehregler: Systemlautstärke (dieselbe wie Menü und Controller)
const VOLUME_KEYS = { AudioVolumeUp: 2, AudioVolumeDown: -2 };
let volToastTimer = null;
async function volumeKey(e) {
  e.preventDefault();
  const v = e.key === 'AudioVolumeMute' ? await cd.call('sys:toggleMute') : await cd.call('sys:changeVolume', VOLUME_KEYS[e.key]);
  document.querySelectorAll('.setting.volume').forEach((n) => n.showVolume?.(v));
  clearTimeout(volToastTimer);
  volToastTimer = setTimeout(() => toast(v.mute ? 'Stumm' : `Lautstärke ${v.volume} %`), 150);
}

document.addEventListener('keydown', (e) => {
  if (noteActivity()) { e.preventDefault(); return; }
  if (e.key in VOLUME_KEYS || e.key === 'AudioVolumeMute') { volumeKey(e).catch(() => {}); return; }
  const scr = S.stack.at(-1);
  if (scr?.keyboard && !S.overlay) {
    if (e.key === 'Backspace') { scr.keyboard.backspace(); e.preventDefault(); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) { scr.keyboard.type(e.key); e.preventDefault(); return; }
  }
  if (e.key === 'Backspace') { handleAction('back'); e.preventDefault(); return; }
  const a = KEYMAP[e.key];
  if (a) { e.preventDefault(); handleAction(a); }
});
// Maus (z. B. beim Entwickeln) funktioniert ebenfalls
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const { target } = e;
  cd.call('mouse:fn', 'right').then((fn) => mouseAct(fn, { target })).catch(() => {});
});
document.addEventListener('mousemove', () => { document.body.classList.add('mouse'); noteActivity(); });
document.getElementById('overlay').addEventListener('click', (e) => {
  if (e.target.id === 'overlay') closeOverlay();
});
document.addEventListener('click', (e) => {
  const f = e.target.closest('.focusable');
  if (f && activeRoot().contains(f)) { setFocus(f, { scroll: false }); f.dispatchEvent(new CustomEvent('cdselect')); }
});

// ---------- Ereignisse aus dem Hauptprozess ----------

cd.on('toast', ({ text, kind }) => toast(text, kind));

// „Deine Anfrage ist da“: Dialog mit „Jetzt ansehen“ – nie über einem laufenden Video, dann erst danach
const readyQueue = [];
function showRequestReady() {
  const p = S.player || {};
  const videoRunning = p.video?.active && p.front !== 'music';
  if (!readyQueue.length || S.overlay || videoRunning || !S.auth.loggedIn) return;
  const x = readyQueue.shift();
  const next = () => setTimeout(showRequestReady, 600);
  const box = h('div', { class: 'dialog' }, h('h2', {}, '✨ Deine Anfrage ist da'),
    h('p', {}, `„${x.title}“ kann jetzt angeschaut werden.`),
    h('div', { class: 'actions' },
      h('button', { class: 'action focusable', oncdselect: () => { closeOverlay(); next(); } }, 'Später'),
      h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => {
        closeOverlay(); stopSaver(); push(detailScreen({ Id: x.jellyfinId }));
      } }, 'Jetzt ansehen')));
  showOverlay(box, { centered: true, onAction: (a) => (a === 'back' ? (closeOverlay(), next(), true) : false),
    hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Später']] });
}
cd.on('request-ready', (x) => {
  if (!x?.jellyfinId || readyQueue.some((q) => q.jellyfinId === x.jellyfinId)) return;
  readyQueue.push(x);
  showRequestReady();
});
playerWatchers.add((p) => { if (!p.video?.active) setTimeout(showRequestReady, 1500); });

cd.on('update', (s) => {
  if (s?.update) toast(`Neue Couchdeck-Version ${s.latest} – auf dem NAS die App aktualisieren`);
});
cd.on('youtube-bot-check', (p) => (typeof p === 'object' && p ? showYouTubeLink(p.id, true, p.signedIn, p.vpn) : showYouTubeLink(p, true)));
cd.on('youtube-login', (p) => ytLoginEvent(p));
cd.on('auth', (a) => {
  const was = S.auth.loggedIn;
  S.auth = a;
  if (a.loggedIn && !was) { toast(`Angemeldet als ${a.userName}`); closeOverlay(); resetAllSections(); S.section = 'kino'; markSection(); bar.el.hidden = false; replaceRoot(homeScreen()); }
  if (!a.loggedIn && was) { closeOverlay(); resetAllSections(); bar.el.hidden = true; void updateMediaFree(); replaceRoot(loginScreen()); }
});
cd.on('player-state', (p) => { S.player = p; drawMini(p); for (const fn of playerWatchers) fn(p); if (p.active) stopSaver(); else resetIdle(); });
cd.on('player-queue', (q) => { for (const fn of queueWatchers) fn(q); });
// Zeiger vom Touchpad der Weboberfläche: der Hauptprozess schickt echte Mausereignisse, hier wird er nur gezeichnet
const vcursor = document.getElementById('vcursor');
let vcursorTimer = 0;
function hideVCursor() { clearTimeout(vcursorTimer); vcursor.hidden = true; }
cd.on('pointer', (p) => {
  vcursor.style.transform = `translate(${p.x}px, ${p.y}px)`;
  vcursor.hidden = false;
  if (p.click === 'right') { document.body.classList.add('mouse'); handleAction('back', { fromMouse: true }); } // zwei Finger = Zurück
  if (p.click) { vcursor.classList.remove('click'); void vcursor.offsetWidth; vcursor.classList.add('click'); }
  clearTimeout(vcursorTimer);
  vcursorTimer = setTimeout(() => { vcursor.hidden = true; }, 6000);
});
// Mausrad vom Touchpad (zwei Finger): erst als wheel-Ereignis an das Element unter dem Zeiger (z. B. Lautstärke),
// sonst das nächste scrollbare Element darüber scrollen
cd.on('pointer-wheel', ({ x, y, dx, dy }) => {
  const el = document.elementFromPoint(x, y);
  if (!el) return;
  const ev = new WheelEvent('wheel', { deltaX: dx, deltaY: dy, deltaMode: 0, clientX: x, clientY: y, bubbles: true, cancelable: true });
  if (!el.dispatchEvent(ev)) return;
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const canY = /auto|scroll/.test(cs.overflowY) && n.scrollHeight > n.clientHeight;
    const canX = /auto|scroll/.test(cs.overflowX) && n.scrollWidth > n.clientWidth;
    if (canY || canX) { n.scrollBy({ left: canX ? dx : 0, top: canY ? dy : 0, behavior: 'smooth' }); return; }
  }
});
// Bild-in-Bild: Oberfläche rückt nach links, rechts steht oben das kleine Video, darunter die Leiste
cd.on('pip', (st) => {
  S.pip = st;
  const on = !!st?.active && !!st.rect;
  document.body.classList.toggle('pip', on);
  if (on) {
    const r = st.rect; const st2 = document.body.style;
    st2.setProperty('--pip-col', `${r.column}px`); st2.setProperty('--pip-w', `${r.w}px`);
    st2.setProperty('--pip-top', `${r.margin + r.h + 16}px`); st2.setProperty('--pip-margin', `${r.margin}px`);
  }
  drawMini(S.player);
  if (!on && focused && mini.el?.contains(focused)) leaveMini();
  // Fenster wurde schmaler: Fokus sichtbar halten
  if (focused && !mini.el?.contains(focused)) focused.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
});
cd.on('volume', (v) => { document.querySelectorAll('.setting.volume').forEach((n) => n.showVolume?.(v)); });
let refreshTimer = null;
cd.on('refresh', () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (!S.overlay) S.stack.at(-1)?.refresh?.(); }, 800);
});

function tickClock() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

// Lebenszeichen für die Selbstheilung: Herzschlag + Alter des letzten gezeichneten Bildes
let lastRaf = performance.now();
(function rafLoop() { lastRaf = performance.now(); requestAnimationFrame(rafLoop); }());
setInterval(() => { cd.call('app:heartbeat', { rafAge: Math.round(performance.now() - lastRaf) }).catch(() => {}); }, 5000);

(async function init() {
  tickClock(); setInterval(tickClock, 10000);
  setInterval(updateMediaFree, 60000);
  const st = await cd.call('app:state');
  S.auth = st.auth;
  S.settings = st.settings;
  S.container = st.container === true;
  S.nd = await cd.call('nd:status').catch(() => null);
  buildSectionBar();
  S.section = 'kino';
  markSection();
  bar.el.hidden = !st.auth.loggedIn;
  resetIdle();
  S.imgBase = await cd.call('jf:imageBase');
  replaceRoot(st.auth.loggedIn ? homeScreen() : loginScreen());
  if (st.auth.loggedIn) setTimeout(() => cd.call('web:pending').catch(() => {}), 1500); // „startet dann von selbst“
  setTimeout(() => document.getElementById('splash')?.classList.add('gone'), 600);
  setTimeout(() => document.getElementById('splash')?.remove(), 1500);
}());
