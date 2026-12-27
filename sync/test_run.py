"""同步测试：用假的官方接口走完一个比赛日。python3 -m unittest sync/test_run.py"""

import contextlib
import datetime as dt
import io
import json
import shutil
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build
import run as sync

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

    def go(self, stale=True):
        if stale:  # 当作上次抓取是很久以前
            self.sync.store.db.execute("UPDATE event SET fetched = 0")
        self.asked.clear()
        self.sync.run()
        return [json.loads((self.data / f"{n}.json").read_text("utf-8")) for n in ("status", "library", "live")]

    def test_match_day(self):
        self.card(stamp(72), "Upcoming")
        before, library, live = self.go()
        self.assertEqual(live["events"][0]["f"][0]["mine"], 1)
        self.assertNotIn("w", next(b for b in library["bouts"] if b["id"] == 99))

        self.card(stamp(-8), "Final", final=True, wins=21)
        for fight in self.feed[1]["FightCard"]:  # 官方接口里，旧赛事中的战绩也是最新的
            for x in fight["Fighters"]:
                if x["FighterId"] == SONG:
                    x["Record"]["Wins"] = 21
        after, library, live = self.go()
        fight = next(b for b in library["bouts"] if b["id"] == 99)
        self.assertEqual((fight["w"], fight["r"], fight["t"], fight["s"], fight["auto"]), (SONG, 2, "1:23", 1, 1))
        self.assertEqual(next(f for f in library["fighters"] if f["id"] == SONG)["rec"][0], 21)
        self.assertEqual(live["events"][0]["st"], "Final")
        self.assertNotEqual((before["library"], before["live"]), (after["library"], after["live"]))

    def test_versions_stay_when_nothing_changed(self):
        first, second = self.go()[0], self.go()[0]
        self.assertEqual((first["library"], first["live"]), (second["library"], second["live"]))

    def test_outage_keeps_published_data(self):
        self.card(stamp(72), "Upcoming")
        before, library, live = self.go()
        self.down = True
        self.sync.store.db.execute("DELETE FROM meta WHERE key LIKE 'due:%'")
        after, library2, live2 = self.go()
        self.assertEqual((library, live), (library2, live2))
        self.assertEqual(before["checked"], after["checked"])  # 没连上就不能说“刚刚更新”

    def test_distant_event_is_not_fetched_every_time(self):
        self.card(stamp(500), "Upcoming")
        self.go()
        url = f"{sync.FEED}/event/live/2.json"
        self.go(stale=False)
        self.assertNotIn(url, self.asked)
        self.go()
        self.assertIn(url, self.asked)

    def test_missing_photo_waits_but_outage_retries_soon(self):
        self.go()
        tried = lambda: self.sync.store.db.execute("SELECT max(tried), count(*) FROM photo WHERE ok = 0").fetchone()
        now = dt.datetime.now().timestamp()
        self.assertGreater(tried()[0], now - 60)  # 官网 404：两周后再看
        self.sync.store.db.execute("DELETE FROM photo")
        self.down = True
        self.go()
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

    def test_rebuild_from_nothing(self):
        self.card(stamp(500), "Upcoming")
        sync.import_history(self.sync, last=1)
        self.assertEqual([e["id"] for e in self.go()[2]["events"]], [2, 1])

    def test_rebuild_refuses_gaps(self):
        self.down = True
        with self.assertRaises(RuntimeError):
            sync.import_history(self.sync, last=3)
        self.assertIsNone(self.sync.store.db.execute("SELECT 1 FROM event").fetchone())

    def test_overrides(self):
        """seed/overrides.json：把一场下架、一场上架，加一个人、移出一个人。"""
        seed = Path(self.dir.name) / "seed"
        shutil.copytree(SEED, seed)
        hooked = next(iter(json.loads((SEED / "hooks.json").read_text("utf-8"))))
        (seed / "overrides.json").write_text(json.dumps({"shelf": {"10": True, hooked: False}, "roster": {str(RIVAL): "对手", str(SONG): False}}), "utf-8")
        content = build.Content(seed)
        self.assertIn(10, content.shelf_on)
        self.assertIn(int(hooked), content.shelf_off)
        self.assertNotIn(int(hooked), content.shelf_on)
        self.assertIn(RIVAL, content.roster_ids)
        self.assertNotIn(SONG, content.roster_ids)

    def test_add_fighter_by_name(self):
        """提 PR 的人只写英文名：能对上的加进名单，对不上和重名的跳过，不影响别人。"""
        self.card(stamp(72), "Upcoming")
        self.go()
        store, content = self.sync.store, self.sync.content
        self.assertNotIn(RIVAL, content.roster_ids)
        store.db.execute("UPDATE person SET name = 'Jiří Rival' WHERE id = ?", (RIVAL,))
        store.db.executemany("INSERT INTO person VALUES (?, 'Same Name', '{}')", [(900011,), (900012,)])
        before = len(content.roster)
        content.by_name = {" jiri  RIVAL": "吉里·对手", "Same Name": "重名", "No Such Fighter": "没有"}
        content.nicks_by_name = {"Jiri Rival": "老对手"}
        with contextlib.redirect_stdout(io.StringIO()) as out:  # 别让假选手的提示出现在 Actions 页
            self.sync.match_names()
        self.assertIn("Same Name 有 2 个同名的", out.getvalue())
        self.assertIn("No Such Fighter 没找到", out.getvalue())
        self.assertEqual(len(content.roster), before + 1)
        self.assertEqual((content.roster[-1]["id"], content.names[RIVAL], content.full[RIVAL], content.nicks[RIVAL]), (RIVAL, "对手", "吉里·对手", "老对手"))


if __name__ == "__main__":
    unittest.main()
