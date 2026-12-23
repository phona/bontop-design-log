import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildFurnishingModel } from '../../shared/render/FixtureFactory.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { FurnishingItem, FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

// 2026-12-23 业主裁定：餐厨四联动口袋门彻底下线、全开放。
// 本文件由原口袋门/南挡板断言改写为下线断言：无 pocket_door_run 实例、无南挡板、
// 洞口为开放垭口、洞口西端拉平矮柜 kitchen.south_low_cabinet 就位。
const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings: FurnishingsYaml }>('config/house.yaml');
const items = Object.values(house.furnishings).flat();
const overlays = parseOverlayFiles();

const wallSegments = wallSegmentsFromElements(layout.walls);
const { placements, diagnostics } = resolveFurniturePlacements(
  items,
  wallSegments,
  { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
);

function runtimeBox(id: string): THREE.Box3 {
  const item = items.find((candidate) => candidate.id === id);
  const placement = placements.get(id);
  assert.ok(item, `${id} 必须可定位`);
  assert.ok(placement, `${id} 必须可定位`);
  const model = buildFurnishingModel(item as FurnishingItem);
  assert.ok(model, `${id} 必须可建模`);
  model.position.set(placement.x, 0, placement.z);
  model.rotation.y = THREE.MathUtils.degToRad(item.rotation ?? 0);
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model);
}

test('口袋门与南挡板实例已删除', () => {
  assert.ok(!overlays.elements.some((item) => item.id === 'kitchen_dining_sliding_door'));
  assert.ok(!overlays.elements.some((item) => item.id === 'kitchen_pocket_door_south_baffle'));
  assert.ok(!overlays.elements.some((item) => item.type === 'pocket_door_run'));
  assert.ok(!items.some((item) => item.id === 'kitchen.pocket_door_appliance_cabinet'));
});

test('洞口改开放垭口 cased_opening，尺寸不变', () => {
  const wall = layout.walls.find((w) => w.id === 'w_kit_south');
  assert.ok(wall);
  const opening = (wall.openings ?? []).find((o) => o.id === 'kitchen_dining_sliding_door');
  assert.ok(opening, '洞口声明保留');
  assert.equal(opening.type, 'cased_opening');
  assert.ok(Math.abs(opening.width - 2.785) < 0.001);
  assert.ok(Math.abs(opening.height - 2.555) < 0.001);
});

test('西端拉平矮柜就位：高860深350、正面齐南墙北面、与西墙矮柜拉平', () => {
  assert.deepEqual(diagnostics.filter((item) => item.id === 'kitchen.south_low_cabinet'), []);
  const south = runtimeBox('kitchen.south_low_cabinet');
  const west = runtimeBox('kitchen.west_low_cabinet');
  assert.ok(Math.abs(south.max.y - 0.86) < 0.01, `south top ${south.max.y}`);
  assert.ok(Math.abs(south.max.y - west.max.y) < 0.01);
  assert.ok(Math.abs((south.max.x - south.min.x) - 0.636) < 0.03, `width ${south.max.x - south.min.x}`);
  assert.ok(Math.abs((south.max.z - south.min.z) - 0.35) < 0.03, `depth ${south.max.z - south.min.z}`);
  assert.ok(Math.abs(south.max.z - 1.345) < 0.03, `south face ${south.max.z}`);
  assert.ok(Math.abs(south.min.x - 7.5005) < 0.03, `west edge ${south.min.x}`);
  assert.ok(Math.abs((10.2855 - south.max.x) - 2.14) < 0.05, `clear ${10.2855 - south.max.x}`);
});

test('场景无口袋门组、无南挡板 mesh', () => {
  const result = buildScene({ rooms: layout.rooms, walls: layout.walls, elements: mergeSceneElements(layout.walls, undefined), furnishings: {} });
  assert.ok(!result.index.pocketDoorGroups.has('kitchen_dining_sliding_door'));
  assert.ok(!result.index.wallMeshes.some((mesh) => String(mesh.userData.objectId).startsWith('kitchen_pocket_door_south_baffle')));
});
