'use strict';
// Maus: welche Taste was tut – eine Stelle für Oberfläche und Player. Grundidee (seit 0.29, Max): Rechtsklick = eine Ebene
// zurück, Daumen hinten = Menü, Daumen vorn = mehr dazu. Rechtsklick und Daumentasten sind belegbar; das Rad ist fest.

const DEFAULTS = { right: 'back', back: 'menu', forward: 'info', swap: false };
/** Belegbare Funktionen der Daumentasten. */
const FUNCTIONS = ['back', 'info', 'menu', 'pause', 'pip', 'seek-back', 'seek-forward'];
const FIXED = new Map([['middle', 'pip']]);

/** Funktion einer Taste nach den Einstellungen; Unbekanntes gilt als Vorgabe, fremde Tasten als null. */
function functionOf(button, settings) {
  if (FIXED.has(button)) return FIXED.get(button);
  if (!['right', 'back', 'forward'].includes(button)) return null;
  const s = { ...DEFAULTS, ...(settings || {}) };
  const key = s.swap && button !== 'right' ? { back: 'forward', forward: 'back' }[button] : button;
  return FUNCTIONS.includes(s[key]) ? s[key] : DEFAULTS[key];
}

/**
 * Was eine Maustaste über dem Player-Fenster auslöst.
 * Im Vollbild: 'back' | 'info' | 'menu' | 'pause' | 'pip-enter' | 'seek-back' | 'seek-forward'
 * Als kleines Video (pip): 'ui-back' | 'ui-info' | 'ui-menu' (gehen an die Oberfläche) | 'pip-exit' | …
 * Nie 'stop': Beenden geht nur über „zurück“ mit Rückfrage oder den Knopf.
 */
function playerAction(button, { pip = false } = {}, settings) {
  const fn = functionOf(button, settings);
  if (!fn) return null;
  if (fn === 'pip') return pip ? 'pip-exit' : 'pip-enter';
  if (pip && ['back', 'info', 'menu'].includes(fn)) return `ui-${fn}`;
  return fn;
}

/**
 * Alte Einstellung (bis 0.28: rechts fest Menü, Daumen hinten Zurück) auf die neue Aufteilung heben – nur, wenn der
 * Rechtsklick noch nie belegt wurde. Wer „hinten = Zurück“ hatte, bekommt Zurück auf rechts und das Menü auf hinten.
 * Gibt die geänderten Felder zurück oder null.
 */
function migrate(settings) {
  const s = settings || {};
  if (s.right) return null;
  if (s.back === 'back' || s.back == null) return { right: 'back', back: 'menu' };
  return { right: 'menu' }; // Daumen hinten war schon anders belegt: Rechtsklick bleibt wie bisher
}

module.exports = { functionOf, playerAction, migrate, DEFAULTS, FUNCTIONS };
