#!/usr/bin/env python3
"""水电交底图薄渲染器：施工 DXF → 分区域 / 分系统中文交底图（PNG + PDF）。

入口命令：npm run export:mep-briefing（封装见 export-mep-briefing.ts）。
本脚本也可单独跑：python3 render_mep_briefing.py --dxf <dxf> --out <dir>
[--mode system|region|all] [--style points|full] [--no-construction] [--config-root <repo>] [--version-label <text>]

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
入仓移植+扩展）：一系统一张、干线粗+中文短名、支线细不标注、待核章；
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

图例与线宽（2026-12-16 业主看图：「图上怎么没有说明」「细线十分
不够明显」）：每张区域点位图/分系统图页脚加图例框（粗实线=干线、
细实线=支线、虚线圈=待核点位、圈色=专业、标注格式），图例在图面
外页脚区不遮图；支线由 0.6pt/alpha0.55 加粗加深到 1.25pt/0.92、
干线 3.2pt、专业色提高饱和度，A3 缩 A4 仍可辨。虚线只留待核语义，
管线一律实线、候选身份靠横幅+图例声明。

家具尺寸（2026-12-17 业主：「家具尺寸能不能一起弄上去，不然水电
交底设计有出入，我也不是都知道尺寸」）：区域点位图家具外廓由极淡
升为可辨灰线，大件/固定家具（柜体/床/沙发/餐桌/台盆/电器等，椅凳
与软装小件不标防密麻）在外廓中心标中文名 + 长×深 mm，尺寸取 DXF
A-FURN 外框包络（与模型同源，不另算摆位）；对照表与表格章加分区域
家具尺寸表（平面范围 x/z + 外廓周边关联点位），交底时点位与家具
边沿相对关系一眼可核。分系统全屋图不标家具尺寸（密麻），看区域图。

自由端清理（2026-12-16 业主指分系统电气图：「路线怎么还有这个
问题？」）：DXF 标注引线与管线同图层（TextLayout.placeLabel 挪过的
文字补引线，路线/升降/支撑文字皆然），实测 480/1130 条专业层 LINE
是引线而非管线——渲染器照单全画，线头悬在房间中间指向已被丢弃的
DXF 文字位置，看起来像线走到一半断掉。分组时按引线实体特征剔除
（紧跟 TEXT、一端落在文字左沿中点公式处）；剔除后真实自由端只剩
内联坐标串联节点等个位数，补节点圆点给落点，图面每条线两端有交代。

标注引线（2026-12-19 引线悬空修复）：LabelPlacer 旧估宽把数字/字母
也按全角算再乘 1.18，文本框膨胀约 1.5 倍，左置标注的引线端点落在
虚构框边、离真实文字悬空。现文本尺寸走 matplotlib 真实测量
（get_window_extent，失败时东亚宽度加权兜底：全角 1em、半角
0.55em、无膨胀系数），引线端点锚真实包围盒朝点位一侧的边中点并
自检（端点距包围盒 >2mm 直接报错）；引线一律中性灰细点线与管线
实线分开，图例明示「灰细线＝标注引线，非管线」；贴身标注（点位
距文本包围盒 <300mm）不画引线。区域点位图仍零走线——引线只是
标注指向，不是管线。

同墙面关系（2026-12-19 业主问厨房西南角同一垂直面怎么表达，
同日裁定「不要错开」）：插座沿位南移与开关同在矮柜几何中心垂线（开关
进门位不动）。表达口径：对照表两行互注「同西墙东脸（同一垂直
面），同在矮柜几何中心垂线」+ 区域1电点位图平面空白处并入西墙东脸
正立面小图（开关实线在矮柜台面上方、插座虚线在柜后墙面、
灰色点划中心线标同垂线，非走线）；平面图两点之间不连线，避免
冒充走线。互注编号与对齐校验由 config 点位 along 派生、同墙同脸
且 along 不等即报错，不写死。
"""
from __future__ import annotations

import argparse
import math
import re
import sys
import unicodedata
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
from matplotlib.patches import Circle, Ellipse, Polygon as MplPolygon, Rectangle  # noqa: E402
from matplotlib.text import Text as MplText  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]  # scripts/render/briefing/ → 仓根

FONT = FontProperties(fname="/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
FONT_B = FontProperties(fname="/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")

# 专业键 → (颜色, 中文名, DXF 子图层后缀)
DISCIPLINES = {
    "strong_power": ("#D32F2F", "强电", "E"),
    "weak_power": ("#1B8A2A", "弱电", "W"),
    "water_supply": ("#0D47C8", "给水", "S"),
    "drainage": ("#7A3E10", "排水", "D"),
    "condensate": ("#007A87", "冷凝水", "C"),
    "refrigerant": ("#8E24AA", "冷媒", "R"),
    "supply_air": ("#00796B", "送风", "SA"),
    "return_air": ("#7A7A00", "回风", "RA"),
    "kitchen_exhaust": ("#E65100", "排油烟", "EX"),
    "gas": ("#C2185B", "燃气", "G"),
    "flue": ("#455A64", "热水器排烟", "F"),
}
SUFFIX_TO_DISCIPLINE = {v[2]: k for k, v in DISCIPLINES.items()}

POINT_STYLE = {
    "E-POWER": ("#D32F2F", "插座/网口"),
    "E-SWITCH": ("#D84315", "开关/面板"),
    "E-LIGHT": ("#D48800", "灯位"),
    "P-POINTS": ("#0D47C8", "水点"),
    "M-HVAC": ("#8E24AA", "空调设备"),
}

# 管线线宽（pt，A3 图幅）：支线须在 A3 缩 A4 后仍清晰可辨，
# 与干线拉开约 2.5 倍不糊成一片（2026-12-16 业主：细线不够明显）
ROUTE_LINEWIDTHS = {"trunk": 3.2, "home_run": 1.9, "branch": 1.25}
ROUTE_ALPHAS = {"trunk": 1.0, "home_run": 0.95, "branch": 0.92}

# 标注引线：中性灰细点线，与专业色管线实线一眼分开（图例同源引用
# 这组常量，图面与图例线样不许各写一份）。贴身标注不画引线；
# 引线端点距真实文本包围盒超限即报错，不许悬空交付。
LEADER_COLOR = "#757575"
LEADER_LINEWIDTH = 0.7
LEADER_LINESTYLE = ":"
LEADER_MIN_DISTANCE_MM = 300.0
LEADER_ANCHOR_TOLERANCE_MM = 2.0

TYPE_LABEL = {
    "socket": "插座", "floor_socket": "地插", "switch": "开关",
    "switch_2way": "双控开关", "network": "网口", "ac_controller": "线控面板",
    "junction_box": "接线盒",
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
    ("bed", "床头"), ("tv", "电视"), ("ac", "空调"),
    ("kitchen", "厨房"), ("balcony", "阳台"), ("entry", "玄关"),
    ("foyer", "玄关"), ("corridor", "走廊"), ("dining", "餐厅"),
    ("living", "客厅"), ("master", "主卧"), ("child", "儿童房"),
    ("guest", "客房"), ("study", "客房"), ("parent", "书房"),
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
    "业主指出", "审计修正", "指出",
    "几何重标", "阶段",
    "需求", "西臂", "可以留", "成本", "同侧", "）", ")", "拆开",
]


def _strip_note_prefix(note: str) -> str:
    s = note.replace("**", "").strip()
    for _ in range(4):
        prev = s
        s = re.sub(r"^\d{4}-\d{2}-\d{2}\s*", "", s)
        # 裁定类前缀只在句首附近才剥：关键词离句首太远时，前面是
        # 点位本名（如 sock_waterbar_s1 首句「S1 即热饮水机专用插座」
        # 后文才出现「业主裁定：通用排…」），剥掉会把本名换成后文
        # 的通用排/挂墙位置串（2026-12-17 Gemini 交底评审）。
        s = re.sub(r"^[^：:；。]{0,16}(裁定|迭代|冻结|确认|退役|新增)[^：:]{0,70}[：:]\s*", "", s)
        s = re.sub(r"^\d{4}-\d{2}-\d{2}[^：:；。]{0,40}[：:；]\s*", "", s)
        s = re.sub(r"^DEC-[A-Za-z0-9-]+[^：:]{0,20}[：:]\s*", "", s)
        s = re.sub(r"^方案[A-Z]\s*", "", s)
        s = re.sub(r"^(历史旧位|状态依据|原注)[：:]\s*", "", s)
        if s == prev:
            break
    return s


# 直白名覆盖：note 首句提炼会产生「设计值/推断」类不可读标签的点位
POINT_NAME_OVERRIDES = {
    "duct_kitchen_hood_outlet": "油烟机顶出风口（待烟机定型核位）",
    "duct_kitchen_exhaust": "公共烟道接口（近顶，井体已实测、开孔高待核）",
    "gas_meter_kitchen": "厨房燃气表（北墙东侧墙墩，待实测）",
    "water_entry": "入户水总阀位（待核）",
    "switch_master_bay": "主卧预留面板（氛围灯预留）",
    "sock_vrf_outdoor_a2": "空调外机插座（室外侧）",
    "sock_kitchen_gas": "燃气报警吊顶插座",
    # 2026-12-17 Gemini 交底评审：专线/镜柜面光须按功能命名，
    # 不得标成通用排或挂墙位置串——电工按图找点、贴标都靠这个名字。
    "sock_waterbar_s1": "水吧S1专线插座",
    "switch_gbath_light": "客卫镜柜面光开关",
    "light_gbath_mirror": "客卫镜柜面光电源",
    "light_mbath_mirror": "主卫镜柜面光电源",
    # 2026-12-19 标签命名修正（区域5-6/开关表）：note 首句提炼产出
    # 过程名（业主追加/台盆移）、英文代号（NP-1/2）与重名（双控/双开
    # 同名多行），电工按图找点分不清，一律直白名+方位。
    "net_parent": "书房书桌网口",
    "sock_parent_desk_south": "书房书桌插座",
    "sock_parent_spare_north": "书房偏北备用插座",
    "sock_child_desk": "儿童房西北角通用插座",
    "sock_child_bed": "儿童房床头南侧插座",
    "switch_child_bed": "儿童房床头南侧双控开关",
    "light_child_dome": "儿童房吸顶灯",
    "sock_gbath_vanity": "客卫台盆插座（西位）",
    "sock_gbath_vanity_2": "客卫台盆插座（东位）",
    "sock_guest_bed_l": "客房床头北侧插座",
    "sock_guest_bed_r": "客房床头南侧插座",
    "switch_guest_bed": "客房床头南侧双控开关",
    "switch_guest_bed_n": "客房床头北侧双控开关",
    "night_guest_bed_side": "客房床沿起夜灯",
    "night_guest_head": "客房床头起夜灯",
    "switch_living_entrance": "玄关三键开关（1玄关走廊/2餐灯/3客厅）",
    "switch_living_corridor": "走廊三键开关（1走廊玄关/2餐灯/3客厅）",
    "switch_kitchen": "厨房双开开关（任务射灯/扣板灯）",
    "night_living_north": "客厅北段起夜灯",
    "light_balcony_dome": "生活阳台感应吸顶灯",
    # 2026-12-19 业主裁定：垃圾处理器预留保留；原名「水槽柜内固定
    # 插座」读不出用途、易误解为水槽内装插座，改直白用途名。
    "sock_kitchen_disposer": "垃圾处理器预留插座",
}

# 位置列直白覆盖：host_intent 派生串会与房间名拼成「厨房厨房燃气
# 报警器吊顶内预留插座」类重复串（2026-12-19 残余），位置列只留
# 房间内定位，房间名由对照行另拼。
POINT_POSITION_OVERRIDES = {
    "sock_kitchen_gas": "吊顶内（燃气报警）",
}

# 同墙面关系对（2026-12-19 业主裁定不要错开）：厨房双开开关与
# 西南矮柜插座同在西墙 w_vrv_east 东脸、同在矮柜几何中心垂线（插座
# 沿位南移对齐开关，开关进门位不动）。下柜外廓源自 config/house.yaml
# kitchen.sw_base_cabinet（2026-12-23 起为带台面下柜，沿墙长 0.9775、中心 along 0.534；
# 原西墙矮柜 kitchen.west_low_cabinet 0.60/0.345 已退场，
# cabinetHeight 0.83 + 台面 0.03 = 台面高 0.86）；点位高度/沿位/
# 位数一律读 electrical.yaml 点位本身，不在此写死。
KITCHEN_SW_SAME_FACE = {
    "switch_id": "switch_kitchen",
    "socket_id": "sock_kitchen_appliance_cabinet",
    "wall": "w_vrv_east",
    "wall_side": "east",
    "face_zh": "西墙东脸",
    "cabinet_along_center": 0.534,
    "cabinet_along_len": 0.9775,
    "cabinet_top_h": 0.86,
    "switch_where": "台面上方",
    "socket_where": "下柜后墙面",
}


_REDUNDANT_TOKENS = ("线控", "双控", "开关", "插座", "面板", "筒灯")


def _dedupe_label(name: str) -> str:
    """同组标签去冗余：相邻重复的类型词只留一份。

    2026-12-17 Gemini 交底评审：note 首句已含类型词时再拼类型名，
    产出「线控器线控面板」「双控双控开关」「开关双控开关」。
    """
    for token in _REDUNDANT_TOKENS:
        while token + token in name:
            name = name.replace(token + token, token)
    name = name.replace("线控器线控面板", "线控器")
    name = name.replace("开关双控开关", "双控开关")
    return name


def extract_point_name(point: dict, room_name: str) -> tuple[str, bool]:
    """从 note 首句提炼中文短名；返回 (名称, 是否回退生成)。"""
    override = POINT_NAME_OVERRIDES.get(str(point.get("id", "")))
    if override:
        return override, False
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
        # 首句已含类型词的任一半（线控/双控/开关…）即视为已带类型，
        # 不再拼全称——拼了就是「线控器线控面板」类冗余标签。
        type_already_named = bool(type_label) and (
            type_label in head or type_label[:2] in head
            or type_label[-2:] in head)
        if type_label and not type_already_named and len(head) <= 8:
            head = head + type_label
        return _dedupe_label(head), False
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
    if qualifier and (qualifier in room_name or qualifier in type_label):
        qualifier = ""
    name = f"{room_name}{qualifier}{type_label}"
    return _dedupe_label(name), True


# 退役/不施工判据（2026-12-16 业主裁定：不进区域/分系统图，进待核章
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
    """点位是否退役/不施工；是则返回待核章标注原因，否则 None。"""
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
        for token, zh in (("gateway", "网关弱电"), ("master", "主卧弱电"),
                          ("child", "儿童房弱电"), ("study", "客房弱电"),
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



# 家具 type → 中文名（DXF A-FURN 文字只有 type；已带中文的如烟道井
# 原样用）。只收大件/固定件，软装小件不在交底图上标尺寸。
FURNITURE_ZH = {
    "bed_200": "床", "bed_180": "床", "bed_150": "床",
    "master_north_wall_wardrobe_950": "衣柜",
    "master_bedside_cabinet_350_north": "床头柜",
    "master_dressing_cabinet_600": "梳妆柜",
    "master_dressing_table": "梳妆台",
    "wardrobe_180": "衣柜", "desk": "书桌", "shelf": "书架",
    "study_seasonal_wardrobe_wall": "衣柜墙",
    "tv_display_cabinet": "展示柜",
    "low_chest_closed_105_niche": "低柜",
    "low_chest_closed_105": "低柜",
    "low_chest_closed_105_light": "低柜",
    "tv_65_mobile_stand": "电视架", "sofa_3seat": "三人沙发",
    "entry_half_height_cabinet": "玄关半高柜",
    "entry_pegboard_wall": "洞洞板",
    "cabinet_base": "地柜", "dining_table_round": "圆餐桌",
    "fridge": "冰箱", "waterbar_low_cabinet_800_preview": "餐边柜",
    "kitchen_cabinet_run": "橱柜", "dishwasher": "洗碗机",
    "gas_stove": "灶台", "range_hood": "烟机", "sink": "水槽柜",
    "robot_dock_gbath": "机器人基站", "toilet": "马桶",
    "mb_washbasin_cabinet": "台盆柜", "vanity": "台盆柜",
    "mirror_cabinet_gbath": "镜柜", "mbath_mirror_wall": "镜柜", "water_heater": "热水器",
    "washer": "洗衣机", "dryer": "烘干机",
    "garden_entry_station": "入户柜",
}
# 不标尺寸的类型（椅凳/软装/台面小电/与柜体重叠的台面桥）：
# 标了只会密麻，且与水电点位定位无关。
FURNITURE_LABEL_EXCLUDE = {
    "chair", "dining_chair", "stool_round", "dressing_stool",
    "side_table", "footstool_movable", "plant_stand_legged",
    "plant_fiddle", "floor_lamp", "table_lamp_small",
    "table_lamp_dining", "towel_set", "exhaust_fan",
    "kitchen_countertop_bridge", "entry_pegboard_slot_strip",
    "mijia_instant_dispenser_s1_preview", "coffee_machine_em450",
    "mijia_ro_purifier_1400g_under_sink_preview",
    # 与宿主柜同心叠标：水槽段在橱柜段内、烟机在灶台柜上方，
    # 平面标宿主柜即可，尺寸表同口径不重复列
    "sink", "range_hood",
}


def furniture_zh_name(type_text: str) -> str:
    """家具中文名：DXF 文字已含中文（烟道井/包管）原样用。"""
    if any("\u4e00" <= ch <= "\u9fff" for ch in type_text):
        return type_text
    return FURNITURE_ZH.get(type_text, type_text)


def group_furniture_entities(ents) -> list[dict]:
    """把 A-FURN 外框线与家具文字按实体顺序配对。

    DXF 逐件顺序写：4 条外框线 →（烟道类 2 个 SOLID）→ 家具文字
    （emitFurniture 真实结构）；相邻柜段共端点，按连通域分组会把
    整排橱柜并成一件，故与点位同理只认顺序。尺寸 = 外框包络
    长×深（mm），与模型摆位同源、渲染器不另算。
    返回 [{type, name, x, y, x0, x1, y0, y1, long_mm, short_mm}]，
    x/y 为文字锚点（家具中心），坐标均为 DXF mm。
    """
    grouped = []
    lines = []
    for e in ents:
        if e.dxf.layer != "A-FURN":
            continue
        if e.dxftype() == "LINE":
            lines.append(e)
        elif e.dxftype() == "TEXT" and lines:
            xs, ys = [], []
            for line in lines:
                xs += [line.dxf.start.x, line.dxf.end.x]
                ys += [line.dxf.start.y, line.dxf.end.y]
            width, depth = max(xs) - min(xs), max(ys) - min(ys)
            grouped.append({
                "type": e.dxf.text.strip(),
                "name": furniture_zh_name(e.dxf.text.strip()),
                "x": e.dxf.insert.x, "y": e.dxf.insert.y,
                "x0": min(xs), "x1": max(xs),
                "y0": min(ys), "y1": max(ys),
                "long_mm": round(max(width, depth)),
                "short_mm": round(min(width, depth)),
            })
            lines = []
    return grouped


def is_major_furniture(item: dict) -> bool:
    """交底图上标尺寸的家具：大件/固定件，椅凳软装小件不标。"""
    if item["type"] in FURNITURE_LABEL_EXCLUDE:
        return False
    if item["type"].startswith(("wall_art", "vase_")):
        return False
    if item["type"] in ("water_heater", "robot_dock_gbath"):
        return True  # 小件但与水电点位强相关（燃气/给排水/插座）
    return item["long_mm"] >= 600 and item["short_mm"] >= 140


def furniture_label_text(item: dict) -> str:
    """图面家具标注：中文名 + 长×深 mm（名已带尺寸的烟道类不重复）。"""
    if "×" in item["name"]:
        return item["name"]
    return f"{item['name']}\n{item['long_mm']}×{item['short_mm']}"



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
    "config/electrical-topology.yaml",
)


def read_configs(config_root: Path):
    """从 config_root 读五份 config；缺文件即报错点名（fail-closed）。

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
    topology = load_yaml(config_root / CONFIG_FILES[4]) or {}
    return geometry, point_lists, coordination, topology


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
        geometry, point_lists, coordination, topology = read_configs(config_root)
        self.vertices = {v["id"]: (v["x"], v["z"]) for v in geometry["vertices"]}
        self.rooms = {r["id"]: r for r in geometry["rooms"]}
        self.room_names = {rid: r.get("name", rid) for rid, r in self.rooms.items()}
        self.walls = {w["id"]: w for w in geometry.get("walls", [])}
        self.topology = topology
        # 点位 DXF 圈心（施工包尺寸表坐标源，与图面同源）
        self.point_entities = {}
        for item in group_point_entities(self.ents, list(POINT_STYLE)):
            self.point_entities.setdefault(item["pid"], item)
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
        # 退役/不施工点位：区域/分系统图剔除，只进待核章标不施工
        self.retired = {pid: retired_reason(p)
                        for pid, p in self.points.items()
                        if retired_reason(p) is not None}
        self.pending_ids = {pid for pid, p in self.points.items()
                            if is_pending_point(p)}
        self.furniture = group_furniture_entities(self.ents)
        for item in self.furniture:
            item["room"] = self._room_at(item["x"] / 1000, -item["y"] / 1000)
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

    def _room_at(self, x: float, z: float):
        """家具中心所在房间（房间 boundary 多边形包含判定，本地坐标 m）。

        DXF 家具文字不带房间；区域归属不能按裁切窗猜——客卫台盆在
        区域2裁切窗内但属区域5。中心落在哪个房间多边形里归哪个，
        都不在（如贴墙中心压线）返回 None，对照表显形不猜。
        """
        for rid, room in self.rooms.items():
            corners = [self.vertices[vid]
                       for vid in room.get("boundary", [])
                       if vid in self.vertices]
            if len(corners) < 3:
                continue
            inside = False
            for (x1, z1), (x2, z2) in zip(corners, corners[1:] + corners[:1]):
                if (z1 > z) != (z2 > z):
                    if x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
                        inside = not inside
            if inside:
                return rid
        return None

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


def estimate_text_size_mm(text, fontsize, mm_per_pt):
    """东亚宽度加权估算文本尺寸（mm）：全角 1em、半角 0.55em。

    只作真实测量不可用时的兜底；不乘任何膨胀系数——旧口径
    len(text)*1.18 把数字/字母也按全角算，框宽膨胀约 1.5 倍，
    左置标注引线端点因此悬空（2026-12-19 修复）。
    """
    em = sum(1.0 if unicodedata.east_asian_width(ch) in ("W", "F")
             else 0.55 for ch in text)
    return (max(em, 0.55) * fontsize * mm_per_pt,
            fontsize * mm_per_pt * 1.04)


def measure_text_size_mm(ax, text, fontsize, mm_per_pt, bold=False,
                         renderer=None):
    """真实测量文本尺寸（mm，数据坐标口径）。

    用未挂 axes 的 Text + get_window_extent 量像素宽高，换算 pt
    再乘 mm_per_pt；量不到（无 figure/渲染器异常）时退东亚宽度
    加权估算，不退回旧的膨胀估宽。
    """
    try:
        fig = ax.figure
        if renderer is None:
            renderer = fig.canvas.get_renderer()
        probe = MplText(0, 0, text,
                        fontproperties=FONT_B if bold else FONT,
                        fontsize=fontsize, va="bottom", ha="left")
        probe.set_figure(fig)
        bbox = probe.get_window_extent(renderer=renderer)
        pt_per_px = 72.0 / fig.dpi
        return (bbox.width * pt_per_px * mm_per_pt,
                bbox.height * pt_per_px * mm_per_pt)
    except Exception:
        return estimate_text_size_mm(text, fontsize, mm_per_pt)


def _bbox_distance_to_point(px, py, bbox):
    """点到包围盒 (x0, y0, x1, y1) 的距离（mm）；盒内/边上为 0。"""
    x0, y0, x1, y1 = bbox
    dx = max(x0 - px, 0.0, px - x1)
    dy = max(y0 - py, 0.0, py - y1)
    return math.hypot(dx, dy)


def leader_anchor_for_bbox(px, py, bbox):
    """引线端点：真实包围盒朝点位一侧的边中点，返回 (tx, ty, side)。

    点位在盒左/右优先锚左/右边中点（斜置标注的常态），点位在盒
    正上/正下方锚顶/底边中点；点位落盒内时锚最近边中点。
    """
    x0, y0, x1, y1 = bbox
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if px < x0:
        return x0, cy, "left"
    if px > x1:
        return x1, cy, "right"
    if py < y0:
        return cx, y0, "bottom"
    if py > y1:
        return cx, y1, "top"
    side, (tx, ty) = min(
        (("left", (x0, cy)), ("right", (x1, cy)),
         ("bottom", (cx, y0)), ("top", (cx, y1))),
        key=lambda item: abs(px - item[1][0]) + abs(py - item[1][1]))
    return tx, ty, side


def check_leader_anchor(endpoint, bbox, text=""):
    """引线自检：端点距文本包围盒 >2mm 即报错（悬空不许交付）。"""
    dist = _bbox_distance_to_point(endpoint[0], endpoint[1], bbox)
    if dist > LEADER_ANCHOR_TOLERANCE_MM:
        raise ValueError(
            f"标注引线端点悬空：{text!r} 端点 {endpoint} 距文本包围盒 "
            f"{bbox} {dist:.1f}mm > {LEADER_ANCHOR_TOLERANCE_MM:g}mm")
    return dist


class LabelPlacer:
    """贪心标注避让：按候选偏移依次试，取第一个不与已放标注重叠的位置。

    文本框尺寸真实测量（measure_text_size_mm），避让盒与引线锚点
    都按真实包围盒；贴身标注（点位距包围盒 <300mm）不画引线，
    远置标注画中性灰细点线，端点锚包围盒朝点位边中点并自检。
    """

    def __init__(self, mm_per_pt: float, view=None):
        self.boxes: list[tuple[float, float, float, float]] = []
        self.mm_per_pt = mm_per_pt
        self.view = view
        self._renderer = None
        self._renderer_fig = None

    def reserve(self, x, y, w, h):
        self.boxes.append((x, y, w, h))

    def _get_renderer(self, ax):
        # 每图缓存一个 renderer：逐标注新建渲染器纯浪费，
        # get_window_extent 只量字、不触发整图绘制。
        if self._renderer_fig is not ax.figure:
            self._renderer = ax.figure.canvas.get_renderer()
            self._renderer_fig = ax.figure
        return self._renderer

    def _artist_bbox(self, ax, artist, fallback):
        """已落图文本的真实包围盒（数据坐标 mm）；量不到退 fallback。"""
        try:
            bb = artist.get_window_extent(renderer=self._get_renderer(ax))
            (x0, y0), (x1, y1) = ax.transData.inverted().transform(
                [(bb.x0, bb.y0), (bb.x1, bb.y1)])
            return (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))
        except Exception:
            return fallback

    def place(self, ax, x, y, text, color, fontsize, bold=False):
        try:
            renderer = self._get_renderer(ax)
        except Exception:
            renderer = None
        w, h = measure_text_size_mm(ax, text, fontsize, self.mm_per_pt,
                                    bold=bold, renderer=renderer)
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
        artist = ax.text(bx, by, text,
                         fontproperties=FONT_B if bold else FONT,
                         fontsize=fontsize, color=color, va="bottom",
                         ha="left", zorder=30)
        bbox = self._artist_bbox(ax, artist, (bx, by, bx + w, by + h))
        self.boxes.append((bbox[0], bbox[1],
                           bbox[2] - bbox[0], bbox[3] - bbox[1]))
        # 贴身标注不画引线：文字就在点位边上，引线只添线头噪音，
        # 还容易被误读成走线（区域点位图零走线口径）。
        if _bbox_distance_to_point(x, y, bbox) >= LEADER_MIN_DISTANCE_MM:
            tx, ty, side = leader_anchor_for_bbox(x, y, bbox)
            check_leader_anchor((tx, ty), bbox, text)
            # 引线走曼哈顿折线、末段垂直入锚边，斜引线是图面尖刺
            # 来源之一；中性灰细点线与管线实线分开。
            if side in ("left", "right"):
                xs, ys = [x, x, tx], [y, ty, ty]
            else:
                xs, ys = [x, tx, tx], [y, y, ty]
            ax.plot(xs, ys, color=LEADER_COLOR, lw=LEADER_LINEWIDTH,
                    linestyle=LEADER_LINESTYLE, alpha=0.9, zorder=9)
        return bbox


def _in_bounds(x, y, bounds, pad=0):
    x0, x1, y0, y1 = bounds
    return x0 - pad <= x <= x1 + pad and y0 - pad <= y <= y1 + pad


def _seg_intersects_bounds(s, e, bounds):
    return _in_bounds(s.x, s.y, bounds, 300) or _in_bounds(e.x, e.y, bounds, 300)


def room_label_anchor(x, y, text, point_centers, view=None):
    """房间名+面积标签锚点避让点位圆。

    2026-12-17 Gemini 交底评审：区域1「生活阳台 2.6㎡」的 2 被
    吸顶灯点位圆（白填充、zorder 高于房间字）压住，读成 3.6㎡。
    候选偏移依次试，取第一个文本盒不与点位圆相交且仍在图幅内的；
    全撞时回原位（调用方另加白底衬，字至少压在圆上可读）。
    坐标/尺寸均为 DXF mm；文本盒按 12pt 粗体估宽。
    """
    w = max(1, len(text)) * 260
    h = 420
    radius = 200  # 点位圆半径 + 余量
    offsets = [(0, 0), (-700, 0), (-1400, 0), (0, -650), (0, 650),
               (-700, -650), (-700, 650), (700, 0), (0, -1300),
               (-1400, -650), (-1400, 650)]
    for dx, dy in offsets:
        bx, by = x + dx, y + dy
        if view is not None:
            vx0, vx1, vy0, vy1 = view
            if bx < vx0 + 60 or bx + w > vx1 - 60 or by < vy0 + 60 \
                    or by + h > vy1 - 60:
                continue
        if any(bx - radius < px < bx + w + radius
               and by - radius < py < by + h + radius
               for px, py in point_centers):
            continue
        return bx, by
    return x, y


class Sheet:
    def __init__(self, data: BriefingData, title: str, subtitle: str,
                 bounds, version_label: str, side_panel: bool = False):
        self.data = data
        self.title = title
        self.bounds = bounds
        self.version_label = version_label
        self.side_panel = side_panel
        self.fig = plt.figure(figsize=(16.54, 11.69), dpi=220)  # A3 横向
        # 右侧对照栏（2026-12-18 业主裁定：删附录，尺寸表放插座图右侧
        # 对照翻阅）：图面收窄到左 64%，右 34% 放本区点位/家具对照表。
        ax_w = 0.632 if side_panel else 0.976
        self.ax = self.fig.add_axes([0.012, 0.198, ax_w, 0.727])
        x0, x1, y0, y1 = bounds
        # 等比补齐图幅，避免裁切窗长宽比拉伸几何
        view_w, view_h = x1 - x0, y1 - y0
        target = (16.54 * ax_w) / (11.69 * 0.727)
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
        mm_per_pt = (x1 - x0) / (16.54 * ax_w * 72)
        self.placer = LabelPlacer(mm_per_pt, view=self.view)
        self.scale_denominator = max(1, round((x1 - x0) / (16.54 * ax_w * 25.4)))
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

    def draw_side_panel(self, title: str, sections: list):
        """右侧对照栏：sections=[(小标题, [行...])]，与左图同页对照。"""
        x0, x1, y_top, y_bot = 0.656, 0.988, 0.885, 0.198
        self.fig.patches.append(Rectangle(
            (x0, y_bot), x1 - x0, y_top - y_bot, facecolor="#FAFAFA",
            edgecolor="#9E9E9E", lw=0.9, transform=self.fig.transFigure,
            clip_on=False, zorder=0))
        self.fig.text(x0 + 0.008, y_top - 0.026, title,
                      fontproperties=FONT_B, fontsize=12.5)
        lines = []
        for heading, rows in sections:
            lines.append((heading, True))
            for row in rows:
                for part in wrap_text(str(row), 46):
                    lines.append((part, False))
        avail = y_top - 0.045 - y_bot - 0.008
        line_h = min(0.0165, avail / max(1, len(lines)))
        fontsize = max(6.8, min(9.0, line_h / 0.00205))
        y = y_top - 0.045
        for text, bold in lines:
            y -= line_h
            if bold:
                self.fig.patches.append(Rectangle(
                    (x0 + 0.004, y - line_h * 0.18), x1 - x0 - 0.008,
                    line_h * 1.05, facecolor="#ECEFF1", edgecolor="none",
                    transform=self.fig.transFigure, clip_on=False, zorder=0))
            self.fig.text(x0 + 0.008, y, text,
                          fontproperties=FONT_B if bold else FONT,
                          fontsize=fontsize, va="baseline")

    def draw_kitchen_sw_elevation(self, numbers: dict):
        """区域1图面空白处并入厨房西南角西墙东脸正立面小图。

        2026-12-19 业主裁定不要错开：平面图两点不连线（防冒充
        走线），同面同垂线靠对照表互注 + 本立面小图——开关实线
        在矮柜台面上方、插座虚线在柜后墙面（被柜遮挡），灰色
        点划中心线标上下对齐（尺寸标注，非走线）。向西看：南在左、北在右，along
        越大越靠南，故横轴反向。位置取图面南侧空白（裁切窗外溢的
        淡家具轮廓区），不遮本区点位与对照栏。"""
        rel = kitchen_sw_same_face(self.data)
        sw, sock = rel["switch"], rel["socket"]
        sw_no = numbers.get(sw["id"], "?")
        sock_no = numbers.get(sock["id"], "?")
        ax = self.fig.add_axes([0.405, 0.202, 0.24, 0.158], zorder=30)
        ax.set_facecolor("#FFFDF5")
        for spine in ax.spines.values():
            spine.set_color("#9E9E9E")
            spine.set_linewidth(0.9)
        ax.set_xlim(0.80, -0.04)  # 向西看：左南右北，along 反向
        ax.set_ylim(-0.10, 1.78)
        ax.set_xticks([])
        ax.set_yticks([])
        title = ax.set_title(
            f"西南角{rel['face_zh']}立面（向西看）· 同一垂直面",
            fontproperties=FONT_B, fontsize=9.5, pad=3)
        title.set_bbox(dict(facecolor="white", edgecolor="none", pad=1.5))
        cab_x0 = rel["cabinet_along_center"] - rel["cabinet_along_len"] / 2
        # 矮柜外廓 + 台面线（柜后插座虚线表示被柜遮挡）
        ax.add_patch(Rectangle(
            (cab_x0, 0), rel["cabinet_along_len"], rel["cabinet_top_h"],
            facecolor="#EFEBE9", edgecolor="#616161", lw=1.1, zorder=2))
        ax.plot([cab_x0, cab_x0 + rel["cabinet_along_len"]],
                [rel["cabinet_top_h"]] * 2,
                color="#212121", lw=1.8, zorder=3)
        ax.text(rel["cabinet_along_center"] - 0.16, 0.70,
                f"西南矮柜\n台面高{rel['cabinet_top_h']:.2f}m",
                fontproperties=FONT, fontsize=8, ha="center",
                va="center", color="#424242", zorder=4)
        # 地面线；方位/地面注记放框内角落（框外会被页脚图例遮）
        ax.plot([-0.02, 0.78], [0, 0], color="#212121", lw=1.6, zorder=3)
        ax.text(0.01, 0.96, "南", transform=ax.transAxes,
                fontproperties=FONT, fontsize=8, ha="left", va="top",
                color="#616161")
        ax.text(0.99, 0.96, "北", transform=ax.transAxes,
                fontproperties=FONT, fontsize=8, ha="right", va="top",
                color="#616161")
        ax.text(0.99, 0.07, "地面 ±0.00", transform=ax.transAxes,
                fontproperties=FONT, fontsize=7.5, ha="right",
                va="bottom", color="#616161")
        # 86 盒符号：小图纵横比不等，半宽/半高分别取使图面近方形
        # （示意符号，定位以标注高度/错距数字为准）
        half, half_h = 0.022, 0.08
        # 开关：实线框，台面上方
        ax.add_patch(Rectangle(
            (float(sw["along"]) - half, float(sw["height"]) - half_h),
            half * 2, half_h * 2, facecolor="white",
            edgecolor="#D84315", lw=1.8, zorder=5))
        ax.plot([float(sw["along"])], [float(sw["height"])], marker="o",
                markersize=3.5, color="#D84315", zorder=6)
        # 横轴反向：ha="right" 文本向图面左侧展开（开关南侧空墙面）
        ax.text(float(sw["along"]) + 0.06, float(sw["height"]),
                f"{sw_no}号双开开关\n高{float(sw['height']):.2f}m"
                f"·{sw.get('count')}键\n{rel['switch_where']}",
                fontproperties=FONT_B, fontsize=8, ha="right",
                va="center", color="#D84315", zorder=6)
        # 插座：虚线框，柜后墙面
        ax.add_patch(Rectangle(
            (float(sock["along"]) - half, float(sock["height"]) - half_h),
            half * 2, half_h * 2, facecolor="white",
            edgecolor="#D32F2F", lw=1.8, linestyle=(0, (3, 2)), zorder=5))
        ax.plot([float(sock["along"])], [float(sock["height"])], marker="o",
                markersize=3.5, color="#D32F2F", zorder=6)
        # ha="left" 文本向图面右侧展开（柜内北侧空面，不压柜名）
        ax.text(float(sock["along"]) - 0.06, float(sock["height"]),
                f"{sock_no}号插座 高{float(sock['height']):.2f}m"
                f"·{sock.get('count')}位\n{rel['socket_where']}（虚线）",
                fontproperties=FONT_B, fontsize=8, ha="left",
                va="center", color="#D32F2F", zorder=6)
        # 同垂线中心线：灰色点划（尺寸标注，非走线），贯穿两中心
        ax.plot([float(sw["along"])] * 2, [0.02, 1.66],
                color="#616161", lw=1.0, linestyle=(0, (6, 2, 1, 2)),
                zorder=3)
        ax.text(float(sw["along"]), 1.68,
                "矮柜几何中心垂线",
                fontproperties=FONT_B, fontsize=8.5, ha="center",
                va="bottom", color="#B71C1C", zorder=6)

    def footer(self, legend_items, note,
               scale_note="干线带中文名、支线不逐条标名"):
        """页脚图例框 + 图注 + 比例尺。图例在图面外，不遮图。

        legend_items 每项 (kind, color, label, lw)：
        kind=line 线样 / dashed_line 虚线样 / dotted_line 点线样 /
        circle 点位圈 / dashed_circle 待核虚线圈 /
        cross_circle 退役灰圈打叉 / dot 实心节点 / text 纯文字说明。
        旧三元组 (color, name, dashed) 兼容转 line。
        """
        items = []
        for it in legend_items:
            if len(it) == 3:
                color, name, dashed = it
                items.append(("dashed_circle" if dashed else "line",
                              color, name, 2.2))
            else:
                items.append(it)
        # 图例框（页脚区，图面 axes 之下）
        self.fig.patches.append(Rectangle(
            (0.012, 0.108), 0.976, 0.084, facecolor="white",
            edgecolor="#9E9E9E", lw=0.9,
            transform=self.fig.transFigure, clip_on=False))
        self.fig.text(0.02, 0.174, "图例", fontproperties=FONT_B,
                      fontsize=11, color="#212121")
        x, y = 0.062, 0.168
        for kind, color, label, lw in items:
            text_w = 0.0098 * len(label)
            sym_w = 0.0 if kind == "text" else 0.036
            if x + sym_w + text_w > 0.982 and x > 0.062:
                x, y = 0.062, y - 0.027
            cy = y + 0.0045
            if kind in ("line", "dashed_line", "dotted_line"):
                self.fig.lines.append(Line2D(
                    [x, x + 0.028], [cy, cy], color=color, lw=lw,
                    linestyle=((0, (4, 2)) if kind == "dashed_line"
                               else LEADER_LINESTYLE
                               if kind == "dotted_line" else "-"),
                    transform=self.fig.transFigure, clip_on=False,
                    solid_capstyle="round"))
            elif kind in ("circle", "dashed_circle", "cross_circle", "dot"):
                self.fig.patches.append(Ellipse(
                    (x + 0.009, cy), 0.0135, 0.019,
                    facecolor=color if kind == "dot" else "white",
                    edgecolor=color, lw=1.7,
                    linestyle=(0, (3, 2)) if kind in
                    ("dashed_circle", "cross_circle") else "solid",
                    transform=self.fig.transFigure, clip_on=False))
                if kind == "cross_circle":
                    for dx0, dy0, dx1, dy1 in (
                            (-0.005, -0.007, 0.005, 0.007),
                            (-0.005, 0.007, 0.005, -0.007)):
                        self.fig.lines.append(Line2D(
                            [x + 0.009 + dx0, x + 0.009 + dx1],
                            [cy + dy0, cy + dy1], color=color, lw=1.2,
                            transform=self.fig.transFigure, clip_on=False))
            self.fig.text(x + sym_w, y, label, fontproperties=FONT,
                          fontsize=9.5, color="#212121")
            x += sym_w + text_w + 0.018
        self.fig.text(0.012, 0.078, note, fontproperties=FONT, fontsize=9.5,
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
                "A-FURN-CUTOUT": ("#2F6FB2", 1.0, "-"),
                "C-CEIL": ("#BBDEFB", 0.7, (0, (6, 4))),
            }.get(layer)
            if style:
                color, lw, ls = style
                if quiet_walls and layer in ("A-WALL-DEMO", "A-WALL-INFILL"):
                    color, lw = "#CCCCCC", 0.7
                if furniture == "faint" and layer == "A-FURN":
                    # 家具外廓须可辨（2026-12-17 业主加家具尺寸）：
                    # 极淡线 + 尺寸标注才看得出点位相对家具边沿在哪
                    color, lw = "#C4C4C4", 0.65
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
                    # 避让点位圆（白填充会压住面积数字，如 2.6 读成
                    # 3.6）；白底衬 + 高于点位圈的 zorder 兜底可读。
                    centers = [(it["x"], it["y"]) for it in
                               self.data.point_entities.values()
                               if _in_bounds(it["x"], it["y"], self.view)]
                    lx, ly = room_label_anchor(
                        ins.x, ins.y, text, centers, view=self.view)
                    self.ax.text(
                        lx, ly, text, fontproperties=FONT_B, fontsize=12,
                        color="#616161", zorder=25,
                        bbox=dict(facecolor="white", alpha=0.78,
                                  edgecolor="none", pad=1.6))
                    self.placer.reserve(lx, ly, len(text) * 260, 420)

    def draw_cutout_labels(self):
        """柜体开孔/隔板小标（DXF A-FURN-CUTOUT 文字）：水槽开孔/机器人舱/隔板。"""
        for e in self.data.ents:
            if e.dxf.layer != "A-FURN-CUTOUT" or e.dxftype() != "TEXT":
                continue
            ins = e.dxf.insert
            if not _in_bounds(ins.x, ins.y, self.view):
                continue
            self.ax.text(ins.x, ins.y, e.dxf.text.strip(), fontproperties=FONT,
                         fontsize=6.5, color="#2F6FB2", ha="center", va="center",
                         zorder=24, bbox=dict(facecolor="white", alpha=0.75,
                                              edgecolor="none", pad=1.0))

    def draw_furniture_labels(self, room_ids, z_clip=None, numbers=None):
        """区域图家具尺寸标注：大件家具中心标中文名 + 长×深 mm。

        只标本区房间的家具（中心所在房间判定，见 _room_at），客餐厅
        南北两区按 z_clip 分；标注盒预留进 placer，点位标注随后
        自动避让。字号小于点位标注、灰色，不与点位抢图面。
        """
        labelled = 0
        for item in self.data.furniture:
            if not is_major_furniture(item):
                continue
            if item.get("room") not in room_ids:
                continue
            if item["type"] == "mirror_cabinet_gbath":
                continue  # 与台盆柜同心，图面只标台盆柜（对照表仍列）
            if z_clip is not None and item.get("room") == "living_dining":
                z = -item["y"] / 1000
                if not (z_clip[0] - 0.3 <= z <= z_clip[1] + 0.3):
                    continue
            if not _in_bounds(item["x"], item["y"], self.view):
                continue
            text = furniture_label_text(item)
            if numbers:
                n = numbers.get((item["type"], round(item["x"]),
                                 round(item["y"])))
                if n:
                    text = f"F{n} {text}"
            self.ax.text(
                item["x"], item["y"], text, fontproperties=FONT,
                fontsize=7.5, color="#616161", ha="center", va="center",
                zorder=5, linespacing=1.25,
                bbox=dict(facecolor="white", alpha=0.72,
                          edgecolor="none", pad=1.2))
            lines = text.split("\n")
            self.placer.reserve(
                item["x"] - max(len(t) for t in lines) * 130,
                item["y"] - 260 * len(lines) / 2,
                max(len(t) for t in lines) * 260, 260 * len(lines))
            labelled += 1
        return labelled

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
                lw = ROUTE_LINEWIDTHS["trunk"]
                alpha = ROUTE_ALPHAS["trunk"]
            elif trunk_visual:
                # 弱电 home-run：9 条全判干线会绿线满图与强电抢
                # 图面（2026-12-16 业主指分系统图），整体降一档——
                # 比支线粗、明显细于强电干线，中文名保留
                lw = ROUTE_LINEWIDTHS["home_run"]
                alpha = ROUTE_ALPHAS["home_run"]
            else:
                lw = ROUTE_LINEWIDTHS["branch"]
                alpha = ROUTE_ALPHAS["branch"]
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
                    point_radius=48, fontsize=8, numbers=None):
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
            if numbers and pid in numbers:
                text = f"{numbers[pid]}.{text}"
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
                      ("master", "主卧"), ("study", "客房"),
                      ("parent", "书房"), ("child", "儿童房"),
                      ("platform", "平台"), ("candidate", "")]:
        if token in pid and zh and zh not in parts:
            parts.append(zh)
    return "".join(parts) + "待核" if parts else "待核点"




# ---------------------------------------------------------------------------
# 对照表与表格章（2026-12-16 业主「搞」）：点位尺寸表 / 回路表 / 开关控制表 /
# 开槽前确认。交底图是定位图，电工不能直接放线；施工包解决「点位放哪
# （距墙角/门边尺寸+高度）、接哪个回路、用多大线管、开关控哪盏灯」。
# 数据链与图面同源：点位平面坐标读 DXF 点位圈心（解算坐标），墙段几何读
# model-geometry（along 起算口径与 shared/furniture-placement.ts 一致：
# 从墙段起点顶点沿墙距离），回路/控制读 electrical-topology。不另算摆位。
# 走线仍全部 M-CAND 候选线、非放线依据：槽路按走线总则现场排，穿墙
# 共孔按问题清单。配置缺失项一律显形「待定」，不发明数值。
# ---------------------------------------------------------------------------

SIDE_ZH = {"north": "北", "south": "南", "east": "东", "west": "西"}

# 回路中文名（命名表，非几何；新回路未登记时回退 id 本身并在表内可见）
CIRCUIT_ZH = {
    "lighting_living_dining": "客餐厅照明",
    "lighting_entry_base": "玄关走廊照明",
    "lighting_wet_zones": "厨卫阳台照明",
    "lighting_bedrooms": "卧室照明",
    "hvac_power_living": "客餐厅空调供电",
    "hvac_power_bedrooms": "卧室空调供电",
    "hvac_power_outdoor_a2": "空调外机供电",
    "dedicated_always_on": "常开回路（冰箱/网络/燃气报警）",
    "dedicated_kitchen_dishwasher": "洗碗机专线",
    "dedicated_kitchen_oven": "微蒸烤专线",
    "dedicated_balcony_washer": "洗衣机专线",
    "dedicated_balcony_dryer": "烘干机专线",
    "dedicated_bath_heater_mbath": "主卫浴霸专线",
    "dedicated_bath_heater_gbath": "客卫浴霸专线",
    "ordinary_power_living": "客餐厅普通插座",
    "dedicated_waterbar_s1": "水吧专线",
    "ordinary_power_master": "主卧普通插座",
    "ordinary_power_parent_child": "书房儿童房普通插座",
    "ordinary_power_guest": "客房普通插座",
    "ordinary_power_mbath": "主卫普通插座",
    "ordinary_power_gbath": "客卫普通插座",
    "ordinary_power_kitchen": "厨房普通插座",
    "ordinary_power_island": "导台插座",
}

CONTROL_KIND_ZH = {
    "switch": "单控",
    "switch_2way": "双控",
    "switch_multiway": "多控",
    "motion_sensor": "感应",
}

CIRCUIT_STATUS_ZH = {
    "confirmed": "已定",
    "proposed": "拟定",
    "pending": "待定",
}


def text_units(text: str) -> float:
    """估算文本宽度（CJK=1，ASCII≈0.55），供表格折行。"""
    return sum(0.55 if ord(ch) < 128 else 1.0 for ch in text)


def wrap_text(text: str, max_units: float) -> list[str]:
    """按估算宽度折行；优先在顿号/空格/斜杠后断行。"""
    if text_units(text) <= max_units:
        return [text]
    lines, cur = [], ""
    for ch in text:
        cur += ch
        if text_units(cur) >= max_units and ch in "、/ ":
            lines.append(cur.rstrip())
            cur = ""
        elif text_units(cur) > max_units + 6:
            lines.append(cur)
            cur = ""
    if cur:
        lines.append(cur)
    return lines or [""]


def endpoint_labels(a: tuple, b: tuple) -> tuple[str, str]:
    """墙段两端方位名：local z 向南为正（北小南大），x 向东为正。"""
    dx, dz = b[0] - a[0], b[1] - a[1]
    if abs(dz) >= abs(dx):
        return ("北端", "南端") if dz > 0 else ("南端", "北端")
    return ("西端", "东端") if dx > 0 else ("东端", "西端")


def wall_dimension_text(along_m: float, wall_len_m: float,
                        start_label: str, end_label: str,
                        openings: list | None = None) -> str:
    """沿墙定位尺寸：距最近参照（墙角或门洞边）的距离，mm。

    openings 为 [(起沿位 m, 止沿位 m, 名称)]，门洞边比墙角近时以门边
    为参照（电工现场量门边比量墙角顺手）。along 口径与解算器一致：
    从墙段起点顶点沿墙距离。
    """
    refs = [(0.0, f"{start_label}墙角"), (wall_len_m, f"{end_label}墙角")]
    for lo, hi, name in openings or []:
        refs.append((lo, f"{name}边"))
        refs.append((hi, f"{name}边"))
    ref_along, ref_name = min(refs, key=lambda r: abs(along_m - r[0]))
    dist_mm = round(abs(along_m - ref_along) * 1000)
    return f"距{ref_name} {dist_mm}"


def _opening_spans(wall: dict) -> list:
    """墙上门洞沿位区间：offset 为洞口中心距锚点（墙段起点）的距离。"""
    spans = []
    for opening in wall.get("openings") or []:
        if opening.get("type") not in ("door", "pocket_door"):
            continue
        center = float(opening.get("offset") or 0)
        half = float(opening.get("width") or 0) / 2
        name = "口袋门洞" if opening.get("type") == "pocket_door" else "门洞"
        spans.append((center - half, center + half, name))
    return spans


def point_wall_text(point: dict) -> str:
    if point.get("wall"):
        side = SIDE_ZH.get(str(point.get("wall_side")), "")
        return f"{point['wall']} {side}面" if side else str(point["wall"])
    mount = point.get("mount") or {}
    if mount.get("furniture_id"):
        return f"柜体 {mount['furniture_id']}"
    if point.get("host_intent"):
        return str(point["host_intent"])[:18]
    return "吊顶/绝对定位"


def _room_bbox(data, room_id):
    room = getattr(data, "rooms", {}).get(room_id or "")
    if not room:
        return None
    vertices = getattr(data, "vertices", {})
    corners = [vertices[vid] for vid in room.get("boundary", [])
               if vid in vertices]
    if not corners:
        return None
    xs = [c[0] for c in corners]; zs = [c[1] for c in corners]
    return min(xs), max(xs), min(zs), max(zs)


def _third_label(value, lo, hi, labels):
    if hi - lo < 0.01:
        return labels[1]
    t = (value - lo) / (hi - lo)
    return labels[0] if t < 1 / 3 else labels[2] if t > 2 / 3 else labels[1]


def kitchen_sw_same_face(data) -> dict:
    """厨房西南角同墙面关系：校验两点同墙同脸且同在矮柜几何中心垂线。

    校验失败即报错（fail-closed）：点位改墙/改脸后旧互注与立面小图
    会静默说谎，必须当场显形、由人更新 KITCHEN_SW_SAME_FACE。"""
    spec = KITCHEN_SW_SAME_FACE
    pair = {}
    for role in ("switch", "socket"):
        pid = spec[f"{role}_id"]
        point = data.points.get(pid)
        if point is None:
            raise ValueError(f"同墙面关系点位缺失：{pid}")
        if (point.get("wall") != spec["wall"]
                or point.get("wall_side") != spec["wall_side"]):
            raise ValueError(
                f"同墙面关系失效：{pid} 现挂 {point.get('wall')}/"
                f"{point.get('wall_side')}，与声明的 {spec['wall']}/"
                f"{spec['wall_side']} 不符，互注与立面小图须同步更新")
        if point.get("along") is None or point.get("height") is None:
            raise ValueError(f"同墙面关系点位缺 along/height：{pid}")
        pair[role] = point
    offset_mm = round(abs(float(pair["switch"]["along"])
                          - float(pair["socket"]["along"])) * 1000)
    if offset_mm != 0:
        raise ValueError(
            f"同垂线关系失效：开关/插座沿墙错{offset_mm}mm，"
            "业主已裁定不要错开，点位与互注须同步更新")
    return {**spec, **pair, "offset_mm": offset_mm}


def kitchen_sw_same_face_notes(data, rows: list) -> dict:
    """对照表互注：{点位 id: 互注文本}，编号取本区对照行行号。

    两点不在本区行内（如水与空调图）时返回空，不硬注。"""
    numbers = {r[8]: i for i, r in enumerate(rows, start=1)}
    spec = KITCHEN_SW_SAME_FACE
    if spec["switch_id"] not in numbers or spec["socket_id"] not in numbers:
        return {}
    rel = kitchen_sw_same_face(data)
    notes = {}
    for role, other in (("switch", "socket"), ("socket", "switch")):
        notes[spec[f"{role}_id"]] = (
            f"与{numbers[spec[f'{other}_id']]}号同{rel['face_zh']}"
            f"（同一垂直面），同在矮柜几何中心垂线；"
            f"本点在{rel[f'{role}_where']}")
    return notes


def point_position_text(data, point: dict) -> str:
    """点位所在墙面方位+段（东墙北段/北墙东段…），对照栏定位用。

    2026-12-18 业主：「附录上配上位置，光名称没用」——墙 id
    （w_mbath_east）电工看不懂，按墙段几何+房间包络译成方位：
    竖墙按点位在房间东西半定东/西墙、沿 z 三分定北/中/南段；
    横墙同理。坐标读 DXF 圈心，不另算摆位。"""
    override = POINT_POSITION_OVERRIDES.get(point["id"])
    if override:
        return override
    entity = data.point_entities.get(point["id"])
    bbox = _room_bbox(data, point.get("room"))
    if point.get("wall") and point["wall"] in data.walls and bbox:
        wall = data.walls[point["wall"]]
        a = data.vertices[wall["from"]]; b = data.vertices[wall["to"]]
        if entity:
            px, pz = entity["x"] / 1000, -entity["y"] / 1000
        elif point.get("along") is not None:
            length = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
            t = float(point["along"]) / length
            px, pz = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
        else:
            return point_wall_text(point)
        x0, x1, z0, z1 = bbox
        if abs(b[1] - a[1]) >= abs(b[0] - a[0]):  # 竖墙（南北走向）
            side = "东墙" if px >= (x0 + x1) / 2 else "西墙"
            seg = _third_label(pz, z0, z1, ("北段", "中段", "南段"))
        else:  # 横墙（东西走向）
            side = "北墙" if pz <= (z0 + z1) / 2 else "南墙"
            seg = _third_label(px, x0, x1, ("西段", "中段", "东段"))
        return f"{side}{seg}"
    mount = point.get("mount") or {}
    if mount.get("furniture_id"):
        return "柜体挂载"
    if point.get("host_intent"):
        # host_intent 常以英文 id 开头（ac_master 内机取电…），剥掉
        text = re.sub(r"^[A-Za-z0-9_.]+\s*", "", str(point["host_intent"]))
        return text[:14]
    return "吊顶/地面定位"


def furniture_position_text(data, item: dict) -> str:
    """家具靠哪面墙+段：外框边距房间包络最近边 <350mm 判靠墙。"""
    bbox = _room_bbox(data, item.get("room"))
    if not bbox:
        return "位置待定"
    x0, x1, z0, z1 = bbox
    fx0, fx1 = item["x0"] / 1000, item["x1"] / 1000
    fz0, fz1 = -item["y1"] / 1000, -item["y0"] / 1000
    cx, cz = (fx0 + fx1) / 2, (fz0 + fz1) / 2
    gaps = [(fx0 - x0, "西墙"), (x1 - fx1, "东墙"),
            (fz0 - z0, "北墙"), (z1 - fz1, "南墙")]
    gap, side = min(gaps)
    if side in ("东墙", "西墙"):
        seg = _third_label(cz, z0, z1, ("北段", "中段", "南段"))
    else:
        seg = _third_label(cx, x0, x1, ("西段", "中段", "东段"))
    return f"靠{side}{seg}" if gap < 0.35 else f"{side}侧中部"


def point_spec_text(point: dict) -> str:
    parts = []
    if point.get("count"):
        parts.append(f"{point['count']}位")
    if point.get("water_dn"):
        temp = {"cold": "冷水", "hot": "热水", "mixed": "冷热"}.get(
            str(point.get("water_temp")), "")
        parts.append(f"{temp}DN{point['water_dn']}")
    if point.get("drain_dn"):
        parts.append(f"排水DN{point['drain_dn']}")
    if point.get("diameter"):
        parts.append(f"φ{round(float(point['diameter']) * 1000)}")
    return " ".join(parts) or "—"


def point_status_text(data, point: dict) -> str:
    if point["id"] in data.retired:
        return "不施工"
    marks = []
    if point.get("not_for_construction"):
        marks.append("禁开槽")
    if is_pending_point(point):
        marks.append("待核")
    elif point.get("construction_status") == "pending":
        marks.append("待SKU定位")
    return "·".join(marks) or "—"


def point_dimension_text(data, point: dict) -> str:
    """定位尺寸文本。墙面点：沿墙距最近墙角/门边；其余点：DXF 圈心
    距本房间最近边界墙角的正交偏移（东西/南北 mm），现场拉线可放。
    坐标全部来自 DXF/墙段几何，不重算摆位。"""
    wall_id = point.get("wall")
    if wall_id and point.get("along") is not None and wall_id in data.walls:
        wall = data.walls[wall_id]
        a = data.vertices[wall["from"]]
        b = data.vertices[wall["to"]]
        wall_len = math.hypot(b[0] - a[0], b[1] - a[1])
        start_label, end_label = endpoint_labels(a, b)
        return wall_dimension_text(float(point["along"]), wall_len,
                                   start_label, end_label,
                                   _opening_spans(wall))
    entity = data.point_entities.get(point["id"])
    room = data.rooms.get(point.get("room") or "")
    if entity is None or room is None:
        return "待定（无解算坐标）"
    # DXF mm → local m：x=dxf_x/1000，z=-dxf_y/1000（toDxf 逆变换）
    px, pz = entity["x"] / 1000, -entity["y"] / 1000
    corners = [data.vertices[vid] for vid in room.get("boundary", [])
               if vid in data.vertices]
    if not corners:
        return "待定（房间无边界）"
    cx, cz = min(corners, key=lambda c: (c[0] - px) ** 2 + (c[1] - pz) ** 2)
    dx_mm = round((px - cx) * 1000)
    dz_mm = round((pz - cz) * 1000)
    ew = f"墙角东 {dx_mm}" if dx_mm >= 0 else f"墙角西 {-dx_mm}"
    ns = f"南 {dz_mm}" if dz_mm >= 0 else f"北 {-dz_mm}"
    return f"距最近{ew}·{ns}"


def region_index_for_point(data, point: dict) -> int:
    """点位归区域（与区域图同划分；客餐厅按 z 分南北两区）。"""
    room = point.get("room")
    if room == "living_dining":
        entity = data.point_entities.get(point["id"])
        z = -entity["y"] / 1000 if entity else float(point.get("z") or 0)
        return 1 if z < 6.0 else 2
    for idx, (_name, room_ids, _clip) in enumerate(REGIONS):
        if room in room_ids:
            return idx
    return len(REGIONS) - 1


ELECTRIC_TYPES = {
    "socket", "floor_socket", "switch", "switch_2way", "network",
    "ac_controller", "junction_box",
    "strong_panel", "weak_panel", "dome", "downlight",
    "ceiling_light", "night_light", "motion_sensor",
}


def construction_point_rows(data, electric: bool | None = None) -> list[list[list[str]]]:
    """按区域分组的点位尺寸表行（退役点不进表，待核章已标不施工）。

    electric=True 只电点位（插座章右侧对照栏），False 只水/空调点位，
    None 全量。"""
    grouped: list[list[list[str]]] = [[] for _ in REGIONS]
    for point in data.points.values():
        if point["id"] in data.retired:
            continue
        if electric is not None and \
                (str(point.get("type")) in ELECTRIC_TYPES) != electric:
            continue
        entity = data.point_entities.get(point["id"])
        height, count, _mm = resolve_label_height_count(
            point, entity["text"] if entity else "")
        height_text = f"{round(float(height) * 1000)}" if height is not None \
            else "待定"
        spec = point_spec_text({**point, "count": count or point.get("count")})
        row = [
            point["_zh_name"],
            data.room_names.get(point.get("room"), str(point.get("room"))),
            point_wall_text(point),
            point_dimension_text(data, point),
            height_text,
            spec,
            point_status_text(data, point),
            point_position_text(data, point),
            point["id"],
        ]
        grouped[region_index_for_point(data, point)].append(row)
    for rows in grouped:
        rows.sort(key=lambda r: (r[1], r[0]))
    return grouped


def furniture_rows(data, electric: bool | None = None) -> list[list[list[str]]]:
    """分区域家具尺寸表行（大件/固定件，与区域图标注同筛选）。

    尺寸 = DXF 外框长×深 mm；平面范围为本地坐标 x（东）/ z（南）
    区间 m，与模型坐标同口径；关联点位 = 同房间、点位圈心落在
    家具外框外扩 400mm 内的点位（点位相对家具边沿的交底核对项，
    如餐边柜上方插座、床头双控）。房间判定失败显形「待定」不猜。
    """
    grouped: list[list[list[str]]] = [[] for _ in REGIONS]
    for item in data.furniture:
        if not is_major_furniture(item):
            continue
        room = item.get("room")
        if room == "living_dining":
            idx = 1 if -item["y"] / 1000 < 6.0 else 2
        else:
            idx = next((i for i, (_n, room_ids, _c) in enumerate(REGIONS)
                        if room in room_ids), None)
        if idx is None:
            continue
        related = []
        for point in data.points.values():
            if point["id"] in data.retired or point.get("room") != room:
                continue
            if electric is not None and \
                    (str(point.get("type")) in ELECTRIC_TYPES) != electric:
                continue
            entity = data.point_entities.get(point["id"])
            if entity is None:
                continue
            if (item["x0"] - 400 <= entity["x"] <= item["x1"] + 400
                    and item["y0"] - 400 <= entity["y"] <= item["y1"] + 400):
                related.append(point["_zh_name"])
        related_text = "、".join(sorted(set(related))[:8])
        if len(set(related)) > 8:
            related_text += f" 等{len(set(related))}个"
        grouped[idx].append([
            item["name"],
            data.room_names.get(room, "待定"),
            f"{item['long_mm']}×{item['short_mm']}",
            f"x {item['x0'] / 1000:.2f}–{item['x1'] / 1000:.2f} / "
            f"z {-item['y1'] / 1000:.2f}–{-item['y0'] / 1000:.2f}",
            related_text or "—",
            furniture_position_text(data, item),
            (item["type"], round(item["x"]), round(item["y"])),
        ])
    for rows in grouped:
        rows.sort(key=lambda r: (r[1], r[0]))
    return grouped



def circuit_rows(topology: dict, points: dict) -> list[list[str]]:
    """回路表行：断路器/线径管径缺失显形「待定」，成员用中文名。"""
    rows = []
    for circuit in topology.get("circuits", []):
        members = []
        for pid in circuit.get("member_point_ids", []):
            point = points.get(pid)
            members.append(point["_zh_name"] if point else f"{pid}（配置缺失）")
        rows.append([
            f"{CIRCUIT_ZH.get(circuit['id'], circuit['id'])}\n{circuit['id']}",
            str(circuit.get("breaker") or "待定"),
            str(circuit.get("wire_size") or "待定"),
            CIRCUIT_STATUS_ZH.get(str(circuit.get("status")),
                                  str(circuit.get("status") or "待定")),
            "、".join(members) if members else "待定（无成员）",
        ])
    return rows


def unassigned_point_rows(topology: dict, points: dict) -> list[list[str]]:
    """未进强电回路的点位归属说明（弱电/开关派生/面板/缺失显形）。"""
    members = {pid for c in topology.get("circuits", [])
               for pid in c.get("member_point_ids", [])}
    switch_ids = {pid for c in topology.get("controls", [])
                  for pid in c.get("switch_point_ids", [])}
    rows = []
    for point in points.values():
        if point["id"] in members:
            continue
        ptype = str(point.get("type"))
        if ptype == "network":
            owner = "弱电箱系统（网线走地，φ25 独立管）"
        elif point["id"] in switch_ids:
            owner = "随受控灯回路（见开关控制表）"
        elif ptype == "ac_controller":
            owner = "空调/浴霸信号线（厂家深化，待定）"
        elif ptype in ("strong_panel", "weak_panel"):
            owner = "配电箱本体"
        elif ptype.startswith("switch") and "预留面板" in str(point.get("note") or ""):
            owner = "预留面板（零线预留，暂不绑定灯具）"
        elif ptype.startswith("switch"):
            owner = "待定（无控制组绑定）"
        else:
            owner = "待定（未归回路）"
        rows.append([point["_zh_name"], TYPE_LABEL.get(ptype, ptype), owner])
    rows.sort(key=lambda r: r[2])
    return rows


def control_rows(topology: dict, points: dict) -> list[list[str]]:
    """开关控制表行 + 无绑定开关/无控制灯具显形行。"""
    def name(pid):
        point = points.get(pid)
        return point["_zh_name"] if point else f"{pid}（配置缺失）"

    rows = []
    bound_switches, bound_targets = set(), set()
    for control in topology.get("controls", []):
        switches = control.get("switch_point_ids", [])
        targets = control.get("target_point_ids", [])
        bound_switches.update(switches)
        bound_targets.update(targets)
        rows.append([
            "、".join(name(s) for s in switches) or "感应器（无开关面板）",
            "、".join(name(t) for t in targets) or "待定",
            CONTROL_KIND_ZH.get(str(control.get("kind")),
                                str(control.get("kind") or "待定")),
            CIRCUIT_STATUS_ZH.get(str(control.get("status")),
                                  str(control.get("status") or "待定")),
        ])
    for point in points.values():
        if str(point.get("type")).startswith("switch") \
                and point["id"] not in bound_switches:
            reserved = "预留面板" in str(point.get("note") or "")
            rows.append([point["_zh_name"],
                         "预留面板（零线预留，暂不绑定灯具）" if reserved
                         else "待定（无控制组绑定）",
                         "预留" if reserved else "待定",
                         "已裁定" if reserved else "待定"])
        if point.get("type") in ("dome", "downlight", "ceiling_light",
                                 "night_light") \
                and point["id"] not in bound_targets:
            # 感应/触摸自控灯本就无墙开关、常带电，写「待定」会误导
            # 电工以为没定（2026-12-19 M4 后半盲审误判为未落实）。
            self_controlled = any(
                w in f"{point['_zh_name']}{point.get('note') or ''}"
                for w in ("感应", "触摸", "常带电自控", "自带光控"))
            if self_controlled:
                rows.append(["感应自控（常带电，无墙开关）",
                             point["_zh_name"], "感应", "已定"])
            else:
                rows.append(["待定（无开关绑定）", point["_zh_name"],
                             "待定", "待定"])
    return rows


def point_number_map(data, region_idx: int, electric: bool) -> dict:
    """图面点位编号：与右侧对照栏行号同序同号。"""
    rows = construction_point_rows(data, electric=electric)[region_idx]
    return {r[8]: i for i, r in enumerate(rows, start=1)}


def furniture_number_map(data, region_idx: int) -> dict:
    rows = furniture_rows(data)[region_idx]
    return {r[6]: i for i, r in enumerate(rows, start=1)}


def side_panel_sections(data, region_idx: int, electric: bool):
    """区域图右侧对照栏内容：本区点位尺寸 + 家具尺寸 + 本区纠正注记。

    原对照表与表格章的点位/家具尺寸表按区域拆进对应区域图右侧
    （2026-12-18 业主裁定删附录、对照翻阅），不再独立成页。"""
    rows = construction_point_rows(data, electric=electric)[region_idx]
    # 编号与图面点位标注前缀一一对应（2026-12-18 业主：附录配位置、
    # 光名称没用）：每行带房间+墙面方位段+距墙角/门边+高度。
    # 同墙面互注（厨房西南角开关/插座同一垂直面、同在矮柜几何中心垂线，
    # 平面不连线防冒充走线，立面小图在区域1）；编号派生，见
    # kitchen_sw_same_face_notes。
    same_face_notes = kitchen_sw_same_face_notes(data, rows) \
        if electric and region_idx == 0 else {}
    point_lines = []
    for i, r in enumerate(rows, start=1):
        spec = "" if r[5] == "—" else f" {r[5]}"
        status = "" if r[6] == "—" else f" {r[6]}"
        note = f"｜{same_face_notes[r[8]]}" if r[8] in same_face_notes else ""
        point_lines.append(
            f"{i}. {r[0]}｜{r[1]}{r[7]}｜{r[3]}｜高{r[4]}{spec}{status}{note}")
    furn = furniture_rows(data, electric=electric)[region_idx]
    furn_lines = []
    for i, r in enumerate(furn, start=1):
        related = "" if r[4] == "—" else f"｜关联:{r[4]}"
        furn_lines.append(
            f"F{i}. {r[0]}｜{r[1]}{r[5]}｜{r[2]}mm{related}")
    sections = [(f"本区{'电' if electric else '水与空调'}点位尺寸表（{len(rows)}个，高度mm）",
                 point_lines or ["无"])]
    if furn_lines:
        sections.append((f"本区家具尺寸（{len(furn)}件，长×深mm）", furn_lines))
    if electric and region_idx == 0:
        sections.append(("厨房备用线头（2026-12-18批准）", [
            "北墙每柜段、东墙灶下、岛台各留一备用线头，挂厨房普通回路；",
            "绝缘封端无裸铜，标签写明回路与用途，封柜前逐根拍照；",
            "验收核对标签与照片，无标签判不合格（check_kitchen_spare_wire_heads）。"]))
    if electric and region_idx == 3:
        sections.append(("主卧Wi-Fi落位纠正（2026-12-18，同步电工）", [
            "主卫梳妆台AP取消：主卫不做AP、不留AP位，台面不走网线；",
            "主卧网口东墙北段h0.30低位2位不变；",
            "节点入住后放北墙小桌子绿植后，网线沿墙角短截上引。"]))
    return sections


class TableSheet:
    """施工包表格页（A3 横向，与图面同页眉/横幅口径）。"""

    def __init__(self, title: str, subtitle: str, version_label: str):
        self.fig = plt.figure(figsize=(16.54, 11.69), dpi=220)
        self.fig.text(0.012, 0.962, f"邦泰璟和 701 · 水电交底图 · {title}",
                      fontproperties=FONT_B, fontsize=19)
        self.fig.text(0.012, 0.932, subtitle, fontproperties=FONT,
                      fontsize=10.5, color="#333333")
        self.fig.text(0.988, 0.962, version_label, fontproperties=FONT,
                      fontsize=10, ha="right", color="#333333")
        self.fig.patches.append(Rectangle(
            (0.012, 0.895), 0.976, 0.026, facecolor="#FFF3E0",
            edgecolor="#EF6C00", transform=self.fig.transFigure,
            clip_on=False))
        self.fig.text(0.02, 0.901,
                      "对照表与表格章解决点位定位与回路 · 走线仍为候选线（M-CAND）"
                      "非放线依据 · 槽路按走线总则现场排 · 点位施工前现场复尺",
                      fontproperties=FONT_B, fontsize=11, color="#B71C1C")
        self.fig.text(0.012, 0.02,
                      "尺寸单位 mm（高度为完成面标高）· 定位尺寸源自解算坐标"
                      "与墙段几何，与 DXF 同源 · 「待定/待核」项开槽前确认",
                      fontproperties=FONT, fontsize=9.5, color="#333333")

    def draw_table(self, headers: list[str], rows: list[list[str]],
                   col_widths: list[float], fontsize: float = 9.5):
        """col_widths 为各列占图幅宽比例（和=1）；行高按折行数自适应。"""
        left, right, top = 0.012, 0.988, 0.885
        total_w = right - left
        xs = [left]
        for w in col_widths:
            xs.append(xs[-1] + w * total_w)
        # 每列可容纳的文本单位：A3 横向 16.54in，9.5pt CJK 约 0.135in/字
        units = [w * total_w * 16.54 / (fontsize * 0.0158) for w in col_widths]
        line_h = fontsize * 0.00205
        y = top

        def draw_row(cells, bold=False, shade=None):
            nonlocal y
            wrapped = []
            for cell, max_units in zip(cells, units):
                cell_lines = []
                for part in str(cell).split("\n"):
                    cell_lines.extend(wrap_text(part, max_units))
                wrapped.append(cell_lines)
            row_h = max(len(c) for c in wrapped) * line_h + 0.006
            if shade:
                self.fig.patches.append(Rectangle(
                    (left, y - row_h), total_w, row_h, facecolor=shade,
                    edgecolor="none", transform=self.fig.transFigure,
                    clip_on=False, zorder=0))
            for i, cell_lines in enumerate(wrapped):
                for j, line in enumerate(cell_lines):
                    self.fig.text(xs[i] + 0.004,
                                  y - 0.004 - (j + 1) * line_h + line_h * 0.28,
                                  line, fontproperties=FONT_B if bold else FONT,
                                  fontsize=fontsize, va="baseline")
            self.fig.lines.append(Line2D(
                [left, right], [y - row_h, y - row_h], color="#BDBDBD",
                lw=0.6, transform=self.fig.transFigure, clip_on=False))
            y -= row_h
            return row_h

        draw_row(headers, bold=True, shade="#ECEFF1")
        for idx, row in enumerate(rows):
            draw_row(row, shade="#FAFAFA" if idx % 2 else None)
        for x in xs:
            self.fig.lines.append(Line2D(
                [x, x], [y, top], color="#BDBDBD", lw=0.6,
                transform=self.fig.transFigure, clip_on=False))
        return y


def paginate_rows(rows: list, per_page: int) -> list[list]:
    return [rows[i:i + per_page] for i in range(0, len(rows), per_page)] or [[]]


def curtain_cabinet_rows() -> list[list[str]]:
    """幕墙橱柜构造说明（2026-12-16 业主方案）：文字节点页给水电工与橱柜厂。

    口径单一真相 docs/mep-construction-guidance.md §2.7 与各点位 note；
    本页只转述构造做法，不另算几何。业主参考图不入仓、不进图集。
    """
    return [
        ["适用范围", "厨房北墙整排地柜（水槽/机器人段+洗碗机桥位+烤箱段+东北柜）贴北玻璃高窗；"
         "主卧梳妆组/客厅东低柜/书房L柜等不贴幕墙，不适用本页"],
        ["柜后空腔", "免砌墙；柜体后退幕墙/北墙完成面5–8cm（模型6cm）检修散热空腔；"
         "幕墙/铝框零打孔、零挂载，柜体只落地面与相邻柜/实体侧板"],
        ["前拆背板", "纯白防潮背板（铝蜂窝/PVC），手拧螺丝+L角码，向柜内前拆抽出；"
         "纯白便于手电巡检虫迹/水迹；背板不承重、不装插座盒"],
        ["第一阶段·水电", "硬PVC管沿防水台角部止步，管口微抬防倒灌，预留线头60–80cm包好贴标签；"
         "不立硬管、不装底盒；封槽前拍照（垃圾处理器/洗碗机/烤箱/净水四点）"],
        ["第二阶段·橱柜后", "接阻燃波纹软管至柜内固定立板/侧板，明装86防溅盒木螺丝固定，"
         "绝不装前拆活动背板；侧板盒高0.50m、净水盒高0.55m（保留理由见点位表），原装插头直插禁排插"],
        ["机器人电源", "西墙实体墙墙插保留（高0.35m），软管/保护管引至基站舱，插头不封基站背后"],
        ["密封防虫", "穿柜孔密封泥/穿线护圈封严；阴角与柜脚点蟑螂胶饵（清扫后点）；"
         "卡扣可拆踢脚线底部软胶条紧贴地面防虫"],
        ["台面收口", "台面后伸跨空腔，后沿留3–5mm伸缩缝，中性防霉耐候胶接铝框/墙面柔性收口，"
         "不顶玻璃；设后挡水条"],
        ["工序顺序", "①水电止步预留线头 ②橱柜后退5–8cm、开过线孔、配前拆背板、柜底清扫点胶饵 "
         "③柜体就位后接软管装明装盒、台面打胶收口"],
        ["备用线头", "北墙每柜段、东墙灶下、岛台各留一备用线头挂厨房普通回路；"
         "绝缘封端无裸铜、标签写明回路与用途、封柜前逐根拍照，"
         "验收核对标签与照片，无标签判不合格（2026-12-18业主批准）"],
        ["验收", "空腔宽度卷尺量、背板徒手拆装、明装盒插拔演练、密封/胶饵/踢脚/打胶逐项拍照；"
         "详见验收项 check_carp_curtain_cabinet"],
    ]

def build_table_sheets(data, version_label: str) -> dict:
    """表格章页（无附录，2026-12-18 业主裁定重组）：

    点位/家具尺寸表已拆进各区域图右侧对照栏；本函数只出
    回路与控制章（回路表/未进回路归属/开关控制表）与
    待核与开槽确认章的构造/确认表。"""
    groups = {"circuit": [], "confirm": []}
    circuits = circuit_rows(data.topology, data.points)
    pages = paginate_rows(circuits, 12)
    for page_no, page_rows in enumerate(pages, start=1):
        suffix = f"（{page_no}/{len(pages)}）" if len(pages) > 1 else ""
        sheet = TableSheet(
            f"第二章 回路与控制 · 回路表{suffix}",
            f"强电箱共 {len(circuits)} 路：断路器/线径管径源自回路配置，"
            "状态「待定」回路下单前与厂家/电工确认",
            version_label)
        sheet.draw_table(["回路", "断路器", "线径(管径)", "状态", "所带点位"],
                         page_rows, [0.20, 0.11, 0.11, 0.07, 0.51])
        groups["circuit"].append(
            (f"第二章-回路表{'-' + str(page_no) if len(pages) > 1 else ''}.png",
             sheet))

    unassigned = unassigned_point_rows(data.topology, data.points)
    pages = paginate_rows(unassigned, 36)
    for page_no, page_rows in enumerate(pages, start=1):
        suffix = f"（{page_no}/{len(pages)}）" if len(pages) > 1 else ""
        sheet = TableSheet(
            f"第二章 回路与控制 · 未进强电回路点位归属{suffix}",
            "弱电/开关派生/信号线/箱体本体不占强电箱位；「待定」项开槽前确认",
            version_label)
        sheet.draw_table(["点位", "类型", "归属"], page_rows,
                         [0.34, 0.16, 0.50])
        groups["circuit"].append(
            (f"第二章-未进回路归属{'-' + str(page_no) if len(pages) > 1 else ''}.png",
             sheet))

    controls = control_rows(data.topology, data.points)
    sheet = TableSheet(
        "第二章 回路与控制 · 开关控制表",
        "开关→受控灯具与双控/多控关系源自控制组配置；「待定」行开槽前确认绑定",
        version_label)
    sheet.draw_table(["开关点位", "受控灯具", "方式", "状态"], controls,
                     [0.34, 0.44, 0.10, 0.12])
    groups["circuit"].append(("第二章-开关控制表.png", sheet))

    sheet = TableSheet(
        "第五章 待核与开槽确认 · 幕墙橱柜构造",
        "玻璃幕墙内侧橱柜：免砌墙·后退空腔·前拆背板·双阶段水电解耦（给水电工与橱柜厂）",
        version_label)
    sheet.draw_table(["节点", "做法（口径见施工指导 §2.7）"],
                     curtain_cabinet_rows(), [0.18, 0.82], fontsize=10.5)
    groups["confirm"].append(("第五章-幕墙橱柜构造.png", sheet))

    sheet = TableSheet(
        "第五章 待核与开槽确认 · 开槽前确认",
        "以下事项未清之前相关点位不开槽；口径与交底问题清单一致",
        version_label)
    sheet.draw_table(["#", "事项", "口径/动作"],
                     [[str(i + 1), title, action]
                      for i, (title, action) in enumerate(
                          pre_slot_checklist(data))],
                     [0.04, 0.36, 0.60], fontsize=10)
    groups["confirm"].append(("第五章-开槽前确认.png", sheet))
    return groups


def pre_slot_checklist(data) -> list[tuple[str, str]]:
    """开槽前确认五项（与交底问题清单①一致）+ 待核点汇总（配置实算）。"""
    pending = [data.points[pid]["_zh_name"] for pid in sorted(data.pending_ids)]
    no_slot = [p["_zh_name"] for p in data.points.values()
               if p.get("not_for_construction")]
    pending_params = len(data.topology.get("pending_parameters", []))
    return [
        ("主卫不做AP（2026-12-18纠正，同步电工）",
         "交底时放在主卫梳妆台台面的AP取消：主卫不留AP位、台面不走网线；"
         "主卧网口东墙北段h0.30低位2位不变，Wi-Fi节点入住后放北墙"
         "小桌子绿植后，网线沿墙角短截上引"),
        ("厨房备用线头（2026-12-18批准）",
         "北墙每柜段、东墙灶下、岛台各一备用线头挂厨房普通回路；"
         "绝缘封端、标签写回路用途、封柜前拍照，无标签判不合格"),
        ("两卫 LEB 等电位未定位（OI-107）",
         "GB 55038-2025 7.4.7：交底前定端子箱位置+待联结金属构件清单；"
         "贴砖前完成并拍照，贴砖后不得补埋"),
        ("两卫浴霸插座防溅盒未声明",
         "GB 55038-2025 7.4.5：主卫/客卫浴霸插座（高2.5m）交底前补齐"
         "防溅盒声明/做法"),
        ("主卧线控面板尺寸未定（OI-104）",
         "门边面板排按 86 模数排布，线控面板非 86 模数则整排重排；"
         "该墙为剪力墙开槽受限，品牌定标后确认"),
        ("可视门铃预留未核实（OI-106）",
         "开发商门内预留仓内无记录、图上无此点；量房开箱核实后登记，"
         "核实前不预埋"),
        (f"电气待定参数（回路待定参数 {pending_params} 条）",
         "空调回路/箱体规格等交底时逐项确认哪些影响开槽与底盒预埋；"
         "回路表状态「待定」行下单前确认"),
        (f"待核点位 {len(pending)} 个（尺寸表标「待核」）",
         "、".join(pending) if pending else "无"),
        (f"禁开槽点位 {len(no_slot)} 个（尺寸表标「禁开槽」）",
         "、".join(no_slot) if no_slot else "无"),
        ("走线口径",
         "全部路线为候选线（M-CAND）非放线依据；电线水管尽量走地，"
         "弱电不走吊顶；穿墙共孔按问题清单（阳台南墙墙脚三管共孔、"
         "冷凝共孔、客卫西墙砌体套管），剪力墙禁横槽"),
    ]


def _legend_line_entries(discs):
    return [("line", DISCIPLINES[d][0], DISCIPLINES[d][1], 2.2) for d in discs]


def _legend_point_entries(layers):
    return [("circle", POINT_STYLE[l][0], POINT_STYLE[l][1], 1.7) for l in layers]


def _legend_route_entries():
    """粗/细/虚线语义（分系统与全线区域图共用）。"""
    return [
        ("line", "#424242", "粗实线＝干线（带中文名）", ROUTE_LINEWIDTHS["trunk"]),
        ("line", "#424242", "细实线＝支线（不逐条标名）", ROUTE_LINEWIDTHS["branch"]),
        ("dashed_circle", "#616161", "虚线圈＝待核点位", 1.7),
        ("text", "#B71C1C", "管线实线均为候选线·非放线依据", 0),
        ("dashed_line", "#757575", "底图虚线＝待拆/回填/吊顶边线", 1.2),
    ]


def _legend_label_entry():
    return ("text", "#333333", "标注＝编号.中文名＋高Xm＋×N位，编号对应右侧对照栏行号", 0)


def _legend_leader_entry():
    """标注引线图例：线样/颜色/线宽与图面引线同源（LEADER_*）。"""
    return ("dotted_line", LEADER_COLOR, "灰细线＝标注引线，非管线",
            LEADER_LINEWIDTH)


def build_sheets(data: BriefingData, mode: str, version_label: str,
                 style: str = "points", construction: bool = True):
    sheets = []  # (文件名, Sheet)
    electric_sheets, water_sheets, system_sheets = [], [], []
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
                title = f"第一章 插座与电点位 · 区域{idx} {region_name}"
                subtitle = ("交底核对主图：点位中文名+家具尺寸——插座开关灯位中文名"
                            "+高度+位数（环色分专业），零走线；"
                            "走线见分系统图")
            else:
                title = f"第一章 插座与电点位 · 区域{idx} {region_name}"
                subtitle = "强电/弱电走线（候选线）+ 插座开关灯位中文名与高度"
            sheet = Sheet(data, title, subtitle, bounds, version_label,
                          side_panel=construction)
            sheet.draw_base(furniture="faint" if points_style else True,
                            quiet_walls=points_style)
            furn_n = sheet.draw_furniture_labels(
                room_ids, z_clip,
                numbers=furniture_number_map(data, idx - 1)
                if construction else None)
            sheet.draw_cutout_labels()
            sheet.draw_routes(["strong_power", "weak_power"], room_ids,
                              style=style)
            n = sheet.draw_points(["E-POWER", "E-SWITCH", "E-LIGHT"],
                                  room_ids, label_all=True,
                                  point_radius=68 if points_style else 48,
                                  fontsize=8.5 if points_style else 8,
                                  numbers=point_number_map(data, idx - 1, True)
                                  if construction else None)
            if points_style:
                legend = (_legend_point_entries(
                              ("E-POWER", "E-SWITCH", "E-LIGHT"))
                          + [("dashed_circle", "#616161",
                              "虚线圈＝待核点位", 1.7),
                             ("line", "#212121", "墙体", 1.7),
                             ("line", "#2F6FB2", "玻璃幕墙", 1.4),
                             _legend_label_entry(),
                             _legend_leader_entry(),
                             ("line", "#9E9E9E",
                              "灰框＝家具外廓，中心标长×深mm", 0.9),
                             ("dashed_line", "#757575",
                              "底图虚线＝待拆/回填/吊顶边线", 1.2),
                             ("text", "#333333",
                              "本图零走线，干线/支线见分系统图", 0)])
                note = (f"本区标注点位 {n} 个、家具尺寸 {furn_n} 件（长×深mm，椅凳小件不标）。纯点位图，零走线；低位线"
                        "走地面、高位与空调供电走顶，支线走法现场交底"
                        "定，端到端走线总览见分系统·电气图。")
                scale_note = "点位图：零走线，走线见分系统图"
            else:
                legend = (_legend_line_entries(
                              ("strong_power", "weak_power"))
                          + _legend_point_entries(
                              ("E-POWER", "E-SWITCH", "E-LIGHT"))
                          + _legend_route_entries()
                          + [("line", "#212121", "墙体", 1.7),
                             ("line", "#2F6FB2", "玻璃幕墙", 1.4),
                             _legend_label_entry(),
                             _legend_leader_entry()])
                note = (f"本区标注点位 {n} 个。低位线走地面、高位与空调"
                        "供电走顶，以现场交底放线为准；跨区干线在本图"
                        "裁切窗内连续显示。")
                scale_note = "干线带中文名、支线不逐条标名"
            if construction and points_style and idx == 1:
                # 西南角同墙面同垂线立面小图并入区域1页（对照表互注
                # 同步，平面两点不连线防冒充走线）
                sheet.draw_kitchen_sw_elevation(
                    point_number_map(data, idx - 1, True))
            if construction:
                sheet.draw_side_panel(
                    f"对照表 · 区域{idx} {region_name}",
                    side_panel_sections(data, idx - 1, electric=True))
            sheet.footer(legend, note, scale_note=scale_note)
            electric_sheets.append(
                (f"第一章-区域{idx}-{region_name}-插座电点位.png", sheet))
            # 水与空调图
            discs = ["water_supply", "drainage", "refrigerant", "condensate",
                     "supply_air", "return_air", "kitchen_exhaust", "gas", "flue"]
            if points_style:
                title = f"第三章 水与空调点位 · 区域{idx} {region_name}"
                subtitle = ("交底核对主图：点位中文名+家具尺寸——水点与空调设备"
                            "中文名+高度，零走线；走线见分系统图")
            else:
                title = f"第三章 水与空调点位 · 区域{idx} {region_name}"
                subtitle = ("给排水/冷媒/冷凝/送回风/排烟燃气（候选线）"
                            "+ 水点与空调设备")
            sheet = Sheet(data, title, subtitle, bounds, version_label,
                          side_panel=construction)
            sheet.draw_base(furniture="faint" if points_style else True,
                            quiet_walls=points_style)
            furn_n = sheet.draw_furniture_labels(
                room_ids, z_clip,
                numbers=furniture_number_map(data, idx - 1)
                if construction else None)
            sheet.draw_cutout_labels()
            sheet.draw_routes(discs, room_ids, style=style)
            n = sheet.draw_points(["P-POINTS", "M-HVAC"], room_ids,
                                  label_all=True,
                                  point_radius=68 if points_style else 48,
                                  fontsize=8.5 if points_style else 8,
                                  numbers=point_number_map(data, idx - 1, False)
                                  if construction else None)
            if points_style:
                legend = (_legend_point_entries(("P-POINTS", "M-HVAC"))
                          + [("dashed_circle", "#616161",
                              "虚线圈＝待核点位", 1.7),
                             ("line", "#212121", "墙体", 1.7),
                             ("line", "#2F6FB2", "玻璃幕墙", 1.4),
                             _legend_label_entry(),
                             _legend_leader_entry(),
                             ("line", "#9E9E9E",
                              "灰框＝家具外廓，中心标长×深mm", 0.9),
                             ("dashed_line", "#757575",
                              "底图虚线＝待拆/回填/吊顶边线", 1.2),
                             ("text", "#333333",
                              "本图零走线，干线/支线见分系统图", 0)])
                note = (f"本区标注点位 {n} 个、家具尺寸 {furn_n} 件（长×深mm，椅凳小件不标）。纯点位图，零走线；水点多"
                        "为抽象点（禁开槽，待 SKU 与量房定位），排水"
                        "坡度与立管位置现场复核，端到端走线总览见"
                        "分系统·给排水/空调图。")
                scale_note = "点位图：零走线，走线见分系统图"
            else:
                legend = (_legend_line_entries(discs)
                          + _legend_point_entries(("P-POINTS", "M-HVAC"))
                          + _legend_route_entries()
                          + [_legend_label_entry(),
                             _legend_leader_entry()])
                note = (f"本区标注点位 {n} 个。水点多为抽象点（禁开槽，"
                        "待 SKU 与量房定位）；排水坡度与立管位置现场复核。")
                scale_note = "干线带中文名、支线不逐条标名"
            if construction:
                sheet.draw_side_panel(
                    f"对照表 · 区域{idx} {region_name}",
                    side_panel_sections(data, idx - 1, electric=False))
            sheet.footer(legend, note, scale_note=scale_note)
            water_sheets.append(
                (f"第三章-区域{idx}-{region_name}-水与空调.png", sheet))
    if mode in ("system", "all"):
        for name, discs, layers in SYSTEM_SHEETS:
            sheet = Sheet(data, f"第四章 分系统走线 · {name}",
                          "走线总览（端到端全路线）：干线粗实线+中文名、支线细实线不标注；"
                          "逐点位中文名与高度见分区域点位图",
                          whole, version_label)
            sheet.draw_base()
            sheet.draw_routes(discs, style="full")
            n = sheet.draw_points(layers, label_all=False)
            sheet.footer(
                _legend_line_entries(discs)
                + _legend_point_entries(layers)
                + _legend_route_entries()
                + [("dot", "#424242", "实心圆点＝串联/需求节点", 0),
                   _legend_label_entry(),
                   _legend_leader_entry(),
                   ("line", "#212121", "墙体", 1.7)],
                f"关键点标注 {n} 个；支线细实线不逐条标名，完整点位见"
                "分区域点位图与 DXF。实心圆点=串联/需求节点（无点位"
                "符号的线头落点）。")
            system_sheets.append((f"第四章-分系统-{name}.png", sheet))
        # 待核章
        sheet = Sheet(data, "第五章 待核与开槽确认 · 待核点位图",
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
        sheet.footer([("dashed_circle", "#616161",
                       "虚线圈＝待核设备点", 1.7),
                      ("cross_circle", "#9E9E9E",
                       "灰圈打叉＝退役/不施工点位", 1.7),
                      ("line", "#BDBDBD", "墙体/房间（淡显）", 1.4),
                      _legend_label_entry(),
                      _legend_leader_entry()],
                     f"待核设备点共 {len(names)} 个：空调厂家图、立管实测、"
                     "检修口定位确认后才能转施工依据。"
                     f"退役/不施工点位 {retired_drawn} 个（灰圈打叉）："
                     "以下点位不施工，勿开槽，已从区域/分系统图剔除。")
        system_sheets.append(("第五章-待核点位图.png", sheet))
    # 章节重组（2026-12-18 业主裁定）：删附录；插座集中成章不再与
    # 水路穿插；点位/家具尺寸表在各区域图右侧对照栏。
    table_groups = build_table_sheets(data, version_label) if construction \
        else {"circuit": [], "confirm": []}
    pending_sheets = [sh for sh in system_sheets if sh[0].startswith("第五章")]
    route_sheets = [sh for sh in system_sheets if sh[0].startswith("第四章")]
    chapters = [
        ("第一章 插座与电点位", electric_sheets,
         "分区域电点位图（零走线），右侧对照本区点位/家具尺寸表"),
        ("第二章 回路与控制", table_groups["circuit"],
         "回路表 / 未进回路归属 / 开关控制表"),
        ("第三章 水与空调点位", water_sheets,
         "分区域水与空调点位图（零走线），右侧对照尺寸表"),
        ("第四章 分系统走线", route_sheets,
         "电气 / 给排水 / 空调与排烟燃气端到端走线总览（候选线）"),
        ("第五章 待核与开槽确认", pending_sheets + table_groups["confirm"],
         "待核点位图 / 幕墙橱柜构造 / 开槽前确认"),
    ]
    chapters = [(t, sh, d) for t, sh, d in chapters if sh]
    if mode == "all" and chapters:
        cover = TableSheet(
            "目录",
            "无附录：尺寸表在各区域图右侧对照栏；插座集中第一章，"
            "不再与水路穿插",
            version_label)
        rows, page_no = [], 2
        for title, chapter_sheets, desc in chapters:
            rows.append([title, f"第{page_no}–{page_no + len(chapter_sheets) - 1}页",
                         desc])
            page_no += len(chapter_sheets)
        cover.draw_table(["章节", "页码", "内容"], rows,
                         [0.30, 0.14, 0.56], fontsize=11)
        sheets.append(("00-目录.png", cover))
    for _title, chapter_sheets, _desc in chapters:
        sheets.extend(chapter_sheets)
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
    parser.add_argument("--construction", action=argparse.BooleanOptionalAction,
                        default=True,
                        help="对照表与表格章（点位尺寸表/回路表/开关控制表/"
                             "开槽前确认，默认开；--no-construction 关闭）")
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
                          style=args.style, construction=args.construction)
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
