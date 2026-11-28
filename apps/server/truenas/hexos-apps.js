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

/** Bekannte HexOS-/Katalog-Apps und ihr Web-Port im Container (Host-Port kommt aus app.query). */
export const HEXOS_APPS = {
  jellyfin: { container: 8096, kind: "jellyfin" },
  radarr: { container: 7878, kind: "arr" },
  sonarr: { container: 8989, kind: "arr" },
  prowlarr: { container: 9696, kind: "arr" },
  lidarr: { container: 8686, kind: "arr" },
  bazarr: { container: 6767, kind: "bazarr" },
  seerr: { container: 5055, kind: "seerr" },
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
    };
  }
  return out;
}
