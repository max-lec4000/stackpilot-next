// Betriebsart „truenas“ (Phase A2): StackPilot läuft als Custom App auf TrueNAS/HexOS, ohne Docker-Socket
// und ohne Root-Hilfe. Einstellungen kommen aus der App-Beschreibung (Umgebung + eingebundene Dateien):
//   STACKPILOT_PLATFORM=truenas
//   STACKPILOT_TRUENAS_URL        (Standard ws://127.0.0.1/api/current; StackPilot läuft im Host-Netz)
//   STACKPILOT_TRUENAS_KEY_FILE   (Standard /run/secrets/truenas_api_key; Schlüssel mit APPS_READ/APPS_WRITE)
//   STACKPILOT_DATA_ROOTS         erlaubte Datenordner, kommagetrennt (/mnt/<pool>/…)
//   STACKPILOT_TAILSCALE_SOCKET   (Standard /run/tailscale-sp/tailscaled.sock)
import { readFileSync } from "node:fs";
import { TrueNasClient } from "./client.js";
import { TrueNasApps } from "./apps.js";
import { rootAllowed } from "./compose-policy.js";
import { discoverMediaApps } from "./hexos-apps.js";
import { TailscaleLocalApi, TAILSCALE_APP } from "./tailscale.js";
import { VPN_APP, VpnWatchdog } from "./vpn-app.js";

export const isTrueNas = (env = process.env) => env.STACKPILOT_PLATFORM === "truenas";

export function dataRoots(env = process.env) {
  return String(env.STACKPILOT_DATA_ROOTS || "").split(",").map((x) => x.trim()).filter(Boolean);
}

/** App-Name der Couchdeck-App (Bildschirm am NAS, nach dem Muster der HexOS-Kodi-App). */
export const COUCHDECK_APP = "sp-couchdeck";

/** Rechte je eigener App: Host-Netz nur für Tailscale/Couchdeck, VPN-Rechte nur für Gluetun, Bildschirm nur für Couchdeck. */
export const MEDIA_APP = "sp-media";
export const BACKCHANNEL_APP = "sp-backchannel";
export const IDENTITY_INGRESS = "ix-sp-identity_ingress";

export function policyFor(name, roots, { jellyfinNetwork = null } = {}) {
  return {
    // Jellyfin-Schutz und Rückkanal hängen (wie auf dem bisherigen Server) im Netz von Jellyfin
    externalNetworks: [MEDIA_APP, BACKCHANNEL_APP].includes(name) && jellyfinNetwork
      ? [jellyfinNetwork, ...(name === BACKCHANNEL_APP ? [IDENTITY_INGRESS] : [])] : [],
    roots,
    hostNetwork: name === TAILSCALE_APP ? ["tailscale"] : name === COUCHDECK_APP ? ["couchdeck"] : [],
    vpn: name === VPN_APP ? ["gluetun"] : [],
    gpu: [],
    display: name === COUCHDECK_APP ? ["couchdeck"] : [],
  };
}

export class TrueNasPlatform {
  constructor({ env = process.env, readKey, WebSocket, tailscale, log = console.log } = {}) {
    this.env = env;
    this.enabled = isTrueNas(env);
    this.roots = dataRoots(env);
    this.log = log;
    const keyFile = env.STACKPILOT_TRUENAS_KEY_FILE || "/run/secrets/truenas_api_key";
    this.readKey = readKey || (() => readFileSync(keyFile, "utf8").trim());
    this.WebSocket = WebSocket;
    this.tailscale = tailscale || new TailscaleLocalApi(env.STACKPILOT_TAILSCALE_SOCKET || "/run/tailscale-sp/tailscaled.sock");
    this.client = null;
    this.manager = null;
    this.timer = null;
  }

  #connect() {
    if (!this.client) {
      this.client = new TrueNasClient({ url: this.env.STACKPILOT_TRUENAS_URL || undefined, apiKey: this.readKey, WebSocket: this.WebSocket });
      this.manager = new TrueNasApps(this.client, async (name) => policyFor(name, this.roots, {
        jellyfinNetwork: [MEDIA_APP, BACKCHANNEL_APP].includes(name) ? await this.#jellyfinNetwork() : null,
      }));
    }
    return this.manager;
  }

  async #jellyfinNetwork() {
    const app = (await this.manager.list()).find((a) => a.name === "jellyfin" && !a.managed);
    return app?.networks?.find((n) => /^ix-jellyfin_/.test(n)) || null;
  }

  /** App-Verwaltung (eigene Apps nur mit Präfix sp-). */
  apps() {
    return this.#connect();
  }

  /** Status für die Oberfläche – ohne Schlüssel und ohne Konfiguration fremder Apps. */
  async status() {
    if (!this.enabled) return { platform: "native", truenas: false };
    const out = {
      platform: "truenas", truenas: true,
      roots: this.roots.map((r) => ({ path: r, allowed: rootAllowed(r) })),
      connected: false, error: null, apps: [], mediaApps: {}, tailscale: null,
    };
    try {
      const apps = await this.#connect().list();
      out.connected = true;
      out.apps = apps.map(({ name, state, managed, custom, version, upgradeAvailable, ports }) => ({ name, state, managed, custom, version, upgradeAvailable, ports }));
      out.mediaApps = Object.fromEntries(Object.entries(discoverMediaApps(apps)).map(([k, v]) => [k, { kind: v.kind, state: v.state, url: v.url }]));
    } catch (e) {
      out.error = e.message;
    }
    try {
      out.tailscale = { ...(await this.tailscale.status()), app: TAILSCALE_APP };
    } catch (e) {
      out.tailscale = { error: e.message, app: TAILSCALE_APP };
    }
    return out;
  }

  /** Hintergrund: VPN-Wächter (Gluetun neu → App neu starten). */
  start(intervalMs = 60000) {
    if (!this.enabled || this.timer) return;
    const watchdog = new VpnWatchdog({ get: (n) => this.#connect().get(n), restart: (n) => this.#connect().restart(n),
      start: (n) => this.#connect().start(n) }, { log: this.log });
    this.timer = setInterval(() => watchdog.tick().catch(() => {}), intervalMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; this.client?.close(); }
}
