import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { furnitureHostIndex, resolveFurniturePlacement } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { parseElectricalPoints, parsePlumbingPoints, parseCeilingZones } from '../../shared/project-render-facts-schema.js';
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

test('热水器迁生活阳台西墙东脸（2026-12-15 业主裁定），机身尺寸与插座净距一致', () => {
  const heater = Object.values(house.furnishings).flat().find((item) => item.id === 'balcony.water_heater');
  assert.ok(heater);
  const resolved = resolveFurniturePlacement(heater, wallSegments);
  assert.equal(resolved.diagnostic, undefined);
  assert.ok(resolved.placement);
  assert.equal(heater.wall, 'w_balc_west');
  assert.equal(heater.wall_side, 'east');
  assert.equal(heater.along, 0.55);
  assert.equal(heater.rotation, 90);
  assert.equal(heater.width, 0.34);
  assert.equal(heater.depth, 0.175);
  assert.equal(heater.cabinetHeight, 0.54);
  assert.ok(Math.abs(resolved.placement.x - 6.003) < 1e-9, '机身中心 = 墙中线 5.8005 + 半墙厚 0.115 + 半件厚 0.0875');
  assert.ok(Math.abs(resolved.placement.z - 0.39) < 1e-9, '沿墙 0.55 = z -0.16 + 0.55');

  // 插座在机身北侧 along=0.20（z=0.04），与 340mm 宽机身北缘（z[0.22,0.56]）保持 0.18m 水平净距。
  const socket = pointPlan('sock_balcony_waterheater');
  assert.ok(Math.abs(socket.z - 0.04) < 1e-9, '插座应在机身北侧');
  assert.ok((resolved.placement.z - heater.width / 2) - socket.z >= 0.15, '插座与机身水平净距须 ≥15cm');
});

test('热水器与机器人强电都有真实路由端点绑定', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
    hvac: load('config/hvac.yaml'),
  } as never, indexes.pointWalls, indexes.mountHosts);
  const resolved = resolveMepRoutes(coordination, sources);

  for (const pointId of ['sock_balcony_waterheater', 'sock_gbath_robot']) {
    const route = resolved.routes.find((candidate) => candidate.route.layer === 'strong_power' && candidate.route.to === pointId);
    assert.ok(route, `${pointId} must have a strong-power route`);
    assert.deepEqual(route.unresolved, [], `${pointId} route must not have unresolved endpoints`);
    assert.ok(route.to, `${pointId} route must resolve a to endpoint`);
    const point = pointPlan(pointId);
    assert.ok(Math.abs(route.to.x - point.x) < 1e-9, `${pointId} to.x`);
    assert.ok(Math.abs(route.to.z - point.z) < 1e-9, `${pointId} to.z`);
    assert.ok(Math.abs(route.to.y! - point.y!) < 1e-9, `${pointId} to.y`);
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

test('净水器移台盆下水槽柜西段（2026-12-18业主裁定），给水随机身家具锚、插座改相邻柜侧固定插座', () => {
  const purifier = Object.values(house.furnishings).flat().find((item) => item.id === 'kitchen.ro_purifier');
  assert.ok(purifier);
  assert.deepEqual(purifier.anchor, { source: 'furniture', id: 'kitchen.cabinet_run_north_west', offset: { x: -0.4005, z: 0 } }); // 2026-12-19 西侧留白150：RO随水槽东移0.2005
  assert.deepEqual(purifier.support, { kind: 'furniture', host: 'kitchen.cabinet_run_north_west', surface: 0.08 });
  const resolved = resolveFurniturePlacement(purifier, wallSegments, furnitureHostIndex(Object.values(house.furnishings).flat()));
  assert.ok(resolved.placement);
  assert.ok(Math.abs(resolved.placement.x - 7.8005) < 1e-9); // 水槽中心8.0005以西0.20
  assert.ok(Math.abs(resolved.placement.z + 0.765) < 1e-9); // 2026-12-16 幕墙橱柜柜排后退，RO 随机身锚南移 0.10m

  const faucet = load<Array<Record<string, unknown>>>('config/plumbing.yaml').find((candidate) => candidate.id === 'faucet_kitchen_purifier');
  assert.ok(faucet);
  assert.deepEqual(faucet.anchor, { source: 'furniture', id: 'kitchen.ro_purifier', offset: { x: 0, z: 0 } });
  const faucetPlan = pointPlan('faucet_kitchen_purifier');
  assert.ok(Math.abs(faucetPlan.x - resolved.placement.x) < 1e-9);
  assert.ok(Math.abs(faucetPlan.z - resolved.placement.z) < 1e-9);

  const socket = load<Array<Record<string, unknown>>>('config/electrical.yaml').find((candidate) => candidate.id === 'sock_kitchen_purifier');
  assert.ok(socket);
  assert.equal(socket.type, 'socket');
  // 2026-12-16 幕墙橱柜方案：插座由北墙墙锚改挂东北柜北侧固定立板明装防溅盒
  // （双阶段预留线头+阻燃波纹软管，不挂幕墙/北墙、不装前拆活动背板）。
  assert.deepEqual(socket.mount, {
    furniture_id: 'kitchen.cabinet_run_north_west', face: 'north', along: 0.30, // 2026-12-19 留白150 RO轴线
    face_offset: -0.03, surface_gap: 0.003,
  });
  assert.equal(socket.wall, undefined);
  assert.equal(socket.height, 0.55);
  assert.equal(socket.anchor, undefined);
});

test('水槽与洗碗机给排水均改家具锚，路线端点随宿主单一解算', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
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

test('增压泵仅保留条件触发预留，旧插座与东北柜台面点已删除', () => {
  const rawPlumbing = load<Array<Record<string, unknown>>>('config/plumbing.yaml');
  const rawElectrical = load<Array<Record<string, unknown>>>('config/electrical.yaml');
  const pump = rawPlumbing.find((candidate) => candidate.id === 'pump_booster_reserve')!;
  assert.ok(pump);
  assert.deepEqual(pump.anchor, { source: 'furniture', id: 'kitchen.cabinet_run_north_west', offset: { x: 0.0195, z: 0 } });
  assert.ok(Math.abs(pointPlan('pump_booster_reserve').x - 8.2205) < 1e-9); // 2026-12-19 留白150随水槽东移，包络西于隔板8.3955
  assert.equal(rawElectrical.some((candidate) => candidate.id === 'sock_booster_pump_reserve'), false);
  assert.equal(rawElectrical.some((candidate) => candidate.id === 'sock_kitchen_counter'), false);

  const rules = load<{ non_mep_items: Array<{ id: string; reason: string }> }>('config/mep-takeoff.yaml');
  const reason = rules.non_mep_items.find((item) => item.id === 'pump_booster_reserve')?.reason ?? '';
  assert.match(reason, /实测入户动压低于 0\.15MPa/);
  assert.match(reason, /双卫同时开水流明显变小/);

  const heaterSocket = rawElectrical.find((candidate) => candidate.id === 'sock_balcony_waterheater')!;
  assert.equal(heaterSocket.wall, 'w_balc_west');
  assert.equal(heaterSocket.wall_side, 'east');
  assert.equal(heaterSocket.along, 0.20);
  assert.equal(heaterSocket.height, 1.55);

  const outdoor = rawElectrical.find((candidate) => candidate.id === 'sock_vrf_outdoor_a2')!;
  assert.equal(outdoor.wall, 'w_kit_west');
  assert.equal(outdoor.wall_side, 'west'); // 2026-12-19业主裁定：外机插座挪室外侧（西脸）
  assert.equal(outdoor.along, 0.95);
  assert.ok(Math.abs(pointPlan('sock_vrf_outdoor_a2').z + 0.365) < 1e-9);
});

test('厨房全部墙插按批准坐标落位，回路成员与路由端点同源', () => {
  const raw = load<Array<Record<string, unknown>>>('config/electrical.yaml');
  const expected = [
    ['sock_kitchen_appliance_cabinet', 'socket', 7.548, 1.02, 0.30, 1], // 2026-12-23 业主告知现场已开槽、低位插座离地 0.30；2026-12-19 只留 1 位；业主裁定不要错开，along0.345矮柜几何中心垂线
    ['sock_kitchen_oven', 'socket', 10.9255, -1.03, 1.15, 1], // 2026-12-18 删嵌入微蒸烤，专线挪东墙与通用插座并排
    ['sock_kitchen_counter_east', 'socket', 10.9255, -0.85, 1.15, 3],
    // 2026-12-05 厨房无主灯（迭代 kitchen-no-main-light）：sock_kitchen_east_counter（东墙 z=1.15 一位）随业主裁定删除——
    // 东墙灶台柜南端 0.39m 墙条上挤着公共烟道推断位，南区不再留普通台面插座；厨房取电保留北区 3 位（2026-12-19业主裁定由5位减定，与烤箱专线共4位）+ 西墙矮柜 1 位（2026-12-19只留1位排插扩展）+ 导台 2 位。
    ['sock_kitchen_island_floor', 'socket', 10.7205, 1.49, 0.50, 2], // 2026-12-20 全屋86盒定版（#374）：岛台两路改门垛南脸86盒 along3.32、h0.50
    ['sock_kitchen_dishwasher', 'socket', 9.5215, -0.785, 0.50, 1], // 2026-12-19 留白150：碗柜西脸9.5015+0.02
    ['sock_gbath_robot', 'socket', 8.301, -1.085, 0.35, 1], // 2026-12-19 留白150：along0.9005，隔板8.3955以西约95mm
    ['sock_kitchen_purifier', 'socket', 7.8005, -1.035, 0.55, 1], // 2026-12-19 留白150：along0.30与RO轴线对齐
  ] as const;
  for (const [id, type, x, z, y, count] of expected) {
    const point = raw.find((candidate) => candidate.id === id);
    assert.ok(point, `${id} must exist`);
    assert.equal(point.type, type);
    assert.equal(point.count, count);
    assert.equal(point.position_status, undefined, `${id} must be active, not a deferred reserve`);
    const plan = pointPlan(id);
    assert.ok(Math.abs(plan.x - x) < 1e-9, `${id} x`);
    assert.ok(Math.abs(plan.z - z) < 1e-9, `${id} z`);
    assert.ok(Math.abs(plan.y! - y) < 1e-9, `${id} y`);
  }

  const topology = load<{ circuits: Array<{ id: string; member_point_ids: string[] }> }>('config/electrical-topology.yaml');
  assert.equal(topology.circuits.length, 23, '2026-12-14 业主裁定照明拆并 / 客房插座拆路后 22→23（此前 2026-12-09 删入户花园 ordinary_power_garden，23→22）');
  const members = (id: string) => topology.circuits.find((circuit) => circuit.id === id)?.member_point_ids ?? [];
  assert.ok(members('ordinary_power_kitchen').includes('sock_kitchen_appliance_cabinet'));
  assert.ok(members('ordinary_power_kitchen').includes('sock_gbath_robot'));
  // 2026-12-14 业主裁定 ARCH-11：两卫共用 ordinary_power_service 拆为 ordinary_power_mbath / ordinary_power_gbath，规则不变，两条新回路都要断言
  assert.ok(!members('ordinary_power_mbath').includes('sock_gbath_robot'));
  assert.ok(!members('ordinary_power_gbath').includes('sock_gbath_robot'));
  assert.deepEqual(members('ordinary_power_island'), ['sock_kitchen_island_floor']);
  assert.deepEqual(members('dedicated_kitchen_oven'), ['sock_kitchen_oven']);

  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
    hvac: load('config/hvac.yaml'),
  } as never, indexes.pointWalls, indexes.mountHosts);
  const resolved = resolveMepRoutes(coordination, sources);
  // 2026-12-05 走地整改（2026-12-06 在新基线落地）：烤箱 / 洗碗机 / 机器人 / 净水器四个低位点改走垫层，
  // 原走顶专线由 strong-floor-* 接替；sock_kitchen_east_counter 已随厨房照明并线删除，不再有对应走地路线。
  const floorPoints = new Set(['sock_kitchen_oven', 'sock_kitchen_dishwasher', 'sock_gbath_robot', 'sock_kitchen_purifier']); // 岛台专线 2026-12-20 86盒定版（#374）改强电箱沿门垛南脸引下 conduit，不再走地
  const routePoints = [
    ['strong-power-kitchen', 'sock_kitchen_counter_east'],
    // strong-power-kitchen-east → sock_kitchen_east_counter：2026-12-05 随点位删除（见上）。
    ['strong-power-kitchen-appliance-cabinet', 'sock_kitchen_appliance_cabinet'],
    ['strong-floor-oven-kitchen-oven', 'sock_kitchen_oven'],
    ['strong-power-kitchen-island', 'sock_kitchen_island_floor'],
    ['strong-floor-dishwasher-kitchen-dishwasher', 'sock_kitchen_dishwasher'],
    ['strong-floor-kitchen-gbath-robot', 'sock_gbath_robot'],
    ['strong-floor-kitchen-kitchen-purifier', 'sock_kitchen_purifier'],
    ['strong-power-kitchen-hood', 'sock_kitchen_hood'],
    ['strong-power-kitchen-gas', 'sock_kitchen_gas'],
  ] as const;
  for (const [routeId, pointId] of routePoints) {
    const route = resolved.routes.find((candidate) => candidate.route.id === routeId);
    assert.ok(route, `${routeId} must exist`);
    assert.deepEqual(route.unresolved, [], `${routeId} must resolve`);
    assert.ok(route.to, `${routeId} must resolve a to endpoint`);
    const point = pointPlan(pointId);
    assert.ok(Math.abs(route.to.x - point.x) < 1e-9, `${pointId} to.x`);
    assert.ok(Math.abs(route.to.z - point.z) < 1e-9, `${pointId} to.z`);
    assert.ok(Math.abs(route.to.y! - point.y!) < 1e-9, `${pointId} to.y`);
    assert.equal(route.route.method, floorPoints.has(pointId) ? 'floor_branch_candidate' : 'conduit');
  }
  for (const pointId of ['sock_kitchen_dishwasher', 'sock_gbath_robot', 'sock_kitchen_purifier']) {
    const route = coordination.routes.find((candidate) => candidate.to === pointId)!;
    assert.ok(route.sill_crossings?.includes('kitchen_north_bay'));
  }
});
