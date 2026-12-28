/**
 * 项目数据 → 施工 DXF 图纸装配（唯一实现；web「导出 DXF」按钮与 scripts/render/dxf/export-dxf.ts 共用）。
 *
 * 口径（2026-11-03 业主拍板）：独立新图、1:1 毫米、北朝上、原点归零（不对齐开发商原图坐标）；
 * 单文件多图层。坐标映射唯一约定：dxf_x = local_x * 1000，dxf_y = -local_z * 1000，只许
 * 本文件 toDxf() 一处换算（2026-11-29 平面图导出共用：shared/plan/floor-plan.ts 自这里 import）。
 *
 * 复用既有单一实现：wallSourceSegments / wallSolidPiecesBySource / splitSegmentByOpenings
 * （shared/wall-segments.ts，墙洞切分与 3D 渲染同口径；wallSourceSegments = 有 segments 用
 * 细分段否则主线，wallSolidPiecesBySource = 每源段再按洞切分、摊平版 wallSolidPieces 给
 * 不需要折点封头的消费方，二者原为本文件 emitWalls 内联）、
 * openingEnds（shared/door-swing.ts，自本文件 emitWalls 洞口封头端点计算抽出）、
 * resolveFurniturePlacement（shared/furniture-placement.ts，摆位与 3D 渲染同口径）、
 * resolveMepRoutes / resolveMepEndpoint（MEP 折线与 3D 渲染同口径）。
 *
 * 点位圈心口径（2026-11-07 业主裁定「DXF 迁就 3D 投影」，issue #98 S1）：沿墙点位的圈心 =
 * 墙线 datum + 薄板惯例偏移（模型线到该面距离 faceDistance + 墙缝 0.005 + 半件厚 0.01；
 * 2026-11-29 阶段 1 起按墙解算，全墙 centerline 时 = 0.075m），
 * 与 3D 渲染 InfrastructureBuilder.placeModel 同构造——0.075 这个偏移在 3D 侧早于本次迁移
 * 就已存在（旧 3D 的 placeModel 同样是 半墙厚 + 墙缝 + 半件厚），本次是 DXF 向 3D 既有贴合法
 * 靠拢，不是几何改动（点位引用的 21 面墙迁移前后逐段相同）。
 * 迁移前本文件直接画声明的 x/z（当时场内并存三套垂直分量口径：墙中心线 65 点 / 完成面+0.04
 * 10 点 / 完成面+0.09 4 点），因此相对迁移前的图纸，79 个沿墙点位全部发生位移：有符号位移 =
 * 0.075 − 该点旧声明离墙线的垂距，只有 +75 / −25 / −75mm 三个值（幅值 25mm 与 75mm 两档），
 * 沿墙方向零位移；56 个绝对点位与 2 个柜面挂载点坐标不变。
 *
 * 硬失败口径（issue #98）：家具摆位解析失败、电气/给排水点位定位解算失败、MEP 路线端点
 * 悬空（from/to 引用解不出来）一律进 `errors`——摆位/点位/路线是施工交付内容，解不出来
 * 就整次导出不成立（两个入口都只认 errors 并拒绝交付）；降级成 warning 再跳过，等于交付
 * 一张缺点位/缺路线的施工图。2026-11-30 起路线专业不在 ROUTE_DISCIPLINES 表里同样进 errors
 * （点名路线 id，不归默认层）。
 *
 * 可读性口径（2026-11-30，DXF 导出审计「线路完全看不懂」）——隔离规则未动（isCandidateRoute /
 * pendingReview 一字未改；候选照旧不进 M-ROUTE），改的是候选层里也看得懂：
 * - 文件格式 R12 → DXF 2007（AC1021）：规范上即 UTF-8，字节与声明一致（dxf-writer.ts 头注）。
 *   决策轨迹：2026-11-04 至 11-29 的口径是 UTF-8 字节 + ANSI_936 声明、乱码走 labels:'ascii'
 *   （业主 2026-11-04 在会话里认可接受现状，仓内无书面裁定）；
 *   2026-11-30 DXF 导出审计（P8）实测「按标准读法中文乱码」后改为 AC1021，推翻该口径——
 *   声明与字节一致，严格按代码页读的软件不再乱码；labels:'ascii' 退路保留不变。
 * - 图层清单（DXF_LAYERS + ROUTE_DISCIPLINES）：
 *     建筑：A-WALL / A-WALL-SHEAR（线宽 60 + 实体填充）/ A-WALL-DEMO（DASHED）/
 *           A-WALL-INFILL（门洞回填，DASHED；= 毛坯洞口 − 成品门框外沿）/ A-OPENING / A-GLAZING /
 *           A-DOOR（带成品门字段的普通门：门扇 / 开启弧 / 门框外沿）/ A-ROOM / A-FURN /
 *           A-FURN-CUTOUT（柜体开孔轮廓+舱间隔板+中文小标，2026-12-19 业主投诉只画外框看不出水槽/隔板）/
 *           A-WFIN-TILE / A-WFIN-PAINT / A-SKIRT / F-FLOOR / C-CEIL
 *     点位：E-POWER / E-SWITCH / E-LIGHT / P-POINTS / M-HVAC
 *     正式管线：M-ROUTE-E 强电 / -W 弱电 / -S 给水 / -D 排水（虚线）/ -C 冷凝水（虚线）/ -R 冷媒 /
 *           -SA 送风 / -RA 回风 / -EX 排油烟 / -G 燃气 / -F 热水器排烟
 *     候选管线：M-CAND-E / -W / -S / -D（虚线）/ -C（虚线）/ -R / -SA / -RA / -EX / -G / -F
 *     设备点：M-ROUTE（正式 anchor/terminal/junction）/ M-CAND（候选设备点）——只放设备点，不放路线本体
 *     拆改孔：alteration_penetrations 按 canonical route 的专业图层画圆 + 孔径/标高，候选孔随 M-CAND 隔离
 *     说明：D-NOTES（交付限制）/ D-LEGEND（图名 + 图例，左上角 D-NOTES 之上、紧贴；
 *           2026-11-30 验收裁定：任务书「D-NOTES 下面」与图面几何冲突，改回之上）
 *   专业不在表里 → errors 点名路线 id，不归默认层（routeLayerName 抛错）。
 * - 路线文字 = 编号（route.id）+ 规格/管径 + 标高，上限 ROUTE_TEXT_MAX_CHARS；不带说明后缀，
 *   「候选-非放线依据」由图层名 + 图例表达。文字经 TextLayout 错开（行距 1.6 倍字高）、
 *   垂直偏移不压线；点位圈重合时圈心不动（圈心 = 放线位置），只错文字。
 * - 竖直段（平面同点、高度不同）不画零长度 LINE，改画升降符号（半径 60 圆 + 起终标高）；
 *   整条路线都竖直时照旧画半径 100 圆。
 * - 墙按自己的 thickness / line_datum（wallFaces 单一解算）画双面线，洞口断开复用
 *   splitSegmentByOpenings，封头横跨墙厚；wall_run / 剪力墙 / 待拆墙同口径；suppressed 墙不画。
 * - 幕墙（curtain_run）按宿主墙声明 thickness 画 A-GLAZING 双面线 + 端封头（2026-12-06 B4）；
 *   连续 run 的 parts 逐段带厚度，只在整体两端封头；无宿主墙的抽象夹具沿用 120mm 符号带。
 * - 重力管流向箭头：只对排水/冷凝水里 method 以 gravity_ 开头的路线画，方向 = 解算器点序
 *   from → to；泵排 / 未明示的不画——不猜。
 * - 点位文字（2026-12-15，PRIV-08）：编号 + 房间现行名（house.rooms，缺 room 查不到时退 room id）
 *   + 类型 + H/孔数/安装面/挂载/回路/限制后缀；房间名前缀不移动圈心与坐标（toDxf 仍唯一换算）。
 */

import { type CeilingZone, type ElectricalPoint, type FurnishingsYaml, type PlumbingPoint, type RoomLayout, type SceneElement } from '../types.js';
import { type MepCoordination, type MepEndpointSources, mepRouteSupportPoints, resolveMepEndpoint, resolveMepRoutes } from '../mep-hvac-coordination-schema.js';
import { centerlineSamples } from '../arc-polyline.js';

import { COORDINATION_SCHEMATIC_FURNITURE_TYPES, furnitureFootprint, furnitureHostIndex, resolveFurniturePlacement, type RoomAnchor, type WallLike } from '../furniture-placement.js';
import { doorLeaf, doorLeafSize, finishedDoorOpenings, foldingDoorLeafWidths, openingEnds, openingSourceSegment } from '../door-swing.js';
import { layoutDoorAnnotations, type DoorAnnotationSpec } from '../door-annotations.js';
import { singlePocketDoorGeometry } from '../render/SinglePocketDoorGeometry.js';
import { multiPanelSlidingDoorGeometry, type MultiPanelSlidingDoorWall } from '../render/MultiPanelSlidingDoorGeometry.js';
import { clipAlongSpan, pointAlongPolyline, polylineLength, splitSegmentByOpenings, wallSolidPiecesBySource, wallSourceSegments } from '../wall-segments.js';
import { POINT_FIXTURE_HALF_THICKNESS, POINT_WALL_GAP, resolvePointPlacementInWalls, resolvePointHeight, pointPlacementIndex, type PointMountHost, type PointPlacementInput, type PointWall, type PointWallElementInput } from '../point-placement.js';
import { centerOffsetVector, wallFaces, wallSegmentAxis } from '../wall-faces.js';
import { buildPlacementIndexes, wallSegmentsFromElements } from '../placement-indexes.js';
import { derivePointCircuits, type PointCircuitTopologyLike } from '../point-circuits.js';
import { DxfWriter } from './dxf-writer.js';
import { deriveMepPenetrationPoint } from '../mep-hvac-lint.js';
import { materializeCeilingBays, resolveCeilingBays } from '../ceiling-bay.js';
import { ceilingFrameReadingSummary } from '../ceiling-semantics.js';

/** local 米（Y-up，+z 南）→ 图纸毫米（北朝上）。全仓唯一换算点。 */
export function toDxf(localX: number, localZ: number): [number, number] {
  return [localX * 1000, -localZ * 1000];
}

/** 图层清单（ASCII；CAD 侧按专业开关）。颜色为 ACI 色号。 */
export const DXF_LAYERS = {
  WALL: ['A-WALL', 7],
  /** 剪力墙（wall.structure === 'shear'）：双面线 + 实体填充 + 粗线宽，与非剪力墙区分出图。 */
  WALL_SHEAR: ['A-WALL-SHEAR', 7],
  /** 待拆除墙（wall.demolish === true）：DASHED 虚线 + 「拆」标注；拆除优先于结构分层。 */
  WALL_DEMO: ['A-WALL-DEMO', 1],
  /** 门洞回填（毛坯洞口 − 成品门框外沿）：侧边按墙带画，门头按虚线矩形画。 */
  WALL_INFILL: ['A-WALL-INFILL', 30],
  OPENING: ['A-OPENING', 8],
  GLAZING: ['A-GLAZING', 4],
  DOOR: ['A-DOOR', 2],
  ROOM: ['A-ROOM', 8],
  FURN: ['A-FURN', 3],
  /** 柜体开孔（水槽/机器人舱/灶具 cutout）与舱间隔板：交底图须看得出开孔与隔板（2026-12-19 业主投诉只画外框看不出）。 */
  FURN_CUTOUT: ['A-FURN-CUTOUT', 5],
  E_POWER: ['E-POWER', 1],
  E_SWITCH: ['E-SWITCH', 6],
  E_LIGHT: ['E-LIGHT', 2],
  P_POINTS: ['P-POINTS', 5],
  C_CEIL: ['C-CEIL', 4],
  F_FLOOR: ['F-FLOOR', 30],
  WFIN_TILE: ['A-WFIN-TILE', 31],
  WFIN_PAINT: ['A-WFIN-PAINT', 141],
  SKIRT: ['A-SKIRT', 253],
  M_HVAC: ['M-HVAC', 5],
  /** 正式路线的设备点（非候选 junction）。正式路线本体按专业进 M-ROUTE-<专业>（见 ROUTE_DISCIPLINES）。 */
  M_ROUTE: ['M-ROUTE', 1],
  /** 候选路线的设备点（候选 anchor / terminal / junction）。候选路线本体按专业进 M-CAND-<专业>。 */
  M_CAND: ['M-CAND', 9],
  /** 图内交付说明（接口降级/近似边界等限制），随图走不依赖控制台。 */
  D_NOTES: ['D-NOTES', 8],
  /** 图例与图名（左上角，D-NOTES 之上、紧贴）：色号 / 线型 / 中文专业名 / 正式还是候选。 */
  D_LEGEND: ['D-LEGEND', 7],
} as const satisfies Record<string, readonly [string, number]>;

/** 管线专业（route.layer）→ 子图层后缀 / ACI 色号 / 线型 / 图例用的中文专业名。 */
export const ROUTE_DISCIPLINES = {
  strong_power: { suffix: 'E', color: 1, linetype: 'CONTINUOUS', name: '强电' },
  weak_power: { suffix: 'W', color: 3, linetype: 'CONTINUOUS', name: '弱电' },
  water_supply: { suffix: 'S', color: 5, linetype: 'CONTINUOUS', name: '给水' },
  drainage: { suffix: 'D', color: 4, linetype: 'DASHED', name: '排水' },
  condensate: { suffix: 'C', color: 6, linetype: 'DASHED', name: '冷凝水' },
  refrigerant: { suffix: 'R', color: 30, linetype: 'CONTINUOUS', name: '冷媒' },
  supply_air: { suffix: 'SA', color: 2, linetype: 'CONTINUOUS', name: '送风' },
  return_air: { suffix: 'RA', color: 42, linetype: 'CONTINUOUS', name: '回风' },
  kitchen_exhaust: { suffix: 'EX', color: 6, linetype: 'CONTINUOUS', name: '排油烟' },
  gas: { suffix: 'G', color: 2, linetype: 'DASHED', name: '燃气' },
  flue: { suffix: 'F', color: 30, linetype: 'DASHED', name: '热水器排烟' },
} as const satisfies Record<string, { suffix: string; color: number; linetype: 'CONTINUOUS' | 'DASHED'; name: string }>;

export type RouteDiscipline = keyof typeof ROUTE_DISCIPLINES;

function routeLayerNameFromSuffix(suffix: string, candidate: boolean): string {
  return `${candidate ? DXF_LAYERS.M_CAND[0] : DXF_LAYERS.M_ROUTE[0]}-${suffix}`;
}

/**
 * 专业 → 路线子图层名（正式 M-ROUTE-<后缀> / 候选 M-CAND-<后缀>）。专业不在 ROUTE_DISCIPLINES
 * 表里时抛错并列出路线 id——不许归到默认层（默认层会让一张图重新退化成「所有管线同色同线」）。
 */
export function routeLayerName(discipline: string, candidate: boolean): string {
  const spec = (ROUTE_DISCIPLINES as Record<string, { suffix: string }>)[discipline];
  if (spec === undefined) {
    throw new Error(`未知管线专业 ${JSON.stringify(discipline)}：不在 ROUTE_DISCIPLINES 表里，拒绝归入默认层——请补表后再导出`);
  }
  return routeLayerNameFromSuffix(spec.suffix, candidate);
}

/** 排水 / 冷凝水为重力管（流向箭头 + 虚线线型）。 */
const GRAVITY_DISCIPLINES = new Set<string>(['drainage', 'condensate']);
/** 重力管流向可判定的 method：只有 method 以 gravity_ 开头（重力流动，点序即 from → to 的流向）才画箭头；泵排 / 未明示的不画——不猜。 */
const GRAVITY_FLOW_METHODS = /^gravity_/;

/**
 * 路线文字上限（字符数）：编号 + 规格/管径 + 标高，不带说明后缀。
 * 由构成推得：现行配置最长 route.id 44 字符（strong-power-parent-child-guest-west-curtain）
 * + 规格最宽「φ100」5 + 标高最宽「 H0.30→2.70」12 ≈ 61，取 64。超限由测试钉住——
 * 要么 id 命名收敛，要么改这里并同步 AGENTS.md。
 */
export const ROUTE_TEXT_MAX_CHARS = 64;

export interface ProjectDxfHouse {
  /** 以下字段缺省 = 该数据本次不可得：对应图层为空 + D-NOTE 声明。禁止用页面缓存兜底——
   * 缓存可能含已移动/已删除的旧数据，当施工数据交付比缺图层更危险（codex 十三/十四/十五审）。 */
  rooms?: RoomLayout[];
  furnishings?: FurnishingsYaml;
  electrical?: ElectricalPoint[];
  ceilingZones?: CeilingZone[];
  sceneElements?: SceneElement[];
  /**
   * 定位基准墙全量（#98 Tier 1）：含 suppressed 墙（玻璃幕线）。sceneElements 不含
   * suppressed 墙（实体盒不渲染、由 curtain 替代），但家具墙锚以墙线为基准——3D/
   * verify 均以全量墙解算；DXF 若只用 sceneElements，玻璃线旁的落地家具会
   * `wall "..." not found` 而整单 fail-closed 误杀。缺省回落 sceneElements 墙
   * （旧行为）。只供定位解算（点位 + 家具）；墙体渲染/饰面/洞口仍只用 sceneElements，
   * suppressed 墙不画成实体墙。
   */
  anchorWalls?: Iterable<PointWallElementInput>;
}

export interface ProjectDxfInput {
  house: ProjectDxfHouse;
  plumbing?: PlumbingPoint[];
  mep?: { coordination: MepCoordination; sources: MepEndpointSources };
  /**
   * 回路归属来源（issue #98 S3）：点位侧 circuit 字段退役后，图上「点位属于哪条回路」的
   * 标注改走 shared/point-circuits.ts 单一派生。两个入口（web 按钮与 CLI）各自把
   * config/electrical-topology.yaml 的 circuits+controls 传进来；缺省则不标回路
   * （而非回落已删除的点位侧声明）。
   */
  pointCircuitSources?: PointCircuitTopologyLike;
  /** utf8（默认，中望/浩辰兼容）或 ascii（业主 CAD 乱码时的一行退路，只影响 TEXT 标注，不影响几何）。 */
  labels?: 'utf8' | 'ascii';
  /** 图内说明（codex 七审 major）：接口降级、专业缺失等交付限制写进 D-NOTES 图层随图走，
   *  施工方不依赖控制台/PR 描述也能区分「没设计」和「导出时缺数据」。 */
  notes?: string[];
}

export interface ProjectDxfResult {
  dxf: string;
  layers: string[];
  stats: Record<string, number>;
  entityCount: number;
  warnings: string[];
  /**
   * 硬失败（issue #98 PR-3 / 点位定位 fail-closed / MEP 路线端点 fail-closed）：家具摆位
   * 声明解析失败（断引用/越界/负净宽/mount 宿主缺失）、电气/给排水点位定位解算失败
   * （along 越界/断引用/缺声明）或 MEP 路线端点悬空（from/to 引用解不出来）。
   * 非空即本次导出不成立——两个入口（web 按钮与 npm run export:dxf）都必须失败，
   * 不允许带着缺件/错位的家具/点位/缺路线图层交付。
   */
  errors: string[];
}

/**
 * 文字避让（2026-11-30，DXF 审计 P5）：记下每条已放文字的包围盒；新文字若与已放文字
 * 包围盒相交，按固定规则垂直上移（每步 1.6 倍字高）直到不相交——同一位置的多条文字
 * 由此错开成竖排，行距 ≥ 1.5 倍字高。只动文字，不动任何几何（点位圈心、管线）。
 * 包围盒按保守上界估宽（全角 = 字高，ASCII = 0.6 字高）。
 */
class TextLayout {
  private readonly boxes: Array<[number, number, number, number, string]> = [];

  /** 文字估宽（mm）。 */
  static width(text: string, height: number): number {
    let units = 0;
    for (const ch of text) units += ch.charCodeAt(0) > 0x7f ? 1 : 0.6;
    return Math.max(units, 1) * height;
  }

  private hits(x: number, y: number, width: number, height: number): boolean {
    return this.boxes.some(([bx0, by0, bx1, by1]) => x < bx1 && bx0 < x + width && y < by1 && by0 < y + height);
  }

  /**
   * 把文字从期望左下角 (x, y) 挪到第一个不与已放文字相交的位置。固定规则：
   * ① 先垂直上移（每步 1.6 倍字高）最多 maxStack 步；② 仍相交则向右横移（每档 = 文字宽 +
   *    字高），每档再配 ① 的竖排，但横移总量不超过 maxHorizontalMm——不许把文字推到几米外
   *    （2026-11-30 复核：点位移曾达 10.5m，读图完全对不上）；③ 全部试满仍相交就放在
   *    原位置（宁叠不丢，且原地有引线可循）。只动文字，不动任何几何（点位圈心、管线）。
   * 挪过的文字由 placeLabel 补引线指回锚点。
   */
  place(text: string, x: number, y: number, height: number, options: { maxStack?: number; maxHorizontalMm?: number } = {}): { x: number; y: number; moved: boolean } {
    const width = TextLayout.width(text, height);
    const step = height * 1.6;
    const shift = width + height;
    const maxStack = options.maxStack ?? 6;
    const maxHorizontalMm = options.maxHorizontalMm ?? 1500;
    let lastX = x;
    let lastY = y;
    const tryAt = (cx: number, cy: number): boolean => {
      lastX = cx; lastY = cy;
      if (!this.hits(cx, cy, width, height)) {
        this.boxes.push([cx, cy, cx + width, cy + height, text]);
        return true;
      }
      return false;
    };
    // ① 纯竖排（含原位）
    for (let k = 0; k <= maxStack; k += 1) {
      if (tryAt(x, y + step * k)) return { x, y: y + step * k, moved: k > 0 };
    }
    // ② 有限横移 + 竖排
    for (let s = 1; shift * s <= maxHorizontalMm; s += 1) {
      for (let k = 0; k <= maxStack; k += 1) {
        if (tryAt(x + shift * s, y + step * k)) return { x: x + shift * s, y: y + step * k, moved: true };
      }
    }
    // ③ 放不进就留在最后试过的竖排位（宁可与同类叠，也不飘走）
    this.boxes.push([lastX, lastY, lastX + width, lastY + height, text]);
    return { x: lastX, y: lastY, moved: lastX !== x || lastY !== y };
  }

  /**
   * 放一条带锚点的标注：先按 place 错开（期望位置 x,y 已含语义偏移——点位 = 圈旁、
   * 路线 = 垂直于线段 1.6 倍字高）。**文字只有被避让挪动过**（moved）时，才从锚点
   * (ax, ay)（点位圈心 / 路线上的点）画一条引线到文字左沿中点（同图层 LINE）——
   * 没挪动的文字本就紧贴自己的点/线，不需要引线（引线只画在真的对不上时）。
   */
  placeLabel(writer: DxfWriter, layer: string, text: string, x: number, y: number, height: number, ax: number, ay: number, options: { maxStack?: number; maxHorizontalMm?: number } = {}): void {
    const placed = this.place(text, x, y, height, options);
    writer.addText(layer, placed.x, placed.y, height, text);
    if (placed.moved) {
      // 引线终点停在文字左沿外 0.2 倍字高处（不伸进文字盒，读图不糊）
      writer.addLine(layer, ax, ay, placed.x - height * 0.2, placed.y + height / 2);
    }
  }
}

/**
 * 点位文字（圈旁标注）的避让参数：**只许竖排错开，不许横移**——横移一档就是文字宽 +
 * 字高（长标注 2m+），2026-11-30 复核实测最远被推 10.5m，标注与点位完全对不上。竖排
 * 后由引线逐条指回圈心（CAD 惯例：同位置多点竖排 + 引线）。
 */
export const POINT_LABEL_OPTIONS = { maxStack: 10, maxHorizontalMm: 0 };

/** 点位圈半径（mm）：1:100 出图下直径 2mm，可辨识。 */
const POINT_RADIUS_MM = 100;
/** 常规标注字高（mm）：1:100 出图下 1mm。 */
const TEXT_HEIGHT_MM = 100;
/** 房间名标注字高（mm）。 */
const ROOM_TEXT_HEIGHT_MM = 150;
// 洞口封头线半长不再有常量（2026-11-29 阶段 1）：按宿主墙 thickness × 500（毫米）随墙解算，
// 见 emitWalls 洞口封头段（阶段 1 全墙 0.12 → 60mm，与旧 OPENING_CAP_MM 逐值相同）。

export function buildProjectDxf(input: ProjectDxfInput): ProjectDxfResult {
  const { house, plumbing, mep } = input;
  const notes = [...(input.notes ?? [])];
  const labels = input.labels ?? 'utf8';
  const warnings: string[] = [];
  const errors: string[] = [];
  const writer = new DxfWriter();
  for (const [name, color] of Object.values(DXF_LAYERS)) {
    const options = name === DXF_LAYERS.WALL_DEMO[0] || name === DXF_LAYERS.WALL_INFILL[0]
      ? { linetype: 'DASHED' as const }
      : name === DXF_LAYERS.WALL_SHEAR[0]
        ? { lineweight: 60 }
        : {};
    writer.addLayer(name, color, options);
  }
  for (const spec of Object.values(ROUTE_DISCIPLINES)) {
    writer.addLayer(routeLayerNameFromSuffix(spec.suffix, true), spec.color, { linetype: spec.linetype });
    writer.addLayer(routeLayerNameFromSuffix(spec.suffix, false), spec.color, { linetype: spec.linetype });
  }
  const textLayout = new TextLayout();

  const label = (text: string, fallback = ''): string => {
    if (labels === 'utf8') return text;
    const stripped = text.replace(/[^\x20-\x7E]/g, '').trim();
    return stripped || fallback;
  };
  // 施工限制短语双语（codex 三审 blocking）：ascii 模式直接剥离非 ASCII 会把
  // 「禁止开槽/非放线依据」吞成「-SKU」——限制性标注必须以英文交付，不许静默丢失。
  const restrict = labels === 'ascii'
    ? {
      abstract: 'ABSTRACT-NO CUT UNTIL SKU',
      candidate: 'CANDIDATE-NOT FOR CONSTRUCTION',
      pending: 'PENDING VERIFY',
      blocked: 'NOT USABLE',
      junctionPending: 'PENDING VERIFY',
    }
    : {
      abstract: '抽象点-禁止开槽待SKU',
      candidate: '候选-非放线依据',
      pending: '待核',
      blocked: '不可用',
      junctionPending: '待核验',
    };

  // 墙体索引：id → 主线段（供洞口切分与 wall_region/furniture 墙锚插值共用）。
  const wallsById = new Map<string, Extract<SceneElement, { type: 'wall' }>>();
  for (const element of house.sceneElements ?? []) {
    if (element.type === 'wall') wallsById.set(element.id, element);
  }
  // 定位基准墙段（#98 Tier 1）：anchorWalls（全量墙，含 suppressed 玻璃线）优先，
  // 缺省回落 sceneElements 墙。3D/verify/DXF 从此同一份墙段表解算家具与点位；
  // 墙体渲染/饰面/洞口仍只用 wallsById（sceneElements），suppressed 墙不画成实体墙。
  const anchorWallSegments = wallSegmentsFromElements(house.anchorWalls ?? [...wallsById.values()]);
  // 点位定位索引（issue #98 S1/S2）走 shared/placement-indexes.ts 单一产地（疗法②）：
  // pointWalls 用定位基准墙（anchorWalls 全量，含 suppressed 玻璃线），mountHosts 用
  // house.furnishings 全量表（DXF 恒为全案口径，不按阶段过滤）。电气/给排水点位与 MEP
  // 端点共用同一份 shared/point-placement.ts 解算。
  // house.furnishings 缺失时 mountHosts 为 undefined——保留「无家具上下文」的既有语义。
  // （二阶段 S1 修复轮审计）本处 furnitureDiagnostics 不另设门禁：emitFurniture 对同一份
  // furnishings、同一细分段口径逐件解算，失败即进 errors 使导出失败——批量诊断与逐件
  // 诊断同源同输入，无第二口径可分裂；链示意件由 emitFurniture 按类型跳过，不进批量口径。
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；不传时 `room`
  // 条目诊断失败（不回落绝对坐标），逐件导出随即 fail-closed。
  const rooms = house.rooms === undefined ? undefined : new Map(house.rooms.map((room) => [room.id, room]));
  // 点位标注房间名（2026-12-15，PRIV-08）：取现行房名（house.rooms），缺 room 或查不到时退 room id，不猜房名。
  const roomNameById = new Map((house.rooms ?? []).map((room) => [room.id, room.name]));
  const pointRoomLabel = (room: string | undefined): string => (room ? roomNameById.get(room) ?? room : '');
  const placementIndexes = buildPlacementIndexes({
    geometry: { walls: house.anchorWalls ?? [...wallsById.values()] },
    furnishings: house.furnishings,
    anchors: rooms === undefined ? undefined : { rooms },
  });
  const pointWalls: ReadonlyMap<string, PointWall> = placementIndexes.pointWalls ?? new Map();
  const pointMountHosts: ReadonlyMap<string, PointMountHost> | undefined = placementIndexes.mountHosts;
  // along_host 宿主查找用：同批点位索引（电气 + 给排水；3D/MEP/lint 同口径，见
  // shared/point-placement.ts resolvePointPlacementInWalls）。
  const pointSiblings = pointPlacementIndex([...(house.electrical ?? []), ...(plumbing ?? [])]);
  // 点位 → 回路 单一派生（issue #98 S3）：标注用，含 controls 反推出的开关归属。
  const pointCircuits = input.pointCircuitSources === undefined
    ? undefined
    : derivePointCircuits(input.pointCircuitSources).pointCircuits;

  if (house.sceneElements !== undefined) {
    const wallSummary = emitWalls(writer, house.sceneElements);
    emitFinishedDoorsAndInfill(writer, house.sceneElements, rooms ?? new Map(), label, errors);
    if (wallSummary.shearWalls > 0 || wallSummary.demoWalls > 0) {
      const shearNote = wallSummary.shearWalls > 0
        ? `A-WALL-SHEAR=${wallSummary.shearWalls} shear walls (structure=shear${wallSummary.shearConfirmed === 0 ? ', all inferred - verify against structural drawings before cutting' : `, ${wallSummary.shearConfirmed} confirmed`})`
        : '';
      const demoNote = wallSummary.demoWalls > 0
        ? `A-WALL-DEMO=${wallSummary.demoWalls} walls to demolish (PKG-020, 2026-12-01): ${wallSummary.demoIds.join(', ')}`
        : '';
      notes.push(`WALL LEGEND: ${[shearNote, demoNote].filter(Boolean).join('; ')}; A-WALL=non-shear or unmarked walls`);
    }
  }

  if (house.furnishings === undefined) {
    warnings.push('furnishings: 无输入，A-FURN 图层为空（家具摆位未导出——数据不可得时禁止用页面缓存当施工摆位）');
    notes.push('FURNISHINGS NOT EXPORTED: furnishings data unavailable at export time');
  } else {
    emitFurniture(writer, house.furnishings, anchorWallSegments, warnings, label, errors, rooms);
  }
  if (house.electrical === undefined) {
    warnings.push('electrical: 无输入，E-* 图层为空（电气点位未导出——数据不可得时禁止用页面缓存当施工点位）');
    notes.push('ELECTRICAL NOT EXPORTED: electrical data unavailable at export time');
  } else {
    emitElectrical(writer, house.electrical, pointWalls, pointMountHosts, warnings, errors, label, restrict, pointCircuits, pointSiblings, textLayout, pointRoomLabel);
  }
  if (plumbing === undefined) {
    warnings.push('plumbing: 无输入，P-POINTS 图层为空（水路点位未导出）');
    notes.push('PLUMBING NOT EXPORTED: plumbing data unavailable at export time');
  } else {
    for (const point of plumbing) {
      // 抽象服务点（codex 二审 blocking）：faucet/drain 的 H 是抽象服务高度，note 明确
      // 「不得按此直接开槽」、待 SKU 冻结；字段态（inferred/pending）同理。标注限制 + 告警，
      // 不删点位（几何是事实，标高不是施工依据）。
      const notForConstruction = point.not_for_construction === true
        || point.construction_status === 'pending'
        || point.status === 'inferred' || point.status === 'pending'
        || /抽象服务点|不得.{0,6}开槽|不作为施工依据/.test(point.note ?? '');
      // 与电气同一解算（见 emitElectrical）：解析后坐标 = 墙线 datum + 薄板惯例 0.075m。
      const position = resolvedPointPosition(point, pointWalls, pointMountHosts, errors, pointSiblings);
      if (!position) continue;
      const [x, y] = toDxf(position.x, position.z);
      const resolvedHeight = resolvePointHeight(point, pointMountHosts);
      writer.addCircle(DXF_LAYERS.P_POINTS[0], x, y, POINT_RADIUS_MM);
      const heightText = resolvedHeight !== undefined ? ` H${resolvedHeight}` : '';
      const sideText = point.wallSide ? ` ${point.wallSide}` : '';
      const roomText = pointRoomLabel(point.room);
      const plumbingText = label(notForConstruction
        ? `${point.id}${roomText ? ` ${roomText}` : ''} ${point.type}${heightText}${sideText} ${restrict.abstract}`
        : `${point.id}${roomText ? ` ${roomText}` : ''} ${point.type}${heightText}${sideText}`, point.id);
      textLayout.placeLabel(writer, DXF_LAYERS.P_POINTS[0], plumbingText, x + POINT_RADIUS_MM, y + POINT_RADIUS_MM, TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
      if (notForConstruction) {
        warnings.push(`plumbing ${point.id}: 抽象服务点/待核（H${resolvedHeight ?? '?'} 非施工标高，禁止直接开槽，待 SKU 冻结与量房）`);
      }
    }
  }
  if (house.ceilingZones === undefined) {
    warnings.push('ceiling: 无输入，C-CEIL 图层为空（吊顶分区未导出）');
    notes.push('CEILINGS NOT EXPORTED: ceiling zones unavailable at export time');
  } else {
    emitCeiling(writer, house.ceilingZones, warnings, label, labels);
  }
  if (house.rooms === undefined) {
    warnings.push('rooms: 无输入，A-ROOM 图层为空（房间几何未导出）');
    notes.push('ROOMS NOT EXPORTED: project geometry unavailable at export time');
  } else {
    emitRooms(writer, house.rooms, labels);
  }
  if (house.sceneElements === undefined) {
    warnings.push('sceneElements: 无输入，墙体/门窗/饰面/地面分区图层为空（几何未导出）');
    notes.push('GEOMETRY NOT EXPORTED: walls/openings/finishes unavailable at export time');
  } else {
    emitGlazingAndDoors(writer, house.sceneElements, warnings, errors, house.anchorWalls ?? [...wallsById.values()]);
    const roomCenters = new Map((house.rooms ?? []).map((room) => [room.id, { x: room.x, z: room.z }]));
    emitFloorAndWallFinishes(writer, house.sceneElements, wallsById, roomCenters, warnings, label);
  }
  if (mep === undefined) {
    warnings.push('mep: 无输入，M-HVAC/M-ROUTE 图层为空（MEP 协调未导出）');
    notes.push('MEP NOT EXPORTED: coordination data unavailable at export time');
  } else {
    emitMep(writer, mep.coordination, mep.sources, warnings, errors, label, restrict, labels, notes, textLayout);
  }

  // 图内说明（D-NOTES，左上图框外）：交付限制随图走（codex 七审 major）。
  let noteY = 500;
  const emitNote = (note: string): void => {
    writer.addText(DXF_LAYERS.D_NOTES[0], 0, noteY, TEXT_HEIGHT_MM * 2, label(note, note));
    noteY += TEXT_HEIGHT_MM * 4;
  };
  for (const note of notes) emitNote(note);

  // 实体级跳过原因随图交付（codex 十七审 major）：收图方必须能区分「本来没设计」和
  // 「导出时遗漏」——未导出/未解析类告警逐条进 D-NOTES；已隔离类（M-CAND 迁移）在
  // 图层内自带标注，不重复。超出 50 条只记前 50 + 汇总数，避免病态刷屏。
  const skipped = warnings.filter((w) => w.includes('未导出') || w.includes('未解析'));
  for (const item of skipped.slice(0, 50)) emitNote(item);
  if (skipped.length > 50) emitNote(`... and ${skipped.length - 50} more skipped items (see export console)`);

  // 图例 + 图名（2026-11-30，DXF 审计 P9；位置口径见 emitLegend 头注与验收裁定）：
  // 自上而下 = 图名 → 图例说明 → 每个图层一行（色号/线型/中文专业名/正式或候选）→
  // 「候选图层非放线依据」，整块在 D-NOTES **之上、紧贴**（noteY = 末条 note 之上第一个空位）。
  // 路线文字不再逐条拖「候选-非放线依据」后缀，这层意思由图层名 + 本图例表达。
  emitLegend(writer, noteY, label, labels);

  const stats = writer.layerStats();
  return {
    dxf: writer.toString(),
    layers: Object.values(DXF_LAYERS).map(([name]) => name),
    stats,
    entityCount: Object.values(stats).reduce((sum, count) => sum + count, 0),
    warnings,
    errors,
  };
}
/**
 * 图例（D-LEGEND 图层，左上角 **D-NOTES 之上、紧贴**）：自上而下 = 图名 → 图例说明行 →
 * 每个路线子图层一行（色号 / 线型 / 中文专业名 / 正式还是候选）→ 建筑与设备点行 →
 * 「候选图层非放线依据」一句（最下，紧贴 D-NOTES）。
 * 每行左侧画一小段同色同线型的样线（实体级覆盖，不污染路线子图层的实体数），读图方在
 * CAD 里关掉其余层也能对上。路线文字不再逐条拖「候选-非放线依据」后缀，这层意思由图层名
 * + 本图例表达。
 *
 * 位置口径（2026-11-30 验收裁定）：第一版按任务书字面放在 D-NOTES 下面，但 D-NOTES 下面
 * 就是平面图几何（图例会压图）——验收人裁定那一条是任务书的错，改回 D-NOTES **之上**，
 * 且整个图例包围盒不得与任何 A-* 几何相交（测试钉住）。
 */
function emitLegend(writer: DxfWriter, notesTopY: number, label: (text: string, fallback?: string) => string, labelsMode: 'utf8' | 'ascii'): void {
  const layer = DXF_LAYERS.D_LEGEND[0];
  const rowHeight = TEXT_HEIGHT_MM * 2.2;
  const titleHeight = TEXT_HEIGHT_MM * 5;
  const noteHeight = TEXT_HEIGHT_MM * 2;
  const rows: Array<{ text: string; fallback: string; color: number; linetype: 'CONTINUOUS' | 'DASHED'; sampleLayer: string }> = [];
  for (const spec of Object.values(ROUTE_DISCIPLINES)) {
    rows.push({
      text: `${spec.name}（正式）`, fallback: `${spec.suffix} (FORMAL)`, color: spec.color, linetype: spec.linetype,
      sampleLayer: routeLayerNameFromSuffix(spec.suffix, false),
    });
    rows.push({
      text: `${spec.name}（候选）`, fallback: `${spec.suffix} (CANDIDATE)`, color: spec.color, linetype: spec.linetype,
      sampleLayer: routeLayerNameFromSuffix(spec.suffix, true),
    });
  }
  // 与专业行同一排法：色号 / 线型（待拆墙是虚线）/ 中文名；色板统一画在行首 x 0..600、
  // 文字统一从 x=800 起——第三轮复核③：此前建筑/设备行没有样线，与专业行排法不一致。
  const fixed: Array<[string, string, number, 'CONTINUOUS' | 'DASHED']> = [
    ['候选设备点 / 正式设备点', 'CANDIDATE / FORMAL EQUIPMENT POINTS', DXF_LAYERS.M_CAND[1], 'CONTINUOUS'],
    ['暖通设备（内机/风口/外机）', 'HVAC EQUIPMENT', DXF_LAYERS.M_HVAC[1], 'CONTINUOUS'],
    ['墙体（双线，按墙厚）', 'WALLS (double line, by thickness)', DXF_LAYERS.WALL[1], 'CONTINUOUS'],
    ['剪力墙（粗线/填充）', 'SHEAR WALLS (heavy / filled)', DXF_LAYERS.WALL_SHEAR[1], 'CONTINUOUS'],
    ['待拆墙（虚线）', 'WALLS TO DEMOLISH (dashed)', DXF_LAYERS.WALL_DEMO[1], 'DASHED'],
    ['门洞回填（虚线）', 'DOOR OPENING INFILL (dashed)', DXF_LAYERS.WALL_INFILL[1], 'DASHED'],
  ];
  // 自下而上定位：限制句基线 = notesTopY（紧贴 D-NOTES 顶端），其余逐行向上；
  // 两段列表都要反转，这样在 CAD 里从上往下读才是
  // 「图名 → 图例说明 → 建筑/设备行 → 强电…回风（每专业先正式后候选）→ 候选图层非放线依据」。
  let y = notesTopY;
  const legendNote = labelsMode === 'ascii'
    ? 'CANDIDATE LAYERS (M-CAND-*) ARE NOT FOR CONSTRUCTION'
    : '候选图层非放线依据（M-CAND-*：待复核/需求示意，不得据此施工）';
  writer.addText(layer, 0, y, noteHeight, legendNote);
  y += noteHeight;
  for (const [text, fallback, color, linetype] of [...fixed].reverse()) {
    writer.addLine(layer, 0, y + TEXT_HEIGHT_MM * 0.5, TEXT_HEIGHT_MM * 6, y + TEXT_HEIGHT_MM * 0.5, { color, linetype });
    const lineText = label(linetype === 'DASHED' ? '虚线' : '实线', linetype);
    writer.addText(layer, TEXT_HEIGHT_MM * 8, y, TEXT_HEIGHT_MM, `${label(text, fallback)}  ${label('色号', 'color')}${color}  ${lineText}`);
    y += rowHeight;
  }
  for (const row of [...rows].reverse()) {
    // 样线留在 D-LEGEND（不污染路线子图层的实体数/放线内容），颜色/线型用实体级覆盖表达。
    const text = label(row.text, row.fallback);
    const lineText = label(row.linetype === 'DASHED' ? '虚线' : '实线', row.linetype);
    writer.addLine(layer, 0, y + TEXT_HEIGHT_MM * 0.5, TEXT_HEIGHT_MM * 6, y + TEXT_HEIGHT_MM * 0.5, { color: row.color, linetype: row.linetype });
    writer.addText(layer, TEXT_HEIGHT_MM * 8, y, TEXT_HEIGHT_MM, `${text}  ${label('色号', 'color')}${row.color}  ${lineText}  ${row.sampleLayer}`);
    y += rowHeight;
  }
  y += rowHeight;
  writer.addText(layer, 0, y, TEXT_HEIGHT_MM * 2, label('图例（色号 / 线型 / 专业 / 状态）', 'LEGEND (color / linetype / discipline / status)'));
  y += rowHeight + TEXT_HEIGHT_MM * 2;
  writer.addText(layer, 0, y, titleHeight, labelsMode === 'ascii'
    ? 'FLOOR PLAN - MEP ROUTES (1:1 mm, NORTH UP)'
    : '户型管线平面图（1:1 毫米，北朝上）');
}

// --- 墙体 + 洞口 ---

/** 墙盒中心位移（centerOffsetVector，local）投影到该段 DXF 左法线上的毫米数。 */
function centerShiftAlongNormal(piece: { x1: number; z1: number; x2: number; z2: number }, wall: Parameters<typeof centerOffsetVector>[0]): number {
  const shift = centerOffsetVector(wall);
  const [ax, ay] = toDxf(piece.x1, piece.z1);
  const [bx, by] = toDxf(piece.x2, piece.z2);
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-9) return 0;
  const nx = -(by - ay) / len;
  const ny = (bx - ax) / len;
  // shift 是 local (x, z)；DXF 向量 = (shift.x, -shift.z)。
  return (shift.x * nx + -shift.z * ny) * 1000;
}

/**
 * 墙段两侧面线（local 米输入，内部走 toDxf）。法线取墙轴在 DXF 平面上的左法线（y 向北）；
 * centerShiftMm = 墙盒中心相对模型线的位移（沿该法线，毫米；face:* 线别下非零，centerline 为 0）。
 * 两条面线间距恒 = thicknessMm（墙自己的厚度）。
 */
function emitWallFaces(writer: DxfWriter, layer: string, piece: { x1: number; z1: number; x2: number; z2: number }, thicknessMm: number, centerShiftMm: number): void {
  const [ax, ay] = toDxf(piece.x1, piece.z1);
  const [bx, by] = toDxf(piece.x2, piece.z2);
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-4) return;
  const nx = -(by - ay) / len;
  const ny = (bx - ax) / len;
  const half = thicknessMm / 2;
  for (const side of [1, -1]) {
    const offset = centerShiftMm + side * half;
    writer.addLine(layer, ax + nx * offset, ay + ny * offset, bx + nx * offset, by + ny * offset);
  }
}

/** 墙段端封头：横跨墙厚的短线（两端各一条，由 caps[0] / caps[1] 开关）。 */
function emitWallEndCaps(writer: DxfWriter, layer: string, piece: { x1: number; z1: number; x2: number; z2: number }, thicknessMm: number, centerShiftMm: number, caps: [boolean, boolean]): void {
  const [ax, ay] = toDxf(piece.x1, piece.z1);
  const [bx, by] = toDxf(piece.x2, piece.z2);
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-4) return;
  const nx = -(by - ay) / len;
  const ny = (bx - ax) / len;
  const half = thicknessMm / 2;
  const endpoints: Array<[number, number, boolean]> = [[ax, ay, caps[0]], [bx, by, caps[1]]];
  for (const [px, py, on] of endpoints) {
    if (!on) continue;
    writer.addLine(layer, px + nx * (centerShiftMm - half), py + ny * (centerShiftMm - half), px + nx * (centerShiftMm + half), py + ny * (centerShiftMm + half));
  }
}

/** 剪力墙实体填充带：面线之间铺一排实心矩形（沿墙轴 ≤500mm 一格，避免超长多边形）。 */
function fillWallBand(writer: DxfWriter, layer: string, piece: { x1: number; z1: number; x2: number; z2: number }, thicknessMm: number, centerShiftMm: number): void {
  const [ax, ay] = toDxf(piece.x1, piece.z1);
  const [bx, by] = toDxf(piece.x2, piece.z2);
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-4) return;
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  const nx = -uy;
  const ny = ux;
  const half = thicknessMm / 2;
  const cells = Math.max(1, Math.ceil(len / 500));
  for (let i = 0; i < cells; i += 1) {
    const s0 = (i / cells) * len;
    const s1 = ((i + 1) / cells) * len;
    const o0 = centerShiftMm - half;
    const o1 = centerShiftMm + half;
    const p = (s: number, o: number): [number, number] => [ax + ux * s + nx * o, ay + uy * s + ny * o];
    const [x0, y0] = p(s0, o0);
    const [x1, y1] = p(s1, o0);
    const [x2, y2] = p(s1, o1);
    const [x3, y3] = p(s0, o1);
    writer.addTriangle(layer, x0, y0, x1, y1, x2, y2);
    writer.addTriangle(layer, x0, y0, x2, y2, x3, y3);
  }
}

function emitWalls(writer: DxfWriter, elements: SceneElement[]): { shearWalls: number; shearConfirmed: number; demoWalls: number; demoIds: string[] } {
  let shearWalls = 0;
  let shearConfirmed = 0;
  let demoWalls = 0;
  const demoIds: string[] = [];
  for (const element of elements) {
    if (element.type === 'wall_run') {
      // 实体墙声明（如 vanity_screen_halfwall 半墙）：SceneBuilder 按实体墙建 mesh（开放折线，不闭合），
      // DXF 同进墙体图层，否则施工平面缺已设计墙体（codex 审 2026-11-03 blocking）。
      if (element.points.length < 2) continue;
      // 与 wall 同口径画双面线（2026-11-30）：按自己的 thickness / line_datum 解两侧面。
      const runThickness = wallFaces(element).thickness * 1000;
      for (let i = 1; i < element.points.length; i += 1) {
        const a = element.points[i - 1];
        const b = element.points[i];
        const seg = { x1: a.x, z1: a.z, x2: b.x, z2: b.z };
        const shift = centerShiftAlongNormal(seg, element);
        emitWallFaces(writer, DXF_LAYERS.WALL[0], seg, runThickness, shift);
        emitWallEndCaps(writer, DXF_LAYERS.WALL[0], seg, runThickness, shift, [true, i === element.points.length - 1]);
      }
      const [rx, ry] = toDxf(element.points[0].x, element.points[0].z);
      writer.addText(DXF_LAYERS.WALL[0], rx, ry + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM,
        `${element.id} H${element.height.toFixed(2)}`);
      continue;
    }
    if (element.type !== 'wall') continue;
    // 结构分层（2026-11-28 平面示意图：承重与非承重必须区分出图，否则全墙一个画法、
    // 读图方无法分辨哪堵能动）：structure=shear 进 A-WALL-SHEAR（平面渲染粗实心），
    // 其余（fill/new_partition/未标注）留 A-WALL（细线）；待拆除墙进 A-WALL-DEMO
    // （虚线 + 「拆」标注），拆除优先于结构分层。
    // 未标注 structure 的墙按非剪力墙出图——模型只标注剪力墙/新建隔墙（见
    // model-geometry.yaml 墙头注），未标注 ≠ 已确认非承重，待结构图确认后补标。
    const layer = element.demolish
      ? DXF_LAYERS.WALL_DEMO[0]
      : element.structure === 'shear'
        ? DXF_LAYERS.WALL_SHEAR[0]
        : DXF_LAYERS.WALL[0];
    if (element.demolish) {
      demoWalls += 1;
      demoIds.push(element.id);
    } else if (element.structure === 'shear') {
      shearWalls += 1;
      if (element.structure_status === 'confirmed') shearConfirmed += 1;
    }
    // 与 3D 渲染同口径（SceneBuilder.addWallElement）：源段取 wallSourceSegments、按洞切分取
    // wallSolidPiecesBySource（shared/wall-segments.ts 单一实现，平面图导出共用；DXF 按源段分组
    // 消费，摊平版 wallSolidPieces 只给不需要折点封头的消费方）。
    // 双面线（2026-11-30，DXF 审计 P7）：按这道墙自己的 thickness / line_datum（wallFaces 单一解算）
    // 画两条面线；洞口处断开，段端封头横跨墙厚。
    const thicknessMm = wallFaces(element).thickness * 1000;
    const sources = wallSourceSegments(element);
    const groups = wallSolidPiecesBySource(element);
    for (let i = 0; i < sources.length; i += 1) {
      const source = sources[i]!;
      // 墙盒中心位移沿段法线投影（face:* 线别下非零；centerline 为 0）。DXF y = -local z。
      const centerShiftMm = centerShiftAlongNormal(source, element);
      // 拆除墙的洞口随墙作废（墙体本身拆除，洞口无意义），不切分、不出封头。
      const pieces = groups[i]!;
      for (const piece of pieces) {
        emitWallFaces(writer, layer, piece, thicknessMm, centerShiftMm);
      }
      // 段端封头（折线墙的折点 / 端头）：横跨墙厚，读作「墙在此收口」。有无洞口一致都封
      //（复核：此前只在无洞口时画，墙收口有无取决于有没有门，不一致）。洞口两端的封头仍走
      // 下面 A-OPENING 段（既有口径，测试钉住 4 条半线）。
      emitWallEndCaps(writer, layer, source, thicknessMm, centerShiftMm, [true, true]);
      // 剪力墙：面线之间加实体填充带（与 3D「粗实心」口径一致；线宽 60 另由图层承载）。
      if (element.structure === 'shear' && !element.demolish) {
        for (const piece of pieces) fillWallBand(writer, layer, piece, thicknessMm, centerShiftMm);
      }
    }
    if (element.demolish) {
      // 拆除标注：墙中点写「id 拆」，平面渲染虚线 + 该标注；洞口已随墙作废，不再出封头。
      const midX = (element.x1 + element.x2) / 2;
      const midZ = (element.z1 + element.z2) / 2;
      const [tx, ty] = toDxf(midX, midZ);
      writer.addText(layer, tx, ty + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, `${element.id} 拆`);
      continue;
    }
    for (const opening of element.openings ?? []) {
      const [cx, cy] = toDxf(opening.x, opening.z);
      const ends = openingEnds(element, opening);
      if (!ends) continue;
      const [ax, ay] = toDxf(ends.a.x, ends.a.z);
      const [bx, by] = toDxf(ends.b.x, ends.b.z);
      // 洞口封头：垂直于墙向的短线，CAD 上读作「墙在此断开」。封头半长按宿主墙厚度解算
      // （2026-11-29 阶段 1，shared/wall-faces.ts：阶段 1 全墙 thickness 0.12 → ±60mm，与旧
      // OPENING_CAP_MM 常量逐值相同）；face:* 线别下封头段随墙盒中心位移平移
      // （centerOffsetVector → toDxf 同构毫米量，centerline 时为 0）。短线方向两侧都画，
      // capX/capY 沿用原式保证阶段 1 DXF 实体逐字节不变。
      const nx = -ends.uz;
      const nz = ends.ux;
      const capHalfMm = wallFaces(element).thickness * 500;
      const capShift = centerOffsetVector(element);
      const capShiftDx = capShift.x * 1000;
      const capShiftDy = -capShift.z * 1000;
      const capX = -nx * capHalfMm;
      const capY = nz * capHalfMm;
      writer.addLine(DXF_LAYERS.OPENING[0], ax + capShiftDx, ay + capShiftDy, ax + capShiftDx + capX, ay + capShiftDy + capY);
      writer.addLine(DXF_LAYERS.OPENING[0], ax + capShiftDx, ay + capShiftDy, ax + capShiftDx - capX, ay + capShiftDy - capY);
      writer.addLine(DXF_LAYERS.OPENING[0], bx + capShiftDx, by + capShiftDy, bx + capShiftDx + capX, by + capShiftDy + capY);
      writer.addLine(DXF_LAYERS.OPENING[0], bx + capShiftDx, by + capShiftDy, bx + capShiftDx - capX, by + capShiftDy - capY);
      const swingText = opening.swing ? ` swing=${opening.swing}` : '';
      const hingeText = opening.hinge ? ` hinge=${opening.hinge}` : '';
      writer.addText(DXF_LAYERS.OPENING[0], cx, cy + capHalfMm * 2, TEXT_HEIGHT_MM,
        `${opening.id} ${opening.type} W${Math.round(opening.width * 1000)}${swingText}${hingeText}`);
    }
  }
  return { shearWalls, shearConfirmed, demoWalls, demoIds };
}

/**
 * 成品门与门洞回填（2026-12-07 业主批准）：墙线、A-OPENING 封头与 W 标签仍按毛坯洞口；
 * 本函数只新增 A-DOOR（成品门扇 / 开启弧 / 门框外沿）与 A-WALL-INFILL（毛坯 − 成品切口）。
 * 切口唯一来源是 shared/door-swing.ts 的 finishedDoorOpenings；这里不重写门扇/框厚公式。
 */
function emitFinishedDoorsAndInfill(
  writer: DxfWriter,
  elements: SceneElement[],
  roomCenters: ReadonlyMap<string, RoomLayout>,
  label: (text: string, fallback?: string) => string,
  errors: string[],
): void {
  const annotations: DoorAnnotationSpec[] = [];
  for (const wall of elements) {
    if (wall.type !== 'wall' || wall.demolish) continue;
    const finishedOpenings = finishedDoorOpenings(wall);
    for (const opening of wall.openings ?? []) {
      if (opening.type !== 'door'
        || (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined)) continue;
      const source = openingSourceSegment(wall, opening);
      const roughEnds = openingEnds(source, opening);
      const finished = finishedOpenings.find((candidate) => candidate.id === opening.id);
      const finishedEnds = finished ? openingEnds(source, finished) : null;
      const leaf = doorLeaf(source, opening, [...roomCenters.values()]);
      if (!roughEnds || !finished || !finishedEnds || !leaf) {
        errors.push(`洞口 ${opening.id}: 成品门 / 门框外沿无法解算（宿主墙 ${wall.id} 零长度或源段缺失）`);
        continue;
      }
      const thicknessM = wallFaces(wall).thickness;
      const thicknessMm = thicknessM * 1000;
      const shift = centerOffsetVector(wall);
      const centerShiftMm = centerShiftAlongNormal(source, wall);
      const [hx, hy] = toDxf(leaf.hinge.x, leaf.hinge.z);
      const [tx, ty] = toDxf(leaf.hinge.x + leaf.dir.x * leaf.width, leaf.hinge.z + leaf.dir.z * leaf.width);
      writer.addLine(DXF_LAYERS.DOOR[0], hx, hy, tx, ty);
      const foldingDxf = foldingDoorLeafWidths(opening);
      if (foldingDxf) {
        // 三七折叠分扇线：小扇末端短横线标折叠铰（分扇宽与 3D/平面同源）。
        const jx = hx + leaf.closedDir.x * foldingDxf.small * 1000;
        const jy = hy - leaf.closedDir.z * foldingDxf.small * 1000;
        const px = -leaf.closedDir.z * 60; const py = -leaf.closedDir.x * 60;
        writer.addLine(DXF_LAYERS.DOOR[0], jx - px, jy - py, jx + px, jy + py);
      }
      const latch: [number, number] = [hx + leaf.closedDir.x * leaf.width * 1000, hy - leaf.closedDir.z * leaf.width * 1000];
      const leafAngle = Math.atan2(ty - hy, tx - hx);
      const latchAngle = Math.atan2(latch[1] - hy, latch[0] - hx);
      const start = (leafAngle * 180) / Math.PI;
      let delta = (latchAngle - leafAngle) * 180 / Math.PI;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      // DXF 的 ARC 一律从 start_angle **逆时针**扫到 end_angle：门扇→锁边若是顺时针（delta < 0），
      // 起止角必须对调（从锁边逆时针扫回门扇），否则 CAD 读成 360° − |delta| 的大弧
      //（2026-12-07 看图验收发现东南次卧 / 客卫两扇被画成 270°，而带尺寸平面图的同一扇弧是对的）。
      const arcFrom = delta >= 0 ? start : start + delta;
      const arcTo = delta >= 0 ? start + delta : start;
      writer.addArc(DXF_LAYERS.DOOR[0], hx, hy, leaf.width * 1000, arcFrom, arcTo);

      // 门框外沿：成品切口两端各画一组跨墙厚短线，画法与 A-OPENING 封头一致（两端各两条半线）。
      const frameNormal = { x: -finishedEnds.uz, z: finishedEnds.ux };
      for (const end of [finishedEnds.a, finishedEnds.b]) {
        for (const side of [1, -1]) {
          writer.addLine(
            DXF_LAYERS.DOOR[0],
            ...toDxf(end.x + shift.x, end.z + shift.z),
            ...toDxf(end.x + shift.x + frameNormal.x * thicknessM / 2 * side, end.z + shift.z + frameNormal.z * thicknessM / 2 * side),
          );
        }
      }

      // 侧边回填：毛坯洞口边到成品切口边之间、有宽度的每一段，按一小段墙画双面线 + 两端封头。
      const sideInfills: Array<{ a: { x: number; z: number }; b: { x: number; z: number }; width: number }> = [];
      for (const [a, b] of [[roughEnds.a, finishedEnds.a], [finishedEnds.b, roughEnds.b]] as const) {
        const width = Math.hypot(b.x - a.x, b.z - a.z);
        if (width > 1e-6) sideInfills.push({ a, b, width });
      }
      for (const infill of sideInfills) {
        const piece = { x1: infill.a.x, z1: infill.a.z, x2: infill.b.x, z2: infill.b.z };
        emitWallFaces(writer, DXF_LAYERS.WALL_INFILL[0], piece, thicknessMm, centerShiftMm);
        emitWallEndCaps(writer, DXF_LAYERS.WALL_INFILL[0], piece, thicknessMm, centerShiftMm, [true, true]);
      }

      // 门头回填：平面投影 = 成品切口范围 × 墙厚；顶标高相等时不画。
      const roughTop = (opening.sill ?? 0) + opening.height;
      const finishedTop = (finished.sill ?? 0) + finished.height;
      const headerHeight = roughTop - finishedTop;
      if (headerHeight > 1e-6) {
        const corner = (point: { x: number; z: number }, side: 1 | -1): { x: number; z: number } => ({
          x: point.x + shift.x + frameNormal.x * thicknessM / 2 * side,
          z: point.z + shift.z + frameNormal.z * thicknessM / 2 * side,
        });
        const corners = [corner(finishedEnds.a, 1), corner(finishedEnds.b, 1), corner(finishedEnds.b, -1), corner(finishedEnds.a, -1)];
        for (let i = 0; i < corners.length; i += 1) {
          const a = corners[i]!;
          const b = corners[(i + 1) % corners.length]!;
          writer.addLine(DXF_LAYERS.WALL_INFILL[0], ...toDxf(a.x, a.z), ...toDxf(b.x, b.z), { linetype: 'DASHED' });
        }
      }

      const axis = wallSegmentAxis(source);
      if (axis === null) {
        errors.push(`洞口 ${opening.id}: 宿主墙 ${wall.id} 为斜墙，成品门标注的横/竖对齐规则无法解算`);
        continue;
      }
      const outsideLocal = { x: -leaf.dir.x, z: -leaf.dir.z };
      const outsideSide = outsideLocal.x * frameNormal.x + outsideLocal.z * frameNormal.z >= 0 ? 1 : -1;
      const midLocal = { x: (finishedEnds.a.x + finishedEnds.b.x) / 2, z: (finishedEnds.a.z + finishedEnds.b.z) / 2 };
      const faceLocal = {
        x: midLocal.x + shift.x + frameNormal.x * thicknessM / 2 * outsideSide,
        z: midLocal.z + shift.z + frameNormal.z * thicknessM / 2 * outsideSide,
      };
      const mid = toDxf(midLocal.x, midLocal.z);
      const face = toDxf(faceLocal.x, faceLocal.z);
      const size = doorLeafSize(opening);
      const line1 = `${opening.id} ${label('成品门', 'FINISHED DOOR')} ${Math.round(size.width * 1000)}${label('×', 'x')}${Math.round(size.height * 1000)}`;
      const infillParts: string[] = [];
      if (headerHeight > 1e-6) infillParts.push(`${label('门头回填', 'HEADER INFILL')} H${Math.round(headerHeight * 1000)}`);
      if (sideInfills.length > 0) {
        infillParts.push(`${label('侧边回填', 'SIDE INFILL')} ${sideInfills.map((infill) => `W${Math.round(infill.width * 1000)}`).join(' / ')}`);
      }
      annotations.push({
        id: opening.id,
        line1,
        line2: infillParts.length > 0 ? infillParts.join(label('｜', '|')) : undefined,
        axis,
        mid: { x: mid[0], y: mid[1] },
        face: { x: face[0], y: face[1] },
        outside: { x: outsideLocal.x, y: -outsideLocal.z },
        fontHeight: TEXT_HEIGHT_MM,
      });
    }
  }
  const annotationLayout = layoutDoorAnnotations(annotations);
  errors.push(...annotationLayout.errors);
  // boxes[0] 是靠墙的一行，不一定是「成品门」那一行（墙北侧的标注朝上堆叠）：文字与图层按 texts 同序取。
  for (const { spec, boxes, texts, leader } of annotationLayout.placements) {
    const first = boxes[0]!;
    writer.addText(texts[0] === spec.line1 ? DXF_LAYERS.DOOR[0] : DXF_LAYERS.WALL_INFILL[0], (first.minX + first.maxX) / 2, first.minY, spec.fontHeight, texts[0]!, 'center');
    if (boxes.length > 1) {
      const second = boxes[1]!;
      writer.addText(texts[1] === spec.line1 ? DXF_LAYERS.DOOR[0] : DXF_LAYERS.WALL_INFILL[0], (second.minX + second.maxX) / 2, second.minY, spec.fontHeight, texts[1]!, 'center');
    }
    writer.addLine(DXF_LAYERS.WALL_INFILL[0], ...leader, { linetype: 'CONTINUOUS' });
  }
}

// --- 玻璃 / 门 ---

/**
 * 弧感知折线出图（codex 二审 blocking）：折线点带 radius/cx/cz 圆角声明时，经
 * centerlineSamples（shared/arc-polyline.ts，与 3D 窗帘/栏杆同一弧口径）展开为密采样段，
 * 不再把弧控制点当直线折点；圆角点补 R 标注。3D 侧 curtain_run 按 closed 声明、
 * railing_run/shower_screen/frosted_privacy 是 addLineMeshes 系开放折线——DXF 同口径。
 */
function emitArcAwarePolyline(writer: DxfWriter, layer: string, points: ReadonlyArray<{ x: number; z: number; radius?: number }>, closed: boolean): void {
  if (points.length < 2) return;
  const samples = centerlineSamples(points as never, closed);
  const dxfPts = samples.map((sample) => toDxf(sample.x, sample.z));
  writer.addPolyline(layer, dxfPts, false);
  for (const point of points) {
    if ((point.radius ?? 0) > 0) {
      const [x, y] = toDxf(point.x, point.z);
      writer.addText(layer, x, y + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, `R${Math.round(point.radius! * 1000)}`);
    }
  }
}

/**
 * 幕墙带按宿主墙声明厚度画双面线 + 两端封头（B4）：curtain_run 的 thickness 由
 * mergeSceneElements 从宿主墙透传；连续 run 的 parts 逐段带厚度。无宿主墙的抽象夹具
 * 沿用 120mm 符号厚度。弧线经 centerlineSamples 与 3D/DXF 同口径展开。
 */
function emitGlazingBand(writer: DxfWriter, layer: string, points: ReadonlyArray<{ x: number; z: number; radius?: number }>, closed: boolean, thicknessMm: number, capStart: boolean, capEnd: boolean): void {
  if (points.length < 2 || !(thicknessMm > 0)) return;
  const samples = centerlineSamples(points as never, closed);
  const pts = samples.map((sample) => toDxf(sample.x, sample.z));
  if (pts.length < 2) return;
  const half = thicknessMm / 2;
  const normals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-9) continue;
    const nx = -(by - ay) / length;
    const ny = (bx - ax) / length;
    normals.push([nx, ny]);
    writer.addLine(layer, ax + nx * half, ay + ny * half, bx + nx * half, by + ny * half);
    writer.addLine(layer, ax - nx * half, ay - ny * half, bx - nx * half, by - ny * half);
  }
  if (normals.length > 0 && capStart) {
    const [ax, ay] = pts[0];
    const [nx, ny] = normals[0];
    writer.addLine(layer, ax + nx * half, ay + ny * half, ax - nx * half, ay - ny * half);
  }
  if (normals.length > 0 && capEnd) {
    const [bx, by] = pts[pts.length - 1];
    const [nx, ny] = normals[normals.length - 1];
    writer.addLine(layer, bx + nx * half, by + ny * half, bx - nx * half, by - ny * half);
  }
  for (const point of points) {
    if ((point.radius ?? 0) > 0) {
      const [x, y] = toDxf(point.x, point.z);
      writer.addText(layer, x, y + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, `R${Math.round(point.radius! * 1000)}`);
    }
  }
}

function emitGlazingAndDoors(writer: DxfWriter, elements: SceneElement[], warnings: string[], errors: string[], walls: Iterable<MultiPanelSlidingDoorWall>): void {
  const wallList = [...walls];
  for (const element of elements) {
    if (element.type === 'curtain_run') {
      const closed = element.closed ?? false;
      const fallbackThicknessMm = 120; // 无宿主墙的抽象夹具：沿用平面图 120mm 符号厚度
      if (element.parts?.length) {
        for (let index = 0; index < element.parts.length; index++) {
          const part = element.parts[index];
          emitGlazingBand(writer, DXF_LAYERS.GLAZING[0], part.points, false, (part.thickness ?? element.thickness ?? fallbackThicknessMm / 1000) * 1000, index === 0, index === element.parts.length - 1);
        }
      } else {
        emitGlazingBand(writer, DXF_LAYERS.GLAZING[0], element.points, closed, (element.thickness ?? fallbackThicknessMm / 1000) * 1000, !closed, !closed);
      }
      const [x, y] = toDxf(element.points[0].x, element.points[0].z);
      writer.addText(DXF_LAYERS.GLAZING[0], x, y + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, element.id);
    } else if (element.type === 'railing_run' || element.type === 'shower_screen' || element.type === 'frosted_privacy') {
      emitArcAwarePolyline(writer, DXF_LAYERS.GLAZING[0], element.points, false);
      const [x, y] = toDxf(element.points[0].x, element.points[0].z);
      writer.addText(DXF_LAYERS.GLAZING[0], x, y + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, element.id);
    } else if (element.type === 'sliding_door_run' || element.type === 'pocket_door_run') {
      const pts = element.points.map((point) => toDxf(point.x, point.z));
      writer.addPolyline(DXF_LAYERS.DOOR[0], pts, true);
      writer.addText(DXF_LAYERS.DOOR[0], pts[0][0], pts[0][1] + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM,
        `${element.id}${element.panels ? ` x${element.panels}` : ''}`);
    } else if (element.type === 'multi_panel_sliding_door_run') {
      try {
        const geometry = multiPanelSlidingDoorGeometry(element, wallList);
        const line = (a: { x: number; z: number }, b: { x: number; z: number }) => {
          const [x1, y1] = toDxf(a.x, a.z);
          const [x2, y2] = toDxf(b.x, b.z);
          writer.addLine(DXF_LAYERS.DOOR[0], x1, y1, x2, y2);
        };
        for (const panel of geometry.panels) {
          line(
            { x: geometry.start.x + geometry.ux * panel.from + geometry.normal.x * panel.normalOffset, z: geometry.start.z + geometry.uz * panel.from + geometry.normal.z * panel.normalOffset },
            { x: geometry.start.x + geometry.ux * panel.to + geometry.normal.x * panel.normalOffset, z: geometry.start.z + geometry.uz * panel.to + geometry.normal.z * panel.normalOffset },
          );
        }
        line(geometry.frameBand.wetEdge.start, geometry.frameBand.wetEdge.end);
        line(geometry.frameBand.dryEdge.start, geometry.frameBand.dryEdge.end);
        line(geometry.frameBand.wetEdge.start, geometry.frameBand.dryEdge.start);
        line(geometry.frameBand.wetEdge.end, geometry.frameBand.dryEdge.end);
        if (element.open) {
          line({ x: geometry.stack.minX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.minZ });
          line({ x: geometry.stack.maxX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.maxZ });
          line({ x: geometry.stack.maxX, z: geometry.stack.maxZ }, { x: geometry.stack.minX, z: geometry.stack.maxZ });
          line({ x: geometry.stack.minX, z: geometry.stack.maxZ }, { x: geometry.stack.minX, z: geometry.stack.minZ });
        }
        const [labelX, labelY] = toDxf(geometry.track.center.x, geometry.track.center.z);
        const stackLabel = { east: '东叠', west: '西叠', north: '北叠', south: '南叠' }[element.stack_side];
        writer.addText(DXF_LAYERS.DOOR[0], labelX, labelY + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, `${element.id} 三联动 ${element.open ? '开' : '关'} ${stackLabel}`);
      } catch (error) {
        errors.push(`多联动推拉门 ${element.id}: ${(error as Error).message}`);
      }
    } else if (element.type === 'single_pocket_door_run') {
      const geometry = singlePocketDoorGeometry(element);
      if (!geometry) continue;
      const leafA = toDxf(geometry.leaf.x - geometry.ux * geometry.leaf.width / 2, geometry.leaf.z - geometry.uz * geometry.leaf.width / 2);
      const leafB = toDxf(geometry.leaf.x + geometry.ux * geometry.leaf.width / 2, geometry.leaf.z + geometry.uz * geometry.leaf.width / 2);
      writer.addPolyline(DXF_LAYERS.DOOR[0], [leafA, leafB], false);
      const front = geometry.casing.front;
      const frontA = toDxf(front.x - geometry.ux * front.width / 2, front.z - geometry.uz * front.width / 2);
      const frontB = toDxf(front.x + geometry.ux * front.width / 2, front.z + geometry.uz * front.width / 2);
      writer.addPolyline(DXF_LAYERS.DOOR[0], [frontA, frontB], false);
      for (const side of geometry.casing.sides) {
        const sideA = toDxf(side.x - geometry.mountX * side.depth / 2, side.z - geometry.mountZ * side.depth / 2);
        const sideB = toDxf(side.x + geometry.mountX * side.depth / 2, side.z + geometry.mountZ * side.depth / 2);
        writer.addPolyline(DXF_LAYERS.DOOR[0], [sideA, sideB], false);
      }
      writer.addText(DXF_LAYERS.DOOR[0], leafA[0], leafA[1] + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM, `${element.id} 单扇口袋门`);
    }
    // glass_infill / hinged_glass_door 分支已于 issue #98 第三阶段 S1 删除（overlay 0 元素，
    // DEC-2026-09-07-054 客卫玻璃门取消后 hinged 无声明；glass_infill 从未启用）。
  }
}

// --- 房间 ---

function emitRooms(writer: DxfWriter, rooms: RoomLayout[], inputLabels: 'utf8' | 'ascii'): void {
  for (const room of rooms) {
    if (room.semantic_only) continue;
    // 非矩形房间优先声明轮廓（codex 二审 blocking）：layout-resolver 已为客餐厅/主卧/入户
    // 花园输出真实折线边界，外接矩形会跨过真实边界、与面积文字（真实多边形面积）不一致。
    if (room.points && room.points.length >= 3) {
      emitArcAwarePolyline(writer, DXF_LAYERS.ROOM[0], room.points, true);
    } else {
      const west = room.x - room.width / 2;
      const east = room.x + room.width / 2;
      const north = room.z - room.depth / 2;
      const south = room.z + room.depth / 2;
      const [x1, y1] = toDxf(west, north);
      const [x2, y2] = toDxf(east, south);
      writer.addPolyline(DXF_LAYERS.ROOM[0], [[x1, y1], [x2, y1], [x2, y2], [x1, y2]], true);
    }
    const area = room.area ?? room.width * room.depth;
    const [cx, cy] = toDxf(room.x, room.z);
    // ascii 模式显式用 id+sqm（codex 六审 minor）：label() 剥离中文后「客厅 8.0㎡」变「8.0」
    // 非空、fallback 不生效，同面积房间无法区分。
    const roomText = inputLabels === 'ascii'
      ? `${room.id} ${(area ?? 0).toFixed(1)}sqm`
      : `${room.name} ${(area ?? 0).toFixed(1)}㎡`;
    writer.addText(DXF_LAYERS.ROOM[0], cx - ROOM_TEXT_HEIGHT_MM * 2, cy, ROOM_TEXT_HEIGHT_MM, roomText);
  }
}

// --- 家具（摆位与 3D 同口径）---

function emitFurniture(
  writer: DxfWriter,
  furnishings: FurnishingsYaml,
  anchorWallSegments: Map<string, WallLike[]>,
  warnings: string[],
  label: (text: string, fallback?: string) => string,
  errors: string[],
  rooms?: ReadonlyMap<string, RoomAnchor>,
): void {
  // 墙锚参照线与 3D 同口径（codex 二十审 major，SceneBuilder.wallSegments）：带 segments
  // 细分的墙优先传细分段——resolveFurniturePlacement 以数组首段算方向/along 合法域，
  // 主线直传会把 3D 中合法（或被跳过）的锚定家具画错位置或错误保留。
  // 墙段表由调用方经 wallSegmentsFromElements 从 anchorWalls（全量墙，含 suppressed
  // 玻璃线）一次建成，与 placementIndexes 同源；此处不再从 sceneElements 手算第二份。
  const wallSegments = anchorWallSegments;
  // mount 宿主索引与 3D 同一份实现：挂载家具的世界坐标由宿主摆位推出（issue #98 PR-3）。
  const hosts = furnitureHostIndex(Object.values(furnishings ?? {}).flat());
  for (const [roomId, items] of Object.entries(furnishings ?? {})) {
    for (const item of items) {
      // 协调示意代理件不进家具图层（codex 十一审 blocking）：冷凝水几何已由 M-CAND 路线表达，
      // 且此类条目的 x 是端点/路径锚不是矩形中心，居中外框会漂移（wardrobe_entry 实测 0.6m）。
      if (COORDINATION_SCHEMATIC_FURNITURE_TYPES.has(item.type)) {
        warnings.push(`furniture ${roomId}:${item.type}: 协调示意件（冷凝水走向代理），DXF 不画——几何以 M-CAND 候选路线为准`);
        continue;
      }
      const { placement, diagnostic } = resolveFurniturePlacement(item, wallSegments, hosts, rooms === undefined ? undefined : { rooms });
      if (diagnostic !== undefined) {
        // 定位声明解不出来 = 施工摆位不可得：整次导出失败，不出缺件图纸（issue #98 PR-3）。
        errors.push(`furniture ${roomId}:${item.type}: ${diagnostic}`);
        continue;
      }
      if (!placement) continue; // count-only 条目，无平面几何（口径见 AGENTS.md furnishings 条目）
      // 外框尺寸与 3D buildFurniture 同优先级（codex 十六审 major）：length 型的显式
      // length 优先于目录宽，否则外框比实际建模窄（bath_side_cabinet 0.45 vs 0.90）；
      // vanity 走 house.yaml vanity_layout 声明宽深（目录不再存第二套）。
      const { width, depth } = furnitureFootprint(item);
      if (width === undefined || depth === undefined) {
        warnings.push(`furniture ${roomId}:${item.type}: 无 width/depth/length 声明，未导出外框`);
        continue;
      }
      const theta = ((item.rotation ?? 0) * Math.PI) / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const corners: Array<[number, number]> = [];
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const lx = (sx * width) / 2;
        const lz = (sz * depth) / 2;
        const wx = placement.x + lx * cos + lz * sin;
        const wz = placement.z - lx * sin + lz * cos;
        corners.push(toDxf(wx, wz));
      }
      writer.addPolyline(DXF_LAYERS.FURN[0], corners, true);
      // 柜体开孔轮廓 + 舱间隔板（2026-12-19）：只画外框时水槽/机器人舱/隔板在交底图上不可见，
      // 业主误读柜长。开孔几何直取 house.yaml cutouts（offset/size，与 3D 同源），不另算摆位。
      const cutoutLabel: Record<string, string> = {
        sink: '水槽开孔', robot_dock: '机器人舱', cooktop: '灶具开孔', oven: '烤箱开孔',
      };
      const localToWorld = (lx: number, lz: number): [number, number] => toDxf(
        placement.x + lx * cos + lz * sin,
        placement.z - lx * sin + lz * cos,
      );
      for (const cutout of item.cutouts ?? []) {
        const [ox, oz] = cutout.offset ?? cutout.center ?? [0, 0];
        const pts: Array<[number, number]> = [];
        for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          pts.push(localToWorld(ox + (sx * cutout.size[0]) / 2, oz + (sz * cutout.size[1]) / 2));
        }
        writer.addPolyline(DXF_LAYERS.FURN_CUTOUT[0], pts, true);
        const [tx, ty] = localToWorld(ox, oz);
        const name = cutoutLabel[cutout.kind] ?? cutout.kind;
        const dims = `${Math.round(cutout.size[0] * 1000)}×${Math.round(cutout.size[1] * 1000)}`;
        writer.addText(DXF_LAYERS.FURN_CUTOUT[0], tx, ty, TEXT_HEIGHT_MM, label(`${name}${dims}`, `${name}${dims}`), 'center');
      }
      // 水槽舱/机器人舱隔板：同柜同时有 sink 与 robot_dock 开孔时，隔板在机器人开口西沿、通柜深。
      const sinkCutout = item.cutouts?.find((c) => c.kind === 'sink');
      const robotCutout = item.cutouts?.find((c) => c.kind === 'robot_dock');
      if (sinkCutout && robotCutout) {
        const robotWest = (robotCutout.offset?.[0] ?? 0) - robotCutout.size[0] / 2;
        writer.addPolyline(DXF_LAYERS.FURN_CUTOUT[0], [
          localToWorld(robotWest, -depth / 2),
          localToWorld(robotWest, depth / 2),
        ]);
        const [px, py] = localToWorld(robotWest, 0);
        writer.addText(DXF_LAYERS.FURN_CUTOUT[0], px, py, TEXT_HEIGHT_MM, label('隔板', '隔板'), 'center');
      }
      if (item.type === 'flue_shaft' || item.type === 'duct_cover' || item.type === 'masonry_wrap') {
        const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
        writer.addRectSolid(DXF_LAYERS.FURN[0], Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
      }
      const [cx, cy] = toDxf(placement.x, placement.z);
      const furnitureLabel = item.id === 'kitchen.cabinet_run_north_west' ? '水槽机器人复合柜' : item.id === 'kitchen.cabinet_run_north_oven' ? '碗柜' : item.id === 'kitchen.cabinet_run_north_east' ? '东北角柜' : item.type === 'masonry_wrap' ? '烟道包管·砌砖 495×490' : item.type === 'flue_shaft' ? '烟道井·实测 410×460（2026-12-15）' : item.type === 'duct_cover' ? '烟机装饰罩' : item.type === 'entry_furring_wall' ? '玄关柱南假墙·龙骨石膏板' : item.type;
      writer.addText(DXF_LAYERS.FURN[0], cx, cy, TEXT_HEIGHT_MM, label(furnitureLabel, furnitureLabel));
    }
  }
}

// --- 电气（按 type 分层）---

/**
 * 点位平面坐标（issue #98 S1 单一解算）：沿墙点位 = 解算器墙线 datum + 薄板惯例偏移
 * （阶段 1 全墙 centerline 下 = 0.075m，与 3D 渲染 InfrastructureBuilder.placeModel 同一解算
 * 同一偏移——业主 2026-11-07 裁定「DXF 迁就 3D 投影」，施工图点位相对迁移前位移
 * +75 / −25 / −75mm（幅值 25mm 与 75mm 两档，逐档复算见文件头注）是该裁定的预期交付物
 * 变更）；绝对点位（C/D/E/F 组）取声明 x/z；mount 挂载点（issue #98 S2，
 * 起夜灯）取解析器宿主脸解果（宿主移动自动跟随，灯体半厚+surface_gap 由渲染管线追加，
 * 图上圈心 = 灯位锚点，与 3D 灯组 position 同点）。解算失败（along 越界/断引用/缺声明）
 * 返回 null 并把诊断写进 **errors**（与 emitFurniture 的定位诊断同一通道）：点位位置是施工
 * 交付内容，解不出来就整次导出不成立——两个入口（web 按钮与 npm run export:dxf）都只认
 * errors，进 warnings 会让缺电气/给排水点位的图纸照样交付（issue #98「正式 CAD/施工交付
 * 与相关模型验证必须因适用范围内的真实错误失败」）。
 * **不钳位、不回落声明坐标**：回落就是再造一个事实源。
 */
function resolvedPointPosition(
  point: PointPlacementInput,
  pointWalls: ReadonlyMap<string, PointWall>,
  pointMountHosts: ReadonlyMap<string, PointMountHost> | undefined,
  errors: string[],
  siblings?: ReadonlyMap<string, PointPlacementInput>,
): { x: number; z: number } | null {
  const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, pointMountHosts, siblings);
  if (diagnostic !== undefined || !placement) {
    // fail-closed（issue #98 疗法①，与 shared/lighting-fixtures.ts:65 / shared/point-placement.ts
    // resolveMountedPoint 同一口径）：不出圈 + 诊断进 errors，入口据此拒绝交付。
    errors.push(`点位 ${point.id}: 未解析定位（${diagnostic ?? '解算器未返回结果'}）——不出圈，修复声明后重导`);
    return null;
  }
  if (placement.kind === 'absolute' || placement.kind === 'mount') return { x: placement.x, z: placement.z };
  // 薄板惯例偏移（2026-11-29 阶段 1 按墙解算）：模型线到 wall_side 面的距离
  //（placement.wallFaceDistance，shared/wall-faces.ts 按宿主墙声明解出）+ 墙缝 + 半件厚。
  // 阶段 1 全墙 thickness 0.12 + centerline 时 = 0.075，与旧 THIN_PLATE_FACE_OFFSET 常量
  // 逐值相同（常量已废）。
  return {
    x: placement.datum.x + placement.normal.x * (placement.wallFaceDistance + POINT_WALL_GAP + POINT_FIXTURE_HALF_THICKNESS),
    z: placement.datum.z + placement.normal.z * (placement.wallFaceDistance + POINT_WALL_GAP + POINT_FIXTURE_HALF_THICKNESS),
  };
}

function electricalLayer(type: string): readonly [string, number] {
  if (type === 'switch' || type === 'switch_2way' || type === 'ac_controller') return DXF_LAYERS.E_SWITCH;
  if (type.endsWith('light') || type === 'pendant' || type === 'dome' || type === 'wall_lamp' || type === 'led_strip' || type === 'night_light') return DXF_LAYERS.E_LIGHT;
  return DXF_LAYERS.E_POWER;
}

type RestrictLabels = { abstract: string; candidate: string; pending: string; blocked: string; junctionPending: string };

function emitElectrical(
  writer: DxfWriter,
  points: ElectricalPoint[],
  pointWalls: ReadonlyMap<string, PointWall>,
  pointMountHosts: ReadonlyMap<string, PointMountHost> | undefined,
  warnings: string[],
  /** 点位定位诊断通道（issue #98）：与家具同一条 errors——非空即入口拒绝交付。 */
  errors: string[],
  label: (text: string, fallback?: string) => string,
  restrict: RestrictLabels,
  /** 点位 → 回路 单一派生（issue #98 S3）；undefined = 调用方未提供 topology，不标回路。 */
  pointCircuits: ReadonlyMap<string, string> | undefined,
  siblings: ReadonlyMap<string, PointPlacementInput>,
  textLayout: TextLayout,
  /** 房间现行名（2026-12-15 PRIV-08）：点位文字前缀，缺 room 时退 room id。 */
  roomLabel: (room: string | undefined) => string,
): void {
  for (const point of points) {
    // 已知不可用/待核点位（codex 三审 blocking）：sock_balcony_washer 这类 blocked 点
    // 画成普通插座会让施工方按普通点施工。标注限制 + 告警，点位保留（位置是事实，可用性不是）。
    const notUsable = point.serviceability_status === 'blocked' || point.serviceability_status === 'superseded';
    const pendingPos = point.position_status === 'pending' || point.position_status === 'inferred'
      || point.status === 'pending' || point.status === 'inferred';
    // 解析后坐标（2026-11-07 业主裁定「DXF 迁就 3D 投影」）：沿墙点位取解算器墙线 datum 再按
    // 薄板惯例偏移 0.075m（与 3D 渲染同一解算、同一偏移）；mount 挂载点取宿主脸解果（S2）；
    // 解算失败不出圈，并把诊断计入 errors（整次导出失败，不交付缺点位图纸）。
    const position = resolvedPointPosition(point, pointWalls, pointMountHosts, errors, siblings);
    if (!position) continue;
    const [x, y] = toDxf(position.x, position.z);
    const layer = electricalLayer(point.type);
    writer.addCircle(layer[0], x, y, POINT_RADIUS_MM);
    // mount_height 是箱底安装标高（强/弱电箱只有 mount_height 无 height），与 height 同席标注。
    const mountElev = point.height ?? point.mount_height;
    const suffix = notUsable ? ` ${restrict.blocked}` : pendingPos ? ` ${restrict.pending}` : '';
    // count（多联插座底盒数）与 wall_side（安装面）必须随图交付（codex 四审 blocking/major）：
    // 缺 count 施工方会漏配底盒；缺 wall_side 共墙两侧交底会装错面。
    const countText = point.count && point.count > 1 ? ` x${point.count}` : '';
    const sideText = point.wallSide ? ` ${point.wallSide}` : '';
    // 柜面安装件（codex 十一审 major；S2 起宿主由 mount 定位声明解析，标注格式不变）：
    // 宿主柜体与安装面必须随图，否则无法判断固定在哪件柜、哪一面。
    const mountText = point.mountAnchor ? ` M=${point.mountAnchor.furnitureId}/${point.mountAnchor.face}` : '';
    // 房间名（2026-12-15 PRIV-08）：编号与类型之间带所属房间现行名，只改文字不改圈心坐标。
    const roomText = roomLabel(point.room);
    // 文字走 TextLayout 错开（圈心不动——圈心就是放线位置）；同墙同 along 的多个点位圈重合时只错文字。
    const pointText = label(`${point.id}${roomText ? ` ${roomText}` : ''} ${point.type}${mountElev !== undefined ? ` H${mountElev}` : ''}${countText}${sideText}${mountText}${pointCircuits?.get(point.id) ? ` ${pointCircuits.get(point.id)}` : ''}${suffix}`, point.id);
    textLayout.placeLabel(writer, layer[0], pointText, x + POINT_RADIUS_MM, y + POINT_RADIUS_MM, TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
    if (notUsable) {
      warnings.push(`electrical ${point.id}: serviceability ${point.serviceability_status}（H${mountElev ?? '?'} 落点不可用，不得按普通点施工）`);
    } else if (pendingPos) {
      warnings.push(`electrical ${point.id}: 位置待核（position_status ${point.position_status ?? point.status}），交底前须复尺`);
    }
  }
}

// --- 吊顶（area 四元组角点，米；fillet 圆角 v1 不画，只出矩形外包络）---

function emitCeiling(writer: DxfWriter, zones: CeilingZone[], warnings: string[], label: (text: string, fallback?: string) => string, inputLabels: 'utf8' | 'ascii'): void {
  // 设备舱物化+语义解释（第 2/3 步）：框边开孔派生注入，交底标签按内容
  // 解释边带读法（有风口=空调立面/无风口=双眼皮边吊）；幂等。
  zones = materializeCeilingBays(zones);
  const bays = resolveCeilingBays(zones);
  for (const zone of zones) {
    if (!zone.area) {
      // 无 area 的分区（如 ac_indoor 内机预留位）无平面矩形可画，显形跳过。
      warnings.push(`ceiling ${zone.id} (${zone.type}): 无 area 四元组，未导出`);
      continue;
    }
    const [x1, z1, x2, z2] = zone.area;
    const [ax, ay] = toDxf(Math.min(x1, x2), Math.min(z1, z2));
    const [bx, by] = toDxf(Math.max(x1, x2), Math.max(z1, z2));
    writer.addPolyline(DXF_LAYERS.C_CEIL[0], [[ax, ay], [bx, ay], [bx, by], [ax, by]], true);
    // 声明了圆角/阴角弧的分区（codex 七审 major）：DXF 出的是矩形包络，不可直接按线放样。
    // 这是**有意分歧**不算重复事实：3D 与算量的弧口径走 shared/arc.ts 的 tangentArc
    // （切点/弧心 descriptor）+ CeilingZoneBuilder 采样，DXF 施工图只给矩形外包络，
    // 放线以 3D/算量口径为准——warning 点名 descriptor，避免读者去找第三套弧词汇。
    const rounded = zone.frame !== undefined || (zone.corner_radius ?? 0) > 0 || Object.keys(zone.corner_radii ?? {}).length > 0 || Object.keys(zone.concave_fillets ?? {}).length > 0;
    // 2026-12-26 波浪双弧边（wave_edge）同理：DXF 只出矩形包络，必须显形告警，不得静默按矩形放线。
    const wave = zone.wave_edge !== undefined || zone.frame?.wave !== undefined;
    const approxSuffix = wave
      ? (inputLabels === 'ascii' ? ' RECT-ENVELOPE ONLY-NO WAVE' : ' 矩形示意-波浪弧未表达')
      : rounded
        ? (inputLabels === 'ascii' ? ' RECT-ENVELOPE ONLY-NO FILLET' : ' 矩形示意-圆角未表达')
        : '';
    if (wave) warnings.push(`ceiling ${zone.id}: 声明了波浪双弧边（框轮廓 wave，弧口径见 shared/ceiling-frame.ts 的 ceilingWaveOutline），DXF 为矩形包络示意，不可直接放线，须按交底参数 1:1 放样`);
    else if (rounded) warnings.push(`ceiling ${zone.id}: 声明了圆角/阴角弧（切点/弧心见 shared/arc.ts 的 tangentArc），DXF 为矩形包络示意，不可直接放线`);
    const readingSuffix = zone.frame && inputLabels !== 'ascii'
      ? ` ${ceilingFrameReadingSummary(zone, bays)}`
      : '';
    writer.addText(DXF_LAYERS.C_CEIL[0], ax, by + TEXT_HEIGHT_MM, TEXT_HEIGHT_MM,
      label(`${zone.id} ${zone.type}${zone.thickness !== undefined ? ` T${zone.thickness}` : ''}${approxSuffix}${readingSuffix}`, `${zone.id} ${zone.type}`));
  }
}

// --- 地面分区 + 墙面做法 ---

/**
 * 一段墙面做法出图（贴砖带 / 涂装带 / 踢脚线共用）。
 *
 * 2026-11-07 issue #98 第三阶段 S4：调用方的数据源从「overlay 平级元素 wall_region /
 * paint_region」改为「墙对象特征 wall.finish.tile_bands / paint_bands」——元素类型没了，
 * 但出图口径逐条未改（along 沿折线累计、越界显形、跨转角逐段、共墙双面标注分侧）。
 * `declaredType` 只用于告警文案里指名声明的来源类型，保持历史可读。
 */
function emitWallFinishBand(
  writer: DxfWriter,
  wall: Extract<SceneElement, { type: 'wall' }>,
  band: { id: string; room: string; along: [number, number]; bottom?: number; height?: number },
  layer: readonly [string, number],
  declaredType: string,
  splitByOpenings: boolean,
  roomCenters: Map<string, { x: number; z: number }>,
  warnings: string[],
  label: (text: string, fallback?: string) => string,
): void {
  // along 沿折线链逐段累计（与 3D SceneBuilder.pointAt 同口径）：带 segments 细分的墙
  // 不能按主线直插，否则子线段错位。区间越界按 3D 同款显形跳过。
  const chain: Array<{ x1: number; z1: number; x2: number; z2: number }> = wall.segments?.length
    ? wall.segments
    : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
  const total = polylineLength(chain);
  const from = Math.min(band.along[0], band.along[1]);
  const to = Math.max(band.along[0], band.along[1]);
  if (!(total > 0) || from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
    warnings.push(`${declaredType} ${band.id}: along [${from}, ${to}] 超出墙 ${wall.id} 长度 ${total.toFixed(3)}，未导出`);
    return;
  }
  // 沿折线链逐段裁剪（codex 四审 blocking，与 3D clipAlongSpan 同口径）：区间跨转角时
  // 保留全部墙段，不连起终点弦；每段独立画线。
  const clipped = clipAlongSpan(chain, from, to);
  if (clipped.length === 0) {
    warnings.push(`${declaredType} ${band.id}: 区间 [${from}, ${to}] 裁剪后为空（墙 ${wall.id}），未导出`);
    return;
  }
  // 踢脚线按完成状态门洞切分（2026-12-07）：成品门按 finishedDoorOpenings 的框外沿切口断开，
  // 回填段保持连续，与 3D 踢脚同口径；贴砖/涂漆带仍不扣洞，保持毛坯施工图口径。
  const finishedOpenings = splitByOpenings ? finishedDoorOpenings(wall) : [];
  const spans = splitByOpenings && wall.openings?.length
    ? clipped.flatMap((piece) => splitSegmentByOpenings({ x1: piece.a.x, z1: piece.a.z, x2: piece.b.x, z2: piece.b.z }, finishedOpenings))
    : clipped.map((piece) => ({ x1: piece.a.x, z1: piece.a.z, x2: piece.b.x, z2: piece.b.z }));
  if (spans.length === 0) {
    warnings.push(`${declaredType} ${band.id}: 区间被洞口完全覆盖（墙 ${wall.id}），未导出`);
    return;
  }
  for (const span of spans) {
    writer.addLine(layer[0], ...toDxf(span.x1, span.z1), ...toDxf(span.x2, span.z2));
  }
  // height 是**顶标高**（SceneBuilder 按 height - bottom 建带高），不是带高——标注直接用声明顶标高。
  const bottom = band.bottom ?? 0;
  const topText = band.height !== undefined ? band.height.toFixed(2) : '?';
  // 共墙双面声明（codex 八审 blocking）：线在同一中心线是出图惯例，但标注必须分侧——
  // 文字沿墙法线朝声明房间侧偏移 300mm + 标注房间归属，两侧做法（如阳台 0.30m / 客卫 2.65m）不再叠印。
  const [ax, ay] = toDxf(spans[0].x1, spans[0].z1);
  let [tx, ty] = [ax, ay + TEXT_HEIGHT_MM];
  const center = roomCenters.get(band.room);
  if (center) {
    const wdx = wall.x2 - wall.x1;
    const wdz = wall.z2 - wall.z1;
    const wlen = Math.hypot(wdx, wdz);
    if (wlen > 1e-9) {
      const nx = -wdz / wlen;
      const nz = wdx / wlen;
      const midX = (wall.x1 + wall.x2) / 2;
      const midZ = (wall.z1 + wall.z2) / 2;
      const sideSign = (center.x - midX) * nx + (center.z - midZ) * nz >= 0 ? 1 : -1;
      // 法线是 local 坐标（y-up，z 南北）；DXF y = -local z，z 分量必须取反（codex 九审 blocking），
      // 否则横墙两侧标注互换落到对侧房间。
      tx = ax + sideSign * nx * 300;
      ty = ay + sideSign * (-nz) * 300 + TEXT_HEIGHT_MM;
    }
  }
  writer.addText(layer[0], tx, ty, TEXT_HEIGHT_MM,
    label(`${band.id} [${band.room}] ${bottom.toFixed(2)}~${topText}m`, band.id));
}

function emitFloorAndWallFinishes(
  writer: DxfWriter,
  elements: SceneElement[],
  wallsById: Map<string, Extract<SceneElement, { type: 'wall' }>>,
  roomCenters: Map<string, { x: number; z: number }>,
  warnings: string[],
  label: (text: string, fallback?: string) => string,
): void {
  for (const element of elements) {
    if (element.type === 'floor_region') {
      if (element.points.length < 3) continue;
      // 圆角随声明走（codex 六审 blocking，与 3D roundedShape 同弧口径）：带 radius 的
      // 控制点经 centerlineSamples 展开，不出外接矩形（会越过真实边界、与算量面积不一致）。
      emitArcAwarePolyline(writer, DXF_LAYERS.F_FLOOR[0], element.points, true);
      const sampled = centerlineSamples(element.points as never, true);
      const centroid = sampled.reduce<[number, number]>(([sx, sy], point) => {
        const [x, y] = toDxf(point.x, point.z);
        return [sx + x / sampled.length, sy + y / sampled.length];
      }, [0, 0]);
      writer.addText(DXF_LAYERS.F_FLOOR[0], centroid[0], centroid[1], TEXT_HEIGHT_MM, element.id);
    } else if (element.type === 'wall') {
      // 面层配方（S4 下沉）：贴砖带/涂装带是墙对象自己的特征，按墙出图。
      // 实体集合与逐条几何口径同下沉前（A-WFIN-TILE 18 条 / A-WFIN-PAINT 31 条），
      // 只是遍历顺序从「历史声明序」变为「按墙归组」。
      for (const band of element.finish?.tile_bands ?? []) {
        emitWallFinishBand(writer, element, band, DXF_LAYERS.WFIN_TILE, 'wall_region', false, roomCenters, warnings, label);
      }
      for (const band of element.finish?.paint_bands ?? []) {
        emitWallFinishBand(writer, element, band, DXF_LAYERS.WFIN_PAINT, 'paint_region', false, roomCenters, warnings, label);
      }
    } else if (element.type === 'skirting_region') {
      const wall = wallsById.get(element.wall);
      if (!wall) {
        warnings.push(`${element.type} ${element.id}: 引用的墙 ${element.wall} 不在 sceneElements，未导出`);
        continue;
      }
      emitWallFinishBand(writer, wall, element, DXF_LAYERS.SKIRT, element.type, true, roomCenters, warnings, label);
    }
  }
}

// --- MEP（与 3D 渲染同口径：resolveMepRoutes → resolved.points）---

/** 候选/需求示意/非物理/待复核路线不是施工放线依据（codex 审 2026-11-03 blocking）——隔离 M-CAND-<专业>。 */
function isCandidateRoute(resolved: ReturnType<typeof resolveMepRoutes>['routes'][number]): boolean {
  return !resolved.metadata.physicalRoute
    || resolved.metadata.pendingReview === true
    || resolved.route.route_kind === 'candidate'
    || resolved.route.route_kind === 'requirement';
}

/** 升降符号小圆半径（mm）与标高字高。 */
const RISE_SYMBOL_RADIUS_MM = 60;
const RISE_TEXT_HEIGHT_MM = 80;
/** 管线支撑站符号半径 / 字高（mm）；与路线同图层，候选路线仍随 M-CAND 隔离。 */
const SUPPORT_SYMBOL_RADIUS_MM = 40;
const SUPPORT_TEXT_HEIGHT_MM = 60;
/** 流向箭头长度 / 半宽（mm）。 */
const FLOW_ARROW_LENGTH_MM = 180;
const FLOW_ARROW_HALF_WIDTH_MM = 60;

/** 起终标高文字：有高差写 H起→终，等高写 H。 */
function elevationText(from: { y?: number }, to: { y?: number }, arrowGlyph: string): string {
  const fromY = from.y;
  const toY = to.y;
  if (fromY !== undefined && toY !== undefined) {
    return Math.abs(fromY - toY) > 1e-6
      ? ` H${fromY.toFixed(2)}${arrowGlyph}${toY.toFixed(2)}`
      : ` H${fromY.toFixed(2)}`;
  }
  return '';
}

/** 规格文字：优先实际 spec（diameter 可只是协调包络），否则圆管写 φ 毫米、风管写 宽×深 毫米。 */
function routeSpecText(route: { spec?: string; diameter?: number; width?: number; depth?: number }): string {
  if (route.spec !== undefined) return route.spec;
  if (route.diameter !== undefined) return `φ${Math.round(route.diameter * 1000)}`;
  if (route.width !== undefined && route.depth !== undefined) return `${Math.round(route.width * 1000)}×${Math.round(route.depth * 1000)}`;
  return '';
}

/**
 * 重力管流向箭头的三角顶点（DXF 坐标）。方向只从解算器点序（from → to）推，且只对
 * 排水 / 冷凝水里 method 明示为重力流动的路线画；其它一律不画——不猜。
 */
function gravityArrow(resolved: ReturnType<typeof resolveMepRoutes>['routes'][number]): Array<[number, number]> | null {
  if (!GRAVITY_DISCIPLINES.has(resolved.route.layer)) return null;
  if (!GRAVITY_FLOW_METHODS.test(resolved.route.method ?? '')) return null;
  const pts = resolved.points.map((point) => toDxf(point.x, point.z));
  // 取最长的一段平面段放箭头（短段上箭头会盖住两端）。
  let best = -1;
  let bestLength = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const length = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (length > bestLength) { bestLength = length; best = i; }
  }
  if (best < 0 || bestLength < FLOW_ARROW_LENGTH_MM * 2) return null;
  const [ax, ay] = pts[best - 1];
  const [bx, by] = pts[best];
  const ux = (bx - ax) / bestLength;
  const uy = (by - ay) / bestLength;
  return arrowHead([(ax + bx) / 2, (ay + by) / 2], [ux, uy], FLOW_ARROW_LENGTH_MM);
}

/** 实心三角：尖端在 mid + u*len/2，底边在 mid - u*len/2。 */
function arrowHead(mid: [number, number], u: [number, number], length: number): Array<[number, number]> {
  const half = length / 2;
  const tip: [number, number] = [mid[0] + u[0] * half, mid[1] + u[1] * half];
  const bx = mid[0] - u[0] * half;
  const by = mid[1] - u[1] * half;
  const n: [number, number] = [-u[1], u[0]];
  return [tip, [bx + n[0] * FLOW_ARROW_HALF_WIDTH_MM, by + n[1] * FLOW_ARROW_HALF_WIDTH_MM], [bx - n[0] * FLOW_ARROW_HALF_WIDTH_MM, by - n[1] * FLOW_ARROW_HALF_WIDTH_MM]];
}

/**
 * 路线几何：逐段画线；相邻两点平面位置相同、只是高度不同的竖直段不画零长度 LINE，
 * 改画升降符号（小圆 + 起终标高）。整条路线都竖直时照旧画一个圆 + 标高文字。
 * 路线文字垂直偏移到线的一侧（不压线），并经 TextLayout 与其它文字错开。
 */
function emitRouteGeometry(
  writer: DxfWriter,
  textLayout: TextLayout,
  layer: string,
  points: Array<{ x: number; y?: number; z: number }>,
  routeText: string,
  arrow: Array<[number, number]> | null,
): void {
  const pts = points.map((point) => toDxf(point.x, point.z));
  const xs = pts.map(([x]) => x);
  const ys = pts.map(([, y]) => y);
  const planZero = Math.max(...xs) - Math.min(...xs) < 1e-6 && Math.max(...ys) - Math.min(...ys) < 1e-6;
  if (planZero) {
    writer.addCircle(layer, pts[0][0], pts[0][1], POINT_RADIUS_MM);
    textLayout.placeLabel(writer, layer, routeText, pts[0][0] + POINT_RADIUS_MM, pts[0][1] + POINT_RADIUS_MM, TEXT_HEIGHT_MM, pts[0][0], pts[0][1]);
    return;
  }
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) {
      // 竖直段：升降符号。升降文字写「起→终」标高。
      const [vx, vy] = toDxf(a.x, a.z);
      writer.addCircle(layer, vx, vy, RISE_SYMBOL_RADIUS_MM);
      const riseText = elevationText(a, b, '↑↓');
      textLayout.placeLabel(writer, layer, riseText, vx + RISE_SYMBOL_RADIUS_MM, vy + RISE_SYMBOL_RADIUS_MM, RISE_TEXT_HEIGHT_MM, vx, vy, POINT_LABEL_OPTIONS);
      continue;
    }
    writer.addLine(layer, ...toDxf(a.x, a.z), ...toDxf(b.x, b.z));
  }
  if (arrow) writer.addTriangle(layer, arrow[0][0], arrow[0][1], arrow[1][0], arrow[1][1], arrow[2][0], arrow[2][1]);
  // 文字放在最长平面段中点、垂直偏移 1.6 倍字高到线的一侧（法线左侧）。
  const anchor = longestSegmentMidpointOffset(pts, TEXT_HEIGHT_MM * 1.6);
  textLayout.placeLabel(writer, layer, routeText, anchor.x, anchor.y, TEXT_HEIGHT_MM, anchor.lineX, anchor.lineY);
}

/** 最长平面段的中点，沿线左法线偏移 offset（同时返回偏移向量，供引线回到线上）。 */
function longestSegmentMidpointOffset(pts: ReadonlyArray<readonly [number, number]>, offset: number): { x: number; y: number; lineX: number; lineY: number } {
  let best = 0;
  let bestLength = -1;
  for (let i = 1; i < pts.length; i += 1) {
    const length = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (length > bestLength) { bestLength = length; best = i; }
  }
  // 返回文字锚点 (x, y) 与引线起点 (lineX, lineY) = 线上那一点。
  if (best === 0) return { x: pts[0][0] + offset, y: pts[0][1] + offset, lineX: pts[0][0], lineY: pts[0][1] };
  const [ax, ay] = pts[best - 1];
  const [bx, by] = pts[best];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = -(by - ay) / len;
  const ny = (bx - ax) / len;
  return { x: (ax + bx) / 2 + nx * offset, y: (ay + by) / 2 + ny * offset, lineX: (ax + bx) / 2, lineY: (ay + by) / 2 };
}

/** 把显式支撑站画到路线同图层：小圆 + `<route>:S<n>`，候选路线自然随 M-CAND 隔离。 */
function emitSupportStations(
  writer: DxfWriter,
  textLayout: TextLayout,
  layer: string,
  route: MepCoordination['routes'][number],
  points: Array<{ x: number; y?: number; z: number }>,
): void {
  const stations = mepRouteSupportPoints(route, points);
  stations.forEach((station, index) => {
    const [x, y] = toDxf(station.x, station.z);
    writer.addCircle(layer, x, y, SUPPORT_SYMBOL_RADIUS_MM);
    textLayout.placeLabel(writer, layer, `${route.id}:S${index + 1}`, x + SUPPORT_SYMBOL_RADIUS_MM, y + SUPPORT_SYMBOL_RADIUS_MM, SUPPORT_TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
  });
}

/** 把显式登记的实体拆改孔画到其 canonical route 的同一专业图层。 */
function emitAlterationPenetrationsForRoute(options: {
  writer: DxfWriter;
  textLayout: TextLayout;
  layer: string;
  coordination: MepCoordination;
  sources: MepEndpointSources;
  routeId: string;
  points: Array<{ x: number; y?: number; z: number }>;
  errors: string[];
}): void {
  const { writer, textLayout, layer, coordination, sources, routeId, points, errors } = options;
  for (const hole of coordination.alteration_penetrations ?? []) {
    if (hole.route_id !== routeId) continue;
    const wall = sources.pointWalls?.get(hole.wall);
    if (!wall || wall.segments.length === 0) {
      errors.push(`mep alteration ${hole.id}: wall ${hole.wall} 无几何，未导出孔位——修复声明后重导`);
      continue;
    }
    const first = wall.segments[0];
    const derived = deriveMepPenetrationPoint(points, { x1: first.x1, z1: first.z1, x2: first.x2, z2: first.z2, segments: [...wall.segments] });
    if (!('point' in derived)) {
      errors.push(`mep alteration ${hole.id}: 无法派生唯一穿墙点，未导出孔位——修复声明后重导`);
      continue;
    }
    const [x, y] = toDxf(derived.point.x, derived.point.z);
    const radius = hole.hole_diameter * 1000 / 2;
    writer.addCircle(layer, x, y, radius);
    const text = `${hole.id} φ${Math.round(hole.hole_diameter * 1000)} H${hole.height.toFixed(2)}`;
    textLayout.placeLabel(writer, layer, text, x + radius, y + radius, SUPPORT_TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
  }
}

function emitMep(
  writer: DxfWriter,
  coordination: MepCoordination,
  sources: MepEndpointSources,
  warnings: string[],
  /** 路线端点悬空诊断通道：与家具摆位/点位定位同一条 errors——非空即入口拒绝交付。 */
  errors: string[],
  label: (text: string, fallback?: string) => string,
  restrict: RestrictLabels,
  labelsMode: 'utf8' | 'ascii',
  notes: string[],
  textLayout: TextLayout,
): void {
  let viaElevationNoted = false;
  const report = resolveMepRoutes(coordination, sources);
  for (const resolved of report.routes) {
    if (resolved.unresolved.length > 0) {
      // fail-closed（issue #98，与 resolvedPointPosition 同一口径）：路线端点是施工放线
      // 内容，from/to 解不出来就整次导出不成立——跳过该路线后 M-ROUTE 照样出图，等于
      // 交付一张缺路线的施工图。诊断进 errors，两个入口据此拒绝交付。
      errors.push(`mep route ${resolved.route.id}: 端点未解析（${resolved.unresolved.join('/')}）——不导出该路线，修复声明后重导`);
      continue;
    }
    const points = resolved.points;
    if (points.length < 2) continue;
    const candidate = isCandidateRoute(resolved);
    // 专业 → 子图层（2026-11-30，DXF 审计 P2）：候选 M-CAND-<后缀> / 正式 M-ROUTE-<后缀>。
    // 专业不在表里 → 报错并点名路线 id，不归默认层（routeLayerName 抛错）。
    let layerName: string;
    try {
      layerName = routeLayerName(resolved.route.layer, candidate);
    } catch (error) {
      errors.push(`mep route ${resolved.route.id}: ${(error as Error).message}`);
      continue;
    }
    if (candidate) {
      warnings.push(`mep route ${resolved.route.id}: ${resolved.route.route_kind ?? 'nonphysical'}${resolved.metadata.pendingReview ? '/待复核' : ''}，已隔离至 ${layerName}（非放线依据）`);
    }
    // 标高读统一出口 resolved.points 首尾（codex 九审 blocking）：实际几何用了
    // route.from_height/to_height 覆盖端点原始 y，读 resolved.from/to 会标错覆盖值。
    // 等高也标（codex 十审 major）：DXF 全部投到零高度，不标 H 则敷设高度不可还原。
    const arrowGlyph = labelsMode === 'ascii' ? '->' : '→';
    const elevText = elevationText(points[0], points[points.length - 1], arrowGlyph);
    if (points.some((point, index) => index > 0 && index < points.length - 1 && point.y !== undefined
      && (points[0].y === undefined || Math.abs(point.y - points[0].y) > 1e-6))) {
      if (!viaElevationNoted) {
        viaElevationNoted = true;
        notes.push('MEP ROUTE INTERMEDIATE ELEVATIONS NOT PLOTTED: route mid-point height changes are not expressed on plan');
      }
    }
    // 路线文字（2026-11-30，DXF 审计 P5）：只写「编号 + 规格/管径 + 标高」——编号用 route.id，
    // 不用 route.label（label 是 20~105 字的中文说明，正是「拖一长串」的来源）；不带说明后缀，
    // 「候选-非放线依据」由图层名 + 图例表达。上限 ROUTE_TEXT_MAX_CHARS 由测试钉住。
    const specText = routeSpecText(resolved.route);
    const routeText = `${resolved.route.id} ${specText}${elevText}`;
    emitRouteGeometry(writer, textLayout, layerName, points, routeText, gravityArrow(resolved));
    emitSupportStations(writer, textLayout, layerName, resolved.route, points);
    emitAlterationPenetrationsForRoute({ writer, textLayout, layer: layerName, coordination, sources, routeId: resolved.route.id, points, errors });
  }
  // junction 随关联路线隔离（codex 二审 major）：汇流节点的 inlet/outlet 路线任一是候选，
  // 节点就跟去 M-CAND——否则关掉候选层会留下看似可放线的孤立正式节点。
  const candidateRoutes = new Set(report.routes.filter(isCandidateRoute).map((resolved) => resolved.route.id));
  for (const junction of coordination.junctions) {
    const [x, y] = toDxf(junction.position.x, junction.position.z);
    const linkedCandidate = [...junction.inlet_routes, junction.outlet_route].some((routeId) => candidateRoutes.has(routeId));
    const layer = linkedCandidate ? DXF_LAYERS.M_CAND : DXF_LAYERS.M_ROUTE;
    if (linkedCandidate) {
      warnings.push(`mep junction ${junction.id}: 关联候选路线，已随迁 M-CAND（待现场核验）`);
    }
    writer.addCircle(layer[0], x, y, POINT_RADIUS_MM);
    const junctionText = label(linkedCandidate ? `${junction.id} ${restrict.junctionPending}` : junction.id, junction.id);
    textLayout.placeLabel(writer, layer[0], junctionText, x + POINT_RADIUS_MM, y + POINT_RADIUS_MM, TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
  }
  // 候选 anchor（codex 十审 blocking）：pending/inferred 状态、或与已隔离候选 junction 同 id
  // 的节点（如 condensate_living_dining_merge），必须随候选机制隔离 M-CAND——否则关掉候选层
  // 后正式设备层仍留候选点，破坏隔离约定。
  const candidateJunctionIds = new Set(
    report.routes
      .filter(isCandidateRoute)
      .flatMap((resolved) => {
        const ids = new Set<string>();
        for (const junction of coordination.junctions) {
          if (junction.inlet_routes.includes(resolved.route.id) || junction.outlet_route === resolved.route.id) {
            ids.add(junction.id);
          }
        }
        return [...ids];
      }),
  );
  for (const anchor of sources.hvacAnchors) {
    // 候选判定先于位置解析（issue #195 第 3 条）：候选/示意图层的异常不应拖垮正式交付。
    const candidate = anchor.status === 'pending' || anchor.status === 'inferred' || candidateJunctionIds.has(anchor.id);
    // 内机普遍经 ref: {source: ceiling} 定位（无直接 position）——复用 resolveMepEndpoint 解析引用
    // （与管路端点同口径）。解析失败按 issue #98「严格输出」分两档（issue #195 第 3 条）：
    //   · 正式 anchor（confirmed / 未声明候选态）：断引用 = 交付物缺设备定位，进 errors 整次
    //     导出拒绝交付（与 mep route 端点 fail-closed 同口径）；
    //   · 候选/需求示意 anchor（pending/inferred/关联候选 junction）：本就隔离在 M-CAND、
    //     非放线依据，保持 warning + 跳过——不得把它们一起 fail 掉。
    const position = anchor.position
      ? { x: anchor.position.x, z: anchor.position.z }
      : resolveMepEndpoint(anchor.id, sources, coordination.junctions);
    if (!position) {
      const message = `mep anchor ${anchor.id}: 无 position 且引用无法解析`;
      if (candidate) {
        warnings.push(`${message}，未导出（候选/示意 anchor 已跳过，M-CAND 非放线依据）`);
      } else {
        errors.push(`${message}——正式 HVAC anchor 定位不可得，不导出该设备圈，修复声明后重导`);
      }
      continue;
    }
    const layer = candidate ? DXF_LAYERS.M_CAND : DXF_LAYERS.M_HVAC;
    const [x, y] = toDxf(position.x, position.z);
    writer.addCircle(layer[0], x, y, POINT_RADIUS_MM * 2);
    const anchorText = label(candidate ? `${anchor.id} ${restrict.pending}` : anchor.status !== 'confirmed' ? `${anchor.id} ${anchor.status}` : anchor.id, anchor.id);
    textLayout.placeLabel(writer, layer[0], anchorText, x + POINT_RADIUS_MM * 2, y + POINT_RADIUS_MM * 2, TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
    if (candidate) {
      warnings.push(`mep anchor ${anchor.id}: ${anchor.status}${candidateJunctionIds.has(anchor.id) ? '/候选汇流节点' : ''}，已隔离 M-CAND`);
    }
  }
  for (const terminal of sources.hvacTerminals) {
    // 候选风口（codex 六审 blocking）：condensate_drain_candidate / confirmed:false / pending
    // 声明「不是施工点」，随候选机制隔离 M-CAND；正式风口也补 id（此前无名称）。
    const candidate = terminal.kind === 'condensate_drain_candidate'
      || terminal.confirmed === false
      || terminal.status === 'pending' || terminal.status === 'inferred';
    const layer = candidate ? DXF_LAYERS.M_CAND : DXF_LAYERS.M_HVAC;
    const [x, y] = toDxf(terminal.position.x, terminal.position.z);
    writer.addCircle(layer[0], x, y, POINT_RADIUS_MM / 2);
    const terminalText = label(candidate ? `${terminal.id} ${restrict.pending}` : terminal.id, terminal.id);
    textLayout.placeLabel(writer, layer[0], terminalText, x + POINT_RADIUS_MM / 2, y + POINT_RADIUS_MM / 2, TEXT_HEIGHT_MM, x, y, POINT_LABEL_OPTIONS);
    if (candidate) {
      warnings.push(`mep terminal ${terminal.id}: ${terminal.kind ?? terminal.status}，已隔离 M-CAND（非施工点）`);
    }
  }
  for (const outdoor of sources.outdoor) {
    // 无 id/坐标的外机条目跳过（防御：坏 fixture/半声明数据不崩整次导出）
    if (typeof outdoor.x !== 'number' || typeof outdoor.z !== 'number') continue;
    const [x, y] = toDxf(outdoor.x, outdoor.z);
    writer.addCircle(DXF_LAYERS.M_HVAC[0], x, y, POINT_RADIUS_MM * 3);
    writer.addText(DXF_LAYERS.M_HVAC[0], x + POINT_RADIUS_MM * 3, y + POINT_RADIUS_MM * 3, TEXT_HEIGHT_MM, label(outdoor.id ?? 'outdoor', outdoor.id ?? 'outdoor'));
  }
}
