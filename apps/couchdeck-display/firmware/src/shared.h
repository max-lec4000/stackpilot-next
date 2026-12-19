// Gemeinsamer Zustand zwischen Netz-Aufgabe (Kern 0) und Oberfläche (Kern 1).
// Nur unter dem Mutex lesen/schreiben; die Oberfläche fragt die Zähler (…Seq) ab und baut dann neu.
#pragma once
#include <Arduino.h>
#include <vector>

struct NowState {
  bool active = false;
  bool music = false;
  bool paused = false;
  String title, artist, source, cover, skip;
  float pos = 0;
  int duration = 0;
  bool nextEp = false;
  int liked = -1;  // -1 unbekannt / kein Herz möglich, 0 nein, 1 ja
};

struct MusicItem {
  String title, sub, type, kind, id, section;
};

struct Shared {
  SemaphoreHandle_t m;
  // Verbindung
  bool wifi = false;
  bool connected = false;   // letzte Abfrage bei Couchdeck klappte
  bool paired = false;      // Gerät hat einen Schlüssel
  bool needPair = false;    // Couchdeck verlangt Koppeln (403)
  String rights;            // z. B. "player,remote,music"
  // Wiedergabe
  uint32_t stateSeq = 0;
  NowState now;
  int volume = -1;
  bool mute = false;
  int qIndex = -1, qCount = 0;
  uint32_t stateAt = 0;     // millis() der letzten Antwort (für die Fortschrittsanzeige)
  // Cover 96 × 96 (RGB565), von der Netz-Aufgabe dekodiert
  uint32_t coverSeq = 0;
  bool coverOk = false;
  uint16_t *coverPix = nullptr;  // 96 × 96, im dynamischen Speicher
  // Mixe (Tagesmixe und Genre-Mixe) – title = Name, sub = "daily" | "genre"
  uint32_t musicSeq = 0;
  std::vector<MusicItem> music;
  String musicError;
  // Meldungen an die Oberfläche
  uint32_t toastSeq = 0;
  String toast;
  uint32_t pairSeq = 0;
  bool pairOk = false;
  String pairMsg;
};

extern Shared S;

struct Lock {
  Lock() { xSemaphoreTake(S.m, portMAX_DELAY); }
  ~Lock() { xSemaphoreGive(S.m); }
};

// Aufträge der Oberfläche an die Netz-Aufgabe
enum class Job : uint8_t { Cmd, Input, Music, Pair, Me };
void netStart(const String &host, const String &key);
void netJob(Job kind, const String &body = "");
void netSetHost(const String &host);
void netSetFast(bool fast);
void netPause(bool on);  // während eines Updates über WLAN nichts abfragen  // schnell abfragen, solange der Bildschirm an ist
String netHost();

// Helfer für Befehle (JSON wie die Web-App)
void cmdControl(const char *cmd, const char *target = nullptr);
void cmdSeekBy(int seconds);
void cmdVolume(int v);
void cmdMute();
void cmdInput(const char *action);
void cmdFilm(const char *what);  // "skip" | "next"
void cmdPlay(const MusicItem &it);
void cmdLike(bool on);
