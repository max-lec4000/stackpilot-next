// Generalprobe Umzug: Kennzahlen für den Vorher/Nachher-Vergleich (bisheriger Server ↔ NAS). Gibt nur Zahlen aus –
// keine Namen, Schlüssel oder Adressen. Läuft auf dem bisherigen Server (Docker) und im StackPilot-Container auf TrueNAS:
//   STACKPILOT_STATE_DIR=… node scripts/truenas/generalprobe-counts.mjs
import { createHash } from "node:crypto";
import { StateStore } from "../../apps/server/state.js";
import { Vault } from "../../apps/server/vault.js";
import { DeploymentEngine } from "../../apps/server/installer.js";
import { Services } from "../../apps/server/service-api.js";

const store = new StateStore(process.env.STACKPILOT_STATE_DIR);
const vault = new Vault(store);
const engine = new DeploymentEngine(store, vault);
const plan = engine.current().plan;
const s = new Services(plan, vault, plan.platform === "truenas" ? null : await engine.relay(plan));
const sel = (n) => plan.spec.selected.includes(n);
const out = { platform: plan.platform || "docker" };
const safe = async (name, fn) => { try { await fn(); } catch (e) { out[name] = "Fehler: " + String(e.message).slice(0, 80); } };
await safe("jellyfin", async () => {
  if (!sel("Jellyfin")) return;
  const c = s.credentials("Jellyfin");
  const auth = 'MediaBrowser Client="StackPilot", Device="Generalprobe", DeviceId="stackpilot-generalprobe", Version="0.1.0"';
  const login = await s.request("Jellyfin", "/Users/AuthenticateByName", { method: "POST", headers: { Authorization: auth }, body: { Username: c.username, Pw: c.password } });
  const headers = { Authorization: `${auth}, Token="${login.AccessToken}"` };
  const users = await s.request("Jellyfin", "/Users", { headers });
  if (process.env.GP_MARK_PLAYED === "1") {
    // Vorbereitung auf dem bisherigen Server: Filme für das Verwaltungskonto als gesehen markieren (Gesehen-Stand prüfen)
    const me = await s.request("Jellyfin", "/Users/Me", { headers });
    const movies = await s.request("Jellyfin", "/Items?Recursive=true&IncludeItemTypes=Movie", { headers });
    for (const m of movies.Items || []) await s.request("Jellyfin", `/Users/${me.Id}/PlayedItems/${m.Id}`, { method: "POST", headers });
  }
  const items = await s.request("Jellyfin", "/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Limit=0", { headers });
  let played = 0;
  for (const u of users) played += (await s.request("Jellyfin", `/Users/${u.Id}/Items?Recursive=true&Filters=IsPlayed&IncludeItemTypes=Movie,Episode&Limit=0`, { headers })).TotalRecordCount;
  const server = await s.request("Jellyfin", "/System/Info/Public");
  const libs = await s.request("Jellyfin", "/Library/VirtualFolders", { headers });
  out.jellyfin = { konten: users.length, eintraege: items.TotalRecordCount, gesehen: played, bibliotheken: libs.length,
    server: createHash("sha256").update(server.Id).digest("hex").slice(0, 8) };
  await s.request("Jellyfin", "/Sessions/Logout", { method: "POST", headers }).catch(() => {});
});
await safe("radarr", async () => {
  if (!sel("Radarr")) return;
  const m = await s.arr("Radarr", "/movie");
  out.radarr = { filme: m.length, mitDatei: m.filter((x) => x.hasFile).length, ueberwacht: m.filter((x) => x.monitored).length,
    ids: createHash("sha256").update(m.map((x) => x.id).sort().join()).digest("hex").slice(0, 8), profile: (await s.arr("Radarr", "/qualityprofile")).length };
});
await safe("sonarr", async () => {
  if (!sel("Sonarr")) return;
  const x = await s.arr("Sonarr", "/series");
  out.sonarr = { serien: x.length, folgenDateien: x.reduce((a, r) => a + (r.statistics?.episodeFileCount || 0), 0),
    ids: createHash("sha256").update(x.map((r) => r.id).sort().join()).digest("hex").slice(0, 8) };
});
await safe("prowlarr", async () => {
  if (!sel("Prowlarr")) return;
  out.prowlarr = { indexer: (await s.arr("Prowlarr", "/indexer")).length, anwendungen: (await s.arr("Prowlarr", "/applications")).length };
});
await safe("seerr", async () => {
  if (!sel("Seerr")) return;
  out.seerr = { anfragen: (await s.additional.seerr("/request?take=1")).pageInfo?.results ?? null,
    konten: (await s.additional.seerr("/user?take=1")).pageInfo?.results ?? null };
});
out.tresor = { vpnProfile: vault.names("vpn-profile:").length };
console.log(JSON.stringify(out));
store.db.close();
