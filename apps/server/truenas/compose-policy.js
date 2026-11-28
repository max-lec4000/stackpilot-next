// TrueNAS/HexOS (Phase A2): Prüfung eigener App-Beschreibungen vor app.create/app.update.
// Ein TrueNAS-Schlüssel mit APPS_WRITE darf jede Compose-Beschreibung anlegen – auch privilegierte
// Container mit Host-Wurzel oder Docker-Socket (in der Machbarkeitsprobe P3 nachgewiesen). TrueNAS
// begrenzt das nicht. StackPilot beschränkt sich deshalb selbst, nach denselben Regeln wie der
// Docker-Wächter: keine Wege nach außen, nur erlaubte Datenordner, Rechte nur aus einer kleinen Liste.
import { clean } from "../../docker-guard/policy.js";

const CAPS = new Set(["NET_ADMIN", "CHOWN", "DAC_OVERRIDE", "FOWNER", "SETUID", "SETGID"]);
const DEVICES = new Set(["/dev/net/tun"]);
const GPU_DEVICES = new Set(["/dev/dri", "/dev/kfd"]);
// Bildschirm-Apps (Couchdeck nach Kodi-Muster): Grafik, Eingabegeräte, Ton; /run/udev nur lesend
const DISPLAY_DEVICES = new Set(["/dev/dri", "/dev/input", "/dev/snd"]);
const SYSCTLS = new Set(["net.ipv6.conf.all.disable_ipv6"]);
const NAMED_VOLUME = /^[a-z0-9][a-z0-9_.-]*$/;
const SERVICE_KEYS = new Set([
  "image", "command", "entrypoint", "environment", "env_file", "user", "restart", "read_only", "tmpfs",
  "cap_add", "cap_drop", "security_opt", "devices", "sysctls", "ports", "volumes", "networks",
  "network_mode", "depends_on", "healthcheck", "labels", "logging", "mem_limit", "pids_limit", "shm_size",
  "stop_grace_period", "working_dir", "pull_policy", "init", "group_add", "ulimits", "expose", "hostname",
]);
const TOP_KEYS = new Set(["services", "networks", "volumes", "name", "x-stackpilot"]);

const inside = (p, roots) => roots.some((r) => p === r || p.startsWith(r.endsWith("/") ? r : r + "/"));

/**
 * Erlaubte Datenordner auf TrueNAS: nur unterhalb eines Pools (/mnt/<pool>/…), nie der versteckte
 * Apps-Bereich (/mnt/.ix-apps) oder ein Pool als Ganzes.
 */
export function rootAllowed(p) {
  if (typeof p !== "string" || !p.startsWith("/mnt/")) return false;
  const c = clean(p);
  if (c !== p.replace(/\/+$/, "")) return false;
  const parts = c.split("/").filter(Boolean); // ["mnt", pool, ...]
  if (parts.length < 3) return false;
  return !parts.some((x) => x.startsWith("."));
}

function checkSource(src, ctx, label, reasons) {
  const path = clean(src);
  if (/\/docker\.sock$/.test(path) || /^\/(var\/)?run(\/|$)/.test(path)) return reasons.push(`${label}: Laufzeitordner ${path}`);
  const real = ctx.resolve ? ctx.resolve(path) : path;
  if (/\/docker\.sock$/.test(real)) return reasons.push(`${label}: Docker-Socket`);
  if (!inside(path, ctx.roots) || !inside(real, ctx.roots))
    reasons.push(`${label}: Ordner nicht freigegeben ${real === path ? path : `${path} → ${real}`}`);
}

function parseVolume(v) {
  if (typeof v === "string") {
    const [source, target, mode] = v.split(":");
    if (!target) return { type: "volume", source: "", target: source };
    const type = source.startsWith("/") || source.startsWith(".") || source.startsWith("~") ? "bind" : "volume";
    return { type, source, target, read_only: mode === "ro" };
  }
  return { type: v?.type, source: v?.source || "", target: v?.target, read_only: !!v?.read_only };
}

/**
 * Compose-Beschreibung prüfen. ctx:
 *   roots        erlaubte Host-Ordner (absolute Pfade unter /mnt/<pool>/)
 *   hostNetwork  Dienste, die network_mode: host dürfen (z. B. StackPilot, Tailscale, Couchdeck)
 *   vpn          Dienste, die NET_ADMIN + /dev/net/tun + IPv6-Abschaltung dürfen (Gluetun)
 *   gpu          Dienste, die /dev/dri bzw. /dev/kfd bekommen dürfen
 *   display      Bildschirm-Dienste: /dev/dri, /dev/input, /dev/snd und /run/udev (nur lesend)
 *   externalNetworks  Namen fremder Netze, denen die App beitreten darf (z. B. Netz der HexOS-Jellyfin-App)
 *   resolve      optional: echter Pfad nach Auflösen von Verknüpfungen
 *   usedSubnets  optional: bereits vergebene Subnetze (CIDR) zur Überschneidungsprüfung
 * Liefert alle Gründe (leer = zulässig).
 */
export function checkCompose(compose, ctx) {
  const reasons = [];
  const opt = { roots: [], hostNetwork: [], vpn: [], gpu: [], display: [], externalNetworks: [], usedSubnets: [], ...ctx };
  if (!opt.roots.every(rootAllowed)) reasons.push("Datenordner außerhalb eines Pools freigegeben");
  if (!compose || typeof compose !== "object" || !compose.services || typeof compose.services !== "object")
    return ["Keine Dienste beschrieben"];
  for (const key of Object.keys(compose)) if (!TOP_KEYS.has(key)) reasons.push(`Abschnitt ${key} nicht erlaubt`);
  const names = Object.keys(compose.services);
  if (!names.length) reasons.push("Keine Dienste beschrieben");
  for (const [name, s] of Object.entries(compose.services)) {
    const label = `Dienst ${name}`;
    if (!s || typeof s !== "object") { reasons.push(`${label}: ungültig`); continue; }
    for (const key of Object.keys(s)) if (!SERVICE_KEYS.has(key)) reasons.push(`${label}: Eigenschaft ${key} nicht erlaubt`);
    if (typeof s.image !== "string" || !/@sha256:[a-f0-9]{64}$/.test(s.image) && !/^[a-z0-9./_-]+:[A-Za-z0-9._-]+$/.test(s.image))
      reasons.push(`${label}: Abbild fehlt oder ungültig`);
    if (s.privileged) reasons.push(`${label}: privileged`);
    for (const mode of ["pid", "ipc", "uts", "userns_mode", "cgroup"]) if (s[mode]) reasons.push(`${label}: ${mode}`);
    if (s.volumes_from || s.cgroup_parent || s.runtime || s.device_cgroup_rules) reasons.push(`${label}: Sonderrechte`);
    const net = s.network_mode;
    if (net === "host" && !opt.hostNetwork.includes(name)) reasons.push(`${label}: Host-Netz`);
    else if (typeof net === "string" && net !== "host" && net !== "bridge" && net !== "none") {
      const m = net.match(/^service:(.+)$/);
      if (!m || !names.includes(m[1])) reasons.push(`${label}: Netzwerkmodus ${net}`);
    }
    const isVpn = opt.vpn.includes(name);
    for (const cap of s.cap_add || []) {
      const c = String(cap).toUpperCase().replace(/^CAP_/, "");
      if (!CAPS.has(c) || (c === "NET_ADMIN" && !isVpn)) reasons.push(`${label}: Recht ${cap}`);
    }
    for (const d of s.devices || []) {
      const host = String(typeof d === "string" ? d.split(":")[0] : d?.source || "");
      const ok = (DEVICES.has(host) && isVpn) || (GPU_DEVICES.has(host) && opt.gpu.includes(name)) || (DISPLAY_DEVICES.has(host) && opt.display.includes(name));
      if (!ok) reasons.push(`${label}: Gerät ${host}`);
    }
    for (const so of s.security_opt || []) if (/unconfined|label[:=]disable|systempaths/i.test(so)) reasons.push(`${label}: ${so}`);
    const sysctls = s.sysctls ? (Array.isArray(s.sysctls) ? s.sysctls.map((x) => String(x).split("=")[0]) : Object.keys(s.sysctls)) : [];
    for (const k of sysctls) if (!SYSCTLS.has(k) || !isVpn) reasons.push(`${label}: sysctl ${k}`);
    for (const p of s.ports || []) {
      const text = typeof p === "string" ? p : `${p?.host_ip || ""}:${p?.published}:${p?.target}`;
      const parts = text.split(":");
      if (parts.length < 3 || !parts[0]) reasons.push(`${label}: Port ${text} ohne feste Adresse`);
    }
    for (const raw of s.volumes || []) {
      const v = parseVolume(raw);
      if (v.type === "tmpfs") continue;
      if (v.type === "bind") {
        if (clean(v.source) === "/run/udev" && opt.display.includes(name) && v.read_only) continue;
        if (!String(v.source).startsWith("/")) reasons.push(`${label}: relativer Pfad ${v.source}`);
        else checkSource(v.source, opt, label, reasons);
      } else if (v.type === "volume") {
        if (v.source && !NAMED_VOLUME.test(v.source)) reasons.push(`${label}: Volume ${v.source}`);
      } else reasons.push(`${label}: Einbindungstyp ${v.type}`);
    }
    if (s.env_file) reasons.push(`${label}: env_file (Geheimnisse gehören in eingebundene Dateien)`);
  }
  for (const [vname, v] of Object.entries(compose.volumes || {})) {
    const driver = v?.driver;
    const o = v?.driver_opts || {};
    if (driver && driver !== "local") reasons.push(`Volume ${vname}: Treiber ${driver}`);
    if (Object.keys(o).length) reasons.push(`Volume ${vname}: Optionen nicht erlaubt`);
    if (v?.external) reasons.push(`Volume ${vname}: extern`);
  }
  const subnets = [];
  for (const [nname, n] of Object.entries(compose.networks || {})) {
    if (n?.driver && n.driver !== "bridge") reasons.push(`Netz ${nname}: Treiber ${n.driver}`);
    if (n?.external && !opt.externalNetworks.includes(n.name || nname)) reasons.push(`Netz ${nname}: extern ${n.name || nname}`);
    if (n?.external && n.ipam) reasons.push(`Netz ${nname}: extern mit Adressplan`);
    for (const c of n?.ipam?.config || []) if (c?.subnet) subnets.push([nname, c.subnet]);
  }
  for (const [nname, subnet] of subnets)
    for (const used of opt.usedSubnets) if (overlaps(subnet, used)) reasons.push(`Netz ${nname}: ${subnet} überschneidet ${used}`);
  return reasons;
}

function v4(cidr) {
  const m = String(cidr).match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
  if (!m) return null;
  const ip = ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4];
  const bits = +m[5];
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { start: (ip & mask) >>> 0, end: ((ip & mask) | (~mask >>> 0)) >>> 0 };
}
/** Überschneiden sich zwei IPv4-Netze? (IPv6 wird nicht verglichen) */
export function overlaps(a, b) {
  const x = v4(a), y = v4(b);
  if (!x || !y) return false;
  return x.start <= y.end && y.start <= x.end;
}
