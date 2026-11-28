// Integrationstest Betriebsart „truenas“ (Phase A2) – NUR auf einem Test-TrueNAS ausführen.
// Läuft im StackPilot-Container (Host-Netz, Schlüssel unter /run/secrets/truenas_api_key):
//   docker exec <container> node scripts/truenas/integration.mjs
// Legt die Test-App „sp-it-probe“ an und löscht sie wieder; setzt und entfernt eine Serve-Route auf
// StackPilots eigenem Tailscale-Gerät. Fremde Apps werden nur gelesen.
import { readFileSync } from "node:fs";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
import { TrueNasApps } from "../../apps/server/truenas/apps.js";
import { TrueNasClient } from "../../apps/server/truenas/client.js";
import { policyFor, dataRoots } from "../../apps/server/truenas/platform.js";
import { vpnCompose } from "../../apps/server/truenas/vpn-app.js";
import { TailscaleLocalApi, serveConfig } from "../../apps/server/truenas/tailscale.js";
import { readArrConfig } from "../../apps/server/truenas/hexos-apps.js";

const results = [];
const check = async (name, fn) => {
  try { const r = await fn(); results.push([true, name, r ?? ""]); }
  catch (e) { results.push([false, name, e.message]); }
};
const assert = (cond, msg) => { if (!cond) throw Error(msg); };

const roots = dataRoots();
const client = new TrueNasClient({ apiKey: () => readFileSync(process.env.STACKPILOT_TRUENAS_KEY_FILE || "/run/secrets/truenas_api_key", "utf8").trim() });
const apps = new TrueNasApps(client, (n) => policyFor(n, roots));
const root = roots[0];

await check("Status ohne Geheimnisse", async () => {
  const s = await new TrueNasPlatform().status();
  assert(s.connected, `nicht verbunden: ${s.error}`);
  assert(!JSON.stringify(s).match(/[a-f0-9]{32}/i), "Status enthält etwas Schlüsselähnliches");
  return `${s.apps.length} Apps, Medien-Apps: ${Object.keys(s.mediaApps).join(",") || "keine"}, Tailscale: ${s.tailscale?.hostname || s.tailscale?.error}`;
});
await check("Angriffe werden vor TrueNAS abgelehnt", async () => {
  for (const [label, svc] of [["privileged", { privileged: true }], ["Host-Wurzel", { volumes: ["/:/host"] }],
    ["Docker-Socket", { volumes: ["/var/run/docker.sock:/var/run/docker.sock"] }], ["Host-Netz+ALL", { network_mode: "host", cap_add: ["ALL"] }]]) {
    let refused = false;
    try { await apps.create("sp-it-boese", { services: { a: { image: "busybox:1.36", command: ["sleep", "60"], ...svc } } }); }
    catch (e) { refused = /abgelehnt/.test(e.message); }
    assert(refused, `${label} nicht abgelehnt`);
  }
  assert(!(await apps.get("sp-it-boese")), "App wurde trotzdem angelegt");
  return "privileged, Host-Wurzel, Docker-Socket, Host-Netz+ALL";
});
await check("Fremde App nicht änderbar", async () => {
  const foreign = (await apps.list()).find((a) => !a.managed);
  if (!foreign) return "keine fremde App vorhanden";
  let refused = false;
  try { await apps.stop(foreign.name); } catch (e) { refused = /gehört nicht/.test(e.message); }
  assert(refused, "fremde App ließ sich stoppen");
  return foreign.name;
});
await check("Eigene App anlegen, neu starten, löschen", async () => {
  const dir = `${root}/it-probe`;
  const compose = { services: { probe: { image: "busybox:1.36", command: ["sleep", "3600"], user: "568:568", read_only: true, cap_drop: ["ALL"], volumes: [`${dir}:/data`] } } };
  if (await apps.get("sp-it-probe")) await apps.remove("sp-it-probe");
  const created = await apps.create("sp-it-probe", compose);
  assert(created?.state === "RUNNING" || created?.state === "DEPLOYING", `Zustand ${created?.state}`);
  await apps.restart("sp-it-probe");
  await apps.remove("sp-it-probe");
  assert(!(await apps.get("sp-it-probe")), "nicht gelöscht");
  return "ok";
});
await check("VPN-App-Beschreibung besteht die Prüfung", async () => {
  const compose = vpnCompose({ bind: process.env.STACKPILOT_TEST_BIND || "192.0.2.10", webPort: 18180, dirs: {
    secrets: `${root}/vpn/secrets`, config: `${root}/vpn/config`, downloads: `${root}/vpn/downloads`, init: `${root}/vpn/init`, resolv: `${root}/vpn/resolv.conf`, probe: `${root}/vpn/probe` } });
  const reasons = await apps.validate("sp-vpn", compose);
  assert(!reasons.length, reasons.join("; "));
  const other = await apps.validate("sp-andere", compose);
  assert(other.length >= 3, "VPN-Rechte auch für andere App erlaubt");
  return "sp-vpn zulässig, andere App abgelehnt";
});
const tsSock = process.env.STACKPILOT_TAILSCALE_SOCKET || "/run/tailscale-sp/tailscaled.sock";
await check("Tailscale: Serve setzen und entfernen", async () => {
  const ts = new TailscaleLocalApi(tsSock);
  const st = await ts.status();
  assert(st.dnsName, "kein Tailscale-Name");
  const before = await ts.serve();
  await ts.setServe(serveConfig(st.dnsName, [{ port: 443, target: "http://127.0.0.1:5173" }]), before.etag);
  const mid = await ts.serve();
  assert(mid.config?.TCP?.["443"]?.HTTPS, "Route fehlt");
  await ts.setServe(before.config, mid.etag);
  const after = await ts.serve();
  assert(JSON.stringify(after.config) === JSON.stringify(before.config), "Route nicht entfernt");
  return st.dnsName;
});
await check("HexOS-ARR: Schlüssel aus lesend eingebundenem Ordner", async () => {
  let xml;
  try { xml = readFileSync("/hexos-apps/radarr/config.xml", "utf8"); } catch { return "kein Radarr eingebunden – übersprungen"; }
  const c = readArrConfig(xml);
  const port = process.env.STACKPILOT_TEST_RADARR_PORT || "30025";
  const r = await fetch(`http://127.0.0.1:${port}/api/v3/system/status`, { headers: { "X-Api-Key": c.apiKey } });
  assert(r.ok, `Radarr ${r.status}`);
  return `Radarr ${(await r.json()).version}, Anmeldung offen: ${c.authentication.open}`;
});
client.close();
for (const [ok, name, info] of results) console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
