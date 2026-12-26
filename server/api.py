#!/usr/bin/env python3
"""单用户登录、观看记录和片架管理接口。只监听本机，由 Caddy 转发 /ufc-legends/api/*。"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from contextlib import closing, contextmanager
from dataclasses import dataclass
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

COOKIE = "ufc_legends_session"
SESSION_TTL = 180 * 86400
RENEW_AFTER = 7 * 86400
MAX_BODY = 16 * 1024


@dataclass(frozen=True)
class Config:
    username: str
    salt: bytes
    digest: bytes
    data_dir: Path
    origin: str
    secure: bool = True

    @classmethod
    def from_env(cls):
        env = os.environ
        return cls(
            username=env["UFC_AUTH_USERNAME"],
            salt=base64.b64decode(env["UFC_AUTH_PASSWORD_SALT"], validate=True),
            digest=base64.b64decode(env["UFC_AUTH_PASSWORD_HASH"], validate=True),
            data_dir=Path(env.get("UFC_DATA_DIR", "/var/lib/ufc-legends-auth")),
            origin=env.get("UFC_AUTH_ALLOWED_ORIGIN", "https://www.liaoxingyi.com"),
            secure=env.get("UFC_AUTH_COOKIE_SECURE", "1") != "0",
        )

    def verify(self, username, password):
        if not isinstance(username, str) or not isinstance(password, str):
            return False
        candidate = hashlib.scrypt(password.encode(), salt=self.salt, n=2**14, r=8, p=1, dklen=32)
        return hmac.compare_digest(username.encode(), self.username.encode()) & hmac.compare_digest(candidate, self.digest)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def fold(text):
    return re.sub(r"[^a-z0-9]+", " ", unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()).strip()


class Store:
    def __init__(self, data_dir, seed_dir):
        self.path, self.feed = Path(data_dir) / "state.db", Path(data_dir) / "feed.db"
        with self.connect() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS log (bout INTEGER PRIMARY KEY, watched_at INTEGER NOT NULL, rating INTEGER, note TEXT NOT NULL DEFAULT '');
                CREATE TABLE IF NOT EXISTS override (kind TEXT, key INTEGER, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (kind, key));
                CREATE TABLE IF NOT EXISTS migration (name TEXT PRIMARY KEY, done_at INTEGER NOT NULL);
            """)
        self.migrate(Path(seed_dir) / "legacy.json")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        try:
            with db:
                yield db
        finally:
            db.close()

    def migrate(self, mapping_file):
        """旧站按“选手|日期|赛事|对手”记录，同一场会记两遍。换成比赛编号，两遍合成一条，取较早的时间。旧表保留不动。"""
        with self.connect() as db:
            if db.execute("SELECT 1 FROM migration WHERE name = 'legacy-watched'").fetchone():
                return
            if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'watched'").fetchone() and mapping_file.exists():
                mapping = json.loads(mapping_file.read_text("utf-8"))
                for key, stamp in db.execute("SELECT fight_id, watched_at FROM watched ORDER BY watched_at").fetchall():
                    if key in mapping:
                        db.execute("INSERT OR IGNORE INTO log (bout, watched_at) VALUES (?, ?)", (mapping[key], stamp))
                    else:
                        print("旧记录对不上比赛：", key, flush=True)
            db.execute("INSERT INTO migration VALUES ('legacy-watched', ?)", (int(time.time()),))

    def login(self):
        token, now = secrets.token_urlsafe(32), int(time.time())
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            db.execute("INSERT INTO sessions VALUES (?, ?)", (digest(token), now + SESSION_TTL))
        return token

    def session(self, token):
        """返回剩余秒数，无效时返回 0。"""
        if not token:
            return 0
        with self.connect() as db:
            row = db.execute("SELECT expires_at FROM sessions WHERE token_hash = ?", (digest(token),)).fetchone()
        return max(0, row[0] - int(time.time())) if row else 0

    def renew(self, token):
        with self.connect() as db:
            db.execute("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", (int(time.time()) + SESSION_TTL, digest(token)))

    def logout(self, token):
        if token:
            with self.connect() as db:
                db.execute("DELETE FROM sessions WHERE token_hash = ?", (digest(token),))

    def entries(self):
        with self.connect() as db:
            return [{"bout": b, "at": a, "rating": r, "note": n} for b, a, r, n in db.execute("SELECT bout, watched_at, rating, note FROM log ORDER BY watched_at DESC")]

    def save(self, bout, at, rating, note):
        with self.connect() as db:
            db.execute("INSERT INTO log VALUES (?, ?, ?, ?) ON CONFLICT(bout) DO UPDATE SET watched_at = excluded.watched_at, rating = excluded.rating, note = excluded.note",
                       (bout, at, rating, note))

    def remove(self, bout):
        with self.connect() as db:
            db.execute("DELETE FROM log WHERE bout = ?", (bout,))

    def override(self, kind, key, value):
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO override VALUES (?, ?, ?, ?)", (kind, key, value, int(time.time())))

    def find_people(self, query):
        words = fold(query).split()
        if not words or not self.feed.exists():
            return []
        with closing(sqlite3.connect(f"file:{self.feed}?mode=ro", uri=True, timeout=5)) as db:
            rows = db.execute("SELECT p.id, p.name, p.json, count(e.eid) FROM person p LEFT JOIN fighter_event e ON e.fid = p.id GROUP BY p.id").fetchall()
        hits = [(fid, name, body, n) for fid, name, body, n in rows if all(w in fold(name) for w in words)]
        hits.sort(key=lambda x: -x[3])
        return [{"id": fid, "name": name, "record": json.loads(body)["record"], "fights": n} for fid, name, body, n in hits[:8]]


class Limiter:
    """同一地址 15 分钟内最多错 8 次。"""

    def __init__(self):
        self.lock, self.failures = threading.Lock(), {}

    def blocked(self, address):
        with self.lock:
            recent = [t for t in self.failures.get(address, []) if time.monotonic() - t < 900]
            if recent:
                self.failures[address] = recent
            else:
                self.failures.pop(address, None)
            return len(recent) >= 8

    def fail(self, address):
        with self.lock:
            self.failures.setdefault(address, []).append(time.monotonic())

    def clear(self, address):
        with self.lock:
            self.failures.pop(address, None)


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, config, seed_dir):
        self.config, self.store, self.limiter = config, Store(config.data_dir, seed_dir), Limiter()
        super().__init__(address, Handler)


class BadRequest(Exception):
    pass


def integer(value, low, high):
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise BadRequest
    return value


def text(value, limit):
    if not isinstance(value, str) or len(value) > limit or "\x00" in value:
        raise BadRequest
    return value.strip()


class Handler(BaseHTTPRequestHandler):
    server_version = "UFCLegends/2.0"
    timeout = 20

    def log_message(self, pattern, *args):
        print(self.command, urlsplit(self.path).path, args[1] if len(args) > 1 else "", flush=True)

    def reply(self, status, payload, cookie=None):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if cookie is not None:
            token, age = cookie
            secure = "; Secure" if self.server.config.secure else ""
            self.send_header("Set-Cookie", f"{COOKIE}={token}; Path=/ufc-legends/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY or self.headers.get_content_type() != "application/json":
                raise BadRequest
            value = json.loads(self.rfile.read(size))
        except ValueError as error:
            raise BadRequest from error
        if not isinstance(value, dict):
            raise BadRequest
        return value

    def token(self):
        jar = cookies.SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except cookies.CookieError:
            return None
        return jar[COOKIE].value if COOKIE in jar else None

    def handle_route(self, method):
        parts = urlsplit(self.path)
        route, store = parts.path.rstrip("/"), self.server.store
        try:
            if method != "GET" and self.headers.get("Origin") != self.server.config.origin:
                return self.reply(403, {"error": "origin_rejected"})
            token = self.token()
            left = store.session(token)
            if (method, route) == ("GET", "/health"):
                return self.reply(200, {"ok": True})
            if (method, route) == ("GET", "/session"):
                cookie = None
                if left and SESSION_TTL - left > RENEW_AFTER:
                    store.renew(token)
                    cookie = (token, SESSION_TTL)
                return self.reply(200, {"authenticated": bool(left), "username": self.server.config.username if left else None}, cookie)
            if (method, route) == ("POST", "/login"):
                return self.login()
            if (method, route) == ("POST", "/logout"):
                store.logout(token)
                return self.reply(200, {"ok": True}, ("", 0))
            if not left:
                return self.reply(401, {"error": "authentication_required"})
            if (method, route) == ("GET", "/log"):
                return self.reply(200, {"entries": store.entries()})
            if (method, route) == ("PUT", "/log"):
                data = self.body()
                bout = integer(data.get("bout"), 1, 10**9)
                if data.get("watched") is False:
                    store.remove(bout)
                    return self.reply(200, {"ok": True})
                rating = data.get("rating")
                entry = {
                    "bout": bout, "at": integer(data.get("at", int(time.time())), 0, int(time.time()) + 86400),
                    "rating": None if rating is None else integer(rating, 1, 5), "note": text(data.get("note", ""), 500),
                }
                store.save(entry["bout"], entry["at"], entry["rating"], entry["note"])
                return self.reply(200, {"entry": entry})
            if (method, route) == ("GET", "/people"):
                return self.reply(200, {"people": store.find_people(parse_qs(parts.query).get("q", [""])[0][:60])})
            if (method, route) == ("PUT", "/override"):
                data = self.body()
                kind, value = data.get("kind"), text(data.get("value"), 40)
                if kind not in ("shelf", "roster") or (kind == "shelf" and value not in ("0", "1")) or not value:
                    raise BadRequest
                store.override(kind, integer(data.get("key"), 1, 10**9), value)
                return self.reply(200, {"ok": True})
            return self.reply(404, {"error": "not_found"})
        except BadRequest:
            return self.reply(400, {"error": "invalid_request"})

    def login(self):
        address = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip() or self.client_address[0]
        if self.server.limiter.blocked(address):
            return self.reply(429, {"error": "too_many_attempts"})
        data = self.body()
        if not self.server.config.verify(data.get("username"), data.get("password")):
            self.server.limiter.fail(address)
            return self.reply(401, {"error": "invalid_credentials"})
        self.server.limiter.clear(address)
        return self.reply(200, {"authenticated": True, "username": self.server.config.username}, (self.server.store.login(), SESSION_TTL))

    def do_GET(self):
        self.handle_route("GET")

    def do_POST(self):
        self.handle_route("POST")

    def do_PUT(self):
        self.handle_route("PUT")


def main():
    host, _, port = os.environ.get("UFC_API_LISTEN", "127.0.0.1:18765").partition(":")
    seed = os.environ.get("UFC_SEED_DIR", Path(__file__).parent / "seed")
    Server((host, int(port)), Config.from_env(), seed).serve_forever()


if __name__ == "__main__":
    main()
