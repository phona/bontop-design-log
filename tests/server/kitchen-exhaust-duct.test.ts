import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { furnitureHostIndex, resolveFurniturePlacement, resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { buildFurnishingModel } from '../../shared/render/FixtureFactory.js';
import { parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { pointMountHostIndexFromResolved, resolvePointPlacementInWalls, pointPlacementIndex, type PointWall } from '../../shared/point-placement.js';
import { parseMepCoordination, resolveMepRoutes } from '../../shared/mep-hvac-coordination-schema.js';
import { ROUTE_DISCIPLINES } from '../../shared/dxf/project-dxf.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';

const catalog = ProjectCatalog.load('.');
const items = Object.values(catalog.getFurnishings()).flat();
const hosts = furnitureHostIndex(items);
const rooms = new Map(catalog.getRooms().map((room) => [room.id, room]));
const wallSegments = wallSegmentsFromElements(catalog.getWalls());
const resolved = resolveFurniturePlacements(items, wallSegments, { rooms });
assert.deepEqual(resolved.diagnostics, []);

function worldBounds(id: string): THREE.Box3 {
  const item = items.find((entry) => entry.id === id);
  assert.ok(item, `missing ${id}`);
  const placement = resolved.placements.get(id);
  assert.ok(placement, `unresolved ${id}`);
  const model = buildFurnishingModel(item, hosts);
  assert.ok(model, `no model ${id}`);
  model.position.set(placement.x, 0, placement.z);
  model.rotation.y = ((placement.rotation ?? 0) * Math.PI) / 180;
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model);
}
function assertBox(box: THREE.Box3, expected: number[]): void {
  const actual = [box.min.x, box.max.x, box.min.z, box.max.z, box.min.y, box.max.y];
  expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) < 1e-6, `${actual[index]} != ${value}`));
}

test('厨房包管/烟道井/装饰罩/烟机按关系解算，包络等于设计值', () => {
  assertBox(worldBounds('kitchen.flue_box'), [10.2855, 10.8655, 0.89, 1.345, 0, 2.91]);
  assertBox(worldBounds('kitchen.flue_shaft'), [10.4565, 10.8655, 0.975, 1.345, 0, 2.91]);
  assertBox(worldBounds('kitchen.hood_chimney_cover'), [10.5855, 10.8655, 0.205, 0.525, 1.923, 2.5]);
  assertBox(worldBounds('kitchen.range_hood'), [10.5125, 10.8655, -0.083, 0.813, 1.35, 1.923]);
  const stove = resolved.placements.get('kitchen.gas_stove')!;
  assert.ok(Math.abs(stove.x - 10.6255) < 1e-9 && Math.abs(stove.z - 0.365) < 1e-9, '灶台世界中心必须保持 (10.6255,0.365)');
  const cabinet = items.find((entry) => entry.id === 'kitchen.cabinet_run_east')!;
  const cabinetPlacement = resolved.placements.get('kitchen.cabinet_run_east')!;
  assert.equal(cabinet.length, 0.935);
  // 2026-12-06 并入 feat/reanchor-geometry 时更正：原 along 2.0675 / 柜长 0.955 让柜体北端 z=-0.095
  // 压进烤箱柜 2cm（两柜的家具对豁免只为容忍台面外沿，不报），并带走挂在本柜西脸北端的 sock_kitchen_oven。
  const ovenCabinet = resolved.placements.get('kitchen.cabinet_run_oven')!;
  const ovenItem = items.find((entry) => entry.id === 'kitchen.cabinet_run_oven')!;
  assert.ok(Math.abs(cabinetPlacement.z - cabinet.length! / 2 - (ovenCabinet.z + ovenItem.length! / 2)) < 1e-9,
    '灶台柜北端必须与烤箱柜南端相接（不叠压、不留缝）');
  assert.ok(Math.abs(cabinetPlacement.z + cabinet.length! / 2 - 0.86) < 1e-9, '灶台柜柜体南端 z=0.860');
  const cabinetBox = worldBounds('kitchen.cabinet_run_east');
  const flueBoxBounds = worldBounds('kitchen.flue_box');
  assert.ok(Math.abs(cabinetBox.max.z - 0.88) < 1e-6, '台面外沿（柜长 +20mm）停在 z=0.880');
  assert.ok(Math.abs(flueBoxBounds.min.z - cabinetBox.max.z - 0.01) < 1e-6, '台面外沿与包管北面留 10mm');
  const shaft = items.find((entry) => entry.id === 'kitchen.flue_shaft')!;
  assert.equal(shaft.uncertainty_m, 0.03);
  assert.match(shaft.blocker?.reverses_if ?? '', /现场实测进气口位置高度、井体外框与图纸读数不符 → 改包管包络并重算/);
});

test('新关系定位缺字段/断引用/非正交墙直接诊断，不钳位不默认', () => {
  const hood = items.find((entry) => entry.id === 'kitchen.range_hood')!;
  const noDims = { ...hood, width: undefined, depth: undefined };
  assert.match(resolveFurniturePlacement(noDims, wallSegments, hosts, { rooms }).diagnostic ?? '', /width\/depth/);
  const noWall = { ...hood, anchor: { source: 'furniture_wall' as const, id: 'kitchen.gas_stove' } };
  assert.match(resolveFurniturePlacement(noWall, wallSegments, hosts, { rooms }).diagnostic ?? '', /必须声明宿主 id、wall 与 wall_side/);
  const wrongSide = { ...hood, anchor: { source: 'furniture_wall' as const, id: 'kitchen.gas_stove', wall: 'w_ent_west', wall_side: 'north' as const } };
  assert.match(resolveFurniturePlacement(wrongSide, wallSegments, hosts, { rooms }).diagnostic ?? '', /与墙轴/);
  const shaft = items.find((entry) => entry.id === 'kitchen.flue_shaft')!;
  const noSecond = { ...shaft, anchor: { source: 'wall_corner' as const, id: 'w_ent_west', wall_side: 'west' as const } };
  assert.match(resolveFurniturePlacement(noSecond, wallSegments, hosts, { rooms }).diagnostic ?? '', /second_wall/);
  const parallel = { ...shaft, anchor: { source: 'wall_corner' as const, id: 'w_ent_west', wall_side: 'west' as const, second_wall: 'w_ent_west', second_wall_side: 'north' as const } };
  assert.match(resolveFurniturePlacement(parallel, wallSegments, hosts, { rooms }).diagnostic ?? '', /须轴对齐且正交/);
  const wrap = items.find((entry) => entry.id === 'kitchen.flue_box')!;
  const noOpening = { ...wrap, anchor: { ...wrap.anchor!, opening_id: 'missing_opening' } };
  assert.match(resolveFurniturePlacement(noOpening, wallSegments, hosts, { rooms }).diagnostic ?? '', /未在墙.*已解 openings/);
});

test('烟管端点随家具挂载解算，路线为罩内竖升+向南三折点', () => {
  const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
  const pointWalls = new Map<string, PointWall>(catalog.getWalls().flatMap((wall) => wall.id === undefined ? [] : [[wall.id, {
    thickness: wall.thickness, line_datum: wall.line_datum,
    segments: wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }],
  }] as [string, PointWall]]));
  const mountHosts = pointMountHostIndexFromResolved(resolved.placements);
  const siblings = pointPlacementIndex(plumbing);
  const flue = plumbing.find((point) => point.id === 'duct_kitchen_exhaust')!;
  const placement = resolvePointPlacementInWalls(flue, pointWalls, mountHosts, siblings);
  assert.ok(placement.placement);
  assert.ok(Math.abs(placement.placement.x - 10.7255) < 1e-9);
  assert.ok(Math.abs(placement.placement.z - 0.89) < 1e-9);
  assert.equal(flue.height, 2.62);
  assert.equal(flue.diameter, 0.19);
  assert.equal(flue.uncertainty_m, 0.03);
  assert.match(flue.note ?? '', /图纸读数、未实测/);
  assert.match(flue.note ?? '', /17\.28×15\.64 pt/);
  const mep = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const report = resolveMepRoutes(mep, { electrical: [], plumbing, ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls, mountHosts });
  const route = report.routes.find((entry) => entry.route.id === 'duct-hood-to-flue')!;
  assert.deepEqual(route.unresolved, []);
  assert.equal(route.points.length, 3);
  const expected = [[10.7255, 0.365, 1.923], [10.7255, 0.365, 2.62], [10.7255, 0.89, 2.62]];
  route.points.forEach((point, index) => {
    assert.ok(Math.abs(point.x - expected[index][0]) < 1e-9);
    assert.ok(Math.abs(point.z - expected[index][1]) < 1e-9);
    assert.ok(Math.abs((point.y ?? 0) - expected[index][2]) < 1e-9);
  });
  assert.equal(route.route.diameter, 0.18);
  assert.deepEqual(route.route.furniture_crossings, ['kitchen.hood_chimney_cover', 'kitchen.flue_box', 'kitchen.flue_shaft']);
  assert.deepEqual(ROUTE_DISCIPLINES.kitchen_exhaust, { suffix: 'EX', color: 6, linetype: 'CONTINUOUS', name: '排油烟' });
});
