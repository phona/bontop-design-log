// verify-data-consistency.ts
// 数据漂移防线（单一权威源 = config/layout/model-geometry.yaml）：
//  A. house.yaml rooms 的 width/length/area 为镜像字段，须与模型 bbox/圆角面积一致；
//  B. house.yaml gift_areas 的 expected_centroid 须与模型 room/platform bbox 中心一致；
//  C. electrical/plumbing 点位声明的 wall 段须包含其 x/z 坐标（容差 0.15m）。
// 量房修正时只改 model-geometry.yaml，再跑 verify:all，本脚本会列出需同步的镜像字段与点位。
import * as fs from 'fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { tangentArc } from '../../../shared/arc.js';
import { roundedPolygonArea } from '../../../shared/polygon-area.js';
import { suppressedWallIdSet } from '../../../shared/suppression.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { lintPointDuctExclusions } from '../../../shared/point-duct-exclusion.js';
import {
  checkWallPointPlacements,
  formatPlacementIssue,
  placementIssueCounts,
  type PlacementItem,
  type PlacementWall,
} from '../placement/verify-point-placement.js';

type Pt = { x: number; z: number; radius?: number };

const load = (p: string): any => yaml.load(fs.readFileSync(p, 'utf8'));

const mg = load('config/layout/model-geometry.yaml');
const house = load('config/house.yaml');
const elec = (load('config/electrical.yaml') ?? []) as any[];
const plumb = (load('config/plumbing.yaml') ?? []) as any[];

let fails = 0;
let warns = 0;
const fail = (m: string) => { fails++; console.log('FAIL', m); };
const warn = (m: string) => { warns++; console.log('WARN', m); };

function checkUniqueIds(items: unknown, label: string): void {
  if (!Array.isArray(items)) {
    fail(`${label} 必须是数组`);
    return;
  }
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    const id = item && typeof item === 'object' && 'id' in item ? (item as { id?: unknown }).id : undefined;
    if (typeof id !== 'string' || id.length === 0) {
      fail(`${label}[${index}] 缺少非空 id`);
      continue;
    }
    if (seen.has(id)) fail(`${label} 出现重复 id=${id}`);
    seen.add(id);
  }
}

// Map() would otherwise silently overwrite a duplicate and let all downstream
// mirror checks compare against whichever entry happened to appear last.
checkUniqueIds(mg.vertices, 'model-geometry.vertices');
checkUniqueIds(mg.rooms, 'model-geometry.rooms');
if (mg.platform) {
  checkUniqueIds([mg.platform], 'model-geometry.platform');
  if ((mg.rooms as any[]).some((room) => room?.id === mg.platform.id)) {
    fail(`model-geometry.platform 与 rooms 重复 id=${mg.platform.id}`);
  }
}
checkUniqueIds(mg.walls, 'model-geometry.walls');
checkUniqueIds(house.rooms, 'house.rooms');
checkUniqueIds(house.gift_areas, 'house.gift_areas');
checkUniqueIds(elec, 'electrical.yaml');
checkUniqueIds(plumb, 'plumbing.yaml');

const verts = new Map<string, Pt>(
  (mg.vertices as any[]).map((v) => [v.id, { x: v.x, z: v.z, ...(v.radius !== undefined ? { radius: v.radius } : {}) }]),
);

function polyOf(boundary: string[]): Pt[] {
  return boundary.map((id) => {
    const v = verts.get(id);
    if (!v) throw new Error(`unknown vertex ${id}`);
    return v;
  });
}

interface ModelRoom { w: number; d: number; area: number; cx: number; cz: number }

/**
 * 房间镜像的例外必须逐项写明原因。
 *
 * model-geometry.rooms 是几何口径，house.rooms 是设计房间口径：入户花园
 * 由 house.gift_areas 承载，电梯井只作为几何分区。west_platform 是独立
 * platform 元素，south_balcony 是明确未建模的赠送面积；它们不能被无条件
 * 放宽为“任意 model-only / house-only 区域”。
 */
const ROOM_MIRROR_EXEMPTIONS = {
  modelOnly: new Map<string, string>([
    ['entry_garden', 'model room is represented by house.gift_areas, not house.rooms'],
    ['elevator_shaft', 'pure geometry/service shaft, intentionally excluded from design rooms'],
  ]),
  modelPlatform: new Map<string, string>([
    ['west_platform', 'model platform is represented by house.gift_areas, not house.rooms'],
  ]),
  houseGiftOnly: new Map<string, string>([
    ['south_balcony', 'gift area is explicitly not modelled as a room'],
  ]),
} as const;

const modelRooms = new Map<string, ModelRoom>();
function register(id: string, boundary: string[]): void {
  const pts = polyOf(boundary);
  const xs = pts.map((p) => p.x);
  const zs = pts.map((p) => p.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  // 面积必须扣圆角：与 layout-resolver 同源（shared/polygon-area.ts）。
  // 尖角鞋带公式把 r=1.0 圆角按外接矩形算，每角多算 0.2146㎡（2026-11-16 量价
  // 算法审计 D1）；镜像校验若还用尖角口径，会把正确的镜像（26.63）判成漂移。
  // 弧心解不出的圆角点退化成尖角（与 layout-resolver 同向）。
  const areaPoints = pts.map((p, i) => {
    if (p.radius === undefined) return { x: p.x, z: p.z };
    const prev = pts[(i - 1 + pts.length) % pts.length];
    const next = pts[(i + 1) % pts.length];
    const arc = tangentArc(p, prev, next, p.radius);
    return arc
      ? { x: p.x, z: p.z, radius: p.radius, cx: arc.center.x, cz: arc.center.z }
      : { x: p.x, z: p.z };
  });
  modelRooms.set(id, {
    w: maxX - minX,
    d: maxZ - minZ,
    area: roundedPolygonArea(areaPoints),
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
  });
}
for (const r of mg.rooms as any[]) register(r.id, r.boundary);
if (mg.platform) register(mg.platform.id, mg.platform.boundary);

const modelRoomIds = new Set<string>((mg.rooms as any[]).map((room) => room.id));
const houseRoomIds = new Set<string>((house.rooms ?? []).map((room: any) => room.id));
const giftAreaIds = new Set<string>((house.gift_areas ?? []).map((area: any) => area.id));
const modelPlatformId = mg.platform?.id as string | undefined;

function validateMirrorExemptions(): void {
  for (const [id, reason] of ROOM_MIRROR_EXEMPTIONS.modelOnly) {
    if (!modelRoomIds.has(id)) fail(`镜像例外 modelOnly.${id} 未对应 model-geometry.rooms（${reason}）`);
    if (houseRoomIds.has(id)) fail(`镜像例外 modelOnly.${id} 已出现在 house.rooms，需移除例外（${reason}）`);
    if (!giftAreaIds.has(id) && id !== 'elevator_shaft') {
      fail(`镜像例外 modelOnly.${id} 缺少对应 house.gift_areas 记录（${reason}）`);
    }
  }
  for (const [id, reason] of ROOM_MIRROR_EXEMPTIONS.modelPlatform) {
    if (modelPlatformId !== id) fail(`镜像例外 modelPlatform.${id} 未对应 model-geometry.platform（${reason}）`);
    if (houseRoomIds.has(id)) fail(`镜像例外 modelPlatform.${id} 已出现在 house.rooms，需移除例外（${reason}）`);
    if (!giftAreaIds.has(id)) fail(`镜像例外 modelPlatform.${id} 缺少对应 house.gift_areas 记录（${reason}）`);
  }
  for (const [id, reason] of ROOM_MIRROR_EXEMPTIONS.houseGiftOnly) {
    if (!giftAreaIds.has(id)) fail(`镜像例外 houseGiftOnly.${id} 未对应 house.gift_areas（${reason}）`);
    if (modelRoomIds.has(id) || modelPlatformId === id) fail(`镜像例外 houseGiftOnly.${id} 已被 model-geometry 建模，需移除例外（${reason}）`);
    if (houseRoomIds.has(id)) fail(`镜像例外 houseGiftOnly.${id} 已出现在 house.rooms，需移除例外（${reason}）`);
  }
}

validateMirrorExemptions();

// A. rooms 镜像字段
for (const r of (house.rooms ?? []) as any[]) {
  const m = modelRooms.get(r.id);
  if (!m) { fail(`house room ${r.id} 不存在于 model-geometry`); continue; }
  if (Math.abs(r.width - m.w) > 0.01 || Math.abs(r.length - m.d) > 0.01 || Math.abs(r.area - m.area) > 0.05) {
    fail(`room ${r.id} 镜像漂移: house ${r.width}/${r.length}/${r.area} vs model ${m.w.toFixed(2)}/${m.d.toFixed(2)}/${m.area.toFixed(2)}`);
  }
}

// A2. 反向门禁：每个 model-geometry room 都必须有 house.rooms 镜像，除非
// 上面逐项声明为 modelOnly。这样新增几何 room 不会静默脱离预算/设计口径。
for (const id of modelRoomIds) {
  if (houseRoomIds.has(id)) continue;
  if (ROOM_MIRROR_EXEMPTIONS.modelOnly.has(id)) continue;
  fail(`model room ${id} 缺少 house.rooms 镜像；若为纯几何/赠送区域，必须声明精确 modelOnly 例外`);
}

// B. gift_areas 质心
for (const g of (house.gift_areas ?? []) as any[]) {
  const m = modelRooms.get(g.id);
  if (!m) { console.log(`INFO gift ${g.id} 未建模，跳过质心检查`); continue; }
  if (!g.expected_centroid ||
      Math.abs(g.expected_centroid.x - m.cx) > 0.05 || Math.abs(g.expected_centroid.z - m.cz) > 0.05) {
    fail(`gift ${g.id} 质心漂移: house (${g.expected_centroid?.x},${g.expected_centroid?.z}) vs model (${m.cx.toFixed(2)},${m.cz.toFixed(2)})`);
  }
}

// C. 点位坐标、墙体 suppress、墙段端点及 resolved opening 专项检查
const resolved = resolveLayout(mg);
const placementWalls: PlacementWall[] = resolved.walls.map((w) => ({
  id: w.id,
  x1: w.x1,
  z1: w.z1,
  x2: w.x2,
  z2: w.z2,
  ...(w.segments?.length ? { segments: w.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 })) } : {}),
  openings: w.openings,
  // 墙线基准与厚度（2026-11-29 阶段 1）：点位离完成面的距离按 line_datum + thickness
  // 经 shared/wall-faces.ts 按墙解算，缺声明的宿主墙在此显形
  ...(w.line_datum ? { line_datum: w.line_datum } : {}),
  ...(w.thickness !== undefined ? { thickness: w.thickness } : {}),
}));
// suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读 model-geometry.yaml 墙条目自身的
// suppressed 属性（resolveLayout 透传），唯一权威实现 shared/suppression.ts。
const suppressedWalls = suppressedWallIdSet(resolved.walls);
const placementItems = [...elec, ...plumb] as PlacementItem[];
const roomCentroids = new Map<string, Pt>(
  [...modelRooms.entries()].map(([id, m]) => [id, { x: m.cx, z: m.cz }]),
);
const placementIssues = checkWallPointPlacements(placementWalls, placementItems, suppressedWalls, 0.15, roomCentroids);
for (const issue of placementIssues) {
  if (issue.level === 'error') fail(`点位专项 ${formatPlacementIssue(issue)}`);
  else warn(`点位专项 ${formatPlacementIssue(issue)}`);
}
const placementCounts = placementIssueCounts(placementIssues);
console.log(`点位专项检查: ${placementCounts.errors} error(s), ${placementCounts.warnings} warning(s)`);

// 给排水点位避让烟道井 / 装饰罩。与 verify:electrical 共用 shared/point-duct-exclusion.ts
// 的同一判定；这里只查 plumbing，电气点位由 verify:electrical 查，避免同一规则重复输出。
const ductIndexes = buildPlacementIndexes({
  geometry: { walls: resolved.walls },
  furnishings: house.furnishings ?? {},
  anchors: { rooms: new Map([...modelRooms].map(([id, room]) => [id, { id, x: room.cx, z: room.cz, width: room.w, depth: room.d }])) },
});
const ductReport = lintPointDuctExclusions(plumb, house.furnishings ?? {}, ductIndexes);
for (const hit of ductReport.issues) {
  fail(`[${hit.code}] ${hit.message}`);
}
console.log(`点位避让检查: ${ductReport.issues.length} error(s), duct 类型豁免 ${ductReport.ductInterfaceExemptions.length} 条`);

console.log(fails
  ? `verify-data-consistency: ${fails} fail(s), ${warns} warning(s)`
  : `verify-data-consistency: OK (${warns} warning(s))`);
process.exit(fails ? 1 : 0);
