'use strict';
// Musik-Warteschlange: Mischen, Wiederholen (Titel / Album / offen gemischt), Springen, Entfernen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.COUCHDECK_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-queue-'));
const config = require('./config');
const { Player, shuffleList } = require('./player');

function setup(ids = ['a', 'b', 'c', 'd', 'e'], { index = 0, random = ['r1', 'r2', 'r3'] } = {}) {
  const calls = [];
  const jf = { items: async (q) => { calls.push(q); return { Items: random.map((Id) => ({ Id })) }; } };
  const p = new Player(jf);
  p.queue = [...ids]; p.index = index; p.order = null; p.radioIds = new Set();
  p.current = { item: { Id: ids[index], Type: 'Audio' } };
  p.played = [];
  p.finishForSwitch = async () => {};
  p.playCurrent = async () => { p.current = { item: { Id: p.queue[p.index], Type: 'Audio' } }; p.played.push(p.queue[p.index]); };
  p.seekAbsolute = async (s) => { p.sought = s; };
  p.osd = (m) => { p.lastOsd = m; };
  return { p, calls };
}
const mode = (shuffle, repeat) => config.update({ music: { shuffle, repeat } });

test('Mischen: laufender Titel bleibt vorn, Rest gemischt; aus = wieder Album-Reihenfolge an derselben Stelle', () => {
  mode(false, 'off');
  const { p } = setup(['a', 'b', 'c', 'd', 'e'], { index: 2 });
  p.setShuffle(true);
  assert.equal(p.queue[0], 'c'); assert.equal(p.index, 0);
  assert.deepEqual([...p.queue].sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(config.get().music.shuffle, true);
  p.setShuffle(false);
  assert.deepEqual(p.queue, ['a', 'b', 'c', 'd', 'e']); assert.equal(p.index, 2);
  assert.deepEqual(shuffleList([1, 2, 3]).sort(), [1, 2, 3]);
});

test('Wiederholen: aus = Ende, Titel = derselbe (⏭ geht trotzdem weiter), Album = von vorn', async () => {
  const { p } = setup(['a', 'b'], { index: 1 });
  mode(false, 'off'); assert.equal(await p.musicNextIndex(false), -1);
  mode(false, 'one'); assert.equal(await p.musicNextIndex(false), 1); assert.equal(await p.musicNextIndex(true), -1);
  mode(false, 'all'); assert.equal(await p.musicNextIndex(false), 0);
  p.index = 0; assert.equal(await p.musicNextIndex(false), 1);
});

test('Album wiederholen + gemischt: neue Runde neu gemischt, nicht derselbe Titel zweimal hintereinander', async () => {
  mode(true, 'all');
  const { p } = setup(['a', 'b', 'c', 'd'], { index: 3 });
  assert.equal(await p.musicNextIndex(false), 0);
  assert.notEqual(p.queue[0], 'd');
  assert.deepEqual([...p.queue].sort(), ['a', 'b', 'c', 'd']);
});

test('Offen gemischt: am Ende zufällige Titel aus aller Musik anhängen (sichtbar als „radio“), ohne Doppelte', async () => {
  mode(false, 'radio');
  const { p, calls } = setup(['a', 'b'], { index: 1, random: ['b', 'x', 'y'] });
  assert.equal(await p.musicNextIndex(false), 2);
  assert.deepEqual(p.queue, ['a', 'b', 'x', 'y']);
  assert.deepEqual(p.queueInfo().radio, ['x', 'y']);
  assert.equal(calls[0].sortBy, 'Random'); assert.equal(calls[0].includeItemTypes, 'Audio');
  // genug Vorrat: nicht erneut holen
  p.index = 1; await p.fillRadio(2); assert.equal(calls.length, 1);
});

test('Offen gemischt an: Vorschau sofort am Ende der Liste; aus: noch nicht gespielte Zufallstitel verschwinden', async () => {
  mode(false, 'off');
  const { p } = setup(['a', 'b', 'c', 'd'], { index: 0, random: ['x', 'y', 'z'] });
  p.setRepeat('radio');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(p.queue, ['a', 'b', 'c', 'd', 'x', 'y', 'z']);
  p.setRepeat('all');
  assert.deepEqual(p.queue, ['a', 'b', 'c', 'd']);
});

test('Springen und Entfernen; der Jam bestimmt selbst (dann keine Änderungen)', async () => {
  mode(false, 'off');
  const { p } = setup(['a', 'b', 'c', 'd'], { index: 1 });
  await p.jumpTo(3);
  assert.equal(p.index, 3); assert.deepEqual(p.played, ['d']);
  await p.removeAt(0);
  assert.deepEqual(p.queue, ['b', 'c', 'd']); assert.equal(p.index, 2);
  await assert.rejects(p.jumpTo(9));
  p.queueOwner = () => 'jam';
  await assert.rejects(p.removeAt(0));
  assert.equal(p.queueInfo().owner, 'jam');
  const before = [...p.queue];
  p.setShuffle(true);
  assert.deepEqual(p.queue, before, 'im Jam nicht umsortiert');
});

test('Warteschlange wie bei Spotify: Eingereihtes kommt vor dem Rest des Albums, in Reihenfolge des Einreihens', async () => {
  mode(false, 'off');
  const { p } = setup(['a1', 'a2', 'a3', 'a4'], { index: 0 });
  p.emit = () => {};
  p.enqueue(['x'], false);
  p.enqueue(['y'], false);
  assert.deepEqual(p.queue, ['a1', 'x', 'y', 'a2', 'a3', 'a4']);
  p.enqueue(['z'], true); // „Als Nächstes“: ganz vorn in die Warteschlange
  assert.deepEqual(p.queue, ['a1', 'z', 'x', 'y', 'a2', 'a3', 'a4']);
  assert.equal(p.queueInfo().queued, 3);
  await p.next(); // z läuft; x, y bleiben vor a2
  assert.equal(p.queueInfo().queued, 2);
  p.enqueue(['w'], false);
  assert.deepEqual(p.queue.slice(p.index + 1), ['x', 'y', 'w', 'a2', 'a3', 'a4']);
  await p.removeAt(p.index + 1); // x raus
  assert.equal(p.queueInfo().queued, 2);
  await p.jumpTo(p.queue.indexOf('a3')); // in den Albumrest springen: Warteschlange übersprungen
  assert.equal(p.queueInfo().queued, 0);
  p.enqueue(['v'], false);
  assert.deepEqual(p.queue.slice(p.index + 1), ['v', 'a4']);
});

test('Warteschlange beim Mischen: bleibt vorn und ungemischt; Mischen aus = Album-Reihenfolge, Warteschlange davor', () => {
  mode(false, 'off');
  const { p } = setup(['a', 'b', 'c', 'd', 'e'], { index: 1 });
  p.emit = () => {};
  p.enqueue(['x', 'y'], false);
  p.setShuffle(true);
  assert.deepEqual(p.queue.slice(0, 3), ['b', 'x', 'y']);
  assert.deepEqual(p.queue.slice(3).sort(), ['a', 'c', 'd', 'e']);
  p.setShuffle(false);
  assert.deepEqual(p.queue, ['a', 'b', 'x', 'y', 'c', 'd', 'e']); assert.equal(p.index, 1);
});
