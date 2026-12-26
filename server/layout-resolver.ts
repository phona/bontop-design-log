import type {
  Vertex,
  WallDef,
  RoomDef,
  VertexLayoutYaml,
  ResolvedLayout,
  ResolvedRoom,
  ResolvedWall,
  ResolvedWallSegment,
  CurtainPoint,
} from '../shared/types.js';
import { tangentArc } from '../shared/arc.js';
import { roundedPolygonArea } from '../shared/polygon-area.js';
import { assertFaceDatumOnAxis, wallFaces } from '../shared/wall-faces.js';
import { assertDoorLeafSize } from '../shared/door-swing.js';

interface VMap {
  id: string;
  x: number;
  z: number;
  radius?: number;
}

function indexVertices(vertices: Vertex[]): Map<string, VMap> {
  const map = new Map<string, VMap>();
  for (const v of vertices) {
    if (map.has(v.id)) {
      throw new Error(`Duplicate vertex id: ${v.id}`);
    }
    if (!Number.isFinite(v.x) || !Number.isFinite(v.z)) {
      throw new Error(`Vertex ${v.id} has non-finite coordinates`);
    }
    if (v.radius !== undefined && v.radius < 0) {
      throw new Error(`Vertex ${v.id} has negative radius`);
    }
    map.set(v.id, { id: v.id, x: v.x, z: v.z, radius: v.radius });
  }
  return map;
}

/** Validate the identity/edge invariants before resolving any derived geometry. */
function validateLayoutIdentityAndEdges(raw: VertexLayoutYaml, vmap: Map<string, VMap>): void {
  const ids = new Map<string, string>();
  const register = (id: string, kind: string): void => {
    const previous = ids.get(id);
    if (previous) throw new Error(`Duplicate layout id: ${id} (${previous} and ${kind})`);
    ids.set(id, kind);
  };
  const point = (id: string, kind: string): VMap => {
    const value = vmap.get(id);
    if (!value) throw new Error(`${kind} references unknown vertex: ${id}`);
    return value;
  };
  const edge = (from: string, to: string, kind: string): void => {
    const a = point(from, kind);
    const b = point(to, kind);
    if (Math.hypot(a.x - b.x, a.z - b.z) < 1e-9) {
      throw new Error(`${kind} has zero-length edge: ${from} → ${to}`);
    }
  };
  for (const room of raw.rooms) {
    register(room.id, 'room');
    if (room.boundary.length < 3) throw new Error(`Room ${room.id} boundary has < 3 vertices`);
    for (let i = 0; i < room.boundary.length; i += 1) {
      edge(room.boundary[i], room.boundary[(i + 1) % room.boundary.length], `Room ${room.id}`);
    }
  }
  if (raw.platform) {
    register(raw.platform.id, 'platform');
    if (raw.platform.boundary.length < 3) throw new Error(`Platform ${raw.platform.id} boundary has < 3 vertices`);
    for (let i = 0; i < raw.platform.boundary.length; i += 1) {
      edge(raw.platform.boundary[i], raw.platform.boundary[(i + 1) % raw.platform.boundary.length], `Platform ${raw.platform.id}`);
    }
  }
  for (const extra of raw.platforms ?? []) {
    register(extra.id, 'platform');
    if (extra.boundary.length < 3) throw new Error(`Platform ${extra.id} boundary has < 3 vertices`);
    for (let i = 0; i < extra.boundary.length; i += 1) {
      edge(extra.boundary[i], extra.boundary[(i + 1) % extra.boundary.length], `Platform ${extra.id}`);
    }
  }
  for (const wall of raw.walls) {
    register(wall.id, 'wall');
    edge(wall.from, wall.to, `Wall ${wall.id}`);
    for (const opening of wall.openings ?? []) {
      register(opening.id, `opening on wall ${wall.id}`);
    }
  }
}

type Pt = { x: number; z: number };

function polygonArea(pts: Pt[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    area += pts[i].x * pts[j].z - pts[j].x * pts[i].z;
  }
  return area / 2;
}

function ensureCCW<T extends Pt>(pts: T[]): T[] {
  if (polygonArea(pts) < 0) {
    return [...pts].reverse();
  }
  return pts;
}

function cross(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

function segmentsIntersect(
  p1: Pt, p2: Pt, p3: Pt, p4: Pt
): boolean {
  const d1 = cross(p4.x - p3.x, p4.z - p3.z, p1.x - p3.x, p1.z - p3.z);
  const d2 = cross(p4.x - p3.x, p4.z - p3.z, p2.x - p3.x, p2.z - p3.z);
  const d3 = cross(p2.x - p1.x, p2.z - p1.z, p3.x - p1.x, p3.z - p1.z);
  const d4 = cross(p2.x - p1.x, p2.z - p1.z, p4.x - p1.x, p4.z - p1.z);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function hasSelfIntersection(pts: Pt[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) {
        return true;
      }
    }
  }
  return false;
}

function bbox(pts: Pt[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return {
    minX: Math.min(...pts.map(p => p.x)),
    maxX: Math.max(...pts.map(p => p.x)),
    minZ: Math.min(...pts.map(p => p.z)),
    maxZ: Math.max(...pts.map(p => p.z)),
  };
}

function isAxisAlignedRectangle(pts: Pt[]): boolean {
  if (pts.length !== 4) return false;
  const xs = [...new Set(pts.map(p => p.x))];
  const zs = [...new Set(pts.map(p => p.z))];
  return xs.length === 2 && zs.length === 2;
}

function resolveRoom(
  def: RoomDef | { id: string; name: string; boundary: string[]; height: number; type?: string; semantic_only?: boolean },
  vmap: Map<string, VMap>,
  openEdges: ResolvedLayout['openEdges']
): ResolvedRoom {
  const pts: CurtainPoint[] = [];
  for (const vid of def.boundary) {
    const v = vmap.get(vid);
    if (!v) throw new Error(`Unknown vertex: ${vid} in room ${def.id}`);
    if (v.radius) {
      const prev = vmap.get(def.boundary[(def.boundary.indexOf(vid) - 1 + def.boundary.length) % def.boundary.length]);
      const next = vmap.get(def.boundary[(def.boundary.indexOf(vid) + 1) % def.boundary.length]);
      // 弧心统一走 shared/arc.ts 的 tangentArc（原 tangentPoints 本地副本，2026-11-07
      // issue #98 第三阶段 S2 删除）。解不出（夹角退化/切点超出邻边）时不给 cx/cz——
      // 房间轮廓退化成尖角，与该顶点墙弧的 fail-closed 抛错同向（那边先红）。
      const cornerArc = prev && next ? tangentArc(v, prev, next, v.radius) : null;
      pts.push({ x: v.x, z: v.z, radius: v.radius, ...(cornerArc ? { cx: cornerArc.center.x, cz: cornerArc.center.z } : {}) });
    } else {
      pts.push({ x: v.x, z: v.z });
    }
  }

  if (pts.length < 3) {
    throw new Error(`Room ${def.id} boundary has < 3 vertices`);
  }

  const ccw = ensureCCW(pts);
  if (ccw !== pts) {
    console.warn(`Room ${def.id} boundary was CW, auto-reversed to CCW`);
  }

  if (hasSelfIntersection(ccw)) {
    throw new Error(`Self-intersecting boundary in room ${def.id}`);
  }

  const b = bbox(ccw);
  const width = b.maxX - b.minX;
  const depth = b.maxZ - b.minZ;
  // 面积必须扣圆角：尖角鞋带公式把 r=1.0 的圆角按外接矩形算，每角多算
  // r²(1−π/4) = 0.2146㎡（2026-11-16 量价算法审计 D1：主卧 v_sw、主卫
  // v_bath_nw、平台 v_vrv_n 三处；地面总量多算 0.4292㎡，约 ¥72.29）。
  // 与 floor_region 同源：shared/polygon-area.ts 的 roundedPolygonArea。
  // 弧心解不出的圆角点（tangentArc 返回 null）退化成尖角——与上面 pts 构造
  // 时「解不出不给 cx/cz、轮廓退化成尖角」同向，且该情形墙弧侧先 fail-closed。
  const areaPoints = ccw.map((p) =>
    p.radius !== undefined && (p.cx === undefined || p.cz === undefined)
      ? { ...p, radius: undefined, cx: undefined, cz: undefined }
      : p,
  );
  const area = roundedPolygonArea(areaPoints);
  const isRect = isAxisAlignedRectangle(ccw) && !ccw.some(p => p.radius);

  const rawType = (def as RoomDef).type ?? 'public';
  if (rawType !== 'public' && rawType !== 'private' && rawType !== 'service') {
    throw new Error(`Room ${def.id} has invalid type: ${rawType}`);
  }

  return {
    id: def.id,
    name: def.name,
    x: (b.minX + b.maxX) / 2,
    z: (b.minZ + b.maxZ) / 2,
    width,
    depth,
    height: def.height,
    type: rawType,
    ...(def.semantic_only === true ? { semantic_only: true } : {}),
    points: isRect ? undefined : ccw,
    area,
    boundary_count: def.boundary.length,
  };
}

function normalize(v: Pt): Pt {
  const len = Math.hypot(v.x, v.z);
  return len > 0 ? { x: v.x / len, z: v.z / len } : { x: 0, z: 0 };
}

function arcSegments(
  center: Pt, r: number,
  startAngle: number, endAngle: number, n: number,
  owner: string,
): ResolvedWallSegment[] {
  const segs: ResolvedWallSegment[] = [];
  for (let i = 0; i < n; i++) {
    const a1 = startAngle + (endAngle - startAngle) * (i / n);
    const a2 = startAngle + (endAngle - startAngle) * ((i + 1) / n);
    const start = { x: center.x + r * Math.cos(a1), z: center.z + r * Math.sin(a1) };
    const end = { x: center.x + r * Math.cos(a2), z: center.z + r * Math.sin(a2) };
    segs.push({ x1: start.x, z1: start.z, x2: end.x, z2: end.z, kind: 'arc', arcOwner: owner, radius: r, cx: center.x, cz: center.z, arcStart: start, arcEnd: end });
  }
  return segs;
}

function resolveWall(
  def: WallDef,
  vmap: Map<string, VMap>,
  allWalls: WallDef[]
): ResolvedWall {
  const from = vmap.get(def.from);
  const to = vmap.get(def.to);
  if (!from) throw new Error(`Wall ${def.id} references unknown vertex: ${def.from}`);
  if (!to) throw new Error(`Wall ${def.id} references unknown vertex: ${def.to}`);

  let x1 = from.x, z1 = from.z, x2 = to.x, z2 = to.z;
  let segments: ResolvedWallSegment[] | undefined;
  let arcCenterX: number | undefined;
  let arcCenterZ: number | undefined;

  // If 'from' has radius, trim 'from' end to tangent + prepend arc
  // If 'to' has radius, trim 'to' end to tangent (arc owned by the next wall whose 'from' is 'to')
  if (from.radius) {
    // Find the wall that ends at 'from' (the previous wall in the corner)
    const prevWall = allWalls.find(w => w.to === def.from);
    if (prevWall) {
      const prevFrom = vmap.get(prevWall.from)!;
      // Skip arc if prev and current walls are collinear (dot ≈ ±1, same line)
      const dPrev = normalize({ x: prevFrom.x - from.x, z: prevFrom.z - from.z });
      const dCurr = normalize({ x: to.x - from.x, z: to.z - from.z });
      const dot = dPrev.x * dCurr.x + dPrev.z * dCurr.z;
      if (Math.abs(dot) > 0.99) {
        segments = [{ x1, z1, x2, z2, kind: 'line' }];
      } else {
        // 切点/弧心统一走 shared/arc.ts 的 tangentArc（原 tangentPoints 本地副本，
        // 2026-11-07 issue #98 第三阶段 S2 删除）：切点沿两邻边各退 r/tan(θ/2)，
        // 弧心在内角平分线上距角点 r/sin(θ/2)（方向 = 两邻边单位向量之和，与绕向无关）。
        const cornerArc = tangentArc(from, prevFrom, to, from.radius);
        // fail-closed：半径声明解不出切点（夹角退化 / 切点超出邻边）时必须红——
        // 静默回落直线会让墙段刺出弧外，与弧段成两套几何。
        if (!cornerArc) {
          throw new Error(`Wall ${def.id}: 顶点 ${def.from} 声明 radius=${from.radius} 但解不出切点（夹角退化或切点超出邻边）`);
        }
        const { start: t1, end: t2, center } = cornerArc;
        arcCenterX = center.x; arcCenterZ = center.z;
        x1 = t1.x; z1 = t1.z;
        const startAngle = Math.atan2(t1.z - center.z, t1.x - center.x);
        let endAngle = Math.atan2(t2.z - center.z, t2.x - center.x);
        // 圆角弧必定取短弧（≤180°）；atan2 的 ±π 跳变会让 endAngle-startAngle
        // 变成 -270° 之类的长弧，导致墙面/飘窗向房间内部鼓出（如 w_bath_north）。
        let delta = endAngle - startAngle;
        while (delta <= -Math.PI) delta += Math.PI * 2;
        while (delta > Math.PI) delta -= Math.PI * 2;
        endAngle = startAngle + delta;
        const arc = arcSegments(center, from.radius, startAngle, endAngle, 16, def.id);
        segments = [...arc, { x1: t2.x, z1: t2.z, x2: to.x, z2: to.z, kind: 'line' }];
      }
    } else {
      segments = [{ x1, z1, x2, z2, kind: 'line' }];
    }
  } else if (to.radius) {
    // Trim 'to' to tangent point (arc owned by the next wall whose 'from' is 'to')
    const nextWall = allWalls.find(w => w.from === def.to);
    if (nextWall) {
      const nextTo = vmap.get(nextWall.to)!;
      // 切点/弧心统一走 shared/arc.ts 的 tangentArc（原 tangentPoints 本地副本，
      // 2026-11-07 issue #98 第三阶段 S2 删除）。解不出（夹角退化/切点超出邻边）时
      // 保持整面墙不修剪——弧归下一面墙，修墙线是它的责任，这里硬剪才会剪坏几何。
      const cornerArc = tangentArc(to, from, nextTo, to.radius);
      // Only trim if tangent is on the wall segment (within dot range + on the line)
      if (cornerArc) {
        const t1 = cornerArc.start;
        const dx = t1.x - x1, dz = t1.z - z1;
        const origDx = x2 - x1, origDz = z2 - z1;
        const lenSq = origDx * origDx + origDz * origDz;
        if (lenSq > 0.001) {
          const dot = (dx * origDx + dz * origDz) / lenSq;
          const perpDist = Math.abs(dx * origDz - dz * origDx) / Math.sqrt(lenSq);
          // dot 用 epsilon 容差：tangent 点恰好在墙端点上时浮点误差会产生 ±5e-16 的偏移
          if (dot >= -1e-6 && dot <= 1 + 1e-6 && perpDist < 0.01) {
            x2 = t1.x; z2 = t1.z;
          }
        }
      }
    }
    segments = [{ x1, z1, x2, z2, kind: 'line' }];
  } else {
    segments = [{ x1, z1, x2, z2, kind: 'line' }];
  }

  // 厚度与线别校验（2026-11-29 阶段 1，解析层 fail-closed）：thickness 除 suppressed 墙外
  // 必填（缺失/非有限数/≤ 0 抛错，不许代码兜底 0.12）；line_datum 必须在 LineDatum 枚举内，
  // face:* 只允许用在轴线对齐的墙段上且 datum 方向与墙轴一致。单一实现 shared/wall-faces.ts。
  // wallFaces 返回的 centerOffset 不在这里折叠进坐标——阶段 1 全 centerline 恒为 0，
  // 墙盒几何消费方（渲染/碰撞/bounds）按 wallFaces(wall) 自行取用。
  wallFaces(def);
  assertFaceDatumOnAxis(def, { x1, z1, x2, z2 });
  // 逐段复制宿主墙厚度/线别（ResolvedWallSegment 声明，消费方拿段即可解面，不必回查墙对象）。
  const segmentFaces = {
    ...(def.thickness !== undefined ? { thickness: def.thickness } : {}),
    ...(def.line_datum !== undefined ? { line_datum: def.line_datum } : {}),
  };
  segments = segments.map((segment) => ({ ...segment, ...segmentFaces }));

  return { id: def.id, x1, z1, x2, z2, height: def.height,
    ...(def.thickness !== undefined ? { thickness: def.thickness } : {}),
    segments,
    ...(from.radius ? { fromX: from.x, fromZ: from.z, fromRadius: from.radius, arcCenterX, arcCenterZ } : {}),
    ...(def.structure ? { structure: def.structure, structure_status: def.structure_status } : {}),
    ...(def.demolish ? { demolish: true } : {}),
    // 面层配方透传（issue #98 第三阶段 S4 下沉）：墙脸贴砖/涂装带随墙对象走
    ...(def.finish ? { finish: def.finish } : {}),
    ...(def.line_datum ? { line_datum: def.line_datum } : {}),
    // suppress 改判（issue #98 第三阶段 S3）：墙属性原样透传，消费方经 shared/suppression.ts
    ...(def.suppressed ? { suppressed: def.suppressed } : {}) };
}

function resolveOpening(
  op: { id: string; type: string; wall: string; anchor: string; offset: number; width: number; height: number; sill?: number; room?: string; swing?: 'inward' | 'outward'; hinge?: 'start' | 'end'; door_clearance?: boolean; pocket_frame?: 'single' | 'multi'; frame_depth?: number; frame_mount_side?: 'north' | 'south' | 'east' | 'west'; conceal_header?: boolean; door_leaf_width?: number; door_leaf_height?: number; door_style?: 'folding_37' | 'thermal_break_glass' | 'n576_grooved_warm_ivory' | 'alloy_frosted_glass'; door_fold_small_ratio?: number; door_open_deg?: number },
  wall: ResolvedWall,
  vmap: Map<string, VMap>
): NonNullable<ResolvedWall['openings']>[number] {
  const anchor = vmap.get(op.anchor);
  if (!anchor) throw new Error(`Opening ${op.id} references unknown vertex: ${op.anchor}`);

  // Wall direction: from anchor toward the other end
  const isAnchorFrom = (Math.abs(anchor.x - wall.x1) < 0.01 && Math.abs(anchor.z - wall.z1) < 0.01);
  const otherEnd = isAnchorFrom
    ? { x: wall.x2, z: wall.z2 }
    : { x: wall.x1, z: wall.z1 };
  const dx = otherEnd.x - anchor.x;
  const dz = otherEnd.z - anchor.z;
  const wallLen = Math.hypot(dx, dz);
  if (wallLen < 0.001) throw new Error(`Wall ${op.wall} has zero length`);

  // Opening center = anchor + offset * direction
  const ux = dx / wallLen;
  const uz = dz / wallLen;
  const cx = anchor.x + ux * op.offset;
  const cz = anchor.z + uz * op.offset;

  // Validate offset bounds
  if (op.offset - op.width / 2 < -0.01 || op.offset + op.width / 2 > wallLen + 0.01) {
    throw new Error(`Opening ${op.id} exceeds wall ${op.wall} (offset=${op.offset}, width=${op.width}, wallLen=${wallLen.toFixed(2)})`);
  }
  // 成品门字段 fail-closed（shared/door-swing.ts）：装不进毛坯洞口的门、NaN / 0 / 负数、写在非 door 类型上的
  // door_leaf_* 在解析层拒绝，不留给渲染层画出一块负宽的回填。
  assertDoorLeafSize(op);

  return {
    id: op.id,
    type: op.type,
    x: cx,
    z: cz,
    width: op.width,
    height: op.height,
    sill: op.sill,
    room: op.room,
    swing: op.swing,
    hinge: op.hinge,
    door_clearance: op.door_clearance,
    pocket_frame: op.pocket_frame,
    frame_depth: op.frame_depth,
    frame_mount_side: op.frame_mount_side,
    conceal_header: op.conceal_header,
    door_leaf_width: op.door_leaf_width,
    door_leaf_height: op.door_leaf_height,
    door_style: op.door_style,
    door_fold_small_ratio: op.door_fold_small_ratio,
    door_open_deg: op.door_open_deg,
  };
}

export function resolveLayout(raw: VertexLayoutYaml): ResolvedLayout {
  const vmap = indexVertices(raw.vertices);
  validateLayoutIdentityAndEdges(raw, vmap);
  const openEdges: ResolvedLayout['openEdges'] = [];

  // Resolve rooms
  const rooms: ResolvedRoom[] = raw.rooms.map(r => resolveRoom(r, vmap, openEdges));

  // Resolve platform
  const platform = raw.platform ? resolveRoom(raw.platform, vmap, openEdges) : undefined;

  // Resolve 其余独立室外构件（platforms: 列表，如北平台）——与 platform: 同款
  // resolveRoom，圆角顶点走 tangentArc；只供渲染画地面，不进 rooms。
  const platforms = (raw.platforms ?? []).map((p) => resolveRoom(p, vmap, openEdges));

  // Resolve walls
  const walls: ResolvedWall[] = raw.walls.map(w => resolveWall(w, vmap, raw.walls));
  for (const wall of walls) {
    const def = raw.walls.find(candidate => candidate.id === wall.id)!;
    wall.bayRooms = raw.rooms
      .filter(room => room.boundary.some((from, index) => {
        const to = room.boundary[(index + 1) % room.boundary.length];
        return (from === def.from && to === def.to) || (from === def.to && to === def.from);
      }))
      .map(room => room.id);
  }

  // Resolve openings
  for (let i = 0; i < walls.length; i++) {
    const wdef = raw.walls[i];
    if (wdef.openings) {
      walls[i].openings = wdef.openings.map(op => resolveOpening(op, walls[i], vmap));
    }
  }

  // Auto-derive open edges: for each room boundary edge, check if a wall covers it
  for (let ri = 0; ri < raw.rooms.length; ri++) {
    const rdef = raw.rooms[ri];
    const boundary = rdef.boundary;
    for (let bi = 0; bi < boundary.length; bi++) {
      const fromId = boundary[bi];
      const toId = boundary[(bi + 1) % boundary.length];
      const hasWall = raw.walls.some(w =>
        (w.from === fromId && w.to === toId) || (w.from === toId && w.to === fromId)
      );
      if (!hasWall) {
        openEdges.push({ room: rdef.id, from: fromId, to: toId });
      }
    }
  }
  // Also check platform
  if (raw.platform) {
    const boundary = raw.platform.boundary;
    for (let bi = 0; bi < boundary.length; bi++) {
      const fromId = boundary[bi];
      const toId = boundary[(bi + 1) % boundary.length];
      const hasWall = raw.walls.some(w =>
        (w.from === fromId && w.to === toId) || (w.from === toId && w.to === fromId)
      );
      if (!hasWall) {
        openEdges.push({ room: raw.platform.id, from: fromId, to: toId });
      }
    }
  }
  // 其余独立室外构件同款：边界无墙覆盖的边记 openEdge（不影响渲染，只作核查口径）。
  for (const extra of raw.platforms ?? []) {
    const boundary = extra.boundary;
    for (let bi = 0; bi < boundary.length; bi++) {
      const fromId = boundary[bi];
      const toId = boundary[(bi + 1) % boundary.length];
      const hasWall = raw.walls.some(w =>
        (w.from === fromId && w.to === toId) || (w.from === toId && w.to === fromId)
      );
      if (!hasWall) {
        openEdges.push({ room: extra.id, from: fromId, to: toId });
      }
    }
  }

  return { rooms, platform, platforms, walls, vertices: raw.vertices, openEdges };
}
