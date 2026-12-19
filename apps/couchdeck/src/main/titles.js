'use strict';
// Titelsprache im Kino-Bereich (Einstellung kino.titleLang): 'original' | 'de' | 'en'.
// Original: Filme/Serien aus dem englischen oder deutschen Sprachraum im Originaltitel, alles andere deutsch.
// Jellyfin führt die Mediathek deutsch und nennt die Originalsprache nicht – erkannt wird sie am Produktionsland.
// Seerr liefert Titel englisch (Anzeigesprache dort) samt Originaltitel und -sprache; deutsche Titel holt seerr.js nach.

const MODES = ['original', 'de', 'en'];
const EN = new Set(['United States', 'United States of America', 'USA', 'United Kingdom', 'UK', 'Great Britain', 'England', 'Scotland', 'Wales',
  'Ireland', 'Canada', 'Australia', 'New Zealand']);
const DE = new Set(['Germany', 'Deutschland', 'West Germany', 'East Germany', 'Austria', 'Österreich', 'Switzerland', 'Schweiz']);

const modeOf = (cfg) => (MODES.includes(cfg?.kino?.titleLang) ? cfg.kino.titleLang : 'original');

/** Sprache nach dem ersten Produktionsland: 'en' | 'de' | null (unbekannt). */
function langOfCountries(list) {
  const c = (list || [])[0];
  if (!c) return null;
  if (EN.has(c)) return 'en';
  if (DE.has(c)) return 'de';
  return 'other';
}

/** Soll für diese Sprache der Originaltitel stehen? */
function wantsOriginal(mode, lang) {
  if (mode === 'original') return lang === 'en' || lang === 'de';
  if (mode === 'en') return lang === 'en';
  return lang === 'de'; // Deutsch: der Originaltitel ist bei deutschen Filmen ohnehin der deutsche
}

/** Jellyfin: Titel eines Films/einer Serie nach der Einstellung (Name ist deutsch, OriginalTitle das Original). */
function jfTitle(it, mode) {
  if (!it?.OriginalTitle || it.OriginalTitle === it.Name) return null;
  return wantsOriginal(mode, langOfCountries(it.ProductionLocations)) ? it.OriginalTitle : null;
}

/**
 * Jellyfin-Antwort umschreiben (Liste mit Items oder einzelner Eintrag). Serien merken sich ihren Titel, damit
 * Folgen (SeriesName) mitziehen; unbekannte Serien meldet onUnknownSeries zum Nachladen.
 */
function localizeJf(res, mode, series, onUnknownSeries) {
  const fix = (it) => {
    if (!it || typeof it !== 'object') return;
    if (it.Type === 'Movie' || it.Type === 'Series' || it.Type === 'Video') {
      const t = jfTitle(it, mode);
      if (it.Type === 'Series') series.set(it.Id, { orig: it.OriginalTitle || null, lang: langOfCountries(it.ProductionLocations) });
      if (t) { it.LocalName = it.Name; it.Name = t; }
    }
    if ((it.Type === 'Episode' || it.Type === 'Season') && it.SeriesId && it.SeriesName) {
      const s = series.get(it.SeriesId);
      if (!s) onUnknownSeries?.(it.SeriesId);
      else if (s.orig && wantsOriginal(mode, s.lang) && s.orig !== it.SeriesName) it.SeriesName = s.orig;
    }
  };
  if (Array.isArray(res?.Items)) res.Items.forEach(fix);
  else if (Array.isArray(res)) res.forEach(fix);
  else fix(res);
  return res;
}

/** Seerr: angezeigter Titel. it.title ist englisch (Seerr-Anzeigesprache), it.deTitle der nachgeholte deutsche. */
function seerrTitle(it, mode) {
  if (it.origTitle && wantsOriginal(mode, it.origLang)) return it.origTitle;
  if (mode === 'en') return it.title;
  return it.deTitle || it.title;
}

/** Braucht dieser Seerr-Eintrag den deutschen Titel? */
function needsGerman(it, mode) {
  if (it.mediaType !== 'movie' && it.mediaType !== 'tv') return false;
  if (mode === 'en') return false;
  return !(it.origTitle && wantsOriginal(mode, it.origLang));
}

module.exports = { MODES, modeOf, langOfCountries, wantsOriginal, jfTitle, localizeJf, seerrTitle, needsGerman };
