"""把赛事库、名单和人工内容拼成前端用的 library.json 和 live.json。

这里没有任何网络请求：输入相同，输出就相同，方便测试，也方便判断要不要重新发布。
"""

import datetime as dt
import json
import re
from pathlib import Path

DIVISIONS = {
    "Flyweight": ("FLW", "蝇量级"), "Bantamweight": ("BW", "雏量级"), "Featherweight": ("FTW", "羽量级"),
    "Lightweight": ("LW", "轻量级"), "Welterweight": ("WW", "次中量级"), "Middleweight": ("MW", "中量级"),
    "Light Heavyweight": ("LHW", "轻重量级"), "Heavyweight": ("HW", "重量级"),
    "Women's Strawweight": ("WSW", "女子草量级"), "Women's Flyweight": ("WFLW", "女子蝇量级"),
    "Women's Bantamweight": ("WBW", "女子雏量级"), "Women's Featherweight": ("WFTW", "女子羽量级"),
}
METHODS = {
    "KO/TKO": "KO", "TKO - Doctor's Stoppage": "DOC", "Submission": "SUB", "Decision - Unanimous": "UD",
    "Decision - Split": "SD", "Decision - Majority": "MD", "Decision": "DEC", "Overturned": "OT",
    "Could Not Continue": "CNC", "DQ": "DQ", "Other": "OTH",
}
DETAILS = {
    "Rear Naked Choke": "裸绞", "Guillotine Choke": "断头台", "Armbar": "十字固", "Triangle Choke": "三角绞",
    "D'Arce Choke": "达斯绞", "Kimura": "木村锁", "Triangle Armbar": "三角十字固", "Arm Triangle": "手臂三角绞",
    "Anaconda Choke": "蟒蛇绞", "Heel Hook": "足跟勾", "Kneebar": "膝十字固", "Calf Slicer": "小腿切",
    "Keylock": "美式锁", "Neck Crank": "颈部扭锁", "Injury": "受伤", "Ezekiel Choke": "袖车绞",
    "Bulldog Choke": "斗牛犬绞", "Peruvian Necktie": "秘鲁领带绞", "Von Flue Choke": "冯弗卢绞",
    "Twister": "扭转锁", "Omoplata": "肩胛固", "Ankle Lock": "踝锁", "North-South Choke": "南北绞",
    "Punch": "重拳", "Punches": "连续重拳", "Kick": "腿击", "Kicks": "腿击", "Elbow": "肘击", "Elbows": "肘击",
    "Knee": "膝击", "Knees": "膝击", "Flying Knee": "飞膝", "Spinning Back Fist": "转身鞭拳",
    "Spinning Back Kick": "转身后踢", "Spinning Back Elbow": "转身肘", "Slam": "抱摔砸地", "Stomp": "踩踏",
}
CITIES = {
    "Las Vegas": "拉斯维加斯", "New York City": "纽约", "New York": "纽约", "Newark": "纽瓦克", "Toronto": "多伦多",
    "Montreal": "蒙特利尔", "Vancouver": "温哥华", "Sydney": "悉尼", "Melbourne": "墨尔本", "Perth": "珀斯",
    "London": "伦敦", "Paris": "巴黎", "Abu Dhabi": "阿布扎比", "Rio de Janeiro": "里约热内卢", "Sao Paulo": "圣保罗",
    "Houston": "休斯敦", "Dallas": "达拉斯", "Miami": "迈阿密", "Chicago": "芝加哥", "Boston": "波士顿",
    "Los Angeles": "洛杉矶", "Anaheim": "阿纳海姆", "Phoenix": "菲尼克斯", "Denver": "丹佛", "Atlanta": "亚特兰大",
    "Philadelphia": "费城", "Orlando": "奥兰多", "Tampa": "坦帕", "Jacksonville": "杰克逊维尔", "Austin": "奥斯汀",
    "San Antonio": "圣安东尼奥", "Salt Lake City": "盐湖城", "Seattle": "西雅图", "Portland": "波特兰",
    "Sacramento": "萨克拉门托", "San Diego": "圣迭戈", "Kansas City": "堪萨斯城", "St. Louis": "圣路易斯",
    "Nashville": "纳什维尔", "New Orleans": "新奥尔良", "Cleveland": "克利夫兰", "Detroit": "底特律",
    "Macau": "澳门", "Shanghai": "上海", "Beijing": "北京", "Shenzhen": "深圳", "Singapore": "新加坡",
    "Kallang": "新加坡", "Seoul": "首尔", "Busan": "釜山", "Tokyo": "东京", "Saitama": "埼玉", "Mexico City": "墨西哥城",
    "Dublin": "都柏林", "Belfast": "贝尔法斯特", "Liverpool": "利物浦", "Manchester": "曼彻斯特", "Birmingham": "伯明翰",
    "Glasgow": "格拉斯哥", "Stockholm": "斯德哥尔摩", "Berlin": "柏林", "Hamburg": "汉堡", "Rotterdam": "鹿特丹",
    "Moscow": "莫斯科", "Saint Petersburg": "圣彼得堡", "Prague": "布拉格", "Gdansk": "格但斯克", "Krakow": "克拉科夫",
    "Brooklyn": "布鲁克林", "Buffalo": "布法罗", "Washington": "华盛顿", "Doha": "多哈", "Riyadh": "利雅得",
    "Baku": "巴库", "Auckland": "奥克兰", "Brisbane": "布里斯班", "Adelaide": "阿德莱德", "Curitiba": "库里蒂巴",
    "Brasilia": "巴西利亚", "Porto Alegre": "阿雷格里港", "Fortaleza": "福塔莱萨", "Goiania": "戈亚尼亚",
    "Columbus": "哥伦布", "Cincinnati": "辛辛那提", "Milwaukee": "密尔沃基", "Minneapolis": "明尼阿波利斯",
    "Charlotte": "夏洛特", "Louisville": "路易斯维尔", "Memphis": "孟菲斯", "Oakland": "奥克兰（加州）",
    "San Jose": "圣何塞", "Edmonton": "埃德蒙顿", "Calgary": "卡尔加里", "Ottawa": "渥太华", "Winnipeg": "温尼伯",
    "Quebec City": "魁北克城", "Des Moines": "得梅因", "Albuquerque": "阿尔伯克基", "Oklahoma City": "俄克拉荷马城",
    "Lincoln": "林肯", "Norfolk": "诺福克", "Fairfax": "费尔法克斯", "Uniondale": "尤宁代尔", "Atlantic City": "大西洋城",
}
WARDS = {"FLW": 0, "BW": 1, "FTW": 2, "LW": 3, "WW": 4, "MW": 5, "LHW": 6, "HW": 7, "WSW": 8, "WFLW": 9, "WBW": 10, "WFTW": 11}


def read(path, default=None):
    path = Path(path)
    return json.loads(path.read_text("utf-8")) if path.exists() else default


def event_date(start):
    """赛事日期按美国西部时间算，跟 UFC 官网和旧站一致。"""
    if not start:
        return ""
    stamp = dt.datetime.fromisoformat(start.replace("Z", "+00:00"))
    return (stamp - dt.timedelta(hours=7)).date().isoformat()


def title_of(accolades):
    for name in accolades or []:
        if not name or "Title" not in name:
            continue
        if "BMF" in name:
            return "BMF"
        if "Interim" in name:
            return "INTERIM"
        if "Ultimate Fighter" in name or "Tournament" in name:
            return "TOURNAMENT"
        return "TITLE"
    return None


class Content:
    """seed/ 里的人工内容。overrides.json 用来调整自动结果：
    shelf 按比赛编号上架（true）或下架（false）；roster 按英文名或选手编号加人（写中文名）或移出（false）。"""

    def __init__(self, seed_dir):
        seed = Path(seed_dir)
        self.roster = read(seed / "roster.json", [])
        self.names = {int(k): v for k, v in read(seed / "names.json", {}).items()}
        self.full = {int(k): v for k, v in read(seed / "fullnames.json", {}).items()}
        self.nicks, self.nicks_by_name = {}, {}
        for key, nick in read(seed / "nicknames.json", {}).items():
            if key.isdigit():
                self.nicks[int(key)] = nick
            else:
                self.nicks_by_name[key] = nick
        self.hooks = {int(k): v for k, v in read(seed / "hooks.json", {}).items()}
        self.notes = {int(k): v for k, v in read(seed / "notes.json", {}).items()}
        self.labels = {int(k): v for k, v in read(seed / "labels.json", {}).items()}
        self.shelf_on, self.shelf_off = set(self.hooks), set()
        changes = read(seed / "overrides.json", {})
        for key, on in changes.get("shelf", {}).items():
            (self.shelf_on if on else self.shelf_off).add(int(key))
            (self.shelf_off if on else self.shelf_on).discard(int(key))
        self.by_name = {}  # 写的是英文名的，等同步程序查到编号再处理
        for key, zh in changes.get("roster", {}).items():
            if key.isdigit():
                self.change_roster(int(key), zh)
            else:
                self.by_name[key] = zh
        self.roster_ids = {f["id"] for f in self.roster}
        for fighter in self.roster:
            if fighter.get("short") or fighter.get("zh"):
                self.names[fighter["id"]] = fighter.get("short") or fighter["zh"].split("·")[-1]
            if fighter.get("zh"):
                self.full[fighter["id"]] = fighter["zh"]

    def change_roster(self, fid, zh):
        self.roster = [f for f in self.roster if f["id"] != fid]
        self.roster_ids = {f["id"] for f in self.roster}
        if zh:
            self.roster.append({"id": fid, "zh": zh, "tags": ["新增"]})
            self.roster_ids.add(fid)
            self.names[fid], self.full[fid] = zh.split("·")[-1], zh

    def name(self, fid, english):
        return self.names.get(fid) or english


def auto_shelf(event, fight, roster_ids):
    """自动上架：名单选手打完的冠军战、头条主赛、当晚最佳战斗，或两位名单选手互相交手。"""
    ids = {x["id"] for x in fight["fighters"]}
    if fight.get("status") != "Final" or not ids & roster_ids:
        return False
    if event_date(event["start"]) < "2026-09-23":
        return False  # 更早的比赛由人工挑选，不自动补
    return bool(title_of(fight["acc"]) or fight.get("order") == 1 or fight.get("fotn") or len(ids & roster_ids) == 2)


def bout_record(event, fight):
    red, blue = fight["fighters"][0], fight["fighters"][1]
    code = DIVISIONS.get(fight.get("wc") or "", ("CW", ""))[0]
    out = {
        "id": fight["id"], "e": event["id"], "d": event_date(event["start"]), "v": code,
        "a": red["id"], "b": blue["id"], "n": fight.get("rules") or 3,
    }
    title = title_of(fight["acc"])
    if title:
        out["ti"] = title
    if fight.get("order") in (1, 2):
        out["o"] = fight["order"]
    if fight.get("status") == "Final":
        winner = next((x["id"] for x in fight["fighters"] if x.get("out") == "Win"), 0)
        out.update(w=winner, m=METHODS.get(fight.get("method") or "", "OTH"), r=fight.get("round"), t=fight.get("time"))
        if not winner and any(x.get("out") == "Draw" for x in fight["fighters"]):
            out["draw"] = 1
        detail = DETAILS.get(fight.get("sub") or fight.get("strike") or "")
        if detail:
            out["md"] = detail
        if fight.get("fotn"):
            out["fotn"] = 1
        potn = [x["id"] for x in fight["fighters"] if x.get("bonus")]
        if potn:
            out["potn"] = potn
    return out


def person_record(content, person, images):
    out = {"n": person["name"]}
    zh = content.names.get(person["id"])
    if zh:
        out["zh"] = zh
    full, nick = content.full.get(person["id"]), content.nicks.get(person["id"])
    if full and full != zh:
        out["full"] = full
    if nick:
        out["nk"] = nick
    if person["id"] in images:
        out["img"] = 1
    return out


def event_label(event):
    name = event["name"] or ""
    number = re.match(r"UFC (\d+)\b", name)
    if number:
        return f"UFC {number.group(1)}"
    if name.startswith("Noche UFC"):
        return "Noche UFC"
    if re.match(r"UFC (Fight Night|on )", name):
        return "UFC 格斗之夜"
    return re.split(r":\s| - ", name)[0]


def build_library(content, events, people, images, rankings):
    """events 只需要包含名单选手参加过的赛事。"""
    bouts, used_events, used_people = [], {}, set()
    pairs = {}
    for event in events:
        for fight in event["fights"]:
            if len(fight["fighters"]) != 2 or fight.get("status") == "Canceled":
                continue
            ids = {x["id"] for x in fight["fighters"]}
            if not ids & content.roster_ids:
                continue
            record = bout_record(event, fight)
            fid = fight["id"]
            if fid not in content.shelf_off and (fid in content.shelf_on or auto_shelf(event, fight, content.roster_ids)):
                record["s"] = 1
                if fid not in content.hooks:
                    record["auto"] = 1
            for key, source in (("hook", content.hooks), ("note", content.notes), ("lb", content.labels)):
                if fid in source:
                    record[key] = source[fid]
            bouts.append(record)
            pairs.setdefault(tuple(sorted(ids)), []).append(record)
            used_people |= ids
            used_events[event["id"]] = {
                "n": event["name"], "l": event_label(event), "s": event["start"],
                "c": CITIES.get(event.get("city") or "", event.get("city") or ""),
            }
    for series in pairs.values():
        if len(series) > 1:
            series.sort(key=lambda x: (x["d"], x["id"]))
            for index, record in enumerate(series):
                record["sr"] = [index + 1, [x["id"] for x in series]]
    bouts.sort(key=lambda x: (x["d"], x["id"]), reverse=True)

    fighters = []
    for order, entry in enumerate(content.roster):
        person = people.get(entry["id"])
        if not person:
            continue
        mine = [b for b in bouts if entry["id"] in (b["a"], b["b"])]
        done = [b for b in mine if "w" in b]
        ranks, champion = rankings_for(rankings, person)
        divisions = sorted({b["v"] for b in mine if b["v"] != "CW"}, key=lambda c: (sum(b["v"] == c for b in mine), max(b["d"] for b in mine if b["v"] == c)), reverse=True)
        fighters.append({
            "id": entry["id"], "n": person["name"], "zh": entry.get("zh") or person["name"],
            "short": content.name(entry["id"], person["name"]), "nick": person.get("nick") or entry.get("nick") or "",
            "nickZh": content.nicks.get(entry["id"], ""), "nat": entry.get("nat") or person.get("country") or "",
            "team": entry.get("team", ""), "honors": entry.get("honors", ""), "style": entry.get("style", ""),
            "tags": entry.get("tags", []), "order": order, "rec": person.get("record"), "dob": person.get("dob"),
            "ht": person.get("height"), "rc": person.get("reach"), "st": person.get("stance"),
            "v": champion or (ranks and ranks[0]["v"]) or (divisions and divisions[0]) or "CW", "vs": divisions, "ranks": ranks, "champ": champion,
            "last": done[0]["d"] if done else None, "img": 1 if entry["id"] in images else 0,
            "title": [sum(1 for b in done if b.get("ti") in ("TITLE", "INTERIM") and b["w"] == entry["id"]),
                      sum(1 for b in done if b.get("ti") in ("TITLE", "INTERIM") and b["w"] not in (0, entry["id"]))],
        })
    return {
        "fighters": fighters,
        "people": {str(p): person_record(content, people[p], images) for p in sorted(used_people) if p in people},
        "events": {str(k): v for k, v in sorted(used_events.items())},
        "bouts": bouts,
        "rankDate": rankings.get("changed"),
    }


def rankings_for(rankings, person):
    parts = (person.get("slug") or "").split("-")
    # 官网链接名和数据接口不总一致：中文名姓氏位置会颠倒，中间名会省略
    names = ["-".join(parts), "-".join(reversed(parts)), f"{parts[0]}-{parts[-1]}"]
    out, champion = {}, None
    for system in ("meta", "media"):
        for code, rows in (rankings.get(system) or {}).items():
            rank = next((rows[n] for n in names if n in rows), None)
            if rank is None:
                continue
            out.setdefault(code, {})[system] = rank
            if rank == 0 and code in WARDS:
                champion = code
    ordered = sorted(({"v": code, **ranks} for code, ranks in out.items()), key=lambda x: min(x.get("meta", 99), x.get("media", 99)))
    return ordered, champion


def build_live(content, events, people, images, now):
    """赛程页和直播条用：全部未开打的赛事，加上最近三场打完的。"""
    # 开赛日过了一天半还没打的，多半是取消或改期，不再显示
    stale = (dt.datetime.fromisoformat(now.replace("Z", "+00:00")) - dt.timedelta(hours=36)).isoformat()[:16]
    shown = [e for e in events if e["status"] != "Final" and (e["start"] or "") > stale]
    finished = sorted((e for e in events if e["status"] == "Final"), key=lambda e: e["start"], reverse=True)[:3]
    out, used = [], set()
    for event in sorted(shown, key=lambda e: e["start"]) + finished:
        fights = []
        for fight in sorted(event["fights"], key=lambda f: f.get("order") or 99):
            if len(fight["fighters"]) != 2 or fight.get("status") == "Canceled":
                continue
            record = bout_record(event, fight)
            for key in ("e", "d"):
                record.pop(key)
            record["seg"] = fight.get("seg") or ""
            record["st"] = fight.get("status")
            if {record["a"], record["b"]} & content.roster_ids:
                record["mine"] = 1
            used |= {record["a"], record["b"]}
            fights.append(record)
        out.append({
            "id": event["id"], "n": event["name"], "l": event_label(event), "s": event["start"], "main": event.get("main"),
            "c": CITIES.get(event.get("city") or "", event.get("city") or ""), "venue": event.get("venue") or "",
            "st": event["status"], "live": event.get("live"), "f": fights,
        })
    return {
        "events": out,
        "people": {str(p): person_record(content, people[p], images) for p in sorted(used) if p in people},
    }


def compact_stats(detail):
    """单场技术统计，只留页面会画的几项。"""
    def seconds(value):
        if not value:
            return 0
        parts = [int(x) for x in str(value).split(":")]
        return parts[0] * 60 + parts[1] if len(parts) == 2 else parts[0]

    def row(item):
        return {
            "kd": item.get("Knockdowns") or 0, "sl": item.get("SigStrikesLanded") or 0, "sa": item.get("SigStrikesAttempted") or 0,
            "tl": item.get("TakedownsLanded") or 0, "ta": item.get("TakedownsAttempted") or 0,
            "sub": item.get("SubmissionsAttempted") or 0, "ct": seconds(item.get("ControlTime")),
        }

    out = {}
    if detail.get("FightStats"):
        out["total"] = {str(x["FighterId"]): row(x) for x in detail["FightStats"]}
    rounds = {}
    for item in detail.get("RoundStats") or []:
        for entry in item.get("Rounds") or []:
            rounds.setdefault(entry["RoundNumber"], {})[str(item["FighterId"])] = row(entry)
    if rounds:
        out["rounds"] = [rounds[k] for k in sorted(rounds)]
    scores = []
    for judge in (detail.get("Result") or {}).get("FightScores") or []:
        name = " ".join(filter(None, [judge.get("JudgeFirstName"), judge.get("JudgeLastName")]))
        marks = {str(x["FighterId"]): x.get("Score") for x in judge.get("Fighters") or []}
        if len(marks) == 2 and all(marks.values()):
            scores.append({"j": name, "s": marks})
    if scores:
        out["judges"] = scores
    referee = detail.get("Referee") or {}
    if referee.get("LastName"):
        out["ref"] = " ".join(filter(None, [referee.get("FirstName"), referee["LastName"]]))
    return out

