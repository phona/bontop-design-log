import { parseOverlayFiles } from '../../server/overlay-merge.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { load } from 'js-yaml';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { parseOverlay, mergeSceneElements } from '../../server/overlay-merge.js';
import { buildPaintCostComparison, computePaintScopeForLayout, loadPaintComparisonConfig, loadPaintScopeInputs } from '../../server/paint-cost-comparison.js';
import { computePaintScope, type PaintRegionInput, type PaintWallInput, type PaintWindowInput } from '../../shared/paint-scope.js';
import { openingsAlongWall } from '../../shared/wall-segments.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import { loadCeilingConfig } from '../../server/config-loader.js';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { BudgetCalculator } from '../../server/budget-calculator.js';

// 涂漆检视态 + 成本核算子系统（墙顶面涂装 PKG-080）。DEC-2026-10-08-C05 建立、C06 洞口扣除。
// 四道防线：
//  ① overlay 的 paint_region 声明能过 schema 校验
//  ② buildScene 真的建出 inspection-only 网格，且朝声明房间侧外偏移（不共面 z-fighting）
//  ③ 面积独立复算：声明值 vs 从 model-geometry/house.yaml 推出的几何值，逐房间对账；
//     门洞/窗洞按实扣除，且 3D 网格数、净面积、预算行项目三处必须一致
//  ④ 成本模型与 materials.yaml / base.json / control.yaml 对账，口径未拍板前不选单一情景
//  ⑤ 顶面/窗台口径：顶面 = Σ footprint − Σ 整间铝扣板投影（集成吊顶不是涂装面）；
//     湿区窗台是单独计价的特殊系统面，只进 netAreaSqm，不进普通墙漆的 ordinaryAreaSqm

const MG: any = load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
const OV: any = parseOverlayFiles();

const V: Record<string, [number, number]> = {};
for (const v of MG.vertices) V[v.id] = [v.x, v.z];
const WALLS: Array<{ id: string; a: [number, number]; b: [number, number]; height: number }> =
  MG.walls.map((w: any) => ({ id: w.id as string, a: V[w.from] as [number, number], b: V[w.to] as [number, number], height: (w.height ?? 2.8) as number }));
// suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性，
// 唯一权威实现 shared/suppression.ts（原 OV.suppress 顶层清单已删）。
const SUP = new Set<string>(suppressedWallIds(resolveLayout(MG).walls));

function resolvedWalls(): any[] {
  // finish / line_datum / suppressed 必须随墙透传（S4 起涂漆带住在墙对象上，
  // 完成面偏移由 wallFaceOffset 按 line_datum 解算；suppress 墙不进场景）。
  return MG.walls.map((w: any) => ({
    id: w.id, x1: V[w.from][0], z1: V[w.from][1], x2: V[w.to][0], z2: V[w.to][1], height: (w.height ?? 2.8),
    ...(w.finish ? { finish: w.finish } : {}),
    ...(w.line_datum ? { line_datum: w.line_datum } : {}),
    ...(w.suppressed ? { suppressed: w.suppressed } : {}),
  }));
}

/** 全部涂漆带（面层配方下沉 S4：paint_region → 墙对象 finish.paint_bands）。 */
function paintBands(): Array<any & { wall: string }> {
  return (MG.walls ?? []).flatMap((w: any) => (w.finish?.paint_bands ?? []).map((b: any) => ({ ...b, wall: w.id })));
}

/** 全部顶面涂装房间（S4：paint_ceiling_region → 房间特征 ceiling_finish）。 */
function ceilingPaintRooms(): string[] {
  return (MG.rooms ?? []).filter((r: any) => r.ceiling_finish?.paint === true).map((r: any) => String(r.id));
}

function sceneWithPaintRegions() {
  // 与 app 实际路径一致：rooms 用 resolved 房间（带 x/z/width/depth/area，涂漆平面靠房间
  // 中心点决定朝哪一侧外偏移）；walls 用 resolved 墙（带 segments/openings/finish/line_datum）。
  // 面层配方下沉（S4）后涂漆带住在墙对象上，走 mergeSceneElements 一次拿全（与 App 同路径）。
  const layout = resolveLayout(MG);
  const merged = mergeSceneElements(layout.walls as any, parseOverlayFiles());
  return buildScene({
    walls: layout.walls,
    rooms: layout.rooms,
    elements: merged,
    furnishings: {},
  } as any);
}

// 只收**墙面**涂漆网格：S4 起飘窗涂装（paint_sill_region）与墙涂装共用 'wall-paint'
// 检视层标签，但住在 bay_sill.finish.paint 里，userData.type 仍是各自的语义标签。
function paintMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o: any) => {
    if (o.userData?.inspectionLayer === 'wall-paint' && o.userData?.type === 'paint_region') out.push(o as THREE.Mesh);
  });
  return out;
}

/**
 * L2 独立复算：房间 boundary 每条边被未 suppress 的实体墙覆盖的长度。
 * 与 tmp/verify-wall-tile.ts 的 tileableOf 同款算法（几何交叉，不用正则、不用顶点同一性），
 * 不读 overlay 声明，所以能真正独立验证声明值。
 */
/** 轴对齐矩形的并集面积（重叠只算一次）。独立实现，不借用 server 侧同名私有函数。 */
function rectangleUnion(rects: Array<[number, number, number, number]>): number {
  if (!rects.length) return 0;
  const xs = [...new Set(rects.flatMap(([x1, , x2]) => [x1, x2]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x1 = xs[i], x2 = xs[i + 1];
    const spans = rects
      .filter(([a, , b]) => a < x2 && b > x1)
      .map(([, z1, , z2]) => [z1, z2] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    let covered = 0, start = Number.NaN, end = Number.NaN;
    for (const [z1, z2] of spans) {
      if (!Number.isFinite(start)) { start = z1; end = z2; }
      else if (z1 <= end + 1e-9) end = Math.max(end, z2);
      else { covered += end - start; start = z1; end = z2; }
    }
    if (Number.isFinite(start)) covered += end - start;
    area += (x2 - x1) * covered;
  }
  return area;
}

/**
 * L2 独立复算（顶面涂装面积）：从 config 现算，不读 scope 结果、不读 ceilingAreaByRoom。
 *
 *   顶面 = Σ(overlay 的 paint_ceiling_region 房间 footprint)
 *        − Σ(该房间内 aluminum_buckle 铝扣板吊顶的投影 ∩ 房间边界)
 *
 * footprint 走 resolveLayout(MG) 的房间面积，铝扣板投影走 loadCeilingConfig() 的 area 矩形。
 * 与 server/paint-cost-comparison.ts 的 computePaintScopeForLayout 同款算法、独立实现
 * （同 paintFaceCoverage 与 tmp/verify-wall-tile.ts 的 tileableOf 的关系）。
 *
 * 为什么必须复算：旧口径把两间卫浴的**整间铝扣板顶面**（客卫 3.15㎡ / 主卫 4.576㎡）
 * 当成普通乳胶漆顶面计费，顶面因此虚高成 110.95㎡。集成吊顶不是涂装面，
 * 必须在普通墙漆口径里按投影扣除。
 */
function ceilingPaintAreaFromConfig(): { byRoom: Record<string, number>; total: number } {
  const layout = resolveLayout(MG);
  const roomById = new Map(layout.rooms.map((room) => [room.id, room]));
  const ceilingZones = loadCeilingConfig();
  const byRoom: Record<string, number> = {};
  // S4：顶面涂装是房间特征 ceiling_finish（原 paint_ceiling_region 平级元素已下沉）
  for (const roomId of ceilingPaintRooms()) {
    const room = roomById.get(roomId);
    if (!room) throw new Error(`ceiling_finish references unknown room ${roomId}`);
    const footprint = room.area ?? room.width * room.depth;
    const bounds: [number, number, number, number] = [
      room.x - room.width / 2, room.z - room.depth / 2,
      room.x + room.width / 2, room.z + room.depth / 2,
    ];
    const buckles = ceilingZones
      .filter((zone) => zone.room === room.id && zone.type === 'aluminum_buckle' && zone.area)
      .map((zone) => {
        const [x1, z1, x2, z2] = zone.area!;
        return [
          Math.max(x1, bounds[0]), Math.max(z1, bounds[1]),
          Math.min(x2, bounds[2]), Math.min(z2, bounds[3]),
        ] as [number, number, number, number];
      })
      .filter(([x1, z1, x2, z2]) => x2 > x1 && z2 > z1);
    byRoom[room.id] = Math.max(0, footprint - rectangleUnion(buckles));
  }
  return { byRoom, total: Object.values(byRoom).reduce((sum, value) => sum + value, 0) };
}

// 面层配方下沉（2026-11-07 issue #98 第三阶段 S4）：涂漆带不再是 overlay 平级元素，
// 而是墙对象的 finish.paint_bands——schema（WallPaintBandSchema）仍在 overlay-merge，
// 「声明自洽」的断言改从墙特征读（计数与字段口径逐条未变）。
test('paint band declarations are well formed: 33 segments with explicit height/room', () => {
  const regions: any[] = paintBands();
  // DEC-2026-10-08-C06：入户花园出范围（开发商已做好，收房后再定），4 段声明已删
  // PR #270（2026-11-27 实测回填）：主卫东墙 1 段按防溅带砖漆互斥拆为 4 段（+3）、
  // 客卫东开放洗漱区上段删（−1，干湿分离放弃后防溅带迁南墙），31 → 33，净 +2
  // 2026-11-30 阶段 2 几何重标：客卫合并成一间、w_gbath_east_open_vanity / w_gbath_west_open_vanity /
  // master_bedroom 侧 w_mbath_east 四条带没了、w_st_east 拆薄/厚段各两面，33 → 31，净 −2。
  assert.equal(regions.length, 33, '当前显式涂装墙段 33 段（PR #270：主卫东墙拆 4 段 +3、客卫东上段删 −1，净 +2；2026-11-30 阶段 2 重标中段 33→31，B4 随后把两段开放洗漱区漆带挂回，回到 33）');
  for (const r of regions) {
    // DEC-2026-10-09-P07 砖漆互斥后，6 段声明带 bottom（让出防水砖带）；未写的仍默认 0
    assert.ok(r.bottom === undefined || r.bottom === 0 || r.bottom > 0, `${r.id} bottom 必须是非负标高`);
    if (r.bottom !== undefined && r.bottom > 0) assert.ok(r.height > r.bottom, `${r.id} height(顶面) 必须大于 bottom`);
    assert.ok(r.height > 0, `${r.id} height 必须为正`);
    assert.ok(r.along[1] > r.along[0], `${r.id} along 区间必须为正`);
    assert.ok(r.wall.length > 0, `${r.id} 必须挂在墙对象上`);
    assert.ok(r.room.length > 0, `${r.id} 必须声明归属房间`);
  }
});

test('mergeSceneElements 把墙的涂漆带透传成 wall 元素特征（S4 下沉后无平级元素）', () => {
  const parsed = parseOverlayFiles();
  const merged = mergeSceneElements(resolvedWalls(), parsed);
  const regions: any[] = merged.flatMap((e: any) => (e.type === 'wall' ? e.finish?.paint_bands ?? [] : []));
  assert.equal(regions.length, 33); // PR #270：主卫东墙拆 4 段 +3、客卫东上段删 −1，净 +2；2026-11-30 阶段 2 重标后回到 33，见上
});

test('buildScene emits paint meshes with reversible initial state, split at door openings', () => {
  const scene: any = sceneWithPaintRegions();
  assert.deepEqual(scene.unsupported ?? [], [], '所有 paint_region 都必须能落地');
  const meshes = paintMeshes(scene.exportRoot);
  const regionIds = [...new Set(meshes.map((mesh: any) => mesh.userData.regionId))];
  assert.equal(regionIds.length, 33, '每条wall paint选择都有独立声明（PR #270：净 +2；2026-11-30 阶段 2 重标后回到 33）');
  assert.ok(meshes.length > 32, `门洞必须把声明拆成多块平面，实际 ${meshes.length} 块`);
  for (const mesh of meshes) {
    assert.equal(mesh.visible, false, '默认不可见（检视态开关按需开启）');
    assert.equal(mesh.renderOrder, 0);
    assert.equal((mesh.userData as any).inspectionVisibleOnly, true);
    assert.equal((mesh.userData as any).inspectionLayer, 'wall-paint');
    assert.ok(typeof (mesh.userData as any).roomId === 'string' && (mesh.userData as any).roomId.length > 0);
    assert.ok(typeof (mesh.userData as any).regionId === 'string' && (mesh.userData as any).regionId.length > 0);
    const material = mesh.material as THREE.MeshStandardMaterial;
    assert.equal(material.depthTest, true);
    assert.equal(material.opacity, 0.38);
  }
});

test('every door opening on a declared wall is split out of the paint planes', () => {
  const scene: any = sceneWithPaintRegions();
  const meshes = paintMeshes(scene.exportRoot);
  // 逐段声明统计拆分后的矩形数：有门洞穿过的必须是 2~3 块（左条/右条/门楣条）
  const byRegion = new Map<string, THREE.Mesh[]>();
  for (const mesh of meshes) {
    const regionId = String((mesh as any).userData.regionId);
    (byRegion.get(regionId) ?? byRegion.set(regionId, []).get(regionId)!).push(mesh);
  }
  const splitRegions = [...byRegion.entries()].filter(([, group]) => group.length > 1);
  // 2026-11-30 阶段 2 重标：客卫/主卧侧漆带增删后，被门洞穿过的声明 11→10。
  assert.equal(splitRegions.length, 10, '当前8房范围内有10段声明被门洞穿过');
  for (const [regionId, group] of splitRegions) {
    assert.ok(group.length >= 2 && group.length <= 3, `${regionId} 拆成 ${group.length} 块`);
  }
  // 全部 mesh 的净面积必须小于毛面积（洞真的被扣掉了）
  const net = meshes.reduce((sum: number, mesh: any) => {
    const g = mesh.geometry.parameters;
    return sum + g.width * g.height;
  }, 0);
  const gross = paintBands()
    .reduce((sum: number, e: any) => sum + (e.along[1] - e.along[0]) * (e.height - (e.bottom ?? 0)), 0);
  assert.ok(Math.abs(gross - 166.352) <= 0.02, `毛墙面 ${gross.toFixed(3)}`); // 2026-11-30 阶段 2 重标：漆带随新墙线重画且两段开放洗漱区漆带挂回，174.248→166.352（PR #270 重算，毛墙面 −10.319）（逐段分项已闭合：w_cent_south −1.862、w_ent_south_w −0.868、主卧 w_mbath_east −2.604、西北次卧开放洗漱区 −1.792、客卫西开放洗漱区 −0.875、客卫东开放洗漱区下段通高 +0.648/上段删 −1.275、主卫东墙拆 4 段 −0.347、主卧 w_nw_south −0.952、西北次卧 w_nw_south −0.588、主走廊 w_nw_south +0.364、w_st_north ×2 −0.056、w_be_north −0.112）
  assert.ok(Math.abs(net - 145.38) <= 0.02, `净墙面 ${net.toFixed(3)}`); // 2026-11-30 阶段 2 重标：152.74→145.38（PR #270 重算：毛墙面 −10.319，门洞扣减 +0.728（入户门洞拓宽等），净 −11.046；网格求和与 scope 差 0.003 为拆分浮点尾差）
});

test('splitRectByGaps keeps the lintel above a door and both side strips', () => {
  // 门洞 0.9m 宽、2.1m 高，落在 3.0m 宽、2.8m 高的墙中段
  const rects = computePaintScope(
    [{ id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [] }],
    [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }],
    [],
  ).regions[0].rects;
  assert.equal(rects.length, 1, '没有洞口时应保持整块');
  const gapped = computePaintScope(
    [{
      id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8,
      openings: [{ id: 'd', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, room: 'room' }],
    }],
    [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }],
    [],
  ).regions[0];
  // 拆法：洞口以下分左右两条，洞口以上是一条通长带（楣上整段都要刷）
  const pieces = gapped.rects;
  assert.equal(pieces.length, 3, '左条 + 右条 + 门楣上通长带');
  const left = pieces.find((p) => p.from === 0 && p.to === 1.05 && p.bottom === 0 && p.top === 2.1);
  const right = pieces.find((p) => p.from === 1.95 && p.to === 3 && p.bottom === 0 && p.top === 2.1);
  const lintel = pieces.find((p) => p.from === 0 && p.to === 3 && p.bottom === 2.1 && p.top === 2.8);
  assert.ok(left && right && lintel, '三块矩形的位置与竖向带必须正确');
  assert.ok(Math.abs(gapped.netAreaSqm - (1.05 * 2.1 + 1.05 * 2.1 + 3 * 0.7)) < 1e-6);
  assert.ok(Math.abs(gapped.grossAreaSqm - 3 * 2.8) < 1e-6);
  assert.ok(Math.abs(gapped.gaps[0].areaSqm - 0.9 * 2.1) < 1e-6, '门洞占位 0.9×2.1');
});

test('window declarations only deduct when along is resolvable, and warn when not', () => {
  // openings 必填（2026-10-14 阶段 4）：本场景没有门洞，所以显式给空数组。
  // 旧代码允许整个字段缺席，那等于把「忘了传洞口」和「墙上真的没有洞」混为一谈。
  const wallWithWindow: PaintWallInput = { id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [] };
  const windowWithAlong: PaintWindowInput = { id: 'win_a', wall: 'w', along: [1.0, 2.5], sill: 2.0, height: 0.7 };
  const scope = computePaintScope([wallWithWindow], [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }], [windowWithAlong]);
  assert.ok(Math.abs(scope.windowGapAreaSqm - 1.5 * 0.7) < 1e-6, '窗洞沿墙 1.5m × 窗带 0.7m');
  assert.ok(Math.abs(scope.netWallAreaSqm - (3 * 2.8 - 1.5 * 0.7)) < 1e-6, '净面积 = 毛 − 窗洞');
  // 合成场景没有任何 bay_sill，本不该有相邻飘窗接缝 warning
  assert.deepEqual(scope.warnings, []);

  const windowWithoutAlong: PaintWindowInput = { id: 'win_b', wall: 'w', sill: 2.0, height: 0.7 };
  const warned = computePaintScope([wallWithWindow], [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }], [windowWithoutAlong]);
  assert.equal(warned.windowGapAreaSqm, 0, '定位不了就不能扣');
  assert.equal(warned.warnings.length, 1, '但必须告警——显形而不是静默少扣');
  assert.match(warned.warnings[0], /win_b/);
});

test('paint plane is offset toward the declared room instead of the wall centreline', () => {
  const scene: any = sceneWithPaintRegions();
  const meshes = paintMeshes(scene.exportRoot);
  const wallById = new Map(WALLS.map((w) => [w.id, w]));
  for (const mesh of meshes) {
    const wall = wallById.get(String((mesh as any).userData.wallId))!;
    assert.ok(wall, 'paint_region 引用的墙必须存在');
    const room = MG.rooms.find((r: any) => r.id === (mesh as any).userData.roomId);
    assert.ok(room, 'paint_region 声明的房间必须存在');
    const pts = room.boundary.map((id: string) => V[id]);
    const centroid = {
      x: pts.reduce((s: number, p: [number, number]) => s + p[0], 0) / pts.length,
      z: pts.reduce((s: number, p: [number, number]) => s + p[1], 0) / pts.length,
    };
    const cx = wall.a[0], cz = wall.a[1];
    const dx = wall.b[0] - cx, dz = wall.b[1] - cz;
    const len = Math.hypot(dx, dz) || 1;
    const left = { x: -dz / len, z: dx / len };
    const toRoom = { x: centroid.x - mesh.position.x, z: centroid.z - mesh.position.z };
    const side = toRoom.x * left.x + toRoom.z * left.z;
    assert.ok(Math.abs(side) > 1e-6, `${(mesh as any).userData.objectId} 平面不应落在墙中心线上`);
    const alongNormal = Math.abs(mesh.position.x - (cx + dx / 2) - left.x * 0.068) + Math.abs(mesh.position.z - (cz + dz / 2) - left.z * 0.068);
    assert.ok(alongNormal < 1e-6 || Math.abs(side) > 0.06, `${(mesh as any).userData.objectId} 偏移必须指向房间侧`);
  }
});

test('double-sided painted walls keep both faces without coplanar overlap', () => {
  const scene: any = sceneWithPaintRegions();
  const meshes = paintMeshes(scene.exportRoot);
  const byWall = new Map<string, THREE.Mesh[]>();
  for (const mesh of meshes) {
    const wallId = String((mesh as any).userData.wallId);
    (byWall.get(wallId) ?? byWall.set(wallId, []).get(wallId)!).push(mesh);
  }
  const shared = [...byWall.entries()].filter(([, group]) => group.length > 1);
  assert.ok(shared.length >= 4, '双面涂漆墙：w_mb_east / w_st_east / w_be_west / w_nw_south / w_mbath_east / w_ent_west / w_ent_south_w');
  for (const [wallId, group] of shared) {
    // 一段声明被门洞拆成多块，但 (墙, 声明) → 房间必须唯一；不同声明（= 不同面）房间必须不同
    const roomsByRegion = new Map<string, Set<string>>();
    for (const mesh of group) {
      const regionId = String((mesh as any).userData.regionId);
      const roomId = String((mesh as any).userData.roomId);
      (roomsByRegion.get(regionId) ?? roomsByRegion.set(regionId, new Set()).get(regionId)!).add(roomId);
    }
    for (const [regionId, rooms] of roomsByRegion) {
      assert.equal(rooms.size, 1, `${wallId}/${regionId} 只能归属一个房间`);
    }
    // DEC-2026-10-09-P07 砖漆互斥后，同一房间在同一面墙上可以上下分段（让出砖带），
    // 所以「每个涂漆面必须是不同房间」这条老不变量已不成立。真实不变量是：
    // **同墙同房的两块平面只在沿墙与竖向同时重叠时才共面**（竖向带重叠才会 z-fighting
    // 是旧口径）。竖向带从网格世界位置与 PlaneGeometry 高度还原：
    // position.y = (bottom+top)/2，height = top-bottom；沿墙区间从网格中心投影到墙
    // 轴线还原（平面朝房间侧偏移不影响沿墙投影）。
    // PR #270：2026-11-27 主卫东墙单段漆按防溅带拆为 4 段后，mid_left [0,0.05] 与
    // mid_right [1.10,1.76] 共用竖向带 [0.77,1.10] 但沿墙不交——竖向单维重叠不再是
    // 共面判据，旧断言在此误报 0.330m。
    const roomGroups = new Map<string, THREE.Mesh[]>();
    for (const mesh of group) {
      const roomId = String((mesh as any).userData.roomId);
      (roomGroups.get(roomId) ?? roomGroups.set(roomId, []).get(roomId)!).push(mesh);
    }
    for (const [roomId, faces] of roomGroups) {
      const wall = WALLS.find((w) => w.id === wallId)!;
      const dx = wall.b[0] - wall.a[0], dz = wall.b[1] - wall.a[1];
      const wallLen = Math.hypot(dx, dz) || 1;
      const bands = faces.map((mesh) => {
        mesh.updateWorldMatrix(true, false);
        const height = (mesh.geometry as any).parameters?.height ?? 0;
        const width = (mesh.geometry as any).parameters?.width ?? 0;
        const mid = mesh.position.y;
        const alongCenter = ((mesh.position.x - wall.a[0]) * dx + (mesh.position.z - wall.a[1]) * dz) / wallLen;
        return { bottom: mid - height / 2, top: mid + height / 2, from: alongCenter - width / 2, to: alongCenter + width / 2, id: String((mesh as any).userData.regionId) };
      });
      for (let i = 0; i < bands.length; i++) {
        for (let j = i + 1; j < bands.length; j++) {
          // 同一段声明被门洞拆成多块，竖向带本来就重合，跳过
          if (bands[i].id === bands[j].id) continue;
          const vOverlap = Math.min(bands[i].top, bands[j].top) - Math.max(bands[i].bottom, bands[j].bottom);
          const hOverlap = Math.min(bands[i].to, bands[j].to) - Math.max(bands[i].from, bands[j].from);
          assert.ok(!(vOverlap > 1e-6 && hOverlap > 1e-6), `${wallId}/${roomId} 的 ${bands[i].id} 与 ${bands[j].id} 竖向带重叠 ${vOverlap.toFixed(3)}m 且沿墙重叠 ${hOverlap.toFixed(3)}m → 共面 z-fighting`);
        }
      }
    }
    // 两个面的平面必须分开偏移，否则共面 z-fighting
    const firstOfEachRoom = new Map<string, THREE.Mesh>();
    for (const mesh of group) {
      const roomId = String((mesh as any).userData.roomId);
      if (!firstOfEachRoom.has(roomId)) firstOfEachRoom.set(roomId, mesh);
    }
    const anchors = [...firstOfEachRoom.values()];
    for (let i = 1; i < anchors.length; i++) {
      const distance = Math.hypot(anchors[i].position.x - anchors[0].position.x, anchors[i].position.z - anchors[0].position.z);
      assert.ok(distance > 0.1, `${wallId} 的两个涂漆面必须分开（否则共面 z-fighting），实际间距 ${distance.toFixed(3)}m`);
    }
  }
});

test('paint_region references only existing, non-suppressed walls and stays in span', () => {
  const { regions } = loadPaintScopeInputs();
  const wallLength = new Map(WALLS.map((w) => [w.id, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])]));
  for (const region of regions) {
    assert.ok(!SUP.has(region.wall), `${region.id} 不得引用被 suppress 的墙 ${region.wall}`);
    assert.ok(wallLength.has(region.wall), `${region.id} 引用的墙必须存在`);
    const total = wallLength.get(region.wall)!;
    assert.ok(region.along[0] >= -1e-9 && region.along[1] <= total + 1e-9, `${region.id} along 不得越界`);
  }
});

test('paint wall segments and ceiling footprints are independently selected and calculated', () => {
  const inputs = loadPaintScopeInputs();
  const openingGapsByWall = new Map<string, Array<{ from: number; to: number; bottom: number; top: number }>>();
  for (const wall of resolveLayout(MG).walls as any[]) {
    const gaps = openingsAlongWall({
      id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2,
      ...(wall.segments ? { segments: wall.segments } : {}),
      ...(wall.height !== undefined ? { height: wall.height } : {}),
      openings: wall.openings ?? [],
    } as any);
    if (gaps.length) openingGapsByWall.set(wall.id, gaps.map((g) => ({ from: g.from, to: g.to, bottom: g.bottom, top: g.top })));
  }

  // Independent wall calculation follows only explicitly selected paint_region segments.
  const expectedWallByRoom = new Map<string, number>();
  let expectedGrossWall = 0;
  let expectedDoorGaps = 0;
  for (const region of inputs.regions) {
    const span = region.along[1] - region.along[0];
    const bottom = region.bottom ?? 0;
    const top = region.height ?? 2.8;
    let area = span * (top - bottom);
    expectedGrossWall += area;
    for (const gap of openingGapsByWall.get(region.wall) ?? []) {
      const horizontal = Math.min(gap.to, region.along[1]) - Math.max(gap.from, region.along[0]);
      const vertical = Math.min(gap.top, top) - Math.max(gap.bottom, bottom);
      if (horizontal > 1e-9 && vertical > 1e-9) {
        const deduction = horizontal * vertical;
        area -= deduction;
        expectedDoorGaps += deduction;
      }
    }
    const rounded = +area.toFixed(3);
    expectedWallByRoom.set(region.room, +( (expectedWallByRoom.get(region.room) ?? 0) + rounded ).toFixed(3));
  }

  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const scope = computePaintScopeForLayout(layout, catalog, inputs);
  assert.deepEqual([...Object.keys(scope.wallAreaByRoom)].sort(), [...expectedWallByRoom.keys()].sort());
  for (const [room, area] of expectedWallByRoom) {
    assert.ok(Math.abs(scope.wallAreaByRoom[room] - area) <= 0.02, `${room} selected wall area ${scope.wallAreaByRoom[room]} ≠ independent declaration calculation ${area}`);
  }
  assert.ok(Math.abs(scope.grossWallAreaSqm - expectedGrossWall) <= 0.02);
  assert.ok(Math.abs(scope.doorGapAreaSqm - expectedDoorGaps) <= 0.02);

  // A ceiling selection is independently read from paint_ceiling_region and subtracts only
  // aluminium-buckle projections; it does not depend on which rooms have painted walls.
  const ceiling = ceilingPaintAreaFromConfig();
  assert.ok(Math.abs(scope.ceilingAreaSqm - ceiling.total) <= 0.02);
  // 2026-11-30 阶段 2 重标：主走廊 footprint 随走廊新墙线重画，5.098→4.495。
  assert.equal(scope.ceilingAreaByRoom.main_corridor, 4.495);

  // Removing one selected wall face changes wall area only; the top selection remains intact.
  const partialWallScope = computePaintScopeForLayout(layout, catalog, {
    ...inputs,
    regions: inputs.regions.filter((region) => region.id !== 'paint_main_corridor_w_nw_south'),
  });
  assert.ok(partialWallScope.wallAreaByRoom.main_corridor < scope.wallAreaByRoom.main_corridor);
  assert.equal(partialWallScope.ceilingAreaByRoom.main_corridor, scope.ceilingAreaByRoom.main_corridor);
});
/**
 * 顶面独立复算：Σ(8 间 footprint) − Σ(两间卫浴整间铝扣板投影) = 113.654㎡（PR #270 后；
 * 2026-11-16 量价算法审计 D1：主卧圆角 −0.2146㎡）。
 * 全部从 config 现算（resolveLayout + loadCeilingConfig + overlay 的 paint_ceiling_region），
 * 不写死旧的 103.224 冒充复算。
 */
test('ceiling paint area equals the config footprints minus the whole-room aluminium-buckle projections', () => {
  const recomputed = ceilingPaintAreaFromConfig();
  // footprint 口径先自证：8 间 paint_ceiling_region 合计 128.627㎡（客餐厅 47.294 + 主卧 26.404 +
  // 书房 12.360 + 西北次卧 12.608 + 东南客房 13.318 + 主走廊 4.495 + 主卫 7.626 + 客卫 4.521；
  // 2026-11-30 阶段 2 几何重标：各房间 footprint 随新墙线多边形重画，127.291→128.627。
  assert.ok(Math.abs(recomputed.total + (7.6264875 + 4.521274) - 128.627) <= 0.02,
    `扣除前 footprint 合计应约 128.627 ㎡，实算 ${(recomputed.total + 7.6264875 + 4.521274).toFixed(3)}`); // 2026-11-30 阶段 2 重标
  // 涂装顶面：两间卫浴的整间铝扣板顶面（客卫 4.851㎡ / 主卫 8.787㎡）不是普通乳胶漆面，必须扣除
  // （扣除量按铝扣板投影与房间面积的交集取：主卫包围盒投影 8.8305 比房间面积大 0.0435——
  // 西北角 r=0.45 弧墙切角，包围盒口径会多扣这块切角）
  assert.ok(Math.abs(recomputed.total - 116.479) <= 0.02,
    `顶面涂装面积应约 116.479 ㎡（128.627 − 客卫 4.521 − 主卫 7.626），实算 ${recomputed.total.toFixed(3)}`);
  assert.ok(Math.abs((128.627 - recomputed.total) - 12.148) <= 0.02,
    `铝扣板扣除量应为 12.148 ㎡（4.521274 + 7.6264875），实算 ${(128.627 - recomputed.total).toFixed(3)}`);

  // 独立复算必须与 server 侧口径逐分对账：同一个数字不能有两套算法
  const catalog = ProjectCatalog.load('.');
  const scope = computePaintScopeForLayout(resolveLayout(MG), catalog, loadPaintScopeInputs());
  assert.ok(Math.abs(scope.ceilingAreaSqm - recomputed.total) <= 0.02,
    `scope.ceilingAreaSqm=${scope.ceilingAreaSqm} 与独立复算 ${recomputed.total.toFixed(3)} 不一致`);
});

test('paint_region rooms equal the catalog rooms whose wall_finish is paint', () => {
  const { regions } = loadPaintScopeInputs();
  const declared = new Set(regions.map((r) => r.room));
  const catalog = ProjectCatalog.load('.');
  const finished = new Set(catalog.getRooms().filter((r) => r.wall_finish === 'paint').map((r) => r.id));
  assert.deepEqual([...declared].sort(), [...finished].sort(), '声明范围必须与 house.yaml 的 wall_finish 意图一致');
  // 2026-10-08 业主裁定：入户花园开发商已做好墙面，本期不刷
  assert.equal(catalog.getRooms().find((r) => r.id === 'entry_garden')?.wall_finish, 'unpainted');
  assert.ok(!declared.has('entry_garden'), '入户花园不在涂装范围');
  // 边缘房间：都不在涂装范围（guest_bath 2026-10-07 终裁改"带+漆"后已入涂装范围）
  for (const outOfScope of ['elevator_shaft', 'kitchen', 'balcony']) {
    assert.ok(!declared.has(outOfScope), `${outOfScope} 不在涂装范围`);
  }
  for (const notModeled of ['west_platform', 'south_balcony']) {
    assert.ok(!declared.has(notModeled), `${notModeled} 不是 model-geometry 的房间，不得出现在声明里`);
  }
});

test('wall paint regions and ceiling paint footprints can be selected independently by room', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const inputs = loadPaintScopeInputs();
  const baseline = computePaintScopeForLayout(layout, catalog, inputs);

  // Keep the corridor wall intent/regions but omit its independent ceiling selector.
  const corridorWallOnly = computePaintScopeForLayout(layout, catalog, {
    ...inputs,
    ceilingRooms: inputs.ceilingRooms.filter((region) => region.room !== 'main_corridor'),
  });
  assert.ok(corridorWallOnly.wallAreaByRoom.main_corridor > 0);
  assert.equal(corridorWallOnly.ceilingAreaByRoom.main_corridor, undefined);
  assert.ok(Math.abs(corridorWallOnly.ceilingAreaSqm - (baseline.ceilingAreaSqm - 4.495)) < 0.01); // 2026-11-30 阶段 2 重标：主走廊顶面 5.098→4.495

  // Conversely, make corridor walls explicitly unpainted and omit their wall regions,
  // while retaining the ceiling selector. The ceiling remains a selected 3.75㎡ surface.
  const corridorCeilingOnlyCatalog = Object.create(catalog) as ProjectCatalog;
  corridorCeilingOnlyCatalog.getRooms = () => catalog.getRooms().map((room) =>
    room.id === 'main_corridor' ? { ...room, wall_finish: 'unpainted' } : room,
  );
  const corridorCeilingOnly = computePaintScopeForLayout(layout, corridorCeilingOnlyCatalog, {
    ...inputs,
    regions: inputs.regions.filter((region) => region.room !== 'main_corridor'),
  });
  assert.equal(corridorCeilingOnly.wallAreaByRoom.main_corridor, undefined);
  assert.equal(corridorCeilingOnly.ceilingAreaByRoom.main_corridor, 4.495); // 2026-11-30 阶段 2 重标：主走廊顶面 5.098→4.495
  assert.ok(Math.abs(corridorCeilingOnly.ceilingAreaSqm - baseline.ceilingAreaSqm) < 0.01);
});

test('duplicate whole-room ceiling selectors fail instead of silently collapsing to one footprint', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const inputs = loadPaintScopeInputs();
  const corridor = inputs.ceilingRooms.find((region) => region.room === 'main_corridor');
  assert.ok(corridor);
  assert.throws(
    () => computePaintScopeForLayout(layout, catalog, {
      ...inputs,
      ceilingRooms: [...inputs.ceilingRooms, { ...corridor, id: 'paint_ceiling_main_corridor_duplicate' }],
    }),
    /multiple paint_ceiling_region declarations for room main_corridor/,
  );
});

test('ceiling-only paint selection can run without any wall paint regions', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const inputs = loadPaintScopeInputs();
  const noWallFinishCatalog = Object.create(catalog) as ProjectCatalog;
  noWallFinishCatalog.getRooms = () => catalog.getRooms().map((room) => ({ ...room, wall_finish: 'unpainted' }));

  const ceilingOnly = computePaintScopeForLayout(layout, noWallFinishCatalog, {
    ...inputs,
    regions: [],
    sillRegions: [],
  });
  assert.deepEqual(ceilingOnly.wallAreaByRoom, {});
  assert.equal(ceilingOnly.netWallAreaSqm, 0);
  assert.equal(ceilingOnly.ceilingAreaSqm, 116.479); // PR #270 重算；2026-11-16 D1 主卧圆角 −0.2146；2026-11-30 阶段 2 重标 113.654→116.479
});

test('net area equals gross minus door and window gaps, and matches the budget line items', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const scope = computePaintScopeForLayout(layout, catalog, loadPaintScopeInputs());
  // 2026-11-30 阶段 2 重标：门洞随墙线/门位重画，占位 21.509→20.973。
  assert.ok(Math.abs(scope.doorGapAreaSqm - 20.973) <= 0.02, `门洞占位 ${scope.doorGapAreaSqm}（PR #270：20.781→21.509，主因 d_bnw 0.90×2.10→0.98×2.445，2026-11-26 实测 MW 980/MH 2445；其余随墙段/门位实测调整；2026-11-30 阶段 2 重标 21.509→20.973）`);
  assert.equal(scope.windowGapAreaSqm, 0, '窗洞当前为 0：窗全在 suppress 的玻璃幕墙上');
  assert.ok(Math.abs(scope.grossWallAreaSqm - 166.352) <= 0.02, `毛墙面 ${scope.grossWallAreaSqm}`); // 2026-11-30 阶段 2 重标：漆带随新墙线重画且两段开放洗漱区漆带挂回，174.248→166.352
  assert.ok(Math.abs(scope.netWallAreaSqm - 145.383) <= 0.02, `净墙面 ${scope.netWallAreaSqm}`); // 2026-11-30 阶段 2 重标：152.743→145.383
  assert.ok(Math.abs(scope.netWallAreaSqm - (scope.grossWallAreaSqm - scope.doorGapAreaSqm - scope.windowGapAreaSqm)) <= 0.01);
  assert.ok(Math.abs(scope.ceilingAreaSqm - 116.479) <= 0.02, `顶面 ${scope.ceilingAreaSqm}`); // PR #270 重算；2026-11-16 D1 主卧圆角 −0.2146；2026-11-30 阶段 2 重标 113.654→116.479
  assert.ok(Math.abs(scope.netAreaSqm - 302.863) <= 0.02, `墙+顶+窗台净面积 ${scope.netAreaSqm}`); // 2026-11-30 阶段 2 重标：净墙 152.743→145.383、顶面 113.654→116.479、窗台重画，310.71→302.863
  // 相邻飘窗背靠背的端面按「算 0 次」剔除后留 5 条指名 warning（bayCoversCap 安全网；
  // PR #270：主卫西飘窗北移、主卧西中飘窗几何调整后，一处背靠背接缝不再重合、改为外露计入，6→5）
  // 2026-11-30 阶段 2 重标：相邻飘窗几何调整后内部接缝 5→4。
  assert.equal(scope.warnings.length, 4, `相邻飘窗内部接缝 warning：${scope.warnings.length} 条`);
  assert.ok(scope.warnings.every((w) => /excluded as an internal seam/.test(w)), 'warnings 只能是内部接缝剔除，不应夹带别的问题');

  // 顶面旧值 110.95㎡ 错在：把客卫 3.15㎡ / 主卫 4.576㎡ 的**整间铝扣板顶面**当成普通
  // 乳胶漆顶面计费。集成吊顶不是涂装面，必须按投影从被选中的顶面 footprint 里扣除。

  // 窗台分两种计费口径：主卫上飘窗刷**防霉漆**（finish=anti_mold，单独计价、待分项报价），
  // 其余 8 处上飘窗 2026-10-09 业主裁定「都算上」，按普通乳胶漆计入 ordinaryAreaSqm。
  // 历史修正留档：旧窗台值曾因 BaySillGeometry.reverse() 原地反转污染 wallPath，start_end
  // 被配成横跨整条窗台的 1.803m 斜肢（1.046㎡）而非 1.1m 真端面（0.638㎡）；2026-10-09
  // 精度口径又修掉逐段 round3 累加的误差（4.198 → 4.193㎡，与独立三角网格复算一致）。
  // 2026-11-30 阶段 2 重标：窗台面随宿主墙/房间新线重画。
  assert.deepEqual(scope.sillAreaByRoom, { master_bath: 7.498, master_bedroom: 16.741, study: 5.337, bedroom_se: 5.647, bedroom_nw: 5.778 }, '厨房上飘窗 P09 改贴砖后不再有漆面窗台'); // PR #270：飘窗 sill/height 均按 2026-11-27 业主实测回填（主卧/书房/西北次卧 sill 2.07→2.149/2.163/2.156、高 0.76→0.75；主卫西飘窗北移且前缘 1.757→3.471m；主卫下飘窗贴砖面随实测墙长调整）
  assert.equal(scope.antiMoldSqm, 3.582, '主卫上飘窗防霉漆单独计价（已扣与西墙飘窗背靠背的端面）'); // PR #270：主卫西飘窗 2.522 + 前缘 1.492（旧 2.536 + 0.756）；2026-11-12：主卫完成面 2.65→2.50，防霉漆面 3.555→3.292；2026-11-30 阶段 2 重标：主卫西飘窗随墙线重画，4.015→3.582
  assert.equal(scope.ordinarySillAreaSqm, 37.419, '其余 7 处上飘窗按普通漆计价（厨房 P09 改贴砖；已扣相邻飘窗内部接缝端面）'); // 2026-11-30 阶段 2 重标：40.298→37.419 // PR #270：主卧 17.101→19.859（西飘窗前缘加长 + 下飘窗面）、书房 5.58→5.531、东南客房 5.58→5.609、西北次卧 5.58→5.329；2026-11-12：主卫完成面 2.65→2.50，普通窗台 35.283→35.169；2026-11-23 通长假梁主卧飘窗窗台 −0.165 → 35.004
  assert.equal(scope.sillSurfaces.length, 8, '8 条 paint_sill_region 声明（主卫防霉漆 + 其余 7 处普通漆；厨房 P09 改贴砖）');
  const sillSurface = scope.sillSurfaces.find((item) => item.declaration.element === 'master_bath_west_bay')!;
  assert.ok(sillSurface, '主卫上飘窗声明必须存在');
  assert.equal(sillSurface.declaration.room, 'master_bath');
  assert.equal(sillSurface.declaration.finish, 'anti_mold');
  assert.equal(sillSurface.totalAreaSqm, 3.582); // PR #270：主卫西飘窗 2.522 + 前缘 1.492（旧 2.536 + 0.756）；2026-11-12：主卫完成面 2.65→2.50，防霉漆面 3.555→3.292；2026-11-30 阶段 2 重标：4.015→3.582
  // 防霉漆只落在主卫那一处，其余 8 处都是 ordinary
  const antiMoldSurfaces = scope.sillSurfaces.filter((item) => item.declaration.finish === 'anti_mold');
  assert.equal(antiMoldSurfaces.length, 1, '防霉漆只用于主卫上飘窗');

  // 普通计费面积 = 净墙 + 顶 + 普通窗台（防霉漆窗台不按普通墙漆费率计费）
  assert.equal(scope.ordinaryAreaSqm, 299.281, '普通计费 = 净墙 145.383 + 顶 116.479 + 普通窗台 37.419（PR #270 重算；DEC-2026-10-28-R05 窗帘盒归位后普通窗台 +1.100；2026-11-12 吊顶下调普通窗台 −0.114；2026-11-16 D1 主卧圆角 −0.2146；2026-11-23 通长假梁主卧飘窗窗台 −0.165；2026-11-30 阶段 2 重标：净墙/顶面/窗台随新几何重画，306.695→299.281）');
  assert.equal(scope.grossAreaSqm, 323.832, '毛面积含防霉漆窗台（PR #270 重算；DEC-2026-10-28-R05 窗帘盒归位后 +1.100；2026-11-12 吊顶下调 −0.377；2026-11-16 D1 主卧圆角 −0.2146；2026-11-23 通长假梁主卧飘窗窗台 −0.165；2026-11-30 阶段 2 重标：332.215→323.832）');
  // 守恒：普通 + 湿区 = 全部涂装面（netAreaSqm），一处不漏也不重复计
  assert.ok(
    Math.abs(scope.ordinaryAreaSqm + scope.antiMoldSqm - scope.netAreaSqm) <= 0.01,
    `普通 ${scope.ordinaryAreaSqm} + 湿区 ${scope.antiMoldSqm} 必须等于全部涂装面 ${scope.netAreaSqm}`,
  );

  // 预算侧读取的必须是同一个「普通墙漆计费面积」：湿区窗台单独计价（待分项报价），
  // 不进普通墙漆预算行项目，所以对账口径是 ordinaryAreaSqm 而不是 netAreaSqm。
  const rules = load(readFileSync('config/design-rules.yaml', 'utf8')) as any;
  const calc = new BudgetCalculator(catalog, rules);
  const snapshot = calc.calculate({ selections: { paint: { default: 'latex_paint_01' } } } as any, 'full');
  const painted = snapshot.lineItems.filter((li) => li.topic === 'paint').reduce((sum, li) => sum + li.quantity, 0);
  assert.ok(Math.abs(painted - scope.ordinaryAreaSqm) <= 0.01, `预算行项目合计 ${painted} 必须等于普通计费面积 ${scope.ordinaryAreaSqm}`);
  const painting = snapshot.categories.find((category) => category.key === 'painting')!;
  // 阶段 5 口径变更：actual 只计已取证款 + 人工。painting 材料款是候选价 →
  // actual = 纯人工 7,369（旧 8,936.098 = 人工 7,369 + 候选材料 1,567）。
  assert.ok(Math.abs(painting.actual - 7482) <= 1, `painting actual=${painting.actual}`); // 2026-11-30 阶段 2 重标：计价面积 299.281×¥25 人工（PR #270 重算：306.695×¥25 人工；DEC-2026-10-28-R05 窗帘盒归位后 +1.100；2026-11-12 吊顶下调 310.366→310.252，人工 7759→7756；2026-11-16 D1 主卧圆角 −0.2146，人工 →7751；2026-11-23 通长假梁计价面积 −0.165，人工 →7747）
  assert.ok(Math.abs(painting.candidateActual! - 1591.2) <= 1, `painting candidateActual=${painting.candidateActual}`); // 2026-11-30 阶段 2 重标：实算 1591.177（PR #270 重算：306.695/120×580×1.1 = 1630.595；DEC-2026-10-28-R05 窗帘盒归位后计价面积 +1.100，候选材料款 1644→1650；2026-11-16 D1 主卧圆角 −0.2146，材料款 1649.51→1648.36
  assert.equal(painting.status, 'ok');
});

test('paint cost comparison reconciles declared scope with materials/base/control inputs', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const config = loadPaintComparisonConfig();
  const comparison = buildPaintCostComparison(layout, config, catalog);
  // 溯源标注必须与配置一致：面积来自墙对象声明（S4 下沉后是 finish.paint_bands），
  // 房间涂装意图来自 house.yaml
  assert.equal(comparison.areaSource, config.area_source);
  assert.equal(comparison.roomFinishSource, config.room_finish_source);
  assert.match(comparison.areaSource, /finish\.paint_bands/);
  assert.equal(comparison.scope.paintRoomCount, 8);
  assert.equal(comparison.scope.wallRegionEntryCount, 33); // PR #270：净 +2；2026-11-30 阶段 2 重标后回到 33
  assert.equal(comparison.material.id, 'latex_paint_01');
  assert.equal(comparison.material.pricePerUnit, 580);
  assert.equal(comparison.material.coveragePerUnit, 120);
  assert.equal(comparison.material.lossRate, 1.1);
  assert.equal(comparison.labor.rateYuanPerSqm, 25);
  assert.equal(comparison.reconciliation.pkgId, 'PKG-080');
  assert.equal(comparison.reconciliation.plannedCny, 11500);
  assert.equal(comparison.reconciliation.ownerTargetCny, 11000);
  assert.equal(comparison.reconciliation.selectedScenarioId, null, '遍数未裁定前不选单一情景');
  assert.equal(config.deductions.deduct_openings, true, '业主 2026-10-08 裁定门窗洞均扣');
});

test('paint cost comparison outputs every declared scenario with coat/deduction variants', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const comparison = buildPaintCostComparison(layout, loadPaintComparisonConfig(), catalog);
  const byId = new Map(comparison.scenarios.map((s) => [s.scenarioId, s]));
  assert.equal(comparison.scenarios.length, 4);

  // 默认口径：2 遍面漆 + 1 遍底漆，扣门窗洞
  // 计价面积是 ordinaryAreaSqm（306.695㎡）：防霉漆窗台单独计价，不按普通墙漆费率计费
  const twoCoats = byId.get('topcoats2_deduct')!;
  assert.equal(twoCoats.areaSqm, 299.281); // PR #270 重算；2026-11-30 阶段 2 重标 306.695→299.281
  assert.equal(twoCoats.topcoatBuckets, 6, '2 遍面漆需 6 桶');
  assert.equal(twoCoats.primerBuckets, 3, '1 遍底漆需 3 桶');
  assert.equal(twoCoats.materialYuan, 5220);
  assert.equal(twoCoats.laborYuan, 7482.03); // 2026-11-30 阶段 2 重标：299.281×25（PR #270：306.695×25；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 吊顶下调计价面积 −0.114，人工 7759.15→7756.3；2026-11-16 D1 主卧圆角 −0.2146，人工 →7750.92；2026-11-23 通长假梁计价面积 −0.165，人工 →7746.80
  assert.equal(twoCoats.subtotalYuan, 12702.03); // PR #270 重算；2026-11-30 阶段 2 重标 12887.38→12702.03；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
  assert.equal(twoCoats.vsPlannedDeltaYuan, 1202.03); // PR #270 重算；2026-11-30 阶段 2 重标 1387.38→1202.03；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
  assert.equal(twoCoats.vsOwnerTargetDeltaYuan, 1702.03); // PR #270 重算；2026-11-30 阶段 2 重标 1887.38→1702.03；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡

  // 对照：不扣洞 = 普通计费面积 + 门窗洞占位（306.695 + 21.509 = 328.204㎡）
  const twoCoatsGross = byId.get('topcoats2_no_deduct')!;
  assert.equal(twoCoatsGross.areaSqm, 320.254); // PR #270 重算；2026-11-30 阶段 2 重标 328.204→320.254
  assert.equal(twoCoatsGross.laborYuan, 8006.35); // 2026-11-30 阶段 2 重标：320.254×25（PR #270：328.204×25；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 吊顶下调计价面积 −0.114，人工 8278.67→8275.83；2026-11-16 D1 主卧圆角 −0.2146，人工 →8270.45；2026-11-23 通长假梁计价面积 −0.165，人工 →8266.33
  assert.equal(twoCoatsGross.subtotalYuan, 13226.35); // PR #270 重算；2026-11-30 阶段 2 重标 14585.1→13226.35；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡

  const oneCoat = byId.get('topcoats1_deduct')!;
  assert.equal(oneCoat.areaSqm, 299.281); // PR #270 重算；2026-11-30 阶段 2 重标 306.695→299.281
  assert.equal(oneCoat.topcoatBuckets, 3);
  assert.equal(oneCoat.materialYuan, 3480);
  assert.equal(oneCoat.laborYuan, 7482.03); // 2026-11-30 阶段 2 重标：299.281×25（PR #270：306.695×25；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
  assert.equal(oneCoat.subtotalYuan, 10962.03); // PR #270 重算；2026-11-30 阶段 2 重标 11147.38→10962.03；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡

  const oneCoatGross = byId.get('topcoats1_no_deduct')!;
  assert.equal(oneCoatGross.areaSqm, 320.254); // PR #270 重算；2026-11-30 阶段 2 重标 328.204→320.254
  assert.equal(oneCoatGross.subtotalYuan, 11486.35); // PR #270 重算；2026-11-30 阶段 2 重标 12845.1→11486.35；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡

  assert.deepEqual(comparison.reconciliation.modeledRangeCny, [10962.03, 13226.35]); // PR #270 重算；2026-11-30 阶段 2 重标 [11147.38,14585.1]→[10962.03,13226.35]；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
});

test('paint cost comparison turns an all-in quote into comparable totals', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const comparison = buildPaintCostComparison(layout, loadPaintComparisonConfig(), catalog);
  assert.equal(comparison.quotes.length, 1);
  const quote = comparison.quotes[0];
  assert.equal(quote.quoteId, 'dulux_turnkey_55');
  assert.equal(quote.source, '多乐士');
  assert.equal(quote.form, 'turnkey_labor_and_material');
  assert.equal(quote.rateYuanPerSqm, 55);
  // 计价面积取普通计费面积（与默认情景同源：扣门窗洞，且防霉漆窗台不按普通漆计价）
  assert.equal(quote.areaSqm, 299.281); // PR #270 重算；2026-11-30 阶段 2 重标 306.695→299.281
  assert.equal(quote.totalYuan, 16460.46);            // 2026-11-30 阶段 2 重标：55 × 299.281（PR #270：55 × 306.695；2026-11-12 吊顶下调计价面积 −0.114；2026-11-16 D1 主卧圆角 −0.2146；2026-11-23 通长假梁计价面积 −0.165
  assert.equal(quote.vsPlannedDeltaYuan, 4960.46);    // vs PKG-080 计划 11500；2026-11-30 阶段 2 重标 5368.22→4960.46；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
  assert.equal(quote.vsOwnerTargetDeltaYuan, 5460.46); // vs 业主目标 11000；2026-11-30 阶段 2 重标 5868.22→5460.46；DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12 同上；2026-11-16 D1 同上；2026-11-23 通长假梁 −0.165㎡
  // 与自下而上涂刷模型（2 遍 + 扣洞 = 11218.48）的差额 = 基层/腻子/样品保护的隐含额度
  assert.equal(quote.vsBrushingModelDeltaYuan, 3758.43); // 2026-11-30 阶段 2 重标：16460.46 − 12702.03（DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12：17063.86 − 12976.3；2026-11-16 D1：17052.04 − 12970.92；2026-11-23 通长假梁：17042.96 − 12966.80；PR #270：16868.22 − 12887.38）
  assert.equal(quote.impliedAllowanceYuanPerSqm, 12.56); // 2026-11-30 阶段 2 重标：3758.43 / 299.281 = 12.56（DEC-2026-10-28-R05 窗帘盒归位后 +1.100㎡；2026-11-12：4087.56 / 310.252 = 13.17；2026-11-16 D1：4081.12 / 310.037 = 13.16；2026-11-23 通长假梁：4076.16 / 309.872 = 13.15；PR #270：3980.84 / 306.695 = 12.98）
  // 覆盖范围/遍数未确认 → 状态显形，且 warning 必须提示
  assert.equal(quote.coverage, 'pending_confirmation');
  assert.equal(quote.coats, 'pending_confirmation');
  assert.equal(quote.quoteStatus, 'owner_reported_unconfirmed');
  assert.ok(
    comparison.warnings.some((w) => w.includes('dulux_turnkey_55') && w.includes('覆盖范围未确认')),
    '未确认覆盖范围的报价必须显形',
  );
});

test('paint cost comparison surfaces unconfirmed primer assumptions as warnings instead of hiding them', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const comparison = buildPaintCostComparison(layout, loadPaintComparisonConfig(), catalog);
  const primerPrice = comparison.assumptions.find((a) => a.key === 'primer_price_per_unit')!;
  const primerCoverage = comparison.assumptions.find((a) => a.key === 'primer_coverage_per_unit')!;
  assert.equal(primerPrice.status, 'assumed_unconfirmed');
  assert.equal(primerCoverage.status, 'assumed_unconfirmed');
  const netWall = comparison.assumptions.find((a) => a.key === 'net_wall_area_sqm')!;
  assert.equal(netWall.status, 'from_overlay_declaration');
  const doorGap = comparison.assumptions.find((a) => a.key === 'door_gap_area_sqm')!;
  assert.equal(doorGap.value, 20.973); // 2026-11-30 阶段 2 重标：21.509→20.973（PR #270：d_bnw 0.90×2.10→0.98×2.445（2026-11-26 实测），其余随墙段/门位实测调整）
  const windowGap = comparison.assumptions.find((a) => a.key === 'window_gap_area_sqm')!;
  assert.equal(windowGap.value, 0);
  const laborRate = comparison.assumptions.find((a) => a.key === 'labor_rate_yuan_per_sqm')!;
  assert.equal(laborRate.status, 'from_budget_base_json');
  assert.ok(comparison.warnings.some((w) => w.includes('底漆')), '未确认假设必须显形');
});

test('paint cost comparison refuses to run when declarations drift from wall_finish intent', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const config = loadPaintComparisonConfig();
  const rigged: any = {
    ...catalog,
    getRooms: () => ProjectCatalog.load('.').getRooms().map((room) => (
      room.id === 'master_bedroom' ? { ...room, wall_finish: 'tile' } : room
    )),
  };
  assert.throws(
    () => buildPaintCostComparison(layout, config, rigged),
    /diverge from house.yaml wall_finish/,
  );
});

test('paint cost comparison refuses a topcoat material without loss_rate instead of substituting the planning multiplier（量价算法审计 D13）', () => {
  // 旧口径 material.loss_rate ?? planning.loss_multiplier：材料缺损耗率时
  // 对比悄悄按 1.1 计价，而预算 pricingOf 缺 loss_rate 即抛错——同一材料在
  // 两边口径不一。live latex_paint_01 的 loss_rate 为 1.1，本测试只动合成副本。
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const config = loadPaintComparisonConfig();
  // 注意：catalog 是类实例，{...catalog} 会丢原型方法（getRooms 等）；
  // 用原型链 + own 属性复制，只覆盖 getOption。
  const rigged: any = Object.assign(Object.create(Object.getPrototypeOf(catalog)), catalog);
  rigged.getOption = (topic: string, id: string) => {
    const option = catalog.getOption(topic, id);
    if (topic === 'paint' && option) return { ...option, loss_rate: undefined };
    return option;
  };
  assert.throws(
    () => buildPaintCostComparison(layout, config, rigged),
    /loss_rate is missing/,
  );
});

test('paint scope reconciliation stays free of browser globals and HVAC coupling', () => {
  const sceneBuilder = readFileSync('shared/render/SceneBuilder.ts', 'utf8');
  assert.ok(!/window|document|HTMLCanvasElement|fetch/.test(sceneBuilder));

  const houseScene = readFileSync('app/src/render/HouseScene.ts', 'utf8');
  const paintToggle = /setPaintInspectionVisible\(visible: boolean\): void \{[\s\S]*?\n  \}/.exec(houseScene);
  assert.ok(paintToggle, 'HouseScene 必须有自包含的 setPaintInspectionVisible');
  assert.ok(!/Hvac|hvac|PipeChase|pipe-chase|Ceiling|ceiling/.test(paintToggle![0]), '涂漆开关不得引用其他检视态');

  const hvacToggle = /setHvacCoordinationVisible\(visible: boolean\): void \{[\s\S]*?\n  \}/.exec(houseScene);
  assert.ok(hvacToggle);
  assert.ok(!/Paint|paint/.test(hvacToggle![0]), 'HVAC 开关不得引用涂漆检视态');

  const paintStatus = /getPaintInspectionStatus\(\): \{[\s\S]*?\n  \}/.exec(houseScene);
  assert.ok(paintStatus);
  assert.ok(!/Hvac|hvac/.test(paintStatus![0]));

  const app = readFileSync('app/src/App.ts', 'utf8');
  // app/src/App.ts:572 的签名已带 `announce = true`（DEC-2026-10-07-R09：同一开关被 PaintButton
  // onToggle 与图层同步复用，关态时不应重复播报），旧正则 `\(visible: boolean\): void` 写死单参故失配。
  // 这里放行新增参数（[^)]*），但保持原检测意图：仍然只取开关函数体、仍然要求体内不得引用 HVAC。
  const appPaint = /private setPaintInspectionVisible\(visible: boolean[^)]*\): void \{[\s\S]*?\n  \}/.exec(app);
  assert.ok(appPaint);
  assert.ok(!/Hvac|hvac/.test(appPaint![0]), 'App 的涂漆开关播报不得引用 HVAC');
});

test('paint inspection overlay stays invisible by default', () => {
  const scene: any = sceneWithPaintRegions();
  const meshes = paintMeshes(scene.exportRoot);
  assert.ok(meshes.every((mesh) => mesh.visible === false), '检视态叠加层默认不可见，打开开关才显示');
});

/**
 * 2026-10-14 阶段 4：涂装算量的输入缺失一律 fail-closed。
 *
 * 三个最危险的休眠兜底：
 *   - `region.height ?? wall.height ?? 2.8`：`WallSegment`（预算侧）没有 height 字段、
 *     `ResolvedWall`（对比侧）有，同一条声明在两条路径上会落到不同顶标高；预算侧实际恒为
 *     2.8m，而 base.json 的 painting 备注写的层高与 2.8m 净高不一致——
 *     漏写一条 height 即静默少算 7% 涂装面积。
 *   - `window.sill ?? 0`：缺窗台高的窗按落地扣洞，涂装面积凭空变小。
 *   - `opening.sill ?? 0`：门取完成面（0m）是有物理依据的默认；非门洞口不享受。
 */
test('paint_region 缺 height 即抛错，不回落 wall.height 或 2.8m 默认层高', () => {
  const wall: PaintWallInput = { id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [] };
  const noHeight = { id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0 } as PaintRegionInput;
  assert.throws(() => computePaintScope([wall], [noHeight], []), /缺 height/);
  // 墙自己带 height 也不能救：两条路径（catalog.getWalls() 无 height / layout.walls 有 height）
  // 必须给出同一个答案，否则预算侧与 /api/paint/comparison 会分叉。
  const withWallHeight: PaintWallInput = { id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 3.0, openings: [] };
  assert.throws(() => computePaintScope([withWallHeight], [noHeight], []), /缺 height/);
});

test('窗洞缺 sill 即抛错：不按落地扣洞（涂装面积会凭空变小）', () => {
  const wall: PaintWallInput = { id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [] };
  const windowNoSill = { id: 'win', wall: 'w', along: [1.0, 2.5], height: 0.7 } as PaintWindowInput;
  assert.throws(() => computePaintScope([wall], [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }], [windowNoSill]), /缺 sill/);
});

test('门洞缺 sill 取完成面 0m（有物理依据的默认），非门洞口缺 sill 抛错', () => {
  const doorRegion = computePaintScope(
    [{ id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [{ id: 'd', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, room: 'room' }] }],
    [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }],
    [],
  ).regions[0];
  // 门从完成面起算：model-geometry.yaml 的 8 条 openings 全是 door 且全不写 sill。
  assert.ok(Math.abs(doorRegion.gaps[0].bottom) < 1e-9, '门洞洞底 = 完成面 0m');
  assert.ok(Math.abs(doorRegion.gaps[0].top - 2.1) < 1e-9);
  // 非门洞口（窗/垭口）不享受这个默认：缺 sill 必须抛错。
  assert.throws(() => computePaintScope(
    [{ id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [{ id: 'c', type: 'cased_opening', x: 1.5, z: 0, width: 0.9, height: 2.1, room: 'room' }] }],
    [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }],
    [],
  ), /缺 sill/);
});

test('loadPaintScopeInputs 原样透传 sill：不在加载层补 0，fail-closed 守卫才等得到 undefined', () => {
  // 2026-10-14 阶段 4：加载层若写 `sill ?? 0`，缺声明的窗洞会在进入 computePaintScope 之前
  // 就被静默改成"落地窗"，shared/paint-scope.ts 的抛错守卫永远等不到那个 undefined——
  // 兜底发生在更上游，比没有守卫更糟。这里钉住「加载层不做值替换」。
  const { windows } = loadPaintScopeInputs();
  assert.ok(windows.length > 0, '本案应有 bay_sill / glass_infill 窗洞声明');
  for (const window of windows) {
    assert.equal(typeof window.sill, 'number', `${window.id} 的 sill 必须是显式声明的数值`);
    assert.ok(window.sill !== undefined && window.sill >= 0 && window.sill < 2.8,
      `${window.id} 的 sill ${window.sill} 应在层高范围内`);
    assert.ok(window.height > 0, `${window.id} 的 height 必须为正`);
  }
});
