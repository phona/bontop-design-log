/**
 * penetration at 单一源收敛的回归与可见性（issue #98 第五阶段 S3）。
 *
 * - 钉值断言：114 条无手写 at 声明逐一钉当前批准派生坐标，45 条手写 at 声明逐一钉身份；
 *   两张表都是全量（声明数 = 表长），表值由 scripts/design/wiring-floor/export-penetration-pins.ts
 *   从当前 config 实算导出（2026-12-06 走地整改在新基线落地时重建），未手写任何坐标。
 *   墙位、路线或声明整体漂移时测试必须失败，不允许只证明“当前几何自洽”。
 *   沿革（摘要）：2026-11-26/27 量房回填 PR #270 46→69；2026-11-27 自家设计走一轮 69→67；
 *   2026-11-28 9 条拍板实施 67→64；2026-11-30 阶段 3.9 全量重建为 DERIVED_100（100 条）；
 *   2026-12-02 外机迁移与复核修复 +3；2026-12-05 balcony-basin +2；2026-12-05 飘窗补光 / 厨房照明并线；
 *   2026-12-05 走地整改落地 100→114（无 at）、48→46（手写）、声明总数 171→160、孔位 72→89；
 *   2026-12-06 主卫环境灯开关挪位 46→45（手写：strong-light-mbath-switch@w_mbath_south 随路线改经主卧上飘窗
 *   台体内下引、不再穿墙而删）、声明总数 160→159、孔位 89→88；无 at 仍 114。
 * - 可见性断言：保留手写声明（共线 C / 严格 strict / 意图点 E）在 lint 里不再「静默不可见」——
 *   内存突变演练证明删除/漂移会被抓。
 * - fail-closed：孔数计数与冷凝链锚点派生对「不可派生且无手写 at」必须报错，不发明数值。
 * - 计数回归：takeoff 孔数 138（mep-quotes 元/孔增项的量；2026-12-06 主卫开关挪位 139→138）；lint penetration_* 计数见
 *   「真实配置 lint」测试（2026-12-05 走地整改落地：door_clearance 35→31、shear 5→6；
 *   orphaned 0、missing 0）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildMepBaySillCollisionVolumes, buildMepFurnitureCollisionVolumes } from '../../server/mep-lint-context.js';
import { ProjectCatalog } from '../../server/project-catalog.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
  type MepCoordination,
  type MepRoute,
} from '../../shared/mep-hvac-coordination-schema.js';
import {
  deriveMepPenetrationPoint,
  lintMepCoordination,
  resolveMepWallCrossingForm,
  type MepLintLayoutContext,
} from '../../shared/mep-hvac-lint.js';
import { computeMepTakeoff, countRoutePenetrations, type MepTakeoffRules } from '../../shared/mep-takeoff.js';
import { deriveMepPenetrationAt } from '../../shared/condensate-chain.js';
import { parseCeilingZones, parseElectricalPoints, parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import type { FurnishingsYaml, ProjectRenderFacts } from '../../shared/types.js';

const load = <T,>(p: string): T => yaml.load(readFileSync(p, 'utf8')) as T;
const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')); // 物化入口，同上
const hvac = load<ProjectRenderFacts['hvac']>('config/hvac.yaml');
const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const layout = resolveLayout(load('config/layout/model-geometry.yaml') as Parameters<typeof resolveLayout>[0]);
const house = load<{ furnishings?: FurnishingsYaml }>('config/house.yaml');
const catalog = ProjectCatalog.load('.');
// 2026-11-30 阶段 3.9：与 verify:mep / takeoff / DXF 同口径，锚点家具必须走
// buildPlacementIndexes 单一解算；旧 pointMountHostIndex 直读 raw furnishings 会漏掉锚点宿主。
const placementIndexes = buildPlacementIndexes({
  geometry: { walls: layout.walls },
  furnishings: house.furnishings ?? {},
  anchors: { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
});
const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac },
  placementIndexes.pointWalls, placementIndexes.mountHosts);
const resolution = resolveMepRoutes(config, sources);
const resolvedById = new Map(resolution.routes.map((item) => [item.route.id, item]));
const wallsById = new Map(layout.walls.map((wall) => [wall.id, wall]));

function routePoints(route: MepRoute): Array<{ x: number; z: number }> {
  // 统一出口唯一来源：直接取 resolveMepRoutes 的已解折线，不得用 mepRoutePoints
  // 兼容壳重解 raw via——关系型 via 步（slope_run 等）它会抛错（2026-11-14 全带泵
  // 重画：condensate-master 改 slope_run 后本文件即因此红过）。
  const resolved = resolvedById.get(route.id);
  assert.ok(resolved?.from && resolved.to, `route ${route.id} 端点应可解`);
  return resolved.points;
}

/**
 * 与 verify-mep-lint 同口径的 lint 上下文（不 import 该脚本：其顶层会自跑 CLI 并置
 * process.exitCode）。供内存突变演练用。
 */
function lintContext(): MepLintLayoutContext {
  return {
    layout,
    ceiling,
    baySills: buildMepBaySillCollisionVolumes(layout, parseOverlayFiles()),
    furnitureVolumes: buildMepFurnitureCollisionVolumes(),
    suppressedWallIds: suppressedWallIds(layout.walls),
    referenceConstraints: hvac.plans[0]?.diagram?.reference_constraints,
  };
}

// ── 69 条被删 at 的钉值墓碑（删除前 derive-assert 实跑导出；偏差全部 ≤1e-9） ──
// 2026-11-14 全带泵重画（issue #98 MEP batch 1）：condensate-master 旧 pin
// (w_mbath_south, 2.3, 2.86) 随整条旧路由作废——新路由不再穿主卫，改钉新穿点
// (w_strip_east, 4.2, 4.6)；condensate-child 穿点由 (5.6, 3.87) 改 (5.6, 4.20)。
// condensate-parent 新增穿点 (w_st_north, 5.4, 5.55) 进钉值表。
// 条目数 45→46（master 一换一 + parent 新增 1 条），孔位计数不受影响（新主卧孔与 strong-ac-master 等
// 共用 w_strip_east@4.2,4.6 去重后同一孔）。
// 2026-11-26/27 量房回填 PR #270：46→69。系统性位移：w_strip_east x 4.20→4.16（7 钉）、
// w_st_north z 5.55→5.455（6 钉）、w_nw_south z 4.30→3.75、w_gbath_south z 3.55→3.64、
// w_balc_east/w_vrv_east/w_gbath_east/w_gbath_west/w_mbath_east x 7.2/5.6/2.6→7.5/5.69/2.9、
// w_mbath_south z 2.86→2.655（主卫水路不再穿该墙，旧钉随声明删除）、热水 v1 z 2.76→2.555。
// 新增 32 条：客卫南墙/阳台南墙/客卫东墙穿墙声明（w_gbath_south/w_balc_south/w_gbath_east
// 沿线 10 条东西向路由新穿墙，共 22 条）+ strong-power-child@w_strip_east、
// strong-power-waterbar@w_gbath_east_open_vanity、supply-air-child@w_nw_south/@w_strip_east、
// water-balcony@w_vrv_east、water-v1-recirc-loop@w_balc_west/@w_mbath_east/@w_vrv_east、
// weak-master@w_mb_east、strong-light-child@w_nw_south（后者原在 KEPT_45，本轮 at 删除后可派生）。
// strong-power-living@w_be_west/@w_liv_east_s 两条新声明带手写 at，见 KEPT_45，不进本表。
// 删 9 条：strong-ded-bathheaters-mbath@w_mbath_south、water-master-bath@w_mbath_south、
// drain-mbath-vanity-to-riser@w_mbath_south、water-hot-water-mbath-requirement@w_mbath_south
// （主卫水路重画不再穿该墙）、water-balcony@w_balc_east（改穿 w_vrv_east）、
// refrigerant-trunk@w_vrv_east（改穿 w_balc_south + w_gbath_south）、
// condensate-study@w_be_west（→ KEPT_45，两交点）、refrigerant-child@w_nw_south、
// condensate-child@w_gbath_west_open_vanity（后两条为孤儿声明，不可派生，未进本表）。
// 2026-11-27 自家设计走一轮：69→67。删 2 条：supply-air-child@w_nw_south、
//   supply-air-child@w_strip_east（儿童房送风支管改道：内机与送风口北移至 z=3.5，风管全程在
//   房内、不再穿这两堵墙，旧穿点 (3.70,3.75)/(4.16,4.00) 随旧路由作废；w_strip_east@4.160,4.000
//   孔位仍由 strong-power-child 同点声明保留）。两条旧孤儿声明本轮转正，不进本表的原因消失：
//   refrigerant-child@w_nw_south 路线北移后穿点 (4.35,3.75) 可派生（与 strong-ac-child 同孔）、
//   condensate-child 改道后 w_nw_south (4.40,3.75) 与 w_gbath_west_open_vanity (5.69,3.84) 均可派生。
// 浮点字面量为派生值的精确 double（如 1.3600000000000003、2.5549999999999997、
// 6.676176470588235），不得四舍五入改写——断言允差 1e-9，但墓碑须与派生值逐位一致。
// 2026-11-30 阶段 3.9：旧派生表（当时 95 条）的墙号/坐标随重标失效，按当前配置全量重建为
// DERIVED_114——每条无手写 at 的声明都必须能由「路线折线 ∩ 墙段唯一交点」派生。
// 2026-12-02 设计变更：95→94——strong-ded-bathheaters-mbath@w_mbath_south 声明删除
// （主卧北墙新通顶衣柜盖住南墙实墙段，浴霸路由改贴 w_mbath_east 东脸南行至 z=1.85 再穿东墙，
// 不再穿南墙；其 w_mbath_east 穿点由 (2.7755,3.93) 改至 (2.7755,1.85)）。
// 另 water-v1-heater-to-mbath-hot 三处穿点随花洒 z 2.51→1.91（w_gbath_east / w_gbath_west /
// w_mbath_east）；冷水管 2.61 腿与花洒平面无关，未动。
// 表值由 classify-penetrations.ts 从 current config 实算导出，未手写任何坐标。
const DERIVED_96: Array<[string, string, number, number]> = [
  ["strong-ac-living","w_part_a",9.423,4.45],
  ["strong-ac-dining","w_part_b",10.9405,4.215],
  ["strong-ac-dining","w_part_a",9.423,4.6],
  ["strong-ac-master","w_strip_east",4.2654,4.6],
  ["strong-ac-parent","w_st_north",6.9,5.315],
  ["strong-ac-child","w_nw_south",4.35,4.0525],
  ["strong-ac-study","w_part_a",9.423,4.6],
  ["strong-ac-outdoor","w_kit_south",7.4405,1.4475],
  ["strong-ac-outdoor","w_kit_west",7.4005,-0.365],
  ["strong-floor-kitchen-gbath-robot","w_kit_south",9.35,1.4475],
  ["strong-floor-kitchen-kitchen-purifier","w_kit_south",9.35,1.4475],
  ["strong-floor-dishwasher-kitchen-dishwasher","w_kit_south",10.1,1.4475],
  ["strong-floor-disposer-kitchen-disposer","w_kit_south",10.1,1.4475],
  ["strong-floor-oven-kitchen-oven","w_kit_south",10.1,1.4475],
  ["strong-floor-living-living-water","w_part_b",11.15,4.215],
  ["strong-floor-master-master-bed-l","w_strip_east",4.2654,4.9],
  ["strong-floor-master-master-bed-l","w_part_a",9.423,4.9],
  ["strong-floor-master-master-bed-l","w_part_b",10.8,4.215],
  ["strong-floor-study-desk-south","w_st_north",6.85,5.315],
  ["strong-floor-study-desk-south","w_part_a",9.423,4.25],
  ["strong-floor-study-desk-south","w_part_b",10.8,4.215],
  ["strong-floor-rooms-study-extra","w_be_west",13.4704,4.65],
  ["strong-floor-rooms-study-extra","w_part_b",10.8,4.215],
  ["strong-floor-rooms-child-bed","w_nw_south",4.63,4.0525],
  ["strong-light-living-switch-entrance","w_part_a",9.423,4.6],
  ["strong-light-living-switch-entrance","w_part_b",12.8255,4.215],
  ["strong-light-gbath-mirror","w_gbath_south_entry",6.7,4.0975],
  ["strong-light-living","w_part_a",9.423,4.6],
  ["strong-light-living-west-downlights","w_st_partition",7.60045,5.51],
  ["strong-light-living-east-downlights","w_part_a",9.423,4.6],
  ["strong-light-entry-base","w_part_a",9.423,4.6],
  ["strong-light-entry-base","w_part_b",12.2455,4.215],
  ["strong-light-master","w_strip_east",4.2654,4.6],
  ["strong-light-parent","w_st_north",5.5,5.315],
  ["strong-light-child","w_nw_south",4.288,4.0525],
  ["strong-light-study","w_part_a",9.423,4.6],
  ["strong-light-kitchen","w_kit_south",8.6005,1.4475],
  ["strong-ded-washer-dryer","w_gbath_east",7.4005,1.55],
  ["strong-ded-washer-dryer","w_gbath_west",5.7504,1.55],
  ["strong-ded-washer-dryer","w_balc_west",5.8005,1.3],
  ["strong-ded-bathheaters-mbath","w_strip_east",4.2654,4.6],
  ["strong-ded-bathheaters-mbath","w_mbath_east",2.7755,2.3],
  ["strong-ded-bathheaters-mbath","w_nw_south",4.1,4.0525],
  ["strong-light-mbath-mirror","w_strip_east",4.2654,4.6],
  ["strong-light-mbath-mirror","w_mbath_south",0.3,2.6025],
  ["strong-ded-bathheaters-gbath","w_gbath_south_entry",6.7,4.0975],
  ["strong-power-living","w_ent_west",10.9855,1.49],
  ["strong-power-living","w_blk_north",11.15,2.45],
  ["strong-power-living","w_part_b",11.15,4.215],
  ["strong-power-kitchen","w_kit_south",8.6,1.4475],
  ["strong-power-kitchen-appliance-cabinet","w_kit_south",7.55,1.4475],
  ["strong-power-kitchen-hood","w_kit_south",8.6,1.4475],
  ["strong-power-kitchen-gas","w_kit_south",8.6,1.4475],
  ["strong-light-kitchen-soffit","w_kit_south",8.6,1.4475],
  ["strong-power-kitchen-waterheater","w_kit_balc_door",7.4005,0.23],
  ["strong-power-gbath","w_gbath_south_entry",6.7,4.0975],
  ["strong-power-mbath-service","w_strip_east",4.2654,4.6],
  ["weak-floor-living","w_st_partition",7.9,5.51],
  ["weak-floor-master","w_strip_east",4.2654,4.6],
  ["weak-floor-parent","w_st_north",6.6,5.315],
  ["weak-floor-master-west","w_strip_east",4.2654,4.45],
  // 2026-12-26 业主裁定入户花园给水改走垫层：water-garden-cold-a/b 两条候选线各补 w_ent_south_w
  // 无 at 声明 1 条（复用开发商门头原有孔；A/B 取同一名义中心线，派生穿点同键并一孔，96→98）。
  ["water-garden-cold-a","w_ent_south_w",12.2,2.155],
  ["water-garden-cold-b","w_ent_south_w",12.2,2.155],
  ["water-water-heater-inlet-requirement","w_kit_balc_door",7.4005,0.05],
  ["water-v1-heater-to-mbath-hot","w_kit_balc_door",7.4005,0.17],
  ["water-v1-heater-to-mbath-hot","w_strip_east",4.2654,4.44],
  ["water-v1-heater-to-mbath-hot","w_mbath_south",1.43,2.6025],
  ["water-v1-heater-to-gbath-hot","w_kit_balc_door",7.4005,0.29],
  ["water-v1-recirc-loop","w_mbath_south",1.67,2.6025],
  ["water-v1-recirc-loop","w_strip_east",4.2654,4.68],
  ["water-v1-recirc-loop","w_kit_balc_door",7.4005,0.41],
  ["refrigerant-trunk","w_kit_west",7.4005,-0.8275],
  ["refrigerant-master","w_strip_east",4.2654,4.6],
  ["refrigerant-child","w_nw_south",4.35,4.0525],
  ["condensate-living","w_part_a",9.423,4.6],
  ["condensate-living","w_vrv_east",7.4005,0.82],
  ["condensate-master","w_strip_east",4.2654,4.6],
  ["condensate-master","w_vrv_east",7.4005,0.88],
  ["condensate-study","w_part_b",9.48,4.215],
  ["condensate-study","w_vrv_east",7.4005,1.12],
  ["condensate-parent","w_st_north",6.6354,5.315],
  ["condensate-parent","w_vrv_east",7.4005,0.94],
  ["condensate-child","w_gbath_west",5.7504,3.7525],
  ["condensate-child","w_gbath_south_entry",6,4.0975],
  ["condensate-child","w_vrv_east",7.4005,1],
  ["refrigerant-dining","w_part_b",10.9405,4.215],
  ["refrigerant-dining","w_part_a",9.423,4.3],
  ["condensate-dining","w_part_b",10.7355,4.215],
  ["condensate-dining","w_part_a",9.423,4.6],
  ["condensate-dining","w_vrv_east",7.4005,1.06],
  ["strong-power-parent-child-study-curtain","w_st_north",5.5,5.315],
  ["strong-power-child-curtain","w_nw_south",5.56,4.0525],
  ["strong-light-entry-night-guest-door","w_part_b",12.8255,4.215],
  ["strong-power-foyer-sensor-night","w_part_a",9.423,4.6],
  ["strong-power-foyer-sensor-night","w_part_b",11.6054,4.215],
  ["strong-light-balcony","w_gbath_east",7.4005,2.17],
  ["strong-light-balcony","w_balc_south",6.783276397515528,1.3575],
];
const KEPT_46: Array<[string, string]> = [
  ["strong-ac-study","w_be_west"],
  ["strong-power-gbath-vanity-branch","w_gbath_east"],
  ["strong-ded-balcony-dryer-branch","w_balc_west"],
  ["strong-light-dining","w_gbath_east"],
  ["strong-light-dining","w_gbath_south_entry"],
  ["strong-light-child","w_strip_east"],
  ["strong-light-study","w_be_west"],
  ["strong-light-kitchen","w_gbath_east"],
  ["strong-light-kitchen","w_gbath_south_entry"],
  ["strong-ded-washer-dryer","w_balc_south"],
  ["strong-ded-washer-dryer","w_gbath_south_entry"],
  ["strong-power-kitchen","w_gbath_east"],
  ["strong-power-kitchen","w_gbath_south_entry"],
  ["strong-power-kitchen-hood","w_gbath_east"],
  ["strong-power-kitchen-hood","w_gbath_south_entry"],
  ["strong-power-kitchen-gas","w_gbath_east"],
  ["strong-power-kitchen-gas","w_gbath_south_entry"],
  ["strong-light-kitchen-soffit","w_gbath_east"],
  ["strong-light-kitchen-soffit","w_gbath_south_entry"],
  ["strong-power-kitchen-waterheater","w_kit_south"],
  ["strong-power-gbath","w_gbath_east"],
  ["strong-power-gbath","w_gbath_east"],
  ["strong-power-mbath-service","w_mbath_south"],
  ["water-v1-heater-to-mbath-hot","w_kit_south"],
  ["water-v1-entry-to-mbath-cold","w_kit_south"],
  ["water-v1-entry-to-mbath-cold","w_strip_east"],
  ["water-v1-entry-to-mbath-cold","w_mbath_south"],
  ["water-v1-heater-to-gbath-hot","w_kit_south"],
  ["water-v1-heater-to-gbath-hot","w_gbath_south_entry"],
  ["water-v1-entry-to-gbath-cold","w_kit_south"],
  ["water-v1-entry-to-gbath-cold","w_gbath_south_entry"],
  ["water-v1-recirc-loop","w_kit_south"],
  ["refrigerant-trunk","w_kit_south"],
  ["refrigerant-trunk","w_part_a"],
  ["refrigerant-study","w_be_west"],
  ["refrigerant-study","w_part_a"],
  ["condensate-living","w_kit_south"],
  ["condensate-master","w_kit_south"],
  ["condensate-study","w_be_west"],
  ["condensate-study","w_kit_south"],
  ["condensate-parent","w_kit_south"],
  ["condensate-child","w_kit_south"],
  ["condensate-dining","w_kit_south"],
  ["strong-light-bedrooms-parent-door","w_st_north"],
  ["strong-light-balcony","w_gbath_south_entry"],
];

const declarationsOf = (parsed: MepCoordination): Array<{ route: MepRoute; wall: string; entry: Record<string, unknown> }> => {
  const out: Array<{ route: MepRoute; wall: string; entry: Record<string, unknown> }> = [];
  for (const route of parsed.routes) {
    const raw = (route as unknown as { penetration?: unknown }).penetration;
    if (!Array.isArray(raw)) continue;
    for (const entry of raw as Array<Record<string, unknown>>) out.push({ route, wall: String(entry.wall), entry });
  }
  return out;
};

test('95 条无 at 声明（2026-12-29餐厅42过渡50东移45：三线穿w_part_b派生x随端点东移45、声明数不变；2026-12-28餐厅42贴百叶面：三线穿w_part_b派生x随端点西移472.4、声明数不变；2026-12-28 修书房空调穿柜：refrigerant-parent 改过门头无穿墙声明 −1，96→95；2026-12-25体验方案42移玄关三线补穿薄隔墙无at声明+6、supply-air-dining短接删1，91→96，export-penetration-pins实算；2026-12-23 删台面上插座走线 w_kit_south 无 at 声明 −1，92→91；2026-12-19 外机插座挪室外侧新增无 at 声明 +1，90→91；2026-12-19 v17 收口 export-penetration-pins 实算 93→90；2026-12-18 删主卫马桶/淋浴 bay 筒灯路线 strong-light-mbath-north 带走 w_strip_east/w_mbath_south 两条无 at 声明、两卫 spare 路线无穿墙声明，96→94；2026-12-17 镜柜面光主卫补线 +2、客卫改线不增，94→96；2026-12-16 餐厅段贴墙删 w_part_a/w_part_b 4 条，94→90；上一态：2026-12-16 零承重墙开孔改道 100→94；上一态：2026-12-16 弱电不走吊顶删 weak-ap-master 3 条，103→100）：派生交点逐一等于当前几何实算值（≤1e-9）', () => {
  const declared = new Set(declarationsOf(config).map((d) => `${d.route.id}@${d.wall}`));
  // 2026-11-14 全带泵重画：声明总数 60→61——condensate-parent 新路由正交穿
  // w_st_north (5.40,5.55)，新增 1 条穿墙声明（旧路由 z=6.0/6.10 全程在墙南、
  // 从未穿该墙）；condensate-master 1 换 1（w_mbath_south→w_strip_east），
  // condensate-child 声明不变（穿点由 (5.6,3.87) 改 (5.6,4.20)）。
  // 2026-11-16 关系化批：声明总数 61→62——strong-light-child 新增 w_strip_east
  // 声明 1 条（gap-2 斜线拆正交：旧对角 (4.35,4.6)→(4.1,4.0) 不穿该墙，新正交腿
  // (4.35,4.6)→(4.1,4.6) 在 (4.2,4.6) 严格穿墙，带手写 at，见 KEPT_45；PIN_46 派生表不变）。
  // 2026-11-26/27 量房回填 PR #270：声明总数 62→87（+34/−9）。新增 34 条：
  //   客卫南墙/阳台南墙/客卫东墙穿墙声明（w_gbath_south/w_balc_south/w_gbath_east 沿线
  //   10 条东西向路由新穿墙，共 22 条：strong-ac-outdoor、strong-ded-dishwasher、
  //   strong-ded-fridge-living、strong-ded-washer-dryer、strong-light-balcony、
  //   strong-light-dining、strong-light-kitchen、strong-power-kitchen、
  //   strong-power-kitchen-east、refrigerant-trunk）+ strong-power-child@w_strip_east、
  //   strong-power-living@w_be_west/@w_liv_east_s、strong-power-mbath-service@w_mbath_south、
  //   strong-power-waterbar@w_gbath_east_open_vanity、supply-air-child@w_nw_south/@w_strip_east、
  //   water-balcony@w_vrv_east、water-v1-recirc-loop@w_balc_west/@w_mbath_east/@w_vrv_east、
  //   weak-master@w_mb_east（12 条）。删除 9 条：drain-gbath-vanity-to-riser@w_gbath_south、
  //   drain-mbath-vanity-to-riser@w_mbath_south、refrigerant-trunk@w_vrv_east、
  //   strong-ded-bathheaters-mbath@w_mbath_south、water-balcony@w_balc_east、
  //   water-guest-bath@w_gbath_south、water-hot-water-gbath-requirement@w_gbath_south、
  //   water-hot-water-mbath-requirement@w_mbath_south、water-master-bath@w_mbath_south。
  //   另有 2 条孤儿声明仍计入 87（refrigerant-child@w_nw_south、
  //   condensate-child@w_gbath_west_open_vanity），但不可派生、未进 DERIVED_114——
  //   69 = 87 − 16 条保留手写 at − 2 条孤儿声明，见计数契约测试注。
  // 2026-11-27 自家设计走一轮：声明总数 87→103（+18/−2）。新增 18 条：客卫南缘入口墙
  //   w_gbath_south_entry 17 条（strong-ac-outdoor、strong-light-dining、strong-light-kitchen、
  //   strong-ded-dishwasher、strong-ded-washer-dryer、strong-ded-bathheaters-gbath、
  //   strong-power-kitchen、strong-power-gbath、refrigerant-trunk、condensate-living、
  //   condensate-master、condensate-parent、condensate-dining、strong-ded-fridge-living、
  //   strong-power-waterbar、strong-power-kitchen-east、strong-light-balcony）+
  //   condensate-child@w_nw_south 1 条（冷凝水改道后新增穿儿童房南墙声明）。
  //   删除 2 条：supply-air-child@w_nw_south/@w_strip_east（送风支管改道不再穿墙）。
  //   两条旧孤儿声明本轮转正（均可派生），孤儿清零；67 = 103 − 16 条保留手写 at
  //   − 20 条后加无 at 声明（17 条新墙声明 + refrigerant-child@w_nw_south +
  //   condensate-child@w_nw_south/@w_gbath_west_open_vanity，自始无 at、可派生）。
  // 2026-11-28 9 条拍板实施（A2/A3）：声明总数 103→99（删 4 条：strong-ded-fridge-living
  //   @w_gbath_south/@w_gbath_east/@w_gbath_south_entry——冰箱专线改地面开槽不再穿客卫墙；
  //   weak-master@w_mb_east——弱电备用线改走主卧入户门不再穿主卧东墙进书房）。其中 3 条
  //   在 DERIVED_114 内（fridge@w_gbath_south/@w_gbath_east、weak-master@w_mb_east），1 条在后加
  //   无 at 声明内（fridge@w_gbath_south_entry，17 条新墙声明→16 条）；64 = 99 − 16 条
  //   保留手写 at − 19 条后加无 at 声明。
  // 2026-11-30 阶段 3.9：99→144（+56 条重标新穿墙声明 −11 条孤儿/删除墙声明）；
  // 其中 98 条无 at 可派生、50 条保留手写 at，见 DERIVED_114 / KEPT_45。
  // 2026-12-02 外机迁移：146→147（+1 无 at：refrigerant-trunk@w_kit_west，
  // 路线自新外机东侧接管点在室外升至 2.70m 后正交穿墙，穿点 (7.4005,−0.75)；
  // 98 条无 at / 50 条保留手写。旧 w_kit_balc_door 穿点声明已由本次迁移替换。
  // 2026-12-02 独立复核修复：补热水器/机器人强电专线，147→149（+2 无 at，均可派生）；
  // 两处新穿墙声明落入既有孔位，孔位仍 81。
  // 2026-12-05 迭代 balcony-basin：159→161（+2 无 at，均可派生：water-balcony-basin@w_kit_west 与 water-balcony 同孔、
  // drain-balcony-basin-to-riser@w_balc_south 新孔；已补入 DERIVED_114）。
  // 2026-12-05 走地整改（2026-12-06 在新基线落地）：171→160——低位强弱电 28 条走顶路线及其穿墙声明随路线删除，
  // 新增走垫层/走顶支线 49 条带来一批新声明（门洞地面过线按套管预埋声明）；表由 scripts/design/wiring-floor/
  // export-penetration-pins.ts 从当前 config 实算导出（无 at 可派生 114 / 保留手写 46 / 不可派生 0），未手写坐标。
  // 2026-12-06 主卫环境灯开关挪位：160→159——strong-light-mbath-switch 改经主卧上飘窗台体内下引，不再穿 w_mbath_south，其手写 at 声明删除。
  assert.equal(declarationsOf(config).length, 142, '穿墙声明总数应为 142（2026-12-28 修书房空调穿柜 refrigerant-parent 删声明 −1，143→142；2026-12-26 业主裁定入户花园给水改走垫层：water-garden-cold-a/b 两条候选线各补 w_ent_south_w 无 at 声明 1 条（复用开发商门头原有孔、A/B 同名义中心线并一孔），141→143；2026-12-25体验方案42移玄关：冷媒/强电/冷凝三线各补穿待拆薄隔墙w_part_a/w_part_b声明+6、supply-air-dining短接删w_part_a声明-1，136→141，零承重墙开孔；2026-12-23 西南角改带台面下柜、删台面上插座走线 strong-power-kitchen-counter-west 带走 1 条 w_kit_south 声明，137→136；2026-12-23 台面上插座走线新增 w_kit_south 无 at 声明 +1，136→137；2026-12-19 外机插座挪室外侧 strong-ac-outdoor 新增 w_kit_west 穿墙声明 +1，135→136；2026-12-19 v17 收口机器实算 138→135；2026-12-18 删主卫马桶/淋浴 bay 筒灯：strong-light-mbath-north 退役带走 2 条声明（w_strip_east/w_mbath_south）、strong-light-mbath-corner 本无声明、两卫 spare 路线 strong-light-mbath-spare/strong-light-gbath-spare 无穿墙声明，140→138；2026-12-18 RO移台盆下强电新增门洞过线声明+1，139→140；2026-12-17 镜柜面光主卫补线穿 w_strip_east/w_mbath_south +2，137→139；此前同日补客卫照明两条走线 +2，135→137；2026-12-16 侧长底短 return-air-dining 不再穿 w_part_a 删 1 条，136→135；2026-12-16 餐厅段贴墙删 w_part_a/w_part_b 4 条，140→136；上一态：2026-12-16 零承重墙开孔改道：给水/冷凝改门洞开口+砌体墙，声明 135→140；上一态 135 = 2026-12-16 业主裁定弱电不走吊顶删 weak-ap-master 带走 3 条声明，138→135；上一态 138 = 2026-12-16 业主裁定删四条弱电路线带走 6 条声明，144→138；2026-12-16 客餐厅空调 A 方案（PR #299 rebase 合并树实算）：supply-air-dining 功能槽东移、支管东行穿 w_part_a 薄隔墙新增无 at 声明 1 条（派生穿点 9.423,4.35，独立成孔），声明 143→144、孔位 74→75；上一态 2026-12-16 删除入户花园退役给排水两点：water-garden-requirement / drain-garden-requirement 两路线各删 1 条声明，145→143；上一态 2026-12-16 水路穿承重墙整改：主卫冷/热/回水绕 w_mbath_east 剪力墙、冷水改经口袋门洞+走廊+门洞地面过线，声明 +2（143→145）、剪力墙穿孔 3→0；上一态 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 穿 w_part_a / w_part_b 两条声明（与 strong-light-living-switch-entrance 同孔、无 at 可派生），141→143；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 strong-power-child-curtain 的 w_nw_south 过门头声明 1 条（无 at、可派生），140→141；上一态 2026-12-15 热水器迁生活阳台西墙：删 w_kit_west 上2026-12-15 热水器迁生活阳台西墙：删 w_kit_west 上 water-balcony / mbath-hot / gbath-hot / recirc / flue / gas 6 条声明、新增 w_kit_balc_door 冷水与插座专线门洞地面过线 2 条、w_kit_south 插座专线声明保留，144→140）；此前 2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer 的 w_kit_south 门洞地面过线声明，143→144；2026-12-14 网络汇聚点入导台柜：weak-floor-gateway 与 strong-floor-living-gateway 均不再穿 w_st_partition，各删 1 条声明，145→143；此前 2026-12-12 阳台盆退场删 water-balcony-basin/drain-balcony-basin-to-riser 两路线各 1 条穿墙声明，147→145；2026-12-10 批 A：删中心地插支线 strong-floor-living-living-center 的 w_part_b 声明 −1，东墙墙插支线改回上游节点后同墙同孔补声明 +1，净 0；同日两条灯带供电路线退场 −1；此前合并 B1 flue/gas 两候选线 +2；2026-12-09 走地第二批净减 2：仅 strong-main 改走地删 2 条待拆薄隔墙声明；strong-power-living 改走地 3→3 仅换墙、strong-ded-washer-dryer 缩短共段 5→5 一条未删，实测 HEAD^→HEAD；此前 2026-12-09 入户花园用电点位全删 154→148；立管回填/冷凝水改排 152→154）');
  assert.equal(declarationsOf(config).filter((d) => d.entry.at === undefined).length, DERIVED_96.length, '无 at 声明必须全部在钉值表内（表 = 全量，不是子集）');
  for (const [routeId, wallId, x, z] of DERIVED_96) {
    const route = config.routes.find((item) => item.id === routeId);
    assert.ok(route, `route ${routeId} 存在`);
    assert.ok(!declarationsOf(config).some((d) => d.route.id === routeId && d.wall === wallId && d.entry.at !== undefined),
      `${routeId}@${wallId} 的 at 应已删除`);
    const wall = wallsById.get(wallId);
    assert.ok(wall, `wall ${wallId} 存在`);
    const derived = deriveMepPenetrationPoint(routePoints(route), wall);
    assert.ok('point' in derived, `${routeId}@${wallId} 应可派生唯一交点`);
    assert.ok(Math.hypot(derived.point.x - x, derived.point.z - z) <= 1e-9,
      `${routeId}@${wallId}: 派生 (${derived.point.x},${derived.point.z}) vs 被删声明 (${x},${z})`);
  }
});

test('46 条保留手写（2026-12-16 零承重墙开孔门洞/砌体穿点手写 at 35→46）：at 原样在场，height/note 未动', () => {
  const flat = declarationsOf(config);
  // 2026-12-05 走地整改落地：48→46（随旧路线删除的手写 at 多于新增）；表 = 全量。
  // 2026-12-06 主卫环境灯开关挪位：46→45（strong-light-mbath-switch@w_mbath_south 不再穿墙，声明删除）；表 = 全量。
  assert.equal(flat.filter((d) => d.entry.at !== undefined).length, KEPT_46.length, '手写 at 声明必须全部在钉值表内');
  for (const [routeId, wallId] of KEPT_46) {
    const found = flat.find((d) => d.route.id === routeId && d.wall === wallId);
    assert.ok(found, `${routeId}@${wallId} 声明在场`);
    assert.ok(found.entry.at !== undefined, `${routeId}@${wallId} 的 at 保留手写`);
    assert.ok(found.entry.height !== undefined, `${routeId}@${wallId} 的 height 在场`);
    assert.ok(typeof found.entry.note === 'string' && found.entry.note.length > 0, `${routeId}@${wallId} 的 note 在场`);
  }
  // 2026-11-30 阶段 3.9：能唯一派生的保留 at 已随墙线对齐到派生值（≤1e-9）；
  // E 类意图点/端点压墙点无唯一交点，at 必须保留，并由真实配置 lint 的
  // orphaned/mismatch 双零契约接住。
  for (const [routeId, wallId] of KEPT_46) {
    const route = config.routes.find((item) => item.id === routeId)!;
    const wall = wallsById.get(wallId)!;
    const derived = deriveMepPenetrationPoint(routePoints(route), wall);
    if ('point' in derived) {
      const declaredAt = declarationsOf(config).find((d) => d.route.id === routeId && d.wall === wallId)!.entry.at as { x: number; z: number };
      assert.ok(Math.hypot(derived.point.x - declaredAt.x, derived.point.z - declaredAt.z) <= 1e-9,
        `${routeId}@${wallId} 保留 at 应与唯一派生交点一致`);
    }
  }
});

test('takeoff 孔数 = 109（2026-12-25体验方案42移玄关三线穿薄隔墙新增孔位+2，107→109；2026-12-23 删台面上插座走线穿孔 −1，108→107；2026-12-19 外机插座挪室外侧新增 w_kit_west 穿孔 +1，106→107；2026-12-19 v17 收口机器实算 109→106；2026-12-18 删 bay 筒灯路线 covered 层声明 −2，111→109；2026-12-18 RO强电门洞声明+1，110→111；2026-12-17 镜柜面光主卫补线同孔带 +2、客卫照明 +2，106→110；2026-12-16 餐厅段贴墙删待拆薄墙孔 110→106；上一态：2026-12-16 零承重墙开孔 106→110；上一态 106：派生口径），与旧数组长度口径一致', () => {
  const rules = load<MepTakeoffRules>('config/mep-takeoff.yaml');
  const topology = load<{ circuits: never[]; controls?: never[] }>(rules.sources.circuits);
  const takeoffInput = {
    electrical: electrical as never,
    plumbing: plumbing as never,
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: config.routes,
    resolution,
    rules,
  };
  const withWalls = computeMepTakeoff({ ...takeoffInput, penetrationWalls: catalog.getWalls() });
  const legacy = computeMepTakeoff(takeoffInput);
  // 2026-11-16 关系化批：46→47——strong-light-child 新增 w_strip_east 声明 1 条
  // （(4.2,4.6)，height 2.55，派生严格交点与声明 at 相等），该孔计入 takeoff。
  // 2026-11-26/27 量房回填 PR #270：47→71（+24）。takeoff 只计 covered 层
  // （strong/weak/water/drainage）physical 路由上的声明：新增计入 +30（新增 34 条声明中
  //   supply-air-child ×2、refrigerant-trunk ×2 层不在 covered 内，不计）− 删除计入 −6
  //   （删除 9 条中 refrigerant-trunk@w_vrv_east 层不在 covered 内、
  //   water-hot-water-gbath-requirement 与 water-hot-water-mbath-requirement 为 candidate
  //   路由，均不计；其余 6 条 drain-gbath-vanity、drain-mbath-vanity、
  //   strong-ded-bathheaters-mbath、water-balcony、water-guest-bath、water-master-bath 均计入）。
  //   另：strong-ac-child 的 1 条声明因 sock_child_ac 双 pending（deferred）被 takeoff
  //   整路跳过，不计；2 条孤儿声明（refrigerant-child、condensate-child）所在路由层不在
  //   covered 内 / 为 candidate，均不到计数行，故 deriveErrors 仍为空。
  // 2026-11-27 自家设计走一轮：71→83（+12）。新增计入 +12：新墙 w_gbath_south_entry
  //   17 条声明中 12 条强电 physical 路由计入（strong-ac-outdoor、strong-light-dining、
  //   strong-light-kitchen、strong-ded-dishwasher、strong-ded-washer-dryer、
  //   strong-ded-bathheaters-gbath、strong-power-kitchen、strong-power-gbath、
  //   strong-ded-fridge-living、strong-power-waterbar、strong-power-kitchen-east、
  //   strong-light-balcony）；同墙 refrigerant-trunk ×1 与 condensate ×4（living/master/
  //   parent/dining）层不在 covered 内，不计；condensate-child@w_nw_south 为 candidate
  //   冷凝路由，不计；删除 2 条 supply-air-child 声明为 supply_air 层，本就不计。
  // 2026-11-28 9 条拍板实施（A2/A3）：83→79（−4）。A2 冰箱专线改地面开槽删
  //   strong-ded-fridge-living@w_gbath_south/@w_gbath_east/@w_gbath_south_entry 3 条
  //   （强电 physical，均计入）；A3 弱电备用线改走主卧入户门删 weak-master@w_mb_east
  //   1 条（弱电 physical，计入）。
  // 2026-11-30 阶段 3.9：79→120（+41，重标新增/改挂声明进入 covered 层 physical 算量）。
  // 2026-12-05 走地整改落地：150→139——走顶专线改走垫层后，原经 w_st_north / w_be_west / w_strip_east 的穿孔随路线删除，
  // 垫层内门洞地面过线按门洞下预埋套管声明、计入孔数（COST-040-16 口径）。
  // 2026-12-06 主卫环境灯开关挪位：139→138——strong-light-mbath-switch 不再穿 w_mbath_south，孔 w_mbath_south@2.420,2.603 无他路共用、随之消失。
  assert.equal(withWalls.devices.penetrations, 109, '派生口径孔数（2026-12-25体验方案+2，107→109；2026-12-23 删台面上插座走线，108→107；喂 mep-quotes extra_penetration 元/孔）；2026-12-19 外机穿孔 +1，106→107；2026-12-19 v17 收口 109→106；2026-12-18 删主卫 bay 筒灯路线 strong-light-mbath-north covered 层声明 −2（spare 路线无声明），111→109；2026-12-16 餐厅段贴墙删待拆薄墙孔 110→106；上一态：2026-12-16 零承重墙开孔改道门洞/砌体穿点计入，106→110；上一态：2026-12-16 弱电不走吊顶删 weak-ap-master 109→106；上一态 109 = 2026-12-16 删四条弱电路线 115→109；2026-12-16 水路穿承重墙整改：covered 层声明 +2，113→115；上一态 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 穿 w_part_a / w_part_b 两条声明（covered 层，与 strong-light-living-switch-entrance 同孔），111→113；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：strong-power-child-curtain 的 w_nw_south@5.56,4.0525 过门头孔为独立新孔（covered 层），110→111；上一态 2026-12-15 热水器迁生活阳台西墙：covered 层删 w_kit_west 4 条（water-balcony/mbath-hot/gbath-hot/recirc）、增 w_kit_balc_door 2 条（冷水/插座专线），112→110；2026-12-14 新增垃圾处理器走地路线的 w_kit_south 门洞地面过线孔（与洗碗机路线同孔位），111→112；2026-12-14 网络汇聚点入导台柜：weak-floor-gateway / strong-floor-living-gateway 不再穿 w_st_partition，113→111；2026-12-12 阳台盆退场 115→113；2026-12-10 两条灯带供电路线退场 116→115；此前走地第二批 118→116'); // 2026-12-09 业主裁定删入户花园两条供电路线 124→118；同日此前实算 131→124
  assert.equal(legacy.devices.penetrations, 109, '旧口径（2026-12-25体验方案+2，107→109；2026-12-23 删台面上插座走线，108→107；2026-12-19 外机穿孔 +1，106→107；2026-12-19 v17 收口 109→106；2026-12-18 删 bay 筒灯路线声明 −2，111→109；2026-12-16 餐厅段贴墙 110→106；上一态零承重墙开孔 106→110）（未传墙几何的手搭输入路径）同值；2026-12-16 弱电不走吊顶删 weak-ap-master 109→106；上一态 109 = 2026-12-16 删四条弱电路线 115→109；2026-12-16 水路穿承重墙整改 covered 层 +2，113→115；上一态 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 穿 w_part_a / w_part_b 两条声明（覆盖层 +2，同孔），111→113；2026-12-15 儿童房窗帘电位孔 +1 后 110→111；上一态 2026-12-15 热水器迁生活阳台西墙后 112→110；2026-12-14 新增垃圾处理器走地路线的 w_kit_south 门洞地面过线孔 111→112；2026-12-14 网络汇聚点入导台柜 113→111；2026-12-12 阳台盆退场 115→113；2026-12-10 两条灯带供电路线退场 116→115');
  const deriveErrors = withWalls.unresolved.filter((item) => item.reason.includes('穿墙声明'));
  assert.deepEqual(deriveErrors, [], '派生口径下不允许出现不可定位的穿墙声明');
});

test('countRoutePenetrations fail-closed：不可派生且无手写 at → unresolved 且不计孔', () => {
  const unresolved: Array<{ id: string; reason: string; kind?: 'error' | 'pending' }> = [];
  const wall = { id: 'w_x', x1: 0, z1: 5, x2: 10, z2: 5 };
  const walls = new Map([['w_x', wall]]);
  // 唯一 strict 交点、无 at → 计孔
  const crossingPoints = [{ x: 1, z: 4 }, { x: 1, z: 6 }];
  const crossing = { id: 'r1', penetration: [{ wall: 'w_x', height: 2.55 }] } as unknown as MepRoute;
  assert.equal(countRoutePenetrations(crossing, crossingPoints, walls, unresolved), 1);
  assert.equal(unresolved.length, 0);
  // 贴墙段穿越（无唯一交点）且无 at → 不计孔 + error
  const huggingPoints = [{ x: 1, z: 4 }, { x: 1, z: 5 }, { x: 9, z: 5 }, { x: 9, z: 6 }];
  const hugging = { id: 'r2', penetration: [{ wall: 'w_x', height: 2.55 }] } as unknown as MepRoute;
  assert.equal(countRoutePenetrations(hugging, huggingPoints, walls, unresolved), 0);
  assert.equal(unresolved.length, 1);
  assert.match(unresolved[0]!.reason, /fail-closed/);
  // 同形路线但保留手写 at → 计孔、无 error
  unresolved.length = 0;
  const huggingDeclared = { ...hugging, penetration: [{ wall: 'w_x', at: { x: 9, z: 5 }, height: 2.55 }] } as unknown as MepRoute;
  assert.equal(countRoutePenetrations(huggingDeclared, huggingPoints, walls, unresolved), 1);
  assert.equal(unresolved.length, 0);
  // 墙不在几何里 → error 不计孔
  unresolved.length = 0;
  const unknownWall = { ...crossing, penetration: [{ wall: 'w_missing', height: 2.55 }] } as unknown as MepRoute;
  assert.equal(countRoutePenetrations(unknownWall, crossingPoints, walls, unresolved), 0);
  assert.equal(unresolved.length, 1);
});

test('lint 可见性：删任一 C 类（共线穿越）声明 → penetration_missing 显形', () => {
  const context = lintContext();
  // 2026-11-27 量房回填后 C 类剩 6 条；water-guest-bath@w_gbath_south 声明已删除
  // （客卫给水重画不再穿该墙，路线亦不穿越——删声明演练不再适用，移除本条）。
  const cClass: Array<[string, string]> = [
    ['strong-ac-study', 'w_be_west'],
    ['strong-light-study', 'w_be_west'],
    ['refrigerant-study', 'w_be_west'],
    // 2026-12-05 走地整改（12-06 落地）：strong-power-parent-child-childbed / -guest-bed-r / -guest-west
    // 三条走顶路线由 strong-floor-rooms-* 走垫层接替，其 w_nw_south / w_be_west 共线声明随之删除；剩 3 条。
  ];
  for (const [routeId, wallId] of cClass) {
    const mutated = structuredClone(config) as MepCoordination;
    const route = mutated.routes.find((item) => item.id === routeId)!;
    const raw = (route as unknown as { penetration?: unknown[] }).penetration!;
    (route as unknown as { penetration: unknown[] }).penetration = raw.filter((entry) => (entry as { wall?: string }).wall !== wallId);
    const result = lintMepCoordination(mutated, sources, context);
    const all = [...result.errors, ...result.warnings];
    const missing = all.filter((issue) => issue.code === 'penetration_missing' && issue.routeId === routeId);
    assert.ok(missing.length >= 1, `删 ${routeId}@${wallId} 声明后 penetration_missing 应显形（D 轨演练 B3 原为 0 告警）`);
    assert.ok(missing.some((issue) => issue.message.includes(wallId)));
  }
});

test('lint 可见性：C 类手写 at 漂移 → penetration_point_mismatch（锚定校验）', () => {
  const context = lintContext();
  // C 类：w_be_west 中线由 13.37 重标到 13.4704（参照 X=…）后，strong-ac-study 的折线
  // 不再沿墙线走一段，穿越形态由 collinear_run 变成 strict（唯一交点 (13.4704,5.9)）——
  // 于是锚定校验走「声明 at 与实测交点偏差 >0.25m」那一支。手写 at 改到 (13.8,5.9)
  // → 偏差 0.33m，必须显形。
  const mutatedC = structuredClone(config) as MepCoordination;
  const routeC = mutatedC.routes.find((item) => item.id === 'strong-ac-study')!;
  const entryC = ((routeC as unknown as { penetration: Array<Record<string, unknown>> }).penetration)[0]!;
  entryC.at = { x: 13.8, z: 5.9 };
  const resultC = lintMepCoordination(mutatedC, sources, context);
  assert.ok([...resultC.errors, ...resultC.warnings].some((issue) => issue.code === 'penetration_point_mismatch' && issue.routeId === 'strong-ac-study'),
    'C 类 at 偏离贴墙段端点应显形（D 轨 §4.3-1：改两处都不对的风险原为零感知）');
  // D 类已空：唯一的 D 类成员 drain-gbath-vanity-to-riser@w_gbath_south 声明已随
  // 2026-11-27 量房回填删除（客卫给水重画，路线不再穿该墙），本测试不再设 D 半——
  // 不虚构合成 D 例，D 形锚定校验随成员回归而恢复。
});

test('lint 可见性：E 类（未触墙意图点）at 丢失 → orphaned/… 显形', () => {
  const context = lintContext();
  const mutated = structuredClone(config) as MepCoordination;
  const route = mutated.routes.find((item) => item.id === 'strong-ded-washer-dryer')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_balc_south')!;
  delete entry.at;
  const result = lintMepCoordination(mutated, sources, context);
  const all = [...result.errors, ...result.warnings];
  assert.ok(all.some((issue) => issue.routeId === 'strong-ded-washer-dryer' && (issue.code === 'penetration_declaration_orphaned' || issue.code === 'penetration_declaration_incomplete')),
    'E 类意图点失去 at 后应显形（设计意图不可派生，删除即丢语义）');
});

test('lint 可见性（验伪轮）：E 类 at 漂离墙线不再静默', () => {
  const context = lintContext();
  // water-kitchen-requirement 的旧门洞穿点已随 2026-12-03 重画删除，E 类探针改用
  // strong-ded-washer-dryer@w_balc_south 的窗墙下意图点 (5.8005,1.3575)（strong-power-living 已于 2026-12-09 改走地，不再有该声明）。
  const mutated = structuredClone(config) as MepCoordination;
  const route = mutated.routes.find((item) => item.id === 'strong-ded-washer-dryer')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_balc_south')!;
  entry.at = { x: 5.8005, z: 1.5575 };
  const result = lintMepCoordination(mutated, sources, context);
  const issues = [...result.errors, ...result.warnings]
    .filter((issue) => issue.code === 'penetration_point_mismatch' && issue.routeId === 'strong-ded-washer-dryer');
  assert.ok(issues.some((issue) => issue.message.includes('off the wall line')), 'E 类 at 漂离墙线必须显形');
});

test('lint 可见性（验伪轮）：E 类沿墙正交滑动不误伤（设计自由度论证）', () => {
  // strong-ded-washer-dryer@w_balc_south 的 at 沿墙滑动 1mm（仍在 5mm 容差内），保持压墙线与正交对齐。
  const context = lintContext();
  const mutated = structuredClone(config) as MepCoordination;
  const route = mutated.routes.find((item) => item.id === 'strong-ded-washer-dryer')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_balc_south')!;
  entry.at = { x: 5.8005, z: 1.3585 };
  const result = lintMepCoordination(mutated, sources, context);
  const mismatch = [...result.errors, ...result.warnings]
    .filter((issue) => issue.code === 'penetration_point_mismatch' && issue.routeId === 'strong-ded-washer-dryer');
  assert.deepEqual(mismatch, [], '保持压墙线+正交对齐的沿墙滑动不误伤（量房自由度）');
});

test('真实配置 lint：penetration_* 计数与 2026-11-16 关系化批后一致', () => {
  const result = lintMepCoordination(config, sources, lintContext());
  const all = [...result.errors, ...result.warnings];
  const count = (code: string): number => all.filter((issue) => issue.code === code).length;
  // 2026-11-14 全带泵重画（issue #98 MEP batch 1）：penetration_door_clearance
  // 16→17、shear_wall_penetration 11→12——均来自 condensate-master 新穿点
  // w_strip_east (4.20,4.60)：距门洞 d_mb 仅 0.05m（过门头穿梁），墙体剪力墙
  // inferred；其余 penetration_* 计数不变（parent 新增的 w_st_north 穿点
  // (5.40,5.55) 在门洞 d_study 西侧、无剪力墙声明，不进这两项）。
  // 2026-11-16 关系化批：penetration_door_clearance 17→18、shear_wall_penetration
  // 12→13——均来自 strong-light-child 新增的同一穿点 w_strip_east (4.20,4.60)
  // 声明（实测 lint：door_clearance 新增 strong-light-child 1 条，shear 新增
  // strong-light-child 1 条；其余 penetration_* 计数不变）。
  // 2026-11-23 通长假梁改道：strong-ded-bathheaters-mbath 穿 w_mbath_south
  // 由 x=2.0（门洞 d_mbath 内）改到 x=2.43（门洞以东实体垛），该条
  // penetration_door_clearance 消失，实算 18→17。lint 上限仍是 18，这里只改
  // 实算快照。shear_wall_penetration 仍是 13。
  // 2026-11-26/27 量房回填 PR #270：door_clearance 17→11、shear 13→17（均与 master 实跑对账）。
  // door −6 = 东南卧门洞 d_bese 南移（z 5.65–6.55 → 4.43–5.31）后旧穿点带
  //   (13.40,5.90/6.29) 脱离门洞 0.15m 圈（strong-ac-study、strong-light-study、
  //   refrigerant-study、condensate-study、strong-power-parent-child-guest-bed-r/
  //   guest-west/guest-north 共 7 条消失）+ 厨房阳台门 d_kit_balc 作废
  //   （strong-ded-washer-dryer 1 条消失）+ weak-ap-master 穿点 (4.16,4.48) 距
  //   d_mb 仅 0.07m 新入圈（+1）；新 d_bese 圈内剩 strong-power-living 1 条
  //   （(13.37,5.46)，0.14m）。shear +4：新增声明落在剪力墙上
  //   （strong-power-child@w_strip_east、weak-master@w_mb_east、
  //   water-v1-recirc-loop@w_mbath_east、supply-air-child@w_strip_east），旧 13 条全留。
  // 2026-11-27 自家设计走一轮：door_clearance 11→17（+6）、shear 17→16（−1）。
  // door +6 = 新墙 w_gbath_south_entry 上 6 条声明落在客卫门洞 d_gbath（x[5.815,6.680]）
  //   0.15m 圈内（strong-ded-bathheaters-gbath (6.70, 0.02m)、strong-power-gbath (6.70, 0.02m)、
  //   condensate-living (6.82, 0.14m)、condensate-master (6.58, 0.00m)、
  //   condensate-parent (6.64, 0.00m)、condensate-dining (6.76, 0.08m)）；穿点均在门洞
  //   跨度内、门头上方过梁上穿（标高 2.657m > 门顶 2.445m），不占门洞净空，见
  //   condensate-parent 穿透 note——lint 计数如实记录，不放行、不改值。
  // shear −1 = supply-air-child@w_strip_east 声明删除（送风支管改道不再穿该剪力墙）。
  // 2026-11-28 9 条拍板实施（A2/A3）：shear 16→15（−1）。减项只来自 A3：
  //   weak-master@w_mb_east 声明删除（弱电备用线改走主卧入户门不再穿主卧东墙，
  //   该墙为剪力墙 inferred）；A2 删的 3 条冰箱专线声明（w_gbath_south/@w_gbath_east/
  //   @w_gbath_south_entry）均不在剪力墙上，不进此项。door_clearance 仍 17。
  // 2026-11-28 家具/走线委托实施：shear 15→14（−1）。减项只来自儿童房书桌插座
  //   strong-power-child 改走吊顶：穿墙声明由 w_strip_east（剪力墙，(4.16,4.00)）
  //   改至 w_nw_south（非剪力墙，(4.35,3.75)），剪力墙穿点少 1 处——为本次改道的
  //   附带收益（少打一处剪力墙孔）。door_clearance 仍 17。
  // orphaned/missing 均钉 0：上一轮的 2 条孤儿声明（refrigerant-child@w_nw_south、
  //   condensate-child@w_gbath_west_open_vanity）本轮改道后均可派生，18 条 missing
  //   （新墙 w_gbath_south_entry 缺声明）本轮 17 条声明补齐，模型缺口清零。
  // 2026-11-30 阶段 3.9：22 条均为过门头穿梁（survey_dependent），见 report.md 新项清单。
  // 2026-12-02 设计变更：22→23（+1：主卧北墙新通顶衣柜盖住 w_mbath_south 实墙段，
  // strong-power-mbath-service 末段改道经主卫门洞 d_mbath 上方过梁带穿南墙，穿点 (1.55,2.00)
  // 落在门洞跨度内 0.00m、标高 2.55m 在门头 2.45m 之上，过门头穿梁，survey 待量房复判）。
  // 2026-12-02 外机迁移：refrigerant-trunk 改穿 w_kit_west，旧 w_kit_balc_door 门头穿孔消失，
  // door_clearance 24→23；新穿点为普通实体墙孔，不进门洞净距检查。
  // 2026-12-03 走线重标校对：axis_living_south_z555 5.455→5.51，strong-power-parent-child-guest-west@w_be_west 手写 at.z 随折点派生交点 5.455→5.51，穿点离开门洞 d_bese 跨区，门头穿梁 23→22。
  // 2026-12-04 主卧假梁北移贴墙：d_mb 洞口重标为 z[4.2425,5.1425]（旧 12-03 口径 z[4.65,5.55]），
  // 使 w_strip_east 上 z≈4.6 的 8 处过门头穿点（strong-ac-master / strong-light-master /
  // strong-light-child / strong-ded-bathheaters-mbath / strong-power-master /
  // strong-power-mbath-service / refrigerant-master / condensate-master）全部落入门洞跨度内，
  // 门头穿梁 22→28（均为 survey_dependent、标高高于门头 2.10，非门垛碰撞）。
  // 2026-12-05 走地整改落地：35→31——消 6（strong-power-master / weak-master 经 w_strip_east、strong-power-living-gateway /
  // strong-power-living-west-wall 经 w_st_north、guest-bed-r / guest-north 经 w_be_west，随旧走顶路线删除），
  // 增 2（入户花园开关与插座两条走顶支线在 d_bese 门洞跨度内 z=4.45 正交穿 w_be_west，标高 2.55 高于门头，过门头穿梁、量房复判）。
  // 2026-12-07 成品门框口径：31→30——strong-floor-rooms-child-bed@d_bnw 从 A1 豁免转为 must_fix 1 条；
  // strong-power-living、condensate-living 两条旧 survey warning 距成品框 0.18m / 约 0.1546m，移出 0.15m 圈。
  // 同日全屋筒灯评审叠加后重算：30→25——主卧/主卫旧飘窗灯路线退出带走 5 条 survey warning；must_fix 1 条不变。
  assert.equal(count('penetration_door_clearance'), 22, '2026-12-28 修书房空调穿柜：strong-ac-parent 过 d_study 门头 +1，21→22；2026-12-26 业主裁定入户花园给水改走垫层：water-garden-cold-a/b 两条候选线穿 w_ent_south_w 穿点 (12.20,2.155) 落 d_ent 门洞跨度内（x 12.20 ∈ [11.6104,12.7604]）、标高 2.70 高于成品门头 2.32，过门头两条 +2，19→21；2026-12-18 删 bay 筒灯路线 strong-light-mbath-north，其 w_strip_east@4.2654,4.6 穿点距门框净距 1 条随删（w_mbath_south 穿点不在净距圈、spare 路线无声明），20→19；2026-12-17 客卫照明两条穿墙声明距门框净距 +2，18→20；2026-12-16 零承重墙开孔改道新增门洞过线净距 1 条，17→18；上一态：2026-12-16 弱电不走吊顶删 weak-ap-master（w_part_b 穿点距门框净距 1 条随删），18→17；上一态 18 = 2026-12-16 走线修复：strong-floor-rooms-child-bed 北行段西移至 x=4.65 穿实体段，must_fix 门框净距 1 条清零，19→18（survey 18 + must_fix 0）；上一态 2026-12-15 业主裁定书房门 d_study 合页改东端：完成切口西缘 x=6.1604→6.2104，走地路线 strong-floor-rooms-parent-bed-r 门洞过线点同步东移 (6.35→6.40,5.51)，距西侧成品门框 0.1896m ≥0.15m，不进净距圈，计数不变（survey 18 + must_fix 1）；上一态 2026-12-15 业主裁定儿童房窗帘电位走线 strong-power-child-curtain 过门头穿 d_bnw（跨度内 x=5.56、2.55m 高于成品门头 2.25m）：survey_dependent +1，实算 18→19；2026-12-14 switch_parent_door 移到 d_study 门洞东侧后 strong-light-bedrooms-parent-door 穿点距成品门框东缘 0.1604m 离开 0.15m 净距圈实算 19→18；2026-12-10 两条灯带供电路线退场后实算 20→19；此前 2026-12-09 业主裁定删入户花园两条供电路线后实算 22→20（survey 19 + must_fix 1）；此前立管回填/冷凝水改排后 25→22（survey 21 + must_fix 1）');
  assert.equal(count('penetration_wall_unknown'), 0);
  assert.equal(count('penetration_declaration_orphaned'), 0);
  assert.equal(count('penetration_declaration_incomplete'), 0);
  assert.equal(count('penetration_missing'), 0);
  assert.equal(count('penetration_point_mismatch'), 0);
  // 2026-11-30 阶段 3.9：重标后剪力墙声明归并/取消，实算 5 条。
  // 2026-12-05 走地整改落地：5→6——入户花园开关、插座两条走顶支线为绕开电梯井，在井道以北各正交穿 w_be_north 一次（+2，inferred 剪力墙），
  // 旧开关支线穿 w_cent_south 的 1 处随改线消失（−1）；core drilling 须结构确认后复核套管与筋位。
  assert.equal(count('shear_wall_penetration'), 1); // 2026-12-16 水路穿承重墙整改：主卫冷/热/回水绕行后水路剪力墙穿孔清零，仅剩 strong-ded-bathheaters-mbath 吊顶穿 w_mbath_east 1 条，4→1；此前 2026-12-09 业主裁定删入户花园两条供电路线，其 w_be_north 剪力墙穿点随之删除，6→4
});

test('冷凝链锚点 deriveMepPenetrationAt：新穿点 (4.2654,4.60) 可派生，旧墙正确诊断，fail-closed 三态', () => {
  // 2026-11-14 全带泵重画：condensate-master 不再穿 w_mbath_south，改穿
  // w_strip_east (4.20,4.60)（与 strong-ac-master 等共用一孔）。旧 pin
  // (2.3, 2.86) 随旧路由作废——本测试改钉新穿点，并断言旧墙改报「无严格交点」
  // 诊断（链已退役，旧墙不再是该路由的穿墙点），不是静默给错点。
  // 2026-11-27 量房回填：w_strip_east x 4.20→4.16，穿点 (4.20,4.60)→(4.16,4.60)。
  // 2026-11-30 阶段 2 几何重标：w_strip_east 中线由参照 X=3905 由 4.16 改 4.2654（原 4.16 为量房回填期的临时线），穿点 (4.16,4.60)→(4.2654,4.60)。
  const derived = deriveMepPenetrationAt(
    config.routes.find((route) => route.id === 'condensate-master'),
    'w_strip_east',
    { sources, walls: layout.walls },
  );
  assert.equal(derived.diagnostic, undefined);
  assert.ok(derived.point);
  assert.ok(Math.hypot(derived.point!.x - 4.2654, derived.point!.z - 4.6) <= 1e-9,
    `派生锚点 (${derived.point!.x},${derived.point!.z}) 应等于新穿点 (4.2654, 4.6)`);
  assert.ok(deriveMepPenetrationAt(
    config.routes.find((route) => route.id === 'condensate-master'),
    'w_mbath_south',
    { sources, walls: layout.walls },
  ).diagnostic, '新路由不穿 w_mbath_south 时必须给诊断、不发明穿点');
  // fail-closed：路线缺失 / 墙缺失
  assert.ok(deriveMepPenetrationAt(undefined, 'w_mbath_south', { sources, walls: layout.walls }).diagnostic);
  assert.ok(deriveMepPenetrationAt(config.routes.find((route) => route.id === 'condensate-master'), 'w_missing', { sources, walls: layout.walls }).diagnostic);
  // C 形路线无唯一交点 → 诊断不给点
  const hugForm = resolveMepWallCrossingForm(
    [{ x: 1, z: 4 }, { x: 1, z: 5 }, { x: 9, z: 5 }, { x: 9, z: 6 }],
    { id: 'w_x', x1: 0, z1: 5, x2: 10, z2: 5 },
  );
  assert.equal(hugForm.form, 'collinear_run');
  const hugDerived = deriveMepPenetrationPoint([{ x: 1, z: 4 }, { x: 1, z: 5 }, { x: 9, z: 5 }, { x: 9, z: 6 }], { id: 'w_x', x1: 0, z1: 5, x2: 10, z2: 5 });
  assert.ok(!('point' in hugDerived) && typeof hugDerived.diagnostic === 'string', 'C 形无唯一交点必须 fail-closed 给诊断');
});

test('穿墙计数契约：142 条声明 / 88 个孔位（2026-12-28 修书房空调穿柜：声明 −1、孔位 +1；2026-12-26 入户花园给水两条候选线同键并一孔 141/86→143/87；2026-12-25分层变体strong-ac-living北偏z4.45独立成孔85→86；同日体验方案声明+5、孔位+2，136/83→141/85；2026-12-23 删台面上插座走线 137→136、孔位不变；2026-12-19 外机插座挪室外侧 +1 声明 +1 孔位；手写 at 或派生点去重），与施工指导文档清点句同值', () => {
  // config/facts.yaml 的 fact.mep_penetration_declarations 只锚定文档清点句的文本（facts-lint 的
  // derived 选择器表达不了「跨路线嵌套数组求和 + 去重」）；本断言从配置机器计算两数并要求文档
  // 同值——guidance:37 的「40 条 / 21 孔位」正是这样 stale 的。孔位 = 同墙同坐标去重（多条路线共用一孔）。
  // **覆盖边界（评审员变异实测，勿过度声称）**：本测试只钉「孔位计数 + 声明条目数」两个数。
  // ① 孔位**坐标移动**（路线改道但孔数不变）它抓不到——由同文件 DERIVED_114 逐点钉值测试负责；
  // ② 文档里另一处历史旧值句它抓不到（只查规范句，verify:facts 的 mirror 同口径）；
  // ③ 有手写 at 的声明改指向不存在的墙它抓不到（孔 key 照算），由 KEPT_45 + takeoff + lint 抓。
  // 三条边界都有既有守卫兜底，但不要以为这一条是全能的。
  const declarations = declarationsOf(config);
  const holes = new Set<string>();
  for (const { route, wall, entry } of declarations) {
    const at = entry.at as { x?: unknown; z?: unknown } | undefined;
    let point: { x: number; z: number };
    if (at && typeof at.x === 'number' && typeof at.z === 'number') {
      point = { x: at.x, z: at.z };
    } else {
      const wallGeometry = wallsById.get(wall);
      assert.ok(wallGeometry, `wall ${wall} 存在`);
      const derived = deriveMepPenetrationPoint(routePoints(route), wallGeometry);
      assert.ok('point' in derived, `${route.id}@${wall} 无手写 at 时必须可派生唯一交点`);
      point = derived.point;
    }
    holes.add(`${wall}@${point.x.toFixed(3)},${point.z.toFixed(3)}`);
  }
  // 2026-11-14 全带泵重画：声明 60→61（parent 新增 w_st_north 1 条），孔位
  // 仍 33——旧主卧孔 w_mbath_south@2.300,2.860 随旧路由消失（−1），新 parent
  // 孔 w_st_north@5.400,5.550 补入（+1），新主卧孔与 strong-ac-master 等共用
  // w_strip_east@4.200,4.600（+0），儿童房孔 (5.6,3.87)→(5.6,4.20) 平移（+0）。
  // 2026-11-16 关系化批：声明 61→62（strong-light-child 新增 w_strip_east 1 条），
  // 孔位仍 33——新声明点 (4.2,4.6) 与既有孔 w_strip_east@4.200,4.600 去重同孔（+0）。
  // 2026-11-17 量价算法审计跟进 blocking 2：冷热立管错开 150mm，冷腿 z=2.76→2.61
  // 后三处穿墙点与热腿分孔（w_gbath_east/w_gbath_west/w_mbath_east 各 +1），孔位 33→36；声明仍 62。
  // 2026-11-26/27 量房回填 PR #270：声明 62→87（+34/−9，见 DERIVED_114 测试头注），
  // 孔位 36→48（+12，机器对账：新增键 44 − 消失键 32）。其中 genuinely 新孔 +17：
  //   w_balc_south@5.700/@6.676/@7.450,1.360、w_balc_west@5.690,1.000、
  //   w_be_west@13.370,5.455、w_gbath_east@7.500,2.700/3.000/3.300、
  //   w_gbath_east_open_vanity@7.500,3.990、w_gbath_south@7.450,3.640、
  //   w_liv_east_s@13.370,9.650、w_mb_east@4.160,6.300、w_mbath_east@2.900,1.000、
  //   w_mbath_south@2.860,2.655、w_nw_south@3.700/@4.100,3.750、
  //   w_strip_east@4.160,4.000；genuinely 消失孔 −6：w_gbath_south@6.900/@7.050,3.550
  //   （声明删除）、w_gbath_west_open_vanity@5.600,4.200（孤儿旧 pin）、
  //   w_mbath_south@0.575/@2.430,2.860（声明删除）、w_vrv_east@7.200,0.550
  //   （声明删除）；+1 来自 w_strip_east@4.600 分裂：派生点随墙移至 (4.16,4.6)，
  //   而 strong-light-child/weak-master 的手写 at (4.2,4.6) 未随墙重打、仍占一孔
  //   （属配置侧 at 滞后，见 KEPT_45 头注）。其余键均为量房墙位移动的同孔改号（净 0）。
  // 注意：本断言的文档清点句部分依赖 docs/mep-construction-guidance.md 同步更新
  // （本轮同批更新为 103 条 / 55 个孔位；若文档句滞后，本测试的文档句断言会红）。
  // 2026-11-27 自家设计走一轮：声明 87→103（+18/−2，见 DERIVED_114 测试头注），
  // 孔位 48→55（+8/−1，机器对账：新增键 8——新墙 w_gbath_south_entry 6 孔
  //   （6.580/6.640/6.700/6.760/6.820/7.450 @ z=4.040）+ w_gbath_west_open_vanity@5.690,3.840
  //   （condensate-child 改道新点）+ w_nw_south@4.400,3.750（condensate-child 新增声明）；
  //   消失键 1——w_nw_south@3.700,3.750（supply-air-child 旧点随路由改道消失；
  //   w_strip_east@4.160,4.000 孔仍由 strong-power-child 同点声明保留）。
  //   两条旧孤儿声明转正后均产生孔位：refrigerant-child@w_nw_south (4.35,3.75) 与
  //   strong-ac-child 同孔（+0）；condensate-child@w_gbath_west_open_vanity (5.69,3.84)
  //   为新增键（计入 +8）。孤儿清零，本测试不再因此红。
  // 2026-11-28 9 条拍板实施（A2/A3）：声明 103→99（删 4 条：冰箱专线改地面开槽删
  //   strong-ded-fridge-living@w_gbath_south/@w_gbath_east/@w_gbath_south_entry，
  //   弱电备用线改走主卧入户门删 weak-master@w_mb_east），孔位 55→54（只少
  //   w_mb_east@4.160,6.300 一孔——该孔仅弱电备用线一家声明；冰箱 3 孔均与他路共用：
  //   w_gbath_south@7.450,3.640、w_gbath_east@7.500,3.300、
  //   w_gbath_south_entry@7.450,4.040 仍在）。文档清点句与 facts 契约同批更新。
  // 2026-11-28 家具/走线委托实施：声明 99 不变（strong-power-child 穿墙声明由
  //   w_strip_east 改 w_nw_south，一出一入），孔位 54→53（只少 w_strip_east@4.160,4.000
  //   一孔——该孔仅儿童房书桌插座旧垫层路由一家声明，随改走吊顶消失；新穿点
  //   w_nw_south@4.350,3.750 与 strong-ac-child / refrigerant-child 同孔，+0）。
  //   文档清点句与 facts 契约同批更新。
  // 2026-12-02 热水器迁移：声明 147→147、孔位 80→78（删除进水/回水的旧 w_vrv_east 穿孔，阳台供水改穿 w_kit_west）（refrigerant-trunk 的
  // w_kit_balc_door 门头穿孔替换为 w_kit_west 新外机侧穿孔），旧孔移除、新孔补入。
  // 2026-12-03 客卫台盆移东墙：删除 drain-gbath-vanity-to-riser@w_gbath_south_entry 一条声明与一个孔位，148→147、74→73。
  // 2026-12-05 迭代 balcony-basin：声明 159→161、孔位 70→71——water-balcony-basin@w_kit_west@7.401,-0.965 与 water-balcony
  // 同孔（+0），drain-balcony-basin-to-riser@w_balc_south@7.068,1.357 新孔（+1）。
  // 2026-12-05 走地整改落地：声明 171→160、孔位 72→89——走垫层路线在门洞下与隔墙脚新增一批彼此不重合的穿孔，
  // 走顶专线的旧孔多与其他路线共孔，删掉不减孔位。
  // 2026-12-06 主卫环境灯开关挪位：声明 160→159、孔位 89→88——strong-light-mbath-switch 不再穿 w_mbath_south，
  // 其孔 w_mbath_south@2.420,2.603 无他路共用。
  // 2026-12-14 网络汇聚点入导台柜：weak-floor-gateway 与 strong-floor-living-gateway 终点改挂 ld.island_cabinet_e、
  // 不再穿 w_st_partition，两条声明删除（143 条）；weak 的孔 w_st_partition@7.45,5.51 无他路共用、随之退出，
  // strong 的孔 w_st_partition@7.6,5.51 与西侧筒灯路由 strong-light-living-west-downlights（7.60045，键按两位小数取整）同孔、仍保留，孔位 77→76。
  assert.equal(declarations.length, 142, '穿墙声明条目数变了（2026-12-28 修书房空调穿柜 −1，143→142；2026-12-26 业主裁定入户花园给水改走垫层：water-garden-cold-a/b 各补 w_ent_south_w 声明 1 条，141→143；2026-12-25体验方案+5，136→141；2026-12-23 删台面上插座走线 −1，137→136；2026-12-23 台面上插座 +1，136→137；2026-12-19 外机插座挪室外侧 +1，135→136；2026-12-19 v17 收口 138→135；2026-12-18 删主卫 bay 筒灯路线 strong-light-mbath-north 带走 2 条声明、spare 路线无声明，140→138；2026-12-18 RO强电+1，139→140；2026-12-17 镜柜面光主卫补线 +2，137→139；此前同日补客卫照明 +2，135→137；2026-12-16 侧长底短删 1 条 136→135；2026-12-16 餐厅段贴墙删 4 条，140→136；上一态：2026-12-16 零承重墙开孔 135→140；上一态：2026-12-16 弱电不走吊顶删 weak-ap-master 138→135；上一态 138 = 2026-12-16 删四条弱电路线 144→138；2026-12-16 客餐厅空调 A 方案（PR #299 rebase 合并树实算）：supply-air-dining 功能槽东移、支管东行穿 w_part_a 薄隔墙新增无 at 声明 1 条（派生穿点 9.423,4.35，独立成孔），声明 143→144、孔位 74→75；上一态 2026-12-16 删除入户花园退役给排水两点：water-garden-requirement / drain-garden-requirement 两路线各删 1 条声明，145→143；上一态 2026-12-16 水路穿承重墙整改：主卫三管绕剪力墙、冷水改门洞过线，声明 143→145；上一态 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 穿 w_part_a / w_part_b 两条声明（无 at 可派生），141→143；2026-12-15 业主裁定儿童房窗帘电位走线 strong-power-child-curtain 新增 w_nw_south 过门头声明 1 条（无 at 可派生），140→141；上一态 2026-12-15 热水器迁生活阳台西墙：删 w_kit_west 上 water-balcony / mbath-hot / gbath-hot / recirc / flue / gas 6 条声明、新增 w_kit_balc_door 冷水与插座专线 2 条、w_kit_south 插座专线声明保留，144→140）；2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer 的 w_kit_south 门洞地面过线声明，143→144；2026-12-14 网络汇聚点入导台柜：weak-floor-gateway / strong-floor-living-gateway 不再穿 w_st_partition，各删 1 条，145→143；2026-12-12 阳台盆退场删两路线声明 147→145；2026-12-10 批 A：中心地插支线 −1、墙插支线 +1，净 0；两条灯带供电路线退场 −1，合并树实算；此前 B1 flue/gas 候选线 146→148）：同步施工指导文档清点句与 facts 契约');
  // 2026-12-03 走线重标校对：上述 w_be_west 穿点由 5.455 移 5.51 后不再与既有孔重合，孔位 72→73。
  // 2026-12-04 主卧假梁北移贴墙：d_mb 洞口重标后，condensate-master 的新穿点
  // w_strip_east@(4.2654,4.6) 与 strong-ac-master 等既有孔重合（仍是一孔），
  // 而 12-03 因 w_be_west@5.51 独立成孔的那处随 strong-power-parent-child-guest-west
  // 手写 at 回退与他路同孔，孔位 73→72（声明仍 147）。
  // 2026-12-07 客卫花洒定稿：water-v1-entry-to-gbath-cold 手写 at 随冷水口 z2.15→2.16，
  // 不再与 strong-ded-washer-dryer 的派生孔 w_gbath_east@7.401,2.150 同孔，孔位 88→89（声明仍 159）。
  // B 版中间态 z1.965 已作废，不作为最终沿革基线。
  // 2026-12-07 全屋筒灯评审：主卧/主卫旧筒灯路线退出，声明 159→152、孔位 87→88（按墙+x+z 键实算）。
  // 2026-12-09 合入客卫分支后实算：声明 152、孔位 89（上面客卫冷水孔 +1 与筒灯评审 −7 条声明互不影响）。
  // 2026-12-11 批二：light_child_dome x 4.10→4.288，strong-light-child@w_nw_south 派生穿点从与既有孔共用变为独立孔 w_nw_south@4.288,4.0525，孔位 77→78
  // 2026-12-14 洗烘并排：strong-ded-washer-dryer 与 strong-ded-balcony-dryer-branch 同穿 w_balc_west@(5.8005,1.30)
  // （标高分别 1.20 / 2.70；去重键「墙+x+z」不含高度，按同一孔位计），孔位 74→73；实际钻孔仍是不同标高的两处。
  assert.equal(holes.size, 88, '孔位数（2026-12-28 修书房空调穿柜：strong-ac-parent 穿点 x5.5→6.9 独立成孔 +1、refrigerant-parent 删声明但 x5.5 孔仍有他路，87→88；2026-12-26 业主裁定入户花园给水改走垫层：water-garden-cold-a/b 穿 w_ent_south_w@12.200,2.155 同键并一孔（复用开发商原有孔）、此前该墙无孔，86→87；2026-12-25分层变体strong-ac-living北偏z4.45穿w_part_a独立成孔85→86；同日体验方案三线穿w_part_a/w_part_b新孔+2，83→85；2026-12-23 台面上插座声明与既有孔同键、孔位不变；2026-12-19 外机插座挪室外侧 w_kit_west 新孔 +1，82→83；2026-12-19 v17 收口机器实算 84→82；2026-12-18 删 bay 筒灯路线 2 条声明均与 strong-light-mbath-mirror 同孔（w_strip_east@4.2654,4.6 / w_mbath_south@0.3,2.6025），孔位仍 84；2026-12-17 内机移门头上方客房冷媒/电源同门洞孔带 83→82；2026-12-17 客卫开关回线新孔 w_gbath_south_entry@6.55、筒灯供电与浴霸同孔，82→83；2026-12-16 侧长底短 return-air-dining 不再穿 w_part_a 删 1 孔 83→82；2026-12-16 餐厅段贴墙删 w_part_a/w_part_b 4 孔，87→83；上一态：2026-12-16 零承重墙开孔：门洞开口/砌体穿点各成孔位，68→87；上一态：2026-12-16 弱电不走吊顶删 weak-ap-master 带走 2 个孔位，70→68；上一态 70 = 2026-12-16 删四条弱电路线带走 5 个孔位，75→70；2026-12-16 客餐厅空调 A 方案（PR #299 rebase 合并树实算）：supply-air-dining 功能槽东移、支管东行穿 w_part_a 薄隔墙新增无 at 声明 1 条（派生穿点 9.423,4.35，独立成孔），声明 143→144、孔位 74→75；上一态 2026-12-16 删除入户花园退役给排水两点：water-garden-requirement@w_ent_west 与 drain-garden-requirement@w_ent_west 两孔随路线删除，76→74；上一态 2026-12-16 回退阳台孔洞借孔改道（PR #302）：热/回恢复 w_balc_south@7.20 墙脚共孔，孔位 77→76，阳台上方孔洞改 inferred 核实登记 OI-108；上一态 2026-12-16 水路穿承重墙整改：新穿点为各门洞地面过线（口袋门洞/儿童房门洞/主卧门洞/主卫门洞/客卫门洞，部分与既有孔同键去重），旧剪力墙孔 w_mbath_east@2.7755,1.15 与 @2.7755,2.61 退出，机器实算 73→76；上一态 2026-12-16 业主裁定厨房 A 方案：strong-floor-oven-kitchen-oven 末段改走 x=10.1，w_kit_south@10.1,1.4475 与洗碗机/垃圾处理器同孔，74→73；上一态 2026-12-15 业主裁定儿童房窗帘电位走线 strong-power-child-curtain 的 w_nw_south@5.56,4.0525 过门头孔独立成孔（d_bnw 跨度内，与他路无同键），73→74；2026-12-14 洗烘并排：strong-ded-washer-dryer 干线穿点 z 0.94→1.30、烘干机支线穿点 z 1.08→1.30，两回路同墙同 z、标高不同，按「墙+x+z」键并为一孔，74→73；2026-12-15 热水器迁生活阳台西墙：w_kit_west@-0.965/-0.985 两孔退出、w_kit_balc_door@0.230/0.300 两孔新增，w_balc_south@7.200 派生键 1.358→1.357（浮点舍入），75→74；2026-12-14 合并客厅半去客厅化/玄关改造：删 strong-power-living-tv-high 及其唯一穿墙孔，76→75；四条新增支线均不穿墙；2026-12-14 网络汇聚点入导台柜：weak-floor-gateway 声明的 w_st_partition@7.45,5.51 孔退出，strong-floor-living-gateway 的 @7.6,5.51 与筒灯路由 7.60045 同键仍保留，77→76；2026-12-12 阳台盆退场 drain-balcony-basin-to-riser@w_balc_south 孔退出，78→77；water-balcony-basin 与 water-balcony 同孔不计）：同步施工指导文档清点句与 facts 契约');
  const guidance = readFileSync('docs/mep-construction-guidance.md', 'utf8');
  assert.ok(guidance.includes(`合计 **${declarations.length} 条声明、落在 ${holes.size} 个不同孔位**`),
    'docs/mep-construction-guidance.md 的穿墙清点句必须与配置机器计数同值');
});
