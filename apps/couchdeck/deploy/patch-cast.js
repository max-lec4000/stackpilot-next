'use strict';
// Korrigiert yt-cast-receiver 2.1.0 nach `npm ci` (Abbild und install.sh). Aufruf: node patch-cast.js <Ordner der Bibliothek>
//
// 1. Seit Mitte Dezember 2026 nimmt YouTube einen Empfänger nur noch mit „screenIdSecret“ an (sonst 403 „Invalid or
//    missing screen id secret“). Das Geheimnis kommt zusammen mit der Bildschirm-Kennung und gehört zu jeder Anfrage.
//    Vorlage: https://github.com/patrickkfkan/yt-cast-receiver/pull/12 (MIT), noch nicht veröffentlicht.
// 2. Scheitert die Anmeldung oder fällt das Internet aus, wollte end() sich trotzdem bei YouTube abmelden. Ohne Sitzung
//    schlug das fehl, löste eine neue Anmeldung aus – und so endlos weiter, ohne Pause.
//
// Jede Stelle muss genau so oft vorkommen wie erwartet, sonst wird nichts geschrieben und der Bau bricht ab.
const fs = require('fs');
const path = require('path');

const VERSION = '2.1.0';
const get = (name) => `__classPrivateFieldGet(this, _${name}, "f")`;
const SCREEN = get('Session_screen');
const BIND = get('Session_bindParams');
const GENERATE = `${SCREEN}.id = await __classPrivateFieldGet(this, _Session_instances, "m", _Session_generateScreenId).call(this);`;
const secretParams = (screen) => `...(${screen}.secret ? { 'screenIdSecret': ${screen}.secret, 'screenId': ${screen}.id, 'enforce_screen_id_secret_validation': 'true' } : {})`;
const PAIRING_SCREEN = get('PairingCodeRequestService_screen');

/** Datei → [gesucht, ersetzt, Anzahl] */
const EDITS = {
  'dist/lib/app/BindParams.js': [
    ['            t: this.t\n        };',
      "            t: this.t,\n            ...(this.screenIdSecret ? { screenIdSecret: this.screenIdSecret, enforce_screen_id_secret_validation: 'true' } : {})\n        };", 1],
  ],
  'dist/lib/app/PairingCodeRequestService.js': [
    [`'device_id': ${get('PairingCodeRequestService_bindParams')}.id\n`,
      `'device_id': ${get('PairingCodeRequestService_bindParams')}.id,\n        ${secretParams(PAIRING_SCREEN)}\n`, 1],
  ],
  'dist/lib/app/Session.js': [
    // Kennung ohne Geheimnis (von früher gemerkt) nicht mehr verwenden: es wird eine neue geholt
    [`if (storedMdxContext?.screenId) {\n                ${SCREEN}.id = storedMdxContext.screenId;`,
      `if (storedMdxContext?.screenId && storedMdxContext.screenIdSecret) {\n                ${SCREEN}.id = storedMdxContext.screenId;\n                ${SCREEN}.secret = ${BIND}.screenIdSecret = storedMdxContext.screenIdSecret;`, 1],
    [GENERATE, `${GENERATE}\n                ${BIND}.screenIdSecret = ${SCREEN}.secret;`, 2],
    ['const url = URLS.GENERATE_SCREEN_ID;', 'const url = `${URLS.GENERATE_SCREEN_ID}?enable_screen_id_secret_generation=true`;', 1],
    ['const screenId = await response.text();',
      `const { screenId, screenIdSecret } = JSON.parse(await response.text());\n        if (!screenId || !screenIdSecret) throw new Error('Antwort ohne Kennung oder Geheimnis');\n        ${SCREEN}.secret = screenIdSecret;`, 1],
    [`'device_id': ${BIND}.id\n`, `'device_id': ${BIND}.id,\n            ${secretParams(SCREEN)}\n`, 1],
    [`screenId: ${SCREEN}.id\n    };`, `screenId: ${SCREEN}.id,\n        screenIdSecret: ${SCREEN}.secret\n    };`, 1],
    // Abmelden nur mit vollständiger Sitzung (toQueryString wirft sonst), keine spätere Erneuerung einer beendeten Sitzung
    ['                await this.sendMessage(new Message.LoungeScreenDisconnected());',
      `                __classPrivateFieldGet(this, _Session_instances, "m", _Session_clearLoungeTokenRefreshTimer).call(this);\n                ${BIND}.toQueryString('rpc');\n                ${get('Session_taskQueue')}.setAutoStart(true);\n                await this.sendMessage(new Message.LoungeScreenDisconnected());`, 1],
  ],
};

function patch(dir) {
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (version !== VERSION) throw new Error(`yt-cast-receiver ${version} statt ${VERSION} – Korrektur prüfen`);
  const out = Object.entries(EDITS).map(([file, edits]) => {
    const full = path.join(dir, file);
    let text = fs.readFileSync(full, 'utf8');
    for (const [from, to, count] of edits) {
      const parts = text.split(from);
      if (parts.length - 1 !== count) throw new Error(`${file}: Stelle ${parts.length - 1}× statt ${count}× gefunden: ${from.trim().slice(0, 90)}`);
      text = parts.join(to);
    }
    return [full, text];
  });
  for (const [full, text] of out) fs.writeFileSync(full, text);
}

module.exports = { patch };
if (require.main === module) {
  try { patch(process.argv[2]); console.log('yt-cast-receiver: Korrektur eingesetzt'); } catch (e) { console.error(e.message); process.exit(1); }
}
