// Integrationstest Einrichtung (Phase A2, Etappe 2) – NUR auf einem Test-TrueNAS ausführen.
// Läuft im StackPilot-Container. Benötigt:
//   /run/it-secrets/profile.json   Test-VPN-Profil wie im Tresor ({config, endpoint, address, name, controlKey})
//   STACKPILOT_TEST_BIND           Heimnetz-Adresse des Test-NAS
// Legt sp-vpn und sp-tailscale an, prüft Mullvad-Ausgang und Ausfallsperre über den Prüfdienst und
// löscht beide Apps samt Testordnern wieder. Das Tailscale-Gerät wird NICHT angemeldet.
import { readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasSetup } from "../../apps/server/truenas/setup.js";
import { TailscaleLocalApi } from "../../apps/server/truenas/tailscale.js";

const results = [];
const check = async (name, fn) => {
  try { results.push([true, name, (await fn()) ?? ""]); } catch (e) { results.push([false, name, e.message]); }
};
const assert = (c, m) => { if (!c) throw Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(path.join(tmpdir(), "sp-it-vault-"));
const vault = new Vault(new StateStore(dir));
const id = "00000000-0000-4000-8000-000000000001";
vault.set(`vpn-profile:${id}`, JSON.parse(readFileSync("/run/it-secrets/profile.json", "utf8")));
const platform = new TrueNasPlatform();
const setup = new TrueNasSetup({ platform, vault: () => vault });
const apps = platform.apps();
const root = setup.appRoot();
const bind = process.env.STACKPILOT_TEST_BIND;

try {
  await check("VPN-App aus Tresor-Profil anlegen", async () => {
    const app = await setup.ensureVpn({ profileId: id, bind, webPort: 18180, downloads: `${root}/downloads` });
    return `${app.name} ${app.state}`;
  });
  await check("Mullvad-Ausgang über den Prüfdienst", async () => {
    for (let i = 0; i < 40; i++) {
      const r = await setup.checkVpn("identity");
      if (r.passed) return `nach ~${i * 5} s`;
      await sleep(5000);
    }
    throw Error("kein Mullvad-Ausgang nach 200 s");
  });
  await check("qBittorrent-Oberfläche im Heimnetz", async () => {
    for (let i = 0; i < 24; i++) {
      const r = await fetch(`http://${bind}:18180/`).catch(() => null);
      if (r?.status === 200) return "200";
      await sleep(5000);
    }
    throw Error("nicht erreichbar");
  });
  await check("Ausfallsperre (Tunnel angehalten → nichts kommt hinaus)", async () => {
    const r = await setup.checkVpn("isolation");
    assert(r.passed, r.reason);
    const again = await setup.checkVpn("identity");
    assert(again.passed, "Tunnel nach der Prüfung nicht wieder da");
    return "bestanden, Tunnel wieder aktiv";
  });
  await check("Prüfdienst nur mit Schlüssel", async () => {
    const r = await fetch("http://127.0.0.1:18181/identity", { method: "POST", headers: { "X-StackPilot-Key": "falsch" } });
    assert(r.status === 403, `Status ${r.status}`);
    return "403";
  });
  await check("Tailscale-Gerät anlegen (ohne Anmeldung)", async () => {
    await setup.ensureTailscale({ hostname: "sp-it-ts" });
    const ts = new TailscaleLocalApi(`${root}/tailscale/run/tailscaled.sock`);
    for (let i = 0; i < 24; i++) {
      const s = await ts.status().catch(() => null);
      if (s?.authUrl) return `Anmeldelink vorhanden (${s.backendState})`;
      await sleep(5000);
    }
    throw Error("kein Anmeldelink");
  });
} finally {
  for (const n of ["sp-vpn", "sp-tailscale"]) if (await apps.get(n).catch(() => null)) await apps.remove(n).catch((e) => results.push([false, `${n} löschen`, e.message]));
  // Tailscale-Zustand gehört root (tailscaled) – den räumt der Test-Betreiber außerhalb auf
  for (const p of ["vpn", "tailscale", "downloads"]) {
    try { rmSync(path.join(root, p), { recursive: true, force: true }); }
    catch (e) { results.push([true, `Aufräumen ${p}`, `teilweise (${e.code}) – außerhalb mit sudo löschen`]); }
  }
  rmSync(dir, { recursive: true, force: true });
  platform.stop();
}
for (const [ok, name, info] of results) console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
