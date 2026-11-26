import { JAM_TYPES } from "../../couchdeck.js";
// Couchdeck: Zustand, Starten/Schließen, Verbindung erneuern, Installieren, Aktualisieren,
// Entfernen. (Der lokale Medienzugang /api/couchdeck/media bleibt in der Middleware, weil er
// eine eigene Anmeldung über das Wohnzimmer-Konto hat.)
export function couchdeckRoutes({ couchdeck }) {
  return [
    { method: "GET", path: "/api/couchdeck", guard: "session", handler: () => couchdeck.status() },
    // Bedienung und Diagnose vom Sofa (7.6): Zustandsbericht, Audioausgang, Testton, Lautstärke, Prüfen, Neustart
    { method: "GET", path: "/api/couchdeck/remote", guard: "session", handler: () => couchdeck.remoteStatus() },
    { method: "POST", path: "/api/couchdeck/remote", guard: "session", handler: ({ body }) => {
      if (body.action === "restart" && body.confirmation !== "OK")
        throw Object.assign(new Error("Neustart mit OK bestätigen."), { userFacing: true });
      const short = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined);
      const args = body.action === "volume" ? { percent: body.percent }
        : ["set-sink", "tone"].includes(body.action) ? { name: body.name }
        // Musik-Jam: nur bekannte Aktionen und kurze Kennungen weiterreichen
        : body.action === "jam-action" ? { type: JAM_TYPES.includes(body.type) ? body.type : "", entryId: short(body.entryId), guestId: short(body.guestId), value: Number.isFinite(body.value) ? body.value : undefined }
        : body.action === "jam-libraries" ? { ids: (Array.isArray(body.ids) ? body.ids : []).map(short).filter(Boolean).slice(0, 20) }
        : {};
      return couchdeck.remoteCommand(body.action, args);
    } },
    { method: "POST", path: "/api/couchdeck/action", guard: "session", handler: async ({ body }) => {
      const actions = {
        start: () => couchdeck.start(),
        stop: () => couchdeck.stop(),
        link: () => couchdeck.link(),
        install: () => couchdeck.install(false),
        update: async () => {
          await couchdeck.update(body.version);
          return couchdeck.status();
        },
        "install-youtube": () => couchdeck.install(true),
        remove: () => couchdeck.remove(),
      };
      if (!Object.hasOwn(actions, body.action)) throw new Error("Unbekannte Couchdeck-Aktion.");
      return actions[body.action]();
    } },
  ];
}
