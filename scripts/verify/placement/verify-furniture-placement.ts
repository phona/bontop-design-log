import { readFileSync } from 'node:fs';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import { loadCeilingConfig, loadElectricalConfig, loadPlumbingConfig } from '../../../server/config-loader.js';
import { FURNITURE_DIMS, CONDENSATE_CHAIN_FURNITURE_TYPES, MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE, type FurnishingCutout, type FurnishingSupport, type FurnitureAnchor, type FurnitureMount, type VanityLayoutDecl } from '../../../shared/types.js';
import { declaredFurnitureDims, furnitureHostIndex, resolveFurniturePlacement, type PlacementAnchors, type WallLike } from '../../../shared/furniture-placement.js';
import { furnishingBuiltBounds, type FurnishingCeilingContext } from '../../../shared/render/FixtureFactory.js';
import { checkSupport, floorSupportElevation } from '../../../shared/furniture-support.js';
import { diffCondensateChainPlanAgainstMep, deriveMepPenetrationAt, resolveCondensatePlacementAnchors } from '../../../shared/condensate-chain.js';
import { endpointSourcesFromFacts, parseMepCoordination, resolveMepRoute } from '../../../shared/mep-hvac-coordination-schema.js';
import { parseProjectHvacFacts } from '../../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { findDuplicateFurnitureIds } from '../../../shared/furniture-object-id.js';
import { doorLeafSpan, openingEnds, openingSourceSegment } from '../../../shared/door-swing.js';

const EPS = 0.01;

interface Aabb {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

type WallSide = 'north' | 'south' | 'east' | 'west';
type PlacedItem = { id?: string; type: string; length?: number; depth?: number; width?: number; x?: number; z?: number; rotation?: number; roomId?: string; wall?: string; wall_side?: WallSide; along?: number; wall_clearance?: number; vanity_layout?: VanityLayoutDecl; mount?: FurnitureMount; anchor?: FurnitureAnchor; support?: FurnishingSupport; cabinetHeight?: number; countertopThickness?: number; cutouts?: FurnishingCutout[] };

// 支撑检查见 shared/furniture-support.ts（纯函数，测试在
// tests/server/furniture-support.test.ts）；本文件只负责把建模包络传进去。

// 2026-11-13 issue #116：底柜 + 双悬浮板 + PVC 包管已删，由通顶定制柜 mb_full_height_cabinet
// 取代（同墙 w_mbath_east 西侧、朝西、rotation 270、沿墙锚点；包络目标 x[1.960,2.525] z[2.920,4.300] 不变）。
// 2026-12-02：通顶柜删除（业主裁定，主卫只留浴室柜/镜柜/马桶后半高柜，收纳改由主卧北墙衣柜承担），
// 东墙柜组现为洗手台 mb.washbasin_cabinet 一件；本集改记洗手台，锚点约定（w_mbath_east 西侧、朝西、
// rotation 270、master_bath）不变。
const MB_VANITY_TYPES = new Set([
  'mb_washbasin_cabinet',
]);

function rotatedDims(item: PlacedItem, rotation: number): { width: number; depth: number } | null {
  // 尺寸来源与 3D/DXF 共用 declaredFurnitureDims（vanity 走 house.yaml vanity_layout，
  // 行内宽深优先于 FURNITURE_DIMS 目录）；kitchen/bath run 另记台面外伸 0.04 的 AABB
  // 包络（本校验器口径，DXF 仍按 carcass 出，差异既原有意保持）。
  const dims = (item.type === 'kitchen_cabinet_run' || item.type === 'bath_side_cabinet') && item.length !== undefined && item.depth !== undefined
    ? { width: item.length + (item.type === 'kitchen_cabinet_run' ? 0.04 : 0), depth: item.depth + (item.type === 'kitchen_cabinet_run' ? 0.04 : 0) }
    : declaredFurnitureDims(item);
  if (dims.width === undefined || dims.depth === undefined) return null;
  const quarterTurns = Math.round(rotation / 90) % 2 !== 0;
  return quarterTurns ? { width: dims.depth, depth: dims.width } : { width: dims.width, depth: dims.depth };
}

function resolvePlacement(
  item: PlacedItem,
  wallSegments: Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>,
  hosts: ReadonlyMap<string, PlacedItem>,
  label: string,
  errors: string[],
  anchors?: PlacementAnchors,
): { x?: number; z?: number } {
  if (item.wall !== undefined || item.wall_side !== undefined || item.along !== undefined) {
    if (item.wall === undefined || item.wall_side === undefined || item.along === undefined) {
      errors.push(`${label}: wall anchor requires wall, wall_side, and along`);
      return {};
    }
    // 策略性锚点约定（非几何复算）：主卫东墙柜必须钉在 w_mbath_east 西侧、朝西、rotation 270。
    // 2026-11-13 issue #116：冷凝水管行（mb_vanity_pvc_box）已删，该分支同步删除。
    // 2026-11-27 干湿分离放弃：通顶柜移入主卫内，改挂 master_bath 房间键（原 master_bedroom），
    // 锚点约定不变（仍为 w_mbath_east 西侧、朝西、rotation 270）。
    if (MB_VANITY_TYPES.has(item.type)) {
      if (item.roomId !== 'master_bath' || item.wall !== 'w_mbath_east' || item.wall_side !== 'west' || item.rotation !== 270) {
        errors.push(`${label}: east-wall cabinet anchor must use w_mbath_east west side at rotation 270`);
        return {};
      }
    }
  }
  // 几何解算一律走共享实现（shared/furniture-placement.ts）：完成面起算（2026-11-06 口径 A）、
  // along 合法域与半宽内缩、mount 挂载派生、vanity_layout 校验都在那一处。旧本地复算
  // （墙查找 / dims 优先级 / 绝对 z 特例 / 端部容差）已随 issue #98 PR-3 删除——它曾是共享
  // 函数的漂移副本，曾校验出一条比真实摆位东偏 15mm 的幻影包络；解不出来时返回诊断并落 error，
  // 不再静默跳过。
  const { placement, diagnostic } = resolveFurniturePlacement(item, wallSegments, hosts, anchors);
  if (diagnostic !== undefined) {
    errors.push(`${label}: ${diagnostic}`);
    return {};
  }
  if (!placement) return {}; // count-only 条目：无平面几何，预期跳过（AGENTS.md furnishings 口径）
  return { x: placement.x, z: placement.z };
}

function itemAabb(item: PlacedItem, x: number, z: number, rotation: number): Aabb | null {
  const dims = rotatedDims(item, rotation);
  if (!dims) return null;
  return {
    minX: x - dims.width / 2,
    maxX: x + dims.width / 2,
    minZ: z - dims.depth / 2,
    maxZ: z + dims.depth / 2,
  };
}

function worldBuiltBounds(item: PlacedItem, platforms: ReadonlyMap<string, { height?: number }>, hosts: ReadonlyMap<string, PlacedItem>, ceilingContext: FurnishingCeilingContext) {
  const bounds = furnishingBuiltBounds(item, hosts, ceilingContext);
  const elevation = floorSupportElevation(item.support, platforms);
  if (bounds === null || elevation === null) return bounds;
  return { bottom: bounds.bottom + elevation, top: bounds.top + elevation };
}

const STACKED_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['masonry_wrap', 'flue_shaft'], // 业主裁定包管包含井体，contained 构造关系
  // 2026-12-16 业主裁定：装饰罩 kitchen.hood_chimney_cover 退场（改烟机吊柜带 cabinet_base，上件竖向分层走
  // cabinet_base 通用豁免）；duct_cover 类型在现行配置已无对象，但渲染/DXF/spatial-validation/mep-lint-context
  // 仍支持该类型，三条 duct_cover 层叠豁免保留，重新引入 duct_cover 时仍按既有关系豁免，原文由 git 历史追溯。
  ['range_hood', 'duct_cover'], // 装饰罩居中坐在烟机顶面（1.923），平面投影包含属设计构造
  ['duct_cover', 'kitchen_cabinet_run'], // 罩底 1.923 高于地柜/台面，平面投影重叠不构成层叠碰撞
  ['duct_cover', 'gas_stove'], // 罩底 1.923 高于灶具，平面投影重叠属烟机正上方
  ['range_hood', 'gas_stove'],
  ['tv_65', 'tv_stand'],
  ['tv_65', 'tv_wall_low'],
  ['washer', 'dryer'], // 2026-08-23 洗烘叠放同位（支架层叠）
  ['kitchen_cabinet_run', 'kitchen_cabinet_run'],
  ['kitchen_cabinet_run', 'sink'],
  ['kitchen_cabinet_run', 'gas_stove'],
  ['kitchen_cabinet_run', 'range_hood'],
  ['kitchen_cabinet_run', 'fridge'],
  ['kitchen_cabinet_run', 'dishwasher'], // 2026-08-23 洗碗机嵌柜段留位（run +0.04 容差与机位边缘相接）
  ['kitchen_cabinet_run', 'mijia_ro_purifier_1400g_under_sink_preview'], // Under-sink purifier body is intentionally contained by the sink-base run.
  ['sink', 'mijia_ro_purifier_1400g_under_sink_preview'], // 2026-12-18 RO under sink bowl west segment, plan overlap is containment
  ['waterbar_low_cabinet_800_preview', 'mijia_instant_dispenser_s1_preview'], // Countertop appliance rests on the dining waterbar top.
  ['waterbar_low_cabinet_800_preview', 'coffee_machine_em450'], // EM450 is moved to the dining waterbar top in this preview.
  ['waterbar_low_cabinet_800_preview', 'wall_art_leaning_dining'], // 2026-12-12 餐厅软装：画倚餐边柜顶
  ['waterbar_low_cabinet_800_preview', 'table_lamp_dining'], // 2026-12-12 餐厅软装：台灯放餐边柜顶
  ['dining_table_round', 'vase_dining_table'], // 2026-12-12 餐厅软装：转盘花瓶放圆桌中心
  ['kitchen_countertop_bridge', 'kitchen_cabinet_run'], // bridge intentionally overlaps both run ends to make one continuous countertop
  ['kitchen_countertop_bridge', 'cabinet_base'], // 2026-12-04 早餐吧台：三段柜体承托连续台面，南侧 200mm 外伸为坐人位
  ['kitchen_countertop_bridge', 'dishwasher'],
  ['kitchen_countertop_bridge', 'kitchen_flue_pegboard'],
  ['cabinet_base', 'network_router_box'], // 2027-01-02 路由器在东柜内，平面重叠属内含
  ['kitchen_countertop_bridge', 'tray_plant_decor'], // 2027-01-02 托盘绿植放东柜台面
  ['kitchen_countertop_bridge', 'network_router_box'], // 2027-01-02 路由器在东柜内、台面下方
  ['cabinet_base', 'tray_plant_decor'], // 2027-01-02 托盘在东柜台面上
  ['network_router_box', 'tray_plant_decor'], // 2027-01-02 柜内路由器与台面托盘上下关系
  ['cabinet_base', 'wall_art_panel_cover'], // 2027-01-02 强电箱画在东柜上方墙面
  ['kitchen_countertop_bridge', 'wall_art_panel_cover'], // 2027-01-02 画底1.585在台面0.90上方 // 2027-01-02导台C：东凸台面顶0.90在包管洞洞板底0.95下方50mm，平面重叠属上下关系 // bridge is the declared countertop over the dishwasher reservation
  ['master_dressing_table', 'dressing_stool'], // 专用凳明确收进梳妆台台下，平面 footprint 可重叠但高度不冲突
  // 2026-12-13 业主定稿（方向/概念；坐标由任务书给定）：台面 750 长北挑 150 盖柜体南端（z 8.48–8.63），
  // 柜顶 0.500 露出、不托台面，Ø70 圆柱（世界 z 8.665）承托台面底 0.705——柜+台面一体构造，
  // 对应 config/anti-penetration.yaml 的 dressing_cabinet_top_overhang（stacked）豁免；两处镜像同一关系。
  // 沿革：12-12 的 dressing_cabinet_under_table（contained，柜 footprint ⊂ 桌 footprint）随北挑作废、
  // 一对一替换为 stacked（条数不变），不是放宽；抽屉拉出使用态另见 env.dressing_cabinet.drawer。
  ['master_dressing_table', 'master_dressing_cabinet_600'],
  ['rug_living', 'sofa_3seat'], // 2026-12-10 软装：地毯 15mm 平铺地面，沙发前沿压毯后缘约 10cm，平面重叠属预期铺法
  ['rug_living', 'footstool_movable'], // 2026-12-10 软装：脚凳站在地毯上，平面重叠属预期
  ['rug_living', 'side_table'], // 2026-12-10 软装：小圆边几站在地毯上，平面重叠属预期
  ['low_chest_closed_105', 'table_lamp_small'],
  // 2026-12-24 餐边高柜版推翻改矮柜+悬浮板：悬浮板挂墙在柜/两机上方（板底1.50、机顶≤1.205），平面重叠属上下层关系
  ['yuanshi_sideboard_150', 'walnut_floating_shelf'],
  ['walnut_floating_shelf', 'coffee_machine_em450'],
  ['walnut_floating_shelf', 'mijia_instant_dispenser_s1_preview'],
  ['yuanshi_module_combo_116', 'table_lamp_small'], // 西墙模块柜顶台灯承托
  ['yuanshi_module_combo_116', 'wall_art_leaning'], // 西墙模块柜顶倚画承托 // 2026-12-10 更丰富更高级：小台灯放北侧低斗柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105', 'wall_art_leaning'], // 2026-12-10 更丰富更高级：50×70cm 画 8° 后仰倚北侧低斗柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105', 'wall_art_bw_floral'], // 2026-12-11 东墙柜顶：黑白花卉画 8° 后仰倚东墙、放电视柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105', 'vase_monstera_glass'], // 2026-12-11 东墙柜顶：龟背叶玻璃花瓶放电视柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105_niche', 'table_lamp_small'], // 2026-12-11 roam3 评审 P0-3：北柜改带开放格新类型，台灯仍放该柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105_niche', 'wall_art_leaning'], // 2026-12-11 roam3 评审 P0-3：北柜改带开放格新类型，画仍倚该柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105_light', 'wall_art_bw_floral'], // 2026-12-11 roam3 评审 P0-3：东柜改浅木新类型，黑白花卉画仍放该柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['low_chest_closed_105_light', 'vase_monstera_glass'], // 2026-12-11 roam3 评审 P0-3：东柜改浅木新类型，龟背叶玻璃花瓶仍放该柜顶（柜顶 y 0.48），平面 footprint 全在柜内属预期承托
  ['yuanshi_low_cabinet_116', 'table_lamp_small'], // 2026-12-19 源氏Y264N01沙发后低柜（柜顶 y 0.50），台灯放柜顶属预期承托
  ['yuanshi_low_cabinet_116', 'wall_art_leaning'], // 2026-12-19 源氏Y264N01沙发后低柜（柜顶 y 0.50），画倚柜顶属预期承托
  ['yuanshi_low_module_058', 'wall_art_bw_floral'],
  ['yuanshi_sideboard_150', 'mijia_instant_dispenser_s1_preview'], // 2026-12-19 源氏K99Q03餐边柜顶（y0.90）饮水机
  ['yuanshi_sideboard_150', 'coffee_machine_em450'], // 同上，咖啡机
  ['yuanshi_sideboard_150', 'wall_art_leaning_dining'], // 同上，画
  ['yuanshi_sideboard_150', 'table_lamp_dining'], // 同上，台灯
  ['yuanshi_dining_round_110', 'vase_dining_table'], // 源氏H0750圆餐桌转盘花瓶（桌面0.75）
  ['yuanshi_sofa_280', 'rug_living'], // 2026-12-19 源氏2.8m沙发压毯后缘（与原沙发同铺法）
  ['yuanshi_dining_round_110', 'yuanshi_arc_chair_h00s12'], // 圆桌AABB与围桌椅平面相交属圆桌几何（椅在桌缘外，AABB角部空缺）
  // 2026-11-13 issue #116：950 衣柜 + 顶封已删，其层叠豁免同步删除。
  ['bed_180', 'master_bedside_tray_south'], // 床架集成托盘位于床投影内，独立校验收起/使用态
  ['vanity', 'mirror_cabinet_gbath'], // DEC-2026-09-09-R2 镜柜挂墙位于台盆正上方（y[1.10,2.00] vs 台盆 ≤0.79），高度不冲突，平面 footprint 投影重叠属预期
  ['mb_washbasin_cabinet', 'mirror_cabinet_gbath'], // 2026-12-02 主卫镜柜 mbath.mirror_cabinet 落地：同客卫 vanity 配镜柜口径，镜柜挂东墙位于洗手台正上方（y[1.10,2.00] vs 洗手台龙头顶 1.03），高度不冲突，平面 footprint 投影重叠属预期
  ['mb_washbasin_cabinet', 'mbath_mirror_wall'], // 2026-12-18 主卫半镜柜+平镜挂东墙位于台盆正上方（y[1.15,2.05] vs 龙头顶1.115），平面投影重叠属预期
  ['kitchen_cabinet_run', 'robot_dock_gbath'], // 2026-11-27 晚业主裁定柜子可以开口：基站（410×433×280mm）西段伸进北墙地柜 kitchen.cabinet_run_north_west（见该柜 cutouts 缺口标记，现场开孔），平面重叠为预期；原 water_heater 豁免随泊位回 z≈0.35 同步删除（基站南缘 z=0.555，热水器北缘 z=0.82，无重叠）
  ['kitchen_cabinet_run', 'water_heater'], // 2026-12-02 热水器迁 w_kit_south 北脸：与东墙地柜平面投影相交，但底 1.07m 高于柜体 0.86m/台面 0.89m，垂直净空≥0.18m；仅豁免该高度关系，不豁免其它碰撞
  ['water_heater', 'sink'], // 2026-12-03 冻结：热水器底 1.07m，水槽顶约 0.92m，垂直净空约 0.15m；平面投影重叠是墙上设备与台下盆的预期关系，不豁免其它碰撞
  // 2026-09-03：旧重型器械（squat_rack/barbell_olympic/weight_plate_set/rubber_training_mat）退出书房，相关重叠豁免同步删除。
];

function isStackedPair(a: string, b: string): boolean {
  return STACKED_PAIRS.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

/** 只豁免客卫这一对稳定对象，且镜柜底必须高于马桶顶；主卫同 type 组合不继承豁免。 */
function isGuestBathToiletMirrorStackedPair(
  a: PlacedItem,
  b: PlacedItem,
  platforms: ReadonlyMap<string, { height?: number }>,
  hosts: ReadonlyMap<string, PlacedItem>,
  ceilingContext: FurnishingCeilingContext,
): boolean {
  if (a.roomId !== 'guest_bath' || b.roomId !== 'guest_bath') return false;
  const toilet = a.id === 'gbath.toilet' ? a : b.id === 'gbath.toilet' ? b : undefined;
  const mirror = a.id === 'gbath.mirror_cabinet' ? a : b.id === 'gbath.mirror_cabinet' ? b : undefined;
  if (!toilet || !mirror) return false;
  const toiletBounds = worldBuiltBounds(toilet, platforms, hosts, ceilingContext);
  const mirrorBounds = worldBuiltBounds(mirror, platforms, hosts, ceilingContext);
  return toiletBounds !== null && mirrorBounds !== null && mirrorBounds.bottom >= toiletBounds.top + EPS;
}

function isMasterBedroomEastWallStackedPair(a: PlacedItem, b: PlacedItem): boolean {
  if (a.roomId !== 'master_bedroom' || b.roomId !== 'master_bedroom') return false;
  if (!MB_VANITY_TYPES.has(a.type) || !MB_VANITY_TYPES.has(b.type)) return false;
  if (a.rotation !== 270 || b.rotation !== 270) return false;
  // 2026-11-13 issue #116：东墙柜组现为单一通顶柜（mb_full_height_cabinet），层叠豁免暂无
  // 第二件可配对；保留本函数守锚点约定（同墙同向同 along 的两件仍豁免重叠）。
  return [a, b].every((item) => item.wall === 'w_mbath_east' && item.wall_side === 'west' && item.along !== undefined);
}

/**
 * 2026-12-16 只豁免烟机吊柜带 kitchen.cabinet_hood_band（support.kind=furniture，底由烟机 host_top
 * 派生 1.923）与下方柜/灶/烟机的平面投影重叠，且上件底必须 ≥ 下件顶；其它家具承托的 cabinet_base
 * 不继承豁免（kitchen-hood-band-stacked-exemption 负例守住）。
 */
function isKitchenHoodBandStackedPair(
  a: PlacedItem,
  b: PlacedItem,
  platforms: ReadonlyMap<string, { height?: number }>,
  hosts: ReadonlyMap<string, PlacedItem>,
  ceilingContext: FurnishingCeilingContext,
): boolean {
  const band = a.id === 'kitchen.cabinet_hood_band' ? a : b.id === 'kitchen.cabinet_hood_band' ? b : undefined;
  if (!band || a.roomId !== 'kitchen' || b.roomId !== 'kitchen') return false;
  const other = band === a ? b : a;
  const upper = worldBuiltBounds(band, platforms, hosts, ceilingContext);
  const lower = worldBuiltBounds(other, platforms, hosts, ceilingContext);
  return upper !== null && lower !== null && upper.bottom !== undefined && lower.top !== undefined && upper.bottom >= lower.top - 1e-6;
}

function intersects(a: Aabb, b: Aabb): boolean {
  return a.minX < b.maxX - EPS && a.maxX > b.minX + EPS && a.minZ < b.maxZ - EPS && a.maxZ > b.minZ + EPS;
}

// 门扇扫掠：门扇绕铰链旋转 90°，扫过的是四分之一圆盘，不是其外接正方形。
// 2026-11-27 干湿分离放弃后客卫门 d_gbath 按 DWG 东移至 x[5.815,6.680]，马桶落在扫掠正方形
// 的远角（距西铰链 0.899m > 扇长 0.865m，实余 34mm），正方形判据误报；改用铰链四分之一圆盘。
// 门扇 hinge 字段（'start' | 'end'，墙段起/止端）已声明时用圆盘；未声明时退回保守正方形。
interface DoorSwingArc { kind: 'arc'; hingeX: number; hingeZ: number; radius: number; xDir: 1 | -1; zDir: 1 | -1 }
interface DoorSwingAabb { kind: 'aabb'; box: Aabb }
type DoorSwing = DoorSwingArc | DoorSwingAabb;

function arcIntersectsAabb(arc: DoorSwingArc, box: Aabb): boolean {
  // 把家具 AABB 裁到扇形所在象限（铰链起、向门洞远端、向室内），再取裁后矩形离铰链最近点；
  // 最近点距铰链 < 扇长 − EPS 即相交。EPS 与 AABB intersects 同口径：≤10mm 的擦边不报
  // （客卫门 d_gbath 西铰链距马桶 0.899m、距台盆柜 0.867m，扇长 0.865m，实余 34mm/2mm；
  // 儿童房门 d_bnw 东铰链距衣柜 0.985m，扇长 0.98m，实余 5mm——均为擦边，不报）。
  const minX = arc.xDir > 0 ? Math.max(box.minX, arc.hingeX) : box.minX;
  const maxX = arc.xDir > 0 ? box.maxX : Math.min(box.maxX, arc.hingeX);
  const minZ = arc.zDir > 0 ? Math.max(box.minZ, arc.hingeZ) : box.minZ;
  const maxZ = arc.zDir > 0 ? box.maxZ : Math.min(box.maxZ, arc.hingeZ);
  if (minX > maxX || minZ > maxZ) return false;
  const cx = Math.min(Math.max(arc.hingeX, minX), maxX);
  const cz = Math.min(Math.max(arc.hingeZ, minZ), maxZ);
  const dx = cx - arc.hingeX;
  const dz = cz - arc.hingeZ;
  return dx * dx + dz * dz < (arc.radius - EPS) * (arc.radius - EPS);
}

function main(): void {
  const catalog = ProjectCatalog.load('.');
  const furnishings = catalog.getFurnishings();
  const rooms = new Map(catalog.getRooms().map((r) => [r.id, r]));
  const platforms = new Map(catalog.getPlatforms().map((platform) => [platform.id, { height: platform.height }]));
  const walls = catalog.getWalls();
  const ceilingContext: FurnishingCeilingContext = {
    ceilingZones: loadCeilingConfig(),
    rooms: [...rooms.values()],
  };

  const errors: string[] = [];
  const warnings: string[] = [];

  // placed 实例索引（key = `${roomId}/${type}`），供房间级专项校验复用通用解析结果。
  const placedIndex = new Map<string, { label: string; item: PlacedItem; box: Aabb }>();

  // 稳定对象 id（issue #98）全屋唯一：被 anti-penetration waivers 等跨文件按 id 引用，重复即绑错对象。
  for (const duplicate of findDuplicateFurnitureIds(furnishings)) {
    errors.push(`duplicate furniture id "${duplicate.id}": ${duplicate.entries.join(', ')}`);
  }

  // 墙线基准语义门禁（2026-11-06 业主口径 A）：挂墙家具的宿主墙必须在 model-geometry.yaml
  // 显式声明 line_datum/thickness（2026-11-29 阶段 1 起厚度同按墙声明，shared/wall-faces.ts
  // 单一实现）。声明缺失=语义隐式漂移回类型清单时代，拦 error；face:* 取值合法性（枚举/
  // 轴线对齐/方向一致）由解析层（server/layout-resolver.ts resolveWall）强制，本表同路
  // 透传声明，消费方（resolveFurniturePlacement → faceDistance）按墙解算。与
  // SceneBuilder/InfrastructureBuilder 同口径由每道墙的声明保证。
  const wallSegments = new Map<string, WallLike[]>(
    walls
      .filter((wall) => wall.id !== undefined)
      .map((wall) => [wall.id as string, wall.segments?.length
        ? wall.segments.map((segment) => ({
          x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2,
          ...(wall.thickness !== undefined ? { thickness: wall.thickness } : {}),
          ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}),
          ...(wall.openings !== undefined ? { openings: wall.openings } : {}),
        }))
        : [{
          x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2,
          ...(wall.thickness !== undefined ? { thickness: wall.thickness } : {}),
          ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}),
          ...(wall.openings !== undefined ? { openings: wall.openings } : {}),
        }]]),
  );
  const anchoredWallIds = new Set<string>();
  for (const items of Object.values(furnishings)) {
    for (const item of items) {
      if (item.wall !== undefined && item.wall_side !== undefined && item.along !== undefined) anchoredWallIds.add(item.wall);
    }
  }
  // mount 宿主索引（稳定 id → 条目）：挂载家具（如 gbath.robot_dock）的世界坐标由宿主摆位
  // 与宿主 vanity_layout 推出，与 3D/DXF 共用同一份解算与索引。
  const hosts = furnitureHostIndex(Object.values(furnishings).flat());
  // 主卫冷凝链锚点派生（issue #98 PR-10）：整条链一份解算（shared/condensate-chain.ts，
  // 与 SceneBuilder 同一函数），摆位与 3D/DXF 同口径。hvac 锚点（内机/候选接入点）读
  // config/hvac.yaml，穿墙点读 MEP condensate-master（只读引用，不改线）。解算失败 →
  // error：三件链条家具的定位声明解不出来，不出缺件校验。
  // 2026-11-13 issue #116：链已退役（950 衣柜 + 三件链条家具全删，全带泵后冷凝水改走客卫）；
  // resolveCondensateChain 在两宿主皆无时返回无链无诊断，调用方按 condensateChain 未定义跳过。
  // 2026-11-14 全带泵重画：新 condensate-master 不再穿 w_mbath_south，穿墙点派生必失败——
  // 两宿主皆无时连派生都不跑（不派生、不报错），有任一宿主时仍按旧口径派生并显形。
  const chainHostsPresent = hosts.get('mb.wardrobe_950') !== undefined || hosts.get('mb.vanity_pvc_box') !== undefined;
  const hvacFacts = parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8'));
  const hvacDiagram = hvacFacts.plans[0]?.diagram;
  const mepCoordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const mepRoute = mepCoordination.routes.find((route) => route.id === 'condensate-master');
  // S3（issue #98 第五阶段）：condensate-master@w_mbath_south 的 at 已删（可派生 45 条之一），
  // 冷凝链锚点由路线几何派生——与 lint/takeoff 同一算法、同一端点解算源。派生失败 → error
  // 显形（不回退手写值），链条家具随即可解出失败。
  const penetrationDerived = chainHostsPresent ? deriveMepPenetrationAt(mepRoute, 'w_mbath_south', {
    sources: endpointSourcesFromFacts({
      electrical: loadElectricalConfig(),
      plumbing: loadPlumbingConfig(),
      ceiling: loadCeilingConfig(),
      hvac: hvacFacts,
    }),
    walls,
  }) : {};
  if (penetrationDerived.diagnostic) errors.push(`condensate chain: ${penetrationDerived.diagnostic}`);
  const { anchors, diagnostics: chainDiagnostics } = resolveCondensatePlacementAnchors({
    hvacDiagram,
    hvacSources: { ceiling: loadCeilingConfig(), electrical: loadElectricalConfig() },
    penetration: penetrationDerived.point,
    wardrobe: hosts.get('mb.wardrobe_950'),
    wallRun: hosts.get('mb.vanity_pvc_box'),
    wallSegments,
    hosts,
  });
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；`room` 条目由
  // 西北角 + 偏移推出。不传时房间相对条目诊断失败（不回落绝对坐标）。
  anchors.rooms = rooms;
  const condensateChain = anchors.condensateChain;
  for (const diagnostic of chainDiagnostics) errors.push(`condensate chain: ${diagnostic}`);
  // （二阶段 S1）批量家具解算诊断：buildPlacementIndexes 一次解出全部家具（与逐件
  // resolvePlacement 同源），有 id 的条目解不出即 error（无来源规则）；mountHosts /
  // pointWalls 亦由此产出，供下方 MEP 对照共用——同一份解算，不另立第二张表。
  // 注意：解算失败的条目会在此与逐件循环各报一次（两处同根因）；门禁只关心非空与否。
  const placementIndexes = buildPlacementIndexes({ geometry: { walls }, furnishings, anchors });
  for (const diagnostic of placementIndexes.furnitureDiagnostics ?? []) {
    errors.push(`furniture "${diagnostic.id}": ${diagnostic.diagnostic}`);
  }
  for (const wallId of anchoredWallIds) {
    const wall = walls.find((candidate) => candidate.id === wallId);
    if (!wall?.line_datum) {
      errors.push(`wall "${wallId}" hosts wall-anchored furniture but declares no line_datum (基准语义必须显式声明，2026-11-06 口径 A)`);
    }
    // 「仅支持 centerline」的旧分支已删（2026-11-29 阶段 1）：挂墙解算
    // （resolveFurniturePlacement → shared/wall-faces.ts faceDistance）按墙声明支持全部
    // LineDatum 取值；face:* 的取值合法性与轴线对齐由解析层（resolveWall →
    // assertFaceDatumOnAxis）fail-closed 强制，此处不再重复一道与枚举相悖的假门禁。
  }

  for (const [roomId, items] of Object.entries(furnishings)) {
    const room = rooms.get(roomId);
    if (!room) {
      for (const item of items) {
        checkSupport(`${roomId}/${item.type}`, item.support, worldBuiltBounds(item, platforms, hosts, ceilingContext), hosts, errors, platforms);
      }
      warnings.push(`room "${roomId}" not found in model-geometry, skipped (${items.length} furnishing entries)`);
      continue;
    }

    const roomBounds: Aabb = {
      minX: room.x - room.width / 2,
      maxX: room.x + room.width / 2,
      minZ: room.z - room.depth / 2,
      maxZ: room.z + room.depth / 2,
    };

    // 开放垭口（cased_opening，无门扇）的墙厚带可放家具（2026-12-23）：垭口段没有墙，房间矩形以墙中线
    // 为界只是量算口径；家具伸进本房间边界上的垭口墙厚带不算出界，整块家具还可跨过垭口伸进对面房间
    // （只限垭口宽度内的走廊）。只在本墙是本房间边界（垭口墙厚带与房间矩形相接）时生效；带门扇的 door
    // 不在此列（门扇扫掠另有检查）。
    const casedOpeningZones: Array<{ box: Aabb; horizontal: boolean }> = walls
      .flatMap((wall) => (wall.openings ?? []).filter((o) => o.type === 'cased_opening')
        .map((o) => ({ wall, o })))
      .flatMap(({ wall, o }): Array<{ box: Aabb; horizontal: boolean }> => {
        const source = openingSourceSegment(wall, o);
        const ends = openingEnds(source, o);
        if (!ends) return [];
        const half = (wall.thickness ?? 0) / 2;
        const horizontal = Math.abs(source.x2 - source.x1) >= Math.abs(source.z2 - source.z1);
        const zone: Aabb = horizontal
          ? { minX: Math.min(ends.a.x, ends.b.x), maxX: Math.max(ends.a.x, ends.b.x), minZ: source.z1 - half, maxZ: source.z1 + half }
          : { minX: source.x1 - half, maxX: source.x1 + half, minZ: Math.min(ends.a.z, ends.b.z), maxZ: Math.max(ends.a.z, ends.b.z) };
        const touchesRoom = zone.maxX >= roomBounds.minX - EPS && zone.minX <= roomBounds.maxX + EPS &&
          zone.maxZ >= roomBounds.minZ - EPS && zone.minZ <= roomBounds.maxZ + EPS;
        return touchesRoom ? [{ box: zone, horizontal }] : [];
      });

    // 门扇扫掠按成品门扇：合页与扇宽取 doorLeafSpan 单一实现；未声明 hinge 时用同一扇宽的保守方块。
    const doorSwings: DoorSwing[] = walls
      .flatMap((w) => (w.openings ?? []).filter((o) => o.type === 'door' && o.room === roomId))
      .flatMap((o): DoorSwing[] => {
        // Use the opening's resolved wall orientation. The room bbox is not
        // sufficient when a room includes an open extension beyond a door.
        const wall = walls.find((candidate) => (candidate.openings ?? []).includes(o));
        if (!wall) {
          errors.push(`${roomId}/${o.id}: host wall is unresolved; furniture swing check cannot run`);
          return [];
        }
        const source = openingSourceSegment(wall, o);
        const span = doorLeafSpan(source, o);
        if (!span) {
          errors.push(`${roomId}/${o.id}: door leaf span is unresolvable; furniture swing check cannot run`);
          return [];
        }
        const sourceDx = source.x2 - source.x1;
        const sourceDz = source.z2 - source.z1;
        const sourceLength = Math.hypot(sourceDx, sourceDz);
        const ux = sourceDx / sourceLength;
        const uz = sourceDz / sourceLength;
        const centerT = (span.hingeT + span.latchT) / 2;
        const centerX = source.x1 + ux * centerT;
        const centerZ = source.z1 + uz * centerT;
        const hingeX = source.x1 + ux * span.hingeT;
        const hingeZ = source.z1 + uz * span.hingeT;
        const horizontal = Math.abs(sourceDx) >= Math.abs(sourceDz);
        const wallCenterX = (wall.x1 + wall.x2) / 2;
        const wallCenterZ = (wall.z1 + wall.z2) / 2;
        const inward: 1 | -1 = horizontal
          ? (room.z > wallCenterZ ? 1 : -1)
          : (room.x > wallCenterX ? 1 : -1);
        const aabb: Aabb = horizontal
          ? { minX: centerX - span.leafWidth / 2, maxX: centerX + span.leafWidth / 2, minZ: inward > 0 ? centerZ : centerZ - span.leafWidth, maxZ: inward > 0 ? centerZ + span.leafWidth : centerZ }
          : { minX: inward > 0 ? centerX : centerX - span.leafWidth, maxX: inward > 0 ? centerX + span.leafWidth : centerX, minZ: centerZ - span.leafWidth / 2, maxZ: centerZ + span.leafWidth / 2 };
        // hinge 未声明时退回保守正方形。
        if (o.hinge === undefined) return [{ kind: 'aabb', box: aabb }];
        if (horizontal) {
          const towardLatch = span.latchT > span.hingeT;
          const xDir: 1 | -1 = towardLatch ? (ux > 0 ? 1 : -1) : (ux > 0 ? -1 : 1);
          return [{ kind: 'arc', hingeX, hingeZ, radius: span.leafWidth, xDir, zDir: inward }];
        }
        const towardLatch = span.latchT > span.hingeT;
        const zDir: 1 | -1 = towardLatch ? (uz > 0 ? 1 : -1) : (uz > 0 ? -1 : 1);
        return [{ kind: 'arc', hingeX, hingeZ, radius: span.leafWidth, xDir: inward, zDir }];
      });

    const placedBoxes: Array<{ label: string; item: PlacedItem; box: Aabb }> = [];

    items.forEach((item, index) => {
      const label = `${roomId}/${item.type}[${index}]`;
      // 链解算失败时三件链条家具一并解不出来：根因已在链级诊断里逐条入列，这里不按件重复。
      if (condensateChain === undefined
        && (CONDENSATE_CHAIN_FURNITURE_TYPES as readonly string[]).includes(item.type)) return;
      const placed = resolvePlacement({ ...item, roomId }, wallSegments, hosts, label, errors, anchors);
      if (placed.x === undefined || placed.z === undefined) return;
      const rotation = item.rotation ?? 0;

      const box = itemAabb(item, placed.x, placed.z, rotation);
      if (!box) {
        // 2026-11-16 DDD 模型约束：尺寸缺失已是摆位解算诊断（shared/furniture-placement.ts），
        // 能走到这里说明解算器漏放——按 error 显形，不再 warning 后跳过（此前该件的重叠/
        // 包络/门扇检查会被静默跳过）。
        errors.push(`${label}: no dims in FURNITURE_DIMS, bounds checks cannot run (resolver should have rejected this item)`);
        return;
      }

      // 支撑检查（2026-11-16 DDD 模型约束）：建模竖向包络须符合支撑声明（见 checkSupport）。
      checkSupport(label, item.support, worldBuiltBounds(item, platforms, hosts, ceilingContext), hosts, errors, platforms);

      const anchoredVanity = MB_VANITY_TYPES.has(item.type) && item.wall === 'w_mbath_east' && item.wall_side === 'west';
      // 出界判定以「房间矩形 ∪ 与本件相交的垭口墙厚带 ∪ 垙口正对面房间在垭口宽度内的走廊」为界：
      // 垭口段没有墙，墙中线不是真边界；整块家具可以跨过垭口伸进对面房间，但只许在垭口宽度内
      // （2026-12-23 厨房西南角到顶高柜跨餐厨垭口墙线，餐厅一侧伸出 0.1475）。
      const corridorRects: Aabb[] = [];
      const bounds = casedOpeningZones
        .filter(({ box: zone }) => box.minX < zone.maxX - EPS && box.maxX > zone.minX + EPS && box.minZ < zone.maxZ - EPS && box.maxZ > zone.minZ + EPS)
        .reduce((acc, { box: zone, horizontal }) => {
          for (const [otherId, other] of rooms) {
            if (otherId === roomId) continue;
            const otherRect: Aabb = { minX: other.x - other.width / 2, maxX: other.x + other.width / 2, minZ: other.z - other.depth / 2, maxZ: other.z + other.depth / 2 };
            const touches = otherRect.maxX >= zone.minX - EPS && otherRect.minX <= zone.maxX + EPS && otherRect.maxZ >= zone.minZ - EPS && otherRect.minZ <= zone.maxZ + EPS;
            if (!touches) continue;
            // 沿墙方向取垭口宽度，垂直墙方向取对面房间的整段进深。
            corridorRects.push(horizontal
              ? { minX: Math.max(zone.minX, otherRect.minX), maxX: Math.min(zone.maxX, otherRect.maxX), minZ: Math.min(zone.minZ, otherRect.minZ), maxZ: Math.max(zone.maxZ, otherRect.maxZ) }
              : { minX: Math.min(zone.minX, otherRect.minX), maxX: Math.max(zone.maxX, otherRect.maxX), minZ: Math.max(zone.minZ, otherRect.minZ), maxZ: Math.min(zone.maxZ, otherRect.maxZ) });
          }
          return {
            minX: Math.min(acc.minX, zone.minX), maxX: Math.max(acc.maxX, zone.maxX),
            minZ: Math.min(acc.minZ, zone.minZ), maxZ: Math.max(acc.maxZ, zone.maxZ),
          };
        }, roomBounds);
      for (const corridor of corridorRects) {
        bounds.minX = Math.min(bounds.minX, corridor.minX); bounds.maxX = Math.max(bounds.maxX, corridor.maxX);
        bounds.minZ = Math.min(bounds.minZ, corridor.minZ); bounds.maxZ = Math.max(bounds.maxZ, corridor.maxZ);
      }
      if (!anchoredVanity && (box.minX < bounds.minX - EPS || box.maxX > bounds.maxX + EPS ||
          box.minZ < bounds.minZ - EPS || box.maxZ > bounds.maxZ + EPS)) {
        errors.push(`${label}: AABB (${box.minX.toFixed(2)},${box.minZ.toFixed(2)})→(${box.maxX.toFixed(2)},${box.maxZ.toFixed(2)}) outside room bounds (${roomBounds.minX.toFixed(2)},${roomBounds.minZ.toFixed(2)})→(${roomBounds.maxX.toFixed(2)},${roomBounds.maxZ.toFixed(2)})`);
      }

      for (const swing of doorSwings) {
        const hit = swing.kind === 'arc' ? arcIntersectsAabb(swing, box) : intersects(box, swing.box);
        if (hit) {
          errors.push(swing.kind === 'arc'
            ? `${label}: intersects door swing arc (hinge (${swing.hingeX.toFixed(2)},${swing.hingeZ.toFixed(2)}) r=${swing.radius.toFixed(2)})`
            : `${label}: intersects door swing zone (${swing.box.minX.toFixed(2)},${swing.box.minZ.toFixed(2)})→(${swing.box.maxX.toFixed(2)},${swing.box.maxZ.toFixed(2)})`);
        }
      }

      for (const other of placedBoxes) {
        const currentItem = { ...item, roomId };
        const otherItem = { ...other.item, roomId };
        const stacked = isStackedPair(item.type, other.item.type)
          || isGuestBathToiletMirrorStackedPair(currentItem, otherItem, platforms, hosts, ceilingContext);
        // 2026-12-12 吊柜竖向分层豁免：壁挂吊柜（support.kind=wall，底≥1.5m）与下方地柜/灶台/烟机/
        // 热水器包管/洗烘叠放机的平面投影重叠是预期（上下叠置、不同标高），不是同一平面相撞。
        // 2026-12-16 烟机吊柜带（support.kind=furniture）不走本通用规则，单列 isKitchenHoodBandStackedPair 精确豁免。
        // 建模竖向包络来自 shared/render/FixtureFactory 同口径，严格「一件顶 < 另一件底」才豁免，
        // 不豁免真正同高重叠。
        const verticalSeparated = (() => {
          // 仅壁挂吊柜（type=cabinet_base + support.kind=wall）参与：其余类型（镜柜/马桶等）
          // 维持原 STACKED_PAIRS 精确豁免口径，不被通用竖向规则放宽（gbath-mirror-stacked-exemption 负例守住）。
          const selfWallCab = item.type === 'cabinet_base' && item.support?.kind === 'wall';
          const otherWallCab = other.item.type === 'cabinet_base' && other.item.support?.kind === 'wall';
          if (!selfWallCab && !otherWallCab) return false;
          const upper = selfWallCab ? worldBuiltBounds(item, platforms, hosts, ceilingContext) : worldBuiltBounds(other.item, platforms, hosts, ceilingContext);
          const lower = selfWallCab ? worldBuiltBounds(other.item, platforms, hosts, ceilingContext) : worldBuiltBounds(item, platforms, hosts, ceilingContext);
          return upper !== null && lower !== null && upper.bottom !== undefined && lower.top !== undefined && upper.bottom >= lower.top - 1e-6;
        })();
        if (intersects(box, other.box) && !stacked && !verticalSeparated
          && !isKitchenHoodBandStackedPair(currentItem, otherItem, platforms, hosts, ceilingContext)
          && !isMasterBedroomEastWallStackedPair(currentItem, otherItem)) {
          errors.push(`${label}: overlaps ${other.label}`);
        }
      }
      const entry = { label, item: { ...item, roomId, x: placed.x, z: placed.z, rotation }, box };
      placedBoxes.push(entry);
      placedIndex.set(`${roomId}/${item.type}`, entry);
    });
  }

  // ---- 2026-09-03 专项：主卧家具化前台 + 书房季节后台（迭代 master-flexible-frontstage-20260903，候选未冻结判据）----
  const GAP_EPS = 1e-9;

  // 主卫东墙内通顶柜包络专项已于 2026-12-02 随通顶柜 mb.full_height_cabinet 删除而退场
  // （原目标 x[2.0705,2.6355] z[1.70,2.60]、沿位 2.42；推导见已删对象 note）。
  // 东墙现只剩洗手台 mb.washbasin_cabinet（x[2.161,2.661] z[-0.05,1.00]），其锚点约定由
  // MB_VANITY_TYPES（上文）继续守，不另设包络专项。

  // d_mb runtime 门扇扫掠域：w_strip_east 门洞 z[4.65,5.55]，门扇向西开启。
  const MB_DOOR_SWEEP: Aabb = { minX: 3.30, maxX: 4.16, minZ: 4.65, maxZ: 5.55 }; // 2026-11-26 量房：主卧东墙 4.20→4.16，门扇扫掠东缘随墙。
  const MB_SOUTH_CURTAIN_BOX_NORTH_Z = MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.topBox.z[0]; // 仅记录顶部盒体，不作为家具地面硬下限
  const MB_SOUTH_CLOSED_CURTAIN_ENVELOPE: Aabb = {
    minX: 0,
    maxX: 4.2,
    minZ: MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.closedDrop.z[0],
    maxZ: MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.closedDrop.z[1],
  };

  const mbBed = placedIndex.get('master_bedroom/yuanshi_bed_180_low') ?? placedIndex.get('master_bedroom/yuanshi_bed_200_wide') ?? placedIndex.get('master_bedroom/bed_200') ?? placedIndex.get('master_bedroom/bed_180'); // 2026-12-18 主卧床改2m宽
  const mbTable = placedIndex.get('master_bedroom/master_dressing_table') ?? placedIndex.get('master_bedroom/yuanshi_dressing_1236'); // 2026-12-19 源氏梳妆套装试摆
  const mbStool = placedIndex.get('master_bedroom/dressing_stool');
  const mbNorthCabinet = placedIndex.get('master_bedroom/master_bedside_cabinet_350_north');
  // 2026-12-12：南床头柜改由梳妆台组自带的 0.6m 三斗柜（master_dressing_cabinet_600）承担；
  // 原 master_bedside_cabinet_350_south 退场，专项校验随之迁移（见下）。
  const mbDressingCabinet = placedIndex.get('master_bedroom/master_dressing_cabinet_600') ?? placedIndex.get('master_bedroom/yuanshi_dressing_1236'); // 套装自带抽屉柜承担南床头柜
  const mbConnectionStorage = placedIndex.get('master_bedroom/master_dressing_connection_storage');

  // 2026-11-13 issue #116：950 衣柜已删，其与 d_mb 门扇扫掠的冲突校验同步删除。
  // 通顶柜在 z[2.92,4.30]，与 d_mb 门洞（z[4.65,5.55]）无交集；柜门朝西，见 #116 批注。

  if (!mbBed) {
    errors.push('master_bedroom: missing placed master bed');
  } else {
    warnings.push(`master_bedroom: 南帘顶部盒体 z=${MB_SOUTH_CURTAIN_BOX_NORTH_Z.toFixed(2)} 仅作 ceiling-only 记录；闭帘候选软包络 z[${MB_SOUTH_CLOSED_CURTAIN_ENVELOPE.minZ.toFixed(2)},${MB_SOUTH_CLOSED_CURTAIN_ENVELOPE.maxZ.toFixed(2)}] inferred/site_pending，堆叠端 unknown/site_pending，不设地面硬下限`);
  }

  for (const cabinet of [mbNorthCabinet, mbDressingCabinet]) {
    if (!cabinet) {
      errors.push('master_bedroom: missing placed bedside cabinet (north 380×350 / south 三斗柜 600×400)');
      continue;
    }
    if (cabinet.item.type === 'master_bedside_cabinet_350_north') {
      // 北床头柜仍按 R7 墙锚口径：东缘贴床东缘 x[3.8854,4.2654]（2026-11-30 阶段 2 重标后）。
      if (cabinet.box.maxX > 4.2654 + GAP_EPS || cabinet.box.minX < 3.8854 - GAP_EPS) errors.push(`${cabinet.label}: AABB crosses east wall or misses target x[3.8854,4.2654]`);
      if (mbBed && cabinet.box.maxZ > mbBed.box.minZ - 0.035 + GAP_EPS) {
        errors.push(`${cabinet.label}: north bedside maxZ ${cabinet.box.maxZ.toFixed(3)} > bed runtime minZ - 0.035 (${(mbBed.box.minZ - 0.035).toFixed(3)})`);
      }
    } else {
      // 南床头柜 = 梳妆台组三斗柜，沿 w_mb_east 墙锚、rotation 270（背靠东墙、抽屉朝西）：
      // 床北移后柜随之北移，沿位 3.45→3.10，解算 AABB x[3.7604,4.1604] z[8.03,8.63]（实测，12-13 去背板后不变），
      // 东缘落完成面 4.1604，不越墙线 4.2654。柜顶 0.500 露出、不托台面，台面北挑 150 盖柜南端，
      // 见 anti-penetration.yaml 的 dressing_cabinet_top_overhang（stacked）豁免（12-12 contained 已替换）。
      const minXFloor = cabinet.item.type === 'yuanshi_dressing_1236' ? 3.70 : 3.76; // 成品套装深428，东缘贴墙时西缘3.7324
      if (cabinet.box.maxX > 4.2654 + GAP_EPS || cabinet.box.minX < minXFloor - GAP_EPS) errors.push(`${cabinet.label}: AABB crosses east wall or misses target x[${minXFloor},4.16]`);
      if (cabinet.item.type !== 'yuanshi_dressing_1236' && (Math.abs(cabinet.box.minZ - 8.03) > 0.01 || Math.abs(cabinet.box.maxZ - 8.63) > 0.01)) { // 成品套装整组宽1.236不钉旧三斗柜z段，仍守东墙线+离床规则
        errors.push(`${cabinet.label}: dressing cabinet z [${cabinet.box.minZ.toFixed(3)},${cabinet.box.maxZ.toFixed(3)}] drifted from z[8.03,8.63]`);
      }
      // 「床头柜离床 ≥0.035」南北同一条规则（声明床缘起算，覆盖床装饰边梁每侧 30mm 外伸）。
      // 首落盘（616699ca）取 z[8.32,8.92] 过不了本条，当时删掉本条、改挂 attached 豁免放行，理由还把
      // 柜位写成「业主明确给定」——不实（业主只裁定三斗柜当南床头柜、坐东朝西，位置出自任务书）。
      // 验收先南移 0.06m 到 z[8.38,8.98]、豁免删除、规则恢复；本轮床北移 0.35 后柜北移到
      // z[8.03,8.63]（声明离床 0.08、到边梁实体 0.05，与北柜对称），规则始终不放宽：位置是可改的，规则不是。
      if (mbBed && cabinet.box.minZ < mbBed.box.maxZ + 0.035 - GAP_EPS) {
        errors.push(`${cabinet.label}: south bedside minZ ${cabinet.box.minZ.toFixed(3)} < bed runtime maxZ + 0.035 (${(mbBed.box.maxZ + 0.035).toFixed(3)})`);
      }
    }
    if (intersects(cabinet.box, MB_DOOR_SWEEP)) errors.push(`${cabinet.label}: intersects d_mb door sweep zone`);
    if (mbBed && intersects(cabinet.box, mbBed.box)) errors.push(`${cabinet.label}: overlaps bed`);
  }

  // 闭帘候选软包络（warning 级）随对象走：原盯南 380 床头柜与低斗柜；两件 2026-12-12 退场后改盯
  // 现在占南带的三件（三斗柜 / 梳妆桌 / 凳）。首落盘把 checkedObjects 清空、这段检查对谁都不跑，
  // 等于静默关掉一道既有检查——这里把它重新指向新对象（现三件都不与 z[9.37,9.49] 相交，不出 warning）。
  for (const occupant of [mbDressingCabinet, mbTable, mbStool]) {
    if (occupant && intersects(occupant.box, MB_SOUTH_CLOSED_CURTAIN_ENVELOPE)) {
      warnings.push(`${occupant.label}: 与闭帘候选软包络 z[${MB_SOUTH_CLOSED_CURTAIN_ENVELOPE.minZ.toFixed(2)},${MB_SOUTH_CLOSED_CURTAIN_ENVELOPE.maxZ.toFixed(2)}] 相交；warning/BLOCKED，待现场核量，不升级为结构 error`);
    }
  }

  // 2026-11-13 issue #116：950 衣柜顶封已删，其存在性校验同步删除（顶封现为通顶柜 2.50–2.80m 固定板的一部分）。

  if (!mbTable) {
    errors.push('master_bedroom: missing placed master_dressing_table');
  } else {
    // 2026-12-13 业主定稿（方向/概念；坐标由任务书给定）：台面 750 长，墙锚 w_mb_east / west /
    // rotation 270 / along 3.625、行内 width 0.75；解算中心 (3.9604,8.855)、AABB z[8.48,9.23]。
    // 墙锚口径与解算 AABB 一并钉住（12-12 的 1.2m 桌 along 3.40 口径作废，见 house.yaml 本件 note 沿革）。
    const tableItem = mbTable.item;
    if (tableItem.type === 'yuanshi_dressing_1236') {
      // 2026-12-19 成品梳妆套装试摆：守坐东朝西（rotation 270）+ 东缘贴东墙完成面，不钉定制台面坐标。
      if (tableItem.rotation !== 270 || Math.abs(mbTable.box.maxX - 4.1604) > 0.01) {
        errors.push(`${mbTable.label}: yuanshi dressing set must be rotation 270 with east edge on wall face 4.1604`);
      }
    } else {
      if (tableItem.wall !== 'w_mb_east' || tableItem.wall_side !== 'west' || tableItem.rotation !== 270
          || Math.abs((tableItem.along ?? NaN) - 3.625) > 1e-9
          || Math.abs((tableItem.width ?? NaN) - 0.75) > 1e-9) {
        errors.push(`${mbTable.label}: dressing table must be wall-anchored w_mb_east / west / rotation 270 / along 3.625 / width 0.75（坐东朝西，750 长台面）`);
      }
      if (Math.abs(mbTable.box.minX - 3.7604) > 0.01 || Math.abs(mbTable.box.maxX - 4.1604) > 0.01 ||
          Math.abs(mbTable.box.minZ - 8.48) > 0.01 || Math.abs(mbTable.box.maxZ - 9.23) > 0.01) {
        errors.push(`${mbTable.label}: dressing table AABB drifted from x[3.7604,4.1604] z[8.48,9.23]`);
      }
    }
    if (mbBed && intersects(mbTable.box, mbBed.box)) {
      errors.push(`${mbTable.label}: AABB enters bed_180 footprint`);
    }
    if (!mbStool) {
      errors.push('master_bedroom: missing placed dressing_stool');
    } else if (mbTable.item.type !== 'yuanshi_dressing_1236' && (
      mbStool.box.minX < mbTable.box.minX - GAP_EPS || mbStool.box.maxX > mbTable.box.maxX + GAP_EPS ||
      mbStool.box.minZ < mbTable.box.minZ - GAP_EPS || mbStool.box.maxZ > mbTable.box.maxZ + GAP_EPS
    )) { // 成品套装凳拉出在桌西侧使用态，不套定制收纳态含于footprint规则
      errors.push(`${mbStool.label}: 收纳态 AABB 未完整含于 master_dressing_table footprint`);
    }
  }

  // 墓碑（2026-12-11 业主裁定「全屋不装地插」）：原 sock_master_projector（西侧唯一地插，
  // 随贴窗梳妆位服务镜灯/桌灯）整条退役；原「地插须落在梳妆桌 footprint 内 / 避桌腿 0.10m /
  // 避凳收纳 / 避西帘带 / 床侧通道」这条规则是随该点写的，点退役后规则一并退场，不放宽、不跳过。
  // 梳妆位供电沿革：先由东墙墙插 sock_master_bed_r（沿位 3.94、z=9.17、h=0.90）服务；
  // 2026-12-13 业主裁定取消专用插座 sock_master_bed_r（C 方案），梳妆位由南床头双联服务；同日台面改 750
  // 长北挑 150（台面北沿 8.48）、南双联 h 0.90→0.75（面板下沿 0.707 离柜顶 207/离台面北沿 64），
  // 不再压台面。闭帘 warning 三对象（柜/桌/凳）清单不变，见上。

  // 墓碑（2026-12-12 业主裁定）：原「主卧南侧窗带轻中古矮柜专项」（master_hot_season_low_dresser，
  // mb.low_dresser，1400×480×850，AABB x[0.530,1.930] z[8.965,9.445]，含 z⊆[8.95,9.70] 窗带包络、
  // 与床不重叠、距 sock_master_bed_r / sock_master_curtain 0.5m 净距、闭帘软包络 warning 四条判据；
  // 2026-12-13 业主裁定取消专用插座 sock_master_bed_r（C 方案），梳妆位由南床头双联服务）
  // 随 mb.low_dresser 删除整条退场——业主裁定低斗柜删除，收纳由三斗柜替代。判据随对象走，不放宽、
  // 不静默删：其原文沿革保留在此与 config/house.yaml 墓碑，运行时不再对该（已不存在的）对象校验。
  // 三斗柜（新南床头柜）的东墙/床距专项见上 mbDressingCabinet 段；东墙点位 0.5m 净距由电气/MEP
  // 专项与通用家具—点位校验覆盖，本段不再重复。

  // 2026-10-05 功能互换（iteration parent-room-study-swap-20261005）：bedroom_se 由书房改为客房，
  // study 由父母房改为书房。原「书房：季节后台柜 + 轻训练使用态」专项整体作废，替换为客房寝区判据。
  // 客房（bedroom_se）：wardrobe_180 北墙边吊下 + 床（bed_*，2026-12-13 业主裁定 1.8m）床头靠东外墙；d_bese 门扇扫掠域禁入。
  const guestWardrobe = placedIndex.get('bedroom_se/wardrobe_180'); // 2026-12-24 通顶定制四扇平开（推拉试摆退役）
  const guestBed = [...placedIndex.entries()].find(([key]) => /^bedroom_se\/(bed_\d+|yuanshi_bed_180_low)$/.test(key))?.[1];
  // d_bese 门扇扫掠改按铰链圆盘判（见下方 guestBed 检查），旧外接正方形常量退场。
  const BESE_BAY_INNER_Z = 7.60;  // 南向凸窗内缘：z>7.60 为凸窗带（2.07m 以上为窗带，床高 <2.07m 可进，柜体不得进）
  const BESE_SOUTH_GLASS_Z = 8.70; // 南玻璃栏板/房间南界，家具不得越过

  if (!guestWardrobe) {
    errors.push('bedroom_se: missing placed wardrobe_180 (客房衣柜，随功能自原父母房迁入)');
  } else {
    if (guestWardrobe.box.minX < 14.30 + GAP_EPS) {
      errors.push(`${guestWardrobe.label}: 西缘 x=${guestWardrobe.box.minX.toFixed(3)} < 14.30（侵入 d_bese 门扫掠域）`);
    }
    if (guestWardrobe.box.maxX > 16.35 + GAP_EPS) {
      errors.push(`${guestWardrobe.label}: 东缘 x=${guestWardrobe.box.maxX.toFixed(3)} > 16.35（须留完成面余量，不贴死 x=16.40）`);
    }
    // 2026-12-03 业主裁定「边吊贴北墙」：ceiling_study_ac / _corner 整体北移至 z[4.207,4.807]
    // 贴 w_be_north，1.8m 成品衣柜重新位于带下，柜顶 2.50m（柜身 2.40 + 顶封 0.10）
    // 与吊底 2.50m（客房板底 2.885 − 厚 0.385）抵接——恢复 2026-11-28 A3 之前、与书房
    // 北墙季节后台柜/西北次卧通顶柜同款的「柜顶抵吊底」酒店式入口关系。故不能再一刀切
    // 禁止衣柜进入降板区，改为按高度判定：仅当带底 ≥ 柜顶（合法抵接/留缝）时放行，
    // 否则仍报 error（柜顶穿入降板区）。本校验器为 2D，带底按房间板底−带厚实算，
    // 柜顶取 item.cabinetHeight 或 wardrobe_180 默认的 2.50（柜身 2.40 + 顶封 0.10）。
    const GUEST_SLAB_BOTTOM = 2.885; // house.yaml bedrooms.bedroom_se.height（2026-11-27 实测）
    const guestWardrobeTop = guestWardrobe.item.cabinetHeight ?? 2.50; // wardrobe_180 默认含 0.10 顶封
    for (const ceiling of loadCeilingConfig().filter((zone) => zone.room === 'bedroom_se' && zone.type === 'drop' && zone.area)) {
      const [minX, minZ, maxX, maxZ] = ceiling.area!;
      if (intersects(guestWardrobe.box, { minX, minZ, maxX, maxZ })) {
        const soffit = GUEST_SLAB_BOTTOM - (ceiling.thickness ?? 0);
        if (soffit + GAP_EPS < guestWardrobeTop) {
          errors.push(`${guestWardrobe.label}: 与客房边吊 ${ceiling.id} 的平面范围相交，且柜顶 ${guestWardrobeTop.toFixed(3)}m 高于吊底 ${soffit.toFixed(3)}m（柜顶穿入降板区）`);
        }
      }
    }
    if (guestBed && intersects(guestWardrobe.box, guestBed.box)) {
      errors.push(`${guestWardrobe.label}: overlaps ${guestBed.label}`);
    } else if (guestBed) {
      const channel = guestBed.box.minZ - guestWardrobe.box.maxZ;
      if (channel < 0.65 - GAP_EPS) {
        warnings.push(`${guestWardrobe.label}: 柜前通道 ${channel.toFixed(3)}m < 0.65m 项目惯例（推拉门可降为约 0.45m，属惯例突破须显式记录）`);
      }
    }
  }
  if (!guestBed) {
    errors.push('bedroom_se: missing placed bed (客房床，随功能自原父母房迁入)');
  } else {
    // 门扇扫掠按铰链四分之一圆盘判（与 arcIntersectsAabb 同口径）：d_bese 合页在洞口南端
    // (13.4704,5.555)、成品门扇0.80m内开；旧外接正方形 (13.40,5.65)→(14.30,6.55) 对
    // 2026-12-19 泊野低铺（床尾西缘14.25）误报——床西北角距合页0.806m，圆盘实余6mm。
    if (arcIntersectsAabb({ kind: 'arc', hingeX: 13.4704, hingeZ: 5.555, radius: 0.8, xDir: 1, zDir: 1 }, guestBed.box)) {
      errors.push(`${guestBed.label}: intersects d_bese door sweep arc (hinge 13.4704,5.555 r=0.80)`);
    }
    if (guestBed.box.maxZ > BESE_SOUTH_GLASS_Z - 0.20 + GAP_EPS) {
      errors.push(`${guestBed.label}: 南缘 z=${guestBed.box.maxZ.toFixed(3)} ≥ ${(BESE_SOUTH_GLASS_Z - 0.20).toFixed(2)}（距南玻璃 8.70 需留 ≥0.20m，帘体与堆叠 site_pending）`);
    }
    // 床头靠东外墙（rotation=270 时床头在局部 -z → 世界 +x）：床头侧距东墙 ≤0.10m
    const headAtEast = Math.abs(guestBed.item.rotation ?? 0) === 270;
    if (!headAtEast) {
      warnings.push(`${guestBed.label}: rotation=${guestBed.item.rotation}，床头未靠东外墙（方案 A 要求床头同时远离电梯井与客厅电视墙）`);
    } else if (guestBed.box.maxX > 16.40 + GAP_EPS) {
      errors.push(`${guestBed.label}: 东缘 x=${guestBed.box.maxX.toFixed(3)} > 16.40（越出东外墙）`);
    }
  }

  // 书房（study）：季节后台柜由客房东墙平移至北墙边吊下；d_study 门扇扫掠域禁入。
  const studyCabinet = placedIndex.get('study/study_seasonal_wardrobe_wall');
  // 2026-12-15 业主裁定 d_study 合页改东端（hinge: end）：shared/door-swing.ts 实算合页 (7.0604,5.51)、扇宽 0.8、内开朝南，扫掠包络 x[6.2604,7.0604]×z[5.51,6.31]
  const STUDY_DOOR_SWEEP: Aabb = { minX: 6.2604, maxX: 7.0604, minZ: 5.51, maxZ: 6.31 }; // d_study 北门扇扫掠域
  // 2026-10-26 DEC-2026-10-26-R02 修正：删“南缘 ≤6.45”硬约束。原规则把“柜顶抵边吊底”（北段在边吊段 z[5.55,6.45] 内、底 2.50m 的设计意图）误作全柜硬约束；
  // 事实是边吊段以南 z>6.45 恢复 2.80m 原顶（config/model/envelope/ceiling.yaml ceiling_corridor 注记：“走廊地面 z[6.45,7.8] 段恢复 2.80m 原顶”），
  // 柜顶 2.50m（柜体 2.40m + 顶封板 0.10m）在原顶下留 0.30m 空隙，不撞吊底；南缘越出 6.45 本身不是碰撞，属非通顶柜正常形态。
  // 本校验器为 2D（Aabb 无 Y），无法按柜顶标高 vs 实际吊底做高度判定，故不以南缘坐标代行高度检查；高度判定留待 3D 校验（见 DEC R02 遗留）。
  if (!studyCabinet) {
    errors.push('study: missing placed study_seasonal_wardrobe_wall (书房北墙季节后台柜，由客房平移)');
  } else {
    if (intersects(studyCabinet.box, STUDY_DOOR_SWEEP)) {
      errors.push(`${studyCabinet.label}: intersects d_study door sweep zone (${STUDY_DOOR_SWEEP.minX},${STUDY_DOOR_SWEEP.minZ})→(${STUDY_DOOR_SWEEP.maxX},${STUDY_DOOR_SWEEP.maxZ})`);
    }
    if (studyCabinet.box.minZ < 5.55 - GAP_EPS) {
      errors.push(`${studyCabinet.label}: 北缘 z=${studyCabinet.box.minZ.toFixed(3)} < 5.55（越出房间北界）`);
    }
  }

  // ── 主卫冷凝链 ↔ MEP condensate-master 逐段对照（issue #98 PR-10）────────────
  // 家具链是遮蔽构造、MEP 是管：平面折线必须一一对应。不一致**不自动改线**（改线是设计
  // 决定）——这里拦 error 逼那个决定显式发生，处置口径沿用 condensate-living-dining-trunk
  // 与机器人仓冲突那条：带 owner 与触发条件登记后再裁。标高（y）不在本对照内：链条按
  // mep layers 表 condensate 层高 2.65 画示意，MEP 路线按 DEC-2026-10-06-R5 抬入降板空腔
  // （2.70–2.75），该差异已作为遗留登记在 condensate-master 的 reason 里。
  if (condensateChain && mepRoute) {
    const resolvedMep = resolveMepRoute(mepRoute, {
      electrical: loadElectricalConfig(),
      plumbing: [],
      ceiling: loadCeilingConfig(),
      hvacAnchors: hvacDiagram?.anchors ?? [],
      hvacTerminals: hvacDiagram?.terminals ?? [],
      outdoor: [],
      // 点位宿主墙索引（issue #98 S1）与 mount 家具宿主索引（S2 / 第五阶段 S1）：
      // 与逐件循环同一份 buildPlacementIndexes 产物。B 轨潜伏缺口——本装配点漏传
      // mountHosts 时，起夜灯等 mount 端点在 MEP 侧解不出（回落声明坐标，断言期相等故不显形）。
      pointWalls: placementIndexes.pointWalls,
      mountHosts: placementIndexes.mountHosts,
    }, mepCoordination.junctions, mepCoordination.shafts, mepCoordination.axes, mepCoordination.levels);    if (resolvedMep.unresolved.length === 0) {
      const rawPlan = resolvedMep.points.map((point) => ({ x: point.x, z: point.z }));
      const mepPlan = rawPlan.filter((point, index) =>
        index === 0 || Math.hypot(point.x - rawPlan[index - 1].x, point.z - rawPlan[index - 1].z) > 1e-9);
      for (const finding of diffCondensateChainPlanAgainstMep(condensateChain.plan, mepPlan)) {
        errors.push(finding);
      }
    } else {
      errors.push(`condensate chain: MEP condensate-master 未解析（${resolvedMep.unresolved.join('/')}）：${resolvedMep.diagnostics.join('；')}，对照做不了`);
    }
  }

  for (const w of warnings) console.warn(`WARN  ${w}`);
  for (const e of errors) console.error(`ERROR ${e}`);

  if (errors.length > 0) {
    console.error(`\nfurniture placement: ${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(`furniture placement: OK (${warnings.length} warning(s))`);
}

main();
