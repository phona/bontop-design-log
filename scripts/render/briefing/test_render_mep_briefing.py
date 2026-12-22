#!/usr/bin/env python3
"""render_mep_briefing 纯函数冒烟测试（中文名提炼 / 区域 / 图层映射）。

跑法：PYTHONPATH=<user-site> python3 -m unittest \
  scripts.render.briefing.test_render_mep_briefing
或在仓根：python3 scripts/render/briefing/test_render_mep_briefing.py
"""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from render_mep_briefing import (  # noqa: E402
    CONFIG_FILES, REGIONS, BriefingData, clean_route_segments,
    discipline_of_layer, free_end_nodes,
    extract_point_name, group_point_entities, group_route_entities,
    is_leader_line, is_pending_point, is_spine, is_trunk,
    orthogonalize_segment, retired_reason,
    circuit_rows, control_rows, endpoint_labels, parse_point_text,
    read_configs, resolve_label_height_count, short_route_name,
    unassigned_point_rows, wall_dimension_text, wrap_text,
    ROUTE_ALPHAS, ROUTE_LINEWIDTHS,
    LEADER_COLOR, LEADER_LINESTYLE, LEADER_LINEWIDTH,
    LabelPlacer, Sheet, check_leader_anchor, estimate_text_size_mm,
    leader_anchor_for_bbox, measure_text_size_mm,
    _legend_label_entry, _legend_leader_entry,
    _legend_line_entries, _legend_point_entries, _pending_name,
    _legend_route_entries, room_label_anchor, _dedupe_label,
    furniture_label_text, furniture_rows, furniture_zh_name,
    group_furniture_entities, is_major_furniture,
)

ROOT = Path(__file__).resolve().parents[3]


class TestChineseNames(unittest.TestCase):
    def test_note_head_extraction(self):
        name, fallback = extract_point_name(
            {"id": "sock_fridge_living", "type": "socket",
             "note": "冰箱专用插座·客餐厅西侧概念位（2026-10-16 业主确认）"},
            "客餐厅")
        self.assertEqual(name, "冰箱专用插座")
        self.assertFalse(fallback)

    def test_decision_prefix_stripped(self):
        name, fallback = extract_point_name(
            {"id": "sock_kitchen_dishwasher", "type": "socket",
             "note": "2026-12-16 业主裁定 A 方案（烤箱搬到北墙）：洗碗机固定插座改挂新位"},
            "厨房")
        self.assertIn("洗碗机", name)
        self.assertFalse(fallback)

    def test_fallback_room_type(self):
        name, fallback = extract_point_name(
            {"id": "faucet_mbath_vanity", "type": "faucet",
             "note": "2026-12-04 迭代：浴室柜加长到 1.50m，龙头随盆移位"},
            "主卫")
        self.assertTrue(fallback)
        self.assertIn("主卫", name)
        self.assertIn("龙头", name)

    def test_dishwasher_not_washer(self):
        name, _ = extract_point_name(
            {"id": "sock_kitchen_dishwasher", "type": "socket", "note": ""},
            "厨房")
        self.assertIn("洗碗机", name)
        self.assertNotIn("洗衣机", name)


    def test_fallback_no_duplicate_type_word(self):
        name, _ = extract_point_name(
            {"id": "toilet_mbath", "type": "toilet", "note": "2026-12-04 南移"},
            "主卫")
        self.assertEqual(name, "主卫马桶")
        name, _ = extract_point_name(
            {"id": "gas_connection_water_heater", "type": "gas_connection",
             "note": "KL7PRO 燃气接口锚点"},
            "生活阳台")
        self.assertEqual(name, "生活阳台燃气接口")

    def test_waterbar_s1_dedicated_not_generic_row(self):
        # 2026-12-17 Gemini 评审：S1 专线不得标成「通用排插座」——
        # note 后文「业主裁定：通用排」曾被前缀剥离误当本名。
        _geo, point_lists, _coord, _topo = read_configs(ROOT)
        points = {p["id"]: p for lst in point_lists for p in lst}
        name, _ = extract_point_name(points["sock_waterbar_s1"], "客餐厅")
        self.assertEqual(name, "水吧S1专线插座")
        name, _ = extract_point_name(points["switch_gbath_light"], "主走廊")
        self.assertEqual(name, "客卫镜柜面光开关")
        name, _ = extract_point_name(points["light_gbath_mirror"], "客卫")
        self.assertEqual(name, "客卫镜柜面光电源")
        name, _ = extract_point_name(points["light_mbath_mirror"], "主卫")
        self.assertEqual(name, "主卫镜柜面光电源")

    def test_region56_and_switch_labels_no_process_names(self):
        # 2026-12-19：过程名/英文代号/重名不得上图（业主追加、NP-1、
        # 台盆移、双控同名多行、bed_200 英文家具名）。
        _geo, point_lists, _coord, _topo = read_configs(ROOT)
        points = {p["id"]: p for lst in point_lists for p in lst}
        expect = {
            "net_parent": "书房书桌网口",
            "sock_child_desk": "儿童房西北角通用插座",
            "sock_gbath_vanity": "客卫台盆插座（西位）",
            "sock_gbath_vanity_2": "客卫台盆插座（东位）",
            "night_guest_bed_side": "客房床沿起夜灯",
            "night_guest_head": "客房床头起夜灯",
            "switch_guest_bed": "客房床头南侧双控开关",
            "switch_guest_bed_n": "客房床头北侧双控开关",
            "switch_living_entrance": "玄关三键开关（1玄关走廊/2餐灯/3客厅）",
            "switch_living_corridor": "走廊三键开关（1走廊玄关/2餐灯/3客厅）",
            "sock_kitchen_disposer": "垃圾处理器预留插座",
        }
        for pid, want in expect.items():
            name, _ = extract_point_name(points[pid], "")
            self.assertEqual(name, want, pid)
        self.assertEqual(furniture_zh_name("bed_200"), "床")

    def test_no_redundant_type_tokens_in_real_config(self):
        # 同组标签去冗余：线控器线控面板 / 双控双控 / 开关双控开关
        _geo, point_lists, _coord, _topo = read_configs(ROOT)
        rooms = {r["id"]: r.get("name", r["id"]) for r in _geo["rooms"]}
        for lst in point_lists:
            for point in lst:
                name, _ = extract_point_name(
                    point, rooms.get(point.get("room"), ""))
                for token in ("线控", "双控", "开关", "插座", "面板"):
                    self.assertLess(
                        name.count(token), 2,
                        f"{point['id']} 标签冗余: {name}")
        self.assertEqual(_dedupe_label("客厅空调线控器线控面板"),
                         "客厅空调线控器")
        self.assertEqual(_dedupe_label("客厅灯光双控双控开关"),
                         "客厅灯光双控开关")

    def test_room_label_anchor_avoids_point_circle(self):
        # 区域1原型：「生活阳台 2.6㎡」面积数字被吸顶灯圆压住读成 3.6
        text = "生活阳台 2.6㎡"
        x, y = 2000, -3000
        # 点位圆落在文本盒内（压住面积段）
        centers = [(x + len(text) * 260 - 300, y + 200)]
        lx, ly = room_label_anchor(x, y, text, centers,
                                   view=(0, 12000, -6000, 0))
        w = len(text) * 260
        self.assertFalse(
            lx - 200 < centers[0][0] < lx + w + 200
            and ly - 200 < centers[0][1] < ly + 420 + 200,
            "房间标签仍压点位圆")
        # 无冲突时原位不动
        self.assertEqual(
            room_label_anchor(x, y, text, [(9000, -500)],
                              view=(0, 12000, -6000, 0)), (x, y))

    def test_pending_name_legacy_study_is_guest_room(self):
        self.assertIn("客房", _pending_name("supply_study"))
        self.assertNotIn("书房", _pending_name("supply_study"))
        self.assertIn("书房", _pending_name("supply_parent"))


class TestRoutesAndLayers(unittest.TestCase):
    def test_discipline_layers(self):
        self.assertEqual(discipline_of_layer("M-CAND-E"), "strong_power")
        self.assertEqual(discipline_of_layer("M-ROUTE-SA"), "supply_air")
        self.assertEqual(discipline_of_layer("M-CAND-EX"), "kitchen_exhaust")
        self.assertIsNone(discipline_of_layer("M-CAND"))
        self.assertIsNone(discipline_of_layer("A-WALL"))

    def test_trunk_and_short_name(self):
        route = {"id": "strong-main", "layer": "strong_power",
                 "label": "强电主干改走地面（2026-12-09）"}
        self.assertTrue(is_trunk(route))
        self.assertEqual(short_route_name(route), "强电主干")
        branch = {"id": "x", "layer": "strong_power",
                  "label": "生活阳台灯供电自干线直供"}
        self.assertFalse(is_trunk(branch))


class _FakeEnt:
    """group_route_entities 只读 dxf.layer / dxf.text / dxftype()。"""

    def __init__(self, layer, kind, text="", center=(0, 0),
                 insert=(0, 0), height=100, start=(0, 0), end=(0, 0)):
        self._kind = kind

        class _Pt:
            pass

        class _Dxf:
            pass

        self.dxf = _Dxf()
        self.dxf.layer = layer
        self.dxf.text = text
        self.dxf.height = height
        for attr, (px, py) in (("center", center), ("insert", insert),
                               ("start", start), ("end", end)):
            pt = _Pt()
            pt.x, pt.y = px, py
            setattr(self.dxf, attr, pt)

    def dxftype(self):
        return self._kind


class TestPointsStyle(unittest.TestCase):
    def test_spine_excludes_weak_home_runs(self):
        # 弱电逐点 home-run 不是脊柱，点位图只留网口点位
        weak = {"id": "weak-floor-child", "layer": "weak_power",
                "label": "弱电走地"}
        self.assertTrue(is_trunk(weak))
        self.assertFalse(is_spine(weak))
        strong = {"id": "strong-main", "layer": "strong_power",
                  "label": "强电主干改走地面"}
        self.assertTrue(is_spine(strong))
        branch = {"id": "strong-floor-x", "layer": "strong_power",
                  "label": "走地支线"}
        self.assertFalse(is_spine(branch))

    def test_group_route_entities_by_dxf_order(self):
        # DXF 逐路线写：线段… → 路线文字；升降/支撑文字不切组
        ents = [
            _FakeEnt("M-CAND-E", "LINE"),
            _FakeEnt("M-CAND-E", "CIRCLE"),
            _FakeEnt("M-CAND-E", "TEXT", "H0.02↑↓2.55"),
            _FakeEnt("M-CAND-E", "LINE"),
            _FakeEnt("M-CAND-E", "TEXT", "strong-main φ60 H1.65→2.55"),
            _FakeEnt("M-CAND-E", "CIRCLE"),  # 支撑站圈，不进下一组
            _FakeEnt("M-CAND-E", "TEXT", "strong-main:S1"),
            _FakeEnt("M-CAND-W", "LINE"),
            _FakeEnt("M-CAND-W", "TEXT", "weak-ap φ20 H2.70"),
            _FakeEnt("A-WALL", "LINE"),  # 非管线层忽略
        ]
        groups = group_route_entities(ents, {"strong-main", "weak-ap"})
        self.assertEqual(len(groups["strong-main"]), 2)
        self.assertEqual(len(groups["weak-ap"]), 1)

    def test_group_point_entities_pairs_circle_with_text(self):
        ents = [
            _FakeEnt("E-POWER", "CIRCLE", center=(100, 200)),
            _FakeEnt("E-POWER", "LINE"),  # 引线不切组
            _FakeEnt("E-POWER", "TEXT", "sock_a 客厅 socket H0.3"),
            _FakeEnt("E-LIGHT", "CIRCLE", center=(300, 400)),
            _FakeEnt("E-LIGHT", "TEXT", "light_a 客厅 dome H2.5"),
        ]
        grouped = group_point_entities(ents, ["E-POWER", "E-LIGHT"])
        self.assertEqual([(g["pid"], g["x"], g["y"]) for g in grouped],
                         [("sock_a", 100, 200), ("light_a", 300, 400)])

    def test_real_dxf_route_grouping_coverage(self):
        dxf = ROOT / "tmp/capture/house-dxf-export.dxf"
        if not dxf.is_file():
            self.skipTest("DXF 未导出，先跑 npm run export:dxf")
        data = BriefingData(dxf)
        grouped = [rid for rid, lines in data.route_lines.items() if lines]
        # DXF 导出顺序若变，分组覆盖率会塌——钉住接近全覆盖
        self.assertGreaterEqual(len(grouped), int(len(data.routes) * 0.95))


def _seg(coords, disc="strong_power"):
    return {"disc": disc, "coords": coords}


class TestSpikeCleanup(unittest.TestCase):
    """2026-12-16 业主：「还是有突然出来的尖刺」——斜段/短桩清理（分系统图）。"""

    def test_orthogonalize_diagonal_segment(self):
        # 客卫东侧斜刺原型：竖向主段带 180mm 横向漂移
        pts = orthogonalize_segment(6700, -4075, 6520, -3065)
        self.assertEqual(pts[0], (6700, -4075))
        self.assertEqual(pts[-1], (6520, -3065))
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            self.assertTrue(ax == bx or ay == by, "折线段必须横平竖直")
        # 横向主段同理；本已正交的不动
        pts = orthogonalize_segment(0, 0, 1000, 44)
        self.assertEqual(pts, [(0, 0), (1000, 0), (1000, 44)])
        self.assertEqual(orthogonalize_segment(0, 0, 0, 500),
                         [(0, 0), (0, 500)])

    def test_isolated_short_stub_dropped_chain_kept(self):
        stub = _seg((0, 0, 0, 133))                      # 孤立短桩
        chain_pre = _seg((1000, -900, 1000, 0))
        chain_a = _seg((1000, 0, 1200, 0))               # 链内短连接段
        chain_b = _seg((1200, 0, 1200, 900))
        kept = clean_route_segments(
            [stub, chain_pre, chain_a, chain_b], {})
        self.assertEqual(kept, [chain_pre, chain_a, chain_b])
        # 短段接点位则保留（点位引出段）
        to_point = _seg((0, 0, 0, 133))
        kept = clean_route_segments(
            [to_point], {"strong_power": [(0, 133)]})
        self.assertEqual(kept, [to_point])

    def test_duplicate_segments_drawn_once(self):
        seg = _seg((0, 0, 0, 1000))
        dup = _seg((0, 0, 0, 1000))
        kept = clean_route_segments([seg, dup], {})
        self.assertEqual(len(kept), 1)

    def test_duplicate_keeps_widest(self):
        # 共段先到支线细线、后到干线粗线，图面必须按干线画
        branch = {**_seg((0, 0, 0, 1000)), "lw": 0.6}
        trunk = {**_seg((0, 0, 0, 1000)), "lw": 2.6}
        kept = clean_route_segments([branch, trunk], {})
        self.assertEqual(kept, [trunk])


class TestFreeEnds(unittest.TestCase):
    """2026-12-16 业主指分系统图：「路线怎么还有这个问题？」——
    DXF 标注引线与管线同图层被当管线画，线头悬空。"""

    def test_leader_line_detected_and_excluded_from_grouping(self):
        # 引线特征：紧跟 TEXT、一端落在 (insert.x-0.2h, insert.y+h/2)
        text = _FakeEnt("M-CAND-E", "TEXT", "strong-main φ60 H1.65",
                        insert=(1000, 2000), height=100)
        leader = _FakeEnt("M-CAND-E", "LINE",
                          start=(0, 0), end=(980, 2050))
        route_seg = _FakeEnt("M-CAND-E", "LINE",
                             start=(0, 0), end=(0, 1000))
        self.assertTrue(is_leader_line(text, leader))
        self.assertFalse(is_leader_line(text, route_seg))
        self.assertFalse(is_leader_line(route_seg, leader))
        # 分组：上一条路线的引线不许污染下一条路线
        ents = [
            _FakeEnt("M-CAND-E", "LINE", start=(0, 0), end=(0, 1000)),
            text,
            leader,
            _FakeEnt("M-CAND-E", "LINE", start=(500, 0), end=(500, 900)),
            _FakeEnt("M-CAND-E", "TEXT", "strong-ac φ25 H2.55",
                     insert=(3000, 0), height=100),
        ]
        groups = group_route_entities(ents, {"strong-main", "strong-ac"})
        self.assertEqual(len(groups["strong-main"]), 1)
        self.assertEqual(len(groups["strong-ac"]), 1)

    def test_free_end_nodes(self):
        # 落点位圈的线头不算自由端；T 接不算；内联节点算
        segs = [
            _seg((0, 0, 0, 1000)),            # 上端落点位 (0,1000)
            _seg((2000, 0, 2000, 1000)),      # 两端悬空（内联节点）
            _seg((0, 500, 900, 500)),         # 左端 T 接第一段
        ]
        nodes = free_end_nodes(segs, [(0, 1000)])
        self.assertEqual(sorted((x, y) for _d, x, y in nodes),
                         [(0, 0), (900, 500), (2000, 0), (2000, 1000)])



class TestDxfPointText(unittest.TestCase):
    def test_parse_height_and_count(self):
        pid, height, count = parse_point_text(
            "sock_fridge_living 客餐厅 socket H2.02 east "
            "dedicated_always_on 待核")
        self.assertEqual(pid, "sock_fridge_living")
        self.assertEqual(height, 2.02)
        self.assertIsNone(count)
        _pid, height, count = parse_point_text(
            "sock_living_tv 客餐厅 socket H0.3 x4 east ordinary_power_living 待核")
        self.assertEqual((height, count), (0.3, 4))

    def test_parse_without_height(self):
        self.assertEqual(parse_point_text("outdoor_a2"),
                         ("outdoor_a2", None, None))
        _pid, height, _count = parse_point_text(
            "toilet_mbath 主卫 toilet west 抽象点-禁止开槽待SKU")
        self.assertIsNone(height)

    def test_dxf_height_wins_over_stale_config(self):
        # 2026-12-16 跨分支 bug：DXF 已是 H2.02，当前仓 config 还是 0.5，
        # 标注必须按 DXF 且报不一致，不能静默标错。
        height, _count, mismatch = resolve_label_height_count(
            {"height": 0.5, "count": 1},
            "sock_fridge_living 客餐厅 socket H2.02 east "
            "dedicated_always_on 待核")
        self.assertEqual(height, 2.02)
        self.assertTrue(mismatch)

    def test_config_fallback_when_dxf_has_no_height(self):
        height, count, mismatch = resolve_label_height_count(
            {"height": 1.05, "count": 2}, "faucet_x 主卫 faucet west 抽象点")
        self.assertEqual((height, count, mismatch), (1.05, 2, False))


class TestConfigRoot(unittest.TestCase):
    def _copy_configs(self, dest: Path):
        for fname in CONFIG_FILES:
            target = dest / fname
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / fname, target)

    def test_read_configs_from_other_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._copy_configs(root)
            # 模拟另一分支：冰箱插座高度改 2.02，其余不变
            elec_path = root / "config/electrical.yaml"
            points = yaml.safe_load(elec_path.read_text(encoding="utf-8"))
            for point in points:
                if point["id"] == "sock_fridge_living":
                    point["height"] = 2.02
            elec_path.write_text(
                yaml.safe_dump(points, allow_unicode=True), encoding="utf-8")
            _geometry, point_lists, _coord, _topo = read_configs(root)
            fridge = next(p for lst in point_lists for p in lst
                          if p["id"] == "sock_fridge_living")
            self.assertEqual(fridge["height"], 2.02)

    def test_read_configs_missing_files_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(FileNotFoundError) as ctx:
                read_configs(Path(tmp))
            self.assertIn("config/electrical.yaml", str(ctx.exception))


class TestRegions(unittest.TestCase):
    def test_region_rooms_exist_and_bounds(self):
        dxf = ROOT / "tmp/capture/house-dxf-export.dxf"
        if not dxf.is_file():
            self.skipTest("DXF 未导出，先跑 npm run export:dxf")
        data = BriefingData(dxf)
        for _name, room_ids, _clip in REGIONS:
            for rid in room_ids:
                self.assertIn(rid, data.rooms)
            x0, x1, y0, y1 = data.region_bounds(room_ids)
            self.assertLess(x0, x1)
            self.assertLess(y0, y1)


class TestRetiredPoints(unittest.TestCase):
    def test_retired_phrases(self):
        self.assertIsNotNone(retired_reason(
            {"note": "2026-12-04 退役：本备用位不接入一期、不施工"}))
        self.assertIsNotNone(retired_reason(
            {"note": "入户花园不做给排水，本点退场、不施工（标退役）"}))
        self.assertIsNotNone(retired_reason(
            {"note": "增压泵预留位（不装、只预留，reserve-only）"}))

    def test_no_false_positives(self):
        # 旧路线退役、开关保留为预留面板：点位本体要施工，不得剔除
        self.assertIsNone(retired_reason(
            {"note": "灯带点位退场，供电路线一并退役。本开关保留为预留面板"}))
        self.assertIsNone(retired_reason(
            {"note": "旧沿位 1.055 作废。新位 h=1.0，带防溅盒"}))
        self.assertIsNone(retired_reason({"note": "冰箱专用插座"}))

    def test_pending_point(self):
        self.assertTrue(is_pending_point(
            {"status": "pending", "note": "洗衣机插座，待选型"}))
        self.assertFalse(is_pending_point(
            {"status": "inferred", "note": "冰箱专用插座"}))
        self.assertFalse(is_pending_point(
            {"status": "pending",
             "note": "本备用位不接入一期、不施工"}))

    def test_real_config_retired_set(self):
        _geo, point_lists, _coord, _topo = read_configs(ROOT)
        retired = {p["id"] for lst in point_lists for p in lst
                   if retired_reason(p) is not None}
        # 模型清理前兜底清单；点位从模型删除后此断言随之收窄
        self.assertLessEqual(retired, {
            "sock_living_robot", "faucet_garden", "drain_garden",
            "pump_booster_reserve"})
        pending = {p["id"] for lst in point_lists for p in lst
                   if is_pending_point(p)}
        self.assertFalse(pending & retired)


class TestConstructionPack(unittest.TestCase):
    def test_wall_dimension_nearest_corner(self):
        # 主卧网口实算：w_mb_east 长 4.38m，along=0.45 → 距北端墙角 450
        self.assertEqual(
            wall_dimension_text(0.45, 4.38, "北端", "南端"),
            "距北端墙角 450")
        self.assertEqual(
            wall_dimension_text(4.0, 4.38, "北端", "南端"),
            "距南端墙角 380")

    def test_wall_dimension_door_edge_closer(self):
        # 门洞区间 [1.0, 1.9]，点位 along=2.1 → 距门洞边 200（比墙角近）
        self.assertEqual(
            wall_dimension_text(2.1, 5.0, "西端", "东端",
                                openings=[(1.0, 1.9, "门洞")]),
            "距门洞边 200")

    def test_endpoint_labels(self):
        self.assertEqual(endpoint_labels((4.2654, 5.23), (4.2654, 9.61)),
                         ("北端", "南端"))
        self.assertEqual(endpoint_labels((7.4, 1.4), (10.9, 1.4)),
                         ("西端", "东端"))

    def test_circuit_rows_missing显形(self):
        topology = {"circuits": [
            {"id": "lighting_living_dining", "breaker": "C16A+漏保",
             "wire_size": "1.5mm²(φ16)", "status": "confirmed",
             "member_point_ids": ["light_a", "ghost"]},
            {"id": "new_circuit", "status": "pending",
             "member_point_ids": []},
        ]}
        points = {"light_a": {"id": "light_a", "_zh_name": "客厅主灯"}}
        rows = circuit_rows(topology, points)
        self.assertIn("客餐厅照明", rows[0][0])
        self.assertIn("客厅主灯", rows[0][4])
        self.assertIn("ghost（配置缺失）", rows[0][4])
        self.assertEqual(rows[1][1], "待定")  # 断路器缺失显形
        self.assertEqual(rows[1][2], "待定")  # 线径缺失显形
        self.assertIn("待定", rows[1][4])

    def test_control_rows_missing显形(self):
        topology = {"controls": [
            {"id": "c1", "kind": "switch_2way", "status": "proposed",
             "switch_point_ids": ["sw_a", "sw_b"],
             "target_point_ids": ["light_a"]},
        ]}
        points = {
            "sw_a": {"id": "sw_a", "type": "switch_2way", "_zh_name": "门口开关"},
            "sw_b": {"id": "sw_b", "type": "switch_2way", "_zh_name": "床头开关"},
            "sw_c": {"id": "sw_c", "type": "switch", "_zh_name": "氛围开关"},
            "light_a": {"id": "light_a", "type": "dome", "_zh_name": "主灯"},
            "light_b": {"id": "light_b", "type": "dome", "_zh_name": "阳台灯"},
        }
        rows = control_rows(topology, points)
        self.assertEqual(rows[0][2], "双控")
        flat = " ".join(" ".join(r) for r in rows)
        self.assertIn("氛围开关", flat)
        self.assertIn("无控制组绑定", flat)
        self.assertIn("阳台灯", flat)
        self.assertIn("无开关绑定", flat)

    def test_unassigned_rows(self):
        topology = {"circuits": [{"id": "c", "member_point_ids": ["sock_a"]}],
                    "controls": [{"switch_point_ids": ["sw_a"]}]}
        points = {
            "sock_a": {"id": "sock_a", "type": "socket", "_zh_name": "插座"},
            "net_a": {"id": "net_a", "type": "network", "_zh_name": "网口"},
            "sw_a": {"id": "sw_a", "type": "switch", "_zh_name": "开关"},
            "sw_b": {"id": "sw_b", "type": "switch", "_zh_name": "孤开关"},
        }
        rows = unassigned_point_rows(topology, points)
        by_name = {r[0]: r[2] for r in rows}
        self.assertNotIn("插座", by_name)
        self.assertIn("弱电箱", by_name["网口"])
        self.assertIn("随受控灯", by_name["开关"])
        self.assertIn("待定", by_name["孤开关"])

    def test_wrap_text(self):
        lines = wrap_text("客厅主灯、餐厅吊灯、边吊筒灯一、边吊筒灯二", 10)
        self.assertGreater(len(lines), 1)
        self.assertEqual("".join(lines).replace("、", ""),
                         "客厅主灯餐厅吊灯边吊筒灯一边吊筒灯二")

    def test_real_topology_circuits_complete(self):
        _geo, _lists, _coord, topology = read_configs(ROOT)
        self.assertEqual(len(topology["circuits"]), 23)
        for circuit in topology["circuits"]:
            self.assertTrue(circuit.get("breaker"), circuit["id"])
            self.assertTrue(circuit.get("wire_size"), circuit["id"])


class TestLabelLeader(unittest.TestCase):
    """2026-12-19 引线悬空修复：旧估宽 len*1.18 膨胀约 1.5 倍，
    左置标注引线端点落在虚构框边、离真实文字悬空。"""

    def _make_ax(self):
        import matplotlib.pyplot as plt
        fig = plt.figure(figsize=(16.54, 11.69), dpi=220)
        self.addCleanup(plt.close, fig)
        ax = fig.add_axes([0.012, 0.198, 0.976, 0.727])
        view = (0, 12000, 0, 6316)  # 长宽比与 axes 一致（等比不变形）
        ax.set_xlim(view[0], view[1])
        ax.set_ylim(view[2], view[3])
        ax.set_aspect("equal")
        ax.axis("off")
        mm_per_pt = (view[1] - view[0]) / (16.54 * 0.976 * 72)
        return ax, view, mm_per_pt

    def test_estimate_east_asian_weighted_no_inflation(self):
        # 全角 1em、半角 0.55em、无 1.18 膨胀系数
        w, _h = estimate_text_size_mm("冰箱AB12", 10, 10)
        self.assertAlmostEqual(w, (2 + 4 * 0.55) * 100)
        w, _h = estimate_text_size_mm("冰箱", 10, 10)
        self.assertAlmostEqual(w, 200)

    def test_measure_real_width_not_inflated(self):
        ax, _view, mm_per_pt = self._make_ax()
        text = "12.冰箱专用插座 高2.02m"
        w, h = measure_text_size_mm(ax, text, 8.5, mm_per_pt)
        old_inflated = len(text) * 8.5 * mm_per_pt * 1.18
        self.assertLess(w, old_inflated * 0.8)
        est_w, _ = estimate_text_size_mm(text, 8.5, mm_per_pt)
        self.assertLess(abs(w - est_w) / est_w, 0.1)
        self.assertGreater(h, 0)

    def test_leader_anchor_side_midpoints(self):
        bbox = (1000, 2000, 3000, 2400)
        self.assertEqual(leader_anchor_for_bbox(0, 2200, bbox),
                         (1000, 2200, "left"))
        self.assertEqual(leader_anchor_for_bbox(5000, 2200, bbox),
                         (3000, 2200, "right"))
        self.assertEqual(leader_anchor_for_bbox(2000, 0, bbox),
                         (2000, 2000, "bottom"))
        self.assertEqual(leader_anchor_for_bbox(2000, 5000, bbox),
                         (2000, 2400, "top"))

    def test_check_leader_anchor_rejects_dangling(self):
        bbox = (1000, 2000, 3000, 2400)
        self.assertEqual(check_leader_anchor((3000, 2200), bbox), 0)
        with self.assertRaises(ValueError):
            check_leader_anchor((3400, 2200), bbox, "冰箱专用插座")

    def test_close_label_has_no_leader(self):
        ax, view, mm_per_pt = self._make_ax()
        placer = LabelPlacer(mm_per_pt, view=view)
        placer.place(ax, 6000, 3158, "12.冰箱专用插座 高2.02m",
                     "#D32F2F", 8.5)
        self.assertEqual(len(ax.texts), 1)
        self.assertEqual(len(ax.lines), 0)  # 贴身（<300mm）不画引线

    def test_far_left_label_leader_anchored_to_real_bbox(self):
        ax, view, mm_per_pt = self._make_ax()
        placer = LabelPlacer(mm_per_pt, view=view)
        x, y = 8000, 3158
        # 封死右侧/居中与近距左侧候选，逼标注远置到点位左上方——
        # 正是旧估宽下引线端点悬空的左置形态
        placer.reserve(x, 0, 4000, view[3])
        placer.reserve(x - 700, 0, 700, view[3])
        text = "12.冰箱专用插座 高2.02m"
        bbox = placer.place(ax, x, y, text, "#D32F2F", 8.5)
        self.assertLess(bbox[2], x)  # 左置
        old_inflated = len(text) * 8.5 * mm_per_pt * 1.18
        self.assertLess(bbox[2] - bbox[0], old_inflated * 0.8)
        self.assertEqual(len(ax.lines), 1)
        line = ax.lines[0]
        self.assertEqual(line.get_color(), LEADER_COLOR)
        self.assertEqual(line.get_linestyle(), LEADER_LINESTYLE)
        self.assertEqual(line.get_linewidth(), LEADER_LINEWIDTH)
        tx, ty = line.get_xdata()[-1], line.get_ydata()[-1]
        # 端点锚真实包围盒右（朝点位）边中点，自检 ≤2mm
        self.assertAlmostEqual(tx, bbox[2], delta=2)
        self.assertAlmostEqual(ty, (bbox[1] + bbox[3]) / 2, delta=2)
        self.assertLessEqual(check_leader_anchor((tx, ty), bbox, text), 2)

    def test_legend_leader_entry(self):
        kind, color, label, lw = _legend_leader_entry()
        self.assertEqual(kind, "dotted_line")
        self.assertEqual(color, LEADER_COLOR)
        self.assertEqual(label, "灰细线＝标注引线，非管线")
        self.assertEqual(lw, LEADER_LINEWIDTH)

    def test_region_points_style_still_zero_routes(self):
        # 区域点位图零走线不因引线修复回潮：points 直接返回空计数
        sheet = object.__new__(Sheet)
        self.assertEqual(
            sheet.draw_routes(["strong_power"], room_ids=["kitchen"],
                              style="points"), {})


if __name__ == "__main__":
    unittest.main()


class TestLegendAndLinewidths(unittest.TestCase):
    """2026-12-16 业主：图上没有说明 + 细线不够明显。"""

    def test_branch_clearly_visible_but_thinner_than_trunk(self):
        # 支线加粗加深（旧 0.6pt/alpha0.55），A3 缩 A4 仍可辨；
        # 与干线拉开 ≥2 倍不糊
        self.assertGreaterEqual(ROUTE_LINEWIDTHS["branch"], 1.1)
        self.assertGreaterEqual(ROUTE_ALPHAS["branch"], 0.85)
        self.assertGreaterEqual(
            ROUTE_LINEWIDTHS["trunk"] / ROUTE_LINEWIDTHS["branch"], 2.0)
        self.assertGreater(ROUTE_LINEWIDTHS["home_run"],
                           ROUTE_LINEWIDTHS["branch"])
        self.assertLess(ROUTE_LINEWIDTHS["home_run"],
                        ROUTE_LINEWIDTHS["trunk"])

    def test_route_legend_explains_thick_thin_dashed(self):
        labels = [e[2] for e in _legend_route_entries()]
        joined = "；".join(labels)
        self.assertIn("粗实线＝干线", joined)
        self.assertIn("细实线＝支线", joined)
        self.assertIn("虚线圈＝待核", joined)
        self.assertIn("候选线", joined)
        # 图例线样粗细与图面实际线宽同源
        kinds = {e[2]: e[3] for e in _legend_route_entries()}
        self.assertEqual(kinds["粗实线＝干线（带中文名）"],
                         ROUTE_LINEWIDTHS["trunk"])
        self.assertEqual(kinds["细实线＝支线（不逐条标名）"],
                         ROUTE_LINEWIDTHS["branch"])

    def test_discipline_and_point_legend_entries(self):
        line = _legend_line_entries(["strong_power", "water_supply"])
        self.assertEqual([e[2] for e in line], ["强电", "给水"])
        self.assertTrue(all(e[0] == "line" for e in line))
        pts = _legend_point_entries(["E-POWER", "P-POINTS"])
        self.assertEqual([e[2] for e in pts], ["插座/网口", "水点"])
        self.assertTrue(all(e[0] == "circle" for e in pts))
        self.assertIn("中文名＋高Xm＋×N位", _legend_label_entry()[2])


class _FakeDxf:
    def __init__(self, layer, start=None, end=None, insert=None, text=""):
        self.layer = layer
        self.start = start
        self.end = end
        self.insert = insert
        self.text = text


class _FakeEnt:
    def __init__(self, kind, dxf):
        self._kind = kind
        self.dxf = dxf

    def dxftype(self):
        return self._kind


class _Pt:
    def __init__(self, x, y):
        self.x, self.y = x, y


def _rect_ents(type_text, x0, y0, x1, y1):
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    ents = []
    for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
        ents.append(_FakeEnt("LINE", _FakeDxf(
            "A-FURN", start=_Pt(ax, ay), end=_Pt(bx, by))))
    ents.append(_FakeEnt("TEXT", _FakeDxf(
        "A-FURN", insert=_Pt((x0 + x1) / 2, (y0 + y1) / 2),
        text=type_text)))
    return ents


class TestFurnitureDims(unittest.TestCase):
    """2026-12-17 业主：家具尺寸一起弄上交底图。"""

    def test_grouping_order_and_dims(self):
        # 相邻柜段共端点：顺序分组不得并成一件
        ents = (_rect_ents("waterbar_low_cabinet_800_preview",
                           7468, -4098, 7888, -2534)
                + _rect_ents("dining_chair", 9200, -3100, 9650, -2650))
        items = group_furniture_entities(ents)
        self.assertEqual(len(items), 2)
        sideboard = items[0]
        self.assertEqual(sideboard["name"], "餐边柜")
        self.assertEqual((sideboard["long_mm"], sideboard["short_mm"]),
                         (1564, 420))
        self.assertEqual(furniture_label_text(sideboard),
                         "餐边柜\n1564×420")

    def test_major_filter(self):
        ents = (_rect_ents("sofa_3seat", 0, 0, 950, 2650)
                + _rect_ents("dining_chair", 0, 0, 450, 450)
                + _rect_ents("water_heater", 0, 0, 175, 340)
                + _rect_ents("wall_art_leaning", 0, 0, 130, 500))
        majors = [i["name"] for i in group_furniture_entities(ents)
                  if is_major_furniture(i)]
        self.assertEqual(majors, ["三人沙发", "热水器"])

    def test_zh_name_passthrough(self):
        self.assertEqual(furniture_zh_name("烟道井·实测 410×460（2026-12-15）"),
                         "烟道井·实测 410×460（2026-12-15）")
        self.assertEqual(furniture_zh_name("vanity"), "台盆柜")

    def test_rows_region_and_related_points(self):
        class FakeData:
            furniture = [{
                "type": "waterbar_low_cabinet_800_preview", "name": "餐边柜",
                "x": 7678, "y": -3316, "x0": 7468, "x1": 7888,
                "y0": -4098, "y1": -2534, "long_mm": 1564, "short_mm": 420,
                "room": "living_dining",
            }]
            points = {"sock_waterbar": {
                "id": "sock_waterbar", "room": "living_dining",
                "_zh_name": "水吧插座"}}
            point_entities = {"sock_waterbar": {"x": 7507, "y": -3820}}
            retired = {}
            room_names = {"living_dining": "客餐厅"}
        grouped = furniture_rows(FakeData())
        # 客餐厅 z=3.316 < 6.0 → 区域2（下标1）
        self.assertEqual(len(grouped[1]), 1)
        row = grouped[1][0]
        self.assertEqual(row[0], "餐边柜")
        self.assertEqual(row[2], "1564×420")
        self.assertIn("水吧插座", row[4])


class TestSidePanelPosition(unittest.TestCase):
    """2026-12-18 业主：附录配位置、光名称没用——对照栏行带墙面
    方位段+定位尺寸，编号与图面标注同号。"""

    def _fake(self):
        class FakeData:
            vertices = {"a": (0.0, 0.0), "b": (4.0, 0.0),
                        "c": (4.0, 3.0), "d": (0.0, 3.0)}
            rooms = {"kitchen": {"name": "厨房",
                                 "boundary": ["a", "b", "c", "d"]}}
            room_names = {"kitchen": "厨房"}
            walls = {"w_east": {"from": "b", "to": "c", "openings": []}}
            points = {"sock_k": {
                "id": "sock_k", "room": "kitchen", "type": "socket",
                "wall": "w_east", "wall_side": "west", "along": 0.5,
                "height": 0.3, "count": 2, "_zh_name": "厨房插座"}}
            point_entities = {"sock_k": {"x": 3950, "y": -500,
                                         "text": "sock_k 厨房 socket H0.3 x2"}}
            retired = {}
            furniture = [{
                "type": "kitchen_cabinet_run", "name": "橱柜",
                "x": 2000, "y": -300, "x0": 1000, "x1": 3000,
                "y0": -600, "y1": 0, "long_mm": 2000, "short_mm": 600,
                "room": "kitchen"}]
        return FakeData()

    def test_point_position_wall_segment(self):
        from render_mep_briefing import point_position_text
        self.assertEqual(
            point_position_text(self._fake(), self._fake().points["sock_k"]),
            "东墙北段")

    def test_side_panel_rows_numbered_with_position(self):
        from render_mep_briefing import (
            furniture_number_map, point_number_map, side_panel_sections)
        data = self._fake()
        sections = side_panel_sections(data, 0, electric=True)
        point_line = sections[0][1][0]
        self.assertTrue(point_line.startswith("1. 厨房插座｜厨房东墙北段"))
        self.assertIn("距北端墙角 500", point_line)
        self.assertIn("高300", point_line)
        furn_line = sections[1][1][0]
        self.assertTrue(furn_line.startswith("F1. 橱柜｜厨房靠北墙"))
        self.assertEqual(point_number_map(data, 0, True), {"sock_k": 1})
        self.assertEqual(
            list(furniture_number_map(data, 0).values()), [1])


class TestKitchenSwSameFace(unittest.TestCase):
    """2026-12-19 业主裁定不要错开：对照表互注同在矮柜几何中心垂线
    + 区域1立面小图，平面不连线；15号燃气报警位置列直白化。"""

    def _fake(self):
        class FakeData:
            vertices = {"a": (7.0, -1.0), "b": (11.0, -1.0),
                        "c": (11.0, 1.4), "d": (7.0, 1.4)}
            rooms = {"kitchen": {"name": "厨房",
                                 "boundary": ["a", "b", "c", "d"]}}
            room_names = {"kitchen": "厨房"}
            walls = {"w_vrv_east": {"from": "a", "to": "d",
                                    "openings": []}}
            points = {
                "switch_kitchen": {
                    "id": "switch_kitchen", "room": "kitchen",
                    "type": "switch", "wall": "w_vrv_east",
                    "wall_side": "east", "along": 0.53, "height": 1.3,
                    "count": 2, "_zh_name": "厨房双开开关"},
                "sock_kitchen_appliance_cabinet": {
                    "id": "sock_kitchen_appliance_cabinet",
                    "room": "kitchen", "type": "socket",
                    "wall": "w_vrv_east", "wall_side": "east",
                    "along": 0.53, "height": 0.4, "count": 1,
                    "_zh_name": "厨房插座"},
                "sock_kitchen_gas": {
                    "id": "sock_kitchen_gas", "room": "kitchen",
                    "type": "socket", "absolute": True, "height": 2.55,
                    "count": 1, "_zh_name": "燃气报警吊顶插座",
                    "host_intent": "厨房燃气报警器吊顶内预留插座"},
            }
            point_entities = {
                "switch_kitchen": {"x": 7450, "y": -1205,
                                   "text": "switch_kitchen 厨房 switch H1.3 x2"},
                "sock_kitchen_appliance_cabinet": {
                    "x": 7450, "y": -1205,
                    "text": "sock_kitchen_appliance_cabinet 厨房 socket H0.4 x1"},
                "sock_kitchen_gas": {
                    "x": 9800, "y": 0,
                    "text": "sock_kitchen_gas 厨房 socket H2.55 x1"},
            }
            retired = {}
            furniture = []
        return FakeData()

    def test_aligned_and_mutual_notes(self):
        from render_mep_briefing import (
            kitchen_sw_same_face, side_panel_sections)
        data = self._fake()
        self.assertEqual(kitchen_sw_same_face(data)["offset_mm"], 0)
        lines = side_panel_sections(data, 0, electric=True)[0][1]
        joined = "\n".join(lines)
        # 编号按行序派生（名称排序：插座/双开/燃气），互注互指对方号
        self.assertIn("同西墙东脸（同一垂直面），同在矮柜几何中心垂线；"
                      "本点在矮柜台面上方", joined)
        self.assertIn("同西墙东脸（同一垂直面），同在矮柜几何中心垂线；"
                      "本点在矮柜后墙面", joined)
        self.assertRegex(joined, r"与\d+号同西墙东脸")

    def test_gas_position_not_duplicated_room(self):
        from render_mep_briefing import side_panel_sections
        lines = side_panel_sections(self._fake(), 0, electric=True)[0][1]
        gas = [ln for ln in lines if "燃气报警吊顶插座" in ln]
        self.assertEqual(len(gas), 1)
        self.assertIn("厨房吊顶内（燃气报警）", gas[0])
        self.assertNotIn("厨房厨房", gas[0])

    def test_wall_change_fails_closed(self):
        from render_mep_briefing import kitchen_sw_same_face
        data = self._fake()
        data.points["switch_kitchen"]["wall"] = "w_other"
        with self.assertRaises(ValueError):
            kitchen_sw_same_face(data)

    def test_misalignment_fails_closed(self):
        from render_mep_briefing import kitchen_sw_same_face
        data = self._fake()
        data.points["sock_kitchen_appliance_cabinet"]["along"] = 0.345
        with self.assertRaises(ValueError):
            kitchen_sw_same_face(data)

    def test_elevation_inset_texts(self):
        data = self._fake()
        sheet = Sheet(data, "区域1", "副题", (0, 1000, 0, 1000), "v",
                      side_panel=True)
        sheet.draw_kitchen_sw_elevation(
            {"switch_kitchen": 5,
             "sock_kitchen_appliance_cabinet": 10})
        texts = [t.get_text() for ax in sheet.fig.axes
                 for t in ax.texts]
        titles = [ax.get_title() for ax in sheet.fig.axes]
        self.assertTrue(any("同一垂直面" in t for t in titles))
        self.assertTrue(any("5号双开开关" in t for t in texts))
        self.assertTrue(any("10号插座" in t for t in texts))
        self.assertTrue(any("矮柜几何中心垂线" in t for t in texts))
