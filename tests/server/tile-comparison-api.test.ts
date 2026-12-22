import { readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { load } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { DesignState } from '../../server/design-state.js';
import { RuleEngine } from '../../server/rule-engine.js';
import { BudgetCalculator } from '../../server/budget-calculator.js';
import { ArchivedSchemesStore } from '../../server/archived-schemes.js';
import { ConfigRegistry } from '../../server/config-loader.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { createApiRouter } from '../../server/routes.js';
import type { DesignRulesConfig, VertexLayoutYaml } from '../../shared/types.js';

const TEST_DATA_DIR = './tmp/test-data-tile-comparison-api';

describe('GET /api/tiles/comparison', () => {
  let router: ReturnType<typeof createApiRouter>;
  let state: DesignState;

  before(() => {
    rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DATA_DIR, { recursive: true });
    writeFileSync(`${TEST_DATA_DIR}/current-scheme.json`, readFileSync('data/current-scheme.json'));
    const catalog = ProjectCatalog.load('.');
    const geometry = load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml;
    const resolvedLayout = resolveLayout(geometry);
    state = DesignState.load(catalog, TEST_DATA_DIR);
    const rules: DesignRulesConfig = { version: '1.0', risks: [], constraints: [] };
    const engine = new RuleEngine(rules);
    const calc = new BudgetCalculator(catalog, rules);
    router = createApiRouter({
      catalog,
      state,
      getRuleEngine: () => engine,
      getBudgetCalculator: () => calc,
      archiveStore: new ArchivedSchemesStore(TEST_DATA_DIR),
      getConfigRegistry: () => new ConfigRegistry(),
      getOverlay: () => undefined,
      getResolvedLayout: () => resolvedLayout,
    });
  });

  function callRoute(method: 'get' | 'post'): { statusCode: number; body?: unknown; exists: boolean } {
    const stack = (router as unknown as {
      stack: Array<{ route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: Array<{ handle: (req: Request, res: Response) => void }>;
      } }>;
    }).stack;
    const route = stack.map(layer => layer.route).find(item => item?.path === '/tiles/comparison');
    if (!route?.methods[method]) return { statusCode: 404, exists: false };
    let statusCode = 200;
    let body: unknown;
    const response = {
      status(code: number) { statusCode = code; return this; },
      json(value: unknown) { body = value; return this; },
    } as unknown as Response;
    route.stack[0].handle({} as Request, response);
    return { statusCode, body, exists: true };
  }

  it('returns a read-only same-area comparison and keeps non-main quote lines and unknown fees separate', async () => {
    const schemeBefore = JSON.stringify(state.getCurrentScheme());
    const response = callRoute('get');
    assert.equal(response.statusCode, 200);
    const body = response.body as Record<string, any>;

    assert.equal(body.area.netDryAreaSqm, 126.253); // 2026-12-19 DXF 复核补书房西墙柱：126.383→126.253 // R01 重算；2026-11-16 D1 主卧圆角 −0.2146；2026-11-16 D4 走廊地面 3.75㎡ 计入干区基数；2026-11-27 量房回填：房间干区 115.973→117.761、走廊 extra 3.75→4.67455；2026-11-30 阶段 2 几何重标：各房间随新墙线重画、走廊 extra 4.67455→4.49515、内部木纹区 0.724→0.66，122.435→126.383
    assert.equal(body.candidates.length, 2);
    assert.deepEqual(
      body.candidates.map((candidate: { modeled: { requiredPieces: number } }) => candidate.modeled.requiredPieces),
      [569, 1011], // 2026-12-19 补书房西墙柱干区 −0.130㎡，锦艺需片 1012→1011 // R01 重算：干区面积 112.272→116.187；2026-11-16 D1 主卧圆角 −0.2146 → 115.973；2026-11-16 D4 走廊地面 3.75㎡ 计入干区基数 → 119.723；2026-11-27 量房回填干区基数 → 122.435；2026-11-30 阶段 2 重标干区基数 → 126.383，模型需片数 569/1012
    );
    assert.deepEqual(
      body.candidates.map((candidate: { quoted: { pieces: number } }) => candidate.quoted.pieces),
      [516, 970],
    );
    assert.equal(body.quoteScopeDetails[0].additionalLines.length, 7);
    assert.equal(body.quoteScopeDetails[0].additionalOriginalTotalYuan, undefined);
    assert.equal(body.quoteScopeDetails[0].reportedFullMaterialTotalYuan, 21108);
    assert.equal(body.quoteScopeDetails[1].additionalOriginalTotalYuan, 7400);
    assert.equal(body.quoteScopeDetails[1].userDerivedAdditionalDiscountedTotalYuan, 6660);
    assert.equal(body.quoteScopeDetails[1].userDerivedDiscountStatus, 'user_derived_90_percent_assumption_not_confirmed_on_uploaded_photo');
    assert.equal(body.quoteScopeDetails[1].alternativeReportedFullMaterialTotalYuan, 27130);
    // 2026-12-12 两卫通铺奶白 600×1200：主卫/客卫地面改 bath_tile_cream_600x1200，阳台仍防滑砖。
    assert.deepEqual(body.wetBaseline.items.map((item: { materialId: string }) => item.materialId), [
      'bath_tile_cream_600x1200', 'floor_tile_antislip_400', 'bath_tile_cream_600x1200',
    ]);
    assert.equal(body.wetBaseline.materialCostYuan, 1440); // 2026-12-12：1738→1440
    assert.equal(body.currentInternalFloorRegions.netAreaSqm, 0.440);
    assert.equal(body.currentInternalFloorRegions.materialCostYuan, 0); // 2026-12-17 floor.default 改指锦悦311实付条目（单价显式0未定价），内部区材料费 75→0
    assert.equal(body.storeQuotes[0].summary.reportedFullMaterialTotalYuan, 21108);
    assert.equal(body.storeQuotes[0].additionalLines.length, 7);
    assert.equal(body.storeQuotes[0].additionalLines[1].nominalCoverageSqm, 7.2);
    assert.equal(body.storeQuotes[0].additionalLines[1].modeledOrderStatus, 'not_modeled_net_wall_area_required');
    assert.equal(body.storeQuotes[1].summary.reportedFullMaterialTotalYuan, 23926);
    assert.equal(body.storeQuotes[1].summary.visibleDiscountedLinesSubtotalYuan, 5306.8);
    assert.equal(body.storeQuotes[1].summary.subtotalUsingVisibleDiscountsAndQuotedPriceForUnshownLinesYuan, 6746.8);
    assert.equal(body.storeQuotes[1].summary.visiblePricingBasisVsUserDerivedDeltaYuan, 86.8);
    assert.equal(body.storeQuotes[1].additionalLines[0].nominalCoverageSqm, null);
    assert.equal(body.storeQuotes[1].additionalLines[2].hypothesizedGroup, 'possible_bathroom_wall_quote');
    assert.equal(body.storeQuotes[1].additionalLines[2].hypothesisConfidence, 'low');
    assert.equal(body.storeQuotes[1].additionalLines[2].dimensionsStatus, 'unreadable');
    assert.equal(body.storeQuotes[1].additionalLines[2].roomId, null);
    assert.equal(body.storeQuotes[1].additionalLines[3].nominalCoverageSqm, 7.68);
    assert.equal(body.storeQuotes[1].additionalLines[3].hypothesizedGroup, 'possible_both_baths_floor');
    assert.deepEqual(body.storeQuotes[1].additionalLines[3].hypothesizedRoomIds, ['master_bath', 'guest_bath']);
    assert.equal(body.storeQuotes[1].additionalLines[3].roomId, null);
    assert.deepEqual(
      body.scenarioTotals.map((item: { totalProvisionalFloorMaterialsYuan: number }) => item.totalProvisionalFloorMaterialsYuan),
      [17941, 19435.8], // 2026-12-19 补书房西墙柱干区 −0.130㎡，场景二 19453.6→19435.8 // 2026-12-12 两卫通铺：湿区基线 1738→1440（−298），两场景同步下调
    );
    assert.equal(body.scenarioTotals[1].fullStoreSchemeComparable, false);
    assert.match(body.scenarioTotals[1].scopeStatus, /not_full_store_scheme_total/);
    assert.deepEqual(
      body.ktBathFloorModel.rooms.map((room: { roomId: string; modeledPieces: number; quotedPieces: number; quoteVsModelPieceDelta: number; scopeComparable: boolean }) => [
        room.roomId, room.modeledPieces, room.quotedPieces, room.quoteVsModelPieceDelta, room.scopeComparable,
      ]),
      // 2026-12-07 补充口径：客卫 4.081㎡（13 片）、主卫 7.557㎡（23 片），报价 10/20 不变。
      [['guest_bath', 13, 10, -3, false], ['master_bath', 23, 20, -3, true]],
    );
    assert.equal(body.ktBathFloorModel.modeledMaterialCostYuan, 1008);
    assert.equal(body.ktBathFloorModel.quotedMaterialTotalYuan, 840);
    assert.equal(body.ktNewSchemeFloorMaterials.unchangedBalconyBaselineMaterialYuan, 216);
    assert.equal(body.ktNewSchemeFloorMaterials.totalProvisionalFloorMaterialsYuan, 17725); // 2026-12-17 内部区75→0； 2026-11-30 阶段 2 几何重标：干区 122.435→126.383㎡（+522）、卫浴 40→35 片（−140）、阳台 2.7331→2.564㎡（−72→−12）、内部 0.724→0.66㎡（−58→−29），17443→17784（R01 重算：15167+588+156+174；2026-11-16 D1：干区材料 −29 → 16056；2026-11-16 D4：干区材料 +493 → 16549；2026-11-27 量房回填：干区 +348、卫浴 +532、阳台 +72、内部 −58 → 17443）
    assert.deepEqual(body.ktNewSchemeFloorMaterials.currentBaselineRoomIdsIncluded, ['balcony']);
    assert.deepEqual(body.ktNewSchemeFloorMaterials.currentBaselineFloorRegionIdsIncluded, ['guest_bath_open_vanity_floor']);
    assert.equal(body.ktNewSchemeFloorMaterials.supersededBathroomBaselineIncluded, false);
    assert.equal(body.ktNewSchemeFloorMaterials.includesWallTileQuotes, false);
    assert.equal(body.wetBaseline.materialCostYuan, 1440); // 2026-12-12 两卫通铺：1738→1440
    assert.equal(body.feeStatus.installation.status, 'unknown');
    assert.equal(body.masonryRateCard.floor_rates_yuan_per_sqm.find((rate: { specification: string }) => rate.specification.includes('木纹砖'))?.price, 75);
    assert.equal(body.masonryRateCard.extras.length, 13);
    // 2026-11-30 阶段 2 几何重标：干区 122.435→126.383㎡ × ¥75 = 9,478.73（旧 9,182.63）。
    assert.equal(body.masonryLaborEstimate.mainDryFloor.laborSubtotalYuan, 9468.98); // 2026-12-19 补柱干区 −0.130㎡
    assert.equal(body.masonryLaborEstimate.ktBathroomFloors.flatOnlyInterpretationYuan, 600);
    assert.equal(body.masonryLaborEstimate.ktBathroomFloors.additiveIfConfirmedInterpretationYuan, 1123.71);
    assert.equal(body.masonryLaborEstimate.currentInternalFloorRegions.subtotalYuan, 33.0);
    assert.equal(body.masonryLaborEstimate.ktBathroomFloors.selectedInterpretation, null);
    assert.equal(body.masonryLaborEstimate.includedInOwnerLaborBudgetPool, false);
    assert.deepEqual(
      body.dryFloorMaterialAndOrdinaryLaborByCandidate.map((item: { candidateId: string; sameScopeSubtotalYuan: number }) => [item.candidateId, item.sameScopeSubtotalYuan]),
      [['kt_200x1200', 25969.98], ['jinyi_approx_900x150', 27464.78]], // 2026-11-30 阶段 2 重标：干区 122.435→126.383㎡（材料 kt +522.00 / 锦艺 +571.20，人工 +296.10），小计 kt +818.10 / 锦艺 +865.70（R01 重算；2026-11-16 D1：干区材料 −28.01、人工 −16.05；2026-11-16 D4：走廊地面 3.75㎡ 计入干区基数，材料 +493/+534、人工 +281.25；2026-11-27 量房回填：材料 +348/+391.6、人工 +203.40）
    );
    assert.equal(body.dryFloorMaterialAndOrdinaryLaborByCandidate[0].excludesBathroom, true);
    assert.equal(body.dryFloorMaterialAndOrdinaryLaborByCandidate[0].includedInOwnerLaborBudgetPool, false);
    assert.equal(body.interpretation.rawQuotedAmountsPreserved, true);
    assert.equal(body.interpretation.fullDesignAndRenderingStatus, 'illustrative_comparison_only_not_final_selection');
    assert.equal('amountYuan' in body.feeStatus.installation, false);
    assert.equal(JSON.stringify(state.getCurrentScheme()), schemeBefore);
  });

  it('does not expose a write method for the comparison resource', async () => {
    assert.deepEqual(callRoute('post'), { statusCode: 404, exists: false });
  });
});
