'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { functionOf, playerAction, migrate, FUNCTIONS } = require('./mouse');

test('Vorgabe: rechts zurück, hinten Menü, vorn Infos, Rad drücken Bild-in-Bild', () => {
  assert.deepEqual(['back', 'forward', 'right', 'middle'].map((b) => functionOf(b)), ['menu', 'info', 'back', 'pip']);
  assert.equal(functionOf('left'), null);
  assert.equal(functionOf('constructor'), null);
  assert.equal(functionOf(undefined), null);
});

test('Einstellungen: Daumentasten belegen und tauschen, Unsinn wird zur Vorgabe', () => {
  assert.equal(functionOf('back', { back: 'pause' }), 'pause');
  assert.deepEqual(['back', 'forward'].map((b) => functionOf(b, { swap: true })), ['info', 'menu']);
  assert.deepEqual(['back', 'forward'].map((b) => functionOf(b, { swap: true, back: 'menu', forward: 'pip' })), ['pip', 'menu']);
  assert.equal(functionOf('back', { back: 'stop' }), 'menu');
  assert.equal(functionOf('forward', { forward: null }), 'info');
  assert.equal(functionOf('right', { right: 'pause' }), 'pause', 'rechts ist belegbar');
  assert.equal(functionOf('right', { right: 'back', swap: true }), 'back', 'Tauschen betrifft nur die Daumentasten');
  assert.equal(functionOf('middle', { middle: 'back' }), 'pip', 'Rad drücken bleibt fest');
});

test('Umstellung alter Einstellungen: Zurück wandert von hinten nach rechts, nur einmal', () => {
  assert.deepEqual(migrate({ back: 'back', forward: 'info', swap: false }), { right: 'back', back: 'menu' });
  assert.deepEqual(migrate(undefined), { right: 'back', back: 'menu' });
  assert.deepEqual(migrate({ back: 'pause' }), { right: 'menu' }, 'eigene Belegung bleibt, rechts wie bisher Menü');
  assert.equal(migrate({ right: 'back', back: 'menu' }), null, 'schon umgestellt');
});

test('Player: im Vollbild an die Bedienleiste, beim kleinen Video an die Oberfläche', () => {
  const full = (b, s) => playerAction(b, { pip: false }, s);
  const small = (b, s) => playerAction(b, { pip: true }, s);
  assert.deepEqual(['back', 'forward', 'right', 'middle'].map((b) => full(b)), ['menu', 'info', 'back', 'pip-enter']);
  assert.deepEqual(['back', 'forward', 'right', 'middle'].map((b) => small(b)), ['ui-menu', 'ui-info', 'ui-back', 'pip-exit']);
  assert.equal(small('back', { back: 'seek-back' }), 'seek-back');
  assert.equal(full('left'), null);
});

test('Kein einzelner Mausklick beendet ein Video – weder über die Zuordnung noch direkt in mpv', () => {
  for (const back of FUNCTIONS) for (const pip of [true, false]) for (const b of ['back', 'forward', 'right', 'middle']) {
    assert.doesNotMatch(String(playerAction(b, { pip }, { back, forward: back, right: back })), /stop|quit/);
  }
  const conf = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'mpv-input.conf'), 'utf8').split('\n').filter((l) => /^(MBTN|WHEEL)/.test(l));
  assert.equal(conf.length, 8);
  for (const l of conf) assert.doesNotMatch(l, /\b(stop|quit)\b/, l);
  for (const b of ['right', 'middle', 'back', 'forward']) assert.ok(conf.some((l) => l.endsWith(`couchdeck mouse ${b}`)), b);
});

test('Einstellungsseite kennt genau die belegbaren Funktionen', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app-einstellungen.js'), 'utf8');
  const block = src.slice(src.indexOf('const MOUSE_FUNCTIONS'), src.indexOf('function mouseFunction'));
  assert.deepEqual([...block.matchAll(/^ {2}\['([a-z-]+)'/gm)].map((m) => m[1]), FUNCTIONS);
});
