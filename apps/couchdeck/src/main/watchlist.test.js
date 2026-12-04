'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Watchlist } = require('./watchlist');

test('Merkliste: nur Jellyfin-IDs, neueste zuerst, Datei 600, bleibt über Neustart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-wl-'));
  const file = path.join(dir, 'merkliste.json');
  let changes = 0;
  const w = new Watchlist({ file, onChange: () => changes++ });
  assert.throws(() => w.add({ id: '../etc' }), /Unbekannt/);
  w.add({ id: 'a'.repeat(32), title: 'Eins', from: 'iPad' });
  w.add({ id: 'b'.repeat(32), title: 'Zwei' });
  w.add({ id: 'a'.repeat(32), title: 'Eins' });
  assert.deepEqual(w.ids(), ['a'.repeat(32), 'b'.repeat(32)]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(w.toggle({ id: 'b'.repeat(32) }), false);
  assert.equal(w.remove('c'.repeat(32)), false);
  assert.equal(changes, 4);
  fs.writeFileSync(file, JSON.stringify([...JSON.parse(fs.readFileSync(file, 'utf8')), { id: 'kaputt' }]));
  assert.deepEqual(new Watchlist({ file }).ids(), ['a'.repeat(32)]);
});
