'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MusicStart, interleave } = require('./music-start');

const pl = (id, title = id) => ({ kind: 'playlist', id: `nd-${id}`, title, songCount: 3 });
const al = (id) => ({ kind: 'album', id: `nd-${id}`, title: id, artist: 'K' });

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cd-start-')), 'musik-start.json');
  const who = { id: 'max' }; const clock = { t: Date.UTC(2026, 11, 17, 12) };
  const lists = { daily: [pl('d1')], smart: [pl('s1'), pl('s2')], own: ['p1', 'p2', 'p3', 'p4'].map((x) => pl(x)) };
  const albums = { recent: ['r1', 'r2', 'r3'], frequent: ['r1', 'f1', 'f2', 'f3', 'f4'], newest: ['n1', 'n2', 'n3'], random: ['z1', 'z2', 'z3'] };
  const music = { playlists: async () => lists, genres: async () => [{ name: 'Rock', songCount: 4 }], nd: { albumList: async (t) => albums[t].map(al) } };
  const make = () => new MusicStart({ file, profiles: { active: () => who }, music, now: () => clock.t });
  return { file, who, clock, lists, make };
}

test('interleave: reihum, ohne Doppelte und Ausgelassenes', () => {
  const g = [[{ id: 1 }, { id: 2 }], [{ id: 1 }, { id: 3 }], [{ id: 4 }]];
  assert.deepEqual(interleave(g, 10, new Set([4])).map((x) => x.id), [1, 3, 2]);
  assert.equal(interleave(g, 2).length, 2);
});

test('Lieblings-Playlists: je Profil, überstehen einen Neustart, gelöschte fallen weg', async () => {
  const { who, make, file } = setup();
  const s = make();
  assert.deepEqual(s.pin('nd-p2'), { pinned: true });
  s.pin('nd-p1', true); s.pin('nd-geloescht', true);
  assert.deepEqual((await make().home()).favorites.map((p) => p.id), ['nd-p2', 'nd-p1']);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  who.id = 'gast';
  assert.deepEqual((await s.home()).favorites, []);
  who.id = 'max';
  assert.deepEqual(s.pin('nd-p2'), { pinned: false });
  assert.equal(s.isPinned('nd-p2'), false);
});

test('Zuletzt gespielt: hier Gestartetes zuerst, dann Alben aus Navidrome, nichts doppelt', async () => {
  const { make, clock } = setup();
  const s = make();
  s.played({ kind: 'playlist', id: 'nd-p3' });
  s.played({ ...al('r2') });
  s.played({ kind: 'genre', id: 'Rock', title: 'Rock' });
  s.played({ kind: 'track', id: 'nd-x' });
  assert.deepEqual((await s.home()).recent.map((x) => x.id), ['Rock', 'nd-r2', 'nd-p3', 'nd-r1', 'nd-r3']);
  clock.t += 61 * 86400000;
  assert.deepEqual((await s.home()).recent.map((x) => x.id), ['nd-r1', 'nd-r2', 'nd-r3']);
});

test('Vorschläge: gemischt mit Begründung, am selben Tag gleich, „Andere“ zeigt neue', async () => {
  const { make } = setup();
  const s = make();
  s.pin('nd-p1', true);
  const a = (await s.home()).tips;
  assert.equal(a.length, 10);
  assert.ok(a.every((x) => x.why) && new Set(a.map((x) => x.why)).size >= 4);
  assert.ok(!a.some((x) => ['nd-p1', 'nd-r1'].includes(x.id)), 'weder Liebling noch eben Gehörtes');
  assert.deepEqual((await s.home()).tips, a);
  const b = (await s.home({ refresh: true })).tips;
  assert.ok(b.length >= 4 && b.every((x) => !a.some((y) => y.id === x.id)));
});

test('kaputte Datei: leerer Anfang statt Absturz', async () => {
  const { file, make } = setup();
  fs.writeFileSync(file, '[kaputt');
  assert.deepEqual((await make().home()).favorites, []);
});
