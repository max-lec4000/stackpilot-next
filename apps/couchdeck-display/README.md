# Couchdeck-Display

Kleine Medienkontrolle für Couchdeck auf dem „Cheap Yellow Display“ (ESP32-2432S028R, Variante mit 2 USB-Anschlüssen):
Nur Medien steuern: Läuft gerade (Musik und Video, Herz), Genre-Mixe (Tagesmixe und feste Genre-Mixe), Lautstärke;
Uhr, wenn nichts läuft (Tippen öffnet die Mixe).
Spricht die Schnittstelle der Weboberfläche (`/api/state`, `/api/cmd`, `/cover`); Mixe und Herz brauchen Couchdeck ≥ 0.28
(`display-mixes`, `like`). Ältere Couchdeck-Versionen: nur Tagesmixe, kein Herz.

- `firmware/` – PlatformIO-Projekt (Arduino, LVGL 8.3, TFT_eSPI, XPT2046, ArduinoJson, TJpg_Decoder, WiFiManager).
  Schriften mit Umlauten: `tools/fonts.sh` (lv_font_conv, Montserrat + LVGL-Symbole).
- `probe/` – Testprogramm: Bildschirm, Farben, Touch-Rohwerte.

## Einrichten

1. Erstes Aufspielen per USB (esptool), danach Updates über WLAN (ArduinoOTA, Rechnername `couchdeck-display`).
   Das Update-Passwort kommt beim Bauen aus der Umgebungsvariable `CYD_OTA_PASS`; ohne sie gibt es kein Update über WLAN.
2. Ohne gespeichertes WLAN öffnet das Display das WLAN „Couchdeck-Display“ (Passwort und QR-Code stehen am Display).
   Dort Heim-WLAN wählen und die Couchdeck-Adresse eintragen (IP:Port der Weboberfläche, Port 8766).
3. Verlangt Couchdeck Koppeln, fragt das Display nach dem 6-stelligen Code (am Fernseher: Menü → Mobilgeräte →
   Weboberfläche → Gerät koppeln).

Einstellungen: lange auf die obere Leiste drücken (Helligkeit, Neu koppeln, WLAN neu einrichten, Version/IP).
Nach 30 s ohne Berührung dunkelt das Display ab, nach 2 min geht es aus; die erste Berührung weckt nur.
