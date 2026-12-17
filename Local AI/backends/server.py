import http.client
import json
import mimetypes
import os
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parent.parent
HOST = "127.0.0.1"
PORT = 8765
OLLAMA_HOST = "127.0.0.1"
OLLAMA_PORT = 11434
API_PATHS = {"/api/chat", "/api/pull"}
ALLOWED_ORIGINS = {f"http://{HOST}:{PORT}", f"http://localhost:{PORT}"}
OLLAMA_PROCESS = None
OLLAMA_LOCK = threading.Lock()


def ollama_ready():
    connection = None
    try:
        connection = http.client.HTTPConnection(OLLAMA_HOST, OLLAMA_PORT, timeout=1)
        connection.request("GET", "/api/tags")
        response = connection.getresponse()
        response.read()
        return response.status == 200
    except OSError:
        return False
    finally:
        if connection:
            connection.close()


def start_ollama():
    global OLLAMA_PROCESS
    with OLLAMA_LOCK:
        if ollama_ready():
            return True, "Ollama is running."

        executable = shutil.which("ollama")
        if not executable:
            return False, "Ollama was not found. Install Ollama, then restart Dan AI."

        if not OLLAMA_PROCESS or OLLAMA_PROCESS.poll() is not None:
            options = {
                "stdin": subprocess.DEVNULL,
                "stdout": subprocess.DEVNULL,
                "stderr": subprocess.DEVNULL,
            }
            if os.name == "nt":
                options["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            else:
                options["start_new_session"] = True

            try:
                OLLAMA_PROCESS = subprocess.Popen([executable, "serve"], **options)
            except OSError as error:
                return False, f"Could not start Ollama: {error}"

        for _ in range(20):
            if ollama_ready():
                return True, "Ollama started."
            time.sleep(0.25)

        return False, "Ollama did not start. Open Ollama and try again."


class DanAIHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    server_version = "DanAIBackend/1.0"

    def log_message(self, format_string, *args):
        print(f"{self.log_date_time_string()} {format_string % args}")

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def get_static_file(self, request_path):
        path = Path(unquote(request_path)).as_posix()
        if path in {"/", "/frontend"}:
            self.send_response(302)
            self.send_header("Location", "/frontend/")
            self.end_headers()
            return

        if path.startswith("/frontend/"):
            base = ROOT / "frontend"
            candidate = base / path.removeprefix("/frontend/")
        elif path.startswith("/images/"):
            base = ROOT / "images"
            candidate = base / path.removeprefix("/images/")
        elif path == "/backends/ollama-api.js":
            base = ROOT / "backends"
            candidate = base / "ollama-api.js"
        else:
            self.send_error(404)
            return

        resolved = candidate.resolve()
        try:
            resolved.relative_to(base.resolve())
            if resolved.is_dir():
                resolved = resolved / "index.html"
            body = resolved.read_bytes()
        except (OSError, ValueError):
            self.send_error(404)
            return

        content_type, _ = mimetypes.guess_type(resolved.name)
        if content_type in {"text/html", "text/css", "application/javascript"}:
            content_type = f"{content_type}; charset=utf-8"

        self.send_response(200)
        self.send_header("Content-Type", content_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def proxy_ollama(self, method, path, body=None):
        connection = http.client.HTTPConnection(OLLAMA_HOST, OLLAMA_PORT, timeout=600)
        headers_sent = False
        try:
            headers = {"Content-Type": "application/json"} if body is not None else {}
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            self.send_response(response.status)
            self.send_header("Content-Type", response.getheader("Content-Type", "application/json"))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            headers_sent = True
            while True:
                chunk = response.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        except OSError as error:
            if not headers_sent:
                self.send_json(502, {"error": f"Could not reach Ollama: {error}"})
        finally:
            connection.close()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/status":
            running, message = start_ollama()
            self.send_json(200 if running else 503, {"running": running, "message": message})
            return
        if path == "/api/tags":
            running, message = start_ollama()
            if not running:
                self.send_json(503, {"error": message})
                return
            self.proxy_ollama("GET", path)
            return
        self.get_static_file(path)

    def do_POST(self):
        path = urlsplit(self.path).path
        origin = self.headers.get("Origin")
        if origin and origin not in ALLOWED_ORIGINS:
            self.send_error(403)
            return
        if path not in API_PATHS:
            self.send_error(404)
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400)
            return
        if content_length < 1 or content_length > 8_000_000:
            self.send_error(413)
            return

        body = self.rfile.read(content_length)
        try:
            json.loads(body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_error(400)
            return

        running, message = start_ollama()
        if not running:
            self.send_json(503, {"error": message})
            return
        self.proxy_ollama("POST", path, body)


def main():
    server = ThreadingHTTPServer((HOST, PORT), DanAIHandler)
    print(f"Dan AI backend: http://{HOST}:{PORT}/frontend/")
    _, message = start_ollama()
    print(f"Ollama: {message}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
