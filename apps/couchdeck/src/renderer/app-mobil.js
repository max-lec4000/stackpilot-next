'use strict';
/* Couchdeck – Oberfläche: Weboberfläche: Koppeln, Geschickt/Zeigen, YouTube vom Mobilgerät.
 * Alle app-*.js teilen sich einen globalen Gültigkeitsbereich (klassische Skripte, keine Module);
 * die Ladereihenfolge steht in index.html. Alles ist mit Steuerkreuz + A/B bedienbar. */

/* global cd */ // von preload.js bereitgestellt

// ---------- Weboberfläche (Mobilgeräte) ----------

let webDialogRefresh = null;
cd.on('web', (st) => { S.web = st; webDialogRefresh?.(st); });
cd.call('web:status').then((st) => { S.web = st; }).catch(() => {});

const agoText = (ts) => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 2) return 'gerade eben';
  if (m < 60) return `vor ${m} min`;
  const hrs = Math.round(m / 60);
  return hrs < 48 ? `vor ${hrs} h` : `vor ${Math.round(hrs / 24)} Tagen`;
};
const shortUrl = (u) => String(u || '').replace(/^http:\/\//, '').replace(/\/$/, '');

const WEB_OPEN = { all: 'Alles', 'music-send': 'Musik + Schicken', send: 'Nur Schicken' };

async function openWebDialog() {
  let st = await cd.call('web:status').catch(() => null);
  if (!st) { toast('Weboberfläche nicht verfügbar', 'error'); return; }
  const box = h('div', { class: 'dialog web-dialog' });
  let pairing = null; // { code, qr, link, expires }
  let expiry = null;
  let addrQr = st.running ? await cd.call('web:qr').catch(() => null) : null;
  function draw() {
    const keep = focused && box.contains(focused) ? focused.dataset.key : null;
    box.textContent = '';
    box.append(h('h2', {}, '📲 Weboberfläche'));
    if (pairing && st.pairing) {
      box.append(h('div', { class: 'web-pair' },
        pairing.qr ? h('img', { class: 'jam-code', src: pairing.qr, alt: 'QR-Code zum Koppeln' }) : h('div', { class: 'jam-code none' }, 'QR-Code nicht verfügbar'),
        h('div', { class: 'web-pair-text' },
          h('p', {}, 'Mit der Kamera des Mobilgeräts scannen.'),
          h('p', { class: 'muted' }, 'Oder im Browser öffnen und diesen Code eingeben:'),
          h('div', { class: 'web-code' }, pairing.code.replace(/(\d{3})(\d{3})/, '$1 $2')),
          h('code', { class: 'jam-url' }, shortUrl(st.urls?.lan || st.urls?.tailnet)),
          st.urls?.tailnet && st.urls?.lan ? h('div', { class: 'jam-alt' }, 'Tailnet: ', h('code', {}, shortUrl(st.urls.tailnet))) : null,
          h('p', { class: 'muted small' }, 'Gilt 5 Minuten und für ein Gerät.'))),
        h('div', { class: 'actions' }, h('button', { class: 'action focusable', data: { key: 'cancel' }, oncdselect: async () => {
          pairing = null; st = await cd.call('web:pair-cancel').catch(() => st); draw();
        } }, 'Abbrechen')));
    } else {
      pairing = null;
      box.append(h('p', {}, 'Ein Mobilgerät als Fernbedienung, „Läuft gerade“ und zum Schicken von Fotos, PDFs und Links. Nur im Heimnetz und Tailnet erreichbar.'),
        h('button', { class: 'setting focusable', data: { key: 'toggle' }, oncdselect: async () => {
          st = await call('web:enable', !st.enabled).catch(() => st);
          addrQr = st.running ? await cd.call('web:qr').catch(() => null) : null;
          draw();
        } },
          h('span', {}, 'Weboberfläche'), h('span', { class: `val${st.running ? ' on' : ''}` }, st.enabled ? (st.running ? 'An' : 'An – startet nicht') : 'Aus')));
      if (st.running) {
        if (addrQr) box.append(h('div', { class: 'web-pair web-addr' }, h('img', { class: 'jam-code', src: addrQr, alt: 'QR-Code der Adresse' }),
          h('div', { class: 'web-pair-text' }, h('p', {}, 'Mit der Kamera scannen, um die Seite zu öffnen.'), h('code', { class: 'jam-url' }, shortUrl(st.urls?.lan || st.urls?.tailnet)))));
        else box.append(h('div', { class: 'setting' }, h('span', {}, 'Adresse'), h('span', { class: 'val' }, shortUrl(st.urls?.lan || st.urls?.tailnet) || '–')));
        box.append(h('button', { class: 'setting focusable', data: { key: 'open' }, oncdselect: async () => {
          const order = ['all', 'music-send', 'send'];
          st = await call('web:open', order[(order.indexOf(st.open) + 1) % order.length]).catch(() => st); draw();
        } }, h('span', {}, 'Ohne Koppeln erlaubt'), h('span', { class: 'val' }, WEB_OPEN[st.open] || WEB_OPEN.all)),
          h('button', { class: 'setting focusable', data: { key: 'pair' }, oncdselect: async () => {
            try {
              pairing = await call('web:pair-start'); st = pairing;
              clearTimeout(expiry);
              expiry = setTimeout(async () => { st = await cd.call('web:status').catch(() => st); draw(); }, Math.max(1000, pairing.expires - Date.now() + 500));
              draw();
            } catch { /* Meldung kam als Toast */ }
          } }, h('span', {}, '+ Gerät koppeln'), h('span', { class: 'val' }, st.open === 'all' ? 'nicht nötig' : 'für alle Rechte')));
      }
      box.append(h('h3', {}, st.devices.length ? 'Gekoppelte Geräte' : 'Noch keine Geräte gekoppelt'));
      for (const d of st.devices) {
        box.append(h('button', { class: 'setting focusable', data: { key: 'd-' + d.id }, oncdselect: () => confirmDialog(`„${d.name}“ entfernen?`,
          'Das Gerät kann Couchdeck danach nicht mehr steuern, bis es neu gekoppelt wird.', 'Entfernen', async () => { await call('web:remove', d.id).catch(() => {}); openWebDialog(); }) },
        h('span', {}, '📱 ' + d.name), h('span', { class: 'val' }, d.lastSeen ? agoText(d.lastSeen) : '')));
      }
      box.append(h('div', { class: 'actions' }, h('button', { class: 'action focusable', data: { key: 'close' }, oncdselect: closeOverlay }, 'Schließen')));
    }
    const again = keep && [...box.querySelectorAll('.focusable')].find((n) => n.dataset.key === keep);
    if (S.overlay?.node.contains(box)) setFocus(again || box.querySelector('.focusable'), { scroll: false });
  }
  webDialogRefresh = (s) => { st = s; draw(); };
  showOverlay(box, { centered: true, destroy: () => { webDialogRefresh = null; clearTimeout(expiry); if (pairing) cd.call('web:pair-cancel').catch(() => {}); } });
  draw();
}

/** Offene Bildschirmtastatur (oberste Ebene) – dorthin schreibt die Weboberfläche. */
function activeKeyboard() {
  const root = S.overlay ? S.overlay.node : S.stack.at(-1)?.node;
  if (!root) return null;
  const list = [...root.querySelectorAll('.osk')].filter((n) => n.cdKeyboard && n.offsetParent !== null);
  return list.at(-1) || null;
}
let webFocusSent = '';
setInterval(() => {
  if (!S.web?.running) return;
  const n = activeKeyboard();
  const k = n?.cdKeyboard;
  const root = n && (n.closest('.dialog') || n.closest('.screen'));
  const label = root?.querySelector('.screen-title, h2')?.textContent || 'Eingabe am Fernseher';
  const f = k ? { open: true, label, secret: k.secret(), value: k.secret() ? '' : k.value() } : { open: false };
  const key = JSON.stringify(f);
  if (key === webFocusSent) return;
  webFocusSent = key;
  cd.call('web:text-focus', f).catch(() => {});
}, 500);
cd.on('web-text', ({ value, submit } = {}) => {
  const k = activeKeyboard()?.cdKeyboard;
  if (!k || typeof value !== 'string') return;
  if (value !== k.value()) k.set(value);
  if (submit) k.submit();
  resetIdle();
});

// ---------- Geschickt und Zeigen (vom Mobilgerät, Kurzbefehl) ----------

const daysLeft = (it) => Math.max(0, Math.ceil((it.expires - Date.now()) / 86_400_000));
const SENT_ICON = { pdf: '📄', image: '🖼', link: '🔗', text: '📝' };

/** Geschicktes öffnen: YouTube abspielen, Jellyfin-Eintrag öffnen, sonst groß zeigen. */
async function openSent(it, { list = null } = {}) {
  if (it.kind === 'link' && it.link?.type === 'youtube') { ytPlay([{ kind: 'video', id: it.link.id, title: 'YouTube-Video' }]); return; }
  if (it.kind === 'link' && it.link?.type === 'jellyfin' && S.auth.loggedIn) {
    try { openItem(await cd.call('jf:item', it.link.id)); return; } catch { /* nicht gefunden → als Link zeigen */ }
  }
  // Film/Serie von TMDB oder IMDb: in Seerr öffnen (dort anfragen), sonst als Link mit QR-Code
  if (it.kind === 'link' && (it.link?.type === 'tmdb' || it.link?.type === 'imdb') && S.auth.loggedIn) {
    try {
      if ((await cd.call('seerr:status'))?.configured) {
        const stub = it.link.type === 'tmdb' ? { mediaType: it.link.mediaType, id: it.link.id } : await cd.call('seerr:imdb', it.link.id);
        if (stub) { if (S.overlay) closeOverlay(); push(seerrDetailScreen(stub)); return; }
      }
    } catch { /* Seerr nicht erreichbar → als Link zeigen */ }
  }
  if (S.overlay) closeOverlay();
  if (S.stack.at(-1)?.showItem) pop(); // nur ein „Zeigen“ zur Zeit
  push(showScreen(it, list));
}

cd.on('sent-show', ({ item } = {}) => { if (item) { noteActivity(); openSent(item); } });

// Stöbern am Mobilgerät (W2): „Am TV öffnen“ bzw. Seerr-Seite
cd.on('web-open', async (p = {}) => {
  noteActivity(); stopSaver();
  if (!S.auth.loggedIn) return;
  if (S.overlay) closeOverlay();
  if (S.stack.at(-1)?.showItem) pop();
  if (S.section !== 'kino') switchSection('kino');
  try {
    if (p.type === 'jf') openItem(await cd.call('jf:item', p.id));
    else if (p.type === 'seerr') push(seerrDetailScreen({ mediaType: p.mediaType, id: p.id }));
  } catch (e) { toast('Nicht gefunden: ' + e.message, 'error'); }
});
cd.on('later', () => { const top = S.stack.at(-1); if (top?.kinoHome) top.refresh(); });
cd.on('sent', () => { const top = S.stack.at(-1); if (top?.sentList) top.refresh(); top?.onSent?.(); });

/** Liste „Geschickt“: A zeigen, X löschen. */
function sentScreen() {
  const node = h('div', { class: 'screen' });
  const content = h('div', {}, h('div', { class: 'spinner' }));
  node.append(h('div', { class: 'scroll' }, sectionHead('📥', 'Geschickt', 'Vom Mobilgerät · nach 30 Tagen automatisch weg'), content));
  let items = [];
  async function load({ keepFocus = false } = {}) {
    const keepId = keepFocus ? focused?.sentItem?.id : null;
    items = await cd.call('sent:list').catch(() => []);
    content.textContent = '';
    if (!items.length) {
      content.append(h('div', { class: 'empty' }, h('h2', {}, 'Noch nichts geschickt'),
        h('p', {}, 'In der Weboberfläche am Mobilgerät unter „Schicken“ Fotos, PDFs, Links oder Text auswählen – oder im Teilen-Menü „Auf Couchdeck zeigen“.')));
      return;
    }
    const cards = items.map((it) => {
      const card = h('button', { class: 'card wide focusable sent-card', tabindex: -1, oncdselect: () => openSent(it, { list: items }) },
        h('div', { class: 'img', style: it.thumb ? { backgroundImage: `url("cdsent://t/${it.id}")` } : {} },
          it.thumb ? null : h('div', { class: 'fallback' }, h('span', { class: 'sent-icon' }, SENT_ICON[it.kind] || '📥'),
            it.kind === 'text' ? h('span', { class: 'sent-snippet' }, it.text.slice(0, 120)) : it.kind === 'link' ? h('span', { class: 'sent-snippet' }, it.url.replace(/^https?:\/\//, '').slice(0, 80)) : null),
          it.kind === 'pdf' && it.pages ? h('div', { class: 'badge' }, `${it.pages} S.`) : null),
        h('div', { class: 'title' }, it.name),
        h('div', { class: 'sub' }, `${it.from} · ${agoText(it.at)} · noch ${daysLeft(it)} ${daysLeft(it) === 1 ? 'Tag' : 'Tage'}`));
      card.sentItem = it;
      return card;
    });
    content.append(h('div', { class: 'grid sent-grid' }, cards));
    const again = keepId && cards.find((c) => c.sentItem.id === keepId);
    if (again) setFocus(again, { scroll: false }); else if (!keepFocus || !content.contains(focused)) focusFirst(screen);
    updateHints();
  }
  const screen = {
    node, sentList: true, render: load, refresh: () => load({ keepFocus: true }), onShow: () => load({ keepFocus: true }),
    onAction(a) {
      const it = focused?.sentItem;
      if (a === 'west' && it) {
        confirmDialog('Löschen?', `„${it.name}“ von ${it.from} wird gelöscht.`, 'Löschen', async () => {
          await cd.call('sent:remove', it.id).catch((e) => toast(e.message, 'error'));
          load({ keepFocus: true });
        });
        return true;
      }
      return false;
    },
    hints: () => [['A', 'a', 'Zeigen'], ['X', 'x', 'Löschen'], ['B', 'b', 'Zurück']],
  };
  return screen;
}

/**
 * Zeigen am Fernseher: PDF (Seiten als Bilder aus Couchdeck), Foto, Text oder Link mit QR-Code.
 * ←/→ bzw. LB/RB blättern, LT/RT zoomen, Pfeile verschieben, A = Diashow (Fotos) bzw. Seitenbreite (PDF), Y = ganz.
 */
function showScreen(item, list = null) {
  // Fotos zum Weiterblättern in der Reihenfolge des Schickens (älteste zuerst)
  const onlyPhotos = (l) => l.filter((x) => x.kind === 'image').sort((a, b) => a.at - b.at);
  let photos = onlyPhotos(list || []);
  const loadPhotos = () => cd.call('sent:list').then((l) => { photos = onlyPhotos(l); if (it.kind === 'image') showBar(); }).catch(() => {});
  if (!list) loadPhotos();
  let it = item;
  let page = it.kind === 'pdf' ? Math.min(it.page || 1, it.pages || 1) : 1;
  let zoom = 1; let px = 0; let py = 0; let aspect = it.width && it.height ? it.width / it.height : null;
  let slide = null; let pageSave = null; let sharpTimer = null; let barTimer = null;
  const img = h('img', { class: 'show-img', alt: '', draggable: 'false' });
  const stage = h('div', { class: 'show-stage' });
  const bar = h('div', { class: 'show-bar' });
  const node = h('div', { class: 'screen show-screen' }, stage, bar);

  const report = () => cd.call('web:show-state', { open: true, id: it.id, kind: it.kind, name: it.name, page, pages: it.pages || null, zoom, slideshow: !!slide }).catch(() => {});
  const showBar = () => {
    const parts = [it.name, it.from && `von ${it.from}`];
    if (it.kind === 'pdf') parts.push(`Seite ${page} / ${it.pages || '?'}`);
    if (it.kind === 'image' && photos.length > 1) parts.push(`${photos.findIndex((x) => x.id === it.id) + 1} / ${photos.length}`);
    if (zoom > 1.01) parts.push(`${Math.round(zoom * 100)} %`);
    if (slide) parts.push('Diashow');
    bar.textContent = parts.filter(Boolean).join(' · ');
    bar.classList.add('on');
    clearTimeout(barTimer);
    barTimer = setTimeout(() => bar.classList.remove('on'), 4000);
  };

  function base() {
    const W = stage.clientWidth || window.innerWidth; const H = stage.clientHeight || window.innerHeight;
    const a = aspect || 0.75;
    return W / H > a ? { W, H, w: H * a, h: H } : { W, H, w: W, h: W / a };
  }
  function layout() {
    if (it.kind !== 'pdf' && it.kind !== 'image') return;
    const b = base();
    const w = b.w * zoom; const hh = b.h * zoom;
    const maxX = Math.max(0, (w - b.W) / 2); const maxY = Math.max(0, (hh - b.H) / 2);
    px = Math.max(-maxX, Math.min(maxX, px)); py = Math.max(-maxY, Math.min(maxY, py));
    Object.assign(img.style, { width: `${w}px`, height: `${hh}px`, left: `${(b.W - w) / 2 + px}px`, top: `${(b.H - hh) / 2 + py}px` });
    if (it.kind === 'pdf') { clearTimeout(sharpTimer); sharpTimer = setTimeout(() => setSrc(w), 250); }
  }
  function setSrc(w) {
    const want = Math.min(4000, Math.ceil((w * (window.devicePixelRatio || 1)) / 200) * 200);
    const src = `cdsent://p/${it.id}/${page}?w=${want}`;
    if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; }
  }
  img.addEventListener('load', () => {
    const a = img.naturalWidth / img.naturalHeight;
    if (a && Math.abs(a - (aspect || 0)) > 0.01) { aspect = a; layout(); }
    stage.classList.remove('loading');
  });
  img.addEventListener('error', () => { stage.classList.remove('loading'); toast(it.kind === 'pdf' ? 'Diese Seite lässt sich nicht anzeigen.' : 'Bild lässt sich nicht anzeigen.', 'error'); });

  async function draw() {
    stage.textContent = '';
    stage.classList.toggle('doc', it.kind === 'pdf' || it.kind === 'image');
    if (it.kind === 'pdf' || it.kind === 'image') {
      stage.classList.add('loading');
      zoom = 1; px = 0; py = 0;
      aspect = it.width && it.height ? it.width / it.height : (it.kind === 'pdf' ? aspect : null);
      delete img.dataset.src;
      stage.append(img);
      if (it.kind === 'image') img.src = `cdsent://f/${it.id}`;
      layout();
      if (it.kind === 'pdf') setSrc(base().w);
    } else if (it.kind === 'text') {
      const qr = h('img', { class: 'show-qr', alt: '' });
      stage.append(h('div', { class: 'show-text' }, h('div', { class: 'show-text-body' }, it.text), qr));
      cd.call('sent:qr', it.id).then((src) => { if (src) qr.src = src; else qr.remove(); }).catch(() => qr.remove());
    } else {
      const qr = h('img', { class: 'show-qr big', alt: '' });
      stage.append(h('div', { class: 'show-link' }, h('div', { class: 'sh-title' }, it.name), h('div', { class: 'show-url' }, it.url),
        qr, h('p', { class: 'muted' }, 'Mit einem Mobilgerät scannen, um den Link zu öffnen.')));
      cd.call('sent:qr', it.id).then((src) => { if (src) qr.src = src; }).catch(() => {});
    }
    showBar(); report();
  }

  function goPage(n, { fromBottom = false } = {}) {
    if (it.kind !== 'pdf') return false;
    const p = Math.max(1, Math.min(it.pages || 1, n));
    if (p === page) return true;
    page = p; py = fromBottom ? -1e6 : 1e6; // oben bzw. (rückwärts) unten beginnen
    layout(); setSrc(base().w * zoom);
    clearTimeout(pageSave); pageSave = setTimeout(() => cd.call('sent:page', { id: it.id, page }).catch(() => {}), 800);
    showBar(); report();
    return true;
  }
  function goPhoto(dir) {
    if (photos.length < 2) return false;
    const i = photos.findIndex((x) => x.id === it.id);
    it = photos[(i + dir + photos.length) % photos.length];
    draw();
    return true;
  }
  const flip = (dir) => (it.kind === 'pdf' ? goPage(page + dir, { fromBottom: false }) : goPhoto(dir));
  function setZoom(z) {
    const nz = Math.max(1, Math.min(5, z));
    if (Math.abs(nz - zoom) < 0.001) return;
    px *= nz / zoom; py *= nz / zoom; zoom = nz; layout(); showBar(); report();
  }
  function fitWidth() {
    const b = base();
    setZoom(zoom > 1.01 ? 1 : b.W / b.w);
    if (zoom > 1.01) { py = 1e6; layout(); } // oben beginnen
  }
  function toggleSlide() {
    if (it.kind !== 'image' || photos.length < 2) return;
    if (slide) { clearInterval(slide); slide = null; } else slide = setInterval(() => goPhoto(1), 7000);
    showBar(); report();
  }
  function pan(a) {
    const b = base(); const w = b.w * zoom; const hh = b.h * zoom;
    const canX = w > b.W + 1; const canY = hh > b.H + 1;
    const stepX = b.W * 0.25; const stepY = b.H * 0.35;
    if (a === 'left' || a === 'right') {
      if (!canX) return flip(a === 'right' ? 1 : -1);
      px += a === 'right' ? -stepX : stepX;
    } else {
      if (!canY) return it.kind === 'pdf' ? goPage(page + (a === 'down' ? 1 : -1), { fromBottom: a === 'up' }) : true;
      const maxY = (hh - b.H) / 2;
      if (a === 'down' && py <= -maxY + 1) return goPage(page + 1);
      if (a === 'up' && py >= maxY - 1) return goPage(page - 1, { fromBottom: true });
      py += a === 'down' ? -stepY : stepY;
    }
    layout();
    return true;
  }

  const onResize = () => layout();
  window.addEventListener('resize', onResize);
  const screen = {
    node, showItem: true, keepAwake: true, ownsBumpers: true, hintsFixed: true, noChrome: true, onSent: loadPhotos,
    render: () => requestAnimationFrame(draw),
    onAction(a) {
      if (slide && a !== 'select' && a !== 'back') { clearInterval(slide); slide = null; }
      if (['up', 'down', 'left', 'right'].includes(a)) { if (it.kind === 'pdf' || it.kind === 'image') pan(a); return true; }
      if (a === 'lb' || a === 'rb') { flip(a === 'rb' ? 1 : -1); return true; }
      if (a === 'lt' || a === 'rt') { setZoom(zoom * (a === 'rt' ? 1.35 : 1 / 1.35)); return true; }
      if (a === 'north') { setZoom(1); return true; }
      if (a === 'select') { if (it.kind === 'pdf') fitWidth(); else if (it.kind === 'image') toggleSlide(); else if (it.kind === 'link' || it.kind === 'text') showBar(); return true; }
      if (a === 'playpause' && !S.player?.active && it.kind === 'image') { toggleSlide(); return true; }
      if (a === 'west') return true;
      return false;
    },
    hints: () => it.kind === 'pdf' ? [['←→', 'dir', 'Blättern'], ['LT RT', 'menu', 'Zoom'], ['A', 'a', 'Seitenbreite'], ['B', 'b', 'Zurück']]
      : it.kind === 'image' ? [['←→', 'dir', 'Weiter'], ['LT RT', 'menu', 'Zoom'], ['A', 'a', 'Diashow'], ['B', 'b', 'Zurück']]
        : [['B', 'b', 'Zurück']],
    destroy() {
      clearInterval(slide); clearTimeout(sharpTimer); clearTimeout(barTimer);
      if (pageSave) { clearTimeout(pageSave); cd.call('sent:page', { id: it.id, page }).catch(() => {}); }
      window.removeEventListener('resize', onResize);
      cd.call('web:show-state', { open: false }).catch(() => {});
    },
  };
  return screen;
}

// ---------- YouTube vom Mobilgerät streamen ----------

let castCodeTarget = null;
cd.on('cast-code', (code) => { if (castCodeTarget) castCodeTarget.textContent = code || 'Kein Code – später nochmal'; });

async function openCastDialog() {
  const st = await cd.call('cast:status').catch(() => ({ enabled: false, running: false }));
  const code = h('div', { class: 'cast-code' }, '');
  const state = st.running ? `Bereit als „${st.name}“${st.senders?.length ? ' · verbunden: ' + st.senders.join(', ') : ''}`
    : st.enabled ? `Nicht bereit${st.error ? ' (' + st.error + ')' : ''}` : 'Ausgeschaltet';
  const box = h('div', { class: 'dialog' },
    h('h2', {}, '📱 YouTube vom Mobilgerät streamen'),
    h('p', {}, `Im selben WLAN in der YouTube-App auf „Streamen“ tippen und „${st.name || 'Couchdeck'}“ wählen. Das Mobilgerät bleibt Fernbedienung; abgespielt wird nur, was du dort auswählst – keine YouTube-Vorschläge.`),
    h('p', { class: 'muted' }, state),
    code,
    h('div', { class: 'actions' },
      st.running ? h('button', { class: 'action primary focusable', 'data-autofocus': true, oncdselect: async () => {
        castCodeTarget = code; code.textContent = 'Code wird geholt …';
        await cd.call('cast:pair').catch((e) => { code.textContent = e.message; });
      } }, 'Mit TV-Code verbinden') : null,
      h('button', { class: 'action focusable', oncdselect: async () => {
        const r = await cd.call('cast:set', !st.enabled).catch((e) => ({ error: e.message }));
        closeOverlay(); toast(r.running ? 'Streamen vom Mobilgerät ist an' : r.error && st.enabled === false ? 'Streamen: ' + r.error : 'Streamen vom Mobilgerät ist aus');
      } }, st.enabled ? 'Ausschalten' : 'Einschalten'),
      h('button', { class: 'action focusable', oncdselect: closeOverlay }, 'Schließen')));
  showOverlay(box, { centered: true, destroy: () => { castCodeTarget = null; cd.call('cast:pair-stop').catch(() => {}); } });
}
