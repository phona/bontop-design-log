// shared/schedule-state.ts 的回归测试（自装交互审批第一步，2026-11-02）。
//
// 守什么：loader 是 server/前端/CLI 三方共用的唯一判定源，它一旦失真，
// 交互审批的「机械卡点」整体失据。这里钉四件事：
//   ① 真实仓集成：包数/检查数/未报价数/门禁阻塞数与 verify:schedule 汇总行同源；
//   ② next-action：三线索分类齐全、排序按「解除下游」、两次计算深相等（确定性）；
//   ③ stale 双线索：缺指纹/指纹变/指纹对 三种输入的判定文案逐字不变；
//   ④ 沙箱负例：control.yaml 登记值改坏，loader 必须原样吐出校验错误文案
//      （与 control-contract-validation.test.ts 同一农场手法，那里 spawn CLI，
//      这里直接调 loader——两条路守的是同一份判定）。

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildScheduleSnapshot, computeNextActions, loadScheduleState } from '../../shared/schedule-state.js';
import { loadModelPackageLinks } from '../../server/model-package-links.js';
import { collectFinishRecipeIds } from '../../shared/finish/input.js';

type AnyRecord = Record<string, any>;

const repoRoot = process.cwd();

function loadRealState() {
  return loadScheduleState(repoRoot, {modelPackageLinks: loadModelPackageLinks()});
}

describe('shared/schedule-state: 真实仓集成', () => {


  it('先定门门禁拦开工：BLK-DOOR-BEFORE-TILE 未关闭时 PKG-060 前置未满足、readiness 保持 blocked；门禁本身是预演项', () => {
    // Codex 三审开工就绪缺口修复：D20 未拍板时铺贴包不得开工。接线是既有机制——
    // 阻塞项进 PKG-060 的 blockers，effectiveReadiness 与第五道卡点同源判定。
    const state = loadRealState();
    const pkg060 = state.control.work_packages.find((pkg: AnyRecord) => pkg.id === 'PKG-060');
    assert.ok(pkg060.blockers.includes('BLK-DOOR-BEFORE-TILE'), 'PKG-060 blockers 必须含门禁阻塞项');
    const issues = state.packagePrerequisiteIssues(pkg060);
    assert.ok(issues.some((issue: string) => issue.includes('BLK-DOOR-BEFORE-TILE')), `前置问题必须列出门禁阻塞项；实际 ${issues.join('；')}`);
    assert.equal(state.effectiveReadiness(pkg060), 'blocked');
    // 门禁本身必须能在阻塞期间判 passed（否则 D20 拍板后仍过不了第五道卡点），
    // 但通过不放行施工；D20 未拍板前草稿校验仍拦 passed（与 open_gates 同向）。
    const gate = state.packageChecks(pkg060).find((check: AnyRecord) => check.id === 'check_tile_door_gate');
    assert.ok(gate, 'check_tile_door_gate 必须在 PKG-060 的检查集里');
    assert.equal(gate.can_run_while_blocked, true, '门禁必须是预演项');
    assert.equal(gate.does_not_release_construction, true, '预演项通过不得放行施工');
    const snapshot = buildScheduleSnapshot(state);
    const snapGate = snapshot.packages.find((pkg) => pkg.id === 'PKG-060')!.checks
      .find((check) => check.id === 'check_tile_door_gate');
    assert.equal(snapGate!.can_run_while_blocked, true, '预演标志必须进快照投影');
    assert.ok((snapGate!.open_gates ?? []).includes('D20'), 'D20 未拍板前门禁仍带 open_gates');
  });
});

describe('shared/schedule-state: next-action', () => {
  it('三线索分类齐全，按解除下游数量降序', () => {
    const state = loadRealState();
    const actions = computeNextActions(state);
    const kinds = new Set(actions.map((item) => item.kind));
    assert.ok(kinds.has('decision_gate'), '待拍板门禁必须出现');
    assert.ok(kinds.has('quote_pending'), '待询价组件必须出现');
    assert.ok(kinds.has('external_blocker'), '系统外阻塞项必须单列');
    for (let index = 1; index < actions.length; index += 1) {
      assert.ok(actions[index - 1].unblocks >= actions[index].unblocks, 'unblocks 必须降序');
    }
    const gate = actions.find((item) => item.kind === 'decision_gate')!;
    assert.match(gate.title, /^拍板 D\d+：/);
    const blocker = actions.find((item) => item.kind === 'external_blocker')!;
    assert.match(blocker.detail, /^解除条件：/);
  });

  it('确定性：同一 state 两次计算深相等', () => {
    const state = loadRealState();
    assert.deepEqual(computeNextActions(state), computeNextActions(state));
  });
});

describe('shared/schedule-state: stale 双线索', () => {
  it('缺指纹 / 指纹变 / 指纹对 三种输入判定正确', () => {
    const state = loadRealState();
    const pkg = state.control.work_packages.find((item: AnyRecord) => item.id === 'PKG-060');
    const checkId = 'check_tile_hollow';
    const currentSpec = state.checkSpecHash(pkg, checkId);
    const currentData = state.packageProjectFingerprint(pkg);
    assert.ok(currentSpec.length === 64 && currentData.length === 64);

    // ① 两条指纹都缺
    assert.deepEqual(
      state.staleAuditReason(pkg, checkId, {status: 'passed'}),
      ['验收记录缺少检查标准指纹', '验收记录缺少项目数据指纹'],
    );
    // ② 指纹在但已变（配置改过的旧通过记录）
    assert.deepEqual(
      state.staleAuditReason(pkg, checkId, {status: 'passed', check_spec_sha256: '0'.repeat(64), project_data_sha256: '0'.repeat(64)}),
      ['检查标准已变化', '项目数据已变化'],
    );
    // ③ 指纹对得上——当前通过
    assert.deepEqual(
      state.staleAuditReason(pkg, checkId, {status: 'passed', check_spec_sha256: currentSpec, project_data_sha256: currentData}),
      [],
    );
  });
});

describe('shared/schedule-state: 沙箱负例（symlink 农场，锚点文本手术）', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'schedule-state-'));
  let pristineControlText = '';

  before(() => {
    for (const entry of readdirSync(repoRoot)) {
      if (entry === '.git' || entry === 'node_modules' || entry === 'schedule' || entry === 'contracts') continue;
      symlinkSync(join(repoRoot, entry), join(sandbox, entry));
    }
    symlinkSync(join(repoRoot, 'node_modules'), join(sandbox, 'node_modules'));
    cpSync(join(repoRoot, 'schedule'), join(sandbox, 'schedule'), {recursive: true});
    cpSync(join(repoRoot, 'contracts'), join(sandbox, 'contracts'), {recursive: true});
    pristineControlText = readFileSync(join(sandbox, 'schedule/phase-1/control.yaml'), 'utf8');
  });

  after(() => {
    rmSync(sandbox, {recursive: true, force: true});
  });

  it('未篡改的农场副本加载无错误（loader 在复制树上同样成立）', () => {
    const state = loadScheduleState(sandbox, {modelPackageLinks: loadModelPackageLinks(join(sandbox, 'config/model-package-links.yaml'))});
    assert.deepEqual(state.errors, []);
    assert.equal(state.control.work_packages.length, 25);
  });

  it('allocated_cny 登记值改坏：loader 原样吐出校验错误文案', () => {
    const anchor = 'allocated_cny: 210099';
    const occurrences = pristineControlText.split(anchor).length - 1;
    assert.equal(occurrences, 1, `锚点 ${anchor} 必须恰出现一次（实际 ${occurrences}）——锚点漂移时本测试当场点名`);
    writeFileSync(
      join(sandbox, 'schedule/phase-1/control.yaml'),
      pristineControlText.replace(anchor, 'allocated_cny: 210001'),
    );
    try {
      const state = loadScheduleState(sandbox, {modelPackageLinks: loadModelPackageLinks(join(sandbox, 'config/model-package-links.yaml'))});
      assert.ok(
        state.errors.includes('allocated mismatch: computed=210099, declared=210001'),
        `必须原样报告 allocated mismatch，实际 errors：${state.errors.join(' | ')}`,
      );
      // 同一处漂移必须同时打到 roadmap 镜像校验（两处对账不是一处）
      assert.ok(
        state.errors.some((error) => error.includes('roadmap allocated mismatch')),
        `roadmap 镜像校验必须同时报，实际 errors：${state.errors.join(' | ')}`,
      );
    } finally {
      writeFileSync(join(sandbox, 'schedule/phase-1/control.yaml'), pristineControlText);
    }
  });

  // 2026-11-07（issue #98 第三阶段 S6）：成本项 targets 只收**对象** id，不收面层配方 id。
  // S4 起墙贴砖带/涂装带、防水台与飘窗的贴砖/涂装面、S5 起派生的踢脚带都是宿主对象身上的
  // 派生量；它们与对象 id 同为稳定字符串，任何 schema 都区分不了——只能按配方住处
  // （shared/finish/input.ts 的 collectFinishRecipeIds）枚举后拦截（迁移设计 §5.7：
  // 否则按对象算账视图被 109 个配方稀释）。
  it('成本项 targets 写面层配方 id：loader 显式拦截并点名配方住处', () => {
    const anchor = 'targets: [mb.washbasin_cabinet, gbath.vanity]';
    const occurrences = pristineControlText.split(anchor).length - 1;
    assert.equal(occurrences, 1, `锚点 ${anchor} 必须恰出现一次（实际 ${occurrences}）——锚点漂移时本测试当场点名`);
    writeFileSync(
      join(sandbox, 'schedule/phase-1/control.yaml'),
      pristineControlText.replace(anchor, 'targets: [walltile_kitchen_ent_west, skirt_master_bedroom_w_mb_east]'),
    );
    try {
      const state = loadScheduleState(sandbox, {modelPackageLinks: loadModelPackageLinks(join(sandbox, 'config/model-package-links.yaml'))});
      for (const target of ['walltile_kitchen_ent_west', 'skirt_master_bedroom_w_mb_east']) {
        assert.ok(
          state.errors.some((error) => error.includes(`cost target "${target}" 是面层配方 id`)),
          `配方 id ${target} 必须被显式拦截，实际 errors：${state.errors.join(' | ')}`,
        );
      }
      // 拦截文案要说清「只收对象 id」，否则写错的人不知道该改成什么
      assert.ok(
        state.errors.some((error) => error.includes('targets 只收对象 id')),
        `拦截文案必须写明口径，实际 errors：${state.errors.join(' | ')}`,
      );
    } finally {
      writeFileSync(join(sandbox, 'schedule/phase-1/control.yaml'), pristineControlText);
    }
  });

  it('配方 id 全集覆盖四类配方且不含任何对象 id', () => {
    const recipes = collectFinishRecipeIds();
    // 四类配方都在册：墙贴砖带 / 墙涂装带 / 防水台与飘窗的贴砖涂装面 / 派生踢脚带
    assert.ok(recipes.has('walltile_kitchen_ent_west'), '墙贴砖带 id 应在册');
    assert.ok(recipes.has('paint_living_dining_w_cent_south'), '墙涂装带 id 应在册');
    assert.ok(recipes.has('silltile_kitchen_north_bay_front'), '防水台贴砖面 id 应在册');
    assert.ok(recipes.has('skirt_master_bedroom_w_mb_east'), '派生踢脚带 id 应在册');
    // 2026-11-30 阶段 2 几何重标：墙砖带 18→17（厨房 ent_west 带随墙线重画合并）、派生踢脚 24→23；
    // 合计 17 砖带 + 31 漆带 + 28 窗台面 + 23 派生踢脚 = 99，门限随之降到 99。
    assert.ok(recipes.size >= 99, `配方 id 应 ≥99（17 砖带 + 31 漆带 + 28 窗台面 + 23 派生踢脚），实际 ${recipes.size}`);
    // 宿主对象 id 不在册——否则拦截会误伤合法 targets
    for (const objectId of ['kitchen_north_bay', 'mb.washbasin_cabinet', 'gbath.vanity', 'w_kit_west', 'ceiling_living']) {
      assert.ok(!recipes.has(objectId), `对象 id ${objectId} 不得进配方集合`);
    }
  });
});
