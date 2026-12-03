#!/bin/bash
# Couchdeck ↔ Navidrome gegen ein echtes Navidrome prüfen (nur in der Test-VM sp-test, nur Testdaten, räumt auf).
# Aufruf im Checkout: bash scripts/testvm/couchdeck-navidrome-check.sh
set -u
[ "$(hostname)" = sp-test ] || { echo "Nur in sp-test"; exit 2; }
HERE=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d); chmod 755 "$T"; ND=cd-nd-check; P=14545
trap 'sudo docker rm -f $ND >/dev/null 2>&1; sudo rm -rf "$T"' EXIT
mkdir -p "$T/music/Playlists/Spotify-Export" "$T/data"
FF=$(sudo docker inspect -f '{{.Config.Image}}' stackpilot-jellyfin-1) || { echo "Jellyfin-Abbild (für ffmpeg) fehlt"; exit 2; }
# 24 kurze Testtitel: 2 Genres × 4 Künstler × 3 Titel
cat > "$T/gen.sh" <<'EOF'
n=0
for g in Rock Jazz; do for a in 1 2 3 4; do for t in 1 2 3; do
  n=$((n+1)); d="/m/$g Band $a/Album $a"; mkdir -p "$d"
  /usr/lib/jellyfin-ffmpeg/ffmpeg -loglevel error -f lavfi -i "sine=frequency=$((200+n*20)):duration=6" \
    -metadata title="$g Lied $a.$t" -metadata artist="$g Band $a" -metadata album="Album $a" -metadata genre="$g" \
    -metadata date="$((1980+a*5))" -metadata track=$t "$d/0$t.mp3"
done; done; done
EOF
sudo docker run --rm --user "$(id -u):$(id -g)" --entrypoint /bin/sh -v "$T/music:/m" -v "$T/gen.sh:/gen.sh:ro" "$FF" /gen.sh || exit 1
printf '#EXTM3U\n../../Rock Band 1/Album 1/01.mp3\n../../Jazz Band 2/Album 2/01.mp3\n' > "$T/music/Playlists/Spotify-Export/Sommer.m3u"
printf '#EXTM3U\n../../Rock Band 3/Album 3/02.mp3\n' > "$T/music/Playlists/Spotify-Export/Winter.m3u"
sudo docker run -d --name $ND -p 127.0.0.1:$P:4533 -v "$T/music:/music:ro" -v "$T/data:/data" --user "$(id -u):$(id -g)" \
  -e ND_SCANSCHEDULE=0 -e ND_LOGLEVEL=warn deluan/navidrome:0.65.0 >/dev/null || exit 1
for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:$P/ping >/dev/null 2>&1 && break; sleep 1; done
node "$HERE/scripts/testvm/couchdeck-navidrome-check.cjs" "http://127.0.0.1:$P" "$HERE"
