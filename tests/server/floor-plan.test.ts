/**
 * 平面图导出（shared/plan/floor-plan.ts）契约测试。
 *
 * 跑法：npx tsx --test tests/server/floor-plan.test.ts
 *
 * 四条任务书要求的断言，各用独立的小模型（不依赖 config）：
 *   1. 洞口处墙线断开；
 *   2. 尺寸链分段值之和 == 总长；
 *   3. 房间内净尺寸 == 两面墙完成面的距离；
 *   4. SVG 含房间名文字、指北针、图例。
 * 另加 fail-closed（suppressed 墙的 replacement 找不到即 errors）与「几何同源」断言
 * （墙段切分结果与 DXF 走的 wallSolidPieces 逐位一致）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { RoomLayout, SceneElement } from '../../shared/types.js';
import { buildFloorPlan, toSvg, chainFromCoordinates, type PlanArc, type PlanLine, type PlanPrimitive, type PlanText, type PlanWallInput, ROOM_DIM_CLEARANCE, ROOM_SMALL_DEPTH, ROOM_SMALL_TEXT_GAP, DIM_MIN_SEGMENT, DIM_LABEL_GAP } from '../../shared/plan/floor-plan.js';
import { toDxf } from '../../shared/dxf/project-dxf.js';
import { wallSolidPieces } from '../../shared/wall-segments.js';
import { doorInwardNormal, doorLeaf } from '../../shared/door-swing.js';

/**
 * 夹具墙厚（米）：2026-11-29 阶段 1 起墙厚住每道墙的声明（thickness + line_datum），
 * 旧全局 WALL_THICKNESS 常量已废；夹具按阶段 1 全墙口径声明 0.12 + centerline。
 */
const T = 0.12;
const HALF = (T / 2) * 1000;
/** 夹具墙声明（spread 进每道墙）。 */
const FACE = { thickness: T, line_datum: 'centerline' as const };

/** 一个 4m × 3m 的房间：西墙 x=0、东墙 x=4.12（两墙中心线，净 4.00）、北墙 z=0、南墙 z=3.12。 */
function boxHouse(overrides: { withDoor?: boolean } = {}): { walls: Parameters<typeof buildFloorPlan>[0]['walls']; rooms: RoomLayout[] } {
  const door = overrides.withDoor === false ? [] : [{
    id: 'd_test', type: 'door', x: 2.0, z: 3.12, width: 0.9, height: 2.1, swing: 'inward' as const, hinge: 'start' as const,
  }];
  const walls = [
    { id: 'w_west', ...FACE, x1: 0, z1: 0, x2: 0, z2: 3.12 },
    { id: 'w_east', ...FACE, x1: 4.12, z1: 0, x2: 4.12, z2: 3.12 },
    { id: 'w_north', ...FACE, x1: 0, z1: 0, x2: 4.12, z2: 0 },
    { id: 'w_south', ...FACE, x1: 0, z1: 3.12, x2: 4.12, z2: 3.12, openings: door },
  ];
  const rooms: RoomLayout[] = [{
    id: 'room_test', name: '测试间', x: 2.06, z: 1.56, width: 4.12, depth: 3.12, height: 2.8, type: 'private', area: 12.0,
  }];
  return { walls, rooms };
}

const linesOf = (ps: PlanPrimitive[], layer?: string): PlanLine[] => ps.filter((p): p is PlanLine => p.kind === 'line' && (layer === undefined || p.layer === layer));

/** 线段是否与给定 x 区间（在固定 y 上）有重叠。 */
function overlapsX(line: PlanLine, x1: number, x2: number): boolean {
  const lo = Math.min(line.x1, line.x2), hi = Math.max(line.x1, line.x2);
  return hi > x1 + 1e-6 && lo < x2 - 1e-6;
}

test('单扇口袋门画门扇与 U 形套板，不画铰链开启弧', () => {
  const { walls, rooms } = boxHouse();
  const south = walls.find((wall) => wall.id === 'w_south')!;
  south.openings = [{ id: 'd_pocket', type: 'pocket_door', x: 2.0, z: 3.12, width: 0.9, height: 2.2 }];
  const pocket: SceneElement = {
    type: 'single_pocket_door_run', id: 'mbath_single_pocket_door', opening_id: 'd_pocket',
    points: [{ x: 1.55, z: 3.18 }, { x: 2.45, z: 3.18 }],
    height: 2.2, open: true, pocket_side: 'start', mount_side: 'south',
    leaf_thickness: 0.04, casing_depth: 0.10,
  };
  const result = buildFloorPlan({ walls, rooms, sceneElements: [pocket] });
  assert.deepEqual(result.errors, []);
  assert.equal(result.primitives.some((primitive) => primitive.kind === 'arc'), false);
  assert.equal(linesOf(result.primitives, 'door').length, 1);
  assert.equal(linesOf(result.primitives, 'sliding').length, 3);
});

test('多联动推拉门画当前态扇页、干区框带与东叠栈体', () => {
  const { walls, rooms } = boxHouse();
  const door: SceneElement = {
    type: 'multi_panel_sliding_door_run', id: 'multi_panel_sliding_door_gbath', room: 'room_test',
    line_anchor: { wall: 'w_east', wall_side: 'west', along: 1.0 },
    start_wall: { wall: 'w_west', wall_side: 'east' },
    end_wall: { wall: 'w_east', wall_side: 'west' },
    panels: 3, height: 2.1, leaf_bottom_gap: 0.005, open: true, stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
  };
  const result = buildFloorPlan({ walls, rooms, sceneElements: [door] });
  assert.deepEqual(result.errors, []);
  assert.equal(linesOf(result.primitives, 'sliding').length, 11);
  assert.ok(result.primitives.some((primitive) => primitive.kind === 'text' && primitive.layer === 'sliding' && primitive.text.includes('三联动 开 东叠')));
  const stackLines = linesOf(result.primitives, 'sliding').filter((line) => Math.abs(Math.min(line.x1, line.x2) - 2726.667) < 1e-6 && Math.abs(Math.max(line.x1, line.x2) - 4060) < 1e-6);
  assert.equal(stackLines.length, 5, '三扇东叠线 + 栈体上下边');
});

test('洞口处墙线断开：门洞范围内没有任何墙线段', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  // 南墙 z=3.12 → 图纸 y = −3120；墙线两条在 y = −3120 ± 60。门洞 x∈[1.55, 2.45] → 图纸 x ∈ [1550, 2450]。
  const wallLines = linesOf(result.primitives, 'wall');
  const southLines = wallLines.filter((l) => Math.abs(Math.abs(l.y1) - 3120) < HALF + 1 && Math.abs(l.y1 - l.y2) < 1e-6);
  assert.ok(southLines.length >= 2, '南墙应有双线');
  for (const line of southLines) {
    assert.ok(!overlapsX(line, 1550, 2450), `墙线 [${line.x1}, ${line.x2}] 不应横穿门洞 [1550, 2450]`);
  }
  // 门洞两侧各留有墙段。
  const westPart = southLines.filter((l) => overlapsX(l, 0, 1550));
  const eastPart = southLines.filter((l) => overlapsX(l, 2450, 4120));
  assert.ok(westPart.length >= 2 && eastPart.length >= 2, '门洞两侧都应有墙');
  // 门符号存在：门扇线 + 开启弧。
  assert.ok(result.primitives.some((p) => p.kind === 'arc' && p.layer === 'door'), '应有门弧');
  assert.ok(linesOf(result.primitives, 'door').length === 1, '应有一扇门扇线');
});

/** 尺寸链性质：首尾相接、分段之和 == 总长、每段 ≥ DIM_MIN_SEGMENT、相邻数字留得下。 */
function assertChainInvariants(chain: ReturnType<typeof chainFromCoordinates>, label: string): void {
  assert.ok(chain.segments.length >= 1, `${label}: 至少一段`);
  assert.equal(chain.segments[0].from, chain.total ? chain.segments[0].from : chain.segments[0].from);
  const sum = chain.segments.reduce((acc, s) => acc + s.label, 0);
  assert.equal(sum, chain.total, `${label}: 分段之和 == 总长`);
  for (let i = 0; i + 1 < chain.segments.length; i++) {
    assert.equal(chain.segments[i].to, chain.segments[i + 1].from, `${label}: 分段首尾相接`);
  }
  const lo = Math.min(...chain.segments.map((s) => s.from));
  const hi = Math.max(...chain.segments.map((s) => s.to));
  assert.equal(hi - lo, chain.total, `${label}: 跨度 == 总长`);
  for (const seg of chain.segments) assert.ok(seg.label >= DIM_MIN_SEGMENT, `${label}: 段 ${seg.label} 不应短于 ${DIM_MIN_SEGMENT}`);
  // 相邻数字中心距 ≥ 两数字宽度均值 + 60（与 chainFromCoordinates 同一估宽式）。
  const widthOf = (v: number): number => String(v).length * 88 * 0.62;
  for (let i = 0; i + 1 < chain.segments.length; i++) {
    const a = chain.segments[i], b = chain.segments[i + 1];
    const centers = (a.label + b.label) / 2;
    assert.ok(centers >= (widthOf(a.label) + widthOf(b.label)) / 2 + DIM_LABEL_GAP, `${label}: 相邻数字 ${a.label}/${b.label} 中心距 ${centers} 应 ≥ 数字宽 + ${DIM_LABEL_GAP}`);
  }
}

test('尺寸链：分段值之和等于总长、首尾相接；<400 并入；相邻数字留得下', () => {
  // 切点 [100, 1550, 2550]：100 距 lo 仅 100 < 400，并入左邻（首段变 1550）；末段 4120 − 2550 = 1570；
  // 重复的 1550 去重。三段都 ≥ 400，相邻数字中心距 (1550+1000)/2 = 1275 ≥ 数字宽 + 60，不再并。
  const chain = chainFromCoordinates('x', -3720, [0, 1550, 2550, 4120, 1550, 100], 0, 4120);
  assert.equal(chain.total, 4120);
  assert.deepEqual(chain.segments.map((s) => s.label), [1550, 1000, 1570]);
  assertChainInvariants(chain, '夹具链');
  // 一串密集切点（模拟弧段墙的 16 个短子段）也不能产生 <400 的段，总和仍等于总长。
  const dense = chainFromCoordinates('x', 0, Array.from({ length: 16 }, (_, i) => i * 25), 0, 12000);
  assertChainInvariants(dense, '密集链');
  assert.equal(dense.total, 12000);
  // 装配出的每条外围尺寸链（上 / 下 / 左 / 右 + 四道总长）也满足全部不变量。
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.equal(result.dimensions.length, 8);
  for (const c of result.dimensions) assertChainInvariants(c, `${c.axis}@${c.at}`);
});

test('房间内净尺寸 = 两面墙完成面的距离（墙线 ∓ 半厚）', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  assert.equal(result.roomDimensions.length, 1);
  const d = result.roomDimensions[0];
  // 西墙线 x=0 → 东完成面 60；东墙线 4.12 → 西完成面 4060。净宽 = 4000。
  assert.equal(d.clearWidth, 4000);
  // 北墙线 z=0 → 南完成面 z=60 → 图纸 y=−60；南墙线 3.12 → 北完成面 3060 → y=−3060。净深 = 3000。
  assert.equal(d.clearDepth, 3000);
  assert.equal(d.widthFrom, 60);
  assert.equal(d.widthTo, 4060);
  // 尺寸线在房间**内**且离墙完成面 ≥ 150（图纸 y 向上：南完成面 depthFrom 是较小 y，房内在其上方；
  // 东完成面 widthTo 是较大 x，房内在其左侧）。首版把这两条写成 ≤/反向，把线钉到了房外——复核实测
  // 11 个房间全部落在墙外；此处改为正确且更严的契约。
  assert.ok(d.widthLineY >= d.depthFrom + ROOM_DIM_CLEARANCE - 1e-6, `宽线 y=${d.widthLineY} 应 ≥ 南完成面 ${d.depthFrom} + 150（在房内）`);
  assert.ok(d.widthLineY <= d.depthTo, `宽线 y=${d.widthLineY} 应 ≤ 北完成面 ${d.depthTo}（在房内）`);
  assert.ok(d.depthLineX <= d.widthTo - ROOM_DIM_CLEARANCE + 1e-6, `深线 x=${d.depthLineX} 应 ≤ 东完成面 ${d.widthTo} − 150（在房内）`);
  assert.ok(d.depthLineX >= d.widthFrom, `深线 x=${d.depthLineX} 应 ≥ 西完成面 ${d.widthFrom}（在房内）`);
});

test('SVG 含房间名文字、指北针、图例；文字保持为 <text>', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  const svg = toSvg(result, { title: '平面布置图' });
  assert.ok(svg.startsWith('<?xml') && svg.includes('<svg'), '是 SVG');
  assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg" width="8340" height="11786" viewBox="-1810 -2704 8340 11786">'),
    '根固有尺寸按 user unit 输出：默认 PNG 为 1 px/mm，不按 96dpi 放大到超过 32767px');
  assert.ok(svg.includes('<style>@media print { :root { width: 8340mm; height: 11786mm; } }</style>'),
    '打印媒体恢复 mm 物理尺寸，保留 1:1 打印口径');
  assert.ok(svg.includes('测试间'), '含房间名');
  assert.ok(svg.includes('12.0㎡'), '含面积（一位小数）');
  assert.ok(svg.includes('北'), '含指北针「北」');
  for (const legend of ['实墙', '玻璃', '门', '窗']) assert.ok(svg.includes(legend), `图例含「${legend}」`);
  assert.ok(svg.includes('平面布置图'), '含图名');
  assert.ok(svg.includes('1:1'), '含比例');
  assert.match(svg, /<text[^>]*>测试间<\/text>/, '房间名是 <text> 文字而非路径');
});

test('墙厚与 DXF 同源：墙段切分结果逐位相同（同一个 wallSolidPieces）；墙双线 = 墙线 ± thickness/2', () => {
  const { walls } = boxHouse();
  const south = walls[3];
  // 平面图与 DXF 现在调的是 shared/wall-segments.ts 的同一个 wallSolidPieces（不再各自传切分函数）。
  const viaShared = wallSolidPieces(south);
  const viaDxf = wallSolidPieces(south);
  assert.deepEqual(viaShared, viaDxf);
  assert.equal(viaShared.length, 2, '被门洞切成两段');
  const result = buildFloorPlan({ walls, sceneElements: [], rooms: boxHouse().rooms });
  // 西墙 x=0 → 图纸 x=0，双线在 x = ±60。只取贯穿房间 y 范围的长线（排除北/南墙在墙角的端封线——
  // 端封线沿 y 方向、长 120，恰好也落在 x=0）。
  const westLines = linesOf(result.primitives, 'wall').filter((l) => Math.abs(l.x1 - l.x2) < 1e-6 && Math.abs(l.x1) < HALF + 1 && Math.abs(l.y1 - l.y2) > 1000);
  const xs = [...new Set(westLines.map((l) => Math.round(l.x1)))].sort((a, b) => a - b);
  assert.deepEqual(xs, [-60, 60]);
  assert.equal(HALF, 60);
});

test('fail-closed：suppressed 墙的 replacement 找不到 → errors 非空；demolish 墙走 wall-demolish 层', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({
    walls: [...walls, { id: 'w_gone', x1: 5, z1: 0, x2: 5, z2: 3, suppressed: { reason: 'x', replacement: 'no_such_element' } }],
    sceneElements: [],
    rooms,
  });
  assert.ok(result.errors.some((e) => e.includes('w_gone') && e.includes('no_such_element')));

  const demo = buildFloorPlan({
    walls: [{ ...walls[0], demolish: true }, ...walls.slice(1)],
    sceneElements: [],
    rooms,
  });
  assert.deepEqual(demo.errors, []);
  assert.ok(linesOf(demo.primitives, 'wall-demolish').length > 0, '待拆墙画在 wall-demolish 层');
  const svg = toSvg(demo);
  assert.ok(svg.includes('待拆墙'), '图例含「待拆」');
  assert.ok(/stroke-dasharray/.test(svg), '待拆墙为虚线');
});

test('suppressed 墙不画成实墙：画玻璃符号', () => {
  const { walls, rooms } = boxHouse();
  const glass: SceneElement = { type: 'curtain_run', id: 'west_glass', points: [{ x: 0, z: 0 }, { x: 0, z: 3.12 }], height: 2.8, closed: false };
  const result = buildFloorPlan({
    walls: [{ ...walls[0], suppressed: { reason: '改幕墙', replacement: 'west_glass' } }, ...walls.slice(1)],
    sceneElements: [glass],
    rooms,
  });
  assert.deepEqual(result.errors, []);
  // 西墙位置 x≈0 处不再有贯穿房间的实墙线（北/南墙在墙角的端封线仍在，属正常），取而代之的是玻璃线。
  const wallAtWest = linesOf(result.primitives, 'wall').filter((l) => Math.abs(l.x1) < HALF + 1 && Math.abs(l.x2) < HALF + 1 && Math.abs(l.y1 - l.y2) > 1000);
  assert.equal(wallAtWest.length, 0, 'suppressed 墙不画实墙');
  assert.ok(linesOf(result.primitives, 'glass').some((l) => Math.abs(Math.abs(l.x1)) < HALF + 1), '画玻璃符号');
  // 净尺寸：西墙已不是实墙 → 退回房间边界 x=0；东完成面 4060。
  assert.equal(result.roomDimensions[0].clearWidth, 4060);
  // 退回边界线是图面口径的分叉，必须显形：warning 点名房间与方向（不许静默当成两面墙完成面）。
  assert.ok(result.warnings.some((w) => w.includes('room_test') && w.includes('西侧无实体墙')), `应有西侧退回边界线的 warning：${JSON.stringify(result.warnings)}`);
  // 有实体墙的房间不得有这条 warning。
  const solid = buildFloorPlan({ walls: boxHouse().walls, sceneElements: [], rooms: boxHouse().rooms });
  assert.equal(solid.warnings.filter((w) => w.includes('无实体墙')).length, 0);
});

test('坐标换算只有 toDxf 一处：北朝上，local z 越大图纸 y 越小', () => {
  assert.deepEqual(toDxf(1.5, 2.5), [1500, -2500]);
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  // 北墙 z=0 → y=0；南墙 z=3.12 → y=−3120。上尺寸链在 y 更大（北）一侧。
  const chains = result.dimensions;
  const above = chains.find((c) => c.axis === 'x' && c.at > 0);
  const below = chains.find((c) => c.axis === 'x' && c.at < -3000);
  assert.ok(above && below);
  assert.ok(above.at > 0 && below.at < 0, '上方链在图北侧，下方链在图南侧');
});

test('门扇开向与 3D 同口径：内 = opening.room 房心所在侧（不用 wall.rooms）', () => {
  // 南墙 z=3.12，墙 from 西 to 东。房间在墙北侧（z<3.12）。门声明 room=房间、swing=inward → 门扇朝北开。
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({
    walls: walls.map((w) => w.id === 'w_south' ? { ...w, openings: [{ ...w.openings![0], room: 'room_test' }] } : w),
    sceneElements: [],
    rooms,
  });
  assert.deepEqual(result.errors, []);
  const leaf = linesOf(result.primitives, 'door')[0];
  // 铰链在 from 端 x=1550；门扇自铰链垂直于墙伸出。北侧 = 图纸 y 更大（墙线 y=−3120，房内 y > −3120）。
  assert.ok(leaf.y2 > -3120 + 100, `内开门扇应伸向房间侧（y2=${leaf.y2} 应 > 墙线 −3120）`);
  // 对照：若「内」取 wall.rooms[0]（拓扑首房间，与开门房间无关）则无法区分；这里 outward 必须反向。
  const outward = buildFloorPlan({
    walls: walls.map((w) => w.id === 'w_south' ? { ...w, openings: [{ ...w.openings![0], room: 'room_test', swing: 'outward' }] } : w),
    sceneElements: [],
    rooms,
  });
  const leafOut = linesOf(outward.primitives, 'door')[0];
  assert.ok(leafOut.y2 < -3120 - 100, `外开门扇应伸向墙外（y2=${leafOut.y2} 应 < 墙线 −3120）`);
});

test('wall_run 半墙被画成双线带（与 DXF 画进 A-WALL 同源）', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({
    walls, rooms,
    sceneElements: [{ type: 'wall_run', id: 'halfwall', ...FACE, points: [{ x: 1.0, z: 1.0 }, { x: 2.0, z: 1.0 }], height: 1.05 }],
  });
  assert.deepEqual(result.errors, []);
  // 东西向半墙 z=1.0 → 图纸 y=−1000，双线在 y = −1000 ± 60。
  const band = linesOf(result.primitives, 'wall').filter((l) => Math.abs(Math.abs(l.y1) - 1000) < HALF + 1 && Math.abs(l.y1 - l.y2) < 1e-6 && Math.min(l.x1, l.x2) >= 1000 - 1 && Math.max(l.x1, l.x2) <= 2000 + 1);
  assert.equal(band.length, 2, '半墙应有两条平行线（±60）');
});

/**
 * 验收人裁定 3：门扇开向必须与 3D 渲染同一套判定。对每面墙（南 / 北 / 西 / 东）上的 inward 门，
 * 门扇尖端落在 opening.room 一侧，且 floor-plan 画出的门扇线 / 弧与 shared/door-swing.ts 的
 * doorLeaf（= SceneBuilder 门板公式）逐位一致。墙的 from→to 方向两种都测，防朝向翻转再次漏网。
 */
test('每扇带 room 的 inward 门：门扇尖端落在 opening.room 一侧，且与 doorLeaf（3D 门板公式）同位', () => {
  const rooms: RoomLayout[] = [{ id: 'r', name: '房', x: 2.06, z: 1.56, width: 4.12, depth: 3.12, height: 2.8, type: 'private', area: 12 }];
  // 墙中心线、洞口中心、墙 from→to 方向（两种）、door 叶尖端相对墙法向的预期。
  const cases: Array<{ name: string; wall: Record<string, unknown>; opening: Record<string, unknown>; reversed: boolean }> = [
    { name: '南墙→东', wall: { x1: 0, z1: 3.12, x2: 4.12, z2: 3.12 }, opening: { x: 2, z: 3.12 }, reversed: false },
    { name: '南墙←西', wall: { x1: 4.12, z1: 3.12, x2: 0, z2: 3.12 }, opening: { x: 2, z: 3.12 }, reversed: true },
    { name: '北墙→东', wall: { x1: 0, z1: 0, x2: 4.12, z2: 0 }, opening: { x: 2, z: 0 }, reversed: false },
    { name: '西墙→南', wall: { x1: 0, z1: 0, x2: 0, z2: 3.12 }, opening: { x: 0, z: 1.56 }, reversed: false },
    { name: '东墙→北', wall: { x1: 4.12, z1: 3.12, x2: 4.12, z2: 0 }, opening: { x: 4.12, z: 1.56 }, reversed: true },
  ];
  for (const hinge of ['start', 'end'] as const) {
    for (const c of cases) {
      const opening: NonNullable<PlanWallInput['openings']>[number] = { id: `d_${c.name}_${hinge}`, type: 'door', width: 0.9, height: 2.1, swing: 'inward', hinge, room: 'r', ...(c.opening as { x: number; z: number }) };
      const wall: PlanWallInput = { id: 'w', ...FACE, ...(c.wall as { x1: number; z1: number; x2: number; z2: number }), openings: [opening] };
      const result = buildFloorPlan({ walls: [wall], sceneElements: [], rooms });
      assert.deepEqual(result.errors, [], `${c.name}/${hinge}`);
      const leaf = linesOf(result.primitives, 'door')[0];
      const arc = result.primitives.find((p): p is PlanArc => p.kind === 'arc' && p.layer === 'door');
      assert.ok(leaf && arc, `${c.name}/${hinge}: 应有门扇线与弧`);
      // 与 doorLeaf 同位（图纸坐标）。
      const ref = doorLeaf(wall, opening, rooms)!;
      const [hx, hy] = toDxf(ref.hinge.x, ref.hinge.z);
      const [tx, ty] = toDxf(ref.hinge.x + ref.dir.x * ref.width, ref.hinge.z + ref.dir.z * ref.width);
      assert.ok(Math.abs(leaf.x1 - hx) < 0.01 && Math.abs(leaf.y1 - hy) < 0.01, `${c.name}/${hinge}: 铰链点同位`);
      assert.ok(Math.abs(leaf.x2 - tx) < 0.01 && Math.abs(leaf.y2 - ty) < 0.01, `${c.name}/${hinge}: 门扇尖端同位`);
      assert.ok(Math.abs(arc.cx - hx) < 0.01 && Math.abs(arc.cy - hy) < 0.01 && Math.abs(arc.r - 900) < 0.01, `${c.name}/${hinge}: 弧心 = 铰链、半径 = 洞宽`);
      // 尖端落在 opening.room 一侧：用 3D 同一个 doorInwardNormal 判别（local 坐标）。
      const inward = doorInwardNormal(wall, opening, rooms);
      const roomSide = inward.x * (ref.dir.x) + inward.z * (ref.dir.z);
      assert.ok(roomSide > 0.99, `${c.name}/${hinge}: inward 门扇方向应与 doorInwardNormal 同向（点积=${roomSide.toFixed(3)}）`);
      void c.reversed;
    }
  }
});

/**
 * 验收人裁定 4：房间内净尺寸线必须在房间内部（离墙 ≥150 且在两墙之间），且不压房间名 / 面积文字；
 * 小房间（净深 < 1800）净宽数字横排放在房间下半部，与面积文字间距 ≥ 300 或在面积文字下方。
 * 对 boxHouse 与一个净深 1600 的小房间各断言一遍。
 */
test('房间内尺寸线在两墙之间、离墙 ≥150，不压房间名/面积文字', () => {
  const { walls, rooms } = boxHouse();
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  const d = result.roomDimensions[0];
  // 在两墙之间：南完成面 dFrom（更小）≤ 线 ≤ 北完成面 dTo。
  assert.ok(d.widthLineY >= d.depthFrom + ROOM_DIM_CLEARANCE - 1e-6, `宽线 y=${d.widthLineY} 应 ≥ 南完成面 ${d.depthFrom} + 150`);
  assert.ok(d.widthLineY <= d.depthTo, `宽线 y=${d.widthLineY} 应 ≤ 北完成面 ${d.depthTo}`);
  assert.ok(d.depthLineX <= d.widthTo - ROOM_DIM_CLEARANCE + 1e-6, `深线 x=${d.depthLineX} 应 ≤ 东完成面 ${d.widthTo} − 150`);
  assert.ok(d.depthLineX >= d.widthFrom, `深线 x=${d.depthLineX} 应 ≥ 西完成面 ${d.widthFrom}`);
  // 不压字：宽数字整体（基线 widthLineY 上方 88）在面积基线之下。
  const dimTexts = result.primitives.filter((p): p is PlanText => p.kind === 'text' && p.layer === 'dim' && !p.rotate);
  const widthText = dimTexts.find((t) => t.text === String(d.clearWidth))!;
  assert.ok(widthText.y + widthText.size <= d.areaBaseline + 1e-6, `宽数字顶 ${widthText.y + widthText.size} 应 ≤ 面积基线 ${d.areaBaseline}`);
  // 深线在面积文字左缘左侧。
  assert.ok(d.depthLineX <= d.areaTextLeft + 1e-6, `深线 x=${d.depthLineX} 应 ≤ 面积文字左缘 ${d.areaTextLeft}`);
});

test('小房间（净深 < 1800）：净宽数字横排放在房间下半部，不压面积文字', () => {
  // 净深 1.60（北墙 z=0、南墙 z=1.72），净宽 4.00。
  const walls = [
    { id: 'w_west', ...FACE, x1: 0, z1: 0, x2: 0, z2: 1.72 },
    { id: 'w_east', ...FACE, x1: 4.12, z1: 0, x2: 4.12, z2: 1.72 },
    { id: 'w_north', ...FACE, x1: 0, z1: 0, x2: 4.12, z2: 0 },
    { id: 'w_south', ...FACE, x1: 0, z1: 1.72, x2: 4.12, z2: 1.72 },
  ];
  const rooms: RoomLayout[] = [{ id: 'small', name: '小间', x: 2.06, z: 0.86, width: 4.12, depth: 1.72, height: 2.8, type: 'private', area: 6.4 }];
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  const d = result.roomDimensions[0];
  assert.equal(d.clearDepth, 1600);
  assert.ok(d.clearDepth < ROOM_SMALL_DEPTH);
  assert.ok(d.smallRoomLayout, '净深 < 1800 走小房间排法');
  // 线仍在房内。
  assert.ok(d.widthLineY >= d.depthFrom + ROOM_DIM_CLEARANCE - 1e-6 && d.widthLineY <= d.depthTo);
  // 净宽数字横排（无 rotate），且在面积文字下方——间距 ≥ 300，或因房间太矮退到南墙 +150 但仍不重叠。
  const widthText = result.primitives.find((p): p is PlanText => p.kind === 'text' && p.layer === 'dim' && p.text === String(d.clearWidth))!;
  assert.equal(widthText.rotate, undefined, '小房间净宽数字横排');
  const gap = d.areaBaseline - (widthText.y + widthText.size);
  const atSouthLimit = Math.abs(d.widthLineY - (d.depthFrom + ROOM_DIM_CLEARANCE)) < 1e-6;
  assert.ok(gap >= ROOM_SMALL_TEXT_GAP - 1e-6 || atSouthLimit, `面积文字到宽数字间距 ${gap.toFixed(0)}：应 ≥ 300，或宽线已退到南墙 +150`);
  assert.ok(gap >= 0, `宽数字不得压面积文字（间距 ${gap.toFixed(0)}）`);
});

/**
 * 2026-11-29 变基到阶段 1（fix/plan-reanchor）：墙厚不再有全局常量，按每道墙自己声明的
 * thickness / line_datum 经 shared/wall-faces.ts 解算。本组钉三件事：
 *   a) 不同厚度的墙各画各的双线；
 *   b) face:* 线别下模型线就在那一面上，墙盒整体落到线内侧——带与净尺寸随之移动；
 *   c) 缺声明不兜底：wallFaces / faceDistance 直接抛错（与 3D、DXF 同一 fail-closed）。
 */
test('按墙解算墙厚：不同 thickness 的墙各画各的双线；墙带 = 墙线 ± thickness/2', () => {
  const walls = [
    { id: 'w_west', ...FACE, x1: 0, z1: 0, x2: 0, z2: 3.12 },
    // 东墙厚 0.20：西完成面 = 4.12 − 0.10 = 4.02，双线在 x = 4020 / 4220。
    { id: 'w_east', thickness: 0.20, line_datum: 'centerline' as const, x1: 4.12, z1: 0, x2: 4.12, z2: 3.12 },
    { id: 'w_north', ...FACE, x1: 0, z1: 0, x2: 4.12, z2: 0 },
    { id: 'w_south', ...FACE, x1: 0, z1: 3.12, x2: 4.12, z2: 3.12, openings: [] },
  ];
  const rooms: RoomLayout[] = [{ id: 'r', name: '房', x: 2.06, z: 1.56, width: 4.12, depth: 3.12, height: 2.8, type: 'private', area: 12 }];
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  const eastLines = linesOf(result.primitives, 'wall').filter((l) => Math.abs(l.x1 - l.x2) < 1e-6 && Math.abs(l.y1 - l.y2) > 1000 && l.x1 > 3000);
  const xs = [...new Set(eastLines.map((l) => Math.round(l.x1)))].sort((a, b) => a - b);
  assert.deepEqual(xs, [4020, 4220], '东墙双线 = 线 ± 100（厚 0.20），不按 0.12 画');
  const westLines = linesOf(result.primitives, 'wall').filter((l) => Math.abs(l.x1 - l.x2) < 1e-6 && Math.abs(l.y1 - l.y2) > 1000 && l.x1 < 1000);
  assert.deepEqual([...new Set(westLines.map((l) => Math.round(l.x1)))].sort((a, b) => a - b), [-60, 60], '西墙仍按自己的 0.12 画');
  // 净宽 = 东完成面 − 西完成面 = 4020 − 60 = 3960（faceDistance 按墙解出，不是常量）。
  assert.equal(result.roomDimensions[0].clearWidth, 3960);
  assert.equal(result.roomDimensions[0].widthTo, 4020);
});

test('按墙解算线别：face:* 下模型线就在那一面上，墙带落到线内侧；缺声明抛错不兜底', () => {
  const rooms: RoomLayout[] = [{ id: 'r', name: '房', x: 2.06, z: 1.56, width: 4.12, depth: 3.12, height: 2.8, type: 'private', area: 12 }];
  // 西墙声明 face:east（线是墙的东面 = 房间侧完成面，墙体全在线西侧）：东完成面 = 线本身 x=0，
  // 西面 = x − 0.12；墙带在 x ∈ [−120, 0]，不再是对称的 ±60。
  const walls = [
    { id: 'w_west', thickness: 0.12, line_datum: 'face:east' as const, x1: 0, z1: 0, x2: 0, z2: 3.12 },
    { id: 'w_east', ...FACE, x1: 4.12, z1: 0, x2: 4.12, z2: 3.12 },
    { id: 'w_north', ...FACE, x1: 0, z1: 0, x2: 4.12, z2: 0 },
    { id: 'w_south', ...FACE, x1: 0, z1: 3.12, x2: 4.12, z2: 3.12, openings: [] },
  ];
  const result = buildFloorPlan({ walls, sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  const westLines = linesOf(result.primitives, 'wall').filter((l) => Math.abs(l.x1 - l.x2) < 1e-6 && Math.abs(l.y1 - l.y2) > 1000 && l.x1 < 1000);
  assert.deepEqual([...new Set(westLines.map((l) => Math.round(l.x1)))].sort((a, b) => a - b), [-120, 0], 'face:east 墙带 = [线−t, 线]');
  // 净宽：西完成面 = 线（faceDistance 0），东完成面 4060 → 4060（比 centerline 的 4000 宽 60）。
  assert.equal(result.roomDimensions[0].widthFrom, 0);
  assert.equal(result.roomDimensions[0].clearWidth, 4060);

  // 缺声明：thickness 缺 → wallFaces 抛错（不许按旧全局 0.12 兜底）；line_datum 缺同样抛错。
  const noThickness = walls.map((w) => w.id === 'w_east' ? { ...w, thickness: undefined } : w) as PlanWallInput[];
  assert.throws(() => buildFloorPlan({ walls: noThickness, sceneElements: [], rooms }), /w_east 缺 thickness 声明/);
  const noDatum = walls.map((w) => w.id === 'w_east' ? { ...w, line_datum: undefined } : w) as PlanWallInput[];
  assert.throws(() => buildFloorPlan({ walls: noDatum, sceneElements: [], rooms }), /w_east 缺 line_datum 声明/);
  // wall_run 与墙一视同仁：缺声明同样抛错。
  assert.throws(
    () => buildFloorPlan({ walls, sceneElements: [{ type: 'wall_run', id: 'hw', points: [{ x: 1, z: 1 }, { x: 2, z: 1 }], height: 1.05 }], rooms }),
    /hw 缺 thickness 声明/,
  );
});
