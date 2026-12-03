'use strict';
// Betrieb ohne StackPilot (TrueNAS-App): Adressen aus der Umgebung, Speicher direkt aus den
// Medienordnern, VPN-Proxy ohne Profilwechsel, keine StackPilot-Hinweise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-standalone-'));
process.env.COUCHDECK_CONFIG_DIR = dir;
process.env.COUCHDECK_LINK_DIR = path.join(dir, 'kein-stackpilot');
const config = require('./config');
const system = require('./system');
const { RouteProxy } = require('./youtube-route');
const { Seerr } = require('./seerr');

test('Ohne integration.json: Grundeinstellungen, keine Übergabe, kein VPN-Weg', () => {
  const c = config.get();
  assert.equal(config.integration(), null);
  assert.equal(config.youtubeVpn(), null);
  assert.ok(c.deviceId.startsWith('couchdeck-'));
});

test('Adressen aus der Umgebung', () => {
  const c = { jellyfinUrl: 'http://127.0.0.1:8096', services: { Alt: 'http://127.0.0.1:1/' } };
  const changed = config.applyEnvironment(c, {
    COUCHDECK_JELLYFIN_URL: 'http://127.0.0.1:30013/',
    COUCHDECK_SERVICES: 'Jellyfin=http://127.0.0.1:30013/health, Seerr=http://127.0.0.1:30357/api/v1/status?a=b,kaputt,Böse<x>=http://x/,Leer=ftp://x',
  });
  assert.equal(changed, true);
  assert.equal(c.jellyfinUrl, 'http://127.0.0.1:30013');
  assert.deepEqual(c.services, { Jellyfin: 'http://127.0.0.1:30013/health', Seerr: 'http://127.0.0.1:30357/api/v1/status?a=b' });
  assert.equal(config.applyEnvironment(c, { COUCHDECK_JELLYFIN_URL: 'javascript:alert(1)' }), false);
  assert.equal(c.jellyfinUrl, 'http://127.0.0.1:30013');
});

test('Speicher: eingebundene Medienordner, gleiches Dateisystem zählt einmal', async () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-media-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-media-b-'));
  const one = await system.mediaStorage([a]);
  const two = await system.mediaStorage([a, b, '/gibt/es/nicht']);
  assert.ok(one.media.totalBytes > 0 && one.media.freeBytes > 0);
  assert.deepEqual(two.media, one.media);
  assert.ok(['ok', 'warning', 'critical'].includes(one.media.state));
  assert.equal(await system.mediaStorage(['/gibt/es/nicht']), null);
  assert.equal(await system.mediaStorage([]), null);
  process.env.COUCHDECK_MEDIA_DIRS = `${a}:relativ:${b}`;
  assert.deepEqual(system.mediaDirs(), [a, b]);
  delete process.env.COUCHDECK_MEDIA_DIRS;
});

test('Speicher: ZFS-Datasets eines Pools (freier Platz weicht um ~1 MB ab) zählen einmal – Werte von Hexmax', async () => {
  const fake = {
    '/media/Movies': { type: 0x2fc12fc1, bsize: 1, blocks: 7139169927168, bavail: 7091631685632 },
    '/media/Shows': { type: 0x2fc12fc1, bsize: 1, blocks: 7191012573184, bavail: 7091631685632 },
    '/media/Music': { type: 0x2fc12fc1, bsize: 1, blocks: 7501182533632, bavail: 7091632603136 },
  };
  const fs2 = require('fs');
  const realStat = fs2.promises.stat;
  let dev = 60;
  fs2.promises.stat = async () => ({ dev: (dev += 1) }); // je Dataset ein eigenes Gerät, wie bei ZFS
  try {
    const st = await system.mediaStorage(Object.keys(fake), async (d) => fake[d]);
    assert.equal(st.media.freeBytes, 7091631685632, 'freier Platz nur einmal (~7,09 TB, nicht 14,2)');
    assert.equal(st.media.usedBytes, 47538241536 + 99380887552 + 409549930496);
    assert.deepEqual(st.media.parts.map((p) => p.dir), Object.keys(fake));
    // zwei wirklich getrennte Speicher werden weiter addiert
    const two = await system.mediaStorage(['/media/Movies', '/x'], async (d) => fake[d] || { type: 1, bsize: 1, blocks: 1000e9, bavail: 400e9 });
    assert.equal(two.media.freeBytes, 7091631685632 + 400e9);
  } finally { fs2.promises.stat = realStat; }
});

test('VPN-Proxy ohne Profilwechsel (z. B. Gluetun): POST /next → kein Wechsel, kein Fehler', async () => {
  const srv = http.createServer((req, res) => { res.writeHead(req.method === 'POST' ? 405 : 400); res.end('nein'); });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  try {
    const route = new RouteProxy({ vpn: () => ({ proxy: `http://127.0.0.1:${port}`, token: 'x'.repeat(24) }) });
    assert.deepEqual(await route.rotateVpn(), { rotated: false, profiles: 0 });
  } finally { srv.close(); }
});

test('Seerr ohne StackPilot: keine Einzelfolgen-Hinweise, keine Größengrenze, kein Speicher von StackPilot', async () => {
  const seerr = new Seerr({ token: 'jf-token', userId: 'u1', cfg: { auth: { userName: 'wohnzimmer' } } });
  assert.equal(seerr.managed, false);
  assert.equal(seerr.filmLimit(), null);
  assert.equal(await seerr.managedMedia({ action: 'storage' }), null);
  seerr.request = async () => ({ episodes: [{ episodeNumber: 1, name: 'Pilot' }] });
  const episodes = await seerr.seasonEpisodes({ seriesId: 5, season: 1, requestId: 9, episodeCount: 1 });
  assert.equal(episodes[0].searchBlocker, null);
  // Eigene Seerr-Sitzung: freigegebene Anfragen nicht zurückziehbar anbieten (ginge nur über StackPilot)
  Object.defineProperty(seerr, 'settings', { value: { personal: true, url: 'http://127.0.0.1:1', apiKey: null } });
  assert.equal(seerr.canCancel({ id: 1 }, { requestedBy: { id: 1 }, status: 2 }), false);
  assert.equal(seerr.canCancel({ id: 1 }, { requestedBy: { id: 1 }, status: 1 }), true);
});
