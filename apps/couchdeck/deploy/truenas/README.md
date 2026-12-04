# Couchdeck als TrueNAS/HexOS-App

Couchdeck läuft hier als eigene App direkt auf dem NAS, am Fernseher, der an dessen HDMI hängt. StackPilot
braucht es dafür nicht: Jellyfin, Seerr und die Medienordner werden direkt angesprochen.

| Datei | Zweck |
|---|---|
| `Dockerfile` | Abbild: Electron, cage, mpv, PipeWire, yt-dlp, VA-API (AMD `radeonsi`, Intel `iHD`) |
| `entrypoint.sh` | startet als root nur mit SETUID/SETGID, ermittelt die Gruppen von `/dev/dri`, `/dev/input`, `/dev/snd`, wechselt dann endgültig zu 568:568 ohne Sonderrechte |
| `run.sh` | Ton (D-Bus-Sitzung, PipeWire, WirePlumber), GPU-Treiber, AirPlay-Ausgänge, danach die Startschleife `deploy/bash_profile` (Bildschirm an → Oberfläche, aus → warten oder Musik-Jam ohne Bild) |
| `set-seerr-key` | Seerr-API-Schlüssel verdeckt abfragen, prüfen, in `/data/.config/couchdeck/seerr.json` speichern |
| `set-lidarr-key` | Lidarr-API-Schlüssel verdeckt abfragen, prüfen, in `/data/.config/couchdeck/lidarr.json` speichern (Musikwünsche) |
| `couchdeck-app.yaml` | Vorlage für „Install via YAML“ |

## Einrichten (einmalig)
1. Ordner `<POOL>/Applications/couchdeck/data` anlegen, Besitzer 568:568, Rechte 0700.
2. App per YAML anlegen (`couchdeck-app.yaml`, Platzhalter ersetzen: Ports der HexOS-Apps, Pools, Abbild-Besitzer).
3. Am Fernseher mit Quick Connect anmelden (Konto `wohnzimmer`).
4. Seerr verbinden: `sudo docker exec -it -u 568 $(sudo docker ps -qf name=couchdeck) /opt/couchdeck/set-seerr-key`.
5. Optional Lidarr verbinden (Musikwünsche in der Weboberfläche): `sudo docker exec -it -u 568 $(sudo docker ps -qf name=couchdeck) /opt/couchdeck/set-lidarr-key`.

## Umgebung
| Variable | Bedeutung |
|---|---|
| `COUCHDECK_JELLYFIN_URL` | Jellyfin-Adresse (gilt bei jedem Start; eine StackPilot-Übergabe hätte Vorrang) |
| `COUCHDECK_SEERR_URL` | Seerr-Adresse, falls `seerr.json` keine enthält |
| `COUCHDECK_LIDARR_URL` | Lidarr-Adresse, falls `lidarr.json` keine enthält |
| `COUCHDECK_MEDIA_DIRS` | Medienordner im Container, durch `:` getrennt – für „… frei“ und die Belegung im Menü |
| `COUCHDECK_SERVICES` | Statusanzeige im Menü: `Name=URL,Name=URL` |
| `COUCHDECK_AIRPLAY` | AirPlay-Lautsprecher fest nach Adresse: `WiiM=<IPv4>[:Port]` (im Container gibt es kein mDNS) |
| `COUCHDECK_GROUPS` | zusätzliche Gruppen (Zahlen, Komma), z. B. für einen fremden Übergabeordner |

## YouTube über VPN (optional)
Ordner mit `youtube-vpn.json` `{ "version": 1, "proxy": "http://127.0.0.1:<port>", "token": "<mind. 16 Zeichen, ohne :>" }`
nach `/var/lib/couchdeck` einbinden (nur lesend). Couchdeck meldet sich am Proxy als Benutzer `couchdeck` mit dem
Token als Passwort an und baut nur CONNECT-Tunnel zu YouTube/Google auf Port 443. Ein Proxy ohne Profilwechsel
(z. B. der eingebaute HTTP-Proxy von Gluetun) ist in Ordnung: `POST /next` wird dann einfach nicht verstanden,
Couchdeck wechselt nicht und meldet keinen Fehler.

## Was im Container anders ist
- Kein Ein/Aus des Servers und kein Bluetooth im Menü. Der TrueNAS-Kern hat kein Bluetooth und keinen
  Xbox-Treiber (xpad): Controller per USB oder eigenem 2,4-GHz-Empfänger (z. B. PlayStation per Kabel, Switch Pro/8BitDo
  im Switch-/D-Input-Modus). Eingabegeräte werden als Ordner eingebunden, neue (auch Maus) erscheinen sofort.
- `/tmp` muss ausführbar sein (`/tmp:exec,mode=1777`): yt-dlp entpackt sich beim Start dorthin.
- Ohne StackPilot fehlen: Einzelfolgen/Staffeln suchen, pausieren, löschen und die Filmgrößen-Grenze.
- Chromium läuft ohne eigene Sandbox (im Container gibt es weder setuid noch Benutzer-Namensräume); der Container
  selbst ist abgeschottet (nur lesend, keine Capabilities nach dem Start, no_new_privs).
- App-Update: TrueNAS beendet Couchdeck sauber (bis 30 s), ein Musik-Jam wird in `/data` gesichert und läuft
  nach dem Update mit demselben Link weiter.

## Prüfen in der Test-VM
`scripts/testvm/couchdeck-container-check.cjs` (Ablauf im Kopf der Datei).

Seit Dezember 2026 auf der Ubuntu-Test-VM **test-ubuntu** (Hexmax, ohne StackPilot) – die ganze Runde vom
Laptop aus:

```bash
scripts/testvm/couchdeck-check-test-ubuntu.sh --bilder <lokaler ordner>
```

- Kopiert den Arbeitsstand des Repos (versionierte und neue, nicht ignorierte Dateien) frisch nach `~/cd-test`
  und startet dort `scripts/testvm/couchdeck-check-test-ubuntu-vm.sh`: Unit-Tests → `docker build` (Abbild
  `couchdeck:cdtest`, Protokoll `~/cd-test-build.log`) → Test-Jellyfin → Containerprüfung (mit
  `CD_SHOTS`) → Aufräumen. Mit `--bilder` kommen die Bildschirmfotos („Läuft gerade“: `np-warteschlange.png`,
  `np-beide.png`, `np-gross.png`, `np-mehr.png`) in den lokalen Ordner.
- Test-Jellyfin: `scripts/testvm/couchdeck-fixture-standalone.mjs setup|cleanup <lauf>` startet einen eigenen
  Container `cd-test-jellyfin` (Abbild `jellyfin/jellyfin:12.4`, nur `127.0.0.1:18096`, läuft als VM-Benutzer,
  alle Daten in `~/cd-test-lauf`), erzeugt mit dessen ffmpeg sechs Sinus-Titel mit Cover und einen 60-s-Testfilm,
  richtet Jellyfin ohne Oberfläche ein (Testkonto mit Zufallspasswort) und schreibt `config.json` (600,
  Ton/Bild aus). `cleanup` entfernt Container und Laufordner.
- Navidrome-Schritt: die Prüfung startet `deluan/navidrome:0.65.0` selbst (Abbild holt das VM-Skript); das
  ffmpeg dafür kommt aus dem Abbild von `CD_JELLYFIN_CONTAINER` (hier `cd-test-jellyfin`).
- Optionen: `--mit-entdecken` (echte Abrufe HN/TKSST/1 YouTube-Suche – sparsam), `--behalte-abbild`.
- Voraussetzungen in der VM: `docker.io` + `docker-buildx` (sudo ohne Passwort), Node 24 in `~/.local/node`.
  Jellyfin-/Navidrome-Abbilder und der Bau-Cache bleiben liegen (schnellerer nächster Lauf).
- Kein Ton, kein AirPlay (ohne `COUCHDECK_AIRPLAY` gibt es im Container keinen AirPlay-Ausgang), nie der WiiM.
  Couchdeck selbst lauscht während der Prüfung im Heimnetz der VM (Jam 8765, Cast/DIAL, Hörprotokoll 4180);
  am Ende sind alle Testcontainer entfernt.
- Grafik in der VM: QXL ohne Render-Knoten (nur `/dev/dri/card1`, Auflösung 1024×768); Oberfläche in cage,
  Bild-in-Bild unter sway und Bildschirmfotos laufen damit (VA-API/Hardware-Dekodierung wird nicht geprüft).
- In sp-test (reatest, nicht mehr in Gebrauch) lief die Prüfung mit `couchdeck-jam-fixture.mjs` gegen die
  StackPilot-Installation.
