/**
 * penetration at 单一源收敛的回归与可见性（issue #98 第五阶段 S3）。
 *
 * - 钉值断言：103 条无手写 at 声明逐一钉当前批准派生坐标，43 条手写 at 声明逐一钉身份与坐标；
 *   墙位、路线或声明整体漂移时测试必须失败，不允许只证明“当前几何自洽”。
 *   2026-11-26/27 量房回填 PR #270：墙位/走线移动后 46→69（+32 新声明/−9 旧声明），
 *   其中 2 条孤儿声明（refrigerant-child@w_nw_south、condensate-child@w_gbath_west_open_vanity）
 *   不可派生、未进本表，见「穿墙计数契约」测试的注与模型缺口报告。
 *   2026-11-27 自家设计走一轮：69→67——supply-air-child 两条（w_nw_south/w_strip_east）
 *   随儿童房送风支管改道删除（新路由全程在房内、不再穿这两堵墙，旧穿点 (3.70,3.75)/
 *   (4.16,4.00) 随旧路由作废）；两条孤儿声明本轮转正（refrigerant-child@w_nw_south
 *   路线北移后穿点可派生、condensate-child 改道后两穿点均可派生），孤儿清零。
 * - 可见性断言：16 条保留手写声明（6 共线 C + 5 严格 strict + 5 意图点 E，D 类已空）在 lint 里
 *   不再「静默不可见」——内存突变演练证明删除/漂移会被抓。
 * - fail-closed：孔数计数与冷凝链锚点派生对「不可派生且无手写 at」必须报错，不发明数值。
 * - 计数回归：takeoff 孔数 79（mep-quotes 元/孔增项的量）；lint penetration_* 计数见
 *   「真实配置 lint」测试（2026-11-27 自家设计走一轮：door_clearance 11→17、shear 17→16；
 *   orphaned 0、missing 0，上一轮的模型缺口已补齐；2026-11-28 9 条拍板实施：takeoff 孔数
 *   83→79、shear 16→15，见各测试头注）。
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
import { parseElectricalPoints, parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import type { FurnishingsYaml, ProjectRenderFacts } from '../../shared/types.js';

const load = <T,>(p: string): T => yaml.load(readFileSync(p, 'utf8')) as T;
const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const ceiling = load<ProjectRenderFacts['ceiling']>('config/model/envelope/ceiling.yaml');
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
// weak-master@w_mb_east、strong-light-child@w_nw_south（后者原在 KEPT_48，本轮 at 删除后可派生）。
// strong-power-living@w_be_west/@w_liv_east_s 两条新声明带手写 at，见 KEPT_48，不进本表。
// 删 9 条：strong-ded-bathheaters-mbath@w_mbath_south、water-master-bath@w_mbath_south、
// drain-mbath-vanity-to-riser@w_mbath_south、water-hot-water-mbath-requirement@w_mbath_south
// （主卫水路重画不再穿该墙）、water-balcony@w_balc_east（改穿 w_vrv_east）、
// refrigerant-trunk@w_vrv_east（改穿 w_balc_south + w_gbath_south）、
// condensate-study@w_be_west（→ KEPT_48，两交点）、refrigerant-child@w_nw_south、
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
// DERIVED_100——每条无手写 at 的声明都必须能由「路线折线 ∩ 墙段唯一交点」派生。
// 2026-12-02 设计变更：95→94——strong-ded-bathheaters-mbath@w_mbath_south 声明删除
// （主卧北墙新通顶衣柜盖住南墙实墙段，浴霸路由改贴 w_mbath_east 东脸南行至 z=1.85 再穿东墙，
// 不再穿南墙；其 w_mbath_east 穿点由 (2.7755,3.93) 改至 (2.7755,1.85)）。
// 另 water-v1-heater-to-mbath-hot 三处穿点随花洒 z 2.51→1.91（w_gbath_east / w_gbath_west /
// w_mbath_east）；冷水管 2.61 腿与花洒平面无关，未动。
// 表值由 classify-penetrations.ts 从 current config 实算导出，未手写任何坐标。
const DERIVED_CURRENT: Array<[string, string, number, number]> = [
  ["strong-main", "w_part_a", 9.423, 4.6],
  ["strong-main", "w_part_b", 11.6054, 4.215],
  ["strong-ac-living", "w_part_a", 9.423, 4.6],
  ["strong-ac-master", "w_strip_east", 4.2654, 4.6],
  ["strong-ac-parent", "w_st_north", 5.5, 5.51],
  ["strong-ac-child", "w_nw_south", 4.35, 4.0525],
  ["strong-ac-study", "w_part_a", 9.423, 4.6],
  ["strong-ac-outdoor", "w_kit_south", 7.45, 1.4475],
  ["strong-ac-outdoor", "w_part_a", 9.423, 4.6],
  ["strong-ac-outdoor", "w_part_b", 11.6054, 4.215],
  ["strong-floor-kitchen-kitchen-east-counter", "w_kit_south", 10.1, 1.4475],
  ["strong-floor-dishwasher-kitchen-dishwasher", "w_kit_south", 10.05, 1.4475],
  ["strong-floor-oven-kitchen-oven", "w_kit_south", 10.1, 1.4474999999999998],
  ["strong-floor-living-gateway", "w_st_partition", 7.6, 5.51],
  ["strong-floor-living-living-center", "w_part_b", 11.15, 4.215],
  ["strong-floor-master-master-bed-l", "w_strip_east", 4.2654, 4.9],
  ["strong-floor-master-master-bed-l", "w_part_a", 9.423, 4.9],
  ["strong-floor-master-master-bed-l", "w_part_b", 10.8, 4.215],
  ["strong-floor-study-parent-desk", "w_st_north", 6.85, 5.51],
  ["strong-floor-study-parent-desk", "w_part_a", 9.423, 4.25],
  ["strong-floor-study-parent-desk", "w_part_b", 10.8, 4.215],
  ["strong-floor-rooms-study-extra", "w_be_west", 13.4704, 4.65],
  ["strong-floor-rooms-study-extra", "w_part_b", 10.8, 4.215],
  ["strong-floor-rooms-parent-bed-r", "w_st_north", 6.35, 5.51],
  ["strong-floor-rooms-parent-bed-r", "w_part_a", 9.423, 4.65],
  ["strong-floor-rooms-child-bed", "w_nw_south", 4.9, 4.0525],
  ["strong-light-living-switch-entrance", "w_part_a", 9.423, 4.6],
  ["strong-light-living-switch-entrance", "w_part_b", 12.8255, 4.215],
  ["strong-power-balcony-drying-branch", "w_gbath_east", 7.4005, 2.25],
  ["strong-power-balcony-drying-branch", "w_balc_south", 5.91, 1.3575],
  ["strong-light-living", "w_part_a", 9.423, 4.6],
  ["strong-light-living-west-downlights", "w_st_partition", 7.55045, 5.51],
  ["strong-light-living-east-downlights", "w_part_a", 9.423, 4.6],
  ["strong-light-entry-base", "w_part_a", 9.423, 4.6],
  ["strong-light-entry-base", "w_part_b", 11.9355, 4.215],
  ["strong-light-master", "w_strip_east", 4.2654, 4.6],
  ["strong-light-parent", "w_st_north", 5.5, 5.51],
  ["strong-light-child", "w_nw_south", 4.1, 4.0525],
  ["strong-light-study", "w_part_a", 9.423, 4.6],
  ["strong-light-kitchen", "w_kit_south", 8.6, 1.4475],
  ["strong-ded-washer-dryer", "w_gbath_east", 7.4005, 2.15],
  ["strong-ded-washer-dryer", "w_gbath_west", 5.7504, 2.15],
  ["strong-ded-washer-dryer", "w_balc_west", 5.8005, 0.9400000000000001],
  ["strong-ded-bathheaters-mbath", "w_strip_east", 4.2654, 4.6],
  ["strong-ded-bathheaters-mbath", "w_mbath_east", 2.7755, 2.3],
  ["strong-ded-bathheaters-mbath", "w_nw_south", 4.1, 4.0525],
  ["strong-ded-bathheaters-gbath", "w_gbath_south_entry", 6.7, 4.0975],
  ["strong-power-living", "w_part_a", 9.423, 4.6],
  ["strong-power-kitchen", "w_kit_south", 8.6, 1.4475],
  ["strong-power-kitchen-appliance-cabinet", "w_kit_south", 7.55, 1.4475],
  ["strong-power-kitchen-hood", "w_kit_south", 8.6, 1.4475],
  ["strong-power-kitchen-gas", "w_kit_south", 8.6, 1.4475],
  ["strong-power-gbath", "w_gbath_south_entry", 6.7, 4.0975],
  ["strong-power-mbath-service", "w_strip_east", 4.2654, 4.6],
  ["strong-power-garden", "w_part_a", 9.423, 4.6],
  ["strong-power-garden", "w_be_north", 15.5555, 4.207],
  ["weak-ap", "w_part_a", 9.423, 4.38],
  ["weak-ap", "w_part_b", 11.6054, 4.215],
  ["weak-floor-gateway", "w_st_partition", 7.45, 5.51],
  ["weak-floor-living", "w_st_partition", 7.9, 5.51],
  ["weak-floor-parent", "w_st_north", 6.6, 5.51],
  ["weak-floor-master-spare", "w_strip_east", 4.2654, 4.6],
  ["weak-floor-child", "w_nw_south", 5.2, 4.0525],
  ["weak-floor-study", "w_be_west", 13.4704, 5.1],
  ["weak-floor-study", "w_part_a", 9.423, 5.2],
  ["water-balcony", "w_kit_west", 7.4005, -0.965],
  ["water-balcony-basin", "w_kit_west", 7.4005, -0.965],
  ["drain-balcony-basin-to-riser", "w_balc_south", 7.0680000000000005, 1.3575],
  ["water-garden-requirement", "w_ent_west", 10.9855, 1.42],
  ["water-v1-heater-to-mbath-hot", "w_kit_west", 7.4005, -0.965],
  ["water-v1-heater-to-mbath-hot", "w_balc_south", 7.2, 1.3574999999999995],
  ["water-v1-heater-to-mbath-hot", "w_gbath_west", 5.7504, 2.6],
  ["water-v1-heater-to-mbath-hot", "w_mbath_east", 2.7755, 1.15],
  ["water-v1-entry-to-mbath-cold", "w_gbath_east", 7.4005, 2.61],
  ["water-v1-entry-to-mbath-cold", "w_gbath_west", 5.750399999999999, 2.61],
  ["water-v1-entry-to-mbath-cold", "w_mbath_east", 2.775499999999999, 2.61],
  ["water-v1-heater-to-gbath-hot", "w_kit_west", 7.4005, -0.965],
  ["water-v1-heater-to-gbath-hot", "w_balc_south", 7.2, 1.3574999999999995],
  ["water-v1-recirc-loop", "w_mbath_east", 2.7755, 1.15],
  ["water-v1-recirc-loop", "w_gbath_west", 5.7504, 2.6],
  ["water-v1-recirc-loop", "w_balc_south", 7.2, 1.3575000000000002],
  ["water-v1-recirc-loop", "w_kit_west", 7.4005, -0.965],
  ["refrigerant-trunk", "w_kit_west", 7.4005, -0.8275],
  ["refrigerant-master", "w_strip_east", 4.2654, 4.6],
  ["refrigerant-parent", "w_st_north", 5.5, 5.51],
  ["refrigerant-child", "w_nw_south", 4.4, 4.0525],
  ["condensate-living", "w_gbath_south_entry", 6.82, 4.0975],
  ["condensate-master", "w_strip_east", 4.2654, 4.6],
  ["condensate-master", "w_gbath_south_entry", 6.58, 4.0975],
  ["condensate-parent", "w_st_north", 5.4, 5.51],
  ["condensate-parent", "w_gbath_south_entry", 6.64, 4.0975],
  ["condensate-dining", "w_gbath_south_entry", 6.76, 4.0975],
  ["strong-power-parent-child-study-curtain", "w_st_north", 5.5, 5.51],
  ["strong-light-entry-switch-garden", "w_part_b", 11.9355, 4.215],
  ["strong-light-entry-switch-garden", "w_be_north", 15.4955, 4.207],
  ["strong-light-entry-night-guest-door", "w_part_b", 12.71, 4.215],
  ["strong-light-entry-night-corridor", "w_st_east", 7.263, 5.55],
  ["strong-light-entry-night-corridor", "w_st_north", 7.15, 5.51],
  ["weak-ap-master", "w_strip_east", 4.2654, 4.48],
  ["weak-ap-master", "w_part_a", 9.423, 4.55],
  ["weak-ap-master", "w_part_b", 11.6054, 4.215],
  ["strong-light-balcony", "w_gbath_east", 7.4005, 2.17],
  ["strong-light-balcony", "w_balc_south", 6.675269607843137, 1.3575],
];

/** 保留手写的 16 条。构成（2026-11-27 量房回填后实测 crossing form）：
 * 6 共线 C（collinear_run）：strong-ac-study、strong-light-study、refrigerant-study、
 *   strong-power-parent-child-childbed、strong-power-parent-child-guest-bed-r、
 *   strong-power-parent-child-guest-west；
 * 5 严格 strict：strong-light-child@w_strip_east、strong-power-mbath-service@w_mbath_south、
 *   weak-master@w_strip_east、drain-garden-requirement@w_ent_west、condensate-study@w_be_west；
 * 5 意图点 E（form none，未触墙）：strong-power-living ×2、water-kitchen-requirement、
 *   water-water-heater-inlet-requirement、water-entry-valve-requirement。D 类已空。
 * 出：strong-light-child@w_nw_south（→ DERIVED_100，at 已删、可派生）、
 *   water-hot-water-gbath-requirement@w_gbath_south、water-guest-bath@w_gbath_south、
 *   drain-gbath-vanity-to-riser@w_gbath_south（后三条声明已删除）。
 * 入：condensate-study@w_be_west（form strict、两交点，必须保留手写）、
 *   strong-power-living@w_be_west/@w_liv_east_s（form none，C 类共线贴墙意图点）、
 *   strong-power-mbath-service@w_mbath_south（form strict，B 类偏差 0.06：at (2.86,2.655)
 *   为插座轴线 x=2.86 处开孔，派生 (2.80,2.655)）。
 * 注意：strong-light-child@w_strip_east 的 at (4.2,4.6) 随墙 w_strip_east 4.20→4.16 已滞后
 *   0.04m（派生 (4.16,4.6)），lint 容忍（mismatch=0）——属配置侧 at 未随墙重打，见偏差表下注。 */
// 2026-11-30 阶段 3.9：保留手写 at 的声明全量清单（当时 51 条）。旧清单中
// water-entry-valve-requirement@w_vrv_east 等随宿主墙删除/改名退出，新穿墙声明按实算补入。
// 2026-12-02 热水器迁移：52→50——删除 water-water-heater-inlet-requirement@w_vrv_east 与
// water-v1-recirc-loop@w_vrv_east，新增 water-balcony@w_kit_west；另补两条热水干管的 w_kit_south 穿点基线。
// 手写 at (0.4,2.0025)（南墙北移 600mm 后新增：回水管自淋浴 shower_mbath 南行穿新南墙）。
const KEPT_CURRENT: Array<[string, string, number, number]> = [
  ["strong-ac-study", "w_be_west", 13.4704, 4.6],
  ["strong-ac-outdoor", "w_balc_south", 7.4005, 1.3575],
  ["strong-ac-outdoor", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-power-gbath-vanity-branch", "w_gbath_east", 7.4005, 3.42],
  ["strong-ded-balcony-dryer-branch", "w_balc_west", 5.8005, 1.22],
  ["strong-light-dining", "w_gbath_east", 7.4005, 4.0975],
  ["strong-light-dining", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-light-child", "w_strip_east", 4.2654, 4.6],
  ["strong-light-study", "w_be_west", 13.4704, 4.6],
  ["strong-light-kitchen", "w_gbath_east", 7.4005, 4.0975],
  ["strong-light-kitchen", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-ded-washer-dryer", "w_balc_south", 5.8005, 1.3575],
  ["strong-ded-washer-dryer", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-power-living", "w_be_west", 13.4704, 5.455],
  ["strong-power-living", "w_liv_east_s", 13.4704, 9.65],
  ["strong-power-kitchen", "w_gbath_east", 7.4005, 4.0975],
  ["strong-power-kitchen", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-power-kitchen-hood", "w_gbath_east", 7.4005, 4.0975],
  ["strong-power-kitchen-hood", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-power-kitchen-gas", "w_gbath_east", 7.4005, 4.0975],
  ["strong-power-kitchen-gas", "w_gbath_south_entry", 7.4005, 4.0975],
  ["strong-power-kitchen-waterheater", "w_kit_south", 7.45, 1.4475],
  ["strong-power-gbath", "w_gbath_east", 7.4005, 3.4],
  ["strong-power-gbath", "w_gbath_east", 7.4005, 3.03],
  ["strong-power-mbath-service", "w_mbath_south", 1.55, 2.6025],
  ["strong-power-garden", "w_be_west", 13.4704, 4.45],
  ["drain-kitchen-requirement", "w_kit_west", 7.4005, -0.685],
  ["drain-garden-requirement", "w_ent_west", 10.9855, 1.5],
  ["water-v1-entry-to-mbath-cold", "w_kit_south", 7.65, 1.4475],
  ["water-v1-entry-to-mbath-cold", "w_mbath_south", 0.5304, 2.6025],
  ["water-v1-entry-to-gbath-cold", "w_kit_south", 7.65, 1.4475],
  ["water-v1-entry-to-gbath-cold", "w_gbath_east", 7.4005, 2.15],
  ["refrigerant-trunk", "w_kit_south", 7.45, 1.4475],
  ["refrigerant-trunk", "w_part_a", 9.423, 4.6],
  ["refrigerant-study", "w_be_west", 13.4704, 4.6],
  ["refrigerant-study", "w_part_a", 9.423, 4.6],
  ["condensate-living", "w_part_a", 9.423, 4.5],
  ["condensate-study", "w_be_west", 13.4704, 4.6],
  ["condensate-child", "w_gbath_west", 5.7504, 3.84],
  ["return-air-dining", "w_part_a", 9.423, 4.705],
  ["strong-light-bedrooms-parent-door", "w_st_north", 6.0854, 5.51],
  ["strong-light-entry-switch-garden", "w_be_west", 13.4704, 4.45],
  ["strong-light-balcony", "w_gbath_south_entry", 7.4005, 4.0975],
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

test('无 at 声明：103 条派生坐标逐一等于批准设计钉值，不得随墙位/路线整体漂移', () => {
  const flat = declarationsOf(config);
  const derived = flat.filter((entry) => entry.entry.at === undefined);
  assert.equal(derived.length, DERIVED_CURRENT.length, '无 at 声明数量变化必须同步钉值表');
  for (const [routeId, wallId, x, z] of DERIVED_CURRENT) {
    const matches = derived.filter((entry) => entry.route.id === routeId && entry.wall === wallId);
    assert.ok(matches.length > 0, `${routeId}@${wallId} 必须有无 at 声明`);
    const wallGeometry = wallsById.get(wallId);
    assert.ok(wallGeometry, `${routeId}@${wallId} 墙存在`);
    const hit = matches.some(({ route }) => {
      const point = deriveMepPenetrationPoint(routePoints(route), wallGeometry);
      return 'point' in point && Math.hypot(point.point.x - x, point.point.z - z) <= 1e-9;
    });
    assert.ok(hit, `${routeId}@${wallId}: 缺少批准派生钉值 (${x},${z})`);
  }
});
test('保留手写 at：43 条身份与坐标逐一等于批准钉值，height/note 不得丢失', () => {
  const flat = declarationsOf(config).filter((entry) => entry.entry.at !== undefined);
  assert.equal(flat.length, KEPT_CURRENT.length, '手写 at 声明数量变化必须同步钉值表');
  for (const [routeId, wallId, x, z] of KEPT_CURRENT) {
    const matches = flat.filter((entry) => entry.route.id === routeId && entry.wall === wallId);
    const found = matches.find(({ entry }) => {
      const at = entry.at as { x: number; z: number };
      return Math.hypot(at.x - x, at.z - z) <= 1e-9;
    });
    assert.ok(found, `${routeId}@${wallId}@${x},${z} 手写 at 钉值缺失或漂移`);
    const { route, entry } = found;
    assert.ok(entry.height !== undefined, `${routeId}@${wallId} 的 height 在场`);
    assert.ok(typeof entry.note === 'string' && entry.note.length > 0, `${routeId}@${wallId} 的 note 在场`);
    const wallGeometry = wallsById.get(wallId)!;
    const derived = deriveMepPenetrationPoint(routePoints(route), wallGeometry);
    if ('point' in derived) {
      const at = entry.at as { x: number; z: number };
      assert.ok(Math.hypot(derived.point.x - at.x, derived.point.z - at.z) <= 1e-9,
        `${routeId}@${wallId} 保留 at 应与唯一派生交点一致`);
    }
  }
});
test('takeoff 孔数：派生口径与旧口径一致，且不允许不可定位声明', () => {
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
  assert.ok(withWalls.devices.penetrations > 0, '派生口径必须计到正数孔位');
  assert.equal(withWalls.devices.penetrations, legacy.devices.penetrations, '两种输入路径的孔数必须一致');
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
  const route = mutated.routes.find((item) => item.id === 'strong-power-living')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_be_west')!;
  delete entry.at;
  const result = lintMepCoordination(mutated, sources, context);
  const all = [...result.errors, ...result.warnings];
  assert.ok(all.some((issue) => issue.routeId === 'strong-power-living' && (issue.code === 'penetration_declaration_orphaned' || issue.code === 'penetration_declaration_incomplete')),
    'E 类意图点失去 at 后应显形（设计意图不可派生，删除即丢语义）');
});

test('lint 可见性（验伪轮）：E 类 at 漂离墙线不再静默', () => {
  const context = lintContext();
  // water-kitchen-requirement 的旧门洞穿点已随 2026-12-03 重画删除，E 类探针改用
  // strong-power-living@w_be_west 的共线贴墙意图点 (13.4704,5.455)。
  const mutated = structuredClone(config) as MepCoordination;
  const route = mutated.routes.find((item) => item.id === 'strong-power-living')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_be_west')!;
  entry.at = { x: 13.5704, z: 5.455 };
  const result = lintMepCoordination(mutated, sources, context);
  const issues = [...result.errors, ...result.warnings]
    .filter((issue) => issue.code === 'penetration_point_mismatch' && issue.routeId === 'strong-power-living');
  assert.ok(issues.some((issue) => issue.message.includes('off the wall line')), 'E 类 at 漂离墙线必须显形');
});

test('lint 可见性（验伪轮）：E 类沿墙正交滑动不误伤（设计自由度论证）', () => {
  // strong-power-living@w_be_west 的 at 沿墙滑动 1mm（仍在 5mm 容差内），保持压墙线与正交对齐。
  const context = lintContext();
  const mutated = structuredClone(config) as MepCoordination;
  const route = mutated.routes.find((item) => item.id === 'strong-power-living')!;
  const entry = ((route as unknown as { penetration: Array<Record<string, unknown>> }).penetration)
    .find((candidate) => candidate.wall === 'w_be_west')!;
  entry.at = { x: 13.4704, z: 5.456 };
  const result = lintMepCoordination(mutated, sources, context);
  const mismatch = [...result.errors, ...result.warnings]
    .filter((issue) => issue.code === 'penetration_point_mismatch' && issue.routeId === 'strong-power-living');
  assert.deepEqual(mismatch, [], '保持压墙线+正交对齐的沿墙滑动不误伤（量房自由度）');
});

test('真实配置 lint：穿墙规则只报实际声明，硬错误保持为零', () => {
  const result = lintMepCoordination(config, sources, lintContext());
  const all = [...result.errors, ...result.warnings];
  const count = (code: string): number => all.filter((issue) => issue.code === code).length;
  assert.equal(count('penetration_wall_unknown'), 0);
  assert.equal(count('penetration_declaration_orphaned'), 0);
  assert.equal(count('penetration_declaration_incomplete'), 0);
  assert.equal(count('penetration_missing'), 0);
  assert.equal(count('penetration_point_mismatch'), 0);
  for (const issue of all.filter((item) => item.code === 'penetration_door_clearance')) {
    assert.equal(issue.category, 'survey_dependent', '门洞净距提醒必须保持量房桶，不得升级为硬错误');
    const route = config.routes.find((item) => item.id === issue.routeId) as (MepRoute & { penetration?: Array<{ wall: string }> }) | undefined;
    assert.ok(route?.penetration?.length, `${issue.routeId} 必须有点位穿墙声明`);
  }
  for (const issue of all.filter((item) => item.code === 'shear_wall_penetration')) {
    const route = config.routes.find((item) => item.id === issue.routeId) as (MepRoute & { penetration?: Array<{ wall: string }> }) | undefined;
    assert.ok(route?.penetration?.some((entry) => wallsById.get(entry.wall)?.structure === 'shear'),
      `${issue.routeId} 的剪力墙提醒必须对应实际剪力墙声明`);
  }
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

test('穿墙计数契约：机器声明数/唯一孔数与施工指导文档清点句同值', () => {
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
  const guidance = readFileSync('docs/mep-construction-guidance.md', 'utf8');
  assert.ok(guidance.includes(`合计 **${declarations.length} 条声明、落在 ${holes.size} 个不同孔位**`),
    'docs/mep-construction-guidance.md 的穿墙清点句必须与配置机器计数同值');
});
