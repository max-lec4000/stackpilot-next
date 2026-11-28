// Medien- und Downloadpfade an EINER Stelle (Phase A2, Etappe 7).
// Bisher (Docker): alle Apps sehen den Datenordner unter /data → /data/media/{movies,tv,music} und
// /data/downloads/{complete,incomplete}; Hardlinks vom Download in die Bibliothek.
// TrueNAS/HexOS: jede Location ist ein eigenes Dataset (HDDs/Movies, HDDs/Shows, HDDs/Music, HDDs/Downloads),
// eingebunden als /movies, /shows, /music, /downloads → Import KOPIERT (keine Hardlinks über Datasets).
// StackPilot selbst sieht die Datasets unter ihrem NAS-Pfad (plan.storage, bei der Übernahme ermittelt).
import path from "node:path";

export const KINDS = ["movies", "tv", "music"];
const NATIVE = { movies: "/data/media/movies", tv: "/data/media/tv", music: "/data/media/music", downloads: "/data/downloads" };
export const HEXOS = { movies: "/movies", tv: "/shows", music: "/music", downloads: "/downloads" };
/** Eigener Unterordner im gemeinsamen Download-Dataset (dort können auch andere Programme liegen). */
const TRUENAS_DOWNLOADS = "/downloads/stackpilot";

/** Container-Pfade (wie die Apps sie sehen), NAS-Pfade (wie StackPilot sie sieht), Hardlinks möglich? */
export function mediaLayout(plan) {
  if (plan?.platform === "truenas") {
    const s = plan.storage || {};
    return {
      container: { ...HEXOS, complete: TRUENAS_DOWNLOADS + "/complete", incomplete: TRUENAS_DOWNLOADS + "/incomplete" },
      host: { movies: s.movies || null, tv: s.tv || null, music: s.music || null, downloads: s.downloads || null },
      hardlinks: false,
    };
  }
  const base = plan?.spec?.path;
  const at = (rel) => (typeof base === "string" ? path.join(base, rel) : null);
  return {
    container: { ...NATIVE, complete: NATIVE.downloads + "/complete", incomplete: NATIVE.downloads + "/incomplete" },
    host: { movies: at("media/movies"), tv: at("media/tv"), music: at("media/music"), downloads: at("downloads") },
    hardlinks: true,
  };
}

export const mediaRoot = (plan, kind) => mediaLayout(plan).container[kind];
export const downloadPath = (plan, which = "complete") => mediaLayout(plan).container[which];

/** Liegt p (normalisiert, absolut) innerhalb von root? */
export function inside(root, p) {
  return typeof root === "string" && typeof p === "string" && path.posix.normalize(p) === p && p.startsWith(root + "/");
}

/** Zu welcher Bibliothek (movies/tv/music) gehört ein Container-Pfad? */
export function mediaKindOf(plan, p) {
  const c = mediaLayout(plan).container;
  return KINDS.find((k) => inside(c[k], p)) || null;
}

/** Container-Pfad → Pfad, unter dem StackPilot die Datei sieht; null außerhalb der bekannten Ordner. */
export function hostPath(plan, containerPath) {
  if (typeof containerPath !== "string") return null;
  const l = mediaLayout(plan);
  if (plan?.platform !== "truenas") {
    // wie bisher: alles unter /data/ liegt im Datenordner
    if (!containerPath.startsWith("/data/") || typeof plan?.spec?.path !== "string") return null;
    const rel = path.posix.normalize(containerPath.slice("/data/".length));
    if (rel.startsWith("..") || path.posix.isAbsolute(rel)) return null;
    return path.join(plan.spec.path, rel);
  }
  for (const k of [...KINDS, "downloads"]) {
    const root = l.container[k];
    if ((containerPath === root || inside(root, containerPath)) && l.host[k])
      return path.join(l.host[k], containerPath.slice(root.length));
  }
  return null;
}

/** NAS-Ordner, in denen Bibliotheksdateien liegen (für Prüfungen „Datei liegt in der Bibliothek“). */
export function mediaHostRoots(plan) {
  const h = mediaLayout(plan).host;
  return KINDS.map((k) => h[k]).filter(Boolean);
}

/** Bibliothekspfad relativ zum Medienordner für Anzeigen („movies/Titel/datei.mkv“). */
export function mediaRelative(plan, p) {
  if (typeof p !== "string") return "";
  return plan?.platform === "truenas" ? p.replace(/^\/+/, "") : p.startsWith("/data/media/") ? p.slice("/data/media/".length) : p;
}

/** Papierkorb je ARR-App. TrueNAS: im selben Dataset wie die Bibliothek (Löschen = Verschieben, keine Kopie);
 *  Punkt-Ordner überspringen Radarr/Sonarr/Jellyfin beim Einlesen. */
export function recycleBin(plan, service) {
  if (plan?.platform === "truenas")
    return { Radarr: HEXOS.movies + "/.stackpilot-papierkorb", Sonarr: HEXOS.tv + "/.stackpilot-papierkorb" }[service] || null;
  return { Radarr: "/data/papierkorb/filme", Sonarr: "/data/papierkorb/serien" }[service] || null;
}

/** Ordner für die Platzprüfung vor Downloads/Anfragen: Docker der Datenordner, TrueNAS das Download-Dataset. */
export function primaryStoragePath(plan) {
  if (plan?.platform === "truenas") { const h = mediaLayout(plan).host; return h.downloads || h.movies || null; }
  return typeof plan?.spec?.path === "string" ? plan.spec.path : null;
}

/** Ordner für Sicherungskopien beim Ersetzen von Dateien (Container-Pfad, für die ARR-App sichtbar).
 *  TrueNAS: im Dataset der Bibliothek, damit der Rückimport ohne Umweg über ein anderes Dataset geht. */
export function versionsPath(plan, kind) {
  if (plan?.platform === "truenas") return mediaRoot(plan, kind === "movie" || kind === "movies" ? "movies" : "tv") + "/.stackpilot-versions";
  return "/data/.stackpilot-versions";
}

/** Musikordner für StackPilots Musik-Ansicht: Wurzel (ohne Links geöffnet) + Unterordner darunter. */
export function musicLocation(plan) {
  if (plan?.platform === "truenas") return plan.storage?.music ? { root: plan.storage.music, segments: [] } : null;
  return typeof plan?.spec?.path === "string" ? { root: plan.spec.path, segments: ["media", "music"] } : null;
}

/** Liegt ein Container-Pfad in einem der gemeinsamen Ordner (Bibliotheken oder Downloads)? */
export function sharedPath(plan, p) {
  const c = mediaLayout(plan).container;
  if (plan?.platform !== "truenas") return typeof p === "string" && p.startsWith("/data/");
  return [...KINDS, "downloads"].some((k) => inside(c[k], p));
}
