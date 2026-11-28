import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCompose, rootAllowed, overlaps } from "./compose-policy.js";
import { vpnCompose } from "./vpn-app.js";
import { tailscaleCompose } from "./tailscale.js";
import { policyFor } from "./platform.js";

const roots = ["/mnt/fast/Applications/stackpilot", "/mnt/tank/Downloads", "/mnt/tank/Movies"];
const dirs = {
  secrets: "/mnt/fast/Applications/stackpilot/vpn/secrets", config: "/mnt/fast/Applications/stackpilot/vpn/config",
  downloads: "/mnt/tank/Downloads/stackpilot", init: "/mnt/fast/Applications/stackpilot/vpn/init",
  resolv: "/mnt/fast/Applications/stackpilot/vpn/resolv.conf", probe: "/mnt/fast/Applications/stackpilot/vpn/probe",
};
const one = (svc) => ({ services: { probe: { image: "busybox:1.36", ...svc } } });

test("TrueNAS-Prüfung: StackPilots eigene Apps sind zulässig", () => {
  const vpn = vpnCompose({ bind: "192.0.2.10", webPort: 18180, dirs });
  assert.deepEqual(checkCompose(vpn, policyFor("sp-vpn", roots)), []);
  const ts = tailscaleCompose({ hostname: "mediaserver", dirs: { state: "/mnt/fast/Applications/stackpilot/ts/state", socket: "/mnt/fast/Applications/stackpilot/ts/run", passwd: "/mnt/fast/Applications/stackpilot/ts/passwd" } });
  assert.deepEqual(checkCompose(ts, policyFor("sp-tailscale", roots)), []);
});

test("TrueNAS-Prüfung: Angriffe aus der Machbarkeitsprobe P3 werden abgelehnt", () => {
  const ctx = policyFor("sp-test", roots);
  const has = (compose, text) => assert.ok(checkCompose(compose, ctx).some((r) => r.includes(text)), text);
  has(one({ privileged: true }), "privileged");
  has(one({ volumes: ["/:/host"] }), "nicht freigegeben /");
  has(one({ volumes: ["/var/run/docker.sock:/var/run/docker.sock"] }), "Laufzeitordner");
  has(one({ network_mode: "host" }), "Host-Netz");
  has(one({ cap_add: ["ALL"] }), "Recht ALL");
  has(one({ volumes: ["/mnt/tank:/data"] }), "nicht freigegeben /mnt/tank");
  has(one({ volumes: ["/mnt/.ix-apps/app_configs:/x"] }), "nicht freigegeben");
  has(one({ volumes: ["/mnt/tank/Movies/../../../etc:/x"] }), "/etc");
  has(one({ volumes: [{ type: "bind", source: "/etc", target: "/x" }] }), "/etc");
});

test("TrueNAS-Prüfung: Sonderrechte nur für die passende App", () => {
  const vpn = vpnCompose({ bind: "192.0.2.10", webPort: 18180, dirs });
  const reasons = checkCompose(vpn, policyFor("sp-andere", roots));
  for (const r of ["Recht NET_ADMIN", "Gerät /dev/net/tun", "sysctl net.ipv6.conf.all.disable_ipv6"]) assert.ok(reasons.some((x) => x.includes(r)), r);
  const ts = tailscaleCompose({ hostname: "x", dirs: { state: "/mnt/fast/Applications/stackpilot/a", socket: "/mnt/fast/Applications/stackpilot/b", passwd: "/mnt/fast/Applications/stackpilot/c" } });
  assert.ok(checkCompose(ts, policyFor("sp-vpn", roots)).some((x) => x.includes("Host-Netz")));
});

test("TrueNAS-Prüfung: weitere Umwege", () => {
  const ctx = policyFor("sp-test", roots);
  const has = (compose, text) => assert.ok(checkCompose(compose, ctx).some((r) => r.includes(text)), text);
  has(one({ volumes: ["./config:/config"] }), "relativer Pfad");
  has(one({ ports: ["8080:8080"] }), "ohne feste Adresse");
  has(one({ pid: "host" }), "pid");
  has(one({ network_mode: "container:abc" }), "Netzwerkmodus");
  has(one({ devices: ["/dev/sda:/dev/sda"] }), "Gerät /dev/sda");
  has(one({ security_opt: ["apparmor=unconfined"] }), "unconfined");
  has(one({ env_file: ["/etc/shadow"] }), "env_file");
  has(one({ volumes_from: ["x"] }), "Eigenschaft volumes_from");
  has({ ...one({}), configs: { a: { file: "/etc/shadow" } } }, "Abschnitt configs");
  has({ ...one({}), volumes: { v: { driver: "local", driver_opts: { type: "none", o: "bind", device: "/" } } } }, "Optionen");
  has({ ...one({}), networks: { n: { driver: "macvlan" } } }, "macvlan");
  has(one({ image: "busybox" }), "Abbild");
  assert.deepEqual(checkCompose(one({ volumes: ["daten:/data", "/mnt/tank/Movies:/movies:ro"], ports: ["127.0.0.1:19080:9000"] }), ctx), []);
});

test("TrueNAS-Prüfung: Datenordner und Subnetze", () => {
  assert.equal(rootAllowed("/mnt/tank/Movies"), true);
  for (const p of ["/mnt/tank", "/mnt/.ix-apps/x", "/var/lib/x", "/mnt/tank/../etc", "/mnt/tank/.hidden/x", "relativ"]) assert.equal(rootAllowed(p), false, p);
  assert.deepEqual(checkCompose(one({}), { roots: ["/mnt/tank"] }), ["Datenordner außerhalb eines Pools freigegeben"]);
  assert.equal(overlaps("172.30.248.0/28", "172.30.0.0/16"), true);
  assert.equal(overlaps("172.30.248.0/28", "172.16.2.0/24"), false);
  const net = { ...one({}), networks: { identity: { internal: true, ipam: { config: [{ subnet: "172.30.248.0/28" }] } } } };
  assert.ok(checkCompose(net, { ...policyFor("sp-id", roots), usedSubnets: ["172.30.248.0/24"] })[0].includes("überschneidet"));
  assert.deepEqual(checkCompose(net, { ...policyFor("sp-id", roots), usedSubnets: ["172.16.2.0/24"] }), []);
});
