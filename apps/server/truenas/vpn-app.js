import { pbkdf2Sync } from "node:crypto";
// VPN-App für TrueNAS/HexOS (Phase A2): Gluetun (Mullvad, WireGuard) + qBittorrent im Netz von Gluetun.
// Lehren aus der Machbarkeitsprobe P2 (Hexmax, 27.11.2026):
//  - WireGuard-Datei des Tresor-Profils als eingebundene Datei, nie in der App-Konfiguration;
//  - Weboberflächen-Port innen = außen, sonst antwortet qBittorrent mit 401 (Host-/CSRF-Prüfung);
//  - beim Hochfahren des NAS gilt depends_on nicht: qBittorrent startete 0,6 s nach Gluetun. Deshalb
//    wartet ein Start-Skript auf tun0, und qBittorrent ist zusätzlich fest an tun0 gebunden;
//  - wird Gluetun allein neu erstellt, bleibt qBittorrent ohne Netz (sicher, kommt aber nicht zurück):
//    VpnWatchdog startet dann die ganze App neu;
//  - ohne `docker exec` prüft ein kleiner Dienst im Tunnelnetz Mullvad-Ausgang und Ausfallsperre.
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
 * Compose-Beschreibung der VPN-App. Das VPN-Profil kommt wie bisher aus StackPilots Tresor
 * (WireGuard-Datei eines bestimmten Mullvad-Servers → Gluetun „custom“).
 * dirs: { secrets, config, downloads, init, resolv, probe } – absolute Host-Pfade unter /mnt/<pool>/…
 *   secrets: wg0.conf, auth.toml (Rolle für den Prüfdienst), control_key
 */
export function vpnCompose({ bind, webPort, probePort = webPort + 1, dirs, uid = 568, gid = 568, images = {} }) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(bind || "")) throw Error("VPN-App: feste Heimnetz-Adresse fehlt.");
  for (const p of [webPort, probePort])
    if (!Number.isInteger(p) || p < 1024 || p > 65535) throw Error("VPN-App: ungültiger Port.");
  if (webPort === probePort) throw Error("VPN-App: Prüfport muss sich vom Webport unterscheiden.");
  for (const k of ["secrets", "config", "downloads", "init", "resolv", "probe"])
    if (typeof dirs?.[k] !== "string" || !dirs[k].startsWith("/mnt/")) throw Error(`VPN-App: Pfad ${k} fehlt.`);
  const gluetun = images.gluetun || catalog.services.Gluetun.image;
  const qbit = images.qbittorrent || catalog.services.qBittorrent.image;
  const node = images.probe || catalog.services.ApiRelay.image;
  const noProxy = { HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "", http_proxy: "", https_proxy: "", all_proxy: "" };
  const labels = (role) => ({ "io.stackpilot.managed": "true", "io.stackpilot.role": role });
  return {
    services: {
      gluetun: {
        image: gluetun,
        restart: "unless-stopped",
        cap_add: ["NET_ADMIN"],
        devices: ["/dev/net/tun:/dev/net/tun"],
        security_opt: ["no-new-privileges:true"],
        sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
        ports: [`${bind}:${webPort}:${webPort}`, `127.0.0.1:${probePort}:${probePort}`],
        volumes: [
          `${dirs.secrets}/wg0.conf:/gluetun/wireguard/wg0.conf:ro`,
          `${dirs.secrets}/auth.toml:/gluetun/auth/config.toml:ro`,
        ],
        environment: {
          VPN_SERVICE_PROVIDER: "custom",
          VPN_TYPE: "wireguard",
          VPN_INTERFACE: "tun0",
          WIREGUARD_IMPLEMENTATION: "userspace",
          FIREWALL: "on",
          FIREWALL_INPUT_PORTS: `${webPort},${probePort}`,
          HTTP_CONTROL_SERVER_ADDRESS: "127.0.0.1:8000",
          UPDATER_PERIOD: "0",
          TZ: "Europe/Vienna",
          ...noProxy,
        },
        labels: labels("vpn"),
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
        labels: labels("download"),
      },
      "vpn-probe": {
        image: node,
        restart: "unless-stopped",
        network_mode: "service:gluetun",
        depends_on: { gluetun: { condition: "service_started" } },
        user: `${uid}:${gid}`,
        read_only: true,
        cap_drop: ["ALL"],
        security_opt: ["no-new-privileges:true"],
        command: ["node", "/stackpilot/vpn-probe.mjs"],
        environment: { PROBE_PORT: String(probePort), ...noProxy },
        volumes: [
          `${dirs.probe}:/stackpilot:ro`,
          `${dirs.secrets}/control_key:/run/stackpilot/control_key:ro`,
          `${dirs.resolv}:/etc/resolv.conf:ro`,
        ],
        labels: labels("vpn-probe"),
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
  return setIniValues(text, "BitTorrent", { "Session\\Interface": "tun0", "Session\\InterfaceName": "tun0" });
}

/**
 * Anmeldung der qBittorrent-Oberfläche auf StackPilots Zugangsdaten setzen (wie im Docker-Betrieb): sonst startet die
 * frische VPN-App mit einem Zufallspasswort und StackPilot kann qBittorrent nicht einrichten.
 */
export function qbittorrentLogin(text, { username, password, salt }) {
  if (!/^[\w.@-]{1,64}$/.test(username || "") || !password || !salt) throw Error("qBittorrent: Zugangsdaten unvollständig.");
  const s = Buffer.from(salt, "base64");
  const hash = pbkdf2Sync(password, s, 100000, 64, "sha512");
  // qBittorrent 5.x (Einstellungs-Migration 12) liest die Anmeldung aus [WebUI]; alte Schlüssel unter [Preferences] entfernen
  const legal = setIniValues(text, "LegalNotice", { Accepted: "true" });
  const old = setIniValues(legal, "Preferences", { "WebUI\\Username": null, "WebUI\\Password_PBKDF2": null });
  return setIniValues(old, "WebUI", {
    Username: username,
    Password_PBKDF2: `"@ByteArray(${s.toString("base64")}:${hash.toString("base64")})"`,
  });
}

/** Schlüssel in einem Abschnitt einer qBittorrent.conf setzen (null = entfernen); alles andere bleibt unverändert. */
export function setIniValues(text = "", section, want) {
  const lines = String(text) ? String(text).replace(/\n$/, "").split("\n") : [];
  let start = lines.findIndex((l) => l.trim() === `[${section}]`);
  if (start < 0 && Object.values(want).every((v) => v === null)) return String(text); // nichts zu entfernen
  if (start < 0) {
    if (lines.length && lines.at(-1) !== "") lines.push("");
    lines.push(`[${section}]`);
    start = lines.length - 1;
  }
  let end = lines.findIndex((l, i) => i > start && /^\[.+\]$/.test(l.trim()));
  if (end < 0) end = lines.length;
  while (end - 1 > start && lines[end - 1].trim() === "") end--; // neue Zeilen vor die Leerzeile
  for (const [k, v] of Object.entries(want)) {
    const i = lines.findIndex((l, j) => j > start && j < end && l.startsWith(k + "="));
    if (v === null) { if (i >= 0) { lines.splice(i, 1); end--; } continue; }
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
  constructor(apps, { name = VPN_APP, log = () => {}, now = () => Date.now(), retryMs = 10 * 60000 } = {}) {
    this.apps = apps; this.name = name; this.log = log; this.seen = null; this.now = now; this.retryMs = retryMs; this.lastStart = -Infinity;
  }
  async tick() {
    const app = await this.apps.get(this.name);
    // Nach einem NAS-Neustart kann ein Dienst im Netz von Gluetun (z. B. vpn-probe) fehlen → TrueNAS meldet CRASHED.
    // Dann die App starten (höchstens alle 10 Minuten, damit ein echter Fehler nicht in einer Schleife endet).
    if (app?.state === "CRASHED" && this.apps.start && this.now() - this.lastStart >= this.retryMs) {
      this.lastStart = this.now();
      this.log("VPN-App ist abgestürzt (z. B. nach einem NAS-Neustart) – wird neu gestartet.");
      const fresh = await this.apps.start(this.name);
      this.seen = vpnNeedsRestart(null, fresh).seen;
      return true;
    }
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
