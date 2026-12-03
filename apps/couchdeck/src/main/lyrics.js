'use strict';
// Liedtexte: zuerst aus Navidrome (eingebettet oder .lrc neben der Datei), sonst – wenn erlaubt
// (Einstellung music.lyricsOnline) – von LRCLIB (lrclib.net, frei, ohne Konto). An LRCLIB gehen nur
// Titel, Künstler, Album und Dauer; keine Adressen, keine Nutzerdaten.

const LRCLIB = 'https://lrclib.net/api';
const UA = 'Couchdeck (Fernseher-Oberflaeche, https://lrclib.net)';

/** LRC-Text ([mm:ss.xx] Zeile) → [{ at, text }] (sortiert, leere Zeilen bleiben als Pause). */
function parseLrc(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const words = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) {
      const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
      out.push({ at: Number(m[1]) * 60 + Number(m[2]) + frac, text: words });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

function fromLrclib(r) {
  if (!r) return null;
  if (r.syncedLyrics) { const lines = parseLrc(r.syncedLyrics); if (lines.length) return { synced: true, lines, source: 'LRCLIB' }; }
  if (r.plainLyrics) return { synced: false, lines: r.plainLyrics.split(/\r?\n/).map((text) => ({ at: null, text })), source: 'LRCLIB' };
  if (r.instrumental) return { synced: false, lines: [], instrumental: true, source: 'LRCLIB' };
  return null;
}

/** Liedtext bei LRCLIB: genaue Abfrage (mit Dauer), sonst Suche nach Titel + Künstler. */
async function lrclib({ title, artist, album, duration }, { fetchImpl = (...a) => fetch(...a) } = {}) {
  if (!title || !artist) return null;
  const get = async (path, params) => {
    const res = await fetchImpl(`${LRCLIB}/${path}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    if (res.status === 404) { await res.body?.cancel?.().catch(() => {}); return null; }
    if (!res.ok) throw new Error(`LRCLIB antwortet mit ${res.status}`);
    return res.json();
  };
  if (duration) {
    const exact = await get('get', { track_name: title, artist_name: artist, ...(album ? { album_name: album } : {}), duration: String(Math.round(duration)) }).catch(() => null);
    const r = fromLrclib(exact);
    if (r) return r;
  }
  const list = await get('search', { track_name: title, artist_name: artist }).catch(() => null);
  if (!Array.isArray(list) || !list.length) return null;
  // ähnliche Dauer bevorzugen (±3 s), synchronisierte Texte zuerst
  const near = (x) => (duration && x.duration ? Math.abs(x.duration - duration) <= 3 : true);
  const best = list.find((x) => near(x) && x.syncedLyrics) || list.find((x) => near(x) && x.plainLyrics) || list.find((x) => x.syncedLyrics || x.plainLyrics);
  return fromLrclib(best);
}

module.exports = { parseLrc, lrclib, fromLrclib };
