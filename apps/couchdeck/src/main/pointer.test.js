'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pointer } = require('./pointer');

function setup(usable = true) {
  const events = []; const sent = [];
  const st = { usable };
  const p = new Pointer({
    wc: () => ({ sendInputEvent: (e) => events.push(e) }),
    size: () => ({ width: 1920, height: 1080 }),
    send: (ch, x) => sent.push([ch, x]),
    usable: () => st.usable,
  });
  return { p, events, sent, st };
}

test('Zeiger beginnt in der Mitte, bewegt sich relativ und bleibt im Bild', () => {
  const { p, events, sent } = setup();
  assert.equal(p.move(100, -40), true);
  assert.deepEqual(events.at(-1), { type: 'mouseMove', x: 1060, y: 500 });
  assert.deepEqual(sent.at(-1), ['pointer', { x: 1060, y: 500, show: true }]);
  p.move(99999, 99999); p.move(2000, 2000);
  assert.deepEqual(events.at(-1), { type: 'mouseMove', x: 1919, y: 1079 }, 'am Rand angehalten, große Sprünge gekappt');
  p.move(-5000, -5000); p.move(-2000, -2000);
  assert.deepEqual(events.at(-1), { type: 'mouseMove', x: 0, y: 0 });
});

test('Klick als echtes Mausereignis, zwei Finger = Zurück über die Oberfläche, Mausrad an der Zeigerstelle (über die Oberfläche)', () => {
  const { p, events, sent } = setup();
  p.move(10, 10);
  events.length = 0;
  p.click();
  assert.deepEqual(events.map((e) => [e.type, e.button]), [['mouseMove', undefined], ['mouseDown', 'left'], ['mouseUp', 'left']]);
  assert.equal(sent.at(-1)[1].click, 'left');
  events.length = 0;
  p.click('right');
  assert.equal(events.length, 0, 'kein echter Rechtsklick');
  assert.deepEqual(sent.at(-1), ['pointer', { x: 970, y: 550, show: true, click: 'right' }]);
  const n = events.length;
  p.wheel(0, -30);
  assert.equal(events.length, n, 'Mausrad nicht über sendInputEvent');
  assert.deepEqual(sent.find((x) => x[0] === 'pointer-wheel'), ['pointer-wheel', { x: 970, y: 550, dx: 0, dy: 30 }], 'Finger hoch = Inhalt scrollt nach unten');
});

test('Ohne sichtbare Oberfläche (Video im Vollbild) kein Zeiger', () => {
  const { p, events, st } = setup(false);
  assert.equal(p.usable(), false);
  assert.equal(p.move(5, 5), false);
  assert.equal(p.click(), false);
  assert.equal(p.wheel(0, 5), false);
  assert.equal(events.length, 0);
  st.usable = true;
  assert.equal(p.move(5, 5), true);
});
