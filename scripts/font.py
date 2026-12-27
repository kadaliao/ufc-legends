"""把标题字体裁成一个小文件：只留名字、量级和界面标题会用到的字。
新选手的名字里出现没裁进来的字时，浏览器会再去取完整字体的对应分片，不会缺字。"""
import json, re, subprocess, tempfile, urllib.request
from pathlib import Path
root = Path(__file__).parent.parent
chars = set("·")
for name in ("names.json", "fullnames.json", "roster.json"):
    chars |= set((root / "seed" / name).read_text("utf-8"))
for file in (root / "web/src").glob("*.ts*"):
    chars |= set(file.read_text("utf-8"))
chars = {c for c in chars if c.isprintable() and (ord(c) > 0x2000 or c == "·")}
source = Path(tempfile.mkdtemp()) / "qk.ttf"
source.write_bytes(urllib.request.urlopen("https://raw.githubusercontent.com/google/fonts/main/ofl/zcoolqingkehuangyou/ZCOOLQingKeHuangYou-Regular.ttf", timeout=60).read())
out = root / "web/src/qk-core.woff2"
subprocess.run(["uvx", "--from", "fonttools[woff]", "pyftsubset", str(source), f"--text={''.join(sorted(chars))}", "--flavor=woff2", "--layout-features=*", f"--output-file={out}"], check=True)
ranges = ",".join(f"U+{ord(c):X}" for c in sorted(chars))
(root / "web/src/font.css").write_text(f'@font-face{{font-family:"QK";src:url("./qk-core.woff2") format("woff2");font-display:swap;unicode-range:{ranges}}}\n')
print(len(chars), "字", out.stat().st_size // 1024, "KB")

# 标题里的数字和英文换成 Archivo 的窄体粗字：黄油体的 1 和 7 太难分辨
latin = root / "web/src/archivo-head.woff2"
source = Path(tempfile.mkdtemp()) / "archivo.ttf"
source.write_bytes(urllib.request.urlopen("https://raw.githubusercontent.com/google/fonts/main/ofl/archivo/Archivo%5Bwdth%2Cwght%5D.ttf", timeout=60).read())
fixed = source.with_name("fixed.ttf")
subprocess.run(["uvx", "--from", "fonttools[woff]", "fonttools", "varLib.instancer", str(source), "wght=780", "wdth=78", "-o", str(fixed)], check=True, capture_output=True)
subprocess.run(["uvx", "--from", "fonttools[woff]", "pyftsubset", str(fixed), "--unicodes=U+20-7E,U+A0-17F", "--flavor=woff2", "--layout-features=kern,liga", f"--output-file={latin}"], check=True)
with (root / "web/src/font.css").open("a") as css:
    css.write('@font-face{font-family:"QK";src:url("./archivo-head.woff2") format("woff2");font-display:swap;unicode-range:U+20-7E,U+A0-B6,U+B8-17F}\n')

# 正文的英文数字：只留粗细变化和常用拉丁字母
body = root / "web/src/archivo-body.woff2"
light = source.with_name("body.ttf")
subprocess.run(["uvx", "--from", "fonttools[woff]", "fonttools", "varLib.instancer", str(source), "wght=400:800", "wdth=100", "-o", str(light)], check=True, capture_output=True)
subprocess.run(["uvx", "--from", "fonttools[woff]", "pyftsubset", str(light), "--unicodes=U+20-7E,U+A0-17F", "--flavor=woff2", "--layout-features=kern,liga,tnum", f"--output-file={body}"], check=True)
with (root / "web/src/font.css").open("a") as css:
    css.write('@font-face{font-family:"Archivo Body";src:url("./archivo-body.woff2") format("woff2");font-weight:400 800;font-display:swap;unicode-range:U+20-7E,U+A0-B6,U+B8-17F}\n')
print("正文英文", body.stat().st_size // 1024, "KB")
print("英文数字", latin.stat().st_size // 1024, "KB")
