import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { discoverAdoption, adoptedPlan, applyAdoptionKeys, saveAdoptedPlan } from "./adoption.js";
import { summarize } from "./apps.js";
import { checkCompose } from "./compose-policy.js";
import { policyFor } from "./platform.js";
import { StateStore } from "../state.js";
import { Vault } from "../vault.js";
import { DeploymentEngine } from "../installer.js";
import { Services } from "../service-api.js";
import { serviceCredentialKey } from "../provision-files.js";
import { catalog } from "../catalog.js";

const app = (name, container, host, dir) => summarize({
  name, state: "RUNNING",
  active_workloads: {
    used_ports: [{ container_port: container, protocol: "tcp", host_ports: [{ host_port: host }] }],
    volumes: dir ? [{ source: dir, destination: "/config", type: "bind" }] : [],
  },
});
const RADARR_KEY = "0123456789abcdef0123456789abcdef";
const xml = (key, method = "None") => `<Config><ApiKey>${key}</ApiKey><AuthenticationMethod>${method}</AuthenticationMethod></Config>`;
const files = { "/mnt/fast/Applications/radarr/config/config.xml": xml(RADARR_KEY) };
const readText = async (p) => { if (!(p in files)) throw Error("ENOENT"); return files[p]; };
const hexApps = [
  app("jellyfin", 8096, 30013), app("radarr", 30025, 30025, "/mnt/fast/Applications/radarr/config"),
  app("sonarr", 8989, 30113, "/mnt/fast/Applications/sonarr/config"), app("vaultwarden", 80, 30032),
];

test("Übernahme: HexOS-Apps erkennen, Schlüssel aus config.xml, Probleme melden", async () => {
  const r = await discoverAdoption(hexApps, { readText });
  assert.deepEqual(Object.keys(r.services).sort(), ["Jellyfin", "Radarr", "Sonarr"]);
  assert.equal(r.services.Radarr.port, 30025);
  assert.equal(r.services.Radarr.keyFound, true);
  assert.equal(r.services.Radarr.authOpen, true);
  assert.equal(r.keys.Radarr, RADARR_KEY);
  assert.equal(JSON.stringify(r.services).includes(RADARR_KEY), false, "Schlüssel nicht in der Übersicht");
  assert.ok(r.problems.some((p) => p.startsWith("sonarr: config.xml")));
  assert.equal(r.services.Vaultwarden, undefined);
});

test("Übernahme: Plan umschreiben, Zugangsdaten unter derselben rootId, ARR-Schlüssel ersetzt", async () => {
  const previous = { id: "alt", kind: "deployment", catalogVersion: catalog.version, spec: { selected: ["Jellyfin", "Radarr", "Lidarr"], username: "max", vpn: true }, ports: { Jellyfin: 8096 }, vpnTransition: true };
  const found = await discoverAdoption(hexApps, { readText });
  const { plan, missing } = adoptedPlan(previous, found, { hostAddress: "192.0.2.10", id: "neu", now: "2026-11-28T00:00:00Z" });
  assert.equal(plan.platform, "truenas");
  assert.equal(plan.rootId, "alt");
  assert.equal(plan.adoptedFrom, "alt");
  assert.deepEqual(plan.spec.selected, ["Jellyfin", "Radarr"]);
  assert.deepEqual(missing, ["Lidarr"]);
  assert.deepEqual(plan.ports, { Jellyfin: 30013, Radarr: 30025 });
  assert.equal(plan.vpnTransition, undefined);
  assert.throws(() => adoptedPlan(previous, found, { hostAddress: "x" }), /Adresse/);
  const store = new Map([[serviceCredentialKey(plan, "Radarr"), { username: "max", password: "pw", apiKey: "alt" }]]);
  const vault = { get: (k) => store.get(k), set: (k, v) => store.set(k, v) };
  assert.deepEqual(applyAdoptionKeys(vault, plan, found.keys), ["Radarr"]);
  assert.deepEqual(store.get(serviceCredentialKey(plan, "Radarr")), { username: "max", password: "pw", apiKey: RADARR_KEY });
  assert.deepEqual(applyAdoptionKeys(vault, plan, found.keys), [], "zweites Mal keine Änderung");
});

test("Übernahme: gespeicherter Plan ist der aktuelle; Engine braucht keine Container, Dienste direkt", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sp-adopt-"));
  try {
    const s = new StateStore(dir);
    const vault = new Vault(s);
    let dockerCalls = 0;
    const engine = new DeploymentEngine(s, vault, { docker: async () => { dockerCalls++; return ""; } });
    const previous = { id: "alt", kind: "deployment", catalogVersion: catalog.version, spec: { selected: ["Jellyfin", "Radarr"], username: "max" }, ports: {} };
    const found = await discoverAdoption(hexApps, { readText });
    const { plan } = adoptedPlan(previous, found, { hostAddress: "192.0.2.10" });
    saveAdoptedPlan(s, plan);
    assert.equal(engine.current().plan.id, plan.id);
    assert.equal(engine.current().job.status, "completed");
    assert.deepEqual(await engine.validate(plan, true), []);
    assert.equal(await engine.relay(plan), null);
    assert.equal(dockerCalls, 0);
    engine.truenasVpn = async (a) => ({ action: a, passed: a === "identity" });
    assert.equal((await engine.vpnCheck(plan, "identity")).status, "passed");
    await assert.rejects(engine.vpnCheck(plan, "isolation"), /Ausfallsperre nicht nachgewiesen/);
    const services = new Services(plan, vault, null);
    assert.equal(services.base("Radarr"), "http://127.0.0.1:30025");
    const links = new Services({ ...plan, spec: { ...plan.spec, selected: ["Jellyfin", "Radarr", "Seerr"] } }, vault, null).linksFor("Seerr");
    assert.equal(links.Radarr.url, "http://192.0.2.10:30025");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Couchdeck-App: Bildschirm-Rechte nur für sp-couchdeck", () => {
  const compose = { services: { couchdeck: {
    image: "ghcr.io/example/couchdeck:1.0", network_mode: "host",
    devices: ["/dev/dri:/dev/dri", "/dev/input:/dev/input", "/dev/snd:/dev/snd"],
    volumes: ["/run/udev:/run/udev:ro", "/mnt/fast/Applications/stackpilot/couchdeck:/data"] } } };
  const roots = ["/mnt/fast/Applications/stackpilot"];
  assert.deepEqual(checkCompose(compose, policyFor("sp-couchdeck", roots)), []);
  const other = checkCompose(compose, policyFor("sp-andere", roots));
  for (const r of ["Host-Netz", "Gerät /dev/input", "Gerät /dev/snd", "Laufzeitordner /run/udev"]) assert.ok(other.some((x) => x.includes(r)), r);
  const writable = { services: { couchdeck: { ...compose.services.couchdeck, volumes: ["/run/udev:/run/udev"] } } };
  assert.ok(checkCompose(writable, policyFor("sp-couchdeck", roots)).some((x) => x.includes("/run/udev")), "/run/udev nur lesend");
});

test("Übernahme: Streamystats als eigene App (ohne Katalog) wird erkannt, ohne Schlüssel", async () => {
  const r = await discoverAdoption([...hexApps, app("streamystats", 3000, 30330, "/mnt/fast/Applications/streamystats/database")], { readText });
  assert.equal(r.services.Streamystats.port, 30330);
  assert.equal(r.services.Streamystats.keyFound, null);
  assert.ok(!r.problems.some((p) => p.startsWith("streamystats")));
});
