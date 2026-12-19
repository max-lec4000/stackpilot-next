# Couchdeck – Änderungen

Neueste Version oben. Bis 0.23.0 standen diese Einträge im gemeinsamen `CHANGELOG.md` des Repositorys.

## Rechtsklick = Zurück, Entdecken bei den Anfragen (Couchdeck 0.29.0)

- **Rechte Maustaste = Zurück** (wie Esc). Das Menü liegt jetzt auf der Daumentaste hinten; Daumen vorn bleibt Infos.
  Die rechte Taste ist wie die Daumentasten unter Einstellungen → Maus belegbar. Wer noch die alte Vorgabe hatte,
  wird einmal umgestellt; eigene Belegungen bleiben.
- **Anfragen → Entdecken** (vorher „Trends“): eine ruhige Zeile mit eingeklappten Knöpfen, z. B. „Filme ▾ Beliebt ▾“.
  Ein Druck klappt nur diese Gruppe auf (Filme & Serien · Filme · Serien bzw. Trends · Beliebt · Bestbewertet ·
  Demnächst), B klappt wieder zu. Genre und Zeitraum erscheinen nur, wo sie greifen. Die Wahl bleibt gemerkt.
  Schon Vorhandenes fällt heraus (die Suche zeigt es weiter), auf den Kacheln steht die Bewertung. Talkshows,
  Nachrichten, Reality und Soaps fallen bei Serien heraus.
- **Titelsprache** (Einstellungen → Kino): Original (englische und deutsche Filme/Serien im Originaltitel, andere deutsch),
  Deutsch oder Englisch – für Mediathek, Anfragen und Weboberfläche. In der Mediathek wird die Originalsprache am
  Produktionsland erkannt; englische Titel gibt es dort nur für Filme aus dem englischen Sprachraum.
- Die Liste lädt beim Blättern weiter, jetzt auch mit Mausrad und Zeiger (bisher nur mit dem Controller: nach 20 war Schluss).
- Das Zeichen „＋“ fehlte in der Schrift und erschien als Kästchen (Anfragen, „+ Film anfragen“, Warteschlange …).

## Für das Couchdeck-Display (Couchdeck 0.28.0)

- Neu: kleines Steuer-Display neben dem Sofa („Cheap Yellow Display“, ESP32), siehe `apps/couchdeck-display`.
  Couchdeck liefert dafür eine knappe Liste der Tagesmixe und Genre-Mixe und kann das laufende Lied per Herz
  markieren (nur Musik über Navidrome). Die Weboberfläche zeigt sonst nichts Neues.
- Enthält die Lautstärke-Korrektur aus 0.27.1.

## Lautstärke-Anzeige folgt sofort (Couchdeck 0.27.1)

- Mausrad, Touchpad der Web-App (zwei Finger), Controller-Trigger und Stummschalten melden die neue Lautstärke jetzt
  überall: Regler am Fernseher, Player-Leiste und Web-App. Bisher blieb dort der alte Wert stehen, bis man am Bildschirm
  klickte.
- Stummschalten aus der Web-App zeigt der Fernseher jetzt ebenfalls an.

## Musik aufgeräumt, Suche nach Alben und Playlists (Couchdeck 0.27.0)

Gilt für Musik über Navidrome, am Fernseher und in der Weboberfläche.

- **Musik-Startseite zeigt nur noch das Wichtigste:** Tagesmixe, Lieblings-Playlists, zuletzt gespielt und ein paar
  gemischte Vorschläge mit kurzer Begründung („Länger nicht gehört“, „Neu in der Bibliothek“ …). „Andere Vorschläge“ mischt neu.
- **Lieblings-Playlists:** eine Playlist öffnen und „☆ Lieblings-Playlist“ wählen (am Fernseher auch im Kachelmenü: X,
  Rechtsklick oder Daumen vorn). Gilt je Profil und überall gleich.
- **Alles Übrige in Kategorien:** Playlists, Alben, Künstler, Titel und Genres, vollständig und sortierbar.
- **Suche findet jetzt auch Playlists** und lässt sich auf Playlists, Alben, Künstler oder Titel eingrenzen.
- Radio, Lieblingssongs, Jam, Rückblick, Profilwechsel und Musik-Einstellungen liegen am Fernseher unter „⋯ Mehr“.
- „Zuletzt gespielt“ kennt auch Playlists und Genres, die in Couchdeck gestartet wurden.
- **Behoben:** Navidrome-Admins sahen freigegebene Playlists doppelt (Vorlage und eigene Kopie). In der Weboberfläche
  fehlten Playlists ab der 60.
- **Behoben:** Freigegebene Playlists mit mehr als 200 Titeln wurden beim Abgleich nicht ganz geleert und enthielten danach
  Titel doppelt. Der nächste tägliche Abgleich stellt sie von selbst richtig.

## Maussteuerung neu, Infos zum laufenden Video (Couchdeck 0.26.0)

- **Daumentasten der Maus:** hinten = eine Ebene zurück, vorn = Infos, überall gleich. Beide lassen sich unter
  Einstellungen → Maus belegen (Zurück, Infos, Menü, Pause, Bild-in-Bild, Zurück-/Vorspulen) und tauschen.
- **Kein einzelner Klick beendet mehr ein Video.** Bisher taten das Rechtsklick und Daumen hinten sofort, auch beim kleinen
  Bild-in-Bild-Video. Daumen hinten schließt jetzt zuerst Infos oder Menü; sonst kommt „Nochmal zum Beenden“.
- **Rechtsklick = Menü:** auf einer Kachel, was man damit tun kann, sonst das Hauptmenü; im Video das Player-Menü.
  Bisher war der Rechtsklick „Zurück“.
- **Rad drücken** schaltet Bild-in-Bild um. Das Rad blättert auch im Player-Menü und spult über der Zeitleiste.
- **Infos zum laufenden Video** (Daumen vorn, Knopf „i“ in der Leiste, Player-Menü oder Taste I): Kanal mit Abonnenten,
  Datum, Aufrufe, Likes, Länge, Bild und Ton, Beschreibung. Das Video läuft weiter, YouTube wird dafür nicht extra gefragt.
- **Kanal besuchen** (in den Infos, oder Daumen vorn ein zweites Mal): Das Video läuft klein weiter, daneben öffnet sich die
  Kanalseite. Außerdem: Kanal merken, Später ansehen, Auf Mobilgerät ansehen (QR-Code).
- **Filme und Serien** haben dieselben Infos (Jahr, Laufzeit, Ende, Handlung) und öffnen ihre Detailseite neben dem Video.
- Infos zu YouTube-Kacheln zeigen zusätzlich genaues Datum, Abonnenten, Likes und Beschreibung, wenn YouTube gerade antwortet.
- **Neue Vorschläge:** Knopf auf der YouTube-Startseite, der die Reihe „Entdecken“ sofort neu mischt; eben Gezeigtes kommt
  nach hinten. In „Entdecken“ heißt der Knopf jetzt genauso (bisher „Neue Entdeckungen“).
- Tastatur: `i` zeigt die Infos, die technischen Angaben liegen jetzt auf `I` (Umschalt).
- Die Seite „Tastenbelegung“ zeigt auch die Maus. Sie ließ sich wegen eines Tippfehlers im Code zuletzt nicht öffnen.

## YouTube: Tonspur und Qualität im Player wählen (Couchdeck 0.25.0)

- **Tonspur wählen:** Hat ein YouTube-Video mehrere Tonspuren, stehen sie im Player-Menü (Original zuerst, dann Deutsch und
  Englisch; mit „synchronisiert“ bzw. „automatisch übersetzt“). Die Tonspur-Taste wechselt zwischen Original, Deutsch und
  Englisch. Gestartet wird immer mit dem **Originalton**.
- Gibt es nur eine Tonspur, sagt Couchdeck das („Nur eine Tonspur: Deutsch“) – bisher stand dort „Tonspur gewechselt“,
  obwohl sich nichts änderte. Ebenso „Keine Untertitel“.
- **Qualität wählen:** alle Auflösungen des Videos im Player-Menü. Gilt nur für das laufende Video; die Vorgabe bleibt
  Einstellungen → YouTube → Höchste Qualität.
- Beides auch in der Weboberfläche (Läuft gerade → Spuren & Kapitel → Ton & Untertitel). Umgeschaltet wird an derselben Stelle und ohne neue Anfrage
  an YouTube; klappt es nicht, geht es mit der vorherigen Wahl weiter.
- **YouTube vom Mobilgerät streamen geht wieder:** YouTube verlangt seit Mitte Dezember 2026 bei der Anmeldung eines
  Empfängers ein zusätzliches Geheimnis. Mobilgeräte sehen Couchdeck danach als neues Gerät.
- **Keine Endlosschleife mehr**, wenn die Anmeldung scheitert oder das Internet ausfällt: neuer Versuch nach 1, 5, 30 und
  120 Minuten, danach alle 6 Stunden. Vorher fragte Couchdeck ohne Pause an und füllte das Protokoll.
- Das Protokoll `session.log` wird ab 20 MB auf das letzte 1 MB gekürzt.

## „Deine Anfrage ist da“, Neu hinzugefügt, Musik gleich laut, Update-Hinweis (Couchdeck 0.24.0)

Enthält auch alles aus 0.23.0 (nicht einzeln veröffentlicht).

- **Deine Anfrage ist da:** Wird eine eigene Seerr-Anfrage verfügbar, fragt Couchdeck mit „Jetzt ansehen“ / „Später“
  (öffnet die Detailseite). Läuft gerade ein Film, erst danach. Bisher nur ein kurzer Hinweis.
- **Kino-Startseite:** eine Reihe **„🆕 Neu hinzugefügt“** mit Filmen und Serien gemischt, neueste zuerst (Serien nach
  ihrer neuesten Folge) – statt getrennter Reihen „Neu in Filme“ / „Neu in Serien“. Musik taucht im Kino nicht mehr auf.
- **Musik gleich laut** (Einstellungen → Ton, ab Werk aus): Lautheitsangleich im Musik-Player, jeder Titel etwa
  gleich laut – auch ohne ReplayGain-Angaben in den Dateien. Filme und Serien bleiben unverändert.
- **Version und Update-Hinweis:** Einstellungen → Über Couchdeck zeigt die Version und, ob eine neuere veröffentlicht
  ist (zweimal am Tag nachgesehen, abschaltbar: „Nach neuer Couchdeck-Version schauen“). Bei einer neuen Version ein
  kurzer Hinweis; die Weboberfläche zeigt sie unter Status. Eingespielt wird weiter über die App auf dem NAS.
- Eigenes Änderungsprotokoll für Couchdeck (diese Datei) und `scripts/couchdeck-release.sh` (Version setzen;
  veröffentlichen, Bau abwarten, als :stable freigeben).

## Intro aus Kapiteln, Ton/Untertitel nach Regel, Einstellungen je Serie (Couchdeck 0.23.0)

- **Intro überspringen** auch ohne Jellyfin-Segmente: Kapitel „Opening Credits“, „Opening Theme“, „Intro“, „Title
  Sequence“ u. Ä. vorne in der Folge gelten als Vorspann.
- **Ton und Untertitel:** Start im Originalton (Standard-Markierung der Datei statt Jellyfins Sprachvorschlag);
  Untertitel bei deutschem/englischem Ton nur erzwungene, sonst Deutsch vor Englisch. Ein Wechsel in einer Folge gilt
  für alle weiteren Folgen der Serie; im Player-Menü „Gemerkte Sprache · vergessen“.
- **Je Serie** im Player-Menü: Intro automatisch überspringen oder nur Knopf zeigen; nächste Folge ab dem Abspann oder
  erst ganz am Ende (für Szenen nach dem Abspann ohne Kapitelangabe).
- Intern: die Oberfläche am Fernseher ist in Bereichsdateien `renderer/app-*.js` aufgeteilt (ohne Funktionsänderung).

## Nächste Folge: Szenen nach dem Abspann, Abbrechen spielt danach weiter (Couchdeck 0.22.2)

- Abspann und Szene nach dem Abspann kommen jetzt auch aus den **Kapiteln** („Credits“, „End Credits“, „Outro“,
  „Post-credits scene“ …), wenn Jellyfin keine Segmente kennt. Mit Szene nach dem Abspann: Hinweis, „Abspann
  überspringen“ springt zur Szene, der Countdown zur nächsten Folge kommt erst ganz am Ende.
- Ohne Angaben zum Abspann beginnt der Countdown erst so spät, dass er mit dem Ende der Folge abläuft (bisher
  25 s vor Schluss – das schnitt kurze Abspänne mit Szene danach ab, z. B. Smiling Friends).
- **Abbrechen** im Countdown blendet nur den Countdown aus: Die Folge läuft zu Ende, danach startet die nächste
  (bisher schloss sich der Player). Anhalten nach der Folge weiter über den Schlaf-Timer „Ende der Folge“.

## Kino: Suche nur Filme & Serien, ohne Musik- und Playlist-Reiter (Couchdeck 0.22.1)

- Die Suche im Kino zeigt standardmäßig nur Filme, Serien, Folgen und Sammlungen; Alben stehen im eigenen
  Reiter „♪ Musik“ (Wunsch Max).
- Die Kino-Startseite hat keinen Reiter „Playlists“ mehr (wie schon bei Musik) – dafür ist der Bereich Musik da.

## Weboberfläche: Film-Zweitbildschirm, Musik-Wecker, Jam-Gastgeber, Playlists/Mixe/Radio (Couchdeck 0.22.0, Stufe W2b)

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

## Weboberfläche: Zeiger wie mit der Maus, ruhigeres Holz (Couchdeck 0.21.0)

- **Fernbedienung mit Zeiger:** Das Touchpad am Mobilgerät bewegt einen Zeiger am Fernseher wie eine Maus (relativ,
  beschleunigt); tippen = klicken, zwei Finger = scrollen, mit zwei Fingern tippen = Zurück. Steuerkreuz und Tasten
  stehen daneben. Bei einem Video im Vollbild gilt weiter wischen = Richtung, tippen = OK.
- **Holz neu:** ruhiges Furnier statt Brettern, Astlöchern und Rissen in jeder Kachel; Wand aus breiten Dielen.
- Keine Punkte mehr unten (Wechsel über Kacheln, ‹ Start, Wischen); größere Symbole in den Kacheln; Farbwahl unter
  Status als Quadrate.
- **Großes Fenster:** In „Läuft gerade“ wachsen Cover, Titel und Künstler mit der Kachel; auf der Startseite
  ebenso die Kachel „Läuft gerade“. Messing: Verzierung nicht mehr neben den Steuerknöpfen.

## Weboberfläche: neues Design mit Kacheln und Farbwelten (Couchdeck 0.20.0)

- Neue **Startseite** fürs iPad im Wohnzimmer: Uhr, große Kachel **Läuft gerade** (⏯, Lautstärke − / +),
  **Weiterschauen** und Kacheln für Kino, Musik, YouTube, Geschickt, Merkliste und Status. Bereiche wechseln über die
  Punkte unten oder durch Wischen; **Läuft gerade** ist ein eigener Bereich mit Kachel „Als Nächstes“.
- **Farbwelten** mit Materialverzierung: **Holz** (Standard), Ziegel, Moos, Messing und Schlicht – auswählbar unter
  Status, gilt für alle Geräte (`web.theme`). Wand abgedunkelt, Kacheln mit Schatten und Materialkante.
- Fernbedienung startet mit dem Steuerkreuz, Touchpad auf Knopfdruck. Seitendateien mit gzip und ETag.
- Behoben: Cover blieben leer, wenn die Seite sie vor dem Koppeln schon einmal laden wollte.

## Couchdeck: einheitlich „Mobilgerät“ (Couchdeck 0.20.0)

- Wo Couchdeck allgemein iPad, Handy oder Laptop meinte, steht jetzt überall **Mobilgerät** (Fernseher-Menü
  „Mobilgeräte“, Geschickt, Streamen vom Mobilgerät, QR-Hinweise, Musik-Jam, Doku). Gerätenamen beim Koppeln und
  der HEIC-Hinweis für iPhone/iPad bleiben gerätegenau.

## Weboberfläche: Stöbern, „Später am TV“, Musikwünsche (Couchdeck 0.19.0, Stufe W2a)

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

## Weboberfläche: Schicken und Zeigen, offen im Heimnetz (Couchdeck 0.18.0, Stufe W3)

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

## Weboberfläche fürs iPad: Fernbedienung (Couchdeck 0.17.0, Stufe W1)

- Neu: Couchdeck vom iPad, Handy oder Laptop im Browser bedienen. Am Fernseher unter **Menü → 📲 Weboberfläche**
  einschalten (ab Werk aus) und das Gerät per QR-Code oder 6-stelligem Code koppeln.
- Touchpad bzw. Steuerkreuz, **Tippen statt Bildschirmtastatur** (der Text erscheint sofort im Suchfeld am TV),
  „Läuft gerade“ mit Zeitleiste, ⏮ ⏯ ⏭, Lautstärke, Warteschlange, Liedtext bzw. Filminfos, Status-Kachel.
- Nur Heimnetz und Tailnet (Port 8766). Gekoppelte Geräte dürfen, was der Controller darf; Einstellungen,
  Anmeldungen, Koppeln und Ausschalten bleiben am Fernseher. Geräte am TV jederzeit entfernbar.
- Ist die Weboberfläche an, bleibt Couchdeck auch bei ausgeschaltetem Fernseher ohne Bild erreichbar.
- Details: `apps/couchdeck/docs/weboberflaeche.md`.

## Ruhigere Oberfläche, Liedtext neben der Warteschlange (Couchdeck 0.16.0)

- Die Tastenhinweise unten rechts sind standardmäßig aus (Einstellungen → Oberfläche → „Tastenhinweise unten rechts“).
- „Läuft gerade“: Lautstärke direkt unter den Tasten statt im Menü „Mehr“. Warteschlange und Liedtext lassen sich
  unabhängig öffnen und stehen dann nebeneinander.
- „⋯ Mehr“ führt zum Album und (mit Navidrome) zum Künstler des laufenden Titels.

## „Läuft gerade“ aufgeräumt, Warteschlange wie bei Spotify (Couchdeck 0.15.0)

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

## Musik über Navidrome (Couchdeck 0.14.0)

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

## Musik und Video im Wechsel (Couchdeck 0.13.0)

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

## Musik-Player und Fehlerbehebungen (Couchdeck 0.12.0)

- „Läuft gerade“: Lautstärke direkt im Player (Regler, ←/→, Mausrad), Spulen über den
  Fortschrittsbalken (Klicken/Ziehen; Controller ←/→ = −10/+30 s, auch in der Musik-Leiste),
  die Warteschlange bleibt offen, wenn sie zuletzt offen war, und im Hintergrund liegt das
  weichgezeichnete Albumcover (ohne Cover wie bisher).
- „Jam starten“ aus dem Player: Freigabe wird direkt bei Jellyfin geprüft (auch Titel ohne
  Album); nicht freigegebene Titel der Warteschlange werden übersprungen und gemeldet statt
  den Start abzubrechen.
- Freier Platz oben rechts: Ordner desselben Speicher-Pools werden nur einmal gezählt (vorher
  z. B. 12,9 statt 7,1 TB); Anzeige in TB wie auf den Platten, im Menü mit Belegung je Bereich.

## Musik-Mixe (Couchdeck 0.11.0)

- Musikseite: „∞ Zufallsmix aus aller Musik“ (startet sofort, endlos gemischt) sowie
  Reihen mit Stimmungen (aus den Genres abgeleitet), Genres und Playlists; jede Liste mit
  „Abspielen“, „Gemischt abspielen“ und „Alle in die Warteschlange“.
- Lied in die Warteschlange per Rechtsklick (Maus) oder X (Controller): „Als Nächstes“
  oder „Ans Ende“ – auch in der Albumansicht; läuft nichts, startet es sofort.

## Couchdeck 0.10.2

- Bild-in-Bild: das kleine Video war so groß wie das Video selbst (z. B. 1920×1080) und
  ragte über den Bildschirm hinaus – mpv wählt beim Verlassen des Vollbilds seine eigene
  Größe. Couchdeck stellt jetzt nach, bis sway das Fenster in der Spalte meldet; mpv
  ändert seine Fenstergröße nicht mehr selbst.
- Bild-in-Bild beenden per Maus: Klick auf das kleine Video oder „⤢ Vollbild“ in der
  (jetzt beschrifteten) Leiste darunter.

## Couchdeck 0.10.1

- Bild-in-Bild funktionierte auf dem NAS nicht („… failed“): die Steuerung suchte das
  Player-Fenster unter einer falschen Kennung. Jetzt einheitlich `couchdeck-player`; die
  Containerprüfung kontrolliert die Kennung des echten Players.

## Hörprotokoll für den Musik-Rückblick (Couchdeck 0.10.0)

- Kleiner, ListenBrainz-kompatibler Empfänger im Couchdeck-Container (Port 4180, nur
  private Netze): Navidrome meldet jede Wiedergabe mit dem Token des jeweiligen Nutzers,
  gespeichert je Nutzer und Monat (Zeit, Titel, Künstler, Album, Dauer, MusicBrainz-IDs).
  Grundlage für einen späteren Rückblick („Wrapped“). Verwaltung per
  `/opt/couchdeck/hoerprotokoll add-user|list-users|remove-user|stats`.

## Musik: „Läuft gerade“ und Warteschlange (Couchdeck 0.9.0)

- Große Ansicht „Läuft gerade“ mit Albumcover, Titel, Fortschritt und Steuerung; die
  Warteschlange blendet sich per Knopf (oder Y) ein – Titel anspringen (A) oder
  herausnehmen (X). Öffnen über ⤢ in der Musik-Leiste, Klick auf den Titel dort oder
  über die Musikseite.
- ⤮ Mischen (gemischt ↔ Reihenfolge) und Wiederholen: am Ende aufhören, Titel,
  Album/Liste, oder danach „offen gemischt“ aus aller Musik (die nächsten Zufallstitel
  stehen sichtbar in der Warteschlange). Im Musik-Jam bestimmt der Jam die Reihenfolge.
- Bild-in-Bild auch per Maus: Knopf „⧉ Bild in Bild“ in der Player-Leiste.

## Bild-in-Bild (Couchdeck 0.7.0)

- Im Film/Video Kreuz ↑: das Video wird klein und steht rechts in einer eigenen Spalte,
  die Oberfläche rückt nach links – nichts wird verdeckt, Kino/Musik/YouTube bleiben
  bedienbar. Darunter eine Leiste (⤢ Vollbild, ⏯, ⏹), erreichbar mit → am rechten Rand.
  Eine neue Wiedergabe startet wieder im Vollbild. Geht im NAS-Abbild (sway statt cage).
- Streamen vom Handy: der DIAL-Webserver (Port 8099) lauscht jetzt nur an der
  Heimnetz-Adresse (vorher auf allen Schnittstellen, auch Tailscale).

## YouTube vom Handy streamen (Couchdeck 0.6.0)

- Couchdeck erscheint in der YouTube-App im selben WLAN als Fernseher („Streamen“ →
  „Couchdeck“). Abgespielt wird mit dem eigenen Player (SponsorBlock, Bot-Ausweg),
  das Handy bleibt Fernbedienung, die Startstelle wird übernommen. Keine YouTube-
  Vorschläge: Autoplay aus, nur die Warteschlange vom Handy. „Mit TV-Code verbinden“
  als Rückfall; Musik-Jam hat Vorrang. Grundlage: yt-cast-receiver. Details:
  `apps/couchdeck/docs/streamen-vom-handy.md`.

## Entdecken für YouTube (Couchdeck 0.5.0)

- Neuer Bereich „Entdecken“ unter YouTube (auch als Reihe auf der Startseite): Funde aus
  Hacker News, The Kid Should See This, optional Reddit und gepflegten Playlists sowie
  gezielte Themensuchen aus einem Pool von rund 230 Themen – **ohne YouTubes eigene
  Empfehlungen**. Filter nach Themen, „Gerade im Gespräch“ und „Deutscher Sprachraum“,
  Herkunft auf jeder Karte, Rückmeldungen (Mehr/Weniger davon, Nicht interessiert, Kanal
  ausblenden) bleiben lokal und lassen sich zurücksetzen.
- Sparsam: Quellen werden höchstens alle 6–12 Stunden und nur beim Öffnen abgefragt,
  höchstens 3 YouTube-Suchen je Aktualisierung; gesperrte Quellen pausieren still.
  Details: `apps/couchdeck/docs/entdecken.md`.

## Couchdeck 0.4.1 (NAS-App nach dem ersten TV-Test)

- Startlautstärke (40 %) gilt nach jedem Start auf jedem Ausgang, der zum ersten Mal
  Standard wird – auch wenn ein AirPlay-Lautsprecher erst später auftaucht und mit der
  zuletzt gemerkten Lautstärke zurückkommt. Danach bleibt, was eingestellt wird.
- NAS-App: `/tmp` ausführbar (yt-dlp entpackt sich dorthin – YouTube ging sonst nicht);
  Bluetooth auch in der Tastenübersicht ausgeblendet (TrueNAS hat kein Bluetooth).

## Couchdeck als NAS-App ohne StackPilot (Couchdeck 0.4.0)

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

## Musik-Jam ohne Fernseher und in StackPilot (Couchdeck 0.3.1)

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

## Musik-Jam (Couchdeck 0.3.0)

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

## Couchdeck 0.2.5

- Bei einer YouTube-Bot-Bestätigung zeigt Couchdeck den offiziellen
  Videolink als QR-Code für Handy oder Tablet. Der Link lässt sich auch
  in den Videodetails anzeigen. Couchdeck erzeugt den QR-Code lokal.
