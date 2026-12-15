import type { PipeBoxNicheEdgeRef, SceneElement, ShowerInterface, WallSide } from '../types.js';
import {
  pointPlacementIndex,
  resolvePointPlacementInWalls,
  type PointPlacementInput,
  type PointPlacementWall,
  type PointWall,
} from '../point-placement.js';
import { multiPanelSlidingDoorGeometry } from './MultiPanelSlidingDoorGeometry.js';

export type PipeBoxElement = Extract<SceneElement, { type: 'pipe_box' }>;
export type ShowerNichePlumbingPoint = PointPlacementInput & {
  id: string;
  type?: string;
  water_temp?: string;
  interface?: ShowerInterface;
};

export interface PlanPoint { x: number; z: number }
export interface PlanAabb { minX: number; maxX: number; minZ: number; maxZ: number }

export interface ShowerColdHotMidpoint {
  along: number;
  x: number;
  z: number;
  wallId: string;
  wallSide: WallSide;
  normal: PlanPoint;
  tangent: PlanPoint;
  hotAlong: number;
  coldAlong: number;
}

export interface PipeBoxWallGeometry {
  wallId: string;
  wallSide: WallSide;
  alongStart: number;
  alongEnd: number;
  width: number;
  depth: number;
  bottom: number;
  top: number;
  center: PlanPoint;
  frontCenter: PlanPoint;
  tangent: PlanPoint;
  normal: PlanPoint;
  rotationY: number;
  aabb: PlanAabb;
}

export interface PipeBoxNicheGeometry {
  id: string;
  hostId: string;
  wallId: string;
  wallSide: WallSide;
  alongNorth: number;
  alongSouth: number;
  width: number;
  depth: number;
  bottom: number;
  top: number;
  height: number;
  layers: 1 | 2;
  /** 两层时的隔板厚；单层为 null。 */
  shelfThickness: number | null;
  /** 各层净高（自下而上）：两层各 (height − shelf_thickness) / 2。 */
  layerHeights: number[];
  /** 花洒冷热水口中点沿位（声明了 cold_hot_midpoint 参照边时），否则 null。 */
  midpointAlong: number | null;
  /** 三联动门线与本墙完成面交点的沿位（声明了 door_line 参照边时），否则 null。 */
  doorLineAlong: number | null;
  center: PlanPoint;
  /** 贴墙完成面（壁龛背板面）。 */
  frontCenter: PlanPoint;
  /** 背板面；与 frontCenter 同点，显式区分“贴墙脸”和“朝房间开口”。 */
  backCenter: PlanPoint;
  /** 朝房间的外缘开口中心；渲染腔体不得在 this 处画封口面。 */
  openingCenter: PlanPoint;
  wallOrigin: PlanPoint;
  tangent: PlanPoint;
  normal: PlanPoint;
  rotationY: number;
  aabb: PlanAabb;
  openingAabb: PlanAabb;
}

export type MultiPanelSlidingDoorRunElement = Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }>;

export interface ShowerInterfaceEnvelope {
  centerAlong: number;
  valveCenterAlong: number;
  valveNorthAlong: number;
  valveSouthAlong: number;
  railCenterAlong: number;
  railNorthAlong: number;
  railSouthAlong: number;
  /** 置物台沿墙范围；未声明 platform 时为 null。 */
  platformNorthAlong: number | null;
  platformSouthAlong: number | null;
  /** valve ∪ platform ∪ rail 的并集（不含手持；手持由调用方结合墙向并进去）。 */
  fixtureNorthAlong: number;
  fixtureSouthAlong: number;
}

const EPS = 1e-6;
export const NICHE_BOTTOM_MIN = 1.20;

function isWallArray(walls: ReadonlyMap<string, PointWall> | readonly PointWall[]): walls is readonly PointWall[] {
  return Array.isArray(walls);
}

function wallMap(walls: ReadonlyMap<string, PointWall> | readonly PointWall[]): Map<string, PointWall> {
  if (isWallArray(walls)) {
    const result = new Map<string, PointWall>();
    for (const wall of walls) {
      if (!wall.id) throw new Error('包管/壁龛：墙声明缺 id');
      result.set(wall.id, { ...wall });
    }
    return result;
  }
  const result = new Map<string, PointWall>();
  for (const [id, wall] of walls) result.set(id, { ...wall, id });
  return result;
}

function resolveWallPoint(
  walls: ReadonlyMap<string, PointWall>,
  wallId: string,
  wallSide: WallSide,
  along: number,
  label: string,
): PointPlacementWall {
  const resolved = resolvePointPlacementInWalls({ id: label, wall: wallId, wall_side: wallSide, along, face_offset: 0 }, walls);
  if (!resolved.placement || resolved.placement.kind !== 'wall') {
    throw new Error(`${label}: 墙脸位置无法解算：${resolved.diagnostic ?? '未知错误'}`);
  }
  return resolved.placement;
}

function tangentAt(wall: PointWall, along: number, label: string): PlanPoint {
  let remaining = along;
  for (const segment of wall.segments) {
    const dx = segment.x2 - segment.x1;
    const dz = segment.z2 - segment.z1;
    const length = Math.hypot(dx, dz);
    if (length < EPS) continue;
    if (remaining <= length + EPS) return { x: dx / length, z: dz / length };
    remaining -= length;
  }
  throw new Error(`${label}: along=${along} 超出墙 "${wall.id}" 的沿墙范围`);
}

function rotationForTangent(tangent: PlanPoint): number {
  return Math.atan2(-tangent.z, tangent.x);
}

/**
 * 墙脸点（along=0 或任意沿位）与切线的可复用出口：spatial verifier 的柱—门线检查
 * 必须与 pipeBoxNicheGeometry 用同一个 origin（along=0 墙脸点），不能拿柱中心当前脸。
 */
export function pipeBoxWallFaceAt(
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
  wallId: string,
  wallSide: WallSide,
  along: number,
  label = '墙脸',
): PointPlacementWall {
  return resolveWallPoint(wallMap(walls), wallId, wallSide, along, label);
}

export function pipeBoxWallTangentAt(
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
  wallId: string,
  along: number,
  label = '切线',
): PlanPoint {
  const wall = wallMap(walls).get(wallId);
  if (!wall) throw new Error(`${label}: 宿主墙 "${wallId}" 不存在`);
  return tangentAt(wall, along, label);
}

function rectAabb(center: PlanPoint, tangent: PlanPoint, normal: PlanPoint, width: number, depth: number): PlanAabb {
  const corners = [-1, 1].flatMap((alongSign) => [-1, 1].map((depthSign) => ({
    x: center.x + tangent.x * alongSign * width / 2 + normal.x * depthSign * depth / 2,
    z: center.z + tangent.z * alongSign * width / 2 + normal.z * depthSign * depth / 2,
  })));
  return {
    minX: Math.min(...corners.map((point) => point.x)),
    maxX: Math.max(...corners.map((point) => point.x)),
    minZ: Math.min(...corners.map((point) => point.z)),
    maxZ: Math.max(...corners.map((point) => point.z)),
  };
}

/**
 * 冷热水口中点唯一解算：宿主是热水/混水阀点位，冷水口必须由 along_host 指向它。
 * 两个口必须同墙同面且冷水沿位在南（沿位更大）；中点再回到墙完成面解算。
 */
export function resolveShowerColdHotMidpoint(
  hostId: string,
  plumbing: readonly ShowerNichePlumbingPoint[],
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
): ShowerColdHotMidpoint {
  const wallIndex = wallMap(walls);
  const siblings = pointPlacementIndex(plumbing);
  const host = siblings.get(hostId);
  if (!host) throw new Error(`花洒 ${hostId}: 冷热水口中点宿主点位不存在`);
  const coldPoints = plumbing.filter((point) => point.along_host?.id === hostId && point.water_temp === 'cold');
  if (coldPoints.length !== 1) {
    throw new Error(`花洒 ${hostId}: 必须恰有一个 water_temp=cold 且 along_host 指向它的冷水口，实际 ${coldPoints.length} 个`);
  }
  const hot = resolvePointPlacementInWalls(host, wallIndex, undefined, siblings);
  const cold = resolvePointPlacementInWalls(coldPoints[0], wallIndex, undefined, siblings);
  if (!hot.placement || hot.placement.kind !== 'wall') {
    throw new Error(`花洒 ${hostId}: 热/混水口无法解算：${hot.diagnostic ?? '未知错误'}`);
  }
  if (!cold.placement || cold.placement.kind !== 'wall') {
    throw new Error(`花洒 ${hostId}: 冷水口无法解算：${cold.diagnostic ?? '未知错误'}`);
  }
  if (hot.placement.wallId !== cold.placement.wallId || hot.placement.wallSide !== cold.placement.wallSide) {
    throw new Error(`花洒 ${hostId}: 冷热水口必须同墙同面，实际 ${hot.placement.wallId}/${hot.placement.wallSide} 与 ${cold.placement.wallId}/${cold.placement.wallSide}`);
  }
  if (cold.placement.along <= hot.placement.along + EPS) {
    throw new Error(`花洒 ${hostId}: 冷水口沿位必须大于热水口沿位（本布局左热右冷、沿位向南递增）`);
  }
  const along = (hot.placement.along + cold.placement.along) / 2;
  const midpoint = resolveWallPoint(wallIndex, hot.placement.wallId, hot.placement.wallSide, along, `花洒 ${hostId} 冷热水口中点`);
  return {
    along,
    x: midpoint.x,
    z: midpoint.z,
    wallId: midpoint.wallId,
    wallSide: midpoint.wallSide,
    normal: midpoint.normal,
    tangent: tangentAt(wallIndex.get(hot.placement.wallId)!, along, `花洒 ${hostId} 冷热水口中点切线`),
    hotAlong: hot.placement.along,
    coldAlong: cold.placement.along,
  };
}

/** 有墙锚的包管盒几何；无墙锚的既有包管返回 null，继续使用立管锚点幽灵体。 */
export function pipeBoxWallGeometry(
  box: PipeBoxElement,
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
): PipeBoxWallGeometry | null {
  const anchored = box.wall !== undefined || box.wall_side !== undefined || box.along_start !== undefined;
  if (!anchored) return null;
  if (box.wall === undefined || box.wall_side === undefined || box.along_start === undefined) {
    throw new Error(`包管 ${box.id}: wall/wall_side/along_start 必须同时声明或同时省略`);
  }
  if (box.column_width !== undefined && box.column_width < box.width - EPS) {
    throw new Error(`包管 ${box.id}: column_width 是砌体柱总宽，必须 ≥ width（${box.column_width} < ${box.width}）`);
  }
  const wallIndex = wallMap(walls);
  const wall = wallIndex.get(box.wall);
  if (!wall) throw new Error(`包管 ${box.id}: 宿主墙 "${box.wall}" 不存在`);
  // 可见砌体柱总宽 = column_width ?? width（包管本体）；贴砖/F5/包含检查都用它。
  const columnWidth = box.column_width ?? box.width;
  const alongEnd = box.along_start + columnWidth;
  const north = resolveWallPoint(wallIndex, box.wall, box.wall_side, box.along_start, `包管 ${box.id} 北端`);
  const south = resolveWallPoint(wallIndex, box.wall, box.wall_side, alongEnd, `包管 ${box.id} 南端`);
  if (south.along <= north.along + EPS) throw new Error(`包管 ${box.id}: width 必须 > 0`);
  const centerAlong = (north.along + south.along) / 2;
  const front = resolveWallPoint(wallIndex, box.wall, box.wall_side, centerAlong, `包管 ${box.id} 墙脸中心`);
  const tangent = tangentAt(wall, centerAlong, `包管 ${box.id}`);
  const center = { x: front.x + front.normal.x * box.depth / 2, z: front.z + front.normal.z * box.depth / 2 };
  return {
    wallId: box.wall,
    wallSide: box.wall_side,
    alongStart: north.along,
    alongEnd: south.along,
    width: columnWidth,
    depth: box.depth,
    bottom: box.bottom,
    top: box.top,
    center,
    frontCenter: { x: front.x, z: front.z },
    tangent,
    normal: front.normal,
    rotationY: rotationForTangent(tangent),
    aabb: rectAabb(center, tangent, front.normal, columnWidth, box.depth),
  };
}

/**
 * 三联动门线与一面墙完成面的交点沿位：取门线两端点里距该墙线更近的那个。
 * 门线不落到这条墙上（垂直偏差 > 1mm）即抛错，不投影、不钳位。
 * resolver 与 spatial verifier 共用这一处实现。
 */
export class NicheDoorLineOffWallError extends Error {}

export function doorLineAlongOnWall(
  door: ReturnType<typeof multiPanelSlidingDoorGeometry>,
  origin: PlanPoint,
  tangent: PlanPoint,
  label: string,
): number {
  const candidates = [door.start, door.end].map((point) => {
    const dx = point.x - origin.x;
    const dz = point.z - origin.z;
    return {
      along: dx * tangent.x + dz * tangent.z,
      perpendicular: Math.abs(dx * -tangent.z + dz * tangent.x),
    };
  }).sort((a, b) => a.perpendicular - b.perpendicular);
  if (candidates[0].perpendicular > 0.001) {
    throw new NicheDoorLineOffWallError(`${label}: 门线端点不在壁龛宿主墙面上（最近垂直偏差 ${(candidates[0].perpendicular * 1000).toFixed(1)}mm）`);
  }
  return candidates[0].along;
}

/**
 * 包管壁龛唯一几何解算：南北两边各按声明的参照解沿位（包管南面 / 花洒冷热水口中点 /
 * 三联动门线），净宽由两者沿位差派生。
 * 壁龛是砌体柱内的空腔：南北/上下必须严格落在柱体内（column_width ?? width）；
 * 宿主缺失、关系漂移、墙/墙侧不一致、标高越界或越出柱体全部抛错；不钳位、不缩小壁龛。
 * 声明了 door_line 参照边时必须把门元素随 `doors` 传入，否则抛错。
 */
export function pipeBoxNicheGeometry(
  box: PipeBoxElement,
  plumbing: readonly ShowerNichePlumbingPoint[],
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
  doors: readonly MultiPanelSlidingDoorRunElement[] = [],
): PipeBoxNicheGeometry {
  if (!box.niche) throw new Error(`包管 ${box.id}: 未声明 niche，无法解算壁龛`);
  const boxGeometry = pipeBoxWallGeometry(box, walls);
  if (!boxGeometry) throw new Error(`包管 ${box.id}: niche 要求宿主包管声明 wall/wall_side/along_start`);
  const niche = box.niche;
  if (niche.wall !== box.wall || niche.wall_side !== box.wall_side) {
    throw new Error(`包管 ${box.id}: niche 墙/墙侧必须与宿主包管一致`);
  }
  if (niche.layers !== 1 && niche.layers !== 2) throw new Error(`包管 ${box.id}: niche layers 只能为 1 或 2`);
  if ((niche.layers === 2) !== (niche.shelf_thickness !== undefined)) {
    throw new Error(`包管 ${box.id}: niche layers=2 必须声明 shelf_thickness，单层不得声明`);
  }
  const shelfThickness = niche.shelf_thickness ?? 0;
  if (niche.height <= shelfThickness + EPS) throw new Error(`包管 ${box.id}: niche height 必须大于 shelf_thickness`);
  if (niche.bottom < NICHE_BOTTOM_MIN - EPS) throw new Error(`包管 ${box.id}: niche 底标高必须 ≥${NICHE_BOTTOM_MIN.toFixed(2)}m（壁龛底下限）`);
  const wallIndex = wallMap(walls);
  const wall = wallIndex.get(niche.wall);
  if (!wall) throw new Error(`包管 ${box.id}: niche 宿主墙 "${niche.wall}" 不存在`);
  const originPoint = resolveWallPoint(wallIndex, niche.wall, niche.wall_side, 0, `包管 ${box.id}:niche 墙段起点`);
  const origin = { x: originPoint.x, z: originPoint.z };
  const tangent = tangentAt(wall, 0, `包管 ${box.id}:niche`);
  // 闭包里赋值，TS 的控制流收窄不跟进，所以用对象持有状态而不是 let 变量。
  const state: { midpoint: ShowerColdHotMidpoint | null; doorLineAlong: number | null } = { midpoint: null, doorLineAlong: null };
  const resolveEdge = (side: 'north' | 'south', ref: PipeBoxNicheEdgeRef): number => {
    const label = `包管 ${box.id}:niche ${side} 边`;
    if (ref.edge === 'south') {
      if (ref.host !== box.id) throw new Error(`${label}: edge=south 的宿主必须是包管自身`);
      return boxGeometry.alongEnd + ref.offset;
    }
    if (ref.edge === 'cold_hot_midpoint' || ref.edge === 'rail_center') {
      const resolved = resolveShowerColdHotMidpoint(ref.host, plumbing, walls);
      if (resolved.wallId !== niche.wall || resolved.wallSide !== niche.wall_side) {
        throw new Error(`${label}: 冷热水口中点与 niche 不在同一墙面`);
      }
      if (state.midpoint && Math.abs(state.midpoint.along - resolved.along) > EPS) {
        throw new Error(`${label}: 两条边取到了不同的冷热水口中点（${state.midpoint.along.toFixed(4)} / ${resolved.along.toFixed(4)}）`);
      }
      state.midpoint = resolved;
      if (ref.edge === 'cold_hot_midpoint') return resolved.along + ref.offset;
      // 杆中心 = 水口中点 + 接口声明的 rail_offset；偏移量由接口校验负责，这里只读。
      return resolved.along + showerRailOffset(ref.host, plumbing) + ref.offset;
    }
    const door = doors.find((candidate) => candidate.id === ref.host);
    if (!door) throw new Error(`${label}: 宿主三联动门 "${ref.host}" 不存在或未随解算上下文传入`);
    if (door.room !== box.room) {
      throw new Error(`${label}: 宿主门 "${ref.host}" 在房间 ${door.room}，不在包管所在房间 ${box.room}`);
    }
    const along = doorLineAlongOnWall(multiPanelSlidingDoorGeometry(door, walls), origin, tangent, label);
    state.doorLineAlong = along;
    return along + ref.offset;
  };
  const alongNorth = resolveEdge('north', niche.along.north);
  const alongSouth = resolveEdge('south', niche.along.south);
  const width = alongSouth - alongNorth;
  if (width <= EPS) throw new Error(`包管 ${box.id}: niche 净宽必须 > 0`);
  // 壁龛是砌体柱内的空腔（不是盒外凸出体）：南北/上下必须严格落在柱体内，
  // 否则空腔会开出柱面或柱顶/柱底。柱范围 = column_width ?? width。
  if (alongNorth <= boxGeometry.alongStart + EPS || alongSouth >= boxGeometry.alongEnd - EPS) {
    throw new Error(`包管 ${box.id}: niche 沿墙范围 [${alongNorth.toFixed(4)}, ${alongSouth.toFixed(4)}] 必须严格落在砌体柱 [${boxGeometry.alongStart.toFixed(4)}, ${boxGeometry.alongEnd.toFixed(4)}] 内`);
  }
  const top = niche.bottom + niche.height;
  if (niche.bottom <= box.bottom + EPS || top >= box.top - EPS) {
    throw new Error(`包管 ${box.id}: niche 底/顶 ${niche.bottom.toFixed(3)}–${top.toFixed(3)}m 必须严格落在砌体柱 ${box.bottom.toFixed(3)}–${box.top.toFixed(3)}m 内`);
  }
  const layerHeight = (niche.height - shelfThickness) / niche.layers;
  const centerAlong = (alongNorth + alongSouth) / 2;
  const front = resolveWallPoint(wallIndex, niche.wall, niche.wall_side, centerAlong, `包管 ${box.id}:niche 墙脸中心`);
  const depth = box.depth;
  const center = { x: front.x + front.normal.x * depth / 2, z: front.z + front.normal.z * depth / 2 };
  const backCenter = { x: front.x, z: front.z };
  const openingCenter = { x: front.x + front.normal.x * depth, z: front.z + front.normal.z * depth };
  return {
    id: `${box.id}:niche`,
    hostId: box.id,
    wallId: niche.wall,
    wallSide: niche.wall_side,
    alongNorth,
    alongSouth,
    width,
    depth,
    bottom: niche.bottom,
    top,
    height: niche.height,
    layers: niche.layers,
    shelfThickness: niche.layers === 2 ? shelfThickness : null,
    layerHeights: Array.from({ length: niche.layers }, () => layerHeight),
    midpointAlong: state.midpoint?.along ?? null,
    doorLineAlong: state.doorLineAlong,
    center,
    frontCenter: backCenter,
    backCenter,
    openingCenter,
    wallOrigin: origin,
    tangent,
    normal: front.normal,
    rotationY: rotationForTangent(tangent),
    aabb: rectAabb(center, tangent, front.normal, width, depth),
    openingAabb: rectAabb(openingCenter, tangent, front.normal, width, 0),
  };
}

function showerRailOffset(hostId: string, plumbing: readonly { id: string; interface?: ShowerInterface }[]): number {
  const host = plumbing.find((point) => point.id === hostId);
  const offset = host?.interface?.rail_offset;
  if (offset === undefined || !Number.isFinite(offset)) throw new Error(`花洒 ${hostId}: 缺 interface.rail_offset，无法解算升降杆中心`);
  return offset;
}

/** 开关以冷热水口中点居中；升降杆中心 = 中点 + rail_offset。这里展开沿墙包络数（手持停侧要结合墙向，见 spatial verifier）。 */
export function showerInterfaceEnvelope(midpointAlong: number, value: ShowerInterface): ShowerInterfaceEnvelope {
  for (const name of ['valve_max_width', 'valve_top_max', 'rail_max_width'] as const) {
    const number = value[name];
    if (!Number.isFinite(number) || number <= 0) throw new Error(`花洒接口 ${name} 必须是 > 0 的有限数`);
  }
  if (!Number.isFinite(value.rail_offset)) throw new Error('花洒接口 rail_offset 必须是有限数');
  const hasPlatformWidth = value.platform_width !== undefined;
  const hasPlatformHeight = value.platform_height !== undefined;
  if (hasPlatformWidth !== hasPlatformHeight) throw new Error('花洒接口 platform_width/platform_height 必须成对声明或同时省略');
  if (hasPlatformWidth && (!Number.isFinite(value.platform_width) || value.platform_width! <= 0)) {
    throw new Error('花洒接口 platform_width 必须是 > 0 的有限数');
  }
  if (hasPlatformHeight && (!Number.isFinite(value.platform_height) || value.platform_height! <= 0)) {
    throw new Error('花洒接口 platform_height 必须是 > 0 的有限数');
  }
  const railCenter = midpointAlong + value.rail_offset;
  const platformNorthAlong = hasPlatformWidth ? midpointAlong - value.platform_width! / 2 : null;
  const platformSouthAlong = hasPlatformWidth ? midpointAlong + value.platform_width! / 2 : null;
  const norths = [midpointAlong - value.valve_max_width / 2, railCenter - value.rail_max_width / 2, ...(platformNorthAlong === null ? [] : [platformNorthAlong])];
  const souths = [midpointAlong + value.valve_max_width / 2, railCenter + value.rail_max_width / 2, ...(platformSouthAlong === null ? [] : [platformSouthAlong])];
  return {
    centerAlong: midpointAlong,
    valveCenterAlong: midpointAlong,
    valveNorthAlong: midpointAlong - value.valve_max_width / 2,
    valveSouthAlong: midpointAlong + value.valve_max_width / 2,
    railCenterAlong: railCenter,
    railNorthAlong: railCenter - value.rail_max_width / 2,
    railSouthAlong: railCenter + value.rail_max_width / 2,
    platformNorthAlong,
    platformSouthAlong,
    fixtureNorthAlong: Math.min(...norths),
    fixtureSouthAlong: Math.max(...souths),
  };
}
