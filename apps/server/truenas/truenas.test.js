import { test } from "node:test";
import assert from "node:assert/strict";
import { TrueNasClient, safeUrl } from "./client.js";
import { TrueNasApps, isManaged, summarize } from "./apps.js";
import { bindQbittorrentToTunnel, vpnNeedsRestart, VpnWatchdog, vpnCompose } from "./vpn-app.js";
import { passwdWithOperator, serveConfig, TailscaleLocalApi } from "./tailscale.js";
import { readArrConfig, discoverMediaApps } from "./hexos-apps.js";
import { policyFor, TrueNasPlatform } from "./platform.js";

// Schein-TrueNAS: beantwortet JSON-RPC wie /api/current
function fakeSocket(handlers, log = []) {
  return class {
    constructor(url) { this.url = url; setTimeout(() => this.onopen?.(), 0); }
    send(text) {
      const m = JSON.parse(text);
      log.push(m.method);
      const h = handlers[m.method];
      setTimeout(() => {
        if (!h) return this.onmessage?.({ data: JSON.stringify({ id: m.id, error: { data: { reason: "[EACCES] Not authorized" } } }) });
        try { this.onmessage?.({ data: JSON.stringify({ id: m.id, result: h(m.params) }) }); }
        catch (e) { this.onmessage?.({ data: JSON.stringify({ id: m.id, error: { data: { reason: e.message } } }) }); }
      }, 0);
    }
    close() { this.onclose?.(); }
  };
}

test("TrueNAS-Client: Schlüssel nur über Loopback oder TLS", () => {
  assert.equal(safeUrl("ws://127.0.0.1/api/current"), true);
  assert.equal(safeUrl("wss://192.0.2.10/api/current"), true);
  for (const u of ["ws://192.0.2.10/api/current", "ws://127.0.0.1/websocket", "http://127.0.0.1/api/current", "ws://u:p@127.0.0.1/api/current"])
    assert.equal(safeUrl(u), false, u);
  assert.throws(() => new TrueNasClient({ url: "ws://192.0.2.10/api/current", apiKey: () => "x" }), /unsicher/);
});

test("TrueNAS-Client: Anmeldung, Aufruf, Auftrag", async () => {
  let keyRead = 0;
  const WS = fakeSocket({
    "auth.login_with_api_key": ([k]) => k === "geheim",
    "app.query": () => [],
    "app.create": () => 7,
    "core.get_jobs": () => [{ id: 7, state: "SUCCESS", result: { ok: 1 } }],
  });
  const c = new TrueNasClient({ apiKey: () => { keyRead++; return "geheim"; }, WebSocket: WS });
  assert.deepEqual(await c.call("app.query"), []);
  assert.deepEqual(await c.job("app.create", [{}], { sleep: async () => {} }), { ok: 1 });
  assert.equal(keyRead, 1);
  await assert.rejects(c.call("user.query"), /Not authorized/);
  const bad = new TrueNasClient({ apiKey: () => "falsch", WebSocket: WS });
  await assert.rejects(bad.call("app.query"), /fehlgeschlagen/);
  const failing = new TrueNasClient({ apiKey: () => "geheim", WebSocket: fakeSocket({
    "auth.login_with_api_key": () => true, "app.delete": () => 9,
    "core.get_jobs": () => [{ id: 9, state: "FAILED", error: "kaputt\nTraceback" }] }) });
  await assert.rejects(failing.job("app.delete", [], { sleep: async () => {} }), /fehlgeschlagen: kaputt$/);
});

const roots = ["/mnt/fast/Applications/stackpilot", "/mnt/tank/Downloads"];
function fakeApps(initial = []) {
  const calls = [];
  const apps = new Map(initial.map((a) => [a.name, a]));
  const client = {
    async call(method, params) {
      calls.push(method);
      if (method === "app.query") {
        const f = params?.[0]?.[0];
        const list = [...apps.values()];
        return f ? list.filter((a) => a.name === f[2]) : list;
      }
      if (method === "docker.network.query") throw Error("EACCES");
      throw Error("unerwartet " + method);
    },
    async job(method, params) {
      calls.push(method);
      if (method === "app.create") apps.set(params[0].app_name, { name: params[0].app_name, state: "RUNNING", custom_app: true, config: { secret: "x" } });
      if (method === "app.delete") apps.delete(params[0]);
      return true;
    },
  };
  return { mgr: new TrueNasApps(client, (n) => policyFor(n, roots)), calls, apps };
}

test("TrueNAS-Apps: nur eigene Apps (sp-) anlegen/ändern/löschen, nur geprüfte Beschreibungen", async () => {
  const { mgr, calls } = fakeApps([{ name: "vaultwarden", state: "RUNNING", custom_app: true }]);
  const ok = { services: { a: { image: "busybox:1.36", volumes: ["/mnt/tank/Downloads/x:/x"] } } };
  await assert.rejects(mgr.create("vaultwarden2", ok), /nicht StackPilots/);
  await assert.rejects(mgr.create("sp-boese", { services: { a: { image: "busybox:1.36", privileged: true, volumes: ["/:/host"] } } }), /abgelehnt.*privileged/);
  assert.ok(!calls.includes("app.create"), "abgelehnte Beschreibung erreicht TrueNAS nicht");
  const created = await mgr.create("sp-test", ok);
  assert.equal(created.name, "sp-test");
  assert.equal("config" in created, false, "keine Konfiguration in der Zusammenfassung");
  await assert.rejects(mgr.remove("vaultwarden"), /gehört nicht StackPilot/);
  await assert.rejects(mgr.restart("vaultwarden"), /gehört nicht StackPilot/);
  await mgr.remove("sp-test");
  assert.equal(await mgr.get("sp-test"), null);
  assert.equal(isManaged("sp-"), false);
  assert.equal(isManaged("sp-vpn"), true);
});

test("TrueNAS-Apps: Zusammenfassung ohne Geheimnisse", () => {
  const s = summarize({
    name: "radarr", state: "RUNNING", config: { env: { API_KEY: "x" } },
    active_workloads: {
      used_ports: [{ container_port: 7878, protocol: "tcp", host_ports: [{ host_port: 30025, host_ip: "0.0.0.0" }] }],
      container_details: [{ service_name: "radarr", state: "running", id: "abc", volume_mounts: [] }],
      volumes: [{ source: "/mnt/fast/Applications/radarr/config", destination: "/config", type: "bind" }],
    },
  });
  assert.equal(JSON.stringify(s).includes("API_KEY"), false);
  assert.deepEqual(s.ports, [{ host: 30025, ip: "0.0.0.0", container: 7878, protocol: "tcp" }]);
  assert.deepEqual(discoverMediaApps([s]).radarr, { kind: "arr", state: "RUNNING", url: "http://127.0.0.1:30025", configDirs: ["/mnt/fast/Applications/radarr/config"],
    mounts: [{ source: "/mnt/fast/Applications/radarr/config", destination: "/config" }] });
});

test("VPN-App: Port innen = außen, Profil als Datei, Prüfdienst nur auf 127.0.0.1", () => {
  const c = vpnCompose({ bind: "192.0.2.10", webPort: 18180, dirs: {
    secrets: "/mnt/a/b/s", config: "/mnt/a/b/c", downloads: "/mnt/a/b/d", init: "/mnt/a/b/i", resolv: "/mnt/a/b/r", probe: "/mnt/a/b/p" } });
  assert.deepEqual(c.services.gluetun.ports, ["192.0.2.10:18180:18180", "127.0.0.1:18181:18181"]);
  assert.equal(c.services.qbittorrent.environment.WEBUI_PORT, "18180");
  assert.equal(c.services.gluetun.environment.FIREWALL_INPUT_PORTS, "18180,18181");
  assert.equal(c.services.gluetun.environment.VPN_SERVICE_PROVIDER, "custom");
  assert.ok(c.services.gluetun.volumes.includes("/mnt/a/b/s/wg0.conf:/gluetun/wireguard/wg0.conf:ro"));
  assert.equal(JSON.stringify(c).includes("PrivateKey"), false);
  assert.ok(c.services.qbittorrent.volumes.includes("/mnt/a/b/i:/custom-cont-init.d:ro"));
  assert.equal(c.services["vpn-probe"].network_mode, "service:gluetun");
  assert.deepEqual(c.services["vpn-probe"].cap_drop, ["ALL"]);
  assert.throws(() => vpnCompose({ bind: "0.0.0.0x", webPort: 18180, dirs: {} }), /Adresse/);
  assert.throws(() => vpnCompose({ bind: "192.0.2.10", webPort: 18180, probePort: 18180, dirs: {} }), /Prüfport/);
});

test("VPN-App: qBittorrent an tun0 binden, ohne den Rest zu ändern", () => {
  assert.equal(bindQbittorrentToTunnel(""), "[BitTorrent]\nSession\\Interface=tun0\nSession\\InterfaceName=tun0\n");
  const before = "[BitTorrent]\nSession\\Port=6881\nSession\\Interface=eth0\n\n[Preferences]\nWebUI\\Port=18180\n";
  const after = bindQbittorrentToTunnel(before);
  assert.equal(after, "[BitTorrent]\nSession\\Port=6881\nSession\\Interface=tun0\nSession\\InterfaceName=tun0\n\n[Preferences]\nWebUI\\Port=18180\n");
  assert.equal(bindQbittorrentToTunnel(after), after);
  assert.ok(bindQbittorrentToTunnel("[Preferences]\nA=1\n").includes("[Preferences]\nA=1\n\n[BitTorrent]\nSession\\Interface=tun0"));
});

test("VPN-Wächter: Neustart nur, wenn Gluetun allein neu ist", async () => {
  const app = (g, q, state = "RUNNING") => ({ state, containers: [{ service: "gluetun", id: g }, { service: "qbittorrent", id: q }] });
  let r = vpnNeedsRestart(null, app("g1", "q1"));
  assert.equal(r.restart, false);
  assert.equal(vpnNeedsRestart(r.seen, app("g1", "q1")).restart, false);
  assert.equal(vpnNeedsRestart(r.seen, app("g2", "q1")).restart, true);
  assert.equal(vpnNeedsRestart(r.seen, app("g2", "q2")).restart, false, "beide neu = App neu gestartet");
  assert.equal(vpnNeedsRestart(r.seen, app("g2", "q1", "STOPPED")).restart, false);
  const states = [app("g1", "q1"), app("g2", "q1")];
  let restarts = 0;
  const w = new VpnWatchdog({ get: async () => states.shift() || app("g3", "q3"), restart: async () => { restarts++; return app("g3", "q3"); } });
  assert.equal(await w.tick(), false);
  assert.equal(await w.tick(), true);
  assert.equal(await w.tick(), false);
  assert.equal(restarts, 1);
  // nach einem NAS-Neustart: App CRASHED (vpn-probe fehlt) → starten, aber nicht öfter als alle 10 Minuten
  let now = 0, starts = 0;
  const crashed = new VpnWatchdog({ get: async () => app("g4", "q4", "CRASHED"), restart: async () => {}, start: async () => { starts++; return app("g5", "q5"); } },
    { now: () => now });
  assert.equal(await crashed.tick(), true);
  assert.equal(await crashed.tick(), false, "nicht gleich noch einmal");
  now = 10 * 60000;
  assert.equal(await crashed.tick(), true);
  assert.equal(starts, 2);
});

test("Tailscale: Operator, Serve nur auf 127.0.0.1", async () => {
  const base = "root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534:nobody:/:/sbin/nologin\n";
  assert.ok(passwdWithOperator(base).endsWith("stackpilot:x:568:568:StackPilot:/nonexistent:/sbin/nologin\n"));
  assert.equal(passwdWithOperator(passwdWithOperator(base)), passwdWithOperator(base));
  assert.throws(() => passwdWithOperator("x:x:568:1::/:/bin/sh\n"), /vergeben/);
  assert.deepEqual(serveConfig("mediaserver.t.ts.net", [{ port: 443, target: "http://127.0.0.1:8096" }]), {
    TCP: { 443: { HTTPS: true } }, Web: { "mediaserver.t.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:8096" } } } } });
  assert.throws(() => serveConfig("x", [{ port: 443, target: "http://192.168.1.2:80" }]), /127\.0\.0\.1/);
  // LocalAPI: 403 → verständlicher Hinweis auf das Operator-Recht
  const fakeRequest = (opts, cb) => {
    const res = { statusCode: opts.method === "POST" ? 403 : 200, headers: { etag: "e1" }, on(ev, f) { if (ev === "data") f(opts.method === "GET" ? "null" : "denied"); if (ev === "end") f(); } };
    return { on() {}, write() {}, end() { cb(res); }, setTimeout() {} };
  };
  const api = new TailscaleLocalApi("/x.sock", fakeRequest);
  assert.deepEqual(await api.serve(), { config: {}, etag: "e1" });
  await assert.rejects(api.setServe({}, "e1"), /Operator/);
});

test("HexOS-Apps: ARR-Schlüssel und offene Anmeldung erkennen", () => {
  const xml = "<Config><BindAddress>*</BindAddress><ApiKey>0123456789abcdef0123456789ABCDEF</ApiKey><AuthenticationMethod>None</AuthenticationMethod><AuthenticationRequired>Enabled</AuthenticationRequired></Config>";
  const c = readArrConfig(xml);
  assert.equal(c.apiKey.length, 32);
  assert.equal(c.authentication.open, true);
  assert.equal(readArrConfig(xml.replace("None", "Forms")).authentication.open, false);
  assert.throws(() => readArrConfig("<Config></Config>"), /Schlüssel/);
});

test("Betriebsart: ohne STACKPILOT_PLATFORM=truenas bleibt alles beim Alten", async () => {
  const p = new TrueNasPlatform({ env: {} });
  assert.deepEqual(await p.status(), { platform: "native", truenas: false });
  p.start(); assert.equal(p.timer, null);
  const t = new TrueNasPlatform({
    env: { STACKPILOT_PLATFORM: "truenas", STACKPILOT_DATA_ROOTS: "/mnt/fast/Applications/stackpilot,/mnt/tank" },
    readKey: () => "geheim",
    WebSocket: fakeSocket({ "auth.login_with_api_key": () => true, "app.query": () => [{ name: "jellyfin", state: "RUNNING", active_workloads: { used_ports: [{ container_port: 8096, protocol: "tcp", host_ports: [{ host_port: 30013 }] }] } }] }),
    tailscale: { status: async () => ({ hostname: "mediaserver", online: true }) },
  });
  const s = await t.status();
  assert.equal(s.connected, true);
  assert.deepEqual(s.roots, [{ path: "/mnt/fast/Applications/stackpilot", allowed: true }, { path: "/mnt/tank", allowed: false }]);
  assert.equal(s.mediaApps.jellyfin.url, "http://127.0.0.1:30013");
  assert.equal(JSON.stringify(s).includes("geheim"), false);
  t.stop();
});
