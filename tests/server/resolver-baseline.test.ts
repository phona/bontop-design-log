/**
 * 四项常驻基准测试（issue #192；来源 = issue #98 验收清单第 5 项「部分完成」的未尽部分）。
 *
 * issue #98 原文：「Resolver 需要**独立几何基准测试**，不能只用 3D 与 DXF 互相一致证明正确。」
 * 派生坐标（placement.ref / mount / wall+along）的最大风险是「改了 A 忘了 B」。3D 与 DXF 同源
 * （都消费 `shared/point-placement.ts` / `shared/furniture-placement.ts`），两者一致只能证明
 * **消费者接线一致**，不能证明**解算本身正确**——同一个错公式会被两边同时复制。因此本文件的
 * 期望值一律来自**声明几何的独立复算**，不 import 任何 3D / DXF 模块，也不从场景或图纸反推：
 *
 *  - 手算锚点：挑覆盖四个朝向、三档 face_offset（−0.06 / 缺省 / 0.04）、挂载 / 槽位 /
 *    挂墙 / 绝对 / 家具锚点五类定位的代表对象，把算式与手算值写进注释供人核对；断言只验
 *    解算 == 独立参考解（参考实现用本文件自己的向量运算从 raw 声明重算），不钉字面量；
 *  - 全量独立复算：从 `config/layout/model-geometry.yaml` 的 **raw vertices + wall from/to**、
 *    `config/electrical.yaml` / `config/plumbing.yaml` / `config/house.yaml` 的原始声明出发，
 *    用本文件自己写的向量运算重算 datum / 法线 / 完成面偏移 / 宿主 AABB / 挂位，再与解算器输出
 *    逐条对照（容差 1e-9）。参考实现不调用 `shared/point-placement.ts`、
 *    `shared/furniture-placement.ts`、`shared/wall-segments.ts` 的任何几何函数；只把
 *    `FURNITURE_DIMS`（尺寸目录）与 `vanity_layout`（柜体分割声明）当**数据**读。
 *
 * 四组（与 issue #192 正文逐条对应）：
 *  1) 独立几何基准 —— 声明几何 → 独立真值；不是 3D 对 DXF 互证。
 *  2) 移墙跟随 —— 墙平移 / 墙段起点平移后，挂它的点位与家具（含挂载子件）跟着走，别墙不动。
 *  3) 柜宽变化 —— 柜宽变后，挂它的点、槽位子件、派生分割量、MEP 算量跟着走。
 *  4) ID 对重排稳定 —— 同房间数组重排，稳定 id 与全部关联不变；关联确实按 id 而非数组下标。
 *
 * 「会红」验证记录（改坏 → 红 → 还原 → 绿）见 issue #192 的 PR 正文；本文件只承载常驻断言。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { load as parseYaml } from 'js-yaml';

import { resolveLayout } from '../../server/layout-resolver.js';
import {
  pointPlacementIndex,
  pointWallIndexFromElements,
  resolvePointPlacementInWalls,
  type PointMountHost,
  type PointWall,
} from '../../shared/point-placement.js';
import {
  furnitureHostIndex,
  resolveFurniturePlacement,
  resolveVanityLayout,
  type PlacementItem,
  type WallLike,
} from '../../shared/furniture-placement.js';
import {
  collectDeclaredFurnitureIds,
  findDuplicateFurnitureIds,
  furnitureObjectId,
} from '../../shared/furniture-object-id.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit } from '../../shared/mep-takeoff.js';
import { FURNITURE_DIMS, type FurnishingItem, type FurnishingsYaml, type VertexLayoutYaml, type WallSide } from '../../shared/types.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';

/* ───────────────────────── 声明源（纯 config，无 3D/DXF） ───────────────────────── */

const GEOMETRY_PATH = 'config/layout/model-geometry.yaml';
const ELECTRICAL_PATH = 'config/electrical.yaml';
const PLUMBING_PATH = 'config/plumbing.yaml';
const HOUSE_PATH = 'config/house.yaml';
const COORDINATION_PATH = 'config/mep-hvac-coordination.yaml';
const TOPOLOGY_PATH = 'config/electrical-topology.yaml';
const HVAC_PATH = 'config/hvac.yaml';
const CEILING_PATH = 'config/model/envelope/ceiling.yaml';
const MEP_RULES_PATH = 'config/mep-takeoff.yaml';

const readYaml = (path: string): unknown => parseYaml(readFileSync(path, 'utf8'));

const geometryDecl = readYaml(GEOMETRY_PATH) as {
  vertices: Array<{ id: string; x: number; z: number; radius?: number }>;
  walls: Array<{ id: string; from: string; to: string; thickness?: number; line_datum?: 'centerline'; segments?: unknown[] }>;
};
const houseDecl = readYaml(HOUSE_PATH) as { furnishings?: Record<string, FurnishingItem[]> };
const electricalDecl = readYaml(ELECTRICAL_PATH) as RawPoint[];
const plumbingDecl = readYaml(PLUMBING_PATH) as RawPoint[];

/** config/electrical.yaml / plumbing.yaml 的定位相关原始声明（只列被测字段，其余透传）。 */
interface RawPoint {
  id?: string;
  wall?: string;
  wall_side?: WallSide;
  wallSide?: WallSide;
  along?: number;
  along_host?: { id: string; offset: number };
  face_offset?: number;
  x?: number;
  z?: number;
  absolute?: boolean;
  anchor?: { source: 'furniture'; id: string; offset?: { x: number; z: number } };
  mount?: { furniture_id: string; face: WallSide; surface_gap?: number; along?: number; face_offset?: number };
}

const allRawPoints: RawPoint[] = [...electricalDecl, ...plumbingDecl];
const allRawFurnishings: FurnishingItem[] = Object.values(houseDecl.furnishings ?? {}).flat();

/** 本文件独立复算要覆盖的墙：点位或家具声明引用到的墙。 */
const referencedWallIds = new Set<string>([
  ...allRawPoints.flatMap((point) => (point.wall !== undefined ? [point.wall] : [])),
  ...allRawFurnishings.flatMap((item) => (item.wall !== undefined ? [item.wall] : [])),
]);

/* ─────────────────── 独立参考实现（本文件自己的向量运算） ─────────────────── */

const SIDE_COMPASS: Record<WallSide, { x: number; z: number }> = {
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
};

const dot = (a: { x: number; z: number }, b: { x: number; z: number }): number => a.x * b.x + a.z * b.z;

/**
 * 侧别法线：单元切向 t 的两个垂直候选中，取与声明侧别（罗盘方向）点积更大者。
 * 这是本文件自己的独立实现，不调用解算器。
 */
function wallNormal(tangent: { x: number; z: number }, side: WallSide): { x: number; z: number } {
  const candidates = [
    { x: -tangent.z, z: tangent.x },
    { x: tangent.z, z: -tangent.x },
  ];
  const authored = SIDE_COMPASS[side];
  return dot(candidates[0], authored) >= dot(candidates[1], authored) ? candidates[0] : candidates[1];
}

/**
 * 圆角切点（本文件自己的独立推导，不 import shared/arc.ts）：
 * 角点 C、两邻点 A（本墙 from 侧）与 B（邻墙 to 侧）、半径 r。
 * 切点距角点 d = r / tan(θ/2)，θ 为两邻边夹角（acos 归一化点积）。
 * 返回本墙侧切点（角点沿 A 方向退 d）；夹角退化或切点出边返回 null。
 * 共线（θ≈0 或 π）时无圆角：返回角点本身，即墙段不修剪（与生产 tangentArc
 * 返回 null → 不修剪一致）。
 */
function tangentPointOnWall(
  corner: { x: number; z: number },
  legA: { x: number; z: number },
  legB: { x: number; z: number },
  radius: number,
): { x: number; z: number } | null {
  if (!(radius > 0)) return null;
  const toA = { x: legA.x - corner.x, z: legA.z - corner.z };
  const toB = { x: legB.x - corner.x, z: legB.z - corner.z };
  const lenA = Math.hypot(toA.x, toA.z);
  const lenB = Math.hypot(toB.x, toB.z);
  if (lenA < 1e-9 || lenB < 1e-9) return null;
  const uA = { x: toA.x / lenA, z: toA.z / lenA };
  const uB = { x: toB.x / lenB, z: toB.z / lenB };
  const cos = Math.max(-1, Math.min(1, uA.x * uB.x + uA.z * uB.z));
  const theta = Math.acos(cos);
  if (theta < 0.001 || Math.abs(theta - Math.PI) < 0.001) return { x: corner.x, z: corner.z };
  const tangent = radius / Math.tan(theta / 2);
  if (tangent > lenA + 0.001 || tangent > lenB + 0.001) return null;
  return { x: corner.x + uA.x * tangent, z: corner.z + uA.z * tangent };
}

/**
 * 独立墙段：raw `walls[].from/to` + `vertices[]`（模型几何的原始声明，不经 resolveLayout）。
 * 只建本文件真的会引用的墙。
 *
 * 圆角端点（radius）的处理（2026-11-15 #98 Tier 1：mb.dressing_table 墙锚到 w_west_upper，
 * 其 to 端 v_sw 带 radius=1.00）：
 * - `to` 端圆角：弧归下一面墙，本墙只留直线段、末端修剪到切点（切点距角点 r/tan(θ/2)，
 *   θ 为本墙与下一面墙在角点的夹角，见 tangentPointOnWall）。修剪后的端点与生产 layout 的
 *   segments[0] 逐值对照（全量复算开头的墙段一致性断言），不是弦线顶替——along 在直线段内时
 *   datum 与弦线同值，但墙长/合法域不同，错了会在此被抓住。
 * - `from` 端圆角：生产会把该墙解成弧采样多段（圆角归本墙），单段直墙参考实现无法表示，
 *   直接拒绝（全量复算的 segments.length === 1 断言是第二道守卫）；新增此类引用墙时须先补
 *   多段参考实现。
 * 解不出的圆角（无邻墙/切点出边）一律抛错，不回落弦线；生产侧在这些情形保留整墙不修剪，
 * 分歧须人工裁定，不得静默取任一侧。
 */
// 墙索引值带 thickness/line_datum 声明（2026-11-29 阶段 1）：参考解的完成面距离按
// config 声明独立直算（referenceFaceDistance），不再引用已废的全局 WALL_THICKNESS。
function rawWallSegments(ids: ReadonlySet<string>): Map<string, { id: string; x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: string }> {
  const vertices = new Map(geometryDecl.vertices.map((vertex) => [vertex.id, vertex]));
  const index = new Map<string, { id: string; x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: string }>();
  for (const wall of geometryDecl.walls) {
    if (!ids.has(wall.id)) continue;
    if (wall.segments !== undefined) {
      throw new Error(`独立基准不支持声明了 segments 的墙 ${wall.id}（多段墙须单独建参考实现）`);
    }
    const from = vertices.get(wall.from);
    const to = vertices.get(wall.to);
    if (!from || !to) throw new Error(`墙 ${wall.id} 的 from/to 顶点不在 vertices 声明里`);
    if (from.radius !== undefined) {
      throw new Error(
        `墙 ${wall.id} 的 from 端点带 radius：生产 layout 会把该墙解成弧采样多段（圆角归本墙），`
        + '单段直墙参考实现无法表示——新增此类引用墙时须先补多段参考实现',
      );
    }
    let x2 = to.x;
    let z2 = to.z;
    if (to.radius !== undefined) {
      const nextWall = geometryDecl.walls.find((candidate) => candidate.from === wall.to);
      if (!nextWall) {
        throw new Error(
          `墙 ${wall.id} 的 to 端点带 radius=${to.radius} 但找不到以该顶点为 from 的下一面墙：`
          + '转角夹角无法确定，参考实现拒绝用弦线顶替（生产侧此时保留整墙不修剪——分歧须人工裁定）',
        );
      }
      const nextTo = vertices.get(nextWall.to);
      if (!nextTo) throw new Error(`墙 ${nextWall.id} 的 to 顶点不在 vertices 声明里`);
      const trimmed = tangentPointOnWall(to, from, nextTo, to.radius);
      if (!trimmed) {
        throw new Error(
          `墙 ${wall.id} 的 to 端圆角解不出切点（夹角退化或切点超出邻边）：`
          + '参考实现拒绝回落弦线（生产侧此时保留整墙不修剪——分歧须人工裁定）',
        );
      }
      x2 = trimmed.x;
      z2 = trimmed.z;
    }
    index.set(wall.id, { id: wall.id, x1: from.x, z1: from.z, x2, z2, ...(wall.thickness !== undefined ? { thickness: wall.thickness } : {}), ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}) });
  }
  return index;
}

const rawWalls = rawWallSegments(referencedWallIds);

/**
 * 独立参考解的完成面距离（2026-11-29 阶段 1）：按墙声明 thickness/line_datum 直算任务书
 * 公式——centerline 两面等距 = t/2；face:<方向> 的声明面 0、对面 t。**不 import
 * shared/wall-faces.ts**：保持「参考解不经被测代码推导」的本文件独立性原则（与
 * point-placement / furniture-placement / wall-segments 同一豁免清单）。
 */
function referenceFaceDistance(
  wall: { id: string; thickness?: number; line_datum?: string },
  side: 'north' | 'south' | 'east' | 'west',
): number {
  if (wall.thickness === undefined) throw new Error(`墙 ${wall.id}: 参考解要求 thickness 声明（阶段 1 必填）`);
  const t = wall.thickness;
  const datum = wall.line_datum ?? 'centerline';
  if (datum === 'centerline') return t / 2;
  const dir = datum.slice('face:'.length);
  if (dir === side) return 0;
  const opposite = ({ north: 'south', south: 'north', east: 'west', west: 'east' } as Record<string, string>)[dir];
  if (opposite !== side) throw new Error(`墙 ${wall.id}: line_datum ${datum} 与 side ${side} 不一致（该墙没有 ${side} 面）`);
  return t;
}

/** 参考解：沿墙点位 = 起点 + along·切向（datum），再沿侧别法线偏 (完成面距离 + face_offset)。 */
function referenceWallPoint(point: RawPoint): {
  datum: { x: number; z: number };
  normal: { x: number; z: number };
  x: number;
  z: number;
  offset: number;
} {
  if (point.wall === undefined || point.along === undefined) throw new Error(`点位 ${point.id}: 参考解要求 wall + along`);
  const wall = rawWalls.get(point.wall);
  if (!wall) throw new Error(`点位 ${point.id}: 墙 ${point.wall} 不在 raw 墙索引`);
  const side = point.wall_side ?? point.wallSide;
  if (side === undefined) throw new Error(`点位 ${point.id}: 参考解要求 wall_side`);
  const dx = wall.x2 - wall.x1;
  const dz = wall.z2 - wall.z1;
  const length = Math.hypot(dx, dz);
  const tangent = { x: dx / length, z: dz / length };
  const datum = { x: wall.x1 + tangent.x * point.along, z: wall.z1 + tangent.z * point.along };
  const normal = wallNormal(tangent, side);
  const offset = referenceFaceDistance(wall, side) + (point.face_offset ?? 0);
  return { datum, normal, x: datum.x + normal.x * offset, z: datum.z + normal.z * offset, offset };
}

/** 沿墙派生点位的有效墙 + 沿位：沿 along_host 链向上追到宿主沿墙点位，沿位逐级累加 offset。 */
function effectiveWallAlong(point: RawPoint): { wall: string; along: number } {
  if (point.along_host === undefined) {
    if (point.wall === undefined || point.along === undefined) throw new Error(`点位 ${point.id}: 参考解要求 wall + along`);
    return { wall: point.wall, along: point.along };
  }
  const host = pointById(point.along_host.id);
  const hostEffective = effectiveWallAlong(host);
  return { wall: hostEffective.wall, along: hostEffective.along + point.along_host.offset };
}

/**
 * 参考解：沿墙派生点位 = 宿主墙 + 派生沿位（与生产侧 synthetic 同式：face_offset 取本点声明，
 * wall_side 取本点声明——须与宿主一致，生产侧不一致即诊断）。
 */
function referenceAlongHostPoint(point: RawPoint): {
  datum: { x: number; z: number };
  normal: { x: number; z: number };
  x: number;
  z: number;
  offset: number;
} {
  if (point.along_host === undefined) throw new Error(`点位 ${point.id}: 参考解要求 along_host`);
  const { wall, along } = effectiveWallAlong(point);
  return referenceWallPoint({ ...point, wall, along, along_host: undefined });
}

/** length 型家具：外框宽 = 声明的 length（与 3D 建模同优先级，见 shared/furniture-placement.ts 头注）。 */
const LENGTH_BASED_TYPES = new Set(['kitchen_cabinet_run', 'kitchen_countertop_bridge', 'bath_side_cabinet']);

/** 参考尺寸：vanity_layout > 行内 width/depth > FURNITURE_DIMS 目录（只读声明数据）。 */
function referenceDims(item: FurnishingItem): { width: number; depth: number } {
  if (item.type === 'vanity' && item.vanity_layout !== undefined) {
    return { width: item.vanity_layout.width, depth: item.vanity_layout.depth };
  }
  const catalog = FURNITURE_DIMS[item.type];
  const width = item.width ?? (LENGTH_BASED_TYPES.has(item.type) ? item.length : undefined) ?? catalog?.width;
  const depth = item.depth ?? catalog?.depth;
  if (width === undefined || depth === undefined) throw new Error(`家具 ${item.id ?? item.type}: 声明与目录都缺宽深`);
  return { width, depth };
}

function referenceFootprint(item: FurnishingItem): { width: number; depth: number } {
  if (LENGTH_BASED_TYPES.has(item.type) && item.length !== undefined) {
    const catalog = FURNITURE_DIMS[item.type];
    const depth = item.depth ?? catalog?.depth;
    if (depth === undefined) throw new Error(`家具 ${item.id ?? item.type}: length 型缺进深声明`);
    return { width: item.length, depth };
  }
  return referenceDims(item);
}

/** 参考解：挂墙家具中心 = 墙线点 + 法线 × (半墙厚 + wall_clearance + 半深)。 */
function referenceWallFurniture(item: FurnishingItem): { x: number; z: number } {
  if (item.wall === undefined || item.wall_side === undefined || item.along === undefined) {
    throw new Error(`家具 ${item.id}: 参考解要求 wall + wall_side + along`);
  }
  const wall = rawWalls.get(item.wall);
  if (!wall) throw new Error(`家具 ${item.id}: 墙 ${item.wall} 不在 raw 墙索引`);
  const dx = wall.x2 - wall.x1;
  const dz = wall.z2 - wall.z1;
  const length = Math.hypot(dx, dz);
  const tangent = { x: dx / length, z: dz / length };
  const normal = wallNormal(tangent, item.wall_side);
  const footprint = referenceFootprint(item);
  const offset = referenceFaceDistance(wall, item.wall_side) + (item.wall_clearance ?? 0) + footprint.depth / 2;
  return {
    x: wall.x1 + tangent.x * item.along + normal.x * offset,
    z: wall.z1 + tangent.z * item.along + normal.z * offset,
  };
}

/** 参考宿主 AABB（rotation 取 0/90/180/270 的轴对齐包络；与本仓家具旋转约定一致）。 */
function referenceHostBounds(host: FurnishingItem): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (host.x === undefined || host.z === undefined) throw new Error(`宿主 ${host.id}: 未放置（无 x/z）`);
  const dims = referenceDims(host);
  const radians = ((host.rotation ?? 0) * Math.PI) / 180;
  const widthX = Math.abs(Math.cos(radians)) * dims.width + Math.abs(Math.sin(radians)) * dims.depth;
  const depthZ = Math.abs(Math.sin(radians)) * dims.width + Math.abs(Math.cos(radians)) * dims.depth;
  return {
    minX: host.x - widthX / 2,
    maxX: host.x + widthX / 2,
    minZ: host.z - depthZ / 2,
    maxZ: host.z + depthZ / 2,
  };
}

/** 参考解：挂载点 = 宿主指定脸平面点 + along（东西脸自 minZ 向北、南北脸自 minX 向东）+ face_offset。 */
function referenceMountPoint(
  mount: NonNullable<RawPoint['mount']>,
  host: FurnishingItem,
): { x: number; z: number; datum: { x: number; z: number } } {
  if (mount.along === undefined) throw new Error(`挂载点 ${mount.furniture_id}: 参考解要求 along`);
  const bounds = referenceHostBounds(host);
  const horizontalFace = mount.face === 'east' || mount.face === 'west';
  const plane = mount.face === 'east' ? bounds.maxX
    : mount.face === 'west' ? bounds.minX
      : mount.face === 'south' ? bounds.maxZ
        : bounds.minZ;
  const axisMin = horizontalFace ? bounds.minZ : bounds.minX;
  const alongCoord = axisMin + mount.along;
  const datum = horizontalFace ? { x: plane, z: alongCoord } : { x: alongCoord, z: plane };
  const normal = SIDE_COMPASS[mount.face];
  const offset = mount.face_offset ?? 0;
  return { x: datum.x + normal.x * offset, z: datum.z + normal.z * offset, datum };
}

/* ─────────────────────────────── 生产索引（被测） ─────────────────────────────── */

const resolvedLayout = resolveLayout(geometryDecl as unknown as VertexLayoutYaml);
const pointWalls: Map<string, PointWall> = pointWallIndexFromElements(resolvedLayout.walls);
const furnitureWallSegments = new Map<string, WallLike[]>(
  resolvedLayout.walls.map((wall) => [wall.id, wall.segments?.length ? wall.segments : [wall]]),
);

function hostIndex(items: FurnishingItem[]): Map<string, PlacementItem> {
  return furnitureHostIndex(items as unknown as PlacementItem[]);
}

// （#98 Tier 2）宿主索引改走共享解算：墙锚/anchor 家具无声明 x/z，直读原始 YAML
// 的 pointMountHostIndex 会把它排除出表，night_corridor 等挂载点随即断引用。
// 只改取数来源；mountHostsWithWidth 保持「先改宽再解算」顺序（宽 override 后再解算）。
function mountHostIndex(items: FurnishingItem[]): Map<string, PointMountHost> {
  return buildPlacementIndexes({
    geometry: { walls: resolvedLayout.walls },
    furnishings: { __test__: items } as unknown as FurnishingsYaml,
  }).mountHosts;
}

const baseMountHosts = mountHostIndex(allRawFurnishings);
const baseFurnitureHosts = hostIndex(allRawFurnishings);
/** 同批点位索引（along_host 宿主查找用；重 id 取首条，与生产 pointPlacementIndex 同口径）。 */
const pointIndex = pointPlacementIndex(allRawPoints);

/* ─────────────────────────────── 断言工具 ─────────────────────────────── */

const TOL = 1e-9;

function assertClose(actual: number, expected: number, label: string, tol = TOL): void {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: 实际 ${actual} 与期望 ${expected} 差 ${Math.abs(actual - expected)}（容差 ${tol}）`,
  );
}

function assertXZ(actual: { x: number; z: number }, expected: { x: number; z: number }, label: string): void {
  assertClose(actual.x, expected.x, `${label}.x`);
  assertClose(actual.z, expected.z, `${label}.z`);
}

function pointById(id: string): RawPoint {
  const point = allRawPoints.find((candidate) => candidate.id === id);
  assert.ok(point, `config 里必须有 ${id}`);
  return point;
}

function furnishingById(id: string): FurnishingItem {
  const item = allRawFurnishings.find((candidate) => candidate.id === id);
  assert.ok(item, `config/house.yaml 里必须有 ${id}`);
  return item;
}

/** 参考解用的宿主条目（#98 Tier 2）：声明字段取 raw，位置取 baseMountHosts 的解算值——
 * anchor/墙锚家具无声明 x/z，参考解直接读 raw 会得 undefined。手算期望值不动。 */
function resolvedHostItem(id: string): FurnishingItem {
  const item = furnishingById(id);
  const host = baseMountHosts.get(id);
  assert.ok(host !== undefined && host.x !== undefined && host.z !== undefined, `宿主 ${id} 解不出位置`);
  return { ...item, x: host.x, z: host.z };
}

function cloneFurnishings(): FurnishingItem[] {
  return JSON.parse(JSON.stringify(allRawFurnishings)) as FurnishingItem[];
}

function resolvePoint(point: RawPoint, hosts: ReadonlyMap<string, PointMountHost>, walls = pointWalls) {
  return resolvePointPlacementInWalls(point, walls, hosts);
}

/** 把 raw 挂载点按「宿主 id 前插入一份改过宽度的宿主副本」重算索引（不改 config）。 */
function mountHostsWithWidth(hostId: string, width: number): Map<string, PointMountHost> {
  const items = cloneFurnishings().map((item) => (item.id === hostId ? { ...item, width } : item));
  return mountHostIndex(items);
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * 1) 独立几何基准：声明几何 → 手算锚点 + 全量独立复算（不 import 3D/DXF）
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('独立几何基准（issue #192 第 1 项；issue #98「不能只用 3D 与 DXF 互证」）', () => {
  it('手算锚点：沿墙点位覆盖四朝向 / 两侧别 / 三档 face_offset（手算值见注释，断言验解算 == 参考解）', () => {
    // 手算期望值见各条目注释（算式与数值都在注释里，供人核对）；断言只验
    // 解算 == 独立参考解（参考实现用本文件自己的向量运算从 raw 声明重算，
    // 不调用生产解算器）。口径：完成面 = 墙线 ± 按墙声明解算的完成面距离（阶段 1 全墙 0.12 + centerline ⇒ 0.06）；
    // 点位再沿法线加 face_offset。
    const anchors: Array<{ id: string; why: string }> = [
      {
        id: 'sock_gbath_vanity',
        // 墙 w_gbath_east_open_vanity: (7.20,3.55)→(7.20,4.30)，切向 +z；west 侧法线 (−1,0)。
        // along 0.565 ⇒ datum (7.20, 3.55+0.565=4.115)；face_offset 缺省 0 ⇒ x = 7.20−0.06 = 7.14。
        why: 'west 脸 × 纯完成面（face_offset 缺省）',
      },
      {
        id: 'sock_fridge_living',
        // 墙 w_gbath_east: (7.20,2.40)→(7.20,3.55)，切向 +z；east 侧法线 (+1,0)。
        // along 0.9 ⇒ datum (7.20, 3.30)；offset = 0.06+0.04 = 0.10 ⇒ x = 7.30。
        why: 'east 脸 × 惯用 0.04',
      },
      {
        id: 'switch_living_entrance',
        // 墙 w_ent_south_w_east: (12.77,3.00)→(13.40,3.00)，切向 +x；south 侧法线 (0,+1)。
        // along 0.33 ⇒ datum (13.10, 3.00)；offset = 0.06−0.06 = 0 ⇒ 点落在墙中心线上。
        why: 'south 脸 × face_offset −0.06（历史「绝对 z」组，落在墙线上）',
      },
      {
        id: 'switch_child',
        // 墙 w_nw_south: (2.7755,4.0525)→(5.7504,4.0525)，切向 +x；north 侧法线 (0,−1)。
        // 2026-12-16 业主裁定 along 1.731→1.831 ⇒ datum (4.6065,4.0525)；墙厚 0.205 ⇒ 完成面距 0.1025，加 face_offset −0.06
        // ⇒ 偏移 0.0425，z = 4.0525−0.0425 = 4.01。
        why: 'north 脸 × face_offset −0.06',
      },
      {
        id: 'sock_child_east',
        // 2026-12-16 业主裁定新增东墙通用插座：墙 w_gbath_west: (5.7504,1.3575)→(5.7504,4.0525)，切向 +z；west 侧法线 (−1,0)。
        // along 0.7925 ⇒ datum (5.7504, 1.3575+0.7925=2.15)；face_offset 缺省 ⇒ 纯完成面 0.06。
        why: 'west 脸 × 纯完成面（face_offset 缺省）',
      },
      {
        id: 'sock_mbath_vanity',
        // 墙 w_mbath_south: (0,2.86)→(2.60,2.86)，切向 +x；south 侧法线 (0,+1)。
        // along 0.78 ⇒ datum (0.78, 2.86)；offset 0.06+0.04 = 0.10 ⇒ z = 2.96。
        why: 'south 脸 × 惯用 0.04',
      },
      {
        id: 'sock_kitchen_hood',
        // 墙 w_ent_west: (10.80,3.00)→(10.80,0.00)，切向 −z（方向朝北）；west 侧法线 (−1,0)。
        // along 1.5 ⇒ datum (10.80, 3.00−1.50 = 1.50)；offset 0 ⇒ 墙线点。
        why: '反向（−z）墙段 × face_offset −0.06',
      },
      // 2026-12-04：sock_gbath_robot 已恢复墙锚，见下方独立墙锚用例。
    ];

    for (const anchor of anchors) {
      const point = pointById(anchor.id);
      const reference = referenceWallPoint(point);
      const { placement, diagnostic } = resolvePoint(point, baseMountHosts);
      assert.equal(diagnostic, undefined, `${anchor.id}: ${diagnostic ?? ''}`);
      assert.ok(placement && placement.kind === 'wall', `${anchor.id}: 必须解成沿墙点位`);
      assertXZ(placement, reference, `${anchor.id} 解算结果须等于独立参考解（${anchor.why}）`);
      assertXZ(placement.datum, reference.datum, `${anchor.id} 解算 datum`);
      assertClose(placement.offsetFromCenterline, reference.offset, `${anchor.id} 解算 offsetFromCenterline`);
    }
  });

  it('手算锚点：机器人墙插 = w_kit_north 南脸 + along/face_offset', () => {
    // 2026-12-16 业主质疑西墙位：sock_gbath_robot 改墙锚 w_kit_north/south/along=0.70/face_offset=0.04（水槽柜内东端）。
    const point = pointById('sock_gbath_robot');
    assert.equal(point.wall, 'w_kit_north');
    assert.equal(point.wall_side, 'south');
    assert.equal(point.along, 0.9005); // 2026-12-19 留白150随隔板东移
    assert.equal(point.face_offset, 0.04);
    const reference = referenceWallPoint(point);
    const { placement, diagnostic } = resolvePoint(point, baseMountHosts);
    assert.equal(diagnostic, undefined, `sock_gbath_robot: ${diagnostic ?? ''}`);
    assert.ok(placement && placement.kind === 'wall');
    assertXZ(placement, reference, 'sock_gbath_robot 解算结果须等于独立墙锚参考解');
  });

  it('手算锚点：挂载点 = 宿主 AABB 脸平面 + along + face_offset', () => {
    // 手算期望值见下列注释（算式与数值都在注释里，供人核对）；断言只验
    // 解算 == 独立参考解。
    // 2026-12-19 玄关柜面插座 night_living_mid 取消，挂载手算锚点改测岛台东柜挂载点；
    // sock_gateway 2026-12-20 已改门垛南脸 86 盒墙锚，挂载锚点随之改 net_gateway：
    // 宿主 ld.island_cabinet_e（0.40×0.465 @ (10.663,1.7825), rot180），east 脸 x=10.863；
    // along 0.16 自北端 minZ 1.55 向南 ⇒ z=1.71（2026-12-24 岛台北移 42.5mm 贴 w_kit_south 南脸）；
    // face_offset −0.02 ⇒ x=10.843。
    const living = pointById('net_gateway');
    const livingReference = referenceMountPoint(living.mount!, furnishingById(living.mount!.furniture_id));

    // 2026-12-09 业主裁定：night_corridor（挂餐边高柜起夜灯）已删除，改为客卫门旁带感应夜灯插座
    // sock_corridor_sensor_night（沿墙点位，不挂柜），本测试只剩 net_gateway 一条挂载传动断言。
    const anchors = [
      { point: living, reference: livingReference },
    ] as const;

    for (const anchor of anchors) {
      const { placement, diagnostic } = resolvePoint(anchor.point, baseMountHosts);
      assert.equal(diagnostic, undefined, `${anchor.point.id}: ${diagnostic ?? ''}`);
      assert.ok(placement && placement.kind === 'mount', `${anchor.point.id}: 必须解成挂载点位`);
      assertXZ(placement, anchor.reference, `${anchor.point.id} 解算结果须等于独立参考解`);
      assertXZ(placement.datum, anchor.reference.datum, `${anchor.point.id} 解算 datum`);
    }
  });

  it('手算锚点：挂墙家具中心 = 完成面 + wall_clearance + 半深', () => {
    // 手算期望值见下列注释（算式与数值都在注释里，供人核对）；断言只验
    // 解算 == 独立参考解。
    // gbath.vanity：墙线 x=7.20、west 侧 ⇒ 完成面 7.14；柜深 0.50、clearance 0 ⇒ 中心 x = 7.14−0.25 = 6.89；
    // along 0.405 自墙段北端 z=3.55 ⇒ z = 3.955。
    // mbath.mirror_cabinet：墙线 x=2.7755、west ⇒ 完成面 2.6505；深 0.14、clearance 0
    // ⇒ 中心 x = 2.7755−0.125−0.07 = 2.5805；along 0.745 自 z=−0.27 ⇒ z = 0.475。
    // （2026-12-02：通顶柜删除，同墙北段现存镜柜承接本锚点；旧通顶柜数
    // 墙线 x=2.60、完成面 2.54、深 0.565、clearance 0.015、along 2.51 自 z=1.10 ⇒
    // 中心 (2.2425, 3.61) 已随柜退役。）
    // gbath.mirror_cabinet：墙线 7.20、west ⇒ 中心 x = 7.20−0.06−0.14/2 = 7.07；z = 3.955。
    // gbath.towel_set：墙线 x=5.7504、east ⇒ 完成面 5.8154；rotation=90，配方深0.06、clearance 0.04 ⇒ 中心 x = 5.7504+0.065+0.04+0.06/2 = 5.8854；along 1.5925 自墙段北端 z=1.3575 ⇒ z = 2.95。（2026-12-07 落干区，配方包络纠偏后背面净距0.04m。）
    // 2026-12-11：mb.dressing_table 由墙锚改房间相对摆位（room + room_dx/room_dz），
    // 旧墙锚手算项（w_west_upper 修剪段 + east 法线 + clearance 0.14，中心 x=0.425）随裁定作废，
    // 从本墙锚手算清单移除；新 transform 由 master-bedroom-dressing.test.ts 单测覆盖。
    const anchorIds = [
      'gbath.vanity',
      'mbath.mirror_cabinet',
      'gbath.mirror_cabinet',
      'gbath.towel_set',
    ];
    for (const id of anchorIds) {
      const item = furnishingById(id);
      const reference = referenceWallFurniture(item);
      const { placement, diagnostic } = resolveFurniturePlacement(
        item as unknown as PlacementItem,
        furnitureWallSegments,
        baseFurnitureHosts,
      );
      assert.equal(diagnostic, undefined, `${id}: ${diagnostic ?? ''}`);
      assert.ok(placement, `${id}: 必须有摆位`);
      assertXZ(placement, reference, `${id} 解算结果须等于独立参考解`);
    }
  });

  it('手算锚点：独立墙锚家具（robot_dock 已移出台盆柜槽位）与绝对声明', () => {
    // 手算期望值见下列注释（算式与数值都在注释里，供人核对）；断言只验
    // 解算 == 独立参考解。
    // 2026-11-27 业主裁定：gbath.robot_dock 不再挂 gbath.vanity 的 robot_bay 槽位，
    // 改为独立墙锚家具落厨房西墙北段（w_vrv_east，wall_side east，along 0.87，rotation 90），
    // 解算口径与其它墙锚家具一致（referenceWallFurniture 独立参考解）。
    // 旧 robot_bay 槽位解算（宿主柜中心 (6.89,3.955)、rot270、0.69×0.50、仓宽 0.50、
    // 基站深 0.433 ⇒ (6.9235,3.860)）已随槽位作废，见 git 历史。
    const dock = resolveFurniturePlacement(
      furnishingById('gbath.robot_dock') as unknown as PlacementItem,
      furnitureWallSegments,
      baseFurnitureHosts,
    );
    assert.equal(dock.diagnostic, undefined, `robot_dock: ${dock.diagnostic ?? ''}`);
    assert.ok(dock.placement);
    assertXZ(dock.placement, referenceWallFurniture(furnishingById('gbath.robot_dock')), 'robot_dock 解算结果须等于独立参考解');

    // 绝对声明：解算器不得用任何派生量覆盖声明的 x/z。
    // sock_living_sofa_l 已不在此列：二阶段 Stage 2 起它改为 anchor 相对定位（见
    // tests/server/stage2-sofa-move.test.ts），不再是绝对点位；此处以 sock_living_table 补位。
    // 2026-11-28 地插方案落地：sock_living_table 已删，改以儿童房绝对地插 sock_child_desk 补位。
    for (const id of ['light_living_dome', 'sock_living_ac', 'drain_gbath_shower']) {
      const point = pointById(id);
      assert.ok(point.x !== undefined && point.z !== undefined, `${id}: 应为绝对点位`);
      const { placement, diagnostic } = resolvePoint(point, baseMountHosts);
      assert.equal(diagnostic, undefined, `${id}: ${diagnostic ?? ''}`);
      assert.deepEqual(placement, { kind: 'absolute', x: point.x, z: point.z }, `${id}: 绝对点位必须原样返回`);
    }
  });

  it('全量独立复算：87 沿墙点位 + 2 沿墙派生点位 + 挂载点位 + 35 挂墙家具 + 全部绝对家具逐条对照', () => {
    // 参考实现的墙几何来自 raw vertices + wall from/to；先证明它与生产 layout 的墙段一致，
    // 否则参考值与被测输入不是同一份声明，对照无意义。
    for (const wallId of referencedWallIds) {
      const raw = rawWalls.get(wallId);
      assert.ok(raw, `raw 墙索引缺 ${wallId}`);
      const resolved = resolvedLayout.walls.find((wall) => wall.id === wallId);
      assert.ok(resolved, `生产 layout 缺 ${wallId}`);
      const segments = resolved.segments?.length ? resolved.segments : [resolved];
      assert.equal(segments.length, 1, `${wallId}: 参考实现只覆盖单段直墙，而生产 layout 给了 ${segments.length} 段`);
      assertXZ({ x: segments[0].x1, z: segments[0].z1 }, { x: raw.x1, z: raw.z1 }, `${wallId} raw from 顶点`);
      assertXZ({ x: segments[0].x2, z: segments[0].z2 }, { x: raw.x2, z: raw.z2 }, `${wallId} raw to 顶点`);
    }

    let wallPoints = 0;
    for (const point of allRawPoints) {
      if (point.wall === undefined) continue;
      wallPoints += 1;
      const reference = referenceWallPoint(point);
      const { placement, diagnostic } = resolvePoint(point, baseMountHosts);
      assert.equal(diagnostic, undefined, `${point.id}: ${diagnostic ?? ''}`);
      assert.ok(placement && placement.kind === 'wall', `${point.id}: 必须解成沿墙点位`);
      assertXZ(placement, reference, `${point.id}`);
      assertXZ(placement.datum, reference.datum, `${point.id} datum`);
      assertXZ(placement.normal, reference.normal, `${point.id} normal`);
      assertClose(placement.offsetFromCenterline, reference.offset, `${point.id} offset`);
    }
    // 2026-11-17 Codex blocking（#260 第二轮）：两卫淋浴冷水进口由 wall+along 改为 along_host 派生，
    // 沿墙点位 81→79（派生 2 点见下节，解算仍须与独立参考解一致）。
    // 2026-11-27 业主裁定撤客卫电热毛巾架，删 sock_gbath_towel，沿墙点位 79→78。
    // 2026-12-02 机器人插座改家具锚点，沿墙点位 78→77；阳台墙排改 wall+along，沿墙点位 77→78。
    // 2026-12-03 口袋柜电器位锚点派生部件，不新增沿墙点位；儿童房开关/线控器最终贴墙做在
    // 衣柜东侧墙垛，仍计沿墙点位，挂载点位维持 2。
    // 2026-12-04 厨房零地插收口：purifier/island/dishwasher/robot 四点改墙锚，沿墙点位 80→84。
    // 2026-12-05 合并 balcony-basin 龙头/墙排两点，沿墙点位 81→83；飘窗补光新增 3 个墙控开关，83→86；厨房照明并线删 switch_kitchen_bay 与 sock_kitchen_east_counter，86→84。
    // 2026-12-05 走地整改（12-06 落地）：儿童房书桌插座与网口由绝对地插改西墙墙插 +2、新增 sock_waterbar_s1 墙插 +1，沿墙点位 84→87。
    // 2026-12-06 主卫环境灯开关挪位：新增主卫浴霸无线面板 switch_mbath_batheheater（w_mbath_south 南脸墙挂）+1，沿墙点位 87→88；
    // switch_mbath_ambient 本身只是换墙侧与沿位（北脸 along 2.24 → 南脸 along 0.82），数量不变。
    // 2026-12-06 浴霸线控面板追改：删无线面板、增 heater_panel_mbath / heater_panel_gbath 两个墙挂点，88→89（净 +1）。
    // 2026-12-11 业主裁定（电动窗帘先不装）：sock_master_curtain 由沿墙点位（wall=w_mb_east / along=3.61）
    // 改为盒内绝对点位（absolute，x=4.05 / z=8.84 / h=2.10，盒 curtain_box_master_bay_south 内靠东端），
    // 沿墙点位 90→89（绝对点位集合相应 +1）。
    // 2026-12-11 业主裁定（电动窗帘先不装，电源盒内预留）：sock_parent_curtain（书房，w_st_east_thick / along=1.175）
    // 与 sock_study_curtain（客房，w_be_west / along=4.25）也由沿墙改盒内绝对点位，沿墙点位 89→87。
    // 2026-12-14 业主裁定网络汇聚点进厨房导台柜：net_gateway / sock_gateway 由沿墙点位（w_st_east 东脸）
    // 改柜面挂载（ld.island_cabinet_e 东面，见下节挂载点位），沿墙点位 84→82。
    assert.equal(wallPoints, 87, '沿墙点位数量变化：2026-12-26 sock_foyer_sensor_night 沿墙（w_blk_north 南脸）→假墙西封头 ld.entry_furring_wall_cap_west 南脸挂载（业主裁定柱南面假墙、插座跟随新面），88→87；2026-12-20 sock_gateway 挂载→门垛南脸86盒墙锚 87→88；2026-12-19 v17 收口机器实算 90→87；2026-12-18台式烤箱专线挂载→东墙沿墙89→90；2026-12-17三段打散西墙北/南点+2删h2.0灯带点-1，88→89；2026-12-17 儿童房床头北侧两沿墙点 86→88；2026-12-17 业主裁定镜面光改镜柜面光，light_gbath_mirror/light_mbath_mirror 两镜柜背电源点沿墙 +2（客卫干区筒灯 light_gbath_dry 为吊顶位作废不计），84→86；2026-12-17 业主裁定补客卫门外开关 switch_gbath_light 沿墙 +1，83→84；2026-12-17 合并 #313 幕墙橱柜 sock_kitchen_purifier 沿墙→挂载 −1 与走廊夜灯合并删西端沿墙点 −1，85→83；上一态 84 = 2026-12-16 走廊夜灯合并，85→84；上一态 85 = 2026-12-16 业主裁定「弱电不走吊顶」主卧网口 net_master 由绝对吸顶位改东墙沿墙位，84→85；上一态 84 = 2026-12-16 业主裁定删 net_parent/net_study/net_child 三个沿墙网口，87→84；2026-12-16 删除退役沿墙点位 sock_living_robot / faucet_garden，89→87；2026-12-16 业主裁定新增东墙通用插座 sock_child_east，88→89；2026-12-16 业主裁定新增沿墙点位 switch_dining_entry（门边餐灯双控开关），87→88；2026-12-14 室内点位与开关：新增 3 只沿墙点 sock_corridor_west_sensor_night / sock_master_bath_exit_west / sock_master_entry_north +1 只由柜侧挂载改墙锚的 sock_kitchen_purifier（PUB-08），83→87；2026-12-14 合并客厅半去客厅化/玄关改造：sock_living_tv_east / net_living_east 两条沿墙点 +1、sock_living_tv_high 退场 −1，82→83；2026-12-14 业主裁定网络汇聚点进厨房导台柜（net_gateway / sock_gateway 沿墙→柜面挂载），84→82；此前 2026-12-11 业主裁定主卧电动窗帘电源改盒内绝对点位（sock_master_curtain 沿墙→absolute），90→89；同日 sock_parent_curtain / sock_study_curtain 改盒内绝对点位，89→87；此前 2026-12-10 床边对称性核查新增客房北床头沿墙开关 switch_guest_bed_n，89→90；再此前 2026-12-09 业主裁定删入户花园沿墙 sock_garden / switch_garden 两点，91→89；新增/删除点位必须同步更新本基准的覆盖口径');

    let derivedWallPoints = 0;
    for (const point of allRawPoints) {
      if (point.along_host === undefined) continue;
      derivedWallPoints += 1;
      const reference = referenceAlongHostPoint(point);
      const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, baseMountHosts, pointIndex);
      assert.equal(diagnostic, undefined, `${point.id}: ${diagnostic ?? ''}`);
      assert.ok(placement && placement.kind === 'wall', `${point.id}: 必须解成沿墙点位`);
      assertXZ(placement, reference, `${point.id}`);
      assertXZ(placement.datum, reference.datum, `${point.id} datum`);
      assertXZ(placement.normal, reference.normal, `${point.id} normal`);
      assertClose(placement.offsetFromCenterline, reference.offset, `${point.id} offset`);
    }
    assert.equal(derivedWallPoints, 2, '沿墙派生点位数量变化：新增/删除点位必须同步更新本基准的覆盖口径');

    let mountPoints = 0;
    for (const point of allRawPoints) {
      if (point.mount === undefined) continue;
      mountPoints += 1;
      const host = resolvedHostItem(point.mount!.furniture_id);
      const reference = referenceMountPoint(point.mount, host);
      const { placement, diagnostic } = resolvePoint(point, baseMountHosts);
      assert.equal(diagnostic, undefined, `${point.id}: ${diagnostic ?? ''}`);
      assert.ok(placement && placement.kind === 'mount', `${point.id}: 必须解成挂载点位`);
      assertXZ(placement, reference, `${point.id}`);
      assertXZ(placement.datum, reference.datum, `${point.id} datum`);
    }
    assert.equal(mountPoints, 6, '挂载点位数量变化：新增/删除点位必须同步更新本基准的覆盖口径'); // 2026-12-26 sock_foyer_sensor_night 改挂假墙西封头南脸 5→6（业主裁定柱南面假墙拉平、插座跟随新面）；2026-12-20 sock_gateway 挂载→墙锚 6→5；2026-12-16 幕墙橱柜方案 sock_kitchen_purifier 由北墙墙锚改挂东北柜北侧固定立板，7→8；2026-12-14 业主裁定 PUB-08：sock_kitchen_purifier 由东北柜侧板 mount 改墙锚 w_kit_north（挂载→沿墙），8→7；2026-12-05 烟道建模：新增 duct_kitchen_hood_outlet 挂载烟机顶，5→6；2026-12-14 业主裁定网络汇聚点进厨房导台柜：net_gateway / sock_gateway 由沿墙改柜面挂载 ld.island_cabinet_e 东面，5→7；同日业主裁定装垃圾处理器，新增水槽柜内带开关五孔 sock_kitchen_disposer（挂 kitchen.cabinet_run_north_west 东侧板），7→8

    let wallFurniture = 0;
    for (const item of allRawFurnishings) {
      if (item.wall === undefined) continue;
      wallFurniture += 1;
      const reference = referenceWallFurniture(item);
      const { placement, diagnostic } = resolveFurniturePlacement(
        item as unknown as PlacementItem,
        furnitureWallSegments,
        baseFurnitureHosts,
      );
      assert.equal(diagnostic, undefined, `${item.id}: ${diagnostic ?? ''}`);
      assert.ok(placement, `${item.id}: 必须有摆位`);
      assertXZ(placement, reference, `${item.id}`);
    }
    // 集成合并：Tier 1 计 17 件，Tier 2 本批新增 3 件墙锚家具（bnw.wardrobe_180、bnw.desk、ld.fridge），
    // 两批无重叠，合计 20 件；2026-11-27 干湿分离放弃：gbath.robot_dock 由槽位挂载改为独立墙锚
    // （厨房西墙北段 w_vrv_east，2026-11-27 业主裁定由主走廊北墙 w_nw_south 改锚至此），墙锚家具 +1，合计 21 件；
    // 2026-11-30 阶段 2 重标：bese.wardrobe_180 改锚北墙 +1、gbath.towel_set 挂墙 +1、gbath.heated_towel_rack 移除 −1，净 +1，合计 22 件；逐件对照循环是数据驱动的，本行只更新覆盖口径。
    // 2026-12-02：通顶柜删除（−1），新增主卧北墙衣柜 2 段（w_mbath_south 南脸）+ 主卫镜柜
    // （w_mbath_east 西脸）+ 马桶后半高柜（w_mbath_south 北脸）（+4），净 +3，合计 25 件。
    // 2026-12-02 晚：北墙衣柜 2 段按拆改拆除（−2），新增主卫东墙西脸单段衣柜（+1），净 −1，合计 24 件。
    // 2026-12-02 热水器由绝对坐标改墙锚（+1），合计 25 件。
    // 2026-12-03 独立电器柜恢复并移至西墙 w_vrv_east 墙锚，挂墙家具 25→26。
    // 2026-12-04 迭代 mbath-vanity-extend-south：删南墙半高柜 mbath.toilet_half_height_cabinet
    // （带 wall: w_mbath_south 锚的落地件），挂墙家具 26→25。
    // 2026-12-04 厨房东墙拆出烤箱柜、西墙电器柜改矮柜，两件均墙锚，挂墙家具 25→26。
    // 2026-12-05 迭代 balcony-basin：阳台东南角小洗手盆 balcony.basin（vanity，vanity_layout 宽深）墙锚 w_balc_south 北脸，挂墙家具 26→27。
    // 2026-12-11：mb.dressing_table 由墙锚改房间相对摆位，墙锚家具 27→26。
    // 2026-12-12：新增三斗柜 mb.dressing_cabinet 当南床头柜（墙锚 w_mb_east 西脸、along 3.45），挂墙家具 26→27。
    // 2026-12-12 业主裁定梳妆台坐东朝西：mb.dressing_table 由房间相对摆位改回墙锚 w_mb_east 西脸（along 3.40），
    // 挂墙家具 27→28；两件均走数据驱动的 referenceWallFurniture 独立复算（非字面量断言）。
    // 2026-12-16 厨房 A 方案：删东墙两段吊柜 kitchen.cabinet_wall_north / kitchen.cabinet_wall_south（顶层 wall 锚，−2），
    // 新增北墙烤箱柜 kitchen.cabinet_run_north_oven（wall: w_kit_north，+1），33→32；烟机吊柜带 kitchen.cabinet_hood_band 走
    // anchor.source=furniture_wall（嵌套 anchor，不是顶层 wall 锚），不计入本口径。
    assert.equal(wallFurniture, 35, // 2026-12-26客房开放格柜bese.wardrobe_niche挂墙+1（合并同步）
        '挂墙家具数量变化：2026-12-19 v17 机器实算 32→36；2026-12-16 厨房 A 方案：删东墙两段吊柜 −2、新增北墙烤箱柜 +1，33→32（烟机吊柜带为 anchor.source=furniture_wall 不计）；2026-12-14 合并客厅半去客厅化/玄关改造：ld.art_vertical_east 与两块洞洞板改顶层 wall/wall_side/along 定位，多认 3 件，30→33；2026-12-12 梳妆桌改墙锚 w_mb_east、三斗柜墙锚，27→28；2026-12-13 合并 landing 后梳妆桌/凳/三斗柜口径再核，28→30；新增/删除对象必须同步更新本基准的覆盖口径');

    let absoluteFurniture = 0;
    for (const item of allRawFurnishings) {
      if (item.wall !== undefined || item.mount !== undefined || item.anchor !== undefined) continue;
      if (item.x === undefined || item.z === undefined) continue; // count-only：无平面几何
      absoluteFurniture += 1;
      const { placement, diagnostic } = resolveFurniturePlacement(
        item as unknown as PlacementItem,
        furnitureWallSegments,
        baseFurnitureHosts,
      );
      assert.equal(diagnostic, undefined, `${item.id}: ${diagnostic ?? ''}`);
      assert.ok(placement, `${item.id}: 必须有摆位`);
      assertXZ(placement, { x: item.x, z: item.z }, `${item.id}: 绝对声明必须原样解出`);
    }
    assert.ok(absoluteFurniture > 0, '绝对家具一件都没检查到：遍历口径有问题');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * 2) 移墙跟随：墙动 → 挂它的点位/家具跟着动，别墙不动
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** 用 raw 墙段造一份只改目标墙的 PointWall 索引（其余墙原样）。 */
function pointWallsWith(wallId: string, segment: { x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: string }): Map<string, PointWall> {
  const result = new Map<string, PointWall>();
  for (const [id, wall] of pointWalls) {
    result.set(id, {
      segments: [id === wallId ? segment : wall.segments[0]],
      ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}),
      // 2026-11-29 阶段 1：thickness 同路透传（替身墙段自带声明时优先；替身只挪几何、
      // 不换墙时沿用原墙声明——平移测试的段对象不带 thickness）。
      ...(((id === wallId ? segment.thickness : undefined) ?? wall.thickness) !== undefined
        ? { thickness: ((id === wallId ? segment.thickness : undefined) ?? wall.thickness) as number }
        : {}),
    });
  }
  return result;
}

/** 用 raw 墙段造一份只改目标墙的家具墙索引。 */
function furnitureWallsWith(wallId: string, segment: WallLike): Map<string, WallLike[]> {
  const result = new Map<string, WallLike[]>();
  for (const [id, segments] of furnitureWallSegments) {
    result.set(id, id === wallId ? [segment] : segments);
  }
  return result;
}

describe('移墙跟随（issue #192 第 2 项）', () => {
  it('墙段整体平移 0.10m：本墙点位跟走，别墙点位不动', () => {
    // 2026-12-03：台盆插座随台盆移客卫东墙 w_gbath_east。
    // 原 (7.4005,1.3575)→(7.4005,4.0975)；整段东移 0.10 ⇒
    // (7.5005,1.3575)→(7.5005,4.0975)。
    const moved = { x1: 7.5005, z1: 1.3575, x2: 7.5005, z2: 4.0975 };
    const walls = pointWallsWith('w_gbath_east', moved);

    const before = resolvePoint(pointById('sock_gbath_vanity'), baseMountHosts);
    const after = resolvePoint(pointById('sock_gbath_vanity'), baseMountHosts, walls);
    assert.ok(before.placement && before.placement.kind === 'wall');
    assert.ok(after.placement && after.placement.kind === 'wall');
    assertXZ(after.placement, { x: before.placement.x + 0.10, z: before.placement.z }, '本墙点位随墙平移');
    assertXZ(after.placement.datum, { x: before.placement.datum.x + 0.10, z: before.placement.datum.z }, 'datum 随墙平移');

    // 对照：另一面墙上的点位在同一个 walls 索引里不动（证明不是「所有点位都跟着变」）。
    const controlBefore = resolvePoint(pointById('switch_child_bed'), baseMountHosts);
    const controlAfter = resolvePoint(pointById('switch_child_bed'), baseMountHosts, walls);
    assert.ok(controlBefore.placement && controlBefore.placement.kind === 'wall');
    assert.ok(controlAfter.placement && controlAfter.placement.kind === 'wall');
    assertXZ(controlAfter.placement, { x: controlBefore.placement.x, z: controlBefore.placement.z }, '别墙点位不动');
  });

  it('墙段起点沿墙轴平移 0.10m：along 从新起点量，点位沿墙向跟走、法向不变', () => {
    // 墙段保持方向与长度，仅把起点/终点同时沿 +z 平移 0.10。
    // 2026-12-03：宿主墙 w_gbath_east 原 (7.4005,1.3575)→(7.4005,4.0975)。
    const moved = { x1: 7.4005, z1: 1.4575, x2: 7.4005, z2: 4.1975 };
    const walls = pointWallsWith('w_gbath_east', moved);
    const before = resolvePoint(pointById('sock_gbath_vanity'), baseMountHosts);
    const after = resolvePoint(pointById('sock_gbath_vanity'), baseMountHosts, walls);
    assert.ok(before.placement && before.placement.kind === 'wall');
    assert.ok(after.placement && after.placement.kind === 'wall');
    assertXZ(after.placement, { x: before.placement.x, z: before.placement.z + 0.10 }, 'along 起点随墙段起点');
  });

  it('挂墙家具随宿主墙平移；别墙家具不动（robot_dock 已独立墙锚，不再是台盆柜挂载子件）', () => {
    // 2026-12-03：vanity/mirror 随 w_gbath_east；robot_dock 锚 w_kit_north。
    // 东墙原 (7.4005,1.3575)→(7.4005,4.0975)；整段东移 0.10 ⇒
    // (7.5005,1.3575)→(7.5005,4.0975)。
    // 替身段须自带 thickness/line_datum（阶段 1 起按墙解算完成面，缺声明即 fail-closed）。
    const moved = { x1: 7.5005, z1: 1.3575, x2: 7.5005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' as const };
    const walls = furnitureWallsWith('w_gbath_east', moved);

    const vanityBefore = resolveFurniturePlacement(furnishingById('gbath.vanity') as unknown as PlacementItem, furnitureWallSegments, baseFurnitureHosts);
    const vanityAfter = resolveFurniturePlacement(furnishingById('gbath.vanity') as unknown as PlacementItem, walls, baseFurnitureHosts);
    assert.ok(vanityBefore.placement && vanityAfter.placement);
    assertXZ(vanityAfter.placement, { x: vanityBefore.placement.x + 0.10, z: vanityBefore.placement.z }, 'gbath.vanity 随墙');

    const mirrorBefore = resolveFurniturePlacement(furnishingById('gbath.mirror_cabinet') as unknown as PlacementItem, furnitureWallSegments, baseFurnitureHosts);
    const mirrorAfter = resolveFurniturePlacement(furnishingById('gbath.mirror_cabinet') as unknown as PlacementItem, walls, baseFurnitureHosts);
    assert.ok(mirrorBefore.placement && mirrorAfter.placement);
    assertXZ(mirrorAfter.placement, { x: mirrorBefore.placement.x + 0.10, z: mirrorBefore.placement.z }, 'gbath.mirror_cabinet 随墙');

    // robot_dock 不挂南墙：移南墙时它不动。
    const dockBefore = resolveFurniturePlacement(furnishingById('gbath.robot_dock') as unknown as PlacementItem, furnitureWallSegments, baseFurnitureHosts);
    const dockAfter = resolveFurniturePlacement(furnishingById('gbath.robot_dock') as unknown as PlacementItem, walls, baseFurnitureHosts);
    assert.ok(dockBefore.placement && dockAfter.placement);
    assertXZ(dockAfter.placement, { x: dockBefore.placement.x, z: dockBefore.placement.z }, 'robot_dock 不随台盆柜墙');

    // robot_dock 随自己的墙（厨房北墙 w_kit_north）东移 0.10。
    // 2026-12-03 冻结：dock 锚 w_kit_north（沿位 1.0195、clearance 0.127），
    // 本对照使用 w_kit_north（中线 z=−1.315、厚 0.38）东移 0.10。
    const kitchenMoved = { x1: 7.5005, z1: -1.315, x2: 11.0855, z2: -1.315, thickness: 0.38, line_datum: 'centerline' as const };
    const kitchenWalls = furnitureWallsWith('w_kit_north', kitchenMoved);
    const dockKitchenAfter = resolveFurniturePlacement(furnishingById('gbath.robot_dock') as unknown as PlacementItem, kitchenWalls, baseFurnitureHosts);
    assert.ok(dockKitchenAfter.placement);
    assertXZ(dockKitchenAfter.placement, { x: dockBefore.placement.x + 0.10, z: dockBefore.placement.z }, 'robot_dock 随厨房西墙');

    // 对照：另一面墙（w_mbath_east）上的家具不动。
    // 2026-12-02：通顶柜删除，对照件改锚同墙现存镜柜 mbath.mirror_cabinet。
    const controlBefore = resolveFurniturePlacement(furnishingById('mbath.mirror_cabinet') as unknown as PlacementItem, furnitureWallSegments, baseFurnitureHosts);
    const controlAfter = resolveFurniturePlacement(furnishingById('mbath.mirror_cabinet') as unknown as PlacementItem, walls, baseFurnitureHosts);
    assert.ok(controlBefore.placement && controlAfter.placement);
    assertXZ(controlAfter.placement, { x: controlBefore.placement.x, z: controlBefore.placement.z }, '别墙家具不动');
  });

  it('墙段反向声明（起点终点互换）后 along 仍从新起点顶点量，世界位置随之镜像', () => {
    // 反向后 (7.4005,4.0975)→(7.4005,1.3575)：切向 −z；along 2.0625 自新起点向北 ⇒ datum z = 2.035。
    // 期望值由反向后的墙段 + 点位声明当轮算出（与参考实现同口径的向量运算）。
    // 2026-12-03：宿主墙为客卫东墙 w_gbath_east（厚 0.215，sock_gbath_vanity along 2.0625）。
    const reversed = { id: 'w_gbath_east', x1: 7.4005, z1: 4.0975, x2: 7.4005, z2: 1.3575, thickness: 0.215, line_datum: 'centerline' };
    const walls = pointWallsWith('w_gbath_east', reversed);
    const point = pointById('sock_gbath_vanity');
    const after = resolvePoint(point, baseMountHosts, walls);
    assert.ok(after.placement && after.placement.kind === 'wall');
    const dx = reversed.x2 - reversed.x1;
    const dz = reversed.z2 - reversed.z1;
    const length = Math.hypot(dx, dz);
    const tangent = { x: dx / length, z: dz / length };
    const datum = { x: reversed.x1 + tangent.x * point.along!, z: reversed.z1 + tangent.z * point.along! };
    const normal = wallNormal(tangent, point.wall_side!);
    const offset = referenceFaceDistance(reversed, point.wall_side!) + (point.face_offset ?? 0);
    const expected = { x: datum.x + normal.x * offset, z: datum.z + normal.z * offset };
    assertXZ(after.placement, expected, '反向墙的解算位置须等于独立复算');
    assertXZ(after.placement.datum, datum, 'along 自新起点量');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * 3) 柜宽变化：挂它的点、槽位子件、派生分割量、MEP 算量跟着走
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('柜宽变化（issue #192 第 3 项）', () => {
  it('导台东柜宽度 0.40→0.80：东脸挂载点随东脸平面东移，沿脸坐标不动', () => {
    // 2026-12-19 night_living_mid 取消后改测岛台东柜挂载点；sock_gateway 2026-12-20
    // 已改墙锚，改测 net_gateway / ld.island_cabinet_e：
    // width 沿世界 x 向，中心不变、width 0.40→0.80 ⇒ east 脸 x 10.863→11.063，
    // 挂载点 x 跟走 +0.20；along 沿 z 向、与 width 无关 ⇒ z 不变。
    const newWidth = 0.80;
    const point = pointById('net_gateway');
    const before = resolvePoint(point, baseMountHosts);
    const after = resolvePoint(point, mountHostsWithWidth('ld.island_cabinet_e', newWidth));
    assert.ok(before.placement && before.placement.kind === 'mount');
    assert.ok(after.placement && after.placement.kind === 'mount');
    const oldWidth = referenceDims(furnishingById('ld.island_cabinet_e')).width;
    const expectedShift = (newWidth - oldWidth) / 2;
    assertClose(after.placement.x - before.placement.x, expectedShift, '东脸平面 x 跟走半个变宽量');
    assertClose(after.placement.z - before.placement.z, 0, '沿脸轴 z 不变');

    // 全量独立复算：改宽后的宿主索引值 = 参考 AABB 重算值。
    const host = { ...furnishingById('ld.island_cabinet_e'), width: newWidth };
    const reference = referenceMountPoint(point.mount!, host);
    assertXZ(after.placement, reference, '变窄后与独立参考解一致');
  });

  it('台盆柜宽度 0.69→0.61：派生抽屉宽跟着走（robot_bay 槽位已随干湿分离放弃作废）', () => {
    // 2026-11-27：gbath.robot_dock 不再挂 vanity 的 robot_bay 槽位，改宽不再带动 dock；
    // 本测试只验派生分割量与宿主中心不变式。
    // 柜中心由墙锚决定，与柜宽无关（沿墙 along 指柜中心），所以宿主中心不变 (7.025,3.43)。
    // width 0.69：抽屉宽 = 0.69−0.50 = 0.190；width 0.61：抽屉宽 = 0.61−0.50 = 0.110。
    // 手算值见上行注释，供人核对；断言只验前后不变式与派生规则。
    const newWidth = 0.61;
    const items = cloneFurnishings();
    const vanity = items.find((item) => item.id === 'gbath.vanity');
    assert.ok(vanity && vanity.vanity_layout);
    const originalWidth = vanity.vanity_layout.width;
    const robotBayWidth = vanity.vanity_layout.robot_bay_width;

    const beforeHosts = hostIndex(items);
    const beforeVanity = resolveFurniturePlacement(vanity as unknown as PlacementItem, furnitureWallSegments, beforeHosts);
    assert.ok(beforeVanity.placement);

    vanity.vanity_layout.width = newWidth;
    const afterHosts = hostIndex(items);
    const afterVanity = resolveFurniturePlacement(vanity as unknown as PlacementItem, furnitureWallSegments, afterHosts);
    assert.equal(afterVanity.diagnostic, undefined, `vanity: ${afterVanity.diagnostic ?? ''}`);
    assert.ok(afterVanity.placement);
    // 宿主中心由墙锚（along 指柜中心）决定，与柜宽无关 ⇒ 改宽前后中心不变。
    assertXZ(afterVanity.placement, beforeVanity.placement, '宿主中心不随宽度变（along 指中心）');

    // 派生分割量：抽屉宽 = width − robot_bay_width（剩余尺寸算出，不声明）。
    const beforeLayout = resolveVanityLayout(vanity.vanity_layout === undefined ? undefined : { ...vanity.vanity_layout, width: originalWidth });
    assert.ok(beforeLayout.ok);
    assertClose(beforeLayout.layout.drawer_width, originalWidth - robotBayWidth, '改宽前抽屉宽 = 柜宽 − 仓宽');
    const afterLayout = resolveVanityLayout(vanity.vanity_layout);
    assert.ok(afterLayout.ok);
    assertClose(afterLayout.layout.drawer_width, newWidth - robotBayWidth, '改宽后抽屉宽 = 柜宽 − 仓宽');
  });

  it('导台东柜变宽后 MEP 算量（drawnM）按端点位移的几何增量跟着走', () => {
    // 算量链：柜宽 → 挂载点 net_gateway → 路由 weak-floor-gateway 的 to 端点
    // → routeLength → shared/mep-takeoff 的 conduit.drawnM。
    // sock_gateway 2026-12-20 已改门垛南脸 86 盒墙锚（strong-floor-living-gateway
    // 端点不再随柜宽动），本案例改测同宿主唯一挂载点 net_gateway 的弱电线：
    // via 为 z 向轴跑至 1.82（固定）→ 落垫层 → x 向轴跑至 to.x → z 向至 to.z →
    // vertical_to 竖升 to_height=0.50。柜宽 0.40→0.80 后东脸东移 0.20、端点
    // x 跟走 +0.20，x 向轴跑段段长按折点位置重算（见下），其余段不变；全屋只有该路由端点位移，
    // drawnM 增量必须恰好等于这段几何增量。
    // 手算值见上行注释，供人核对；断言只验派生规则（端点 == 当轮解出的挂载点、
    // 末 via 标高 == to_height、增量 == 挂载点位移、末 via 与 to 端点重合）。
    const rules = readYaml(MEP_RULES_PATH) as MepTakeoffRules;
    const coordination = parseMepCoordination(readFileSync(COORDINATION_PATH, 'utf8'));
    const topology = readYaml(TOPOLOGY_PATH) as {
      circuits: TakeoffCircuit[];
      controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
    };
    const hvac = readYaml(HVAC_PATH) as { plans: unknown[] };
    const ceiling = readYaml(CEILING_PATH) as unknown[];

    const runTakeoff = (hosts: ReadonlyMap<string, PointMountHost>) => {
      const sources = endpointSourcesFromFacts({
        electrical: electricalDecl as never[],
        plumbing: plumbingDecl as never[],
        ceiling: ceiling as never[],
        hvac: hvac as never,
      }, pointWalls, hosts);
      const resolution = resolveMepRoutes(coordination, sources);
      const takeoff = computeMepTakeoff({
        electrical: electricalDecl as never[],
        plumbing: plumbingDecl as never[],
        circuits: topology.circuits,
        controls: topology.controls ?? [],
        routes: coordination.routes,
        resolution,
        rules,
      });
      return { takeoff, resolution };
    };

    const before = runTakeoff(baseMountHosts);
    const after = runTakeoff(mountHostsWithWidth('ld.island_cabinet_e', 0.80));

    const routeId = 'weak-floor-gateway';
    const routeDecl = coordination.routes.find((route) => route.id === routeId);
    assert.ok(routeDecl, `${routeId} 必须仍在声明的路由表里`);
    const routeBefore = before.resolution.routes.find((entry) => entry.route.id === routeId);
    const routeAfter = after.resolution.routes.find((entry) => entry.route.id === routeId);
    assert.ok(routeBefore?.to && routeAfter?.to, `${routeId} 必须解析出端点`);

    // 路由端点就是当轮解出的挂载点 net_gateway（改宽前后各解一次）。
    const mountBefore = resolvePoint(pointById('net_gateway'), baseMountHosts);
    const mountAfter = resolvePoint(pointById('net_gateway'), mountHostsWithWidth('ld.island_cabinet_e', 0.80));
    assert.ok(mountBefore.placement && mountAfter.placement);
    assertXZ(routeBefore.to, mountBefore.placement, `${routeId} 改宽前路由端点 == 挂载点`);
    assertXZ(routeAfter.to, mountAfter.placement, `${routeId} 改宽后路由端点 == 挂载点`);

    // 末 via 是 vertical_to 的起升前落点：标高须等于 to_height；平面末段允许 ≤1mm 量化 + 设备接线段。
    const lastVia = routeBefore.viaPoints[routeBefore.viaPoints.length - 1]!;
    assertClose(lastVia.y ?? NaN, routeDecl.to_height as number, `${routeId} 末 via 标高 == to_height`);
    const lastViaAfter = routeAfter.viaPoints[routeAfter.viaPoints.length - 1]!;
    assertClose(lastViaAfter.y ?? NaN, routeDecl.to_height as number, `${routeId} 改宽后末 via 标高 == to_height`);

    // 起点与 via 折点固定、只有末端挂载点随柜宽移动：x 向轴跑段自折点 x=10.9255
    // 至 to.x，改宽前西行 |10.843−10.9255|=0.0825、改宽后东行 |11.043−10.9255|=0.1175，
    // 路线长度净增 0.035（折点在端点东侧，增量不等于挂载点位移 0.20，须按段长差算），
    // 算量 drawnM 同幅跟随。
    const routeLength = (points: Array<{ x: number; y?: number; z: number }>) => points.slice(1).reduce(
      (sum, point, index) => sum + Math.hypot(point.x - points[index].x, (point.y ?? 0) - (points[index].y ?? 0), point.z - points[index].z), 0,
    );
    const routeDelta = routeLength(routeAfter.points) - routeLength(routeBefore.points);
    const foldX = 10.9255; // via z 向轴跑段落点 x（弱电箱东侧固定折点，不随柜宽动）
    const expectedRouteDelta = Math.abs(mountAfter.placement.x - foldX) - Math.abs(mountBefore.placement.x - foldX);
    assertClose(routeDelta, expectedRouteDelta, `${routeId} 长度增量 == x 向轴跑段段长差`, 0.001);
    // 同宿主 sock_gateway 已是墙锚、其强电线端点不动，drawnM 增量只计本弱电线。
    assertClose(after.takeoff.conduit.drawnM - before.takeoff.conduit.drawnM, routeDelta, 'drawnM 增量 == weak-floor-gateway 长度增量', 0.001);
    assert.ok(routeDelta > 0, '本案例的算量增量必须为正（否则测试证明不了「跟着走」）');

    // 2026-12-09 night_corridor 已删除（改带感应夜灯插座）；sock_gateway 2026-12-20 改墙锚后反向对照由 net_gateway 承担
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * 4) ID 对重排稳定：同房间重排家具，id 不变则关联不漂
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('ID 对重排稳定（issue #192 第 4 项）', () => {
  const reorderedRooms = ['guest_bath', 'living_dining'] as const;

  it('同房间数组逆序后：宿主索引、逐件摆位、挂载点解算全部不变', () => {
    const byRoom = houseDecl.furnishings ?? {};
    const before = Object.values(byRoom).flat();
    const reorderedByRoom = new Map<string, FurnishingItem[]>();
    for (const [roomId, items] of Object.entries(byRoom)) {
      reorderedByRoom.set(roomId, reorderedRooms.includes(roomId as never) ? [...items].reverse() : [...items]);
    }
    const after = [...reorderedByRoom.values()].flat();

    let orderChanges = 0;
    for (const roomId of Object.keys(byRoom)) {
      const originalOrder = byRoom[roomId].map((item) => item.id);
      const reorderedOrder = reorderedByRoom.get(roomId)!.map((item) => item.id);
      if (reorderedRooms.includes(roomId as never) && JSON.stringify(originalOrder) !== JSON.stringify(reorderedOrder)) {
        orderChanges += 1;
      } else if (!reorderedRooms.includes(roomId as never)) {
        assert.deepEqual(reorderedOrder, originalOrder, `${roomId}: 未点名的房间不应被改动`);
      }
    }
    assert.ok(orderChanges > 0, '重排必须真的发生（否则本用例证明不了稳定性）');

    const beforeHosts = hostIndex(before);
    const afterHosts = hostIndex(after);
    assert.deepEqual([...afterHosts.keys()].sort(), [...beforeHosts.keys()].sort(), '宿主索引键（稳定 id）不变');

    const beforeMountHosts = mountHostIndex(before);
    const afterMountHosts = mountHostIndex(after);
    assert.deepEqual(
      [...afterMountHosts.entries()].sort(([a], [b]) => a.localeCompare(b)),
      [...beforeMountHosts.entries()].sort(([a], [b]) => a.localeCompare(b)),
      '挂载宿主索引（id → 宿主几何）不变',
    );

    for (const item of before) {
      if (item.id === undefined) continue;
      const beforeResolution = resolveFurniturePlacement(item as unknown as PlacementItem, furnitureWallSegments, beforeHosts);
      const afterResolution = resolveFurniturePlacement(item as unknown as PlacementItem, furnitureWallSegments, afterHosts);
      assert.deepEqual(afterResolution, beforeResolution, `${item.id}: 重排后摆位解漂移`);
    }

    for (const id of ['net_gateway']) { // 2026-12-19 night_living_mid 已删、sock_gateway 12-20 改墙锚，改测导台柜挂载点 net_gateway
      const point = pointById(id);
      const beforeResolution = resolvePoint(point, beforeMountHosts);
      const afterResolution = resolvePoint(point, afterMountHosts);
      assert.deepEqual(afterResolution, beforeResolution, `${id}: 重排后挂载点解算漂移`);
    }

    const dockBefore = resolveFurniturePlacement(furnishingById('gbath.robot_dock') as unknown as PlacementItem, furnitureWallSegments, beforeHosts);
    const dockAfter = resolveFurniturePlacement(furnishingById('gbath.robot_dock') as unknown as PlacementItem, furnitureWallSegments, afterHosts);
    assert.deepEqual(dockAfter, dockBefore, 'gbath.robot_dock: 重排后槽位解漂移');
  });

  it('稳定 id 与关联通道在重排后不变；sourceIndex 只作溯源', () => {
    const before = collectDeclaredFurnitureIds(houseDecl.furnishings ?? {});
    const after = collectDeclaredFurnitureIds(houseDecl.furnishings === undefined ? {} : Object.fromEntries(
      Object.entries(houseDecl.furnishings).map(([roomId, items]) => [
        roomId,
        reorderedRooms.includes(roomId as never) ? [...items].reverse() : items,
      ]),
    ));

    const normalize = (entries: ReturnType<typeof collectDeclaredFurnitureIds>) =>
      entries
        .map(({ id, roomId, type, placement, mountHost }) => ({ id, roomId, type, placement, mountHost }))
        .sort((a, b) => `${a.roomId}/${a.id}`.localeCompare(`${b.roomId}/${b.id}`));
    assert.deepEqual(normalize(after), normalize(before), 'id / 房间 / 类型 / 摆位种类 / 宿主引用不随重排变化');

    // sourceIndex 是唯一允许变化的字段（数组下标只作溯源，不参与关联）。
    const indexOf = (entries: ReturnType<typeof collectDeclaredFurnitureIds>) =>
      new Map(entries.map((entry) => [entry.id, entry.sourceIndex]));
    const beforeIndex = indexOf(before);
    const afterIndex = indexOf(after);
    for (const entry of before) {
      assert.equal(beforeIndex.get(entry.id), entry.sourceIndex);
      if (reorderedRooms.includes(entry.roomId as never)) {
        const items = houseDecl.furnishings![entry.roomId];
        const newIndex = items.length - 1 - entry.sourceIndex;
        assert.equal(afterIndex.get(entry.id), newIndex, `${entry.id}: 逆序后 sourceIndex 应镜像（证明重排生效）`);
      } else {
        assert.equal(afterIndex.get(entry.id), entry.sourceIndex, `${entry.id}: 未重排房间 sourceIndex 不变`);
      }
    }

    // runtime object id：带声明 id 的条目，id 必须直接来自声明，与数组位置无关。
    for (const [roomId, items] of Object.entries(houseDecl.furnishings ?? {})) {
      items.forEach((item, index) => {
        if (item.id === undefined) return;
        assert.equal(furnitureObjectId(roomId, item, index), item.id, `${item.id}: runtime id 不得由数组下标派生`);
      });
    }

    assert.deepEqual(findDuplicateFurnitureIds(houseDecl.furnishings ?? {}), [], '重排前后都不该出现重复 id');
  });

  it('关联确实按 id 而非位置：改掉宿主 id 只让挂它的点诊断，其余不动', () => {
    const items = cloneFurnishings().map((item) => (
      item.id === 'ld.island_cabinet_e'
        ? { ...item, id: 'ld.island_cabinet_e_renamed' }
        : item
    ));
    const hosts = mountHostIndex(items);

    const broken = resolvePoint(pointById('net_gateway'), hosts); // sock_gateway 已改墙锚，挂宿主的点是 net_gateway
    assert.equal(broken.placement, null, '宿主 id 改掉后挂载点必须解不出来');
    assert.match(broken.diagnostic ?? '', /不在家具宿主索引或未放置/, '断引用必须显形为诊断');

    // 2026-12-09 night_corridor 已删除（改沿墙插座 sock_corridor_sensor_night），不再有「不相关挂载点」需对照；
    // 其余挂载点（如 duct_kitchen_hood_outlet）在本用例中不受宿主 id 改名影响，由上面全量复算覆盖。

    const dock = resolveFurniturePlacement(
      furnishingById('gbath.robot_dock') as unknown as PlacementItem,
      furnitureWallSegments,
      hostIndex(items),
    );
    assert.equal(dock.diagnostic, undefined, `不相关的槽位子件不得受影响：${dock.diagnostic ?? ''}`);
    assert.ok(dock.placement);
    // 不相关的槽位子件：与改名前基线解算逐项一致（无变化规则，不钉坐标）。
    const dockBaseline = resolveFurniturePlacement(
      furnishingById('gbath.robot_dock') as unknown as PlacementItem,
      furnitureWallSegments,
      baseFurnitureHosts,
    );
    assert.deepEqual(dock, dockBaseline, '不相关的槽位子件解算不变');

    // 同一份断引用在重排后仍是同一条诊断（按 id 绑定，与数组位置无关）。
    const reorderedItems = [...items];
    const reorderedHosts = mountHostIndex(reorderedItems.reverse());
    const brokenAfterReorder = resolvePoint(pointById('net_gateway'), reorderedHosts);
    assert.equal(brokenAfterReorder.placement, null);
    assert.match(brokenAfterReorder.diagnostic ?? '', /不在家具宿主索引或未放置/);
  });
});
