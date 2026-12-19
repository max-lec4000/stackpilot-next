// Testprogramm fürs Couchdeck-Display: meldet Chip-IDs und Touch-Rohwerte über die serielle Schnittstelle.
#include <Arduino.h>
#include <SPI.h>
#include <TFT_eSPI.h>
#include <XPT2046_Touchscreen.h>

TFT_eSPI tft;
SPIClass touchSpi(VSPI);
XPT2046_Touchscreen ts(33, 36);

void printId(uint8_t cmd, int n) {
  Serial.printf("ID 0x%02X:", cmd);
  for (int i = 1; i <= n; i++) Serial.printf(" %02X", tft.readcommand8(cmd, i));
  Serial.println();
}

void setup() {
  Serial.begin(115200);
  delay(300);
  tft.init();
  tft.setRotation(1);
  printId(0x04, 3);  // RDDID (ST7789: 85 85 52)
  printId(0xD3, 3);  // RDDIDIF (ILI9341: 00 93 41)
  printId(0x09, 4);  // Status
  tft.fillScreen(TFT_BLACK);
  int w = tft.width() / 4;
  tft.fillRect(0, 0, w, 120, TFT_RED);
  tft.fillRect(w, 0, w, 120, TFT_GREEN);
  tft.fillRect(2 * w, 0, w, 120, TFT_BLUE);
  tft.fillRect(3 * w, 0, w, 120, TFT_WHITE);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("Rot  Gruen  Blau  Weiss", 8, 130, 2);
  tft.drawString("Couchdeck-Display Test", 8, 160, 4);
  tft.drawString("Bitte die vier Ecken antippen", 8, 200, 2);
  touchSpi.begin(25, 39, 32, 33);
  ts.begin(touchSpi);
  ts.setRotation(1);
  pinMode(34, INPUT);
  Serial.printf("Licht %d\nBEREIT\n", analogRead(34));
}

void loop() {
  static uint32_t last = 0;
  if (ts.touched() && millis() - last > 150) {
    last = millis();
    TS_Point p = ts.getPoint();
    Serial.printf("TOUCH x=%d y=%d z=%d\n", p.x, p.y, p.z);
    tft.fillCircle(map(p.x, 200, 3900, 0, 319), map(p.y, 200, 3900, 0, 239), 4, TFT_YELLOW);
  }
}
