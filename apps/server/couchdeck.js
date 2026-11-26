// Couchdeck als App des Stacks: Zustand lesen, starten/schließen, installieren/entfernen
// und mit Jellyfin und Seerr verbinden.
//
// Start und Schließen brauchen keine Root-Rechte: StackPilot und Couchdeck teilen sich den
// Ordner /var/lib/couchdeck (Gruppe couchdeck-link). Installation und Entfernen laufen über
// die begrenzte Root-Hilfe (deploy/root-helper.sh).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, writeFile, rename, unlink, chmod, access, constants } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execute = promisify(execFile);
export const livingRoomUser = "wohnzimmer";
const helperJobs = {
  install: "couchdeck-install",
  "install-youtube": "couchdeck-install-youtube",
  remove: "couchdeck-remove",
};
const userFacing = (message) => Object.assign(Error(message), { userFacing: true });
// Musik-Jam (Couchdeck ab 0.3.1): Befehle über den Steuerordner
const JAM_ACTIONS = ["jam-start", "jam-stop", "jam-rotate", "jam-action", "jam-libraries"];
export const JAM_TYPES = ["skip", "remove", "block", "unblock", "limit", "resume"];
const stableVersion = (version) => /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version || "");

function newerStableVersion(version, bundled) {
  if (!stableVersion(bundled) || !stableVersion(version)) return null;
  const installed = version.split(".").map(Number), candidate = bundled.split(".").map(Number);
  const change = candidate.findIndex((part, index) => part !== installed[index]);
  return change !== -1 && candidate[change] > installed[change] ? bundled : null;
}

async function systemctl(args) {
  try {
    const { stdout } = await execute("systemctl", args, { timeout: 15000, encoding: "utf8" });
    return { ok: true, output: stdout };
  } catch (e) {
    return { ok: false, output: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

export class Couchdeck {
  constructor(hub, options = {}) {
    this.hub = hub;
    this.linkDir = options.linkDir || process.env.COUCHDECK_LINK_DIR || "/var/lib/couchdeck";
    this.appDir = options.appDir || "/opt/couchdeck/app";
    // Die mit StackPilot ausgelieferte Fassung; weicht die installierte ab, wird aktualisiert.
    this.bundledDir =
      options.bundledDir || fileURLToPath(new URL("../couchdeck/", import.meta.url));
    this.systemctl = options.systemctl || systemctl;
  }
  get controlDir() {
    return path.join(this.linkDir, "control");
  }
  get offFlag() {
    return path.join(this.controlDir, "off");
  }
  get integrationFile() {
    return path.join(this.linkDir, "integration.json");
  }
  async exists(file, mode = constants.F_OK) {
    try {
      await access(file, mode);
      return true;
    } catch {
      return false;
    }
  }
  /** Läuft gerade ein Auftrag der Root-Hilfe, und wie ging der letzte aus? */
  async helper() {
    const result = { available: false, running: null, failed: null };
    for (const [name, job] of Object.entries(helperJobs)) {
      const r = await this.systemctl([
        "show",
        `stackpilot-root@${job}.service`,
        "-p",
        "LoadState,ActiveState,Result",
      ]);
      if (!r.ok) continue;
      const fields = Object.fromEntries(
        r.output
          .trim()
          .split("\n")
          .map((line) => line.split("=")),
      );
      if (fields.LoadState === "loaded") result.available = true;
      if (["activating", "active"].includes(fields.ActiveState)) result.running = name;
      else if (fields.ActiveState === "failed") result.failed = name;
    }
    return result;
  }
  async status() {
    let version = null;
    try {
      version = JSON.parse(await readFile(path.join(this.appDir, "package.json"), "utf8")).version;
    } catch {}
    const installed = typeof version === "string";
    let bundled = null;
    try {
      bundled = JSON.parse(await readFile(path.join(this.bundledDir, "package.json"), "utf8")).version;
    } catch {}
    const outdated = installed && typeof bundled === "string" && bundled !== version;
    const controllable = await this.exists(this.controlDir, constants.W_OK);
    let state = null,
      since = null;
    try {
      const [word, time] = (await readFile(path.join(this.controlDir, "state"), "utf8"))
        .trim()
        .split(/\s+/);
      if (["running", "off", "no-display", "jam"].includes(word)) state = word;
      since = time || null;
    } catch {}
    const off = await this.exists(this.offFlag);
    let linked = null;
    try {
      const link = JSON.parse(await readFile(this.integrationFile, "utf8"));
      linked = {
        at: link.writtenAt || null,
        user: link.auth?.userName || null,
        seerr: !!(link.seerr?.apiKey || link.seerr?.personalSession),
      };
    } catch {}
    return {
      installed,
      version,
      outdated,
      updateVersion: newerStableVersion(version, bundled),
      controllable,
      // Was die Startschleife zuletzt gemeldet hat; "off" gilt sofort, sobald der Merker liegt.
      state: !installed ? "missing" : off ? "off" : state || "unknown",
      since,
      linked,
      helper: await this.helper(),
    };
  }
  async requireControl() {
    if (!(await this.exists(this.controlDir, constants.W_OK)))
      throw userFacing(
        "Couchdeck ist nicht installiert oder der gemeinsame Steuerordner fehlt.",
      );
  }
  /** Schließen: Die Startschleife beendet Couchdeck sauber und wartet. */
  async stop() {
    await this.requireControl();
    await writeFile(this.offFlag, new Date().toISOString() + "\n", { mode: 0o660 });
    return this.status();
  }
  /** Starten: Merker entfernen; Couchdeck erscheint, sobald ein Bildschirm an ist. */
  async start() {
    await this.requireControl();
    await unlink(this.offFlag).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    return this.status();
  }
  /**
   * Fernsteuerung (Phase 7.6): Zustandsbericht von Couchdeck (status.json im Steuerordner).
   * live = höchstens 60 s alt; sonst läuft Couchdeck nicht oder ist eine ältere Fassung.
   */
  async remoteStatus() {
    await this.requireControl();
    let report = null;
    try { report = JSON.parse(await readFile(path.join(this.controlDir, "status.json"), "utf8")); } catch {}
    const age = report?.at ? Date.now() - Date.parse(report.at) : null;
    const text = (v, n = 160) => (typeof v === "string" ? v.replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, n) : null);
    const conn = (c) => (c && typeof c === "object" ? { ok: c.ok === true, error: text(c.error), user: text(c.user, 80), ms: Number.isFinite(c.ms) ? c.ms : null, signedIn: c.signedIn === true } : null);
    const id = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null);
    const j = report?.jam && typeof report.jam === "object" ? report.jam : null;
    const entry = (e) => (e && typeof e === "object" ? { id: id(e.id), title: text(e.title, 200), artist: text(e.artist, 200), by: text(e.by, 40), guestId: id(e.guestId) || (e.guestId === "host" ? "host" : null) } : null);
    const guestUrl = (u) => (typeof u === "string" && /^http:\/\/[\w.:\[\]-]+\/j\/[A-Za-z0-9_-]{8,64}\/$/.test(u) ? u : null);
    const jam = !j ? null : {
      active: j.active === true,
      port: Number.isInteger(j.port) ? j.port : null,
      libraries: (Array.isArray(j.libraries) ? j.libraries : []).slice(0, 20)
        .map((l) => ({ id: id(l?.id), name: text(l?.name, 80), selected: l?.selected === true })).filter((l) => l.id),
      ...(j.active === true ? {
        urls: { lan: guestUrl(j.urls?.lan), tailnet: guestUrl(j.urls?.tailnet) },
        qr: typeof j.qr === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(j.qr) && j.qr.length < 200000 ? j.qr : null,
        mode: ["playing", "stopped", "interrupted", "idle"].includes(j.mode) ? j.mode : "idle",
        volumeLimit: Number.isInteger(j.volumeLimit) ? j.volumeLimit : null,
        volume: Number.isFinite(j.volume) ? j.volume : null,
        current: entry(j.current),
        queue: (Array.isArray(j.queue) ? j.queue : []).slice(0, 50).map(entry).filter((e) => e?.id),
        queueLength: Number.isInteger(j.queueLength) ? j.queueLength : 0,
        guests: (Array.isArray(j.guests) ? j.guests : []).slice(0, 100)
          .map((g) => ({ id: id(g?.id), name: text(g?.name, 40), blocked: g?.blocked === true })).filter((g) => g.id),
      } : {}),
    };
    return {
      live: age !== null && age >= -5000 && age < 60000,
      at: report?.at || null,
      version: text(report?.version, 20),
      mode: report?.mode === "headless" ? "headless" : "ui",
      jam,
      uptimeSeconds: Number.isFinite(report?.uptimeSeconds) ? report.uptimeSeconds : null,
      audio: report?.audio ? {
        default: text(report.audio.default, 200),
        sinks: (Array.isArray(report.audio.sinks) ? report.audio.sinks : []).slice(0, 30)
          .map((x) => ({ name: text(x.name, 200), description: text(x.description, 120), kind: text(x.kind, 20) })),
        volume: Number.isFinite(report.audio.volume?.volume) ? report.audio.volume.volume : null,
        mute: report.audio.volume?.mute === true,
      } : null,
      connections: report?.connections ? {
        jellyfin: conn(report.connections.jellyfin), seerr: conn(report.connections.seerr),
        youtube: report.connections.youtube ? { available: report.connections.youtube.available === true } : null,
        playing: report.connections.player?.active === true,
      } : null,
    };
  }
  /** Befehl an Couchdeck: Anfrage-Datei ablegen und auf die Antwort warten. */
  async remoteCommand(action, args = {}, { timeoutMs = 20000, pollMs = 500 } = {}) {
    if (!["set-sink", "tone", "volume", "restart", "check", ...JAM_ACTIONS].includes(action)) throw userFacing("Unbekannter Befehl.");
    await this.requireControl();
    const status = await this.remoteStatus();
    // Musik-Jam starten, während Couchdeck nicht läuft (Fernseher aus): Merker für die
    // Startschleife – sie startet Couchdeck ohne Bild bzw. die Oberfläche übernimmt ihn.
    if (action === "jam-start" && !status.live) return this.requestJamStart();
    if (!status.live)
      throw userFacing("Couchdeck läuft gerade nicht (oder ist eine ältere Fassung). Zuerst starten bzw. aktualisieren.");
    const id = randomUUID();
    const request = path.join(this.controlDir, `request-${id}.json`), response = path.join(this.controlDir, `response-${id}.json`);
    await writeFile(request + ".tmp", JSON.stringify({ id, action, args, at: new Date().toISOString() }), { mode: 0o660 });
    await chmod(request + ".tmp", 0o660); // der Dienst läuft mit UMask 0077 – Couchdeck muss lesen dürfen
    await rename(request + ".tmp", request);
    for (let waited = 0; waited < timeoutMs; waited += pollMs) {
      await new Promise((r) => setTimeout(r, pollMs));
      let answer = null;
      try { answer = JSON.parse(await readFile(response, "utf8")); } catch { continue; }
      await unlink(response).catch(() => {});
      if (answer.id !== id) throw userFacing("Antwort von Couchdeck passt nicht.");
      if (!answer.ok) throw userFacing(String(answer.message || "Couchdeck hat den Befehl abgelehnt.").slice(0, 300));
      return { ok: true, message: String(answer.message || "").slice(0, 300) };
    }
    await unlink(request).catch(() => {});
    throw userFacing("Couchdeck hat nicht geantwortet.");
  }
  async requestJamStart() {
    await writeFile(path.join(this.controlDir, "jam-start"), new Date().toISOString() + "\n", { mode: 0o660 });
    await chmod(path.join(this.controlDir, "jam-start"), 0o660).catch(() => {});
    // Bewusst geschlossenes Couchdeck: der Jam-Start öffnet es wieder (wie „Starten“)
    await unlink(this.offFlag).catch((e) => { if (e.code !== "ENOENT") throw e; });
    return { ok: true, message: "Jam wird gestartet – Couchdeck meldet sich in ein paar Sekunden (auch ohne Fernseher)." };
  }
  /** Neu starten, damit Couchdeck eine geänderte Übergabe einliest. */
  async restart() {
    await this.stop();
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const word = await readFile(path.join(this.controlDir, "state"), "utf8")
        .then((text) => text.trim().split(/\s+/)[0])
        .catch(() => null);
      if (word !== "running") break;
    }
    return this.start();
  }
  async runHelper(name) {
    const job = helperJobs[name];
    if (!job) throw userFacing("Unbekannter Auftrag.");
    const helper = await this.helper();
    if (!helper.available)
      throw userFacing(
        "Die Root-Hilfe fehlt. StackPilot einmal mit install.sh einrichten.",
      );
    if (helper.running) throw userFacing("Es läuft bereits ein Couchdeck-Auftrag.");
    await this.systemctl(["reset-failed", `stackpilot-root@${job}.service`]);
    const r = await this.systemctl(["start", "--no-block", `stackpilot-root@${job}.service`]);
    if (!r.ok)
      throw userFacing(
        "Der Auftrag wurde nicht angenommen. Berechtigung der Root-Hilfe prüfen (install.sh erneut ausführen).",
      );
    return this.status();
  }
  /** Für den Installationsauftrag: installieren und warten, bis die Root-Hilfe fertig ist. */
  async ensureInstalled(youtube = false, { timeoutMs = 20 * 60000, pollMs = 3000 } = {}) {
    const before = await this.status();
    if (before.installed && !before.outdated) return;
    await this.runHelper(youtube ? "install-youtube" : "install");
    const end = Date.now() + timeoutMs;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      if ((await this.status()).helper.running) {
        if (Date.now() > end) throw Error("Couchdeck-Installation dauert zu lange.");
        continue;
      }
      // Erst nach dem Ende der Hilfe neu lesen, sonst kann das Ergebnis veraltet sein.
      const state = await this.status();
      {
        if (state.installed && !state.outdated && !state.helper.failed) return;
        throw Error(
          "Couchdeck konnte nicht installiert werden. Details am Server: journalctl -u 'stackpilot-root@*' -n 40",
        );
      }
    }
  }
  install(youtube = false) {
    return this.runHelper(youtube ? "install-youtube" : "install");
  }
  async update(expected) {
    const status = await this.status();
    if (!status.updateVersion || expected !== status.updateVersion)
      throw userFacing("Die stabile Couchdeck-Version hat sich geändert. Bitte erneut prüfen.");
    await this.install();
    return { phase: "started" };
  }
  async remove() {
    await unlink(this.integrationFile).catch(() => {});
    return this.runHelper("remove");
  }

  /**
   * Couchdeck mit dem Stack verbinden: Adressen, Wohnzimmer-Konto und Seerr-Zugang in die
   * Übergabedatei schreiben. Wiederholbar; ein noch gültiger Zugang wird weiterverwendet.
   */
  async link() {
    if (!(await this.exists(this.linkDir, constants.W_OK)))
      throw userFacing("Couchdeck ist nicht installiert oder der Übergabeordner fehlt.");
    return this.hub.mutate(["Jellyfin"], (context) => this.linkWith(context));
  }
  async integrationFor(plan) {
    const text = await readFile(this.integrationFile, "utf8").catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (text === null) return null;
    const link = JSON.parse(text);
    if (link.version !== 1 || link.stack !== (plan.rootId || plan.id))
      throw userFacing("Die Couchdeck-Verknüpfung gehört nicht eindeutig zum aktuellen Stack.");
    return link;
  }
  async writeIntegration(link) {
    const temp = `${this.integrationFile}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(link, null, 2), { mode: 0o640, flag: "wx", flush: true });
      await chmod(temp, 0o640);
      await rename(temp, this.integrationFile);
    } finally {
      await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
    }
  }
  async mediaOwner(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{32}$/i.test(token)) return null;
    const { plan, s } = await this.hub.context(["Jellyfin"]);
    const link = s.vault.get(`deployment:${plan.rootId || plan.id}:couchdeck`);
    if (!link?.userId || typeof link.token !== "string" || link.token.length !== token.length ||
        !timingSafeEqual(Buffer.from(link.token), Buffer.from(token))) return null;
    const user = await s.request("Jellyfin", "/Users/Me", {
      headers: { Authorization: `MediaBrowser Client="StackPilot", Device="Couchdeck", DeviceId="${link.deviceId}", Version="0.2.1", Token="${token}"` },
    });
    return user?.Id === link.userId && user.Policy?.IsAdministrator === false ? user.Id : null;
  }
  /** Wie link(), aber innerhalb eines Auftrags, der die Sperre schon hält. */
  async linkWith({ plan, s }) {
    if (!(await this.exists(this.linkDir, constants.W_OK)))
      throw userFacing("Couchdeck ist nicht installiert oder der Übergabeordner fehlt.");
    {
      const rootId = plan.rootId || plan.id;
      const key = `deployment:${rootId}:couchdeck`;
      const saved = s.vault.ensure(key, () => ({
        password: randomBytes(24).toString("base64url"),
        deviceId: "couchdeck-" + randomBytes(8).toString("hex"),
      }));
      const admin = await s.additional.jellyfinLogin("couchdeck-setup");
      const adminHeader = {
        Authorization: `MediaBrowser Client="StackPilot", Device="couchdeck-setup", DeviceId="stackpilot-couchdeck-setup", Version="0.1.0", Token="${admin.AccessToken}"`,
      };
      // 1. Wohnzimmer-Konto: normaler Benutzer ohne Verwaltungsrechte
      const users = await s.request("Jellyfin", "/Users", { headers: adminHeader });
      let user = users.find((u) => u.Name?.toLowerCase() === livingRoomUser);
      if (user && !saved.userId)
        throw userFacing(
          `In Jellyfin gibt es schon einen Benutzer „${livingRoomUser}“, den StackPilot nicht angelegt hat. Er wird nicht übernommen.`,
        );
      if (!user) {
        user = await s.request("Jellyfin", "/Users/New", {
          method: "POST",
          headers: adminHeader,
          body: { Name: livingRoomUser, Password: saved.password },
        });
        saved.userId = user.Id;
        delete saved.token;
        s.vault.set(key, saved);
      }
      if (user.Id !== saved.userId || user.Policy?.IsAdministrator)
        throw userFacing("Das Wohnzimmer-Konto wurde verändert. Bitte in Jellyfin prüfen.");
      // 2. Gerätezugang für Couchdeck – vorhandenen weiterverwenden, solange Jellyfin ihn annimmt
      const device = `MediaBrowser Client="Couchdeck", Device="Couchdeck", DeviceId="${saved.deviceId}", Version="0.1.0"`;
      let valid = false;
      if (saved.token)
        valid = await s
          .request("Jellyfin", "/Users/Me", {
            headers: { Authorization: `${device}, Token="${saved.token}"` },
          })
          .then((me) => me?.Id === saved.userId)
          .catch(() => false);
      if (!valid) {
        const login = await s.request("Jellyfin", "/Users/AuthenticateByName", {
          method: "POST",
          headers: { Authorization: device },
          body: { Username: livingRoomUser, Pw: saved.password },
        });
        saved.token = login.AccessToken;
        s.vault.set(key, saved);
      }
      // 3. Seerr: Wohnzimmer-Konto übernehmen und den von Couchdeck unterstützten Zugang wählen
      let seerr = null;
      if (plan.spec.selected.includes("Seerr")) {

        const normalize = (id) => String(id || "").toLowerCase().replaceAll("-", "");
        const list = await s.additional.seerr("/user?take=100&skip=0");
        if (!(list.results || []).some((u) => normalize(u.jellyfinUserId) === normalize(saved.userId)))
          await s.additional.seerr("/user/import-from-jellyfin", {
            method: "POST",
            body: { jellyfinUserIds: [saved.userId] },
          });
        seerr = { url: `http://127.0.0.1:${plan.ports.Seerr}` };
        const { version } = await this.status();
        const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version || "");
        const supportsPersonalSession = parts && (
          Number(parts[1]) > 0 || Number(parts[2]) > 2 ||
          (Number(parts[2]) === 2 && Number(parts[3]) >= 3)
        );
        if (supportsPersonalSession) seerr.personalSession = true;
        else {
          const main = await s.additional.seerr("/settings/main");
          if (typeof main?.apiKey !== "string" || !main.apiKey)
            throw userFacing("Seerr liefert keinen API-Schlüssel.");
          seerr.apiKey = main.apiKey;
        }
      }
      // 4. Übergabedatei: nur für die Gruppe couchdeck-link lesbar
      const pings = {
        Jellyfin: "/health",
        Seerr: "/api/v1/status",
        Sonarr: "/ping",
        Radarr: "/ping",
        Lidarr: "/ping",
        Prowlarr: "/ping",
        Bazarr: "/",
        qBittorrent: "/",
      };
      const link = {
        version: 1,
        writtenAt: new Date().toISOString(),
        stack: rootId,
        jellyfinUrl: `http://127.0.0.1:${plan.ports.Jellyfin}`,
        deviceId: saved.deviceId,
        auth: { userId: saved.userId, userName: livingRoomUser, token: saved.token },
        seerr,
        services: Object.fromEntries(
          plan.spec.selected
            .filter((name) => pings[name])
            .map((name) => [name, `http://127.0.0.1:${plan.ports[name]}${pings[name]}`]),
        ),
      };
      await this.writeIntegration(link);
      // Ein neuer Zugang wird erst beim nächsten Start von Couchdeck übernommen.
      const before = await this.status();
      if (!valid && before.state === "running") return this.restart();
      return before;
    }
  }
}
