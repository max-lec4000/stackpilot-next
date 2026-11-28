// Mullvad-Profil (WireGuard-Datei) Datei-zu-Datei in StackPilots Tresor übernehmen – z. B. am Umzugstag ein eigenes
// Mullvad-Gerät für das NAS, damit es nicht denselben Schlüssel wie der bisherige Server nutzt. Läuft im StackPilot-
// Container als Besitzer des Zustands; die Datei kommt über stdin und wird nie ausgegeben:
//   docker exec -i <container> node scripts/truenas/import-vpn-profile.mjs <Name> [--list] < at-vie-wg-001.conf
// Ausgabe: nur Profil-ID, Name, Server und ein Kurz-Fingerabdruck des Geräteschlüssels (sha256, 10 Zeichen).
// --remove-key <Fingerabdruck>  entfernt zusätzlich alle Profile mit diesem Geräteschlüssel (nicht das von qBittorrent).
// --list                        zeigt nur die Profile (ohne stdin).
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { importVpn, listVpnProfiles, removeVpnProfile } from "../../apps/server/vpn.js";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1] ?? ""; };
const list = args.includes("--list") && args.splice(args.indexOf("--list"), 1);
const removeKey = flag("--remove-key");
if (removeKey !== null && !/^[0-9a-f]{10}$/.test(removeKey)) throw Error("Fingerabdruck: 10 Hex-Zeichen.");
const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const current = new DeploymentEngine(store, vault).current();
const plan = current?.job?.status === "completed" ? current.plan : null;
const fp = (config) => createHash("sha256").update(/PrivateKey\s*=\s*(\S+)/.exec(config || "")?.[1] || "").digest("hex").slice(0, 10);
try {
  if (!list) {
    const name = args[0];
    if (!name) throw Error("Name fehlt (z. B. „Hexmax Wien“).");
    const added = importVpn(vault, readFileSync(0, "utf8"), name);
    console.log(`übernommen: ${added.id} | ${added.name} | ${added.endpoint.split(":")[0]} | Schlüssel ${fp(vault.get(`vpn-profile:${added.id}`).config)}`);
  }
  if (removeKey) {
    for (const p of listVpnProfiles(vault, plan)) {
      if (fp(vault.get(`vpn-profile:${p.id}`)?.config) !== removeKey) continue;
      removeVpnProfile(vault, plan, p.id);
      console.log(`entfernt: ${p.id} | ${p.name}`);
    }
  }
  for (const p of listVpnProfiles(vault, plan))
    console.log(`Profil ${p.id.slice(0, 8)} | ${p.name} | Schlüssel ${fp(vault.get(`vpn-profile:${p.id}`)?.config)}` +
      `${p.qbittorrent ? " | qBittorrent" : ""}${p.youtube ? " | YouTube möglich" : ""}`);
} finally {
  store.db.close();
}
