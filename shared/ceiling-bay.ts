/**
 * 设备舱实体（2026-12-26 吊顶架构重构第 2 步）：内机与吊顶是包含关系，
 * 不是 replace。吊顶是建筑，内机是家具——家具进出，墙不动。
 *
 * 三层包含：平顶区/边带（宿主分区，整带作舱壳）拥有面（底/立面）与
 * 开孔；内机是舱内内容，位置只声明一次（舱内相对坐标 center_offset，
 * ac_* 分区不再手写 x/z，由本模块派生）；终端盖板属舱不属机，开孔
 * 锚在舱面上（anchor_offset 相对舱原点），开孔尺寸由风口投影 + 盲段/
 * 边框扩展派生（extend），不手写绝对坐标。内机在开孔容差内挪动，
 * 吊顶几何零变化；风口投影一旦出开孔，接口校验 fail-closed——那是
 * 要重新开孔的舱体改动，必须显式改舱声明，不许静默跟随。
 *
 * 接口规则（只断言规则，不钉数值/对象）：
 *  1. 内机包络 ⊆ 舱净空（平面 footprint + 竖向 bottom..top）；
 *  2. 风口投影 ⊆ 开孔（逐轴）；
 *  3. 开孔 ⊆ 所在舱面；
 *  4. 检修路径不穿舱壁：检修口必须开在声明的出口面上，沿出口面法向
 *     外伸的检修棱柱不穿其它舱壁；
 *  5. 开孔不侵台阶环带：与框边共面的开孔，沿边范围落在该边内、开孔
 *     下沿不低于台阶底（台阶线在开孔段由开孔下边框承接同高线，
 *     不得切进环带 ledge）。
 * 非法声明 resolve/materialize 抛错，schema/渲染/算量共用同一解算。
 */

import { ceilingFrameBodyOutline, resolveCeilingFrame, type CeilingFrameSide, type PlanPoint } from './ceiling-frame.js';
import type { CeilingZone } from './types.js';
import { assertCabinetLouvreJunction } from './render-infrastructure.js';

export type CeilingBayFace = 'west' | 'east' | 'north' | 'south' | 'bottom';

export interface CeilingBayPortSpec {
  /** 终端 id（hvac.yaml terminal）：风口是内机的，盖板是舱的，两边同 id 对账。 */
  terminal: string;
  role: 'supply' | 'return';
  face: CeilingBayFace;
  /**
   * 风口功能尺寸 [along, cross]（米）。along 轴：west/east 面取 z、
   * north/south 面取 x、bottom 面取内机长轴；cross 轴：立面取 y 高、
   * bottom 面取长轴的水平垂向。
   */
  size: [number, number];
  /** 风口中心相对内机中心投影的偏移 [along, cross]（米，带符号）。 */
  offset: [number, number];
  /**
   * declared=厂家/手册尺寸已登记；pending_adjudication=现状尺寸保留
   * 登记待裁（终端定版未定，不自行改），校验规则照常执法。
   */
  status?: 'declared' | 'pending_adjudication';
  note?: string;
}

export interface CeilingBayOpeningSpec {
  terminal: string;
  /**
   * 开孔中心相对舱原点的锚点偏移（米）：west/east 面 [dz, dy]、
   * north/south 面 [dx, dy]、bottom 面 [dx, dz]；舱原点 = 宿主分区
   * area 最小角 + 舱底。开孔锚在舱面上，不随内机挪动。
   */
  anchor_offset: [number, number];
  /**
   * 开孔相对风口投影的扩展 [along 前, along 后, cross 前, cross 后]
   * （米，>=0）：装饰盲段/边框/假格栅段属舱面造型，在此声明；
   * 开孔尺寸 = 风口尺寸 + 扩展，派生不手写。
   */
  extend: [number, number, number, number];
}

export interface CeilingBaySpec {
  id: string;
  /** 舱底完成面标高（米）；舱顶 = bottom + 宿主分区 thickness。 */
  bottom: number;
  unit: {
    /** 内机 ceiling 分区 id（ac_*）：其 x/z 由本声明派生，不得再手写。 */
    ref: string;
    /** 内机中心相对舱原点（宿主 area 最小角）的平面偏移 [dx, dz]。 */
    center_offset: [number, number];
    /** 内机底相对舱底的偏移（米，>=0）。 */
    bottom_offset: number;
    long_axis: 'x' | 'z';
    envelope: { length: number; depth: number; height: number };
  };
  ports: CeilingBayPortSpec[];
  openings: CeilingBayOpeningSpec[];
  access: {
    /** 检修经由的终端（通常是回风/检修一体口）。 */
    via_terminal: string;
    /** 检修出口面：检修口必须开在此面，路径沿此面法向外伸。 */
    exit_face: CeilingBayFace;
  };
  note?: string;
}

export interface ResolvedBayRect {
  terminal: string;
  face: CeilingBayFace;
  /** 面平面坐标：west/east 取 x、north/south 取 z、bottom 取 y。 */
  plane: number;
  along: [number, number];
  cross: [number, number];
  size: [number, number];
}

export interface ResolvedCeilingBay {
  id: string;
  hostZoneId: string;
  footprint: [number, number, number, number];
  bottom: number;
  top: number;
  unit: {
    ref: string;
    center: { x: number; z: number };
    bottomY: number;
    topY: number;
    rect: [number, number, number, number];
    longAxis: 'x' | 'z';
    envelope: { length: number; depth: number; height: number };
  };
  ports: Array<ResolvedBayRect & { role: 'supply' | 'return'; status: 'declared' | 'pending_adjudication' }>;
  openings: ResolvedBayRect[];
}

const EPS = 1e-9;
/** 派生坐标收 fp 噪声（声明值 4 位小数，9 位舍入不改几何，只去 11.360000000000001 类尾巴）。 */
const round9 = (v: number): number => Math.round(v * 1e9) / 1e9;

function fail(message: string): never {
  throw new Error(`设备舱声明非法：${message}`);
}

function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${name} 必须是有限数（收到 ${String(value)}）`);
  return value;
}

function pair(value: unknown, name: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) fail(`${name} 必须是二元数组`);
  return [finite(value[0], `${name}[0]`), finite(value[1], `${name}[1]`)];
}

/** 面上的 along/cross 轴范围（舱面矩形）。 */
function faceRanges(
  face: CeilingBayFace,
  footprint: [number, number, number, number],
  bottom: number,
  top: number,
  longAxis: 'x' | 'z',
): { plane: number; along: [number, number]; cross: [number, number] } {
  const [x1, z1, x2, z2] = footprint;
  switch (face) {
    case 'west': return { plane: x1, along: [z1, z2], cross: [bottom, top] };
    case 'east': return { plane: x2, along: [z1, z2], cross: [bottom, top] };
    case 'north': return { plane: z1, along: [x1, x2], cross: [bottom, top] };
    case 'south': return { plane: z2, along: [x1, x2], cross: [bottom, top] };
    case 'bottom':
      return longAxis === 'z'
        ? { plane: bottom, along: [z1, z2], cross: [x1, x2] }
        : { plane: bottom, along: [x1, x2], cross: [z1, z2] };
  }
}

/**
 * 解算并校验一个设备舱。host 是声明了 bay 的宿主分区（整带作舱壳：
 * footprint = 宿主 area，舱顶 = 舱底 + 宿主 thickness）。
 */
export function resolveCeilingBay(host: CeilingZone): ResolvedCeilingBay {
  const spec = host.bay;
  if (!spec) fail(`分区 ${host.id} 未声明 bay`);
  if (!host.area || host.area.length !== 4) fail(`舱 ${spec.id} 的宿主分区 ${host.id} 必须声明 area（舱壳 footprint）`);
  if (host.thickness === undefined || !(host.thickness > 0)) fail(`舱 ${spec.id} 的宿主分区 ${host.id} 必须声明正数 thickness（舱净高）`);
  const footprint = host.area.map((v, i) => finite(v, `宿主 area[${i}]`)) as [number, number, number, number];
  const [x1, z1, x2, z2] = footprint;
  if (!(x2 > x1) || !(z2 > z1)) fail(`舱 ${spec.id} 宿主 area 必须 x2>x1 且 z2>z1`);
  const bottom = finite(spec.bottom, `舱 ${spec.id} bottom`);
  if (host.bottom !== undefined && Math.abs(host.bottom - bottom) > 1e-6) {
    fail(`舱 ${spec.id} bottom ${bottom} 与宿主分区 bottom ${host.bottom} 不一致（舱底即宿主完成面，不得双写漂移）`);
  }
  const top = bottom + host.thickness;

  const unit = spec.unit;
  if (!unit?.ref) fail(`舱 ${spec.id} 必须声明 unit.ref（内机 id）`);
  if (unit.long_axis !== 'x' && unit.long_axis !== 'z') fail(`舱 ${spec.id} unit.long_axis 必须是 x 或 z`);
  const [dx, dz] = pair(unit.center_offset, `舱 ${spec.id} unit.center_offset`);
  const bottomOffset = finite(unit.bottom_offset, `舱 ${spec.id} unit.bottom_offset`);
  if (bottomOffset < 0) fail(`舱 ${spec.id} unit.bottom_offset 不得为负`);
  const envelope = {
    length: finite(unit.envelope?.length, `舱 ${spec.id} envelope.length`),
    depth: finite(unit.envelope?.depth, `舱 ${spec.id} envelope.depth`),
    height: finite(unit.envelope?.height, `舱 ${spec.id} envelope.height`),
  };
  for (const [name, v] of Object.entries(envelope)) {
    if (!(v > 0)) fail(`舱 ${spec.id} envelope.${name} 必须是正数（收到 ${v}）`);
  }
  const center = { x: round9(x1 + dx), z: round9(z1 + dz) };
  const unitBottomY = bottom + bottomOffset;
  const unitTopY = unitBottomY + envelope.height;
  const halfAlong = envelope.length / 2;
  const halfDepth = envelope.depth / 2;
  const rect: [number, number, number, number] = unit.long_axis === 'z'
    ? [center.x - halfDepth, center.z - halfAlong, center.x + halfDepth, center.z + halfAlong]
    : [center.x - halfAlong, center.z - halfDepth, center.x + halfAlong, center.z + halfDepth];
  // 规则 1：包络 ⊆ 舱净空。
  if (rect[0] < x1 - EPS || rect[1] < z1 - EPS || rect[2] > x2 + EPS || rect[3] > z2 + EPS
    || unitBottomY < bottom - EPS || unitTopY > top + EPS) {
    fail(`舱 ${spec.id} 内机 ${unit.ref} 包络 [${rect.map((v) => v.toFixed(3)).join(', ')}] y[${unitBottomY.toFixed(3)}, ${unitTopY.toFixed(3)}] 超出舱净空 [${footprint.join(', ')}] y[${bottom}, ${top}]（包络必须 ⊆ 舱净空）`);
  }
  const unitCenterY = (unitBottomY + unitTopY) / 2;

  const portCenter = (port: CeilingBayPortSpec): { along: number; cross: number } => {
    const [alongOff, crossOff] = pair(port.offset, `舱 ${spec.id} 风口 ${port.terminal} offset`);
    switch (port.face) {
      case 'west':
      case 'east':
        return { along: center.z + alongOff, cross: unitCenterY + crossOff };
      case 'north':
      case 'south':
        return { along: center.x + alongOff, cross: unitCenterY + crossOff };
      case 'bottom':
        return unit.long_axis === 'z'
          ? { along: center.z + alongOff, cross: center.x + crossOff }
          : { along: center.x + alongOff, cross: center.z + crossOff };
      default:
        return fail(`舱 ${spec.id} 风口 ${port.terminal} face 未知 ${String(port.face)}`);
    }
  };

  if (!Array.isArray(spec.ports) || spec.ports.length === 0) fail(`舱 ${spec.id} 必须声明至少一个风口 ports`);
  if (!Array.isArray(spec.openings) || spec.openings.length === 0) fail(`舱 ${spec.id} 必须声明至少一个开孔 openings`);
  const ports: ResolvedCeilingBay['ports'] = [];
  const portByTerminal = new Map<string, CeilingBayPortSpec>();
  for (const port of spec.ports) {
    if (!port.terminal) fail(`舱 ${spec.id} 风口缺 terminal id`);
    if (portByTerminal.has(port.terminal)) fail(`舱 ${spec.id} 风口 ${port.terminal} 重复声明`);
    if (port.role !== 'supply' && port.role !== 'return') fail(`舱 ${spec.id} 风口 ${port.terminal} role 必须是 supply/return`);
    const size = pair(port.size, `舱 ${spec.id} 风口 ${port.terminal} size`);
    if (!(size[0] > 0) || !(size[1] > 0)) fail(`舱 ${spec.id} 风口 ${port.terminal} size 必须是正数`);
    portByTerminal.set(port.terminal, port);
    const c = portCenter(port);
    const face = faceRanges(port.face, footprint, bottom, top, unit.long_axis);
    ports.push({
      terminal: port.terminal,
      role: port.role,
      status: port.status ?? 'declared',
      face: port.face,
      plane: face.plane,
      along: [round9(c.along - size[0] / 2), round9(c.along + size[0] / 2)],
      cross: [round9(c.cross - size[1] / 2), round9(c.cross + size[1] / 2)],
      size,
    });
  }

  const openings: ResolvedBayRect[] = [];
  const openingTerminals = new Set<string>();
  for (const opening of spec.openings) {
    const port = portByTerminal.get(opening.terminal);
    if (!port) fail(`舱 ${spec.id} 开孔 ${opening.terminal} 没有对应风口（开孔由风口投影派生，孤儿开孔非法）`);
    if (openingTerminals.has(opening.terminal)) fail(`舱 ${spec.id} 开孔 ${opening.terminal} 重复声明`);
    openingTerminals.add(opening.terminal);
    if (!Array.isArray(opening.extend) || opening.extend.length !== 4) {
      fail(`舱 ${spec.id} 开孔 ${opening.terminal} extend 必须是四元数组 [along前, along后, cross前, cross后]`);
    }
    const extend = opening.extend.map((v, i) => finite(v, `舱 ${spec.id} 开孔 ${opening.terminal} extend[${i}]`));
    if (extend.some((v) => v < 0)) fail(`舱 ${spec.id} 开孔 ${opening.terminal} extend 不得为负（开孔不得小于风口投影）`);
    const [anchorAlong, anchorCross] = pair(opening.anchor_offset, `舱 ${spec.id} 开孔 ${opening.terminal} anchor_offset`);
    const face = faceRanges(port.face, footprint, bottom, top, unit.long_axis);
    // anchor_offset 的原点随面：立面 along 自 footprint 沿轴最小角、cross 自舱底；
    // bottom 面 [dx, dz] 自 footprint 最小角，换算到 along/cross 轴。
    const alongCenter = port.face === 'bottom'
      ? (unit.long_axis === 'z' ? z1 + anchorCross : x1 + anchorAlong)
      : face.along[0] + anchorAlong;
    const crossCenter = port.face === 'bottom'
      ? (unit.long_axis === 'z' ? x1 + anchorAlong : z1 + anchorCross)
      : bottom + anchorCross;
    const size: [number, number] = [
      port.size[0] + extend[0] + extend[1],
      port.size[1] + extend[2] + extend[3],
    ];
    const rectOpening: ResolvedBayRect = {
      terminal: opening.terminal,
      face: port.face,
      plane: face.plane,
      along: [round9(alongCenter - size[0] / 2), round9(alongCenter + size[0] / 2)],
      cross: [round9(crossCenter - size[1] / 2), round9(crossCenter + size[1] / 2)],
      size,
    };
    // 规则 3：开孔 ⊆ 舱面。
    if (rectOpening.along[0] < face.along[0] - EPS || rectOpening.along[1] > face.along[1] + EPS
      || rectOpening.cross[0] < face.cross[0] - EPS || rectOpening.cross[1] > face.cross[1] + EPS) {
      fail(`舱 ${spec.id} 开孔 ${opening.terminal} along[${rectOpening.along.map((v) => v.toFixed(3)).join(', ')}] cross[${rectOpening.cross.map((v) => v.toFixed(3)).join(', ')}] 超出${port.face}舱面 along[${face.along.join(', ')}] cross[${face.cross.join(', ')}]`);
    }
    // 规则 2：风口投影 ⊆ 开孔。
    const resolvedPort = ports.find((p) => p.terminal === opening.terminal)!;
    if (resolvedPort.along[0] < rectOpening.along[0] - EPS || resolvedPort.along[1] > rectOpening.along[1] + EPS
      || resolvedPort.cross[0] < rectOpening.cross[0] - EPS || resolvedPort.cross[1] > rectOpening.cross[1] + EPS) {
      fail(`舱 ${spec.id} 风口 ${opening.terminal} 投影 along[${resolvedPort.along.map((v) => v.toFixed(3)).join(', ')}] cross[${resolvedPort.cross.map((v) => v.toFixed(3)).join(', ')}] 超出开孔 along[${rectOpening.along.map((v) => v.toFixed(3)).join(', ')}] cross[${rectOpening.cross.map((v) => v.toFixed(3)).join(', ')}]（内机挪出开孔容差：须显式改舱开孔，不许静默跟随）`);
    }
    openings.push(rectOpening);
  }
  for (const terminal of portByTerminal.keys()) {
    if (!openingTerminals.has(terminal)) fail(`舱 ${spec.id} 风口 ${terminal} 没有开孔（风口必须有舱面开孔承接）`);
  }
  // 同面开孔不得重叠（盖板/盲段互相侵占即舱面造型冲突）。
  for (let i = 0; i < openings.length; i++) {
    for (let j = i + 1; j < openings.length; j++) {
      const a = openings[i];
      const b = openings[j];
      if (a.face !== b.face) continue;
      const overlapAlong = Math.min(a.along[1], b.along[1]) - Math.max(a.along[0], b.along[0]);
      const overlapCross = Math.min(a.cross[1], b.cross[1]) - Math.max(a.cross[0], b.cross[0]);
      if (overlapAlong > EPS && overlapCross > EPS) {
        fail(`舱 ${spec.id} 同面开孔 ${a.terminal} 与 ${b.terminal} 重叠`);
      }
    }
  }

  // 规则 4：检修路径不穿舱壁。检修口必须开在出口面上；沿出口面法向
  // 外伸的棱柱只穿出口面本身（开孔已 ⊆ 舱面保证不擦邻壁），出口面
  // 与开孔面不一致则路径必然穿过舱壁。
  const accessOpening = openings.find((o) => o.terminal === spec.access?.via_terminal);
  if (!accessOpening) fail(`舱 ${spec.id} access.via_terminal ${String(spec.access?.via_terminal)} 不是本舱开孔`);
  if (accessOpening.face !== spec.access.exit_face) {
    fail(`舱 ${spec.id} 检修口 ${accessOpening.terminal} 开在 ${accessOpening.face} 面，声明出口面是 ${spec.access.exit_face}：检修路径穿舱壁`);
  }

  return {
    id: spec.id,
    hostZoneId: host.id,
    footprint,
    bottom,
    top,
    unit: {
      ref: unit.ref,
      center,
      bottomY: unitBottomY,
      topY: unitTopY,
      rect,
      longAxis: unit.long_axis,
      envelope,
    },
    ports,
    openings,
  };
}

/** 解算全部分区里的设备舱（无 bay 的分区跳过）；舱 id / 内机 ref 不得重复。 */
export function resolveCeilingBays(zones: readonly CeilingZone[]): ResolvedCeilingBay[] {
  const bays: ResolvedCeilingBay[] = [];
  const bayIds = new Set<string>();
  const unitRefs = new Set<string>();
  for (const zone of zones) {
    if (!zone.bay) continue;
    const bay = resolveCeilingBay(zone);
    if (bayIds.has(bay.id)) fail(`设备舱 id ${bay.id} 重复声明`);
    if (unitRefs.has(bay.unit.ref)) fail(`内机 ${bay.unit.ref} 被多个设备舱声明（位置只能声明一次）`);
    bayIds.add(bay.id);
    unitRefs.add(bay.unit.ref);
    const unitZone = zones.find((z) => z.id === bay.unit.ref);
    if (!unitZone) fail(`舱 ${bay.id} 的内机 ${bay.unit.ref} 在吊顶分区里不存在`);
    if (unitZone.type !== 'ac_indoor') fail(`舱 ${bay.id} 的内机 ${bay.unit.ref} 不是 ac_indoor 分区（type=${unitZone.type}）`);
    bays.push(bay);
  }
  return bays;
}

const FRAME_SIDES: readonly CeilingFrameSide[] = ['west', 'north', 'east', 'south'];

/**
 * 把舱派生量物化进分区列表（返回新数组，不改入参）：
 *  - 内机 ac_* 的 x/z 由舱内相对坐标派生（单一真相）；
 *  - 与框边共面的舱开孔注入框 sides.openings（步 1 手写开孔坐标删除，
 *    开孔段由风口投影+盲段派生）；无舱来源的手写开孔 fail-closed；
 *  - 规则 5：共面开孔沿边落在边内、下沿不低于台阶底（不侵环带）；
 *    flat 边共面开孔属邻舱立面（台阶 ledge 贴下沿连续），不注入框边、
 *    只校验不侵环带（2026-12-26 第 4 步客厅框北边贴设备横带）。
 * 幂等：已物化的列表再跑结果不变（注入值由同一派生覆盖）。
 */
export function materializeCeilingBays<T extends CeilingZone>(zones: readonly T[]): T[] {
  const bays = resolveCeilingBays(zones);
  const unitCenter = new Map(bays.map((bay) => [bay.unit.ref, bay.unit.center]));
  return zones.map((zone) => {
    let next = zone;
    const center = unitCenter.get(zone.id);
    if (center) {
      // x/z 插回 schema 字段序（height 之前）：投影 JSON 按字符串对账，
      // 派生字段追加到末尾会让生成物永远 stale。
      const entries = Object.entries(next).filter(([key]) => key !== 'x' && key !== 'z');
      const heightIndex = entries.findIndex(([key]) => key === 'height');
      const insertAt = heightIndex >= 0 ? heightIndex : entries.length;
      entries.splice(insertAt, 0, ['x', center.x], ['z', center.z]);
      next = Object.fromEntries(entries) as T;
    }
    if (!zone.frame) return next;
    const resolved = resolveCeilingFrame(zone.frame, zone);
    if (resolved.form === 'body' && zone.bay) {
      // body 包含规则：内机包络与底面开孔（维修口）必须 ⊆ 框轮廓——
      // 波浪缩进段不是舱净空，矩形 footprint 包含不算数（客房波浪段
      // 下方是柜顶/开放格，内机与维修口骑上去即穿模）。
      const bay = bays.find((b) => b.hostZoneId === zone.id)!;
      const outline = ceilingFrameBodyOutline(zone.frame);
      const inside = (pt: PlanPoint): boolean => {
        let insidePoly = false;
        for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
          const a = outline[i]; const b = outline[j];
          const cross = (pt.x - a.x) * (b.z - a.z) - (pt.z - a.z) * (b.x - a.x);
          const onSeg = Math.abs(cross) <= 1e-9
            && pt.x >= Math.min(a.x, b.x) - EPS && pt.x <= Math.max(a.x, b.x) + EPS
            && pt.z >= Math.min(a.z, b.z) - EPS && pt.z <= Math.max(a.z, b.z) + EPS;
          if (onSeg) return true;
          if ((a.z > pt.z) !== (b.z > pt.z)
            && pt.x < ((b.x - a.x) * (pt.z - a.z)) / (b.z - a.z) + a.x) insidePoly = !insidePoly;
        }
        return insidePoly;
      };
      const rectCorners = (r: [number, number, number, number]): PlanPoint[] => [
        { x: r[0], z: r[1] }, { x: r[2], z: r[1] }, { x: r[2], z: r[3] }, { x: r[0], z: r[3] },
      ];
      if (!rectCorners(bay.unit.rect).every(inside)) {
        fail(`舱 ${bay.id} 内机 ${bay.unit.ref} 包络超出框 ${zone.id} body 轮廓（波浪缩进段不是舱净空）`);
      }
      for (const opening of bay.openings) {
        if (opening.face !== 'bottom') continue;
        const r: [number, number, number, number] = bay.unit.longAxis === 'z'
          ? [opening.cross[0], opening.along[0], opening.cross[1], opening.along[1]]
          : [opening.along[0], opening.cross[0], opening.along[1], opening.cross[1]];
        if (!rectCorners(r).every(inside)) {
          fail(`舱 ${bay.id} 底面开孔 ${opening.terminal} 超出框 ${zone.id} body 轮廓（维修口不得骑波浪缩进段）`);
        }
      }
    }
    const [cx1, cz1, cx2, cz2] = resolved.contour;
    const sides = { ...zone.frame.sides };
    for (const side of FRAME_SIDES) {
      const vertical = side === 'east' || side === 'west';
      const plane = side === 'east' ? cx2 : side === 'west' ? cx1 : side === 'south' ? cz2 : cz1;
      const axisRange: [number, number] = vertical ? [cz1, cz2] : [cx1, cx2];
      const derived = bays
        .flatMap((bay) => bay.openings)
        .filter((opening) => opening.face !== 'bottom'
          && (vertical ? (opening.face === 'west' || opening.face === 'east') : (opening.face === 'north' || opening.face === 'south'))
          && Math.abs(opening.plane - plane) <= 1e-6
          && opening.along[1] > axisRange[0] + EPS && opening.along[0] < axisRange[1] - EPS)
        .sort((a, b) => a.along[0] - b.along[0]);
      if (derived.length === 0) {
        if ((sides[side].openings ?? []).length > 0) {
          fail(`框 ${zone.id} ${side} 边声明了手写开孔但没有设备舱开孔与之共面（开孔由舱风口投影派生，不得手写坐标）`);
        }
        continue;
      }
      if (resolved.faces[side] === 'flat') {
        // flat 边背后是邻舱/平顶区：共面开孔开在邻舱立面上、台阶 ledge
        // 贴立面下沿整段连续（客厅框北边贴 71 设备横带南立面即此形），
        // 开孔不注入框边；但开孔下沿不得低于台阶底切进环带。
        for (const opening of derived) {
          if (opening.cross[0] < resolved.stepBottom - EPS) {
            fail(`舱开孔 ${opening.terminal} 下沿 ${opening.cross[0].toFixed(3)} 低于框 ${zone.id} ${side} 边台阶底 ${resolved.stepBottom}（邻舱开孔侵台阶环带）`);
          }
        }
        continue;
      }
      if (resolved.faces[side] !== 'fascia') {
        fail(`框 ${zone.id} ${side} 边有舱开孔 ${derived.map((o) => o.terminal).join('、')} 共面，但该边读法是 ${resolved.faces[side]} 不是 fascia（有风口的边必须读作立面）`);
      }
      for (const opening of derived) {
        if (opening.along[0] < axisRange[0] - EPS || opening.along[1] > axisRange[1] + EPS) {
          fail(`舱开孔 ${opening.terminal} along[${opening.along.map((v) => v.toFixed(3)).join(', ')}] 超出框 ${zone.id} ${side} 边范围 [${axisRange.join(', ')}]（侵台阶环带转角）`);
        }
        if (resolved.wave && resolved.wave.edge === side
          && opening.along[1] > cx1 + (resolved.wave.start ?? 0) + EPS
          && opening.along[0] < cx1 + (resolved.wave.end ?? (cx2 - cx1)) - EPS) {
          fail(`舱开孔 ${opening.terminal} along[${opening.along.map((v) => v.toFixed(3)).join(', ')}] 骑框 ${zone.id} ${side} 边波浪弧段（百叶面必须落在直段，弧段是收口不是风口面）`);
        }
        assertCabinetLouvreJunction({
          bandBottom: resolved.stepBottom, bandTop: resolved.top,
          louvreBottom: opening.cross[0], louvreTop: opening.cross[1],
          label: `舱开孔 ${opening.terminal} 框 ${zone.id} ${side} 边`,
        });
      }
      sides[side] = { ...sides[side], openings: derived.map((opening) => ({ along: [...opening.along] as [number, number] })) };
    }
    return { ...next, frame: { ...zone.frame, sides } } as T;
  });
}

/** hvac 终端的最小形状（盖板对账用，不 import hvac 类型避免循环）。 */
export interface BayTerminalShape {
  id: string;
  mount_face?: string;
  position: { x: number; y: number; z: number };
  length?: number;
  grille_height?: number;
}

/**
 * 终端盖板与舱开孔对账（规则）：舱内每个风口的终端必须存在于 hvac，
 * mount_face 与开孔面一致，盖板中心落在开孔内。盖板尺寸是终端自己的
 * 声明（功能段/假段分界），只断言它不超出开孔、不钉具体数值。
 * 返回问题清单（空 = 通过），由加载期门禁抛错。
 */
export function lintBayTerminals(
  bays: readonly ResolvedCeilingBay[],
  terminals: readonly BayTerminalShape[],
): string[] {
  const issues: string[] = [];
  const byId = new Map(terminals.map((t) => [t.id, t]));
  for (const bay of bays) {
    for (const opening of bay.openings) {
      const terminal = byId.get(opening.terminal);
      if (!terminal) {
        issues.push(`舱 ${bay.id} 开孔 ${opening.terminal} 在 hvac 终端里不存在（盖板缺失）`);
        continue;
      }
      if (terminal.mount_face !== opening.face) {
        issues.push(`终端 ${terminal.id} mount_face=${String(terminal.mount_face)} 与舱 ${bay.id} 开孔面 ${opening.face} 不一致`);
        continue;
      }
      const alongCenter = opening.face === 'west' || opening.face === 'east'
        ? terminal.position.z
        : opening.face === 'bottom' && bay.unit.longAxis === 'z'
          ? terminal.position.z
          : terminal.position.x;
      const crossCenter = opening.face === 'bottom'
        ? (bay.unit.longAxis === 'z' ? terminal.position.x : terminal.position.z)
        : terminal.position.y;
      if (alongCenter < opening.along[0] - EPS || alongCenter > opening.along[1] + EPS
        || crossCenter < opening.cross[0] - EPS || crossCenter > opening.cross[1] + EPS) {
        issues.push(`终端 ${terminal.id} 盖板中心 (along ${alongCenter.toFixed(3)}, cross ${crossCenter.toFixed(3)}) 落在舱 ${bay.id} 开孔 along[${opening.along.map((v) => v.toFixed(3)).join(', ')}] cross[${opening.cross.map((v) => v.toFixed(3)).join(', ')}] 之外`);
      }
    }
  }
  return issues;
}
