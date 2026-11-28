import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ServiceUpdates, remoteHead } from "./service-updates.js";

const A = "a".repeat(40), B = "b".repeat(40);
const refs = `001e# service=git-upload-pack\n0000015b${A} HEAD\0multi_ack side-band-64k\n003f${B} refs/heads/main\n0040${A} refs/heads/mainx\n0000`;
const fetcher = (body = refs, ok = true) => async (url) => { fetcher.last = url; return { ok, text: async () => body }; };

test("Update-Quelle: Zweig-Commit über HTTPS ohne git", async () => {
  const f = fetcher();
  assert.equal(await remoteHead("https://github.com/x/sp.git", "main", f), B);
  assert.equal(fetcher.last, "https://github.com/x/sp.git/info/refs?service=git-upload-pack");
  assert.equal(await remoteHead("https://github.com/x/sp", "mainx", f), A);
  await assert.rejects(remoteHead("http://github.com/x/sp", "main", f), /Ungültige/);
  await assert.rejects(remoteHead("https://github.com/x/sp", "main;rm", f), /Ungültige/);
  await assert.rejects(remoteHead("https://github.com/x/sp", "dev", f), /nicht gefunden/);
  await assert.rejects(remoteHead("https://github.com/x/sp", "main", fetcher("", false)), /nicht erreichbar/);
});

test("Update auf TrueNAS: Anfrage als Datei, Status vom NAS-Skript, Hinweis wenn niemand abholt", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "sp-upd-"));
  try {
    const app = path.join(base, "app"), dir = path.join(base, "state", "update");
    mkdirSync(app);
    writeFileSync(path.join(app, "package.json"), JSON.stringify({ version: "0.5.0" }));
    writeFileSync(path.join(app, ".stackpilot-commit"), A + "\n");
    let now = Date.now();
    const u = new ServiceUpdates({ activeLease: () => null }, { platform: "truenas", directory: app, updateDir: dir, fetch: fetcher(),
      env: { STACKPILOT_UPDATE_REPO: "https://github.com/x/sp.git" }, now: () => now });
    const p = await u.preview();
    assert.equal(p.ready, true);
    assert.equal(p.currentVersion, "0.5.0 · aaaaaaa");
    assert.equal(p.target, B);
    const started = await u.start({ confirmation: "OK", review: p.review });
    assert.equal(started.state, "running");
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, "request.json"), "utf8")).target, B);
    assert.match((await u.job()).phase, /wartet auf das NAS/);
    assert.ok((await u.preview()).blockers.includes("Ein Update läuft bereits."));
    const old = (now - 10 * 60 * 1000) / 1000;
    utimesSync(path.join(dir, "request.json"), old, old);
    assert.equal((await u.job()).state, "failed", "nicht abgeholt");
    rmSync(path.join(dir, "request.json"));
    writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "completed", phase: "Aktualisiert", message: "Neue Version bbbbbbb läuft.", target: B }));
    assert.deepEqual(await u.job(), { id: "stackpilot-update", state: "completed", phase: "Aktualisiert", message: "Neue Version bbbbbbb läuft.", target: B });
    // Ohne Quelle: klarer Hinweis statt Fehler
    const none = new ServiceUpdates({ activeLease: () => null }, { platform: "truenas", directory: app, updateDir: dir, env: {} });
    assert.match((await none.preview()).blockers[0], /STACKPILOT_UPDATE_REPO/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("Update auf TrueNAS über die Registry: neue Fassung erkennen, TrueNAS holen lassen, nach Neustart bestätigen", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "sp-upd-reg-"));
  try {
    const app = path.join(base, "app"), dir = path.join(base, "state", "update");
    mkdirSync(app);
    writeFileSync(path.join(app, "package.json"), JSON.stringify({ version: "0.5.0" }));
    writeFileSync(path.join(app, ".stackpilot-commit"), A + "\n");
    const OLD = "sha256:" + "1".repeat(64), NEW = "sha256:" + "2".repeat(64);
    let local = [OLD], pulled = [];
    const apps = {
      get: async (n) => (n === "sp-stackpilot" ? { name: n, imageUpdates: false, containers: [{ service: "stackpilot", image: "ghcr.io/x/stackpilot:stable" }] } : null),
      imageDigests: async (ref) => { assert.equal(ref, "ghcr.io/x/stackpilot:stable"); return local; },
      pullImages: async (n) => { pulled.push(n); return 7; },
    };
    let now = Date.now();
    const u = new ServiceUpdates({ activeLease: () => null }, { platform: "truenas", directory: app, updateDir: dir, env: {},
      truenasApps: () => apps, registryDigests: async () => [NEW, "sha256:" + "3".repeat(64)], now: () => now });
    const p = await u.preview();
    assert.equal(p.mode, "registry");
    assert.equal(p.ready, true);
    assert.match(p.hint, /HexOS/);
    await u.start({ confirmation: "OK", review: p.review });
    assert.deepEqual(pulled, ["sp-stackpilot"]);
    assert.equal((await u.job()).state, "running", "alte Fassung läuft noch");
    // Neustart mit neuer Fassung: anderer Commit im Abbild
    writeFileSync(path.join(app, ".stackpilot-commit"), B + "\n");
    local = [NEW];
    const done = await u.job();
    assert.equal(done.state, "completed");
    assert.match(done.message, /bbbbbbb/);
    assert.equal((await u.preview()).ready, false, "jetzt aktuell");
    // Registry nicht erreichbar → Hinweis statt Fehler
    const off = new ServiceUpdates({ activeLease: () => null }, { platform: "truenas", directory: app, updateDir: path.join(base, "u2"), env: {},
      truenasApps: () => apps, registryDigests: async () => { throw Error("offline"); } });
    assert.ok((await off.preview()).blockers.includes("Die Registry ist nicht erreichbar."));
    // Lokal gebautes Abbild → bisheriger Weg (Anfrage-Datei)
    const localApps = { ...apps, get: async () => ({ containers: [{ service: "stackpilot", image: "stackpilot:local" }] }) };
    const legacy = new ServiceUpdates({ activeLease: () => null }, { platform: "truenas", directory: app, updateDir: path.join(base, "u3"), env: {}, truenasApps: () => localApps });
    assert.equal((await legacy.preview()).mode, undefined);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
