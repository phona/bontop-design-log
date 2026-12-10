// 一票否定：verify:spatial 的报告不得再含任何穿透族 code。
//
// P4（拆除 verify:spatial 的穿透功能）后，本文件从「并联期 parity 锁」翻转为边界守门测试：
// 穿透/净距族结论只能由 verify:penetration 产出。若将来有人把互撞规则加回 verify:spatial，
// 这里立刻红——两个 linter 对同一件事各判一遍，是报告重复与口径漂移的开端。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PENETRATION_LAYER_CODES } from '../../shared/penetration/registry.js';
import { validateRuntimePenetration } from '../../shared/penetration/rules.js';

/** 穿透族 code 全集：引用注册表的单一清单，不在此另抄一份。 */
const PENETRATION_CODES = new Set(PENETRATION_LAYER_CODES);

const runCli = (script: string) => {
  const result = spawnSync('npx', ['tsx', script, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as {
    report: { counts: { errors: number; warnings: number }; issues: Array<{ code: string; entity: string }> };
  };
};

describe('spatial / penetration boundary', () => {
  it('emits no penetration-family code from verify:spatial', () => {
    const spatial = runCli('scripts/verify/spatial/verify-spatial.ts');
    const leaked = spatial.report.issues.filter((issue) => PENETRATION_CODES.has(issue.code));
    assert.deepEqual(leaked.map((issue) => `${issue.code} ${issue.entity}`), [], 'penetration rules must live only in verify:penetration');
  });

  it('keeps the penetration linter as the sole producer of penetration findings', () => {
    const penetration = runCli('scripts/verify/penetration/verify-penetration.ts');
    // 当前口径：0 error / 0 warning，见 docs/penetration-lint.md。
    // 2026-12-10 客厅绿植重塑把最后一处玻璃净距告警（ld.plant_fiddle↔living_south_curtain）
    // 修对了几何——叶冠南缘 9.64m→约 9.57m，与南幕墙净距 0.028m→约 0.094m（要求 0.068m）——真实 house 自此穿透干净。
    // 这是**真实 house 快照断言**，不是恒真式：将来出现真实穿模时它就会红。
    // 正确处理顺序是先把几何修对，或给一条带保质期的 waiver，再回来改这个数；
    // 绝不允许为了让这条变绿而放宽断言（改成 >= 0、跳过本用例之类）。
    assert.equal(penetration.report.counts.errors, 0);
    assert.equal(penetration.report.counts.warnings, 0);
    // linter 非空转的正样本不再靠真实 house 剩下一处缺陷——改走合成样例：
    // 与 tests/server/penetration.test.ts「reports furniture entering a curtain path
    // and warns when clearance is short」同构型，检测器本身仍在产出。
    const curtainPath = { wallId: 'curtain', x1: 0, z1: 0, x2: 3, z2: 0, elementId: 'curtain' };
    const glass = [{
      id: 'curtain-mesh', type: 'curtain_run', elementId: 'curtain',
      box: { minX: 0, maxX: 3, minY: 0, maxY: 2.6, minZ: -0.02, maxZ: 0.02 },
      pathSegments: [curtainPath],
    }];
    const near = validateRuntimePenetration({
      furniture: [{ id: 'f-sofa', type: 'cabinet', box: { minX: 1.4, maxX: 1.6, minY: 0, maxY: 0.8, minZ: 0.03, maxZ: 0.1 } }],
      glass,
      glassRequiredClearance: 0.05,
    });
    assert.ok(
      near.some((issue) => issue.code === 'furniture_glass_clearance_insufficient' && issue.level === 'warning'),
      'the glass-clearance detector must still fire on a synthetic near-glass item, or the linter is silently vacuous',
    );
  });
});
