#!/bin/sh
# Einstieg der Couchdeck-App (startet als root, nur mit SETUID/SETGID): Gruppen der Geräte
# (Grafik, Eingabe, Ton) ermitteln und dann endgültig als Benutzer „apps“ (568) weiterlaufen.
# Danach hat der Prozess keine Sonderrechte mehr (keine Capabilities, no_new_privs).
set -eu
uid=${COUCHDECK_UID:-568}
gid=${COUCHDECK_GID:-568}
if [ "$(id -u)" != 0 ]; then exec /opt/couchdeck/run.sh; fi   # schon als Benutzer gestartet

groups=$gid
add_group() { case ",$groups," in *",$1,"*) ;; *) groups="$groups,$1" ;; esac; }
for f in /dev/dri/card* /dev/dri/renderD* /dev/input/event* /dev/input/js* /dev/snd/*; do
  [ -c "$f" ] || continue
  g=$(stat -c %g "$f")
  [ "$g" = 0 ] && { echo "Hinweis: $f gehört der Gruppe root – Couchdeck kann es nicht nutzen."; continue; }
  add_group "$g"
done
# Weitere Gruppen (z. B. für den Übergabeordner), durch Komma getrennt
for g in $(echo "${COUCHDECK_GROUPS:-}" | tr ',' ' '); do
  case "$g" in *[!0-9]*|0) echo "Ungültige Gruppe in COUCHDECK_GROUPS: $g"; exit 1 ;; esac
  add_group "$g"
done

for d in /data "${XDG_RUNTIME_DIR:-/run/couchdeck}"; do
  if [ ! -d "$d" ] || [ "$(stat -c %u "$d")" != "$uid" ]; then
    echo "Abbruch: $d fehlt oder gehört nicht $uid (Dataset bzw. tmpfs mit uid=$uid anlegen, siehe couchdeck-app.yaml)."
    exit 1
  fi
done

echo "Couchdeck startet als $uid:$gid, Gruppen $groups"
exec setpriv --reuid="$uid" --regid="$gid" --groups="$groups" --inh-caps=-all --no-new-privs \
  /opt/couchdeck/run.sh
