// Integrationstest Update über die Registry (HexOS-Weg) – NUR auf einem Test-TrueNAS, StackPilot-App mit Abbild ghcr.io/…:main.
// Aufruf im Container: node scripts/truenas/integration-update.mjs [start|job]  (ohne Argument: nur Vorschau)
import { ServiceUpdates } from "../../apps/server/service-updates.js";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";
const t = new TrueNasPlatform();
const u = new ServiceUpdates({ activeLease: () => null }, { truenasApps: () => t.apps() });
const mode = process.argv[2];
try {
  if (mode === "job") console.log("Auftrag:", JSON.stringify(await u.job()));
  else {
    const r = await u.registryMode();
    console.log("Abbild:", r?.image, "| lokale Digests:", (await t.apps().imageDigests(r?.image || "")).length, "| TrueNAS meldet Update:", r?.app?.imageUpdates);
    const p = await u.preview();
    console.log("Vorschau:", JSON.stringify({ mode: p.mode, ready: p.ready, current: p.current, installiert: p.currentVersion, ziel: p.nextVersion, blockers: p.blockers }));
    if (mode === "start" && p.ready) console.log("Start:", JSON.stringify(await u.start({ confirmation: "OK", review: p.review })));
  }
} finally { t.stop(); }
