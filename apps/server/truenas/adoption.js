// HexOS-Übernahme (Phase A2, Etappe 3): StackPilot schreibt seinen Plan (z. B. den aus der Sicherung des
// bisherigen Servers) auf die von HexOS installierten Apps um und spricht sie danach direkt an (Host-Netz,
// 127.0.0.1:<Host-Port>) – ohne eigene Container und ohne API-Brücke.
//  - Adressen/Ports kommen aus app.query (nur Zusammenfassung, nie Konfiguration fremder Apps).
//  - API-Schlüssel der ARR-Apps kommen aus deren config.xml (lesend eingebunden, wie HexOS es macht).
//  - Zugangsdaten bleiben unter demselben Tresor-Namen (rootId des bisherigen Plans): Jellyfin-Schlüssel,
//    Benutzer und Passwörter aus der Sicherung gelten weiter; nur ARR-Schlüssel werden ersetzt.
import { randomUUID } from "node:crypto";
import os from "node:os";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { catalog } from "../catalog.js";
import { readArrConfig, readBazarrKey, discoverMediaApps, discoverStorage } from "./hexos-apps.js";
import { serviceCredentialKey } from "../provision-files.js";
import { VPN_APP } from "./vpn-app.js";

/** HexOS-App-Name → StackPilot-Katalogname */
export const HEXOS_TO_CATALOG = {
  jellyfin: "Jellyfin", radarr: "Radarr", sonarr: "Sonarr", prowlarr: "Prowlarr",
  lidarr: "Lidarr", bazarr: "Bazarr", seerr: "Seerr", streamystats: "Streamystats",
};
const ARR = new Set(["Radarr", "Sonarr", "Prowlarr", "Lidarr"]);
const catalogNames = new Set(Object.keys(catalog.services));

/**
 * Was ist übernehmbar? readText(hostPfad) liest Dateien aus lesend eingebundenen App-Ordnern.
 * Ergebnis ohne Schlüssel (die bleiben in `keys`, nur für applyAdoption).
 */
export async function discoverAdoption(appSummaries, { readText = (p) => readFile(p, "utf8"), vpnSettings = null } = {}) {
  const media = discoverMediaApps(appSummaries);
  const services = {};
  const keys = {};
  const problems = [];
  for (const [hexName, m] of Object.entries(media)) {
    const name = HEXOS_TO_CATALOG[hexName];
    if (!name || !m.url) { problems.push(`${hexName}: keine Web-Adresse gefunden`); continue; }
    const entry = { app: hexName, state: m.state, port: Number(new URL(m.url).port), keyFound: null, authOpen: null };
    if (ARR.has(name)) {
      entry.keyFound = false;
      for (const dir of m.configDirs) {
        try {
          const c = readArrConfig(await readText(path.join(dir, "config.xml")));
          keys[name] = c.apiKey;
          entry.keyFound = true;
          entry.authOpen = c.authentication.open;
          break;
        } catch {}
      }
      if (!entry.keyFound) problems.push(`${hexName}: config.xml nicht lesbar – App-Ordner lesend in StackPilot einbinden`);
    }
    if (name === "Bazarr") {
      // Bazarr behält beim Umzug den API-Schlüssel von HexOS (migrate-app-data.sh) – aus config.yaml lesen
      entry.keyFound = false;
      for (const dir of m.configDirs) {
        try { keys.Bazarr = readBazarrKey(await readText(path.join(dir, "config", "config.yaml"))); entry.keyFound = true; break; } catch {}
      }
      if (!entry.keyFound) problems.push(`${hexName}: config/config.yaml nicht lesbar – App-Ordner lesend in StackPilot einbinden`);
    }
    if (name === "Seerr") {
      // Seerrs API-Schlüssel (settings.json) – für die Anmeldung von StackPilot nach dem Umzug
      entry.keyFound = false;
      for (const dir of m.configDirs) {
        try {
          const k = JSON.parse(await readText(path.join(dir, "settings.json")))?.main?.apiKey;
          if (typeof k === "string" && k.length >= 20) { keys.SeerrApi = k; entry.keyFound = true; break; }
        } catch {}
      }
      if (!entry.keyFound) problems.push(`${hexName}: settings.json nicht lesbar – App-Ordner lesend in StackPilot einbinden`);
    }
    services[name] = entry;
  }
  // Speicherorte nach HexOS-Schema (Bibliotheks-Datasets, Download-Ordner, Sicht der ARR-Apps darauf)
  const st = discoverStorage(media, vpnSettings?.downloads);
  problems.push(...st.problems);
  const vpn = appSummaries.find((a) => a.name === VPN_APP);
  if (vpn && vpnSettings) services.qBittorrent = { app: VPN_APP, state: vpn.state, port: vpnSettings.webPort, keyFound: null, authOpen: null };
  return { services, keys, problems, storage: st.storage };
}

/**
 * Neuer Plan aus dem bisherigen: gleiche Auswahl/Zugangsdaten (rootId), Ports und Adressen der HexOS-Apps.
 * Dienste der bisherigen Auswahl, die es auf HexOS nicht gibt, werden gemeldet (nicht still entfernt).
 */
export function adoptedPlan(previous, adoption, { hostAddress, now = new Date().toISOString(), id = randomUUID(), uid = process.getuid(), gid = process.getgid(), host = os.hostname() }) {
  if (!previous?.spec?.selected) throw Error("Kein bisheriger Plan zum Übernehmen.");
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(hostAddress || "")) throw Error("Heimnetz-Adresse des NAS fehlt.");
  const selected = previous.spec.selected.filter((n) => adoption.services[n]);
  const missing = previous.spec.selected.filter((n) => !adoption.services[n]);
  const ports = Object.fromEntries(selected.map((n) => [n, adoption.services[n].port]));
  const plan = {
    ...previous,
    id,
    rootId: previous.rootId || previous.id,
    adoptedFrom: previous.adoptedFrom || previous.id,
    adoptedAt: now,
    platform: "truenas",
    hostAddress,
    // Plan gehört jetzt StackPilot auf TrueNAS (Prüfungen vergleichen Benutzer und Rechner)
    uid, gid, host,
    catalogVersion: catalog.version,
    spec: { ...previous.spec, selected },
    ports,
    apps: Object.fromEntries(selected.map((n) => [n, adoption.services[n].app])),
    storage: adoption.storage || {},
  };
  for (const k of ["vpnTransition", "basePlanId", "testPlatform"]) delete plan[k];
  return { plan, missing };
}

/** ARR-Schlüssel der HexOS-Apps in den Tresor übernehmen (Benutzer/Passwort bleiben). */
export function applyAdoptionKeys(vault, plan, keys) {
  const changed = [];
  if (keys.SeerrApi && vault.get("truenas:seerr-api-key") !== keys.SeerrApi) { vault.set("truenas:seerr-api-key", keys.SeerrApi); changed.push("Seerr"); }
  for (const [name, apiKey] of Object.entries(keys)) {
    if (!catalogNames.has(name)) continue;
    if (!plan.spec.selected.includes(name)) continue;
    const key = serviceCredentialKey(plan, name);
    const current = vault.get(key) || {};
    if (current.apiKey !== apiKey) {
      vault.set(key, { ...current, username: current.username || plan.spec.username, apiKey });
      changed.push(name);
    }
  }
  return changed;
}

/** Plan als abgeschlossenen Einsatz speichern, damit alle Bereiche ihn als aktuellen Plan sehen. */
export function saveAdoptedPlan(store, plan) {
  store.savePlan(plan);
  const op = {
    id: randomUUID(), planId: plan.id, kind: "deployment", status: "completed",
    createdAt: plan.adoptedAt, steps: [{ id: "adopt", label: "HexOS-Apps übernommen", status: "completed" }],
  };
  store.createOperation(op);
  store.saveOperation(op);
  return op;
}
