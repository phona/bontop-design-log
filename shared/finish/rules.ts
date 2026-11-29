/**
 * 面层范围核查规则层：面层声明之间是否互相压、是否重复、是否挂错了房间。
 *
 * 与防穿模层的分工：penetration 查「两块实体占同一块空间」，本层查
 * 「两片面层声明圈同一块面」。前者是几何碰撞，后者是**计量口径冲突**——
 * 冲突不产生任何几何错误，只会让面积数字重复或遗漏。
 *
 * 实现约束：
 * - 只读已声明数据（overlay + resolved layout + ceiling config），不猜任何几何。
 * - 「同侧」判定用 room：同一面墙两侧各属一个房间，两侧都刷漆是合法的
 *   （双面涂漆），只有**同房间同侧**重复才是真重复。
 * - 房间归属用 boundary **多边形**，不用 x/z/width/depth 包围盒——本户型有
 *   两对房间包围盒相交而多边形不重叠（主卧×西北次卧、客餐厅×入户花园），
 *   用包围盒判归属会误判。
 * - `height` 字段的语义是**顶面标高**，不是「高度」：
 *   shared/paint-scope.ts `const top = region.height ?? wall.height ?? 2.8`；
 *   SceneBuilder wall_region 分支 `PlaneGeometry(span, element.height - bottom)`、
 *   `position.y = bottom + (element.height - bottom) / 2`。字段名有歧义但两侧一致，
 *   本层按同一口径取 top = height（曾按 bottom+height 算错，把竖向区间整体上移）。
 *
 * F08/F09 的分工：F08 查「声明在场景里有没有实体」，F09 查「实体有没有贴在它该贴的几何上」。
 * 两条都要——只查前者，弧墙上用弦中点定位的整块悬空砖面会一声不响地过去。
 */

import { wallFaceOffset } from '../wall-segments.js';
import { faceDistance, wallSegmentAxis, type LineDatum, type WallAxis, type WallFaceInput } from '../wall-faces.js';
import type { WallSide } from '../types.js';

export interface FinishWallSpan {
  id: string;
  wall: string;
  room: string;
  along: [number, number];
  bottom: number;
  top: number;
  /** 面层种类：漆 / 砖。 */
  finish: 'paint' | 'tile';
  type: string;
}

export interface FinishSillClaim {
  id: string;
  element: string;
  room: string;
  /** 该声明圈定的面。 */
  faces: string[];
  finish: 'paint' | 'tile';
  type: string;
}

export interface FinishRoomPolygon {
  id: string;
  points: Array<{ x: number; z: number }>;
}

/**
 * F09 用：一块面层网格的附着锚点（= buildScene 写进 userData 的东西）。
 * 采集方 `shared/finish/scene.ts` 与判据方本文件共用这一份契约，避免两边各写一套字段名。
 *
 * 2026-11-07 issue #98 第三阶段 S4：面层配方下沉为对象属性后，`type` 是**网格语义标签**
 * （wall_region / paint_region / sill_region / paint_sill_region 四类锚不变），
 * 新增 `roomId`——涂漆面的完成面外偏移由 wallFaceOffset(墙, 房间) 解算，判据要按房间取。
 */
export interface FinishMeshAnchor {
  /** userData.type：wall_region / paint_region / sill_region / paint_sill_region（网格语义标签）。 */
  type: string;
  /** userData.kind（sill_region）：sill-front / sill-top / sill-underside。 */
  kind?: string;
  /** userData.face（paint_sill_region）：underside / front / start_end / end_end。 */
  face?: string;
  /** userData.wallId：墙类锚。 */
  wallId?: string;
  /** userData.elementId：bay_sill 构件 id，sill 类锚。 */
  elementId?: string;
  /** userData.roomId：涂漆面归属房间（F09 按它取完成面偏移）。 */
  roomId?: string;
}

/**
 * F09 的判定单位：一块面层网格 = 锚点 + objectId + 世界包围盒中心。
 * 采集方 `shared/finish/scene.ts` 与判据方本文件共用这一份契约。
 * 之所以是清单而不是 `Map<objectId, ...>`：objectId 不保证唯一
 * （`computePaintSillScope` 的 start_end 与 end_end 都产 `${id}:${i}`），
 * 按 id 收敛会静默漏掉一块网格不判。
 */
export interface FinishSceneMesh extends FinishMeshAnchor {
  objectId: string;
  /** 世界包围盒中心（x/z）。 */
  centre: { x: number; z: number };
}

export interface FinishWallGeometry {
  id: string;
  /** 墙的折线（含弧段细分），用于把 along 换成世界坐标。 */
  polyline: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  length: number;
  suppressed?: boolean;
  /** 墙厚（米，WallDef.thickness 透传）：F09 的涂漆面容差按它解算（shared/wall-faces.ts）。 */
  thickness?: number;
  /** 墙线基准（WallDef.line_datum 透传）：F09 的涂漆面容差按它解算完成面偏移。 */
  line_datum?: LineDatum;
}

export interface FinishCeilingZone {
  id: string;
  room: string;
  type: string;
  /** [x1, z1, x2, z2] 世界矩形。 */
  area?: [number, number, number, number];
}

export interface FinishRoomRect {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** 墙上的门洞/窗洞（resolved layout 的 openings，已换算成沿墙区间）。 */
export interface FinishOpening {
  id: string;
  wall: string;
  kind: 'door' | 'window';
  /** 沿墙区间（米，自墙起点算）。 */
  from: number;
  to: number;
  bottom: number;
  top: number;
}

export interface FinishScopeInput {
  walls: FinishWallSpan[];
  sills: FinishSillClaim[];
  rooms: FinishRoomPolygon[];
  wallGeometry: Record<string, FinishWallGeometry>;
  /** 吊顶 zone（config/model/envelope/ceiling.yaml）。 */
  ceilings?: FinishCeilingZone[];
  /** 房间外接矩形（resolved layout），用于校验铝扣板 zone 是否越界。 */
  roomRects?: FinishRoomRect[];
  /** 墙上的门洞/窗洞。 */
  openings?: FinishOpening[];
  /** F08 用：buildScene 实际产出的 objectId 集合。面层声明必须在这里找到自己，否则飘空。 */
  sceneMeshIds?: Set<string>;
  /** F08 用：有 ceiling 网格的房间（objectId = ceiling:<room>）。 */
  sceneCeilingRooms?: Set<string>;
  /** F09 用：buildScene 产出的每块面层网格（世界包围盒中心 + userData 锚点）。逐块判据。 */
  sceneMeshes?: FinishSceneMesh[];
  /** F09 用：bay_sill 构件的 footprint 多边形（key = 构件 id），sill 类网格的锚。 */
  sceneBayOutlines?: Map<string, Array<{ x: number; z: number }>>;
  /** 有 paint_ceiling_region 声明的房间（顶面已登记）。 */
  ceilingPaintRooms?: Set<string>;
  tolerance?: number;
  source?: string;
}

export interface FinishIssue {
  level: 'error' | 'warning' | 'info';
  code: string;
  entity: string;
  message: string;
  evidence: Record<string, unknown>;
}

const EPS = 1e-6;

function pointAt(polyline: FinishWallGeometry['polyline'], distance: number): { x: number; z: number } | null {
  let remaining = distance;
  for (const segment of polyline) {
    const length = Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1);
    if (length <= EPS) continue;
    if (remaining <= length + EPS) {
      const t = Math.min(1, Math.max(0, remaining / length));
      return { x: segment.x1 + (segment.x2 - segment.x1) * t, z: segment.z1 + (segment.z2 - segment.z1) * t };
    }
    remaining -= length;
  }
  return null;
}

function distancePointToSegment(p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= EPS) return Math.hypot(p.x - a.x, p.z - a.z);
  let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
}

function distanceToPolygonBoundary(p: { x: number; z: number }, polygon: FinishRoomPolygon['points']): number {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    best = Math.min(best, distancePointToSegment(p, polygon[j], polygon[i]));
  }
  return best;
}

/** 点到折线（墙的弧段细分后的各段）的最近距离。 */
function distanceToPolyline(p: { x: number; z: number }, polyline: FinishWallGeometry['polyline']): number {
  let best = Infinity;
  for (const segment of polyline) {
    best = Math.min(best, distancePointToSegment(p, { x: segment.x1, z: segment.z1 }, { x: segment.x2, z: segment.z2 }));
  }
  return best;
}

/**
 * 射线法包含判定。**只用于「中心明显在多边形内部」这一支**：落在边界上的点射线法不稳定
 * （半开半闭的区间比较会让边界点随机报内/外），所以边界点一律走上面的距离支，不依赖它。
 * 见 F09 注释。
 */
function pointInPolygon(p: { x: number; z: number }, polygon: Array<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function overlapLength(a: [number, number], b: [number, number]): number {
  return Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
}

/**
 * F01 面层重叠：同一面墙、同一房间（= 同一侧）、水平与竖向区间都相交。
 * 漆盖砖、砖盖漆都算——谁盖谁不影响「这片面被计了两次」这个事实。
 */
export function checkWallFinishOverlap(input: FinishScopeInput): FinishIssue[] {
  const tol = input.tolerance ?? 0.01;
  const issues: FinishIssue[] = [];
  const byWall = new Map<string, FinishWallSpan[]>();
  for (const span of input.walls) {
    if (!byWall.has(span.wall)) byWall.set(span.wall, []);
    byWall.get(span.wall)!.push(span);
  }
  for (const [wall, spans] of byWall) {
    for (let i = 0; i < spans.length; i++) {
      for (let j = i + 1; j < spans.length; j++) {
        const a = spans[i], b = spans[j];
        // 同房间 = 同一侧；不同房间是双面涂漆，合法
        if (a.room !== b.room) continue;
        const hOver = overlapLength(a.along, b.along);
        const vOver = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
        if (hOver <= tol || vOver <= tol) continue;
        const area = hOver * vOver;
        issues.push({
          level: 'warning',
          code: 'finish.wall_finish_overlap',
          entity: `${a.id} x ${b.id}`,
          message: `墙 ${wall} 房间 ${a.room}：${a.finish} 段 [${a.along[0]},${a.along[1]}]x[${a.bottom},${a.top}] 与 ${b.finish} 段 [${b.along[0]},${b.along[1]}]x[${b.bottom},${b.top}] 水平重叠 ${hOver.toFixed(3)}m、竖向重叠 ${vOver.toFixed(3)}m → 同一面被计两次 ${area.toFixed(3)}㎡`,
          evidence: { wall, room: a.room, horizontalOverlapM: +hOver.toFixed(3), verticalOverlapM: +vOver.toFixed(3), overlapAreaSqm: +area.toFixed(3), declarations: [a.id, b.id], finishes: [a.finish, b.finish] },
        });
      }
    }
  }
  return issues;
}

/**
 * F02 同元素同面重复声明：一个 bay 元素的同一个面被两片面层声明圈定。
 * 漆（paint_sill_region）与砖（sill_region）指向同一 element+face 即双计。
 */
export function checkSillFinishDuplicate(input: FinishScopeInput): FinishIssue[] {
  const issues: FinishIssue[] = [];
  const claims = new Map<string, FinishSillClaim[]>();
  for (const claim of input.sills) {
    for (const face of claim.faces) {
      const key = `${claim.element}::${face}`;
      if (!claims.has(key)) claims.set(key, []);
      claims.get(key)!.push(claim);
    }
  }
  for (const [key, list] of claims) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.finish === b.finish && a.type === b.type) continue;
        issues.push({
          level: 'warning',
          code: 'finish.sill_finish_duplicate',
          entity: `${a.id} x ${b.id}`,
          message: `飘窗/台 ${a.element} 的 ${key.split('::')[1]} 面同时被 ${a.type}(${a.id}) 与 ${b.type}(${b.id}) 声明 → 该面被计两次`,
          evidence: { element: a.element, face: key.split('::')[1], declarations: [a.id, b.id], types: [a.type, b.type], finishes: [a.finish, b.finish] },
        });
      }
    }
  }
  return issues;
}

/**
 * F03 同侧重复涂漆：同一面墙、同一房间、两段 paint_region 的 along 相交。
 * 与 F01 的区别：F01 抓漆vs砖，本条抓漆vs漆（同侧重复声明纯属计量重复）。
 */
export function checkPaintDuplicateSameSide(input: FinishScopeInput): FinishIssue[] {
  const tol = input.tolerance ?? 0.01;
  const issues: FinishIssue[] = [];
  const byKey = new Map<string, FinishWallSpan[]>();
  for (const span of input.walls) {
    if (span.finish !== 'paint') continue;
    const key = `${span.wall}::${span.room}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(span);
  }
  for (const [key, spans] of byKey) {
    if (spans.length < 2) continue;
    for (let i = 0; i < spans.length; i++) {
      for (let j = i + 1; j < spans.length; j++) {
        const a = spans[i], b = spans[j];
        const hOver = overlapLength(a.along, b.along);
        const vOver = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
        if (hOver <= tol || vOver <= tol) continue;
        issues.push({
          level: 'warning',
          code: 'finish.paint_duplicate_same_side',
          entity: `${a.id} x ${b.id}`,
          message: `墙 ${a.wall} 房间 ${a.room} 同侧两段涂漆声明 along 重叠 ${hOver.toFixed(3)}m（[${a.along[0]},${a.along[1]}] 与 [${b.along[0]},${b.along[1]}]）→ 同侧重复计 ${(hOver * vOver).toFixed(3)}㎡`,
          evidence: { wall: a.wall, room: a.room, overlapM: +hOver.toFixed(3), declarations: [a.id, b.id] },
        });
      }
    }
  }
  return issues;
}

/**
 * F04 声明挂错房间：paint_region 的 along 区间端点不在**声明房间的 boundary 多边形**上。
 * 这正是「漆面悬在过道上」的几何判据——过道区没有 room，漆若挂上去，端点离任何
 * 房间边界都远。用多边形不用包围盒（见文件头说明）。
 */
export function checkPaintOutsideRoom(input: FinishScopeInput): FinishIssue[] {
  const tol = input.tolerance ?? 0.05;
  const issues: FinishIssue[] = [];
  for (const span of input.walls) {
    if (span.finish !== 'paint') continue;
    const geometry = input.wallGeometry[span.wall];
    const room = input.rooms.find((candidate) => candidate.id === span.room);
    if (!geometry || !room) {
      issues.push({
        level: 'error',
        code: 'finish.paint_room_unresolvable',
        entity: span.id,
        message: `涂漆声明 ${span.id} 引用的墙 ${span.wall} 或房间 ${span.room} 无法解析`,
        evidence: { wall: span.wall, room: span.room },
      });
      continue;
    }
    if (geometry.suppressed) {
      issues.push({
        level: 'warning',
        code: 'finish.paint_on_suppressed_wall',
        entity: span.id,
        message: `涂漆声明 ${span.id} 挂在被 suppress 的墙 ${span.wall} 上（该墙不产生实体面）`,
        evidence: { wall: span.wall },
      });
      continue;
    }
    const from = pointAt(geometry.polyline, Math.min(...span.along));
    const to = pointAt(geometry.polyline, Math.max(...span.along));
    if (!from || !to) {
      issues.push({
        level: 'error',
        code: 'finish.paint_span_unresolvable',
        entity: span.id,
        message: `涂漆声明 ${span.id} 的 along [${span.along[0]},${span.along[1]}] 无法在墙 ${span.wall}（长 ${geometry.length.toFixed(3)}m）上定位`,
        evidence: { wall: span.wall, along: span.along, wallLength: +geometry.length.toFixed(3) },
      });
      continue;
    }
    const dFrom = distanceToPolygonBoundary(from, room.points);
    const dTo = distanceToPolygonBoundary(to, room.points);
    if (dFrom > tol || dTo > tol) {
      issues.push({
        level: 'warning',
        code: 'finish.paint_outside_room',
        entity: span.id,
        message: `涂漆声明 ${span.id}（房间 ${span.room}）的 along 端点距该房间 boundary 最远 ${Math.max(dFrom, dTo).toFixed(3)}m——墙面不构成声明房间的边界，漆面可能落在过道或其他房间`,
        evidence: { wall: span.wall, room: span.room, distanceFromM: +dFrom.toFixed(3), distanceToM: +dTo.toFixed(3), from: { x: +from.x.toFixed(3), z: +from.z.toFixed(3) }, to: { x: +to.x.toFixed(3), z: +to.z.toFixed(3) } },
      });
    }
  }
  return issues;
}

/**
 * F06 铝扣板 zone 越界：aluminum_buckle 的矩形没有整块落在声明房间里。
 * `computePaintScope` 用「zone ∩ 房间矩形」扣减顶面漆面积，zone 越界时扣减口径
 * 就会错——多扣（扣到邻居头上）或少扣（房间内有铝扣板却没扣掉）。
 */
export function checkBuckleZoneOutsideRoom(input: FinishScopeInput): FinishIssue[] {
  const issues: FinishIssue[] = [];
  const tol = input.tolerance ?? 0.01;
  for (const zone of (input.ceilings ?? []).filter((z) => z.type === 'aluminum_buckle' && z.area)) {
    const room = (input.roomRects ?? []).find((candidate) => candidate.id === zone.room);
    if (!room) {
      issues.push({
        level: 'error',
        code: 'finish.buckle_zone_room_unknown',
        entity: zone.id,
        message: `铝扣板 zone ${zone.id} 声明的房间 ${zone.room} 不存在`,
        evidence: { room: zone.room },
      });
      continue;
    }
    const [x1, z1, x2, z2] = zone.area!;
    const rx1 = room.x - room.width / 2, rx2 = room.x + room.width / 2;
    const rz1 = room.z - room.depth / 2, rz2 = room.z + room.depth / 2;
    const outside = Math.max(0, rx1 - x1) + Math.max(0, x2 - rx2) + Math.max(0, rz1 - z1) + Math.max(0, z2 - rz2);
    if (outside > tol) {
      issues.push({
        level: 'error',
        code: 'finish.buckle_zone_outside_room',
        entity: zone.id,
        message: `铝扣板 zone ${zone.id} 的矩形 [${x1},${z1},${x2},${z2}] 超出房间 ${zone.room} 边界共 ${outside.toFixed(3)}m——顶面扣减口径会错`,
        evidence: { room: zone.room, zone: [x1, z1, x2, z2], roomRect: [+rx1.toFixed(3), +rz1.toFixed(3), +rx2.toFixed(3), +rz2.toFixed(3)], outsideM: +outside.toFixed(3) },
      });
    }
  }
  return issues;
}

/**
 * F07 面层盖住洞口：声明圈定的沿墙×竖向区间覆盖了门洞或窗洞。
 * 拆成两条独立规则（砖 / 漆），因为二者扣减机制完全不同、级别也不同：
 * `finish.tile_over_opening`（error）与 `finish.paint_over_opening`（info）。
 *
 * 为什么漆和砖不同级别：
 * - **瓷砖 → error**。`shared/paint-scope.ts` 的 `splitRectByGaps` 只服务漆
 *   （`computePaintScope` 与 SceneBuilder 的 paint_region 分支都走它），
 *   `wall_region` 分支是**单张 PlaneGeometry、不拆洞**，瓷砖算量也按 `len × band` 不扣洞。
 *   所以砖声明一旦盖住洞口就是**实打实多算**，且物理上不能贴砖过门洞。
 * - **漆 → info**。跨越洞口正是漆的声明机制：声明整面墙，由 splitRectByGaps 拆成
 *   左条+右条+门楣条，面积与 3D 网眼都实扣。这里只登记「这段声明跨了洞、扣减正在发生」，
 *   供核对，不判错。
 *
 * 真实命中（2026-10-09 上线时）：3 条瓷砖声明盖住门洞共 1.05㎡——
 * `walltile_mbath_south_shower` 0.05×2.10、`walltile_mbath_south_dry` 0.75×0.30、
 * `walltile_kitchen_balc_east` 0.80×0.90（其 reason 原话「门洞 0.80m 占大半」却仍按整段 1.20m 声明）。
 */
export function checkFinishOverOpening(input: FinishScopeInput): FinishIssue[] {
  const issues: FinishIssue[] = [];
  const tol = input.tolerance ?? 0.01;
  for (const span of input.walls) {
    for (const opening of input.openings ?? []) {
      if (opening.wall !== span.wall) continue;
      const hOver = Math.min(opening.to, span.along[1]) - Math.max(opening.from, span.along[0]);
      const vOver = Math.min(opening.top, span.top) - Math.max(opening.bottom, span.bottom);
      if (hOver <= tol || vOver <= tol) continue;
      const area = hOver * vOver;
      const isTile = span.finish === 'tile';
      const where = `墙 ${span.wall} 的 ${opening.kind === 'door' ? '门' : '窗'}洞 ${opening.id} [${opening.from},${opening.to}]×[${opening.bottom},${opening.top}]`;
      const declared = `[${span.along[0]},${span.along[1]}]×[${span.bottom},${span.top}]`;
      const overlap = `重叠 ${hOver.toFixed(3)}×${vOver.toFixed(3)}m = ${area.toFixed(3)}㎡`;
      const shared = { wall: span.wall, opening: opening.id, kind: opening.kind, horizontalOverlapM: +hOver.toFixed(3), verticalOverlapM: +vOver.toFixed(3), overlapAreaSqm: +area.toFixed(3), declared: span.id };
      if (isTile) {
        issues.push({
          level: 'error',
          code: 'finish.tile_over_opening',
          entity: span.id,
          message: `${span.type} ${span.id} 圈定的 ${declared} 盖住${where} → ${overlap}。瓷砖算量不扣洞（splitRectByGaps 只服务漆，wall_region 是单张 PlaneGeometry），这是实打实多算，且物理上不能贴砖过门洞`,
          evidence: { ...shared, finish: 'tile' },
        });
      } else {
        issues.push({
          level: 'info',
          code: 'finish.paint_over_opening',
          entity: span.id,
          message: `${span.type} ${span.id} 的声明区间 ${declared} 跨过${where} → ${overlap}。漆的面积与 3D 网眼由 splitRectByGaps 实扣，此处仅登记供核对`,
          evidence: { ...shared, finish: 'paint' },
        });
      }
    }
  }
  return issues;
}

/**
 * F08 面层声明必须附着在 3D 实体上：每个声明都要在 buildScene 的产出里找到自己。
 *
 * 这一条直接回答「漆面是不是飘在空中」：声明是一回事，**场景里有没有实体是另一回事**。
 * 落空的声明不会报错——computePaintScope 照样按声明算出面积进预算，而 3D 里那块什么都没有。
 * 预算算了钱、现场找不到活儿干。
 *
 * 与既有检查的分工：SceneBuilder 的 report.unsupported 只覆盖「引用不存在/区间越界」这类
 * 硬错误，且只有测试在断言它为空；本规则把「声明 -> 场景实体」的对应关系提升为门禁级，
 * 并覆盖 paint_ceiling_region（它本身不产网格，只能通过房间有无 ceiling 几何判断）。
 */
export function checkDeclarationAttached(input: FinishScopeInput): FinishIssue[] {
  const issues: FinishIssue[] = [];
  const meshIds = input.sceneMeshIds;
  if (!meshIds) return issues;
  for (const span of input.walls) {
    const direct = meshIds.has(span.id);
    const split = [...meshIds].some((id) => id.startsWith(span.id + ':s'));
    if (!direct && !split) {
      issues.push({
        level: 'error',
        code: 'finish.declaration_unattached',
        entity: span.id,
        message: span.type + ' ' + span.id + '（墙 ' + span.wall + '）在 3D 场景里产不出任何网格——声明落空：预算照算面积，现场找不到这活儿',
        evidence: { declaration: span.id, type: span.type, wall: span.wall },
      });
    }
  }
  for (const sill of input.sills) {
    // DEC-2026-10-09-P14：弧墙上 sill_region 也沿折线逐段出网（objectId 加 :sN 后缀）
    const split = [...meshIds].some((id) => id.startsWith(sill.id + ':s'));
    if (!meshIds.has(sill.id) && !split) {
      issues.push({
        level: 'error',
        code: 'finish.declaration_unattached',
        entity: sill.id,
        message: sill.type + ' ' + sill.id + '（构件 ' + sill.element + '）在 3D 场景里产不出任何网格——声明落空：预算照算面积，现场找不到这活儿',
        evidence: { declaration: sill.id, type: sill.type, element: sill.element },
      });
    }
  }
  const ceilingRooms = input.sceneCeilingRooms;
  if (ceilingRooms) {
    for (const roomId of input.ceilingPaintRooms ?? []) {
      if (!ceilingRooms.has(roomId)) {
        issues.push({
          level: 'error',
          code: 'finish.declaration_unattached',
          entity: 'paint_ceiling_' + roomId,
          message: '房间 ' + roomId + ' 声明了顶面漆但场景里没有 ceiling 网格——顶面漆无处附着（飘在 2.80m 高度上，那儿没有顶）',
          evidence: { room: roomId, type: 'paint_ceiling_region' },
        });
      }
    }
  }
  return issues;
}

/**
 * F09 网格必须贴在墙面几何上：逐块判「这块面层网格有没有落在它声明附着的几何上」。
 *
 * 为什么 F08 不够：F08 只查「声明的 id 在不在 buildScene 的产出里」，查不出
 * **网格存在但位置错了**。真实案例：SceneBuilder 用 `mid = 起终点弦中点`定位，
 * 直墙上弦就是墙、成立；弧墙（圆角）上弦不是墙——`mbath_north_waterproof_ledge`
 * 挂在 w_bath_north，弦中点被算到离真实墙面 0.50m 处，整块砖面悬在卫生间中间，
 * 而 F08 一声不响（id 明明在场景里）。面积照算、现场找不到这块砖。
 *
 * 判据按 mesh 的 type/kind 分三类，**逐块独立判**，所以与网格总数无关：
 * wall_region/paint_region 改逐段出网后 objectId 带 `:sN`、块数会变，本条一块一块判，
 * 不受影响（`:sN` 后缀天然被容忍——判据里根本不解析 id，只看 userData 与中心）。
 *
 * 1. `wall_region` / `paint_region` / `sill_region` 的 `sill-front`：
 *    中心到 `wallGeometry[wallId].polyline` 任一段的最近距离 ≤ 容差。
 * 2. `sill_region` 的 `sill-top` / `sill-underside`、以及 `paint_sill_region`：
 *    中心到该 bay footprint 的**边界**距离 ≤ 容差，**或**中心在 footprint 内部。
 * 3. 拿不到 wallId / elementId / 对应几何：报 `finish.mesh_unattached_unknown_anchor`，
 *    不静默跳过（fail-closed）。
 *
 * ## 为什么第 2 类用「到边界距离」而不是射线法 inPoly
 * 前缘面（front）与两端面（start_end/end_end）的中心**本身就落在 footprint 边界上**，
 * 射线法对边界点不稳定（半开区间比较让同一个点随机判成内/外）。此前的一次性探针正是
 * 只用 inPoly，把 16 块几何正确的网格误报成飘空。距离法对边界点是稳定的（距离恒 ≈ 0），
 * 所以边界点全部走距离支；射线法只用来放行「中心明显在 footprint 内部」的网格——
 * 台面（top）与底面（underside）的中心本来就在 depth/2 处，合法地不在边界上。
 * 反过来若只用距离支，每一块 top/underside 都会因距边界 0.55m 被误报。
 * 两支合起来才是「贴着这块 bay 几何」的完整判据。
 *
 * ## 容差为什么不是 config 里的 tolerance
 * `config/finish-lint.yaml` 的 `tolerance: 0.01` 是 F01/F03 的**重叠**容差。面层网格
 * 天生不贴在墙中心线上：涂漆面按完成面外偏移（2026-11-07 S4 起由
 * `shared/wall-segments.ts` 的 `wallFaceOffset(wall, room)` 按 line_datum 解算——
 * centerline 口径 = 半墙厚 0.06 + 8mm = 0.068m），sill-top 在 depth/2 处。用 0.01 会把
 * 每一块漆面都判成飘空。
 *
 * 容差分两类，**都从同一解析器取数，不各写魔法数**：
 * - 涂漆网格（paint_region）：`wallFaceOffset(墙, 房间) + MESH_ATTACH_MARGIN`——
 *   偏移量是多少就放宽多少，与弧墙悬空实测值 0.50m 仍差 4 倍以上；
 * - 其余墙类锚（贴砖 / sill-front，就在中心线上）与 bay 类锚（top/underside 在
 *   footprint 内）：`MESH_ATTACH_TOLERANCE = 0.12`——覆盖 sill-top 的 depth/2（0.55m
 *   走「在 footprint 内」支）与历史一次性探针的同款余量。
 * 这是「已有的一次性探针用的那个 tolerance」，不是本条新造的数字。
 */
const MESH_ATTACH_TOLERANCE = 0.12;
/** 完成面偏移之外的判据余量（米）：偏移是声明量，余量留给浮点与逐段出网的舍入。 */
const MESH_ATTACH_MARGIN = 0.05;

/**
 * 涂漆面网格的宿主墙「房间侧」判定（2026-11-29 阶段 1 按墙解算）。
 *
 * faceDistance 需要 side + axis：side = 房间侧方向——优先房间矩形中心
 * （`input.roomRects`，与 SceneBuilder 涂漆出网的「房间中心相对墙面中点」同一构造）；
 * roomRects 缺席（局部上下文）时退回网格中心相对最近折线段的方位（网格就在它该贴的
 * 那一侧）。axis = 网格中心最近折线段的轴向。两者都判不出（点恰在墙线上且无房间矩形，
 * 或宿主墙缺声明）时返回错误文案，由调用方报 unknown_anchor 显形——不许猜。
 */
function paintAnchorFace(
  geometry: FinishWallGeometry & WallFaceInput,
  centre: { x: number; z: number },
  roomId: string | undefined,
  roomRects: FinishScopeInput['roomRects'],
): { side: WallSide; axis: WallAxis | null } | string {
  let nearest: { segment: FinishWallGeometry['polyline'][number]; distanceSq: number } | undefined;
  for (const segment of geometry.polyline) {
    const distanceSq = segmentPointDistanceSq(segment, centre);
    if (nearest === undefined || distanceSq < nearest.distanceSq) nearest = { segment, distanceSq };
  }
  if (nearest === undefined) return '折线为空 → 完成面距离解不出，判据写不出来，按飘空处理';
  const segment = nearest.segment;
  const length = Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1);
  if (length <= EPS) return '折线段零长 → 轴向判不出，判据写不出来，按飘空处理';
  const left = { x: -(segment.z2 - segment.z1) / length, z: (segment.x2 - segment.x1) / length };
  const mid = { x: (segment.x1 + segment.x2) / 2, z: (segment.z1 + segment.z2) / 2 };
  const roomRect = roomId !== undefined ? roomRects?.find((candidate) => candidate.id === roomId) : undefined;
  const ref = roomRect !== undefined ? { x: roomRect.x, z: roomRect.z } : centre;
  const sideDot = (ref.x - mid.x) * left.x + (ref.z - mid.z) * left.z;
  if (Math.abs(sideDot) <= EPS) {
    return '参考点恰在墙线上 → 房间侧判不出，判据写不出来，按飘空处理';
  }
  const normal = sideDot > 0 ? left : { x: -left.x, z: -left.z };
  const side: WallSide = Math.abs(normal.x) >= Math.abs(normal.z)
    ? (normal.x > 0 ? 'east' : 'west')
    : (normal.z > 0 ? 'south' : 'north');
  let axis: WallAxis | null;
  try {
    axis = wallSegmentAxis(segment);
  } catch (error) {
    return `轴向解不出：${(error as Error).message}`;
  }
  // wallFaces/faceDistance 会校验 line_datum/thickness 声明（缺失/非法即抛错）——转成文案。
  try {
    faceDistance(geometry, side, axis);
  } catch (error) {
    return `完成面偏移解不出：${(error as Error).message}`;
  }
  return { side, axis };
}

/** 点到线段（墙折线段）的平方距离——最近段选择用，不做投影裁剪（距离语义与 distanceToPolyline 一致）。 */
function segmentPointDistanceSq(
  segment: { x1: number; z1: number; x2: number; z2: number },
  point: { x: number; z: number },
): number {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq <= EPS ? 0 : Math.max(0, Math.min(1, ((point.x - segment.x1) * dx + (point.z - segment.z1) * dz) / lengthSq));
  const px = segment.x1 + dx * t - point.x;
  const pz = segment.z1 + dz * t - point.z;
  return px * px + pz * pz;
}

export function checkMeshAttachedToGeometry(input: FinishScopeInput): FinishIssue[] {
  const issues: FinishIssue[] = [];
  const meshes = input.sceneMeshes;
  if (!meshes) return issues;
  const outlines = input.sceneBayOutlines ?? new Map<string, Array<{ x: number; z: number }>>();
  for (const mesh of meshes) {
    const { objectId, centre, ...anchor } = mesh;
    const kind = anchor.kind ?? anchor.face ?? '';
    const isWallAnchored = anchor.type === 'wall_region'
      || anchor.type === 'paint_region'
      || (anchor.type === 'sill_region' && kind === 'sill-front');
    const isBayAnchored = (anchor.type === 'sill_region' && (kind === 'sill-top' || kind === 'sill-underside'))
      || anchor.type === 'paint_sill_region';
    // 容差按锚类取：涂漆面吃掉完成面外偏移（wallFaceOffset 解析器输出），其余走历史余量。
    let tol = MESH_ATTACH_TOLERANCE;
    if (!isWallAnchored && !isBayAnchored) {
      issues.push({
        level: 'error',
        code: 'finish.mesh_unattached_unknown_anchor',
        entity: objectId,
        message: `面层网格 ${objectId} 的 type=${anchor.type} kind/face=${kind || '(空)'} 不属于任何已知锚类 → 判据写不出来，按飘空处理`,
        evidence: { mesh: objectId, type: anchor.type, kind: kind || null },
      });
      continue;
    }
    if (isWallAnchored) {
      if (!anchor.wallId) {
        issues.push({
          level: 'error',
          code: 'finish.mesh_unattached_unknown_anchor',
          entity: objectId,
          message: `面层网格 ${objectId}（${anchor.type}）的 userData 里没有 wallId → 不知道它该贴哪面墙，按飘空处理`,
          evidence: { mesh: objectId, type: anchor.type, kind: kind || null },
        });
        continue;
      }
      const geometry = input.wallGeometry[anchor.wallId];
      if (!geometry) {
        issues.push({
          level: 'error',
          code: 'finish.mesh_unattached_unknown_anchor',
          entity: objectId,
          message: `面层网格 ${objectId}（${anchor.type}）声明的墙 ${anchor.wallId} 在 wallGeometry 里不存在 → 拿不到折线，按飘空处理`,
          evidence: { mesh: objectId, type: anchor.type, wallId: anchor.wallId, kind: kind || null },
        });
        continue;
      }
      // 涂漆面按完成面外偏移出网：容差 = 解析器输出 + 余量（不再引用私有常量名的散文副本）。
      // 2026-11-29 阶段 1 按墙解算（shared/wall-faces.ts）：faceDistance(墙, 房间侧, 轴向)
      // + 8mm；centerline 口径两面等距 = 墙厚之半，阶段 1 全墙下容差逐值不变（0.068 + 余量）。
      // 宿主墙缺声明/声明非法、或 face:* 下判不出房间侧——fail-closed 报 unknown_anchor，
      // 不悄悄回落到历史 0.12（那正是「绕过解析器的消费者静默留旧基准」的失效模式）。
      if (anchor.type === 'paint_region') {
        const anchorFace = paintAnchorFace(geometry, centre, anchor.roomId, input.roomRects);
        if (typeof anchorFace === 'string') {
          issues.push({
            level: 'error',
            code: 'finish.mesh_unattached_unknown_anchor',
            entity: objectId,
            message: `面层网格 ${objectId}（paint_region）的宿主墙 ${anchor.wallId} ${anchorFace}`,
            evidence: { mesh: objectId, type: anchor.type, wallId: anchor.wallId, roomId: anchor.roomId ?? null },
          });
          continue;
        }
        tol = wallFaceOffset(geometry, anchorFace.side, anchorFace.axis) + MESH_ATTACH_MARGIN;
      }
      const distance = distanceToPolyline(centre, geometry.polyline);
      if (distance > tol) {
        issues.push({
          level: 'error',
          code: 'finish.mesh_unattached',
          entity: objectId,
          message: `面层网格 ${objectId}（${anchor.type}${kind ? '/' + kind : ''}）的世界包围盒中心 (${centre.x.toFixed(3)}, ${centre.z.toFixed(3)}) 距墙 ${anchor.wallId} 的折线最近 ${distance.toFixed(3)}m > ${tol}m → 网格没有贴在墙面几何上。F08 只查「网格存在」，查不出位置错了：弧墙上用弦中点定位就会整块飘出去`,
          evidence: { mesh: objectId, type: anchor.type, kind: kind || null, wallId: anchor.wallId, centre: { x: +centre.x.toFixed(3), z: +centre.z.toFixed(3) }, distanceM: +distance.toFixed(3), toleranceM: tol, anchor: 'wall_polyline' },
        });
      }
      continue;
    }
    if (!anchor.elementId) {
      issues.push({
        level: 'error',
        code: 'finish.mesh_unattached_unknown_anchor',
        entity: objectId,
        message: `面层网格 ${objectId}（${anchor.type}）的 userData 里没有 elementId → 不知道它该贴哪个 bay 构件，按飘空处理`,
        evidence: { mesh: objectId, type: anchor.type, kind: kind || null },
      });
      continue;
    }
    const outline = outlines.get(anchor.elementId);
    if (!outline || outline.length < 3) {
      issues.push({
        level: 'error',
        code: 'finish.mesh_unattached_unknown_anchor',
        entity: objectId,
        message: `面层网格 ${objectId}（${anchor.type}）引用的构件 ${anchor.elementId} 建不出 footprint（wallRefs 缺失或几何退化）→ 拿不到锚，按飘空处理`,
        evidence: { mesh: objectId, type: anchor.type, elementId: anchor.elementId, kind: kind || null },
      });
      continue;
    }
    // 到边界距离（边界点稳定）或中心在 footprint 内（top/underside 的合法位置）。
    const distance = distanceToPolygonBoundary(centre, outline);
    if (distance > tol && !pointInPolygon(centre, outline)) {
      issues.push({
        level: 'error',
        code: 'finish.mesh_unattached',
        entity: objectId,
        message: `面层网格 ${objectId}（${anchor.type}/${kind || '?'}）的世界包围盒中心 (${centre.x.toFixed(3)}, ${centre.z.toFixed(3)}) 距构件 ${anchor.elementId} 的 footprint 边界 ${distance.toFixed(3)}m 且不在 footprint 内 → 网格没有贴在这块防水台/飘窗几何上`,
        evidence: { mesh: objectId, type: anchor.type, kind: kind || null, elementId: anchor.elementId, centre: { x: +centre.x.toFixed(3), z: +centre.z.toFixed(3) }, distanceM: +distance.toFixed(3), toleranceM: tol, anchor: 'bay_footprint' },
      });
    }
  }
  return issues;
}

export function validateFinishScope(input: FinishScopeInput): FinishIssue[] {
  return [
    ...checkWallFinishOverlap(input),
    ...checkSillFinishDuplicate(input),
    ...checkPaintDuplicateSameSide(input),
    ...checkPaintOutsideRoom(input),
    ...checkBuckleZoneOutsideRoom(input),
    ...checkFinishOverOpening(input),
    ...checkDeclarationAttached(input),
    ...checkMeshAttachedToGeometry(input),
  ];
}
