import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { furnitureHostIndex, resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { buildFurnishingModel } from '../../shared/render/FixtureFactory.js';
import { parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { pointMountHostIndexFromResolved, resolvePointHeight, resolvePointPlacementInWalls, pointPlacementIndex, type PointWall } from '../../shared/point-placement.js';
import { parseMepCoordination, resolveMepRoutes } from '../../shared/mep-hvac-coordination-schema.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { loadSceneInputs, buildRuntimeScene, collectPenetrationObjects } from '../../shared/penetration/scene.js';
import type { FurnishingItem } from '../../shared/types.js';
import { loadModelPackageLinks } from '../../server/model-package-links.js';

const catalog = ProjectCatalog.load('.');
const baseItems = Object.values(catalog.getFurnishings()).flat();
const rooms = new Map(catalog.getRooms().map((room) => [room.id, room]));
const wallSegments = wallSegmentsFromElements(catalog.getWalls());

function mutatedItems(mutate: (items: FurnishingItem[]) => void) {
  const items = structuredClone(baseItems);
  mutate(items);
  return items;
}

function boundsOf(item: FurnishingItem, hosts: ReadonlyMap<string, Pick<FurnishingItem, 'support' | 'cabinetHeight'>>): THREE.Box3 {
  const model = buildFurnishingModel(item, hosts);
  assert.ok(model);
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model);
}

test('改烟机高度保持底 1.625，烟机吊柜带按 host_top 跟随且 SceneBuilder 同算法', () => {
  const items = mutatedItems((list) => {
    const hood = list.find((item) => item.id === 'kitchen.range_hood')!;
    hood.cabinetHeight = 0.673;
  });
  const hosts = furnitureHostIndex(items);
  const hood = items.find((item) => item.id === 'kitchen.range_hood')!;
  const band = items.find((item) => item.id === 'kitchen.cabinet_hood_band')!;
  const hoodBox = boundsOf(hood, hosts);
  const bandBox = boundsOf(band, hosts);
  assert.ok(Math.abs(hoodBox.min.y - 1.625) < 1e-6);
  assert.ok(Math.abs(hoodBox.max.y - 2.298) < 1e-6);
  assert.ok(Math.abs(bandBox.min.y - 2.298) < 1e-6);
  assert.ok(Math.abs(bandBox.max.y - 2.475) < 1e-6); // 罩高 0.177（2026-12-27 顶贴 2.465），烟机高 +0.01 底随 host_top 抬至 2.298

  const inputs = loadSceneInputs();
  const sceneHood = inputs.house.furnishings!.kitchen.find((item) => item.id === 'kitchen.range_hood')!;
  sceneHood.cabinetHeight = 0.673;
  const collected = collectPenetrationObjects(buildRuntimeScene(inputs), inputs.structuralPaths);
  const runtimeHood = collected.furniture.find((entry) => entry.id === 'kitchen.range_hood')!;
  const runtimeBand = collected.furniture.find((entry) => entry.id === 'kitchen.cabinet_hood_band')!;
  assert.ok(Math.abs(runtimeHood.box.minY - 1.625) < 1e-6);
  assert.ok(Math.abs(runtimeHood.box.maxY - 2.298) < 1e-6);
  assert.ok(Math.abs(runtimeBand.box.minY - 2.298) < 1e-6);
  assert.ok(Math.abs(runtimeBand.box.maxY - 2.475) < 1e-6);

  const resolved = resolveFurniturePlacements(items, wallSegments, { rooms });
  const mountHosts = pointMountHostIndexFromResolved(resolved.placements);
  const plumbing = parsePlumbingPoints(`- id: duct_kitchen_hood_outlet\n  room: kitchen\n  type: duct\n  anchor: { source: furniture, id: kitchen.range_hood, offset: { x: 0.0475, z: 0 }, height_from: host_top }\n  diameter: 0.18\n`);
  const pointWalls = new Map<string, PointWall>(catalog.getWalls().flatMap((wall) => wall.id === undefined ? [] : [[wall.id, {
    thickness: wall.thickness, line_datum: wall.line_datum,
    segments: wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }],
  }] as [string, PointWall]]));
  const mep = parseMepCoordination(`version: '1'\nstatus: preliminary\nlayers:\n  strong_power: {label: strong, color: '#fff', height: 2.55}\n  weak_power: {label: weak, color: '#fff', height: 2.6}\n  water_supply: {label: water, color: '#fff', height: 0.18}\n  drainage: {label: drain, color: '#fff', height: 0.1}\n  refrigerant: {label: ref, color: '#fff', height: 2.6}\n  condensate: {label: cond, color: '#fff', height: 2.65}\n  supply_air: {label: sa, color: '#fff', height: 2.68}\n  return_air: {label: ra, color: '#fff', height: 2.72}\n  kitchen_exhaust: {label: exhaust, color: '#fff', height: 2.62}\n  gas: {label: gas, color: '#fff', height: 1.1}\n  flue: {label: flue, color: '#fff', height: 1.68}\nroutes:\n  - {id: test, layer: kitchen_exhaust, status: inferred, from: duct_kitchen_hood_outlet, to: {x: 10.7255, z: 0.89, y: 2.62}, via: [{kind: vertical_to, height: to}], to_height: 2.62}\n`);
  const report = resolveMepRoutes(mep, { electrical: [], plumbing, ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls, mountHosts });
  assert.deepEqual(report.routes[0].unresolved, []);
  assert.ok(Math.abs((report.routes[0].points[0].y ?? 0) - 2.298) < 1e-9, '路线起点必须跟随出风口 host_top，不被 from_height 字面量覆盖');
});

test('厨房安装包 scope 包含排烟路线，路线变化会使接口/安装空间记录 stale', () => {
  const link = loadModelPackageLinks().links.find((entry) => entry.id === 'MODEL-PKG-110')!;
  assert.ok(link.scope?.some((entry) => entry.source === 'mep_routes' && entry.select.ids?.includes('duct-hood-to-flue')));
});

test('移动灶台后烟机出风口平面与 host_top 标高跟随，路线起点同步', () => {
  const items = mutatedItems((list) => {
    const stove = list.find((item) => item.id === 'kitchen.gas_stove')!;
    stove.anchor!.offset!.z += 0.1;
  });
  const resolved = resolveFurniturePlacements(items, wallSegments, { rooms });
  assert.deepEqual(resolved.diagnostics, []);
  const mountHosts = pointMountHostIndexFromResolved(resolved.placements);
  const plumbing = parsePlumbingPoints(`- id: duct_kitchen_hood_outlet\n  room: kitchen\n  type: duct\n  anchor: { source: furniture, id: kitchen.range_hood, offset: { x: 0.0475, z: 0 }, height_from: host_top }\n  diameter: 0.18\n`);
  const outlet = plumbing[0];
  const pointWalls = new Map<string, PointWall>(catalog.getWalls().flatMap((wall) => wall.id === undefined ? [] : [[wall.id, {
    thickness: wall.thickness, line_datum: wall.line_datum,
    segments: wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }],
  }] as [string, PointWall]]));
  const placement = resolvePointPlacementInWalls(outlet, pointWalls, mountHosts, pointPlacementIndex(plumbing));
  assert.ok(placement.placement);
  assert.ok(Math.abs(placement.placement.x - 10.7255) < 1e-9);
  assert.ok(Math.abs(placement.placement.z - 0.4475) < 1e-9); // 2026-12-15 灶台柜二次让位后基准 0.3475 + 注入 0.1
  assert.ok(Math.abs(resolvePointHeight(outlet, mountHosts)! - 2.288) < 1e-9);

  const mep = parseMepCoordination(`version: '1'\nstatus: preliminary\nlayers:\n  strong_power: {label: strong, color: '#fff', height: 2.55}\n  weak_power: {label: weak, color: '#fff', height: 2.6}\n  water_supply: {label: water, color: '#fff', height: 0.18}\n  drainage: {label: drain, color: '#fff', height: 0.1}\n  refrigerant: {label: ref, color: '#fff', height: 2.6}\n  condensate: {label: cond, color: '#fff', height: 2.65}\n  supply_air: {label: sa, color: '#fff', height: 2.68}\n  return_air: {label: ra, color: '#fff', height: 2.72}\n  kitchen_exhaust: {label: exhaust, color: '#fff', height: 2.62}\n  gas: {label: gas, color: '#fff', height: 1.1}\n  flue: {label: flue, color: '#fff', height: 1.68}\nroutes:\n  - {id: test, layer: kitchen_exhaust, status: inferred, from: duct_kitchen_hood_outlet, to: {x: 10.7255, z: 0.89, y: 2.62}, via: [{kind: vertical_to, height: to}], from_height: 2.288, to_height: 2.62}\n`);
  const report = resolveMepRoutes(mep, { electrical: [], plumbing, ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls, mountHosts });
  assert.deepEqual(report.routes[0].unresolved, []);
  assert.ok(Math.abs(report.routes[0].points[0].z - 0.4475) < 1e-9);
  assert.ok(Math.abs((report.routes[0].points[0].y ?? 0) - 2.288) < 1e-9);
});
