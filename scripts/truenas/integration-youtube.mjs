// Integrationstest YouTube-Ausweg (TrueNAS) – NUR auf einem Test-TrueNAS. Prüft die Kette Couchdeck → StackPilots Weiterleiter →
// Prüfdienst (vpn-probe-Programm) → YouTube mit GENAU EINEM Abruf (generate_204), damit kein Bot-Schutz ausgelöst wird.
// Der Prüfdienst läuft dafür als eigener Testcontainer (ohne VPN): PROBE_PORT und KEY_FILE angeben.
//   PROBE_PORT=18299 KEY_FILE=/pfad/control_key node scripts/truenas/integration-youtube.mjs
import http from "node:http";
import tls from "node:tls";
import { readFileSync, mkdtempSync, readFileSync as read } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { YouTubeVpnRelay } from "../../apps/server/youtube-vpn.js";

let failed = false;
const out = (ok, name, info = "") => { failed ||= !ok; console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`); };
const connect = (port, target, token, extra = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: target,
    headers: { "Proxy-Authorization": "Basic " + Buffer.from("couchdeck:" + token).toString("base64"), ...extra } });
  req.once("connect", (res, sock) => resolve({ status: res.statusCode, sock }));
  req.once("response", (res) => resolve({ status: res.statusCode }));
  req.once("error", reject);
  req.end();
});
try {
  const wp = execFileSync(process.env.STACKPILOT_WIREPROXY || "/usr/local/bin/wireproxy", ["--version"], { encoding: "utf8" }).trim();
  out(/1\.1\.3/.test(wp), "wireproxy im Abbild", wp);
  const key = readFileSync(process.env.KEY_FILE, "utf8").trim();
  const probePort = Number(process.env.PROBE_PORT);
  // Prüfdienst direkt: ohne Schlüssel und für fremde Ziele abgelehnt
  out((await connect(probePort, "www.youtube.com:443", "x", { "X-StackPilot-Key": "falsch" })).status === 403, "Prüfdienst: falscher Schlüssel → 403");
  out((await connect(probePort, "example.com:443", "x", { "X-StackPilot-Key": key })).status === 403, "Prüfdienst: fremdes Ziel → 403");
  const store = new Map([["truenas:vpn-settings", { profileId: "p", probePort }], ["vpn-profile:p", { controlKey: key }]]);
  const hub = { engine: { vault: { get: (k) => store.get(k), ensure: (k, f) => (store.has(k) ? store.get(k) : (store.set(k, f()), store.get(k))) },
    current: () => ({ job: { status: "completed" }, plan: { platform: "truenas", spec: { vpn: true } } }) } };
  const linkDir = mkdtempSync(path.join(tmpdir(), "sp-it-yt-"));
  const relay = new YouTubeVpnRelay(hub, { linkDir, port: 0, tunnel: null });
  relay.start();
  await new Promise((r) => setTimeout(r, 200));
  const port = relay.server.address().port;
  out(await relay.publish(), "Übergabe youtube-vpn.json", JSON.parse(read(path.join(linkDir, "youtube-vpn.json"), "utf8")).proxy);
  out((await connect(port, "example.com:443", relay.token())).status === 403, "Weiterleiter: fremdes Ziel → 403");
  const c = await connect(port, "www.youtube.com:443", relay.token());
  out(c.status === 200, "Weiterleiter → Prüfdienst → www.youtube.com:443");
  const code = await new Promise((resolve, reject) => {
    const t = tls.connect({ socket: c.sock, servername: "www.youtube.com" }, () => t.write("GET /generate_204 HTTP/1.1\r\nHost: www.youtube.com\r\nConnection: close\r\n\r\n"));
    let buf = ""; t.on("data", (d) => { buf += d; }); t.on("end", () => resolve(/^HTTP\/1\.1 (\d+)/.exec(buf)?.[1])); t.on("error", reject);
  });
  out(code === "204", "TLS zu YouTube durch die Kette (ein Abruf)", `HTTP ${code}`);
  relay.stop();
} catch (e) {
  out(false, "YouTube-Ausweg", e.message);
}
process.exitCode = failed ? 1 : 0;
