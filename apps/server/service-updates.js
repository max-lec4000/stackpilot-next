// StackPilot selbst aktualisieren: neue Version auf GitHub erkennen und über die begrenzte
// Root-Hilfe installieren (deploy/root-helper.sh → stackpilot-update). Die Hilfe holt den
// Quellstand frisch von GitHub, prüft das Zustandsformat und führt install.sh aus; dabei
// startet StackPilot neu. Mediencontainer werden nicht angefasst.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, mkdir, rename, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { registryDigests } from "./app-updates.js";

const execute = promisify(execFile);
const checksum = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const updateRoot = fileURLToPath(new URL("../..", import.meta.url));
const statusFile = "/var/lib/stackpilot-update/status.json";
const sha = (value) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

async function readEnv(file) {
  try {
    return Object.fromEntries(
      (await readFile(file, "utf8"))
        .split("\n")
        .map((line) => line.match(/^([A-Z_]+)=(.*)$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2]]),
    );
  } catch {
    return {};
  }
}

/** Neuester Commit eines Zweigs über HTTPS (ohne git im Abbild): Ref-Liste des Smart-HTTP-Protokolls. */
export async function remoteHead(repo, branch, fetcher = fetch) {
  if (!/^https:\/\//.test(repo || "") || !/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) throw Error("Ungültige Update-Quelle.");
  const base = repo.replace(/\/+$/, "").replace(/\.git$/, "") + ".git";
  const r = await fetcher(base + "/info/refs?service=git-upload-pack", { redirect: "follow", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error("Update-Quelle nicht erreichbar.");
  const text = (await r.text()).slice(0, 2 * 1024 * 1024);
  const m = text.match(new RegExp(`([a-f0-9]{40}) refs/heads/${branch.replace(/[.]/g, "\\.")}(?:\\0|\\n|$)`));
  if (!m) throw Error("Zweig nicht gefunden.");
  return m[1];
}

const REQUEST_TIMEOUT = 3 * 60 * 1000;

export class ServiceUpdates {
  constructor(state, options = {}) {
    this.state = state;
    // TrueNAS: keine Root-Hilfe – Anfrage als Datei im Zustandsordner, ein Root-Skript auf dem NAS baut und stellt um
    this.truenas = (options.platform ?? process.env.STACKPILOT_PLATFORM) === "truenas";
    this.env = options.env || process.env;
    this.updateDir = options.updateDir || path.join(this.env.STACKPILOT_STATE_DIR || "/state", "update");
    this.fetch = options.fetch || fetch;
    this.now = options.now || Date.now;
    // TrueNAS-Apps (für den Weg über die Registry) und Name von StackPilots eigener App
    this.apps = options.truenasApps || (() => null);
    this.appName = this.env.STACKPILOT_APP_NAME || "sp-stackpilot";
    this.lookup = options.registryDigests || registryDigests;
    this.directory = options.directory || updateRoot;
    this.envFile = options.envFile || "/etc/stackpilot/install.env";
    this.statusFile = options.statusFile || statusFile;
    this.run =
      options.run ||
      (async (binary, args) =>
        (await execute(binary, args, { timeout: 30000, maxBuffer: 1024 * 1024, encoding: "utf8" })).stdout);
  }
  async installed() {
    let version = null,
      commit = null;
    try {
      version = JSON.parse(await readFile(path.join(this.directory, "package.json"), "utf8")).version;
    } catch {}
    try {
      commit = (await readFile(path.join(this.directory, ".stackpilot-commit"), "utf8")).trim();
    } catch {}
    return { version, commit: sha(commit) ? commit : null };
  }
  async preview() {
    if (this.truenas) return this.previewTrueNas();
    const env = await readEnv(this.envFile);
    const repo = env.STACKPILOT_REPO,
      branch = env.STACKPILOT_BRANCH || "main";
    const { version, commit } = await this.installed();
    const blockers = [];
    let target = null;
    if (!repo) blockers.push("Keine Update-Quelle hinterlegt. StackPilot einmal mit dem aktuellen install.sh einrichten.");
    else
      try {
        const out = await this.run("git", ["ls-remote", repo, "refs/heads/" + branch]);
        target = out.split(/\s+/)[0];
        if (!sha(target)) throw Error();
      } catch {
        blockers.push(
          "GitHub ist nicht erreichbar oder das Repository ist privat. Für private Repositories braucht der Server eine Zugangsberechtigung.",
        );
      }
    if (this.state.activeLease()) blockers.push("Ein Serverauftrag läuft. Vor dem Update dessen Abschluss abwarten.");
    let running = false;
    try {
      const out = await this.run("systemctl", ["show", "stackpilot-root@stackpilot-update.service", "-p", "ActiveState", "--value"]);
      running = ["activating", "active"].includes(out.trim());
    } catch {}
    if (running) blockers.push("Ein Update läuft bereits.");
    const current = !!target && target === commit;
    return {
      ready: blockers.length === 0 && !current,
      current,
      currentVersion: version + (commit ? " · " + commit.slice(0, 7) : ""),
      nextVersion: target ? target.slice(0, 7) : null,
      from: commit,
      target,
      blockers,
      review: checksum([commit, target, blockers]),
    };
  }
  /** Läuft StackPilot als Abbild aus einer Registry (ghcr.io/…:tag)? Dann kommen Updates über TrueNAS/HexOS. */
  async registryMode() {
    const apps = this.apps();
    if (!apps) return null;
    const app = await apps.get(this.appName).catch(() => null);
    const image = app?.containers?.find((c) => c.service === "stackpilot")?.image || app?.containers?.[0]?.image;
    if (!image || !/^(ghcr\.io|docker\.io)\/[a-z0-9._/-]+:[A-Za-z0-9._-]+$/.test(image)) return null;
    return { apps, app, image };
  }
  async previewRegistry({ apps, app, image }) {
    const { version, commit } = await this.installed();
    const blockers = [];
    let latest = [], local = [];
    try { latest = await this.lookup(image); } catch { blockers.push("Die Registry ist nicht erreichbar."); }
    local = await apps.imageDigests(image);
    const update = app.imageUpdates || (latest.length > 0 && local.length > 0 && !local.some((d) => latest.includes(d)));
    if (this.state.activeLease()) blockers.push("Ein Serverauftrag läuft. Vor dem Update dessen Abschluss abwarten.");
    if ((await this.job()).state === "running") blockers.push("Ein Update läuft bereits.");
    const target = latest[0] || null;
    return {
      ready: blockers.length === 0 && update, current: !update && blockers.length === 0,
      currentVersion: version + (commit ? " · " + commit.slice(0, 7) : ""),
      nextVersion: update ? `neue Fassung von ${image.split("/").pop()}` : null,
      from: local[0] || null, target, blockers, review: checksum([local, target, blockers, update]), platform: "truenas", mode: "registry",
      hint: "Updates kommen über HexOS (Apps → StackPilot → Update) – hier oder dort einspielen.",
    };
  }
  async previewTrueNas() {
    const registry = await this.registryMode();
    if (registry) return this.previewRegistry(registry);
    const repo = this.env.STACKPILOT_UPDATE_REPO, branch = this.env.STACKPILOT_UPDATE_BRANCH || "main";
    const { version, commit } = await this.installed();
    const blockers = [];
    let target = null;
    if (!repo) blockers.push("Keine Update-Quelle: in der StackPilot-App STACKPILOT_UPDATE_REPO eintragen (siehe deploy/truenas/README.md).");
    else
      try { target = await remoteHead(repo, branch, this.fetch); }
      catch { blockers.push("GitHub ist nicht erreichbar oder das Repository ist privat."); }
    if (this.state.activeLease()) blockers.push("Ein Serverauftrag läuft. Vor dem Update dessen Abschluss abwarten.");
    const job = await this.job();
    if (job.state === "running") blockers.push("Ein Update läuft bereits.");
    const current = !!target && target === commit;
    return {
      ready: blockers.length === 0 && !current, current,
      currentVersion: version + (commit ? " · " + commit.slice(0, 7) : ""),
      nextVersion: target ? target.slice(0, 7) : null,
      from: commit, target, blockers, review: checksum([commit, target, blockers]), platform: "truenas",
    };
  }
  async writeAtomic(name, value) {
    await mkdir(this.updateDir, { recursive: true, mode: 0o750 });
    const tmp = path.join(this.updateDir, `.${name}.${process.pid}.tmp`);
    await writeFile(tmp, JSON.stringify(value), { mode: 0o640, flag: "wx" });
    await rename(tmp, path.join(this.updateDir, name));
  }
  async start(body) {
    if (body.confirmation !== "OK") throw Error("Update mit OK bestätigen.");
    const preview = await this.preview();
    if (!preview.ready || body.review !== preview.review)
      throw Error("Updatevorschau ist nicht mehr gültig. Zustand erneut prüfen.");
    if (this.truenas && preview.mode === "registry") {
      const { apps } = await this.registryMode();
      await this.writeAtomic("status.json", { state: "running", phase: "Neue Fassung wird geladen – StackPilot startet gleich neu",
        mode: "registry", target: preview.target, from: preview.from, fromCommit: (await this.installed()).commit,
        startedAt: new Date(this.now()).toISOString() });
      await apps.pullImages(this.appName);
      return { id: "stackpilot-update", state: "running", phase: "Neue Fassung wird geladen – StackPilot startet gleich neu" };
    }
    if (this.truenas) {
      await this.writeAtomic("request.json", { target: preview.target, requestedAt: new Date(this.now()).toISOString() });
      return { id: "stackpilot-update", state: "running", phase: "Update angefordert – das NAS übernimmt", target: preview.target };
    }
    try {
      await this.run("systemctl", ["reset-failed", "stackpilot-root@stackpilot-update.service"]).catch(() => {});
      await this.run("systemctl", ["start", "--no-block", "stackpilot-root@stackpilot-update.service"]);
    } catch {
      throw Error("Das Update wurde nicht angenommen. StackPilot einmal mit dem aktuellen install.sh einrichten.");
    }
    return { id: "stackpilot-update", state: "running", phase: "Neue Version wird geladen", target: preview.target };
  }
  /** Zustand des laufenden oder letzten Updates (schreibt die Root-Hilfe). */
  async job() {
    if (this.truenas) return this.jobTrueNas();
    try {
      const value = JSON.parse(await readFile(this.statusFile, "utf8"));
      return {
        id: "stackpilot-update",
        state: String(value.state || "unknown"),
        phase: String(value.phase || ""),
        message: value.message ? String(value.message).slice(0, 400) : undefined,
        target: value.target ? String(value.target).slice(0, 40) : undefined,
      };
    } catch {
      return { id: "stackpilot-update", state: "running", phase: "Update wird vorbereitet" };
    }
  }
  async jobTrueNas() {
    const request = await stat(path.join(this.updateDir, "request.json")).catch(() => null);
    if (request) {
      if (this.now() - request.mtimeMs > REQUEST_TIMEOUT)
        return { id: "stackpilot-update", state: "failed", phase: "Nicht abgeholt",
          message: "Das Update-Skript auf dem NAS hat die Anfrage nicht übernommen. Läuft der Cronjob (siehe deploy/truenas/README.md)?" };
      return { id: "stackpilot-update", state: "running", phase: "Update angefordert – wartet auf das NAS" };
    }
    try {
      const value = JSON.parse(await readFile(path.join(this.updateDir, "status.json"), "utf8"));
      if (value.mode === "registry" && value.state === "running") {
        // Nach dem Neustart: läuft jetzt die neue Fassung?
        const registry = await this.registryMode();
        const local = registry ? await registry.apps.imageDigests(registry.image) : [];
        const { commit } = await this.installed();
        // fertig, wenn ein anderer Commit läuft (Abbilder aus dem Bau-Workflow tragen ihn) – sonst am Digest erkennen
        const changed = (!!commit && !!value.fromCommit && commit !== value.fromCommit) || (local.length > 0 && !!value.from && !local.includes(value.from));
        if (changed) {
          const done = { state: "completed", phase: "Aktualisiert", message: `Neue Fassung läuft${commit ? " (" + commit.slice(0, 7) + ")" : ""}.` };
          await this.writeAtomic("status.json", { ...value, ...done });
          return { id: "stackpilot-update", ...done };
        }
        if (this.now() - Date.parse(value.startedAt) > 10 * 60 * 1000)
          return { id: "stackpilot-update", state: "failed", phase: "Nicht bestätigt",
            message: "Die neue Fassung läuft nach 10 Minuten noch nicht. In HexOS bei der App StackPilot nachsehen." };
        return { id: "stackpilot-update", state: "running", phase: String(value.phase || "") };
      }
      return {
        id: "stackpilot-update", state: String(value.state || "unknown"), phase: String(value.phase || ""),
        message: value.message ? String(value.message).slice(0, 400) : undefined,
        target: value.target ? String(value.target).slice(0, 40) : undefined,
      };
    } catch {
      return { id: "stackpilot-update", state: "idle", phase: "" };
    }
  }
}
