/**
 * shared/wall-faces.ts 单元测试（2026-11-29 阶段 1，任务书第 4 项）。
 *
 * 覆盖：五种 line_datum 的 centerOffset / faceDistance；thickness 缺失（非 suppressed）
 * 抛错；≤ 0 / 非有限数抛错；face:* 用在斜墙段上抛错（assertFaceDatumOnAxis 与
 * faceDistance 的 axis=null 拒绝）；问不存在的面抛错；suppressed 墙豁免（thickness /
 * line_datum 可缺省，按零厚线计）。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertFaceDatumOnAxis,
  centerOffsetVector,
  faceDistance,
  wallFaces,
  wallSegmentAxis,
} from '../../shared/wall-faces.js';

const EPS = 1e-12;

function closeTo(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < EPS, `expected ${actual} ≈ ${expected}`);
}

describe('wallFaces', () => {
  it('centerline：thickness 原样返回，centerOffset = 0', () => {
    assert.deepEqual(wallFaces({ id: 'w', thickness: 0.12, line_datum: 'centerline' }), { thickness: 0.12, centerOffset: 0 });
    assert.deepEqual(wallFaces({ id: 'w', thickness: 0.3, line_datum: 'centerline' }), { thickness: 0.3, centerOffset: 0 });
  });

  it('face:east → centerOffset −t/2（墙在线西侧）；face:west → +t/2', () => {
    closeTo(wallFaces({ id: 'w', thickness: 0.12, line_datum: 'face:east' }).centerOffset, -0.06);
    closeTo(wallFaces({ id: 'w', thickness: 0.12, line_datum: 'face:west' }).centerOffset, 0.06);
    closeTo(wallFaces({ id: 'w', thickness: 0.3, line_datum: 'face:east' }).centerOffset, -0.15);
    closeTo(wallFaces({ id: 'w', thickness: 0.3, line_datum: 'face:west' }).centerOffset, 0.15);
  });

  it('face:south → centerOffset −t/2（墙在线北侧）；face:north → +t/2', () => {
    closeTo(wallFaces({ id: 'w', thickness: 0.12, line_datum: 'face:south' }).centerOffset, -0.06);
    closeTo(wallFaces({ id: 'w', thickness: 0.12, line_datum: 'face:north' }).centerOffset, 0.06);
  });

  it('centerOffsetVector：face:* 的偏移落在对应轴（east/west 沿 x、north/south 沿 z）；centerline 为零向量', () => {
    assert.deepEqual(centerOffsetVector({ id: 'w', thickness: 0.12, line_datum: 'face:east' }), { x: -0.06, z: 0 });
    assert.deepEqual(centerOffsetVector({ id: 'w', thickness: 0.12, line_datum: 'face:west' }), { x: 0.06, z: 0 });
    assert.deepEqual(centerOffsetVector({ id: 'w', thickness: 0.12, line_datum: 'face:south' }), { x: 0, z: -0.06 });
    assert.deepEqual(centerOffsetVector({ id: 'w', thickness: 0.12, line_datum: 'face:north' }), { x: 0, z: 0.06 });
    assert.deepEqual(centerOffsetVector({ id: 'w', thickness: 0.12, line_datum: 'centerline' }), { x: 0, z: 0 });
  });

  it('thickness 缺失且非 suppressed 抛错（错误带墙 id，不许兜底 0.12）', () => {
    assert.throws(() => wallFaces({ id: 'w_missing', line_datum: 'centerline' }), /墙 w_missing 缺 thickness 声明/);
    assert.throws(() => wallFaces({ line_datum: 'centerline' }), /缺 thickness 声明/);
  });

  it('thickness ≤ 0 或非有限数抛错（suppressed 与否一律）', () => {
    assert.throws(() => wallFaces({ id: 'w', thickness: 0, line_datum: 'centerline' }), /thickness=0 非法/);
    assert.throws(() => wallFaces({ id: 'w', thickness: -0.12, line_datum: 'centerline' }), /thickness=-0.12 非法/);
    assert.throws(() => wallFaces({ id: 'w', thickness: Number.POSITIVE_INFINITY, line_datum: 'centerline' }), /非.*有限数|非法/);
    assert.throws(() => wallFaces({ id: 'w', thickness: Number.NaN, line_datum: 'centerline' }), /非法/);
    // suppressed 墙显式声明了非法值同样拒绝（豁免只是「可缺省」，不是「可乱写」）。
    assert.throws(() => wallFaces({ id: 'w_s', thickness: -1, line_datum: 'centerline', suppressed: { reason: 'r' } }), /非法/);
  });

  it('line_datum 缺失且非 suppressed 抛错；非法枚举值抛错', () => {
    assert.throws(() => wallFaces({ id: 'w', thickness: 0.12 }), /墙 w 缺 line_datum 声明/);
    assert.throws(() => wallFaces({ id: 'w', thickness: 0.12, line_datum: 'middle' as never }), /line_datum=middle 非法/);
  });

  it('suppressed 墙豁免：thickness/line_datum 可缺省（零厚线计），声明了则按声明值', () => {
    assert.deepEqual(wallFaces({ id: 'w_glass', suppressed: { reason: 'r', replacement: 'curtain' } }), { thickness: 0, centerOffset: 0 });
    assert.deepEqual(
      wallFaces({ id: 'w_glass', thickness: 0.12, line_datum: 'centerline', suppressed: { reason: 'r' } }),
      { thickness: 0.12, centerOffset: 0 },
    );
  });
});

describe('faceDistance', () => {
  const ewWall = { id: 'w_ew', thickness: 0.12, line_datum: 'centerline' as const };
  const nsWall = { id: 'w_ns', thickness: 0.12, line_datum: 'centerline' as const };

  it('centerline 两面都是 t/2（任一方位同值；axis 为 null 也合法——答案与轴无关）', () => {
    closeTo(faceDistance(ewWall, 'north', 'ew'), 0.06);
    closeTo(faceDistance(ewWall, 'south', 'ew'), 0.06);
    closeTo(faceDistance(nsWall, 'east', 'ns'), 0.06);
    closeTo(faceDistance(nsWall, 'west', 'ns'), 0.06);
    // 弧墙斜弦段：轴向判不出（null），centerline 照常解。
    closeTo(faceDistance(ewWall, 'north', null), 0.06);
  });

  it('face:east：东面 0、西面 t；问南北面抛错（南北向墙没有该面）', () => {
    const wall = { id: 'w_e', thickness: 0.12, line_datum: 'face:east' as const };
    closeTo(faceDistance(wall, 'east', 'ns'), 0);
    closeTo(faceDistance(wall, 'west', 'ns'), 0.12);
    assert.throws(() => faceDistance(wall, 'north', 'ns'), /没有 north 面/);
    assert.throws(() => faceDistance(wall, 'south', 'ns'), /没有 south 面/);
  });

  it('face:south：南面 0、北面 t；问东西面抛错', () => {
    const wall = { id: 'w_s', thickness: 0.12, line_datum: 'face:south' as const };
    closeTo(faceDistance(wall, 'south', 'ew'), 0);
    closeTo(faceDistance(wall, 'north', 'ew'), 0.12);
    assert.throws(() => faceDistance(wall, 'east', 'ew'), /没有 east 面/);
    assert.throws(() => faceDistance(wall, 'west', 'ew'), /没有 west 面/);
  });

  it('face:west / face:north 同构（声明面 0、对面 t）', () => {
    closeTo(faceDistance({ id: 'w', thickness: 0.24, line_datum: 'face:west' }, 'west', 'ns'), 0);
    closeTo(faceDistance({ id: 'w', thickness: 0.24, line_datum: 'face:west' }, 'east', 'ns'), 0.24);
    closeTo(faceDistance({ id: 'w', thickness: 0.24, line_datum: 'face:north' }, 'north', 'ew'), 0);
    closeTo(faceDistance({ id: 'w', thickness: 0.24, line_datum: 'face:north' }, 'south', 'ew'), 0.24);
  });

  it('face:* datum 方向与墙轴向不一致抛错（face:east 用在东西向墙上）', () => {
    const wall = { id: 'w_bad', thickness: 0.12, line_datum: 'face:east' as const };
    assert.throws(() => faceDistance(wall, 'east', 'ew'), /line_datum=face:east 与墙轴向 ew 不一致/);
    assert.throws(() => faceDistance({ id: 'w', thickness: 0.12, line_datum: 'face:north' }, 'north', 'ns'), /与墙轴向 ns 不一致/);
  });

  it('face:* 配判不出轴的斜墙段（axis=null）抛错', () => {
    const wall = { id: 'w_diag', thickness: 0.12, line_datum: 'face:east' as const };
    assert.throws(() => faceDistance(wall, 'east', null), /用在斜墙段上/);
  });

  it('thickness 缺失（非 suppressed）抛错；suppressed 豁免按零厚计', () => {
    assert.throws(() => faceDistance({ id: 'w', line_datum: 'centerline' }, 'north', 'ew'), /缺 thickness 声明/);
    closeTo(faceDistance({ id: 'w', suppressed: { reason: 'r' }, line_datum: 'centerline' }, 'north', 'ew'), 0);
    closeTo(faceDistance({ id: 'w', suppressed: { reason: 'r' } }, 'east', 'ns'), 0);
  });
});

describe('wallSegmentAxis / assertFaceDatumOnAxis', () => {
  it('|dx| < 1e-6 → ns；|dz| < 1e-6 → ew；斜段 → null', () => {
    assert.equal(wallSegmentAxis({ x1: 2, z1: 0, x2: 2, z2: 5 }), 'ns');
    assert.equal(wallSegmentAxis({ x1: 0, z1: 3, x2: 9, z2: 3 }), 'ew');
    assert.equal(wallSegmentAxis({ x1: 0, z1: 0, x2: 0.5, z2: 0.05 }), null);
    assert.equal(wallSegmentAxis({ x1: 0, z1: 0, x2: 0, z2: 5 + 1e-7 }), 'ns');
  });

  it('face:* 用在轴线对齐段上放行；用在斜墙段上抛错（解析层校验）', () => {
    assert.doesNotThrow(() => assertFaceDatumOnAxis({ id: 'w', thickness: 0.12, line_datum: 'face:east' }, { x1: 0, z1: 0, x2: 0, z2: 3 }));
    assert.doesNotThrow(() => assertFaceDatumOnAxis({ id: 'w', thickness: 0.12, line_datum: 'face:south' }, { x1: 0, z1: 0, x2: 3, z2: 0 }));
    assert.throws(
      () => assertFaceDatumOnAxis({ id: 'w_diag', thickness: 0.12, line_datum: 'face:east' }, { x1: 0, z1: 0, x2: 3, z2: 1 }),
      /face:east 用在斜墙段上|斜墙段|轴向判不出/,
    );
  });

  it('face:* 方向与墙轴不一致抛错（解析层校验）', () => {
    assert.throws(
      () => assertFaceDatumOnAxis({ id: 'w', thickness: 0.12, line_datum: 'face:east' }, { x1: 0, z1: 0, x2: 3, z2: 0 }),
      /line_datum=face:east 与墙轴向 ew 不一致/,
    );
    assert.throws(
      () => assertFaceDatumOnAxis({ id: 'w', thickness: 0.12, line_datum: 'face:north' }, { x1: 0, z1: 0, x2: 0, z2: 3 }),
      /line_datum=face:north 与墙轴向 ns 不一致/,
    );
  });

  it('centerline 与缺声明（suppressed 豁免）不在此校验', () => {
    assert.doesNotThrow(() => assertFaceDatumOnAxis({ id: 'w', thickness: 0.12, line_datum: 'centerline' }, { x1: 0, z1: 0, x2: 3, z2: 1 }));
    assert.doesNotThrow(() => assertFaceDatumOnAxis({ id: 'w_s', suppressed: { reason: 'r' } }, { x1: 0, z1: 0, x2: 3, z2: 1 }));
  });
});
