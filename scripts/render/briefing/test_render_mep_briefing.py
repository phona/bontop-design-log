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
    CONFIG_FILES, REGIONS, BriefingData, discipline_of_layer,
    extract_point_name, is_trunk, parse_point_text, read_configs,
    resolve_label_height_count, short_route_name,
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
            _geometry, point_lists, _coord = read_configs(root)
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


if __name__ == "__main__":
    unittest.main()
