import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { parseMepCoordination } from '../../shared/mep-hvac-coordination-schema.js';
import { pointPlacementIndex, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import {
  PlumbingPointSchema,
  parseElectricalPoints,
  parseElectricalTopology,
  parsePlumbingPoints,
} from '../../shared/project-render-facts-schema.js';
import { buildInfrastructure } from '../../shared/render/InfrastructureBuilder.js';

const electricalRaw = readFileSync('config/electrical.yaml', 'utf8');
const plumbingRaw = readFileSync('config/plumbing.yaml', 'utf8');
const electrical = parseElectricalPoints(electricalRaw);
const plumbing = parsePlumbingPoints(plumbingRaw);
const pump = plumbing.find((point) => point.id === 'pump_booster_reserve');
const pumpSocket = electrical.find((point) => point.id === 'sock_booster_pump_reserve');

assert.ok(pump, 'pump_booster_reserve must exist');
assert.equal(pumpSocket, undefined, 'sock_booster_pump_reserve must stay deleted');

const catalog = ProjectCatalog.load('.');
const indexes = buildPlacementIndexes({
  geometry: { walls: catalog.getWalls() },
  furnishings: catalog.getFurnishings(),
  anchors: { rooms: new Map(catalog.getRooms().map((room) => [room.id, room])) },
});
const siblings = pointPlacementIndex([...electrical, ...plumbing]);

test('增压泵预留使用 pump_reserve + 柜体锚点，并解算到指定最终坐标', () => {
  assert.equal(pump.type, 'pump_reserve');
  assert.deepEqual(pump.anchor, {
    source: 'furniture',
    id: 'kitchen.cabinet_run_north_west',
    offset: { x: 0.0195, z: 0 }, // 2026-12-19 西侧留白150随水槽东移
  });
  assert.equal(pump.absolute, undefined);
  assert.equal(pump.x, undefined);
  assert.equal(pump.z, undefined);
  for (const field of ['water_temp', 'water_dn', 'drain_dn', 'diameter'] as const) {
    assert.equal(field in pump, false, `pump_reserve 不得携带 ${field}`);
  }
  assert.equal(pump.status, 'pending');
  assert.equal(pump.construction_status, 'pending');
  assert.equal(pump.not_for_construction, true);
  assert.ok(pump.blocker);
  assert.match(JSON.stringify(pump.blocker), /实测入户动压低于 0\.15MPa/);
  assert.match(JSON.stringify(pump.blocker), /双卫同时开水流明显变小/);

  const host = indexes.mountHosts.get('kitchen.cabinet_run_north_west');
  assert.ok(host);
  assert.ok(Math.abs(host.x! - 8.201) < 1e-9); // 复合柜长1.401中心
  assert.ok(Math.abs(host.z! + 0.765) < 1e-9);

  const { placement, diagnostic } = resolvePointPlacementInWalls(pump, indexes.pointWalls, indexes.mountHosts, siblings);
  assert.equal(diagnostic, undefined);
  assert.ok(placement);
  assert.ok(Math.abs(placement.x - 8.2205) < 1e-9, `${pump.id} x`);
  assert.ok(Math.abs(placement.z + 0.765) < 1e-9, `${pump.id} z`);

  const built = buildInfrastructure({
    electrical: [],
    plumbing: [pump],
    pointWalls: indexes.pointWalls,
    mountHosts: indexes.mountHosts,
  });
  assert.deepEqual(built.placementDiagnostics, []);
  assert.ok(Math.abs(built.plumbing[0].position.x - 8.2205) < 1e-9);
  assert.ok(Math.abs(built.plumbing[0].position.z + 0.765) < 1e-9);
  assert.deepEqual(built.electrical, []);
});

test('pump_reserve schema 拒绝重新混入给水管线字段', () => {
  assert.doesNotThrow(() => PlumbingPointSchema.parse(pump));
  assert.throws(() => PlumbingPointSchema.parse({ ...pump, water_temp: 'cold' }), /pump_reserve 预留位不得声明 water_temp/);
  assert.throws(() => PlumbingPointSchema.parse({ ...pump, water_dn: 25 }), /pump_reserve 预留位不得声明 water_dn/);
  assert.throws(() => PlumbingPointSchema.parse({ ...pump, diameter: 0.025 }), /pump_reserve 预留位不得声明 diameter/);
});

test('增压泵预留不进入路由、topology、算量排除表或验收必装项', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  for (const route of coordination.routes) {
    assert.notEqual(route.from, 'pump_booster_reserve');
    assert.notEqual(route.to, 'pump_booster_reserve');
    assert.notEqual(route.from, 'sock_booster_pump_reserve');
    assert.notEqual(route.to, 'sock_booster_pump_reserve');
  }

  const topology = parseElectricalTopology(readFileSync('config/electrical-topology.yaml', 'utf8'), electrical);
  for (const circuit of topology.circuits) assert.ok(!circuit.member_point_ids.includes('sock_booster_pump_reserve'));
  for (const control of topology.controls) {
    assert.ok(!control.switch_point_ids.includes('sock_booster_pump_reserve'));
    assert.ok(!control.target_point_ids.includes('sock_booster_pump_reserve'));
  }

  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as {
    non_mep_items?: Array<{ id: string; reason: string }>;
  };
  const exclusion = rules.non_mep_items?.find((item) => item.id === 'pump_booster_reserve');
  assert.ok(exclusion);
  assert.match(exclusion.reason, /未激活前不进算量/);
  assert.match(exclusion.reason, /实测入户动压低于 0\.15MPa/);
  assert.match(exclusion.reason, /双卫同时开水流明显变小/);
  assert.equal(electrical.some((point) => point.id === 'sock_booster_pump_reserve'), false);

  const acceptance = parseYaml(readFileSync('config/acceptance.yaml', 'utf8'));
  const acceptanceText = JSON.stringify(acceptance);
  assert.ok(!acceptanceText.includes('pump_booster_reserve'));
  assert.ok(!acceptanceText.includes('sock_booster_pump_reserve'));
});
