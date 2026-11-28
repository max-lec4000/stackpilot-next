#!/bin/bash
# StackPilot auf TrueNAS/HexOS aktualisieren (Phase A2, Etappe 7) – läuft als root auf dem NAS, z. B. minütlich
# als TrueNAS-Cronjob. StackPilot selbst hat keine Root-Rechte: Es legt nur eine Anfrage mit dem Ziel-Commit in
# seinen Zustandsordner (update/request.json). Dieses Skript
#   1. nimmt die Anfrage an (nur ein 40-stelliger Commit; Repository steht fest in der Konfiguration),
#   2. holt genau diesen Commit aus dem Repository und prüft das Zustandsformat (stackpilotStateSchema),
#   3. baut das Abbild stackpilot:<commit>, macht einen Schnappschuss des Zustands-Datasets,
#   4. stellt die App auf das neue Abbild um und prüft, ob StackPilot antwortet – sonst zurück zum alten Abbild.
# Fortschritt steht in update/status.json (für StackPilot lesbar). Aufruf:
#   update-stackpilot.sh /pfad/zur/update.conf
# update.conf (root gehört, nicht für StackPilot schreibbar):
#   APP=sp-stackpilot                                   TrueNAS-App-Name von StackPilot
#   STATE=/mnt/fast/Applications/stackpilot/state       Zustandsordner (Host-Pfad)
#   REPO=https://github.com/<besitzer>/stackpilot.git   nur HTTPS
#   PORT=5173                                           Weboberfläche (Host-Netz)
#   WORK=/mnt/fast/Applications/stackpilot/build        Arbeitsordner zum Bauen
set -euo pipefail
umask 022
CONF=${1:?Konfiguration fehlt}
[ "$(id -u)" = 0 ] || { echo "Als root ausführen."; exit 1; }
[ "$(stat -c %u "$CONF")" = 0 ] && [ "$(( 0$(stat -c %a "$CONF") & 022 ))" = 0 ] || { echo "Konfiguration muss root gehören und darf nicht beschreibbar sein."; exit 1; }
# shellcheck disable=SC1090
. "$CONF"
: "${APP:?}" "${STATE:?}" "${REPO:?}" "${WORK:?}"; PORT=${PORT:-5173}
case "$REPO" in https://*) ;; *) echo "Nur HTTPS-Quellen."; exit 1 ;; esac
case "$APP" in sp-*) ;; *) echo "Nur StackPilots eigene App (sp-…)."; exit 1 ;; esac
export PATH=/usr/sbin:/sbin:$PATH
DIR="$STATE/update"
[ -d "$DIR" ] && [ ! -L "$DIR" ] || exit 0
[ -f "$DIR/request.json" ] && [ ! -L "$DIR/request.json" ] || exit 0
exec 9>/run/stackpilot-update.lock
flock -n 9 || exit 0

# Status atomar schreiben: neue Datei (O_EXCL, keine Verknüpfung folgen) und umbenennen – StackPilot gehört der Ordner.
status() {
  python3 - "$DIR" "$1" "$2" "${3:-}" "${TARGET:-}" <<'PY'
import json, os, sys
d, state, phase, message, target = sys.argv[1:6]
tmp = os.path.join(d, ".status.%d.tmp" % os.getpid())
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
with os.fdopen(fd, "w") as f: json.dump({"state": state, "phase": phase, "message": message, "target": target}, f)
os.rename(tmp, os.path.join(d, "status.json"))
PY
}

# Anfrage übernehmen (danach ist sie weg – ein erneuter Klick in StackPilot legt eine neue an)
TARGET=$(python3 -c 'import json,re,sys
v=json.load(open(sys.argv[1]))
t=v.get("target","") if isinstance(v,dict) else ""
print(t if re.fullmatch(r"[a-f0-9]{40}",t) else "")' "$DIR/request.json" 2>/dev/null || true)
[ -n "$TARGET" ] || { rm -f "$DIR/request.json"; status failed "Nicht installiert" "Ungültige Update-Anfrage."; exit 1; }
status running "Anfrage übernommen"
rm -f "$DIR/request.json"

SRC=""
OLD_CONFIG=""
DONE=""   # Status schon gemeldet (kein Merker im Ordner von StackPilot – dem folgt root nicht)
cleanup() { rc=$?; [ -n "$SRC" ] && rm -rf "$SRC"; [ -n "$OLD_CONFIG" ] && rm -f "$OLD_CONFIG" "$OLD_CONFIG.update"
  [ $rc -eq 0 ] || [ -n "$DONE" ] || status failed "Update fehlgeschlagen" "StackPilot läuft mit der bisherigen Version weiter."; }
trap cleanup EXIT

status running "Neue Version wird geladen"
mkdir -p "$WORK"
SRC=$(mktemp -d "$WORK/src.XXXXXX")
GIT_TERMINAL_PROMPT=0 git -C "$SRC" init -q
GIT_TERMINAL_PROMPT=0 git -C "$SRC" fetch -q --depth 1 "$REPO" "$TARGET"
git -C "$SRC" -c advice.detachedHead=false checkout -q FETCH_HEAD
[ "$(git -C "$SRC" rev-parse HEAD)" = "$TARGET" ] || { status failed "Nicht installiert" "Commit stimmt nicht."; exit 1; }

status running "Zustandsformat wird geprüft"
CURRENT_IMAGE=$(midclt call app.config "$APP" | python3 -c 'import json,sys;print(json.load(sys.stdin)["services"]["stackpilot"]["image"])')
schema() { python3 -c 'import json,sys;print(json.load(sys.stdin).get("stackpilotStateSchema"))'; }
OLD_SCHEMA=$(docker run --rm --network none --entrypoint cat "$CURRENT_IMAGE" /app/package.json | schema)
NEW_SCHEMA=$(schema < "$SRC/package.json")
if [ "$OLD_SCHEMA" != "$NEW_SCHEMA" ]; then
  status failed "Nicht installiert" "Die neue Version braucht ein anderes Zustandsformat. Zuerst sichern und gezielt migrieren."
  DONE=1; exit 1
fi

status running "Abbild wird gebaut"
NEW_IMAGE="stackpilot:${TARGET:0:12}"
docker build -q --build-arg "STACKPILOT_COMMIT=$TARGET" -f "$SRC/deploy/truenas/Dockerfile" -t "$NEW_IMAGE" "$SRC" >/dev/null

# Schnappschuss des Zustands, falls er ein eigenes Dataset ist
DS=$(zfs list -H -o name,mountpoint 2>/dev/null | awk -v d="$STATE" '$2==d{print $1}')
[ -n "$DS" ] && zfs snapshot "$DS@vor-update-$(date +%Y%m%d-%H%M%S)"

status running "StackPilot startet mit der neuen Version neu"
OLD_CONFIG=$(mktemp)
midclt call app.config "$APP" > "$OLD_CONFIG"
apply() { python3 - "$1" "$2" <<'PY' > "$1.update"
import json, sys
c = json.load(open(sys.argv[1])); c["services"]["stackpilot"]["image"] = sys.argv[2]
print(json.dumps({"custom_compose_config": c}))
PY
  midclt call -j app.update "$APP" "$(cat "$1.update")" >/dev/null; rm -f "$1.update"; }
healthy() { for _ in $(seq 1 60); do
    running=$(docker inspect "ix-$APP-stackpilot-1" --format '{{.Config.Image}}' 2>/dev/null || true)
    code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)
    [ "$running" = "$1" ] && case "$code" in 200|302) true ;; *) false ;; esac && return 0; sleep 3; done; return 1; }
apply "$OLD_CONFIG" "$NEW_IMAGE"
if ! healthy "$NEW_IMAGE"; then
  status running "Neue Version antwortet nicht – zurück zur bisherigen"
  apply "$OLD_CONFIG" "$CURRENT_IMAGE"
  healthy "$CURRENT_IMAGE" || true
  [ "$NEW_IMAGE" = "$CURRENT_IMAGE" ] || docker rmi "$NEW_IMAGE" >/dev/null 2>&1 || true
  status failed "Zurückgesetzt" "Die neue Version ${TARGET:0:7} startete nicht. StackPilot läuft wieder mit der bisherigen."
  DONE=1; exit 1
fi
# Alte StackPilot-Abbilder aufräumen: das bisherige bleibt als Rückweg, ältere gehen
for img in $(docker images --format '{{.Repository}}:{{.Tag}}' | grep '^stackpilot:' ); do
  [ "$img" = "$NEW_IMAGE" ] || [ "$img" = "$CURRENT_IMAGE" ] || docker rmi "$img" >/dev/null 2>&1 || true
done
status completed "Aktualisiert" "Neue Version ${TARGET:0:7} läuft."
DONE=1
