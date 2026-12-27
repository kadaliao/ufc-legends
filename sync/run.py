#!/usr/bin/env python3
"""同步程序：从 UFC 官方接口拿赛程、赛果、排名和照片，生成网站用的静态数据。由 GitHub Actions 每天跑一次。

比赛库 feed.db 在两次运行之间靠缓存保留，丢了会自动从头重建。抓取失败只记日志，继续用上一版数据。
比赛进行中的比分不靠这里，由页面直接读官方接口。
"""

import concurrent.futures
import datetime as dt
import hashlib
import html
import io
import json
import re
import sqlite3
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

import build

FEED = "https://d29dxerjsp82wz.cloudfront.net/api/v3"
UFC = "https://jp.ufc.com"  # 有些地区访问 ufc.com 会跳到没有排名页的 ufc.cn，日本站内容完整
AGENT = "Mozilla/5.0 (compatible; ufc-legends-sync/3.0)"
BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
HOUR = 3600
RANK_NAMES = {
    "フライ級": "FLW", "バンタム級": "BW", "フェザー級": "FTW", "ライト級": "LW", "ウェルター級": "WW", "ミドル級": "MW",
    "ライトヘビー級": "LHW", "ヘビー級": "HW", "女子ストロー級": "WSW", "女子フライ級": "WFLW", "女子バンタム級": "WBW", "女子フェザー級": "WFTW",
}


def log(*parts):
    print(*parts, flush=True)


def fetch(url, timeout=25, agent=AGENT, tries=2):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": agent}), timeout=timeout) as reply:
                return reply.read()
        except urllib.error.HTTPError as error:
            if error.code < 500 or attempt == tries - 1:
                raise
        except OSError:
            if attempt == tries - 1:
                raise
        time.sleep(1.5)


def utc(seconds):
    return dt.datetime.fromtimestamp(seconds, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def plain(name):
    """比对英文名用：不管大小写、重音符号和多余的空格。"""
    return " ".join(unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower().split())


def slug_of(link):
    return link.rstrip("/").split("/")[-1].lower() if link else ""


def slim_event(detail):
    fights = []
    for fight in detail.get("FightCard") or []:
        result, weight = fight.get("Result") or {}, fight.get("WeightClass") or {}
        fights.append({
            "id": fight["FightId"], "order": fight.get("FightOrder"), "seg": fight.get("CardSegment"), "status": fight.get("Status"),
            "wc": weight.get("Description"), "acc": [a.get("Name") for a in fight.get("Accolades") or [] if a.get("Name")],
            "rules": (fight.get("RuleSet") or {}).get("PossibleRounds"), "method": result.get("Method"),
            "round": result.get("EndingRound"), "time": result.get("EndingTime"), "strike": result.get("EndingStrike"),
            "sub": result.get("EndingSubmission"), "fotn": bool(result.get("FightOfTheNight")),
            "fighters": [{
                "id": x["FighterId"], "out": (x.get("Outcome") or {}).get("Outcome"),
                "bonus": bool(x.get("KOOfTheNight") or x.get("SubmissionOfTheNight") or x.get("PerformanceOfTheNight")),
            } for x in fight.get("Fighters") or []],
        })
    place = detail.get("Location") or {}
    event = {
        "id": detail["EventId"], "name": detail.get("Name"), "start": detail.get("StartTime"), "status": detail.get("Status"),
        "city": place.get("City"), "venue": place.get("Venue"), "fights": fights,
        "main": next((f.get("CardSegmentStartTime") for f in detail.get("FightCard") or [] if f.get("CardSegment") == "Main"), None),
    }
    if detail.get("LiveFightId"):
        event["live"] = {"f": detail["LiveFightId"], "r": detail.get("LiveRoundNumber"), "t": detail.get("LiveRoundElapsedTime")}
    return event


def slim_person(raw):
    name, record = raw.get("Name") or {}, raw.get("Record") or {}
    return {
        "id": raw["FighterId"], "name": " ".join(filter(None, [name.get("FirstName"), name.get("LastName")])),
        "nick": name.get("NickName") or "", "slug": slug_of(raw.get("UFCLink")),
        "record": [record.get(k) or 0 for k in ("Wins", "Losses", "Draws", "NoContests")],
        "dob": raw.get("DOB"), "stance": raw.get("Stance"), "height": raw.get("Height"), "reach": raw.get("Reach"),
        "country": (raw.get("Born") or {}).get("Country") or "",
    }


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=20, isolation_level=None)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS event (id INTEGER PRIMARY KEY, start TEXT, status TEXT, json TEXT NOT NULL, fetched REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS fighter_event (fid INTEGER, eid INTEGER, PRIMARY KEY (fid, eid));
            CREATE TABLE IF NOT EXISTS person (id INTEGER PRIMARY KEY, name TEXT, json TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS photo (fid INTEGER PRIMARY KEY, ok INTEGER NOT NULL, tried REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS stat (fight INTEGER PRIMARY KEY, final INTEGER NOT NULL, fetched REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)

    def get(self, key, default=None):
        row = self.db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def put(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, json.dumps(value, ensure_ascii=False)))

    def save_event(self, detail):
        """存一场赛事，返回内容有没有变。"""
        event = slim_event(detail)
        text = json.dumps(event, ensure_ascii=False, sort_keys=True)
        old = self.db.execute("SELECT json FROM event WHERE id = ?", (event["id"],)).fetchone()
        people = [slim_person(x) for f in detail.get("FightCard") or [] for x in f.get("Fighters") or []]
        changed = not old or old[0] != text
        self.db.execute("BEGIN")
        for person in people:
            body = json.dumps(person, ensure_ascii=False, sort_keys=True)
            before = self.db.execute("SELECT json FROM person WHERE id = ?", (person["id"],)).fetchone()
            if not before or before[0] != body:
                changed = True
                self.db.execute("INSERT OR REPLACE INTO person VALUES (?, ?, ?)", (person["id"], person["name"], body))
        self.db.execute("INSERT OR REPLACE INTO event VALUES (?, ?, ?, ?, ?)", (event["id"], event["start"], event["status"], text, time.time()))
        self.db.execute("DELETE FROM fighter_event WHERE eid = ?", (event["id"],))
        self.db.executemany("INSERT OR IGNORE INTO fighter_event VALUES (?, ?)", ((p["id"], event["id"]) for p in people))
        self.db.execute("COMMIT")
        return changed

    def events_of(self, fighters):
        marks = ",".join("?" * len(fighters))
        rows = self.db.execute(f"SELECT json FROM event WHERE id IN (SELECT eid FROM fighter_event WHERE fid IN ({marks}))", list(fighters))
        return [json.loads(r[0]) for r in rows]

    def card_events(self):
        rows = self.db.execute("""SELECT json FROM event WHERE start IS NOT NULL AND (status != 'Final' OR id IN
            (SELECT id FROM event WHERE status = 'Final' AND json LIKE '%"name": "UFC%' ORDER BY start DESC LIMIT 3))""")
        return [e for e in (json.loads(r[0]) for r in rows) if (e["name"] or "").startswith(("UFC", "Noche UFC"))]

    def people(self, ids):
        out = {}
        ids = list(ids)
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            for fid, body in self.db.execute(f"SELECT id, json FROM person WHERE id IN ({','.join('?' * len(part))})", part):
                out[fid] = json.loads(body)
        return out

    def photos(self):
        return {r[0] for r in self.db.execute("SELECT fid FROM photo WHERE ok = 1")}


def parse_rankings(page):
    out = {"meta": {}, "media": {}}
    for group in re.split(r'<div class="view-grouping">', page)[1:]:
        header = re.search(r'view-grouping-header">(.*?)</div>', group, re.S)
        name = "".join(html.unescape(re.sub(r"<[^>]+>", "", header.group(1))).split()) if header else ""
        code = RANK_NAMES.get(name)
        if not code:
            continue
        rows = {}
        for rank, slug in re.findall(r'weight-class-rank">\s*(\d+)\s*</td>.*?/athlete/([^"]+)"', group, re.S):
            rows[slug] = int(rank)
        champion = re.search(r'<h5><a href="/athlete/([^"]+)"', group)
        if champion:
            rows[champion.group(1)] = 0
        out["meta" if "meta-weight-class-rank" in group else "media"][code] = rows
    if min(len(out["meta"]), len(out["media"])) < 10:
        raise ValueError(f"排名页结构变了：meta {len(out['meta'])} 个量级，media {len(out['media'])} 个量级")
    return out


def cut_photo(raw, folder, fid):
    """官网全身照转成 webp：一张封面用，一张头像用。"""
    from PIL import Image

    image = Image.open(io.BytesIO(raw)).convert("RGBA")
    box = image.getchannel("A").getbbox()
    if not box:
        raise ValueError("空白图片")
    folder.mkdir(parents=True, exist_ok=True)
    image.save(folder / f"{fid}.webp", quality=84, method=4)
    head = image.crop((0, box[1], image.width, min(image.height, box[1] + 150))).getchannel("A")
    span = head.point(lambda v: 255 if v > 128 else 0).crop((0, 0, image.width, 70)).getbbox() or (0, 0, image.width, 70)
    center = (span[0] + span[2]) // 2
    left = min(max(center - 105, 0), image.width - 210)
    image.crop((left, box[1], left + 210, box[1] + 210)).resize((132, 132), Image.LANCZOS).save(folder / f"{fid}-f.webp", quality=80, method=4)


def write_if_changed(path, value):
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if path.exists() and path.read_text("utf-8") == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text, "utf-8")
    temp.chmod(0o644)
    temp.replace(path)
    return True


class Sync:
    def __init__(self, data_dir, site_dir, seed_dir):
        self.store = Store(Path(data_dir) / "feed.db")
        self.site, self.content = Path(site_dir), build.Content(seed_dir)
        self.dirty = True
        last = self.store.db.execute("SELECT max(fetched) FROM event").fetchone()[0]
        self.reached = utc(last) if last else None  # 页面上“几分钟前更新”用的时间，重启后接着算

    # ---- 抓取 ----
    @staticmethod
    def get_event(eid):
        return json.loads(fetch(f"{FEED}/event/live/{eid}.json")).get("LiveEventDetail") or {}

    def keep_event(self, eid, detail):
        self.reached = utc(time.time())
        if not detail.get("EventId"):
            return False
        if self.store.save_event(detail):
            log("更新赛事", eid, detail.get("Name"), detail.get("Status"))
            self.dirty = True
        return True

    def pull_event(self, eid):
        return self.keep_event(eid, self.get_event(eid))

    def discover(self):
        top = self.store.db.execute("SELECT max(id) FROM event").fetchone()[0] or 0
        misses, eid = 0, top + 1
        while misses < 6:
            misses = 0 if self.pull_event(eid) else misses + 1
            eid += 1

    def pull_rankings(self):
        ranks = parse_rankings(fetch(f"{UFC}/rankings", agent=BROWSER).decode("utf-8", "replace"))
        old = self.store.get("rankings", {})
        if {k: old.get(k) for k in ranks} != ranks:
            ranks["changed"] = dt.date.today().isoformat()
            self.store.put("rankings", ranks)
            self.dirty = True
            log("排名有变化")

    def get_photo(self, person):
        """下载并裁好照片；没有可用照片时返回 False。"""
        if not person.get("slug"):
            return False
        page = fetch(f"{UFC}/athlete/{person['slug']}", agent=BROWSER).decode("utf-8", "replace")
        found = re.search(r'https://[^"\s]*athlete_bio_full_body/[^"\s]+', page)
        if not found or re.search(r"(?i)silhouette|shadow", found.group(0)):
            return False
        # 图片地址写的是 ufc.com，在国内访问会被转到中国站并返回 404，所以换成日本站取同一张图
        link = re.sub(r"^https://(www\.)?ufc\.com", UFC, html.unescape(found.group(0)))
        cut_photo(fetch(link, agent=BROWSER), self.site / "p", person["id"])
        return True

    def keep_photo(self, fid, ok, retry_soon=False):
        """没有照片的两周后再看一次；下载出错的一小时后重试。"""
        tried = time.time() - (14 * 24 - 1) * HOUR if retry_soon else time.time()
        self.store.db.execute("INSERT OR REPLACE INTO photo VALUES (?, ?, ?)", (fid, int(ok), tried))
        self.dirty = self.dirty or ok

    def get_stats(self, fight):
        detail = json.loads(fetch(f"{FEED}/fight/live/{fight}.json")).get("LiveFightDetail") or {}
        write_if_changed(self.site / "data" / "s" / f"{fight}.json", build.compact_stats(detail))

    def keep_stats(self, fight, final):
        self.store.db.execute("INSERT OR REPLACE INTO stat VALUES (?, ?, ?)", (fight, final, time.time()))

    # ---- 计划 ----
    def due(self, name, seconds):
        last = self.store.get("due:" + name, 0)
        if time.time() - last < seconds:
            return False
        self.store.put("due:" + name, time.time())
        return True

    def step(self, name, work, *args):
        try:
            work(*args)
        except Exception as error:  # 单个来源出错不能拖垮其他步骤
            log("失败", name, repr(error)[:200])

    def parallel(self, jobs):
        """下载放到 4 个线程里并行，写库留在主线程。jobs: (名称, 下载函数, 参数, 成功后, 失败后)"""
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            running = [(pool.submit(work, arg), name, done, failed) for name, work, arg, done, failed in jobs]
            for future, name, done, failed in running:
                try:
                    done(future.result())
                except Exception as error:
                    log("失败", name, repr(error)[:200])
                    if failed:
                        failed(error)

    def fetch_events(self, sweep):
        """抓该更新的赛事：没打完的、刚打完十天内的，再轮流复查几场历史赛事（改判和战绩更正都能跟上）。"""
        now = time.time()
        rows = self.store.db.execute("SELECT id, start, status, fetched FROM event WHERE status != 'Final' OR start > ?", (utc(now - 10 * 86400),)).fetchall()
        due = []
        for eid, start, status, fetched in rows:
            until = dt.datetime.fromisoformat(start.replace("Z", "+00:00")).timestamp() - now if start else 9e9
            soon = -36 * HOUR < until < 48 * HOUR
            if now - fetched >= (0.5 * HOUR if soon else 5.5 * HOUR):  # 比整数小时少一点，免得定时任务早到几分钟就漏掉一轮
                due.append(eid)
        roster = ",".join(map(str, self.content.roster_ids)) or "0"
        due += [r[0] for r in self.store.db.execute(f"""SELECT id FROM event WHERE status = 'Final' AND id IN
            (SELECT eid FROM fighter_event WHERE fid IN ({roster})) ORDER BY fetched LIMIT ?""", (sweep,)) if r[0] not in due]
        self.parallel([(f"赛事 {eid}", self.get_event, eid, lambda detail, eid=eid: self.keep_event(eid, detail), None) for eid in due])

    def match_names(self):
        """seed/ 里按英文名写的选手，在比赛库里查到编号。查不到或有重名就跳过，并在 Actions 页提示。"""
        ids = {}
        for fid, name in self.store.db.execute("SELECT id, name FROM person"):
            ids.setdefault(plain(name), []).append(fid)
        for file, wanted, use in (("overrides", self.content.by_name, self.content.change_roster), ("nicknames", self.content.nicks_by_name, self.content.nicks.__setitem__)):
            for name, value in wanted.items():
                found = ids.get(plain(name), [])
                if len(found) == 1:
                    use(found[0], value)
                else:
                    why = f"有 {len(found)} 个同名的，请改写编号：{found}" if found else "没找到，请核对 UFC 官网上的英文名"
                    print(f"::warning file=seed/{file}.json::选手 {name} {why}", flush=True)

    def run(self, limit=480, sweep=40):
        """跑一次完整同步。照片和技术统计很多时分批补，最多用 limit 秒，剩下的下次接着补。"""
        started = time.time()
        self.step("找新赛事", self.discover)
        self.match_names()
        self.fetch_events(sweep)
        if self.due("rankings", 5.5 * HOUR):
            self.step("排名", self.pull_rankings)
        self.publish()
        while self.backfill() and time.time() - started < limit:
            pass
        if self.dirty:
            self.publish()
        self.write_status()

    def backfill(self, limit=40):
        """补一批照片和技术统计，返回还有没有剩下的。"""
        now, jobs = time.time(), []
        library = build.read(self.site / "data" / "library.json", {})
        cards = build.read(self.site / "data" / "live.json", {})
        wanted = [int(x) for x in {**library.get("people", {}), **cards.get("people", {})}]
        tried = dict(self.store.db.execute("SELECT fid, CASE ok WHEN 1 THEN 9e12 ELSE tried END FROM photo"))
        missing = [x for x in wanted if now - tried.get(x, 0) > 14 * 86400]
        for person in self.store.people(missing[:limit]).values():
            fid = person["id"]
            jobs.append((f"照片 {person['name']}", self.get_photo, person, lambda ok, fid=fid: self.keep_photo(fid, ok), lambda error, fid=fid: self.keep_photo(fid, False, getattr(error, "code", 500) >= 500)))
        have = {r[0]: r[1:] for r in self.store.db.execute("SELECT fight, final, fetched FROM stat")}
        recent = (dt.date.today() - dt.timedelta(days=4)).isoformat()
        stats = []
        for bout in library.get("bouts", []):
            if "w" not in bout:
                continue
            final, fetched = have.get(bout["id"], (None, 0))
            if final is None or (not final and now - fetched > 12 * HOUR):
                stats.append((bout["id"], int(bout["d"] < recent)))
        for fight, final in stats[:limit]:
            jobs.append((f"统计 {fight}", self.get_stats, fight, lambda _, fight=fight, final=final: self.keep_stats(fight, final), None))
        self.parallel(jobs)
        return len(missing) > limit or len(stats) > limit

    # ---- 发布 ----
    def publish(self):
        content, now = self.content, utc(time.time())
        events, cards = self.store.events_of(content.roster_ids), self.store.card_events()
        ids = {x["id"] for e in events + cards for f in e["fights"] for x in f["fighters"]} | content.roster_ids
        people, photos = self.store.people(ids), self.store.photos()
        library = build.build_library(content, events, people, photos, self.store.get("rankings", {}))
        if len(library["fighters"]) < len(content.roster_ids) * 0.9 or not library["bouts"]:
            raise RuntimeError("生成的数据明显不完整，保留线上旧版")
        one = write_if_changed(self.site / "data" / "library.json", library)
        two = write_if_changed(self.site / "data" / "live.json", build.build_live(content, cards, people, photos, now))
        self.dirty = False
        if one or two:
            log("已发布", f"{len(library['fighters'])} 位选手 {len(library['bouts'])} 场比赛 {sum('s' in b for b in library['bouts'])} 盘带子")

    def write_status(self):
        """页面先读这个小文件，版本变了才重新下载数据。"""
        data = self.site / "data"
        versions = {name: hashlib.sha1((data / f"{name}.json").read_bytes()).hexdigest()[:12] for name in ("library", "live")}
        write_if_changed(data / "status.json", {"checked": self.reached, **versions})


def import_history(sync, last=1340):
    """比赛库是空的时候，先把历史赛事全部灌进去。之后的由 discover 接着找。"""
    log("比赛库是空的，从头重建")
    todo = range(1, last + 1)
    for _ in range(3):
        failed = []
        with concurrent.futures.ThreadPoolExecutor(16) as pool:
            for eid, job in [(eid, pool.submit(sync.get_event, eid)) for eid in todo]:
                try:
                    detail = job.result()
                except (OSError, ValueError):
                    failed.append(eid)
                    continue
                if detail.get("EventId"):
                    sync.store.save_event(detail)
        todo = failed
        if not todo:
            return
    sync.store.db.execute("DELETE FROM event")  # 缺了几场的库不能留，下次重新来过
    raise RuntimeError(f"有 {len(todo)} 场历史赛事没拿到：{todo[:20]}")


def main():
    """用法：python sync/run.py 比赛库目录 网站目录"""
    data, site = Path(sys.argv[1]), Path(sys.argv[2])
    data.mkdir(parents=True, exist_ok=True)
    sync = Sync(data, site, Path(__file__).parent.parent / "seed")
    if not sync.store.db.execute("SELECT 1 FROM event LIMIT 1").fetchone():
        import_history(sync)
    sync.run()


if __name__ == "__main__":
    main()
