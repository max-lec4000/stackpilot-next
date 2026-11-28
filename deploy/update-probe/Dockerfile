# Probe P8 (Update über HexOS/TrueNAS): winziges Testabbild mit sichtbarer Version. Kein Teil von StackPilot.
# Gebaut vom Workflow .github/workflows/update-probe.yml als ghcr.io/<besitzer>/stackpilot-update-probe:stable.
FROM busybox:1.37.0@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec
ARG PROBE_VERSION=1
RUN mkdir /www && echo "stackpilot-update-probe ${PROBE_VERSION}" > /www/index.html
USER 65534:65534
EXPOSE 8099
CMD ["httpd", "-f", "-p", "8099", "-h", "/www"]
