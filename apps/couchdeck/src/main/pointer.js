'use strict';
// Zeiger am Fernseher, gesteuert vom Touchpad der Weboberfläche (wie eine Maus): relative Bewegung, Klick,
// Rechtsklick (= Zurück in der Oberfläche) und Mausrad. Die Ereignisse gehen als echte Mausereignisse an das
// Couchdeck-Fenster (Hover, Klick, Scrollen wie mit einer angesteckten Maus); die Oberfläche zeichnet den Zeiger.

const LIMIT = 2000; // größte Bewegung je Nachricht (Pixel)

class Pointer {
  /**
   * @param {object} o
   * @param {() => (Electron.WebContents|null)} o.wc   Inhalt des Couchdeck-Fensters
   * @param {() => {width:number,height:number}} o.size Größe des Fensterinhalts
   * @param {(ch:string, p:any) => void} o.send       Nachricht an die Oberfläche (Zeiger zeichnen)
   * @param {() => boolean} o.usable                  false, wenn ein Video im Vollbild über der Oberfläche liegt
   */
  constructor(o) {
    this.o = o;
    this.x = null; this.y = null;
  }

  usable() {
    return !!this.o.wc() && this.o.usable();
  }

  /** Beginnt beim ersten Gebrauch in der Bildmitte, sonst dort, wo der Zeiger zuletzt war. */
  place() {
    const { width, height } = this.o.size();
    if (this.x == null) { this.x = width / 2; this.y = height / 2; }
    this.x = Math.min(Math.max(this.x, 0), width - 1);
    this.y = Math.min(Math.max(this.y, 0), height - 1);
    return { x: Math.round(this.x), y: Math.round(this.y) };
  }

  move(dx, dy) {
    if (!this.usable()) return false;
    this.place();
    this.x += clamp(dx); this.y += clamp(dy);
    const p = this.place();
    this.o.wc().sendInputEvent({ type: 'mouseMove', ...p });
    this.o.send('pointer', { ...p, show: true });
    return true;
  }

  click(button = 'left') {
    if (!this.usable()) return false;
    const p = this.place();
    // Zwei Finger = Zurück (macht die Oberfläche). Kein echter Rechtsklick: der öffnet dort das Menü zur Kachel.
    if (button === 'right') { this.o.send('pointer', { ...p, show: true, click: button }); return true; }
    const wc = this.o.wc();
    wc.sendInputEvent({ type: 'mouseMove', ...p });
    wc.sendInputEvent({ type: 'mouseDown', ...p, button, clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', ...p, button, clickCount: 1 });
    this.o.send('pointer', { ...p, show: true, click: button });
    return true;
  }

  /**
   * Mausrad; dx/dy wie die Fingerbewegung (natürliches Scrollen: Finger nach oben = Inhalt läuft nach oben).
   * Electron liefert synthetische Mausrad-Ereignisse nicht verlässlich aus – die Oberfläche schickt deshalb selbst
   * ein wheel-Ereignis an das Element unter dem Zeiger und scrollt, wenn es niemand abfängt.
   */
  wheel(dx, dy) {
    if (!this.usable()) return false;
    const p = this.place();
    this.o.send('pointer-wheel', { ...p, dx: -clamp(dx) || 0, dy: -clamp(dy) || 0 });
    this.o.send('pointer', { ...p, show: true });
    return true;
  }
}

function clamp(v) {
  return Math.max(-LIMIT, Math.min(LIMIT, Math.round(Number(v) || 0)));
}

module.exports = { Pointer, LIMIT };
