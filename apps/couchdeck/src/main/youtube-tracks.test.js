'use strict';
// YouTube: Originalton bevorzugen, Tonspur und Auflösung im Player wechseln (ohne weiteren Abruf).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.COUCHDECK_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ytspur-'));
const { Player } = require('./player');
const { HlsTrimmer } = require('./hls');
const { ytStreams, ytVariant, langName } = require('./youtube-tracks');

// Form wie in echten yt-dlp-Antworten (Client visionos): HLS-Ton ohne Codec-Angabe, schlecht → gut sortiert
const au = (id, language, format_note, extra = {}) => ({ format_id: id, protocol: 'm3u8_native', vcodec: 'none', acodec: null, language, format_note, url: `a/${id}`, ...extra });
const vi = (id, height, vcodec = 'vp09.00.40.08', extra = {}) => ({ format_id: id, protocol: 'm3u8_native', height, width: Math.round(height * 16 / 9), fps: 24, vcodec, acodec: 'none', url: `v/${id}`, ...extra });
const FORMATS = [
  { format_id: 'sb0', protocol: 'mhtml', vcodec: 'none', acodec: 'none', url: 'x' },
  au('233-0', 'ar', 'العربية - dubbed'), au('233-2', 'de', 'Deutsch - dubbed'),
  au('234-0', 'ar', 'العربية - dubbed'), au('234-2', 'de', 'Deutsch - dubbed'), au('234-4', 'fr', 'Français - dubbed-auto'),
  au('234-23', 'en-US', 'American English - original (original)', { language_preference: 10 }),
  au('140-5', 'de', 'German, medium', { protocol: 'https', acodec: 'mp4a.40.2' }),
  vi('230', 360, 'avc1.4D401E'), vi('605', 360), vi('232', 720), vi('137', 1080, 'avc1.640028', { protocol: 'https' }),
  vi('614', 1080), vi('616', 1080), vi('701', 2160, 'av01.0.12M.08'),
];
const by = (id) => FORMATS.find((f) => f.format_id === id);
const answer = (a = '234-23', v = '616') => ({ duration: 1500, formats: FORMATS, requested_formats: [by(v), by(a)] });

test('Tonspuren: Original zuerst, dann Deutsch; je Sprache die beste, nur gleiche Übertragungsart', () => {
  const s = ytStreams(answer());
  assert.deepEqual(s.audios.map((a) => [a.key, a.label, a.url]), [
    ['en-US', 'Englisch · Original', 'a/234-23'],
    ['de', 'Deutsch · synchronisiert', 'a/234-2'],
    ['ar', 'Arabisch · synchronisiert', 'a/234-0'],
    ['fr', 'Französisch · automatisch übersetzt', 'a/234-4'],
  ]);
  assert.equal(s.audioKey, 'en-US');
  assert.deepEqual(s.videos.map((v) => [v.height, v.label, v.url]), [[1080, '1080p', 'v/616'], [720, '720p', 'v/232'], [360, '360p', 'v/605']],
    'ohne AV1 und ohne https-Formate');
});

test('Originalton hat Vorrang, auch wenn yt-dlp eine übersetzte Spur gewählt hat', () => {
  const s = ytStreams(answer('234-2'));
  assert.equal(s.audio, 'a/234-23');
  assert.equal(s.audioKey, 'en-US');
});

test('Eine Spur (Pilz-Video), keine Sprachangabe, Bild und Ton in einem, Hochkant und 60 Bilder', () => {
  const one = au('234', 'de', 'Default, high');
  const s = ytStreams({ formats: [au('233', 'de', 'Default, low'), one, vi('605', 360)], requested_formats: [vi('605', 360), one] });
  assert.deepEqual(s.audios.map((a) => a.label), ['Deutsch']);
  assert.equal(s.audio, 'a/234');
  const none = ytStreams({ requested_formats: [vi('605', 360), au('234', null, null)] });
  assert.deepEqual([none.audio, none.audios.map((a) => a.label), none.videos.length], ['a/234', ['Standard'], 1]);
  const b = vi('18', 360, 'avc1', { acodec: 'mp4a' });
  const single = ytStreams({ ...b, formats: [b, vi('605', 720)] });
  assert.deepEqual([single.video, single.audio, single.audios, single.videos.map((v) => v.height)], ['v/18', null, [], [360]]);
  const tall = vi('616', 1920, 'vp09', { width: 1080, fps: 60 });
  assert.equal(ytStreams({ formats: [tall], requested_formats: [tall, one] }).videos[0].label, '1080p60');
  assert.throws(() => ytStreams({ requested_formats: [vi('605', 360), { ...one, url: null }] }), /Ton-Adresse/);
  assert.equal(langName('zh-Hans') !== langName('zh-Hant'), true);
});

test('Variante: nur das Gewählte ändert sich, das Vorgehaltene bleibt unberührt', () => {
  const s = ytStreams(answer());
  const v = ytVariant(s, { audio: 'de', height: 720 });
  assert.deepEqual([v.video, v.audio, v.height, v.audioKey], ['v/232', 'a/234-2', 720, 'de']);
  assert.deepEqual([s.video, s.audio], ['v/616', 'a/234-23']);
  assert.equal(ytVariant(s, { audio: 'xx', height: 999 }), s);
  assert.equal(ytVariant(null, { audio: 'de' }), null);
});

test('Segmentlisten: gleiches Bild mit anderer Tonspur wird nicht verwechselt', async () => {
  const hls = new HlsTrimmer();
  const fetchText = async (u) => `#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:5,\n${u}.ts\n#EXT-X-ENDLIST`;
  try {
    const get = async (audio) => {
      const p = await hls.prepare({ video: 'http://x/v.m3u8', audio }, { fetchText });
      return (await fetch(p.at(0).audio)).text();
    };
    assert.match(await get('http://x/en.m3u8'), /en\.m3u8\.ts/);
    assert.match(await get('http://x/de.m3u8'), /de\.m3u8\.ts/);
    assert.match(await get('http://x/en.m3u8'), /en\.m3u8\.ts/);
    hls.forget({ video: 'http://x/v.m3u8', audio: 'http://x/de.m3u8' });
    assert.equal(hls.entries.size, 1);
  } finally { hls.stop(); }
});

function playing(a) {
  const p = new Player({});
  const cmds = [];
  p.mpv = { command: async (...x) => { cmds.push(x); }, set: async () => {}, get: async () => [] };
  p.hls = { prepare: async () => null, forget: () => {} };
  p.current = { yt: true, entry: { id: 'x', title: 'X' }, item: { Type: 'YouTube', Name: 'X' }, direct: ytStreams(a || answer()), titleOpts: 't', pick: null };
  p.state.pos = 321;
  const loads = () => cmds.filter((c) => c[0] === 'loadfile');
  const osd = () => cmds.filter((c) => c[0] === 'show-text').at(-1)?.[1];
  const done = () => { p.current.reloading = false; p.current.hasPrev = false; clearTimeout(p.current.seekWatch); };
  return { p, loads, osd, done };
}

test('Umschalten lädt an derselben Stelle neu; Ton- und Qualitätswahl bleiben zusammen bestehen', async () => {
  const { p, loads, osd, done } = playing();
  assert.deepEqual(p.ytInfo().audio.map((a) => a.on), [true, false, false, false]);
  assert.equal(await p.ytSetAudio(2), true);
  assert.equal(loads().length, 1);
  assert.equal(loads()[0][1], 'v/616');
  assert.match(loads()[0][3], /start=321.*audio-file=%7%a\/234-2/);
  assert.equal(await p.ytSetQuality(720), false, 'während des Ladens nicht noch einmal');
  done();
  assert.equal(await p.ytSetQuality('720'), true);
  assert.equal(loads()[1][1], 'v/232');
  assert.match(loads()[1][3], /a\/234-2/, 'gewählte Sprache bleibt');
  assert.deepEqual(p.current.pick, { audio: 'de', height: 720 });
  assert.match(osd(), /720p \(nur dieses Video\)/);
  done();
  await p.ytSetQuality(720);
  assert.equal(loads().length, 2, 'schon gewählt: nicht neu laden');
  assert.equal(await p.ytSetAudio(99), false);
});

test('Tonspur-Taste: Original ↔ Deutsch; bei nur einer Spur sagt sie das', async () => {
  const { p, done } = playing();
  await p.cycle('audio'); done();
  assert.equal(p.current.direct.audioKey, 'de');
  await p.cycle('audio'); done();
  assert.equal(p.current.direct.audioKey, 'en-US');
  const one = playing({ requested_formats: [vi('605', 360), au('234', 'de', 'Default, high')] });
  await one.p.cycle('audio');
  assert.equal(one.osd(), 'Nur eine Tonspur: Deutsch');
  await one.p.cycle('subtitle');
  assert.equal(one.osd(), 'Keine Untertitel');
  assert.equal(one.loads().length, 0);
});

test('Scheitert das Umschalten, geht es mit der vorherigen Wahl weiter', async () => {
  const { p, loads, done } = playing();
  await p.ytSetAudio(2); done();
  p.yt = { forget: () => {} };
  p.restartMpv = async () => {};
  const starts = [];
  p.playYtCurrent = async (entry, o) => { starts.push(o); };
  await p.ytSetQuality(360);
  clearTimeout(p.current.seekWatch);
  await p.ytRecover(p.current, 'Test', 321);
  assert.deepEqual(starts[0].pick, { audio: 'de' }, 'ohne die gescheiterte Auflösung');
  assert.equal(starts[0].start, 321);

  // Segmentliste der neuen Wahl nicht ladbar: gar nicht erst umschalten
  const q = playing();
  q.p.current.trim = { at: () => ({ video: 'v', audio: 'a' }) };
  assert.equal(await q.p.ytSetAudio(2), false);
  assert.equal(q.loads().length, 0);
  assert.equal(q.p.current.direct.audioKey, 'en-US');
  assert.equal(loads().length, 2);
});
