"""接口测试：python3 -m unittest server/test_api.py"""

import base64
import hashlib
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import api

ORIGIN = "https://example.test"
SALT = b"0123456789abcdef"


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = Path(self.dir.name)
        (root / "legacy.json").write_text(json.dumps({"a|1": 100, "b|1": 100, "c|1": 200}))
        with sqlite3.connect(root / "state.db") as db:
            db.execute("CREATE TABLE watched (fight_id TEXT PRIMARY KEY, watched_at INTEGER NOT NULL)")
            db.executemany("INSERT INTO watched VALUES (?, ?)", [("a|1", 50), ("b|1", 40), ("c|1", 60)])
        config = api.Config("me", SALT, hashlib.scrypt(b"right", salt=SALT, n=2**14, r=8, p=1, dklen=32), root, ORIGIN)
        self.root, self.config = root, config
        self.server = api.Server(("127.0.0.1", 0), config, root)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.cookie = None

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.dir.cleanup()

    def call(self, method, path, body=None, origin=ORIGIN, raw=None):
        headers = {"Content-Type": "application/json"}
        if origin:
            headers["Origin"] = origin
        if self.cookie:
            headers["Cookie"] = self.cookie
        data = raw if raw is not None else json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"http://127.0.0.1:{self.server.server_address[1]}{path}", data=data, method=method, headers=headers)
        try:
            reply = urllib.request.urlopen(request)
        except urllib.error.HTTPError as error:
            reply = error
        with reply:
            self.set_cookie = reply.headers.get("Set-Cookie")
            return reply.status, json.loads(reply.read())

    def sign_in(self):
        status, _ = self.call("POST", "/login", {"username": "me", "password": "right"})
        self.assertEqual(status, 200)
        self.cookie = self.set_cookie.split(";")[0]

    def test_cookie_flags(self):
        self.sign_in()
        for flag in ("HttpOnly", "Secure", "SameSite=", "Path=/ufc-legends/"):
            self.assertIn(flag, self.set_cookie)

    def test_migration_merges_and_runs_once(self):
        self.sign_in()
        entries = {e["bout"]: e["at"] for e in self.call("GET", "/log")[1]["entries"]}
        self.assertEqual(entries, {100: 40, 200: 60})
        self.call("PUT", "/log", {"bout": 100, "watched": False})
        store = api.Store(self.root, self.root)
        self.assertEqual([e["bout"] for e in store.entries()], [200])

    def test_needs_login_and_origin(self):
        self.assertEqual(self.call("GET", "/log")[0], 401)
        self.assertEqual(self.call("PUT", "/log", {"bout": 1, "watched": True})[0], 401)
        self.assertEqual(self.call("PUT", "/override", {"kind": "shelf", "key": 1, "value": "1"})[0], 401)
        self.assertEqual(self.call("GET", "/people?q=jones")[0], 401)
        self.sign_in()
        self.assertEqual(self.call("PUT", "/log", {"bout": 1, "watched": True}, origin="https://evil.test")[0], 403)
        self.assertEqual(self.call("PUT", "/log", {"bout": 1, "watched": True}, origin=None)[0], 403)

    def test_entry_round_trip(self):
        self.sign_in()
        self.assertEqual(self.call("PUT", "/log", {"bout": 7, "watched": True, "at": 1000, "rating": 5, "note": "好看"})[0], 200)
        self.assertIn({"bout": 7, "at": 1000, "rating": 5, "note": "好看"}, self.call("GET", "/log")[1]["entries"])
        self.call("PUT", "/log", {"bout": 7, "watched": False})
        self.assertNotIn(7, [e["bout"] for e in self.call("GET", "/log")[1]["entries"]])

    def test_bad_input(self):
        self.sign_in()
        for body in ({"bout": "x", "watched": True}, {"bout": -1, "watched": True}, {"bout": True, "watched": True}, {"bout": 1, "rating": 6}, {"bout": 1, "note": 3}, {"bout": 1, "at": 10**12}):
            self.assertEqual(self.call("PUT", "/log", body)[0], 400, body)
        self.assertEqual(self.call("PUT", "/log", raw=b"{oops")[0], 400)
        self.assertEqual(self.call("PUT", "/log", raw=b"[1]")[0], 400)
        self.assertEqual(self.call("PUT", "/log", raw=b"x" * (api.MAX_BODY + 1))[0], 400)
        self.assertEqual(self.call("PUT", "/override", {"kind": "other", "key": 1, "value": "1"})[0], 400)

    def test_wrong_password_is_limited(self):
        codes = [self.call("POST", "/login", {"username": "me", "password": "no"})[0] for _ in range(12)]
        self.assertEqual(codes[0], 401)
        self.assertEqual(codes[-1], 429)

    def test_logout(self):
        self.sign_in()
        self.call("POST", "/logout", {})
        self.assertEqual(self.call("GET", "/log")[0], 401)


if __name__ == "__main__":
    unittest.main()
