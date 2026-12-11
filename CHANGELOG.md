# Changelog

## 0.5.0 – November 2026

### Nächste Folge: Szenen nach dem Abspann, Abbrechen spielt danach weiter (Couchdeck 0.22.2)

- Abspann und Szene nach dem Abspann kommen jetzt auch aus den **Kapiteln** („Credits“, „End Credits“, „Outro“,
  „Post-credits scene“ …), wenn Jellyfin keine Segmente kennt. Mit Szene nach dem Abspann: Hinweis, „Abspann
  überspringen“ springt zur Szene, der Countdown zur nächsten Folge kommt erst ganz am Ende.
- Ohne Angaben zum Abspann beginnt der Countdown erst so spät, dass er mit dem Ende der Folge abläuft (bisher
  25 s vor Schluss – das schnitt kurze Abspänne mit Szene danach ab, z. B. Smiling Friends).
- **Abbrechen** im Countdown blendet nur den Countdown aus: Die Folge läuft zu Ende, danach startet die nächste
  (bisher schloss sich der Player). Anhalten nach der Folge weiter über den Schlaf-Timer „Ende der Folge“.

### Kino: Suche nur Filme & Serien, ohne Musik- und Playlist-Reiter (Couchdeck 0.22.1)

- Die Suche im Kino zeigt standardmäßig nur Filme, Serien, Folgen und Sammlungen; Alben stehen im eigenen
  Reiter „♪ Musik“ (Wunsch Max).
- Die Kino-Startseite hat keinen Reiter „Playlists“ mehr (wie schon bei Musik) – dafür ist der Bereich Musik da.

### Weboberfläche: Film-Zweitbildschirm, Musik-Wecker, Jam-Gastgeber, Playlists/Mixe/Radio (Couchdeck 0.22.0, Stufe W2b)

- **Film-Zweitbildschirm:** Zeitleiste mit Vorschaubildern (Jellyfin-Trickplay) beim Ziehen und Kapitelmarken;
  Intro/Abspann überspringen, nächste Folge und Schlaf-Timer direkt über der Zeitleiste; Blatt „Spuren & Kapitel“
  mit Kapiteln, Ton- und Untertitelspuren.
- **Musik:** Startseite mit Radio, Musik-Jam und Wecker, Tagesmixen und smarten Playlists (Navidrome), Playlists,
  Mixen und Genres. Playlists starten ab dem angetippten Titel; im Blatt „Gemischt“ und (Navidrome) „Radio“.
- **Musik-Wecker:** bis zu 10 Wecker (einmal oder Wochentage, Musik nach Wahl, Ziellautstärke, langsam lauter bis
  30 min). Läuft ohne Bild, solange die Weboberfläche an ist; unterbricht keinen Film und keinen Jam.
- **Jam als Gastgeber am Mobilgerät:** starten (auch aus dem Player), Link/QR, Warteschlange ordnen, Gäste sperren,
  Höchstlautstärke, Musik suchen und anhängen, beenden.
- Plan: Stufe W5 entfällt (Entscheidung Max), W4 (HTTPS) folgt erst, wenn alle Dienste auf HTTPS umgestellt sind.

### Weboberfläche: Zeiger wie mit der Maus, ruhigeres Holz (Couchdeck 0.21.0)

- **Fernbedienung mit Zeiger:** Das Touchpad am Mobilgerät bewegt einen Zeiger am Fernseher wie eine Maus (relativ,
  beschleunigt); tippen = klicken, zwei Finger = scrollen, mit zwei Fingern tippen = Zurück. Steuerkreuz und Tasten
  stehen daneben. Bei einem Video im Vollbild gilt weiter wischen = Richtung, tippen = OK.
- **Holz neu:** ruhiges Furnier statt Brettern, Astlöchern und Rissen in jeder Kachel; Wand aus breiten Dielen.
- Keine Punkte mehr unten (Wechsel über Kacheln, ‹ Start, Wischen); größere Symbole in den Kacheln; Farbwahl unter
  Status als Quadrate.
- **Großes Fenster:** In „Läuft gerade“ wachsen Cover, Titel und Künstler mit der Kachel; auf der Startseite
  ebenso die Kachel „Läuft gerade“. Messing: Verzierung nicht mehr neben den Steuerknöpfen.

### Weboberfläche: neues Design mit Kacheln und Farbwelten (Couchdeck 0.20.0)

- Neue **Startseite** fürs iPad im Wohnzimmer: Uhr, große Kachel **Läuft gerade** (⏯, Lautstärke − / +),
  **Weiterschauen** und Kacheln für Kino, Musik, YouTube, Geschickt, Merkliste und Status. Bereiche wechseln über die
  Punkte unten oder durch Wischen; **Läuft gerade** ist ein eigener Bereich mit Kachel „Als Nächstes“.
- **Farbwelten** mit Materialverzierung: **Holz** (Standard), Ziegel, Moos, Messing und Schlicht – auswählbar unter
  Status, gilt für alle Geräte (`web.theme`). Wand abgedunkelt, Kacheln mit Schatten und Materialkante.
- Fernbedienung startet mit dem Steuerkreuz, Touchpad auf Knopfdruck. Seitendateien mit gzip und ETag.
- Behoben: Cover blieben leer, wenn die Seite sie vor dem Koppeln schon einmal laden wollte.

### Couchdeck: einheitlich „Mobilgerät“ (Couchdeck 0.20.0)

- Wo Couchdeck allgemein iPad, Handy oder Laptop meinte, steht jetzt überall **Mobilgerät** (Fernseher-Menü
  „Mobilgeräte“, Geschickt, Streamen vom Mobilgerät, QR-Hinweise, Musik-Jam, Doku). Gerätenamen beim Koppeln und
  der HEIC-Hinweis für iPhone/iPad bleiben gerätegenau.

### Weboberfläche: Stöbern, „Später am TV“, Musikwünsche (Couchdeck 0.19.0, Stufe W2a)

- Neu in der Weboberfläche: **Stöbern** – eine Suche über Filme, Serien und Musik, dazu YouTube und „Album wünschen“
  auf Knopfdruck. Startseite mit Weiterschauen, „📌 Später am TV“, „Meine Anfragen“ und „Meine Musikwünsche“.
- Filme und Folgen am iPad **fortsetzen oder von vorn** starten, am TV öffnen; Serien setzen bei der nächsten Folge
  fort. Musik **abspielen, als Nächstes oder in die Warteschlange**.
- **Merkliste „Später am TV“:** am iPad merken, am Fernseher als Zeile „📌 Später ansehen“ auf der Kino-Startseite
  und als Knopf in den Details; Gesehenes fällt heraus. Zweiter Kurzbefehl „Später am TV“ fürs Teilen-Menü
  (YouTube → „Später ansehen“, Jellyfin → Merkliste).
- **Seerr:** Fehlendes direkt aus der Suche anfragen (Film oder fehlende Staffeln); TMDB-/IMDb-Links öffnen am TV
  die Seerr-Seite.
- **Musikwünsche über Lidarr** (Entscheidung Max): genau das gewünschte Album suchen lassen, neue Künstler ohne
  Überwachung weiterer Alben; Stand je Wunsch. Verbinden mit `set-lidarr-key` (Schlüssel verdeckt, `lidarr.json` 600).
- Ist der Fernseher aus, startet ein Auftrag vom iPad beim Einschalten von selbst (10 Minuten gültig).
- Rechte: In „Musik + Schicken“ ist ohne Koppeln nur Musik suchbar; Filme, Merken, Anfragen und Wünsche brauchen
  „Alles“ oder ein gekoppeltes Gerät.

### Weboberfläche: Schicken und Zeigen, offen im Heimnetz (Couchdeck 0.18.0, Stufe W3)

- Neu: **Fotos, PDFs, Links und Text vom iPad auf den Fernseher schicken** (Weboberfläche → „Schicken“) und dort
  groß zeigen: PDF blättern (←/→, LB/RB) und zoomen (LT/RT, A = Seitenbreite), Fotos mit Diashow (A), Links mit
  QR-Code; YouTube-Links spielen direkt, Jellyfin-Links öffnen den Eintrag. Am iPad gibt es dazu Blättern/Zoom-Knöpfe.
- **„Geschickt“** am TV (Menü → Vom Handy und iPad) und am iPad: Vorschau, wer, wann, Löschen. **Keine Ablage:**
  alles ist nach 30 Tagen automatisch weg (höchstens 2 GB, 50 MB je Datei, 20 Sendungen pro Minute).
- **Teilen-Menü:** Kurzbefehl „Auf Couchdeck zeigen“ (Anleitung in der Weboberfläche) schickt direkt aus Fotos,
  Dateien oder Safari.
- **Ohne Koppeln erreichbar** (Entscheidung Max): Am TV wählbar, was Geräte im Heimnetz/Tailnet ohne Koppeln
  dürfen – **Alles** (Standard), Musik + Schicken oder Nur Schicken. Gekoppelte Geräte dürfen immer alles.
- PDFs werden in Couchdeck mit Poppler zu Seitenbildern (neu im Abbild: `poppler-utils`); die PDF selbst wird nie
  in der Oberfläche geöffnet. Typ wird am Inhalt erkannt, HEIC wird mit Hinweis abgelehnt.

### Weboberfläche fürs iPad: Fernbedienung (Couchdeck 0.17.0, Stufe W1)

- Neu: Couchdeck vom iPad, Handy oder Laptop im Browser bedienen. Am Fernseher unter **Menü → 📲 Weboberfläche**
  einschalten (ab Werk aus) und das Gerät per QR-Code oder 6-stelligem Code koppeln.
- Touchpad bzw. Steuerkreuz, **Tippen statt Bildschirmtastatur** (der Text erscheint sofort im Suchfeld am TV),
  „Läuft gerade“ mit Zeitleiste, ⏮ ⏯ ⏭, Lautstärke, Warteschlange, Liedtext bzw. Filminfos, Status-Kachel.
- Nur Heimnetz und Tailnet (Port 8766). Gekoppelte Geräte dürfen, was der Controller darf; Einstellungen,
  Anmeldungen, Koppeln und Ausschalten bleiben am Fernseher. Geräte am TV jederzeit entfernbar.
- Ist die Weboberfläche an, bleibt Couchdeck auch bei ausgeschaltetem Fernseher ohne Bild erreichbar.
- Details: `apps/couchdeck/docs/weboberflaeche.md`.

### Ruhigere Oberfläche, Liedtext neben der Warteschlange (Couchdeck 0.16.0)

- Die Tastenhinweise unten rechts sind standardmäßig aus (Einstellungen → Oberfläche → „Tastenhinweise unten rechts“).
- „Läuft gerade“: Lautstärke direkt unter den Tasten statt im Menü „Mehr“. Warteschlange und Liedtext lassen sich
  unabhängig öffnen und stehen dann nebeneinander.
- „⋯ Mehr“ führt zum Album und (mit Navidrome) zum Künstler des laufenden Titels.

### „Läuft gerade“ aufgeräumt, Warteschlange wie bei Spotify (Couchdeck 0.15.0)

- „Läuft gerade“ neu aufgeteilt: links Cover, Titel mit Herz, Spulbalken und nur noch drei große Tasten
  (⏮ ⏯ ⏭), darunter „Warteschlange“, „Liedtext“ und „⋯ Mehr“. Rechts eine ruhige Fläche für Warteschlange
  oder Liedtext; ist sie zu, steht der Player groß in der Mitte.
- Seltenes liegt im Menü „⋯ Mehr“: Mischen, Wiederholen, Schlaf-Timer, Lautstärke, Radio ab diesem Titel,
  zu einer Playlist, Jam, Wiedergabe beenden. Lautstärke am Controller auch mit LT/RT. Eine kleine Zeile
  zeigt nur, was gerade gilt (z. B. gemischt, Schlaf-Timer).
- Kein zweiter Mini-Player mehr unten, solange „Läuft gerade“ offen ist.
- Warteschlange wie bei Spotify: Eingereihte Titel („Zur Warteschlange“) kommen direkt nach dem laufenden
  Titel und vor dem Rest von Album oder Liste, in der Reihenfolge des Einreihens; „Als Nächstes spielen“
  setzt ganz vorn ein. Mischen lässt die Warteschlange vorn und ungemischt.

### Musik über Navidrome (Couchdeck 0.14.0)

- „Wer hört?“: Musik-Profile am Fernseher, je Person ein Navidrome-Konto. Mit Profil läuft die
  Musik über Navidrome, mit denselben Herzen, Hörzahlen und Playlists wie in der App am Handy.
  Ohne Profil bleibt alles bei Jellyfin.
- Neue Musik-Startseite mit Tagesmixen, Smart-Playlists je Person („Deine Lieblinge“,
  „Meistgehört“, „Lange nicht gehört“, Jahrzehnte, Genres …), zuletzt gehört, neu, meistgehört,
  Lieblingen, geteilten und eigenen Playlists sowie Suche und Künstlerseiten.
- Radio ab Titel, Album oder Künstler (gleicher Stil, ähnliche Zeit, ähnliche Titel) – endlos.
- „Läuft gerade“: Herz, Liedtext synchron mitlaufend (Navidrome, sonst LRCLIB), zur Playlist
  hinzufügen oder neue anlegen, Schlaf-Timer für Musik.
- Rückblick am Fernseher (Jahr/Monat) aus dem Hörprotokoll, Top-Songs als Playlist speichern.
- Playlists für andere freigeben: ganze Ordner (z. B. Spotify-Export) oder einzelne Playlists
  als eigene Kopie je Person, täglich abgeglichen. Ein Hintergrunddienst im Container erneuert
  Mixe und Freigaben jeden Morgen.
- Musik-Jam sucht mit Profil in Navidrome. Details: `apps/couchdeck/docs/musik-navidrome.md`.

### Musik und Video im Wechsel (Couchdeck 0.13.0)

- Zwei Player, nur einer hörbar: Musik läuft in einem eigenen Player ohne Bild. Startet ein
  Film, eine Folge oder ein YouTube-Video, wird die Musik pausiert statt beendet – Titel,
  Stelle, Warteschlange und Mischen bleiben. Umgekehrt pausiert Musik ein laufendes Video
  (unter sway rutscht es dabei ins Bild-in-Bild).
- Tauschen per ⏯: ⏯ in der Musik-Leiste spielt die Musik weiter und pausiert das Video, ⏯ am
  Video tauscht zurück. Ein pausiertes Video startet nie von selbst.
- Neue Einstellung „Pausierte Musik nach einem Video“: Fortsetzen anbieten (Standard), läuft
  weiter oder bleibt pausiert. Gilt auch für einen Jam, der während des Videos wartete.
- Jellyfin sieht immer nur die hörbare Wiedergabe; die pausierte wird mit ihrer Stelle als
  beendet gemeldet (Weiterschauen stimmt).

### Musik-Player und Fehlerbehebungen (Couchdeck 0.12.0)

- „Läuft gerade“: Lautstärke direkt im Player (Regler, ←/→, Mausrad), Spulen über den
  Fortschrittsbalken (Klicken/Ziehen; Controller ←/→ = −10/+30 s, auch in der Musik-Leiste),
  die Warteschlange bleibt offen, wenn sie zuletzt offen war, und im Hintergrund liegt das
  weichgezeichnete Albumcover (ohne Cover wie bisher).
- „Jam starten“ aus dem Player: Freigabe wird direkt bei Jellyfin geprüft (auch Titel ohne
  Album); nicht freigegebene Titel der Warteschlange werden übersprungen und gemeldet statt
  den Start abzubrechen.
- Freier Platz oben rechts: Ordner desselben Speicher-Pools werden nur einmal gezählt (vorher
  z. B. 12,9 statt 7,1 TB); Anzeige in TB wie auf den Platten, im Menü mit Belegung je Bereich.

### Musik-Mixe (Couchdeck 0.11.0)

- Musikseite: „∞ Zufallsmix aus aller Musik“ (startet sofort, endlos gemischt) sowie
  Reihen mit Stimmungen (aus den Genres abgeleitet), Genres und Playlists; jede Liste mit
  „Abspielen“, „Gemischt abspielen“ und „Alle in die Warteschlange“.
- Lied in die Warteschlange per Rechtsklick (Maus) oder X (Controller): „Als Nächstes“
  oder „Ans Ende“ – auch in der Albumansicht; läuft nichts, startet es sofort.

### Couchdeck 0.10.2

- Bild-in-Bild: das kleine Video war so groß wie das Video selbst (z. B. 1920×1080) und
  ragte über den Bildschirm hinaus – mpv wählt beim Verlassen des Vollbilds seine eigene
  Größe. Couchdeck stellt jetzt nach, bis sway das Fenster in der Spalte meldet; mpv
  ändert seine Fenstergröße nicht mehr selbst.
- Bild-in-Bild beenden per Maus: Klick auf das kleine Video oder „⤢ Vollbild“ in der
  (jetzt beschrifteten) Leiste darunter.

### Couchdeck 0.10.1

- Bild-in-Bild funktionierte auf dem NAS nicht („… failed“): die Steuerung suchte das
  Player-Fenster unter einer falschen Kennung. Jetzt einheitlich `couchdeck-player`; die
  Containerprüfung kontrolliert die Kennung des echten Players.

### Hörprotokoll für den Musik-Rückblick (Couchdeck 0.10.0)

- Kleiner, ListenBrainz-kompatibler Empfänger im Couchdeck-Container (Port 4180, nur
  private Netze): Navidrome meldet jede Wiedergabe mit dem Token des jeweiligen Nutzers,
  gespeichert je Nutzer und Monat (Zeit, Titel, Künstler, Album, Dauer, MusicBrainz-IDs).
  Grundlage für einen späteren Rückblick („Wrapped“). Verwaltung per
  `/opt/couchdeck/hoerprotokoll add-user|list-users|remove-user|stats`.

### Musik: „Läuft gerade“ und Warteschlange (Couchdeck 0.9.0)

- Große Ansicht „Läuft gerade“ mit Albumcover, Titel, Fortschritt und Steuerung; die
  Warteschlange blendet sich per Knopf (oder Y) ein – Titel anspringen (A) oder
  herausnehmen (X). Öffnen über ⤢ in der Musik-Leiste, Klick auf den Titel dort oder
  über die Musikseite.
- ⤮ Mischen (gemischt ↔ Reihenfolge) und Wiederholen: am Ende aufhören, Titel,
  Album/Liste, oder danach „offen gemischt“ aus aller Musik (die nächsten Zufallstitel
  stehen sichtbar in der Warteschlange). Im Musik-Jam bestimmt der Jam die Reihenfolge.
- Bild-in-Bild auch per Maus: Knopf „⧉ Bild in Bild“ in der Player-Leiste.

### Vorschau: StackPilot auf TrueNAS/HexOS (Grundlage)

- Neue Betriebsart „truenas“ (nur mit `STACKPILOT_PLATFORM=truenas`): StackPilot
  läuft als TrueNAS-App ohne Docker-Socket und steuert eigene Apps über die
  TrueNAS-Schnittstelle. Bestehende Installationen ändern sich nicht.
- Jede eigene App-Beschreibung wird vor dem Anlegen geprüft: keine
  privilegierten Container, keine Host-Wurzel, kein Docker-Socket, nur
  freigegebene Datenordner. Fremde Apps werden nur gelesen.
- VPN-App mit doppelter Absicherung: qBittorrent wartet auf den Tunnel und
  ist fest an ihn gebunden; wird Gluetun allein neu erstellt, startet
  StackPilot die App neu. Eigenes Tailscale-Gerät mit Serve-Steuerung.
- Einrichtung in der Oberfläche (System → Sicherungen & Updates → TrueNAS /
  HexOS): VPN-App aus einem Tresor-Profil anlegen und mit Mullvad-Ausgang und
  Ausfallsperre prüfen; eigenes Tailscale-Gerät anlegen (mit Anmeldelink).
- HexOS-Apps übernehmen: StackPilot stellt seinen Plan auf die von HexOS
  installierten Apps um (Ports, API-Schlüssel der ARR-Apps, Zugangsdaten aus
  der Sicherung bleiben) und spricht sie direkt an. Apps ohne Anmeldung werden
  gemeldet. Rechte für eine Couchdeck-App am Bildschirm des NAS.
- Umzug aus einer Gesamtsicherung: ein frischer StackPilot auf TrueNAS übernimmt
  den kompletten Stand des bisherigen Servers (Tresor, Plan, Zuschauer,
  Anmeldedaten) und startet Authentik aus den gesicherten Daten als eigene App.
  Skript zum Übernehmen der Jellyfin-/Seerr-Daten in die HexOS-Apps.
- Anmeldung und Jellyfin-Schutz auf TrueNAS: Zuschauer-Funktionen laufen über
  einen abgesicherten Ausführungsdienst in der Authentik-App (nur bekannte
  StackPilot-Programme); Jellyfin-Schutz und Rückkanal laufen als eigene Apps
  im Netz der HexOS-Jellyfin-App.
- Anmeldung auf einen neuen Tailnet-Namen umstellen (z. B. das eigene
  Tailscale-Gerät auf dem NAS): Authentik, Jellyfin-Schutz, Rückkanal mit neuem
  Zertifikat, Jellyfin-SSO und Serve in einem Schritt.
- Aus der Generalprobe des Umzugs: die VPN-App setzt die Anmeldung von
  qBittorrent auf StackPilots Zugangsdaten (Format von qBittorrent 5) und
  StackPilot erreicht qBittorrent unter der Heimnetz-Adresse des NAS; das
  qBittorrent-Profil ist auf TrueNAS das der VPN-App, sodass der eigene
  YouTube-Tunnel nie denselben Mullvad-Schlüssel nutzt; die Musik-Ansicht liest
  das Musik-Dataset. Neues Skript, um ein Mullvad-Profil Datei-zu-Datei in den
  Tresor zu übernehmen (`scripts/truenas/import-vpn-profile.mjs`).
- Aus dem echten Umzug: Die Anmeldung (Authentik) läuft auf TrueNAS in Netzen
  ohne IPv6 – sonst sah Authentik das Gateway zeitweise nicht als vertrauten
  Proxy, meldete „http://…“ als Aussteller und Jellyfins SSO brach ab. Ändern
  sich dabei die Netze, hält StackPilot Rückkanal und Jellyfin-Schutz kurz an.
  „Nicht Sie?“ auf der Anmeldeseite führt nicht mehr ins Leere. Das
  Tailscale-Zertifikat darf beim ersten Abruf länger dauern. Das Skript zum
  Übernehmen der App-Daten kopiert ohne Dateirechte (HexOS-Datasets erlauben
  sie nicht) und trägt in Bazarr die Pfadzuordnung zu Sonarr/Radarr ein. Die
  Hilfsskripte liegen im Abbild (`/app/scripts/truenas`).
  Beim Umstellen des Bestands ziehen auch Radarr-Sammlungen und Importlisten
  auf die neuen Medienordner um.
  Die Übernahme erkennt Streamystats als eigene App (ohne Katalog-App) und
  Lidarrs Konfiguration wird in der App-Vorlage lesend eingebunden.
  Wird eine App wie Lidarr später auf dem NAS nachinstalliert, schaltet
  StackPilot die zuvor abgeschaltete Prowlarr-Verbindung wieder ein.
  Der VPN-Wächter startet eine nach einem NAS-Neustart abgestürzte VPN-App
  (Prüfdienst nicht wieder im Netz von Gluetun) selbst neu, höchstens alle
  10 Minuten.
- Details: `deploy/truenas/README.md`.

### Bild-in-Bild (Couchdeck 0.7.0)

- Im Film/Video Kreuz ↑: das Video wird klein und steht rechts in einer eigenen Spalte,
  die Oberfläche rückt nach links – nichts wird verdeckt, Kino/Musik/YouTube bleiben
  bedienbar. Darunter eine Leiste (⤢ Vollbild, ⏯, ⏹), erreichbar mit → am rechten Rand.
  Eine neue Wiedergabe startet wieder im Vollbild. Geht im NAS-Abbild (sway statt cage).
- Streamen vom Handy: der DIAL-Webserver (Port 8099) lauscht jetzt nur an der
  Heimnetz-Adresse (vorher auf allen Schnittstellen, auch Tailscale).

### YouTube vom Handy streamen (Couchdeck 0.6.0)

- Couchdeck erscheint in der YouTube-App im selben WLAN als Fernseher („Streamen“ →
  „Couchdeck“). Abgespielt wird mit dem eigenen Player (SponsorBlock, Bot-Ausweg),
  das Handy bleibt Fernbedienung, die Startstelle wird übernommen. Keine YouTube-
  Vorschläge: Autoplay aus, nur die Warteschlange vom Handy. „Mit TV-Code verbinden“
  als Rückfall; Musik-Jam hat Vorrang. Grundlage: yt-cast-receiver. Details:
  `apps/couchdeck/docs/streamen-vom-handy.md`.

### Entdecken für YouTube (Couchdeck 0.5.0)

- Neuer Bereich „Entdecken“ unter YouTube (auch als Reihe auf der Startseite): Funde aus
  Hacker News, The Kid Should See This, optional Reddit und gepflegten Playlists sowie
  gezielte Themensuchen aus einem Pool von rund 230 Themen – **ohne YouTubes eigene
  Empfehlungen**. Filter nach Themen, „Gerade im Gespräch“ und „Deutscher Sprachraum“,
  Herkunft auf jeder Karte, Rückmeldungen (Mehr/Weniger davon, Nicht interessiert, Kanal
  ausblenden) bleiben lokal und lassen sich zurücksetzen.
- Sparsam: Quellen werden höchstens alle 6–12 Stunden und nur beim Öffnen abgefragt,
  höchstens 3 YouTube-Suchen je Aktualisierung; gesperrte Quellen pausieren still.
  Details: `apps/couchdeck/docs/entdecken.md`.

### Couchdeck 0.4.1 (NAS-App nach dem ersten TV-Test)

- Startlautstärke (40 %) gilt nach jedem Start auf jedem Ausgang, der zum ersten Mal
  Standard wird – auch wenn ein AirPlay-Lautsprecher erst später auftaucht und mit der
  zuletzt gemerkten Lautstärke zurückkommt. Danach bleibt, was eingestellt wird.
- NAS-App: `/tmp` ausführbar (yt-dlp entpackt sich dorthin – YouTube ging sonst nicht);
  Bluetooth auch in der Tastenübersicht ausgeblendet (TrueNAS hat kein Bluetooth).

### Couchdeck als NAS-App ohne StackPilot (Couchdeck 0.4.0)

- Couchdeck gibt es als TrueNAS/HexOS-App (`apps/couchdeck/deploy/truenas`): eigenes
  Abbild mit Electron, cage, mpv, PipeWire und yt-dlp, Vorlage für „Install via YAML“,
  Updates über HexOS wie bei den anderen Apps. Läuft als 568:568 ohne Sonderrechte;
  ein Musik-Jam übersteht App-Updates.
- Ohne StackPilot: Jellyfin- und Seerr-Adresse aus der App-Umgebung, Speicheranzeige
  direkt aus den eingebundenen Medienordnern, AirPlay-Lautsprecher fest nach Adresse.
  StackPilot-Zusatzfunktionen (Einzelfolgen, Staffelpakete, Filmgrößen-Grenze) und ihre
  Hinweise erscheinen dann nicht; im Container auch kein Server-Ein/Aus und kein Bluetooth.
- YouTube-Ausweg über einen einfachen VPN-Proxy ohne Profilwechsel (z. B. Gluetun):
  kein Fehler mehr, wenn der Proxy `POST /next` nicht kennt.
- GPU-Treiber für die Hardware-Dekodierung wird im Container passend gewählt (AMD/Intel).

### Updates trotz gestörtem Ubuntu-Spiegel

- Liefert ein Paketspiegel Fehler (z. B. 404), bricht das Update von
  StackPilot bzw. Couchdeck nicht mehr ab, solange alle benötigten Pakete
  schon installiert sind. Fehlt etwas, nennt der Abbruch die Pakete und
  den Weg zur Lösung.

### Musik-Jam ohne Fernseher und in StackPilot (Couchdeck 0.3.1)

- Ein laufender Jam spielt weiter, wenn der Fernseher ausgeht: Couchdeck
  läuft dann ohne Bild weiter und wechselt beim Einschalten zurück zur
  Oberfläche. Link, Gäste, Sperren, Warteschlange und die Stelle im Song
  bleiben erhalten – auch über einen Neustart von Couchdeck hinweg.
- Unter Couchdeck gibt es die Kachel „Musik-Jam“: Jam starten (auch bei
  ausgeschaltetem Fernseher), QR-Code und Link, Songs löschen, Gäste
  sperren, Lautstärkegrenze und durchsuchbare Musikbibliotheken.
- Beim Beenden (z. B. Fernseher aus) meldet Couchdeck eine laufende
  Wiedergabe mit genauer Position an Jellyfin ab, statt dass Jellyfin sie
  erst beim Verbindungsabbruch mit bis zu 10 s alter Position beendet.

### Musik-Jam (Couchdeck 0.3.0)

- Gäste im Heimnetz oder Tailnet bestimmen gemeinsam die Musik:
  Couchdeck zeigt im Musikbereich unter „Musik-Jam“ einen QR-Code,
  Gäste öffnen eine Webseite ohne App und Konto, suchen in der
  Jellyfin-Musik und hängen Songs an eine gemeinsame Warteschlange.
- Alle dürfen verschieben, löschen (mit Rückgängig), überspringen und
  die Lautstärke bis zu einer Grenze ändern. Der Gastgeber sperrt
  Gäste, erneuert den Link oder beendet den Jam.
- Behoben: Beim Wechsel auf den nächsten Titel (Überspringen, nächste
  Folge per RB) konnte das Ende der alten Datei die neue Wiedergabe
  sofort wieder stoppen.

### Prowlarr-, Seerr- und Jellyfin-Dienstzugänge

- StackPilot erneuert Prowlarrs API-Schlüssel und aktualisiert seine
  verwalteten Indexer in Sonarr, Radarr und Lidarr.
- Seerrs eigener API-Schlüssel kann erneuert werden. Ein älteres,
  über den Schlüssel verbundenes Couchdeck wird berücksichtigt.
- Jellyfin-Dienstzugänge für Couchdeck, Seerr und Streamystats
  lassen sich unter Jellyfin einzeln wechseln und widerrufen.

### Sonarr- und Radarr-Schlüssel

- Die Schlüssel lassen sich in StackPilot erneuern. Verwaltete
  Verbindungen in Prowlarr, Seerr und Bazarr übernehmen den
  neuen Schlüssel automatisch. Ein unterbrochener Wechsel lässt
  sich mit derselben Aktion fortsetzen.

### Serienübersicht und Filmgrößen

- Couchdeck 0.2.6 zeigt in den Seriendetails die Gesamtzahl der
  Staffeln sowie angekündigte Folgen mit verfügbarem Datum. Im
  Kino-Bereich wird der freie Medienspeicher eingeblendet.
- Ein Auswahl-Dialog bündelt das Zurückziehen eigener Serienanfragen
  und das Entfernen einzelner Staffeln aus einer offenen Anfrage.
- StackPilot zeigt die aktive Größenrate und Grenze eines Films.
  Bei bekannter Dateigröße vergleicht der Editor die vorhandene
  Datei mit der aktiven und der geplanten Grenze.

### Couchdeck 0.2.5

- Bei einer YouTube-Bot-Bestätigung zeigt Couchdeck den offiziellen
  Videolink als QR-Code für Handy oder Tablet. Der Link lässt sich auch
  in den Videodetails anzeigen. Couchdeck erzeugt den QR-Code lokal.

### Geschütztes Jellyfin und Couchdeck 0.2.4

- StackPilot bereitet einen Rückweg für geschütztes Jellyfin vor und
  prüft danach die Authentik-Weiterleitung. Der Test mit zwei offiziellen
  Image-Referenzen von Jellyfin 12.4.0 bestand. Eine neue Katalogversion
  erfordert eine eigene Abnahme der geschützten Anmeldung.
- Couchdeck unterdrückt nach einer YouTube-Bot-Bestätigung zusätzliche
  Ausweichabrufe und pausiert das automatische Vorladen.

### Tresor-Wiederherstellung

- Nach der Archivprüfung zeigt StackPilot den Serverbefehl für die
  Übernahme an. Der Befehl startet StackPilot nach dem Tausch neu.
  Die bisherige Datenbank bleibt für die manuelle Rückkehr erhalten.
  Bei einer fehlgeschlagenen Startprüfung wird sie automatisch wieder aktiv.

### Update für Filmprofile und Wartung

- Verbindliche Filmprofile erkennen die Seerr-Administratorberechtigung
  korrekt. Größen- und Qualitätsvorgaben bleiben bei fehlender
  Berechtigung gesperrt.
- Für bereits in Radarr erfasste Filme lässt sich ein dauerhaftes
  Größenlimit für automatische Downloads setzen. Beim Ausschalten wird
  das bisherige Profil wieder zugewiesen.
- Die Wartungsoberfläche kann den Lidarr-Schlüssel erneuern und die
  verwaltete Prowlarr-Verbindung mit aktualisieren. Sie kann verschlüsselte
  Tresor-Sicherungen in einen privaten Ordner wiederherstellen.
- Nach gescheiterter Container-Rückkehr startet ein erneuter Versuch
  aus der ursprünglichen Sicherung.
- Couchdeck unterscheidet YouTubes Bot-Schutz von allgemeinen
  Anmeldefehlern. Das vorbereitete Streamyfin-Gateway bleibt bis zur
  Abnahme eines gepatchten Seerr-Images deaktiviert.

### Neubau

Neubau auf Basis von 0.4 mit dem Ziel „so wenige Schritte wie möglich“.

- **Ein Installationsbefehl** (`install.sh`): Docker, Node, Systemdienst, Tailscale-Rechte,
  begrenzte Root-Hilfe. Aktualisieren aus der Oberfläche holt die neue Version von GitHub.
- **Couchdeck** ist Teil des Stacks: Installation, Starten/Schließen, Wohnzimmer-Konto und
  Seerr-Zugang automatisch.
- **Assistent in vier Seiten**; alle Apps vorausgewählt, Übernahme eines vorhandenen
  Medienordners.
- **Zugriff von unterwegs in einem Auftrag**: Authentik, Schutz-Gateway, SSO, HTTPS,
  Fernzugriff in Jellyfin, Admins nur lokal, erster Zuschauer.
- **Zuschauer einladen** mit einem Namen; zweiter Faktor wird bei der ersten Anmeldung
  eingerichtet.
- Dienste und Oberfläche im Heimnetz und Tailnet erreichbar.
- App-Katalog (`packages/domain/apps.js`): neue Apps bekommen Adressen und Schlüssel ihrer
  Partner automatisch.
- Entfernt: alte Acht-Schritte-Einrichtung, Nutzerdienst-Updates per Git-Checkout.

## 0.4.0 – 10. November 2026

### Geschützte Funnel-Freigabe

- Der letzte Schritt unter Externer Zugriff prüft aktuelle Voraussetzungen,
  persönliche Geräteabnahme und Wiederherstellung vor einer öffentlichen Freigabe.
- Nur die geschützten Jellyfin- und Authentik-Anmelderouten werden veröffentlicht.
  Lokale Bindings sowie SSH-, Firewall- und Tailnet-Regeln bleiben erhalten.
- Abschaltung erhält private HTTPS-Routen und funktioniert unabhängig vom
  Authentik-/Jellyfin-Verbindungsnachweis. Teilfehler versuchen die Rücknahme
  eigener Freigaben; fremde Routen werden nicht überschrieben.
- Wiederkehrende Sicherheitsprüfung bei laufendem StackPilot. Persönliche MFA,
  Gerätewiderruf und der echte Zugriff über Mobilfunk bleiben eigene Nachweise.
  Smart-TV ist vorerst keine Voraussetzung.

### Suche, Ansichten und Medien

- Downloadsuche über den gesamten Downloadclient, anschließend serverseitige
  Seitensteuerung. Prioritätsaktionen sind an die bestehende VPN-Prüfung gebunden.
- Übergreifende Suche nach Anwendungen und Medien, lokale Hinweise,
  gespeicherte Filter und auswählbare Dashboard-Bereiche.
- Gemeinsame SVG-Symbole und verständlichere Fehlerhilfen bei Downloads.
- Portabler Musikbestand mit Such-/Seitenansicht, Metadatenexport und lesender
  ID3-/FLAC-Tagprüfung. Keine automatische Dateiumbenennung oder Tagänderung.

### Wartung und Umfang

- Geführte Code-Updates über einen unabhängigen Nutzerdienst: getrennte
  Vorbereitung, Tests, Build, Gesundheitsprüfung und Rückweg bei Startfehlern.
  Eigene Checkout-Änderungen und unbekannte Zustandsmigrationen sperren das Update.
- Getestete Grundlagen für verschlüsselte Stack-Archive und Kaltstopp.
  Vollständige Stack-Sicherung, Produktionswiederherstellung und Mediencontainer-
  Updates sind noch keine freigegebenen Bedienfunktionen.
- 235 Fachtests, Produktionsbuild und Browserregression mit isolierten
  API-Fixtures. Kein Nachweis einer echten öffentlichen Funnel-Freigabe.

## 0.3.0 – 10. November 2026

### Kompakter Alltag

- Ein Dashboard bündelt tatsächlichen App-Zustand, Speicher, VPN und Medienaktivität.
  Doppelte Zusammenfassungen und große Leerzustände entfallen; Betriebshinweise
  und weitere Geräte sind bei Bedarf aufklappbar.
- Anwendungen als durchsuchbare, filterbare Liste mit begrenzten Seiten. Image,
  Benutzername und lokale Zugriffshinweise öffnen sich erst im Detail-Panel.
  Geschützte Zugangsanzeige verlangt weiterhin erneute Anmeldung und erlischt
  nach 20 Sekunden.
- Downloads mit vorhandenen Serverfiltern, Seitensteuerung und Suche auf der
  aktuellen Seite. Vollständige Transfers ohne redundanten Fortschrittsbalken;
  passende Pause-/Fortsetzen-Aktionen nach tatsächlichem Zustand. Entfernen und
  Dateilöschen bleiben getrennte, bestätigte Aktionen.
- Discover zeigt zunächst zwölf kompakte Poster pro Ergebnisseite. Beschreibung,
  Staffel-, Größen- und Qualitätswahl bleiben in der Detailansicht erreichbar.
- Anfragen als kompakte Statusliste mit Detail-Panel, Größen und direkten
  Übergängen zu Downloads und der tatsächlich konfigurierten Jellyfin-Adresse.
  Archiv, Abbruch, Qualität, Löschung, Bibliotheksabgleich und Diagnose bleiben erhalten.

### Navigation und gemeinsame Gestaltung

- Verwaltung öffnet eine reine Bereichsauswahl. Konfigurationsbereiche haben
  eigene Hash-Adressen, etwa `#/verwaltung/remote`; Browser-Zurück und direkte
  Wiederaufrufe funktionieren mit dem vorhandenen lokalen Server.
- Gemeinsame semantische Design-Tokens für Light und Dark: warme violette
  Akzente, neutrale Oberflächen, konsistente Abstände und lesbare Statusanzeigen.
- Wiederverwendbare Überschriften, Leerzustände, Statusanzeigen, Seitensteuerung
  und native Detail-Panels mit Tastaturfokus, Escape und Fokusrückgabe.
- Kompakte feste Navigation auf Desktop, Tablet und Mobile; Lade-, Fehler- und
  unbekannte Zustände bleiben von leeren Listen unterscheidbar.

### Umfang

- Frontend-Überarbeitung: Backend-Endpunkte, Authentifizierung, VPN-Regeln und
  serverseitige Downloadlogik bleiben unverändert.
- Die seitenbezogene Downloadsuche ist bewusst keine Suche im gesamten Client.
  Persönliche MFA, Gerätezugriff und Wiedergabe benötigen weiterhin den Zielserver.

### Geprüft

- 211 Fachtests, TypeScript/Produktionsbuild und Produktions-HTTP-Integration bestanden.
- Reproduzierbare Browserregression gegen den Produktionsbuild: alle Hauptansichten,
  zehn Verwaltungsbereiche, erhaltene Anfrage-/Download-/Zugangsaktionen, Browserhistorie,
  Tastatur/Dialogfokus und Fehlerfälle. Kein unerwartetes Wiederöffnen alter Panels
  nach ausbleibenden oder fehlgeschlagenen Statusantworten.
- Beide Themes bei 1440, 1024, 768 und 390 px sowie feste Navigation beim Scrollen.
  API-Antworten im Browsertest sind simuliert; persönliche Geräteabnahme bleibt separat.

## 0.2.0 – 10. November 2026

### Verständlicher einrichten und verwalten

- Verwaltung in Einrichten, Betrieb und Nachsehen gegliedert; gewählter Bereich
  bleibt sichtbar und innerhalb der Browsersitzung wiederauffindbar.
- Externer Zugriff als steuerbarer Assistent mit acht Schritten, Zurück/Weiter,
  direkter Auswahl, Voraussetzungen und getrenntem gespeichertem/aktuell geprüftem
  Zustand. Navigation löst keine Installation oder Freigabe aus.
- Nur der aktuelle Einrichtungsschritt ist geöffnet. Ungespeicherte Geheimnisse
  werden beim Wechsel verworfen; bestätigte Serveraufträge laufen weiter.
- Diagnose, technische Hinweise, Kontenverwaltung und Sicherung gezielt aufrufbar.
- Warme Farben, klarere Gruppen, Fokusführung, schmale Ansichten und reduzierte
  Bewegung für beide Themes.

### Erfahrungen aus Tailscale und SSO übernommen

- Aktuelle Serveradressen werden aus Tailscale gelesen. Eine Regelvorlage gewährt
  ausschließlich ausdrücklich eingegebenen Geräten TCP 443/8443 zum gewählten
  aktuellen Server. Keine gespeicherten persönlichen IP-Beispiele.
- Eingehende Tailscale-Sperre, Serverprüfung und tatsächlicher Gerätezugriff werden
  unterschieden. Ping und SSO-Weiterleitung gelten nicht als vollständige Abnahme.
- Die alte direkte Serve-Vorlage am Schutz-Gateway vorbei entfällt.
- GitHub-Diagnoseuploads sind je Installation standardmäßig aus und müssen lokal
  freigegeben werden. Die Freigabe ist widerrufbar; normale Diagnose bleibt lokal.

### Planung und Versionierung

- Zukunftspläne für Funktionen, Fehler/Bedenken, Sicherheit, Design und Betrieb
  unter `docs/zukunft/` angelegt und nach Umsetzungsstand getrennt.
- Versionsnummer in Paket und Lockfile synchronisiert; Anzeige unter Über StackPilot
  und im erweiterten Entwicklungsbericht. Git-Tag `v0.2.0` bezeichnet diesen Stand.

### Geprüft

- 211 Fachtests, TypeScript und Produktionsbuild erfolgreich.
- Produktions-HTTP-Integration und isolierter echter Git-Berichtupload erfolgreich.
- Browserprüfung mit simulierten Diensten: aktive Auswahl, Schrittnavigation,
  Passwortverwerfen, lokale Uploadfreigabe, Tastatur und beide Themes bis 390 px.
  Diese Prüfung ersetzt keine Anmeldung oder Wiedergabe auf persönlichen Geräten.

### Grenzen und Migration

- Bestehende Medien, Konten, Container und Tailscale-Routen werden durch das
  Code-Update nicht umgestellt. Öffentlicher Funnel bleibt gesperrt.
- Bisherige Entwicklungsinstallationen benötigen für weitere automatische Uploads
  ebenfalls die einmalige lokale Freigabe. In Diagnose → Entwicklungsberichte oder:
  `npm run report:dev -- --enable-upload`. Ausschalten mit `--disable-upload`.
- Ubuntu-Zielserver und persönliche Geräte weiterhin vor Ort prüfen. Keine neue
  vollständige Stack-Sicherung, keine automatische Container-Updatefunktion und
  keine TrueNAS-Freigabe in dieser Version.
