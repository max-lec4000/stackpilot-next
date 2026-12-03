#!/bin/bash
# Hörprotokoll mit echtem Navidrome (gleiche Fassung wie auf Hexmax) in der Test-VM prüfen:
# Navidrome meldet Wiedergaben eines Nutzers per ListenBrainz-Schnittstelle an das Hörprotokoll.
#   bash scripts/testvm/hoerprotokoll-navidrome-check.sh      (als ubuntu, sudo für docker)
# Räumt Container, Abbild-unabhängige Testdaten und Prozesse am Ende auf. Kein Ton, nichts nach außen.
set -u
[ "$(hostname)" = sp-test ] || { echo "Nur in der Test-VM"; exit 2; }
ND_IMAGE=${ND_IMAGE:-deluan/navidrome:0.65.0}
REPO=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d); chmod 755 "$T"
ND=hoer-nd-test; PORT_ND=14533; PORT_H=14180
fails=0
ok() { echo "✓ $1"; }
bad() { echo "✗ $1"; fails=$((fails + 1)); }
cleanup() {
  sudo docker rm -f "$ND" >/dev/null 2>&1
  kill "$HP" 2>/dev/null
  sudo rm -rf "$T"
}
trap cleanup EXIT

# 1) Zwei kurze Testtitel mit Tags (ffmpeg aus dem Jellyfin-Abbild der VM, nur lesend genutzt)
mkdir -p "$T/music/Testband/Testalbum" "$T/data"
FF_IMG=$(sudo docker inspect -f '{{.Config.Image}}' stackpilot-jellyfin-1 2>/dev/null)
for n in 1 2; do
  sudo docker run --rm --user "$(id -u):$(id -g)" --entrypoint /usr/lib/jellyfin-ffmpeg/ffmpeg -v "$T/music:/m" "$FF_IMG" -loglevel error \
    -f lavfi -i "sine=frequency=$((300 + n * 100)):duration=30" -metadata title="Testlied $n" -metadata artist=Testband \
    -metadata album=Testalbum -metadata track=$n "/m/Testband/Testalbum/0$n.flac" || { bad "Testtitel erzeugen"; exit 1; }
done
ok "Testtitel erzeugt"

# 2) Hörprotokoll starten (wie im Couchdeck-Container, hier mit dem Node der VM)
export HOERPROTOKOLL_DIR="$T/hoer"
TOKEN=$(node "$REPO/apps/couchdeck/src/main/hoerprotokoll.js" add-user testmax | sed -n '/^[A-Za-z0-9_-]\{20,\}$/p')
[ -n "$TOKEN" ] && ok "Nutzer angelegt" || bad "Nutzer anlegen"
HOERPROTOKOLL_PORT=$PORT_H node "$REPO/apps/couchdeck/src/main/hoerprotokoll.js" serve > "$T/hoer.log" 2>&1 &
HP=$!
sleep 1

# 3) Navidrome mit ListenBrainz-Adresse auf das Hörprotokoll (wie die Einstellung auf Hexmax)
sudo docker run -d --name "$ND" --add-host=host.docker.internal:host-gateway -p "127.0.0.1:$PORT_ND:4533" \
  -v "$T/music:/music:ro" -v "$T/data:/data" --user "$(id -u):$(id -g)" \
  -e ND_LISTENBRAINZ_ENABLED=true -e "ND_LISTENBRAINZ_BASEURL=http://host.docker.internal:$PORT_H/1/" \
  -e ND_SCANSCHEDULE=0 -e ND_LOGLEVEL=info "$ND_IMAGE" >/dev/null || { bad "Navidrome starten"; exit 1; }
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT_ND/ping" >/dev/null 2>&1 && break; sleep 1; done
ok "Navidrome $(sudo docker exec "$ND" /app/navidrome --version 2>/dev/null | cut -d' ' -f1) läuft"

node - "$PORT_ND" "$TOKEN" "$HOERPROTOKOLL_DIR" <<'NODE'
const [port, token, dir] = process.argv.slice(2);
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (m) => console.log('✓ ' + m); const bad = (m) => { console.log('✗ ' + m); fails++; };
(async () => {
  const pass = crypto.randomBytes(12).toString('hex');
  let r = await fetch(base + '/auth/createAdmin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'testmax', password: pass }) });
  const auth = await r.json();
  if (!auth.token) { bad('Navidrome-Admin anlegen'); process.exit(1); }
  const H = { 'Content-Type': 'application/json', 'x-nd-authorization': `Bearer ${auth.token}` };
  // Bibliothek einlesen (Subsonic startScan) und auf die Titel warten
  const sub = (p, q = '') => fetch(`${base}/rest/${p}?u=testmax&p=${pass}&v=1.16.1&c=hoertest&f=json${q}`).then((x) => x.json());
  await sub('startScan');
  let songs = [];
  for (let i = 0; i < 40 && songs.length < 2; i++) { await sleep(1000); songs = (await sub('search3', '&query=Testlied&songCount=10'))['subsonic-response']?.searchResult3?.song || []; }
  songs.length >= 2 ? ok('Navidrome kennt die Testtitel') : bad('Titel nicht eingelesen');
  // Nutzer verknüpft ListenBrainz-Token (wie unter Persönlich → Scrobble zu ListenBrainz)
  r = await fetch(base + '/api/listenbrainz/link', { method: 'PUT', headers: H, body: JSON.stringify({ token }) });
  const link = await r.json().catch(() => ({}));
  r.ok && link.status === true ? ok(`Token in Navidrome verknüpft (Nutzer laut Hörprotokoll: ${link.user})`) : bad('Token verknüpfen: ' + r.status + ' ' + JSON.stringify(link));
  // Wiedergabe melden wie eine Handy-App (Subsonic scrobble, submission=true)
  const song = songs[0];
  const t = Date.now() - 60000;
  const s = await sub('scrobble', `&id=${song.id}&submission=true&time=${t}`);
  s['subsonic-response']?.status === 'ok' ? ok('Navidrome nimmt die Wiedergabe an') : bad('scrobble');
  // Navidrome sendet gepuffert – bis zu 60 s warten
  let entry = null;
  for (let i = 0; i < 60 && !entry; i++) {
    await sleep(1000);
    const d = path.join(dir, 'wiedergaben', 'testmax');
    try { for (const f of fs.readdirSync(d)) for (const l of fs.readFileSync(path.join(d, f), 'utf8').split('\n')) if (l) entry = JSON.parse(l); } catch { /* noch nichts */ }
  }
  if (!entry) bad('Wiedergabe nicht im Hörprotokoll angekommen');
  else {
    ok(`Im Hörprotokoll: „${entry.track}“ – ${entry.artist} (${entry.album}), ${Math.round((entry.durationMs || 0) / 1000)} s, Client ${entry.client}`);
    entry.user === 'testmax' && entry.track === song.title && Math.abs(entry.at * 1000 - t) < 5000 ? ok('Nutzer, Titel und Zeitpunkt stimmen') : bad('Inhalt stimmt nicht: ' + JSON.stringify(entry));
  }
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('✗ Abbruch: ' + e.message); process.exit(1); });
NODE
[ $? -eq 0 ] || fails=$((fails + 1))
grep -q "Wiedergabe(n) von testmax" "$T/hoer.log" && ok "Protokoll des Empfängers" || bad "Empfänger-Log"
echo
[ "$fails" -eq 0 ] && echo "Hörprotokoll + Navidrome: alles ok" || { echo "Hörprotokoll + Navidrome: $fails Fehler"; sudo docker logs "$ND" 2>&1 | grep -i listenbrainz | tail -5; }
exit "$fails"
