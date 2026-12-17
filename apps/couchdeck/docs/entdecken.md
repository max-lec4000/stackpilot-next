# Entdecken (YouTube)

Ein Feed mit interessanten, unterschiedlichen Videos, auf die man selbst kaum gekommen wäre – **ohne YouTubes
Empfehlungen** (keine Startseite, keine ähnlichen Videos, kein Watch-Next, keine Mixe, keine Trends). YouTube wird
nur zum Suchen, zum Lesen bewusst ausgewählter Playlists, für Metadaten (oEmbed) und zum Abspielen genutzt.
Grundlage: `DISCOVERY_FEED_CODEX.md` (Phase A).

## Bedienung
- YouTube → **🧭 Entdecken** (auch als Reihe auf der YouTube-Startseite).
- Filter: Alles · Gerade im Gespräch · Technik · Wissenschaft · Natur & Doku · Geschichte · Kunst & Kultur ·
  Gesellschaft · Video-Essays · Deutscher Sprachraum.
- Jede Karte sagt, woher sie kommt („Hacker News · 420 Punkte“, „Kuratiert · The Kid Should See This“,
  „Neues Thema: Mykologie“, „Wenig beachtet · …“).
- **Y** auf einer Karte (oder X → Info): 👍 Mehr davon · 👎 Weniger davon · ✕ Nicht interessiert · ⊘ Kanal ausblenden.
- **↻ Neue Vorschläge** (auch auf der YouTube-Startseite) mischt neu (zuletzt Gezeigtes wird zurückgestellt), **↺ Zurücksetzen** vergisst alle
  Rückmeldungen, **⊘ Ausgeblendete Kanäle** zeigt sie wieder.

## Quellen
| Quelle | Art | Zugriff | Abfrage |
|---|---|---|---|
| Hacker News | Community (Punkte) | öffentliche Algolia-API, ohne Schlüssel | alle 6 h, abwechselnd frisch (30 Tage) / Archiv |
| The Kid Should See This | redaktionell kuratiert (~7 000 Beiträge) | öffentliche WordPress-API | alle 12 h, abwechselnd neueste / zufällige Archivseite |
| Reddit | Community | RSS ohne Anmeldung – **derzeit gesperrt (403/429)**, daher Standard aus | alle 12 h, eine Community je Abruf |
| Playlists | von Menschen gepflegt (Museen, Unis, Archive) | vorhandener Playlist-Abruf (yt-dlp) | eine Playlist je Tag; Mixe/automatische Listen abgelehnt |
| Themensuche | Themenpool (~230 Themen, de/en) | vorhandene YouTube-Suche | alle 6 h höchstens 3 Suchen; Treffer zufällig gewählt und selbst bewertet |

Gesperrte oder ausgefallene Quellen pausieren (403/429: 1 Tag, YouTube-Sperre: 12 h) und blockieren die anderen nicht.
Titel kommen aus der Quelle; Kanalname und Verfügbarkeit gezeigter Videos über YouTubes oEmbed (höchstens 30 je
Stunde, 7 Tage gültig). Für die Bewertung wird nichts heruntergeladen.

## Auswahl
- Mischung je 40 Plätze: Community 30 %, Themen 25 %, Kuratiert 20 %, Wenig beachtet 15 %, unabhängige neue Themen 10 %.
  Fehlende Gruppen werden mit den besten übrigen aufgefüllt; lieber kürzer als mit Doppelten.
- Bewertung (0..1, fehlende Teile werden ausgelassen): 0,30 Qualitätssignal der Quelle · 0,15 Interesse (Rückmeldungen)
  · 0,20 Neuheit · 0,15 Long-Tail · 0,10 frisch/zeitlos · 0,10 Zufall (je Mischung fest).
- Gesehenes, „Nicht interessiert“, ausgeblendete Kanäle und gelöschte Videos fallen heraus; höchstens 1 Video je Kanal,
  3 je Thema, eine Kategorie höchstens 40 % von „Alles“.
- „Gerade im Gespräch“: Community-Funde der letzten 3 Wochen nach der Hacker-News-Formel (Punkte / (Alter + 2 h)^1,8).
- „Deutscher Sprachraum“: deutschsprachige Themensuchen und deutschsprachige Titel (Näherung – das Herkunftsland eines
  Kanals kennt nur YouTube).
- Rückmeldungen wirken maßvoll (±0,25, begrenzt auf ±1) und klingen ab (Halbwertszeit 3 Wochen); 10 % des Feeds
  bleiben immer unabhängig davon.

## Einstellungen (`config.json` → `discovery`)
```json
"discovery": {
  "sources": { "hn": true, "tksst": true, "reddit": false, "playlists": true, "topics": true },
  "playlists": [{ "url": "https://www.youtube.com/playlist?list=PL…", "title": "Museum …", "category": "culture" }],
  "reddit": ["Documentaries", "lectures"],
  "languages": ["de", "en"],
  "searchesPerRefresh": 3, "oembedPerHour": 30, "size": 40
}
```
Kategorien: `tech`, `science`, `nature`, `history`, `culture`, `society`, `essays`.

## Erweitern
- **Neue Themen:** `src/main/discovery-topics.js` (`[englisch, deutsch]` je Kategorie).
- **Neue Quelle:** in `src/main/discovery.js` unter `SOURCES` ein Objekt `{ ttl, async fetch(ctx) }`, das Kandidaten
  `{ id, title, …, source: { type, name, label, group, quality, date, category } }` liefert. Ranking und Mischung
  bleiben unverändert.
- **Gewichte/Quoten:** `WEIGHTS` und `QUOTAS` in `discovery.js`.
- Phase B (lokale Embeddings, Co-Occurrence aus Sammlungen, Bandits) ist bewusst nicht gebaut; die Bewertung
  (`scoreVideo`) ist die Stelle dafür.

Daten: `discovery.json` im Couchdeck-Konfigordner (0600) – Vorrat, Herkunft, Rückmeldungen; nichts davon verlässt das Gerät.
