import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaLayout, mediaRoot, downloadPath, hostPath, mediaKindOf, mediaHostRoots, recycleBin, versionsPath, sharedPath, primaryStoragePath } from "./media-paths.js";
import { discoverStorage, containerView } from "./truenas/hexos-apps.js";

const native = { spec: { path: "/srv/sp", selected: [] } };
const nas = { platform: "truenas", spec: { path: "/srv/alt", selected: [] },
  storage: { movies: "/mnt/HDDs/Movies", tv: "/mnt/HDDs/Shows", music: "/mnt/HDDs/Music", downloads: "/mnt/HDDs/Downloads" } };

test("Pfade: Docker wie bisher unter /data", () => {
  assert.equal(mediaRoot(native, "movies"), "/data/media/movies");
  assert.equal(downloadPath(native), "/data/downloads/complete");
  assert.equal(downloadPath(native, "incomplete"), "/data/downloads/incomplete");
  assert.equal(hostPath(native, "/data/media/tv/S/a.mkv"), "/srv/sp/media/tv/S/a.mkv");
  assert.equal(hostPath(native, "/data/papierkorb/filme"), "/srv/sp/papierkorb/filme");
  assert.equal(hostPath(native, "/data/../etc"), null);
  assert.equal(hostPath(native, "/etc/passwd"), null);
  assert.equal(mediaLayout(native).hardlinks, true);
  assert.deepEqual(mediaHostRoots(native), ["/srv/sp/media/movies", "/srv/sp/media/tv", "/srv/sp/media/music"]);
  assert.equal(recycleBin(native, "Radarr"), "/data/papierkorb/filme");
  assert.equal(versionsPath(native, "movie"), "/data/.stackpilot-versions");
  assert.equal(primaryStoragePath(native), "/srv/sp");
  assert.equal(sharedPath(native, "/data/downloads/x"), true);
});

test("Pfade: TrueNAS nach HexOS-Schema, NAS-Pfade aus den Datasets", () => {
  assert.equal(mediaRoot(nas, "movies"), "/movies");
  assert.equal(mediaRoot(nas, "tv"), "/shows");
  assert.equal(downloadPath(nas), "/downloads/stackpilot/complete");
  assert.equal(hostPath(nas, "/movies/Film (2020)/f.mkv"), "/mnt/HDDs/Movies/Film (2020)/f.mkv");
  assert.equal(hostPath(nas, "/downloads/stackpilot/complete/movies/x"), "/mnt/HDDs/Downloads/stackpilot/complete/movies/x");
  assert.equal(hostPath(nas, "/data/media/movies/x"), null, "alte Pfade gelten auf dem NAS nicht");
  assert.equal(hostPath(nas, "/movies/../etc/passwd"), null);
  assert.equal(hostPath(nas, "/moviesX/a"), null);
  assert.equal(hostPath({ ...nas, storage: {} }, "/movies/a"), null, "ohne bekanntes Dataset kein Pfad");
  assert.equal(mediaKindOf(nas, "/shows/S/a.mkv"), "tv");
  assert.equal(mediaKindOf(nas, "/downloads/a"), null);
  assert.equal(mediaLayout(nas).hardlinks, false);
  assert.equal(recycleBin(nas, "Sonarr"), "/shows/.stackpilot-papierkorb");
  assert.equal(hostPath(nas, recycleBin(nas, "Radarr")), "/mnt/HDDs/Movies/.stackpilot-papierkorb");
  assert.equal(versionsPath(nas, "movie"), "/movies/.stackpilot-versions");
  assert.equal(versionsPath(nas, "tv"), "/shows/.stackpilot-versions");
  assert.equal(primaryStoragePath(nas), "/mnt/HDDs/Downloads");
  assert.equal(sharedPath(nas, "/downloads/stackpilot/complete/x"), true);
  assert.equal(sharedPath(nas, "/config/x"), false);
});

test("Übernahme: Speicherorte und Sicht der ARR-Apps auf den Download-Ordner", () => {
  const m = (pairs) => pairs.map(([source, destination]) => ({ source, destination }));
  const media = {
    jellyfin: { mounts: m([["/mnt/HDDs/Movies", "/movies"], ["/mnt/HDDs/Shows", "/shows"], ["/mnt/SSDs/Applications/jellyfin/config", "/config"]]) },
    radarr: { mounts: m([["/mnt/HDDs/Movies", "/movies"], ["/mnt/HDDs/Downloads", "/downloads"]]) },
    sonarr: { mounts: m([["/mnt/HDDs/Shows", "/shows"], ["/mnt/HDDs", "/nas"]]) },
  };
  const r = discoverStorage(media, "/mnt/HDDs/Downloads/");
  assert.deepEqual(r.problems, []);
  assert.equal(r.storage.movies, "/mnt/HDDs/Movies");
  assert.equal(r.storage.downloads, "/mnt/HDDs/Downloads");
  assert.deepEqual(r.storage.views, { Radarr: "/downloads", Sonarr: "/nas/Downloads" });
  const bad = discoverStorage({ ...media, radarr: { mounts: m([["/mnt/HDDs/Other", "/movies"]]) } }, "/mnt/HDDs/Downloads");
  assert.ok(bad.problems.some((p) => p.includes("/movies: Apps binden verschiedene")));
  assert.ok(bad.problems.some((p) => p.startsWith("radarr: sieht den Download-Ordner")));
  assert.equal(containerView(m([["/mnt/a", "/x"], ["/mnt/a/b", "/y"]]), "/mnt/a/b/c"), "/y/c", "genaueste Einbindung gewinnt");
  assert.equal(containerView(m([["/mnt/ab", "/x"]]), "/mnt/a"), null);
});
