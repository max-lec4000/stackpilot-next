# Musik über Navidrome (Couchdeck 0.14)

Mit einer Navidrome-Adresse und mindestens einem **Musik-Profil** läuft die Musik in Couchdeck über Navidrome statt
über Jellyfin. Herzen, Hörzahlen, Playlists und Mixe sind dann dieselben wie in der Navidrome-App am Mobilgerät. Jedes
Profil gehört einer Person („Wer hört?“) und damit einem Navidrome-Konto. Ohne Profil bleibt alles wie bisher bei
Jellyfin; Filme und Serien laufen immer über Jellyfin.

## Einrichten

1. In der App-Datei `COUCHDECK_NAVIDROME_URL=http://127.0.0.1:<Navidrome-Port>` setzen (siehe
   `deploy/truenas/couchdeck-app.yaml`).
2. Am Fernseher: **♪ Musik → 👤 Musik-Profil einrichten** (bzw. **⚙ Musik-Einstellungen → Profil hinzufügen**).
   Navidrome-Name und Passwort eingeben. Couchdeck prüft die Anmeldung und speichert das Passwort nur in seiner
   Konfiguration (`config.json`, Rechte 600). Die Oberfläche bekommt es nie zu sehen. Cover laufen über
   `cdcover://`, Streams nur an mpv.
3. Weitere Personen genauso anlegen. Gewechselt wird über den Profil-Knopf oben auf der Musik-Seite.

## Was es gibt

- **Startseite:** nur Tagesmixe, Lieblings-Playlists, zuletzt gespielt und „Für dich“ (zehn gemischte Vorschläge, je Tag
  gleich; „Andere Vorschläge“ mischt neu). „⋯ Mehr“: Radio, Lieblingssongs, Jam, Rückblick, Profil, Einstellungen.
- **Kategorien:** Playlists, Alben, Künstler, Titel, Genres – vollständig, seitenweise nachgeladen, mit Sortierung.
- **Lieblings-Playlists** („☆“ auf der Playlist-Seite oder im Kachelmenü) und in Couchdeck gestartete Playlists, Alben und
  Genres merkt sich Couchdeck je Profil in `musik-start.json` (600); Navidrome kennt beides nicht (`music-start.js`).
- **Suche:** Playlists, Alben, Künstler, Titel, über Reiter eingrenzbar. Navidromes `search3` liefert keine Playlists,
  deshalb filtert Couchdeck deren Namen selbst (alle Wörter, ohne Akzente und Großschreibung).
- **Keine doppelten Playlists:** Ein Navidrome-Admin sieht auch die Vorlagen seiner freigegebenen Kopien; gezeigt wird nur
  die Kopie.
- **Smart-Playlists je Profil** (Navidrome rechnet sie selbst laufend nach): Deine Lieblinge, Meistgehört, Lange
  nicht gehört, Noch nie gehört, Neu in der Bibliothek, Jahrzehnte (nur, wenn es Musik dazu gibt) und die größten
  Genres. Couchdeck legt sie über Navidromes eigene Schnittstelle als Playlists des jeweiligen Nutzers an und
  erkennt sie am Kommentar `couchdeck:smart:…`. Nur diese Playlists ändert es.
- **Tagesmixe** (täglich ab 5 Uhr neu): je meistgehörtem Genre etwa 50 Titel, davon rund 60 % Bekanntes (nach
  Hörzahl gewichtet) und 40 % selten oder nie Gehörtes. Künstler werden gestreut. Ohne Hördaten kommen sie aus den
  größten Genres (mindestens 15 Titel). Kommentar `couchdeck:daily:N`.
- **Radio** ab Titel, Album oder Künstler (oder aus aller Musik): gleiches Genre, ähnliche Zeit (±5 Jahre),
  Navidromes „ähnliche Titel“ und etwas vom selben Künstler, gemischt und ohne Wiederholung. Läuft endlos weiter.
- **Läuft gerade:** ♥ (Navidrome-Stern) neben dem Titel, Liedtext synchron mitlaufend (Knopf „Liedtext“);
  unter „⋯ Mehr“ Radio ab diesem Titel, zu einer Playlist (oder neue anlegen) und Schlaf-Timer
  (15/30/60/90 min oder Ende des Titels).
- **Liedtexte:** zuerst aus Navidrome (eingebettet oder `.lrc`). Fehlt dort einer, fragt Couchdeck bei
  [LRCLIB](https://lrclib.net) nach. Dorthin gehen nur Titel, Künstler, Album und Dauer. Das lässt sich in den
  Musik-Einstellungen abschalten.
- **Wiedergaben** meldet Couchdeck an Navidrome („läuft gerade“; als gehört ab der Hälfte bzw. nach 4 Minuten).
  Sie zählen also für das Profil und gehen über Navidromes ListenBrainz-Anbindung ins Hörprotokoll.
- **Rückblick:** Jahr oder Monat, mit Minuten, Wiedergaben, Tagen, längster Serie, neu entdeckten Künstlern,
  Top-Künstlern, -Songs und -Alben sowie Tageszeit, Wochentagen und Monaten. Ein Knopf legt aus den Top-Songs eine
  Playlist an. Die Daten stammen aus dem Hörprotokoll (nur die eigenen Wiedergaben). Der Hörprotokoll-Nutzer muss
  so heißen wie der Navidrome-Nutzer (klein geschrieben).
- **Jam:** Gäste suchen in Navidrome. Titel aus beiden Quellen bleiben spielbar (IDs `nd-…` gehören zu Navidrome).

## Playlists für andere freigeben

Navidrome importiert `.m3u`-Dateien als private Playlists des ersten Admins. Andere Nutzer sehen sie nicht. Unter
**⚙ Musik-Einstellungen → Playlists freigeben** (nur mit einem Admin-Profil) wählt man je Nutzer ganze Ordner
(z. B. `Spotify-Export`) oder einzelne Playlists. Jede Person bekommt dann eine **eigene Kopie** (Kommentar
`couchdeck:share:<Quelle>`), die jeden Morgen mit der Quelle abgeglichen wird. Abgewählte Kopien werden entfernt.
Beim Abgleich löscht Couchdeck in Blöcken von hinten, weil Navidrome die übrigen Titel nach jedem Löschen neu nummeriert.

## Hintergrunddienst

`run.sh` startet `music-mixer.js serve` (wie das Hörprotokoll, mit `ELECTRON_RUN_AS_NODE`). Der Dienst erneuert ab
5 Uhr einmal täglich Smart-Playlists, Tagesmixe und Freigaben für alle Profile. Den Stand schreibt er nach
`~/.config/couchdeck/musik-mixe.json`. Abschalten mit `COUCHDECK_MUSIK_MIXE=0`. Am Fernseher geht es auch sofort:
**Musik-Einstellungen → Mixe jetzt erneuern**.

Hinweis: Navidrome bremst viele Anmeldungen kurz hintereinander (HTTP 429, Standard 5 je 20 s). Couchdeck wartet
dann und versucht es erneut und nutzt die Anmeldung eines Profils mehrfach.

## Prüfen

- Unit-Tests: `node --test apps/couchdeck/src/main/*.test.js` (in sp-test)
- Gegen ein echtes Navidrome: `bash scripts/testvm/couchdeck-navidrome-check.sh` (sp-test, legt Navidrome mit
  Testmusik an und räumt auf)
- Containerprüfung: Schritt „Musik über Navidrome“ in `scripts/testvm/couchdeck-container-check.cjs`

## Noch offen

- Lückenlose Übergänge (gapless): Jeder Titel wird heute einzeln geladen, dazwischen liegt eine kurze Pause.
- „Blend“ (gemeinsamer Mix zweier Personen) und eine Rückblick-Webseite für alle kommen später.
