import type { SceneElement, ShowerInterface, WallSide } from '../types.js';
import {
  pointPlacementIndex,
  resolvePointPlacementInWalls,
  type PointPlacementInput,
  type PointPlacementWall,
  type PointWall,
} from '../point-placement.js';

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
  midpointAlong: number;
  center: PlanPoint;
  frontCenter: PlanPoint;
  wallOrigin: PlanPoint;
  tangent: PlanPoint;
  normal: PlanPoint;
  rotationY: number;
  aabb: PlanAabb;
}

export interface ShowerInterfaceEnvelope {
  centerAlong: number;
  valveCenterAlong: number;
  valveNorthAlong: number;
  valveSouthAlong: number;
  railCenterAlong: number;
  railNorthAlong: number;
  railSouthAlong: number;
}

const EPS = 1e-6;
export const NICHE_BOX_MAX_WIDTH = 0.25;
export const NICHE_BOTTOM_MIN = 1.36;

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
  const wallIndex = wallMap(walls);
  const wall = wallIndex.get(box.wall);
  if (!wall) throw new Error(`包管 ${box.id}: 宿主墙 "${box.wall}" 不存在`);
  const alongEnd = box.along_start + box.width;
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
    width: box.width,
    depth: box.depth,
    bottom: box.bottom,
    top: box.top,
    center,
    frontCenter: { x: front.x, z: front.z },
    tangent,
    normal: front.normal,
    rotationY: rotationForTangent(tangent),
    aabb: rectAabb(center, tangent, front.normal, box.width, box.depth),
  };
}

/**
 * 包管壁龛唯一几何解算：北边贴包管南面，南边取冷热水口中点加声明偏移，净宽由两者沿位差派生。
 * L>0.25、关系漂移、墙/墙侧不一致或标高越界全部抛错；不钳位、不缩小壁龛。
 */
export function pipeBoxNicheGeometry(
  box: PipeBoxElement,
  plumbing: readonly ShowerNichePlumbingPoint[],
  walls: ReadonlyMap<string, PointWall> | readonly PointWall[],
): PipeBoxNicheGeometry {
  if (!box.niche) throw new Error(`包管 ${box.id}: 未声明 niche，无法解算壁龛`);
  const boxGeometry = pipeBoxWallGeometry(box, walls);
  if (!boxGeometry) throw new Error(`包管 ${box.id}: niche 要求宿主包管声明 wall/wall_side/along_start`);
  const niche = box.niche;
  if (niche.wall !== box.wall || niche.wall_side !== box.wall_side) {
    throw new Error(`包管 ${box.id}: niche 墙/墙侧必须与宿主包管一致`);
  }
  if (niche.along.north.host !== box.id || niche.along.north.edge !== 'south') {
    throw new Error(`包管 ${box.id}: niche 北边必须贴包管自身南面（host=自身/edge=south）`);
  }
  if (niche.along.south.edge !== 'cold_hot_midpoint') {
    throw new Error(`包管 ${box.id}: niche 南边必须取冷热水口中点加声明偏移`);
  }
  if (box.width > NICHE_BOX_MAX_WIDTH + EPS) {
    throw new Error(`包管 ${box.id}: L=${box.width.toFixed(3)}m > 0.25m，停止壁龛施工并回报重算`);
  }
  if (niche.layers !== 1 && niche.layers !== 2) throw new Error(`包管 ${box.id}: niche layers 只能为 1 或 2`);
  if (niche.bottom < NICHE_BOTTOM_MIN - EPS) throw new Error(`包管 ${box.id}: niche 底标高必须 ≥${NICHE_BOTTOM_MIN.toFixed(2)}m（F3 固定下限）`);
  const midpoint = resolveShowerColdHotMidpoint(niche.along.south.host, plumbing, walls);
  if (midpoint.wallId !== niche.wall || midpoint.wallSide !== niche.wall_side) {
    throw new Error(`包管 ${box.id}: 冷热水口中点与 niche 不在同一墙面`);
  }
  const alongNorth = boxGeometry.alongEnd + niche.along.north.offset;
  const alongSouth = midpoint.along + niche.along.south.offset;
  const width = alongSouth - alongNorth;
  if (width <= EPS) throw new Error(`包管 ${box.id}: niche 净宽必须 > 0`);
  const top = niche.bottom + niche.height;
  if (niche.bottom < box.bottom - EPS || top > box.top + EPS) {
    throw new Error(`包管 ${box.id}: niche 底/顶必须落在包管盒 ${box.bottom.toFixed(3)}–${box.top.toFixed(3)}m 内`);
  }
  const wallIndex = wallMap(walls);
  const wall = wallIndex.get(niche.wall)!;
  const centerAlong = (alongNorth + alongSouth) / 2;
  const front = resolveWallPoint(wallIndex, niche.wall, niche.wall_side, centerAlong, `包管 ${box.id}:niche 墙脸中心`);
  const origin = resolveWallPoint(wallIndex, niche.wall, niche.wall_side, 0, `包管 ${box.id}:niche 墙段起点`);
  const tangent = tangentAt(wall, centerAlong, `包管 ${box.id}:niche`);
  const depth = box.depth;
  const center = { x: front.x + front.normal.x * depth / 2, z: front.z + front.normal.z * depth / 2 };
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
    midpointAlong: midpoint.along,
    center,
    frontCenter: { x: front.x, z: front.z },
    wallOrigin: { x: origin.x, z: origin.z },
    tangent,
    normal: front.normal,
    rotationY: rotationForTangent(tangent),
    aabb: rectAabb(center, tangent, front.normal, width, depth),
  };
}

/** 开关与升降杆共用冷热水口中点；这里只展开三个机器包络数。 */
export function showerInterfaceEnvelope(midpointAlong: number, value: ShowerInterface): ShowerInterfaceEnvelope {
  for (const [name, number] of Object.entries(value)) {
    if (!Number.isFinite(number) || number <= 0) throw new Error(`花洒接口 ${name} 必须是 > 0 的有限数`);
  }
  return {
    centerAlong: midpointAlong,
    valveCenterAlong: midpointAlong,
    valveNorthAlong: midpointAlong - value.valve_max_width / 2,
    valveSouthAlong: midpointAlong + value.valve_max_width / 2,
    railCenterAlong: midpointAlong,
    railNorthAlong: midpointAlong - value.rail_max_width / 2,
    railSouthAlong: midpointAlong + value.rail_max_width / 2,
  };
}
