/**
 * Issue #98 MEP batch 4 真实配置回归：冷媒家族关系化（6 条 refrigerant 路由）。
 *
 * 真实 YAML + 内存改动；实验后不写盘。迁移等价证明（旧绝对几何逐点比对）已随
 * MEP batch 4 合入归档在该 PR 记录与 git 历史里，不住测试套件——本文件断言的是
 * 持续不变式：端点与声明 from/to（+ from_height/to_height）一致、折线正交、
 * 无连续重复点、无往返折返、每个坐标/标高都来自当轮声明（端点/轴线/竖井/
 * via 目标/level/标高层），无诊断；轴线/标高层值不钉——值由路由不变式
 * （引用轴的路由须落在声明轴值上）与 C2 传动覆盖，改轴/改层须改声明不改测试。
 * 覆盖：C0 新步型语义与 fail-closed（schema + 求解器 + validate 三层）、
 * C1 关系化不变式、C2 单声明传动、C3 算量等价、C4 反例 fail-closed
 * （路由级断引用、算量、DXF）。
 * lint / 3D / verify 由全套件 + verify:all 覆盖（见 PR 描述）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  isMepViaCoordinate,
  MepCoordinationSchema,
  MepViaCoordinateSchema,
  MepViaStepSchema,
  parseMepCoordination,
  resolveMepRoutes,
  resolveMepViaSteps,
  validateMepCoordination,
  type MepCoordination,
  type MepRoute,
} from '../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit } from '../../shared/mep-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { resolvePointPlacementInWalls, pointMountHostIndex } from '../../shared/point-placement.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const TOL = 0.005;
const ROUTES = [
  'refrigerant-trunk',
  'refrigerant-master',
  'refrigerant-parent',
  'refrigerant-study',
  'refrigerant-child',
  'refrigerant-dining',
] as const;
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
  // 房间相对家具诊断失败（不回落绝对坐标）。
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

/** 仅 MEP 解算（C2 传动实验：改 axes/levels/ceiling 端点后重解，不动家具链）。 */
function resolveMepOnly(
  all: ReturnType<typeof loadAll>,
  coordination: MepCoordination,
  ceilingOverride?: unknown,
) {
  const { mountHosts } = buildPlacementIndexes({ geometry: { walls: all.layout.walls }, furnishings: all.furnishings });
  const sources = endpointSourcesFromFacts(
    { electrical: all.electrical, plumbing: all.plumbing, ceiling: (ceilingOverride ?? all.ceiling) as any, hvac: all.hvac } as any,
    all.pointWalls,
    mountHosts,
  );
  return { sources, report: resolveMepRoutes(coordination, sources) };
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
/** 端点须为声明 from/to（+ from_height/to_height）：解算不得改端点。 */
function assertEndpoints(r: ReturnType<typeof routeOf>, what: string): void {
  const first = r.points[0];
  const last = r.points[r.points.length - 1];
  assert.ok(first, `${what} 折线不得为空`);
  assertPointClose(first, { ...r.from!, y: r.route.from_height }, `${what} 起点须为 from + from_height`);
  assertPointClose(last, { ...r.to!, y: r.route.to_height ?? r.to!.y }, `${what} 终点须为 to + to_height`);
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
 * 本路由任一步的数值 to 目标，或本路由绝对步的字面 x/z。解算器只组合声明值，不编造新坐标。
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
 * 无发明标高：折线每个点的 y 须来自当轮声明——from_height、to_height、任一
 * 标高层的 y、任一 level 步的 y、或任一竖井的 y。解算器只组合声明标高，不编造新高度。
 */
function assertDeclaredHeights(
  r: ReturnType<typeof routeOf>,
  shafts: MepCoordination['shafts'],
  levels: MepCoordination['levels'],
  what: string,
): void {
  const ys = new Set<number>();
  if (r.route.from_height !== undefined) ys.add(r.route.from_height);
  if (r.route.to_height !== undefined) ys.add(r.route.to_height);
  for (const level of levels) ys.add(level.y);
  for (const step of r.route.via as any[]) {
    if (typeof step.y === 'number') ys.add(step.y);
  }
  for (const s of shafts) ys.add(s.y);
  for (const p of r.points) {
    if (p.y === undefined) continue;
    assert.ok([...ys].some((v) => Math.abs(p.y! - v) <= TOL), `${what} 点 y=${p.y} 不在任何声明高度中`);
  }
}
/** 无连续重复点，唯一例外是末点追加端点重复：解算器在末步已落到端点时仍追加
 *  端点，产生一条零长段（不产生长度，是已知良性 artifact）；其余连续重复皆为缺陷。 */
function assertNoDuplicates(points: ReadonlyArray<{ x: number; y?: number; z: number }>, what: string): void {
  const d = dedup(points);
  const trailingDup =
    points.length >= 2 &&
    d.length === points.length - 1 &&
    Math.abs(points[points.length - 1].x - points[points.length - 2].x) <= TOL &&
    Math.abs(points[points.length - 1].z - points[points.length - 2].z) <= TOL &&
    Math.abs((points[points.length - 1].y ?? 0) - (points[points.length - 2].y ?? 0)) <= TOL;
  assert.ok(
    d.length === points.length || trailingDup,
    `${what} 不得含连续重复点（末点追加端点重复除外）：去重后 ${d.length} 点，原 ${points.length} 点`,
  );
}
/** 关系路由持续不变式：端点 + 正交 + 无连续重复点（末点追加端点重复除外）+ 无往返折返 + 无发明坐标/标高。 */
function assertRouteInvariants(
  r: ReturnType<typeof routeOf>,
  coordination: MepCoordination,
  what: string,
): void {
  assert.deepEqual(r.unresolved, [], `${what} 须解出`);
  assert.deepEqual(r.diagnostics, [], `${what} 须无诊断`);
  assertEndpoints(r, what);
  assertOrthogonal(r.points, what);
  assertNoDuplicates(r.points, what);
  assertNoRetrace(r.points, what);
  assertNoInventedCoords(r, coordination.axes, coordination.shafts, what);
  assertDeclaredHeights(r, coordination.shafts, coordination.levels, what);
}
/** 收集两棵 plain 对象的叶路径差异（证明只改了一处声明）。 */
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

// ───────── C0：新步型语义与 fail-closed（schema + 求解器 + validate 三层） ─────────

test('C0：axis_jog / axis_run / vertical_to 合成语义——落点、高度来源、游标推进', () => {
  const axes = [
    { id: 'ax', axis: 'x', value: 5, reason: 'test' },
    { id: 'az', axis: 'z', value: 4, reason: 'test' },
  ] as any;
  const levels = [{ id: 'lv', y: 2.7, reason: 'test' }] as any;
  const shell = { id: 'test-route', from_height: 2.6, to_height: 2.75, slope: 0.01, via: [] } as unknown as MepRoute;
  const from = { x: 1, z: 2, y: 2.6 };
  const to = { x: 9, z: 7, y: 2.75 };

  // axis_jog：横移至 x=5 轴线，高度取标高游标（首步为 from_height）。
  let out = resolveMepViaSteps({ ...shell, via: [{ kind: 'axis_jog', axis: 'ax' }] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 5, z: 2, y: 2.6 }] });
  // axis_run 方向型：沿 z 跑到 4（改 z 保 x）；再沿 x 跑到 to.x（字面 'to' 跟随 to 端点）。
  out = resolveMepViaSteps({ ...shell, via: [
    { kind: 'axis_jog', axis: 'ax' },
    { kind: 'axis_run', axis: 'z', to: 4 },
    { kind: 'axis_run', axis: 'x', to: 'to' },
  ] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 5, z: 2, y: 2.6 }, { x: 5, z: 4, y: 2.6 }, { x: 9, z: 4, y: 2.6 }] });
  // axis_run 具名型：游标已在 z=4 轴线上，沿该轴东行至 x=9。
  out = resolveMepViaSteps({ ...shell, via: [
    { kind: 'axis_jog', axis: 'ax' },
    { kind: 'axis_run', axis: 'z', to: 4 },
    { kind: 'axis_run', axis: 'az', to: 9 },
  ] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 5, z: 2, y: 2.6 }, { x: 5, z: 4, y: 2.6 }, { x: 9, z: 4, y: 2.6 }] });
  // vertical_to：height 'to' 取 to_height；height 'from' 取 from_height；level 取标高层。
  out = resolveMepViaSteps({ ...shell, via: [{ kind: 'vertical_to', height: 'to' }] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 1, z: 2, y: 2.75 }] });
  out = resolveMepViaSteps({ ...shell, via: [
    { kind: 'vertical_to', height: 'to' },
    { kind: 'vertical_to', height: 'from' },
  ] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 1, z: 2, y: 2.75 }, { x: 1, z: 2, y: 2.6 }] });
  out = resolveMepViaSteps({ ...shell, via: [{ kind: 'vertical_to', level: 'lv' }] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 1, z: 2, y: 2.7 }] });
  // vertical_to 不由游标派生高度：from 无 y 且 from_height 缺失时，level 步仍可落点。
  const noHeightShell = { id: 'test-route', via: [] } as unknown as MepRoute;
  out = resolveMepViaSteps({ ...noHeightShell, via: [{ kind: 'vertical_to', level: 'lv' }] } as unknown as MepRoute, { x: 1, z: 2 }, to, [], axes, levels);
  assert.deepEqual(out, { points: [{ x: 1, z: 2, y: 2.7 }] });
});

test('C0：新步型反例——求解器入口 fail-closed（缺失/越权/断引用一律 points [] + 显式诊断）', () => {
  const axes = [
    { id: 'ax', axis: 'x', value: 5, reason: 'test' },
    { id: 'az', axis: 'z', value: 4, reason: 'test' },
  ] as any;
  const levels = [{ id: 'lv', y: 2.7, reason: 'test' }] as any;
  const shell = { id: 'test-route', from_height: 2.6, to_height: 2.75, slope: 0.01, via: [] } as unknown as MepRoute;
  const from = { x: 1, z: 2, y: 2.6 };
  const to = { x: 9, z: 7, y: 2.75 };
  const cases: Array<{ via: unknown; match: RegExp; what: string }> = [
    { via: [{ kind: 'axis_jog', axis: 'missing' }], match: /引用未知轴线 "missing"/, what: 'axis_jog 未知轴线' },
    { via: [{ kind: 'axis_jog', axis: 'ax' }], match: /零行程/, what: 'axis_jog 已在轴线上（零行程）' },
    { via: [{ kind: 'axis_run', axis: 'az', to: 9 }], match: /不在轴线 "az" 上/, what: '具名 axis_run 游标不在轴线上' },
    { via: [{ kind: 'axis_run', axis: 'x', to: 1 }], match: /零行程/, what: 'axis_run 零行程' },
    { via: [{ kind: 'vertical_to', height: 'to', level: 'lv' }], match: /不得同时声明 height 与 level/, what: 'vertical_to height 与 level 并存' },
    { via: [{ kind: 'vertical_to' }], match: /缺少有效目标标高/, what: 'vertical_to height 与 level 俱缺' },
    { via: [{ kind: 'vertical_to', level: 'missing' }], match: /引用未知标高层 "missing"/, what: 'vertical_to 未知标高层' },
    { via: [{ kind: 'vertical_to', height: 'from' }], match: /零行程/, what: 'vertical_to 目标与当前同高（零行程）' },
    { via: [{ kind: 'axis_jog', axis: 'ax', y: 2.6 }], match: /不得声明 y/, what: 'axis_jog 步内 y 越权' },
    { via: [{ kind: 'axis_run', axis: 'x', to: 9, y: 2.6 }], match: /不得声明 y/, what: 'axis_run 步内 y 越权' },
    { via: [{ kind: 'vertical_to', height: 'to', y: 2.75 }], match: /不得声明 y/, what: 'vertical_to 步内 y 越权' },
    { via: [{ kind: 'axis_jog', axis: 'x' }], match: /缺少有效 axis/, what: 'axis_jog axis 为方向 x/z' },
    { via: [{ kind: 'slope_run', axis: 'ax', to: 9 }], match: /须为方向/, what: 'slope_run axis 引用轴线 id' },
    { via: [{ x: 5, z: 2, level: 'missing' }], match: /引用未知标高层 "missing"/, what: '绝对弯点未知标高层' },
    { via: [{ x: 5, z: 2, y: 2.6, level: 'lv' }], match: /不得同时声明 y 与 level/, what: '绝对弯点 y 与 level 并存' },
  ];
  for (const c of cases) {
    // 零行程用例（axis_jog 已在轴线、axis_run 零行程、vertical_to 同高）须从已在目标的游标出发。
    const start = c.what.includes('已在轴线上') ? { x: 5, z: 2, y: 2.6 } : from;
    const out = resolveMepViaSteps({ ...shell, via: c.via } as unknown as MepRoute, start, to, [], axes, levels);
    assert.deepEqual(out.points, [], `${c.what} 不得出局部几何`);
    assert.ok(out.diagnostic !== undefined && c.match.test(out.diagnostic), `${c.what} 诊断须显式（实际：${out.diagnostic})`);
  }
  // 健康对照：绝对弯点取 level 时高度即 level.y，标高游标同步推进、后续关系步跟随。
  const levelOk = resolveMepViaSteps({ ...shell, via: [{ x: 5, z: 2, level: 'lv' }, { kind: 'axis_run', axis: 'x', to: 9 }] } as unknown as MepRoute, from, to, [], axes, levels);
  assert.deepEqual(levelOk.diagnostic, undefined, '绝对弯点取 level 须解出');
  assert.equal(levelOk.points[0]!.y, 2.7, '绝对弯点高度须为 level.y');
  assert.equal(levelOk.points[1]!.y, 2.7, '后续关系步须跟随 level 高度');
  // 缺起算标高：from 无 y 且 from_height 缺失时，axis_jog / axis_run 不得沿用旧标高。
  const noHeightShell = { id: 'test-route', via: [] } as unknown as MepRoute;
  for (const via of [[{ kind: 'axis_jog', axis: 'ax' }], [{ kind: 'axis_run', axis: 'x', to: 9 }]]) {
    const out = resolveMepViaSteps({ ...noHeightShell, via } as unknown as MepRoute, { x: 1, z: 2 }, to, [], axes, levels);
    assert.deepEqual(out.points, [], '缺起算标高不得出局部几何');
    assert.match(out.diagnostic!, /缺少有效起算标高/, '缺起算标高诊断须显式');
  }
  // vertical_to height 指向缺失的路由高度字段时同样 fail-closed。
  const out = resolveMepViaSteps({ ...noHeightShell, via: [{ kind: 'vertical_to', height: 'from' }] } as unknown as MepRoute, { x: 1, z: 2 }, to, [], axes, levels);
  assert.deepEqual(out.points, [], 'vertical_to 目标标高缺失不得出局部几何');
  assert.match(out.diagnostic!, /缺少有效目标标高/, 'vertical_to 目标标高缺失诊断须显式');
});

test('C0：新步型反例——schema 层拒绝越权/缺失声明（parse 即失败，不进求解器）', () => {
  const bad: Array<{ step: unknown; match: RegExp; what: string }> = [
    { step: { kind: 'axis_jog', axis: 'ax', y: 2.6 }, match: /axis_jog 不得声明 y/, what: 'axis_jog 步内 y' },
    { step: { kind: 'axis_run', axis: 'x' }, match: /axis_run 必须声明 to/, what: 'axis_run 缺 to' },
    { step: { kind: 'axis_run', axis: 'x', to: 9, y: 2.6 }, match: /axis_run 不得声明 y/, what: 'axis_run 步内 y' },
    { step: { kind: 'axis_jog', axis: 'x' }, match: /axis_jog 的 axis 须为轴线 id/, what: 'axis_jog axis 为方向' },
    { step: { kind: 'axis_jog' }, match: /axis_jog 必须声明 axis/, what: 'axis_jog 缺 axis' },
    { step: { kind: 'vertical_to', height: 'to', level: 'lv' }, match: /height（from\/to）或 level/, what: 'vertical_to height 与 level 并存' },
    { step: { kind: 'vertical_to' }, match: /height（from\/to）或 level/, what: 'vertical_to height 与 level 俱缺' },
    { step: { kind: 'vertical_to', height: 'to', y: 2.75 }, match: /vertical_to 不得声明 y/, what: 'vertical_to 步内 y' },
    { step: { kind: 'slope_run', axis: 'ax', to: 9 }, match: /slope_run 的 axis 须为方向/, what: 'slope_run axis 引用轴线 id' },
    { step: { kind: 'slope_run', axis: 'x', to: 9, height: 'to' }, match: /不得声明 height\/level/, what: 'slope_run 声明 height' },
  ];
  for (const b of bad) {
    assert.throws(() => MepViaStepSchema.parse(b.step), b.match, `${b.what} 须在 schema 层拒绝`);
  }
  // 健康对照：三类新步型须通过 schema。
  assert.doesNotThrow(() => MepViaStepSchema.parse({ kind: 'axis_jog', axis: 'ax' }));
  assert.doesNotThrow(() => MepViaStepSchema.parse({ kind: 'axis_run', axis: 'z', to: 'to' }));
  assert.doesNotThrow(() => MepViaStepSchema.parse({ kind: 'vertical_to', height: 'to' }));
  assert.doesNotThrow(() => MepViaStepSchema.parse({ kind: 'vertical_to', level: 'lv' }));
  // 绝对弯点 level 口径（2026-11-15 修 Codex major）：平面仍字面，高度只取 y 或 level 其一。
  assert.throws(() => MepViaCoordinateSchema.parse({ x: 7.05, z: 0.55, y: 2.7, level: 'lv' }), /不得同时声明 y 与 level/, '绝对弯点 y 与 level 并存须在 schema 层拒绝');
  assert.doesNotThrow(() => MepViaCoordinateSchema.parse({ x: 7.05, z: 0.55, level: 'lv' }));
  assert.doesNotThrow(() => MepViaCoordinateSchema.parse({ x: 7.05, z: 0.55, y: 2.7 }));
});

test('C0：validate 层——轴线/标高层断引用与重复 id 一律拒绝', () => {
  const all = loadAll();
  const base = resolveChain(all, all.furnishings);
  assert.deepEqual(base.report.diagnostics, [], '基线须无诊断');
  assert.doesNotThrow(() => validateMepCoordination(all.coordination, base.sources), '迁移后 coordination 须通过 validate');

  const unknownAxis = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  unknownAxis.routes.find((r) => r.id === 'refrigerant-master')!.via = [{ kind: 'axis_jog', axis: 'axis_missing' }] as any;
  assert.throws(() => validateMepCoordination(unknownAxis, base.sources), /引用未知轴线 "axis_missing"/, 'axis_jog 断引用须在 validate 层拒绝');
  const unknownLevel = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  unknownLevel.routes.find((r) => r.id === 'refrigerant-trunk')!.via = [{ kind: 'vertical_to', level: 'level_missing' }] as any;
  assert.throws(() => validateMepCoordination(unknownLevel, base.sources), /引用未知标高层 "level_missing"/, 'vertical_to 断引用须在 validate 层拒绝');
  const unknownLevelJog = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  unknownLevelJog.routes.find((r) => r.id === 'refrigerant-trunk')!.via[1] = { x: 7.05, z: 0.55, level: 'level_missing' } as any;
  assert.throws(() => validateMepCoordination(unknownLevelJog, base.sources), /引用未知标高层 "level_missing"/, '绝对弯点断引用须在 validate 层拒绝');
  const dupAxis = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  dupAxis.axes.push({ id: 'corridor_axis', axis: 'z', value: 4.6, reason: 'dup' });
  assert.throws(() => validateMepCoordination(dupAxis, base.sources), /Duplicate MEP axis id/, '重复轴线 id 须拒绝');
  const dupLevel = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  dupLevel.levels.push({ id: 'level_kitchen_b_270', y: 2.7, reason: 'dup' });
  assert.throws(() => validateMepCoordination(dupLevel, base.sources), /Duplicate MEP level id/, '重复标高层 id 须拒绝');
  // 全量 schema 解析亦须接受新表（reason 为可选字段：统一协议 #243 保留 #236 口径，
  // 弱电轴即无 reason 声明；缺 reason 不得拒绝）。
  assert.doesNotThrow(() => MepCoordinationSchema.parse({ ...JSON.parse(JSON.stringify(all.coordination)), axes: [{ id: 'a', axis: 'z', value: 4.6 }] }),
    '无 reason 的轴线声明须在 schema 层接受（统一协议：reason 可选）');
});

// ───────── C1：六路由关系化——逐点等价 ─────────

test('C1：六条冷媒路由关系化——轴线/标高层只声明一次，解算折线满足持续不变式', () => {
  const all = loadAll();
  const { report, takeoff } = resolveChain(all, all.furnishings);
  assert.deepEqual(report.diagnostics, [], '全量路由解算须无诊断');
  assert.doesNotThrow(() => validateMepCoordination(all.coordination, resolveChain(all, all.furnishings).sources), '迁移后 coordination 须通过 schema 校验');

  // 轴线/标高层只声明一次，六路由共同引用；竖井表仍只有一口 shaft_entry（本批不增竖井）。
  assert.equal(all.coordination.shafts.length, 1, 'shafts 表须仍只有一口竖井声明');
  assert.deepEqual(all.coordination.axes.map((a) => a.id), ['corridor_axis', 'weak_axis_438', 'weak_axis_455', 'axis_trunk_x745', 'axis_living_south_z555', 'axis_be_west_x1340'], 'axes 表须恰为六条轴线（强电 corridor_axis + 弱电两条 + 冷媒三条）');
  assert.deepEqual(all.coordination.levels.map((l) => l.id), ['level_kitchen_b_270', 'level_water_heater_flue_168'], 'levels 表须恰为冷媒与热水器排烟两个标高层');
  // 轴线/标高层值不钉：值由路由不变式（引用轴的路由须落在声明轴值上）与 C2 传动
  // 覆盖；改轴/改层须改声明不改测试。只验结构（id/方向）与归属记录。
  const axisById = new Map(all.coordination.axes.map((a) => [a.id, a]));
  assert.deepEqual(
    all.coordination.axes.map((a) => ({ id: a.id, axis: a.axis })),
    [
      { id: 'corridor_axis', axis: 'z' },
      { id: 'weak_axis_438', axis: 'z' },
      { id: 'weak_axis_455', axis: 'z' },
      { id: 'axis_trunk_x745', axis: 'x' },
      { id: 'axis_living_south_z555', axis: 'z' },
      { id: 'axis_be_west_x1340', axis: 'x' },
    ],
    'axes 表 id 与方向须为预期序列（轴值不钉）',
  );
  for (const axis of all.coordination.axes.filter((a) => a.id === 'corridor_axis' || a.id.startsWith('axis_'))) assert.ok((axis.reason ?? '').length > 0, `${axis.id} 须写清归属与来源`);
  assert.ok((all.coordination.levels[0]!.reason ?? '').length > 0, '标高层须写清来源');
  assert.match(axisById.get('corridor_axis')!.reason!, /走廊\/客厅边吊主干轴线/, '走廊轴 reason 须写清主干轴线来源');

  const expectedKinds: Record<string, string[]> = {
    'refrigerant-trunk': ['absolute', 'vertical_to', 'absolute', 'axis_jog', 'axis_run', 'vertical_to', 'axis_run', 'axis_run'],
    // 2026-11-23：穿孔后南行进梁、梁内西行到 x=3.62 再接入内机，避开回风管外包络。
    'refrigerant-master': ['axis_jog', 'axis_run', 'axis_run', 'axis_run'], // 2026-12-04 主卧梁贴墙+加宽：主卧送风/冷媒路径改直连，旧 5 步 axis_run 作废
    'refrigerant-parent': ['axis_jog', 'axis_run', 'axis_run', 'vertical_to', 'axis_run'], // 2026-12-28 修穿柜：走廊轴至 x6.55 过门头南行、升至接管高再南行
    // 2026-12-03 边吊贴北墙重路由：走廊轴直通穿 w_be_west 后进带，末段北折至内机（4 步）。
    'refrigerant-study': ['axis_jog', 'axis_run', 'axis_run', 'level', 'axis_run', 'axis_run', 'vertical_to', 'axis_run'], // 2026-12-17 内机移门头上方经门洞回填带降标高
    'refrigerant-child': ['axis_jog', 'axis_run', 'axis_run', 'axis_run'],
    'refrigerant-dining': ['axis_run'],
  };
  for (const id of ROUTES) {
    const route = all.coordination.routes.find((r) => r.id === id)!;
    assert.deepEqual(route.via.map((s: any) => (isMepViaCoordinate(s) ? 'absolute' : s.kind)), expectedKinds[id], `${id} via 步型须为本批设计`);
    assert.ok(route.via.every((s: any) => isMepViaCoordinate(s) || s.kind === 'level' || s.y === undefined), `${id} 关系步不得重复声明高度（level 降标高步除外）`);
    // 工程状态原样保留。
    assert.equal(route.status, 'inferred');
    assert.equal(route.source_status, 'preliminary');
    assert.equal(route.construction_status, 'pending');
    assert.match(route.reason!, /2026-11-15 issue #98( MEP)? batch 4/, `${id} reason 须记迁移注记`);
  }
  // trunk 两个绝对步：新外机东侧接管后先到室外起升点 (7.20,-0.8275,0.70)，再升至
  // 标高层并东行穿 w_kit_west 到 x=7.60（2026-12-29东移餐厅西带）；之后全关系化沿 x=7.60 南下。
  const trunk = all.coordination.routes.find((r) => r.id === 'refrigerant-trunk')!;
  const levelY = all.coordination.levels.find((l) => l.id === 'level_kitchen_b_270')!.y;
  const trunkAbs = trunk.via.filter(isMepViaCoordinate);
  assert.equal(trunkAbs.length, 2, 'trunk 须恰剩两个绝对步（室外低接管点与穿墙后高点）');
  assert.deepEqual(trunkAbs[0], { x: 7.2, z: -0.8275, y: 0.70 }, 'trunk 低接管绝对步须保留外机端 0.70m 协调高');
  assert.equal(trunkAbs[1]!.x, 7.4005);
  assert.equal(trunkAbs[1]!.z, -0.8275);
  assert.equal(trunkAbs[1]!.level, 'level_kitchen_b_270', 'trunk 穿墙后绝对步高度须取标高层');
  assert.equal(trunkAbs[1]!.y, undefined, 'trunk 穿墙后绝对步不得同时声明 y');
  assert.equal(trunk.diameter, 0.032, 'trunk diameter 仅作协调包络');
  assert.equal(trunk.spec, 'φ19×1.0/φ9.52×0.8→φ16×1.0/φ9.52×0.8', 'trunk 必须另声明实际配管规格');
  // 其余五条须全关系化。
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-trunk')) {
    assert.ok(all.coordination.routes.find((r) => r.id === id)!.via.every((s) => !isMepViaCoordinate(s)), `${id} 须全关系化`);
  }

  // 逐路由持续不变式：端点 + 正交 + 无连续重复点 + 无往返折返 + 无发明坐标/标高。
  // 迁移等价证明（与旧绝对几何逐点比对）已随 MEP batch 4 合入归档，不住测试套件。
  for (const id of ROUTES) {
    const r = routeOf(report, id);
    assertRouteInvariants(r, all.coordination, id);
    if (id === 'refrigerant-trunk') {
      // 2026-12-02：新外机东侧接管→室外起升→穿 w_kit_west→x=7.60 南下（2026-12-29东移）。
      const crossing = r.points[3]!;
      assertPointClose(crossing, { x: trunkAbs[1]!.x, z: trunkAbs[1]!.z, y: levelY }, 'trunk 穿墙后高点须为第二绝对步 + 标高层高度');
    } else if (id === 'refrigerant-study') {
      // 2026-12-03 边吊贴北墙：末段由「贴墙南下穿门洞后北折进内机」改为「走廊轴 z=4.6
      // 穿 w_be_west 后北折至内机 z=4.507」（Δz 仍 <0，即北向）。旧注「纯南向」的
      // 「南」是坐标系误标，断言 Δz<0 本身不变；末步 z 跑到端点产生一条良性零长尾段，
      // 取最后一条有长度的 z 跑段作断言对象。长度不钉——由末 via 与内机声明决定。
      const last = r.points[r.points.length - 1]!;
      let prev = r.points[r.points.length - 2]!;
      if (Math.abs(last.x - prev.x) <= TOL && Math.abs(last.z - prev.z) <= TOL && r.points.length >= 3) {
        prev = r.points[r.points.length - 3]!;
      }
      assert.ok(Math.abs(last.x - prev.x) <= TOL, 'study 末段须无 x 位移（纯 z 跑段）');
      assert.ok(last.z - prev.z < -TOL, 'study 末段须北向（Δz<0，2026-12-22 PR #379 客房边吊收0.60m 内机居带心 z4.65→4.507、北于走廊轴 z4.6）');
    }
    assert.ok(!takeoff.unresolved.some((u) => u.id === id), `算量 unresolved 不得含 ${id}`);
  }
});

// ───────── C2：单声明传动 ─────────

test('C2：走廊轴 4.6→4.7——只改一处声明，四条支路入口跟随、trunk fail-closed、dining 不动', () => {
  const all = loadAll();
  const before = resolveMepOnly(all, all.coordination);
  assert.deepEqual(before.report.diagnostics, [], '基线须无诊断');
  const moved = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  const axis = moved.axes.find((a) => a.id === 'corridor_axis')!;
  axis.value = 4.7;
  assert.deepEqual(leafDiffPaths(all.coordination, moved), ['axes.0.value'], '实验只能改动一处声明');

  const after = resolveMepOnly(all, moved);
  // 四条支路：入口 jog 落点与沿轴跑段跟随到 4.7；其余拐点不动。
  for (const id of ['refrigerant-master', 'refrigerant-parent', 'refrigerant-child'] as const) { // refrigerant-study 含字面 z=4.6 回轴步，轴移后 fail-closed（同 trunk）
    const rb = routeOf(before.report, id);
    const ra = routeOf(after.report, id);
    assert.deepEqual(ra.unresolved, [], `${id} 移动后须解出`);
    assert.ok(Math.abs((ra.viaPoints[0]!.z - rb.viaPoints[0]!.z) - 0.1) <= TOL, `${id} 入口点须南移 0.10m`);
    assert.equal(ra.points.length, rb.points.length, `${id} 移动前后点数须一致`);
  }
  // trunk：末步沿走廊轴跑，游标经 x=7.60 轴跑到字面 4.6 后不在新轴上——声明不一致须
  // fail-closed，不静默贴轴、不出局部几何。
  const trunkAfter = routeOf(after.report, 'refrigerant-trunk');
  assert.deepEqual(trunkAfter.unresolved, ['via'], 'trunk 走廊轴移动后须 via 未解');
  assert.deepEqual(trunkAfter.points, [], 'trunk 走廊轴移动后不得出局部几何');
  assert.match(trunkAfter.diagnostics[0], /不在轴线 "corridor_axis" 上/, 'trunk 诊断须点名走廊轴');
  // dining：不引用走廊轴，全程不动。
  assert.deepEqual(routeOf(after.report, 'refrigerant-dining').points, routeOf(before.report, 'refrigerant-dining').points, 'dining 不得移动');
  // 恢复：用原始配置重解，几何与诊断完全复原。
  const restored = resolveMepOnly(all, all.coordination);
  for (const id of ROUTES) {
    assert.deepEqual(routeOf(restored.report, id).points, routeOf(before.report, id).points, `${id} 恢复后折线须与实验前完全一致`);
    assert.deepEqual(routeOf(restored.report, id).diagnostics, [], `${id} 恢复后须无诊断`);
  }
});

test('C2：主管轴 7.60→7.70（2026-12-29东移餐厅西带后基线7.60）——只改一处声明，trunk 跟随、其余五条不动', () => {
  const all = loadAll();
  const before = resolveMepOnly(all, all.coordination);
  const moved = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  moved.axes.find((a) => a.id === 'axis_trunk_x745')!.value = 7.70;
  assert.deepEqual(leafDiffPaths(all.coordination, moved), ['axes.3.value'], '实验只能改动一处声明');
  const after = resolveMepOnly(all, moved);
  const rb = routeOf(before.report, 'refrigerant-trunk');
  const ra = routeOf(after.report, 'refrigerant-trunk');
  assert.deepEqual(ra.unresolved, [], 'trunk 移动后须解出');
  assert.equal(ra.points.length, rb.points.length, 'trunk 移动前后点数须一致');
  // 插点后点序号移位：跟随轴的四点现为 [4,5,6,7]（入轴点、(7.60,3) 南下点、
  // 落点、(7.60,4.6) 沿轴点）；[0] 外机端、[1]–[3] 室外起升/穿墙段不动。
  for (const i of [4, 5, 6, 7]) {
    assert.ok(Math.abs((ra.points[i]!.x - rb.points[i]!.x) - 0.1) <= TOL, `trunk 第 ${i} 点 x 须东移 0.10m`);
  }
  assert.deepEqual(ra.points[0], rb.points[0], 'trunk 起点（外机东侧接管点）不得移动');
  assert.deepEqual(ra.points.slice(1, 4), rb.points.slice(1, 4), 'trunk 室外起升与穿墙段不得移动');
  // 平面/三维总长不变：入轴 jog 段 +0.10m 与末段沿走廊轴东延 −0.10m 相抵。
  assert.ok(Math.abs(planLength(ra.points) - planLength(rb.points)) <= TOL, 'trunk 平面长度须不变（两段 ±0.10m 相抵）');
  assert.ok(Math.abs(length3d(ra.points) - length3d(rb.points)) <= TOL, 'trunk 三维长度须不变');
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-trunk')) {
    assert.deepEqual(routeOf(after.report, id).points, routeOf(before.report, id).points, `${id} 不得移动`);
  }
});

test('C2：标高层 2.7→2.8——只改一处声明，trunk 厨房段跟随、落点后不动、其余五条不动', () => {
  const all = loadAll();
  const before = resolveMepOnly(all, all.coordination);
  const moved = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  moved.levels.find((l) => l.id === 'level_kitchen_b_270')!.y = 2.8;
  assert.deepEqual(leafDiffPaths(all.coordination, moved), ['levels.0.y'], '实验只能改动一处声明');
  const after = resolveMepOnly(all, moved);
  const rb = routeOf(before.report, 'refrigerant-trunk');
  const ra = routeOf(after.report, 'refrigerant-trunk');
  assert.deepEqual(ra.unresolved, [], 'trunk 移动后须解出');
  // 厨房段统一跟随标高层：室外起升点与穿墙后高点升 0.10m；随后 x=7.60 南下各点
  // 同升 0.10m，vertical_to 落至 to_height 2.6 的各点不动。起升段与竖降段各 +0.10m。
  const landing = rb.points.findIndex((point) => Math.abs((point.y ?? 0) - 2.6) <= TOL);
  assert.ok(landing > 0, 'trunk 须有落到 to_height 2.6 的落点');
  for (let i = 2; i < landing; i += 1) {
    assert.ok(Math.abs((ra.points[i]!.y! - rb.points[i]!.y!) - 0.1) <= TOL, `trunk 第 ${i} 点须升 0.10m（厨房段跟随标高层）`);
  }
  assert.deepEqual(ra.points.slice(landing), rb.points.slice(landing), 'trunk 落至 to_height 后的各点不得移动');
  assert.ok(Math.abs(planLength(ra.points) - planLength(rb.points)) <= TOL, 'trunk 平面长度须不变');
  assert.ok(Math.abs((length3d(ra.points) - length3d(rb.points)) - 0.2) <= TOL, 'trunk 三维长度须 +0.20m（起升段与竖降段各 +0.10m）');
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-trunk')) {
    assert.deepEqual(routeOf(after.report, id).points, routeOf(before.report, id).points, `${id} 不得移动`);
  }
});

test('C2：客厅内机 x 10.8→11.0（2026-12-25体验方案（42移玄关/71贴南立面，未定版）71贴南立面中心10.80）——只改一处端点声明，trunk 末步跟随、dining 不动', () => {
  const all = loadAll();
  const before = resolveMepOnly(all, all.coordination);
  const movedCeiling = JSON.parse(JSON.stringify(all.ceiling)) as any[];
  const acLiving = movedCeiling.find((p) => p.id === 'ac_living')!;
  acLiving.x = 11.0;
  assert.deepEqual(leafDiffPaths(all.ceiling, movedCeiling), [`${all.ceiling.findIndex((zone) => zone.id === 'ac_living')}.x`], '实验只能改动一处声明');
  const after = resolveMepOnly(all, all.coordination, movedCeiling);
  const rb = routeOf(before.report, 'refrigerant-trunk');
  const ra = routeOf(after.report, 'refrigerant-trunk');
  assert.deepEqual(ra.unresolved, [], 'trunk 移动后须解出');
  assert.ok(Math.abs((ra.to!.x - rb.to!.x) - 0.2) <= TOL, 'trunk 末端须东移 0.20m');
  assert.ok(Math.abs((ra.viaPoints[ra.viaPoints.length - 1]!.x - rb.viaPoints[rb.viaPoints.length - 1]!.x) - 0.2) <= TOL, 'trunk 末步（to:to）须跟随末端');
  assert.deepEqual(ra.viaPoints.slice(0, -1), rb.viaPoints.slice(0, -1), 'trunk 其余拐点不得移动');
  assert.ok(Math.abs((planLength(ra.points) - planLength(rb.points)) - 0.2) <= TOL, 'trunk 平面长度须 +0.20m');
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-trunk')) {
    assert.deepEqual(routeOf(after.report, id).points, routeOf(before.report, id).points, `${id} 不得移动`);
  }
});

// ───────── C3：算量等价 ─────────

test('C3：算量等价——旧绝对 via 与新关系 via 的 takeoff 关键输出一致', () => {
  const all = loadAll();
  const migrated = resolveChain(all, all.furnishings);
  // 旧几何由当前解算推导（与 C1 同构）：把六路由 via 换回绝对坐标，其余一字不动。
  const oldCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  for (const id of ROUTES) {
    const r = routeOf(migrated.report, id);
    const route = oldCoord.routes.find((x) => x.id === id)!;
    route.via = r.viaPoints.map((p) => ({ x: p.x, z: p.z, y: p.y })) as any;
  }
  const oldReport = resolveMepRoutes(oldCoord, migrated.sources);
  assert.deepEqual(oldReport.diagnostics, [], '旧绝对几何须解出（对照组）');
  const oldTakeoff = computeMepTakeoff({
    electrical: all.electrical as any,
    plumbing: all.plumbing as any,
    circuits: all.topology.circuits,
    controls: all.topology.controls ?? [],
    routes: oldCoord.routes,
    resolution: oldReport,
    rules: all.rules,
  });
  assert.deepEqual(oldTakeoff.conduit, migrated.takeoff.conduit, 'conduit 各层总长须与旧几何一致');
  assert.deepEqual(oldTakeoff.coverage, migrated.takeoff.coverage, 'coverage 须与旧几何一致');
  assert.deepEqual(oldTakeoff.unresolved, migrated.takeoff.unresolved, '算量 unresolved 清单须与旧几何一致');
  assert.equal(oldTakeoff.feasibleForQuote, migrated.takeoff.feasibleForQuote, '可报价标志须与旧几何一致');
  assert.equal(oldTakeoff.trunkConduitM, migrated.takeoff.trunkConduitM, '主干管长须与旧几何一致');
});

// ───────── C4：路由级反例 fail-closed ─────────

test('C4：反例——轴线/标高层缺失一律 fail-closed，不出局部几何、不牵连他路由', () => {
  const all = loadAll();
  const base = resolveChain(all, all.furnishings);
  assert.deepEqual(base.report.diagnostics, [], '基线须无诊断');

  // (1) axes 表整体缺失：四十九条具名轴线路由（强电 37 + 弱电 7 + 冷媒 5）全部 via 未解；
  // dining 只用方向型 axis_run（axis 'x'，不查表），仍解出；解出总数 90 条。
  // 2026-11-27 PR #270：机器人泊位上下水 2 条新路线（water-robot-dock-supply /
  // drain-robot-dock-to-riser）均只用方向型步（axis x/z），不查 axes 表，故随
  // 总数 137→139 一并计入解出侧，88→90；具名轴线路由仍 49 条。
  // 2026-11-28 业主裁定 A2：冰箱专线改地面开槽，via 全为字面 axis_run 步（from_face_jog /
  // from_drop 走竖井、其余 axis_run 取字面 'to'/3.45），不查 axes 表，随 dining 一并计入
  // 解出侧，90→91；具名轴线路由 49→48（强电 37→36）。
  // 2026-11-28 家具/走线委托实施：夜灯插座 strong-light-entry-night-mid 由垫层改走吊顶
  // conduit，via 改用 axis_jog + axis_run（走廊轴 corridor_axis），查 axes 表，随具名轴线
  // 路由计入未解侧，解出总数 91→90；具名轴线路由 48→49（强电 36→37）。
  // 2026-11-28 地插方案落地（首轮盲审 B-1 修复）：删 3 条地插路由（两臂地插
  // strong-power-living-sofa-l/r 与餐桌地插 strong-power-living-table）、加 1 条中心地插
  // 路由 strong-power-living-center，均走竖井拓扑、不查 axes 表，解出总数 90→88；
  // 具名轴线路由仍 49 条。
  const noAxesCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  noAxesCoord.axes = [];
  const noAxes = resolveMepRoutes(noAxesCoord, base.sources);
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-dining')) {
    const r = routeOf(noAxes, id);
    assert.deepEqual(r.unresolved, ['via'], `${id} 轴线缺失须 via 未解`);
    assert.deepEqual(r.points, [], `${id} 轴线缺失不得出局部几何`);
    assert.match(r.diagnostics[0], /引用未知轴线/, `${id} 诊断须点名轴线`);
  }
  assert.deepEqual(routeOf(noAxes, 'refrigerant-dining').unresolved, [], 'dining 只用方向型 axis_run，不查 axes 表，须仍解出');
  // 2026-12-05 走地整改（12-06 落地）：18 条走顶轴路由由不带具名轴的 strong-floor-*/weak-floor-* 接替、新增 2 条走廊轴支线，具名轴路由 65→49；总路线 155→177。
  // 2026-12-06 浴霸线控面板追改：增两条不依赖具名轴的信号管，177→179，其余解出 128→130。
  // 2026-12-07 全屋筒灯评审：主卧/主卫旧筒灯路线减少具名轴依赖，总路线 179→178，其余解出 130→134。
  // 2026-12-09 删 DN32 作废主管后 178→177：该路线不依赖具名轴、原在「其余解出」侧，故 134→133。
  // 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：该支线 via 只用 level/axis_run(z)/vertical_to、不依赖具名轴，解出侧 138→137（即 178−41）。
  // 2026-12-14 业主裁定 CTRL-03 / PRIV-04：总路线 176→179——strong-power-corridor-west-sensor-night 引用走廊轴（具名轴侧 40→41），strong-floor-master-bath-exit-west / strong-floor-master-entry-north 走地垫层、via 只用方向型 axis_run（x/z）不查 axes 表（解出侧 136→138，即 179−41）。
  // 2026-12-18 删主卫 bay 筒灯路线 strong-light-mbath-north（具名轴侧）/ -corner（解出侧），
  // 新增两卫备用漫射灯点路线 strong-light-mbath-spare / -gbath-spare（via 只用 level/方向型
  // axis_run x/z，不查 axes 表，解出侧）：总路线 177 不变、具名轴路由 43→42，解出侧 134−1+2=135。
  assert.equal(noAxes.routes.filter((r) => r.unresolved.length === 0).length, 138, '其余路由不得被牵连（2026-12-26 业主裁定入户花园给水改走垫层：新增 water-garden-cold-a/b 两条候选线，via 全为方向型 axis_run/vertical_to 不查 axes 表，总路线 177→179、解出侧 136→138（按实算修正——基准上本钉值 137 已落后于当时 config 实算 136，2026-12-26 删西筒灯支线（解出侧）178→177 后未同步）；2026-12-19 v17 收口机器实算解出侧 135→137；2026-12-18 删 north（具名轴）/corner（解出侧）并新增两条 spare（解出侧），总路线 177 不变、具名轴 43→42、解出侧 134→135；2026-12-17 儿童房床头北侧两条走线不依赖具名轴，解出侧 131→133；2026-12-16 侧长底短删 6 条底出风支管，解出侧 136→130；2026-12-16 四间卧室书房下出风口支管 +4，175→179；上一态 175 = 2026-12-16 业主裁定删 weak-ap（具名轴侧）与三条卧室弱电支线（解出侧），总路线 179→175、解出侧 135→132；2026-12-16 删除花园两条 requirement 路线（均不依赖具名轴），总路线 181→179、解出侧 137→135；2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 与改 strong-light-living-switch-corridor 均引用走廊轴（具名轴路由 41→44），总路线 179→180，解出侧 137→136；2026-12-15 业主裁定删除东柜顶第 4 盏筒灯支线 strong-light-living-east-down-4-branch：不依赖具名轴，解出侧 138→137；2026-12-14 业主裁定 CTRL-03 / PRIV-04：新增 2 条走地垫层支线 strong-floor-master-bath-exit-west / strong-floor-master-entry-north 不依赖具名轴，136→138；另有 strong-power-corridor-west-sensor-night 引用走廊轴，具名轴线路由 40→41；2026-12-14 合并客厅半去客厅化/玄关改造：新增 4 条不依赖具名轴的支线、删 strong-power-living-tv-high，133→136；2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer 不依赖具名轴，132→133；2026-12-10 床边对称性核查：客房北床头灯控路线 strong-light-bedrooms-study-guest-bed-n 不依赖具名轴，134→135；同日批 A 删中心地插支线 strong-floor-living-living-center，135→134；174 − 40 条具名轴线路由；2026-12-09 走地第二批 strong-main/strong-power-living 退出具名轴依赖，132→134）');
  // (2) 只删走廊轴：四条支路 + trunk（末步沿走廊轴）失败；dining 不引用走廊轴，仍解出。
  const noCorridorCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  noCorridorCoord.axes = noCorridorCoord.axes.filter((a) => a.id !== 'corridor_axis');
  const noCorridor = resolveMepRoutes(noCorridorCoord, base.sources);
  for (const id of ['refrigerant-trunk', 'refrigerant-master', 'refrigerant-parent', 'refrigerant-study', 'refrigerant-child'] as const) {
    const r = routeOf(noCorridor, id);
    assert.deepEqual(r.unresolved, ['via'], `${id} 走廊轴缺失须 via 未解`);
    assert.deepEqual(r.points, [], `${id} 走廊轴缺失不得出局部几何`);
  }
  assert.deepEqual(routeOf(noCorridor, 'refrigerant-dining').unresolved, [], 'dining 不引用走廊轴，须仍解出');

  // (3) 只删标高层：仅 trunk（vertical_to 引用）失败；其余五条仍解出。
  const noLevelCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  noLevelCoord.levels = [];
  const noLevel = resolveMepRoutes(noLevelCoord, base.sources);
  const trunkBroken = routeOf(noLevel, 'refrigerant-trunk');
  assert.deepEqual(trunkBroken.unresolved, ['via'], 'trunk 标高层缺失须 via 未解');
  assert.deepEqual(trunkBroken.points, [], 'trunk 标高层缺失不得出局部几何');
  assert.match(trunkBroken.diagnostics[0], /引用未知标高层 "level_kitchen_b_270"/, 'trunk 诊断须点名标高层');
  for (const id of ROUTES.filter((x) => x !== 'refrigerant-trunk')) {
    assert.deepEqual(routeOf(noLevel, id).unresolved, [], `${id} 不引用标高层，须仍解出`);
  }

  // (4) 算量：冷媒层在 mep-takeoff.yaml 的 excluded_layers 里（铜管与保温由中央空调
  // 合同承担 COST-030-02），takeoff 从不收冷媒路由——求解失败亦不进 unresolved、
  // 不动 feasibleForQuote（迁移前旧绝对路由同款口径，非本批引入的盲区）。
  // 冷媒 fail-closed 的显形面是统一出口诊断（上 (1)–(3)）与 DXF errors（下 (5)）
  // 及 verify:mep（全套件）。
  // 集成 #243：走廊轴为强电/弱电/冷媒共用，整表删除会连带强电/弱电路由（进算量）
  // 一并失败；此处只删本批独占的三条轴（trunk / study 失败，均为冷媒层），隔离验证。
  const noRefAxesCoord = JSON.parse(JSON.stringify(all.coordination)) as MepCoordination;
  noRefAxesCoord.axes = noRefAxesCoord.axes.filter((a) => !['axis_trunk_x745', 'axis_living_south_z555', 'axis_be_west_x1340'].includes(a.id));
  const noRefAxes = resolveMepRoutes(noRefAxesCoord, base.sources);
  const brokenTakeoff = computeMepTakeoff({
    electrical: all.electrical as any,
    plumbing: all.plumbing as any,
    circuits: all.topology.circuits,
    controls: all.topology.controls ?? [],
    routes: noRefAxesCoord.routes,
    resolution: noRefAxes,
    rules: all.rules,
  });
  assert.deepEqual(brokenTakeoff, base.takeoff, '冷媒求解失败时算量须全等不变（冷媒层本就不进算量）');

  // (5) DXF：同一求解失败进装配 errors，该路由折线不进图；健康对照出图。
  const dxfSources = {
    electrical: [],
    plumbing: [],
    ceiling: [{ id: 'ac_master', room: 'master_bedroom', type: 'ac_indoor', x: 3.7, z: 5.1, height: 2.85 }],
    hvacAnchors: [
      { id: 'bend_corridor', status: 'inferred', system: 'refrigerant', position: { x: 7.2, y: 2.5, z: 4.3 } },
      { id: 'indoor_master', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_master' } },
    ],
    hvacTerminals: [],
    outdoor: [],
  } as any;
  const dxfLayers = Object.fromEntries(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'].map((id) => [id, { label: id, color: '#fff', height: 2.55 }]));
  const masterRoute = all.coordination.routes.find((r) => r.id === 'refrigerant-master')!;
  const dxfCoord = {
    version: 'test', status: 'test', layers: dxfLayers, junctions: [],
    routes: [JSON.parse(JSON.stringify(masterRoute))],
    shafts: [],
    axes: [],
    levels: [],
  } as unknown as MepCoordination;
  const brokenDxf = buildProjectDxf({ house: { furnishings: {}, sceneElements: [] }, mep: { coordination: dxfCoord, sources: dxfSources } });
  assert.ok(brokenDxf.errors.some((e) => e.includes('refrigerant-master')), 'DXF errors 须点名失败路由');
  // 转点毫米坐标由路由自身声明派生：via 末个数字 axis_run to（末段转向前最后一个轴值）×1000，
  // 不硬编码 '4050'（toDxf 口径：local_x × 1000）。
  const numericTurns = (masterRoute.via as Array<{ kind?: string; to?: unknown }>)
    .filter((step) => step.kind === 'axis_run' && typeof step.to === 'number')
    .map((step) => step.to as number);
  assert.ok(numericTurns.length > 0, 'refrigerant-master 须有数字 axis_run 转点');
  const turnMm = String(Math.round(numericTurns[numericTurns.length - 1]! * 1000));
  assert.ok(!brokenDxf.dxf.includes(turnMm), `DXF 不得出失败路由的折线（x=${numericTurns[numericTurns.length - 1]} 转点的毫米坐标不得出现）`);
  // 健康对照：轴线在表时同一通道出图、errors 为空、折线在图内。
  const healthyCoord = JSON.parse(JSON.stringify(dxfCoord)) as MepCoordination;
  healthyCoord.axes = [{ id: 'corridor_axis', axis: 'z', value: 4.6, reason: 'test' }];
  const healthyDxf = buildProjectDxf({ house: { furnishings: {}, sceneElements: [] }, mep: { coordination: healthyCoord, sources: dxfSources } });
  assert.deepEqual(healthyDxf.errors, [], '健康轴线时 DXF 须无 errors');
  assert.ok(healthyDxf.dxf.includes(turnMm), `健康轴线时 DXF 须含 x=${numericTurns[numericTurns.length - 1]} 转点折线`);
});
