// Integrationstest Umbenennung (Phase A2, Etappe 6) – NUR auf einem Test-TrueNAS, nach Übernahme einer
// Sicherung mit Anmeldung und gestarteten sp-identity/sp-media/sp-backchannel.
//   node scripts/truenas/integration-rename.mjs
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasSetup } from "../../apps/server/truenas/setup.js";

const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const platform = new TrueNasPlatform();
const setup = new TrueNasSetup({ platform, vault: () => vault, engine: () => engine });
try {
  const r = await setup.renameHost();
  const masked = r.hostname.replace(/\..*$/, ".…");
  console.log(`OK   | Umbenannt auf ${masked}`);
  for (const s of r.steps) console.log(`OK   | ${s.replaceAll(r.hostname, masked).replace(/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net/g, "<alt>.…")}`);
  const rec = vault.get(`identity-preparation:${engine.current().plan.rootId || engine.current().plan.id}`);
  console.log(`${rec.input.hostname === r.hostname ? "OK  " : "FEHL"} | Eintrag der Anmeldung zeigt auf den neuen Namen`);
} catch (e) {
  console.log(`FEHL | Umbenennung | ${e.message}`);
  process.exitCode = 1;
} finally {
  store.db.close();
  platform.stop();
}
