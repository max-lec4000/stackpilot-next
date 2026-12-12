# Musik-Jam – Konzept

Stand: 26.11.2026. **J1 (Couchdeck 0.3.0) und J2 (0.3.1) umgesetzt**, J3 offen. Entscheidungen von Max eingearbeitet.

Gäste im Heimnetz oder Tailnet bestimmen gemeinsam die Musik im Wohnzimmer:
QR-Code am Fernseher scannen, Webseite öffnet sich – keine App, kein Konto.
Suchen in der eigenen Musik, Songs anhängen, Warteschlange gemeinsam bearbeiten.
Couchdeck spielt über den gewählten Audioausgang (z. B. AirPlay zum WiiM).

## Entscheidungen

| Frage | Entscheidung |
| --- | --- |
| Reihenfolge | Strikt nach Eingang. **Jeder** darf die Warteschlange verschieben (z. B. Song vorziehen) – man spricht sich ab. |
| Gastrechte | Anhängen, verschieben, **jeden** Song löschen, frei überspringen, eigene Songs zurückziehen, Lautstärke ändern (bis zur Grenze des Gastgebers). |
| Gastgeber | Zusätzlich: Gäste sperren, Lautstärkegrenze setzen, Jam beenden bzw. neu starten (neuer Link, alle Gäste draußen). |
| Musikquelle | Zuerst Jellyfin (bestehende Couchdeck-Verbindung), Quelle austauschbar; Navidrome folgt mit dem NAS-Umzug. |
| Fernseher aus | Ein laufender Jam läuft weiter. Ohne Jam/Musik bleibt die bisherige Abschaltung. |
| Erreichbarkeit | Nur Heimnetz und Tailnet, nie öffentlich (kein Funnel). |

Weil alle alles dürfen, gibt es zum Ausgleich: eine **Verlaufszeile** („Lena hat … übersprungen“),
**Rückgängig** für Löschen (10 s) und einfache Grenzen gegen Versehen und Spam (siehe Sicherheit).

## Ablauf

1. Gastgeber startet den Jam: am Fernseher im Bereich **♪ Musik → Jam starten** oder in StackPilot
   auf der Couchdeck-Seite (geht auch bei ausgeschaltetem Fernseher).
2. Fernseher zeigt die Jam-Ansicht: großer QR-Code mit Adresse, „Läuft gerade“ mit Cover,
   Warteschlange mit Namen der Gäste, letzte Aktionen.
3. Gast scannt, gibt beim ersten Öffnen einen Namen ein und landet auf der Jam-Seite:
   Suche (Songs, Alben, Künstler), „Anhängen“, Warteschlange mit ↑/↓ bzw. Ziehen,
   „Als Nächstes“, Löschen, Überspringen, Lautstärkeregler, Verlauf.
4. Alle Geräte und der Fernseher sehen Änderungen sofort (Live-Aktualisierung).
5. Leere Warteschlange: Musik hört nach dem letzten Song auf, der Jam bleibt offen.
   Nach 3 Stunden ohne Musik und ohne Gastaktivität endet der Jam von selbst (Link ungültig).

## Aufbau

Der Jam gehört zu **Couchdeck**, nicht zu StackPilot. Damit funktioniert er überall, wo Couchdeck
am Fernseher läuft: auf dem heutigen Server, als Container auf dem HexOS-NAS (Host-Netz,
nach dem Muster der HexOS-Kodi-App) oder auf einem eigenen Mini-PC als Client. Keine festen
Pfade, Hostnamen oder Dienste eines bestimmten Rechners.

```
src/main/jam.js          Zustand: Warteschlange, Gäste, Sperren, Verlauf, Grenzen (reine Logik, testbar)
src/main/jam-server.js   HTTP-Dienst für Gäste: Seite, JSON-Aktionen, Live-Ereignisse (SSE), Cover
src/main/music-source.js Schnittstelle Musikquelle: suchen, Album/Künstler öffnen, Titel abspielbar machen
  └─ Jellyfin (über jellyfin.js), später Navidrome (Subsonic-Schnittstelle)
src/jam/                 Gastseite (HTML/CSS/JS, ohne fremde Dateien, für Mobilgeräte gebaut)
src/renderer/            Jam-Ansicht am Fernseher im Musikbereich
src/main/remote.js       neue Befehle für StackPilot: jam-start, jam-stop, jam-status, jam-block, jam-limit
```

- **Wiedergabe:** Der Jam besitzt die Warteschlange. `player.js` spielt jeweils nur den aktuellen
  Titel und fragt am Ende den Jam nach dem nächsten. Verschieben/Löschen ändert nur den Jam-Zustand.
- **Jede Aktion** trägt die Versionsnummer der Warteschlange, die der Gast gesehen hat. Passt sie nicht
  mehr (jemand anderes war schneller), bekommt der Gast den neuen Stand statt einer falschen Änderung.
  Aktionen beziehen sich auf Eintrags-IDs, nicht auf Positionen.
- **Fernstart aus Jellyfin** während eines Jams: Musik wird als Gastgeber angehängt; ein Film oder
  YouTube-Video pausiert den Jam (Hinweis am Fernseher), danach geht es mit dem Jam weiter.
- **Cover** laufen über Couchdeck (`/cover/<id>`, nur für IDs aus Suche/Warteschlange). Der
  Jellyfin-Zugang verlässt Couchdeck nie, Gäste bekommen keine Audio-Streams.
- **Wiedergaben** zählen beim angemeldeten Couchdeck-Jellyfin-Benutzer wie heute.

## Fernseher aus (umgesetzt in J2)

- Couchdeck sichert einen laufenden Jam laufend in `~/.config/couchdeck/jam-state.json` (Rechte 600):
  Link-Schlüssel, Gäste, Sperren, Warteschlange, laufender Song und Stelle (alle 10 s und bei jeder
  Änderung, zusätzlich beim Beenden in `before-quit`).
- Fernseher aus: Die Startschleife beendet die Oberfläche wie bisher nach 10 s. Liegt eine Sicherung
  mit `keepAlive` vor, startet sie `/opt/couchdeck/couchdeck-headless` – dasselbe Couchdeck ohne cage
  und ohne Fenster (`--ozone-platform=headless --headless-jam`, mpv ohne Videoausgang). Es setzt den
  Jam fort (gleicher Link, Song ab der gesicherten Stelle minus 2 s). Zustand für StackPilot: `jam`.
- Fernseher wieder an (zweimal hintereinander erkannt): Couchdeck ohne Bild endet, die Oberfläche
  startet und setzt den Jam fort. Die Lücke beträgt einige Sekunden plus die 10 s Wartezeit.
- Endet der Jam ohne Bild (Gastgeber, 3 h nichts los), beendet sich Couchdeck selbst.
- „Couchdeck ausschalten“ (Menü oder StackPilot) beendet auch den Jam.
- Stürzt Couchdeck ohne Bild dreimal kurz hintereinander ab, versucht die Schleife es erst nach dem
  nächsten Bildschirm wieder (Hinweis im Log).
- Neue Gäste kommen bei ausgeschaltetem Fernseher über den Link/QR-Code in StackPilot dazu.

## StackPilot (umgesetzt in J2)

- Couchdeck → Kachel „Musik-Jam“. Läuft Couchdeck, gehen die Befehle über den Steuerordner
  (`jam-start`, `jam-stop`, `jam-rotate`, `jam-action` mit skip/remove/block/unblock/limit/resume,
  `jam-libraries`); der Zustandsbericht `status.json` enthält Link, QR-Code, Warteschlange (max. 50),
  Gäste und Bibliotheken. StackPilot prüft und kürzt alles, bevor es angezeigt wird.
- Läuft Couchdeck nicht (Fernseher aus): „Jam starten“ legt den Merker `control/jam-start` ab und hebt
  ein bewusstes „Geschlossen“ auf; die Startschleife startet Couchdeck ohne Bild (bzw. die Oberfläche,
  wenn ein Bildschirm da ist), das den Merker übernimmt.

## Sicherheit

- Dienst lauscht **nur während eines Jams** (fester, einstellbarer Port), sonst ist er aus.
- Nur Anfragen aus lokalen Netzen der Geräteschnittstellen und dem Tailnet (100.64.0.0/10,
  fd7a:115c:a1e0::/48); alles andere wird abgelehnt. Kein Funnel, keine öffentliche Route.
- Link enthält einen zufälligen Jam-Schlüssel (128 Bit), neu bei jedem Jam bzw. „Neu starten“.
  Ohne gültigen Schlüssel: nur „Kein Jam aktiv“.
- Gast-Kennung als zufällige ID im Cookie (HttpOnly, SameSite=Strict). Sperren gilt für diese
  Kennung; wer sich mit neuem Browser wieder hineinmogelt, fliegt mit „Neu starten“ raus.
- Namen: höchstens 24 Zeichen, nur als Text angezeigt (nie als HTML).
- Grenzen je Gast: Suchen 4 je 2 s, Aktionen 30/min, höchstens 20 eigene Songs in der Warteschlange.
  Überspringen nennt den gemeinten Song – tippen zwei gleichzeitig, wird nur einmal übersprungen.
- Angehängt werden können nur Titel, die Couchdeck dem Gast zuvor als Suchergebnis gezeigt hat;
  Cover nur für solche Titel/Alben (keine Einsicht in andere Bibliotheken).
- Gastseite mit strenger Content-Security-Policy, Texte nur als Text; Aktionen nur als JSON aus
  derselben Herkunft, Cookie HttpOnly/SameSite=Strict; viele falsche Links von einer Adresse → Pause.
- Lautstärke: Gäste nur bis zur Grenze des Gastgebers (Vorgabe 70 %).
- Gastgeber-Freigabe der Musikbibliotheken: nur ausgewählte Jellyfin-Musikbibliotheken
  sind durchsuchbar (Hörbücher o. Ä. ausschließbar).
- Im Heimnetz ist die Seite unverschlüsselt (HTTP) – wer im selben WLAN mitliest, sieht den Link.
  Für einen Musik-Jam vertretbar; über das Tailnet ist die Verbindung ohnehin verschlüsselt.

## Stufen

- **J1 – Jam am Fernseher:** jam.js, Gastserver, Gastseite, Jellyfin-Quelle, Jam-Ansicht und
  Controller-Bedienung am TV (Gastgeber: A = jetzt spielen, X = löschen, Y = Gast sperren,
  LT/RT = verschieben – LB/RB bleiben Bereichswechsel). Fernseher muss an sein. **Erledigt.**
- **J2 – Weiterlaufen und StackPilot:** Jam läuft bei ausgeschaltetem Fernseher weiter; auf der
  StackPilot-Couchdeck-Seite Jam starten/beenden, Link und QR anzeigen, Gäste sperren,
  Lautstärkegrenze und Bibliotheken einstellen. **Erledigt.**
- **J3 – Navidrome:** zweite Musikquelle, sobald Navidrome läuft (mit dem HexOS-Umzug);
  Quelle in den Couchdeck-Einstellungen wählbar.

Voraussetzung für echte Nutzung: Musik in Jellyfin. Auf dem heutigen Server ist die
Musikbibliothek noch leer, die Lieder kommen mit dem NAS-Umzug.

## Umsetzung J1

- Code: `src/main/jam.js`, `jam-server.js`, `jam-host.js`, `music-source.js`, Gastseite `src/jam/`,
  TV-Ansicht `jamScreen()` in `src/renderer/app-musik.js`, Einstellungen `jam.port` (8765),
  `jam.volumeLimit` (70), `jam.libraries` (leer = alle Musikbibliotheken) in `config.json`.
- QR-Code über `qrencode` (installiert `deploy/install.sh` schon); fehlt es, steht die Adresse da.
- Nebenbei behoben (`player.js`): Das `end-file` der ersetzten Datei stoppte die neue Wiedergabe
  (Überspringen, vermutlich auch „nächste Folge“ per RB). Zuordnung jetzt über mpvs Eintragsnummer.
- Bekannt/offen: Musik vom Fernseher selbst (Album am TV abspielen) unterbricht den Jam, statt
  angehängt zu werden; das HTTP im WLAN ist unverschlüsselt (siehe oben).

## Prüfung

- Unit-Tests für jam.js (Reihenfolge, Verschieben, Löschen/Rückgängig, Überspringen, Sperren,
  Grenzen, gleichzeitige Änderungen) und den Gastserver (Schlüssel, Netzfilter, Cookies).
- In der Test-VM: Jellyfin mit erzeugten Testtiteln (synthetische Töne mit Tags), mpv ohne
  Tonausgabe (`--ao=null`), mehrere Gäste gleichzeitig per Browser-Automatik:
  `scripts/testvm/couchdeck-jam-fixture.mjs setup|cleanup <ordner>` und
  `scripts/testvm/couchdeck-jam-check.cjs` (15 Schritte inkl. TV-Ansicht mit `dev/mock.js`).
  Ohne StackPilot (test-ubuntu): `scripts/testvm/couchdeck-fixture-standalone.mjs` mit eigenem
  Test-Jellyfin, ganze Containerrunde über `scripts/testvm/couchdeck-check-test-ubuntu.sh`
  (siehe `deploy/truenas/README.md`).
- J2: `scripts/testvm/couchdeck-jam-loop-check.sh` (Startschleife mit Attrappen für Bildschirm,
  cage und Couchdeck; 20 Fälle) und `scripts/testvm/couchdeck-jam-headless-check.cjs` (echtes
  Electron ohne Bild, echtes Jellyfin, mpv ohne Ton: Start über den Merker, Sichern beim Beenden,
  Fortsetzen mit gleichem Link/Gast/Song, Beenden über den Steuerordner).
- Am echten Fernseher noch offen: Ob der Fernseher im Standby den Anschluss als „getrennt“ meldet
  (sonst bleibt einfach die Oberfläche aktiv), PipeWire/AirPlay ohne Bild, Lücke beim Wechsel.
- **Nie Ausgabe auf den echten WiiM** in Tests. Abnahme am Fernseher mit Max; ein Ton über den
  WiiM nur, wenn Max dabei ist und zustimmt.
