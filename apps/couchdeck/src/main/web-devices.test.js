'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Devices, PairError, PAIR_MS, PAIR_TRIES, MAX_DEVICES } = require('./web-devices');

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdweb-'));
  return path.join(dir, 'web-devices.json');
}

test('Koppeln mit Code: Schlüssel gilt, Datei enthält nur den Hash (Rechte 600)', () => {
  const file = tmpFile();
  const events = [];
  const d = new Devices({ file, onChange: (w) => events.push(w) });
  assert.throws(() => d.pair({ code: '000000', name: 'iPad' }), (e) => e instanceof PairError && e.code === 'closed');
  const p = d.startPairing();
  assert.match(p.code, /^\d{6}$/);
  const { device, key } = d.pair({ code: p.code, name: '  iPad   Wohnzimmer ' });
  assert.equal(device.name, 'iPad Wohnzimmer');
  assert.deepEqual(d.verify(key), device);
  assert.equal(d.verify(key + 'x'), null);
  assert.equal(d.verify('kurz'), null);
  assert.equal(d.pairingOpen(), false, 'ein Gerät je Vorgang');
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes(key), false, 'Schlüssel nie im Klartext gespeichert');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(events, ['pairing', 'paired']);
  // Neu laden: Gerät bleibt gekoppelt
  const again = new Devices({ file });
  assert.equal(again.verify(key).name, 'iPad Wohnzimmer');
});

test('Koppeln mit Link (QR-Code) statt Code; abgelaufen und falsche Codes', () => {
  let t = 1_000_000;
  const d = new Devices({ now: () => t });
  const p = d.startPairing();
  assert.equal(d.checkPairToken(p.token), true);
  assert.equal(d.checkPairToken('falsch'), false);
  t += PAIR_MS + 1;
  assert.equal(d.checkPairToken(p.token), false);
  assert.throws(() => d.pair({ token: p.token, name: 'x' }), (e) => e.code === 'closed');

  const p2 = d.startPairing();
  for (let i = 1; i < PAIR_TRIES; i++) assert.throws(() => d.pair({ code: '999999' === p2.code ? '999998' : '999999', name: 'x' }), (e) => e.code === 'bad-code');
  assert.throws(() => d.pair({ code: '999999' === p2.code ? '999998' : '999999', name: 'x' }), (e) => e.code === 'closed');
  assert.equal(d.pairingOpen(), false, 'nach zu vielen Fehlversuchen geschlossen');

  const p3 = d.startPairing();
  assert.throws(() => d.pair({ token: p3.token, name: '   ' }), (e) => e.code === 'bad-name');
  assert.equal(d.pairingOpen(), true, 'leerer Name verbraucht den Vorgang nicht');
  const r = d.pair({ token: p3.token, name: '<b>Handy</b>' });
  assert.equal(r.device.name, 'bHandy/b', 'spitze Klammern entfernt');
});

test('Entfernen, Umbenennen, Höchstzahl', () => {
  const d = new Devices();
  const keys = [];
  for (let i = 0; i < MAX_DEVICES; i++) { const p = d.startPairing(); keys.push(d.pair({ code: p.code, name: 'G' + i })); }
  const p = d.startPairing();
  assert.throws(() => d.pair({ code: p.code, name: 'zu viel' }), (e) => e.code === 'full');
  const first = keys[0];
  assert.equal(d.rename(first.device.id, 'Neu'), true);
  assert.equal(d.verify(first.key).name, 'Neu');
  assert.equal(d.remove(first.device.id), true);
  assert.equal(d.verify(first.key), null);
  assert.equal(d.remove(first.device.id), false);
  assert.equal(d.list().length, MAX_DEVICES - 1);
  assert.equal('hash' in d.list()[0], false, 'Liste ohne Hashes');
});

test('Kaputte Gerätedatei: startet leer', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{kaputt');
  assert.deepEqual(new Devices({ file }).list(), []);
  fs.writeFileSync(file, JSON.stringify({ devices: [{ id: 'x', hash: 'y' }, { id: 'a'.repeat(16), hash: 'b'.repeat(64), name: 'ok' }] }));
  assert.deepEqual(new Devices({ file }).list().map((x) => x.name), ['ok']);
});
