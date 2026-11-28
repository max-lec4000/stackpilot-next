// Einrichtung in der Betriebsart „truenas“ (Phase A2, Etappe 2): StackPilot legt seine eigenen Apps an.
// Die Datenordner sind in StackPilots eigener App unter demselben Pfad eingebunden wie auf dem NAS
// (/mnt/<pool>/…), damit die Dateien, die StackPilot hier schreibt, genau dort liegen, wo die neue App sie
// einbindet. Geheimnisse (WireGuard, Prüfschlüssel) kommen aus dem Tresor und landen nur in Dateien
// mit Rechten 0600 – nie in der App-Konfiguration von TrueNAS.
import { mkdir, writeFile, rename, chmod, readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { VPN_APP, vpnCompose, WAIT_FOR_TUNNEL, RESOLV_CONF, bindQbittorrentToTunnel } from "./vpn-app.js";
import { VPN_PROBE_SERVER } from "./vpn-probe-server.js";
import { TAILSCALE_APP, tailscaleCompose, passwdWithOperator } from "./tailscale.js";
import { gluetunAuth } from "../vpn-switch.js";
import { listVpnProfiles } from "../vpn.js";
import { rootAllowed } from "./compose-policy.js";
import { discoverAdoption, adoptedPlan, applyAdoptionKeys, saveAdoptedPlan } from "./adoption.js";
import { importArchive } from "./import.js";
import { IDENTITY_APP, identityAppCompose, identityPorts, readIdentityCompose } from "./identity-app.js";
import { prepareRunnerFiles, withRunner } from "./authentik-runner.js";
import { managedStackCompose } from "./identity-app.js";
import { MEDIA_APP, BACKCHANNEL_APP, IDENTITY_INGRESS } from "./platform.js";
import { protectionCompose } from "../identity/jellyfin-protection.js";
import { backchannelCompose, backchannelConfig } from "../identity/oidc-backchannel.js";
import { createHash } from "node:crypto";

const userFacing = (m) => Object.assign(Error(m), { userFacing: true });

// Minimales /etc/passwd für das Tailscale-Abbild (Alpine), ergänzt um den Operator.
const ALPINE_PASSWD = "root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534:nobody:/:/sbin/nologin\n";

async function atomic(file, text, mode) {
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmp, text, { mode, flag: "wx" });
  await chmod(tmp, mode);
  await rename(tmp, file);
}
const inside = (p, roots) => roots.some((r) => p === r || p.startsWith(r + "/"));

export class TrueNasSetup {
  /**
   * @param {object} o
   * @param {import("./platform.js").TrueNasPlatform} o.platform
   * @param {() => any} o.vault   liefert StackPilots Tresor
   * @param {typeof fetch} [o.fetch]
   */
  constructor({ platform, vault, engine = null, fetch: f = globalThis.fetch, local = (p) => p }) {
    // local: Host-Pfad → Pfad im StackPilot-Container (gleich, da gleich eingebunden; Tests mappen auf tmp)
    this.platform = platform; this.vault = vault; this.engine = engine; this.fetch = f; this.local = local;
  }

  /** Eigener App-Ordner: erster freigegebener Datenordner (z. B. /mnt/fast/Applications/stackpilot). */
  appRoot() {
    const root = this.platform.roots[0];
    if (!root || !rootAllowed(root)) throw userFacing("Kein gültiger Datenordner für StackPilots Apps (STACKPILOT_DATA_ROOTS).");
    return root;
  }

  vpnDirs(downloads) {
    const base = path.join(this.appRoot(), "vpn");
    return {
      secrets: path.join(base, "secrets"), config: path.join(base, "config"), init: path.join(base, "init"),
      probe: path.join(base, "probe"), resolv: path.join(base, "resolv.conf"), downloads,
    };
  }

  async overview() {
    const apps = this.platform.enabled ? await this.platform.apps().list().catch(() => []) : [];
    const find = (n) => apps.find((a) => a.name === n) || null;
    return {
      appRoot: this.platform.roots[0] || null,
      roots: this.platform.roots,
      profiles: listVpnProfiles(this.vault(), null).map(({ id, name, endpoint }) => ({ id, name, endpoint })),
      vpn: find(VPN_APP),
      tailscale: find(TAILSCALE_APP),
      settings: this.vault().get("truenas:vpn-settings") || null,
    };
  }

  /** VPN-App anlegen oder auf ein anderes Profil umstellen. */
  async ensureVpn({ profileId, bind, webPort = 18180, downloads }) {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    if (typeof profileId !== "string" || !/^[0-9a-f-]{36}$/.test(profileId)) throw userFacing("Unbekanntes VPN-Profil.");
    const profile = this.vault().get(`vpn-profile:${profileId}`);
    if (!profile?.config || !profile.controlKey) throw userFacing("VPN-Profil fehlt im Tresor.");
    if (typeof downloads !== "string" || !rootAllowed(downloads) || !inside(downloads, this.platform.roots))
      throw userFacing("Download-Ordner muss in einem freigegebenen Datenordner liegen.");
    const dirs = this.vpnDirs(downloads);
    const compose = vpnCompose({ bind, webPort, dirs });
    const apps = this.platform.apps();
    const reasons = await apps.validate(VPN_APP, compose);
    if (reasons.length) throw userFacing(`VPN-App abgelehnt: ${reasons.join("; ")}`);
    const L = this.local;
    for (const d of [dirs.secrets, dirs.config, dirs.init, dirs.probe, downloads]) await mkdir(L(d), { recursive: true, mode: 0o750 });
    await chmod(L(dirs.secrets), 0o700);
    await atomic(L(path.join(dirs.secrets, "wg0.conf")), profile.config, 0o600);
    await atomic(L(path.join(dirs.secrets, "auth.toml")), gluetunAuth(profile), 0o600);
    await atomic(L(path.join(dirs.secrets, "control_key")), profile.controlKey + "\n", 0o600);
    await atomic(L(dirs.resolv), RESOLV_CONF, 0o644);
    await atomic(L(path.join(dirs.init, "10-stackpilot-wait-tunnel")), WAIT_FOR_TUNNEL, 0o755);
    await atomic(L(path.join(dirs.probe, "vpn-probe.mjs")), VPN_PROBE_SERVER, 0o644);
    // qBittorrent fest an tun0 binden (bestehende Einstellungen bleiben)
    const qconf = L(path.join(dirs.config, "qBittorrent", "qBittorrent.conf"));
    await mkdir(path.dirname(qconf), { recursive: true, mode: 0o750 });
    const before = await readFile(qconf, "utf8").catch(() => "");
    await atomic(qconf, bindQbittorrentToTunnel(before), 0o640);
    const exists = await apps.get(VPN_APP);
    const app = exists ? await apps.update(VPN_APP, compose) : await apps.create(VPN_APP, compose);
    this.vault().set("truenas:vpn-settings", { profileId, bind, webPort, probePort: webPort + 1, downloads });
    return app;
  }

  /** Mullvad-Ausgang und Ausfallsperre über den Prüfdienst im Tunnelnetz. */
  async checkVpn(action) {
    if (!["identity", "isolation"].includes(action)) throw userFacing("Unbekannte Prüfung.");
    const s = this.vault().get("truenas:vpn-settings");
    if (!s) throw userFacing("VPN-App ist noch nicht eingerichtet.");
    const key = this.vault().get(`vpn-profile:${s.profileId}`)?.controlKey;
    if (!key) throw userFacing("VPN-Profil fehlt im Tresor.");
    let r;
    try {
      r = await this.fetch(`http://127.0.0.1:${s.probePort}/${action}`, {
        method: "POST", headers: { "X-StackPilot-Key": key }, signal: AbortSignal.timeout(90000) });
    } catch {
      return { action, passed: false, reason: "Prüfdienst nicht erreichbar (VPN-App startet noch oder Tunnel fehlt)." };
    }
    const j = r.ok ? await r.json().catch(() => ({})) : {};
    return { action, passed: j.passed === true, reason: j.passed ? null : (j.error || `Antwort ${r.status}`) };
  }

  /** Eigenes Tailscale-Gerät anlegen. Anmeldung danach über den Link aus dem Status. */
  async ensureTailscale({ hostname }) {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    const base = path.join(this.appRoot(), "tailscale");
    const dirs = { state: path.join(base, "state"), socket: path.join(base, "run"), passwd: path.join(base, "passwd") };
    const compose = tailscaleCompose({ hostname, dirs });
    const apps = this.platform.apps();
    const reasons = await apps.validate(TAILSCALE_APP, compose);
    if (reasons.length) throw userFacing(`Tailscale-App abgelehnt: ${reasons.join("; ")}`);
    await mkdir(this.local(dirs.state), { recursive: true, mode: 0o700 });
    await mkdir(this.local(dirs.socket), { recursive: true, mode: 0o755 });
    await atomic(this.local(dirs.passwd), passwdWithOperator(ALPINE_PASSWD), 0o644);
    const exists = await apps.get(TAILSCALE_APP);
    if (exists) return exists; // Name/Zustand nicht still überschreiben
    return apps.create(TAILSCALE_APP, compose);
  }

  /** Vorschau der HexOS-Übernahme (ohne Schlüssel). */
  async adoptionPreview() {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    const apps = await this.platform.apps().list();
    const found = await discoverAdoption(apps, { readText: (p) => readFile(this.local(p), "utf8"), vpnSettings: this.vault().get("truenas:vpn-settings") });
    const current = this.engine?.().current();
    const previous = current?.job.status === "completed" ? current.plan : null;
    return {
      services: found.services,
      problems: found.problems,
      current: previous ? { id: previous.id, platform: previous.platform || "docker", selected: previous.spec.selected } : null,
      missing: previous ? previous.spec.selected.filter((n) => !found.services[n]) : [],
    };
  }

  /** Bisherigen Plan auf die HexOS-Apps umschreiben (neuer, abgeschlossener Plan; der alte bleibt gespeichert). */
  async adopt({ hostAddress }) {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    const engine = this.engine?.();
    const current = engine?.current();
    if (current?.job.status !== "completed") throw userFacing("Kein abgeschlossener Plan zum Übernehmen (zuerst Sicherung wiederherstellen).");
    const apps = await this.platform.apps().list();
    const found = await discoverAdoption(apps, { readText: (p) => readFile(this.local(p), "utf8"), vpnSettings: this.vault().get("truenas:vpn-settings") });
    if (found.problems.length) throw userFacing(`Übernahme nicht vollständig möglich: ${found.problems.join("; ")}`);
    const { plan, missing } = adoptedPlan(current.plan, found, { hostAddress });
    if (!plan.spec.selected.length) throw userFacing("Keine passende HexOS-App gefunden.");
    const changed = applyAdoptionKeys(this.vault(), plan, found.keys);
    saveAdoptedPlan(engine.store, plan);
    return { planId: plan.id, selected: plan.spec.selected, missing, keysUpdated: changed,
      openAuthentication: Object.entries(found.services).filter(([, v]) => v.authOpen).map(([k]) => k) };
  }

  /** Gesamtsicherung des bisherigen Servers einspielen (nur frischer StackPilot); danach Neustart. */
  async importBackup({ archive, passphrase }) {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    const engine = this.engine?.();
    return importArchive({
      archive, passphrase, roots: this.platform.roots, appRoot: this.appRoot(),
      stateDir: engine.store.directory, current: engine.current(),
    });
  }

  /** Authentik aus den (übernommenen) Identitätsdaten als App sp-identity starten. */
  async ensureIdentity() {
    if (!this.platform.enabled) throw userFacing("Nur in der Betriebsart TrueNAS.");
    const engine = this.engine?.();
    const plan = engine?.current()?.plan;
    const rootId = plan?.rootId || plan?.id;
    const record = rootId && this.vault().get(`identity-preparation:${rootId}`);
    if (!record?.directory) throw userFacing("Keine Identitätsdaten vorhanden (Sicherung mit eingerichteter Anmeldung übernehmen).");
    const stateHost = this.platform.env.STACKPILOT_STATE_HOST_DIR;
    if (!stateHost || !rootAllowed(stateHost)) throw userFacing("STACKPILOT_STATE_HOST_DIR fehlt (Host-Pfad von StackPilots Zustand).");
    const rel = path.relative(engine.store.directory, record.directory);
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw userFacing("Identitätsdaten liegen nicht im Zustand von StackPilot.");
    const hostDir = path.posix.join(stateHost, rel);
    await prepareRunnerFiles(record.directory);
    const compose = withRunner(identityAppCompose(await readIdentityCompose(record.directory), { hostDir }), hostDir);
    const apps = this.platform.apps();
    const reasons = await apps.validate(IDENTITY_APP, compose);
    if (reasons.length) throw userFacing(`Identitäts-App abgelehnt: ${reasons.join("; ")}`);
    const app = (await apps.get(IDENTITY_APP)) ? await apps.update(IDENTITY_APP, compose) : await apps.create(IDENTITY_APP, compose);
    return { app, ports: identityPorts(compose) };
  }

  /** Netz der HexOS-Jellyfin-App (dorthin gehören Jellyfin-Schutz und Rückkanal). */
  async jellyfinNetwork() {
    const app = (await this.platform.apps().list()).find((a) => a.name === "jellyfin" && !a.managed);
    const net = app?.networks?.find((n) => /^ix-jellyfin_/.test(n));
    if (!net) throw userFacing("Netz der HexOS-Jellyfin-App nicht gefunden (läuft Jellyfin?).");
    return net;
  }

  #stackContext() {
    const engine = this.engine?.();
    const plan = engine?.current()?.plan;
    if (plan?.platform !== "truenas") throw userFacing("Zuerst auf HexOS-Apps umstellen.");
    const stateHost = this.platform.env.STACKPILOT_STATE_HOST_DIR;
    if (!stateHost || !rootAllowed(stateHost)) throw userFacing("STACKPILOT_STATE_HOST_DIR fehlt (Host-Pfad von StackPilots Zustand).");
    return { engine, plan, rootId: plan.rootId || plan.id, stateDir: engine.store.directory, stateHost };
  }

  /** Jellyfin-Schutz (Gateway + Anmeldeprüfung) als App sp-media im Netz der HexOS-Jellyfin-App. */
  async ensureMedia() {
    const c = this.#stackContext();
    const record = this.vault().get(`jellyfin-protection:${c.rootId}`);
    if (!record?.directory) throw userFacing("Kein Jellyfin-Schutz eingerichtet (Sicherung mit Schutz übernehmen).");
    const net = await this.jellyfinNetwork();
    const compose = managedStackCompose(protectionCompose(record), { stateDir: c.stateDir, stateHost: c.stateHost, networks: { [record.network]: net } });
    return this.#createOrUpdate(MEDIA_APP, compose);
  }

  /** Rückkanal (Jellyfin erreicht Authentik unter dem Tailnet-Namen) als App sp-backchannel. */
  async ensureBackchannel() {
    const c = this.#stackContext();
    const key = `oidc-backchannel:${c.rootId}`;
    const r = this.vault().get(key);
    if (!r?.directory) throw userFacing("Kein Rückkanal eingerichtet.");
    const net = await this.jellyfinNetwork();
    // Ziel ist das Anmelde-Gateway der TrueNAS-App (Containername ändert sich gegenüber dem bisherigen Server)
    const conf = backchannelConfig(r.hostname, "ix-sp-identity-gateway-1");
    await writeFile(this.local(path.join(r.directory, "nginx.conf")), conf, { mode: 0o600 });
    this.vault().set(key, { ...r, hashes: { ...r.hashes, "nginx.conf": createHash("sha256").update(conf).digest("hex") } });
    const compose = managedStackCompose(backchannelCompose(r), { stateDir: c.stateDir, stateHost: c.stateHost, networks: { [r.media]: net, [r.ingress]: IDENTITY_INGRESS } });
    return this.#createOrUpdate(BACKCHANNEL_APP, compose);
  }

  async #createOrUpdate(name, compose) {
    const apps = this.platform.apps();
    const reasons = await apps.validate(name, compose);
    if (reasons.length) throw userFacing(`${name} abgelehnt: ${reasons.join("; ")}`);
    return (await apps.get(name)) ? apps.update(name, compose) : apps.create(name, compose);
  }
}
