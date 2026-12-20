import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import { BudgetCalculator, loadMasonryTakeoff } from '../../server/budget-calculator.js';
import { ProjectCatalog, loadHvacPlans } from '../../server/project-catalog.js';
import { RuleEngine } from '../../server/rule-engine.js';
import {
  MASONRY_SPEC,
  MASONRY_LABOR_AREAS,
  activeMasonryCard,
  compareMasonryQuotes,
  loadMasonryQuotes,
  masonryCardDomain,
  masonryQuoteFallback,
  masonryQuoteQuantities,
  masonrySpecSelection,
  nicheCosts,
  parseMasonryQuotes,
  pipeBoxCosts,
  pipeBoxLaborPrices,
  pipeBoxMaterialPrices,
  resolveActiveMasonryRates,
  setActiveMasonryQuote,
} from '../../server/masonry-quotes.js';
import { loadMasonryRateCard } from '../../server/tile-cost-comparison.js';
import type { CurrentScheme } from '../../shared/types.js';

/**
 * 瓦工报价卡片（2026-10-13「预算计算架构根治」阶段 3）。
 *
 * 守的东西：config/masonry-labor.yaml 现在是**合法 quote-cards**（parseQuoteCards 可直接解析），
 * 单价按 data/current-scheme.json 的选型规格从卡内规格表取行；卡上没有的那一档
 * （湿区 400×400 / 200×200）显形为待报价，不许用 base.json 的 45 元/㎡ 冒充。
 */

const catalog = ProjectCatalog.load('.');
const takeoff = loadMasonryTakeoff(catalog);
const scheme = JSON.parse(readFileSync('data/current-scheme.json', 'utf8')) as CurrentScheme;
const tileComparison = parseYaml(readFileSync('config/tile-comparison.yaml', 'utf8')) as {
  dry_room_ids: string[];
  wet_room_ids: string[];
};
/** 干/湿区划分（算量输入）：键名与 server/budget-calculator.ts 的 loadFloorRoomSplit 一致。 */
const floorRoomSplit = { dryRoomIds: tileComparison.dry_room_ids, wetRoomIds: tileComparison.wet_room_ids };

const baseJson = JSON.parse(readFileSync('config/budget/base.json', 'utf8')) as {
  categories: Record<string, { labor?: unknown }>;
};

test('量只有一份：masonryQuoteQuantities 全部来自 shared/masonry-takeoff.ts', () => {
  const quantities = masonryQuoteQuantities(takeoff);
  assert.ok(Math.abs(quantities.floor - takeoff.dryFloorSqm) < 1e-12, '干区地面 = dryFloorSqm');
  assert.ok(Math.abs(quantities.wet_floor - takeoff.wetFloorSqm) < 1e-12, '湿区地面 = wetFloorSqm');
  assert.ok(Math.abs(quantities.wall_tile - takeoff.totalTileSqm) < 1e-12, '墙砖+防水台 = totalTileSqm');
  // DEC-2026-10-18-TILE-02 将客卫门外洗漱区从湿区转入木纹砖干区；
  // DEC-2026-10-25-R01 重算后全屋材料桶为干区121.0624 / 湿区6.811，贴砖38.6276㎡（2026-11-12 PR #225：砖带 2.65→2.50，−1.035；2026-11-17 包管盒面 +2.644）。
  // 2026-11-16 量价算法审计 D1：主卧/主卫圆角各 −0.2146㎡，干区 120.8478 / 湿区 6.5964（全精度钉值，圆角闭式解带浮点尾）。
  // 2026-11-27 量房回填：干区 +2.3113（房间干区 +1.7877：客餐厅 +0.39、厨房 +0.57、东南房 −2.05、主卧/书房/西北次卧 +2.89；走廊 extra +0.9246；洗漱区 −0.401）、湿区 +6.3174（主卫 +4.4256、客卫湿区 +1.8918）、贴砖 −0.3721。
  // 2026-11-30 阶段 2 几何重标：各房间随新墙线多边形重画，干区 123.1591→127.0427、
  // 湿区 12.9138→11.4180、贴砖 38.2555→38.7558（全精度钉值，圆角闭式解带浮点尾）；2026-12-02 主卫南墙北移 600mm：干区 127.0427→128.5998、湿区 11.4180→9.8250、贴砖 38.7558→38.5758；2026-12-03 w_vrv_east 新增厨房侧贴砖带，贴砖 38.5758→40.2821。
  // 2026-12-03 客卫淋浴缩小：墙砖 40.36768→40.53268㎡。
  // 2026-12-04 撤销主卫南墙北移：干区 128.344→126.787、湿区 10.080→11.673、贴砖 40.533→40.999㎡。
  assert.ok(Math.abs(quantities.floor - 126.69288818931839) < 1e-6, `干区地面实测 ${quantities.floor}`);
  assert.ok(Math.abs(quantities.wet_floor - 11.637781113287833) < 1e-6, `湿区地面实测 ${quantities.wet_floor}`);
  // 2026-12-07 补充口径：防溅带 0.69→0.80m，贴砖 49.04108→49.07738㎡；2026-12-20 卧室/书房矮墙现场已拆改 150×150 挡水台，49.07738→45.72834㎡；同日主卫实测A=1.40防溅带同步+0.0825→45.81084㎡；整组北端20mm影缝防溅带缩20mm−0.0066→45.80424㎡。
  assert.ok(Math.abs(quantities.wall_tile - 45.80423837179292) < 1e-6, `贴砖实测 ${quantities.wall_tile}`);
});

test('文件是合法 quote-cards：parseQuoteCards 不再抛「rates 必须是对象」', () => {
  // 阶段 3 之前卡内是 floor_rates_yuan_per_sqm 平写在卡根上，通用 parser 直接抛错，
  // server/tile-cost-comparison.ts 只能另写专用 loader 绕过。现在同一条路。
  const file = parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8'));
  assert.equal(file.version, 1);
  assert.equal(file.active, 'rate_card_photo');
  const card = activeMasonryCard(file);
  assert.equal(card.status, 'baseline');
  // 三个计价行都声明了，且一律 per_unit:null（单价靠规格表解析，不预先拍）
  assert.deepEqual(Object.keys(card.rates).sort(), ['floor', 'wall_tile', 'wet_floor']);
  for (const key of MASONRY_SPEC.keys) {
    assert.equal(card.rates[key]?.per_unit, null, `${key} 必须显式为待报价，由规格表按选型解析`);
    assert.ok(card.rates[key]?.scope_note, `${key} 必须声明含项范围`);
  }
  // 身份字段走 evidence{...}
  assert.equal(card.evidence?.kind, 'photo');
  assert.equal(card.evidence?.status, 'preliminary_labor_rate_card');
  assert.match(card.evidence?.source ?? '', /mason-labor-rate-card\.jpg$/);
});

test('照片级费率卡：compare 期自动 comparable:false（即使每行都写了 scope_note）', () => {
  const file = parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8'));
  const fallback = masonryQuoteFallback(baseJson.categories);
  const comparison = compareMasonryQuotes(file, takeoff, fallback);
  const card = comparison.find((entry) => entry.id === 'rate_card_photo')!;
  assert.equal(card.comparable, false, '照片级费率表不是施工方书面报价，不可直接比价');
  assert.ok(card.comparability_notes.some((note) => note.includes('照片级费率表')));
  assert.ok(card.comparability_notes.some((note) => note.includes('preliminary_labor_rate_card')));
  // 三行全部待报价 → 总额不编（但不因为「没报价」就被跳过：数量照样显形）
  assert.deepEqual(card.pendingRows, ['floor', 'wet_floor', 'wall_tile']);
  assert.equal(card.total, null);
  assert.ok(card.rows.every((row) => row.quantity > 0), '待报价的行数量必须显形');
});

// 2026-12-12 两卫通铺奶白 600×1200：湿区选型由「400×400/200×200」改为 600×1200，
// 命中费率卡「600x1200」行 → 55 元/㎡（source quote），不再是待报价。
test('规格解析：干区 600×1200 取 55、墙砖 300×600 取 50、湿区 600×1200 取 55', () => {
  const file = parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8'));
  const fallback = masonryQuoteFallback(baseJson.categories);
  const resolved = resolveActiveMasonryRates(file, fallback, masonrySpecSelection(catalog, scheme, floorRoomSplit));

  // 干区当前选型 floor_pbr_tile_612 = 600×1200 → 卡上「600x1200」行（current-scheme 2026-11-23 已改默认）
  assert.equal(resolved.floor.per_unit, 55);
  assert.equal(resolved.floor.matchedSpecification, '600x1200');
  assert.equal(resolved.floor.source, 'quote');
  // 墙砖当前选型 wall_tile_01 = 300×600 → 卡上「300x600」行
  assert.equal(resolved.wall_tile.per_unit, 50);
  assert.equal(resolved.wall_tile.matchedSpecification, '300x600');
  // 2026-12-12 两卫通铺奶白 600×1200：湿区（主卫/客卫）规格同为 600×1200 → 命中卡上「600x1200」行 55。
  assert.deepEqual(resolved.wet_floor.specs.sort(), ['600x1200mm'], '湿区规格现为 600×1200');
  assert.equal(resolved.wet_floor.matchedSpecification, '600x1200');
  assert.equal(resolved.wet_floor.per_unit, 55);
  assert.equal(resolved.wet_floor.source, 'quote');
});

test('选型一变费率跟变：墙砖改 600×1200 → 65（Codex review 5937110969 major 的漂移方向）', () => {
  const file = parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8'));
  const fallback = masonryQuoteFallback(baseJson.categories);
  const resolved = resolveActiveMasonryRates(file, fallback, { wall_tile: ['600x1200mm'] });
  assert.equal(resolved.wall_tile.per_unit, 65);
  assert.equal(resolved.wall_tile.matchedSpecification, '600x1200');
  assert.equal(resolved.wall_tile.source, 'quote');
});

test('base.json 兜底：floor 45 / wet_floor_tile null / wall_tile null', () => {
  const fallback = masonryQuoteFallback(baseJson.categories);
  assert.equal(fallback.floor.per_unit, 45, '干区兜底仍是 base.json 的 45（= 卡上 600x600 行）');
  assert.equal(fallback.wet_floor.per_unit, null, '湿区兜底必须是 null：卡上无行，不得冒充');
  assert.equal(fallback.wall_tile.per_unit, null, '墙砖兜底 null：base.json 原先没有这一行');
  // 面积名映射：wet_floor → wet_floor_tile（避开 base.json 里 waterproof 已占用的 wet_floor）
  assert.deepEqual(MASONRY_LABOR_AREAS, { floor: 'floor', wet_floor: 'wet_floor_tile', wall_tile: 'wall_tile' });
});

test('报价文件缺失/非法（null）：全行走 base.json 回落，不伪造卡片', () => {
  // 与吊顶同一条出口（阶段 0 的教训）：读不到/读不懂 masonry-labor.yaml 时按「无报价」处理，
  // 预算不能被一个坏配置文件冻结；也不合成 `{active:'base.json',quotes:[]}` 那种假卡。
  const fallback = masonryQuoteFallback(baseJson.categories);
  const resolved = resolveActiveMasonryRates(null, fallback, {});
  assert.equal(resolved.floor.per_unit, 45);
  assert.equal(resolved.floor.source, 'base.json');
  assert.equal(resolved.wet_floor.per_unit, null, '湿区回落也是 null → 待报价显形');
  assert.equal(resolved.wall_tile.per_unit, null);
  assert.equal(resolved.floor.matchedSpecification, null);
});

// 2026-12-12 两卫通铺 600×1200：湿区命中 55 行，三行全计价、湿区不再待报价。
test('computeLabor 按三行计价：干区 55、墙砖 50、湿区 55（通铺后全部计价）', () => {
  const realRules = RuleEngine.load('config/design-rules.yaml').getConfig();
  const snapshot = new BudgetCalculator(catalog, realRules).calculate(scheme);
  const masonry = snapshot.categories.find((c) => c.key === 'masonry');
  assert.ok(masonry);
  // 人工期望由同一 takeoff 夹具现算：round(55 × dryFloorSqm) + round(50 × totalTileSqm) + round(55 × wetFloorSqm)。
  // 2026-12-12 两卫通铺后湿区 600×1200 命中 55 行：6975 + 2454 + 640 = 10069；三行全计价。
  // 阶段 5 口径变更：actual = 已取证材料款 + 人工（不含 candidateActual）。
  // 本 fixture 材料款全未取证 → actual 就是纯人工。
  const expectedLabor = Math.round(55 * takeoff.dryFloorSqm) + Math.round(50 * takeoff.totalTileSqm) + Math.round(55 * takeoff.wetFloorSqm);
  assert.equal(masonry.actual, expectedLabor, `瓦工人工按费率卡解析价逐行计价（实测 ${masonry.actual}，期望 ${expectedLabor}）`);
  assert.ok(!masonry.pendingLabor || masonry.pendingLabor.length === 0,
    '2026-12-12 两卫通铺后湿区已命中费率卡行，无待报价行');
});

test('防水工的 wet_floor 不被瓦工费率覆盖', () => {
  const realRules = RuleEngine.load('config/design-rules.yaml').getConfig();
  const snapshot = new BudgetCalculator(catalog, realRules).calculate(scheme);
  const waterproof = snapshot.categories.find((c) => c.key === 'waterproof');
  assert.ok(waterproof);
  // 防水仍按 base.json 的 20 元/㎡ × needs_waterproof 房间（含厨房）计价，与瓦工三行无关。
  // 2026-11-16 量价算法审计 D2：期望必须用 resolved 面积（room.area），不用
  // bbox（width×depth）——主卫圆角 0.2146㎡ 的差正是本测试要锁住的（旧期望 370 是 bbox 口径）。
  const wetRooms = catalog.getRooms().filter((room) => room.needs_waterproof === true);
  const expected = Math.round(20 * wetRooms.reduce((sum, room) => {
    assert.ok(typeof room.area === 'number', `房间 ${room.id} 缺 resolved area，防水期望不得退回 bbox`);
    return sum + room.area;
  }, 0));
  assert.equal(waterproof.actual, expected, `防水人工必须仍是 20 元/㎡ × 防水房（实测 ${waterproof.actual}）`);
});

test('卡内域层数据：形状不对就抛错，不静默退回「没报价」', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  const domain = masonryCardDomain(card);
  assert.equal(domain.floor_rates_yuan_per_sqm.length, 6);
  assert.equal(domain.wall_rates_yuan_per_sqm.length, 6);
  assert.equal(domain.extras.length, 13);
  assert.equal(domain.conditional_addons.length, 4);
  assert.equal(domain.bathroom_floor_charge_interpretations.selection_status, 'unresolved');
  // 缺 domain / domain 形状坏 → 抛错
  assert.throws(() => masonryCardDomain({ ...card, domain: undefined }), /没有 domain/);
  assert.throws(() => masonryCardDomain({ ...card, domain: { floor_rates_yuan_per_sqm: 'x' } }), /必须是数组/);
  assert.throws(
    () => masonryCardDomain({ ...card, domain: { ...domain, floor_rates_yuan_per_sqm: [{ specification: '600x600' }] } }),
    /price 必须是非负数字/,
  );
});

test('tile-cost-comparison 的 loadMasonryRateCard 改走正规 loader，输出逐字段不变', () => {
  const card = loadMasonryRateCard();
  assert.equal(card.source, 'docs/design-iterations/tile-plank-comparison-20261006/evidence/mason-labor-rate-card.jpg');
  assert.equal(card.quote_status, 'preliminary_labor_rate_card; extras_and_work_scopes_require_confirmation');
  assert.equal(card.currency, 'CNY');
  assert.equal(card.floor_rates_yuan_per_sqm.find((rate) => rate.specification.includes('木纹砖'))?.price, 75);
  assert.equal(card.wall_rates_yuan_per_sqm.find((rate) => rate.specification === '600x1200')?.price, 65);
  assert.equal(card.floor_rates_yuan_per_sqm.length, 6);
  assert.equal(card.wall_rates_yuan_per_sqm.length, 6);
  assert.equal(card.extras.length, 13);
  assert.equal(card.conditional_addons.length, 4);
});

test('active 指向不存在的卡片 → 抛错（fail closed，不悄悄回落）', () => {
  const raw = readFileSync('config/masonry-labor.yaml', 'utf8').replace('active: rate_card_photo', 'active: ghost');
  assert.throws(() => parseMasonryQuotes(raw), /不在 quotes 里/);
});

test('切换只改写 active 一行：留 .bak、写后仍可解析', () => {
  const dir = mkdtempSync(join(tmpdir(), 'masonry-quotes-'));
  const path = join(dir, 'masonry-labor.yaml');
  writeFileSync(path, readFileSync('config/masonry-labor.yaml', 'utf8'), 'utf8');
  const switched = setActiveMasonryQuote('rate_card_photo', path);
  assert.equal(switched.active, 'rate_card_photo');
  assert.ok(readFileSync(path, 'utf8').includes('active: rate_card_photo'));
  assert.ok(existsSync(`${path}.bak`), '必须留 .bak');
});

test('hvac 选项来自 config/hvac.yaml：一个成交方案、36,000、status 透传', () => {
  const plans = loadHvacPlans('.');
  assert.deepEqual(
    plans.map((plan) => [plan.id, plan.price_per_unit, (plan.data as { status: string }).status]),
    [['A2', 36000, 'contracted']],
  );
  // 阶段 3 之前：shared/houseData.ts 的七套 invented 报价表（A1 30,500 / A2 29,000 / …）。
  assert.equal(catalog.getOption('hvac', 'A1'), undefined, 'invented 方案 A1 不得再作为可选项');
  const a2 = catalog.getOption('hvac', 'A2');
  assert.ok(a2);
  assert.equal(a2.price_per_unit, 36000);
  assert.equal((a2.data as { status: string }).status, 'contracted');
  assert.equal((a2.data as { commercial: { vendor: string } }).commercial.vendor.includes('美的'), true);
});

// ─── 包管价：生成器不得手写单价（Codex review 5935989455 major，PR #259 第二轮）───
// 人工读生效卡 extras「卫生间贴砖灌砂浆包管」（单管价 = price，双管价 = note 里
// 「双管 N 元/条」）；板材/砂浆读生效卡 domain.pipe_box_material_reference。
// 三个读数函数是生成器与 verify:facts 对账数据集的唯一入口——改卡价只改卡，
// 生成器与对账自动跟；卡里缺项即抛错，不许悄悄退回旧价。

test('包管价：生效卡实算（单管 200 / 双管 300 / 板材 35 / 砂浆 300）', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  assert.deepEqual(pipeBoxLaborPrices(card), { singleCnyPerBox: 200, doubleCnyPerBox: 300 });
  assert.deepEqual(pipeBoxMaterialPrices(card), { boardCnyPerSqm: 35, mortarCnyPerCum: 300 });
  const costs = pipeBoxCosts(
    {
      singleCount: takeoff.pipeBoxSingleCount,
      doubleCount: takeoff.pipeBoxDoubleCount,
      boardSqm: takeoff.pipeBoxBoardSqm,
      mortarCum: takeoff.pipeBoxMortarCum,
    },
    card,
  );
  assert.equal(costs.laborCny, 700, '生产 2 条单管 × 200 + 客卫双管 300 = 700');
  assert.equal(costs.boardCny, 111, '板材 round(3.169 × 35) = 111');
  assert.equal(costs.mortarCny, 85, '砂浆 round(0.2828 × 300) = 85');
  assert.equal(costs.materialCny, 196, '板材 + 砂浆 = 196');
});

test('壁龛价：单层250、双层400，都读卡备注；卡行 price 必须等于备注双层价', () => {
  const yaml = readFileSync('config/masonry-labor.yaml', 'utf8');
  const card = activeMasonryCard(parseMasonryQuotes(yaml));
  assert.deepEqual(nicheCosts({ singleCount: 1, doubleCount: 0 }, card), { laborCny: 250, singleCnyPerNiche: 250, doubleCnyPerNiche: 400 });
  assert.deepEqual(nicheCosts({ singleCount: 0, doubleCount: 1 }, card), { laborCny: 400, singleCnyPerNiche: 250, doubleCnyPerNiche: 400 });
  assert.equal(nicheCosts({ singleCount: 1, doubleCount: 1 }, card).laborCny, 650);
  // 费率卡照片这一行的单价栏是双层价：卡行 price 与备注不一致、或备注缺一个价 → 抛错，不许猜
  const row = 'label: 壁龛, price: 400, unit: 元/个, note: 单层250元/个，双层400元/个；双层价覆盖空腔砌筑+贴砖/收口，隔板已是成品框自带，不含两层砌砖隔板；金额不变';
  assert.throws(() => nicheCosts({ singleCount: 0, doubleCount: 1 }, activeMasonryCard(parseMasonryQuotes(yaml.replace(row, row.replace('price: 400', 'price: 380'))))), /≠ 备注双层价/);
  assert.throws(() => nicheCosts({ singleCount: 0, doubleCount: 1 }, activeMasonryCard(parseMasonryQuotes(yaml.replace(row, row.replace('，双层400元/个', ''))))), /解析不到单层\/双层单价/);
  assert.throws(() => nicheCosts({ singleCount: 0, doubleCount: 1 }, activeMasonryCard(parseMasonryQuotes(yaml.replace(row, row.replace('unit: 元/个', 'unit: 元/m'))))), /不是「元\/个」/);
});

test('包管价：卡价变了，读数必须跟——不得是生成器里的手写常量', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  const domain = masonryCardDomain(card);
  const repriced = {
    ...card,
    domain: {
      ...domain,
      extras: domain.extras.map((row) =>
        row.label === '卫生间贴砖灌砂浆包管'
          ? { ...row, price: 250, note: '单管250元/条，双管350元/条' }
          : row,
      ),
      pipe_box_material_reference: [
        { material: 'fiber_cement_board', unit: '元/㎡', price: 40, evidence: '夹具价' },
        { material: 'mortar', unit: '元/m³', price: 320, evidence: '夹具价' },
      ],
    },
  };
  assert.deepEqual(pipeBoxLaborPrices(repriced), { singleCnyPerBox: 250, doubleCnyPerBox: 350 });
  assert.deepEqual(pipeBoxMaterialPrices(repriced), { boardCnyPerSqm: 40, mortarCnyPerCum: 320 });
  const costs = pipeBoxCosts({ singleCount: 3, doubleCount: 1, boardSqm: 2.644, mortarCum: 0.2016 }, repriced);
  assert.equal(costs.laborCny, 3 * 250 + 1 * 350);
  assert.equal(costs.boardCny, Math.round(2.644 * 40));
  assert.equal(costs.mortarCny, Math.round(0.2016 * 320));
  assert.equal(costs.materialCny, costs.boardCny + costs.mortarCny);
});

test('包管价：卡里缺项即抛错，不许悄悄退回旧价', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  const domain = masonryCardDomain(card);
  // extras 缺包管行
  assert.throws(
    () =>
      pipeBoxLaborPrices({
        ...card,
        domain: { ...domain, extras: domain.extras.filter((row) => row.label !== '卫生间贴砖灌砂浆包管') },
      }),
    /卫生间贴砖灌砂浆包管/,
  );
  // note 里没有双管价
  assert.throws(
    () =>
      pipeBoxLaborPrices({
        ...card,
        domain: {
          ...domain,
          extras: domain.extras.map((row) =>
            row.label === '卫生间贴砖灌砂浆包管' ? { ...row, note: '单管200元/条' } : row,
          ),
        },
      }),
    /双管/,
  );
  // 缺材料登记段
  const { pipe_box_material_reference: _dropped, ...domainWithoutMaterials } = domain;
  assert.throws(() => pipeBoxMaterialPrices({ ...card, domain: domainWithoutMaterials }), /pipe_box_material_reference/);
  // 缺砂浆行
  assert.throws(
    () =>
      pipeBoxMaterialPrices({
        ...card,
        domain: {
          ...domain,
          pipe_box_material_reference: domain.pipe_box_material_reference.filter((row) => row.material !== 'mortar'),
        },
      }),
    /mortar/,
  );
});

test('包管价：材料行单位不匹配即抛错，不得按元/㎡、元/m³悄悄换算（Codex review 5939002602 blocking）', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  const domain = masonryCardDomain(card);
  const withUnit = (material: string, unit: string) => ({
    ...card,
    domain: {
      ...domain,
      pipe_box_material_reference: domain.pipe_box_material_reference.map((row) =>
        row.material === material ? { ...row, unit } : row,
      ),
    },
  });
  // 板材改成按张卖：35 元/张不能当 35 元/㎡ 乘面积，数值不变对账也发现不了。
  assert.throws(() => pipeBoxMaterialPrices(withUnit('fiber_cement_board', '元/张')), /fiber_cement_board.*元\/张.*元\/㎡/);
  // 砂浆改成按吨卖：300 元/t 不能当 300 元/m³ 乘体积。
  assert.throws(() => pipeBoxMaterialPrices(withUnit('mortar', '元/t')), /mortar.*元\/t.*元\/m³/);
});

test('包管价：人工行单位不匹配即抛错，不得按元/条悄悄算（Codex review 5939967533 blocking）', () => {
  const card = activeMasonryCard(parseMasonryQuotes(readFileSync('config/masonry-labor.yaml', 'utf8')));
  const domain = masonryCardDomain(card);
  const withLaborUnit = (unit: string) => ({
    ...card,
    domain: {
      ...domain,
      extras: domain.extras.map((row) =>
        row.label === '卫生间贴砖灌砂浆包管' ? { ...row, unit } : row,
      ),
    },
  });
  // 单管价改成按米卖：200 元/m 不能当 200 元/条乘盒数，数值不变对账也发现不了。
  assert.throws(() => pipeBoxLaborPrices(withLaborUnit('元/m')), /卫生间贴砖灌砂浆包管.*元\/m.*元\/条/);
  // 单位正确时读数不变。
  assert.deepEqual(pipeBoxLaborPrices(withLaborUnit('元/条')), { singleCnyPerBox: 200, doubleCnyPerBox: 300 });
});
