'use strict';
// Musik-Profile am Fernseher: „Wer hört?“ – je Profil ein Navidrome-Nutzer. Herzen, Hörzahlen, Mixe,
// Smart-Playlists und das Hörprotokoll gehören der Person, die gerade als Profil gewählt ist.
// Passwörter bleiben in der Couchdeck-Konfiguration (Rechte 600) und gehen nie an die Oberfläche.
const crypto = require('crypto');
const { Navidrome } = require('./navidrome');

class MusicProfiles {
  /**
   * @param o.config config.js (get/update)
   * @param o.makeClient (opts) => Navidrome – für Tests austauschbar
   */
  constructor({ config, makeClient = (o) => new Navidrome(o), log = () => {} }) {
    this.config = config;
    this.makeClient = makeClient;
    this.log = log;
    this.clients = new Map(); // Profil-ID → Navidrome
  }

  get settings() { return this.config.get().navidrome || {}; }
  get url() { return this.settings.url || null; }
  /** Navidrome eingerichtet (Adresse da und mindestens ein Profil)? Sonst Musik wie bisher über Jellyfin. */
  get enabled() { return !!(this.url && this.list().length); }

  list() { return (this.settings.profiles || []).filter((p) => p && p.id && p.user); }
  /** Für die Oberfläche: ohne Passwort. */
  publicList() {
    const active = this.active()?.id || null;
    return this.list().map((p) => ({ id: p.id, name: p.name, user: p.user, isAdmin: !!p.isAdmin, active: p.id === active, listenUser: p.listenUser || p.user }));
  }

  active() {
    const list = this.list();
    return list.find((p) => p.id === this.settings.active) || list[0] || null;
  }

  client(profile = this.active()) {
    if (!profile || !this.url) return null;
    const key = `${profile.id}|${this.url}|${profile.user}`;
    let c = this.clients.get(profile.id);
    if (!c || c.key !== key) {
      c = this.makeClient({ url: this.url, user: profile.user, password: profile.password, log: this.log });
      c.key = key;
      this.clients.set(profile.id, c);
    }
    return c;
  }

  /** Ein Admin-Profil (für Playlist-Freigaben an andere Nutzer). */
  adminClient() {
    const p = this.list().find((x) => x.isAdmin);
    return p ? this.client(p) : null;
  }

  /** Profil anlegen: Anmeldung bei Navidrome prüfen, dann speichern. */
  async add({ name, user, password, url }) {
    const u = String(user || '').trim();
    if (!u || !password) throw new Error('Bitte Navidrome-Name und Passwort eingeben.');
    if (url) this.config.update({ navidrome: { url: String(url).trim().replace(/\/$/, '') } });
    if (!this.url) throw new Error('Navidrome-Adresse fehlt (COUCHDECK_NAVIDROME_URL).');
    if (this.list().some((p) => p.user.toLowerCase() === u.toLowerCase())) throw new Error(`Für „${u}“ gibt es schon ein Profil.`);
    const probe = this.makeClient({ url: this.url, user: u, password, log: this.log });
    const me = await probe.login();
    await probe.ping();
    const profile = {
      id: crypto.randomBytes(6).toString('hex'), name: String(name || me.name || u).trim().slice(0, 40) || u,
      user: u, password, isAdmin: !!me.isAdmin, ndUserId: me.id, listenUser: u.toLowerCase(),
    };
    const profiles = [...this.list(), profile];
    this.config.update({ navidrome: { profiles, active: this.settings.active || profile.id } });
    this.log(`Musik-Profil „${profile.name}“ angelegt (Navidrome-Nutzer ${u}${profile.isAdmin ? ', Admin' : ''})`);
    return this.publicList();
  }

  remove(id) {
    const profiles = this.list().filter((p) => p.id !== id);
    this.clients.delete(id);
    const active = this.settings.active === id ? (profiles[0]?.id || null) : this.settings.active;
    this.config.update({ navidrome: { profiles, active } });
    return this.publicList();
  }

  setActive(id) {
    if (!this.list().some((p) => p.id === id)) throw new Error('Unbekanntes Profil.');
    this.config.update({ navidrome: { active: id } });
    return this.publicList();
  }
}

module.exports = { MusicProfiles };
