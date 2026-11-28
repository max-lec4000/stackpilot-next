# StackPilot-Ausführungsdienst für Authentik in der TrueNAS-Betriebsart (Phase A2, Etappe 5).
# Auf TrueNAS gibt es kein `docker exec`. Dieser Dienst läuft im Authentik-Abbild neben dem Worker und
# führt NUR die festen StackPilot-Programme aus (SHA-256 aus /stackpilot/runner-allowed.json) – mit
# `ak shell` genau wie bisher über docker exec. Erreichbar nur über 127.0.0.1 des NAS und mit Schlüssel.
import hashlib, hmac, json, os, subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WRAPPER = 'import io,json,sys\nv=json.loads(sys.stdin.read())\nsys.stdin=io.StringIO(json.dumps(v["request"]))\nexec(v["program"])'
KEY_FILE = "/run/secrets/runner_key"
ALLOWED_FILE = "/stackpilot/runner-allowed.json"
LIMIT = 2 * 1024 * 1024


def key():
    with open(KEY_FILE, encoding="utf-8") as f:
        return f.read().strip()


def child_env():
    # wie start.py: Geheimnisse aus /run/secrets in die Umgebung (Blueprint braucht z. B. STACKPILOT_OIDC_SECRET)
    env = dict(os.environ)
    for var, name in (("AUTHENTIK_BOOTSTRAP_PASSWORD", "admin_password"), ("STACKPILOT_OIDC_SECRET", "oidc_secret")):
        try:
            with open("/run/secrets/" + name, encoding="utf-8") as f:
                value = f.read().strip()
            if len(value) >= 32:
                env[var] = value
        except OSError:
            pass
    env["AUTHENTIK_BOOTSTRAP_EMAIL"] = "admin@localhost.invalid"
    return env


def allowed():
    with open(ALLOWED_FILE, encoding="utf-8") as f:
        return set(json.load(f))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path not in ("/shell", "/blueprint"):
            return self.send(404, {})
        if not hmac.compare_digest(self.headers.get("X-StackPilot-Key", ""), key()):
            return self.send(403, {})
        length = int(self.headers.get("Content-Length") or 0)
        if length > LIMIT:
            return self.send(413, {})
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/blueprint":
            cmd, stdin = ["/lifecycle/ak", "apply_blueprint", "/blueprints/.stackpilot/stackpilot.yaml"], b""
        else:
            program = body.get("program", "")
            if hashlib.sha256(program.encode()).hexdigest() not in allowed():
                return self.send(403, {"error": "program"})
            cmd = ["/lifecycle/ak", "shell", "-c", WRAPPER]
            stdin = json.dumps({"program": program, "request": body.get("request", {})}).encode()
        try:
            p = subprocess.run(cmd, input=stdin, capture_output=True, timeout=int(body.get("timeout", 60)), env=child_env())
        except subprocess.TimeoutExpired:
            return self.send(504, {"error": "timeout"})
        self.send(200, {"code": p.returncode, "stdout": p.stdout.decode(errors="replace")[-LIMIT:],
                        "stderr": p.stderr.decode(errors="replace")[-LIMIT:]})


ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("RUNNER_PORT", "8099"))), Handler).serve_forever()
