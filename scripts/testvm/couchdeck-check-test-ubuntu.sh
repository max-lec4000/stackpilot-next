#!/usr/bin/env bash
# Couchdeck-Containerprüfung auf der Ubuntu-Test-VM „test-ubuntu“ (Hexmax) – vom Laptop aus, ohne StackPilot.
#   scripts/testvm/couchdeck-check-test-ubuntu.sh [--bilder <lokaler ordner>] [--mit-entdecken] [--behalte-abbild]
# 1. Arbeitsstand des Repos (versionierte + neue, nicht ignorierte Dateien) frisch nach ~/cd-test kopieren
# 2. In der VM (couchdeck-check-test-ubuntu-vm.sh): Unit-Tests, Abbild bauen, eigenes Test-Jellyfin mit
#    Testmusik/Testfilm, Containerprüfung (mit Navidrome-Schritt), aufräumen
# 3. Mit --bilder: Bildschirmfotos („Läuft gerade“) in den lokalen Ordner holen
# Voraussetzungen in der VM: Docker (sudo ohne Passwort), Node 24 in ~/.local/node. Kein Ton, kein AirPlay
# (COUCHDECK_AIRPLAY ist nicht gesetzt, im Container gibt es kein mDNS), alle Testdienste nur an 127.0.0.1
# außer Jam/Cast/Hörprotokoll von Couchdeck selbst (Heimnetz der VM, nur während der Prüfung).
# Umgebung: CD_VM (Pflicht, z. B. max@192.168.1.72), CD_VM_KEY (Vorgabe ~/.ssh/test_ubuntu).
#   Unterwegs (nur Tailnet): CD_VM_PROXY='ssh -i <schlüssel> <benutzer>@<nas-tailnet-adresse> nc %h %p'
#   (Hexmax leitet per nc zur VM durch; dort wird nichts geändert).
set -euo pipefail
VM=${CD_VM:?CD_VM=<benutzer>@<vm-adresse> angeben}
KEY=${CD_VM_KEY:-$HOME/.ssh/test_ubuntu}
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30)
[ -n "${CD_VM_PROXY:-}" ] && SSH+=(-o "ProxyCommand=$CD_VM_PROXY")
bilder=""; pass=()
while [ $# -gt 0 ]; do
  case "$1" in
    --bilder) bilder=$2; shift 2 ;;
    --mit-entdecken|--behalte-abbild) pass+=("$1"); shift ;;
    *) echo "Unbekannte Angabe: $1" >&2; exit 2 ;;
  esac
done
[ -n "$bilder" ] || pass+=(--ohne-bilder)
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)

echo "== Quellen nach $VM:~/cd-test ($(git -C "$repo" rev-parse --short HEAD)$(git -C "$repo" diff --quiet HEAD || echo ', mit lokalen Änderungen'))"
git -C "$repo" ls-files -co --exclude-standard -z \
  | (cd "$repo" && while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done) \
  | tar -C "$repo" --null -T - -cz \
  | "${SSH[@]}" "$VM" 'rm -rf ~/cd-test && mkdir -p ~/cd-test && tar -C ~/cd-test -xz'

rc=0
"${SSH[@]}" "$VM" bash cd-test/scripts/testvm/couchdeck-check-test-ubuntu-vm.sh "${pass[@]}" || rc=$?

if [ -n "$bilder" ]; then
  mkdir -p "$bilder"
  if "${SSH[@]}" "$VM" 'test -d ~/cd-test-bilder'; then
    "${SSH[@]}" "$VM" 'tar -C ~/cd-test-bilder -c . && rm -rf ~/cd-test-bilder' | tar -C "$bilder" -x
    echo "== Bildschirmfotos in $bilder: $(cd "$bilder" && ls *.png 2>/dev/null | tr '\n' ' ')"
  else
    echo "== keine Bildschirmfotos entstanden"
  fi
fi
exit "$rc"
