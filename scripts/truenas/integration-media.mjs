// Integrationstest Medienpfade nach HexOS-Schema (Phase A2, Etappe 7) – NUR auf einem Test-TrueNAS.
// Erwartet eine Katalog-Radarr-App mit /movies und /downloads (wie HexOS sie einbindet), deren config.xml
// lesend und die beiden Ordner unter demselben Pfad in StackPilot eingebunden sind.
//   SP_IT_DOWNLOADS=/mnt/<pool>/…/Downloads node scripts/truenas/integration-media.mjs
// Legt in Radarr den Medienordner /movies und kurz eine Pfadzuordnung an und entfernt beides wieder.
import { readFile, mkdir, writeFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { discoverMediaApps, discoverStorage, readArrConfig } from "../../apps/server/truenas/hexos-apps.js";
import { Services } from "../../apps/server/service-api.js";
import { hostPath, recycleBin } from "../../apps/server/media-paths.js";
import { StorageOverview } from "../../apps/server/storage-overview.js";

const out = (ok, name, info = "") => console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
const downloads = process.env.SP_IT_DOWNLOADS;
if (!downloads) throw Error("SP_IT_DOWNLOADS fehlt.");
const platform = new TrueNasPlatform();
let failed = false, s = null, createdRoot = false;
const check = (ok, name, info) => { failed ||= !ok; out(ok, name, info); };
try {
  const media = discoverMediaApps(await platform.apps().list());
  const { storage, problems } = discoverStorage(media, downloads);
  check(!problems.length && !!storage.movies && storage.views.Radarr === "/downloads", "Speicherorte aus den App-Einbindungen",
    `Filme ${storage.movies}, Radarr sieht Downloads als ${storage.views.Radarr}${problems.length ? " – " + problems.join("; ") : ""}`);
  const radarr = media.radarr;
  const apiKey = readArrConfig(await readFile(path.join(radarr.mounts.find((m) => m.destination === "/config").source, "config.xml"), "utf8")).apiKey;
  const vault = new Map([["deployment:it:radarr", { username: "it", apiKey }]]);
  const plan = { id: "it", rootId: "it", platform: "truenas", hostAddress: "127.0.0.1", storage: { ...storage, views: { Radarr: "/movies" } } /* abweichende Sicht; Radarr verlangt einen vorhandenen Ordner */,
    spec: { selected: ["Radarr", "qBittorrent"], vpn: true, username: "it" }, ports: { Radarr: Number(new URL(radarr.url).port), qBittorrent: 18180 } };
  s = new Services(plan, { get: (k) => vault.get(k), set: (k, v) => vault.set(k, v), ensure: (k, f) => vault.get(k) ?? f() });
  s.qbit = async (route) => (route === "/app/preferences" ? { save_path: "/downloads/stackpilot/complete", temp_path: "/downloads/stackpilot/incomplete", temp_path_enabled: true }
    : route === "/torrents/categories" ? Object.fromEntries(["tv", "movies", "music"].map((f) => [`stackpilot-${f}`, { savePath: "/downloads/stackpilot/complete/" + f }])) : "");
  createdRoot = !(await s.arr("Radarr", "/rootfolder")).some((r) => r.path === "/movies");
  await s.alignMediaPaths();
  const root = (await s.arr("Radarr", "/rootfolder")).find((r) => r.path === "/movies");
  check(!!root && root.accessible !== false, "Radarr: Medienordner /movies angelegt und erreichbar");
  const mapping = (await s.arr("Radarr", "/remotepathmapping")).find((r) => r.host === "127.0.0.1" && r.remotePath === "/downloads/");
  check(mapping?.localPath === "/movies/", "Radarr: Pfadzuordnung bei abweichender Sicht", mapping ? `${mapping.remotePath} → ${mapping.localPath}` : "fehlt");
  await s.alignMediaPaths();
  const mappings = (await s.arr("Radarr", "/remotepathmapping")).filter((r) => r.host === "127.0.0.1");
  check(mappings.length === 1 && (await s.arr("Radarr", "/rootfolder")).filter((r) => r.path === "/movies").length === 1, "Zweiter Lauf ändert nichts");
  // StackPilot sieht die Bibliothek unter dem NAS-Pfad (Papierkorb-Ordner anlegen und wieder entfernen)
  const bin = hostPath(plan, recycleBin(plan, "Radarr"));
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "probe.txt"), "x");
  check((await stat(path.join(storage.movies, ".stackpilot-papierkorb/probe.txt"))).size === 1, "Papierkorb im Bibliotheks-Dataset", bin);
  await rm(bin, { recursive: true, force: true });
  const disks = await new StorageOverview(null).poolDisks(plan);
  check(disks.length >= 1 && disks.every((d) => d.free > 0 && d.total >= d.free), "Belegung je Pool",
    disks.map((d) => `${d.pool}: ${d.labels.join("+")}`).join(", "));
} catch (e) {
  failed = true;
  out(false, "Medienpfade", e.message);
} finally {
  // Aufräumen in Radarr (Pfadzuordnung des Tests, Medienordner nur wenn vom Test angelegt)
  try {
    for (const m of (await s?.arr("Radarr", "/remotepathmapping")) || []) if (m.host === "127.0.0.1") await s.arr("Radarr", "/remotepathmapping/" + m.id, { method: "DELETE" });
    const root = ((await s?.arr("Radarr", "/rootfolder")) || []).find((r) => r.path === "/movies");
    if (createdRoot && root) await s.arr("Radarr", "/rootfolder/" + root.id, { method: "DELETE" });
  } catch (e) { out(false, "Aufräumen", e.message); }
  platform.stop();
}
process.exitCode = failed ? 1 : 0;
