// Client für den Authentik-Ausführungsdienst (identity/runner.py) in der TrueNAS-Betriebsart.
// Ersetzt `docker exec … ak shell` bzw. `ak apply_blueprint`. Nur bekannte Programme (Hash-Liste),
// nur über 127.0.0.1 und mit Schlüssel aus den Identitätsdaten.
import { readFile, writeFile, chmod, rename, copyFile } from "node:fs/promises";
import { randomBytes, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

export const RUNNER_PORT = 19099;
// Programme, die StackPilot in Authentik ausführen darf (identity/*.py)
export const RUNNER_PROGRAMS = ["viewers.py", "settings.py", "security-status.py"];

const sha = (text) => createHash("sha256").update(text).digest("hex");
const here = (name) => new URL(`../identity/${name}`, import.meta.url);

export function authentikRunner(env = process.env, fetchImpl = globalThis.fetch) {
  if (env.STACKPILOT_PLATFORM !== "truenas") return null;
  const port = Number(env.STACKPILOT_AUTHENTIK_RUNNER_PORT) || RUNNER_PORT;
  const post = async (record, route, body, timeout) => {
    const key = (await readFile(path.join(record.directory, "secrets", "runner_key"), "utf8")).trim();
    const r = await fetchImpl(`http://127.0.0.1:${port}${route}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-StackPilot-Key": key },
      body: JSON.stringify({ ...body, timeout: Math.ceil(timeout / 1000) }), signal: AbortSignal.timeout(timeout + 10000),
    });
    if (!r.ok) throw Error(r.status === 403 ? "Programm oder Schlüssel abgelehnt" : `Ausführungsdienst ${r.status}`);
    return r.json();
  };
  return {
    shell: (record, program, request, timeout = 60000) => post(record, "/shell", { program, request }, timeout),
    blueprint: (record, timeout = 120000) => post(record, "/blueprint", {}, timeout),
  };
}

/** Dateien des Ausführungsdienstes in die Identitätsdaten legen (Schlüssel nur einmal erzeugen). */
export async function prepareRunnerFiles(directory) {
  const key = path.join(directory, "secrets", "runner_key");
  if (!existsSync(key)) {
    const tmp = `${key}.${randomBytes(4).toString("hex")}`;
    await writeFile(tmp, randomBytes(32).toString("base64url") + "\n", { mode: 0o600, flag: "wx" });
    await rename(tmp, key);
  }
  await chmod(key, 0o600);
  const hashes = [];
  for (const name of RUNNER_PROGRAMS) hashes.push(sha(await readFile(here(name), "utf8")));
  await writeFile(path.join(directory, "config", "runner-allowed.json"), JSON.stringify(hashes), { mode: 0o600 });
  await copyFile(here("runner.py"), path.join(directory, "config", "runner.py"));
  await chmod(path.join(directory, "config", "runner.py"), 0o600);
  return hashes;
}

/** Dienst „runner“ zur Identitäts-App hinzufügen (gleiches Abbild/Härtung wie der Worker). */
export function withRunner(compose, hostDir, port = RUNNER_PORT) {
  const worker = compose.services.worker;
  if (!worker) throw Error("Authentik-Worker fehlt in der Beschreibung.");
  const runner = structuredClone(worker);
  runner.entrypoint = ["dumb-init", "--", "python", "/stackpilot/runner.py"];
  delete runner.command;
  runner.environment = { ...runner.environment, RUNNER_PORT: "8099" };
  runner.volumes = [
    ...worker.volumes.filter((v) => !v.includes("/stackpilot/start.py")),
    `${hostDir}/config/runner.py:/stackpilot/runner.py:ro`,
    `${hostDir}/config/runner-allowed.json:/stackpilot/runner-allowed.json:ro`,
  ];
  runner.networks = ["identity", "ingress"];
  // eigene Gesundheitsprüfung: Dienst antwortet (ohne Schlüssel mit 403)
  runner.healthcheck = {
    test: ["CMD", "python", "-c", "import urllib.request as u,sys\ntry: u.urlopen(u.Request('http://127.0.0.1:8099/shell',data=b'{}'),timeout=5)\nexcept Exception as e: sys.exit(0 if getattr(e,'code',0)==403 else 1)\nsys.exit(1)"],
    interval: "30s", timeout: "10s", retries: 3, start_period: "20s",
  };
  runner.ports = [`127.0.0.1:${port}:8099`];
  return { ...compose, services: { ...compose.services, runner } };
}
