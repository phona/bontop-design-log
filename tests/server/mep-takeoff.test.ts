import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import {
  derivedSlopeRunToHeight,
  endpointSourcesFromFacts,
  isMepViaCoordinate,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, parseWireSizeMm2, pricedCircuitLength, travelerNodeKey, travelerSubtreeLength, unionPlanLength, type MepTakeoffRules, type TakeoffCircuit, type TravelerGraphEdge } from '../../shared/mep-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

/**
 * 水电子系统算量（Phase 0）。四道防线：
 *  ① schema：config/plumbing.yaml 的 water_temp/water_dn/drain_dn 错字被 strict 拦下（见 verify:facts）；
 *  ② 覆盖度契约：routed/unrouted 计数是"稳定底座"的可观测指标——谁改了路由或点位，
 *     这里立刻红，必须走 DEC 而不是悄悄把数字变好看；
 *  ③ 双实现交叉：层长用本模块 + 测试内独立手写循环各算一次，容差 1e-6；
 *  ④ 显形项契约：unresolved 只允许"主干线径未裁定"这一条；出现新条目 = 有人缺声明，测试失败。
 */

const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as Array<Record<string, unknown>>;
const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as Array<Record<string, unknown>>;
const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as { plans: unknown[] };
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const topology = parseYaml(readFileSync('config/electrical-topology.yaml', 'utf8')) as {
  circuits: TakeoffCircuit[];
  controls?: Array<{ switch_point_ids?: string[]; target_point_ids?: string[] }>;
};
const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));

// 点位宿主墙/家具索引（issue #98 S1/S3）：与 scripts/project/mep-takeoff.ts 同一构造。
// S3 起沿墙/挂载点位不再声明绝对 x/z，不传索引则 68 个路线端点解析不出。
// 二阶段 S1 起家具宿主索引须走 buildPlacementIndexes 统一解算：anchor 家具无手写 x/z，
// 直读 x/z 的 pointMountHostIndex 会把它静默排除，锚定点位随即断引用。
const geometry = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf-8')) as VertexLayoutYaml;
const layout = resolveLayout(geometry);
const pointWalls = pointWallIndexFromElements(layout.walls);
const houseForMountHosts = parseYaml(readFileSync('config/house.yaml', 'utf-8')) as { furnishings?: FurnishingsYaml };
const { mountHosts } = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: houseForMountHosts.furnishings ?? {} });
const sources = endpointSourcesFromFacts({
  electrical: electrical as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['electrical'],
  plumbing: plumbing as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['plumbing'],
  ceiling: ceiling as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'],
  hvac: hvac as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'],
}, pointWalls, mountHosts);
const resolution = resolveMepRoutes(coordination, sources);
const takeoff = computeMepTakeoff({
  electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
  plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
  circuits: topology.circuits,
  controls: topology.controls ?? [],
  routes: coordination.routes,
  resolution,
  rules,
  alterationPenetrations: coordination.alteration_penetrations.length,
});

test('线径解析只认显式字符串，猜不了', () => {
  assert.equal(parseWireSizeMm2('1.5mm²(φ16)'), '1.5');
  assert.equal(parseWireSizeMm2('4.0mm²(φ20)'), '4.0');
  assert.equal(parseWireSizeMm2('4.0mm²(φ20)（proposed，按 docs/...）'), '4.0');
  assert.equal(parseWireSizeMm2(undefined), null);
  assert.equal(parseWireSizeMm2('待厂家铭牌核验'), null);
});

test('端点全部可解析：179 条路由 0 悬空（含 hvac anchors 的 bend_corridor）', () => {
  assert.equal(resolution.total, 179); // 2026-12-26 新增 water-garden-cold-a/b 两条 candidate（业主裁定入户花园给水改走垫层+假墙立管、复用原有孔；candidate 不计量只显形），177→179；2026-12-26 删西筒灯支线 178→177；2026-12-19 v17 收口机器实算 177→178；2026-12-17 儿童房床头北侧补两条走线 174→176；2026-12-17 补客卫照明两条走线 171→173；2026-12-16 侧长底短删 6 条底出风支管，177→171；上一态 178 = 2026-12-16 弱电不走吊顶删 weak-ap-master，179→178；上一态 179 = 2026-12-16 四间卧室书房下出风口支管 +4，175→179；上一态 175 = 2026-12-16 业主裁定删四条弱电路线，179→175；2026-12-16 删除花园两条 requirement 路线，181→179 // 2026-12-16 业主裁定：新增门边餐灯双控开关供电路线 strong-light-dining-switch-entrance，179→180 // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain 走线 strong-power-child-curtain，178→179；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先），179→178 // 2026-12-14 室内点位与开关：CTRL-03 新增 strong-power-corridor-west-sensor-night、PRIV-04 新增 strong-floor-master-bath-exit-west / strong-floor-master-entry-north，176→179 // 2026-12-14 合并客厅半去客厅化/玄关改造：新增 strong-power-living-tv-east / weak-living-east / strong-light-living-east-down-4-branch / strong-light-entry-sensor 四条、删 strong-power-living-tv-high 一条，173→176 // 2026-12-14 新增垃圾处理器走地路线 strong-floor-disposer-kitchen-disposer，172→173；2026-12-13 合入 landing：删路线 173→172 // 2026-12-10 床边对称性核查：客房北床头灯控新增供电路线 strong-light-bedrooms-study-guest-bed-n，174→175；合并树实算=175 // 2026-12-10 批 A：删中心地插支线 strong-floor-living-living-center，175→174；2026-12-10 两条灯带供电 MEP 路线退场 177→175；此前合并树 175→177（远端删花园两路线、DN32 作废主管后 175，B1 加 flue/gas 两条候选线）
  assert.equal(resolution.unresolved, 0);
});

test('路由端点解析不建第二份坐标：内联坐标对象与 id 引用混用都被解析', () => {
  const inline = coordination.routes.filter((route) => typeof route.from === 'object' || typeof route.to === 'object');
  const byId = coordination.routes.filter((route) => typeof route.from === 'string');
  assert.ok(inline.length > 0, '应存在内联坐标端点（给水 requirement 路由）');
  assert.ok(byId.length > 0, '应存在 id 引用端点');
});

const pointHeights = new Map<string, number>();
for (const point of [...electrical, ...plumbing]) {
  const height = (point as { height?: number }).height;
  if (height !== undefined) pointHeights.set(String(point.id), height);
}

/** 测试内独立实现：逐 physical route 用原始 via 折线 + 竖向下引段重算层长，与模块输出交叉验证。 */
function independentLayerLength(layer: string, coord: typeof coordination = coordination, reso: typeof resolution = resolution): number {
  let total = 0;
  for (const route of coord.routes) {
    if (route.layer !== layer) continue;
    // 2026-12-06：一端为 ac_controller 的强电层路线按线控器信号管计，不进 strongPowerM。
    if (layer === 'strong_power' && [route.from, route.to].some(
      (endpoint) => typeof endpoint === 'string' && electrical.find((point) => point.id === endpoint)?.type === 'ac_controller',
    )) continue;
    const resolved = reso.routes.find((item) => item.route.id === route.id);
    if (!resolved || resolved.unresolved.length > 0 || !resolved.metadata.physicalRoute) continue;
    const points: Array<[number, number, number]> = [];
    // 与统一出口 resolved.points 同优先级：路由自己声明的 from_height/to_height 优先于点位高度；
    // slope_run 路由删了 to_height，终端标高由末步落点派生（与解算器共用 derivedSlopeRunToHeight
    // 单一实现，见 schema：to_height ?? 派生落点 ?? 端点 y）。直接读端点 y 会错：立管端点
    // 本就不带 y（会把终端当成 y=0、凭空多出约 0.02m 竖直段），客卫支管派生终端 0.00352m
    // 也会被端点高度 0.02m 顶回、多出 0.0035m 上升段——两种都会让本交叉验证超 1e-6 容差。
    if (resolved.from) points.push([resolved.from.x, route.from_height ?? resolved.from.y ?? 0, resolved.from.z]);
    for (const via of resolved.viaPoints) points.push([via.x, via.y ?? 0, via.z]);
    if (resolved.to) points.push([resolved.to.x, route.to_height ?? derivedSlopeRunToHeight(route, resolved.viaPoints) ?? resolved.to.y ?? 0, resolved.to.z]);
    // 零平面位移（首末平面点重合）的路由只贡献竖向长度，仓库口径不计为 physical 折线；本独立实现同步排除
    const first = points[0];
    const last = points[points.length - 1];
    if (route.route_kind !== 'physical' && first[0] === last[0] && first[2] === last[2]) continue;
    // 终点是"未激活预留点位"（position_status 与 status 均 pending，如 sock_child_ac / sock_kitchen_oven）的
    // 路由不进量：预留接口未激活前不占箱位、不进场（口径见 electrical-topology pending_parameters）
    if (typeof route.to === 'string') {
      const point = electrical.find((item) => (item as { id?: string }).id === route.to) as
        | { position_status?: string; status?: string }
        | undefined;
      if (point?.position_status === 'pending' && point?.status === 'pending') continue;
    }
    for (let i = 1; i < points.length; i += 1) {
      total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
    }
    // 竖向下引段：终点有点位高度声明时，末点 y − height（负值取 0）。
    // issue #243 step 4：末点 y 为统一来源（与生产实现同口径）；旧口径 to_height ?? 端点 y
    // 对删了 to_height 的 slope_run 路由会读 stale 声明（客卫支管：端点 0.02m vs 派生 0.012m）。
    if (typeof route.to === 'string') {
      const height = pointHeights.get(route.to);
      if (height !== undefined && points.length > 0) {
        total += Math.max(0, points[points.length - 1][1] - height);
      }
    }
    // 起点 stub：首点 y − 起点位高度（负值取 0），与生产实现 fromDrop 同口径
    // （量价算法审计 D3：此前只计 to 端，from 端 13 条路由共 0.2962m 静默漏计）。
    if (typeof route.from === 'string') {
      const fromHeight = pointHeights.get(route.from);
      if (fromHeight !== undefined && points.length > 0) {
        total += Math.max(0, points[0][1] - fromHeight);
      }
    }
  }
  return total;
}

test('层长双实现交叉验证（折线 + 竖向下引段）', () => {
  assert.ok(Math.abs(takeoff.conduit.strongPowerM - independentLayerLength('strong_power')) < 1e-6);
  assert.ok(Math.abs(takeoff.conduit.weakPowerM - independentLayerLength('weak_power')) < 1e-6);
  assert.ok(Math.abs(takeoff.conduit.waterSupplyM - independentLayerLength('water_supply')) < 1e-6);
  assert.ok(Math.abs(takeoff.conduit.drainageM - independentLayerLength('drainage')) < 1e-6);
  // 已画线端点以顶面设备为主（空调插座 2.5m/灯具 2.7~2.8m），竖向下引实测量级应在个位数米
  assert.ok(takeoff.conduit.terminalDropM > 0 && takeoff.conduit.terminalDropM < 5, `竖向下引段 ${takeoff.conduit.terminalDropM}m`);
});

test('终端下引跟随派生终端：客卫支管坡度 1%→0.25%，下引段按派生终端计（issue #243 step 4）', () => {
  // 旧口径读 route.to_height ?? 端点 y：drain-guest-bath 删了 to_height，端点
  // drain_gbath_floor y=0.02，下引恒为 0——坡度一动、派生终端变了，下引也不跟随。
  // 新口径读统一出口末点 y：坡度 0.0025 时派生终端高于点位 0.02m，超出部分必须进量。
  const mutated = structuredClone(coordination);
  const guest = mutated.routes.find((route) => route.id === 'drain-guest-bath')!;
  assert.equal(guest.slope, 0.01);
  guest.slope = 0.0025;
  const mutatedResolution = resolveMepRoutes(mutated, sources);
  const baseTerminal = resolution.routes.find((item) => item.route.id === 'drain-guest-bath')!.points.at(-1)?.y;
  const mutatedTerminal = mutatedResolution.routes.find((item) => item.route.id === 'drain-guest-bath')!.points.at(-1)?.y;
  assert.ok(baseTerminal !== undefined && Math.abs(baseTerminal - 0.00352) < 1e-9, `基线派生终端须为 0.00352m，实际 ${baseTerminal}`);
  assert.ok(mutatedTerminal !== undefined && mutatedTerminal > 0.02, `坡度降至 0.25% 后派生终端须高于点位 0.02m，实际 ${mutatedTerminal}`);
  const mutatedTakeoff = computeMepTakeoff({
    electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: mutated.routes,
    resolution: mutatedResolution,
    rules,
  });
  // 2026-11-30 复核：不再钉整份 unresolved 清单（当前另有两条 kitchen drain）；
  // 只守本测试subject：drain-guest-bath 可解、主干线径未裁定仍显形。
  const unresolvedIds = mutatedTakeoff.unresolved.map((item) => item.id);
  assert.ok(unresolvedIds.includes('trunk_strong_main'), '主干线径未裁定必须继续显形');
  assert.ok(!unresolvedIds.includes('drain-guest-bath'), 'drain-guest-bath 变异后必须可解');
  const expectedDrop = mutatedTerminal - 0.02;
  assert.ok(
    Math.abs((mutatedTakeoff.conduit.terminalDropM - takeoff.conduit.terminalDropM) - expectedDrop) < 1e-9,
    `下引增量须等于派生终端超出点位的部分 ${expectedDrop}，实际 ${mutatedTakeoff.conduit.terminalDropM - takeoff.conduit.terminalDropM}`,
  );
  // 交叉验证在变异配置上仍成立（独立实现同口径读末点 y；旧口径会在此差 expectedDrop）。
  assert.ok(Math.abs(mutatedTakeoff.conduit.drainageM - independentLayerLength('drainage', mutated, mutatedResolution)) < 1e-6);
});

test('起点竖直 stub 计入层长：折线起点高于起点位安装高度的部分不是凭空消失（量价算法审计 D3）', () => {
  // 独立复算：逐 physical route 取统一出口折线首点 y − 起点位高度（负值取 0），
  // 与 production 的 fromDropSpan 同规则、不同实现；不钉真实 config 的合计/分层数值。
  const fromDropByLayer: Record<string, number> = {};
  let fromDropTotal = 0;
  for (const route of coordination.routes) {
    const resolved = resolution.routes.find((item) => item.route.id === route.id);
    if (!resolved || resolved.unresolved.length > 0 || !resolved.metadata.physicalRoute) continue;
    if (typeof route.from !== 'string') continue;
    // 与生产层长同口径：线控器信号管不进强电材料层长，其起点 stub 也不参与本断言。
    if ([route.from, route.to].some(
      (endpoint) => typeof endpoint === 'string' && electrical.find((point) => point.id === endpoint)?.type === 'ac_controller',
    )) continue;
    const height = pointHeights.get(route.from);
    if (height === undefined) continue;
    const firstY = resolved.points[0]?.y ?? (route as { from_height?: number }).from_height ?? resolved.from?.y;
    if (firstY === undefined) continue;
    const drop = Math.max(0, firstY - height);
    if (drop > 0) {
      fromDropByLayer[route.layer] = (fromDropByLayer[route.layer] ?? 0) + drop;
      fromDropTotal += drop;
    }
  }
  assert.ok(fromDropTotal > 0, '当前配置应存在起点竖直 stub，否则本用例失去回归意义');
  assert.ok(Math.abs(Object.values(fromDropByLayer).reduce((sum, value) => sum + value, 0) - fromDropTotal) < 1e-9);
  assert.ok(takeoff.conduit.terminalDropM >= fromDropTotal - 1e-6, 'terminalDropM 必须包含起点 stub，不能只计终点下引');
  // 层长交叉验证在修后仍成立（independentLayerLength 已同步含起点 stub）。
  assert.ok(Math.abs(takeoff.conduit.drainageM - independentLayerLength('drainage')) < 1e-6);
  assert.ok(Math.abs(takeoff.conduit.strongPowerM - independentLayerLength('strong_power')) < 1e-6);
});

test('起点竖直段须进入给排水采购量，不只进层长（Codex blocking，PR #255 复审第 5 轮）', () => {
  // D3 只补了层长 conduit：attributePipe/routeSegments 另起炉灶按折线重算长度、
  // 只补 terminalDrop，起点段从采购量里静默漏掉。最小输入：1m 水平排水路线 +
  // 1m 起点竖直段（from 点位高 0m、折线起点高 1m、to 点位高 1m 故终端下引为 0）。
  // 修复前 conduit.drainageM = 2m 但 pipe.totalDrainageM = 1.08（只计折线 ×1.08）。
  const baseRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['drainage'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 0,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const route = {
    id: 'probe-drain',
    layer: 'drainage',
    from: 'drain_from',
    to: 'drain_to',
    route_kind: 'physical',
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 1,
    resolved: 1,
    unresolved: 0,
    diagnostics: [],
    routes: [{
      route,
      from: { x: 0, z: 0, y: 1 },
      to: { x: 1, z: 0, y: 1 },
      points: [{ x: 0, y: 1, z: 0 }, { x: 1, y: 1, z: 0 }],
      viaPoints: [],
      unresolved: [],
      diagnostics: [],
      metadata: { physicalRoute: true, routeKind: 'physical' },
    }],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const plumbing = [
    { id: 'drain_from', room: 'guest_bath', type: 'drain', height: 0, drain_dn: 110 },
    { id: 'drain_to', room: 'guest_bath', type: 'drain', height: 1, drain_dn: 110 },
  ] as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'];
  const run = (rules: MepTakeoffRules) => computeMepTakeoff({
    electrical: [], plumbing, circuits: [], controls: [], routes: [route], resolution, rules,
  });
  // 端点推断口径（无 pipe_route_segments）：折线 1m + 起点段 1m，再 ×1.08。
  const inferred = run(baseRules);
  assert.equal(inferred.conduit.drainageM, 2);
  assert.ok(Math.abs(inferred.pipe.totalDrainageM - 2.16) < 1e-9);
  // 显式分段口径：起点段进首段（单段路由首尾同一段，两项都加；给水 fallback
  // 与分段共用同一行修正，此处只钉排水两条路）。
  const segmented = run({
    ...baseRules,
    pipe_route_segments: { 'probe-drain': [{ from_index: 0, to_index: 1, drain_dn: 110 }] },
  });
  assert.ok(Math.abs(segmented.pipe.totalDrainageM - 2.16) < 1e-9);
  // 生产量：排水起点 stub 0.1462m（D3 实测，10 条）× 1.08 = 0.157896m 进入
  // totalDrainageM（24.384521593854366 → 24.54241759385437，de110 +0.023436、
  // de50 +0.13446）；给水无 fromDrop，总量不变。
  // 2026-11-26/27 量房回填 PR #270：24.54241759385437 → 32.172003062806546（+7.629585），
  // 五条排水路由 3D 长增量 ×1.08 精确分解（fromDrop stub 不变 0.1462m）：
  // drain-robot-dock-to-riser 新增 +2.770138→+2.991750；
  // drain-mbath-vanity-to-riser 重画 +1.329712→+1.436089；
  // drain-gbath-shower-to-riser 立管改位 +1.500075→+1.620081；
  // drain-gbath-floor-to-riser 立管改位 +1.200060→+1.296065；
  // drain-gbath-vanity-to-riser 立管改位 +0.264445→+0.285601。
  // 2026-11-30 阶段 3.9：两条厨房下水补全 pipe_route_segments 后进入算量；生产量不钉快照，
  // 由 c.mep_drainage_pipe_parity（辅助两腿）与 verify:mep-takeoff 的端点/覆盖度契约共同放哨。
  assert.ok(Number.isFinite(takeoff.pipe.totalDrainageM) && takeoff.pipe.totalDrainageM > 0,
    '生产排水算量必须为正有限数值（不钉真实 config 快照）');
});

test('导线按 topology wire_size 分桶，不按 id 猜', () => {
  const bySize = new Map(takeoff.wire.bySize.map((bucket) => [bucket.wireSize, bucket]));
  assert.deepEqual([...bySize.keys()].sort(), ['1.5', '10', '2.5', '4.0']);
  // 当前拓扑 = 1.5mm²×4（照明）+ 10mm²×1（外机）+ 2.5mm²×13 + 4.0mm²×1。
  // 删除 allowance 后（DEC-2026-10-07-M03），**只有画了路由的回路才进导线量**：
  // 某个回路的点位全部未路由时该回路不出现在桶里（无管长即无导线），故 2.5mm² 先降为 13 个；
  // DEC-2026-10-17-R20：strong-ded-fridge 路由删除、专用冰箱回路由 sock_kitchen_fridge 改绑
  // sock_fridge_living 且暂未画路由 → dedicated_kitchen_fridge 整路退出桶，2.5mm² 13→12。
  // 该路自 2026-12-05 走地整改有已画线路（strong-ded-fridge-living）后已在 2.5 桶内；
  // 2026-12-14 收 4 成员（改名 dedicated_always_on，不影响入桶）；本轮唯一增量是新建
  // ordinary_power_guest（客房插座回路）→ 16→17。
  assert.equal(bySize.get('1.5')!.circuits.length, 4); // DEC-2026-10-13-R5 删 lighting_tv_ambient（1.5mm² 照明回路）后 5→4
  assert.equal(bySize.get('2.5')!.circuits.length, 16); // 2026-12-19 v17 收口机器实算 17→16；2026-12-14 业主裁定三间房普通插座拆两路，新建 ordinary_power_guest（2.5mm² 插座回路）一条，16→17 // 2026-12-09 业主裁定删入户花园 ordinary_power_garden（2.5mm² 插座回路）一条，17→16 // 2026-12-04 厨房改造后实测 15（新增微蒸烤与导台地插回路）；2026-12-05 走地整改（12-06 在新基线落地）：新增 S1 专线 dedicated_waterbar_s1 +1，阳台烘干机专线补 strong-ded-balcony-dryer-branch 后线径由「未解析」归入 2.5 +1，15→17
  assert.equal(bySize.get('10')!.circuits.length, 1); // 2026-12-02 外机专用回路升级为 10mm²
  assert.equal(bySize.get('4.0')!.circuits.length, 2); // 2026-12-19 导台专线 4mm²，机器实算 1→2
  // 未路由点位必须显形，且不得进任何采购量
  assert.equal(takeoff.coverage.unroutedPoints.length, takeoff.coverage.unroutedPointIds.length);
  assert.ok(takeoff.coverage.unroutedPoints.length > 0, '未路由点位必须显形（删 allowance 后必然 >0）');
  for (const bucket of takeoff.wire.bySize) {
    assert.ok(Math.abs(bucket.wireM - bucket.conduitM * bucket.cores * rules.units.loss.wire) < 1e-9, '导线 = 管长 × 芯数 × 损耗');
  }
});

test('覆盖度契约：routed + unrouted 与点位数对齐（非水电设施已排除）', () => {
  const nonMep = new Set((rules.non_mep_items ?? []).map((item) => item.id));
  const deferred = (point: Record<string, unknown>) => point.position_status === 'pending' && point.status === 'pending';
  const electricalCount = electrical.filter((point) => !nonMep.has(String(point.id)) && !deferred(point)).length;
  const plumbingCount = plumbing.filter((point) => !nonMep.has(String(point.id))).length;
  assert.equal(takeoff.coverage.routedPointIds.length + takeoff.coverage.unroutedPointIds.length, electricalCount + plumbingCount);
  // 只有 status 与 position_status 均 pending 的点位不进入可报价基线（当前仅儿童房空调插座）。
  // 2026-10-07 声明式补客客厅 ordinary_power_living 十条路由后，已画线点位 57 → 67；R15 删除 NP-4b 后 98→97；
  // DEC-2026-10-08-W01 给排水 15 条路线端点由内联坐标改绑点位 id + 新增 2 条路线，97→103。
  // 新增 routed 六点：shower_mbath / shower_gbath（v1 干管本来就画到它们，只是端点是内联坐标）、
  //   faucet_kitchen_purifier / drain_balcony_floor（本轮新支路）、water_entry / drain_riser_balcony（本轮新点位）。
  // DEC-2026-10-17-R20：删 strong-ded-fridge / strong-power-parent-child-parentbed-l 两条路由，
  //   sock_kitchen_fridge / sock_parent_bed_l 两点随之退出 routed（97→95）；本轮新增 7 电气点 +
  //   faucet_kitchen_dishwasher 均未画路由，全部落在 unrouted 侧显形（routed 不增）。
  assert.equal(takeoff.coverage.routedPointIds.length, 144); // 2026-12-26 删西筒灯及其支线 routed -1、走廊合并后机器实算 146→144；2026-12-19 v17 收口机器实算 148→146；2026-12-17 儿童房床头北侧两点进 routed 145→147；2026-12-16 业主裁定走廊夜灯合并删西端点，144→143；上一态 144 = 2026-12-16 业主裁定删四网口，已路由点位 148→144；2026-12-16 业主裁定：新增 switch_dining_entry 走线（strong-light-dining-switch-entrance），已路由点位 146→147 // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新走线 strong-power-child-curtain 终点 sock_child_curtain 进 routed，145→146；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯 light_living_east_down_4（2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：本钉数的是 coverage.routedPointIds（有端点路线的点位去重集），点位随支线删除 −1，146→145 // 2026-12-14 室内点位与开关：新增 sock_corridor_west_sensor_night / sock_master_bath_exit_west / sock_master_entry_north 三点各 +1 已路由（CTRL-18 删的 light_child_desk_soffit 本无路线、不在已路由集），143→146 // 2026-12-14 合并客厅半去客厅化/玄关改造：sock_living_tv_east / net_living_east / light_living_east_down_4 / sensor_entry_foyer 各 +1 已路由、sock_living_tv_high 随路线删除 −1，140→143 // 2026-12-14 新增垃圾处理器插座 sock_kitchen_disposer 及其走地路线，139→140；2026-12-13 合入 landing：取消梳妆台专用插座删 sock_master_bed_r 及其路线，140→139 // 2026-12-10 床边对称性核查：客房北床头 switch_guest_bed_n 补供电路线，141→142（合并树实算）；批 A 删中心地插 sock_living_center 142→141；2026-12-09 业主裁定删入户花园两点位及其供电线路，146→142 // 2026-12-07 全屋筒灯评审：点位净增 2，餐边柜三盏均有端点路线，145→147；2026-12-09 删 sock_living_drying/balcony_drying、night_corridor 改型、增 sock_corridor/foyer_sensor_night 后，按本夹具实算 147→146
  assert.equal(takeoff.coverage.byType.socket?.routed, 54); // 2026-12-28 内机电源接线盒：五个非延期内机取电点 type socket→junction_box，socket routed 59→54（junction_box routed 5 另桶）；2026-12-17 儿童房床头北侧插座进 routed 57→58；2026-12-16 走廊夜灯合并删西端插座，58→57； // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：sock_child_curtain（socket 类型、盒内预留、已画路由）计入 routed 56→57；上一态 2026-12-14 室内点位与开关：新增 3 只已路由插座 sock_corridor_west_sensor_night / sock_master_bath_exit_west / sock_master_entry_north，53→56 // 2026-12-14 新增垃圾处理器插座 sock_kitchen_disposer 带路线，52→53；2026-12-13 合入 landing：删已路由插座 sock_master_bed_r，53→52 // 2026-12-09 业主裁定删入户花园 sock_garden 一只已路由插座，54→53 // 四个厨房地插改墙插后 40→44；厨房照明并线删 sock_kitchen_east_counter，44→43；2026-12-05 走地整改（12-06 在新基线落地）：儿童房书桌地插改墙插 +1、新增 sock_waterbar_s1 +1、原无走线的 8 只插座补齐支线，43→53；2026-12-09 两项插座改型/新增后实算 53→54
  assert.equal(takeoff.coverage.byType.faucet?.routed, 7); // 2026-12-12 阳台小盆 faucet_balcony_basin 退场，8→7
  assert.equal(takeoff.coverage.byType.shower?.routed, 2); // 2026-11-17 Codex blocking（#260 第二轮）：两卫淋浴冷水进口改 type: shower_inlet（不再渲染成花洒），shower 桶 4→2；routed 总数仍 105
  assert.equal(takeoff.coverage.byType.shower_inlet?.routed, 2); // 两卫淋浴冷水进口（shower_inlet）随冷干管进入 routed，与 shower 桶分开计
  assert.equal(takeoff.coverage.byType.drain?.routed, 12); // 2026-12-12 阳台小盆退场 drain_balcony_basin 随路线退场，13→12 // 2026-11-27 PR #270：drain_robot_dock 随泵排支路进入 routed，11→12
  // W03 注意：两卫 4 处地漏**本来就在 routed 里**（drain-master-bath / drain-guest-bath 已把它们连成链），
  // 只是链子在 drain_mbath_floor / drain_gbath_floor 断头、没接立管；W03 补的是"接到立管"而非覆盖率，
  // 故 routed 仍为 104、排水 de50 由 16.09m → 21.39m（+5.30m）才是本轮的真实效果。
  assert.equal(takeoff.coverage.byType.drain?.unrouted, 0); // drain_garden 已于 2026-12-16 删除
  assert.equal(takeoff.coverage.byType.drain_riser?.routed, 4);
  assert.equal(takeoff.coverage.byType.water_supply?.routed, 1);
  assert.equal(takeoff.coverage.byType.water_supply?.total, 2); // 2026-12-26 新增 water_garden_cold（inferred、not_for_construction，候选路线只显形不计量 → 落 unrouted 侧显形）进桶，1→2；routed 仍 1 = water_entry；pump_booster_reserve 已迁出 water_supply 的旧口径不变
  assert.equal(takeoff.coverage.byType.water_heater?.routed, 1);
  assert.equal(takeoff.coverage.byType.pump_reserve, undefined, 'pump_reserve 是预留包络，不进覆盖度/算量');
  assert.ok(!takeoff.coverage.routedPointIds.includes('pump_booster_reserve'));
  assert.ok(!takeoff.coverage.unroutedPointIds.includes('pump_booster_reserve'));
  assert.equal(takeoff.coverage.unroutedPointIds.length, electricalCount + plumbingCount - takeoff.coverage.routedPointIds.length);
  // 未路由点位逐条显形，不进采购量
  assert.equal(takeoff.coverage.unroutedPoints.length, takeoff.coverage.unroutedPointIds.length);
});

test('显形项契约：unresolved 只允许"主干线径未裁定"这一条', () => {
  assert.equal(takeoff.unresolved.length, 1);
  assert.equal(takeoff.unresolved[0].id, 'trunk_strong_main');
  assert.equal(takeoff.feasibleForQuote, false, '主干线径未裁定前不得进入报价');
});

test('requirement/candidate 路由只显形不计量：4 条待决（主卫热水 2026-12-16 改 physical 显形；花园两条 2026-12-26 改走垫层+假墙立管、以 candidate 复活）（DEC-2026-10-17-R13）', () => {
  // 2026-10-07 v1：6 条给水 + 1 条排水 requirement 已按推断锚点提升为 physical（uncertainty ±0.3m、
  // construction_status 恒 pending），剩余 2 条属 pending-site-data 第48项"入户花园去留未决"——未决不计量的。
  // DEC-2026-10-17-R13：3 条 v1 估算水路（kitchen / hot-mbath / hot-gbath）显式声明 route_kind: candidate
  //（reason 载明 ±0.3m 估算、量房日按实重画），与 garden 两条同样只显形、不进管长——
  // 与 C8「臆测数据不进量」业主裁定同向；量房实测重画为 physical 后长度自然回归。
  // 2026-12-16 业主裁定删花园两条 requirement 路线（2→0）；2026-12-26 业主裁定入户花园给水管保留改走法
  //（垫层沿墙根 + 柱南面假墙立管 + 复用门头原有孔），两条 candidate 复活、not_for_construction 非放线依据。
  assert.equal(takeoff.requirementRoutes.length, 4);
  assert.deepEqual(takeoff.requirementRoutes.map((item) => item.id).sort(), [
    'water-garden-cold-a',
    'water-garden-cold-b',
    'water-hot-water-gbath-requirement',
    'water-kitchen-requirement',
  ]);
  assert.ok(takeoff.requirementRoutes.every((item) => item.routeKind === 'requirement' || item.routeKind === 'candidate'));
  for (const item of takeoff.requirementRoutes) {
    assert.ok(!takeoff.coverage.routedPointIds.includes(item.id), 'requirement/candidate 路由不算覆盖');
  }
});

test('空调层与非水电设施被排除并带 reason', () => {
  const excluded = takeoff.excluded.map((item) => item.layer ?? item.id);
  for (const layer of ['refrigerant', 'condensate', 'supply_air', 'return_air', 'gas', 'flue']) assert.ok(excluded.includes(layer));
  for (const id of ['gas_meter_kitchen', 'gas_connection_water_heater', 'flue_outlet_water_heater', 'duct_kitchen_exhaust', 'pump_booster_reserve']) {
    assert.ok(excluded.includes(id));
    assert.ok((takeoff.excluded.find((item) => item.id === id)?.reason ?? '').length > 0);
  }
});

test('设备量：底盒/模数/断路器/穿墙孔', () => {
  assert.equal(takeoff.devices.boxes, 80); // 2026-12-28 内机电源接线盒：六点 type socket→junction_box（业主裁定），junction_box 加入 BOX_TYPES 计入底盒——但五个非延期点当 socket 时已计入，改类型净差 0，总数不变；sock_child_ac 双 pending 延期前后都不计（80 不变，机器实算）// 2026-12-19 v17 三键合并等机器实算 82→80；2026-12-17 儿童房床头北侧两底盒 79→81；2026-12-16 业主裁定走廊夜灯合并删西端点，底盒 79→78；上一态 79 = 2026-12-16 业主裁定删四网口，底盒 83→79；2026-12-16 删除退役机器人插座，84→83 // 2026-12-16 业主裁定：新增 switch_dining_entry 计 1 个底盒，82→83 // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：sock_child_curtain 盒内预留计 1 个底盒，81→82；上一态 2026-12-14 室内点位与开关：新增 sock_corridor_west_sensor_night / sock_master_bath_exit_west / sock_master_entry_north 三底盒（CTRL-18 删的 light_child_desk_soffit 为灯具、无底盒），78→81 // 2026-12-14 合并客厅半去客厅化/玄关改造：sock_living_tv_east / net_living_east 各 +1 底盒、sock_living_tv_high 退场，77→78（sensor_entry_foyer 为吊顶空腔器具、light_living_east_down_4 为灯具，不计底盒） // 2026-12-14 新增垃圾处理器插座底盒，76→77；2026-12-13 业主裁定取消专用插座 sock_master_bed_r，其底盒随点退场，机器实算 77→76；2026-12-11 sock_master_projector（地插底盒）退役，机器实算 78→77 // 2026-12-10 床边对称性核查：客房北床头 switch_guest_bed_n 新增底盒，77→78（合并树实算）；批 A 删中心地插 sock_living_center 的地插底盒 78→77；2026-12-09 业主裁定删入户花园 sock_garden / switch_garden 两底盒，80→78 // 2026-12-05 飘窗补光 77→80；厨房照明并线 80→78；2026-12-05 走地整改（12-06 在新基线落地）：新增 sock_waterbar_s1，78→79；2026-12-09 四插座落地（走廊/玄关新增、晾衣架插座删、起夜灯改普通五孔）后按本夹具实算 79→80，与 takeoff:mep 生成物一致  // 32 = ceil((23 回路 + 2P 进线 + 1 SPD) × 1.2)；2026-12-14 业主裁定后 22→23
  // 32 = ceil((23 回路 + 2P 进线 + 1 SPD) × 1.2)；2026-12-14 业主裁定后 22→23
  assert.equal(takeoff.devices.panelModules, Math.ceil((23 + 2 + 1) * 1.2));
  assert.equal(takeoff.devices.breakers.total, 23); // 2026-12-14 业主裁定照明拆并 / 客房插座拆路后 22→23 // 2026-12-09 业主裁定删入户花园 ordinary_power_garden 回路，23→22
  assert.equal(takeoff.devices.breakers.withRcd, 23); // 2026-12-14：两条无漏保照明回路合并为 lighting_living_dining 并补漏保，mcbOnly 2→0，withRcd 20→23
  assert.equal(takeoff.devices.breakers.mcbOnly, 0); // 2026-12-14：原 C16A 无漏保的两条照明回路合并后带漏保，mcbOnly 2→0
  assert.ok(takeoff.devices.penetrations > 0);
  assert.equal(takeoff.devices.alterationPenetrations, 0); // 2026-12-16 零承重墙开孔：w_balc_south 热/回拆改孔取消，2→0
});

test('给排水分桶只认显式声明，缺声明进 unresolved', () => {
  const waterKeys = takeoff.pipe.water.map((bucket) => bucket.key);
  const drainKeys = takeoff.pipe.drainage.map((bucket) => bucket.key);
  assert.ok(waterKeys.every((key) => /^(hot|cold|mixed)\/(20|25|32)$/.test(key)), `给水桶 ${waterKeys.join(',')}`);
  assert.ok(drainKeys.every((key) => /^de(50|75|110)$/.test(key)), `排水桶 ${drainKeys.join(',')}`);
});

test('deferred：未激活预留点位显形，不算错也不算漏', () => {
  const ids = takeoff.deferred.map((item) => item.id);
  assert.ok(ids.includes('sock_child_ac'));
  assert.ok(!ids.includes('sock_kitchen_oven'), '微蒸烤专用回路已激活，不再 deferred');
  assert.ok(!ids.includes('sock_booster_pump_reserve'), '增压泵插座实体已删除');
  assert.ok(!ids.includes('sock_kitchen_appliance_cabinet'), '电器柜墙插已激活并进入算量');
  // 空调线控器：删除 allowance 后不再产生"信号管 24m"这种估算量，
  // 改为在 unroutedPoints 里显形（归属空调商/水电未声明），见 DEC-2026-10-07-M03。
  const acPanels = takeoff.coverage.unroutedPoints.filter((point) => point.type === 'ac_controller');
  assert.equal(acPanels.length, 6);
});

test('未四舍五入：数量保留原始浮点', () => {
  assert.ok(!Number.isInteger(takeoff.conduit.strongPowerM));
  assert.ok(!Number.isInteger(takeoff.wire.totalWireM));
});

/**
 * DEC-2026-10-23-R01：回路计价基数 pricedCircuitLength = 平面 union + 竖直段。
 * 修复前 unionPlanLength 只吃 {x,z}，竖直边整体归零（强电约 89m、导线低估约 36%）。
 * 断言一律写**绝对值**：竖直分量是精确算术（区间合并），平面分量是精确并集
 * （3m 直线段 = 3.00；2026-11-17 量价算法审计跟进 S1 把 5cm 网格并集改为精确
 * 分段并集，旧 3.05 含一个栅格 cell 的系统多计）；斜边按欧氏真长（hypot），
 * 不按平面 + |Δy| 分拆（同轮审计 S2）。旧写法用「计价 − 平面 union」
 * 差值隔离竖直分量，曾把纯竖直路径多出的一个网格 cell（0.05m）一并抵消，
 * 掩盖了退化路径的平面分量偏差（2026-10-23 评审 P2），禁止再用差值断言。
 */
test('pricedCircuitLength：纯竖直路径计入其高度', () => {
  const path = [{ x: 0, z: 0, y: 0.3 }, { x: 0, z: 0, y: 2.55 }];
  assert.ok(Math.abs(pricedCircuitLength([path]) - 2.25) < 1e-6,
    `纯竖直路径应精确等于 2.25（平面分量 0），实际 ${pricedCircuitLength([path])}`);
});

test('pricedCircuitLength：混合路径 = 平面 union + 竖直下引', () => {
  const path = [{ x: 0, z: 0, y: 2.55 }, { x: 3, z: 0, y: 2.55 }, { x: 3, z: 0, y: 0.3 }];
  // 平面 3m 直线段精确并集 = 3.00；竖直下引 2.25（精确）→ 合计 5.25。
  assert.ok(Math.abs(pricedCircuitLength([path]) - 5.25) < 1e-6,
    `混合路径应为 5.25，实际 ${pricedCircuitLength([path])}`);
});

test('pricedCircuitLength：平面重叠仍去重，同回路共享立管只计一次', () => {
  const path = [{ x: 0, z: 0, y: 2.55 }, { x: 3, z: 0, y: 2.55 }, { x: 3, z: 0, y: 0.3 }];
  assert.equal(pricedCircuitLength([path, path]), pricedCircuitLength([path]));
});

test('pricedCircuitLength：不同位置的下引各计一次', () => {
  const a = [{ x: 0, z: 0, y: 2.55 }, { x: 3, z: 0, y: 2.55 }, { x: 3, z: 0, y: 0.3 }];
  const b = [{ x: 0, z: 0, y: 2.55 }, { x: 5, z: 0, y: 2.55 }, { x: 5, z: 0, y: 0.3 }];
  // 平面 union：两条路径在 z=0 上 [0,3] 与 [0,5] 并集 = 5m（精确）；
  // 竖直：(3,0) 与 (5,0) 两处下引各 2.25 → 合计 9.50。
  assert.ok(Math.abs(pricedCircuitLength([a, b]) - 9.5) < 1e-6,
    `两处下引路径应为 9.50，实际 ${pricedCircuitLength([a, b])}`);
});

test('pricedCircuitLength：斜边按欧氏真长计，不按平面+竖直分拆（量价算法审计 S2）', () => {
  const path = [{ x: 0, z: 0, y: 0 }, { x: 1, z: 0, y: 1 }];
  // 斜边 (0,0,0)→(1,0,1)：平面 1m、竖直 1m，欧氏真长 √2 ≈ 1.4142；
  // 旧口径按平面 + |Δy| 分拆计 2.05（曼哈顿多计），S2 已废止。
  assert.ok(Math.abs(pricedCircuitLength([path]) - Math.SQRT2) < 1e-6,
    `斜边路径应为 √2 ≈ 1.4142，实际 ${pricedCircuitLength([path])}`);
});

test('pricedCircuitLength：点缺 y 标高即抛错，不许 ?? 0 兜底（评审 P2）', () => {
  assert.throws(
    () => pricedCircuitLength([[{ x: 0, z: 0 }, { x: 0, z: 0, y: 2 }]]),
    /缺失标高 y/,
    '缺 y 曾被 ?? 0 静默当成 0 出数（探针得 2.05 而非抛错）',
  );
  assert.throws(
    () => pricedCircuitLength([[{ x: 0, z: 0, y: Number.NaN }, { x: 1, z: 0, y: 2 }]]),
    /缺失标高 y/,
  );
});

test('计价口径含竖直段：strongPowerTotalM 大于纯平面 union（DEC-2026-10-23-R01）', () => {
  const verticalPriced = takeoff.conduit.strongPowerTotalM - takeoff.conduit.strongPowerUnionPerCircuitM;
  // 2026-10-23 实算：计价管长 256.55 → 342.72（竖直 +86.17），导线 829.8 → 1101.21。
  // 同日评审后修订：终端下引进回路计价（原始 0.95m、回路内同 (x,z) 区间合并后
  // 净 +0.75）→ 计价管长 343.47（竖直分量 86.92），导线 1103.57；纯竖直路径的
  // 0.05 网格多计在本配置下被同回路平面段端点 cell 覆盖，生产净影响为 0。
  // 路由增删会动这些数（走 DEC 时同步更新本断言的量级带），但「计价 > 纯平面 union」
  // 与竖直分量量级（数十米）是口径性质，不许回退到 0。
  assert.ok(verticalPriced > 50, `竖直计价分量应在数十米量级，实际 ${verticalPriced}`);
  assert.ok(takeoff.wire.totalWireM > 1000, `导线总量应已含竖直段，实际 ${takeoff.wire.totalWireM}`);
});

test('终端下引进回路计价：include_terminal_drop 开含下引、关不含（评审 P1）', () => {
  // 合成场景：强电路由沿 2.55 标高走到插座正上方（平面 3m），插座安装高度 0.3，
  // 终端下引 = 2.55 − 0.3 = 2.25m。此前下引只进 drawn/layer 诊断长度，
  // circuitPaths 只有路由折线——报价卡从 strongPowerTotalM 取量，这段不在基数内。
  const synthElectrical = [{ id: 'sock_test', type: 'socket', room: 'test_room', x: 3, z: 0, height: 0.3 }];
  const synthCoordination = parseMepCoordination(`
version: '1'
status: synthetic-test
layers:
  strong_power: { label: 强电, color: '#000000', height: 2.55 }
  weak_power: { label: 弱电, color: '#000000', height: 2.55 }
  water_supply: { label: 给水, color: '#000000', height: 0.18 }
  drainage: { label: 排水, color: '#000000', height: 0.1 }
  refrigerant: { label: 冷媒, color: '#000000', height: 2.4 }
  condensate: { label: 冷凝水, color: '#000000', height: 2.4 }
  supply_air: { label: 送风, color: '#000000', height: 2.4 }
  return_air: { label: 回风, color: '#000000', height: 2.4 }
  kitchen_exhaust: { label: 排油烟, color: '#000000', height: 2.4 }
  gas: { label: 燃气, color: '#000000', height: 1.1 }
  flue: { label: 热水器排烟, color: '#000000', height: 1.68 }
routes:
  - id: test-drop-route
    layer: strong_power
    status: inferred
    route_kind: physical
    from: { x: 0, z: 0, y: 2.55 }
    via: [{ x: 3, z: 0, y: 2.55 }]
    to: sock_test
    to_height: 2.55
`);
  const synthSources = endpointSourcesFromFacts({
    electrical: synthElectrical as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['electrical'],
    plumbing: [] as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['plumbing'],
    ceiling: [] as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'],
    hvac: { plans: [] } as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'],
  });
  const synthResolution = resolveMepRoutes(synthCoordination, synthSources);
  const synthCircuits = [{
    id: 'TEST-C1', purpose: 'ordinary_power', wire_size: '2.5mm²(φ20)',
    breaker: 'C20', member_point_ids: ['sock_test'],
  }] as TakeoffCircuit[];
  const runSynth = (includeDrop: boolean) => computeMepTakeoff({
    electrical: synthElectrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [] as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: synthCircuits,
    controls: [],
    routes: synthCoordination.routes,
    resolution: synthResolution,
    rules: { ...cloneRules(), include_terminal_drop: includeDrop },
  });
  const off = runSynth(false);
  const on = runSynth(true);
  // 关：只有平面 union——3m 直线段精确并集 = 3.00，下引不在计价内。
  assert.ok(Math.abs(off.conduit.strongPowerTotalM - 3) < 1e-6,
    `关下引时计价应为 3.00，实际 ${off.conduit.strongPowerTotalM}`);
  // 开：+ 下引 2.25（精确算术）= 5.25；导线增量 = 下引 × 3 芯 × 1.05 损耗。
  assert.ok(Math.abs(on.conduit.strongPowerTotalM - 5.25) < 1e-6,
    `开下引时计价应为 5.25，实际 ${on.conduit.strongPowerTotalM}`);
  assert.ok(Math.abs((on.wire.totalWireM - off.wire.totalWireM) - 2.25 * 3 * 1.05) < 1e-6,
    `导线增量应为 7.0875，实际 ${on.wire.totalWireM - off.wire.totalWireM}`);
});

test('线控器信号管从回路电源点接出：计 controlConduitM，不进强电层长/回路导线', () => {
  // 最小夹具：回路电源点 (0,0,2.5) → 线控面板 (1,0,0.5)，折线标高 2.5。
  // 平面 1m + 终端下引 2m = 3m；面板高度取 0.5 是为了得到精确算术值。
  const synthElectrical = [
    { id: 'heater_power', type: 'socket', room: 'master_bath', absolute: true, x: 0, z: 0, height: 2.5 },
    { id: 'heater_panel', type: 'ac_controller', room: 'master_bath', absolute: true, x: 1, z: 0, height: 0.5 },
  ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'];
  const route = {
    id: 'heater-signal', layer: 'strong_power', from: 'heater_power', to: 'heater_panel',
    route_kind: 'physical', from_height: 2.5, to_height: 2.5,
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const synthResolution = {
    total: 1,
    resolved: 1,
    unresolved: 0,
    diagnostics: [],
    routes: [{
      route,
      from: { x: 0, z: 0, y: 2.5 },
      to: { x: 1, z: 0, y: 2.5 },
      points: [{ x: 0, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }],
      viaPoints: [],
      unresolved: [],
      diagnostics: [],
      metadata: { physicalRoute: true, routeKind: 'physical' },
    }],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const synthCircuits = [{
    id: 'TEST-C1', purpose: 'dedicated_load', wire_size: '2.5mm²(φ20)',
    breaker: 'C20', member_point_ids: ['heater_power'],
  }] as TakeoffCircuit[];
  const result = computeMepTakeoff({
    electrical: synthElectrical,
    plumbing: [],
    circuits: synthCircuits,
    controls: [],
    routes: [route],
    resolution: synthResolution,
    rules: { ...cloneRules(), covered_layers: ['strong_power'] },
  });
  assert.equal(result.controlConduitM, 3);
  assert.equal(result.conduit.strongPowerM, 0);
  assert.equal(result.conduit.strongPowerTotalM, 0);
  assert.equal(result.wire.totalWireM, 0);
  assert.deepEqual(result.wire.bySize, []);
  assert.equal(result.byCircuit.find((item) => item.circuitId === 'TEST-C1')?.conduitM, 0);
  assert.equal(result.byCircuit.find((item) => item.circuitId === 'TEST-C1')?.wireM, 0);
  assert.deepEqual(result.coverage.routedPointIds, ['heater_panel', 'heater_power']);
  assert.deepEqual(result.deferred, [{
    id: 'ac_controller_signal',
    reason: '线控器信号管（空调/浴霸） 3.0m：归属设备商还是水电未声明，材料不进水电量',
  }]);
});

test('双控行程取开关间最小子树，不取点位类型分摊（2026-11-16 量价算法审计）', () => {
  // 手工图：swA—3m—lightX—4m—swB，另有 swA—swB 直连 10m（更长，不取）、
  // swB—5m—nightY（死胡同，不取）。旧口径按点位 type 对半分会算出 (3+10)/2 + (4+10+5)/2 = 16m。
  const edges: TravelerGraphEdge[] = [
    { routeId: 'r1', a: 'swA', b: 'lightX', length: 3 },
    { routeId: 'r2', a: 'lightX', b: 'swB', length: 4 },
    { routeId: 'r3', a: 'swA', b: 'swB', length: 10 },
    { routeId: 'r4', a: 'swB', b: 'nightY', length: 5 },
  ];
  assert.equal(travelerSubtreeLength(edges, ['swA', 'swB']), 7);
  // 三控：精确最小子树取两条短边，不取 10m 的第三边。
  const threeWay: TravelerGraphEdge[] = [
    { routeId: 't1', a: 'swA', b: 'swB', length: 2 },
    { routeId: 't2', a: 'swB', b: 'swC', length: 3 },
    { routeId: 't3', a: 'swA', b: 'swC', length: 10 },
  ];
  assert.equal(travelerSubtreeLength(threeWay, ['swA', 'swB', 'swC']), 5);
  // 星形三控：三开关两两直连各 2m、各自到接线盒 O 均为 1.1m——度量闭包 MST
  // 取两条直连边得 4m，精确最小子树经 O 只需 3.3m（Codex blocking③，PR #255
  // 复审；初版 Kruskal 近似在此多算 0.7m × 附加芯数 × 损耗系数）。
  const star: TravelerGraphEdge[] = [
    { routeId: 's-ab', a: 'swA', b: 'swB', length: 2 },
    { routeId: 's-bc', a: 'swB', b: 'swC', length: 2 },
    { routeId: 's-ac', a: 'swA', b: 'swC', length: 2 },
    { routeId: 's-ao', a: 'swA', b: 'O', length: 1.1 },
    { routeId: 's-bo', a: 'swB', b: 'O', length: 1.1 },
    { routeId: 's-co', a: 'swC', b: 'O', length: 1.1 },
  ];
  assert.ok(Math.abs(travelerSubtreeLength(star, ['swA', 'swB', 'swC']) - 3.3) < 1e-9);
  // 单控不成组、无路不通，各计 0；折线未下引的 stub 是独立边（第 9/10 轮模型）：
  // 开关只经 stub 边接入图，非成员端点的 stub 边是叶边、永不入选。
  assert.equal(travelerSubtreeLength(edges, ['swA']), 0);
  assert.equal(travelerSubtreeLength(edges, ['swA', 'swZ']), 0);
  const stubbed: TravelerGraphEdge[] = [
    { routeId: 's1', a: 'swA', b: 'topA', length: 1.5 },
    { routeId: 's1', a: 'topA', b: 'lightX', length: 3 },
    { routeId: 's2', a: 'lightX', b: 'topB', length: 4 },
    { routeId: 's2', a: 'topB', b: 'swB', length: 2 },
  ];
  assert.equal(travelerSubtreeLength(stubbed, ['swA', 'swB']), 10.5);
  // 同 x/z 不同标高是不同的物理点：swA—(0,0,y=2.5) 与 (0,0,y=0.5)—swB
  // 之间未画连接，行程应为 0；旧 travelerNodeKey 只取 x/z，两端合并成一个
  // 节点、凭空算出 2m（Codex blocking，PR #255 复审第 4 轮）。
  const heights: TravelerGraphEdge[] = [
    { routeId: 'h1', a: 'swA', b: travelerNodeKey({ x: 0, z: 0 }, 2.5), length: 1 },
    { routeId: 'h2', a: travelerNodeKey({ x: 0, z: 0 }, 0.5), b: 'swB', length: 1 },
  ];
  assert.equal(travelerSubtreeLength(heights, ['swA', 'swB']), 0);
  // 对照：同 x/z 同标高的两端是同一个点，行程照常连通。
  const sameHeight: TravelerGraphEdge[] = [
    { routeId: 'h3', a: 'swA', b: travelerNodeKey({ x: 0, z: 0 }, 2.5), length: 1 },
    { routeId: 'h4', a: travelerNodeKey({ x: 0, z: 0 }, 2.5), b: 'swB', length: 1 },
  ];
  assert.equal(travelerSubtreeLength(sameHeight, ['swA', 'swB']), 2);
});

test('双控行程建图须认中途接入点：路由端点落在别条折线中途即连通（Codex blocking，PR #255 复审第 6 轮）', () => {
  // 最小输入（同回路、同标高 y=2.5，开关 stub 均为 0）：
  //   r1: swA(2,0) → J(0,0)，折线经中途点 (1,0)，长 2m；
  //   r2: swB(1,1) → 接入点 (1,0)，长 1m。
  // 已画网络 swA—swB 应为 2m（(2,0)→(1,0) 1m + (1,0)→(1,1) 1m）；
  // 旧建图把整条折线压成一条 from→to 边，(1,0) 节点悬空、行程计 0，
  // 两开关又都有 physical route，coverage 也不报，静默漏计。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const r1 = { id: 'r1', layer: 'strong_power', from: 'swA', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const r2 = { id: 'r2', layer: 'strong_power', from: 'swB', to: { x: 1, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: r1,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 0, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }],
        viaPoints: [{ x: 1, y: 2.5, z: 0 }],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: r2,
        from: { x: 1, z: 1, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 1, y: 2.5, z: 1 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 2.5 },
      { id: 'swB', room: 'living', type: 'switch', height: 2.5 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [r1, r2],
    resolution,
    rules: miniRules,
  });
  // 行程 2m × 1 附加芯 × 1.05 损耗 = 2.1m。生产值见下个测试（第 7 轮后为
  // 20.69445m：儿童房两开关经 Q1 接入，不再双计灯头→Q1 的 0.514m）。
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 2.1) < 1e-9);
});

test('双控行程图须切分线段内部接入点：删去冗余 via 点不得改变行程（Codex blocking，PR #255 复审第 7 轮）', () => {
  // 与上个测试同一几何，但 r1 删去共线中间点 (1,0)，只留 (2,0)→(0,0) 一段：
  // 接入点 (1,0) 落在线段内部。旧逐段建边只认折线顶点，(1,0) 悬空、行程计 0；
  // 修复后该段在 (1,0) 处切分，行程仍为 2m。附加导线数量不能依赖冗余 via
  // 点是否存在。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const r1 = { id: 'r1', layer: 'strong_power', from: 'swA', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const r2 = { id: 'r2', layer: 'strong_power', from: 'swB', to: { x: 1, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: r1,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 0, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: r2,
        from: { x: 1, z: 1, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 1, y: 2.5, z: 1 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 2.5 },
      { id: 'swB', room: 'living', type: 'switch', height: 2.5 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [r1, r2],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 2.1) < 1e-9);
  // 对照：异标高接入不成节点——r2 整条折线改到 y=0.5（与 r1 的 y=2.5 不同），
  // (1,0) 不再落在 r1 线段上（标高不一致），行程仍为 0。同回路、同标高才
  // 切分，跨高度串线不是接入。
  const lowResolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: r1,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 0, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: r2,
        from: { x: 1, z: 1, y: 0.5 },
        to: { x: 1, z: 0, y: 0.5 },
        points: [{ x: 1, y: 0.5, z: 1 }, { x: 1, y: 0.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const otherHeight = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 2.5 },
      { id: 'swB', room: 'living', type: 'switch', height: 0.5 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [r1, r2],
    resolution: lowResolution,
    rules: miniRules,
  });
  assert.equal(otherHeight.wire.dualControlExtraM, 0);
});

test('双控行程节点身份须统一：ID 端点与坐标切分点同位置即同一节点（Codex blocking，PR #255 复审第 8 轮）', () => {
  // 与第 7 轮夹具同一几何，但 r2 终点改写为灯位 ID L，L 解析到与 (1,0)
  // 完全相同的位置。旧建图下 L 成节点 'L'、切分点成 'coord:1000,0,2500'，
  // 同一物理接点两个节点、行程归零；修复后坐标点先查端点登记表，落在本回
  // 路某点位 ID 的已解位置上时改用 ID，行程仍为 2m。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const r1 = { id: 'r1', layer: 'strong_power', from: 'swA', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const r2 = { id: 'r2', layer: 'strong_power', from: 'swB', to: 'lightJ', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: r1,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 0, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: r2,
        from: { x: 1, z: 1, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 1, y: 2.5, z: 1 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 2.5 },
      { id: 'swB', room: 'living', type: 'switch', height: 2.5 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
      { id: 'lightJ', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1', 'lightJ'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [r1, r2],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 2.1) < 1e-9);
  // 生产值 20.69445m 不变：live 切分点均不与 ID 端点位置重合，统一身份无新增连接。
});

test('双控行程竖直段不可绕过：坐标端点落在开关顶部时仍须走下引（Codex blocking，PR #255 复审第 9 轮）', () => {
  // 最小输入（同回路、同标高 y=2.5）：两开关安装高 1.5m、水平路由高 2.5m、相距 2m；
  //   rA: swA(0,0) → M(1,0)，rB: swB(2,0) → M(1,0)，rX: swB → A 顶部坐标 (0,0)。
  // 正确行程 = A stub 1m + A→M 1m + M→B 1m + B stub 1m = 4m → 4.2m；
  // 旧建图把 rX 的坐标端点统一成 'swA'、其边不带 stub，最短路经 rX 离开 'swA'
  // 绕过 A 的 1m 竖直段，只算 3m → 3.15m。竖直段必须成为独立图边、开关节点
  // 只经该边接入图，坐标接入不得绕过它。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: { x: 1, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: { x: 1, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rX = { id: 'rX', layer: 'strong_power', from: 'swB', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 3,
    resolved: 3,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: rA,
        from: { x: 0, z: 0, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 0, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rB,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rX,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 0, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 1.5 },
      { id: 'swB', room: 'living', type: 'switch', height: 1.5 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [rA, rB, rX],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 4.2) < 1e-9,
    `坐标接入绕过竖直段时行程应为 4m × 1.05 = 4.2m，实际 ${mini.wire.dualControlExtraM}`);
});

test('双控行程竖直段不可随自环消失：重复折线首点不得改变行程（Codex blocking，PR #255 复审第 10 轮）', () => {
  // 最小输入（同回路、同标高 y=2.5）：两开关安装高 1.2m，各经 1m 水平线在 2.5m
  // 高处连灯位；正确行程 = (1.3 + 1) × 2 = 4.6m → 4.83m。仅重复两条折线的首点
  // （物理路线不变）：旧建图把 stub 折进首边权重，首边成同节点自环、Dijkstra
  // 不取它，所挂下引随之消失，结果降为 2m → 2.1m。下引必须成为不可绕过的
  // 物理边，重复端点不得改变数量。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: 'light1', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: 'light1', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const run = (repeatFirstPoint: boolean) => {
    const pointsA = repeatFirstPoint
      ? [{ x: 0, y: 2.5, z: 0 }, { x: 0, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }]
      : [{ x: 0, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }];
    const pointsB = repeatFirstPoint
      ? [{ x: 2, y: 2.5, z: 0 }, { x: 2, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }]
      : [{ x: 2, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }];
    const resolution = {
      total: 2,
      resolved: 2,
      unresolved: 0,
      diagnostics: [],
      routes: [
        {
          route: rA,
          from: { x: 0, z: 0, y: 2.5 },
          to: { x: 1, z: 0, y: 2.5 },
          points: pointsA,
          viaPoints: [],
          unresolved: [],
          diagnostics: [],
          metadata: { physicalRoute: true, routeKind: 'physical' },
        },
        {
          route: rB,
          from: { x: 2, z: 0, y: 2.5 },
          to: { x: 1, z: 0, y: 2.5 },
          points: pointsB,
          viaPoints: [],
          unresolved: [],
          diagnostics: [],
          metadata: { physicalRoute: true, routeKind: 'physical' },
        },
      ],
    } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
    return computeMepTakeoff({
      electrical: [
        { id: 'swA', room: 'living', type: 'switch', height: 1.2 },
        { id: 'swB', room: 'living', type: 'switch', height: 1.2 },
        { id: 'light1', room: 'living', type: 'light', height: 2.5 },
      ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
      plumbing: [],
      circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
      controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
      routes: [rA, rB],
      resolution,
      rules: miniRules,
    });
  };
  assert.ok(Math.abs(run(false).wire.dualControlExtraM - 4.83) < 1e-9,
    `无重复时行程应为 4.6m × 1.05 = 4.83m，实际 ${run(false).wire.dualControlExtraM}`);
  assert.ok(Math.abs(run(true).wire.dualControlExtraM - 4.83) < 1e-9,
    `仅重复首点时行程仍应为 4.83m，实际 ${run(true).wire.dualControlExtraM}`);
});

test('双控行程 stub 须参与接入点切分：支路接在竖直 stub 中途即连通（Codex blocking，PR #255 复审第 11 轮）', () => {
  // 最小输入（同回路）：两开关安装高 1m；
  //   rA: swA(0,0) → light1，折线 (0,0,2.5) → (2,0,2.5)；
  //   rB: swB(2,0) → 接入点 (0,0,1.5)，折线 (2,0,1.5) → (0,0,1.5)。
  // 正确行程 = A stub 下半 0.5m + 接入段 2m + B stub 0.5m = 3m → 3.15m；
  // 旧建图 stub 边不参与切分，(0,0,1.5) 节点悬空、两开关不连通，行程静默计 0，
  // 且 unroutedPoints、unresolved 均为空（什么都不报）。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: 'light1', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: rA,
        from: { x: 0, z: 0, y: 2.5 },
        to: { x: 2, z: 0, y: 2.5 },
        points: [{ x: 0, y: 2.5, z: 0 }, { x: 2, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rB,
        from: { x: 2, z: 0, y: 1.5 },
        to: { x: 0, z: 0, y: 1.5 },
        points: [{ x: 2, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 1.0 },
      { id: 'swB', room: 'living', type: 'switch', height: 1.0 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [rA, rB],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 3.15) < 1e-9,
    `支路接在 stub 中途时行程应为 3m × 1.05 = 3.15m，实际 ${mini.wire.dualControlExtraM}`);
  assert.equal(mini.coverage.unroutedPoints.length, 0, '三点位都有 physical route，覆盖度不得报漏');
});

test('双控行程 stub 底端接入须连通：支路接在开关安装点即连通（Codex blocking，PR #255 复审第 12 轮）', () => {
  // 最小输入（同回路）：两开关安装高 1m，相距 2m；
  //   rA: swA(0,0) → light1，折线 (0,0,2.5) → (2,0,2.5)；
  //   rB: swB(2,0) → 接入点 (0,0,1)，折线 (2,0,1) → (0,0,1)。
  // 正确行程 = 接入段 2m → 2.1m；
  // 旧建图 travelerInteriorT 排除端点（t=0 不切分），stub 底端记点位 ID、折线用
  // 坐标 key，两身份在安装点处不连通，行程静默计 0，且 unroutedPoints、
  // unresolved 均为空（什么都不报）。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: 'light1', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: { x: 0, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: rA,
        from: { x: 0, z: 0, y: 2.5 },
        to: { x: 2, z: 0, y: 2.5 },
        points: [{ x: 0, y: 2.5, z: 0 }, { x: 2, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rB,
        from: { x: 2, z: 0, y: 1 },
        to: { x: 0, z: 0, y: 1 },
        points: [{ x: 2, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 1.0 },
      { id: 'swB', room: 'living', type: 'switch', height: 1.0 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [rA, rB],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 2.1) < 1e-9,
    `支路接在安装点时行程应为 2m × 1.05 = 2.1m，实际 ${mini.wire.dualControlExtraM}`);
  assert.equal(mini.coverage.unroutedPoints.length, 0, '三点位都有 physical route，覆盖度不得报漏');
});

test('双控行程安装点端须登记为切分点：支路过另一开关安装点即连通（Codex blocking，PR #255 复审第 13 轮）', () => {
  // 最小输入（同回路）：两开关安装高 1m；
  //   rA: swA(0,0) → light1，折线 (0,0,2.5) → (2,0,2.5)；
  //   rB: swB(-1,0) → 坐标端 (1,0)，折线 (-1,0,1) → (1,0,1)，中途经过 swA 安装点 (0,0,1)。
  // 正确行程 = swB→swA 安装点 1m → 1.05m；
  // 旧建图切分点只登记各路由自己的折线点，swA 安装点端（点位 ID 接入）不在
  // junctions 里，支路不在此切分、两开关不连通，行程静默计 0，且 unroutedPoints、
  // unresolved 均为空（什么都不报）。第 12 轮只修了接在自己 stub 端点上的情形，
  // 穿过别人安装点的支路不在其列。
  const miniRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: 'light1', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: { x: 1, z: 0 }, route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: rA,
        from: { x: 0, z: 0, y: 2.5 },
        to: { x: 2, z: 0, y: 2.5 },
        points: [{ x: 0, y: 2.5, z: 0 }, { x: 2, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rB,
        from: { x: -1, z: 0, y: 1 },
        to: { x: 1, z: 0, y: 1 },
        points: [{ x: -1, y: 1, z: 0 }, { x: 1, y: 1, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const mini = computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 1.0 },
      { id: 'swB', room: 'living', type: 'switch', height: 1.0 },
      { id: 'light1', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light1'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light1'] }],
    routes: [rA, rB],
    resolution,
    rules: miniRules,
  });
  assert.ok(Math.abs(mini.wire.dualControlExtraM - 1.05) < 1e-9,
    `支路过 swA 安装点时行程应为 1m × 1.05 = 1.05m，实际 ${mini.wire.dualControlExtraM}`);
  assert.equal(mini.coverage.unroutedPoints.length, 0, '三点位都有 physical route，覆盖度不得报漏');
});

test('双控行程 stub 边长须受下引补计开关控制：关掉后不得多算（Codex blocking，PR #255 复审第 13 轮）', () => {
  // 最小输入（同回路）：两开关安装高 1m；
  //   rA: swA(0,0) → light，折线 (0,0,2.5) → (1,0,2.5)；
  //   rB: swB(2,0) → light，折线 (2,0,2.5) → (1,0,2.5)。
  // 两 stub 各 1.5m，顶部路线共 2m。
  // 开关开启时行程 = (1.5 + 1 + 1 + 1.5)m × 1.05 = 5.25m；
  // 关掉 include_terminal_drop 后 stub 不得再计长，行程 = 2m × 1.05 = 2.1m。
  // 旧建图 terminalStubEdge 无条件带长度，基础导线却按开关决定是否补计下引，
  // 关掉后附加线仍为 5.25m，静默多算 3.15m 并进入报价；生产该开关为 true，
  // 故 live 不受影响（生产值 20.69445m 不变，见同文件生产值测试）。
  const baseRules: MepTakeoffRules = {
    sources: {
      electrical_points: 'config/electrical.yaml',
      plumbing_points: 'config/plumbing.yaml',
      circuits: 'config/electrical-topology.yaml',
      routes: 'config/mep-hvac-coordination.yaml',
      hvac: 'config/hvac.yaml',
    },
    covered_layers: ['strong_power'],
    excluded_layers: [],
    units: {
      cores_by_purpose: {},
      dual_control_extra_cores: 1,
      loss: { wire: 1.05, pipe: 1.08 },
      fitting_per_meter: { ppr: 0.35, pvc: 0.27 },
    },
    trunk_wire_size: null,
    include_terminal_drop: true,
    panel: { main_switch_poles: 1, spd_modules: 1, spare_ratio: 0, round_up: false },
  };
  const rA = { id: 'rA', layer: 'strong_power', from: 'swA', to: 'light', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const rB = { id: 'rB', layer: 'strong_power', from: 'swB', to: 'light', route_kind: 'physical' } as unknown as Parameters<typeof computeMepTakeoff>[0]['routes'][number];
  const resolution = {
    total: 2,
    resolved: 2,
    unresolved: 0,
    diagnostics: [],
    routes: [
      {
        route: rA,
        from: { x: 0, z: 0, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 0, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
      {
        route: rB,
        from: { x: 2, z: 0, y: 2.5 },
        to: { x: 1, z: 0, y: 2.5 },
        points: [{ x: 2, y: 2.5, z: 0 }, { x: 1, y: 2.5, z: 0 }],
        viaPoints: [],
        unresolved: [],
        diagnostics: [],
        metadata: { physicalRoute: true, routeKind: 'physical' },
      },
    ],
  } as unknown as Parameters<typeof computeMepTakeoff>[0]['resolution'];
  const run = (includeTerminalDrop: boolean) => computeMepTakeoff({
    electrical: [
      { id: 'swA', room: 'living', type: 'switch', height: 1.0 },
      { id: 'swB', room: 'living', type: 'switch', height: 1.0 },
      { id: 'light', room: 'living', type: 'light', height: 2.5 },
    ] as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [],
    circuits: [{ id: 'c1', wire_size: '1.5mm²(φ16)', breaker: '漏保', member_point_ids: ['swA', 'swB', 'light'] }],
    controls: [{ id: 'ctl1', switch_point_ids: ['swA', 'swB'], target_point_ids: ['light'] }],
    routes: [rA, rB],
    resolution,
    rules: { ...baseRules, include_terminal_drop: includeTerminalDrop },
  });
  const off = run(false);
  assert.ok(Math.abs(off.wire.dualControlExtraM - 2.1) < 1e-9,
    `关掉下引补计后行程应为 2m × 1.05 = 2.1m，实际 ${off.wire.dualControlExtraM}`);
  assert.equal(off.coverage.unroutedPoints.length, 0, '三点位都有 physical route，覆盖度不得报漏');
  const on = run(true);
  assert.ok(Math.abs(on.wire.dualControlExtraM - 5.25) < 1e-9,
    `开启下引补计时行程应为 5m × 1.05 = 5.25m，实际 ${on.wire.dualControlExtraM}`);
});

test('双控附加控制线按控制声明算行程：生产值 76.81107m（2026-12-26走廊1.1m修正后机器实算；2026-12-25分层吊顶变体走线抬高后77.01582m；2026-12-20 主卧南双联北移180后74.81082）', () => {
  // 2026-12-03 业主「再往左挪一点」：双联整组再向门洞方向移 30mm；柜侧 188mm、门侧 70mm。
  // 供电路由在 2.53m 绕开送风/回风/冷凝水管后下引，Steiner 子树生产值 20.505555→20.537055m。
  // 2026-12-05 走地整改（12-06 在新基线落地）：已画强电路由图随整改变化（主卧床头/门口灯
  // 联络管改走垫层，客厅/餐厅开关段与主卧飘窗开关联络补线），20.537055→25.294815m；2026-12-09 客房床北移 1.05m 与东墙床头 4 点位重排，床头开关半支 to_height 1.3→0.75 且终点北移，实算 25.294815→26.156865m。
  // 2026-12-09 业主裁定三块面板横排并到走廊口：switch_living_entrance 沿位 0.33→0.98、
  // ac_panel_living 0.45→1.22、switch_living_corridor 1.10 不动；双控联络线
  // strong-light-living-switch-corridor 起点随入户侧开关北移，两开关间距由 0.77m 收至 0.12m，
  // 最小 Steiner 子树实算 26.156865→25.474365m（取本夹具 takeoff 现算值重钉）。
  // 算量口径是已画强电路由图上的最小 Steiner 子树，不是各路由长度直接求和；
  // 本断言钉当前生产快照，图算法与连通性缺口由相邻用例覆盖。
  // 2026-12-12 业主裁定三斗柜当南床头柜、南床头双联南移：switch_master_bed_l 沿位 3.368→3.493
  // （z 8.598→8.723），strong-floor-light-master-bed-link 的联络管 z 行走点由写死改 to:'to' 跟随，
  // 最小 Steiner 子树实算 29.064315→29.195565m（+0.13125m）；机器实算值见 npm run takeoff:mep。
  // （首落盘 616699ca 柜轴 8.62 时沿位 3.433、实算 29.132565m；同日验收把柜子南移 0.06m 后重算。）
  // 2026-12-12 业主裁定梳妆台坐东朝西、床北移 0.35m：北床头双联 z 6.202/6.288→5.852/5.938、
  // 南床头双联随柜轴 8.68→8.33（z 8.637/8.723→8.287/8.373），联络线 z 行走点 to=to 跟随，
  // 最小 Steiner 子树实算 29.195565→28.828065m（−0.3675m）；机器实算值见 npm run takeoff:mep -- --json。
  // 2026-12-13 合并后取本夹具现算值重钉为 28.62384m；2026-12-14 业主裁定客厅两块面板各拆两键、
  // 互为双控：同一对开关由一组双控变两组双控（同管多放一根控制线），行程翻倍，
  // 最小 Steiner 子树实算 28.62384→31.37484m（+2.751m），是真实材料增量而非重复计价。
  // 2026-12-14 点位与开关：switch_study / ac_panel_study 整组挪到 d_bese 门边、switch_child_bed
  // 挪到儿童房东墙床边，两条双控联络行程随之缩短，实算 31.37484→30.295335m（−1.079505m）。
  // 2026-12-14 合并客厅半去客厅化/玄关改造：客厅两块面板改双键、筒灯键多一盏 light_living_east_down_4，
  // 双控联络线随点位重算 30.295335→30.610335m（+0.315m）。
  // 2026-12-15 业主裁定删除该灯（2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：筒灯键受控 7→6，
  // 但双控联络线只连开关、不随受控灯数变化，30.610335m 不变。
  // 2026-12-16 业主裁定：客餐厅两个出入口都要能操作全部灯；餐灯由单控改双控（control_dining switch_2way，
  // switch_point_ids [switch_dining_entry, switch_dining]），客厅双键双控两端改到门边/走廊口两处，
  // 行程随之增大，机器实算 30.610335→58.80966m。
  assert.ok(Math.abs(takeoff.wire.dualControlExtraM - 76.81107) < 1e-6,
    `双控附加应为 76.81107m，实际 ${takeoff.wire.dualControlExtraM}`);
});

test('byCircuit 诊断导线量之和等于总量减双控附加（分桶芯数取本回路声明）', () => {
  const sum = takeoff.byCircuit.reduce((total, item) => total + item.wireM, 0);
  assert.ok(Math.abs(sum - (takeoff.wire.totalWireM - takeoff.wire.dualControlExtraM)) < 1e-6,
    `byCircuit 之和 ${sum} 应等于 totalWireM − dualControlExtraM ${takeoff.wire.totalWireM - takeoff.wire.dualControlExtraM}`);
});

/**
 * 2026-10-14 阶段 4：算量规则/坐标缺失一律 fail-closed，不按兜底值继续算。
 *
 * 这一组钉的是失败方式：过去这些值缺失时会各自兜底（损耗 1.0、双控附加 0 芯、
 * 折线点标高 0、终点标高 0、无 breaker 不算漏保、管件系数硬编码在报价层），
 * 每一种都仍会产出一份"结构完整"的量表——`unresolved` 里也确实有记录，
 * 但忽略 `feasibleForQuote` 的下游拿到的是错数，不是"待定"。
 */
const cloneRules = (): MepTakeoffRules => JSON.parse(JSON.stringify(rules)) as MepTakeoffRules;

/** 与文件顶部同一套 as 断言：本文件的 electrical/plumbing 是 Record 视图，只喂测试。 */
const elec = electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'];
const plumb = plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'];

test('算量规则缺失即抛错：损耗 / 双控附加芯 / 管件系数都不兜底', () => {
  const base = {
    electrical: elec, plumbing: plumb,
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: coordination.routes,
    resolution,
  };
  const withoutLoss = cloneRules();
  delete (withoutLoss.units as { loss?: unknown }).loss;
  assert.throws(() => computeMepTakeoff({ ...base, rules: withoutLoss }), /units\.loss\.wire/);

  const zeroLoss = cloneRules();
  zeroLoss.units.loss = { wire: 0, pipe: 1.08 };
  assert.throws(() => computeMepTakeoff({ ...base, rules: zeroLoss }), /units\.loss\.wire/,
    '零损耗等于"施工不用余料"，物理上不成立');

  const withoutFittings = cloneRules();
  delete (withoutFittings.units as { fitting_per_meter?: unknown }).fitting_per_meter;
  assert.throws(() => computeMepTakeoff({ ...base, rules: withoutFittings }), /units\.fitting_per_meter\.ppr/,
    '管件系数过去硬编码在 server/mep-quotes.ts（0.35 / 0.27），依据只在报价卡 scope_note 散文里');

  const withoutDual = cloneRules();
  delete (withoutDual.units as { dual_control_extra_cores?: unknown }).dual_control_extra_cores;
  assert.throws(() => computeMepTakeoff({ ...base, rules: withoutDual }), /units\.dual_control_extra_cores/);
});

test('管件数量由声明的 fitting_per_meter 派生，并随 takeoff 输出（报价层只读量）', () => {
  const water = takeoff.pipe.water.reduce((sum, bucket) => sum + bucket.meters, 0);
  const drainage = takeoff.pipe.drainage.reduce((sum, bucket) => sum + bucket.meters, 0);
  assert.ok(Math.abs(takeoff.pipe.fittings.ppr - water * rules.units.fitting_per_meter.ppr) < 1e-9);
  assert.ok(Math.abs(takeoff.pipe.fittings.pvc - drainage * rules.units.fitting_per_meter.pvc) < 1e-9);
  assert.ok(takeoff.pipe.fittings.ppr > 0 && takeoff.pipe.fittings.pvc > 0, '管件数必须是正数（0 = 静默漏计）');
});

test('同线径分桶混装不同芯数时 byCircuit 取本回路芯数（2026-11-16 量价算法审计）', () => {
  // 两回路同为 2.5mm²，但 purpose 芯数不同（lighting 2 芯 / ordinary_power 4 芯）。
  // 旧口径取分桶首条回路的 cores：B 回路的诊断 wireM 会按 2 芯算（11.025m），
  // 正确应为 4 芯（22.05m）。总量（totalWireM）一直按各回路芯数累加，是对的，只验 byCircuit。
  const synthRules = cloneRules();
  synthRules.units.cores_by_purpose = { lighting: 2, ordinary_power: 4 };
  const synthElectrical = [
    { id: 'sock_a', type: 'socket', room: 'test_room', x: 3, z: 0, height: 0.3 },
    { id: 'sock_b', type: 'socket', room: 'test_room', x: 3, z: 1, height: 0.3 },
  ];
  const synthCoordination = parseMepCoordination(`
version: '1'
status: synthetic-test
layers:
  strong_power: { label: 强电, color: '#000000', height: 2.55 }
  weak_power: { label: 弱电, color: '#000000', height: 2.55 }
  water_supply: { label: 给水, color: '#000000', height: 0.18 }
  drainage: { label: 排水, color: '#000000', height: 0.1 }
  refrigerant: { label: 冷媒, color: '#000000', height: 2.4 }
  condensate: { label: 冷凝水, color: '#000000', height: 2.4 }
  supply_air: { label: 送风, color: '#000000', height: 2.4 }
  return_air: { label: 回风, color: '#000000', height: 2.4 }
  kitchen_exhaust: { label: 排油烟, color: '#000000', height: 2.4 }
  gas: { label: 燃气, color: '#000000', height: 1.1 }
  flue: { label: 热水器排烟, color: '#000000', height: 1.68 }
routes:
  - id: test-mixed-a
    layer: strong_power
    status: inferred
    route_kind: physical
    from: { x: 0, z: 0, y: 2.55 }
    via: [{ x: 3, z: 0, y: 2.55 }]
    to: sock_a
    to_height: 2.55
  - id: test-mixed-b
    layer: strong_power
    status: inferred
    route_kind: physical
    from: { x: 0, z: 1, y: 2.55 }
    via: [{ x: 3, z: 1, y: 2.55 }]
    to: sock_b
    to_height: 2.55
`);
  const synthSources = endpointSourcesFromFacts({
    electrical: synthElectrical as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['electrical'],
    plumbing: [] as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['plumbing'],
    ceiling: [] as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'],
    hvac: { plans: [] } as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'],
  });
  const synthResolution = resolveMepRoutes(synthCoordination, synthSources);
  const synthCircuits = [
    { id: 'TEST-M1', purpose: 'lighting', wire_size: '2.5mm²(φ20)', breaker: 'C16', member_point_ids: ['sock_a'] },
    { id: 'TEST-M2', purpose: 'ordinary_power', wire_size: '2.5mm²(φ20)', breaker: 'C20', member_point_ids: ['sock_b'] },
  ] as TakeoffCircuit[];
  const synth = computeMepTakeoff({
    electrical: synthElectrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: [] as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: synthCircuits,
    controls: [],
    routes: synthCoordination.routes,
    resolution: synthResolution,
    rules: synthRules,
  });
  const byId = new Map(synth.byCircuit.map((item) => [item.circuitId, item]));
  // 每回路计价 5.25m（3m 平面 union 3.00 精确 + 下引 2.25）；A: 5.25×2×1.05=11.025，B: 5.25×4×1.05=22.05。
  assert.ok(Math.abs((byId.get('TEST-M1')?.wireM ?? -1) - 11.025) < 1e-6,
    `A 回路诊断 wireM 应为 11.025，实际 ${byId.get('TEST-M1')?.wireM}`);
  assert.ok(Math.abs((byId.get('TEST-M2')?.wireM ?? -1) - 22.05) < 1e-6,
    `B 回路诊断 wireM 应为 22.05（4 芯），实际 ${byId.get('TEST-M2')?.wireM}`);
  assert.equal(byId.get('TEST-M2')?.cores, 4);
});

test('回路缺 breaker 声明即抛错：漏保数量不能靠"没声明=没有"少算', () => {
  const stripped = topology.circuits.map((circuit, index) => (
    index === 0 ? { ...circuit, breaker: undefined } : circuit
  )) as TakeoffCircuit[];
  assert.throws(() => computeMepTakeoff({
    electrical: elec, plumbing: plumb,
    circuits: stripped,
    controls: topology.controls ?? [],
    routes: coordination.routes,
    resolution,
    rules,
  }), /缺 breaker 声明/);
});

test('折线点缺 y 标高即抛错：不按 0 算（否则吊顶内的水平段变成竖直段）', () => {
  // 目标路由动态选取：首条含绝对弯点的路由（强电干线切片后 strong-main 已关系化，
  // 钉死它会随后续批迁移而失效；选首条含坐标 via 的路由，本质是“任一绝对弯点缺 y 即抛”）。
  const target = coordination.routes.find((route) => route.via.some(isMepViaCoordinate));
  assert.ok(target, '须有一条含绝对弯点的路由可供构造缺 y 场景');
  const broken = coordination.routes.map((route) => (
    route.id === target.id
      ? { ...route, via: route.via.filter(isMepViaCoordinate).map((point) => ({ x: point.x, z: point.z })) }
      : route
  ));
  const brokenResolution = resolveMepRoutes({ ...coordination, routes: broken } as typeof coordination, sources);
  assert.throws(() => computeMepTakeoff({
    electrical: elec, plumbing: plumb,
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: broken,
    resolution: brokenResolution,
    rules,
  }), /缺 y 标高/);
});

test('竖向下引段的终点标高与折线标高同一个表达式：缺声明时先由折线守卫 fail-closed', () => {
  // terminalDrop 用的是 `to_height ?? to.y`，与 mepRoutePoints 给折线点的赋值同源。
  // 所以"终点标高缺失"今天由 requirePointY 先拦下（错误信息指到同一个 config 字段），
  // 竖向下引段不可能静默按 0 消失。这里把这条不变量钉住：抽掉 to_height 后，
  // 整条 takeoff 抛错而不是产出一份少了 2.2m/个管长的量表。
  const stripped = coordination.routes.map((route) => {
    if (route.to_height === undefined) return route;
    const { to_height: _dropped, ...rest } = route as Record<string, unknown>;
    return rest as typeof route;
  });
  const strippedResolution = resolveMepRoutes({ ...coordination, routes: stripped } as typeof coordination, sources);
  assert.throws(() => computeMepTakeoff({
    electrical: elec, plumbing: plumb,
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes: stripped,
    resolution: strippedResolution,
    rules,
  }), /标高/);
  // 对照组：原样规则下竖向下引段确实被算出来（不是 0），否则上面的断言只是"什么都没算"。
  assert.ok(takeoff.conduit.terminalDropM > 0, `竖向下引段应为正（实际 ${takeoff.conduit.terminalDropM}m）`);
});

test('2026-12-28 接线盒计入底盒：junction_box 非延期点计数、双 pending 延期点不计', () => {
  const six = ['sock_living_ac', 'sock_dining_ac', 'sock_master_ac', 'sock_parent_ac', 'sock_study_ac', 'sock_child_ac'];
  for (const id of six) {
    assert.equal(electrical.find((point) => point.id === id)?.type, 'junction_box', `${id} 类型应为 junction_box（id 保留 sock_ 前缀仅为引用稳定）`);
  }
  // 接线盒本身是预埋盒体（86 盒高、以标高为中心）：五个非延期点全部进底盒量与覆盖度；
  // sock_child_ac（status 与位置精度双 pending）沿用既有算量延期口径——不计数、不进覆盖度，
  // 与它当插座时的延期口径完全相同（改类型不改变延期判定）。
  assert.equal(takeoff.coverage.byType.junction_box?.total, 5, 'junction_box 覆盖度只含五个非延期点');
  assert.equal(takeoff.coverage.byType.junction_box?.routed, 5, '五个接线盒都有 strong-ac-* 供电路线');
  assert.equal(takeoff.coverage.byType.junction_box?.unrouted, 0);
  assert.ok(takeoff.deferred.some((item) => item.id === 'sock_child_ac'), 'sock_child_ac 双 pending 仍延期显形');
  assert.ok(!takeoff.coverage.routedPointIds.includes('sock_child_ac'), '延期点不进已路由点位');
});
