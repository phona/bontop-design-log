import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  MepCoordinationSchema,
  MepRouteSchema,
  MepViaStepSchema,
  endpointSourcesFromFacts,
  isMepViaCoordinate,
  mepRoutePoints,
  parseMepCoordination,
  resolveMepRoutes,
  resolveMepViaSteps,
  type MepCoordination,
  type MepEndpointSources,
  type MepRoute,
} from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit } from '../../shared/mep-takeoff.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, ProjectRenderFacts, VertexLayoutYaml } from '../../shared/types.js';

/**
 * axis_corner 关系步 + route.via_height 单点声明（issue #98 MEP batch 7，风管家族）：
 * 送/回风 via y 是手写中间值（送风 2.66、回风 2.70、bottom 2.62），无可声明的派生规则
 * （from_height − 固定落差 / to_height + 固定值均不成立），故不套 from_face_jog
 * （取 from_height 会改几何）也不套 slope_run；平面每轴独立取 from / to / 数值字面，
 * 高度只取 route.via_height 单点声明，缺失/越权一律 fail-closed。
 * 12 条已迁、0 条留绝对（理由见各路由 reason 与下方 C1 测试；2026-12-28 双出风面板：四卧回风口
 * 改工程面板回风条、自带心移出 130mm，return-air-master/study/parent/child 的「留绝对纯竖向下引」
 * 登记作废，via 改 axis_corner (from.x, to.z) + via_height 2.70 短正交跳线）；验收六层见本文件 C1–C4。
 */

const layerNames = ['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'] as const;
const layers = Object.fromEntries(layerNames.map((id) => [id, { label: id, color: '#fff', height: 2.5 }])) as MepCoordination['layers'];
const emptySources: MepEndpointSources = { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] };

function airRoute(id: string, via: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, layer: 'supply_air', status: 'inferred', source_status: 'preliminary',
    construction_status: 'pending', method: 'rectangular',
    width: 0.25, depth: 0.18, height: 0.20,
    from_height: 2.68, to_height: 2.65, via_height: 2.66,
    from: { x: 10.3, z: 4.75 }, to: { x: 11.45, z: 5.56 }, via,
    ...extra,
  };
}

function airConfig(routes: Array<Record<string, unknown>>): MepCoordination {
  return MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes, junctions: [] });
}

function assertPointsClose(
  actual: ReadonlyArray<{ x: number; y?: number; z: number }>,
  expected: ReadonlyArray<[number, number, number]>,
  where: string,
  tolerance = 1e-9,
): void {
  assert.equal(actual.length, expected.length, `${where}: point count ${actual.length} !== ${expected.length}`);
  for (let index = 0; index < expected.length; index += 1) {
    const [x, y, z] = expected[index];
    assert.ok(Math.abs(actual[index].x - x) <= tolerance, `${where}[${index}].x ${actual[index].x} !== ${x}`);
    assert.ok(Math.abs((actual[index].y ?? NaN) - y) <= tolerance, `${where}[${index}].y ${actual[index].y} !== ${y}`);
    assert.ok(Math.abs(actual[index].z - z) <= tolerance, `${where}[${index}].z ${actual[index].z} !== ${z}`);
  }
}

function planLength(points: ReadonlyArray<{ x: number; z: number }>): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i += 1) total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].z - points[i].z);
  return total;
}

function length3d(points: ReadonlyArray<{ x: number; y?: number; z: number }>): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    total += Math.sqrt((points[i + 1].x - points[i].x) ** 2 + ((points[i + 1].y ?? 0) - (points[i].y ?? 0)) ** 2 + (points[i + 1].z - points[i].z) ** 2);
  }
  return total;
}

const TOL = 1e-9;
/** 连续重复点去重。 */
function dedup(points: ReadonlyArray<{ x: number; y?: number; z: number }>): Array<{ x: number; y?: number; z: number }> {
  const out: Array<{ x: number; y?: number; z: number }> = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(p.x - last.x) <= TOL && Math.abs(p.z - last.z) <= TOL && Math.abs((p.y ?? 0) - (last.y ?? 0)) <= TOL) continue;
    out.push({ ...p });
  }
  return out;
}
function assertOrthogonal(points: ReadonlyArray<{ x: number; z: number }>, what: string): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    assert.ok(Math.abs(a.x - b.x) <= TOL || Math.abs(a.z - b.z) <= TOL, `${what} 第 ${i} 段不是正交段`);
  }
}
/** 端点须为声明 from/to（+ from_height/to_height）：解算不得改端点。 */
function assertEndpoints(r: ReturnType<typeof routeOf>, what: string): void {
  const first = r.points[0];
  const last = r.points[r.points.length - 1];
  assert.ok(first, `${what} 折线不得为空`);
  assertPointsClose([first], [[r.from!.x, r.route.from_height!, r.from!.z]], `${what} 起点须为 from + from_height`);
  assertPointsClose([last], [[r.to!.x, (r.route.to_height ?? r.to!.y)!, r.to!.z]], `${what} 终点须为 to + to_height`);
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
/**
 * 无发明坐标：折线每个点的 x/z 须来自当轮声明——端点、任一轴线值、任一竖井坐标、
 * 本路由任一步的数值 to 目标，或任一 axis_corner 步的数值 x/z（风管行值即此类声明）。
 * 解算器只组合声明值，不编造新坐标。
 */
function assertNoInventedCoords(
  r: ReturnType<typeof routeOf>,
  axes: MepCoordination['axes'],
  shafts: MepCoordination['shafts'],
  what: string,
): void {
  const xs = new Set<number>([r.from!.x, r.to!.x]);
  const zs = new Set<number>([r.from!.z, r.to!.z]);
  for (const a of axes) (a.axis === 'x' ? xs : zs).add(a.value);
  for (const s of shafts) {
    xs.add(s.x);
    zs.add(s.z);
  }
  for (const step of r.route.via as any[]) {
    if (typeof step.to === 'number') {
      xs.add(step.to);
      zs.add(step.to);
    }
    if (typeof step.x === 'number') xs.add(step.x);
    if (typeof step.z === 'number') zs.add(step.z);
  }
  for (const p of r.points) {
    assert.ok([...xs].some((v) => Math.abs(p.x - v) <= TOL), `${what} 点 x=${p.x} 不在任何声明值中`);
    assert.ok([...zs].some((v) => Math.abs(p.z - v) <= TOL), `${what} 点 z=${p.z} 不在任何声明值中`);
  }
}
/**
 * 无发明标高：折线每个点的 y 须来自当轮声明——from_height、to_height、via_height、
 * 任一绝对步的 y、或任一竖井的 y。解算器只组合声明标高，不编造新高度。
 */
function assertDeclaredHeights(
  r: ReturnType<typeof routeOf>,
  shafts: MepCoordination['shafts'],
  what: string,
): void {
  const ys = new Set<number>();
  if (r.route.from_height !== undefined) ys.add(r.route.from_height);
  if (r.route.to_height !== undefined) ys.add(r.route.to_height);
  if (typeof (r.route as { via_height?: unknown }).via_height === 'number') ys.add((r.route as { via_height: number }).via_height);
  for (const step of r.route.via as any[]) {
    if (typeof step.y === 'number') ys.add(step.y);
  }
  for (const s of shafts) ys.add(s.y);
  for (const p of r.points) {
    if (p.y === undefined) continue;
    assert.ok([...ys].some((v) => Math.abs(p.y! - v) <= TOL), `${what} 点 y=${p.y} 不在任何声明高度中`);
  }
}
/** 无连续重复点（风管末步落点在 via_height、端点在 to_height，高度恒不同，无末点追加重复）。 */
function assertNoDuplicates(points: ReadonlyArray<{ x: number; y?: number; z: number }>, what: string): void {
  assert.equal(dedup(points).length, points.length, `${what} 不得含连续重复点`);
}
/**
 * 风管路由持续不变式：端点 + 正交 + 点数（from + 每步一落点 + to）+ 无连续重复点
 * + 无往返折返 + 无发明坐标/标高。历史逐点等价证明在 batch 7 PR 记录与 git 历史里，不在套件里。
 */
function assertAirRouteInvariants(
  r: ReturnType<typeof routeOf>,
  coordination: MepCoordination,
  what: string,
): void {
  assert.deepEqual(r.unresolved, [], `${what} 须解出`);
  assert.deepEqual(r.diagnostics, [], `${what} 须无诊断`);
  assertEndpoints(r, what);
  assertOrthogonal(r.points, what);
  assert.equal(r.points.length, r.route.via.length + 2, `${what} 点数须为 from + 每步一落点 + to`);
  assertNoDuplicates(r.points, what);
  assertNoRetrace(r.points, what);
  assertNoInventedCoords(r, coordination.axes, coordination.shafts, what);
  assertDeclaredHeights(r, coordination.shafts, what);
}
function routeOf(report: ReturnType<typeof resolveMepRoutes>, id: string) {
  const r = report.routes.find((item) => item.route.id === id);
  assert.ok(r, `缺失路由 ${id}`);
  return r!;
}

// ── 合成：机制 ──────────────────────────────────────────────────────────────

test('axis_corner 两轴各取 from/to/数值，落点逐位等于绝对旧点', () => {
  const config = airConfig([airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
    { kind: 'axis_corner', x: 'to', z: 5.35 },
  ])]);
  const entry = resolveMepRoutes(config, emptySources).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assertPointsClose(entry.points, [
    [10.3, 2.68, 4.75],
    [10.3, 2.66, 5.35],
    [11.45, 2.66, 5.35],
    [11.45, 2.65, 5.56],
  ], 'syn-supply-living');
});

test('axis_corner 机端/终端竖降步（x/z 双 from 或双 to）', () => {
  const config = airConfig([airRoute('syn-return-living', [
    { kind: 'axis_corner', x: 'from', z: 'from' },
    { kind: 'axis_corner', x: 'to', z: 'to' },
  ], { layer: 'return_air', from_height: 2.72, to_height: 2.49, via_height: 2.70 })]);
  const entry = resolveMepRoutes(config, emptySources).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assertPointsClose(entry.points, [
    [10.3, 2.72, 4.75],
    [10.3, 2.70, 4.75],
    [11.45, 2.70, 5.56],
    [11.45, 2.49, 5.56],
  ], 'syn-return-living');
});

test('via_height 单点传播：改一处 via_height，全部 via 点同动、端点不动', () => {
  const base = airConfig([airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
    { kind: 'axis_corner', x: 'to', z: 5.35 },
  ])]);
  const moved = structuredClone(base);
  (moved.routes[0] as Record<string, unknown>).via_height = 2.60;
  const entry = resolveMepRoutes(MepCoordinationSchema.parse(moved), emptySources).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assertPointsClose(entry.points, [
    [10.3, 2.68, 4.75],
    [10.3, 2.60, 5.35],
    [11.45, 2.60, 5.35],
    [11.45, 2.65, 5.56],
  ], 'syn-via-height-2.60');
});

test('axis_corner→slope_run 游标交接：后续坡度跑从 via_height 起算', () => {
  // 游标高度 = via_height 2.66（不是 from_height 2.68）：z 向跑 0.21m、1% 坡，
  // 终端 y = 2.66 − 0.01×0.21 = 2.6579；to_height 缺省时终端标高由末步落点派生。
  const config = airConfig([airRoute('syn-mixed', [
    { kind: 'axis_corner', x: 'to', z: 5.35 },
    { kind: 'slope_run', axis: 'z', to: 'to' },
  ], { slope: 0.01, to_height: undefined })]);
  const entry = resolveMepRoutes(config, emptySources).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assertPointsClose(entry.points, [
    [10.3, 2.68, 4.75],
    [11.45, 2.66, 5.35],
    [11.45, 2.6579, 5.56],
    [11.45, 2.6579, 5.56],
  ], 'syn-mixed', 1e-9);
});

test('回归：全数值 axis_corner 步不是绝对坐标——须走关系分支取 via_height，兼容壳须拒绝', () => {
  // isMepViaCoordinate 只看 x/z 数值时会把 {kind:'axis_corner', x:10.3, z:5.35}
  // 误判为绝对步：求解器透传无 y 点、兼容壳静默接受。带 kind 的步一律是关系步。
  const route = airRoute('syn-numeric', [
    { kind: 'axis_corner', x: 10.3, z: 5.35 },
    { kind: 'axis_corner', x: 'to', z: 5.35 },
  ]);
  const config = airConfig([route]);
  const entry = resolveMepRoutes(config, emptySources).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assert.equal(entry.viaPoints[0].y, 2.66, '数值 axis_corner 步必须带 via_height 高度，不是无 y 绝对点');
  assert.equal(entry.viaPoints[0].x, 10.3);
  assert.throws(
    () => mepRoutePoints(config.routes[0], { x: 10.3, z: 4.75 }, { x: 11.45, z: 5.56 }),
    /含关系型 via 步，须走 resolveMepRoutes/,
  );
});

// ── 合成：反例（fail-closed） ───────────────────────────────────────────────

test('反例：缺 via_height → schema 拒绝且求解器入口拒绝，不出半条几何（红/绿）', () => {
  const withoutHeight = airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
    { kind: 'axis_corner', x: 'to', z: 5.35 },
  ]);
  delete withoutHeight.via_height;
  assert.throws(() => MepRouteSchema.parse(withoutHeight), /MEP route syn-supply-living 含 axis_corner 步，必须声明 via_height/);
  const parsed = MepRouteSchema.parse(airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
    { kind: 'axis_corner', x: 'to', z: 5.35 },
  ]));
  delete (parsed as Record<string, unknown>).via_height;
  const via = resolveMepViaSteps(parsed, { x: 10.3, z: 4.75 }, { x: 11.45, z: 5.56 }, []);
  assert.deepEqual(via.points, []);
  assert.match(via.diagnostic ?? '', /缺少有效 via_height/);
});

test('反例：axis_corner 声明步内 y → schema 拒绝且求解器入口拒绝，不出半条几何（红/绿）', () => {
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', x: 'from', z: 5.35, y: 2.66 }),
    /axis_corner 不得声明 y/,
  );
  const parsed = MepRouteSchema.parse(airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
  ]));
  (parsed.via[0] as Record<string, unknown>).y = 2.66;
  const via = resolveMepViaSteps(parsed, { x: 10.3, z: 4.75 }, { x: 11.45, z: 5.56 }, []);
  assert.deepEqual(via.points, []);
  assert.match(via.diagnostic ?? '', /不得声明 y/);
});

test('反例：axis_corner 越权声明（竖井 / axis / to）→ schema 拒绝（红/绿）', () => {
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', x: 'from', z: 5.35, shaft: 'shaft_entry' }),
    /axis_corner 不引用竖井/,
  );
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', x: 'from', z: 5.35, axis: 'x' }),
    /axis_corner 不走坡度/,
  );
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', x: 'from', z: 5.35, to: 'to' }),
    /axis_corner 不走坡度/,
  );
});

test('反例：axis_corner 缺 x/z → schema 拒绝且求解器入口拒绝，不出半条几何（红/绿）', () => {
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', z: 5.35 }),
    /axis_corner 必须声明 x/,
  );
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'axis_corner', x: 'from' }),
    /axis_corner 必须声明 z/,
  );
  const parsed = MepRouteSchema.parse(airRoute('syn-supply-living', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
  ]));
  delete (parsed.via[0] as Record<string, unknown>).z;
  const via = resolveMepViaSteps(parsed, { x: 10.3, z: 4.75 }, { x: 11.45, z: 5.56 }, []);
  assert.deepEqual(via.points, []);
  assert.match(via.diagnostic ?? '', /缺少 x\/z/);
});

test('反例：未含 axis_corner 的路由声明 via_height → schema 拒绝（未被消费的高度是静默事实）', () => {
  const absolute = airRoute('syn-absolute', [{ x: 10.3, z: 5.35, y: 2.66 }]);
  assert.throws(() => MepRouteSchema.parse(absolute), /MEP route syn-absolute 未含 axis_corner 步，不得声明 via_height/);
  const slopeOnly = airRoute('syn-slope-only', [
    { kind: 'slope_run', axis: 'z', to: 'to' },
  ], { slope: 0.01, to_height: undefined });
  assert.throws(() => MepRouteSchema.parse(slopeOnly), /MEP route syn-slope-only 未含 axis_corner 步，不得声明 via_height/);
});

test('反例：其他步型声明 x/z → schema 拒绝（x/z 只属于 axis_corner）', () => {
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'from_face_jog', shaft: 'shaft_entry', x: 10.74 }),
    /只有 axis_corner 步可声明 x\/z/,
  );
  assert.throws(
    () => MepViaStepSchema.parse({ kind: 'slope_run', axis: 'z', to: 'to', z: 5.35 }),
    /只有 axis_corner 步可声明 x\/z/,
  );
});

test('反例：to/from 断引用 → unresolved 含 to/from 与 via、无不完整几何（红/绿）', () => {
  const brokenFrom = airConfig([airRoute('syn-broken-from', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
  ], { from: 'no_such_anchor' })]);
  const fromEntry = resolveMepRoutes(brokenFrom, emptySources).routes[0];
  assert.deepEqual(fromEntry.unresolved, ['from', 'via']);
  assert.deepEqual(fromEntry.points, []);
  const brokenTo = airConfig([airRoute('syn-broken-to', [
    { kind: 'axis_corner', x: 'from', z: 5.35 },
  ], { to: 'no_such_terminal' })]);
  const toEntry = resolveMepRoutes(brokenTo, emptySources).routes[0];
  assert.deepEqual(toEntry.unresolved, ['to', 'via']);
  assert.deepEqual(toEntry.points, []);
});

// ── 真实配置：C1 等价、C2 传动、C3 对账、C4 反例 ────────────────────────────

const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ProjectRenderFacts['electrical'];
const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as ProjectRenderFacts['plumbing'];
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
const project = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const { mountHosts: realMountHosts } = buildPlacementIndexes({ geometry: { walls: realLayout.walls },
  furnishings: (parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml }).furnishings ?? {},
});
const realSources = endpointSourcesFromFacts(
  { electrical, plumbing, ceiling, hvac },
  pointWallIndexFromElements(realLayout.walls),
  realMountHosts,
);

const AIR_IDS = [
  'supply-air-living', 'return-air-living', 'supply-air-master', 'return-air-master',
  'supply-air-study', 'return-air-study', 'supply-air-parent', 'return-air-parent',
  'supply-air-child', 'return-air-child', 'supply-air-dining', 'return-air-dining',
] as const;
const MIGRATED_IDS = [
  'supply-air-living', 'return-air-living', 'supply-air-master', 'supply-air-child',
  'supply-air-dining', 'return-air-dining', 'supply-air-study', 'supply-air-parent',
  // 2026-12-28 双出风面板：四卧回风口改工程面板回风条、自带心移出 130mm，纯竖向下引不存在，
  // 四条回风路由随迁 axis_corner 关系步（reason 各带同日注）。
  'return-air-master', 'return-air-study', 'return-air-parent', 'return-air-child',
] as const;


function airPoints(report: ReturnType<typeof resolveMepRoutes>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of AIR_IDS) out[id] = JSON.stringify(report.routes.find((item) => item.route.id === id)!.points);
  return out;
}
/**
 * DXF 路由标注由路由自身声明派生，不钉字面。2026-11-30（DXF 审计 P5）起标注 = 编号 + 规格/管径 +
 * 标高（不再写 route.layer 英文 key，也不带说明后缀）：风管规格 = 宽×深 毫米。
 */
function dxfLabel(id: string): string {
  const route = project.routes.find((item) => item.id === id)!;
  const spec = `${Math.round(route.width! * 1000)}×${Math.round(route.depth! * 1000)}`;
  // 2026-12-25 分层变体 supply-air-living 起终同高2.71，DXF 标注同 builder 规则只写单个 H
  return route.from_height === route.to_height ? `${id} ${spec} H${route.from_height}` : `${id} ${spec} H${route.from_height}->${route.to_height}`;
}

test('C1：8 条已迁路由满足持续不变式（端点/正交/点数/无折返/无发明坐标·标高）', () => {
  const report = resolveMepRoutes(project, realSources);
  assert.equal(report.total, 179); // 2026-12-26 业主裁定入户花园给水改走垫层：新增 water-garden-cold-a/b 两条候选线，177→179；2026-12-26 删西筒灯支线 178→177；2026-12-19 v17收口177→178 // 2026-12-17三段打散176→177；2026-12-17 儿童房床头北侧补两条走线 174→176；2026-12-17 镜柜面光主卫补线 173→174；2026-12-16 侧长底短删 6 条底出风支管，177→171；上一态 178 = 2026-12-16 弱电不走吊顶删 weak-ap-master，179→178；上一态 179 = 2026-12-16 四间卧室书房下出风口支管 +4，175→179；上一态 175 = 2026-12-16 业主裁定删 weak-ap 与三条卧室弱电支线，179→175；2026-12-16 删除入户花园退役给排水两点及其 requirement 路线 water-garden-requirement / drain-garden-requirement，181→179；2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance，179→180；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain 走线 strong-power-child-curtain，178→179（上一态 178 = 2026-12-15 删东柜顶第 4 盏筒灯支线后）
  assert.equal(report.unresolved, 0);
  for (const id of MIGRATED_IDS) {
    const entry = routeOf(report, id);
    assertAirRouteInvariants(entry, project, id);
    assert.ok(entry.route.via.every((step) => !isMepViaCoordinate(step)), `${id}: via 须全为关系步`);
  }
});

test('C1：留绝对路由满足持续不变式（端点/正交/点数/无折返/无发明坐标·标高；2026-12-28 双出风面板后清零）', () => {
  const report = resolveMepRoutes(project, realSources);
  const absoluteIds = AIR_IDS.filter((id) => !(MIGRATED_IDS as ReadonlyArray<string>).includes(id));
  assert.equal(absoluteIds.length, 0);
  for (const id of absoluteIds) {
    const entry = routeOf(report, id);
    assertAirRouteInvariants(entry, project, id);
    assert.ok(entry.route.via.every((step) => isMepViaCoordinate(step)), `${id}: via 须全为绝对坐标步`);
    assert.ok((entry.route.reason ?? '').includes('batch 7'), `${id}: reason 须记留绝对的理由`);
  }
});

test('行一致性：回风行居中对齐（侧长底短无下出风行），行值取自终端与路由自身声明', () => {
  const report = resolveMepRoutes(project, realSources);
  const pointsOf = (id: string) => report.routes.find((item) => item.route.id === id)!.points;
  const routeOfProject = (id: string) => project.routes.find((item) => item.id === id)!;
  const terminalOf = (id: string) => realSources.hvacTerminals.find((t) => t.id === id)!;
  const declaredRowZ = (routeId: string): number[] => (routeOfProject(routeId).via as Array<Record<string, unknown>>)
    .filter((s) => s.kind === 'axis_corner' && typeof s.z === 'number')
    .map((s) => s.z as number);
  // 回风行 = 终端声明 z；终端声明 z 须为裁定值 4.705（DEC-2026-10-19-R02 居中行，2026-11-28 业主裁定 B3 两排北移 0.0475m 至吊顶带新中心 4.8775；2026-11-30 阶段 2 几何重标（B2）：ceiling_living 带改 [7.4005,4.355,13.4704,5.51]，两个底面行整行 +0.0275m，回风行 4.6775→4.705。）
  // 下出风行 = 路由 via 声明 z；声明值须为裁定值 5.105（同裁定；2026-11-30 阶段 2 几何重标（B2）同样整行 +0.0275m，4.705+0.40=5.105 保持两排 相距 0.40m）。
  // 两排相距 0.40m，边吊中心 4.8775 ± 0.20。
  // 2026-12-25 体验方案（未定版）：71 贴南立面、底回风中心 z=5.14（机身正下方南半）；
  // 42 移玄关鞋柜上方、回风格栅在底面板靠东，中心 z=3.38（与鞋柜/机身同轴）。
  // 原裁定居中行 4.705（DEC-2026-10-19-R02）随体验方案让位，方案反转须同步回退本表。
  // 2026-12-30实装北移125：return_living 回风行 5.13→5.005；沿革2026-12-28双出风面板行5.14→5.13；dining 行不变。
  for (const [routeId, terminalId, rowZ] of [['return-air-living', 'return_living', 5.005], ['return-air-dining', 'return_dining', 3.38]] as const) {
    const terminal = terminalOf(terminalId);
    assert.equal(terminal.position!.z, rowZ, `${terminalId} 终端 z 须为体验方案行值 ${rowZ}`);
    const pts = pointsOf(routeId);
    assert.ok(Math.abs(pts[pts.length - 1].z - terminal.position!.z) <= 1e-9, `${routeId} 回风行须为终端声明 z`);
    assert.ok(pts.slice(1, -1).every((p) => p.y === routeOfProject(routeId).via_height), `${routeId} via 高度须全为路由声明 via_height`);
  }
  // 侧送行值：中段 z 须为路由 via 声明的数字 z（living/dining 各自声明，不共享）。
  // 2026-12-04 主卧假梁加宽到与走廊同深后，supply-air-master 改为梁内直连（via: []），
  // 无中间 via 点可约束；该规则只对仍有 via 声明的侧送路线成立。
  for (const routeId of ['supply-air-living', 'supply-air-master', 'supply-air-dining'] as const) {
    const declared = declaredRowZ(routeId);
    if (declared.length === 0) {
      assert.ok(routeOfProject(routeId).via.every((step) => !(step as Record<string, unknown>).z || typeof (step as Record<string, unknown>).z !== 'number'), `${routeId} 无数字 z 声明时 via 须为关系步`);
      continue;
    }
    assert.ok(pointsOf(routeId).slice(1, -1).every((p) => declared.includes(p.z)), `${routeId} 侧送行须为 via 声明 z`);
  }
});

test('C2：via_height 2.66→2.60 单点改动，via 点同动、其余 11 条逐字节不动；恢复逐字节还原', () => {
  const baseline = airPoints(resolveMepRoutes(project, realSources));
  const moved = structuredClone(project);
  (moved.routes.find((route) => route.id === 'supply-air-living')! as Record<string, unknown>).via_height = 2.60;
  const movedPoints = airPoints(resolveMepRoutes(moved, realSources));
  const living = JSON.parse(movedPoints['supply-air-living']) as Array<{ x: number; y?: number; z: number }>;
  const livingRoute = project.routes.find((route) => route.id === 'supply-air-living')!;
  // 2026-12-25 体验方案：71 机身中心 x 与南槽中心同为 10.80，via 两拐点重合退化为单拐点
  // （z=5.35），点列 from/via/to 共 3 点。
  assert.equal(living.length, 3, 'supply-air-living 点列应为 from/via/to 三点（单拐点）');
  assert.equal(living[1].y, 2.60, 'via 高度须随 via_height 改动');
  assert.equal(living[0].y, livingRoute.from_height, 'from 高度不得动');
  assert.equal(living[2].y, livingRoute.to_height, 'to 高度不得动');
  for (const id of AIR_IDS.filter((item) => item !== 'supply-air-living')) {
    assert.equal(movedPoints[id], baseline[id], `${id} must not move`);
  }
  const restored = airPoints(resolveMepRoutes(project, realSources));
  assert.deepEqual(restored, baseline, 'revert must restore byte-identical points');
});

test('C2：terminal supply_living 东移 0.30m，终端侧步跟随、机端步不动；其余 11 条逐字节不动', () => {
  const baseline = airPoints(resolveMepRoutes(project, realSources));
  const movedSources: MepEndpointSources = {
    ...realSources,
    hvacTerminals: realSources.hvacTerminals.map((terminal) => terminal.id === 'supply_living'
      ? { ...terminal, position: { ...terminal.position, x: terminal.position.x + 0.30 } }
      : terminal),
  };
  const moved = resolveMepRoutes(project, movedSources);
  const living = moved.routes.find((item) => item.route.id === 'supply-air-living')!;
  assert.deepEqual(living.unresolved, []);
  const baseFromX = routeOf(resolveMepRoutes(project, realSources), 'supply-air-living').from!.x;
  const movedTerminalX = realSources.hvacTerminals.find((t) => t.id === 'supply_living')!.position!.x + 0.30;
  // 体验方案单拐点：via（from.x）不动、to 端点跟随终端，末段斜接由正交不变式另行把守
  // （终端东移的合成探针下末段为斜段，本探针只核 x 跟随语义）。
  assert.ok(Math.abs(living.points[1].x - baseFromX) <= 1e-9, 'via（from.x）不得动');
  assert.ok(Math.abs(living.points[2].x - movedTerminalX) <= 1e-9, 'to 端点须跟随终端');
  const movedPoints = airPoints(moved);
  for (const id of AIR_IDS.filter((item) => item !== 'supply-air-living')) {
    assert.equal(movedPoints[id], baseline[id], `${id} must not move`);
  }
  const restored = airPoints(resolveMepRoutes(project, realSources));
  assert.deepEqual(restored, baseline, 'revert must restore byte-identical points');
});

test('C2：内机 ac_living 东移 0.20m，living 系三条 from 与机端步跟随、终端侧步不动；非 living 风管不动', () => {
  const baseline = airPoints(resolveMepRoutes(project, realSources));
  const movedCeiling = (ceiling as unknown as Array<Record<string, unknown>>).map((zone) => zone.id === 'ac_living'
    ? { ...zone, x: (zone.x as number) + 0.20 }
    : zone);
  const movedSources = endpointSourcesFromFacts(
    { electrical, plumbing, ceiling: movedCeiling as unknown as ProjectRenderFacts['ceiling'], hvac },
    pointWallIndexFromElements(realLayout.walls),
    realMountHosts,
  );
  const moved = resolveMepRoutes(project, movedSources);
  const livingIds = ['supply-air-living', 'return-air-living'] as const;
  // 机端 x = 移动后的内机声明 x（本测试注入 +0.20）；终端 x = 各终端声明 x（不动）。
  const movedFromX = (movedCeiling.find((zone) => zone.id === 'ac_living') as { x: number }).x;
  const terminalX = (id: string) => realSources.hvacTerminals.find((t) => t.id === id)!.position!.x;
  for (const id of livingIds) {
    const entry = moved.routes.find((item) => item.route.id === id)!;
    assert.deepEqual(entry.unresolved, [], `${id} must resolve`);
    assert.ok(Math.abs(entry.points[0].x - movedFromX) <= 1e-9, `${id} from x 须跟随内机`);
  }
  // 机端步（from.x）跟随、终端侧步不动：逐点核对 living 系两条的 x 序列。
  const living = moved.routes.find((item) => item.route.id === 'supply-air-living')!;
  assert.deepEqual(living.points.map((p) => p.x), [movedFromX, movedFromX, terminalX('supply_living')]); // 体验方案单拐点
  const ret = moved.routes.find((item) => item.route.id === 'return-air-living')!;
  assert.deepEqual(ret.points.map((p) => p.x), [movedFromX, movedFromX, terminalX('return_living')]); // 体验方案单拐点（原三拐点在 from.x==to.x 时后两点重合）
  const movedPoints = airPoints(moved);
  for (const id of AIR_IDS.filter((item) => !(livingIds as ReadonlyArray<string>).includes(item))) {
    assert.equal(movedPoints[id], baseline[id], `${id} must not move`);
  }
  const restored = airPoints(resolveMepRoutes(project, realSources));
  assert.deepEqual(restored, baseline, 'revert must restore byte-identical points');
});

test('C3：12 条风管 lint findings 计数+码与基线一致，DXF 与算量同源', () => {
  const lintResult = lintMepCoordination(project, realSources);
  const findingsOf = (id: string) => [...lintResult.errors, ...lintResult.warnings].filter((issue) => issue.routeId === id);
  // 2026-12-06 走地整改落地（设计档 b2756d1d 重放到 6a69e1ef）：本表按落地实算重钉（本夹具不带家具与
  // 剪力墙索引，数字只对本用例的 lint 调用成立，与 verify:mep 全量口径不同）。设计档曾把本表放宽成
  // 「code 在允许集内」；落地按「实算钉、不放宽」改回逐条计数 + 码表。
  const expectedCounts: Record<string, number> = {
    'supply-air-living': 1, /* 2026-12-30实装71北移125、侧送帆布段25→150，supply-air-living段与return-air-living段包络净距<0.03新增route_clearance_unverified 0→1（verify:mep警告总数267不变） */ 'return-air-living': 1, /* 2026-12-25体验方案71贴南立面回风移机身下方，route_overlap消失2→1 */ 'supply-air-master': 0, 'return-air-master': 1, // 2026-12-28 双出风面板：return-air-master 改 axis_corner 短跳线（回风条自带心北移130），起终点重合消失 nonphysical_route→ceiling_clearance_unverified（跳线在带腔 2.70）；上一态 1 = 合并树实算：return-air-living 1→2（远端冷凝水改排北平台新增 1 处 route_overlap 保留）；supply-air-master 1→0（HEAD 主卧吸顶灯移位后近距消失）；历史沿革：2026-11-23 通长假梁送回风支管收进梁内，送回风同批近距消失；2026-11-26/27 量房回填 ceiling_master_beam 完成面 2.50→2.40，return-air-master 低点不再低于完成面；2026-11-28 B3 两排末端北移 0.0475m，回风行 4.725→4.6775，近距转 route_overlap；2026-12-06 走地整改落地：return-air-living 的 4 处 route_overlap 随走地路线离开吊顶层消失（5→1）
    'supply-air-study': 0, 'return-air-study': 1, 'supply-air-parent': 1, 'return-air-parent': 1, // 2026-12-28 双出风面板：四卧回风口改工程面板回风条，return-air-study/parent/child 的起终点重合 nonphysical_route 消失（axis_corner 短跳线在带腔 2.70 → ceiling_clearance_unverified 各 1）；return-air-study 2→1、return-air-parent/child 码换非裸增；supply-air-parent 的 route_overlap（与旧竖下引段同面重叠）随跳线改道消失 2→1 // 上一态：2026-12-22 PR #379 三房边吊收0.60m 回风改机身正下方回检一体、起终点重合：return-air-study/parent/child 各新增 nonphysical_route+ceiling_clearance_unverified // 2026-12-16 侧长底短槽心移位后支管改正交折线，supply-air-study overlap 消失 1→0
    'supply-air-child': 0, // 2026-12-28 双出风面板：supply_child 中心随面板西贴波浪切点东移4.5mm（5.1955→5.20），与 strong-power-child 的 route_clearance_unverified 近距关系消失 1→0；上一态：2026-12-19儿童房北移350北开关线改道，findings2→1
    'return-air-child': 1, 'supply-air-dining': 0, /* 2026-12-26合入前分诊：手册修正曾因return-air-dining冗余vertical_to步（落点与端点连续重复）多计supply_return_overlap×1，删步后伪影消失1→0，竖降由端点段表达；此前体验方案42侧送退化75mm短接，route_clearance消失1→0 */ 'return-air-dining': 1, // 2026-12-28贴百叶面回风列西移472.4，route_overlap消失2→1；2026-12-16 侧长底短 return_dining 移至内机近旁，findings 2→3 实算 // 2026-12-16 弱电不走吊顶删 weak-ap-master，supply-air-dining route_overlap 1 处随删 2→1 // 2026-11-26/27 量房回填：supply-air-dining +1（weak-ap-master 2.51→2.65 升位新增 route_overlap）；2026-11-27 自家设计走一轮：return-air-child 1→0（儿童房末端组北移 0.5m 至 z=3.5，回风管低点不再低于吊顶完成面）；2026-11-28 业主裁定 A1：门口灯线管在吊顶内下沉绕开风管（风管保持直的），supply-air-child 的 route_overlap 1→0；2026-11-28 业主裁定 B3：回风行 4.725→4.6775，return-air-dining 同 living 机理净 4→5；2026-11-28 家具/走线委托实施：strong-light-entry-night-mid 走走廊轴 conduit，supply-air-dining +1 route_clearance_unverified（与送风段 #1 近距 <0.03m，高程分离）、return-air-dining +1 route_overlap（中心距 0.078m，高程分离），净 supply 4→5、return 5→6；2026-12-06 走地整改落地：supply-air-dining 的 4 处 route_clearance_unverified 与 return-air-dining 的 4 处 route_overlap 随走地路线离开吊顶层消失（各 5→1）
  };
  const expectedCodes: Record<string, string[]> = {
    'supply-air-living': ['route_clearance_unverified'], // 2026-12-30实装北移125帆布段150后与return-air-living包络近距
    'return-air-living': ['ceiling_clearance_unverified'], // 2026-12-30实装回风行5.13→5.005码不变；2026-12-28 双出风面板：回风条行 5.14→5.13，ceiling_clearance_unverified 码与计数不变；2026-12-25体验方案回风移位后route_overlap消失；2026-12-09 冷凝水改排北平台后实算 1→2（新增 1 处 route_overlap，合并树保留）；历史：2026-11-28 B3 回风行北移后近距转 route_overlap，2026-12-06 走地整改 4 处 route_overlap 消失
    // 2026-12-09 主卧吸顶灯 (1.70,6.00)→(2.90,6.85)：strong-light-bedrooms-master-bed-north 起点 x=1.70→2.90，
    // 与 supply-air-master 的近距 route_overlap 消失（0.033m 关系不再成立），合并树 supply-air-master findings 1→0。
    'return-air-master': ['ceiling_clearance_unverified'], // 2026-12-28 双出风面板：axis_corner 短跳线（回风条自带心北移130）后起终点重合消失，nonphysical_route→ceiling_clearance_unverified（跳线在带腔 2.70）；上一态：2026-12-04 主卧梁贴墙+加宽：回风路由起终点重合，新增 1 处 nonphysical_route（与 mep-hvac-lint 基线同步）：route_clearance_unverified 随支管进梁消失；2026-11-26/27 回填：ceiling_master_beam 完成面 2.50→2.40，ceiling_clearance_unverified 亦消失，findings 清零
    'supply-air-study': [], // 2026-12-06 走地整改落地：与客房床头走地路线的近距告警消失，清零
    'return-air-study': ['ceiling_clearance_unverified'], // 2026-12-28 双出风面板：axis_corner 短跳线后起终点重合 nonphysical_route 消失（保 ceiling_clearance_unverified）；上一态：2026-12-22 PR #379 回风改机身正下方、起终点重合新增 nonphysical_route（同 return-air-master 口径） // 2026-12-04 主卫南墙恢复后回风书房路由近距由 route_overlap 转 route_clearance_unverified；2026-12-06 走地整改落地：route_clearance_unverified 消失
    'supply-air-parent': ['route_clearance_unverified'], // 2026-12-28 双出风面板：与旧 return-air-parent 竖下引段同面的 route_overlap 随跳线改道消失 2→1；上一态码表见 git 历史（route_clearance_unverified + route_overlap）
    'return-air-parent': ['ceiling_clearance_unverified'], // 2026-12-28 双出风面板：axis_corner 短跳线后 nonphysical_route 消失；上一态：2026-12-22 PR #379 同上 // 2026-11-26/27 量房回填：走廊完成面 2.50→2.39，ceiling_clearance_unverified 消失，findings 清零
    'supply-air-child': [], // 2026-12-28 双出风面板：supply_child 中心东移4.5mm（5.1955→5.20）后与 strong-power-child 的近距 route_clearance_unverified 消失；上一态：2026-12-22 PR #379 儿童房边吊收0.60m 送风口南移后近距由 route_overlap 转 route_clearance_unverified（机器实算） // 2026-12-03 儿童房床/桌摆位修正：strong-power-child 与 childbed 路由改贴西墙，送风管近距告警消失
    'return-air-child': ['ceiling_clearance_unverified'], // 2026-12-28 双出风面板：axis_corner 短跳线后 nonphysical_route 消失；上一态：2026-12-22 PR #379 同上 // 2026-12-03 儿童房床/桌摆位修正：strong-power-parent-child-childbed 改贴西墙，回风管近似包络重叠消失
    'supply-air-dining': [], // 2026-12-26删冗余vertical_to步后supply_return_overlap伪影消失（见上计数注释）；此前体验方案短接后清零；此前2026-12-09 冷凝水改排北平台后实算 1→2（新增 1 处 route_clearance_unverified）；2026-11-26/27 回填：+1 route_overlap（vs weak-ap-master seg#4，0.020m；其 2.51→2.65 升位所致）；2026-11-28 家具/走线委托实施：+1 route_clearance_unverified（strong-light-entry-night-mid 走廊轴 conduit 与送风段 #1 近距 <0.03m，高程分离）；2026-12-06 走地整改落地：4 处 route_clearance_unverified 随走地路线消失
    'return-air-dining': ['ceiling_clearance_unverified'], // 2026-12-28贴百叶面route_overlap消失；2026-12-09 冷凝水改排北平台后实算 1→2（新增 1 处 route_overlap）；2026-11-28 业主裁定 B3：同 living 机理，3 处转 route_overlap +1 weak-ap-master route_clearance_unverified；2026-11-28 家具/走线委托实施：+1 route_overlap（strong-light-entry-night-mid 走廊轴 conduit 与回风段 #4，中心距 0.078m，高程分离）；2026-12-06 走地整改落地：4 处 route_overlap 随走地路线消失
  };
  let total = 0;
  for (const id of AIR_IDS) {
    const found = findingsOf(id);
    total += found.length;
    assert.equal(found.length, expectedCounts[id], `${id} findings ${found.length} !== ${expectedCounts[id]}`);
    if (expectedCodes[id]) assert.deepEqual(found.map((issue) => issue.code).sort(), [...expectedCodes[id]].sort(), `${id} codes`);
  }
    assert.equal(total, 8, '12 条风管 findings 合计须为 8（2026-12-30实装71北移125 supply-air-living新增route_clearance_unverified，7→8；2026-12-28餐厅42贴百叶面return-air-dining route_overlap消失8→7；2026-12-28 双出风面板实算：三条回风 nonphysical_route 消失 −3、supply-air-child 清零 −1、supply-air-parent route_overlap 消失 −1，11→8；上一态 11 = 2026-12-26删return-air-dining冗余vertical_to步，supply_return_overlap伪影消失12→11；2026-12-25手册修正曾新增11→12；2026-12-25体验方案：return-air-living route_overlap消失、supply-air-dining短接清零，13→11；2026-12-22 PR #379 三条回风起终点重合 study +1、parent/child 各 +1，10→13；2026-12-19儿童房北移350 supply-air-child 2→1；此前须为13（2026-12-16 侧长底短删 2 条底出风支管 −2、return-air-dining +1、supply-air-study 正交化 −1，15→13；上一态 15 = 2026-12-16 弱电不走吊顶删 weak-ap-master，16→15；上一态 16 = 2026-12-16 四间卧室书房下出风口支管等 +4 按实算；合并树实算：远端冷凝水改排 10→13 后，HEAD 主卧灯位重算 supply-air-master 再 −1 →12）');

  // DXF 与 lint/takeoff 同读统一出口：健康态 errors 为空、含本批路线标注。
  const dxfHouse = { rooms: [], furnishings: {} as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [] };
  const dxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: project, sources: realSources }, labels: 'ascii' });
  assert.deepEqual(dxf.errors, []);
  assert.ok(dxf.dxf.includes(dxfLabel('supply-air-living')), 'healthy DXF must export supply-air-living');
  assert.ok(dxf.dxf.includes(dxfLabel('return-air-dining')), 'healthy DXF must export return-air-dining');

  // 算量同源：全仓 unresolved 仍只有 trunk_strong_main（风管层 excluded，不进算量门禁）。
  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
  const topology = parseYaml(readFileSync('config/electrical-topology.yaml', 'utf8')) as {
    circuits: TakeoffCircuit[];
    controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
  };
  const takeoff = computeMepTakeoff({
    electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: project.routes,
    resolution: resolveMepRoutes(project, realSources),
    rules,
  });
  assert.deepEqual(takeoff.unresolved.map((item) => item.id), ['trunk_strong_main']);
});

test('C4：删 via_height → unresolved、lint 报错、DXF 拒导且不导出该路线；算量 unresolved 不变', () => {
  const corrupted = structuredClone(project);
  delete (corrupted.routes.find((route) => route.id === 'supply-air-living')! as Record<string, unknown>).via_height;
  const corruptedResolution = resolveMepRoutes(corrupted, realSources);
  const entry = corruptedResolution.routes.find((item) => item.route.id === 'supply-air-living')!;
  assert.deepEqual(entry.unresolved, ['via']);
  assert.deepEqual(entry.points, []);
  assert.match(entry.diagnostics.join('；'), /缺少有效 via_height/);

  const lintResult = lintMepCoordination(corrupted, realSources);
  const livingErrors = lintResult.errors.filter((issue) => issue.routeId === 'supply-air-living');
  assert.ok(livingErrors.some((issue) => issue.code === 'endpoint_unresolved' && issue.message.includes('缺少有效 via_height')),
    `expected an endpoint_unresolved error for supply-air-living, got ${JSON.stringify(livingErrors.map((issue) => issue.code))}`);

  const dxfHouse = { rooms: [], furnishings: {} as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [] };
  const healthyDxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: project, sources: realSources }, labels: 'ascii' });
  assert.deepEqual(healthyDxf.errors, []);
  assert.ok(healthyDxf.dxf.includes(dxfLabel('supply-air-living')), 'healthy DXF must export supply-air-living');
  const corruptedDxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: corrupted, sources: realSources }, labels: 'ascii' });
  assert.ok(corruptedDxf.errors.some((error) => error.includes('mep route supply-air-living: 端点未解析（via）——不导出该路线，修复声明后重导')),
    `corrupted DXF must name the broken route, got ${JSON.stringify(corruptedDxf.errors)}`);
  assert.equal(corruptedDxf.dxf.includes(dxfLabel('supply-air-living')), false, 'corrupted DXF must not export supply-air-living');

  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
  const topology = parseYaml(readFileSync('config/electrical-topology.yaml', 'utf8')) as {
    circuits: TakeoffCircuit[];
    controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
  };
  const takeoffInput = (coordination: MepCoordination) => ({
    electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: coordination.routes,
    resolution: resolveMepRoutes(coordination, realSources),
    rules,
  });
  const healthy = computeMepTakeoff(takeoffInput(project));
  const broken = computeMepTakeoff(takeoffInput(corrupted));
  assert.deepEqual(broken.unresolved, healthy.unresolved);
  assert.deepEqual(broken.unresolved.map((item) => item.id), ['trunk_strong_main']);
});
