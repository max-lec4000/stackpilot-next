// VPN-App für TrueNAS/HexOS (Phase A2): Gluetun (Mullvad, WireGuard) + qBittorrent im Netz von Gluetun.
// Lehren aus der Machbarkeitsprobe P2 (Hexmax, 27.11.2026):
//  - Schlüssel und Adresse als Secret-Dateien (WIREGUARD_*_SECRETFILE), nie in der App-Konfiguration;
//  - Weboberflächen-Port innen = außen, sonst antwortet qBittorrent mit 401 (Host-/CSRF-Prüfung);
//  - beim Hochfahren des NAS gilt depends_on nicht: qBittorrent startete 0,6 s nach Gluetun. Deshalb
//    wartet ein Start-Skript auf tun0, und qBittorrent ist zusätzlich fest an tun0 gebunden;
//  - wird Gluetun allein neu erstellt, bleibt qBittorrent ohne Netz (sicher, kommt aber nicht zurück):
//    VpnWatchdog startet dann die ganze App neu.
import { catalog } from "../catalog.js";

export const VPN_APP = "sp-vpn";

/** Start-Skript für linuxserver-Abbilder (/custom-cont-init.d): erst weiter, wenn tun0 existiert. */
export const WAIT_FOR_TUNNEL = `#!/bin/sh
# StackPilot: qBittorrent erst starten, wenn der VPN-Tunnel (tun0 von Gluetun) da ist.
i=0
until ip link show tun0 >/dev/null 2>&1; do
  i=$((i+1)); [ $((i % 30)) -eq 0 ] && echo "StackPilot: warte auf VPN-Tunnel tun0 …"
  sleep 1
done
echo "StackPilot: VPN-Tunnel tun0 vorhanden."
`;

/**
 * Compose-Beschreibung der VPN-App.
 * dirs: { secrets, config, downloads, init, resolv } – absolute Host-Pfade unter /mnt/<pool>/…
 */
export function vpnCompose({ bind, webPort, dirs, uid = 568, gid = 568, cities = [], images = {} }) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(bind || "")) throw Error("VPN-App: feste Heimnetz-Adresse fehlt.");
  if (!Number.isInteger(webPort) || webPort < 1024 || webPort > 65535) throw Error("VPN-App: ungültiger Port.");
  for (const k of ["secrets", "config", "downloads", "init", "resolv"])
    if (typeof dirs?.[k] !== "string" || !dirs[k].startsWith("/mnt/")) throw Error(`VPN-App: Pfad ${k} fehlt.`);
  const gluetun = images.gluetun || catalog.services.Gluetun.image;
  const qbit = images.qbittorrent || catalog.services.qBittorrent.image;
  const noProxy = { HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "", http_proxy: "", https_proxy: "", all_proxy: "" };
  return {
    services: {
      gluetun: {
        image: gluetun,
        restart: "unless-stopped",
        cap_add: ["NET_ADMIN"],
        devices: ["/dev/net/tun:/dev/net/tun"],
        security_opt: ["no-new-privileges:true"],
        sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
        ports: [`${bind}:${webPort}:${webPort}`],
        volumes: [`${dirs.secrets}:/run/secrets:ro`],
        environment: {
          VPN_SERVICE_PROVIDER: "mullvad",
          VPN_TYPE: "wireguard",
          WIREGUARD_PRIVATE_KEY_SECRETFILE: "/run/secrets/wireguard_private_key",
          WIREGUARD_ADDRESSES_SECRETFILE: "/run/secrets/wireguard_addresses",
          ...(cities.length ? { SERVER_CITIES: cities.join(",") } : {}),
          WIREGUARD_IMPLEMENTATION: "userspace",
          FIREWALL: "on",
          FIREWALL_INPUT_PORTS: String(webPort),
          HTTP_CONTROL_SERVER_ADDRESS: "127.0.0.1:8000",
          UPDATER_PERIOD: "0",
          TZ: "Europe/Vienna",
          ...noProxy,
        },
        labels: { "io.stackpilot.managed": "true", "io.stackpilot.role": "vpn" },
      },
      qbittorrent: {
        image: qbit,
        restart: "unless-stopped",
        network_mode: "service:gluetun",
        depends_on: { gluetun: { condition: "service_healthy" } },
        environment: {
          PUID: String(uid), PGID: String(gid), UMASK: "002", TZ: "Europe/Vienna",
          WEBUI_PORT: String(webPort), TORRENTING_PORT: "6881", ...noProxy,
        },
        volumes: [
          `${dirs.config}:/config`,
          `${dirs.downloads}:/downloads`,
          `${dirs.resolv}:/etc/resolv.conf:ro`,
          `${dirs.init}:/custom-cont-init.d:ro`,
        ],
        labels: { "io.stackpilot.managed": "true", "io.stackpilot.role": "download" },
      },
    },
  };
}

export const RESOLV_CONF = "nameserver 127.0.0.1\noptions timeout:2 attempts:2\n";

/**
 * qBittorrent fest an tun0 binden (zweite Sicherung neben Gluetuns Firewall). Ändert nur die beiden
 * Schlüssel im Abschnitt [BitTorrent], lässt alles andere unverändert.
 */
export function bindQbittorrentToTunnel(text = "") {
  const want = { "Session\\Interface": "tun0", "Session\\InterfaceName": "tun0" };
  const lines = String(text) ? String(text).replace(/\n$/, "").split("\n") : [];
  let start = lines.findIndex((l) => l.trim() === "[BitTorrent]");
  if (start < 0) {
    if (lines.length && lines.at(-1) !== "") lines.push("");
    lines.push("[BitTorrent]");
    start = lines.length - 1;
  }
  let end = lines.findIndex((l, i) => i > start && /^\[.+\]$/.test(l.trim()));
  if (end < 0) end = lines.length;
  while (end - 1 > start && lines[end - 1].trim() === "") end--; // neue Zeilen vor die Leerzeile
  for (const [k, v] of Object.entries(want)) {
    const i = lines.findIndex((l, j) => j > start && j < end && l.startsWith(k + "="));
    if (i >= 0) lines[i] = `${k}=${v}`;
    else { lines.splice(end, 0, `${k}=${v}`); end++; }
  }
  let out = lines.join("\n");
  if (!out.endsWith("\n")) out += "\n";
  return out;
}

/**
 * Wächter: Ist Gluetun neu erstellt/gestartet worden, nachdem qBittorrent schon lief, hängt
 * qBittorrent im alten (toten) Netz. Entscheidung rein aus dem App-Status (Container-IDs/-Zustände).
 */
export function vpnNeedsRestart(prev, app) {
  if (!app || app.state !== "RUNNING") return { restart: false, seen: prev || null };
  const g = app.containers.find((c) => c.service === "gluetun");
  const q = app.containers.find((c) => c.service === "qbittorrent");
  const seen = { gluetun: g?.id || null, qbittorrent: q?.id || null };
  if (!prev || !g || !q) return { restart: false, seen };
  const restart = prev.gluetun && g.id !== prev.gluetun && q.id === prev.qbittorrent;
  return { restart: !!restart, seen };
}

export class VpnWatchdog {
  constructor(apps, { name = VPN_APP, log = () => {} } = {}) {
    this.apps = apps; this.name = name; this.log = log; this.seen = null;
  }
  async tick() {
    const app = await this.apps.get(this.name);
    const { restart, seen } = vpnNeedsRestart(this.seen, app);
    if (restart) {
      this.log("Gluetun wurde neu erstellt – VPN-App wird neu gestartet, damit qBittorrent wieder über den Tunnel läuft.");
      const fresh = await this.apps.restart(this.name);
      this.seen = vpnNeedsRestart(null, fresh).seen;
      return true;
    }
    this.seen = seen;
    return false;
  }
}
