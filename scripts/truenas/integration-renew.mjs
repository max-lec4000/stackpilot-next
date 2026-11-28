// Integrationstest Rückkanal-Zertifikat (Phase A2, Etappe 7) – NUR auf einem Test-TrueNAS mit StackPilots
// eigener Tailscale-App. Holt ein Zertifikatspaar über die LocalAPI und prüft es so, wie die Erneuerung es tut
// (Name, Gültigkeit, Schlüssel passt). Schreibt nichts, gibt weder Zertifikat noch Schlüssel aus.
import { X509Certificate, createPrivateKey } from "node:crypto";
import { TrueNasPlatform } from "../../apps/server/truenas/platform.js";

const platform = new TrueNasPlatform();
let failed = false;
const out = (ok, name, info = "") => { failed ||= !ok; console.log(`${ok ? "OK  " : "FEHL"} | ${name}${info ? " | " + info : ""}`); };
try {
  const ts = await platform.tailscale.status();
  out(!!ts.dnsName && ts.online, "Eigenes Tailscale-Gerät online");
  const pair = await platform.tailscale.certPair(ts.dnsName);
  const x = new X509Certificate(pair.cert);
  const days = Math.round((Date.parse(x.validTo) - Date.now()) / 86400000);
  out(!!x.checkHost(ts.dnsName), "Zertifikat gilt für den Gerätenamen");
  out(days > 30, "Gültig", `noch ${days} Tage`);
  out(x.checkPrivateKey(createPrivateKey(pair.key)), "Schlüssel passt zum Zertifikat");
  out(!x.checkHost("anderer." + ts.dnsName.split(".").slice(1).join(".")), "Anderer Name wird abgelehnt");
} catch (e) {
  out(false, "Rückkanal-Zertifikat", e.message);
} finally {
  platform.stop();
}
process.exitCode = failed ? 1 : 0;
