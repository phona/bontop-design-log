// verify-facts.ts
// 非几何数据对账门禁入口：load 登记表 → 构造 workspace → 调引擎 → 打印 → exit。
// 与 12 道几何/机电门禁的分工见 shared/facts-lint.ts 头部注释。
// 维护铁律：本脚本只报告问题，不修数据；任何修改都必须落到 config/*.yaml / docs / schedule
// 的对应条目上，再由业主/设计侧确认后重新跑本门禁。
//
// 2026-10-14「预算计算架构根治」三道强制对账之一（**量对账**）的机器源在这里预算：
//   `budget.masonry`   shared/masonry-takeoff.ts 实算（瓦工算量唯一实现，经
//                      server/budget-calculator.ts 已导出的 loadMasonryTakeoff 装载——
//                      装载逻辑也只有一份，本脚本不另写一套 YAML 解析）。
//   `budget.line_items` 跑一遍真实 BudgetCalculator，取快照 lineItems 的逐 topic 数量。
//                      **这是「预算实际在用的量」**，不是复算——复算同一个函数等于没对账。
//   `budget.cabinet`  config/house.yaml 的已放置柜体段几何（独立于 budget-calculator 解析）。
// 2026-11-30 测试架构迁移（任务书 §1 ①）新增三个族（families.md ⑤⑥⑦ 原先无任何契约）：
//   `budget.paint`    shared/paint-scope.ts 实算，经 server/paint-cost-comparison.ts 的
//                     computePaintScopeForLayout 装载（与 server/budget-calculator.ts:324
//                     同一调用形态；inputs 默认 loadPaintScopeInputs()）。
//   `budget.ceiling`  shared/ceiling-takeoff.ts 实算，经 server/config-loader.ts 的
//                     loadCeilingConfig + 房间净高装载（与 budget-calculator.ts:349 同一形态）。
//   `budget.mep`      shared/mep-takeoff.ts 实算，装载块与 scripts/project/mep-takeoff.ts
//                     逐行同形（点位/路由/回路解析复用本文件已有的 factsPlacementIndexes /
//                     mepSources，不另写一套几何）。
// 全部与 config/facts.yaml 里 `quantity_parity` 契约声明的登记侧（control.yaml
// `quantity_declared`）一起，被 shared/facts-lint.ts 的 runQuantityParity 逐项比对。
//
// 取不到机器源时必须红（契约报 parity_unresolvable），不许静默跳过——跳过一次的那一侧
// 从此再也对不上，而门禁是绿的。这正是 2026-10-13 之前墙砖五套值能长期共存的原因。
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { lintFacts, type FactsRegistry, type FactsWorkspace } from '../../../shared/facts-lint.js';
import { endpointSourcesFromFacts, parseMepCoordination, resolveMepEndpoint, resolveMepRoutes, validateMepCoordination } from '../../../shared/mep-hvac-coordination-schema.js';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import { resolveCatalogPlumbingHeights } from '../../../server/plumbing-height-context.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { parseCeilingZones } from '../../../shared/project-render-facts-schema.js';
import { BudgetCalculator, loadMasonryTakeoff } from '../../../server/budget-calculator.js';
import { activeMasonryCard, loadMasonryQuotes, nicheCosts, pipeBoxCosts } from '../../../server/masonry-quotes.js';
import { loadModelPackageLinks } from '../../../server/model-package-links.js';
import { ALL_MODEL_TARGET } from '../../../shared/package-objects.js';
import { loadOverlayDoc } from '../../../server/overlay-merge.js';
import { computePaintScopeForLayout } from '../../../server/paint-cost-comparison.js';
import { loadCeilingConfig } from '../../../server/config-loader.js';
import { computeCeilingTakeoff } from '../../../shared/ceiling-takeoff.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit, type TakeoffControl } from '../../../shared/mep-takeoff.js';
import type { CurrentScheme, ElectricalPoint, PlumbingPoint, ResolvedLayout } from '../../../shared/types.js';

const REGISTRY = 'config/facts.yaml';
const REPO_ROOT = process.cwd();

const load = (p: string): any => yaml.load(fs.readFileSync(p, 'utf8'));

function rel(relPath: string): string { return path.join(REPO_ROOT, relPath); }

function readText(relPath: string): string | null {
  try { return fs.readFileSync(rel(relPath), 'utf8'); } catch { return null; }
}

function loadDoc(relPath: string): unknown | null {
  const text = readText(relPath);
  if (text === null) return null;
  try { return relPath.endsWith('.json') ? JSON.parse(text) : yaml.load(text); } catch { return null; }
}

function grepText(relPath: string, re: RegExp): RegExpExecArray[] {
  const text = readText(relPath);
  if (text === null) return [];
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  global.lastIndex = 0;
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = global.exec(text)) !== null) {
    out.push(m);
    if (m[0].length === 0) global.lastIndex += 1;
  }
  return out;
}

function walk(roots: string[], skip: RegExp): string[] {
  const out: string[] = [];
  const queue = roots.map((r) => rel(r)).filter((p) => fs.existsSync(p));
  const seen = new Set<string>();
  while (queue.length) {
    const abs = queue.shift()!;
    if (seen.has(abs)) continue;
    seen.add(abs);
    let stat: fs.Stats;
    try { stat = fs.statSync(abs); } catch { continue; }
    if (stat.isDirectory()) {
      if (skip.test(path.basename(abs))) continue;
      for (const entry of fs.readdirSync(abs)) queue.push(path.join(abs, entry));
      continue;
    }
    out.push(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
  }
  return out.sort();
}

// ── datasets：入口预计算的派生数据 ──────────────────────────────────────────
const geometry = loadDoc('config/layout/model-geometry.yaml') as any;
// S1 搬迁（issue #98）：原 config/layout/overlay.yaml 拆为 envelope 三文件，合并取 elements
const overlay = loadOverlayDoc() as any;

const vertices = new Map<string, { x: number; z: number }>(
  ((geometry?.vertices ?? []) as any[]).map((v) => [v.id, { x: v.x, z: v.z }]),
);
const polyOf = (boundary: unknown): Array<{ x: number; z: number }> =>
  (Array.isArray(boundary) ? boundary : [])
    .map((id) => (typeof id === 'string' ? vertices.get(id) : undefined))
    .filter((p): p is { x: number; z: number } => Boolean(p));

const layoutRooms: Array<{ id: string; polygon: Array<{ x: number; z: number }> }> = [];
for (const room of (geometry?.rooms ?? []) as any[]) layoutRooms.push({ id: room.id, polygon: polyOf(room.boundary) });
if (geometry?.platform) layoutRooms.push({ id: geometry.platform.id, polygon: polyOf(geometry.platform.boundary) });

const layoutFloorRegions = ((overlay?.elements ?? []) as any[])
  .filter((e) => e?.type === 'floor_region')
  .map((e) => ({
    id: e.id,
    // follow：有意声明「跟随某房间地材」的子区域，与房间重叠是设计而非缺陷（引擎按约定忽略）
    follow: typeof e.follow === 'string' ? e.follow : null,
    points: (e.points ?? []).map((p: any) => ({ x: p.x, z: p.z })),
  }));

// ── mep 契约用的端点坐标 / 房间净高（c.mep_layer_below_drop_bottom 的输入）────────
// 端点解析直接复用 shared/mep-hvac-coordination-schema.ts 的
// endpointSourcesFromFacts + resolveMepEndpoint——与 scripts/verify/mep/verify-mep-lint.ts
// 走**同一套**解析逻辑，保证 facts 契约与 verify:mep 的吊顶净空告警对同一批点位给出同一结论。
// 房间净高复刻 SceneBuilder.addCeilingZones：`rooms.find(r => r.id === zone.room)?.height ?? 2.8`，
// 与 CeilingZoneBuilder 的 topY = ceilingHeight − thickness + SLAB_EPS 同口径。
const mepDocs = ['config/electrical.yaml', 'config/plumbing.yaml', 'config/model/envelope/ceiling.yaml', 'config/hvac.yaml']
  .map((p) => ({ p, doc: loadDoc(p) as any }));

const mepEndpoints: Record<string, { x: number; z: number; y?: number }> = {};
// （二阶段 S1）点位宿主墙索引（S1）与 mount 家具宿主索引（S2）一律取 buildPlacementIndexes
// 产物，与 verify:mep 同一解算；家具解算诊断由 verify:furniture 门禁负责，本文件不重复计入。
const factsCatalog = ProjectCatalog.load('.');
const factsPlumbingHeights = resolveCatalogPlumbingHeights(factsCatalog, mepDocs[1]?.doc as Parameters<typeof resolveCatalogPlumbingHeights>[1]);
const factsPlacementIndexes = buildPlacementIndexes({ geometry: { walls: factsCatalog.getWalls() }, furnishings: factsCatalog.getFurnishings(), anchors: { rooms: new Map(factsCatalog.getRooms().map((room) => [room.id, room])) } });
const mepSources = mepDocs.length ? endpointSourcesFromFacts({
  electrical: mepDocs[0].doc,
  plumbing: mepDocs[1].doc,
  ceiling: parseCeilingZones(fs.readFileSync('config/model/envelope/ceiling.yaml', 'utf8')), // 物化入口：舱内机 x/z 派生（裸读 doc 内机无坐标）
  hvac: mepDocs[3].doc,
}, factsPlacementIndexes.pointWalls, factsPlacementIndexes.mountHosts, factsPlumbingHeights.heights) : undefined;
if (mepSources) {
  const mepConfig = loadDoc('config/mep-hvac-coordination.yaml') as { routes?: unknown[] } | null;
  const wanted = new Set<string>();
  for (const route of (mepConfig?.routes ?? []) as Array<Record<string, unknown>>) {
    if (!route || typeof route !== 'object') continue;
    for (const side of [route.from, route.to]) if (typeof side === 'string') wanted.add(side);
    for (const via of (Array.isArray(route.via) ? route.via : [])) {
      if (via && typeof via === 'object' && typeof (via as { id?: unknown }).id === 'string') wanted.add((via as { id: string }).id);
      // 关系型 via 步的竖井 id 也收进 wanted（解不出端点、无害；只为不漏收引用目标）。
      if (via && typeof via === 'object' && typeof (via as { shaft?: unknown }).shaft === 'string') wanted.add((via as { shaft: string }).shaft);
    }
  }
  for (const id of [...wanted].sort()) {
    const at = resolveMepEndpoint(id, mepSources);
    if (at) mepEndpoints[id] = at;
  }
}
// ── 点位解析后坐标（issue #98 S3：fact.gas_alarm_x/z 的锚点机器源）────────────
// 沿墙/挂载点位删 x/z 后（S3），坐标权威值不再住在 config/electrical.yaml 里，改由
// shared/point-placement.ts 单一解算给出。这里与上面 mep.endpoints **同一构造**
// （同一份 mepSources、同一个 resolveMepEndpoint），不另写一套几何——否则 facts 契约
// 盯的坐标会和 DXF/3D/lint 盯的不是同一个点。
const pointPositions: Record<string, { x: number; z: number }> = {};
if (mepSources) {
  for (const doc of mepDocs) {
    for (const point of (Array.isArray(doc.doc) ? doc.doc : []) as Array<{ id?: unknown }>) {
      const id = typeof point?.id === 'string' ? point.id : undefined;
      if (!id || pointPositions[id]) continue;
      const at = resolveMepEndpoint(id, mepSources);
      // 取到 6 位小数（µm）再入 dataset：解析是浮点运算，docs 镜像写的是 2 位小数 prose，
      // 不 round 会让 0.20000000000000018 ≠ 0.20 这种纯噪声判红。真实漂移（≥1µm）仍会红。
      if (at) pointPositions[id] = { x: Number(at.x.toFixed(6)), z: Number(at.z.toFixed(6)) };
    }
  }
}
const mepRoomHeights: Record<string, number> = {};
for (const room of (geometry?.rooms ?? []) as any[]) {
  if (room?.id && typeof room.height === 'number') mepRoomHeights[room.id] = room.height;
}
if (geometry?.platform?.id && typeof geometry.platform.height === 'number') {
  mepRoomHeights[geometry.platform.id] = geometry.platform.height;
}

const coverageFiles = [
  ...fs.readdirSync(rel('config')).filter((f) => f.endsWith('.yaml')).map((f) => `config/${f}`),
  ...fs.readdirSync(rel('config/layout')).filter((f) => f.endsWith('.yaml')).map((f) => `config/layout/${f}`),
  ...fs.readdirSync(rel('config/model/envelope')).filter((f) => f.endsWith('.yaml')).map((f) => `config/model/envelope/${f}`),
  ...fs.readdirSync(rel('config/render')).filter((f) => f.endsWith('.yaml')).map((f) => `config/render/${f}`),
  ...fs.readdirSync(rel('data')).filter((f) => f.endsWith('.json')).map((f) => `data/${f}`),
].sort();
// 注：本清单自动收录 config/*.yaml，因此 config/decision-knowledge.yaml（issue #98 S2 的 DEC
// 知识载体）也在内——它的两个顶层字段 entries（真·不可再生的知识）与 retired（其余条目的
// 墓碑一行）由 shared/facts-lint.ts 的 c.dec_unique / c.dec_ref_resolvable / repair_channel 存在性校验读取，
// 漏登记任一字段即 field_uncovered warning。

// ── 量对账（quantity_parity）的机器源 ─────────────────────────────────────────
//
// 三个数据集，三个**互相独立**的来源，缺一个对账就不成立：
//   ① `budget.masonry`    —— 瓦工算量唯一实现（shared/masonry-takeoff.ts）的实算值；
//   ② `budget.line_items` —— 真实 BudgetCalculator 跑出来的快照里，各 topic 实际计价的量。
//                            「预算真的在用什么数」只能这样取；复算同一个函数等于没对账。
//   ③ `budget.cabinet`    —— house.yaml 已放置柜体段几何（不经过 budget-calculator 的解析）。
//
// 全部包在 try 里：装载失败时 datasets 里**不放这个键**，契约随即报
// `parity_unresolvable`（error）——「对不了账」本身必须是红的，不能当成通过。

function computeBudgetParityDatasets(): Record<string, unknown> {
  const catalog = ProjectCatalog.load('.');
  const takeoff = loadMasonryTakeoff(catalog);
  // 包管价（2026-11-17 第二轮，Codex major）：与生成器共用 pipeBoxCosts——
  // 同一份卡价实算，既是 c.masonry_pipe_box_labor/material_parity 的机器源，
  // 也是生成器金额的交叉核对。卡价一变，两侧同动、契约即红，逼着有意重钉登记。
  const pipeBoxPrices = pipeBoxCosts(
    {
      singleCount: takeoff.pipeBoxSingleCount,
      doubleCount: takeoff.pipeBoxDoubleCount,
      boardSqm: takeoff.pipeBoxBoardSqm,
      mortarCum: takeoff.pipeBoxMortarCum,
    },
    activeMasonryCard(loadMasonryQuotes()),
  );
  const nichePrices = nicheCosts(
    { singleCount: takeoff.nicheSingleCount, doubleCount: takeoff.nicheDoubleCount },
    activeMasonryCard(loadMasonryQuotes()),
  );

  // ② 真实预算快照的逐 topic 计价量。方案取当前选型（floor/wall/paint/hvac/cabinet/countertop），
  //    与 tests/server/budget-calculator.test.ts 的基线方案一致——换选型只换单价，不换量。
  const rules = load('config/design-rules.yaml');
  const scheme: CurrentScheme = {
    updatedAt: new Date().toISOString(),
    selections: {
      floor: { default: 'floor_tile_01', roomOverrides: {} },
      wall: { default: 'wall_tile_01', roomOverrides: {} },
      paint: { default: 'latex_paint_01', roomOverrides: {} },
      hvac: { default: 'A2', roomOverrides: {} },
      cabinet: { default: 'cabinet_board_01', roomOverrides: {} },
      countertop: { default: 'quartz_stone_01', roomOverrides: {} },
    },
  };
  const snapshot = new BudgetCalculator(catalog, rules).calculate(scheme);
  const lineItems: Record<string, number> = {};
  for (const item of snapshot.lineItems) {
    lineItems[item.topic] = (lineItems[item.topic] ?? 0) + item.quantity;
  }

  // ③ house.yaml 已放置柜体段。countertop 必须含 kitchen_countertop_bridge（house.yaml 注释：
  //    「只是连续台面，不生成柜体」）——柜体量不含它、台面量含它，两件事 house.yaml 自己分开。
  const house = load('config/house.yaml');
  const kitchen = (house?.furnishings?.kitchen ?? []) as Array<Record<string, unknown>>;
  const runs = kitchen.filter((item) => item.type === 'kitchen_cabinet_run');
  const bridges = kitchen.filter((item) => item.type === 'kitchen_countertop_bridge');
  const runLengthM = runs.reduce((sum, run) => sum + Number(run.length ?? 0), 0);
  const bridgeLengthM = bridges.reduce((sum, run) => sum + Number(run.length ?? 0), 0);
  const projectedAreaSqm = runs.reduce((sum, run) => sum + Number(run.length ?? 0) * Number(run.cabinetHeight ?? 0), 0);

  // ④ 涂漆算量（families ⑤，2026-11-30 迁移新增）：与 server/budget-calculator.ts:324
  //    同一装载（同一函数、默认 inputs=loadPaintScopeInputs()），不另写一套 YAML 解析。
  //    其中 ordinaryAreaSqm（净墙+顶+普通漆窗台）同时受 c.paint_area_parity 第三侧
  //    budget.line_items.paint 对账——「预算实际在用的量」与算量实现互证。
  const paintScope = computePaintScopeForLayout(
    { rooms: catalog.getRooms(), walls: catalog.getWalls() } as unknown as ResolvedLayout,
    catalog,
  );

  // ⑤ 吊顶算量（families ⑥，2026-11-30 迁移新增）：与 server/budget-calculator.ts:349
  //    同一装载（loadCeilingConfig + 房间净高表）。
  const ceilingTakeoff = computeCeilingTakeoff(
    loadCeilingConfig(),
    catalog.getRooms().map((room) => ({ id: room.id, height: room.height })),
  );

  // ⑥ MEP 算量（families ⑦，2026-11-30 迁移新增）：装载块与 scripts/project/mep-takeoff.ts:33-89
  //    逐行同形。点位宿主/mount 索引与端点解算复用本文件已有的 factsPlacementIndexes /
  //    mepSources（同一构造，不另写一套几何）；routes/topology 按 config/mep-takeoff.yaml 的
  //    sources 注册表读取。mepSources 恒有值（mepDocs 四份文件硬编码在上方），取不到即抛——
  //    由外层 try 转为 parity_unresolvable，不静默给 0。
  if (!mepSources) throw new Error('mep 端点源缺失（config/{electrical,plumbing,model/envelope/ceiling,hvac}.yaml 之一不可读）');
  const mepRules = load('config/mep-takeoff.yaml') as MepTakeoffRules;
  const mepCoordination = parseMepCoordination(fs.readFileSync(mepRules.sources.routes, 'utf8'));
  const mepTopology = load(mepRules.sources.circuits) as { circuits: TakeoffCircuit[]; controls?: TakeoffControl[] };
  validateMepCoordination(mepCoordination, mepSources);
  const mepResolution = resolveMepRoutes(mepCoordination, mepSources);
  const mepTakeoff = computeMepTakeoff({
    electrical: mepDocs[0].doc as ElectricalPoint[],
    plumbing: mepDocs[1].doc as PlumbingPoint[],
    circuits: mepTopology.circuits ?? [],
    controls: mepTopology.controls ?? [],
    routes: mepCoordination.routes,
    resolution: mepResolution,
    rules: mepRules,
    penetrationWalls: catalog.getWalls(),
    plumbingHeights: factsPlumbingHeights.heights,
    alterationPenetrations: mepCoordination.alteration_penetrations.length,
  });

  return {
    'budget.masonry': {
      wallTileSqm: takeoff.wallTileSqm,
      sillTileSqm: takeoff.sillTileSqm,
      totalTileSqm: takeoff.totalTileSqm,
      // 包管盒派生量（2026-11-17 入账；Codex blocking② 的对账腿）：
      // 板材 = 盒面、砂浆 =（盒截面 − 管截面合计）× 高，均由 pipe_box 声明派生。
      pipeBoxCount: takeoff.pipeBoxCount,
      pipeBoxSingleCount: takeoff.pipeBoxSingleCount,
      pipeBoxDoubleCount: takeoff.pipeBoxDoubleCount,
      pipeBoxTileSqm: takeoff.pipeBoxTileSqm,
      pipeBoxBoardSqm: takeoff.pipeBoxBoardSqm,
      pipeBoxMortarCum: takeoff.pipeBoxMortarCum,
      pipeBoxLaborCny: pipeBoxPrices.laborCny,
      pipeBoxMaterialCny: pipeBoxPrices.materialCny,
      nicheCount: takeoff.nicheCount,
      nicheLaborCny: nichePrices.laborCny,
      wallRegionCount: takeoff.regions.filter((region) => region.kind === 'wall').length,
      sillRegionCount: takeoff.regions.filter((region) => region.kind === 'sill').length,
      dryFloorSqm: takeoff.dryFloorSqm,
      wetFloorSqm: takeoff.wetFloorSqm,
      // 人工侧口径：base.json masonry.labor 的 `floor`（干区）+ `wet_floor_tile`（湿区）两行之和。
      // 与材料侧（lineItems[topic=floor]）必须同值——旧口径两侧差 3.75㎡（主走廊）就是这里漏的。
      totalFloorSqm: takeoff.dryFloorSqm + takeoff.wetFloorSqm,
      floorRegionExtraSqm: takeoff.floorRegionExtraSqm,
      // floorRegionInternalSqm（客卫开放洗漱区由湿区转入干档的内部材质区，2026-11-27）：
      // 它是「显形清单」语义而非计价量，本身不建契约；这里入 dataset 只为让
      // c.floor_region_internal_parity 有机器侧（families.md ③④ 的登记对账腿）。
      floorRegionInternalSqm: takeoff.floorRegionInternalSqm,
      totalRoomFloorSqm: takeoff.totalRoomFloorSqm,
    },
    'budget.line_items': lineItems,
    'budget.cabinet': {
      runLengthM,
      bridgeLengthM,
      countertopLengthM: runLengthM + bridgeLengthM,
      projectedAreaSqm,
      runCount: runs.length,
      bridgeCount: bridges.length,
    },
    // ⑦ 涂漆（键名与 PaintScopeResult 一致；普通漆计价面积 = 净墙 + 顶 + 普通漆窗台）。
    'budget.paint': {
      grossWallAreaSqm: paintScope.grossWallAreaSqm,
      doorGapAreaSqm: paintScope.doorGapAreaSqm,
      windowGapAreaSqm: paintScope.windowGapAreaSqm,
      netWallAreaSqm: paintScope.netWallAreaSqm,
      ceilingAreaSqm: paintScope.ceilingAreaSqm,
      ordinarySillAreaSqm: paintScope.ordinarySillAreaSqm,
      antiMoldSqm: paintScope.antiMoldSqm,
      ordinaryAreaSqm: paintScope.ordinaryAreaSqm,
      grossAreaSqm: paintScope.grossAreaSqm,
      netAreaSqm: paintScope.netAreaSqm,
    },
    // ⑧ 吊顶（计价口径小计见 byClass；gypsumPanelCount 当前为 0——石膏板按㎡计价，
    //    板块数只有铝扣板有，见 aluminumBucklePanelCount）。
    'budget.ceiling': {
      zoneCount: ceilingTakeoff.zones.length,
      gypsumBoardM2: ceilingTakeoff.gypsumBoardM2,
      aluminumBuckleM2: ceilingTakeoff.aluminumBuckleM2,
      aluminumBucklePanelCount: ceilingTakeoff.aluminumBucklePanelCount,
      curtainBoxM2: ceilingTakeoff.curtainBoxM2,
      curtainBoxLinearM: ceilingTakeoff.curtainBoxLinearM,
      dryingRackM2: ceilingTakeoff.dryingRackM2,
      edgeDropLinearM: ceilingTakeoff.edgeDropLinearM,
      edgeDropNetAreaM2: ceilingTakeoff.edgeDropNetAreaM2,
      flatNetAreaM2: ceilingTakeoff.flatNetAreaM2,
      totalNetAreaM2: ceilingTakeoff.totalNetAreaM2,
      totalExpandedAreaM2: ceilingTakeoff.totalExpandedAreaM2,
      gypsumPanelCount: ceilingTakeoff.byClass.gypsum_board?.panelCount ?? 0,
    },
    // ⑨ MEP（口径均为 shared/mep-takeoff.ts 的计价/覆盖度字段；
    //    强/弱电管长取计价口径 strongPowerTotalM/weakPowerTotalM，不是 drawnM 逻辑口径）。
    'budget.mep': {
      strongPowerTotalM: mepTakeoff.conduit.strongPowerTotalM,
      weakPowerTotalM: mepTakeoff.conduit.weakPowerTotalM,
      drainageConduitM: mepTakeoff.conduit.drainageM,
      waterSupplyConduitM: mepTakeoff.conduit.waterSupplyM,
      pipeTotalDrainageM: mepTakeoff.pipe.totalDrainageM,
      pipeTotalWaterM: mepTakeoff.pipe.totalWaterM,
      dualControlExtraM: mepTakeoff.wire.dualControlExtraM,
      boxes: mepTakeoff.devices.boxes,
      breakersTotal: mepTakeoff.devices.breakers.total,
      routedPointCount: mepTakeoff.coverage.routedPointIds.length,
    },
  };
}

let budgetParityDatasets: Record<string, unknown> = {};
try {
  budgetParityDatasets = computeBudgetParityDatasets();
} catch (error) {
  // 不在这里 console.error 后继续：机器源缺失由契约报 error。这里只留一条可读的 stderr 痕迹，
  // 避免「门禁红了但看不出红在哪」。
  console.error(`facts 量对账机器源装载失败（相关 quantity_parity 契约将报 parity_unresolvable）：${error instanceof Error ? error.message : String(error)}`);
}

// ── 对象关联（issue #191）的机器源：链接 scope 解析结果 + control/acceptance 登记 ──
// 引擎只做集合对账（facts-lint 的 object_link）；这里负责把「解析出的对象集」与
// 「control.yaml / acceptance.yaml 的显式登记」配成同一形状。解析只有
// shared/package-objects.ts 一份实现，本脚本不重算选择器。
function buildPackageObjectsDataset(): unknown {
  const modelLinks = loadModelPackageLinks();
  const controlDoc = loadDoc('schedule/phase-1/control.yaml') as any;
  const acceptanceDoc = loadDoc('config/acceptance.yaml') as any;
  if (!controlDoc?.work_packages || !acceptanceDoc?.phases) {
    throw new Error('control.yaml 或 acceptance.yaml 缺 work_packages/phases');
  }
  const refsByCheck = new Map<string, string[]>();
  for (const pkg of controlDoc.work_packages) {
    for (const ref of pkg.acceptance_refs ?? []) refsByCheck.set(ref, [...(refsByCheck.get(ref) ?? []), pkg.id]);
  }
  const declaredTargets = new Map<string, string[] | null>();
  for (const pkg of controlDoc.work_packages) {
    declaredTargets.set(pkg.id, Array.isArray(pkg.targets) ? pkg.targets as string[] : null);
  }
  const unionOf = (packageIds: string[]): string[] => {
    const merged = new Set<string>();
    for (const packageId of packageIds) {
      for (const id of declaredTargets.get(packageId) ?? []) merged.add(id);
    }
    return merged.has(ALL_MODEL_TARGET) ? [ALL_MODEL_TARGET] : [...merged].sort();
  };

  const packages = controlDoc.work_packages.map((pkg: any) => {
    const links = modelLinks.links.filter((link) => link.budget_ref.id === pkg.id);
    const resolutions = links.map((link) => modelLinks.objectResolutions?.[link.id]);
    const merged = new Set<string>();
    for (const resolution of resolutions) {
      for (const id of resolution?.objectIds ?? []) merged.add(id);
    }
    return {
      id: pkg.id as string,
      targets: declaredTargets.get(pkg.id) ?? null,
      resolved: merged.has(ALL_MODEL_TARGET) ? [ALL_MODEL_TARGET] : [...merged].sort(),
      link_ids: links.map((link) => link.id),
      project_scope: links.some((link) => link.mapping_status === 'project_scope'),
      unresolved: resolutions.flatMap((resolution) => resolution?.unresolved ?? []),
    };
  });

  const links = modelLinks.links.map((link) => {
    const resolution = modelLinks.objectResolutions?.[link.id];
    const selectors = (link.scope ?? []).flatMap((ref) =>
      (['room_ids', 'types'] as const)
        .filter((field) => (ref.select[field] ?? []).length > 0)
        .map((field) => ({source: ref.source, field, values: [...(ref.select[field] ?? [])]})));
    return {
      id: link.id,
      package_id: link.budget_ref.id,
      mapping_status: link.mapping_status,
      selectors,
      resolved_count: resolution?.objectIds.length ?? 0,
      unresolved: resolution?.unresolved ?? [],
    };
  });

  const acceptance = acceptanceDoc.phases.flatMap((phase: any) => phase.items ?? []).map((item: any) => {
    const packagesForItem = [...(refsByCheck.get(item.id) ?? [])].sort();
    const fromPackages = Array.isArray(item.objects?.from_packages) ? item.objects.from_packages as string[] : null;
    return {
      id: item.id as string,
      packages: packagesForItem,
      from_packages: fromPackages,
      derived_from_refs: unionOf(packagesForItem),
      derived_from_declared: unionOf(fromPackages ?? []),
    };
  });

  return {packages, links, acceptance};
}

let packageObjectsDataset: unknown = null;
try {
  packageObjectsDataset = buildPackageObjectsDataset();
} catch (error) {
  // 机器源缺失由契约报 object_link_dataset_missing；这里只留可读痕迹。
  console.error(`facts 对象关联数据集装载失败（c.package_targets / c.model_package_link_ids_only / c.acceptance_objects 将报错）：${error instanceof Error ? error.message : String(error)}`);
}

const registryDoc = loadDoc(REGISTRY) as FactsRegistry | null;
if (registryDoc === null) {
  console.error(`FAIL facts registry 不可解析：${REGISTRY}`);
  process.exit(1);
}
const workspace: FactsWorkspace = {
  read: readText,
  load: loadDoc,
  grep: grepText,
  datasets: {
    // T1 scan 与 T3 fk/mutex 的文件全集（引擎再按 include/exclude/scope 过滤）。
    // 注意：登记表自身（config/facts.yaml）引用事实而不承载事实，必须从扫描域里排除，
    // 否则它写的每一个 `ref: 'DEC-045'` / 反引号 id 都会被当成真引用，既虚增计数又污染定位。
    // Evidence images must not be decoded as UTF-8 and regex-scanned for
    // project identifiers; binary bytes can coincidentally match an ID.
    'scan.files': walk(['config', 'docs', 'schedule'], /^(node_modules|\.git)$/)
      .filter((f) => f !== REGISTRY && !/\.(?:png|jpe?g|webp|gif|pdf|glb|mp4)$/i.test(f)),
    'contract.files': [...walk(['config', 'shared', 'docs', 'schedule', 'server', 'app', 'scripts', 'tests', 'contracts', 'renders', 'survey', 'cad', 'assets', 'data'], /^(node_modules|\.git)$/), 'README.md']
      .filter((f) => f !== REGISTRY && !/\.(?:png|jpe?g|webp|gif|pdf|glb|mp4)$/i.test(f)),
    'coverage.files': coverageFiles,
    'layout.rooms': layoutRooms,
    'layout.floor_regions': layoutFloorRegions,
    // 量对账（quantity_parity）的机器源：瓦工算量实算 / 预算实际计价量 / house.yaml 柜体段几何。
    ...budgetParityDatasets,
    // MEP 契约（c.mep_layer_below_drop_bottom）的端点坐标与房间净高。
    'mep.endpoints': mepEndpoints,
    'points.resolved': pointPositions,
    'mep.room_heights': mepRoomHeights,
    // 对象关联（issue #191）：object_link 契约的数据集。
    'package_objects': packageObjectsDataset,
  },
};

const result = lintFacts(registryDoc, workspace);
const byCode = (issues: typeof result.errors) => {
  const map = new Map<string, number>();
  for (const i of issues) map.set(i.code, (map.get(i.code) ?? 0) + 1);
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
};

console.log('facts 对账（T1 发现 / T2 事实 / T3 契约 / T4 覆盖）：');
console.log(`  登记表 ${REGISTRY}：facts ${(registryDoc.facts ?? []).length} 条、contracts ${(registryDoc.contracts ?? []).length} 条、coverage ${(registryDoc.coverage ?? []).length} 条、scalars ${(registryDoc.scan?.scalars ?? []).length} 个`);
for (const issue of result.errors) console.log(`FAIL [${issue.code}] ${issue.location ?? '-'} ${issue.message}`);
for (const issue of result.warnings) console.log(`WARN [${issue.code}] ${issue.location ?? '-'} ${issue.message}`);
console.log(`  错误码分布：${byCode(result.errors).map(([c, n]) => `${c}=${n}`).join(', ') || '无'}`);
console.log(`  警告码分布：${byCode(result.warnings).map(([c, n]) => `${c}=${n}`).join(', ') || '无'}`);
for (const line of result.notes ?? []) console.log(`  INFO ${line}`);

console.log(result.errors.length
  ? `verify-facts: ${result.errors.length} fail(s), ${result.warnings.length} warning(s)`
  : `verify-facts: OK (${result.warnings.length} warning(s))`);
// 必须用 exitCode 自然退出，不许 process.exit()：stdout 是管道时（CI 捕获、测试 spawnSync）
// console.log 的写入是异步的，process.exit() 不等 flush 就终止进程——尾部输出整段丢失、
// 退出码仍为 0。2026-10-28 实测：并发争用下 35KB 输出被截到 28KB（WARN 之后的契约行全丢），
// budget-parity-contracts / mep-guidance-baseline / facts-lint 三个 spawn 本脚本的用例
// 在 master 血统提交上间歇假红，同一 commit rerun 即绿。本脚本无 watcher/timer 挂住事件循环，
// 设 exitCode 后 Node 会在 stdout 排空后自然退出，退出码不变。
process.exitCode = result.errors.length ? 1 : 0;
