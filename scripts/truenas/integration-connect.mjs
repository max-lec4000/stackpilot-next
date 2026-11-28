// Integrationstest Verbindungen nach dem Umzug (Phase A2, Etappe 6) – NUR auf einem Test-TrueNAS, nach
// Übernahme (adopt). Stellt die Verbindungen zwischen den HexOS-Apps her bzw. zieht sie auf die NAS-Adresse
// nach (Prowlarr → Sonarr/Radarr, Seerr → Jellyfin/Sonarr/Radarr) und prüft das Ergebnis.
//   node scripts/truenas/integration-connect.mjs
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { Services } from "../../apps/server/service-api.js";

const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const plan = engine.current().plan;
const s = new Services(plan, vault, null);
const out = (ok, name, info = "") => console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
let failed = false;
try {
  out(true, "Plan", `${plan.platform}, ausgewählt: ${plan.spec.selected.join(",")}`);
  await s.connect();
  out(true, "Verbindungen hergestellt/nachgezogen");
  if (plan.spec.selected.includes("Prowlarr")) {
    const apps = await s.arr("Prowlarr", "/applications");
    for (const a of apps.filter((x) => x.name.startsWith("StackPilot ") && !plan.spec.selected.includes(x.implementation))) {
      const off = a.syncLevel === "disabled";
      failed ||= !off;
      out(off, `Prowlarr → ${a.implementation} abgeschaltet (nicht auf dem NAS)`);
    }
    for (const a of apps.filter((x) => x.name.startsWith("StackPilot ") && plan.spec.selected.includes(x.implementation))) {
      const v = (n) => a.fields.find((f) => f.name === n)?.value;
      const ok = v("baseUrl") === s.appUrl(a.implementation) && v("prowlarrUrl") === s.appUrl("Prowlarr");
      failed ||= !ok;
      out(ok, `Prowlarr → ${a.implementation}`, `${v("baseUrl")?.replace(plan.hostAddress, "<nas>")}`);
    }
  }
  if (plan.spec.selected.includes("Seerr")) {
    const jf = await s.additional.seerr("/settings/jellyfin");
    const okJ = jf.ip === plan.hostAddress && Number(jf.port) === plan.ports.Jellyfin;
    failed ||= !okJ;
    out(okJ, "Seerr → Jellyfin", `${okJ ? "<nas>" : jf.ip}:${jf.port}`);
    for (const name of ["Radarr", "Sonarr"].filter((n) => plan.spec.selected.includes(n))) {
      const rows = (await s.additional.seerr("/settings/" + name.toLowerCase())).filter((r) => r.name === "StackPilot " + name);
      const r = rows[0];
      const ok = r && r.hostname === plan.hostAddress && r.port === plan.ports[name];
      if (ok) await s.additional.seerr(`/settings/${name.toLowerCase()}/test`, { method: "POST", body: r });
      failed ||= !ok;
      out(!!ok, `Seerr → ${name} (inkl. Verbindungstest)`, r ? `${ok ? "<nas>" : r.hostname}:${r.port}` : "fehlt");
    }
  }
} catch (e) {
  failed = true;
  out(false, "Verbindungen", e.message.replaceAll(plan.hostAddress, "<nas>"));
} finally {
  store.db.close();
}
process.exitCode = failed ? 1 : 0;
