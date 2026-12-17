'use strict';
/* Couchdeck – Oberfläche: Musik: Läuft gerade, Mixe, Musikbereich, Jam-Gastgeber.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Läuft gerade (Musik): großes Cover, Steuerung, Warteschlange ----------

const playerWatchers = new Set();
const queueWatchers = new Set();
const REPEAT_NEXT = { off: 'one', one: 'all', all: 'radio', radio: 'off' };

const NP_QUEUE_KEY = 'couchdeck.nowPlaying.queueOpen';
function storedQueueOpen() { try { return localStorage.getItem(NP_QUEUE_KEY) === '1'; } catch { return false; } }
function storeQueueOpen(on) { try { localStorage.setItem(NP_QUEUE_KEY, on ? '1' : '0'); } catch { /* ohne Speicher */ } }
const NP_LYRICS_KEY = 'couchdeck.nowPlaying.lyricsOpen';
function storedLyricsOpen() { try { return localStorage.getItem(NP_LYRICS_KEY) === '1'; } catch { return false; } }
function storeLyricsOpen(on) { try { localStorage.setItem(NP_LYRICS_KEY, on ? '1' : '0'); } catch { /* ohne Speicher */ } }

const REPEAT_LABEL = { off: 'Aus', one: 'Diesen Titel', all: 'Ganze Liste', radio: 'Danach offen gemischt' };
const REPEAT_STATUS = { one: '🔂 Titel wiederholen', all: '🔁 Liste wiederholen', radio: '∞ Danach offen gemischt' };

/**
 * Läuft gerade: links Cover, Titel, Spulbalken und drei große Tasten (⏮ ⏯ ⏭); rechts eine ruhige Fläche mit
 * Warteschlange oder Liedtext (Y bzw. die Knöpfe darunter). Alles Seltene (Mischen, Wiederholen, Schlaf-Timer,
 * Radio, Playlist, Lautstärke, Jam, Beenden) liegt im Menü „⋯ Mehr“. Ist die rechte Fläche zu, steht der Player
 * groß in der Mitte (Cover links, Steuerung rechts).
 */
function nowPlayingScreen({ showQueue } = {}) {
  if (showQueue === undefined) showQueue = storedQueueOpen(); // wie beim letzten Mal
  const node = h('div', { class: 'screen now-playing' });
  const cover = h('div', { class: 'np-cover' });
  const title = h('h1', { class: 'np-title' });
  const sub = h('p', { class: 'np-sub' });
  const bar = h('i');
  const tPos = h('span'); const tDur = h('span');
  const timeLabel = { set textContent(v) { const [a, b] = String(v).split(' / '); tPos.textContent = a || ''; tDur.textContent = b || ''; } };
  const status = h('p', { class: 'np-status' });
  const button = (cls, label, fn, titleText = '') => {
    const b = h('button', { class: `${cls} focusable`, title: titleText, onclick: (e) => { e.stopPropagation(); fn(); } }, label);
    b.addEventListener('cdselect', fn);
    return b;
  };
  const ctl = (cmd) => () => cd.call('player:control', { cmd, target: 'music' });
  let q = null; let sleep = null;
  let queueOpen = showQueue; let lyricsOpen = storedLyricsOpen(); // rechts: Warteschlange und/oder Liedtext
  const playBtn = button('np-ctl play', '⏯', ctl('toggle'), 'Pause/Weiter');
  playBtn.dataset.autofocus = '';
  const controls = h('div', { class: 'np-controls' },
    button('np-ctl', '⏮', ctl('prev'), 'Zurück'), playBtn, button('np-ctl', '⏭', ctl('next'), 'Weiter'));
  const ndx = nowPlayingExtras({ onSleep: (s) => { sleep = s; drawStatus(); } });
  const queueBtn = button('np-tool', '☰  Warteschlange', () => setPanels({ queue: !queueOpen }));
  const lyricsBtn = button('np-tool', '♪  Liedtext', () => setPanels({ lyrics: !lyricsOpen }));
  const moreBtn = button('np-tool', '⋯  Mehr', () => moreMenu());
  const list = h('div', { class: 'np-queue' });
  const queueSide = h('div', { class: 'np-side' }, h('h2', { class: 'np-side-head' }, 'Warteschlange'), list);
  const lyricsSide = h('div', { class: 'np-side' }, h('h2', { class: 'np-side-head' }, 'Liedtext'), ndx.panel);
  const inSide = (n) => queueSide.contains(n) || lyricsSide.contains(n);
  const seek = seekBar(bar, timeLabel);
  const vol = volumeControl();
  vol.classList.add('np-vol');
  const layout = h('div', { class: 'np-layout' },
    h('div', { class: 'np-player' }, cover,
      h('div', { class: 'np-info' },
        h('div', { class: 'np-meta' }, h('div', { class: 'np-titles' }, title, sub), ndx.heart),
        h('div', { class: 'np-prog' }, seek), h('div', { class: 'np-times' }, tPos, tDur),
        controls, vol, h('div', { class: 'np-tools' }, queueBtn, lyricsBtn, moreBtn), status)),
    queueSide, lyricsSide);
  // Hintergrund aus dem Albumcover (weichgezeichnet, abgedunkelt); zwei Ebenen für weiches Überblenden.
  // Ohne Cover bleibt der normale Bereichshintergrund sichtbar.
  const backLayers = [h('div', { class: 'np-backdrop' }), h('div', { class: 'np-backdrop' })];
  let backUrl = null; let backFront = 0;
  function setBackdrop(url) {
    if (url === backUrl) return;
    backUrl = url;
    const next = backLayers[1 - backFront];
    if (url) next.style.backgroundImage = `url("${url}")`;
    next.classList.toggle('on', !!url);
    backLayers[backFront].classList.remove('on');
    backFront = 1 - backFront;
    node.classList.toggle('has-backdrop', !!url);
  }
  node.append(...backLayers, h('div', { class: 'np-backdrop-shade' }), h('div', { class: 'np-stage' }, layout));
  // Mausrad irgendwo in der Ansicht = Lautstärke (außer über Warteschlange/Liedtext: dort wird gescrollt)
  node.addEventListener('wheel', (e) => { if (!inSide(e.target)) { e.preventDefault(); wheelVolume(e); } }, { passive: false });

  /** Rechte Seite: Warteschlange und Liedtext unabhängig – beide offen = nebeneinander, keins = Player groß. */
  function setPanels({ queue = queueOpen, lyrics = lyricsOpen } = {}) {
    const wasInside = focused && inSide(focused);
    queueOpen = !!queue; lyricsOpen = !!lyrics;
    storeQueueOpen(queueOpen); storeLyricsOpen(lyricsOpen);
    if (ndx.lyricsOpen() !== lyricsOpen) ndx.setLyrics(lyricsOpen);
    queueSide.hidden = !queueOpen; lyricsSide.hidden = !lyricsOpen;
    layout.classList.toggle('solo', !queueOpen && !lyricsOpen);
    layout.classList.toggle('both', queueOpen && lyricsOpen);
    queueBtn.classList.toggle('on', queueOpen);
    lyricsBtn.classList.toggle('on', lyricsOpen);
    drawQueue();
    if (wasInside && !(focused && inSide(focused) && !focused.closest('[hidden]'))) setFocus(playBtn, { scroll: false });
    updateHints();
  }

  function drawStatus() {
    const own = q && !q.owner;
    const parts = [];
    if (q && !own) parts.push('👥 Im Musik-Jam – Reihenfolge in der Jam-Ansicht');
    if (own && q.shuffle) parts.push('⤮ Gemischt');
    if (own && REPEAT_STATUS[q.repeat]) parts.push(REPEAT_STATUS[q.repeat]);
    if (sleep) parts.push(`🌙 Schlaf: ${sleep.label}`);
    status.textContent = parts.join('   ·   ');
  }

  function drawState(p) {
    if (!p?.active || !p.audio) { if (S.stack.at(-1) === screen && !S.overlay) pop(); return; }
    if (!seek.dragging()) {
      bar.style.width = p.duration ? `${(p.pos / p.duration) * 100}%` : '0%';
      tPos.textContent = fmtDur(p.pos); tDur.textContent = fmtDur(p.duration);
    }
    playBtn.textContent = p.paused ? '▶' : '⏸';
    playBtn.classList.toggle('paused', !!p.paused);
    ndx.state(p);
    if (!q || q.items?.[q.index]?.Id !== p.itemId) loadQueue();
  }

  function drawQueue() {
    list.hidden = !queueOpen;
    if (!q) return;
    const own = !q.owner;
    const keep = focused && list.contains(focused) ? focused.queueIndex : null;
    list.textContent = '';
    if (!queueOpen) return;
    const radio = new Set(q.radio || []);
    const queuedEnd = q.index + (q.queued || 0);
    let section = null;
    const head = (label) => { if (section !== label) { section = label; list.append(h('h3', {}, label)); } };
    q.items.forEach((it, i) => {
      if (i <= q.index) return; // Gespieltes und den laufenden Titel nicht zeigen (steht groß links)
      head(i <= queuedEnd ? 'In der Warteschlange' : radio.has(it.Id) ? 'Danach: offen gemischt' : 'Als Nächstes');
      const artist = (it.Artists?.length ? it.Artists.join(', ') : it.AlbumArtist) || '';
      const thumb = posterUrl(it, 90);
      const row = h('button', { class: 'np-qrow focusable' },
        h('span', { class: 'np-thumb', style: thumb ? { backgroundImage: `url("${thumb}")` } : {} }),
        h('span', { class: 'np-row-text' }, h('span', { class: 'np-row-title' }, it.Name || ''), h('span', { class: 'np-row-sub' }, artist)),
        h('span', { class: 'np-row-dur' }, it.RunTimeTicks ? fmtDur(it.RunTimeTicks / 1e7) : ''));
      row.queueIndex = i;
      row.addEventListener('cdselect', () => { if (own) call('player:queue-jump', i).catch(() => {}); });
      list.append(row);
    });
    if (q.items.length - q.index <= 1) list.append(h('p', { class: 'muted np-empty' }, q.repeat === 'radio' ? 'Zufällige Titel werden geholt …' : 'Danach ist Schluss.'));
    const rows = [...list.querySelectorAll('.np-qrow')];
    const again = keep != null && (rows.find((n) => n.queueIndex === keep) || rows.find((n) => n.queueIndex > keep) || rows.at(-1));
    if (again) setFocus(again, { scroll: false }); else if (keep != null) setFocus(playBtn, { scroll: false });
  }

  function applyQueue(next) {
    if (next) q = next.items ? next : { ...q, ...next };
    const it = q?.items?.[q.index];
    if (it) {
      const url = posterUrl(it, 900);
      cover.style.backgroundImage = url ? `url("${url}")` : '';
      cover.classList.toggle('empty', !url);
      setBackdrop(url ? posterUrl(it, 480) : null); // kleineres Bild reicht für den weichen Hintergrund
      title.textContent = it.Name || S.player?.title || '';
      ndx.track(it);
      const artist = (it.Artists?.length ? it.Artists.join(', ') : it.AlbumArtist) || '';
      sub.textContent = [artist, it.Album].filter(Boolean).join(' · ');
    }
    drawStatus();
    drawQueue();
  }

  let loading = false;
  async function loadQueue() {
    if (loading) return; loading = true;
    try { applyQueue(await cd.call('player:queue')); } catch { /* nichts */ } finally { loading = false; }
  }

  /** „⋯ Mehr“: alles, was man selten braucht – als ruhige Liste im Dialog. */
  function moreMenu() {
    const own = q && !q.owner;
    const cur = q?.items?.[q.index];
    const rows = [];
    const row = (label, value, fn, { close = false, cls = '' } = {}) => {
      const val = h('span', { class: 'val' }, value ?? '');
      const b = h('button', { class: `setting focusable ${cls}`, oncdselect: async () => {
        if (close) closeOverlay();
        const v = await fn();
        if (!close && v != null) val.textContent = v;
      } }, h('span', {}, label), val);
      rows.push(b);
      return b;
    };
    // Zum Album / zum Künstler (Künstlerseite gibt es mit Navidrome)
    if (cur?.AlbumId) {
      const album = isNdId(cur.Id)
        ? ndAlbumStub({ id: cur.AlbumId, title: cur.Album, artist: cur.AlbumArtist, artistId: cur.ArtistId, cover: cur.NdCover })
        : { Id: cur.AlbumId, Name: cur.Album, AlbumArtist: cur.AlbumArtist, Type: 'MusicAlbum' };
      row('💿  Zum Album', cur.Album || '', () => push(albumScreen(album)), { close: true });
    }
    if (cur?.ArtistId && isNdId(cur.Id)) row('👤  Zum Künstler', cur.AlbumArtist || '', () => push(ndArtistScreen({ id: cur.ArtistId, title: cur.AlbumArtist })), { close: true });
    if (own) {
      row('⤮  Mischen', q.shuffle ? 'An' : 'Aus', async () => {
        try { applyQueue(await call('player:shuffle', !q.shuffle)); } catch { /* call zeigt den Fehler */ }
        return q.shuffle ? 'An' : 'Aus';
      });
      row('🔁  Wiederholen', REPEAT_LABEL[q.repeat] || 'Aus', async () => {
        try { applyQueue(await call('player:repeat', REPEAT_NEXT[q.repeat || 'off'])); } catch { /* call zeigt den Fehler */ }
        return REPEAT_LABEL[q.repeat] || 'Aus';
      });
    }
    row('🌙  Schlaf-Timer', sleep ? sleep.label : 'Aus', async () => { await ndx.cycleSleep(); return sleep ? sleep.label : 'Aus'; });
    if (ndx.isNd()) {
      row('📻  Radio ab diesem Titel', '', () => ndx.radio(), { close: true });
      row('＋  Zu einer Playlist', '', () => ndx.toPlaylist(), { close: true });
    }
    row(S.jam?.active ? '👥  Jam öffnen' : '👥  Jam starten', '', async () => {
      try {
        if (!S.jam?.active) {
          S.jam = await call('jam:from-player');
          if (S.jam?.skipped) toast(`${S.jam.skipped} Titel sind nicht für den Jam freigegeben und wurden übersprungen`);
        }
        push(jamScreen());
      } catch { /* call zeigt den Fehler */ }
    }, { close: true });
    row('⏹  Wiedergabe beenden', '', () => ctl('stop')(), { close: true, cls: 'danger' });
    rows[0].dataset.autofocus = '';
    showOverlay(h('div', { class: 'dialog np-more' }, h('h2', {}, 'Mehr'), h('div', { class: 'np-more-rows' }, ...rows)),
      { centered: true, hints: () => [['A', 'a', 'Auswählen'], ['B', 'b', 'Schließen']] });
  }

  const onQueue = () => loadQueue();
  const screen = {
    node, nowPlaying: true,
    render() {
      playerWatchers.add(drawState); queueWatchers.add(onQueue);
      setPanels();
      drawState(S.player); loadQueue();
    },
    destroy() { playerWatchers.delete(drawState); queueWatchers.delete(onQueue); ndx.destroy(); },
    onAction(a) {
      // X: Titel aus der Warteschlange nehmen
      if (a === 'west' && focused?.queueIndex != null && q && !q.owner) {
        call('player:queue-remove', focused.queueIndex).then(() => toast('Aus der Warteschlange genommen')).catch(() => {});
        return true;
      }
      if (a === 'north') { setPanels({ queue: !queueOpen }); return true; } // Y: Warteschlange ein/aus
      if (a === 'lt' || a === 'rt') { // Trigger: Lautstärke
        cd.call('sys:changeVolume', a === 'rt' ? 5 : -5).then((v) => v?.volume != null && toast(v.mute ? 'Stumm' : `Lautstärke ${v.volume} %`)).catch(() => {});
        return true;
      }
      return false;
    },
    hints: () => (focused === seek ? [['◀ ▶', 'left', 'Spulen −10/+30 s'], ['Y', 'y', 'Warteschlange'], ['B', 'b', 'Zurück']]
      : focused === vol ? [['◀ ▶', 'left', 'Lautstärke'], ['A', 'a', 'Stumm'], ['B', 'b', 'Zurück']]
      : focused?.queueIndex != null ? [['A', 'a', 'Hierhin springen'], ['X', 'x', 'Entfernen'], ['Y', 'y', 'Warteschlange'], ['B', 'b', 'Zurück']]
        : [['A', 'a', 'Auswählen'], ['LT RT', 'dir', 'Lautstärke'], ['Y', 'y', 'Warteschlange'], ['B', 'b', 'Zurück']]),
  };
  return screen;
}

// ---------- Musik: Mixe, Titellisten, Warteschlange per Rechtsklick/X ----------

async function startRandomAll() {
  toast('Zufallsmix aus aller Musik …');
  try { await call('music:random-all'); push(nowPlayingScreen()); } catch { /* call zeigt den Fehler */ }
}

/** Dialog „In die Warteschlange“: als Nächstes oder ans Ende (läuft nichts, startet es sofort). */
function queueDialog({ ids, title }) {
  if (S.jam?.active) { toast('Im Jam: Musik über „Musik auswählen“ wünschen'); return; }
  const run = async (next) => {
    closeOverlay();
    try {
      const r = await call('music:enqueue', { ids, next });
      toast(r.started ? 'Wird gespielt' : next ? 'Wird als Nächstes gespielt' : 'In der Warteschlange');
    } catch { /* call zeigt den Fehler */ }
  };
  showOverlay(h('div', { class: 'dialog queue-dialog' }, h('h2', {}, title || 'Titel'),
    h('div', { class: 'actions vertical' },
      h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: () => run(true) }, '⏭ Als Nächstes spielen'),
      h('button', { class: 'action focusable', oncdselect: () => run(false) }, '＋ Zur Warteschlange'),
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Abbrechen'))), { centered: true });
}

/** Element kann per Rechtsklick (Maus) oder X (Controller, über queueAction) in die Warteschlange. */
function queueable(node, payload) {
  node.queuePayload = payload;
  node.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); setFocus(node, { scroll: false }); queueDialog(payload()); });
  return node;
}
function queueAction(a) {
  if (a === 'west' && focused?.queuePayload && !S.overlay) { queueDialog(focused.queuePayload()); return true; }
  if (a === 'west' && focused?.musicMenu && !S.overlay) { musicCardMenu(focused); return true; }
  return false;
}
const queueHints = () => [['A', 'a', 'Abspielen'], ['X', 'x', 'Warteschlange'], ['B', 'b', 'Zurück']];

/** Titelliste eines Mixes (Stimmung, Genre, Playlist): abspielen, gemischt abspielen, ab Titel, in die Warteschlange. */
function trackListScreen({ title, sub, kind, id, nd = false }) {
  const node = h('div', { class: 'screen' });
  const list = h('div', {}, h('div', { class: 'spinner' }));
  let tracks = [];
  const from = nd && ['playlist', 'genre'].includes(kind) ? { kind, id } : null; // für „Zuletzt gespielt“
  const playAt = (index, shuffle = false) => call('music:play-ids', { ids: tracks.map((t) => t.Id), index, shuffle, from }).catch(() => {});
  const actions = h('div', { class: 'actions' },
    h('button', { class: 'action primary focusable', oncdselect: () => playAt(0) }, '▶ Abspielen'),
    h('button', { class: 'action focusable', oncdselect: () => playAt(0, true) }, '⤮ Gemischt abspielen'),
    h('button', { class: 'action focusable', oncdselect: () => tracks.length && queueDialog({ ids: tracks.map((t) => t.Id), title: `${title} (${tracks.length} Titel)` }) }, '＋ Alle in die Warteschlange'));
  if (nd && kind === 'playlist') {
    const star = h('button', { class: 'action focusable', data: { key: 'pin' }, oncdselect: async () => { try { mark(await ndTogglePin(id, title)); } catch { /* call zeigt den Fehler */ } } }, '☆ Lieblings-Playlist');
    const mark = (on) => { star.textContent = `${on ? '★' : '☆'} Lieblings-Playlist`; };
    cd.call('nd:pinned').then((l) => mark(l.includes(id))).catch(() => {});
    actions.append(star);
  }
  node.append(h('div', { class: 'scroll' }, sectionHead(kind === 'playlist' ? '☰' : '♫', title, sub || ''), actions, list));
  const screen = {
    node,
    async render() {
      try { tracks = nd ? (await call('nd:list-tracks', { kind, id })).map(ndItem) : await call('music:mix-tracks', { kind, id }); } catch (e) { list.textContent = e.message; return; }
      if (nd && tracks.length && !actions.querySelector('.nd-pl')) {
        actions.append(h('button', { class: 'action focusable nd-pl', oncdselect: () => addToPlaylistDialog(tracks.map((t) => t.Id), title) }, '☰ Zu einer Playlist'));
      }
      list.textContent = '';
      if (!tracks.length) { list.append(h('div', { class: 'empty' }, 'Keine passenden Titel gefunden.')); return; }
      tracks.forEach((t, i) => {
        const artist = (t.Artists?.length ? t.Artists.join(', ') : t.AlbumArtist) || '';
        const btn = h('button', { class: 'list-item focusable np-row', oncdselect: () => playAt(i) },
          h('span', { class: 'np-thumb', style: posterUrl(t, 90) ? { backgroundImage: `url("${posterUrl(t, 90)}")` } : {} }),
          h('span', { class: 'np-row-title' }, `${t.starred ? '♥ ' : ''}${t.Name || ''}`), h('span', { class: 'np-row-sub' }, [artist, t.Album, t.RunTimeTicks && fmtDur(t.RunTimeTicks / 1e7)].filter(Boolean).join(' · ')));
        queueable(btn, () => ({ ids: [t.Id], title: t.Name }));
        list.append(btn);
      });
      if (S.stack.at(-1) === screen) focusFirst(screen);
    },
    onAction: queueAction, hints: queueHints,
  };
  return screen;
}

// ---------- Musik ----------

function jamTrackDialog(track, sessionId) {
  let busy = false;
  const choose = async playNow => {
    if (busy) return;
    busy = true;
    try {
      const st = await call('jam:select-track', { trackId: track.id, sessionId, playNow });
      closeOverlay();
      toast(st.state.mode === 'interrupted' ? 'Jam wartet auf das Ende der anderen Wiedergabe.' :
        playNow ? 'Im Jam gestartet' : 'Zum Jam hinzugefügt');
    } catch { /* call zeigt den Fehler */ } finally { busy = false; }
  };
  showOverlay(h('div', { class: 'dialog jam-track-choice' }, h('h2', {}, track.title), h('div', { class: 'actions' },
    h('button', { class: 'action primary focusable', oncdselect: () => choose(false) }, 'An den Jam anhängen'),
    h('button', { class: 'action focusable', oncdselect: () => choose(true) }, 'Jetzt im Jam spielen'),
    h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Zurück'))), { centered: true });
}

function albumScreen(item, sessionId = null) {
  const node = h('div', { class: 'screen' });
  const list = h('div', {});
  const select = track => {
    if (sessionId || S.jam?.active) {
      if (track) jamTrackDialog(track, sessionId || S.jam.sessionId);
      return;
    }
    return call('music:play', { albumId: item.Id, trackId: track?.id }).catch(() => {});
  };
  const start = h('button', { class: 'action primary focusable', oncdselect: () => select(null) }, '▶ Album abspielen');
  const actions = h('div', { class: 'actions' }, start);
  let albumTracks = [];
  if (!sessionId && isNdId(item.Id)) actions.append(...ndAlbumActions(item, () => albumTracks));
  else if (!sessionId) actions.append(h('button', { class: 'action focusable', oncdselect: () => push(detailScreen(item)) }, 'Albumdetails'));
  node.append(h('div', { class: 'scroll' }, sectionHead('♪', item.Name, item.AlbumArtist || ''), actions, list));
  let loaded = false;
  function update(st) { start.hidden = !loaded || !!sessionId || !!st?.active; }
  update(S.jam);
  const screen = { node, async render() {
    jamWatchers.add(update);
    try {
      S.jam = await cd.call('jam:status');
      const { tracks } = await call('music:album', { albumId: item.Id, forJam: !!sessionId });
      albumTracks = tracks;
      loaded = tracks.length > 0;
      update(S.jam);
      if (!loaded) list.textContent = 'Keine verfügbaren Titel.';
      const multi = tracks.some(t => t.disc !== tracks[0].disc);
      let disc;
      for (const track of tracks) {
        if (multi && track.disc !== disc) list.append(h('h3', {}, 'CD ' + track.disc));
        disc = track.disc;
        const rowBtn = h('button', { class: 'list-item focusable', oncdselect: () => select(track) },
          [track.number, track.title, track.duration && fmtDur(track.duration)].filter(Boolean).join(' · '));
        if (!sessionId) queueable(rowBtn, () => ({ ids: [track.id], title: track.title }));
        list.append(rowBtn);
      }
      if (S.stack.at(-1) === screen) focusFirst(screen);
    } catch (e) { list.textContent = e.message; }
  }, destroy() { jamWatchers.delete(update); },
  onAction: queueAction, hints: queueHints };
  return screen;
}

function jamPickerScreen(sessionId) {
  const results = h('div', { class: 'search-results' });
  let seq = 0, timer;
  async function search(term, version) {
    try {
      const data = await cd.call('jam:pick', term.trim());
      if (version !== seq) return;
      const button = (label, fn) => h('button', { class: 'list-item focusable', oncdselect: fn }, label);
      results.replaceChildren(...data.tracks.map(t => button([t.title, t.artist].filter(Boolean).join(' · '), () => jamTrackDialog(t, sessionId))),
        ...data.albums.map(a => button('Album · ' + a.title, () => push(albumScreen({ Id: a.id, Name: a.title, AlbumArtist: a.artist }, sessionId)))));
      if (!results.childElementCount) results.textContent = 'Keine Treffer.';
    } catch (e) { if (version === seq) results.textContent = e.message; }
  }
  const kb = keyboard(value => {
    clearTimeout(timer);
    const version = ++seq;
    timer = setTimeout(() => search(value, version), 250);
  });
  const node = h('div', { class: 'screen' }, h('div', { class: 'scroll' }, sectionHead('♪', 'Musik auswählen', 'Titel oder Album suchen'),
    h('div', { class: 'search-layout' }, kb.node, results)));
  return { node, keyboard: kb, render: () => search('', ++seq), destroy() { clearTimeout(timer); seq++; },
    onAction(a) {
      if (!focused?.closest('.osk')) return false;
      if (a === 'west') { kb.backspace(); return true; }
      if (a === 'north') { kb.type(' '); return true; }
      return false;
    } };
}

function musicHomeScreen() {
  const node = h('div', { class: 'screen' });
  const content = h('div', {}, h('div', { class: 'spinner' }));
  const head = sectionHead('♪', 'Musik', 'Alben, Künstler und Playlists aus Jellyfin');
  node.append(h('div', { class: 'scroll' }, head, content));
  const screen = {
    node,
    onAction: () => false,
    async render() {
      if (await ndMusicHome(screen, content, head)) return; // Musik-Profil (Navidrome) eingerichtet
      const views = ((await call('jf:home').catch(() => ({ views: [] }))).views || []).filter((v) => v.CollectionType === 'music');
      content.textContent = '';
      const nav = h('div', { class: 'navrow' }, h('button', { class: 'chip focusable', oncdselect: openMenu }, '☰ Menü'), jamChip());
      if (S.nd?.configured) nav.append(h('button', { class: 'chip focusable', oncdselect: () => push(ndProfileAddScreen()) }, '👤 Musik-Profil einrichten (Navidrome)'));
      if (S.player?.active && S.player.audio) nav.append(h('button', { class: 'chip focusable', oncdselect: () => push(nowPlayingScreen()) }, '♪ Läuft gerade'),
        h('button', { class: 'chip focusable', oncdselect: () => push(nowPlayingScreen({ showQueue: true })) }, '☰ Warteschlange'));
      if (!views.length) {
        content.append(nav, h('div', { class: 'empty music-empty' },
          h('div', { class: 'eq' }, [1, 2, 3, 4, 5, 6, 7].map(() => h('i'))),
          h('h2', {}, 'Noch keine Musik'),
          h('p', {}, 'Sobald auf dem Server eine Musik-Bibliothek in Jellyfin eingerichtet ist (z. B. über Lidarr), erscheinen hier Alben, Künstler und Playlists. Abgespielt wird dann über den WiiM.')));
        focusFirst(screen); return;
      }
      nav.prepend(h('button', { class: 'chip focusable accent', oncdselect: startRandomAll }, h('span', { class: 'ci' }, '∞'), 'Zufallsmix aus aller Musik'));
      nav.append(...views.map((v) => h('button', { class: 'chip focusable', oncdselect: () => push(libraryScreen(v)) }, v.Name)));
      content.append(nav);
      const mixHost = h('div', {});
      content.append(mixHost);
      call('music:mixes').then((mx) => {
        const tile = (label, sub, icon, open, cls = '') => h('button', { class: `card mix-card focusable ${cls}`, tabindex: -1, oncdselect: open },
          h('div', { class: 'img mix-img' }, h('span', { class: 'mix-icon' }, icon)), h('div', { class: 'title' }, label), h('div', { class: 'sub' }, sub));
        const section = (title, cards) => (cards.length ? h('section', { class: 'row' }, h('h2', {}, title), h('div', { class: 'row-items' }, cards)) : null);
        append(mixHost,
          section('Stimmungen', mx.moods.map((m) => tile(m.name, m.genres.slice(0, 3).join(', '), m.icon,
            () => push(trackListScreen({ title: m.name, sub: 'Stimmung · ' + m.genres.slice(0, 4).join(', '), kind: 'mood', id: m.id })), 'mood-' + m.id))),
          section('Genres', mx.genres.map((g) => tile(g.name, g.count ? `${g.count} Titel` : 'Genre', '♫',
            () => push(trackListScreen({ title: g.name, sub: 'Genre · zufällige Auswahl', kind: 'genre', id: g.name }))))),
          section('Playlists', mx.playlists.map((p) => tile(p.Name, p.ChildCount ? `${p.ChildCount} Titel` : 'Playlist', '☰',
            () => push(trackListScreen({ title: p.Name, sub: 'Playlist', kind: 'playlist', id: p.Id }))))));
      }).catch(() => {});
      for (const v of views) {
        const items = await call('jf:items', { parentId: v.Id, recursive: true, includeItemTypes: 'MusicAlbum', sortBy: 'DateCreated', sortOrder: 'Descending', limit: 24 }).catch(() => ({ Items: [] }));
        const r = row(`Neu in ${v.Name}`, items.Items);
        if (r) content.append(r);
      }
      focusFirst(screen);
    },
  };
  return screen;
}

// ---------- Musik-Jam (Gastgeber am Fernseher) ----------
// Gäste scannen den QR-Code und bestimmen über eine Webseite die Musik (siehe docs/musik-jam.md).

const jamWatchers = new Set();
cd.on('jam', (st) => { S.jam = st; for (const fn of jamWatchers) fn(st); drawMini(S.player); });

function jamChip() {
  const b = h('button', { class: 'chip focusable jam-chip', oncdselect: () => push(jamScreen()) }, '🎉 Musik-Jam');
  const mark = (st) => {
    if (!b.isConnected && b.dataset.shown) { jamWatchers.delete(mark); return; } // Seite neu aufgebaut
    if (b.isConnected) b.dataset.shown = '1';
    b.classList.toggle('active', !!st?.active);
    b.textContent = st?.active ? '🎉 Musik-Jam läuft' : '🎉 Musik-Jam';
  };
  mark(S.jam);
  cd.call('jam:status').then((st) => { S.jam = st; mark(st); }).catch(() => {});
  jamWatchers.add(mark);
  return b;
}

const JAM_MODE = { playing: 'Läuft gerade', stopped: 'Angehalten', interrupted: 'Wartet – gerade läuft etwas anderes', idle: 'Gerade läuft nichts' };

function jamScreen() {
  const node = h('div', { class: 'screen jam-screen' });
  const body = h('div', { class: 'jam-body' }, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('🎉', 'Musik-Jam', 'Gäste wählen am eigenen Mobilgerät die Musik – über den Wohnzimmer-Lautsprecher'), body));
  let lastKey = null;
  const hostAct = async (a, done) => {
    try { const st = await cd.call('jam:action', a); S.jam = st; draw(st); if (done) toast(done); }
    catch (e) { toast(e.message, 'error'); }
  };

  function startPanel(st) {
    return h('div', { class: 'jam-start' },
      h('h2', {}, 'Gemeinsam Musik hören'),
      h('p', {}, 'Am Fernseher erscheint ein QR-Code. Wer im WLAN oder Tailnet ist, öffnet damit eine Webseite – ohne App und ohne Konto – sucht Songs aus deiner Musik und hängt sie an die gemeinsame Warteschlange.'),
      h('p', { class: 'muted' }, 'Alle dürfen die Reihenfolge ändern, Songs löschen, überspringen und die Lautstärke bis zu deiner Grenze regeln. Du kannst Gäste sperren und den Jam jederzeit beenden.'),
      h('div', { class: 'actions' },
        h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: async (ev) => {
          const btn = ev.currentTarget; btn.disabled = true;
          try { const r = await call('jam:start'); S.jam = r; draw(r); toast('Jam gestartet'); } catch { btn.disabled = false; }
        } }, '🎉 Jam starten')),
      h('p', { class: 'muted small' }, `Gäste erreichen den Jam über Port ${st?.port || 8765} – nur im Heimnetz und Tailnet, nie aus dem Internet.`));
  }

  function row(e, i) {
    const r = h('div', { class: 'list-item jam-row focusable', data: { key: 'q:' + e.id }, oncdselect: () => hostAct({ type: 'play-now', entryId: e.id }) },
      h('span', { class: 'jam-pos' }, String(i + 1)),
      e.cover ? h('img', { class: 'jam-cov', src: img(e.cover, 'Primary', e.coverTag, 120), alt: '' }) : h('span', { class: 'jam-cov none' }, '♪'),
      h('div', { class: 'jam-ri' }, h('div', { class: 'jam-rt' }, e.title), h('div', { class: 'jam-rs' }, [e.artist, 'von ' + e.by].filter(Boolean).join(' · '))));
    r.jamEntry = e;
    return r;
  }

  function draw(st) {
    if (!node.isConnected && body.childElementCount) return;
    const keyOf = (n) => n?.dataset?.key;
    if (focused && node.contains(focused)) lastKey = keyOf(focused) || lastKey;
    body.textContent = '';
    if (!st?.active) { body.append(startPanel(st)); restore(); return; }
    const s = st.state; const c = s.current;
    const left = h('div', { class: 'jam-qr' },
      st.qr ? h('img', { class: 'jam-code', src: st.qr, alt: 'QR-Code zum Jam' }) : h('div', { class: 'jam-code none' }, 'QR-Code nicht verfügbar'),
      h('div', { class: 'jam-scan' }, 'Mit der Kamera eines Mobilgeräts scannen'),
      st.qrUrl ? h('code', { class: 'jam-url' }, st.qrUrl.replace(/^http:\/\//, '')) : null,
      st.urls?.tailnet && st.urls.tailnet !== st.qrUrl ? h('div', { class: 'jam-alt' }, 'Tailnet: ', h('code', {}, st.urls.tailnet.replace(/^http:\/\//, ''))) : null,
      h('div', { class: 'jam-guests' }, s.guests === 1 ? '1 Gast dabei' : `${s.guests} Gäste dabei`));
    const now = h('div', { class: 'jam-now' },
      c?.cover ? h('img', { class: 'jam-art', src: img(c.cover, 'Primary', c.coverTag, 400), alt: '' }) : h('div', { class: 'jam-art none' }, '♪'),
      h('div', { class: 'jam-ni' },
        h('div', { class: 'jam-mode' + (s.mode === 'playing' ? ' live' : '') }, JAM_MODE[s.mode] || ''),
        h('div', { class: 'jam-title' }, c ? c.title : 'Noch kein Song'),
        h('div', { class: 'jam-sub' }, c ? [c.artist, c.album].filter(Boolean).join(' · ') : 'Gäste hängen über den QR-Code Songs an.'),
        c ? h('div', { class: 'jam-by' }, 'von ' + c.by) : null,
        h('div', { class: 'actions' },
          h('button', { class: 'action primary focusable', data: { key: 'pick' }, oncdselect: () => push(jamPickerScreen(st.sessionId)) }, 'Musik auswählen'),
          c && s.mode === 'playing' ? h('button', { class: 'action focusable', data: { key: 'skip' }, oncdselect: () => hostAct({ type: 'skip' }) }, '⏭ Überspringen') : null,
          (s.mode === 'stopped' || s.mode === 'interrupted' || (!c && s.queue.length)) ? h('button', { class: 'action primary focusable', data: { key: 'resume' }, oncdselect: () => hostAct({ type: 'resume' }) }, '▶ Weiter') : null,
          h('button', { class: 'action focusable', data: { key: 'rotate' }, oncdselect: () => confirmDialog('Neuer Link?', 'Alle Gäste müssen den QR-Code neu scannen. Die Warteschlange bleibt.', 'Neuer Link', async () => { try { const r = await call('jam:rotate'); S.jam = r; draw(r); } catch { /* Meldung kam schon */ } }) }, '🔗 Neuer Link'),
          h('button', { class: 'action danger focusable', data: { key: 'stop' }, oncdselect: () => confirmDialog('Jam beenden?', 'Der Link wird ungültig und die Musik stoppt.', 'Beenden', async () => { try { const r = await call('jam:stop'); S.jam = r; draw(r); } catch { /* Meldung kam schon */ } }) }, '■ Jam beenden'))));
    const queue = h('div', { class: 'jam-queue' }, h('h3', {}, `Warteschlange (${s.queue.length})`),
      s.queue.length ? s.queue.map(row) : h('p', { class: 'muted' }, 'Leer – Gäste hängen über ihr Mobilgerät Songs an.'));
    const blocked = (s.guestList || []).filter((g) => g.blocked);
    const extra = blocked.length ? h('div', { class: 'jam-blocked' }, h('h3', {}, 'Gesperrt'),
      blocked.map((g) => h('button', { class: 'chip focusable', data: { key: 'g:' + g.id }, oncdselect: () => hostAct({ type: 'unblock', guestId: g.id }, `${g.name} darf wieder mitmachen`) }, `${g.name} · Sperre aufheben`))) : null;
    body.append(h('div', { class: 'jam-grid' }, left, h('div', { class: 'jam-main' }, now, queue, extra)));
    restore();
  }

  function restore() {
    if (S.stack.at(-1)?.node !== node || S.overlay) return;
    const want = lastKey && body.querySelector(`[data-key="${CSS.escape(lastKey)}"]`);
    if (want) setFocus(want, { scroll: false });
    else if (!focused || !node.contains(focused) || !focused.isConnected) focusFirst(screen);
    updateHints();
  }

  const screen = {
    node,
    hints() {
      if (focused?.jamEntry) return [['A', 'a', 'Jetzt spielen'], ['X', 'x', 'Löschen'], ['Y', 'y', 'Gast sperren'], ['LT RT', 'dir', 'Verschieben'], ['B', 'b', 'Zurück']];
      return [['A', 'a', 'Auswählen'], ['B', 'b', 'Zurück']];
    },
    onAction(a) {
      const e = focused?.jamEntry;
      if (!e) return a === 'north'; // Y: keine Suche auf dieser Seite
      const st = S.jam?.state;
      const i = st ? st.queue.findIndex((q) => q.id === e.id) : -1;
      if (a === 'west') { hostAct({ type: 'remove', entryId: e.id }, `„${e.title}“ gelöscht`); return true; }
      if (a === 'lt' || a === 'rt') {
        if (i >= 0) { lastKey = 'q:' + e.id; hostAct({ type: 'move', entryId: e.id, to: Math.max(0, i + (a === 'rt' ? 1 : -1)) }); }
        return true;
      }
      if (a === 'north') {
        if (!e.guestId || e.guestId === 'host') { toast('Diesen Song hat der Gastgeber angehängt.'); return true; }
        confirmDialog(`${e.by} sperren?`, `${e.by} kann in diesem Jam nichts mehr tun. Die Songs bleiben in der Warteschlange.`, 'Sperren',
          () => hostAct({ type: 'block', guestId: e.guestId }, `${e.by} ist gesperrt`));
        return true;
      }
      return false;
    },
    async render() {
      jamWatchers.add(draw);
      try { const st = await cd.call('jam:status'); S.jam = st; draw(st); } catch { draw(null); }
    },
    destroy() { jamWatchers.delete(draw); },
  };
  return screen;
}
