import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ceilingFrameBodyOutline,
  ceilingFrameFootprint,
  ceilingFrameSegments,
  resolveCeilingFrame,
  type CeilingFrameSpec,
} from '../../shared/ceiling-frame.js';
import { ceilingFootprint, pointInFootprint } from '../../shared/mep-hvac-lint.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import type { CeilingZone } from '../../shared/types.js';

/**
 * 吊顶框实体守卫（2026-12-26 重构第 1 步）：只断言通用规则——轮廓合法、
 * 环带偏移不自交、带宽 >= 0、开孔在边内、双写对账——不钉具体数值/对象。
 * 夹具用任意合法框，逐项破坏一条规则验证 fail-closed。
 */

const validFrame = (): CeilingFrameSpec => ({
  contour: [1, 1, 4, 3],
  corner_radius: 0.2,
  bottom: 2.6,
  drop: 0.22,
  step: { width: 0.04, height: 0.03, fascia_proud: 0.01 },
  sides: {
    west: { width: 0.35, face: 'band' },
    north: { width: 0.2, face: 'band' },
    east: { width: 0, face: 'fascia', openings: [{ along: [1.6, 2.4] }] },
    south: { width: 0, face: 'flat' },
  },
});

test('合法框解算：外边界/台阶底/面积由轮廓派生', () => {
  const resolved = resolveCeilingFrame(validFrame());
  assert.deepEqual(resolved.outer, [0.65, 0.8, 4, 3]);
  assert.ok(Math.abs(resolved.stepBottom - 2.63) < 1e-9);
  assert.ok(resolved.bandAreaM2 > 0 && resolved.stepAreaM2 > 0);
  assert.ok(Math.abs(resolved.netAreaM2 - (resolved.bandAreaM2 + resolved.stepAreaM2)) < 1e-9);
  // 直角框（radius=0）同样合法，环带内偏移仍是直角矩形；全 ledge 时
  // 台阶环带面积 = 轮廓矩形 − 内偏矩形（四角不得重复计，2026-12-26
  // 第 4 步客厅 R0 框暴露的四角重叠多计在此钉规则）。
  const squareSpec: CeilingFrameSpec = {
    ...validFrame(), corner_radius: 0,
    sides: {
      west: { width: 0.35, face: 'band' }, north: { width: 0, face: 'flat' },
      east: { width: 0.35, face: 'band' }, south: { width: 0, face: 'flat' },
    },
  };
  const square = resolveCeilingFrame(squareSpec);
  const [sx1, sz1, sx2, sz2] = squareSpec.contour;
  const ring = (sx2 - sx1) * (sz2 - sz1)
    - (sx2 - sx1 - 2 * squareSpec.step!.width) * (sz2 - sz1 - 2 * squareSpec.step!.width);
  assert.ok(Math.abs(square.stepAreaM2 - ring) < 1e-9, `R0 环带 ${square.stepAreaM2} vs ${ring}`);
});

test('轮廓非法 fail-closed：半径超短边一半 / 轮廓退化', () => {
  assert.throws(() => resolveCeilingFrame({ ...validFrame(), corner_radius: 1.01 }), /轮廓自交/);
  assert.throws(() => resolveCeilingFrame({ ...validFrame(), contour: [1, 1, 1, 3] }), /contour/);
  assert.throws(() => resolveCeilingFrame({ ...validFrame(), corner_radius: -0.1 }), /不得为负/);
});

test('环带偏移不自交 fail-closed', () => {
  const wide = validFrame();
  wide.step = { width: 1.0, height: 0.03, fascia_proud: 0.01 };
  assert.throws(() => resolveCeilingFrame(wide), /自交|拓扑/);
  const overRadius = validFrame();
  overRadius.step = { width: 0.21, height: 0.03, fascia_proud: 0.01 };
  assert.throws(() => resolveCeilingFrame(overRadius), /拓扑/);
  const tall = validFrame();
  tall.step = { width: 0.04, height: 0.22, fascia_proud: 0.01 };
  assert.throws(() => resolveCeilingFrame(tall), /step\.height/);
});

test('带宽与读法规则 fail-closed', () => {
  const negative = validFrame();
  negative.sides.west = { width: -0.1, face: 'band' };
  assert.throws(() => resolveCeilingFrame(negative), /不得为负/);
  const fasciaWithWidth = validFrame();
  fasciaWithWidth.sides.east = { width: 0.1, face: 'fascia' };
  assert.throws(() => resolveCeilingFrame(fasciaWithWidth), /fascia/);
  const bandZero = validFrame();
  bandZero.sides.west = { width: 0, face: 'band' };
  assert.throws(() => resolveCeilingFrame(bandZero), /band/);
  const missingSide = validFrame();
  delete (missingSide.sides as Record<string, unknown>).south;
  assert.throws(() => resolveCeilingFrame(missingSide), /sides\.south/);
});

test('开孔规则 fail-closed：超边 / 重叠 / 非 fascia 边', () => {
  const outside = validFrame();
  outside.sides.east = { width: 0, face: 'fascia', openings: [{ along: [0.5, 1.5] }] };
  assert.throws(() => resolveCeilingFrame(outside), /超出该边范围/);
  const overlap = validFrame();
  overlap.sides.east = { width: 0, face: 'fascia', openings: [{ along: [1.4, 2.0] }, { along: [1.9, 2.5] }] };
  assert.throws(() => resolveCeilingFrame(overlap), /重叠/);
  const wrongFace = validFrame();
  wrongFace.sides.west = { width: 0.35, face: 'band', openings: [{ along: [1.5, 2.0] }] };
  assert.throws(() => resolveCeilingFrame(wrongFace), /openings/);
});

test('双写对账 fail-closed：area/thickness/bottom/host_top 与派生值不一致即抛', () => {
  const resolved = resolveCeilingFrame(validFrame());
  assert.doesNotThrow(() => resolveCeilingFrame(validFrame(), {
    area: resolved.outer, thickness: 0.22, bottom: 2.6, host_top: 2.82,
  }));
  assert.throws(() => resolveCeilingFrame(validFrame(), { area: [0, 0, 4, 3] }), /不一致/);
  assert.throws(() => resolveCeilingFrame(validFrame(), { thickness: 0.3 }), /不一致/);
  assert.throws(() => resolveCeilingFrame(validFrame(), { bottom: 2.5 }), /不一致/);
  assert.throws(() => resolveCeilingFrame(validFrame(), { host_top: 2.9 }), /不一致/);
});

test('schema 层 fail-closed：非法框与混声明在 parse 时抛', () => {
  // 配置形态：框边开孔不手写（第 2 步由设备舱派生注入），schema 探针剥掉夹具开孔。
  const configFrame = validFrame();
  delete configFrame.sides.east.openings;
  const zone = {
    id: 'frame_probe', room: 'living_dining', type: 'drop',
    thickness: 0.22, bottom: 2.6, host_top: 2.82, area: [0.65, 0.8, 4, 3],
    frame: configFrame,
  };
  assert.equal(parseCeilingZones(JSON.stringify([zone]))[0].id, 'frame_probe');
  const bad = { ...zone, frame: { ...configFrame, corner_radius: 2 } };
  assert.throws(() => parseCeilingZones(JSON.stringify([bad])), /frame/);
  const mixed = { ...zone, concave_fillets: { sw: 0.2 } };
  assert.throws(() => parseCeilingZones(JSON.stringify([mixed])), /混声明/);
  const typo = JSON.parse(JSON.stringify(zone));
  typo.frame.sides.west.widht = 0.35;
  assert.throws(() => parseCeilingZones(JSON.stringify([typo])));
});

test('轮廓分段：fascia 边与邻角非 ledge，其余段 ledge，整圈连续', () => {
  const segments = ceilingFrameSegments(validFrame());
  assert.equal(segments.length, 8);
  for (const segment of segments) {
    const touchesFascia = segment.sides.includes('east');
    assert.equal(segment.ledge, !touchesFascia, `${segment.kind}/${segment.sides.join('+')}`);
  }
  // 相邻段首尾相接（弧是轮廓转弯，不是补丁段）
  for (let i = 0; i < segments.length; i += 1) {
    const end = segments[i].outerPoints[segments[i].outerPoints.length - 1];
    const next = segments[(i + 1) % segments.length].outerPoints[0];
    assert.ok(Math.hypot(end.x - next.x, end.z - next.z) < 1e-9, `段 ${i} 与下一段断开`);
  }
});

test('footprint 是带体环面：开口内不在带内，带上在带内', () => {
  const zone: CeilingZone = {
    id: 'frame_probe', room: 'living_dining', type: 'drop',
    thickness: 0.22, bottom: 2.6, host_top: 2.82, area: [0.65, 0.8, 4, 3],
    frame: validFrame(),
  };
  const footprint = ceilingFootprint(zone);
  assert.ok(footprint);
  assert.equal(pointInFootprint({ x: 0.8, z: 2 }, footprint), true, '西带内');
  assert.equal(pointInFootprint({ x: 2.5, z: 0.9 }, footprint), true, '北带内');
  assert.equal(pointInFootprint({ x: 2.5, z: 2 }, footprint), false, '开口内不是吊顶带');
  assert.equal(pointInFootprint({ x: 3.97, z: 1.03 }, footprint), true, '东北弧角填料属带体');
  assert.deepEqual(ceilingFrameFootprint(validFrame()), footprint);
});

const validBody = (): CeilingFrameSpec => ({
  form: 'body',
  contour: [10, 4, 13, 5],
  corner_radius: 0,
  bottom: 2.5,
  drop: 0.385,
  wave: { edge: 'south', from: 0, to: 0.36, start: 2.1 },
  sides: {
    west: { width: 0, face: 'fascia' },
    north: { width: 0, face: 'flat' },
    east: { width: 0, face: 'flat' },
    south: { width: 0, face: 'fascia', openings: [{ along: [10.2, 11.15] }] },
  },
});

test('body 框：轮廓即实心体，波浪归轮廓，算量与旧矩形/wave 口径一致', () => {
  const resolved = resolveCeilingFrame(validBody());
  assert.equal(resolved.form, 'body');
  assert.deepEqual(resolved.outer, [10, 4, 13, 5]);
  assert.equal(resolved.stepAreaM2, 0);
  // 净面积 = 包围矩形 − 波浪缩进带（直段 from=0 + 波浪段平均缩进）
  const expectedNet = 3 * 1 - 0.9 * (0 + 0.36) / 2;
  assert.ok(Math.abs(resolved.netAreaM2 - expectedNet) < 1e-9);
  assert.ok(Math.abs(resolved.expandedAreaM2 - (resolved.netAreaM2 + resolved.contourPerimeterM * 0.385)) < 1e-9);
  assert.equal(resolved.bandLinearM, 3);
  const outline = ceilingFrameBodyOutline(validBody());
  assert.ok(outline.some((pt) => Math.abs(pt.x - 12.1) < 1e-9 && Math.abs(pt.z - 5) < 1e-9), '波浪西端点在直边上');
  assert.ok(outline.some((pt) => Math.abs(pt.x - 13) < 1e-9 && Math.abs(pt.z - 4.64) < 1e-9), '波浪东端点收进 to');
  assert.deepEqual(ceilingFrameFootprint(validBody()), outline);
});

test('body 框非法声明 fail-closed：step/带宽/band 读法/骑弧开孔/波浪吃穿', () => {
  assert.throws(() => resolveCeilingFrame({ ...validBody(), step: { width: 0.04, height: 0.03 } }), /无台阶/);
  const wide = validBody(); wide.sides.south = { width: 0.1, face: 'fascia' };
  assert.throws(() => resolveCeilingFrame(wide), /必须为 0/);
  const band = validBody(); band.sides.south = { width: 0, face: 'band' };
  assert.throws(() => resolveCeilingFrame(band), /fascia\/flat/);
  const rideArc = validBody(); rideArc.sides.south = { width: 0, face: 'fascia', openings: [{ along: [11.9, 12.6] }] };
  assert.throws(() => resolveCeilingFrame(rideArc), /波浪弧段不得开孔/);
  assert.throws(() => resolveCeilingFrame({ ...validBody(), wave: { edge: 'south', from: 0, to: 1, start: 2.1 } }), /吃穿|非法/);
  assert.throws(() => resolveCeilingFrame({ ...validBody(), corner_radius: 0.1 }), /corner_radius 必须为 0/);
  assert.throws(() => resolveCeilingFrame({ ...validFrame(), wave: { edge: 'south', from: 0, to: 0.2 } }), /ring 框不得声明 wave/);
});
