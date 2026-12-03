'use strict';
// Rückblick („Wrapped“) aus dem Hörprotokoll eines Nutzers: Minuten, Top-Songs/-Künstler/-Alben,
// Hörzeiten, längste Serie, neu entdeckte Künstler – für ein Jahr oder einen Monat.
// Daten: hoerprotokoll.js (JSONL je Nutzer und Monat). Rechnet in Ortszeit des Geräts.

const FALLBACK_MS = 210000; // ohne Dauerangabe: 3,5 Minuten je Wiedergabe

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Zeitraum: { year } oder { year, month } (1–12) → [von, bis) in Sekunden. */
function range({ year, month }) {
  const from = month ? new Date(year, month - 1, 1) : new Date(year, 0, 1);
  const to = month ? new Date(year, month, 1) : new Date(year + 1, 0, 1);
  return [from.getTime() / 1000, to.getTime() / 1000];
}

/** Welche Jahre/Monate gibt es? (für die Auswahl) */
function periods(listens) {
  const years = new Map();
  for (const e of listens) {
    const d = new Date(e.at * 1000);
    const y = d.getFullYear();
    if (!years.has(y)) years.set(y, new Set());
    years.get(y).add(d.getMonth() + 1);
  }
  return [...years].sort((a, b) => b[0] - a[0]).map(([year, months]) => ({ year, months: [...months].sort((a, b) => a - b) }));
}

function top(map, n = 10) {
  return [...map.values()].sort((a, b) => b.plays - a.plays || b.ms - a.ms).slice(0, n)
    .map(({ ms, ...x }) => ({ ...x, minutes: Math.round(ms / 60000) }));
}

/** Rückblick für einen Zeitraum. `listens` = alle Wiedergaben des Nutzers (für „neu entdeckt“). */
function review(listens, period, { topN = 10 } = {}) {
  const [from, to] = range(period);
  const all = [...listens].sort((a, b) => a.at - b.at);
  const firstSeen = new Map();
  for (const e of all) if (!firstSeen.has(e.artist)) firstSeen.set(e.artist, e.at);
  const inside = all.filter((e) => e.at >= from && e.at < to);
  const tracks = new Map(); const artists = new Map(); const albums = new Map();
  const hours = Array(24).fill(0); const weekdays = Array(7).fill(0); const months = Array(12).fill(0);
  const days = new Set();
  let ms = 0;
  for (const e of inside) {
    const dur = e.durationMs || FALLBACK_MS;
    ms += dur;
    const d = new Date(e.at * 1000);
    hours[d.getHours()] += 1;
    weekdays[(d.getDay() + 6) % 7] += 1; // Montag = 0
    months[d.getMonth()] += Math.round(dur / 60000);
    days.add(dayKey(d));
    const add = (map, key, base) => { const x = map.get(key) || { ...base, plays: 0, ms: 0 }; x.plays += 1; x.ms += dur; map.set(key, x); };
    add(tracks, `${e.track}\u0000${e.artist}`, { track: e.track, artist: e.artist, album: e.album || null, mbid: e.recordingMbid || null });
    add(artists, e.artist, { artist: e.artist });
    if (e.album) add(albums, `${e.album}\u0000${e.artist}`, { album: e.album, artist: e.artist });
  }
  // längste Serie aufeinanderfolgender Tage mit Musik
  const sorted = [...days].sort();
  let best = { days: 0, from: null, to: null }; let run = 0; let start = null; let prev = null;
  for (const k of sorted) {
    const d = new Date(k + 'T12:00:00');
    if (prev && Math.round((d - prev) / 86400000) === 1) run += 1; else { run = 1; start = k; }
    if (run > best.days) best = { days: run, from: start, to: k };
    prev = d;
  }
  const discovered = [...firstSeen].filter(([, at]) => at >= from && at < to).map(([artist]) => artist);
  const peakHour = hours.indexOf(Math.max(...hours));
  return {
    period, plays: inside.length, minutes: Math.round(ms / 60000), activeDays: days.size,
    topTracks: top(tracks, topN), topArtists: top(artists, Math.min(topN, 10)), topAlbums: top(albums, Math.min(topN, 10)),
    hours, weekdays, months: period.month ? null : months, peakHour: inside.length ? peakHour : null,
    streak: best, newArtists: { count: discovered.length, examples: discovered.slice(0, 8) },
    clients: [...inside.reduce((m, e) => m.set(e.client || 'unbekannt', (m.get(e.client || 'unbekannt') || 0) + 1), new Map())]
      .sort((a, b) => b[1] - a[1]).map(([client, plays]) => ({ client, plays })),
  };
}

module.exports = { review, periods, range };
