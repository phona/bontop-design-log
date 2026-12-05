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

const layerNames = ['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air'] as const;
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

test('C1 弱电走地不变量：6 条路线全解、低位入垫层、正交、过桥显形、目标点覆盖', () => {
  assert.doesNotThrow(() => validateMepCoordination(project, realSources));
  const report = resolveMepRoutes(project, realSources);
  assert.equal(report.total, project.routes.length);
  assert.equal(report.resolved, report.total);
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

test('C3 消费者对账：弱电走地 0 error、DXF 全导出、算量无悬空', () => {
  const report = resolveMepRoutes(project, realSources);
  const lint = lintMepCoordination(project, realSources);
  assert.deepEqual(lint.errors.filter((issue) => FLOOR_WEAK_IDS.includes(issue.routeId as typeof FLOOR_WEAK_IDS[number])), [],
    '弱电走地路线不得有 must_fix error');
  const dxfHouse = { rooms: [], furnishings: {} as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [] };
  const dxf = buildProjectDxf({ house: dxfHouse, mep: { coordination: project, sources: realSources }, labels: 'ascii' });
  assert.deepEqual(dxf.errors, []);
  for (const id of FLOOR_WEAK_IDS) assert.ok(dxf.dxf.includes(id), `DXF 须导出 ${id}`);
  const takeoff = takeoffFor(project, realSources);
  assert.deepEqual(takeoff.unresolved.map((item) => item.id), ['trunk_strong_main']);
  for (const id of FLOOR_WEAK_IDS) assert.ok(report.routes.some((route) => route.route.id === id && route.unresolved.length === 0));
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
