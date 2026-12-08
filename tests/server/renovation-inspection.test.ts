import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { buildRenovationInspectionOverlays, deriveRenovationInspectionSpecs } from '../../shared/render/renovation-inspection.js';
import { parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import type { PlumbingPoint, SceneElement } from '../../shared/types.js';
import type { PointWall } from '../../shared/point-placement.js';

const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);
const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());

function build(plumbing: PlumbingPoint[] = PLUMBING) {
  const pointWalls = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} }).pointWalls;
  return buildScene({ rooms: layout.rooms, walls: layout.walls, pointWalls, elements, furnishings: {}, plumbing } as any);
}

function overlays(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object.userData?.inspectionLayer === 'demolition-renovation') meshes.push(object as THREE.Mesh);
  });
  return meshes;
}

const PLUMBING = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));

test('现有声明派生拆改规格，demolish 优先于 new_partition', () => {
  const specs = deriveRenovationInspectionSpecs(elements);
  const partition = specs.find((spec) => spec.targetId === 'w_st_partition');
  assert.ok(partition);
  assert.equal(partition.action, 'demolish');
  assert.equal(specs.some((spec) => spec.targetId === 'w_st_partition' && spec.action === 'new'), false);
  assert.ok(specs.some((spec) => spec.targetId === 'living_west_step_fill' && spec.action === 'modify'));

  // 2026-12-05 批：三处包管进 modify，六项表面剥离进 modify。
  for (const id of ['pipe_box_mbath_riser', 'pipe_box_gbath_riser', 'pipe_box_kitchen_riser']) {
    assert.ok(specs.some((spec) => spec.targetId === id && spec.action === 'modify' && spec.targetType === 'pipe_box'), id);
  }
  for (const id of ['strip_waterproof_mbath', 'strip_waterproof_gbath', 'strip_putty_living_walls', 'strip_putty_living_ceiling', 'strip_putty_balc_ceiling', 'strip_paint_tile_balc_walls']) {
    assert.ok(specs.some((spec) => spec.targetId === id && spec.action === 'modify' && spec.targetType === 'surface_strip'), id);
  }
  // 防水只算墙面：地面不在范围里（surface 只有 wall/ceiling，没有 floor）。
  assert.equal(specs.some((spec) => spec.targetType === 'surface_strip' && (spec.surface as string | undefined) === 'floor'), false);
  // 栏杆不拆：已建模两处栏杆（生活阳台 vrv_nw_railing、入户花园 entry_garden_nw_railing）
  // 2026-12-05 用户定保留，层不染红；未建模栏杆只记 demo_railing 规格。
  for (const id of ['vrv_nw_railing', 'entry_garden_nw_railing']) {
    assert.equal(specs.some((spec) => spec.targetId === id), false, id);
  }
  assert.ok(specs.some((spec) => spec.targetId === 'demo_door_bese' && spec.action === 'demolish' && spec.targetType === 'demo_door'));
  assert.ok(specs.some((spec) => spec.targetId === 'demo_railing_glass_walls' && spec.action === 'demolish' && spec.targetType === 'demo_railing'));
});

test('拆改检视层默认隐藏，只进入 viewOnlyRoot，不混入正常墙体', () => {
  const scene = build();
  const viewMeshes = overlays(scene.viewOnlyRoot);
  const exportMeshes = overlays(scene.exportRoot);
  assert.ok(viewMeshes.length >= 4, `当前至少有 3 段拆除墙 + 1 处找平层，实际 ${viewMeshes.length}`);
  assert.equal(exportMeshes.length, 0);
  // 生产上下文齐全：三处包管幽灵体都落位，未决项不混进 unsupported。
  assert.deepEqual(scene.report.unsupported, []);

  const actions = new Set(viewMeshes.map((mesh) => mesh.userData.renovationAction));
  assert.deepEqual([...actions].sort(), ['demolish', 'modify', 'new']);

  for (const mesh of viewMeshes) {
    assert.equal(mesh.visible, false);
    assert.equal(mesh.renderOrder, 0);
    assert.equal(mesh.userData.inspectionVisibleOnly, true);
    assert.ok(mesh.userData.inspectionInitial);
    assert.equal(mesh.userData.inspectionInitial.visible, false);
    assert.ok(mesh.userData.sourceObjectId);
    const material = mesh.material as THREE.MeshBasicMaterial;
    assert.equal(material.transparent, true);
    assert.equal(material.depthTest, false);
    assert.equal(material.depthWrite, false);
  }

  const demolitionIds = new Set(viewMeshes.filter((mesh) => mesh.userData.renovationAction === 'demolish').map((mesh) => mesh.userData.sourceObjectId));
  assert.deepEqual([...demolitionIds].sort(), ['w_part_a', 'w_part_b', 'w_st_partition']);

  const normalWallIds = new Set<string>();
  scene.exportRoot.traverse((object) => {
    if (object.userData?.type === 'wall' && object.userData?.objectId) normalWallIds.add(String(object.userData.objectId));
  });
  for (const id of ['w_part_a', 'w_part_b', 'w_st_partition']) assert.equal(normalWallIds.has(id), false, `${id} 正常视图仍应跳过`);

  const modifyMeshes = viewMeshes.filter((mesh) => mesh.userData.renovationAction === 'modify');
  // 1 找平 + 18 墙面板 + 2 顶板 + 3 包管 + 客卫壁龛/隔板 = 26。
  assert.equal(modifyMeshes.length, 26);
  assert.deepEqual(
    [...new Set(modifyMeshes.map((mesh) => mesh.userData.sourceObjectId))].sort(),
    ['living_west_step_fill', 'pipe_box_gbath_riser', 'pipe_box_gbath_riser:niche', 'pipe_box_kitchen_riser', 'pipe_box_mbath_riser', 'strip_paint_tile_balc_walls', 'strip_putty_balc_ceiling', 'strip_putty_living_ceiling', 'strip_putty_living_walls', 'strip_waterproof_gbath', 'strip_waterproof_mbath'],
  );
  for (const mesh of modifyMeshes) {
    assert.equal((mesh.material as THREE.MeshBasicMaterial).color.getHex(), 0xf2a541);
  }
  // 顶板克隆用双面材质，从下往上也可见。
  for (const id of ['strip_putty_living_ceiling', 'strip_putty_balc_ceiling']) {
    const ceiling = modifyMeshes.find((mesh) => mesh.userData.sourceObjectId === id);
    assert.ok(ceiling, id);
    assert.equal((ceiling.material as THREE.MeshBasicMaterial).side, THREE.DoubleSide);
  }

  const newIds = new Set(viewMeshes.filter((mesh) => mesh.userData.renovationAction === 'new').map((mesh) => mesh.userData.sourceObjectId));
  assert.deepEqual([...newIds].sort(), ['w_mbath_south', 'w_st_north', 'w_strip_east']);
});

test('传立管/墙锚时三处包管幽灵体落位，unsupported 回到空', () => {
  const scene = build(PLUMBING);
  const viewMeshes = overlays(scene.viewOnlyRoot);
  const pipeBoxes = viewMeshes.filter((mesh) => mesh.userData.targetType === 'pipe_box');
  assert.equal(pipeBoxes.length, 3);
  // 客卫包管自 2026-12-07 起有墙锚，幽灵体由墙脸+along派生；另两盒仍用立管锚点。
  const expected: Record<string, { x: number; z: number; bottom: number; top: number; width?: number }> = {
    pipe_box_mbath_riser: { x: 0.30, z: 1.30, bottom: 0, top: 2.50 },
    pipe_box_gbath_riser: { x: 7.4005 - 0.215 / 2 - 0.20 / 2, z: 1.3575 + 0.1275 + 0.41 / 2, bottom: 0, top: 2.50, width: 0.41 }, // 2026-12-07 两根立管，包管 0.41
    pipe_box_kitchen_riser: { x: 10.50, z: 0.30, bottom: 0.89, top: 2.50 },
  };
  for (const mesh of pipeBoxes) {
    const id = String(mesh.userData.sourceObjectId);
    const want = expected[id];
    assert.ok(want, id);
    assert.equal(mesh.userData.renovationAction, 'modify');
    assert.equal((mesh.material as THREE.MeshBasicMaterial).color.getHex(), 0xf2a541);
    assert.equal(mesh.userData.renovationStatus, 'inferred');
    assert.equal(mesh.position.x, want.x);
    assert.equal(mesh.position.z, want.z);
    assert.equal(mesh.position.y, want.bottom + (want.top - want.bottom) / 2);
    const geometry = mesh.geometry as THREE.BoxGeometry;
    assert.equal(geometry.parameters.width, want.width ?? 0.2);
    assert.equal(geometry.parameters.depth, 0.2);
    assert.equal(geometry.parameters.height, want.top - want.bottom);
  }
  assert.deepEqual(scene.report.unsupported, []);
  const modifyMeshes = viewMeshes.filter((mesh) => mesh.userData.renovationAction === 'modify');
  assert.equal(modifyMeshes.length, 26, '2026-12-07 客卫壁龛幽灵体随包管新增1件；同日改两层后隔板幽灵板再 +1');
});

test('无几何的两项只记 notes 不进 missing，层计数按件不按 mesh', () => {
  const scene = build();
  const result = buildRenovationInspectionOverlays({
    root: new THREE.Group(),
    sourceRoot: scene.exportRoot,
    elements,
    rooms: layout.rooms,
  });
  // 声明性记录：原始门体 / 未建模栏杆只有声明 + note，无几何、不编坐标。
  assert.deepEqual(
    result.notes.map((message) => message.split(':')[0]).sort(),
    ['demo_door_bese', 'demo_railing_glass_walls'],
  );
  // 不传 risers 时三处包管进 missing（fail-closed）；传了则 missing 为空（上一用例已断言）。
  assert.deepEqual(
    result.missing.map((message) => message.split(':')[0]).sort(),
    ['pipe_box_gbath_riser', 'pipe_box_kitchen_riser', 'pipe_box_mbath_riser'],
  );
  // 计数按件不按 mesh：拆除 3 件（3 墙；两处栏杆 2026-12-05 用户定不拆，不计）；
  // 改造 7 处（6 剥离项 + 1 找平，不按板数计）；新砌沿用既有按源 mesh 计（每墙 2 个 mesh → 6）。
  assert.deepEqual(result.counts, { demolish: 3, modify: 7, new: 6 });
});

test('拆除墙幽灵体按结构墙厚与标高构建，不依赖正常墙体 mesh', () => {
  const scene = build();
  const demolition = overlays(scene.viewOnlyRoot).filter((mesh) => mesh.userData.renovationAction === 'demolish' && mesh.userData.targetType === 'wall');
  assert.equal(demolition.length, 3);
  for (const mesh of demolition) {
    const geometry = mesh.geometry as THREE.BoxGeometry;
    assert.ok(geometry.parameters.height > 2.8);
    assert.ok(geometry.parameters.depth > 0);
  }
});

test('墙锚包管与壁龛在拆改层出幽灵体，缺冷热水口中点宿主 fail-closed', () => {
  const box: SceneElement = {
    id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
    pipes: 1, width: 0.20, depth: 0.20, faces: 3, bottom: 0, top: 2.50, pipeDiameterMm: 110,
    wall: 'w_gbath_east', wall_side: 'west', along_start: 0.1275,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'pipe_box_gbath_riser', edge: 'south', offset: 0 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.075 },
      },
      bottom: 1.40, height: 0.35, layers: 1,
    },
    status: 'inferred',
  };
  const pointWalls = new Map<string, PointWall>([['w_gbath_east', {
    id: 'w_gbath_east', thickness: 0.215, line_datum: 'centerline',
    segments: [{ x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975 }],
  }]]);
  const plumbing: PlumbingPoint[] = [
    { id: 'shower_gbath', room: 'guest_bath', type: 'shower', wall: 'w_gbath_east', wallSide: 'west', along: 0.6425 },
    { id: 'shower_gbath_cold_inlet', room: 'guest_bath', type: 'shower_inlet', along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west', water_temp: 'cold' },
  ];
  const root = new THREE.Group();
  const result = buildRenovationInspectionOverlays({
    root, sourceRoot: new THREE.Group(), elements: [box], pointWalls, plumbing,
    risers: new Map([['drain_riser_guest_bath', { x: 7.38, z: 1.48 }]]),
  });
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.counts, { demolish: 0, modify: 2, new: 0 });
  const niche = root.getObjectByName('pipe_box_gbath_riser:niche') as THREE.Mesh;
  assert.ok(niche);
  assert.equal(niche.userData.targetType, 'pipe_box_niche');
  assert.equal(niche.userData.renovationStatus, 'inferred');
  assert.equal(niche.visible, false);
  assert.ok(Math.abs(niche.position.x - 7.193) < 1e-9);
  assert.ok(Math.abs(niche.position.z - 1.8425) < 1e-9);
  assert.ok(Math.abs((niche.geometry as THREE.BoxGeometry).parameters.width - 0.315) < 1e-9);
  assert.equal((niche.geometry as THREE.BoxGeometry).parameters.height, 0.35);
  assert.equal((niche.geometry as THREE.BoxGeometry).parameters.depth, 0.20);
  assert.equal(root.getObjectByName('pipe_box_gbath_riser:niche:shelf'), undefined, '单层不出隔板');

  // 两层：隔板幽灵板夹在两层净高之间，厚取声明值
  const twoLayerBox: SceneElement = {
    ...box,
    niche: { ...box.niche!, height: 0.60, layers: 2, shelf_thickness: 0.04 },
  };
  const twoLayerRoot = new THREE.Group();
  const twoLayer = buildRenovationInspectionOverlays({
    root: twoLayerRoot, sourceRoot: new THREE.Group(), elements: [twoLayerBox], pointWalls, plumbing,
    risers: new Map([['drain_riser_guest_bath', { x: 7.38, z: 1.48 }]]),
  });
  assert.deepEqual(twoLayer.missing, []);
  assert.deepEqual(twoLayer.counts, { demolish: 0, modify: 2, new: 0 }, '层计数按件不按 mesh：隔板不另计');
  const shelf = twoLayerRoot.getObjectByName('pipe_box_gbath_riser:niche:shelf') as THREE.Mesh;
  assert.ok(shelf instanceof THREE.Mesh);
  assert.ok(Math.abs(shelf.position.y - (1.40 + 0.28 + 0.02)) < 1e-9, '隔板中心 = 底 + 下层净高 + 半板厚');
  assert.equal((shelf.geometry as THREE.BoxGeometry).parameters.height, 0.04);
  assert.equal(((twoLayerRoot.getObjectByName('pipe_box_gbath_riser:niche') as THREE.Mesh).geometry as THREE.BoxGeometry).parameters.height, 0.60);

  const missingRoot = new THREE.Group();
  const missing = buildRenovationInspectionOverlays({
    root: missingRoot, sourceRoot: new THREE.Group(), elements: [box], pointWalls,
    plumbing: [plumbing[0]], risers: new Map([['drain_riser_guest_bath', { x: 7.38, z: 1.48 }]]),
  });
  assert.ok(missing.missing.some((message) => message.startsWith('pipe_box_gbath_riser:niche:')));
  assert.equal(missingRoot.children.length, 1, '包管幽灵体仍保留，壁龛不编坐标');
});
