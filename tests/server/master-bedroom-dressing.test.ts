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
import { declaredFurnitureDims } from '../../shared/furniture-placement.js';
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
// 2026-11-27 干湿分离放弃：洗手柜移入主卫（furnishings.master_bath），
// 本文件涉及洗手柜的断言须读 master_bath；其余主卧件仍在 master_bedroom。
// 2026-12-02：通顶柜删除（主卫只留浴室柜/镜柜/马桶后半高柜），本文件涉通顶柜的
// 断言已随之删除（R9 板件测试整条删——板件 recipe 与已删柜同 footprint、无新件对应；
// R9 床与床头柜测试只删中间的通顶柜段，床/床头柜断言保留）。
const masterBath = house.furnishings.master_bath;

const GAP_EPS = 1e-9;
const RUNTIME_EPS = 1e-6;

test('R6 curtain soft envelope stays separate from hard floor collision', () => {
  assert.equal(isCurtainSoftEnvelopePreview(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE), true);
  // topBox z 带 = 上飘窗顶板下薄盒 curtain_box_master_bay_south（2026-12-11 业主裁定帘贴玻璃；旧 R6 裁定值 z[8.7, 8.95] 随新轨位作废，2026-12-12 验收更新；2026-12-15 业主裁定全屋窗帘盒统一 25cm，房间侧北缘随 ceiling.yaml 加宽 9.24→9.15）。本断言数的是预演契约 topBox 的声明 z 带与盒几何一致。
  assert.deepEqual(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.topBox, { z: [9.15, 9.4], ceilingOnly: true, confidence: 'confirmed', status: 'confirmed' });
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
  // 2026-12-12：两件历史复核对象（master_bedside_cabinet_350_south / master_hot_season_low_dresser）退场，
  // checkedObjects 跟着现在占南带的对象走——改盯三斗柜 / 梳妆桌 / 凳。首落盘（616699ca）把清单清空，
  // verify-furniture-placement 的闭帘 warning 从此对谁都不跑，等于静默关掉一道既有检查，验收改正；
  // 清单里的 type 必须都是现行 placed 对象（否则又是一份对谁都不跑的清单）。
  const checked = MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.checkedObjects;
  assert.deepEqual(checked, ['yuanshi_dressing_1236', 'dressing_stool']);
  for (const type of checked) {
    assert.ok(master.some((item) => item.type === type), `闭帘软包络 checkedObjects 里的 ${type} 必须是现行 placed 对象`);
  }
  assert.deepEqual(MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE.retainedObjects, []);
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
  // 行内 width/depth 优先（房间相对摆位与 fixture 缩放同口径，与 verify-furniture 的
  // declaredFurnitureDims 同源）；目录仅兜底。2026-12-11 梳妆桌/凳改行内 1.2×0.4 / 0.37×0.37。
  const dims = declaredFurnitureDims(item as never);
  assert.ok(dims.width !== undefined && dims.depth !== undefined, `no dims for ${item.type}`);
  const quarterTurn = Math.round((item.rotation ?? 0) / 90) % 2 !== 0;
  const width = quarterTurn ? dims.depth! : dims.width!;
  const depth = quarterTurn ? dims.width! : dims.depth!;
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

test('dressing set uses yuanshi 1236 set + stool anchored to table', () => {
  // 2026-12-19 源氏胡桃色橡胶木伸缩化妆桌套装1236×428×752含镜替代定制梳妆柜+三斗柜。
  const tableDecl = master.find((item) => item.type === 'yuanshi_dressing_1236');
  assert.ok(tableDecl, 'missing yuanshi_dressing_1236');
  const table = placed('yuanshi_dressing_1236');
  assert.equal(table.id, 'mb.dressing_table');
  assert.equal(table.rotation, 270);
  const stoolDecl = master.find((item) => item.type === 'dressing_stool');
  assert.ok(stoolDecl, 'missing dressing_stool');
  assert.equal(anchorHostId(stoolDecl), 'mb.dressing_table');
  const stool = placed('dressing_stool');
  assert.equal(stool.id, 'mb.dressing_stool');
  const tableBox = worldAabb(table);
  const stoolBox = worldAabb(stool);
  assert.ok(stoolBox.minZ >= tableBox.minZ - GAP_EPS && stoolBox.maxZ <= tableBox.maxZ + GAP_EPS, 'stool z inside table footprint');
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
  // 2026-12-20 实测A=1.40/B=0.265+整组北端20mm影缝：柜长1.38、包络x[2.0905,2.6505] z[1.17,2.55]，
  // 前脸比包管西面x2.3855多凸出0.295（2026-12-18退台凹口挂毛巾作废）；柜深0.56、
  // wall_clearance 0 贴墙不变，mesh 深 = 台面进深 0.56 总投影。
  assert.equal(cabinetDecl.wall_clearance, 0, '2026-12-18 定版 wall_clearance 0.03→0（柜深 0.56 贴墙）');
  assertMeshMatchesDims('mb_washbasin_cabinet', FURNITURE_DIMS.mb_washbasin_cabinet.width,
    FURNITURE_DIMS.mb_washbasin_cabinet.depth, 1e-6, 'mb_washbasin_cabinet');
  // 盆/龙头规则（2026-12-18 一体盆+哑黑台面龙头，2026-12-20 A=1.40同步）：盆 0.50×0.30、盆心 local z=+0.03
  // （距墙完成面 0.28+0.03=0.31，与旧口径同值）、沿墙 local x=-0.26（柜中心z1.86，世界盆心 z=1.60不变，距包管南侧面z1.15为0.45），
  // 盆后带 0.16（台面龙头区）、盆前边 0.10；落点 = 盆心偏后 1/3（local z=-0.02，距墙 0.26）。
  const washbasinModel = buildFixture('mb_washbasin_cabinet')!;
  washbasinModel.updateMatrixWorld(true);
  const partBox = (part: string) => {
    let found: THREE.Object3D | undefined;
    washbasinModel.traverse((object) => { if (object.userData.part === part) found = object; });
    assert.ok(found, `missing part ${part}`);
    return new THREE.Box3().setFromObject(found!);
  };
  const basinBox = partBox('basin');
  const counterBox = partBox('countertop');
  assert.ok(Math.abs((basinBox.max.z - basinBox.min.z) - 0.30) < 1e-6, 'basin depth 0.30（2026-12-18 一体盆，旧台上盆 0.36 作废）');
  assert.ok(Math.abs((basinBox.min.z + basinBox.max.z) / 2 - 0.03) < 1e-6, 'basin center local z +0.03（2026-12-18，距墙 0.31 不变）');
  assert.ok(Math.abs((basinBox.min.x + basinBox.max.x) / 2 - (-0.26)) < 1e-6, 'basin center local x -0.26（2026-12-20 整组影缝柜中心z1.86，世界盆心 z=1.60不变）');
  assert.ok(Math.abs((basinBox.min.z - counterBox.min.z) - 0.16) < 1e-6, 'rear strip 0.16（2026-12-18 台面龙头区，旧 0.10 作废）');
  assert.ok(Math.abs((counterBox.max.z - basinBox.max.z) - 0.10) < 1e-6, 'front margin 0.10（2026-12-18，旧 0.06 作废）');
  const nozzleBox = partBox('faucet-nozzle');
  assert.ok(Math.abs((nozzleBox.min.z + nozzleBox.max.z) / 2 - (-0.02)) < 1e-6, 'faucet landing basin rear-third（2026-12-18 local z=-0.02，距墙 0.26）');
  // 2026-12-18 贴墙后柜背影缝消失：影缝盖板 countertop-rear-gap-flashing 随之删除，不得残留。
  const washbasinParts: string[] = [];
  washbasinModel.traverse((object) => { if (object.userData.part) washbasinParts.push(object.userData.part); });
  assert.ok(!washbasinParts.includes('countertop-rear-gap-flashing'), '2026-12-18 贴墙定版后无影缝盖板');
  const faucet = plumbPoint('faucet_mbath_vanity');
  assert.ok(faucet);
  // 2026-12-04 迭代 mbath-vanity-extend-south：柜加长到 1.50m 顶南墙，单盆有意偏北 0.35m 避开主卫门
  // 内开扫掠——龙头 z 不再居中柜体，而是与盆心对齐：cabinet.z(1.80) − 0.35 = 1.45。
  // 龙头 x 由墙线 + 半墙厚 + face_offset 重算（壁挂龙头出水口在完成面外 0.04m）。
  // 旧断言「faucet.z == cabinet.z（盆居中）」随偏北设计作废。
  // 2026-12-20 实测A=1.40+整组影缝：盆心 cabinet.z(1.86) − 0.26 = 1.60，plumbing faucet_mbath_vanity /
  // drain_mbath_vanity 沿位同步 1.82→1.87（z=1.60）与盆心对齐；
  assert.ok(Math.abs(faucet.z! - (cabinet.z! - 0.26)) < GAP_EPS, `faucet z ${faucet.z} 须与盆心对齐 cabinet.z−0.26（2026-12-20 整组影缝柜中心z1.86、盆心z=1.60不变，z=${cabinet.z! - 0.26})`);
  const faucetExpected = referenceWallPoint(faucet.wall!, faucet.wall_side!, faucet.along!, faucet.face_offset!);
  assert.ok(Math.abs(faucet.x! - faucetExpected.x) < GAP_EPS, `faucet x ${faucet.x} must be the wall reference`);
  assert.ok(Math.abs(faucet.z! - faucetExpected.z) < GAP_EPS, `faucet z ${faucet.z} must be the wall reference`);
});

test('R9 bed and bedside AABBs remain explicit', () => {
  // 关系断言（非字面量）：床东缘贴东墙线；rotation 270 换轴（世界 x 向跨度为 DIMS
  // depth，z 向跨度为 DIMS width）；床头柜东缘与床东缘对齐，两侧各留 0.08m 间隙。
  const bed = placed('yuanshi_bed_180_low');
  const bedBox = worldAabb(bed);
  const eastWall = mbWall('w_mb_east');
  assert.ok(Math.abs(bedBox.maxX - eastWall.x1) < GAP_EPS, 'bed east edge must sit on the east wall line');
  assert.ok(Math.abs((bedBox.maxX - bedBox.minX) - FURNITURE_DIMS.yuanshi_bed_180_low.depth) < GAP_EPS, 'bed world x extent must be DIMS depth (rotation 270 swaps axes)');
  assert.ok(Math.abs((bedBox.maxZ - bedBox.minZ) - FURNITURE_DIMS.yuanshi_bed_180_low.width) < GAP_EPS, 'bed world z extent must be DIMS width');
  assert.ok(Math.abs(bedBox.minZ - (bed.z! - FURNITURE_DIMS.yuanshi_bed_180_low.width / 2)) < GAP_EPS);
  assert.ok(Math.abs(bedBox.maxZ - (bed.z! + FURNITURE_DIMS.yuanshi_bed_180_low.width / 2)) < GAP_EPS);
  const north = worldAabb(placed('master_bedside_cabinet_350_north'));
  assert.ok(Math.abs(north.maxX - bedBox.maxX) < GAP_EPS, 'north cabinet east edge must align with the bed east edge');
  assert.ok(Math.abs((north.maxX - north.minX) - FURNITURE_DIMS.master_bedside_cabinet_350_north.width) < GAP_EPS, 'north cabinet world x extent must be DIMS width');
  assert.ok(Math.abs((north.maxZ - north.minZ) - FURNITURE_DIMS.master_bedside_cabinet_350_north.depth) < GAP_EPS, 'north cabinet world z extent must be DIMS depth');
  assert.ok(Math.abs((bedBox.minZ - north.maxZ) - 0.17) < 1e-3, 'north cabinet 0.17m north of 1.8m bed (2026-12-19定版居中)');
  // 2026-12-12：南床头柜改由 0.6m 三斗柜（master_dressing_cabinet_600）承担，坐东朝西锚 w_mb_east：
  // 床北移 0.35 后柜随之北移（along 3.45→3.10），解算 AABB x[3.7604,4.1604] z[8.03,8.63]
  // （仓库解算器实算），东缘贴东墙完成面 4.1604。
  const south = worldAabb(placed('yuanshi_dressing_1236'));
  assert.ok(Math.abs((south.minZ - bedBox.maxZ) - 0.172) < 1e-3, 'dressing set 0.172m south of bed');
});




test('removed master-bedroom items stay removed; living room plant survives', () => {
  assert.equal(master.some((item) => item.type === 'master_wardrobe_tall_240'), false, 'master_wardrobe_tall_240 must not appear in master_bedroom furnishings');
  assert.equal(master.some((item) => item.type === 'plant_fiddle'), false, '主卧 plant_fiddle 已删除');
  const living = house.furnishings.living_dining;
  // 绿植锚移动电视架：位置 = 电视架位置 + 声明 offset，宿主须为 ld.tv_65。
  const plantDecl = living.find((item) => item.type === 'plant_fiddle');
  assert.ok(plantDecl, 'missing plant_fiddle');
  assert.equal(anchorHostId(plantDecl), 'ld.tv_65', 'plant must anchor to ld.tv_65');
  const plantExpected = anchorExpected('yuanshi_tv_stand_127', plantDecl, living);
  const plant = placed('plant_fiddle', living);
  assert.equal(plant.type, 'plant_fiddle');
  assert.equal(plant.id, 'ld.plant_fiddle');
  assert.ok(Math.abs(plant.x! - plantExpected.x) < GAP_EPS && Math.abs(plant.z! - plantExpected.z) < GAP_EPS,
    'plant must sit at tv stand + declared anchor offset');
  assert.equal(plant.rotation, plantDecl.rotation);
});


test('low dresser and dressing cabinet stay retired; yuanshi dressing set substitutes', () => {
  assert.equal(master.some((item) => item.type === 'master_hot_season_low_dresser'), false);
  assert.equal(master.some((item) => item.id === 'mb.low_dresser'), false);
  assert.equal(master.some((item) => item.id === 'mb.dressing_cabinet'), false, '2026-12-19三斗柜随源氏套装退场');
  const tableDecl = master.find((item) => item.type === 'yuanshi_dressing_1236');
  assert.ok(tableDecl, 'missing yuanshi dressing set');
  assert.equal(tableDecl.id, 'mb.dressing_table');
  const waivers = (load(readFileSync('config/anti-penetration.yaml', 'utf8')) as { waivers?: Array<{ id: string; pair?: string[] }> }).waivers ?? [];
  assert.equal(waivers.some((w) => w.pair?.includes('mb.dressing_table') && w.pair?.includes('mb.bed_180')), false,
    'bed/dressing contact solved by position, never waiver');
});
