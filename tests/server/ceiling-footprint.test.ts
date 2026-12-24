import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ceilingFootprint, pointInFootprint } from '../../shared/mep-hvac-lint.js';
import type { CeilingZone } from '../../shared/types.js';

const zone = (overrides: Partial<CeilingZone> = {}): CeilingZone => ({
  id: 'test_zone',
  room: 'living_dining',
  type: 'drop',
  thickness: 0.17,
  area: [0, 0, 1, 1],
  ...overrides,
});

test('ceilingFootprint mirrors concave fillets into the declared opening quadrant', () => {
  const footprint = ceilingFootprint(zone({
    concave_fillets: { sw: 0.10 },
    concave_fillets_open: { sw: 'nw' },
  }));
  assert.ok(footprint);
  assert.equal(pointInFootprint({ x: -0.02, z: 0.98 }, footprint), true, '镜像凹弧应填入 NW 开口');
  assert.equal(pointInFootprint({ x: 0.05, z: 1.05 }, footprint), false, '不得误填对侧 SE 象限');
});

test('ceilingFootprint rejects invalid or dangling mirrored-fillet declarations', () => {
  assert.equal(ceilingFootprint(zone({
    concave_fillets: { sw: 0.10 },
    concave_fillets_open: { sw: 'se' },
  })), undefined);
  assert.equal(ceilingFootprint(zone({
    concave_fillets_open: { sw: 'nw' },
  })), undefined);
});

test('ceilingFootprint accepts a narrow double-eyelid ledge strip with R160 concave arcs', () => {
  // 2026-12-24 餐厅双眼皮西条：40mm 宽、内缘弧 R160（与内框 R200 同心），
  // ne 镜像凹弧 + se 默认凹弧都只吃东长边，北/南短边是切点外延。
  const footprint = ceilingFootprint(zone({
    id: 'ceiling_dining_step_west',
    thickness: 0.03,
    bottom: 2.53,
    host_top: 2.56,
    edge_ledge: true,
    area: [8.0005, 2.0875, 8.0405, 4.26],
    concave_fillets: { ne: 0.16, se: 0.16 },
    concave_fillets_open: { ne: 'se' },
  }));
  assert.ok(footprint, '窄 ledge 条不得被边预算误杀');
  assert.equal(pointInFootprint({ x: 8.02, z: 3.0 }, footprint), true, '台阶直段内');
  assert.equal(pointInFootprint({ x: 8.10, z: 2.12 }, footprint), true, '西北弧段加料区内（弧外侧）');
  assert.equal(pointInFootprint({ x: 8.2005, z: 2.2475 }, footprint), false, '弧心在开口侧，不得填入');
  assert.equal(pointInFootprint({ x: 8.06, z: 4.24 }, footprint), true, '西南弧段加料区内（弧外侧）');
  assert.equal(pointInFootprint({ x: 8.2005, z: 4.10 }, footprint), false, '西南弧心在开口侧');
});
