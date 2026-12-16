import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRuntimePenetration } from '../../shared/penetration/rules.js';
import { validateFurnitureOpenings } from '../../shared/penetration/openings.js';
import { validateFurnitureClearance } from '../../shared/penetration/clearance.js';
import type { RuntimeSpatialObject } from '../../shared/spatial-validation.js';
import type { ResolvedWall } from '../../shared/types.js';
import type { BoxEntry } from '../../shared/penetration/scene.js';

const box = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number) => ({ minX, maxX, minY, maxY, minZ, maxZ });
const wall: RuntimeSpatialObject = {
  id: 'w_ent_west', type: 'wall', box: box(10.8655, 11.1055, 0, 2.91, 0, 2),
  segment: { id: 'w_ent_west', wallId: 'w_ent_west', x1: 10.9855, z1: 0, x2: 10.9855, z2: 2 }, thickness: 0.24,
};
const ceiling: RuntimeSpatialObject = { id: 'ceiling:ceiling_kitchen', type: 'ceiling', box: box(7.2, 10.8, 2.5, 2.8, 0, 1.345) };

test('结构声明件贴/侵入墙体代理时不报 furniture_wall_collision', () => {
  const structural: RuntimeSpatialObject = { id: 'kitchen.flue_box', type: 'masonry_wrap', collisionRole: 'structural', box: box(10.8, 11.1, 0, 2.91, 0.89, 1.345) };
  const issues = validateRuntimePenetration({ furniture: [structural], walls: [wall] });
  assert.equal(issues.some((issue) => issue.code === 'furniture_wall_collision'), false);
  const ordinary = { ...structural, id: 'ordinary', type: 'cabinet', collisionRole: undefined };
  assert.ok(validateRuntimePenetration({ furniture: [ordinary], walls: [wall] }).some((issue) => issue.code === 'furniture_wall_collision'));
});

test('结构声明件穿过吊顶区时不报 furniture_ceiling_collision', () => {
  const structural: RuntimeSpatialObject = { id: 'kitchen.flue_shaft', type: 'flue_shaft', collisionRole: 'structural', box: box(10.4565, 10.8655, 0, 2.91, 0.975, 1.345) };
  const issues = validateRuntimePenetration({ furniture: [structural], ceilings: [ceiling] });
  assert.equal(issues.some((issue) => issue.code === 'furniture_ceiling_collision'), false);
});

test('普通家具穿过吊顶区仍报 furniture_ceiling_collision', () => {
  const ordinary: RuntimeSpatialObject = { id: 'ordinary', type: 'cabinet', box: box(10.4565, 10.8655, 0, 2.91, 0.975, 1.345) };
  assert.ok(validateRuntimePenetration({ furniture: [ordinary], ceilings: [ceiling] }).some((issue) => issue.code === 'furniture_ceiling_collision'));
});

test('普通家具与井体包络相交仍报家具对家具碰撞', () => {
  const shaft: RuntimeSpatialObject = { id: 'kitchen.flue_shaft', type: 'flue_shaft', collisionRole: 'structural', box: box(10.4565, 10.8655, 0, 2.91, 0.975, 1.345) };
  const ordinary: RuntimeSpatialObject = { id: 'ordinary', type: 'cabinet', box: box(10.3, 10.7, 0, 0.89, 0.8, 1.2) };
  assert.ok(validateRuntimePenetration({ furniture: [shaft, ordinary] }).some((issue) => issue.code === 'furniture_furniture_collision'));
});

test('包管西面与门洞东边缘齐平不挡门；西移 20mm 伸进洞口必须报', () => {
  const openingWall: ResolvedWall = {
    id: 'w_kit_south', x1: 7.4, z1: 1.4475, x2: 10.9855, z2: 1.4475, thickness: 0.205, line_datum: 'centerline', height: 2.91,
    openings: [{ id: 'kitchen_dining_sliding_door', type: 'pocket_door', x: 8.893, z: 1.4475, width: 2.785, height: 2.555, sill: 0 }],
  };
  const wrap = (minX: number): BoxEntry => ({ entity: 'kitchen.flue_box', type: 'masonry_wrap', collisionRole: 'structural', box: box(minX, 10.8655, 0, 2.91, 0.89, 1.345) });
  assert.deepEqual(validateFurnitureOpenings({ walls: [openingWall], furniture: [wrap(10.2855)], source: 'fixture' }), []);
  assert.ok(validateFurnitureOpenings({ walls: [openingWall], furniture: [wrap(10.2655)], source: 'fixture' }).some((issue) => issue.code === 'pen.furniture.opening_blocked'));
});

test('普通家具穿入吊顶装饰缝仍报；仅 ceilingContact=finish 的吊柜带顶接触不报', () => {
  const seam: RuntimeSpatialObject = { id: 'ceiling:ceiling_kitchen:seam', type: 'ceiling', partId: 'buckle-seam', box: box(10.3705, 10.8655, 2.4985, 2.5005, -0.215, 0.85) };
  const ordinary: RuntimeSpatialObject = { id: 'ordinary', type: 'cabinet', box: box(10.3705, 10.8655, 2.49, 2.51, -0.215, 0.85) };
  assert.ok(validateRuntimePenetration({ furniture: [ordinary], ceilings: [seam] }).some((issue) => issue.code === 'furniture_ceiling_collision'));
  // 2026-12-16 装饰罩退场，改烟机吊柜带 kitchen.cabinet_hood_band（cabinet_base，顶 2.50 抵吊顶完成面）。
  const band: RuntimeSpatialObject = { id: 'kitchen.cabinet_hood_band', type: 'cabinet_base', ceilingContact: 'finish', box: box(10.3705, 10.8655, 1.923, 2.5, -0.215, 0.85) };
  assert.equal(validateRuntimePenetration({ furniture: [band], ceilings: [seam] }).some((issue) => issue.code === 'furniture_ceiling_collision'), false);
  assert.ok(validateRuntimePenetration({ furniture: [{ ...band, ceilingContact: undefined }], ceilings: [seam] }).some((issue) => issue.code === 'furniture_ceiling_collision'));
  const slab: RuntimeSpatialObject = { id: 'ceiling:ceiling_kitchen', type: 'ceiling', box: box(10.3705, 10.8655, 2.5, 2.8, -0.215, 0.85) };
  const deepBand: RuntimeSpatialObject = { ...band, box: box(10.3705, 10.8655, 1.5, 2.8, -0.215, 0.85) };
  assert.ok(validateRuntimePenetration({ furniture: [deepBand], ceilings: [slab] }).some((issue) => issue.code === 'furniture_ceiling_collision'), 'finish 声明不得放行深入吊顶 0.30m 的柜体');
});

test('结构声明件的宿主墙净距规则跳过，普通家具仍执行', () => {
  const entry = { entity: 'kitchen.flue_box', type: 'masonry_wrap', collisionRole: 'structural' as const, box: box(10.8, 11.1, 0, 2.91, 0.89, 1.345) };
  const override = { profile: 'built_in_casework', wall: 'w_ent_west', wall_side: 'west', required_wall_clearance: 0.015 };
  const wallMap = new Map<string, ResolvedWall>([['w_ent_west', { id: 'w_ent_west', x1: 10.9855, z1: 0, x2: 10.9855, z2: 2, thickness: 0.24, line_datum: 'centerline', height: 2.91 }]]);
  assert.deepEqual(validateFurnitureClearance({ entry, type: entry.type, override, profile: {}, wallEntries: [{ ...wall, entity: wall.id }], wallMap, source: 'fixture' }), []);
});
