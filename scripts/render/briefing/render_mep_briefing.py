#!/usr/bin/env python3
"""水电交底图薄渲染器：施工 DXF → 分区域 / 分系统中文交底图（PNG + PDF）。

入口命令：npm run export:mep-briefing（封装见 export-mep-briefing.ts）。
本脚本也可单独跑：python3 render_mep_briefing.py --dxf <dxf> --out <dir>
[--mode system|region|all] [--style points|full] [--config-root <repo>] [--version-label <text>]

纪律（与 scripts/render/plan/render-plan.py 相同）：只渲染 DXF 已有实体，
不重算几何、不解算摆位；墙体/门洞/房间/管线/点位位置一律读 DXF。
中文点位名从 config/electrical.yaml / config/plumbing.yaml 的 note 首句
提炼（提炼不出时按 房间+类型 生成并计数上报），路线中文短名从
config/mep-hvac-coordination.yaml 的 label 提炼；区域裁切窗从
config/layout/model-geometry.yaml 房间边界顶点求包络（仅定图幅，不改几何）。
跨分支渲染已有 DXF（--dxf）时必须用 --config-root 指向 DXF 所属分支的
仓路径，否则中文名/路线名读的是当前检出 config，与 DXF 不一致
（2026-12-16 冰箱插座高2.02m 被标成高0.5m 即此因）。点位高度/位数
另以 DXF 点位文字自带的 H<高度>/x<位数> 为准（单一真相），与 config
不一致时计数告警——忘传 --config-root 也不会静默标错高度。

可读性口径源自 2026-11-28 水电 CAD v2（仓外 render_v2.py，本文件为其
入仓移植+扩展）：一系统一张、干线粗+中文短名、支线细不标注、待核附页；
2026-12-16 业主追加：全中文标注（点位中文名+高度）+ 按区域分图放大，
全屋汇一张看不清。同日业主看区域全线图后再次否定密麻：「线不是端到端、
到了一个点还会拐出去」——181 条路线是逐点串联支线，全程画出必然密麻。
故默认 --style points：区域图改为纯点位图（只画点位中文名+高度+位数、
墙体/房间名，零走线——2026-12-16 业主再纠正「明明是点位图，为什么
还有走线」，干线脊柱也去掉；家具极淡），
视觉语言向 v2 对齐：实线、干线粗支线细、留白（候选身份靠横幅声明，
不用虚线）；分系统图按 v2 口径：干线粗+中文名、支线细实线不标注、
关键点标注。
交底核点位位置/高度/归属；端到端走线总览看分系统图（全路线，干线粗、
支线细淡）。--style full 保留旧全线区域图。候选线（M-CAND-*）虚线 +
横幅注明非施工放线依据。

尖刺清理（2026-12-16 业主看点位图后：「还是有突然出来的尖刺」，
随即定版区域图零走线，尖刺在区域图直接消失）：分系统全线图渲染层
两道处理，不改 config/DXF 几何真相——斜段（face_jog/竖升投影带
横向漂移）正交化为曼哈顿折线、标注引线同理；孤立短桩（<0.25m
且不接点位）不画，重复共段只画一次。走线只出现在分系统图。

自由端清理（2026-12-16 业主指分系统电气图：「路线怎么还有这个
问题？」）：DXF 标注引线与管线同图层（TextLayout.placeLabel 挪过的
文字补引线，路线/升降/支撑文字皆然），实测 480/1130 条专业层 LINE
是引线而非管线——渲染器照单全画，线头悬在房间中间指向已被丢弃的
DXF 文字位置，看起来像线走到一半断掉。分组时按引线实体特征剔除
（紧跟 TEXT、一端落在文字左沿中点公式处）；剔除后真实自由端只剩
内联坐标串联节点等个位数，补节点圆点给落点，图面每条线两端有交代。
"""
from __future__ import annotations

import argparse
import math
import re
import sys
from collections import Counter
from pathlib import Path

import yaml

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.backends.backend_pdf import PdfPages  # noqa: E402
from matplotlib.font_manager import FontProperties  # noqa: E402
from matplotlib.lines import Line2D  # noqa: E402
from matplotlib.patches import Circle, Polygon as MplPolygon, Rectangle  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]  # scripts/render/briefing/ → 仓根

FONT = FontProperties(fname="/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
FONT_B = FontProperties(fname="/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")

# 专业键 → (颜色, 中文名, DXF 子图层后缀)
DISCIPLINES = {
    "strong_power": ("#C1272D", "强电", "E"),
    "weak_power": ("#2E7D32", "弱电", "W"),
    "water_supply": ("#1565C0", "给水", "S"),
    "drainage": ("#6D4C41", "排水", "D"),
    "condensate": ("#00838F", "冷凝水", "C"),
    "refrigerant": ("#7B1FA2", "冷媒", "R"),
    "supply_air": ("#00695C", "送风", "SA"),
    "return_air": ("#827717", "回风", "RA"),
    "kitchen_exhaust": ("#EF6C00", "排油烟", "EX"),
    "gas": ("#AD1457", "燃气", "G"),
    "flue": ("#546E7A", "热水器排烟", "F"),
}
SUFFIX_TO_DISCIPLINE = {v[2]: k for k, v in DISCIPLINES.items()}

POINT_STYLE = {
    "E-POWER": ("#C1272D", "插座/网口"),
    "E-SWITCH": ("#E65100", "开关/面板"),
    "E-LIGHT": ("#F9A825", "灯位"),
    "P-POINTS": ("#1565C0", "水点"),
    "M-HVAC": ("#7B1FA2", "空调设备"),
}

TYPE_LABEL = {
    "socket": "插座", "floor_socket": "地插", "switch": "开关",
    "switch_2way": "双控开关", "network": "网口", "ac_controller": "线控面板",
    "strong_panel": "强电箱", "weak_panel": "弱电箱", "dome": "吸顶灯",
    "downlight": "筒灯", "ceiling_light": "顶灯", "night_light": "夜灯",
    "motion_sensor": "感应器", "faucet": "龙头", "drain": "排水口",
    "shower": "花洒", "shower_inlet": "淋浴进水口", "toilet": "马桶",
    "drain_riser": "排水立管", "gas_meter": "燃气表", "duct": "风口",
    "water_supply": "给水点", "pump_reserve": "增压泵预留",
    "water_heater": "热水器", "flue_outlet": "排烟出口",
    "gas_connection": "燃气接口",
}

# id 词元 → 中文限定词（提炼失败时的回退命名词表，不是逐点死映射）
ID_LEXICON = [
    ("fridge", "冰箱"), ("washer", "洗衣机"), ("dryer", "烘干机"),
    ("waterheater", "热水器"), ("batheheater", "浴霸"), ("toilet", "马桶"),
    ("vanity", "台盆"), ("shower", "淋浴"), ("disposer", "垃圾处理器"),
    ("dishwasher", "洗碗机"), ("purifier", "净水器"), ("oven", "微蒸烤"),
    ("hood", "烟机"), ("gas", "燃气"), ("island", "导台"),
    ("curtain", "窗帘"), ("gateway", "网关"), ("weakbox", "弱电箱"),
    ("robot", "机器人"), ("waterbar", "水吧"), ("desk", "书桌"),
    ("bed", "床头"), ("tv", "电视"), ("ac", "空调"), ("ap", "AP"),
    ("kitchen", "厨房"), ("balcony", "阳台"), ("entry", "玄关"),
    ("foyer", "玄关"), ("corridor", "走廊"), ("dining", "餐厅"),
    ("living", "客厅"), ("master", "主卧"), ("child", "儿童房"),
    ("guest", "客房"), ("study", "书房"), ("parent", "书房"),
    ("mbath", "主卫"), ("gbath", "客卫"), ("garden", "入户花园"),
    ("sensor", "感应"), ("night", "夜灯"), ("panel", "面板"),
    ("outdoor", "外机"), ("indoor", "内机"), ("floor", "地漏"),
    ("sink", "水槽"), ("counter", "台面"), ("cabinet", "电器柜"),
    ("extra", "备用"), ("door", "门口"), ("bay", "飘窗"),
    ("appliance", "电器柜"), ("counter", "台面"),
]

# 分系统图只标关键点的中文名（v2 口径）；分区域图全点位中文标注。
KEY_POINT_IDS = {
    "panel_strong_entry_left", "panel_weak_entry_left", "water_entry",
    "water_heater", "gas_meter_kitchen", "drain_riser_master_bath",
    "drain_riser_guest_bath", "drain_riser_kitchen", "drain_riser_balcony",
    "outdoor_a2", "vrf_outdoor_a2", "indoor_living", "indoor_dining",
    "indoor_master", "indoor_parent", "indoor_study", "indoor_child",
}

# 区域划分：(区域名, 房间 id 列表)。每区出电 / 水与空调两张，避免密麻。
# (区域名, 房间 id, 本地 z 裁切范围或 None)；客餐厅纵深大，拆南北两张防密麻。
REGIONS = [
    ("厨房与生活阳台", ["kitchen", "balcony"], None),
    ("餐厅玄关与走廊", ["living_dining", "entry_garden", "main_corridor"], (1.8, 6.6)),
    ("客厅", ["living_dining", "main_corridor"], (6.0, 11.2)),
    ("主卧与主卫", ["master_bedroom", "master_bath"], None),
    ("儿童房与客卫", ["bedroom_nw", "guest_bath"], None),
    ("书房与客房", ["study", "bedroom_se"], None),
]

SYSTEM_SHEETS = [
    ("电气", ["strong_power", "weak_power"], ["E-POWER", "E-SWITCH", "E-LIGHT"]),
    ("给排水", ["water_supply", "drainage"], ["P-POINTS"]),
    ("空调与排烟燃气",
     ["refrigerant", "condensate", "supply_air", "return_air",
      "kitchen_exhaust", "gas", "flue"], ["M-HVAC"]),
]

TRUNK_KEYWORDS = ["主干", "干线", "主管", "干管", "总阀"]
NOTE_REJECT_WORDS = [
    "裁定", "迭代", "新增", "改挂", "改名", "退役", "冻结", "确认",
    "移至", "随迁", "加长", "南移", "北移", "东移", "西移", "上移",
    "下移", "取消", "删除", "补齐", "改为", "原位", "历史", "方案",
    "位置不动", "本点", "坐标", "高度", "机身", "不再", "随柜", "随盆",
    "关于", "对称", "中轴", "=", "为餐", "位置取", "中心", "锚点",
    "几何重标", "阶段",
    "需求", "西臂", "可以留", "成本", "同侧", "）", ")", "拆开",
]


def _strip_note_prefix(note: str) -> str:
    s = note.replace("**", "").strip()
    for _ in range(4):
        prev = s
        s = re.sub(r"^\d{4}-\d{2}-\d{2}\s*", "", s)
        s = re.sub(r"^[^：:]{0,70}(裁定|迭代|冻结|确认|退役|新增)[^：:]{0,70}[：:]\s*", "", s)
        s = re.sub(r"^\d{4}-\d{2}-\d{2}[^：:；。]{0,40}[：:；]\s*", "", s)
        s = re.sub(r"^DEC-[A-Za-z0-9-]+[^：:]{0,20}[：:]\s*", "", s)
        s = re.sub(r"^方案[A-Z]\s*", "", s)
        s = re.sub(r"^(历史旧位|状态依据|原注)[：:]\s*", "", s)
        if s == prev:
            break
    return s


def extract_point_name(point: dict, room_name: str) -> tuple[str, bool]:
    """从 note 首句提炼中文短名；返回 (名称, 是否回退生成)。"""
    note = _strip_note_prefix(str(point.get("note") or ""))
    head = re.split(r"[（(：:；。·\n]", note, maxsplit=1)[0].strip()
    head = re.split(r"改挂|改走|移至|随迁|改为|改名", head, maxsplit=1)[0].strip()
    head = head.split("，")[0].strip() if len(head) > 14 else head
    head = re.sub(r"取电区$", "插座", head)
    head = re.sub(r"^(不装|装|预留装)", "", head)
    head = re.sub(r"位$", "", head) if head.endswith("书桌位") else head
    english = len(re.findall(r"[A-Za-z]", head))
    if (3 <= len(head) <= 16 and english <= 2
            and not any(w in head for w in NOTE_REJECT_WORDS)
            and not head[0].isdigit()):
        type_label = TYPE_LABEL.get(str(point.get("type")), "")
        if type_label and type_label not in head and len(head) <= 8:
            head = head + type_label
        return head, False
    # 回退：房间名 + id 限定词 + 类型名
    pid = str(point.get("id", ""))
    qualifier = ""
    parts = pid.split("_")
    for token, zh in ID_LEXICON:
        if token in parts:
            qualifier = zh
            break
    if not qualifier:
        for token, zh in sorted(ID_LEXICON, key=lambda kv: -len(kv[0])):
            if token in pid:
                qualifier = zh
                break
    type_label = TYPE_LABEL.get(str(point.get("type")), "点位")
    name = f"{room_name}{qualifier}{type_label}" if qualifier not in room_name \
        else f"{room_name}{type_label}"
    return name, True


# 退役/不施工判据（2026-12-16 业主裁定：不进区域/分系统图，进待核附页
# 标不施工）。判据必须窄：note 里泛泛出现「退役/作废」多指旧位/旧路线
# （如 switch_master_bay 保留为预留面板、pump 旧 type 退役），误伤会把
# 要施工的点藏掉。故只认点位本体的明确表述，逐条核对原文后定版：
# - 「不接入一期、不施工」「本点退场、不施工」：点位本体退役
# - 「不装、只预留」+ reserve-only：预留位不装
RETIRED_PHRASES = (
    ("不接入一期、不施工", "退役·不接入一期"),
    ("本点退场、不施工", "退役·不施工"),
    ("不装、只预留", "只预留不装"),
)


def retired_reason(point: dict) -> str | None:
    """点位是否退役/不施工；是则返回附页标注原因，否则 None。"""
    note = str(point.get("note") or "")
    for phrase, reason in RETIRED_PHRASES:
        if phrase in note:
            if phrase == "不装、只预留" and "reserve-only" not in note:
                continue
            return reason
    return None


def is_pending_point(point: dict) -> bool:
    """保留施工但待核：status=pending（待选型/待厂家图/待量房/待裁定）。

    inferred 点位即使带 blocker 也是位置已定的参数待核（67 个），
    全标会把图面标密；只标 status=pending 的 24 个量级。
    """
    return point.get("status") == "pending" and retired_reason(point) is None


def short_route_name(route: dict) -> str:
    """路线中文短名：优先 config label 首句，沿用 v2 干线短名口径。"""
    label = _strip_note_prefix(str(route.get("label") or ""))
    head = re.split(r"[（(：:；。·\n，]", label, maxsplit=1)[0].strip()
    m = re.search(r"(主干|干线|主管|干管)", head)
    if m:
        head = head[: m.end()]
    for keyword, short in (("总阀", "进水总阀"), ("回水管", "回水管")):
        if keyword in label and len(head) > 14:
            return short
    if 2 <= len(head) <= 14 and not any(w in head for w in NOTE_REJECT_WORDS):
        return head
    if route.get("layer") == "weak_power":
        rid = str(route.get("id", ""))
        for token, zh in (("ap-master", "主卧AP弱电"), ("weak-ap", "走廊AP弱电"),
                          ("gateway", "网关弱电"), ("master", "主卧弱电"),
                          ("child", "儿童房弱电"), ("study", "书房弱电"),
                          ("parent", "书房弱电"), ("living-east", "客厅东墙弱电"),
                          ("living", "客厅弱电")):
            if token in rid:
                return zh
        return "弱电线"
    disc = DISCIPLINES.get(str(route.get("layer")), (None, "管线"))[1]
    return f"{disc}线"


def is_trunk(route: dict) -> bool:
    if route.get("layer") == "weak_power":
        return True
    text = f"{route.get('id', '')} {route.get('label', '')}"
    text = text.replace("自干线", "").replace("由干线", "").replace("经干线", "")
    if any(k in text for k in TRUNK_KEYWORDS):
        return True
    return route.get("layer") == "water_supply" and "回水管" in text


def discipline_of_layer(layer: str) -> str | None:
    m = re.match(r"^M-(?:CAND|ROUTE)-([A-Z]+)$", layer)
    return SUFFIX_TO_DISCIPLINE.get(m.group(1)) if m else None


def is_spine(route: dict) -> bool:
    """干线脊柱判定（分系统图粗线口径）。

    沿用 is_trunk 判定，但弱电除外——弱电 9 条是逐点 home-run
    （网口→弱电箱），没有脊柱。区域点位图零走线，不用本判定。
    """
    return is_trunk(route) and route.get("layer") != "weak_power"


def is_leader_line(prev, e) -> bool:
    """判定 DXF 标注引线（不是管线）。

    TextLayout.placeLabel（shared/dxf/project-dxf.ts）：文字被避让
    挪动过时，紧跟 TEXT 在同图层补一条引线，终点停在文字左沿外
    0.2 倍字高、左沿中点高处 (insert.x - 0.2h, insert.y + h/2)。
    路线/升降/支撑/穿墙孔文字的引线都在专业图层里，2026-12-16
    实测 480 条（专业层 LINE 总数 1130）——不剔除就会画成悬在
    房间中间、指向已丢弃文字位置的断头线（业主：「路线怎么还有
    这个问题？」）。真实管线段不会恰好紧跟 TEXT 且一端落在该公式
    点 2mm 内。
    """
    if prev is None or prev.dxftype() != "TEXT" or e.dxftype() != "LINE":
        return False
    if e.dxf.layer != prev.dxf.layer:
        return False
    h = prev.dxf.height
    tx = prev.dxf.insert.x - h * 0.2
    ty = prev.dxf.insert.y + h / 2
    return min(math.hypot(e.dxf.start.x - tx, e.dxf.start.y - ty),
               math.hypot(e.dxf.end.x - tx, e.dxf.end.y - ty)) < 2


def group_route_entities(ents, route_ids) -> dict[str, list]:
    """把 DXF 管线 LINE 按路线归属分组。

    DXF 导出（shared/dxf/project-dxf.ts emitMep）逐路线顺序写实体：
    路线几何线段 → 路线文字「<route.id> 规格 标高」。故路线文字之前
    缓冲的 LINE 属于该路线。升降符号/支撑站/穿墙孔是 CIRCLE+TEXT，
    不进分组（点位图不画升降符号，分系统图另行全画圈）；标注引线
    （is_leader_line）一律剔除——它不是管线，画出来就是悬空断头。
    2026-12-16 实测 181/181 路线可归属；DXF 若改导出顺序，
    本分组会错位——test 以真实 DXF 钉住归属覆盖率。
    """
    groups: dict[str, list] = {}
    buffer: list = []
    prev = None
    for e in ents:
        if discipline_of_layer(e.dxf.layer) is None:
            prev = e
            continue
        if e.dxftype() == "TEXT":
            token = e.dxf.text.split()[0] if e.dxf.text.split() else ""
            if token in route_ids:
                groups.setdefault(token, []).extend(buffer)
                buffer = []
        elif e.dxftype() == "LINE" and not is_leader_line(prev, e):
            buffer.append(e)
        prev = e
    return groups


# M-HVAC 设备点不在 electrical/plumbing config 里，区域归属按 id 映射
HVAC_POINT_ROOMS = {
    "indoor_living": "living_dining", "indoor_dining": "living_dining",
    "indoor_master": "master_bedroom", "indoor_parent": "study",
    "indoor_study": "bedroom_se", "indoor_child": "bedroom_nw",
    "outdoor_a2": "balcony", "vrf_outdoor_a2": "balcony",
}


def group_point_entities(ents, layers) -> list[dict]:
    """把点位 CIRCLE 与其 TEXT 配对。

    DXF 逐点顺序写：点位圈 →（引线）→ 点位文字「<id> 房间 类型
    H<高度>…」。文字位置经 TextLayout 错开、离圈心可达 1.8m，
    按最近圈猜归属会串点（2026-12-16 验收：标注没圈、圈没标注）；
    顺序配对才是导出实现（emitPoints/emitPlumbing）的真实结构。
    返回 [{layer, pid, x, y, text}]，x/y 为圈心。
    """
    pending: dict[str, tuple[float, float]] = {}
    grouped = []
    for e in ents:
        layer = e.dxf.layer
        if layer not in layers:
            continue
        if e.dxftype() == "CIRCLE":
            pending[layer] = (e.dxf.center.x, e.dxf.center.y)
        elif e.dxftype() == "TEXT" and layer in pending:
            x, y = pending.pop(layer)
            grouped.append({"layer": layer,
                            "pid": e.dxf.text.split()[0]
                            if e.dxf.text.split() else "",
                            "x": x, "y": y, "text": e.dxf.text})
    return grouped



# 专业 → 该专业点位所在 DXF 图层（尖刺修剪时判定线段端点是否接点位；
# 只认同专业点位，无关点位贴得再近也不能保住一条悬空支刺）
DISCIPLINE_POINT_LAYERS = {
    "strong_power": ("E-POWER", "E-SWITCH", "E-LIGHT"),
    "weak_power": ("E-POWER",),
    "water_supply": ("P-POINTS",),
    "drainage": ("P-POINTS",),
    "condensate": ("M-HVAC",),
    "refrigerant": ("M-HVAC",),
    "supply_air": ("M-HVAC",),
    "return_air": ("M-HVAC",),
    "kitchen_exhaust": ("M-HVAC",),
    "gas": ("P-POINTS",),
    "flue": ("P-POINTS", "M-HVAC"),
}

# 孤立短桩阈值（mm）：短于此且不接点位的线段不画
SHORT_STUB_MM = 250
# 线段端点距同专业点位圈心在此内视为接点位（mm）
POINT_TOUCH_MM = 120


def orthogonalize_segment(x0, y0, x1, y1):
    """斜段吸附为曼哈顿折线，返回折线点列（端点不变）。

    模型折线本应正交，但 face_jog/竖升投影段在 DXF 平面里带
    44~474mm 横向漂移，长段就成了肉眼可见的斜刺（2026-12-16
    业主指出区域2 客卫东侧斜线）。渲染层按主方向先行、次方向
    在末端补齐，图面不再出现斜线段；不改 config/DXF 几何真相。
    """
    if abs(x1 - x0) < 1 or abs(y1 - y0) < 1:
        return [(x0, y0), (x1, y1)]
    if abs(x1 - x0) >= abs(y1 - y0):
        corner = (x1, y0)
    else:
        corner = (x0, y1)
    return [(x0, y0), corner, (x1, y1)]


def _endpoint_key(disc, x, y):
    return (disc, round(x), round(y))


def clean_route_segments(segments, points_by_disc):
    """清理分系统图待画线段里的尖刺：重复共段 + 孤立短桩。

    segments: [{disc, coords:(x0,y0,x1,y1), ...}]
    points_by_disc: {disc: [(x,y), ...]} 同专业点位圈心。
    孤立短桩：长 <250mm、两端都不接点位、且至少一端是自由端
    （链内短连接段两端都有邻段，保留，免把干线剪断成悬空段）。
    只影响渲染，不改几何真相；区域点位图零走线，不走本函数。
    返回保留下来的 segments 子集（原顺序）。
    """
    def touches_point(seg, x, y):
        return any(math.hypot(x - px, y - py) <= POINT_TOUCH_MM
                   for px, py in points_by_disc.get(seg["disc"], ()))

    def degrees(segs):
        deg = Counter()
        for seg in segs:
            x0, y0, x1, y1 = seg["coords"]
            deg[_endpoint_key(seg["disc"], x0, y0)] += 1
            deg[_endpoint_key(seg["disc"], x1, y1)] += 1
        return deg

    # 去重：同一专业同坐标线段在 DXF 里重复出现（多路线共段），
    # 叠画会把那段压得比干线还黑，像突然冒出的粗刺；保留线宽
    # 最大的一份——共段里只要有一条是干线，图面就该是干线粗细，
    # 不能被先到的支线细线占位（2026-12-16 自由端清理时补）。
    by_key: dict = {}
    order = []
    for seg in segments:
        key = (seg["disc"], tuple(round(v) for v in seg["coords"]))
        if key not in by_key:
            by_key[key] = seg
            order.append(key)
        elif seg.get("lw", 0) > by_key[key].get("lw", 0):
            by_key[key] = seg
    segments = [by_key[key] for key in order]

    deg = degrees(segments)
    kept = []
    for seg in segments:
        x0, y0, x1, y1 = seg["coords"]
        length = math.hypot(x1 - x0, y1 - y0)
        free_end = (deg[_endpoint_key(seg["disc"], x0, y0)] == 1
                    or deg[_endpoint_key(seg["disc"], x1, y1)] == 1)
        if (length < SHORT_STUB_MM and free_end
                and not touches_point(seg, x0, y0)
                and not touches_point(seg, x1, y1)):
            continue
        kept.append(seg)
    return kept


# 自由端判定：端点距任何点位圈心/设备圈在此内视为有落点（mm）
FREE_END_TOUCH_MM = 150
# 端点落到其它线段（T 接）在此内视为有落点（mm）
FREE_END_SEG_TOUCH_MM = 30


def _seg_distance(px, py, coords):
    x0, y0, x1, y1 = coords
    dx, dy = x1 - x0, y1 - y0
    len2 = dx * dx + dy * dy
    t = 0 if len2 == 0 else max(
        0, min(1, ((px - x0) * dx + (py - y0) * dy) / len2))
    return math.hypot(px - (x0 + t * dx), py - (y0 + t * dy))


def free_end_nodes(segments, landing_points):
    """找出图面悬空的线头：度为 1 的端点且无落点。

    segments: [{disc, coords}]（已清理、待画的线段）
    landing_points: [(x, y), ...] 全部点位圈心/设备圈心。
    落点 = 距点位圈心 ≤150mm，或落在其它线段上（T 接，≤30mm）。
    返回 [(disc, x, y), ...]——调用方在这些位置补节点圆点
    （内联坐标串联节点/需求线端点本就无点位符号，圆点给交代；
    2026-12-16 引线剔除后三图合计只剩个位数此类真自由端）。
    """
    deg = Counter()
    ends = {}
    for i, seg in enumerate(segments):
        x0, y0, x1, y1 = seg["coords"]
        for x, y in ((x0, y0), (x1, y1)):
            key = _endpoint_key(seg["disc"], x, y)
            deg[key] += 1
            ends[key] = (i, seg["disc"], x, y)
    nodes = []
    for key, count in deg.items():
        if count != 1:
            continue
        i, disc, x, y = ends[key]
        if any(math.hypot(x - px, y - py) <= FREE_END_TOUCH_MM
               for px, py in landing_points):
            continue
        if any(j != i and _seg_distance(x, y, seg["coords"])
               <= FREE_END_SEG_TOUCH_MM
               for j, seg in enumerate(segments)):
            continue
        nodes.append((disc, x, y))
    return nodes



def load_yaml(path: Path):
    with open(path, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


CONFIG_FILES = (
    "config/layout/model-geometry.yaml",
    "config/electrical.yaml",
    "config/plumbing.yaml",
    "config/mep-hvac-coordination.yaml",
)


def read_configs(config_root: Path):
    """从 config_root 读四份 config；缺文件即报错点名（fail-closed）。

    跨分支渲染 DXF 时 config_root 应指向 DXF 所属分支的仓路径，
    否则中文名/路线名与 DXF 不是同一版模型。
    """
    missing = [f for f in CONFIG_FILES if not (config_root / f).is_file()]
    if missing:
        raise FileNotFoundError(
            f"--config-root {config_root} 缺少配置文件：{', '.join(missing)}"
            "（应指向 bontop-design-log 仓根目录）")
    geometry = load_yaml(config_root / CONFIG_FILES[0])
    point_lists = [load_yaml(config_root / f) or [] for f in CONFIG_FILES[1:3]]
    coordination = load_yaml(config_root / CONFIG_FILES[3])
    return geometry, point_lists, coordination


def parse_point_text(text: str) -> tuple[str, float | None, int | None]:
    """解析 DXF 点位文字：'<id> <房间> <type> H<高度> [x<位数>] ...'。

    高度/位数以 DXF 自带值为准（导出时与模型同源，单一真相）；
    无 H/x 的点位（如 M-HVAC 设备点）返回 None，回退 config。
    """
    tokens = text.split()
    pid = tokens[0] if tokens else ""
    height = count = None
    for token in tokens[1:]:
        m = re.fullmatch(r"H(\d+(?:\.\d+)?)", token)
        if m:
            height = float(m.group(1))
            continue
        m = re.fullmatch(r"x(\d+)", token)
        if m:
            count = int(m.group(1))
    return pid, height, count


def resolve_label_height_count(point: dict | None, text: str):
    """标注高度/位数：DXF 文字优先，config 回退。

    返回 (height, count, mismatch)；mismatch 表示 DXF 与 config 高度
    不一致（多半是跨分支渲染没传 --config-root），调用方计数告警。
    """
    _pid, dxf_height, dxf_count = parse_point_text(text)
    config_height = point.get("height") if point else None
    config_count = point.get("count") if point else None
    mismatch = (dxf_height is not None and config_height is not None
                and abs(dxf_height - float(config_height)) > 0.005)
    height = dxf_height if dxf_height is not None else config_height
    count = dxf_count if dxf_count is not None else config_count
    return height, count, mismatch


class BriefingData:
    def __init__(self, dxf_path: Path, config_root: Path = ROOT):
        self.config_root = config_root
        self.doc = ezdxf.readfile(str(dxf_path), encoding="utf-8")
        self.ents = list(self.doc.modelspace())
        geometry, point_lists, coordination = read_configs(config_root)
        self.vertices = {v["id"]: (v["x"], v["z"]) for v in geometry["vertices"]}
        self.rooms = {r["id"]: r for r in geometry["rooms"]}
        self.room_names = {rid: r.get("name", rid) for rid, r in self.rooms.items()}
        self.points: dict[str, dict] = {}
        self.fallback_names = 0
        # pid -> (config 高度, DXF 高度)，标注时 DXF 与 config 不一致的点位
        self.height_mismatches: dict[str, tuple] = {}
        for points in point_lists:
            for point in points:
                room_name = self.room_names.get(point.get("room"), "")
                name, fallback = extract_point_name(point, room_name)
                self.fallback_names += int(fallback)
                self.points[point["id"]] = {**point, "_zh_name": name}
        # 退役/不施工点位：区域/分系统图剔除，只进待核附页标不施工
        self.retired = {pid: retired_reason(p)
                        for pid, p in self.points.items()
                        if retired_reason(p) is not None}
        self.pending_ids = {pid for pid, p in self.points.items()
                            if is_pending_point(p)}
        self.routes = {r["id"]: r for r in coordination.get("routes", [])}
        self.route_lines = group_route_entities(self.ents, set(self.routes))
        # 同专业点位圈心（尖刺修剪判定线段端点是否接点位）
        grouped = group_point_entities(self.ents, list(POINT_STYLE))
        self.points_by_disc = {
            disc: [(g["x"], g["y"]) for g in grouped
                   if g["layer"] in layers]
            for disc, layers in DISCIPLINE_POINT_LAYERS.items()}
        # 自由端落点全集：点位圈 + junction/设备圈（M-CAND/M-ROUTE）
        # + 专业层升降/支撑圈——线头落在任一圈附近即有交代
        self.landing_points = [(g["x"], g["y"]) for g in grouped] + [
            (e.dxf.center.x, e.dxf.center.y) for e in self.ents
            if e.dxftype() == "CIRCLE" and (
                e.dxf.layer in ("M-CAND", "M-ROUTE")
                or discipline_of_layer(e.dxf.layer) is not None)]

    def region_bounds(self, room_ids: list[str], margin_mm: float = 700):
        xs, zs = [], []
        for rid in room_ids:
            for vid in self.rooms[rid].get("boundary", []):
                if vid in self.vertices:
                    x, z = self.vertices[vid]
                    xs.append(x * 1000)
                    zs.append(-z * 1000)  # DXF y = -local_z * 1000（toDxf 口径）
        return (min(xs) - margin_mm, max(xs) + margin_mm,
                min(zs) - margin_mm, max(zs) + margin_mm)

    def whole_bounds(self):
        xs, ys = [], []
        for e in self.ents:
            if e.dxftype() == "LINE" and e.dxf.layer.startswith("A-"):
                xs += [e.dxf.start.x, e.dxf.end.x]
                ys += [e.dxf.start.y, e.dxf.end.y]
        pad = 500
        return min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad


class LabelPlacer:
    """贪心标注避让：按候选偏移依次试，取第一个不与已放标注重叠的位置。"""

    def __init__(self, mm_per_pt: float, view=None):
        self.boxes: list[tuple[float, float, float, float]] = []
        self.mm_per_pt = mm_per_pt
        self.view = view

    def reserve(self, x, y, w, h):
        self.boxes.append((x, y, w, h))

    def place(self, ax, x, y, text, color, fontsize, bold=False):
        w = max(1, len(text)) * fontsize * self.mm_per_pt * 1.18
        h = fontsize * self.mm_per_pt * 1.45
        offsets = []
        for gap in (130, 420, 760):
            offsets += [(gap, gap), (gap, -h - gap), (-w - gap, gap),
                        (-w - gap, -h - gap), (gap, -h / 2),
                        (-w - gap, -h / 2), (-w / 2, gap),
                        (-w / 2, -h - gap)]
        best = None
        for dx, dy in offsets:
            bx, by = x + dx, y + dy
            if self.view is not None:
                vx0, vx1, vy0, vy1 = self.view
                bx = min(max(bx, vx0 + 60), vx1 - w - 60)
                by = min(max(by, vy0 + 60), vy1 - h - 60)
            overlap = sum(
                1 for (ox, oy, ow, oh) in self.boxes
                if bx < ox + ow and bx + w > ox and by < oy + oh and by + h > oy)
            if overlap == 0:
                best = (bx, by)
                break
            if best is None or overlap < best[2]:
                best = (bx, by, overlap)
        bx, by = best[0], best[1]
        # 引线走曼哈顿折线（先横后竖），斜引线也是图面尖刺来源之一
        tx, ty = bx + (w if bx < x else 0), by + h / 2
        ax.plot([x, tx, tx], [y, y, ty],
                color=color, lw=0.4, alpha=0.35)
        ax.text(bx, by, text, fontproperties=FONT_B if bold else FONT,
                fontsize=fontsize, color=color, va="bottom", ha="left",
                zorder=30)
        self.boxes.append((bx, by, w, h))


def _in_bounds(x, y, bounds, pad=0):
    x0, x1, y0, y1 = bounds
    return x0 - pad <= x <= x1 + pad and y0 - pad <= y <= y1 + pad


def _seg_intersects_bounds(s, e, bounds):
    return _in_bounds(s.x, s.y, bounds, 300) or _in_bounds(e.x, e.y, bounds, 300)


class Sheet:
    def __init__(self, data: BriefingData, title: str, subtitle: str,
                 bounds, version_label: str):
        self.data = data
        self.title = title
        self.bounds = bounds
        self.version_label = version_label
        self.fig = plt.figure(figsize=(16.54, 11.69), dpi=220)  # A3 横向
        self.ax = self.fig.add_axes([0.012, 0.17, 0.976, 0.755])
        x0, x1, y0, y1 = bounds
        # 等比补齐图幅，避免裁切窗长宽比拉伸几何
        view_w, view_h = x1 - x0, y1 - y0
        target = (16.54 * 0.976) / (11.69 * 0.755)
        if view_w / view_h < target:
            grow = (view_h * target - view_w) / 2
            x0, x1 = x0 - grow, x1 + grow
        else:
            grow = (view_w / target - view_h) / 2
            y0, y1 = y0 - grow, y1 + grow
        self.view = (x0, x1, y0, y1)
        self.ax.set_xlim(x0, x1)
        self.ax.set_ylim(y0, y1)
        self.ax.set_aspect("equal")
        self.ax.axis("off")
        mm_per_pt = (x1 - x0) / (16.54 * 0.976 * 72)
        self.placer = LabelPlacer(mm_per_pt, view=self.view)
        self.scale_denominator = max(1, round((x1 - x0) / (16.54 * 0.976 * 25.4)))
        self._header(subtitle)

    def _header(self, subtitle):
        self.fig.text(0.012, 0.962, f"邦泰璟和 701 · 水电交底图 · {self.title}",
                      fontproperties=FONT_B, fontsize=19)
        self.fig.text(0.012, 0.932, subtitle, fontproperties=FONT,
                      fontsize=10.5, color="#333333")
        self.fig.text(0.988, 0.962, "北 ↑", fontproperties=FONT_B,
                      fontsize=15, ha="right")
        self.fig.text(0.988, 0.932, self.version_label, fontproperties=FONT,
                      fontsize=10, ha="right", color="#333333")
        # 候选线横幅
        self.fig.patches.append(Rectangle(
            (0.012, 0.895), 0.976, 0.026, facecolor="#FFF3E0",
            edgecolor="#EF6C00", transform=self.fig.transFigure, clip_on=False))
        self.fig.text(0.02, 0.901,
                      "⚠ 全部管线为候选线（M-CAND）· 非施工放线依据 · "
                      "点位施工前现场复尺",
                      fontproperties=FONT_B, fontsize=11, color="#B71C1C")

    def footer(self, legend_items, note,
               scale_note="干线带中文名、支线不逐条标名"):
        x = 0.012
        for color, name, dashed in legend_items:
            self.fig.lines.append(Line2D(
                [x, x + 0.026], [0.125, 0.125], color=color, lw=2.6,
                linestyle=(0, (4, 2)) if dashed else "-",
                transform=self.fig.transFigure, clip_on=False))
            self.fig.text(x + 0.03, 0.118, name, fontproperties=FONT, fontsize=9.5)
            x += 0.03 + 0.0105 * len(name) + 0.016
            if x > 0.9:
                break
        self.fig.text(0.012, 0.082, note, fontproperties=FONT, fontsize=9.5,
                      color="#333333", wrap=True)
        self.fig.text(0.012, 0.045,
                      f"图幅约 1:{self.scale_denominator}（A3）· 北朝上 · "
                      f"{scale_note} · 高度为完成面标高",
                      fontproperties=FONT, fontsize=9.5, color="#333333")
        # 比例尺：1m
        mm_per_m = 1000 / (self.view[1] - self.view[0]) * 0.976
        self.fig.lines.append(Line2D(
            [0.012, 0.012 + mm_per_m], [0.02, 0.02], color="black", lw=3,
            transform=self.fig.transFigure, clip_on=False))
        self.fig.text(0.012, 0.026, "0        1m", fontproperties=FONT, fontsize=9)

    def draw_base(self, faint=False, furniture=True, quiet_walls=False):
        ax = self.ax
        for e in self.data.ents:
            layer, kind = e.dxf.layer, e.dxftype()
            if kind == "SOLID" and layer == "A-WALL-SHEAR":
                pts = [(e.dxf.vtx0.x, e.dxf.vtx0.y), (e.dxf.vtx1.x, e.dxf.vtx1.y),
                       (e.dxf.vtx2.x, e.dxf.vtx2.y), (e.dxf.vtx3.x, e.dxf.vtx3.y)]
                if any(_in_bounds(x, y, self.view, 300) for x, y in pts):
                    ax.add_patch(MplPolygon(pts, closed=True,
                                            facecolor="#BDBDBD", edgecolor="none"))
                continue
            if kind == "ARC" and layer == "A-DOOR":
                c, r = e.dxf.center, e.dxf.radius
                if _in_bounds(c.x, c.y, self.view, r):
                    th = [math.radians(a) for a in
                          range(int(e.dxf.start_angle), int(e.dxf.end_angle) + 1, 4)]
                    if e.dxf.end_angle < e.dxf.start_angle:
                        th = [math.radians(a % 360) for a in
                              range(int(e.dxf.start_angle),
                                    int(e.dxf.end_angle) + 361, 4)]
                    ax.plot([c.x + r * math.cos(t) for t in th],
                            [c.y + r * math.sin(t) for t in th],
                            color="#9E9E9E", lw=0.7)
                continue
            if kind != "LINE":
                continue
            s, en = e.dxf.start, e.dxf.end
            if not _seg_intersects_bounds(s, en, self.view):
                continue
            if furniture is False and layer in ("A-FURN", "C-CEIL"):
                continue
            if furniture == "faint" and layer == "C-CEIL":
                continue
            style = {
                "A-ROOM": ("#9E9E9E", 0.6, "-"),
                "A-WALL": ("#212121", 1.7, "-"),
                "A-WALL-SHEAR": ("#212121", 1.7, "-"),
                "A-WALL-DEMO": ("#C1272D", 1.2, (0, (5, 3))),
                "A-WALL-INFILL": ("#EF6C00", 1.0, (0, (4, 3))),
                "A-OPENING": ("#424242", 0.9, "-"),
                "A-GLAZING": ("#2F6FB2", 1.1, "-"),
                "A-DOOR": ("#424242", 0.9, "-"),
                "A-FURN": ("#D7D7D7", 0.5, "-"),
                "C-CEIL": ("#BBDEFB", 0.7, (0, (6, 4))),
            }.get(layer)
            if style:
                color, lw, ls = style
                if quiet_walls and layer in ("A-WALL-DEMO", "A-WALL-INFILL"):
                    color, lw = "#CCCCCC", 0.7
                if furniture == "faint" and layer == "A-FURN":
                    color, lw = "#E6E6E6", 0.4
                ax.plot([s.x, en.x], [s.y, en.y],
                        color="#BDBDBD" if faint else color, lw=lw, linestyle=ls,
                        solid_capstyle="round", zorder=2)
        # 房间名（DXF A-ROOM 中文名），预留避让盒
        for e in self.data.ents:
            if e.dxf.layer == "A-ROOM" and e.dxftype() == "TEXT":
                text = e.dxf.text.strip()
                if not text or text.startswith("R"):
                    continue
                ins = e.dxf.insert
                if _in_bounds(ins.x, ins.y, self.view):
                    self.ax.text(ins.x, ins.y, text, fontproperties=FONT_B,
                                 fontsize=12, color="#616161", zorder=3)
                    self.placer.reserve(ins.x, ins.y, len(text) * 260, 420)

    def draw_routes(self, disciplines, room_ids=None, style="full"):
        """画指定专业管线。

        style="points"（区域点位图，默认口径）：零走线，直接返回
        ——点位图只核点位，走线只出现在分系统图（2026-12-16
        业主定版）。
        style="full"：全路线，干线粗、支线细淡（分系统图与
        --style full 的区域图）；room_ids 非空时只画与区域裁切窗
        相交的线段。
        线段归属靠 group_route_entities 的 DXF 实体顺序分组。
        """
        if style == "points":
            return Counter()
        drawn = Counter()
        drawn_segments: dict[str, list] = {}
        # 先收集本图全部待画线段，统一清理尖刺（孤立短桩/重复叠画）
        # 后再画，斜段正交化——逐段直画会把竖升投影斜段和短桩原样
        # 带上图面（2026-12-16 业主：「还是有突然出来的尖刺」）。
        pending = []
        for route_id, lines in self.data.route_lines.items():
            route = self.data.routes[route_id]
            disc = route.get("layer")
            if disc not in disciplines:
                continue
            spine = is_spine(route)
            # v2 视觉语言：实线 + 粗细分级。候选身份由横幅/图注声明，
            # 不用虚线（全图虚线是 2026-12-16 密麻感来源之一）。
            # 分系统图弱电按 v2 作粗线（home-run 汇聚干线观感）。
            trunk_visual = spine or is_trunk(route)
            if spine:
                lw, alpha = 2.6, 0.95
            elif trunk_visual:
                # 弱电 home-run：9 条全判干线会绿线满图与强电抢
                # 图面（2026-12-16 业主指分系统图），整体降一档——
                # 比支线粗、明显细于强电干线，中文名保留
                lw, alpha = 1.1, 0.8
            else:
                lw, alpha = 0.6, 0.55
            for e in lines:
                s, en = e.dxf.start, e.dxf.end
                if room_ids is not None and not _seg_intersects_bounds(
                        s, en, self.bounds):
                    continue
                if not _seg_intersects_bounds(s, en, self.view):
                    continue
                coords = (s.x, s.y, en.x, en.y)
                pending.append({
                    "route_id": route_id, "disc": disc, "coords": coords,
                    "lw": lw, "alpha": alpha, "trunk_visual": trunk_visual,
                })
        pending = clean_route_segments(pending, self.data.points_by_disc)
        for seg in pending:
            disc = seg["disc"]
            color = DISCIPLINES[disc][0]
            # 斜段正交化：图面管线一律横平竖直（墙体斜墙除外）
            pts = orthogonalize_segment(*seg["coords"])
            self.ax.plot([p[0] for p in pts], [p[1] for p in pts],
                         color=color, lw=seg["lw"], alpha=seg["alpha"],
                         solid_capstyle="round", solid_joinstyle="round",
                         zorder=6)
            drawn[disc] += 1
            if seg["trunk_visual"]:
                drawn_segments.setdefault(seg["route_id"], []).append(
                    seg["coords"])
        # 自由端节点圆点：内联坐标串联节点/需求线端点无点位符号，
        # 补实心圆点给线头落点，不许悬空结束（2026-12-16 业主：
        # 「路线怎么还有这个问题？」）。区域裁切图（room_ids 非空）
        # 断头多为裁切边界，不补点免误导。
        if room_ids is None:
            for disc, x, y in free_end_nodes(pending,
                                             self.data.landing_points):
                if _in_bounds(x, y, self.view):
                    self.ax.add_patch(Circle(
                        (x, y), 55, fill=True,
                        facecolor=DISCIPLINES[disc][0],
                        edgecolor="white", lw=0.8, zorder=9))
        # 升降符号圈
        if style == "full":
            for e in self.data.ents:
                disc = discipline_of_layer(e.dxf.layer)
                if disc not in disciplines or e.dxftype() != "CIRCLE":
                    continue
                c = e.dxf.center
                if room_ids is not None and not _in_bounds(
                        c.x, c.y, self.bounds, 300):
                    continue
                if _in_bounds(c.x, c.y, self.view):
                    self.ax.add_patch(Circle(
                        (c.x, c.y), min(e.dxf.radius, 90), fill=False,
                        edgecolor=DISCIPLINES[disc][0], lw=0.7, alpha=0.6,
                        zorder=7))
        # 干线中文名：只标本图实际画出的脊柱（裁切后无段的不标，
        # 免引线指空），锚点取最长已画段中点
        seen_names = set()
        for route_id, segments in drawn_segments.items():
            route = self.data.routes[route_id]
            name = short_route_name(route)
            if name in seen_names:
                continue
            seen_names.add(name)
            x0, y0, x1, y1 = max(
                segments,
                key=lambda seg: (seg[2] - seg[0]) ** 2 + (seg[3] - seg[1]) ** 2)
            self.placer.place(self.ax, (x0 + x1) / 2, (y0 + y1) / 2, name,
                              DISCIPLINES[route["layer"]][0], 8.5, bold=True)
        return drawn

    def draw_points(self, layers, room_ids=None, label_all=False,
                    point_radius=48, fontsize=8):
        """画点位圈+中文标注；圈与标注靠 group_point_entities 一一配对。

        区域图按圈心是否落在本区 bounds（+250mm 容差）与点位 room
        双重过滤；分系统图只标关键点但圈全画。
        """
        labelled = 0
        for item in group_point_entities(self.data.ents, layers):
            pid, x, y = item["pid"], item["x"], item["y"]
            if not _in_bounds(x, y, self.view):
                continue
            if pid in self.data.retired:
                continue
            point = self.data.points.get(pid)
            room = (point.get("room") if point is not None
                    else HVAC_POINT_ROOMS.get(pid))
            if room_ids is not None:
                if room not in room_ids:
                    continue
                if not _in_bounds(x, y, self.bounds, 250):
                    continue
            color = POINT_STYLE[item["layer"]][0]
            radius = min(point_radius,
                         max(40, (self.view[1] - self.view[0]) * 0.0042))
            pending = pid in self.data.pending_ids
            self.ax.add_patch(Circle(
                (x, y), radius, fill=True, facecolor="white",
                edgecolor=color, lw=1.7, zorder=10,
                linestyle=(0, (3, 2)) if pending else "solid"))
            if not label_all and pid not in KEY_POINT_IDS:
                continue
            name = point["_zh_name"] if point is not None \
                else _hvac_point_name(pid)
            # 高度/位数以 DXF 点位文字为准，config 仅回退；
            # 不一致多半是跨分支没传 --config-root，记录后统一告警。
            height, count, mismatch = resolve_label_height_count(
                point, item["text"])
            if mismatch:
                self.data.height_mismatches[pid] = (
                    point.get("height"),
                    parse_point_text(item["text"])[1])
            text = name
            if height is not None:
                text += f" 高{height:g}m"
            if count and int(count) > 1:
                text += f" ×{int(count)}位"
            if pending:
                text += " 待核"
            self.placer.place(self.ax, x, y, text, color, fontsize)
            labelled += 1
        return labelled


def _hvac_point_name(pid: str) -> str:
    for token, zh in [("indoor_living", "客厅内机"), ("indoor_dining", "餐厅内机"),
                      ("indoor_master", "主卧内机"), ("indoor_parent", "书房内机"),
                      ("indoor_study", "客房内机"), ("indoor_child", "儿童房内机"),
                      ("outdoor", "外机"), ("power", "空调电源")]:
        if token in pid:
            return zh
    return "空调设备"


def _pending_name(pid: str) -> str:
    parts = []
    for token, zh in [("condensate", "冷凝水"), ("supply", "送风"),
                      ("return", "回风"), ("access", "检修口"),
                      ("branch", "分支点"), ("bend", "弯头点"),
                      ("outlet", "排放口"), ("discharge", "排放点"),
                      ("deco", "装饰风口"), ("corridor", "走廊"),
                      ("living", "客厅"), ("dining", "餐厅"),
                      ("master", "主卧"), ("study", "书房"),
                      ("parent", "书房"), ("child", "儿童房"),
                      ("platform", "平台"), ("candidate", "")]:
        if token in pid and zh and zh not in parts:
            parts.append(zh)
    return "".join(parts) + "待核" if parts else "待核点"




def build_sheets(data: BriefingData, mode: str, version_label: str,
                 style: str = "points"):
    sheets = []  # (文件名, Sheet)
    whole = data.whole_bounds()
    points_style = style == "points"
    if mode in ("region", "all"):
        for idx, (region_name, room_ids, z_clip) in enumerate(REGIONS, start=1):
            bounds = data.region_bounds(room_ids, margin_mm=450)
            if z_clip is not None:
                x0, x1, y0, y1 = bounds
                bounds = (x0, x1, max(y0, -z_clip[1] * 1000),
                          min(y1, -z_clip[0] * 1000))
            # 电图
            if points_style:
                title = f"区域{idx} {region_name} · 电点位图"
                subtitle = ("交底核对主图：只核点位——插座开关灯位中文名"
                            "+高度+位数（环色分专业），零走线；"
                            "走线见分系统图")
            else:
                title = f"区域{idx} {region_name} · 电"
                subtitle = "强电/弱电走线（候选线）+ 插座开关灯位中文名与高度"
            sheet = Sheet(data, title, subtitle, bounds, version_label)
            sheet.draw_base(furniture="faint" if points_style else True,
                            quiet_walls=points_style)
            sheet.draw_routes(["strong_power", "weak_power"], room_ids,
                              style=style)
            n = sheet.draw_points(["E-POWER", "E-SWITCH", "E-LIGHT"],
                                  room_ids, label_all=True,
                                  point_radius=68 if points_style else 48,
                                  fontsize=8.5 if points_style else 8)
            if points_style:
                legend = ([(POINT_STYLE[l][0], POINT_STYLE[l][1], False)
                             for l in ("E-POWER", "E-SWITCH", "E-LIGHT")]
                          + [("#757575", "待核点位（虚线圈）", True),
                             ("#212121", "墙体", False),
                             ("#2F6FB2", "玻璃幕墙", False)])
                note = (f"本区标注点位 {n} 个。纯点位图，零走线；低位线"
                        "走地面、高位与空调供电走顶，支线走法现场交底"
                        "定，端到端走线总览见分系统·电气图。")
                scale_note = "点位图：零走线，走线见分系统图"
            else:
                legend = ([(DISCIPLINES[d][0], DISCIPLINES[d][1], False)
                           for d in ("strong_power", "weak_power")]
                          + [(POINT_STYLE[l][0], POINT_STYLE[l][1], False)
                             for l in ("E-POWER", "E-SWITCH", "E-LIGHT")]
                          + [("#757575", "待核点位（虚线圈）", True),
                             ("#212121", "墙体", False),
                             ("#2F6FB2", "玻璃幕墙", False)])
                note = (f"本区标注点位 {n} 个。低位线走地面、高位与空调"
                        "供电走顶，以现场交底放线为准；跨区干线在本图"
                        "裁切窗内连续显示。")
                scale_note = "干线带中文名、支线不逐条标名"
            sheet.footer(legend, note, scale_note=scale_note)
            sheets.append((f"区域{idx}-{region_name}-电.png", sheet))
            # 水与空调图
            discs = ["water_supply", "drainage", "refrigerant", "condensate",
                     "supply_air", "return_air", "kitchen_exhaust", "gas", "flue"]
            if points_style:
                title = f"区域{idx} {region_name} · 水与空调点位图"
                subtitle = ("交底核对主图：只核点位——水点与空调设备"
                            "中文名+高度，零走线；走线见分系统图")
            else:
                title = f"区域{idx} {region_name} · 水与空调"
                subtitle = ("给排水/冷媒/冷凝/送回风/排烟燃气（候选线）"
                            "+ 水点与空调设备")
            sheet = Sheet(data, title, subtitle, bounds, version_label)
            sheet.draw_base(furniture="faint" if points_style else True,
                            quiet_walls=points_style)
            sheet.draw_routes(discs, room_ids, style=style)
            n = sheet.draw_points(["P-POINTS", "M-HVAC"], room_ids,
                                  label_all=True,
                                  point_radius=68 if points_style else 48,
                                  fontsize=8.5 if points_style else 8)
            if points_style:
                legend = ([(POINT_STYLE[l][0], POINT_STYLE[l][1], False)
                             for l in ("P-POINTS", "M-HVAC")]
                          + [("#757575", "待核点位（虚线圈）", True),
                             ("#212121", "墙体", False)])
                note = (f"本区标注点位 {n} 个。纯点位图，零走线；水点多"
                        "为抽象点（禁开槽，待 SKU 与量房定位），排水"
                        "坡度与立管位置现场复核，端到端走线总览见"
                        "分系统·给排水/空调图。")
                scale_note = "点位图：零走线，走线见分系统图"
            else:
                legend = ([(DISCIPLINES[d][0], DISCIPLINES[d][1], False)
                           for d in discs]
                          + [(POINT_STYLE[l][0], POINT_STYLE[l][1], False)
                             for l in ("P-POINTS", "M-HVAC")])
                note = (f"本区标注点位 {n} 个。水点多为抽象点（禁开槽，"
                        "待 SKU 与量房定位）；排水坡度与立管位置现场复核。")
                scale_note = "干线带中文名、支线不逐条标名"
            sheet.footer(legend, note, scale_note=scale_note)
            sheets.append((f"区域{idx}-{region_name}-水与空调.png", sheet))
    if mode in ("system", "all"):
        for name, discs, layers in SYSTEM_SHEETS:
            sheet = Sheet(data, f"分系统 · {name}",
                          "走线总览（端到端全路线）：干线粗实线+中文名、支线细实线不标注；"
                          "逐点位中文名与高度见分区域点位图",
                          whole, version_label)
            sheet.draw_base()
            sheet.draw_routes(discs, style="full")
            n = sheet.draw_points(layers, label_all=False)
            sheet.footer(
                [(DISCIPLINES[d][0], DISCIPLINES[d][1], False) for d in discs]
                + [(POINT_STYLE[l][0], POINT_STYLE[l][1], False) for l in layers],
                f"关键点标注 {n} 个；支线细实线不逐条标名，完整点位见"
                "分区域点位图与 DXF。实心圆点=串联/需求节点（无点位"
                "符号的线头落点）。")
            sheets.append((f"分系统-{name}.png", sheet))
        # 待核附页
        sheet = Sheet(data, "待核附页",
                      "候选设备点（锚点/端子/检修口）——不进主图，交底逐项确认",
                      whole, version_label)
        sheet.draw_base(faint=True)
        names = []
        for e in data.ents:
            if e.dxf.layer == "M-CAND" and e.dxftype() == "CIRCLE":
                c = e.dxf.center
                sheet.ax.add_patch(Circle((c.x, c.y), 130, fill=False,
                                          edgecolor="#757575", lw=1.1,
                                          linestyle=(0, (3, 3)), zorder=8))
            elif e.dxf.layer == "M-CAND" and e.dxftype() == "TEXT":
                pid = e.dxf.text.split()[0]
                ins = e.dxf.insert
                name = _pending_name(pid)
                names.append(name)
                sheet.placer.place(sheet.ax, ins.x, ins.y, name, "#616161", 7.5)
        # 退役/不施工点位：灰圈打叉 + 中文名/高度/原因，勿开槽
        retired_drawn = 0
        for item in group_point_entities(data.ents, list(POINT_STYLE)):
            pid = item["pid"]
            if pid not in data.retired:
                continue
            x, y = item["x"], item["y"]
            point = data.points[pid]
            sheet.ax.add_patch(Circle((x, y), 110, fill=False,
                                      edgecolor="#9E9E9E", lw=1.2,
                                      linestyle=(0, (3, 3)), zorder=8))
            sheet.ax.plot([x - 80, x + 80], [y - 80, y + 80],
                          color="#9E9E9E", lw=1.2, zorder=8)
            sheet.ax.plot([x - 80, x + 80], [y + 80, y - 80],
                          color="#9E9E9E", lw=1.2, zorder=8)
            height, _count, _mm = resolve_label_height_count(
                point, item["text"])
            label = point["_zh_name"]
            if height is not None:
                label += f" 高{height:g}m"
            label += f"（{data.retired[pid]}·不施工）"
            sheet.placer.place(sheet.ax, x, y, label, "#616161", 8)
            retired_drawn += 1
        sheet.footer([("#757575", "待核设备点（虚线圈）", True),
                      ("#9E9E9E", "退役/不施工点位（灰圈打叉）", True),
                      ("#BDBDBD", "墙体/房间（淡显）", False)],
                     f"待核设备点共 {len(names)} 个：空调厂家图、立管实测、"
                     "检修口定位确认后才能转施工依据。"
                     f"退役/不施工点位 {retired_drawn} 个（灰圈打叉）："
                     "以下点位不施工，勿开槽，已从区域/分系统图剔除。")
        sheets.append(("待核附页.png", sheet))
    return sheets


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="水电交底图渲染（DXF 薄渲染）")
    parser.add_argument("--dxf", required=True, help="施工 DXF 路径")
    parser.add_argument("--out", required=True, help="输出目录")
    parser.add_argument("--mode", choices=["system", "region", "all"],
                        default="all")
    parser.add_argument("--style", choices=["points", "full"],
                        default="points",
                        help="区域图口径：points=纯点位图（默认，零走线，"
                             "走线见分系统图）；full=旧全线区域图")
    parser.add_argument("--config-root", default=str(ROOT),
                        help="点位中文名/路线名所读 config 的仓根目录"
                             "（默认当前仓；跨分支渲染 --dxf 时指向"
                             " DXF 所属分支的仓路径）")
    parser.add_argument("--version-label", default="",
                        help="图面版本注记（如 commit 短 hash + 日期）")
    args = parser.parse_args(argv)
    dxf_path = Path(args.dxf)
    if not dxf_path.is_file():
        print(f"ERROR DXF 不存在：{dxf_path}", file=sys.stderr)
        return 2
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        data = BriefingData(dxf_path, Path(args.config_root).expanduser())
    except Exception as exc:  # 配置/DXF 读取失败要说清
        print(f"ERROR 读取 DXF/配置失败：{exc}", file=sys.stderr)
        return 2
    print(f"config 来源 -> {data.config_root}")
    sheets = build_sheets(data, args.mode, args.version_label,
                          style=args.style)
    pdf_path = out_dir / "水电交底图.pdf"
    with PdfPages(pdf_path) as pdf:
        for filename, sheet in sheets:
            png_path = out_dir / filename
            sheet.fig.savefig(png_path)
            pdf.savefig(sheet.fig)
            plt.close(sheet.fig)
            print(f"图 -> {png_path}")
    print(f"PDF -> {pdf_path}（{len(sheets)} 页）")
    print(f"点位中文名回退生成 {data.fallback_names} 个"
          f"（共 {len(data.points)} 个配置点位，其余由 note 首句提炼）")
    if data.height_mismatches:
        examples = "；".join(
            f"{pid} config 高{cfg:g}m ≠ DXF 高{dxf:g}m（图面按 DXF）"
            for pid, (cfg, dxf) in list(data.height_mismatches.items())[:5])
        print(f"WARNING {len(data.height_mismatches)} 个点位高度与 "
              f"{data.config_root} 的 config 不一致：{examples}。"
              "中文名/路线名可能也不是同一版模型，跨分支渲染请用 "
              "--config-root 指向 DXF 所属分支的仓路径后重跑。",
              file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
