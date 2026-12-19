import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildFurnishingModel, getRecipeTypes } from '../../shared/render/FixtureFactory.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildProjectDxf, DXF_LAYERS } from '../../shared/dxf/project-dxf.js';
import { FURNITURE_DIMS, type FurnishingItem, type FurnishingsYaml, type SceneElement, type VertexLayoutYaml } from '../../shared/types.js';

const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings: FurnishingsYaml }>('config/house.yaml');
const items = Object.values(house.furnishings).flat();
const overlays = parseOverlayFiles();
const cabinet = items.find((item) => item.id === 'kitchen.west_low_cabinet');
const pocketDoor = overlays.elements.find((item) => item.id === 'kitchen_dining_sliding_door');
const southBaffleElement = overlays.elements.find((item) => item.id === 'kitchen_pocket_door_south_baffle');
assert.ok(cabinet, '西墙矮柜必须存在');
assert.ok(pocketDoor, '厨房口袋门必须存在');
assert.ok(southBaffleElement, '厨房口袋门南挡板必须存在');
const southBaffle = southBaffleElement as SceneElement;

const wallSegments = wallSegmentsFromElements(layout.walls);
const { placements, diagnostics } = resolveFurniturePlacements(
  items,
  wallSegments,
  { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
);
assert.deepEqual(diagnostics.filter((item) => item.id === 'kitchen.west_low_cabinet'), []);

function runtimeModel(id: string): THREE.Group {
  const item = items.find((candidate) => candidate.id === id);
  const placement = placements.get(id);
  assert.ok(item, `${id} 必须可定位`);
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

test('口袋门外侧仅留南挡板（独立 wall_run 声明对象）：无口袋柜/隔板/旧固定挡板对象', () => {
  // 2026-12-15 业主裁定：南挡板进施工图与造价，声明为 openings.yaml 的独立 wall_run 对象
  // kitchen_pocket_door_south_baffle（厚 18mm、高 2.5m、木饰面 #b79e7c）；旧 id 仍不存在。
  assert.ok(!overlays.elements.some((item) => item.id === 'pocket_cabinet_kitchen' || item.id === 'pocket_screen_kitchen' || item.id === 'pocket_door_concealment_kitchen'));
  assert.ok(!items.some((item) => item.id === 'kitchen.pocket_door_appliance_cabinet'));
  assert.deepEqual(FURNITURE_DIMS.pocket_door_appliance_cabinet, { width: 0.60, depth: 0.35 });
  assert.equal(southBaffleElement.type, 'wall_run');
  if (southBaffleElement.type !== 'wall_run') assert.fail('南挡板必须是 wall_run');
  assert.deepEqual(southBaffleElement.points, [{ x: 7.4805, z: 1.6 }, { x: 8.11675, z: 1.6 }]);
  assert.equal(southBaffleElement.height, 2.5);
  assert.equal(southBaffleElement.thickness, 0.018);
  assert.equal(southBaffleElement.line_datum, 'centerline');
  assert.equal(southBaffleElement.color, '#b79e7c');
  assert.equal(southBaffleElement.roughness, 0.6);
});

test('多扇口袋门顶轨藏入吊顶，不渲染洞口上框与黑色轨道', () => {
  const result = buildScene({
    rooms: layout.rooms,
    walls: layout.walls,
    elements: [...mergeSceneElements(layout.walls, undefined), pocketDoor as SceneElement],
    furnishings: {},
  });
  assert.ok(!result.index.doorMeshes.some((mesh) => mesh.userData.objectId === 'kitchen_dining_sliding_door:frame:top'));
  assert.ok(!result.exportRoot.getObjectByName('w_kit_south:kitchen_dining_sliding_door:lintel'));
  const pocket = result.index.pocketDoorGroups.get('kitchen_dining_sliding_door');
  assert.ok(pocket);
  assert.ok(!pocket.children.some((child) => child.name === 'pocket_door:kitchen_dining_sliding_door:rail'));
  for (const panel of pocket.children.filter((child) => child.name.includes(':panel:'))) {
    assert.ok(!panel.children.some((child) => /:bar:\d+:1$/.test(child.name)), 'concealed track must also hide the leaf top bar');
  }
});

test('阳台门上框与过梁藏入吊顶，两侧门框保留', () => {
  const result = buildScene({
    rooms: layout.rooms,
    walls: layout.walls,
    elements: mergeSceneElements(layout.walls, undefined),
    furnishings: {},
  });
  assert.ok(!result.index.doorMeshes.some(
    (mesh) => mesh.userData.objectId === 'd_kit_balc:frame:top',
  ));
  assert.ok(!result.exportRoot.getObjectByName('w_kit_balc_door:d_kit_balc:lintel'));
  for (const side of ['left', 'right']) {
    assert.ok(result.index.doorMeshes.some(
      (mesh) => mesh.userData.objectId === `w_kit_balc_door:d_kit_balc:frame:${side}`,
    ), `${side} jamb must remain and bridge to the source wall`);
  }
});

test('西墙矮柜贴西墙南段、面朝东，总外廓 0.60×0.35×0.86m', () => {
  assert.equal(cabinet.type, 'kitchen_cabinet_run');
  assert.equal(cabinet.wall, 'w_vrv_east');
  assert.equal(cabinet.wall_side, 'east');
  assert.equal(cabinet.along, 0.345);
  assert.equal(cabinet.wall_clearance, 0.02);
  assert.equal(cabinet.rotation, 270);
  assert.equal(cabinet.length, 0.56);
  assert.equal(cabinet.depth, 0.31);
  assert.equal(cabinet.cabinetHeight, 0.83);
  assert.equal(cabinet.countertopThickness, 0.03);
  const box = runtimeBox('kitchen.west_low_cabinet');
  assert.ok(Math.abs(box.min.x - 7.508) < 1e-6);
  assert.ok(Math.abs(box.max.x - 7.858) < 1e-6);
  assert.ok(Math.abs(box.min.z - 0.72) < 1e-6);
  assert.ok(Math.abs(box.max.z - 1.32) < 1e-6);
  assert.ok(Math.abs(box.min.y) < 1e-9);
  assert.ok(Math.abs(box.max.y - 0.86) < 1e-6);

  const model = runtimeModel('kitchen.west_low_cabinet');
  assert.ok(model.children.some((child) => child.userData.part === 'countertop'));
  assert.ok(!model.children.some((child) => child.userData.part === 'top-filler'));
});

test('口袋门开态栈体直接外露且不与电器柜相交', () => {
  const result = buildScene({
    rooms: layout.rooms,
    walls: layout.walls,
    elements: [pocketDoor as SceneElement, southBaffle],
    furnishings: { kitchen: [cabinet as FurnishingItem] },
  });
  const pocket = result.index.pocketDoorGroups.get('kitchen_dining_sliding_door');
  assert.ok(pocket);
  const panels = pocket.children.filter((child) => child.name.includes(':panel:'));
  assert.equal(panels.length, 4);
  const stack = new THREE.Box3();
  for (const panel of panels) stack.union(new THREE.Box3().setFromObject(panel));
  assert.ok(Math.abs(stack.min.x - 7.4805) < 1e-6);
  assert.ok(Math.abs(stack.max.x - 8.11675) < 1e-6);
  assert.ok(Math.abs(stack.min.z - 1.3775) < 1e-6);
  assert.ok(Math.abs(stack.max.z - 1.5675) < 1e-6);
  assert.equal(stack.intersectsBox(runtimeBox('kitchen.west_low_cabinet')), false);
  // 2026-12-15：南挡板为独立 wall_run 对象（18mm 木饰面 #b79e7c、roughness 0.6、高 2.5m，
  // 沿位与叠收区同宽、法向在叠收区南面 +23.5mm 间隙）；开/关态都在，不挡门扇；口袋门组不再派生挡板。
  assert.ok(!pocket.children.some((child) => child.name.includes(':baffle-south')));
  const baffle = result.index.wallMeshes.find((mesh) => mesh.userData.objectId === 'kitchen_pocket_door_south_baffle:0');
  assert.ok(baffle, '南挡板必须作为 wall_run 网格渲染');
  const baffleBox = new THREE.Box3().setFromObject(baffle);
  assert.ok(Math.abs(baffleBox.min.x - 7.4805) < 1e-6);
  assert.ok(Math.abs(baffleBox.max.x - 8.11675) < 1e-6);
  assert.ok(Math.abs(baffleBox.min.y - 0) < 1e-6);
  assert.ok(Math.abs(baffleBox.max.y - 2.5) < 1e-6);
  assert.ok(Math.abs(baffleBox.min.z - 1.591) < 1e-6);
  assert.ok(Math.abs(baffleBox.max.z - 1.609) < 1e-6);
  assert.equal(baffleBox.intersectsBox(runtimeBox('kitchen.west_low_cabinet')), false);
  const material = baffle.material as THREE.MeshStandardMaterial;
  assert.equal(material.color.getHexString(), 'b79e7c');
  assert.equal(material.roughness, 0.6);
  assert.ok(!result.index.wallMeshes.some((mesh) => String(mesh.userData.objectId).includes('pocket_door_concealment_kitchen')));
});

test('电器柜与冰箱和北墙台面保持原净距', () => {
  const box = runtimeBox('kitchen.west_low_cabinet');
  const fridgeBox = runtimeBox('ld.fridge');
  assert.ok(Math.abs(fridgeBox.min.z - box.max.z - 0.381) < 1e-6, '柜南缘距冰箱北缘 0.381m');
  const northRun = runtimeModel('kitchen.cabinet_run_north_west');
  const countertopBox = new THREE.Box3();
  for (const child of northRun.children.filter((candidate) => candidate.userData.materialRole === 'countertop')) {
    countertopBox.union(new THREE.Box3().setFromObject(child));
  }
  assert.ok(Math.abs(box.min.z - countertopBox.max.z - 1.165) < 1e-6, '柜北缘距北墙台面南缘 1.165m（2026-12-16 北墙柜排后退南移 0.10m）');
});

test('3D 与 DXF 输出西墙电器柜、口袋门与南挡板', () => {
  const result = buildScene({
    rooms: layout.rooms,
    walls: layout.walls,
    elements: [pocketDoor as SceneElement, southBaffle],
    furnishings: { kitchen: [cabinet as FurnishingItem] },
  });
  const groups = result.index.furnitureMeshes.filter((group) => group.userData.objectId === 'kitchen.west_low_cabinet');
  assert.equal(groups.length, 1);
  assert.ok(result.index.pocketDoorGroups.has('kitchen_dining_sliding_door'));
  assert.ok(result.index.wallMeshes.some((mesh) => mesh.userData.objectId === 'kitchen_pocket_door_south_baffle:0'));

  const dxf = buildProjectDxf({
    house: {
      furnishings: { kitchen: [cabinet as FurnishingItem] },
      sceneElements: [pocketDoor as SceneElement, southBaffle],
      anchorWalls: layout.walls,
    },
  });
  assert.deepEqual(dxf.errors, []);
  assert.ok(dxf.dxf.includes(DXF_LAYERS.FURN[0]));
  assert.ok(dxf.dxf.includes('kitchen_cabinet_run'));
  assert.ok(dxf.dxf.includes('kitchen_dining_sliding_door'));
  assert.ok(dxf.dxf.includes('kitchen_pocket_door_south_baffle H2.50'));
  assert.equal(dxf.stats[DXF_LAYERS.WALL[0]], 5);
  assert.ok(!dxf.dxf.includes('pocket_door_concealment_kitchen'));
});

test('COST-150-13 归属西墙矮柜，PKG-090 含南挡板且不含旧挡板', () => {
  const control = load<{ work_packages: Array<{ id: string; targets: string[]; budget?: { components?: Array<{ id: string; targets?: string[]; planned_cny?: number | null }> } }> }>('schedule/phase-1/control.yaml');
  const pkg150 = control.work_packages.find((item) => item.id === 'PKG-150');
  const pkg090 = control.work_packages.find((item) => item.id === 'PKG-090');
  const pkg020 = control.work_packages.find((item) => item.id === 'PKG-020');
  assert.ok(pkg150 && pkg090 && pkg020);
  assert.ok(pkg150.targets.includes('kitchen.west_low_cabinet'));
  assert.ok(!pkg150.targets.includes('pocket_door_concealment_kitchen'));
  assert.ok(!pkg090.targets.includes('pocket_door_concealment_kitchen'));
  assert.ok(pkg090.targets.includes('kitchen_pocket_door_south_baffle'));
  assert.equal(pkg090.targets.length, 14);
  assert.ok(!pkg020.targets.includes('kitchen_pocket_door_south_baffle'));
  assert.equal(pkg020.targets.length, 61); // 2026-12-19 DXF 复核补书房西墙柱 w_mb_east_pier 入包，60→61 // 2026-12-16 零承重墙开孔删 pen_* 两对象 62→60
  const component = pkg150.budget?.components?.find((item) => item.id === 'COST-150-13');
  assert.ok(component);
  assert.deepEqual(component.targets, ['kitchen.west_low_cabinet']);
  assert.equal(component.planned_cny, null);
});

test('缺南挡板 wall_run 声明时不渲染（缺对象即无此板，不抛错）', () => {
  const result = buildScene({
    rooms: layout.rooms,
    walls: layout.walls,
    elements: [pocketDoor as SceneElement],
    furnishings: { kitchen: [cabinet as FurnishingItem] },
  });
  const pocket = result.index.pocketDoorGroups.get('kitchen_dining_sliding_door');
  assert.ok(pocket);
  assert.ok(!pocket.children.some((child) => child.name.includes(':baffle-south')));
  assert.ok(!result.index.wallMeshes.some((mesh) => String(mesh.userData.objectId).startsWith('kitchen_pocket_door_south_baffle')));
  const dxf = buildProjectDxf({
    house: {
      furnishings: { kitchen: [cabinet as FurnishingItem] },
      sceneElements: [pocketDoor as SceneElement],
      anchorWalls: layout.walls,
    },
  });
  assert.deepEqual(dxf.errors, []);
  assert.ok(!dxf.dxf.includes('kitchen_pocket_door_south_baffle'));
});

test('北平台浅柜已彻底退役，w_vrv_east 恢复实体并承接厨房贴砖/阳台涂漆', () => {
  assert.ok(!items.some((item) => item.id === 'north_platform.shallow_cabinet' || item.type === 'north_platform_shallow_sliding_cabinet'));
  assert.equal(FURNITURE_DIMS.north_platform_shallow_sliding_cabinet, undefined);
  assert.ok(!getRecipeTypes().includes('north_platform_shallow_sliding_cabinet'));
  const wall = layout.walls.find((item) => item.id === 'w_vrv_east');
  assert.ok(wall);
  assert.equal(wall.demolish, undefined);
  assert.ok(wall.finish?.tile_bands?.some((band) => band.room === 'kitchen'));
  assert.ok(wall.finish?.paint_bands?.some((band) => band.room === 'balcony'));
});
