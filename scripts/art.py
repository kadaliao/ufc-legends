"""从 web/public/art 里的量级插画原图生成两套小图：s 给分隔牌和选手卡片，m 给手机。需要 Pillow。"""
from pathlib import Path

from PIL import Image

art = Path(__file__).parent.parent / "web/public/art"
for folder, width, quality in (("s", 420, 52), ("m", 640, 45)):
    (art / folder).mkdir(exist_ok=True)
    for file in sorted(art.glob("*.webp")):
        image = Image.open(file).convert("RGB")
        size = (width, round(image.height * width / image.width))
        image.resize(size, Image.LANCZOS).save(art / folder / file.name, "WEBP", quality=quality, method=6)
