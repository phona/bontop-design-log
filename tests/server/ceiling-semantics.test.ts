import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { materializeCeilingBays, resolveCeilingBays } from '../../shared/ceiling-bay.js';
import { resolveCeilingFrame } from '../../shared/ceiling-frame.js';
import { ceilingFrameReadingSummary, interpretCeilingFrameSides } from '../../shared/ceiling-semantics.js';
import { computeCeilingTakeoff } from '../../shared/ceiling-takeoff.js';
import { CeilingZonesSchema, parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { load as parseYaml } from 'js-yaml';
import type { CeilingZone } from '../../shared/types.js';

/**
 * 语义解释层守卫（2026-12-26 重构第 3 步）：边带读法随内容切换——
 * 有风口读空调立面、无风口读双眼皮边吊；几何同一份。只断言读法规则
 * 与切换关系，不钉具体房间数值。
 */

test('现配置：东边有风口读空调立面，西/北读双眼皮，南读平顶面', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const frame = zones.find((z) => z.id === 'ceiling_dining_frame')!;
  const readings = interpretCeilingFrameSides(frame, resolveCeilingBays(zones));
  assert.equal(readings.east.kind, 'ac_fascia');
  assert.equal(readings.east.stepLine, 'louver_lower_frame');
  assert.ok(readings.east.openingTerminals.length > 0);
  assert.equal(readings.west.kind, 'double_eyelid_band');
  assert.equal(readings.north.kind, 'double_eyelid_band');
  assert.equal(readings.south.kind, 'flat_ceiling_face');
  assert.match(ceilingFrameReadingSummary(frame, resolveCeilingBays(zones)), /东边空调立面/);
});

test('算量按解释出：takeoff 框 sides 读法与解释层一致', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const takeoff = computeCeilingTakeoff(zones);
  const frameEntry = takeoff.zones.find((z) => z.id === 'ceiling_dining_frame')!;
  assert.equal(frameEntry.frame!.sides.east.kind, 'ac_fascia');
  assert.equal(frameEntry.frame!.sides.west.kind, 'double_eyelid_band');
});

test('42 移出试算（不落盘）：东边自动读回双眼皮边吊，框几何不变', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const frameBefore = zones.find((z) => z.id === 'ceiling_dining_frame')!;
  const resolvedBefore = resolveCeilingFrame(frameBefore.frame!, frameBefore);

  // 试算：42 舱移出（删舱声明，内机随之不在舱内），其余声明不动。
  // 从未物化的配置声明出发（物化产物里的开孔是派生注入，删舱后残留
  // 开孔会被物化判为手写坐标 fail-closed——那是防 stale 的正确行为）。
  const declared = CeilingZonesSchema.parse(
    parseYaml(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
  ) as CeilingZone[];
  const trial = declared.map((zone) => {
    if (!zone.bay || zone.bay.unit.ref !== 'ac_dining') return zone;
    const { bay: _removed, ...rest } = zone;
    return rest;
  });
  const materialized = materializeCeilingBays(trial);
  const frameAfter = materialized.find((z) => z.id === 'ceiling_dining_frame')!;
  const readings = interpretCeilingFrameSides(frameAfter, resolveCeilingBays(materialized));
  assert.equal(readings.east.kind, 'double_eyelid_band');
  assert.equal(readings.east.stepLine, 'continuous_fascia_line');
  assert.deepEqual(readings.east.openingTerminals, []);
  assert.match(readings.east.label, /双眼皮边吊/);

  // 几何不变：轮廓/外边界/带体面积/延长米逐项相等（台阶线由开孔段
  // 承接变整段连续，stepArea 相应回补开孔段线条——语义切换的量差显形）。
  const resolvedAfter = resolveCeilingFrame(frameAfter.frame!, frameAfter);
  assert.deepEqual(resolvedAfter.contour, resolvedBefore.contour);
  assert.deepEqual(resolvedAfter.outer, resolvedBefore.outer);
  assert.equal(resolvedAfter.bandAreaM2, resolvedBefore.bandAreaM2);
  assert.equal(resolvedAfter.bandLinearM, resolvedBefore.bandLinearM);
  assert.ok(resolvedAfter.stepAreaM2 > resolvedBefore.stepAreaM2);
  assert.equal(frameAfter.frame!.sides.east.openings, undefined);
});

test('无框分区解释 fail-closed', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const plain = zones.find((z) => !z.frame && z.area)!;
  assert.throws(() => interpretCeilingFrameSides(plain), /不是框实体/);
});

test('客厅框读法：东/西双眼皮、北平顶面带邻舱百叶、南平顶面', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const frame = zones.find((z) => z.id === 'ceiling_living_frame')!;
  const readings = interpretCeilingFrameSides(frame, resolveCeilingBays(zones));
  assert.equal(readings.west.kind, 'double_eyelid_band');
  assert.equal(readings.east.kind, 'double_eyelid_band');
  // 北边 flat 背后是 71 设备横带：百叶开孔在邻舱立面上，台阶 ledge 连续，
  // 不读作空调立面（开孔不注入框边），但终端被点名。
  assert.equal(readings.north.kind, 'flat_ceiling_face');
  assert.equal(readings.north.stepLine, 'continuous_ledge');
  assert.ok(readings.north.openingTerminals.length > 0);
  assert.equal(frame.frame!.sides.north.openings, undefined);
  assert.equal(readings.south.kind, 'flat_ceiling_face');
  assert.deepEqual(readings.south.openingTerminals, []);
});
