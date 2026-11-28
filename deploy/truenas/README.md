# StackPilot auf TrueNAS / HexOS (Vorschau, Phase A2 – Etappen 1 und 2)

Stand: Grundlage, noch kein vollständiger Installationsweg. Der bisherige Weg (`install.sh`, nativ oder
`--container`) bleibt unverändert; diese Betriebsart ist nur aktiv mit `STACKPILOT_PLATFORM=truenas`.

## Was diese Etappe kann

- **TrueNAS-Anschluss** (`apps/server/truenas/client.js`): JSON-RPC über `ws://127.0.0.1/api/current`
  (StackPilot im Host-Netz) oder `wss://`. TrueNAS sperrt einen API-Schlüssel, der unverschlüsselt über das
  Netz benutzt wird – der Client verweigert solche Adressen.
- **Eigene Apps nur mit Präfix `sp-`**, fremde Apps (z. B. von HexOS) nur lesen und nie deren vollständige
  Konfiguration (die enthält mit APPS_READ die Geheimnisse aller Apps).
- **Selbstprüfung jeder App-Beschreibung** (`compose-policy.js`): Ein Schlüssel mit APPS_WRITE darf auf
  TrueNAS beliebige Container anlegen (privilegiert, Host-Wurzel, Docker-Socket). StackPilot lehnt das vorher
  selbst ab: keine Sonderrechte, nur freigegebene Datenordner unter `/mnt/<pool>/…`, Host-Netz nur für die
  eigene Tailscale-App, VPN-Rechte nur für Gluetun, Ports nur mit fester Adresse, keine relativen Pfade.
- **VPN-App** (`vpn-app.js`): Gluetun (Mullvad) + qBittorrent; Schlüssel als Secret-Dateien; Port innen = außen;
  qBittorrent wartet beim Start auf den Tunnel und wird fest an `tun0` gebunden; Wächter startet die App neu,
  wenn Gluetun allein neu erstellt wurde.
- **Eigene Tailscale-App** (`tailscale.js`): unabhängig von der Tailscale-App von HexOS; Serve-Routen über die
  LocalAPI (StackPilot als Operator), nur Ziele auf `127.0.0.1`.
- **HexOS-Apps übernehmen** (`hexos-apps.js`): API-Schlüssel aus dem lesend eingebundenen App-Ordner,
  offene Anmeldung (Katalog-ARR startet ohne) wird erkannt.
- **Status**: `GET /api/truenas/status` (angemeldet) – Verbindung, Apps, Medien-Apps, Tailscale-Gerät.

## Einrichtung (Etappe 2)

System → Sicherungen & Updates → **TrueNAS / HexOS** (nur in dieser Betriebsart):
- **VPN-App einrichten:** Profil aus dem Tresor (Zugriff → VPN), Heimnetz-Adresse des NAS, Port, Download-Ordner.
  StackPilot schreibt `wg0.conf`, Prüfschlüssel, Start-Skript und qBittorrent-Bindung (0600 bzw. 0644) in seinen
  App-Ordner und legt `sp-vpn` an (Gluetun, qBittorrent, Prüfdienst).
- **VPN prüfen:** Mullvad-Ausgang und Ausfallsperre über den Prüfdienst im Tunnelnetz (nur 127.0.0.1, mit Schlüssel).
- **Tailscale-Gerät anlegen:** `sp-tailscale` mit Operator-Recht für StackPilot; Anmeldelink erscheint in der Kachel.

## Abbild und App

```bash
docker build -f deploy/truenas/Dockerfile -t stackpilot:local .
```

App-Vorlage: `deploy/truenas/stackpilot-app.yaml` (Platzhalter ersetzen, Ordner vorher mit Besitzer 568 anlegen).

## Prüfen

- Einheitstests: `npm test` (enthält `apps/server/truenas/*.test.js`).
- Integration (nur auf einem Test-TrueNAS): `docker exec <container> node scripts/truenas/integration.mjs`
  und `integration-setup.mjs` (echter Tunnel mit Testprofil, Ausfallsperre, Tailscale-Anmeldelink; räumt wieder auf)
  – legt die Test-App `sp-it-probe` an und löscht sie wieder, prüft die Ablehnung privilegierter
  Beschreibungen, setzt und entfernt eine Serve-Route und liest einen ARR-Schlüssel.

## Noch offen (nächste Etappen)

Adapter der Dienste auf die HexOS-Apps umstellen, Wiederherstellung aus der Gesamtsicherung
in HexOS-Apps, Identitäts-App mit absoluten Pfaden, Couchdeck-App, Speicheranzeigen über mehrere Datasets,
Updates von StackPilot als neues Abbild.
