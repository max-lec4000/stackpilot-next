'use strict';
// Musik-Wecker (W2b): zu einer Uhrzeit (einmal oder an Wochentagen) Musik starten, Lautstärke langsam hoch.
// Läuft auch ohne Bild (Couchdeck bleibt mit eingeschalteter Weboberfläche im Hintergrund). Ein Video im Vollbild
// oder ein laufender Jam wird nicht unterbrochen. Gespeichert in wecker.json (600).
const fs = require('fs');
const crypto = require('crypto');

const MAX = 10;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SOURCE_KINDS = ['playlist', 'genre', 'mood', 'starred', 'radio', 'all'];
const DAY_NAMES = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** Eingabe vom Mobilgerät prüfen und auf bekannte Felder beschränken; Fehlertext oder null. */
function checkAlarm(a) {
  if (!a || typeof a !== 'object') return 'Ungültiger Wecker.';
  if (!TIME.test(a.time || '')) return 'Bitte eine Uhrzeit wählen.';
  if (!Array.isArray(a.days) || a.days.length > 7 || !a.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) return 'Ungültige Wochentage.';
  const s = a.source;
  if (!s || !SOURCE_KINDS.includes(s.kind)) return 'Bitte Musik auswählen.';
  if (['playlist', 'genre', 'mood'].includes(s.kind) && !(typeof s.id === 'string' && s.id.length >= 1 && s.id.length <= 80 && !/[\u0000-\u001f]/.test(s.id))) return 'Ungültige Musik.';
  if (!(Number.isInteger(a.volume) && a.volume >= 5 && a.volume <= 100)) return 'Lautstärke 5 bis 100 %.';
  if (!(Number.isInteger(a.ramp) && a.ramp >= 0 && a.ramp <= 30)) return 'Langsam lauter: 0 bis 30 Minuten.';
  if (a.id != null && !/^[0-9a-f]{12}$/.test(a.id)) return 'Ungültiger Wecker.';
  return null;
}

function clean(a) {
  const s = a.source;
  return {
    id: a.id || crypto.randomBytes(6).toString('hex'),
    on: a.on !== false,
    time: a.time,
    days: [...new Set(a.days)].sort((x, y) => x - y),
    source: { kind: s.kind, id: ['playlist', 'genre', 'mood'].includes(s.kind) ? s.id : null, name: String(s.name || '').replace(/[\u0000-\u001f]/g, '').slice(0, 80) },
    volume: a.volume,
    ramp: a.ramp,
    last: a.last || null, // Datum (JJJJ-MM-TT) des letzten Auslösens
  };
}

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const weekday = (d) => ((d.getDay() + 6) % 7) + 1; // Mo = 1 … So = 7
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Wann klingelt der Wecker als Nächstes (ab „from“)? Date oder null. */
function nextTime(a, from) {
  if (!a.on) return null;
  const [h, m] = a.time.split(':').map(Number);
  const minute = new Date(from.getFullYear(), from.getMonth(), from.getDate(), from.getHours(), from.getMinutes(), 0, 0);
  for (let i = 0; i <= 7; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0);
    if (d < minute) continue;
    if (a.days.length && !a.days.includes(weekday(d))) continue;
    if (a.last === isoDay(d)) continue;
    return d;
  }
  return null;
}

/** Kurzbeschreibung „Mo–Fr 06:45“ bzw. „einmal 07:00“. */
function label(a) {
  const d = a.days;
  let when = 'einmal';
  if (d.length === 7) when = 'täglich';
  else if (d.join() === '1,2,3,4,5') when = 'Mo–Fr';
  else if (d.join() === '6,7') when = 'Sa, So';
  else if (d.length) when = d.map((x) => DAY_NAMES[x]).join(', ');
  return `${when} ${a.time}`;
}

class Alarms {
  /**
   * @param o { file, now, start(source) → Promise (Musik starten), canStart() → Grund oder null,
   *            getVolume() → Promise<number|null>, setVolume(v) → Promise, notify(text), log }
   */
  constructor(o) {
    this.o = { now: () => new Date(), log: () => {}, notify: () => {}, ...o };
    this.list = [];
    this.timer = null;
    this.ramp = null;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.o.file, 'utf8'));
      this.list = (Array.isArray(raw) ? raw : []).filter((a) => !checkAlarm(a)).slice(0, MAX).map(clean);
    } catch { this.list = []; }
  }

  save() {
    const tmp = this.o.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.list, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.o.file);
  }

  /** Liste für die Oberfläche (mit nächstem Termin). */
  view() {
    const now = this.o.now();
    const items = this.list.map((a) => ({ ...a, label: label(a), next: nextTime(a, now)?.getTime() || null }));
    const next = items.filter((a) => a.next).sort((x, y) => x.next - y.next)[0] || null;
    return { items, next: next ? { id: next.id, at: next.next, label: next.label, name: next.source.name } : null, ramping: !!this.ramp };
  }

  upsert(input) {
    const err = checkAlarm(input);
    if (err) throw new Error(err);
    const i = input.id ? this.list.findIndex((a) => a.id === input.id) : -1;
    if (input.id && i < 0) throw new Error('Diesen Wecker gibt es nicht mehr.');
    if (i < 0 && this.list.length >= MAX) throw new Error(`Höchstens ${MAX} Wecker.`);
    // geänderte Uhrzeit/Tage: heute wieder möglich
    const a = clean({ ...input, last: null });
    if (i < 0) this.list.push(a); else this.list[i] = a;
    this.save();
    return this.view();
  }

  remove(id) {
    const n = this.list.length;
    this.list = this.list.filter((a) => a.id !== id);
    if (this.list.length === n) throw new Error('Diesen Wecker gibt es nicht mehr.');
    this.save();
    return this.view();
  }

  setOn(id, on) {
    const a = this.list.find((x) => x.id === id);
    if (!a) throw new Error('Diesen Wecker gibt es nicht mehr.');
    a.on = !!on;
    if (on) a.last = null;
    this.save();
    return this.view();
  }

  startTimer(ms = 15_000) {
    clearInterval(this.timer);
    this.timer = setInterval(() => { this.check().catch((e) => this.o.log('Wecker: ' + e.message)); }, ms);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; this.stopRamp(); }

  /** Fällige Wecker auslösen (je Wecker höchstens einmal am Tag, in derselben Minute). */
  async check() {
    const now = this.o.now();
    const due = this.list.filter((a) => a.on && a.time === hhmm(now) && a.last !== isoDay(now) && (!a.days.length || a.days.includes(weekday(now))));
    if (!due.length) return null;
    const a = due[0];
    for (const x of due) x.last = isoDay(now);
    if (!a.days.length) a.on = false; // einmaliger Wecker
    this.save();
    const why = this.o.canStart();
    if (why) { this.o.log(`Wecker ${a.time}: übersprungen (${why})`); this.o.notify(`⏰ Wecker ${a.time} übersprungen: ${why}`); return { skipped: why }; }
    return this.fire(a);
  }

  async fire(a) {
    this.stopRamp();
    const target = a.volume;
    const startVol = a.ramp > 0 ? Math.max(3, Math.round(target * 0.15)) : target;
    await this.o.setVolume(startVol).catch(() => {});
    try { await this.o.start(a.source); } catch (e) {
      this.o.log(`Wecker ${a.time}: ${e.message}`);
      this.o.notify(`⏰ Wecker: ${e.message}`);
      return { error: e.message };
    }
    this.o.log(`Wecker ${a.time}: ${a.source.name || a.source.kind} (Lautstärke ${startVol} → ${target} % in ${a.ramp} min)`);
    this.o.notify(`⏰ Wecker: ${a.source.name || 'Musik'}`);
    if (a.ramp > 0 && target > startVol) this.startRamp(startVol, target, a.ramp * 60_000);
    return { started: true };
  }

  /** Lautstärke in kleinen Schritten anheben; hört auf, sobald jemand selbst an der Lautstärke dreht. */
  startRamp(from, to, ms, stepMs = 10_000) {
    const t0 = Date.now();
    let last = from;
    const step = async () => {
      if (!this.ramp) return;
      const cur = await this.o.getVolume().catch(() => null);
      if (cur != null && Math.abs(cur - last) > 2) { this.o.log('Wecker: Lautstärke von Hand geändert – langsames Lauterwerden beendet'); this.stopRamp(); return; }
      const f = Math.min(1, (Date.now() - t0) / ms);
      last = Math.round(from + (to - from) * f);
      await this.o.setVolume(last).catch(() => {});
      if (f >= 1) this.stopRamp();
    };
    this.ramp = setInterval(() => { step().catch(() => {}); }, stepMs);
    this.ramp.unref?.();
  }

  stopRamp() { clearInterval(this.ramp); this.ramp = null; }
}

module.exports = { Alarms, checkAlarm, nextTime, label, SOURCE_KINDS, MAX };
