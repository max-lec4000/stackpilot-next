// System → TrueNAS/HexOS (Phase A2): Anbindung, eigene Apps (VPN, Tailscale) einrichten und prüfen.
export function truenasRoutes({ truenas, setup }) {
  return [
    { method: "GET", path: "/api/truenas/status", guard: "session", handler: () => truenas.status() },
    { method: "GET", path: "/api/truenas/setup", guard: "session", handler: () => setup.overview() },
    { method: "POST", path: "/api/truenas/vpn", guard: "ok", confirm: "VPN-App mit OK einrichten.",
      handler: ({ body }) => setup.ensureVpn({ profileId: body.profileId, bind: body.bind, webPort: Number(body.webPort) || 18180, downloads: body.downloads }) },
    { method: "POST", path: "/api/truenas/vpn/check", guard: "ok", confirm: "Prüfung mit OK starten (unterbricht den Tunnel kurz).",
      handler: async ({ body }) => ({ checks: [await setup.checkVpn("identity"), ...(body.isolation === false ? [] : [await setup.checkVpn("isolation")])] }) },
    { method: "POST", path: "/api/truenas/tailscale", guard: "ok", confirm: "Tailscale-Gerät mit OK anlegen.",
      handler: ({ body }) => setup.ensureTailscale({ hostname: body.hostname }) },
    { method: "GET", path: "/api/truenas/adoption", guard: "session", handler: () => setup.adoptionPreview() },
    { method: "POST", path: "/api/truenas/adopt", guard: "ok", confirm: "Übernahme der HexOS-Apps mit OK bestätigen.",
      handler: ({ body }) => setup.adopt({ hostAddress: body.hostAddress }) },
    { method: "POST", path: "/api/truenas/import", guard: "ok", confirm: "Übernahme der Sicherung mit OK bestätigen (StackPilot startet danach neu).",
      handler: async ({ body }) => {
        const r = await setup.importBackup({ archive: body.archive, passphrase: body.passphrase });
        // Neustart durch TrueNAS (restart: unless-stopped); beim Start wird der Zustand eingesetzt
        setTimeout(() => process.exit(0), 1500).unref?.();
        return r;
      } },
    { method: "POST", path: "/api/truenas/identity", guard: "ok", confirm: "Identitäts-App mit OK starten.",
      handler: () => setup.ensureIdentity() },
    { method: "POST", path: "/api/truenas/media", guard: "ok", confirm: "Jellyfin-Schutz mit OK starten.",
      handler: async () => ({ media: await setup.ensureMedia(), backchannel: await setup.ensureBackchannel() }) },
    { method: "POST", path: "/api/truenas/rename", guard: "ok", confirm: "Anmeldung mit OK auf den Namen des eigenen Tailscale-Geräts umstellen.",
      handler: () => setup.renameHost() },
    { method: "GET", path: "/api/truenas/backchannel", guard: "session", handler: () => setup.renewal || { checkedAt: null } },
    { method: "POST", path: "/api/truenas/backchannel/renew", guard: "ok", confirm: "Rückkanal-Zertifikat mit OK jetzt erneuern.",
      handler: () => setup.renewBackchannelCert({ force: true }) },
  ];
}
