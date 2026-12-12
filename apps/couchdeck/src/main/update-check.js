'use strict';
// „Update verfügbar“: fragt zweimal am Tag die veröffentlichte Couchdeck-Version im öffentlichen Repository ab
// (nur eine Datei von GitHub, keine Angaben über dieses Gerät außer der üblichen Verbindung). Abschaltbar über
// ui.updateCheck. Eingespielt wird nicht automatisch – auf dem NAS über die App (Bild :stable neu holen).
const https = require('https');

const SOURCE = 'https://raw.githubusercontent.com/max-lec4000/stackpilot-next/main/apps/couchdeck/package.json';
const EVERY_MS = 12 * 3600_000;

/** Versionen vergleichen ('0.23.0' < '0.23.1' < '0.24.0'); nicht lesbare Teile zählen als 0. */
function newer(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

function fetchJson(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'couchdeck-update-check' }, timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 200_000) req.destroy(new Error('zu groß')); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', reject);
  });
}

class UpdateCheck {
  /** current: laufende Version; enabled(): Einstellung; onFound(info): einmal je neuer Version. */
  constructor({ current, enabled = () => true, onFound = () => {}, fetch = fetchJson, log = () => {} } = {}) {
    this.current = current;
    this.enabled = enabled;
    this.onFound = onFound;
    this.fetch = fetch;
    this.log = log;
    this.latest = null;
    this.checkedAt = 0;
    this.error = null;
    this.announced = null;
    this.timer = null;
  }

  state() {
    return {
      version: this.current, latest: this.latest, update: !!(this.latest && newer(this.latest, this.current)),
      checkedAt: this.checkedAt || null, enabled: !!this.enabled(), error: this.error,
    };
  }

  async check() {
    if (!this.enabled()) return this.state();
    try {
      const pkg = await this.fetch(SOURCE);
      if (typeof pkg?.version !== 'string' || !/^\d+\.\d+\.\d+/.test(pkg.version)) throw new Error('keine Versionsangabe');
      this.latest = pkg.version;
      this.error = null;
    } catch (e) {
      this.error = e.message;
      this.log('Update-Prüfung:', e.message);
    }
    this.checkedAt = Date.now();
    const st = this.state();
    if (st.update && this.announced !== st.latest) { this.announced = st.latest; this.onFound(st); }
    return st;
  }

  start(firstDelayMs = 120_000) {
    clearTimeout(this.timer);
    const run = () => { this.check().catch(() => {}); this.timer = setTimeout(run, EVERY_MS); this.timer.unref?.(); };
    this.timer = setTimeout(run, firstDelayMs);
    this.timer.unref?.();
  }

  stop() { clearTimeout(this.timer); }
}

module.exports = { UpdateCheck, newer, SOURCE };
