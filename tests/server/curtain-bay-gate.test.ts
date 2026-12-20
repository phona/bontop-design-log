/**
 * 两道新门禁的验收断言（2026-12-11）：
 *   scripts/verify/curtain/verify-curtain-bay-clearance.ts
 *   scripts/verify/placement/verify-glass-anchor-and-lighting.ts
 *
 * 断言两件事：
 *   ① 当前树跑这两道门禁必须 0 error——「已登记待决」只报 warning，未登记的同类缺陷当 error
 *      拦下（fail-closed），这是本门禁的核心纪律；
 *   ② warning 的对象集合被钉死：每个已知的「位置要人定」缺陷都必须仍然在案（不许悄悄消失），
 *      且每一件都在 config/open-items.yaml 里有带 owner 与触发条件的登记条目。
 *
 * 跑法：直接调脚本（与 verify:all 同一入口同一实现），断言退出码与输出。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'js-yaml';

interface OpenItem {
  id: string;
  subject: string;
  owner: string | string[];
  trigger: string;
  reversal: string;
  object_ids?: string[];
}

/** 门禁的 warning 走 stderr、error 也走 stderr：stdout+stderr 合起来才是完整输出。 */
function run(script: string): { status: number; output: string } {
  const result = spawnSync('npx', ['tsx', script], { encoding: 'utf8' });
  return { status: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

const openItems = (load(readFileSync('config/open-items.yaml', 'utf8')) as { items?: OpenItem[] }).items ?? [];
const byObjectId = new Map<string, OpenItem>();
for (const item of openItems) {
  for (const id of item.object_ids ?? []) if (!byObjectId.has(id)) byObjectId.set(id, item);
}

test('帘轨/窗帘盒与上飘窗盒实体不得重叠：当前树 0 error，已登记的主卫百叶与客房挡水台压帘只报 warning', () => {
  const result = run('scripts/verify/curtain/verify-curtain-bay-clearance.ts');
  assert.equal(result.status, 0, `门禁应 0 error（未登记的冲突才拦），实际退出码 ${result.status}：\n${result.output}`);
  assert.ok(!/^ERROR /m.test(result.output), `当前树不该有未登记的帘轨/窗帘盒冲突：\n${result.output}`);
  // 客房/书房 2026-12-11 降轨后不再出现冲突（这两件若再报，说明降轨被回退了）
  // 客房帘轨不得再落进上飘窗盒实体；2026-12-20 矮墙已拆改 150×150 挡水台后，
  // 帘布下摆与挡水台投影重叠 0.10m，已登记 OI-122，只许以该 warning 出现。
  assert.ok(!/curtain_study_south.*bedroom_se_south_bay/.test(result.output), '客房帘轨不得再落进上飘窗盒实体');
  assert.match(result.output, /WARN\s+\[curtain_in_bay\] 帘轨 curtain_study_south.*bedroom_se_south_waterproof_ledge/);
  assert.match(result.output, /open-items OI-122/);
  assert.ok(!result.output.includes('curtain_parent_south'), '书房帘轨不得再落进飘窗盒实体');
  assert.ok(!result.output.includes('curtain_box_study_south'), '客房窗帘盒不得再落进飘窗盒实体');
  assert.ok(!result.output.includes('curtain_box_parent_south'), '书房窗帘盒不得再落进飘窗盒实体');
  // 主卫百叶是已登记待决（OI-102），必须仍以 warning 在案
  assert.match(result.output, /WARN\s+\[curtain_in_bay\] 帘轨 curtain_mbath_corner/);
  assert.match(result.output, /open-items OI-102/);
});

test('家具挂玻璃幕墙 + 吸顶灯压床：当前树 0 error，每件都在案（登记或业主已裁定）', () => {
  const result = run('scripts/verify/placement/verify-glass-anchor-and-lighting.ts');
  assert.equal(result.status, 0, `门禁应 0 error，实际退出码 ${result.status}：\n${result.output}`);
  assert.ok(!/^ERROR /m.test(result.output), `当前树不该有未登记的挂玻璃/压床缺陷：\n${result.output}`);
  const expected = ['mbath.towel_set', 'light_child_dome', 'light_study_dome', 'light_master_dome'];
  for (const id of expected) {
    assert.ok(result.output.includes(id), `已知的「位置要人定」缺陷 ${id} 必须仍在案（不许悄悄消失）`);
  }
  // 2026-12-16 业主裁定：儿童房书桌改西墙 w_mbath_east、书架改东墙 w_balc_west，不再挂玻璃幕墙，
  // bnw.desk / bnw.shelf 从本门禁的挂玻璃命中里退出（OI-100 关闭、不再以 object_ids 登记）。
  assert.ok(!/bnw\.(desk|shelf)/.test(result.output), '2026-12-16 业主裁定后 bnw.desk/bnw.shelf 已改挂实体墙，不得再报挂玻璃');
  // 客房次卧灯、毛巾架：仍在未决台账里登记（带 owner 与触发条件）
  for (const id of ['light_child_dome', 'light_study_dome', 'mbath.towel_set']) {
    const item = byObjectId.get(id);
    assert.ok(item, `${id} 必须在 config/open-items.yaml 登记（object_ids），否则门禁会当未登记缺陷拦下`);
    assert.ok(item.owner && item.trigger, `${item.id} 必须带 owner 与 trigger（AGENTS.md 决策铁律第 1 条）`);
  }
  // 主卧吸顶灯是业主 2026-12-07/09 已观感选定的位置，按既有裁定放行（但要在日志里留痕）
  assert.match(result.output, /light_master_dome[\s\S]*已按既有裁定放行/);
});

test('未决台账的必带四样齐全（无 owner/触发条件的未决项等于没写）', () => {
  for (const item of openItems) {
    for (const field of ['subject', 'owner', 'trigger', 'reversal'] as const) {
      assert.ok(item[field] !== undefined && item[field] !== '', `${item.id} 缺必带字段 ${field}`);
    }
  }
});
