// Integrationstest Übernahme einer Gesamtsicherung (Phase A2, Etappe 4) – NUR auf einem Test-TrueNAS.
// Läuft im StackPilot-Container, zweistufig:
//   node scripts/truenas/integration-import.mjs import <archiv> <passwortdatei>   → spielt ein, StackPilot neu starten
//   node scripts/truenas/integration-import.mjs after                            → prüft Zustand, startet sp-identity
//   node scripts/truenas/integration-import.mjs adopt <nas-adresse>               → Plan aus der Sicherung auf HexOS-Apps umstellen
import { readFileSync } from "node:fs";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasSetup } from "../../apps/server/truenas/setup.js";

const [mode, archive, passFile] = process.argv.slice(2);
const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const platform = new TrueNasPlatform();
const setup = new TrueNasSetup({ platform, vault: () => vault, engine: () => engine });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  if (mode === "import") {
    const r = await setup.importBackup({ archive, passphrase: readFileSync(passFile, "utf8").trim() });
    console.log(`OK   | Sicherung geprüft und entpackt | ${r.entries ?? "?"} Einträge – StackPilot jetzt neu starten`);
  } else if (mode === "after") {
    const cur = engine.current();
    console.log(`${cur?.job.status === "completed" ? "OK  " : "FEHL"} | Plan aus der Sicherung aktuell | ${cur?.plan.spec.selected.join(",")}`);
    const profiles = vault.names("vpn-profile:").length;
    console.log(`${profiles ? "OK  " : "FEHL"} | Tresor lesbar (übernommener Hauptschlüssel) | ${profiles} VPN-Profil(e)`);
    const rec = vault.get(`identity-preparation:${cur.plan.rootId || cur.plan.id}`);
    console.log(`${rec?.directory?.startsWith(process.env.STACKPILOT_STATE_DIR) ? "OK  " : "FEHL"} | Identitätspfad umgeschrieben | ${rec?.directory?.replace(/[a-f0-9-]{36}$/, "<id>")}`);
    const { app, ports } = await setup.ensureIdentity();
    console.log(`OK   | Identitäts-App angelegt | ${app.name} ${app.state}, Gateway ${ports.gateway}`);
    let ready = null;
    for (let i = 0; i < 60 && !ready; i++) {
      await sleep(5000);
      ready = await fetch(`http://127.0.0.1:${ports.admin}/-/health/ready/`).then((r) => (r.ok ? r.status : null)).catch(() => null);
    }
    console.log(`${ready ? "OK  " : "FEHL"} | Authentik mit übernommenen Daten bereit | ${ready ?? "keine Antwort"}`);
    process.exitCode = ready ? 0 : 1;
  } else if (mode === "adopt") {
    const { Services } = await import("../../apps/server/service-api.js");
    const preview = await setup.adoptionPreview();
    console.log(`OK   | Vorschau | gefunden: ${Object.keys(preview.services).join(",")}; fehlt: ${preview.missing.join(",")}`);
    const r = await setup.adopt({ hostAddress: archive });
    const plan = engine.current().plan;
    console.log(`${plan.platform === "truenas" ? "OK  " : "FEHL"} | Plan umgeschrieben | ausgewählt: ${r.selected.join(",")}, Schlüssel ersetzt: ${r.keysUpdated.join(",") || "-"}, ohne Anmeldung: ${r.openAuthentication.join(",") || "-"}`);
    const s = new Services(plan, vault, await engine.relay(plan));
    const status = await s.request("Radarr", "/api/v3/system/status", { headers: { "X-Api-Key": s.credentials("Radarr").apiKey } });
    console.log(`OK   | Radarr direkt mit übernommenem Schlüssel | ${status.version}`);
  } else throw Error("Aufruf: import <archiv> <passwortdatei> | after | adopt <nas-adresse>");
} catch (e) {
  console.log(`FEHL | ${mode} | ${e.message}`);
  process.exitCode = 1;
} finally {
  store.db.close();
  platform.stop();
}
