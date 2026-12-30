import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HvacAnchorSchema,
  HvacTerminalSchema,
  parseCeilingZones,
  parseElectricalPoints,
  parsePlumbingPoints,
  parseProjectHvacFacts,
  validateProjectHvacFacts,
} from '../../shared/project-render-facts-schema.js';
import {
  LD_DECO_INTENTIONAL_BLANKS,
  HVAC_MEP_NODE_PARITY_PAIRS,
  lintHvacAccessOffsets,
  lintHvacLdDecoBandFill,
  lintHvacMepNodeParity,
  lintHvacPowerPairing,
  lintHvacTerminalCeilingBands,
  type HvacAnchorWithServesUnit,
  type HvacTerminalLintIssue,
} from '../../shared/hvac-terminal-lint.js';
import { parseMepCoordination, resolveMepRoutes, endpointSourcesFromFacts } from '../../shared/mep-hvac-coordination-schema.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { load as parseYaml } from 'js-yaml';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';
import type { CeilingZone, HvacDiagram, HvacTerminal, ProjectHvacFacts } from '../../shared/types.js';

/**
 * issue #98 第五阶段 S2（hvac 侧）固化测试：业主 2026-11-08 四项裁定的机器执法。
 *
 * 设计文档 tmp/capture/migration/phase5-survey.md：
 *   - 裁定一 → 「风口必须落在吊顶带内」对账检查（§4.5-S2 / §5.3 指标 5「terminal 在宿主带
 *     包络内」lint 结局）；access 检修口结构化 offset + 恒等断言（§4.2 access 行）。
 *     **验收铁律②：先证明现配置全绿，再变异证明会红**——本文件的 test 顺序按此编排。
 *   - 裁定二/三/四 → 改字不改值与标注类改动用快照钉住（谁再动坐标或翻回旧字词即红）。
 *   - 本文件只加断言；检查的单一实现住在 shared/hvac-terminal-lint.ts（validateProjectHvacFacts
 *     的加载期断言共用同一函数，不造第二套算法）。
 */

const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const hvacFacts = parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8'));
const plan = hvacFacts.plans[0];
const diagram = plan.diagram;

const OPENING_SYSTEMS = new Set(['supply_air', 'return_air', 'access', 'decorative']);
const openings = diagram.terminals.filter((terminal) => terminal.kind !== 'condensate_drain_candidate');
const zoneById = new Map<string, CeilingZone>(ceiling.map((zone) => [zone.id, zone]));

function diagramWith(mutate: (draft: HvacDiagram) => HvacDiagram): HvacDiagram {
  return mutate({ ...diagram, anchors: [...diagram.anchors], terminals: [...diagram.terminals], routes: [...diagram.routes] });
}

function codesOf(issues: HvacTerminalLintIssue[]): string[] {
  return issues.map((entry) => entry.code);
}

// ─────────────────────────── 绿：现配置全绿（验收铁律②前半） ───────────────────────────

test('绿：吊顶口全部落在宿主房间吊顶带内（裁定一，现配置实跑）', () => {
  // 2026-11-30 复核：删 25/30 真实配置计数快照，保留非空与候选分离规则。
  assert.ok(openings.length > 0, '必须存在吊顶口');
  assert.ok(diagram.terminals.length >= openings.length, 'terminal 必须包含全部吊顶口');
  const issues = lintHvacTerminalCeilingBands({ terminals: diagram.terminals, ceiling, anchors: diagram.anchors, routes: diagram.routes });
  assert.deepEqual(issues, [], `现配置必须全绿，实际：${issues.map((entry) => entry.message).join('；')}`);
});

test('绿：检查确实覆盖全部吊顶口（整体位移探针对每个口报错）', () => {
  // 位移量 +10m：足够把吊顶口都推出各自可达的吊顶带。
  const displaced = diagram.terminals.map((terminal) => ({
    ...terminal,
    position: { ...terminal.position, x: terminal.position.x + 10.0, z: terminal.position.z + 10.0 },
  }));
  // 2026-12-16：z 也加 10——主卧下出风口（无示意 route、宿主退化任意带）只推 x 会落进客厅设备带。
  const issues = lintHvacTerminalCeilingBands({ terminals: displaced, ceiling, anchors: diagram.anchors, routes: diagram.routes });
  // 2026-11-30 复核：不钉真实 25，改为「每个吊顶口恰一条」覆盖度规则。
  assert.equal(issues.length, openings.length, '每个吊顶口都必须被检查覆盖');
  assert.ok(issues.every((entry) => entry.code === 'terminal_outside_ceiling_band'));
});

test('绿：宿主房间解析走既有声明（route 链 + serves_unit），无链路者退化为任意带', () => {
  const routeTargets = new Set(diagram.routes.filter((route) => route.system === 'supply_air' || route.system === 'return_air').map((route) => route.to));
  const supplyReturn = openings.filter((terminal) => terminal.system === 'supply_air' || terminal.system === 'return_air');
  // 2026-11-30 复核：删真实 14/3/8 计数快照，保留非空与逐对象宿主规则。
  assert.ok(supplyReturn.length > 0, '必须存在送/回风口');
  for (const terminal of supplyReturn) {
    assert.ok(routeTargets.has(terminal.id), `${terminal.id} 必须在某条 supply/return route 上（宿主房间由此解析）`);
  }
  const access = openings.filter((terminal) => terminal.system === 'access');
  assert.equal(access.length, 0, '2026-12-16 侧长底短：独立检修口全部合并进短回风口（回检一体），无 access 口');
  for (const terminal of access) assert.ok(zoneById.get(terminal.serves_unit!)?.room, `${terminal.id} 的宿主房间由 serves_unit 解析`);
  assert.ok(openings.some((terminal) => terminal.kind === 'decorative_louver'), '必须存在装饰风口');
});

test('绿：宿主房间限定真的生效——功能口漂进别家吊顶带也算红', () => {
  // supply_master 搬到 return_living 的位置：落在 ceiling_living（living_dining）带内，
  // 但宿主房间是 master_bedroom → 必须报 error（不是「任意带内即绿」）。
  // 2026-11-28 业主裁定 B3：回风行 4.725→4.6775，return_living 新位同步跟随。
  const moved = diagram.terminals.map((terminal) => terminal.id === 'supply_master'
    ? { ...terminal, position: { ...terminal.position, x: 10.95, z: 4.6775 } }
    : terminal);
  const issues = lintHvacTerminalCeilingBands({ terminals: moved, ceiling, anchors: diagram.anchors, routes: diagram.routes });
  assert.equal(codesOf(issues).filter((code) => code === 'terminal_outside_ceiling_band').length, 1);
  assert.match(issues[0]!.message, /master_bedroom/, '错误信息必须点名宿主房间');
});

test('绿：0 个 access 检修口 offset 恒等断言（2026-12-16 儿童房改回检一体，access_child 删除）（offset == position − 宿主 position，容差 0.005m）', () => {
  const issues = lintHvacAccessOffsets({ terminals: diagram.terminals, ceiling });
  assert.deepEqual(issues, [], `offset 断言必须全绿，实际：${issues.map((entry) => entry.message).join('；')}`);
  // 声明值快照（业主 2026-11-08 实测：avoidance 三向不改）——谁改 offset 或宿主 position 都要过这道显形。
  const declared = new Map(diagram.terminals.filter((terminal) => terminal.system === 'access').map((terminal) => {
    const offset = (terminal as import('../../shared/hvac-terminal-lint.js').HvacTerminalWithOffset).offset!;
    return [terminal.id, `${offset.x},${offset.z}`];
  }));
  assert.deepEqual(declared, new Map()); // 2026-12-16 access_dining 删除合并 return_dining
});

test('绿：validateProjectHvacFacts（加载期门禁）对现配置不抛——offset 断言与示意锚点规则在位', () => {
  validateProjectHvacFacts(hvacFacts, { electrical, ceiling });
});

test('绿：LD-deco 铺满 lint——南行铺满 [7.4005,13.4704]、玄关西行沿 z 铺满 [1.5525,4.30]，有意空白显式登记', () => {
  const issues = lintHvacLdDecoBandFill({ terminals: diagram.terminals, ceiling });
  assert.deepEqual(issues, [], `铺满 lint 必须全绿，实际：${issues.map((entry) => entry.message).join('；')}`);
  // 例外登记快照（phase5-survey §3-7：两条底面行恰好铺满；侧面南 [13.09,13.4704]（2026-12-06 业主裁定：supply_living 东端 13.20→13.09，东边带加宽到可见 250mm）、北 [7.4005,7.7] 为 R18 有意空白，北空白西端 2026-11-27 量房回填随西墙 7.20→7.15、2026-11-30 阶段 2 重标随 ceiling_living 带西界 7.15→7.4005，南空白随行 z 5.465→5.52、东端随带东界 13.37→13.4704）。
  assert.deepEqual(LD_DECO_INTENTIONAL_BLANKS.map((blank) => `${blank.mount_face}@${blank.z}:${blank.x1}-${blank.x2}`), [
    'south@5.52:11.7-13.4704',
    'south@5.52:7.4005-9.9',
    // 2026-12-26 living215 lint 泛化后主卧假梁南行两端0.25实心白边补登记。
    'south@5.52:0.1804-0.4304',
    'south@5.52:4.0154-4.2654',
    // 2026-12-25 体验方案：设备横带北立面功能段+装饰段全删封平，北行两条空白登记随行删除；
    // 玄关西立面行（axis=z）百叶拉通 1460 与鞋柜同长，两端实心封板为有意空白。
    'west@10.6655:1.5525-2.65',
    // 2026-12-25 手册修正：42机底面板两条工程面板纵列（axis=z）长1000，
    // 列外南北实心吊顶为有意空白（2026-12-30实装过渡150：下出列x=10.8505/回风列x=11.163；沿革2026-12-29过渡50列10.7505/11.063、2026-12-28贴百叶面列10.7055/11.018均作废）。
    'bottom@10.8505:1.5525-2.88',
    'bottom@10.8505:3.88-4.3',
    'bottom@11.163:1.5525-2.88',
    'bottom@11.163:3.88-4.3',
    'west@10.6655:4.11-4.3',
    // 2026-12-26 端点修正：餐厅框东立面与玄关西面共面、带边界不同，各登记一份。
    // 2026-12-27 北带收窄205→120：行北界随北带从北墙面算至z1.6725（旧1.7575作废）。
    'west@10.6655:1.6725-2.65',
    'west@10.6655:4.11-4.3',
    // 2026-12-28 双出风面板（业主「不用封掉其中一个口呀」）：五台底面板两条工程面板行 +
    // 三间侧出加长开孔后的盲段行，行外实心吊顶/封板为有意空白（与42机底面板同款口径）。
    'bottom@5.3175:7.4005-10.05',
    'bottom@5.3175:11.55-13.4704',
    'bottom@5.005:7.4005-10.05',
    'bottom@5.005:11.55-13.4704',
    'bottom@4.56:0.1804-1.5154',
    'bottom@4.56:3.0154-4.2654',
    'bottom@4.2475:0.1804-1.5154',
    'bottom@4.2475:3.0154-4.2654',
    'bottom@4.787:14.4704-16.4505',
    'bottom@4.4745:14.4704-16.4505',
    'south@4.9895:14.4704-16.4505',
    'bottom@5.7425:6.0654-6.1354',
    'bottom@5.7425:7.1354-7.263',
    'bottom@5.43:6.0654-6.1354',
    'bottom@5.43:7.1354-7.263',
    'south@5.925:6.0654-6.1354',
    'south@5.925:7.1354-7.263',
    'bottom@3.2675:2.7755-4.7',
    'bottom@3.2675:5.7-5.7504',
    'bottom@3.58:2.7755-4.7',
    'bottom@3.58:5.7-5.7504',
    'north@3.145:2.7755-4.7',
    'north@3.145:5.7-5.7504',
  ]);
  // 铺满证据（A survey2 §C tiles band exactly 同口径）：两行底面行的装饰+功能段并集端点。（2026-11-27 量房回填：带 [7.20,13.40]→[7.15,13.37]；2026-11-30 阶段 2 重标：ceiling_living 带 →[7.4005,13.4704]。）
  const rowSegments = (z: number): Array<[number, number]> => diagram.terminals
    .filter((terminal) => terminal.mount_face === 'bottom' && Math.abs(terminal.position.z - z) < 1e-9)
    .map((terminal) => [terminal.position.x - terminal.length! / 2, terminal.position.x + terminal.length! / 2] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  // 2026-12-16 侧长底短：底面通长行取消，无底装饰段；2026-12-28 双出风面板：42 机 4 段 +
  // 其余五台各 4 段面板盲段 = 24（面板本体 unit_panel 不是装饰百叶；侧出盲段在立面不计入）。
  assert.equal(diagram.terminals.filter((t) => t.mount_face === 'bottom' && t.kind === 'decorative_louver').length, 24, '底面装饰段=42机4段+其余五台各4段工程面板假风口段（下出/回风面板、功能段居中、假段补齐装滤网），不得恢复通长装饰百叶带');
  // 71 回风行（2026-12-30实装北移125，z=5.005；旧5.13作废）：功能1105居中+两端197.5盲段，并集恰好铺满开孔 [10.05,11.55]。
  const livingReturnRow = rowSegments(5.005);
  assert.equal(livingReturnRow.length, 3, '客厅回风工程面板行 = 功能段+两端盲段共3段（不恢复通长装饰百叶带）');
  assert.ok(Math.abs(Math.min(...livingReturnRow.map((r) => r[0])) - 10.05) < 1e-9 && Math.abs(Math.max(...livingReturnRow.map((r) => r[1])) - 11.55) < 1e-9, '71回风行并集 [10.05,11.55]');
  assert.ok(diagram.terminals.some((t) => t.id === 'panel_dining' && t.kind === 'unit_panel'), '42 底面板本体为 unit_panel 实体');
  for (const panel of ['panel_living', 'panel_master', 'panel_study', 'panel_parent', 'panel_child']) {
    assert.ok(diagram.terminals.some((t) => t.id === panel && t.kind === 'unit_panel'), `${panel} 底面板本体为 unit_panel 实体（2026-12-28 双出风面板）`);
  }
  assert.ok(!diagram.terminals.some((t) => t.mount_face === 'north' && Math.abs(t.position.z - 4.30) < 1e-9), '设备横带北立面（z=4.30）封平：该面无任何终端');
});

test('71侧槽总长1.8功能1176居中、槽外实心面（2026-12-26业主裁定）', () => {
  const supply = diagram.terminals.find((terminal) => terminal.id === 'supply_living');
  assert.ok(supply, 'supply_living 必须存在');
  assert.ok(Math.abs(supply.length! - 1.8) < 1e-9, '侧槽总长1.8m');
  assert.ok(Math.abs(supply.position.x - 10.80) < 1e-9, '槽居中机身x10.80，功能段1176居中、两端各312盲段密封（舱port/opening extend建模）');
  assert.ok(!diagram.terminals.some((t) => t.id.startsWith('LD-deco-side-south')),
    '南行装饰延续段已删除，槽外为实心封板有意空白');
  const ret = diagram.terminals.find((terminal) => terminal.id === 'return_living');
  // 2026-12-28 双出风面板：回风条1500x185（功能1105居中+两端197.5盲段），旧回检一体1.6×0.30 删除。
  assert.ok(ret && Math.abs(ret.length! - 1.105) < 1e-9 && Math.abs(ret.grille_height! - 0.185) < 1e-9
    && Math.abs(ret.position.z - 5.005) < 1e-9 && Math.abs(ret.position.y - 2.455) < 1e-9,
    '71回风工程面板功能段1105×0.185、行z=5.005（非出风侧北长边，2026-12-30实装北移125）');
  const down = diagram.terminals.find((terminal) => terminal.id === 'supply_living_down');
  assert.ok(down && Math.abs(down.length! - 1.144) < 1e-9 && Math.abs(down.grille_height! - 0.08) < 1e-9
    && Math.abs(down.position.z - 5.3175) < 1e-9,
    '71下出工程面板功能段1144×0.08、行z=5.3175（出风侧南长边，2026-12-30实装北移125，与侧出同面）');
  const gap = Math.abs(down.position.z - ret.position.z) - (down.grille_height! + ret.grille_height!) / 2;
  assert.ok(gap >= 0.18 - 1e-9, `下出/回风中间间隔 ${gap.toFixed(3)} ≥180（手册第13页）`);
});

// ─────────────────────────── 红：变异证明门禁会红（验收铁律②后半） ───────────────────────────

test('红：功能口漂出宿主吊顶带 → terminal_outside_ceiling_band', () => {
  const moved = diagram.terminals.map((terminal) => terminal.id === 'supply_master'
    ? { ...terminal, position: { ...terminal.position, x: 6.0, z: 7.0 } }
    : terminal);
  const issues = lintHvacTerminalCeilingBands({ terminals: moved, ceiling, anchors: diagram.anchors, routes: diagram.routes });
  assert.deepEqual(codesOf(issues), ['terminal_outside_ceiling_band']);
  assert.equal(issues[0]!.terminalId, 'supply_master');
});

test('红：吊顶带自己动、口不动 → 一片红（phase5-survey 探针 D 的机制化）', () => {
  // 探针 D（A §3.3）：ceiling_living 南缘 5.55→改小时，terminals 不动、旧 lint 0→0。
  // 本检查建成后同样的漂移必须立刻显形。
  const shrunkCeiling = ceiling.map((zone) => zone.id === 'ceiling_living'
    ? { ...zone, area: [zone.area![0], zone.area![1], zone.area![2], 4.90] as [number, number, number, number] }
    : zone);
  const issues = lintHvacTerminalCeilingBands({ terminals: diagram.terminals, ceiling: shrunkCeiling, anchors: diagram.anchors, routes: diagram.routes });
  const outside = issues.filter((entry) => entry.code === 'terminal_outside_ceiling_band');
  assert.ok(outside.length >= 2, `带南缘收缩后 z>4.90 的口必须全部报错，实际 ${outside.length} 条`);
  assert.ok(outside.some((entry) => entry.terminalId === 'supply_living'), 'supply_living（z=5.56）必须点名');
  assert.ok(outside.some((entry) => entry.terminalId === 'return_living'), 'return_living（z=5.14）必须点名');
});

const syntheticAccess: HvacTerminal = { id: 'access_probe', status: 'pending', system: 'access', position: { x: 8.0, y: 2.49, z: 4.69 }, mount_face: 'bottom', length: 0.6, grille_height: 0.6, serves_unit: 'ac_dining', offset: { x: 0, z: -0.06 }, reason: '探针：access offset 机制（2026-12-16 真实 access 口已合并回风，机制保留）' } as HvacTerminal;
test('红：access position 漂移而 offset 未跟 → access_offset_mismatch，validate 加载期即抛', () => {
  const drifted = [...diagram.terminals, { ...syntheticAccess, position: { ...syntheticAccess.position, z: syntheticAccess.position.z + 0.02 } }];
  const issues = lintHvacAccessOffsets({ terminals: drifted, ceiling });
  assert.equal(codesOf(issues).filter((code) => code === 'access_offset_mismatch').length, 1, '0.02 > 0.005 容差，必须报');
  const driftedFacts = { ...hvacFacts, plans: [{ ...plan, diagram: diagramWith((draft) => ({ ...draft, terminals: drifted })) }] } as unknown as ProjectHvacFacts;
  assert.throws(() => validateProjectHvacFacts(driftedFacts, { electrical, ceiling }), /access offset 对账失败/);
});

test('红：缺 offset 在 validate 层拒绝（schema 管结构、validate 管完整性），offset 用在非 access / 缺宿主在 schema 拒绝', () => {
  // 分层：schema 只管结构（offset ⟹ access 且与 serves_unit 成对）；「access 必须声明
  // offset」是完整性规则，与 serves_unit 存在性校验同住 validateProjectHvacFacts
  // （断言需要 ceiling 宿主坐标，schema 只有 id 字符串）。
  const accessStudy = syntheticAccess;
  const noOffset = { ...accessStudy } as Record<string, unknown>;
  delete noOffset.offset;
  assert.doesNotThrow(() => HvacTerminalSchema.parse(noOffset), 'schema 层不拒绝缺 offset（完整性规则在 validate）');
  const noServes = { ...accessStudy } as Record<string, unknown>;
  delete noServes.serves_unit;
  assert.throws(() => HvacTerminalSchema.parse(noServes), /必须声明 serves_unit/);
  const supplyMaster = diagram.terminals.find((terminal) => terminal.id === 'supply_master')!;
  assert.throws(() => HvacTerminalSchema.parse({ ...supplyMaster, offset: { x: 0.1, z: 0 } }), /offset 仅限 system=access/);
  assert.throws(() => HvacTerminalSchema.parse({ ...supplyMaster, offset: { x: 0.1, z: 0 }, serves_unit: 'ac_master' }), /offset 必须与 serves_unit.*成对声明|offset 仅限 system=access/);
  // lint 侧同一事实（validate 走同一函数）：缺 offset 报 access_offset_missing → validate 抛。
  const missing = lintHvacAccessOffsets({ terminals: [noOffset as unknown as HvacTerminal], ceiling });
  assert.deepEqual(codesOf(missing), ['access_offset_missing']);
  const noOffsetFacts = { ...hvacFacts, plans: [{ ...plan, diagram: diagramWith((draft) => ({ ...draft, terminals: [...draft.terminals, noOffset as unknown as HvacTerminal] })) }] } as unknown as ProjectHvacFacts;
  assert.throws(() => validateProjectHvacFacts(noOffsetFacts, { electrical, ceiling }), /access 检修口 access_probe 未声明结构化 offset/);
});

test('红：LD-deco 缝隙与重叠各报一条', () => {
  const withGap = diagram.terminals.map((terminal) => terminal.id === 'supply_living'
    ? { ...terminal, length: 1.50 }
    : terminal);
  const gapIssues = lintHvacLdDecoBandFill({ terminals: withGap, ceiling });
  assert.ok(codesOf(gapIssues).includes('ld_deco_row_gap'), `缩短中段必须报缝隙：${JSON.stringify(gapIssues)}`);
  const withOverlap = diagram.terminals.map((terminal) => terminal.id === 'supply_living'
    ? { ...terminal, length: 2.10 }
    : terminal);
  const overlapIssues = lintHvacLdDecoBandFill({ terminals: withOverlap, ceiling });
  assert.ok(codesOf(overlapIssues).includes('ld_deco_row_fills_intentional_blank'), `加宽槽压进实心空白必须报：${JSON.stringify(overlapIssues)}`);
});

test('红：把 R18 有意空白堵上 → ld_deco_row_fills_intentional_blank（反向执法）', () => {
  const blankFiller: HvacTerminal = {
    id: 'LD-deco-probe-blank-filler',
    status: 'pending',
    system: 'decorative',
    position: { x: 7.525, y: 2.65, z: 5.52 },
    mount_face: 'south',
    length: 0.25,
    kind: 'decorative_louver',
    confirmed: false,
    render_interior: true,
    render_coordination: false,
    finish: 'matte_black',
    render_style: 'linear_slot',
    reason: '探针：企图用装饰段补南行西端实心白边空白 [7.4005,7.6505]',
  };
  const issues = lintHvacLdDecoBandFill({ terminals: [...diagram.terminals, blankFiller], ceiling });
  assert.ok(codesOf(issues).includes('ld_deco_row_fills_intentional_blank'),
    `装饰段压进登记空白必须报错（不许为了铺满把有意空白堵上）：${JSON.stringify(issues)}`);
});

test('红：带边界与登记空白脱钩（band x1 漂移）→ 铺满判定立刻红', () => {
  const shiftedBand = ceiling.map((zone) => zone.id === 'ceiling_living'
    ? { ...zone, area: [7.00, zone.area![1], zone.area![2], zone.area![3]] as [number, number, number, number] }
    : zone);
  const issues = lintHvacLdDecoBandFill({ terminals: diagram.terminals, ceiling: shiftedBand });
  assert.ok(codesOf(issues).some((code) => code === 'ld_deco_row_gap'),
    `带边界移动而段与空白不动，必须报缝隙：${JSON.stringify(issues)}`);
});

// ─────────────────────────── 快照钉住（裁定二/三/四 + 机械项） ───────────────────────────

test('钉：25 个吊顶口与 5 个冷凝候选坐标零变化（S2 不动坐标；例外 branch_dining y、2026-11-23 通长假梁 supply_master、2026-11-27 量房回填 supply_living/access_child/LD-deco-side-north、2026-11-30 几何重标 access_dining z、2026-12-03 主卧带对齐走廊南缘 +0.055m / 客房贴北墙 −1.343m、2026-12-04 主卧梁贴墙北移 + 送风对准床尾、2026-12-06 业主裁定 supply_living 东端收到 13.09、2026-12-16 A方案功能槽对位 supply_living 中心→10.10/LD-deco-side-north 中心→12.0352）', () => {
  // 接触对象逐点位快照：offset 只加关系声明，position 一字不动（裁定一）。
  const pins: Array<[string, [number, number, number]]> = [
 // 2026-12-03 业主裁定边吊贴北墙：带整体北移 1.343m（z[5.55,6.15]→[4.207,4.807]），检修口随机身 (15.1,5.85→4.507) 同 Δ；offset (−0.05,0) 恒等不变
 // 2026-11-27 量房回填：儿童房南墙边吊北移至 z[3.25,3.75]（带心 3.5），检修口随内机北移 0.5m；2026-11-30 阶段 2 几何重标（B2）：ceiling_child_ac 带心 3.5→3.8025，本口按新带相对位置跟随至 3.8025；x=4.25、y=2.49 不动
    ['return_parent', [6.6354, 2.49, 5.43]], // 2026-12-28 双出风面板：回风条1000x185 北长边，功能605居中、行自机身中心5.615北移130→5.485；上一态 5.615 = 2026-12-26 走廊净宽1.1m书房北墙北移195、内机/回风随带北移 5.81→5.615；2026-12-22 PR #379 书房边吊收0.60m、回风改机身正下方回检一体：6.26→5.81；2026-12-16 下出风居中到门头正中：回风让位 6.15→6.26
    ['supply_master', [2.2229, 2.709, 4.7625]], // 2026-12-28 机身包络按手册 200→218、中心上移 9：y 2.70→2.709（下沿离带底 80→89）；2026-12-26框高240下沿离带底80中心2.70； // 2026-11-27 为 5.44；2026-12-03 +0.055→5.495（南缘5.51−0.015）；2026-12-04 贴墙边吊北移→4.5375、送风对准床尾 x=2.2654；同日再裁定梁加宽到与走廊同深 1.4575m（南缘回 5.51），风口贴新南立面重置 4.5375→5.495（−0.015）；x=2.2654、y=2.62 不动
    ['supply_living', [10.80, 2.71, 5.52]], // 2026-12-25 分层吊顶变体：71槽心取设备带立面2.60–2.82中心2.71（原2.65；槽高150上下各留35、200高风管顶2.81不穿板）；同日体验方案 71 机贴南立面、功能槽对机身居中 x[9.60,12.00]，中心 10.10→10.80； // 2026-11-27 量房回填：客厅北缘边吊南缘 5.55→5.455，风口中心随之北移至 5.465（南缘外 0.01m）；2026-11-30 阶段 2 几何重标（B2）：ceiling_living 带改 [7.4005,4.355,13.4704,5.51]，两个底面行整行 +0.055m，本口随至 5.52；2026-12-06 业主裁定（客厅边吊尺寸审计）：有效段东端 13.20→13.09、长 3.5→3.39m，中心 x 11.45→11.395（西端 9.70 不动）；y=2.65、z=5.52 不动
  ];
  for (const [id, expected] of pins) {
    const terminal = diagram.terminals.find((item) => item.id === id);
    assert.ok(terminal, `缺少 ${id}`);
    assert.deepEqual([terminal.position.x, terminal.position.y, terminal.position.z], expected, `${id} 的 position 在 S2 不得变化`);
  }
  // 散文改字对象里的 anchor（冷凝出口候选住 anchors 不住 terminals）——坐标原样。
  // 餐厅冷凝出口候选是路由假设（reason 明言 2.52m 自然排水口及坐标均为假设，须厂家
  // 图确认），不是设计定值：它相对餐厅内机中心的偏移才是规则——2026-12-25 体验方案
  // 42 机移玄关后候选在底面板南侧：机位中心西 0.16m、南 0.57m（reason 载明的偏移量，
  // 原横带机位西 0.40/北 0.41 作废），机位移动时候选须跟随；高度与客厅出口候选共用
  // 同一自然排水口假设（两候选 y 相等）。若内机移位而候选未跟随，这里即红。
  const diningCandidate = diagram.anchors.find((anchor) => anchor.id === 'condensate_dining_outlet_candidate')!;
  assert.ok(diningCandidate, '缺少 condensate_dining_outlet_candidate');
  assert.ok(diningCandidate.position, 'condensate_dining_outlet_candidate 须声明 position');
  const diningUnit = diagram.anchors.find((anchor) => anchor.id === 'indoor_dining')!;
  assert.ok(diningUnit, '缺少 indoor_dining');
  assert.ok(diningUnit.ref, 'indoor_dining 须以 ref 引用吊顶机位');
  const diningUnitZone = zoneById.get(diningUnit.ref.id);
  assert.ok(diningUnitZone, `吊顶机位 ${diningUnit.ref.id} 必须存在`);
  assert.ok(diningUnitZone.x !== undefined && diningUnitZone.z !== undefined, '吊顶机位须声明 x/z');
  assert.ok(Math.abs(diningCandidate.position.x - (diningUnitZone.x - 0.16)) < 1e-9,
    `餐厅冷凝出口候选 x 应为机位中心西 0.16m：机位 ${diningUnitZone.x}，候选 ${diningCandidate.position.x}`);
  assert.ok(Math.abs(diningCandidate.position.z - (diningUnitZone.z + 0.57)) < 1e-9,
    `餐厅冷凝出口候选 z 应为机位中心南 0.57m（底面板南侧）：机位 ${diningUnitZone.z}，候选 ${diningCandidate.position.z}`);
  const livingCandidate = diagram.anchors.find((anchor) => anchor.id === 'condensate_living_outlet_candidate')!;
  assert.ok(livingCandidate?.position, '缺少 condensate_living_outlet_candidate');
  assert.equal(diningCandidate.position.y, livingCandidate.position.y,
    '两间冷凝出口候选须共用同一自然排水口高度假设');
});

test('钉：branch_dining 对齐 MEP via 节点（2026-12-30现场实装过渡150东移100至 11.0405,2.6,4.3；沿革2026-12-29过渡50至10.9405作废）；其余 4 个 branch 位置一个不动（裁定四）', () => {
  const dining = diagram.anchors.find((anchor) => anchor.id === 'branch_dining')!;
  assert.deepEqual([dining.position!.x, dining.position!.y, dining.position!.z], [11.0405, 2.6, 4.3],
    '2026-12-30现场实装过渡150，branch 随 MEP refrigerant-dining via 解算点东移至机身正南 (11.0405,2.60,4.30)，parity 门禁仍逐位对账；y=2.6 为 DEC-2026-10-06-R5 明文 A 区冷媒标高');
  assert.equal((dining as import('../../shared/hvac-terminal-lint.js').HvacAnchorWithSchematicOnly).schematic_only, undefined,
    'branch_dining 自称沿用 MEP 节点，不打示意标（走对齐路径）');
  const pins: Array<[string, [number, number, number]]> = [
    ['branch_master', [4.2, 2.5, 4.6]],
    ['branch_study', [13.6, 2.5, 5.85]],
    ['branch_parent', [5.5, 2.5, 6.2]],
    ['branch_child', [4.0, 2.5, 3.9]],
  ];
  for (const [id, expected] of pins) {
    const anchor = diagram.anchors.find((item) => item.id === id)!;
    assert.deepEqual([anchor.position!.x, anchor.position!.y, anchor.position!.z], expected, `${id} 位置不动（裁定四）`);
    assert.equal((anchor as import('../../shared/hvac-terminal-lint.js').HvacAnchorWithSchematicOnly).schematic_only, true, `${id} 必须 schematic_only`);
    assert.match(anchor.reason!, /不参与几何\/不放线/, `${id} 的 reason 必须写明示意语义`);
  }
  const schematicIds = diagram.anchors.filter((anchor) => (anchor as import('../../shared/hvac-terminal-lint.js').HvacAnchorWithSchematicOnly).schematic_only === true).map((anchor) => anchor.id).sort();
  assert.deepEqual(schematicIds, ['branch_child', 'branch_master', 'branch_parent', 'branch_study'],
    'schematic_only 集合快照：扩展或收缩都是评审事件');
});

test('钉：route.to 指向示意锚点在 validate 拒绝（示意锚点不放线）', () => {
  const misused = diagramWith((draft) => ({
    ...draft,
    routes: draft.routes.map((route) => route.id === 'refrigerant_master_branch' ? { ...route, to: 'branch_master' } : route),
  }));
  const misusedFacts = { ...hvacFacts, plans: [{ ...plan, diagram: misused }] } as unknown as ProjectHvacFacts;
  assert.throws(() => validateProjectHvacFacts(misusedFacts, { electrical, ceiling }), /指向 schematic_only 示意锚点/);
  assert.throws(() => HvacAnchorSchema.parse({
    id: 'branch_probe', status: 'confirmed', system: 'refrigerant', position: { x: 1, y: 2.5, z: 3 }, schematic_only: true, reason: 'x',
  }), /schematic_only 锚点只能是 inferred 态/);
});

test('规则：每功能终端恰一条 route、装饰/面板零条、无孤儿终点（§6.3-10 已接受 31→32，总数不钉）', () => {
  // 2026-12-26 钉值改规则：route 总数随功能终端增减（42 双出风下出口补 route 后 32），
  // 守的是结构规则而非总数。功能终端 = system 为 supply_air/return_air 的终端；
  // 装饰百叶/工程面板（decorative）不得有 route（无风道）；supply/return route 的
  // 终点必须是功能终端且不重复。冷凝汇点允许多入；主卧冷凝 diagram 缺口单独显形。
  const checkRouteRule = (routes: typeof diagram.routes, terminals: typeof diagram.terminals): string[] => {
    const issues: string[] = [];
    const functional = terminals.filter((t) => t.system === 'supply_air' || t.system === 'return_air');
    const decorative = terminals.filter((t) => t.system === 'decorative');
    for (const t of functional) {
      const n = routes.filter((r) => r.to === t.id && (r.system === 'supply_air' || r.system === 'return_air')).length;
      if (n !== 1) issues.push(`功能终端 ${t.id} 有 ${n} 条 route（须恰 1 条）`);
    }
    for (const t of decorative) {
      const n = routes.filter((r) => r.to === t.id).length;
      if (n !== 0) issues.push(`装饰/面板 ${t.id} 有 ${n} 条 route（须 0 条）`);
    }
    const functionalIds = new Set(functional.map((t) => t.id));
    const seen = new Set<string>();
    for (const r of routes.filter((r) => r.system === 'supply_air' || r.system === 'return_air')) {
      if (!functionalIds.has(r.to)) issues.push(`route ${r.id} 终点 ${r.to} 不是功能终端（孤儿）`);
      if (seen.has(r.to)) issues.push(`route 终点 ${r.to} 重复`);
      seen.add(r.to);
    }
    return issues;
  };
  assert.deepEqual(checkRouteRule(diagram.routes, diagram.terminals), []);
  // 变异证明：删功能 route / 给装饰段加 route / 复制终点，规则各自变红
  const dropped = diagram.routes.filter((r) => r.id !== 'supply_master_route');
  assert.ok(checkRouteRule(dropped, diagram.terminals).some((i) => i.includes('supply_master')));
  const deco = diagram.terminals.find((t) => t.system === 'decorative')!;
  const added = [...diagram.routes, { ...diagram.routes[0], id: 'probe_deco_route', system: 'supply_air' as const, to: deco.id }];
  assert.ok(checkRouteRule(added, diagram.terminals).some((i) => i.includes(deco.id)));
  const dup = [...diagram.routes, { ...diagram.routes.find((r) => r.id === 'supply_master_route')!, id: 'probe_dup_route' }];
  assert.ok(checkRouteRule(dup, diagram.terminals).some((i) => i.includes('重复')));
  // 主卧冷凝 diagram 缺口显形（MEP 侧 condensate-master 仍在）：indoor 锚点中
  // 无冷凝出线的恰为 indoor_master——补线须显式改此登记，不顺手补冒充规则通过
  const indoorAnchors = diagram.anchors.filter((a) => a.id.startsWith('indoor_')).map((a) => a.id);
  const condensateFrom = new Set(diagram.routes.filter((r) => r.system === 'condensate').map((r) => r.from));
  assert.deepEqual(indoorAnchors.filter((id) => !condensateFrom.has(id)), ['indoor_master'],
    '主卧冷凝 diagram 缺口登记：仅 indoor_master 无冷凝出线');
  for (const id of ['supply_living_bottom', 'supply_dining_bottom']) {
    assert.ok(!diagram.terminals.some((t) => t.id === id), `${id} 已随侧长底短删除（底出风封堵、无底面风口）`);
  }
});

test('钉：3 处散文改字不改值（裁定二）——方向词修正、坐标原样', () => {
  const diningCandidate = diagram.anchors.find((anchor) => anchor.id === 'condensate_dining_outlet_candidate')!;
  assert.match(diningCandidate.reason!, /北侧0\.41m/);
  assert.ok(!/南侧0\.41m/.test(diningCandidate.reason!), '旧方向词「南侧0.41m」必须删净（改字说明里的引注不算）');
  const returnParent = diagram.terminals.find((terminal) => terminal.id === 'return_parent')!;
  assert.match(returnParent.reason!, /南偏 0\.15m/);
  assert.ok(!/正下方（机身/.test(returnParent.reason!), '旧表述「正下方（机身 …）」必须删净——实测南偏 0.15');
});

// ───────── branch_dining ↔ MEP refrigerant-dining 跨文件 parity（验伪轮修复） ─────────
// 既有 junction↔anchor 等值断言只遍历 MEP junctions（全仓仅 condensate_living_dining_merge），
// branch_dining ↔ refrigerant-dining via 内联点之间原本无任何机器对账：变异 y→2.55 零红
// （独立验伪员 m2-dining255 实测，空转面）。本组测试补上双向 parity 门禁。

const mepConfig = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
// parity 对账读统一出口的 viaPoints（issue #98 二阶段 S1）。统一出口要全上下文：
// 挂载点位（如 night_corridor）无声明 x/z，缺 mountHosts 时解算直接抛错、不回落。
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: Record<string, Array<Record<string, unknown>>> };
const mepIndexes = buildPlacementIndexes({
  geometry: { walls: realLayout.walls },
  furnishings: (house.furnishings ?? {}) as unknown as FurnishingsYaml,
  anchors: { rooms: new Map(realLayout.rooms.map((room) => [room.id, room])) },
});
const mepSources = endpointSourcesFromFacts(
  { electrical, plumbing, ceiling, hvac: hvacFacts },
  mepIndexes.pointWalls,
  mepIndexes.mountHosts,
);
const mepResolved = resolveMepRoutes(mepConfig, mepSources).routes;

test('绿：branch_dining 与 MEP refrigerant-dining via 节点跨文件逐位相等（裁定三 parity 门禁）', () => {
  const dining = diagram.anchors.find((anchor) => anchor.id === 'branch_dining')!;
  const node = mepResolved.find((item) => item.route.id === 'refrigerant-dining')!.viaPoints[0]!;
  assert.deepEqual([dining.position!.x, dining.position!.y, dining.position!.z], [node.x, node.y, node.z],
    `branch_dining (${dining.position!.x},${dining.position!.y},${dining.position!.z}) 必须逐位等于 MEP via (${node.x},${node.y},${node.z})`);
  const issues = lintHvacMepNodeParity({ anchors: diagram.anchors, mepRoutes: mepResolved });
  assert.deepEqual(issues, [], `parity 门禁必须全绿，实际：${issues.map((entry) => entry.message).join('；')}`);
});

test('红：hvac 侧 branch_dining y 漂移 2.6→2.55（验伪员主变异 m2-dining255 复刻）→ parity 红', () => {
  const drifted = diagram.anchors.map((anchor) => anchor.id === 'branch_dining'
    ? { ...anchor, position: { ...anchor.position!, y: 2.55 } }
    : anchor);
  const issues = lintHvacMepNodeParity({ anchors: drifted, mepRoutes: mepResolved });
  assert.equal(codesOf(issues).filter((code) => code === 'mep_node_parity_mismatch').length, 1,
    `hvac 侧漂移必须红：${JSON.stringify(issues)}`);
  assert.match(issues[0]!.message, /y=2\.55 .* y=2\.6/);
});

test('红：MEP 侧 via y 漂移 2.6→2.55（负对照 m2-mepside 复刻，内存变异）→ 同一断言红', () => {
  // 2026-11-15 issue #98 MEP batch 4：refrigerant-dining via 已关系化为单步 axis_run
  //（落点 y 取标高游标，首步即 route.from_height），不再有可改 y 的绝对步；变异改
  // from_height 2.6→2.55（同一字段、同一断言、同一计数——步内 y 仍被 schema 禁止）。
  const driftedMep = {
    ...mepConfig,
    routes: mepConfig.routes.map((route) => route.id === 'refrigerant-dining'
      ? { ...route, from_height: 2.55 }
      : route),
  };
  const issues = lintHvacMepNodeParity({ anchors: diagram.anchors, mepRoutes: resolveMepRoutes(driftedMep, mepSources).routes });
  assert.equal(codesOf(issues).filter((code) => code === 'mep_node_parity_mismatch').length, 1,
    `MEP 侧漂移必须红（同一门禁双向执法）：${JSON.stringify(issues)}`);
});

test('钉：parity 对账表快照——只登记裁定三认定的同源对，扩展/收缩都是评审事件', () => {
  // 其余 4 个 branch_* 是 schematic_only 示意（裁定四），MEP 不引用它们，不做 parity；
  // 22 条 diagram route 全量对齐 MEP 属 §6.3-10 未裁口径，不许顺手扩表。
  assert.deepEqual(HVAC_MEP_NODE_PARITY_PAIRS.map((pair) => `${pair.anchorId}↔${pair.mepRouteId}:via[${pair.viaIndex}]`), [
    'branch_dining↔refrigerant-dining:via[0]',
  ]);
});

// ───────── power_* 取电锚点三方配对（S3：serves_unit 显式化，取代 id 房间名隐式映射） ─────────
// 「哪个插座供哪台内机」原住 3 处（phase5-survey §3-2）：ceiling ac_*.power_point（无运行时
// 读者）、hvac power_* anchor ref、electrical host_intent 散文——anchor 与内机的对应只靠
// id 房间名推断。S3 给 6 个 power anchor 加显式 serves_unit，配对断言改基于
// lintHvacPowerPairing（单一实现在 shared/hvac-terminal-lint.ts）。S2 建在
// hvac-mep-drift-guard.test.ts 的 E8 三方配对（读 ceiling power_point）在 power_point 退场前
// 仍是活门禁，两份配对同配置并存全绿（该文件归另一路，本切片不动它，power_point 判定保留）。

test('绿：6 个 power anchor 的 serves_unit 四腿配对全绿（ref ↔ serves_unit ↔ host_intent ↔ route 终点）', () => {
  const issues = lintHvacPowerPairing({ anchors: diagram.anchors, ceiling, electrical, routes: diagram.routes });
  const errors = issues.filter((entry) => entry.level === 'error');
  assert.deepEqual(errors, [], `现配置配对必须全绿，实际：${errors.map((entry) => entry.message).join('；')}`);
  // 显式映射快照（S3 替代 id 房间名推断）：谁改 serves_unit、ref 或 route 终点都要过这道显形。
  const pairs = diagram.anchors.filter((anchor) => anchor.system === 'power')
    .map((anchor) => `${anchor.id}→${(anchor as HvacAnchorWithServesUnit).serves_unit}←${anchor.ref?.id}`)
    .sort();
  assert.deepEqual(pairs, [
    'power_child→ac_child←sock_child_ac',
    'power_dining→ac_dining←sock_dining_ac',
    'power_living→ac_living←sock_living_ac',
    'power_master→ac_master←sock_master_ac',
    'power_parent→ac_parent←sock_parent_ac',
    'power_study→ac_study←sock_study_ac',
  ]);
});

test('绿：host_intent 散文缺口显形为 warning——登记缺口快照 == [power_child]（与 S2 E8 同口径）', () => {
  const issues = lintHvacPowerPairing({ anchors: diagram.anchors, ceiling, electrical, routes: diagram.routes });
  const missing = issues.filter((entry) => entry.code === 'power_host_intent_missing');
  assert.deepEqual(missing.map((entry) => entry.terminalId), ['power_child'],
    '缺 host_intent 的取电点位集合必须与登记缺口一致（sock_child_ac，C FM-4）');
  assert.equal(issues.filter((entry) => entry.code === 'power_host_intent_mismatch').length, 0,
    '已声明 host_intent 的 5 个点位必须点名各自 serves_unit');
});

test('红：serves_unit 漂移到别家内机（power_child serves ac_master）→ route 终点腿报 power_route_target_mismatch', () => {
  // 合法 id 的错配：validate 的存在性校验抓不到（ac_master 真实存在且是 ac_indoor），
  // 只有配对 lint 的 route/ref/host_intent 三腿能抓——这正是本检查存在的原因。
  const drifted = diagram.anchors.map((anchor) => anchor.id === 'power_child'
    ? { ...anchor, serves_unit: 'ac_master' }
    : anchor);
  const issues = lintHvacPowerPairing({ anchors: drifted, ceiling, electrical, routes: diagram.routes });
  assert.equal(issues.filter((entry) => entry.code === 'power_route_target_mismatch').length, 1,
    `route 终点与 serves_unit 不再一致必须报：${JSON.stringify(issues)}`);
  const driftedFacts = { ...hvacFacts, plans: [{ ...plan, diagram: diagramWith((draft) => ({ ...draft, anchors: drifted })) }] } as unknown as ProjectHvacFacts;
  assert.doesNotThrow(() => validateProjectHvacFacts(driftedFacts, { electrical, ceiling }),
    '存在性校验对合法 id 错配不抛——错配防线只在配对 lint');
});

test('红：serves_unit 写错 id（ac_typo）→ validate 加载期即抛（存在性校验，与 terminal 侧同款 fail-closed）', () => {
  const broken = diagram.anchors.map((anchor) => anchor.id === 'power_child'
    ? { ...anchor, serves_unit: 'ac_typo' }
    : anchor);
  const brokenFacts = { ...hvacFacts, plans: [{ ...plan, diagram: diagramWith((draft) => ({ ...draft, anchors: broken })) }] } as unknown as ProjectHvacFacts;
  assert.throws(() => validateProjectHvacFacts(brokenFacts, { electrical, ceiling }), /serves unknown ceiling unit: ac_typo/);
});

test('红：power anchor 缺 serves_unit → lint 报 power_serves_unit_missing（validate 不抛，完整性归 lint）', () => {
  const missing = diagram.anchors.map((anchor) => {
    if (anchor.id !== 'power_child') return anchor;
    const clone: HvacAnchorWithServesUnit = { ...anchor };
    delete clone.serves_unit;
    return clone;
  });
  const issues = lintHvacPowerPairing({ anchors: missing, ceiling, electrical, routes: diagram.routes });
  assert.deepEqual(issues.filter((entry) => entry.code === 'power_serves_unit_missing').map((entry) => entry.terminalId), ['power_child'],
    '缺 serves_unit 必须点名（配对不得退回 id 房间名推断）');
});

test('红：serves_unit 用在非 power 锚点 → schema 拒绝（与 terminal 侧 offset 仅限 access 同款结构规则）', () => {
  assert.throws(() => HvacAnchorSchema.parse({
    id: 'indoor_probe', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_living' }, serves_unit: 'ac_living',
  }), /serves_unit 仅限 system=power/);
  // terminal 侧的 serves_unit（access 宿主）不受影响——同名不同物的边界钉住。
  assert.equal(syntheticAccess.serves_unit, 'ac_dining');
});
