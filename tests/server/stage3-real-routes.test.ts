/**
 * Issue #98 二阶段 Stage 3 真实配置回归：客厅走地电源支线关系化（§10.5 A4/A5；
 * 2026-12-10 批 A：中心地插支线 strong-floor-living-living-center 随地插取消而删除，
 * ROUTE_C 改指存活的东墙墙插支线 strong-floor-living-living-water；原中心地插
 * 关系化覆盖由本文件承接，见 C1/C2 新断言）。
 *
 * 真实 YAML + 内存改动；期望值全部从当前配置推导（解算端点、from_height），不写死 R6
 * 偏移与历史绝对坐标；唯一例外是竖井轴坐标：R-S3 裁定值 (11.05, 2.98, 0.02) 作为独立
 * 期望钉在 C1（钉裁定非历史；量房后合法改轴随新裁定更新）。实验后不写盘。
 * 覆盖：C1 关系化拓扑不变式、C2 沙发 +0.20m 端到端跟随、C4 反例 fail-closed、
 * C3 算量自洽（takeoff 各输出由同一份解算结果独立重算）。
 * lint / 3D / DXF / verify 由全套件 + verify:all + 导出脚本覆盖（见 PR 描述）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  isMepViaCoordinate,
  parseMepCoordination,
  resolveMepRoutes,
  validateMepCoordination,
  type MepCoordination,
} from '../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, unionPlanLength, type MepTakeoffRules, type TakeoffCircuit } from '../../shared/mep-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const TOL = 0.005;
const MOVE = 0.20;
const ROUTE_C = 'strong-floor-living-living-water';
/**
 * R-S3 裁定（2026-11-14，Option 0）：共享竖井 shaft_entry 的裁定坐标。
 * 钉的是裁定（设计决策），不是历史坐标——量房后合法改轴须随新裁定同步更新本常量；
 * 除竖井轴坐标外，其余期望仍从当前配置推导。
 * 2026-11-26 量房回填：配电箱落点 10.80→11.11（随花园西墙东移），轴线 10.74→11.05（= 11.11 − 0.06 jog）。
 * 2026-11-30 阶段 2 几何重标（B2）：w_ent_west 中线 x 11.11→10.9855、南端 z 3.00→2.45，B1 把
 * 强电箱重挂到墙南端 along 0.02 → 解算 (10.9255,2.43)；竖井随之由 (11.05,2.98) 改到
 * (10.8655,2.43)（= 10.9255 − 0.06 jog，z 与 from 端点一致，§10.3 R-S3）。
 * 2026-12-02 强弱电箱北移至岛台处（PR #272）：强电箱沿位 0.02→0.44 → 解算 (10.9255,2.01)；
 * 竖井随之由 (10.8655,2.43) 改到 (10.8655,2.01)（= 10.9255 − 0.06 jog，z 与 from 端点一致，
 * §10.3 R-S3；授权为本次北移本身，用户 2026-12-02 明示按抖家图放岛台处）。
 */
// 2026-12-19 业主定版强电箱挪烟管南侧门垛：竖井随箱改到 (10.6355, 1.49)。
const RULED_SHAFT = { id: 'shaft_entry', x: 10.6355, z: 1.49, y: 0.02 };
/**
 * 引用共享竖井 shaft_entry 的路线（2026-12-06 走地整改落地实算 11 条：走地支线 8 条 + 原有
 * strong-power-kitchen-island / strong-ded-fridge-living / strong-power-weakbox 3 条）。
 * 2026-12-10 批 A：原中心地插支线 strong-floor-living-living-center 随地插取消删除，
 * 不再引用竖井；ROUTE_C 现指东墙墙插支线，同样不走竖井。清单是变更探测器：
 * 新增或删减走竖井的路线须同步本表。
 * 2026-12-14 业主裁定网络汇聚点进厨房导台柜：strong-floor-living-gateway 的 from 由客厅地面
 * 裸坐标改强电箱 panel_strong_entry_left，经共享竖井 shaft_entry 落垫层（同 strong-ded-fridge-living
 * 口径），加入本表（清单实算 14→15 条）。
 */
const SHAFT_USERS = [
  // 2026-12-09 走地第二批：strong-main / strong-power-living 改走地后从 shaft_entry 落地，加入本表。
  'strong-main',
  'strong-power-living',
  // 2026-12-09 外机供电改走地垫层：电箱出线经 from_face_jog/from_drop 走竖井到垫层，加入竖井用户。
  'strong-ac-outdoor',
  'strong-ded-fridge-living',
  'strong-floor-dishwasher-kitchen-dishwasher',
  // 2026-12-14：垃圾处理器专线（业主裁定装垃圾处理器）按洗碗机路线口径从配电箱经 shaft_entry 落地，加入本表。
  'strong-floor-disposer-kitchen-disposer',
  'strong-floor-kitchen-gbath-robot',
  'strong-floor-kitchen-kitchen-purifier', // 2026-12-18 RO移台盆下强电改电箱经shaft_entry落地
  // 2026-12-14：sock_gateway 随网络汇聚点改挂导台柜，本线改从配电箱经 shaft_entry 落地，加入本表。
  'strong-floor-living-gateway',
  // 2026-12-19 玄关柜面插座取消，strong-floor-living-night-living-mid 随点位删除退出本表。
  'strong-floor-master-master-bed-l',
  'strong-floor-oven-kitchen-oven',
  'strong-floor-rooms-study-extra',
  'strong-floor-study-desk-south', // 2026-12-19 书桌南移南段簇专线（原 strong-floor-study-parent-desk 更名/改道）
  'strong-floor-waterbar-s1-waterbar-s1',
  'strong-power-kitchen-island',
  // 2026-12-19 强电箱挪门垛后 strong-power-weakbox 改墙面下引，不再引用竖井，退出本表。
] as const;
/** 红线路由 strong-ded-bathheaters-mbath 的关系步型序列（2026-11-23 通长假梁改道后 7 步）。 */
const MBATH_KINDS = ['axis_jog', 'axis_run', 'axis_run', 'axis_run', 'vertical_to', 'axis_run', 'axis_run'];
/** ROUTE_C 的生产快照长度：平面 |to.z − from.z| + |to.x − from.x| = 3.747 + 2.28 = 6.027；
 * 三维 6.027 + 0.28（末段上墙至 0.30m）= 6.307。2026-12-10 批 A：中心地插支线删除，
 * ROUTE_C 改指东墙墙插支线 strong-floor-living-living-water（from 上游汇流点 (11.15,0.02,4.1)，
 * to 东墙墙插 sock_living_water (13.43,7.847)，h 0.3）。 */
const ROUTE_C_PLAN_M = 6.5564;
const ROUTE_C_3D_M = 6.8364;

function loadAll() {
  const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
  const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as any[];
  const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as any[];
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as any;
  const topology = parseYaml(readFileSync('config/electrical-topology.yaml', 'utf8')) as {
    circuits: TakeoffCircuit[];
    controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
  };
  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
  const pointWalls = pointWallIndexFromElements(layout.walls);
  return { furnishings: house.furnishings ?? {}, electrical, plumbing, ceiling, hvac, topology, rules, coordination, layout, pointWalls };
}

/** 全链路解算：家具 → 点位 → MEP 路由 → 算量（同一份输入，同一份解算结果）。 */
function resolveChain(all: ReturnType<typeof loadAll>, furnishings: FurnishingsYaml) {
  const wallSegments = new Map<string, any[]>();
  for (const wall of all.layout.walls as any[]) {
    const list = wallSegments.get(wall.id ?? '') ?? [];
    list.push(wall);
    wallSegments.set(wall.id ?? '', list);
  }
  const items = Object.values(furnishings).flat();
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；不传时 7 件
  // 房间相对家具诊断失败（不回落绝对坐标），本测试的「基线无诊断」即失效。
  const rooms = new Map(all.layout.rooms.map((room) => [room.id, room]));
  const { placements, diagnostics } = resolveFurniturePlacements(items, wallSegments as any, { rooms });
  const { mountHosts } = buildPlacementIndexes({ geometry: { walls: all.layout.walls }, furnishings, anchors: { rooms } });
  const sources = endpointSourcesFromFacts(
    { electrical: all.electrical, plumbing: all.plumbing, ceiling: all.ceiling, hvac: all.hvac } as any,
    all.pointWalls,
    mountHosts,
  );
  const points = new Map<string, { x: number; z: number }>();
  const pointDiagnostics: string[] = [];
  for (const pt of all.electrical as any[]) {
    const r = resolvePointPlacementInWalls(pt, all.pointWalls, mountHosts);
    if (r.placement) points.set(pt.id, { x: r.placement.x, z: r.placement.z });
    else pointDiagnostics.push(`${pt.id}: ${r.diagnostic}`);
  }
  const report = resolveMepRoutes(all.coordination, sources);
  const takeoff = computeMepTakeoff({
    electrical: all.electrical as any,
    plumbing: all.plumbing as any,
    circuits: all.topology.circuits,
    controls: all.topology.controls ?? [],
    routes: all.coordination.routes,
    resolution: report,
    rules: all.rules,
  });
  return { placements, diagnostics, points, pointDiagnostics, sources, report, takeoff };
}

function planLength(points: ReadonlyArray<{ x: number; z: number }>): number {
  return points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.z - points[i].z), 0);
}
function length3d(points: ReadonlyArray<{ x: number; y?: number; z: number }>): number {
  return points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, (p.y ?? 0) - (points[i].y ?? 0), p.z - points[i].z), 0);
}
/** 连续重复点去重（旧绝对 via 末点与 to 端点重复，容差内算同一点）。 */
function dedup(points: ReadonlyArray<{ x: number; y?: number; z: number }>): Array<{ x: number; y?: number; z: number }> {
  const out: Array<{ x: number; y?: number; z: number }> = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(p.x - last.x) <= TOL && Math.abs(p.z - last.z) <= TOL && Math.abs((p.y ?? 0) - (last.y ?? 0)) <= TOL) continue;
    out.push({ ...p });
  }
  return out;
}
function assertPointClose(a: { x: number; y?: number; z: number }, b: { x: number; y?: number; z: number }, what: string): void {
  assert.ok(Math.abs(a.x - b.x) <= TOL && Math.abs(a.z - b.z) <= TOL && Math.abs((a.y ?? 0) - (b.y ?? 0)) <= TOL,
    `${what} 偏差超 ${TOL}m：(${a.x},${a.z},${a.y}) vs (${b.x},${b.z},${b.y})`);
}
function assertOrthogonal(points: ReadonlyArray<{ x: number; z: number }>, what: string): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    assert.ok(Math.abs(a.x - b.x) <= TOL || Math.abs(a.z - b.z) <= TOL, `${what} 第 ${i} 段不是正交段`);
  }
}
/** 无往返折返：同一线段（任一方向）不得出现两次（1mm 舍入去浮点尾巴）。 */
function assertNoRetrace(points: ReadonlyArray<{ x: number; y?: number; z: number }>, what: string): void {
  const key = (a: { x: number; y?: number; z: number }, b: { x: number; y?: number; z: number }): string =>
    `${a.x.toFixed(3)},${a.z.toFixed(3)},${(a.y ?? 0).toFixed(3)}|${b.x.toFixed(3)},${b.z.toFixed(3)},${(b.y ?? 0).toFixed(3)}`;
  const seen = new Set<string>();
  for (let i = 1; i < points.length; i++) {
    const k = key(points[i - 1], points[i]);
    const rev = key(points[i], points[i - 1]);
    assert.ok(!seen.has(k) && !seen.has(rev), `${what} 第 ${i} 段与前面重合（往返折返）`);
    seen.add(k);
  }
}
function leafDiffPaths(a: unknown, b: unknown, prefix = ''): string[] {
  if (a === b) return [];
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return [prefix || '(root)'];
  const out: string[] = [];
  for (const key of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) {
    out.push(...leafDiffPaths((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key));
  }
  return out;
}
function routeOf(report: ReturnType<typeof resolveMepRoutes>, id: string) {
  const r = report.routes.find((item) => item.route.id === id);
  assert.ok(r, `缺失路由 ${id}`);
  return r!;
}

test('C1：东墙墙插走地支线——关系步、端点跟随、正交无折返、算量无悬空', () => {
  const all = loadAll();
  const { report, takeoff } = resolveChain(all, all.furnishings);
  assert.deepEqual(report.diagnostics, [], '全量路由解算须无诊断');
  assert.doesNotThrow(() => validateMepCoordination(all.coordination, resolveChain(all, all.furnishings).sources), '迁移后 coordination 须通过 schema 校验');

  // 共享基准只声明一次，裁定值独立断言：竖井声明须等于 R-S3 裁定坐标。逐点等价若全从当前声明推导，
  // shaft.x 误改会双侧同移而测不出——本断言是独立的第二道防线。2026-12-06 走地整改落地沿用：
  // 走地支线里 8 条仍以竖井为垫层汇流出口，竖井轴值仍是它们的共同基准。
  assert.equal(all.coordination.shafts.length, 1, 'shafts 表须只有一口竖井声明');
  const shaft = all.coordination.shafts[0];
  assert.equal(shaft.id, 'shaft_entry');
  assert.equal(shaft.x, RULED_SHAFT.x, `竖井 x 须为 R-S3 裁定值 ${RULED_SHAFT.x}`);
  assert.equal(shaft.z, RULED_SHAFT.z, `竖井 z 须为 R-S3 裁定值 ${RULED_SHAFT.z}`);
  assert.equal(shaft.y, RULED_SHAFT.y, '竖井 y 须为 R-S3 裁定值 0.02');
  assert.deepEqual(
    all.coordination.routes.filter((r) => r.via.some((s: any) => s.shaft)).map((r) => r.id).sort(),
    [...SHAFT_USERS].sort(),
    '引用竖井的路线清单须与 SHAFT_USERS 一致',
  );
  for (const id of SHAFT_USERS) {
    const route = all.coordination.routes.find((r) => r.id === id)!;
    assert.ok(route.via.filter((s: any) => s.shaft).every((s: any) => s.shaft === 'shaft_entry'), `${id} 各步须引用同一竖井`);
  }

  // 东墙墙插走地支线（2026-12-05 走地整改：自上游垫层汇流点 (11.15, 0.02, 4.10) 南行
  // 到墙插 z 再东行接入、末段上墙至 0.30m；2026-12-10 批 A：中心地插取消后，from 由
  // sock_living_center 改回该上游节点，本支线成为客厅走地电源的存活支线）。
  const route = all.coordination.routes.find((r) => r.id === ROUTE_C)!;
  assert.ok(route, `${ROUTE_C} 必须存在`);
  assert.deepEqual(route.via.map((s: any) => s.kind), ['axis_run', 'axis_run', 'vertical_to'], `${ROUTE_C} via 须为南行 + 东行 + 上墙三步`);
  assert.ok(route.via.every((step: any) => !isMepViaCoordinate(step)), 'via 须全为关系步');
  assert.equal(route.method, 'floor_branch_candidate');
  assert.equal(route.layer, 'strong_power');
  assert.equal(route.diameter, 0.02);
  assert.equal(route.status, 'inferred');
  assert.equal(route.source_status, 'proposed');
  assert.equal(route.construction_status, 'pending');
  assert.equal(route.to, 'sock_living_water');
  assert.equal(route.from_height, 0.02);
  assert.equal(route.to_height, 0.3);
  assert.deepEqual(
    { x: (route.from as { x: number }).x, z: (route.from as { z: number }).z },
    { x: 11.15, z: 4.1 },
    `${ROUTE_C} 起点须为上游垫层汇流点（内联坐标，设计钉值）`,
  );

  const r = routeOf(report, ROUTE_C);
  assert.deepEqual(r.unresolved, [], `${ROUTE_C} 须解出`);
  assert.deepEqual(r.diagnostics, [], `${ROUTE_C} 须无诊断`);
  const from = r.from!;
  const to = r.to!;
  const fromHeight = r.route.from_height!;
  const toHeight = r.route.to_height!;
  // 拓扑不变式：汇流点 → 南行至墙插 z → 东行接入 → 上墙至 0.30m，dedup 后 4 点；
  // 原始折线 5 点：末点重复（vertical_to 落点与 to 端点同坐标，见 dedup 注释）。
  assert.equal(r.points.length, 5, `${ROUTE_C} 折线须为 5 点（含末点重复）`);
  assert.equal(dedup(r.points).length, 4, `${ROUTE_C} dedup 后须为 4 点`);
  assertPointClose(r.points[0], { ...from, y: fromHeight }, `${ROUTE_C} 起点须为 from + from_height`);
  assertPointClose(r.points[r.points.length - 1], { ...to, y: toHeight }, `${ROUTE_C} 终点须为 to + to_height`);
  // 末点重复是 vertical_to 落点与 to 端点同坐标所致（解析器行为），非几何错误；
  // 其余位置不得含连续重复点。
  assert.deepEqual(r.points.slice(0, -1), dedup(r.points), `${ROUTE_C} 除末点重复外不得含连续重复点`);
  assertOrthogonal(r.points, ROUTE_C);
  assertNoRetrace(r.points, ROUTE_C);
  const yChanging = r.points.slice(1)
    .map((p, i) => ({ i: i + 1, dy: (p.y ?? 0) - (r.points[i].y ?? 0) }))
    .filter((s) => Math.abs(s.dy) > TOL);
  assert.equal(yChanging.length, 1, `${ROUTE_C} 须恰一段改 y（上墙）`);
  assert.equal(yChanging[0].i, 3, `${ROUTE_C} 上墙段须为第 3 段`);
  assert.ok(Math.abs((r.points[0].y ?? 0) - 0.02) <= TOL, `${ROUTE_C} 须走 y=0.02 垫层`);
  const zChanging = r.points.slice(1)
    .map((p, i) => ({ i: i + 1, dz: p.z - r.points[i].z }))
    .filter((s) => Math.abs(s.dz) > TOL);
  assert.equal(zChanging.length, 1, `${ROUTE_C} 须恰一段改 z（南行）`);
  assert.equal(zChanging[0].i, 1, `${ROUTE_C} 南行段须为第 1 段`);
  assert.ok(Math.abs(r.points[1].x - from.x) <= TOL && Math.abs(r.points[1].z - to.z) <= TOL, `${ROUTE_C} 南行段终点须落在 from 的 x、to 的 z 上`);
  const xChanging = r.points.slice(1)
    .map((p, i) => ({ i: i + 1, dx: p.x - r.points[i].x }))
    .filter((s) => Math.abs(s.dx) > TOL);
  assert.equal(xChanging.length, 1, `${ROUTE_C} 须恰一段改 x（东行接入）`);
  assert.equal(xChanging[0].i, 2, `${ROUTE_C} 接入段须为第 2 段`);
  // 长度钉当前生产快照（变更探测器）：平面 6.027m、三维 6.307m（末段上墙 0.28m）。
  assert.ok(Math.abs(planLength(r.points) - ROUTE_C_PLAN_M) <= TOL, `${ROUTE_C} 平面长度须为 ${ROUTE_C_PLAN_M}，实际 ${planLength(r.points)}`);
  assert.ok(Math.abs(length3d(r.points) - ROUTE_C_3D_M) <= TOL, `${ROUTE_C} 三维长度须为 ${ROUTE_C_3D_M}，实际 ${length3d(r.points)}`);

  // 算量：墙插支线须进量、无 unresolved（材料算量另见 C3 等价测试）。
  assert.ok(!takeoff.unresolved.some((item) => item.id === ROUTE_C), `算量 unresolved 不得含 ${ROUTE_C}`);

  // 红线路由 strong-ded-bathheaters-mbath：穿柜冲突由顶封 25mm 线槽解决，改道裁定作废；
  // 2026-11-23 通长假梁后走廊轴先收 z=4.48 再西行，多一步 axis_run，2026-12-02 起贴 w_mbath_east 东脸
  // 南行再穿东墙。仍是关系步，不许退回绝对 via；2026-12-06 走地整改未动本路由。
  const mbath = all.coordination.routes.find((r) => r.id === 'strong-ded-bathheaters-mbath')!;
  assert.deepEqual(mbath.via.map((s: any) => s.kind), [...MBATH_KINDS], 'mbath 路由 via 须为通长假梁改道后的关系步');
  assert.ok(!mbath.via.some(isMepViaCoordinate), 'mbath 路由须不再含绝对坐标步');
});
test('C2：沙发 +0.20m——只改一处声明，家具全跟随、墙插支线不动，恢复后几何复原', () => {
  const all = loadAll();
  const before = resolveChain(all, all.furnishings);
  assert.deepEqual(before.diagnostics, [], '基线家具解算须无诊断');
  assert.deepEqual(before.pointDiagnostics, [], '基线点位解算须无诊断');

  const moved = JSON.parse(JSON.stringify(all.furnishings)) as FurnishingsYaml;
  const movedSofa = moved.living_dining.find((i) => i.id === 'ld.sofa_3seat')!;
  const originalZ = movedSofa.anchor?.offset?.z;
  assert.ok(typeof originalZ === 'number', '实验前置：沙发须有 anchor offset dz');
  movedSofa.anchor!.offset!.z = originalZ + MOVE;
  const changed = leafDiffPaths(all.furnishings, moved);
  const sofaIndex = all.furnishings.living_dining.findIndex((i) => i.id === 'ld.sofa_3seat');
  assert.deepEqual(changed, [`living_dining.${sofaIndex}.anchor.offset.z`], '实验只能改动一处声明');

  const after = resolveChain(all, moved);
  assert.deepEqual(after.diagnostics, [], '移动后家具解算须无诊断');
  assert.deepEqual(after.pointDiagnostics, [], '移动后点位解算须无诊断');
  const pos = (m: Map<string, { x: number; z: number }>, id: string) => {
    const p = m.get(id);
    assert.ok(p, `缺失 ${id} 的解算位置`);
    return p!;
  };
  const fBefore = new Map([...before.placements.entries()].map(([id, p]) => [id, { x: p.x, z: p.z }]));
  const fAfter = new Map([...after.placements.entries()].map(([id, p]) => [id, { x: p.x, z: p.z }]));

  // 家具跟随（2026-12-10 批 A：落地灯与中心地插已删，不再跟随；2026-12-10 半去客厅化：
  // 原圆几 ld.coffee_table 已删，改边几 + 脚凳；低柜改锚沙发，随沙发走）。
  for (const id of ['ld.sofa_3seat', 'ld.side_table', 'ld.footstool', 'ld.sofa_back_rattan_tv']) {
    const b = pos(fBefore, id);
    const a = pos(fAfter, id);
    assert.ok(Math.abs(a.x - b.x) <= TOL, `${id} x 不得移动`);
    assert.ok(Math.abs((a.z - b.z) - MOVE) <= TOL, `${id} z 须南移 0.20m`);
  }
  // 固定对象不动：电视、强电箱。
  for (const id of ['ld.tv_65']) {
    const b = pos(fBefore, id);
    const a = pos(fAfter, id);
    assert.ok(Math.abs(a.x - b.x) <= TOL && Math.abs(a.z - b.z) <= TOL, `${id} 不得移动`);
  }
  for (const id of ['panel_strong_entry_left']) {
    const b = pos(before.points, id);
    const a = pos(after.points, id);
    assert.ok(Math.abs(a.x - b.x) <= TOL && Math.abs(a.z - b.z) <= TOL, `${id} 不得移动`);
  }

  // 东墙墙插支线：起终点均为固定点（上游汇流点 + 东墙墙插），不随沙发移动。
  for (const id of [ROUTE_C]) {
    const rb = routeOf(before.report, id);
    const ra = routeOf(after.report, id);
    assert.deepEqual(ra.unresolved, [], `${id} 移动后须解出`);
    assert.equal(ra.points.length, rb.points.length, `${id} 移动前后点数须一致`);
    assert.equal(ra.points.length, 5, `${id} 移动后折线仍为 5 点（含末点重复）`);
    assert.deepEqual(ra.points, rb.points, `${id} 沙发移动后折线须完全不变`);
    assert.ok(Math.abs(planLength(ra.points) - planLength(rb.points)) <= TOL, `${id} 平面长度须不变`);
    assert.ok(Math.abs(length3d(ra.points) - length3d(rb.points)) <= TOL, `${id} 三维长度须不变`);
    assertOrthogonal(ra.points, `${id} 移动后`);
  }

  // 恢复：用原始配置重解，几何与诊断完全复原。
  const restored = resolveChain(all, all.furnishings);
  for (const id of [ROUTE_C]) {
    assert.deepEqual(restored.report.routes.find((r) => r.route.id === id)!.points, before.report.routes.find((r) => r.route.id === id)!.points, `${id} 恢复后折线须与实验前完全一致`);
    assert.deepEqual(restored.report.routes.find((r) => r.route.id === id)!.diagnostics, [], `${id} 恢复后须无诊断`);
  }
});

test('C3：算量自洽——takeoff 各输出由同一份解算结果独立重算', () => {
  const all = loadAll();
  const { report, takeoff } = resolveChain(all, all.furnishings);

  // 1. 确定性：同一份输入重算，结果逐项一致。
  const again = computeMepTakeoff({
    electrical: all.electrical as any,
    plumbing: all.plumbing as any,
    circuits: all.topology.circuits,
    controls: all.topology.controls ?? [],
    routes: all.coordination.routes,
    resolution: report,
    rules: all.rules,
  });
  assert.deepEqual(again, takeoff, '同一份输入重算 takeoff 须逐项一致');

  // 2. 各总量由解算结果独立重算（与 takeoff 同口径的过滤：covered 层、已解出、
  //    physical、端点未延期；下引仅当 rules.include_terminal_drop 开启）。
  const covered = new Set(all.rules.covered_layers);
  const elecById = new Map(all.electrical.map((p: any) => [p.id, p]));
  const pointHeights = new Map<string, number>();
  for (const p of [...all.electrical, ...all.plumbing]) {
    if (p.height !== undefined) pointHeights.set(p.id, p.height);
  }
  // 只有 position_status/status 都为 pending 的点位才延期（与 takeoff 同口径）。
  const isDeferred = (p: any): boolean => p !== undefined && p.position_status === 'pending' && p.status === 'pending';
  const counted = (route: any): { drawn: number; drop: number; fromStub: number; points: Array<{ x: number; z: number; y?: number }> } | null => {
    if (!covered.has(route.layer)) return null;
    const res = report.routes.find((item) => item.route.id === route.id);
    if (!res || res.unresolved.length > 0 || !res.metadata.physicalRoute) return null;
    if ([route.from, route.to].some((e: any) => typeof e === 'string' && isDeferred(elecById.get(e)))) return null;
    const drawn = length3d(res.points);
    let drop = 0;
    if (all.rules.include_terminal_drop && typeof route.to === 'string' && pointHeights.has(route.to)) {
      const lastY = res.points[res.points.length - 1]?.y;
      const h = pointHeights.get(route.to)!;
      if (lastY !== undefined && lastY > h) drop = lastY - h;
    }
    // 起点竖直 stub（terminalDrop 的镜像，量价算法审计 D3）：折线起点标高
    // 高于起点位安装高度时，位点到折线起点那段竖直管/线同样进层长与
    // terminalDropM（takeoff 侧 fromDrop）；只计 to 端会少算 13 条路由
    // 共 0.2962m（强电 3 条 0.15m）。
    let fromStub = 0;
    if (all.rules.include_terminal_drop && typeof route.from === 'string' && pointHeights.has(route.from)) {
      const firstY = res.points[0]?.y;
      const h = pointHeights.get(route.from)!;
      if (firstY !== undefined && firstY > h) fromStub = firstY - h;
    }
    return { drawn, drop, fromStub, points: res.points };
  };
  let strongSum = 0;
  let dropSum = 0;
  const drawnPaths: Array<Array<{ x: number; z: number }>> = [];
  const strongPaths: Array<Array<{ x: number; z: number }>> = [];
  let livingSum = 0;
  for (const route of all.coordination.routes) {
    const c = counted(route);
    if (!c) continue;
    // 2026-12-06 浴霸线控面板追改：信号管不进强电/终端下引材料量，但仍进画线并集诊断。
    const controllerSignal = route.layer === 'strong_power' && [route.from, route.to].some((e: any) => typeof e === 'string' && elecById.get(e)?.type === 'ac_controller');
    if (route.layer === 'strong_power') {
      if (!controllerSignal) strongSum += c.drawn + c.drop + c.fromStub;
      strongPaths.push(c.points.map((p) => ({ x: p.x, z: p.z })));
    }
    if (!controllerSignal) dropSum += c.drop + c.fromStub;
    drawnPaths.push(c.points.map((p) => ({ x: p.x, z: p.z })));
    if (!controllerSignal && typeof route.to === 'string' && elecById.get(route.to)?.room === 'living_dining') livingSum += c.drawn;
  }
  const close = (a: number, b: number, what: string): void => {
    assert.ok(Math.abs(a - b) <= 1e-6, `${what}：takeoff ${a} vs 独立重算 ${b}`);
  };
  close(takeoff.conduit.strongPowerM, strongSum, '强电管长须等于各条已画线强电路由（三维长 + 终端下引）之和');
  close(takeoff.conduit.terminalDropM, dropSum, '终端下引总量须等于各条路由下引之和');
  close(takeoff.conduit.drawnRouteUnionM, unionPlanLength(drawnPaths), '画线并集总长须等于已画线路由平面路径的网格并集');
  close(takeoff.conduit.strongPowerUnionAllM, unionPlanLength(strongPaths), '强电画线并集须等于强电路由平面路径的网格并集');
  close(takeoff.coverage.byRoom.living_dining?.drawnRouteM ?? 0, livingSum, '客餐厅画线长须等于终点在客餐厅的路由三维长之和');

  // 3. 报价门与 blocker 清单同源：可报价当且仅当 blocker 为空；error 级不得存在。
  assert.equal(takeoff.feasibleForQuote, takeoff.blockers.length === 0, '可报价标志须与 blocker 清单同源');
  assert.ok(takeoff.blockers.every((b) => b.kind !== 'error'), `error 级 blocker 不得存在：${JSON.stringify(takeoff.blockers.filter((b) => b.kind === 'error'))}`);
  assert.ok(takeoff.unresolved.every((u) => u.kind !== 'error'), `error 级 unresolved 不得存在：${JSON.stringify(takeoff.unresolved.filter((u) => u.kind === 'error'))}`);
});

test('C4：反例——断引用/不一致一律 fail-closed，不出局部几何', () => {
  const all = loadAll();
  const base = resolveChain(all, all.furnishings);
  assert.deepEqual(base.report.diagnostics, [], '基线须无诊断');

  // (1) 共享轴缺失。
  const noShaftCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  noShaftCoord.shafts = [];
  const noShaft = resolveMepRoutes(noShaftCoord, base.sources);
  // 受牵连的路由即引用同一竖井的路由，从配置推导、不钉死条数（后续批迁移更多路由
  // 上同一竖井时本断言仍成立；2026-12-10 批 A：中心地插支线已删，不在其中）。
  const shaftUsers = all.coordination.routes.filter((r) =>
    r.via.some((s: any) => !isMepViaCoordinate(s) && s.shaft === 'shaft_entry'),
  );
  for (const id of shaftUsers.map((r) => r.id)) {
    const r = routeOf(noShaft, id);
    assert.deepEqual(r.unresolved, ['via'], `${id} 竖井缺失须 via 未解`);
    assert.deepEqual(r.points, [], `${id} 竖井缺失不得出局部几何`);
    assert.match(r.diagnostics[0], /引用未知竖井 "shaft_entry"/, `${id} 诊断须点名竖井`);
  }
  // 其余路由不受影响（仍全解出）；受牵连的须恰好是引用该竖井的路由。
  assert.equal(noShaft.routes.filter((r) => r.unresolved.length === 0).length, noShaft.routes.length - shaftUsers.length, '其余路由不得被牵连');
  assert.deepEqual(noShaft.routes.filter((r) => r.unresolved.length > 0).map((r) => r.route.id).sort(), shaftUsers.map((r) => r.id).sort(), '受牵连的须恰好是引用该竖井的路由');

  // (2) 共享轴 z 与落点不一致（1.99 vs 2.01，差 0.020m）。
  // 2026-11-30 阶段 2 几何重标：from 端点 panel_strong_entry_left 解算 z 3.00→2.43，
  // 注入的失配值随之由 2.96 改 2.41，保持「差 0.020m」这个反例量级。
  // 2026-12-02 强弱电箱北移至岛台处（PR #272）：from 端点解算 z 2.43→2.01，
  // 注入的失配值随之由 2.41 改 1.99，保持「差 0.020m」这个反例量级。
  const staleCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  staleCoord.shafts[0].z = 1.47; // 2026-12-19 强电箱移位后 from.z=1.49，注入失配 1.47 保持差 0.020m
  const stale = resolveMepRoutes(staleCoord, base.sources);
  for (const id of [shaftUsers[0].id]) {
    const r = routeOf(stale, id);
    assert.deepEqual(r.unresolved, ['via'], `${id} 竖井 z 不一致须 via 未解`);
    assert.deepEqual(r.points, [], `${id} 竖井 z 不一致不得出局部几何`);
    assert.match(r.diagnostics[0], /差 0\.020m，超过 0\.005m/, `${id} 诊断须写明差值`);
  }

  // (3) 墙插端点断引用。
  const brokenToCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  brokenToCoord.routes.find((r) => r.id === ROUTE_C)!.to = 'sock_living_water_missing';
  const brokenTo = resolveMepRoutes(brokenToCoord, base.sources);
  const brokenRoute = routeOf(brokenTo, ROUTE_C);
  assert.ok(brokenRoute.unresolved.includes('to'), '断引用端点须报 to 未解');
  assert.ok(brokenRoute.unresolved.includes('via'), '断引用端点须连带 via 未解（axis_run x to to 无终点）');
  assert.deepEqual(brokenRoute.points, [], '断引用端点不得出局部几何');
  assert.deepEqual(routeOf(brokenTo, 'strong-power-weakbox').unresolved, [], '另一竖井共用路由不得被牵连');

  // (4) 新关系步缺上下文：from 端点断引用，横移步无起点。
  const brokenFromCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  brokenFromCoord.routes.find((r) => r.id === ROUTE_C)!.from = 'panel_strong_entry_left_missing';
  const brokenFrom = resolveMepRoutes(brokenFromCoord, base.sources);
  const brokenFromRoute = routeOf(brokenFrom, ROUTE_C);
  assert.ok(brokenFromRoute.unresolved.includes('from'), 'from 断引用须报 from 未解');
  assert.ok(brokenFromRoute.unresolved.includes('via'), 'from 断引用须连带 via 未解');
  assert.deepEqual(brokenFromRoute.points, [], 'from 断引用不得出局部几何');

  // (5a) 算量：求解失败的路由进 unresolved(error)，可报价标志随之变假。
  const brokenTakeoff = computeMepTakeoff({
    electrical: all.electrical as any,
    plumbing: all.plumbing as any,
    circuits: all.topology.circuits,
    controls: all.topology.controls ?? [],
    routes: noShaftCoord.routes,
    resolution: noShaft,
    rules: all.rules,
  });
  for (const id of shaftUsers.map((r) => r.id)) {
    const entry = brokenTakeoff.unresolved.find((u) => u.id === id);
    assert.ok(entry, `算量 unresolved 须含 ${id}`);
    assert.equal(entry!.kind, 'error', `${id} 须为 error 级（不可报价）`);
  }
  assert.equal(brokenTakeoff.feasibleForQuote, false, '求解失败时 feasibleForQuote 须为 false');
  const healthyIds = new Set(base.takeoff.unresolved.map((u) => u.id));
  const newIds = brokenTakeoff.unresolved.map((u) => u.id).filter((id) => !healthyIds.has(id));
  assert.deepEqual(newIds.sort(), shaftUsers.map((r) => r.id).sort(), '新增 unresolved 须恰为引用该竖井的路由（无牵连）');

  // (5b) DXF：同一求解失败进装配 errors，该路由折线不进图。
  // 2026-11-30 阶段 2 几何重标：夹具里的强电箱落点同步到新解算值 (10.9255,2.43)
  // （w_ent_west 中线 x 11.11→10.9855、南端 z 3.00→2.45，along 0.02），否则
  // from_face_jog 的「竖井 z 须与 from.z 一致」在本夹具里就失配。
  // 2026-12-02 强弱电箱北移至岛台处（PR #272）：强电箱沿位 0.02→0.44 →
  // 解算 (10.9255,2.01)，夹具落点同步，否则同上失配。
  const dxfSources = {
    electrical: [
      { id: 'panel_strong_entry_left', room: 'living_dining', type: 'strong_panel', absolute: true, x: 10.6355, z: 1.49, height: 1.65 }, // 2026-12-19 强电箱挪烟管南侧门垛解算位
      { id: 'sock_living_water', room: 'living_dining', type: 'socket', absolute: true, x: 13.43, z: 7.847, height: 0.3 },
    ],
    plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [],
  } as any;
  const dxfLayers = Object.fromEntries(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'].map((id) => [id, { label: id, color: '#fff', height: 2.55 }]));
  const dxfCoord = {
    version: 'test', status: 'test', layers: dxfLayers, junctions: [],
    routes: [{
      id: ROUTE_C, layer: 'strong_power', status: 'inferred', source_status: 'proposed', construction_status: 'pending',
      method: 'floor_branch_candidate', diameter: 0.02, from_height: 1.65, to_height: 0.02,
      from: 'panel_strong_entry_left', to: 'sock_living_water',
      via: [
        { kind: 'from_face_jog', shaft: 'shaft_entry' },
        { kind: 'from_drop', shaft: 'shaft_entry' },
        { kind: 'shaft_run', shaft: 'shaft_entry' },
      ],
    }],
    shafts: [],
  } as unknown as MepCoordination;
  const brokenDxf = buildProjectDxf({ house: { furnishings: {}, sceneElements: [] }, mep: { coordination: dxfCoord, sources: dxfSources } });
  assert.ok(brokenDxf.errors.some((e) => e.includes(ROUTE_C)), 'DXF errors 须点名失败路由');
  // 竖井轴 x 的毫米坐标由 R-S3 裁定值派生，不钉手写字面量。
  // 2026-11-30 阶段 2 几何重标：裁定值 11.05→10.8655 已不是整千毫米，故按 DXF 的
  // 4 位小数格式取串（旧 String(round(x*1000)) 只对整千值成立）。
  const shaftXmm = (RULED_SHAFT.x * 1000).toFixed(4);
  assert.ok(!brokenDxf.dxf.includes(shaftXmm), 'DXF 不得出失败路由的折线（竖井轴 x 的毫米坐标不得出现）');
  // 健康对照：竖井在表时同一通道出图、errors 为空、折线在图内。
  const healthyCoord = JSON.parse(JSON.stringify(dxfCoord)) as MepCoordination;
  healthyCoord.shafts = [{ ...RULED_SHAFT }];
  const healthyDxf = buildProjectDxf({ house: { furnishings: {}, sceneElements: [] }, mep: { coordination: healthyCoord, sources: dxfSources } });
  assert.deepEqual(healthyDxf.errors, [], '健康竖井时 DXF 须无 errors');
  assert.ok(healthyDxf.dxf.includes(shaftXmm), '健康竖井时 DXF 须含竖井轴折线');
});
