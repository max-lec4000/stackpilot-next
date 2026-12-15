'use strict';
/**
 * Tonspuren und Auflösungen eines YouTube-Videos aus der yt-dlp-Antwort (-J).
 *
 * yt-dlp liefert bei jedem Abruf ohnehin alle Auflösungen und Tonspuren mit. Couchdeck merkt sie sich,
 * damit im Player umgeschaltet werden kann, ohne YouTube noch einmal zu fragen (Bot-Sperre).
 * Die Formate sind von schlecht nach gut sortiert – je Sprache bzw. Höhe gilt deshalb das letzte.
 */

const isHls = (f) => /^m3u8/.test(f?.protocol || '');
const base = (code) => String(code || '').toLowerCase().split('-')[0];

let names = null;
/** Deutscher Name einer Sprache („en-US“ → „Englisch“); Chinesisch u. Ä. behält die Schriftart. */
function langName(code) {
  if (!code) return null;
  try {
    names ||= new Intl.DisplayNames(['de'], { type: 'language', languageDisplay: 'standard' });
    return names.of(/^[a-z]{2,3}-[A-Z][a-z]{3}/.test(code) ? code : base(code)) || code;
  } catch { return code; }
}

/** Art der Tonspur: original | dubbed | auto (automatisch übersetzt) | descriptive | null. */
function audioKind(f) {
  const note = String(f.format_note || '').toLowerCase();
  if (/descri/.test(note)) return 'descriptive';
  if (/original/.test(note) || Number(f.language_preference) >= 10) return 'original';
  if (/dubbed[- ]auto|auto[- ]dubbed/.test(note)) return 'auto';
  if (/dubbed/.test(note)) return 'dubbed';
  return null;
}

const KIND_LABEL = { original: 'Original', dubbed: 'synchronisiert', auto: 'automatisch übersetzt', descriptive: 'Audiodeskription' };
const RANK = { original: 0 };
const LANG_RANK = { de: 1, en: 2 };

/** Auswahl aus allen Formaten, passend zur gewählten Kombination (gleiche Übertragungsart). */
function ytOptions(formats, video, audio) {
  const list = (formats || []).filter((f) => f?.url && f.protocol !== 'mhtml');

  const byHeight = new Map();
  for (const f of [...list, video]) {
    if (!f?.height || !f.url || f.vcodec === 'none' || isHls(f) !== isHls(video)) continue;
    if (f !== video && /^av01/.test(f.vcodec || '')) continue;
    // Getrennter Ton: nur reine Bildspuren; sonst nur Formate, die den Ton schon enthalten
    if (f !== video && (audio ? f.acodec !== 'none' : f.acodec === 'none')) continue;
    byHeight.set(f.height, f);
  }
  const videos = [...byHeight.values()].sort((a, b) => b.height - a.height).map((f) => {
    const lines = f.width ? Math.min(f.width, f.height) : f.height; // Hochkant: kurze Seite zählt
    return { height: f.height, label: `${lines}p${f.fps > 40 ? Math.round(f.fps) : ''}`, url: f.url };
  });

  const byLang = new Map();
  if (audio) {
    for (const f of [...list, audio]) {
      if (f.vcodec !== 'none' || f.acodec === 'none' || isHls(f) !== isHls(audio) || /\bdrc\b/i.test(f.format_note || '')) continue;
      const kind = audioKind(f);
      const key = `${f.language || ''}${kind === 'descriptive' ? '+ad' : ''}`;
      byLang.set(key, { key, lang: f.language || null, kind, url: f.url });
    }
  }
  const rank = (a) => RANK[a.kind] ?? (a.kind === 'descriptive' ? 9 : LANG_RANK[base(a.lang)] || 5);
  const audios = [...byLang.values()]
    .map((a) => ({ ...a, label: [langName(a.lang) || 'Standard', KIND_LABEL[a.kind]].filter(Boolean).join(' · ') }))
    .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'de'));

  return { videos, audios };
}

/**
 * Stream-Adressen + Auswahl. Der Originalton hat immer Vorrang, egal was yt-dlp gewählt hat.
 */
function ytStreams(d) {
  const parts = d.requested_formats || [d];
  const video = parts.find((f) => f.vcodec && f.vcodec !== 'none') || parts[0];
  // Ton = die andere angeforderte Spur. Achtung: yt-dlp meldet bei HLS-Tonspuren den Codec oft
  // als unbekannt (acodec leer) – eine Suche nach "acodec" fand sie nicht, das Video lief stumm.
  const audio = parts.find((f) => f !== video) || null;
  if (!video?.url) throw new Error('keine Stream-Adresse');
  if (parts.length > 1 && !audio?.url) throw new Error('keine Ton-Adresse');
  const { videos, audios } = ytOptions(d.formats, video, audio);
  const chosen = audios.find((a) => a.kind === 'original') || audios.find((a) => a.url === audio?.url) || null;
  return {
    video: video.url, audio: chosen?.url || audio?.url || null,
    duration: d.duration || null, height: video.height || null,
    audioKey: chosen?.key ?? null, videos, audios,
  };
}

/** Dieselben Adressen mit anderer Tonspur und/oder Auflösung; Unbekanntes bleibt, wie es ist. */
function ytVariant(direct, pick) {
  if (!direct || !pick) return direct;
  const a = pick.audio != null ? direct.audios?.find((x) => x.key === pick.audio) : null;
  const v = pick.height ? direct.videos?.find((x) => x.height === pick.height) : null;
  if (!a && !v) return direct;
  return {
    ...direct,
    ...(v ? { video: v.url, height: v.height } : {}),
    ...(a ? { audio: a.url, audioKey: a.key } : {}),
  };
}

module.exports = { ytOptions, ytStreams, ytVariant, audioKind, langName, langBase: base };
