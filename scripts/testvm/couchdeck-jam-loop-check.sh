#!/bin/bash
# Musik-Jam J2: Startschleife (deploy/bash_profile) mit Attrappen prüfen – ohne Bildschirm,
# ohne cage, ohne Electron. Bildschirm = Datei, cage/Couchdeck = kleine Skripte, die Ereignisse
# mitschreiben. Läuft überall (auch ohne Couchdeck-Installation), braucht ca. 2 Minuten.
#   bash scripts/testvm/couchdeck-jam-loop-check.sh
set -u
SRC="$(cd "$(dirname "$0")/../.." && pwd)/apps/couchdeck/deploy/bash_profile"
T=$(mktemp -d)
trap 'kill "$LOOP" 2>/dev/null; pkill -f "$T/" 2>/dev/null; rm -rf "$T"' EXIT
mkdir -p "$T/control" "$T/home/.config/couchdeck"
EV="$T/events"; : > "$EV"
JS="$T/home/.config/couchdeck/jam-state.json"

# Attrappe Oberfläche (cage + Couchdeck): beendet sich auf TERM
cat > "$T/cage-stub" <<EOF
#!/bin/bash
trap 'echo ui-stop >> "$EV"; exit 0' TERM
echo ui-start >> "$EV"
while :; do sleep 0.3; done
EOF
# Attrappe Couchdeck ohne Bild: übernimmt jam-start, endet auf TERM (mit „off“: Jam beenden)
cat > "$T/headless-stub" <<EOF
#!/bin/bash
[ -f "$T/hl-crash" ] && { echo hl-crash >> "$EV"; exit 1; }
trap 'echo hl-stop >> "$EV"; [ -f "$T/control/off" ] && rm -f "$JS"; exit 0' TERM
echo hl-start >> "$EV"
if [ -f "$T/control/jam-start" ]; then rm -f "$T/control/jam-start"; echo '{"keepAlive":true}' > "$JS"; fi
while :; do
  sleep 0.3
  if [ -f "$T/jam-ends" ]; then rm -f "$T/jam-ends" "$JS"; echo hl-jam-ended >> "$EV"; exit 0; fi
done
EOF
chmod +x "$T/cage-stub" "$T/headless-stub"

sed -e 's|^if \[ -z "${WAYLAND_DISPLAY:-}" \] && { \[ "$(tty)" = "/dev/tty1" \] .*; then|if true; then|' \
    -e "s|LOG=\${COUCHDECK_LOG:-/var/log/couchdeck/session.log}|LOG=$T/session.log|" \
    -e "s|has_display() { grep -qsx connected /sys/class/drm/card\*-\*/status; }|has_display() { [ -f $T/display ]; }|" \
    -e "s|CTL=/var/lib/couchdeck/control|CTL=$T/control|" \
    -e "s|cage -d -s -- /opt/couchdeck/couchdeck-session|$T/cage-stub|" \
    -e "s|sway -c /opt/couchdeck/sway.conf|$T/cage-stub|" \
    -e "s|/opt/couchdeck/couchdeck-headless|$T/headless-stub|" \
    -e "s|pkill -TERM -u \"\$(id -u)\" -f '^/opt/couchdeck/electron/electron --ozone' 2>/dev/null|kill -TERM \"\$CAGE\" 2>/dev/null|" \
    "$SRC" > "$T/loop.sh"
grep -q "sway -c /opt/couchdeck/sway.conf" "$T/loop.sh" && { echo "Ersetzung fehlt: sway"; exit 2; }
for pat in "LOG=$T/session.log" "$T/display" "$T/control" "$T/cage-stub" "$T/headless-stub" 'kill -TERM "$CAGE"' 'if true; then'; do
  grep -qF -- "$pat" "$T/loop.sh" || { echo "Ersetzung fehlt: $pat"; exit 2; }
done

fails=0
expect() { # expect <ereignis> <sekunden> <beschreibung>
  local n=0
  while [ "$n" -lt $(( $2 * 5 )) ]; do grep -qx "$1" <(tail -n "+$((MARK + 1))" "$EV") && { echo "✓ $3"; MARK=$(wc -l < "$EV"); return 0; }; sleep 0.2; n=$((n + 1)); done
  echo "✗ $3 (erwartet: $1; Ereignisse: $(tail -n "+$((MARK + 1))" "$EV" | tr '\n' ' '))"; fails=$((fails + 1)); MARK=$(wc -l < "$EV")
}
none() { # none <ereignis> <sekunden> <beschreibung>
  sleep "$2"
  if grep -qx "$1" <(tail -n "+$((MARK + 1))" "$EV"); then echo "✗ $3"; fails=$((fails + 1)); else echo "✓ $3"; fi
  MARK=$(wc -l < "$EV")
}
statew() { awk '{print $1}' "$T/control/state" 2>/dev/null; }
MARK=0

touch "$T/display"
HOME="$T/home" bash "$T/loop.sh" > /dev/null 2>&1 &
LOOP=$!
expect ui-start 8 "Bildschirm an: Oberfläche startet"
echo '{"keepAlive":true}' > "$JS"
rm -f "$T/display"
expect ui-stop 16 "Bildschirm aus: Oberfläche endet nach der Wartezeit"
expect hl-start 8 "Jam aktiv: Couchdeck läuft ohne Bild weiter"
[ "$(statew)" = jam ] && echo "✓ Zustand für StackPilot: jam" || { echo "✗ Zustand: $(statew)"; fails=$((fails + 1)); }
touch "$T/display"
expect hl-stop 10 "Bildschirm wieder da: ohne Bild endet"
expect ui-start 10 "… und die Oberfläche übernimmt"
rm -f "$JS" "$T/display"   # Jam endete am Fernseher, dann Fernseher aus
expect ui-stop 16 "Bildschirm aus ohne Jam: Oberfläche endet"
none hl-start 6 "ohne Jam kein Start ohne Bild"
[ "$(statew)" = no-display ] && echo "✓ Zustand: no-display" || { echo "✗ Zustand: $(statew)"; fails=$((fails + 1)); }
date -Is > "$T/control/jam-start"   # StackPilot: „Jam starten“ bei ausgeschaltetem Fernseher
expect hl-start 8 "StackPilot-Start bei Fernseher aus: ohne Bild"
sleep 1; touch "$T/jam-ends"
expect hl-jam-ended 5 "Jam vorbei: Couchdeck ohne Bild beendet sich"
none hl-start 6 "… und startet nicht erneut"
echo '{"keepAlive":true}' > "$JS"
expect hl-start 8 "Jam (wieder) aktiv: ohne Bild"
date -Is > "$T/control/off"          # „Couchdeck schließen“ in StackPilot
expect hl-stop 6 "Ausschalten beendet auch den Jam ohne Bild"
none hl-start 8 "… kein erneuter Start"
echo '{"keepAlive":true}' > "$JS"; touch "$T/hl-crash"
expect hl-crash 8 "Absturz ohne Bild (1)"
expect hl-crash 8 "Absturz ohne Bild (2)"
expect hl-crash 8 "Absturz ohne Bild (3)"
none hl-crash 8 "nach drei Abstürzen keine weiteren Versuche"
grep -q "Jam ohne Bild startet nicht" "$T/session.log" && echo "✓ Hinweis im Log" || { echo "✗ Hinweis fehlt im Log"; fails=$((fails + 1)); }

echo
[ "$fails" -eq 0 ] && echo "Startschleife: alles ok" || echo "Startschleife: $fails Fehler"
exit "$fails"
