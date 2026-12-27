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
  // 2026-12-16 烟机吊柜带：buildFurnishingModel 把 furniture 支撑的底标高放在 group.position.y（1.923），
  // 这里不得清零，否则 elevated 吊柜带会被误算成落地（地板件 model.position.y 仍为 0，行为不变）。
  model.position.set(placement.x, model.position.y, placement.z);
  model.rotation.y = ((placement.rotation ?? 0) * Math.PI) / 180;
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model);
}
function assertBox(box: THREE.Box3, expected: number[]): void {
  const actual = [box.min.x, box.max.x, box.min.z, box.max.z, box.min.y, box.max.y];
  expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) < 1e-6, `${actual[index]} != ${value}`));
}

test('厨房包管/烟道井/烟机吊柜带/烟机按关系解算，包络等于设计值', () => {
  // 2026-12-15 业主二次裁定（看图后）：包管不拉平门洞——西面砌 0.060+饰面 0.025（西脸 x=10.3705、宽 0.495）、
  // 北面薄抹灰贴砖约 0.030 不砌砖（北脸 z=0.855、深 0.490）；井体实测 0.410×0.460 不变，AABB x[10.4555,10.8655] z[0.885,1.345]。
  // 灶台柜二次让位（0.935→0.900、along 2.075）后烟机/吊柜带/出风口随锚定关系北移 17.5mm。
  // 2026-12-16 业主裁定：装饰罩 kitchen.hood_chimney_cover 退场，改烟机上方吊柜带 kitchen.cabinet_hood_band
  // （宽 0.995、深 0.495、底 1.923 由 range_hood host_top 派生、顶 2.50 吊顶完成面，bbox x[10.3705,10.8655] z[-0.145,0.850]；2026-12-19 A1 北上飘前缘 -0.215→-0.145，柜长 1.065→0.995 收短）。
  assertBox(worldBounds('kitchen.flue_box'), [10.3705, 10.8655, 0.855, 1.345, 0, 2.91]);
  assertBox(worldBounds('kitchen.flue_shaft'), [10.4555, 10.8655, 0.885, 1.345, 0, 2.91]);
  assertBox(worldBounds('kitchen.cabinet_hood_band'), [10.3705, 10.8655, -0.145, 0.85, 2.288, 2.465]); // 2026-12-27 顶随厨房吊顶下吊350降至 2.465
  assertBox(worldBounds('kitchen.range_hood'), [10.4905, 10.8655, -0.1005, 0.7955, 1.625, 2.288]);
  const stove = resolved.placements.get('kitchen.gas_stove')!;
  assert.ok(Math.abs(stove.x - 10.6255) < 1e-9 && Math.abs(stove.z - 0.3475) < 1e-9, '灶台世界中心随宿主让位到 (10.6255,0.3475)');
  const cabinet = items.find((entry) => entry.id === 'kitchen.cabinet_run_east')!;
  const cabinetPlacement = resolved.placements.get('kitchen.cabinet_run_east')!;
  assert.equal(cabinet.length, 0.900);
  // 2026-12-06 并入 feat/reanchor-geometry 时更正：原 along 2.0675 / 柜长 0.955 让柜体北端 z=-0.095
  // 压进烤箱柜 2cm（两柜的家具对豁免只为容忍台面外沿，不报），并带走挂在本柜西脸北端的 sock_kitchen_oven。
  const ovenCabinet = resolved.placements.get('kitchen.cabinet_run_oven')!;
  const ovenItem = items.find((entry) => entry.id === 'kitchen.cabinet_run_oven')!;
  assert.ok(Math.abs(cabinetPlacement.z - cabinet.length! / 2 - (ovenCabinet.z + ovenItem.length! / 2)) < 1e-9,
    '灶台柜北端必须与烤箱柜南端相接（不叠压、不留缝）');
  assert.ok(Math.abs(cabinetPlacement.z + cabinet.length! / 2 - 0.825) < 1e-9, '灶台柜柜体南端 2026-12-15 二次让位后 z=0.825');
  const cabinetBox = worldBounds('kitchen.cabinet_run_east');
  const flueBoxBounds = worldBounds('kitchen.flue_box');
  assert.ok(Math.abs(cabinetBox.max.z - 0.845) < 1e-6, '台面外沿（柜长 +20mm）停在 z=0.845');
  assert.ok(Math.abs(flueBoxBounds.min.z - cabinetBox.max.z - 0.01) < 1e-6, '台面外沿与包管北脸（0.855）留 10mm——2026-12-15 业主裁定薄抹灰贴砖后关系恢复');
  const shaft = items.find((entry) => entry.id === 'kitchen.flue_shaft')!;
  assert.equal(shaft.uncertainty_m, undefined); // 2026-12-15 实测回填后删除（井体外框升 confirmed）
  assert.equal(shaft.status, 'confirmed');
  assert.match(shaft.blocker?.rationale ?? '', /2026-12-15 业主现场：东西 0\.410m、南北 0\.460m/);
  assert.match(shaft.blocker?.reverses_if ?? '', /实测进气口位置\/中心高与设计接口不符 → 改 duct_kitchen_exhaust 挂载与烟管路线并重算/);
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
  // 2026-12-15 业主二次裁定后 flue_box 锚点改 wall_corner（不再经 masonry_wrap 读门洞东边缘），
  // 断引用夹具改为断掉 second_wall 宿主墙。
  const wrap = items.find((entry) => entry.id === 'kitchen.flue_box')!;
  const noWallHost = { ...wrap, anchor: { ...wrap.anchor!, second_wall: 'w_missing_wall' } };
  assert.match(resolveFurniturePlacement(noWallHost, wallSegments, hosts, { rooms }).diagnostic ?? '', /宿主墙缺失/);
});

test('烟管端点随家具挂载解算，路线为吊柜带内竖升+向南三折点', () => {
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
  assert.ok(Math.abs(placement.placement.z - 0.855) < 1e-9); // 2026-12-15 二次裁定薄抹灰贴砖后包管北脸 z=0.855
  assert.equal(flue.height, 2.62);
  assert.equal(flue.diameter, 0.19);
  assert.equal(flue.uncertainty_m, 0.03);
  assert.match(flue.note ?? '', /2026-12-15 业主现场实测井体裸砌块东西 0\.410m、南北 0\.460m/);
  assert.match(flue.note ?? '', /17\.28×15\.64 pt/);
  const mep = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const report = resolveMepRoutes(mep, { electrical: [], plumbing, ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls, mountHosts });
  const route = report.routes.find((entry) => entry.route.id === 'duct-hood-to-flue')!;
  assert.deepEqual(route.unresolved, []);
  assert.equal(route.points.length, 3);
  const expected = [[10.7255, 0.3475, 2.288], [10.7255, 0.3475, 2.62], [10.7255, 0.855, 2.62]];
  route.points.forEach((point, index) => {
    assert.ok(Math.abs(point.x - expected[index][0]) < 1e-9);
    assert.ok(Math.abs(point.z - expected[index][1]) < 1e-9);
    assert.ok(Math.abs((point.y ?? 0) - expected[index][2]) < 1e-9);
  });
  assert.equal(route.route.diameter, 0.18);
  assert.deepEqual(route.route.furniture_crossings, ['kitchen.cabinet_hood_band', 'kitchen.flue_box', 'kitchen.flue_shaft']);
  assert.deepEqual(ROUTE_DISCIPLINES.kitchen_exhaust, { suffix: 'EX', color: 6, linetype: 'CONTINUOUS', name: '排油烟' });
});
