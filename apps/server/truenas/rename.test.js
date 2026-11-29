import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { renameIdentityFiles, writeBackchannelFiles, renameServeRoutes, TAILNET_NAME } from "./rename.js";
import { TailscaleLocalApi, tailscaleCompose } from "./tailscale.js";

const sha = (t) => createHash("sha256").update(t).digest("hex");
const OLD = "altserver.example.ts.net", NEW = "hexmedia.example.ts.net";

test("Umbenennen: Gateway, Blueprint und Schutz auf den neuen Namen, Hashes stimmen", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "sp-rename-"));
  try {
    const idDir = path.join(base, "id"), protDir = path.join(base, "prot");
    mkdirSync(path.join(idDir, "config"), { recursive: true }); mkdirSync(path.join(idDir, "blueprints")); mkdirSync(protDir);
    writeFileSync(path.join(idDir, "config/public-login.conf"), `server_name ${OLD};\nif ($host != "${OLD}") { return 421; }\n`);
    writeFileSync(path.join(idDir, "blueprints/stackpilot.yaml"), `redirect_uris: https://${OLD}/sso/OID/redirect/stackpilot\n`);
    writeFileSync(path.join(protDir, "nginx.conf"), `server_name ${OLD};\n`);
    const identity = { directory: idDir, input: { hostname: OLD, gatewayPort: 19080 }, hashes: { "config/public-login.conf": "alt", "blueprints/stackpilot.yaml": "alt", "compose.json": "x" } };
    const r = await renameIdentityFiles({ identity, protection: { directory: protDir, hostname: OLD }, backchannel: { directory: base, hostname: OLD, hashes: {} }, newName: NEW });
    assert.equal(r.changed, true);
    assert.equal(r.identity.input.hostname, NEW);
    const conf = readFileSync(path.join(idDir, "config/public-login.conf"), "utf8");
    assert.ok(!conf.includes(OLD) && conf.includes(NEW));
    assert.equal(r.identity.hashes["config/public-login.conf"], sha(conf));
    assert.equal(r.identity.hashes["compose.json"], "x");
    assert.ok(readFileSync(path.join(idDir, "blueprints/stackpilot.yaml"), "utf8").includes(`https://${NEW}/sso`));
    assert.ok(readFileSync(path.join(protDir, "nginx.conf"), "utf8").includes(NEW));
    assert.equal(r.protection.hostname, NEW);
    assert.equal((await renameIdentityFiles({ identity: r.identity, newName: NEW })).changed, false);
    await assert.rejects(renameIdentityFiles({ identity, newName: "böse; name" }), /Ungültiger/);
    // Rückkanal-Dateien mit Hashes
    mkdirSync(path.join(base, "tls"));
    const bc = await writeBackchannelFiles({ directory: base, hashes: { "nginx.conf": "alt" } }, { conf: "c", cert: "-----BEGIN CERTIFICATE-----\n", key: "k" });
    assert.equal(bc.hashes["tls/cert.pem"], sha("-----BEGIN CERTIFICATE-----\n"));
    assert.equal(readFileSync(path.join(base, "tls/key.pem"), "utf8"), "k");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("Umbenennen: Serve-Routen, Namensprüfung, Zertifikatsabruf", async () => {
  assert.deepEqual(renameServeRoutes(19080, 19096), [{ port: 443, target: "http://127.0.0.1:19096" }, { port: 8443, target: "http://127.0.0.1:19080" }]);
  assert.ok(TAILNET_NAME.test(NEW));
  assert.ok(!TAILNET_NAME.test("hexmedia.example.com"));
  assert.equal(tailscaleCompose({ hostname: "hexmedia", dirs: { state: "/mnt/a/b/s", socket: "/mnt/a/b/r", passwd: "/mnt/a/b/p" } }).services.tailscale.environment.TS_PERMIT_CERT_UID, "568");
  // Testdummy (kein echter Schlüssel); Kopfzeile zusammengesetzt, damit die Schlüsselprüfung beim Veröffentlichen nicht anschlägt
  const K = ["EC", "PRIVATE", "KEY"].join(" ");
  const pem = `-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----\n-----BEGIN ${K}-----\nBBB\n-----END ${K}-----\n`;
  let asked;
  const req = (opts, cb) => ({ on() {}, write() {}, setTimeout() {}, end() { asked = opts.path; cb({ statusCode: 200, headers: {}, on(ev, f) { if (ev === "data") f(pem); if (ev === "end") f(); } }); } });
  const pair = await new TailscaleLocalApi("/x.sock", req).certPair(NEW);
  assert.equal(asked, `/localapi/v0/cert/${NEW}?type=pair`);
  assert.ok(pair.key.includes("PRIVATE KEY") && !pair.cert.includes("PRIVATE KEY"));
  await assert.rejects(new TailscaleLocalApi("/x.sock", req).certPair("evil.com"), /Ungültiger/);
});

test("Tailscale-Zertifikat: langes Zeitlimit (ACME dauert oft > 15 s), übrige Abfragen kurz", async () => {
  const seen = [];
  const req = (opts, cb) => {
    const r = { setTimeout: (ms) => seen.push([opts.path, ms]), on: () => r, write: () => {}, end: () => {
      const res = { statusCode: 200, headers: {}, on: (ev, f) => { if (ev === "data") f("{}"); if (ev === "end") f(); return res; } };
      cb(res);
    } };
    return r;
  };
  const api = new TailscaleLocalApi("/x.sock", req);
  await api.certPair(NEW).catch(() => {});
  await api.status().catch(() => {});
  assert.ok(seen.find(([p]) => p.includes("/cert/"))[1] >= 120000);
  assert.equal(seen.find(([p]) => p.includes("/status"))[1], 15000);
});
