# Couchdeck als TrueNAS/HexOS-App

Couchdeck läuft hier als eigene App direkt auf dem NAS, am Fernseher, der an dessen HDMI hängt. StackPilot
braucht es dafür nicht: Jellyfin, Seerr und die Medienordner werden direkt angesprochen.

| Datei | Zweck |
|---|---|
| `Dockerfile` | Abbild: Electron, cage, mpv, PipeWire, yt-dlp, VA-API (AMD `radeonsi`, Intel `iHD`) |
| `entrypoint.sh` | startet als root nur mit SETUID/SETGID, ermittelt die Gruppen von `/dev/dri`, `/dev/input`, `/dev/snd`, wechselt dann endgültig zu 568:568 ohne Sonderrechte |
| `run.sh` | Ton (D-Bus-Sitzung, PipeWire, WirePlumber), GPU-Treiber, AirPlay-Ausgänge, danach die Startschleife `deploy/bash_profile` (Bildschirm an → Oberfläche, aus → warten oder Musik-Jam ohne Bild) |
| `set-seerr-key` | Seerr-API-Schlüssel verdeckt abfragen, prüfen, in `/data/.config/couchdeck/seerr.json` speichern |
| `couchdeck-app.yaml` | Vorlage für „Install via YAML“ |

## Einrichten (einmalig)
1. Ordner `<POOL>/Applications/couchdeck/data` anlegen, Besitzer 568:568, Rechte 0700.
2. App per YAML anlegen (`couchdeck-app.yaml`, Platzhalter ersetzen: Ports der HexOS-Apps, Pools, Abbild-Besitzer).
3. Am Fernseher mit Quick Connect anmelden (Konto `wohnzimmer`).
4. Seerr verbinden: `sudo docker exec -it -u 568 $(sudo docker ps -qf name=couchdeck) /opt/couchdeck/set-seerr-key`.

## Umgebung
| Variable | Bedeutung |
|---|---|
| `COUCHDECK_JELLYFIN_URL` | Jellyfin-Adresse (gilt bei jedem Start; eine StackPilot-Übergabe hätte Vorrang) |
| `COUCHDECK_SEERR_URL` | Seerr-Adresse, falls `seerr.json` keine enthält |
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
