import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pbkdf2Sync } from "node:crypto";
import { TrueNasSetup } from "./setup.js";
import { TrueNasApps } from "./apps.js";
import { policyFor } from "./platform.js";

const ROOT = "/mnt/fast/Applications/stackpilot";
const PROFILE_ID = "11111111-2222-3333-4444-555555555555";
const KEY = "A".repeat(43) + "=";
const profile = {
  config: `[Interface]\nPrivateKey = ${KEY}\nAddress = 10.1.2.3/32\n[Peer]\nPublicKey = ${KEY}\nEndpoint = 185.1.2.3:51820\nAllowedIPs = 0.0.0.0/0\nPersistentKeepalive = 25\n`,
  endpoint: "185.1.2.3:51820", address: "10.1.2.3/32", name: "Mullvad Test", controlKey: "steuer-schluessel",
};

function world() {
  const tmp = mkdtempSync(path.join(tmpdir(), "sp-truenas-setup-"));
  const local = (p) => path.join(tmp, p);
  const store = new Map([[`vpn-profile:${PROFILE_ID}`, profile]]);
  const vault = { get: (n) => store.get(n), set: (n, v) => store.set(n, v), names: (pre) => [...store.keys()].filter((k) => k.startsWith(pre)),
    ensure: (n, f) => (store.has(n) ? store.get(n) : (store.set(n, f()), store.get(n))) };
  const created = [];
  const apps = new Map();
  const client = {
    async call(method, params) {
      if (method === "app.query") { const f = params?.[0]?.[0]; return f ? [...apps.values()].filter((a) => a.name === f[2]) : [...apps.values()]; }
      throw Error("EACCES");
    },
    async job(method, params) {
      if (method === "app.create") { created.push(params[0]); apps.set(params[0].app_name, { name: params[0].app_name, state: "RUNNING", custom_app: true }); }
      if (method === "app.update") created.push({ update: params[0], ...params[1] });
      return true;
    },
  };
  const roots = [ROOT, "/mnt/tank/Downloads"];
  const manager = new TrueNasApps(client, (n) => policyFor(n, roots));
  const platform = { enabled: true, roots, apps: () => manager };
  return { tmp, local, vault, store, created, setupArgs: { platform, vault: () => vault, local },
    setup: (fetch) => new TrueNasSetup({ platform, vault: () => vault, local, fetch }) };
}

test("Einrichtung VPN: Dateien aus dem Tresor, App geprüft angelegt, Schlüssel nie in der App-Beschreibung", async () => {
  const w = world();
  try {
    // vorhandene qBittorrent-Einstellung bleibt, Bindung kommt dazu
    const q = w.local(`${ROOT}/vpn/config/qBittorrent/qBittorrent.conf`);
    mkdirSync(path.dirname(q), { recursive: true });
    writeFileSync(q, "[Preferences]\nWebUI\\Port=18180\n");
    const app = await w.setup().ensureVpn({ profileId: PROFILE_ID, bind: "192.0.2.10", downloads: "/mnt/tank/Downloads/stackpilot" });
    assert.equal(app.name, "sp-vpn");
    const sent = JSON.stringify(w.created);
    assert.equal(sent.includes(KEY), false, "WireGuard-Schlüssel nicht in TrueNAS");
    assert.equal(sent.includes("steuer-schluessel"), false, "Prüfschlüssel nicht in TrueNAS");
    const sec = (f) => w.local(`${ROOT}/vpn/secrets/${f}`);
    assert.equal(readFileSync(sec("wg0.conf"), "utf8"), profile.config);
    assert.equal(statSync(sec("wg0.conf")).mode & 0o777, 0o600);
    assert.equal(statSync(sec("control_key")).mode & 0o777, 0o600);
    assert.match(readFileSync(sec("auth.toml"), "utf8"), /apikey = "steuer-schluessel"/);
    assert.equal(statSync(w.local(`${ROOT}/vpn/init/10-stackpilot-wait-tunnel`)).mode & 0o777, 0o755);
    assert.match(readFileSync(w.local(`${ROOT}/vpn/probe/vpn-probe.mjs`), "utf8"), /am\.i\.mullvad\.net/);
    const qconf = readFileSync(q, "utf8");
    assert.ok(qconf.includes("WebUI\\Port=18180") && qconf.includes("Session\\Interface=tun0"));
    assert.deepEqual(w.store.get("truenas:vpn-settings"), { profileId: PROFILE_ID, bind: "192.0.2.10", webPort: 18180, probePort: 18181, downloads: "/mnt/tank/Downloads/stackpilot" });
    // zweites Mal: Aktualisieren statt Anlegen
    await w.setup().ensureVpn({ profileId: PROFILE_ID, bind: "192.0.2.10", downloads: "/mnt/tank/Downloads/stackpilot" });
    assert.equal(w.created.at(-1).update, "sp-vpn");
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("Einrichtung VPN: ungültige Eingaben", async () => {
  const w = world();
  try {
    const s = w.setup();
    await assert.rejects(s.ensureVpn({ profileId: "x", bind: "192.0.2.10", downloads: "/mnt/tank/Downloads/a" }), /Unbekanntes/);
    await assert.rejects(s.ensureVpn({ profileId: PROFILE_ID, bind: "192.0.2.10", downloads: "/mnt/tank/Movies" }), /Download-Ordner/);
    await assert.rejects(s.ensureVpn({ profileId: PROFILE_ID, bind: "192.0.2.10", downloads: "/etc" }), /Download-Ordner/);
    await assert.rejects(s.ensureVpn({ profileId: PROFILE_ID, bind: "kaputt", downloads: "/mnt/tank/Downloads/a" }), /Adresse/);
    assert.equal(w.created.length, 0);
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("VPN-Prüfung über den Prüfdienst (127.0.0.1, mit Schlüssel)", async () => {
  const w = world();
  try {
    await assert.rejects(w.setup().checkVpn("identity"), /noch nicht eingerichtet/);
    w.store.set("truenas:vpn-settings", { profileId: PROFILE_ID, probePort: 18181 });
    const calls = [];
    const fetch = async (url, o) => { calls.push([url, o.headers["X-StackPilot-Key"]]); return { ok: true, status: 200, json: async () => (url.endsWith("isolation") ? { passed: false, error: "egress-leak" } : { passed: true }) }; };
    assert.deepEqual(await w.setup(fetch).checkVpn("identity"), { action: "identity", passed: true, reason: null });
    assert.deepEqual(await w.setup(fetch).checkVpn("isolation"), { action: "isolation", passed: false, reason: "egress-leak" });
    assert.deepEqual(calls[0], ["http://127.0.0.1:18181/identity", "steuer-schluessel"]);
    const down = async () => { throw Error("ECONNREFUSED"); };
    assert.equal((await w.setup(down).checkVpn("identity")).passed, false);
    await assert.rejects(w.setup(fetch).checkVpn("rm -rf"), /Unbekannte Prüfung/);
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("Einrichtung Tailscale: eigenes Gerät mit Operator, Host-Netz nur dafür", async () => {
  const w = world();
  try {
    const app = await w.setup().ensureTailscale({ hostname: "mediaserver" });
    assert.equal(app.name, "sp-tailscale");
    assert.match(readFileSync(w.local(`${ROOT}/tailscale/passwd`), "utf8"), /^stackpilot:x:568:568:/m);
    assert.equal(statSync(w.local(`${ROOT}/tailscale/state`)).mode & 0o777, 0o700);
    assert.equal(w.created[0].custom_compose_config.services.tailscale.network_mode, "host");
    await assert.rejects(w.setup().ensureTailscale({ hostname: "Böse Name" }), /Gerätename/);
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("Rückkanal-Zertifikat: Erneuerung kurz vor Ablauf über Tailscale, sonst nichts", async (t) => {
  const { execFileSync } = await import("node:child_process");
  try { execFileSync("openssl", ["version"]); } catch { t.skip("openssl fehlt"); return; }
  const w = world();
  try {
    const host = "hexmedia.example.ts.net";
    const cert = (days) => {
      const dir = mkdtempSync(path.join(w.tmp, "c-"));
      execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", String(days),
        "-subj", "/CN=" + host, "-addext", "subjectAltName=DNS:" + host, "-keyout", dir + "/k.pem", "-out", dir + "/c.pem"], { stdio: "ignore" });
      return { cert: readFileSync(dir + "/c.pem", "utf8"), key: readFileSync(dir + "/k.pem", "utf8") };
    };
    const dir = "/state/identity-secrets/bc";
    mkdirSync(w.local(dir + "/tls"), { recursive: true });
    const old = cert(10);
    writeFileSync(w.local(dir + "/tls/cert.pem"), old.cert);
    writeFileSync(w.local(dir + "/tls/key.pem"), old.key);
    writeFileSync(w.local(dir + "/nginx.conf"), "server {}\n");
    w.store.set("oidc-backchannel:r", { directory: dir, hostname: host, hashes: {} });
    const fresh = cert(90), restarts = [];
    let asked = 0;
    const platform = { enabled: true, roots: [ROOT], env: { STACKPILOT_STATE_HOST_DIR: ROOT + "/state" },
      tailscale: { certPair: async (d) => { asked++; assert.equal(d, host); return fresh; } },
      apps: () => ({ restart: async (n) => restarts.push(n) }) };
    const engine = { current: () => ({ plan: { platform: "truenas", rootId: "r" } }), store: { directory: "/state" } };
    const setup = new TrueNasSetup({ platform, vault: () => w.vault, local: w.local, engine: () => engine });
    const r = await setup.renewBackchannelCert();
    assert.equal(r.renewed, true);
    assert.equal(readFileSync(w.local(dir + "/tls/cert.pem"), "utf8"), fresh.cert);
    assert.deepEqual(restarts, ["sp-backchannel"]);
    assert.ok(w.store.get("oidc-backchannel:r").hashes["tls/cert.pem"]);
    assert.equal((await setup.renewBackchannelCert()).renewed, false, "frisches Zertifikat bleibt");
    assert.equal(asked, 1);
    // falscher Name wird abgelehnt
    const other = { ...cert(90) };
    platform.tailscale.certPair = async () => ({ cert: other.cert.replace(/x/g, "x"), key: cert(90).key });
    await assert.rejects(setup.renewBackchannelCert({ force: true }), /kein passendes/);
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("Einrichtung VPN nach dem Umzug: qBittorrent-Anmeldung mit StackPilots Zugangsdaten", async () => {
  const w = world();
  try {
    const plan = { rootId: "r", spec: { username: "max", selected: ["qBittorrent"] } };
    const creds = { username: "max", password: "geheim-qbit", salt: Buffer.alloc(16, 7).toString("base64"), apiKey: "x" };
    w.store.set("deployment:r:qbittorrent", creds);
    const engine = () => ({ current: () => ({ plan }) });
    const q = w.local(`${ROOT}/vpn/config/qBittorrent/qBittorrent.conf`);
    mkdirSync(path.dirname(q), { recursive: true });
    writeFileSync(q, "[Preferences]\nWebUI\\Port=18180\nWebUI\\Username=admin\n");
    await new TrueNasSetup({ ...w.setupArgs, engine }).ensureVpn({ profileId: PROFILE_ID, bind: "192.0.2.10", downloads: "/mnt/tank/Downloads/stackpilot" });
    const text = readFileSync(q, "utf8");
    const hash = pbkdf2Sync("geheim-qbit", Buffer.alloc(16, 7), 100000, 64, "sha512").toString("base64");
    assert.ok(text.includes("[WebUI]\nUsername=max\nPassword_PBKDF2=") && !text.includes("Username=admin"), "Anmeldung unter [WebUI] wie qBittorrent 5");
    assert.ok(text.includes(`Password_PBKDF2="@ByteArray(${Buffer.alloc(16, 7).toString("base64")}:${hash})"`));
    assert.ok(text.includes("WebUI\\Port=18180") && text.includes("[LegalNotice]\nAccepted=true") && text.includes("Session\\Interface=tun0"));
    assert.equal(text.includes("geheim-qbit"), false, "Passwort nur als Hash");
  } finally { rmSync(w.tmp, { recursive: true, force: true }); }
});

test("Anmeldung neu aufbauen: Netzänderung scheitert an angehängten Apps → Rückkanal/Schutz kurz anhalten", async () => {
  const { identityCompose } = await import("../identity/config.js");
  const dir = mkdtempSync(path.join(tmpdir(), "sp-ident-"));
  try {
    const idDir = path.join(dir, "identity-secrets", "abc");
    for (const d of ["secrets", "config"]) mkdirSync(path.join(idDir, d), { recursive: true });
    writeFileSync(path.join(idDir, "compose.json"), JSON.stringify(identityCompose({ hostname: "hexmedia.example.ts.net", uid: 1000, gid: 1000 })));
    const calls = [];
    const state = { "sp-identity": "RUNNING", "sp-backchannel": "RUNNING", "sp-media": "RUNNING" };
    const apps = {
      validate: async () => [],
      get: async (n) => (state[n] ? { name: n, state: state[n] } : null),
      update: async (n, c) => { calls.push(`update ${n}`); assert.equal(c.networks.identity.enable_ipv6, false); state[n] = "STOPPED";
        throw Error("Failed 'up' action for 'sp-identity' app: network ix-sp-identity_ingress has active endpoints"); },
      stop: async (n) => { calls.push(`stop ${n}`); state[n] = "STOPPED"; return { name: n, state: "STOPPED" }; },
      start: async (n) => { calls.push(`start ${n}`); state[n] = "RUNNING"; return { name: n, state: "RUNNING" }; },
    };
    const platform = { enabled: true, env: { STACKPILOT_STATE_HOST_DIR: "/mnt/fast/Applications/stackpilot/state" }, apps: () => apps };
    const store = new Map([["identity-preparation:r", { directory: idDir }]]);
    const vault = { get: (k) => store.get(k), set: (k, v) => store.set(k, v) };
    const engine = () => ({ current: () => ({ plan: { rootId: "r" } }), store: { directory: dir } });
    const r = await new TrueNasSetup({ platform, vault: () => vault, engine }).ensureIdentity();
    assert.equal(r.app.state, "RUNNING");
    assert.deepEqual(calls, ["update sp-identity", "stop sp-backchannel", "stop sp-media", "start sp-identity", "start sp-backchannel", "start sp-media"]);
    // andere Fehler werden nicht verschluckt
    apps.update = async () => { throw Error("Abbild nicht gefunden"); };
    await assert.rejects(new TrueNasSetup({ platform, vault: () => vault, engine }).ensureIdentity(), /Abbild/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
