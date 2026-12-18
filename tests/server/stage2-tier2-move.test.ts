/**
 * Issue #98 二阶段 Tier 2 永久回归测试：13 件家具关系化后的传动实验。
 *
 * 迁移范围（config/house.yaml）：
 * - 电视轴 anchor ld.tv_65：ld.plant_fiddle（2026-12-10 半去客厅化：
 *   ld.tv_wall_low 改锚 ld.sofa_3seat，随沙发走，不再直锚电视；2026-12-10 软装换款：
 *   ld.tv_wall_low 拆为两只低斗柜 ld.low_chest_south/north + 地毯 ld.rug_living，均锚沙发）
 *   2026-12-11 电视东移版：ld.wall_cabinet_tall 与电视脱锚、改绝对坐标留西墙（西面只留柜子、
 *   不再放电视），电视再移动时它不动；电视轴跟随件现为 ld.plant_fiddle + 沙发链。
 * - 床头柜 2 件 anchor mb.bed_180：mb.bedside_cabinet_north/south
 * - 西北卧 3 件：bnw.wardrobe_180 墙锚 w_nw_south、bnw.desk 墙锚 w_mbath_east、
 *   bnw.chair anchor bnw.desk
 * - 东南卧 1 件 anchor bese.bed_180：bese.wardrobe_180
 * - 冰箱+水吧簇 4 件：ld.fridge 墙锚 w_gbath_east、ld.waterbar_cabinet anchor ld.fridge、
 *   ld.dispenser_s1 / ld.coffee_machine anchor ld.waterbar_cabinet
 * - ld.entry_half_height_cabinet 保持绝对（Tier 2 核实：邻墙均不满足墙锚沿墙域/贴墙缝隙，
 *   无合适家具宿主，不编造跟随关系——见 PR 描述）。
 *
 * 真实配置 + 内存改动：每实验只改一处声明（+0.20m），其余 YAML 不动；起点从当前配置
 * 读取，不钉历史坐标；实验后不写盘，复解原始配置即还原。断言全部是相对量（位移差）
 * 或声明形式，不钉绝对坐标——日后家具再移动不改本测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { loadElectricalConfig } from '../../server/config-loader.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import type { FurnishingsYaml } from '../../shared/types.js';

const TOL = 0.005;
const MOVE = 0.20;

function loadRealConfig() {
  const house = loadYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
  const furnishings = house.furnishings ?? {};
  const catalog = ProjectCatalog.load('.');
  const walls = catalog.getWalls();
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；不传时 7 件
  // 房间相对家具诊断失败（不回落绝对坐标）。
  const rooms = new Map(catalog.getRooms().map((room) => [room.id, room]));
  const wallSegments = new Map<string, any[]>();
  for (const wall of walls) {
    const key = wall.id ?? '';
    const list = wallSegments.get(key) ?? [];
    list.push(wall);
    wallSegments.set(key, list);
  }
  return { furnishings, walls, wallSegments, rooms };
}

function resolveAll(furnishings: FurnishingsYaml, walls: ReturnType<ProjectCatalog['getWalls']>, wallSegments: Map<string, any[]>, rooms: ReadonlyMap<string, { x: number; z: number; width: number; depth: number }>) {
  const items = Object.values(furnishings).flat();
  const { placements, diagnostics } = resolveFurniturePlacements(items, wallSegments as any, { rooms });
  const { pointWalls, mountHosts } = buildPlacementIndexes({ geometry: { walls }, furnishings, anchors: { rooms } });
  const points = new Map<string, { x: number; z: number }>();
  const pointDiagnostics: string[] = [];
  for (const pt of loadElectricalConfig()) {
    const r = resolvePointPlacementInWalls(pt, pointWalls, mountHosts);
    if (r.placement) points.set(pt.id, { x: r.placement.x, z: r.placement.z });
    else pointDiagnostics.push(`${pt.id}: ${r.diagnostic}`);
  }
  return { placements, diagnostics, points, pointDiagnostics };
}

/** 收集两棵 plain 对象的叶路径差异（用于证明只改了一处声明）。 */
function leafDiffPaths(a: unknown, b: unknown, prefix = ''): string[] {
  if (a === b) return [];
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return [prefix || '(root)'];
  const out: string[] = [];
  for (const key of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) {
    out.push(...leafDiffPaths(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      prefix ? `${prefix}.${key}` : key,
    ));
  }
  return out;
}

type Resolved = ReturnType<typeof resolveAll>;
const pos = (m: Map<string, { x: number; z: number }>, id: string) => {
  const p = m.get(id);
  assert.ok(p, `缺失 ${id} 的解算位置`);
  return p!;
};
const furnitureMap = (r: Resolved) => new Map([...r.placements.entries()].map(([id, p]) => [id, { x: p.x, z: p.z }]));

function assertMovedBy(before: Map<string, { x: number; z: number }>, after: Map<string, { x: number; z: number }>, id: string, dx: number, dz: number) {
  const b = pos(before, id);
  const a = pos(after, id);
  assert.ok(Math.abs((a.x - b.x) - dx) <= TOL, `${id} x 须移动 ${dx}m（实际 ${(a.x - b.x).toFixed(4)}）`);
  assert.ok(Math.abs((a.z - b.z) - dz) <= TOL, `${id} z 须移动 ${dz}m（实际 ${(a.z - b.z).toFixed(4)}）`);
}
function assertFixed(before: Map<string, { x: number; z: number }>, after: Map<string, { x: number; z: number }>, id: string) {
  const b = pos(before, id);
  const a = pos(after, id);
  assert.ok(Math.abs(a.x - b.x) <= TOL && Math.abs(a.z - b.z) <= TOL, `${id} 不得移动（实际 Δ=(${(a.x - b.x).toFixed(4)},${(a.z - b.z).toFixed(4)})）`);
}

/** 不在 Tier 2 迁移组内的抽查对象：任何 Tier 2 实验都不得误动它们。 */
const UNTOUCHED_FURNITURE = [
  'ld.dining_table', 'ld.entry_half_height_cabinet', 'mb.bed_180',
  'bnw.bed_150', 'bese.bed_180', 'ld.tv_65',
];
const UNTOUCHED_POINTS = ['night_living_mid', 'sock_child_desk']; // 2026-11-28 地插方案落地：sock_living_table 已删，改以儿童房绝对地插 sock_child_desk 补位

function singleDeclarationMove(
  furnishings: FurnishingsYaml,
  room: string,
  id: string,
  mutate: (item: any) => string,
): { moved: FurnishingsYaml; changedPath: string } {
  const moved = JSON.parse(JSON.stringify(furnishings)) as FurnishingsYaml;
  const item = (moved as any)[room].find((i: any) => i.id === id);
  assert.ok(item, `缺失 ${id} 的声明`);
  const leaf = mutate(item);
  const index = (furnishings as any)[room].findIndex((i: any) => i.id === id);
  const changed = leafDiffPaths(furnishings, moved);
  assert.deepEqual(changed, [`${room}.${index}.${leaf}`], '实验只能改动一处声明');
  return { moved, changedPath: changed[0] };
}


test('Tier 2 传动 G1：电视东移 0.20m，电视轴 + 沙发链跟随、西墙高柜不动', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  assert.deepEqual(before.pointDiagnostics, [], '基线点位解算须无诊断');
  const fBefore = furnitureMap(before);
  const { moved } = singleDeclarationMove(furnishings, 'living_dining', 'ld.tv_65', (item) => {
    assert.ok(typeof item.x === 'number', '实验前置：电视须为绝对基准');
    item.x += MOVE;
    return 'x';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  assert.deepEqual(after.pointDiagnostics, [], '移动后点位解算须无诊断');
  const fAfter = furnitureMap(after);
  // 2026-12-10 半去客厅化：原圆几 ld.coffee_table 已删，改边几 + 脚凳；低柜改锚沙发，仍随电视东移。
  // 2026-12-11 电视东移版：ld.wall_cabinet_tall 脱锚改绝对坐标留西墙，不再随电视移动，见下不动组。
  for (const id of ['ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'ld.sofa_3seat', 'ld.side_table', 'ld.footstool']) {
    assertMovedBy(fBefore, fAfter, id, MOVE, 0);
  }
  // 2026-12-09 night_corridor（挂餐边高柜起夜灯）已删除，改 sock_corridor_sensor_night（沿墙点位，不随电视柜移动）
  // 2026-12-10 批 A：中心地插已删除，不再随电视移动。
  // 2026-12-11 电视东移版：ld.wall_cabinet_tall 脱锚留西墙，电视移动时它不得动（否则会撞进东南客卧门前）。
  assert.equal(before.points.has('sock_living_center'), false, '中心地插须已删除');
  assertFixed(fBefore, fAfter, 'ld.wall_cabinet_tall');
  // 2026-12-12：南床头柜改三斗柜 mb.dressing_cabinet（墙锚 w_mb_east，不随床移动），bedside_cabinet_south 退场。
  for (const id of ['mb.bedside_cabinet_north', 'mb.dressing_cabinet', 'bnw.wardrobe_180', 'ld.study_desk', 'ld.study_chair', 'bese.wardrobe_180', 'ld.fridge', 'ld.waterbar_cabinet', 'ld.dispenser_s1', 'ld.coffee_machine', ...UNTOUCHED_FURNITURE]) {
    if (id === 'ld.tv_65') continue;
    assertFixed(fBefore, fAfter, id);
  }
  for (const id of UNTOUCHED_POINTS) assertFixed(before.points, after.points, id);
  // 还原：复解原始配置与实验前逐点一致。
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }
});

test('Tier 2 传动 G3：床南移 0.20m，两床头柜跟随', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  const fBefore = furnitureMap(before);
  const { moved } = singleDeclarationMove(furnishings, 'master_bedroom', 'mb.bed_180', (item) => {
    assert.ok(typeof item.z === 'number', '实验前置：床须为绝对基准');
    item.z += MOVE;
    return 'z';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  const fAfter = furnitureMap(after);
  assertMovedBy(fBefore, fAfter, 'mb.bedside_cabinet_north', 0, MOVE);
  // 南三斗柜墙锚，不随床移动
  assertFixed(fBefore, fAfter, 'mb.dressing_cabinet');
  for (const id of ['ld.wall_cabinet_tall', 'ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'ld.sofa_3seat', 'bnw.wardrobe_180', 'ld.study_desk', 'ld.study_chair', 'bese.wardrobe_180', 'ld.fridge', 'ld.waterbar_cabinet', 'ld.dispenser_s1', 'ld.coffee_machine', ...UNTOUCHED_FURNITURE]) {
    if (id === 'mb.bed_180') continue;
    assertFixed(fBefore, fAfter, id);
  }
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }
});

test('Tier 2 传动 G4a：西北衣柜沿墙东移 0.20m，桌椅不动', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  const fBefore = furnitureMap(before);
  const { moved } = singleDeclarationMove(furnishings, 'bedroom_nw', 'bnw.wardrobe_180', (item) => {
    assert.ok(typeof item.along === 'number', '实验前置：衣柜须为墙锚');
    item.along += MOVE;
    return 'along';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  const fAfter = furnitureMap(after);
  assertMovedBy(fBefore, fAfter, 'bnw.wardrobe_180', MOVE, 0);
  for (const id of ['ld.study_desk', 'ld.study_chair', 'bnw.bed_150', 'ld.wall_cabinet_tall', 'ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'mb.bedside_cabinet_north', 'bese.wardrobe_180', 'ld.fridge', 'ld.waterbar_cabinet']) {
    assertFixed(fBefore, fAfter, id);
  }
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }
});

test('Tier 2 传动 G4b：客厅学习桌沿西墙 w_st_east_thick 东脸北移 0.10m，椅跟随、衣柜不动', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  const fBefore = furnitureMap(before);
  const { moved } = singleDeclarationMove(furnishings, 'living_dining', 'ld.study_desk', (item) => {
    assert.ok(typeof item.along === 'number', '实验前置：书桌须为墙锚');
    item.along -= 0.10;
    return 'along';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  const fAfter = furnitureMap(after);
  // 2026-12-18 B案学习桌挂客厅西墙 w_st_east_thick 东脸（沿墙向 +z）：along −0.10 ⇒ 中心 z −0.10（墙段中心 span [0.600,0.795] 窄）
  // （南移会超墙段 span 上限，故北移实验）；椅 anchor offset 不变，随桌同量北移。
  assertMovedBy(fBefore, fAfter, 'ld.study_desk', 0, -0.10);
  assertMovedBy(fBefore, fAfter, 'ld.study_chair', 0, -0.10);
  for (const id of ['bnw.wardrobe_180', 'bnw.bed_150', 'ld.wall_cabinet_tall', 'ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'mb.bedside_cabinet_north', 'bese.wardrobe_180', 'ld.fridge', 'ld.waterbar_cabinet']) {
    assertFixed(fBefore, fAfter, id);
  }
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }
});


test('Tier 2 传动 G6a：冰箱离墙东移 0.20m，水吧簇四件跟随；沿墙南移越出墙域必 fail-closed', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  const fBefore = furnitureMap(before);
  // 沿墙方向 0.20m 不可行：w_gbath_east 全长仅 2.74m（2026-11-30 阶段 2 重标：1.24→2.74），
  // 冰箱沿墙域 [0.416, 2.324]，现 along 0.76 南移 0.20m 得 0.96 仍在域内、北移 0.20m
  // 得 0.56 亦在域内——南向反例须加大到 +1.60m（2.36 > 2.324）才越出南端。
  // 这是设计本身的几何约束，不是实验取巧。故传动实验改走 wall_clearance +0.20m（东移），
  // 仍为单声明 0.20m 移动；沿墙越界另立反例断言 fail-closed（反例取 +1.60m）。
  const { moved } = singleDeclarationMove(furnishings, 'living_dining', 'ld.fridge', (item) => {
    assert.ok(typeof item.wall_clearance === 'number', '实验前置：冰箱须为墙锚');
    item.wall_clearance += MOVE;
    return 'wall_clearance';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  const fAfter = furnitureMap(after);
  for (const id of ['ld.fridge', 'ld.waterbar_cabinet', 'ld.dispenser_s1', 'ld.coffee_machine']) {
    assertMovedBy(fBefore, fAfter, id, MOVE, 0);
  }
  for (const id of ['ld.wall_cabinet_tall', 'ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'ld.sofa_3seat', 'mb.bedside_cabinet_north', 'bnw.wardrobe_180', 'ld.study_desk', 'ld.study_chair', 'bese.wardrobe_180', ...UNTOUCHED_FURNITURE]) {
    assertFixed(fBefore, fAfter, id);
  }
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }

  // 反例：沿墙南移 1.60m 越出 w_gbath_east 南端（0.76+1.60=2.36 > 域南端 2.324；
  // +0.20m 得 0.96 仍在域内，阶段 2 重标后墙长 1.24→2.74m、域 [0.4165,0.8235]→[0.416,2.324]），
  // 解算须显式诊断、整簇不得出局部坐标。
  const { moved: movedAlong } = singleDeclarationMove(furnishings, 'living_dining', 'ld.fridge', (item) => {
    item.along += 1.60;
    return 'along';
  });
  const rejected = resolveAll(movedAlong, walls, wallSegments, rooms);
  const fridgeDiag = rejected.diagnostics.find((d) => d.id === 'ld.fridge');
  assert.ok(fridgeDiag && fridgeDiag.diagnostic.includes('outside wall span'), `冰箱沿墙越界须报 outside wall span，实际：${JSON.stringify(rejected.diagnostics)}`);
  for (const id of ['ld.fridge', 'ld.waterbar_cabinet', 'ld.dispenser_s1', 'ld.coffee_machine']) {
    assert.ok(!rejected.placements.has(id), `${id} 越界后不得产出位置（fail-closed）`);
  }
  assert.ok(rejected.placements.has('ld.tv_65'), '越界须是局部的：无关家具仍须解出');
});

test('Tier 2 传动 G6b：水吧柜相对冰箱南移 0.20m，柜面两件跟随、冰箱不动', () => {
  const { furnishings, walls, wallSegments, rooms } = loadRealConfig();
  const before = resolveAll(furnishings, walls, wallSegments, rooms);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  const fBefore = furnitureMap(before);
  const { moved } = singleDeclarationMove(furnishings, 'living_dining', 'ld.waterbar_cabinet', (item) => {
    assert.ok(typeof item.anchor?.offset?.z === 'number', '实验前置：水吧柜须 anchor 冰箱');
    item.anchor.offset.z += MOVE;
    return 'anchor.offset.z';
  });
  const after = resolveAll(moved, walls, wallSegments, rooms);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  const fAfter = furnitureMap(after);
  for (const id of ['ld.waterbar_cabinet', 'ld.dispenser_s1', 'ld.coffee_machine']) {
    assertMovedBy(fBefore, fAfter, id, 0, MOVE);
  }
  for (const id of ['ld.fridge', 'ld.wall_cabinet_tall', 'ld.low_chest_south', 'ld.low_chest_north', 'ld.plant_fiddle', 'ld.sofa_3seat', 'mb.bedside_cabinet_north', 'bnw.wardrobe_180', 'ld.study_desk', 'ld.study_chair', 'bese.wardrobe_180', ...UNTOUCHED_FURNITURE]) {
    assertFixed(fBefore, fAfter, id);
  }
  const restored = resolveAll(furnishings, walls, wallSegments, rooms);
  const fRestored = furnitureMap(restored);
  for (const [id, p] of fBefore) {
    const r = pos(fRestored, id);
    assert.ok(Math.abs(r.x - p.x) <= TOL && Math.abs(r.z - p.z) <= TOL, `${id} 还原后须回到实验前位置`);
  }
});
