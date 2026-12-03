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
assert.ok(pumpSocket, 'sock_booster_pump_reserve must exist');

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
    id: 'kitchen.cabinet_run_north_east',
    offset: { x: 0.4795, z: 0 },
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

  assert.equal(pumpSocket.type, 'socket');
  assert.deepEqual(pumpSocket.anchor, {
    source: 'furniture',
    id: 'kitchen.cabinet_run_north_east',
    offset: { x: 0.3295, z: 0 },
  });
  assert.equal(pumpSocket.absolute, undefined);
  assert.equal(pumpSocket.x, undefined);
  assert.equal(pumpSocket.z, undefined);
  assert.equal(pumpSocket.status, 'pending');
  assert.equal(pumpSocket.position_status, 'pending');

  const host = indexes.mountHosts.get('kitchen.cabinet_run_north_east');
  assert.ok(host);
  assert.ok(Math.abs(host.x! - 10.1205) < 1e-9);
  assert.ok(Math.abs(host.z! + 0.865) < 1e-9);

  for (const [point, x, z] of [[pump, 10.60, -0.865], [pumpSocket, 10.45, -0.865]] as const) {
    const { placement, diagnostic } = resolvePointPlacementInWalls(point, indexes.pointWalls, indexes.mountHosts, siblings);
    assert.equal(diagnostic, undefined);
    assert.ok(placement);
    assert.ok(Math.abs(placement.x - x) < 1e-9, `${point.id} x`);
    assert.ok(Math.abs(placement.z - z) < 1e-9, `${point.id} z`);
  }

  const built = buildInfrastructure({
    electrical: [pumpSocket],
    plumbing: [pump],
    pointWalls: indexes.pointWalls,
    mountHosts: indexes.mountHosts,
  });
  assert.deepEqual(built.placementDiagnostics, []);
  assert.ok(Math.abs(built.plumbing[0].position.x - 10.60) < 1e-9);
  assert.ok(Math.abs(built.plumbing[0].position.z + 0.865) < 1e-9);
  assert.ok(Math.abs(built.electrical[0].position.x - 10.45) < 1e-9);
  assert.ok(Math.abs(built.electrical[0].position.z + 0.865) < 1e-9);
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

  const acceptance = parseYaml(readFileSync('config/acceptance.yaml', 'utf8'));
  const acceptanceText = JSON.stringify(acceptance);
  assert.ok(!acceptanceText.includes('pump_booster_reserve'));
  assert.ok(!acceptanceText.includes('sock_booster_pump_reserve'));
});
