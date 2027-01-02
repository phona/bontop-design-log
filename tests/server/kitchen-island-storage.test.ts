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
const islandIds = ['ld.island_cabinet_w', 'ld.island_cabinet_e', 'ld.island', 'ld.island_east_top', 'ld.island_countertop_north_east', 'ld.island_stool_w', 'ld.island_stool_e'];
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

test('导台C：主柜1062x665北面齐包管北面东端贴东柜600线，东段三抽独立保留原位', () => {
  const west = runtimeBox('ld.island_cabinet_w');
  const east = runtimeBox('ld.island_cabinet_e');
  const top = runtimeBox('ld.island');
  assert.ok(Math.abs(west.min.x - 9.2035) < 1e-6);
  assert.ok(Math.abs(west.max.x - 10.2655) < 1e-6, '主柜东端贴东柜600线x10.2655');
  assert.ok(Math.abs(west.min.z - 0.855) < 1e-6, '主柜北面齐包管北面z0.855');
  assert.ok(Math.abs(west.max.z - 1.52) < 1e-6);
  assert.ok(Math.abs(east.min.x - 10.463) < 1e-6);
  assert.ok(Math.abs(east.max.x - 10.863) < 1e-6);
  assert.ok(Math.abs(east.min.z - 1.55) < 1e-6);
  for (const cabinet of [west, east]) {
    assert.ok(Math.abs(cabinet.min.y) < 1e-6);
    assert.ok(Math.abs(cabinet.max.y - 0.85) < 1e-6);
  }
  assert.ok(Math.abs(top.min.x - 9.2035) < 1e-6);
  assert.ok(Math.abs(top.max.x - 10.2655) < 1e-6);
  assert.ok(Math.abs(top.min.z - 0.855) < 1e-6);
  assert.ok(Math.abs(top.max.z - 1.52) < 1e-6);
  assert.ok(Math.abs(top.min.y - 0.85) < 1e-6);
  assert.ok(Math.abs(top.max.y - 0.90) < 1e-6);
  const eastTop = runtimeBox('ld.island_east_top');
  assert.ok(Math.abs(eastTop.max.y - 0.90) < 1e-6, '东段自带台面顶高0.90通高');
  const northEast = runtimeBox('ld.island_countertop_north_east');
  assert.ok(Math.abs(northEast.max.x - 10.3705) < 1e-6, '台面东凸105贴包管西脸');
  assert.ok(Math.abs(northEast.min.z - 0.855) < 1e-6);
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

test('东端为南向三抽，主柜与东柜均无柜前脚踏', () => {
  const eastParts = partNames('ld.island_cabinet_e');
  assert.ok(eastParts.includes('carcass'));
  for (let row = 1; row <= 3; row++) assert.ok(eastParts.includes(`drawer-front-${row}`));
  for (const id of ['ld.island_cabinet_w', 'ld.island_cabinet_e']) {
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
    new THREE.Vector3(10.863, 0.90, 2.515),
  );
  for (const stool of [west, east]) assert.equal(stool.intersectsBox(drawerAccessZone), false, '吧凳不得进入东端三抽 500mm 开启包络');
  for (const stool of [west, east]) {
    for (const chairId of ['ld.dining_chair_n1', 'ld.dining_chair_n2']) {
      assert.equal(stool.intersectsBox(runtimeBox(chairId)), false, `${chairId} 不得与吧凳重叠`);
    }
  }
});

test('导台主柜、东柜、台面与两凳进入 DXF 家具层', () => {
  const dxf = buildProjectDxf({
    house: {
      furnishings: { living_dining: items.filter((item) => islandIds.includes(item.id ?? '')) as FurnishingItem[] },
      sceneElements: [],
      anchorWalls: layout.walls,
    },
  });
  assert.deepEqual(dxf.errors, []);
  for (const type of ['cabinet_base', 'kitchen_countertop_bridge', 'stool_round']) assert.ok(dxf.dxf.includes(type), `${type} 必须进入 DXF`);
  assert.ok((dxf.dxf.match(/cabinet_base/g) ?? []).length >= 2, '主柜与东柜必须全部进入 DXF');
});
