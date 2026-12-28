import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildInfrastructure } from '../../../shared/render/InfrastructureBuilder.js';
import type { PointWall } from '../../../shared/point-placement.js';

test('shared infrastructure builder preserves metadata and projects wall-side fixtures', () => {
  const result = buildInfrastructure({
    electrical: [
      // along 自墙段起点 (2,-1) 沿墙累计：z=0.5 → along=1.5、z=1 → along=2（issue #98 S1 起唯一定位来源）
      { id: 'switch-west', room: 'room', type: 'switch', x: 2, z: 0.5, along: 1.5, height: 1.2, wall: 'wall', wallSide: 'west' },
      { id: 'panel', room: 'room', type: 'strong_panel', x: 2, z: 1, along: 2, wall: 'wall', wallSide: 'west', mount_height: 1.5, body_height: 0.4, width: 0.4, depth: 0.2, status: 'measured', position_status: 'inferred' },
    ],
    plumbing: [{ id: 'drain', room: 'room', type: 'drain', x: 1, z: 1, height: 0.1, absolute: true }],
    pointWalls: new Map<string, PointWall>([['wall', { segments: [{ x1: 2, z1: -1, x2: 2, z2: 3 }], line_datum: 'centerline', thickness: 0.12 }]]),
  });

  assert.equal(result.objects.length, 3);
  assert.ok(result.electrical[0].position.x < 2);
  assert.equal(result.electrical[0].userData.objectId, 'electrical:switch-west');
  assert.equal(result.electrical[0].userData.fixtureType, 'switch');
  assert.equal(result.electrical[0].userData.wallSide, 'west');
  assert.deepEqual(result.electrical[1].userData.dimensions, { width: 0.4, depth: 0.2, height: 0.4 });
  assert.equal(result.electrical[1].userData.developer_reserved, true);
  assert.equal(result.plumbing[0].userData.objectId, 'plumbing:drain');
});

test('shared infrastructure builder keeps authored coordinates for absolute points', () => {
  const [fixture] = buildInfrastructure({
    electrical: [{ id: 'socket', room: 'room', type: 'socket', x: 1, z: 2, height: 0.4, absolute: true }],
    plumbing: [],
  }).electrical;
  assert.deepEqual(fixture.position.toArray(), [1, 0.4, 2]);
  assert.equal(fixture.rotation.y, 0);
});

// issue #98 S1：墙引用解不出来（宿主墙缺失/缺 along）不再静默按声明坐标落位——
// 那是 sock_weakbox 242mm 偏差的机制根源。点位不出场景，诊断显形。
test('shared infrastructure builder fails closed on unresolvable wall points', () => {
  const built = buildInfrastructure({
    electrical: [
      { id: 'dangling', room: 'room', type: 'socket', x: 1, z: 2, height: 0.4, wall: 'missing' },
      { id: 'no-along', room: 'room', type: 'socket', x: 2, z: 1, height: 0.4, wall: 'wall', wallSide: 'west' },
      { id: 'beyond', room: 'room', type: 'socket', x: 2, z: 1, along: 9, height: 0.4, wall: 'wall', wallSide: 'west' },
    ],
    plumbing: [],
    pointWalls: new Map<string, PointWall>([['wall', { segments: [{ x1: 2, z1: -1, x2: 2, z2: 3 }], line_datum: 'centerline', thickness: 0.12 }]]),
  });
  assert.equal(built.electrical.length, 0);
  assert.equal(built.placementDiagnostics.length, 3);
  // 缺 along 先于宿主墙查找报出（along 是唯一定位来源，缺它连墙都不用查）
  assert.match(built.placementDiagnostics[0], /dangling.*wall \+ along 齐备/);
  assert.match(built.placementDiagnostics[1], /no-along.*wall \+ along 齐备/);
  assert.match(built.placementDiagnostics[2], /beyond.*越出墙段/);
  // 宿主墙断引用单独一条：有 along 但墙不在索引里
  const dangling = buildInfrastructure({
    electrical: [{ id: 'dangling-wall', room: 'room', type: 'socket', x: 1, z: 2, along: 1, height: 0.4, wall: 'missing', wallSide: 'west' }],
    plumbing: [],
    pointWalls: new Map<string, PointWall>([['wall', { segments: [{ x1: 2, z1: -1, x2: 2, z2: 3 }], line_datum: 'centerline', thickness: 0.12 }]]),
  });
  assert.equal(dangling.electrical.length, 0);
  assert.match(dangling.placementDiagnostics[0], /dangling-wall.*宿主墙 "missing" 不在墙段索引里/);
});

test('shared plumbing shower uses the declared height as the finished-floor-to-head anchor', () => {
  const [fixture] = buildInfrastructure({
    electrical: [],
    plumbing: [{ id: 'shower', room: 'bath', type: 'shower', x: 1, z: 2, height: 1.0 }],
  }).plumbing;
  fixture.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(fixture);
  assert.ok(Math.abs(bbox.min.y) < 1e-9);
  assert.ok(Math.abs(bbox.max.y - 1.0) < 0.02);
  assert.equal(fixture.userData.placementHeight, 1.0);
  assert.equal(fixture.userData.heightMeaning, 'finished_floor_to_shower_head');
});

// PR #260 第二轮修复（Codex blocking）：混水阀冷水接口是暗藏管口、不是花洒——
// type: shower_inlet 不进 FIXTURE_TYPES，不生成花洒模型，也不产生定位诊断。
// 若日后有人把它加回 fixture 表，本测试即红（两卫会各多出一套花洒）。
test('shared plumbing shower_inlet builds no shower fixture', () => {
  const built = buildInfrastructure({
    electrical: [],
    plumbing: [
      { id: 'shower', room: 'bath', type: 'shower', x: 1, z: 2, height: 1.0 },
      { id: 'shower_cold_inlet', room: 'bath', type: 'shower_inlet', x: 0.85, z: 2, height: 1.0 },
    ],
  });
  assert.equal(built.plumbing.length, 1);
  assert.equal(built.plumbing[0].userData.objectId, 'plumbing:shower');
  assert.deepEqual(built.placementDiagnostics, []);
});

// issue #98 二阶段 S1（Codex 一审 blocking）：anchor / mount 点位须有家具宿主索引才能
// 建场——SceneBuilder 与 HouseScene.placeInfrastructureFixtures 此前只传 pointWalls，
// 合法 anchor 声明会让整个 buildScene 抛错。接线补齐后 anchor 插座落到宿主中心 + offset。
test('shared infrastructure builder places anchor and mount points once mountHosts are wired', () => {
  const mountHosts = new Map([
    ['test.sofa', { id: 'test.sofa', x: 11.0, z: 7.7, rotation: 0, width: 2.2, depth: 1.0 }],
    ['test.vanity', { id: 'test.vanity', x: 5, z: 5, rotation: 0, width: 0.9, depth: 0.5 }],
  ]);
  const built = buildInfrastructure({
    electrical: [
      { id: 'sock-sofa', room: 'room', type: 'socket', height: 0.4, anchor: { source: 'furniture', id: 'test.sofa', offset: { x: 0.5, z: 0 } } },
      { id: 'sock-vanity', room: 'room', type: 'socket', height: 0.4, mount: { furniture_id: 'test.vanity', face: 'north', along: 0.25, surface_gap: 0.003 } },
    ],
    plumbing: [],
    pointWalls: new Map(),
    mountHosts,
  });
  assert.deepEqual(built.placementDiagnostics, []);
  assert.equal(built.electrical.length, 2);
  // anchor 点位：宿主中心 (11.0, 7.7) + offset (0.5, 0)，绝对落位不读声明 x/z。
  assert.deepEqual(built.electrical[0].position.toArray(), [11.5, 0.4, 7.7]);
  // mount 点位同链路可用（北脸 along 0.25，自 minX=4.55 向东 → x=4.8）。
  assert.ok(Math.abs(built.electrical[1].position.x - 4.8) < 1e-9);
  // mount 模型中心 = 解算位置 + 法线 ×（surface_gap + 半件厚）：北脸 datum z=4.75，
  // 0.003 + 0.01 = 0.013，法线向北 → z=4.737。旧 0.075 墙口径会落在 4.675
  //（Codex 三审 blocking），本断言钉住 z，防 x 单维断言漏检。
  assert.ok(Math.abs(built.electrical[1].position.z - 4.737) < 1e-9,
    `mount socket z = ${built.electrical[1].position.z}，应为 4.737`);
});

test('shared infrastructure builder fails closed when anchor points have no mountHosts', () => {
  // 缺索引是调用方接线缺陷（与 mount 同一口径）：当场抛，不许带着空索引继续解算。
  assert.throws(
    () => buildInfrastructure({
      electrical: [
        { id: 'sock-sofa', room: 'room', type: 'socket', height: 0.4, anchor: { source: 'furniture', id: 'test.sofa', offset: { x: 0.5, z: 0 } } },
      ],
      plumbing: [],
      pointWalls: new Map(),
    }),
    /anchor 定位要求调用方提供家具宿主索引/,
  );
});

test('water_supply builds a hidden neutral valve-anchor marker instead of a physical meter box', () => {
  const built = buildInfrastructure({
    electrical: [],
    plumbing: [{
      id: 'water_entry',
      room: 'kitchen',
      type: 'water_supply',
      absolute: true,
      x: 7.65,
      z: 0.45,
      height: 0.18,
      status: 'inferred',
      construction_status: 'pending',
      not_for_construction: true,
    }],
  });

  assert.deepEqual(built.placementDiagnostics, []);
  assert.equal(built.plumbing.length, 1);
  const marker = built.plumbing[0];
  assert.deepEqual(marker.position.toArray(), [7.65, 0.18, 0.45]);
  assert.equal(marker.visible, false);
  assert.equal(marker.userData.fixtureType, 'water_supply');
  assert.equal(marker.userData.label, '入户阀件锚点');
  assert.equal(marker.userData.inspectionLayer, 'water-entry');
  assert.equal(marker.userData.inspectionVisibleOnly, true);
  assert.deepEqual(marker.userData.dimensions, { width: 0.40, height: 0.50, depth: 0.18 });
  assert.equal(marker.children.length, 1, '不得再画水表箱门、表体等确定性设备零件');

  const wire = marker.children[0] as THREE.Mesh;
  const material = wire.material as THREE.MeshStandardMaterial;
  assert.equal(wire.userData.part, 'water-entry-valve-anchor');
  assert.equal(wire.visible, false);
  assert.equal(wire.userData.inspectionLayer, 'water-entry');
  assert.equal(wire.userData.inspectionVisibleOnly, true);
  assert.equal(material.wireframe, true);
  assert.equal(material.color.getHexString(), '8a9298');
  const size = new THREE.Box3().setFromObject(wire).getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 0.40) < 1e-7);
  assert.ok(Math.abs(size.y - 0.50) < 1e-7);
  assert.ok(Math.abs(size.z - 0.18) < 1e-7);
});

test('pump_reserve builds a hidden neutral wireframe envelope anchored to its cabinet', () => {
  const mountHosts = new Map([
    ['kitchen.cabinet_run_north_west', { id: 'kitchen.cabinet_run_north_west', x: 8.0605, z: -0.865, rotation: 0, width: 1.28, depth: 0.60 }],
  ]);
  const built = buildInfrastructure({
    electrical: [],
    plumbing: [{
      id: 'pump_booster_reserve',
      room: 'kitchen',
      type: 'pump_reserve',
      height: 0.18,
      anchor: { source: 'furniture', id: 'kitchen.cabinet_run_north_west', offset: { x: 0.2395, z: 0 } },
    }],
    mountHosts,
  });

  assert.deepEqual(built.placementDiagnostics, []);
  assert.equal(built.plumbing.length, 1);
  const marker = built.plumbing[0];
  assert.ok(Math.abs(marker.position.x - 8.30) < 1e-9);
  assert.ok(Math.abs(marker.position.y - 0.18) < 1e-9);
  assert.ok(Math.abs(marker.position.z + 0.865) < 1e-9);
  assert.equal(marker.visible, false);
  assert.equal(marker.userData.fixtureType, 'pump_reserve');
  assert.equal(marker.userData.reserve_only, true);
  assert.equal(marker.userData.inspectionLayer, 'pump-reserve');
  assert.equal(marker.userData.inspectionVisibleOnly, true);
  assert.deepEqual(marker.userData.dimensions, { width: 0.30, height: 0.20, depth: 0.25 });

  const wire = marker.children[0] as THREE.Mesh;
  const material = wire.material as THREE.MeshStandardMaterial;
  assert.equal(wire.visible, false);
  assert.equal(wire.userData.inspectionLayer, 'pump-reserve');
  assert.equal(wire.userData.inspectionVisibleOnly, true);
  assert.equal(material.wireframe, true);
  assert.equal(material.color.getHexString(), '8a9298');
  const box = new THREE.Box3().setFromObject(wire);
  const size = box.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 0.30) < 1e-7);
  assert.ok(Math.abs(size.y - 0.20) < 1e-7);
  assert.ok(Math.abs(size.z - 0.25) < 1e-7);
});


test('socket count expands into side-by-side 86mm panels around the group centre', () => {
  const [fixture] = buildInfrastructure({
    electrical: [{ id: 'sock-group', room: 'room', type: 'socket', along: 2, height: 1.15, count: 3, wall: 'wall', wallSide: 'west' }],
    plumbing: [],
    pointWalls: new Map<string, PointWall>([['wall', { segments: [{ x1: 2, z1: -1, x2: 2, z2: 3 }], line_datum: 'centerline', thickness: 0.12 }]]),
  }).electrical;
  assert.equal(fixture.userData.panelCount, 3);
  assert.deepEqual(fixture.children.map((child) => child.name), [
    'electrical:sock-group:socket-panel-1',
    'electrical:sock-group:socket-panel-2',
    'electrical:sock-group:socket-panel-3',
  ]);
  fixture.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(fixture).getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.z - 0.258) < 0.002, `3-panel span ${size.z}`);
  assert.ok(Math.abs(fixture.position.z - 1) < 1e-9, 'along remains the group centre');
});

test('switch count remains keys on one panel, not extra panels', () => {
  const [fixture] = buildInfrastructure({
    electrical: [{ id: 'switch-group', room: 'room', type: 'switch', along: 2, height: 1.3, count: 3, wall: 'wall', wallSide: 'west' }],
    plumbing: [],
    pointWalls: new Map<string, PointWall>([['wall', { segments: [{ x1: 2, z1: -1, x2: 2, z2: 3 }], line_datum: 'centerline', thickness: 0.12 }]]),
  }).electrical;
  assert.equal(fixture.userData.panelCount, 1);
  assert.ok(!fixture.children.some((child) => child.name.includes('socket-panel')));
});
