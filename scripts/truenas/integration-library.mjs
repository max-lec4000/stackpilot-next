// Integrationstest Bestand umstellen (Umzug, Phase A2) – NUR auf einem Test-TrueNAS. Erwartet Katalog-Radarr/-Sonarr
// mit /movies bzw. /shows und /downloads, deren Datenbank vom bisherigen Server übernommen wurde (migrate-app-data.sh),
// Medien am neuen Ort, Konfig-Ordner lesend und Medienordner unter demselben Pfad in StackPilot eingebunden.
//   SP_IT_DOWNLOADS=/mnt/<pool>/…/Downloads node scripts/truenas/integration-library.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { discoverMediaApps, discoverStorage, readArrConfig } from "../../apps/server/truenas/hexos-apps.js";
import { Services } from "../../apps/server/service-api.js";

const platform = new TrueNasPlatform();
let failed = false;
const out = (ok, name, info = "") => { failed ||= !ok; console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`); };
try {
  const media = discoverMediaApps(await platform.apps().list());
  const { storage, problems } = discoverStorage(media, process.env.SP_IT_DOWNLOADS);
  out(!problems.length, "Speicherorte", problems.join("; ") || `Filme ${storage.movies}, Serien ${storage.tv}`);
  const names = ["Radarr", "Sonarr"].filter((n) => media[n.toLowerCase()]);
  const vault = new Map();
  for (const n of names) {
    const cfg = media[n.toLowerCase()].mounts.find((m) => m.destination === "/config").source;
    vault.set(`deployment:it:${n.toLowerCase()}`, { username: "it", apiKey: readArrConfig(await readFile(path.join(cfg, "config.xml"), "utf8")).apiKey });
  }
  const plan = { id: "it", rootId: "it", platform: "truenas", hostAddress: "127.0.0.1", storage,
    spec: { selected: names, vpn: true, username: "it" },
    ports: Object.fromEntries(names.map((n) => [n, Number(new URL(media[n.toLowerCase()].url).port)])) };
  const s = new Services(plan, { get: (k) => vault.get(k), set: (k, v) => vault.set(k, v), ensure: (k, f) => vault.get(k) ?? f() });
  const list = { Radarr: "/movie", Sonarr: "/series" };
  const files = (n, i) => (n === "Radarr" ? (i.hasFile ? 1 : 0) : i.statistics?.episodeFileCount || 0);
  const before = {};
  for (const n of names) {
    const rows = await s.arr(n, list[n]);
    before[n] = { ids: rows.map((r) => r.id).sort(), files: rows.reduce((a, r) => a + files(n, r), 0), old: rows.filter((r) => r.path.startsWith("/data/")).length,
      monitored: rows.filter((r) => r.monitored).length, profiles: rows.map((r) => r.qualityProfileId).join() };
    out(before[n].old > 0, `${n}: Bestand übernommen, noch alte Pfade`, `${rows.length} Einträge, ${before[n].files} Dateien`);
  }
  await s.alignMediaPaths();
  out(true, "Umgestellt", JSON.stringify(s.mediaReport));
  for (const n of names) {
    const rows = await s.arr(n, list[n]);
    const root = n === "Radarr" ? "/movies" : "/shows";
    const ok = rows.every((r) => r.path.startsWith(root + "/")) && JSON.stringify(rows.map((r) => r.id).sort()) === JSON.stringify(before[n].ids);
    out(ok, `${n}: alle Einträge unter ${root}, gleiche IDs`);
    out(rows.reduce((a, r) => a + files(n, r), 0) === before[n].files, `${n}: Dateien weiter erkannt`, `${before[n].files}`);
    out(rows.filter((r) => r.monitored).length === before[n].monitored && rows.map((r) => r.qualityProfileId).join() === before[n].profiles, `${n}: Überwachung und Profile unverändert`);
    const roots = (await s.arr(n, "/rootfolder")).map((r) => r.path.replace(/\/+$/, ""));
    out(roots.includes(root) && !roots.some((r) => r.startsWith("/data/")), `${n}: Medienordner`, roots.join(", "));
  }
  const report = s.mediaReport;
  await s.alignMediaPaths();
  out(report.length > 0 && s.mediaReport.length === 0, "Zweiter Lauf ändert nichts");
} catch (e) {
  out(false, "Bestand umstellen", e.message);
} finally {
  platform.stop();
}
process.exitCode = failed ? 1 : 0;
