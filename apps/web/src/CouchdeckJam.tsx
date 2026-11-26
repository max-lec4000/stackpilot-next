import { useCallback, useEffect, useState } from "react";
import { get } from "./ServerCheck";
import { action } from "./RetirementPanel";
import { ConfirmBar, StatusBadge, useAction } from "./ui";

type Entry = { id: string; title: string | null; artist: string | null; by: string | null; guestId: string | null };
type Jam = {
  active: boolean; port: number | null;
  libraries: { id: string; name: string | null; selected: boolean }[];
  urls?: { lan: string | null; tailnet: string | null }; qr?: string | null;
  mode?: "playing" | "stopped" | "interrupted" | "idle"; volumeLimit?: number | null; volume?: number | null;
  current?: Entry | null; queue?: Entry[]; queueLength?: number;
  guests?: { id: string; name: string | null; blocked: boolean }[];
};
type Remote = { live: boolean; version: string | null; mode: "ui" | "headless"; jam: Jam | null };

const modeText: Record<string, [string, "success" | "warning" | "neutral" | "info"]> = {
  playing: ["Läuft", "success"], stopped: ["Angehalten", "warning"], interrupted: ["Wartet – am Fernseher läuft etwas anderes", "info"], idle: ["Nichts in der Warteschlange", "neutral"],
};
const LIMITS = [30, 40, 50, 60, 70, 80, 90, 100];

/** Couchdeck → Musik-Jam: Gäste bestimmen per QR-Code die Musik (J2: auch bei ausgeschaltetem Fernseher). */
export function CouchdeckJam() {
  const [data, setData] = useState<Remote | null>(null), [confirmStop, setConfirmStop] = useState(false), [confirmRotate, setConfirmRotate] = useState(false);
  const [limit, setLimit] = useState<number | null>(null), [libs, setLibs] = useState<string[] | null>(null), [starting, setStarting] = useState(false);
  const { busy, error, notice, setError, run } = useAction();
  const load = useCallback(async () => {
    try { setData(await get<Remote>("/api/couchdeck/remote")); } catch (e) { setError((e as Error).message); }
  }, [setError]);
  const active = !!data?.live && !!data.jam?.active;
  useEffect(() => {
    void load();
    // Während eines Jams (oder kurz nach „Jam starten“) öfter nachsehen
    const t = setInterval(() => { if (document.visibilityState !== "hidden") void load(); }, active || starting ? 4000 : 15000);
    return () => clearInterval(t);
  }, [load, active, starting]);
  useEffect(() => { if (active) setStarting(false); }, [active]);
  const send = (key: string, body: Record<string, unknown>) => run(key, async () => {
    const r = await action<{ message: string }>("/api/couchdeck/remote", body);
    setTimeout(() => void load(), 900);
    return r.message;
  });
  if (!data) return null;
  const jam = data.live ? data.jam : null;
  // Ältere Couchdeck-Fassung ohne Jam (meldet keinen Jam-Teil)
  if (data.live && !data.jam) return null;
  const head = (
    <div className="couchdeck-remote-head">
      <h3>Musik-Jam</h3>
      <span className="muted">
        {active ? <StatusBadge tone={modeText[jam!.mode || "idle"][1]}>{modeText[jam!.mode || "idle"][0]}</StatusBadge> : null}
        {active && data.mode === "headless" ? <> <StatusBadge tone="info">ohne Bild (Fernseher aus)</StatusBadge></> : null}
      </span>
    </div>
  );
  if (!active) {
    return (
      <section className="tile couchdeck-remote" aria-label="Musik-Jam">
        {head}
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="success" role="status">{notice}</p>}
        <p className="muted">
          Gäste im Heimnetz oder Tailnet öffnen über einen QR-Code eine Webseite – ohne App und Konto –, suchen in deiner Musik und hängen Songs an die
          gemeinsame Warteschlange. Couchdeck spielt sie über den gewählten Audioausgang. Das geht auch bei ausgeschaltetem Fernseher.
        </p>
        <div className="couchdeck-actions">
          <button disabled={!!busy || starting} onClick={() => void send("jam-start", { action: "jam-start" }).then((ok) => { if (ok) setStarting(true); })}>
            {busy === "jam-start" || starting ? "Jam wird gestartet …" : "Jam starten"}
          </button>
        </div>
        {jam && jam.libraries.length > 1 && <Libraries jam={jam} libs={libs} setLibs={setLibs} busy={busy} send={send} />}
      </section>
    );
  }
  const j = jam!;
  return (
    <section className="tile couchdeck-remote couchdeck-jam" aria-label="Musik-Jam">
      {head}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}
      <div className="couchdeck-jam-grid">
        <div className="couchdeck-jam-qr">
          {j.qr ? <img src={j.qr} alt="QR-Code zum Jam" width={180} height={180} /> : null}
          <p className="muted">Mit der Handykamera scannen</p>
          {j.urls?.lan && <p><a href={j.urls.lan} target="_blank" rel="noreferrer">{j.urls.lan.replace(/^http:\/\//, "")}</a></p>}
          {j.urls?.tailnet && <p className="muted">Tailnet: <a href={j.urls.tailnet} target="_blank" rel="noreferrer">{j.urls.tailnet.replace(/^http:\/\//, "")}</a></p>}
        </div>
        <div>
          <h4>Läuft gerade</h4>
          {j.current ? <p><b>{j.current.title}</b>{j.current.artist ? <span className="muted"> · {j.current.artist}</span> : null}<span className="muted"> · von {j.current.by}</span></p>
            : <p className="muted">Noch kein Song – Gäste hängen über den QR-Code Songs an.</p>}
          <div className="couchdeck-actions">
            {j.current && j.mode === "playing" && <button disabled={!!busy} onClick={() => void send("skip", { action: "jam-action", type: "skip" })}>Überspringen</button>}
            {(j.mode === "stopped" || j.mode === "interrupted" || (!j.current && !!j.queue?.length)) &&
              <button disabled={!!busy} onClick={() => void send("resume", { action: "jam-action", type: "resume" })}>Weiter</button>}
            {!confirmRotate && <button disabled={!!busy} onClick={() => setConfirmRotate(true)}>Neuer Link</button>}
            {!confirmStop && <button disabled={!!busy} onClick={() => setConfirmStop(true)}>Jam beenden</button>}
          </div>
          {confirmRotate && (
            <ConfirmBar label="Neuer Link" busy={busy === "rotate"} busyLabel="Wird erneuert …" onCancel={() => setConfirmRotate(false)}
              onOk={() => send("rotate", { action: "jam-rotate" }).then(() => setConfirmRotate(false))}>
              <p>Alle Gäste müssen den QR-Code neu scannen. Die Warteschlange bleibt.</p>
            </ConfirmBar>
          )}
          {confirmStop && (
            <ConfirmBar label="Jam beenden" busy={busy === "stop"} busyLabel="Wird beendet …" onCancel={() => setConfirmStop(false)}
              onOk={() => send("stop", { action: "jam-stop" }).then(() => setConfirmStop(false))}>
              <p>Jam beenden? Der Link wird ungültig und die Musik stoppt.</p>
            </ConfirmBar>
          )}
          <h4>Warteschlange ({j.queueLength ?? 0})</h4>
          {!j.queue?.length ? <p className="muted">Leer.</p> : (
            <ol className="couchdeck-jam-queue">
              {j.queue.map((e) => (
                <li key={e.id}>
                  <span><b>{e.title}</b>{e.artist ? <span className="muted"> · {e.artist}</span> : null}<span className="muted"> · von {e.by}</span></span>
                  <span className="couchdeck-actions">
                    <button disabled={!!busy} onClick={() => void send("rm:" + e.id, { action: "jam-action", type: "remove", entryId: e.id })}>Löschen</button>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {(j.queueLength ?? 0) > (j.queue?.length ?? 0) && <p className="muted">… und {(j.queueLength ?? 0) - (j.queue?.length ?? 0)} weitere.</p>}
          <h4>Gäste ({j.guests?.filter((g) => !g.blocked).length ?? 0})</h4>
          {!j.guests?.length ? <p className="muted">Noch niemand dabei.</p> : (
            <ul className="couchdeck-remote-list">
              {j.guests.map((g) => (
                <li key={g.id}>
                  <b>{g.name}</b> {g.blocked && <StatusBadge tone="danger">gesperrt</StatusBadge>}{" "}
                  <button disabled={!!busy} onClick={() => void send("g:" + g.id, { action: "jam-action", type: g.blocked ? "unblock" : "block", guestId: g.id })}>
                    {g.blocked ? "Sperre aufheben" : "Sperren"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="person-field">
            <label>Lautstärke für Gäste höchstens{" "}
              <select value={limit ?? j.volumeLimit ?? 70} onChange={(e) => setLimit(Number(e.target.value))} disabled={!!busy}>
                {LIMITS.map((v) => <option key={v} value={v}>{v} %</option>)}
              </select>
            </label>
            {limit !== null && limit !== j.volumeLimit && (
              <button disabled={!!busy} onClick={() => void send("limit", { action: "jam-action", type: "limit", value: limit }).then(() => setLimit(null))}>Übernehmen</button>
            )}
            {j.volume !== null && j.volume !== undefined && <span className="muted"> Aktuell {j.volume} %</span>}
          </div>
          {j.libraries.length > 1 && <Libraries jam={j} libs={libs} setLibs={setLibs} busy={busy} send={send} />}
        </div>
      </div>
    </section>
  );
}

function Libraries({ jam, libs, setLibs, busy, send }: {
  jam: Jam; libs: string[] | null; setLibs: (v: string[] | null) => void; busy: string;
  send: (key: string, body: Record<string, unknown>) => Promise<boolean>;
}) {
  const chosen = libs ?? jam.libraries.filter((l) => l.selected).map((l) => l.id);
  const changed = libs !== null;
  return (
    <fieldset className="couchdeck-jam-libs">
      <legend>Durchsuchbare Musikbibliotheken</legend>
      {jam.libraries.map((l) => (
        <label key={l.id}>
          <input type="checkbox" checked={chosen.includes(l.id)} disabled={!!busy}
            onChange={(e) => setLibs(e.target.checked ? [...chosen, l.id] : chosen.filter((x) => x !== l.id))} /> {l.name}
        </label>
      ))}
      {changed && (
        <button disabled={!!busy || !chosen.length} onClick={() => void send("libs", { action: "jam-libraries", ids: chosen }).then(() => setLibs(null))}>
          Speichern
        </button>
      )}
    </fieldset>
  );
}
