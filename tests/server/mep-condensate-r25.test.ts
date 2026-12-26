import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  MepCoordinationSchema,
  parseMepCoordination,
  resolveMepRoutes,
  validateMepCoordination,
  type MepCoordination,
  type MepEndpointSources,
  type MepJunction,
} from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import type { FurnishingsYaml, ProjectRenderFacts, VertexLayoutYaml } from '../../shared/types.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';

const layerNames = ['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'] as const;
const layers = Object.fromEntries(layerNames.map((id) => [id, { label: id, color: '#fff', height: 2.5 }])) as MepCoordination['layers'];
const emptySources: MepEndpointSources = { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] };

function config(routes: Array<Record<string, unknown>>, junctions: MepJunction[] = []): MepCoordination {
  return MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes, junctions });
}

function gravity(id: string, from: { x: number; z: number; y: number }, to: { x: number; z: number; y: number }) {
  return {
    id, layer: 'condensate', status: 'inferred', source_status: 'plan_supported',
    construction_status: 'pending', method: 'gravity_condensate_candidate',
    diameter: 0.025, from_height: from.y, to_height: to.y, flow_direction: 'down', slope: 0.01,
    from, to,
  };
}

function planLength(points: ReadonlyArray<{ x: number; z: number }>): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return total;
}

test('same-layer condensate pipes that share a centerline still report a physical overlap', () => {
  const routes = [
    gravity('pipe-a', { x: 0, z: 0, y: 2 }, { x: 1, z: 0, y: 1.99 }),
    gravity('pipe-b', { x: 0, z: 0, y: 2 }, { x: 1, z: 0, y: 1.99 }),
  ];
  const result = lintMepCoordination(config(routes), emptySources);
  assert.ok([...result.errors, ...result.warnings].some((issue) => issue.code === 'route_overlap'));
});

test('an explicit wye identifies its node and only contains local fitting overlap', () => {
  const node: MepJunction = {
    id: 'merge', layer: 'condensate', kind: 'merge', position: { x: 1, z: 1, y: 1.99 },
    inlet_routes: ['branch-a', 'branch-b'], outlet_route: 'trunk', fitting: 'wye',
    fitting_overlap_m: 0.06, reason: 'R25 test wye, fitting extent remains a field assumption',
  };
  const routes = [
    { ...gravity('branch-a', { x: 0, z: 1, y: 2 }, { x: 1, z: 1, y: 1.99 }), to: 'merge' },
    { ...gravity('branch-b', { x: 1, z: 0, y: 2 }, { x: 1, z: 1, y: 1.99 }), to: 'merge' },
    {
      id: 'trunk', layer: 'condensate', status: 'inferred', source_status: 'plan_supported',
      construction_status: 'pending', method: 'gravity_condensate_candidate', diameter: 0.032,
      insulation_thickness: 0.006, insulation_status: 'assumed', from_height: 1.99, to_height: 0.1,
      flow_direction: 'down', slope: 0.01, from: 'merge', to: { x: 1.1, z: 1, y: 0.099 },
    },
  ];
  const candidate = config(routes, [node]);
  validateMepCoordination(candidate, emptySources);
  const result = lintMepCoordination(candidate, emptySources);
  assert.equal([...result.errors, ...result.warnings].filter((issue) => issue.code === 'route_overlap').length, 0);
  assert.ok(result.warnings.some((issue) => issue.code === 'route_overlap_declared_trunk' && issue.message.includes('merge')));
});

test('a declared wye cannot hide a long parallel overlap outside its fitting envelope', () => {
  const node: MepJunction = {
    id: 'merge', layer: 'condensate', kind: 'merge', position: { x: 2, z: 0, y: 1.98 },
    inlet_routes: ['branch-a', 'branch-b'], outlet_route: 'trunk', fitting: 'wye',
    fitting_overlap_m: 0.06, reason: 'local fitting assumption only',
  };
  const routes = [
    { ...gravity('branch-a', { x: 0, z: 0, y: 2 }, { x: 2, z: 0, y: 1.98 }), to: 'merge' },
    { ...gravity('branch-b', { x: 0, z: 0, y: 2 }, { x: 2, z: 0, y: 1.98 }), to: 'merge' },
    {
      id: 'trunk', layer: 'condensate', status: 'inferred', source_status: 'plan_supported',
      construction_status: 'pending', method: 'gravity_condensate_candidate', diameter: 0.032,
      from_height: 1.98, to_height: 0.1, flow_direction: 'down', slope: 0.01,
      from: 'merge', to: { x: 2.1, z: 0, y: 0.099 },
    },
  ];
  const result = lintMepCoordination(config(routes, [node]), emptySources);
  assert.ok([...result.errors, ...result.warnings].some((issue) => issue.code === 'route_overlap' && issue.relatedRouteId === 'branch-b'));
});

test('gravity slope checks each segment, with only the stated 1mm geometry tolerance', () => {
  const undersloped = lintMepCoordination(config([gravity('under', { x: 0, z: 0, y: 1 }, { x: 1, z: 0, y: 0.9933 })]), emptySources);
  assert.ok(undersloped.errors.some((issue) => issue.code === 'gravity_slope_below_design_target' && issue.routeId === 'under'));

  const insideGeometryTolerance = lintMepCoordination(config([gravity('rounding', { x: 0, z: 0, y: 1 }, { x: 1, z: 0, y: 0.9905 })]), emptySources);
  assert.equal(insideGeometryTolerance.errors.some((issue) => issue.code === 'gravity_slope_below_design_target'), false);

  const rising = lintMepCoordination(config([gravity('rising', { x: 0, z: 0, y: 1 }, { x: 1, z: 0, y: 1.01 })]), emptySources);
  assert.ok(rising.errors.some((issue) => issue.code === 'gravity_slope_below_design_target' && issue.routeId === 'rising'));
});

test('insulation changes both collision and ceiling-finish envelopes', () => {
  const base = gravity('pipe-a', { x: 0, z: 0, y: 2.51 }, { x: 1, z: 0, y: 2.51 });
  const separated = gravity('pipe-b', { x: 0, z: 0.03, y: 2.51 }, { x: 1, z: 0.03, y: 2.51 });
  const withoutInsulation = lintMepCoordination(config([base, separated]), emptySources);
  assert.equal([...withoutInsulation.errors, ...withoutInsulation.warnings].some((issue) => issue.code === 'route_overlap'), false);

  const assumedInsulation = { ...base, insulation_thickness: 0.006, insulation_status: 'assumed' };
  const withInsulation = lintMepCoordination(config([assumedInsulation, separated]), emptySources);
  assert.ok([...withInsulation.errors, ...withInsulation.warnings].some((issue) => issue.code === 'route_overlap'));
  assert.ok(withInsulation.warnings.some((issue) => issue.code === 'route_insulation_unverified' && issue.routeId === 'pipe-a'));

  const ceiling = [{ id: 'drop-test', room: 'test', type: 'drop', thickness: 0.3, area: [0, 0, 2, 2] }] as ProjectRenderFacts['ceiling'];
  const onePipe = (route: Record<string, unknown>, surface: ProjectRenderFacts['ceiling']) =>
    lintMepCoordination(config([route]), emptySources, { ceiling: surface });
  const protruding = onePipe(assumedInsulation, ceiling);
  assert.ok(protruding.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified' && issue.message.includes('9mm')));
  const loweredFinish = onePipe(assumedInsulation, [{ ...ceiling[0], thickness: 0.32 }]);
  assert.equal(loweredFinish.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified'), false);
  const raisedPipe = onePipe({ ...assumedInsulation, from_height: 2.54, to_height: 2.54, from: { x: 0, z: 0, y: 2.54 }, to: { x: 1, z: 0, y: 2.54 } }, ceiling);
  assert.equal(raisedPipe.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified'), false);
});

test('2026-12-09 六台内机冷凝水全部改排北面设备平台（客卫候选点/汇流锚点/DN32 主管退役）', () => {
  const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ProjectRenderFacts['electrical'];
  const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as ProjectRenderFacts['plumbing'];
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
  const project = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
  const { mountHosts } = buildPlacementIndexes({ geometry: { walls: layout.walls },
    furnishings: (parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml }).furnishings ?? {},
  });
  const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac }, pointWallIndexFromElements(layout.walls), mountHosts);
  validateMepCoordination(project, sources);
  const branchIds = ['condensate-living', 'condensate-master', 'condensate-dining', 'condensate-parent', 'condensate-child', 'condensate-study'];
  const resolved = resolveMepRoutes(project, sources).routes;
  // 客卫固定候选点、Y 型汇流锚点、DN32 主管全部删；终点统一北平台排放点
  assert.equal(project.junctions.length, 0);
  assert.equal(project.routes.some((r) => r.id === 'condensate-living-dining-trunk'), false);
  const discharge = sources.hvacTerminals.find((a) => a.id === 'condensate_platform_discharge')!;
  assert.ok(discharge.position, '北平台排放点须声明坐标');
  assert.equal(discharge.status, 'pending', '平台排水口位置未经厂家确认，不得标 measured/confirmed');
  for (const id of branchIds) {
    const entry = resolved.find((item) => item.route.id === id)!;
    assert.equal(entry.unresolved.length, 0, `${id} must resolve`);
    const route = entry.route;
    assert.equal(route.to, 'condensate_platform_discharge', `${id} 终点须为北平台排放点`);
    assert.equal(route.from_height, 2.70);
    assert.equal(route.slope, 0.01);
    assert.equal(route.route_kind, 'candidate');
    assert.ok(route.method?.includes('pump'), '六台带泵口径保留，只改去向');
    const points = entry.points;
    assert.equal(points[0].y, 2.70, `${id} starts at the pump-lift top`);
    const terminal = points[points.length - 1];
    assert.ok(Math.abs(terminal.x - discharge.position!.x) <= 1e-9 && Math.abs(terminal.z - discharge.position!.z) <= 1e-9,
      `${id} 终点平面须为平台排放点 (${discharge.position!.x},${discharge.position!.z})`);
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1], b = points[index];
      const horizontal = Math.hypot(b.x - a.x, b.z - a.z);
      if (horizontal < 1e-6) continue;
      const fall = a.y! - b.y!;
      // 末段竖降后平台内短段不按 1% 坡；其余沿冷媒管段按 1% 下降
      if (Math.abs(b.y! - 0.1) > 1e-9) {
        assert.ok(fall >= 0, `${id} segment ${index} rises`);
        assert.ok(Math.abs(fall - 0.01 * horizontal) <= 0.001, `${id} segment ${index} is not a 1% slope`);
      }
      assert.ok(Math.abs(b.x - a.x) < 1e-9 || Math.abs(b.z - a.z) < 1e-9, `${id} segment ${index} is not orthogonal in plan`);
    }
  }
  // 示意层锚点/终端的客卫候选全部删除
  assert.equal(hvac.plans[0].diagram.anchors.some((a: any) => /(condensate_living_dining_merge|condensate_(master|study|parent|child|living)_candidate)$/.test(a.id)), false);
  assert.equal(hvac.plans[0].diagram.terminals.some((t: any) => /(condensate_(master|study|parent|child|living)_candidate)$/.test(t.id)), false);
  assert.equal(hvac.plans[0].diagram.routes.some((r: any) => r.id === 'condensate-living-dining-shared-trunk' || r.id === 'condensate-master_candidate_route'), false);
  // 六台内机均挂冷凝水 blocker（厂家安装图触发）
  for (const ac of ['ac_living', 'ac_dining', 'ac_master', 'ac_study', 'ac_parent', 'ac_child']) {
    const unit = (ceiling as any[]).find((c: any) => c.id === ac)!;
    assert.equal(unit.blocker?.kind, 'pending_vendor_drawing', `${ac} 须挂厂家安装图 blocker`);
    assert.ok(unit.blocker.rationale.includes('存水弯') && unit.blocker.rationale.includes('保温'), `${ac} blocker 须写存水弯/防倒灌与出墙段保温`);
  }
});

