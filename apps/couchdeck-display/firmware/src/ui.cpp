// Oberfläche des Couchdeck-Displays, Fassung 2: nur Medien steuern.
// Drei Ansichten: Steuerung (etwas läuft), Mixe (Tagesmixe + Genre-Mixe), Uhr (nichts läuft; Tippen → Mixe).
// Bildschirm 320 × 240, resistiver Touch → alles Drückbare ≥ 36 px hoch, die Hauptknöpfe 56 px.
#include <lvgl.h>
#include <time.h>
#include "shared.h"
#include "ui.h"

#define SYM_HEART "\xEF\x80\x84"  // Herz (FontAwesome U+F004, in cd26 enthalten)

namespace {
const lv_color_t BG = lv_color_hex(0x121417), PANEL = lv_color_hex(0x23262C), PANEL_ON = lv_color_hex(0x343842),
  LINE = lv_color_hex(0x2A2D33), TEXT = lv_color_hex(0xE8EAED), MUTED = lv_color_hex(0x9AA0A6),
  MUSIC = lv_color_hex(0x7EE0B5), VIDEO = lv_color_hex(0x7AB8FF), WARN = lv_color_hex(0xF28B82),
  HEART = lv_color_hex(0xF2647A), DARK_ON = lv_color_hex(0x08241A);
// Kachelfarben für Mixe (nach Name, damit „Rock“ immer gleich aussieht)
const uint32_t TILE[] = {0x993C1D, 0x993556, 0x3C3489, 0x185FA5, 0x0F6E56, 0x854F0B, 0x712B13, 0x534AB7, 0x5E5E5E};

enum class View { Clock, Ctrl, Mixes };
View view = View::Clock;

lv_obj_t *ctrl, *mixes, *clockV, *toastLbl;
// Steuerung
lv_obj_t *lblCtx, *btnMixes, *cover, *coverPh, *lblTitle, *lblArtist, *lblInfo, *btnHeart, *lblHeart, *btnExtra, *lblExtra,
  *progress, *btnPrev, *lblPrev, *btnPlay, *lblPlay, *btnNext, *lblNext, *volBar, *lblVol;
// Mixe
lv_obj_t *grid, *mixMsg, *btnUp, *btnDown, *lblMixBack;
int mixPage = 0;
uint32_t mixesAsked = 0, musicSeen = 0;
std::vector<MusicItem> mixList;
// Uhr
lv_obj_t *clkTime, *clkDate, *clkWarn;
// Lautstärke (lokal sofort, gebündelt senden)
int volLocal = -1; uint32_t volTouched = 0, volSendAt = 0; bool volPending = false;
// Herz
int likedLocal = -1; uint32_t likedAt = 0;
// Koppeln / Einrichten / Einstellungen
lv_obj_t *pairLayer, *pairCode, *pairMsg, *pairSkip, *setupLayer, *setLayer, *setBright, *setInfo;
String code;
uint32_t coverSeen = 0, toastSeen = 0, pairSeen = 0, toastUntil = 0, startedAt = 0;
bool video = false, mainShown = false, pairAsked = false, haveCover = false, active = false;
String lastTitle, starting;
lv_img_dsc_t coverDsc;
uint16_t *coverPix = (uint16_t *)malloc(96 * 96 * 2);

// ---------- Bausteine ----------

lv_obj_t *box(lv_obj_t *p, int x, int y, int w, int h, lv_color_t c = BG) {
  lv_obj_t *o = lv_obj_create(p);
  lv_obj_remove_style_all(o);
  lv_obj_set_pos(o, x, y); lv_obj_set_size(o, w, h);
  lv_obj_set_style_bg_color(o, c, 0); lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);
  return o;
}

lv_obj_t *label(lv_obj_t *p, const char *t, const lv_font_t *f = &cd14, lv_color_t c = TEXT) {
  lv_obj_t *l = lv_label_create(p);
  lv_label_set_text(l, t);
  lv_obj_set_style_text_font(l, f, 0);
  lv_obj_set_style_text_color(l, c, 0);
  return l;
}

lv_obj_t *button(lv_obj_t *p, int x, int y, int w, int h, const char *t, const lv_font_t *f, lv_event_cb_t cb, void *ud = nullptr,
                 lv_color_t bg = PANEL, lv_color_t fg = TEXT, lv_obj_t **lblOut = nullptr, lv_event_code_t when = LV_EVENT_CLICKED) {
  lv_obj_t *b = lv_btn_create(p);
  lv_obj_remove_style_all(b);
  lv_obj_set_pos(b, x, y); lv_obj_set_size(b, w, h);
  lv_obj_set_style_radius(b, 12, 0);
  lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
  lv_obj_set_style_bg_color(b, bg, 0);
  lv_obj_set_style_bg_color(b, bg.full == PANEL.full ? PANEL_ON : lv_color_lighten(bg, 60), LV_STATE_PRESSED);
  lv_obj_set_style_transform_width(b, -2, LV_STATE_PRESSED);
  lv_obj_set_style_transform_height(b, -2, LV_STATE_PRESSED);
  lv_obj_t *l = label(b, t, f, fg);
  lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_center(l);
  if (cb) lv_obj_add_event_cb(b, cb, when, ud);
  if (lblOut) *lblOut = l;
  return b;
}

void show(lv_obj_t *o, bool on) { if (on) lv_obj_clear_flag(o, LV_OBJ_FLAG_HIDDEN); else lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN); }
bool shown(lv_obj_t *o) { return !lv_obj_has_flag(o, LV_OBJ_FLAG_HIDDEN); }

void toast(const String &t) {
  if (!t.length()) return;
  lv_label_set_text(toastLbl, t.c_str());
  show(toastLbl, true);
  lv_obj_move_foreground(toastLbl);
  toastUntil = millis() + 2500;
}

bool hasRight(const char *r) { Lock l; return ("," + S.rights + ",").indexOf(String(",") + r + ",") >= 0; }

String clockText() {
  struct tm t;
  if (!getLocalTime(&t, 0)) return "";
  char b[8]; strftime(b, sizeof b, "%H:%M", &t);
  return b;
}

// ---------- Ansichten ----------

void setView(View v) {
  view = v;
  show(ctrl, v == View::Ctrl); show(mixes, v == View::Mixes); show(clockV, v == View::Clock);
  if (v == View::Mixes) {
    lv_label_set_text(lblMixBack, active ? LV_SYMBOL_LEFT "  Zurück" : LV_SYMBOL_LEFT "  Uhr");
    if (musicSeen == 0 || millis() - mixesAsked > 300000) { mixesAsked = millis(); netJob(Job::Music); }
  }
}

void onOpenMixes(lv_event_t *) { setView(View::Mixes); }
void onMixBack(lv_event_t *) { setView(active ? View::Ctrl : View::Clock); }

// ---------- Steuerung ----------

void volSet(int v) {
  volLocal = constrain(v, 0, 100);
  volTouched = millis(); volPending = true; volSendAt = millis() + 200;
  lv_bar_set_value(volBar, volLocal, LV_ANIM_OFF);
  lv_label_set_text_fmt(lblVol, "%d %%", volLocal);
}

void onVol(lv_event_t *e) {
  int d = (int)(intptr_t)lv_event_get_user_data(e);
  int cur = volLocal; if (cur < 0) { Lock l; cur = S.volume < 0 ? 40 : S.volume; }
  volSet((cur + d) / 5 * 5);
}

void onPrev(lv_event_t *) { if (video) cmdSeekBy(-10); else cmdControl("prev", "music"); }
void onNext(lv_event_t *) { if (video) cmdSeekBy(30); else cmdControl("next", "music"); }
void onPlay(lv_event_t *) {
  bool paused; { Lock l; S.now.paused = !S.now.paused; paused = S.now.paused; }  // sofort umschalten, die nächste Abfrage bestätigt
  lv_label_set_text(lblPlay, paused ? LV_SYMBOL_PLAY : LV_SYMBOL_PAUSE);
  cmdControl("toggle");
}
void onExtra(lv_event_t *) { bool skip; { Lock l; skip = S.now.skip.length() > 0; } cmdFilm(skip ? "skip" : "next"); }
void onHeart(lv_event_t *) {
  int cur = likedLocal >= 0 ? likedLocal : 0;
  { Lock l; if (millis() - likedAt > 3000 && S.now.liked >= 0) cur = S.now.liked; }
  likedLocal = !cur; likedAt = millis();
  lv_obj_set_style_text_color(lblHeart, likedLocal ? HEART : MUTED, 0);
  cmdLike(likedLocal);
  toast(likedLocal ? "Zu deinen Lieblingssongs" : "Aus den Lieblingssongs entfernt");
}

void buildCtrl(lv_obj_t *pg) {
  lblCtx = label(pg, "", &cd14, MUTED); lv_obj_set_pos(lblCtx, 10, 12); lv_obj_set_width(lblCtx, 196);
  lv_label_set_long_mode(lblCtx, LV_LABEL_LONG_DOT);
  btnMixes = button(pg, 214, 4, 98, 36, LV_SYMBOL_LIST "  Mixe", &cd14, onOpenMixes);

  coverPh = box(pg, 10, 46, 64, 64, PANEL);
  lv_obj_set_style_radius(coverPh, 8, 0);
  lv_obj_t *n = label(coverPh, LV_SYMBOL_AUDIO, &cd26, MUTED); lv_obj_center(n);
  coverDsc.header.always_zero = 0; coverDsc.header.w = 96; coverDsc.header.h = 96;
  coverDsc.header.cf = LV_IMG_CF_TRUE_COLOR; coverDsc.data_size = 96 * 96 * 2; coverDsc.data = (const uint8_t *)coverPix;
  cover = lv_img_create(pg); lv_obj_set_pos(cover, 10, 46); lv_obj_set_size(cover, 64, 64);
  lv_img_set_pivot(cover, 0, 0);
  lv_img_set_zoom(cover, 171);  // 96 → 64 px
  lv_img_set_antialias(cover, true);
  show(cover, false);

  lblTitle = label(pg, "", &cd18); lv_obj_set_pos(lblTitle, 84, 48); lv_obj_set_width(lblTitle, 170);
  lv_label_set_long_mode(lblTitle, LV_LABEL_LONG_SCROLL_CIRCULAR);
  lblArtist = label(pg, "", &cd14, MUTED); lv_obj_set_pos(lblArtist, 84, 72); lv_obj_set_width(lblArtist, 170);
  lv_label_set_long_mode(lblArtist, LV_LABEL_LONG_DOT);
  lblInfo = label(pg, "", &cd14, MUSIC); lv_obj_set_pos(lblInfo, 84, 92); lv_obj_set_width(lblInfo, 170);
  lv_label_set_long_mode(lblInfo, LV_LABEL_LONG_DOT);
  btnHeart = button(pg, 262, 50, 50, 56, SYM_HEART, &cd26, onHeart, nullptr, BG, MUTED, &lblHeart);
  btnExtra = button(pg, 10, 86, 300, 34, "", &cd14, onExtra, nullptr, PANEL, TEXT, &lblExtra);

  progress = lv_bar_create(pg); lv_obj_set_size(progress, 300, 4); lv_obj_set_pos(progress, 10, 126);
  lv_bar_set_range(progress, 0, 1000);
  lv_obj_set_style_bg_color(progress, LINE, LV_PART_MAIN); lv_obj_set_style_bg_color(progress, MUSIC, LV_PART_INDICATOR);

  btnPrev = button(pg, 10, 136, 88, 56, LV_SYMBOL_PREV, &cd26, onPrev, nullptr, PANEL, TEXT, &lblPrev);
  btnPlay = button(pg, 106, 136, 108, 56, LV_SYMBOL_PAUSE, &cd26, onPlay, nullptr, MUSIC, DARK_ON, &lblPlay);
  btnNext = button(pg, 222, 136, 88, 56, LV_SYMBOL_NEXT, &cd26, onNext, nullptr, PANEL, TEXT, &lblNext);

  // Lautstärke: − / + (Halten wiederholt), dazwischen Balken und Wert (nur Anzeige)
  lv_obj_t *minus = button(pg, 10, 198, 68, 40, "−", &cd26, onVol, (void *)(intptr_t)-5);
  lv_obj_add_event_cb(minus, onVol, LV_EVENT_LONG_PRESSED_REPEAT, (void *)(intptr_t)-5);
  lv_obj_t *plus = button(pg, 242, 198, 68, 40, "+", &cd26, onVol, (void *)(intptr_t)5);
  lv_obj_add_event_cb(plus, onVol, LV_EVENT_LONG_PRESSED_REPEAT, (void *)(intptr_t)5);
  volBar = lv_bar_create(pg); lv_obj_set_size(volBar, 148, 10); lv_obj_set_pos(volBar, 86, 204);
  lv_bar_set_range(volBar, 0, 100);
  lv_obj_set_style_bg_color(volBar, LINE, LV_PART_MAIN); lv_obj_set_style_bg_color(volBar, TEXT, LV_PART_INDICATOR);
  lblVol = label(pg, "", &cd14, MUTED); lv_obj_set_width(lblVol, 148); lv_obj_set_pos(lblVol, 86, 218);
  lv_obj_set_style_text_align(lblVol, LV_TEXT_ALIGN_CENTER, 0);
}

String fromLabel(const NowState &n) { return n.music ? "Musik" : n.source == "youtube" ? "YouTube" : "Kino"; }

void layoutCtrl(bool isVideo) {
  video = isVideo;
  lv_color_t acc = video ? VIDEO : MUSIC;
  lv_obj_set_style_bg_color(btnPlay, acc, 0);
  lv_obj_set_style_bg_color(progress, acc, LV_PART_INDICATOR);
  show(coverPh, !video && !haveCover); show(cover, !video && haveCover);
  int x = video ? 10 : 84, w = video ? 300 : 170;
  lv_obj_set_pos(lblTitle, x, 48); lv_obj_set_width(lblTitle, w);
  lv_obj_set_pos(lblArtist, x, 72); lv_obj_set_width(lblArtist, w);
  show(lblInfo, !video);
  lv_label_set_text(lblPrev, video ? "−10 s" : LV_SYMBOL_PREV);
  lv_label_set_text(lblNext, video ? "+30 s" : LV_SYMBOL_NEXT);
  lv_obj_set_style_text_font(lblPrev, video ? &cd18 : &cd26, 0);
  lv_obj_set_style_text_font(lblNext, video ? &cd18 : &cd26, 0);
}

void updateCtrl(const NowState &n, int vol, bool mute, int qi, int qc, uint32_t at, bool connected) {
  layoutCtrl(!n.music);
  String ctx = connected ? fromLabel(n) + "  ·  " + clockText() : String("Couchdeck nicht erreichbar");
  lv_label_set_text(lblCtx, ctx.c_str());
  lv_obj_set_style_text_color(lblCtx, connected ? MUTED : WARN, 0);
  if (n.title != lastTitle) {
    lastTitle = n.title;
    lv_label_set_text(lblTitle, n.title.length() ? n.title.c_str() : "–");
    likedLocal = -1;
    uiWoke();  // neuer Titel: Bildschirm kurz an
  }
  bool extra = !n.music && (n.skip.length() || n.nextEp);
  show(btnExtra, extra);
  show(lblArtist, !extra);
  lv_label_set_text(lblArtist, n.artist.length() ? n.artist.c_str() : (n.music ? "" : "Video"));
  if (extra) lv_label_set_text(lblExtra, n.skip.length() ? (n.skip == "Intro" ? "Intro überspringen" : "Überspringen") : "Nächste Folge  " LV_SYMBOL_NEXT);
  if (n.music && qc > 1 && qi >= 0) lv_label_set_text_fmt(lblInfo, "Titel %d von %d", qi + 1, qc); else lv_label_set_text(lblInfo, "");
  // Herz nur bei Navidrome-Musik; nach dem Tippen 3 s der eigenen Anzeige trauen
  show(btnHeart, n.music && n.source == "navidrome");
  int liked = millis() - likedAt < 3000 && likedLocal >= 0 ? likedLocal : n.liked;
  lv_obj_set_style_text_color(lblHeart, liked == 1 ? HEART : MUTED, 0);
  float pos = n.pos + (n.paused ? 0 : (millis() - at) / 1000.0f);
  if (n.duration > 0 && pos > n.duration) pos = n.duration;
  lv_bar_set_value(progress, n.duration > 0 ? (int)(pos * 1000 / n.duration) : 0, LV_ANIM_OFF);
  lv_label_set_text(lblPlay, n.paused ? LV_SYMBOL_PLAY : LV_SYMBOL_PAUSE);
  if (millis() - volTouched > 2000) {
    volLocal = -1;
    lv_bar_set_value(volBar, vol < 0 || mute ? 0 : vol, LV_ANIM_OFF);
    if (mute) lv_label_set_text(lblVol, "stumm");
    else if (vol >= 0) lv_label_set_text_fmt(lblVol, "%d %%", vol);
    else lv_label_set_text(lblVol, "–");
  }
}

// ---------- Mixe ----------

uint32_t hashName(const String &s) { uint32_t h = 7; for (char c : s) h = h * 31 + (uint8_t)c; return h; }

void onMix(lv_event_t *e) {
  int i = (int)(intptr_t)lv_event_get_user_data(e);
  if (i < 0 || i >= (int)mixList.size()) return;
  const MusicItem &it = mixList[i];
  cmdPlay(it);
  starting = it.title; startedAt = millis();
  toast("Starte " + it.title + " …");
  setView(View::Ctrl);
  lv_label_set_text(lblTitle, ("Starte " + it.title + " …").c_str());
  lv_label_set_text(lblArtist, it.sub == "daily" ? "Tagesmix" : "Genre-Mix");
  lastTitle = "";
}

void drawMixes() {
  lv_obj_clean(grid);
  int pages = max(1, ((int)mixList.size() + 5) / 6);
  mixPage = constrain(mixPage, 0, pages - 1);
  for (int k = 0; k < 6; k++) {
    int i = mixPage * 6 + k;
    if (i >= (int)mixList.size()) break;
    const MusicItem &it = mixList[i];
    int col = k % 3, row = k / 3;
    lv_obj_t *t = button(grid, col * 85, row * 97, 80, 92, "", &cd14, onMix, (void *)(intptr_t)i,
                         lv_color_hex(TILE[hashName(it.title) % (sizeof TILE / sizeof TILE[0])]), lv_color_white());
    lv_obj_del(lv_obj_get_child(t, 0));  // leeres Mittel-Label weg, eigene Beschriftung
    lv_obj_t *g = label(t, it.sub == "daily" ? "Tagesmix" : "Genre", &cd14, lv_color_hex(0xDADCE0));
    lv_obj_set_pos(g, 8, 6);
    lv_obj_t *nm = label(t, it.title.c_str(), &cd18, lv_color_white());
    lv_obj_set_width(nm, 68);
    lv_label_set_long_mode(nm, LV_LABEL_LONG_WRAP);
    lv_obj_align(nm, LV_ALIGN_BOTTOM_LEFT, 8, -6);
  }
  show(btnUp, mixPage > 0); show(btnDown, mixPage < pages - 1);
}

void onMixPage(lv_event_t *e) { mixPage += (int)(intptr_t)lv_event_get_user_data(e); drawMixes(); }

void buildMixes(lv_obj_t *pg) {
  lv_obj_t *t = label(pg, "Mixe", &cd18); lv_obj_set_pos(t, 10, 10);
  button(pg, 214, 4, 98, 36, LV_SYMBOL_LEFT "  Zurück", &cd14, onMixBack, nullptr, PANEL, TEXT, &lblMixBack);
  grid = box(pg, 8, 46, 254, 190);
  mixMsg = label(pg, "Lade Mixe …", &cd14, MUTED); lv_obj_set_pos(mixMsg, 12, 60); lv_obj_set_width(mixMsg, 240);
  lv_label_set_long_mode(mixMsg, LV_LABEL_LONG_WRAP);
  btnUp = button(pg, 268, 46, 44, 92, LV_SYMBOL_UP, &cd26, onMixPage, (void *)(intptr_t)-1);
  btnDown = button(pg, 268, 144, 44, 92, LV_SYMBOL_DOWN, &cd26, onMixPage, (void *)(intptr_t)1);
  show(btnUp, false); show(btnDown, false);
}

void updateMixes() {
  String err;
  { Lock l; mixList = S.music; err = S.musicError; }
  lv_label_set_text(mixMsg, err.c_str());
  show(mixMsg, err.length() > 0);
  mixPage = 0;
  drawMixes();
}

// ---------- Uhr ----------

void buildClock(lv_obj_t *pg) {
  lv_obj_add_flag(pg, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(pg, onOpenMixes, LV_EVENT_SHORT_CLICKED, nullptr);
  clkTime = label(pg, "", &cd40); lv_obj_align(clkTime, LV_ALIGN_CENTER, 0, -30);
  clkDate = label(pg, "", &cd18, MUTED); lv_obj_align(clkDate, LV_ALIGN_CENTER, 0, 18);
  clkWarn = label(pg, "", &cd14, WARN); lv_obj_align(clkWarn, LV_ALIGN_CENTER, 0, 48);
  lv_obj_t *h = label(pg, LV_SYMBOL_LIST "  Tippen für Mixe", &cd14, MUTED); lv_obj_align(h, LV_ALIGN_BOTTOM_MID, 0, -14);
}

void updateClock(bool connected, bool wifi) {
  static const char *DAYS[] = {"Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"};
  static const char *MONTHS[] = {"Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"};
  struct tm t;
  if (getLocalTime(&t, 0)) {
    lv_label_set_text(clkTime, clockText().c_str());
    lv_label_set_text_fmt(clkDate, "%s, %d. %s", DAYS[t.tm_wday], t.tm_mday, MONTHS[t.tm_mon]);
  } else {
    lv_label_set_text(clkTime, "--:--");
  }
  lv_label_set_text(clkWarn, !wifi ? "kein WLAN" : connected ? "" : "Couchdeck nicht erreichbar");
  lv_obj_align(clkTime, LV_ALIGN_CENTER, 0, -30);
  lv_obj_align(clkDate, LV_ALIGN_CENTER, 0, 18);
  lv_obj_align(clkWarn, LV_ALIGN_CENTER, 0, 48);
}

// ---------- Koppeln ----------

void pairDraw() {
  String s;
  for (int i = 0; i < 6; i++) { s += i < (int)code.length() ? code[i] : '_'; if (i < 5) s += ' '; }
  lv_label_set_text(pairCode, s.c_str());
}

void onPairKey(lv_event_t *e) {
  lv_obj_t *m = lv_event_get_target(e);
  const char *t = lv_btnmatrix_get_btn_text(m, lv_btnmatrix_get_selected_btn(m));
  if (!t) return;
  if (!strcmp(t, LV_SYMBOL_BACKSPACE)) { if (code.length()) code.remove(code.length() - 1); }
  else if (!strcmp(t, LV_SYMBOL_OK)) {
    if (code.length() == 6) { lv_label_set_text(pairMsg, "Kopple …"); netJob(Job::Pair, code); }
    else lv_label_set_text(pairMsg, "Bitte alle 6 Ziffern eingeben.");
  } else if (code.length() < 6) code += t;
  pairDraw();
}

void onPairSkip(lv_event_t *) { show(pairLayer, false); }

void openPair(const char *why) {
  code = "";
  pairDraw();
  lv_label_set_text(pairMsg, why);
  show(pairSkip, hasRight("player"));
  show(pairLayer, true);
}

void buildPair() {
  pairLayer = box(lv_layer_top(), 0, 0, 320, 240);
  lv_obj_add_flag(pairLayer, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_t *t = label(pairLayer, "Mit Couchdeck koppeln", &cd18); lv_obj_set_pos(t, 10, 8);
  lv_obj_t *h = label(pairLayer, "Am Fernseher:\nMenü → Mobilgeräte →\nWeboberfläche →\nGerät koppeln.\nDen Code hier eingeben.", &cd14, MUTED);
  lv_obj_set_pos(h, 10, 36); lv_obj_set_width(h, 150);
  pairCode = label(pairLayer, "", &cd18, MUSIC); lv_obj_set_pos(pairCode, 10, 134);
  pairMsg = label(pairLayer, "", &cd14, WARN); lv_obj_set_pos(pairMsg, 10, 162); lv_obj_set_width(pairMsg, 150);
  pairSkip = button(pairLayer, 10, 198, 140, 38, "Später", &cd14, onPairSkip);
  static const char *map[] = {"1", "2", "3", "\n", "4", "5", "6", "\n", "7", "8", "9", "\n", LV_SYMBOL_BACKSPACE, "0", LV_SYMBOL_OK, ""};
  lv_obj_t *m = lv_btnmatrix_create(pairLayer);
  lv_btnmatrix_set_map(m, map);
  lv_obj_set_pos(m, 160, 6); lv_obj_set_size(m, 156, 228);
  lv_obj_set_style_bg_opa(m, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(m, 0, 0);
  lv_obj_set_style_pad_all(m, 2, 0);
  lv_obj_set_style_pad_gap(m, 6, 0);
  lv_obj_set_style_bg_color(m, PANEL, LV_PART_ITEMS);
  lv_obj_set_style_text_font(m, &cd26, LV_PART_ITEMS);
  lv_obj_set_style_text_color(m, TEXT, LV_PART_ITEMS);
  lv_obj_add_event_cb(m, onPairKey, LV_EVENT_VALUE_CHANGED, nullptr);
  show(pairLayer, false);
}

// ---------- Einstellungen (lange auf die obere Zeile drücken) ----------

void setDraw() {
  lv_label_set_text_fmt(setBright, "%d %%", brightness());
  String info = String("Version " CD_VERSION "\nIP ") + deviceIp() + "\nCouchdeck " + netHost();
  lv_label_set_text(setInfo, info.c_str());
}
void onBright(lv_event_t *e) { setBrightness(brightness() + (int)(intptr_t)lv_event_get_user_data(e)); setDraw(); }
void onSetClose(lv_event_t *) { show(setLayer, false); }
void onRepair(lv_event_t *) { show(setLayer, false); forgetPairing(); openPair(""); }
void onWifiReset(lv_event_t *) { resetWifi(); }
void openSettings(lv_event_t *) { setDraw(); show(setLayer, true); }

void buildSettings() {
  setLayer = box(lv_layer_top(), 0, 0, 320, 240);
  lv_obj_add_flag(setLayer, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_t *t = label(setLayer, "Einstellungen", &cd18); lv_obj_set_pos(t, 10, 10);
  button(setLayer, 214, 4, 98, 36, "Fertig", &cd14, onSetClose, nullptr, MUSIC, DARK_ON);
  lv_obj_t *b = label(setLayer, "Helligkeit", &cd14, MUTED); lv_obj_set_pos(b, 10, 60);
  button(setLayer, 120, 48, 56, 44, "−", &cd26, onBright, (void *)(intptr_t)-10);
  setBright = label(setLayer, "", &cd18); lv_obj_set_pos(setBright, 186, 60);
  button(setLayer, 254, 48, 56, 44, "+", &cd26, onBright, (void *)(intptr_t)10);
  button(setLayer, 10, 100, 145, 44, "Neu koppeln", &cd14, onRepair);
  button(setLayer, 165, 100, 145, 44, "WLAN neu einrichten", &cd14, onWifiReset);
  setInfo = label(setLayer, "", &cd14, MUTED); lv_obj_set_pos(setInfo, 10, 156);
  show(setLayer, false);
}

void buildAll() {
  lv_obj_t *scr = lv_scr_act();
  ctrl = box(scr, 0, 0, 320, 240);
  mixes = box(scr, 0, 0, 320, 240);
  clockV = box(scr, 0, 0, 320, 240);
  buildCtrl(ctrl);
  buildMixes(mixes);
  buildClock(clockV);
  // Einstellungen: lange auf die obere Zeile links drücken (in jeder Ansicht)
  for (lv_obj_t *pg : {ctrl, mixes, clockV}) {
    lv_obj_t *hot = box(pg, 0, 0, 200, 40);
    lv_obj_set_style_bg_opa(hot, LV_OPA_TRANSP, 0);
    lv_obj_add_flag(hot, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(hot, openSettings, LV_EVENT_LONG_PRESSED, nullptr);
    if (pg == clockV) lv_obj_add_event_cb(hot, onOpenMixes, LV_EVENT_SHORT_CLICKED, nullptr);
  }
  toastLbl = label(lv_layer_top(), "", &cd14);
  lv_obj_set_style_bg_color(toastLbl, PANEL_ON, 0);
  lv_obj_set_style_bg_opa(toastLbl, LV_OPA_COVER, 0);
  lv_obj_set_style_pad_hor(toastLbl, 12, 0); lv_obj_set_style_pad_ver(toastLbl, 6, 0);
  lv_obj_set_style_radius(toastLbl, 8, 0);
  lv_obj_set_style_max_width(toastLbl, 300, 0);
  lv_obj_align(toastLbl, LV_ALIGN_TOP_MID, 0, 46);
  show(toastLbl, false);
  buildPair();
  buildSettings();
  setView(View::Clock);
}
}  // namespace

void uiInit() {
  lv_obj_t *scr = lv_scr_act();
  lv_obj_set_style_bg_color(scr, BG, 0);
  lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
  buildAll();
  show(ctrl, false); show(mixes, false); show(clockV, false);
}

void uiShowSetup(const char *ap, const char *pass) {
  if (!setupLayer) {
    setupLayer = box(lv_layer_top(), 0, 0, 320, 240);
    lv_obj_t *t = label(setupLayer, "Couchdeck-Display einrichten", &cd18); lv_obj_set_pos(t, 10, 8);
    String s = String("1. Mit dem Handy das WLAN\n„") + ap + "“ verbinden\n(Passwort " + pass + ")\noder den Code scannen.\n\n2. Heim-WLAN wählen und die\nCouchdeck-Adresse eintragen\n(IP:Port, z. B. 10.0.0.20:8766).";
    lv_obj_t *h = label(setupLayer, s.c_str(), &cd14, MUTED); lv_obj_set_pos(h, 10, 40); lv_obj_set_width(h, 196);
    String wifi = String("WIFI:T:WPA;S:") + ap + ";P:" + pass + ";;";
    lv_obj_t *qr = lv_qrcode_create(setupLayer, 100, lv_color_black(), lv_color_white());
    lv_qrcode_update(qr, wifi.c_str(), wifi.length());
    lv_obj_set_pos(qr, 212, 44);
    lv_obj_set_style_border_color(qr, lv_color_white(), 0);
    lv_obj_set_style_border_width(qr, 4, 0);
  }
  show(setupLayer, true);
}

void uiShowMain() {
  if (setupLayer) show(setupLayer, false);
  mainShown = true;
  setView(View::Clock);
}

void uiWoke() { lv_disp_trig_activity(nullptr); }

void uiTick() {
  if (!mainShown) return;
  uint32_t cs, ts, ms, ps; bool connected, wifi, needPair, paired, pairOk; String t, pm;
  NowState n; int vol, qi, qc; bool mute; uint32_t at;
  {
    Lock l;
    cs = S.coverSeq; ts = S.toastSeq; ms = S.musicSeq; ps = S.pairSeq;
    connected = S.connected; wifi = S.wifi; needPair = S.needPair; paired = S.paired; pairOk = S.pairOk;
    t = S.toast; pm = S.pairMsg;
    n = S.now; vol = S.volume; mute = S.mute; qi = S.qIndex; qc = S.qCount; at = S.stateAt;
    if (cs != coverSeen && S.coverOk) memcpy(coverPix, S.coverPix, 96 * 96 * 2);
  }
  if (cs != coverSeen) {
    coverSeen = cs;
    bool ok; { Lock l; ok = S.coverOk; }
    haveCover = ok;
    lv_img_cache_invalidate_src(&coverDsc);
    if (ok) lv_img_set_src(cover, &coverDsc);
  }
  // Ansicht nach dem Zustand: läuft etwas → Steuerung, sonst Uhr; Mixe nach 20 s ohne Berührung zurück
  active = n.active;
  bool waitingStart = starting.length() && millis() - startedAt < 8000;
  if (active && starting.length()) starting = "";
  if (view == View::Ctrl && !active && !waitingStart) setView(View::Clock);
  else if (view == View::Clock && active) setView(View::Ctrl);
  else if (view == View::Mixes && lv_disp_get_inactive_time(nullptr) > 20000) setView(active ? View::Ctrl : View::Clock);
  if (view == View::Ctrl && active) updateCtrl(n, vol, mute, qi, qc, at, connected);
  if (view == View::Clock) updateClock(connected, wifi);
  if (ms != musicSeen) { musicSeen = ms; updateMixes(); }
  if (ts != toastSeen) { toastSeen = ts; toast(t); }
  if (toastUntil && millis() > toastUntil) { toastUntil = 0; show(toastLbl, false); }
  if (ps != pairSeen) {
    pairSeen = ps;
    if (shown(pairLayer)) {
      lv_label_set_text(pairMsg, pm.c_str());
      if (pairOk) { show(pairLayer, false); toast("Mit Couchdeck gekoppelt"); }
    } else if (!paired && !pairAsked && !hasRight("player")) { pairAsked = true; openPair(""); }
  }
  if (needPair && !paired && !shown(pairLayer) && !pairAsked) { pairAsked = true; openPair("Couchdeck verlangt Koppeln."); }
  if (volPending && (int32_t)(millis() - volSendAt) >= 0) { volPending = false; cmdVolume(volLocal); }
}
