// Netz-Aufgabe: fragt Couchdeck ab (/api/state), schickt Befehle, lädt Cover und die Musik-Schnellwahl.
// Läuft auf Kern 0; die Oberfläche (Kern 1) bleibt dadurch auch bei langsamen Antworten bedienbar.
#include <WiFi.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <TJpg_Decoder.h>
#include <deque>
#include "shared.h"

Shared S;

namespace {
struct Pending { Job kind; String body; };
std::deque<Pending> jobs;
SemaphoreHandle_t jobLock;
String host, key;  // Couchdeck-Adresse „ip:port“, Geräteschlüssel (Cookie)
volatile bool fast = true;
volatile bool paused = false;
String lastCover;
uint8_t *jpg = nullptr;
const size_t JPG_MAX = 48 * 1024;
uint16_t *decoded;
int offX = 0, offY = 0;
int fails = 0;

String url(const char *path) { return "http://" + host + path; }

void toast(const String &t) { Lock l; S.toast = t; S.toastSeq++; }

/** Anfrage mit Cookie; gibt den HTTP-Status zurück (≤ 0 = keine Verbindung). */
WiFiClient client;  // eine Verbindung für alle Anfragen; muss leben, bis die Antwort gelesen ist (nur die Netz-Aufgabe nutzt sie)

int request(HTTPClient &http, const char *method, const char *path, const String &body = "") {
  http.useHTTP10(true);  // sonst antwortet Couchdeck „chunked“ und der JSON-Leser sähe die Stückmarken
  http.setConnectTimeout(2500);
  http.setTimeout(4000);
  if (!http.begin(client, url(path))) return -1;
  static const char *keep[] = {"Set-Cookie", "Content-Type"};
  http.collectHeaders(keep, 2);
  if (key.length()) http.addHeader("Cookie", "cdweb=" + key);
  int code;
  if (!strcmp(method, "POST")) {
    http.addHeader("Content-Type", "application/json");
    code = http.POST(body);
  } else {
    code = http.GET();
  }
  return code;
}

/** Fehlermeldung aus einer JSON-Antwort von Couchdeck holen. */
String errorOf(const String &payload, const char *fallback) {
  JsonDocument d;
  if (deserializeJson(d, payload) == DeserializationError::Ok && d["error"].is<const char *>()) return d["error"].as<String>();
  return fallback;
}

void post(const char *path, const String &body) {
  HTTPClient http;
  int code = request(http, "POST", path, body);
  if (code == 403) { Lock l; S.needPair = !S.paired; }
  if (code <= 0) toast("Couchdeck nicht erreichbar");
  else if (code != 200) toast(errorOf(http.getString(), "Ging nicht"));
  else {
    JsonDocument d;
    if (deserializeJson(d, http.getString()) == DeserializationError::Ok && d["data"]["note"].is<const char *>()) toast(d["data"]["note"].as<String>());
  }
  http.end();
}

bool jpgOut(int16_t x, int16_t y, uint16_t w, uint16_t h, uint16_t *bmp) {
  for (int r = 0; r < h; r++) {
    int yy = y + r + offY;
    if (yy < 0 || yy >= 96) continue;
    for (int c = 0; c < w; c++) {
      int xx = x + c + offX;
      if (xx >= 0 && xx < 96) decoded[yy * 96 + xx] = bmp[r * w + c];
    }
  }
  return true;
}

/** Cover holen und auf 96 × 96 bringen; nur JPEG (PNG/WebP → Platzhalter). */
void loadCover(const String &ref) {
  bool ok = false;
  if (ref.length()) {
    HTTPClient http;
    String path = "/cover?ref=" + ref + "&s=96";
    int code = request(http, "GET", path.c_str());
    int len = http.getSize();
    if (code == 200 && http.header("Content-Type").startsWith("image/jpeg") && len > 0 && (size_t)len <= JPG_MAX) {
      WiFiClient *st = http.getStreamPtr();
      int got = 0; uint32_t until = millis() + 5000;
      while (got < len && millis() < until) {
        int n = st->readBytes(jpg + got, len - got);
        if (n <= 0) delay(5); else got += n;
      }
      if (got == len) {
        uint16_t w = 0, h = 0;
        TJpgDec.getJpgSize(&w, &h, jpg, len);
        uint8_t scale = 1;
        while (scale < 8 && (w / scale > 96 || h / scale > 96)) scale *= 2;
        TJpgDec.setJpgScale(scale);
        for (int i = 0; i < 96 * 96; i++) decoded[i] = 0x18E3;  // Dunkelgrau
        offX = (96 - (int)(w / scale)) / 2; offY = (96 - (int)(h / scale)) / 2;
        ok = TJpgDec.drawJpg(0, 0, jpg, len) == JDR_OK;
      }
    }
    http.end();
  }
  Lock l;
  S.coverOk = ok;
  if (ok) memcpy(S.coverPix, decoded, 96 * 96 * 2);
  S.coverSeq++;
}

void pollState() {
  HTTPClient http;
  int code = request(http, "GET", "/api/state");
  if (code != 200) {
    http.end();
    if (++fails >= 3) { Lock l; S.connected = false; if (code == 403) S.needPair = true; }
    return;
  }
  fails = 0;
  JsonDocument filter;
  JsonObject f = filter["state"].to<JsonObject>();
  for (const char *k : {"music", "title", "artist", "paused", "pos", "duration", "cover", "skip", "nextEp", "source", "liked"}) f["now"][k] = true;
  f["queue"]["index"] = true; f["queue"]["count"] = true;
  f["volume"]["volume"] = true; f["volume"]["mute"] = true;
  JsonDocument d;
  DeserializationError e = deserializeJson(d, http.getStream(), DeserializationOption::Filter(filter));
  http.end();
  if (e) return;
  JsonObject st = d["state"];
  NowState n;
  JsonObject now = st["now"];
  if (!now.isNull()) {
    n.active = true;
    n.music = now["music"] | false;
    n.paused = now["paused"] | false;
    n.title = now["title"] | "";
    n.artist = now["artist"] | "";
    n.source = now["source"] | "";
    n.cover = now["cover"] | "";
    n.skip = now["skip"] | "";
    n.nextEp = now["nextEp"] | false;
    n.pos = now["pos"] | 0.0f;
    n.duration = now["duration"] | 0;
    n.liked = now["liked"].is<bool>() ? (now["liked"].as<bool>() ? 1 : 0) : -1;
  }
  String cover = n.cover;
  {
    Lock l;
    S.connected = true;
    S.needPair = false;
    S.now = n;
    S.volume = st["volume"]["volume"].isNull() ? -1 : st["volume"]["volume"].as<int>();
    S.mute = st["volume"]["mute"] | false;
    S.qIndex = st["queue"]["index"] | -1;
    S.qCount = st["queue"]["count"] | 0;
    S.stateAt = millis();
    S.stateSeq++;
  }
  if (cover != lastCover) { lastCover = cover; loadCover(cover); }
}

/** Mixe fürs Display: Tagesmixe und Genre-Mixe (Couchdeck ≥ 0.28). Ältere Couchdeck-Versionen: Tagesmixe aus music-home. */
void loadMusic() {
  std::vector<MusicItem> list;
  String err;
  HTTPClient http;
  int code = request(http, "POST", "/api/cmd", "{\"name\":\"display-mixes\"}");
  if (code == 200) {
    JsonDocument d;
    if (!deserializeJson(d, http.getStream()))
      for (JsonObject it : d["data"]["mixes"].as<JsonArray>())
        list.push_back({it["name"] | "", it["group"] | "", it["type"] | "", it["kind"] | "", it["id"] | "", ""});
    else err = "Antwort nicht lesbar";
    http.end();
  } else if (code == 400) {
    http.end();
    code = request(http, "POST", "/api/cmd", "{\"name\":\"music-home\"}");
    JsonDocument filter;
    for (const char *k : {"title", "type", "kind", "id"}) filter["data"]["daily"][0][k] = true;
    JsonDocument d;
    if (code == 200 && !deserializeJson(d, http.getStream(), DeserializationOption::Filter(filter)))
      for (JsonObject it : d["data"]["daily"].as<JsonArray>()) {
        String t = it["title"] | "";
        int dot = t.indexOf("\xC2\xB7");  // „Tagesmix 2 · Rock“ → „Rock“
        list.push_back({dot >= 0 ? t.substring(dot + 2) : t, "daily", it["type"] | "", it["kind"] | "", it["id"] | "", ""});
      }
    else err = "Mixe nicht verfügbar";
    http.end();
  } else {
    err = code <= 0 ? "Couchdeck nicht erreichbar" : errorOf(http.getString(), "Mixe nicht verfügbar");
    http.end();
  }
  for (auto &m : list) m.title.trim();
  Lock l;
  S.music = list;
  S.musicError = list.empty() && !err.length() ? String("Noch keine Mixe – am Fernseher unter Musik anlegen.") : err;
  S.musicSeq++;
}

void pair(const String &code) {
  HTTPClient http;
  int st = request(http, "POST", "/api/pair", "{\"code\":\"" + code + "\",\"name\":\"Couchdeck-Display\"}");
  String cookie = http.header("Set-Cookie");
  String msg = st == 200 ? "Gekoppelt" : st <= 0 ? "Couchdeck nicht erreichbar" : errorOf(http.getString(), "Koppeln ging nicht");
  http.end();
  bool ok = false;
  if (st == 200 && cookie.startsWith("cdweb=")) {
    int end = cookie.indexOf(';');
    String k = cookie.substring(6, end < 0 ? cookie.length() : end);
    if (k.length()) {
      key = k;
      Preferences p; p.begin("cd", false); p.putString("key", key); p.end();
      ok = true;
    }
  }
  Lock l;
  S.pairOk = ok;
  S.paired = S.paired || ok;
  S.pairMsg = ok ? "Gekoppelt" : msg;
  S.pairSeq++;
}

void loadMe() {
  HTTPClient http;
  int code = request(http, "GET", "/api/me");
  if (code == 200) {
    JsonDocument d;
    if (!deserializeJson(d, http.getString())) {
      String r;
      for (JsonVariant v : d["rights"].as<JsonArray>()) { if (r.length()) r += ","; r += v.as<String>(); }
      bool paired = d["paired"] | false;
      Lock l;
      S.rights = r;
      S.paired = paired;
      S.connected = true;
    }
  }
  http.end();
  Lock l; S.pairSeq++;  // Oberfläche entscheidet neu (koppeln nötig?)
}

void task(void *) {
  uint32_t next = 0;
  for (;;) {
    bool wifi = WiFi.status() == WL_CONNECTED;
    { Lock l; S.wifi = wifi; }
    if (!wifi || !host.length() || paused) { delay(200); continue; }
    Pending job; bool have = false;
    xSemaphoreTake(jobLock, portMAX_DELAY);
    if (!jobs.empty()) { job = jobs.front(); jobs.pop_front(); have = true; }
    xSemaphoreGive(jobLock);
    if (have) {
      switch (job.kind) {
        case Job::Cmd: post("/api/cmd", job.body); next = millis() + 150; break;
        case Job::Input: post("/api/input", job.body); break;
        case Job::Music: loadMusic(); break;
        case Job::Pair: pair(job.body); break;
        case Job::Me: loadMe(); break;
      }
      continue;
    }
    if ((int32_t)(millis() - next) >= 0) {
      pollState();
      next = millis() + (fast ? 1000 : 6000);
    }
    delay(20);
  }
}
}  // namespace

void netStart(const String &h, const String &k) {
  host = h; key = k;
  S.paired = key.length() > 0;
  jpg = (uint8_t *)malloc(JPG_MAX);
  decoded = (uint16_t *)malloc(96 * 96 * 2);
  S.coverPix = (uint16_t *)malloc(96 * 96 * 2);
  TJpgDec.setSwapBytes(false);
  TJpgDec.setCallback(jpgOut);
  jobLock = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(task, "net", 12288, nullptr, 1, nullptr, 0);
}

void netSetHost(const String &h) { host = h; }
String netHost() { return host; }
void netSetFast(bool f) { fast = f; }
void netPause(bool on) { paused = on; }

void netJob(Job kind, const String &body) {
  xSemaphoreTake(jobLock, portMAX_DELAY);
  if (jobs.size() < 12) jobs.push_back({kind, body});
  xSemaphoreGive(jobLock);
}

static String esc(const String &s) {
  String o;
  for (char c : s) { if (c == '"' || c == '\\') o += '\\'; if ((uint8_t)c >= 0x20) o += c; }
  return o;
}

void cmdControl(const char *cmd, const char *target) {
  String t = target ? String(",\"target\":\"") + target + "\"" : "";
  netJob(Job::Cmd, String("{\"name\":\"control\",\"arg\":{\"cmd\":\"") + cmd + "\"" + t + "}}");
}
void cmdSeekBy(int s) { netJob(Job::Cmd, String("{\"name\":\"seek\",\"arg\":{\"by\":") + s + "}}"); }
void cmdVolume(int v) { netJob(Job::Cmd, String("{\"name\":\"volume\",\"arg\":") + constrain(v, 0, 100) + "}"); }
void cmdMute() { netJob(Job::Cmd, "{\"name\":\"mute\"}"); }
void cmdInput(const char *a) { netJob(Job::Input, String("{\"action\":\"") + a + "\"}"); }
void cmdFilm(const char *what) { netJob(Job::Cmd, String("{\"name\":\"film-act\",\"arg\":{\"") + what + "\":true}}"); }
void cmdLike(bool on) { netJob(Job::Cmd, String("{\"name\":\"like\",\"arg\":{\"on\":") + (on ? "true" : "false") + "}}"); }
void cmdPlay(const MusicItem &it) {
  netJob(Job::Cmd, "{\"name\":\"browse-act\",\"arg\":{\"type\":\"" + esc(it.type) + "\",\"kind\":\"" + esc(it.kind) + "\",\"id\":\"" + esc(it.id) + "\",\"action\":\"play\"}}");
}
