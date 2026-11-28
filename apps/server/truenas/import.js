// Umzug per Gesamtsicherung in die TrueNAS-Betriebsart (Phase A2, Etappe 4 / A4).
// Die Gesamtsicherung des bisherigen Servers enthält StackPilots kompletten Zustand (Tresor samt
// Hauptschlüssel, Plan, Zuschauer, Authentik-Daten unter identity-secrets/) und die App-Daten.
// Ablauf:
//   1. importArchive: Archiv prüfen, in einen neuen Ordner unter StackPilots App-Ordner entpacken,
//      Vormerkung schreiben, StackPilot beendet sich (TrueNAS startet die App neu).
//   2. applyPendingImport (beim Start, bevor der Zustand geöffnet wird): bisherigen Zustand zur Seite
//      legen (vorher-import-…), Zustand aus der Sicherung einsetzen, Pfade auf diesen Server umschreiben.
// Nur für einen frischen StackPilot (kein abgeschlossener Plan) – ein bestehender wird nie überschrieben.
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, cpSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";
import { verifyStackArchive, restoreStackArchive } from "../stack-archive.js";
import { StateStore } from "../state.js";
import { Vault } from "../vault.js";
import { rootAllowed } from "./compose-policy.js";

export const MARKER = ".stackpilot-import.json";
const userFacing = (m) => Object.assign(Error(m), { userFacing: true });
const stamp = (d) => d.toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
const inside = (p, roots) => roots.some((r) => p === r || p.startsWith(r + "/"));

export async function importArchive({ archive, passphrase, roots, appRoot, stateDir, current, now = new Date(),
  verify = verifyStackArchive, restore = restoreStackArchive }) {
  if (current?.job?.status === "completed") throw userFacing("Dieser StackPilot ist schon eingerichtet – eine Übernahme überschreibt nie einen bestehenden Stand.");
  if (typeof archive !== "string" || !archive.endsWith(".spstack") || !rootAllowed(path.dirname(archive)) || !inside(archive, roots))
    throw userFacing("Sicherungsdatei muss in einem freigegebenen Datenordner liegen (…/*.spstack).");
  if (typeof passphrase !== "string" || passphrase.length < 8) throw userFacing("Passwort der Sicherung fehlt.");
  const checked = await verify({ archive, passphrase });
  if (checked.state !== "verified") throw userFacing("Sicherung ließ sich nicht prüfen (Passwort falsch oder Datei beschädigt).");
  const staging = path.join(appRoot, `import-${stamp(now)}`);
  if (existsSync(staging)) throw userFacing("Übernahme läuft schon – bitte kurz warten.");
  const result = await restore({ archive, destination: staging, passphrase });
  if (!existsSync(path.join(staging, "state", "state.sqlite")) || !existsSync(path.join(staging, "state", "master.key")))
    throw userFacing("Sicherung enthält keinen vollständigen StackPilot-Zustand.");
  writeFileSync(path.join(stateDir, MARKER), JSON.stringify({ staging, archive: path.basename(archive), at: now.toISOString() }), { mode: 0o600 });
  return { staging, restartRequired: true, entries: result?.manifest?.entries ?? null };
}

/** Beim Start, vor dem Öffnen des Zustands. Synchron, damit niemand dazwischen auf den Zustand zugreift. */
export function applyPendingImport(stateDir, { now = new Date(), log = () => {} } = {}) {
  const marker = path.join(stateDir, MARKER);
  if (!existsSync(marker)) return null;
  const { staging } = JSON.parse(readFileSync(marker, "utf8"));
  const source = path.join(staging, "state");
  if (!existsSync(path.join(source, "state.sqlite"))) { unlinkSync(marker); throw Error("Vorgemerkte Übernahme unvollständig – abgebrochen."); }
  const aside = path.join(stateDir, `vorher-import-${stamp(now)}`);
  mkdirSync(aside, { mode: 0o700 });
  for (const name of readdirSync(stateDir)) {
    if (name === MARKER || name.startsWith("vorher-import-")) continue;
    renameSync(path.join(stateDir, name), path.join(aside, name));
  }
  for (const name of readdirSync(source)) cpSync(path.join(source, name), path.join(stateDir, name), { recursive: true, preserveTimestamps: true });
  // Pfade des bisherigen Servers auf diesen umschreiben (Tresor ist mit dem übernommenen Hauptschlüssel lesbar)
  const store = new StateStore(stateDir);
  const vault = new Vault(store);
  const rewritten = [];
  for (const name of vault.names("identity-preparation:")) {
    const record = vault.get(name);
    if (record?.id && record.directory) {
      const local = path.join(stateDir, "identity-secrets", record.id);
      if (record.directory !== local) { vault.set(name, { ...record, directory: local, previousDirectory: record.directory }); rewritten.push(name); }
    }
  }
  store.db.close();
  unlinkSync(marker);
  log(`StackPilot-Zustand aus der Sicherung übernommen (bisheriger Zustand: ${aside}).`);
  return { aside, staging, rewritten };
}

/** Entpackten Übernahme-Ordner wieder entfernen (nach erfolgreicher Übernahme der App-Daten). */
export function removeStaging(staging, appRoot) {
  if (!staging.startsWith(appRoot + "/import-")) throw Error("Kein Übernahme-Ordner.");
  rmSync(staging, { recursive: true, force: true });
}
