import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { importArchive, applyPendingImport, MARKER } from "./import.js";
import { identityAppCompose, identityPorts } from "./identity-app.js";
import { identityCompose } from "../identity/config.js";
import { checkCompose } from "./compose-policy.js";
import { policyFor } from "./platform.js";
import { StateStore } from "../state.js";
import { Vault } from "../vault.js";

function tmp() { return mkdtempSync(path.join(tmpdir(), "sp-import-")); }

test("Übernahme: nur frischer StackPilot, Archiv im freigegebenen Ordner, geprüft und entpackt", async () => {
  const base = tmp();
  try {
    const stateDir = path.join(base, "state"); mkdirSync(stateDir);
    const common = { roots: ["/mnt/fast/Applications/stackpilot"], appRoot: path.join(base, "app"), stateDir };
    await assert.rejects(importArchive({ ...common, archive: "/mnt/fast/Applications/stackpilot/a.spstack", passphrase: "langes-passwort", current: { job: { status: "completed" } } }), /schon eingerichtet/);
    await assert.rejects(importArchive({ ...common, archive: "/etc/a.spstack", passphrase: "langes-passwort" }), /freigegebenen/);
    await assert.rejects(importArchive({ ...common, archive: "/mnt/fast/Applications/stackpilot/a.spstack", passphrase: "kurz" }), /Passwort/);
    await assert.rejects(importArchive({ ...common, archive: "/mnt/fast/Applications/stackpilot/a.spstack", passphrase: "langes-passwort", verify: async () => ({ state: "failed" }) }), /nicht prüfen/);
    const r = await importArchive({ ...common, archive: "/mnt/fast/Applications/stackpilot/a.spstack", passphrase: "langes-passwort",
      verify: async () => ({ state: "verified" }),
      restore: async ({ destination }) => { mkdirSync(path.join(destination, "state"), { recursive: true }); writeFileSync(path.join(destination, "state", "state.sqlite"), ""); writeFileSync(path.join(destination, "state", "master.key"), "x".repeat(32)); return { manifest: { entries: 3 } }; },
      now: new Date("2026-11-28T10:00:00Z") });
    assert.equal(r.restartRequired, true);
    assert.equal(JSON.parse(readFileSync(path.join(stateDir, MARKER), "utf8")).staging, r.staging);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("Übernahme beim Start: Zustand ersetzt, bisheriger daneben, Identitätspfad umgeschrieben", () => {
  const base = tmp();
  try {
    // Zustand „aus der Sicherung“ mit Tresor und Identitäts-Eintrag des bisherigen Servers
    const staged = path.join(base, "import", "state"); mkdirSync(staged, { recursive: true });
    const old = new StateStore(staged); const oldVault = new Vault(old);
    oldVault.set("identity-preparation:root1", { id: "abc", rootId: "root1", directory: "/var/lib/stackpilot/identity-secrets/abc", project: "sp-identity-abc" });
    oldVault.set("vpn-profile:p1", { name: "Wien" });
    mkdirSync(path.join(staged, "identity-secrets", "abc", "database"), { recursive: true });
    old.db.close();
    // frischer Zustand auf TrueNAS
    const stateDir = path.join(base, "state"); mkdirSync(stateDir);
    new StateStore(stateDir).db.close();
    writeFileSync(path.join(stateDir, MARKER), JSON.stringify({ staging: path.join(base, "import") }));
    const r = applyPendingImport(stateDir, { now: new Date("2026-11-28T10:00:00Z") });
    assert.equal(existsSync(path.join(stateDir, MARKER)), false);
    assert.ok(readdirSync(r.aside).includes("state.sqlite"), "bisheriger Zustand liegt daneben");
    const vault = new Vault(new StateStore(stateDir));
    assert.equal(vault.get("vpn-profile:p1").name, "Wien");
    const rec = vault.get("identity-preparation:root1");
    assert.equal(rec.directory, path.join(stateDir, "identity-secrets", "abc"));
    assert.equal(rec.previousDirectory, "/var/lib/stackpilot/identity-secrets/abc");
    assert.ok(existsSync(path.join(stateDir, "identity-secrets", "abc", "database")));
    assert.equal(applyPendingImport(stateDir), null, "ohne Vormerkung nichts tun");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("Identitäts-App: absolute Pfade, Benutzer 568, Prüfung besteht", () => {
  const original = identityCompose({ hostname: "server.example.ts.net", uid: 1000, gid: 1000 });
  const hostDir = "/mnt/fast/Applications/stackpilot/state/identity-secrets/abc";
  const c = identityAppCompose(original, { hostDir });
  assert.equal(c.services.server.user, "568:568");
  assert.ok(c.services.server.volumes.includes(`${hostDir}/secrets:/run/secrets:ro`));
  assert.ok(c.services.database.volumes.includes(`${hostDir}/database:/var/lib/postgresql/data`));
  assert.ok(c.services.database.tmpfs.some((t) => t.includes("uid=568,gid=568")));
  assert.equal(JSON.stringify(c).includes("./"), false, "keine relativen Pfade");
  assert.deepEqual(checkCompose(c, policyFor("sp-identity", ["/mnt/fast/Applications/stackpilot"])), []);
  assert.deepEqual(identityPorts(c), { gateway: 19080, admin: 19000 });
  // Umzugstag: TrueNAS-Netze hätten sonst IPv6 → Authentik sähe das Gateway nicht als vertrauten Proxy
  assert.equal(c.networks.identity.enable_ipv6, false);
  assert.equal(c.networks.identity.internal, true);
  assert.equal(c.networks.ingress.enable_ipv6, false);
  assert.throws(() => identityAppCompose(original, { hostDir: "/var/lib/x" }), /Host-Pfad/);
});

test("Anmelde-Gateway: „Nicht Sie?“ (/flows/-/cancel/) erlaubt, alles andere weiter 404", async () => {
  const { publicLoginGateway } = await import("../identity/config.js");
  const conf = publicLoginGateway({ hostname: "hexmedia.example.ts.net", uid: 1000, gid: 1000 });
  assert.ok(conf.includes("location = /flows/-/cancel/ {"), "Abbruch-Pfad");
  assert.ok(/location \/ \{ return 404; \}/.test(conf), "Rest bleibt gesperrt");
});
