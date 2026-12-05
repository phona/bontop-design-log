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
