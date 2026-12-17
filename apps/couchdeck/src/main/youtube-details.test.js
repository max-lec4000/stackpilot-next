'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { YouTube } = require('./youtube');

const ENTRY = { kind: 'video', id: 'abcdefghijk' };
function setup() {
  const yt = new YouTube();
  Object.defineProperty(yt, 'settings', { value: { maxHeight: 1080 } });
  yt.calls = 0;
  yt.prefetch = () => { yt.calls++; };
  return yt;
}

test('Infos zur Kachel: schon Geladenes ohne neuen Abruf, auch wenn die Adressen abgelaufen sind', async () => {
  const yt = setup();
  yt.resolved = new Map([['abcdefghijk@1080', { at: 0, info: { title: 'Da' } }]]);
  assert.deepEqual(await yt.details(ENTRY), { title: 'Da' });
  assert.equal(yt.calls, 0);
  assert.equal(yt.infoOf('anderesvide'), null);
});

test('Infos zur Kachel: über das Vorbereiten mit dessen Sparregeln; gesperrt oder Fehler → null', async () => {
  const yt = setup();
  assert.equal(await yt.details(ENTRY), null, 'Vorbereiten hat nichts gestartet');
  yt.inflight = new Map([['abcdefghijk@1080', Promise.resolve({ info: { title: 'Neu' } })]]);
  assert.deepEqual(await yt.details(ENTRY), { title: 'Neu' });
  yt.inflight = new Map([['abcdefghijk@1080', Promise.reject(new Error('Sperre'))]]);
  assert.equal(await yt.details(ENTRY), null);
  const n = yt.calls;
  assert.equal(await yt.details({ kind: 'channel', id: 'UC1' }), null);
  assert.equal(yt.calls, n, 'für Kanäle kein Abruf');
});
