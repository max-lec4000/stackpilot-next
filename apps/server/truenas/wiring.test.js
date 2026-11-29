import { test } from "node:test";
import assert from "node:assert/strict";
import { Services } from "../service-api.js";
import { AdditionalServices } from "../additional-services.js";
import { discoverAdoption, applyAdoptionKeys } from "./adoption.js";
import { summarize } from "./apps.js";

const vaultOf = (entries = {}) => {
  const m = new Map(Object.entries(entries));
  return { get: (k) => m.get(k), set: (k, v) => m.set(k, v), ensure: (k, f) => (m.has(k) ? m.get(k) : (m.set(k, f()), m.get(k))), m };
};
const truenasPlan = { id: "p", rootId: "r", platform: "truenas", hostAddress: "192.0.2.10",
  spec: { selected: ["Jellyfin", "Radarr", "Sonarr", "Seerr", "Bazarr", "Prowlarr"], vpn: true, username: "admin" },
  ports: { Jellyfin: 30013, Radarr: 30025, Sonarr: 30113, Seerr: 30357, Bazarr: 30046, Prowlarr: 30050 } };

test("Adressen: bisher Docker-Namen, auf TrueNAS NAS-Adresse und Host-Port", () => {
  const native = new Services({ spec: { selected: [], vpn: true }, ports: {} }, vaultOf());
  assert.deepEqual(native.endpoint("qBittorrent"), { host: "gluetun", port: 8080 });
  assert.equal(native.appUrl("Prowlarr"), "http://prowlarr:9696");
  const t = new Services(truenasPlan, vaultOf());
  assert.deepEqual(t.endpoint("Radarr"), { host: "192.0.2.10", port: 30025 });
  assert.equal(t.appUrl("Jellyfin"), "http://192.0.2.10:30013");
  assert.equal(t.dockerUrl("Jellyfin"), "http://jellyfin:8096");
  // StackPilot selbst: Katalog-Apps über 127.0.0.1, qBittorrent über die Adresse, an die die VPN-App bindet
  const q = new Services({ ...truenasPlan, ports: { ...truenasPlan.ports, qBittorrent: 18180 } }, vaultOf({ "truenas:vpn-settings": { bind: "192.0.2.20" } }));
  assert.equal(q.base("Radarr"), "http://127.0.0.1:30025");
  assert.equal(q.base("qBittorrent"), "http://192.0.2.20:18180");
  assert.equal(new Services({ ...truenasPlan, ports: { qBittorrent: 18180 } }, vaultOf()).base("qBittorrent"), "http://192.0.2.10:18180");
});

test("Seerr nach dem Umzug: Anmeldung per eigenem Schlüssel, Jellyfin- und Radarr-Adresse nachgezogen", async () => {
  const calls = [];
  const settings = { jellyfin: { ip: "jellyfin", port: 8096, useSsl: false, name: "Jellyfin", apiKey: "d".repeat(32), serverId: "abc" },
    radarr: [{ id: 1, name: "StackPilot Radarr", hostname: "radarr", port: 7878, apiKey: "alt", useSsl: false }],
    sonarr: [{ id: 2, name: "StackPilot Sonarr", hostname: "192.0.2.10", port: 30113, apiKey: "s".repeat(32), useSsl: false }] };
  const s = new Services(truenasPlan, vaultOf({ "truenas:seerr-api-key": "k".repeat(40),
    "deployment:r:radarr": { apiKey: "n".repeat(32) }, "deployment:r:sonarr": { apiKey: "s".repeat(32) } }));
  s.request = async (name, route, o = {}) => {
    if (name === "Jellyfin") { assert.equal(route, "/System/Info"); return { Id: "abc" }; }
    calls.push([o.method || "GET", route, o.headers?.["X-Api-Key"] ? "key" : "cookie", o.body]);
    if (route === "/api/v1/settings/jellyfin" && !o.method) return settings.jellyfin;
    if (route === "/api/v1/settings/radarr" && !o.method) return settings.radarr;
    if (route === "/api/v1/settings/sonarr" && !o.method) return settings.sonarr;
    if (route.includes("library") && !o.method) return [];
    return {};
  };
  s.arr = async () => [{ id: 4, name: "HD-1080p" }];
  s.plan.existing = ["Seerr"];
  await new AdditionalServices(s).connectSeerr();
  assert.ok(calls.every(([, , auth]) => auth === "key"), "nur mit Seerr-Schlüssel, keine Jellyfin-Anmeldung");
  const jf = calls.find(([m, r]) => m === "POST" && r === "/api/v1/settings/jellyfin");
  assert.deepEqual(jf[3], { ip: "192.0.2.10", port: 30013, useSsl: false, urlBase: "" }, "nur beschreibbare Felder, Schlüssel bleibt");
  const put = calls.find(([m, r]) => m === "PUT" && r === "/api/v1/settings/radarr/1");
  assert.deepEqual([put[3].hostname, put[3].port, put[3].apiKey], ["192.0.2.10", 30025, "n".repeat(32)]);
  assert.equal("id" in put[3], false, "id ist in Seerr schreibgeschützt");
  assert.ok(!calls.some(([m, r]) => m === "PUT" && r.startsWith("/api/v1/settings/sonarr")), "passende Verbindung bleibt");
});

test("Seerr nach dem Umzug: ungültiger Jellyfin-Schlüssel wird durch neuen Anwendungsschlüssel ersetzt", async () => {
  const posts = [], jfCalls = [];
  const s = new Services(truenasPlan, vaultOf({ "truenas:seerr-api-key": "k".repeat(40),
    "deployment:r:jellyfin": { username: "admin", password: "p".repeat(20) } }));
  s.credentials = () => ({ username: "admin", password: "p".repeat(20) });
  const fresh = "f".repeat(32), keys = [{ AppName: "seerr", AccessToken: "e".repeat(32) }];
  s.request = async (name, route, o = {}) => {
    if (name === "Jellyfin") {
      jfCalls.push([o.method || "GET", route.replace(/StackPilot%20Seerr%20[a-f0-9]{24}/, "NEU")]);
      const token = /Token="([a-f0-9]+)"/.exec(o.headers?.Authorization || "")?.[1];
      if (route === "/System/Info" && token === "d".repeat(32)) throw Object.assign(Error("HTTP 401"), { status: 401 });
      if (route === "/System/Info") return { Id: "ABC" };
      if (route === "/Users/AuthenticateByName") return { AccessToken: "a".repeat(32) };
      if (route.startsWith("/Auth/Keys?app=")) { keys.push({ AppName: decodeURIComponent(route.split("=")[1]), AccessToken: fresh }); return ""; }
      if (route === "/Auth/Keys") return { Items: keys };
      return "";
    }
    if (route === "/api/v1/settings/jellyfin" && !o.method) return { ip: "192.0.2.10", port: 30013, apiKey: "d".repeat(32), serverId: "abc", name: "J" };
    if (o.method === "POST") posts.push([route, o.body]);
    if (route.startsWith("/api/v1/settings/") && !o.method) return [];
    return {};
  };
  s.arr = async () => [{ id: 4, name: "HD-1080p" }];
  s.plan = { ...truenasPlan, spec: { ...truenasPlan.spec, selected: ["Jellyfin", "Seerr"] }, existing: ["Seerr"] };
  await new AdditionalServices(s).connectSeerr();
  const jf = posts.find(([r]) => r === "/api/v1/settings/jellyfin");
  assert.deepEqual(jf[1], { ip: "192.0.2.10", port: 30013, useSsl: false, urlBase: "", apiKey: fresh });
  assert.ok(jfCalls.some(([m, r]) => m === "POST" && r === "/Sessions/Logout"), "Admin-Sitzung wieder abgemeldet");
});

test("Bazarr nach dem Umzug: eigene Verbindung auf NAS-Adresse und neuen Schlüssel", async () => {
  const posted = [];
  const s = new Services(truenasPlan, vaultOf({ "deployment:r:radarr": { apiKey: "n".repeat(32) }, "deployment:r:sonarr": { apiKey: "s".repeat(32) } }));
  const add = new AdditionalServices(s);
  add.bazarr = async (route, o = {}) => {
    if (!o.method) return { general: { use_radarr: true, use_sonarr: true }, radarr: { ip: "radarr", port: 7878, apikey: "alt" },
      sonarr: { ip: "192.0.2.10", port: 30113, apikey: "s".repeat(32) } };
    posted.push(Object.fromEntries(o.body));
  };
  await add.connectBazarr();
  assert.equal(posted.length, 1);
  assert.equal(posted[0]["settings-radarr-ip"], "192.0.2.10");
  assert.equal(posted[0]["settings-radarr-port"], "30025");
  assert.equal(posted[0]["settings-radarr-apikey"], "n".repeat(32));
  assert.equal(posted[0]["settings-sonarr-ip"], undefined, "passende Verbindung bleibt");
});

test("Übernahme: Seerr-Schlüssel aus settings.json", async () => {
  const seerr = summarize({ name: "seerr", state: "RUNNING", active_workloads: {
    used_ports: [{ container_port: 30357, protocol: "tcp", host_ports: [{ host_port: 30357 }] }],
    volumes: [{ source: "/mnt/fast/Applications/seerr/config", type: "bind" }] } });
  const found = await discoverAdoption([seerr], { readText: async (p) => {
    if (p.endsWith("settings.json")) return JSON.stringify({ main: { apiKey: "q".repeat(40) } });
    throw Error("ENOENT");
  } });
  assert.equal(found.services.Seerr.keyFound, true);
  assert.equal(JSON.stringify(found.services).includes("q".repeat(40)), false);
  const v = vaultOf();
  assert.deepEqual(applyAdoptionKeys(v, { rootId: "r", spec: { selected: ["Seerr"] } }, found.keys), ["Seerr"]);
  assert.equal(v.get("truenas:seerr-api-key"), "q".repeat(40));
});

test("Medienpfade nach dem Umzug: qBittorrent-Kategorien, ARR-Medienordner und Pfadzuordnung", async () => {
  const plan = { ...truenasPlan, spec: { ...truenasPlan.spec, selected: ["qBittorrent", "Radarr", "Sonarr"] },
    ports: { ...truenasPlan.ports, qBittorrent: 18180 },
    storage: { movies: "/mnt/HDDs/Movies", tv: "/mnt/HDDs/Shows", downloads: "/mnt/HDDs/Downloads", views: { Radarr: "/downloads", Sonarr: "/nas/Downloads" } } };
  const s = new Services(plan, vaultOf());
  const q = [], a = [];
  s.qbit = async (route, body) => {
    q.push([route, body]);
    if (route === "/app/preferences") return { save_path: "/data/downloads/complete", temp_path: "/data/downloads/incomplete", temp_path_enabled: true };
    if (route === "/torrents/categories") return { "stackpilot-movies": { savePath: "/data/downloads/complete/movies" }, "stackpilot-tv": { savePath: "/downloads/stackpilot/complete/tv" } };
    return "";
  };
  s.arr = async (name, route, o = {}) => {
    a.push([name, o.method || "GET", route, o.body]);
    if (route === "/rootfolder") return name === "Sonarr" ? [{ path: "/shows" }] : [];
    if (route === "/remotepathmapping") return [];
    if (route === "/movie" || route === "/series") return [];
    return {};
  };
  await s.alignMediaPaths();
  const prefs = JSON.parse(q.find(([r]) => r === "/app/setPreferences")[1].json);
  assert.deepEqual([prefs.save_path, prefs.temp_path], ["/downloads/stackpilot/complete", "/downloads/stackpilot/incomplete"]);
  assert.deepEqual(q.filter(([r]) => r === "/torrents/editCategory").map(([, b]) => b), [{ category: "stackpilot-movies", savePath: "/downloads/stackpilot/complete/movies" }]);
  assert.deepEqual(q.filter(([r]) => r === "/torrents/createCategory").map(([, b]) => b.category), ["stackpilot-music"]);
  assert.deepEqual(a.filter(([, m, r]) => m === "POST" && r === "/rootfolder").map(([n, , , b]) => [n, b.path]), [["Radarr", "/movies"]]);
  assert.deepEqual(a.filter(([, m, r]) => m === "POST" && r === "/remotepathmapping").map(([n, , , b]) => [n, b]),
    [["Sonarr", { host: "192.0.2.10", remotePath: "/downloads/", localPath: "/nas/Downloads/" }]], "nur wo die Sicht abweicht");
  // Docker: nichts zu tun
  const n = new Services({ spec: { selected: ["qBittorrent", "Radarr"], vpn: true }, ports: {} }, vaultOf());
  n.qbit = n.arr = async () => { throw Error("kein Aufruf erwartet"); };
  await n.alignMediaPaths();
});

test("Seerr nach dem Umzug: alter Docker-Medienordner wird aufs HexOS-Schema gezogen", async () => {
  const puts = [];
  const s = new Services(truenasPlan, vaultOf({ "truenas:seerr-api-key": "k".repeat(40), "deployment:r:radarr": { apiKey: "n".repeat(32) }, "deployment:r:sonarr": { apiKey: "s".repeat(32) } }));
  s.request = async (name, route, o = {}) => {
    if (name === "Jellyfin") return { Id: "abc" };
    if (route === "/api/v1/settings/jellyfin" && !o.method) return { ip: "192.0.2.10", port: 30013, apiKey: "d".repeat(32), serverId: "abc" };
    if (route === "/api/v1/settings/radarr" && !o.method) return [{ id: 0, name: "StackPilot Radarr", hostname: "192.0.2.10", port: 30025, apiKey: "n".repeat(32), activeDirectory: "/data/media/movies" }];
    if (route === "/api/v1/settings/sonarr" && !o.method) return [{ id: 0, name: "StackPilot Sonarr", hostname: "192.0.2.10", port: 30113, apiKey: "s".repeat(32), activeDirectory: "/eigener/ordner" }];
    if (o.method === "PUT") puts.push([route, o.body]);
    return {};
  };
  s.plan.existing = ["Seerr"];
  await new AdditionalServices(s).connectSeerr();
  assert.deepEqual(puts.map(([r, b]) => [r, b.activeDirectory]), [["/api/v1/settings/radarr/0", "/movies"]], "eigener Ordner bleibt");
});

test("Bestand nach dem Umzug: Datenbank vom bisherigen Server auf /movies umstellen, nur wenn die Ordner da sind", async () => {
  const plan = { ...truenasPlan, spec: { ...truenasPlan.spec, selected: ["Radarr"] },
    storage: { movies: "/mnt/HDDs/Movies", downloads: "/mnt/HDDs/Downloads", views: { Radarr: "/downloads" } } };
  const make = (existing) => {
    const s = new Services(plan, vaultOf());
    let movies = [
      { id: 1, title: "A", path: "/data/media/movies/A (2001)", hasFile: true },
      { id: 2, title: "B", path: "/data/media/movies/B (2002)", hasFile: false },
      { id: 3, title: "C", path: "/movies/C (2003)", hasFile: true },
    ];
    let roots = [{ id: 7, path: "/data/media/movies" }];
    let cols = [{ id: 4, title: "Heat Collection", rootFolderPath: "/data/media/movies" }, { id: 5, title: "X", rootFolderPath: "/movies" }];
    const calls = [];
    s.pollMs = 0;
    s.fs = { stat: async (p) => { calls.push(["stat", p]); if (!existing.includes(p)) throw Error("ENOENT"); return { isDirectory: () => true }; },
      mkdir: async (p) => calls.push(["mkdir", p]) };
    s.arr = async (name, route, o = {}) => {
      calls.push([o.method || "GET", route, o.body]);
      if (route === "/movie") return structuredClone(movies);
      if (route === "/rootfolder" && !o.method) return roots;
      if (route === "/rootfolder" && o.method === "POST") { roots.push({ id: 8, path: o.body.path }); return {}; }
      if (route.startsWith("/rootfolder/") && o.method === "DELETE") { roots = roots.filter((r) => "/rootfolder/" + r.id !== route); return {}; }
      if (route === "/movie/editor") { movies = movies.map((m) => o.body.movieIds.includes(m.id) ? { ...m, path: o.body.rootFolderPath + "/" + m.path.split("/").pop() } : m); return {}; }
      if (route === "/command" && o.method === "POST") return { id: 99 };
      if (route === "/command/99") return { status: "completed" };
      if (route === "/config/mediamanagement" && !o.method) return { id: 1, recycleBin: "/data/papierkorb/filme" };
      if (route === "/collection" && !o.method) return cols;
      if (route.startsWith("/collection/") && o.method === "PUT") { cols = cols.map((c) => "/collection/" + c.id === route ? o.body : c); return {}; }
      if (route === "/importlist" && !o.method) return [];
      return {};
    };
    return { s, calls, movies: () => movies, roots: () => roots, cols: () => cols };
  };
  // Ordner von A fehlt → nichts umgestellt
  const bad = make([]);
  await assert.rejects(bad.s.alignMediaPaths(), /1 Ordner fehlen unter \/movies \(z\. B\. A\).*Nichts umgestellt/);
  assert.ok(!bad.calls.some(([m, r]) => m === "PUT" && r === "/movie/editor"));
  assert.ok(bad.calls.some(([m, p]) => m === "stat" && p === "/mnt/HDDs/Movies/A (2001)"), "nur Einträge mit Dateien werden geprüft");
  // Ordner da → umgestellt, eingelesen, alter Medienordner und Papierkorb nachgezogen
  const ok = make(["/mnt/HDDs/Movies/A (2001)"]);
  await ok.s.alignMediaPaths();
  const ed = ok.calls.find(([m, r]) => m === "PUT" && r === "/movie/editor")[2];
  assert.deepEqual(ed, { movieIds: [1, 2], rootFolderPath: "/movies", moveFiles: false });
  assert.ok(ok.calls.some(([m, r, b]) => m === "POST" && r === "/command" && b.name === "RescanMovie"));
  assert.deepEqual(ok.movies().map((m) => m.path), ["/movies/A (2001)", "/movies/B (2002)", "/movies/C (2003)"]);
  assert.deepEqual(ok.roots().map((r) => r.path), ["/movies"]);
  assert.deepEqual(ok.cols().map((c) => c.rootFolderPath), ["/movies", "/movies"], "Sammlungen umgestellt (Umzug 29.11.)");
  const mm = ok.calls.find(([m, r]) => m === "PUT" && r === "/config/mediamanagement/1")[2];
  assert.equal(mm.recycleBin, "/movies/.stackpilot-papierkorb");
  assert.ok(ok.calls.some(([m, p]) => m === "mkdir" && p === "/mnt/HDDs/Movies/.stackpilot-papierkorb"));
  assert.deepEqual(ok.s.mediaReport, [{ name: "Radarr", moved: 2, files: 1, root: "/movies" }]);
  // zweiter Lauf: nichts mehr zu tun
  const before = ok.calls.length;
  await ok.s.alignMediaPaths();
  assert.ok(!ok.calls.slice(before).some(([m, r]) => m === "PUT" && r === "/movie/editor"));
});

test("Nach dem Umzug: offene ARR-Anmeldung wird erzwungen, Bazarr-Schlüssel aus config.yaml", async () => {
  const plan = { ...truenasPlan, spec: { ...truenasPlan.spec, selected: ["Radarr", "Prowlarr"] }, storage: {} };
  const s = new Services(plan, vaultOf({ "deployment:r:radarr": { username: "admin", password: "p".repeat(20), apiKey: "n".repeat(32) },
    "deployment:r:prowlarr": { username: "admin", password: "p".repeat(20), apiKey: "w".repeat(32) } }));
  const puts = [];
  s.arr = async (name, route, o = {}) => {
    if (route === "/config/host" && !o.method) return name === "Radarr" ? { authenticationMethod: "none", authenticationRequired: "disabledForLocalAddresses" }
      : { authenticationMethod: "forms", authenticationRequired: "enabled", username: "admin" };
    if (o.method === "PUT") puts.push([name, route, o.body]);
    if (route === "/rootfolder" || route === "/movie") return [];
    return {};
  };
  await s.alignMediaPaths();
  assert.deepEqual(s.authReport, ["Radarr"]);
  const put = puts.find(([n, r]) => n === "Radarr" && r === "/config/host")[2];
  assert.deepEqual([put.authenticationMethod, put.authenticationRequired, put.username], ["forms", "enabled", "admin"]);
  assert.ok(!puts.some(([n]) => n === "Prowlarr"), "schon geschützt → unverändert");
  const { readBazarrKey } = await import("./hexos-apps.js");
  assert.equal(readBazarrKey("general:\n  port: 6767\nauth:\n  type: null\n  apikey: " + "a1".repeat(16) + "\n  password: ''\n"), "a1".repeat(16));
  assert.throws(() => readBazarrKey("general:\n  apikey: x\n"), /Kein API-Schlüssel/);
});

test("Prowlarr-Anwendungen: fehlende NAS-Apps abschalten, nachinstallierte wieder einschalten", async () => {
  const plan = { ...truenasPlan, spec: { ...truenasPlan.spec, selected: ["Prowlarr", "Lidarr", "Radarr"] } };
  const s = new Services(plan, vaultOf());
  let apps = [
    { id: 1, name: "StackPilot Lidarr", syncLevel: "disabled" },
    { id: 2, name: "StackPilot Sonarr", syncLevel: "fullSync" },
    { id: 3, name: "StackPilot Radarr", syncLevel: "fullSync" },
    { id: 4, name: "Fremde App", syncLevel: "disabled" },
  ];
  s.arr = async (name, route, o = {}) => {
    if (route === "/applications") return structuredClone(apps);
    if (o.method === "PUT") { apps = apps.map((a) => "/applications/" + a.id === route ? o.body : a); return {}; }
    return {};
  };
  await s.alignProwlarrApps();
  assert.deepEqual(apps.map((a) => a.syncLevel), ["fullSync", "disabled", "fullSync", "disabled"]);
});
