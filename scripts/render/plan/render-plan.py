#!/usr/bin/env python3
"""薄渲染器：施工 DXF → 平面布置示意图（SVG/PNG 预览）。

只读渲染，不解算摆位——几何一律读 DXF 实体（`npm run export:dxf` 的产物，
与 3D 渲染同源：墙洞切分、家具摆位、圆角采样均已由 shared/* 解算器算好）；
房间名/面积与家具中文名读 DXF TEXT（位置即模型解算的中心点）；实测尺寸读
survey/701_survey_corrected.yaml 的结构化字段（缺失时回落模型值）；墙结构与
拆除一律按 DXF 图层区分（A-WALL-SHEAR / A-WALL / A-WALL-DEMO），不在此硬编码墙 id。
成品门引线标注（2026-12-07）：A-DOOR 的门扇线 + 开启弧、A-WALL-INFILL 的回填虚线矩形、
引线（该层上显式 CONTINUOUS 的线，画实线）与两行标注文字（成品门一行黑、回填一行橙，
字高按 DXF 字高折算）都照画；避让位置由 DXF 出图侧解算，这里不重排。

编码注意：2026-11-30 起导出为 DXF 2007（AC1021），规范上即 UTF-8，字节与声明一致，
ezdxf.readfile 不传 encoding 中文即正确（load_dxf 仍显式传 'utf-8'，对 AC1021 无害）。
此前 R12 版本是 UTF-8 字节 + ANSI_936 声明，按 codepage 读会乱码——该口径已作废。

出图：A3 横向，几何 1:50，北朝上（DXF y 即北向）。默认出到 tmp/capture/。
"""

from __future__ import annotations

import argparse
import math
import sys
from collections import defaultdict
from pathlib import Path

import yaml

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager as fm  # noqa: E402
from matplotlib.lines import Line2D  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]  # scripts/render/plan/ → 仓根

# --- 图层：只画平面布置层；MEP/电气/饰面/说明层不进示意图 ---
DRAW_LAYERS = (
    "A-ROOM",
    "A-WALL-SHEAR",
    "A-WALL",
    "A-WALL-DEMO",
    "A-WALL-INFILL",
    "A-OPENING",
    "A-GLAZING",
    "A-DOOR",
    "A-FURN",
)

# 剪力墙：2026-11-30 起 DXF 自带按墙厚的实体填充（SOLID）+ 两条面线，示意图直接填 SOLID；
# 旧版 DXF（单线）才回落到示意粗线。
SHEAR_WIDTH_MM = 200  # 仅旧版单线 DXF 的回落示意厚度
# 1:50 下 200mm 墙在纸上 4mm；matplotlib 线宽单位 pt（1pt = 1/72in）。
SHEAR_LW_PT = SHEAR_WIDTH_MM / 50 / 25.4 * 72
THIN_LW_PT = 0.7
FURN_LW_PT = 0.6

# 无地面投影（吊顶/墙挂/台面小件）或与他件同位（镜柜与洗手台同位、烘干机
# 叠放于洗衣机上）者不标中文名（框小字挤不下；同位框在图上重合为一条，
# 与旧图同口径）；DXF（交付物）里仍有它们，示意图只为可读省略名签。
# 注：A-FURN 线段在 DXF 里不带件号，渲染器不按件归属线段，故不按件删框。
SKIP_FURN_TYPES = {
    "mirror_cabinet_gbath",  # 与洗手台同位，框会盖住洗手台标注
    "dryer",  # 叠放于洗衣机上，无独立地面投影
    "range_hood",  # 墙挂/吊顶件
    "exhaust_fan",  # 吊顶件
    "towel_set",  # 墙挂件
    "coffee_machine_em450",  # 台面小件
    "mijia_instant_dispenser_s1_preview",  # 台面小件
    "mijia_ro_purifier_1400g_under_sink_preview",  # 柜内件
    "kitchen_countertop_bridge",  # 台面连接件
}

# 只画框、不标中文名的小件（框小字挤不下，标了也糊成一片）。
# tv_65：与电视低柜同位（中心仅差 0.06m），两名签会重叠，只留低柜。
SKIP_FURN_LABELS = SKIP_FURN_TYPES | {
    "plant_fiddle",
    "floor_lamp",
    "dressing_stool",
    "shelf",
    "sink",
    "chair",
    "dining_chair",
    "tv_65",
}

# 框也不画的件：吊顶/墙挂件，地面投影是中房间的小方框或墙边细条，
# 在平面图上像无名地面件（排气扇在两卫正中），与旧图同口径省略。
# 归属办法：只读 DXF——取离该件 TEXT 点最近的 4 条 A-FURN 线，须验成
# 闭合矩形且中心与 TEXT 点差 ≤0.05m 才删；验不过则全画（fail-safe）。
# 与他件同框的（抽油烟机/烘干机/镜柜）不进此表：框重合，留着无害。
SKIP_DRAW_FRAMES = {"exhaust_fan", "towel_set"}

# 家具类型 → 图面中文名；未列出的回落原 type 字符串。
FURN_LABELS = {
    "bed_150": "1.5m床",
    "bedside_cabinet_small_250": "小床头柜",
    "bedside_cabinet_small_300": "小床头柜",
    "bedside_cabinet_wall_300": "墙挂悬浮床头柜",
    "bedside_cabinet_wall_250": "墙挂床头柜",
    "bedside_cabinet_floor_350": "落地床头柜",
    "bedside_cabinet_floor_400": "落地床头柜",
    "bed_180": "1.8m床",
    "coffee_table": "茶几",
    "desk": "书桌",
    "dining_table": "餐桌",
    "dishwasher": "洗碗机",
    "entry_half_height_cabinet": "半高柜",
    "fridge": "冰箱",
    "garden_entry_station": "花园站",
    "gas_stove": "燃气灶",
    "kitchen_cabinet_run": "地柜",
    "master_bedside_cabinet_350_north": "床头柜",
    "master_bedside_cabinet_350_south": "床头柜",
    "master_dressing_table": "梳妆桌",
    "master_hot_season_low_dresser": "低柜",
    "mb_full_height_cabinet": "通顶柜",
    "mb_washbasin_cabinet": "洗手台",
    "robot_dock_gbath": "扫地机",
    "sofa_3seat": "沙发",
    "study_seasonal_wardrobe_wall": "衣柜",
    "toilet": "马桶",
    "tv_65": "电视",
    "tv_display_cabinet": "电视墙高柜",
    "tv_wall_low": "电视低柜",
    "vanity": "洗手台",
    "wall_cabinet_tall": "高柜",
    "wardrobe_180": "衣柜",
    "wardrobe_open_niche_360": "镂空段",
    "washer": "洗衣机",
    "water_heater": "热水器",
    "waterbar_low_cabinet_800_preview": "水吧柜",
}

# 字体路径候选（本机 /usr/share/fonts/opentype/noto 缺失，用户目录 NotoSansCJKsc 可用；
# 全部缺失时回退字体族名，交给 fontconfig 解析，不再 FileNotFoundError 直接崩）。
CJK_FONT_CANDIDATES = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
    str(Path.home() / ".local/share/fonts/NotoSansCJKsc-Regular.otf"),
)
CJK_BOLD_CANDIDATES = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Bold.otf",
    str(Path.home() / ".local/share/fonts/NotoSansCJKsc-Bold.otf"),
)


def _font(candidates: tuple[str, ...], size: float):
    """按候选路径找字体文件；找不到就回退字体族名（fontconfig 解析），不再直接崩。"""
    for path in candidates:
        if Path(path).exists():
            fm.fontManager.addfont(path)
            return fm.FontProperties(fname=path, size=size)
    return fm.FontProperties(family="Noto Sans CJK SC", size=size)


def load_dxf(path: Path):
    """读 DXF，坐标换算为米（DXF 为 1:1 毫米，y 即北向）。"""
    doc = ezdxf.readfile(str(path), encoding="utf-8")
    msp = doc.modelspace()
    layers: dict[str, dict[str, list]] = defaultdict(
        lambda: {"lines": [], "texts": [], "solids": [], "arcs": [], "leaders": [], "door_texts": []})
    for e in msp:
        layer = e.dxf.layer
        if layer not in DRAW_LAYERS:
            continue
        t = e.dxftype()
        if t == "LINE":
            s, en = e.dxf.start, e.dxf.end
            segment = (s.x / 1000, s.y / 1000, en.x / 1000, en.y / 1000)
            # A-WALL-INFILL 上显式 CONTINUOUS 的只有成品门引线（回填矩形走图层虚线）：单独收，画成实线。
            if layer == "A-WALL-INFILL" and e.dxf.linetype == "CONTINUOUS":
                layers[layer]["leaders"].append(segment)
            else:
                layers[layer]["lines"].append(segment)
        elif t == "SOLID":
            # 2026-11-30 起剪力墙带实体填充带（DXF 导出按墙厚逐格铺的实心三角对）：
            # 收成多边形顶点（米），渲染时填黑——墙厚按真实 thickness，不再按 200mm 示意。
            pts = [(e.dxf.vtx0.x, e.dxf.vtx0.y), (e.dxf.vtx1.x, e.dxf.vtx1.y), (e.dxf.vtx3.x, e.dxf.vtx3.y), (e.dxf.vtx2.x, e.dxf.vtx2.y)]
            layers[layer]["solids"].append([(x / 1000, y / 1000) for x, y in pts])
        elif t == "ARC":
            # 成品门开启弧：保留圆心/半径与起止角，绘图时按 6° 一段展成折线。
            layers[layer]["arcs"].append((e.dxf.center.x / 1000, e.dxf.center.y / 1000,
                                          e.dxf.radius / 1000, e.dxf.start_angle, e.dxf.end_angle))
        elif t == "TEXT":
            layers[layer]["texts"].append((e.dxf.insert.x / 1000, e.dxf.insert.y / 1000, e.dxf.text))
            # 成品门引线标注的两行（成品门一行在 A-DOOR、回填一行在 A-WALL-INFILL）带字高单独收：
            # 其余 A-DOOR 文字是内部编号（如 kitchen_dining_sliding_door x4），示意图不画。
            if layer in ("A-DOOR", "A-WALL-INFILL") and is_door_label(e.dxf.text):
                layers[layer]["door_texts"].append((e.dxf.insert.x / 1000, e.dxf.insert.y / 1000, e.dxf.text, e.dxf.height))
    return layers


def is_door_label(text: str) -> bool:
    return "成品门" in text or text.startswith("门头回填") or "FINISHED DOOR" in text or text.startswith("HEADER INFILL")


def load_yaml(path: Path):
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except Exception as exc:  # noqa: BLE001 - 标注数据源失败只回落
        print(f"{path} 读取失败（回落模型值）：{exc}", file=sys.stderr)
        return {}


def ray_crossings_x(lines, y):
    """水平线 y 与诸线段的交点 x 集合（用于找某房间在该高度的东西边界）。"""
    xs = []
    for x1, y1, x2, y2 in lines:
        if (y1 > y) != (y2 > y):
            xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        elif abs(y1 - y) < 1e-9 and abs(y2 - y) < 1e-9:
            xs += [x1, x2]
    return xs


def frame_lines_to_skip(lines, texts):
    """SKIP_DRAW_FRAMES 各件的框线下标（只读 DXF 归属，验不过则不删）。

    每件外框在 DXF 里恰为 4 条线（59 件 236 线）；取离 TEXT 点最近的 4 条，
    须首尾相接成闭合环且环心与 TEXT 点差 ≤0.05m，否则该件全画。
    """
    indexed = list(enumerate(lines))
    skip: set[int] = set()
    for tx, ty, text in texts:
        if text not in SKIP_DRAW_FRAMES:
            continue
        by_dist = sorted(indexed, key=lambda p: ((p[1][0] + p[1][2]) / 2 - tx) ** 2
                         + ((p[1][1] + p[1][3]) / 2 - ty) ** 2)
        four = by_dist[:4]
        pts = []
        for _, (x1, y1, x2, y2) in four:
            pts.append((round(x1, 3), round(y1, 3)))
            pts.append((round(x2, 3), round(y2, 3)))
        # 闭合环：8 个端点两两重合为 4 个角点
        corners = sorted(set(pts))
        if len(corners) != 4:
            print(f"  skip-frame {text} at ({tx:.2f},{ty:.2f}): not a closed rectangle, kept",
                  file=sys.stderr)
            continue
        cx = sum(c[0] for c in corners) / 4
        cy = sum(c[1] for c in corners) / 4
        if abs(cx - tx) > 0.05 or abs(cy - ty) > 0.05:
            print(f"  skip-frame {text} at ({tx:.2f},{ty:.2f}): centre off by "
                  f"({cx - tx:.2f},{cy - ty:.2f}), kept", file=sys.stderr)
            continue
        skip.update(i for i, _ in four)
    return skip


def main() -> int:
    ap = argparse.ArgumentParser(description="DXF → 平面布置示意图（SVG/PNG）")
    ap.add_argument("--dxf", default=str(ROOT / "tmp/capture/house-dxf-export.dxf"))
    ap.add_argument("--out-dir", default=str(ROOT / "tmp/capture"))
    ap.add_argument("--survey", default=str(ROOT / "survey/701_survey_corrected.yaml"))
    ap.add_argument("--model-geometry", default=str(ROOT / "config/layout/model-geometry.yaml"))
    args = ap.parse_args()

    dxf_path = Path(args.dxf)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    layers = load_dxf(dxf_path)
    survey = load_yaml(Path(args.survey))

    # ---- 实测尺寸（有则用实测，无则回落模型值） ----
    kitchen_clear = (survey.get("kitchen_width_mm") or {}).get("clear")  # [3382, 3383]mm
    opening = ((survey.get("openings_mm") or {}).get("kitchen_dining") or {})
    opening_w = opening.get("width")  # 2794mm
    opening_h = opening.get("height")  # 2555mm
    demo_area = ((survey.get("partition_demolition") or {}).get("area_m2"))  # 19.3㎡ 约数
    demo_ids = sorted({t[2].rsplit(" 拆", 1)[0] for t in layers["A-WALL-DEMO"]["texts"] if t[2].endswith(" 拆")})
    # 剪力墙标注状态（模型属性直读）：是否均为 inferred。
    shear_note = ""
    geom = load_yaml(Path(args.model_geometry))
    shear_statuses = [w.get("structure_status") for w in geom.get("walls", []) if w.get("structure") == "shear"]
    if shear_statuses:
        shear_note = "剪力墙标注均为 inferred，待结构图确认" if all(s == "inferred" for s in shear_statuses) else "剪力墙标注见模型"

    # ---- 图面范围（只按所画图层计，不含 D-NOTES 等图外层） ----
    xs: list[float] = []
    ys: list[float] = []
    for layer in DRAW_LAYERS:
        for x1, y1, x2, y2 in layers[layer]["lines"] + layers[layer]["leaders"]:
            xs += [x1, x2]
            ys += [y1, y2]
        for cx, cy, radius, _start, _end in layers[layer]["arcs"]:
            xs += [cx - radius, cx + radius]
            ys += [cy - radius, cy + radius]
    if not xs:
        print("DXF 所画图层无实体", file=sys.stderr)
        return 1
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)

    # ---- 1:50 精确布图：轴框尺寸由图面范围（含外侧尺寸线空间）定 ----
    mm_per_m = 1000.0
    scale = 50.0
    fig_w_in, fig_h_in = 420 / 25.4, 297 / 25.4  # A3 横向
    dim_offset, pad = 0.5, 0.2  # 尺寸线外移 0.5m，图边留白 0.2m
    bottom_in = 1.45  # 底边标题栏
    while True:
        x0 = min_x - dim_offset - pad
        x1 = max_x + pad
        y0 = min_y - dim_offset - pad
        y1 = max_y + pad
        ax_w_in = (x1 - x0) * mm_per_m / scale / 25.4
        ax_h_in = (y1 - y0) * mm_per_m / scale / 25.4
        if bottom_in + ax_h_in <= fig_h_in - 0.30 or (dim_offset <= 0.30 and pad <= 0.10):
            break
        if pad > 0.10:
            pad = 0.10
        else:
            dim_offset = 0.30
    left_in = max(0.55, (fig_w_in - ax_w_in) / 2)

    fig = plt.figure(figsize=(fig_w_in, fig_h_in))
    ax = fig.add_axes([left_in / fig_w_in, bottom_in / fig_h_in, ax_w_in / fig_w_in, ax_h_in / fig_h_in])
    ax.set_xlim(x0, x1)
    ax.set_ylim(y0, y1)
    ax.set_aspect("equal")
    ax.axis("off")

    # ---- 房间轮廓 + 房间名/面积（DXF TEXT 原文，位置即模型房间中心） ----
    for x1, y1, x2, y2 in layers["A-ROOM"]["lines"]:
        ax.plot([x1, x2], [y1, y2], color="#333333", lw=THIN_LW_PT, zorder=1, solid_capstyle="butt")
    for tx, ty, text in layers["A-ROOM"]["texts"]:
        if text.startswith("R") and text[1:].isdigit():
            continue  # 圆角 R 标注（CAD 细节），示意图不画
        ax.text(tx, ty, text, ha="center", va="center", fontproperties=_font(CJK_BOLD_CANDIDATES, 11), zorder=6,
                bbox={"facecolor": "white", "edgecolor": "none", "pad": 1.5})

    # ---- 家具：细框 + 中文名（名签位置即 DXF TEXT 点，模型解算的件中心） ----
    skip_lines = frame_lines_to_skip(layers["A-FURN"]["lines"], layers["A-FURN"]["texts"])
    for i, (x1, y1, x2, y2) in enumerate(layers["A-FURN"]["lines"]):
        if i in skip_lines:
            continue
        ax.plot([x1, x2], [y1, y2], color="black", lw=FURN_LW_PT, zorder=3, solid_capstyle="butt")
    for tx, ty, text in layers["A-FURN"]["texts"]:
        if text in SKIP_FURN_LABELS:
            continue
        ax.text(tx, ty, FURN_LABELS.get(text, text), ha="center", va="center",
                fontproperties=_font(CJK_FONT_CANDIDATES, 6.5), zorder=6,
                bbox={"facecolor": "white", "edgecolor": "none", "pad": 1.0})

    # ---- 墙：剪力墙实心（SOLID 填充；旧版 DXF 无 SOLID 时回落示意粗线）/ 其余细线 / 拆除虚线+拆 ----
    shear = layers["A-WALL-SHEAR"]
    if shear["solids"]:
        from matplotlib.patches import Polygon as _Polygon
        for pts in shear["solids"]:
            ax.add_patch(_Polygon(pts, closed=True, facecolor="black", edgecolor="black", lw=THIN_LW_PT, zorder=4))
        for x1, y1, x2, y2 in shear["lines"]:
            ax.plot([x1, x2], [y1, y2], color="black", lw=THIN_LW_PT, zorder=4, solid_capstyle="butt")
    else:
        for x1, y1, x2, y2 in shear["lines"]:
            ax.plot([x1, x2], [y1, y2], color="black", lw=SHEAR_LW_PT, zorder=4,
                    solid_capstyle="projecting", solid_joinstyle="miter")
    for x1, y1, x2, y2 in layers["A-WALL"]["lines"]:
        ax.plot([x1, x2], [y1, y2], color="black", lw=THIN_LW_PT, zorder=4, solid_capstyle="butt")
    for x1, y1, x2, y2 in layers["A-WALL-DEMO"]["lines"]:
        ax.plot([x1, x2], [y1, y2], color="black", lw=THIN_LW_PT, zorder=4,
                linestyle=(0, (4, 2)), solid_capstyle="butt")
    for x1, y1, x2, y2 in layers["A-WALL-INFILL"]["lines"]:
        ax.plot([x1, x2], [y1, y2], color="#e67e22", lw=THIN_LW_PT, zorder=4,
                linestyle=(0, (4, 2)), solid_capstyle="butt")
    for tx, ty, text in layers["A-WALL-DEMO"]["texts"]:
        if text.endswith(" 拆"):
            ax.text(tx, ty, "拆", ha="center", va="center", fontproperties=_font(CJK_BOLD_CANDIDATES, 8), zorder=6,
                    bbox={"facecolor": "white", "edgecolor": "none", "pad": 1.0})

    # ---- 洞口封头 / 玻璃 / 推拉门（细线；洞口长文字不画） ----
    for layer in ("A-OPENING", "A-GLAZING", "A-DOOR"):
        for x1, y1, x2, y2 in layers[layer]["lines"]:
            ax.plot([x1, x2], [y1, y2], color="black", lw=THIN_LW_PT, zorder=4, solid_capstyle="butt")
    # DXF ARC 不直接落 LINE；按 6° 一段展成折线，成品门开启弧才会出现在示意图上。
    for layer in DRAW_LAYERS:
        for cx, cy, radius, start, end in layers[layer]["arcs"]:
            span = end - start
            if span < 0:
                span += 360
            if span == 0:
                span = 360
            segments = max(1, math.ceil(span / 6))
            angles = [math.radians(start + span * i / segments) for i in range(segments + 1)]
            ax.plot([cx + radius * math.cos(angle) for angle in angles],
                    [cy + radius * math.sin(angle) for angle in angles],
            color="#e67e22" if layer == "A-WALL-INFILL" else "black",
            lw=THIN_LW_PT, zorder=4, solid_capstyle="butt")

    # ---- 成品门引线标注：引线实线（DXF 里就是 CONTINUOUS）+ 两行文字，字高按 DXF 字高折算 1:50 ----
    # 只画引线不画字时，示意图上每扇门旁多出一小段没有说明对象的橙色短线（2026-12-07 二次看图）。
    for x1, y1, x2, y2 in layers["A-WALL-INFILL"]["leaders"]:
        ax.plot([x1, x2], [y1, y2], color="#e67e22", lw=THIN_LW_PT, zorder=5, solid_capstyle="butt")
    for layer, color in (("A-DOOR", "black"), ("A-WALL-INFILL", "#e67e22")):
        for tx, ty, text, height_mm in layers[layer]["door_texts"]:
            ax.text(tx, ty, text, ha="center", va="baseline", color=color, zorder=7,
                    fontproperties=_font(CJK_FONT_CANDIDATES, height_mm / scale / 25.4 * 72))

    # ---- 外侧尺寸线（模型值，毫米）：尺寸线 + 伸出线（自图边伸到尺寸线外） ----
    dim_y = min_y - dim_offset
    ax.plot([min_x, max_x], [dim_y, dim_y], color="black", lw=0.6, zorder=5)
    for x in (min_x, max_x):
        ax.plot([x, x], [dim_y - 0.09, dim_y + 0.09], color="black", lw=0.6, zorder=5)
        ax.plot([x, x], [dim_y, min_y + 0.12], color="black", lw=0.4, zorder=5)
    ax.text((min_x + max_x) / 2, dim_y + 0.18, f"{(max_x - min_x) * 1000:.0f}",
            ha="center", va="bottom", fontproperties=_font(CJK_FONT_CANDIDATES, 8), zorder=6)
    dim_x = min_x - dim_offset
    ax.plot([dim_x, dim_x], [min_y, max_y], color="black", lw=0.6, zorder=5)
    for y in (min_y, max_y):
        ax.plot([dim_x - 0.09, dim_x + 0.09], [y, y], color="black", lw=0.6, zorder=5)
        ax.plot([dim_x, min_x + 0.12], [y, y], color="black", lw=0.4, zorder=5)
    ax.text(dim_x - 0.18, (min_y + max_y) / 2, f"{(max_y - min_y) * 1000:.0f}",
            ha="center", va="center", rotation=90, fontproperties=_font(CJK_FONT_CANDIDATES, 8), zorder=6)

    # ---- 厨房净宽尺寸线（实测优先）：在厨房中心高度作水平射线，取最近东西边界；
    # 西端为厨房侧墙面，尺寸线按实测净宽画（东端 = 西端 + 实测值），与标注值一致 ----
    kitchen_label = None
    kitchen_text = next((t for t in layers["A-ROOM"]["texts"] if t[2].startswith("厨房 ")), None)
    if kitchen_text is not None:
        kx, ky = kitchen_text[0], kitchen_text[1]
        crossings = ray_crossings_x(layers["A-ROOM"]["lines"], ky)
        west = [c for c in crossings if c < kx]
        east = [c for c in crossings if c > kx]
        if west and east:
            kx0 = max(west)
            kx1_model = min(east)
            if kitchen_clear:
                kx1 = kx0 + kitchen_clear[0] / 1000
                kitchen_label = f"{kitchen_clear[0]}/{kitchen_clear[1]}（实测）"
            else:
                kx1 = kx1_model
                kitchen_label = f"{(kx1 - kx0) * 1000:.0f}"
            ax.plot([kx0, kx1], [ky, ky], color="black", lw=0.6, zorder=5)
            for x in (kx0, kx1):
                ax.plot([x, x], [ky - 0.09, ky + 0.09], color="black", lw=0.6, zorder=5)
            ax.text((kx0 + kx1) / 2, ky + 0.18, kitchen_label, ha="center", va="bottom",
                    fontproperties=_font(CJK_FONT_CANDIDATES, 8), zorder=6)

    # ---- 指北针（图面右上，北朝上） ----
    nx = 1 - 0.045
    ny = 1 - 0.045
    fig.text(nx, ny, "北", ha="center", va="center", fontproperties=_font(CJK_BOLD_CANDIDATES, 12))
    fig.add_artist(Line2D([nx, nx], [ny - 0.038, ny - 0.012], transform=fig.transFigure,
                           color="black", lw=1.2, solid_capstyle="butt"))
    fig.add_artist(Line2D([nx - 0.006, nx, nx + 0.006], [ny - 0.012, ny - 0.002, ny - 0.012],
                           transform=fig.transFigure, color="black", lw=1.2))

    # ---- 标题栏 / 图例 / 说明（图面底部） ----
    cx = 0.5
    fig.text(cx, 1.18 / fig_h_in, "邦泰璟和 8栋701 平面布置示意图", ha="center", va="center",
             fontproperties=_font(CJK_BOLD_CANDIDATES, 14))
    fig.text(cx, 0.92 / fig_h_in, "P-01  ·  2026-11-28  ·  比例 1:50  ·  北朝上",
             ha="center", va="center", fontproperties=_font(CJK_FONT_CANDIDATES, 9))
    # 2026-12-07：成品门（A-DOOR 的门扇线 + 开启弧）与门洞回填（A-WALL-INFILL 橙色虚线）进图，图例同步——
    # 否则读者不知道橙色虚线是什么（看图验收发现）。图上不画这两层的文字，1:50 下会糊成一团。
    fig.text(cx, 0.68 / fig_h_in, "图例：剪力墙 粗实心  |  隔墙 / 未标注 细线  |  拆除墙体 虚线  |  成品门 门扇 + 开启弧  |  门洞回填 橙色虚线  |  房间名 + 面积",
             ha="center", va="center", fontproperties=_font(CJK_FONT_CANDIDATES, 8))
    notes = []
    if demo_ids:
        demo_note = f"拆除（虚线）：{'、'.join(demo_ids)}"
        if demo_area:
            demo_note += f"（客餐厅薄隔墙两道，实测约 {demo_area}㎡；厨房西隔断）"
        demo_note += "；其余墙体保留"
        notes.append(demo_note)
    dim_notes = []
    if kitchen_label:
        dim_notes.append(f"厨房净宽 {kitchen_label}")
    if opening_w and opening_h:
        dim_notes.append(f"厨房–餐厅洞口 {opening_w}×{opening_h}（实测）")
    if dim_notes:
        notes.append("；".join(dim_notes) + "。")
    if shear_note:
        notes.append(shear_note + "。")
    notes.append("示意图、按模型生成、现场复尺为准。")
    fig.text(cx, 0.42 / fig_h_in, notes[0], ha="center", va="center", fontproperties=_font(CJK_FONT_CANDIDATES, 8))
    if len(notes) > 1:
        fig.text(cx, 0.20 / fig_h_in, "  ".join(notes[1:]),
                 ha="center", va="center", fontproperties=_font(CJK_FONT_CANDIDATES, 8))

    svg_path = out_dir / "house-plan.svg"
    png_path = out_dir / "house-plan.png"
    fig.savefig(svg_path, format="svg")
    fig.savefig(png_path, format="png", dpi=300)
    print(f"DXF -> {dxf_path}")
    print(f"plan SVG -> {svg_path}")
    print(f"plan PNG -> {png_path}")
    print(f"bounds x [{min_x:.2f}, {max_x:.2f}] y [{min_y:.2f}, {max_y:.2f}] m (1:50)")
    for layer in DRAW_LAYERS:
        n = sum(len(v) for v in layers[layer].values())
        print(f"  {layer:<14} {n}")
    print(f"demolish: {', '.join(demo_ids) if demo_ids else 'none'}")
    print(f"kitchen width label: {kitchen_label}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
