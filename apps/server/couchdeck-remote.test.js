import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Couchdeck } from "./couchdeck.js";

const require = createRequire(import.meta.url);
const { Remote } = require("../couchdeck/src/main/remote.js");

function setup() {
  const linkDir = mkdtempSync(path.join(tmpdir(), "sp-cd-"));
  const dir = path.join(linkDir, "control");
  mkdirSync(dir);
  const calls = [];
  const system = {
    listSinks: async () => ({ default: "hdmi", sinks: [{ name: "hdmi", description: "Fernseher", kind: "monitor" }, { name: "bluez.box", description: "Box", kind: "bluetooth" }] }),
    getVolume: async () => ({ volume: 35, mute: false }),
    setDefaultSink: async (n) => calls.push(["sink", n]),
    playTestTone: async (n) => calls.push(["tone", n]),
    setVolume: async (v) => { calls.push(["volume", v]); return { volume: v }; },
  };
  const remote = new Remote({ dir, system, checks: async () => ({ jellyfin: { ok: true, user: "wohnzimmer", ms: 12, signedIn: true }, seerr: { ok: false, error: "Nicht verbunden" }, youtube: { available: true }, player: { active: false } }), restart: () => calls.push(["restart"]), version: "0.2.11" });
  const couchdeck = new Couchdeck({}, { linkDir, systemctl: async () => ({ ok: false }) });
  return { linkDir, dir, remote, couchdeck, calls };
}

test("Couchdeck-Fernsteuerung: Zustand lesen, Befehle hin und zurück", async () => {
  const f = setup();
  const timer = setInterval(() => void f.remote.tick(), 100);
  try {
    assert.equal((await f.couchdeck.remoteStatus()).live, false, "ohne Bericht nicht live");
    await assert.rejects(f.couchdeck.remoteCommand("tone", { name: "hdmi" }), /läuft gerade nicht/);
    await f.remote.tick();
    const st = await f.couchdeck.remoteStatus();
    assert.equal(st.live, true);
    assert.equal(st.version, "0.2.11");
    assert.equal(st.audio.default, "hdmi");
    assert.equal(st.audio.volume, 35);
    assert.deepEqual(st.connections.jellyfin, { ok: true, error: null, user: "wohnzimmer", ms: 12, signedIn: true });
    assert.equal(st.connections.seerr.ok, false);
    const opts = { pollMs: 50 };
    assert.match((await f.couchdeck.remoteCommand("set-sink", { name: "bluez.box" }, opts)).message, /Box/);
    assert.match((await f.couchdeck.remoteCommand("tone", { name: "hdmi" }, opts)).message, /Testton/);
    await assert.rejects(f.couchdeck.remoteCommand("tone", { name: "gibtsnicht" }, opts), /gibt es gerade nicht/);
    await assert.rejects(f.couchdeck.remoteCommand("shell", {}, opts), /Unbekannter Befehl/);
    assert.deepEqual(f.calls, [["sink", "bluez.box"], ["tone", "hdmi"]]);
  } finally { clearInterval(timer); rmSync(f.linkDir, { recursive: true, force: true }); }
});

test("Couchdeck-Fernsteuerung: veralteter Bericht gilt nicht als live, keine Antwort → Fehler", async () => {
  const f = setup();
  try {
    writeFileSync(path.join(f.dir, "status.json"), JSON.stringify({ at: new Date(Date.now() - 5 * 60000).toISOString() }));
    assert.equal((await f.couchdeck.remoteStatus()).live, false);
    writeFileSync(path.join(f.dir, "status.json"), JSON.stringify({ at: new Date().toISOString() }));
    await assert.rejects(f.couchdeck.remoteCommand("check", {}, { timeoutMs: 300, pollMs: 50 }), /nicht geantwortet/);
  } finally { rmSync(f.linkDir, { recursive: true, force: true }); }
});

test("Musik-Jam über den Steuerordner: Zustand, Gastgeber-Aktionen, Start ohne laufendes Couchdeck", async () => {
  const f = setup();
  const done = [];
  const jamState = { active: true, port: 8765, urls: { lan: "http://192.168.1.20:8765/j/AbCdEfGhIjKlMnOpQrStUv/", tailnet: null },
    qr: "data:image/png;base64,iVBORw0KGgo=", qrUrl: "http://192.168.1.20:8765/j/AbCdEfGhIjKlMnOpQrStUv/",
    state: { mode: "playing", volumeLimit: 70, current: { id: "e1", title: "Lied <b>1</b>", artist: "Band", by: "Anna", guestId: "g1" },
      queue: [{ id: "e2", title: "Lied 2", artist: "Band", by: "Ben", guestId: "g2" }], guestList: [{ id: "g1", name: "Anna", blocked: false }] },
    volume: { volume: 40 } };
  f.remote.jam = {
    status: () => jamState,
    libraries: async () => [{ id: "lib1", name: "Musik", selected: true }],
    start: async () => done.push("start"), stop: async () => done.push("stop"), rotate: async () => done.push("rotate"),
    setLibraries: async (ids) => done.push(["libs", ids]),
    hostAction: async (a) => done.push(["action", a.type, a.entryId || a.guestId || a.value]),
  };
  const timer = setInterval(() => void f.remote.tick(), 100);
  try {
    await f.remote.tick();
    const st = await f.couchdeck.remoteStatus();
    assert.equal(st.mode, "ui");
    assert.equal(st.jam.active, true);
    assert.equal(st.jam.urls.lan, jamState.urls.lan);
    assert.equal(st.jam.current.title, "Lied <b>1</b>"); // nur Text – die Seite zeigt ihn als Text
    assert.equal(st.jam.queue[0].guestId, "g2");
    assert.deepEqual(st.jam.libraries, [{ id: "lib1", name: "Musik", selected: true }]);
    const opts = { pollMs: 50 };
    await f.couchdeck.remoteCommand("jam-action", { type: "remove", entryId: "e2" }, opts);
    await f.couchdeck.remoteCommand("jam-action", { type: "block", guestId: "g2" }, opts);
    await assert.rejects(f.couchdeck.remoteCommand("jam-action", { type: "shell" }, opts), /Unbekannte Jam-Aktion/);
    await f.couchdeck.remoteCommand("jam-rotate", {}, opts);
    await f.couchdeck.remoteCommand("jam-libraries", { ids: ["lib1"] }, opts);
    assert.deepEqual(done, [["action", "remove", "e2"], ["action", "block", "g2"], "rotate", ["libs", ["lib1"]]]);
  } finally { clearInterval(timer); }
  try {
    // Couchdeck läuft nicht (Fernseher aus): Merker für die Startschleife, „geschlossen“ wird aufgehoben
    writeFileSync(path.join(f.dir, "status.json"), JSON.stringify({ at: new Date(Date.now() - 5 * 60000).toISOString() }));
    writeFileSync(path.join(f.dir, "off"), "x");
    const r = await f.couchdeck.remoteCommand("jam-start", {});
    assert.match(r.message, /Jam wird gestartet/);
    const { existsSync } = await import("node:fs");
    assert.equal(existsSync(path.join(f.dir, "jam-start")), true);
    assert.equal(existsSync(path.join(f.dir, "off")), false);
  } finally { rmSync(f.linkDir, { recursive: true, force: true }); }
});
