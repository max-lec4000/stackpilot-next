// Zustandsformat beim Start prüfen. Bisher hat das Update-Skript vor dem Einspielen verglichen; kommt ein Update über
// HexOS/TrueNAS (neues Abbild), muss die neue Version selbst prüfen, ob sie den vorhandenen Zustand versteht:
//  - gleich: weiter;  - fehlt (frischer Zustand): Format eintragen;
//  - älter: Umstellungen (migrations[n] hebt n → n+1) nach einer Kopie der Datenbank ausführen;
//  - neuer (Rückkehr zu einer älteren Version): NICHT starten – sonst würde ein älteres Programm neuere Daten verändern.
import { readFileSync, writeFileSync, renameSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export const CODE_SCHEMA = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).stackpilotStateSchema;
const FILE = "state-schema.json";

export function checkStateSchema(directory, { code = CODE_SCHEMA, migrations = {}, now = () => new Date().toISOString() } = {}) {
  if (!Number.isInteger(code) || code < 1) throw Error("Ungültiges Zustandsformat im Programm.");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, FILE);
  const write = (schema) => {
    const tmp = file + ".tmp";
    writeFileSync(tmp, JSON.stringify({ schema, updatedAt: now() }) + "\n", { mode: 0o600 });
    renameSync(tmp, file);
  };
  if (!existsSync(file)) { write(code); return { status: "recorded", schema: code }; }
  const stored = JSON.parse(readFileSync(file, "utf8")).schema;
  if (!Number.isInteger(stored) || stored < 1) throw Error(`Zustandsformat unlesbar (${FILE}).`);
  if (stored === code) return { status: "ok", schema: code };
  if (stored > code)
    throw Object.assign(Error(`Der Zustand stammt von einer neueren StackPilot-Version (Format ${stored}, diese Version kennt ${code}). ` +
      "StackPilot startet nicht, damit nichts beschädigt wird. Wieder die neuere Version einspielen oder einen Schnappschuss von vor dem Update zurückspielen."), { code: "SCHEMA_NEWER" });
  for (let v = stored; v < code; v++)
    if (typeof migrations[v] !== "function") throw Error(`Keine Umstellung des Zustandsformats von ${v} auf ${v + 1} vorhanden.`);
  const db = path.join(directory, "state.sqlite");
  if (existsSync(db)) copyFileSync(db, path.join(directory, `state.sqlite.vor-format-${code}`));
  for (let v = stored; v < code; v++) { migrations[v](directory); write(v + 1); }
  return { status: "migrated", from: stored, schema: code };
}
