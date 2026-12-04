# Weboberfläche für Mobilgeräte

Stand: 04.12.2026, Stufen W1 „Fernbedienung“ (0.17.0), W3 „Schicken und Zeigen“ (0.18.0) und W2a „Stöbern“
(Couchdeck 0.19.0). Plan und
weitere Stufen: `stackpilot-wissen/plan-couchdeck-weboberflaeche-dokumente.md`.

Couchdeck lässt sich von jedem Mobilgerät aus im Browser bedienen („Mobilgerät“ steht in Couchdeck einheitlich für
Tablet, Handy und Laptop). Es gibt keine App zum Installieren. Abgespielt und gezeigt wird immer in Couchdeck (am Fernseher bzw. über den gewählten Audioausgang),
nie auf dem Gerät selbst.

## Einschalten und öffnen

1. Am Fernseher: **Menü → Mobilgeräte → 📲 Weboberfläche → Weboberfläche: An**.
   Ab Werk ist sie aus. Eingeschaltet läuft sie dauerhaft, auch wenn der Fernseher aus ist.
2. Der Dialog zeigt die Adresse (z. B. `192.168.1.20:8766`) und einen QR-Code dafür. Am Mobilgerät mit der Kamera
   scannen oder die Adresse im Browser öffnen – fertig.
3. **Ohne Koppeln erlaubt** (im selben Dialog, Entscheidung Max): was Geräte im Heimnetz/Tailnet ohne Koppeln dürfen.

   | Einstellung | Fernbedienung, Tippen | Läuft gerade, Lautstärke | Stöbern: Musik | Stöbern: Filme, Merken, Anfragen, Wünsche | Schicken, Zeigen | Geschicktes löschen | Status |
   |---|---|---|---|---|---|---|---|
   | **Alles** (Standard) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
   | Musik + Schicken | – | ✓ | ✓ | – | ✓ | – | ✓ |
   | Nur Schicken | – | – | – | – | ✓ | – | ✓ |

   Eine Änderung gilt sofort, offene Seiten laden ihre Rechte neu.
4. **Koppeln** (optional, für alle Rechte trotz strenger Einstellung): am TV **＋ Gerät koppeln** zeigt einen QR-Code
   und einen 6-stelligen Code (5 Minuten, ein Gerät). Am Mobilgerät unter **Status → Mit Couchdeck koppeln** den Code
   eingeben oder den QR-Code scannen. Das Gerät bleibt gekoppelt (Cookie, ein Jahr). Entfernen: am Fernseher in der
   Geräteliste oder am Gerät unter **Status → Entkoppeln**.

## Aufbau und Farbwelten

Die Oberfläche ist fürs iPad im Wohnzimmer gemacht: große Kacheln, auch aus der Entfernung lesbar.

- **Start:** Uhr und Tag, oben **Suchen** und **Fernbedienung**. Darunter die große Kachel **Läuft gerade** (Cover,
  Titel, ⏮ ⏯ ⏭, Lautstärke mit − / + in 5er-Schritten) und **Weiterschauen** (letzter angefangener Film, sonst
  der erste Eintrag der Merkliste). Kleine Kacheln führen in die Bereiche: **Kino**, **Musik**, **YouTube** (nur wenn
  YouTube eingerichtet ist), **Geschickt**, **Merkliste**, **Status**. Kacheln ohne Recht fehlen.
- **Bereiche:** Start, Läuft gerade, Stöbern, Schicken, Status, Fernbedienung. Wechseln über die Kacheln, oben
  **Suchen** / **Fernbedienung**, **‹ Start** oder durch **Wischen nach links/rechts** (keine Punkte unten).
- **Farbwelten** (unter **Status → Farbwelt**): **Holz** (Standard, ruhiges Furnier, Wand aus breiten Dielen), **Ziegel**,
  **Moos**, **Messing** (Art-déco-Fächer) und **Schlicht** (ohne Verzierung, am sparsamsten). Die Wahl gilt für alle
  Geräte und wird am Fernseher gespeichert (`web.theme` in `config.json`).

## Was geht

- **Fernbedienung:** Die große Fläche ist ein **Touchpad wie am Laptop**: der Finger bewegt einen **Zeiger am
  Fernseher** (relativ, schnelle Bewegungen tragen weiter), **tippen = klicken**, **zwei Finger = scrollen**
  (Mausrad), **mit zwei Fingern tippen = Zurück** (Rechtsklick). Daneben Steuerkreuz mit OK und die Tasten Zurück,
  Start, Menü, Bereich wechseln, Tippen. Liegt am Fernseher ein Video im Vollbild, gibt es keinen Zeiger: dann gilt
  wischen = Richtung, tippen = OK (Hinweis im Touchpad). Mit Tastatur gehen auch Pfeiltasten, Enter und Esc.
- **Tippen statt Bildschirmtastatur:** Ist am Fernseher eine Suche oder ein Textfeld offen, öffnet sich am
  Mobilgerät ein Eingabefeld. Der Text erscheint sofort am Fernseher, Diktieren über die Bildschirmtastatur geht auch.
  Passwortfelder zeigt das Mobilgerät verdeckt an, und der Wert geht an kein anderes Gerät.
- **Läuft gerade:** Cover, Titel, Zeitleiste (tippen = springen), ⏮ ⏯ ⏭, Lautstärke, Mischen, Wiederholen,
  Beenden; bei Filmen −10 s / +30 s. Die Kachel **Als Nächstes** zeigt die nächsten zwei Titel (bei Filmen den
  Anfang der Handlung); antippen öffnet das Blatt mit der ganzen Warteschlange (antippen = springen, ✕ = entfernen)
  und dem mitlaufenden Liedtext, bei Filmen mit Handlung und Darstellern.
- **Stöbern** (W2a): eine Suche über Filme, Serien und Musik (Bereiche: Alles, Filme & Serien, Musik, YouTube,
  Album wünschen). Die Startseite zeigt **Weiterschauen**, **📌 Später am TV**, **Meine Anfragen (Seerr)** und
  **Meine Musikwünsche**. Ein Eintrag öffnet ein Blatt mit Bild, Handlung und Knöpfen:
  - Filme/Folgen: **Fortsetzen (m:ss)**, **Von vorn**, **Am TV öffnen** (Detailseite am Fernseher),
    **📌 Später am TV** / Gemerkt. Serien: nächste Folge aus „Als Nächstes“.
  - Musik: Album/Titel **abspielen**, **Als Nächstes**, **Zur Warteschlange** (＋ je Titel); Künstler zeigen ihre Alben.
  - YouTube (nur auf „Suchen“, wegen der Bot-Sperre sparsam): abspielen, „Später ansehen“ (YouTube-Merkliste).
  - **Nicht in der Mediathek – anfragen (Seerr):** Film oder fehlende Staffeln anfragen (im Namen des Seerr-Benutzers
    zum Jellyfin-Konto).
  - **Album wünschen (Lidarr)** (nur auf „Suchen“): Lidarr sucht genau dieses Album. Ein neuer Künstler wird ohne
    Überwachung seiner übrigen Alben angelegt (Qualitäts-/Metadatenprofil und Ordner wie bei den meisten Künstlern),
    ein vorhandenes, nicht überwachtes Album wird überwacht und gesucht. Stand unter „Meine Musikwünsche“
    (wird gesucht, lädt herunter, schon da …).
  - Ist der Fernseher aus, merkt sich Couchdeck den Auftrag („Fernseher einschalten – es startet dann von selbst“,
    10 Minuten gültig).
- **📌 Später am TV:** Am Fernseher erscheint auf der Kino-Startseite die Zeile „📌 Später ansehen“, in den Details
  gibt es den Knopf „📌 Später ansehen / Gemerkt“. Gesehene Filme und Folgen fallen von selbst heraus.
- **Schicken** (W3): Fotos (JPEG, PNG) und PDFs auswählen (mehrere auf einmal), oder einen Link bzw. kurzen Text
  eingeben. „Gleich am Fernseher zeigen“ zeigt die erste Datei sofort; die übrigen liegen unter „Geschickt“.
  - YouTube-Links spielen direkt, Jellyfin-Links öffnen den Eintrag, andere Links erscheinen groß mit QR-Code.
  - TMDB- und IMDb-Links öffnen am TV die Seerr-Seite des Titels (zum Anfragen), ohne Seerr den Link mit QR-Code.
  - Läuft am Fernseher gerade ein Film, wird nichts darübergelegt (Hinweis am TV, liegt unter „Geschickt“).
  - HEIC-Fotos werden mit Hinweis abgelehnt (Safari wandelt beim Auswählen meist selbst in JPEG um).
- **Zeigen am Fernseher:** PDF blättern mit ←/→ oder LB/RB (↓ am Seitenende = nächste Seite), zoomen mit LT/RT,
  **A** = Seitenbreite, **Y** = ganze Seite, Pfeile verschieben beim Zoomen. Fotos: ←/→ weiter, **A** = Diashow.
  Die zuletzt gezeigte PDF-Seite wird gemerkt. Am Mobilgerät erscheinen dazu Knöpfe ◀ － Seitenbreite/Diashow ＋ ▶.
  Der Bildschirmschoner startet nicht, solange etwas gezeigt wird.
- **„Geschickt“:** am TV unter **Menü → Mobilgeräte → 📥 Geschickt** (A = zeigen, X = löschen) und am Mobilgerät
  unter „Schicken“ (Vorschau, von wem, wann, „noch x Tage“). **Keine Ablage:** alles ist nach 30 Tagen weg.
- **Teilen-Menü (Kurzbefehl):** Unter „Schicken“ steht die Adresse und eine Anleitung für den Kurzbefehl
  „Auf Couchdeck zeigen“ (Inhalte von URL abrufen, POST, Haupttext = Datei → Kurzbefehleingabe). Ein Schlüssel ist
  nicht nötig, weil Schicken in jeder Einstellung offen ist. Ob iPadOS Kurzbefehle an `http://` im Heimnetz
  zulässt, wird nach dem Einspielen mit Max geprüft.
  Ein zweiter Kurzbefehl **„Später am TV“** schickt an `/api/send?merken=1` (oder mit Kopfzeile `X-Merken: 1`):
  YouTube-Links landen in „Später ansehen“ (Titel über YouTube-oEmbed), Jellyfin-Links auf der Merkliste. Braucht
  das Recht „Stöbern“ (Einstellung „Alles“ oder gekoppelt).
- **Status:** freier Platz, erreichbare Dienste, Name des Geräts.
- Am Fernseher erscheint ein kurzer Hinweis, wenn ein Gerät die Wiedergabe beendet oder pausiert oder etwas schickt.

## Rechte

Gekoppelte Geräte – und ohne Koppeln in der Einstellung „Alles“ jedes Gerät im Heimnetz/Tailnet – dürfen, was der
Controller darf. **Nur am Fernseher** gehen immer: Einstellungen, Anmeldungen und Schlüssel, Couchdeck ausschalten,
Geräte koppeln oder entfernen, Weboberfläche ein/aus, die Einstellung „Ohne Koppeln erlaubt“.

## Technik

```
src/main/web-server.js   HTTP-Dienst: Seite, Koppeln, Rechte-Stufen, Zustand (SSE), Eingaben, Text, Befehle, Schicken
src/main/web-devices.js  Koppeln (Code/Link, 5 min, 5 Versuche) und Geräteliste (web-devices.json, 600, nur Hashes)
src/main/web-host.js     Verbindung zum Hauptprozess: gekürzter Zustand, Befehle an die Couchdeck-Handler, Cover, Schicken
src/main/web-inbox.js    „Geschickt“: Typ am Inhalt, Grenzen, Vorschau, 30 Tage, Links erkennen
src/main/web-pdf.js      PDF-Seiten als PNG (Poppler: pdfinfo, pdftoppm)
src/main/web-browse.js   Stöbern: Startseite, Suche, Details, Aktionen (Abspielen, Merken, Anfragen, Wünschen), Auftrag bei TV aus
src/main/watchlist.js    Merkliste „Später am TV“ (merkliste.json, 600, nur Jellyfin-IDs, höchstens 200)
src/main/lidarr.js       Lidarr: Suche, Wunsch (Album/Künstler anlegen bzw. überwachen + suchen), Wunschliste (600)
src/web/                 Oberfläche (HTML/CSS/JS ohne fremde Bibliotheken)
src/web/deko-*.svg       Verzierung je Farbwelt (Wand + Kachelflächen als <symbol>), erzeugt von tools/web-deko.py
```

- **Verzierung:** `tools/web-deko.py` erzeugt je Farbwelt eine SVG-Datei (feste Zufallswerte, gleiche Ausgabe bei
  jedem Lauf; Holz-Wand abgedunkelt mit 0,28, die anderen 0,3–0,4). Die Seite lädt nur die Datei der gewählten
  Farbwelt (`fetch`, eingefügt als `<symbol>`; jede Kachel zeigt ihr Feld per `<use>`). Ohne Inline-Styles, die CSP
  bleibt unverändert. Neu erzeugen: `python3 apps/couchdeck/tools/web-deko.py`.
- Seitendateien gehen mit **gzip** (wenn der Browser es anbietet) und **ETag** (304 bei unverändertem Inhalt); die
  Holz-Verzierung schrumpft so von etwa 380 auf unter 100 KB.
- Befehl `theme` (Recht `status`, nur die fünf bekannten Namen) speichert `web.theme`; der Zustand trägt `theme`, so
  wechseln offene Seiten mit.
- **Zeiger** (`src/main/pointer.js`): `POST /api/pointer` mit genau einer Angabe `{move:[dx,dy]}`,
  `{wheel:[dx,dy]}` (ganze Zahlen bis ±2000) oder `{click:'left'|'right'}`, Recht `remote`, eigene Grenze
  4000 je Minute und Gerät (zählt nicht gegen die 600 Befehle). Couchdeck schickt daraus **echte Mausereignisse** an
  sein Fenster (`webContents.sendInputEvent`: Bewegung, Hover, Klick, Rechtsklick = Zurück, Mausrad); die Oberfläche
  zeichnet den Zeiger (`#vcursor`, nach 6 s Ruhe oder bei Controller-Eingaben weg). Liegt ein Video im Vollbild über
  der Oberfläche (mpv, nicht Bild-in-Bild), meldet der Zustand `pointer: false`; ein Klick wird dann zu OK bzw.
  Zurück. Das iPad schickt höchstens alle 25 ms eine Bewegung (gesammelt, eine Anfrage zugleich).

- Port **8766** (`web.port` in `config.json`), eigener Dienst neben der Jam-Gästeseite (8765).
  Im NAS-Container ist das Host-Netz, es ist keine Portfreigabe nötig.
- Erreichbar nur aus dem Heimnetz und dem Tailnet (gleicher Netzfilter wie der Jam), nie öffentlich.
- Im Heimnetz läuft die Seite über HTTP (Entscheidung Max: reicht). Über das Tailnet ist die Verbindung verschlüsselt.
  Mit „Ohne Koppeln: Alles“ kann jeder im WLAN bzw. Tailnet Couchdeck steuern und Geschicktes sehen.
- Einstellung `web.open` in `config.json`: `all` (Standard) | `music-send` | `send`; Unbekanntes gilt als `send`.
- Strenge Content-Security-Policy, keine fremden Skripte, Texte nur als Text; POST nur aus derselben Herkunft
  (JSON bzw. beim Schicken Rohdaten); Cookie `cdweb` HttpOnly, SameSite=Strict.
- Befehle nur über eine Freigabeliste (`COMMANDS` in `web-server.js`) mit geprüften Angaben; Tasten nur die
  des Controllers. Höchstens 600 Befehle pro Minute und Gerät (ohne Koppeln: je Adresse); falsche Codes werden
  je Adresse gebremst.
- **Geschickt:** Ordner `~/.config/couchdeck/geschickt/` (700), Dateien 600 mit zufälligen Namen, Liste
  `index.json`. Typ am Inhalt (PDF-, JPEG-, PNG-Signatur), Fotos werden zusätzlich mit Electron (`nativeImage`)
  gelesen und verkleinert (Vorschau), unlesbare werden abgelehnt. 50 MB je Datei, 2 GB insgesamt (ältestes weicht),
  500 Einträge, Text bis 4000 Zeichen, 20 Sendungen pro Minute. Aufräumen beim Start und alle 6 Stunden.
- PDFs öffnet nur Poppler im Hauptprozess (Seitenbild in der nötigen Breite, höchstens 4000 px, 25 s Zeitlimit,
  zwischengespeichert). Die Oberfläche bekommt nur Bilder über `cdsent://` (Foto, Vorschau, PDF-Seite) und nur
  für bekannte IDs; Skripte, Formulare und Links in einer PDF wirken nie.
- Cover laufen über Couchdeck und nur für das Laufende, die gezeigte Warteschlange und gezeigte Stöbern-Einträge
  (bekannte Verweise, höchstens 3000). Zugangsdaten von Jellyfin, Navidrome, Seerr und Lidarr verlassen Couchdeck nie.
  Bilder von außen (YouTube, Seerr/TMDB, Cover Art Archive) lädt der Browser nur über `https:` und ohne Referrer.
- **Stöbern-Rechte:** Recht `browse` (Filme, Merken, Anfragen, Wünsche, YouTube) und `music` (nur Musik suchen und
  abspielen). Befehle `browse-home|search|detail|act` nur mit geprüften Verweisen (Jellyfin-ID, Musik-ID,
  YouTube-ID, Seerr-Zahl, MusicBrainz-ID) und erlaubten Aktionen je Art.
- **Lidarr verbinden:** Schlüssel in `~/.config/couchdeck/lidarr.json` (`{"url","apiKey"}`, 600); im NAS-Container
  `sudo docker exec -it -u 568 <container> /opt/couchdeck/set-lidarr-key` (Adresse aus `COUCHDECK_LIDARR_URL`).
  Ohne Schlüssel fehlt „Album wünschen“. Wünsche stehen in `lidarr-wuensche.json` (600, höchstens 100).
- **Auftrag bei TV aus:** `web-auftrag.json` (600), wird beim nächsten Start der Oberfläche ausgeführt, wenn er
  jünger als 10 Minuten ist.
- **Ohne Bild:** Ist die Weboberfläche an, legt Couchdeck den Merker `~/.config/couchdeck/web-on` an. Die
  Startschleife (`deploy/bash_profile`) startet Couchdeck dann bei ausgeschaltetem Fernseher ohne Bild
  (`couchdeck-headless`, Zustand `web`). Musik, Fernbedienung und Schicken gehen weiter (Geschicktes wartet unter
  „Geschickt“). Wird der Fernseher eingeschaltet, übernimmt wieder die Oberfläche.

## Prüfung

- Unit-Tests: `web-devices.test.js`, `web-server.test.js` (inkl. Rechte-Stufen, Schicken, Stöbern, gzip/ETag,
  Verzierung, Farbwelt, Zeiger), `web-host.test.js`, `pointer.test.js`,
  `web-inbox.test.js` (Typen, Links, Grenzen, 30 Tage, Seitenbilder; mit Poppler auch eine echte PDF),
  `web-browse.test.js`, `watchlist.test.js`, `lidarr.test.js`.
- Containerprüfung (`scripts/testvm/couchdeck-check-test-ubuntu.sh`):
  - Schritt „Weboberfläche“:
    1. Einschalten; der Merker wird geprüft. Mit „Nur Schicken“ ist die Fernbedienung ohne Koppeln gesperrt.
    2. Am TV koppeln (QR-Code und Code) mit einem falschen und dem richtigen Code.
    3. Die Fernbedienung bewegt den Fokus; der Zeiger fährt relativ auf ein Element (Hover), Klick trifft es,
       Mausrad (Richtung), Rechtsklick = Zurück.
    4. Text erscheint im Suchfeld.
    5. Musik live: Cover, Warteschlange ohne Rohdaten, SSE, Pause und Lautstärke.
    6. Gerät entfernen und Ausschalten.
  - Schritt „Schicken und Zeigen“:
    1. Eine echte PDF (3 Seiten) kommt über Poppler an den TV; blättern, zoomen, die Seite wird gemerkt.
    2. JPEG mit Größe und Vorschau.
    3. Link mit QR-Code.
    4. HEIC wird abgelehnt.
    5. Liste „Geschickt“ am TV, Löschen.
    6. Dateirechte 700/600.
    7. Stufe „Nur Schicken“.
  - Schritt „Stöbern“:
    1. Suche nach dem Testfilm (Mediathek) und dem Testalbum (Musik, hier über Jellyfin), Details, Cover.
    2. Merkliste: Zeile „📌 Später ansehen“ am TV, Knopf „Gemerkt“, `merkliste.json` 600.
    3. „Am TV öffnen“ und Musik spielen.
    4. Album wünschen gegen ein nachgebautes Lidarr (Profile, Ordner, Suche).
    5. Merken per Kurzbefehl, TMDB-Link ohne Seerr, Stufe „Musik + Schicken“ (nur Musik).
  - Hat die Test-VM kein 3D-Gerät (`/dev/dri/renderD128` fehlt, z. B. ohne QXL-Treiber), bekommt nur der Testcontainer
    `WLR_RENDERER_ALLOW_SOFTWARE=1`, `WLR_RENDERER=pixman` und `WLR_DRM_NO_ATOMIC=0`. Unterwegs geht der Lauf über
    Hexmax: `CD_VM_PROXY='ssh -i <schlüssel> <benutzer>@<nas-tailnet-adresse> nc %h %p'`.
- Browserprüfung `scripts/testvm/couchdeck-web-ui-check.cjs <playwright-ordner> [bilderordner]` (nur in der Test-VM):
  echter `WebServer` mit nachgebautem Couchdeck, WebKit (Safari-Engine) und Chromium im iPad-Format quer und hoch.
  Geprüft werden:
  - Stufen ohne Koppeln;
  - Koppeln;
  - Start (Kacheln, Läuft gerade mit − / + und Pause, Weiterschauen, Kachel → Bereich, Wischen in Chromium);
  - Farbwelten (Verzierung je Welt geladen, Schlicht ohne, Wahl als Befehl);
  - Touchpad bewegt den Zeiger (relativ, beschleunigt), tippen = Klick; bei Video wischen = Richtung;
    Steuerkreuz neben dem Touchpad, Tasten;
  - Texteingabe;
  - Läuft gerade;
  - Schicken (Dateiauswahl, Text, Liste, Zeigen-Knöpfe, Löschen, HEIC);
  - Stöbern (Startseite, Suche, Blatt mit Fortsetzen/Merken, Album als Nächstes, Seerr anfragen, Album wünschen,
    nur Musik in „Musik + Schicken“);
  - Hochformat und Status;
  - Entkoppeln, Rechte-Wechsel;
  - keine Skript- oder CSP-Fehler.

  Hinweis: Playwrights WebKit-Bildschirmfoto schleust ein Stylesheet ein, das die CSP ablehnt. Diese Meldung wird
  nur während eines Fotos ignoriert.
