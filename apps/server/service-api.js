import { mediaRoot, downloadPath, mediaLayout, hostPath, recycleBin } from "./media-paths.js";
import { stat, mkdir } from "node:fs/promises";
import { AdditionalServices, additionalNames } from "./additional-services.js";
import { relayRequest } from "./docker-io.js";
import { catalog } from "./catalog.js";
import { apps } from "../../packages/domain/apps.js";
import { serviceCredentials } from "./provision-files.js";
const ARR_KIND = { Sonarr: "tv", Radarr: "movies", Lidarr: "music" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export class Services {
  constructor(plan, vault, relay = null) {
    this.plan = plan;
    this.vault = vault;
    this.cookies = {};
    this.relay = relay;
    this.additional = new AdditionalServices(this);
  }
  credentials(name) {
    return serviceCredentials(
      this.vault,
      this.plan,
      ["Seerr", "Streamystats"].includes(name) ? "Jellyfin" : name,
    );
  }
  /**
   * Adresse und API-Schlüssel aller Apps, mit denen diese App laut Katalog verbunden wird
   * (packages/domain/apps.js, "linksTo"). Neue Adapter holen ihre Partner hierüber, statt
   * Schlüssel selbst zusammenzusuchen.
   */
  linksFor(name) {
    return Object.fromEntries(
      (apps[name]?.linksTo || [])
        .filter((target) => this.plan.spec.selected.includes(target))
        .map((target) => {
          const entry = catalog.services[target];
          const c = this.credentials(target);
          const url = this.appUrl(target);
          return [
            target,
            {
              url,
              apiKey: target === "qBittorrent" ? null : c.apiKey,
              username: target === "qBittorrent" ? c.username : null,
              password: target === "qBittorrent" ? c.password : null,
            },
          ];
        }),
    );
  }
  base(name) {
    // TrueNAS: die VPN-App veröffentlicht qBittorrent nur auf der Heimnetz-Adresse (nicht 127.0.0.1)
    if (this.plan.platform === "truenas" && name === "qBittorrent")
      return `http://${this.vault.get?.("truenas:vpn-settings")?.bind || this.plan.hostAddress}:${this.plan.ports[name]}`;
    return `http://127.0.0.1:${this.plan.ports[name]}`;
  }
  /**
   * Adresse, unter der ANDERE Apps diese App erreichen. Bisher: Docker-Name im gemeinsamen Netz
   * (qBittorrent hinter VPN: „gluetun“). TrueNAS/HexOS: jede App hat ihr eigenes Netz – dort über die
   * Heimnetz-Adresse des NAS und den Host-Port.
   */
  endpoint(name) {
    const entry = catalog.services[name];
    if (this.plan.platform === "truenas") return { host: this.plan.hostAddress, port: this.plan.ports[name] };
    return { host: name === "qBittorrent" && this.plan.spec.vpn ? "gluetun" : entry.slug, port: entry.port };
  }
  appUrl(name) {
    const e = this.endpoint(name);
    return `http://${e.host}:${e.port}`;
  }
  /** Alte Docker-Adresse (zum Erkennen von Verbindungen, die noch aus der Zeit vor dem Umzug stammen). */
  dockerUrl(name) {
    const entry = catalog.services[name];
    return `http://${name === "qBittorrent" && this.plan.spec.vpn ? "gluetun" : entry.slug}:${entry.port}`;
  }
  async request(
    name,
    route,
    { method = "GET", body, headers = {}, raw = false } = {},
  ) {
    const requestHeaders = {
      ...headers,
      ...(body !== undefined
        ? {
            "Content-Type":
              body instanceof URLSearchParams
                ? "application/x-www-form-urlencoded"
                : "application/json",
          }
        : {}),
    };
    const serialized =
      body === undefined
        ? undefined
        : body instanceof URLSearchParams
          ? body.toString()
          : JSON.stringify(body);
    let status, responseHeaders, text, transportError;
    if (this.relay) {
      const response = await relayRequest(this.relay, {
        url: `http://${name === "qBittorrent" && this.plan.spec.vpn ? "gluetun" : catalog.services[name].slug}:${catalog.services[name].port}${route}`,
        method,
        headers: requestHeaders,
        body: serialized,
        timeout: this.timeout || 45000,
      }).catch(() => {
        throw new Error(
          `${name}: interne API-Brücke bei ${route.split("?")[0]} fehlgeschlagen.`,
        );
      });
      transportError = response.error;
      status = response.status;
      responseHeaders = new Headers(response.headers);
      text = response.body;
    } else {
      const r = await fetch(this.base(name) + route, {
        method,
        headers: requestHeaders,
        body: serialized,
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      }).catch(() => {
        throw new Error(`${name}: Dienst ist nicht erreichbar.`);
      });
      status = r.status;
      responseHeaders = r.headers;
      text = await r.text();
    }
    if (status < 200 || status >= 300) {
      let detail = "", parsed;
      try {
        const errors = JSON.parse(text);
        if (text.length < 200000) parsed = errors;
        if (Array.isArray(errors))
          detail = errors
            .slice(0, 3)
            .map((e) => String(e.errorMessage || "").slice(0, 300))
            .join("; ");
      } catch {}
      for (const service of this.plan.spec.selected || [name]) {
        const c = this.credentials(service);
        for (const value of [c.password, c.apiKey, c.pendingApiKey])
          if (value) detail = detail.replaceAll(value, "[redacted]");
      }
      const error = new Error(
        `${name}: Dienstanfrage ${route.split("?")[0]} fehlgeschlagen (HTTP ${status}${transportError ? " · " + transportError : ""}). ${detail}`,
      );
      error.status = status;
      // Manche Apps liefern Ergebnisse auch bei Fehlercodes (z. B. Prowlarr testall: 400 + Liste)
      if (parsed !== undefined) Object.defineProperty(error, "body", { value: parsed, enumerable: false });
      throw error;
    }
    if (raw)
      return { status, headers: responseHeaders, text: async () => text };
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  arr(name, route, options = {}) {
    const version = name === "Prowlarr" || name === "Lidarr" ? "v1" : "v3";
    return this.request(name, `/api/${version}${route}`, {
      ...options,
      headers: {
        "X-Api-Key": this.credentials(name).apiKey,
        ...options.headers,
      },
    });
  }
  async qbit(route, body, retry = true) {
    if (!this.cookies.qbit) {
      const c = this.credentials("qBittorrent");
      const response = await this.request("qBittorrent", "/api/v2/auth/login", {
        method: "POST",
        body: new URLSearchParams({
          username: c.username,
          password: c.password,
        }),
        raw: true,
      });
      if (!["Ok.", ""].includes((await response.text()).trim()))
        throw new Error("qBittorrent: Anmeldung fehlgeschlagen.");
      const cookie = response.headers
        .get("set-cookie")
        ?.match(/\b(SID|QBT_SID_\d+)=([^;,\s]+)/);
      if (!cookie) throw new Error("qBittorrent: Sitzung fehlt.");
      this.cookies.qbit = cookie[1] + "=" + cookie[2];
    }
    try {
      return await this.request("qBittorrent", "/api/v2" + route, {
        method: body ? "POST" : "GET",
        body: body ? new URLSearchParams(body) : undefined,
        headers: { Cookie: this.cookies.qbit },
      });
    } catch (error) {
      if (retry && /HTTP (401|403)/.test(error.message)) {
        this.cookies.qbit = null;
        return this.qbit(route, body, false);
      }
      throw error;
    }
  }

  async wait(name) {
    const end = Date.now() + 180000;
    let last;
    while (Date.now() < end) {
      try {
        if (name === "Jellyfin") {
          await this.request(name, "/health");
          const info = await this.request(name, "/System/Info/Public");
          if (
            !info ||
            typeof info !== "object" ||
            typeof info.Version !== "string" ||
            typeof info.StartupWizardCompleted !== "boolean"
          )
            throw new Error(
              "Jellyfin: Startseite ist noch keine betriebsbereite API.",
            );
          if (!info.StartupWizardCompleted) {
            const config = await this.request(name, "/Startup/Configuration");
            if (
              !config ||
              typeof config !== "object" ||
              !("PreferredMetadataLanguage" in config)
            )
              throw new Error(
                "Jellyfin: Einrichtungs-API ist noch nicht bereit.",
              );
          }
        } else if (name === "Bazarr")
          await this.additional.bazarr("/system/status");
        else if (name === "Seerr") await this.request(name, "/api/v1/status");
        else if (name === "Streamystats")
          await this.request(name, "/api/health");
        else if (name === "qBittorrent") await this.qbit("/app/version");
        else await this.arr(name, "/system/status");
        return;
      } catch (e) {
        last = e;
        await sleep(1000);
      }
    }
    throw new Error(
      `${name}: innerhalb von 180 Sekunden nicht bereit. ${last?.message || ""}`,
    );
  }
  async configure(name) {
    if (additionalNames.includes(name)) return this.additional.configure(name);
    if (name === "Jellyfin") return this.jellyfin();
    if (name === "qBittorrent") {
      await this.qbit("/app/setPreferences", {
        json: JSON.stringify({
          save_path: downloadPath(this.plan, "complete"),
          temp_path: downloadPath(this.plan, "incomplete"),
          temp_path_enabled: true,
          ...(this.plan.spec.vpn ? { current_network_interface: "tun0" } : {}),
          locale: this.plan.spec.language === "Englisch" ? "en" : "de",
        }),
      });
      for (const [category, folder] of [
        ["stackpilot-tv", "tv"],
        ["stackpilot-movies", "movies"],
        ["stackpilot-music", "music"],
      ]) {
        const categories = await this.qbit("/torrents/categories");
        if (!categories[category])
          await this.qbit("/torrents/createCategory", {
            category,
            savePath: downloadPath(this.plan) + "/" + folder,
          });
      }
      return;
    }
    await this.ensureAuthentication(name, true);
    await this.ensureRootFolder(name);
  }
  /**
   * Anmeldung der ARR-App erzwingen (Formular, immer, StackPilots Zugangsdaten). force: immer schreiben (Einrichtung);
   * sonst nur, wenn sie offen ist – z. B. nach dem Umzug, weil die config.xml von HexOS „ohne Anmeldung“ vorgibt.
   */
  async ensureAuthentication(name, force = false) {
    const host = await this.arr(name, "/config/host");
    const credentials = this.credentials(name);
    if (!credentials?.password) return false; // ohne gespeichertes Passwort nichts ändern (z. B. reine Prüfskripte)
    if (!force && host.authenticationMethod === "forms" && host.authenticationRequired === "enabled" && host.username === credentials.username) return false;
    await this.arr(name, "/config/host", {
      method: "PUT",
      body: {
        ...host,
        authenticationMethod: "forms",
        authenticationRequired: "enabled",
        username: credentials.username,
        password: credentials.password,
        passwordConfirmation: credentials.password,
        analyticsEnabled: false,
        updateAutomatically: false,
      },
    });
    return true;
  }
  /** Medienordner der ARR-App anlegen, falls er fehlt (Pfad je Betriebsart, siehe media-paths.js). */
  async ensureRootFolder(name) {
    const folder = mediaRoot(this.plan, ARR_KIND[name]);
    if (!folder) return;
    const roots = await this.arr(name, "/rootfolder");
    if (!roots.some((r) => r.path === folder))
      await this.arr(name, "/rootfolder", {
        method: "POST",
        body:
          name === "Lidarr"
            ? {
                name: "Musik",
                path: folder,
                defaultMetadataProfileId: (
                  await this.arr(name, "/metadataprofile")
                )[0]?.id,
                defaultQualityProfileId: (
                  await this.arr(name, "/qualityprofile")
                )[0]?.id,
                defaultMonitorOption: "all",
                defaultNewItemMonitorOption: "all",
                defaultTags: [],
              }
            : { path: folder },
      });
  }
  /**
   * Übernommenen Bestand (Datenbank vom bisherigen Server) auf den HexOS-Medienordner umstellen – ohne Dateien zu
   * bewegen (Editor mit moveFiles=false), danach neu einlesen und Dateizahl vergleichen. Vorher wird geprüft, dass
   * jeder Ordner mit Dateien am neuen Ort liegt: Radarr/Sonarr entfernen beim Einlesen sonst die Dateieinträge.
   */
  async relocateLibrary(name) {
    const kind = ARR_KIND[name];
    const root = mediaRoot(this.plan, kind);
    const old = { movies: "/data/media/movies", tv: "/data/media/tv", music: "/data/media/music" }[kind];
    if (!root || root === old) return null;
    const [list, idsField, editor, rescan] = {
      Radarr: ["/movie", "movieIds", "/movie/editor", "RescanMovie"],
      Sonarr: ["/series", "seriesIds", "/series/editor", "RescanSeries"],
      Lidarr: ["/artist", "artistIds", "/artist/editor", "RescanFolders"],
    }[name];
    const files = (i) => (name === "Radarr" ? (i.hasFile ? 1 : 0) : Number(i.statistics?.episodeFileCount ?? i.statistics?.trackFileCount ?? 0) || 0);
    const items = await this.arr(name, list);
    const stale = items.filter((i) => typeof i.path === "string" && i.path.startsWith(old + "/"));
    const dropOldRoots = async () => {
      // Radarr-Sammlungen und Importlisten tragen eigene Medienordner – sonst meldet Radarr „Missing root folder“
      const moved = (p) => { const v = String(p || "").replace(/\/+$/, ""); return v === old || v.startsWith(old + "/") ? root + v.slice(old.length) : null; };
      const refs = [...(name === "Radarr" ? [["/collection"]] : []), ["/importlist"]];
      for (const [route] of refs)
        for (const row of [].concat(await this.arr(name, route).catch(() => [])).filter((r) => r && r.id != null)) {
          const to = moved(row.rootFolderPath);
          if (to) await this.arr(name, `${route}/${row.id}`, { method: "PUT", body: { ...row, rootFolderPath: to } });
        }
      for (const r of await this.arr(name, "/rootfolder"))
        if (String(r.path || "").replace(/\/+$/, "") === old) await this.arr(name, "/rootfolder/" + r.id, { method: "DELETE" });
      const mm = await this.arr(name, "/config/mediamanagement").catch(() => null);
      if (mm && String(mm.recycleBin || "").startsWith("/data/")) {
        const bin = recycleBin(this.plan, name) || "";
        const host = bin && hostPath(this.plan, bin);
        if (host) await (this.fs?.mkdir || mkdir)(host, { recursive: true, mode: 0o750 });
        await this.arr(name, `/config/mediamanagement${mm.id ? "/" + mm.id : ""}`, { method: "PUT", body: { ...mm, recycleBin: host ? bin : "" } });
      }
    };
    if (!stale.length) { await dropOldRoots(); return null; }
    const missing = [];
    for (const i of stale.filter((x) => files(x) > 0)) {
      const host = hostPath(this.plan, root + i.path.slice(old.length));
      if (!host) throw new Error(`${name}: Medienordner ${root} ist für StackPilot nicht eingebunden – ohne Prüfung wird nichts umgestellt.`);
      if (!(await (this.fs?.stat || stat)(host).then((s) => s.isDirectory(), () => false))) missing.push(i.title || i.artistName || i.path);
    }
    if (missing.length)
      throw new Error(`${name}: ${missing.length} Ordner fehlen unter ${root} (z. B. ${missing.slice(0, 3).join(", ")}) – zuerst die Medien kopieren. Nichts umgestellt.`);
    const before = stale.reduce((a, i) => a + files(i), 0);
    await this.arr(name, editor, { method: "PUT", body: { [idsField]: stale.map((i) => i.id), rootFolderPath: root, moveFiles: false } });
    const command = await this.arr(name, "/command", { method: "POST", body: { name: rescan } });
    for (let n = 0; n < 300; n++) {
      const c = await this.arr(name, "/command/" + command.id);
      if (c.status === "completed") break;
      if (["failed", "aborted", "cancelled"].includes(c.status)) throw new Error(`${name}: Einlesen nach dem Umstellen fehlgeschlagen.`);
      await new Promise((r) => setTimeout(r, this.pollMs ?? 2000));
    }
    const ids = new Set(stale.map((i) => i.id));
    const after = (await this.arr(name, list)).filter((i) => ids.has(i.id));
    if (after.some((i) => !String(i.path || "").startsWith(root + "/")))
      throw new Error(`${name}: Nicht alle Einträge stehen jetzt unter ${root}.`);
    const found = after.reduce((a, i) => a + files(i), 0);
    if (found < before) throw new Error(`${name}: nach dem Umstellen ${found} statt ${before} Dateien erkannt – bitte prüfen.`);
    await dropOldRoots();
    return { name, moved: stale.length, files: found, root };
  }
  /**
   * TrueNAS nach dem Umzug: Medien- und Downloadpfade aufs HexOS-Schema ziehen (eigener qBittorrent,
   * ARR-Medienordner, Pfadzuordnung, falls eine ARR-App den Downloadordner unter anderem Pfad sieht).
   * Bestehende Bibliothekseinträge bleiben; alte Medienordner werden nicht gelöscht.
   */
  async alignMediaPaths() {
    if (this.plan.platform !== "truenas") return;
    const sel = (n) => this.plan.spec.selected.includes(n);
    if (sel("qBittorrent")) {
      const prefs = await this.qbit("/app/preferences");
      const want = { save_path: downloadPath(this.plan, "complete"), temp_path: downloadPath(this.plan, "incomplete") };
      if (prefs.save_path !== want.save_path || prefs.temp_path !== want.temp_path || prefs.temp_path_enabled !== true)
        await this.qbit("/app/setPreferences", { json: JSON.stringify({ ...want, temp_path_enabled: true }) });
      const categories = await this.qbit("/torrents/categories");
      for (const [category, folder] of [["stackpilot-tv", "tv"], ["stackpilot-movies", "movies"], ["stackpilot-music", "music"]]) {
        const savePath = downloadPath(this.plan) + "/" + folder;
        if (!categories[category]) await this.qbit("/torrents/createCategory", { category, savePath });
        else if (categories[category].savePath !== savePath) await this.qbit("/torrents/editCategory", { category, savePath });
      }
    }
    this.mediaReport = [];
    // Nach dem Umzug: HexOS startet die ARR-Apps ohne Anmeldung (config.xml) – wieder erzwingen
    this.authReport = [];
    for (const name of ["Sonarr", "Radarr", "Lidarr", "Prowlarr"].filter(sel))
      if (await this.ensureAuthentication(name)) this.authReport.push(name);
    for (const name of ["Sonarr", "Radarr", "Lidarr"].filter(sel)) {
      await this.ensureRootFolder(name);
      const moved = await this.relocateLibrary(name);
      if (moved) this.mediaReport.push(moved);
      const view = this.plan.storage?.views?.[name];
      const own = mediaLayout(this.plan).container.downloads;
      if (!sel("qBittorrent") || !view || view === own) continue;
      // Die ARR-App sieht den Downloadordner unter anderem Pfad als qBittorrent → Pfadzuordnung
      const host = this.endpoint("qBittorrent").host;
      const rows = await this.arr(name, "/remotepathmapping");
      const remotePath = own + "/", localPath = view + "/";
      const mine = rows.find((r) => r.host === host && r.remotePath === remotePath);
      if (!mine) await this.arr(name, "/remotepathmapping", { method: "POST", body: { host, remotePath, localPath } });
      else if (mine.localPath !== localPath)
        await this.arr(name, "/remotepathmapping/" + mine.id, { method: "PUT", body: { ...mine, localPath } });
    }
  }
  async jellyfin() {
    const credentials = this.credentials("Jellyfin");
    let login;
    const authHeader =
      'MediaBrowser Client="StackPilot", Device="Server", DeviceId="stackpilot", Version="0.1.0"';
    const info = await this.request("Jellyfin", "/System/Info/Public");
    if (!info.StartupWizardCompleted) {
      await this.request("Jellyfin", "/Startup/User");
      try {
        await this.request("Jellyfin", "/Startup/User", {
          method: "POST",
          body: { Name: credentials.username, Password: credentials.password },
        });
      } catch (error) {
        // On resume, the user may already have been created before the checkpoint.
        try {
          login = await this.request("Jellyfin", "/Users/AuthenticateByName", {
            method: "POST",
            headers: { Authorization: authHeader },
            body: { Username: credentials.username, Pw: credentials.password },
          });
        } catch {
          throw error;
        }
      }
      await this.request("Jellyfin", "/Startup/Configuration", {
        method: "POST",
        body: {
          UICulture: this.plan.spec.language === "Englisch" ? "en-US" : "de-DE",
          MetadataCountryCode: "AT",
          PreferredMetadataLanguage:
            this.plan.spec.language === "Englisch" ? "en" : "de",
        },
      });
      await this.request("Jellyfin", "/Startup/RemoteAccess", {
        method: "POST",
        body: { EnableRemoteAccess: false, EnableAutomaticPortMapping: false },
      });
      await this.request("Jellyfin", "/Startup/Complete", { method: "POST" });
    }
    login = await this.request("Jellyfin", "/Users/AuthenticateByName", {
      method: "POST",
      headers: { Authorization: authHeader },
      body: { Username: credentials.username, Pw: credentials.password },
    });
    const headers = {
      Authorization: authHeader + `, Token="${login.AccessToken}"`,
    };
    this.cookies.jellyfin = headers;
    const libraries = await this.request(
      "Jellyfin",
      "/Library/VirtualFolders",
      { headers },
    );
    for (const [name, type, folder] of [
      ["Filme", "movies", "movies"],
      ["Serien", "tvshows", "tv"],
      ["Musik", "music", "music"],
    ])
      if (
        !libraries.some((l) => l.Locations?.includes(mediaRoot(this.plan, folder)))
      )
        await this.request(
          "Jellyfin",
          "/Library/VirtualFolders?" +
            new URLSearchParams({
              name,
              collectionType: type,
              refreshLibrary: "false",
            }),
          {
            method: "POST",
            headers,
            body: {
              LibraryOptions: {
                EnableRealtimeMonitor: true,
                PathInfos: [{ Path: mediaRoot(this.plan, folder) }],
                PreferredMetadataLanguage:
                  this.plan.spec.language === "Englisch" ? "en" : "de",
                MetadataCountryCode: "AT",
              },
            },
          },
        );
    // Übernommene Medien liegen schon vor dem Anlegen der Bibliotheken im Ordner; die
    // Ordnerüberwachung meldet nur spätere Änderungen. Deshalb einmal vollständig einlesen.
    if (this.plan.adoptedData)
      await this.request("Jellyfin", "/Library/Refresh", { method: "POST", headers });
  }
  async connect() {
    await this.alignMediaPaths();
    if (this.plan.spec.selected.includes("qBittorrent"))
      for (const name of ["Sonarr", "Radarr", "Lidarr"].filter((n) =>
        this.plan.spec.selected.includes(n),
      )) {
        const nameLabel = "StackPilot qBittorrent";
        const existing = await this.arr(name, "/downloadclient");
        this.vault.ensure(
          `snapshot:${this.plan.id}:${name.toLowerCase()}:downloadclients`,
          () => existing,
        );
        const client = existing.find((c) => c.name === nameLabel);
        const target = this.endpoint("qBittorrent");
        const field = client?.fields.find((f) => f.name === "host");
        const portField = client?.fields.find((f) => f.name === "port");
        // VPN-Umstellung oder Umzug auf TrueNAS: eigenen Downloadclient auf die neue Adresse setzen
        if (client && (this.plan.vpnTransition || this.plan.platform === "truenas") &&
            (field?.value !== target.host || portField?.value !== target.port)) {
          if (!["qbittorrent", "gluetun", target.host].includes(field?.value))
            throw new Error(
              `${name}: manueller Downloadclient-Host wird nicht überschrieben.`,
            );
          const updated = {
            ...client,
            fields: client.fields.map((f) =>
              f.name === "host" ? { ...f, value: target.host } : f.name === "port" ? { ...f, value: target.port } : f,
            ),
          };
          await this.arr(name, "/downloadclient/test", {
            method: "POST",
            body: updated,
          });
          await this.arr(name, "/downloadclient/" + client.id, {
            method: "PUT",
            body: updated,
          });
        }
        if (!client) {
          const schema = (await this.arr(name, "/downloadclient/schema")).find(
            (s) => s.implementation === "QBittorrent",
          );
          if (!schema)
            throw new Error(`${name}: qBittorrent-Adapter nicht angeboten.`);
          const c = this.credentials("qBittorrent");
          const fields = {
            host: this.endpoint("qBittorrent").host,
            port: this.endpoint("qBittorrent").port,
            useSsl: false,
            urlBase: "",
            username: c.username,
            password: c.password,
            tvCategory: "stackpilot-tv",
            movieCategory: "stackpilot-movies",
            musicCategory: "stackpilot-music",
            recentTvPriority: 0,
            olderTvPriority: 0,
            initialState: 0,
          };
          const body = {
            ...schema,
            id: undefined,
            name: nameLabel,
            enable: true,
            priority: 1,
            removeCompletedDownloads: false,
            removeFailedDownloads: false,
            fields: schema.fields.map((f) => ({
              ...f,
              value: fields[f.name] ?? f.value,
            })),
          };
          await this.arr(name, "/downloadclient/test", {
            method: "POST",
            body,
          });
          await this.arr(name, "/downloadclient", { method: "POST", body });
        }
      }
    if (this.plan.spec.selected.includes("Prowlarr"))
      for (const name of ["Sonarr", "Radarr", "Lidarr"].filter((n) =>
        this.plan.spec.selected.includes(n),
      )) {
        const label = "StackPilot " + name;
        const existing = await this.arr("Prowlarr", "/applications");
        this.vault.ensure(
          `snapshot:${this.plan.id}:prowlarr:applications`,
          () => existing,
        );
        const app = existing.find((a) => a.name === label);
        const urls = { prowlarrUrl: this.appUrl("Prowlarr"), baseUrl: this.appUrl(name) };
        if (app && this.plan.platform === "truenas") {
          // Umzug: Adressen der Anwendung in Prowlarr nachziehen (Schlüssel/Einstellungen bleiben)
          const val = (n) => app.fields.find((f) => f.name === n)?.value;
          if (val("prowlarrUrl") !== urls.prowlarrUrl || val("baseUrl") !== urls.baseUrl || val("apiKey") !== this.credentials(name).apiKey) {
            const updated = { ...app, fields: app.fields.map((f) =>
              f.name in urls ? { ...f, value: urls[f.name] } : f.name === "apiKey" ? { ...f, value: this.credentials(name).apiKey } : f) };
            await this.arr("Prowlarr", "/applications/test", { method: "POST", body: updated });
            await this.arr("Prowlarr", "/applications/" + app.id, { method: "PUT", body: updated });
          }
        }
        if (!app) {
          const schema = (
            await this.arr("Prowlarr", "/applications/schema")
          ).find((s) => s.implementation === name);
          if (!schema) throw new Error(`Prowlarr: ${name}-Adapter fehlt.`);
          const values = {
            prowlarrUrl: urls.prowlarrUrl,
            baseUrl: urls.baseUrl,
            apiKey: this.credentials(name).apiKey,
            syncLevel: "fullSync",
          };
          const body = {
            ...schema,
            id: undefined,
            name: label,
            syncLevel: "fullSync",
            fields: schema.fields.map((f) => ({
              ...f,
              value: values[f.name] ?? f.value,
            })),
          };
          await this.arr("Prowlarr", "/applications/test", {
            method: "POST",
            body,
          });
          await this.arr("Prowlarr", "/applications", { method: "POST", body });
        }
      }
    await this.alignProwlarrApps();
    await this.additional.connect();
  }
  /**
   * TrueNAS: Prowlarr-Anwendungen für Apps, die es auf dem NAS nicht (mehr) gibt, abschalten statt löschen –
   * und wieder einschalten, sobald die App (z. B. Lidarr) auf dem NAS nachinstalliert ist.
   */
  async alignProwlarrApps() {
    if (this.plan.platform !== "truenas" || !this.plan.spec.selected.includes("Prowlarr")) return;
    for (const app of await this.arr("Prowlarr", "/applications")) {
      const m = /^StackPilot (Sonarr|Radarr|Lidarr)$/.exec(app.name || "");
      if (!m) continue;
      const wanted = this.plan.spec.selected.includes(m[1]);
      if (!wanted && app.syncLevel !== "disabled")
        await this.arr("Prowlarr", "/applications/" + app.id, { method: "PUT", body: { ...app, syncLevel: "disabled" } });
      else if (wanted && app.syncLevel === "disabled")
        await this.arr("Prowlarr", "/applications/" + app.id, { method: "PUT", body: { ...app, syncLevel: "fullSync" } });
    }
  }
  async verifyQbit() {
    const p = await this.qbit("/app/preferences");
    if (p.web_ui_username !== this.plan.spec.username)
      throw new Error("qBittorrent: Benutzername stimmt nicht.");
    if (this.plan.spec.vpn && p.current_network_interface !== "tun0")
      throw new Error(
        "qBittorrent ist nicht an das VPN-Interface gebunden.",
      );
    const categories = await this.qbit("/torrents/categories");
    for (const [category, folder] of [
      ["stackpilot-tv", "tv"],
      ["stackpilot-movies", "movies"],
      ["stackpilot-music", "music"],
    ])
      if (
        categories[category]?.savePath !==
        downloadPath(this.plan) + "/" + folder
      )
        throw new Error(
          "qBittorrent: Downloadkategorie fehlt oder hat einen anderen Pfad.",
        );
  }
  async verify() {
    const checks = [];
    for (const name of this.plan.spec.selected) {
      if (additionalNames.includes(name)) await this.additional.verify(name);
      else if (name === "Jellyfin") {
        const credentials = this.credentials("Jellyfin");
        const authHeader =
          'MediaBrowser Client="StackPilot", Device="Server", DeviceId="stackpilot", Version="0.1.0"';
        const login = await this.request(
          "Jellyfin",
          "/Users/AuthenticateByName",
          {
            method: "POST",
            headers: { Authorization: authHeader },
            body: { Username: credentials.username, Pw: credentials.password },
          },
        );
        this.cookies.jellyfin = {
          Authorization: authHeader + `, Token="${login.AccessToken}"`,
        };
        const folders = await this.request(name, "/Library/VirtualFolders", {
          headers: this.cookies.jellyfin,
        });
        if (
          !["movies", "tv", "music"].every((folder) =>
            folders.some((f) => f.Locations?.includes(mediaRoot(this.plan, folder))),
          )
        )
          throw new Error("Jellyfin: Bibliotheken fehlen.");
      } else if (name === "qBittorrent") {
        await this.verifyQbit();
      } else {
        const h = await this.arr(name, "/config/host");
        if (
          h.authenticationMethod !== "forms" ||
          h.username !== this.plan.spec.username
        )
          throw new Error(
            `${name}: Authentifizierung ist nicht fertig eingerichtet.`,
          );
        const root = mediaRoot(this.plan, ARR_KIND[name]);
        if (root) {
          const folders = await this.arr(name, "/rootfolder");
          if (!folders.some((f) => f.path === root && f.accessible !== false))
            throw new Error(
              `${name}: Medienordner fehlt oder ist nicht zugänglich.`,
            );
        }
        if (name === "Prowlarr") {
          const apps = await this.arr(name, "/applications");
          for (const target of ["Sonarr", "Radarr", "Lidarr"].filter((n) =>
            this.plan.spec.selected.includes(n),
          )) {
            const app = apps.find((a) => a.name === "StackPilot " + target);
            if (!app)
              throw new Error(`Prowlarr: Verbindung zu ${target} fehlt.`);
            await this.arr(name, "/applications/test", {
              method: "POST",
              body: app,
            });
          }
        }
        if (
          this.plan.spec.selected.includes("qBittorrent") &&
          name !== "Prowlarr"
        ) {
          const clients = await this.arr(name, "/downloadclient");
          const client = clients.find(
            (c) => c.name === "StackPilot qBittorrent",
          );
          if (!client) throw new Error(`${name}: Downloadclient fehlt.`);
          await this.arr(name, "/downloadclient/test", {
            method: "POST",
            body: client,
          });
        }
      }
      checks.push({
        service: name,
        status: "passed",
        scope:
          "API, Konten und konfigurierte Verbindungen; kein Medien-Download",
      });
    }
    return checks;
  }
}
