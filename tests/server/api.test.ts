import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import express from 'express';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { DesignState } from '../../server/design-state.js';
import { RuleEngine } from '../../server/rule-engine.js';
import { BudgetCalculator } from '../../server/budget-calculator.js';
import { ArchivedSchemesStore } from '../../server/archived-schemes.js';
import { createApiRouter } from '../../server/routes.js';
import { ConfigRegistry, loadCeilingConfig, loadElectricalConfig, loadMepCoordinationConfig, loadPlumbingConfig } from '../../server/config-loader.js';
import { parseOverlay } from '../../server/overlay-merge.js';
import { PresentationStateStore } from '../../server/presentation-state.js';
import { deriveMepPenetrationAt } from '../../shared/condensate-chain.js';
import { endpointSourcesFromFacts } from '../../shared/mep-hvac-coordination-schema.js';
import { parseProjectHvacFacts } from '../../shared/project-render-facts-schema.js';

const TEST_DATA_DIR = './tmp/test-data-api';

/**
 * 冷凝锚点期望值：与服务端同一派生（server/routes.ts defaultCondensateMasterPenetration）
 * ——取 condensate-master 路由首条 penetration 声明墙，由路线几何派生交点。
 * 不钉 (4.2,4.6) 字面：墙变、线变，锚点跟随。
 */
function expectedCondensatePenetration(): { x: number; z: number } | undefined {
  const route = loadMepCoordinationConfig().routes.find((item) => item.id === 'condensate-master');
  const wall = (route as unknown as { penetration?: Array<{ wall?: unknown }> } | undefined)?.penetration?.[0]?.wall;
  if (!route || typeof wall !== 'string') return undefined;
  return deriveMepPenetrationAt(route, wall, {
    sources: endpointSourcesFromFacts({
      electrical: loadElectricalConfig(),
      plumbing: loadPlumbingConfig(),
      ceiling: loadCeilingConfig(),
      hvac: parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8')),
    }),
    walls: ProjectCatalog.load('.').getWalls(),
  }).point;
}

describe('REST API', () => {
  let app: express.Express;

  before(() => {
    rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DATA_DIR, { recursive: true });
    const catalog = ProjectCatalog.load('.');
    const state = DesignState.load(catalog, TEST_DATA_DIR);
    const engine = new RuleEngine({ version: '1.0', risks: [], constraints: [] });
    const calc = new BudgetCalculator(catalog, engine.getConfig());
    const archiveStore = new ArchivedSchemesStore(TEST_DATA_DIR);
    const overlay = parseOverlay(`
version: 1
elements:
  - { id: living, type: curtain, points: [{x: 0, z: 0}, {x: 2, z: 0}], room: living_dining, kind: sheer_blackout }
  - { id: bath, type: curtain, points: [{x: 0, z: 1}, {x: 2, z: 1}], room: master_bath, kind: blinds }
`);
    const presentationState = new PresentationStateStore(TEST_DATA_DIR, () => overlay);

    app = express();
    app.use(express.json());
    app.use(
      '/api',
      createApiRouter({
        catalog,
        state,
        getRuleEngine: () => engine,
        getBudgetCalculator: () => calc,
        archiveStore,
        presentationState,
        getConfigRegistry: () => new ConfigRegistry(),
        getOverlay: () => overlay,
      })
    );
  });

  after(() => {
  });

  it('GET /api/project returns rooms and platform separately', async () => {
    const res = await request(app).get('/api/project').expect(200);
    assert.ok(Array.isArray(res.body.topics));
    assert.ok(Array.isArray(res.body.house.rooms));
    assert.ok(res.body.house.rooms.some((r: { id: string }) => r.id === 'master_bedroom'));
    assert.ok(!res.body.house.rooms.some((r: { id: string }) => r.id === 'elevator'));
    // Platform is now the VRV equipment platform (VRV设备平台) for 701.
    if (res.body.house.platform) {
      assert.equal(res.body.house.platform?.id, 'west_platform');
      assert.equal(res.body.house.platform?.name, 'VRV设备平台');
    }
    assert.ok(Array.isArray(res.body.house.sceneElements));
    // 主卧冷凝水穿墙锚点（issue #98 PR-10）：页面在 /api/mep-coordination 之前只拿得到这一份——
    // 缺它场景建场会带诊断。锚点取路由首条 penetration 声明墙的派生点（与服务端同一派生，
    // 见本文件 expectedCondensatePenetration），不钉字面坐标。
    const expectedAnchor = expectedCondensatePenetration();
    assert.ok(expectedAnchor, '测试前置：锚点须能从真实 config 派生');
    assert.deepEqual(res.body.house.condensatePenetration, expectedAnchor);
  });

  it('GET /api/project phase=phase_1 filters deferred furnishings and curtains', async () => {
    const res = await request(app).get('/api/project?phase=phase_1_basic_occupancy').expect(200);
    assert.equal(res.body.phase, 'phase_1_basic_occupancy');
    // 2026-11-30：删真实 ceilingCny=210099 快照，保留 API 形状/有限金额规则；金额由 control.yaml + verify:schedule 放哨。
    assert.ok(Number.isFinite(res.body.phaseMeta.budget.ceilingCny), 'phase budget ceiling must be a finite number');
    assert.equal(res.body.phaseMeta.budget.authority, 'schedule/phase-1/control.yaml');
    assert.ok(res.body.house.furnishings.master_bedroom.some((i: { type: string }) => /bed/.test(i.type) /* 主卧床类型随选型，2026-12-19定版1.8m泊野 */));
    assert.ok(!res.body.house.furnishings.master_bedroom.some((i: { type: string }) => i.type === 'master_north_wall_wardrobe_950'));
    assert.ok(!res.body.house.furnishings.living_dining.some((i: { type: string }) => i.type === 'tv_65'));
    const phaseRobot = res.body.house.furnishings.kitchen.find((i: { type: string }) => i.type === 'robot_dock_gbath');
    assert.ok(phaseRobot, 'robot dock remains visible in the一期 scene payload');
    // 2026-11-30：删真实 sourceIndex=12 快照，保留「源下标必须为整数」规则。
    assert.ok(Number.isInteger(phaseRobot.sourceIndex), 'phase filtering must expose an integer source index');
    assert.deepEqual(
      res.body.house.furnishings.bedroom_nw.filter((i: { type: string }) => i.type === 'mattress_150'),
      [],
    );
    assert.ok(res.body.house.furnishings.bedroom_nw.some((i: { type: string }) => i.type === 'curtain_set'));
    assert.ok(res.body.house.furnishings.bedroom_nw.some((i: { type: string }) => i.type === 'ceiling_light'));
    assert.deepEqual(
      res.body.house.furnishings.bedroom_se.filter((i: { type: string }) => i.type === 'curtain_set'),
      [],
    );
    assert.deepEqual(
      res.body.house.furnishings.living_dining.filter((i: { type: string }) => i.type === 'curtain_set'),
      [],
    );
    assert.ok(res.body.house.sceneElements.some((i: { id: string }) => i.id === 'bath'));
    assert.ok(!res.body.house.sceneElements.some((i: { id: string }) => i.id === 'living'));
  });

  it('GET /api/project rejects unknown phase', async () => {
    const res = await request(app).get('/api/project?phase=phase_9').expect(400);
    assert.match(res.body.error, /unsupported phase/);
  });

  // 2026-11-04 issue #65：点位来源 select.all（PKG-040 的 plumbing {all: true}）要在前端
  // 展开成「该分类全部点位」，清单必须随 /api/project 下发——sceneElements 不含点位，
  // 浏览器没有第二条路拿到给排水全量。与 house.electrical 同源（config/plumbing.yaml）。
  it('GET /api/project exposes house.electrical and house.plumbing point inventories', async () => {
    const res = await request(app).get('/api/project').expect(200);
    assert.ok(Array.isArray(res.body.house.electrical), 'electrical 全量清单必须在 payload 里');
    assert.ok(Array.isArray(res.body.house.plumbing), 'plumbing 全量清单必须在 payload 里（点位来源 select.all 的展开源）');
    assert.ok(res.body.house.electrical.some((p: {id: string}) => p.id === 'sock_kitchen_gas'));
    assert.ok(res.body.house.plumbing.some((p: {id: string}) => p.id === 'drain_mbath_vanity'));
    // 点位不得混进 sceneElements（合批渲染的 electrical:/plumbing: 前缀 id 走点位链路）
    assert.ok(!res.body.house.sceneElements.some((el: {id?: string}) => String(el.id).startsWith('plumbing:')));
  });

  // 吊顶主材参考成本区间（DEC-2026-10-08-C09）：只读、无 POST，三态判定 + owner_provided 告警。
  it('GET /api/ceiling/material-cost returns range verdict without market judgement', async () => {
    const res = await request(app).get('/api/ceiling/material-cost').expect(200);
    assert.equal(res.body.areaBasis, 'gypsum_board');
    // C11：欧松板 27～29（verified）+ C7 同级旁证 26～30 + 龙骨按「米价 × 新周长用量」折算 35～44（R01；2026-11-28 业主裁定 B2 走廊吊顶一拆二，共享边计入双方周长 35～44→36～45；2026-12-04 门厅补断口西扩摊薄周长，36～45→35～44）
    assert.equal(res.body.materialPerSqm.min, 103); // 2026-12-25 东边带234.5恢复新增薄板区，102→103（机器实算）；2026-12-24 双眼皮台阶 ledge 入面积，97→102（机器实算） // 2026-12-22 PR #379 三房边吊收0.60m 后 96→97（机器实算）；2026-12-16 东西边带加宽后 97→96
    assert.equal(res.body.materialPerSqm.max, 125); // 2026-12-25 东边带234.5恢复，124→125（机器实算）；2026-12-24 双眼皮台阶 ledge 入面积，119→124（机器实算） // 2026-12-22 PR #379 边吊收0.60m 后 118→119（机器实算）；2026-12-16 东西边带加宽后 119→118
    // C12 起按施工方分形态口径（边吊 160/米 + 平顶 155/㎡）算额度 → 122.82 元/㎡（2026-11-23 通长假梁后越过参考上限 119；2026-11-27 量房回填后 121.01→124.05；2026-11-28 业主裁定 B2 后 124.05→124.55，参考上限 119→120；2026-11-30 阶段 2 几何重标 后 124.55→124.22；2026-12-03 取消北带 SE 镜像凹弧后 124.22→124.24；2026-12-04 门厅补断口西扩 124.24→122.82）
    // DEC-2026-10-25-R01 重算后石膏板基数 24.267㎡、边吊 21.375m；2026-11-23 通长假梁后基数 25.036㎡、边吊 24.30m；2026-11-27 量房回填后基数 24.7437㎡、边吊 24.03m；2026-11-28 业主裁定 B2 后基数 24.3203㎡、边吊 24.03m；2026-11-30 阶段 2 几何重标：客厅边吊带深 1.155→1.21、西带加深、各分区矩形随新墙线重画，基数 24.3203→25.5866㎡、边吊 24.03→24.945m。
    // 2026-12-05 西侧边吊按可见净宽加宽后，额度 121.12→118.79，回到参考区间 [97,119]；2026-12-06 东边带加宽到可见 250mm（面积 +0.4312㎡、边吊延长米不变）后 118.79→117.42；2026-12-07 玄关平顶拉平到墙外皮（+0.2534㎡）后 117.27；2026-12-10 修客厅西边吊与窗帘盒断口（边吊 +0.35m）后 117.74。
    assert.equal(res.body.contractor.basis, 'forms');
    assert.ok(Math.abs(res.body.contractor.allowancePerSqm - 114.48) < 0.01, '2026-12-25 东边带234.5恢复平顶+0.4226㎡摊薄额度114.68→114.48（机器实算）；2026-12-23 #387 封平实体化后额度 115.99→114.98（机器实算）'); // ；2026-12-16 业主裁定全屋圆角统一 R100 + 玄关平顶补餐厅高顶两内角（北缘 2.155→2.0475、南缘 4.267→4.30，平顶 +0.2881㎡）：117.74→117.6
    assert.equal(res.body.contractor.formBreakdown.length, 2);
    assert.equal(res.body.verdict, 'within_range');
    assert.ok(Math.abs(res.body.slackVsMaxYuanPerSqm - (res.body.contractor.allowancePerSqm - res.body.materialPerSqm.max)) < 0.011, 'slack = 额度 − 参考上限（规则断言）'); // 2026-12-16 东西边带加宽后：114.09 − 119
    assert.deepEqual(res.body.ownerOnlyPerSqm, { min: 70, max: 115 });
    assert.ok(res.body.verdict === 'within_range', '单位面积额度回到参考区间 [97,119]');
    assert.ok(res.body.warnings.some((note: string) => note.includes('两个口径') || note.includes('业主转述')));
    assert.ok(res.body.warnings.some((note: string) => note.includes('未经施工图确认')));
    assert.ok(res.body.warnings.some((note: string) => note.includes('全部分区周长上界')));
    assert.ok(res.body.warnings.some((note: string) => note.includes('不含施工方利润')));
    // 证据分级显形：只有欧松板是 verified，龙骨与 C7 都是 comparable（旁证）
    assert.deepEqual(res.body.evidenceMix.verified, ['千年舟 9mm 欧松板（OSB）']);
    assert.equal(res.body.evidenceMix.comparable.length, 2);
    // 张价按各观察自己的规格折算；工程 3000×1200 的 47.7/53.3 只登记不折算
    const osb = res.body.items.find((item: { id: string }) => item.id === 'osb_9mm_qiannianzhou_enf');
    assert.equal(osb.basisUsed, 'verified');
    assert.equal(osb.perSqm.min, 27);
    assert.ok(osb.derivation.includes('2.9768'));
    const gypsum = res.body.items.find((item: { id: string }) => item.id === 'gypsum_board_c7_knauf');
    assert.equal(gypsum.basisUsed, 'comparable');
    assert.equal(gypsum.offSpecEvidence.length, 2);
    assert.equal(gypsum.offSpecEvidence[0].sheet_size_m2, 3.6);
    // 龙骨：逐构件折算 + 边龙骨用量由 takeoff 周长实算（3.11 米每平米，2026-11-30 阶段 2 几何重标：客厅边吊带深 1.155→1.21、西带加深，总周长与板面基数同步变，3.15→3.11；2026-12-03 取消北带 SE 镜像凹弧周长减 0.2356m，3.11→3.10；2026-11-23 通长假梁周长 +4.922m；2026-11-16 C-1：阴角周长修正后 2.91→2.88；2026-11-28 业主裁定 B2 走廊吊顶一拆二共享边计入双方周长，总周长 +2.83m，2.98→3.15）
    const frame = res.body.items.find((item: { id: string }) => item.id === 'lanzhen50_frame');
    assert.equal(frame.basis, 'per_metre_derived');
    assert.equal(frame.derivedComponents.length, 3);
    const edge = frame.derivedComponents.find((c: { component: string }) => c.component === '边龙骨');
    assert.deepEqual(edge.metresPerSqm, [4.28, 4.28]); // 2026-12-25东边带234.5恢复新增薄板区周长入分子，4.22→4.28（机器实算）；2026-12-25体验方案北带东延+玄关平顶缩，周长/板面比4.17→4.22（机器实算）；2026-12-24 双眼皮台阶 ledge 8 区周长入分子，周长/板面比 2.82→4.17（机器实算） // 2026-12-23 #387 封平实体化板面 +0.543㎡、周长/板面比 2.85→2.82（机器实算）；2026-12-22 PR #379 三房边吊收0.60m 板面减小、周长/板面比 2.68→2.85（机器实算）；2026-12-16 儿童房边吊加深到 1.0m 后 2.74→2.66；// 2026-12-16 客房边吊加深 0.90m 后 2.80→2.76；// 2026-12-16 东西边带加宽到 40cm 后 2.86→2.80； // 2026-12-16 玄关平顶补餐厅高顶两内角（板面 +0.2881㎡、周长净减）后 2.88→2.86； // 2026-12-05 西侧边吊加宽后周长/板面比 2.95→2.91；2026-12-06 东边带加宽（周长 +0.22m、板面 +0.4312㎡）后 2.91→2.88；2026-12-07 玄关平顶拉平到墙外皮（板面 +0.2534㎡、周长不变）后 2.88→2.87；2026-12-07 玄关平顶拉平到墙外皮（板面 +0.2534㎡、周长不变）后 2.88→2.87；2026-12-10 修客厅西边吊与窗帘盒断口（南段伸长 0.35m，周长 +0.70m、板面 +0.144375㎡）后 2.87→2.88
    assert.equal(edge.usageStatus, 'model_derived_upper_bound');
    assert.equal(frame.perSqm.min, 41); // 2026-12-25东边带恢复周长/板面比升，40→41（机器实算）；2026-12-24 双眼皮台阶 ledge 周长入龙骨用量，35→40（机器实算） // 2026-12-22 PR #379 边吊收0.60m 后 34→35（机器实算）；2026-12-16 东西边带加宽到 40cm 后 35→34
    assert.equal(frame.perSqm.max, 50); // 2026-12-25东边带恢复，49→50（机器实算）；2026-12-24 双眼皮台阶 ledge 周长入龙骨用量，44→49（机器实算） // 2026-12-22 PR #379 边吊收0.60m 后 43→44（机器实算）；2026-12-16 东西边带加宽到 40cm 后 44→43
    // 上人型主龙骨 20.81 元/米只登记不折算
    assert.ok(frame.offSpecEvidence.some((obs: { rate?: number }) => obs.rate === 20.81));
  });

  // C12：施工方其实按「边吊 160 元/米 + 平顶 155 元/㎡」两队计，代码现在能分开算
  it('GET /api/ceiling/quotes 分形态计价：边吊按米、平顶按㎡，总额不再被口径卡住', async () => {
    const res = await request(app).get('/api/ceiling/quotes').expect(200);
    // 量：边吊长边 24.945m（按米计价，2026-11-23 通长假梁 21.375→24.30；2026-11-27 量房回填 24.30→24.03；2026-11-30 阶段 2 几何重标 24.03→24.945）、满吊平顶 7.198724950000003㎡（按㎡计价，R01 重算；2026-11-27 量房回填 6.311→7.01525；2026-11-28 业主裁定 B2 主走廊去重叠 0.4234㎡，7.01525→6.59185；2026-11-30 阶段 2 几何重标 6.59185→7.19872），
    // 覆盖不变量用**面积**验：边吊面积 + 平顶面积 = 石膏板净面积（两种单位不许相加）
    assert.ok(Math.abs(res.body.quantities.gypsum_edge_drop_linear - 32.962) < 1e-9); // 2026-12-23 #387 北带东端收至东墙完成面、西带北延封平：32.785→32.7675；2026-12-10 修客厅西边吊与窗帘盒断口（west_band_south z 9.08→9.43）：32.435→32.785
    assert.ok(Math.abs(res.body.quantities.gypsum_flat_sqm - 13.9586421249963) < 1e-9); // 2026-12-25 东边带234.5恢复平顶13.5361→13.9586（+0.4226，机器实算）；2026-12-23 #387 玄关平顶西缘拉齐东墙完成面 +0.2703㎡；2026-12-04 门厅补断口西扩：7.19872→8.50795375；// 2026-12-07 业主裁定玄关平顶拉平到厨房东墙外皮：门厅平顶 +0.25344㎡（12.27084875→12.54209078673205）
    assert.ok(Math.abs(res.body.takeoff.edgeDropNetAreaM2 + res.body.takeoff.flatNetAreaM2 - res.body.takeoff.gypsumNetAreaM2) < 1e-9);
    assert.deepEqual(res.body.takeoff.unclassifiedPricingFormIds, []);
    const card = res.body.comparison.find((entry: { id: string }) => entry.id === 'owner_turnkey_20261008')!;
    // 24.945×160 + 7.198724950000003×155 + 16.008×105（窗帘盒 17.85→17.73→16.008→17.6951（2026-12-09 客厅南盒西扩），2026-11-27 量房回填、2026-11-30 阶段 2 几何重标；2026-11-28 业主裁定 B2 平顶 −0.4234㎡；2026-11-30 阶段 2 几何重标 边吊 +0.915m、平顶 +0.60687495㎡）
    assert.ok(Math.abs(card.total - (32.962 * 160 + 13.9586421249963 * 155 + 20.882600000000004 * 105)) < 1e-6) // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒：curtain_box_linear 17.9626→20.9876（takeoff 实算）;
    assert.ok(Math.abs(card.total - 9630.182529374428) < 1e-6); // 2026-12-23 #387 封平实体化净 +39.10 // 2026-12-11 帘改贴玻璃：主卧两薄盒平面跟新轨走，窗帘盒延长米 17.213→17.9626m（+0.7496×105＝+78.71），总额 8994.23→9072.94（机器实算）；2026-12-15 业主裁定儿童房加 25cm 窗帘盒：窗帘盒 17.9626→20.9876m（+3.025×105＝+317.63），9072.94→9390.56（机器实算）
    assert.deepEqual(card.pendingRows, []);
    // 混合口径的板面行（含厨卫铝扣板）这家不报：超出范围，不算待报价
    assert.deepEqual(card.outOfScopeRows, ['ceiling_zones', 'aluminum_buckle_sqm']);
    assert.ok(card.comparability_notes.some((note: string) => note.includes('不在本家报价范围')));
    assert.ok(card.coveredScope.includes('石膏板边吊（延长米）'));
    const row = card.rows.find((r: { key: string }) => r.key === 'ceiling_zones');
    assert.equal(row.out_of_scope, true);
    assert.equal(row.subtotal, null);
    // 生效卡仍是基线口径，预算不被候选卡改写
    assert.equal(res.body.activeId, 'baseline_self_computed');
  });

  it('PATCH /api/scheme/current changes selection', async () => {
    const res = await request(app)
      .patch('/api/scheme/current')
      .send({ selections: [{ topic: 'hvac', optionId: 'A2' }], source: 'user' })
      .expect(200);
    assert.equal(res.body.scheme.selections.hvac.default, 'A2');
  });

  it('GET/PATCH presentation state persists room and whole-house curtain states', async () => {
    const initial = await request(app).get('/api/presentation-state').expect(200);
    assert.equal(initial.body.default, 'open');

    const room = await request(app)
      .patch('/api/presentation-state/curtains')
      .send({ roomId: 'master_bath', state: 'blackout', expectedUpdatedAt: initial.body.updatedAt })
      .expect(200);
    assert.equal(room.body.state.roomOverrides.master_bath, 'privacy');

    const all = await request(app)
      .patch('/api/presentation-state/curtains')
      .send({ state: 'blackout', expectedUpdatedAt: room.body.state.updatedAt })
      .expect(200);
    assert.equal(all.body.state.default, 'blackout');
    assert.deepEqual(all.body.state.roomOverrides, {});
  });

  it('rejects invalid curtain room/state and reports conflicts', async () => {
    await request(app).patch('/api/presentation-state/curtains').send({ roomId: 'kitchen', state: 'open' }).expect(400);
    await request(app).patch('/api/presentation-state/curtains').send({ state: 'invalid' }).expect(400);
    await request(app).patch('/api/presentation-state/curtains').send({ state: 'open', expectedUpdatedAt: 'stale' }).expect(409);
  });

  it('POST set_curtain_state persists before appending the command', async () => {
    const res = await request(app)
      .post('/api/visual-commands')
      .send({ type: 'set_curtain_state', payload: { roomId: 'living_dining', state: 'privacy' } })
      .expect(201);
    assert.equal(res.body.type, 'set_curtain_state');
    assert.equal(res.body.presentationState.roomOverrides.living_dining, 'privacy');
  });

  it('POST /api/decisions records a decision', async () => {
    const res = await request(app)
      .post('/api/decisions')
      .send({ topic: 'hvac', optionId: 'A2', reason: 'test' })
      .expect(201);
    assert.equal(res.body.topic, 'hvac');
  });

  it('GET /api/project returns sceneElements merged from walls and overlay', async () => {
    const catalog = ProjectCatalog.load('.');
    const state = DesignState.load(catalog, TEST_DATA_DIR);
    const engine = new RuleEngine({ version: '1.0', risks: [], constraints: [] });
    const calc = new BudgetCalculator(catalog, engine.getConfig());
    const archiveStore = new ArchivedSchemesStore(TEST_DATA_DIR);
    const overlay = parseOverlay(`version: 1
elements:
  - id: "curtain:1"
    type: curtain_run
    points:
      - {x: 0, z: 0}
      - {x: 5, z: 0}
`);
    const localApp = express();
    localApp.use(express.json());
    localApp.use(
      '/api',
      createApiRouter({
        catalog,
        state,
        getRuleEngine: () => engine,
        getBudgetCalculator: () => calc,
        archiveStore,
        getConfigRegistry: () => new ConfigRegistry(),
        getOverlay: () => overlay,
      })
    );
    const res = await request(localApp).get('/api/project').expect(200);
    const els = res.body.house.sceneElements;
    assert.ok(Array.isArray(els));
    assert.ok(els.every((e: { type: string }) => typeof e.type === 'string'));
    assert.ok(els.some((e: { id: string }) => e.id === 'curtain:1'));
    assert.equal(res.body.house.walls, undefined);
  });

  it('GET /api/walls returns the full anchor-wall table including suppressed glass lines', async () => {
    // #98 Tier 1：/api/project 的 house 刻意不下发 walls（上条测试钉住），但 3D 建场
    // 与前端 DXF 导出解玻璃线旁的墙锚家具须以全量墙表为基准——本端点是唯一来源。
    const res = await request(app).get('/api/walls').expect(200);
    const walls = res.body.walls as Array<{ id?: string; line_datum?: string }>;
    assert.ok(Array.isArray(walls));
    // 全量墙表比 sceneElements 的墙多：suppressed 玻璃线只在前者里。
    const projectRes = await request(app).get('/api/project').expect(200);
    const sceneWalls = (projectRes.body.house.sceneElements as Array<{ id?: string; type?: string }>)
      .filter((e) => e.type === 'wall');
    assert.ok(walls.length > sceneWalls.length);
    for (const id of ['w_west_lower', 'w_west_upper', 'w_nw_north']) {
      const wall = walls.find((w) => w.id === id);
      assert.ok(wall, `missing anchor wall ${id}`);
      assert.equal(wall.line_datum, 'centerline');
      assert.ok(!sceneWalls.some((w) => w.id === id), `${id} must stay out of sceneElements`);
    }
    const kitchenNorth = sceneWalls.find((wall) => wall.id === 'w_kit_north') as
      | { id: string; openings?: Array<{ id: string; width: number; sill?: number }> }
      | undefined;
    assert.ok(kitchenNorth, '厨房北墙宿主墙（落地玻璃窗洞+东侧墙墩）必须在 sceneElements 中');
    assert.ok(kitchenNorth.openings?.some((opening) => opening.id === 'win_kitchen_north' && opening.width === 2.575 && opening.sill === 0.15), '厨房北墙必须带落地玻璃洞口（窗台 0.15 防水台顶，2026-12-24 业主确认）');
  });

  it('GET /api/walls rejects an empty layout query', async () => {
    await request(app).get('/api/walls?layout=').expect(400);
  });

  it('GET /api/project-snapshot returns the /api/project body plus top-level walls from the same load', async () => {
    // #98 Tier 1 快照重做（Codex 三审 blocking）：项目与墙表必须来自同一次 catalog
    // 载入。快照 = /api/project 响应原样 + 顶层 walls；house.walls 仍恒 undefined。
    const [projectRes, snapshotRes, wallsRes] = await Promise.all([
      request(app).get('/api/project').expect(200),
      request(app).get('/api/project-snapshot').expect(200),
      request(app).get('/api/walls').expect(200),
    ]);
    assert.equal(snapshotRes.body.house.walls, undefined);
    assert.ok(Array.isArray(snapshotRes.body.walls));
    assert.deepEqual(snapshotRes.body.walls, wallsRes.body.walls);
    // 字节兼容：去掉 walls 键后，快照与 /api/project 逐字节相同（同一份构造、同一 key 序）。
    const { walls: _snapshotWalls, ...snapshotWithoutWalls } = snapshotRes.body;
    assert.equal(JSON.stringify(snapshotWithoutWalls), JSON.stringify(projectRes.body));
  });

  it('GET /api/project-snapshot honors phase and rejects bad layout/phase queries like /api/project', async () => {
    const res = await request(app).get('/api/project-snapshot?phase=phase_1_basic_occupancy').expect(200);
    assert.equal(res.body.phase, 'phase_1_basic_occupancy');
    assert.ok(Array.isArray(res.body.walls));
    assert.equal(res.body.house.walls, undefined);
    await request(app).get('/api/project-snapshot?layout=').expect(400);
    await request(app).get('/api/project-snapshot?phase=phase_9').expect(400);
  });

  it('POST /api/visual-commands creates a command', async () => {
    const res = await request(app)
      .post('/api/visual-commands')
      .send({ type: 'set_camera_target', payload: { targetId: 'room:master_bedroom' } })
      .expect(201);
    assert.equal(res.body.type, 'set_camera_target');
  });

  // 自装交互审批第一步：schedule 只读快照。与 npm run verify:schedule 同一个
  // loader、同一份判定；只读无 POST（写路径走 PR）。
  it('GET /api/schedule/state returns the read-only approval snapshot', async () => {
    const res = await request(app).get('/api/schedule/state').expect(200);
    assert.equal(res.body.counts.packages, 25);
    assert.equal(res.body.counts.ready_packages, 0);
    assert.equal(res.body.phase.ceiling_cny, 210099);
    assert.ok(res.body.data_fingerprint.length === 64);
    assert.ok(Array.isArray(res.body.next_actions) && res.body.next_actions.length > 0);
    assert.ok(res.body.decision_gates.open.length > 0);
    assert.ok(res.body.global_blockers.length > 0);
    const pkg900 = res.body.packages.find((pkg: {id: string}) => pkg.id === 'PKG-900');
    assert.ok(pkg900, 'PKG-900 预备金侧车道必须在快照里');
    assert.equal(pkg900.payment_gate, 'GATE-900-OWNER-APPROVAL');
    // 无 POST：写路径一律走 PR，路由表里不允许出现 schedule 的 mutator
    assert.equal(res.body.packages[0].checks.length > 0, true);
  });

  it('GET /api/schedule/state is read-only (write path is PR-only)', async () => {
    // 只读路由对 POST 一律 404（express 无匹配即 404）。将来若有人给 schedule
    // 加了写入口，这条会红——写路径必须走 PR，浏览器不持有写仓库的令牌。
    await request(app).post('/api/schedule/state').send({status: 'passed'}).expect(404);
    await request(app).put('/api/schedule/state').send({status: 'passed'}).expect(404);
  });
});
