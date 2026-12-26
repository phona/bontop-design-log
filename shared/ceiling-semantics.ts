/**
 * 语义解释层（2026-12-26 吊顶架构重构第 3 步）：几何不变，语义随内容
 * 切换。同一条框边，边带后面有内机风口（设备舱开孔与之共面）时读作
 * 空调立面（立面封板 + 百叶开孔 + 台阶线作百叶下边框）；内机搬走、
 * 开孔消失，自动读回双眼皮边吊（台阶线整段连续）。实体同一份，
 * 渲染/算量/交底的读法由本层按内容解释，不靠实体类型硬编码语义。
 *
 * 输入必须是物化后的分区（materializeCeilingBays 注入开孔）；本层只读
 * 内容（开孔有无/带宽/面读法声明），不改几何、不钉具体房间/数值。
 */

import type { CeilingFrameSide } from './ceiling-frame.js';
import type { ResolvedCeilingBay } from './ceiling-bay.js';
import type { CeilingZone } from './types.js';

export type CeilingSideReadingKind =
  /** 有风口：空调立面——立面封板+百叶开孔，台阶线在开孔段由百叶下边框承接。 */
  | 'ac_fascia'
  /** 无风口：双眼皮边吊——边带/立面封板+台阶线整段连续。 */
  | 'double_eyelid_band'
  /** 无风口且带宽 0：背后平顶区（设备横带等），台阶 ledge 贴其立面下沿。 */
  | 'flat_ceiling_face'
  /** body 框无风口立面：素面封板（卧室边吊/假梁立面，无台阶线）。 */
  | 'plain_fascia';

export interface CeilingSideReading {
  side: CeilingFrameSide;
  kind: CeilingSideReadingKind;
  /** 交底/算量读法中文名。 */
  label: string;
  /** 该边共面开孔的终端 id（无开孔为空数组）。 */
  openingTerminals: string[];
  /** 台阶线在该边的承接方式。 */
  stepLine: 'louver_lower_frame' | 'continuous_ledge' | 'continuous_fascia_line' | 'none';
}

const SIDE_LABEL: Record<CeilingFrameSide, string> = {
  west: '西', north: '北', east: '东', south: '南',
};

/**
 * 解释一个框分区的四边读法。bays 给出开孔终端归属（可选，只用于
 * 点名终端；读法判定只看该边物化开孔有无）。
 */
export function interpretCeilingFrameSides(
  zone: CeilingZone,
  bays: readonly ResolvedCeilingBay[] = [],
): Record<CeilingFrameSide, CeilingSideReading> {
  if (!zone.frame) throw new Error(`语义解释：分区 ${zone.id} 不是框实体，无边带读法`);
  const spec = zone.frame;
  const [cx1, cz1, cx2, cz2] = spec.contour;
  const readings = {} as Record<CeilingFrameSide, CeilingSideReading>;
  for (const side of ['west', 'north', 'east', 'south'] as const) {
    const sideSpec = spec.sides[side];
    const openings = sideSpec.openings ?? [];
    const vertical = side === 'east' || side === 'west';
    const plane = side === 'east' ? cx2 : side === 'west' ? cx1 : side === 'south' ? cz2 : cz1;
    const openingTerminals = bays
      .flatMap((bay) => bay.openings)
      .filter((opening) => opening.face !== 'bottom'
        && (vertical ? (opening.face === 'west' || opening.face === 'east') : (opening.face === 'north' || opening.face === 'south'))
        && Math.abs(opening.plane - plane) <= 1e-6
        && openings.some((o) => Math.abs(o.along[0] - opening.along[0]) <= 1e-6 && Math.abs(o.along[1] - opening.along[1]) <= 1e-6))
      .map((opening) => opening.terminal);
    const isBody = spec.form === 'body';
    if (openings.length > 0) {
      readings[side] = {
        side,
        kind: 'ac_fascia',
        label: isBody
          ? `${SIDE_LABEL[side]}边空调立面（框体立面封板+百叶开孔，百叶是框的解释）`
          : `${SIDE_LABEL[side]}边空调立面（立面封板+百叶开孔，台阶线作百叶下边框）`,
        openingTerminals,
        stepLine: isBody ? 'none' : 'louver_lower_frame',
      };
    } else if (isBody && sideSpec.face === 'fascia') {
      readings[side] = {
        side,
        kind: 'plain_fascia',
        label: `${SIDE_LABEL[side]}边素面立面（框体封板，无风口无台阶线）`,
        openingTerminals: [],
        stepLine: 'none',
      };
    } else if (isBody) {
      readings[side] = {
        side,
        kind: 'flat_ceiling_face',
        label: `${SIDE_LABEL[side]}边贴合面（贴墙/贴柜，无外露立面）`,
        openingTerminals: [],
        stepLine: 'none',
      };
    } else if (sideSpec.width > 0 || sideSpec.face === 'fascia') {
      readings[side] = {
        side,
        kind: 'double_eyelid_band',
        label: `${SIDE_LABEL[side]}边双眼皮边吊（无风口，台阶线整段连续）`,
        openingTerminals: [],
        stepLine: sideSpec.width > 0 ? 'continuous_ledge' : 'continuous_fascia_line',
      };
    } else {
      // flat 边背后邻舱立面可带百叶开孔（客厅框北边贴设备横带）：开孔
      // 不注入框边，读法仍是平顶面+台阶 ledge 连续，但点名开孔终端。
      const axisMin = vertical ? cz1 : cx1;
      const axisMax = vertical ? cz2 : cx2;
      const adjacentTerminals = bays
        .flatMap((bay) => bay.openings)
        .filter((opening) => opening.face !== 'bottom'
          && (vertical ? (opening.face === 'west' || opening.face === 'east') : (opening.face === 'north' || opening.face === 'south'))
          && Math.abs(opening.plane - plane) <= 1e-6
          && opening.along[1] > axisMin + 1e-9 && opening.along[0] < axisMax - 1e-9)
        .map((opening) => opening.terminal);
      readings[side] = {
        side,
        kind: 'flat_ceiling_face',
        label: adjacentTerminals.length > 0
          ? `${SIDE_LABEL[side]}边平顶面（背后邻舱立面带百叶开孔，台阶 ledge 贴立面下沿整段连续）`
          : `${SIDE_LABEL[side]}边平顶面（背后平顶区，台阶贴立面下沿）`,
        openingTerminals: adjacentTerminals,
        stepLine: 'continuous_ledge',
      };
    }
  }
  return readings;
}

/** 交底一行摘要：四边读法按西/北/东/南序拼接。 */
export function ceilingFrameReadingSummary(
  zone: CeilingZone,
  bays: readonly ResolvedCeilingBay[] = [],
): string {
  const readings = interpretCeilingFrameSides(zone, bays);
  return (['west', 'north', 'east', 'south'] as const)
    .map((side) => readings[side].label)
    .join('；');
}
