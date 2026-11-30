import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { load } from 'js-yaml';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { parseSceneInput } from '../../shared/render/scene-input.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { TextureManager } from '../../app/src/render/TextureManager.js';

// 共墙按面给材质（DEC-2026-10-07-R12）：墙左右两侧贴邻不同房间时使用材质数组，
// 两个大侧面各归属贴邻房间（修复儿童房东墙被刷成客卫墙砖的"材质串脸"）。
// 三层断言：结构（faceRooms/faceSlots/数组实例独立）、过渡拆分（沿墙房间变化处切分）、
// 语义方向（left = 行进方向左侧贴邻房间）。

const MG: any = load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));

function resolvedWalls(): Array<{ id: string; x1: number; z1: number; x2: number; z2: number; height: number }> {
  const V: Record<string, { x: number; z: number }> = {};
  for (const v of MG.vertices) V[v.id] = { x: v.x, z: v.z };
  // thickness/line_datum 同路透传（2026-11-29 阶段 1）：墙盒渲染与挂墙解算按墙声明解算，
  // 无声明的墙 fail-closed 拒解（真实 config 的墙都带这两个字段）。
  return MG.walls.map((w: any) => ({ id: w.id, x1: V[w.from].x, z1: V[w.from].z, x2: V[w.to].x, z2: V[w.to].z, height: w.height ?? 2.8, thickness: w.thickness, line_datum: w.line_datum }));
}

function sceneWithFaces() {
  // 与 App 同路径：walls 先经 parseSceneInput 转成 wall 元素，buildScene 才会建墙 mesh。
  const input = parseSceneInput({
    rooms: resolveLayout(MG).rooms,
    walls: resolvedWalls(),
    elements: [],
    furnishings: {},
  });
  return buildScene({ ...input, furnishings: {} } as any);
}

function wallMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((object: any) => { if (object.userData?.type === 'wall') out.push(object as THREE.Mesh); });
  return out;
}

function meshesOfWall(root: THREE.Object3D, wallId: string): THREE.Mesh[] {
  return wallMeshes(root).filter((mesh) => {
    const id = String(mesh.userData.objectId);
    return id === wallId || id.startsWith(`${wallId}:`) || id.startsWith(`${wallId}.`);
  });
}

test('异 finish 共墙用材质数组且左右面归属正确（w_gbath_west）', () => {
  const scene = sceneWithFaces();
  const meshes = meshesOfWall(scene.exportRoot, 'w_gbath_west');
  assert.equal(meshes.length, 1, 'w_gbath_west 全长两侧房间不变，不应拆分');
  const mesh = meshes[0];
  const materials = mesh.material as THREE.Material[];
  assert.ok(Array.isArray(materials), '客卫西墙（客卫|西北次卧）应使用材质数组');
  assert.equal(materials.length, 6);
  assert.deepEqual(mesh.userData.faceRooms, { left: 'bedroom_nw', right: 'guest_bath' });
  const slots = mesh.userData.faceSlots as { left: number; right: number };
  assert.ok(slots.left === 4 || slots.left === 5, `侧面槽位应为 4 或 5，实际 ${slots.left}`);
  assert.equal(slots.right, 9 - slots.left, '左右槽位应为 +Z/−Z 一对');
  assert.notEqual(materials[slots.left], materials[slots.right], '两侧面材质实例必须独立');
  assert.equal(materials[0], materials[1], '两端头槽位共用基础材质');
});

test('同房间两脸保持单材质，走廊语义侧归属到主走廊（w_gbath_south / w_st_north）', () => {
  const scene = sceneWithFaces();
  for (const mesh of meshesOfWall(scene.exportRoot, 'w_gbath_south')) {
    assert.ok(!Array.isArray(mesh.material), '客卫南墙两侧同为 guest_bath，应保持单材质');
    assert.equal(mesh.userData.faceRooms, undefined);
  }
  for (const mesh of meshesOfWall(scene.exportRoot, 'w_st_north')) {
    assert.ok(Array.isArray(mesh.material), '书房北墙两侧分别是 study 与 semantic-only main_corridor，应按面归属');
    assert.deepEqual(mesh.userData.faceRooms, { left: 'study', right: 'main_corridor' });
  }
});

test('沿墙房间变化处拆分（w_mbath_east：主卫段 / 主卧段）', () => {
  const scene = sceneWithFaces();
  const meshes = meshesOfWall(scene.exportRoot, 'w_mbath_east');
  // 2026-11-30 阶段 2 几何重标：w_mbath_east 起止 z −0.04..3.75 → −0.27..4.0525（中线
  // x 2.90→2.7755、厚 0.12→0.25），北端多出一段西侧贴主卫北玻璃内区、两侧 finish
  // 相同的临空段（faceRooms undefined、单材质），故拆为 3 段（原 2 段）。
  assert.equal(meshes.length, 3, 'w_mbath_east 西侧由主卫换为主卧，另有一段同 finish 临空段');
  const faceRoomsList = meshes
    .map((mesh) => mesh.userData.faceRooms as { left: string | null; right: string | null } | undefined)
    .filter((face): face is { left: string | null; right: string | null } => face !== undefined);
  assert.equal(faceRoomsList.length, 2, '只有两段两侧房间不同');
  assert.deepEqual(
    faceRoomsList.filter((face) => face.left === 'master_bath'),
    [{ left: 'master_bath', right: 'bedroom_nw' }],
    '北段西侧为主卫',
  );
  assert.deepEqual(
    faceRoomsList.filter((face) => face.left === 'master_bedroom'),
    [{ left: 'master_bedroom', right: 'bedroom_nw' }],
    '南段西侧为主卧',
  );
  for (const mesh of meshes.filter((m) => m.userData.faceRooms !== undefined)) {
    assert.ok(Array.isArray(mesh.material), '两侧房间不同的段都应使用材质数组');
  }
});

test('w_balc_west 全长两侧都有房间，不再拆出临空段', () => {
  const scene = sceneWithFaces();
  const meshes = meshesOfWall(scene.exportRoot, 'w_balc_west');
  // 2026-11-30 阶段 2 几何重标：w_balc_west 起止 z 1.00..2.20 → −0.16..1.3575
  // （中线 x 5.69→5.8005、厚 0.12→0.23），北端起即贴 bedroom_nw（旧「北端 0.10m 临风洞」
  // 的凹进随次卧北墙重画消失），全长单段、两侧都有房间。
  assert.equal(meshes.length, 1, 'w_balc_west 全长两侧房间不变，不应拆分');
  const spaned = meshes.filter((mesh) => Array.isArray(mesh.material));
  assert.equal(spaned.length, 1, '两侧都有房间，使用材质数组');
  assert.deepEqual(spaned[0].userData.faceRooms, { left: 'bedroom_nw', right: 'balcony' });
  const bare = meshes.filter((mesh) => !Array.isArray(mesh.material));
  assert.equal(bare.length, 0, '不再有临空段');
});

test('厨房东墙按面归属（w_ent_west：南段客餐厅 | 北段厨房，东侧入户花园退缩成开放边）', () => {
  const scene = sceneWithFaces();
  const meshes = meshesOfWall(scene.exportRoot, 'w_ent_west');
  // 2026-11-30 阶段 2 几何重标：入户花园西界由 x=11.11 退缩到 x=11.5105（参照 X=11150），
  // 与 w_ent_west 中线 10.9855 之间留下 0.5255m 开放带——墙东完成面 11.1055 够不到入户花园
  // 多边形，computeWallFaceSpans 的对称采样（半墙厚 + 0.02）判为「东侧临空」，整段单材质。
  // 这不是缺陷而是新几何事实：按面给材质的前提（两侧贴邻不同房间）已不成立，
  // 单侧临空时保持整段单材质是既有口径（DEC-2026-10-07-R12 同款分支）。
  assert.equal(meshes.length, 2, '西侧在厨房南墙处由客餐厅换为厨房，应恰好拆成两段');
  // 只数段数会在 computeWallFaceSpans 整体失效（返回一段 left/right 全 null）或过渡点
  // 漂移时放过：故按解算房间复算过渡点，要求两段真的在厨房南缘（= 客餐厅北缘）相接。
  // computeWallFaceSpans 的段端 t 按 1e-4 取整，容差取 2e-4。
  const rooms = resolveLayout(MG).rooms;
  const kitchen = rooms.find((room) => room.id === 'kitchen');
  const living = rooms.find((room) => room.id === 'living_dining');
  assert.ok(kitchen && living, 'missing kitchen / living_dining room');
  const boundaryZ = kitchen!.z + kitchen!.depth / 2;
  const spans = meshes
    .map((mesh) => new THREE.Box3().setFromObject(mesh))
    .map((box) => ({ minZ: box.min.z, maxZ: box.max.z }))
    .sort((a, b) => a.minZ - b.minZ);
  assert.ok(
    Math.abs(spans[0].maxZ - boundaryZ) < 2e-4 && Math.abs(spans[1].minZ - boundaryZ) < 2e-4,
    `两段应在厨房南缘 z=${boundaryZ.toFixed(4)} 相接，实际接缝 ${spans[0].maxZ.toFixed(4)} / ${spans[1].minZ.toFixed(4)}`,
  );
  const pairs = meshes.map((mesh) => {
    const pair = mesh.userData.faceRooms as { left: string | null; right: string | null } | undefined;
    return pair ? [pair.left, pair.right].sort().join('|') : '(single-material)';
  });
  assert.deepEqual(pairs, ['(single-material)', '(single-material)'], '东侧临空，两段都应整段单材质（按面给材质的前提已不成立）');
});

// 本文件跑在 node:test（无 DOM）：applyToRoom 先经 getOrBuild → TextureFactory 用 canvas 合成程序化
// 纹理，必然抛 document is not defined，槽位逻辑根本执行不到（两条 applyToRoom 用例自引入起即如此）。
// 槽位路由只关心假材质被 copy 到哪个槽，故把 getOrBuild 打桩为返回空对象；纹理合成的覆盖归 app 侧 vitest。
function stubMaterialBuild(tm: TextureManager): void {
  (tm as unknown as { getOrBuild: () => object }).getOrBuild = () => ({});
}

test('TextureManager.applyToRoom 只染 faceRooms 命中的侧面槽位', () => {
  const tm = new TextureManager([]);
  stubMaterialBuild(tm);
  const slots: Array<{ copyCalls: number; needsUpdate: boolean; copy: () => void }> = Array.from({ length: 6 }, () => ({
    copyCalls: 0,
    needsUpdate: false,
    copy(this: { copyCalls: number; needsUpdate: boolean }) { this.copyCalls++; this.needsUpdate = true; },
  }));
  const wallMesh = {
    material: slots,
    userData: { faceRooms: { left: 'bedroom_nw', right: 'guest_bath' }, faceSlots: { left: 5, right: 4 } },
  };
  tm.setMeshes([], [wallMesh as unknown as THREE.Mesh], []);

  const appearance = { type: 'ceramic_tile_v2', color: '#f5f5f5' } as const;
  tm.applyToRoom('guest_bath', appearance, 'wall');
  assert.equal(slots[4].copyCalls, 1, 'guest_bath 贴右侧（槽位 4），应被染');
  assert.equal(slots[5].copyCalls, 0, 'bedroom_nw 侧面（槽位 5）不应被 guest_bath 触碰');
  assert.equal(slots[4].needsUpdate, true);

  tm.applyToRoom('bedroom_nw', appearance, 'wall');
  assert.equal(slots[5].copyCalls, 1, 'bedroom_nw 贴左侧（槽位 5），应被染');
  assert.equal(slots[4].copyCalls, 1, 'bedroom_nw 应用不应重复染 guest_bath 侧面');
});

test('TextureManager.applyToRoom 对畸形 face 数据安全跳过', () => {
  const tm = new TextureManager([]);
  stubMaterialBuild(tm);
  const noSlots = { material: [], userData: { faceRooms: { left: 'a', right: 'b' } } };
  const wholeMesh = { material: { copyCalls: 0, copy(this: { copyCalls: number }) { this.copyCalls++; } }, userData: { roomId: 'guest_bath' } };
  tm.setMeshes([], [noSlots as unknown as THREE.Mesh, wholeMesh as unknown as THREE.Mesh], []);
  assert.doesNotThrow(() => tm.applyToRoom('guest_bath', { type: 'ceramic_tile_v2', color: '#fff' }, 'wall'));
  assert.equal((wholeMesh.material as { copyCalls: number }).copyCalls, 1, '单材质墙仍走 roomId 整体匹配');
});
