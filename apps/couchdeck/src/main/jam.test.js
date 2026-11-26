'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Jam, HOST, cleanName } = require('./jam');

const track = (n) => ({ id: 'song' + n, title: 'Song ' + n, artist: 'Band', album: 'Album', duration: 180, cover: 'alb1' });

function setup(limits) {
  let t = 1_000_000;
  const jam = new Jam({ now: () => t, limits });
  const played = [];
  jam.on('play', (e) => played.push(e.track.id));
  jam.start();
  return { jam, played, tick: (ms) => { t += ms; } };
}

test('erster Song spielt sofort, weitere strikt nach Eingang', () => {
  const { jam, played } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  jam.add(a.id, track(1));
  jam.add(b.id, track(2));
  jam.add(a.id, track(3));
  assert.deepEqual(played, ['song1']);
  assert.deepEqual(jam.queue.map((e) => e.track.id), ['song2', 'song3']);
  jam.advance();
  assert.equal(jam.current.track.id, 'song2');
  jam.advance(); jam.advance();
  assert.equal(jam.current, null);
  assert.equal(jam.mode, 'idle');
});

test('jeder darf verschieben – auch fremde Songs, mit Versionsprüfung', () => {
  const { jam } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  jam.add(a.id, track(1)); // läuft
  [2, 3, 4].forEach((n) => jam.add(a.id, track(n)));
  const last = jam.queue[2];
  jam.move(b.id, last.id, 0, jam.version);
  assert.deepEqual(jam.queue.map((e) => e.track.id), ['song4', 'song2', 'song3']);
  assert.throws(() => jam.move(b.id, last.id, 2, jam.version - 1), { code: 'stale' });
  jam.move(b.id, last.id, 99); // ohne Version, wird begrenzt
  assert.deepEqual(jam.queue.map((e) => e.track.id), ['song2', 'song3', 'song4']);
});

test('jeder darf löschen; Rückgängig nur für den Löschenden und nur 10 s', () => {
  const { jam, tick } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  jam.add(a.id, track(1));
  jam.add(a.id, track(2)); jam.add(a.id, track(3));
  const undo = jam.remove(b.id, jam.queue[0].id);
  assert.deepEqual(jam.queue.map((e) => e.track.id), ['song3']);
  assert.throws(() => jam.undoRemove(a.id, undo), { code: 'gone' });
  jam.undoRemove(b.id, undo);
  assert.deepEqual(jam.queue.map((e) => e.track.id), ['song2', 'song3']);
  const undo2 = jam.remove(b.id, jam.queue[0].id);
  tick(11_000);
  assert.throws(() => jam.undoRemove(b.id, undo2), { code: 'gone' });
  assert.equal(jam.history.at(-1).kind, 'remove');
});

test('eigene Songs zurückziehen erscheint als „zurückgezogen“', () => {
  const { jam } = setup();
  const a = jam.join('Anna');
  jam.add(a.id, track(1)); jam.add(a.id, track(2));
  jam.remove(a.id, jam.queue[0].id);
  assert.equal(jam.history.at(-1).kind, 'withdraw');
});

test('Überspringen: frei für alle, aber doppeltes Tippen überspringt nur einmal', () => {
  const { jam, played } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  [1, 2, 3].forEach((n) => jam.add(a.id, track(n)));
  const cur = jam.current.id;
  jam.skip(b.id, cur);
  assert.throws(() => jam.skip(a.id, cur), { code: 'stale' });
  assert.deepEqual(played, ['song1', 'song2']);
  jam.skip(a.id); jam.skip(a.id);
  assert.equal(jam.mode, 'idle');
  assert.throws(() => jam.skip(a.id), { code: 'nothing' });
});

test('Lautstärke: Gäste bis zur Grenze, Gastgeber frei', () => {
  const { jam } = setup();
  const a = jam.join('Anna');
  assert.equal(jam.volume(a.id, 95), 70);
  assert.equal(jam.volume(a.id, 30), 30);
  assert.equal(jam.volume(HOST, 95), 95);
  jam.setVolumeLimit(50);
  assert.equal(jam.volume(a.id, 60), 50);
  assert.throws(() => jam.setVolumeLimit(90, a.id), { code: 'forbidden' });
});

test('Sperren: gesperrte Gäste können nichts mehr und nicht wieder beitreten', () => {
  const { jam } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  jam.add(b.id, track(1));
  assert.throws(() => jam.block(b.id, a.id), { code: 'forbidden' });
  jam.block(b.id);
  assert.throws(() => jam.add(b.id, track(2)), { code: 'blocked' });
  assert.throws(() => jam.join('Ben2', b.id), { code: 'blocked' });
  assert.equal(jam.snapshot(b.id).you.blocked, true);
  assert.equal(jam.snapshot(a.id).guests, 1);
  jam.add(a.id, track(3));
});

test('Grenzen: Songs je Gast und Aktionen pro Minute', () => {
  const { jam, tick } = setup({ perGuestQueued: 2, actionsPerMinute: 5 });
  const a = jam.join('Anna');
  jam.add(a.id, track(1)); // läuft, zählt nicht
  jam.add(a.id, track(2)); jam.add(a.id, track(3));
  assert.throws(() => jam.add(a.id, track(4)), { code: 'too-many' });
  jam.add(HOST, track(5)); // Gastgeber ohne Grenze je Gast
  jam.volume(a.id, 10);
  assert.throws(() => jam.volume(a.id, 10), { code: 'slow-down' });
  tick(61_000);
  jam.volume(a.id, 10);
});

test('Namen werden bereinigt, leere abgelehnt', () => {
  assert.equal(cleanName('  Lena‮\n  K. '), 'Lena K.');
  assert.equal([...cleanName('x'.repeat(50))].length, 24);
  const { jam } = setup();
  assert.throws(() => jam.join('  ​ '), { code: 'bad-name' });
});

test('Ansicht: Gäste sehen keine fremden Kennungen, der Gastgeber schon', () => {
  const { jam } = setup();
  const a = jam.join('Anna'); const b = jam.join('Ben');
  jam.add(a.id, track(1)); jam.add(b.id, track(2));
  const sa = jam.snapshot(a.id);
  assert.equal(sa.current.by, 'Anna');
  assert.equal(sa.current.mine, true);
  assert.equal(sa.queue[0].mine, false);
  assert.equal(JSON.stringify(sa).includes(b.id), false);
  assert.equal(sa.guestList, undefined);
  const sh = jam.snapshot(HOST);
  assert.equal(sh.queue[0].guestId, b.id);
  assert.equal(sh.guestList.length, 2);
});

test('Anhalten, Unterbrechen, Weiter und Ende ohne Aktivität', () => {
  const { jam, played, tick } = setup();
  const a = jam.join('Anna');
  jam.add(a.id, track(1));
  jam.stopped();
  jam.add(a.id, track(2)); // spielt nicht automatisch, Gastgeber hat angehalten
  assert.deepEqual(played, ['song1']);
  jam.resume();
  assert.deepEqual(played, ['song1', 'song1']);
  jam.interrupted();
  assert.equal(jam.expireIfIdle(), false);
  tick(3 * 3600_000 + 1);
  assert.equal(jam.expireIfIdle(), true);
  assert.equal(jam.active, false);
  assert.throws(() => jam.add(a.id, track(3)), { code: 'ended' });
});

test('Schlüssel: Vergleich in konstanter Zeit, neuer Jam = neuer Schlüssel', () => {
  const { jam } = setup();
  const t1 = jam.token;
  assert.equal(jam.checkToken(t1), true);
  assert.equal(jam.checkToken(t1.slice(0, -1) + (t1.endsWith('A') ? 'B' : 'A')), false);
  assert.equal(jam.checkToken('kurz'), false);
  jam.start();
  assert.notEqual(jam.token, t1);
  assert.equal(jam.checkToken(t1), false);
  assert.ok(Buffer.from(jam.token, 'base64url').length >= 16);
});
