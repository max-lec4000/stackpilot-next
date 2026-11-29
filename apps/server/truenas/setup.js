// Einrichtung in der Betriebsart „truenas“ (Phase A2, Etappe 2): StackPilot legt seine eigenen Apps an.
// Die Datenordner sind in StackPilots eigener App unter demselben Pfad eingebunden wie auf dem NAS
// (/mnt/<pool>/…), damit die Dateien, die StackPilot hier schreibt, genau dort liegen, wo die neue App sie
// einbindet. Geheimnisse (WireGuard, Prüfschlüssel) kommen aus dem Tresor und landen nur in Dateien
// mit Rechten 0600 – nie in der App-Konfiguration von TrueNAS.
import { mkdir, writeFile, rename, chmod, readFile } from "node:fs/promises";
import { randomBytes, X509Certificate, createPrivateKey } from "node:crypto";
import path from "node:path";
import { VPN_APP, vpnCompose, WAIT_FOR_TUNNEL, RESOLV_CONF, bindQbittorrentToTunnel, qbittorrentLogin } from "./vpn-app.js";
import { serviceCredentials } from "../provision-files.js";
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
import { renameIdentityFiles, writeBackchannelFiles, renameServeRoutes } from "./rename.js";
import { serveConfig } from "./tailscale.js";
import { runAuthentikScript } from "../adapters/authentik.js";
import { authentikRunner } from "./authentik-runner.js";
import { staticConfig, ssoHash } from "../identity/sso-connection.js";
import { protectedMediaPort } from "../identity/jellyfin-protection.js";
import { Services } from "../service-api.js";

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
    // Laufendes qBittorrent schreibt seine Einstellungen beim Beenden zurück – vorher anhalten, sonst gehen Änderungen verloren
    const exists = await apps.get(VPN_APP);
    if (exists?.state === "RUNNING") await apps.stop(VPN_APP);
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
    // Anmeldung auf StackPilots qBittorrent-Zugangsdaten (aus dem übernommenen Plan), sonst Zufallspasswort der App
    const plan = this.engine?.()?.current()?.plan;
    const creds = plan?.spec?.username ? serviceCredentials(this.vault(), plan, "qBittorrent") : null;
    await atomic(qconf, creds ? qbittorrentLogin(bindQbittorrentToTunnel(before), creds) : bindQbittorrentToTunnel(before), 0o640);
    let app = exists ? await apps.update(VPN_APP, compose) : await apps.create(VPN_APP, compose);
    if (exists && app?.state !== "RUNNING") app = await apps.start(VPN_APP);
    this.vault().set("truenas:vpn-settings", { profileId, bind, webPort, probePort: webPort + 1, downloads });
    return app;
  }

  /**
   * Nach einem StackPilot-Update: Prüfdienst der VPN-App auf den Stand dieser Fassung bringen (z. B. YouTube-Weiterleitung).
   * Nur wenn sich die Datei unterscheidet; dann wird die VPN-App neu gestartet (Downloads kurz unterbrochen).
   */
  async refreshVpnProbe() {
    const s = this.vault().get("truenas:vpn-settings");
    if (!s?.downloads) return { changed: false };
    const file = this.local(path.join(this.vpnDirs(s.downloads).probe, "vpn-probe.mjs"));
    if ((await readFile(file, "utf8").catch(() => null)) === VPN_PROBE_SERVER) return { changed: false };
    if (!(await this.platform.apps().get(VPN_APP))) return { changed: false };
    await atomic(file, VPN_PROBE_SERVER, 0o644);
    await this.platform.apps().restart(VPN_APP);
    return { changed: true };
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
    const latest = current?.job.status === "completed" ? current.plan : null;
    const previous = latest?.platform === "truenas" && latest.adoptedFrom ? (this.engine().store.plan(latest.adoptedFrom) || latest) : latest;
    return {
      services: found.services,
      problems: found.problems,
      storage: found.storage,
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
    // Erneute Übernahme (z. B. nachdem HexOS weitere Apps installiert hat): vom ursprünglichen Plan ausgehen
    const base = current.plan.platform === "truenas" && current.plan.adoptedFrom ? (engine.store.plan(current.plan.adoptedFrom) || current.plan) : current.plan;
    const { plan, missing } = adoptedPlan(base, found, { hostAddress });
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
    if (!(await apps.get(IDENTITY_APP))) return { app: await apps.create(IDENTITY_APP, compose), ports: identityPorts(compose) };
    let app;
    try {
      app = await apps.update(IDENTITY_APP, compose);
    } catch (e) {
      // Ändern sich die Netze, kann Docker sie nicht neu anlegen, solange Rückkanal/Jellyfin-Schutz daran hängen
      // („active endpoints“): beide kurz anhalten, Anmeldung starten, beide wieder starten.
      if (!/active endpoints|Failed 'up'/i.test(String(e.message))) throw e;
      const paused = [];
      for (const name of [BACKCHANNEL_APP, MEDIA_APP]) {
        const a = await apps.get(name).catch(() => null);
        if (a && a.state !== "STOPPED") { await apps.stop(name); paused.push(name); }
      }
      try { app = await apps.start(IDENTITY_APP); }
      finally { for (const name of paused) await apps.start(name).catch(() => {}); }
    }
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

  /**
   * Rückkanal-Zertifikat erneuern (ohne docker exec): Ablauf prüfen, 30 Tage vorher neues Paar über Tailscales
   * LocalAPI holen, Dateien + Hashes schreiben, sp-backchannel neu starten. Ohne Rückkanal: nichts zu tun.
   */
  async renewBackchannelCert({ force = false, now = Date.now() } = {}) {
    const c = this.#stackContext();
    const key = `oidc-backchannel:${c.rootId}`;
    const bc = this.vault().get(key);
    if (!bc?.directory) return { renewed: false, reason: "kein Rückkanal" };
    const expires = (pem) => Date.parse(new X509Certificate(pem).validTo);
    const certFile = this.local(path.join(bc.directory, "tls/cert.pem"));
    const before = expires(await readFile(certFile, "utf8"));
    if (!force && before > now + 30 * 86400000) return { renewed: false, expiresAt: new Date(before).toISOString() };
    const pair = await this.platform.tailscale.certPair(bc.hostname);
    const after = expires(pair.cert);
    const x = new X509Certificate(pair.cert);
    if (!x.checkHost(bc.hostname) || !x.checkPrivateKey(createPrivateKey(pair.key)))
      throw userFacing("Tailscale lieferte kein passendes Zertifikat für den Rückkanal.");
    if (after <= now) throw userFacing("Tailscale lieferte ein abgelaufenes Zertifikat.");
    const conf = await readFile(this.local(path.join(bc.directory, "nginx.conf")), "utf8");
    const written = await writeBackchannelFiles({ ...bc, directory: this.local(bc.directory) }, { conf, ...pair });
    this.vault().set(key, { ...written, directory: bc.directory });
    await this.platform.apps().restart(BACKCHANNEL_APP);
    return { renewed: after !== before, expiresAt: new Date(after).toISOString(), previous: new Date(before).toISOString() };
  }

  /** Täglich prüfen (nur TrueNAS mit übernommenem Plan); Fehler bleiben im Status sichtbar. */
  startRenewal(interval = 86400000) {
    const run = () => this.renewBackchannelCert().then((r) => { this.renewal = { ...r, checkedAt: new Date().toISOString() }; },
      (e) => { this.renewal = { error: e.message, checkedAt: new Date().toISOString() }; });
    const tick = () => { try { if (this.engine?.()?.current()?.plan?.platform === "truenas") void run(); } catch {} };
    this.renewalTimer = setInterval(tick, interval);
    this.renewalTimer.unref?.();
    this.renewalStart = setTimeout(() => {
      tick();
      try {
        if (this.engine?.()?.current()?.plan?.platform === "truenas")
          void this.refreshVpnProbe().then((r) => r.changed && console.log("VPN-Prüfdienst aktualisiert, VPN-App neu gestartet."), () => {});
      } catch {}
    }, 60000);
    this.renewalStart.unref?.();
  }
  stopRenewal() { clearInterval(this.renewalTimer); clearTimeout(this.renewalStart); }

  async #createOrUpdate(name, compose) {
    const apps = this.platform.apps();
    const reasons = await apps.validate(name, compose);
    if (reasons.length) throw userFacing(`${name} abgelehnt: ${reasons.join("; ")}`);
    return (await apps.get(name)) ? apps.update(name, compose) : apps.create(name, compose);
  }

  /**
   * Anmeldung auf den Namen des eigenen Tailscale-Geräts umstellen (z. B. „hexmedia“).
   * Reihenfolge: Dateien + Einträge → Blueprint/Basis-Adresse in Authentik → Apps neu → Jellyfin-SSO → Serve.
   */
  async renameHost() {
    const c = this.#stackContext();
    const ts = await this.platform.tailscale.status();
    const newName = ts.dnsName;
    if (!newName || !ts.online) throw userFacing("Eigenes Tailscale-Gerät ist nicht angemeldet/online.");
    const keys = { identity: `identity-preparation:${c.rootId}`, protection: `jellyfin-protection:${c.rootId}`, backchannel: `oidc-backchannel:${c.rootId}` };
    const identity = this.vault().get(keys.identity);
    if (!identity?.directory) throw userFacing("Keine Anmeldung (Authentik) vorhanden.");
    const r = await renameIdentityFiles({ identity, protection: this.vault().get(keys.protection), backchannel: this.vault().get(keys.backchannel), newName });
    const steps = [];
    if (r.changed) {
      this.vault().set(keys.identity, r.identity);
      if (r.protection) this.vault().set(keys.protection, r.protection);
      steps.push(`Dateien ${r.oldName} → ${newName}`);
    }
    const record = this.vault().get(keys.identity);
    // Authentik: Blueprint (Redirect-URIs) und Basis-Adresse
    await this.ensureIdentity();
    const runner = authentikRunner(this.platform.env);
    for (let i = 0; i < 40; i++) {
      try { const b = await runner.blueprint(record); if (b.code === 0) break; } catch {}
      if (i === 39) throw userFacing("Authentik hat den Blueprint nicht übernommen.");
      await new Promise((res) => setTimeout(res, 5000));
    }
    steps.push("Blueprint angewendet");
    const settings = await runAuthentikScript({ record, script: new URL("../identity/settings.py", import.meta.url),
      request: { expected: `https://${newName}:8443`, apply: true, replace: true }, marker: "STACKPILOT_SETTINGS=",
      notReady: "Authentik nicht bereit.", unconfirmed: "Authentik-Einstellungen nicht bestätigt.", runner });
    steps.push(`Basis-Adresse ${settings.baseUrl}${settings.changed ? " (geändert)" : ""}`);
    // Rückkanal: Konfiguration + Zertifikat für den neuen Namen
    const bc = this.vault().get(keys.backchannel);
    if (bc?.directory) {
      const pair = await this.platform.tailscale.certPair(newName);
      const next = await writeBackchannelFiles({ ...bc, hostname: newName }, { conf: backchannelConfig(newName, "ix-sp-identity-gateway-1"), ...pair });
      this.vault().set(keys.backchannel, next);
      steps.push("Rückkanal-Zertifikat erneuert");
    }
    await this.ensureMedia();
    await this.ensureBackchannel();
    await this.platform.apps().restart("sp-media");
    // Jellyfin-SSO-Plugin auf den neuen Namen
    const services = new Services(c.plan, this.vault(), null);
    const auth = 'MediaBrowser Client="StackPilot", Device="Server", DeviceId="stackpilot", Version="0.1.0"';
    const cred = services.credentials("Jellyfin");
    const login = await services.request("Jellyfin", "/Users/AuthenticateByName", { method: "POST", headers: { Authorization: auth }, body: { Username: cred.username, Pw: cred.password } });
    const headers = { Authorization: `${auth}, Token="${login.AccessToken}"` };
    const current = (await services.request("Jellyfin", "/sso/OID/Get", { headers }))?.stackpilot;
    if (current) {
      const endpoint = `https://${newName}:8443/application/o/stackpilot-jellyfin/`;
      if (current.OidEndpoint !== endpoint) {
        await services.request("Jellyfin", "/sso/OID/Add/stackpilot", { method: "POST", headers, body: { ...current, OidEndpoint: endpoint } });
        const after = (await services.request("Jellyfin", "/sso/OID/Get", { headers }))?.stackpilot;
        if (after?.OidEndpoint !== endpoint) throw userFacing("Jellyfin hat die neue Anmeldeadresse nicht bestätigt.");
        const ssoKey = `identity-sso:${record.id}`;
        const stored = this.vault().get(ssoKey);
        if (stored) this.vault().set(ssoKey, { ...stored, configurationHash: ssoHash(staticConfig(after)) });
      }
      steps.push("Jellyfin-SSO umgestellt");
    }
    // Serve des eigenen Geräts (nur Tailnet)
    const serve = await this.platform.tailscale.serve();
    const routes = renameServeRoutes(record.input.gatewayPort || 19080, protectedMediaPort);
    await this.platform.tailscale.setServe(serveConfig(newName, routes), serve.etag);
    steps.push("Serve 443/8443 gesetzt");
    return { hostname: newName, steps };
  }
}
