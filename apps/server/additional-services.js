import { catalog } from "./catalog.js";
import { mediaRoot } from "./media-paths.js";
import { randomBytes } from "node:crypto";
import { JellyfinAdapter } from "./adapters/jellyfin.js";
export const additionalNames = ["Bazarr", "Seerr", "Streamystats"];
const jfHeader = (device) =>
  `MediaBrowser Client="StackPilot", Device="${device}", DeviceId="stackpilot-${device}", Version="0.1.0"`;
export class AdditionalServices {
  constructor(services) {
    this.s = services;
  }
  async jellyfinLogin(device) {
    const c = this.s.credentials("Jellyfin");
    return this.s.request("Jellyfin", "/Users/AuthenticateByName", {
      method: "POST",
      headers: { Authorization: jfHeader(device) },
      body: { Username: c.username, Pw: c.password },
    });
  }
  /** Adresse einer Partner-App (siehe Services.endpoint); ohne TrueNAS wie bisher der Docker-Name. */
  endpoint(name) {
    if (typeof this.s.endpoint === "function") return this.s.endpoint(name);
    return { host: catalog.services[name].slug, port: catalog.services[name].port };
  }
  dockerUrl(name) {
    return `http://${catalog.services[name].slug}:${catalog.services[name].port}`;
  }
  url(name) {
    const e = this.endpoint(name);
    return `http://${e.host}:${e.port}`;
  }
  bazarr(route, options = {}) {
    return this.s.request("Bazarr", "/api" + route, {
      ...options,
      headers: {
        "X-API-KEY": this.s.credentials("Bazarr").apiKey,
        ...options.headers,
      },
    });
  }
  async seerrLogin() {
    if (this.s.cookies.seerr) return;
    // TrueNAS: Seerrs eigener API-Schlüssel (aus dessen Konfig-Ordner übernommen) – funktioniert auch,
    // solange Seerr Jellyfin noch unter der alten Adresse sucht (Anmeldung über Jellyfin ginge dann nicht).
    const apiKey = this.s.plan.platform === "truenas" ? this.s.vault?.get?.("truenas:seerr-api-key") : null;
    if (apiKey) { this.s.cookies.seerr = null; this.seerrApiKey = apiKey; return; }
    const settings = await this.s.request("Seerr", "/api/v1/settings/public");
    const c = this.s.credentials("Jellyfin");
    const response = await this.s.request("Seerr", "/api/v1/auth/jellyfin", {
      method: "POST",
      raw: true,
      body: {
        username: c.username,
        password: c.password,
        ...(!settings.mediaServerType || settings.mediaServerType === 4
          ? {
              hostname: this.endpoint("Jellyfin").host,
              port: this.endpoint("Jellyfin").port,
              useSsl: false,
              urlBase: "",
              serverType: 2,
            }
          : {}),
      },
    });
    const cookie = response.headers
      .get("set-cookie")
      ?.match(/(?:^|,\s*)(connect\.sid|seerr\.sid|jellyseerr\.sid)=([^;]+)/);
    if (!cookie) throw new Error("Seerr: Anmeldung liefert keine Sitzung.");
    this.s.cookies.seerr = cookie[1] + "=" + cookie[2];
  }
  async seerr(route, options = {}) {
    await this.seerrLogin();
    const send = () =>
      this.s.request("Seerr", "/api/v1" + route, {
        ...options,
        headers: { ...(this.seerrApiKey ? { "X-Api-Key": this.seerrApiKey } : { Cookie: this.s.cookies.seerr }), ...options.headers },
      });
    try {
      return await send();
    } catch (error) {
      if (!/HTTP 401/.test(error.message) || this.seerrApiKey) throw error;
      delete this.s.cookies.seerr;
      await this.seerrLogin();
      return send();
    }
  }
  async configure(name) {
    if (name === "Bazarr") {
      const c = this.s.credentials(name);
      await this.s.request(name, "/api/system/account", {
        method: "POST",
        body: new URLSearchParams({
          action: "login",
          username: c.username,
          password: c.password,
        }),
      });
    } else if (name === "Seerr") await this.seerrLogin();
    // Streamystats is initialized in connect(), after all partners are ready.
  }
  async connectBazarr() {
    const current = await this.bazarr("/system/settings");
    const values = {};
    for (const name of ["Sonarr", "Radarr"].filter((n) =>
      this.s.plan.spec.selected.includes(n),
    )) {
      const section = name.toLowerCase(),
        before = current[section] || {};
      const enabled = current.general?.["use_" + section];
      const target = this.endpoint(name);
      if (enabled) {
        const ours = before.ip === section || before.ip === target.host;
        if (!ours || (before.apikey !== this.s.credentials(name).apiKey && this.s.plan.platform !== "truenas"))
          throw new Error(
            `Bazarr: vorhandene ${name}-Verbindung wird nicht überschrieben.`,
          );
        // Umzug auf TrueNAS: eigene Verbindung auf NAS-Adresse und neuen Schlüssel nachziehen
        if (this.s.plan.platform !== "truenas" ||
            (before.ip === target.host && Number(before.port) === target.port && before.apikey === this.s.credentials(name).apiKey))
          continue;
      }
      Object.assign(values, {
        [`settings-general-use_${section}`]: "true",
        [`settings-${section}-ip`]: target.host,
        [`settings-${section}-port`]: String(target.port),
        [`settings-${section}-base_url`]: "/",
        [`settings-${section}-ssl`]: "false",
        [`settings-${section}-apikey`]: this.s.credentials(name).apiKey,
      });
    }
    if (Object.keys(values).length) {
      this.s.vault.ensure(
        `snapshot:${this.s.plan.id}:bazarr:settings`,
        () => current,
      );
      await this.bazarr("/system/settings", {
        method: "POST",
        body: new URLSearchParams(values),
      });
    }
  }
  async jellyfinKeyWorks(token) {
    if (!/^[a-f0-9]{32}$/i.test(token || "")) return false;
    try {
      await this.s.request("Jellyfin", "/System/Info", { headers: { Authorization: `MediaBrowser Token="${token}"` } });
      return true;
    } catch (error) {
      if ([401, 403].includes(error.status)) return false;
      throw error;
    }
  }
  /** Neuer Jellyfin-Anwendungsschlüssel für Seerr (nur wenn er zum selben Jellyfin-Server gehört). */
  async issueSeerrJellyfinKey(serverId) {
    const admin = await this.jellyfinLogin("seerr-umzug");
    const jellyfin = new JellyfinAdapter(this.s, { Authorization: `MediaBrowser Token="${admin.AccessToken}"` });
    try {
      const rows = await jellyfin.createApiKey("StackPilot Seerr " + randomBytes(12).toString("hex"));
      const token = rows[0]?.AccessToken;
      if (rows.length !== 1 || !/^[a-f0-9]{32}$/i.test(token || ""))
        throw Error("Jellyfin hat keinen eindeutigen Seerr-Anwendungsschlüssel ausgegeben.");
      const info = await jellyfin.systemInfoAs({ Authorization: `MediaBrowser Token="${token}"` });
      const norm = (id) => String(id || "").replaceAll("-", "").toLowerCase();
      if (serverId && norm(info?.Id) !== norm(serverId)) {
        await jellyfin.revokeApiKey(token);
        throw Error("Seerr war mit einem anderen Jellyfin-Server verbunden – Jellyfin-Daten zuerst übernehmen.");
      }
      return token;
    } finally {
      await jellyfin.logout();
    }
  }
  async connectSeerr() {
    await this.seerrLogin();
    if (this.s.plan.platform === "truenas") {
      // Umzug: Seerrs Jellyfin-Adresse auf die NAS-Adresse nachziehen (Rest der Einstellungen bleibt).
      // Seerr prüft beim Speichern die Verbindung mit seinem Jellyfin-Schlüssel; ist der ungültig, gibt
      // StackPilot einen neuen Anwendungsschlüssel aus. Nur beschreibbare Felder senden (name, serverId,
      // libraries … sind schreibgeschützt).
      const jf = await this.seerr("/settings/jellyfin");
      const t = this.endpoint("Jellyfin");
      const apiKey = (await this.jellyfinKeyWorks(jf?.apiKey)) ? null : await this.issueSeerrJellyfinKey(jf?.serverId);
      if (jf && (jf.ip !== t.host || Number(jf.port) !== t.port || apiKey))
        await this.seerr("/settings/jellyfin", { method: "POST", body: {
          ip: t.host, port: t.port, useSsl: false, urlBase: jf.urlBase || "", ...(apiKey ? { apiKey } : {}) } });
    }
    if (!this.s.plan.existing?.includes("Seerr")) {
      await this.seerr("/settings/jellyfin/library/sync", { method: "POST" });
      const libraries = await this.seerr("/settings/jellyfin/library");
      for (const lib of libraries.filter((l) => !l.enabled))
        await this.seerr("/settings/jellyfin/library/" + lib.id, {
          method: "PUT",
          body: { enabled: true },
        });
    }
    for (const name of ["Sonarr", "Radarr"].filter((n) =>
      this.s.plan.spec.selected.includes(n),
    )) {
      const route = "/settings/" + name.toLowerCase();
      const before = await this.seerr(route);
      this.s.vault.ensure(
        `snapshot:${this.s.plan.id}:seerr:${name.toLowerCase()}`,
        () => before,
      );
      const mine = before.find((c) => c.name === "StackPilot " + name);
      if (mine && this.s.plan.platform === "truenas") {
        // Umzug: Adresse und Schlüssel der ARR-App in Seerr nachziehen
        const t = this.endpoint(name);
        const apiKey = this.s.credentials(name).apiKey;
        // Medienordner aufs HexOS-Schema (/movies, /shows), wenn noch der bisherige Docker-Pfad eingetragen ist
        const activeDirectory = mediaRoot(this.s.plan, name === "Sonarr" ? "tv" : "movies");
        const moveDir = mine.activeDirectory !== activeDirectory && String(mine.activeDirectory || "").startsWith("/data/media/");
        if (mine.hostname !== t.host || mine.port !== t.port || mine.apiKey !== apiKey || moveDir) {
          const { id: _id, ...fields } = mine; // id ist in Seerr schreibgeschützt
          const body = { ...fields, hostname: t.host, port: t.port, apiKey, ...(moveDir ? { activeDirectory } : {}) };
          await this.seerr(route + "/test", { method: "POST", body });
          await this.seerr(route + "/" + mine.id, { method: "PUT", body });
        }
      }
      if (mine) continue;
      const profiles = await this.s.arr(name, "/qualityprofile");
      const profile =
        profiles.find((p) => /1080p/i.test(p.name)) || profiles[0];
      if (!profile) throw new Error(`Seerr: ${name}-Qualitätsprofil fehlt.`);
      const body = {
        name: "StackPilot " + name,
        hostname: this.endpoint(name).host,
        port: this.endpoint(name).port,
        apiKey: this.s.credentials(name).apiKey,
        useSsl: false,
        baseUrl: "",
        activeProfileId: profile.id,
        activeProfileName: profile.name,
        activeDirectory: mediaRoot(this.s.plan, name === "Sonarr" ? "tv" : "movies"),
        tags: [],
        is4k: false,
        isDefault: before.length === 0,
        syncEnabled: false,
        preventSearch: false,
        tagRequests: false,
        minimumAvailability: "released",
        seriesType: "standard",
        animeSeriesType: "standard",
        enableSeasonFolders: true,
        monitorNewItems: "all",
        overrideRule: [],
      };
      await this.seerr(route + "/test", { method: "POST", body });
      await this.seerr(route, { method: "POST", body });
    }
    await this.seerr("/settings/initialize", { method: "POST" });
  }
  async connectStreamystats() {
    const servers = await this.s.request("Streamystats", "/api/servers");
    if (
      servers.some(
        (server) =>
          [this.url("Jellyfin"), this.dockerUrl("Jellyfin")].includes(server.url) ||
          [this.url("Jellyfin"), this.dockerUrl("Jellyfin")].includes(server.internalUrl),
      )
    )
      return;
    if (servers.length)
      throw new Error(
        "Streamystats: vorhandene Serverkonfiguration wird nicht übernommen.",
      );
    const key = `deployment:${this.s.plan.rootId || this.s.plan.id}:streamystats-jellyfin`;
    let token = this.s.vault.get(key);
    if (!token) {
      const login = await this.jellyfinLogin("streamystats-background");
      token = { accessToken: login.AccessToken, userId: login.User.Id };
      this.s.vault.set(key, token);
    }
    const created = await this.s.request("Streamystats", "/api/servers", {
      method: "POST",
      body: {
        name: "StackPilot Jellyfin",
        url: this.url("Jellyfin"),
        apiKey: token.accessToken,
        autoGenerateEmbeddings: false,
      },
    });
    if (!created?.success)
      throw new Error(
        "Streamystats: Jellyfin-Verbindung konnte nicht angelegt werden.",
      );
  }
  async connect() {
    if (this.s.plan.spec.selected.includes("Bazarr"))
      await this.connectBazarr();
    if (this.s.plan.spec.selected.includes("Seerr")) await this.connectSeerr();
    if (this.s.plan.spec.selected.includes("Streamystats"))
      await this.connectStreamystats();
  }
  async verify(name) {
    if (name === "Bazarr") {
      await this.configure(name);
      const config = await this.bazarr("/system/settings");
      for (const target of ["Sonarr", "Radarr"].filter((n) =>
        this.s.plan.spec.selected.includes(n),
      )) {
        const slug = target.toLowerCase();
        if (
          !config.general["use_" + slug] ||
          config[slug].ip !== this.endpoint(target).host ||
          Number(config[slug].port) !== Number(this.endpoint(target).port) ||
          config[slug].apikey !== this.s.credentials(target).apiKey
        )
          throw new Error(
            `Bazarr: ${target}-Verbindung fehlt oder wurde verändert.`,
          );
      }
      const status = await this.bazarr("/system/status");
      for (const slug of ["sonarr", "radarr"].filter((n) =>
        this.s.plan.spec.selected.some((s) => s.toLowerCase() === n),
      ))
        if (!status.data?.[slug + "_version"])
          throw new Error(`Bazarr: ${slug} meldet keine erreichbare Version.`);
    } else if (name === "Seerr") {
      const user = await this.seerr("/auth/me");
      if (user.jellyfinUsername !== this.s.plan.spec.username)
        throw new Error("Seerr: Jellyfin-Anmeldung stimmt nicht.");
      const settings = await this.s.request(name, "/api/v1/settings/public");
      if (!settings.initialized)
        throw new Error("Seerr: Einrichtung noch nicht abgeschlossen.");
      for (const target of ["Sonarr", "Radarr"].filter((n) =>
        this.s.plan.spec.selected.includes(n),
      )) {
        const route = "/settings/" + target.toLowerCase();
        const clients = await this.seerr(route);
        const client = clients.find((c) => c.name === "StackPilot " + target);
        if (!client) throw new Error(`Seerr: ${target}-Verbindung fehlt.`);
        await this.seerr(route + "/test", { method: "POST", body: client });
      }
    } else {
      await this.s.request(name, "/api/health");
      const servers = await this.s.request(name, "/api/servers");
      const server = servers.find(
        (v) =>
          [this.url("Jellyfin"), this.dockerUrl("Jellyfin")].includes(v.url) ||
          [this.url("Jellyfin"), this.dockerUrl("Jellyfin")].includes(v.internalUrl),
      );
      if (!server) throw new Error("Streamystats: Jellyfin-Verbindung fehlt.");
      const background = this.s.vault.get(
        `deployment:${this.s.plan.rootId || this.s.plan.id}:streamystats-jellyfin`,
      );
      if (!background?.accessToken)
        throw new Error("Streamystats: technischer Jellyfin-Zugang fehlt.");
      const technical = await this.s.request("Jellyfin", "/Users/Me", {
        headers: {
          Authorization:
            jfHeader("streamystats-background") +
            `, Token="${background.accessToken}"`,
        },
      });
      if (
        technical.Id !== background.userId ||
        technical.Policy?.IsAdministrator !== true
      )
        throw new Error(
          "Streamystats: technischer Jellyfin-Zugang ist nicht gültig.",
        );
      const login = await this.jellyfinLogin("streamystats-check");
      const response = await this.s.request(
        name,
        `/api/watchlists?serverId=${server.id}`,
        {
          headers: {
            Authorization:
              jfHeader("streamystats-check") + `, Token="${login.AccessToken}"`,
          },
        },
      );
      if (!response || typeof response !== "object")
        throw new Error("Streamystats: geschützte API-Prüfung fehlgeschlagen.");
    }
  }
}
