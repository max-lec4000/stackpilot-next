// Oberfläche (LVGL). Alles hier läuft nur auf Kern 1 im loop().
#pragma once
#include <Arduino.h>

void uiInit();
void uiShowSetup(const char *ap, const char *pass);  // WLAN einrichten
void uiShowMain();                                   // normale Bedienung
void uiTick();                                       // alle ~30 ms: Zustand aus der Netz-Aufgabe übernehmen
void uiWoke();                                       // Bildschirm wieder an

// Von main.cpp bereitgestellt
int brightness();
void setBrightness(int pct);
void resetWifi();
void forgetPairing();
String deviceIp();
