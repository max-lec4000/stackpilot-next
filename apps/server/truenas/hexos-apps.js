// Von HexOS/TrueNAS installierte Apps übernehmen (Phase A2, Probe P3-Nachtrag).
// HexOS verdrahtet seine Apps, indem es die API-Schlüssel aus den App-Ordnern liest. StackPilot macht
// es genauso: Der Konfig-Ordner der App wird nur lesend in StackPilot eingebunden. Katalog-ARR-Apps
// starten ohne Anmeldung (AuthenticationMethod=None) – das meldet StackPilot und stellt es um.

const tag = (xml, name) => {
  const m = String(xml).match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return m ? m[1].trim() : null;
};

/** config.xml von Sonarr/Radarr/Lidarr/Prowlarr auswerten (Schlüssel bleibt im Rückgabewert, nie loggen). */
export function readArrConfig(xml) {
  const apiKey = tag(xml, "ApiKey");
  if (!apiKey || !/^[a-f0-9]{32}$/i.test(apiKey)) throw Error("Kein gültiger API-Schlüssel in config.xml.");
  const method = tag(xml, "AuthenticationMethod") || "None";
  const required = tag(xml, "AuthenticationRequired") || "Enabled";
  return {
    apiKey,
    urlBase: tag(xml, "UrlBase") || "",
    authentication: { method, required, open: method === "None" || method === "External" || required === "DisabledForLocalAddresses" },
  };
}

/** Bazarr: API-Schlüssel aus config/config.yaml (Abschnitt auth, apikey). */
export function readBazarrKey(yaml) {
  const m = /^auth:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+apikey:[ \t]*['"]?([A-Za-z0-9]{20,64})['"]?[ \t]*$/m.exec(String(yaml));
  if (!m) throw Error("Kein API-Schlüssel in config.yaml.");
  return m[1];
}

/** Bekannte HexOS-/Katalog-Apps und ihr Web-Port im Container (Host-Port kommt aus app.query). */
export const HEXOS_APPS = {
  jellyfin: { container: 8096, kind: "jellyfin" },
  radarr: { container: 7878, kind: "arr" },
  sonarr: { container: 8989, kind: "arr" },
  prowlarr: { container: 9696, kind: "arr" },
  lidarr: { container: 8686, kind: "arr" },
  bazarr: { container: 6767, kind: "bazarr" },
  seerr: { container: 5055, kind: "seerr" },
  // keine Katalog-App: beim Umzug als eigene App „streamystats“ (gleiches Abbild, Daten aus dem bisherigen Server)
  streamystats: { container: 3000, kind: "streamystats" },
};

/** Aus der App-Liste (summarize) die HexOS-Medien-Apps mit lokaler Adresse ermitteln. */
export function discoverMediaApps(apps) {
  const out = {};
  for (const app of apps) {
    const def = HEXOS_APPS[app.name];
    if (!def || app.managed) continue;
    // Katalog-Apps hören teils auf dem Standardport (Jellyfin 8096), teils auf dem Host-Port selbst
    // (Radarr/Sonarr der TrueNAS-Community: 30025:30025). Sonst: der einzige TCP-Port der App.
    const tcp = app.ports.filter((p) => p.protocol !== "udp");
    const port = tcp.find((p) => p.container === def.container) || tcp.find((p) => p.container === p.host)
      || (new Set(tcp.map((p) => p.host)).size === 1 ? tcp[0] : null);
    out[app.name] = {
      kind: def.kind,
      state: app.state,
      url: port ? `http://127.0.0.1:${port.host}` : null,
      configDirs: app.hostPaths,
      mounts: app.mounts || [],
    };
  }
  return out;
}

/** Wo sieht eine App einen NAS-Ordner? (Container-Pfad über ihre Einbindungen; null = gar nicht) */
export function containerView(mounts, hostDir) {
  let best = null;
  for (const m of mounts || []) {
    const src = m.source.replace(/\/+$/, "");
    if (hostDir !== src && !hostDir.startsWith(src + "/")) continue;
    if (!best || src.length > best.src.length) best = { src, dest: m.destination.replace(/\/+$/, "") };
  }
  return best ? best.dest + hostDir.slice(best.src.length) : null;
}

const MEDIA_MOUNTS = { movies: "/movies", tv: "/shows", music: "/music" };
const KIND_APPS = { movies: ["jellyfin", "radarr"], tv: ["jellyfin", "sonarr"], music: ["jellyfin", "lidarr"] };
const ARR_APPS = { Radarr: ["radarr", "movies"], Sonarr: ["sonarr", "tv"], Lidarr: ["lidarr", "music"] };

/**
 * Speicherorte nach HexOS-Schema: NAS-Ordner der Bibliotheken (aus den Einbindungen /movies, /shows, /music von
 * Jellyfin/ARR), Download-Ordner (StackPilots VPN-App) und wie jede ARR-App diesen Download-Ordner sieht.
 */
export function discoverStorage(media, downloads) {
  const storage = { views: {} }, problems = [];
  for (const [kind, dest] of Object.entries(MEDIA_MOUNTS)) {
    const sources = new Set();
    for (const app of KIND_APPS[kind]) for (const m of media[app]?.mounts || []) if (m.destination.replace(/\/+$/, "") === dest) sources.add(m.source.replace(/\/+$/, ""));
    if (sources.size > 1) problems.push(`${dest}: Apps binden verschiedene NAS-Ordner ein (${[...sources].join(", ")})`);
    if (sources.size) storage[kind] = [...sources][0];
  }
  if (typeof downloads === "string") storage.downloads = downloads.replace(/\/+$/, "");
  for (const [name, [app, kind]] of Object.entries(ARR_APPS)) {
    const m = media[app];
    if (!m) continue;
    if (!m.mounts.some((x) => x.destination.replace(/\/+$/, "") === MEDIA_MOUNTS[kind]))
      problems.push(`${app}: Medienordner ${MEDIA_MOUNTS[kind]} ist nicht eingebunden`);
    if (!storage.downloads) continue;
    const view = containerView(m.mounts, storage.downloads);
    if (!view) problems.push(`${app}: sieht den Download-Ordner von StackPilot nicht – in HexOS den Download-Ordner einbinden`);
    else storage.views[name] = view;
  }
  return { storage, problems };
}
