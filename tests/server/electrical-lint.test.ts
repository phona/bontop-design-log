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
  // 2026-11-30 测试架构迁移：删去 point_uncovered=29 真实计数快照；保留「必须存在未覆盖告警」规则。
  assert.ok(result.warnings.some((i) => i.code === 'point_uncovered' && i.id === 'switch_master_bed_l'));
});

// ── issue #98 第四阶段 S3：点位侧 circuit 字段退役，成员关系钉断 ────────────────
// 原 13 个点位在 config/electrical.yaml 手写 `circuit: <source 名>`，与 topology 的
// member_point_ids 双写，由 lint 的 circuit_fact_mismatch（error）交叉校验。S3 起声明只住
// member_point_ids 一处，「两份声明漂移」按构造不可能；这里把当年的成员关系钉成显式断言——
// 删错/加错一个成员即红（与旧 error 同一道 CI 门禁），防止单一源化被当成「校验没了」。
const RETIRED_CIRCUIT_DECLARATIONS: Record<string, string> = {
  light_dining_pendant: 'lighting_living_dining',
  light_living_dome: 'lighting_living_dining',
  light_living_west_down_1: 'lighting_living_dining',
  light_living_west_down_2: 'lighting_living_dining',
  light_living_east_down_1: 'lighting_living_dining',
  light_living_east_down_2: 'lighting_living_dining',
  light_corridor_1: 'lighting_entry_base',
  light_entry_foyer: 'lighting_entry_base',
  // 2026-12-09 night_guest_door 改 sock_guest_door（普通插座），从 lighting_entry_base 移入 ordinary_power_living
  sock_guest_door: 'ordinary_power_living',
  sock_corridor_sensor_night: 'ordinary_power_living',
  sock_foyer_sensor_night: 'ordinary_power_living',
  night_living_north: 'lighting_entry_base',
  // 2026-12-19 业主裁定玄关只留夜灯位：night_living_mid（原柜面插座）取消，退役声明表同步删行。
  // 2026-12-09 night_corridor（挂餐边高柜起夜灯）作废，改 sock_corridor_sensor_night（见上）
  sock_guest_bed_l: 'ordinary_power_guest',
  sock_guest_bed_r: 'ordinary_power_guest',
  night_guest_bed_side: 'lighting_bedrooms',
  night_guest_head: 'lighting_bedrooms',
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
      circuit.id === 'lighting_living_dining' ? { ...circuit, member_point_ids: circuit.member_point_ids.filter((id) => !['light_dining_pendant', 'light_dining_west_down_1', 'light_dining_west_down_2', 'light_dining_west_down_3'].includes(id)) } : circuit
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
  assert.ok(socketCircuits.length > 0, '至少有一条含 socket 的回线（2026-11-30：删真实 16 路计数快照，保留规则）');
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
  assert.ok(bathSockets.length > 0, '至少有一个卫浴插座（2026-11-30：删真实 7 个计数快照，保留规则）');
  // DEC-2026-10-06-R2：两卫插座 note 全部声明"防溅"（2026-11-30：改为「无缺失」规则断言，不钉 7 这个数量）
  assert.deepEqual(bathSockets.filter((point) => !/防溅/.test(point.note ?? '')).map((point) => point.id), []);
  // 违反方向（剥掉本轮补的防溅声明后告警复现，证明判据就是 note 文本而非点位 id）
  const strippedNote = (note: string) => note.replace(/；DEC-2026-10-06-R2 插座带防溅盒（GB 55038-2025 7.4.5）/, '');
  const stripped = points.map((point) => (point.id === 'sock_mbath_batheheater' ? { ...point, note: strippedNote(point.note ?? '') } : point));
  assert.deepEqual(idsOf(lint(topology, stripped), 'bath_socket_splash_box_undeclared'), ['sock_mbath_batheheater']);
});

test('switch points must declare an explicit neutral policy (config/house.yaml 智能开关零线)', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const switchPoints = points.filter((point) => point.type === 'switch' || point.type === 'switch_2way');
  assert.ok(switchPoints.length > 0, '至少有一个开关点位（2026-11-30：删真实 14 个计数快照，保留规则）');
  // DEC-2026-10-06-R2：已全部补 neutral: true → 违规方向清空
  assert.equal(lint(topology, points).warnings.filter((issue) => issue.code === 'switch_neutral_policy_undeclared').length, 0);
  assert.deepEqual(switchPoints.filter((point) => point.neutral !== true).map((point) => point.id), []);
  // 违反方向（剥掉一个有线开关的零线声明 → lint 点名它），证明判据仍落在 neutral 字段。
  const stripped = points.map((point) => (point.id === 'switch_mbath_ambient' ? { ...point, neutral: undefined, note: '' } : point));
  assert.deepEqual(idsOf(lint(topology, stripped), 'switch_neutral_policy_undeclared'), ['switch_mbath_ambient']);
  // note 统一口径同时落地（备用可读口径，与 neutral 字段无冲突）
  // note 统一口径同时落地（备用可读口径，与 neutral 字段无冲突）；2026-11-30：改为「无缺失」规则，不钉 14
  assert.deepEqual(switchPoints.filter((point) => !/零线/.test(point.note ?? '')).map((point) => point.id), []);

  // schema 同步：neutral 为 optional boolean；strict 仍然拒绝未知键
  assert.equal(ElectricalPointSchema.parse({ id: 'switch_probe', room: 'kitchen', type: 'switch', absolute: true, x: 1, z: 2, neutral: false }).neutral, false);
  assert.throws(() => ElectricalPointSchema.parse({ id: 'switch_probe', room: 'kitchen', type: 'switch', absolute: true, x: 1, z: 2, neutral_required: true }));

  // 违反方向 1：剥掉 neutral 字段且 note 不写零线 → 该点告警复现（判据在字段/note，不在点位 id）
  const strippedSwitchNote = (note: string) => note.replace(/零线/g, '');
  const withoutNeutral = points.map((point) => (point.id === 'switch_kitchen' ? { ...point, neutral: undefined, note: strippedSwitchNote(point.note ?? '') } : point));
  assert.deepEqual(idsOf(lint(topology, withoutNeutral), 'switch_neutral_policy_undeclared'), ['switch_kitchen']);

  // 违反方向 2：note 写明"零线"等价于显式声明（单火线方案也可写"单火线不回零线"关机口径）
  const withNote = points.map((point) => (point.id === 'switch_kitchen' ? { ...point, neutral: undefined, note: `${strippedSwitchNote(point.note ?? '')}；智能开关零线已预留` } : point));
  assert.equal(lint(topology, withNote).warnings.filter((issue) => issue.code === 'switch_neutral_policy_undeclared').length, 0);
});

test('electrical panels must stay outside door leaf sweeps', () => {
  const topology = parseElectricalTopology(raw, points);
  const clean = lint(topology, points);
  assert.deepEqual(clean.errors.filter((issue) => issue.code === 'electrical_panel_door_swing_collision'), []);

  // 回归 2026-12-03 电路图 review：儿童房开关/线控器曾落在门扇扫掠区。
  // 客房北墙备用插座同在门边，但精细扫掠判定为净空，借它钉住“不得误报”。
  const regressed = points.map((point) => {
    if (point.id === 'switch_child') {
      return { ...point, mount: undefined, wall: 'w_gbath_west', wall_side: 'west', wallSide: 'west', along: 2.30, face_offset: -0.06 } as ElectricalPoint;
    }
    if (point.id === 'ac_panel_child') {
      return { ...point, mount: undefined, wall: 'w_gbath_west', wall_side: 'west', wallSide: 'west', along: 2.42, face_offset: -0.06 } as ElectricalPoint;
    }
    if (point.id === 'sock_study_extra') {
      return { ...point, wall: 'w_be_north', wall_side: 'south', wallSide: 'south', along: 1.1 } as ElectricalPoint;
    }
    return point;
  });
  const hits = lint(topology, regressed).errors.filter((issue) => issue.code === 'electrical_panel_door_swing_collision');
  assert.deepEqual(hits.map((issue) => issue.id).sort(), ['ac_panel_child', 'switch_child']);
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
  assert.ok(result.counts.circuits > 0, 'CLI 必须报告非零回路数（2026-11-30：删真实 20 路快照，保留 JSON 契约）');
  assert.ok(Array.isArray(result.errors));
  assert.ok(Array.isArray(result.warnings));
  // 既有字段语义不变 + 新增的按规则汇总字段（纯附加，兼容旧消费方；零命中的规则不出现在 byCode 里）
  // DEC-2026-10-06-R2：switch_neutral_policy_undeclared / bath_socket_splash_box_undeclared 两类已归零
  assert.equal(result.counts.byCode?.switch_neutral_policy_undeclared ?? 0, 0);
  assert.equal(result.counts.byCode?.bath_socket_splash_box_undeclared ?? 0, 0);
  assert.equal(result.counts.byCode?.rcd_missing_on_socket_circuit ?? 0, 0);
});

// ── #238 Codex major 回归：tv_socket_near_tv_stand 须经共享解算取电视架位置 ──
// Tier 2 前本检查直读声明 x/z；tv_wall_low 改锚 ld.tv_65 后无声明坐标，检查静默死亡。
// 修复后电视架位置取 buildPlacementIndexes 宿主解算（与 verify-rules 同源）：
//   ① 真实配置下检查触发（2026-12-11 电视东移版：电视架停东墙 (12.75,7.70)，专用插座
//      sock_living_tv 仍在西墙，距离 5.43m，>1.5m——真阳性，不是误报；东墙专用电视插座 +
//      网口待定，见 verify-rules.yaml tv_socket_to_stand 注释；旧“不触发（约 0.53m）”已随几何作废）；
//   ② 电视再东移 3.0m，检查跟踪移动并触发；
//   ③ 电视西移 5.0m 回到插座 1.5m 内，不触发；
//   ④ 电视架缺平面位置（删 x/z）报 error，不静默跳过。
// 2026-12-10 半去客厅化：检查对象由西墙低柜改为移动电视架本体 ld.tv_65（低柜已移位到沙发背后东侧）。
// 断言只看 code/id，不钉距离数值与被移坐标的历史值；家具变动一律按稳定 id 结构化改字段。
// 2026-12-11 例外：① 钉距离 5.43m——它是东移后专用插座待定的机器可见提醒，电视/插座再动须同步改。
test('tv socket check tracks mobile tv stand via shared placement resolution (#238)', () => {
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

  // ① 真实配置：检查触发且只报 sock_living_tv、距离 5.43m（2026-12-11 电视东移版：
  // 电视架停东墙、专用插座仍在西墙——真阳性，检查活着的证据；旧“不触发”已随几何作废）。
  const realWarnings = tvWarnings(lintWith(realFurnishings));
  assert.equal(realWarnings.length, 0, '2026-12-12 东墙电视插座预留后真实配置不触发');
  // ② 电视西移 5.0m 远离东墙插座：检查触发且只报 sock_living_tv_east。
  assert.deepEqual(tvWarnings(lintWith(withTvMoved(-5.0))).map((issue) => issue.id), ['sock_living_tv_east']);
  // ③ 电视东移 0.5m 仍在插座 1.5m 内：不触发（阈值内反例，检查不是常亮）。
  assert.equal(tvWarnings(lintWith(withTvMoved(0.5))).length, 0);
  // ④ 电视架缺平面位置：位置解不出，报 error（fail-closed），不静默跳过。
  const noPosition = JSON.parse(JSON.stringify(realFurnishings)) as FurnishingsYaml;
  const tvNoPos = Object.values(noPosition).flat().find((item) => item.id === 'ld.tv_65');
  assert.ok(tvNoPos, 'ld.tv_65 must exist in the fixture');
  delete tvNoPos.x;
  delete tvNoPos.z;
  const noPosResult = lintWith(noPosition);
  assert.equal(noPosResult.errors.filter((issue) => issue.code === 'tv_stand_position_unresolved').length, 1);
  assert.equal(tvWarnings(noPosResult).length, 0);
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

// ── 2026-12-28 内机电源接线盒（junction_box）─────────────────────────────────
// 业主裁定按美的 P-SS 说明书第05页「室内机禁止用插头供电」：六台内机取电点改吊顶内
// 接线盒 + 固定线管，不用插头；id 保留 sock_ 前缀仅为引用稳定、不是插座。本测试钉四件事：
// 类型落位与 note 声明、外机点不随改、hvac_power 回路成员合法性（junction_box 在
// POWERABLE_TYPES，不得再报 member_not_powerable）、手册线径事实登记在两条回路 note。
test('junction_box：六点类型落位 + hvac_power 成员合法 + 手册线径事实登记', () => {
  const topology = parseElectricalTopology(raw, points) as ElectricalTopology;
  const result = lint(topology, points);
  const six = ['sock_living_ac', 'sock_dining_ac', 'sock_master_ac', 'sock_parent_ac', 'sock_child_ac', 'sock_study_ac'];
  for (const id of six) {
    const point = pointMap.get(id)!;
    assert.equal(point.type, 'junction_box', `${id} 类型应为 junction_box（id 保留 sock_ 前缀仅为引用稳定）`);
    assert.match(point.note ?? '', /室内机禁止用插头供电/, `${id} 的 note 须引用说明书禁插条款`);
    assert.match(point.note ?? '', /接线盒/, `${id} 的 note 须写明接线盒`);
    assert.match(point.note ?? '', /不是插座/, `${id} 的 note 须声明不是插座`);
    assert.equal(isSocket(point), false, `${id} 不得再按插座口径对待（RCD/防溅/普通插座规则都不适用）`);
  }
  assert.equal(pointMap.get('sock_vrf_outdoor_a2')?.type, 'socket', '外机点不在 2026-12-28 裁定范围，仍为 socket');
  const hvacMembers = topology.circuits
    .filter((circuit) => circuit.id === 'hvac_power_living' || circuit.id === 'hvac_power_bedrooms')
    .flatMap((circuit) => circuit.member_point_ids);
  assert.deepEqual([...hvacMembers].sort(), [...six].sort(), '六点仍归 hvac_power_living/hvac_power_bedrooms，成员关系不得随类型漂移');
  assert.equal(result.errors.filter((i) => i.code === 'member_not_powerable').length, 0, 'junction_box 在 POWERABLE_TYPES，不得报 member_not_powerable');
  for (const circuitId of ['hvac_power_living', 'hvac_power_bedrooms']) {
    const note = topology.circuits.find((circuit) => circuit.id === circuitId)?.note ?? '';
    assert.match(note, /junction_box/, `${circuitId} note 须登记 2026-12-28 类型裁定`);
    assert.match(note, /3×1\.0mm²/, `${circuitId} note 须登记手册线径事实 3×1.0mm²（22–42 机型）`);
    assert.match(note, /3×1\.5mm²/, `${circuitId} note 须登记手册线径事实 3×1.5mm²（56/71/80 机型）`);
    assert.match(note, /不按手册发明断路器规格/, `${circuitId} note 须声明 breaker 不按手册发明`);
  }
});
