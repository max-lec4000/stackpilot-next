'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Alarms, checkAlarm, nextTime, label } = require('./alarms');

function setup(at = new Date(2026, 11, 7, 6, 44, 30)) { // Montag
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-wecker-'));
  const st = { now: at, started: [], vol: 40, sets: [], why: null, notes: [] };
  const al = new Alarms({
    file: path.join(dir, 'wecker.json'),
    now: () => st.now,
    start: async (s) => { if (s.kind === 'genre' && s.id === 'kaputt') throw new Error('Keine Musik gefunden.'); st.started.push(s); },
    canStart: () => st.why,
    getVolume: async () => st.vol,
    setVolume: async (v) => { st.vol = v; st.sets.push(v); },
    notify: (t) => st.notes.push(t),
  });
  return { al, st, dir };
}
const base = { time: '06:45', days: [1, 2, 3, 4, 5], source: { kind: 'playlist', id: 'nd-abc', name: 'Morgens' }, volume: 40, ramp: 10 };

test('Eingaben werden geprüft', () => {
  assert.equal(checkAlarm(base), null);
  assert.match(checkAlarm({ ...base, time: '25:00' }), /Uhrzeit/);
  assert.match(checkAlarm({ ...base, days: [0] }), /Wochentage/);
  assert.match(checkAlarm({ ...base, source: { kind: 'shell' } }), /Musik/);
  assert.match(checkAlarm({ ...base, source: { kind: 'playlist' } }), /Ungültige Musik/);
  assert.equal(checkAlarm({ ...base, source: { kind: 'radio' } }), null);
  assert.match(checkAlarm({ ...base, volume: 120 }), /Lautstärke/);
  assert.match(checkAlarm({ ...base, ramp: 60 }), /30 Minuten/);
  assert.match(checkAlarm({ ...base, id: '../x' }), /Ungültiger/);
});

test('Speichern (600), Liste mit nächstem Termin, Bezeichnung', () => {
  const { al, dir } = setup();
  const v = al.upsert(base);
  assert.equal(v.items.length, 1);
  assert.equal(v.items[0].label, 'Mo–Fr 06:45');
  assert.equal(new Date(v.next.at).getHours(), 6);
  assert.equal(new Date(v.next.at).getDate(), 7, 'heute um 06:45 (jetzt 06:44)');
  assert.equal(fs.statSync(path.join(dir, 'wecker.json')).mode & 0o777, 0o600);
  assert.equal(label({ days: [], time: '07:00' }), 'einmal 07:00');
  assert.equal(label({ days: [6, 7], time: '09:00' }), 'Sa, So 09:00');
  // Samstag 10 Uhr: nächster Werktag-Wecker am Montag
  const sat = new Date(2026, 11, 12, 10, 0);
  assert.equal(nextTime(v.items[0], sat).getDay(), 1);
});

test('Auslösen zur Minute, nur einmal am Tag, langsam lauter', async () => {
  const { al, st } = setup();
  al.upsert(base);
  assert.equal(await al.check(), null, 'noch nicht fällig');
  st.now = new Date(2026, 11, 7, 6, 45, 5);
  const r = await al.check();
  assert.deepEqual(r, { started: true });
  assert.equal(st.started[0].id, 'nd-abc');
  assert.equal(st.sets[0], 6, 'leise anfangen (15 % von 40)');
  assert.ok(al.ramp, 'wird langsam lauter');
  al.stopRamp();
  st.now = new Date(2026, 11, 7, 6, 45, 40);
  assert.equal(await al.check(), null, 'in derselben Minute nicht noch einmal');
  assert.equal(new Date(al.view().next.at).getDate(), 8, 'nächster Termin morgen');
});

test('Einmaliger Wecker schaltet sich ab; Video/Jam überspringt; Fehler wird gemeldet', async () => {
  const { al, st } = setup(new Date(2026, 11, 7, 7, 0));
  al.upsert({ ...base, time: '07:00', days: [], ramp: 0 });
  st.why = 'Am Fernseher läuft ein Film';
  assert.deepEqual(await al.check(), { skipped: 'Am Fernseher läuft ein Film' });
  assert.equal(al.list[0].on, false, 'einmalig: danach aus');
  assert.equal(st.started.length, 0);
  assert.match(st.notes.at(-1), /übersprungen/);
  st.why = null;
  const v = al.upsert({ ...base, time: '07:00', days: [], ramp: 0, source: { kind: 'genre', id: 'kaputt', name: 'X' } });
  st.now = new Date(2026, 11, 7, 7, 0, 20);
  assert.match((await al.check()).error, /Keine Musik/);
  assert.equal(v.items.length, 2);
});

test('Langsam lauter endet, wenn jemand selbst die Lautstärke ändert', async () => {
  const { al, st } = setup();
  al.startRamp(10, 50, 60_000, 5);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(st.vol > 10);
  st.vol = 80; // von Hand
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(al.ramp, null);
  assert.equal(st.vol, 80);
});

test('Ändern, ein/aus, löschen, höchstens 10', () => {
  const { al } = setup();
  const id = al.upsert(base).items[0].id;
  assert.equal(al.upsert({ ...base, id, time: '07:15' }).items[0].time, '07:15');
  assert.equal(al.setOn(id, false).items[0].on, false);
  assert.throws(() => al.upsert({ ...base, id: 'aaaaaaaaaaaa' }), /nicht mehr/);
  for (let i = 0; i < 9; i++) al.upsert(base);
  assert.throws(() => al.upsert(base), /Höchstens 10/);
  assert.equal(al.remove(id).items.length, 9);
  // neu laden
  const again = new Alarms({ file: al.o.file, start: async () => {}, canStart: () => null, getVolume: async () => 0, setVolume: async () => {} });
  assert.equal(again.list.length, 9);
});
