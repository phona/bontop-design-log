/**
 * 墙厚与线别单一解算（2026-11-29 阶段 1，issue「plan-reanchor」任务书）。
 *
 * 每道墙在声明里带两个字段：
 * - `thickness`：墙厚（米，必须 > 0）。除 `suppressed` 墙外必填——缺失、非有限数、≤ 0
 *   一律抛错（fail-closed），**不许 `?? 0.12` 之类兜底**。`suppressed` 墙（实体已由围护
 *   对象接管）可以不写：此时墙自身没有实体，按零厚线计（thickness = 0、线 = 面）。
 *   若 suppressed 墙显式声明了 thickness，声明的值仍须合法（> 0 的有限数）。
 * - `line_datum`：模型线落在墙的哪一面。`centerline` = 线是墙盒中线；`face:<方位>` =
 *   线就在朝该方向的那一面上（例：`face:east` = 线是墙的东面，墙体全在线的西侧）。
 *   方位词与 `WallSide`（shared/types.ts）同一套。除 `suppressed` 墙外必填。
 *   `face:*` 只允许用在轴线对齐的墙段上（每段 |dx| < 1e-6 或 |dz| < 1e-6），且 datum
 *   方向必须与墙轴一致（南北向的墙只有东/西两面）——由解析层经
 *   `assertFaceDatumOnAxis` 落实，`faceDistance` 消费时再校验一次（fail-closed）。
 *
 * 全仓写死的墙厚常量（原 `WALL_THICKNESS = 0.12` 及其派生）已废除，一切厚度/完成面
 * 距离都从墙声明经本文件解出。阶段 1 配置里每道墙都是 `thickness: 0.12` +
 * `line_datum: centerline`，`faceDistance` 退化为 0.06、`wallFaces().thickness` 退化为
 * 0.12，所有现网数值逐值不变。
 */

import type { WallSide } from './types.js';

/** 模型线基准：墙盒中线，或「线就在朝该方向的那一面上」。 */
export type LineDatum = 'centerline' | 'face:north' | 'face:south' | 'face:east' | 'face:west';

/** 墙段轴向：|dx| < 1e-6 为南北向（有东/西两面），|dz| < 1e-6 为东西向（有南/北两面）。 */
export type WallAxis = 'ns' | 'ew';

/** 墙面解算的最小契约（WallDef / ResolvedWall / WallSegment / 场景墙元素 / PointWall 均满足）。 */
export interface WallFaceInput {
  id?: string;
  thickness?: number;
  line_datum?: LineDatum;
  /** suppress 改判透传（WallSuppression）：实体已由围护对象接管，thickness/line_datum 可缺省。 */
  suppressed?: unknown;
}

/** 轴向判定容差：与任务书同值（1e-6），1µm 对施工无意义。 */
const AXIS_EPS = 1e-6;

function wallLabel(wall: WallFaceInput): string {
  return wall.id ?? '(无 id)';
}

function isSuppressed(wall: WallFaceInput): boolean {
  return wall.suppressed !== undefined && wall.suppressed !== null && wall.suppressed !== false;
}

/**
 * 厚度解算：声明值必须 > 0 的有限数（suppressed 与否则一律）；缺失时 suppressed 墙按
 * 零厚线计（返回 0），非 suppressed 墙抛错——必填字段不设兜底默认。
 */
function resolveThickness(wall: WallFaceInput): number {
  if (wall.thickness === undefined) {
    if (isSuppressed(wall)) return 0;
    throw new Error(
      `墙 ${wallLabel(wall)} 缺 thickness 声明：墙厚是必填字段（米，> 0；suppressed 墙豁免）`
      + '——不许按旧全局 0.12 兜底，请到 config/layout/model-geometry.yaml（或 envelope wall_run）补声明',
    );
  }
  if (typeof wall.thickness !== 'number' || !Number.isFinite(wall.thickness) || wall.thickness <= 0) {
    throw new Error(
      `墙 ${wallLabel(wall)} thickness=${String(wall.thickness)} 非法：必须是 > 0 的有限数（米）`,
    );
  }
  return wall.thickness;
}

/** 线别解算：值必须在 LineDatum 枚举内；缺失时 suppressed 墙按 centerline（零厚线，两种基准数值相同），非 suppressed 墙抛错。 */
function resolveDatum(wall: WallFaceInput): LineDatum {
  const datum = wall.line_datum;
  if (datum === undefined) {
    if (isSuppressed(wall)) return 'centerline';
    throw new Error(
      `墙 ${wallLabel(wall)} 缺 line_datum 声明：墙线基准是必填字段（centerline | face:north | face:south | face:east | face:west；suppressed 墙豁免）`
      + '——不设默认值，否则脸/心翻转（pending #76）时绕过解析器的消费者会静默留旧基准',
    );
  }
  if (datum !== 'centerline' && datum !== 'face:north' && datum !== 'face:south' && datum !== 'face:east' && datum !== 'face:west') {
    throw new Error(
      `墙 ${wallLabel(wall)} line_datum=${String(datum)} 非法：合法值 centerline | face:north | face:south | face:east | face:west`,
    );
  }
  return datum;
}

/**
 * 解析一道墙的两个面。非法就抛错，错误信息带墙 id 和原因。
 * 返回 thickness（墙厚，米）与 centerOffset（墙盒中心相对模型线的偏移，东/南为正）：
 * - `centerline` → 0；
 * - `face:east` → −t/2（墙在线西侧）；`face:west` → +t/2；
 * - `face:south` → −t/2（墙在线北侧）；`face:north` → +t/2。
 * `face:*` 的方向决定偏移轴（east/west 沿 x、north/south 沿 z）；墙轴与 datum 方向的
 * 一致性由解析层 `assertFaceDatumOnAxis` 校验，本函数不接收端点、不做几何校验。
 */
export function wallFaces(wall: WallFaceInput): { thickness: number; centerOffset: number } {
  const thickness = resolveThickness(wall);
  switch (resolveDatum(wall)) {
    case 'centerline':
      return { thickness, centerOffset: 0 };
    case 'face:east':
      return { thickness, centerOffset: -thickness / 2 };
    case 'face:west':
      return { thickness, centerOffset: thickness / 2 };
    case 'face:south':
      return { thickness, centerOffset: -thickness / 2 };
    case 'face:north':
      return { thickness, centerOffset: thickness / 2 };
  }
}

/**
 * 模型线到「朝 side 那一面」的距离（米，≥ 0）。
 * - `centerline` 两面都是 t/2（基准不挑面，任一方位同值；axis 为 null——斜墙段判不出轴——
 *   也合法，因为 centerline 的答案与轴向无关）；
 * - `face:east` 的东面 0、西面 t；`face:south` 的南面 0、北面 t；以此类推。
 * 这道墙没有这个面（比如南北向的墙问 north）、face:* datum 方向与墙轴向不一致、或
 * face:* 配上判不出轴的斜墙段时抛错。
 * 轴向由调用方按该段坐标判断（见 `wallSegmentAxis`）：|dx| < 1e-6 是南北向（`'ns'`，
 * 有东/西两个面），|dz| < 1e-6 是东西向（`'ew'`，有南/北两个面），斜墙段为 null。
 */
export function faceDistance(wall: WallFaceInput, side: WallSide, axis: WallAxis | null): number {
  const thickness = resolveThickness(wall);
  const datum = resolveDatum(wall);
  if (datum === 'centerline') return thickness / 2;
  if (axis === null) {
    throw new Error(
      `墙 ${wallLabel(wall)} line_datum=${datum} 用在斜墙段上：轴向判不出（face:* 只允许用在轴线对齐的墙段上），完成面距离解不出`,
    );
  }
  const datumDir = datum.slice('face:'.length) as WallSide;
  const datumAxis: WallAxis = datumDir === 'east' || datumDir === 'west' ? 'ns' : 'ew';
  if (datumAxis !== axis) {
    throw new Error(
      `墙 ${wallLabel(wall)} line_datum=${datum} 与墙轴向 ${axis} 不一致：${axis === 'ns' ? '南北向的墙只有东/西两面' : '东西向的墙只有南/北两面'}，没有 ${datumDir} 面，完成面距离解不出`,
    );
  }
  const hasSide = axis === 'ns' ? side === 'east' || side === 'west' : side === 'north' || side === 'south';
  if (!hasSide) {
    throw new Error(
      `墙 ${wallLabel(wall)}（${axis === 'ns' ? '南北向' : '东西向'}，line_datum=${datum}）没有 ${side} 面：模型线到该面距离解不出`,
    );
  }
  return side === datumDir ? 0 : thickness;
}

/**
 * 墙段轴向判定（调用方按段坐标判断的单一实现）：|dx| < 1e-6 → 南北向（`'ns'`），
 * |dz| < 1e-6 → 东西向（`'ew'`）；两者都不满足（弧墙的斜弦段等）返回 null——轴向判不出
 * 就不猜，消费方把 null 原样传给 `faceDistance`（centerline 线别下答案与轴无关、null 合法；
 * face:* 线别下 faceDistance 拒绝 null——解析层已保证 face:* 只声明在轴线对齐墙段上）。
 */
export function wallSegmentAxis(segment: { x1: number; z1: number; x2: number; z2: number }): WallAxis | null {
  const dx = Math.abs(segment.x2 - segment.x1);
  const dz = Math.abs(segment.z2 - segment.z1);
  if (dx < AXIS_EPS) return 'ns';
  if (dz < AXIS_EPS) return 'ew';
  return null;
}

/**
 * 墙盒中心相对模型线的位移向量（世界坐标；wallFaces().centerOffset 的二维落地）。
 * 墙盒消费方（渲染拉伸 / 碰撞 AABB / 俯瞰 bounds / 洞口清宽 / DXF 封头）在 face:* 线别下
 * 用它把盒中心从模型线上挪到声明面内侧；centerline 时为 (0, 0)。
 */
export function centerOffsetVector(wall: WallFaceInput): { x: number; z: number } {
  const { centerOffset } = wallFaces(wall);
  const datum = wall.line_datum;
  if (datum === 'face:east' || datum === 'face:west') return { x: centerOffset, z: 0 };
  if (datum === 'face:north' || datum === 'face:south') return { x: 0, z: centerOffset };
  return { x: 0, z: 0 };
}

/**
 * 解析层用：`face:*` 线别的几何校验——墙段必须轴线对齐，且 datum 方向与墙轴一致
 * （face:east/west 只能在南北向墙上，face:north/south 只能在东西向墙上）。
 * `centerline` 与缺声明（suppressed 豁免）不在此校验。值合法性由 `wallFaces` 负责，
 * 解析层应先调 `wallFaces(wall)` 再调本函数。
 */
export function assertFaceDatumOnAxis(
  wall: WallFaceInput,
  segment: { x1: number; z1: number; x2: number; z2: number },
): void {
  if (wall.line_datum === undefined || wall.line_datum === 'centerline') return;
  const datum = resolveDatum(wall);
  if (datum === 'centerline') return;
  const axis = wallSegmentAxis(segment);
  // faceDistance 会校验 datum 方向与轴向的一致性（不一致即抛错），距离值本身不消费。
  faceDistance(wall, datum.slice('face:'.length) as WallSide, axis);
}
