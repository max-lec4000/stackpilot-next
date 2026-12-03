#!/bin/bash
# Couchdeck-App, als Benutzer „apps“ (568): Ton (PipeWire) starten, Grafiktreiber wählen und dann
# dieselbe Startschleife wie auf einem eigenen Rechner (deploy/bash_profile → loop.sh):
# Bildschirm da → Oberfläche in cage, kein Bildschirm → warten oder Musik-Jam ohne Bild.
# Beim Beenden der App (Update, Neustart) wird Couchdeck sauber beendet: Wiedergabe an Jellyfin
# abgemeldet, ein laufender Jam gesichert (er geht nach dem Update weiter).
# Läuft als Prozess 1 des Containers (ohne tini): fängt TERM selbst ab und räumt Kindprozesse ab.
set -u
umask 0027
export HOME=${HOME:-/data}
mkdir -p "$HOME/.config/couchdeck" "$HOME/.config/pipewire/pipewire.conf.d" "$HOME/.local/state" || exit 1
log() { echo "=== $* $(date -Is) ===" >> "$COUCHDECK_LOG"; echo "$*"; }

# Grafik: VA-API-Treiber passend zur GPU (AMD → radeonsi, Intel → iHD)
if [ -z "${LIBVA_DRIVER_NAME:-}" ]; then
  drv=$(basename "$(readlink -f /sys/class/drm/renderD128/device/driver 2>/dev/null)" 2>/dev/null)
  case "$drv" in
    amdgpu|radeon) export LIBVA_DRIVER_NAME=radeonsi; export WLR_DRM_NO_ATOMIC="${WLR_DRM_NO_ATOMIC:-0}" ;;
    i915|xe) export LIBVA_DRIVER_NAME=iHD ;;
  esac
fi
# Ohne Chromium-Sandbox: im Container gibt es weder setuid noch Benutzer-Namensräume.
# Couchdeck zeigt nur die eigene Oberfläche (Jellyfin-/Seerr-Daten als Text, Bilder).
export COUCHDECK_ELECTRON_FLAGS="--no-sandbox ${COUCHDECK_ELECTRON_FLAGS:-}"
# cage/wlroots ohne Sitzungsverwaltung: Geräte direkt öffnen
export LIBSEAT_BACKEND=${LIBSEAT_BACKEND:-noop}
# Auch ohne angeschlossenen Controller starten (Controller kommen später per USB/Bluetooth)
export WLR_LIBINPUT_NO_DEVICES=1

# AirPlay-Ausgänge fest nach Adresse (ohne mDNS im Container): COUCHDECK_AIRPLAY="WiiM=192.0.2.5[:7000],…"
RAOP="$HOME/.config/pipewire/pipewire.conf.d/50-couchdeck-raop.conf"
rm -f "$RAOP"
if [ -n "${COUCHDECK_AIRPLAY:-}" ]; then
  {
    echo "# Von run.sh erzeugt (COUCHDECK_AIRPLAY) – Änderungen gehen beim Neustart verloren"
    echo "context.modules = ["
    IFS=',' read -ra entries <<< "$COUCHDECK_AIRPLAY"
    for e in "${entries[@]}"; do
      name=${e%%=*}; addr=${e#*=}; ip=${addr%%:*}; port=7000
      [ "$addr" != "$ip" ] && port=${addr#*:}
      if ! [[ "$name" =~ ^[A-Za-z0-9\ _-]{1,40}$ && "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ && "$port" =~ ^[0-9]{1,5}$ ]]; then
        echo "Ungültiger AirPlay-Eintrag übersprungen: $e" >&2; continue
      fi
      node=$(echo "$name" | tr -c 'A-Za-z0-9\n' '_')
      cat <<EOF
  { name = libpipewire-module-raop-sink
    args = {
      raop.ip = "$ip"
      raop.port = $port
      raop.name = "$name"
      raop.hostname = "$name"
      raop.transport = "udp"
      raop.encryption.type = "auth_setup"
      raop.audio.codec = "PCM"
      stream.props = { node.name = "raop_sink.$node" node.description = "$name (AirPlay)" }
    }
  }
EOF
    done
    echo "]"
  } > "$RAOP"
fi

# Sitzungsbus und PipeWire (startet bei einem Absturz neu)
rm -f "$XDG_RUNTIME_DIR/bus"
dbus-daemon --session --address="unix:path=$XDG_RUNTIME_DIR/bus" --nofork --nopidfile >> "$COUCHDECK_LOG" 2>&1 &
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
keep() { ( while :; do "$@" >> "$COUCHDECK_LOG" 2>&1; sleep 2; done ) & }
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -S "$XDG_RUNTIME_DIR/bus" ] && break; sleep 0.3; done
keep pipewire
keep wireplumber
keep pipewire-pulse
# Hörprotokoll (Wiedergaben je Nutzer für den Rückblick; Navidrome meldet hierher). Aus mit HOERPROTOKOLL_PORT=0
if [ "${HOERPROTOKOLL_PORT:-4180}" != 0 ]; then
  keep env ELECTRON_RUN_AS_NODE=1 HOERPROTOKOLL_DIR="$HOME/hoerprotokoll" HOERPROTOKOLL_PORT="${HOERPROTOKOLL_PORT:-4180}" \
    /opt/couchdeck/electron/electron /opt/couchdeck/app/src/main/hoerprotokoll.js serve
fi
# Musik-Mixe (Navidrome): Smart-Playlists, Tagesmixe und Playlist-Freigaben täglich ab 5 Uhr für alle Musik-Profile.
# Tut nichts, solange kein Profil eingerichtet ist. Aus mit COUCHDECK_MUSIK_MIXE=0
if [ "${COUCHDECK_MUSIK_MIXE:-1}" != 0 ]; then
  keep env ELECTRON_RUN_AS_NODE=1 /opt/couchdeck/electron/electron /opt/couchdeck/app/src/main/music-mixer.js serve
fi

stop() {
  log "App wird beendet – Couchdeck sauber beenden"
  kill -TERM "$LOOP" 2>/dev/null
  # Hauptprozess (Chromium kürzt dessen Befehlszeile auf „electron --ozone…“; Kinder beginnen mit --type)
  pkill -TERM -u "$(id -u)" -f '^/opt/couchdeck/electron/electron --ozone' 2>/dev/null
  for _ in $(seq 1 20); do pgrep -u "$(id -u)" -f '^/opt/couchdeck/electron/electron --ozone' >/dev/null || break; sleep 1; done
  pkill -TERM -u "$(id -u)" -x cage 2>/dev/null
  exit 0
}
trap stop TERM INT

log "Couchdeck-App startet (GPU-Treiber: ${LIBVA_DRIVER_NAME:-unbekannt})"
bash /opt/couchdeck/loop.sh &
LOOP=$!
wait "$LOOP"
log "Startschleife beendet (Code $?)"
