# Couchdeck als TrueNAS/HexOS-App: Vollbild-Oberfläche am Fernseher des NAS, ohne StackPilot.
# Enthalten: Electron, cage (Wayland-Kiosk), mpv, PipeWire, yt-dlp, Poppler (PDF-Seiten für „Geschickt“), VA-API-Treiber für AMD und Intel.
# Läuft im Host-Netz mit /dev/dri, /dev/input, /dev/snd und /run/udev (lesend); siehe couchdeck-app.yaml.
# Bauen im Repo-Wurzelordner:  docker build -f apps/couchdeck/deploy/truenas/Dockerfile -t couchdeck:test .
# Laufzeit-Abhängigkeiten (Streamen vom Mobilgerät: yt-cast-receiver) genau nach package-lock.json, ohne Paket-Skripte
FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS deps
WORKDIR /deps
COPY apps/couchdeck/package.json apps/couchdeck/package-lock.json ./
COPY apps/couchdeck/deploy/patch-cast.js ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && node patch-cast.js node_modules/yt-cast-receiver

FROM ubuntu:24.04

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -q \
 && apt-get install -y --no-install-recommends \
      cage sway mpv xwayland \
      pipewire pipewire-audio pipewire-pulse wireplumber pulseaudio-utils libspa-0.2-modules libpipewire-0.3-modules \
      dbus dbus-user-session \
      mesa-va-drivers mesa-vulkan-drivers libgl1-mesa-dri intel-media-va-driver-non-free vainfo \
      curl ca-certificates unzip qrencode poppler-utils tzdata procps \
      fonts-noto-core fonts-noto-color-emoji \
      libgtk-3-0t64 libnss3 libgbm1 libasound2t64 libxss1 libxtst6 libatk-bridge2.0-0t64 libcups2t64 \
      libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libpango-1.0-0 libcairo2 libsecret-1-0 \
 && rm -rf /var/lib/apt/lists/*

# Electron in der Fassung aus package.json, geprüft gegen die veröffentlichten Prüfsummen
COPY apps/couchdeck/package.json /tmp/couchdeck-package.json
RUN set -eu; \
    V=$(sed -n 's/.*"electron": *"[~^]*\([0-9.]*\)".*/\1/p' /tmp/couchdeck-package.json); \
    [ -n "$V" ]; Z="electron-v$V-linux-x64.zip"; U="https://github.com/electron/electron/releases/download/v$V"; \
    cd /tmp; curl -fsSL -o "$Z" "$U/$Z"; curl -fsSL -o SHASUMS256.txt "$U/SHASUMS256.txt"; \
    grep " \*\?$Z\$" SHASUMS256.txt | sed 's/ \*/  /' | sha256sum -c -; \
    mkdir -p /opt/couchdeck; unzip -q "$Z" -d /opt/couchdeck/electron; rm -f "$Z" SHASUMS256.txt /tmp/couchdeck-package.json

# yt-dlp (neueste Fassung beim Bauen, geprüft gegen SHA2-256SUMS); Electron dient als Node-Laufzeit
RUN set -eu; B=https://github.com/yt-dlp/yt-dlp/releases/latest/download; mkdir -p /opt/couchdeck/bin; cd /tmp; \
    curl -fsSL -o yt-dlp_linux "$B/yt-dlp_linux"; curl -fsSL -o SHA2-256SUMS "$B/SHA2-256SUMS"; \
    grep ' yt-dlp_linux$' SHA2-256SUMS | sha256sum -c -; install -m 755 yt-dlp_linux /opt/couchdeck/bin/yt-dlp; \
    rm -f yt-dlp_linux SHA2-256SUMS; \
    printf '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec /opt/couchdeck/electron/electron "$@"\n' > /opt/couchdeck/bin/node; \
    chmod 755 /opt/couchdeck/bin/node

COPY apps/couchdeck/package.json /opt/couchdeck/app/package.json
COPY apps/couchdeck/src /opt/couchdeck/app/src
COPY --from=deps /deps/node_modules /opt/couchdeck/app/node_modules
COPY apps/couchdeck/deploy /opt/couchdeck/app/deploy
RUN set -eu; cd /opt/couchdeck/app/deploy; \
    install -m 755 couchdeck-session couchdeck-headless truenas/entrypoint.sh truenas/run.sh /opt/couchdeck/; \
    install -m 644 bash_profile /opt/couchdeck/loop.sh; \
    install -m 644 sway.conf /opt/couchdeck/sway.conf; \
    install -d -m 755 /opt/couchdeck/pipewire.conf.d; \
    install -m 755 truenas/set-seerr-key /opt/couchdeck/set-seerr-key; \
    install -m 755 truenas/set-lidarr-key /opt/couchdeck/set-lidarr-key; \
    install -m 755 truenas/hoerprotokoll /opt/couchdeck/hoerprotokoll; \
    chown -R root:root /opt/couchdeck; \
    groupadd -g 568 apps; useradd -u 568 -g 568 -d /data -M -s /bin/bash -c "Couchdeck (TrueNAS apps)" apps

# Benutzer „apps“ von TrueNAS; das Einstiegsskript wechselt nach dem Einrichten der Gerätegruppen dorthin
ENV HOME=/data COUCHDECK_CONTAINER=1 COUCHDECK_LOOP=1 COUCHDECK_COMPOSITOR=sway COUCHDECK_LOG=/data/session.log \
    COUCHDECK_LINK_DIR=/var/lib/couchdeck COUCHDECK_UID=568 COUCHDECK_GID=568 \
    XDG_RUNTIME_DIR=/run/couchdeck LIBSEAT_BACKEND=noop TZ=Europe/Vienna
LABEL org.opencontainers.image.title="Couchdeck"
ENTRYPOINT ["/opt/couchdeck/entrypoint.sh"]
