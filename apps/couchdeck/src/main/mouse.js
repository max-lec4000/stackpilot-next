'use strict';
// Maus: welche Taste was tut – eine Stelle für Oberfläche und Player. Grundidee: Daumen hinten = eine Ebene zurück,
// Daumen vorn = mehr dazu. Beide Daumentasten sind in den Einstellungen belegbar; rechts und Rad sind fest.

const DEFAULTS = { back: 'back', forward: 'info', swap: false };
/** Belegbare Funktionen der Daumentasten. */
const FUNCTIONS = ['back', 'info', 'menu', 'pause', 'pip', 'seek-back', 'seek-forward'];
const FIXED = new Map([['right', 'menu'], ['middle', 'pip']]);

/** Funktion einer Taste nach den Einstellungen; Unbekanntes gilt als Vorgabe, fremde Tasten als null. */
function functionOf(button, settings) {
  if (FIXED.has(button)) return FIXED.get(button);
  if (button !== 'back' && button !== 'forward') return null;
  const s = { ...DEFAULTS, ...(settings || {}) };
  const key = s.swap ? { back: 'forward', forward: 'back' }[button] : button;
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

module.exports = { functionOf, playerAction, DEFAULTS, FUNCTIONS };
