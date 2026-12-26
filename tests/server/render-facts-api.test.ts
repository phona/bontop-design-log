import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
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
      ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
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
    assert.equal(response.body.circuits.length, 23); // 2026-12-14 业主裁定照明拆并 / 客房插座拆路后 22→23 // 2026-12-09 业主裁定删入户花园 ordinary_power_garden 回路，23→22；2026-12-04 厨房新增微蒸烤专用回路与导台地插回路，20→22；2026-12-05 走地整改落地：新增 S1 专线，22→23
    assert.equal(response.body.controls.length, 12); // 2026-12-14 合并客厅半去客厅化/玄关改造：分支的 control_entry_foyer_motion（sensor_entry_foyer → light_entry_foyer）并入，11→12 // 2026-12-14 业主裁定客厅主灯/筒灯同面板拆两键：control_living_entrance_corridor 拆为 control_living_dome / control_living_downlights，10→11 // 2026-12-10 主卧灯带退场 control_master_bay_ambient 删除，11→10；此前 2026-12-09 业主裁定删入户花园 control_garden_light 控制组，12→11；2026-12-05 飘窗补光新增 4 个控制组并替换厨房单灯控制，9→12
    assert.equal(response.body.panels[0].id, 'panel_strong');
    assert.equal(response.body.panels[0].source_point_id, 'panel_strong_entry_left');
    assert.equal(response.body.lint.counts.errors, 240); // 2026-12-26 删 light_living_west_down_3 及其成员/受控引用，夹具 unknown 类 -3，243→240；2026-12-19 v17 收口夹具实算 242→243；2026-12-17 儿童房床头北侧成员+开关+控制组各多 unknown 237→240；2026-12-16 走廊夜灯合并删西端点，236→234； // 2026-12-16 合并后：ordinary_power_parent_child 增成员 sock_child_east（夹具无此点，+unknown_point），两侧叠加后 234/235→236；2026-12-16 业主裁定：control_dining 新增 switch_dining_entry 成员（夹具仅 socket_1，多 1 条 unknown_point），233→234；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：sock_child_curtain 进 ordinary_power_parent_child 成员（夹具仅 socket_1，多 unknown_point 与 circuit_member_dangling_or_superseded 各 1 条），231→233 // 上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯 light_living_east_down_4（2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：本钉数的是 GET /api/electrical-topology 夹具 lint 的 error 总数，该灯在夹具（仅 socket_1 真实点位）中的 lighting_living_dining 成员 unknown_point、circuit_member_dangling_or_superseded 与 control_living_downlights 受控目标 unknown_point 共 3 条随点位与成员/目标引用删除，234→231 // 2026-12-14 室内点位与开关：ordinary_power_living 新增 sock_corridor_west_sensor_night、ordinary_power_master 新增 sock_master_bath_exit_west / sock_master_entry_north 三个成员（夹具仅 socket_1，各多 1 条 unknown_point），231→234 // 2026-12-14 合并客厅半去客厅化/玄关改造：夹具中新增 sock_living_tv_east / net_living_east / light_living_east_down_4 / sensor_entry_foyer 与 control_entry_foyer_motion 相关成员/marker 的 unknown_point 类 error +7，224→231 // 2026-12-14 新增垃圾处理器点位 sock_kitchen_disposer 进 ordinary_power_kitchen（业主裁定装垃圾处理器）：夹具仅 socket_1，该新成员在夹具中同时计入 unknown_point 与 circuit_member_dangling_or_superseded 各 1 条，fixture 实测 222→224 // 2026-12-14 两组新控制各引用同一对开关（夹具仅 socket_1，无真实点位），各多 1 条 unknown_point，fixture 实测 220→222 // 2026-12-13 合入 landing：删插座/路线后 fixture 实测 220 // 2026-12-11 sock_master_projector（普通插座 fixture，未知点）退役，fixture 实测 221→219 // 2026-12-10 床边对称性核查：客房北床头 switch_guest_bed_n 进入 control_study_light 的 switch_point_ids，本夹具（仅 socket_1，无真实点位）多 1 条 unknown_point；同日批 A：删中心地插 sock_living_center 及其支线，fixture 实测 219→217 // 2026-12-10 两条灯带点位退场、control_master_bay_ambient 组删除，fixture 实测 226→219 // 2026-12-09 业主裁定「玄关筒灯并入进门处客厅开关」：light_entry_foyer 加入 control_living_entrance_corridor 的 target_point_ids（该组 2026-12-14 拆为 control_living_dome / control_living_downlights），本夹具（仅 socket_1，无真实点位）多 1 条 unknown_point，fixture 实测 225→226（GET /api/electrical-topology 现算：byCode.unknown_point 130，其中含该新增目标 1 条） // 2026-12-09 入户花园用电点位全删（fixture 实测 229→225）；此前点位改动 fixture 实测 231→229 // 2026-12-07 全屋筒灯评审后 fixture 实测 225→231
    assert.equal(response.body.lint.counts.warnings, 37); // 2026-12-19 v17 收口夹具实算 36→37；2026-12-15 窗帘双轨：config/electrical-topology.yaml 的 pending_parameters 新增「双轨进深 D 待窗帘商书面确认」1 条（每条计 1 条 warning），30→31 // 2026-12-15 热水器迁位：config/electrical-topology.yaml 的 pending_parameters 新增安全间距、燃气管延长与排烟 2 条（每条计 1 条 warning），28→30；2026-12-14 室内点位与开关：config/electrical-topology.yaml 的 pending_parameters 新增 CTRL-09 智能多控实查 1 条（每条计 1 条 warning），27→28；2026-12-15 ARCH-04 给 config/electrical-topology.yaml 的 pending_parameters 新增 1 条，26→27 // 2026-12-14 pending_parameters 分档（交底前必须闭合 / 施工中后置，见 schedule/phase-1/checklist.md 的 SCH-040-09）时删 #7（已作废的电视墙灯带条目）、#16（「本批新增点位走线未画」，各点位已均有路线、实测已闭环），每条 pending_parameter 计 1 条 warning，fixture 实测 28→26 // 2026-12-04 厨房 pending_parameters 更新后 fixture 实测 27；2026-12-05 走地整改（12-06 落地）后 fixture 实测 28（S1 专线参数待核 +1）
    assert.equal(response.body.lint.counts.coveredPoints, 91); // 2026-12-26 删西筒灯成员引用覆盖点 -1，92→91；2026-12-17 儿童房床头北侧插座进回路 90→91；2026-12-16 业主裁定新增 sock_child_east 进 ordinary_power_parent_child，覆盖点按 derivePointCircuits 成员集合计 89→90 // 上一态 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：sock_child_curtain 进 ordinary_power_parent_child，覆盖点按 derivePointCircuits 成员集合计 88→89 // 上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯 light_living_east_down_4（2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：本钉数的是 derivePointCircuits 派生的覆盖点位集合大小，该灯随 lighting_living_dining 成员引用删除 −1，89→88 // 2026-12-14 室内点位与开关：ordinary_power_living 新增 sock_corridor_west_sensor_night、ordinary_power_master 新增 sock_master_bath_exit_west / sock_master_entry_north（+3），lighting_bedrooms 删除 light_child_desk_soffit（−1），净 +2，87→89 // 2026-12-14 合并客厅半去客厅化/玄关改造：sock_living_tv_east 进普通电源回路、light_living_east_down_4 进照明回路各 +1 覆盖点（net_living_east 为 network 类型不进强电回路，与 net_gateway 同口径不计），85→87 // 2026-12-14 新增垃圾处理器点位 sock_kitchen_disposer 进 ordinary_power_kitchen（业主裁定装垃圾处理器），覆盖点按 derivePointCircuits 成员集合计 84→85 // 2026-12-13 合入 landing：删梳妆台专用插座后覆盖点 85→84 // 2026-12-11 sock_master_projector（ordinary_power_master 成员点）退役，fixture 覆盖点 85→84；2026-12-13 合并 landing 梳妆插座/床头双联重排后覆盖点 84→85 // 2026-12-10 床边对称性核查：客房北床头 switch_guest_bed_n 进入 control_study_light 的 switch_point_ids，fixture 覆盖点 84→85（合并树实算） // 2026-12-10 批 A：删中心地插 sock_living_center（ordinary_power_living 成员点），fixture 覆盖点 85→84 // 2026-12-10 两条灯带点位退场，fixture 覆盖点 87→85 // 2026-12-09 业主裁定删入户花园 sock_garden 成员点，覆盖点 88→87；此前删 3 增 2，覆盖点 89→88 // 2026-12-07 全屋筒灯评审：新增 10、删除 8，87→89
    assert.equal(response.body.circuits.filter((circuit: { purpose: string }) => circuit.purpose === 'ordinary_power').length, 8); // 2026-12-14 业主裁定三间房普通插座拆两路、新建 ordinary_power_guest，7→8 // 2026-12-09 业主裁定删 ordinary_power_garden，8→7；2026-12-04 新增 ordinary_power_island
    assert.equal(response.body.lint.warnings.some((item: { code: string }) => item.code === 'control_target_missing'), false);
    assert.equal(response.body.lint.warnings.some((item: { code: string }) => item.code === 'electrical_parameters_pending'), false);
  });
});
