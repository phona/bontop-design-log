/**
 * Issue #98 二阶段 Stage 2：verify-rules 全文件扫——直读声明 x/z 的静默跳过一并收口。
 *
 * 打地鼠根因（PR #229 前三轮）：同一模式——读家具声明 x/z、无值即 `continue`——
 * 散落在 `scripts/verify/rules/verify-rules.ts` 的多个消费方里，clearance 修一处、
 * Codex 下一轮又在 furnitureItems（bounds/existence）找到下一处。本轮一次扫清：
 * 家具位置一律取 `buildPlacementIndexes` 的 mountHosts（与 3D/DXF/点位解算同源），
 * 有 id 解不出即报 error（fail-closed）；无 id 的 count-only/type-only 沿用跳过。
 * “解算失败已在上面报 error”两处注释（bounds/proximity 的 a 侧）各有守卫测试证明
 * 其为真；吊顶 b 侧匹配上却无位置的改为 fail-closed。
 *
 * 本文件端到端驱动真实的 verify-rules 脚本：在 config 沙箱里改声明后跑
 * `tsx scripts/verify/rules/verify-rules.ts`，断言输出。沙箱只拷 config/（脚本
 * 与 ProjectCatalog 只读 config/ 下的文件），不碰工作树。
 *
 * 注入方式（PR #229 复审后改）：沙箱声明一律按稳定对象 id 结构化查找、改字段，
 * 不做 YAML 文本精确匹配、不读当前 offset 数值——R6 合法改偏移后测试不受影响。
 * 注入值（offset.z、along 等）为测试选定值，断言的是规则对注入状态的输出；
 * 期望坐标从注入后的声明推导，不钉真实工程的历史数值。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { load as loadYaml, dump as dumpYaml } from 'js-yaml';

const repoRoot = process.cwd();
const tsxCli = join(repoRoot, 'node_modules/tsx/dist/cli.mjs');
const verifyRulesScript = join(repoRoot, 'scripts/verify/rules/verify-rules.ts');

type YamlDoc = Record<string, any>;

function makeSandbox(): string {
  const sandbox = mkdtempSync(join(tmpdir(), 'stage2-rules-sweep-'));
  cpSync(join(repoRoot, 'config'), join(sandbox, 'config'), { recursive: true });
  return sandbox;
}

function loadYamlFile(path: string): any {
  return loadYaml(readFileSync(path, 'utf8'));
}

function saveYamlFile(path: string, doc: unknown): void {
  writeFileSync(path, dumpYaml(doc));
}

/** 沙箱 house.yaml：按稳定对象 id 找家具声明（结构化查找，不依赖 YAML 文本）。 */
function furnishingById(doc: YamlDoc, id: string): YamlDoc {
  const furnishings = (doc.furnishings ?? {}) as Record<string, unknown>;
  for (const items of Object.values(furnishings)) {
    if (!Array.isArray(items)) continue;
    const item = items.find((i) => (i as YamlDoc)?.id === id) as YamlDoc | undefined;
    if (item) return item;
  }
  throw new Error(`house.yaml 中找不到家具 ${id}`);
}

function loadHouseYaml(sandbox: string): { path: string; doc: YamlDoc } {
  const path = join(sandbox, 'config/house.yaml');
  return { path, doc: loadYamlFile(path) as YamlDoc };
}

/** 把沙发 anchor offset.z 设为测试选定值（与当前配置的 R6 偏移无关）。 */
function setSofaOffsetZ(sandbox: string, z: number): void {
  const { path, doc } = loadHouseYaml(sandbox);
  const sofa = furnishingById(doc, 'ld.sofa_3seat');
  assert.equal(sofa.anchor?.source, 'furniture', '沙发须为 anchor 形式');
  assert.equal(sofa.anchor?.id, 'ld.tv_65', '沙发须锚定电视基准');
  assert.ok(sofa.anchor?.offset, '沙发 anchor 须有 offset');
  sofa.anchor.offset.z = z;
  saveYamlFile(path, doc);
}

/** 沙箱列表型配置文件（electrical.yaml / ceiling.yaml）：按稳定对象 id 找条目。 */
function listItemById(sandbox: string, relPath: string, id: string): { path: string; items: YamlDoc[]; item: YamlDoc } {
  const path = join(sandbox, relPath);
  const items = loadYamlFile(path) as YamlDoc[];
  assert.ok(Array.isArray(items), `${relPath} 应为顶层列表`);
  const item = items.find((i) => i?.id === id) as YamlDoc | undefined;
  assert.ok(item, `${relPath} 中找不到 ${id}`);
  return { path, items, item };
}

/** 跑真实 verify-rules 脚本（cwd=沙箱），返回合并输出与退出码。 */
function runVerifyRules(sandbox: string): { status: number; output: string } {
  const r = spawnSync(process.execPath, [tsxCli, verifyRulesScript], {
    cwd: sandbox,
    encoding: 'utf8',
    timeout: 120000,
  });
  return { status: r.status ?? -1, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

describe('Stage 2：verify-rules 直读 x/z 的静默跳过一次收口', () => {
  it('bounds 正例：anchor 沙发移出房间时 bounds 告警', () => {
    const sandbox = makeSandbox();
    try {
      // 注入 offset.z=+2.30（测试选定值）：沙发解算位 z = 电视 z + 2.30，超出客餐厅南界。
      // 期望坐标从注入后的声明推导（电视基准位 + 当前 x 偏移 + 注入 z），不钉 R6 待裁定值。
      // 2026-12-11 roam3 评审：电视北移 0.30m（z 8.00→7.70）后，旧注入 +2.00 只把沙发推到
      // z=9.70，落在 bounds 容差内（客餐厅 AABB 南缘 9.68 + tolerance 0.05 = 9.73）不再越界；
      // 注入值 2.00→2.30，沙发仍落在旧绝对位 z=10.00（越界 0.27m），规则本身未动。
      const { path, doc } = loadHouseYaml(sandbox);
      const sofa = furnishingById(doc, 'ld.sofa_3seat');
      const tv = furnishingById(doc, 'ld.tv_65');
      assert.ok(typeof tv.x === 'number' && typeof tv.z === 'number', '电视基准须有绝对坐标');
      assert.ok(typeof sofa.anchor?.offset?.x === 'number', '沙发 anchor 须有 x 偏移');
      const expectedX = tv.x + sofa.anchor.offset.x;
      const expectedZ = tv.z + 2.30;
      sofa.anchor.offset.z = 2.30;
      saveYamlFile(path, doc);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '沙发越界时 verify-rules 必须非零退出');
      const m = output.match(/\[bounds\] furniture\/living_dining\/sofa_3seat: \(([\d.]+),([\d.]+)\) 超出 living_dining 范围/);
      assert.ok(m, 'anchor 沙发移出房间后 bounds 必须按解算位置告警');
      assert.ok(Math.abs(parseFloat(m[1]) - expectedX) <= 0.005, `bounds 告警 x 应为解算位 ${expectedX}，实为 ${m[1]}`);
      assert.ok(Math.abs(parseFloat(m[2]) - expectedZ) <= 0.005, `bounds 告警 z 应为解算位 ${expectedZ}，实为 ${m[2]}`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('existence 正例：anchor 家具落入不存在的房间时 existence 告警', () => {
    const sandbox = makeSandbox();
    try {
      // 结构化追加一个不存在的房间，放一件 anchor 沙发副本（合成条目，偏移为测试选定值）。
      const { path, doc } = loadHouseYaml(sandbox);
      (doc.furnishings as YamlDoc).no_such_room = [
        { type: 'sofa_3seat', id: 'ld.sofa_test', anchor: { source: 'furniture', id: 'ld.tv_65', offset: { x: 3.58, z: -0.30 } }, rotation: 270, support: { kind: 'floor' } },
      ];
      saveYamlFile(path, doc);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '家具有不存在的房间时 verify-rules 必须非零退出');
      assert.match(output, /\[existence\] furniture\/no_such_room\/sofa_3seat: room "no_such_room" 不在 model-geometry 中/,
        'anchor 家具落入不存在的房间后 existence 必须告警');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('proximity b 侧正例：移动电视架远离插座时邻近告警', () => {
    const sandbox = makeSandbox();
    try {
      // 电视架南移 1.60m（测试选定值，z 8.00→9.60）：解算位距电视插座 >1.5m。
      // 2026-12-10 半去客厅化：b 侧由西墙低柜改指移动电视架本体 ld.tv_65（绝对坐标，直接改 z）。
      // 距离期望值不钉死具体数值——插座侧位置来自真实配置，断言只验规则按解算位置告警且距离超阈。
      const { path, doc } = loadHouseYaml(sandbox);
      const tv = furnishingById(doc, 'ld.tv_65');
      tv.z += 1.60;
      saveYamlFile(path, doc);
      const { output } = runVerifyRules(sandbox);
      const m = output.match(/\[proximity\] tv_socket_to_stand: sock_living_tv ↔ living_dining\/tv_65_mobile_stand 距离 ([\d.]+)m \(>1\.5m\)/);
      assert.ok(m, '移动电视架远离插座后 proximity b 侧必须按解算位置告警');
      assert.ok(parseFloat(m[1]) > 1.5, `邻近距离应 >1.5m，实为 ${m[1]}m`);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('反例：anchor 家具宿主不存在时 [furniture] 定位失败显形，不静默跳过', () => {
    const sandbox = makeSandbox();
    try {
      const { path, doc } = loadHouseYaml(sandbox);
      const sofa = furnishingById(doc, 'ld.sofa_3seat');
      sofa.anchor.id = 'ld.tv_65_missing';
      saveYamlFile(path, doc);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '定位失败时 verify-rules 必须非零退出');
      assert.match(output, /\[furniture\] living_dining\/sofa_3seat \(ld\.sofa_3seat\): 定位解算失败/,
        '有 id 家具解不出位置时 furnitureItems 必须显形诊断，不得静默跳过');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('守卫：点位解算失败时 [placement] 先报 error——bounds/proximity 的跳过有上游诊断', () => {
    const sandbox = makeSandbox();
    try {
      // 电视插座沿墙值改为 99（测试选定值，超出墙段）：点位解算失败。
      const { path, items, item } = listItemById(sandbox, 'config/electrical.yaml', 'sock_living_tv');
      item.along = 99;
      saveYamlFile(path, items);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '点位解算失败时 verify-rules 必须非零退出');
      assert.match(output, /\[placement\] electrical\/sock_living_tv: 定位解算失败/,
        '点位解不出位置时 prologue 必须先报 [placement] error，bounds/proximity 的跳过才有据可依');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('吊顶 b 侧反例：匹配上的内机无平面位置时 proximity 报 error，不静默过滤', () => {
    const sandbox = makeSandbox();
    try {
      // 删主卧内机 x/z：结构化删字段，不依赖声明文本。
      const { path, items, item } = listItemById(sandbox, 'config/model/envelope/ceiling.yaml', 'ac_master');
      delete item.x;
      delete item.z;
      saveYamlFile(path, items);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '内机缺平面位置时 verify-rules 必须非零退出');
      assert.match(output, /\[proximity\] ac_socket_to_unit: ceiling\/ac_master 缺少平面位置，无法参与邻近校验/,
        '匹配上的吊顶条目无位置时 proximity 必须显形 error，不得静默过滤');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('对照：真实配置无 [furniture] 定位失败、无沙发 bounds 告警、电视邻近告警为真阳性', () => {
    const sandbox = makeSandbox();
    try {
      const { status, output } = runVerifyRules(sandbox);
      assert.equal(status, 0, '真实配置 verify-rules 应通过');
      assert.doesNotMatch(output, /\[furniture\].*定位解算失败/,
        '真实配置不得有家具定位失败');
      assert.doesNotMatch(output, /\[bounds\] furniture\/living_dining\/sofa_3seat/,
        '真实配置的沙发不得误报 bounds');
      // 2026-12-11 电视东移版：电视架停东墙 (12.75,7.70)，专用插座 sock_living_tv 仍在西墙，
      // 距离 5.43m——本告警是真阳性（东墙专用电视插座 + 网口待定的提醒），不再断言“不得出现”；
      // 改钉距离 5.43m，电视/插座再动须同步改（见 verify-rules.yaml tv_socket_to_stand 注释）。
      const m = output.match(/\[proximity\] tv_socket_to_stand: sock_living_tv ↔ living_dining\/tv_65_mobile_stand 距离 ([\d.]+)m \(>1\.5m\)/);
      assert.ok(m, '电视东移后 tv_socket_to_stand 真阳性告警必须出现');
      assert.equal(m[1], '5.43', `邻近距离应为 5.43m，实为 ${m[1]}m`);
      assert.doesNotMatch(output, /\[proximity\] ac_socket_to_unit.*缺少平面位置/,
        '真实配置的内机不得误报缺位置');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

/**
 * 铝扣板饰面（buckle_panel.color / gloss）：业主 2026-12-05 裁定厨卫三区统一哑光白。
 * 格式是单个分区自己能守住的事（逐区报）；「三区一致」是分区之间的关系，单看一个分区
 * 看不出来——只能 verifier 执法，这里端到端驱动真实脚本。
 */
describe('铝扣板饰面：格式校验与跨分区一致', () => {
  it('对照：真实配置三区同款哑光白，不报 ceiling_buckle_finish_consistent', () => {
    const sandbox = makeSandbox();
    try {
      const { status, output } = runVerifyRules(sandbox);
      assert.equal(status, 0, '真实配置 verify-rules 应通过');
      assert.doesNotMatch(output, /ceiling_buckle_finish_consistent/,
        '三区同款时不得误报不一致');
      assert.doesNotMatch(output, /\[ceiling_buckle_panel\]/,
        '真实配置的饰面声明格式应全部合法');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('反例：一个分区改成亮光 → ceiling_buckle_finish_consistent 报 error 并点名每个分区', () => {
    const sandbox = makeSandbox();
    try {
      const { path, items, item } = listItemById(sandbox, 'config/model/envelope/ceiling.yaml', 'ceiling_guest_bath');
      item.buckle_panel = { module: 0.3, color: '#ffffff', gloss: 'gloss' };
      saveYamlFile(path, items);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '饰面不一致时 verify-rules 必须非零退出');
      assert.match(output, /\[ceiling_buckle_finish_consistent\][^\n]*ceiling\/ceiling_guest_bath=gloss #ffffff/,
        '不一致时必须点名被改的分区');
      assert.match(output, /\[ceiling_buckle_finish_consistent\][^\n]*ceiling\/ceiling_kitchen=matte #f2f2ef/,
        '不一致时必须同时点名作为基准的分区，读者才知道改回去是什么');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('反例：gloss 不在枚举 / color 不是 #rrggbb / 只声明一半 → 逐区报格式 error', () => {
    const sandbox = makeSandbox();
    try {
      const { path, items } = listItemById(sandbox, 'config/model/envelope/ceiling.yaml', 'ceiling_guest_bath');
      items.find((i) => i?.id === 'ceiling_guest_bath')!.buckle_panel = { module: 0.3, color: '#f2f2ef', gloss: 'shiny' };
      items.find((i) => i?.id === 'ceiling_kitchen')!.buckle_panel = { module: 0.3, color: 'white', gloss: 'matte' };
      items.find((i) => i?.id === 'ceiling_master_bath')!.buckle_panel = { module: 0.3, color: '#f2f2ef' };
      saveYamlFile(path, items);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '饰面格式错误时 verify-rules 必须非零退出');
      assert.match(output, /\[ceiling_buckle_panel\] ceiling\/ceiling_guest_bath: gloss "shiny" is not one of matte \/ satin \/ gloss/);
      assert.match(output, /\[ceiling_buckle_panel\] ceiling\/ceiling_kitchen: color must be #rrggbb/);
      assert.match(output, /\[ceiling_buckle_panel\] ceiling\/ceiling_master_bath: color 与 gloss 必须同时声明/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('反例：整个删掉一个分区的 color/gloss → 报「必须声明饰面」，不静默回到渲染占位色', () => {
    const sandbox = makeSandbox();
    try {
      const { path, items, item } = listItemById(sandbox, 'config/model/envelope/ceiling.yaml', 'ceiling_guest_bath');
      item.buckle_panel = { module: 0.3 };
      saveYamlFile(path, items);
      const { status, output } = runVerifyRules(sandbox);
      assert.notEqual(status, 0, '铝扣板分区缺饰面声明时 verify-rules 必须非零退出');
      assert.match(output, /\[ceiling_buckle_panel\] ceiling\/ceiling_guest_bath: 铝扣板分区必须声明饰面 color 与 gloss/,
        '缺声明必须点名——否则渲染静默回退占位色、一致断言也不再比较它');
      assert.doesNotMatch(output, /ceiling_buckle_finish_consistent/,
        '剩下两区可比且一致时不得误报不一致：缺口由「必须声明」那条点名');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
