// System → TrueNAS/HexOS (Phase A2): Anbindung, Apps und eigenes Tailscale-Gerät anzeigen.
export function truenasRoutes({ truenas }) {
  return [
    { method: "GET", path: "/api/truenas/status", guard: "session", handler: () => truenas.status() },
  ];
}
