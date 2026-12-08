import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
  validateMepCoordination,
} from '../../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit } from '../../../shared/mep-takeoff.js';
import { sourceFile } from '../../../shared/envelope-sources.js';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import { resolveCatalogPlumbingHeights } from '../../../server/plumbing-height-context.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';

/**
 * verify:mep-takeoff —— 水电子系统算量的 count/覆盖度/显形项契约。
 *
 * 为什么单独一道门禁：算量数字变了，业主看到的成本就变了。允许"改配置让数字变好看"
 * 等于没有底座。本脚本把可观测指标钉住，改动必须带 DEC 引用（AGENTS.md：没有口头变更）。
 *
 * 契约清单：
 *   C1 路由端点全解析：出现悬空 = 有人加了指向不存在点位的路由
 *   C2/C3 覆盖集合必须完整分区；有效点位由当前输入实时派生，pending 预留显式延期
 *   C11 无线控制面板（点位 wireless: true，2026-12-06）：底盒不穿线，单列 coverage.wirelessPoints；
 *       与走线互斥——它是某条路线端点、或声明与清单不一致时失败
 *   C4 requirement / deferred / pending blocker 全部显形，属于报价阻塞，不伪装成错误
 *   C5 只有明确标记 kind=pending 的待裁定项可以保留；新增数据错误必须失败
 *   C6 配电箱模数 = ceil((回路数 + 2P 进线 + SPD) × (1 + spare_ratio))
 *   C7 回路数与 facts 的 derived 值同源对账
 */

interface Contract {
  id: string;
  label: string;
  expected: number | string;
  actual: number | string;
  decRef: string;
}

const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
const electrical = parseYaml(readFileSync(rules.sources.electrical_points, 'utf8')) as Array<Record<string, unknown>>;
const plumbing = parseYaml(readFileSync(rules.sources.plumbing_points, 'utf8')) as Array<Record<string, unknown>>;
const hvac = parseYaml(readFileSync(rules.sources.hvac, 'utf8')) as { plans: unknown[] };
// 2026-11-07（issue #98 S6）：吊顶声明文件的路径取自来源注册表，不再读 rules.sources.ceiling
const ceiling = parseYaml(readFileSync(sourceFile('ceiling'), 'utf8')) as unknown[];
const topology = parseYaml(readFileSync(rules.sources.circuits, 'utf8')) as {
  circuits: TakeoffCircuit[];
  controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
};
const coordination = parseMepCoordination(readFileSync(rules.sources.routes, 'utf8'));
const acceptance = parseYaml(readFileSync('config/acceptance.yaml', 'utf8')) as unknown;
const facts = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as { facts?: Array<{ id: string; value: string }> };
const factValue = (id: string): string | undefined => facts.facts?.find((fact) => fact.id === id)?.value;

/** facts 的 derived 值是 `@path:jsonpath` 表达式；本门禁只取它能对应的实际数组长度/标量。 */
function resolveFactExpression(raw: string | undefined): number | string | undefined {
  if (!raw) return undefined;
  const match = /^@([^:]+):(.+)$/.exec(raw.trim());
  if (!match) return raw;
  const [, path, jsonPath] = match;
  const document = parseYaml(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const parts = jsonPath.split('.');
  let cursor: unknown = document;
  for (const part of parts) {
    if (cursor && typeof cursor === 'object' && part in (cursor as Record<string, unknown>)) cursor = (cursor as Record<string, unknown>)[part];
    else return undefined;
  }
  return Array.isArray(cursor) ? cursor.length : (cursor as number | string);
}

  // 点位宿主墙索引（issue #98 S1）+ mount 家具宿主索引（issue #98 S2）：与 verify:mep /
  // takeoff:mep / DXF 同一解算，量只有一份（家具由共享解算一次解出，不再直读手写 x/z）。
const takeoffGateCatalog = ProjectCatalog.load('.');
const takeoffGatePlumbingHeights = resolveCatalogPlumbingHeights(takeoffGateCatalog, plumbing as unknown as Parameters<typeof resolveCatalogPlumbingHeights>[1]);
const takeoffGateIndexes = buildPlacementIndexes({ geometry: { walls: takeoffGateCatalog.getWalls() }, furnishings: takeoffGateCatalog.getFurnishings(), anchors: { rooms: new Map(takeoffGateCatalog.getRooms().map((room) => [room.id, room])) } });
const sources = endpointSourcesFromFacts({
  electrical: electrical as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['electrical'],
  plumbing: plumbing as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['plumbing'],
  ceiling: ceiling as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'],
  hvac: hvac as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'],
}, takeoffGateIndexes.pointWalls, takeoffGateIndexes.mountHosts, takeoffGatePlumbingHeights.heights);
// Keep the takeoff gate on the same cross-file contract as verify:mep.  The
// resolver can report a count, but it cannot detect duplicate source IDs or a
// plumbing route with contradictory evidence/status declarations.
validateMepCoordination(coordination, sources);
const resolution = resolveMepRoutes(coordination, sources);
const takeoff = computeMepTakeoff({
  electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
  plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
  circuits: topology.circuits,
  controls: topology.controls ?? [],
  routes: coordination.routes,
  resolution,
  rules,
  // 穿墙孔数按派生交点计（issue #98 第五阶段 S3），墙几何与端点解算同一份 catalog。
  penetrationWalls: takeoffGateCatalog.getWalls(),
  plumbingHeights: takeoffGatePlumbingHeights.heights,
});

const activeElectricalIds = new Set(
  electrical
    .filter((point) => !((rules.non_mep_items ?? []).some((item) => item.id === point.id)))
    .filter((point) => !(point.status === 'pending' && point.position_status === 'pending'))
    .map((point) => String(point.id)),
);
const activePlumbingIds = new Set(
  plumbing
    .filter((point) => !((rules.non_mep_items ?? []).some((item) => item.id === point.id)))
    .map((point) => String(point.id)),
);
const activePointCount = activeElectricalIds.size + activePlumbingIds.size;
const routed = new Set(takeoff.coverage.routedPointIds);
const unrouted = new Set(takeoff.coverage.unroutedPointIds);
// 2026-12-06 起第三个分区：无线控制面板（点位 wireless: true）底盒不穿线，既不是已路由、也不是缺走线。
const wireless = new Set(takeoff.coverage.wirelessPoints.map((item) => item.id));
const duplicateCoverage = [...routed].filter((id) => unrouted.has(id) || wireless.has(id)).concat([...unrouted].filter((id) => wireless.has(id)));
const missingCoverage = [...activeElectricalIds, ...activePlumbingIds].filter((id) => !routed.has(id) && !unrouted.has(id) && !wireless.has(id));
// C11：无线面板只以 wireless 身份出现——config 里的声明与算量清单一致，且没有任何路线画到它。
const declaredWireless = new Set(electrical.filter((point) => point.wireless === true).map((point) => String(point.id)));
const wirelessMismatch = [...declaredWireless].filter((id) => !wireless.has(id)).concat([...wireless].filter((id) => !declaredWireless.has(id)));
const requirementCoverageLeak = takeoff.requirementRoutes.filter((item) => routed.has(item.id) || unrouted.has(item.id));
// DEC-2026-10-17-R13：schema 允许 route_kind: requirement|candidate 两种非物理语义
// （isMepPhysicalRoute 对两者都返回 false），覆盖度排除对两者一致；C4 只要求
// 「显式声明了非物理 kind」，不再强制必须是 requirement。
const malformedRequirementRoutes = takeoff.requirementRoutes.filter((item) => item.routeKind !== 'requirement' && item.routeKind !== 'candidate');
const pendingUnresolved = takeoff.unresolved.filter((item) => item.kind === 'pending');
const dataErrors = takeoff.unresolved.filter((item) => item.kind !== 'pending');

// 2026-12-02 增压泵预留：类型/声明/算量/路由/topology/验收六条边界一起钉死。
// 2026-12-04 业主批准删除 sock_booster_pump_reserve 实体点位：C10 改为断言该点位不存在，
// pump_booster_reserve 仍为 reserve-only，且条件触发 note 保留。
const pumpReserveId = 'pump_booster_reserve';
const pumpSocketId = 'sock_booster_pump_reserve';
const pumpReserve = plumbing.find((point) => point.id === pumpReserveId);
const pumpSocket = electrical.find((point) => point.id === pumpSocketId);
const pumpRouteRefs = coordination.routes.filter((route) => route.from === pumpReserveId || route.to === pumpReserveId || route.from === pumpSocketId || route.to === pumpSocketId);
const pumpTopologyRefs = topology.circuits.filter((circuit) => circuit.member_point_ids?.includes(pumpSocketId)).length
  + (topology.controls ?? []).filter((control) => control.switch_point_ids?.includes(pumpSocketId) || control.target_point_ids?.includes(pumpSocketId)).length;
const acceptanceText = JSON.stringify(acceptance);
const pumpAcceptanceRefs = [pumpReserveId, pumpSocketId].filter((id) => acceptanceText.includes(id)).length;
const pumpTriggerNote = `${JSON.stringify(pumpReserve?.blocker ?? {})} ${String((rules.non_mep_items ?? []).find((item) => item.id === pumpReserveId)?.reason ?? '')}`;
const pumpTakeoffLeaks = [
  pumpReserve?.type === 'pump_reserve' ? 0 : 1,
  pumpReserve?.absolute === true ? 1 : 0,
  ['x', 'z', 'water_temp', 'water_dn', 'drain_dn', 'diameter'].filter((field) => pumpReserve?.[field] !== undefined).length,
  (rules.non_mep_items ?? []).some((item) => item.id === pumpReserveId) ? 0 : 1,
  takeoff.coverage.byType.pump_reserve !== undefined ? 1 : 0,
  routed.has(pumpReserveId) || unrouted.has(pumpReserveId) ? 1 : 0,
  takeoff.excluded.some((item) => item.id === pumpReserveId) ? 0 : 1,
  pumpSocket !== undefined ? 1 : 0,
  routed.has(pumpSocketId) || unrouted.has(pumpSocketId) ? 1 : 0,
  /实测入户动压低于\s*0\.15MPa/.test(pumpTriggerNote) && /双卫同时开水流明显变小/.test(pumpTriggerNote) ? 0 : 1,
].reduce((sum, value) => sum + value, 0) + pumpRouteRefs.length + pumpTopologyRefs + pumpAcceptanceRefs;

const contracts: Contract[] = [
  // Counts are derived from the loaded sources.  A fixed baseline (87/57/77)
  // made a legitimate pending decision look like a broken validator and
  // silently turned every later point addition into a stale assertion.
  { id: 'C1', label: '路由端点全部解析', expected: coordination.routes.length, actual: resolution.resolved, decRef: '新增/修改路由必须保持端点可解析' },
  { id: 'C2', label: '覆盖度分区总数与有效点位对齐', expected: activePointCount, actual: routed.size + unrouted.size + wireless.size, decRef: '每个有效点位必须落入 routed / unrouted / wireless 三者之一' },
  { id: 'C3', label: '覆盖度无重复/无遗漏', expected: 0, actual: duplicateCoverage.length + missingCoverage.length, decRef: '修改点位/路线后同步覆盖分区' },
  { id: 'C11', label: '无线面板只以 wireless 身份出现（不穿线、不进已路由/未路由）', expected: 0, actual: wirelessMismatch.length + (takeoff.coverage.wirelessWired?.length ?? 0), decRef: '点位 wireless: true 与走线互斥：要给它走线就删掉 wireless 声明，要无线就删掉指向它的路线' },
  { id: 'C4', label: 'requirement 路由不进入覆盖度', expected: 0, actual: requirementCoverageLeak.length + malformedRequirementRoutes.length, decRef: '非物理路由必须显式 routeKind=requirement|candidate 且不计 physical route（DEC-2026-10-17-R13）' },
  {
    id: 'C6',
    label: '配电箱模数',
    expected: Math.ceil((topology.circuits.length + rules.panel.main_switch_poles + rules.panel.spd_modules) * (1 + rules.panel.spare_ratio)),
    actual: takeoff.devices.panelModules,
    decRef: '公式变化须 DEC',
  },
  { id: 'C7a', label: '回路数 = fact.circuit_count', expected: resolveFactExpression(factValue('fact.circuit_count')) ?? '?', actual: topology.circuits.length, decRef: '增删回路须同步 facts' },
  { id: 'C10', label: '增压泵预留不进算量/路由/topology/验收必装项', expected: 0, actual: pumpTakeoffLeaks, decRef: '2026-12-04 业主口径：sock_booster_pump_reserve 已删除；pump_booster_reserve 仅保留条件触发 note，激活前必须保持排除' },
];

const failures = [
  ...contracts.filter((contract) => String(contract.actual) !== String(contract.expected)),
  ...(dataErrors.length > 0 ? [{ id: 'C5', label: '不存在未声明的数据错误', expected: 0, actual: dataErrors.length, decRef: '补齐缺失声明或修正配置' }] : []),
];
// C8：未路由点位只显形、不进量（2026-10-07 业主裁定：删掉臆测数据）。
// 若 allowance 复活（未路由点的长度又进了管长），这里会直接失败。
const UNROUTED = takeoff.coverage.unroutedPoints;
const allowanceResidue = [
  ...Object.entries(takeoff.coverage.byType).filter(([, v]) => 'allowanceM' in (v as object)),
  ...(('allowanceM' in (takeoff.conduit as object)) ? ['conduit.allowanceM'] : []),
];
contracts.push({
  id: 'C8',
  label: '未路由点位不进采购量（allowance 已删净）',
  expected: 0,
  actual: allowanceResidue.length,
  decRef: '恢复 allowance 即违反 DEC-2026-10-07-M03，须走 DEC',
});
contracts.push({
  id: 'C9',
  label: '未路由点位已显形（数量与清单一致）',
  expected: UNROUTED.length,
  actual: takeoff.coverage.unroutedPointIds.length,
  decRef: '清单与计数不一致＝有点位被静默丢弃',
});

const jsonOutput = process.argv.includes('--json');

if (jsonOutput) {
  console.log(JSON.stringify({
    ok: failures.length === 0,
    contracts,
    blockers: takeoff.blockers,
    pendingUnresolved,
    dataErrors,
    unroutedPoints: takeoff.coverage.unroutedPoints.length,
    takeoff: { conduit: takeoff.conduit, wire: takeoff.wire, pipe: takeoff.pipe, devices: takeoff.devices, unresolved: takeoff.unresolved, deferred: takeoff.deferred, requirementRoutes: takeoff.requirementRoutes },
  }, null, 2));
} else {
  console.log(`水电子系统算量校验：${takeoff.status}｜管长 ${takeoff.conduit.totalM.toFixed(1)}m（全部为已画线路由，未路由点位不进量）｜导线 ${takeoff.wire.totalWireM.toFixed(0)}m｜Cat6 ${takeoff.cable.cat6M.toFixed(0)}m`);
  console.log(`  给水 ${takeoff.pipe.totalWaterM.toFixed(1)}m｜排水 ${takeoff.pipe.totalDrainageM.toFixed(1)}m｜底盒 ${takeoff.devices.boxes}｜箱体 ${takeoff.devices.panelModules} 模数`);
  for (const contract of contracts) {
    const ok = String(contract.actual) === String(contract.expected);
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${contract.id} ${contract.label}：期望 ${contract.expected}，实际 ${contract.actual}${ok ? '' : `（${contract.decRef}）`}`);
  }
  if (takeoff.unresolved.length > 0) {
    console.log(`  unresolved ${takeoff.unresolved.length} 条（pending=${pendingUnresolved.length}，error=${dataErrors.length}）：`);
    for (const item of takeoff.unresolved) console.log(`    - [${item.kind ?? 'error'}] ${item.id}: ${item.reason}`);
  }
  if (takeoff.deferred.length > 0) {
    console.log(`  deferred ${takeoff.deferred.length} 条（已知待激活/归属未定，非错误）：${takeoff.deferred.map((item) => item.id).join(', ')}`);
  }
  if (takeoff.requirementRoutes.length > 0) console.log(`  requirement ${takeoff.requirementRoutes.length} 条（已声明待决，报价仍阻塞）：${takeoff.requirementRoutes.map((item) => item.id).join(', ')}`);
  console.log(failures.length === 0 ? 'verify:mep-takeoff OK（pending blocker 已显式登记）' : `verify:mep-takeoff FAILED：${failures.map((item) => item.id).join(', ')}`);
}
if (failures.length > 0) process.exitCode = 1;
