#!/bin/bash
# Couchdeck veröffentlichen – die Schritte, die sonst einzeln laufen, in einem Ablauf.
#
#   scripts/couchdeck-release.sh version 0.24.0
#       Version in apps/couchdeck/package.json und package-lock.json setzen (danach CHANGELOG ergänzen,
#       prüfen und selbst committen – mit dem Nachsatz des jeweiligen Assistenten).
#   scripts/couchdeck-release.sh publish "Couchdeck 0.24.0: …"
#       Prüft: sauberer Arbeitsbaum, Version steht im Couchdeck-CHANGELOG, letzter Commit nennt die Version,
#       keine privaten Angaben im Unterschied zum letzten öffentlichen Stand. Dann scripts/publish.sh,
#       Abbild-Bau abwarten und das Abbild als :stable freigeben (images.yml mit release=<Commit>).
#
# Eingespielt wird NICHT – das bleibt ein eigener Schritt mit Max' OK (Befehle stehen am Ende der Ausgabe).
# Braucht git und gh (angemeldet); Node/Docker sind nicht nötig.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO_PUBLIC="max-lec4000/stackpilot-next"
PKG=apps/couchdeck/package.json
LOCK=apps/couchdeck/package-lock.json
LOG=apps/couchdeck/CHANGELOG.md

current_version() { sed -n 's/^  "version": "\([0-9.]*\)",$/\1/p' "$PKG" | head -1; }

case "${1:-}" in
  version)
    NEW="${2:?neue Version angeben, z. B. 0.24.0}"
    [[ "$NEW" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Version im Format 1.2.3 angeben."; exit 1; }
    OLD=$(current_version)
    [ -n "$OLD" ] || { echo "Version in $PKG nicht gefunden."; exit 1; }
    # package.json: die eine Versionszeile; package-lock.json: die ersten beiden (Paket und packages[""])
    sed -i "0,/\"version\": \"$OLD\"/s//\"version\": \"$NEW\"/" "$PKG"
    sed -i "0,/\"version\": \"$OLD\"/s//\"version\": \"$NEW\"/" "$LOCK"
    sed -i "0,/\"version\": \"$OLD\"/s//\"version\": \"$NEW\"/" "$LOCK"
    echo "Version $OLD → $NEW gesetzt:"
    grep -n '"version"' "$PKG" | head -1; grep -n '"version"' "$LOCK" | head -2
    grep -q "Couchdeck $NEW" "$LOG" || echo "Hinweis: In $LOG fehlt noch ein Abschnitt mit „Couchdeck $NEW“."
    ;;

  publish)
    MSG="${2:?Beschreibung angeben, z. B. \"Couchdeck 0.24.0: …\"}"
    V=$(current_version)
    [ -z "$(git status --porcelain)" ] || { echo "Erst committen (Arbeitsbaum nicht sauber)."; exit 1; }
    grep -q "Couchdeck $V" "$LOG" || { echo "$LOG nennt Couchdeck $V nicht."; exit 1; }
    git log -1 --format=%B | grep -q "$V" || { echo "Der letzte Commit nennt die Version $V nicht."; exit 1; }
    git log -1 --format=%B | grep -q '^Co-Authored-By: ' || { echo "Dem letzten Commit fehlt der Co-Authored-By-Nachsatz."; exit 1; }
    # Unterschied zum öffentlichen Stand auf private Angaben prüfen (publish.sh prüft zusätzlich den ganzen Baum)
    git fetch -q origin main
    PRIV='192\.168\.[0-9]+\.[0-9]+|(^|[^0-9.])100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+|BEGIN [A-Z ]*PRIVATE KEY'
    if git diff "origin/main" HEAD -- . ':!*.test.js' | grep '^+' | grep -nE "$PRIV" | head -5 | grep .; then
      echo "Abbruch: mögliche private Angaben im Unterschied (siehe oben)."; exit 1
    fi
    OUT=$(bash scripts/publish.sh "$MSG")
    echo "$OUT"
    SHORT=$(echo "$OUT" | sed -n 's/^Veröffentlicht: \([0-9a-f]*\)$/\1/p')
    [ -n "$SHORT" ] || { echo "Kein neuer öffentlicher Commit – nichts zu bauen."; exit 0; }
    git fetch -q origin main
    FULL=$(git rev-parse origin/main)
    [[ "$FULL" == "$SHORT"* ]] || { echo "origin/main ($FULL) passt nicht zu $SHORT – bitte prüfen."; exit 1; }
    echo "Warte auf den Abbild-Bau für $SHORT …"
    RUN=""
    for _ in $(seq 1 30); do
      RUN=$(gh run list -R "$REPO_PUBLIC" --workflow images.yml --commit "$FULL" --event push --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
      [ -n "$RUN" ] && break
      sleep 10
    done
    [ -n "$RUN" ] || { echo "Bau-Lauf nicht gefunden."; exit 1; }
    gh run watch "$RUN" -R "$REPO_PUBLIC" --exit-status >/dev/null
    echo "Bau $RUN erfolgreich. Freigabe als :stable …"
    last_dispatch() { gh run list -R "$REPO_PUBLIC" --workflow images.yml --event workflow_dispatch --limit 1 --json databaseId -q '.[0].databaseId' 2>/dev/null || true; }
    BEFORE=$(last_dispatch)
    gh workflow run images.yml -R "$REPO_PUBLIC" -f release="$FULL"
    REL=""
    for _ in $(seq 1 30); do
      sleep 10
      REL=$(last_dispatch)
      [ -n "$REL" ] && [ "$REL" != "$BEFORE" ] && break
      REL=""
    done
    [ -n "$REL" ] || { echo "Freigabe-Lauf nicht gefunden – bitte auf GitHub nachsehen."; exit 1; }
    gh run watch "$REL" -R "$REPO_PUBLIC" --exit-status >/dev/null
    echo "Freigabe $REL erfolgreich: :stable = sha-${FULL:0:12} (Couchdeck $V)."
    echo
    echo "Einspielen auf Hexmax (nur mit Max' OK):"
    echo "  sudo zfs snapshot SSDs/Applications@vor-couchdeck-$V-$(date +%Y%m%d)"
    echo "  sudo midclt call -j app.pull_images couchdeck '{\"redeploy\": true}'"
    ;;

  *)
    sed -n '2,13p' "$0"; exit 1 ;;
esac
