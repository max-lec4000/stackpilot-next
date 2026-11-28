// TrueNAS-Apps verwalten (Phase A2). StackPilot legt eigene Apps nur unter dem Präfix „sp-“ an und
// ändert/löscht nur diese. Fremde Apps (HexOS: Jellyfin, ARR, Vaultwarden …) werden nur gelesen –
// und auch dann nie ihre vollständige Konfiguration: Mit APPS_READ enthält app.config/app.query
// (retrieve_config) die Umgebungsvariablen aller Apps, also deren Geheimnisse (Probe P3).
import { checkCompose } from "./compose-policy.js";

export const MANAGED_PREFIX = "sp-";
const NAME = /^[a-z]([a-z0-9-]{0,38}[a-z0-9])?$/;

export function isManaged(name) {
  return typeof name === "string" && name.startsWith(MANAGED_PREFIX) && NAME.test(name);
}

/** Nur das, was StackPilot über eine App wissen darf (ohne Konfiguration/Umgebung). */
export function summarize(app) {
  const w = app?.active_workloads || {};
  return {
    name: app?.name,
    state: app?.state,
    custom: !!app?.custom_app,
    version: app?.human_version || app?.version || null,
    managed: isManaged(app?.name),
    upgradeAvailable: !!app?.upgrade_available,
    ports: (w.used_ports || []).flatMap((p) =>
      (p.host_ports || []).map((h) => ({ host: h.host_port, ip: h.host_ip || null, container: p.container_port, protocol: p.protocol }))),
    containers: (w.container_details || []).map((c) => ({ service: c.service_name, state: c.state, id: c.id, image: c.image || null })),
    imageUpdates: !!app?.image_updates_available,
    hostPaths: [...new Set((w.volumes || []).filter((v) => v.type === "bind").map((v) => v.source))],
    mounts: (w.volumes || []).filter((v) => v.type === "bind" && v.source && v.destination)
      .map((v) => ({ source: v.source, destination: v.destination })),
    networks: (w.networks || []).map((n) => n.Name || n.name).filter(Boolean),
  };
}

export class TrueNasApps {
  constructor(client, policy) {
    this.client = client;
    this.policy = policy; // (appName) => ctx für checkCompose (Rechte je App)
  }

  async list() {
    const apps = await this.client.call("app.query", [[], { extra: { retrieve_config: false } }]);
    return apps.map(summarize);
  }

  async get(name) {
    const [app] = await this.client.call("app.query", [[["name", "=", name]], { extra: { retrieve_config: false } }]);
    return app ? summarize(app) : null;
  }

  async usedSubnets() {
    try {
      const nets = await this.client.call("docker.network.query");
      return nets.flatMap((n) => (n?.ipam?.config || n?.IPAM?.Config || []).map((c) => c.subnet || c.Subnet)).filter(Boolean);
    } catch {
      return []; // Recht fehlt: Docker prüft Überschneidungen beim Anlegen zusätzlich selbst
    }
  }

  async validate(name, compose) {
    if (!isManaged(name)) return [`App-Name ${name} ist nicht StackPilots (Präfix ${MANAGED_PREFIX})`];
    const ctx = await this.policy(name);
    const usedSubnets = [...(ctx.usedSubnets || []), ...(await this.usedSubnets())];
    return checkCompose(compose, { ...ctx, usedSubnets });
  }

  async #ensure(name, compose) {
    const reasons = await this.validate(name, compose);
    if (reasons.length) throw Object.assign(Error(`App-Beschreibung abgelehnt: ${reasons.join("; ")}`), { reasons, userFacing: true });
  }

  async create(name, compose) {
    await this.#ensure(name, compose);
    if (await this.get(name)) throw Error(`App ${name} gibt es schon.`);
    await this.client.job("app.create", [{ app_name: name, custom_app: true, custom_compose_config: compose }]);
    return this.get(name);
  }

  async update(name, compose) {
    await this.#ensure(name, compose);
    const app = await this.get(name);
    if (!app || !app.custom) throw Error(`App ${name} ist keine eigene App von StackPilot.`);
    await this.client.job("app.update", [name, { custom_compose_config: compose }]);
    return this.get(name);
  }

  async #own(name) {
    if (!isManaged(name)) throw Error(`App ${name} gehört nicht StackPilot.`);
    const app = await this.get(name);
    if (!app) throw Error(`App ${name} gibt es nicht.`);
    return app;
  }

  async start(name) { await this.#own(name); await this.client.job("app.start", [name]); return this.get(name); }
  async stop(name) { await this.#own(name); await this.client.job("app.stop", [name]); return this.get(name); }
  async restart(name) {
    await this.#own(name);
    await this.client.job("app.stop", [name]);
    await this.client.job("app.start", [name]);
    return this.get(name);
  }
  /** Neues Abbild holen und App neu erstellen (wie „Update now“ in HexOS). Wartet nicht auf den Job –
   *  bei StackPilots eigener App beendet der Neustart diese Verbindung. Liefert die Job-ID. */
  async pullImages(name) {
    await this.#own(name);
    return this.client.call("app.pull_images", [name, { redeploy: true }]);
  }
  /** Digests eines lokalen Abbilds (repo_digests), leer wenn unbekannt oder nicht erlaubt. */
  async imageDigests(ref) {
    try {
      const rows = await this.client.call("app.image.query", [[["repo_tags", "rin", ref]]]);
      return rows.flatMap((r) => r.repo_digests || []).map((d) => d.split("@")[1]).filter(Boolean);
    } catch { return []; }
  }
  async remove(name) {
    await this.#own(name);
    await this.client.job("app.delete", [name, { remove_images: false, remove_ix_volumes: true }]);
  }
}
