#!/usr/bin/env python3
"""render_mep_briefing 纯函数冒烟测试（中文名提炼 / 区域 / 图层映射）。

跑法：PYTHONPATH=<user-site> python3 -m unittest \
  scripts.render.briefing.test_render_mep_briefing
或在仓根：python3 scripts/render/briefing/test_render_mep_briefing.py
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from render_mep_briefing import (  # noqa: E402
    REGIONS, BriefingData, discipline_of_layer, extract_point_name,
    is_trunk, short_route_name,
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
