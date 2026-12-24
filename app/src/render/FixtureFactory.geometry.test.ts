import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildBathSideCabinetRun,
  buildCabinetBase,
  buildCondensateAcOutlet,
  buildCondensateServiceChase,
  buildCondensateWardrobeEntry,
  buildEntryHalfHeightCabinet,
  buildFixture,
  buildKitchenCabinetRun,
  buildKitchenCountertopBridge,
  buildKitchenSink,
  buildVanity,
  buildWardrobe180,
  getRecipeTypes,
} from './FixtureFactory.js';
import { buildCondensateChain } from '@shared/condensate-chain';

type Bounds = { min: number[]; max: number[]; size: number[] } | null;
type Golden = { recipes: Record<string, Bounds>; builders: Record<string, Bounds> };

const goldenUrl = new URL('../../../shared/render/fixture-geometry-golden.json', import.meta.url.replace(/^\/@fs/, ''));
const golden = JSON.parse(readFileSync(goldenUrl, 'utf8')) as Golden;
const TOLERANCE_M = 0.000001;

function actualBounds(object: THREE.Object3D | null): Bounds {
  if (!object) return null;
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return null;
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {
    min: [box.min.x, box.min.y, box.min.z].map(round),
    max: [box.max.x, box.max.y, box.max.z].map(round),
    size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z].map(round),
  };
}

function expectSameBounds(actual: Bounds, expected: Bounds): void {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  for (const key of ['min', 'max', 'size'] as const) {
    expect(actual![key], key).toHaveLength(3);
    for (let axis = 0; axis < 3; axis++) {
      expect(Math.abs(actual![key][axis] - expected![key][axis]), `${key}[${axis}]`).toBeLessThanOrEqual(TOLERANCE_M);
    }
  }
}

const chainAnchors = {
  hvacAnchors: new Map([['indoor_master', { x: 3.70, z: 5.10 }]]),
  hvacTerminals: [{ id: 'condensate_master_candidate', position: { x: 2.0, y: 0.1, z: 2.5 } }],
  mepRoute: { penetration: [{ wall: 'w_mbath_south', at: { x: 2.30, z: 2.86 } }] },
  wardrobe: { type: 'master_north_wall_wardrobe_950', id: 'mb.wardrobe_950', x: 2.45, z: 4.59, rotation: 0, support: { kind: 'floor' as const } },
  wallRun: { type: 'mb_vanity_pvc_box', id: 'mb.vanity_pvc_box', wall: 'w_mbath_east', wall_side: 'west' as const, along: 2.60, rotation: 270, support: { kind: 'floor' as const } },
  wallSegments: new Map([
    ['w_mb_east', [{ x1: 4.20, z1: 5.55, x2: 4.20, z2: 9.80, thickness: 0.12, line_datum: 'centerline' as const }]],
    ['w_mbath_east', [{ x1: 2.60, z1: 1.10, x2: 2.60, z2: 4.30, thickness: 0.12, line_datum: 'centerline' as const }]],
    ['w_mbath_south', [{ x1: 0.40, z1: 2.86, x2: 2.60, z2: 2.86, thickness: 0.12, line_datum: 'centerline' as const }]],
  ]),
};
const chain = buildCondensateChain(chainAnchors);
if (!chain.geometry) throw new Error(`condensate chain failed: ${JSON.stringify(chain.diagnostics)}`);

const builderCases: Record<string, THREE.Object3D | null> = {
  buildWardrobe180_default: buildWardrobe180(),
  buildWardrobe180_tall: buildWardrobe180(2.8),
  buildWardrobe180_narrow: buildWardrobe180(2.5, 1.5),
  buildCabinetBase_mixed: buildCabinetBase({ width: 0.40, depth: 0.665, cabinetHeight: 0.86 }),
  buildCabinetBase_fixed: buildCabinetBase({ width: 0.90, depth: 0.60, cabinetHeight: 0.86, front_style: 'fixed' }),
  buildCabinetBase_drawers: buildCabinetBase({ width: 0.60, depth: 0.60, cabinetHeight: 0.86, front_style: 'drawers', drawer_rows: 3 }),
  buildCabinetBase_open_back: buildCabinetBase({ width: 0.60, depth: 0.60, cabinetHeight: 0.86, back_access: 'open', back_open_depth: 0.24, back_shelves: 2 }),
  buildEntryHalfHeightCabinet_default: buildEntryHalfHeightCabinet({ width: 1.46, depth: 0.45, cabinetHeight: 1.05, screenTop: 2.50 }),
  buildEntryHalfHeightCabinet_high_screen: buildEntryHalfHeightCabinet({ width: 1.46, depth: 0.45, cabinetHeight: 1.05, screenTop: 2.80 }),
  buildBathSideCabinetRun: buildBathSideCabinetRun({ length: 1.2, depth: 0.5 }),
  buildVanity: buildVanity({ width: 0.69, depth: 0.5, height: 0.75, robot_bay_width: 0.5, robot_bay_clear_width: 0.46, panel_thickness: 0.02, drawer_width: 0.19 }),
  buildKitchenCountertopBridge: buildKitchenCountertopBridge({ length: 1.0, depth: 0.6, countertopThickness: 0.03 }),
  buildKitchenSink: buildKitchenSink(),
  buildKitchenCabinetRun_standard: buildKitchenCabinetRun({ length: 3.6, depth: 0.6 }),
  buildKitchenCabinetRun_oven: buildKitchenCabinetRun({
    length: 0.60, depth: 0.60, cabinetHeight: 0.86, countertopThickness: 0.03,
    cutouts: [{ kind: 'oven', id: 'kitchen-oven', offset: [0, 0], size: [0.56, 0.59], opening_bottom_m: 0.15 }],
  }),
  buildKitchenCabinetRun_robot: buildKitchenCabinetRun({
    length: 1.28, depth: 0.6, cabinetHeight: 0.86, countertopThickness: 0.03,
    cutouts: [{
      kind: 'robot_dock', id: 'kitchen-robot-dock-notch', offset: [0.3595, 0.0835], size: [0.45, 0.45],
      opening_height_m: 0.75, opening_bottom_m: 0.08,
      door: { type: 'hinged', width_m: 0.45, hinge: 'end_panel', hinge_side: 'east', bottom_opening_m: [0.4, 0.12], top_m: 0.84, vented: true },
    }],
  }),
  buildCondensateAcOutlet: buildCondensateAcOutlet(chain.geometry),
  buildCondensateWardrobeEntry: buildCondensateWardrobeEntry(chain.geometry),
  buildCondensateServiceChase: buildCondensateServiceChase(chain.geometry),
};

describe('fixture geometry golden bounds', () => {
  it('covers every registered recipe exactly once', () => {
    expect(Object.keys(golden.recipes).sort()).toEqual([...getRecipeTypes()].sort());
  });

  // 2026-12-07：towel_set 的 golden 按纠偏后真实 Box3 重钉为
  // min[-0.225,0.825,-0.03]、max[0.225,1.275,0.03]、size[0.45,0.45,0.06]；
  // 依据是 shared/render/FixtureFactory.ts 的配方改为沿墙0.45×凸出0.06且原点居中，
  // 同时 shared/types.ts 的 FURNITURE_DIMS 同步为0.45×0.06。其余配方仍保持原 golden。
  // 2026-12-12（业主裁定梳妆台组：三斗柜当南床头柜 + 1.2m 独立梳妆桌）：
  // ① master_dressing_table 由 0.90×0.45 贴西窗桌重画为 1.20×0.40×0.75 四腿独立桌 + 台面 LED 圆镜
  //   （Ø0.45）+ 灯环 + 镜座，golden 重钉为 min[-0.6,0,-0.2]、max[0.6,1.292,0.2]、size[1.2,1.292,0.4]
  //   （最高点 1.292 = 圆心 1.055 + 灯环半径 0.237；旧 golden min[-0.455,0,-0.225]/max[0.455,1.31,0.225] 作废）。
  //   平面包络与声明 1.20×0.40 逐毫米相等（桌腿外沿收回声明包络内）。
  // ② 新增配方 master_dressing_cabinet_600（600×400×675 三抽屉，坐东朝西当南床头柜），golden 钉为
  //   min[-0.3,0,-0.2]、max[0.3,0.675,0.2]、size[0.6,0.675,0.4]，与声明尺寸逐毫米相等。
  //   2026-12-13 早一版曾改定制矮柜（柜体 500 + 靠墙 205 背板到台面底 0.705）：golden max y/size y
  //   0.675→0.705，min 与 x/z 尺寸不变（背板顶 0.705 顶住台面底，桌北端两腿不装由背板承托）。
  // 2026-12-13 业主定稿（去台阶/背板，改圆柱 + 北挑，方向/概念；坐标由任务书给定）：
  //   ① master_dressing_table 由 1.20W 四腿桌改 750W 台面北挑 150 + Ø70 圆柱（part dressing-column，
  //      局部 x −0.19）+ 南两腿（局部 x +0.32）+ 薄抽屉 + 镜组移到局部 x +0.075；golden 重钉为
  //      min[−0.375,0,−0.2]、max[0.375,1.292,0.2]、size[0.75,1.292,0.4]（最高点仍 1.292）。
  //   ② master_dressing_cabinet_600 删 dressing-cabinet-back-riser（0.5–0.705），柜体 0–0.48 + 顶 0.48–0.50，
  //      golden max y/size y 0.705→0.500，min 与 x/z 尺寸不变（柜顶露出、不托台面）。
  // 教训：首落盘（616699ca）改了配方却没重钉本 golden，当时的工作流门禁清单漏了 test:app，红被埋住；
  // 任何改 shared/render/FixtureFactory.ts 的提交都必须跑 test:app。
  // 2026-12-17 厨房水槽参数化：sink 静态配方（0.56×0.42 陶瓷盆、无龙头）删除，
  // 改 buildKitchenSink（700×400 不锈钢大单槽 + 鹅颈龙头，台面 0.89），golden 从
  // recipes.sink 迁到 builders.buildKitchenSink：min[-0.35,0.69,-0.288]、
  // max[0.35,1.25987,0.2]、size[0.7,0.56987,0.488]（最高点为鹅颈弧顶，距台面 0.37）。
  // 2026-12-16 两卫洗手台离墙整改：mb_washbasin_cabinet 进深 0.50→0.52 + 柜背影缝盖板/龙头饰盖
  // 贴墙，golden 重钉 min[-0.75,0,-0.29]、max[0.75,1.08,0.26]、size[1.5,1.08,0.55]（总投影 0.55，
  // 最高点龙头饰盖顶 1.08）；buildVanity（depth 0.5 夹具）同理重钉 min[-0.345,0,-0.28]、
  // max[0.345,1.03,0.27]、size[0.69,1.03,0.55]（min z = 柜背 -0.25 − 影缝 0.03，最高点龙头饰盖顶 1.03）。
  // 2026-12-18 #355 新增 7 配方 golden 按 buildFixture 实算 Box3 补钉（与本文件 actualBounds 同法）：
  // bedside_cabinet_floor_350/400（350/400×500×400 落地柜）、small_250/300（250/300×505×350 细腿版）、
  // wall_250（250×300×250，min y 0.36 墙挂起笔）、wall_300（300×730×350，含背板上延至 0.88）、
  // wardrobe_open_niche_360（360×2500×350 儿童房衣柜东延镂空段）。
  // 2026-12-20 #369 黑胡桃伸缩梳妆台定版改了 yuanshi_dressing_1236 配方（1236×400、镜56×36顶1.16）
  // 却没重钉 golden，golden 重钉为 min[-0.618,0,-0.2]、max[0.618,1.16,0.2]、size[1.236,1.16,0.4]。
  // 2026-12-24 基础样式数据修正（几何/样式修模型、不靠出图提示词）golden 重钉三处：
  // ① shelf 原生高度 2.0→1.10（儿童房矮书架定版，旧棕色高架靠 cabinetHeight 压扁作废），
  //    平面包络 0.8×0.4 不变；② yuanshi_sideboard_150 改左长虹移门+右三抽后正面外缘
  //    z 0.236→0.232（长虹肋条外皮），平面/高不变；③ 新增 walnut_floating_shelf
  //    （餐边柜上胡桃悬浮板 1.2×0.25，含隐藏支架总高 0.14、min y -0.1 为支架下缘）。
  // range_hood 改黑玻璃阶梯剖面、wardrobe_180/niche/study 改奶油白隐拉手均保持原包络。
  it.each(Object.entries(golden.recipes))('recipe %s keeps its pre-change AABB', (type, expected) => {
    expectSameBounds(actualBounds(buildFixture(type)), expected);
  });

  it('covers every golden builder case exactly once', () => {
    expect(Object.keys(builderCases).sort()).toEqual(Object.keys(golden.builders).sort());
  });

  it.each(Object.entries(golden.builders))('builder %s keeps its pre-change AABB', (name, expected) => {
    expectSameBounds(actualBounds(builderCases[name]), expected);
  });
});
