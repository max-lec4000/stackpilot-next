#!/bin/bash
# Umzugstag (Phase A2/A4): Daten einer App aus der entpackten Gesamtsicherung in die von HexOS installierte
# App übernehmen. Als root auf dem NAS ausführen – StackPilot selbst ändert fremde Apps nie.
#   migrate-app-data.sh <hexos-app> <quelle> <ziel>
#   z. B. migrate-app-data.sh jellyfin /mnt/fast/Applications/stackpilot/import-…/appdata/jellyfin \
#                             /mnt/fast/Applications/jellyfin/config
# Ablauf: App stoppen → Schnappschuss des Ziel-Datasets → Inhalt ersetzen (Ziel vorher als *.vorher-umzug
# daneben) → Besitz 568:568 → bei Jellyfin Bibliothekspfade auf das HexOS-Schema (/movies, /shows, /music)
# → App starten. Rückweg: Ordner *.vorher-umzug zurückbenennen oder Schnappschuss zurückspielen.
set -euo pipefail
APP=${1:?App-Name}; SRC=${2:?Quellordner}; DST=${3:?Zielordner}
[ "$(id -u)" = 0 ] || { echo "Als root ausführen."; exit 1; }
[ -d "$SRC" ] && [ -d "$DST" ] || { echo "Quelle oder Ziel fehlt."; exit 1; }
case "$DST" in /mnt/*) ;; *) echo "Ziel muss unter /mnt liegen."; exit 1 ;; esac
STAMP=$(date +%Y%m%d-%H%M)
state() { midclt call app.query "[[\"name\",\"=\",\"$APP\"]]" | python3 -c 'import json,sys;a=json.load(sys.stdin);print(a[0]["state"] if a else "FEHLT")'; }
[ "$(state)" != FEHLT ] || { echo "App $APP gibt es nicht."; exit 1; }
echo "Stoppe $APP …"; midclt call -j app.stop "$APP" >/dev/null 2>&1
# Schnappschuss nur, wenn das Ziel selbst ein Dataset ist (nicht den ganzen Pool)
DS=$(zfs list -H -o name,mountpoint 2>/dev/null | awk -v d="$DST" '$2==d{print $1}')
if [ -n "$DS" ]; then zfs snapshot "$DS@vor-umzug-$STAMP" && echo "Schnappschuss $DS@vor-umzug-$STAMP"; fi
mv "$DST" "$DST.vorher-umzug-$STAMP" 2>/dev/null && mkdir "$DST" || {
  # Ziel ist selbst ein Dataset (nicht umbenennbar): Inhalt zur Seite legen
  mkdir -p "$DST.vorher-umzug-$STAMP"; find "$DST" -mindepth 1 -maxdepth 1 -exec mv -t "$DST.vorher-umzug-$STAMP" {} +; }
cp -a "$SRC/." "$DST/"
chown -R 568:568 "$DST"
if [ "$APP" = jellyfin ]; then
  for f in "$DST"/root/default/*/*.mblink; do
    [ -f "$f" ] || continue
    sed -i -e 's#^/data/media/movies#/movies#' -e 's#^/data/media/tv#/shows#' -e 's#^/data/media/music#/music#' "$f"
    echo "Bibliothek $(basename "$(dirname "$f")"): $(cat "$f")"
  done
fi
echo "Starte $APP …"; midclt call -j app.start "$APP" >/dev/null 2>&1
echo "Fertig. Zustand: $(state). Bisheriger Inhalt: $DST.vorher-umzug-$STAMP"
