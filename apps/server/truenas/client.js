// TrueNAS-Schnittstelle (JSON-RPC 2.0 über WebSocket, TrueNAS 25.04+ „/api/current“).
// Sicherheit (Machbarkeitsprobe P3): TrueNAS sperrt einen API-Schlüssel sofort, wenn er über eine
// unverschlüsselte Verbindung im Netz benutzt wird. StackPilot läuft im Host-Netz und spricht
// TrueNAS deshalb nur über die eigene Loopback-Adresse an (ws://127.0.0.1) oder über wss://.
const DEFAULT_URL = "ws://127.0.0.1/api/current";

/** Nur Loopback ohne TLS; alles andere nur mit wss:// (sonst wäre der Schlüssel verbrannt). */
export function safeUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.pathname !== "/api/current" || u.username || u.password || u.search) return false;
  if (u.protocol === "wss:") return true;
  return u.protocol === "ws:" && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
}

const shortError = (e) =>
  String(e?.data?.reason || e?.message || "Unbekannter Fehler").split("\n")[0].slice(0, 300);

export class TrueNasClient {
  /**
   * @param {object} o
   * @param {string} [o.url]          Adresse der TrueNAS-API (Standard: ws://127.0.0.1/api/current)
   * @param {() => string} o.apiKey   liefert den Schlüssel erst beim Anmelden (nie gespeichert/geloggt)
   * @param {Function} [o.WebSocket]  austauschbar für Tests
   */
  constructor({ url = DEFAULT_URL, apiKey, WebSocket: WS = globalThis.WebSocket, timeoutMs = 30000 } = {}) {
    if (!safeUrl(url)) throw Error("TrueNAS-Adresse unsicher: nur ws://127.0.0.1 oder wss:// (sonst sperrt TrueNAS den Schlüssel).");
    if (typeof apiKey !== "function") throw Error("TrueNAS-Schlüssel fehlt.");
    this.url = url; this.apiKey = apiKey; this.WS = WS; this.timeoutMs = timeoutMs;
    this.ws = null; this.next = 0; this.pending = new Map(); this.ready = null;
  }

  connect() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const ws = new this.WS(this.url);
      this.ws = ws;
      const fail = (msg) => { this.ready = null; reject(Error(msg)); };
      ws.onerror = () => fail("TrueNAS nicht erreichbar.");
      ws.onclose = () => {
        for (const p of this.pending.values()) p.reject(Error("Verbindung zu TrueNAS getrennt."));
        this.pending.clear(); this.ready = null; this.ws = null;
      };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        const p = m && this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id); clearTimeout(p.timer);
        if (m.error) p.reject(Object.assign(Error(shortError(m.error)), { code: m.error?.data?.errname || m.error?.code }));
        else p.resolve(m.result);
      };
      ws.onopen = async () => {
        try {
          const ok = await this.raw("auth.login_with_api_key", [this.apiKey()]);
          if (ok !== true) { ws.close(); return fail("TrueNAS-Anmeldung mit dem Schlüssel fehlgeschlagen (gesperrt oder falsch?)."); }
          resolve(this);
        } catch (e) { ws.close(); fail(`TrueNAS-Anmeldung fehlgeschlagen: ${e.message}`); }
      };
    });
    return this.ready;
  }

  raw(method, params = []) {
    return new Promise((resolve, reject) => {
      if (!this.ws) return reject(Error("Keine Verbindung zu TrueNAS."));
      const id = ++this.next;
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error(`TrueNAS antwortet nicht (${method}).`)); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  async call(method, params = []) {
    await this.connect();
    return this.raw(method, params);
  }

  /** Auftrag starten und bis zum Ende warten (app.create, app.update, app.delete …). */
  async job(method, params = [], { timeoutMs = 15 * 60000, pollMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const id = await this.call(method, params);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const [j] = await this.call("core.get_jobs", [[["id", "=", id]]]);
      if (j && ["SUCCESS", "FAILED", "ABORTED"].includes(j.state)) {
        if (j.state === "SUCCESS") return j.result;
        throw Error(`TrueNAS-Auftrag ${method} ${j.state === "ABORTED" ? "abgebrochen" : "fehlgeschlagen"}: ${String(j.error || "").split("\n")[0].slice(0, 300)}`);
      }
      await sleep(pollMs);
    }
    throw Error(`TrueNAS-Auftrag ${method} dauert zu lange.`);
  }

  close() { this.ws?.close(); }
}
