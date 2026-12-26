"""同步测试：用假的官方接口走完一个比赛日。python3 -m unittest server/test_sync.py"""

import datetime as dt
import json
import sqlite3
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build
import sync

SEED = Path(__file__).parent.parent / "seed"
ROSTER = [f["id"] for f in json.loads((SEED / "roster.json").read_text("utf-8"))]
SONG, RIVAL = 3030, 900001


def stamp(hours):
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%MZ")


def man(fid, out=None, wins=20):
    return {"FighterId": fid, "Name": {"FirstName": "F", "LastName": str(fid)}, "UFCLink": f"http://www.ufc.com/athlete/f-{fid}",
            "Record": {"Wins": wins, "Losses": 5, "Draws": 0, "NoContests": 0}, "Outcome": {"Outcome": out}}


def bout(fid, a, b, order, final=False, title=False, wins=20):
    return {"FightId": fid, "FightOrder": order, "Status": "Final" if final else "Upcoming", "CardSegment": "Main",
            "WeightClass": {"Description": "Bantamweight"}, "RuleSet": {"PossibleRounds": 5 if title else 3},
            "Accolades": [{"Type": "Belt", "Name": "UFC Bantamweight Title"}] if title else [],
            "Result": {"Method": "KO/TKO", "EndingRound": 2, "EndingTime": "1:23"} if final else {},
            "Fighters": [man(a, "Win" if final else None, wins), man(b, "Loss" if final else None)]}


class MatchDay(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = Path(self.dir.name)
        # 第 1 场：把名单里的人都凑进一场旧赛事；第 2 场：宋亚东的冠军战
        pairs = [(ROSTER[i], ROSTER[i + 1] if i + 1 < len(ROSTER) else 900002) for i in range(0, len(ROSTER), 2)]
        self.feed = {1: {"EventId": 1, "Name": "UFC 1: Test", "StartTime": "2020-01-05T00:00Z", "Status": "Final",
                         "FightCard": [bout(10 + i, a, b, i + 1, True) for i, (a, b) in enumerate(pairs)]}}
        self.down, self.asked = False, []
        self.real, sync.fetch = sync.fetch, self.fetch
        self.sync = sync.Sync(root, root / "site", SEED)
        self.data = root / "site" / "data"

    def tearDown(self):
        sync.fetch = self.real
        self.sync.store.db.close()
        self.dir.cleanup()

    def fetch(self, url, **_):
        self.asked.append(url)
        if self.down:
            raise OSError("断网")
        if "/event/live/" in url:
            return json.dumps({"LiveEventDetail": self.feed.get(int(url.split("/")[-1][:-5]), {})}).encode()
        if "/fight/live/" in url:
            return b'{"LiveFightDetail": {}}'
        raise urllib.error.HTTPError(url, 404, "", None, None)

    def card(self, start, status, final=False, live=None, wins=20):
        event = {"EventId": 2, "Name": "UFC 999: Song vs Rival", "StartTime": start, "Status": status, "FightCard": [bout(99, SONG, RIVAL, 1, final, True, wins)]}
        self.feed[2] = {**event, **(live or {})}

    def tick(self, stale=True):
        if stale:  # 当作上次抓取是一天前
            self.sync.store.db.execute("UPDATE event SET fetched = 0")
        wait = self.sync.tick()
        return wait, *(json.loads((self.data / f"{n}.json").read_text("utf-8")) for n in ("status", "library", "live"))

    def test_match_day(self):
        self.card(stamp(72), "Upcoming")
        _, status, library, live = self.tick()
        self.assertFalse(status["on"])
        self.assertEqual(live["events"][0]["f"][0]["mine"], 1)
        self.assertNotIn("w", next(b for b in library["bouts"] if b["id"] == 99))

        self.card(stamp(-1), "Live", live={"LiveFightId": 99, "LiveRoundNumber": 2, "LiveRoundElapsedTime": "3:10"})
        self.tick()
        wait, status, _, live = self.tick()
        self.assertTrue(status["on"])
        self.assertLessEqual(wait, 15)
        self.assertEqual(live["events"][0]["live"], {"f": 99, "r": 2, "t": "3:10"})

        self.card(stamp(-1), "Final", final=True, wins=21)
        self.tick()
        _, status, library, live = self.tick()
        self.assertFalse(status["on"])
        fight = next(b for b in library["bouts"] if b["id"] == 99)
        self.assertEqual((fight["w"], fight["r"], fight["t"], fight["s"], fight["auto"]), (SONG, 2, "1:23", 1, 1))
        self.assertEqual(next(f for f in library["fighters"] if f["id"] == SONG)["rec"][0], 21)
        self.assertEqual(live["events"][0]["st"], "Final")

    def test_live_event_is_polled_every_15_seconds(self):
        self.card(stamp(-1), "Live")
        self.tick()
        url = f"{sync.FEED}/event/live/2.json"
        self.asked.clear()
        self.tick(stale=False)
        self.assertNotIn(url, self.asked)
        self.sync.store.db.execute("UPDATE event SET fetched = fetched - 16")
        self.tick(stale=False)
        self.assertIn(url, self.asked)
        self.assertFalse([u for u in self.asked if "/athlete/" in u])  # 直播时不去下载照片

    def test_outage_keeps_published_data(self):
        self.card(stamp(72), "Upcoming")
        _, before, library, live = self.tick()
        self.down = True
        self.sync.store.db.execute("DELETE FROM meta WHERE key LIKE 'due:%'")
        _, after, library2, live2 = self.tick()
        self.assertEqual((before, library, live), (after, library2, live2))

    def test_missing_photo_waits_but_outage_retries_soon(self):
        self.tick()
        tried = lambda: self.sync.store.db.execute("SELECT max(tried), count(*) FROM photo WHERE ok = 0").fetchone()
        now = dt.datetime.now().timestamp()
        self.assertGreater(tried()[0], now - 60)  # 官网 404：两周后再看
        self.sync.store.db.execute("DELETE FROM photo")
        self.down = True
        self.tick()
        newest, count = tried()
        self.assertGreater(count, 0)
        self.assertAlmostEqual(newest, now - 14 * 86400 + 3600, delta=60)  # 断网：一小时后重试

    def test_photo_comes_from_reachable_host(self):
        page = b'<img src="https://ufc.com/images/styles/athlete_bio_full_body/s3/A_L.png?itok=x&amp;y=1">'
        sync.fetch = lambda url, **_: self.asked.append(url) or page
        cut, sync.cut_photo = sync.cut_photo, lambda *args: None
        try:
            self.assertTrue(self.sync.get_photo({"id": 5, "slug": "a"}))
        finally:
            sync.cut_photo = cut
        self.assertEqual(self.asked[-1], f"{sync.UFC}/images/styles/athlete_bio_full_body/s3/A_L.png?itok=x&y=1")

    def test_checked_time_survives_restart(self):
        _, status, _, _ = self.tick()
        self.assertEqual(sync.Sync(self.dir.name, Path(self.dir.name) / "site", SEED).reached[:16], status["checked"][:16])

    def test_new_event_appears_and_override_applies(self):
        self.tick()
        self.card(stamp(500), "Upcoming")
        self.sync.store.db.execute("DELETE FROM meta WHERE key = 'due:discover'")
        db = sqlite3.connect(self.sync.state_db)
        db.execute("CREATE TABLE override (kind TEXT, key INTEGER, value TEXT, updated_at INTEGER)")
        db.execute("INSERT INTO override VALUES ('roster', ?, '对手', 1)", (RIVAL,))
        db.execute("INSERT INTO override VALUES ('shelf', 10, '1', 1)")
        db.commit()
        db.close()
        _, _, library, live = self.tick()
        self.tick()
        self.assertEqual([e["id"] for e in live["events"] if e["st"] != "Final"], [2])
        library = json.loads((self.data / "library.json").read_text("utf-8"))
        self.assertIn(RIVAL, [f["id"] for f in library["fighters"]])
        self.assertEqual(next(b for b in library["bouts"] if b["id"] == 10).get("s"), 1)


if __name__ == "__main__":
    unittest.main()
