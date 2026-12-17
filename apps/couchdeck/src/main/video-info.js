'use strict';
// Infos zum laufenden Video: Angaben aus der yt-dlp-Antwort bzw. von Jellyfin so aufbereiten, dass die
// Bedienleiste (deploy/couchdeck_osc.lua) und die Oberfläche sie nur noch zeichnen. Reine Funktionen, kein Abruf.

const TEXT_LIMIT = 5000;
// Maße der Info-Tafel in mpv, bezogen auf 1080 Zeilen (die Bedienleiste rechnet auf die echte Größe um)
// (text: 20 schmaler als die Tafel, weil kleinere Bildschirme die Schriftgröße aufrunden)
const PANEL = { text: 668, title: 36, body: 25, titleLines: 3 };

// ---------- Angaben aus yt-dlp ----------

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' && Number(v) >= 0 ? Number(v) : null);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const ytUrl = (v) => (typeof v === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(v) ? v : null);

/** „20251107“ → Sekunden (Mittag UTC, damit der Tag in jeder Zeitzone stimmt). */
function uploadDate(v) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(v || ''));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) / 1000 : null;
}

/** Das Wissenswerte aus der Antwort von `yt-dlp -J` (dieselbe, aus der die Stream-Adressen kommen). */
function ytMeta(d) {
  if (!d || typeof d !== 'object') return null;
  return {
    title: str(d.title),
    channel: str(d.channel) || str(d.uploader),
    channelId: str(d.channel_id),
    channelUrl: ytUrl(d.channel_url) || ytUrl(d.uploader_url),
    subscribers: num(d.channel_follower_count),
    date: num(d.timestamp) || uploadDate(d.upload_date),
    duration: num(d.duration),
    views: num(d.view_count),
    likes: num(d.like_count),
    category: str(d.categories?.[0]),
    live: d.live_status === 'is_live',
    description: str(d.description)?.slice(0, TEXT_LIMIT) || null,
  };
}

/** Kanal zum Öffnen (Format wie yt:channel) – aus dem Eintrag, sonst aus den geladenen Angaben. */
function channelOf(entry, info) {
  const id = entry?.channelId || info?.channelId || null;
  const url = entry?.channelUrl || info?.channelUrl || (id ? `https://www.youtube.com/channel/${id}` : null);
  if (!id || !url) return null;
  return { kind: 'channel', id, url, title: info?.channel || entry?.channel || 'Kanal', thumb: null };
}

// ---------- Anzeige ----------

const count = (n) => Number(n).toLocaleString('de-DE');

function short(n) {
  if (n >= 1e6) return `${(n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: n >= 1e7 ? 0 : 1 })} Mio.`;
  if (n >= 1e4) return `${Math.round(n / 1e3)} Tsd.`;
  return count(n);
}

const plural = (n, one, many) => `vor ${n} ${n === 1 ? one : many}`;
function ago(sec, now = Date.now()) {
  const d = Math.floor((now / 1000 - sec) / 86400);
  if (d < 1) return 'heute';
  if (d < 2) return 'gestern';
  if (d < 14) return plural(d, 'Tag', 'Tagen');
  if (d < 60) return plural(Math.floor(d / 7), 'Woche', 'Wochen');
  if (d < 365) return plural(Math.floor(d / 30.4), 'Monat', 'Monaten');
  return plural(Math.floor(d / 365), 'Jahr', 'Jahren');
}

/** „7. November 2025, vor 5 Wochen“ */
function dateText(sec, now = Date.now()) {
  if (!sec) return null;
  return `${new Date(sec * 1000).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}, ${ago(sec, now)}`;
}

function clock(sec) {
  if (!sec) return null;
  const s = Math.round(sec); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  const two = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** Angaben zu einem YouTube-Video als Zeilen [Bezeichnung, Wert]; Unbekanntes fehlt einfach. */
function ytFacts(entry, info, now = Date.now()) {
  const views = info?.views ?? entry?.views;
  const duration = info?.duration || entry?.duration;
  return [
    ['Veröffentlicht', dateText(info?.date || entry?.timestamp, now)],
    ['Aufrufe', views ? count(views) : null],
    ['Gefällt mir', info?.likes ? count(info.likes) : null],
    ['Länge', info?.live || entry?.live ? 'Live' : clock(duration)],
  ].filter(([, v]) => v);
}

const subscribersText = (info) => (info?.subscribers ? `${short(info.subscribers)} Abonnenten` : null);

/** Infos zu einer Kachel (Oberfläche): fertige Texte, damit Datum und Zahlen überall gleich aussehen. */
function ytDetails(entry, info, now = Date.now()) {
  if (!info) return null;
  return {
    channel: channelOf(entry, info), subscribers: subscribersText(info),
    facts: ytFacts(entry, info, now), description: info.description,
  };
}

// ---------- Text für mpv ----------

/**
 * Fremden Text für die Bedienleiste säubern: keine Steuer- und Richtungszeichen, keine Emojis (mpv zeichnet sie
 * nicht zuverlässig). ©, ® und ™ bleiben. Geschweifte Klammern und \ maskiert die Bedienleiste selbst.
 */
function plain(s) {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .replace(/(?![©®™])\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}⃣︀-️\u{E0000}-\u{E007F}]/gu, '')
    .replace(/(?!\n)[\p{Cc}​-‏‪-‮⁠-⁩﻿]/gu, '')
    .replace(/ {2,}/g, ' ');
}

// Zeichenbreiten von Noto Sans (1/1000 Geviert) für U+0020–U+007E – mpv bricht frei gesetzten Text nicht selbst um
const WIDTHS = {
  regular: [260,269,408,646,572,831,732,225,300,300,551,572,268,322,268,372,572,572,572,572,572,572,572,572,572,572,268,268,572,572,572,434,899,639,650,632,730,556,519,728,741,339,273,619,524,907,760,781,605,781,622,549,556,731,600,930,586,566,572,329,372,329,572,444,281,561,615,480,615,564,344,615,618,258,258,534,258,935,618,605,615,615,413,479,361,618,508,786,529,510,470,380,551,380,572],
  bold: [260,286,472,646,572,901,750,266,339,339,545,572,285,322,285,413,572,572,572,572,572,572,572,572,572,572,285,285,572,572,572,477,897,690,672,637,740,560,549,724,765,389,331,664,565,943,813,796,628,796,660,551,579,756,650,967,667,624,579,331,413,331,572,411,362,604,633,514,633,591,387,633,657,305,305,620,305,982,657,619,633,633,454,497,434,657,569,856,578,569,488,394,551,394,572],
};
const LINE = 1.362; // Schriftgröße in ASS = Zeilenhöhe der Schrift, nicht das Geviert

function charWidth(ch, bold) {
  const t = bold ? WIDTHS.bold : WIDTHS.regular;
  const c = ch.codePointAt(0);
  if (c >= 32 && c < 127) return t[c - 32];
  const base = ch.normalize('NFD').codePointAt(0); // ä → a, é → e
  if (base >= 32 && base < 127) return t[base - 32];
  if (/\p{M}/u.test(ch)) return 0;
  if (/[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-｠\u{20000}-\u{3FFFF}]/u.test(ch)) return 1000; // CJK
  if (/[·‚‘’•]/.test(ch)) return 380;
  return /[…—ßшщжюмфШЩЖЮМФ]/.test(ch) ? 1000 : 700;
}

/** Breite in Bildpunkten bei Schriftgröße size. */
function textWidth(s, size, bold = false) {
  let w = 0;
  for (const ch of s) w += charWidth(ch, bold);
  return (w / 1000) * (size / LINE);
}

/** Umbruch an Leerzeichen; überlange Wörter (Adressen, Text ohne Leerzeichen) werden hart getrennt. */
function wrap(s, width, size, { bold = false, max = Infinity } = {}) {
  const lines = [];
  for (const para of plain(s).split('\n')) {
    let line = '';
    for (let word of para.trim().split(' ')) {
      const joined = line ? `${line} ${word}` : word;
      if (textWidth(joined, size, bold) <= width) { line = joined; continue; }
      if (line) lines.push(line);
      while (textWidth(word, size, bold) > width) {
        const chars = [...word]; let n = 0; let w = 0;
        while (n < chars.length && (w += (charWidth(chars[n], bold) / 1000) * (size / LINE)) <= width) n++;
        n = Math.max(1, n);
        lines.push(chars.slice(0, n).join(''));
        word = chars.slice(n).join('');
      }
      line = word;
    }
    lines.push(line);
  }
  // höchstens eine Leerzeile hintereinander, keine am Anfang oder Ende
  const tidy = lines.filter((l, i) => l || (i > 0 && lines[i - 1]));
  while (tidy.length && !tidy.at(-1)) tidy.pop();
  if (tidy.length <= max) return tidy;
  const cut = tidy.slice(0, max);
  let last = cut[max - 1];
  while (last && textWidth(`${last}…`, size, bold) > width) last = [...last].slice(0, -1).join('');
  cut[max - 1] = `${last.trimEnd()}…`;
  return cut;
}

const oneLine = (s, width, size, bold) => wrap(String(s).replace(/\s+/g, ' '), width, size, { bold, max: 1 })[0] || '';

function panel({ title, sub, facts, text, buttons }) {
  return {
    title: wrap(String(title || '').replace(/\s+/g, ' '), PANEL.text, PANEL.title, { bold: true, max: PANEL.titleLines }),
    sub: sub ? oneLine(sub, PANEL.text, 27, true) : '',
    facts: facts.map(([k, v]) => [k, oneLine(v, PANEL.text - 190, PANEL.body)]),
    text: text ? wrap(text, PANEL.text, PANEL.body) : [],
    buttons,
  };
}

/**
 * Tafel zum laufenden YouTube-Video.
 * @param {object} o.entry Eintrag der Warteschlange · o.info ytMeta() oder null · o.now {quality, audio}: was gerade läuft
 * @param {object} o.state {favorite, later} · o.pip Bild-in-Bild möglich (nur dann gibt es den QR-Code)
 */
function ytPanel({ entry, info = null, now = {}, state = {}, pip = true, at = Date.now() }) {
  const chan = channelOf(entry, info);
  const picture = [now.quality, now.audio].filter(Boolean).join(' · ');
  return panel({
    title: info?.title || entry.title || 'YouTube',
    sub: [info?.channel || entry.channel, subscribersText(info)].filter(Boolean).join(' · '),
    facts: [...ytFacts(entry, info, at), ...(picture ? [['Bild und Ton', picture]] : [])],
    text: info?.description,
    buttons: [
      ...(chan ? [{ key: 'visit', label: 'Kanal besuchen' }, { key: 'favorite', label: state.favorite ? 'Kanal gemerkt' : 'Kanal merken', on: !!state.favorite }] : []),
      { key: 'later', label: state.later ? 'Auf der Liste' : 'Später ansehen', on: !!state.later },
      ...(pip ? [{ key: 'phone', label: 'Auf Mobilgerät ansehen' }] : []),
      { key: 'close', label: 'Schließen' },
    ],
  });
}

/** Tafel zu Film oder Folge (Jellyfin). remaining: Sekunden bis zum Ende. */
function filmPanel(it, { remaining = 0, at = Date.now() } = {}) {
  const ep = it.Type === 'Episode';
  const min = Math.round((it.RunTimeTicks || 0) / 6e8);
  const two = (x) => String(x).padStart(2, '0');
  const code = ep && it.ParentIndexNumber != null && it.IndexNumber != null ? `S${two(it.ParentIndexNumber)}E${two(it.IndexNumber)}` : null;
  return panel({
    title: ep ? it.SeriesName || it.Name : it.Name,
    sub: ep ? [code, it.Name].filter(Boolean).join(' · ') : '',
    facts: [
      ['Jahr', it.ProductionYear ? String(it.ProductionYear) : null],
      ['Laufzeit', min ? (min >= 60 ? `${Math.floor(min / 60)} Std. ${min % 60} min` : `${min} min`) : null],
      ['Endet um', remaining > 0 ? new Date(at + remaining * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : null],
      ['Genre', (it.Genres || []).slice(0, 3).join(', ') || null],
      ['Bewertung', it.CommunityRating ? `${it.CommunityRating.toLocaleString('de-DE', { maximumFractionDigits: 1 })} von 10` : null],
      ['Freigabe', it.OfficialRating || null],
    ].filter(([, v]) => v),
    text: it.Overview || 'Keine Beschreibung vorhanden.',
    buttons: [{ key: 'visit', label: 'Detailseite öffnen' }, { key: 'close', label: 'Schließen' }],
  });
}

module.exports = { ytMeta, channelOf, ytFacts, ytDetails, ytPanel, filmPanel, plain, wrap, textWidth, dateText, ago, PANEL, TEXT_LIMIT };
