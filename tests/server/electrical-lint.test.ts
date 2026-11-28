import { suppressedWallIds } from '../../shared/suppression.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { parseElectricalTopology, ElectricalPointSchema } from '../../shared/project-render-facts-schema.js';
import { lintElectricalTopology } from '../../shared/electrical-lint.js';
import { derivePointCircuits } from '../../shared/point-circuits.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parseOverlay } from '../../server/overlay-merge.js';
import type { ElectricalPoint, ElectricalTopology, FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const points = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ElectricalPoint[];
const raw = readFileSync('config/electrical-topology.yaml', 'utf8');

// 真实 verifier（scripts/verify/electrical/verify-electrical-lint.ts:12-19）是带 layout context 调 lintElectricalTopology 的：
// shared/electrical-lint.ts:137-148 的窗帘规则要靠 context.layout 找出 suppressed wall 几何，
// 拿不到就会对 5 个窗帘电源点各报一条 "cannot be checked because suppressed wall geometry is unavailable" 噪声。
// 本测试此前漏传 context（多 5 条 curtain_power_near_curtain_wall 噪声：53→58），
// 因此这里照抄 verifier 的取法：model-geometry.yaml + overlay.yaml → resolveLayout/parseOverlay，
// 几何一律由项目现有 resolver 解析，不在测试里手抄。
const layoutContext = () => {
  const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
  return {
    layout,
    // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性，
    // 唯一权威实现 shared/suppression.ts（原 parseOverlayFiles().suppress 顶层清单已删）。
    suppressedWallIds: suppressedWallIds(layout.walls),
    furnishings: (parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml }).furnishings ?? {},
  };
};

// fail-closed 之后，缺 mountHosts 会在解析器当场抛错（issue #98 疗法①）：调用方漏传索引
// 是接线缺陷，不是配置缺陷，原来的诊断返回值会被消费方降级成静默错位。真实路径都带齐
// context——/api/project 路由（server/routes.ts:244）与 verifier
// （scripts/verify/electrical/verify-electrical-lint.ts:20）都传 furnishings。
// 本测试此前多处裸调 lintElectricalTopology(topology, points)，那是漏传，不是解析器该放弱；
// 现统一经本助手带齐 context，与生产同口径。layoutContext 读三个配置文件，memoize 一次。
let cachedContext: ReturnType<typeof layoutContext> | undefined;
const lint = (topology: Parameters<typeof lintElectricalTopology>[0], pts: ElectricalPoint[] = points) =>
  lintElectricalTopology(topology, pts, (cachedContext ??= layoutContext()));

const byCode = (result: ReturnType<typeof lintElectricalTopology>, code: string) => result.warnings.filter((issue) => issue.code === code);
const idsOf = (result: ReturnType<typeof lintElectricalTopology>, code: string) => byCode(result, code).map((issue) => issue.id).sort();
const pointMap = new Map(points.map((point) => [point.id, point]));
const isSocket = (point: ElectricalPoint | undefined) => point !== undefined && ['socket', 'usb', 'floor_socket'].includes(point.type);

test('real electrical topology parses and lints', () => {
  const topology = parseElectricalTopology(raw, points);
  const result = lint(topology, points);
  assert.equal(topology.circuits.length, 20); // DEC-2026-10-03-R1：25 路合并至 19 路；DEC-2026-10-04-R2：+外机专用回路；DEC-2026-10-05-R3：浴霸拆每卫一路（20→21）；DEC-2026-10-13-R5：删电视墙灯带整条 lighting_tv_ambient 回路（21→20）
  assert.equal(topology.controls.length, 9); // DEC-2026-10-12-R2 删 control_mbath_light / control_gbath_light 后 11→9
  assert.equal(topology.circuits.filter((circuit) => circuit.purpose === 'lighting').flatMap((circuit) => circuit.member_point_ids).length, 16); // R15 起夜灯并入照明回路；R12 删除客卫 3 灯、R15 删除 NP-4b（24→20）；R1 删主卧两盏壁灯（20→18）；R2 删两卫平板灯（18→16）；DEC-2026-10-13-R5 删电视墙灯带（16→15）；DEC-2026-10-17-R20 照明两回路 +light_balcony_dome/+night_living_mid（15→17）；2026-11-28 用户裁定夜灯改插座，night_living_mid 改普通插座、移出照明回路（17→16）
  assert.equal(topology.circuits.filter((circuit) => circuit.purpose === 'ordinary_power').flatMap((circuit) => circuit.member_point_ids).length, 42); // 2026-10-05 R15 客房床头插座 ×2 并入 ordinary_power_parent_child（39→41）；DEC-2026-10-03-R1：+sock_living_tv_high +sock_kitchen_counter_east；DEC-2026-10-17-R20 +sock_waterbar/+sock_weakbox/+sock_kitchen_east_counter、−sock_parent_bed_l（41→43）；2026-11-28 用户裁定夜灯改插座，night_living_mid 由照明回路移入 ordinary_power_living（43→44）；2026-11-28 地插方案落地：两臂地插与餐桌地插删、中心地插加入（44→42）
  assert.equal(result.counts.coveredPoints, 71); // R15 增起夜点与床头插座；R12 删除客卫 3 灯、R15 删除 NP-4b 后 79→75；R1 删两盏壁灯后 75→73；R2 删两卫平板灯后 73→71；DEC-2026-10-13-R5 删电视墙灯带后 71→70（switch 点不计 covered，故删 switch_mbath/switch_gbath 不影响本数）。床头双控 switch_guest_bed 非负载点，仍计未覆盖；DEC-2026-10-17-R20 −sock_kitchen_fridge/−sock_parent_bed_l、+6 新点入回路（fridge 换绑 sock_fridge_living、sock_waterbar、sock_weakbox、sock_kitchen_east_counter、light_balcony_dome、night_living_mid）70→74；2026-11-27 撤客卫电热毛巾架删 sock_gbath_towel（dedicated_bath_heater_gbath 成员）74→73；2026-11-28 地插方案落地：sock_living_sofa_l/r 与 sock_living_table 删、sock_living_center 加入（73→71）
  assert.equal(result.errors.length, 0);
  assert.ok(result.warnings.length > 0);
  // 2026-10 三条规范规则（全部 warning）落地后的新计数：原 52 warnings = 9 dedicated + 29 uncovered + 14 pending
  // +2 卫浴防溅 +17 开关零线口径 +0 插座回路 RCD（现有 16 路均已声明"漏保"）= 71
  // DEC-2026-10-06-R2 电气兜底轮：17 个开关补 neutral: true、2 个浴霸插座补防溅盒 note → 两类归零（-19）；
  // 新增微蒸烤预留点位 sock_kitchen_oven（未激活、不进 topology 回路）→ point_uncovered +1（29→30）→ 71-19+1=53
  assert.equal(result.warnings.length, 53); // 2026-11-27 增压泵预留插座 sock_booster_pump_reserve（reserve-only、未激活、不进 topology 回路）→ point_uncovered +1、warnings +1（52→53）；同 sock_kitchen_oven 预留口径； // DEC-2026-10-28-R05 窗帘盒归位后 sock_study_curtain 贴玻璃线、curtain_power_near_curtain_wall 告警消失，54→53；DEC-2026-10-27-R01 删 switch_parent_bed（point_uncovered −1）55→54； // R1/R2 删点后由 53 降为 51（point_uncovered 30→28）；DEC-2026-10-17-R20 +3：point_uncovered +1（net_master_ap 未入回路）、circuit_member_dangling_or_superseded +1（sock_balcony_washer blocked 显形）、pending_parameter +1（dedicated_kitchen_fridge 改绑后参数待定）51→54；DEC-2026-10-23-R04 +1：curtain_power_near_curtain_wall（sock_study_curtain 距东南玻璃线 2.08m 超阈值）54→55；2026-11-16 强电关系化：sock_balcony_washer/dryer h 1.2→1.85、washer blocked 状态清除，circuit_member_dangling_or_superseded 1→0，53→52
  assert.equal(result.counts.byCode.rcd_missing_on_socket_circuit ?? 0, 0); // 命中 0：16 路含 socket 成员的回路 breaker 均已声明"漏保"
  assert.equal(result.counts.byCode.bath_socket_splash_box_undeclared ?? 0, 0); // DEC-2026-10-06-R2：两卫浴霸插座 note 已补防溅盒声明（2→0）
  assert.equal(result.counts.byCode.switch_neutral_policy_undeclared ?? 0, 0); // DEC-2026-10-06-R2：17 个 switch/switch_2way 已补 neutral: true（17→0）
});

test('unknown point and duplicate member are rejected by parser', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  assert.throws(() => parseElectricalTopology(JSON.stringify({ ...topology, circuits: [...topology.circuits, { ...topology.circuits[0], id: 'duplicate', member_point_ids: ['unknown'] }] }), points), /unknown point/);
  assert.throws(() => parseElectricalTopology(JSON.stringify({ ...topology, circuits: [...topology.circuits, { ...topology.circuits[0], id: 'duplicate', member_point_ids: [topology.circuits[0].member_point_ids[0]] }] }), points), /multiple circuits/);
});

test('two-way control without target is warning and dedicated pending is warning', () => {
  const topology = parseElectricalTopology(raw, points);
  const result = lint(topology, points);
  // DEC-2026-09-07-056：全部控件已绑定受控灯具，真实拓扑不再出现 control_target_missing
  assert.equal(result.errors.filter((i) => i.code === 'control_target_missing').length, 0);
  assert.equal(result.warnings.filter((i) => i.code === 'control_target_missing').length, 0);
  assert.ok(result.warnings.some((i) => i.code === 'dedicated_parameters_pending'));
  assert.equal(topology.controls.filter((control) => control.target_point_ids.length === 0).length, 0);
  // 行为回归：合成一个无目标双控仍应产生 warning
  const mutated = lint({ ...topology, controls: [...topology.controls, { ...topology.controls[0], id: 'control_no_target', target_point_ids: [] }] }, points);
  assert.equal(mutated.warnings.filter((i) => i.code === 'control_target_missing').length, 1);
});

test('lint rejects non-load members and duplicate members', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const result = lint({
    ...topology,
    circuits: [{ ...topology.circuits[0], member_point_ids: ['switch_living_entrance', 'switch_living_entrance'] }],
  }, points);
  assert.equal(result.errors.filter((i) => i.code === 'member_not_powerable').length, 2);
  assert.ok(result.errors.filter((i) => i.code === 'duplicate_member').length >= 1);
});

test('ordinary power accepts sockets and rejects lighting/network/switch points', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const ordinary = topology.circuits.find((circuit) => circuit.purpose === 'ordinary_power')!;
  const valid = lint({ ...topology, circuits: [{ ...ordinary, member_point_ids: ['sock_living_tv', 'sock_living_center'] }] }, points);
  assert.equal(valid.errors.filter((i) => i.code === 'ordinary_member_not_socket').length, 0);
  const invalid = lint({ ...topology, circuits: [{ ...ordinary, member_point_ids: ['light_master_dome', 'net_living', 'switch_living_entrance'] }] }, points);
  assert.equal(invalid.errors.filter((i) => i.code === 'ordinary_member_not_socket').length, 3);
});

test('unknown circuit purpose is rejected by schema', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  assert.throws(() => parseElectricalTopology(JSON.stringify({ ...topology, circuits: [{ ...topology.circuits[0], purpose: 'unknown_power' }] }), points), /Invalid option/);
});

test('lint keeps historical uncovered points as warnings and maps circuit facts', () => {
  const topology = parseElectricalTopology(raw, points);
  const result = lint(topology, points);
  assert.equal(result.errors.filter((i) => i.code === 'circuit_fact_mismatch').length, 0);
  assert.equal(result.warnings.filter((i) => i.code === 'declared_circuit_uncovered').length, 0);
  // issue #98 S3：点位侧 circuit 字段退役，控制目标必须在某条回路上（否则开关的回路归属
  // 无从派生——旧 point.circuit 在控制目标点上意外承担的那半份校验，由这条接住）。
  assert.equal(result.warnings.filter((i) => i.code === 'control_target_circuit_unresolved').length, 0);
  assert.ok(result.warnings.some((i) => i.code === 'point_uncovered'));
  assert.equal(result.warnings.filter((i) => i.code === 'electrical_parameters_pending').length, 0);
  assert.equal(result.warnings.filter((i) => i.code === 'point_uncovered').length, 29); // 2026-11-27 增压泵预留插座 sock_booster_pump_reserve（reserve-only、未激活、不进 topology 回路）28→29； // DEC-2026-10-27-R01 删 switch_parent_bed（未覆盖点）29→28； // 2026-10-05 R15：+switch_guest_bed（床头双控开关非负载点，28→29）// DEC-2026-10-06-R2：+sock_kitchen_oven（29→30）；DEC-2026-10-12-R1 删两盏壁灯（30→28）；R2 删 switch_mbath/switch_gbath 两个非负载开关点（28→26）→ 当前 26 // 外机点位已入回路，不增未覆盖；DEC-2026-10-17-R20：+net_master_ap 未入回路（28→29）
  assert.ok(result.warnings.some((i) => i.code === 'point_uncovered' && i.id === 'switch_master_bed_l'));
});

// ── issue #98 第四阶段 S3：点位侧 circuit 字段退役，成员关系钉断 ────────────────
// 原 13 个点位在 config/electrical.yaml 手写 `circuit: <source 名>`，与 topology 的
// member_point_ids 双写，由 lint 的 circuit_fact_mismatch（error）交叉校验。S3 起声明只住
// member_point_ids 一处，「两份声明漂移」按构造不可能；这里把当年的成员关系钉成显式断言——
// 删错/加错一个成员即红（与旧 error 同一道 CI 门禁），防止单一源化被当成「校验没了」。
const RETIRED_CIRCUIT_DECLARATIONS: Record<string, string> = {
  light_dining_pendant: 'lighting_dining',
  light_living_dome: 'lighting_living_base',
  light_corridor_1: 'lighting_entry_base',
  light_entry_down: 'lighting_entry_base',
  light_entry_foyer: 'lighting_entry_base',
  night_guest_door: 'lighting_entry_base',
  night_living_north: 'lighting_entry_base',
  night_living_mid: 'ordinary_power_living', // 2026-11-28 用户裁定夜灯改插座：由 lighting_entry_base 移入 ordinary_power_living
  night_corridor: 'lighting_entry_base',
  sock_guest_bed_l: 'ordinary_power_parent_child',
  sock_guest_bed_r: 'ordinary_power_parent_child',
  night_guest_bed_side: 'lighting_bedrooms_bath',
  night_guest_head: 'lighting_bedrooms_bath',
};

test('retired point-side circuit declarations stay locked as member_point_ids assertions (S3)', () => {
  const topology = parseElectricalTopology(raw, points);
  const byId = new Map(points.map((point) => [point.id, point]));
  for (const [pointId, circuitId] of Object.entries(RETIRED_CIRCUIT_DECLARATIONS)) {
    assert.ok(byId.has(pointId), `${pointId} 不存在（退役声明表过期了？同步更新本断言）`);
    // 单源化后点位侧不得再出现 circuit 声明（schema 已删字段，这里是双保险）
    assert.equal((byId.get(pointId) as { circuit?: string }).circuit, undefined, `${pointId} 不得再声明 circuit 字段`);
    const circuit = topology.circuits.find((item) => item.id === circuitId);
    assert.ok(circuit, `回路 ${circuitId} 不存在（退役声明表过期了？同步更新本断言）`);
    assert.ok(circuit.member_point_ids.includes(pointId), `${pointId} 必须仍是 ${circuitId} 的成员（member_point_ids 是唯一事实源；删除成员须同步改本断言并说明理由）`);
  }
  // 派生一致性：single-source 派生把这些点位放回同一批回路
  const derived = derivePointCircuits(topology);
  for (const [pointId, circuitId] of Object.entries(RETIRED_CIRCUIT_DECLARATIONS)) {
    assert.equal(derived.memberCircuits.get(pointId), circuitId, `${pointId} 派生回路不符`);
  }
  // source_circuit_id 间接层已废：拓扑文件里不许再出现
  assert.ok(!JSON.stringify(topology).includes('source_circuit_id'), 'source_circuit_id 间接层应随点位侧 circuit 字段一并废除');
});

test('a control whose target is on no circuit is surfaced (S3 cross-check)', () => {
  const topology = parseElectricalTopology(raw, points);
  const stripped = {
    ...topology,
    circuits: topology.circuits.map((circuit) => (
      circuit.id === 'lighting_dining' ? { ...circuit, member_point_ids: circuit.member_point_ids.filter((id) => id !== 'light_dining_pendant') } : circuit
    )),
  };
  const result = lint(stripped, points);
  assert.ok(result.warnings.some((i) => i.code === 'control_target_circuit_unresolved' && /light_dining_pendant/.test(i.message)), JSON.stringify(result.warnings.filter((i) => i.code === 'control_target_circuit_unresolved')));
  assert.ok(result.warnings.some((i) => i.code === 'point_uncovered' && i.id === 'light_dining_pendant'), '掉出回路的受控灯必须同时显形 point_uncovered');
});

// ── 2026-10 新增三条规范规则（全部 warning 起步）──────────────────────────────

test('every socket-bearing circuit must declare ≤30mA RCD protection (GB 55038-2025 7.4.3-1)', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  // 合规方向：20 路中 16 路含 socket 类成员，breaker 全是 "CxxA+漏保" 写法 → 不应命中
  const socketCircuits = topology.circuits.filter((circuit) => circuit.member_point_ids.some((id) => isSocket(pointMap.get(id))));
  assert.equal(socketCircuits.length, 16);
  const compliant = lint(topology, points);
  assert.equal(compliant.warnings.filter((issue) => issue.code === 'rcd_missing_on_socket_circuit').length, 0);

  // 违反方向 1：breaker 退化成不带漏保的裸电流值
  const stripped = lint({
    ...topology,
    circuits: topology.circuits.map((circuit) => (circuit.id === 'ordinary_power_living' ? { ...circuit, breaker: 'C20A' } : circuit)),
  }, points);
  const hits = stripped.warnings.filter((issue) => issue.code === 'rcd_missing_on_socket_circuit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'ordinary_power_living');
  assert.match(hits[0].message, /≤30mA/);
  assert.match(hits[0].message, /sock_living_tv/);

  // 违反方向 2：breaker 整段缺失（同时仍会触发 electrical_parameters_pending，本规则独立计数）
  const undeclared = lint({
    ...topology,
    circuits: topology.circuits.map((circuit) => (circuit.id === 'ordinary_power_kitchen' ? { ...circuit, breaker: undefined } : circuit)),
  }, points);
  assert.equal(undeclared.warnings.filter((issue) => issue.code === 'rcd_missing_on_socket_circuit').length, 1);
  assert.equal(undeclared.errors.length, 0); // 新规则一律 warning，不破坏 0 error 门禁
});

test('bathroom socket points must declare a splash box (GB 55038-2025 7.4.5)', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const result = lint(topology, points);
  // DEC-2026-10-06-R2：两个卫浴高位浴霸点位 note 已补防溅盒声明 → 原违反方向清空（2→0）
  assert.deepEqual(idsOf(result, 'bath_socket_splash_box_undeclared'), []);
  const bathSockets = points.filter((point) => (point.room === 'master_bath' || point.room === 'guest_bath') && isSocket(point));
  assert.equal(bathSockets.length, 7); // 2026-11-27 撤客卫电热毛巾架删 sock_gbath_towel，两卫插座 8→7
  // DEC-2026-10-06-R2：两卫 7 个插座 note 全部声明"防溅"（原 6 个 + 本轮补齐的 2 个浴霸位，减 2026-11-27 撤掉的毛巾架插座）
  assert.equal(bathSockets.filter((point) => /防溅/.test(point.note ?? '')).length, 7);
  // 违反方向（剥掉本轮补的防溅声明后告警复现，证明判据就是 note 文本而非点位 id）
  const strippedNote = (note: string) => note.replace(/；DEC-2026-10-06-R2 插座带防溅盒（GB 55038-2025 7.4.5）/, '');
  const stripped = points.map((point) => (point.id === 'sock_mbath_batheheater' ? { ...point, note: strippedNote(point.note ?? '') } : point));
  assert.deepEqual(idsOf(lint(topology, stripped), 'bath_socket_splash_box_undeclared'), ['sock_mbath_batheheater']);
});

test('switch points must declare an explicit neutral policy (config/house.yaml 智能开关零线)', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const switchPoints = points.filter((point) => point.type === 'switch' || point.type === 'switch_2way');
  assert.equal(switchPoints.length, 14); // DEC-2026-10-27-R01 删 switch_parent_bed（switch_2way）15→14；DEC-2026-10-06-R2：17 个已补 neutral: true；R1 删主卧壁灯不涉开关、R2 删 switch_mbath/switch_gbath 后 17→15
  // DEC-2026-10-06-R2：已全部补 neutral: true → 违规方向清空
  assert.equal(lint(topology, points).warnings.filter((issue) => issue.code === 'switch_neutral_policy_undeclared').length, 0);
  assert.deepEqual(switchPoints.filter((point) => point.neutral !== true).map((point) => point.id), []);
  // note 统一口径同时落地（备用可读口径，与 neutral 字段无冲突）
  assert.equal(switchPoints.filter((point) => /零线/.test(point.note ?? '')).length, 14); // DEC-2026-10-27-R01 删 switch_parent_bed（含零线 note）15→14；R2 删 switch_mbath/switch_gbath 后 17→15

  // schema 同步：neutral 为 optional boolean；strict 仍然拒绝未知键
  assert.equal(ElectricalPointSchema.parse({ id: 'switch_probe', room: 'kitchen', type: 'switch', absolute: true, x: 1, z: 2, neutral: false }).neutral, false);
  assert.throws(() => ElectricalPointSchema.parse({ id: 'switch_probe', room: 'kitchen', type: 'switch', absolute: true, x: 1, z: 2, neutral_required: true }));

  // 违反方向 1：剥掉 neutral 字段且 note 不写零线 → 该点告警复现（判据在字段/note，不在点位 id）
  const strippedSwitchNote = (note: string) => note.replace(/；DEC-2026-10-06-R2 底盒预埋零线（单火智能开关防 LED 鬼火）/, '');
  const withoutNeutral = points.map((point) => (point.id === 'switch_kitchen' ? { ...point, neutral: undefined, note: strippedSwitchNote(point.note ?? '') } : point));
  assert.deepEqual(idsOf(lint(topology, withoutNeutral), 'switch_neutral_policy_undeclared'), ['switch_kitchen']);

  // 违反方向 2：note 写明"零线"等价于显式声明（单火线方案也可写"单火线不回零线"关机口径）
  const withNote = points.map((point) => (point.id === 'switch_kitchen' ? { ...point, neutral: undefined, note: `${strippedSwitchNote(point.note ?? '')}；智能开关零线已预留` } : point));
  assert.equal(lint(topology, withNote).warnings.filter((issue) => issue.code === 'switch_neutral_policy_undeclared').length, 0);
});

test('lint validates panel topology/source semantics and status at runtime', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const result = lint({
    ...topology,
    panels: [{ ...topology.panels[0], kind: 'weak' as any, status: 'invalid' as any }],
  }, points);
  assert.equal(result.errors.filter((i) => i.code === 'invalid_panel_kind').length, 1);
  assert.equal(result.errors.filter((i) => i.code === 'invalid_panel_status').length, 1);
});

test('electrical JSON CLI emits pure JSON', () => {
  const output = execFileSync('npx', ['tsx', 'scripts/verify/electrical/verify-electrical-lint.ts', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const result = JSON.parse(output) as { errors: unknown[]; warnings: unknown[]; counts: { circuits: number; byCode?: Record<string, number> } };
  assert.equal(result.counts.circuits, 20); // DEC-2026-10-04-R2：+hvac_power_outdoor_a2；DEC-2026-10-05-R3：浴霸拆每卫一路（20→21）；DEC-2026-10-13-R5 删电视墙灯带整条照明回路（21→20）
  assert.ok(Array.isArray(result.errors));
  assert.ok(Array.isArray(result.warnings));
  // 既有字段语义不变 + 新增的按规则汇总字段（纯附加，兼容旧消费方；零命中的规则不出现在 byCode 里）
  // DEC-2026-10-06-R2：switch_neutral_policy_undeclared / bath_socket_splash_box_undeclared 两类已归零
  assert.equal(result.counts.byCode?.switch_neutral_policy_undeclared ?? 0, 0);
  assert.equal(result.counts.byCode?.bath_socket_splash_box_undeclared ?? 0, 0);
  assert.equal(result.counts.byCode?.rcd_missing_on_socket_circuit ?? 0, 0);
});

// ── #238 Codex major 回归：tv_socket_near_tv_stand 须经共享解算取低柜位置 ──
// Tier 2 前本检查直读声明 x/z；tv_wall_low 改锚 ld.tv_65 后无声明坐标，检查静默死亡。
// 修复后低柜位置取 buildPlacementIndexes 宿主解算（与 verify-rules 同源）：
//   ① 真实配置下检查不触发（插座与低柜约 0.41m，≤1.5m）；
//   ② 电视锚点东移 3.0m（低柜跟随），检查跟踪移动并触发；
//   ③ 小幅东移 0.5m 仍在阈值内，不触发；
//   ④ 低柜锚点断引用（解不出位置）报 error，不静默跳过。
// 断言只看 code/id，不钉距离数值与被移坐标的历史值；家具变动一律按稳定 id 结构化改字段。
test('tv socket check tracks relational tv_wall_low via shared placement resolution (#238)', () => {
  const topology = parseElectricalTopology(raw, points);
  const base = (cachedContext ??= layoutContext());
  const lintWith = (furnishings: FurnishingsYaml) =>
    lintElectricalTopology(topology, points, { ...base, furnishings });
  const tvWarnings = (result: ReturnType<typeof lintElectricalTopology>) =>
    result.warnings.filter((issue) => issue.code === 'tv_socket_near_tv_stand');
  const realFurnishings = (base.furnishings ?? {}) as FurnishingsYaml;
  const withTvMoved = (dx: number): FurnishingsYaml => {
    const copy = JSON.parse(JSON.stringify(realFurnishings)) as FurnishingsYaml;
    const tv = Object.values(copy).flat().find((item) => item.id === 'ld.tv_65');
    assert.ok(tv && typeof tv.x === 'number', 'ld.tv_65 must exist with declared x in the fixture');
    tv.x += dx;
    return copy;
  };

  // ① 真实配置：检查不触发（活着的证据在 ②/④：同一检查在移动/断引用下会触发）。
  assert.equal(tvWarnings(lintWith(realFurnishings)).length, 0);
  // ② 电视东移 3.0m：低柜跟随，插座与低柜距离超 1.5m，检查触发且只报 sock_living_tv。
  assert.deepEqual(tvWarnings(lintWith(withTvMoved(3.0))).map((issue) => issue.id), ['sock_living_tv']);
  // ③ 小幅东移 0.5m：仍在阈值内，不触发。
  assert.equal(tvWarnings(lintWith(withTvMoved(0.5))).length, 0);
  // ④ 低柜锚点断引用：位置解不出，报 error（fail-closed），不静默跳过。
  const dangling = JSON.parse(JSON.stringify(realFurnishings)) as FurnishingsYaml;
  const cabinet = Object.values(dangling).flat().find((item) => item.id === 'ld.tv_wall_low');
  assert.ok(cabinet?.anchor, 'ld.tv_wall_low must exist with an anchor in the fixture');
  cabinet.anchor.id = 'ld.nonexistent';
  const danglingResult = lintWith(dangling);
  assert.equal(danglingResult.errors.filter((issue) => issue.code === 'tv_stand_position_unresolved').length, 1);
  assert.equal(tvWarnings(danglingResult).length, 0);
});

// ── PR #260 第五轮修复（Codex review 5939681715 major）：电气侧 along_host 消费端 ──
// schema 允许电气点位声明 along_host，但 lint 的 planOf 不传 siblings（解算器缺索引即
// 诊断失败），且诊断被丢弃——沿墙派生点位会被三处位置检查静默跳过（重叠/窗帘/tv 距离）。
// 修复后：lint 建 siblings 索引传入解算器；along_host 解算失败即报 point_placement_unresolved
// error（fail-closed），不再静默跳过。宿主取真实点位 sock_living_tv（w_st_east，along 2.15）。
test('along_host electrical point is lint-checked instead of silently skipped (collision)', () => {
  const topology = parseElectricalTopology(raw, points);
  // 派生点须与宿主同 face_offset（sock_living_tv 声明 face_offset: -0.06，落位墙中心线）：
  // 不带 face_offset 时派生点落在完成面（x +0.06），与宿主平面距 0.063m > 0.05m 阈值，
  // 本就不是重叠。带上同值后两点仅沿墙差 0.02m，必触发 point_coordinate_collision。
  const derived: ElectricalPoint = {
    id: 'sock_probe_derived', room: 'living_dining', type: 'socket', height: 0.3,
    wallSide: 'east', face_offset: -0.06, along_host: { id: 'sock_living_tv', offset: 0.02 },
  };
  const result = lint(topology, [...points, derived]);
  const hits = result.errors.filter((issue) => issue.code === 'point_coordinate_collision' && issue.message.includes('sock_probe_derived'));
  assert.ok(hits.length >= 1, `expected the derived socket 0.02m from its host to collide; collision errors: ${JSON.stringify(result.errors.filter((i) => i.code === 'point_coordinate_collision'))}`);
  assert.ok(hits.some((issue) => issue.message.includes('sock_living_tv')), 'collision must name the host socket');
});

test('broken along_host reference in electrical points surfaces a placement error', () => {
  const topology = parseElectricalTopology(raw, points);
  const broken: ElectricalPoint = {
    id: 'sock_probe_broken', room: 'living_dining', type: 'socket', height: 0.3,
    wallSide: 'east', along_host: { id: 'no_such_point', offset: 0.1 },
  };
  const result = lint(topology, [...points, broken]);
  const hits = result.errors.filter((issue) => issue.code === 'point_placement_unresolved' && issue.id === 'sock_probe_broken');
  assert.equal(hits.length, 1, `expected exactly one placement error for the dangling along_host ref; errors: ${JSON.stringify(result.errors)}`);
  assert.match(hits[0].message, /no_such_point/);
});

test('along_host cycle in electrical points surfaces a placement error per member', () => {
  const topology = parseElectricalTopology(raw, points);
  const a: ElectricalPoint = { id: 'sock_probe_a', room: 'living_dining', type: 'socket', height: 0.3, wallSide: 'east', along_host: { id: 'sock_probe_b', offset: 0.1 } };
  const b: ElectricalPoint = { id: 'sock_probe_b', room: 'living_dining', type: 'socket', height: 0.3, wallSide: 'east', along_host: { id: 'sock_probe_a', offset: 0.1 } };
  const result = lint(topology, [...points, a, b]);
  const hits = result.errors.filter((issue) => issue.code === 'point_placement_unresolved');
  assert.equal(hits.length, 2, `expected both cycle members to fail closed; errors: ${JSON.stringify(result.errors)}`);
  assert.deepEqual(hits.map((issue) => issue.id).sort(), ['sock_probe_a', 'sock_probe_b']);
});
