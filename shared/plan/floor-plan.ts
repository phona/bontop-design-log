/**
 * 平面图装配（施工用墙体定位图，SVG）。入口 `npm run export:plan:dims`（scripts/render/plan/export-plan.ts）。
 * （`npm run export:plan` 是另一条命令：1:50 示意图，export:dxf + render-plan.py，两者互不替代。）
 *
 * 几何单一来源（任务书 2026-11-29）：墙、洞口、房间全部取自 server/layout-resolver.ts +
 * server/overlay-merge.ts 的解析结果（ProjectCatalog.getWalls/getRooms + mergeSceneElements），
 * 与 shared/dxf/project-dxf.ts 走同一条链路——本文件**不读 YAML、不写第二套坐标换算**
 * （toDxf 自 shared/dxf/project-dxf.ts，全仓唯一），墙段切分走 shared/wall-segments.ts 的
 * wallSolidPieces、洞口端点走 shared/door-swing.ts 的 openingEnds，与 DXF 逐位同口径。
 *
 * 口径：
 * - 坐标：北朝上，dxf_x = local_x*1000，dxf_y = -local_z*1000（图纸 y 向上为北）；图纸单位毫米、
 *   1:1、原点归零。SVG 的 y 轴向下，toSvg 只做一次 `svg_y = -paper_y` 的纸面翻转，不换算。
 * - 墙：双线 + 浅灰填充——按每道墙自己声明的 thickness / line_datum 解算（shared/wall-faces.ts
 *   单一实现，2026-11-29 阶段 1）：centerline 下模型线 = 墙盒中线，完成面 = 线 ± thickness/2；
 *   face:* 下模型线就在那一面上，墙盒整体落到线内侧。两面完成面 = 模型线沿该轴 ± faceDistance
 *   （朝 east/south 面取 +，朝 west/north 面取 −）；墙带画在两面之间。缺声明不兜底，
 *   wallFaces / faceDistance 直接抛错（与 3D、DXF 同一 fail-closed）。旧全局常量 WALL_THICKNESS 已废。
 * - suppressed 墙不画成实墙：按 suppressed.replacement 对应的围护元素画——curtain_run 玻璃带
 *   （按宿主墙声明 thickness 画双面线 + 中线；parts 逐段带厚度），railing_run 栏杆线。
 *   replacement 找不到即 errors（fail-closed）。
 * - 洞口：门画门扇 + 开启弧线（开向 / 铰链走 shared/door-swing.ts 的 doorLeaf，与 3D 渲染同一函数），
 *   窗画三线符号，推拉门画推拉符号；洞口处墙体线断开。
 *   cased_opening（垭口）只断墙、不画符号。拆除墙的洞口随墙作废。
 *   成品门另在 door 层画门框外沿，在 wall-infill 层画毛坯洞口 − 成品切口的侧边/门头回填；
 *   墙带缺口与尺寸链仍按毛坯洞口，不回写完成切口。
 * - 房间：名 + 净面积（layout-resolver 的 room.area，一位小数，不自己算），标在房间中心。
 * - 尺寸：外围两道总尺寸链（上下、左右各一）；分段按墙 / 洞口的位置；线放图外 600 / 1200。
 *   每个房间内部标净宽、净深（墙完成面之间，mm；离墙 ≥ 150）。分段之和 == 总长是结构不变量。
 * - wall_run（实体折线墙 / 半墙）：DXF 画进 A-WALL，平面图同源画成双线带，不漏。
 * - demolish 墙：虚线 + 图例「待拆」。不依赖新 npm 包；文字保持为文字。
 *
 * 结构：buildFloorPlan() 输出中间结构（图元列表，各自带图层标签）；toSvg() 把它写成 SVG。
 * 中间结构与 SVG 写入分开，方便以后接别的格式。
 */

import type { RoomLayout, SceneElement, WallSide } from '../types.js';
import { singlePocketDoorGeometry } from '../render/SinglePocketDoorGeometry.js';
import { multiPanelSlidingDoorGeometry } from '../render/MultiPanelSlidingDoorGeometry.js';
import { centerlineSamples } from '../arc-polyline.js';
import { wallSolidPieces, wallSourceSegments } from '../wall-segments.js';
import { doorLeaf, doorLeafSize, finishedDoorOpenings, foldingDoorLeafWidths, openingEnds, openingSourceSegment } from '../door-swing.js';
import { layoutDoorAnnotations, type DoorAnnotationSpec } from '../door-annotations.js';
import { toDxf } from '../dxf/project-dxf.js';
import { centerOffsetVector, faceDistance, wallFaces, wallSegmentAxis, type LineDatum, type WallFaceInput } from '../wall-faces.js';

// --- 中间结构（图元）---

export type PlanLayer =
  | 'wall' | 'wall-new' | 'wall-demolish' | 'wall-infill'
  | 'glass' | 'railing'
  | 'door' | 'window' | 'sliding'
  | 'room' | 'dim' | 'text' | 'symbol';

/** 图纸线（图纸 mm，y 向上）。solid = 按实线出图、覆盖图层虚线：成品门引线用（DXF 里同一条线是显式 CONTINUOUS）。 */
export interface PlanLine { kind: 'line'; layer: PlanLayer; x1: number; y1: number; x2: number; y2: number; solid?: boolean }
/** 圆弧（图纸 mm，y 向上）。startDeg/endDeg 为图纸平面角（自 +x 起逆时针，度）。 */
export interface PlanArc { kind: 'arc'; layer: PlanLayer; cx: number; cy: number; r: number; startDeg: number; endDeg: number }
/** 轴对齐矩形（图纸 mm，y 向上；x/y 为左下角）。 */
export interface PlanRect { kind: 'rect'; layer: PlanLayer; x: number; y: number; w: number; h: number }
/** 文字：x/y 为基线锚点（图纸 mm，y 向上）；rotate 为图纸平面逆时针角度（竖向尺寸文字用 −90）。 */
export interface PlanText { kind: 'text'; layer: PlanLayer; text: string; x: number; y: number; size: number; anchor?: 'start' | 'middle' | 'end'; rotate?: number }
export type PlanPrimitive = PlanLine | PlanArc | PlanRect | PlanText;

/** 尺寸链的一段：图纸 mm，沿链轴自 from 到 to；label = to − from（取整）。 */
export interface PlanDimensionSegment { from: number; to: number; label: number }
/**
 * 一条尺寸链（水平 axis='x' 或竖直 axis='y'）。尺寸线画在 at 处；
 * 不变量：segments 依次首尾相接，各段长度之和 == total == max(to) − min(from)。
 */
export interface PlanDimensionChain {
  axis: 'x' | 'y';
  /** 尺寸线位置（图纸 mm）：axis='x' 时是 y，axis='y' 时是 x。 */
  at: number;
  segments: PlanDimensionSegment[];
  total: number;
}
/** 房间内净尺寸：净宽（东西向）/ 净深（南北向），单位 mm，墙完成面之间。 */
export interface PlanRoomDimension {
  roomId: string;
  /** 净宽：西墙完成面 → 东墙完成面（或无墙时取房间边界）。 */
  clearWidth: number;
  /** 净深：北墙完成面 → 南墙完成面。 */
  clearDepth: number;
  /** 尺寸线位置（图纸 mm）：宽线 y（南完成面上方 ≥150）/ 深线 x（东完成面左侧 ≥150）。 */
  widthLineY: number;
  depthLineX: number;
  /** 净宽线两端 x / 净深线两端 y（图纸 mm）。 */
  widthFrom: number;
  widthTo: number;
  depthFrom: number;
  depthTo: number;
  /** 小房间（净深 < 1800）采用「横排放在房间下半部」的净宽排法。 */
  smallRoomLayout: boolean;
  /** 房间名 / 面积文字基线（图纸 mm），供「不压字」断言。 */
  nameBaseline: number;
  areaBaseline: number;
  /** 面积文字左右缘（图纸 mm）。 */
  areaTextLeft: number;
  areaTextRight: number;
}

/** 平面图的墙输入：ProjectCatalog.getWalls() 的元素（含 suppressed）即满足。 */
export interface PlanWallInput {
  id?: string;
  x1: number; z1: number; x2: number; z2: number;
  /** 墙厚与线别（必填，除 suppressed 墙外；缺声明 fail-closed 抛错，不兜底）——与 3D / DXF 同一声明。 */
  thickness?: number;
  line_datum?: LineDatum;
  segments?: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  openings?: PlanOpeningInput[];
  rooms?: string[];
  suppressed?: { reason: string; replacement: string };
  demolish?: boolean;
  structure?: string;
  structure_status?: string;
}

export interface PlanOpeningInput {
  id: string;
  type: string;
  x: number; z: number;
  width: number; height: number;
  /** 洞底标高（米）；门头回填按 (sill + height) 与完成切口顶标高求差。 */
  sill?: number;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  /** 洞口归属房间（layout-resolver 透传 openings[].room）——门扇「内」侧的唯一来源，与 3D 同口径。 */
  room?: string;
  /** 成品门扇宽 / 高（缺省 = 毛坯洞口）：门扇线与开启弧按成品门宽画，与 3D 门板同一组数（shared/door-swing.ts）。 */
  door_leaf_width?: number;
  door_leaf_height?: number;
  door_style?: 'folding_37' | 'thermal_break_glass' | 'n576_grooved_warm_ivory' | 'alloy_frosted_glass';
  door_fold_small_ratio?: number;
}

export interface FloorPlanInput {
  /** 全量墙（含 suppressed）：与 DXF 的 house.anchorWalls 同一份。 */
  walls: PlanWallInput[];
  /** mergeSceneElements(catalog.getWalls(), overlay) 的产物：围护元素供 suppressed 墙取符号。 */
  sceneElements: SceneElement[];
  /** ProjectCatalog.getRooms()。 */
  rooms: RoomLayout[];
}

export interface FloorPlanResult {
  primitives: PlanPrimitive[];
  /** 外围尺寸链（上 / 下 / 左 / 右各一）。 */
  dimensions: PlanDimensionChain[];
  /** 房间内净尺寸。 */
  roomDimensions: PlanRoomDimension[];
  /** 图纸内容包围盒（mm，y 向上；墙 + 围护 + 洞口符号，不含尺寸线与图例）。 */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  warnings: string[];
  /** fail-closed：定位 / 解析失败。非空即本次导出不成立（入口拒绝写文件）。 */
  errors: string[];
}

// --- 排版常量（mm；本文件私有的图面值，不是几何常量）---

const TEXT_ROOM = 150;
/** 外围尺寸链数字字号（mm）。 */
const TEXT_DIM = 88;
const TEXT_TITLE = 420;
const TEXT_LEGEND = 120;
/** 成品门回填标注字高（mm）。 */
const TEXT_INFILL = 80;
/** 外围尺寸链两道：图外 600 与 1200。 */
const DIM_OFFSET_OUTER = 600;
const DIM_OFFSET_TOTAL = 1200;
/** 房间内净尺寸线离墙完成面 ≥ 150。 */
export const ROOM_DIM_CLEARANCE = 150;
/** 房间内净尺寸线避开房心房间名 / 面积文字的净空（mm）。 */
const ROOM_TEXT_CLEARANCE = 450;
/** 小房间阈值：净深小于它（mm）时净宽改横排放在房间下半部。 */
export const ROOM_SMALL_DEPTH = 1800;
/** 小房间横排净宽数字与面积文字之间的最小间距（mm，基线到基线）。 */
export const ROOM_SMALL_TEXT_GAP = 300;
/** 尺寸界线超出尺寸线（图外一侧）的延伸量 / 向图内伸出的长度。 */
const DIM_TICK = 40;
const DIM_INWARD = 100;
/** 尺寸链最小分段（mm）：相邻分段小于它即并入邻段。 */
export const DIM_MIN_SEGMENT = 400;
/** 相邻数字之间、超出数字宽度的净距（mm）。 */
export const DIM_LABEL_GAP = 60;
/** 图框留白（含尺寸链、图名、图例、指北针的空间）。 */
const SHEET_MARGIN = 1800;
/**
 * 围护符号的默认半距（图纸 mm）：无宿主墙的抽象 curtain_run 夹具沿用 120mm 玻璃带，
 * 推拉门两扇错开也沿用 60mm。真实 config 的幕墙带厚度由 mergeSceneElements 从宿主墙
 * thickness 透传，emitEnvelope 按声明值画；该常量不用于现有项目幕墙。
 */
const FALLBACK_GLASS_SYMBOL_HALF_MM = 60;

const n = (v: number): number => Math.round(v * 1000) / 1000;
const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;

/**
 * 一段墙（已切洞）按墙厚画成双线 + 端封线；轴对齐段另加填充矩形。
 * 弧段经 resolver 已展开为短直段，只画双线不填（避免短段填充叠出锯齿）。
 * 墙厚与线别按宿主墙自己的声明解算（shared/wall-faces.ts）：厚度 = wallFaces().thickness，
 * face:* 线别下墙盒中心相对模型线平移 centerOffsetVector()；centerline 时位移为 0。
 * 缺声明（thickness / line_datum）时 wallFaces 抛错——不按旧全局 0.12 兜底。
 */
function emitWallBand(out: PlanPrimitive[], layer: PlanLayer, wall: WallFaceInput, seg: { x1: number; z1: number; x2: number; z2: number }): void {
  const dx = seg.x2 - seg.x1;
  const dz = seg.z2 - seg.z1;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return;
  const ux = dx / length;
  const uz = dz / length;
  // local 法线 (−uz, ux)；图纸 y = −local z → 图纸法线 (−uz, −ux)。
  const nx = -uz;
  const ny = -ux;
  const shift = centerOffsetVector(wall);
  const [ax, ay] = toDxf(seg.x1 + shift.x, seg.z1 + shift.z);
  const [bx, by] = toDxf(seg.x2 + shift.x, seg.z2 + shift.z);
  const half = wallFaces(wall).thickness / 2;
  const ox = nx * half * 1000;
  const oy = ny * half * 1000;
  out.push({ kind: 'line', layer, x1: n(ax + ox), y1: n(ay + oy), x2: n(bx + ox), y2: n(by + oy) });
  out.push({ kind: 'line', layer, x1: n(ax - ox), y1: n(ay - oy), x2: n(bx - ox), y2: n(by - oy) });
  out.push({ kind: 'line', layer, x1: n(ax + ox), y1: n(ay + oy), x2: n(ax - ox), y2: n(ay - oy) });
  out.push({ kind: 'line', layer, x1: n(bx + ox), y1: n(by + oy), x2: n(bx - ox), y2: n(by - oy) });
  if (uz === 0) {
    // 东西向：图纸法线纯 y。
    out.push({ kind: 'rect', layer, x: n(Math.min(ax, bx)), y: n(ay - Math.abs(oy)), w: n(Math.abs(bx - ax)), h: n(Math.abs(oy) * 2) });
  } else if (ux === 0) {
    // 南北向：图纸法线纯 x。
    out.push({ kind: 'rect', layer, x: n(ax - Math.abs(ox)), y: n(Math.min(ay, by)), w: n(Math.abs(ox) * 2), h: n(Math.abs(by - ay)) });
  }
}

/** 折线（可能带圆角点）→ 采样点 → 图纸坐标。 */
function paperPoints(points: ReadonlyArray<{ x: number; z: number; radius?: number; cx?: number; cz?: number }>, closed: boolean): Array<[number, number]> {
  return centerlineSamples([...points], closed).map((p) => toDxf(p.x, p.z));
}

/** 沿折线每一段加法线偏移（偏移量 mm，图纸法线）。 */
function offsetPolyline(out: PlanPrimitive[], layer: PlanLayer, pts: Array<[number, number]>, offset: number): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-6) continue;
    const nx = (-(by - ay)) / length;
    const ny = (bx - ax) / length;
    out.push({ kind: 'line', layer, x1: n(ax + nx * offset), y1: n(ay + ny * offset), x2: n(bx + nx * offset), y2: n(by + ny * offset) });
  }
}

/** 围护符号：玻璃（按宿主声明厚度画双线 + 中线）/ 栏杆（单线 + 短竖线）。 */
function emitEnvelope(out: PlanPrimitive[], element: Extract<SceneElement, { type: 'curtain_run' | 'railing_run' }>): void {
  const closed = element.type === 'curtain_run' ? (element.closed ?? false) : false;
  const fallbackThickness = FALLBACK_GLASS_SYMBOL_HALF_MM * 2 / 1000;
  const chains: Array<{ pts: Array<[number, number]>; half: number }> = [];
  if (element.type === 'curtain_run' && element.parts?.length) {
    for (const part of element.parts) {
      chains.push({ pts: paperPoints(part.points, false), half: (part.thickness ?? element.thickness ?? fallbackThickness) * 500 });
    }
  } else {
    chains.push({ pts: paperPoints(element.points, closed), half: (element.type === 'curtain_run' ? (element.thickness ?? fallbackThickness) : fallbackThickness) * 500 });
  }
  for (const { pts, half } of chains) {
    if (pts.length < 2) continue;
    if (element.type === 'curtain_run') {
      offsetPolyline(out, 'glass', pts, half);
      offsetPolyline(out, 'glass', pts, -half);
      // 中线：折线各段依次相连。
      for (let i = 0; i + 1 < pts.length; i++) {
        out.push({ kind: 'line', layer: 'glass', x1: n(pts[i][0]), y1: n(pts[i][1]), x2: n(pts[i + 1][0]), y2: n(pts[i + 1][1]) });
      }
    } else {
      // 栏杆线：单线 + 沿线短竖线（间距约 300）。
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        out.push({ kind: 'line', layer: 'railing', x1: n(ax), y1: n(ay), x2: n(bx), y2: n(by) });
        const length = Math.hypot(bx - ax, by - ay);
        const count = Math.max(1, Math.floor(length / 300));
        const nx = (-(by - ay)) / (length || 1);
        const ny = (bx - ax) / (length || 1);
        for (let k = 0; k <= count; k++) {
          const t = k / count;
          const px = ax + (bx - ax) * t;
          const py = ay + (by - ay) * t;
          out.push({ kind: 'line', layer: 'railing', x1: n(px - nx * 60), y1: n(py - ny * 60), x2: n(px + nx * 60), y2: n(py + ny * 60) });
        }
      }
    }
  }
}

/**
 * 洞口符号。门扇自铰链端出发、长 = 洞宽。开向**与 3D 渲染同口径**（shared/render/SceneBuilder.ts
 * doorInwardNormal）：「内」= `opening.room` 所属房间中心相对墙中点所在的那一侧；inward 朝内、
 * outward 朝外。opening.room 缺失或房心恰在墙线上时，按 3D 同款历史缺省取墙法线的右侧。
 * **不用 wall.rooms**：那是 project-catalog 按拓扑推导的两侧房间列表，首个元素与声明的开门房间无关
 * （复核实测 8 扇门里 5 扇开反，d_mbath 的弧落进主卧）。
 * hinge: 'start' = 墙 from 端，'end' = 墙 to 端；缺省 start（写进 warnings）。
 */
function emitOpeningSymbol(
  out: PlanPrimitive[],
  wall: PlanWallInput,
  opening: PlanOpeningInput,
  roomById: ReadonlyMap<string, RoomLayout>,
  singlePocketIds: ReadonlySet<string>,
  warnings: string[],
  annotations: DoorAnnotationSpec[],
  errors: string[],
): void {
  if (opening.type === 'pocket_door' && singlePocketIds.has(opening.id)) return; // 单扇口袋门由 overlay 几何统一绘制
  const ends = openingEnds(wall, opening);
  if (!ends) return;
  const [ax, ay] = toDxf(ends.a.x, ends.a.z);
  const [bx, by] = toDxf(ends.b.x, ends.b.z);
  const width = opening.width * 1000;
  // 图纸方向向量（a→b）与法线。
  const ux = (bx - ax) / width;
  const uy = (by - ay) / width;
  const nx = -uy;
  const ny = ux;

  if (opening.type === 'window') {
    // 三线符号：洞口两端的墙面上各一线 + 中线。
    const half = wallFaces(wall).thickness / 2 * 1000;
    const shift = centerOffsetVector(wall);
    const [sx, sy] = toDxf(shift.x, shift.z);
    out.push({ kind: 'line', layer: 'window', x1: n(ax + sx + nx * half), y1: n(ay + sy + ny * half), x2: n(bx + sx + nx * half), y2: n(by + sy + ny * half) });
    out.push({ kind: 'line', layer: 'window', x1: n(ax + sx - nx * half), y1: n(ay + sy - ny * half), x2: n(bx + sx - nx * half), y2: n(by + sy - ny * half) });
    out.push({ kind: 'line', layer: 'window', x1: n(ax), y1: n(ay), x2: n(bx), y2: n(by) });
    return;
  }
  if (opening.type === 'sliding_door' || opening.type === 'pocket_door') {
    // 推拉 / 口袋门：两扇错开，各略短于半洞宽，分居中线两侧。
    const half = width / 2;
    const gap = wallFaces(wall).thickness / 2 * 1000 * 0.5;
    out.push({ kind: 'line', layer: 'sliding', x1: n(ax), y1: n(ay + gap), x2: n(ax + ux * half * 0.9), y2: n(ay + gap + uy * half * 0.9) });
    out.push({ kind: 'line', layer: 'sliding', x1: n(bx - ux * half * 0.1), y1: n(by - gap - uy * half * 0.1), x2: n(bx), y2: n(by - gap) });
    return;
  }
  if (opening.type !== 'door') {
    // cased_opening（垭口）等：只断墙，不画符号。
    return;
  }

  // 门：铰链点、门扇方向、关闭方向与门扇宽（成品门宽）走 shared/door-swing.ts 的 doorLeaf——与 3D 渲染
  //（SceneBuilder 门板 / 门框）同一组数：inward 朝 opening.room 房心一侧，hinge: start|end = 墙 from / to 端。不再在本地猜。
  if (opening.hinge === undefined) warnings.push(`洞口 ${opening.id}: 未声明 hinge，门扇按墙 from 端起画`);
  const leaf = doorLeaf(wall, opening, [...roomById.values()]);
  if (!leaf) {
    errors.push(`洞口 ${opening.id}: 墙零长度，门扇无法解算`);
    return;
  }
  const [hx, hy] = toDxf(leaf.hinge.x, leaf.hinge.z);
  // 图纸方向：local (x,z) → 图纸 (x,−z)。
  const tip: [number, number] = [hx + leaf.dir.x * leaf.width * 1000, hy - leaf.dir.z * leaf.width * 1000];
  out.push({ kind: 'line', layer: 'door', x1: n(hx), y1: n(hy), x2: n(tip[0]), y2: n(tip[1]) });
  const foldingPlan = foldingDoorLeafWidths(opening);
  if (foldingPlan) {
    // 三七折叠：分扇线落在小扇末端（合页侧起 small），短横线标折叠铰位置。
    const jx = hx + leaf.closedDir.x * foldingPlan.small * 1000;
    const jy = hy - leaf.closedDir.z * foldingPlan.small * 1000;
    const px = -leaf.closedDir.z * 60; const py = -leaf.closedDir.x * 60;
    out.push({ kind: 'line', layer: 'door', x1: n(jx - px), y1: n(jy - py), x2: n(jx + px), y2: n(jy + py) });
  }
  // 开启弧线：从门扇尖端扫到锁边（门扇关闭时的另一端，即门框锁侧框处；有侧边回填时在毛坯洞口边之内），
  // 取不超过 180° 的那段。
  const latch: [number, number] = [hx + leaf.closedDir.x * leaf.width * 1000, hy - leaf.closedDir.z * leaf.width * 1000];
  const leafAngle = Math.atan2(tip[1] - hy, tip[0] - hx);
  const latchAngle = Math.atan2(latch[1] - hy, latch[0] - hx);
  const start = (leafAngle * 180) / Math.PI;
  let delta = (latchAngle - leafAngle) * 180 / Math.PI;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  out.push({ kind: 'arc', layer: 'door', cx: n(hx), cy: n(hy), r: n(leaf.width * 1000), startDeg: n(start), endDeg: n(start + delta) });
  if (opening.door_leaf_width !== undefined || opening.door_leaf_height !== undefined) {
    emitFinishedDoorFrameAndInfill(out, wall, opening, leaf, annotations, errors);
  }
}

/** 轴对齐墙回填用 PlanRect；斜墙回填用四条 LINE，保持矩形语义而不 invent 外接矩形。 */
function emitPlanRectFromLocal(out: PlanPrimitive[], corners: Array<{ x: number; z: number }>): void {
  const paper = corners.map((point) => toDxf(point.x, point.z));
  const axisAligned = paper.every(([x1, y1], i) => {
    const [x2, y2] = paper[(i + 1) % paper.length]!;
    return Math.abs(x2 - x1) < 1e-6 || Math.abs(y2 - y1) < 1e-6;
  });
  if (axisAligned) {
    const xs = paper.map(([x]) => x);
    const ys = paper.map(([, y]) => y);
    out.push({
      kind: 'rect', layer: 'wall-infill',
      x: n(Math.min(...xs)), y: n(Math.min(...ys)),
      w: n(Math.max(...xs) - Math.min(...xs)), h: n(Math.max(...ys) - Math.min(...ys)),
    });
    return;
  }
  for (let i = 0; i < paper.length; i += 1) {
    const [x1, y1] = paper[i]!;
    const [x2, y2] = paper[(i + 1) % paper.length]!;
    out.push({ kind: 'line', layer: 'wall-infill', x1: n(x1), y1: n(y1), x2: n(x2), y2: n(y2) });
  }
}

/**
 * 成品门框外沿与门洞回填（完成状态标注层）。墙体缺口与尺寸链仍按毛坯洞口；这里只新增
 * door 层两条框外沿短线与 wall-infill 层回填矩形/文字。切口只认 finishedDoorOpenings。
 */
function emitFinishedDoorFrameAndInfill(
  out: PlanPrimitive[],
  wall: PlanWallInput,
  opening: PlanOpeningInput,
  leaf: NonNullable<ReturnType<typeof doorLeaf>>,
  annotations: DoorAnnotationSpec[],
  errors: string[],
): void {
  const source = openingSourceSegment(wall, opening);
  const finished = finishedDoorOpenings(wall).find((candidate) => candidate.id === opening.id);
  const roughEnds = openingEnds(source, opening);
  const finishedEnds = finished ? openingEnds(source, finished) : null;
  if (!finished || !roughEnds || !finishedEnds) {
    errors.push(`洞口 ${opening.id}: 成品门框外沿 / 回填无法解算（宿主墙 ${wall.id ?? '(无 id)'} 零长度或源段缺失）`);
    return;
  }
  const half = wallFaces(wall).thickness / 2;
  const shift = centerOffsetVector(wall);
  const normal = { x: -finishedEnds.uz, z: finishedEnds.ux };
  const pointAt = (point: { x: number; z: number }, side: 1 | -1): { x: number; z: number } => ({
    x: point.x + shift.x + normal.x * half * side,
    z: point.z + shift.z + normal.z * half * side,
  });

  // 门框外沿：成品切口两端各一条跨墙厚短线（door 层）。
  for (const end of [finishedEnds.a, finishedEnds.b]) {
    const a = pointAt(end, 1);
    const b = pointAt(end, -1);
    const [ax, ay] = toDxf(a.x, a.z);
    const [bx, by] = toDxf(b.x, b.z);
    out.push({ kind: 'line', layer: 'door', x1: n(ax), y1: n(ay), x2: n(bx), y2: n(by) });
  }

  // 侧边回填：毛坯边到成品切口边之间每一段有宽度的区间。
  const sideWidths: number[] = [];
  for (const [a, b] of [[roughEnds.a, finishedEnds.a], [finishedEnds.b, roughEnds.b]] as const) {
    const width = Math.hypot(b.x - a.x, b.z - a.z);
    if (width <= 1e-6) continue;
    sideWidths.push(width);
    emitPlanRectFromLocal(out, [pointAt(a, 1), pointAt(b, 1), pointAt(b, -1), pointAt(a, -1)]);
  }

  // 门头回填：平面投影 = 成品切口范围 × 墙厚；顶标高相等时不画。
  const roughTop = (opening.sill ?? 0) + opening.height;
  const finishedTop = (finished.sill ?? 0) + finished.height;
  const headerHeight = roughTop - finishedTop;
  if (headerHeight > 1e-6) {
    emitPlanRectFromLocal(out, [pointAt(finishedEnds.a, 1), pointAt(finishedEnds.b, 1), pointAt(finishedEnds.b, -1), pointAt(finishedEnds.a, -1)]);
  }

  const axis = wallSegmentAxis(source);
  if (axis === null) {
    errors.push(`洞口 ${opening.id}: 宿主墙 ${wall.id ?? '(无 id)'} 为斜墙，成品门标注的横/竖对齐规则无法解算`);
    return;
  }
  const outsideLocal = { x: -leaf.dir.x, z: -leaf.dir.z };
  const outsideSide = outsideLocal.x * normal.x + outsideLocal.z * normal.z >= 0 ? 1 : -1;
  const midLocal = { x: (finishedEnds.a.x + finishedEnds.b.x) / 2, z: (finishedEnds.a.z + finishedEnds.b.z) / 2 };
  const faceLocal = {
    x: midLocal.x + shift.x + normal.x * half * outsideSide,
    z: midLocal.z + shift.z + normal.z * half * outsideSide,
  };
  const mid = toDxf(midLocal.x, midLocal.z);
  const face = toDxf(faceLocal.x, faceLocal.z);
  const size = doorLeafSize(opening);
  const line1 = `${opening.id} 成品门 ${Math.round(size.width * 1000)}×${Math.round(size.height * 1000)}`;
  const infillParts: string[] = [];
  if (headerHeight > 1e-6) infillParts.push(`门头回填 H${Math.round(headerHeight * 1000)}`);
  if (sideWidths.length > 0) infillParts.push(`侧边回填 ${sideWidths.map((width) => `W${Math.round(width * 1000)}`).join(' / ')}`);
  annotations.push({
    id: opening.id,
    line1,
    line2: infillParts.length > 0 ? infillParts.join('｜') : undefined,
    axis,
    mid: { x: mid[0], y: mid[1] },
    face: { x: face[0], y: face[1] },
    outside: { x: outsideLocal.x, y: -outsideLocal.z },
    fontHeight: TEXT_INFILL,
  });
}

/**
 * 尺寸链：把一串切点坐标去重排序后裁到 [lo, hi]，生成首尾相接的分段。
 *
 * 规则（验收人裁定 5）：
 *   - 相邻分段 < DIM_MIN_SEGMENT(400) 的并入邻段；
 *   - 合并后相邻两段的数字中心距 ≥ 两数字宽度均值 + DIM_LABEL_GAP(60)，否则再并；
 *   - lo / hi 必留；首尾相接、「分段之和 == 总长」不变量始终成立（并入只是少切一刀）。
 *   - 切点**来源**由调用方决定：只给墙中线端点、洞口两端、外墙转角（见 buildFloorPlan）。
 */
export function chainFromCoordinates(axis: 'x' | 'y', at: number, coordinates: Iterable<number>, lo: number, hi: number): PlanDimensionChain {
  const cuts = [...new Set([...coordinates].filter((v) => Number.isFinite(v)).map((v) => Math.round(v)))].sort((a, b) => a - b);
  let inner = cuts.filter((v) => v > lo + 0.5 && v < hi - 0.5);
  // 第一轮：并入过短分段——贪心自左向右，一个切点要留下，必须离**上一个留下的切点** ≥ 400，
  // 且离 hi ≥ 400（否则末段过短）。丢掉的切点自然并入左邻；lo / hi 必留，总和不变。
  const kept: number[] = [];
  for (const v of inner) {
    const prev = kept.length ? kept[kept.length - 1] : lo;
    if (v - prev >= DIM_MIN_SEGMENT && hi - v >= DIM_MIN_SEGMENT) kept.push(v);
  }
  inner = kept;
  // 第二轮：相邻数字留得下——中心距 ≥ (数字宽度均值) + 60；数字宽度按字数 × 字号 × 0.62（数字字宽）估。
  const widthOf = (label: number): number => String(label).length * TEXT_DIM * 0.62;
  let points = [Math.round(lo), ...inner, Math.round(hi)];
  for (let guard = 0; guard < 200; guard++) {
    let merged = false;
    for (let i = 1; i + 1 < points.length; i++) {
      const l0 = points[i] - points[i - 1];
      const l1 = points[i + 1] - points[i];
      const centers = (l0 + l1) / 2;
      if (centers < (widthOf(l0) + widthOf(l1)) / 2 + DIM_LABEL_GAP) {
        // 并入：丢掉这个切点（两段合一）。丢中间切点等价于两段合并，总和不变。
        points = [...points.slice(0, i), ...points.slice(i + 1)];
        merged = true;
        break;
      }
    }
    if (!merged) break;
  }
  const segments: PlanDimensionSegment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const from = points[i];
    const to = points[i + 1];
    if (to - from <= 0) continue;
    segments.push({ from, to, label: to - from });
  }
  return { axis, at: n(at), segments, total: Math.round(hi) - Math.round(lo) };
}

/**
 * 自房间中心沿 ±axis 方向最近的一面实体墙的完成面（local 米）。
 *
 * 净尺寸 = 两面墙完成面的距离，所以要在「房间内」量：从 layout-resolver 给出的房间中心点
 * (cx, cz) 出发，沿 axis 的 `dir` 方向找第一面**与 axis 垂直**（axis='x' 时为南北走向的墙，
 * 线为 x=常数）、且另一轴跨度覆盖中心点的实体墙；完成面 = 墙线 ∓ faceDistance（朝房间一侧，
 * 按该墙自己声明的 thickness / line_datum 经 shared/wall-faces.ts 解出：centerline = t/2；
 * face:* = 0 或 t，墙盒中心相对模型线的位移由 faceDistance 的两面距离自带）。
 * suppressed（幕墙 / 栏杆）与待拆墙不算完成面；找不到返回 undefined，调用方退回房间边界线。
 */
function nearestWallFace(
  walls: ReadonlyArray<PlanWallInput>,
  axis: 'x' | 'z',
  dir: 1 | -1,
  center: { x: number; z: number },
  /** 房间在该方向上的边界（local 米）：墙面不得越过它——否则射线穿出房间量到别处的墙。 */
  limit: number,
): number | undefined {
  let best: number | undefined;
  let bestDist = Infinity;
  const cAxis = axis === 'x' ? center.x : center.z;
  const cOther = axis === 'x' ? center.z : center.x;
  for (const wall of walls) {
    if (wall.suppressed || wall.demolish) continue;
    const segs = wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
    for (const seg of segs) {
      const perp = axis === 'x' ? Math.abs(seg.x1 - seg.x2) < 0.01 : Math.abs(seg.z1 - seg.z2) < 0.01;
      if (!perp) continue;
      const alongLo = axis === 'x' ? Math.min(seg.z1, seg.z2) : Math.min(seg.x1, seg.x2);
      const alongHi = axis === 'x' ? Math.max(seg.z1, seg.z2) : Math.max(seg.x1, seg.x2);
      if (alongHi < cOther - 0.01 || alongLo > cOther + 0.01) continue;
      // 完成面 = 墙线沿「朝房间一侧」再走一个 faceDistance：axis='x'、dir=−1（向西找）时取墙的
      // east 面；dir=+1 取 west 面；axis='z'、dir=−1 取 south 面，dir=+1 取 north 面。
      // faceDistance 按墙声明解算——face:* 线别下两面距离不对称（0 / t），墙盒整体落到模型线内侧。
      const axisKind = wallSegmentAxis(seg);
      const side: WallSide = axis === 'x' ? (dir < 0 ? 'east' : 'west') : (dir < 0 ? 'south' : 'north');
      const faceDistanceM = faceDistance(wall, side, axisKind);
      const lineCoord = axis === 'x' ? seg.x1 : seg.z1;
      // 完成面必须不越过中心点（否则那面墙在中心的另一侧 / 压在中心上）。
      const face = lineCoord - dir * faceDistanceM;
      const dist = (face - cAxis) * dir;
      if (dist <= 0.001) continue;
      // 墙盒中心线可恰在边界上（完成面越界 ≤ 该墙半厚），超过即不在本房间边上。
      if ((face - limit) * dir > wallFaces(wall).thickness / 2 + 0.01) continue;
      if (dist < bestDist) { bestDist = dist; best = face; }
    }
  }
  return best;
}

/** 尺寸链画线：尺寸线 + 界线 + 端点斜刻 + 文字。 */
function emitChain(out: PlanPrimitive[], chain: PlanDimensionChain, anchorEdge: number): void {
  const lo = chain.segments.length ? chain.segments[0].from : 0;
  const hi = chain.segments.length ? chain.segments[chain.segments.length - 1].to : 0;
  // 界线只从尺寸线向图内伸 DIM_INWARD、向图外伸 DIM_TICK——**不画到墙**，否则界线会横穿
  // 落在更靠图内的墙与房间（「文字不压线」的同族约束：线不压图）。anchorEdge 只用来判方向。
  const dirOut = chain.at >= anchorEdge ? 1 : -1;
  const extension = (at: number): [number, number] => [at - dirOut * DIM_INWARD, at + dirOut * DIM_TICK];
  if (chain.axis === 'x') {
    out.push({ kind: 'line', layer: 'dim', x1: lo, y1: chain.at, x2: hi, y2: chain.at });
    const [ey1, ey2] = extension(chain.at);
    for (const v of [lo, ...chain.segments.map((s) => s.to)]) {
      out.push({ kind: 'line', layer: 'dim', x1: v, y1: ey1, x2: v, y2: ey2 });
      out.push({ kind: 'line', layer: 'dim', x1: v - DIM_TICK / 2, y1: chain.at - DIM_TICK / 2, x2: v + DIM_TICK / 2, y2: chain.at + DIM_TICK / 2 });
    }
    for (const s of chain.segments) {
      out.push({ kind: 'text', layer: 'dim', text: String(s.label), x: n((s.from + s.to) / 2), y: n(chain.at + TEXT_DIM * 0.35), size: TEXT_DIM, anchor: 'middle' });
    }
  } else {
    out.push({ kind: 'line', layer: 'dim', x1: chain.at, y1: lo, x2: chain.at, y2: hi });
    const [ex1, ex2] = extension(chain.at);
    for (const v of [lo, ...chain.segments.map((s) => s.to)]) {
      out.push({ kind: 'line', layer: 'dim', x1: ex1, y1: v, x2: ex2, y2: v });
      out.push({ kind: 'line', layer: 'dim', x1: chain.at - DIM_TICK / 2, y1: v - DIM_TICK / 2, x2: chain.at + DIM_TICK / 2, y2: v + DIM_TICK / 2 });
    }
    for (const s of chain.segments) {
      out.push({ kind: 'text', layer: 'dim', text: String(s.label), x: n(chain.at - TEXT_DIM * 0.35), y: n((s.from + s.to) / 2), size: TEXT_DIM, anchor: 'middle', rotate: -90 });
    }
  }
}

/**
 * 主装配。任何定位 / 解析失败进 errors（fail-closed）——入口据非空 errors 拒绝交付。
 */
export function buildFloorPlan(input: FloorPlanInput): FloorPlanResult {
  const out: PlanPrimitive[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const roomById = new Map(input.rooms.map((room) => [room.id, room]));
  const singlePocketIds = new Set(input.sceneElements.filter((el) => el.type === 'single_pocket_door_run').map((el) => el.opening_id));
  const multiPanelSlidingDoorGeometryById = new Map<string, ReturnType<typeof multiPanelSlidingDoorGeometry>>();

  // --- suppressed 墙 → 围护符号（按 replacement 去重，只画一次）---
  const envelopeById = new Map<string, Extract<SceneElement, { type: 'curtain_run' | 'railing_run' }>>();
  for (const el of input.sceneElements) {
    if (el.type === 'curtain_run' || el.type === 'railing_run') envelopeById.set(el.id, el);
  }
  const drawnReplacements = new Set<string>();
  for (const wall of input.walls) {
    if (!wall.suppressed) continue;
    const id = wall.id ?? '(无 id)';
    const replacement = wall.suppressed.replacement;
    if (drawnReplacements.has(replacement)) continue;
    const envelope = envelopeById.get(replacement);
    if (!envelope) {
      errors.push(`墙 ${id}: suppressed.replacement 「${replacement}」在 sceneElements 中找不到——不画成实墙也没有替代符号`);
      continue;
    }
    emitEnvelope(out, envelope);
    drawnReplacements.add(replacement);
  }

  // --- 实体墙（双线 + 填充；suppressed 不画实墙）---
  const doorAnnotations: DoorAnnotationSpec[] = [];
  for (const wall of input.walls) {
    if (wall.suppressed) continue;
    const id = wall.id ?? '(无 id)';
    const layer: PlanLayer = wall.demolish ? 'wall-demolish' : wall.structure === 'new_partition' ? 'wall-new' : 'wall';
    let drew = false;
    for (const piece of wallSolidPieces(wall)) {
      if (Math.hypot(piece.x2 - piece.x1, piece.z2 - piece.z1) < 1e-6) continue;
      emitWallBand(out, layer, wall, piece);
      drew = true;
    }
    if (!drew) {
      const hasWallLength = wallSourceSegments(wall).some((segment) => Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1) >= 1e-6);
      if (!hasWallLength) {
        errors.push(`墙 ${id}: 无可画的墙段（零长度且无 segments）`);
      } else {
        const openingIds = (wall.openings ?? []).map((opening) => opening.id).join(', ') || '(无)';
        warnings.push(`墙 ${id}: 实体墙段被洞口 ${openingIds} 完全占用，无实体墙段可画；洞口符号照画`);
      }
    }
    if (!wall.demolish) {
      for (const opening of wall.openings ?? []) {
        if (!openingEnds(wall, opening)) {
          errors.push(`洞口 ${opening.id}: 墙 ${id} 零长度，洞口端点无法解算`);
          continue;
        }
        emitOpeningSymbol(out, wall, opening, roomById, singlePocketIds, warnings, doorAnnotations, errors);
      }
    }
  }
  const annotationLayout = layoutDoorAnnotations(doorAnnotations);
  errors.push(...annotationLayout.errors);
  // boxes[0] 是靠墙的一行，不一定是「成品门」那一行（墙北侧的标注朝上堆叠）：文字按 texts 同序取。
  for (const { spec, boxes, texts, leader } of annotationLayout.placements) {
    const first = boxes[0]!;
    out.push({ kind: 'text', layer: texts[0] === spec.line1 ? 'door' : 'wall-infill', text: texts[0]!, x: n((first.minX + first.maxX) / 2), y: n(first.minY), size: spec.fontHeight, anchor: 'middle' });
    if (boxes.length > 1) {
      const second = boxes[1]!;
      out.push({ kind: 'text', layer: texts[1] === spec.line1 ? 'door' : 'wall-infill', text: texts[1]!, x: n((second.minX + second.maxX) / 2), y: n(second.minY), size: spec.fontHeight, anchor: 'middle' });
    }
    out.push({ kind: 'line', layer: 'wall-infill', solid: true, x1: n(leader[0]), y1: n(leader[1]), x2: n(leader[2]), y2: n(leader[3]) });
  }

  // --- wall_run（实体折线墙，如 vanity_screen_halfwall 半墙）：DXF 画进 A-WALL（project-dxf emitWalls），
  // 平面图同源——按墙厚画成双线带，逐段走与实体墙同一个 emitWallBand；points < 2 时 DXF 跳过，这里进 errors
  // （施工图上一面半墙不见了不该静默）。
  for (const el of input.sceneElements) {
    if (el.type !== 'wall_run') continue;
    if (el.points.length < 2) {
      errors.push(`wall_run ${el.id}: points 不足两点，无可画几何`);
      continue;
    }
    for (let i = 0; i + 1 < el.points.length; i++) {
      emitWallBand(out, 'wall', el, { x1: el.points[i].x, z1: el.points[i].z, x2: el.points[i + 1].x, z2: el.points[i + 1].z });
    }
  }

  // --- 推拉门 / 单扇口袋门（overlay 元素，不在墙的 openings 里）---
  for (const el of input.sceneElements) {
    if (el.type === 'multi_panel_sliding_door_run') {
      try {
        const geometry = multiPanelSlidingDoorGeometry(el, input.walls.flatMap((wall) => wall.id ? [{ ...wall, id: wall.id }] : []));
        multiPanelSlidingDoorGeometryById.set(el.id, geometry);
        const line = (a: { x: number; z: number }, b: { x: number; z: number }) => {
          const [x1, y1] = toDxf(a.x, a.z);
          const [x2, y2] = toDxf(b.x, b.z);
          out.push({ kind: 'line', layer: 'sliding', x1: n(x1), y1: n(y1), x2: n(x2), y2: n(y2) });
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
        if (el.open) {
          line({ x: geometry.stack.minX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.minZ });
          line({ x: geometry.stack.maxX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.maxZ });
          line({ x: geometry.stack.maxX, z: geometry.stack.maxZ }, { x: geometry.stack.minX, z: geometry.stack.maxZ });
          line({ x: geometry.stack.minX, z: geometry.stack.maxZ }, { x: geometry.stack.minX, z: geometry.stack.minZ });
        }
        const [labelX, labelY] = toDxf(geometry.track.center.x, geometry.track.center.z);
        const stackLabel = { east: '东叠', west: '西叠', north: '北叠', south: '南叠' }[el.stack_side];
        out.push({ kind: 'text', layer: 'sliding', text: `三联动 ${el.open ? '开' : '关'} ${stackLabel}`, x: n(labelX), y: n(labelY + TEXT_LEGEND), size: TEXT_LEGEND, anchor: 'middle' });
      } catch (error) {
        errors.push(`多联动推拉门 ${el.id}: ${(error as Error).message}`);
      }
      continue;
    }
    if (el.type === 'single_pocket_door_run') {
      const geometry = singlePocketDoorGeometry(el);
      if (!geometry) {
        errors.push(`单扇口袋门 ${el.id}: points 不足两点`);
        continue;
      }
      const leafA = toDxf(geometry.leaf.x - geometry.ux * geometry.leaf.width / 2, geometry.leaf.z - geometry.uz * geometry.leaf.width / 2);
      const leafB = toDxf(geometry.leaf.x + geometry.ux * geometry.leaf.width / 2, geometry.leaf.z + geometry.uz * geometry.leaf.width / 2);
      out.push({ kind: 'line', layer: 'door', x1: n(leafA[0]), y1: n(leafA[1]), x2: n(leafB[0]), y2: n(leafB[1]) });
      const front = geometry.casing.front;
      const frontA = toDxf(front.x - geometry.ux * front.width / 2, front.z - geometry.uz * front.width / 2);
      const frontB = toDxf(front.x + geometry.ux * front.width / 2, front.z + geometry.uz * front.width / 2);
      out.push({ kind: 'line', layer: 'sliding', x1: n(frontA[0]), y1: n(frontA[1]), x2: n(frontB[0]), y2: n(frontB[1]) });
      for (const side of geometry.casing.sides) {
        const sideA = toDxf(side.x - geometry.mountX * side.depth / 2, side.z - geometry.mountZ * side.depth / 2);
        const sideB = toDxf(side.x + geometry.mountX * side.depth / 2, side.z + geometry.mountZ * side.depth / 2);
        out.push({ kind: 'line', layer: 'sliding', x1: n(sideA[0]), y1: n(sideA[1]), x2: n(sideB[0]), y2: n(sideB[1]) });
      }
      continue;
    }
    if (el.type !== 'sliding_door_run') continue;
    const runHalf = FALLBACK_GLASS_SYMBOL_HALF_MM;
    const pts = paperPoints(el.points, false);
    if (pts.length < 2) {
      errors.push(`推拉门 ${el.id}: points 不足两点`);
      continue;
    }
    const width = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    const ux = (pts[1][0] - pts[0][0]) / width;
    const uy = (pts[1][1] - pts[0][1]) / width;
    const nx = -uy;
    const ny = ux;
    const panels = Math.max(2, el.panels ?? 2);
    const panelLen = width / panels;
    for (let k = 0; k < panels; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      const from = (pts[0][0] + ux * panelLen * k) + (side > 0 ? 0 : 0);
      const fromY = pts[0][1] + uy * panelLen * k;
      out.push({ kind: 'line', layer: 'sliding', x1: n(from + nx * side * runHalf * 0.45), y1: n(fromY + ny * side * runHalf * 0.45), x2: n(from + ux * panelLen + nx * side * runHalf * 0.45), y2: n(fromY + uy * panelLen + ny * side * runHalf * 0.45) });
    }
  }

  // --- 房间名 + 面积 ---
  for (const room of input.rooms) {
    if (room.semantic_only) continue;
    if (room.area === undefined) {
      errors.push(`房间 ${room.id}: layout-resolver 未给出面积——平面图不自己算面积`);
      continue;
    }
    const [cx, cy] = toDxf(room.x, room.z);
    out.push({ kind: 'text', layer: 'room', text: room.name, x: n(cx), y: n(cy + TEXT_ROOM * 0.2), size: TEXT_ROOM, anchor: 'middle' });
    out.push({ kind: 'text', layer: 'room', text: `${room.area.toFixed(1)}㎡`, x: n(cx), y: n(cy - TEXT_ROOM * 1.1), size: TEXT_ROOM * 0.8, anchor: 'middle' });
  }

  // --- 包围盒（墙 + 围护 + 符号）---
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of out) {
    if (p.kind === 'line') {
      minX = Math.min(minX, p.x1, p.x2); maxX = Math.max(maxX, p.x1, p.x2);
      minY = Math.min(minY, p.y1, p.y2); maxY = Math.max(maxY, p.y1, p.y2);
    } else if (p.kind === 'rect') {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + p.w);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + p.h);
    } else if (p.kind === 'arc') {
      minX = Math.min(minX, p.cx - p.r); maxX = Math.max(maxX, p.cx + p.r);
      minY = Math.min(minY, p.cy - p.r); maxY = Math.max(maxY, p.cy + p.r);
    }
  }
  if (!Number.isFinite(minX)) {
    errors.push('平面图无任何可画的几何：包围盒为空');
    return { primitives: out, dimensions: [], roomDimensions: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, warnings, errors };
  }
  const bounds = { minX: n(minX), minY: n(minY), maxX: n(maxX), maxY: n(maxY) };

  // --- 外围尺寸链：上 / 下 / 左 / 右各一道，分段按墙段端点与洞口端点 ---
  const xs: number[] = [];
  const ys: number[] = [];
  // 切点只断在：墙中线端点（墙主线 x1/z1→x2/z2，不用 segments 细分段端点——弧段墙的 16 个短子段
  // 会给出相距 10–40mm 的切点，是过碎的来源）、洞口两端、外墙转角（外包围盒四角）。
  for (const wall of input.walls) {
    if (wall.suppressed) continue;
    if (Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) < 1e-6) continue;
    xs.push(toDxf(wall.x1, wall.z1)[0], toDxf(wall.x2, wall.z2)[0]);
    ys.push(toDxf(wall.x1, wall.z1)[1], toDxf(wall.x2, wall.z2)[1]);
    if (!wall.demolish) {
      for (const opening of wall.openings ?? []) {
        const ends = openingEnds(wall, opening);
        if (!ends) continue;
        xs.push(toDxf(ends.a.x, ends.a.z)[0], toDxf(ends.b.x, ends.b.z)[0]);
        ys.push(toDxf(ends.a.x, ends.a.z)[1], toDxf(ends.b.x, ends.b.z)[1]);
      }
    }
  }
  for (const el of input.sceneElements) {
    if (el.type === 'multi_panel_sliding_door_run') {
      const geometry = multiPanelSlidingDoorGeometryById.get(el.id);
      if (!geometry) continue;
      for (const point of [geometry.frameBand.wetEdge.start, geometry.frameBand.wetEdge.end, geometry.frameBand.dryEdge.start, geometry.frameBand.dryEdge.end]) {
        const [x, y] = toDxf(point.x, point.z); xs.push(x); ys.push(y);
      }
      for (const point of [{ x: geometry.stack.minX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.maxZ }]) {
        const [x, y] = toDxf(point.x, point.z); xs.push(x); ys.push(y);
      }
      continue;
    }
    if (el.type === 'curtain_run' || el.type === 'railing_run' || el.type === 'sliding_door_run' || el.type === 'wall_run') {
      // 围护 / 半墙折线：只用声明端点，不用采样点。
      for (const pt of el.points) { const [x, y] = toDxf(pt.x, pt.z); xs.push(x); ys.push(y); }
    }
  }
  // 外墙转角：外包围盒四角必为切点。
  xs.push(bounds.minX, bounds.maxX);
  ys.push(bounds.minY, bounds.maxY);
  const chainAbove = chainFromCoordinates('x', bounds.maxY + DIM_OFFSET_OUTER, xs, bounds.minX, bounds.maxX);
  const chainBelow = chainFromCoordinates('x', bounds.minY - DIM_OFFSET_OUTER, xs, bounds.minX, bounds.maxX);
  const chainLeft = chainFromCoordinates('y', bounds.minX - DIM_OFFSET_OUTER, ys, bounds.minY, bounds.maxY);
  const chainRight = chainFromCoordinates('y', bounds.maxX + DIM_OFFSET_OUTER, ys, bounds.minY, bounds.maxY);
  const totalAbove = { ...chainAbove, at: bounds.maxY + DIM_OFFSET_TOTAL, segments: [{ from: chainAbove.segments[0]?.from ?? bounds.minX, to: chainAbove.segments[chainAbove.segments.length - 1]?.to ?? bounds.maxX, label: chainAbove.total }], total: chainAbove.total };
  const totalBelow = { ...chainBelow, at: bounds.minY - DIM_OFFSET_TOTAL, segments: [{ from: chainBelow.segments[0]?.from ?? bounds.minX, to: chainBelow.segments[chainBelow.segments.length - 1]?.to ?? bounds.maxX, label: chainBelow.total }], total: chainBelow.total };
  const totalLeft = { ...chainLeft, at: bounds.minX - DIM_OFFSET_TOTAL, segments: [{ from: chainLeft.segments[0]?.from ?? bounds.minY, to: chainLeft.segments[chainLeft.segments.length - 1]?.to ?? bounds.maxY, label: chainLeft.total }], total: chainLeft.total };
  const totalRight = { ...chainRight, at: bounds.maxX + DIM_OFFSET_TOTAL, segments: [{ from: chainRight.segments[0]?.from ?? bounds.minY, to: chainRight.segments[chainRight.segments.length - 1]?.to ?? bounds.maxY, label: chainRight.total }], total: chainRight.total };
  const dimensions: PlanDimensionChain[] = [chainAbove, chainBelow, chainLeft, chainRight, totalAbove, totalBelow, totalLeft, totalRight];
  emitChain(out, chainAbove, bounds.maxY);
  emitChain(out, chainBelow, bounds.minY);
  emitChain(out, chainLeft, bounds.minX);
  emitChain(out, chainRight, bounds.maxX);
  emitChain(out, totalAbove, bounds.maxY);
  emitChain(out, totalBelow, bounds.minY);
  emitChain(out, totalLeft, bounds.minX);
  emitChain(out, totalRight, bounds.maxX);

  // --- 房间内净尺寸：净宽 / 净深 = 两面墙完成面的距离 ---
  const roomDimensions: PlanRoomDimension[] = [];
  for (const room of input.rooms) {
    if (room.semantic_only) continue;
    // 房间矩形：有 points 取包围盒，否则按 x/z/width/depth。
    let W: number, E: number, N: number, S: number;
    if (room.points?.length) {
      W = Math.min(...room.points.map((p) => p.x)); E = Math.max(...room.points.map((p) => p.x));
      N = Math.min(...room.points.map((p) => p.z)); S = Math.max(...room.points.map((p) => p.z));
    } else {
      W = room.x - room.width / 2; E = room.x + room.width / 2; N = room.z - room.depth / 2; S = room.z + room.depth / 2;
    }
    // 净宽 / 净深自房间中心点向两侧量（墙完成面之间）；无实体墙的一侧（幕墙 / 栏杆 / 敞口）
    // 退回房间边界线本身——那是围护元素的模型线，不是实墙完成面。
    const center = { x: room.x, z: room.z };
    // 某一侧没有实体墙时该侧量的是「房间边界线（围护元素模型线）→ 对面墙完成面」，不是两面墙完成面：
    // 这是图面口径的分叉，必须显形（warnings，导出命令逐条打印），不许静默当成净宽 / 净深。
    const fallbackSides: string[] = [];
    const westFace = nearestWallFace(input.walls, 'x', -1, center, W) ?? (fallbackSides.push('西'), W);
    const eastFace = nearestWallFace(input.walls, 'x', 1, center, E) ?? (fallbackSides.push('东'), E);
    const northFace = nearestWallFace(input.walls, 'z', -1, center, N) ?? (fallbackSides.push('北'), N);
    const southFace = nearestWallFace(input.walls, 'z', 1, center, S) ?? (fallbackSides.push('南'), S);
    if (fallbackSides.length > 0) {
      warnings.push(`房间 ${room.id}: ${fallbackSides.join('/')}侧无实体墙（幕墙 / 栏杆 / 敞口），该方向的净尺寸从房间边界线量起，不是两面墙完成面`);
    }
    // 端点一律经 toDxf() 换算（全仓唯一换算点），不手写 *1000 / *-1000。
    const wFrom = toDxf(westFace, 0)[0];
    const wTo = toDxf(eastFace, 0)[0];
    const dFrom = toDxf(0, southFace)[1];
    const dTo = toDxf(0, northFace)[1];
    if (wTo - wFrom <= 0) {
      errors.push(`房间 ${room.id}: 净宽非正（西完成面 ${wFrom.toFixed(0)} ≥ 东完成面 ${wTo.toFixed(0)}）——墙与房间中心不一致`);
      continue;
    }
    if (dTo - dFrom <= 0) {
      errors.push(`房间 ${room.id}: 净深非正`);
      continue;
    }
    // 尺寸线位置：房间内——离墙完成面 ≥ 150、在两墙之间，且不压房间名 / 面积文字。
    // 图纸 y 向上：南完成面 dFrom 是较小的 y，房内是它之上——宽线 ≥ dFrom + 150；东完成面 wTo 是较大的 x，
    // 房内在其左侧——深线 ≤ wTo − 150。（首版写成了 min(dFrom − 150, …) 把线推到房外，复核实测 11 个
    // 房间全部落在墙外；测试里钉死该错误的断言一并改正。）
    const roomCy = toDxf(room.x, room.z)[1];
    // 房间名 / 面积文字的基线（与上面「房间名 + 面积」的排版同一处数字）。
    const nameBaseline = roomCy + TEXT_ROOM * 0.2;
    const areaBaseline = roomCy - TEXT_ROOM * 1.1;
    // （area 已在「房间名 + 面积」分支确认存在：缺失即 errors 并 continue，不会走到这里。）
    const areaHalfW = ((room.area ?? 0).toFixed(1).length + 1) * TEXT_ROOM * 0.8 * 0.5;
    const clearDepth = dTo - dFrom;
    // 小房间（净深 < ROOM_SMALL_DEPTH）：房心下方留不出「面积文字 + ≥300 + 宽线 + 宽数字」的空间，
    // 改为横排放在房间下半部——净宽数字不旋转，标在宽线上方；宽线在面积基线下方 ≥300 或退到南墙 +150
    // （取更靠南者仍须在房内），数字在宽线之上、面积之下，三者不重叠。
    const small = clearDepth < ROOM_SMALL_DEPTH;
    // 小房间：横排宽数字的**顶**（基线 + 字高 + 抬高量）到面积基线 ≥ 300；房间不够高时退到南墙 +150
    // （此时以不重叠为底线）。大房间：宽线在房心下方 ROOM_TEXT_CLEARANCE。
    const smallLineY = areaBaseline - ROOM_SMALL_TEXT_GAP - TEXT_DIM * 0.8 * 1.3;
    const widthLineY = small
      ? Math.max(dFrom + ROOM_DIM_CLEARANCE, Math.min(smallLineY, roomCy))
      : Math.max(dFrom + ROOM_DIM_CLEARANCE, roomCy - ROOM_TEXT_CLEARANCE);
    // 竖向深线：放在房间名 / 面积文字的左侧 ≥ 150（文字左缘 = 房心 − 文字半宽），且在房内。
    const textLeft = (room.x * 1000) - areaHalfW - ROOM_DIM_CLEARANCE;
    const depthLineX = Math.min(wTo - ROOM_DIM_CLEARANCE, textLeft);
    roomDimensions.push({ roomId: room.id, clearWidth: Math.round(wTo - wFrom), clearDepth: Math.round(dTo - dFrom), widthLineY: n(widthLineY), depthLineX: n(depthLineX), widthFrom: n(wFrom), widthTo: n(wTo), depthFrom: n(dFrom), depthTo: n(dTo), smallRoomLayout: small, nameBaseline: n(nameBaseline), areaBaseline: n(areaBaseline), areaTextLeft: n(room.x * 1000 - areaHalfW), areaTextRight: n(room.x * 1000 + areaHalfW) });
    out.push({ kind: 'line', layer: 'dim', x1: n(wFrom), y1: n(widthLineY), x2: n(wTo), y2: n(widthLineY) });
    if (small) {
      // 横排：数字在宽线之上（基线 = 线 + 字高 × 0.3），不旋转。
      out.push({ kind: 'text', layer: 'dim', text: String(Math.round(wTo - wFrom)), x: n((wFrom + wTo) / 2), y: n(widthLineY + TEXT_DIM * 0.8 * 0.3), size: TEXT_DIM * 0.8, anchor: 'middle' });
    } else {
      out.push({ kind: 'text', layer: 'dim', text: String(Math.round(wTo - wFrom)), x: n((wFrom + wTo) / 2), y: n(widthLineY + TEXT_DIM * 0.25), size: TEXT_DIM * 0.8, anchor: 'middle' });
    }
    out.push({ kind: 'line', layer: 'dim', x1: n(depthLineX), y1: n(dFrom), x2: n(depthLineX), y2: n(dTo) });
    out.push({ kind: 'text', layer: 'dim', text: String(Math.round(dTo - dFrom)), x: n(depthLineX - TEXT_DIM * 0.25), y: n((dFrom + dTo) / 2), size: TEXT_DIM * 0.8, anchor: 'middle', rotate: -90 });
  }

  return { primitives: out, dimensions, roomDimensions, bounds, warnings, errors };
}

// --- 图面元素 ---

export interface FloorPlanSheetInput extends FloorPlanResult {
  title?: string;
}

/** 图名 / 比例 / 指北针 / 图例（图纸 mm，y 向上）。 */
function sheetElements(bounds: { minX: number; minY: number; maxX: number; maxY: number }, has: { newWall: boolean; demoWall: boolean }, title: string): PlanPrimitive[] {
  const out: PlanPrimitive[] = [];
  // 图名 + 单位/比例：图框下方居中。页面尺寸按内容自适应，viewBox 单位 = mm；「1:1」指按图纸单位打印。
  const cx = (bounds.minX + bounds.maxX) / 2;
  const baseY = bounds.minY - DIM_OFFSET_TOTAL - 900;
  out.push({ kind: 'text', layer: 'text', text: title, x: n(cx), y: n(baseY), size: TEXT_TITLE, anchor: 'middle' });
  out.push({ kind: 'text', layer: 'text', text: '单位：毫米 · 1:1（按图纸单位打印）', x: n(cx), y: n(baseY - TEXT_TITLE * 1.1), size: TEXT_LEGEND, anchor: 'middle' });
  // 指北针：右上角图外。
  const nx = bounds.maxX + DIM_OFFSET_TOTAL + 700;
  const ny = bounds.maxY + DIM_OFFSET_TOTAL + 500;
  out.push({ kind: 'line', layer: 'symbol', x1: n(nx), y1: n(ny - 350), x2: n(nx), y2: n(ny + 350) });
  out.push({ kind: 'line', layer: 'symbol', x1: n(nx), y1: n(ny + 350), x2: n(nx - 150), y2: n(ny + 120) });
  out.push({ kind: 'line', layer: 'symbol', x1: n(nx), y1: n(ny + 350), x2: n(nx + 150), y2: n(ny + 120) });
  out.push({ kind: 'text', layer: 'symbol', text: '北', x: n(nx), y: n(ny + 500), size: TEXT_LEGEND * 1.2, anchor: 'middle' });
  // 图例：左下角图外，每项 500。
  const lx = bounds.minX - DIM_OFFSET_TOTAL;
  let ly = bounds.minY - DIM_OFFSET_TOTAL - 1400;
  const item = (label: string, draw: () => void): void => {
    draw();
    out.push({ kind: 'text', layer: 'text', text: label, x: n(lx + 700), y: n(ly - TEXT_LEGEND * 0.35), size: TEXT_LEGEND, anchor: 'start' });
    ly -= 500;
  };
  item('实墙', () => {
    out.push({ kind: 'rect', layer: 'wall', x: n(lx), y: n(ly - 60), w: 500, h: 120 });
    out.push({ kind: 'line', layer: 'wall', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'wall', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  if (has.newWall) item('新砌墙', () => {
    out.push({ kind: 'rect', layer: 'wall-new', x: n(lx), y: n(ly - 60), w: 500, h: 120 });
    out.push({ kind: 'line', layer: 'wall-new', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'wall-new', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  if (has.demoWall) item('待拆墙', () => {
    out.push({ kind: 'line', layer: 'wall-demolish', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'wall-demolish', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  item('门洞回填（虚线）', () => {
    out.push({ kind: 'line', layer: 'wall-infill', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'wall-infill', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  item('玻璃', () => {
    out.push({ kind: 'line', layer: 'glass', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'glass', x1: n(lx), y1: n(ly), x2: n(lx + 500), y2: n(ly) });
    out.push({ kind: 'line', layer: 'glass', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  item('门', () => {
    out.push({ kind: 'line', layer: 'door', x1: n(lx), y1: n(ly - 100), x2: n(lx), y2: n(ly + 150) });
    out.push({ kind: 'arc', layer: 'door', cx: n(lx), cy: n(ly - 100), r: 250, startDeg: 0, endDeg: 90 });
  });
  item('窗', () => {
    out.push({ kind: 'line', layer: 'window', x1: n(lx), y1: n(ly + 60), x2: n(lx + 500), y2: n(ly + 60) });
    out.push({ kind: 'line', layer: 'window', x1: n(lx), y1: n(ly), x2: n(lx + 500), y2: n(ly) });
    out.push({ kind: 'line', layer: 'window', x1: n(lx), y1: n(ly - 60), x2: n(lx + 500), y2: n(ly - 60) });
  });
  return out;
}

const LAYER_STYLE: Record<PlanLayer, { stroke: string; width: number; dash?: string; fill?: string }> = {
  'wall': { stroke: '#222', width: 25, fill: '#d9d9d9' },
  'wall-new': { stroke: '#222', width: 25, fill: '#eef3fa' },
  'wall-demolish': { stroke: '#555', width: 25, dash: '120,80', fill: 'none' },
  'wall-infill': { stroke: '#e67e22', width: 18, dash: '120,80' },
  'glass': { stroke: '#1f6fb8', width: 18 },
  'railing': { stroke: '#444', width: 18 },
  'door': { stroke: '#222', width: 20 },
  'window': { stroke: '#1f6fb8', width: 20 },
  'sliding': { stroke: '#222', width: 20 },
  'room': { stroke: '#111', width: 0 },
  'dim': { stroke: '#333', width: 12 },
  'text': { stroke: '#111', width: 0 },
  'symbol': { stroke: '#111', width: 25 },
};

function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * SVG 写入（中间结构 → 字符串）。文字保持为文字（<text>），中文直接可读。
 * viewBox 单位 = mm；根 width / height 默认用无单位 user unit（1 user unit = 1 CSS px = 1 mm），
 * 使 rsvg-convert 默认输出 1 px/mm，避免按 96dpi 把约 20m 的图放大到超过 32767px；
 * @media print 再恢复 mm 物理尺寸，保留「1:1（按图纸单位打印）」。
 * 图元坐标是图纸坐标（y 向上为北）；SVG y 向下，这里只做一次 `svg_y = -paper_y` 翻面（group transform），不做任何坐标换算。
 */
export function toSvg(result: FloorPlanResult, options: { title?: string } = {}): string {
  const title = options.title ?? '平面布置图';
  const has = {
    newWall: result.primitives.some((p) => p.layer === 'wall-new'),
    demoWall: result.primitives.some((p) => p.layer === 'wall-demolish'),
  };
  const b = result.bounds;
  const extra = sheetElements(b, has, title);
  const primitives = [...result.primitives, ...extra];
  // 全图包围盒（含尺寸链、图名、图例），再加留白。
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of primitives) {
    if (p.kind === 'line') { minX = Math.min(minX, p.x1, p.x2); maxX = Math.max(maxX, p.x1, p.x2); minY = Math.min(minY, p.y1, p.y2); maxY = Math.max(maxY, p.y1, p.y2); }
    else if (p.kind === 'rect') { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x + p.w); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + p.h); }
    else if (p.kind === 'arc') { minX = Math.min(minX, p.cx - p.r); maxX = Math.max(maxX, p.cx + p.r); minY = Math.min(minY, p.cy - p.r); maxY = Math.max(maxY, p.cy + p.r); }
    else if (p.kind === 'text') { const halfW = p.text.length * p.size * 0.5; minX = Math.min(minX, p.x - halfW); maxX = Math.max(maxX, p.x + halfW); minY = Math.min(minY, p.y - p.size); maxY = Math.max(maxY, p.y + p.size); }
  }
  minX -= 300; minY -= 300; maxX += 300; maxY += 300;
  const width = n(maxX - minX);
  const height = n(maxY - minY);
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(minX)} ${n(-maxY)} ${width} ${height}">`);
  parts.push(`<style>@media print { :root { width: ${width}mm; height: ${height}mm; } }</style>`);
  parts.push(`<title>${esc(title)}</title>`);
  parts.push(`<rect x="${n(minX)}" y="${n(-maxY)}" width="${width}" height="${height}" fill="#ffffff" stroke="none"/>`);
  parts.push(`<g id="plan" transform="scale(1,-1)" font-family="Noto Sans CJK SC, Source Han Sans SC, WenQuanYi Micro Hei, PingFang SC, Microsoft YaHei, sans-serif">`);
  // 按图层顺序输出：填充先、线后、文字最后（文字不压线）。
  const order: PlanLayer[] = ['wall', 'wall-new', 'wall-demolish', 'wall-infill', 'glass', 'railing', 'window', 'sliding', 'door', 'dim', 'symbol', 'room', 'text'];
  const byLayer = (layer: PlanLayer): PlanPrimitive[] => primitives.filter((p) => p.layer === layer);
  for (const layer of order) {
    const style = LAYER_STYLE[layer];
    const dash = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
    parts.push(`<g id="layer-${layer}" data-plan-layer="${layer}">`);
    for (const p of byLayer(layer)) {
      if (p.kind === 'rect' && style.fill && style.fill !== 'none') {
        parts.push(`  <rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${style.fill}" stroke="none"/>`);
      }
    }
    // 无填充、带虚线的图层（wall-infill 回填矩形）：rect 画成虚线轮廓。此前 rect 只在有 fill 时出图，
    // 回填矩形整层被静默丢掉、图上只剩橙色文字（2026-12-07 看图验收发现；测试只数了图元不看 SVG）。
    if (style.dash) {
      for (const p of byLayer(layer)) {
        if (p.kind === 'rect') {
          parts.push(`  <rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" stroke="${style.stroke}" stroke-width="${style.width}"${dash}/>`);
        }
      }
    }
    for (const p of byLayer(layer)) {
      if (p.kind === 'line') {
        // 引线按实线：图层虚线会把 120..300mm 的引线断成一两段，看着像文字前多出的一道短横、连不到门洞（2026-12-07 二次看图）。
        parts.push(`  <line x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}" stroke="${style.stroke}" stroke-width="${style.width}"${p.solid ? '' : dash} fill="none" stroke-linecap="butt"/>`);
      } else if (p.kind === 'arc') {
        // 图纸坐标 y 向上，角度逆时针；SVG y 向下后顺逆互换——弧在 scale(1,-1) 组内按图纸角直接画，
        // 端点按图纸角算，sweep 取 delta 的符号（组内 y 翻转已由 transform 吸收）。
        const rad = (d: number): number => (d * Math.PI) / 180;
        const sx = n(p.cx + p.r * Math.cos(rad(p.startDeg)));
        const sy = n(p.cy + p.r * Math.sin(rad(p.startDeg)));
        const ex = n(p.cx + p.r * Math.cos(rad(p.endDeg)));
        const ey = n(p.cy + p.r * Math.sin(rad(p.endDeg)));
        const delta = p.endDeg - p.startDeg;
        const large = Math.abs(delta) > 180 ? 1 : 0;
        // 路径在 scale(1,−1) 组内按图纸坐标书写：SVG sweep=1 = 用户空间正角方向 = 图纸平面逆时针
        // （镜像翻转手性只影响屏幕观感，不改用户空间内的正角定义）。
        const sweep = delta >= 0 ? 1 : 0;
        parts.push(`  <path d="M ${sx} ${sy} A ${p.r} ${p.r} 0 ${large} ${sweep} ${ex} ${ey}" stroke="${style.stroke}" stroke-width="${style.width}" fill="none"/>`);
      }
    }
    // 文字在翻转组 scale(1,−1) 内，每条自带 transform = translate(x, y) · scale(1,−1) · rotate(−θ)
    //   （矩阵已数值核验：组翻转 ∘ 该变换 把图纸点 (x,y) 落到 SVG (x,−y)，字形正立、向右读；
    //    图纸逆时针转 θ 对应文字 rotate(−θ)，竖向尺寸 −90 = 自上而下读）。
    for (const p of byLayer(layer)) {
      if (p.kind !== 'text') continue;
      const anchor = p.anchor ?? 'start';
      const rotate = p.rotate ? ` rotate(${-p.rotate})` : '';
      parts.push(`  <text x="0" y="0" font-size="${p.size}" text-anchor="${anchor}" fill="${style.stroke}" transform="translate(${p.x} ${p.y}) scale(1,-1)${rotate}">${esc(p.text)}</text>`);
    }
    parts.push(`</g>`);
  }
  parts.push(`</g>`);
  parts.push(`</svg>`);
  return parts.join('\n');
}
