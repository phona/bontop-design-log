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
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import type { PlumbingPoint } from '../../shared/types.js';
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
    plumbing: load(readFileSync('config/plumbing.yaml', 'utf8')) as PlumbingPoint[],
    pointWalls: buildPlacementIndexes({ geometry: { walls: ProjectCatalog.load('.').getWalls() }, furnishings: {} }).pointWalls,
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




test('buildScene emits paint meshes with reversible initial state and keeps every declared region covered', () => {
  const scene: any = sceneWithPaintRegions();
  assert.deepEqual(scene.unsupported ?? [], [], '所有 paint_region 都必须能落地');
  const meshes = paintMeshes(scene.exportRoot);
  const declaredIds = [...new Set(paintBands().map((band) => String(band.id)))].sort();
  const renderedIds = [...new Set(meshes.map((mesh: any) => String(mesh.userData.regionId)))].sort();
  assert.deepEqual(renderedIds, declaredIds, '每条声明都必须有网格；不许静默漏画');
  assert.ok(meshes.length >= declaredIds.length, '门洞拆分只能增加网格，不能吞掉声明');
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
    assert.deepEqual((mesh.userData as any).inspectionInitial, {
      visible: false,
      opacity: material.opacity,
      transparent: material.transparent,
      depthTest: material.depthTest,
      depthWrite: material.depthWrite,
      renderOrder: mesh.renderOrder,
    }, '关闭态恢复必须来自创建快照，不能写死另一套初始值');
  }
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

test('finished doors deduct the finished cut and count side/header infill as painted wall', () => {
  // 2026-12-07 门洞完成状态跟进：毛坯洞 0.9×2.1，成品门 0.8×2.0；
  // 完成切口 = 合页侧毛坯边 → 门扇另一端外扩 50mm 框厚，顶 = 2.0 + 0.05。
  const opening = {
    id: 'd', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, room: 'room',
    swing: 'inward' as const, hinge: 'start' as const, door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const wall: PaintWallInput = { id: 'w', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.8, openings: [opening] };
  const scope = computePaintScope(
    [wall],
    [{ id: 'r', wall: 'w', room: 'room', along: [0, 3], bottom: 0, height: 2.8 }],
    [],
  );
  const region = scope.regions[0];
  assert.deepEqual(region.rects, [
    { from: 0, to: 1.05, bottom: 0, top: 2.05 },
    { from: 1.9, to: 3, bottom: 0, top: 2.05 },
    { from: 0, to: 3, bottom: 2.05, top: 2.8 },
  ], '侧边回填进入左右实刷矩形，门头回填进入洞口上方通长带');
  assert.equal(region.gaps.length, 1);
  assert.equal(region.gaps[0].id, 'd');
  assert.equal(region.gaps[0].top, 2.05);
  assert.equal(Math.round((region.gaps[0].to - region.gaps[0].from) * 1000) / 1000, 0.85);
  assert.equal(region.gaps[0].areaSqm, 1.743, '完成切口 0.85×2.05，而不是毛坯洞 0.9×2.1');
  assert.equal(region.grossAreaSqm, 8.4);
  assert.equal(region.netAreaSqm, 6.658);
  assert.equal(scope.netWallAreaSqm, 6.658);
  assert.equal(scope.doorGapAreaSqm, 1.743);
  assert.equal(opening.width, 0.9, '原始毛坯声明不被完成状态换算改写');
  assert.equal(opening.height, 2.1, '原始毛坯声明不被完成状态换算改写');
});

test('real configuration paint quantities use finished door cuts', () => {
  const layout = resolveLayout(MG);
  const catalog = ProjectCatalog.load('.');
  const scope = computePaintScopeForLayout(layout, catalog, loadPaintScopeInputs());
  const netWallByRoom = Math.round((Object.values(scope.wallAreaByRoom).reduce((sum, value) => sum + value, 0) + Number.EPSILON) * 1000) / 1000;
  // 2026-12-07 旧→新：净墙 149.284→152.683、普通漆 302.243→305.642、
  // 净面积 305.825→309.224、门洞占位 20.973→17.573；顶面/窗台/毛面积不变。
  // 2026-12-09 合入客卫淋浴区定稿分支：客卫浴室柜加宽、镜柜通铺与东墙饰面带重排，净墙 152.683→151.758、
  // 普通漆 305.261→304.754、毛面积 →325.488→325.906、净面积 →307.918→308.336（2026-12-10 主卧 L 形灯盒退场后窗台扣减重算，普通漆窗台 36.099→36.517）；顶面/窗台/门洞占位不变。
  // 2026-12-14 门扇高裁定（卧室/书房 2.2m、卫生间 2.1m、主卫只声明门扇高）：门洞按完成状态重算只改墙面——
  // 门洞占位 17.573→18.459、净墙 151.758→150.872、普通漆 310.758→309.872、净面积 315.303→314.417（门洞 −0.886 + 2026-12-12 存量漂移 +6.967）；
  // 毛面积 332.873、毛墙 169.328、顶面/窗台/防霉不变（门洞只改 netWall/doorGap，不改 grossWall）。
  assert.equal(netWallByRoom, 152.111); // 2026-12-26走廊1.1m：东墙双面+西墙书房带涂漆+1.638 // 2026-12-24门定版完成切口重算净墙−0.119；2026-12-20 主卫防溅砖带沿位同步砖漆互斥，净墙 150.675→150.592（−0.083）；此前2026-12-19 M4盲审−0.197
  assert.equal(scope.netWallAreaSqm, 152.111);
  // 同日全屋筒灯评审叠加后重算（主卧南窗帘盒改贴原顶灯盒，普通漆窗台 −0.381）：普通漆 305.642→305.261、毛面积 →326.413、净面积 →308.843、普通漆窗台 36.48→36.099；净墙/顶面/门洞占位不变。
  // 2026-12-12 两卫通铺：主卫扣板让开飘窗投影，主卫西飘窗 paint_sill 面全高外露（2.50→2.83），普通漆 +6.004。
  assert.equal(scope.ordinaryAreaSqm, 310.709); // 2026-12-26合并儿童波浪+C线顶面漆范围重算−0.004；2026-12-26走廊1.1m +1.638 // 2026-12-24门定版−0.119；2026-12-20 主卫防溅带同步砖漆互斥 −0.083：309.277→309.194
  assert.equal(scope.grossAreaSqm, 333.829); // 2026-12-20 防溅带同步 −0.083
  assert.equal(scope.netAreaSqm, 315.254); // 2026-12-24门定版−0.119；2026-12-20 防溅带同步 −0.083
  assert.equal(scope.grossWallAreaSqm, 170.686); // 2026-12-20 防溅带同步 −0.083
  assert.equal(scope.doorGapAreaSqm, 18.577); // 2026-12-24门定版完成切口+0.119
  assert.equal(scope.windowGapAreaSqm, 0);
  assert.equal(scope.ceilingAreaSqm, 121.248); // 2026-12-12 主卫扣板让开飘窗投影后顶面 paint 范围随之重算，116.479→121.378
  assert.equal(scope.ordinarySillAreaSqm, 37.35); // 2026-12-12 主卫飘窗 paint_sill 全高外露，36.517→37.622
  assert.equal(scope.antiMoldSqm, 4.545); // 2026-12-12 客卫/主卫飘窗 paint_sill 全高外露，3.582→4.545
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

/**
 * 顶面独立复算：Σ(8 间 footprint) − Σ(两间卫浴整间铝扣板投影) = 113.654㎡（PR #270 后；
 * 2026-11-16 量价算法审计 D1：主卧圆角 −0.2146㎡）。
 * 全部从 config 现算（resolveLayout + loadCeilingConfig + overlay 的 paint_ceiling_region），
 * 不写死旧的 103.224 冒充复算。
 */

test('paint_region rooms equal the catalog rooms whose wall_finish is paint', () => {
  const { regions } = loadPaintScopeInputs();
  const declared = new Set(regions.map((r) => r.room));
  const catalog = ProjectCatalog.load('.');
  const finished = new Set(catalog.getRooms().filter((r) => r.wall_finish === 'paint').map((r) => r.id));
  assert.deepEqual([...declared].sort(), [...finished].sort(), '声明范围必须与 house.yaml 的 wall_finish 意图一致');
  // 2026-10-08 业主裁定：入户花园开发商已做好墙面，本期不刷
  assert.equal(catalog.getRooms().find((r) => r.id === 'entry_garden')?.wall_finish, 'unpainted');
  assert.ok(!declared.has('entry_garden'), '入户花园不在涂装范围');
  // 边缘房间：都不在涂装范围（guest_bath 2026-10-07 终裁改"带+漆"后已入涂装范围）；
  // balcony 2026-12-03 起承接 w_vrv_east 阳台侧涂装带，已是有意申报的涂装房间。
  for (const outOfScope of ['elevator_shaft', 'kitchen']) {
    assert.ok(!declared.has(outOfScope), `${outOfScope} 不在涂装范围`);
  }
  assert.ok(declared.has('balcony'), '阳台侧 w_vrv_east 涂装带必须在涂装范围');
  for (const notModeled of ['west_platform', 'south_balcony']) {
    assert.ok(!declared.has(notModeled), `${notModeled} 不是 model-geometry 的房间，不得出现在声明里`);
  }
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
  assert.ok(!/\b(?:window|document|HTMLCanvasElement|fetch)\b\s*(?:[.\[]|\()/.test(sceneBuilder));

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
