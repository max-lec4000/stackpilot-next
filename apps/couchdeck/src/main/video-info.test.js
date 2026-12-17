'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ytMeta, channelOf, ytDetails, ytPanel, filmPanel, plain, wrap, textWidth, dateText, ago, PANEL, TEXT_LIMIT } = require('./video-info');

const NOW = new Date(2026, 11, 15, 20, 0).getTime();
const RAW = {
  id: 'abcdefghijk', title: 'Pilze züchten', channel: 'Waldkanal', channel_id: 'UC123', channel_url: 'https://www.youtube.com/channel/UC123',
  uploader_url: 'https://www.youtube.com/@wald', channel_follower_count: 1234567, upload_date: '20261107', timestamp: 1794052800,
  duration: 754, view_count: 98765, like_count: 4321, categories: ['Education'], description: 'Zeile eins\n\nhttps://example.org/' + 'x'.repeat(6000),
};
const ENTRY = { kind: 'video', id: 'abcdefghijk', title: 'Pilze züchten', channel: 'Waldkanal', channelId: 'UC123', channelUrl: 'https://www.youtube.com/channel/UC123' };

test('Angaben aus der yt-dlp-Antwort, Beschreibung begrenzt, fremde Adressen verworfen', () => {
  const m = ytMeta(RAW);
  assert.equal(m.channel, 'Waldkanal');
  assert.equal(m.subscribers, 1234567);
  assert.equal(m.date, 1794052800);
  assert.equal(m.description.length, TEXT_LIMIT);
  assert.equal(ytMeta({ ...RAW, channel_url: 'http://evil.example/', uploader_url: 'javascript:alert(1)' }).channelUrl, null);
  assert.equal(new Date(ytMeta({ upload_date: '20261107' }).date * 1000).getUTCDate(), 7, 'ohne Uhrzeit zählt der Tag');
  assert.equal(ytMeta(null), null);
  const empty = ytMeta({});
  assert.ok(Object.entries(empty).every(([k, v]) => v === null || (k === 'live' && v === false)), JSON.stringify(empty));
});

test('Kanal: aus dem Eintrag, sonst aus den Infos (vom Mobilgerät gestreamt), sonst keiner', () => {
  assert.equal(channelOf(ENTRY, null).url, 'https://www.youtube.com/channel/UC123');
  const cast = { id: 'abcdefghijk', title: 'YouTube' };
  assert.deepEqual(channelOf(cast, ytMeta(RAW)), { kind: 'channel', id: 'UC123', url: 'https://www.youtube.com/channel/UC123', title: 'Waldkanal', thumb: null });
  assert.equal(channelOf(cast, null), null);
});

test('Datum und „vor …“ mit richtiger Einzahl', () => {
  const day = 86400; const s = NOW / 1000;
  assert.equal(dateText(new Date(2026, 10, 7, 12).getTime() / 1000, NOW), '7. November 2026, vor 5 Wochen');
  assert.deepEqual([0.2, 1.5, 2.5, 14, 61, 366, 800].map((d) => ago(s - d * day, NOW)),
    ['heute', 'gestern', 'vor 2 Tagen', 'vor 2 Wochen', 'vor 2 Monaten', 'vor 1 Jahr', 'vor 2 Jahren']);
  assert.equal(dateText(null), null);
});

test('Tafel: alles Bekannte, Knöpfe je nach Lage; ohne Infos nur Titel und Kanal', () => {
  const p = ytPanel({ entry: ENTRY, info: ytMeta(RAW), now: { quality: '1080p', audio: 'Englisch · Original' }, state: { favorite: true }, at: NOW });
  assert.deepEqual(p.title, ['Pilze züchten']);
  assert.equal(p.sub, 'Waldkanal · 1,2 Mio. Abonnenten');
  assert.deepEqual(p.facts.map(([k]) => k), ['Veröffentlicht', 'Aufrufe', 'Gefällt mir', 'Länge', 'Bild und Ton']);
  assert.equal(Object.fromEntries(p.facts)['Aufrufe'], '98.765');
  assert.deepEqual(p.buttons.map((b) => b.key), ['visit', 'favorite', 'later', 'phone', 'close']);
  assert.equal(p.buttons[1].label, 'Kanal gemerkt');
  const bare = ytPanel({ entry: { id: 'x', title: '', channel: '' }, pip: false });
  assert.deepEqual([bare.title, bare.sub, bare.facts, bare.text], [['YouTube'], '', [], []]);
  assert.deepEqual(bare.buttons.map((b) => b.key), ['later', 'close'], 'ohne Kanal und ohne Bild-in-Bild');
});

test('Kachel: fertige Texte für die Oberfläche, null ohne Infos', () => {
  assert.equal(ytDetails(ENTRY, null), null);
  const d = ytDetails(ENTRY, ytMeta(RAW), NOW);
  assert.equal(d.subscribers, '1,2 Mio. Abonnenten');
  assert.match(d.description, /^Zeile eins/);
});

test('Fremder Text: Emojis, Steuer- und Richtungszeichen raus, ©, Ziffern und Umlaute bleiben', () => {
  assert.equal(plain('🔥 Top 10 ❤️ für 👨‍👩‍👧 © 2026™ 🇦🇹 1️⃣'), ' Top 10 für © 2026™ 1');
  assert.equal(plain('a‮b\u0007c​d\r\ne\tf'), 'abcd\ne f');
  assert.equal(plain(null), '');
});

test('Umbruch: keine Zeile zu breit, lange Adressen hart getrennt, nichts geht verloren', () => {
  const text = 'Ein längerer Satz mit Wörtern, der umgebrochen werden muss. ' + 'https://example.org/' + 'Wm'.repeat(200) + ' Ende.\n\n\n\nAbsatz 中文字符測試'.repeat(3);
  const lines = wrap(text, PANEL.text, PANEL.body);
  assert.ok(lines.length > 5);
  for (const l of lines) assert.ok(textWidth(l, PANEL.body) <= PANEL.text + 0.01, l);
  assert.equal(lines.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
  assert.ok(!lines.some((l, i) => !l && !lines[i + 1]), 'höchstens eine Leerzeile');
  const title = wrap('Sehr langer Titel '.repeat(40), PANEL.text, PANEL.title, { bold: true, max: 3 });
  assert.equal(title.length, 3);
  assert.match(title[2], /…$/);
  assert.deepEqual(wrap('', 100, 20), []);
});

test('Film und Folge: Laufzeit, Ende, Handlung', () => {
  const film = filmPanel({ Type: 'Movie', Name: 'Matrix', ProductionYear: 1999, RunTimeTicks: 136 * 6e8, CommunityRating: 8.2, Genres: ['Action'], Overview: 'Handlung' }, { remaining: 3600, at: NOW });
  assert.deepEqual(film.facts, [['Jahr', '1999'], ['Laufzeit', '2 Std. 16 min'], ['Endet um', '21:00'], ['Genre', 'Action'], ['Bewertung', '8,2 von 10']]);
  assert.deepEqual(film.buttons.map((b) => b.key), ['visit', 'close']);
  const ep = filmPanel({ Type: 'Episode', Name: 'Pilot', SeriesName: 'Serie', ParentIndexNumber: 1, IndexNumber: 3 });
  assert.deepEqual([ep.title, ep.sub, ep.facts, ep.text], [['Serie'], 'S01E03 · Pilot', [], ['Keine Beschreibung vorhanden.']]);
});
