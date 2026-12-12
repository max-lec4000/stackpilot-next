'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { UpdateCheck, newer, SOURCE } = require('./update-check');

test('Versionsvergleich', () => {
  assert.equal(newer('0.23.1', '0.23.0'), true);
  assert.equal(newer('0.24.0', '0.23.9'), true);
  assert.equal(newer('1.0.0', '0.99.99'), true);
  assert.equal(newer('0.23.0', '0.23.0'), false);
  assert.equal(newer('0.22.9', '0.23.0'), false);
  assert.equal(newer(null, '0.23.0'), false);
});

test('Update-Prüfung: meldet neue Version einmal, Fehler und Abschalten', async () => {
  let remote = { version: '0.23.0' };
  const urls = []; const found = [];
  let on = true;
  const u = new UpdateCheck({ current: '0.23.0', enabled: () => on, onFound: (s) => found.push(s.latest),
    fetch: async (url) => { urls.push(url); if (remote instanceof Error) throw remote; return remote; } });
  assert.equal((await u.check()).update, false);
  assert.equal(urls[0], SOURCE);
  remote = { version: '0.24.0' };
  const st = await u.check();
  assert.deepEqual([st.update, st.latest, st.version], [true, '0.24.0', '0.23.0']);
  await u.check();
  assert.deepEqual(found, ['0.24.0'], 'nur einmal je Version gemeldet');
  remote = new Error('HTTP 503');
  const bad = await u.check();
  assert.equal(bad.error, 'HTTP 503');
  assert.equal(bad.latest, '0.24.0', 'letzter bekannter Stand bleibt');
  remote = { version: 'kaputt' };
  assert.equal((await u.check()).error, 'keine Versionsangabe');
  on = false;
  const n = urls.length;
  assert.equal((await u.check()).enabled, false);
  assert.equal(urls.length, n, 'abgeschaltet: keine Abfrage');
});
