import { useEffect, useState } from "react";
import { get } from "./ServerCheck";
import { action } from "./RetirementPanel";
import { ConfirmBar, useAction } from "./ui";

type Port = { host: number; ip: string | null; container: number; protocol: string };
type App = { name: string; state: string; managed: boolean; custom: boolean; version: string | null; ports: Port[] };
type Status =
  | { platform: "native"; truenas: false }
  | {
      platform: "truenas";
      truenas: true;
      connected: boolean;
      error: string | null;
      roots: { path: string; allowed: boolean }[];
      apps: App[];
      mediaApps: Record<string, { kind: string; state: string; url: string | null }>;
      tailscale: { hostname?: string; dnsName?: string; online?: boolean; authUrl?: string | null; error?: string } | null;
    };
type Setup = {
  appRoot: string | null;
  roots: string[];
  profiles: { id: string; name: string; endpoint: string }[];
  vpn: App | null;
  tailscale: App | null;
  settings: { profileId: string; bind: string; webPort: number; downloads: string } | null;
};
type Check = { action: string; passed: boolean; reason: string | null };
type Adoption = {
  services: Record<string, { app: string; state: string; port: number; keyFound: boolean | null; authOpen: boolean | null }>;
  problems: string[];
  storage?: { movies?: string; tv?: string; music?: string; downloads?: string; views?: Record<string, string> };
  current: { id: string; platform: string; selected: string[] } | null;
  missing: string[];
};

const STATE: Record<string, string> = { RUNNING: "läuft", STOPPED: "gestoppt", DEPLOYING: "startet", CRASHED: "abgestürzt" };

/** TrueNAS/HexOS: Anbindung, Medien-Apps von HexOS, StackPilots eigene VPN- und Tailscale-App. */
export function TrueNas() {
  const [status, setStatus] = useState<Status | null>(null),
    [setup, setSetup] = useState<Setup | null>(null),
    [form, setForm] = useState({ profileId: "", bind: "", webPort: "18180", downloads: "" }),
    [hostname, setHostname] = useState(""),
    [confirm, setConfirm] = useState<"" | "vpn" | "check" | "tailscale" | "adopt" | "import" | "identity" | "media" | "rename">(""),
    [importForm, setImportForm] = useState({ archive: "", passphrase: "" }),
    [adoption, setAdoption] = useState<Adoption | null>(null),
    [checks, setChecks] = useState<Check[]>([]);
  const { busy, error, notice, setError, run } = useAction();
  async function load() {
    try {
      const s = await get<Status>("/api/truenas/status");
      setStatus(s);
      if (s.truenas) {
        const st = await get<Setup>("/api/truenas/setup");
        setSetup(st);
        setAdoption(await get<Adoption>("/api/truenas/adoption").catch(() => null));
        setForm((f) => ({
          profileId: f.profileId || st.settings?.profileId || st.profiles[0]?.id || "",
          bind: f.bind || st.settings?.bind || "",
          webPort: st.settings ? String(st.settings.webPort) : f.webPort,
          downloads: f.downloads || st.settings?.downloads || "",
        }));
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (!status) return <div className="tile">{error ? <p className="error">{error}</p> : <p className="muted">Wird geladen …</p>}</div>;
  if (!status.truenas)
    return (
      <div className="tile">
        <p className="muted">StackPilot läuft hier nicht als TrueNAS-App (Betriebsart „nativ“).</p>
      </div>
    );
  const own = status.apps.filter((a) => a.managed);
  const media = Object.entries(status.mediaApps);
  return (
    <div className="tile truenas">
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      <p>
        <span className={"badge " + (status.connected ? "badge-ok" : "badge-warn")}>{status.connected ? "Verbunden" : "Keine Verbindung"}</span>{" "}
        StackPilot verwaltet über TrueNAS nur eigene Apps (Name beginnt mit „sp-“) und prüft jede App-Beschreibung vorher selbst:
        keine Sonderrechte, nur freigegebene Datenordner.
      </p>
      {status.error && <p className="error">{status.error}</p>}
      <details>
        <summary>Freigegebene Datenordner ({status.roots.length})</summary>
        <ul className="docker-guard-list">
          {status.roots.map((r) => (
            <li key={r.path}>
              <code>{r.path}</code> {!r.allowed && <span className="error">– nicht zulässig (nur /mnt/&lt;Pool&gt;/…)</span>}
            </li>
          ))}
        </ul>
      </details>
      <h4>Medien-Apps von HexOS</h4>
      {media.length ? (
        <ul className="docker-guard-list">
          {media.map(([name, m]) => (
            <li key={name}>
              {name}: {STATE[m.state] || m.state} {m.url && <code>{m.url}</code>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Keine gefunden.</p>
      )}
      <h4>Eigene Apps</h4>
      {own.length ? (
        <ul className="docker-guard-list">
          {own.map((a) => (
            <li key={a.name}>
              <code>{a.name}</code>: {STATE[a.state] || a.state}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Noch keine.</p>
      )}

      <h4>VPN für Downloads</h4>
      {setup && !setup.profiles.length && <p className="muted">Erst unter Zugriff → VPN ein Mullvad-Profil importieren.</p>}
      {setup && !!setup.profiles.length && (
        <div className="truenas-form">
          <label className="person-field">
            Profil
            <select value={form.profileId} onChange={(e) => setForm({ ...form, profileId: e.target.value })}>
              {setup.profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="person-field">
            Heimnetz-Adresse des NAS
            <input value={form.bind} placeholder="z. B. 192.168.1.10" onChange={(e) => setForm({ ...form, bind: e.target.value })} />
          </label>
          <label className="person-field">
            Port der qBittorrent-Oberfläche
            <input value={form.webPort} inputMode="numeric" onChange={(e) => setForm({ ...form, webPort: e.target.value })} />
          </label>
          <label className="person-field">
            Download-Ordner
            <input value={form.downloads} placeholder="/mnt/<Pool>/Downloads/stackpilot" onChange={(e) => setForm({ ...form, downloads: e.target.value })} />
          </label>
        </div>
      )}
      {setup && !!setup.profiles.length && !confirm && (
        <p>
          <button disabled={!!busy} onClick={() => setConfirm("vpn")}>{setup.vpn ? "VPN-App aktualisieren" : "VPN-App einrichten"}</button>{" "}
          {setup.vpn && <button disabled={!!busy} onClick={() => setConfirm("check")}>VPN prüfen</button>}
        </p>
      )}
      {confirm === "vpn" && (
        <ConfirmBar label="VPN-App einrichten" busy={busy === "vpn"} busyLabel="Wird eingerichtet …" onCancel={() => setConfirm("")}
          onOk={() => run("vpn", async () => {
            await action("/api/truenas/vpn", { confirmation: "OK", ...form, webPort: Number(form.webPort) });
            setConfirm("");
            await load();
            return "VPN-App angelegt. Gluetun baut den Tunnel auf; qBittorrent startet erst, wenn er steht. Danach „VPN prüfen“.";
          })}>
          <p>
            StackPilot legt die App „sp-vpn“ an (Gluetun, qBittorrent, Prüfdienst). Der WireGuard-Schlüssel kommt aus dem Tresor und
            liegt nur als Datei im App-Ordner, nicht in der TrueNAS-Konfiguration. qBittorrent ist fest an den Tunnel gebunden.
          </p>
        </ConfirmBar>
      )}
      {confirm === "check" && (
        <ConfirmBar label="VPN prüfen" busy={busy === "check"} busyLabel="Wird geprüft …" onCancel={() => setConfirm("")}
          onOk={() => run("check", async () => {
            const r = await action<{ checks: Check[] }>("/api/truenas/vpn/check", { confirmation: "OK" });
            setChecks(r.checks);
            setConfirm("");
            return r.checks.every((c) => c.passed) ? "Mullvad-Ausgang und Ausfallsperre bestätigt." : "";
          })}>
          <p>Prüft den Mullvad-Ausgang und hält den Tunnel kurz an, um die Ausfallsperre nachzuweisen.</p>
        </ConfirmBar>
      )}
      {!!checks.length && (
        <ul className="docker-guard-list">
          {checks.map((c) => (
            <li key={c.action}>
              {c.action === "identity" ? "Mullvad-Ausgang" : "Ausfallsperre"}:{" "}
              {c.passed ? <span className="badge badge-ok">bestanden</span> : <span className="error">nicht bestanden – {c.reason}</span>}
            </li>
          ))}
        </ul>
      )}

      <h4>Umzug aus einer Gesamtsicherung</h4>
      {adoption && !adoption.current && (
        <>
          <p className="muted">
            Nur für einen frischen StackPilot: Die Gesamtsicherung des bisherigen Servers (Datei <code>*.spstack</code> in einem
            freigegebenen Ordner) bringt Tresor, Plan, Zuschauer und Anmeldedaten mit. StackPilot startet danach neu.
          </p>
          <div className="truenas-form">
            <label className="person-field">
              Sicherungsdatei
              <input value={importForm.archive} placeholder="/mnt/<Pool>/…/stackpilot-sicherung-….spstack"
                onChange={(e) => setImportForm({ ...importForm, archive: e.target.value })} />
            </label>
            <label className="person-field">
              Passwort der Sicherung
              <input type="password" autoComplete="off" value={importForm.passphrase}
                onChange={(e) => setImportForm({ ...importForm, passphrase: e.target.value })} />
            </label>
          </div>
          {!confirm && <button disabled={!!busy || !importForm.archive || !importForm.passphrase} onClick={() => setConfirm("import")}>Sicherung übernehmen</button>}
        </>
      )}
      {adoption?.current && <p className="muted">StackPilot hat bereits einen Plan – eine Übernahme überschreibt ihn nicht.</p>}
      {confirm === "import" && (
        <ConfirmBar label="Sicherung übernehmen" busy={busy === "import"} busyLabel="Wird geprüft und entpackt …" onCancel={() => setConfirm("")}
          onOk={() => run("import", async () => {
            await action("/api/truenas/import", { confirmation: "OK", ...importForm });
            setImportForm({ archive: "", passphrase: "" });
            setConfirm("");
            return "Sicherung entpackt. StackPilot startet neu und übernimmt den Zustand – danach mit den Zugangsdaten des bisherigen Servers anmelden.";
          })}>
          <p>Der bisherige (leere) Zustand dieses StackPilot bleibt als „vorher-import-…“ erhalten.</p>
        </ConfirmBar>
      )}
      {adoption?.current && !confirm && (
        <p>
          <button disabled={!!busy} onClick={() => setConfirm("identity")}>Anmeldung (Authentik) starten</button>{" "}
          {adoption.current.platform === "truenas" && (
            <button disabled={!!busy} onClick={() => setConfirm("media")}>Jellyfin-Schutz starten</button>
          )}{" "}
          {adoption.current.platform === "truenas" && status.tailscale?.dnsName && (
            <button disabled={!!busy} onClick={() => setConfirm("rename")}>Anmeldung auf {status.tailscale.dnsName.split(".")[0]} umstellen</button>
          )}
        </p>
      )}
      {confirm === "rename" && (
        <ConfirmBar label="Anmeldung umstellen" busy={busy === "rename"} busyLabel="Wird umgestellt …" onCancel={() => setConfirm("")}
          onOk={() => run("rename", async () => {
            const r = await action<{ hostname: string; steps: string[] }>("/api/truenas/rename", { confirmation: "OK" });
            setConfirm("");
            await load();
            return `Umgestellt auf ${r.hostname}: ${r.steps.join(", ")}. Zuschauergeräte jetzt auf die neue Adresse umstellen.`;
          })}>
          <p>
            Authentik, Jellyfin-Schutz, Rückkanal (neues Zertifikat), Jellyfin-SSO und Serve werden auf den Namen von StackPilots
            Tailscale-Gerät umgestellt. Danach erreichen Zuschauer Jellyfin nur noch unter der neuen Adresse.
          </p>
        </ConfirmBar>
      )}
      {confirm === "media" && (
        <ConfirmBar label="Jellyfin-Schutz starten" busy={busy === "media"} busyLabel="Wird gestartet …" onCancel={() => setConfirm("")}
          onOk={() => run("media", async () => {
            await action("/api/truenas/media", { confirmation: "OK" });
            setConfirm("");
            await load();
            return "Jellyfin-Schutz (sp-media) und Rückkanal (sp-backchannel) laufen im Netz der HexOS-Jellyfin-App.";
          })}>
          <p>
            StackPilot startet den Jellyfin-Schutz (Anmeldeprüfung vor Jellyfin) und den Rückkanal, über den Jellyfin die
            Anmeldung erreicht. Beide hängen nur im Netz der Jellyfin-App von HexOS, ohne weitere Rechte.
          </p>
        </ConfirmBar>
      )}
      {confirm === "identity" && (
        <ConfirmBar label="Anmeldung starten" busy={busy === "identity"} busyLabel="Wird gestartet …" onCancel={() => setConfirm("")}
          onOk={() => run("identity", async () => {
            await action("/api/truenas/identity", { confirmation: "OK" });
            setConfirm("");
            await load();
            return "Authentik läuft als App „sp-identity“ mit den übernommenen Daten.";
          })}>
          <p>StackPilot startet Authentik, Datenbank und Anmelde-Gateway aus den übernommenen Daten als eigene App.</p>
        </ConfirmBar>
      )}

      <h4>HexOS-Apps übernehmen</h4>
      {adoption && (
        <>
          <ul className="docker-guard-list">
            {Object.entries(adoption.services).map(([name, a]) => (
              <li key={name}>
                {name} ← <code>{a.app}</code> (Port {a.port})
                {a.keyFound === false && <span className="error"> – Schlüssel nicht lesbar</span>}
                {a.authOpen && <span className="error"> – ohne Anmeldung erreichbar</span>}
              </li>
            ))}
          </ul>
          {adoption.storage && (
            <p className="muted">
              Speicherorte: {([["Filme", adoption.storage.movies], ["Serien", adoption.storage.tv], ["Musik", adoption.storage.music], ["Downloads", adoption.storage.downloads]] as const)
                .filter(([, d]) => d).map(([label, d]) => `${label} ${d}`).join(" · ") || "keine gefunden"}
              {" "}– StackPilot braucht diese Ordner unter demselben Pfad eingebunden (Vorlage <code>deploy/truenas/stackpilot-app.yaml</code>).
            </p>
          )}
          {adoption.problems.map((p) => <p key={p} className="error">{p}</p>)}
          {adoption.current ? (
            <p className="muted">
              Aktueller Plan ({adoption.current.platform === "truenas" ? "bereits TrueNAS" : "bisheriger Server"}): {adoption.current.selected.join(", ")}
              {!!adoption.missing.length && <> – auf HexOS fehlt: {adoption.missing.join(", ")}</>}
            </p>
          ) : (
            <p className="muted">Noch kein Plan – zuerst die Gesamtsicherung des bisherigen Servers wiederherstellen.</p>
          )}
          {adoption.current && !adoption.problems.length && !confirm && (
            <button disabled={!!busy || !form.bind} onClick={() => setConfirm("adopt")}>Auf HexOS-Apps umstellen</button>
          )}
        </>
      )}
      {confirm === "adopt" && (
        <ConfirmBar label="Auf HexOS-Apps umstellen" busy={busy === "adopt"} busyLabel="Wird umgestellt …" onCancel={() => setConfirm("")}
          onOk={() => run("adopt", async () => {
            const r = await action<{ selected: string[]; missing: string[]; keysUpdated: string[]; openAuthentication: string[] }>(
              "/api/truenas/adopt", { confirmation: "OK", hostAddress: form.bind });
            setConfirm("");
            await load();
            return `Umgestellt: ${r.selected.join(", ")}.` + (r.missing.length ? ` Fehlt auf HexOS: ${r.missing.join(", ")}.` : "") +
              (r.openAuthentication.length ? ` Achtung, ohne Anmeldung: ${r.openAuthentication.join(", ")}.` : "");
          })}>
          <p>
            StackPilot schreibt seinen Plan auf die HexOS-Apps um (Adressen {form.bind}, Ports von TrueNAS) und übernimmt die
            API-Schlüssel der ARR-Apps. Zugangsdaten aus der Sicherung bleiben. Der bisherige Plan bleibt gespeichert.
          </p>
        </ConfirmBar>
      )}

      <h4>Eigenes Tailscale-Gerät</h4>
      {status.tailscale?.dnsName && (
        <p>
          <code>{status.tailscale.dnsName}</code> {status.tailscale.online ? <span className="badge badge-ok">online</span> : <span className="muted">offline</span>}
        </p>
      )}
      {status.tailscale?.authUrl && (
        <p>
          Noch nicht angemeldet:{" "}
          <a href={status.tailscale.authUrl} target="_blank" rel="noreferrer">im Tailscale-Konto bestätigen</a>, danach Seite neu laden.
        </p>
      )}
      {!setup?.tailscale && !confirm && (
        <p>
          <input value={hostname} placeholder="Gerätename, z. B. mediaserver" onChange={(e) => setHostname(e.target.value)} />{" "}
          <button disabled={!!busy || !hostname} onClick={() => setConfirm("tailscale")}>Tailscale-Gerät anlegen</button>
        </p>
      )}
      {confirm === "tailscale" && (
        <ConfirmBar label="Tailscale-Gerät anlegen" busy={busy === "tailscale"} busyLabel="Wird angelegt …" onCancel={() => setConfirm("")}
          onOk={() => run("tailscale", async () => {
            await action("/api/truenas/tailscale", { confirmation: "OK", hostname });
            setConfirm("");
            await new Promise((r) => setTimeout(r, 5000));
            await load();
            return "Tailscale-App angelegt. Jetzt das Gerät im Tailscale-Konto bestätigen (Link oben).";
          })}>
          <p>
            StackPilot legt die App „sp-tailscale“ an: ein eigenes Gerät im Tailnet, unabhängig von der Tailscale-App von HexOS.
            Darüber laufen später die Adressen für Jellyfin und die Anmeldung. Funnel bleibt aus.
          </p>
        </ConfirmBar>
      )}
    </div>
  );
}
