# StackPilot auf TrueNAS / HexOS (Vorschau, Phase A2 – Etappen 1 bis 4)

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

## HexOS-Apps übernehmen (Etappe 3)

In derselben Kachel: **Auf HexOS-Apps umstellen.** StackPilot schreibt seinen aktuellen Plan (z. B. aus der
wiederhergestellten Gesamtsicherung des bisherigen Servers) auf die von HexOS installierten Apps um: Ports aus TrueNAS,
API-Schlüssel der ARR-Apps aus deren `config.xml` (Ordner lesend eingebunden), Zugangsdaten aus der Sicherung
bleiben. Danach spricht StackPilot die Apps direkt über `127.0.0.1` an; Verbindungen zwischen Apps laufen über die
Heimnetz-Adresse des NAS. Docker-Aufträge lehnt StackPilot in dieser Betriebsart mit klarer Meldung ab.
Apps, die ohne Anmeldung erreichbar sind (Katalog-ARR), werden gemeldet. Couchdeck darf als `sp-couchdeck`
Bildschirm, Eingabegeräte und Ton bekommen (`/run/udev` nur lesend).

## Umzug aus einer Gesamtsicherung (Etappe 4)

Nur für einen frischen StackPilot (ohne abgeschlossenen Plan):
1. **Sicherung übernehmen:** `*.spstack` des bisherigen Servers in einen freigegebenen Ordner legen, Pfad und
   Passwort der Sicherung eingeben. StackPilot prüft und entpackt sie neben seinen App-Ordner und startet neu.
   Beim Start setzt er den Zustand aus der Sicherung ein (Tresor mit Hauptschlüssel, Plan, Zuschauer,
   Authentik-Daten); der bisherige Zustand bleibt als `vorher-import-…` erhalten. Pfade der Identitätsdaten werden
   auf diesen Server umgeschrieben.
2. **Anmeldung (Authentik) starten:** `sp-identity` aus den übernommenen Daten (absolute Pfade, Benutzer 568,
   gleiches internes Netz und Gateway). Benötigt `STACKPILOT_STATE_HOST_DIR` (Host-Pfad von `/state`).
3. **Auf HexOS-Apps umstellen** (Etappe 3), **VPN-App einrichten** (Etappe 2).
4. Daten von Jellyfin/Seerr in die HexOS-Apps: `scripts/truenas/migrate-app-data.sh` als root auf dem NAS
   (App stoppen, Schnappschuss, Inhalt ersetzen, Besitz 568, Jellyfin-Bibliotheken auf /movies, /shows, /music).

Bekannte Grenze: Funktionen, die bisher Befehle im Authentik-Container ausführen (Authentik-Sicherung,
Abmelde-Rückkanal, einzelne Zuschauer-Aktionen), sind in dieser Betriebsart noch nicht umgestellt.

## Abbild und App

```bash
docker build -f deploy/truenas/Dockerfile -t stackpilot:local .
```

App-Vorlage: `deploy/truenas/stackpilot-app.yaml` (Platzhalter ersetzen, Ordner vorher mit Besitzer 568 anlegen).

## Prüfen

- Einheitstests: `npm test` (enthält `apps/server/truenas/*.test.js`).
- Integration (nur auf einem Test-TrueNAS): `docker exec <container> node scripts/truenas/integration.mjs`
  , `integration-setup.mjs` (echter Tunnel mit Testprofil, Ausfallsperre, Tailscale-Anmeldelink; räumt wieder auf)
  , `integration-adopt.mjs` (Übernahme mit temporärem Zustand, Radarr direkt ansprechen)
  und `integration-import.mjs` (Gesamtsicherung einspielen → Neustart → Authentik starten → HexOS-Übernahme)
  – legt die Test-App `sp-it-probe` an und löscht sie wieder, prüft die Ablehnung privilegierter
  Beschreibungen, setzt und entfernt eine Serve-Route und liest einen ARR-Schlüssel.

## Noch offen (nächste Etappen)

Authentik-Funktionen ohne Container-Befehle, Couchdeck-App, Speicheranzeigen über mehrere Datasets,
Updates von StackPilot als neues Abbild.
