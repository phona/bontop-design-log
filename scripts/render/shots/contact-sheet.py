#!/usr/bin/env python3
"""联系表：把一个 shots 输出目录的渲染图（缺则底图）拼成总览。
用法：python3 scripts/render/shots/contact-sheet.py <shots_dir> [out.png]
"""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

d = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else d / "contact-sheet.png"
manifest = json.loads((d / "manifest.json").read_text())
views = manifest["views"]
cols = 3
tw, th, label_h = 640, 360, 36
rows = (len(views) + cols - 1) // cols
sheet = Image.new("RGB", (cols * tw, rows * (th + label_h)), (24, 24, 26))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", 22)
except Exception:
    font = ImageFont.load_default()
for i, v in enumerate(views):
    src = d / v["render"]
    kind = "渲染"
    if not src.exists():
        src, kind = d / v["raw"], "底图"
    img = Image.open(src).convert("RGB")
    img.thumbnail((tw, th))
    x, y = (i % cols) * tw, (i // cols) * (th + label_h)
    sheet.paste(img, (x + (tw - img.width) // 2, y))
    draw.text((x + 12, y + th + 6), f"{v['title']}（{kind}）", font=font, fill=(235, 235, 235))
sheet.save(out)
print("wrote", out, sheet.size)
