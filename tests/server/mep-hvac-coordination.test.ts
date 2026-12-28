import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  MepCoordinationSchema,
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepEndpoint,
  resolveMepRoutes,
  validateMepCoordination,
  type MepEndpointSources,
} from '../../shared/mep-hvac-coordination-schema.js';
import type { ElectricalPoint, FurnishingsYaml, PlumbingPoint, ProjectRenderFacts, VertexLayoutYaml } from '../../shared/types.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { pointWallIndexFromElements, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';

const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ElectricalPoint[];
const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as PlumbingPoint[];
const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const sources: MepEndpointSources = { electrical, plumbing, ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] };

/** 真实宿主墙/家具索引（与 scripts/verify/mep/verify-mep-lint.ts 同一构造）。 */
// 二阶段 S1 起家具宿主索引须走 buildPlacementIndexes 统一解算：anchor 家具无手写 x/z，
// 直读 x/z 的 pointMountHostIndex 会把它静默排除，锚定点位随即断引用。
const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const realPointWalls = pointWallIndexFromElements(realLayout.walls);
const { mountHosts: realMountHosts } = buildPlacementIndexes({ geometry: { walls: realLayout.walls },
  furnishings: (parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml }).furnishings ?? {},
});

function sourceIds(): MepEndpointSources {
  return {
    ...sources,
    // 宿主墙/家具索引（issue #98 S3）：沿墙点位不再声明绝对 x/z，本夹具跑的是真实点位表，
    // 端点解析必须带索引（否则 validate 第一轮就抛 "endpoint is unresolved" 挡住后面全部断言）。
    pointWalls: realPointWalls,
    mountHosts: realMountHosts,
    // 注：'outdoor_a2' 不能出现在 hvacAnchors 里——shared/mep-hvac-coordination-schema.ts:137-144 的
    // registerSources 禁止同一 id 跨 kind 重复注册（hvac anchor vs VRF outdoor），否则 validateMepCoordination
    // 第一句就抛 "Duplicate MEP endpoint id outdoor_a2"，把本文件所有测试挡在断言之前。
    // 真实生产路径 endpointSourcesFromFacts（schema:214-226）从 plan.diagram.anchors 与 plan.outdoor 分建、
    // id 不重叠，所以生产不会撞车；此前夹具把 outdoor_a2 同时塞进两个 kind 是测试自身写错。
    // outdoor_a2 仍由下面的 outdoor 条目提供，sources.outdoor 一样能解析到东侧接管点 (6.917, -0.75)。
    hvacAnchors: [...['indoor_living', 'indoor_dining', 'indoor_master', 'indoor_study', 'indoor_parent', 'indoor_child', 'bend_corridor'].map((id) => ({ id, status: 'inferred' as const, system: 'refrigerant' as const, position: { x: 0, y: 0, z: 0 } })),
      // DEC-2026-10-19-R25 汇流拓扑新增的两个出水口候选锚点（与 hvac.yaml/facts 口径一致：pending / condensate）——bf29283 当时漏同步本夹具，validate 在此抛 unknown endpoint
      { id: 'condensate_living_outlet_candidate', status: 'pending' as const, system: 'condensate' as const, position: { x: 0, y: 0, z: 0 } },
      { id: 'condensate_dining_outlet_candidate', status: 'pending' as const, system: 'condensate' as const, position: { x: 0, y: 0, z: 0 } }],
    // issue #98 S2 改绑：return-air-living 等 5 条送/回风路线的 to 由 inline 坐标改为 terminal id，
    // 夹具须提供 supply_dining / return_dining / supply_living_bottom / supply_dining_bottom 的存在性
    // （否则 validateMepCoordination 以 "references unknown endpoint" 挡住——那是夹具缺口，不是配置错）。
    hvacTerminals: ['supply_living', 'return_living', 'supply_dining', 'return_dining', 'supply_living_bottom', 'supply_dining_bottom', 'supply_master_bottom', 'supply_study_bottom', 'supply_parent_bottom', 'supply_child_bottom', 'supply_master', 'return_master', 'supply_study', 'return_study', 'supply_parent', 'return_parent', 'supply_child', 'return_child', 'condensate_platform_discharge', 'net_unused'].map((id) => ({ id, status: 'pending', system: id.startsWith('supply') ? 'supply_air' as const : id.startsWith('return') ? 'return_air' as const : 'condensate' as const, position: { x: 0, y: 0, z: 0 } })),
    outdoor: [{ id: 'outdoor_a2', platform: 'north_platform', x: 6.6, z: -0.75, direction: 'south', width: 0.634, depth: 0.4, height: 0.404, bottom_y: 0.05, connection: { side: 'east' }, model: 'test' }],
  };
}

test('MEP proposal parses with evidence and pending construction metadata', () => {
  assert.ok(config.routes.length >= 20);
  assert.ok(config.routes.every((route) => route.source_status));
  assert.ok(config.routes.every((route) => route.construction_status === 'pending'));
  assert.ok(config.routes.some((route) => route.source_status === 'plan_supported' && route.layer === 'drainage'));
  // 2026-12-16 删除入户花园退役给排水两点后，最后两条 design_requirement 路线
  // （water-garden-requirement / drain-garden-requirement）随之删除，现行配置无此来源路线。
  assert.ok(!config.routes.some((route) => route.source_status === 'design_requirement'));
  validateMepCoordination(config, sourceIds());
});

test('MEP outdoor endpoint uses the declared east-side connection, not the unit center', () => {
  const endpointSources = sourceIds();
  assert.deepEqual(resolveMepEndpoint('outdoor_a2', endpointSources), { x: 6.917, z: -0.75 });
  const rotated = {
    ...endpointSources,
    outdoor: [{ ...endpointSources.outdoor[0], direction: 'east' }],
  };
  assert.deepEqual(resolveMepEndpoint('outdoor_a2', rotated), { x: 6.6, z: -1.067 });
});

test('legacy routes receive preliminary and pending defaults', () => {
  const legacy = MepCoordinationSchema.parse({
    version: '1', status: 'preliminary', layers: {
      strong_power: { label: '强电', color: '#f00', height: 2 },
      weak_power: { label: '弱电', color: '#f0f', height: 2 },
      water_supply: { label: '给水', color: '#0af', height: 0.2 },
      drainage: { label: '排水', color: '#0a0', height: 0.1 },
      refrigerant: { label: '冷媒', color: '#f70', height: 2.5 },
      condensate: { label: '冷凝水', color: '#0cc', height: 2.3 },
      supply_air: { label: '送风', color: '#fc0', height: 2.6 },
      return_air: { label: '回风', color: '#a60', height: 2.7 },
      kitchen_exhaust: { label: '排油烟', color: '#e11d48', height: 2.62 },
      gas: { label: '燃气', color: '#a60', height: 1.1 },
      flue: { label: '热水器排烟', color: '#a60', height: 1.68 },
    },
    routes: [{ id: 'legacy', layer: 'strong_power', status: 'inferred', from: { x: 0, z: 0 }, to: { x: 1, z: 1 } }],
  });
  assert.equal(legacy.routes[0].source_status, 'preliminary');
  assert.equal(legacy.routes[0].construction_status, 'pending');
});

test('MEP semantic validation rejects dangling, duplicate, invalid dimensions, and confirmed plumbing', () => {
  const dangling = structuredClone(config);
  dangling.routes[0].to = 'missing_endpoint';
  assert.throws(() => validateMepCoordination(dangling, sourceIds()), /unknown endpoint/);

  const duplicate = structuredClone(config);
  duplicate.routes[1].id = duplicate.routes[0].id;
  assert.throws(() => validateMepCoordination(duplicate, sourceIds()), /Duplicate MEP route id/);

  const invalidDimension = structuredClone(config);
  invalidDimension.routes[0].diameter = 0;
  assert.throws(() => validateMepCoordination(invalidDimension, sourceIds()), /must be positive/);

  const confirmedPlumbing = structuredClone(config);
  const plumbingRoute = confirmedPlumbing.routes.find((route) => route.layer === 'drainage')!;
  plumbingRoute.construction_status = 'confirmed';
  assert.throws(() => validateMepCoordination(confirmedPlumbing, sourceIds()), /must remain construction_status: pending/);
});

test('实体拆改孔登记清零（2026-12-16 零承重墙开孔）；合成孔仍受 blocker/引用路线/孔径校验', () => {
  assert.equal(config.alteration_penetrations.length, 0);
  const first = { id: 'probe_hole', route_id: 'water-v1-heater-to-mbath-hot', wall: 'w_kit_south', height: 0.18, hole_diameter: 0.04, service: 'water_hot' as const, label: '探针孔', status: 'pending' as const, source_status: 'proposed' as const, construction_status: 'pending' as const, serves_routes: [], seal: '套管封堵', repair: '修补', note: '探针', blocker: { kind: 'site_measurement' as const, owner: ['业主' as const], trigger: '交底前', reverses_if: '改道', rationale: '探针' } };
  assert.throws(() => MepCoordinationSchema.parse({
    ...config,
    alteration_penetrations: [{ ...first, blocker: undefined }],
  }), /blocker/);
  const unknownRoute = structuredClone(config);
  unknownRoute.alteration_penetrations = [{ ...first, route_id: 'missing_route' }];
  assert.throws(() => validateMepCoordination(unknownRoute, sourceIds()), /unknown route/);
  const tooSmall = structuredClone(config);
  tooSmall.alteration_penetrations = [{ ...first, hole_diameter: 0.01 }];
  assert.throws(() => validateMepCoordination(tooSmall, sourceIds()), /孔径小于管线直径/);
});

test('MEP route resolution reports direct coordinates, HVAC refs, and unresolved endpoints', () => {
  const testConfig = MepCoordinationSchema.parse({
    version: '1', status: 'preliminary', layers: Object.fromEntries(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'].map((layer) => [layer, { label: layer, color: '#fff', height: 2 }])), routes: [
      { id: 'direct', layer: 'refrigerant', status: 'inferred', from: { x: 1, z: 2 }, to: 'anchor_ref' },
      { id: 'bad', layer: 'refrigerant', status: 'inferred', from: 'anchor_missing_position', to: 'missing' },
    ],
  });
  const testSources = { ...sourceIds(), hvacAnchors: [
    { id: 'anchor_ref', status: 'inferred' as const, system: 'refrigerant' as const, ref: { source: 'outdoor' as const, id: 'outdoor_a2' } },
    { id: 'anchor_missing_position', status: 'inferred' as const, system: 'refrigerant' as const },
  ] };
  const report = resolveMepRoutes(testConfig, testSources);
  assert.equal(report.total, 2);
  assert.equal(report.resolved, 1);
  assert.equal(report.unresolved, 1);
  assert.deepEqual(report.routes[0].from, { x: 1, z: 2 });
  assert.deepEqual(report.routes[0].to, { x: 6.917, z: -0.75 });
  assert.deepEqual(report.routes[1].unresolved, ['from', 'to']);
  assert.throws(() => validateMepCoordination(testConfig, testSources), /endpoint is unresolved/);
});

test('design requirement plumbing routes cannot reference authoritative plumbing points', () => {
  const invalid = structuredClone(config);
  // 现行配置已无 design_requirement 路线（2026-12-16 花园两条删除后清零），
  // 合成一条：克隆给水路线改记 design_requirement 并引用权威给排水点位，规则仍须拦截。
  const route = invalid.routes.find((item) => item.layer === 'water_supply')!;
  route.source_status = 'design_requirement';
  route.from = 'faucet_kitchen_sink';
  assert.throws(() => validateMepCoordination(invalid, sourceIds()), /must not imply an authoritative plumbing endpoint/);
});

test('real render facts resolve all configured MEP routes through HVAC ceiling and electrical refs', () => {
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const facts = { electrical, plumbing, ceiling, hvac };
  // 宿主墙/家具索引（issue #98 S1/S3）：沿墙点位不再声明绝对 x/z，端点解析与生产同一构造。
  const factSources = endpointSourcesFromFacts(facts, realPointWalls, realMountHosts);
  const report = resolveMepRoutes(config, factSources);
  assert.equal(report.total, 179); // 2026-12-26 业主裁定入户花园给水改走垫层：新增 water-garden-cold-a/b 两条候选线，177→179；2026-12-26 删西筒灯支线 178→177；2026-12-19 v17收口177→178 // 2026-12-17 儿童房床头北侧补两条走线 174→176；2026-12-17 镜柜面光主卫补线 173→174；2026-12-16 侧长底短删 6 条底出风支管，177→171；上一态 178 = 2026-12-16 业主裁定「弱电不走吊顶」删 weak-ap-master，179→178；上一态 179 = 四间卧室书房下出风口支管 +4 后；2026-12-16 业主裁定删 weak-ap 与三条卧室弱电支线，179→175；2026-12-16 删除入户花园退役给排水两点及其 requirement 路线 water-garden-requirement / drain-garden-requirement，181→179；2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance，179→180；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain 走线 strong-power-child-curtain，178→179（上一态 178 = 2026-12-15 删东柜顶第 4 盏筒灯支线后）
  // 路线数随 config/mep-hvac-coordination.yaml 增长；改这个数之前先跑 `npm run verify:mep` 确认 resolved/unresolved 结构没变（resolved=total/unresolved=0 才算健康）
  assert.equal(report.resolved, 179); // 与 total 同步（2026-12-26 入户花园给水两条候选线 177→179；2026-12-17 儿童房床头北侧补两条走线 174→176；2026-12-17 镜柜面光 173→174；2026-12-16 侧长底短 177→171；上一态 2026-12-16 弱电不走吊顶删 weak-ap-master 后 178；2026-12-16 删四条弱电路线后 175；2026-12-16 删除花园两条 requirement 路线，181→179；2026-12-16 业主裁定新增 strong-light-dining-switch-entrance 后 180；2026-12-15 儿童房窗帘电位走线 strong-power-child-curtain 后 179；上一态 2026-12-15 删东柜顶第 4 盏筒灯支线后 178） // 与 total 同步（2026-12-14 室内点位与开关后 179） // 2026-12-14 新增垃圾处理器走地路线，172→173；2026-12-13 合入 landing：删路线 173→172 // 与 total 同步（2026-12-12 阳台盆退场 175→173）
  assert.equal(report.unresolved, 0);
  const expectedAirRoutes = ['supply-air-study', 'return-air-study', 'supply-air-parent', 'return-air-parent', 'supply-air-child', 'return-air-child'];
  const expectedCondensateRoutes = ['condensate-living', 'condensate-master', 'condensate-study', 'condensate-parent', 'condensate-child'];
  for (const id of [...expectedAirRoutes, ...expectedCondensateRoutes]) {
    const resolved = report.routes.find((item) => item.route.id === id)!;
    assert.equal(resolved.unresolved.length, 0);
    if (id.startsWith('condensate-')) assert.equal(resolved.metadata.pendingReview, true);
  }
  assert.equal(new Set(config.routes.filter((route) => route.layer === 'supply_air').map((route) => route.to)).size, 6); // 2026-12-16 侧长底短删下出风第二出口，12→6；DEC-2026-10-03-R6：+supply-air-dining；DEC-2026-10-05-R18：两台双出风内机第二出口下出风，+supply-air-living-bottom/+supply-air-dining-bottom，6→8
  assert.equal(new Set(config.routes.filter((route) => route.layer === 'return_air').map((route) => route.to)).size, 6); // DEC-2026-10-03-R6：+return-air-dining
  assert.equal(config.routes.filter((route) => route.layer === 'condensate').length, 6); // 2026-12-09 冷凝水改排北平台、删 DN32 作废主管 condensate-living-dining-trunk 后 7→6（六条支管终点统一 condensate_platform_discharge）
  validateMepCoordination(config, factSources);
});

test('degenerate candidate routes are never physical or confirmed', () => {
  const candidate = MepCoordinationSchema.parse({ ...config, routes: [{ ...config.routes[0], id: 'degenerate', from: { x: 1, z: 1 }, to: { x: 1, z: 1 }, status: 'inferred' }] });
  const report = resolveMepRoutes(candidate, sourceIds());
  assert.equal(report.routes[0].metadata.physicalRoute, false);
  const confirmed = structuredClone(candidate);
  confirmed.routes[0].status = 'confirmed';
  assert.throws(() => validateMepCoordination(confirmed, sourceIds()), /degenerate self-connection/);
});

test('condensate candidate resolution carries pending review metadata', () => {
  // 2026-12-03 边吊贴北墙：condensate-study 短带内无法满足重力 1%，随全屋口径改
  // pump_condensate_candidate（from_height 2.70）；pendingReview 仍由 construction_status:
  // pending 保证，重力专属 warning 不再出现（method 已不含 gravity）。
  const route = config.routes.find((item) => item.id === 'condensate-study')!;
  const report = resolveMepRoutes({ ...config, routes: [route] }, endpointSourcesFromFacts({ electrical, plumbing, ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')), hvac: parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'] }));
  assert.equal(report.routes[0].metadata.pendingReview, true);
  assert.equal(route.method, 'pump_condensate_candidate');
  assert.equal(report.routes[0].metadata.warning, undefined);
  assert.equal(route.status, 'pending');
});

// ── issue #98 第五阶段 S1：探针固化（设计文档 §4.5-S1 验收铁律 ②）─────────────────

test('探针 P1 固化：electrical ref 一律走单一解算，过期声明 x/z 不得胜出（E2 收口）', () => {
  // A §4.1 / E F-3 探针实证：给 sock_child_ac 加上过期 x/z=(5.0,4.3) 后，resolveMepEndpoint
  // 返回 (5,4.3)，而 shared/point-placement.ts 解算器与 HvacBuilder 都给 (5.6,4)——「先直读
  // 声明 x/z、失败才回落解算器」的短路是潜伏分叉。S1 起 electrical ref 一律委托点位分支。
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
  const powerChild = hvac.plans[0].diagram.anchors.find((anchor) => anchor.id === 'power_child')!;
  assert.deepEqual(powerChild.ref, { source: 'electrical', id: 'sock_child_ac' });
  const stale = electrical.map((point) => point.id === 'sock_child_ac' ? { ...point, x: 5.0, z: 4.3 } : point);
  const probeSources = endpointSourcesFromFacts(
    { electrical: stale, plumbing, ceiling: [], hvac },
    realPointWalls,
    realMountHosts,
  );
  const solved = resolvePointPlacementInWalls(stale.find((point) => point.id === 'sock_child_ac')!, realPointWalls, realMountHosts).placement!;
  assert.ok(solved, 'sock_child_ac 在真实宿主墙索引下必须解得出');
  const resolved = resolveMepEndpoint('power_child', probeSources)!;
  assert.ok(resolved, 'power_child anchor 必须解析成功');
  assert.ok(Math.abs(resolved.x - solved.x) < 1e-9 && Math.abs(resolved.z - solved.z) < 1e-9,
    `MEP 端点必须等于解算器解果 (${solved.x},${solved.z})，实际 (${resolved.x},${resolved.z})`);
  assert.ok(Math.abs(resolved.x - 5.0) > 1e-6 || Math.abs(resolved.z - 4.3) > 1e-6,
    '过期声明 x/z=(5.0,4.3) 不得胜出（探针 P1 的失效模式）');
});

test('junction↔anchor 门禁补 y：anchor 的 y 漂移与 x/z 一样必抛（探针 y+0.5 不抛已修复）', () => {
  // A §4.3 探针实证：resolveMepEndpoint 对带 position 的 anchor 原先丢 y，使
  // validateMepCoordination 的跨文件比较 y 差恒为 0——anchor y+0.5 不抛、x+0.5 才抛。
  // 2026-11-14 全带泵重画：真实汇流节点 condensate_living_dining_merge 已删除，门禁改由
  // 合成 junction 覆盖（机制测试，不依赖真实配置仍有 junction）。
  const layers = Object.fromEntries(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'].map((layer) => [layer, { label: layer, color: '#fff', height: 2 }]));
  const junction = {
    id: 'synthetic_merge', layer: 'condensate', kind: 'merge',
    position: { x: 1, z: 1, y: 1.99 }, inlet_routes: ['syn-branch-a', 'syn-branch-b'],
    outlet_route: 'syn-trunk', fitting: 'wye', fitting_overlap_m: 0.06,
    reason: 'synthetic junction for the junction↔anchor y-guard test',
  };
  const branch = (id: string, from: { x: number; z: number; y: number }) => ({
    id, layer: 'condensate', status: 'inferred', source_status: 'plan_supported',
    construction_status: 'pending', method: 'gravity_condensate_candidate',
    diameter: 0.025, from_height: from.y, to_height: 1.99, flow_direction: 'down', slope: 0.01,
    from, to: 'synthetic_merge',
  });
  const synthetic = MepCoordinationSchema.parse({
    version: '1', status: 'preliminary', layers,
    routes: [
      branch('syn-branch-a', { x: 0, z: 1, y: 2 }),
      branch('syn-branch-b', { x: 1, z: 0, y: 2 }),
      {
        id: 'syn-trunk', layer: 'condensate', status: 'inferred', source_status: 'plan_supported',
        construction_status: 'pending', method: 'gravity_condensate_candidate', diameter: 0.032,
        from_height: 1.99, to_height: 0.1, flow_direction: 'down', slope: 0.01,
        from: 'synthetic_merge', to: { x: 1.1, z: 1, y: 0.099 },
      },
    ],
    junctions: [junction],
  });
  const anchor = { id: 'synthetic_merge', status: 'pending' as const, system: 'condensate' as const, position: { x: 1, y: 1.99, z: 1 } };
  const baseSources = { ...sourceIds(), hvacAnchors: [...sourceIds().hvacAnchors, anchor] };
  validateMepCoordination(synthetic, baseSources);
  const driftedAnchor = { ...anchor, position: { ...anchor.position, y: anchor.position.y + 0.5 } };
  const driftedSources = { ...baseSources, hvacAnchors: [...sourceIds().hvacAnchors, driftedAnchor] };
  assert.throws(() => validateMepCoordination(synthetic, driftedSources),
    /position does not match its HVAC anchor/);
});

test('anchor 分支补 y 不改变路线几何：引用 hvac anchor 的路线必须显式声明高度', () => {
  // resolveMepEndpoint 现在对带 position 的 anchor 返回 y（junction↔anchor 门禁补 y）。路线
  // 的 y 取 `from_height ?? from.y`——若某条路线引用 hvac anchor 却不声明高度，y 会从「缺失」
  // 静默变成「anchor 声明值」，即几何变化。本断言把「零几何变化」钉成可证条件。
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
  const anchorIds = new Set(hvac.plans[0].diagram.anchors.map((anchor) => anchor.id));
  for (const route of config.routes) {
    for (const side of ['from', 'to'] as const) {
      const endpoint = route[side];
      if (typeof endpoint !== 'string' || !anchorIds.has(endpoint)) continue;
      const declared = side === 'from' ? route.from_height : route.to_height;
      assert.notEqual(declared, undefined,
        `route ${route.id} ${side} 引用 hvac anchor ${endpoint} 却未声明 ${side}_height：anchor 补 y 后路线几何会变`);
    }
  }
});
