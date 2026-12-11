#!/usr/bin/env bash
# Teil in der VM von couchdeck-check-test-ubuntu.sh (läuft in test-ubuntu, Quellen in ~/cd-test).
#   bash ~/cd-test/scripts/testvm/couchdeck-check-test-ubuntu-vm.sh [--mit-entdecken] [--behalte-abbild] [--ohne-bilder]
# Unit-Tests → Abbild bauen → Test-Jellyfin (Fixture) → Containerprüfung (Bildschirmfotos nach
# ~/cd-test-bilder) → aufräumen (Test-Jellyfin, Laufordner, Abbild couchdeck:cdtest).
# Jellyfin-/Navidrome-Abbilder und der Docker-Bau-Cache bleiben für den nächsten Lauf liegen.
set -euo pipefail
[ "$(hostname)" = test-ubuntu ] || { echo "Nur in test-ubuntu" >&2; exit 2; }
cd "$HOME/cd-test"
export PATH="$HOME/.local/node/bin:$PATH"
export CD_JELLYFIN_CONTAINER=cd-test-jellyfin
IMAGE=couchdeck:cdtest
ND_IMAGE=deluan/navidrome:0.65.0          # wie in couchdeck-container-check.cjs
RUN="$HOME/cd-test-lauf"
SHOTS="$HOME/cd-test-bilder"
BUILDLOG="$HOME/cd-test-build.log"
discover=--ohne-entdecken; keep=0; shots=1
for a in "$@"; do
  case "$a" in
    --mit-entdecken) discover= ;;   # echte Abrufe (HN, TKSST, 1 YouTube-Suche) – sparsam verwenden
    --behalte-abbild) keep=1 ;;
    --ohne-bilder) shots=0 ;;
    *) echo "Unbekannte Angabe: $a" >&2; exit 2 ;;
  esac
done
command -v node >/dev/null && sudo -n docker version >/dev/null || { echo "Node in ~/.local/node und Docker (sudo -n) nötig" >&2; exit 2; }

cleanup() {
  node scripts/testvm/couchdeck-fixture-standalone.mjs cleanup "$RUN" || true
  [ "$keep" = 1 ] || sudo -n docker image rm -f "$IMAGE" >/dev/null 2>&1 || true
  sudo -n docker image prune -f >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'echo "Abbruch in Zeile $LINENO (couchdeck-check-test-ubuntu-vm.sh)" >&2' ERR

echo "== Unit-Tests"
unit=$(node --test apps/couchdeck/src/main/*.test.js 2>&1) || { echo "$unit" | tail -40; echo "Unit-Tests rot" >&2; exit 1; }
echo "$unit" | grep -E '^(#|ℹ) (tests|pass|fail) ' | tr '\n' ' ' || true; echo

echo "== Abbild $IMAGE bauen (Protokoll: $BUILDLOG)"
# Bauen im Host-Netz: Das Heimnetz verteilt Hexmax (Pi-hole) als DNS, das die VM über macvtap nicht erreicht;
# der Resolver der VM fällt auf IPv6-DNS zurück, das Docker-Bridge-Netz nicht.
sudo -n docker build --network host --progress=plain -f apps/couchdeck/deploy/truenas/Dockerfile -t "$IMAGE" . >"$BUILDLOG" 2>&1 \
  || { tail -30 "$BUILDLOG"; exit 1; }
sudo -n docker image inspect "$ND_IMAGE" >/dev/null 2>&1 || sudo -n docker pull -q "$ND_IMAGE"

echo "== Test-Jellyfin"
node scripts/testvm/couchdeck-fixture-standalone.mjs cleanup "$RUN" >/dev/null
node scripts/testvm/couchdeck-fixture-standalone.mjs setup "$RUN"

echo "== Containerprüfung"
rm -rf "$SHOTS"
rc=0
if [ "$shots" = 1 ]; then
  CD_SHOTS="$SHOTS" node scripts/testvm/couchdeck-container-check.cjs "$RUN" "$IMAGE" $discover || rc=$?
else
  node scripts/testvm/couchdeck-container-check.cjs "$RUN" "$IMAGE" $discover || rc=$?
fi
exit "$rc"
