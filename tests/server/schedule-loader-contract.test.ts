// PR #216 Codex blocking 的 loader 层回归（docs/schedule-coordination-design.md §14）。
//
// 守什么（每条对应 §14 的一条契约）：
//   B1 验收指纹与协调事实隔离：checkSpecHash 只哈希显式白名单字段；改 coordination 的
//      status/actor/confirmed_at、包名/描述/顺序/依赖/责任角色或阻塞项文案不换指纹、不让已
//      passed 记录变 stale；改 pass_condition 换指纹；遍历 control.yaml 全部 check 的键与
//      packageChecks 派生视图（含 acceptance_refs 摊平）的全部键、以及全部包级键，白名单外
//      且未显式排除的键必须失败。
//   B2 检查记录窗口（F2 正名，§2.2/§15.9；§17 形状）：gateStatus(pkg) !== 'passed'
//      （含 1/N 部分通过）不生成窗口；全部 passed 才生成 = 各 checked_at 的 [min, max]；
//      status: waived 不生成。交付键是 check_window（不是 actual）——窗口是首末 passed
//      检查日期的证据窗口，不是施工实际起止；同日多条 passed 时 first_ord === last_ord，
//      即使声明工期多日。快照同时带 first_date/last_date；序数在锚点未定时为 null，
//      不是 0（0 是锚点前的合法序数）。
//   B3 检查记录窗口以真实日期给模块（入参 check_windows）：非法 checked_at 按
//      记录报错；gate passed 的包只要有一条 passed 记录日期非法就不生成窗口
//      （check_window_invalid_checked_at，不许拿剩余日期拼偏短窗口）；一条都映射不到时报
//      check_window_unresolved（不许静默丢门禁完成证据）。这两条在送进模块之前拦住，
//      所以 loadScheduleState 不把它们包成 projection_failed — [invalid_check_window]
//      （那会让整份投影变 null）。invalid_check_window 这个码本身改钉非法日期串：
//      直接把坏日期交给模块时抛这个码，锚点有没有都一样（§17，不再钉「无锚点」）。
//   B4 投影前移到 load 期：ProjectionError 的 code 进 state.errors（route 在 build 之前 503），
//      buildScheduleSnapshot 只消费已存投影、不得再追加错误。
//   B5 loader 侧显形 constraint_resolved_without_anchor（锚点未定时 resolved 约束不静默丢）。
//
// 手法沿用 tests/server/schedule-state.test.ts 的 symlink 农场：除 schedule/ 与 contracts/
// 为真实副本（可篡改面）外，其余顶层条目 symlink 回真仓；control.yaml 走文本手术。

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { load as parseYaml } from 'js-yaml';
import {
  CHECK_NON_SPEC_KEYS,
  CHECK_SPEC_FIELD_ALIASES,
  CHECK_SPEC_HASH_FIELDS,
  PACKAGE_NON_SPEC_KEYS,
  PACKAGE_SPEC_HASH_FIELDS,
  buildScheduleSnapshot,
  loadScheduleState,
  type ScheduleState,
} from '../../shared/schedule-state.js';
import { loadModelPackageLinks } from '../../server/model-package-links.js';
import { projectSchedule, ProjectionError } from '../../shared/schedule-projection.js';

type AnyRecord = Record<string, any>;

const repoRoot = process.cwd();

function loadRealState(): ScheduleState {
  return loadScheduleState(repoRoot, {modelPackageLinks: loadModelPackageLinks()});
}

function replaceOnce(text: string, from: string, to: string): string {
  const first = text.indexOf(from);
  assert.notEqual(first, -1, `篡改锚点不存在：${from}`);
  assert.equal(text.indexOf(from, first + 1), -1, `篡改锚点不唯一：${from}`);
  return text.slice(0, first) + to + text.slice(first + from.length);
}

/** 只在指定包块内替换一次（包级 status 等同名字段在全部包里重复，不能全文件锚）。 */
function replaceInPackageBlock(text: string, pkgId: string, nextPkgId: string, from: string, to: string): string {
  const marker = `  - id: ${pkgId}\n`;
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `包块不存在：${pkgId}`);
  const end = text.indexOf(`\n  - id: ${nextPkgId}\n`, start);
  assert.ok(end > start, `下一个包块不存在：${nextPkgId}`);
  return text.slice(0, start) + replaceOnce(text.slice(start, end), from, to) + text.slice(end);
}

// ─── B1：验收指纹与协调事实隔离 ─────────────────────────────────────────────

describe('checkSpecHash 白名单（§14/B1）', () => {
  it('改 coordination 的 status/actor/confirmed_at → 指纹不变，已 passed 记录不 stale', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-000');
    const checkId = 'SCH-000-01';
    const baseline = state.checkSpecHash(pkg, checkId);
    assert.equal(baseline.length, 64, 'PKG-000/SCH-000-01 有 coordination 块，指纹必须存在');

    const mutated = structuredClone(pkg);
    const check = mutated.checks.find((item: AnyRecord) => item.id === checkId);
    check.coordination.status = 'confirmed';
    check.coordination.actor = {name: '张工', org: '施工方'};
    check.coordination.confirmed_at = '2026-11-11';

    assert.equal(state.checkSpecHash(mutated, checkId), baseline, '协调事实不是验收标准，不得换指纹');
    // 事实链回归：指纹一变 → staleAuditReason 判 stale → gate_status 从 passed 退回 pending。
    // 协调状态变化必须整条链不动。
    assert.deepEqual(
      state.staleAuditReason(mutated, checkId, {
        status: 'passed',
        check_spec_sha256: baseline,
        project_data_sha256: state.packageProjectFingerprint(pkg),
      }),
      [],
      '只改协调状态不得让已 passed 的验收记录变 stale',
    );
  });

  it('改 pass_condition → 指纹变', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-000');
    const checkId = 'SCH-000-01';
    const baseline = state.checkSpecHash(pkg, checkId);
    const mutated = structuredClone(pkg);
    mutated.checks.find((item: AnyRecord) => item.id === checkId).pass_condition += '（标准变更）';
    assert.notEqual(state.checkSpecHash(mutated, checkId), baseline, '验收标准变化必须换指纹');
  });

  it('未知的 check / package 新键默认不进指纹（新字段必须显式决定）', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-000');
    const checkId = 'SCH-000-01';
    const baseline = state.checkSpecHash(pkg, checkId);
    const mutated = structuredClone(pkg);
    mutated.checks.find((item: AnyRecord) => item.id === checkId).future_non_spec_field = 'x';
    mutated.future_package_field = 'y';
    assert.equal(state.checkSpecHash(mutated, checkId), baseline, '白名单外的未来字段不得静默进入指纹');
  });

  it('引用型验收项：standard / rooms / when / standard_ref 进指纹，knowledge 与阶段元数据不进', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => (item.acceptance_refs ?? []).includes('check_wp_dry_gate'));
    assert.ok(pkg, 'check_wp_dry_gate 必须仍挂在某个包的 acceptance_refs 上');
    const checkId = 'check_wp_dry_gate';
    const baseline = state.checkSpecHash(pkg, checkId);
    assert.equal(baseline.length, 64, '引用型验收项必须有指纹');

    const original = state.acceptanceById.get(checkId);
    assert.ok(original, 'acceptance.yaml 里必须有 check_wp_dry_gate');
    /** 只替换这一条验收项的摊平视图（packageChecks 每次现读 acceptanceById）。 */
    const mutate = (patch: AnyRecord) => {
      state.acceptanceById.set(checkId, {...structuredClone(original), ...patch});
      return state.checkSpecHash(pkg, checkId);
    };

    assert.notEqual(mutate({standard: `${original.standard}（标准变更）`}), baseline, '改判定标准必须换指纹（standard → pass_condition 槽位）');
    assert.notEqual(mutate({rooms: [...(original.rooms ?? []), 'kitchen']}), baseline, '改检查范围（rooms）必须换指纹');
    assert.notEqual(mutate({when: 'at_delivery'}), baseline, '改检查时机（when）必须换指纹');
    assert.notEqual(mutate({standard_ref: [...(original.standard_ref ?? []), 'GB 00000']}), baseline, '改判定依据引用（standard_ref）必须换指纹');
    assert.equal(mutate({knowledge: `${original.knowledge ?? ''}补充背景说明`}), baseline, 'knowledge 是背景说明，不改变判定标准，不进指纹');
    assert.equal(mutate({phase_name: '改名的阶段'}), baseline, '阶段元数据不进指纹');
    assert.equal(mutate({objects: {from_packages: ['PKG-030', 'PKG-050', 'PKG-060']}}), baseline, 'objects.from_packages 是挂接登记，不进指纹（一致性由 c.acceptance_objects 对账）');
  });

  it('改包级非验收字段（name/description/sequence/dependencies/owner_roles/blockers）→ 指纹不变，已 passed 记录不 stale', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    const checkId = 'SCH-005-01';
    const baseline = state.checkSpecHash(pkg, checkId);

    const mutated = structuredClone(pkg);
    mutated.name = `${pkg.name}（改名）`;
    mutated.description = `${pkg.description}（改描述）`;
    mutated.sequence = 999;
    mutated.dependencies = ['PKG-000', 'PKG-010'];
    mutated.owner_roles = ['业主'];
    mutated.blockers = [];
    assert.equal(state.checkSpecHash(mutated, checkId), baseline, '包级非验收字段不得进入验收指纹');

    // 阻塞项文案在 global_blockers 上：改它同样不得换指纹（blockerSpecs 已退出哈希）。
    const blocker = state.blockerById.get('BLK-HANDOVER');
    assert.ok(blocker, 'BLK-HANDOVER 必须存在（PKG-005 的阻塞项）');
    state.blockerById.set('BLK-HANDOVER', {...blocker, item: `${blocker.item}（改文案）`, trigger: `${blocker.trigger}（改触发条件）`});
    const withChangedBlockerText = state.checkSpecHash(pkg, checkId);
    assert.equal(withChangedBlockerText, baseline, '阻塞项文案不是验收标准，不得换指纹');

    // 事实链：指纹不变 → 已 passed 记录不 stale → gate 不因这些字段退回 pending。
    assert.deepEqual(
      state.staleAuditReason(mutated, checkId, {
        status: 'passed',
        check_spec_sha256: baseline,
        project_data_sha256: state.packageProjectFingerprint(pkg),
      }),
      [],
      '只改包级非验收字段不得让已 passed 的验收记录变 stale',
    );
  });

  it('control.yaml 与派生验收视图的全部 check 键都在「进指纹 / 显式排除」清单里', () => {
    // 这份断言是反向保险丝：新增 check 字段时，测试当场失败，逼提交人显式决定它进不进
    // checkSpecHash——「新 spec 字段静默不进哈希」和「非 spec 字段悄悄进哈希」都不允许。
    assert.deepEqual(
      [...CHECK_SPEC_HASH_FIELDS].sort(),
      [
        'can_run_while_blocked',
        'checkpoint',
        'does_not_release_construction',
        'evidence_required',
        'id',
        'item',
        'method',
        'owner_roles',
        'pass_condition',
        'rooms',
        'severity',
        'standard_ref',
        'when',
      ],
      '白名单本身变化必须在测试里显式确认（设计 §14/B1）',
    );
    assert.deepEqual([...CHECK_NON_SPEC_KEYS].sort(), ['coordination', 'knowledge', 'objects', 'phase', 'phase_name']);
    assert.deepEqual(Object.keys(CHECK_SPEC_FIELD_ALIASES).sort(), ['evidence_required', 'pass_condition']);
    assert.deepEqual([...PACKAGE_SPEC_HASH_FIELDS], ['id'], '包级白名单本身变化必须在测试里显式确认（设计 §14/B1）');
    assert.deepEqual(
      [...PACKAGE_NON_SPEC_KEYS].sort(),
      [
        'acceptance_refs',
        'actual_progress',
        'blockers',
        'budget',
        'budget_pool',
        'checks',
        'constraints',
        'dependencies',
        'description',
        'duration_workdays',
        'gate_label',
        'include_site_data_ledger',
        'name',
        'owner_roles',
        'payment_gate',
        'readiness',
        'sequence',
        'status',
        'targets',
        'waiver',
      ],
      '包级排除清单变化必须在测试里显式确认（设计 §14/B1）',
    );

    const allowed = new Set<string>([
      ...CHECK_SPEC_HASH_FIELDS,
      ...CHECK_NON_SPEC_KEYS,
      ...Object.values(CHECK_SPEC_FIELD_ALIASES).flat(),
    ]);
    const control = parseYaml(readFileSync(join(repoRoot, 'schedule/phase-1/control.yaml'), 'utf8')) as AnyRecord;
    const allowedPackageKeys = new Set<string>([...PACKAGE_SPEC_HASH_FIELDS, ...PACKAGE_NON_SPEC_KEYS]);
    let packageCount = 0;
    let checkCount = 0;
    let coordinationCount = 0;
    for (const pkg of control.work_packages ?? []) {
      packageCount += 1;
      // 包级键的反向保险丝：新增包级字段必须显式决定进不进 packageSpec。没有这一层，
      // 未来的包级非验收字段可以悄悄进入哈希（改一句描述就让已 passed 记录 stale）。
      for (const key of Object.keys(pkg)) {
        assert.ok(
          allowedPackageKeys.has(key),
          `${pkg.id}: 包级键 "${key}" 不在 PACKAGE_SPEC_HASH_FIELDS / PACKAGE_NON_SPEC_KEYS 里——` +
          '新增字段必须显式决定是否进入 checkSpecHash（设计 §14/B1）',
        );
      }
      for (const check of pkg.checks ?? []) {
        checkCount += 1;
        if (check.coordination !== undefined) coordinationCount += 1;
        for (const key of Object.keys(check)) {
          assert.ok(
            allowed.has(key),
            `${check.id}: check 键 "${key}" 不在 CHECK_SPEC_HASH_FIELDS / CHECK_NON_SPEC_KEYS 里——` +
            '新增字段必须显式决定是否进入 checkSpecHash（设计 §14/B1）',
          );
        }
      }
    }
    assert.ok(packageCount >= 25, `control.yaml 的包数不应缩水（实际 ${packageCount}）`);
    assert.ok(checkCount >= 49, `control.yaml 的 check 数不应缩水（实际 ${checkCount}）`);
    assert.ok(coordinationCount >= 1, 'coordination 必须仍是已登记的「显式不进指纹」键');

    // 引用型验收项的字段并集（acceptance.yaml 经 packageChecks 摊平）同样逐键检查：
    // 新增 acceptance 字段而没人决定归属时，这里当场点名。
    const state = loadRealState();
    const derivedKeys = new Set<string>();
    let derivedChecks = 0;
    for (const pkg of state.control.work_packages) {
      for (const check of state.packageChecks(pkg)) {
        derivedChecks += 1;
        for (const key of Object.keys(check)) {
          derivedKeys.add(key);
          assert.ok(
            allowed.has(key),
            `${check.id}: 派生验收项键 "${key}" 不在 CHECK_SPEC_HASH_FIELDS / CHECK_NON_SPEC_KEYS 里——` +
            '新增字段必须显式决定是否进入 checkSpecHash（设计 §14/B1）',
          );
        }
      }
    }
    assert.ok(derivedChecks > checkCount, '派生视图必须覆盖 acceptance_refs 摊平出的验收项');
    assert.ok(derivedKeys.has('standard') && derivedKeys.has('rooms') && derivedKeys.has('when'), '引用型验收项字段必须仍被派生视图看见');
  });
});

// ─── B2/B3/B4/B5：沙箱（control.yaml 文本手术） ─────────────────────────────

describe('排程投影在 load 期完成（§14/B2/B3/B4/B5，symlink 农场）', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'schedule-loader-'));
  const sandboxControlPath = join(sandbox, 'schedule/phase-1/control.yaml');
  let pristineControlText = '';

  before(() => {
    for (const entry of readdirSync(repoRoot)) {
      if (entry === '.git' || entry === 'node_modules' || entry === 'schedule' || entry === 'contracts') continue;
      symlinkSync(join(repoRoot, entry), join(sandbox, entry));
    }
    symlinkSync(join(repoRoot, 'node_modules'), join(sandbox, 'node_modules'));
    cpSync(join(repoRoot, 'schedule'), join(sandbox, 'schedule'), {recursive: true});
    cpSync(join(repoRoot, 'contracts'), join(sandbox, 'contracts'), {recursive: true});
    pristineControlText = readFileSync(sandboxControlPath, 'utf8');
  });

  after(() => {
    rmSync(sandbox, {recursive: true, force: true});
  });

  function loadSandbox(): ScheduleState {
    return loadScheduleState(sandbox, {
      modelPackageLinks: loadModelPackageLinks(join(sandbox, 'config/model-package-links.yaml')),
    });
  }

  function writeControl(text: string): void {
    writeFileSync(sandboxControlPath, text);
  }

  function restoreControl(): void {
    writeControl(pristineControlText);
  }

  /** 锚点就位（真实日期坐标系的必要条件；anchor_status 必须是 resolved）。 */
  function withAnchor(text: string): string {
    return replaceOnce(
      replaceOnce(text, 'anchor_date: null', 'anchor_date: "2026-01-05"'),
      'anchor_status: site_pending',
      'anchor_status: resolved',
    );
  }

  /** 用「当前 loader」算出的双指纹构造 PKG-005 的 passed 记录（sandbox 与真仓同配置）。 */
  function pkg005AuditRecords(state: ScheduleState, checkedAtByCheck: Record<string, string>): AnyRecord[] {
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    const projectDataSha = state.packageProjectFingerprint(pkg);
    return Object.entries(checkedAtByCheck).map(([checkId, checkedAt], index) => ({
      id: `AUD-005-${String(index + 1).padStart(2, '0')}`,
      package_id: 'PKG-005',
      check_id: checkId,
      status: 'passed',
      checked_at: checkedAt,
      checked_by: '业主',
      evidence: [`evidence-${index + 1}.jpg`],
      check_spec_sha256: state.checkSpecHash(pkg, checkId),
      project_data_sha256: projectDataSha,
    }));
  }

  /** 注入 records（control.yaml 的 audit_log.records 是唯一的空数组锚点）。 */
  function withAuditRecords(text: string, records: AnyRecord[]): string {
    return replaceOnce(text, '  records: []', `  records: ${JSON.stringify(records)}`);
  }

  it('B2/B3：1/N 条 passed → 无检查记录窗口；全部 passed → check_window = checked_at 的 [min,max] 真实日期', (t) => {
    t.after(restoreControl);
    writeControl(pristineControlText);
    const baseline = loadSandbox();
    assert.deepEqual(baseline.errors, [], '未篡改的农场副本必须无错误');
    assert.equal(baseline.gateStatus(baseline.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005')), 'pending');

    // ① 部分通过：PKG-005 有 2 条检查，只有 1 条 passed —— 不是完工证据，不得生成检查记录窗口。
    const partialText = withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07'}),
    );
    writeControl(partialText);
    const partial = loadSandbox();
    const partialPkg = partial.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    assert.deepEqual(partial.errors, []);
    assert.equal(partial.gateStatus(partialPkg), 'pending', '1/2 passed 不得判 gate passed');
    assert.equal(
      buildScheduleSnapshot(partial).schedule?.packages['PKG-005']?.check_window,
      null,
      '部分通过不得冒充完工证据（check_window 必须为 null）',
    );
    assert.ok(partial.scheduleProjection, '投影本身必须成功（只是该包无检查记录窗口）');

    // ② 全部通过：check_window = 两条 checked_at 的 [min,max]；模块把 2026-01-05(一) 映射为
    //    ord 1，01-07→ord 3、01-09→ord 5（workdays 含周六，故 01-10 也是工作日）。
    writeControl(withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07', 'SCH-005-02': '2026-01-09'}),
    ));
    const full = loadSandbox();
    const fullPkg = full.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    assert.deepEqual(full.errors, []);
    assert.equal(full.gateStatus(fullPkg), 'passed');
    const fullSnapshot = buildScheduleSnapshot(full);
    assert.deepEqual(fullSnapshot.schedule?.packages['PKG-005']?.check_window, {
      first_date: '2026-01-07',
      last_date: '2026-01-09',
      first_ord: 3,
      last_ord: 5,
    });
    // §16 A：检查日不钉死 forecast。无 scenario 时 forecast 与 baseline 同源
    // （PKG-000 工期 min 15 / max 25 → PKG-005 从第 16 个工作日起，声明工期 min 3 / max 7）。
    const pkg005 = fullSnapshot.schedule?.packages['PKG-005'];
    assert.deepEqual(pkg005?.forecast, pkg005?.baseline, '无 scenario 时预测不得偏离基线');
    assert.deepEqual(pkg005?.forecast, {start_ord: 16, end_ord_min: 18, end_ord_max: 32});
    assert.deepEqual(fullSnapshot.schedule?.ordinals.find((entry) => entry.ord === 3), {
      ord: 3,
      date: '2026-01-07',
    });
  });

  it('F2：check_window 是检查记录窗口——同日多条 passed 收成一天，不冒充施工起止', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    // PKG-005 声明工期 min 3 / max 7 个工作日；两条检查同日登记时窗口必须是单日。
    // 这正是「检查通过时间 ≠ 施工起止」的钉死断言：窗口宽度由检查登记日决定，不由工期决定。
    writeControl(withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07', 'SCH-005-02': '2026-01-07'}),
    ));
    const state = loadSandbox();
    assert.deepEqual(state.errors, []);
    const view = buildScheduleSnapshot(state).schedule?.packages['PKG-005'];
    assert.ok(view, 'gate passed 的包必须有投影视图');
    assert.deepEqual(view.check_window, {
      first_date: '2026-01-07',
      last_date: '2026-01-07',
      first_ord: 3,
      last_ord: 3,
    }, '首末 passed 检查同日的证据窗口就是一天');
    assert.equal(view.duration_workdays.min, 3, 'PKG-005 声明工期是多工作日——窗口单日证明它来自检查登记日，不是施工起止');
    assert.equal('actual' in (view as AnyRecord), false, 'F2 正名：快照不得再以 actual 交付该窗口');
  });

  it('B2：status: waived 的包不生成检查记录窗口（豁免没有 checked_at 完成证据）', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    let text = withAnchor(pristineControlText);
    text = replaceInPackageBlock(
      text,
      'PKG-005',
      'PKG-010',
      'status: not_started',
      'status: waived\n    waiver: {approved_by: 业主, reason: 测试豁免, evidence: [test-evidence]}',
    );
    // 即使两条检查都留有 passed 记录，waived 是豁免事实而不是完工证据。
    writeControl(withAuditRecords(text, pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07', 'SCH-005-02': '2026-01-09'})));
    const state = loadSandbox();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    assert.deepEqual(state.errors, []);
    assert.equal(state.gateStatus(pkg), 'passed', '审计记录确实全部通过（排除「因为 gate 未过」的假阴性）');
    assert.equal(state.effectivePackageStatus(pkg), 'waived');
    assert.equal(
      buildScheduleSnapshot(state).schedule?.packages['PKG-005']?.check_window,
      null,
      'waived 包不得生成检查记录窗口',
    );
  });

  it('B3：gate passed 但 checked_at 全部非法 → check_window_unresolved 诊断 error（不许静默）', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    writeControl(withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': 'not-a-date', 'SCH-005-02': '2026-13-40'}),
    ));
    const state = loadSandbox();
    assert.ok(
      state.errors.some((error) => error.includes('PKG-005: check_window_unresolved')),
      `gate passed 却一条日期都映射不到必须显形，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.equal(buildScheduleSnapshot(state).schedule?.packages['PKG-005']?.check_window, null);
    assert.ok(state.scheduleProjection, '单包日期不可用不应让整份投影失败');
  });

  it('B3：gate passed 但部分 checked_at 非法 → 不生成偏短窗口，check_window_invalid_checked_at 显形', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    // 混合情形（复审缺口）：SCH-005-01 合法、SCH-005-02 非法。旧实现只跳过非法记录，
    // 用剩余日期生成 {3,3} 窗口——最晚的检查证据日期可能正是被跳过的那条。
    writeControl(withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07', 'SCH-005-02': '2026-13-40'}),
    ));
    const state = loadSandbox();
    assert.ok(
      state.errors.some((error) => error.includes('check_window_invalid_checked_at')),
      `部分非法 checked_at 必须显形为 check_window_invalid_checked_at，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.ok(
      state.errors.some((error) => error.includes('invalid checked_at')),
      `audit 记录级校验必须报出非法日期（loader 不能只查非空），实际 errors：${state.errors.join(' | ')}`,
    );
    assert.equal(
      buildScheduleSnapshot(state).schedule?.packages['PKG-005']?.check_window,
      null,
      '部分日期不可用不得拿剩余日期拼偏短窗口',
    );
    assert.ok(state.scheduleProjection, '单包日期不可用不应让整份投影失败');
  });

  it('§17：锚点未定 + 真实检查记录 → 不抛错，check_window 保留日期、序数为 null', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    // anchor_date 保持 null。两条 passed 的 checked_at 是真实日期。
    // 旧口径「无锚点即抛 invalid_check_window」会让第一条验收记录把 /api/schedule/state 打成 503。
    writeControl(withAuditRecords(
      pristineControlText,
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-07', 'SCH-005-02': '2026-01-09'}),
    ));
    const state = loadSandbox();
    assert.deepEqual(
      state.errors,
      [],
      `第一条真实验收记录在锚点未定时不得 503，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.ok(state.scheduleProjection, '无锚点不再是投影失败');
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-005');
    assert.equal(state.gateStatus(pkg), 'passed');
    const snapshot = buildScheduleSnapshot(state);
    const view = snapshot.schedule?.packages['PKG-005'];
    assert.deepEqual(view?.check_window, {
      first_date: '2026-01-07',
      last_date: '2026-01-09',
      first_ord: null,
      last_ord: null,
    });
    assert.notEqual(view?.check_window?.first_ord, 0, 'null 是待定，0 是合法序数，不许兜底');
    assert.notEqual(view?.check_window?.last_ord, 0, 'null 是待定，0 是合法序数，不许兜底');
    assert.deepEqual(view?.forecast, view?.baseline, '无锚点的检查窗口不得改 forecast');
    assert.deepEqual(view?.forecast, {start_ord: 16, end_ord_min: 18, end_ord_max: 32});
    assert.equal(snapshot.schedule?.anchor_date, null);
    const ord3 = snapshot.schedule?.ordinals.find((entry) => entry.ord === 3);
    assert.ok(ord3, '计划序数仍在（检查窗口不删计划）');
    assert.equal(ord3.date, null, '无锚点时 ordinals 不因检查日造年月日');
    assert.equal(
      snapshot.schedule?.ordinals.some((entry) => entry.date === '2026-01-07' || entry.date === '2026-01-09'),
      false,
      '检查日不得把 ordinals 地平线拉到 2026',
    );
  });

  it('§17：序数 0 是锚点前的合法工作日，与「待定的 null」不是一回事', (t) => {
    t.after(restoreControl);
    const baseline = loadRealState();
    // 锚点 2026-01-05（周一）= ord 1。2026-01-03 是周六，workdays 含周六 → ord 0。
    // 若映射写成 `start_ord || null` / `?? null`，这个 0 会被吞成 null。
    writeControl(withAuditRecords(
      withAnchor(pristineControlText),
      pkg005AuditRecords(baseline, {'SCH-005-01': '2026-01-03', 'SCH-005-02': '2026-01-03'}),
    ));
    const state = loadSandbox();
    assert.deepEqual(state.errors, [], `序数 0 不得被当成失败，实际 errors：${state.errors.join(' | ')}`);
    assert.deepEqual(buildScheduleSnapshot(state).schedule?.packages['PKG-005']?.check_window, {
      first_date: '2026-01-03',
      last_date: '2026-01-03',
      first_ord: 0,
      last_ord: 0,
    });
  });

  it('invalid_check_window 改钉非法日期串（锚点有没有都抛，不再钉无锚点）', () => {
    // loader 不把审计里的非法 checked_at 送进 check_windows：送进去会让整份投影变 null，
    // 单包坏日期打掉全部包的排程（上面两条 B3）。所以这个码不出现在 loadScheduleState 的
    // errors 里——那里的诊断是 check_window_invalid_checked_at / check_window_unresolved。
    // 码的触发条件从「无锚点」改成「日期串非法」。loader 的 catch 仍会把模块抛出的同一个
    // code 原样写成 `projection_failed — [code]`（B4 的 work_calendar_empty 钉的是这条透传）。
    const packages = [{
      id: 'PKG-005',
      sequence: 20,
      dependencies: [] as string[],
      duration_workdays: {min: 3, max: 7},
    }];
    const calendarBase = {workdays: [1, 2, 3, 4, 5, 6], rest_dates: [] as string[], extra_workdates: [] as string[]};
    for (const anchor of [null, '2026-01-05'] as const) {
      for (const start of ['not-a-date', '2026-02-30', '2026-13-40']) {
        assert.throws(
          () => projectSchedule({
            packages,
            calendar: {...calendarBase, anchor_date: anchor},
            check_windows: {'PKG-005': {start_date: start, end_date: '2026-01-09'}},
          }),
          (error: unknown) => error instanceof ProjectionError && error.code === 'invalid_check_window',
          `非法日期 ${start}（anchor=${String(anchor)}）必须是 invalid_check_window`,
        );
      }
    }
  });

  it('B4：workdays 为空 → 投影错误在 load 期进入 errors，build 不再追加错误、不再投影', (t) => {
    t.after(restoreControl);
    writeControl(replaceOnce(pristineControlText, '  workdays: [1, 2, 3, 4, 5, 6]', '  workdays: []'));
    const state = loadSandbox();
    assert.ok(
      state.errors.some((error) => error.includes('schedule projection: projection_failed — [work_calendar_empty]')),
      `投影错误必须带 code 前缀进 load 期 errors，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.equal(state.scheduleProjection, null, '投影失败时不得存空投影冒充结果');

    // B4 的核心时序：503 判定（route 读 state.errors）必须发生在 build 之前；
    // buildScheduleSnapshot 只消费已存投影，不得再产生任何新错误。
    const errorsAtLoad = [...state.errors];
    const snapshot = buildScheduleSnapshot(state);
    assert.deepEqual(state.errors, errorsAtLoad, 'buildScheduleSnapshot 不得追加错误（否则 503 判定会漏掉它们）');
    assert.deepEqual(snapshot.schedule?.ordinals, []);
    assert.deepEqual(snapshot.schedule?.packages, {});
  });

  it('B4：rest_dates 与 extra_workdates 同日 → calendar_date_conflict 进 load 期 errors', (t) => {
    t.after(restoreControl);
    let text = replaceOnce(pristineControlText, '  rest_dates: []', '  rest_dates: ["2026-01-01"]');
    text = replaceOnce(text, '  extra_workdates: []', '  extra_workdates: ["2026-01-01"]');
    writeControl(text);
    const state = loadSandbox();
    assert.ok(
      state.errors.some((error) => error.includes('schedule projection: projection_failed — [calendar_date_conflict]')),
      `日历冲突必须带 code 前缀进 load 期 errors，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.equal(state.scheduleProjection, null);
  });

  it('B5：锚点未定时 resolved 的 not_before 日期不静默丢（constraint_resolved_without_anchor）', (t) => {
    t.after(restoreControl);
    writeControl(replaceOnce(
      pristineControlText,
      '{id: CON-005-DEPOSIT-PAID, type: not_before, detail: 装修押金缴纳后才能进场, source: 物业收费通知, status: site_pending, date: null}',
      '{id: CON-005-DEPOSIT-PAID, type: not_before, detail: 装修押金缴纳后才能进场, source: 物业收费通知, status: resolved, date: "2026-01-07"}',
    ));
    const state = loadSandbox();
    assert.ok(
      state.errors.some((error) => error.includes('CON-005-DEPOSIT-PAID: constraint_resolved_without_anchor')),
      `锚点缺失时 resolved 约束不得静默不抬，实际 errors：${state.errors.join(' | ')}`,
    );
    assert.ok(state.scheduleProjection, '跳过该约束抬升不应让整份投影失败（模块 §14/B5 契约）');
  });

  // PR #261 里程碑落源：控制源里的里程碑缺 date / date: null 时必须在 load 期报错，
  // 不许校验放行后被 readMilestones 静默丢弃（Codex 二审 blocking）。
  it('里程碑缺 date / date: null → work_calendar_invalid 进 load 期 errors，不静默丢', (t) => {
    t.after(restoreControl);
    for (const [name, broken] of [
      ['缺 date 字段', '    - {key: handover, label: 收房}'],
      ['date: null', '    - {key: handover, label: 收房, date: null}'],
    ] as const) {
      writeControl(replaceOnce(
        pristineControlText,
        "    - {key: handover, label: 收房, date: '2026-11-26'}",
        broken,
      ));
      const state = loadSandbox();
      assert.ok(
        state.errors.some((error) => error.includes('work_calendar.milestones[0].date: work_calendar_invalid')),
        `${name} 的里程碑必须在 load 期报错，实际 errors：${state.errors.join(' | ')}`,
      );
      assert.deepEqual(
        buildScheduleSnapshot(state).schedule?.milestones ?? [],
        [
          {key: 'survey', label: '量房', date: '2026-11-26'},
          {key: 'demolition', label: '拆改', date: '2026-12-01'},
        ],
        `${name} 时坏里程碑不得进快照，好的两条照常在（load 期 errors 已拦下整份快照对外，API 走 503）`,
      );
    }
  });

  it('里程碑完好时原样进快照（不静默丢、不改日期）', (t) => {
    t.after(restoreControl);
    const state = loadSandbox();
    assert.deepEqual(state.errors, [], `控制源完好时 load 期不得有错，实际 errors：${state.errors.join(' | ')}`);
    assert.deepEqual(buildScheduleSnapshot(state).schedule?.milestones, [
      {key: 'handover', label: '收房', date: '2026-11-26'},
      {key: 'survey', label: '量房', date: '2026-11-26'},
      {key: 'demolition', label: '拆改', date: '2026-12-01'},
    ]);
  });
});
