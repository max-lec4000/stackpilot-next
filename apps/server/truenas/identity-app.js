// Identitäts-App (Authentik + Datenbank + Anmelde-Gateway) in der TrueNAS-Betriebsart (Phase A2, Etappe 4).
// Die Dateien liegen wie bisher unter StackPilots Zustand (identity-secrets/<id>/: config, blueprints,
// secrets, data, media, database). Die gespeicherte Compose-Beschreibung nutzt relative Pfade und die
// Benutzer-ID des bisherigen Servers; für TrueNAS werden daraus absolute Host-Pfade und die ID von
// StackPilot (568) – sonst bleibt alles gleich (gleiche Abbilder, gleiche Härtung, internes Netz).
import { readFile } from "node:fs/promises";
import path from "node:path";

export const IDENTITY_APP = "sp-identity";

/**
 * @param {object} compose   gespeicherte compose.json
 * @param {string} hostDir   Host-Pfad von identity-secrets/<id> (z. B. /mnt/fast/Applications/stackpilot/state/identity-secrets/<id>)
 */
export function identityAppCompose(compose, { hostDir, uid = 568, gid = 568 }) {
  if (!compose?.services) throw Error("Identitäts-Beschreibung fehlt.");
  if (typeof hostDir !== "string" || !hostDir.startsWith("/mnt/")) throw Error("Host-Pfad der Identitätsdaten fehlt.");
  const abs = (v) => {
    const [src, ...rest] = String(v).split(":");
    if (!src.startsWith("./")) return v;
    return [path.posix.join(hostDir, src.slice(2)), ...rest].join(":");
  };
  // TrueNAS gibt App-Netzen zusätzlich IPv6 (fdd0:…). Authentik vertraut X-Forwarded-Proto nur von der IPv4 des Gateways
  // (172.30.248.10) – liefe die Verbindung über IPv6, meldete Authentik „http://…“ als Aussteller und Jellyfins SSO bricht ab.
  const out = { services: {}, networks: ipv4Only(compose.networks) };
  for (const [name, svc] of Object.entries(compose.services)) {
    const s = structuredClone(svc);
    if (s.user) s.user = `${uid}:${gid}`;
    if (s.volumes) s.volumes = s.volumes.map(abs);
    if (s.tmpfs) s.tmpfs = s.tmpfs.map((t) => t.replace(/uid=\d+/, `uid=${uid}`).replace(/gid=\d+/, `gid=${gid}`));
    out.services[name] = s;
  }
  return out;
}

/** Eigene (nicht externe) Netze ohne IPv6 anlegen – wie bisher unter Docker. */
export function ipv4Only(networks = {}) {
  return Object.fromEntries(Object.entries(networks || {}).map(([k, n]) => [k, n?.external ? n : { ...(n || {}), enable_ipv6: false }]));
}

/** Ports des Gateways (Anmeldung, Verwaltung) aus der Beschreibung – beide nur auf 127.0.0.1. */
export function identityPorts(compose) {
  const ports = compose?.services?.gateway?.ports || [];
  const parse = (p) => Number(String(p).split(":")[1]);
  return { gateway: parse(ports[0]), admin: parse(ports[1]) };
}

export async function readIdentityCompose(directory) {
  return JSON.parse(await readFile(path.join(directory, "compose.json"), "utf8"));
}

/**
 * Allgemein: gespeicherte Beschreibung eines Zusatzdienstes (Jellyfin-Schutz, Rückkanal) für TrueNAS
 * umschreiben. Pfade unter StackPilots Zustand (im Container `stateDir`) → Host-Pfad (`stateHost`),
 * relative Pfade → `hostDir`, externe Netze über `networks` (alter Name → Netz auf TrueNAS), Benutzer 568.
 */
export function managedStackCompose(compose, { stateDir, stateHost, hostDir = null, networks = {}, uid = 568, gid = 568 }) {
  if (!compose?.services) throw Error("Beschreibung fehlt.");
  if (typeof stateHost !== "string" || !stateHost.startsWith("/mnt/")) throw Error("Host-Pfad des Zustands fehlt.");
  const mapSource = (src) => {
    if (src.startsWith("./")) {
      if (!hostDir) throw Error("Relativer Pfad ohne Host-Ordner.");
      return path.posix.join(hostDir, src.slice(2));
    }
    if (src === stateDir || src.startsWith(stateDir + "/")) return stateHost + src.slice(stateDir.length);
    return src;
  };
  const out = { services: {}, networks: {} };
  for (const [name, svc] of Object.entries(compose.services)) {
    const s = structuredClone(svc);
    if (s.user) s.user = `${uid}:${gid}`;
    if (s.volumes) s.volumes = s.volumes.map((v) => { const [src, ...rest] = String(v).split(":"); return [mapSource(src), ...rest].join(":"); });
    if (s.tmpfs) s.tmpfs = s.tmpfs.map((t) => t.replace(/uid=\d+/, `uid=${uid}`).replace(/gid=\d+/, `gid=${gid}`));
    out.services[name] = s;
  }
  for (const [key, n] of Object.entries(compose.networks || {})) {
    if (n?.external) {
      const target = networks[n.name];
      if (!target) throw Error(`Kein TrueNAS-Netz für ${n.name}.`);
      out.networks[key] = { external: true, name: target };
    } else out.networks[key] = { ...(n || {}), enable_ipv6: false };
  }
  return out;
}
