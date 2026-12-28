import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepEndpoint,
  resolveMepRoutes,
  type MepEndpointSources,
} from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { ElectricalPointSchema, parseCeilingZones, parseElectricalPoints, parsePlumbingPoints, parseProjectHvacFacts, validateProjectHvacFacts } from '../../shared/project-render-facts-schema.js';
import { pointWallIndexFromElements, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { buildHvacBuilderSources, buildHvacEntityDescriptors, expectedHvacExportIds } from '../../shared/render/HvacBuilder.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { CeilingZone, ElectricalPoint, FurnishingsYaml, HvacDiagram, HvacTerminal, ProjectRenderFacts } from '../../shared/types.js';

/**
 * issue #98 第五阶段 S1（暖通机制层）探针固化 + E8 校验；P2 段已按 S2 改写（M4 语义反转）。
 *
 * 设计文档 tmp/capture/migration/phase5-survey.md §4.5-S1 验收铁律 ②：「探针 P1/P2/D 类漂移
 * 固化为测试（改 terminal/anchor 坐标 → 门禁必须红）」；P2 类原注明「迁移期断言」（M4）。
 * S2 已把 3 条送/回风路线的 inline `to:` 改绑 terminal id——P2 的「terminal 移位 → MEP 端点
 * 留原地、门禁红」断言随之语义反转为「端点跟随 + to_height 一致性」（§4.5-S2 范围明文），
 * 改写后的断言见下方三个「S2 改绑后」测试；本文件其余探针（P1/D/E8/E2/E7）不变。
 */

const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const hvacFacts = parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8'));
const plan = hvacFacts.plans[0];
const diagram = plan.diagram;
const mepConfig = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as Parameters<typeof resolveLayout>[0]);
const pointWalls = pointWallIndexFromElements(realLayout.walls);
const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
// 二阶段 S1 起家具宿主索引须走 buildPlacementIndexes 统一解算：anchor 家具无手写 x/z，
// 直读 x/z 的 pointMountHostIndex 会把它静默排除，锚定点位随即断引用。
const { mountHosts } = buildPlacementIndexes({ geometry: { walls: realLayout.walls }, furnishings: house.furnishings ?? {} });

function sourcesOf(hvac: ProjectRenderFacts['hvac'] = hvacFacts, points: ElectricalPoint[] = electrical): MepEndpointSources {
  return endpointSourcesFromFacts({ electrical: points, plumbing, ceiling, hvac }, pointWalls, mountHosts);
}

/**
 * 3 条送/回风路线的改绑点名（A §3.4 / B F1 两轨一致；issue #98 S2 已改绑 to: <terminal id>）。
 * S2 验收铁律：resolveMepEndpoint 解出的端点必须与 terminal 声明位置逐位相等（≤1e-9），
 * to_height 必须等于 terminal.position.y——terminal.position 是唯一源，不再另存一份
 * 字面内联副本（S1 迁移期断言的 inline 表已删）。
 */
const REBOUND_AIR_ROUTES = [
  { route: 'return-air-living', terminal: 'return_living' },
  { route: 'supply-air-dining', terminal: 'supply_dining' },
  { route: 'return-air-dining', terminal: 'return_dining' },
] as const;

test('S2 改绑后：3 条送/回风路线 to 按 id 绑定 terminal，解出端点与原内联值逐位相等', () => {
  // S2 新语义（设计文档 §4.5-S2 / M4 改写，替代 S1 的「inline to 逐位副本」迁移期断言）：
  // ① to 必须是 terminal id（内联坐标副本已消灭，净减指标 1：5→0）；
  // ② resolveMepEndpoint(terminal id) 解出的 x/z 与原内联值逐位相等（≤1e-9）——resolver 的
  //    terminal 分支回 {x,z}（schema.ts:349-350），y 由 to_height 承担（mepRoutePoints 的
  //    y = to_height ?? to.y，schema.ts:127）：改绑按构造零几何变化，坐标变了即停止条件 -3；
  // ③ to_height 两侧一致：等于原内联 y（协调标高不随改绑漂移）且等于 terminal.position.y
  //    （当前两口径重合；此后 terminal.position.y 漂移不再自动拖动路线 y，见下一测试）。
  for (const { route: routeId, terminal: terminalId } of REBOUND_AIR_ROUTES) {
    const route = mepConfig.routes.find((item) => item.id === routeId)!;
    const terminal = diagram.terminals.find((item) => item.id === terminalId)!;
    assert.equal(route.to, terminalId, `${routeId} 的 to 必须绑定 terminal id ${terminalId}，实际 ${JSON.stringify(route.to)}`);
    const resolved = resolveMepEndpoint(route.to, sourcesOf())!;
    assert.ok(resolved, `${routeId} 的 to=${terminalId} 必须经 resolveMepEndpoint 解出`);
    assert.ok(Math.abs(resolved.x - terminal.position.x) < 1e-9 && Math.abs(resolved.z - terminal.position.z) < 1e-9,
      `${routeId} 解出端点 (${resolved.x},${resolved.z}) 必须与 terminal 声明位置 (${terminal.position.x},${terminal.position.z}) 逐位相等（≤1e-9，S2 验收铁律 ①）`);
    assert.notEqual(route.to_height, undefined, `${routeId} 必须显式声明 to_height（terminal 分支丢 y，缺了就是几何变化）`);
    assert.equal(route.to_height, terminal.position.y, `${routeId} 的 to_height 必须等于 ${terminalId}.position.y ${terminal.position.y}`);
  }
});

test('S2 改绑后新语义（M4 反转）：terminal 移位 → MEP 端点跟随，路线 y 仍由 to_height 把守', () => {
  // 旧断言（S1 迁移期）「terminal 移 0.30 → MEP 端点留原地、门禁红」在 S2 改绑后语义反转：
  // inline 副本已删，端点按 id 跟随 terminal——这正是改绑的目的（单一源生效，正确行为）。
  // 新正确行为三段：① x/z 跟随；② to_height 是协调标高口径，统一出口 resolveMepRoute 的
  // 末点 y = to_height ?? 派生值 ?? to.y——terminal.position.y 漂移不得拖动路线 y（丢了
  // to_height 才会静默改几何，设计文档 §4.3 目标形态「to_height 必填」的原因）；③ id 引用不再进
  // endpoint_not_bound_to_point 兜底（mep-hvac-lint.ts 的 typeof endpoint !== 'object' 跳过）。
  const routeId = 'return-air-living';
  const singleRoute = { ...mepConfig, routes: mepConfig.routes.filter((route) => route.id === routeId) };
  const base = resolveMepRoutes(singleRoute, sourcesOf());
  // 基线端点 = return_living 终端声明位置（行 z 4.6775 为裁定居中行 DEC-2026-10-19-R02，2026-11-28 B3 北移 0.0475m，住终端声明里）。
  const baseTerminal = diagram.terminals.find((t) => t.id === 'return_living')!;
  assert.ok(Math.abs(base.routes[0].to!.x - baseTerminal.position.x) < 1e-9 && Math.abs(base.routes[0].to!.z - baseTerminal.position.z) < 1e-9,
    `基线端点须为 return_living 终端声明位置 (${baseTerminal.position.x},${baseTerminal.position.z})`);
  const shiftedDiagram: HvacDiagram = {
    ...diagram,
    terminals: diagram.terminals.map((terminal) => terminal.id === 'return_living'
      ? { ...terminal, position: { ...terminal.position, x: terminal.position.x + 0.30, y: terminal.position.y + 0.10 } }
      : terminal),
  };
  const shifted = resolveMepRoutes(singleRoute, sourcesOf({ ...hvacFacts, plans: [{ ...plan, diagram: shiftedDiagram }] }));
  assert.ok(Math.abs(shifted.routes[0].to!.x - (baseTerminal.position.x + 0.30)) < 1e-9,
    'S2 新语义：MEP 端点必须跟随 terminal（端点跟随 + to_height 一致性）');
  assert.ok(Math.abs(shifted.routes[0].to!.z - baseTerminal.position.z) < 1e-9);
  const route = mepConfig.routes.find((item) => item.id === routeId)!;
  // batch 7 风管关系化后 return-air-living 含 axis_corner 步，纯绝对 via 兼容壳
  // mepRoutePoints 按契约当场抛——改走统一出口的已解 points；断言值不变：末点 y 仍取 to_height。
  const points = shifted.routes[0].points;
  assert.equal(points[points.length - 1].y, route.to_height,
    '路线末点 y 必须仍取 to_height（terminal y +0.10 不得拖动路线 y——to_height 静默胜出口径）');
  // lint 侧：改绑后归零（verify:mep errors 130→125 的那一格），terminal 移位后同样为 0——
  // 「跟随」是正确行为，不再是 S1 时代的静默失效。
  const flagRoute = (hvac: ProjectRenderFacts['hvac']): number => {
    const result = lintMepCoordination(mepConfig, sourcesOf(hvac));
    return [...result.errors, ...result.warnings].filter((issue) => issue.code === 'endpoint_not_bound_to_point' && issue.routeId === routeId).length;
  };
  assert.equal(flagRoute(hvacFacts), 0, 'S2 改绑后：id 绑定不再被端点绑定兜底点名');
  assert.equal(flagRoute({ ...hvacFacts, plans: [{ ...plan, diagram: shiftedDiagram }] }), 0,
    '端点跟随 terminal 后同样无该条告警——副本类失效模式随改绑消失');
});

test('E4 lint 扩层（S2 改绑后）：3 条送/回风路线按 id 绑定，端点绑定兜底全配置归零', () => {
  // S1 时本断言是「5 条 inline `to:` 被 endpoint_not_bound_to_point 点名」（verify:mep errors
  // 130 里的 5 条 must_fix）；S2 改绑 to: <terminal id> 后 id 引用不进兜底，5 条归零——
  // verify:mep errors 130→125。绑定态本身（解出坐标逐位相等 + to_height 一致）由上一测试把守。
  const result = lintMepCoordination(mepConfig, sourcesOf());
  const flagged = [...result.errors, ...result.warnings].filter((issue) => issue.code === 'endpoint_not_bound_to_point');
  assert.equal(flagged.length, 0, `S2 改绑后 endpoint_not_bound_to_point 必须全配置归零，实际 ${flagged.length} 条：${flagged.map((issue) => issue.routeId).join(',')}`);
  for (const { route: routeId } of REBOUND_AIR_ROUTES) {
    const route = mepConfig.routes.find((item) => item.id === routeId)!;
    assert.equal(typeof route.to, 'string', `${routeId} 的 to 必须是 id 引用（不得回退内联坐标）`);
  }
});

test('探针 D 固化：客餐厅设备带（ceiling_living）与 8 个 band terminal（2026-12-28双出风面板带内新增下出条/回风条/面板本体+4盲段，2→8；上一态 2 = 2026-12-26业主裁定71侧槽总长1.8删南行装饰延续段，带内只剩71侧槽+底回风检修口，4→2；2026-12-25体验方案42移玄关、北立面封平，8→4；2026-12-16 侧长底短17→8） 的几何关系被钉住', () => {
  // A §3.3 探针 D：ceiling_living 南缘 5.55→5.80、terminals 不动时，lint 提及这些 terminal 的
  // 条目 0→0——「终端坐标是分区几何的字面副本」这件事今天没有任何门禁。§6.3-1（terminal 的
  // 几何父对象）未裁，S1 **不写派生分支**，只把「现值关系」钉成对账断言：任一侧坐标变化即红，
  // 逼那个裁定显式发生（停止条件 -1 的边界内：这是断言，不是解算）。
  const zone = ceiling.find((item) => item.id === 'ceiling_living')!;
  assert.ok(zone.area && zone.thickness !== undefined, 'ceiling_living 必须声明 area 与 thickness');
  const [x1, z1, x2, z2] = zone.area;
  const band = diagram.terminals.filter((terminal) =>
    terminal.position.x >= x1 - 0.01 && terminal.position.x <= x2 + 0.01
    && terminal.position.z >= z1 - 0.01 && terminal.position.z <= z2 + 0.01);
  assert.equal(band.length, 8, `设备带内风口数应为 8（2026-12-28双出风面板：71侧槽1.8 + 下出条/回风条/面板本体 + 4面板盲段；装饰延续段删除不变），实际 ${band.length}（LD 三线图脚本曾按硬编码行位静默丢 11 个）`);
  const row = (predicate: (terminal: HvacTerminal) => boolean): HvacTerminal[] => band.filter(predicate);
  const sideSouth = row((terminal) => terminal.mount_face === 'south');
  const sideNorth = row((terminal) => terminal.mount_face === 'north');
  // 检修口（system=access）是「宿主 + 注明偏移」的字面存储（A §3.3(5)），不参与「两排由带中心
  // 派生」的统计；它仍计入带内 17 个口的清点。
  const duct = (terminal: HvacTerminal): boolean => terminal.mount_face !== 'south' && terminal.mount_face !== 'north' && terminal.system !== 'access';
  const supplyBottom = row((terminal) => duct(terminal) && terminal.position.z > (z1 + z2) / 2);
  const returnBottom = row((terminal) => duct(terminal) && terminal.position.z < (z1 + z2) / 2);
  const access = row((terminal) => terminal.system === 'access');
  assert.equal(sideSouth.length + sideNorth.length + supplyBottom.length + returnBottom.length + access.length, band.length,
    '带内 4 个口必须恰好分成：南侧装 / 北侧装 / 下出风排 / 回风排 / 检修口');
  assert.equal(access.length, 0, '带内检修口当前 0 个（access_dining 已合并进 return_dining 回检一体）');
  // 2026-12-28 双出风面板后带底 7 个（下出条/回风条/面板本体+4盲段），按 kind/前缀分组断言；
  // 上一态「带底只剩 return_living 1 段」随双出风面板改版作废（z 位置推断早在 2026-12-25 弃用）。
  const bottom = band.filter((terminal) => duct(terminal));
  assert.deepEqual(bottom.map((terminal) => terminal.id), [
    'return_living', 'supply_living_down', 'panel_living',
    'LD-deco-living-panel-down-west', 'LD-deco-living-panel-down-east',
    'LD-deco-living-panel-return-west', 'LD-deco-living-panel-return-east',
  ], '带底=双出风面板组件（下出条+回风条+面板本体+4盲段，id 序按声明顺序）');
  assert.equal(sideNorth.length, 0, '体验方案：设备横带北立面封平，北侧装终端清零');
  assert.ok(sideSouth.length > 0 && bottom.length > 0);
  // ① 侧装行面坐标 = 带边界 + 记录差值（A §3.2 实测：南 +0.010 / 北 0.000）
  for (const terminal of sideSouth) assert.ok(Math.abs(terminal.position.z - (z2 + 0.010)) < 1e-9, `南侧装 ${terminal.id} z 应 = 带南界+0.010`);
  for (const terminal of sideNorth) assert.ok(Math.abs(terminal.position.z - z1) < 1e-9, `北侧装 ${terminal.id} z 应 = 带北界`);
  // ② 2026-12-28 双出风面板：底面 y 全体 = 带底 2.465 − 0.010 = 2.455（面板本体 2.47 除外），
  // 侧装槽心 2.71 不变；上一态「71回风中心 z=5.14、侧装−回风 y 差 0.255」随回风条移到北长边作废。
  const returnY = bottom.reduce((sum, terminal) => sum + terminal.position.y, 0) / bottom.length;
  const sideY = [...sideSouth, ...sideNorth].reduce((sum, terminal) => sum + terminal.position.y, 0) / (sideSouth.length + sideNorth.length);
  assert.ok(bottom.filter((t) => t.kind === undefined).every((t) => Math.abs(t.position.y - 2.455) < 1e-9), '71底面功能/盲段终端 y 应 = 带底2.465−0.010=2.455');
  assert.ok(Math.abs(sideY - 2.71) < 1e-9, `侧装槽心 y 应 = 2.71，实际 ${sideY}`);
});

test('E8 serves_unit：写错宿主 id 现在必抛，真实配置检修口已清零（回检一体）', () => {
  const broken = {
    ...hvacFacts,
    plans: [{ ...plan, diagram: { ...diagram, terminals: diagram.terminals.map((terminal) => terminal.id === 'supply_living' ? { ...terminal, serves_unit: 'ac_typo' } : terminal) } }],
  };
  assert.throws(() => validateProjectHvacFacts(broken, { electrical, ceiling }), /serves unknown ceiling unit: ac_typo/);
  validateProjectHvacFacts(hvacFacts, { electrical, ceiling });
  const access = diagram.terminals.filter((terminal) => terminal.system === 'access');
  assert.equal(access.length, 0); // 2026-12-16 侧长底短 access_dining 合并回风，检修口清零
  for (const terminal of access) assert.ok(ceiling.some((zone) => zone.id === terminal.serves_unit), `${terminal.id} 的 serves_unit 必须存在`);
});

test('E8 三方配对：ceiling power_point == hvac power anchor ref == electrical host_intent', () => {
  // 「哪个插座供哪台内机」住 3 处（设计文档 §3-2）：ceiling `ac_*.power_point`（无运行时读者）、
  // hvac `power_*` anchor ref（有读者）、electrical `host_intent` 散文。今天 6/6 一致但无契约
  // 盯配对（C FM-4）——本测试把配对钉成机器断言。
  const powerAnchors = diagram.anchors.filter((anchor) => anchor.system === 'power');
  assert.equal(powerAnchors.length, 6);
  const roomsWithoutHostIntent: string[] = [];
  for (const anchor of powerAnchors) {
    const room = anchor.id.replace(/^power_/, '');
    const unit = ceiling.find((zone) => zone.id === `ac_${room}`);
    assert.ok(unit, `ceiling 缺少 ${anchor.id} 对应的内机对象 ac_${room}`);
    assert.ok(unit.power_point, `ac_${room} 未声明 power_point`);
    assert.equal(anchor.ref?.source, 'electrical');
    assert.equal(anchor.ref?.id, unit.power_point,
      `${anchor.id} 的 ref 必须指向 ac_${room}.power_point（${unit.power_point}），实际 ${anchor.ref?.id}`);
    const point = electrical.find((item) => item.id === unit.power_point);
    assert.ok(point, `electrical 缺少 ${unit.power_point}`);
    if (point.host_intent === undefined) {
      roomsWithoutHostIntent.push(room);
      continue;
    }
    assert.ok(point.host_intent.includes(`ac_${room}`),
      `${point.id} 的 host_intent 必须点名 ac_${room}，实际「${point.host_intent}」`);
  }
  // 第三腿散文的登记缺口（C FM-4：6 处里 sock_child_ac 缺 host_intent）——显形而不是静默：
  // 谁补上/改错都要来改这行快照。
  assert.deepEqual(roomsWithoutHostIntent, ['child'], '缺 host_intent 的内机取电点位集合必须与登记缺口一致');
});

test('E2/E7 回归：真实 config 的全部 MEP 路线端点解析与 hvac anchor 平面位置零变化', () => {
  // 机制层改动的零几何证明：anchor-ref 改走单一解算、anchor 补 y、normalizeCeilingZone 抽共享
  // 之后，137 条路线端点必须仍全部解析成功（resolveMepRoutes 的 from/to 平面值逐条比对快照）。
  // 2026-11-27 PR #270：机器人泊位上下水 +2 条路线，137→139。
  // 2026-11-28 地插方案落地（首轮盲审 B-1 修复）：删 3 条地插路由、加 1 条中心地插路由，139→137。
  const report = resolveMepRoutes(mepConfig, sourcesOf());
  assert.equal(report.total, 179); // 2026-12-26 业主裁定入户花园给水改走垫层：新增 water-garden-cold-a/b 两条候选线，177→179（按 config 实数；基准上本钉值 178 已落后于当时 config 实数 177——2026-12-26 删西筒灯支线 178→177 后未同步，本轮随 +2 一并按实算修正）// 2026-12-19 v17收口177→178 // 2026-12-17三段打散176→177；2026-12-17 儿童房床头北侧补两条走线 174→176；2026-12-17 补客卫照明两条走线 171→173；2026-12-16 侧长底短删 6 条底出风支管，177→171；上一态 178 = 2026-12-16 业主裁定「弱电不走吊顶」删 weak-ap-master，179→178；上一态 179 = 2026-12-16 四间卧室书房下出风口支管 +4，175→179；上一态 175 = 2026-12-16 业主裁定删 weak-ap 与三条卧室弱电支线，179→175；2026-12-16 删除入户花园退役给排水两点及其 requirement 路线 water-garden-requirement / drain-garden-requirement，181→179；2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance，179→180；同日 PR #291 新增 strong-floor-rooms-child-east，180→181；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain 走线 strong-power-child-curtain，178→179；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先），179→178 // 2026-12-14 室内点位与开关：CTRL-03 新增 strong-power-corridor-west-sensor-night、PRIV-04 新增 strong-floor-master-bath-exit-west / strong-floor-master-entry-north，176→179 // 2026-12-14 合并客厅半去客厅化/玄关改造：新增 4 条、删 1 条，173→176 // 2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer，172→173 // 2026-12-13 合入 landing：删梳妆台专用插座及其路线，173→172 // 2026-12-12 阳台盆退场删 water-balcony-basin/drain-balcony-basin-to-riser 两路线 175→173 // 2026-12-10 床边对称性核查：客房北床头灯控新增供电路线 strong-light-bedrooms-study-guest-bed-n，174→175；合并树实算=175 // 2026-12-10 批 A：删中心地插支线 strong-floor-living-living-center，175→174 // 沿革：2026-12-06 浴霸线控面板追改 175→179；2026-12-05 走地整改 155→175；飘窗补光 147→158；厨房照明并线 158→154；烟道建模 154→155；2026-12-07 全屋筒灯评审 179→178
  assert.equal(report.unresolved, 0);
  const livingAnchor = diagram.anchors.find((a) => a.id === 'indoor_living')!;
  assert.ok(livingAnchor.ref, 'indoor_living 须以 ref 引用吊顶机位');
  const livingZone = ceiling.find((z) => z.id === livingAnchor.ref!.id)!;
  const living = resolveMepEndpoint('indoor_living', sourcesOf())!;
  assert.ok(Math.abs(living.x - livingZone.x!) < 1e-9 && Math.abs(living.z - livingZone.z!) < 1e-9, 'ceiling ref 直读权威对象');
  // power_child 与 sock_child_ac 沿墙解算须一致：MEP 端点解算与点位解算同源，声明 x/z 已删（S3），两路不得各说各话。
  const power = resolveMepEndpoint('power_child', sourcesOf())!;
  const child = electrical.find((point) => point.id === 'sock_child_ac')!;
  const { placement: childPlacement } = resolvePointPlacementInWalls(child, pointWalls, mountHosts);
  assert.ok(childPlacement, 'sock_child_ac 沿墙解算须有解');
  assert.ok(Math.abs(power.x - childPlacement.x) < 1e-9 && Math.abs(power.z - childPlacement.z) < 1e-9,
    `MEP 端点 (${power.x},${power.z}) 须等于点位沿墙解果 (${childPlacement.x},${childPlacement.z})`);
});

test('normalizeCeilingZone 共享实现：area-only 分区两路解出同一中心', async () => {
  const { normalizeCeilingZone } = await import('../../shared/ceiling-zone.js');
  const { buildHvacBuilderSources } = await import('../../shared/render/HvacBuilder.js');
  const areaOnly: CeilingZone = { id: 'ac_area', room: 'living_dining', type: 'ac_indoor', area: [8, 4, 12, 6] } as CeilingZone;
  assert.deepEqual(normalizeCeilingZone(areaOnly), { id: 'ac_area', room: 'living_dining', type: 'ac_indoor', area: [8, 4, 12, 6], x: 10, z: 5 });
  // MEP 侧：ref ceiling 指向 area-only 分区时也解出中心（关 F-2 潜伏「3D 有、DXF 圈缺」）。
  const areaSources = sourcesOf({ ...hvacFacts, plans: [{ ...plan, diagram: { ...diagram, anchors: [...diagram.anchors, { id: 'indoor_area', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_area' } }] } }] });
  const areaEndpointSources = { ...areaSources, ceiling: [...ceiling, areaOnly] };
  const resolved = resolveMepEndpoint('indoor_area', areaEndpointSources)!;
  assert.ok(Math.abs(resolved.x - 10) < 1e-9 && Math.abs(resolved.z - 5) < 1e-9, `area-only ceiling ref 应解出中心 (10,5)，实际 (${resolved.x},${resolved.z})`);
  const built = buildHvacBuilderSources({ ceiling: [areaOnly] });
  assert.deepEqual(built.ceiling, [normalizeCeilingZone(areaOnly)], 'HvacBuilder 与 MEP 两路必须同一实现');
});

test('schema 禁 wall/mount 来源同时带 x/z（E2 收口的机器执法）', () => {
  // 设计文档 §4.2 电气/给排水点位行「禁止回填 x/z（会复活静默回落分支）」的机器执法：
  // resolver 对 wall/mount 分支忽略 x/z，带着 x/z 的沿墙点位是哑弹——直读消费者（探针 P1
  // 的失效模式）会读到 stale 值。现 config 0 条违规（B §② locatedPointsWithXz=[]）。
  const base = { id: 'probe', room: 'living', type: 'socket' as const, wall: 'w_test', wall_side: 'north' as const, along: 1 };
  assert.throws(() => ElectricalPointSchema.parse({ ...base, x: 5.0 }), /禁止同时声明 x\/z/);
  assert.throws(() => ElectricalPointSchema.parse({ ...base, z: 4.3 }), /禁止同时声明 x\/z/);
  assert.throws(() => ElectricalPointSchema.parse({ ...base, mount: { furniture_id: 'f', face: 'east', along: 0.2 }, x: 1 }), /定位来源必须唯一/);
  assert.doesNotThrow(() => ElectricalPointSchema.parse({ ...base }));
  assert.doesNotThrow(() => ElectricalPointSchema.parse({ id: 'abs', room: 'living', type: 'socket', absolute: true, x: 1, z: 2 }));
});

test('E7 告警化：解析失败必须记诊断——不变量「可渲染实体数 = 落场景数 + 诊断数」', () => {
  // 独立验伪轮（2026-11-08）：原 CI 契约只在「全量源」断言 diagnostics 为空，而全量源无失败、
  // 新旧写法 diagnostics 都恒空——把 resolveAnchor 回退成 `Vec3|undefined` + `if (!position)
  // continue` 的旧写法时计数契约照过（实测复现：exit=0 + 51 个测试全绿）。本断言把「失败即记
  // 诊断」本身钉住：每个可渲染 anchor 要么落场景、要么出一条诊断，旧写法下 noWall=46+0、
  // empty=34+0 都小于 47 → 红。任何「删诊断逻辑」的变异都会被这条抓住。
  const renderableTotal = diagram.anchors.filter((anchor) => anchor.status === 'confirmed' || anchor.position !== undefined).length
    + diagram.terminals.filter((terminal) => terminal.kind !== 'condensate_drain_candidate').length;
  const scenarios: Array<[string, ReturnType<typeof buildHvacBuilderSources>]> = [
    ['full', buildHvacBuilderSources({ hvac: hvacFacts, electrical, ceiling, outdoor: [plan.outdoor], pointWalls, mountHosts })],
    ['noPointWalls', buildHvacBuilderSources({ hvac: hvacFacts, electrical, ceiling, outdoor: [plan.outdoor] })],
    ['empty', buildHvacBuilderSources({})],
  ];
  for (const [name, sources] of scenarios) {
    const diagnostics: string[] = [];
    const entities = buildHvacEntityDescriptors(plan.id, diagram, sources, diagnostics);
    assert.equal(entities.length + diagnostics.length, renderableTotal,
      `${name} 源：落场景 ${entities.length} + 诊断 ${diagnostics.length} 必须等于可渲染实体数 ${renderableTotal}（禁止静默 continue）`);
  }
});

test('E7 告警化：失败场景的诊断内容逐条对账（noPointWalls 恰 1 条 sock_child_ac / empty 恰 13 条 ref anchor）', () => {
  const noWallDiagnostics: string[] = [];
  buildHvacEntityDescriptors(plan.id, diagram, buildHvacBuilderSources({ hvac: hvacFacts, electrical, ceiling, outdoor: [plan.outdoor] }), noWallDiagnostics);
  assert.equal(noWallDiagnostics.length, 1, `noPointWalls 源应恰 1 条诊断，实际 ${noWallDiagnostics.length}`);
  assert.match(noWallDiagnostics[0], /hvac anchor power_child:/);
  assert.match(noWallDiagnostics[0], /sock_child_ac/, '诊断必须点名解不出的沿墙点位（缺 pointWalls 时调用方据此知道传索引）');

  const emptyDiagnostics: string[] = [];
  buildHvacEntityDescriptors(plan.id, diagram, buildHvacBuilderSources({}), emptyDiagnostics);
  const refAnchors = diagram.anchors.filter((anchor) => anchor.ref !== undefined).map((anchor) => anchor.id).sort();
  assert.equal(emptyDiagnostics.length, refAnchors.length, `empty 源应每个 ref anchor 一条诊断（${refAnchors.length} 条），实际 ${emptyDiagnostics.length}`);
  assert.deepEqual(emptyDiagnostics.map((line) => /^hvac anchor ([^:]+):/.exec(line)?.[1]).sort(), refAnchors);
  // 每条诊断都要带原因（断引用 / 缺索引 / 无坐标），不许只报 id
  for (const line of emptyDiagnostics) assert.match(line, /(断引用|不在墙段索引里|无 x\/z 且无 area)/);
});

test('E7 告警化：诊断经 SceneBuilder 的 placementDiagnostics 通道上浮', () => {
  // 3D/CLI 装配路径：buildHvacGeometry 的 diagnostics 必须进 report.placementDiagnostics，
  // 页面控制台 / verify-spatial / DXF 装配日志才看得见（不允许只在共享层记完就断链）。
  const projection = { version: '2.0', lightingFixtures: [], plumbing: [], ceiling: [], hvac: { status: 'implemented', planId: plan.id, diagram }, materials: { floor: { default: null, roomOverrides: {} } }, presentation: { curtains: {} } } as unknown as import('../../shared/types.js').ProjectRenderFactsProjection;
  const result = buildScene({
    rooms: [{ id: 'r', name: 'r', x: 0, z: 0, width: 4, depth: 4, height: 2.8, type: 'private', boundary_count: 4 }],
    walls: [], elements: [], furnishings: {},
    options: { hvac: { projection, sources: { ceiling: [], electrical: [], outdoor: [] } } },
  });
  const hvacDiagnostics = result.report.placementDiagnostics.filter((line) => line.startsWith('hvac: '));
  // 2026-12-09 冷凝水改排北平台后按本测试夹具实算：terminal 28（2026-12-16 A方案新增2个LD-deco装饰段）
  // （condensate_platform_discharge 为 condensate_drain_candidate、不进场景），
  // anchor 21（position 8 / ref 13）。空源下 27 非候选 terminal + 8 带 position
  // anchor = 35，13 条 ref anchor 诊断。旧钉值 34 按 9 带 position anchor 计。
  assert.equal(result.index.hvac.all.size, 64, '空源下非候选 terminal（2026-12-28 双出风面板 +36：五台下出 supply_*_down + unit_panel panel_* + 每台 4 段面板盲段 + 客房/书房/儿童房侧出加长盲段 2x3，28→64；上一态 28 = 2026-12-26删南行装饰延续段2个，30→28；2026-12-25手册修正新增42机底面板假风口段4个，26→30；体验方案终端净+2，24→26；2026-12-16 四间卧室书房下出风口端子 +4、access_child/access_study 删除（回检一体）−2，48→50；（2026-12-16 A方案新增2个LD-deco装饰段） + 8 个带 position 的 anchor 落场景，13 个 ref anchor 解不出');
  assert.equal(hvacDiagnostics.length, 13, `13 条 hvac 诊断必须上浮到 report.placementDiagnostics，实际 ${hvacDiagnostics.length}`);
  assert.ok(hvacDiagnostics.some((line) => line.includes('power_child')));
});

test('E7 期望集独立化：expectedHvacExportIds 按声明态枚举，与独立推导逐 id 一致', () => {
  // 独立评审轮（2026-11-08）：期望集曾过装配解算器（expectedHvacExportIds(planId, diagram, sources)
  // = buildHvacEntityDescriptors(...).map(id)），源缺件时期望集同步缩水，「场景里没有」与「期望里
  // 也没有」同时成立、ready 恒真——与旧写法 [...index.all.keys()] 同病。现改为声明态枚举（只读
  // diagram），本测试用一份独立重写的枚举与它对账（铁律④：两侧实现漂移即红）。
  const ids = expectedHvacExportIds(plan.id, diagram);
  const declared = [
    ...diagram.anchors.filter((anchor) => anchor.status === 'confirmed' || anchor.position !== undefined).map((anchor) => `hvac:${plan.id}:anchor:${anchor.id}`),
    ...diagram.terminals.filter((terminal) => terminal.kind !== 'condensate_drain_candidate').map((terminal) => `hvac:${plan.id}:terminal:${terminal.id}`),
  ].sort();
  // 2026-12-09 实算：anchor 21 + 非候选 terminal 27 = 48（2026-12-16 A方案新增2个LD-deco装饰段）。旧钉值 47 对应删候选
  // 前的 26 个非候选 terminal；新增的 condensate_platform_discharge 是候选，
  // 按 declared 同口径不入集。
  assert.equal(ids.length, 77, `声明态期望集应为 77 个（2026-12-28 双出风面板 +36：五台 supply_*_down/panel_*/面板盲段 + 客房/书房/儿童房侧出盲段 2x3，41→77；上一态 41 = 2026-12-26删南行装饰延续段2个，43→41；2026-12-25手册修正假风口段+4，39→43；体验方案终端净+2，37→39；2026-12-16 侧长底短：删 6 底出风+6 底装饰段+access_dining 合并回风，50→37； id，实际 ${ids.length}`);
  assert.deepEqual([...ids].sort(), declared);
  // 签名不再接受 sources：任何「把解算结果当期望」的回退都要先改签名，typecheck 即拦
  assert.equal(expectedHvacExportIds.length, 2, 'expectedHvacExportIds(planId, diagram) 不再接受 sources 形参');
});
