'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pip, geometry } = require('./pip');

test('Spalte rechts: 16:9, ~30 % Breite, ganze Pixel, Rand oben/rechts', () => {
  assert.deepEqual(geometry({ x: 0, y: 0, width: 1920, height: 1080 }), { x: 1306, y: 38, w: 576, h: 324, margin: 38, column: 652 });
  const g = geometry({ x: 0, y: 0, width: 3840, height: 2160 });
  assert.equal(g.w, 1152); assert.equal(g.h, 648); assert.equal(g.x + g.w + g.margin, 3840);
});

test('Ohne sway: nicht verfügbar, klare Meldung', async () => {
  const p = new Pip({ env: {}, run: async () => { throw new Error('darf nicht laufen'); } });
  assert.equal(p.available, false);
  await assert.rejects(p.enter(), /sway/);
  assert.equal(p.active, false);
});

test('Ein/Aus: mpv schwebend in die Spalte, Fokus zurück an die Oberfläche; zurück ins Vollbild', async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args[0] === '-t') return JSON.stringify([{ active: true, focused: true, rect: { x: 0, y: 0, width: 1920, height: 1080 } }]);
    return '[{"success":true}]';
  };
  const p = new Pip({ env: { SWAYSOCK: '/run/x.sock' }, pid: 4242, run });
  const st = await p.enter();
  assert.equal(st.active, true);
  assert.equal(st.rect.w, 576);
  assert.match(calls[1][0], /^\[app_id="couchdeck-player"\] fullscreen disable, floating enable, border none, resize set 576 324, move absolute position 1306 38/);
  assert.equal(calls[2][0], '[pid=4242] fullscreen disable, focus');
  const off = await p.exit();
  assert.equal(off.active, false); assert.equal(off.rect, null);
  assert.equal(calls[3][0], '[app_id="couchdeck-player"] floating disable, fullscreen enable, focus');
  await p.enter(); assert.equal(p.reset().active, false);
});
