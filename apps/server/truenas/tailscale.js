// Eigene Tailscale-Instanz für StackPilot auf TrueNAS/HexOS (Phase A2, Probe P4).
// Die Tailscale-App von HexOS/TrueNAS gibt ihren Socket nicht frei (Pfad /var/run/tailscale ist im
// Chart reserviert) und gehört HexOS (dort z. B. Vaultwarden auf 8443). StackPilot betreibt deshalb
// ein eigenes Tailscale-Gerät: eigene Serve-Ports (443/8443), eigener Funnel, HexOS bleibt unberührt.
// StackPilot (uid 568) darf Serve nur schreiben, wenn es als Operator eingetragen ist.
import http from "node:http";

export const TAILSCALE_APP = "sp-tailscale";
export const TAILSCALE_IMAGE =
  "ghcr.io/tailscale/tailscale:v1.104.7@sha256:72c1e19e0aedca96b8533bbb0b4368564410ff20b17e53b804eb6c1f04a31be4";
export const OPERATOR = "stackpilot";

export function tailscaleCompose({ hostname, dirs, image = TAILSCALE_IMAGE }) {
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname || "")) throw Error("Tailscale: ungültiger Gerätename.");
  for (const k of ["state", "socket", "passwd"])
    if (typeof dirs?.[k] !== "string" || !dirs[k].startsWith("/mnt/")) throw Error(`Tailscale: Pfad ${k} fehlt.`);
  const sock = "/var/run/tailscale/tailscaled.sock";
  return {
    services: {
      tailscale: {
        image,
        restart: "unless-stopped",
        network_mode: "host",
        environment: {
          TS_HOSTNAME: hostname,
          TS_USERSPACE: "true",
          TS_STATE_DIR: "/var/lib/tailscale",
          TS_SOCKET: sock,
          TS_AUTH_ONCE: "true",
          TS_ACCEPT_DNS: "false",
          TS_TAILSCALED_EXTRA_ARGS: "--port=0",
          TS_EXTRA_ARGS: `--operator=${OPERATOR}`,
          // StackPilot (568) darf Zertifikate für dieses Gerät abrufen (Rückkanal mit gültigem Zertifikat)
          TS_PERMIT_CERT_UID: "568",
          TZ: "Europe/Vienna",
        },
        volumes: [
          `${dirs.state}:/var/lib/tailscale`,
          `${dirs.socket}:/var/run/tailscale`,
          `${dirs.passwd}:/etc/passwd:ro`,
        ],
        healthcheck: { test: ["CMD", "tailscale", `--socket=${sock}`, "status"], interval: "30s", timeout: "10s", retries: 3 },
        labels: { "io.stackpilot.managed": "true", "io.stackpilot.role": "tailscale" },
      },
    },
  };
}

/** /etc/passwd des Tailscale-Abbilds um den Operator (uid/gid von StackPilot) ergänzen. */
export function passwdWithOperator(base, uid = 568, gid = 568) {
  const lines = String(base).split("\n").filter((l) => l && !l.startsWith(`${OPERATOR}:`));
  if (lines.some((l) => l.split(":")[2] === String(uid))) throw Error(`uid ${uid} ist im Tailscale-Abbild schon vergeben.`);
  lines.push(`${OPERATOR}:x:${uid}:${gid}:StackPilot:/nonexistent:/sbin/nologin`);
  return lines.join("\n") + "\n";
}

/** Tailscale LocalAPI über den Unix-Socket (nur Status und Serve-Konfiguration). */
export class TailscaleLocalApi {
  constructor(socketPath, request = http.request) {
    this.socketPath = socketPath; this.request = request;
  }
  #send(method, path, body, headers = {}, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = this.request({
        socketPath: this.socketPath, method, path, host: "local-tailscaled.sock",
        headers: { "Sec-Tailscale": "localapi", ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...headers },
      }, (res) => {
        let t = "";
        res.on("data", (c) => (t += c));
        res.on("end", () => resolve({ status: res.statusCode, text: t, etag: res.headers?.etag }));
      });
      req.setTimeout?.(timeout, () => req.destroy(Error("Tailscale antwortet nicht.")));
      req.on("error", (e) => reject(Error(`Tailscale nicht erreichbar: ${e.message}`)));
      if (data) req.write(data);
      req.end();
    });
  }
  /** Zertifikat + Schlüssel für den eigenen Tailnet-Namen (TS_PERMIT_CERT_UID erlaubt das StackPilot). */
  async certPair(domain) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net$/.test(domain)) throw Error("Ungültiger Tailnet-Name.");
    // Erster Abruf holt das Zertifikat bei Let's Encrypt (dns-01 über Tailscale) – dauert oft 30 s und mehr
    const r = await this.#send("GET", `/localapi/v0/cert/${domain}?type=pair`, undefined, {}, 180000);
    if (r.status !== 200) throw Error(r.status === 403 ? "Tailscale verweigert den Zertifikatsabruf (TS_PERMIT_CERT_UID)." : `Zertifikat: ${r.status}`);
    const key = r.text.match(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----\n?/)?.[0];
    const cert = r.text.replace(key || "", "").trim() + "\n";
    if (!key || !/BEGIN CERTIFICATE/.test(cert)) throw Error("Zertifikat unvollständig.");
    return { cert, key };
  }

  async status() {
    const r = await this.#send("GET", "/localapi/v0/status");
    if (r.status !== 200) throw Error(`Tailscale-Status: ${r.status}`);
    const s = JSON.parse(r.text);
    return {
      backendState: s.BackendState,
      hostname: s.Self?.HostName || null,
      dnsName: (s.Self?.DNSName || "").replace(/\.$/, "") || null,
      online: !!s.Self?.Online,
      ips: s.Self?.TailscaleIPs || [],
      // Anmeldelink, solange das Gerät noch nicht im Tailnet ist (kein Geheimnis: nur der Besitzer kann ihn bestätigen)
      authUrl: s.BackendState === "NeedsLogin" ? s.AuthURL || null : null,
    };
  }
  async serve() {
    const r = await this.#send("GET", "/localapi/v0/serve-config");
    if (r.status !== 200) throw Error(`Serve lesen: ${r.status}`);
    return { config: JSON.parse(r.text || "null") || {}, etag: r.etag };
  }
  async setServe(config, etag) {
    const r = await this.#send("POST", "/localapi/v0/serve-config", config, etag ? { "If-Match": etag } : {});
    if (r.status === 403) throw Error("Tailscale verweigert Serve: StackPilot ist nicht als Operator eingetragen (tailscale set --operator=stackpilot).");
    if (r.status === 412) throw Error("Serve wurde zwischenzeitlich geändert – bitte erneut versuchen.");
    if (r.status !== 200) throw Error(`Serve setzen: ${r.status} ${r.text.slice(0, 200)}`);
  }
}

/** Serve-Konfiguration für Proxy-Routen „Port → lokale Adresse“ (nur Tailnet, kein Funnel). */
export function serveConfig(dnsName, routes) {
  const cfg = { TCP: {}, Web: {} };
  for (const { port, target } of routes) {
    if (![443, 8443, 10000].includes(port) && !(port >= 1024 && port <= 65535)) throw Error(`Serve-Port ${port} ungültig.`);
    if (!/^http:\/\/127\.0\.0\.1:\d{2,5}(\/.*)?$/.test(target)) throw Error(`Serve-Ziel ${target} nur auf 127.0.0.1 erlaubt.`);
    cfg.TCP[String(port)] = { HTTPS: true };
    cfg.Web[`${dnsName}:${port}`] = { Handlers: { "/": { Proxy: target } } };
  }
  return cfg;
}
