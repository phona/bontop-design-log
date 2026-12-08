import type { SceneElement, WallSide } from '../types.js';
import { faceDistance, wallSegmentAxis, type LineDatum } from '../wall-faces.js';
import { resolvePointPlacement } from '../point-placement.js';
import { overlapArea } from '../polygon-area.js';

export type MultiPanelSlidingDoorElement = Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }>;

export interface MultiPanelSlidingDoorWall {
  id?: string;
  x1?: number;
  z1?: number;
  x2?: number;
  z2?: number;
  thickness?: number;
  line_datum?: LineDatum;
  suppressed?: unknown;
  rooms?: readonly string[];
  segments?: ReadonlyArray<{ x1: number; z1: number; x2: number; z2: number }>;
}

export interface PlanPoint { x: number; z: number }
export interface PlanAabb { minX: number; maxX: number; minZ: number; maxZ: number }

export interface MultiPanelSlidingDoorRoom {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  points?: ReadonlyArray<{ x: number; z: number }>;
}

export interface MultiPanelSlidingDoorPanel {
  index: number;
  from: number;
  to: number;
  center: PlanPoint;
  normalOffset: number;
  aabb: PlanAabb;
}

export interface MultiPanelSlidingDoorGeometry {
  start: PlanPoint;
  end: PlanPoint;
  length: number;
  angle: number;
  ux: number;
  uz: number;
  /** 指向 frame_side 的单位法线。 */
  normal: PlanPoint;
  panels: MultiPanelSlidingDoorPanel[];
  panelWidth: number;
  /** 开态叠收栈体（闭态也保留潜在包络，供 bounds/穿透预演共用）。 */
  stack: PlanAabb & { from: number; to: number; normalDepth: number };
  frameBand: {
    aabb: PlanAabb;
    /** 湿区侧内缘；门框全部位于 normal 指向的干区侧。 */
    wetEdge: { start: PlanPoint; end: PlanPoint };
    dryEdge: { start: PlanPoint; end: PlanPoint };
  };
  track: { start: PlanPoint; end: PlanPoint; center: PlanPoint; length: number; depth: number };
}

export interface MultiPanelSlidingDoorCollisionSegment {
  role: 'closed_barrier' | 'stack' | 'stack_post';
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  thickness: number;
}

export interface WetFloorStepGeometry {
  /** 完整湿区矩形（不含干区侧斜面）。 */
  wetRect: PlanAabb;
  northEdge: { start: PlanPoint; end: PlanPoint };
  /** 沿门线法向的实体截面；顶面平，干区侧仅声明宽度的小斜面。 */
  section: {
    northBottom: PlanPoint;
    northTop: PlanPoint;
    doorTop: PlanPoint;
    dryBottom: PlanPoint;
  };
  bottomY: number;
  topY: number;
  height: number;
  bevelWidth: number;
}

export interface MultiPanelSlidingDoorVerticalGeometry {
  leafBottom: number;
  leafTop: number;
  trackCenter: number;
  postBottom: number;
  postTop: number;
}

export interface MultiPanelSlidingDoorAssembly {
  /** 固定顺序：门二维几何 → 台阶 → 门竖向几何。 */
  plan: MultiPanelSlidingDoorGeometry;
  step?: WetFloorStepGeometry;
  vertical: MultiPanelSlidingDoorVerticalGeometry;
}

const SIDE_VECTORS: Record<WallSide, PlanPoint> = {
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
};
const EPS = 1e-6;
/** 叠收时相邻门扇的法向净缝（米）：2mm，避免玻璃/框体相碰。 */
const STACK_GAP = 0.002;

function wallArray(walls: ReadonlyMap<string, MultiPanelSlidingDoorWall> | Iterable<MultiPanelSlidingDoorWall>): MultiPanelSlidingDoorWall[] {
  if (walls instanceof Map) return [...walls].map(([id, wall]) => ({ ...wall, id }));
  const iterator = (walls as Iterable<MultiPanelSlidingDoorWall>)[Symbol.iterator];
  if (typeof iterator !== 'function') throw new Error('多联动推拉门：墙索引必须是 Iterable');
  return [...(walls as Iterable<MultiPanelSlidingDoorWall>)].map((wall) => {
    if (!wall.id) throw new Error('多联动推拉门：墙声明缺 id');
    return { ...wall };
  });
}

function segmentsOf(wall: MultiPanelSlidingDoorWall) {
  if (wall.segments?.length) return wall.segments;
  if (wall.x1 === undefined || wall.z1 === undefined || wall.x2 === undefined || wall.z2 === undefined) {
    throw new Error(`多联动推拉门：墙 "${wall.id}" 既无 segments 也无主线端点`);
  }
  return [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
}

function intersectDoorLineWithWallFace(
  origin: PlanPoint,
  direction: PlanPoint,
  wall: MultiPanelSlidingDoorWall,
  side: WallSide,
  label: string,
): { point: PlanPoint; alongLine: number } {
  if (wall.suppressed !== undefined && wall.suppressed !== null && wall.suppressed !== false) {
    throw new Error(`多联动推拉门：${label} 宿主墙 "${wall.id}" 已被 suppress，不能在围护对象上锚定门框`);
  }
  const authoredNormal = SIDE_VECTORS[side];
  for (const segment of segmentsOf(wall)) {
    const dx = segment.x2 - segment.x1;
    const dz = segment.z2 - segment.z1;
    const length = Math.hypot(dx, dz);
    if (length < EPS) continue;
    const ux = dx / length;
    const uz = dz / length;
    if (Math.abs(ux * authoredNormal.x + uz * authoredNormal.z) > EPS) {
      throw new Error(`多联动推拉门：${label} 墙 "${wall.id}" 的 ${side} 面与墙段不垂直（墙脸声明非法）`);
    }
    const axis = wallSegmentAxis(segment);
    if (axis === null) throw new Error(`多联动推拉门：${label} 墙 "${wall.id}" 不是轴线对齐段，门线无法无推断求交`);
    const distance = faceDistance(wall, side, axis);
    const q = { x: segment.x1 + authoredNormal.x * distance, z: segment.z1 + authoredNormal.z * distance };
    const denominator = direction.x * uz - direction.z * ux;
    if (Math.abs(denominator) < EPS) continue;
    const qpx = q.x - origin.x;
    const qpz = q.z - origin.z;
    const t = (qpx * uz - qpz * ux) / denominator;
    const s = (qpx * direction.z - qpz * direction.x) / denominator;
    if (s < -EPS || s > length + EPS) continue;
    return { point: { x: origin.x + direction.x * t, z: origin.z + direction.z * t }, alongLine: t };
  }
  throw new Error(`多联动推拉门：门线与${label}墙 "${wall.id}" 的 ${side} 完成面没有有效交点（断引用/越界/不垂直）`);
}

function aabbOfRect(center: PlanPoint, ux: number, uz: number, width: number, normal: PlanPoint, depth: number): PlanAabb {
  const corners = [-1, 1].flatMap((alongSign) => [-1, 1].map((normalSign) => ({
    x: center.x + ux * alongSign * width / 2 + normal.x * normalSign * depth / 2,
    z: center.z + uz * alongSign * width / 2 + normal.z * normalSign * depth / 2,
  })));
  return {
    minX: Math.min(...corners.map((point) => point.x)),
    maxX: Math.max(...corners.map((point) => point.x)),
    minZ: Math.min(...corners.map((point) => point.z)),
    maxZ: Math.max(...corners.map((point) => point.z)),
  };
}

function unionAabbs(boxes: PlanAabb[]): PlanAabb {
  return {
    minX: Math.min(...boxes.map((box) => box.minX)),
    maxX: Math.max(...boxes.map((box) => box.maxX)),
    minZ: Math.min(...boxes.map((box) => box.minZ)),
    maxZ: Math.max(...boxes.map((box) => box.maxZ)),
  };
}

/**
 * 多联动吊轨推拉门的唯一几何解算：3D、碰撞、穿透、DXF、平面图与边界盒共用。
 *
 * 类型语义固定为清玻璃、轨道固定到结构板或梁；声明只写墙脸锚点、扇数、门高、
 * 开态、叠收端、框带所在干区侧、框带深度与门扇厚。缺锚点/越界/框带过窄均抛错，
 * 不钳位、不补默认坐标。
 */
export function multiPanelSlidingDoorGeometry(
  element: MultiPanelSlidingDoorElement,
  walls: ReadonlyMap<string, MultiPanelSlidingDoorWall> | Iterable<MultiPanelSlidingDoorWall>,
): MultiPanelSlidingDoorGeometry {
  const wallList = wallArray(walls);
  const byId = new Map<string, MultiPanelSlidingDoorWall>();
  const wallSegments = new Map<string, ReadonlyArray<{ x1: number; z1: number; x2: number; z2: number }>>();
  for (const wall of wallList) {
    if (!wall.id) throw new Error('多联动推拉门：墙声明缺 id');
    byId.set(wall.id, wall);
    wallSegments.set(wall.id, segmentsOf(wall));
  }
  const anchorWall = byId.get(element.line_anchor.wall);
  if (!anchorWall) throw new Error(`多联动推拉门 ${element.id}: line_anchor 宿主墙 "${element.line_anchor.wall}" 不存在`);
  const located = resolvePointPlacement({
    id: element.id,
    wall: element.line_anchor.wall,
    wall_side: element.line_anchor.wall_side,
    along: element.line_anchor.along,
  }, wallSegments, { ...anchorWall, segments: wallSegments.get(element.line_anchor.wall)! });
  if (!located.placement || located.placement.kind !== 'wall') {
    throw new Error(`多联动推拉门 ${element.id}: line_anchor 无法解算：${located.diagnostic ?? '未知错误'}`);
  }
  const anchor = located.placement;
  const direction = anchor.normal;
  const startWall = byId.get(element.start_wall.wall);
  const endWall = byId.get(element.end_wall.wall);
  if (!startWall) throw new Error(`多联动推拉门 ${element.id}: start_wall 宿主墙 "${element.start_wall.wall}" 不存在`);
  if (!endWall) throw new Error(`多联动推拉门 ${element.id}: end_wall 宿主墙 "${element.end_wall.wall}" 不存在`);
  if (startWall.id === endWall.id) throw new Error(`多联动推拉门 ${element.id}: start_wall 与 end_wall 不得是同一道墙`);
  const startHit = intersectDoorLineWithWallFace(anchor.datum, direction, startWall, element.start_wall.wall_side, 'start_wall');
  const endHit = intersectDoorLineWithWallFace(anchor.datum, direction, endWall, element.end_wall.wall_side, 'end_wall');
  const start = startHit.point;
  const end = endHit.point;
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  if (length < EPS) throw new Error(`多联动推拉门 ${element.id}: 两面墙脸交点为同一点，门线净宽必须 > 0`);
  const ux = (end.x - start.x) / length;
  const uz = (end.z - start.z) / length;
  const anchorDx = anchor.x - start.x;
  const anchorDz = anchor.z - start.z;
  const anchorAlong = anchorDx * ux + anchorDz * uz;
  const anchorDistance = Math.abs(anchorDx * -uz + anchorDz * ux);
  if (anchorAlong < -EPS || anchorAlong > length + EPS || anchorDistance > EPS) {
    throw new Error(`多联动推拉门 ${element.id}: line_anchor 不在 start_wall/end_wall 之间的门线上（越界，拒绝钳位）`);
  }
  const left = { x: -uz, z: ux };
  const right = { x: uz, z: -ux };
  const frameVector = SIDE_VECTORS[element.frame_side];
  const frameDotLeft = frameVector.x * left.x + frameVector.z * left.z;
  const frameDotRight = frameVector.x * right.x + frameVector.z * right.z;
  let normal: PlanPoint;
  if (frameDotLeft > 1 - EPS) normal = left;
  else if (frameDotRight > 1 - EPS) normal = right;
  else throw new Error(`多联动推拉门 ${element.id}: frame_side=${element.frame_side} 必须垂直并指向门线的一侧`);
  const stackVector = SIDE_VECTORS[element.stack_side];
  const stackDot = stackVector.x * ux + stackVector.z * uz;
  let stackFrom: number;
  let stackTo: number;
  if (stackDot > 1 - EPS) {
    stackFrom = length - length / element.panels;
    stackTo = length;
  } else if (stackDot < -1 + EPS) {
    stackFrom = 0;
    stackTo = length / element.panels;
  } else {
    throw new Error(`多联动推拉门 ${element.id}: stack_side=${element.stack_side} 必须与门线共轴并指向叠收端`);
  }
  const panelWidth = length / element.panels;
  const stackStep = element.leaf_thickness + STACK_GAP;
  const stackNormalDepth = element.panels * element.leaf_thickness + (element.panels - 1) * STACK_GAP;
  if (stackNormalDepth > element.frame_depth + EPS) {
    throw new Error(`多联动推拉门 ${element.id}: 开态叠收栈体法向厚 ${stackNormalDepth.toFixed(3)}m 超过 frame_depth=${element.frame_depth.toFixed(3)}m（框带过窄，拒绝钳位）`);
  }
  const currentPanels: MultiPanelSlidingDoorPanel[] = [];
  for (let index = 0; index < element.panels; index++) {
    const from = element.open === false ? index * panelWidth : stackFrom;
    const to = element.open === false ? (index + 1) * panelWidth : stackTo;
    const normalOffset = element.open === false ? 0 : index * stackStep + element.leaf_thickness / 2;
    const center = {
      x: start.x + ux * (from + to) / 2 + normal.x * normalOffset,
      z: start.z + uz * (from + to) / 2 + normal.z * normalOffset,
    };
    currentPanels.push({
      index,
      from,
      to,
      center,
      normalOffset,
      aabb: aabbOfRect(center, ux, uz, panelWidth, normal, element.leaf_thickness),
    });
  }
  const frameCorners = [start, end, { x: end.x + normal.x * element.frame_depth, z: end.z + normal.z * element.frame_depth }, { x: start.x + normal.x * element.frame_depth, z: start.z + normal.z * element.frame_depth }];
  const frameAabb: PlanAabb = {
    minX: Math.min(...frameCorners.map((point) => point.x)),
    maxX: Math.max(...frameCorners.map((point) => point.x)),
    minZ: Math.min(...frameCorners.map((point) => point.z)),
    maxZ: Math.max(...frameCorners.map((point) => point.z)),
  };
  const potentialStackPanels = Array.from({ length: element.panels }, (_, index) => {
    const normalOffset = index * stackStep + element.leaf_thickness / 2;
    const center = {
      x: start.x + ux * (stackFrom + stackTo) / 2 + normal.x * normalOffset,
      z: start.z + uz * (stackFrom + stackTo) / 2 + normal.z * normalOffset,
    };
    return aabbOfRect(center, ux, uz, panelWidth, normal, element.leaf_thickness);
  });
  const stackAabb = unionAabbs(potentialStackPanels);
  const trackStart = { x: start.x + normal.x * element.frame_depth / 2, z: start.z + normal.z * element.frame_depth / 2 };
  const trackEnd = { x: end.x + normal.x * element.frame_depth / 2, z: end.z + normal.z * element.frame_depth / 2 };
  return {
    start,
    end,
    length,
    angle: Math.atan2(uz, ux),
    ux,
    uz,
    normal,
    panels: currentPanels,
    panelWidth,
    stack: { ...stackAabb, from: stackFrom, to: stackTo, normalDepth: stackNormalDepth },
    frameBand: {
      aabb: frameAabb,
      wetEdge: { start, end },
      dryEdge: {
        start: { x: start.x + normal.x * element.frame_depth, z: start.z + normal.z * element.frame_depth },
        end: { x: end.x + normal.x * element.frame_depth, z: end.z + normal.z * element.frame_depth },
      },
    },
    track: {
      start: trackStart,
      end: trackEnd,
      center: { x: (trackStart.x + trackEnd.x) / 2, z: (trackStart.z + trackEnd.z) / 2 },
      length,
      depth: element.frame_depth,
    },
  };
}

function roomPolygon(room: MultiPanelSlidingDoorRoom): PlanPoint[] {
  if (room.points && room.points.length >= 3) return room.points.map(({ x, z }) => ({ x, z }));
  const halfW = room.width / 2;
  const halfD = room.depth / 2;
  return [
    { x: room.x - halfW, z: room.z - halfD },
    { x: room.x + halfW, z: room.z - halfD },
    { x: room.x + halfW, z: room.z + halfD },
    { x: room.x - halfW, z: room.z + halfD },
  ];
}

function pointOnSegment(point: PlanPoint, a: PlanPoint, b: PlanPoint, tolerance = EPS): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq <= EPS * EPS) return Math.hypot(point.x - a.x, point.z - a.z) <= tolerance;
  const t = ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq;
  if (t < -tolerance || t > 1 + tolerance) return false;
  return Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz)) <= tolerance;
}

function pointOnPolygonBoundary(point: PlanPoint, polygon: PlanPoint[]): boolean {
  return polygon.some((a, index) => pointOnSegment(point, a, polygon[(index + 1) % polygon.length]));
}

function pointInRoom(point: PlanPoint, polygon: PlanPoint[]): boolean {
  if (pointOnPolygonBoundary(point, polygon)) return true;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.z > point.z) !== (b.z > point.z)
      && point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function finiteElevation(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`多联动推拉门：${label} 必须是有限数`);
  return value;
}

/**
 * 多联动推拉门组件解算：plan → step → vertical，任何一步失败即拒绝。
 * dryFloorY 由调用方显式传入（生产路径唯一来源 SceneBuilder.FLOOR_Y），这里不猜地面标高。
 */
export function resolveMultiPanelSlidingDoorAssembly(
  element: MultiPanelSlidingDoorElement,
  walls: ReadonlyMap<string, MultiPanelSlidingDoorWall> | Iterable<MultiPanelSlidingDoorWall>,
  rooms: readonly MultiPanelSlidingDoorRoom[],
  dryFloorY: number,
): MultiPanelSlidingDoorAssembly {
  finiteElevation(dryFloorY, 'dryFloorY');
  if (!Array.isArray(rooms)) throw new Error('多联动推拉门：缺 rooms 上下文，无法校验湿区边界');
  if (!Number.isFinite(element.leaf_bottom_gap) || element.leaf_bottom_gap < 0) {
    throw new Error(`多联动推拉门 ${element.id}: leaf_bottom_gap 必须是 ≥ 0 的有限数`);
  }
  const plan = multiPanelSlidingDoorGeometry(element, walls);
  const room = rooms.find((candidate) => candidate.id === element.room);
  if (!room) throw new Error(`多联动推拉门 ${element.id}: 房间 "${element.room}" 不存在，无法校验湿区边界`);
  const wetNormal = { x: -plan.normal.x, z: -plan.normal.z };
  let step: WetFloorStepGeometry | undefined;
  if (element.wet_floor_step) {
    const declaration = element.wet_floor_step;
    const height = finiteElevation(declaration.height, 'wet_floor_step.height');
    const bevelWidth = finiteElevation(declaration.bevel_width, 'wet_floor_step.bevel_width');
    if (height <= 0) throw new Error(`多联动推拉门 ${element.id}: wet_floor_step.height 必须 > 0`);
    if (bevelWidth <= 0) throw new Error(`多联动推拉门 ${element.id}: wet_floor_step.bevel_width 必须 > 0`);
    if (bevelWidth > element.frame_depth + EPS) {
      throw new Error(`多联动推拉门 ${element.id}: wet_floor_step.bevel_width ${bevelWidth} 超过 frame_depth=${element.frame_depth}`);
    }
    const wallList = wallArray(walls);
    const northWall = wallList.find((wall) => wall.id === declaration.north_wall);
    if (!northWall) throw new Error(`多联动推拉门 ${element.id}: wet_floor_step.north_wall "${declaration.north_wall}" 不存在`);
    if (northWall.suppressed !== undefined && northWall.suppressed !== null && northWall.suppressed !== false) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区北墙 "${northWall.id}" 已被 suppress`);
    }
    if (northWall.rooms && !northWall.rooms.includes(element.room)) {
      throw new Error(`多联动推拉门 ${element.id}: 北墙 "${northWall.id}" 不属于房间 "${element.room}"`);
    }
    const polygon = roomPolygon(room);
    const boundarySegment = segmentsOf(northWall).find((segment) => {
      const midpoint = { x: (segment.x1 + segment.x2) / 2, z: (segment.z1 + segment.z2) / 2 };
      return pointOnPolygonBoundary(midpoint, polygon);
    });
    if (!boundarySegment) {
      throw new Error(`多联动推拉门 ${element.id}: 北墙 "${northWall.id}" 不是房间 "${element.room}" 的边界`);
    }
    const axis = wallSegmentAxis(boundarySegment);
    if (axis === null || Math.abs(plan.uz) > EPS) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区北墙必须与门线平行且轴对齐`);
    }
    const wallNormal = SIDE_VECTORS[declaration.north_wall_side];
    if (wallNormal.x * wetNormal.x + wallNormal.z * wetNormal.z > -1 + EPS) {
      throw new Error(`多联动推拉门 ${element.id}: wet_floor_step.north_wall_side=${declaration.north_wall_side} 不朝湿区`);
    }
    const distance = faceDistance(northWall, declaration.north_wall_side, axis);
    const q = {
      x: boundarySegment.x1 + wallNormal.x * distance,
      z: boundarySegment.z1 + wallNormal.z * distance,
    };
    const alongX = Math.min(boundarySegment.x1, boundarySegment.x2) - EPS;
    const maxX = Math.max(boundarySegment.x1, boundarySegment.x2) + EPS;
    if (plan.start.x < alongX || plan.end.x > maxX) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区宽度超出北墙 "${northWall.id}" 的完成面范围`);
    }
    const northEdge = {
      start: { x: plan.start.x, z: q.z },
      end: { x: plan.end.x, z: q.z },
    };
    const wetRect: PlanAabb = {
      minX: Math.min(northEdge.start.x, northEdge.end.x, plan.start.x, plan.end.x),
      maxX: Math.max(northEdge.start.x, northEdge.end.x, plan.start.x, plan.end.x),
      minZ: Math.min(northEdge.start.z, northEdge.end.z, plan.start.z, plan.end.z),
      maxZ: Math.max(northEdge.start.z, northEdge.end.z, plan.start.z, plan.end.z),
    };
    const wetCorners = [
      northEdge.start, northEdge.end,
      { x: plan.start.x, z: plan.start.z },
      { x: plan.end.x, z: plan.end.z },
    ];
    if (wetCorners.some((point) => !pointInRoom(point, polygon))) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区矩形越出房间 "${element.room}" 边界`);
    }
    const wetArea = (wetRect.maxX - wetRect.minX) * (wetRect.maxZ - wetRect.minZ);
    const overlap = overlapArea([northEdge.start, northEdge.end, { x: plan.end.x, z: plan.end.z }, { x: plan.start.x, z: plan.start.z }], polygon);
    if (!overlap.exact || Math.abs(overlap.area - wetArea) > 1e-8) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区矩形未完整落在房间 "${element.room}" 边界内`);
    }
    if ((q.z - plan.start.z) * wetNormal.z <= EPS) {
      throw new Error(`多联动推拉门 ${element.id}: 湿区北墙不在门线的湿区侧`);
    }
    const bottomY = dryFloorY;
    const topY = dryFloorY + height;
    step = {
      wetRect,
      northEdge,
      section: {
        northBottom: { x: northEdge.start.x, z: northEdge.start.z },
        northTop: { x: northEdge.start.x, z: northEdge.start.z },
        doorTop: { x: plan.start.x, z: plan.start.z },
        dryBottom: { x: plan.start.x + plan.normal.x * bevelWidth, z: plan.start.z + plan.normal.z * bevelWidth },
      },
      bottomY,
      topY,
      height,
      bevelWidth,
    };
  }
  const leafBottom = dryFloorY + (step?.height ?? 0) + element.leaf_bottom_gap;
  const leafTop = leafBottom + element.height;
  return {
    plan,
    ...(step ? { step } : {}),
    vertical: {
      leafBottom,
      leafTop,
      trackCenter: leafTop + 0.03,
      postBottom: dryFloorY,
      postTop: leafTop,
    },
  };
}

/** 碰撞代理与共享几何同源：闭态整线屏障；开态只留叠收栈体与叠收端立柱，轨道不参与。 */
export function multiPanelSlidingDoorCollisionSegments(
  geometry: MultiPanelSlidingDoorGeometry,
  open: boolean,
  leafThickness: number,
): MultiPanelSlidingDoorCollisionSegment[] {
  if (open === false) {
    return [{ role: 'closed_barrier', x1: geometry.start.x, z1: geometry.start.z, x2: geometry.end.x, z2: geometry.end.z, thickness: leafThickness }];
  }
  const stackCenterNormal = geometry.stack.normalDepth / 2;
  const stackCenter = {
    x: geometry.start.x + geometry.ux * (geometry.stack.from + geometry.stack.to) / 2 + geometry.normal.x * stackCenterNormal,
    z: geometry.start.z + geometry.uz * (geometry.stack.from + geometry.stack.to) / 2 + geometry.normal.z * stackCenterNormal,
  };
  const postAlong = geometry.stack.to >= geometry.length - EPS ? geometry.length : 0;
  const postBase = { x: geometry.start.x + geometry.ux * postAlong, z: geometry.start.z + geometry.uz * postAlong };
  const postEnd = { x: postBase.x + geometry.normal.x * geometry.track.depth, z: postBase.z + geometry.normal.z * geometry.track.depth };
  return [
    {
      role: 'stack',
      x1: stackCenter.x - geometry.ux * geometry.panelWidth / 2,
      z1: stackCenter.z - geometry.uz * geometry.panelWidth / 2,
      x2: stackCenter.x + geometry.ux * geometry.panelWidth / 2,
      z2: stackCenter.z + geometry.uz * geometry.panelWidth / 2,
      thickness: geometry.stack.normalDepth,
    },
    { role: 'stack_post', x1: postBase.x, z1: postBase.z, x2: postEnd.x, z2: postEnd.z, thickness: leafThickness },
  ];
}
