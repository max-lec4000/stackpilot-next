'use strict';
// Einstellungen je Serie (serien.json, nur für Couchdeck lesbar):
//   audio  – gemerkte Tonsprache ('de', 'en', 'ja' …), gesetzt, sobald jemand in einer Folge die Tonspur wechselt
//   sub    – gemerkter Untertitel: 'off' oder { lang, forced }, gesetzt beim Wechsel des Untertitels
//   intro  – 'auto' (Intro automatisch überspringen) | 'ask' (Knopf zeigen) | fehlt = globale Einstellung
//   upNext – 'end' (Countdown zur nächsten Folge erst ganz am Ende) | fehlt = automatisch (ab dem Abspann)
// Dazu die Spurwahl nach Max' Regel: Originalton (in der Datei als Standard markiert, siehe spuren-bereinigen),
// Untertitel nur Deutsch/Englisch – bei deutschem/englischem Ton nur erzwungene, sonst Deutsch vor Englisch.
const fs = require('fs');
const path = require('path');

const LANG = { ger: 'de', deu: 'de', de: 'de', german: 'de', deutsch: 'de', eng: 'en', en: 'en', english: 'en' };
const KNOWN = new Set(['de', 'en']);

/** Sprachcode vereinheitlichen: 'ger'/'deu' → 'de', 'eng' → 'en', sonst klein geschrieben, unbekannt → null. */
function langOf(s) {
  const raw = String((s && typeof s === 'object' ? s.Language : s) || '').trim().toLowerCase();
  if (!raw || raw === 'und' || raw === 'unk' || raw === 'mul' || raw === 'zxx') return null;
  return LANG[raw] || raw;
}

/**
 * Ton- und Untertitelspur wählen. streams: Jellyfin-MediaStreams (nur abspielbare), prefs: gemerkte Wahl der Serie.
 * fallbackAudio/fallbackSub: Jellyfins Vorschlag, falls nichts anderes passt. Ergebnis: { audioIndex, subtitleIndex }
 * (subtitleIndex -1 = aus).
 */
function chooseTracks(streams, prefs = {}, { fallbackAudio = null, fallbackSub = -1 } = {}) {
  const audio = (streams || []).filter((s) => s.Type === 'Audio');
  const subs = (streams || []).filter((s) => s.Type === 'Subtitle');
  const p = prefs || {};

  const a = (p.audio && audio.find((s) => langOf(s) === p.audio))
    || audio.find((s) => s.IsDefault)
    || audio.find((s) => s.Index === fallbackAudio)
    || audio[0] || null;
  const audioIndex = a ? a.Index : fallbackAudio;
  const audioLang = a ? langOf(a) : null;

  let subtitleIndex;
  if (p.sub === 'off') subtitleIndex = -1;
  else if (p.sub && typeof p.sub === 'object') {
    const same = subs.filter((s) => langOf(s) === p.sub.lang);
    const hit = same.find((s) => !!s.IsForced === !!p.sub.forced) || same[0];
    subtitleIndex = hit ? hit.Index : autoSub(subs, audioLang, fallbackSub);
  } else subtitleIndex = autoSub(subs, audioLang, fallbackSub);
  return { audioIndex, subtitleIndex };
}

/** Untertitel ohne gemerkte Wahl: verständlicher Ton → nur erzwungene; sonst Deutsch, dann Englisch. */
function autoSub(subs, audioLang, fallbackSub) {
  const ok = subs.filter((s) => KNOWN.has(langOf(s)));
  if (!subs.length) return -1;
  if (audioLang == null && !ok.length) return fallbackSub ?? -1; // nichts bekannt – Jellyfins Vorschlag
  if (audioLang == null || KNOWN.has(audioLang)) {
    const forced = ok.filter((s) => s.IsForced);
    const hit = forced.find((s) => langOf(s) === audioLang) || forced.find((s) => langOf(s) === 'de') || forced[0];
    return hit ? hit.Index : -1;
  }
  const full = ok.filter((s) => !s.IsForced);
  const hit = full.find((s) => langOf(s) === 'de') || full.find((s) => langOf(s) === 'en')
    || ok.find((s) => langOf(s) === 'de') || ok[0];
  return hit ? hit.Index : -1;
}

class SeriesPrefs {
  constructor({ file, log = () => {} } = {}) {
    this.file = file;
    this.log = log;
    this.data = null;
  }

  load() {
    if (this.data) return this.data;
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch { this.data = {}; }
    if (typeof this.data !== 'object' || Array.isArray(this.data)) this.data = {};
    return this.data;
  }

  get(seriesId) {
    if (!seriesId) return {};
    return { ...(this.load()[String(seriesId)] || {}) };
  }

  /** Teilweise ändern; null/undefined entfernt einen Eintrag. name wird zur Lesbarkeit der Datei mitgespeichert. */
  set(seriesId, patch = {}) {
    if (!seriesId) return {};
    const all = this.load();
    const id = String(seriesId);
    const cur = { ...(all[id] || {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (!['audio', 'sub', 'intro', 'upNext', 'name'].includes(k)) continue;
      if (v == null) delete cur[k]; else cur[k] = v;
    }
    if (Object.keys(cur).filter((k) => k !== 'name').length) all[id] = cur; else delete all[id];
    this.save();
    return { ...(all[id] || {}) };
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
      fs.chmodSync(this.file, 0o600);
    } catch (e) { this.log('Serien-Einstellungen nicht gespeichert:', e.message); }
  }
}

module.exports = { SeriesPrefs, chooseTracks, langOf };
