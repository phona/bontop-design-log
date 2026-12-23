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
// 洞口为开放垭口；2026-12-23 业主定乙版：西南角为带台面下柜 kitchen.sw_base_cabinet + 上方浅柜 kitchen.sw_upper_cabinet（原两段矮柜删除）。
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

test('西南角带台面下柜 + 上方浅柜就位（乙版）：高860、前脸与冰箱齐平、以冰箱为锚、两段旧矮柜删除', () => {
  assert.ok(!items.some((item) => item.id === 'kitchen.south_low_cabinet'));
  assert.ok(!items.some((item) => item.id === 'kitchen.west_low_cabinet'));
  assert.deepEqual(diagnostics.filter((item) => item.id === 'kitchen.sw_base_cabinet'), []);
  const base = runtimeBox('kitchen.sw_base_cabinet');
  const fridge = runtimeBox('ld.fridge');
  assert.ok(Math.abs(base.max.y - 0.86) < 0.01, `base top ${base.max.y}`);
  assert.ok(Math.abs((base.max.x - base.min.x) - 0.64) < 0.03, `depth ${base.max.x - base.min.x}`);
  assert.ok(Math.abs((base.max.z - base.min.z) - 0.9775) < 0.03, `length ${base.max.z - base.min.z}`);
  assert.ok(Math.abs(base.max.x - fridge.max.x) < 0.01, `front flush: ${base.max.x} vs fridge ${fridge.max.x}`);
  assert.ok(base.max.z < fridge.min.z && fridge.min.z - base.max.z < 0.05, `gap to fridge ${fridge.min.z - base.max.z}`);
  assert.ok(Math.abs(base.min.z - 0.72) < 0.03, `north edge ${base.min.z}`);
  // 台面以上 1.50 以下无封闭柜体：电控 h1.30 露着。
  assert.ok(base.max.y < 1.30, 'base cabinet must stay below the kitchen switch');
  // 乙版（业主同日改选）：上方 1.50–2.20 浅柜，底高于电控 h1.30，不通顶。
  const upper = runtimeBox('kitchen.sw_upper_cabinet');
  assert.ok(Math.abs(upper.min.y) < 0.01, `upper local bottom ${upper.min.y}`);
  assert.ok(Math.abs((upper.max.y - upper.min.y) - 0.70) < 0.01, `upper height ${upper.max.y - upper.min.y}`);
  const upperItem = items.find((candidate) => candidate.id === 'kitchen.sw_upper_cabinet');
  assert.deepEqual(upperItem?.support, { kind: 'wall', bottom: 1.50 }, 'upper cabinet hangs at 1.50');
  assert.ok(Math.abs((upper.max.x - upper.min.x) - 0.35) < 0.02, `upper depth ${upper.max.x - upper.min.x}`);
  assert.ok(upper.max.x < base.max.x - 0.25, 'upper cabinet must be recessed behind the base front');
  assert.ok(Math.abs((10.2855 - base.max.x) - 2.14) < 0.05, `clear ${10.2855 - base.max.x}`);
});

test('场景无口袋门组、无南挡板 mesh', () => {
  const result = buildScene({ rooms: layout.rooms, walls: layout.walls, elements: mergeSceneElements(layout.walls, undefined), furnishings: {} });
  assert.ok(!result.index.pocketDoorGroups.has('kitchen_dining_sliding_door'));
  assert.ok(!result.index.wallMeshes.some((mesh) => String(mesh.userData.objectId).startsWith('kitchen_pocket_door_south_baffle')));
});
