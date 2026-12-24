import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildFurnishingModel } from '../../shared/render/FixtureFactory.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import type { FurnishingItem, FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings: FurnishingsYaml }>('config/house.yaml');
const items = Object.values(house.furnishings).flat();
const { placements, diagnostics } = resolveFurniturePlacements(
  items,
  wallSegmentsFromElements(layout.walls),
  { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
);
const islandIds = ['ld.island_cabinet_w', 'ld.island_cabinet_w_filler', 'ld.island_cabinet_e', 'ld.island', 'ld.island_stool_w', 'ld.island_stool_e'];
assert.deepEqual(diagnostics.filter((item) => islandIds.includes(item.id)), []);

function runtimeModel(id: string): THREE.Group {
  const item = items.find((candidate) => candidate.id === id);
  const placement = placements.get(id);
  assert.ok(item, `${id} 必须存在`);
  assert.ok(placement, `${id} 必须可定位`);
  const model = buildFurnishingModel(item as FurnishingItem);
  assert.ok(model, `${id} 必须可建模`);
  model.position.set(placement.x, 0, placement.z);
  model.rotation.y = THREE.MathUtils.degToRad(item.rotation ?? 0);
  model.updateMatrixWorld(true);
  return model;
}

function runtimeBox(id: string): THREE.Box3 {
  return new THREE.Box3().setFromObject(runtimeModel(id));
}

function partNames(id: string): string[] {
  const names: string[] = [];
  runtimeModel(id).traverse((object) => {
    if (typeof object.userData.part === 'string') names.push(object.userData.part);
  });
  return names;
}

test('导台由 1.06m 开放格柜、0.18m 填板和 0.40m 三抽柜组成，南侧形成 200mm 坐人外伸', () => {
  const west = runtimeBox('ld.island_cabinet_w');
  const filler = runtimeBox('ld.island_cabinet_w_filler');
  const east = runtimeBox('ld.island_cabinet_e');
  const top = runtimeBox('ld.island');
  assert.ok(Math.abs(west.min.x - 9.223) < 1e-6);
  assert.ok(Math.abs(west.max.x - 10.283) < 1e-6);
  assert.ok(Math.abs(filler.min.x - 10.283) < 1e-6);
  assert.ok(Math.abs(filler.max.x - 10.463) < 1e-6);
  assert.ok(Math.abs(east.min.x - 10.463) < 1e-6);
  assert.ok(Math.abs(east.max.x - 10.863) < 1e-6);
  for (const cabinet of [west, filler, east]) {
    assert.ok(Math.abs(cabinet.min.z - 1.55) < 1e-6, '柜北脸必须贴紧 w_kit_south 南脸 z=1.55（2026-12-24 北移 42.5mm 消缝）');
    assert.ok(cabinet.min.z >= 1.55 - 1e-6 && cabinet.max.z <= 2.015 + 1e-6, '柜体与门板/把手必须落在 465mm 声明包络内');
    assert.ok(Math.abs(cabinet.min.y) < 1e-6);
    assert.ok(Math.abs(cabinet.max.y - 0.86) < 1e-6);
  }
  assert.ok(Math.abs(top.min.x - 9.223) < 1e-6);
  assert.ok(Math.abs(top.max.x - 10.863) < 1e-6);
  assert.ok(Math.abs(top.min.z - 1.55) < 1e-6, '台面北缘必须贴紧 w_kit_south 南脸 z=1.55');
  assert.ok(Math.abs(top.max.z - 2.215) < 1e-6);
  assert.ok(Math.abs(top.min.y - 0.86) < 1e-6);
  assert.ok(Math.abs(top.max.y - 0.91) < 1e-6);
  assert.ok(Math.abs(top.max.z - 2.015 - 0.20) < 1e-6, '台面南缘必须比柜体南前面外伸 200mm');
});

test('西侧开放格完整落在全开放垭口洞口范围内，南侧为固定门板', () => {
  const west = runtimeBox('ld.island_cabinet_w');
  assert.ok(west.max.x <= 10.2855 + 1e-9, '开放格东缘必须在垭口洞口东缘以内');
  const parts = partNames('ld.island_cabinet_w');
  assert.ok(parts.includes('open-back-divider'));
  assert.ok(parts.includes('open-back-shelf-1'));
  assert.ok(parts.includes('open-back-shelf-2'));
  assert.ok(parts.includes('fixed-panel-1'));
  assert.ok(!parts.includes('carcass'), '开放格柜体不能保留整块背板');
});

test('0.18m 填板南北封闭，东端为南向三抽，三段均无柜前脚踏', () => {
  const fillerParts = partNames('ld.island_cabinet_w_filler');
  assert.ok(fillerParts.includes('carcass'));
  assert.ok(fillerParts.includes('fixed-panel-1'));
  const eastParts = partNames('ld.island_cabinet_e');
  assert.ok(eastParts.includes('carcass'));
  for (let row = 1; row <= 3; row++) assert.ok(eastParts.includes(`drawer-front-${row}`));
  for (const id of ['ld.island_cabinet_w', 'ld.island_cabinet_w_filler', 'ld.island_cabinet_e']) {
    assert.ok(!partNames(id).includes('foot-rail'), `${id} 不得安装挡门/挡抽屉的柜前脚踏`);
  }
});

test('双凳位于西侧固定门板前，不进入东端三抽的开启包络', () => {
  const west = runtimeBox('ld.island_stool_w');
  const east = runtimeBox('ld.island_stool_e');
  assert.ok(Math.abs((west.min.x + west.max.x) / 2 - 9.62) < 1e-6);
  assert.ok(Math.abs((east.min.x + east.max.x) / 2 - 10.04) < 1e-6);
  assert.ok(Math.abs(west.max.y - 0.66) < 1e-6);
  assert.ok(Math.abs(east.max.y - 0.66) < 1e-6);
  for (const id of ['ld.island_stool_w', 'ld.island_stool_e']) {
    const parts = partNames(id);
    assert.ok(parts.includes('footrest-ring'), `${id} 应使用闭合管式脚踏环`);
  }
  const drawerAccessZone = new THREE.Box3(
    new THREE.Vector3(10.463, 0, 2.015),
    new THREE.Vector3(10.863, 0.91, 2.515),
  );
  for (const stool of [west, east]) assert.equal(stool.intersectsBox(drawerAccessZone), false, '吧凳不得进入东端三抽 500mm 开启包络');
  for (const stool of [west, east]) {
    for (const chairId of ['ld.dining_chair_n1', 'ld.dining_chair_n2']) {
      assert.equal(stool.intersectsBox(runtimeBox(chairId)), false, `${chairId} 不得与吧凳重叠`);
    }
  }
});

test('导台三柜、台面与两凳进入 DXF 家具层', () => {
  const dxf = buildProjectDxf({
    house: {
      furnishings: { living_dining: items.filter((item) => islandIds.includes(item.id ?? '')) as FurnishingItem[] },
      sceneElements: [],
      anchorWalls: layout.walls,
    },
  });
  assert.deepEqual(dxf.errors, []);
  for (const type of ['cabinet_base', 'kitchen_countertop_bridge', 'stool_round']) assert.ok(dxf.dxf.includes(type), `${type} 必须进入 DXF`);
  assert.ok((dxf.dxf.match(/cabinet_base/g) ?? []).length >= 3, '三段柜体必须全部进入 DXF');
});
