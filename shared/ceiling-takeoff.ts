/**
 * 吊顶算量子系统（独立于房间面积近似口径）。
 *
 * 背景：`server/budget-calculator.ts` 的 `area: 'ceiling'` 一直按**房间面积**汇总木工人工
 * （11 个房间 bbox ≈ 142.92 ㎡），把没有吊顶的平顶、电梯井、入户花园都计了费。本模块改为
 * 按 `config/model/envelope/ceiling.yaml` 的**逐分区声明**实算，几何口径与
 * `shared/render/CeilingZoneBuilder.ts` 严格一致（同一个圆角/阴角规则），所以
 * 「3D 看到的吊顶」和「算出来的量」永远是同一份数据。
 *
 * 铁律：
 * - **禁止推断**：工艺/计价类别（trade）只能来自 yaml 显式声明，缺失时只按渲染类型回退，
 *   永远不靠 id 命名猜「这是窗帘盒/晾衣架」——归不了的进 `unclassifiedZoneIds` 显形。
 * - **不静默丢弃**：没有 area/thickness 的、几何非法的、无法归类的分区全部进显式清单。
 * - **不四舍五入**：数量保持原始浮点（只有金额才 round，见 budget-calculator.ts），
 *   由调用方/测试用容差断言。
 * - 本模块**不 import three**：server 运行时不需要 WebGL，浏览器与 CLI 共用同一份口径。
 */

import type { CeilingZone } from './types.js';
import { resolveCeilingFrame, type ResolvedCeilingFrame } from './ceiling-frame.js';
import { materializeCeilingBays, resolveCeilingBays } from './ceiling-bay.js';
import { interpretCeilingFrameSides, type CeilingSideReading } from './ceiling-semantics.js';
import type { CeilingFrameSide } from './ceiling-frame.js';

/**
 * 计价形态（DEC-2026-10-08-C12）：同一个 `drop` 渲染类型下，「边吊」按**米**计价、
 * 「满吊平顶」按**㎡**计价，单价差一倍以上（本案 160 元/米 vs 155 元/㎡）。
 * 只声明在 yaml 里，代码只读不推断——猜错的代价是总额差上千元。
 */
export const CEILING_PRICING_FORMS = ['edge_drop', 'flat'] as const;
export type CeilingPricingForm = (typeof CEILING_PRICING_FORMS)[number];

/** 工艺/计价类别：与渲染类型（drop/integrated/aluminum_buckle）是两回事。 */
export const CEILING_TRADE_CLASSES = ['gypsum_board', 'aluminum_buckle', 'curtain_box', 'drying_rack'] as const;
export type CeilingTradeClass = (typeof CEILING_TRADE_CLASSES)[number];

export const isCeilingTradeClass = (value: unknown): value is CeilingTradeClass =>
  typeof value === 'string' && (CEILING_TRADE_CLASSES as readonly string[]).includes(value);

/**
 * 铝扣板饰面的光泽档（`buckle_panel.gloss`）：哑光 / 缎光 / 亮光。
 * 是采购口径（业主 2026-12-05 裁定厨卫三区统一哑光白），渲染只按档取 PBR 参数，不反推。
 */
export const CEILING_PANEL_GLOSSES = ['matte', 'satin', 'gloss'] as const;
export type CeilingPanelGloss = (typeof CEILING_PANEL_GLOSSES)[number];

/** 渲染侧认可的实心吊顶类型；与 CeilingZoneBuilder 的 SOLID_TYPES 同源（此处不 import three）。 */
const SOLID_CEILING_TYPES = new Set(['drop', 'integrated', 'aluminum_buckle']);

const CORNERS = ['nw', 'ne', 'se', 'sw'] as const;
type Corner = (typeof CORNERS)[number];

/** 圆角切掉的材料 = r²(1 − π/4)；阴角加出的材料同形（见 CeilingZoneBuilder 弧心推导）。 */
const CORNER_AREA_K = 1 - Math.PI / 4;

const EPS = 1e-9;

/**
 * 吊顶分区完成面底标高的唯一计算：默认 = 房间板高 − 分区厚度；声明 `bottom` 时取该完成面盒底。
 * 算量、渲染与家具屏风顶解算共用；缺厚度/非法房高即抛，不发明默认值。
 *
 * 薄盒不变量（fail-closed，2026-12-10 主卧薄窗帘盒）：声明 `bottom` 时必须同时声明 `host_top`
 * （宿主顶板底），且 `bottom + thickness == host_top`（容差 1e-6，浮点比较）。盒顶必须贴宿主顶板底，
 * 不贴即报错——防止只改 bottom 忘了厚度、或盒顶悬空/穿顶却无人发现。未声明 `bottom` 的分区跳过
 * 本检查，行为与改前完全一致。
 */
export function ceilingZoneBottomY(
  zone: Pick<CeilingZone, 'thickness'> & Partial<Pick<CeilingZone, 'bottom' | 'host_top'>>,
  roomHeight: number,
): number {
  if (!Number.isFinite(roomHeight)) throw new Error(`吊顶房间板高必须是有限数（收到 ${String(roomHeight)}）`);
  if (zone.thickness === undefined || !Number.isFinite(zone.thickness) || zone.thickness <= 0) {
    throw new Error(`吊顶分区 thickness 必须是有限正数（收到 ${String(zone.thickness)}）`);
  }
  if (zone.bottom !== undefined) {
    if (!Number.isFinite(zone.bottom)) throw new Error(`吊顶分区 bottom 必须是有限数（收到 ${String(zone.bottom)}）`);
    if (zone.host_top === undefined || !Number.isFinite(zone.host_top)) {
      throw new Error(`吊顶分区声明了 bottom=${zone.bottom} 却未声明有限数 host_top（盒顶贴顶不可校验，拒绝出图）`);
    }
    if (Math.abs(zone.bottom + zone.thickness - zone.host_top) > 1e-6) {
      throw new Error(
        `吊顶分区 bottom+thickness 必须等于 host_top：${zone.bottom}+${zone.thickness}=${zone.bottom + zone.thickness} ≠ ${zone.host_top}`,
      );
    }
    if (zone.bottom >= zone.host_top) {
      throw new Error(`吊顶分区 bottom 必须低于 host_top：${zone.bottom} >= ${zone.host_top}`);
    }
    return zone.bottom;
  }
  return roomHeight - zone.thickness;
}

/** 带 eps 的向上取整：1.5/0.3 在浮点下是 5.000000000000001，裸 Math.ceil 会多算一块板。 */
const ceilEps = (value: number): number => Math.ceil(value - EPS);

export interface CeilingTakeoffZone {
  id: string;
  room: string;
  /** 渲染类型（决定几何）：drop / integrated / aluminum_buckle。 */
  type: string;
  /** 计价形态：edge_drop（边吊，按米）/ flat（满吊平顶，按㎡）。未声明为 null 并进 unclassifiedPricingFormIds。 */
  pricing_form: CeilingPricingForm | null;
  /** 工艺/计价类别；无法归类时为 null（并进 unclassifiedZoneIds）。 */
  trade: CeilingTradeClass | null;
  /** trade 来自 yaml 显式声明（true）还是按渲染类型回退（false）。 */
  tradeDeclared: boolean;
  thickness: number;
  /** 完成面标高 = 房间净高 − thickness；与 shared/mep-hvac-lint.ts 的 ceilingSurfaceY 同口径。 */
  bottomY: number;
  /** 轴对齐外框面积（未扣圆角/阴角）。 */
  grossAreaM2: number;
  /** 净面积：外框 − 阳角圆角 + 阴角加料。 */
  netAreaM2: number;
  /** 展开面积 = 净面积 + 周长 × 厚度（施工方对石膏板吊顶常按展开报价）。 */
  expandedAreaM2: number;
  perimeterM: number;
  /** 长边长度：窗帘盒等按延长米计价用。 */
  longSideM: number;
  /** 仅 aluminum_buckle：300×300 分格块数（沿 area 最小角起排，边块现场切割）。 */
  panelCount?: number;
  treatments: { rounds: Record<Corner, number>; fillets: Record<Corner, number> } | null;
  /**
   * 框实体分拆（2026-12-26 重构第 1 步）：带体按边吊延长米、台阶环带按㎡，
   * 与旧分区口径（西/北带 edge_drop + 台阶段 flat）同计价语义；netAreaM2
   * 为两者之和，展开面积口径见 shared/ceiling-frame.ts（对账差显形）。
   */
  frame?: {
    bandAreaM2: number; stepAreaM2: number; bandLinearM: number; contourPerimeterM: number;
    /** 语义解释层（第 3 步）：四边读法随内容切换（有风口=空调立面/无风口=双眼皮边吊），算量按解释出标签，量本身不随读法变。 */
    sides: Record<CeilingFrameSide, CeilingSideReading>;
  };
}

export interface CeilingTakeoffClassRollup {
  zones: number;
  netAreaM2: number;
  expandedAreaM2: number;
  perimeterM: number;
  linearM: number;
  panelCount: number;
  /** 行业主口径：供报价时逐项列，别把不同单位混一张表。 */
  pricingUnit: 'sqm' | 'linear_m' | 'panel';
  /** 边吊计价长度（米）：edge_drop 分区的长边之和。 */
  edgeDropLinearM: number;
  /** 边吊净面积（㎡）：edge_drop 分区之和。 */
  edgeDropNetAreaM2: number;
  /** 满吊平顶净面积（㎡）：flat 分区之和。 */
  flatNetAreaM2: number;
}

export interface CeilingTakeoff {
  zones: CeilingTakeoffZone[];
  byRoom: Record<string, number>;
  /** 渲染口径小计（drop / integrated / aluminum_buckle）。 */
  byType: Record<string, number>;
  /** 计价口径小计（gypsum_board / aluminum_buckle / curtain_box / drying_rack）。 */
  byClass: Record<CeilingTradeClass, CeilingTakeoffClassRollup>;
  gypsumBoardM2: number;
  aluminumBuckleM2: number;
  aluminumBucklePanelCount: number;
  curtainBoxM2: number;
  curtainBoxLinearM: number;
  dryingRackM2: number;
  /** 边吊计价长度（米）：edge_drop 分区长边之和。 */
  edgeDropLinearM: number;
  /** 边吊净面积（㎡）：edge_drop 分区之和。与 flatNetAreaM2 相加必须等于 gypsumBoardM2。 */
  edgeDropNetAreaM2: number;
  /** 满吊平顶净面积（㎡）：flat 分区之和。 */
  flatNetAreaM2: number;
  /** 归不进任何 pricing_form 的实心分区：显形，禁止猜。 */
  unclassifiedPricingFormIds: string[];
  totalNetAreaM2: number;
  totalExpandedAreaM2: number;
  totalPerimeterM: number;
  /** 非实心/缺 area 或缺 thickness 的条目（本项目应只有 ac_indoor）。 */
  excludedIds: string[];
  /** 渲染侧会拒绝（几何非法）的条目——图和数必须同时消失，不能只算不建。 */
  invalidZoneIds: string[];
  /** 归不进任何 trade class 的条目：显形，禁止猜。 */
  unclassifiedZoneIds: string[];
  /** 有吊顶声明的房间 id。 */
  roomIdsWithCeiling: string[];
  /** 传入房间表里没有任何吊顶分区的房间（2.80m 原顶）——证明没有 silently skip。 */
  roomIdsWithoutCeiling: string[];
  /** 声明了但房间不在传入房间表里的分区。 */
  unknownRoomZoneIds: string[];
  /** 平面重叠告警（防重复计费）；贴边相接不算重叠。 */
  overlaps: string[];
  /** 重叠面积合计（㎡）：`totalNetAreaM2` 含这部分重复计费，业主裁定分区边界后归零。 */
  overlapAreaM2: number;
}

export interface CeilingTakeoffRoom {
  id: string;
  height?: number;
}

interface ResolvedTreatment {
  radii: Record<Corner, number>;
  fillets: Record<Corner, number>;
  netAreaM2: number;
  perimeterM: number;
}

/**
 * 与 `CeilingZoneBuilder.resolveCornerRadii` / `resolveConcaveFillets` 同规则地解析角部处理，
 * 并给出解析化的净面积与周长（几何非法返回 null，调用方按「渲染侧也不会有这个分区」处理）。
 */
function resolveTreatment(
  x1: number, z1: number, x2: number, z2: number,
  cornerRadius: number | undefined,
  cornerRadii: Partial<Record<Corner, number>> | undefined,
  concaveFillets: Partial<Record<Corner, number>> | undefined,
  concaveFilletsOpen?: Partial<Record<Corner, Corner>>,
): ResolvedTreatment | null {
  const width = Math.abs(x2 - x1);
  const depth = Math.abs(z2 - z1);
  if (!(width > 0) || !(depth > 0)) return null;
  const radii: Record<Corner, number> = { nw: 0, ne: 0, se: 0, sw: 0 };
  const fillets: Record<Corner, number> = { nw: 0, ne: 0, se: 0, sw: 0 };
  for (const corner of CORNERS) {
    const declaredRound = cornerRadii?.[corner] ?? cornerRadius ?? 0;
    const declaredFillet = concaveFillets?.[corner] ?? 0;
    if (!Number.isFinite(declaredRound) || declaredRound < 0) return null;
    if (!Number.isFinite(declaredFillet) || declaredFillet < 0) return null;
    // 同一个角不能既要阳角圆角又要阴角加料（与 builder 的 resolveConcaveFillets 一致）。
    if (declaredRound > 0 && declaredFillet > 0) return null;
    if (declaredRound > Math.min(width, depth) / 2 + EPS) return null;
    if (declaredFillet > Math.max(width, depth) + EPS) return null;
    // 兼容性规则（与 builder 同源）：凹弧沿非消耗边外延 declaredFillet，外延不得超过
    // 实体在外延轴向的自身尺度——超过即不是本实体的角部处理，而是独立弧条（arc_strip）。
    if (declaredFillet > 0) {
      const mirrored = Boolean(concaveFilletsOpen?.[corner]);
      const inAxisIsX = corner === 'nw' || corner === 'se';
      const extensionExtent = (mirrored ? !inAxisIsX : inAxisIsX) ? width : depth;
      if (declaredFillet > extensionExtent + EPS) return null;
    }
    radii[corner] = declaredRound;
    fillets[corner] = declaredFillet;
  }
  // 方向性边预算（与 builder 一致）：阳角吃两条邻边；凹弧默认吃出边、镜像吃入边，另一切点角外延伸不吃边。
  const filletOn = (key: Corner, edge: 'in' | 'out'): number => {
    if (fillets[key] <= 0) return radii[key];
    const mirrored = Boolean(concaveFilletsOpen?.[key]);
    return (edge === 'in') === mirrored ? fillets[key] : 0;
  };
  const edgeBudgets: Array<[number, number]> = [
    [filletOn('sw', 'out') + filletOn('se', 'in'), width],
    [filletOn('se', 'out') + filletOn('ne', 'in'), depth],
    [filletOn('ne', 'out') + filletOn('nw', 'in'), width],
    [filletOn('nw', 'out') + filletOn('sw', 'in'), depth],
  ];
  for (const [used, length] of edgeBudgets) {
    if (used > length + EPS) return null;
  }

  let netAreaM2 = width * depth;
  let perimeterM = 2 * (width + depth);
  for (const corner of CORNERS) {
    const r = radii[corner];
    const f = fillets[corner];
    if (r > 0) {
      // 阳角：切掉 r²(1 − π/4)，两条邻边各短 r，换成 πr/2 的弧。
      netAreaM2 -= r * r * CORNER_AREA_K;
      perimeterM += -2 * r + (Math.PI * r) / 2;
    }
    if (f > 0) {
      // 阴角：加料 f²(1 − π/4)，轮廓沿两条邻边各跑出 f 后由 πf/2 的弧接回——
      // 但周长只净增 πf/2：入边长出 f、出边短掉 f，两者抵消（2026-11-16 量价算法审计 C-1：
      // 旧式 `+2f + πf/2` 把两条边都算成 +f，与 builder 的 buildMixedRectangleOutline 轮廓
      // 实测周长差整整 2f/个阴角——北带 +0.60m、西带 +0.30m；弧心/切点走 tangentArc 的
      // 镜像凹弧同理：入边短 f、出边长 f，同样只净增 πf/2）。
      netAreaM2 += f * f * CORNER_AREA_K;
      perimeterM += (Math.PI * f) / 2;
    }
  }
  return { radii, fillets, netAreaM2, perimeterM };
}

function resolveArcStripTreatment(arc: NonNullable<CeilingZone['arc_strip']>): ResolvedTreatment | null {
  const sweepDeg = arc.end_deg - arc.start_deg;
  if (![...arc.center, arc.inner_radius, arc.outer_radius, arc.start_deg, arc.end_deg].every(Number.isFinite)) return null;
  if (arc.inner_radius < 0 || arc.outer_radius <= arc.inner_radius || sweepDeg <= 0 || sweepDeg > 360) return null;
  if (arc.orientation !== undefined && arc.orientation !== 'horizontal' && arc.orientation !== 'vertical') return null;
  const sweep = (sweepDeg * Math.PI) / 180;
  return {
    radii: { nw: 0, ne: 0, se: 0, sw: 0 },
    fillets: { nw: 0, ne: 0, se: 0, sw: 0 },
    netAreaM2: 0.5 * (arc.outer_radius ** 2 - arc.inner_radius ** 2) * sweep,
    perimeterM: (arc.outer_radius + arc.inner_radius) * sweep + 2 * (arc.outer_radius - arc.inner_radius),
  };
}

/**
 * 波浪双弧边（机制移植自 master 9769d463，2026-12-26 客房波浪恢复）：分区矩形的
 * 一条长边（south/north）改为双圆弧 S 形边界，两端切线水平、拐点居中。`from`/`to`
 * 为波浪段西/东端边界距该边向分区内缩进的距离（米，0≤值≤分区进深）；边界缩进量
 * 沿 x 按双弧插值：半程圆弧半径 R=((dx/2)²+(dΔ/2)²)/(dΔ)（dΔ=|to−from|），
 * 波浪段面积缩减 = dx×(from+to)/2（S 对称，平均缩进恰为两端均值），
 * 弧长 = 2R·θ、θ=2·asin(半程弦长/2R)。
 * `start`（本分支扩展，master 无此字段时为 0）：波浪段自西缘起算的偏移（米），
 * 波浪段跑 start→东缘，start 以西该边保持 from 缩进的直边。客房主带+波浪段合并
 * 为单分区时用它避开百叶功能段，且不与邻区重叠双算。
 * 渲染（CeilingZoneBuilder）、算量、MEP footprint 共用本组函数，禁止各写一套。
 */
export interface CeilingWaveEdge { edge: 'south' | 'north'; from: number; to: number; start?: number }
export function ceilingWaveRadius(dx: number, delta: number): number {
  const d = Math.abs(delta); if (!(dx > 0) || !(d > 0)) return Infinity;
  return ((dx / 2) ** 2 + (d / 2) ** 2) / d;
}
export function ceilingWaveArcLength(dx: number, delta: number): number {
  const d = Math.abs(delta); if (!(dx > 0)) return 0; if (!(d > 0)) return dx;
  const r = ceilingWaveRadius(dx, d);
  const chord = Math.hypot(dx / 2, d / 2);
  return 2 * r * 2 * Math.asin(Math.min(1, chord / (2 * r)));
}
/** t∈[0,1] 处缩进量（双弧 S 插值，两端斜率 0、拐点 t=0.5）。dx 为波浪段宽。 */
export function ceilingWaveOffset(wave: CeilingWaveEdge, dx: number, t: number): number {
  const delta = wave.to - wave.from;
  if (!(dx > 0) || delta === 0) return wave.from;
  const r = ceilingWaveRadius(dx, delta);
  const s = (u: number) => (r - Math.sqrt(Math.max(0, r * r - (u * dx) ** 2))) / Math.abs(delta);
  const frac = t <= 0.5 ? s(t) : 1 - s(1 - t);
  return wave.from + delta * frac;
}
/** 波浪分区平面轮廓（采样折线，sw→se→ne→nw 序与 buildMixedRectangleOutline 一致）。 */
export function ceilingWaveOutline(x1: number, z1: number, x2: number, z2: number, wave: CeilingWaveEdge, steps = 24): Array<{ x: number; z: number }> {
  const start = wave.start ?? 0;
  const segX1 = x1 + start;
  const dx = x2 - segX1;
  const pts: Array<{ x: number; z: number }> = [];
  const southZ = (t: number) => z2 - ceilingWaveOffset(wave, dx, t);
  const northZ = (t: number) => z1 + ceilingWaveOffset(wave, dx, t);
  if (wave.edge === 'south') {
    if (start > 0) pts.push({ x: x1, z: z2 - wave.from });
    for (let i = 0; i <= steps; i++) { const t = i / steps; pts.push({ x: segX1 + dx * t, z: southZ(t) }); }
    pts.push({ x: x2, z: z1 }, { x: x1, z: z1 });
  } else {
    pts.push({ x: x1, z: z2 }, { x: x2, z: z2 });
    for (let i = steps; i >= 0; i--) { const t = i / steps; pts.push({ x: segX1 + dx * t, z: northZ(t) }); }
    if (start > 0) pts.push({ x: x1, z: z1 + wave.from });
  }
  return pts;
}
export function isValidCeilingWave(wave: CeilingWaveEdge | undefined, width: number, depth: number): boolean {
  if (!wave) return true;
  const start = wave.start ?? 0;
  return (wave.edge === 'south' || wave.edge === 'north')
    && Number.isFinite(wave.from) && Number.isFinite(wave.to) && Number.isFinite(start)
    && wave.from >= 0 && wave.to >= 0 && wave.from <= depth && wave.to <= depth
    && start >= 0 && start < width && width > 0;
}

function resolveTrade(zone: CeilingZone): { trade: CeilingTradeClass | null; declared: boolean } {
  if (typeof zone.trade === 'string') {
    return isCeilingTradeClass(zone.trade)
      ? { trade: zone.trade, declared: true }
      // schema 会拦住错字；这里不猜，直接显形。
      : { trade: null, declared: true };
  }
  if (zone.type === 'aluminum_buckle') return { trade: 'aluminum_buckle', declared: false };
  if (zone.type === 'drop' || zone.type === 'integrated') return { trade: 'gypsum_board', declared: false };
  return { trade: null, declared: false };
}

function emptyClassRollup(unit: 'sqm' | 'linear_m' | 'panel'): CeilingTakeoffClassRollup {
  return { zones: 0, netAreaM2: 0, expandedAreaM2: 0, perimeterM: 0, linearM: 0, panelCount: 0, pricingUnit: unit, edgeDropLinearM: 0, edgeDropNetAreaM2: 0, flatNetAreaM2: 0 };
}

/**
 * 按 `config/model/envelope/ceiling.yaml`（或任何同 shape 的 CeilingZone[]）实算吊顶工程量。
 * `rooms` 只用于完成面标高与「哪些房间没有吊顶」的对照，可省略（默认净高 2.8m）。
 */
export function computeCeilingTakeoff(zones: CeilingZone[], rooms?: CeilingTakeoffRoom[]): CeilingTakeoff {
  // 设备舱物化（第 2 步）：框边开孔由舱风口投影派生后注入，算量与渲染同源；幂等。
  zones = materializeCeilingBays(zones);
  const roomHeights = new Map<string, number>();
  for (const room of rooms ?? []) {
    if (typeof room?.id === 'string' && typeof room.height === 'number') roomHeights.set(room.id, room.height);
  }

  const result: CeilingTakeoff = {
    zones: [],
    byRoom: {},
    byType: {},
    byClass: {
      gypsum_board: emptyClassRollup('sqm'),
      aluminum_buckle: emptyClassRollup('panel'),
      curtain_box: emptyClassRollup('linear_m'),
      drying_rack: emptyClassRollup('sqm'),
    },
    gypsumBoardM2: 0,
    aluminumBuckleM2: 0,
    aluminumBucklePanelCount: 0,
    curtainBoxM2: 0,
    curtainBoxLinearM: 0,
    dryingRackM2: 0,
    edgeDropLinearM: 0,
    edgeDropNetAreaM2: 0,
    flatNetAreaM2: 0,
    unclassifiedPricingFormIds: [],
    totalNetAreaM2: 0,
    totalExpandedAreaM2: 0,
    totalPerimeterM: 0,
    excludedIds: [],
    invalidZoneIds: [],
    unclassifiedZoneIds: [],
    roomIdsWithCeiling: [],
    roomIdsWithoutCeiling: [],
    unknownRoomZoneIds: [],
    overlaps: [],
    overlapAreaM2: 0,
  };
  const solid: Array<{ zone: CeilingZone; x1: number; z1: number; x2: number; z2: number; width: number; depth: number; measured: CeilingTakeoffZone }> = [];

  for (const zone of [...zones].sort((a, b) => a.id.localeCompare(b.id))) {
    // 量价算法审计：cove_fillets（上部翻弧，DEC-2026-10-08-R05 已全部取消）
    // 的算量从未实现——builder 会渲出弧面（每米多 πr/2 石膏板面），takeoff
    // 却只字不读，声明即静默少算。重声明前须先实现弧面算量，在此之前抛错。
    const coveEntries = Object.entries(zone.cove_fillets ?? {}).filter(([, radius]) => typeof radius === 'number' && radius > 0);
    if (coveEntries.length > 0) {
      throw new Error(
        `吊顶分区 ${zone.id} 声明了 cove_fillets（${coveEntries.map(([edge, radius]) => `${edge} R${radius}`).join('、')}）：上部翻弧的石膏板弧面（每米 πr/2）算量未实现，声明即静默少算。须先实现 cove 弧面算量（或确认取消），再声明`,
      );
    }
    if (!SOLID_CEILING_TYPES.has(zone.type) || zone.area === undefined || zone.thickness === undefined) {
      result.excludedIds.push(zone.id);
      continue;
    }
    const [x1, z1, x2, z2] = zone.area;
    const width = Math.abs(x2 - x1);
    const depth = Math.abs(z2 - z1);
    const { trade, declared } = resolveTrade(zone);
    const pricingForm: CeilingPricingForm | null =
      typeof zone.pricing_form === 'string' && (CEILING_PRICING_FORMS as readonly string[]).includes(zone.pricing_form)
        ? (zone.pricing_form as CeilingPricingForm)
        : null;
    // 只有石膏板分区需要声明计价形态：铝扣板按板块/㎡、窗帘盒按米各有计价行，不在此列
    if (pricingForm === null && trade === 'gypsum_board') result.unclassifiedPricingFormIds.push(zone.id);
    if (trade === null) result.unclassifiedZoneIds.push(zone.id);

    // 框实体：几何/面积由轮廓派生（环带口径），非法声明与渲染侧同判 invalid。
    let frameResolved: ResolvedCeilingFrame | null = null;
    if (zone.frame) {
      try {
        frameResolved = resolveCeilingFrame(zone.frame, zone);
      } catch {
        result.invalidZoneIds.push(zone.id);
        continue;
      }
    }
    const treatment = frameResolved
      ? {
          radii: { nw: 0, ne: 0, se: 0, sw: 0 } as Record<Corner, number>,
          fillets: { nw: 0, ne: 0, se: 0, sw: 0 } as Record<Corner, number>,
          netAreaM2: frameResolved.netAreaM2,
          perimeterM: frameResolved.contourPerimeterM,
        }
      : zone.arc_strip
        ? resolveArcStripTreatment(zone.arc_strip)
        : resolveTreatment(x1, z1, x2, z2, zone.corner_radius, zone.corner_radii, zone.concave_fillets, zone.concave_fillets_open);
    if (!treatment) {
      // 渲染侧返回 null → 场景里没有这个分区，算量也不能有。
      result.invalidZoneIds.push(zone.id);
      continue;
    }
    if (!(zone.thickness > 0)) {
      result.invalidZoneIds.push(zone.id);
      continue;
    }

    if (zone.wave_edge !== undefined && (!isValidCeilingWave(zone.wave_edge, width, depth) || frameResolved || zone.arc_strip)) {
      result.invalidZoneIds.push(zone.id);
      continue;
    }
    // 波浪边：净面积扣缩进带（start 以西直边 from 缩进 + 波浪段平均缩进），
    // 周长以双弧长替换波浪段直长（与渲染轮廓同源）。
    const waveSegWidth = zone.wave_edge ? width - (zone.wave_edge.start ?? 0) : 0;
    const waveAreaCut = zone.wave_edge
      ? (zone.wave_edge.start ?? 0) * zone.wave_edge.from + waveSegWidth * (zone.wave_edge.from + zone.wave_edge.to) / 2
      : 0;
    const wavePerimeterDelta = zone.wave_edge
      ? ceilingWaveArcLength(waveSegWidth, zone.wave_edge.to - zone.wave_edge.from) - waveSegWidth
      : 0;
    const netAreaM2 = treatment.netAreaM2 - waveAreaCut;
    const entry: CeilingTakeoffZone = {
      id: zone.id,
      room: zone.room,
      type: zone.type,
      pricing_form: pricingForm,
      trade,
      tradeDeclared: declared,
      thickness: zone.thickness,
      bottomY: ceilingZoneBottomY(zone, roomHeights.get(zone.room) ?? 2.8),
      grossAreaM2: width * depth,
      netAreaM2,
      expandedAreaM2: frameResolved ? frameResolved.expandedAreaM2 : netAreaM2 + (treatment.perimeterM + wavePerimeterDelta) * zone.thickness,
      perimeterM: treatment.perimeterM + wavePerimeterDelta,
      longSideM: frameResolved ? frameResolved.bandLinearM : Math.max(width, depth),
      treatments: { rounds: treatment.radii, fillets: treatment.fillets },
      ...(frameResolved
        ? {
            frame: {
              bandAreaM2: frameResolved.bandAreaM2,
              stepAreaM2: frameResolved.stepAreaM2,
              bandLinearM: frameResolved.bandLinearM,
              contourPerimeterM: frameResolved.contourPerimeterM,
              sides: interpretCeilingFrameSides(zone, resolveCeilingBays(zones)),
            },
          }
        : {}),
    };
    if (zone.type === 'aluminum_buckle' && zone.buckle_panel) {
      const module = zone.buckle_panel.module;
      if (Number.isFinite(module) && module > 0) {
        entry.panelCount = ceilEps(width / module) * ceilEps(depth / module);
      }
    }

    result.zones.push(entry);
    result.totalNetAreaM2 += netAreaM2;
    result.totalExpandedAreaM2 += entry.expandedAreaM2;
    result.totalPerimeterM += entry.perimeterM;
    result.byType[zone.type] = (result.byType[zone.type] ?? 0) + netAreaM2;
    result.byRoom[zone.room] = (result.byRoom[zone.room] ?? 0) + netAreaM2;
    if (trade !== null) {
      const rollup = result.byClass[trade];
      rollup.zones += 1;
      rollup.netAreaM2 += netAreaM2;
      rollup.expandedAreaM2 += entry.expandedAreaM2;
      rollup.perimeterM += entry.perimeterM;
      rollup.linearM += entry.longSideM;
      // 铝扣板的计价单位是**板块数**（pricingUnit: 'panel'）：缺 buckle_panel.module 时
      // panelCount 为 undefined，旧代码 `?? 0` 会让厨卫铝扣板整片按 0 块计价——金额静默归零，
      // 而同一张表上的㎡ 行照样在算，看不出任何异常（"看起来合理"的老毛病）。
      // 石膏板 / 窗帘盒 / 晾衣架没有板块计价行，0 对它们是正确值，所以只对铝扣板 fail-closed。
      if (trade === 'aluminum_buckle' && entry.panelCount === undefined) {
        throw new Error(
          `吊顶分区 ${zone.id} 的 trade 是 aluminum_buckle，但缺 buckle_panel.module（或 module 不是正数）：铝扣板按板块数计价，不能按 0 块算。请到 config/model/envelope/ceiling.yaml 补 buckle_panel.module（本案厨卫均为 300×300 → 0.3）`,
        );
      }
      rollup.panelCount += entry.panelCount ?? 0;
      // 计价形态汇总：边吊按米（长边）、满吊按㎡（净面积）。
      // 框实体分拆：带体进 edge_drop（延长米+带体面积）、台阶环带进 flat，
      // 与旧分区（边带 edge_drop + 台阶段 flat）同口径，不因实体合并改计价。
      if (entry.frame) {
        rollup.edgeDropLinearM += entry.frame.bandLinearM;
        rollup.edgeDropNetAreaM2 += entry.frame.bandAreaM2;
        rollup.flatNetAreaM2 += entry.frame.stepAreaM2;
      } else {
        if (pricingForm === 'edge_drop') {
          rollup.edgeDropLinearM += entry.longSideM;
          rollup.edgeDropNetAreaM2 += netAreaM2;
        }
        if (pricingForm === 'flat') rollup.flatNetAreaM2 += netAreaM2;
      }
    }
    solid.push({ zone, x1, z1, x2, z2, width, depth, measured: entry });
  }

  // 便捷字段（与 byClass 同源，避免调用方各自再算一遍口径）
  result.gypsumBoardM2 = result.byClass.gypsum_board.netAreaM2;
  result.aluminumBuckleM2 = result.byClass.aluminum_buckle.netAreaM2;
  result.aluminumBucklePanelCount = result.byClass.aluminum_buckle.panelCount;
  result.curtainBoxM2 = result.byClass.curtain_box.netAreaM2;
  result.curtainBoxLinearM = result.byClass.curtain_box.linearM;
  result.dryingRackM2 = result.byClass.drying_rack.netAreaM2;
  result.edgeDropLinearM = result.byClass.gypsum_board.edgeDropLinearM;
  result.edgeDropNetAreaM2 = result.byClass.gypsum_board.edgeDropNetAreaM2;
  result.flatNetAreaM2 = result.byClass.gypsum_board.flatNetAreaM2;

  // 房间对照：哪些房间有吊顶、哪些是 2.80m 原顶、分区引用了不存在的房间
  const roomsWithCeiling = new Set<string>();
  for (const item of solid) {
    roomsWithCeiling.add(item.zone.room);
    if (rooms !== undefined && !roomHeights.has(item.zone.room)) result.unknownRoomZoneIds.push(item.zone.id);
  }
  result.roomIdsWithCeiling = [...roomsWithCeiling].sort();
  if (rooms !== undefined) {
    result.roomIdsWithoutCeiling = rooms.map((r) => r.id).filter((id) => !roomsWithCeiling.has(id)).sort();
  }

  // 平面重叠（同一层高平面上重复计费的风险）；贴边相接不告警。
  // 2026-12-10：两个分区若竖向体量完全不相交（如贴顶板底的薄窗帘盒 y[2.049,2.149]
  // 与同位置的通长假梁 y[2.50,2.904]），不构成同一平面重复计费，排除。否则新增 bottom
  // 字段的薄盒必然与上方梁在平面上"重叠"而被误报，掩盖真正的同层重叠。
  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      const a = solid[i];
      const b = solid[j];
      // edge_ledge 贴面件（台阶 ledge/影缝板条）无封闭空腔，平面与宿主带
      // 重叠是贴附构造、不是同层吊顶重复计费，不进重叠告警。
      if (a.zone.edge_ledge || b.zone.edge_ledge) continue;
      const overlapX = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
      const overlapZ = Math.min(a.z2, b.z2) - Math.max(a.z1, b.z1);
      if (overlapX <= EPS || overlapZ <= EPS) continue;
      // 框实体的 area 是外边界矩形、开口不是带体：重叠面积扣掉落在开口
      // 矩形内的部分（圆角近似为直角，差 ≤ 四角 r²(1−π/4)，只影响告警量级）。
      let overlapArea = overlapX * overlapZ;
      for (const item of [a, b]) {
        if (!item.zone.frame) continue;
        const [cx1, cz1, cx2, cz2] = item.zone.frame.contour;
        const ix = Math.min(Math.min(a.x2, b.x2), cx2) - Math.max(Math.max(a.x1, b.x1), cx1);
        const iz = Math.min(Math.min(a.z2, b.z2), cz2) - Math.max(Math.max(a.z1, b.z1), cz1);
        if (ix > 0 && iz > 0) overlapArea -= ix * iz;
      }
      if (overlapArea <= EPS) continue;
      const aBottom = a.measured.bottomY;
      const bBottom = b.measured.bottomY;
      const aTop = aBottom + (a.zone.thickness ?? 0);
      const bTop = bBottom + (b.zone.thickness ?? 0);
      if (aBottom >= bTop - EPS || bBottom >= aTop - EPS) continue; // 竖向不相交，非同层重复计费
      result.overlaps.push(`${a.zone.id} ↔ ${b.zone.id} (${overlapX.toFixed(3)}×${overlapZ.toFixed(3)}m)`);
      result.overlapAreaM2 += overlapArea;
    }
  }

  return result;
}
