# YouTube vom Mobilgerät streamen

Im selben WLAN in der YouTube-App (oder YouTube im Chrome/Edge am Rechner) auf „Streamen“ tippen und **Couchdeck**
wählen – wie bei einem Smart-TV. Couchdeck spielt das Video mit dem eigenen Player (SponsorBlock, Bot-Ausweg,
Lautstärke wie gewohnt); das Mobilgerät bleibt Fernbedienung (Pause, Springen, Lautstärke, Warteschlange). Wer gerade am
Mobilgerät bei 3:20 war, sieht am TV ab 3:20 weiter.

- **Keine YouTube-Vorschläge:** Autoplay ist aus, „Als Nächstes“ kommt nur aus der Warteschlange am Mobilgerät.
- **Musik-Jam hat Vorrang:** Läuft ein Jam, lehnt Couchdeck das Streamen mit Hinweis ab.
- **Mit TV-Code verbinden** (Menü → „📱 YouTube vom Mobilgerät streamen“): Rückfall, falls das Mobilgerät Couchdeck nicht findet.
- Ein/Aus im selben Menü (`config.json` → `cast.enabled`), Name und Port: `cast.name` (Standard „Couchdeck“),
  `cast.port` (Standard 8099).

## Technik
- Bibliothek [yt-cast-receiver](https://github.com/patrickkfkan/yt-cast-receiver) 2.1.0 (MIT; auch Grundlage des
  YouTube-Cast-Plugins von Volumio): DIAL (so finden Mobilgeräte Fernseher) + YouTubes „Lounge“-Protokoll. Eigene
  Warteschlange statt `DefaultPlaylistRequestHandler` (der fragt YouTube nach „Als Nächstes“). DIAL/SSDP-Teil:
  peer-dial/peer-ssdp (LGPL-3.0).
- Netz: UDP 1900 (SSDP, Multicast) und TCP 8099 (DIAL), gebunden an die Heimnetz-Adresse – nicht im Tailnet.
  Couchdeck hält wie jeder Smart-TV eine Verbindung zu YouTubes Lounge-Dienst offen, solange Streamen an ist.
- Code: `src/main/cast.js`; Abhängigkeiten kommen im NAS-Abbild per `npm ci` aus `package-lock.json`.
  `deploy/patch-cast.js` korrigiert sie danach an zwei Stellen: Anmeldung mit `screenIdSecret` (seit Mitte Dezember 2026
  Pflicht, Vorlage: [Pull Request 12](https://github.com/patrickkfkan/yt-cast-receiver/pull/12)) und keine endlose
  Neuanmeldung nach einem Fehler. Passt eine Stelle nicht, bricht der Bau ab. Erscheint eine neue Version der Bibliothek
  mit beidem, kann das Skript weg.
- Scheitert die Anmeldung, versucht es Couchdeck nach 1, 5, 30 und 120 Minuten erneut, danach alle 6 Stunden.
  Fehlt die Bibliothek (z. B. alte Installation ohne `node_modules`), bleibt Streamen einfach aus.
