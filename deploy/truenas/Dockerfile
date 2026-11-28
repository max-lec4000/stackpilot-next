# StackPilot als TrueNAS/HexOS-App (Phase A2). Eigenständiges Abbild: Node und App sind enthalten,
# kein Docker-CLI, kein Docker-Socket, keine Root-Hilfe. Läuft als 568:568 (Benutzer „apps“ von TrueNAS),
# schreibgeschützt, im Host-Netz (TrueNAS-API über ws://127.0.0.1, eigene Host-Prüfung von StackPilot).
# Bauen im Repo-Wurzelordner:  docker build -f deploy/truenas/Dockerfile -t stackpilot:<version> .
FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY apps/server apps/server
COPY apps/web apps/web
COPY apps/docker-guard apps/docker-guard
COPY packages packages
RUN npm run build && npm prune --omit=dev --no-audit --no-fund && rm -rf apps/web/src apps/web/testing
# Gebauter Commit (vom Update-Skript gesetzt) – StackPilot zeigt ihn an und vergleicht ihn mit GitHub
ARG STACKPILOT_COMMIT=""
RUN case "$STACKPILOT_COMMIT" in "") ;; *[!a-f0-9]*) echo "Ungültiger Commit"; exit 1 ;; *) printf '%s\n' "$STACKPILOT_COMMIT" > .stackpilot-commit ;; esac
ENV NODE_ENV=production STACKPILOT_STATE_DIR=/state STACKPILOT_BIND=0.0.0.0 STACKPILOT_PLATFORM=truenas
USER 568:568
EXPOSE 5173
CMD ["node", "apps/server/start.js"]
