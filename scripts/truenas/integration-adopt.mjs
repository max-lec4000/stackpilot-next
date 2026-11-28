// Integrationstest HexOS-Übernahme (Phase A2, Etappe 3) – NUR auf einem Test-TrueNAS ausführen.
// Läuft im StackPilot-Container; die Konfig-Ordner der HexOS-Apps sind unter demselben Pfad lesend eingebunden.
// Arbeitet mit einem eigenen, temporären Zustand (ändert StackPilots echten Zustand nicht).
//   STACKPILOT_TEST_BIND  Heimnetz-Adresse des Test-NAS
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { Services } from "../../apps/server/service-api.js";
import { catalog } from "../../apps/server/catalog.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasSetup } from "../../apps/server/truenas/setup.js";
import { saveAdoptedPlan } from "../../apps/server/truenas/adoption.js";
import { serviceCredentialKey } from "../../apps/server/provision-files.js";

const results = [];
const check = async (name, fn) => {
  try { results.push([true, name, (await fn()) ?? ""]); } catch (e) { results.push([false, name, e.message]); }
};
const assert = (c, m) => { if (!c) throw Error(m); };
const dir = mkdtempSync(path.join(tmpdir(), "sp-it-adopt-"));
const store = new StateStore(dir);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const platform = new TrueNasPlatform();
const setup = new TrueNasSetup({ platform, vault: () => vault, engine: () => engine });
try {
  // „Plan aus der Sicherung des bisherigen Servers“: Radarr mit altem Schlüssel, alte Docker-Ports
  const previous = { id: "aaaaaaaa-0000-4000-8000-000000000001", kind: "deployment", catalogVersion: catalog.version,
    spec: { selected: ["Radarr", "Lidarr"], username: "testadmin", vpn: false }, ports: { Radarr: 7878, Lidarr: 8686 } };
  saveAdoptedPlan(store, { ...previous, adoptedAt: new Date().toISOString() });
  vault.set(serviceCredentialKey(previous, "Radarr"), { username: "testadmin", password: "unverändert", apiKey: "0".repeat(32) });

  await check("Vorschau: HexOS-Apps und fehlende Dienste", async () => {
    const p = await setup.adoptionPreview();
    assert(p.services.Radarr?.keyFound, "Radarr-Schlüssel nicht gefunden");
    assert(JSON.stringify(p).match(/[a-f0-9]{32}/) === null, "Vorschau enthält Schlüssel");
    assert(p.missing.includes("Lidarr"), "fehlendes Lidarr nicht gemeldet");
    return `Radarr Port ${p.services.Radarr.port}, Anmeldung offen: ${p.services.Radarr.authOpen}, fehlt: ${p.missing.join(",")}`;
  });
  let plan;
  await check("Übernahme schreibt Plan und Schlüssel um", async () => {
    const r = await setup.adopt({ hostAddress: process.env.STACKPILOT_TEST_BIND });
    plan = engine.current().plan;
    assert(plan.platform === "truenas" && plan.id === r.planId, "neuer Plan ist nicht aktuell");
    assert(r.keysUpdated.includes("Radarr"), "Radarr-Schlüssel nicht übernommen");
    assert(vault.get(serviceCredentialKey(plan, "Radarr")).password === "unverändert", "Passwort verändert");
    return `ausgewählt: ${r.selected.join(",")}, fehlt: ${r.missing.join(",")}`;
  });
  await check("Dienst direkt ansprechen (ohne Container/Brücke)", async () => {
    assert((await engine.relay(plan)) === null, "Brücke erwartet");
    const s = new Services(plan, vault, null);
    const res = await s.request("Radarr", "/api/v3/system/status", { headers: { "X-Api-Key": s.credentials("Radarr").apiKey } });
    return `Radarr ${res.version}`;
  });
  await check("Docker-Aufträge werden klar abgelehnt", async () => {
    try { await engine.docker(["ps"]); } catch (e) { assert(/TrueNAS-Betriebsart/.test(e.message), e.message); return "abgelehnt"; }
    throw Error("Docker-Aufruf lief durch");
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
  platform.stop();
}
for (const [ok, name, info] of results) console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
