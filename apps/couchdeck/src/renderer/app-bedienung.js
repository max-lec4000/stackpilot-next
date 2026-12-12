'use strict';
/* Couchdeck – Oberfläche: Mini-Player, Ladeanzeige, globale Tasten-Helfer, Menü.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Mini-Player (Wiedergabe ohne Bild, z. B. Musik) ----------

const mini = { el: null, btns: [] };

function drawMini(p) {
  mini.el ||= document.getElementById('mini');
  // Bild-in-Bild: oben das Video (p.video), darunter ggf. die Musik (p.music) – zwei Player, einer hörbar
  const v = p?.video; const m = p?.music;
  const pip = !!(v?.active && S.pip?.active);
  const show = pip || (!!(p?.active && p.audio) && !S.stack.at(-1)?.nowPlaying); // in „Läuft gerade“ steht alles schon groß
  mini.el.hidden = !show;
  if (!show) { if (focused && mini.el.contains(focused)) leaveMini(); return; }
  if (!mini.audioBtns) {
    // target: Musik-Knöpfe steuern immer die Musik, PiP-Knöpfe das Video (zwei Player, siehe playback.js)
    const ctl = (label, cmd, title, target = 'music') => {
      const run = () => (cmd === 'pip-exit' ? cd.call('pip:exit') : cd.call('player:control', { cmd, target }));
      const b = h('button', { class: 'mini-btn', title, onclick: (e) => { e.stopPropagation(); run(); } }, label);
      b.addEventListener('cdselect', run);
      return b;
    };
    mini.title = h('div', { class: 'mini-title' });
    mini.time = h('div', { class: 'mini-time' });
    mini.bar = h('i');
    const openBig = () => { if (!S.stack.at(-1)?.nowPlaying) push(nowPlayingScreen()); };
    mini.bigBtn = h('button', { class: 'mini-btn', title: 'Groß anzeigen', onclick: (e) => { e.stopPropagation(); openBig(); } }, '⤢');
    mini.bigBtn.addEventListener('cdselect', openBig);
    mini.audioBtns = [mini.bigBtn, ctl('⏮', 'prev'), ctl('⏯', 'toggle'), ctl('⏭', 'next'), ctl('⏹', 'stop')];
    const openJam = async () => {
      if (mini.jamBtn.disabled) return;
      mini.jamBtn.disabled = true;
      try {
        S.jam = await call('jam:from-player');
        if (S.jam?.skipped) toast(`${S.jam.skipped} Titel sind nicht für den Jam freigegeben und wurden übersprungen`);
        if (!S.stack.at(-1)?.node.classList.contains('jam-screen')) push(jamScreen());
        else focusFirst(S.stack.at(-1));
      } catch { /* call zeigt den Fehler */ } finally { mini.jamBtn.disabled = false; }
    };
    mini.jamBtn = h('button', { class: 'mini-btn mini-jam', onclick: e => { e.stopPropagation(); openJam(); }, oncdselect: openJam });
    mini.audioBtns.push(mini.jamBtn);
    mini.pipBtns = [ctl('⤢ Vollbild', 'pip-exit', 'Bild-in-Bild beenden: zurück ins Vollbild', 'video'), ctl('⏯', 'toggle', 'Pause', 'video'), ctl('⏹ Beenden', 'stop', 'Wiedergabe beenden', 'video')];
    mini.btnBox = h('div', { class: 'mini-btns' });
    const miniProg = h('div', { class: 'mini-prog', title: 'Spulen', onclick: (e) => {
      e.stopPropagation();
      const r = miniProg.getBoundingClientRect(); const d = mini.topDuration || 0;
      const target = mini.el.classList.contains('pip') ? 'video' : 'music';
      if (d) cd.call('player:seek', { to: Math.round(((e.clientX - r.left) / r.width) * d), target }).catch(() => {});
    } }, mini.bar);
    mini.el.append(h('div', { class: 'mini-eq' }, [1, 2, 3, 4].map(() => h('i'))),
      h('div', { class: 'mini-info', onclick: () => { if (!mini.el.classList.contains('pip')) openBig(); } }, mini.title, miniProg, mini.time), mini.btnBox);
    // Bild-in-Bild mit Musik: eigene Zeile unter dem Video. ⏯ tauscht – Musik spielt, Video pausiert (und umgekehrt).
    mini.mCover = h('div', { class: 'mini-cover' });
    mini.mTitle = h('div', { class: 'mini-title' });
    mini.mTime = h('div', { class: 'mini-time' });
    mini.mBar = h('i');
    mini.musicBtns = [ctl('⏮', 'prev', 'Vorheriger Titel'), ctl('⏯', 'toggle', 'Musik abspielen – das Video pausiert'), ctl('⏭', 'next', 'Nächster Titel'), ctl('⏹', 'stop', 'Musik beenden')];
    const mProg = h('div', { class: 'mini-prog', title: 'Spulen', onclick: (e) => {
      e.stopPropagation();
      const r = mProg.getBoundingClientRect(); const d = S.player?.music?.duration || 0;
      if (d) cd.call('player:seek', { to: Math.round(((e.clientX - r.left) / r.width) * d), target: 'music' }).catch(() => {});
    } }, mini.mBar);
    mini.musicRow = h('div', { class: 'mini-music' }, mini.mCover,
      h('div', { class: 'mini-music-info', onclick: () => { if (!S.stack.at(-1)?.nowPlaying) push(nowPlayingScreen()); } }, mini.mTitle, mProg, mini.mTime),
      h('div', { class: 'mini-btns' }, ...mini.musicBtns));
    mini.musicRow.hidden = true;
    mini.el.append(mini.musicRow);
    mini.el.addEventListener('wheel', (e) => { e.preventDefault(); wheelVolume(e); }, { passive: false });
  }
  const want = pip ? mini.pipBtns : mini.audioBtns;
  mini.jamBtn.textContent = S.jam?.active ? 'Jam öffnen' : 'Jam starten';
  if (mini.btns !== want) { mini.btns = want; mini.btnBox.replaceChildren(...want); }
  mini.el.classList.toggle('pip', pip);
  const top = pip ? v : p;
  const loud = (role, x) => (pip && m && p.front === role && !x.paused ? '🔊 ' : '');
  mini.topDuration = top.duration || 0;
  mini.title.textContent = loud('video', top) + (top.title || '');
  mini.time.textContent = `${fmtDur(top.pos)} / ${fmtDur(top.duration)}${top.paused ? ' · Pause' : ''}`;
  mini.bar.style.width = top.duration ? `${(top.pos / top.duration) * 100}%` : '0%';
  mini.el.classList.toggle('paused', !!top.paused);
  const withMusic = pip && !!m;
  if (mini.musicRow.hidden === withMusic) {
    mini.musicRow.hidden = !withMusic;
    if (!withMusic && focused && mini.musicRow.contains(focused)) setFocus(mini.btns[0]);
  }
  if (withMusic) {
    const cover = m.cover ? ndCover(m.cover, 120) : img(m.albumId || m.itemId, 'Primary', null, 120);
    if (mini.mCover.dataset.src !== cover) { mini.mCover.dataset.src = cover; mini.mCover.style.backgroundImage = cover ? `url("${cover}")` : ''; }
    mini.mTitle.textContent = loud('music', m) + (m.title || '');
    mini.mTime.textContent = `${fmtDur(m.pos)} / ${fmtDur(m.duration)}${m.paused ? ' · Pause' : ''}`;
    mini.mBar.style.width = m.duration ? `${(m.pos / m.duration) * 100}%` : '0%';
    mini.musicRow.classList.toggle('paused', !!m.paused);
  }
}

function enterMini() {
  if (mini.el?.hidden !== false) return false;
  mini.back = focused;
  setFocus(mini.el.classList.contains('pip') ? mini.btns[0] : mini.btns[2]); // Musik: auf ⏯
  return true;
}

function leaveMini() {
  const back = mini.back && document.contains(mini.back) ? mini.back : null;
  if (back) setFocus(back, { scroll: false }); else focusFirst(S.stack.at(-1));
}

/** Steuerung innerhalb des Mini-Players. */
function miniAction(a) {
  // Bild-in-Bild mit Musik: zwei Zeilen (Video oben, Musik darunter), ↑/↓ wechselt
  const rows = [mini.btns, ...(mini.musicRow && !mini.musicRow.hidden ? [mini.musicBtns] : [])];
  const r = rows.findIndex((row) => row.includes(focused));
  if (r < 0) return false;
  const pip = mini.el.classList.contains('pip');
  if (pip && rows.length > 1 && (a === 'down' || a === 'up')) {
    const to = rows[Math.max(0, Math.min(rows.length - 1, r + (a === 'down' ? 1 : -1)))];
    const k = Math.min(rows[r].indexOf(focused), to.length - 1);
    setFocus(to[Math.max(0, k)]);
    return true;
  }
  if (r === 1) {
    const j = mini.musicBtns.indexOf(focused);
    if (a === 'left' && j === 0) { leaveMini(); return true; }
    if (a === 'left' || a === 'right') { setFocus(mini.musicBtns[Math.max(0, Math.min(mini.musicBtns.length - 1, j + (a === 'right' ? 1 : -1)))]); return true; }
    if (a === 'back') { leaveMini(); return true; }
    if (a === 'select') { focused.dispatchEvent(new CustomEvent('cdselect')); return true; }
    return a === 'down' || a === 'up';
  }
  const i = mini.btns.indexOf(focused);
  if (pip && a === 'left' && i === 0) { leaveMini(); return true; } // Bild-in-Bild: links zurück in die Oberfläche
  if (a === 'left' || a === 'right') { setFocus(mini.btns[Math.max(0, Math.min(mini.btns.length - 1, i + (a === 'right' ? 1 : -1)))]); return true; }
  if ((a === 'up' && !pip) || a === 'back') { leaveMini(); return true; }
  if (a === 'select') { focused.dispatchEvent(new CustomEvent('cdselect')); return true; }
  if (a === 'down' || a === 'up') return true;
  return false;
}

// ---------- Ladeanzeige beim Start der Wiedergabe (mit Abbrechen) ----------

let loadingBox = null; let loadingTimer = null;
function showLoading(l) {
  if (!l) {
    clearInterval(loadingTimer); loadingTimer = null;
    if (loadingBox && S.overlay?.node.contains(loadingBox)) closeOverlay();
    loadingBox = null;
    return;
  }
  const secs = h('div', { class: 'load-secs' });
  const hintEl = h('p', { class: 'load-hint' });
  loadingBox = h('div', { class: 'dialog loading-box' },
    h('div', { class: 'spinner' }),
    h('h2', {}, l.title ? `„${l.title}“ wird geladen …` : 'Wird geladen …'),
    secs, hintEl,
    h('div', { class: 'actions' }, h('button', { class: 'action focusable', 'data-autofocus': true, oncdselect: cancel }, '✕ Abbrechen')));
  function cancel() { cd.call('player:stop').catch(() => {}); showLoading(null); toast('Abgebrochen'); }
  showOverlay(loadingBox, {
    centered: true,
    onAction: (a) => { if (a === 'back' || a === 'select' || a === 'home') { cancel(); return true; } return true; },
    hints: () => [['B', 'b', 'Abbrechen']],
  });
  const t0 = l.since || Date.now();
  clearInterval(loadingTimer);
  loadingTimer = setInterval(() => {
    const s = Math.round((Date.now() - t0) / 1000);
    secs.textContent = `${s} s`;
    hintEl.textContent = s > 20 ? 'Das dauert ungewöhnlich lange – du kannst jederzeit abbrechen.' : '';
  }, 500);
}
cd.on('player-loading', showLoading);

// ---------- Globale Tasten-Helfer ----------

function atTop() {
  const sc = S.stack.at(-1)?.node.querySelector('.scroll');
  const first = S.stack.at(-1) && focusables(S.stack.at(-1).node)[0];
  return (!sc || sc.scrollTop < 20) && (!first || focused === first);
}

/** B auf einer Startseite: erst nach oben zum ersten Element, dann in die Bereichsleiste. */
function backAtRoot() {
  if (!S.auth.loggedIn) return;
  if (!atTop()) {
    const root = S.stack.at(-1);
    root.node.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    focusFirst(root);
  } else enterBar();
}

/** Y: Suche passend zum Bereich – von jeder Seite aus. */
function openSectionSearch() {
  const top = S.stack.at(-1);
  if (top?.keyboard) return; // schon in einer Suche (dort ist Y = Leerzeichen)
  if (S.section === 'yt') push(ytSearchScreen());
  else push(searchScreen());
}

// ---------- Menü (Overlay) ----------

function closeOverlay() {
  if (!S.overlay) return;
  S.overlay.destroy?.();
  const last = S.overlay.lastFocus;
  S.overlay = null;
  const o = $('#overlay'); o.hidden = true; o.textContent = '';
  if (last && document.contains(last)) setFocus(last, { scroll: false }); else focusFirst(S.stack.at(-1));
  updateHints();
}

function showOverlay(content, opts = {}) {
  const lastFocus = S.overlay ? S.overlay.lastFocus : focused;
  if (S.overlay) S.overlay.destroy?.();
  const o = $('#overlay'); o.textContent = ''; o.append(content); o.hidden = false;
  o.classList.toggle('centered', !!opts.centered);
  S.overlay = { node: o, lastFocus, ...opts };
  const first = o.querySelector('.focusable[data-autofocus]') || focusables(o)[0];
  if (first) setFocus(first, { scroll: false });
  updateHints();
}

/** A kurz sperren (z. B. direkt nach einer Anfrage, während die Seite neu aufgebaut wird). */
let selectLockUntil = 0;
function lockSelect(ms) { selectLockUntil = Math.max(selectLockUntil, Date.now() + ms); }

function confirmDialog(title, text, okLabel, onOk) {
  const prev = S.overlay;
  const back = () => { if (prev?.reopen) prev.reopen(); else closeOverlay(); };
  const box = h('div', { class: 'dialog' }, h('h2', {}, title), h('p', {}, text),
    h('div', { class: 'actions' },
      h('button', { class: 'action focusable', 'data-autofocus': true, oncdselect: back }, 'Abbrechen'),
      h('button', { class: 'action primary focusable', oncdselect: () => { closeOverlay(); onOk(); } }, okLabel)));
  showOverlay(box, { onAction: (a) => (a === 'back' ? (back(), true) : false), hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Abbrechen']] });
}

async function openMenu() {
  const panel = h('div', { class: 'panel' });
  let timer = null;
  const toggle = (label, section, key) => {
    const b = h('button', { class: 'setting focusable', oncdselect: async () => {
      const v = !S.settings[section][key];
      S.settings[section] = await call('sys:setting', { section, key, value: v });
      draw();
    } });
    const draw = () => {
      const on = !!S.settings[section][key];
      b.textContent = '';
      b.append(h('span', {}, label), h('span', { class: `val${on ? ' on' : ''}` }, on ? 'An' : 'Aus'));
    };
    draw();
    return b;
  };

  const audioBox = h('div', {}, h('div', { class: 'empty', style: { padding: '0.4rem 0' } }, 'Lade …'));
  const volRow = volumeControl();
  const btRow = h('button', { class: 'setting focusable', oncdselect: openBluetooth },
    h('span', {}, '🎮 Bluetooth-Geräte'), h('span', { class: 'val' }, 'Controller, Kopfhörer …'));
  const statBox = h('div', { class: 'stat-grid' });
  const svcBox = h('div', {});

  async function loadAudio() {
    try {
      const { sinks, default: def } = await cd.call('sys:sinks');
      audioBox.textContent = '';
      if (!sinks.length) audioBox.append(h('div', { class: 'svc' }, 'Keine Audioausgänge gefunden'));
      for (const s of sinks) {
        const icon = { airplay: '📡', monitor: '🖥', bluetooth: '🎧' }[s.kind] || '🔊';
        audioBox.append(h('button', { class: 'setting focusable', oncdselect: async () => {
          await call('sys:setSink', s.name); toast(`Audio: ${s.description}`); loadAudio();
        } }, h('span', {}, `${icon} ${s.description}`), h('span', { class: `val${s.name === def ? ' on' : ''}` }, s.name === def ? '● aktiv' : '')));
      }
    } catch { audioBox.textContent = 'Audio nicht verfügbar'; }
  }

  async function loadStatus() {
    try {
      const st = await cd.call('sys:status');
      statBox.textContent = '';
      const memUsed = st.memory.total - st.memory.free;
      const disks = st.storage ? [
        [st.storage.shared ? 'System- und Medienspeicher' : 'Medienspeicher', st.storage.media],
        ['Systemspeicher', st.storage.system],
      ].filter(([, usage]) => usage) : [];
      statBox.append(
        h('div', { class: 'stat' }, h('b', {}, `${Math.round((st.load.l1 / st.load.cores) * 100)} %`), h('span', {}, 'CPU-Last')),
        h('div', { class: 'stat' }, h('b', {}, st.temp != null ? `${Math.round(st.temp)} °C` : '–'), h('span', {}, 'Temperatur')),
        h('div', { class: 'stat' }, h('b', {}, bytes(memUsed)), h('span', {}, `von ${bytes(st.memory.total)} RAM`)),
        ...(disks.length ? disks.map(([name, usage]) => h('div', { class: 'stat' },
          h('b', {}, usage.parts ? `${bytesDec(usage.freeBytes)} frei`
            : usage.usedBytes != null && usage.totalBytes != null ? `${bytes(usage.usedBytes)} von ${bytes(usage.totalBytes)} belegt` : 'Belegung unbekannt'),
          h('span', {}, usage.parts ? [name, ...usage.parts.map((p) => `${MEDIA_NAMES[p.dir.split('/').pop()] || p.dir.split('/').pop()} ${bytesDec(p.usedBytes)}`)].join(' · ') : name,
            ['warning', 'critical'].includes(usage.state) ? ' · Platz wird knapp' : ''))) :
          (st.disks?.length ? st.disks : [{ mount: '/', ...st.disk }]).map((d) => h('div', { class: 'stat' },
          h('b', {}, d.free != null ? bytes(d.free) : '–'), h('span', {}, `frei auf ${d.mount} (${d.total ? Math.round((1 - d.free / d.total) * 100) : '–'} % belegt)`)))));
      const svcs = await cd.call('sys:services');
      svcBox.textContent = '';
      for (const s of svcs) {
        svcBox.append(h('div', { class: 'svc' }, h('span', { class: `dot${s.up ? ' up' : ''}` }), s.name,
          h('span', { class: 'ms' }, s.up ? `${s.ms} ms` : s.error)));
      }
    } catch { /* still */ }
  }

  panel.append(
    h('div', { class: 'panel-head' }, h('h2', {}, 'Menü'),
      h('button', { class: 'chip focusable close', oncdselect: closeOverlay }, '✕ Schließen')),
    h('h3', {}, 'Lautstärke'), volRow,
    h('h3', {}, 'Audioausgang'), audioBox,
    ...(S.container ? [] : [h('h3', {}, 'Geräte'), btRow]),
    h('h3', {}, 'Wiedergabe'),
    toggle('Nächste Folge automatisch', 'player', 'autoplayNext'),
    toggle('Intro automatisch überspringen', 'player', 'autoSkipIntro'),
    h('h3', {}, 'Server'), statBox, svcBox,
    h('h3', {}, 'Mobilgeräte'),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); openWebDialog(); } },
      h('span', {}, '📲 Weboberfläche'), h('span', { class: `val${S.web?.running ? ' on' : ''}` }, S.web?.running ? `An · ${S.web.devices.length} ${S.web.devices.length === 1 ? 'Gerät' : 'Geräte'}` : 'Aus')),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); push(sentScreen()); } },
      h('span', {}, '📥 Geschickt'), h('span', { class: 'val' }, 'Fotos, PDFs, Links vom Mobilgerät')),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); openCastDialog(); } },
      h('span', {}, '📱 YouTube vom Mobilgerät streamen'), h('span', { class: 'val' }, 'Einrichten, TV-Code')),
    h('h3', {}, 'Konto & System'),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); push(settingsScreen()); } },
      h('span', {}, '⚙ Einstellungen'), h('span', { class: 'val' }, 'Ton, Wiedergabe, Aussehen')),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); push(controlsScreen()); } },
      h('span', {}, '🎮 Tastenbelegung'), h('span', { class: 'val' }, 'Übersicht aller Tasten')),
    h('button', { class: 'setting focusable', oncdselect: () => { closeOverlay(); replaceRoot(homeScreen()); } }, h('span', {}, '⟳ Startseite neu laden')),
    h('button', { class: 'setting focusable', oncdselect: () => confirmDialog('Abmelden?', `Couchdeck wird von ${S.auth.userName} abgemeldet.`, 'Abmelden', () => cd.call('jf:logout')) },
      h('span', {}, '⎋ Abmelden'), h('span', { class: 'val' }, S.auth.userName || '')),
    h('button', { class: 'setting focusable', oncdselect: () => cd.call('app:restart') }, h('span', {}, '↻ Couchdeck neu starten')),
    ...(S.container ? [] : [
      h('button', { class: 'setting danger focusable', oncdselect: () => confirmDialog('Server neu starten?',
        'Der Server startet neu. Jellyfin und alle anderen Dienste sind für ein paar Minuten nicht erreichbar.', 'Neu starten', () => cd.call('sys:power', 'reboot')) },
      h('span', {}, '⟲ Server neu starten')),
      h('button', { class: 'setting danger focusable', oncdselect: () => confirmDialog('Server herunterfahren?',
        'Der Server wird ausgeschaltet. Jellyfin und alle anderen Dienste sind dann nicht mehr erreichbar.', 'Herunterfahren', () => cd.call('sys:power', 'poweroff')) },
      h('span', {}, '⏻ Server herunterfahren'))]),
    h('button', { class: 'setting focusable', oncdselect: () => confirmDialog('Couchdeck ausschalten?',
      'Die Oberfläche wird beendet, der Server läuft weiter. Wieder einschalten: Controller aus- und wieder einschalten oder Bildschirm aus und wieder an.',
      'Ausschalten', () => cd.call('app:off')) },
    h('span', {}, '⏻ Couchdeck ausschalten')));

  const reopen = () => openMenu();
  showOverlay(panel, {
    reopen,
    onAction: (a) => { if (a === 'back' || a === 'menu' || a === 'home') { closeOverlay(); return true; } return false; },
    destroy: () => clearInterval(timer),
    hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Schließen']],
  });
  if (S.overlay?.node.contains(panel)) setFocus(volRow, { scroll: false });
  await loadAudio();
  loadStatus();
  timer = setInterval(loadStatus, 5000);
}
