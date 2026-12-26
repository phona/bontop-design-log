import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import test from 'node:test';
import { resolveLayout } from '../../server/layout-resolver.js';
import {
  assertDoorLeafSize,
  finishedDoorCut,
  foldingDoorLeafWidths,
  finishedDoorOpenings,
  finishedStateWall,
  openingAlongWall,
  openingSourceSegment,
} from '../../shared/door-swing.js';
import type { PlanOpeningInput, PlanWallInput } from '../../shared/plan/floor-plan.js';
import type { PaintWallInput } from '../../shared/paint-scope.js';
import type { ResolvedOpening } from '../../shared/types.js';
import { openingsAlongWall } from '../../shared/wall-segments.js';

/** 完成状态洞口换算的唯一实现：3D 私有函数上提后，行为与既有出网逐位相同。 */

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label} 应为 ${expected}，实际 ${actual}`);
}

const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);

test('真实配置六樘成品门（主卫只声明门扇高）：投影后的宽、中心、高逐个钉值，且等于 finishedDoorCut 换算', () => {
  const expected: Record<string, { x: number; z: number; width: number; height: number }> = {
    // 2026-12-24 全标准尺寸：卧室门扇850×2100（切口宽900、高2150；d_bese原始宽885裁齐）、
    // 客卫门扇800×2040（切口850×2090）。切口合页侧贴毛坯边、锁侧外扩50、顶=门扇高+50。
    d_mb: { x: 4.2654, z: 4.6925, width: 0.9, height: 2.15 },
    d_bnw: { x: 5.2355, z: 4.0525, width: 0.9, height: 2.15 },
    d_bese: { x: 13.4704, z: 4.8725, width: 0.885, height: 2.15 },
    d_study: { x: 6.6104, z: 5.315, width: 0.9, height: 2.15 }, // 2026-12-15 合页改东端：完成切口 x[6.1604,7.0604]、中心 6.6104
    d_gbath: { x: 6.2404, z: 4.0975, width: 0.85, height: 2.09 },
  };
  for (const [id, dims] of Object.entries(expected)) {
    const wall = realLayout.walls.find((candidate) => candidate.openings?.some((opening) => opening.id === id));
    assert.ok(wall, `${id} 应有宿主墙`);
    const opening = wall.openings!.find((candidate) => candidate.id === id)!;
    const source = openingSourceSegment(wall, opening);
    const cut = finishedDoorCut(source, opening);
    const along = openingAlongWall(source, opening);
    assert.ok(cut && along, `${id} 切口与沿墙投影应可解`);
    const finished = finishedDoorOpenings(wall).find((candidate) => candidate.id === id)!;
    near(finished.width, cut.to - cut.from, `${id} 宽 = 切口宽`);
    near(finished.height, cut.top - (opening.sill ?? 0), `${id} 高 = 切口高`);
    near(finished.x, source.x1 + along.ux * ((cut.from + cut.to) / 2), `${id} 中心 x = 切口中心投影`);
    near(finished.z, source.z1 + along.uz * ((cut.from + cut.to) / 2), `${id} 中心 z = 切口中心投影`);
    near(finished.x, dims.x, `${id} 钉值 x`);
    near(finished.z, dims.z, `${id} 钉值 z`);
    near(finished.width, dims.width, `${id} 钉值宽`);
    near(finished.height, dims.height, `${id} 钉值高`);
  }
});

test('未声明 door_leaf_* 的洞口原样返回；窗、推拉门、垭口即使带字段也不改写', () => {
  const openings: ResolvedOpening[] = [
    { id: 'd_plain', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, room: 'r', swing: 'inward', hinge: 'start' },
    { id: 'win_probe', type: 'window', x: 1.5, z: 0, width: 1.2, height: 1.5, sill: 0.8, door_leaf_width: 0.8, door_leaf_height: 2.0 },
    { id: 'sliding_probe', type: 'sliding_door', x: 1.5, z: 0, width: 1.4, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0 },
    { id: 'cased_probe', type: 'cased_opening', x: 1.5, z: 0, width: 1.6, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0 },
  ];
  const wall = { x1: 0, z1: 0, x2: 3, z2: 0, openings };
  const result = finishedDoorOpenings(wall);
  assert.deepEqual(result, openings);
  for (let index = 0; index < openings.length; index++) assert.strictEqual(result[index], openings[index], `${openings[index].id} 应保留原对象`);
});

test('成品门换算保留 sill、room、swing、hinge 等其余字段', () => {
  const opening: ResolvedOpening = {
    id: 'd_sill_probe', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, sill: 0.2,
    room: 'r', swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const [finished] = finishedDoorOpenings({ x1: 0, z1: 0, x2: 3, z2: 0, openings: [opening] });
  const { x, width, height, ...rest } = finished;
  const { x: rawX, width: rawWidth, height: rawHeight, ...rawRest } = opening;
  assert.deepEqual(rest, rawRest, '其余字段应逐字段原样保留');
  near(x, 1.475, '切口中心 x');
  near(width, 0.85, '切口宽');
  near(height, 2.05, '切口高');
  assert.equal(rawX, 1.5, '原洞口中心不得被改写');
  assert.equal(rawWidth, 0.9, '原毛坯宽不得被改写');
  assert.equal(rawHeight, 2.1, '原毛坯高不得被改写');
});

test('折线墙取洞口所在 segments 源段，不拿主线代替', () => {
  const first = { x1: 0, z1: 0, x2: 1, z2: 0 };
  const second = { x1: 1, z1: 0, x2: 1, z2: 3 };
  const opening: ResolvedOpening = {
    id: 'd_segment_probe', type: 'door', x: 1, z: 2, width: 0.9, height: 2.1,
    swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const wall = { x1: 0, z1: 0, x2: 10, z2: 0, segments: [first, second], openings: [opening] };
  assert.strictEqual(openingSourceSegment(wall, opening), second, '应返回洞口所在的第二源段');
  const [finished] = finishedDoorOpenings(wall);
  near(finished.x, 1, '折线源段切口中心 x');
  near(finished.z, 1.975, '折线源段切口中心 z');
  near(finished.width, 0.85, '折线源段切口宽');
  near(finished.height, 2.05, '折线源段切口高');
});

test('墙零长度时 finishedDoorOpenings 原样返回，openingSourceSegment 仍取墙自身', () => {
  const opening: ResolvedOpening = {
    id: 'd_zero_probe', type: 'door', x: 2, z: 2, width: 0.9, height: 2.1,
    door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const wall = { x1: 2, z1: 2, x2: 2, z2: 2, openings: [opening] };
  assert.strictEqual(openingSourceSegment(wall, opening), wall);
  assert.strictEqual(finishedDoorOpenings(wall)[0], opening, '退化墙不可发明切口');
});

test('洞口不在任何一段上时 openingSourceSegment 抛错，不兜底到第一段（2026-12-07 独立评审）', () => {
  const opening: ResolvedOpening = {
    id: 'd_off', type: 'door', x: 1.2, z: 2.2, width: 0.9, height: 2.1,
    swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const wall = {
    id: 'w_poly', x1: 0, z1: 0, x2: 1, z2: 3,
    segments: [{ x1: 0, z1: 0, x2: 1, z2: 0 }, { x1: 1, z1: 0, x2: 1, z2: 3 }],
    openings: [opening],
  };
  // 旧实现兜底到第一段，完成切口被算成 x=1.175、z=0：声明 z=2.2 被静默挪走且无诊断。
  assert.throws(() => openingSourceSegment(wall, opening), /d_off[\s\S]*w_poly[\s\S]*拒绝把它投影到别的墙段/);
  assert.throws(() => finishedDoorOpenings(wall), /d_off/, '完成切口不得落到别的段上');
  assert.throws(() => finishedStateWall(wall), /d_off/, '整墙入口同样拒绝');
  // 与某段共线但超出段端：洞口在墙的延长线上、不在墙上，同样拒绝。
  assert.throws(() => openingSourceSegment(wall, { ...opening, id: 'd_beyond', x: 1, z: 3.5 }), /d_beyond/);
  // 零长度墙：洞口不在墙点上也是错，不再对任意洞口放行。
  assert.throws(() => openingSourceSegment({ x1: 2, z1: 2, x2: 2, z2: 2 }, { ...opening, id: 'd_zero_off', x: 2.2, z: 2 }), /d_zero_off/);
  // 段端 0.01m 内的浮点误差照常放行。
  assert.strictEqual(openingSourceSegment(wall, { ...opening, x: 1, z: 3.005 }), wall.segments[1]);
});

test('finishedStateWall 保留墙与洞口类型，整墙入口按完成状态切洞且不改原墙', () => {
  const opening: PlanOpeningInput = {
    id: 'd_plan_probe', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1,
    room: 'r', swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0,
  };
  const wall: PlanWallInput = {
    id: 'w_plan_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline', openings: [opening],
  };
  const state: PlanWallInput = finishedStateWall(wall);
  assert.notStrictEqual(state, wall);
  assert.notStrictEqual(state.openings, wall.openings);
  assert.equal(state.id, wall.id);
  assert.equal(state.thickness, wall.thickness);
  assert.equal(state.line_datum, wall.line_datum);
  assert.strictEqual(wall.openings![0], opening);
  assert.equal(opening.width, 0.9, '原墙仍是毛坯口径');
  const roughSpan = openingsAlongWall(wall)[0];
  near(roughSpan.from, 1.05, '毛坯区间 from');
  near(roughSpan.to, 1.95, '毛坯区间 to');
  near(roughSpan.top, 2.1, '毛坯洞顶');
  const finishedSpan = openingsAlongWall(state)[0];
  near(finishedSpan.from, 1.05, '完成区间 from');
  near(finishedSpan.to, 1.9, '完成区间 to');
  near(finishedSpan.top, 2.05, '完成洞顶');

  // 编译期契约：涂装墙输入的必填 openings 与更窄的洞口类型不能被 widening 成别的东西。
  const paintWall: PaintWallInput = { id: 'w_paint_probe', x1: 0, z1: 0, x2: 3, z2: 0, openings: [opening] };
  const paintState: PaintWallInput = finishedStateWall(paintWall);
  assert.equal(paintState.openings[0].id, opening.id);
});

test('主卫三七折叠门：真实配置分扇 237/553、解析透传，非法比例 fail-closed', () => {
  const wall = realLayout.walls.find((candidate) => candidate.openings?.some((opening) => opening.id === 'd_mbath'));
  assert.ok(wall, 'd_mbath 应有宿主墙');
  const opening = wall.openings!.find((candidate) => candidate.id === 'd_mbath')!;
  assert.equal(opening.door_style, 'folding_37');
  assert.equal(opening.door_fold_small_ratio, 0.3);
  const widths = foldingDoorLeafWidths(opening);
  assert.ok(widths);
  near(widths.small, 0.237, '小扇宽');
  near(widths.big, 0.553, '大扇宽');
  near(widths.total, 0.79, '成品总宽（毛坯占位）');
  assert.equal(foldingDoorLeafWidths({ width: 0.8 }), null, '普通平开不分扇');
  assert.throws(
    () => assertDoorLeafSize({ id: 'd_probe', type: 'door', width: 0.79, height: 2.45, door_style: 'folding_37', door_fold_small_ratio: 0.6 }),
    /door_fold_small_ratio/,
  );
  assert.throws(
    () => assertDoorLeafSize({ id: 'd_probe', type: 'door', width: 0.79, height: 2.45, door_fold_small_ratio: 0.3 }),
    /only applies/,
  );
});
