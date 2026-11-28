// Integrationstest Etappe 5 – NUR auf einem Test-TrueNAS, nach Übernahme einer Sicherung mit Anmeldung.
// Läuft im StackPilot-Container: startet Authentik (mit Ausführungsdienst), Jellyfin-Schutz und Rückkanal
// und prüft, dass Zuschauer-Programme über den Ausführungsdienst laufen.
//   node scripts/truenas/integration-stacks.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasSetup } from "../../apps/server/truenas/setup.js";
import { Viewers } from "../../apps/server/identity/viewers.js";

const results = [];
const check = async (name, fn) => {
  try { results.push([true, name, (await fn()) ?? ""]); } catch (e) { results.push([false, name, e.message]); }
};
const assert = (c, m) => { if (!c) throw Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const platform = new TrueNasPlatform();
const setup = new TrueNasSetup({ platform, vault: () => vault, engine: () => engine });
const plan = engine.current().plan;
const rootId = plan.rootId || plan.id;
const record = vault.get(`identity-preparation:${rootId}`);
try {
  await check("Identitäts-App mit Ausführungsdienst", async () => {
    const { app } = await setup.ensureIdentity();
    for (let i = 0; i < 60; i++) {
      const ok = await fetch("http://127.0.0.1:19099/shell", { method: "POST", body: "{}" }).then((r) => r.status).catch(() => 0);
      if (ok === 403) return `${app.name}, Ausführungsdienst antwortet (ohne Schlüssel 403)`;
      await sleep(5000);
    }
    throw Error("Ausführungsdienst antwortet nicht");
  });
  await check("Fremdes Programm wird abgelehnt", async () => {
    const key = (await readFile(path.join(record.directory, "secrets", "runner_key"), "utf8")).trim();
    const r = await fetch("http://127.0.0.1:19099/shell", { method: "POST", headers: { "X-StackPilot-Key": key },
      body: JSON.stringify({ program: "print('hallo')", request: {} }) });
    assert(r.status === 403, `Status ${r.status}`);
    return "403";
  });
  await check("Zuschauerliste über den Ausführungsdienst", async () => {
    for (let i = 0; i < 24; i++) {
      try {
        const v = new Viewers({ verify: async () => record });
        const { result } = await v.call({ action: "list" });
        return `${(result.viewers || []).length} Zuschauer gelesen`;
      } catch (e) { if (i === 23) throw e; await sleep(5000); }
    }
  });
  await check("Jellyfin-Schutz und Rückkanal als Apps", async () => {
    const media = await setup.ensureMedia();
    const bc = await setup.ensureBackchannel();
    return `${media.name} ${media.state}, ${bc.name} ${bc.state}`;
  });
} finally {
  store.db.close();
  platform.stop();
}
for (const [ok, name, info] of results) console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
