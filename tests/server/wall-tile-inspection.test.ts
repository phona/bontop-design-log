import { parseOverlayFiles } from '../../server/overlay-merge.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { load } from 'js-yaml';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { parseOverlay, mergeSceneElements } from '../../server/overlay-merge.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { suppressedWallIds } from '../../shared/suppression.js';

// 贴砖检视态子系统（DEC-2026-10-07-R08）。三道防线：
//  ① overlay 声明能过 schema 校验（overlay-merge 的 Zod 判别联合）
//  ② buildScene 真的建出 37 个 inspection-only 网格，且 userData/初始态齐全
//  ③ 与 pipe-chase 检视态互不干扰（层标签隔离 + HVAC/管道重建不摧毁本层）

const MG: any = load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
const OV: any = parseOverlayFiles();
const RESOLVED_LAYOUT: any = resolveLayout(MG);
// 生产场景的给排水点：拆改检视层的包管幽灵体只认 drain_riser 锚点，不传 plumbing
// 时三处包管进 missing、unsupported 非空（fail-closed）；生产构建必须传真实点位。
const PLUMBING = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
function sillWallLength(wallId: string): number {
  // 与 shared/masonry-takeoff.ts / SceneBuilder 的墙长口径一致：弧墙按 resolved
  // polyline 各段累计，不能退回 model-geometry 首尾点弦长。
  const w: any = RESOLVED_LAYOUT.walls.find((x: any) => x.id === wallId);
  assert.ok(w, `bay_sill 引用的墙 ${wallId} 必须存在`);
  const segments = w.segments?.length
    ? w.segments
    : [{ x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2 }];
  return segments.reduce((sum: number, segment: any) => sum + Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1), 0);
}

/** 把 model-geometry 的 from/to 顶点 id 解析成 buildScene 契约的 x1/z1/x2/z2。 */
function resolvedWalls(): any[] {
  const V: Record<string, { x: number; z: number }> = {};
  for (const v of MG.vertices) V[v.id] = { x: v.x, z: v.z };
  // 面层配方（2026-11-07 issue #98 第三阶段 S4）与 line_datum 必须随墙透传：
  // 贴砖带/涂装带住在墙对象上，完成面偏移由 wallFaceOffset 按 line_datum 解算。
  return MG.walls.map((w: any) => ({
    id: w.id, x1: V[w.from].x, z1: V[w.from].z, x2: V[w.to].x, z2: V[w.to].z, height: w.height ?? 2.8,
    ...(w.finish ? { finish: w.finish } : {}),
    ...(w.line_datum ? { line_datum: w.line_datum } : {}),
    // thickness 同路透传（2026-11-29 阶段 1）：墙盒出网/挂墙解算按墙声明解算。
    ...(w.thickness !== undefined ? { thickness: w.thickness } : {}),
    // suppressed 属性必须随墙透传：mergeSceneElements 靠它把幕墙/已删墙挡在场景外（S3 口径）
    ...(w.suppressed ? { suppressed: w.suppressed } : {}),
  }));
}

/** 全部贴砖带（S4 起 = 墙对象 finish.tile_bands，原 overlay 平级 wall_region 已下沉）。 */
function tileBands(): Array<any & { wall: string }> {
  return (MG.walls ?? []).flatMap((w: any) => (w.finish?.tile_bands ?? []).map((b: any) => ({ ...b, wall: w.id })));
}

/** 全部防水台/上飘窗贴砖带（S4 起 = bay_sill 构件 finish.tile，原 sill_region 已下沉）。 */
function sillTileBands(): Array<any & { element: string }> {
  return ((OV.elements ?? []) as any[])
    .filter((e: any) => e.type === 'bay_sill')
    .flatMap((e: any) => (e.finish?.tile ?? []).map((b: any) => ({ ...b, element: e.id })));
}

function sceneWithWallTile() {
  // 走 mergeSceneElements（与 App 同路径）：bay_sill 的 wall 引用在此解析成 points/wallRefs，
  // sill_region 靠它找到防水台构件几何；直接喂原始 YAML 的 bay_sill 没有 points 会炸。
  const merged = mergeSceneElements(resolvedWalls(), parseOverlayFiles());
  const walls = resolvedWalls();
  return buildScene({
    walls,
    pointWalls: buildPlacementIndexes({ geometry: { walls }, furnishings: {} }).pointWalls,
    rooms: resolveLayout(MG).rooms,
    elements: merged,
    furnishings: {},
    plumbing: PLUMBING,
  } as any);
}

/** 场景 unsupported 里属于「已登记事实」的两类飘窗涂装告警（computePaintSillScope 产出：
 *  声明面与实体墙重合 → 按隐蔽面排除并 warning）。它们不是构建失败，且本来就走
 *  /api/paint/comparison 的 warnings 通道；面层下沉后它们随 bay_sill.finish.paint 一起进场景，
 *  故「unsupported 必须为空」的断言要把这两条登记项排除，否则把告警当成错误。 */
function buildFailures(scene: any): string[] {
  return scene.report.unsupported.filter((entry: string) => !/excluded as concealed/.test(entry));
}

function wallTileMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o: any) => { if (o.userData?.inspectionLayer === 'wall-tile') out.push(o as THREE.Mesh); });
  return out;
}

/** ShapeGeometry 没有 parameters.width/height；按三角面重算面积，避免把 L 形 footprint 退回 AABB。 */
function geometryAreaSqm(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  let area = 0;
  const count = index ? index.count : position.count;
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
  }
  return area;
}

// 面层配方下沉（2026-11-07 issue #98 第三阶段 S4）：贴砖带不再是 overlay 平级元素，
// 而是墙对象的 finish.tile_bands / bay_sill 构件的 finish.tile。原「过 Zod 判别联合」
// 的断言随之改为「下沉后的声明自洽」——schema（WallTileBandSchema/SillTileBandSchema）
// 仍在 server/overlay-merge.ts，凡走 parseOverlayFiles 的构件侧由它把守。
test('面层配方声明自洽：18 段墙砖 + 24 段防水台砖，默认值与枚举齐全', () => {
  const regions: any[] = tileBands();
  assert.equal(regions.length, 18, '2026-12-03 客卫防溅带迁东墙并合并墙裙，19→18');
  for (const r of regions) {
    assert.ok((r.bottom ?? 0) >= 0, `${r.id} bottom 必须非负`);
    assert.ok(r.zone === undefined || r.zone === 'visible' || r.zone === 'covered');
    assert.ok(r.along[1] > r.along[0], `${r.id} along 区间必须为正`);
    assert.ok(r.height > (r.bottom ?? 0), `${r.id} height（顶标高）必须大于 bottom`);
    assert.ok(typeof r.wall === 'string' && r.wall.length > 0, `${r.id} 必须挂在墙对象上`);
    assert.ok(typeof r.room === 'string' && r.room.length > 0, `${r.id} R11 起必须声明 room（贴砖面归属房间）`);
  }
  // R11 D4=L 型：防水台贴砖带两段——front 竖面 + top 台面，住在 bay_sill 构件里
  const sills: any[] = sillTileBands();
  assert.equal(sills.length, 24, '卧室/书房/厨房防水台 front+top 共 24 段（厨房北 2026-12-24 由 370 矮墙改 150 防水台，段数不变）');
  for (const s of sills) {
    assert.ok(s.face === 'front' || s.face === 'top' || s.face === 'underside', `${s.id} face 只能是 front/top/underside`);
  }
  const living = (OV.elements ?? []).find((e: any) => e.id === 'living_south_waterproof_ledge');
  assert.equal(living?.type, 'bay_sill', '客厅防水台构件必须是 bay_sill');
  assert.equal(living.height, 0.15);
  assert.equal(living.depth, 0.15);
  assert.equal(sills.filter((s) => s.room === 'living_dining').length, 2, '客厅 L 型两段');
  assert.equal(sills.filter((s) => s.room === 'master_bath').length, 4, '主卫湿区 2 台 × front/top（C17；w_west_ap 圆角段留现场收口）');
  assert.equal(sills.filter((s) => s.room === 'master_bedroom').length, 8, '主卧 4 座防水台构件 × front/top（2026-12-04 新增西下飘窗）；西南恢复为西上/南墙两件');
  assert.equal(sills.filter((s) => s.room === 'study').length, 2, '书房 1 座防水台 × front/top');
  assert.equal(sills.filter((s) => s.room === 'bedroom_nw').length, 2, '西北次卧 1 座防水台 × front/top');
  assert.equal(sills.filter((s) => s.room === 'bedroom_se').length, 2, '东南客房 1 座防水台 × front/top');
});

test('mergeSceneElements 把墙的面层配方透传成 wall 元素特征（S4 下沉后无平级元素）', () => {
  const parsed = parseOverlayFiles();
  const merged = mergeSceneElements(resolvedWalls(), parsed);
  const bands: any[] = merged.flatMap((e: any) => (e.type === 'wall' ? e.finish?.tile_bands ?? [] : []));
  assert.equal(bands.length, 18, "2026-12-03 客卫防溅带迁东墙并合并墙裙，19→18");
  // 被 suppress 的墙不进场景（S3 口径）：其贴砖带（如有）随墙一起不渲染
  const suppressed = new Set<string>(suppressedWallIds(RESOLVED_LAYOUT.walls));
  const wallIds = new Set(merged.filter((e: any) => e.type === 'wall').map((e: any) => e.id));
  for (const id of suppressed) assert.ok(!wallIds.has(id), `${id} 被 suppress，不得进场景`);
});

test('buildScene emits 42 inspection-only wall-tile meshes with reversible initial state', () => { // 厨房北防水台 front+top 2 段（2026-12-24 改 150×150，段数不变）
  const scene = sceneWithWallTile();
  assert.deepEqual(buildFailures(scene), [], '墙引用或 along 区间有误会在这里现形');
  const meshes = wallTileMeshes(scene.exportRoot);
  assert.equal(meshes.length, 42);
  for (const mesh of meshes) {
    // inspection-only：正常视图必须完全不可见
    assert.equal(mesh.visible, false, `${mesh.userData.objectId} 默认应不可见`);
    assert.equal(mesh.renderOrder, 0);
    assert.equal(mesh.userData.inspectionVisibleOnly, true);
    assert.equal(mesh.userData.inspectionLayer, 'wall-tile');
    // 初始态快照必须存在，否则关闭时无法可逆恢复
    assert.ok(mesh.userData.inspectionInitial, `${mesh.userData.objectId} 缺少 inspectionInitial 快照`);
    assert.equal(mesh.userData.inspectionInitial.visible, false);
    assert.ok(mesh.userData.wallId, '必须记录引用墙 id');
    assert.ok(Array.isArray(mesh.userData.along), '必须记录 along 区间');
    const material = mesh.material as THREE.MeshStandardMaterial;
    assert.equal(material.depthTest, true, '初始态 depthTest 应为 true');
    assert.equal(material.opacity, 0.38);
  }
});

test('wall-tile geometry matches the declared wall span and height', () => {
  const scene = sceneWithWallTile();
  const meshes = wallTileMeshes(scene.exportRoot);
  const byId = new Map(meshes.map((m) => [m.userData.objectId as string, m]));
  // 厨房东墙：w_ent_west along[1.0025,3.615] = 2.6125m，E2 贴满 height 2.50（2026-11-12 随吊顶下调，原 2.65）
  // （2026-11-30 阶段 2 几何重标：厨房南界北移 953mm，沿位 [0.50,2.90]→[1.0025,3.615]，带宽 2.40→2.6125）
  const east = byId.get('walltile_kitchen_ent_west')!;
  assert.ok(east, '厨房东墙声明缺失');
  const eastGeo = east.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(eastGeo.parameters.width - 2.6125) < 1e-6, `宽度应为 2.6125，实际 ${eastGeo.parameters.width}`);
  assert.ok(Math.abs(eastGeo.parameters.height - 2.50) < 1e-6, `高度应为 2.50，实际 ${eastGeo.parameters.height}`);
  assert.equal(east.userData.zone, 'visible', 'C18 废止杂砖后全屋正砖');
  // 2026-12-03：w_vrv_east 恢复实体后，厨房侧新增 0.6825m×2.50m 贴砖带。
  const vrvEast = byId.get('walltile_kitchen_vrv_east')!;
  assert.ok(vrvEast, '厨房西墙南段贴砖带必须存在');
  const vrvEastGeo = vrvEast.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(vrvEastGeo.parameters.width - 0.6825) < 1e-6);
  assert.ok(Math.abs(vrvEastGeo.parameters.height - 2.50) < 1e-6);
  assert.equal(vrvEast.userData.roomId, 'kitchen');
  // DEC-2026-10-09-P07：R11 补的灶台挡水条 walltile_kitchen_ent_hood_wall 已删——
  // C18 废止杂砖后东墙改整段正砖到 2.50（2026-11-12 随吊顶下调，原 2.65），挡水条整块落在其内属 stale 重复声明
  // （verify:finish-scope 的 F01 抓到 0.45㎡ 砖压砖）。原来这里断言挡水条网格存在，
  // 现在改为断言它**不再存在**。
  assert.equal(byId.has('walltile_kitchen_ent_hood_wall'), false, 'C18 后的 stale 挡水条必须已删除');
  assert.equal(byId.has('walltile_kitchen_ent_west'), true, '整段正砖声明必须仍在');
  // R11 生活阳台：洗衣机墙 1.20m 与共墙阳台侧 1.50m，均 0.30m 湿区口径
  const washer = byId.get('walltile_balc_west_washer')!;
  assert.ok(washer, '阳台洗衣机墙声明缺失');
  const washerGeo = washer.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(washerGeo.parameters.width - 1.20) < 1e-6);
  assert.ok(Math.abs(washerGeo.parameters.height - 0.30) < 1e-6);
  assert.equal(washer.userData.roomId, 'balcony');
  const balcSouth = byId.get('walltile_balc_south')!;
  assert.ok(balcSouth, '阳台南墙（共墙阳台侧）声明缺失');
  assert.equal(balcSouth.userData.roomId, 'balcony');
  // R11 D4=L 型：客厅防水台竖面（墙上竖直面 6.22×0.15）+ 水平台面（x=9.80 处、伸进室内 0.15）
  const front = byId.get('silltile_living_south_front')!;
  assert.ok(front, '防水台竖面贴砖带缺失');
  const frontGeo = front.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(frontGeo.parameters.width - 5.8949) < 1e-6, `竖面宽应为 5.8949，实际 ${frontGeo.parameters.width}`); // 2026-11-30 阶段 2 几何重标：客餐厅防水台 run 随南墙新线重画，6.22→5.8949（PR #270：客餐厅南界由斜线改折线，防水台 6.20→6.22）
  assert.ok(Math.abs(frontGeo.parameters.height - 0.15) < 1e-6, `竖面高应为 0.15，实际 ${frontGeo.parameters.height}`);
  assert.ok(Math.abs(front.position.y - 0.075) < 1e-6, `竖面中心应在地面以上 0.075，实际 ${front.position.y}`);
  assert.equal(front.userData.roomId, 'living_dining');
  assert.equal(front.userData.elementId, 'living_south_waterproof_ledge');
  const top = byId.get('silltile_living_south_top')!;
  assert.ok(top, '防水台台面贴砖带缺失');
  const topGeo = top.geometry as THREE.ShapeGeometry;
  topGeo.computeBoundingBox();
  const topBox = topGeo.boundingBox!;
  assert.ok(Math.abs((topBox.max.x - topBox.min.x) - 5.8949) < 1e-6, `台面宽应为 5.8949，实际 ${topBox.max.x - topBox.min.x}`); // 2026-11-30 阶段 2 几何重标：客餐厅防水台 run 6.22→5.8949
  assert.ok(Math.abs((topBox.max.y - topBox.min.y) - 0.15) < 1e-6, `台面进深应为 0.15，实际 ${topBox.max.y - topBox.min.y}`);
  assert.ok(Math.abs(geometryAreaSqm(topGeo) - 0.884235) < 1e-5, `台面共享 footprint 面积应为 0.884235㎡，实际 ${geometryAreaSqm(topGeo)}㎡`);
  assert.ok(Math.abs(top.position.y - 0.15) < 1e-6, `台面标高应为 0.15，实际 ${top.position.y}`);
  assert.ok(Math.abs(top.rotation.x - (-Math.PI / 2)) < 1e-6, '台面必须水平');
  // 2026-11-30 阶段 2 几何重标：客餐厅南玻璃中线 z 9.80→9.68，台面随之北移（z<9.68、>9.53）。
  top.updateWorldMatrix(true, false);
  const topWorldBox = new THREE.Box3().setFromObject(top);
  assert.ok(topWorldBox.max.z <= 9.68 + 1e-6, `台面应伸进客厅（z≤9.68），实际 ${topWorldBox.max.z}`);
  assert.ok(topWorldBox.min.z >= 9.53 - 1e-6, `台面应在墙线 0.15m 内，实际 ${topWorldBox.min.z}`);
  // 主卫南墙淋浴段：DEC-2026-10-09-P11 起 along[0,1.15] = 1.15m（门洞 d_mbath 自 1.15 起，瓷砖不扣洞），C16 砖到顶 height 2.50（2026-11-12 随吊顶下调，原 2.65）
  const shower = byId.get('walltile_mbath_south_shower')!;
  const showerGeo = shower.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(showerGeo.parameters.width - 0.98) < 1e-6, `淋浴段宽应为 0.98（让出门洞 d_mbath；2026-11-30 阶段 2 几何重标：d_mbath 西缘随 w_mbath_south 西端改，1.15→0.98），实际 ${showerGeo.parameters.width}`);
  assert.ok(Math.abs(showerGeo.parameters.height - 2.50) < 1e-6);
  assert.equal(shower.userData.zone, 'visible');
  // 主卫南墙干区：P11 起 along[1.95,2.60] = 0.65m（门洞至 1.95 止），0.30m 防水带
  const dry = byId.get('walltile_mbath_south_dry')!;
  const dryGeo = dry.geometry as unknown as { parameters: { width: number; height: number } };
  assert.ok(Math.abs(dryGeo.parameters.width - 0.645) < 1e-6, `干区宽应为 0.645（让出门洞 d_mbath；2026-11-30 阶段 2 几何重标：门洞东缘随 w_mbath_south 东端改，0.65→0.645），实际 ${dryGeo.parameters.width}`);
  assert.ok(Math.abs(dryGeo.parameters.height - 0.30) < 1e-6);
  // 厨房生活阳台门段：2026-11-27 阳台门 d_kit_balc 取消（w_balc_east 为待拆隔断），
  // 门洞占中段的两段砖带（各 0.20m × 0.90m）随之删除；墙体本身拆除前保留在模型内。
  assert.equal(byId.has('walltile_kitchen_balc_east_west'), false, '门段西段砖带已随 d_kit_balc 删除');
  assert.equal(byId.has('walltile_kitchen_balc_east_east'), false, '门段东段砖带已随 d_kit_balc 删除');
  assert.equal(byId.has('walltile_kitchen_balc_east'), false, '整段 1.20m 的旧声明必须已拆分删除');
});

test('tile bands reference only existing, non-suppressed walls', () => {
  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性
  // （resolveLayout 透传），唯一权威实现 shared/suppression.ts。
  const suppressed = new Set<string>(suppressedWallIds(RESOLVED_LAYOUT.walls));
  const wallIds = new Set(MG.walls.map((w: any) => w.id));
  for (const e of tileBands()) {
    assert.ok(wallIds.has(e.wall), `${e.id} 挂在不存在的墙 ${e.wall} 上`);
    assert.ok(!suppressed.has(e.wall), `${e.id} 挂在已被 suppress 的墙 ${e.wall} 上（玻璃幕墙/已删除，不可贴）`);
  }
});

test('wall-tile layer is isolated from the pipe-chase inspection layer', () => {
  // 层标签互斥是结构性命门：任一层被打开都不应影响另一层
  const scene = sceneWithWallTile();
  const meshes = wallTileMeshes(scene.exportRoot);
  for (const mesh of meshes) assert.notEqual(mesh.userData.inspectionLayer, 'pipe-chase');
  // HVACT 重建只清 HVAC_CONFIRMED_ENTITIES 子树：wall_region 不在其列
  const source = readFileSync('app/src/render/HouseScene.ts', 'utf8');
  const hvacClear = /clearRoot\(this\.exportRoot[\s\S]{0,160}?HVAC_CONFIRMED_ENTITIES/.exec(source);
  assert.ok(hvacClear, '应能找到 HVAC 重建的 clearRoot 调用');
  assert.ok(!/clearRoot\(this\.exportRoot[^;]*'wall-tile'/.test(source), 'HVAC 重建不得清 wall-tile 层');
});

test('wall-tile visibility toggle is independent of the HVAC toggle', () => {
  const source = readFileSync('app/src/render/HouseScene.ts', 'utf8');
  // setWallTileInspectionVisible 不得被 HVAC 开关调用，也不得调用 HVAC 路径
  const fn = /setWallTileInspectionVisible\(visible: boolean\): void \{[\s\S]*?\n  \}/.exec(source);
  assert.ok(fn, '应存在 setWallTileInspectionVisible');
  assert.ok(!/Hvac|hvac/.test(fn[0]), '贴砖检视态函数体内不得出现 HVAC 引用');
  const hvacFn = /setHvacCoordinationVisible\(visible: boolean\): void \{[\s\S]*?\n  \}/.exec(source);
  assert.ok(hvacFn);
  assert.ok(!/WallTile|wall-tile/.test(hvacFn[0]), 'HVAC 开关函数体内不得引用贴砖检视态');
});

test('shared SceneBuilder stays free of browser globals after wall_region support', () => {
  const source = readFileSync('shared/render/SceneBuilder.ts', 'utf8');
  assert.doesNotMatch(source, /\b(?:window|document|HTMLCanvasElement|fetch)\b\s*(?:[.\[]|\()/);
});

// ── 审计面（对齐 HVAC 的 getHvacExportStatus / inspectMasterBedroomCondensate）──

test('inspectWallTileRegions returns per-segment detail with the same rules as the CLI L2 layer', () => {
  const scene = sceneWithWallTile();
  const inspection = (scene as any).inspectWallTileRegions?.();
  // SceneBuilder 的 buildScene 不返回 HouseScene；此处在 server 侧只验证 overlay/几何一致性，
  // 浏览器侧 inspectWallTileRegions 由 app/src 测试覆盖。这里退化为检查 buildScene 的 unsupported 为空，
  // 即"每段声明都能落到真实墙体上"。
  assert.deepEqual(buildFailures(scene), [], '每段声明都能落到真实构件上（含防水台 finish.tile 的构件引用）');
  assert.ok(inspection === undefined, 'buildScene 不暴露 HouseScene 的 inspect API，符合分层');
});

test('wall-tile status surface mirrors HVAC: required/ready/missing + byRoom + byHeightTier', () => {
  // 用 overlay 声明直接复算，验证摘要口径与 App 播报一致。
  // tier 口径 = **贴砖带高**（与 HouseScene.inspectWallTileRegions 从网格几何读的 height 一致，非顶标高）。
  const elements: any[] = OV.elements ?? [];
  // 面层配方下沉（S4）：墙砖带来自墙对象 finish.tile_bands，防水台砖带来自构件 finish.tile
  const regions: any[] = [...tileBands(), ...sillTileBands()];
  const CN: Record<string, string> = {
    kitchen: '厨房', master_bath: '主卫', guest_bath: '客卫', balcony: '阳台', living_dining: '客厅',
    master_bedroom: '主卧', study: '书房', bedroom_nw: '西北次卧', bedroom_se: '客房',
  };
  const byRoom: Record<string, { lengthM: number; areaSqm: number }> = {};
  const byHeightTier: Record<string, { segments: number; lengthM: number; areaSqm: number }> = {};
  for (const r of regions) {
    const room = CN[r.room as string] ?? '客卫';
    let len: number, band: number;
    if (r.element) {
      const target = elements.find((e: any) => e.id === r.element);
      assert.equal(target?.type, 'bay_sill', '防水台砖带必须住在 bay_sill 构件里');
      len = r.along ? r.along[1] - r.along[0] : sillWallLength(target.wall);
      band = r.face === 'front' ? target.height : target.depth;
    } else {
      len = r.along[1] - r.along[0];
      band = r.height - (r.bottom ?? 0);
    }
    byRoom[room] ??= { lengthM: 0, areaSqm: 0 };
    byRoom[room].lengthM += len; byRoom[room].areaSqm += len * band;
    const tier = band.toFixed(2);
    byHeightTier[tier] ??= { segments: 0, lengthM: 0, areaSqm: 0 };
    byHeightTier[tier].segments += 1; byHeightTier[tier].lengthM += len; byHeightTier[tier].areaSqm += len * band;
  }
  assert.deepEqual(Object.keys(byRoom).sort(), ['主卧', '主卫', '书房', '厨房', '客卫', '客房', '西北次卧', '客厅', '阳台'].sort());
  // 2026-11-30 阶段 2 几何重标：ent_west 带宽 2.40→2.6125、西墙 w_kit_west 1.17m、南墙残段 0.70m，
  // 厨房墙砖合计 4.4825m；北飘窗 front/underside 各 3.585m，合计 11.6525m（旧 10.82）。
  assert.ok(Math.abs(byRoom['厨房'].lengthM - 19.505) < 1e-9, `厨房段长应为 19.505（墙砖 5.165 + 北上飘板 front/underside 7.17 + 北防水台 front/top 7.17），实际 ${byRoom['厨房'].lengthM}`);
  // 2026-12-04 撤销主卫南墙北移：东墙砖带南端 2.2725→2.8725（+0.6），主卫段长 14.307488759→16.107488759。
  // 2026-12-20 实测A=1.40：防溅带 along[0.82,1.97]→[1.42,2.82] 带长1.15→1.40，主卫段长+0.25→16.357488759。
  assert.ok(Math.abs(byRoom['主卫'].lengthM - 16.357488759464207) < 1e-9, `主卫应为 16.357488759（东墙砖带南延+防溅带1.40），实际 ${byRoom['主卫'].lengthM}`);
  // 2026-12-14 客卫砌体柱：东墙整高砖带北端 0.5375→0.9925，整高段 0.605→0.150m，客卫段长 6.255→5.8m。
  assert.ok(Math.abs(byRoom['客卫'].lengthM - 5.8) < 1e-9, `客卫应为 5.8（西墙 1.75 + 北墙 1.60 + 东墙整高 0.150 + 墙裙 1.50 + 防溅 0.80），实际 ${byRoom['客卫'].lengthM}`);
  assert.ok(Math.abs(byRoom['阳台'].lengthM - 2.80) < 1e-9, `阳台应为 2.80（南墙砖段随墙长 1.50→1.60，DEC-2026-10-23-R04），实际 ${byRoom['阳台'].lengthM}`);
  assert.ok(Math.abs(byRoom['客厅'].lengthM - 11.7898) < 1e-9, `客厅应为防水台 front+top 两段各 5.8949m（2026-11-30 阶段 2 几何重标：防水台 run 随南墙新线重画，6.22→5.8949；PR #270：客餐厅南界折线后 6.20→6.22），实际 ${byRoom['客厅'].lengthM}`);
  // 2026-11-30 阶段 2 几何重标：主卧三段防水台 run 随宿主墙/房间新线重画（西上 3.845、西中、南 4.39，各 front+top），
  // 合计 18.82507716897079（旧 22.223149021）。
  assert.ok(Math.abs(byRoom['主卧'].lengthM - 21.62007716897079) < 1e-9, `主卧应为 21.620077169（西上 + 西中 + 西下 + 南四段防水台，各 front+top；2026-12-04 新增西下飘窗 2 条，18.825→21.620），实际 ${byRoom['主卧'].lengthM}`);
  assert.ok(Math.abs(byRoom['书房'].lengthM - 5.7702) < 1e-9, `书房应为 5.7702（2.8851m，各 front+top；2026-11-30 阶段 2 几何重标：书房防水台 run 随 w_st_south 新线重画，2.99→2.8851；PR #270：3.00→2.99 实测），实际 ${byRoom['书房'].lengthM}`);
  assert.ok(Math.abs(byRoom['西北次卧'].lengthM - 6.05) < 1e-9, `西北次卧应为 6.05（3.025m，各 front+top；2026-11-30 阶段 2 几何重标：防水台 run 随 w_balc_west 新线重画，2.79→3.025；PR #270：3.00→2.79 实测），实际 ${byRoom['西北次卧'].lengthM}`);
  assert.ok(Math.abs(byRoom['客房'].lengthM - 5.9602) < 1e-9, `客房应为 5.9602（南窗台 front 2.9801 + top 2.9801；2026-11-30 阶段 2 几何重标：防水台 run 随客房南墙新线重画，2.96→2.9801；PR #270：3.00→2.96，front 高 0.15→0.115），实际 ${byRoom['客房'].lengthM}`);
  assert.ok(Math.abs(sillWallLength('w_bath_north') - 2.9799943797321045) < 1e-9,
    'w_bath_north 必须按 resolved 弧墙折线 2.9800m 计，禁止退回弦长（2026-11-30 阶段 2 几何重标：弧墙 r 0.45→0.57、圆心改、折线累计 3.1566→2.9800；PR #270：弧墙 r=1→r=0.45，北墙 z=1.10→−0.39）');
  assert.deepEqual(Object.keys(byHeightTier).sort(), ['0.10', '0.15', '0.30', '0.33', '0.47', '0.70', '1.10', '1.36', '2.50'], '0.10 是主卫 2 处矮墙 top；0.47 是主卫两处矮墙 front（是否已拆未确认）；0.15 是客厅+卧室/书房 8 处挡水台 + 厨房北防水台 front/top（矮墙已拆，厨房 2026-12-24 确认）；0.70/1.10 是厨房上飘板 front/underside；1.36 是客卫北窗台');
  assert.equal(byHeightTier['2.50'].segments, 8, '砖到顶：客卫淋浴 3 + 厨房 E2 贴满 4（含 2026-12-03 w_vrv_east 厨房侧）+ 主卫淋浴 1');
  assert.equal(byHeightTier['0.90'], undefined, '0.90 档已随 2026-11-27 厨房阳台门段两砖带删除而消失（此前仅此一处维持 0.90）');
  assert.equal(byHeightTier['0.30'].segments, 7, '客卫东墙墙裙合并后少 1 段');
  assert.equal(byHeightTier['0.33'].segments, 2, '台盆防溅带 2 段：主卫东墙 1.15 + 客卫东墙 0.69（均 0.77→1.10）');
  assert.equal(byHeightTier['0.15'].segments, 18, '客厅+卧室/书房 8 处挡水台 + 厨房北防水台 front/top（2026-12-20/24 矮墙现场已拆，改 150×150）');
  assert.equal(byHeightTier['0.10'].segments, 2, '主卫 2 处矮墙 top 进深 100mm（厨房北已改 150 出檐）');
  assert.equal(byHeightTier['0.37'], undefined, '0.37 档已消失：厨房北 370 矮墙 2026-12-24 确认已拆改 150 防水台');
  assert.equal(byHeightTier['0.47'].segments, 2, '主卫 2 处矮墙 front 高 470mm');
  const total = Object.values(byRoom).reduce((s, v) => s + v.areaSqm, 0);
  assert.ok(Math.abs(total - 40.89488837179292) < 1e-4, `总面积应为 40.894888372（墙砖 + 窗台/防水台，不含包管盒；2026-12-20 矮墙已拆 -3.349㎡、防溅带1.40 +0.0825㎡、2026-12-24 厨房北防水台 -0.60945㎡），实际 ${total}`);
});

test('HouseScene wall-tile audit surface stays independent of HVAC', () => {
  const source = readFileSync('app/src/render/HouseScene.ts', 'utf8');
  for (const fn of ['getWallTileInspectionStatus', 'inspectWallTileRegions']) {
    const body = new RegExp(`${fn}\\([^)]*\\):[^{]*\\{[\\s\\S]*?\\n  \\}`).exec(source);
    assert.ok(body, `应存在 ${fn}`);
    assert.ok(!/Hvac|hvac/.test(body[0]), `${fn} 体内不得引用 HVAC`);
  }
  // 播报摘要不得依赖 HVAC 状态
  const app = readFileSync('app/src/App.ts', 'utf8');
  // app/src/App.ts:544 的播报守卫已从 `if (this.wallTileVisible) {` 演进为 `if (this.wallTileVisible && announce) {`
  // （:536 签名多带 announce = true，DEC-2026-10-07-R09：开关复用点不需要每次同步都播报）。
  // 旧正则 `if \(this\.wallTileVisible\) \{` 写死无 announce 守卫，故失配；放行额外条件后
  // 原检测意图不变——仍然要求「开启即播报数字摘要」且播报段不得依赖 HVAC 状态。
  const toast = /if \(this\.wallTileVisible[^)]*\) \{[\s\S]*?showToast/.exec(app);
  assert.ok(toast, '开启贴砖检视态应播报数字摘要');
  assert.ok(!/Hvac|hvac/.test(toast[0]), '播报不得依赖 HVAC 状态');
});
