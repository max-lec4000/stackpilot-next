// Couchdeck-Display – Medienkontrolle für Couchdeck auf dem „Cheap Yellow Display“ (ESP32-2432S028R).
// Hardware: ILI9341 (Farben invertiert, Variante mit 2 USB), XPT2046-Touch an eigenem SPI, Hintergrundlicht an GPIO 21.
// Ablauf: WLAN (sonst Einrichtungs-WLAN mit Portal) → Couchdeck-Adresse → Netz-Aufgabe startet → Bedienung.
#include <Arduino.h>
#include <SPI.h>
#include <WiFi.h>
#include <WiFiManager.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include <TFT_eSPI.h>
#include <XPT2046_Touchscreen.h>
#include <lvgl.h>
#include "shared.h"
#include "ui.h"

namespace {
TFT_eSPI tft;
SPIClass touchSpi(VSPI);
XPT2046_Touchscreen ts(33, 36);
lv_disp_draw_buf_t drawBuf;
lv_color_t buf[320 * 24];
Preferences prefs;
WiFiManager wm;
WiFiManagerParameter *hostParam;
char apPass[12];
String host;
int bright = 80;
int blNow = -1;
bool netUp = false, portal = false, swallow = false;
const char *AP = "Couchdeck-Display";

// Touch-Rohwerte → Bildpunkte (am Gerät gemessen: Punkte liegen unter dem Finger, am Rand ~2 mm daneben)
const int X0 = 200, X1 = 3900, Y0 = 240, Y1 = 3800;

void flush(lv_disp_drv_t *d, const lv_area_t *a, lv_color_t *c) {
  uint32_t w = a->x2 - a->x1 + 1, h = a->y2 - a->y1 + 1;
  tft.startWrite();
  tft.setAddrWindow(a->x1, a->y1, w, h);
  tft.pushColors((uint16_t *)&c->full, w * h, true);
  tft.endWrite();
  lv_disp_flush_ready(d);
}

void backlight(int pct) {
  if (pct == blNow) return;
  blNow = pct;
  ledcWrite(0, pct <= 0 ? 0 : map(pct, 1, 100, 8, 255));
}

void readTouch(lv_indev_drv_t *, lv_indev_data_t *data) {
  static int lastX = 0, lastY = 0;
  bool down = ts.touched();
  if (down) {
    TS_Point p = ts.getPoint();
    if (p.z < 350) down = false;
    else {
      lastX = constrain(map(p.x, X0, X1, 0, 319), 0, 319);
      lastY = constrain(map(p.y, Y0, Y1, 0, 239), 0, 239);
    }
  }
  // Abgedunkelt oder aus: die erste Berührung weckt nur und löst nichts aus
  bool asleep = lv_disp_get_inactive_time(nullptr) > 30000;
  if (down && asleep) { swallow = true; lv_disp_trig_activity(nullptr); }
  if (!down) swallow = false;
  data->point.x = lastX; data->point.y = lastY;
  data->state = down && !swallow ? LV_INDEV_STATE_PR : LV_INDEV_STATE_REL;
}

String normHost(String h) {
  h.trim();
  if (h.startsWith("http://")) h = h.substring(7);
  while (h.endsWith("/")) h.remove(h.length() - 1);
  if (h.length() && h.indexOf(':') < 0) h += ":8766";
  return h;
}

void saveParams() {
  String h = normHost(hostParam->getValue());
  if (!h.length()) return;
  host = h;
  prefs.putString("host", host);
}

void startOta() {
  if (!strlen(CD_OTA_PASS)) return;  // ohne Passwort beim Bauen kein Update über WLAN
  ArduinoOTA.setHostname("couchdeck-display");
  ArduinoOTA.setPassword(CD_OTA_PASS);
  ArduinoOTA.onStart([]() {
    netPause(true);
    Serial.println("OTA: Start");
    backlight(100);
    tft.fillScreen(TFT_BLACK);
    tft.setTextColor(TFT_WHITE, TFT_BLACK);
    tft.drawString("Update wird eingespielt ...", 20, 100, 2);
  });
  ArduinoOTA.onProgress([](unsigned int done, unsigned int total) { tft.fillRect(20, 130, (int)(280.0 * done / total), 8, 0x7F16); });
  ArduinoOTA.onError([](ota_error_t e) {
    Serial.printf("OTA: Fehler %u\n", e);
    netPause(false);
    tft.fillScreen(TFT_BLACK);
    tft.drawString("Update fehlgeschlagen", 20, 100, 2);
    delay(1500);
    ESP.restart();  // sauber neu aufbauen (die Oberfläche wurde überschrieben)
  });
  ArduinoOTA.onEnd([]() { Serial.println("OTA: fertig"); });
  ArduinoOTA.begin();
}

void goOnline() {
  netUp = true;
  configTzTime("CET-1CEST,M3.5.0,M10.5.0/3", "pool.ntp.org", "time.cloudflare.com");
  netStart(host, prefs.getString("key", ""));
  netJob(Job::Me);
  startOta();
  uiShowMain();
}
}  // namespace

// Für die Oberfläche
int brightness() { return bright; }
void setBrightness(int pct) { bright = constrain(pct, 10, 100); prefs.putInt("bright", bright); blNow = -1; }
void forgetPairing() { prefs.remove("key"); }
void resetWifi() { wm.resetSettings(); prefs.remove("host"); delay(300); ESP.restart(); }
String deviceIp() { return WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("–"); }

void setup() {
  Serial.begin(115200);
  S.m = xSemaphoreCreateMutex();
  for (int pin : {4, 16, 17}) { pinMode(pin, OUTPUT); digitalWrite(pin, HIGH); }  // RGB-LED aus (aktiv LOW)
  prefs.begin("cd", false);
  host = prefs.getString("host", "");
  bright = prefs.getInt("bright", 80);
  String pass = prefs.getString("appass", "");
  if (pass.length() != 8) {
    pass = "";
    for (int i = 0; i < 8; i++) pass += char('0' + esp_random() % 10);
    prefs.putString("appass", pass);
  }
  strncpy(apPass, pass.c_str(), sizeof apPass);

  tft.init();
  tft.setRotation(1);
  tft.fillScreen(TFT_BLACK);
  ledcSetup(0, 5000, 8);
  ledcAttachPin(TFT_BL, 0);
  backlight(bright);
  touchSpi.begin(25, 39, 32, 33);
  ts.begin(touchSpi);
  ts.setRotation(1);

  lv_init();
  lv_disp_draw_buf_init(&drawBuf, buf, nullptr, 320 * 24);
  static lv_disp_drv_t dd;
  lv_disp_drv_init(&dd);
  dd.hor_res = 320; dd.ver_res = 240; dd.flush_cb = flush; dd.draw_buf = &drawBuf;
  lv_disp_drv_register(&dd);
  static lv_indev_drv_t id;
  lv_indev_drv_init(&id);
  id.type = LV_INDEV_TYPE_POINTER; id.read_cb = readTouch;
  id.long_press_time = 500; id.long_press_repeat_time = 220;  // − / + gedrückt halten: etwa 4 Schritte je Sekunde
  lv_indev_drv_register(&id);
  uiInit();
  lv_timer_handler();

  WiFi.mode(WIFI_STA);
  hostParam = new WiFiManagerParameter("host", "Couchdeck-Adresse (IP:Port, z. B. 10.0.0.20:8766)", host.c_str(), 64);
  wm.addParameter(hostParam);
  wm.setTitle("Couchdeck-Display");
  static std::vector<const char *> menu = {"wifi", "exit"};
  wm.setMenu(menu);
  wm.setSaveConfigCallback(saveParams);
  wm.setSaveParamsCallback(saveParams);
  wm.setConfigPortalBlocking(false);
  wm.setConnectTimeout(20);
  wm.setAPCallback([](WiFiManager *) { portal = true; uiShowSetup(AP, apPass); });
  bool ok = wm.autoConnect(AP, apPass);
  if (ok && !host.length()) { portal = true; wm.startConfigPortal(AP, apPass); uiShowSetup(AP, apPass); }
  else if (ok) goOnline();
}

void loop() {
  if (portal) {
    wm.process();
    if (WiFi.status() == WL_CONNECTED && host.length() && !netUp) { portal = false; wm.stopConfigPortal(); goOnline(); }
  } else if (netUp) {
    ArduinoOTA.handle();
  }
  // Helligkeit: nach 30 s abdunkeln, nach 2 min aus; dann auch seltener bei Couchdeck nachfragen
  uint32_t idle = lv_disp_get_inactive_time(nullptr);
  if (portal) backlight(bright);
  else backlight(idle > 120000 ? 0 : idle > 30000 ? max(5, bright / 5) : bright);
  netSetFast(idle < 120000);
  uiTick();
  lv_timer_handler();
  delay(8);
}
