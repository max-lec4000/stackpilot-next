# Couchdeck

Controller-first Vollbild-Oberfläche für Jellyfin auf einem headless Ubuntu-Server –
wie Steam Big Picture unter SteamOS, ohne Desktop-Umgebung.

- **Kein Desktop:** `cage` (Wayland-Kiosk) startet nach dem Boot nur Couchdeck auf tty1.
- **Wiedergabe mit mpv:** Direct Play mit Intel-VA-API, keine Transkodierung auf dem Server.
- **Fernstart:** Couchdeck erscheint in jeder Jellyfin-App unter „Abspielen auf …“.
- **Controller:** Xbox/PlayStation/generische Pads über evdev, auch während der Wiedergabe.
- **Audio:** AirPlay-Empfänger (z. B. WiiM) erscheinen automatisch als Ausgang.
- **Server-Status:** CPU, Temperatur, RAM, Speicher und ein Ping auf Jellyfin, Seerr, *arr und qBittorrent (nur lesend).

## Bereiche

Oben in der Mitte: **🎬 Kino** (blau) · **▶ YouTube** (rot) · **♪ Musik** (grün). Am oberen
Rand noch einmal ↑ drücken → die Leiste wird größer, ←/→ wechselt den Bereich, ↓ zurück.
Schneller: **LB / RB** (Schultertasten) wechseln den Bereich von überall (Tastatur: Bild↑ / Bild↓).
Im Kino gibt es nur Reiter für Filme, Serien und Sammlungen – Musik und Playlists laufen über den Bereich Musik.
Die **🔍 Suche** im Kino zeigt zuerst nur Filme und Serien; Alben findest du dort im Reiter **♪ Musik**.

## YouTube

Über yt-dlp + mpv: keine Werbespots, Sponsor-Abschnitte (SponsorBlock) per Knopf
überspringbar, Steuerung wie bei Filmen. Kanäle und Playlists lassen sich mit ★ merken
und erscheinen dann auf der YouTube-Startseite („Neu von deinen Kanälen“, ohne Tippen).
yt-dlp wird beim Installieren nur nach Rückfrage von den offiziellen GitHub-Releases
geladen und gegen die SHA-256-Prüfsumme geprüft. SponsorBlock erhält nur einen
4-stelligen Hash-Anfang der Video-ID.

### Wenn YouTube eine Bestätigung verlangt

YouTube sperrt bei „Bestätige, dass du kein Bot bist“ einzelne Internetadressen des
Servers – oft nur IPv6 oder nur IPv4. Couchdeck braucht dafür zunächst **keine Anmeldung**:

1. **Automatischer Adresswechsel.** Abrufe laufen zuerst über IPv4; bei einer Sperre
   versucht Couchdeck sofort IPv6 (bzw. umgekehrt) und lässt den gesperrten Weg 30 min
   ruhen. Stream-Adressen gelten nur für die Adresse, über die sie abgefragt wurden – yt-dlp,
   mpv und das Laden der Segmentlisten laufen deshalb über einen kleinen lokalen
   Weiterleiter (nur 127.0.0.1, zufälliger Schlüssel, nur YouTube/Google-Adressen) über
   denselben Weg.
2. **PO-Token-Anbieter** (bgutil, als Dienst `couchdeck-pot`, nur lokal): lässt die Abrufe
   wie einen Browser aussehen. Hilft gegen das Auslösen einer Sperre, hebt eine bestehende
   aber nicht auf.
3. **Sparsames Vorabladen:** erst nach 1,5 s auf einer Kachel, höchstens 4 Abrufe pro
   5 min, nach einer Sperre 10 min gar nicht.

Sind beide eigenen Adressen gesperrt, zeigt Couchdeck einen Dialog mit großem QR-Code
(vom Sofa aus scannbar) und diesen Auswegen:

- **Über VPN versuchen** – nur mit StackPilot und VPN: Couchdeck ruft YouTube für 6 Stunden
  über StackPilots Weiterleiter (127.0.0.1:4417, mit Schlüssel, nur YouTube/Google-Adressen)
  ab. Sind in StackPilot weitere VPN-Profile importiert, läuft das über einen eigenen
  YouTube-Tunnel (wireproxy); sperrt YouTube dessen Adresse, schaltet Couchdeck zum
  nächsten Profil. Sonst geht es durch den Container `vpn-probe` im qBittorrent-Tunnel.
  Gluetun und qBittorrent bleiben dabei unverändert.
- **QR-Code** – Video auf einem Mobilgerät ansehen.
- **Bei YouTube anmelden** – letzte Möglichkeit (siehe unten).

Die Anmeldung: Die echte Google-Anmeldeseite erscheint oben auf dem Bildschirm, unten die
Couchdeck-Leiste.

| Controller | Wirkung |
|---|---|
| Kreuz | nächstes / voriges Feld oder Knopf auf der Seite |
| A | bestätigen (wie Enter) |
| Y | Bildschirmtastatur ein/aus (mit @ . _ + ! ? # usw.) |
| X | bei offener Tastatur: Zeichen löschen |
| ☰ Start | Anmeldung übernehmen |
| B | Tastatur schließen bzw. abbrechen |

Eine Tastatur am Server funktioniert direkt auf der Seite. Ist die Anmeldung erkannt,
übernimmt Couchdeck sie selbst und spielt das Video weiter. Die Sitzung bleibt
gespeichert; yt-dlp nutzt sie über eine Cookiedatei
(`~couchdeck/.config/couchdeck/youtube-cookies.txt`, nur für Couchdeck lesbar).
Verwalten unter **Einstellungen → YouTube → Google-Anmeldung** (an/abmelden).

Hinweise: Am besten ein eigenes Google-Konto nur für Couchdeck verwenden – YouTube kann
Konten, die mit Werkzeugen wie yt-dlp genutzt werden, einschränken. Die Anmeldeseite
darf nur Google/YouTube-Adressen öffnen und hat keinen Zugriff auf Couchdeck. Der
QR-Code zum Ansehen auf einem Mobilgerät bleibt als Ausweichweg.

## Alben abspielen

Öffne unter **♪ Musik** ein Jellyfin-Album. **Album abspielen** startet mit dem ersten
Titel. Wähle einen Song mit **A**, um ab dort bis zum Albumende zu hören. Bei mehreren
CDs spielt Couchdeck die Titel in CD-Reihenfolge.

**Läuft gerade** zeigt links Cover, Titel, Spulbalken, die drei großen Tasten ⏮ ⏯ ⏭ und die Lautstärke
(auch **LT/RT**), rechts Warteschlange und/oder Liedtext – beide offen stehen nebeneinander (**Y** bzw. die
Knöpfe darunter). Zum Album, zum Künstler, Mischen, Wiederholen, Schlaf-Timer, Radio, Playlist, Jam und
Beenden liegen unter **⋯ Mehr**. Die Tastenhinweise unten rechts sind standardmäßig aus (Einstellungen).
Mit **X** (Controller) bzw. der Menü-Taste der Maus (Daumen hinten) reihst du Titel ein: **Zur Warteschlange** spielt sie nach dem
laufenden Titel und vor dem Rest des Albums, **Als Nächstes spielen** ganz vorn.

Mit **↓** am unteren Rand erreichst du den Mini-Player. **Jam starten** (unter **⋯ Mehr**) übernimmt
den laufenden Titel an seiner aktuellen Stelle und hängt den Rest des Albums an.
Ein pausierter Titel bleibt pausiert. Für die Übernahme müssen alle verbleibenden
Titel für den Jam freigegeben sein und in die Warteschlange passen.

## Musik über Navidrome

Ist eine Navidrome-Adresse eingetragen (`COUCHDECK_NAVIDROME_URL`), legst du unter **♪ Musik →
👤 Musik-Profil einrichten** je Person ein Profil mit ihrem Navidrome-Konto an. Danach kommt die
Musik aus Navidrome: Tagesmixe, Smart-Playlists, Radio, Herzen, Liedtexte, Schlaf-Timer, Rückblick
und Playlist-Freigaben. Die Startseite zeigt Tagesmixe, Lieblings-Playlists (☆), zuletzt Gespieltes und Vorschläge, alles
Weitere steht in den Kategorien und in der Suche. Profil wechseln: „⋯ Mehr → Wer hört?“. Details:
`docs/musik-navidrome.md`.

## Musik-Jam

Gäste bestimmen gemeinsam die Musik: **♪ Musik → 🎉 Musik-Jam → Jam starten**. Am Fernseher
erscheint ein QR-Code; wer im Heimnetz oder Tailnet ist, öffnet damit eine Webseite (ohne App,
ohne Konto), sucht in der Jellyfin-Musik und hängt Songs an die gemeinsame Warteschlange.
Alle dürfen verschieben, löschen (mit Rückgängig), überspringen und die Lautstärke bis zur
Grenze (Vorgabe 70 %) ändern. Am Fernseher: A = jetzt spielen, X = löschen, Y = Gast sperren,
LT/RT = verschieben; „Neuer Link“ wirft alle Gäste raus, die Warteschlange bleibt.

Als Gastgeber kannst du am Fernseher **Musik auswählen**, ein Album öffnen oder
einen Song suchen. **An den Jam anhängen** stellt ihn hinten an. **Jetzt im Jam
spielen** wechselt direkt zum gewählten Song. Die übrigen Wünsche behalten ihre
Reihenfolge.

Der Gastdienst läuft nur während eines Jams (Port 8765, `jam.port` in `config.json`) und
nimmt nur Anfragen aus privaten Netzen und dem Tailnet an. Geht der Fernseher aus, spielt der
Jam ohne Bild weiter (`couchdeck-headless`); beim Einschalten übernimmt wieder die Oberfläche –
Link, Gäste und Warteschlange bleiben. In StackPilot steuert die Kachel „Musik-Jam“ (Couchdeck-
Seite) den Jam, auch bei ausgeschaltetem Fernseher. Details: `docs/musik-jam.md`.

## Weboberfläche für Mobilgeräte

Couchdeck lässt sich auch im Browser bedienen: **Menü → 📲 Weboberfläche** einschalten und die angezeigte Adresse
(oder den QR-Code) am Mobilgerät öffnen. Die Startseite zeigt große Kacheln (Läuft gerade, Weiterschauen, Kino,
Musik, Geschickt …); Bereiche wechselst du durch Wischen, die Farbwelt (Holz, Ziegel, Moos, Messing, Schlicht) unter
Status. Damit hast du ein Touchpad mit Zeiger am Fernseher (wie eine Maus) und ein Steuerkreuz, kannst statt mit der Bildschirmtastatur
direkt am Mobilgerät tippen, siehst „Läuft gerade“ mit Warteschlange, Liedtext und Lautstärke und kannst **Fotos, PDFs,
Links und Text auf den Fernseher schicken** (auch per Kurzbefehl aus dem Teilen-Menü; nach 30 Tagen weg).
Unter **Stöbern** suchst du Filme, Serien und Musik, setzt am Fernseher fort, merkst Filme „📌 Später am TV“ (Zeile
auf der Kino-Startseite), stellst Musik als Nächstes oder in die Warteschlange, fragst Fehlendes über Seerr an und
wünschst Alben über Lidarr. Im Bereich Musik findest du Tagesmixe, Playlists, Alben und Radio, steuerst einen **Musik-Jam**
als Gastgeber und stellst einen **Musik-Wecker** (Uhrzeit, Wochentage, langsam lauter; geht auch ohne Bild). Bei
Filmen wird das Mobilgerät zum **Zweitbildschirm**: Zeitleiste mit Vorschaubildern und Kapiteln, Ton und
Untertitel, Intro überspringen, nächste Folge, Schlaf-Timer.
Was ohne Koppeln erlaubt ist, stellst du am TV ein (Standard: alles). Erreichbar ist das nur im Heimnetz und
Tailnet (Port 8766). Abgespielt wird immer am Fernseher. Details: `docs/weboberflaeche.md`.

## Anfragen über Seerr

Unter **➕ Anfragen** auf der Startseite: Entdecken, Suche und „Meine Anfragen“. Entdecken zeigt Alle, Filme oder
Serien als Trends, Beliebt, Bestbewertet oder Demnächst (eingeklappt, ein Druck klappt auf); Genre und Zeitraum bei
Filmen und Serien. Schon Vorhandenes ist dort ausgeblendet. Titelsprache (Original/Deutsch/Englisch): Einstellungen → Kino. Filme oder
einzelne/alle fehlenden Staffeln lassen sich anfragen; Anfragen laufen im Namen des
Seerr-Benutzers, der zum angemeldeten Jellyfin-Benutzer gehört. Einmalig verbinden:

```bash
ssh -t medienserver 'sudo bash /opt/couchdeck/app/deploy/set-seerr-key.sh'
```

Der API-Key steht in Seerr unter Einstellungen → Allgemein. Er wird nur in
`~couchdeck/.config/couchdeck/seerr.json` (Rechte 600) gespeichert; an Seerr wird nichts geändert.

## Bedienung

| Controller | Oberfläche | Während der Wiedergabe |
|---|---|---|
| Steuerkreuz | Navigieren | ← leiser · → lauter · ↓ Audioausgang · ↑ (frei) |
| Linker Stick | Navigieren | ← −10 s · → +30 s |
| A / Kreuz | Auswählen (Banner: abspielen) | Pause · Intro/Werbung überspringen |
| B / Kreis | Zurück · auf Startseite: nach oben, dann Bereichsleiste | Leiste zeigen · **2× beenden** |
| X / Quadrat | Kurzinfo zur Kachel (Tastatur: löschen) | Untertitel wechseln |
| Y / Dreieck | Suche im aktuellen Bereich (Tastatur: Leerzeichen) | Tonspur wechseln |
| LB / RB | Bereich wechseln (Kino · YouTube · Musik) | Vorherige / nächste Folge |
| A halten + Stick/LT/RT | – | schnell spulen: −2 min / +5 min |
| LT / RT | Springen: 6 Kacheln bzw. 3 Rasterzeilen | −10 s / +30 s |
| ☰ Start | Menü | Player-Menü |
| ⧉ View | Bereichsleiste | – |
| Xbox-Taste | Startseite des Bereichs · dort: Menü | Leiste zeigen · **2× beenden** |

Jeder Bereich merkt sich seine Position (auch beim Wechsel mit LB/RB). Unten rechts
stehen immer die Tasten, die gerade sinnvoll sind; die komplette Übersicht steht im
Menü unter **Tastenbelegung**. Läuft Musik (ohne Bild), erscheint unten links ein
Mini-Player – mit ↓ am unteren Rand erreichbar.

Tastatur: Pfeile, Enter, Esc/Backspace, F1 = Menü, im Video `i` = Infos (`I` = technische Angaben).

| Maus | Oberfläche | Während der Wiedergabe |
|---|---|---|
| Links | Auswählen | Pause · Knöpfe der Leiste |
| Rechts | Zurück | schließt Infos/Menü · sonst **2× beenden** |
| Daumen hinten | Kachel: Menü dazu (Titel: Warteschlange) · sonst Hauptmenü | Player-Menü auf/zu |
| Daumen vorn | Infos zur Kachel unter dem Zeiger · nochmal: Kanal bzw. Detailseite | Infos zum Video · nochmal: Kanal bzw. Detailseite |
| Rad drücken | kleines Video zurück ins Vollbild | Bild-in-Bild |
| Rad | Blättern | Lautstärke · über der Zeitleiste spulen · in Menü und Infos blättern |

Rechte Maustaste und Daumentasten sind unter Einstellungen → Maus frei belegbar, die Daumentasten lassen sich tauschen. Ein einzelner Klick beendet nie ein Video.

**Infos zum Video:** Tafel am rechten Rand, das Video läuft weiter. Bei YouTube mit Kanal, Datum, Aufrufen und Beschreibung;
„Kanal besuchen“ macht das Video klein und öffnet die Kanalseite daneben. Die Angaben stammen aus dem Abruf, der das Video
startet. Ohne sway (kein Bild-in-Bild) endet das Video dabei, die Stelle ist gemerkt.

**Nächste Folge:** Der Countdown (Einstellung „Countdown bis zur nächsten Folge“) beginnt mit dem Abspann – bekannt aus
Jellyfins Segmenten oder aus Kapiteln wie „Credits“/„End Credits“/„Outro“. Kommt danach noch eine Szene (Kapitel
„Post-credits scene“ o. Ä. oder Inhalt nach dem Abspann), erscheint ein Hinweis, „Abspann überspringen“ springt zur
Szene und der Countdown kommt erst ganz am Ende; ohne Angaben zum Abspann ebenso erst am Ende. **Abbrechen** blendet
den Countdown aus – die Folge läuft zu Ende, danach startet die nächste trotzdem. Anhalten nach der Folge: Schlaf-Timer
„Ende der Folge“.

**Intro:** Neben Jellyfins Segmenten erkennt Couchdeck den Vorspann an Kapiteln wie „Opening Credits“, „Opening Theme“,
„Intro“ oder „Title Sequence“ (in den ersten 60 % der Folge, 5 s bis 4 min) und zeigt „Intro überspringen“ – oder
überspringt automatisch, je nach Einstellung.

**Ton und Untertitel:** Gestartet wird im Originalton (die in der Datei als Standard markierte Spur). Untertitel:
bei deutschem oder englischem Ton nur erzwungene (Übersetzung fremdsprachiger Stellen), bei anderem Ton deutsche,
sonst englische. Wer in einer Folge Ton oder Untertitel wechselt (Y/X, Menü, Zweitbildschirm), dem merkt sich
Couchdeck die Sprache für **alle weiteren Folgen dieser Serie**; „Gemerkte Sprache · vergessen“ im Player-Menü
setzt das zurück.

**Kino-Startseite:** Weiterschauen, „🆕 Neu hinzugefügt“ (Filme und Serien gemischt, neueste zuerst), Später ansehen,
neue Folgen deiner Serien, nächste Folgen. Wird eine eigene Anfrage verfügbar, fragt Couchdeck „Jetzt ansehen?“ –
nie über einem laufenden Film.

**YouTube – Tonspur und Qualität** (Player-Menü, Weboberfläche): alle Auflösungen und Tonspuren des Videos, Original zuerst.
Gilt für das laufende Video; gestartet wird mit dem Originalton und der Vorgabe aus Einstellungen → YouTube. Viele Videos
haben nur eine Tonspur – lädt ein Kanal einen synchronisierten Film hoch, gibt es das Original dort nicht.

**Musik gleich laut** (Einstellungen → Ton): Lautheitsangleich im Musik-Player (etwa −18 LUFS je Titel), auch
für Dateien ohne ReplayGain-Angaben. Ab Werk aus.

**Version:** Einstellungen → Über Couchdeck (A = jetzt nachsehen). Couchdeck schaut zweimal am Tag im öffentlichen
Repository nach einer neueren Version (nur das Abrufen einer Datei, abschaltbar) und weist darauf hin; eingespielt
wird über die App auf dem NAS.

**Je Serie** (Player-Menü, Abschnitt „Serie“): *Intro* „Überspringen“ oder „Knopf zeigen“ (sonst gilt die
allgemeine Einstellung) und *Nächste Folge* „Ab dem Abspann“ oder „Erst ganz am Ende“ – für Serien mit Szenen nach
dem Abspann, die Jellyfin nicht kennt. Gespeichert in `serien.json` im Einstellungsordner.

## Bildschirm-Automatik

Couchdeck läuft nur, solange ein Bildschirm angeschlossen und eingeschaltet ist
(irgendein Grafikausgang meldet „connected“). Ist er länger als 10 Sekunden weg,
beendet sich Couchdeck sauber (laufende Wiedergabe wird an Jellyfin gemeldet);
kommt er wieder, startet Couchdeck nach wenigen Sekunden neu. Anmeldung und
Einstellungen bleiben erhalten.

**Menü → „⏻ Couchdeck ausschalten“** (mit Rückfrage) beendet die Oberfläche, der
Server läuft weiter. Wieder an: Controller aus- und einschalten (neu verbunden) oder
Bildschirm aus und wieder an.

## Aufbau

```
src/main/main.js      Fenster, IPC, Eingabe-Routing, Fernsteuerung
src/main/jellyfin.js  REST, Quick Connect, WebSocket-Sitzung
src/main/player.js    mpv über JSON-IPC, Warteschlange, Fortschrittsmeldungen, Segmente
src/main/gamepad.js   evdev-Leser für Gamepads/Fernbedienungen
src/main/mouse.js     Maus: welche Taste was tut (Oberfläche und Player)
src/main/video-info.js Infos zum Video: Angaben aufbereiten, Text für mpv umbrechen
src/main/system.js    PipeWire-Ausgänge, Server-Status, Dienst-Pings, Ein/Aus
src/main/music-start.js Musik-Startseite: Lieblings-Playlists, zuletzt gespielt, Vorschläge
src/main/jam*.js      Musik-Jam: Warteschlange, Gastserver, Anbindung an den Player
src/jam/              Gastseite des Musik-Jams (Mobilgerät)
src/main/web-*.js     Weboberfläche: Dienst, Koppeln, Verbindung zum Hauptprozess, „Geschickt“, PDF-Seiten, Stöbern
src/main/watchlist.js Merkliste „Später am TV“ (Jellyfin-Einträge)
src/main/lidarr.js    Musikwünsche über Lidarr
src/main/alarms.js    Musik-Wecker (Weboberfläche)
src/web/              Weboberfläche für Mobilgeräte
src/renderer/         Oberfläche am Fernseher (HTML/CSS/JS, räumliche Navigation), aufgeteilt nach Bereichen:
  app-kern.js         Zustand, Helfer, Fokus/Navigation, Screens, Karten, Anmeldung, Bildschirmtastatur
  app-kino.js         Startseite, Spotlight, Downloads, Bibliothek, Suche
  app-anfragen.js     Anfragen (Seerr), Kurzinfo
  app-einstellungen.js Tastenbelegung, Nachtmodus, Klangprofile, Einstellungen, Bildschirmschoner
  app-bereiche.js     Bereichsleiste Kino/YouTube/Musik
  app-youtube.js      YouTube, Anmeldung, Entdecken
  app-musik.js        Läuft gerade, Mixe, Musikbereich, Jam-Gastgeber
  app-bedienung.js    Mini-Player, Ladeanzeige, Menü
  app-mobil.js        Koppeln, Geschickt/Zeigen, YouTube vom Mobilgerät
  app-start.js        Lautstärke, Bluetooth, Eingabe, Ereignisse, Start
  music-nd.js         Musik über Navidrome (Startseite, Kategorien, Suche)
                      (klassische Skripte mit gemeinsamem globalem Bereich; Reihenfolge in index.html)
deploy/               Installation auf dem Server
```

Einstellungen: `~couchdeck/.config/couchdeck/config.json`
Log: `/var/log/couchdeck/session.log` (lesbar für Gruppe adm)

## Entwicklung

```bash
npm install
ssh -f -N -L 18096:127.0.0.1:8096 medienserver       # Jellyfin des Servers lokal erreichbar machen
COUCHDECK_CONFIG_DIR=/tmp/cdcfg npm run dev      # Fenster-Modus; config.json dort mit jellyfinUrl http://127.0.0.1:18096
```

## Installation auf dem Server

Voraussetzung: Ubuntu Server 24.04 (x86-64 oder arm64) mit angeschlossenem Bildschirm.
Das Installationsskript bringt **alles Nötige** mit: Systempakete per `apt`, die
Electron-Laufzeit (exakt die Version aus `package.json`, von github.com/electron, gegen
die offizielle SHA-256-Prüfsumme geprüft) und – nur nach Rückfrage – yt-dlp für YouTube.
Ist yt-dlp vorhanden und StackPilots Node-Laufzeit da, richtet `deploy/install-pot.sh` den
PO-Token-Anbieter ein (bgutil 2.0.2, feste Prüfsummen, gebaut ohne Paket-Skripte als
Benutzer couchdeck, systemd-Dienst `couchdeck-pot` abgeschottet auf 127.0.0.1:4416).

**Direkt von GitHub:**

```bash
git clone https://github.com/max-lec4000/couchdeck.git
sudo bash couchdeck/deploy/install.sh
```

Das Repository ist privat: Auf dem Server vorher anmelden (z. B. `gh auth login`) oder
mit einem Zugangstoken klonen.

**Update von GitHub:**

```bash
cd couchdeck && git pull && sudo bash deploy/install.sh
```

**Vom Entwicklungsrechner** (bringt Electron aus `node_modules` gleich mit):

```bash
./deploy/push.sh medienserver                          # kopiert nach medienserver:~/couchdeck-staging
ssh -t medienserver 'sudo bash ~/couchdeck-staging/deploy/install.sh'
```

Läuft Couchdeck schon, startet das Skript es am Ende mit der neuen Version neu.

Entfernen: `sudo bash /opt/couchdeck/app/deploy/uninstall.sh`

## Klangprofile

Feste Klangeinstellungen statt dynamischem Nachregeln (kein „Pumpen“): Sprache anheben
(EQ im Sprachbereich, bei 5.1/7.1 zusätzlich lauterer Center-Kanal), Bass/Explosionen
absenken, Höhen, Dynamik (sanfter Kompressor mit langer Erholzeit, nur Spitzen) und Pegel,
am Ende ein Begrenzer gegen Übersteuern. Vorgegeben: Standard, Nacht, Dialog, Kino – alle
bearbeitbar; eigene Profile anlegen, umbenennen, löschen unter **Einstellungen → Ton →
Klangprofile**. Im Film wechselt **Player-Menü → Klangprofil** durch die Profile.

## Selbstheilung

Couchdeck überwacht sich selbst: Antwortet die Oberfläche 30 s nicht, wird sie neu geladen
(3× in 10 min → Neustart). Läuft sie, zeichnet aber 30 s lang kein neues Bild (eingefrorene
Anzeige), beendet sich Couchdeck und die Startschleife startet Anzeige + Oberfläche sofort neu.
Während ein Film läuft, wird die Bildprüfung ausgesetzt. Diagnose:
`COUCHDECK_WATCHDOG_DEBUG=1` protokolliert jeden Herzschlag.

YouTube, lange Videos: ffmpeg hängt bei YouTube-HLS, sobald es mehr als ein Segment weit
springen soll (5-h-Video ab 3:00 h: > 2,5 min ohne Bild). Couchdeck liefert mpv deshalb über
einen lokalen Dienst (nur 127.0.0.1) Playlists, die direkt beim Zielsegment beginnen –
Fortsetzen und weite Sprünge dauern so ~1–2,5 s, egal wie lang das Video ist.

YouTube: Steht das Bild, während der Ton weiterläuft (oder kommt nach 20 s beim Start/Spulen
kein Bild), startet Couchdeck den Player (mpv) neu, holt frische Stream-Adressen und spielt an
derselben Stelle weiter – höchstens zweimal pro Video. Nach einem solchen Hänger wird mpv vor
dem nächsten Video ohnehin frisch gestartet, damit ein hängender Stream nicht nachwirkt.

Weitere Ideen für später: [docs/IDEEN.md](docs/IDEEN.md)
