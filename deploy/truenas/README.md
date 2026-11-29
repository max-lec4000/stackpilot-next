# StackPilot auf TrueNAS / HexOS (Vorschau, Phase A2 – Etappen 1 bis 6)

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
  App-Ordner und legt `sp-vpn` an (Gluetun, qBittorrent, Prüfdienst). Die Anmeldung der qBittorrent-Oberfläche setzt
  StackPilot auf seine Zugangsdaten (nur als PBKDF2-Hash, Abschnitt `[WebUI]` wie qBittorrent 5); dafür hält es die App
  kurz an, weil qBittorrent seine Einstellungen beim Beenden zurückschreibt. StackPilot spricht qBittorrent unter der
  Heimnetz-Adresse an, an die die App gebunden ist (nicht 127.0.0.1).
- **Eigenes Mullvad-Gerät für das NAS:** läuft der bisherige Server noch, darf das NAS nicht denselben Geräteschlüssel nutzen.
  Neue WireGuard-Datei (mullvad.net → „Generate key“) Datei-zu-Datei übernehmen, ohne sie auszugeben:
  `docker exec -i <StackPilot-Container> node scripts/truenas/import-vpn-profile.mjs "<Name>" < at-vie-wg-001.conf`
  (`--list` zeigt die Profile mit Kurz-Fingerabdruck, `--remove-key <Fingerabdruck>` entfernt die Profile eines Geräts).
  Das qBittorrent-Profil ist auf TrueNAS immer das der VPN-App (`truenas:vpn-settings`), nicht das des alten Plans.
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

## Anmeldung und Jellyfin-Schutz (Etappe 5)

- **Ausführungsdienst** in `sp-identity` (`identity/runner.py`): ersetzt `docker exec … ak shell` für StackPilots feste
  Authentik-Programme (Zuschauer, Anmelde-Einstellungen). Nur Programme mit bekanntem SHA-256, nur über 127.0.0.1:19099,
  mit Schlüssel aus den Identitätsdaten.
- **Jellyfin-Schutz starten:** `sp-media` (Gateway + Anmeldeprüfung) und `sp-backchannel` (Jellyfin erreicht die Anmeldung
  unter dem Tailnet-Namen) werden aus den übernommenen Einträgen erzeugt und hängen – wie auf dem bisherigen Server – nur im
  Netz der HexOS-Jellyfin-App. Die Prüfung erlaubt fremde Netze nur diesen beiden Apps. Übersteht Stopp/Start/Neuausrollen
  der Jellyfin-App.

Bekannte Grenze: Authentik-Sicherung per Datenbank-Export und das Ausstellen neuer Rückkanal-Zertifikate laufen noch über
Container-Befehle; auf TrueNAS sichern die ZFS-Schnappschüsse/Spiegel die Identitätsdaten mit.

## Neuer Tailnet-Name (Etappe 6)

**Anmeldung umbenennen** stellt alles auf den Namen von StackPilots eigenem Tailscale-Gerät um (z. B. `hexmedia`):
Gateway und Blueprint von Authentik (Redirect-URIs, per Ausführungsdienst angewendet), Jellyfin-Schutz, Rückkanal
(Konfiguration, Netz-Alias, neues Tailscale-Zertifikat über die LocalAPI – `TS_PERMIT_CERT_UID=568` in der Tailscale-App),
Jellyfin-SSO-Plugin (`OidEndpoint`) und Serve (443 → Jellyfin-Schutz, 8443 → Anmeldung, nur Tailnet). Funnel bleibt, wie er ist.
Danach müssen Zuschauergeräte die neue Serveradresse eintragen; Tailnet-Freigaben (Grants) auf das neue Gerät zeigen.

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
  , `integration-import.mjs` (Gesamtsicherung einspielen → Neustart → Authentik starten → HexOS-Übernahme)
  , `integration-stacks.mjs` (Ausführungsdienst, Zuschauerliste, Jellyfin-Schutz, Rückkanal)
  und `integration-rename.mjs` (Umbenennung auf das eigene Tailscale-Gerät)
  – legt die Test-App `sp-it-probe` an und löscht sie wieder, prüft die Ablehnung privilegierter
  Beschreibungen, setzt und entfernt eine Serve-Route und liest einen ARR-Schlüssel.

## Medienpfade (HexOS-Schema)

Jede HexOS-Location ist ein eigenes Dataset und in den Apps als `/movies`, `/shows`, `/music` und `/downloads` eingebunden.
Der Import **kopiert** deshalb (keine Hardlinks über Datasets). StackPilot richtet sich danach:
- Bei der **Übernahme** liest StackPilot aus den Einbindungen von Jellyfin/Radarr/Sonarr/Lidarr ab, welche NAS-Ordner das sind,
  und prüft, ob jede ARR-App seinen Download-Ordner sieht (sonst Hinweis, was in HexOS einzubinden ist).
- **Verbindungen** ziehen die Pfade nach: eigener qBittorrent speichert unter `/downloads/stackpilot/complete|incomplete`
  (Kategorien je Bibliothek), ARR-Medienordner `/movies`, `/shows`, `/music`, Seerr-Zielordner von `/data/media/…` auf
  das HexOS-Schema. Sieht eine ARR-App den Download-Ordner unter einem anderen Pfad, legt StackPilot eine Pfadzuordnung an.
- Damit Papierkorb, Doppelte, Ersetzen/Löschen und die Belegung funktionieren, braucht StackPilot die Bibliotheks-Datasets
  unter demselben Pfad eingebunden (siehe Vorlage). Der Papierkorb liegt im Dataset der Bibliothek
  (`.stackpilot-papierkorb`), Löschen ist dort ein Verschieben. „Verwaiste Downloads“ gibt es auf dem NAS nicht (Import kopiert).
- Belegung je Pool: frei = frei im Pool, belegt = Summe der StackPilot-Ordner.
- Integrationstest: `SP_IT_DOWNLOADS=… node scripts/truenas/integration-media.mjs` (Katalog-Radarr mit /movies und /downloads).

## ARR-Bestand übernehmen (Umzugstag)

HexOS installiert Radarr/Sonarr/Prowlarr/Lidarr/Bazarr frisch. Statt neu einzulesen, übernimmt man ihre **Datenbanken** vom
bisherigen Server – Profile, Überwachung, Verlauf, Indexer und die IDs, auf die Seerr und StackPilot verweisen, bleiben:
1. Medien nach `/mnt/<pool>/Movies|Shows|Music` kopieren (Ordnernamen wie bisher).
2. Je App als root: `migrate-app-data.sh <app> <entpackte Sicherung>/appdata/<app> <Konfig-Ordner der HexOS-App>`.
   ARR: nur `<app>.db` (+ `-wal`/`-shm`) wird ersetzt, `config.xml` von HexOS (Port, API-Schlüssel) bleibt. Bazarr: Datenbank +
   Einstellungen, Port/Basis-Pfad/API-Schlüssel von HexOS bleiben. Neuere HexOS-Versionen stellen ältere Datenbanken selbst um
   (geprüft: Radarr 6.4 → 7.1, Sonarr 4.0 → 5.0).
3. In StackPilot übernehmen (adopt) und **Verbindungen herstellen**: StackPilot stellt jeden Eintrag von `/data/media/…` auf
   `/movies`, `/shows`, `/music` um (Editor ohne Dateien zu bewegen), liest neu ein, vergleicht die Dateizahl und entfernt den
   alten Medienordner; Papierkorb wandert ins Bibliotheks-Dataset. **Vorher** prüft StackPilot, dass jeder Ordner mit Dateien am
   neuen Ort liegt – fehlt einer, wird nichts umgestellt (Radarr/Sonarr würden beim Einlesen sonst die Dateieinträge löschen).
   Solange die Apps den alten Medienordner gar nicht sehen, löschen sie nichts (fehlender Medienordner = Einlesen übersprungen).
- Integrationstest: `SP_IT_DOWNLOADS=… node scripts/truenas/integration-library.mjs` (übernommene Datenbanken + Medien am neuen Ort).

## StackPilot aktualisieren

**Normalweg – über HexOS/TrueNAS:**
- Der Workflow `.github/workflows/images.yml` baut jeden Stand auf `main` als `ghcr.io/<besitzer>/stackpilot:main` und
  `:sha-<12>`. Freigegebene Stände bekommen per Hand-Start („release“ = Commit) das Etikett **`:stable`**.
- Die App auf dem NAS nutzt `:stable` (Vorlage). TrueNAS prüft täglich; HexOS zeigt dann bei der App „Update“, zählt sie bei
  „Update all“ mit und kann sie automatisch einspielen (Auto-Update, jede Fassung eine Woche zurückgehalten).
- In StackPilot (System → StackPilot aktualisieren) vergleicht „Neue Version prüfen“ das laufende Abbild direkt mit der
  Registry (ohne auf die tägliche Prüfung zu warten); „installieren“ lässt TrueNAS das Abbild holen und die App neu erstellen –
  dasselbe wie „Update now“ in HexOS. Nach dem Neustart bestätigt StackPilot die neue Fassung.
- Beim Start prüft StackPilot das Zustandsformat (`state-schema.json`): älter → Umstellung nach einer Kopie der Datenbank,
  neuer (Rückkehr zu einer älteren Fassung) → StackPilot startet nicht und sagt warum.
- Couchdeck wird vom selben Workflow gebaut, sobald `apps/couchdeck/deploy/truenas/Dockerfile` existiert (`…/couchdeck:stable`).
- Integrationstest (Test-VM, App mit `ghcr.io/…/stackpilot:main`): `node scripts/truenas/integration-update.mjs` (Vorschau),
  `… start` (einspielen), `… job` (Stand) – geprüft: neue Fassung erkannt, über TrueNAS eingespielt, danach bestätigt.

**Rückfall – lokal gebautes Abbild** (z. B. Entwicklungsstand ohne Registry, `image: stackpilot:local`, `pull_policy: never`):
- „installieren“ legt nur `state/update/request.json` mit dem Ziel-Commit ab; `scripts/truenas/update-stackpilot.sh` (root,
  TrueNAS-Cronjob jede Minute) holt genau diesen Commit, prüft das Zustandsformat, baut `stackpilot:<commit>`, macht einen
  Schnappschuss, stellt um und prüft die Antwort – sonst zurück zum bisherigen Abbild. Dafür `STACKPILOT_UPDATE_REPO` setzen.
- Einrichten (einmal, als root): Skript und `update.conf` (`APP`, `STATE`, `REPO`, `PORT`, `WORK`) an einen Ort, der nur root
  gehört, dann `midclt call cronjob.create '{"command":"/root/stackpilot-update/update-stackpilot.sh /root/stackpilot-update/update.conf","user":"root","schedule":{"minute":"*","hour":"*","dom":"*","month":"*","dow":"*"},"description":"StackPilot-Update","stdout":false,"stderr":false}'`.

## YouTube-Ausweg für Couchdeck

Sperrt YouTube die Adresse des NAS, schickt Couchdeck YouTube auf Wunsch über StackPilots Weiterleiter (127.0.0.1:4417,
Host-Netz, mit Schlüssel, nur YouTube-/Google-Ziele auf 443). StackPilot legt Adresse und Schlüssel als `youtube-vpn.json` in den
gemeinsamen Übergabeordner (`/var/lib/couchdeck`, Vorlage: `…/stackpilot/couchdeck-link`, in beiden Apps eingebunden).
- **Eigener YouTube-Tunnel:** gibt es ein VPN-Profil mit anderem Schlüssel als qBittorrent, startet StackPilot wireproxy (im Abbild,
  WireGuard im Benutzerraum, keine Rechte) und wechselt bei einer Sperre zum nächsten Profil.
- **Sonst über den qBittorrent-Tunnel:** der Prüfdienst der VPN-App (`vpn-probe`, Netz von Gluetun, 127.0.0.1:<Prüfport>, Schlüssel)
  nimmt die Verbindung per CONNECT an – durch den Tunnel samt Ausfallsperre. Ersetzt `docker exec` vom bisherigen Server.
  Nach einem StackPilot-Update bringt StackPilot den Prüfdienst selbst auf den neuen Stand (VPN-App kurz neu gestartet).
- Integrationstest: `node scripts/truenas/integration-youtube.mjs` (siehe Kopf des Skripts).
- Am Umzugstag: Solange der bisherige Server mit seinem Mullvad-Gerät läuft, dürfen dessen übernommene Profile nicht für den
  eigenen YouTube-Tunnel genutzt werden – YouTube-Auswahl auf „über qBittorrent“ (shared) stellen oder die Profile entfernen.

## Rückkanal-Zertifikat und Sicherung der Anmeldung

- Das Zertifikat des Rückkanals (Jellyfin → Anmeldung) prüft StackPilot täglich und erneuert es 30 Tage vor Ablauf über die
  LocalAPI der eigenen Tailscale-App (Name, Gültigkeit und Schlüssel werden geprüft), danach Neustart von `sp-backchannel`.
  Von Hand: `POST /api/truenas/backchannel/renew`, Stand: `GET /api/truenas/backchannel`.
  Integrationstest: `node scripts/truenas/integration-renew.mjs` (schreibt nichts).
- Eine eigene Identitätssicherung (Datenbank-Export) gibt es auf TrueNAS nicht: Authentiks Daten inklusive Datenbank liegen
  im App-Dataset und sind über die ZFS-Schnappschüsse, die Spiegelung und die externe Sicherung des NAS gesichert.

## Erfahrungen aus dem Umzug (29.11.2026)

- **Hilfsskripte** liegen im Abbild unter `/app/scripts/truenas` (`docker exec <StackPilot> node scripts/truenas/…`).
- **App-Daten übernehmen** (`migrate-app-data.sh`): HexOS-Datasets wie `Applications/jellyfin/config` haben `aclmode=restricted` –
  Dateirechte lassen sich dort nicht setzen; das Skript kopiert deshalb nur Inhalte und Zeitstempel und setzt danach den Besitz 568.
  Bazarr: HexOS bindet Serien dort als `/tv` ein, Sonarr als `/shows` – das Skript trägt die Pfadzuordnung in Bazarr ein.
- **Anmeldung:** TrueNAS gibt App-Netzen IPv6; die Identitäts-App legt ihre Netze ohne IPv6 an (Authentik vertraut nur der
  IPv4-Adresse des Gateways). Müssen die Netze neu angelegt werden, hält StackPilot `sp-backchannel`/`sp-media` kurz an.
- **Tailscale-Gerät anmelden:** Der Anmeldelink wechselt, solange niemand angemeldet ist, etwa alle zwei Minuten – immer den aktuellen
  Link aus dem Status nehmen und gleich bestätigen. Das erste HTTPS-Zertifikat (Let's Encrypt über Tailscale) dauert oft über 30 s.
- **Tailnet-Zugriff:** neues Gerät in den Zugriffsregeln (Ports 443/8443) neben dem alten Server eintragen, sonst ist es nur per Ping
  erreichbar.
- Auf TrueNAS mit `sudo log_subcmds`: lange `midclt`-Argumente (ganze App-Beschreibungen) scheitern – dafür die Python-Bibliothek
  `truenas_api_client` nutzen; `app.config` fremder/eigener Apps nie ausgeben (enthält Geheimnisse).

## Noch offen (nächste Etappen)

Couchdeck-App,
Musikbestand (Musik-Ansicht nutzt noch den Docker-Datenordner).
