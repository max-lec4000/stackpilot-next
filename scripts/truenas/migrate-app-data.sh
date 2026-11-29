#!/bin/bash
# Umzugstag (Phase A2/A4): Daten einer App aus der entpackten Gesamtsicherung in die von HexOS installierte
# App übernehmen. Als root auf dem NAS ausführen – StackPilot selbst ändert fremde Apps nie.
#   migrate-app-data.sh <hexos-app> <quelle> <ziel>
#   z. B. migrate-app-data.sh jellyfin /mnt/fast/Applications/stackpilot/import-…/appdata/jellyfin \
#                             /mnt/fast/Applications/jellyfin/config
# Ablauf: App stoppen → Schnappschuss des Ziel-Datasets → Inhalt ersetzen (Ziel vorher als *.vorher-umzug
# daneben) → Besitz 568:568 → bei Jellyfin Bibliothekspfade auf das HexOS-Schema (/movies, /shows, /music)
# → App starten. Rückweg: Ordner *.vorher-umzug zurückbenennen oder Schnappschuss zurückspielen.
# ARR-Apps (radarr, sonarr, prowlarr, lidarr): nur die Datenbank (<app>.db samt -wal/-shm) wird ersetzt –
# config.xml von HexOS (Port, API-Schlüssel, Anmeldung) bleibt. Bazarr: Datenbank + Einstellungen, aber Port,
# Basis-Pfad und API-Schlüssel von HexOS bleiben. Die Pfade (/data/media/… → /movies …) stellt danach StackPilot
# um (Verbindungen herstellen), ohne Dateien zu bewegen.
set -euo pipefail
APP=${1:?App-Name}; SRC=${2:?Quellordner}; DST=${3:?Zielordner}
[ "$(id -u)" = 0 ] || { echo "Als root ausführen."; exit 1; }
[ -d "$SRC" ] && [ -d "$DST" ] || { echo "Quelle oder Ziel fehlt."; exit 1; }
case "$DST" in /mnt/*) ;; *) echo "Ziel muss unter /mnt liegen."; exit 1 ;; esac
STAMP=$(date +%Y%m%d-%H%M)
state() { midclt call app.query "[[\"name\",\"=\",\"$APP\"]]" | python3 -c 'import json,sys;a=json.load(sys.stdin);print(a[0]["state"] if a else "FEHLT")'; }
[ "$(state)" != FEHLT ] || { echo "App $APP gibt es nicht."; exit 1; }
# Bazarr: Einbindungen von Bazarr/Sonarr/Radarr merken, solange sie laufen (für die Pfadzuordnung unten)
[ "$APP" = bazarr ] && export MOUNTS_JSON=$(midclt call app.query '[["name","in",["bazarr","sonarr","radarr"]]]' '{"select":["name","active_workloads"]}' 2>/dev/null || echo '[]')
echo "Stoppe $APP …"; midclt call -j app.stop "$APP" >/dev/null 2>&1
# Schnappschuss nur, wenn das Ziel selbst ein Dataset ist (nicht den ganzen Pool)
DS=$(zfs list -H -o name,mountpoint 2>/dev/null | awk -v d="$DST" '$2==d{print $1}')
if [ -n "$DS" ]; then zfs snapshot "$DS@vor-umzug-$STAMP" && echo "Schnappschuss $DS@vor-umzug-$STAMP"; fi
case "$APP" in
radarr|sonarr|prowlarr|lidarr)
  [ -f "$SRC/$APP.db" ] || { echo "Keine $APP.db in der Quelle."; midclt call -j app.start "$APP" >/dev/null 2>&1; exit 1; }
  [ -f "$DST/config.xml" ] || { echo "Ziel hat keine config.xml – ist das der Konfig-Ordner der HexOS-App?"; midclt call -j app.start "$APP" >/dev/null 2>&1; exit 1; }
  BAK="$DST.vorher-umzug-$STAMP"; mkdir -p "$BAK"
  for f in "$DST/$APP.db" "$DST/$APP.db-wal" "$DST/$APP.db-shm"; do [ -e "$f" ] && cp -R --preserve=timestamps,links "$f" "$BAK/" && rm -f "$f"; done
  for f in "$SRC/$APP.db" "$SRC/$APP.db-wal" "$SRC/$APP.db-shm"; do [ -e "$f" ] && cp -R --preserve=timestamps,links "$f" "$DST/"; done
  [ "$APP" = prowlarr ] && [ -d "$SRC/Definitions/Custom" ] && mkdir -p "$DST/Definitions" && cp -R --preserve=timestamps,links "$SRC/Definitions/Custom" "$DST/Definitions/"
  chown -R 568:568 "$DST"
  echo "$APP: Datenbank übernommen, config.xml von HexOS behalten (Sicherung: $BAK)"
  ;;
bazarr)
  [ -d "$SRC/db" ] && [ -f "$SRC/config/config.yaml" ] && [ -f "$DST/config/config.yaml" ] || { echo "Bazarr: db/ oder config/config.yaml fehlt."; midclt call -j app.start "$APP" >/dev/null 2>&1; exit 1; }
  BAK="$DST.vorher-umzug-$STAMP"; mkdir -p "$BAK"; cp -R --preserve=timestamps,links "$DST/db" "$DST/config" "$BAK/" 2>/dev/null || true
  rm -rf "$DST/db"; cp -R --preserve=timestamps,links "$SRC/db" "$DST/db"
  python3 - "$SRC/config/config.yaml" "$DST/config/config.yaml" <<'PY'
import sys, yaml
src, dst = sys.argv[1:3]
new, old = yaml.safe_load(open(src)), yaml.safe_load(open(dst))
for section, key in (("general", "port"), ("general", "base_url"), ("auth", "apikey")):
    if key in old.get(section, {}): new.setdefault(section, {})[key] = old[section][key]
# Pfadzuordnung: HexOS bindet z. B. Shows in Bazarr als /tv ein, in Sonarr als /shows → Bazarr muss übersetzen
import json, os
mounts = {}
for a in json.loads(os.environ.get("MOUNTS_JSON") or "[]"):
    for c in (a.get("active_workloads") or {}).get("container_details", []):
        for v in c.get("volume_mounts", []):
            if v.get("source", "").startswith("/mnt/") and v.get("destination") not in ("/config", "/downloads"):
                mounts.setdefault(a["name"], {})[v["source"]] = v["destination"].rstrip("/")
baz = mounts.get("bazarr", {})
for arr, key in (("sonarr", "path_mappings"), ("radarr", "path_mappings_movie")):
    pairs = [[d, baz[s]] for s, d in mounts.get(arr, {}).items() if s in baz and baz[s] != d]
    if pairs:
        new.setdefault("general", {})[key] = pairs
        print(f"Bazarr: Pfadzuordnung {arr}: " + ", ".join(f"{a} → {b}" for a, b in pairs))
with open(dst + ".tmp", "w") as f: yaml.safe_dump(new, f, sort_keys=False)
PY
  mv "$DST/config/config.yaml.tmp" "$DST/config/config.yaml"
  chown -R 568:568 "$DST"
  echo "bazarr: Datenbank + Einstellungen übernommen, Port/Basis-Pfad/API-Schlüssel von HexOS behalten (Sicherung: $BAK)"
  ;;
*)
  mv "$DST" "$DST.vorher-umzug-$STAMP" 2>/dev/null && mkdir "$DST" || {
    # Ziel ist selbst ein Dataset (nicht umbenennbar): Inhalt zur Seite legen
    mkdir -p "$DST.vorher-umzug-$STAMP"; find "$DST" -mindepth 1 -maxdepth 1 -exec mv -t "$DST.vorher-umzug-$STAMP" {} +; }
  cp -R --preserve=timestamps,links "$SRC/." "$DST/"
  chown -R 568:568 "$DST"
  ;;
esac
if [ "$APP" = jellyfin ]; then
  for f in "$DST"/root/default/*/*.mblink; do
    [ -f "$f" ] || continue
    sed -i -e 's#^/data/media/movies#/movies#' -e 's#^/data/media/tv#/shows#' -e 's#^/data/media/music#/music#' "$f"
    echo "Bibliothek $(basename "$(dirname "$f")"): $(cat "$f")"
  done
fi
echo "Starte $APP …"; midclt call -j app.start "$APP" >/dev/null 2>&1
echo "Fertig. Zustand: $(state). Bisheriger Inhalt: $DST.vorher-umzug-$STAMP"
