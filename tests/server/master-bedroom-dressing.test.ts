import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'js-yaml';
import { FURNITURE_DIMS, isCurtainSoftEnvelopePreview, MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE, type RenderLightingFixture } from '../../shared/types.js';
import { faceDistance, wallFaces, wallSegmentAxis, type LineDatum } from '../../shared/wall-faces.js';
import { buildFixture, setNorthWallWardrobe950DoorConfiguration, type NorthWallWardrobe950DoorConfiguration, setNorthWallWardrobe950DoorState } from '../../shared/render/FixtureFactory.js';
import { buildInfrastructure } from '../../shared/render/InfrastructureBuilder.js';
import { pointWallIndexFromElements, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { buildLightingFixtures } from '../../shared/render/LightingFixtureBuilder.js';
import * as THREE from 'three';

type Furnishing = {
  type: string; id?: string; x?: number; z?: number; rotation?: number;
  width?: number; depth?: number; cabinetHeight?: number;
  // 摆位声明字段（定位形式）：placed() 返回几何身份时剥离，deepEqual 不钉定位形式。
  wall?: string; wall_side?: string; along?: number; wall_clearance?: number;
  anchor?: unknown; mount?: unknown;
  note?: string; blocker?: unknown;
  support?: unknown; room?: string; room_dx?: number; room_dz?: number;
};
type ElectricalPoint = {
  id: string;
  type?: string;
  x?: number;
  z?: number;
  height?: number;
  wall?: string;
  wall_side?: string;
  note?: string;
  appearance?: {
    style: string;
    module: string;
    faceplate_width: number;
    faceplate_height: number;
    projection: number;
    panel_group?: { id: string; role: string; center_spacing: number; union_width: number };
  };
};
type PlumbingPoint = { id: string; x?: number; z?: number; wall?: string; wall_side?: string; along?: number; face_offset?: number };
type RuntimeAabb = { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };

const house = load(readFileSync('config/house.yaml', 'utf8')) as { furnishings: Record<string, Furnishing[]> };
const electrical = load(readFileSync('config/electrical.yaml', 'utf8')) as ElectricalPoint[];
const plumbing = load(readFileSync('config/plumbing.yaml', 'utf8')) as PlumbingPoint[];
const master = house.furnishings.master_bedroom;
// 2026-11-27 干湿分离放弃：通顶柜与洗手柜移入主卫（furnishings.master_bath），
// 本文件涉及两柜的断言须读 master_bath；其余主卧件仍在 master_bedroom。
const masterBath = house.furnishings.master_bath;

const GAP_EPS = 1e-9;
const RUNTIME_EPS = 1e-6;

test('R6 curtain soft envelope stays separate from hard floor collision', () => {
  assert.equal(isCurtainSoftEnvelopePreview(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE), true);
  // topBox z[8.7, 8.95] 是 R6 裁定值（沙发偏移 −0.30m 的窗帘软包络），按裁定值例外保留。
  assert.deepEqual(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.topBox, { z: [8.7, 8.95], ceilingOnly: true, confidence: 'confirmed', status: 'confirmed' });
  // closedDrop：wallZ 为主卧南缘（房间几何南边缘）；z 带由 wallZ 与本条自身的
  // interiorOffset/thickness 算出（外缘 = wallZ − interiorOffset，内缘再 − thickness）。
  const masterRoom = MB_LAYOUT.rooms.find((room) => room.id === 'master_bedroom');
  assert.ok(masterRoom, 'missing master_bedroom room');
  const roomSouthEdge = masterRoom!.z + masterRoom!.depth / 2;
  const closedDrop = MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.closedDrop;
  assert.ok(Math.abs(closedDrop.wallZ - roomSouthEdge) < GAP_EPS, `closedDrop wallZ ${closedDrop.wallZ} must be the master bedroom south edge ${roomSouthEdge}`);
  assert.ok(Math.abs(closedDrop.z[0] - (closedDrop.wallZ - closedDrop.thickness - closedDrop.interiorOffset)) < GAP_EPS);
  assert.ok(Math.abs(closedDrop.z[1] - (closedDrop.wallZ - closedDrop.interiorOffset)) < GAP_EPS);
  assert.equal(closedDrop.confidence, 'inferred');
  assert.equal(closedDrop.status, 'site_pending');
  assert.equal(closedDrop.conflictLevel, 'warning');
  assert.equal(closedDrop.acceptance, 'BLOCKED');
  assert.equal(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.openStack.end, null);
  assert.equal(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.openStack.status, 'site_pending');
  assert.equal(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.floorHardExclusion, null);
  assert.deepEqual(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.checkedObjects, ['master_bedside_cabinet_350_south', 'master_hot_season_low_dresser']);
  assert.ok(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.retainedObjects.includes('master_hot_season_low_dresser'));
});

function fixtureSize(type: string): THREE.Vector3 {
  const fixture = buildFixture(type);
  assert.ok(fixture, `missing fixture ${type}`);
  fixture!.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(fixture!).getSize(new THREE.Vector3());
}

// （#98 Tier 2）placed() 的 x/z 改走共享解算：墙锚/anchor 家具无声明 x/z，直读原始
// YAML 会把它当「未摆位」丢掉（两床头柜锚床后即如此）。只改取数来源：位置取
// buildPlacementIndexes 的解算结果，类型/id/rotation 取声明；返回形状与断言目标一致
// （{type, id, x, z, rotation}），断言值一字不动。
// 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；不传时 7 件
// 房间相对家具不在 mountHosts 里，placed() 断言「解算失败」。
const PLACED_LAYOUT = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const PLACED_HOSTS = buildPlacementIndexes({
  geometry: { walls: PLACED_LAYOUT.walls },
  furnishings: house.furnishings as unknown as FurnishingsYaml,
  anchors: { rooms: new Map(PLACED_LAYOUT.rooms.map((room) => [room.id, room])) },
}).mountHosts;

function placed(type: string, room: Furnishing[] = master): Furnishing {
  const item = room.find((candidate) => candidate.type === type);
  assert.ok(item, `missing placed ${type}`);
  // 关系化家具不再声明 x/z：坐标取 buildPlacementIndexes 的解算结果（与 3D/DXF/
  // verify 同源），与本文件 point()/plumbPoint() 的「解算覆盖声明」同一口径；绝对家具
  // 的解算值与声明一致。返回几何身份（类型/id/尺寸/旋转 + 解算坐标），摆位声明字段
  // （wall/along/anchor/mount）是定位形式、不进 deepEqual——形式由 Tier 1 结构测试覆盖，
  // 几何测试不因迁移改表达形式而逐条改期望值。
  const host = item.id === undefined ? undefined : MB_FURNITURE_HOSTS?.get(item.id);
  assert.ok(host !== undefined && Number.isFinite(host.x) && Number.isFinite(host.z),
    `${type}: 家具摆位解算失败（无宿主或坐标非有限数）`);
  const { wall: _wall, wall_side: _wallSide, along: _along, wall_clearance: _clearance, anchor: _anchor, mount: _mount, support: _support, room: _room, room_dx: _roomDx, room_dz: _roomDz, ...geometry } = item;
  // 解算器浮点噪声（~1e-15m）归一到 1e-9m：与本文件 GAP_EPS 同口径，deepEqual
  // 才能逐位比对；几何容差仍是 0.005m，归一不掩盖任何真实漂移。
  const round9 = (value: number): number => Math.round(value * 1e9) / 1e9;
  return { ...geometry, x: round9(host.x as number), z: round9(host.z as number) };
}

// 主卧宿主墙索引（issue #98 S1/S3）：点位定位走 shared/point-placement.ts 单一解算，
// 沿墙点位不再声明绝对 x/z，测试里的「坐标」一律取解析结果（与 3D/DXF/MEP 同源）。
// 索引直接取 model-geometry（经 resolveLayout），不手抄墙段——手抄就会出现第二份几何。
const MB_POINT_WALLS = pointWallIndexFromElements(
  resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml).walls,
);

// 家具摆位解算索引（#98 Tier 1，见 placed()）：全屋 furnishings + 全量墙一次解算，
// mountHosts 按声明 id 索引；解算失败的件不在表里，placed() 显式断言、不静默跳过。
// 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入（与 PLACED_HOSTS 同源）。
const MB_FURNITURE_HOSTS = buildPlacementIndexes({
  geometry: { walls: PLACED_LAYOUT.walls },
  furnishings: house.furnishings as unknown as FurnishingsYaml,
  anchors: { rooms: new Map(PLACED_LAYOUT.rooms.map((room) => [room.id, room])) },
}).mountHosts;

function plumbPoint(id: string): PlumbingPoint {
  const found = plumbing.find((candidate) => candidate.id === id);
  assert.ok(found, `missing plumbing point ${id}`);
  if (found.wall === undefined) return found;
  const { placement, diagnostic } = resolvePointPlacementInWalls(found as never, MB_POINT_WALLS);
  assert.equal(diagnostic, undefined, `${id}: ${diagnostic ?? ''}`);
  assert.ok(placement, `${id}: 解算失败`);
  return { ...found, x: placement!.x, z: placement!.z };
}

function point(id: string): ElectricalPoint {
  const found = electrical.find((candidate) => candidate.id === id);
  assert.ok(found, `missing electrical point ${id}`);
  if (found.wall === undefined) return found;
  const { placement, diagnostic } = resolvePointPlacementInWalls(found as never, MB_POINT_WALLS);
  assert.equal(diagnostic, undefined, `${id}: ${diagnostic ?? ''}`);
  assert.ok(placement, `${id}: 解算失败`);
  return { ...found, x: placement!.x, z: placement!.z };
}

// 世界 AABB：奇数 quarter-turn 旋转交换 width/depth（与 verify-furniture-placement 同口径）
function worldAabb(item: Furnishing): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const dims = FURNITURE_DIMS[item.type];
  assert.ok(dims, `no FURNITURE_DIMS for ${item.type}`);
  const quarterTurn = Math.round((item.rotation ?? 0) / 90) % 2 !== 0;
  const width = quarterTurn ? dims.depth : dims.width;
  const depth = quarterTurn ? dims.width : dims.depth;
  return { minX: item.x! - width / 2, maxX: item.x! + width / 2, minZ: item.z! - depth / 2, maxZ: item.z! + depth / 2 };
}

function runtimeAabb(object: THREE.Object3D): RuntimeAabb {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  return { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
}

function runtimeFurnitureAabb(type: string): RuntimeAabb {
  const item = placed(type);
  const fixture = buildFixture(type);
  assert.ok(fixture, `missing runtime furniture fixture ${type}`);
  fixture!.position.set(item.x!, 0, item.z!);
  fixture!.rotation.y = THREE.MathUtils.degToRad(item.rotation ?? 0);
  return runtimeAabb(fixture!);
}

function runtimeElectricalAabb(id: string): RuntimeAabb {
  const source = point(id);
  if (source.type === 'wall_lamp') {
    const built = buildLightingFixtures([{
      id: source.id,
      room: 'master_bedroom',
      type: 'wall_lamp',
      position: { x: source.x!, y: source.height!, z: source.z! },
      temperatureK: 3000,
      enabled: true,
      wallId: source.wall,
      wallSide: source.wall_side as RenderLightingFixture['wallSide'],
    }]);
    const fixture = built.fixtures.get(`electrical:${id}`);
    assert.ok(fixture, `missing runtime lighting fixture ${id}`);
    return runtimeAabb(fixture!);
  }
  const normalized = { ...source, wallSide: source.wall_side };
  const built = buildInfrastructure({
    electrical: [normalized as any],
    plumbing: [],
    pointWalls: MB_POINT_WALLS,
  });
  const fixture = built.electrical[0];
  assert.ok(fixture, `missing runtime electrical fixture ${id}`);
  return runtimeAabb(fixture!);
}

function aabbIntersects(a: RuntimeAabb, b: RuntimeAabb): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

// ── 规则断言参考实现（PR #253 round 3）：期望值在测试内从声明重算，不抄录
// 已解算坐标。与 resolver-baseline 的独立参考实现同口径：参考实现读原始几何
// （经 resolveLayout 的墙段/房间/洞口），不读解算结果；墙锚家具的深度轴垂直于墙面。
const MB_LAYOUT = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);

// 返回完整 ResolvedWall（含 thickness/line_datum）：2026-11-29 阶段 1 起完成面距离按墙
// 声明解算（shared/wall-faces.ts），参考实现不再引用已废的全局半墙厚。
function mbWall(id: string): { x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: LineDatum } {
  const wall = MB_LAYOUT.walls.find((candidate) => candidate.id === id);
  assert.ok(wall, `missing wall ${id}`);
  return wall!;
}

// 挂面法线（轴向墙）：east → +x，west → −x，south → +z，north → −z。
function wallSideNormal(wallSide: string): { x: number; z: number } {
  if (wallSide === 'east') return { x: 1, z: 0 };
  if (wallSide === 'west') return { x: -1, z: 0 };
  if (wallSide === 'south') return { x: 0, z: 1 };
  if (wallSide === 'north') return { x: 0, z: -1 };
  throw new Error(`unknown wall_side ${wallSide}`);
}

/** 墙锚家具的参考中心：墙段起点 + 沿墙方向 × along，法线偏移半墙厚 + clearance + 深度/2。 */
function referenceWallFurnitureCenter(
  wallId: string, wallSide: string, along: number, wallClearance: number, depth: number,
): { x: number; z: number } {
  const wall = mbWall(wallId);
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
  const dirX = (wall.x2 - wall.x1) / length;
  const dirZ = (wall.z2 - wall.z1) / length;
  const normal = wallSideNormal(wallSide);
  // 完成面距离按墙声明解算（2026-11-29 阶段 1；centerline 口径 = 墙厚之半，数值不变）。
  const offset = faceDistance(wall, wallSide as 'north' | 'south' | 'east' | 'west', wallSegmentAxis(wall)) + wallClearance + depth / 2;
  return { x: wall.x1 + dirX * along + normal.x * offset, z: wall.z1 + dirZ * along + normal.z * offset };
}

/** 沿墙点位的参考位置：墙段起点 + 沿墙方向 × along，法线偏移半墙厚 + face_offset。 */
function referenceWallPoint(
  wallId: string, wallSide: string, along: number, faceOffset: number,
): { x: number; z: number } {
  const wall = mbWall(wallId);
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
  const dirX = (wall.x2 - wall.x1) / length;
  const dirZ = (wall.z2 - wall.z1) / length;
  const normal = wallSideNormal(wallSide);
  // 完成面距离按墙声明解算（2026-11-29 阶段 1；centerline 口径 = 墙厚之半，数值不变）。
  const offset = faceDistance(wall, wallSide as 'north' | 'south' | 'east' | 'west', wallSegmentAxis(wall)) + faceOffset;
  return { x: wall.x1 + dirX * along + normal.x * offset, z: wall.z1 + dirZ * along + normal.z * offset };
}

/** anchor 挂载家具的期望位置：宿主已解算位置 + 声明 offset（世界轴，不旋转）。 */
function anchorExpected(hostType: string, item: Furnishing, room: Furnishing[] = master): { x: number; z: number } {
  const anchor = item.anchor as { source: string; id: string; offset: { x: number; z: number } } | undefined;
  assert.ok(anchor, `${item.type} must declare an anchor`);
  const host = placed(hostType, room);
  return { x: host.x! + anchor.offset.x, z: host.z! + anchor.offset.z };
}

/** anchor 声明的宿主 id（须为期望的宿主对象）。 */
function anchorHostId(item: Furnishing): string {
  const anchor = item.anchor as { source: string; id: string; offset: { x: number; z: number } } | undefined;
  assert.ok(anchor, `${item.type} must declare an anchor`);
  return anchor.id;
}

/**
 * 尺寸双源对账：fixture mesh 实测 footprint 与尺寸声明（FURNITURE_DIMS 或行内
 * width/depth）须在同一量级。容差是构造细节 allowance——实测最大偏差为床 rail
 * 外伸 0.06m（mesh x 1.86 vs DIMS 1.8）、桌板边 0.01m、抽屉面 0.014m；换 SKU
 * 的尺寸差 ≥0.10m 仍会被抓住。mesh 概念与 footprint 不同的件（如植物冠幅）
 * 不适用本 helper（本文件无此 pin）。
 */
function assertMeshMatchesDims(type: string, width: number, depth: number, tolerance: number, what: string): void {
  const size = fixtureSize(type);
  assert.ok(Math.abs(size.x - width) <= tolerance, `${what} mesh x ${size.x} vs 声明宽 ${width}（容差 ${tolerance}）`);
  assert.ok(Math.abs(size.z - depth) <= tolerance, `${what} mesh z ${size.z} vs 声明深 ${depth}（容差 ${tolerance}）`);
}

/** 通顶柜的参考中心（行内声明：w_mbath_east 西侧，along 2.245，clearance 0.015，深 0.565）。 */
function fullHeightCabinetCenter(): { x: number; z: number } {
  const cabinet = masterBath.find((item) => item.type === 'mb_full_height_cabinet');
  assert.ok(cabinet, 'missing mb_full_height_cabinet');
  return referenceWallFurnitureCenter(
    cabinet.wall!, cabinet.wall_side!, cabinet.along!, cabinet.wall_clearance!, cabinet.depth!,
  );
}



test('R9 vanity boards anchor to the wall west finish without bridge geometry', () => {
  // 悬浮板与通顶柜同 footprint：摆位中心由墙锚参考实现重算，包络由中心 + 柜行内宽/深派生
  //（rotation 270：世界 x 向跨度为深，z 向跨度为宽）。y 带是 recipe 值，无配置源，保留。
  // BUG-1（生产侧，FixtureFactory 的 mb_vanity_lower_board / mb_vanity_main_board 配方仍为
  // 1.38 宽，未随通顶柜收窄为 0.90）：以下 z 向包络断言在配方修好前必然失败，测试侧不放宽。
  const cabinet = masterBath.find((item) => item.type === 'mb_full_height_cabinet');
  assert.ok(cabinet, 'missing mb_full_height_cabinet');
  const cabinetCenter = fullHeightCabinetCenter();
  for (const [type, yBand] of [['mb_vanity_lower_board', [0.965, 1.035]], ['mb_vanity_main_board', [1.515, 1.585]]] as const) {
    const board = buildFixture(type);
    assert.ok(board, `missing fixture ${type}`);
    board!.position.set(cabinetCenter.x, 0, cabinetCenter.z);
    board!.rotation.y = THREE.MathUtils.degToRad(270);
    board!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(board!);
    assert.ok(Math.abs(box.min.z - (cabinetCenter.z - cabinet.width! / 2)) < 1e-6 && Math.abs(box.max.z - (cabinetCenter.z + cabinet.width! / 2)) < 1e-6, `${type} z[${box.min.z},${box.max.z}]`);
    assert.ok(Math.abs(box.min.x - (cabinetCenter.x - cabinet.depth! / 2)) < 1e-6 && Math.abs(box.max.x - (cabinetCenter.x + cabinet.depth! / 2)) < 1e-6, `${type} AABB must match the cabinet footprint`);
    assert.ok(box.min.y >= yBand[0] - 1e-6 && box.max.y <= yBand[1] + 1e-6, `${type} y band ${box.min.y}..${box.max.y}`);
    const endFinish = board!.children.find((child) => child.userData.part === 'wardrobe-side-board-end');
    assert.equal(endFinish, undefined, `${type} must remain a plain floating board without a wardrobe-colored end panel`);
  }
});


test('dressing table and stool use the 2026-09-04 R1 window-adjacent candidate transforms', () => {
  // 梳妆桌墙锚：位置由墙锚参考实现重算（w_west_upper + along + clearance + 深/2）；
  // 凳锚桌：位置 = 桌位置 + 声明 offset，宿主须为 mb.dressing_table。
  const tableDecl = master.find((item) => item.type === 'master_dressing_table');
  assert.ok(tableDecl, 'missing master_dressing_table');
  const tableExpected = referenceWallFurnitureCenter(
    tableDecl.wall!, tableDecl.wall_side!, tableDecl.along!, tableDecl.wall_clearance!, FURNITURE_DIMS.master_dressing_table.depth,
  );
  const table = placed('master_dressing_table');
  assert.equal(table.type, 'master_dressing_table');
  assert.equal(table.id, 'mb.dressing_table');
  assert.ok(Math.abs(table.x! - tableExpected.x) < GAP_EPS && Math.abs(table.z! - tableExpected.z) < GAP_EPS,
    'dressing table must sit at the wall-anchor reference');
  assert.equal(table.rotation, tableDecl.rotation);
  const stoolDecl = master.find((item) => item.type === 'dressing_stool');
  assert.ok(stoolDecl, 'missing dressing_stool');
  assert.equal(anchorHostId(stoolDecl), 'mb.dressing_table', 'stool must anchor to mb.dressing_table');
  const stoolExpected = anchorExpected('master_dressing_table', stoolDecl);
  const stool = placed('dressing_stool');
  assert.equal(stool.type, 'dressing_stool');
  assert.equal(stool.id, 'mb.dressing_stool');
  assert.ok(Math.abs(stool.x! - stoolExpected.x) < GAP_EPS && Math.abs(stool.z! - stoolExpected.z) < GAP_EPS,
    'stool must sit at table + declared anchor offset');
  assert.equal(stool.rotation, stoolDecl.rotation);
  // 尺寸双源对账：桌板边 0.01m 在构造细节容差内，凳 recipe 与目录严格一致。
  assertMeshMatchesDims('master_dressing_table', FURNITURE_DIMS.master_dressing_table.width, FURNITURE_DIMS.master_dressing_table.depth, 0.07, 'master_dressing_table');
  assertMeshMatchesDims('dressing_stool', FURNITURE_DIMS.dressing_stool.width, FURNITURE_DIMS.dressing_stool.depth, 1e-6, 'dressing_stool');
  // rotation=90 后桌 footprint：桌背与西玻璃留 0.20m 通风/冷凝缝（西玻璃线 x=0，墙段起点 x）。
  const westWall = mbWall('w_west_upper');
  const tableBox = worldAabb(table);
  assert.ok(Math.abs((tableBox.minX - westWall.x1) - 0.20) < GAP_EPS, `table-to-west-glass gap must be 0.20m`);
  // 凳收纳态 AABB 完整含于桌 footprint
  const stoolBox = worldAabb(stool);
  assert.ok(stoolBox.minX >= tableBox.minX - GAP_EPS && stoolBox.maxX <= tableBox.maxX + GAP_EPS);
  assert.ok(stoolBox.minZ >= tableBox.minZ - GAP_EPS && stoolBox.maxZ <= tableBox.maxZ + GAP_EPS);
  assert.equal(master.some((item) => item.type === 'vanity_dresser'), false);
});

test('washbasin-only cabinet preserves envelope and plumbing center without a dressing chair', () => {
  // 2026-11-27 干湿分离放弃：洗手柜移入主卫、贴 w_mbath_east 西脸北段（沿位 0.575，
  // 柜沿墙 z 0.01..1.06），中心 (2.60, 0.535)；盆/龙头居中于柜体。
  // （旧注记「盆/龙头居中至 x=0.575」是南墙位时的绝对 x，现 0.575 为沿位值，勿混淆。）
  const cabinetDecl = masterBath.find((item) => item.type === 'mb_washbasin_cabinet');
  assert.ok(cabinetDecl, 'missing mb_washbasin_cabinet');
  const cabinetExpected = referenceWallFurnitureCenter(
    cabinetDecl.wall!, cabinetDecl.wall_side!, cabinetDecl.along!, cabinetDecl.wall_clearance!, FURNITURE_DIMS.mb_washbasin_cabinet.depth,
  );
  const cabinet = placed('mb_washbasin_cabinet', masterBath);
  assert.equal(cabinet.type, 'mb_washbasin_cabinet');
  assert.equal(cabinet.id, 'mb.washbasin_cabinet');
  assert.ok(Math.abs(cabinet.x! - cabinetExpected.x) < GAP_EPS && Math.abs(cabinet.z! - cabinetExpected.z) < GAP_EPS,
    'washbasin cabinet must sit at the wall-anchor reference');
  assert.equal(cabinet.rotation, cabinetDecl.rotation);
  assertMeshMatchesDims('mb_washbasin_cabinet', FURNITURE_DIMS.mb_washbasin_cabinet.width, FURNITURE_DIMS.mb_washbasin_cabinet.depth, 1e-6, 'mb_washbasin_cabinet');
  const faucet = plumbPoint('faucet_mbath_vanity');
  assert.ok(faucet);
  // 龙头沿墙居中于柜体：沿墙轴现为 z，龙头 z 与柜中心 z=0.535 对齐；龙头 x 由墙线 + 半墙厚 +
  // 自身 face_offset 重算（壁挂龙头出水口在完成面外 0.04m → x=2.80，落在柜 x[2.35,2.85] 的
  // 靠墙侧——旧断言 faucet.x == cabinet.x 是南墙位时的沿墙轴（x）巧合，柜改贴东墙后沿墙轴
  // 为 z，x 不再居中，改钉 z 居中 + x 墙基准）。
  assert.ok(Math.abs(faucet.z! - cabinet.z!) < GAP_EPS, `faucet z ${faucet.z} must center on the cabinet (z=${cabinet.z})`);
  const faucetExpected = referenceWallPoint(faucet.wall!, faucet.wall_side!, faucet.along!, faucet.face_offset!);
  assert.ok(Math.abs(faucet.x! - faucetExpected.x) < GAP_EPS, `faucet x ${faucet.x} must be the wall reference`);
  assert.ok(Math.abs(faucet.z! - faucetExpected.z) < GAP_EPS, `faucet z ${faucet.z} must be the wall reference`);
});

test('R9 bed and bedside AABBs remain explicit', () => {
  // 关系断言（非字面量）：床东缘贴东墙线；rotation 270 换轴（世界 x 向跨度为 DIMS
  // depth，z 向跨度为 DIMS width）；床头柜东缘与床东缘对齐，两侧各留 0.08m 间隙。
  const bed = placed('bed_180');
  const bedBox = worldAabb(bed);
  const eastWall = mbWall('w_mb_east');
  assert.ok(Math.abs(bedBox.maxX - eastWall.x1) < GAP_EPS, 'bed east edge must sit on the east wall line');
  assert.ok(Math.abs((bedBox.maxX - bedBox.minX) - FURNITURE_DIMS.bed_180.depth) < GAP_EPS, 'bed world x extent must be DIMS depth (rotation 270 swaps axes)');
  assert.ok(Math.abs((bedBox.maxZ - bedBox.minZ) - FURNITURE_DIMS.bed_180.width) < GAP_EPS, 'bed world z extent must be DIMS width');
  assert.ok(Math.abs(bedBox.minZ - (bed.z! - FURNITURE_DIMS.bed_180.width / 2)) < GAP_EPS);
  assert.ok(Math.abs(bedBox.maxZ - (bed.z! + FURNITURE_DIMS.bed_180.width / 2)) < GAP_EPS);
  const cabinetDecl = masterBath.find((item) => item.type === 'mb_full_height_cabinet');
  assert.ok(cabinetDecl, 'missing mb_full_height_cabinet');
  const cabinetCenter = fullHeightCabinetCenter();
  const cabinetFixture = buildFixture('mb_full_height_cabinet');
  assert.ok(cabinetFixture, 'missing mb_full_height_cabinet fixture');
  cabinetFixture!.position.set(cabinetCenter.x, 0, cabinetCenter.z);
  cabinetFixture!.rotation.y = THREE.MathUtils.degToRad(270);
  const cabinetBox = runtimeAabb(cabinetFixture!);
  // BUG-1（生产侧，见 R9 家具集测试）：mesh 仍为 1.38 宽，z 向包络断言在配方修好前必然失败。
  // （两断言带 message：无 message 的 assert.ok 失败时 test runner 解析源码行会把 TS 的
  // `width! / 2` 误读为正则而报 SyntaxError，掩盖真实断言失败；message 让失败直接可读。）
  assert.ok(Math.abs(cabinetBox.minX - (cabinetCenter.x - cabinetDecl.depth! / 2)) < RUNTIME_EPS && Math.abs(cabinetBox.maxX - (cabinetCenter.x + cabinetDecl.depth! / 2)) < RUNTIME_EPS, `cabinet x extent must match the declared depth 0.565 (got [${cabinetBox.minX},${cabinetBox.maxX}])`);
  assert.ok(Math.abs(cabinetBox.minZ - (cabinetCenter.z - cabinetDecl.width! / 2)) < RUNTIME_EPS && Math.abs(cabinetBox.maxZ - (cabinetCenter.z + cabinetDecl.width! / 2)) < RUNTIME_EPS, `cabinet z extent must match the declared width 0.90 (got [${cabinetBox.minZ},${cabinetBox.maxZ}])`);
  const north = worldAabb(placed('master_bedside_cabinet_350_north'));
  const south = worldAabb(placed('master_bedside_cabinet_350_south'));
  for (const [name, box] of [['north', north], ['south', south]] as const) {
    assert.ok(Math.abs(box.maxX - bedBox.maxX) < GAP_EPS, `${name} cabinet east edge must align with the bed east edge`);
    assert.ok(Math.abs((box.maxX - box.minX) - FURNITURE_DIMS.master_bedside_cabinet_350_north.width) < GAP_EPS, `${name} cabinet world x extent must be DIMS width`);
    assert.ok(Math.abs((box.maxZ - box.minZ) - FURNITURE_DIMS.master_bedside_cabinet_350_north.depth) < GAP_EPS, `${name} cabinet world z extent must be DIMS depth`);
  }
  assert.ok(Math.abs((bedBox.minZ - north.maxZ) - 0.08) < GAP_EPS, 'north cabinet must stand 0.08m north of the bed');
  assert.ok(Math.abs((south.minZ - bedBox.maxZ) - 0.08) < GAP_EPS, 'south cabinet must stand 0.08m south of the bed');
});




test('removed master-bedroom items stay removed; living room plant survives', () => {
  assert.equal(master.some((item) => item.type === 'master_wardrobe_tall_240'), false, 'master_wardrobe_tall_240 must not appear in master_bedroom furnishings');
  assert.equal(master.some((item) => item.type === 'plant_fiddle'), false, '主卧 plant_fiddle 已删除');
  const living = house.furnishings.living_dining;
  // 绿植锚电视柜：位置 = 电视柜位置 + 声明 offset，宿主须为 ld.tv_65。
  const plantDecl = living.find((item) => item.type === 'plant_fiddle');
  assert.ok(plantDecl, 'missing plant_fiddle');
  assert.equal(anchorHostId(plantDecl), 'ld.tv_65', 'plant must anchor to ld.tv_65');
  const plantExpected = anchorExpected('tv_65', plantDecl, living);
  const plant = placed('plant_fiddle', living);
  assert.equal(plant.type, 'plant_fiddle');
  assert.equal(plant.id, 'ld.plant_fiddle');
  assert.ok(Math.abs(plant.x! - plantExpected.x) < GAP_EPS && Math.abs(plant.z! - plantExpected.z) < GAP_EPS,
    'plant must sit at tv_65 + declared anchor offset');
  assert.equal(plant.rotation, plantDecl.rotation);
});


test('south-window-band low dresser uses the 2026-09-06 east-shifted transform and stays clear of constraints', () => {
  const dresserDecl = master.find((item) => item.type === 'master_hot_season_low_dresser');
  assert.ok(dresserDecl, 'missing master_hot_season_low_dresser');
  const dresser = placed('master_hot_season_low_dresser');
  // 低柜是 Tier 3 可移动件（房间相对摆位，设计输入）：位置不钉字面量，由窗带/不重叠/
  // 插座间距三条关系守住；此处只守摆位形式（声明 room/room_dx/room_dz、无墙锚/挂载）与朝向。
  // （2026-11-16 DDD 模型约束 rebase 跟进：#254 的本条断言写的是绝对摆位，
  //  rebase 后低柜已迁为房间相对——断言形式跟进，关系断言不动。）
  assert.equal(dresserDecl.room, 'master_bedroom', 'low dresser must stay room-relative (Tier 3 movable)');
  assert.ok(dresserDecl.room_dx !== undefined && dresserDecl.room_dz !== undefined, 'low dresser must carry room_dx/room_dz');
  assert.equal(dresserDecl.wall, undefined);
  assert.equal(dresserDecl.anchor, undefined);
  assert.equal(dresserDecl.mount, undefined);
  assert.equal(dresser.rotation, dresserDecl.rotation);
  // 尺寸双源对账：抽屉面 0.014m 在构造细节容差内。
  assertMeshMatchesDims('master_hot_season_low_dresser', FURNITURE_DIMS.master_hot_season_low_dresser.width, FURNITURE_DIMS.master_hot_season_low_dresser.depth, 0.07, 'master_hot_season_low_dresser');
  // rotation=180 为偶数 quarter-turn：正面（局部 +z）转朝北对房间
  const box = worldAabb(dresser);
  // z ⊆ 南侧窗带 [8.95,9.70]（柜高 0.85 < sill 2.07 由 recipe 保证）
  assert.ok(box.minZ >= 8.95 - GAP_EPS && box.maxZ <= 9.70 + GAP_EPS);
  // 与床 AABB 不重叠
  const bedBox = worldAabb(placed('bed_180'));
  assert.ok(box.maxZ <= bedBox.minZ + GAP_EPS || box.minZ >= bedBox.maxZ - GAP_EPS || box.maxX <= bedBox.minX + GAP_EPS || box.minX >= bedBox.maxX - GAP_EPS, 'dresser overlaps bed footprint');
  // 不侵东侧 sock_master_bed_r / sock_master_curtain 点位 0.5m 内（box-to-point 距离）
  for (const id of ['sock_master_bed_r', 'sock_master_curtain']) {
    const socket = point(id);
    const dx = Math.max(box.minX - socket.x!, socket.x! - box.maxX, 0);
    const dz = Math.max(box.minZ - socket.z!, socket.z! - box.maxZ, 0);
    const dist = Math.hypot(dx, dz);
    assert.ok(dist >= 0.5 - GAP_EPS, `dresser-to-${id} distance ${dist.toFixed(3)}m`);
  }
});
