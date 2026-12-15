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
  // 2026-12-10 西墙不做回填：living_west_step_fill 已删，不再派生 modify 规格。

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
  // 门洞回填（2026-12-06 业主看图裁定）：成品门小于毛坯洞口的门各派生 1 条 door_infill 规格，按「改造」计；
  // 无成品门字段的门（d_ent / d_kit_balc）没有回填，不派生。
  // 2026-12-14 主卫门扇高 2.1（只声明高、门宽待门厂），主卫自此有 300mm 门头回填，进本清单。
  const infillDoors = specs.filter((spec) => spec.targetType === 'door_infill');
  assert.deepEqual(infillDoors.map((spec) => spec.targetId).sort(), ['d_bese', 'd_bnw', 'd_gbath', 'd_mb', 'd_mbath', 'd_study']);
  for (const spec of infillDoors) assert.equal(spec.action, 'modify', spec.targetId);
  // 房间归属跟门走（opening.room），不取宿主墙的第一个房间：宿主墙多是过道 / 房间的界墙，
  // 按墙取会把 d_bese / d_study 的回填记到客厅 / 过道（2026-12-06 评审发现）。
  assert.deepEqual(infillDoors.map((spec) => [spec.targetId, spec.roomId]).sort(),
    [['d_bese', 'bedroom_se'], ['d_bnw', 'bedroom_nw'], ['d_gbath', 'guest_bath'], ['d_mb', 'master_bedroom'], ['d_mbath', 'master_bath'], ['d_study', 'study']]);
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
  // 18 墙面板（防水 2+4、客厅墙 8、阳台墙 4）+ 2 顶板 + 11 门洞回填（6 扇成品门：门头 + 侧边，主卫仅门头）
  // + 3 包管 + 客卫壁龛与隔板 2 = 36（2026-12-14 主卫进入完成态门分支、门头回填 +1 = 37；
  // 2026-12-14 业主裁定客厅西墙不做回填：living_west_step_fill 找平层删除，37→36）。
  assert.equal(modifyMeshes.length, 36);
  assert.deepEqual(
    [...new Set(modifyMeshes.map((mesh) => mesh.userData.sourceObjectId))].sort(),
    ['d_bese', 'd_bnw', 'd_gbath', 'd_mb', 'd_mbath', 'd_study', 'pipe_box_gbath_riser', 'pipe_box_gbath_riser:niche', 'pipe_box_kitchen_riser', 'pipe_box_mbath_riser', 'strip_paint_tile_balc_walls', 'strip_putty_balc_ceiling', 'strip_putty_living_ceiling', 'strip_putty_living_walls', 'strip_waterproof_gbath', 'strip_waterproof_mbath'],
  );
  for (const mesh of modifyMeshes) {
    assert.equal((mesh.material as THREE.MeshBasicMaterial).color.getHex(), 0xf2a541);
  }
  // 门洞回填：正常场景没有回填 mesh；拆改层按声明自建 11 个幽灵体（6 门：门头 + 锁侧，主卫仅门头）。
  const doorInfill = modifyMeshes.filter((mesh) => mesh.userData.targetType === 'door_infill');
  assert.equal(doorInfill.length, 11);
  let normalInfillCount = 0;
  scene.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') normalInfillCount++; });
  assert.equal(normalInfillCount, 0, '正常场景不得保留 door_infill 源网格');
  const expectedInfill: Record<string, { header: number[]; side?: number[] }> = {
    d_mb: { header: [0.9, 0.05, 0.21, 4.2654, 2.275, 4.6925], side: [0.05, 2.25, 0.21, 4.2654, 1.125, 5.1175] },
    d_bnw: { header: [0.98, 0.195, 0.205, 5.1955, 2.3475, 4.0525], side: [0.13, 2.25, 0.205, 4.7705, 1.125, 4.0525] },
    d_bese: { header: [0.885, 0.215, 0.2, 13.4704, 2.3575, 4.8725], side: [0.035, 2.25, 0.2, 13.4704, 1.125, 5.2975] },
    d_study: { header: [0.9, 0.195, 0.12, 6.6104, 2.3475, 5.51], side: [0.05, 2.25, 0.12, 6.1854, 1.125, 5.51] }, // 2026-12-15 合页改东端：侧边回填由东侧 (7.0354) 改西侧 (6.1854)
    d_gbath: { header: [0.865, 0.295, 0.115, 6.2479, 2.2975, 4.0975], side: [0.015, 2.15, 0.115, 6.6729, 1.075, 4.0975] },
    // 2026-12-14 主卫只声明门扇高 2.1、不声明门宽：毛坯 790 = 落位占位宽，无侧边回填，只有门头 300mm。
    d_mbath: { header: [0.79, 0.3, 0.105, 1.5554, 2.3, 2.6025] },
  };
  const near = (actual: number, expected: number, label: string) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label} 应为 ${expected}，实际 ${actual}`);
  for (const [id, parts] of Object.entries(expectedInfill)) {
    const expectedParts = parts.side ? (['header', 'side'] as const) : (['header'] as const);
    for (const part of expectedParts) {
      const mesh = doorInfill.find((candidate) => candidate.userData.sourceObjectId === id && candidate.userData.infillPart === part);
      assert.ok(mesh, `${id} 缺少 ${part} 幽灵体`);
      const geometry = mesh.geometry as THREE.BoxGeometry;
      const want = parts[part]!;
      near(geometry.parameters.width, want[0], `${id} ${part} 宽`);
      near(geometry.parameters.height, want[1], `${id} ${part} 高`);
      near(geometry.parameters.depth, want[2], `${id} ${part} 墙厚`);
      near(mesh.position.x, want[3], `${id} ${part} x`);
      near(mesh.position.y, want[4], `${id} ${part} y`);
      near(mesh.position.z, want[5], `${id} ${part} z`);
      assert.equal(mesh.userData.renovationAction, 'modify');
      assert.equal(mesh.userData.inspectionLayer, 'demolition-renovation');
      assert.equal(mesh.userData.inspectionVisibleOnly, true);
      assert.equal(mesh.visible, false);
      assert.ok(['bedroom_se', 'bedroom_nw', 'guest_bath', 'master_bedroom', 'master_bath', 'study'].includes(String(mesh.userData.roomId)), `${id} 回填的房间标注`);
    }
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
    // 2026-12-09 主卫/厨房立管按图纸回填，包管盒随立管引用自动跟随；旧位 (0.30,1.30)/(10.50,0.30) 作废。
    pipe_box_mbath_riser: { x: 2.765, z: 0.303, bottom: 0, top: 2.50 },
    pipe_box_gbath_riser: { x: 7.4005 - 0.215 / 2 - 0.20 / 2, z: 1.3575 + 0.1275 + 0.865 / 2, bottom: 0, top: 2.50, width: 0.865 }, // 2026-12-14 砌体柱总宽 0.865 = 本体 0.41 + 多砌段 0.455
    pipe_box_kitchen_riser: { x: 7.421, z: -1.062, bottom: 0.89, top: 2.50 },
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
  assert.equal(modifyMeshes.length, 36, '36；2026-12-14 主卫进入完成态门分支、门头回填 +1（37），2026-12-14 业主裁定客厅西墙不做回填、删 living_west_step_fill 找平层（37→36）');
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
  // 计数按件不按 mesh：拆除 3 件；改造 12 处（6 剥离 + 6 扇门洞回填；2026-12-14 业主裁定
  // 客厅西墙找平层 living_west_step_fill 删除，原 13 处含 1 找平）；
  // 新砌 3 面墙各计 1（不按双面粉刷面板数计）。合计 18。
  assert.deepEqual(result.counts, { demolish: 3, modify: 12, new: 3 });
  assert.equal(result.counts.demolish + result.counts.modify + result.counts.new, 18);
});

test('门洞回填规格按声明派生：拆除墙上的成品门、无成品门字段的门都不派生', () => {
  // 宿主墙是过道 / 书房的界墙（rooms[0] 是过道）；门朝书房开 → 回填归书房，不归墙的第一个房间。
  const infillDoor = { id: 'd_infill', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.445, door_leaf_width: 0.8, door_leaf_height: 2.0, room: 'study' };
  const plainDoor = { id: 'd_plain', type: 'door', x: 2.6, z: 0, width: 0.9, height: 2.445, room: 'study' };
  const probeWall = (overrides: Record<string, unknown>): SceneElement => ({
    type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline',
    rooms: ['corridor', 'study'], openings: [infillDoor, plainDoor], ...overrides,
  } as any);
  const infillSpecs = (specs: ReturnType<typeof deriveRenovationInspectionSpecs>) => specs.filter((spec) => spec.targetType === 'door_infill');

  const rendered = deriveRenovationInspectionSpecs([probeWall({})]);
  assert.deepEqual(infillSpecs(rendered).map((spec) => [spec.id, spec.action, spec.targetId, spec.roomId]),
    [['d_infill:infill:modify', 'modify', 'd_infill', 'study']]);
  // 没有声明 room 的洞口才退回宿主墙的第一个房间。
  const noRoom = deriveRenovationInspectionSpecs([probeWall({ openings: [{ ...infillDoor, room: undefined }, plainDoor] })]);
  assert.equal(infillSpecs(noRoom)[0].roomId, 'corridor');
  // 拆除墙整条不出网，也不为它的门洞另造回填活计：只留墙本身的拆除规格。
  const demolished = deriveRenovationInspectionSpecs([probeWall({ demolish: true })]);
  assert.equal(infillSpecs(demolished).length, 0);
  assert.deepEqual(demolished.map((spec) => spec.action), ['demolish']);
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

test('门洞回填幽灵体不依赖正常场景源网格：空 sourceRoot 也能按声明建成', () => {
  const wall: SceneElement = {
    type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd_probe', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445, door_leaf_width: 0.8, door_leaf_height: 2.0, room: 'study' }],
  };
  const root = new THREE.Group();
  const result = buildRenovationInspectionOverlays({
    root,
    sourceRoot: new THREE.Group(),
    elements: [wall],
    rooms: [],
  });
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.counts, { demolish: 0, modify: 1, new: 0 });
  const meshes = overlays(root);
  assert.equal(meshes.length, 2);
  assert.deepEqual(meshes.map((mesh) => mesh.userData.infillPart).sort(), ['header', 'side']);
});

test('墙锚包管与壁龛在拆改层出幽灵体，缺冷热水口中点宿主 fail-closed', () => {
  const box: SceneElement = {
    id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
    pipes: 1, width: 0.20, column_width: 0.60, depth: 0.20, faces: 3, bottom: 0, top: 2.50, pipeDiameterMm: 110,
    wall: 'w_gbath_east', wall_side: 'west', along_start: 0.1275,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.390 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.075 },
      },
      bottom: 1.20, height: 0.35, layers: 1,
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
    niche: { ...box.niche!, height: 0.60, layers: 2, shelf_thickness: 0.01 },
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
  assert.ok(Math.abs(shelf.position.y - (1.20 + 0.295 + 0.005)) < 1e-9, '隔板中心 = 底 + 下层净高 + 半板厚');
  assert.equal((shelf.geometry as THREE.BoxGeometry).parameters.height, 0.01);
  assert.equal(((twoLayerRoot.getObjectByName('pipe_box_gbath_riser:niche') as THREE.Mesh).geometry as THREE.BoxGeometry).parameters.height, 0.60);

  const missingRoot = new THREE.Group();
  const missing = buildRenovationInspectionOverlays({
    root: missingRoot, sourceRoot: new THREE.Group(), elements: [box], pointWalls,
    plumbing: [plumbing[0]], risers: new Map([['drain_riser_guest_bath', { x: 7.38, z: 1.48 }]]),
  });
  assert.ok(missing.missing.some((message) => message.startsWith('pipe_box_gbath_riser:niche:')));
  assert.equal(missingRoot.children.length, 1, '包管幽灵体仍保留，壁龛不编坐标');
});
