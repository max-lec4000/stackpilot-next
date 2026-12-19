'use strict';
/* Couchdeck – Oberfläche: Tastenbelegung, Nachtmodus, Klangprofile, Einstellungen, Controller-Test, Bildschirmschoner.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Tastenbelegung (Übersicht) ----------

// Funktionen der Daumentasten (Werte wie in src/main/mouse.js): Wert, Name, Wirkung in der Oberfläche, Wirkung im Video
const MOUSE_FUNCTIONS = [
  ['back', 'Zurück', 'Zurück', 'Schließt Infos oder Menü · sonst zweimal: beenden'],
  ['info', 'Infos', 'Infos zur Kachel unter dem Zeiger · nochmal: Kanal bzw. Detailseite', 'Infos zum Video · nochmal: Kanal bzw. Detailseite'],
  ['menu', 'Menü', 'Menü zur Kachel, sonst Hauptmenü', 'Player-Menü auf / zu'],
  ['pause', 'Pause / Weiter', 'Pause / Weiter', 'Pause / Weiter'],
  ['pip', 'Bild-in-Bild', 'Kleines Video zurück ins Vollbild', 'Video klein, daneben die Oberfläche'],
  ['seek-back', 'Zurückspulen', 'Zurückspulen', 'Zurückspulen'],
  ['seek-forward', 'Vorspulen', 'Vorspulen', 'Vorspulen'],
];
/** Belegung einer Daumentaste samt „vertauscht“ als Zeile aus MOUSE_FUNCTIONS. */
function mouseFunction(button) {
  const m = S.settings?.mouse || {};
  const key = m.swap && button !== 'right' ? { back: 'forward', forward: 'back' }[button] : button;
  const def = { right: 'back', back: 'menu', forward: 'info' }[button];  // wie DEFAULTS in src/main/mouse.js
  return MOUSE_FUNCTIONS.find(([v]) => v === m[key]) || MOUSE_FUNCTIONS.find(([v]) => v === def);
}

function controlsScreen() {
  const node = h('div', { class: 'screen' });
  const UI = [
    ['Steuerkreuz / Stick', 'Navigieren'], ['A', 'Auswählen · im Banner: abspielen'], ['B', 'Zurück · auf der Startseite: nach oben, dann Bereichsleiste'],
    ['X', 'Kurzinfo zur Kachel (Tastatur: löschen)'], ['Y', 'Suche im aktuellen Bereich (Tastatur: Leerzeichen)'],
    ['LB / RB', 'Bereich wechseln: Kino · YouTube · Musik'], ['LT / RT', 'Schnell springen (6 Kacheln bzw. 3 Zeilen)'],
    ['☰ Start', S.container ? 'Menü (Lautstärke, Ausgang, Einstellungen)' : 'Menü (Lautstärke, Ausgang, Bluetooth, Einstellungen)'], ['⧉ View', 'Bereichsleiste öffnen'], ['Xbox-Taste', 'Startseite des Bereichs · dort: Menü'],
  ];
  const PLAY = [
    ['A (kurz)', 'Pause · Intro/Werbung überspringen'], ['B', 'Leiste zeigen · nochmal B: beenden'],
    ['Kreuz ← →', 'Leiser / lauter'], ['Kreuz ↓', 'Audioausgang wählen'], ['Stick ← →', '10 s zurück / 30 s vor'], ['A halten + spulen', 'Schnell: 2 min zurück / 5 min vor'],
    ['LT / RT', '10 s zurück / 30 s vor'], ['LB / RB', 'Vorherige / nächste Folge'], ['X / Y', 'Untertitel / Tonspur wechseln'],
    ['☰ Start', 'Player-Menü (Nachtmodus, Ton-Versatz, Schlaf-Timer, Kapitel …)'], ['Xbox-Taste', 'Leiste zeigen · nochmal: beenden'],
  ];
  const thumbs = [['Rechtsklick', mouseFunction('right')], ['Daumen hinten', mouseFunction('back')], ['Daumen vorn', mouseFunction('forward')]];
  const MOUSE_UI = [['Linksklick', 'Auswählen'], ...thumbs.map(([k, f]) => [k, f[2]]),
    ['Rad drücken', 'Kleines Video zurück ins Vollbild'], ['Rad', 'Blättern']];
  const MOUSE_PLAY = [['Linksklick', 'Pause / Weiter · Knöpfe der Leiste'], ...thumbs.map(([k, f]) => [k, f[3]]),
    ['Rad drücken', 'Bild-in-Bild: Video klein, daneben die Oberfläche'], ['Rad', 'Lautstärke · über der Zeitleiste: spulen · in Menü und Infos: blättern']];
  const table = (rows) => h('div', { class: 'ctl-table' }, rows.map(([k, v]) => h('div', { class: 'ctl-row' }, h('span', { class: 'ctl-key' }, k), h('span', {}, v))));
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'Tastenbelegung'),
    h('div', { class: 'ctl-cols' },
      h('div', {}, h('h3', {}, '🎮 In der Oberfläche'), table(UI)),
      h('div', {}, h('h3', {}, '🎮 Während der Wiedergabe'), table(PLAY))),
    h('div', { class: 'navrow' }, h('button', { class: 'chip focusable', 'data-autofocus': true, oncdselect: () => push(controllerTestScreen()) }, '🎮 Controller testen')),
    h('div', { class: 'ctl-cols' },
      h('div', {}, h('h3', {}, '🖱 In der Oberfläche'), table(MOUSE_UI)),
      h('div', {}, h('h3', {}, '🖱 Während der Wiedergabe'), table(MOUSE_PLAY))),
    h('div', { class: 'navrow' }, h('button', { class: 'chip focusable', oncdselect: () => push(settingsScreen()) }, '⚙ Maustasten belegen'))));
  return { node };
}

// ---------- Nachtmodus + Regler "Sprache ↔ Rest" ----------

function nightRow() {
  let on = false;
  const node = valueRow('Nachtmodus (Sprache lauter, Spitzen gedämpft)', [[false, 'Aus'], [true, 'An']], () => on, async (v) => { on = (await call('sound:setNight', v)).night; balRefresh?.(); });
  cd.call('sound:state').then((st) => { on = st.night; node.redraw(); }).catch(() => {});
  return node;
}

let balRefresh = null;
function balanceRow() {
  let val = 0;
  const values = [[0, 'Original'], ...Array.from({ length: 12 }, (_, i) => [i + 1, `Sprache +${i + 1} dB`])];
  const node = valueRow('Sprache ↔ Rest', values, () => val, async (v) => { val = (await call('sound:setBalance', v)).balance; });
  balRefresh = () => cd.call('sound:state').then((st) => { val = st.balance; node.redraw(); }).catch(() => {});
  balRefresh();
  return node;
}

// ---------- Klangprofile ----------

const DYN_LABEL = { aus: 'Aus', leicht: 'Leicht', mittel: 'Mittel', stark: 'Stark' };

/** Zeile mit Wert, ←/→ (bzw. ‹ › per Maus) ändert. values: [[wert, anzeige], …] */
function valueRow(label, values, get, set) {
  const val = h('span', { class: 'val' });
  const mouseOnly = (fn) => (e) => { e.stopPropagation(); e.preventDefault(); fn(); };
  const node = h('button', { class: 'setting adjust focusable', oncdselect: () => step(1) },
    h('span', {}, label),
    h('span', { class: 'adj' }, h('span', { class: 'volbtn', onclick: mouseOnly(() => step(-1)) }, '‹'), val,
      h('span', { class: 'volbtn', onclick: mouseOnly(() => step(1)) }, '›')));
  const draw = () => { const v = get(); const f = values.find(([x]) => x === v); val.textContent = f ? f[1] : String(v); };
  async function step(d) {
    const i = values.findIndex(([x]) => x === get());
    const ni = Math.max(0, Math.min(values.length - 1, (i < 0 ? 0 : i) + d));
    await set(values[ni][0]); draw();
  }
  node.onAdjust = step;
  node.redraw = draw;
  draw();
  return node;
}

const dbValues = (min, max, step = 1) => { const out = []; for (let v = min; v <= max; v += step) out.push([v, `${v > 0 ? '+' : ''}${v} dB`]); return out; };

function soundProfilesScreen() {
  const node = h('div', { class: 'screen' });
  const list = h('div', { class: 'settings-list' });
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, '🎚 Klangprofile'),
    h('p', { class: 'empty', style: { paddingTop: 0 } }, 'Feste Klangeinstellungen ohne „Pumpen“. Im Film wechselst du das Profil im Player-Menü (Start) unter „Klangprofil“.'),
    list));
  async function load() {
    const { profiles, active } = await call('sound:list');
    const keep = focused && node.contains(focused) ? focused.dataset.key : null;
    list.textContent = '';
    for (const p of profiles) {
      const desc = [p.speech ? `Sprache +${p.speech}` : null, p.bass ? `Bass ${p.bass > 0 ? '+' : ''}${p.bass}` : null,
        p.dynamics !== 'aus' ? `Dynamik ${DYN_LABEL[p.dynamics]}` : null].filter(Boolean).join(' · ') || 'unverändert';
      list.append(h('button', { class: 'setting focusable', data: { key: p.id }, oncdselect: () => push(soundEditorScreen(p.id)) },
        h('span', {}, `${p.id === active ? '● ' : ''}${p.name}`), h('span', { class: `val${p.id === active ? ' on' : ''}` }, desc)));
    }
    list.append(h('button', { class: 'setting focusable', data: { key: 'new' }, oncdselect: async () => {
      const p = await call('sound:create'); toast(`„${p.name}“ angelegt`); push(soundEditorScreen(p.id));
    } }, h('span', {}, '+ Neues Profil'), h('span', { class: 'val' }, 'Kopie des aktiven Profils')));
    const again = keep && list.querySelector(`[data-key="${CSS.escape(keep)}"]`);
    if (again) setFocus(again, { scroll: false }); else focusFirst(screen);
  }
  const screen = { node, render: load, onShow: load, hints: () => [['A', 'a', 'Bearbeiten'], ['B', 'b', 'Zurück']] };
  return screen;
}

function soundEditorScreen(id) {
  const node = h('div', { class: 'screen' });
  const body = h('div', { class: 'settings-list' });
  const title = h('h1', { class: 'screen-title' });
  node.append(h('div', { class: 'scroll' }, title, body));
  let prof = null; let isActive = false;
  async function load() {
    const { profiles, active } = await call('sound:list');
    prof = profiles.find((p) => p.id === id);
    if (!prof) { pop(); return; }
    isActive = active === id;
    title.textContent = `🎚 ${prof.name}${isActive ? '  ·  aktiv' : ''}`;
    body.textContent = '';
    const set = (key) => async (v) => { prof = await call('sound:update', { id, patch: { [key]: v } }); };
    append(body,
      h('div', { class: 'actions', style: { margin: '0 0 0.6rem' } },
        isActive ? h('span', { class: 'chip active' }, '● Aktives Profil')
          : h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: async () => { await call('sound:setActive', id); toast(`Klangprofil „${prof.name}“ aktiv`); load(); } }, '✓ Verwenden'),
        h('button', { class: 'action focusable', oncdselect: () => renameProfile() }, '✎ Umbenennen'),
        prof.builtin
          ? h('button', { class: 'action focusable', oncdselect: async () => { await call('sound:reset', id); toast('Zurückgesetzt'); load(); } }, '↺ Zurücksetzen')
          : h('button', { class: 'action danger focusable', oncdselect: () => confirmDialog('Profil löschen?', `„${prof.name}“ wird gelöscht.`, 'Löschen', async () => { await call('sound:remove', id); pop(); }) }, '🗑 Löschen')),
      h('h3', {}, 'Klang'),
      valueRow('Sprache / Dialoge anheben', dbValues(0, 12), () => prof.speech, set('speech')),
      valueRow('Bass / Explosionen', dbValues(-15, 9), () => prof.bass, set('bass')),
      valueRow('Höhen', dbValues(-9, 9), () => prof.treble, set('treble')),
      h('h3', {}, 'Lautstärke'),
      valueRow('Dynamik ausgleichen (laute Spitzen dämpfen)', Object.entries(DYN_LABEL), () => prof.dynamics, set('dynamics')),
      valueRow('Pegel', dbValues(-9, 9), () => prof.level, set('level')),
      h('p', { class: 'empty', style: { padding: '1rem 0 0' } }, 'Änderungen gelten sofort – läuft gerade ein Film mit diesem Profil, hörst du sie direkt. Bei 5.1-Ton wird für „Sprache“ zusätzlich der Center-Kanal (Dialoge) angehoben.'));
    if (!body.contains(focused)) focusFirst(screen);
  }
  function renameProfile() {
    let name = prof.name;
    const kb = keyboard((v) => { name = v; });
    kb.set(prof.name);
    const box = h('div', { class: 'dialog', style: { width: 'auto' } }, h('h2', {}, 'Profil umbenennen'), kb.node,
      h('div', { class: 'actions' },
        h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'),
        h('button', { class: 'action primary focusable', oncdselect: async () => { closeOverlay(); await call('sound:update', { id, patch: { name } }); load(); } }, 'Speichern')));
    showOverlay(box, { centered: true, onAction: (a) => (a === 'back' ? (closeOverlay(), true) : a === 'west' ? (kb.backspace(), true) : false), hints: () => [['A', 'a', 'Taste'], ['X', 'x', 'Löschen'], ['B', 'b', 'Abbrechen']] });
  }
  const screen = { node, render: load, onShow: load };
  return screen;
}

// ---------- Einstellungen ----------

/**
 * Einstellungszeile: ←/→ (oder −/+ per Maus) ändern den Wert, A schaltet weiter.
 * opts: { label, section, key, values: [[wert, anzeige], …] }
 */
function settingRow({ label, section, key, values }) {
  const val = h('span', { class: 'val' });
  const mouseOnly = (fn) => (e) => { e.stopPropagation(); e.preventDefault(); fn(); };
  const node = h('button', { class: 'setting adjust focusable', oncdselect: () => step(1) },
    h('span', {}, label),
    h('span', { class: 'adj' },
      h('span', { class: 'volbtn', onclick: mouseOnly(() => step(-1)) }, '‹'),
      val,
      h('span', { class: 'volbtn', onclick: mouseOnly(() => step(1)) }, '›')));
  const cur = () => S.settings?.[section]?.[key];
  function draw() {
    const v = cur();
    const found = values.find(([x]) => x === v);
    val.textContent = found ? found[1] : String(v ?? '–');
    val.classList.toggle('on', v === true);
  }
  async function step(d) {
    const i = values.findIndex(([x]) => x === cur());
    const next = values[(Math.max(0, i) + d + values.length) % values.length][0];
    S.settings[section] = await call('sys:setting', { section, key, value: next });
    if (section === 'ui' && key === 'screensaverMin') resetIdle();
    if (section === 'ui' && key === 'hints') updateHints();
    // Titelsprache: offene Kino-Seiten beim Zurückkehren neu laden
    if (section === 'kino' && key === 'titleLang') for (const sc of [...S.stack, ...Object.values(S.stacks || {}).flat()]) sc.needsRefresh = true;
    draw();
  }
  node.onAdjust = step;
  draw();
  return node;
}

/** Version und „Update verfügbar“ (A = jetzt nachsehen). */
function versionRow() {
  const val = h('span', { class: 'val' }, '…');
  const node = h('button', { class: 'setting focusable', oncdselect: () => load(true) }, h('span', {}, 'Version'), val);
  function draw(s) {
    if (!s) { val.textContent = '–'; return; }
    let text = s.version;
    if (s.update) text += ` · neu: ${s.latest} – auf dem NAS die App aktualisieren`;
    else if (!s.enabled) text += ' · Nachsehen ist aus';
    else if (s.error && !s.latest) text += ' · Prüfung nicht möglich';
    else if (s.latest) text += ' · aktuell';
    val.textContent = text;
    val.classList.toggle('on', !!s.update);
  }
  async function load(refresh = false) {
    if (refresh) val.textContent = 'schaue nach …';
    draw(await cd.call('app:version', { refresh }).catch(() => null));
  }
  load();
  return node;
}

function settingsScreen() {
  const node = h('div', { class: 'screen' });
  const onOff = [[true, 'An'], [false, 'Aus']];
  const list = h('div', { class: 'settings-list' },
    h('h3', {}, 'Ton'),
    settingRow({ label: 'Startlautstärke', section: 'audio', key: 'startVolume', values: [0, 10, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80].map((v) => [v, `${v} %`]) }),
    nightRow(),
    balanceRow(),
    settingRow({ label: 'Musik gleich laut', section: 'music', key: 'levelMatch', values: onOff }),
    h('h3', {}, 'Wiedergabe'),
    settingRow({ label: 'Nächste Folge automatisch', section: 'player', key: 'autoplayNext', values: onOff }),
    settingRow({ label: 'Countdown bis zur nächsten Folge', section: 'player', key: 'upNextSeconds', values: [5, 10, 15, 20, 30].map((v) => [v, `${v} s`]) }),
    settingRow({ label: 'Intro automatisch überspringen', section: 'player', key: 'autoSkipIntro', values: onOff }),
    settingRow({ label: 'Zurückspulen (LT / Stick ←)', section: 'player', key: 'seekBack', values: [5, 10, 15, 30].map((v) => [v, `${v} s`]) }),
    settingRow({ label: 'Vorspulen (RT / Stick →)', section: 'player', key: 'seekForward', values: [10, 15, 30, 60].map((v) => [v, `${v} s`]) }),
    settingRow({ label: 'Pausierte Musik nach einem Video', section: 'music', key: 'afterVideo', values: [['offer', 'Fortsetzen anbieten'], ['resume', 'Läuft weiter'], ['stay', 'Bleibt pausiert']] }),
    h('h3', {}, 'Kino'),
    settingRow({ label: 'Titelsprache (Mediathek und Anfragen)', section: 'kino', key: 'titleLang',
      values: [['original', 'Original (Englisch/Deutsch)'], ['de', 'Deutsch'], ['en', 'Englisch']] }),
    h('h3', {}, 'YouTube'),
    settingRow({ label: 'Höchste Qualität', section: 'youtube', key: 'maxHeight', values: [[480, '480p (sparsam)'], [720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '2160p (4K)']] }),
    settingRow({ label: 'Sponsor-Abschnitte automatisch überspringen', section: 'youtube', key: 'sponsorAuto', values: [[false, 'Aus (Knopf)'], [true, 'An']] }),
    ytLoginRow(),
    h('h3', {}, 'Oberfläche'),
    settingRow({ label: 'Tastenhinweise unten rechts', section: 'ui', key: 'hints', values: onOff }),
    settingRow({ label: 'Nach neuer Couchdeck-Version schauen', section: 'ui', key: 'updateCheck', values: onOff }),
    settingRow({ label: 'Bildschirmschoner nach', section: 'ui', key: 'screensaverMin', values: [[0, 'Aus'], [2, '2 min'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min']] }),
    h('h3', {}, 'Maus'),
    settingRow({ label: 'Rechte Maustaste', section: 'mouse', key: 'right', values: MOUSE_FUNCTIONS }),
    settingRow({ label: 'Daumentaste hinten', section: 'mouse', key: 'back', values: MOUSE_FUNCTIONS }),
    settingRow({ label: 'Daumentaste vorn', section: 'mouse', key: 'forward', values: MOUSE_FUNCTIONS }),
    settingRow({ label: 'Daumentasten vertauscht (hinten ↔ vorn)', section: 'mouse', key: 'swap', values: [[false, 'Nein'], [true, 'Ja']] }),
    h('h3', {}, 'Controller'),
    h('button', { class: 'setting focusable', oncdselect: () => push(controllerTestScreen()) },
      h('span', {}, '🎮 Controller testen'), h('span', { class: 'val' }, 'zeigt jede Taste an')),
    h('h3', {}, 'Über Couchdeck'),
    versionRow());
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'Einstellungen'), list));
  return { node, hints: () => [['A', 'a', 'Ändern'], ['B', 'b', 'Zurück']] };
}

// ---------- Controller-Test ----------

function controllerTestScreen() {
  const node = h('div', { class: 'screen' });
  const KEYS = [['select', 'A'], ['back', 'B'], ['west', 'X'], ['north', 'Y'], ['lb', 'LB'], ['rb', 'RB'], ['lt', 'LT'], ['rt', 'RT'],
    ['view', 'View'], ['menu', 'Menü'], ['home', 'Xbox'], ['up', '↑'], ['down', '↓'], ['left', '←'], ['right', '→'], ['ls', 'L-Stick'], ['rs', 'R-Stick']];
  const cells = new Map();
  const grid = h('div', { class: 'padgrid' }, KEYS.map(([a, label]) => { const c = h('div', { class: 'padkey' }, label); cells.set(a, c); return c; }));
  const raw = h('div', { class: 'padraw' }, 'Drück eine Taste …');
  node.append(h('div', { class: 'scroll' }, h('h1', { class: 'screen-title' }, 'Controller testen'),
    h('p', { class: 'empty' }, 'Jede Taste leuchtet kurz auf. Zum Verlassen B zweimal schnell drücken.'), grid, raw));
  let lastBack = 0;
  const flash = (a) => {
    const c = cells.get(a); if (!c) return;
    c.classList.add('on'); clearTimeout(c.t); c.t = setTimeout(() => c.classList.remove('on'), 350);
  };
  const onRaw = (r) => { if (S.stack.at(-1)?.node === node) raw.textContent = `Code ${r.code} → ${r.action || 'nicht belegt'}  (${r.device})`; };
  cd.on('raw-input', onRaw);
  return {
    node,
    onAction(a) {
      flash(a);
      if (a === 'back') { if (Date.now() - lastBack < 600) pop(); lastBack = Date.now(); }
      return true; // alle Eingaben hier abfangen
    },
    hintsFixed: true,
    hints: () => [['B', 'b', '2× Zurück']],
  };
}

// ---------- Bildschirmschoner ----------

const saver = { el: null, timer: null, slide: null, items: [], idx: 0 };

function resetIdle() {
  clearTimeout(saver.timer);
  const min = S.settings?.ui?.screensaverMin || 0;
  if (!min) return;
  saver.timer = setTimeout(startSaver, min * 60000);
}

async function startSaver() {
  if (S.player?.active || !S.auth.loggedIn || saver.el || S.jam?.active || S.stack.at(-1)?.keepAwake) return; // nicht über Gezeigtes
  try {
    const res = await cd.call('jf:items', { recursive: true, includeItemTypes: 'Movie,Series', imageTypes: 'Backdrop', sortBy: 'Random', limit: 30 });
    saver.items = (res.Items || []).filter((i) => i.BackdropImageTags?.length);
  } catch { saver.items = []; }
  if (!saver.items.length) return;
  const a = h('div', { class: 'saver-img' }); const b = h('div', { class: 'saver-img' });
  const cap = h('div', { class: 'saver-cap' }); const clock = h('div', { class: 'saver-clock' });
  saver.el = h('div', { id: 'saver' }, a, b, h('div', { class: 'saver-shade' }), clock, cap);
  document.body.append(saver.el);
  let front = a;
  const show = () => {
    const it = saver.items[saver.idx++ % saver.items.length];
    const back = front === a ? b : a;
    back.style.backgroundImage = `url("${img(it.Id, 'Backdrop', it.BackdropImageTags[0], 1080)}")`;
    back.classList.add('on'); front.classList.remove('on'); front = back;
    cap.textContent = [it.Name, it.ProductionYear].filter(Boolean).join(' · ');
    clock.textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  };
  show();
  saver.slide = setInterval(show, 12000);
}

function stopSaver() {
  if (!saver.el) return false;
  clearInterval(saver.slide);
  saver.el.remove(); saver.el = null;
  return true;
}

/** Jede Eingabe: Schoner beenden (Eingabe dann verwerfen) und Leerlauf neu starten. */
function noteActivity() {
  const wasOn = stopSaver();
  resetIdle();
  return wasOn;
}
