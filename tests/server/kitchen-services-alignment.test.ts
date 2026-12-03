import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { furnitureHostIndex, resolveFurniturePlacement } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { parseElectricalPoints, parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings: FurnishingsYaml }>('config/house.yaml');
const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings });
const wallSegments = wallSegmentsFromElements(layout.walls);

function pointPlan(id: string): { x: number; z: number; y?: number } {
  const point = [...electrical, ...plumbing].find((candidate) => candidate.id === id);
  assert.ok(point, `${id} must exist`);
  const { placement, diagnostic } = resolvePointPlacementInWalls(point, indexes.pointWalls, indexes.mountHosts);
  assert.equal(diagnostic, undefined, `${id}: ${diagnostic ?? ''}`);
  assert.ok(placement, `${id} must resolve`);
  return { x: placement.x, z: placement.z, y: point.height };
}

test('热水器冻结在厨房西墙东脸，机身尺寸与插座净高一致', () => {
  const heater = Object.values(house.furnishings).flat().find((item) => item.id === 'kitchen.water_heater');
  assert.ok(heater);
  const resolved = resolveFurniturePlacement(heater, wallSegments);
  assert.equal(resolved.diagnostic, undefined);
  assert.ok(resolved.placement);
  assert.equal(heater.wall, 'w_kit_west');
  assert.equal(heater.wall_side, 'east');
  assert.equal(heater.along, 0.35);
  assert.equal(heater.rotation, 90);
  assert.equal(heater.width, 0.54);
  assert.equal(heater.depth, 0.175);
  assert.ok(Math.abs(resolved.placement.x - 7.588) < 1e-9, '机身中心 = 墙中线 7.4005 + 半墙厚 0.10 + 半件厚 0.0875');
  assert.ok(Math.abs(resolved.placement.z + 0.965) < 1e-9, '沿墙 0.35 = z -1.315 + 0.35');

  // 插座随热水器同墙 along=0.35，h=1.55；86mm 板底须高于 1.41m 机顶。
  const socket = pointPlan('sock_balcony_waterheater');
  assert.ok(socket.y! - 0.043 >= 1.07 + 0.34 + 0.005, '86mm插座板底须与1.41m热水器顶保持至少5mm');
});

test('热水器与机器人强电都有真实路由端点绑定', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: load('config/model/envelope/ceiling.yaml'),
    hvac: load('config/hvac.yaml'),
  } as never, indexes.pointWalls, indexes.mountHosts);
  const resolved = resolveMepRoutes(coordination, sources);

  for (const [routeId, pointId] of [
    ['strong-power-kitchen-waterheater', 'sock_balcony_waterheater'],
    ['strong-power-service-robot', 'sock_gbath_robot'],
  ]) {
    const route = resolved.routes.find((candidate) => candidate.route.id === routeId);
    assert.ok(route, `${routeId} must exist`);
    assert.deepEqual(route.unresolved, [], `${routeId} must not have unresolved endpoints`);
    assert.ok(route.to, `${routeId} must resolve a to endpoint`);
    const point = pointPlan(pointId);
    assert.ok(Math.abs(route.to.x - point.x) < 1e-9, `${routeId} to.x`);
    assert.ok(Math.abs(route.to.z - point.z) < 1e-9, `${routeId} to.z`);
    assert.ok(Math.abs(route.to.y! - point.y!) < 1e-9, `${routeId} to.y`);
  }
});

test('机器人给排水使用家具锚，随基站移动而不保留 absolute/x/z 第二来源', () => {
  const raw = load<Array<Record<string, unknown>>>('config/plumbing.yaml');
  const robot = Object.values(house.furnishings).flat().find((item) => item.id === 'gbath.robot_dock');
  assert.ok(robot);
  const resolvedRobot = resolveFurniturePlacement(robot, wallSegments);
  assert.ok(resolvedRobot.placement);

  for (const id of ['faucet_robot_dock', 'drain_robot_dock']) {
    const point = raw.find((candidate) => candidate.id === id);
    assert.ok(point, `${id} must exist`);
    assert.equal(point.absolute, undefined, `${id} must not be absolute`);
    assert.equal(point.x, undefined, `${id} must not declare x`);
    assert.equal(point.z, undefined, `${id} must not declare z`);
    assert.deepEqual(point.anchor, { source: 'furniture', id: 'gbath.robot_dock', offset: { x: 0, z: 0 } });
    const plan = pointPlan(id);
    assert.ok(Math.abs(plan.x - resolvedRobot.placement.x) < 1e-9, `${id} follows robot x`);
    assert.ok(Math.abs(plan.z - resolvedRobot.placement.z) < 1e-9, `${id} follows robot z`);
  }
});

test('净水器保留东北柜世界位，给水与插座随机身家具锚', () => {
  const purifier = Object.values(house.furnishings).flat().find((item) => item.id === 'kitchen.ro_purifier');
  assert.ok(purifier);
  assert.deepEqual(purifier.anchor, { source: 'furniture', id: 'kitchen.cabinet_run_north_east', offset: { x: 0.07, z: 0 } });
  assert.deepEqual(purifier.support, { kind: 'furniture', host: 'kitchen.cabinet_run_north_east', surface: 0.08 });
  const resolved = resolveFurniturePlacement(purifier, wallSegments, furnitureHostIndex(Object.values(house.furnishings).flat()));
  assert.ok(resolved.placement);
  assert.ok(Math.abs(resolved.placement.x - 10.1905) < 1e-9);
  assert.ok(Math.abs(resolved.placement.z + 0.865) < 1e-9);

  for (const [path, id] of [['config/plumbing.yaml', 'faucet_kitchen_purifier'], ['config/electrical.yaml', 'sock_kitchen_purifier']] as const) {
    const point = load<Array<Record<string, unknown>>>(path).find((candidate) => candidate.id === id);
    assert.ok(point, `${id} must exist`);
    assert.equal(point.absolute, undefined, `${id} must not be absolute`);
    assert.equal(point.x, undefined, `${id} must not declare x`);
    assert.equal(point.z, undefined, `${id} must not declare z`);
    assert.deepEqual(point.anchor, { source: 'furniture', id: 'kitchen.ro_purifier', offset: { x: 0, z: 0 } });
    const plan = pointPlan(id);
    assert.ok(Math.abs(plan.x - resolved.placement.x) < 1e-9, `${id} follows purifier x`);
    assert.ok(Math.abs(plan.z - resolved.placement.z) < 1e-9, `${id} follows purifier z`);
  }
});

test('水槽与洗碗机给排水均改家具锚，路线端点随宿主单一解算', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: load('config/model/envelope/ceiling.yaml'),
    hvac: load('config/hvac.yaml'),
  } as never, indexes.pointWalls, indexes.mountHosts);
  const resolved = resolveMepRoutes(coordination, sources);
  const hosts = furnitureHostIndex(Object.values(house.furnishings).flat());
  const cases = [
    ['faucet_kitchen_sink', 'kitchen.sink', 'water-kitchen-requirement', 'to'],
    ['drain_kitchen_sink', 'kitchen.sink', 'drain-kitchen-sink-to-riser', 'from'],
    ['faucet_kitchen_dishwasher', 'kitchen.dishwasher', 'water-kitchen-dishwasher-branch', 'to'],
    ['drain_kitchen_dishwasher', 'kitchen.dishwasher', 'drain-kitchen-dishwasher-to-riser', 'from'],
  ] as const;
  for (const [pointId, hostId, routeId, side] of cases) {
    const raw = load<Array<Record<string, unknown>>>('config/plumbing.yaml').find((candidate) => candidate.id === pointId);
    assert.ok(raw, `${pointId} must exist`);
    assert.equal(raw.absolute, undefined, `${pointId} must not be absolute`);
    assert.equal(raw.x, undefined, `${pointId} must not declare x`);
    assert.equal(raw.z, undefined, `${pointId} must not declare z`);
    assert.deepEqual(raw.anchor, { source: 'furniture', id: hostId, offset: { x: 0, z: 0 } });
    const host = Object.values(house.furnishings).flat().find((item) => item.id === hostId)!;
    const hostPlacement = resolveFurniturePlacement(host, wallSegments, hosts).placement!;
    const plan = pointPlan(pointId);
    assert.ok(Math.abs(plan.x - hostPlacement.x) < 1e-9, `${pointId} follows ${hostId} x`);
    assert.ok(Math.abs(plan.z - hostPlacement.z) < 1e-9, `${pointId} follows ${hostId} z`);
    const route = resolved.routes.find((candidate) => candidate.route.id === routeId)!;
    assert.deepEqual(route.unresolved, [], `${routeId} must resolve`);
    const endpoint = route[side]!;
    assert.ok(Math.abs(endpoint.x - plan.x) < 1e-9, `${routeId} ${side}.x`);
    assert.ok(Math.abs(endpoint.z - plan.z) < 1e-9, `${routeId} ${side}.z`);
  }
});

test('增压泵预留、台面插座组与外机取电点按冻结锚点落位', () => {
  const rawPlumbing = load<Array<Record<string, unknown>>>('config/plumbing.yaml');
  const rawElectrical = load<Array<Record<string, unknown>>>('config/electrical.yaml');
  const pump = rawPlumbing.find((candidate) => candidate.id === 'pump_booster_reserve')!;
  const pumpSocket = rawElectrical.find((candidate) => candidate.id === 'sock_booster_pump_reserve')!;
  assert.deepEqual(pump.anchor, { source: 'furniture', id: 'kitchen.cabinet_run_north_east', offset: { x: 0.4795, z: 0 } });
  assert.deepEqual(pumpSocket.anchor, { source: 'furniture', id: 'kitchen.cabinet_run_north_east', offset: { x: 0.3295, z: 0 } });
  assert.ok(Math.abs(pointPlan('pump_booster_reserve').x - 10.60) < 1e-9);
  assert.ok(Math.abs(pointPlan('sock_booster_pump_reserve').x - 10.45) < 1e-9);

  const counter = rawElectrical.find((candidate) => candidate.id === 'sock_kitchen_counter')!;
  assert.equal(counter.absolute, true);
  assert.equal(counter.x, 10.85);
  assert.equal(counter.z, -0.865);
  assert.equal(counter.height, 0.3);

  const heaterSocket = rawElectrical.find((candidate) => candidate.id === 'sock_balcony_waterheater')!;
  assert.equal(heaterSocket.wall, 'w_kit_west');
  assert.equal(heaterSocket.wall_side, 'east');
  assert.equal(heaterSocket.along, 0.35);
  assert.equal(heaterSocket.height, 1.55);

  const outdoor = rawElectrical.find((candidate) => candidate.id === 'sock_vrf_outdoor_a2')!;
  assert.equal(outdoor.wall, 'w_kit_west');
  assert.equal(outdoor.wall_side, 'east');
  assert.equal(outdoor.along, 0.95);
  assert.ok(Math.abs(pointPlan('sock_vrf_outdoor_a2').z + 0.365) < 1e-9);
});

test('普通电器柜插座高度与回路保持 pending，只画到柜体锚点的 rough-in', () => {
  const raw = load<Array<Record<string, unknown>>>('config/electrical.yaml').find((candidate) => candidate.id === 'sock_kitchen_appliance_cabinet');
  assert.ok(raw);
  assert.deepEqual(raw.anchor, { source: 'furniture', id: 'kitchen.pocket_door_appliance_cabinet', offset: { x: -0.15, z: 0 } });
  assert.equal(raw.wall, undefined);
  assert.equal(raw.height, undefined);
  assert.equal(raw.status, 'pending');
  assert.equal(raw.position_status, 'pending');
  assert.ok(Math.abs(pointPlan('sock_kitchen_appliance_cabinet').x - 7.533) < 1e-9);
  assert.ok(Math.abs(pointPlan('sock_kitchen_appliance_cabinet').z - 1.02) < 1e-9);

  const topology = load<{ circuits: Array<{ member_point_ids: string[] }> }>('config/electrical-topology.yaml');
  assert.ok(topology.circuits.every((circuit) => !circuit.member_point_ids.includes('sock_kitchen_appliance_cabinet')));
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const route = coordination.routes.find((candidate) => candidate.id === 'strong-power-kitchen-appliance-cabinet')!;
  assert.equal(route.to, 'sock_kitchen_appliance_cabinet');
  assert.equal(route.to_height, undefined);
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: load('config/model/envelope/ceiling.yaml'),
    hvac: load('config/hvac.yaml'),
  } as never, indexes.pointWalls, indexes.mountHosts);
  const resolved = resolveMepRoutes(coordination, sources).routes.find((candidate) => candidate.route.id === route.id)!;
  assert.deepEqual(resolved.unresolved, []);
  assert.equal(resolved.points.at(-1)?.y, undefined, 'pending 高度不得被 route 静默补成 terminal drop');
});
