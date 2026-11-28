// Neuer Tailnet-Name für die Anmeldung (Phase A2, Etappe 6) – z. B. vom bisherigen Server auf das eigene
// Tailscale-Gerät von StackPilot auf dem NAS (Max: „hexmedia“). Betrifft:
//   Authentik      Gateway-Konfiguration, Blueprint (Redirect-URIs), Basis-Adresse
//   Jellyfin-Schutz  Gateway-Konfiguration (server_name)
//   Rückkanal      Gateway-Konfiguration, Netz-Alias, Zertifikat für den neuen Namen
//   Jellyfin-SSO   OidEndpoint des Plugins
//   Serve          443 → Jellyfin-Schutz, 8443 → Anmeldung (nur Tailnet; Funnel bleibt unverändert)
// Der Name kommt ausschließlich vom eigenen Tailscale-Gerät (kein freier Text).
import { readFile, writeFile, rename as mv } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";

const sha = (t) => createHash("sha256").update(t).digest("hex");
export const TAILNET_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9-]+)*\.ts\.net$/;

async function atomic(file, text, mode = 0o600) {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, text, { mode, flag: "wx" });
  await mv(tmp, file);
}

/** Alten Namen in einer Datei ersetzen; liefert den neuen Inhalt (oder null, wenn der alte nicht vorkam). */
export async function replaceInFile(file, oldName, newName) {
  const before = await readFile(file, "utf8");
  if (!before.includes(oldName)) return null;
  const after = before.split(oldName).join(newName);
  await atomic(file, after);
  return after;
}

/** Serve-Routen des eigenen Geräts für Jellyfin-Schutz und Anmeldung. */
export function renameServeRoutes(gatewayPort, protectedPort) {
  return [{ port: 443, target: `http://127.0.0.1:${protectedPort}` }, { port: 8443, target: `http://127.0.0.1:${gatewayPort}` }];
}

/**
 * Identitäts-Einträge auf den neuen Namen umschreiben (Dateien + Hashes + Einträge).
 * Liefert die geänderten Einträge; schreibt sie noch NICHT in den Tresor.
 */
export async function renameIdentityFiles({ identity, protection, backchannel, newName }) {
  if (!TAILNET_NAME.test(newName)) throw Error("Ungültiger Tailnet-Name.");
  const oldName = identity.input.hostname;
  if (oldName === newName) return { changed: false };
  const id = { ...identity, input: { ...identity.input, hostname: newName }, hashes: { ...identity.hashes } };
  for (const name of ["config/public-login.conf", "blueprints/stackpilot.yaml"]) {
    const after = await replaceInFile(path.join(identity.directory, name), oldName, newName);
    if (after !== null && name in id.hashes) id.hashes[name] = sha(after);
  }
  let prot = protection;
  if (protection?.directory) {
    await replaceInFile(path.join(protection.directory, "nginx.conf"), oldName, newName);
    prot = { ...protection, hostname: newName };
  }
  let bc = backchannel;
  if (backchannel?.directory) bc = { ...backchannel, hostname: newName, hashes: { ...backchannel.hashes } };
  return { changed: true, oldName, identity: id, protection: prot, backchannel: bc };
}

/** Rückkanal-Dateien für den neuen Namen: Konfiguration und Zertifikat (Hashes aktualisiert). */
export async function writeBackchannelFiles(bc, { conf, cert, key }) {
  const files = { "nginx.conf": conf, "tls/cert.pem": cert, "tls/key.pem": key };
  const hashes = { ...bc.hashes };
  for (const [name, text] of Object.entries(files)) {
    await atomic(path.join(bc.directory, name), text);
    hashes[name] = sha(text);
  }
  return { ...bc, hashes };
}
