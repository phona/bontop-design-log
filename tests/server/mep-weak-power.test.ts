/**
 * Issue #98 MEP batch 3（弱电）：7 条 weak_power 路由的关系型 via。
 *
 * 新步型 axis_jog / axis_run / run（仅带 y 斜段遗留） / level（shared/mep-hvac-coordination-schema.ts）：
 * 共用轴线只在顶层 axes 表声明一次（weak_axis_438 z=4.38、5 条共用；weak_axis_455
 * z=4.55、2 条共用），北上段 x=10.9255 不另声明——7 条共用同一 from 端点
 * panel_weak_entry_left（解算落点 (10.9255,2.01)），游标 x 即 from.x，箱位移动自动跟随。
 * shafts 里的 shaft_entry (10.8655,2.01,y=0.02) 是强电垫层轴，不得挪用到弱电。
 * 验收分层：A 机制（合成夹具）→ C1 等价（真实配置逐点钉 merge-base 基线）→
 * C2 传动 → C3 消费者对账 → C4 反例。测试注入一律按稳定对象 id 结构化改字段，
 * 不做 YAML 文本匹配；新测试用 js-yaml 解析改字段，不得字符串 replace。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  MepCoordinationSchema,
  MepViaStepSchema,
  endpointSourcesFromFacts,
  isMepViaCoordinate,
  parseMepCoordination,
  resolveMepRoute,
  resolveMepRoutes,
  resolveMepViaSteps,
  validateMepCoordination,
  type MepCoordination,
  type MepEndpointSources,
  type MepRoute,
} from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit } from '../../shared/mep-takeoff.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { ElectricalPoint } from '../../shared/types.js';
import type { FurnishingsYaml, ProjectRenderFacts, VertexLayoutYaml } from '../../shared/types.js';

// ─── A. 合成机制 ─────────────────────────────────────────────────────────────

const layerNames = ['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'] as const;
const layers = Object.fromEntries(layerNames.map((id) => [id, { label: id, color: '#fff', height: 2.5 }])) as MepCoordination['layers'];

/** 合成弱电箱 + 网口端点（绝对点位，真实路由用字符串端点引用它们）。 */
function weakSources(panel: { x: number; z: number } = { x: 10.8, z: 2.98 }, net: { x: number; z: number } = { x: 7.2, z: 7.6 }): MepEndpointSources {
  const points: ElectricalPoint[] = [
    { id: 'panel_weak_entry_left', room: 'living_dining', type: 'weak_panel', absolute: true, x: panel.x, z: panel.z, height: 0.5 },
    { id: 'net_living', room: 'living_dining', type: 'network', absolute: true, x: net.x, z: net.z, height: 0.3 },
  ];
  return { electrical: points, plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] };
}

function weakAxes(): MepCoordination['axes'] {
  return [
    { id: 'weak_axis_438', axis: 'z', value: 4.38, y: 2.6 },
    { id: 'weak_axis_455', axis: 'z', value: 4.55, y: 2.6 },
  ];
}

function weakRoute(id: string, via: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, layer: 'weak_power', status: 'inferred', source_status: 'proposed',
    construction_status: 'pending', method: 'low_voltage_conduit', diameter: 0.02,
    from_height: 2.6, to_height: 0.3,
    from: 'panel_weak_entry_left', to: 'net_living', via,
    ...extra,
  };
}

function weakConfig(routes: Array<Record<string, unknown>>, axes: MepCoordination['axes'] = weakAxes()): MepCoordination {
  return MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes, junctions: [], shafts: [], axes });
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

/** 平面折线长度（竖直段平面长 0，只计 x/z 移动）。 */
function planLength(points: ReadonlyArray<{ x: number; z: number }>): number {
  return points.slice(1).reduce((sum, point, index) => {
    const prev = points[index];
    return sum + Math.hypot(point.x - prev.x, point.z - prev.z);
  }, 0);
}

/** 三维折线长度（竖直段计入，只计 x/y/z 移动）。 */
function length3d(points: ReadonlyArray<{ x: number; y?: number; z: number }>): number {
  return points.slice(1).reduce((sum, point, index) => {
    const prev = points[index];
    return sum + Math.hypot(point.x - prev.x, (point.y ?? 0) - (prev.y ?? 0), point.z - prev.z);
  }, 0);
}

const LIVING_VIA = [
  { kind: 'axis_jog', axis: 'weak_axis_438' },
  { kind: 'axis_run', axis: 'x', to: 7.3 },
  { kind: 'axis_run', axis: 'z', to: 'to' },
];

test('A1：axis_jog + axis_run 解出弱电形折线：入轴、沿轴、末步 to:\'to\' 跟随终端', () => {
  const config = weakConfig([weakRoute('syn-living', LIVING_VIA)]);
  assert.doesNotThrow(() => validateMepCoordination(config, weakSources()));
  const entry = resolveMepRoutes(config, weakSources()).routes[0];
  assert.deepEqual(entry.unresolved, []);
  assertPointsClose(entry.points, [
    [10.8, 2.6, 2.98],
    [10.8, 2.6, 4.38],
    [7.3, 2.6, 4.38],
    [7.3, 2.6, 7.6],
    [7.2, 0.3, 7.6],
  ], 'syn-living');
  assert.ok(Math.abs(planLength(entry.points) - 8.22) < 1e-9, `平面长度应为 8.22m，实际 ${planLength(entry.points)}`);
});

test('A2：axis_jog fail-closed：未知轴线 / 已在轴线上 / 错层入轴 / 缺 from_height', () => {
  const sources = weakSources();
  const axes = weakAxes();
  // 未知轴线。
  const unknown = resolveMepViaSteps(
    weakRoute('syn-living', LIVING_VIA) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], [],
  );
  assert.deepEqual(unknown.points, []);
  assert.match(unknown.diagnostic ?? '', /引用未知轴线 "weak_axis_438"/);
  // 已在轴线上：from.z 即 4.38，入轴零行程。
  const onAxis = resolveMepViaSteps(
    weakRoute('syn-living', LIVING_VIA) as unknown as MepRoute,
    { x: 10.8, z: 4.38 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(onAxis.points, []);
  assert.match(onAxis.diagnostic ?? '', /零行程/);
  // 错层入轴：轴线层高 2.55，游标 2.6，差 0.05m。
  const wrongLayerAxes = [{ id: 'weak_axis_438', axis: 'z', value: 4.38, y: 2.55 }] as MepCoordination['axes'];
  const wrongLayer = resolveMepViaSteps(
    weakRoute('syn-living', LIVING_VIA) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], wrongLayerAxes,
  );
  assert.deepEqual(wrongLayer.points, []);
  assert.match(wrongLayer.diagnostic ?? '', /标高 2\.6 与轴线 "weak_axis_438" 层高 2\.55 不一致/);
  // 缺 from_height：游标无起算标高。
  const noHeight = weakRoute('syn-living', LIVING_VIA, { from_height: undefined }) as unknown as MepRoute;
  const noHeightResult = resolveMepViaSteps(noHeight, { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes);
  assert.deepEqual(noHeightResult.points, []);
  assert.match(noHeightResult.diagnostic ?? '', /缺少有效起算标高/);
  // 对照：同一路由正常解算。
  const green = resolveMepRoutes(weakConfig([weakRoute('syn-living', LIVING_VIA)]), sources);
  assert.equal(green.unresolved, 0);
});

test('A3：axis_jog schema：步内 y / 缺 axis / 声明 shaft 或 to 即拒绝', () => {
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog', axis: 'weak_axis_438', y: 2.6 }).success, false, 'axis_jog 不得声明 y');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog' }).success, false, 'axis_jog 必须声明 axis');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog', axis: 'weak_axis_438', shaft: 'shaft_entry' }).success, false, 'axis_jog 不引用竖井');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog', axis: 'weak_axis_438', to: 7.3 }).success, false, 'axis_jog 不声明 to');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog', axis: 'weak_axis_438' }).success, true);
  // 求解器入口同样拒绝步内 y（绕开 schema 的直接入口）。
  const badStep = weakRoute('syn-living', [
    { kind: 'axis_jog', axis: 'weak_axis_438', y: 2.6 },
    { kind: 'axis_run', axis: 'x', to: 7.3 },
  ]) as unknown as MepRoute;
  const red = resolveMepViaSteps(badStep, { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], weakAxes());
  assert.deepEqual(red.points, []);
  assert.match(red.diagnostic ?? '', /axis_jog 不得声明 y/);
});

test('A4：axis_run fail-closed：缺 axis / 缺 to / 零行程 / 缺 from_height；to:\'to\' 跟随终端移动', () => {
  const sources = weakSources();
  const axes = weakAxes();
  const missingAxis = resolveMepViaSteps(
    weakRoute('syn-living', [{ kind: 'axis_jog', axis: 'weak_axis_438' }, { kind: 'axis_run', to: 7.3 }]) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(missingAxis.points, []);
  assert.match(missingAxis.diagnostic ?? '', /缺少 axis/);
  const missingTo = resolveMepViaSteps(
    weakRoute('syn-living', [{ kind: 'axis_jog', axis: 'weak_axis_438' }, { kind: 'axis_run', axis: 'x' }]) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(missingTo.points, []);
  assert.match(missingTo.diagnostic ?? '', /缺少 to/);
  const zeroRun = resolveMepViaSteps(
    weakRoute('syn-living', [{ kind: 'axis_jog', axis: 'weak_axis_438' }, { kind: 'axis_run', axis: 'x', to: 10.8 }]) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(zeroRun.points, []);
  assert.match(zeroRun.diagnostic ?? '', /零行程/);
  // to:'to' 跟随终端：网口南移 0.20m，末段落点跟随、其余点不动。
  const moved = resolveMepRoutes(weakConfig([weakRoute('syn-living', LIVING_VIA)]), weakSources({ x: 10.8, z: 2.98 }, { x: 7.2, z: 7.8 })).routes[0];
  assert.deepEqual(moved.unresolved, []);
  assertPointsClose(moved.points, [
    [10.8, 2.6, 2.98],
    [10.8, 2.6, 4.38],
    [7.3, 2.6, 4.38],
    [7.3, 2.6, 7.8],
    [7.2, 0.3, 7.8],
  ], 'syn-living-moved');
  const green = resolveMepRoutes(weakConfig([weakRoute('syn-living', LIVING_VIA)]), sources);
  assert.equal(green.unresolved, 0);
});

test('A5：run 带 y 原样保留三维斜段：南下段终点标高 2.4（weak-master 口径），不是高度越权', () => {
  const masterVia = [
    { kind: 'axis_jog', axis: 'weak_axis_438' },
    { kind: 'axis_run', axis: 'x', to: 4.1 },
    { kind: 'run', axis: 'z', to: 6.3, y: 2.4 },
  ];
  const entry = resolveMepRoutes(weakConfig([weakRoute('syn-master', masterVia, { to: { x: 4.2, z: 6.5, y: 0.3 } })]), weakSources()).routes[0];
  assert.deepEqual(entry.unresolved, []);
  // 南下段 (4.1,4.38,2.6)→(4.1,6.3,2.4) 是既有三维斜段：终点 y=2.4 为声明值，
  // 3D 长度含斜段（√(1.92²+0.2²)），lint 仍在解算点列上检查该斜段，迁移不藏错。
  assert.deepEqual(entry.viaPoints[2], { x: 4.1, y: 2.4, z: 6.3 });
  assert.ok(Math.abs(length3d(entry.points) - (1.4 + 6.7 + Math.hypot(1.92, 0.2) + Math.hypot(0.1, 2.1, 0.2))) < 1e-9,
    `三维长度应含斜段，实际 ${length3d(entry.points)}`);
});

test('A6：level fail-closed：缺 y / 零高差 / 缺起算标高；升层亦可', () => {
  const sources = weakSources();
  const axes = weakAxes();
  const base = [
    { kind: 'axis_jog', axis: 'weak_axis_455' },
    { kind: 'axis_run', axis: 'x', to: 10.5 },
  ];
  // 降层 2.6→2.51 与升层 2.51→2.7 均可解。
  const dropRise = resolveMepRoutes(weakConfig([weakRoute('syn-ap-master', [
    ...base,
    { kind: 'level', y: 2.51 },
    { kind: 'axis_run', axis: 'x', to: 7.2 },
    { kind: 'level', y: 2.7 },
  ])]), sources).routes[0];
  assert.deepEqual(dropRise.unresolved, []);
  assert.deepEqual(dropRise.viaPoints[2], { x: 10.5, y: 2.51, z: 4.55 });
  assert.deepEqual(dropRise.viaPoints[4], { x: 7.2, y: 2.7, z: 4.55 });
  // 缺 y。
  const noY = resolveMepViaSteps(
    weakRoute('syn-ap-master', [...base, { kind: 'level' }]) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(noY.points, []);
  assert.match(noY.diagnostic ?? '', /必须声明有限数 y/);
  // 零高差：目标与游标同高。
  const zeroDelta = resolveMepViaSteps(
    weakRoute('syn-ap-master', [...base, { kind: 'level', y: 2.6 }]) as unknown as MepRoute,
    { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes,
  );
  assert.deepEqual(zeroDelta.points, []);
  assert.match(zeroDelta.diagnostic ?? '', /零行程/);
  // 缺起算标高。
  const noHeight = weakRoute('syn-ap-master', [...base, { kind: 'level', y: 2.51 }], { from_height: undefined }) as unknown as MepRoute;
  const noHeightResult = resolveMepViaSteps(noHeight, { x: 10.8, z: 2.98 }, { x: 7.2, z: 7.6 }, [], axes);
  assert.deepEqual(noHeightResult.points, []);
  assert.match(noHeightResult.diagnostic ?? '', /缺少有效起算标高/);
});

test('A7：三新步 schema 互斥：axis_run 带 shaft、axis_jog 方向轴、slope_run 轴线 id 即拒绝', () => {
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_run', axis: 'x', to: 7.3, shaft: 'shaft_entry' }).success, false, 'axis_run 不引用竖井');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_jog', axis: 'z' }).success, false, 'axis_jog 的 axis 须为轴线 id（方向值不合法）');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'slope_run', axis: 'weak_axis_438', to: 4.6 }).success, false, 'slope_run 的 axis 须为方向（轴线 id 不合法）');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'level', y: 2.51, axis: 'x' }).success, false, 'level 不声明 axis');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'level', y: 2.51, shaft: 'shaft_entry' }).success, false, 'level 不引用竖井');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'level' }).success, false, 'level 必须声明 y');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_run', axis: 'x', to: 7.3 }).success, true);
  assert.equal(MepViaStepSchema.safeParse({ kind: 'axis_run', axis: 'weak_axis_438', to: 7.3 }).success, true, 'axis_run 命名轴形式合法');
  assert.equal(MepViaStepSchema.safeParse({ kind: 'level', y: 2.51 }).success, true);
});

test('A8：validateMepCoordination：未知轴线 / 重复轴线 id 即抛', () => {
  const badAxis = weakConfig([weakRoute('syn-living', [
    { kind: 'axis_jog', axis: 'weak_axis_missing' },
    { kind: 'axis_run', axis: 'x', to: 7.3 },
  ])]);
  assert.throws(() => validateMepCoordination(badAxis, weakSources()), /引用未知轴线 "weak_axis_missing"/);
  const dupAxes = weakConfig([weakRoute('syn-living', LIVING_VIA)], [
    { id: 'weak_axis_438', axis: 'z', value: 4.38, y: 2.6 },
    { id: 'weak_axis_438', axis: 'z', value: 4.4, y: 2.6 },
  ]);
  assert.throws(() => validateMepCoordination(dupAxes, weakSources()), /Duplicate MEP axis id/);
  const green = weakConfig([weakRoute('syn-living', LIVING_VIA)]);
  assert.doesNotThrow(() => validateMepCoordination(green, weakSources()));
});

// ─── B. 真实配置 ────────────────────────────────────────────────────────────

const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ProjectRenderFacts['electrical'];
const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as ProjectRenderFacts['plumbing'];
const ceiling = parseYaml(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')) as ProjectRenderFacts['ceiling'];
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

const FLOOR_WEAK_IDS = [
  'weak-floor-gateway',
  'weak-floor-living',
  'weak-floor-parent',
  'weak-floor-master-spare',
  'weak-floor-child',
  'weak-floor-study',
] as const;
const FLOOR_WEAK_TARGETS: Record<string, string> = {
  'weak-floor-gateway': 'net_gateway',
  'weak-floor-living': 'net_living',
  'weak-floor-parent': 'net_parent',
  'weak-floor-child': 'net_child',
  'weak-floor-study': 'net_study',
};

/** 仍走顶的 2 条弱电路由（AP 与主卧 AP，高位点不在整改范围）。 */
const CEILING_WEAK_IDS = ['weak-ap', 'weak-ap-master'] as const;
/** 全部弱电路由（2 条走顶 + 6 条走地）。 */
const WEAK_IDS = [...CEILING_WEAK_IDS, ...FLOOR_WEAK_IDS] as const;
/**
 * 逐点生产快照（1e-9 容差）。
 * weak-ap / weak-ap-master：沿用基线钉值，2026-12-06 走地整改未动这两条。
 * weak-floor-*：2026-12-06 走地整改落地快照，接替 weak-main-living / weak-master / weak-parent / weak-study /
 * weak-gateway 5 条走顶路线；原 5 条的逐点钉值随路线删除退场（git 历史与设计档 b2756d1d）。
 * 点列是变更探测器：点位、墙位、过桥或生成器一改即红，须重跑 scripts/design/wiring-floor 后重钉。
 */
const EXPECTED_POINTS: Record<string, Array<[number, number, number]>> = {
  'weak-ap': [
    // 2026-12-16 走线修复：末段北行前升至 2.70 越冷媒走廊轴（z=4.6/y=2.60）、到 AP 位下引回 2.60，消 2 条 route_overlap error
    [10.9255, 2.6, 2.01], [10.9255, 2.6, 2.45], [11.6054, 2.6, 2.45], [11.6054, 2.6, 4.38], [8.6, 2.6, 4.38], [8.6, 2.7, 4.38], [8.6, 2.7, 4.75], [8.6, 2.6, 4.75],
  ],

  'weak-ap-master': [
    // 2026-12-16 走线修复：南行腿 x=4.15→4.05，梁内西行段止于 strong-light-master 竖升段 (4.10,5.08) 以西，消 route_overlap
    [10.9255, 2.6, 2.01], [10.9255, 2.6, 2.45], [11.6054, 2.6, 2.45], [11.6054, 2.6, 4.55], [10.5, 2.6, 4.55], [10.5, 2.65, 4.55], [7.2, 2.65, 4.55], [4.6, 2.65, 4.55], [4.6, 2.65, 4.48], [4.05, 2.65, 4.48], [4.05, 2.65, 5.08], [4.05, 2.64, 5.08], [2.8, 2.64, 5.08], [2.8, 2.8, 5.08], [2.8, 2.8, 6.0], [2.8, 2.8, 6.0],
  ],

  'weak-floor-gateway': [
     // 2026-12-14 网络汇聚点入导台柜：终点改 net_gateway（ld.island_cabinet_e 东侧板），
     // 出箱后先在 y=0.50 沿墙北移 0.31m 绕过同点出线的强电竖井（shaft_entry x=10.8655/z=2.01），
     // 再落垫层、北行入柜、柜内竖升到 0.50。
     [10.9255, 0.5, 2.01], [10.9255, 0.5, 1.7], [10.9255, 0.02, 1.7], [10.843, 0.02, 1.7],
    [10.843, 0.02, 1.7525], [10.843, 0.5, 1.7525], [10.843, 0.5, 1.7525],
  ],
  'weak-floor-living': [
     [7.9, 0.02, 5.4], [7.9, 0.02, 7.66], [7.55, 0.02, 7.66], [7.55, 0.065, 7.66], [7.35, 0.065, 7.66],
[7.35, 0.02, 7.66], [7.316, 0.02, 7.66], [7.316, 0.3, 7.66], [7.3155, 0.3, 7.66],
  ],
  'weak-floor-parent': [
     [8, 0.02, 5.35], [7.7, 0.02, 5.35], [7.7, 0.065, 5.35], [7.5, 0.065, 5.35], [7.5, 0.02, 5.35], [6.95, 0.02, 5.35],
    [6.95, 0.065, 5.35], [6.75, 0.065, 5.35], [6.75, 0.02, 5.35], [6.6, 0.02, 5.35], [6.6, 0.02, 5.65],
    [6.45, 0.02, 5.65], [6.45, 0.065, 5.65], [6.25, 0.065, 5.65], [6.25, 0.02, 5.65], [6.05, 0.02, 5.65],
    [6.05, 0.02, 7.25], [6.25, 0.02, 7.25], [6.25, 0.065, 7.25], [6.45, 0.065, 7.25], [6.45, 0.02, 7.25],
    [6.75, 0.02, 7.25], [6.75, 0.065, 7.25], [6.95, 0.065, 7.25], [6.95, 0.02, 7.25], [7.1, 0.02, 7.25],
    [7.1, 0.02, 7.46], [7.1, 0.065, 7.46], [7.1, 0.065, 7.646], [7.1, 0.02, 7.646], [7.21, 0.02, 7.646],
[7.21, 0.3, 7.646], [7.2105, 0.3, 7.646],
  ],
  'weak-floor-master-spare': [
     [6.6, 0.02, 5.35], [6.45, 0.02, 5.35], [6.45, 0.065, 5.35], [6.25, 0.065, 5.35], [6.25, 0.02, 5.35],
    [4.6, 0.02, 5.35], [4.6, 0.02, 5], [4.6, 0.065, 5], [4.6, 0.065, 4.8], [4.6, 0.02, 4.8], [4.6, 0.02, 4.6],
    [3.65, 0.02, 4.6], [3.65, 0.02, 5.9], [3.85, 0.02, 5.9], [3.85, 0.065, 5.9], [4.05, 0.065, 5.9], [4.05, 0.02, 5.9],
[4.1, 0.02, 5.9], [4.1, 0.3, 5.9], [4.1, 0.3, 5.9],
  ],
  'weak-floor-child': [
     [5.2, 0.02, 5.35], [5.2, 0.02, 5], [5.2, 0.065, 5], [5.2, 0.065, 4.8], [5.2, 0.02, 4.8], [5.2, 0.02, 4.75],
    [5.2, 0.065, 4.75], [5.2, 0.065, 4.55], [5.2, 0.02, 4.55], [5.2, 0.02, 1.3], [5, 0.02, 1.3], [5, 0.065, 1.3],
    [4.8, 0.065, 1.3], [4.8, 0.02, 1.3], [3.4, 0.02, 1.3], [3.4, 0.02, 1.1], [3.4, 0.065, 1.1], [3.4, 0.065, 0.9],
    [3.4, 0.02, 0.9], [3.4, 0.02, 0.48], [3.2, 0.02, 0.48], [3.2, 0.065, 0.48], [3, 0.065, 0.48], [3, 0.02, 0.48],
[2.941, 0.02, 0.48], [2.941, 0.3, 0.48], [2.8405, 0.3, 0.48], // 2026-12-16 业主裁定插座统一通用高度 0.3：net_child h 1.1→0.3，末段竖升 1.1→0.3；2026-12-15 窗帘双轨让位：书桌南移 0.13m，net_child 沿位 0.57→0.70（解算 z 0.30→0.43），垫层末段 8 点 z 0.3→0.43；2026-12-11 批二：net_child face_offset 0.04→−0.06，终点 x 2.9405→2.8405；同日二批（业主裁定儿童房加 25cm 窗帘盒、桌再让 0.05）：net_child 沿位 0.70→0.75（解算 z 0.43→0.48，resolvePointPlacementInWalls 实算），垫层末段 9 点 z 0.43→0.48
  ],
  'weak-floor-study': [
     [8, 0.02, 5.2], [10.766, 0.02, 5.2], [10.766, 0.065, 5.2], [10.966, 0.065, 5.2], [10.966, 0.02, 5.2],
    [11.05, 0.02, 5.2], [11.05, 0.065, 5.2], [11.25, 0.065, 5.2], [11.25, 0.02, 5.2], [13.3, 0.02, 5.2],
    [13.3, 0.02, 5.1], [13.55, 0.02, 5.1], [13.55, 0.065, 5.1], [13.75, 0.065, 5.1], [13.75, 0.02, 5.1],
    [13.95, 0.02, 5.1], [13.95, 0.02, 7.1], [13.75, 0.02, 7.1], [13.75, 0.065, 7.1], [13.65, 0.065, 7.1],
[13.65, 0.065, 7.433], [13.65, 0.02, 7.433], [13.51, 0.02, 7.433], [13.51, 0.3, 7.433], [13.5104, 0.3, 7.433],
  ],
};
/** [平面长度, 三维长度]，与点列同批实算（1e-9 容差）。 */
const EXPECTED_LENGTHS: Record<string, [number, number]> = {
  'weak-ap': [6.4253, 6.6253], // 2026-12-16 末段升/降各 0.10m，三维长度 +0.20
  'weak-ap-master': [13.6153, 13.8353],
  'weak-floor-gateway': [0.445, 1.405],
  'weak-floor-living': [2.8445, 3.2145],
  'weak-floor-parent': [5.4065, 6.2265],
  'weak-floor-master-spare': [5.45, 6],
  'weak-floor-child': [7.2295, 7.9595], // 2026-12-16 业主裁定 net_child h 1.1→0.3：末段竖升 0.8m 缩短，三维长度 8.7595→7.9595（平面长度不变）；2026-12-15 窗帘双轨让位：垫层末段 z 0.3→0.43（x=3.4 南行段缩短 0.13m），平面/三维长度各 −0.13（7.4095→7.2795、8.9395→8.8095）；2026-12-11 批二：net_child 终点西移 0.10m，末段加长；同日二批（窗帘盒 25cm、桌再让 0.05）：末段 z 0.43→0.48，x=3.4 南行段再缩短 0.05，平面/三维长度各 −0.05（7.2795→7.2295、8.8095→8.7595，机器实算）
  'weak-floor-study': [8.8234, 9.4634],
};

function sourcesWithElectrical(electricalPoints: ProjectRenderFacts['electrical']): MepEndpointSources {
  return endpointSourcesFromFacts(
    { electrical: electricalPoints, plumbing, ceiling, hvac },
    pointWallIndexFromElements(realLayout.walls),
    realMountHosts,
  );
}

function floorWeakPoints(report: ReturnType<typeof resolveMepRoutes>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of FLOOR_WEAK_IDS) {
    const entry = report.routes.find((item) => item.route.id === id);
    assert.ok(entry, `缺失弱电走地路线 ${id}`);
    out[id] = JSON.stringify(entry.points);
  }
  return out;
}

function takeoffFor(coordination: MepCoordination, sources: MepEndpointSources) {
  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
  const topology = parseYaml(readFileSync('config/electrical-topology.yaml', 'utf8')) as {
    circuits: TakeoffCircuit[];
    controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
  };
  return computeMepTakeoff({
    electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: coordination.routes,
    resolution: resolveMepRoutes(coordination, sources),
    rules,
  });
}

test('C1 等价：8 条弱电路由逐点等于钉值（2 条走顶沿用基线、6 条走地为落地快照），轴声明独立钉值，无绝对 via 残留', () => {
  // 轴声明本身钉死（#231 残留教训：轴改值会双侧同移而测不出；此处独立断言裁定轴值，不依赖点列比较）。
  assert.deepEqual(project.axes, [
    { id: 'corridor_axis', axis: 'z', value: 4.6, reason: '走廊/客厅边吊主干轴线 z=4.6（本文件头注；ceiling_living x[7.2,13.4]×z[4.3,5.55] 边吊内轴线，98 个既有弯点落在上面，43 条路由共用）' },
    { id: 'weak_axis_438', axis: 'z', value: 4.38, y: 2.6 },
    { id: 'weak_axis_455', axis: 'z', value: 4.55, y: 2.6 },
    { id: 'axis_trunk_x745', axis: 'x', value: 7.45, reason: 'x=7.45 冷媒主管轴，与 strong-ac-outdoor 外机供电共用。来源：餐厅西侧服务带 note「藏冷媒主管 x=7.45 轴线」+ refrigerant-trunk / strong-ac-outdoor 既有几何。' },
    { id: 'axis_living_south_z555', axis: 'z', value: 5.51, reason: 'z=5.51 客厅北缘边吊南缘 / w_st_north 墙线。来源：ceiling_living area 南缘 z=5.51 + 墙顶点 v_mb_ne/v_st_ne z=5.51（2026-11-30 阶段 2 几何重标，原 5.455 作废）。refrigerant-study 沿此线东行至 w_be_west。axis id 内 z555 为历史名（源自更早的 5.55 口径），值以本条为准。' },
    { id: 'axis_be_west_x1340', axis: 'x', value: 13.4704, reason: 'x=13.4704 w_be_west 墙线 / ceiling_living 东缘。来源：墙顶点 v_be_sw/v_be_se_s x=13.4704 + ceiling_living area 东缘 x=13.4704（2026-11-30 阶段 2 几何重标，原 13.37 作废）。refrigerant-study 沿此线南下至穿点。axis id 内 x1340 为历史名（源自更早的 13.40 口径），值以本条为准。' },
  ]);
  assert.doesNotThrow(() => validateMepCoordination(project, realSources));
  const report = resolveMepRoutes(project, realSources);
  assert.equal(report.total, 183, '2026-12-16 四间卧室书房下出风口支管 +4，179→183；上一态 179 = 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance，179→180；本钉数的是 resolveMepRoutes 解析出的路线总数；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain 走线 strong-power-child-curtain，178→179；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先），179→178；2026-12-14 室内点位与开关：CTRL-03 新增 strong-power-corridor-west-sensor-night、PRIV-04 新增 strong-floor-master-bath-exit-west / strong-floor-master-entry-north，176→179；合并后 route 总数 176（2026-12-14 合并客厅半去客厅化/玄关改造：新增 strong-power-living-tv-east / weak-living-east / strong-light-living-east-down-4-branch / strong-light-entry-sensor 四条、删 strong-power-living-tv-high 一条，173→176；2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer，172→173；2026-12-13 合入 landing 删梳妆台插座路线 173→172；2026-12-12 阳台盆退场删两路线 175→173）；旧 175：2026-12-10 床边对称性核查客房北床头灯控 +1（合并树实算）；此前批 A 删中心地插支线 175→174；远端删花园两路线+DN32 作废主管后 175，本分支 B1 加 flue/gas 两条候选线 175→175');
  assert.equal(report.resolved, 183); // 2026-12-16 四间卧室书房下出风口支管 +4，179→183；上一态 179 =  与 total 同步（2026-12-16 业主裁定新增 strong-light-dining-switch-entrance 后 180；2026-12-15 儿童房窗帘电位走线 strong-power-child-curtain 后 179；上一态 2026-12-15 删东柜顶第 4 盏筒灯支线后 178） // 与 total 同步（2026-12-14 室内点位与开关后 179） // 2026-12-14 新增垃圾处理器走地路线，172→173 // 与 total 同步（2026-12-12 阳台盆退场 175→173）（2026-12-10 床边对称性核查客房北床头灯控 +1）
  assert.deepEqual(report.diagnostics, []);
  let bridgeSteps = 0;
  for (const id of FLOOR_WEAK_IDS) {
    const entry = report.routes.find((item) => item.route.id === id)!;
    assert.deepEqual(entry.unresolved, [], `${id}: 须全解`);
    assert.deepEqual(entry.diagnostics, [], `${id}: 须无诊断`);
    assert.equal(entry.route.layer, 'weak_power');
    assert.equal(entry.route.method, 'floor_branch_candidate');
    assert.equal(entry.route.construction_status, 'pending');
    assert.equal(entry.route.status, 'inferred');
    assert.equal(entry.route.source_status, 'proposed');
    assert.ok(entry.points.some((point) => Math.abs((point.y ?? 0) - 0.02) <= 1e-9), `${id}: 须进入 y=0.02 垫层`);
    for (let index = 1; index < entry.points.length; index += 1) {
      const a = entry.points[index - 1];
      const b = entry.points[index];
      const moving = [Math.abs(b.x - a.x), Math.abs((b.y ?? 0) - (a.y ?? 0)), Math.abs(b.z - a.z)]
        .filter((delta) => delta > 1e-9).length;
      assert.ok(moving <= 1, `${id}: 第 ${index} 段须为正交轴步`);
    }
    bridgeSteps += entry.route.via.filter((step: any) => step.kind === 'level' && step.y > 0.035 && step.y < 0.35).length;
    if (id !== 'weak-floor-master-spare') {
      assert.equal(entry.route.to, FLOOR_WEAK_TARGETS[id], `${id}: 目标点位须稳定`);
    }
  }
  assert.ok(bridgeSteps > 0, '弱电走地须保留强弱电交叉过桥升降步');
  const routedTargets = new Set(project.routes.filter((route) => route.layer === 'weak_power').map((route) => route.to));
  for (const id of Object.values(FLOOR_WEAK_TARGETS)) assert.ok(routedTargets.has(id), `${id} 必须有弱电路由端点`);
  // 逐点钉值与长度：2 条走顶沿用基线，6 条走地为落地快照。
  for (const id of WEAK_IDS) {
    const entry = report.routes.find((item) => item.route.id === id)!;
    assertPointsClose(entry.points, EXPECTED_POINTS[id], id);
    const [plan, len3] = EXPECTED_LENGTHS[id];
    assert.ok(Math.abs(planLength(entry.points) - plan) < 1e-9, `${id}: 平面长度 ${planLength(entry.points)} !== ${plan}`);
    assert.ok(Math.abs(length3d(entry.points) - len3) < 1e-9, `${id}: 三维长度 ${length3d(entry.points)} !== ${len3}`);
    assert.equal(entry.route.construction_status, 'pending', `${id}: construction_status 保持 pending`);
    assert.ok(entry.route.via.length > 0, `${id}: via 非空`);
    assert.ok(entry.route.via.every((step) => !isMepViaCoordinate(step)), `${id}: via 须全为关系步`);
  }
  // from 仍为弱电箱的 3 条：两条走顶 + 弱电走地主出线；其余走地支线自上游垫层汇流点起算。
  for (const id of [...CEILING_WEAK_IDS, 'weak-floor-gateway']) {
    assert.equal(report.routes.find((item) => item.route.id === id)!.route.from, 'panel_weak_entry_left', `${id}: from 仍为弱电箱`);
  }
});

test('C2 传动：net_parent 沿墙移动 0.20m，weak-floor-parent 末点跟随，其余走地路线不动', () => {
  const baseline = floorWeakPoints(resolveMepRoutes(project, realSources));
  const movedElectrical = (electrical as unknown as Array<Record<string, unknown>>).map((point) => {
    if (point.id !== 'net_parent') return point;
    assert.equal(typeof point.along, 'number');
    return { ...point, along: Number(point.along) + 0.20 };
  });
  const movedSources = sourcesWithElectrical(movedElectrical as unknown as ProjectRenderFacts['electrical']);
  const movedReport = resolveMepRoutes(project, movedSources);
  assert.equal(movedReport.unresolved, 0);
  const base = JSON.parse(baseline['weak-floor-parent']) as Array<{ x: number; y?: number; z: number }>;
  const moved = JSON.parse(floorWeakPoints(movedReport)['weak-floor-parent']) as Array<{ x: number; y?: number; z: number }>;
  assert.deepEqual(moved.slice(0, -1), base.slice(0, -1), '非末段点不得移动');
  assert.ok(Math.abs((moved.at(-1)!.z - base.at(-1)!.z) - 0.20) <= 1e-9, '末点须沿墙跟随 0.20m');
  for (const id of FLOOR_WEAK_IDS.filter((item) => item !== 'weak-floor-parent')) {
    assert.equal(floorWeakPoints(movedReport)[id], baseline[id], `${id} 不得移动`);
  }
  assert.deepEqual(floorWeakPoints(resolveMepRoutes(project, realSources)), baseline, '恢复原声明后须逐字节还原');
});

test('C3 消费者对账：lint 仅含已知码且弱电逐路由计数同钉值、DXF 无错且含 8 条弱电 id、算量 unresolved 仍只有 trunk_strong_main', () => {
  const report = resolveMepRoutes(project, realSources);
  const lint = lintMepCoordination(project, realSources);
  assert.deepEqual(lint.errors.filter((issue) => FLOOR_WEAK_IDS.includes(issue.routeId as typeof FLOOR_WEAK_IDS[number])), [],
    '弱电走地路线不得有 must_fix error');
  // 规则断言（基线口径）：lint 码须在已知集合内，弱电路由自身不得有 endpoint_unresolved。
  // 2026-12-06 走地整改落地后本夹具新出现的码补进集合：suppressed_wall_crossing（drain-garden-requirement，
  // 电梯井禁行改线后改贴栏杆墙）与 wall_embedded_run / route_through_elevator_shaft（两条新门禁，实算 0）。
  const KNOWN_ERROR_CODES = new Set(['route_overlap', 'mep_endpoint_service_conflict', 'floor_band_method_mismatch', 'route_not_orthogonal',
    'suppressed_wall_crossing', 'wall_embedded_run', 'route_through_elevator_shaft']);
  const KNOWN_WARNING_CODES = new Set(['ceiling_clearance_unverified', 'inline_endpoint_without_point_anchor', 'nonphysical_route', 'route_clearance_unverified', 'route_insulation_unverified', 'route_not_orthogonal', 'route_overlap', 'route_overlap_declared_trunk', 'supply_return_overlap']);
  for (const issue of lint.errors) {
    assert.ok(KNOWN_ERROR_CODES.has(issue.code), `lint error 须为已知码，实际 ${issue.code}（${issue.routeId ?? '无路由'}）`);
  }
  for (const issue of lint.warnings) {
    assert.ok(KNOWN_WARNING_CODES.has(issue.code), `lint warning 须为已知码，实际 ${issue.code}（${issue.routeId ?? '无路由'}）`);
  }
  assert.ok(![...lint.errors, ...lint.warnings].some((issue) => issue.code === 'endpoint_unresolved'), 'lint 不得含 endpoint_unresolved');
  // 弱电路由逐路由计数（变更探测器）：2026-12-16 走线修复后 8 条弱电路由 0 error；weak-ap 的 2 处 route_overlap error 已消，warnings 侧同钉值。
  const perRoute = (issues: Array<{ code: string; routeId?: string }>): Record<string, Record<string, number>> => {
    const out: Record<string, Record<string, number>> = {};
    for (const issue of issues) {
      if (!issue.routeId || !(WEAK_IDS as readonly string[]).includes(issue.routeId)) continue;
      const bucket = (out[issue.routeId] ??= {});
      bucket[issue.code] = (bucket[issue.code] ?? 0) + 1;
    }
    return out;
  };
  assert.deepEqual(perRoute(lint.errors), {}, 'errors 逐路由计数须同钉值');
  assert.deepEqual(perRoute(lint.warnings), { 'weak-ap': { route_overlap: 2 } }, 'warnings 逐路由计数须同钉值');
  const dxfHouse = { rooms: [], furnishings: {} as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [] };
  const dxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: project, sources: realSources }, labels: 'ascii' });
  assert.deepEqual(dxf.errors, []);
  // 8 条弱电路由全部导出；按 token 边界匹配，weak-ap 不会被 weak-ap-master 冒名。
  for (const id of WEAK_IDS) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.ok(new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(dxf.dxf), `DXF 须导出 ${id}`);
  }
  const takeoff = takeoffFor(project, realSources);
  assert.deepEqual(takeoff.unresolved.map((item) => item.id), ['trunk_strong_main']);
  for (const id of WEAK_IDS) assert.ok(report.routes.some((route) => route.route.id === id && route.unresolved.length === 0));
});

test('C4 反例：弱电走地端点断引用须 unresolved、lint 显形、DXF 拒导、算量显形', () => {
  const corrupted = structuredClone(project);
  const route = corrupted.routes.find((item) => item.id === 'weak-floor-living')!;
  (route as unknown as { to: string }).to = 'net_missing';
  const report = resolveMepRoutes(corrupted, realSources);
  const entry = report.routes.find((item) => item.route.id === 'weak-floor-living')!;
  assert.ok(entry.unresolved.length > 0, '断引用路线不得静默解出');
  assert.deepEqual(entry.points, []);
  const lint = lintMepCoordination(corrupted, realSources);
  assert.ok(lint.errors.some((issue) => issue.routeId === 'weak-floor-living' && issue.code === 'endpoint_unresolved'));
  const dxfHouse = { rooms: [], furnishings: {} as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [] };
  const dxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: corrupted, sources: realSources }, labels: 'ascii' });
  assert.ok(dxf.errors.some((error) => error.includes('weak-floor-living')));
  assert.ok(!dxf.dxf.includes('weak-floor-living'));
  const takeoff = takeoffFor(corrupted, realSources);
  assert.ok(takeoff.unresolved.some((item) => item.id === 'weak-floor-living'));
});
