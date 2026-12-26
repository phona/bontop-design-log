/**
 * 门洞相关检查（净距、门扇碰撞、沿墙支撑）按完成状态洞口判断：已解析且声明 door_leaf_* 的
 * 普通门取 finishedDoorCut 的成品门框外沿切口；未声明成品门字段的门、推拉/口袋门与原始
 * anchor/offset 结构保持原口径。物理意义：低于成品门顶、在成品切口内横穿会撞门扇/门框；
 * 侧边回填与门头回填在完成状态就是墙，按普通非剪力墙埋管对待。
 *
 * 墙线穿越判定（resolveMepWallCrossingForm / penetration_missing / shear_wall_penetration）
 * 不改：它认的是实体墙线，路线穿过回填区仍然算穿墙，仍须声明 penetration。
 */
import type { CeilingZone, ElectricalPoint, FurnishingsYaml, HvacAnchor, HvacTerminal, PlumbingPoint, ResolvedLayout, ResolvedWall, ResolvedWallSegment, Vertex } from './types.js';
import { tangentArc } from './arc.js';
import { ceilingWaveOutline, ceilingZoneBottomY, isValidCeilingWave } from './ceiling-takeoff.js';
import { ceilingFrameFootprint } from './ceiling-frame.js';
import { finishedDoorCut, openingSourceSegment } from './door-swing.js';
import { resolvePointPlacementInWalls, pointPlacementIndex, POINT_WALL_GAP, POINT_FIXTURE_HALF_THICKNESS, type PointPlacementWall } from './point-placement.js';
import { lintPointDuctExclusions } from './point-duct-exclusion.js';
import {
  isMepPhysicalRoute,
  mepRouteSupportPoints,
  resolveMepEndpoint,
  resolveMepRoutes,
  type MepCoordination,
  type MepRoute,
  type MepEndpointSources,
} from './mep-hvac-coordination-schema.js';

export type MepLintLevel = 'error' | 'warning';
export interface MepLintIssue {
  level: MepLintLevel;
  code: string;
  message: string;
  routeId?: string;
  /** 点位级规则（如 point_in_duct_exclusion_zone）的命中点位。 */
  pointId?: string;
  relatedRouteId?: string;
  /** Finding 分类：硬门禁 / 量房后复判 / 模型包络近似；must_fix_before_briefing 会被 add() 提升为 error。 */
  category?: MepLintCategory;
}
export interface MepLintCounts { errors: number; warnings: number; routes: number; resolvedRoutes: number; }
/**
 * (e) 三桶口径：
 *   - must_fix_before_briefing：水电交底前必须清（本轮新规则 (a)(b)(c)(d) 全部落入此桶，以及默认值）；
 *   - survey_dependent：量房后自然消或需复判（吊顶净空未核实、剪力墙穿透、梁碰撞）；
 *   - envelope_approximation：模型包络近似/非物理需求路线，不代表设计错误。
 */
export type MepLintCategory = 'must_fix_before_briefing' | 'survey_dependent' | 'envelope_approximation';
export const MEP_LINT_CATEGORIES: readonly MepLintCategory[] = ['must_fix_before_briefing', 'survey_dependent', 'envelope_approximation'];
export interface MepLintCategoryBucket { count: number; codes: Array<{ code: string; count: number }>; }
export type MepLintCategorySummary = Record<MepLintCategory, MepLintCategoryBucket>;
export interface MepLintResult { errors: MepLintIssue[]; warnings: MepLintIssue[]; counts: MepLintCounts; /** (e) 分桶汇总；可选是为了让只构造 errors/warnings/counts 的调用方（渲染器/徽标的 fixture）不必补桶。 */ categories?: MepLintCategorySummary; }

export interface MepBaySillCollisionVolume {
  id: string;
  outline: FootprintPoint[];
  sill: number;
  height: number;
}

export interface MepFurnitureCollisionVolume {
  id: string;
  type: string;
  room?: string;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

/** 挂墙端点竖升只可豁免墙完成面/薄板安装缝附近的体积；深穿柜或柜体跨墙不豁免。 */
function wallRiserAtVolumeFace(placement: PointPlacementWall, volume: MepFurnitureCollisionVolume): boolean {
  const tolerance = POINT_WALL_GAP + POINT_FIXTURE_HALF_THICKNESS;
  if (Math.abs(placement.offsetFromCenterline - placement.wallFaceDistance) > tolerance + 1e-9) return false;
  const { datum, normal } = placement;
  const projections = [
    { x: volume.bounds.minX, z: volume.bounds.minZ },
    { x: volume.bounds.minX, z: volume.bounds.maxZ },
    { x: volume.bounds.maxX, z: volume.bounds.minZ },
    { x: volume.bounds.maxX, z: volume.bounds.maxZ },
  ].map((point) => (point.x - datum.x) * normal.x + (point.z - datum.z) * normal.z);
  const nearFace = Math.min(...projections);
  return nearFace >= placement.wallFaceDistance - tolerance - 1e-9
    && placement.offsetFromCenterline <= nearFace + tolerance + 1e-9;
}

export interface MepLintLayoutContext {
  layout?: ResolvedLayout;
  ceiling?: CeilingZone[];
  /** 全量 furnishings：点位避让规则据此取得排除体类型清单，包络仍由共享家具解算产出。 */
  furnishings?: FurnishingsYaml;
  /** Resolved bay_sill extrusions; outline must match the rendered footprint. */
  baySills?: MepBaySillCollisionVolume[];
  /** Runtime bounds for fixed casework and service appliances, excluding declared MEP placeholders. */
  furnitureVolumes?: MepFurnitureCollisionVolume[];
  suppressedWallIds?: Set<string> | string[];
  referenceConstraints?: Array<{ id: string; range: { x1: number; x2: number; z1: number; z2: number }; reason?: string; status?: string; reference_beam_bottom_y?: number }>;
}

/** 实心吊顶（降板/铝扣板/一体）的类型集合：与 shared/render/CeilingZoneBuilder.ts 的 SOLID_TYPES 同源。 */
const SOLID_CEILING_TYPES = new Set(['drop', 'integrated', 'aluminum_buckle']);

/**
 * (D) DEC-2026-10-06-R5 明文授权的口径修正：`ceiling_clearance_unverified`
 * （与契约 `c.mep_layer_below_drop_bottom` 同源）的比较范围收窄为**吊顶承载层**。
 *
 * 授权来源：DEC-2026-10-06-R5 #41 裁定「MEP 分层标高升入降板空腔，保走廊净高 2.50m」（原文：`git show 8abfbe3b:docs/decisions/13-mep-integration.md#L29`；该档案已于 2026-11-09 S3 退场）
 * ——「配套口径修正：c.mep_layer_below_drop_bottom 的检查范围收窄为吊顶承载层（强电/弱电/冷媒/冷凝水/送风/回风）；
 *   走地给排水分层（water_supply 0.18 / drainage 0.10）不参与"低于吊顶完成面"比较——地面管与吊顶完成面无可比性，
 *   原口径把 13 处地面管计入冲突、稀释真信号。该口径变化按契约修正通道登记（附本 DEC 全引 + 4 文件同步），不是消音。」
 *
 * 理由（不是消音）：给水/排水走地面垫层，标高 0.02–0.80m 与任何吊顶完成面（2.50/2.65）不存在可比性，
 * 把地面管计入"低于吊顶完成面"只会稀释真信号；地面管自身的坡度/正交/禁直插规则由
 * gravity_slope_geometry_mismatch / route_not_orthogonal 独立负责，不因本修正失去覆盖。
 *
 * 同步落点：`config/facts.yaml` 契约 `c.mep_layer_below_drop_bottom` 的 registered_conflicts / check 口径、
 * `docs/mep-construction-guidance.md` §0/§3.3/§6、`原量房台账（已于 S2-B 退场）` #41。
 */
const CEILING_CARRIED_LAYERS = new Set(['strong_power', 'weak_power', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust']);

/** (e) issue code → 分桶。未登记 code 一律按「交底前必须清」处理（数据/契约缺口，不是量房能消的近似）。 */
const ISSUE_CATEGORY: Record<string, MepLintCategory> = {
  // 本轮新规则 (a)(b)(c)(d)：交底前必须清
  gravity_slope_geometry_mismatch: 'must_fix_before_briefing',
  gravity_slope_below_design_target: 'must_fix_before_briefing',
  route_not_orthogonal: 'must_fix_before_briefing',
  penetration_door_clearance: 'must_fix_before_briefing',
  route_through_elevator_shaft: 'must_fix_before_briefing',
  // H：剪力墙体内、吊顶完成面以下的水平段 = 横槽；垫层带与吊顶空腔画法不在此规则内。
  wall_embedded_run: 'must_fix_before_briefing',
  // DEC-2026-10-17-R14：剪力墙并行与同族 shear_wall_penetration 同桶——message 本身就是
  // 「交底前复核套管/开槽策略」，墙面结构多为 inferred，量房实测后复判；诊断用例
  // （mep-hvac-lint.test.ts「long parallel runs beside a shear wall」）早已断言 warning 语义。
  shear_wall_parallel_route: 'survey_dependent',
  bay_sill_collision: 'must_fix_before_briefing',
  floor_band_method_mismatch: 'must_fix_before_briefing',
  gravity_method_elevation_mismatch: 'must_fix_before_briefing',
  endpoint_elevation_mismatch: 'must_fix_before_briefing',
  mep_endpoint_service_conflict: 'must_fix_before_briefing',
  route_furniture_collision: 'must_fix_before_briefing',
  point_in_duct_exclusion_zone: 'must_fix_before_briefing',
  endpoint_inaccessible: 'must_fix_before_briefing',
  route_endpoint_unusable: 'must_fix_before_briefing',
  route_overlap: 'must_fix_before_briefing',
  route_clearance_unverified: 'envelope_approximation',
  alteration_penetration_unresolved: 'must_fix_before_briefing',
  alteration_penetration_wall_unknown: 'must_fix_before_briefing',
  alteration_penetration_height_mismatch: 'survey_dependent',
  // (f) 2026-10-07 飞线依托检查：吊顶承载层路线的水平/斜向/垂直段全程无依托（吊顶空腔/贴墙/穿墙/垫层）= 悬空飞线，
  // 渲染得出、现场做不出；requirement/candidate 路线由 issue 处按实例改判 envelope_approximation。
  unsupported_span: 'must_fix_before_briefing',
  floor_branch_missing_floor_band: 'must_fix_before_briefing',
  // 量房后自然消或需复判
  ceiling_clearance_unverified: 'survey_dependent',
  route_insulation_unverified: 'survey_dependent',
  shear_wall_penetration: 'survey_dependent',
  beam_collision: 'survey_dependent',
  // 模型包络近似 / 非物理需求路线
  supply_return_overlap: 'envelope_approximation',
  reference_constraint_uncertain: 'envelope_approximation',
  suppressed_wall_crossing: 'must_fix_before_briefing',
  // DEC-2026-10-17-R18（业主裁定「不怕红,怕静默」）：声明通道（shared_trunk_with /
  // sill_crossings）一律显形降级为 warning,不做静默跳过——声明是否属实由量房逐条复核。
  route_overlap_declared_trunk: 'envelope_approximation',
  bay_sill_crossing_declared: 'envelope_approximation',
  nonphysical_route: 'envelope_approximation',
  // (g) DEC-2026-10-08-W02 端点绑定兜底：重合未绑现在就能改（交底前必须清）；
  //     给排水无锚点端点要量房人工判读（量房后复判）。
  endpoint_not_bound_to_point: 'must_fix_before_briefing',
  inline_endpoint_without_point_anchor: 'survey_dependent',
};
const DEFAULT_CATEGORY: MepLintCategory = 'must_fix_before_briefing';

/**
 * (g) DEC-2026-10-08-W02 端点绑定兜底：内联端点与已登记点位的"重合但未绑定"判定。
 * 0.02m = 坐标两位小数的舍入量级（0.01m）再留一倍余量：≤0.02m 只可能是"抄了点位坐标但写成了字面量"，
 * 不可能是两处独立布置（设备位之间不可能这么近）。>0.02m 的偏移视为有意的工艺差
 * （如 faucet_garden 龙头出水口 (10.85,1.5) vs 底盒位 (10.80,1.5) 的 0.05m），不报警。
 */
const ENDPOINT_BIND_TOLERANCE = 0.02;
// issue #98 第五阶段 S1（E4）：送/回风层纳入端点绑定兜底。今天命中数为 0 的「干净」是层不在
// 范围内的假象——5 条 inline `to:` 逐位抄写 hvac terminal 的 xyz（A §3.4 / B F1 两轨一致），
// terminal 一移 MEP 端点留原地、两个 validator 不抛、lint 109/241 不变（探针 P2）。
const ENDPOINT_BIND_LAYERS = new Set(['water_supply', 'drainage', 'strong_power', 'weak_power', 'supply_air', 'return_air', 'kitchen_exhaust']);
const PLUMBING_SUPPLY_TYPES = new Set(['faucet', 'toilet', 'shower', 'shower_inlet', 'washer', 'faucet_outdoor', 'water_supply']);
const PLUMBING_DRAIN_TYPES = new Set(['drain', 'drain_riser']);
/** Objects that can cover a plug or service point; ordinary movable furniture is handled by route collision, not assumed to block access. */
const FURNITURE_ENDPOINT_ACCESS_TYPES = new Set(['wall_cabinet_tall', 'washer', 'dryer', 'dishwasher', 'fridge', 'water_heater', 'robot_dock_gbath']);

/** 端点绑定兜底用的"同专业点位池"：给水只对给水类点位比、排水只对 drain/drain_riser 比，避免把龙头算成排水锚点。 */
function endpointBindPool(route: MepRoute, sources: MepEndpointSources): Array<{ id: string; x: number; z: number }> {
  // 送/回风层的同专业点位池 = hvac terminals（issue #98 S1，E4）：风管端点抄的是风口坐标，
  // 候选池必须是 hvac.yaml 的 terminal.position（唯一声明）。候选风口（condensate_drain_candidate）
  // 与装饰段同池参与距离比较无副作用——它们在设备带外/地面层，与吊顶内风管端点不会 ≤0.02m。
  if (route.layer === 'supply_air' || route.layer === 'return_air') {
    return sources.hvacTerminals.map((terminal) => ({ id: terminal.id, x: terminal.position.x, z: terminal.position.z }));
  }
  if (route.layer === 'kitchen_exhaust') {
    return sources.plumbing.filter((point) => point.type === 'duct').flatMap((point) => {
      const plan = pointPlan(point, sources);
      return plan ? [{ id: point.id, ...plan }] : [];
    });
  }
  const pool = route.layer === 'water_supply'
    ? sources.plumbing.filter((point) => PLUMBING_SUPPLY_TYPES.has(point.type))
    : route.layer === 'drainage'
      ? sources.plumbing.filter((point) => PLUMBING_DRAIN_TYPES.has(point.type))
      : sources.electrical;
  // 平面坐标走 shared/point-placement.ts 单一解算（issue #98 S1）：lint 与 DXF/3D/MEP 端点
  // 必须同源，不许直读声明 x/z 这个第二事实源。无墙上下文的调用方回落声明坐标（断言模式下相等）。
  return pool.flatMap((point) => {
    const plan = pointPlan(point, sources);
    return plan ? [{ id: point.id, ...plan }] : [];
  });
}

/** 点位解算结果（单一解算入口，见 endpointBindPool 注释）。 */
function pointPlacement(point: ElectricalPoint | PlumbingPoint, sources: MepEndpointSources) {
  const siblings = pointPlacementIndex([...sources.electrical, ...sources.plumbing]);
  return resolvePointPlacementInWalls(point, sources.pointWalls, sources.mountHosts, siblings).placement;
}
/** 点位平面坐标（单一解算入口，见 endpointBindPool 注释）。 */
function pointPlan(point: ElectricalPoint | PlumbingPoint, sources: MepEndpointSources): { x: number; z: number } | undefined {
  const placement = pointPlacement(point, sources);
  if (placement) return { x: placement.x, z: placement.z };
  return typeof point.x === 'number' && typeof point.z === 'number' ? { x: point.x, z: point.z } : undefined;
}
/** 只认真正沿墙解算的点位；绝对/挂载点位不得获得竖升穿柜豁免。 */
function wallPointPlacement(point: ElectricalPoint | PlumbingPoint, sources: MepEndpointSources): PointPlacementWall | undefined {
  const placement = pointPlacement(point, sources);
  return placement?.kind === 'wall' ? placement : undefined;
}
function categoryOf(code: string): MepLintCategory { return ISSUE_CATEGORY[code] ?? DEFAULT_CATEGORY; }
function emptyCategoryBuckets(): MepLintCategorySummary {
  return {
    must_fix_before_briefing: { count: 0, codes: [] },
    survey_dependent: { count: 0, codes: [] },
    envelope_approximation: { count: 0, codes: [] },
  };
}
function summarizeCategories(issues: MepLintIssue[]): MepLintCategorySummary {
  const buckets = emptyCategoryBuckets();
  // 按 (category, code) 分别累计：同一 code 可能落在不同桶（如 penetration_door_clearance 按过门头/门洞内拆到
  // survey_dependent 与 must_fix_before_briefing，见 (c) DEC-2026-10-06-R1），不能只按 code 合并到一个桶，
  // 否则该 code 全部划入首个出现的桶，导致桶 codes 之和 ≠ 桶 count（分桶自证断言失败）。
  const perCategoryCode = new Map<string, { category: MepLintCategory; code: string; count: number }>();
  for (const item of issues) {
    const category = item.category ?? categoryOf(item.code);
    buckets[category].count += 1;
    const key = `${category}::${item.code}`;
    const entry = perCategoryCode.get(key) ?? { category, code: item.code, count: 0 };
    entry.count += 1;
    perCategoryCode.set(key, entry);
  }
  for (const entry of perCategoryCode.values()) buckets[entry.category].codes.push({ code: entry.code, count: entry.count });
  for (const category of MEP_LINT_CATEGORIES) buckets[category].codes.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return buckets;
}

// ── (a)(b) 平面/竖向几何检查的共用阈值 ──
/** 设计坡度按最低值解释；1mm 只覆盖配置标高的毫米级数值取整，不代表施工允许偏差。 */
const GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M = 0.001;
/** 缺失坡度合同与楼板方法检查使用的最短整路线/平段长度；分段坡度按 1mm 标高数值精度独立判定。 */
const GRAVITY_MIN_RUN = 0.3;
/** (b) 斜线段阈值：Δx 与 Δz 同时超过 2cm 即算平面斜线（小于放线/取整公差）。 */
const ORTHOGONAL_TOLERANCE = 0.02;
/** 项目走线按正交折线表达；全部 MEP 专业检查平面斜线。 */
const ORTHOGONAL_LAYERS = new Set(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas']);
/** 非重力专业不能把平面位移和升降合并成一根 3D 斜线；重力水管的 y 坡度另由坡度规则负责。 */
const ORTHOGONAL_ELEVATION_LAYERS = new Set(['strong_power', 'weak_power', 'water_supply', 'refrigerant', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas']);
const ORTHOGONAL_STRICT_PLAN_LAYERS = new Set(['water_supply', 'drainage']);
const ORTHOGONAL_MIN_PLAN_RUN = 0.3;
const ORTHOGONAL_MIN_ELEVATION_PLAN_RUN = 0.12;
const ORTHOGONAL_MIN_ELEVATION_CHANGE = 0.05;
const ORTHOGONAL_LONG_DROP_PLAN_DRIFT = 0.12;
/** (c) 穿点与同墙门洞的最小净距。 */
const DOOR_CLEARANCE_MIN = 0.15;
/**
 * 保留手写 at 的锚定容差（issue #98 第五阶段 S3；验伪轮补 E 类）：不可派生的手写 at 必须
 * 与其几何签名重合——贴墙段穿越（C 形）/端点压墙线（D 形）锚定形态端点，未触墙意图点
 * （E 形）锚定「压墙线 + 与折线最近点正交对齐」两条硬约束（实测 4 条垂距=0、Δx/Δz=0）。
 * 路线改了、手写 at 没跟着改时在这里显形。取仓库断言期通用容差 0.005m（与点位/暖通断言
 * 同口径）；现网实测 7+1 条漂移 0.00e+0 / 8.88e-16，E 类 4 条锚定量全 0。
 */
const PENETRATION_ANCHOR_TOLERANCE = 0.005;
/** (d) 与剪力墙平行距离阈值 / 最小并行持续长度。 */
const SHEAR_PARALLEL_MAX_DISTANCE = 0.15;
const SHEAR_PARALLEL_MIN_RUN = 1.0;
/**
 * (f) 飞线依托检查阈值：
 *   - 贴墙距离 0.25m：与 penetration_point_mismatch 的 0.25m 同族容差——路由坐标两位小数（±0.1m 级包络近似）、
 *     墙线与墙完成面本身差半个墙厚，0.15m 会把 weak-study（0.20m）这类真实"贴墙敷管"刷成误报；
 *   - 垂直段按高度采样；只有楼板底/吊顶空腔、实体墙或垫层能提供依托，长段悬空下引/上引必须显形；
 *   - 垫层带 ≤0.35m：floor_branch_candidate 进垫层后的水平段、走地给排水分层（0.18/0.10）都靠它豁免；
 *   - 采样步长 0.1m：无依托连续长度按「首末无依托样本间距」取严格下界（两侧过渡半区间不计），
 *     0.3m 阈值与 GRAVITY_MIN_RUN 同族——端点就位 jog（≤0.3m）不报。
 */
const SUPPORT_HUG_DISTANCE = 0.25;
const SUPPORT_VERTICAL_PLANAR = 0.05;
export const SUPPORT_FLOOR_BAND_MAX = 0.35;
const SUPPORT_SAMPLE_STEP = 0.1;
const SUPPORT_MIN_UNSUPPORTED_RUN = 0.3;
// 显式支撑站的捕获半径（m）：与 0.1m 采样步长配套，站心两侧各覆盖半个采样步；
// 只打断连续无依托段，不把整条路线豁免。refrigerant pipe_stand 还须在 schema 声明减振+护套。
const SUPPORT_STATION_RADIUS_M = 0.05;
/**
 * (f) 首末段设备接线段依托（DEC-2026-10-07-F02 口径）：原顶 2.80 区的灯具/地插/外机接线段
 * 走楼板底抹灰层暗敷或设备自带路径（吸顶灯接线盒、灯轨槽、外机连接管），是标准工艺且有结构依托——
 * 这是依托模型补全（此前只认吊顶空腔/墙/垫层，漏了第四类真实依托「结构楼板底」），不是消音。
 * 三重硬约束防滥用：
 *   ① 只认**首段或末段**（接设备的一跨），中段大面积横移不得套用；
 *   ② 该段平面长 ≤2.0m（合理接线距离）；
 *   ③ 段两端 y 均值 ∈ [2.66,2.85]（原顶 2.80 − 灰层/管径 ≈2.68，容差到 2.66；上限防飞到楼板上方）；
 * 且 from/to 必须是点位 id（不是内联坐标）——设备接线段语义由端点绑定设备保证。
 * 不满足任一约束（超长、中段、y 不在暗敷带）照报 unsupported_span。
 */
const SUPPORT_FIXTURE_TAIL_MAX = 2.0;
const SUPPORT_SOFFIT_BAND_MIN = 2.66;
const SUPPORT_SOFFIT_BAND_MAX = 2.85;

/** DEC-2026-10-07-F02 permits only short, bound-device connections in the
 * original-soffit band to use a diagonal terminal jog. */
function isFixtureConnectionSegment(route: MepRoute, points: Point[], index: number): boolean {
  const planarOf = (segment: number): number => Math.hypot(points[segment].x - points[segment - 1].x, points[segment].z - points[segment - 1].z);
  let tailIndex = points.length - 1;
  if (tailIndex >= 2 && planarOf(tailIndex) <= 0.3) tailIndex -= 1;
  const atBoundDevice = (index === tailIndex && typeof route.to === 'string') || (index === 1 && typeof route.from === 'string');
  if (!atBoundDevice) return false;
  const a = points[index - 1], b = points[index];
  const meanY = ((a.y ?? 0) + (b.y ?? 0)) / 2;
  return planarOf(index) <= SUPPORT_FIXTURE_TAIL_MAX && meanY >= SUPPORT_SOFFIT_BAND_MIN && meanY <= SUPPORT_SOFFIT_BAND_MAX;
}

/**
 * 吊顶「完成面」标高——即从房间内看到的吊顶表面高度。
 *
 * 2026-10-04 A1：原实现直接读 `zone.height`，而 `config/model/envelope/ceiling.yaml` 的 23 条里
 * 6 条有 height 无 area（ac_indoor）、17 条有 area 无 height（drop/aluminum），
 * **交集为 0 → 那条吊顶净空规则对本项目永远不触发**（`if (!zone.area || zone.height === undefined) continue`）。
 * 本轮不动 config/model/envelope/ceiling.yaml（另有并行迭代在写该文件），改为按 CeilingZoneBuilder 的
 * 同一口径**反算**：`完成面 = 房间净高 − thickness`，其中房间净高取
 * `rooms.find(r => r.id === zone.room)?.height ?? 2.8`，与 SceneBuilder.addCeilingZones
 * 调 buildCeilingZone(zone, roomHeight) 完全一致（CeilingZoneBuilder 里
 * `topY = ceilingHeight − zone.thickness + SLAB_EPS`，板下表面即完成面）。
 *
 * 判定方向随之修正：
 *   - 实心吊顶：点位在 footprint 内且 y **低于**完成面 → 管路会穿出吊顶、暴露在室内 → 告警。
 *     （原实现的 `y > zoneHeight` 对实心区是反的：管路高于完成面说明它在吊顶空腔里，正是对的。）
 *   - ac_indoor：`zone.height` 是内机包络顶面，保持原语义 `y > height` → 撞内机/结构。
 */
export function ceilingSurfaceY(zone: CeilingZone, roomHeight = 2.8): number | undefined {
  if (SOLID_CEILING_TYPES.has(zone.type) && zone.thickness !== undefined && zone.thickness > 0) {
    // 2026-12-10：薄窗帘盒声明 bottom 后，完成面不再是 roomHeight − thickness；与算量/渲染
    // 同走 ceilingZoneBottomY 单一实现，未声明时行为完全不变。
    return ceilingZoneBottomY(zone, roomHeight);
  }
  return zone.height;
}

/** 实心吊顶为 true（其「高度」是完成面，点位不得低于它）；ac_indoor 为 false（其「高度」是包络顶，点位不得高于它）。 */
export function isSolidCeilingZone(zone: CeilingZone): boolean {
  return SOLID_CEILING_TYPES.has(zone.type) && zone.thickness !== undefined && zone.thickness > 0;
}

type CeilingCorner = 'nw' | 'ne' | 'se' | 'sw';
const CEILING_CORNERS: readonly CeilingCorner[] = ['nw', 'ne', 'se', 'sw'];
const MIRRORED_OPEN: Record<CeilingCorner, CeilingCorner> = { sw: 'nw', se: 'sw', ne: 'se', nw: 'ne' };
export type FootprintPoint = { x: number; z: number };

function footprintArcSamples(center: FootprintPoint, start: FootprintPoint, end: FootprintPoint): FootprintPoint[] {
  const radius = Math.hypot(start.x - center.x, start.z - center.z);
  if (radius <= 1e-9) return [];
  const a0 = Math.atan2(start.z - center.z, start.x - center.x);
  const a1 = Math.atan2(end.z - center.z, end.x - center.x);
  let delta = a1 - a0;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta <= -Math.PI) delta += Math.PI * 2;
  const steps = Math.max(4, Math.ceil(Math.abs(delta) / (Math.PI / 16)));
  const samples: FootprintPoint[] = [];
  for (let step = 1; step < steps; step += 1) {
    const angle = a0 + (delta * step) / steps;
    samples.push({ x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius });
  }
  return samples;
}

/** Same mixed rounded/concave rectangle outline used by CeilingZoneBuilder,
 * kept dependency-free so the lint follows the rendered footprint without
 * importing the Three.js renderer into server-side validation. */
export function ceilingFootprint(zone: CeilingZone): FootprintPoint[] | undefined {
  // 框实体 footprint = 带体环面（外矩形 − 轮廓开口），开口内不是吊顶带；
  // 台阶 ledge 不进 footprint（无封闭空腔，与 edge_ledge 同语义）。
  if (zone.frame) {
    try {
      return ceilingFrameFootprint(zone.frame);
    } catch {
      return undefined;
    }
  }
  if (!zone.area) return undefined;
  const [rawX1, rawZ1, rawX2, rawZ2] = zone.area;
  const x1 = Math.min(rawX1, rawX2), x2 = Math.max(rawX1, rawX2);
  const z1 = Math.min(rawZ1, rawZ2), z2 = Math.max(rawZ1, rawZ2);
  const width = x2 - x1, depth = z2 - z1;
  if (!(width > 0) || !(depth > 0)) return undefined;
  if (zone.wave_edge !== undefined) {
    return isValidCeilingWave(zone.wave_edge, width, depth) ? ceilingWaveOutline(x1, z1, x2, z2, zone.wave_edge) : undefined;
  }
  const radii = { nw: 0, ne: 0, se: 0, sw: 0 } as Record<CeilingCorner, number>;
  const fillets = { nw: 0, ne: 0, se: 0, sw: 0 } as Record<CeilingCorner, number>;
  const max = Math.min(width, depth) / 2;
  for (const corner of CEILING_CORNERS) {
    const round = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
    const fillet = zone.concave_fillets?.[corner] ?? 0;
    // 凹弧只吃一条邻边（默认出边/镜像入边），窄 ledge 条 40mm 宽挂 R160 合法，上限为长边+方向性边预算。
    if (!Number.isFinite(round) || !Number.isFinite(fillet) || round < 0 || fillet < 0 || round > max || fillet > Math.max(width, depth) || (round > 0 && fillet > 0)) return undefined;
    radii[corner] = round;
    fillets[corner] = fillet;
  }
  for (const [corner, open] of Object.entries(zone.concave_fillets_open ?? {}) as Array<[CeilingCorner, CeilingCorner]>) {
    if (!CEILING_CORNERS.includes(corner) || fillets[corner] <= 0 || open !== MIRRORED_OPEN[corner]) return undefined;
  }
  const filletOn = (key: CeilingCorner, edge: 'in' | 'out'): number => {
    if (fillets[key] <= 0) return radii[key];
    const mirrored = Boolean(zone.concave_fillets_open?.[key]);
    return (edge === 'in') === mirrored ? fillets[key] : 0;
  };
  const edgeBudgets: Array<[number, number]> = [
    [filletOn('sw', 'out') + filletOn('se', 'in'), width],
    [filletOn('se', 'out') + filletOn('ne', 'in'), depth],
    [filletOn('ne', 'out') + filletOn('nw', 'in'), width],
    [filletOn('nw', 'out') + filletOn('sw', 'in'), depth],
  ];
  for (const [used, length] of edgeBudgets) {
    if (used > length + 1e-9) return undefined;
  }
  const events: Array<{ key: CeilingCorner; point: FootprintPoint; dirIn: FootprintPoint; dirOut: FootprintPoint }> = [
    { key: 'sw', point: { x: x1, z: z2 }, dirIn: { x: 0, z: 1 }, dirOut: { x: 1, z: 0 } },
    { key: 'se', point: { x: x2, z: z2 }, dirIn: { x: 1, z: 0 }, dirOut: { x: 0, z: -1 } },
    { key: 'ne', point: { x: x2, z: z1 }, dirIn: { x: 0, z: -1 }, dirOut: { x: -1, z: 0 } },
    { key: 'nw', point: { x: x1, z: z1 }, dirIn: { x: -1, z: 0 }, dirOut: { x: 0, z: 1 } },
  ];
  const distance = (a: FootprintPoint, b: FootprintPoint) => Math.hypot(a.x - b.x, a.z - b.z);
  const outline: FootprintPoint[] = [];
  for (const event of events) {
    const { point, dirIn, dirOut } = event;
    const fillet = fillets[event.key], round = radii[event.key];
    let entry: FootprintPoint, exit: FootprintPoint;
    let arc: { center: FootprintPoint; start: FootprintPoint; end: FootprintPoint } | undefined;
    if (fillet > 0) {
      const sign = zone.concave_fillets_open?.[event.key] ? -1 : 1;
      const tangent = tangentArc(
        point,
        { x: point.x + sign * dirIn.x * fillet, z: point.z + sign * dirIn.z * fillet },
        { x: point.x + sign * dirOut.x * fillet, z: point.z + sign * dirOut.z * fillet },
        fillet,
      );
      if (!tangent) return undefined;
      entry = tangent.start;
      exit = tangent.end;
      arc = { center: tangent.center, start: entry, end: exit };
    } else if (round > 0) {
      entry = { x: point.x - dirIn.x * round, z: point.z - dirIn.z * round };
      exit = { x: point.x + dirOut.x * round, z: point.z + dirOut.z * round };
      arc = { center: point, start: entry, end: exit };
    } else {
      entry = point; exit = point;
    }
    if (outline.length === 0 || distance(outline[outline.length - 1], entry) > 1e-9) outline.push(entry);
    if (arc) outline.push(...footprintArcSamples(arc.center, arc.start, arc.end));
    if (!arc || distance(entry, exit) > 1e-9) outline.push(exit);
  }
  return outline.length >= 3 ? outline : undefined;
}

/** Resolved room outline: non-rectangular rooms carry points; rectangular rooms carry their bounds. */
function roomFootprint(room: ResolvedLayout['rooms'][number]): FootprintPoint[] | undefined {
  if (room.points && room.points.length >= 3) return room.points.map(({ x, z }) => ({ x, z }));
  if (!(room.width > 0) || !(room.depth > 0)) return undefined;
  const x1 = room.x - room.width / 2, x2 = room.x + room.width / 2;
  const z1 = room.z - room.depth / 2, z2 = room.z + room.depth / 2;
  return [{ x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 }];
}

function pointOnSegment(point: FootprintPoint, a: FootprintPoint, b: FootprintPoint): boolean {
  const cross = (b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x);
  if (Math.abs(cross) > 1e-8) return false;
  return point.x >= Math.min(a.x, b.x) - 1e-8 && point.x <= Math.max(a.x, b.x) + 1e-8
    && point.z >= Math.min(a.z, b.z) - 1e-8 && point.z <= Math.max(a.z, b.z) + 1e-8;
}

export function pointInFootprint(point: FootprintPoint, outline: FootprintPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j];
    if (pointOnSegment(point, a, b)) return true;
    if ((a.z > point.z) !== (b.z > point.z) && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function routeTouchesFootprint(a: FootprintPoint, b: FootprintPoint, outline: FootprintPoint[]): boolean {
  if (pointInFootprint(a, outline) || pointInFootprint(b, outline)) return true;
  for (let i = 0; i < outline.length; i += 1) {
    const c = outline[i], d = outline[(i + 1) % outline.length];
    if (segmentsCross(a, b, c, d) || pointOnSegment(a, c, d) || pointOnSegment(b, c, d)) return true;
  }
  return false;
}

type Point = { x: number; y?: number; z: number };
type Box = { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };

/** Strict interior check for solid-volume intersections. Edge-only contact
 * and routes following the bay sill boundary are not treated as penetration. */
function pointStrictlyInsideFootprint(point: FootprintPoint, outline: FootprintPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j];
    if (pointOnSegment(point, a, b)) return false;
    if ((a.z > point.z) !== (b.z > point.z) && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Find route-parameter intervals whose plan projection is strictly inside a
 * polygon. This catches segments that enter and leave between route vertices. */
function segmentInteriorIntervals(a: FootprintPoint, b: FootprintPoint, outline: FootprintPoint[]): Array<[number, number]> {
  const dx = b.x - a.x, dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-16) return pointStrictlyInsideFootprint(a, outline) ? [[0, 1]] : [];
  const cross2 = (x1: number, z1: number, x2: number, z2: number): number => x1 * z2 - z1 * x2;
  const cuts = [0, 1];
  const epsilon = 1e-9;
  for (let i = 0; i < outline.length; i += 1) {
    const c = outline[i], d = outline[(i + 1) % outline.length];
    const ex = d.x - c.x, ez = d.z - c.z;
    const qx = c.x - a.x, qz = c.z - a.z;
    const denominator = cross2(dx, dz, ex, ez);
    if (Math.abs(denominator) < epsilon) {
      if (Math.abs(cross2(qx, qz, dx, dz)) >= epsilon) continue;
      // Split collinear overlaps at their endpoints. The strict midpoint test
      // below excludes the boundary interval itself but retains an adjoining
      // interval that enters the polygon interior.
      for (const point of [c, d]) {
        const t = ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared;
        if (t >= -epsilon && t <= 1 + epsilon) cuts.push(Math.max(0, Math.min(1, t)));
      }
      continue;
    }
    const t = cross2(qx, qz, ex, ez) / denominator;
    const u = cross2(qx, qz, dx, dz) / denominator;
    if (t >= -epsilon && t <= 1 + epsilon && u >= -epsilon && u <= 1 + epsilon) cuts.push(Math.max(0, Math.min(1, t)));
  }
  cuts.sort((left, right) => left - right);
  const unique = cuts.filter((value, index) => index === 0 || Math.abs(value - cuts[index - 1]) > epsilon);
  const intervals: Array<[number, number]> = [];
  for (let i = 1; i < unique.length; i += 1) {
    const low = unique[i - 1], high = unique[i];
    if (high - low <= epsilon) continue;
    const mid = (low + high) / 2;
    if (pointStrictlyInsideFootprint({ x: a.x + dx * mid, z: a.z + dz * mid }, outline)) intervals.push([low, high]);
  }
  return intervals;
}

function segmentEntersBaySillVolume(a: Point, b: Point, fallbackY: number, sill: MepBaySillCollisionVolume): boolean {
  if (sill.outline.length < 3 || !(sill.height > 0)) return false;
  const ay = a.y ?? fallbackY, by = b.y ?? fallbackY;
  const top = sill.sill + sill.height;
  const dy = by - ay;
  const epsilon = 1e-8;
  let vertical: [number, number];
  if (Math.abs(dy) < epsilon) {
    if (ay <= sill.sill + epsilon || ay >= top - epsilon) return false;
    vertical = [0, 1];
  } else {
    const t0 = (sill.sill - ay) / dy;
    const t1 = (top - ay) / dy;
    const low = Math.max(0, Math.min(t0, t1));
    const high = Math.min(1, Math.max(t0, t1));
    if (high - low <= epsilon) return false;
    vertical = [low, high];
  }
  const planIntervals = segmentInteriorIntervals(a, b, sill.outline);
  return planIntervals.some(([low, high]) => Math.min(high, vertical[1]) - Math.max(low, vertical[0]) > epsilon);
}

function issue(level: MepLintLevel, code: string, message: string, routeId?: string, relatedRouteId?: string): MepLintIssue {
  return { level, code, message, ...(routeId ? { routeId } : {}), ...(relatedRouteId ? { relatedRouteId } : {}) };
}
function add(result: MepLintResult, item: MepLintIssue): void {
  // must_fix_before_briefing 是阻断级规则，不再只作为报表分桶：该桶所有 finding 均必须进入 errors，
  // 否则 verify:mep 会以 0 错误通过，和「交底前必须清」的契约矛盾。survey / envelope 继续保持 warning。
  const category = item.category ?? categoryOf(item.code);
  const level = category === 'must_fix_before_briefing' ? 'error' : item.level;
  result[level === 'error' ? 'errors' : 'warnings'].push({ ...item, level, category });
}
function pointEqual(a: Point, b: Point): boolean { return a.x === b.x && a.z === b.z; }
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const ab1 = cross(a, b, c), ab2 = cross(a, b, d), cd1 = cross(c, d, a), cd2 = cross(c, d, b);
  return ((ab1 > 0 && ab2 < 0) || (ab1 < 0 && ab2 > 0)) && ((cd1 > 0 && cd2 < 0) || (cd1 < 0 && cd2 > 0));
}
function routeBox(route: MepRoute, points: Point[]): Box | undefined {
  if (!points.length) return undefined;
  const heights = points.map((p) => p.y).filter((y): y is number => typeof y === 'number');
  if (heights.length !== points.length) return undefined;
  const isRectangular = route.width !== undefined || route.depth !== undefined || route.height !== undefined || route.method === 'rectangular';
  const insulation = route.insulation_thickness ?? 0;
  const halfX = (isRectangular ? (route.width ?? 0) / 2 : (route.diameter ?? 0) / 2) + insulation;
  const halfZ = (isRectangular ? (route.depth ?? 0) / 2 : (route.diameter ?? 0) / 2) + insulation;
  const halfY = (isRectangular ? (route.height ?? 0) / 2 : (route.diameter ?? 0) / 2) + insulation;
  if (halfX <= 0 || halfZ <= 0 || halfY <= 0) return undefined;
  return {
    minX: Math.min(...points.map((p) => p.x)) - halfX,
    maxX: Math.max(...points.map((p) => p.x)) + halfX,
    minY: Math.min(...heights) - halfY,
    maxY: Math.max(...heights) + halfY,
    minZ: Math.min(...points.map((p) => p.z)) - halfZ,
    maxZ: Math.max(...points.map((p) => p.z)) + halfZ,
  };
}

function airRouteBox(route: MepRoute, points: Point[]): { box?: Box; heightConfirmed: boolean } {
  if (!points.length || route.width === undefined || route.depth === undefined) return { heightConfirmed: false };
  const heights = points.map((p) => p.y).filter((y): y is number => typeof y === 'number');
  if (heights.length !== points.length) return { heightConfirmed: false };
  // Existing air-route data has no height. depth is only a provisional vertical
  // proxy here; it can produce a warning, but never supports a confirmed error.
  const halfX = route.width / 2;
  const halfZ = route.depth / 2;
  const halfY = (route.height ?? route.depth) / 2;
  return {
    heightConfirmed: route.height !== undefined,
    box: {
      minX: Math.min(...points.map((p) => p.x)) - halfX,
      maxX: Math.max(...points.map((p) => p.x)) + halfX,
      minY: Math.min(...heights) - halfY,
      maxY: Math.max(...heights) + halfY,
      minZ: Math.min(...points.map((p) => p.z)) - halfZ,
      maxZ: Math.max(...points.map((p) => p.z)) + halfZ,
    },
  };
}
function isPhysicalBoxRoute(route: MepRoute, points: Point[]): boolean {
  return isMepPhysicalRoute(route, points);
}
function boxesOverlap(a: Box, b: Box): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY && a.minZ < b.maxZ && a.maxZ > b.minZ;
}
function segmentBoxInterval(a: Point, b: Point, box: Box, padding = 0): [number, number] | undefined {
  let low = 0, high = 1;
  const axes: Array<[number, number, number, number]> = [
    [a.x, b.x - a.x, box.minX - padding, box.maxX + padding],
    [a.y ?? 0, (b.y ?? 0) - (a.y ?? 0), box.minY - padding, box.maxY + padding],
    [a.z, b.z - a.z, box.minZ - padding, box.maxZ + padding],
  ];
  for (const [origin, delta, min, max] of axes) {
    if (Math.abs(delta) < 1e-12) {
      if (origin <= min || origin >= max) return undefined;
      continue;
    }
    const t0 = (min - origin) / delta, t1 = (max - origin) / delta;
    low = Math.max(low, Math.min(t0, t1));
    high = Math.min(high, Math.max(t0, t1));
    if (low > high) return undefined;
  }
  return high - low > 1e-8 ? [low, high] : undefined;
}
function routeEnvelopeRadius(route: MepRoute): number {
  if (route.diameter !== undefined) return route.diameter / 2 + (route.insulation_thickness ?? 0);
  if (route.width !== undefined || route.depth !== undefined || route.height !== undefined) {
    return Math.max((route.width ?? 0) / 2, (route.depth ?? 0) / 2, (route.height ?? route.depth ?? 0) / 2) + (route.insulation_thickness ?? 0);
  }
  return 0.01 + (route.insulation_thickness ?? 0);
}
function routeIsRectangular(route: MepRoute): boolean {
  return route.diameter === undefined && (route.width !== undefined || route.depth !== undefined || route.height !== undefined || route.method === 'rectangular');
}
/** Physical half extents used by route collision and finish-plane checks, including declared insulation. */
export function routeHalfExtents(route: MepRoute): { x: number; y: number; z: number } {
  if (route.diameter !== undefined) {
    const radius = route.diameter / 2 + (route.insulation_thickness ?? 0);
    return { x: radius, y: radius, z: radius };
  }
  const fallback = routeEnvelopeRadius(route);
  const insulation = route.insulation_thickness ?? 0;
  return {
    x: route.width !== undefined ? route.width / 2 + insulation : fallback,
    y: route.height !== undefined ? route.height / 2 + insulation : route.depth !== undefined ? route.depth / 2 + insulation : fallback,
    z: route.depth !== undefined ? route.depth / 2 + insulation : fallback,
  };
}
function routeSegmentEnvelope(route: MepRoute, a: Point, b: Point): Box {
  const half = routeHalfExtents(route);
  return {
    minX: Math.min(a.x, b.x) - half.x, maxX: Math.max(a.x, b.x) + half.x,
    minY: Math.min(a.y ?? 0, b.y ?? 0) - half.y, maxY: Math.max(a.y ?? 0, b.y ?? 0) + half.y,
    minZ: Math.min(a.z, b.z) - half.z, maxZ: Math.max(a.z, b.z) + half.z,
  };
}
function boxClearance(a: Box, b: Box): number {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  const dz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ);
  return Math.hypot(dx, dy, dz);
}
function pointBoxDistance(point: Point, box: Box): number {
  const dx = Math.max(box.minX - point.x, 0, point.x - box.maxX);
  const dy = Math.max(box.minY - (point.y ?? 0), 0, (point.y ?? 0) - box.maxY);
  const dz = Math.max(box.minZ - point.z, 0, point.z - box.maxZ);
  return Math.hypot(dx, dy, dz);
}
function segmentEnvelopeRelation(aRoute: MepRoute, a0: Point, a1: Point, bRoute: MepRoute, b0: Point, b1: Point): { overlap: boolean; clearance: number; approximate: boolean } {
  const aBox = routeSegmentEnvelope(aRoute, a0, a1), bBox = routeSegmentEnvelope(bRoute, b0, b1);
  const centerline = closestSegmentDistance3d(a0, a1, b0, b1).distance;
  const aRect = routeIsRectangular(aRoute), bRect = routeIsRectangular(bRoute);
  const aAirHeightKnown = !['supply_air', 'return_air'].includes(aRoute.layer) || aRoute.height !== undefined;
  const bAirHeightKnown = !['supply_air', 'return_air'].includes(bRoute.layer) || bRoute.height !== undefined;
  const axisAligned = (a: Point, b: Point) => [Math.abs(a.x - b.x), Math.abs((a.y ?? 0) - (b.y ?? 0)), Math.abs(a.z - b.z)].filter((delta) => delta > 0.02).length <= 1;
  const approximate = !aAirHeightKnown || !bAirHeightKnown
    || aRect !== bRect
    || (aRect && !axisAligned(a0, a1)) || (bRect && !axisAligned(b0, b1))
    || (aRect && aRoute.height === undefined) || (bRect && bRoute.height === undefined);
  if (!aRect && !bRect) {
    const radiusSum = routeEnvelopeRadius(aRoute) + routeEnvelopeRadius(bRoute);
    const clearance = Math.max(0, centerline - radiusSum);
    return { overlap: centerline < radiusSum - 1e-8, clearance, approximate };
  }
  const overlaps = boxesOverlap(aBox, bBox);
  return { overlap: overlaps, clearance: boxClearance(aBox, bBox), approximate };
}
function closestSegmentDistance3d(a0: Point, a1: Point, b0: Point, b1: Point): { distance: number; s: number; t: number } {
  const av = [a1.x - a0.x, (a1.y ?? 0) - (a0.y ?? 0), a1.z - a0.z];
  const bv = [b1.x - b0.x, (b1.y ?? 0) - (b0.y ?? 0), b1.z - b0.z];
  const w = [a0.x - b0.x, (a0.y ?? 0) - (b0.y ?? 0), a0.z - b0.z];
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const aa = dot(av, av), bb = dot(av, bv), cc = dot(bv, bv), dd = dot(av, w), ee = dot(bv, w);
  const denom = aa * cc - bb * bb;
  let sN = denom, sD = denom, tN = denom, tD = denom;
  if (aa < 1e-12 && cc < 1e-12) return { distance: Math.hypot(...w), s: 0, t: 0 };
  if (aa < 1e-12) {
    const t = Math.max(0, Math.min(1, -ee / cc));
    return { distance: Math.hypot(w[0] - t * bv[0], w[1] - t * bv[1], w[2] - t * bv[2]), s: 0, t };
  }
  if (cc < 1e-12) {
    const s = Math.max(0, Math.min(1, -dd / aa));
    return { distance: Math.hypot(w[0] + s * av[0], w[1] + s * av[1], w[2] + s * av[2]), s, t: 0 };
  }
  if (denom < 1e-12) {
    sN = 0; sD = 1; tN = ee; tD = cc;
  } else {
    sN = bb * ee - cc * dd;
    tN = aa * ee - bb * dd;
    if (sN < 0) { sN = 0; tN = ee; tD = cc; }
    else if (sN > sD) { sN = sD; tN = ee + bb; tD = cc; }
  }
  if (tN < 0) {
    tN = 0;
    if (-dd < 0) sN = 0;
    else if (-dd > aa) sN = sD;
    else { sN = -dd; sD = aa; }
  } else if (tN > tD) {
    tN = tD;
    if (-dd + bb < 0) sN = 0;
    else if (-dd + bb > aa) sN = sD;
    else { sN = -dd + bb; sD = aa; }
  }
  const s = Math.abs(sN) < 1e-12 ? 0 : sN / sD;
  const t = Math.abs(tN) < 1e-12 ? 0 : tN / tD;
  const delta = [w[0] + s * av[0] - t * bv[0], w[1] + s * av[1] - t * bv[1], w[2] + s * av[2] - t * bv[2]];
  return { distance: Math.hypot(...delta), s, t };
}
function distanceAlongRouteFromEndpoint(points: Point[], segmentIndex: number, fraction: number, endpointIndex: 0 | 1): number {
  const lengths = points.slice(1).map((point, index) => Math.hypot(
    point.x - points[index].x,
    (point.y ?? 0) - (points[index].y ?? 0),
    point.z - points[index].z,
  ));
  const before = lengths.slice(0, segmentIndex - 1).reduce((sum, length) => sum + length, 0);
  const position = before + lengths[segmentIndex - 1] * fraction;
  return endpointIndex === 0 ? position : lengths.reduce((sum, length) => sum + length, 0) - position;
}
function closestPointOnSegment3d(point: Point, a: Point, b: Point): { point: Point; fraction: number } {
  const ax = a.x, ay = a.y ?? 0, az = a.z;
  const dx = b.x - ax, dy = (b.y ?? 0) - ay, dz = b.z - az;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  const fraction = lengthSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((point.x - ax) * dx + ((point.y ?? 0) - ay) * dy + (point.z - az) * dz) / lengthSq));
  return { point: { x: ax + fraction * dx, y: ay + fraction * dy, z: az + fraction * dz }, fraction };
}
function pointDistance3d(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, (a.y ?? 0) - (b.y ?? 0), a.z - b.z);
}
function routeEndpointAtJunction(route: MepRoute, junctionId: string): 0 | 1 | undefined {
  if (route.from === junctionId) return 0;
  if (route.to === junctionId) return 1;
  return undefined;
}
function explicitJunctionConnection(config: MepCoordination, a: MepRoute, b: MepRoute): { junction: MepCoordination['junctions'][number]; aEndpoint: 0 | 1; bEndpoint: 0 | 1 } | undefined {
  for (const junction of config.junctions) {
    const aConnected = junction.inlet_routes.includes(a.id) || junction.outlet_route === a.id;
    const bConnected = junction.inlet_routes.includes(b.id) || junction.outlet_route === b.id;
    if (!aConnected || !bConnected) continue;
    const aEndpoint = routeEndpointAtJunction(a, junction.id);
    const bEndpoint = routeEndpointAtJunction(b, junction.id);
    if (aEndpoint !== undefined && bEndpoint !== undefined) return { junction, aEndpoint, bEndpoint };
  }
  return undefined;
}
/** True only when every overlapping centerline sample for this segment pair stays in the declared fitting envelope. */
function overlapConfinedToJunction(
  aRoute: MepRoute, a0: Point, a1: Point,
  bRoute: MepRoute, b0: Point, b1: Point,
  junction: MepCoordination['junctions'][number],
): boolean {
  const collisionRadius = routeEnvelopeRadius(aRoute) + routeEnvelopeRadius(bRoute);
  const insideFitting = (a: Point, b: Point): boolean =>
    pointDistance3d(a, junction.position) <= junction.fitting_overlap_m + 1e-8
    && pointDistance3d(b, junction.position) <= junction.fitting_overlap_m + 1e-8;
  let foundOverlap = false;
  const inspect = (start: Point, end: Point, otherStart: Point, otherEnd: Point): boolean => {
    const length = Math.hypot(end.x - start.x, (end.y ?? 0) - (start.y ?? 0), end.z - start.z);
    const steps = Math.max(1, Math.ceil(length / 0.01));
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const sample = {
        x: start.x + (end.x - start.x) * t,
        y: (start.y ?? 0) + ((end.y ?? 0) - (start.y ?? 0)) * t,
        z: start.z + (end.z - start.z) * t,
      };
      const nearest = closestPointOnSegment3d(sample, otherStart, otherEnd).point;
      if (pointDistance3d(sample, nearest) > collisionRadius + 1e-8) continue;
      foundOverlap = true;
      if (!insideFitting(sample, nearest)) return false;
    }
    return true;
  };
  return inspect(a0, a1, b0, b1) && inspect(b0, b1, a0, a1) && foundOverlap;
}
function sourceIds(sources: MepEndpointSources): Set<string> {
  return new Set([...sources.electrical, ...sources.plumbing, ...sources.ceiling, ...sources.hvacAnchors, ...sources.hvacTerminals, ...sources.outdoor].map((x) => x.id));
}
function routeHasEndpoint(route: MepRoute, id: string): boolean { return route.from === id || route.to === id; }
function indoorAnchors(sources: MepEndpointSources): HvacAnchor[] { return sources.hvacAnchors.filter((a) => a.id.startsWith('indoor_')); }
function hvacPowerEndpointEquivalents(sources: MepEndpointSources): Map<string, string> {
  return new Map(
    sources.hvacAnchors
      .filter((anchor) => anchor.id.startsWith('power_') && anchor.ref?.source === 'electrical')
      .map((anchor) => [anchor.id, anchor.ref!.id]),
  );
}
type WallGeometry = { x1: number; z1: number; x2: number; z2: number; segments?: Array<ResolvedWallSegment> };

/** Resolve rounded walls to their generated arc chords. The x1/z1→x2/z2
 * chord is only a compatibility fallback for legacy callers that construct a
 * ResolvedWall without `segments`; using it for an arc creates false wall
 * crossings through the empty corner wedge. */
function wallSegments(wall: WallGeometry): Array<ResolvedWallSegment> {
  if (wall.segments && wall.segments.length > 0) return wall.segments;
  return [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, kind: 'line' }];
}

/** 点是否压在墙弦（线段）上：共线且投影落在段范围内。issue #98 第五阶段 S3 抽出共用。 */
function pointOnChord(point: Point, wallStart: Point, wallEnd: Point): boolean {
  const wallVector = { x: wallEnd.x - wallStart.x, z: wallEnd.z - wallStart.z };
  const side = wallVector.x * (point.z - wallStart.z) - wallVector.z * (point.x - wallStart.x);
  return Math.abs(side) <= 1e-9
    && point.x >= Math.min(wallStart.x, wallEnd.x) - 1e-9
    && point.x <= Math.max(wallStart.x, wallEnd.x) + 1e-9
    && point.z >= Math.min(wallStart.z, wallEnd.z) - 1e-9
    && point.z <= Math.max(wallStart.z, wallEnd.z) + 1e-9;
}
/**
 * strict/vertex 交点收集器（issue #98 第五阶段 S3：穿墙点派生的唯一算法口径）。
 * 遍历序与既有 wallCrosses/routeWallIntersection 完全一致：墙弦序 × 折线段序，
 * 每根弦先 strict 后顶点——first-hit 语义因此不变。顶点情形：折线顶点压墙线
 * 且前后段在弦异侧（`segmentsCross` 严格异侧判不出「恰好压线穿过」）。
 */
function wallStrictVertexCrossings(points: Point[], wall: WallGeometry): Array<{ point: { x: number; z: number }; vertex: boolean }> {
  const crossings: Array<{ point: { x: number; z: number }; vertex: boolean }> = [];
  for (const segment of wallSegments(wall)) {
    const wallStart = { x: segment.x1, z: segment.z1 };
    const wallEnd = { x: segment.x2, z: segment.z2 };
    for (let i = 1; i < points.length; i += 1) {
      if (segmentsCross(points[i - 1], points[i], wallStart, wallEnd)) {
        const hit = segmentIntersection(points[i - 1], points[i], wallStart, wallEnd);
        if (hit) crossings.push({ point: hit, vertex: false });
      }
    }
    for (let i = 1; i < points.length - 1; i += 1) {
      if (pointOnChord(points[i], wallStart, wallEnd)
        && sideOfChord(points[i - 1], wallStart, wallEnd) * sideOfChord(points[i + 1], wallStart, wallEnd) < 0) {
        crossings.push({ point: { x: points[i].x, z: points[i].z }, vertex: true });
      }
    }
  }
  return crossings;
}
function sideOfChord(point: Point, wallStart: Point, wallEnd: Point): number {
  return (wallEnd.x - wallStart.x) * (point.z - wallStart.z) - (wallEnd.z - wallStart.z) * (point.x - wallStart.x);
}
function routeTouchesWall(points: Point[], wall: WallGeometry, clearance: number): boolean {
  for (const chord of wallSegments(wall)) {
    const wallStart = { x: chord.x1, z: chord.z1 }, wallEnd = { x: chord.x2, z: chord.z2 };
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1], b = points[index];
      if (segmentsCross(a, b, wallStart, wallEnd)) return true;
      const distance = Math.min(
        pointSegmentDistance(a, chord), pointSegmentDistance(b, chord),
        pointSegmentDistance(wallStart, { x1: a.x, z1: a.z, x2: b.x, z2: b.z }),
        pointSegmentDistance(wallEnd, { x1: a.x, z1: a.z, x2: b.x, z2: b.z }),
      );
      if (distance <= clearance + 1e-8) return true;
    }
  }
  return false;
}
function penetrationPointOnRoute(point: Point, points: Point[], wall: WallGeometry): boolean {
  const routeDistance = points.length === 1
    ? Math.hypot(point.x - points[0].x, point.z - points[0].z)
    : Math.min(...points.slice(1).map((current, index) => pointSegmentDistance(point, {
      x1: points[index].x, z1: points[index].z, x2: current.x, z2: current.z,
    })));
  return routeDistance <= 0.25 && wallSegments(wall).some((segment) => pointSegmentDistance(point, segment) <= 0.25);
}
/** 折线上距 point 最近的点（含端点；供 E 类意图点正交对齐锚定用）。 */
function nearestPointOnPolyline(point: Point, points: Point[]): { x: number; z: number } {
  let best = { x: points[0]!.x, z: points[0]!.z, d: Number.POSITIVE_INFINITY };
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!, b = points[index]!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared < 1e-12 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
    const qx = a.x + t * dx, qz = a.z + t * dz;
    const d = Math.hypot(point.x - qx, point.z - qz);
    if (d < best.d) best = { x: qx, z: qz, d };
  }
  return { x: best.x, z: best.z };
}
/**
 * E 类（折线未触墙）意图点 at 的锚定校验（issue #98 第五阶段 S3 验伪轮补）：
 * 不可派生的形态里几何能提供的两条硬约束——
 *   ① at 压在墙线上（垂距 ≤ PENETRATION_ANCHOR_TOLERANCE）：意图点是「未来穿墙段的墙面点」，
 *      漂离墙线即失去意图语义；
 *   ② at 与折线最近点曼哈顿正交对齐（Δx 或 Δz ≤ 容差）：穿墙段与墙正交是全仓走线铁律，
 *      意图点斜对角偏离延伸线即与路线几何脱钩。
 * 实测 4 条 E 类现状两条锚定量全 0（垂距 0.00e+0、Δ 单分量 0）。沿墙线且保持正交的滑动
 * 没有第二事实可对照（孔位沿墙的最终位置是量房日的设计自由度，D 轨 §6.1-E「不可派生」的
 * 定义），不为它发明锚——出 0.25m 邻近圈由 orphaned 兜底。
 * 返回诊断描述（问题成立）或 undefined（锚定成立）。
 */
function intentAnchorDiagnostic(at: { x: number; z: number }, points: Point[], wall: WallGeometry): string | undefined {
  const perpendicular = perpendicularDistance(at, wall);
  if (perpendicular > PENETRATION_ANCHOR_TOLERANCE) {
    return `is ${perpendicular.toFixed(3)}m off the wall line; an un-crossed penetration intent must sit on the wall it will eventually penetrate`;
  }
  const nearest = nearestPointOnPolyline(at, points);
  const dx = Math.abs(nearest.x - at.x);
  const dz = Math.abs(nearest.z - at.z);
  if (dx > PENETRATION_ANCHOR_TOLERANCE && dz > PENETRATION_ANCHOR_TOLERANCE) {
    return `is diagonally offset ${Math.min(dx, dz).toFixed(3)}m×${Math.max(dx, dz).toFixed(3)}m from the nearest route point (${nearest.x.toFixed(3)},${nearest.z.toFixed(3)}); the intent must align orthogonally (Δx=0 or Δz=0) with the future wall crossing`;
  }
  return undefined;
}
function segmentIntersection(a: Point, b: Point, c: Point, d: Point): { x: number; z: number } | undefined {
  const d1x = b.x - a.x, d1z = b.z - a.z, d2x = d.x - c.x, d2z = d.z - c.z;
  const denom = d1x * d2z - d1z * d2x;
  if (Math.abs(denom) < 1e-12) return undefined;
  const t = ((c.x - a.x) * d2z - (c.z - a.z) * d2x) / denom;
  return { x: a.x + t * d1x, z: a.z + t * d1z };
}
function routeWallIntersection(points: Point[], wall: WallGeometry): { x: number; z: number } | undefined {
  return wallStrictVertexCrossings(points, wall)[0]?.point;
}

// ── 穿墙形态识别与派生（issue #98 第五阶段 S3：penetration at 单一源收敛）──────
//
// D 轨实测 60 条声明分五类（phase5-survey-d §6.1）：
//   A 45 条 strict/vertex 唯一交点且与声明 at 恒等（≤1e-6）→ 可派生，at 删除；
//   B  3 条唯一交点但声明偏差 0.05–0.125m（路线斜段没画正，量房依赖，路线不修）→ 保留手写；
//   C  7 条贴墙段穿越（折线沿墙线走一段再离开，无 strict 交点）→ 保留手写；
//   D  1 条端点压墙线（at = from 点位本身）→ 保留手写；
//   E  4 条未触墙的设计意图点 → 保留手写。
// 派生必须是「lint 同口径唯一 strict/vertex 交点」且 fail-closed：无交点/多交点返回
// 诊断，不回落字面值、不钳位（AGENTS.md 预算铁律「取不到值时静默发明」反模式的穿墙版）。

/** 墙的最小形态：ResolvedWall 与 ProjectCatalog 墙条目共有的字段（圆角墙带弧弦 segments）。 */
export interface PenetrationWallShape {
  id?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  segments?: Array<{ x1: number; z1: number; x2: number; z2: number }>;
}

export type MepWallCrossingForm =
  | { form: 'strict' | 'vertex'; point: { x: number; z: number }; /** strict+vertex 交点总数（>1 时 at 语义不唯一，派生必须拒绝） */ total: number }
  | { form: 'collinear_run'; a: { x: number; z: number }; b: { x: number; z: number } }
  | { form: 'endpoint_on_wall'; point: { x: number; z: number } }
  | { form: 'none' };

/**
 * 识别路线与墙的穿越形态（优先级：strict/vertex → 贴墙段穿越 → 端点压墙线 → 无接触）。
 * 贴墙段穿越（C 形）判别式（实测对全 137 条路线恰好只命中 7 条已声明 C 类、未声明 0 命中）：
 * 折线存在**合并后连续**的贴墙段，两端都在同一墙弦跨度内，且进入段与离开段在墙线**异侧**
 * （「上墙 → 沿墙线走 → 穿出到另一侧」；同侧进出是沿墙敷设的依托行，不是穿越）。
 */
export function resolveMepWallCrossingForm(points: Point[], wall: PenetrationWallShape): MepWallCrossingForm {
  const crossings = wallStrictVertexCrossings(points, wall);
  if (crossings.length > 0) {
    return { form: crossings[0].vertex ? 'vertex' : 'strict', point: crossings[0].point, total: crossings.length };
  }
  const run = collinearPenetrationRun(points, wall);
  if (run) return { form: 'collinear_run', a: run.a, b: run.b };
  for (const endpoint of [points[0], points[points.length - 1]]) {
    if (!endpoint) continue;
    if (wallSegments(wall).some((chord) => pointOnChord(endpoint, { x: chord.x1, z: chord.z1 }, { x: chord.x2, z: chord.z2 }))) {
      return { form: 'endpoint_on_wall', point: { x: endpoint.x, z: endpoint.z } };
    }
  }
  return { form: 'none' };
}

/** 合并连续贴墙段并按 C 形判别式取穿越 run（无则 undefined）。 */
function collinearPenetrationRun(points: Point[], wall: WallGeometry): { a: { x: number; z: number }; b: { x: number; z: number } } | undefined {
  for (const chord of wallSegments(wall)) {
    const wallStart = { x: chord.x1, z: chord.z1 };
    const wallEnd = { x: chord.x2, z: chord.z2 };
    const runs: Array<{ a: Point; b: Point; startIdx: number; endIdx: number }> = [];
    let current: { a: Point; b: Point; startIdx: number; endIdx: number } | undefined;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const collinear = pointOnChord(a, wallStart, wallEnd) && pointOnChord(b, wallStart, wallEnd)
        && Math.hypot(b.x - a.x, b.z - a.z) > 1e-9;
      if (collinear) {
        if (current && Math.hypot(current.b.x - a.x, current.b.z - a.z) <= 1e-9) {
          current.b = b;
          current.endIdx = i;
        } else {
          current = { a, b, startIdx: i - 1, endIdx: i };
          runs.push(current);
        }
      } else {
        current = undefined;
      }
    }
    for (const run of runs) {
      const previous = points[run.startIdx - 1];
      const next = points[run.endIdx + 1];
      if (!previous || !next) continue;
      const sideIn = sideOfChord(previous, wallStart, wallEnd);
      const sideOut = sideOfChord(next, wallStart, wallEnd);
      if (Math.abs(sideIn) <= 1e-9 || Math.abs(sideOut) <= 1e-9) continue;
      if (sideIn * sideOut < 0) return { a: { x: run.a.x, z: run.a.z }, b: { x: run.b.x, z: run.b.z } };
    }
  }
  return undefined;
}

/**
 * 派生穿墙点：唯一 strict/vertex 交点 → 点；无交点或多交点 → 诊断（fail-closed，
 * 调用方必须显形而不是回落/钳位）。C/D/E 三类没有唯一交点，at 不可派生、保留手写。
 */
export function deriveMepPenetrationPoint(points: Point[], wall: PenetrationWallShape): { point: { x: number; z: number } } | { diagnostic: string } {
  const crossings = wallStrictVertexCrossings(points, wall);
  if (crossings.length === 1) return { point: crossings[0].point };
  if (crossings.length > 1) {
    return { diagnostic: `route crosses the wall at ${crossings.length} points; penetration at is ambiguous and must stay declared` };
  }
  return { diagnostic: 'route has no strict crossing with the wall (collinear hug / endpoint on wall / intent point); penetration at cannot be derived' };
}

/** 路线在给定平面穿点处的插值标高；只接受唯一线段投影，竖直/退化段不猜。 */
function routeElevationAtPlanPoint(points: Point[], at: { x: number; z: number }): number | undefined {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1], b = points[index];
    const dx = b.x - a.x, dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq <= 1e-12) continue;
    const t = ((at.x - a.x) * dx + (at.z - a.z) * dz) / lengthSq;
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    const x = a.x + t * dx, z = a.z + t * dz;
    if (Math.hypot(x - at.x, z - at.z) > 1e-6) continue;
    const ay = a.y, by = b.y;
    if (ay === undefined || by === undefined) return undefined;
    return ay + t * (by - ay);
  }
  return undefined;
}

/** lint 内部便捷式：唯一交点 → 派生点；否则 undefined（多交点/无交点不派生）。 */
function penetrationDerivedAtOf(points: Point[], wall: WallGeometry): { x: number; z: number } | undefined {
  const derived = deriveMepPenetrationPoint(points, wall);
  return 'point' in derived ? derived.point : undefined;
}
interface PenetrationDecl { wall?: string; at?: { x: number; z: number }; height?: number }
function penetrationsOf(route: MepRoute): PenetrationDecl[] {
  const raw = (route as MepRoute & { penetration?: unknown }).penetration;
  if (!Array.isArray(raw)) return [];
  const out: PenetrationDecl[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as { wall?: unknown; at?: unknown; height?: unknown };
    const at = typeof e.at === 'object' && e.at !== null ? e.at as { x?: unknown; z?: unknown } : undefined;
    out.push({
      wall: typeof e.wall === 'string' ? e.wall : undefined,
      at: at && typeof at.x === 'number' && typeof at.z === 'number' ? { x: at.x, z: at.z } : undefined,
      ...(typeof e.height === 'number' ? { height: e.height } : {}),
    });
  }
  return out;
}

/** 墙的走向主轴（角点坐标 x1,z1→x2,z2）：x 向墙沿 x 量距，z 向墙沿 z 量距。 */
function wallAxis(wall: { x1: number; z1: number; x2: number; z2: number }): 'x' | 'z' {
  return Math.abs(wall.x2 - wall.x1) >= Math.abs(wall.z2 - wall.z1) ? 'x' : 'z';
}
function alongValue(point: Point, axis: 'x' | 'z'): number { return axis === 'x' ? point.x : point.z; }
function wallSpan(wall: { x1: number; z1: number; x2: number; z2: number }, axis: 'x' | 'z'): { lo: number; hi: number } {
  return { lo: Math.min(alongValue({ x: wall.x1, z: wall.z1 }, axis), alongValue({ x: wall.x2, z: wall.z2 }, axis)), hi: Math.max(alongValue({ x: wall.x1, z: wall.z1 }, axis), alongValue({ x: wall.x2, z: wall.z2 }, axis)) };
}
/** 点到墙线的垂直距离（墙是无限长直线意义上的距离，端点外延同样适用）。 */
function perpendicularDistance(point: Point, wall: { x1: number; z1: number; x2: number; z2: number }): number {
  const dx = wall.x2 - wall.x1, dz = wall.z2 - wall.z1;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return Number.POSITIVE_INFINITY;
  return Math.abs(dx * (point.z - wall.z1) - dz * (point.x - wall.x1)) / length;
}
/** (f) 点到墙段（含圆角墙弧弦）的平面距离：贴墙依托判定用；垂足出段时取到端点的距离。 */
function pointSegmentDistance(point: Point, chord: { x1: number; z1: number; x2: number; z2: number }): number {
  const dx = chord.x2 - chord.x1, dz = chord.z2 - chord.z1;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-12) return Math.hypot(point.x - chord.x1, point.z - chord.z1);
  const t = Math.max(0, Math.min(1, ((point.x - chord.x1) * dx + (point.z - chord.z1) * dz) / lengthSquared));
  return Math.hypot(point.x - (chord.x1 + t * dx), point.z - (chord.z1 + t * dz));
}
/** (c) 同墙门洞区间：已解算的 opening 直接带 x/z 中心；未解算时按 anchor/offset/width 自行换算。
 * 已解析的成品门按 finishedDoorCut 换成完成状态区间；墙线穿越判定不在这里取洞口，仍按实体墙线。
 */
interface DoorSpan { id: string; axis: 'x' | 'z'; from: number; to: number; top?: number }
function doorSpans(wall: ResolvedWall, vertices?: Vertex[]): DoorSpan[] {
  const raw = (wall as { openings?: unknown }).openings;
  if (!Array.isArray(raw)) return [];
  const vmap = new Map((vertices ?? []).map((vertex) => [vertex.id, { x: vertex.x, z: vertex.z }]));
  const axis = wallAxis(wall);
  const spans: DoorSpan[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as { id?: unknown; type?: unknown; width?: unknown; height?: unknown; x?: unknown; z?: unknown; sill?: unknown; anchor?: unknown; offset?: unknown; door_clearance?: unknown; door_leaf_width?: unknown; door_leaf_height?: unknown; swing?: unknown; hinge?: unknown };
    if (typeof e.type === 'string' && e.type !== 'door') {
      const pocketAsDoor = (e.type === 'pocket_door' || e.type === 'sliding_door') && e.door_clearance === true;
      if (!pocketAsDoor) continue;
    }
    if (typeof e.width !== 'number' || !(e.width > 0)) continue; // 洞宽不可解析 → 静默跳过
    const center = openingCenter(e, wall, axis, vmap);
    if (center === undefined) continue; // 锚点/offset 不可解 → 静默跳过（不报错、不误报）
    let from = center - e.width / 2;
    let to = center + e.width / 2;
    let top = typeof e.height === 'number' ? e.height : undefined;
    const hasLeafWidth = typeof e.door_leaf_width === 'number';
    const hasLeafHeight = typeof e.door_leaf_height === 'number';
    const leafFieldsResolvable = (e.door_leaf_width === undefined || hasLeafWidth)
      && (e.door_leaf_height === undefined || hasLeafHeight);
    if (e.type === 'door' && typeof e.x === 'number' && typeof e.z === 'number'
      && typeof e.height === 'number' && (hasLeafWidth || hasLeafHeight) && leafFieldsResolvable) {
      const source = openingSourceSegment(wall, { x: e.x, z: e.z });
      const cut = finishedDoorCut(source, {
        id: typeof e.id === 'string' ? e.id : `${wall.id}:opening`,
        x: e.x,
        z: e.z,
        width: e.width,
        height: e.height,
        ...(typeof e.sill === 'number' ? { sill: e.sill } : {}),
        ...(hasLeafWidth ? { door_leaf_width: e.door_leaf_width as number } : {}),
        ...(hasLeafHeight ? { door_leaf_height: e.door_leaf_height as number } : {}),
        ...(e.swing === 'inward' || e.swing === 'outward' ? { swing: e.swing } : {}),
        ...(e.hinge === 'start' || e.hinge === 'end' ? { hinge: e.hinge } : {}),
      });
      if (cut) {
        const dx = source.x2 - source.x1;
        const dz = source.z2 - source.z1;
        const length = Math.hypot(dx, dz);
        const ux = dx / length;
        const uz = dz / length;
        const cutFrom = axis === 'x' ? source.x1 + ux * cut.from : source.z1 + uz * cut.from;
        const cutTo = axis === 'x' ? source.x1 + ux * cut.to : source.z1 + uz * cut.to;
        from = Math.min(cutFrom, cutTo);
        to = Math.max(cutFrom, cutTo);
        top = cut.top;
      }
    }
    spans.push({ id: typeof e.id === 'string' ? e.id : `${wall.id}:opening`, axis, from, to, ...(top !== undefined ? { top } : {}) });
  }
  return spans;
}
function openingCenter(
  e: { x?: unknown; z?: unknown; anchor?: unknown; offset?: unknown },
  wall: { x1: number; z1: number; x2: number; z2: number },
  axis: 'x' | 'z',
  vmap: Map<string, Point>,
): number | undefined {
  // 已由 layout-resolver 解算过的 opening：中心就是 (x,z)
  if (typeof e.x === 'number' && typeof e.z === 'number') return axis === 'x' ? e.x : e.z;
  // 原始 model-geometry 结构：anchor 顶点 + 沿墙 offset（锚点到洞中心）+ width
  const anchor = typeof e.anchor === 'string' ? vmap.get(e.anchor) : (typeof e.anchor === 'object' && e.anchor !== null && typeof (e.anchor as Point).x === 'number' ? e.anchor as Point : undefined);
  if (!anchor || typeof e.offset !== 'number') return undefined;
  const dx = wall.x2 - wall.x1, dz = wall.z2 - wall.z1;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return undefined;
  const nearStart = Math.hypot(anchor.x - wall.x1, anchor.z - wall.z1) <= Math.hypot(anchor.x - wall.x2, anchor.z - wall.z2);
  const base = nearStart ? { x: wall.x1, z: wall.z1 } : { x: wall.x2, z: wall.z2 };
  const sign = nearStart ? 1 : -1;
  return alongValue({ x: base.x + (dx / length) * e.offset * sign, z: base.z + (dz / length) * e.offset * sign }, axis);
}
/** 穿点到门洞区间的沿墙净距（0 = 落在门洞里）。 */
function doorClearance(point: Point, span: DoorSpan): number {
  const position = alongValue(point, span.axis);
  if (position < span.from) return span.from - position;
  if (position > span.to) return position - span.to;
  return 0;
}
function routeInDoorOpening(points: Point[], wall: ResolvedWall, span: DoorSpan, fallbackY: number): { segment: number; run: number } | undefined {
  if (span.top === undefined) return undefined;
  const axis = wallAxis(wall);
  let best: { segment: number; run: number } | undefined;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1], b = points[index];
    const length = Math.hypot(b.x - a.x, (b.y ?? fallbackY) - (a.y ?? fallbackY), b.z - a.z);
    if (length < 0.15) continue;
    const steps = Math.ceil(length / 0.05);
    let run = 0;
    const midpointIsInOpening = (t: number): boolean => {
      const point = {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: (a.y ?? fallbackY) + ((b.y ?? fallbackY) - (a.y ?? fallbackY)) * t,
      };
      return point.y >= 0 && point.y < span.top! - 1e-6
        && alongValue(point, axis) >= span.from && alongValue(point, axis) <= span.to
        && perpendicularDistance(point, wall) <= 0.15;
    };
    for (let step = 0; step < steps; step += 1) {
      if (midpointIsInOpening((step + 0.5) / steps)) {
        run += length / steps;
      } else {
        if (run >= 0.15 && (!best || run > best.run)) best = { segment: index, run };
        run = 0;
      }
    }
    if (run >= 0.15 && (!best || run > best.run)) best = { segment: index, run };
  }
  return best;
}
function segmentHugsWallOutsideOpening(a: Point, b: Point, y: number, layout: ResolvedLayout | undefined, suppressed: Set<string>): boolean {
  if (!layout) return false;
  for (const wall of layout.walls) {
    if (suppressed.has(wall.id) || y > wall.height + 1e-9) continue;
    const axis = wallAxis(wall);
    const aAlong = alongValue(a, axis), bAlong = alongValue(b, axis);
    const routePerpendicularDelta = axis === 'x' ? Math.abs(a.z - b.z) : Math.abs(a.x - b.x);
    if (routePerpendicularDelta > 0.05) continue;
    for (const chord of wallSegments(wall)) {
      const span = wallSpan(chord, axis);
      const overlap = Math.max(0, Math.min(Math.max(aAlong, bAlong), span.hi) - Math.max(Math.min(aAlong, bAlong), span.lo));
      if (overlap < 0.25) continue;
      if (perpendicularDistance(a, chord) > SUPPORT_HUG_DISTANCE || perpendicularDistance(b, chord) > SUPPORT_HUG_DISTANCE) continue;
      const hasDoorOpening = doorSpans(wall, layout.vertices).some((opening) => {
        if (opening.top !== undefined && y >= opening.top) return false;
        return Math.min(Math.max(aAlong, bAlong), opening.to) - Math.max(Math.min(aAlong, bAlong), opening.from) > 0.02;
      });
      if (!hasDoorOpening) return true;
    }
  }
  return false;
}
/**
 * Gravity slope is a per-horizontal-segment minimum. Segments whose designed fall is at most
 * the 1mm coordinate resolution are not numerically distinguishable; installation tolerance
 * is a separate field/vendor standard and is deliberately not inferred here.
 */
function gravitySlopeDeficits(points: Point[], slope: number): Array<{ index: number; length: number; drop: number; ratio: number }> {
  const deficits: Array<{ index: number; length: number; drop: number; ratio: number }> = [];
  // DEC-2026-10-22-R01：短段链口径——单段 < GRAVITY_MIN_RUN 的接头/折点短段不逐段判坡度
  // （0.15m 段按 1% 仅需 1.5mm 落差，物理上是噪音；与 gravity_slope_pending 的最小
  // 长度门槛对齐）。但连续短段组成的链若总长 ≥ GRAVITY_MIN_RUN，按链总落差判一次，
  // 防止把长平段切成短段规避检查。长段（≥ GRAVITY_MIN_RUN）仍逐段判。
  let chainStart = -1; // 当前短段链的起始 segment index（points 下标 i）
  let chainLength = 0;
  let chainDrop = 0;
  const flushChain = (endIndex: number) => {
    if (chainStart < 0 || chainLength < GRAVITY_MIN_RUN) { chainStart = -1; chainLength = 0; chainDrop = 0; return; }
    const requiredDrop = slope * chainLength;
    if (requiredDrop > GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M && chainDrop + GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M < requiredDrop) {
      deficits.push({ index: chainStart, length: chainLength, drop: chainDrop, ratio: chainDrop / chainLength });
    }
    chainStart = -1; chainLength = 0; chainDrop = 0;
  };
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1], b = points[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-6) { flushChain(i - 1); continue; } // vertical riser has no horizontal slope
    const drop = (a.y as number) - (b.y as number);
    if (drop > length) { flushChain(i - 1); continue; } // 近竖直下行段（坡度 >45°）：是落水不是横管，不为短段链提供落差
    if (length < GRAVITY_MIN_RUN) {
      if (chainStart < 0) { chainStart = i; chainLength = 0; chainDrop = 0; }
      chainLength += length; chainDrop += drop;
      continue;
    }
    flushChain(i - 1);
    const requiredDrop = slope * length;
    if (requiredDrop <= GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M) continue;
    if (drop + GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M < requiredDrop) {
      deficits.push({ index: i, length, drop, ratio: drop / length });
    }
  }
  flushChain(points.length - 1);
  return deficits;
}
/** (d) 折线中与剪力墙平行且垂直距离 <0.15m 的最长「持续」长度（相邻合格段累加，遇非平行/超距段断开）。 */
function shearParallelRun(points: Point[], wall: ResolvedWall): { run: number; distance: number } {
  const dx = wall.x2 - wall.x1, dz = wall.z2 - wall.z1;
  const wallLength = Math.hypot(dx, dz);
  if (wallLength < 1e-9) return { run: 0, distance: Number.POSITIVE_INFINITY };
  const ux = dx / wallLength, uz = dz / wallLength;
  const axis = wallAxis(wall);
  const { lo, hi } = wallSpan(wall, axis);
  let best = { run: 0, distance: Number.POSITIVE_INFINITY }, run = 0, runDistance = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1], b = points[i];
    const sx = b.x - a.x, sz = b.z - a.z;
    const length = Math.hypot(sx, sz);
    const sin = length > 1e-9 ? Math.abs(ux * sz - uz * sx) / length : 1;
    const distance = Math.min(perpendicularDistance(a, wall), perpendicularDistance(b, wall));
    if (length > 1e-9 && sin < 0.02 && distance <= SHEAR_PARALLEL_MAX_DISTANCE) {
      const from = Math.min(alongValue(a, axis), alongValue(b, axis));
      const to = Math.max(alongValue(a, axis), alongValue(b, axis));
      run += Math.max(0, Math.min(to, hi) - Math.max(from, lo)); // 只算与墙身重叠的那段
      runDistance = Math.min(runDistance, distance);
    } else {
      if (run > best.run) best = { run, distance: runDistance };
      run = 0;
      runDistance = Number.POSITIVE_INFINITY;
    }
  }
  if (run > best.run) best = { run, distance: runDistance };
  return best;
}

export function lintMepCoordination(config: MepCoordination, sources: MepEndpointSources, context: MepLintLayoutContext = {}): MepLintResult {
  const result: MepLintResult = { errors: [], warnings: [], counts: { errors: 0, warnings: 0, routes: config.routes.length, resolvedRoutes: 0 }, categories: emptyCategoryBuckets() };
  // 给排水点位与电气 lint 共用同一个避让判定；这里只查 plumbing，避免同一电气点位在两个门禁重复计数。
  if (context.furnishings !== undefined) {
    for (const hit of lintPointDuctExclusions(sources.plumbing, context.furnishings, {
      pointWalls: sources.pointWalls,
      mountHosts: sources.mountHosts,
    }).issues) {
      add(result, {
        level: hit.level,
        code: hit.code,
        message: hit.message,
        pointId: hit.id,
      });
    }
  }
  const ids = sourceIds(sources);
  for (const junction of config.junctions) ids.add(junction.id);
  const resolved = resolveMepRoutes(config, sources);
  result.counts.resolvedRoutes = resolved.resolved;
  const boxes: Array<{ route: MepRoute; box?: Box; points: Point[]; airHeightConfirmed?: boolean; complete: boolean; centerlineComplete: boolean }> = [];
  const ceiling = context.ceiling ?? sources.ceiling;
  const suppressed = new Set(context.suppressedWallIds ?? []);
  // (f) 飞线依托检查的两类依托缓存：实心吊顶分区（空腔依托，footprint/完成面与渲染同源）与非 suppressed
  // 墙段（贴墙依托，圆角墙取弧弦）。幕墙（suppressed）不能挂载也不能剔槽，不构成依托——穿幕墙的缺口
  // 由 suppressed_wall_crossing 独立负责。仅在有 layout 上下文时启用本规则（无 layout 时贴墙依托不可判，
  // 强行评估会把 strong-light-tv 这类贴墙段刷成误报）。
  const supportCeilingZones: Array<{ footprint: FootprintPoint[]; surfaceY: number }> = [];
  const supportWallChords: Array<{ x1: number; z1: number; x2: number; z2: number; axis: 'x' | 'z'; height: number; openings: DoorSpan[] }> = [];
  if (context.layout) {
    const supportRoomHeights = new Map(context.layout.rooms.map((room) => [room.id, room.height]));
    for (const zone of ceiling) {
      if (!isSolidCeilingZone(zone) || zone.edge_ledge) continue; // 台阶 ledge 不作管线依托空腔
      const footprint = ceilingFootprint(zone);
      if (!footprint) continue;
      const surfaceY = ceilingSurfaceY(zone, supportRoomHeights.get(zone.room) ?? 2.8);
      if (surfaceY === undefined) continue;
      supportCeilingZones.push({ footprint, surfaceY });
    }
    for (const wall of context.layout.walls) {
      if (suppressed.has(wall.id)) continue;
      const axis = wallAxis(wall);
      const openings = doorSpans(wall, context.layout.vertices);
      for (const chord of wallSegments(wall)) supportWallChords.push({ x1: chord.x1, z1: chord.z1, x2: chord.x2, z2: chord.z2, axis, height: wall.height, openings });
    }
  }
  // 电梯井是全高禁入区：只看路线平面投影是否进入房间严格内部，贴边不算穿越，高度不豁免。
  const elevatorShaftFootprints = (context.layout?.rooms ?? [])
    .filter((room) => room.id === 'elevator_shaft')
    .map(roomFootprint)
    .filter((outline): outline is FootprintPoint[] => outline !== undefined);
  // H：只判强/弱电。水、暖本轮不纳入；走顶段在吊顶完成面以上贴墙线绘制是画法，不报。
  const embeddedRunLayers = new Set(['strong_power', 'weak_power']);
  const embeddedRoomHeights = new Map((context.layout?.rooms ?? []).map((room) => [room.id, room.height]));
  const embeddedCeilingSurfaces = ceiling
    .filter((zone) => isSolidCeilingZone(zone))
    .map((zone) => ceilingSurfaceY(zone, embeddedRoomHeights.get(zone.room) ?? 2.8))
    .filter((surface): surface is number => surface !== undefined);
  const embeddedRunCeilingY = embeddedCeilingSurfaces.length > 0 ? Math.min(...embeddedCeilingSurfaces) : 2.5;
  const embeddedRunWalls = (context.layout?.walls ?? []).filter((wall) =>
    wall.structure === 'shear' && !wall.demolish && !suppressed.has(wall.id));

  for (const item of resolved.routes) {
    const { route, from, to } = item;
    for (const endpoint of [route.from, route.to]) {
      if (typeof endpoint === 'string' && !ids.has(endpoint)) add(result, issue('error', 'endpoint_unknown', `MEP route ${route.id} references unknown endpoint ${endpoint}`, route.id));
    }
    for (const side of item.unresolved) {
      // via 未解：统一出口的 diagnostics 已写明原因（竖井引用/一致性），直接引用；
      // from/to 沿用既有端点口径。via 未解的路由 points 为 []（不给半条路径），
      // 几何段（door_opening / route_not_orthogonal / 碰撞）随 points.length < 2 自然跳过。
      const message = side === 'via'
        ? `MEP route ${route.id} via is unresolved: ${item.diagnostics.join('；')}`
        : `MEP route ${route.id} ${side} endpoint is unresolved`;
      add(result, issue('error', 'endpoint_unresolved', message, route.id));
    }
    const points = item.points;
    const supportStations = points.length > 0 ? mepRouteSupportPoints(route, points) : [];
    const isRequirementLike = route.source_status === 'design_requirement' || route.route_kind === 'requirement' || route.route_kind === 'candidate';
    const isFloorBranch = route.method === 'floor_branch' || route.method === 'floor_branch_candidate';
    if (points.length >= 2) {
      for (const outline of elevatorShaftFootprints) {
        const segment = points.findIndex((point, index) => index > 0 && segmentInteriorIntervals(points[index - 1], point, outline).length > 0);
        if (segment < 0) continue;
        add(result, issue('error', 'route_through_elevator_shaft', `Route ${route.id} enters elevator_shaft on segment #${segment}; elevator shafts are forbidden to all MEP routes at any height`, route.id));
        break;
      }
      // H：剪力墙体内、吊顶完成面以下的水平累积段 = 横槽。沿墙采样步长 ≤0.02m；
      // 正交穿墙夹角 90°，不进 ≤30° 判定；竖段、垫层带、完成面以上均不报。
      if (embeddedRunLayers.has(route.layer)) {
        for (let index = 1; index < points.length; index += 1) {
          const a = points[index - 1], b = points[index];
          const dx = b.x - a.x, dz = b.z - a.z;
          const length = Math.hypot(dx, dz);
          const aY = a.y, bY = b.y;
          if (aY === undefined || bY === undefined || Math.abs(bY - aY) >= 1e-6 || length === 0) continue;
          const y = aY;
          if (!(y > SUPPORT_FLOOR_BAND_MAX && y < embeddedRunCeilingY)) continue;
          for (const wall of embeddedRunWalls) {
            if (wall.thickness === undefined) continue;
            for (const chord of wallSegments(wall)) {
              const wx = chord.x2 - chord.x1, wz = chord.z2 - chord.z1;
              const wallLength = Math.hypot(wx, wz);
              if (wallLength === 0) continue;
              const cosine = Math.abs((dx * wx + dz * wz) / (length * wallLength));
              if (cosine < Math.cos(Math.PI / 6)) continue;
              const steps = Math.max(1, Math.ceil(length / 0.02));
              let embedded = 0;
              for (let step = 0; step < steps; step += 1) {
                const t = (step + 0.5) / steps;
                const x = a.x + dx * t, z = a.z + dz * t;
                const along = (x - chord.x1) * wx + (z - chord.z1) * wz;
                if (along < -1e-6 || along > wallLength * wallLength + 1e-6) continue;
                const perpendicular = Math.abs(wx * (z - chord.z1) - wz * (x - chord.x1)) / wallLength;
                if (perpendicular <= wall.thickness / 2 + 1e-6) embedded += length / steps;
              }
              if (embedded > 0.30 + 1e-9) {
                add(result, issue('error', 'wall_embedded_run', `Route ${route.id} runs ${embedded.toFixed(2)}m horizontally inside shear wall ${wall.id} on segment #${index} at y=${y.toFixed(2)}m; embedded horizontal runs below the ceiling finish are forbidden`, route.id));
              }
            }
          }
        }
      }
    }
    // 柜侧固定插座的宿主柜体是合法依托：管线进入宿主柜内接到固定插座不算穿柜，
    // 竖降也不应按“开放空间飞线”报错；其它家具/电器仍逐段检查。
    const attachedFurnitureIds = new Set<string>();
    for (const endpoint of [route.from, route.to]) {
      if (typeof endpoint !== 'string') continue;
      const point = sources.electrical.find((candidate) => candidate.id === endpoint);
      if (point?.mount?.furniture_id) attachedFurnitureIds.add(point.mount.furniture_id);
      if (point?.mountAnchor?.furnitureId) attachedFurnitureIds.add(point.mountAnchor.furnitureId);
    }
    for (const side of ['from', 'to'] as const) {
      const endpoint = route[side];
      if (typeof endpoint !== 'string') continue;
      const electrical = sources.electrical.find((point) => point.id === endpoint);
      if (electrical?.serviceability_status && electrical.serviceability_status !== 'usable') {
        add(result, issue('warning', 'route_endpoint_unusable', `Route ${route.id} terminates at electrical point ${endpoint}, marked ${electrical.serviceability_status}; this endpoint is not a serviceable connection`, route.id));
      }
      const endpointHeight = (side === 'from' ? route.from_height : route.to_height) ?? electrical?.height ?? electrical?.mount_height;
      const electricalPlan = electrical ? pointPlan(electrical, sources) : undefined;
      if (electrical && electricalPlan && endpointHeight !== undefined && !electrical.serviceability_status && context.furnitureVolumes?.length) {
        const blockingFurniture = context.furnitureVolumes.find((volume) => FURNITURE_ENDPOINT_ACCESS_TYPES.has(volume.type)
          && (!volume.room || volume.room === electrical.room)
          && electrical.mountAnchor?.furnitureId !== volume.id
          && electrical.mount?.furniture_id !== volume.id
          && electricalPlan.x >= volume.bounds.minX && electricalPlan.x <= volume.bounds.maxX
          && electricalPlan.z >= volume.bounds.minZ && electricalPlan.z <= volume.bounds.maxZ
          && endpointHeight >= volume.bounds.minY && endpointHeight <= volume.bounds.maxY);
        if (blockingFurniture) add(result, issue('warning', 'endpoint_inaccessible', `Electrical endpoint ${endpoint} of ${route.id} lies inside furnishing ${blockingFurniture.id}; confirm an exposed face, service niche or access opening`, route.id));
      }
      const declaredHeight = side === 'from' ? route.from_height : route.to_height;
      const pointHeight = electrical?.height ?? electrical?.mount_height;
      if (electrical && ['switch', 'switch_2way'].includes(electrical.type)
        && declaredHeight !== undefined && pointHeight !== undefined && Math.abs(declaredHeight - pointHeight) > 0.15) {
        add(result, issue('warning', 'endpoint_elevation_mismatch', `Route ${route.id} ${side} height ${declaredHeight.toFixed(2)}m disagrees with switch point ${endpoint} height ${pointHeight.toFixed(2)}m`, route.id));
      }
      if (electrical && (route.layer === 'strong_power' || route.layer === 'weak_power')) {
        for (const plumbing of sources.plumbing) {
          const plumbingHeight = sources.plumbingHeights?.get(plumbing.id) ?? plumbing.height;
          const electricalHeight = declaredHeight ?? pointHeight;
          if (plumbingHeight === undefined || electricalHeight === undefined || !electricalPlan) continue;
          const plumbingPlan = pointPlan(plumbing, sources);
          if (!plumbingPlan) continue;
          const planDistance = Math.hypot(electricalPlan.x - plumbingPlan.x, electricalPlan.z - plumbingPlan.z);
          if (planDistance <= 0.02 && Math.abs(electricalHeight - plumbingHeight) < 0.15) {
            add(result, issue('warning', 'mep_endpoint_service_conflict', `Electrical endpoint ${endpoint} of ${route.id} coincides with plumbing point ${plumbing.id} at the same service height; separate the electrical and plumbing connections`, route.id));
          }
        }
      }
    }
    if (context.layout && !isFloorBranch
      && route.layer !== 'water_supply' && route.layer !== 'drainage' && points.length >= 2) {
      const fallbackY = config.layers[route.layer]?.height ?? 0;
      for (const wall of context.layout.walls) for (const span of doorSpans(wall, context.layout.vertices)) {
        const hit = routeInDoorOpening(points, wall, span, fallbackY);
        if (!hit) continue;
        add(result, issue(route.status === 'confirmed' ? 'error' : 'warning', 'door_opening_collision', `Route ${route.id} runs through door opening ${span.id} below its ${span.top!.toFixed(2)}m head for ${hit.run.toFixed(2)}m (segment #${hit.segment}); reroute above the head or outside the opening`, route.id));
      }
    }
    // 首末平面点重合 ≠ 假路由：纯竖直段（同墙不同安装高度，如电视墙 0.30/1.70/2.00m）是真实管段。
    // 只有显式声明 route_kind: physical 且确有高度差才算，判定权在声明不在算法（与 isMepPhysicalRoute 同口径）。
    const verticalPhysical = route.route_kind === 'physical'
      && points.some((point, index) => index > 0 && (point.y ?? 0) !== (points[index - 1].y ?? 0));
    const coincidentEndpoints = Boolean(from && to && pointEqual(from, to)) && !verticalPhysical;
    if (coincidentEndpoints) {
      add(result, issue(route.status === 'confirmed' ? 'error' : 'warning', route.status === 'confirmed' ? 'confirmed_self_connection' : isRequirementLike ? 'degenerate_requirement' : 'nonphysical_route', `MEP route ${route.id} has coincident endpoints; it is not a physical route`, route.id));
    }
    // (g) DEC-2026-10-08-W02 端点绑定兜底：量房的标准动作是"改 plumbing.yaml / electrical.yaml 的点位坐标"，
    //     而既有端点规则只查 id 存不存在/能不能解析（endpoint_unknown / endpoint_unresolved），
    //     查不出"这个内联坐标本来是抄某个点位的"——点位一移，路线端点留在原地，模型静默失真。
    //     两条规则互补（实测命中：重合未绑 5 条、给排水无锚点 10 条）：
    //       endpoint_not_bound_to_point          ≤0.02m 重合 → 现在就能绑上（可操作，must_fix 桶）
    //       inline_endpoint_without_point_anchor  给排水层 >0.02m 无锚点 → 量房判读清单（survey 桶）
    //     三个明文边界：
    //       ① requirement / candidate 路线一律豁免——validateMepCoordination 禁止 design_requirement
    //          路线引用给排水点位 id（"must not imply an authoritative plumbing endpoint"），
    //          对它们报警只会产出改不掉的 warning（#48 花园两条即属此类）。
    //       ② 只查 from/to，不查 via——via 是几何弯点而非设备位；折点 stale 由 route_not_orthogonal
    //          与端点重生成时一并处理，不在此重复计费。
    //       ③ 强电/弱电只查"重合未绑"：它们的内联端点多数是吊顶缘汇流点（DEC-2026-10-07-M04 的地插
    //          from 即此口径），本就不该绑设备点位；报"无锚点"会是纯噪音。
    if (!isRequirementLike && ENDPOINT_BIND_LAYERS.has(route.layer)) {
      const pool = endpointBindPool(route, sources);
      for (const side of ['from', 'to'] as const) {
        const endpoint = route[side];
        if (typeof endpoint !== 'object' || endpoint === null) continue;
        const nearest = pool
          .map((point) => ({ id: point.id, distance: Math.hypot(point.x - endpoint.x, point.z - endpoint.z) }))
          .sort((a, b) => a.distance - b.distance);
        const closest = nearest[0];
        if (!closest) continue;
        if (closest.distance <= ENDPOINT_BIND_TOLERANCE) {
          const tie = nearest[1] && nearest[1].distance <= ENDPOINT_BIND_TOLERANCE
            ? ` (same distance also matches ${nearest[1].id}; pick by the route reason)`
            : '';
          add(result, issue('warning', 'endpoint_not_bound_to_point',
            `Route ${route.id} ${side} endpoint (${endpoint.x},${endpoint.z}) coincides with point ${closest.id} but is written as an inline coordinate; updating that point at survey will not drag this endpoint${tie}`, route.id));
        } else if (route.layer === 'water_supply' || route.layer === 'drainage') {
          add(result, issue('warning', 'inline_endpoint_without_point_anchor',
            `Route ${route.id} ${side} endpoint (${endpoint.x},${endpoint.z}) has no model point to follow (nearest ${closest.id} is ${closest.distance.toFixed(2)}m away); needs survey adjudication`, route.id));
        }
      }
    }
    const isDuct = route.layer === 'supply_air' || route.layer === 'return_air' || route.method === 'rectangular';
    if (route.diameter !== undefined && isDuct) add(result, issue('warning', 'diameter_not_for_duct', `MEP route ${route.id} uses diameter on rectangular/air route; use width/depth/height`, route.id));
    if (!isDuct && (route.width !== undefined || route.depth !== undefined || route.height !== undefined)) add(result, issue('warning', 'rectangular_size_not_for_round', `MEP route ${route.id} uses rectangular dimensions on a round route; use diameter`, route.id));
    if (isDuct && (route.width === undefined || route.depth === undefined || route.height === undefined)) add(result, issue('warning', 'duct_dimension_incomplete', `MEP route ${route.id} lacks complete width/depth/height`, route.id));
    if (!isDuct && route.diameter === undefined) add(result, issue('warning', 'round_dimension_missing', `MEP route ${route.id} lacks diameter`, route.id));
    if (route.layer === 'condensate' && route.diameter !== undefined && route.insulation_status !== 'confirmed') {
      const detail = route.insulation_thickness === undefined
        ? 'no insulation thickness is declared'
        : `${(route.insulation_thickness * 1000).toFixed(0)}mm insulation is an unconfirmed assumption`;
      add(result, {
        ...issue('warning', 'route_insulation_unverified', `Route ${route.id} outer envelope uses ${detail}; verify the installed insulation before freezing clearance`, route.id),
        category: 'survey_dependent',
      });
    }
    const gravity = (route.layer === 'drainage' || route.layer === 'condensate')
      && (route.method?.includes('gravity') || Boolean(route.flow_direction) || route.slope !== undefined);
    if (gravity) {
      const explicitDirection = route.flow_direction;
      const slope = route.slope;
      const totalPlanRun = points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.z - points[index].z), 0);
      const hasGravityRun = totalPlanRun >= GRAVITY_MIN_RUN;
      if (hasGravityRun && (!explicitDirection || slope === undefined)) {
        const missing = [!explicitDirection ? 'flow_direction' : undefined, slope === undefined ? 'slope' : undefined].filter(Boolean).join(' and ');
        add(result, issue('warning', 'gravity_slope_pending', `Gravity route ${route.id} has ${totalPlanRun.toFixed(2)}m of plan run but lacks ${missing}; elevation alone is not a slope contract`, route.id));
      }
      if (explicitDirection && !/down|降|低|drain|up|升|高/i.test(explicitDirection)) {
        add(result, issue('warning', 'gravity_direction_unrecognized', `Gravity route ${route.id} has unrecognized flow_direction "${explicitDirection}"`, route.id));
      }
      if (explicitDirection && route.from_height !== undefined && route.to_height !== undefined) {
        const lowToHigh = route.to_height > route.from_height;
        const down = /down|降|低|drain/i.test(explicitDirection);
        const up = /up|升|高/i.test(explicitDirection);
        if ((down && lowToHigh) || (up && !lowToHigh && route.to_height !== route.from_height)) add(result, issue('error', 'gravity_direction_height_conflict', `Gravity route ${route.id} explicit direction conflicts with heights`, route.id));
      }
      // (a) 每段分别检查倒坡与设计最低坡度；毫米级数值容差与施工允许偏差分开。
      const headingDown = /down|降|低|drain/i.test(route.flow_direction ?? '');
      if (slope !== undefined && points.length >= 2 && points.every((p) => p.y !== undefined)) {
        const rise = points.findIndex((point, index) => index > 0 && (point.y as number) > (points[index - 1].y as number) + 1e-9);
        if (headingDown && rise > 0) {
          const previous = points[rise - 1], current = points[rise];
          add(result, issue('warning', 'gravity_slope_geometry_mismatch', `Gravity route ${route.id} segment #${rise} (${previous.x},${previous.z})→(${current.x},${current.z}) rises ${(previous.y as number).toFixed(3)}m → ${(current.y as number).toFixed(3)}m; flow_direction down requires non-increasing via heights`, route.id));
        }
        // DEC-2026-10-23-R02：墙排（gravity_wall_drain）恢复全线汇总口径——柜内转角
        // 本就吃落差，逐段判必然误报（该口径曾被 bf29283 改 code 名时静默取消，本次
        // 经业主裁定恢复）。全线落差/全线水平长与声明坡度比，不足才报一条；其余重力
        // 路线维持逐段（含 R01 短段链）判。
        // 落差取带方向值（沿 from→to 流向）：PR #14 评审指出绝对值会把
        // 上坡算成达标落差——flow_direction: up 且终点更高的墙排曾零命中静默通过；
        // 带方向后净上坡为负落差、必然命中，down 流向的端点倒坡另有方向冲突检查兜底。
        // 汇总只统计横管段：PR #14 复审指出首末点总落差含竖直下落时，会把其后欠坡
        // 横管补贴成达标（先竖直下落 0.30m、再接 0.25% 横管曾判 15% 通过）。与逐段
        // 口径 gravitySlopeDeficits 的 R01 原则对齐：纯竖直段（平面长≈0）与近竖直段
        // （落差 > 平面长，>45°）是落水不是横管，其落差与平面长均不计入全线汇总；
        // 横管各段的落差仍按下式汇总（柜内转角等横管短段不逐段判，R02 口径不变）。
        if (route.method?.includes('wall_drain')) {
          let runLength = 0;
          let runDrop = 0;
          for (let i = 1; i < points.length; i += 1) {
            const previous = points[i - 1], current = points[i];
            const segmentRun = Math.hypot(current.x - previous.x, current.z - previous.z);
            if (segmentRun < 1e-6) continue; // 纯竖直段：无横管长、不供落差
            const segmentDrop = (previous.y as number) - (current.y as number);
            if (segmentDrop > segmentRun) continue; // 近竖直下行段：落水，不供落差
            runLength += segmentRun;
            runDrop += segmentDrop;
          }
          const requiredDrop = slope * runLength;
          if (runLength >= GRAVITY_MIN_RUN && requiredDrop > GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M && runDrop + GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M < requiredDrop) {
            add(result, issue('error', 'gravity_slope_below_design_target',
              `Gravity route ${route.id} wall-drain run has ${(runDrop * 1000).toFixed(1)}mm fall over ${runLength.toFixed(2)}m (${(runDrop / runLength * 100).toFixed(2)}%); the declared minimum is ${(slope * 100).toFixed(2)}% judged on the whole run, with ${GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M * 1000}mm geometry-only tolerance and no construction tolerance declared`, route.id));
          }
        } else {
          for (const deficit of gravitySlopeDeficits(points, slope)) {
            add(result, issue('error', 'gravity_slope_below_design_target',
              `Gravity route ${route.id} segment #${deficit.index} has ${(deficit.drop * 1000).toFixed(1)}mm fall over ${deficit.length.toFixed(2)}m (${(deficit.ratio * 100).toFixed(2)}%); the declared minimum is ${(slope * 100).toFixed(2)}%, with ${GRAVITY_ELEVATION_NUMERIC_TOLERANCE_M * 1000}mm geometry-only tolerance and no construction tolerance declared`, route.id));
          }
        }
      }
      if (route.method === 'gravity_floor_drain' && points.slice(1).some((point, index) => {
        const previous = points[index];
        const run = Math.hypot(point.x - previous.x, point.z - previous.z);
        return run >= GRAVITY_MIN_RUN && (previous.y ?? 0) > SUPPORT_FLOOR_BAND_MAX && (point.y ?? 0) > SUPPORT_FLOOR_BAND_MAX;
      })) {
        add(result, issue('warning', 'gravity_method_elevation_mismatch', `Route ${route.id} uses gravity_floor_drain but has a horizontal run above the floor support band (y>${SUPPORT_FLOOR_BAND_MAX.toFixed(2)}m); confirm the intended wall-drain method and connection`, route.id));
      }
    }
    // (b) 物理路由按正交折线表达。给排水检查平面斜段；非重力承载层还检查
    // 「平面位移 + 高度变化」是否被压成单段斜线。F02 的短设备尾段是唯一按明确工艺豁免的斜接线。
    if (ORTHOGONAL_LAYERS.has(route.layer)) {
      const fallbackY = config.layers[route.layer]?.height ?? 0;
      const diagonal = points.findIndex((point, index) => {
        if (index === 0 || isFixtureConnectionSegment(route, points, index)) return false;
        const previous = points[index - 1];
        const dx = Math.abs(point.x - previous.x), dz = Math.abs(point.z - previous.z);
        const planar = Math.hypot(dx, dz);
        const strictPlan = ORTHOGONAL_STRICT_PLAN_LAYERS.has(route.layer);
        // 工程路线不应因“不到 1.5m”或落在墙边而静默接受斜线；只留下小于 2cm 的坐标取整公差。
        const axisTolerance = ORTHOGONAL_TOLERANCE;
        const minPlanRun = strictPlan ? GRAVITY_MIN_RUN : ORTHOGONAL_MIN_PLAN_RUN;
        const planDiagonal = dx > axisTolerance && dz > axisTolerance && planar >= minPlanRun;
        const dy = Math.abs((point.y ?? fallbackY) - (previous.y ?? fallbackY));
        const planAndElevation = ORTHOGONAL_ELEVATION_LAYERS.has(route.layer)
          && planar > ORTHOGONAL_TOLERANCE
          && (planar >= ORTHOGONAL_MIN_ELEVATION_PLAN_RUN
            || (planar >= ORTHOGONAL_LONG_DROP_PLAN_DRIFT && dy >= 0.5))
          && dy >= ORTHOGONAL_MIN_ELEVATION_CHANGE;
        return planDiagonal || planAndElevation;
      });
      if (diagonal > 0) {
        const previous = points[diagonal - 1], current = points[diagonal];
        const dx = Math.abs(current.x - previous.x), dz = Math.abs(current.z - previous.z);
        const dy = Math.abs((current.y ?? fallbackY) - (previous.y ?? fallbackY));
        const detail = dx > ORTHOGONAL_TOLERANCE && dz > ORTHOGONAL_TOLERANCE
          ? `moves Δx=${dx.toFixed(2)}m and Δz=${dz.toFixed(2)}m at once`
          : `combines ${Math.hypot(dx, dz).toFixed(2)}m of plan travel with Δy=${dy.toFixed(2)}m of height change`;
        add(result, {
          ...issue('warning', 'route_not_orthogonal', `Route ${route.id} segment #${diagonal} (${previous.x},${(previous.y ?? fallbackY).toFixed(2)},${previous.z})→(${current.x},${(current.y ?? fallbackY).toFixed(2)},${current.z}) ${detail}; split the run into explicit orthogonal legs`, route.id),
          category: isRequirementLike ? 'envelope_approximation' : 'must_fix_before_briefing',
        });
      }
    }
    if (route.source_status === 'design_requirement' && route.status === 'confirmed') add(result, issue('error', 'evidence_status_conflict', `Design requirement route ${route.id} cannot be confirmed`, route.id));
    if (route.status !== 'confirmed' && route.construction_status === 'confirmed') add(result, issue('error', 'construction_status_conflict', `Non-confirmed route ${route.id} cannot have confirmed construction status`, route.id));
    if (route.status === 'confirmed' && !route.reason) add(result, issue('warning', 'reason_missing', `Confirmed route ${route.id} lacks reason/evidence explanation`, route.id));
    if (isRequirementLike && !coincidentEndpoints && !isMepPhysicalRoute(route, points)) add(result, issue('warning', 'nonphysical_route', `Route ${route.id} is a requirement/candidate and is not treated as a physical route`, route.id));

    const layer = config.layers[route.layer];
    const air = route.layer === 'supply_air' || route.layer === 'return_air';
    const overlapPoints = points.map((point) => ({ ...point, y: point.y ?? layer?.height ?? 0 }));
    const airEnvelope = air && route.width !== undefined && route.depth !== undefined ? airRouteBox(route, overlapPoints) : undefined;
    let box = layer ? (air ? airEnvelope?.box : routeBox(route, overlapPoints)) : undefined;
    if (!box && layer && overlapPoints.length >= 2) {
      const pad = routeEnvelopeRadius(route);
      box = {
        minX: Math.min(...overlapPoints.map((point) => point.x)) - pad,
        maxX: Math.max(...overlapPoints.map((point) => point.x)) + pad,
        minY: Math.min(...overlapPoints.map((point) => point.y ?? 0)) - pad,
        maxY: Math.max(...overlapPoints.map((point) => point.y ?? 0)) + pad,
        minZ: Math.min(...overlapPoints.map((point) => point.z)) - pad,
        maxZ: Math.max(...overlapPoints.map((point) => point.z)) + pad,
      };
    }
    const dimensionsComplete = route.diameter !== undefined || (route.width !== undefined && route.depth !== undefined && route.height !== undefined);
    boxes.push({ route, box, points: overlapPoints, airHeightConfirmed: airEnvelope?.heightConfirmed, complete: dimensionsComplete && points.every((point) => point.y !== undefined) && (!air || airEnvelope?.heightConfirmed === true), centerlineComplete: points.every((point) => point.y !== undefined) });
    // Bay sills render as solid extrusions. Check the route centerline against
    // both the exact rendered plan polygon and its sill..sill+height interval;
    // testing only route vertices would miss segments that pass through.
    // DEC-2026-10-17-R17：声明 sill_crossings 的路线按「套管穿越台体」处理，跳过体碰撞
    // （端点位于台体覆盖区内时穿越不可避免；声明对是否属实由量房与施工方判定）。
    // 同一份声明也是 (f) 飞线依托检查里「台体内」依托的开关（2026-12-05 厨房无主灯迭代）：
    // 吊顶分区不再盖住厨房上飘窗 footprint 后，厨房空腔 2.70 的 6 条路线失去了借来的依托——
    // 它们的管本来就穿在已声明的台体里，内嵌于台体即依托，与穿墙段同理。未声明就进台体的
    // 路线仍是飞线（体碰撞由 bay_sill_collision 独立负责）。
    const declaredSills = new Set(route.sill_crossings ?? []);
    if (context.baySills?.length && points.length >= 2) {
      const fallbackY = layer?.height ?? 0;
      for (const bay of context.baySills) {
        let intersectingSegment: { index: number; a: Point; b: Point } | undefined;
        for (let index = 1; index < points.length; index += 1) {
          const a = points[index - 1], b = points[index];
          if (!segmentEntersBaySillVolume(a, b, fallbackY, bay)) continue;
          intersectingSegment = { index, a, b };
          break;
        }
        if (!intersectingSegment) continue;
        const { index, a, b } = intersectingSegment;
        if (declaredSills.has(bay.id)) {
          add(result, {
            ...issue('warning', 'bay_sill_crossing_declared', `Route ${route.id} crosses DECLARED bay_sill ${bay.id} on segment #${index}; sleeve pass must be verified on survey day`, route.id),
            category: 'envelope_approximation' as const,
          });
          continue;
        }
        const aY = (a.y ?? fallbackY).toFixed(2), bY = (b.y ?? fallbackY).toFixed(2);
        const level: MepLintLevel = route.status === 'confirmed' ? 'error' : 'warning';
        add(result, issue(level, 'bay_sill_collision',
          `Route ${route.id} enters solid bay_sill ${bay.id} on segment #${index} (${a.x.toFixed(2)},${aY},${a.z.toFixed(2)})→(${b.x.toFixed(2)},${bY},${b.z.toFixed(2)}); route passes through the modeled sill volume`,
          route.id));
      }
    }
    if (context.layout) {
      const penetrations = penetrationsOf(route);
      // (c) 穿点与同墙门洞净距：门垛 <0.15m 的穿孔现场做不出套管/盒，交底前必须清。
      // S3 起 at 可省略（唯一 strict/vertex 交点可派生，shared/mep-hvac-lint.ts 派生器）：
      // 声明 at 优先用于既有声明诊断；A1 豁免必须用真实派生交点，不能信任手写 at。
      const wallsById = new Map(context.layout.walls.map((wall) => [wall.id, wall]));
      for (const declared of penetrations) {
        if (!declared.wall) continue;
        const wall = wallsById.get(declared.wall);
        if (!wall) continue;
        const derivedAt = penetrationDerivedAtOf(points, wall);
        const at = declared.at ?? derivedAt;
        if (!at) continue;
        const spans = doorSpans(wall, context.layout.vertices);
        if (!spans.length) continue; // 没有可解析门洞数据 → 静默跳过，不报错也不误报
        // A1：垫层走线从门洞下过墙时，只要真实交点距两侧门框均 ≥0.15m，就不是墙垛穿孔。
        // 豁免只认唯一 strict/vertex 交点，不能用手写 at 冒充；多交点/无唯一交点时 fail-closed。
        const clearFloorDoorCrossing = isFloorBranch
          && declared.height !== undefined
          && declared.height <= SUPPORT_FLOOR_BAND_MAX
          && derivedAt !== undefined
          && spans.some((span) => {
            const position = alongValue(derivedAt, span.axis);
            return position >= span.from - 1e-9 && position <= span.to + 1e-9
              && position - span.from >= DOOR_CLEARANCE_MIN - 1e-9
              && span.to - position >= DOOR_CLEARANCE_MIN - 1e-9;
          });
        if (clearFloorDoorCrossing) continue;
        const nearest = spans.map((span) => ({ span, clearance: doorClearance(at, span) })).sort((a, b) => a.clearance - b.clearance)[0];
        if (nearest.clearance >= DOOR_CLEARANCE_MIN) continue;
        const span = nearest.span;
        // 穿点落在门洞范围里时 doorClearance 给 0，但 A1 豁免与处置目标（要挪多远）都是按「离最近门框外沿多远」量的：
        // 消息把两件事分开写，免得校验报 0.00m、指引写 0.0645m 被读成两个口径（2026-12-07 独立评审）。
        const position = alongValue(at, span.axis);
        const insideOpening = position > span.from && position < span.to;
        const jambDistance = Math.min(position - span.from, span.to - position);
        const spanText = `${span.id} (${span.axis} ${span.from.toFixed(2)}–${span.to.toFixed(2)})`;
        const clearanceText = insideOpening
          ? `is inside door opening ${spanText}, ${jambDistance.toFixed(4)}m from the nearest jamb`
          : `is ${nearest.clearance.toFixed(2)}m from door opening ${spanText}`;
        // (c) 过门头穿点分类（DEC-2026-10-06-R1）：declared height > 门头高度（span.top）= 合法过门头穿梁，
        // 真风险在过梁/梁底而非门垛 → 归 survey_dependent（量房核梁底与套管后消）；declared height 落在门洞
        // 高度带内（≤span.top）且净距 <0.15m = 会打到门垛/门套 → 留 must_fix_before_briefing；取不到门头高度时保守按 must_fix。
        const overHeader = span.top !== undefined && declared.height !== undefined && declared.height > span.top;
        const clearanceCategory: MepLintCategory = overHeader ? 'survey_dependent' : 'must_fix_before_briefing';
        const vertical = overHeader
          ? `; declared height ${declared.height!.toFixed(2)}m is above the door head ${span.top!.toFixed(2)}m (过门头穿梁，需核梁底与套管，量房后消)`
          : (span.top !== undefined && declared.height !== undefined
              ? `; declared height ${declared.height!.toFixed(2)}m is inside the door opening height ${span.top!.toFixed(2)}m`
              : '');
        add(result, { ...issue('warning', 'penetration_door_clearance', `Route ${route.id} declared penetration on ${wall.id} at (${at.x.toFixed(2)},${at.z.toFixed(2)}) ${clearanceText}; keep at least ${DOOR_CLEARANCE_MIN.toFixed(2)}m from the door jamb${vertical}`, route.id), category: clearanceCategory });
      }
      // (d) 与剪力墙并行：贴墙长距离并行会限制开槽/植筋并易打穿保护层，需在交底前复核。
      if (points.length >= 2) {
        for (const wall of context.layout.walls) {
          if (wall.structure !== 'shear') continue;
          const parallel = shearParallelRun(points, wall);
          if (parallel.run <= SHEAR_PARALLEL_MIN_RUN) continue;
          add(result, issue('warning', 'shear_wall_parallel_route', `Route ${route.id} runs parallel to shear wall ${wall.id} for ${parallel.run.toFixed(2)}m at ${parallel.distance.toFixed(2)}m; keep clear of the shear wall or confirm the sleeve/ groove strategy before briefing`, route.id));
        }
      }
    }
    if (context.layout && from && to) {
      const penetrations = penetrationsOf(route);
      for (const declared of penetrations) {
        const wall = declared.wall ? context.layout.walls.find((candidate) => candidate.id === declared.wall) : undefined;
        if (!wall) {
          add(result, issue(route.status === 'confirmed' ? 'error' : 'warning', 'penetration_wall_unknown', `Route ${route.id} declares a penetration on unknown wall ${declared.wall ?? '(missing wall id)'}`, route.id));
          continue;
        }
        // S3（issue #98 第五阶段）按穿越形态分层校验，三类不可派生形态从此「可见」：
        //   strict/vertex：唯一交点时 at 可派生、声明可省；多交点必须手写 at；
        //   collinear_run / endpoint_on_wall：at 不可派生，必须声明且与形态锚点重合
        //     （贴墙段任一端 / 压墙端点），漂移超 PENETRATION_ANCHOR_TOLERANCE 即 mismatch；
        //   none（未触墙设计意图点，E 类）：声明必须落进既有 0.25m 邻近豁免圈（否则
        //     orphaned），且锚定两条几何签名（压墙线 + 正交对齐，验伪轮补）——漂移出签名
        //     即 mismatch。沿墙线且保持正交的滑动无第二事实可对照（孔位沿墙的最终位置是
        //     量房日的设计自由度），由出圈兜底，不为它发明锚。
        const form = resolveMepWallCrossingForm(points, wall);
        if (form.form === 'strict' || form.form === 'vertex') {
          if (form.total > 1 && !declared.at) {
            add(result, issue('warning', 'penetration_declaration_incomplete', `Route ${route.id} crosses ${wall.id} at ${form.total} points; the penetration at is ambiguous and cannot be derived — declare the sleeve center explicitly`, route.id));
          } else if (declared.height === undefined) {
            add(result, issue('warning', 'penetration_declaration_incomplete', `Route ${route.id} crosses ${wall.id} but its penetration declaration lacks height; record the sleeve elevation`, route.id));
          }
        } else if (form.form === 'collinear_run' || form.form === 'endpoint_on_wall') {
          const shape = form.form === 'collinear_run' ? 'runs along the wall line' : 'starts or ends on the wall line';
          if (!declared.at || declared.height === undefined) {
            add(result, issue('warning', 'penetration_declaration_incomplete', `Route ${route.id} ${shape} of ${wall.id}; this penetration has no unique crossing point, so its ${!declared.at ? 'at' : 'height'} cannot be derived and must stay declared`, route.id));
          } else {
            const anchors = form.form === 'collinear_run' ? [form.a, form.b] : [form.point];
            const drift = Math.min(...anchors.map((anchor) => Math.hypot(anchor.x - declared.at!.x, anchor.z - declared.at!.z)));
            if (drift > PENETRATION_ANCHOR_TOLERANCE) {
              add(result, issue('warning', 'penetration_point_mismatch', `Route ${route.id} declared penetration on ${wall.id} at (${declared.at.x.toFixed(3)},${declared.at.z.toFixed(3)}) is ${drift.toFixed(3)}m away from the route's ${form.form === 'collinear_run' ? 'wall-hug run ends' : 'on-wall endpoint'}; the hand-kept at no longer matches the route geometry`, route.id));
            }
          }
        } else if (declared.at && penetrationPointOnRoute(declared.at, points, wall)) {
          // 豁免圈内的 E 类意图点（折线未触墙，at 是「计划中该穿但还没画到」的墙面点）。
          // 验伪轮（fired=false 修复）：0.25m 邻近豁免不是免检——at 还必须满足两条可验证
          // 的几何签名，漂移出签名即 mismatch，不再静默。
          if (declared.height === undefined) {
            add(result, issue('warning', 'penetration_declaration_incomplete', `Route ${route.id} declares a penetration intent on ${wall.id} but lacks height; record the sleeve elevation`, route.id));
          }
          const anchorProblem = intentAnchorDiagnostic(declared.at, points, wall);
          if (anchorProblem) {
            add(result, issue('warning', 'penetration_point_mismatch', `Route ${route.id} declared penetration on ${wall.id} at (${declared.at.x.toFixed(3)},${declared.at.z.toFixed(3)}) ${anchorProblem}`, route.id));
          }
        } else {
          add(result, issue('warning', 'penetration_declaration_orphaned', `Route ${route.id} declares penetration on ${wall.id}, but its current geometry does not cross that wall`, route.id));
        }
      }
      for (const wall of context.layout.walls) {
        const form = resolveMepWallCrossingForm(points, wall);
        const crosses = form.form === 'strict' || form.form === 'vertex';
        if (suppressed.has(wall.id)) {
          if (!crosses && !routeTouchesWall(points, wall, routeEnvelopeRadius(route))) continue;
          add(result, issue('error', 'suppressed_wall_crossing', `Route ${route.id} crosses or touches suppressed/curtain wall ${wall.id}; do not attach or route through glazing`, route.id));
          continue;
        }
        const declared = penetrations.find((p) => p.wall === wall.id);
        if (!crosses) {
          // S3 共线扩展：贴墙段穿越（C 形）与 strict 穿越同属穿墙事件，无声明即漏报。
          // 判别式对现网 137 条路线只命中 7 条已声明 C 类（未声明 0 命中，零新增告警）；
          // 删掉任一 C 类声明即红——原 lint 对整段贴线穿越零感知（D 轨演练 B3）。
          if (form.form === 'collinear_run' && !declared) {
            add(result, issue(route.status === 'confirmed' ? 'error' : 'warning', 'penetration_missing', `Route ${route.id} crosses entity wall ${wall.id} along the wall line ((${form.a.x.toFixed(2)},${form.a.z.toFixed(2)})→(${form.b.x.toFixed(2)},${form.b.z.toFixed(2)})) without penetration information`, route.id));
          }
          continue;
        }
        if (!declared) {
          add(result, issue(route.status === 'confirmed' ? 'error' : 'warning', 'penetration_missing', `Route ${route.id} crosses entity wall ${wall.id} without penetration information`, route.id));
        } else if (declared.at) {
          const hit = routeWallIntersection(points, wall);
          const deviation = hit ? Math.hypot(hit.x - declared.at.x, hit.z - declared.at.z) : 0;
          if (deviation > 0.25) add(result, issue('warning', 'penetration_point_mismatch', `Route ${route.id} declared penetration on ${wall.id} deviates ${deviation.toFixed(2)}m from the actual crossing point`, route.id));
        }
        if (wall.structure === 'shear') {
          const hard = wall.structure_status === 'confirmed' && route.status === 'confirmed';
          const suffix = wall.structure_status === 'confirmed' ? '' : ' (wall structure inferred from own structure drawing, pending site confirmation)';
          add(result, issue(hard ? 'error' : 'warning', 'shear_wall_penetration', `Route ${route.id} penetrates shear wall ${wall.id}${suffix}; core drilling on shear walls requires confirmed structure data, sleeves and avoidance of rebar zones`, route.id));
        }
      }
    }
    if (CEILING_CARRIED_LAYERS.has(route.layer) && !isFloorBranch) {
      const layerHeight = layer?.height ?? 0;
      const floorRun = points.slice(1).findIndex((point, index) => {
        const previous = points[index];
        const y = Math.max(point.y ?? layerHeight, previous.y ?? layerHeight);
        return Math.hypot(point.x - previous.x, point.z - previous.z) >= GRAVITY_MIN_RUN
          && y <= SUPPORT_FLOOR_BAND_MAX
          && !segmentHugsWallOutsideOpening(previous, point, y, context.layout, suppressed);
      });
      if (floorRun >= 0) {
        const previous = points[floorRun], current = points[floorRun + 1];
        add(result, issue('warning', 'floor_band_method_mismatch', `Route ${route.id} has a ${(Math.hypot(current.x - previous.x, current.z - previous.z)).toFixed(2)}m horizontal run in the floor support band but uses ${route.method ?? 'no method'}; declare floor_branch or floor_branch_candidate if this is a floor path`, route.id));
      }
    }
    if (isFloorBranch && CEILING_CARRIED_LAYERS.has(route.layer)) {
      const layerHeight = layer?.height ?? 0;
      const entersScreed = points.some((point) => (point.y ?? layerHeight) <= SUPPORT_FLOOR_BAND_MAX);
      if (!entersScreed) {
        add(result, issue(
          route.status === 'confirmed' ? 'error' : 'warning',
          'floor_branch_missing_floor_band',
          `Route ${route.id} uses ${route.method} but has no point in the floor support band (y≤${SUPPORT_FLOOR_BAND_MAX.toFixed(2)}m); check the method or add the declared floor path`,
          route.id,
        ));
      }
    }
    if (context.furnitureVolumes?.length && points.length >= 2) {
      const radius = routeEnvelopeRadius(route);
      const collisions = new Map<string, number>();
      // A2：挂墙点位的解算平面点本就在墙带/柜体包络内；只有端点相邻、位于墙完成面附近，
      // 且柜体不跨墙/不把点位深埋在内的同平面竖升段享此豁免。电气与给排水端点同口径。
      const endpointPoints = [...sources.electrical, ...sources.plumbing];
      const wallEndpoints = (['from', 'to'] as const).flatMap((side) => {
        const endpoint = route[side];
        if (typeof endpoint !== 'string') return [];
        const point = endpointPoints.find((candidate) => candidate.id === endpoint);
        const placement = point ? wallPointPlacement(point, sources) : undefined;
        return point && placement ? [{ side, point, placement }] : [];
      });
      for (const volume of context.furnitureVolumes) {
        if (attachedFurnitureIds.has(volume.id)) continue;
        let insideRun = 0;
        for (let index = 1; index < points.length; index += 1) {
          const a = points[index - 1], b = points[index];
          const aY = a.y ?? layer?.height ?? 0, bY = b.y ?? layer?.height ?? 0;
          // Buried conduit and water/drain services below the support plane are
          // allowed to pass below casework and appliances.
          const lowServiceRun = (isFloorBranch || route.layer === 'water_supply' || route.layer === 'drainage')
            && aY <= SUPPORT_FLOOR_BAND_MAX && bY <= SUPPORT_FLOOR_BAND_MAX;
          if (lowServiceRun) continue;
          const adjacentWallRiser = pointEqual(a, b) && Math.abs(aY - bY) > 1e-9
            && wallEndpoints.some(({ side, point, placement }) => {
              const atEndpoint = side === 'from'
                ? index === 1 && pointEqual(a, placement)
                : index === points.length - 1 && pointEqual(b, placement);
              return atEndpoint
                && (!volume.room || volume.room === point.room)
                && wallRiserAtVolumeFace(placement, volume);
            });
          if (adjacentWallRiser) continue;
          // 2026-10-26 DEC-2026-10-26-R02：沿柜体面敷设的管段不计入“在柜内”长度——面贴合 ≠ 穿入（与
          // verify-furniture 面接不计重叠同口径）。线型模型中墙为线、柜贴线建模，墙内管（如 w_mb_east
          // 墙内联络管沿墙线 x=4.20 走）中心线恒等于柜面时，管在墙内、柜在室内，墙体隔开两者，并非
          // 穿柜；只有中心线真正进入箱体内部的段才计。
          const onFace = (v: number, min: number, max: number) => Math.abs(v - min) < 0.005 || Math.abs(v - max) < 0.005;
          const runsAlongFace =
            (Math.abs(b.x - a.x) < 1e-12 && onFace(a.x, volume.bounds.minX, volume.bounds.maxX)) ||
            (Math.abs(b.z - a.z) < 1e-12 && onFace(a.z, volume.bounds.minZ, volume.bounds.maxZ)) ||
            (Math.abs(bY - aY) < 1e-12 && onFace(aY, volume.bounds.minY, volume.bounds.maxY));
          if (runsAlongFace) continue;
          const interval = segmentBoxInterval({ ...a, y: aY }, { ...b, y: bY }, volume.bounds, radius);
          if (!interval) continue;
          const segmentLength = Math.hypot(b.x - a.x, bY - aY, b.z - a.z);
          insideRun += (interval[1] - interval[0]) * segmentLength;
        }
        if (route.layer === 'water_supply' || route.layer === 'drainage') {
          const terminalInside = ([route.from, route.to] as const).filter((endpoint, endpointIndex) => {
            if (typeof endpoint !== 'string') return false;
            const point = sources.plumbing.find((candidate) => candidate.id === endpoint);
            if (!point || (volume.room && point.room !== volume.room)) return false;
            const plan = pointPlan(point, sources);
            if (!plan) return false;
            const y = (endpointIndex === 0 ? route.from_height : route.to_height) ?? sources.plumbingHeights?.get(point.id) ?? point.height ?? layer?.height ?? 0;
            return pointBoxDistance({ x: plan.x, z: plan.z, y }, volume.bounds) <= 0.45;
          }).length;
          insideRun = Math.max(0, insideRun - 0.45 * terminalInside);
        }
        // Ignore a brief device termination into a furnishing; a route spending
        // at least 0.25m inside casework/appliance requires an explicit service path.
        if (insideRun >= 0.25) collisions.set(volume.id, insideRun);
      }
      for (const [furnitureId, insideRun] of collisions) {
        const declaredCrossing = route.furniture_crossings?.includes(furnitureId) === true;
        add(result, {
          ...issue(
            declaredCrossing ? 'warning' : route.status === 'confirmed' ? 'error' : 'warning',
            'route_furniture_collision',
            declaredCrossing
              ? `Route ${route.id} envelope runs ${insideRun.toFixed(2)}m inside furnishing ${furnitureId}; explicitly declared furniture_crossings (design enclosure/service path, verify on site)`
              : `Route ${route.id} envelope runs ${insideRun.toFixed(2)}m inside furnishing ${furnitureId}; declare a service chase/open niche or reroute outside the furnishing`,
            route.id),
          ...(isRequirementLike || declaredCrossing ? { category: 'envelope_approximation' as const } : {}),
        });
      }
    }
    if (ceiling.length && CEILING_CARRIED_LAYERS.has(route.layer)
      && !(isFloorBranch && points.some((point) => (point.y ?? layer?.height ?? 0) <= SUPPORT_FLOOR_BAND_MAX))) {
      // (D) DEC-2026-10-06-R5：只有吊顶承载层参与「低于吊顶完成面」比较；
      // water_supply / drainage 走地面垫层，与吊顶完成面无可比性，整体退出本比较（见 CEILING_CARRIED_LAYERS 注释的授权全引）。
      // floor_branch(_candidate) 只有实际落入地面支持带时才退出本比较；缺少地面点的误标路线仍走正常检查。
      // 起降及空间段仍由下方 3D unsupported_span 依托检查，不能因此获得开放空间豁免。
      const roomHeights = new Map((context.layout?.rooms ?? []).map((room) => [room.id, room.height]));
      // 同一「路线 × 吊顶分区」只报一次：否则一条 8 段的路线能刷出 8 条同文告警，
      // 把真正需要看的信号淹掉。去重不降级——severity 仍是 warning，条数只是汇报口径。
      const reportedZones = new Set<string>();
      for (const zone of ceiling) {
        if (zone.edge_ledge) continue; // 双眼皮台阶薄板无封闭空腔，不作完成面比较（见 types.ts edge_ledge）
        // 2026-10-04 A1：不再要求 zone.height 存在（那会让本规则对 17 条 drop/aluminum 区
        // 永久静默）；实心区按 thickness 反算完成面，见 ceilingSurfaceY 的口径说明。
        if (!zone.area) continue;
        // Use the same rounded/concave outline that is rendered. Treating
        // every area as an axis-aligned rectangle reports routes that only
        // pass through a rounded-away corner, and checking vertices alone
        // misses a route whose endpoints are outside but whose run crosses a
        // ceiling band.
        const footprint = ceilingFootprint(zone);
        if (!footprint) continue;
        const surfaceY = ceilingSurfaceY(zone, roomHeights.get(zone.room) ?? 2.8);
        if (surfaceY === undefined) continue;
        const solid = isSolidCeilingZone(zone);
        const outerHalfHeight = routeHalfExtents(route).y;
        let breachDepth = 0;
        let aboveDepth = 0;
        const measurePoint = (point: Point): void => {
          if (!pointInFootprint(point, footprint)) return;
          const centerY = point.y ?? layer?.height ?? 0;
          if (solid) breachDepth = Math.max(breachDepth, surfaceY - (centerY - outerHalfHeight));
          else aboveDepth = Math.max(aboveDepth, centerY + outerHalfHeight - surfaceY);
        };
        for (const point of points) measurePoint(point);
        // Sample the full centerline through a ceiling footprint. The outside
        // envelope includes pipe diameter and any declared insulation.
        for (let i = 1; i < points.length; i += 1) {
          const a = points[i - 1], b = points[i];
          const aY = a.y ?? layer?.height ?? 0, bY = b.y ?? layer?.height ?? 0;
          const length = Math.hypot(b.x - a.x, bY - aY, b.z - a.z);
          const steps = Math.max(1, Math.ceil(length / 0.05));
          for (let step = 1; step < steps; step += 1) {
            const t = step / steps;
            measurePoint({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: aY + (bY - aY) * t });
          }
        }
        const violationKind = solid && breachDepth > 1e-9 ? 'below' : !solid && aboveDepth > 1e-9 ? 'above' : undefined;
        if (!violationKind) continue;
        const key = `${zone.id}:${violationKind}`;
        if (reportedZones.has(key)) continue;
        reportedZones.add(key);
        add(result, issue(
          'warning',
          'ceiling_clearance_unverified',
          solid
            ? `Route ${route.id} outside envelope extends ${(breachDepth * 1000).toFixed(0)}mm below the finished ceiling surface of ${zone.id} (${surfaceY.toFixed(2)}m) inside its footprint`
            : `Route ${route.id} outside envelope extends ${(aboveDepth * 1000).toFixed(0)}mm above ceiling zone ${zone.id} (${surfaceY.toFixed(2)}m)`,
          route.id,
        ));
      }
    }
    // (f) 飞线依托检查：吊顶承载层的每段按 0.1m 的实际3D长度采样，样本必须落在至少一类依托上——
    // 吊顶空腔内（实心分区 footprint 且 ≥ 完成面）、贴墙 ≤0.25m（含穿墙段：穿墙样本到墙段距离≈0，
    // 声明缺口由 penetration_missing 独立负责，不在此重复计费）、垫层内 ≤0.35m，或显式声明的管卡/支架站。
    // 长竖降必须贴实体墙/在吊顶腔或垫层中。已声明 sill_crossings 的台体内（sill..sill+height）同属依托：
    // 管穿在台体里，与穿墙段同理；未声明的台体内不算（bay_sill_collision 负责显形）。
    // 无依托连续 ≥0.3m 即报；每条路线只报最长一段 + 缺口统计。
    if (context.layout && CEILING_CARRIED_LAYERS.has(route.layer) && points.length >= 2) {
      const layerHeight = layer?.height ?? 0;
      const supportedAt = (p: Point): boolean => {
        const y = p.y ?? layerHeight;
        if (y <= SUPPORT_FLOOR_BAND_MAX) return true;
        for (const station of supportStations) {
          if (Math.abs(y - station.y) <= SUPPORT_STATION_RADIUS_M
            && Math.hypot(p.x - station.x, p.z - station.z) <= SUPPORT_STATION_RADIUS_M + 1e-9) return true;
        }
        for (const zone of supportCeilingZones) {
          if (y >= zone.surfaceY - 1e-9 && pointInFootprint(p, zone.footprint)) return true;
        }
        for (const bay of context.baySills ?? []) {
          if (!declaredSills.has(bay.id) || bay.outline.length < 3 || !(bay.height > 0)) continue;
          if (y >= bay.sill - 1e-9 && y <= bay.sill + bay.height + 1e-9 && pointInFootprint(p, bay.outline)) return true;
        }
        // 显式声明在设备/井体包络内穿行（如烟管在装饰罩、烟道井内）：包络即依托，
        // 与 sill_crossings 同口径；未声明仍由 unsupported_span 显形。
        for (const volume of context.furnitureVolumes ?? []) {
          if (!route.furniture_crossings?.includes(volume.id)) continue;
          if (p.x >= volume.bounds.minX - 1e-9 && p.x <= volume.bounds.maxX + 1e-9
            && p.z >= volume.bounds.minZ - 1e-9 && p.z <= volume.bounds.maxZ + 1e-9
            && y >= volume.bounds.minY - 1e-9 && y <= volume.bounds.maxY + 1e-9) return true;
        }
        for (const chord of supportWallChords) {
          if (y > chord.height + 1e-9) continue;
          if (pointSegmentDistance(p, chord) > SUPPORT_HUG_DISTANCE) continue;
          const along = alongValue(p, chord.axis);
          const opening = chord.openings.find((span) => along >= span.from - 1e-8 && along <= span.to + 1e-8);
          if (opening && (opening.top === undefined || y <= opening.top + 1e-9)) continue;
          return true;
        }
        return false;
      };
      let worst: { run: number; from: Point; to: Point; y: number; kind: 'horizontal' | 'diagonal' | 'vertical' } | undefined;
      let gapCount = 0;
      let totalUnsupported = 0;
      // (f) 设备接线段位次：默认末段（points 最后一段）；若末段是纯竖直/短 jog（≤0.3m 的到位步），
      // 设接线段是倒数第二段（横移到位点/下引点上方的那一跨）。首段对称（from 侧设备起升）。
      const planarOf = (i: number): number => Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
      let tailIdx = points.length - 1;
      if (tailIdx >= 2 && planarOf(tailIdx) <= 0.3) tailIdx -= 1;
      // 记一个连续无依托区间：run 取「首末无依托样本间距」（严格下界，两侧过渡半步不计），
      // 遇到有依托样本即收口——否则墙/吊顶中段的依托会被首末两端并成一个大缺口，把真依托也计成飞线。
      const closeGap = (from: Point, to: Point, run: number, kind: 'horizontal' | 'diagonal' | 'vertical'): void => {
        if (run < SUPPORT_MIN_UNSUPPORTED_RUN) return;
        gapCount += 1;
        totalUnsupported += run;
        if (!worst || run > worst.run) worst = { run, from, to, y: ((from.y ?? 0) + (to.y ?? 0)) / 2, kind };
      };
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1], b = points[i];
        const planar = Math.hypot(b.x - a.x, b.z - a.z);
        const aY = a.y ?? layerHeight, bY = b.y ?? layerHeight;
        const vertical = Math.abs(bY - aY);
        const isVertical = planar <= SUPPORT_VERTICAL_PLANAR;
        const segmentLength = isVertical ? vertical : Math.hypot(planar, vertical);
        if (segmentLength <= 1e-9) continue;
        // (f) 首末段设备接线段：见 SUPPORT_FIXTURE_TAIL_MAX 注释的口径与三重约束
        const meanY = (aY + bY) / 2;
        if (!isVertical && planar <= SUPPORT_FIXTURE_TAIL_MAX
          && meanY >= SUPPORT_SOFFIT_BAND_MIN && meanY <= SUPPORT_SOFFIT_BAND_MAX
          && ((i === tailIdx && typeof route.to === 'string') || (i === 1 && typeof route.from === 'string'))) continue;
        const steps = Math.max(1, Math.ceil(segmentLength / SUPPORT_SAMPLE_STEP));
        const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: aY + (bY - aY) * t });
        let runStart = -1;
        const stepLen = segmentLength / steps;
        const kind = isVertical ? 'vertical' : vertical > 1e-6 ? 'diagonal' : 'horizontal';
        for (let s = 0; s <= steps; s += 1) {
          if (!supportedAt(at(s / steps))) {
            if (runStart < 0) runStart = s;
          } else if (runStart >= 0) {
            closeGap(at(runStart / steps), at((s - 1) / steps), (s - 1 - runStart) * stepLen, kind);
            runStart = -1;
          }
        }
        if (runStart >= 0) closeGap(at(runStart / steps), at(steps / steps), (steps - runStart) * stepLen, kind);
      }
      if (worst) {
        const gapNote = gapCount > 1 ? `; ${gapCount} unsupported gaps totalling ${totalUnsupported.toFixed(2)}m` : '';
        const span = worst.kind === 'horizontal'
          ? `from (${worst.from.x.toFixed(2)},${worst.from.z.toFixed(2)}) to (${worst.to.x.toFixed(2)},${worst.to.z.toFixed(2)}) at ${worst.y.toFixed(2)}m`
          : `${worst.kind} segment from (${worst.from.x.toFixed(2)},${(worst.from.y ?? 0).toFixed(2)},${worst.from.z.toFixed(2)}) to (${worst.to.x.toFixed(2)},${(worst.to.y ?? 0).toFixed(2)},${worst.to.z.toFixed(2)})`;
        add(result, {
          ...issue(route.status === 'confirmed' ? 'error' : 'warning', 'unsupported_span',
            `Route ${route.id} flies unsupported for ${worst.run.toFixed(2)}m ${span}; runs must stay inside a ceiling cavity, hug a wall, pass through a wall, or lie in the floor screed${gapNote}`,
            route.id),
          category: isRequirementLike ? 'envelope_approximation' : 'must_fix_before_briefing',
        });
      }
    }
    // 梁碰撞：只有 status: confirmed 且带 reference_beam_bottom_y 的约束才构成硬碰撞（inferred/pending 仅走 reference_constraint_uncertain 提醒）
    if (isPhysicalBoxRoute(route, points)) {
      for (const ref of context.referenceConstraints ?? []) {
        if (ref.status !== 'confirmed' || ref.reference_beam_bottom_y === undefined) continue;
        const beamBottom = ref.reference_beam_bottom_y;
        const minX = Math.min(ref.range.x1, ref.range.x2), maxX = Math.max(ref.range.x1, ref.range.x2);
        const minZ = Math.min(ref.range.z1, ref.range.z2), maxZ = Math.max(ref.range.z1, ref.range.z2);
        const half = routeHalfExtents(route);
        const inRange = (p: Point) => p.x + half.x >= minX && p.x - half.x <= maxX && p.z + half.z >= minZ && p.z - half.z <= maxZ;
        const hitsBeam = points.slice(1).some((next, index) => {
          const previous = points[index];
          const length = Math.hypot(next.x - previous.x, (next.y ?? layer?.height ?? 0) - (previous.y ?? layer?.height ?? 0), next.z - previous.z);
          const steps = Math.max(1, Math.ceil(length / 0.05));
          for (let step = 0; step <= steps; step += 1) {
            const t = step / steps;
            const point = {
              x: previous.x + (next.x - previous.x) * t,
              z: previous.z + (next.z - previous.z) * t,
              y: (previous.y ?? layer?.height ?? 0) + ((next.y ?? layer?.height ?? 0) - (previous.y ?? layer?.height ?? 0)) * t,
            };
            if (point.y + half.y > beamBottom && inRange(point)) return true;
          }
          return false;
        });
        if (hitsBeam) add(result, issue('error', 'beam_collision', `Route ${route.id} passes above confirmed beam bottom ${beamBottom}m within reference constraint ${ref.id}`, route.id));
      }
    }
  }

  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
    const a = boxes[i], b = boxes[j];
    if (!a.box || !b.box || !boxesOverlap(a.box, b.box) || a.points.length < 2 || b.points.length < 2) continue;
    // Same-layer cable/conduit runs may intentionally share a declared tray or trunk;
    // gravity water and condensate runs remain checked against each other.
    if (a.route.layer === b.route.layer && !['water_supply', 'drainage', 'condensate'].includes(a.route.layer)) continue;
    // DEC-2026-10-17-R16 共槽/汇流声明：任一侧声明 shared_trunk_with 即视为同一根管的
    // 合并段（三通/同立管），不是碰撞。声明对是否属实由 review 与量房判定。
    const hasCondensate = a.route.layer === 'condensate' || b.route.layer === 'condensate';
    const condensatePair = a.route.layer === 'condensate' && b.route.layer === 'condensate';
    const declaredSharedTrunk = !hasCondensate && ((a.route.shared_trunk_with ?? []).includes(b.route.id)
      || (b.route.shared_trunk_with ?? []).includes(a.route.id));
    const junctionConnection = condensatePair ? explicitJunctionConnection(config, a.route, b.route) : undefined;
    const sharedEndpointIds = [a.route.from, a.route.to].filter((endpoint): endpoint is string => typeof endpoint === 'string'
      && (b.route.from === endpoint || b.route.to === endpoint));
    let collision: { aSegment: number; bSegment: number; distance: number; approximate: boolean; clearanceOnly: boolean } | undefined;
    let junctionOverlap: { aSegment: number; bSegment: number; distance: number; id: string } | undefined;
    let declaredOverlap: { aSegment: number; bSegment: number; distance: number } | undefined;
    for (let ai = 1; ai < a.points.length && !collision; ai += 1) for (let bi = 1; bi < b.points.length; bi += 1) {
      const nearest = closestSegmentDistance3d(a.points[ai - 1], a.points[ai], b.points[bi - 1], b.points[bi]);
      const envelopeRelation = segmentEnvelopeRelation(a.route, a.points[ai - 1], a.points[ai], b.route, b.points[bi - 1], b.points[bi]);
      // Round-to-round centerline contact is definitive. Round-to-duct contact
      // uses the duct's actual axis-aligned outside envelope below; a spherical
      // maximum-radius proxy creates false clashes near duct corners.
      const bothRound = !routeIsRectangular(a.route) && !routeIsRectangular(b.route);
      const roundRadius = routeEnvelopeRadius(a.route) + routeEnvelopeRadius(b.route);
      const definiteCenterlineCollision = bothRound && nearest.distance <= Math.max(0.001, roundRadius) && a.centerlineComplete && b.centerlineComplete;
      const relation = definiteCenterlineCollision ? { overlap: true, clearance: 0, approximate: false } : envelopeRelation;
      const clearanceOnly = !relation.overlap && relation.approximate && relation.clearance < 0.03;
      if (!relation.overlap && !clearanceOnly) continue;
      if (junctionConnection && overlapConfinedToJunction(
        a.route, a.points[ai - 1], a.points[ai],
        b.route, b.points[bi - 1], b.points[bi],
        junctionConnection.junction,
      )) {
        junctionOverlap ??= { aSegment: ai, bSegment: bi, distance: nearest.distance, id: junctionConnection.junction.id };
        continue;
      }
      const sharedConnectionIsLocal = !hasCondensate && sharedEndpointIds.some((id) => {
        const aEndpointIndex = a.route.from === id ? 0 : 1;
        const bEndpointIndex = b.route.from === id ? 0 : 1;
        return distanceAlongRouteFromEndpoint(a.points, ai, nearest.s, aEndpointIndex) <= 0.20
          && distanceAlongRouteFromEndpoint(b.points, bi, nearest.t, bEndpointIndex) <= 0.20;
      });
      if (sharedConnectionIsLocal) continue;
      if (declaredSharedTrunk) {
        declaredOverlap ??= { aSegment: ai, bSegment: bi, distance: nearest.distance };
        break;
      }
      collision = { aSegment: ai, bSegment: bi, distance: nearest.distance, approximate: relation.approximate, clearanceOnly };
      break;
    }
    if (!collision) {
      if (junctionOverlap) add(result, {
        ...issue('warning', 'route_overlap_declared_trunk', `MEP route envelopes overlap only inside declared condensate wye ${junctionOverlap.id}: ${a.route.id} segment #${junctionOverlap.aSegment} / ${b.route.id} segment #${junctionOverlap.bSegment} (centerline distance ${junctionOverlap.distance.toFixed(3)}m); verify fitting and access on survey day`, a.route.id, b.route.id),
        category: 'envelope_approximation' as const,
      });
      else if (declaredOverlap) add(result, {
        ...issue('warning', 'route_overlap_declared_trunk', `MEP route envelopes overlap on a DECLARED shared trunk: ${a.route.id} segment #${declaredOverlap.aSegment} / ${b.route.id} segment #${declaredOverlap.bSegment} (centerline distance ${declaredOverlap.distance.toFixed(3)}m); merge pairing must be verified on survey day`, a.route.id, b.route.id),
        category: 'envelope_approximation' as const,
      });
      continue;
    }
    const bothAir = (a.route.layer === 'supply_air' && b.route.layer === 'return_air') || (a.route.layer === 'return_air' && b.route.layer === 'supply_air');
    const sameIndoorAnchor = bothAir && typeof a.route.from === 'string' && a.route.from === b.route.from && a.route.from.startsWith('indoor_');
    const requirementLike = [a.route, b.route].some((route) => route.source_status === 'design_requirement' || route.route_kind === 'requirement' || route.route_kind === 'candidate');
    const bothConfirmed = a.route.status === 'confirmed' && b.route.status === 'confirmed' && a.complete && b.complete && !requirementLike && !collision.approximate && !collision.clearanceOnly;
    const level = bothConfirmed ? 'error' : 'warning';
    const code = sameIndoorAnchor && !collision.clearanceOnly ? 'supply_return_overlap' : collision.clearanceOnly ? 'route_clearance_unverified' : 'route_overlap';
    add(result, {
      ...issue(level, code,
        collision.clearanceOnly
          ? `MEP route envelopes have an approximate clearance below 0.03m: ${a.route.id} segment #${collision.aSegment} / ${b.route.id} segment #${collision.bSegment}; verify the duct section and install elevation`
          : `MEP route envelopes ${collision.approximate ? 'may overlap (section/elevation is approximate)' : 'overlap'}: ${a.route.id} segment #${collision.aSegment} / ${b.route.id} segment #${collision.bSegment} (centerline distance ${collision.distance.toFixed(3)}m)`,
        a.route.id, b.route.id),
      ...(requirementLike || sameIndoorAnchor || collision.approximate ? { category: 'envelope_approximation' as const } : {}),
    });
  }

  for (const hole of config.alteration_penetrations ?? []) {
    if (!context.layout) continue;
    const item = resolved.routes.find((candidate) => candidate.route.id === hole.route_id);
    if (!item || item.unresolved.length > 0 || item.points.length < 2) {
      add(result, issue('error', 'alteration_penetration_unresolved', `Alteration penetration ${hole.id} canonical route ${hole.route_id} is unresolved`, hole.route_id));
      continue;
    }
    const wall = context.layout?.walls.find((candidate) => candidate.id === hole.wall);
    if (!wall) {
      add(result, issue('error', 'alteration_penetration_wall_unknown', `Alteration penetration ${hole.id} references unknown wall ${hole.wall}`, hole.route_id));
      continue;
    }
    const derived = deriveMepPenetrationPoint(item.points, wall);
    if (!('point' in derived)) {
      add(result, issue('error', 'alteration_penetration_unresolved', `Alteration penetration ${hole.id} cannot derive a unique crossing on ${hole.wall}: ${derived.diagnostic}`, hole.route_id));
      continue;
    }
    const routeY = routeElevationAtPlanPoint(item.points, derived.point);
    if (routeY !== undefined && Math.abs(routeY - hole.height) > 0.05) {
      add(result, issue('warning', 'alteration_penetration_height_mismatch', `Alteration penetration ${hole.id} declares h=${hole.height.toFixed(2)}m but route ${hole.route_id} crosses at h=${routeY.toFixed(2)}m`, hole.route_id));
    }
  }

  for (const ref of context.referenceConstraints ?? []) {
    if (ref.status === 'confirmed') continue;
    add(result, issue('warning', 'reference_constraint_uncertain', `Reference constraint ${ref.id} is uncertain and not treated as confirmed collision: ${ref.reason ?? 'survey reference only'}`));
  }

  const required = ['refrigerant', 'supply_air', 'return_air', 'condensate', 'power'] as const;
  const powerEndpointEquivalents = hvacPowerEndpointEquivalents(sources);
  for (const anchor of indoorAnchors(sources)) {
    for (const system of required) {
      const layer = system === 'power' ? 'strong_power' : system;
      const powerId = `power_${anchor.id.slice('indoor_'.length)}`;
      const powerEndpoint = powerEndpointEquivalents.get(powerId);
      const present = config.routes.some((route) => (route.layer === layer && (routeHasEndpoint(route, anchor.id) || route.served_indoor === anchor.id)) || (
        system === 'power' && route.layer === 'strong_power' && (
          routeHasEndpoint(route, powerId) || (powerEndpoint !== undefined && routeHasEndpoint(route, powerEndpoint))
        )
      ));
      if (!present) add(result, issue('warning', 'hvac_coverage_missing', `HVAC coverage missing ${system} relation for ${anchor.id}`, anchor.id));
    }
  }
  result.counts.errors = result.errors.length;
  result.counts.warnings = result.warnings.length;
  // (e) 分桶统计覆盖 errors + warnings：三桶 count 之和 == finding 总数（含 error）。
  result.categories = summarizeCategories([...result.errors, ...result.warnings]);
  return result;
}

export function lintLevel(result: MepLintResult): 'error' | 'warning' | 'ok' { return result.errors.length ? 'error' : result.warnings.length ? 'warning' : 'ok'; }
