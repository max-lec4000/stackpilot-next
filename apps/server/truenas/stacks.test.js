import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { authentikRunner, prepareRunnerFiles, withRunner, RUNNER_PROGRAMS } from "./authentik-runner.js";
import { identityAppCompose, managedStackCompose } from "./identity-app.js";
import { localizeRecord } from "./import.js";
import { identityCompose } from "../identity/config.js";
import { protectionCompose } from "../identity/jellyfin-protection.js";
import { backchannelCompose } from "../identity/oidc-backchannel.js";
import { checkCompose } from "./compose-policy.js";
import { policyFor, MEDIA_APP, BACKCHANNEL_APP, IDENTITY_INGRESS } from "./platform.js";
import { runAuthentikScript } from "../adapters/authentik.js";

const ROOTS = ["/mnt/fast/Applications/stackpilot"];
const STATE_HOST = "/mnt/fast/Applications/stackpilot/state";

test("Ausführungsdienst: nur in der TrueNAS-Betriebsart, Schlüssel aus den Identitätsdaten", async () => {
  assert.equal(authentikRunner({}), null);
  const dir = mkdtempSync(path.join(tmpdir(), "sp-runner-"));
  try {
    mkdirSync(path.join(dir, "secrets")); mkdirSync(path.join(dir, "config"));
    const hashes = await prepareRunnerFiles(dir);
    assert.equal(hashes.length, RUNNER_PROGRAMS.length);
    const key = readFileSync(path.join(dir, "secrets", "runner_key"), "utf8").trim();
    assert.ok(key.length >= 40);
    assert.equal(statSync(path.join(dir, "secrets", "runner_key")).mode & 0o777, 0o600);
    await prepareRunnerFiles(dir);
    assert.equal(readFileSync(path.join(dir, "secrets", "runner_key"), "utf8").trim(), key, "Schlüssel bleibt");
    const viewers = readFileSync(new URL("../identity/viewers.py", import.meta.url), "utf8");
    assert.ok(JSON.parse(readFileSync(path.join(dir, "config", "runner-allowed.json"), "utf8")).includes(createHash("sha256").update(viewers).digest("hex")));
    const calls = [];
    const runner = authentikRunner({ STACKPILOT_PLATFORM: "truenas" }, async (url, o) => {
      calls.push([url, o.headers["X-StackPilot-Key"], JSON.parse(o.body)]);
      return { ok: true, json: async () => ({ code: 1, stdout: "", stderr: 'SystemExit: STACKPILOT_VIEWERS={"viewers":[{"username":"anna"}]}' }) };
    });
    const r = await runAuthentikScript({ record: { directory: dir }, script: new URL("../identity/viewers.py", import.meta.url),
      request: { action: "list" }, marker: "STACKPILOT_VIEWERS=", notReady: "x", unconfirmed: "y", tolerateExit: true, runner });
    assert.deepEqual(r, { viewers: [{ username: "anna" }] });
    assert.equal(calls[0][0], "http://127.0.0.1:19099/shell");
    assert.equal(calls[0][1], key);
    assert.equal(calls[0][2].program, viewers);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Identitäts-App mit Ausführungsdienst: nur 127.0.0.1, gleiche Härtung wie der Worker", () => {
  const hostDir = `${STATE_HOST}/identity-secrets/abc`;
  const c = withRunner(identityAppCompose(identityCompose({ hostname: "server.example.ts.net", uid: 1000, gid: 1000 }), { hostDir }), hostDir);
  const r = c.services.runner;
  assert.deepEqual(r.ports, ["127.0.0.1:19099:8099"]);
  assert.deepEqual(r.cap_drop, ["ALL"]);
  assert.equal(r.read_only, true);
  assert.ok(r.volumes.includes(`${hostDir}/config/runner.py:/stackpilot/runner.py:ro`));
  assert.ok(!r.volumes.some((v) => v.includes("start.py")));
  assert.ok(r.healthcheck.test.join(" ").includes("8099"), "eigene Gesundheitsprüfung");
  assert.deepEqual(checkCompose(c, policyFor("sp-identity", ROOTS)), []);
});

test("Zusatzdienst-Einträge auf diesen Server umschreiben", () => {
  const rec = { id: "m1", directory: "/var/lib/stackpilot/media-protection/m1", uid: 1000, gid: 1000, network: "stackpilot_default" };
  const local = localizeRecord(rec, "/state", { uid: 568, gid: 568 });
  assert.equal(local.directory, "/state/media-protection/m1");
  assert.equal(local.uid, 568);
  assert.equal(local.previousDirectory, rec.directory);
  assert.equal(localizeRecord(local, "/state", { uid: 568, gid: 568 }), local, "zweites Mal unverändert");
  const bc = localizeRecord({ directory: "/var/lib/stackpilot/identity-secrets/oidc-x" }, "/state", { uid: 568, gid: 568 });
  assert.equal(bc.directory, "/state/identity-secrets/oidc-x");
});

test("Jellyfin-Schutz und Rückkanal: Host-Pfade, Netz der HexOS-Jellyfin-App, sonst abgelehnt", () => {
  const prot = { id: "m1", project: "sp-media-m1", directory: "/state/media-protection/m1", uid: 568, gid: 568, rootId: "r", network: "stackpilot_default" };
  const media = managedStackCompose(protectionCompose(prot), { stateDir: "/state", stateHost: STATE_HOST, networks: { stackpilot_default: "ix-jellyfin_default" } });
  assert.ok(media.services.gateway.volumes.includes(`${STATE_HOST}/media-protection/m1/nginx.conf:/etc/nginx/nginx.conf:ro`));
  assert.deepEqual(media.networks.media, { external: true, name: "ix-jellyfin_default" });
  const ctx = policyFor(MEDIA_APP, ROOTS, { jellyfinNetwork: "ix-jellyfin_default" });
  assert.deepEqual(checkCompose(media, ctx), []);
  assert.ok(checkCompose(media, policyFor("sp-andere", ROOTS, { jellyfinNetwork: "ix-jellyfin_default" })).some((x) => x.includes("extern")));
  assert.ok(checkCompose(media, policyFor(MEDIA_APP, ROOTS)).some((x) => x.includes("extern")), "ohne bekanntes Jellyfin-Netz abgelehnt");
  const bcRec = { id: "b1", project: "sp-oidc-b1", directory: "/state/identity-secrets/oidc-b1", uid: 568, gid: 568, rootId: "r",
    hostname: "server.example.ts.net", media: "stackpilot_default", ingress: "sp-identity-abc_ingress" };
  const bc = managedStackCompose(backchannelCompose(bcRec), { stateDir: "/state", stateHost: STATE_HOST,
    networks: { stackpilot_default: "ix-jellyfin_default", "sp-identity-abc_ingress": IDENTITY_INGRESS } });
  assert.deepEqual(checkCompose(bc, policyFor(BACKCHANNEL_APP, ROOTS, { jellyfinNetwork: "ix-jellyfin_default" })), []);
  assert.ok(checkCompose(bc, policyFor(MEDIA_APP, ROOTS, { jellyfinNetwork: "ix-jellyfin_default" })).some((x) => x.includes(IDENTITY_INGRESS)), "Identitäts-Netz nur für den Rückkanal");
  assert.throws(() => managedStackCompose(backchannelCompose(bcRec), { stateDir: "/state", stateHost: STATE_HOST, networks: {} }), /Kein TrueNAS-Netz/);
});

test("Umzugstag: eigene Netze der Zusatzdienste ohne IPv6, externe Netze unverändert", () => {
  const c = managedStackCompose({ services: { a: { image: "x" } }, networks: { own: { internal: true }, ext: { external: true, name: "alt" } } },
    { stateDir: "/state", stateHost: STATE_HOST, networks: { alt: "ix-neu" } });
  assert.deepEqual(c.networks.own, { internal: true, enable_ipv6: false });
  assert.deepEqual(c.networks.ext, { external: true, name: "ix-neu" });
});
