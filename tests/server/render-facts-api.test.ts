import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import { endpointSourcesFromFacts, MepCoordinationSchema, parseMepCoordination } from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination, type MepLintLayoutContext } from '../../shared/mep-hvac-lint.js';
import type { VertexLayoutYaml } from '../../shared/types.js';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { DesignState } from '../../server/design-state.js';
import { RuleEngine } from '../../server/rule-engine.js';
import { BudgetCalculator } from '../../server/budget-calculator.js';
import { ArchivedSchemesStore } from '../../server/archived-schemes.js';
import { ConfigRegistry } from '../../server/config-loader.js';
import { createApiRouter } from '../../server/routes.js';
import type { ProjectRenderFacts, ProjectRenderFactsProjection } from '../../shared/types.js';

const facts: ProjectRenderFacts = {
  electrical: [{ id: 'socket_1', room: 'living', type: 'socket', x: 1, z: 2 }],
  plumbing: [{ id: 'faucet_1', room: 'kitchen', type: 'faucet', x: 3, z: 4 }],
  ceiling: [{ id: 'ceiling_1', room: 'living', type: 'drop' }],
  hvac: { plans: [] },
};

const projection: ProjectRenderFactsProjection = {
  version: '2.0',
  lightingFixtures: [{ id: 'light_1', room: 'living', type: 'dome', position: { x: 1, y: 2.55, z: 2 }, temperatureK: 3000, enabled: true }],
  plumbing: facts.plumbing,
  ceiling: facts.ceiling,
  hvac: { status: 'unimplemented', planId: null },
  materials: { floor: { default: 'floor_1', roomOverrides: {} } },
  presentation: { curtains: { source: { default: 'open', roomOverrides: {}, updatedAt: '2026-08-25T00:00:00.000Z' }, effectiveByRoom: {}, curtains: [], snapshotSha256: '0'.repeat(64) } },
};

function createApp(
  getProjectRenderFacts?: () => ProjectRenderFacts | undefined,
  getProjectRenderFactsProjection?: () => ProjectRenderFactsProjection | undefined,
  getMepLintContext?: () => MepLintLayoutContext,
): express.Express {
  const catalog = ProjectCatalog.load('.');
  const state = new DesignState(catalog, './tmp/test-data-render-facts-api');
  const engine = new RuleEngine({ version: '1.0', risks: [], constraints: [] });
  const app = express();
  app.use('/api', createApiRouter({
    catalog,
    state,
    getRuleEngine: () => engine,
    getBudgetCalculator: () => new BudgetCalculator(catalog, engine.getConfig()),
    archiveStore: new ArchivedSchemesStore('./tmp/test-data-render-facts-api'),
    getConfigRegistry: () => new ConfigRegistry(),
    getOverlay: () => undefined,
    getProjectRenderFacts,
    getProjectRenderFactsProjection,
    getMepLintContext,
  }));
  return app;
}

describe('render facts API', () => {
  it('returns the aggregate facts and annotation slices from the injected snapshot', async () => {
    const app = createApp(() => facts);

    const all = await request(app).get('/api/render-facts').expect(200);
    assert.deepEqual(all.body, facts);
    assert.deepEqual((await request(app).get('/api/annotations/electrical').expect(200)).body, facts.electrical);
    assert.deepEqual((await request(app).get('/api/annotations/plumbing').expect(200)).body, facts.plumbing);
    assert.deepEqual((await request(app).get('/api/annotations/ceiling').expect(200)).body, facts.ceiling);
  });

  it('returns the render projection independently of construction facts', async () => {
    const app = createApp(() => facts, () => projection);
    assert.deepEqual((await request(app).get('/api/render-facts/projection').expect(200)).body, projection);
    assert.equal((await request(app).get('/api/render-facts/projection').expect(200)).body.lightingFixtures[0].position.y, 2.55);
  });

  it('injects layout and facts context into MEP lint consistently with shared CLI inputs', async () => {
    const mepConfig = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
    const testFacts: ProjectRenderFacts = {
      electrical: parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ProjectRenderFacts['electrical'],
      plumbing: parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as ProjectRenderFacts['plumbing'],
      ceiling: parseYaml(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')) as ProjectRenderFacts['ceiling'],
      hvac: parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'],
    };
    const layout = resolveLayout(parseYaml(`version: '2.0'\nvertices:\n  - { id: a, x: 10, z: 0 }\n  - { id: b, x: 10, z: 10 }\nrooms: []\nwalls:\n  - { id: wall_test, from: a, to: b, kind: entity, thickness: 0.12, line_datum: centerline }` ) as VertexLayoutYaml);
    // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：suppressedWallIds 由墙条目的
    // suppressed 属性经 shared/suppression.ts 得出（原 overlay.suppress 顶层清单已删）；
    // 本 fixture 无 suppress 墙，故为空数组。
    const context: MepLintLayoutContext = { layout, ceiling: testFacts.ceiling, suppressedWallIds: suppressedWallIds(layout.walls), referenceConstraints: testFacts.hvac.plans[0].diagram.reference_constraints };
    // 端点解析的宿主索引（issue #98 S1/S3）：与服务端 /api/mep-coordination 路由同一构造
    // （server/routes.ts：catalog.getWalls() + getFurnishings()）。S3 起沿墙点位不再声明
    // 绝对 x/z，两边都必须带索引，否则直调与 API 的解析输入不同、计数对不上。
    const catalog = ProjectCatalog.load('.');
    // 二阶段 S1 起家具宿主索引须走 buildPlacementIndexes 统一解算：anchor 家具无手写 x/z，
    // 直读 x/z 的 pointMountHostIndex 会把它静默排除，锚定点位随即断引用。
    const { mountHosts: directMountHosts } = buildPlacementIndexes({ geometry: { walls: catalog.getWalls() },
      furnishings: catalog.getFurnishings(),
    });
    const directSources = endpointSourcesFromFacts(
      testFacts,
      pointWallIndexFromElements(catalog.getWalls()),
      directMountHosts,
    );
    const direct = lintMepCoordination(mepConfig, directSources, context);
    const app = createApp(() => testFacts, undefined, () => context);
    const response = await request(app).get('/api/mep-coordination').expect(200);
    assert.deepEqual(response.body.lint.counts, direct.counts);
    assert.ok(response.body.lint.errors.some((item: { code: string }) => item.code === 'penetration_missing')); // penetration_missing 属 must_fix 桶，DEC-2026-10-17-R19 起进 errors[]（API 与直调一致性由上下 deepEqual/length 断言守）
    assert.ok(response.body.lint.warnings.some((item: { code: string }) => item.code === 'reference_constraint_uncertain'));
    assert.equal(response.body.lint.errors.length, direct.errors.length);
    assert.equal(response.body.lint.warnings.length, direct.warnings.length);
  });

  it('serves the ceiling takeoff from the same declared zones', async () => {
    const app = createApp(() => facts);
    const response = await request(app).get('/api/ceiling/takeoff').expect(200);
    // 注入的 facts 里只有一个没有 area/thickness 的占位分区 → 计入 excludedIds，不产出几何口径
    assert.deepEqual(response.body.excludedIds, ['ceiling_1']);
    assert.equal(response.body.zones.length, 0);
    assert.equal(response.body.totalNetAreaM2, 0);
    assert.deepEqual(response.body.overlaps, []);
  });

  it('returns 503 until the aggregate loader has a valid snapshot', async () => {
    const app = createApp(() => undefined);
    const response = await request(app).get('/api/render-facts').expect(503);
    assert.equal(response.body.error, 'render facts are not ready');
    const projectionResponse = await request(app).get('/api/render-facts/projection').expect(503);
    assert.equal(projectionResponse.body.error, 'render facts projection is not ready');
  });

  it('returns 503 for MEP coordination until render facts are ready', async () => {
    const app = createApp(() => undefined);
    const response = await request(app).get('/api/mep-coordination').expect(503);
    assert.deepEqual(response.body, { error: 'render facts are not ready' });
  });

  it('keeps annotation endpoints as array responses without a facts getter', async () => {
    const app = createApp();
    const response = await request(app).get('/api/annotations/electrical').expect(200);
    assert.equal(Array.isArray(response.body), true);
  });

  it('returns electrical topology with lint independently of MEP route data', async () => {
    const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
    const context: MepLintLayoutContext = { layout, ceiling: facts.ceiling, suppressedWallIds: suppressedWallIds(layout.walls) };
    const app = createApp(() => facts, undefined, () => context);
    const response = await request(app).get('/api/electrical-topology').expect(200);
    assert.equal(response.body.circuits.length, 22); // DEC-2026-10-04-R2：+hvac_power_outdoor_a2 外机专用回路；DEC-2026-10-05-R3：浴霸拆每卫一路（20→21）；DEC-2026-10-13-R5：删电视墙灯带整条回路（21→20）
    assert.equal(response.body.controls.length, 10); // 2026-12-05 厨房无主灯：control_kitchen_light 拆成任务层 control_kitchen_task + 环境层 control_kitchen_ambient（同一个双开开关点 switch_kitchen），9→10；DEC-2026-10-12-R2 删 control_mbath_light / control_gbath_light 后 11→9
    assert.equal(response.body.panels[0].id, 'panel_strong');
    assert.equal(response.body.panels[0].source_point_id, 'panel_strong_entry_left');
    assert.equal(response.body.lint.counts.errors, 194); // 2026-12-05 厨房无主灯首次落地：fixture（1 点位）下 topology 引用不存在点位的 unknown_point 类错误 180→197——回路成员净 +5（lighting_bedrooms_bath 以 7 盏筒灯替 1 盏平板灯 +6、ordinary_power_kitchen 删 sock_kitchen_east_counter −1）各出 unknown_point 与 circuit_member_dangling_or_superseded 两条 +10；控制组目标 1→7（control_kitchen_task 4 盏 + control_kitchen_ambient 3 盏）+6；控制组 1→2、各引一次开关点 +1。同日业主复裁删飘窗底第 4 盏：回路成员 −1（unknown_point + dangling 两条）与控制目标 −1（unknown_point 一条），197→194。2026-11-28 地插方案落地：ordinary_power_living 成员 −3（两臂地插+餐桌地插）+1（中心地插），净 −2；fixture 下每成员 unknown_point 与 circuit_member_dangling_or_superseded 各 −1，180→176；DEC-2026-10-27-R01 删 switch_parent_bed，控制不再引用它，fixture 下 unknown_point −1； // fixture 只有 1 点位，errors 主要是 topology 引用不存在点位的 unknown_point；R12 删除客卫 3 灯、R15 删除 NP-4b 后 110→106；R1 删两盏壁灯（-2）+ R2 删两卫平板灯与两个墙控开关（-4）后 106→98；DEC-2026-10-13-R5 删电视墙灯带后 98→97；DEC-2026-10-17-R20 electrical-lint 新增 circuit_member_dangling_or_superseded（shared/electrical-lint.ts (f)）：真实 topology 的回路成员在 1 点位 fixture 下逐成员显形，97→183；2026-11-27 撤客卫电热毛巾架，dedicated_bath_heater_gbath 删 sock_gbath_towel 成员：fixture 下该成员的 unknown_point 与 circuit_member_dangling_or_superseded 各 −1，183→180（DEC-2026-10-27-R01 的 −1 令 183→182 在先）
    assert.equal(response.body.lint.counts.warnings, 27); // 2026-12-03 电器柜预留电位列入 topology.pending_parameters，fixture 下新增 1 条 pending_parameter warning（25→26）
    assert.equal(response.body.lint.counts.coveredPoints, 77); // 2026-12-05 厨房无主灯首次落地：删 sock_kitchen_east_counter 与 light_kitchen_panel −2、厨房新增 7 盏筒灯入 lighting_bedrooms_bath +7，73→78；同日业主复裁删飘窗底第 4 盏，78→77；2026-11-28 地插方案落地：sock_living_sofa_l/r 与 sock_living_table 删、sock_living_center 加入（73→71）；R12 删除客卫 3 灯、R15 删除 NP-4b 后覆盖点数 79→75；R1 删两盏壁灯后 75→73；R2 删两卫平板灯后 73→71；DEC-2026-10-13-R5 删电视墙灯带后 71→70（switch 点不计 covered）；DEC-2026-10-17-R20 −2 删除点 +6 新点入回路（fridge 换绑、sock_waterbar、sock_weakbox、sock_kitchen_east_counter、light_balcony_dome、night_living_mid）70→74；2026-11-27 撤客卫电热毛巾架，dedicated_bath_heater_gbath 删 sock_gbath_towel 成员，coveredPoints 74→73
    assert.equal(response.body.circuits.filter((circuit: { purpose: string }) => circuit.purpose === 'ordinary_power').length, 8); // DEC-2026-10-03-R1：卧室缩为 master/parent_child/study 三路
    assert.equal(response.body.lint.warnings.some((item: { code: string }) => item.code === 'control_target_missing'), false);
    assert.equal(response.body.lint.warnings.some((item: { code: string }) => item.code === 'electrical_parameters_pending'), false);
  });
});
