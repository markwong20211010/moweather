# -*- coding: utf-8 -*-
import hashlib
import hmac
import json
import posixpath
import secrets
import threading
import time
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
SERVER_ADDRESS = ("127.0.0.1", 8100)
AUTH_FILE = Path(__file__).with_name("auth.json")
SESSION_COOKIE = "macau_weather_session"
PUBLIC_PATHS = {
    "/login.html",
    "/auth.js",
    "/auth.css",
    "/manifest.json",
    "/icons/app_icon.svg",
    "/icons/app_icon_192.png",
    "/icons/app_icon_512.png",
    "/icons/app_icon_maskable_512.png",
    "/icons/apple-touch-icon.png",
}
PROTECTED_PATHS = {"/", "/index.html", "/app.js", "/data.json"}
HIDDEN_PATHS = {"/auth.json", "/fetch_data.py", "/generate_auth.py", "/weather_server.py"}


def load_auth_config():
    if not AUTH_FILE.is_file():
        raise FileNotFoundError(
            "auth.json is missing. Run the standalone generate_auth.py first."
        )
    config = json.loads(AUTH_FILE.read_text(encoding="utf-8"))
    if config.get("algorithm") != "PBKDF2" or config.get("hashAlgorithm") != "SHA-256":
        raise ValueError("auth.json must use PBKDF2 with SHA-256.")
    iterations = config.get("iterations")
    if not isinstance(iterations, int) or not 100_000 <= iterations <= 5_000_000:
        raise ValueError("auth.json has an invalid PBKDF2 iteration count.")
    salt = bytes.fromhex(config["salt"])
    expected_hash = bytes.fromhex(config["hash"])
    if len(salt) < 16 or len(expected_hash) != 32:
        raise ValueError("auth.json contains an invalid salt or hash.")
    return {
        "iterations": iterations,
        "salt": salt,
        "hash": expected_hash.hex(),
    }


class WeatherRequestHandler(SimpleHTTPRequestHandler):
    auth_config = None
    sessions = {}
    sessions_lock = threading.Lock()

    def request_path(self):
        path = unquote(urlsplit(self.path).path).replace("\\", "/")
        return posixpath.normpath("/" + path.lstrip("/"))

    def end_headers(self):
        if self.request_path() in PROTECTED_PATHS:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def is_authenticated(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            return False
        morsel = cookie.get(SESSION_COOKIE)
        if morsel is None:
            return False
        token = morsel.value
        now = time.time()
        with self.sessions_lock:
            expires_at = self.sessions.get(token)
            if expires_at is None:
                return False
            if expires_at <= now:
                del self.sessions[token]
                return False
        return True

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.request_path()
        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if path == "/auth/status":
            self.send_json(200, {"authenticated": self.is_authenticated()})
            return
        if path in HIDDEN_PATHS:
            self.send_error(404)
            return
        authenticated = self.is_authenticated()
        if path in {"/", "/index.html"} and not authenticated:
            self.send_response(303)
            self.send_header("Location", "/login.html")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        if path not in PUBLIC_PATHS and not authenticated:
            self.send_error(401, "Authentication required")
            return
        super().do_GET()

    def do_HEAD(self):
        path = self.request_path()
        if path in HIDDEN_PATHS:
            self.send_error(404)
            return
        authenticated = self.is_authenticated()
        if path in {"/", "/index.html"} and not authenticated:
            self.send_response(303)
            self.send_header("Location", "/login.html")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        if path not in PUBLIC_PATHS and not authenticated:
            self.send_error(401, "Authentication required")
            return
        super().do_HEAD()

    def do_POST(self):
        if self.request_path() != "/auth":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not origin or urlsplit(origin).netloc != self.headers.get("Host"):
            self.send_error(403, "Invalid request origin")
            return
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            self.send_error(415, "Expected JSON")
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400, "Invalid content length")
            return
        if not 1 <= content_length <= 4096:
            self.send_error(413, "Invalid request size")
            return
        try:
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_error(400, "Invalid JSON")
            return
        password = payload.get("password") if isinstance(payload, dict) else None
        if not isinstance(password, str) or not password:
            self.send_json(400, {"error": "請輸入密碼。"})
            return
        candidate = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            self.auth_config["salt"],
            self.auth_config["iterations"],
        ).hex()
        if not hmac.compare_digest(candidate, self.auth_config["hash"]):
            self.send_json(401, {"error": "密碼不正確。"})
            return

        token = secrets.token_urlsafe(32)
        with self.sessions_lock:
            now = time.time()
            self.sessions.update({
                key: expiry for key, expiry in self.sessions.items() if expiry > now
            })
            self.sessions[token] = now + SESSION_TTL_SECONDS
        cookie = SimpleCookie()
        cookie[SESSION_COOKIE] = token
        cookie[SESSION_COOKIE]["path"] = "/"
        cookie[SESSION_COOKIE]["httponly"] = True
        cookie[SESSION_COOKIE]["samesite"] = "Strict"
        cookie[SESSION_COOKIE]["max-age"] = str(SESSION_TTL_SECONDS)
        self.send_response(204)
        self.send_header("Set-Cookie", cookie[SESSION_COOKIE].OutputString())
        self.send_header("Cache-Control", "no-store")
        self.end_headers()


def main():
    WeatherRequestHandler.auth_config = load_auth_config()
    server = ThreadingHTTPServer(SERVER_ADDRESS, WeatherRequestHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        updater.join(timeout=2)


if __name__ == "__main__":
    main()
