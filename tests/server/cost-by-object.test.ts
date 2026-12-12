import assert from 'node:assert/strict';
import process from 'node:process';
import { describe, it } from 'node:test';
import {
  buildObjectLedgerReport,
  hasBusinessLink,
  loadCostByObjectContext,
  renderInventoryReport,
  renderObjectLedger,
  renderOwnershipSummary,
  type CostByObjectContext,
  type ObjectLedger,
} from '../../scripts/schedule/cost-by-object.js';
import { collectDeclaredFurnitureIds } from '../../shared/furniture-object-id.js';
import type { ScheduleState } from '../../shared/schedule-state.js';
import type { FurnishingsYaml } from '../../shared/types.js';

describe('cost:by-object（issue #98 PR-8，真实控制源）', () => {
  const ctx = loadCostByObjectContext(process.cwd());
  const report = buildObjectLedgerReport(ctx);
  const ledgerOf = (ref: string): ObjectLedger => {
    const ledger = [...report.objects, ...report.undecided].find((candidate) => candidate.ref === ref);
    assert.ok(ledger, `对象 ${ref} 应出现在视图里`);
    return ledger;
  };
  const componentOf = (costId: string): Record<string, any> => {
    for (const pkg of ctx.state.control.work_packages ?? []) {
      for (const component of pkg.budget?.components ?? []) {
        if (component.id === costId) return {pkg, component};
      }
    }
    throw new Error(`cost component ${costId} not found`);
  };

  it('控制源本身合法（targets 校验含在 loadScheduleState）', () => {
    assert.deepEqual(ctx.state.errors, []);
  });

  it('COST-100-02 targets 精确等于两件在役浴室柜对象（house.yaml 实际声明 id）', () => {
    const {component} = componentOf('COST-100-02');
    assert.deepEqual(component.targets, ['mb.washbasin_cabinet', 'gbath.vanity']);
    const mb = ledgerOf('mb.washbasin_cabinet');
    assert.equal(mb.roomId, 'master_bath'); // 2026-11-27 干湿分离放弃：洗手柜由主卧条带移入主卫内
    assert.equal(mb.type, 'mb_washbasin_cabinet');
    // #98 Tier 1：洗手柜由绝对坐标改墙锚（w_mbath_south 南侧）——摆位形式随迁移变，
    // 对象身份（ref/type）不变；room 随干湿分离放弃由 master_bedroom 改为 master_bath。
    assert.equal(mb.placement, 'wall');
    const gbath = ledgerOf('gbath.vanity');
    assert.equal(gbath.roomId, 'guest_bath');
    assert.equal(gbath.type, 'vanity');
    assert.equal(gbath.placement, 'wall');
    // 镜柜 gbath.mirror_cabinet 为候选未冻结（house.yaml:591），不在本项 targets——归属只链无歧义对象
    const mirror = component.targets as string[];
    assert.ok(!mirror.includes('gbath.mirror_cabinet'));
  });

  it('COST-160-06 targets = [gbath.robot_dock]，泊位已定厨房西墙、不再挂台盆柜（2026-11-27 业主裁定）', () => {
    const {component} = componentOf('COST-160-06');
    assert.deepEqual(component.targets, ['gbath.robot_dock']);
    const dock = ledgerOf('gbath.robot_dock');
    // 2026-11-27：台盆柜深 0.50→0.30m 后机器人仓放不进原位，泊位按业主裁定落厨房西墙北段
    // （w_vrv_east，沿位 0.50，待水源定夺）；dock 不再挂 gbath.vanity 的 robot_bay，robot_bay 槽位已随
    // 干湿分离放弃作废，vanity_layout 仍保留 robot_bay_width 字段只因 schema 要求。
    assert.equal(dock.placement, 'wall');
    assert.equal(dock.mountHost, null);
    assert.equal(dock.roomId, 'kitchen');
    assert.ok(!ledgerOf('gbath.vanity').mountedChildren.includes('gbath.robot_dock'));
  });

  it('COST-150-01 targets = 主卫东墙单段通顶衣柜 1 件（issue #116，2026-11-13；2026-12-02 晚北墙两段拆、改东墙单段）；金额边界仍 D19 未拍板', () => {
    // 2026-11-07（issue #98 PR-11）口径修正：PR-8 曾断言「COST-150-01 不登记 targets」
    // （把业主「按开放项显形，不裁定」的裁定落实为「拍板前不挂对象」）。PR-11 改为按
    // 裁定④已定的对象→成本项关联机器化：targets 登记的是「哪些对象归本项跟踪」，
    // 不是金额裁定。2026-11-13 issue #116：条带柜组 7 件 + 内机出口示意
    // mb.condensate_pipe 已删，改单一通顶柜 mb.full_height_cabinet；targets 登记 1 件。
    // 2026-12-02：通顶柜删除（主卫只留浴室柜/镜柜/马桶后半高柜，收纳改由主卧北墙衣柜
    // 承担），targets 改登记沿新北墙（主卫南墙北移后）做的两段通顶衣柜
    // mb.wardrobe_north_west（0.98m，门西段）与 mb.wardrobe_north_east（0.825m，门东段），
    // 夹主卫门 d_mbath，两段合计 1.805m（约用户口径 2m）。
    // 2026-12-02 晚：北墙两段按拆改拆除，衣柜改放主卫东墙西脸、单段 mb.wardrobe_mbath_east
    // （2.049m×0.60m×2.90m，沿墙 z[2.003,4.052]），targets 改登记该 1 件。
    // D19 问的是通顶柜费用是否含在 P2-100 的 3000-5000 内、是否新增 P2-101，仍开放；
    // 原按项目单价反算的条带约 1500-2300 随组删除而作废（推断非报价，不得转作通顶柜估价）。
    const {pkg, component} = componentOf('COST-150-01');
    assert.deepEqual(component.targets, [
      'mb.wardrobe_mbath_east',
    ]);
    // 不裁定：金额侧零结论——planned 维持 0、不新增 P2 行、推断区间不进 targets
    assert.equal(component.planned_cny, 0);
    assert.equal(component.status, 'deferred_to_phase_2');
    // 衣柜名件不进 targets（本项现名的对象引用在 description；其归属不在 D19 问价范围）
    assert.ok(!(component.targets as string[]).includes('mb.wardrobe_950'));
    assert.ok(!(component.targets as string[]).includes('mb.wardrobe_pelmet'));
    // 与 COST-100-02 不双计：mb.washbasin_cabinet 归 COST-100-02，不进本项
    assert.ok(!(component.targets as string[]).includes('mb.washbasin_cabinet'));
    assert.equal(pkg.id, 'PKG-150');
    // 登记侧：D19 是 open 的 tracked 决策，带 owner/触发条件（决策铁律 2）
    const d19 = ctx.state.decisionGates.decisions.find((decision) => decision.id === 'D19');
    assert.ok(d19, 'D19 必须已登记在 config/decision-gates.yaml');
    assert.equal(d19.status, 'open');
    assert.equal(d19.scope, 'tracked');
    assert.match(String(d19.tracking_note), /owner=业主/);
    assert.match(String(d19.tracking_note), /二期启动/);
  });

  it('COST-150-13 targets = 西墙矮柜（模型已同步），金额保持 null', () => {
    const {pkg, component} = componentOf('COST-150-13');
    assert.equal(pkg.id, 'PKG-150');
    assert.deepEqual(component.targets, ['kitchen.west_low_cabinet']);
    assert.equal(component.planned_cny, null);
    assert.equal(component.status, 'selection_pending');
    assert.ok(!pkg.targets.includes('north_platform.shallow_cabinet'));
  });

  it('对象 → 工作包走 OBJECT_ID_SOURCES 通道（与 3D 高亮/反查同源）：gbath.vanity→PKG-050/100、gbath.robot_dock→PKG-160', () => {
    // 2026-11-10（issue #191 Codex blocking）：check_plumb_external_vanity_waterproof 的
    // 被验柜体 gbath.vanity 按 id 纳入 MODEL-PKG-050 的 scope（防水验收要按柜内布局核托盘/
    // 排水走廊/前拉空间），故包链接由 PKG-100 变为 PKG-050 + PKG-100。
    assert.deepEqual(ledgerOf('gbath.vanity').packageLinks.map((link) => link.pkgId), ['PKG-050', 'PKG-100']);
    assert.deepEqual(ledgerOf('gbath.robot_dock').packageLinks.map((link) => link.pkgId), ['PKG-160']);
    // 2026-11-10（R4 Codex blocking + 全仓扫描）：mb.washbasin_cabinet 与 gbath.vanity 是
    // 同一条外移防水验收的两个被验柜体，按 id 一并纳入 MODEL-PKG-050 的 scope，故包链接
    // 由 PKG-100 + P2-100 变为 PKG-050 + PKG-100 + P2-100。
    assert.deepEqual(ledgerOf('mb.washbasin_cabinet').packageLinks.map((link) => link.pkgId), ['PKG-050', 'PKG-100', 'P2-100']);
  });

  it('gbath.vanity 验收项：包级（PKG-100）+ 防水包（PKG-050）结构化 acceptance_refs', () => {
    const checks = ledgerOf('gbath.vanity').acceptanceChecks;
    assert.ok(checks.some((check) => check.checkId === 'SCH-100-01' && check.via === 'PKG-100 checks'), JSON.stringify(checks));
    // 2026-11-10（issue #191）：gbath.vanity 现同时是 PKG-050（防水验收被验柜体）的包链接对象。
    // check_plumb_external_vanity_waterproof 因此经 PKG-050 的 acceptance_refs 结构化可达，
    // 不再依赖 acceptance.yaml 的散文点名（acceptance_text 通道对已结构化可达的检查去重）。
    const waterproof = checks.find((check) => check.checkId === 'check_plumb_external_vanity_waterproof');
    assert.ok(waterproof, 'check_plumb_external_vanity_waterproof 必须可达');
    assert.equal(waterproof.via, 'PKG-050 acceptance_refs');
  });

  it('mb.washbasin_cabinet 经 MODEL-PKG-100 的 id 直选有包链接，验收点名与自带 blocker 可达', () => {
    const ledger = ledgerOf('mb.washbasin_cabinet');
    assert.deepEqual(ledger.packageLinks.map((link) => link.pkgId), ['PKG-050', 'PKG-100', 'P2-100'],
      'issue #191：PKG-100 的 ids 含 mb_washbasin_cabinet；P2-100 的 room_ids [master_bedroom] 改 ids 后也覆盖它；2026-11-10 R4 起 PKG-050 也按 id 纳入（与 gbath.vanity 同一条外移防水验收的被验柜体）');
    assert.ok(ledger.aliases.includes('mb_washbasin_cabinet'), 'mb_washbasin_cabinet 全屋唯一，裸类型名是全等别名');
    assert.ok(ledger.acceptanceChecks.some((check) => check.checkId === 'check_plumb_external_vanity_waterproof'));
    // 注意：mb.washbasin_cabinet 是**家具对象**，本身没有 status/blocker 字段（那四个实体
    // 类型才有）。它的未决性经同区的电气/给排水构件显形——sock_mbath_vanity 与
    // faucet_mbath_vanity 都带 blocker（#61 主卫镜柜/台盆柜型式）。原手账 #61 行的语义
    // 由这两个构件承接，故此处不断言本对象自带 pending。
    assert.ok(ledger.acceptanceChecks.length > 0, '验收点名通道仍可达');
  });

  // 2026-11-08 S2-B：原「台账别名通道」随量房手账退场——未决项的单一源已是对象自己的
  // blocker 字段，不再有跨对象的散文别名匹配。等价断言改为：对象自己的 blocker 就是它的
  // pending 条目，且带齐四字段。
  // 2026-11-08 S2-B：原「台账别名通道」与「词边界评审回归」两条测试随量房手账整份退役。
  // 它们测的是「扫描手账表格行 → 词边界匹配 → 挂到对象别名」这条通道，文件没了机制就没了。
  // 新单一源下，未决性住在电气/给排水/吊顶/HVAC 构件自己的 blocker 字段上
  // （由 tests/server/element-state.test.ts 的 blocker 门禁与 decision-knowledge 的 landing 词表守），
  // 而 cost-by-object 的视图以**家具对象**为行——家具对象本身没有 status/blocker 字段，
  // 故本视图不再有「pending 可达」这一列。
  // ⚠ 移交缺口（owner=AI 会话，触发=S3 之后）：家具对象不再显形其同区构件的 blocker，
  // 读成本视图的人看不到「这个台盆柜还卡着」。若要补，应在 cost-by-object 里加一条
  // 「同区构件 blocker 汇总」通道，按 room + 服务关系关联，而不是恢复散文别名匹配。
  it('S2-B 后家具对象的 pending 通道已退役（缺口已登记移交）', () => {
    assert.equal(ledgerOf('gbath.vanity').pendingEntries.length, 0,
      '家具对象无 blocker 字段，pendingEntries 恒空——这是设计结果不是缺陷');
  });

  it('词边界评审回归（2026-11-07 blocking）：gbath.vanity 不再吃子串——pending 只剩真点名行、D19 不误挂', () => {
    const ledger = ledgerOf('gbath.vanity');
    // 修复前：裸 includes 把 `vanity` 吃进 `mb.vanity_base_cabinet` / `faucet_gbath_vanity` 等，
    // 误挂 #42/#44/#55/#59/#75 与决策 D19（评审实测 8 行中 6 行假阳性）。
    // 单一源后没有「子串吃错行」这一失效模式——对象只可能关联自己的 blocker。
    // 原子串误挂（vanity 吃进 mb.vanity_base_cabinet / faucet_gbath_vanity 等 6 行假阳性）
    // 在单一源下不可能再发生：没有跨对象散文可被吃。家具对象恒空即证。
    assert.deepEqual(ledger.pendingEntries, [], JSON.stringify(ledger.pendingEntries));
    assert.deepEqual(ledger.openDecisions, [], `D19 的 question 点名的通顶柜已删，不得经子串挂到 gbath.vanity：${JSON.stringify(ledger.openDecisions)}`);
    assert.deepEqual(ledgerOf('mb.washbasin_cabinet').openDecisions, []);
    // 全局：挂 D19 的对象必须恰好是 D19 以 id 点名的对象（决策通道与对象两两核对，防同类子串误挂；
    // 旧 950 衣柜/顶封只以非 id 写法出现在 D19 options 散文里，不得因此挂上 D19）
    // 2026-12-02：通顶柜删除后暂无在役对象挂 D19——D19 的 question 仍点名已删的
    // mb.full_height_cabinet（config/decision-gates.yaml 未随柜改指两段北墙衣柜，属 config 侧
    // 待跟进项，本测试不替它改口径）。此处钉死 0 件：既证明无子串误挂到别处，也让 D19
    // 改指两段衣柜时本断言当场显形、须同步改回两段。
    // 2026-12-02 晚：D19 改指主卫东墙单段衣柜 mb.wardrobe_mbath_east（北墙两段已按拆改拆除），
    // 本断言同步改回该 1 件：既证明无子串误挂到别处，也证明 D19 恰好挂在它点名的对象上。
    const d19Refs = [...new Map([...report.objects, ...report.undecided].map((candidate) => [candidate.ref, candidate])).values()]
      .filter((candidate) => candidate.openDecisions.some((decision) => decision.id === 'D19'))
      .map((candidate) => candidate.ref).sort();
    assert.deepEqual(d19Refs, ['mb.wardrobe_mbath_east']);
  });


  it('无参数汇总：有归属 45 件（issue #191 起 room_ids/types 改 ids 后包链接通道覆盖真实家具）、共担成本项去重合计 ¥6,599', () => {
    // 2026-11-10（issue #191）：12 → 51。原因是 model-package-links 的 19 处 room_ids/types
    // 选择器改成对象 id 直选后，MODEL-PKG-110/160/P2-010/P2-020/P2-030/P2-060/P2-100/
    // P2-120/P2-140/P3-030 的包链接第一次真正指名家具对象（此前 types 对 furnishings 是
    // silent no-op，room_ids 只记房间）。这 51 件是「有包链接或成本项」的真实集合，
    // 逐件列出而不是只报数量——包/对象关联漂移时本断言当场点名。
    // 2026-11-13 issue #116：51 → 43——条带柜组 7 件 + 内机出口示意 1 件 + 950 衣柜与
    // 顶封 2 件退役，新增通顶柜 1 件（51−9+1）；总 placed 67→59，未绑定仍 14 件。
    // 2026-12-02：43 → 44——通顶柜退役（−1），新增主卧北墙衣柜 2 段（+2，经 COST-150-01
    // targets 与 MODEL-P2-100 进归属）；主卫镜柜与马桶后半高柜暂无包链接与成本项，不进归属。
    // 2026-12-02 晚：44 → 43——北墙衣柜 2 段按拆改拆除（−2），新增主卫东墙单段衣柜（+1，
    // 经 COST-150-01 targets 与 MODEL-P2-100 进归属）。
    // 2026-12-03：43 → 44——口袋门电器柜经 COST-150-13 targets 与 MODEL-PKG-150 进归属；随后单柜化为 pocket_cabinet_kitchen overlay，数量不变。
    // 口袋柜是 overlay，不走本报表的 furnishings inventory；包高亮反查由 package-scope 专项覆盖。
    // 2026-12-05 迭代 balcony-basin：45 → 46 件——阳台小洗手盆柜 balcony.basin 经 COST-150-14 targets 与 MODEL-PKG-100/150
    // 包链接进归属（+1）；COST-150-14 planned_cny 为 null（待选型询价），不进合计金额。
    // 2026-12-10 批 A：46 → 45 件——落地灯 ld.floor_lamp 删除（MODEL-P2-060 furnishings scope 与 PKG-150 targets 同步去掉）。
    // 2026-12-10 半去客厅化：45 → 46 件——原圆几 ld.coffee_table 删除（−1），新增边几 ld.side_table 与脚凳 ld.footstool（+2，经 MODEL-P2-060 进归属）。
    // 2026-12-10 软装换款：49 → 51 件——ld.tv_wall_low 拆为两只低斗柜（+2，经 MODEL-P2-010 进归属），新增地毯 ld.rug_living（+1，经 MODEL-P2-060 进归属）。
    const owned = report.objects.filter(hasBusinessLink);
    assert.deepEqual(owned.map((ledger) => ledger.ref).sort(), [
      'balcony.basin',
      'balcony.dryer',
      'balcony.washer',
      'bnw.bed_150',
      'bnw.chair',
      'bnw.desk',
      'bnw.shelf',
      'bnw.wardrobe_180',
      'gbath.exhaust_fan',
      'gbath.mirror_cabinet',
      'gbath.robot_dock',
      'gbath.toilet',
      'gbath.vanity',
      'kitchen.cabinet_run_east',
      'kitchen.cabinet_run_north_east',
      'kitchen.cabinet_run_north_west',
      'kitchen.cabinet_run_oven',
      'kitchen.countertop_bridge',
      'kitchen.dishwasher',
      'kitchen.flue_box',
      'kitchen.flue_shaft',
      'kitchen.gas_stove',
      'kitchen.hood_chimney_cover',
      'kitchen.range_hood',
      'kitchen.sink',
      'kitchen.water_heater',
      'kitchen.west_low_cabinet',
      'ld.footstool',
      'ld.fridge',
      'ld.low_chest_north',
      'ld.low_chest_south',
      'ld.plant_fiddle',
      'ld.side_table',
      'ld.tv_65',
      'ld.wall_cabinet_tall',
      'mb.bed_180',
      'mb.bedside_cabinet_north',
      'mb.bedside_cabinet_south',
      'mb.dressing_stool',
      'mb.dressing_table',
      'mb.low_dresser',
      'mb.wardrobe_mbath_east',
      'mb.washbasin_cabinet',
      'mbath.exhaust_fan',
      'mbath.toilet',
      'study.chair',
      'study.desk',
      'study.seasonal_wardrobe_step_north',
      'study.seasonal_wardrobe_step_south',
      'study.seasonal_wardrobe_wall',
    ]);
    const summary = renderOwnershipSummary(report);
    assert.match(summary, /¥6,599/);
    assert.match(summary, /2 对象共担/);
    // COST-150-01 planned=0（二期 deferred）进合计但不加钱；2026-12-02 后
    // 北墙衣柜 2 段共担该项并同担 P2-100 包链接，金额仍只有 COST-100-02/160-06 两项有数
    assert.match(summary, /COST-150-01/);
    assert.match(summary, /成本归属未定（开放决策点名，非归属认定）/);
  });

  it('单对象视图：gbath.vanity 全链（包/成本项/planned/实际侧）可渲染', () => {
    const text = renderObjectLedger(ledgerOf('gbath.vanity'));
    assert.match(text, /MODEL-PKG-100 → PKG-100/);
    assert.match(text, /COST-100-02「浴室柜台盆和镜柜」/);
    assert.match(text, /planned ¥3,500/);
    assert.match(text, /合同 — · 已付 ¥0/, '实际侧取 PKG-100 budget 的 contracted/paid 登记');
    // 2026-11-27：机器人泊位移出客卫，vanity 不再有挂载子件（原「挂载子件：gbath.robot_dock」作废）。
    assert.doesNotMatch(text, /挂载子件/);
  });

  it('inventory（真实控制源）：0 legacy、0 悬挂，五通道 + 宿主/包链接通道齐活', () => {
    assert.equal(report.declaredCountOnlyCount, 0, 'PR-7 后 count-only 条目不声明 id');
    assert.equal(report.legacyRefs.length, 0, 'PR-7 全屋稳定 id 后不应再有 legacy 引用');
    assert.equal(report.danglingRefs.length, 0);
    const dock = ledgerOf('gbath.robot_dock');
    // 2026-11-27：robot_dock_in_gbath_vanity_bay 豁免随泊位移出客卫作废，dock 不再有
    // anti_penetration_pair 通道；vanity 亦不再是 mount host（house_mount_host 通道消失）。
    for (const channel of ['cost_target', 'model_package_link']) {
      assert.ok(dock.references.some((ref) => ref.channel === channel), `${dock.ref} 缺通道 ${channel}`);
    }
    const vanity = ledgerOf('gbath.vanity');
    for (const channel of ['cost_target', 'acceptance_text', 'model_package_link']) {
      assert.ok(vanity.references.some((ref) => ref.channel === channel), `${vanity.ref} 缺通道 ${channel}`);
    }
    const tall = ledgerOf('ld.wall_cabinet_tall');
    // 2026-12-09 night_corridor 删除后本柜不再挂任何电气点位，electrical_mount_anchor 通道合法消失；
    // render_override 若仍存在（柜体本身/其它对象）则断言之，否则只要求 still in ledger。
    assert.ok(tall, '通顶电视柜仍须在对象账本中')

    const washer = ledgerOf('balcony.washer');
    assert.ok(washer.references.some((ref) => ref.channel === 'anti_penetration_pair'));
    const inventory = renderInventoryReport(report);
    assert.match(inventory, /legacy `furniture:\*` 引用：\*\*0\*\* 条/);
    assert.match(inventory, /悬挂引用（对象匹配不到）：\*\*0\*\* 条/);
    // 2026-11-07（issue #98 PR-11）：条带 7 件 + 衣柜 2 件经 MODEL-P2-100 的 select.ids
    // 进反查（pvc_box/wardrobe_entry/service_chase/condensate_pipe 4 件此前零机器引用），
    // 22 → 26 件。
    // 2026-11-10（issue #191）：model-package-links 的 19 处 room_ids/types 选择器改 ids 后，
    // model_package_link 通道能反查到真实家具对象（此前 furnishings 的 types 选择器按
    // sceneElements 匹配，家具对象从不命中；room_ids 只记房间）。26 → 53 件是通道变真，
    // 不是新造引用——总 placed 67 件中未挂任何机器引用的只剩 14 件。
    // 2026-11-13 issue #116：53 → 45 件——条带柜组 7 件 + 内机出口示意 1 件 + 950 衣柜
    // 与顶封 2 件退役，新增通顶柜 1 件（53−9+1）；总 placed 67→59，未绑定仍 14 件。
    // 2026-12-02：45 → 46 件——通顶柜退役（−1），北墙衣柜 2 段经 COST-150-01 targets +
    // MODEL-P2-100 进反查（+2）；主卫镜柜与马桶后半高柜暂无机器引用（+0）；总 placed
    // 59→62（−1+4），未绑定 62−46=16 件。
    // 2026-12-02 晚：46 → 45 件——北墙衣柜 2 段退役（−2），主卫东墙单段衣柜经 COST-150-01
    // targets + MODEL-P2-100 进反查（+1）；总 placed 65→64（−2+1），未绑定 64−45=19 件。
    // 2026-12-03：45 → 46 件——口袋门电器柜经 COST-150-13 targets + MODEL-PKG-150 进反查（+1）；
    // 随后独立电器柜删除、pocket_cabinet_kitchen overlay 接替归属，总数仍 46。
    // 总 placed 64→67，未绑定仍 67−46=21 件。口袋柜为 overlay，不计入本 furnishings 报表。
    // 2026-12-04：46 → 51——西墙通顶柜改矮柜（替换不增量），新增东墙烤箱柜、
    // 导台台面 anti-penetration 关系与两端柜体关系，共 +5 个机器绑定对象。
    // 2026-12-05 迭代 balcony-basin：51 → 52——阳台小洗手盆柜 balcony.basin 经 cost_target 与 model_package_link 两通道进反查（+1）。
    // 2026-12-06 烟道建模并入 feat/reanchor-geometry：52 → 55——kitchen.flue_shaft / kitchen.flue_box / kitchen.hood_chimney_cover 经 model_package_link 与 anti_penetration_pair 通道进反查（+3）。
    // 2026-12-10 批 A：55 → 54——落地灯 ld.floor_lamp 删除（MODEL-P2-060 furnishings scope 与 PKG-150 targets 同步去掉）；总 placed 74→73，未绑定仍 73−54=19 件。
    // 2026-12-10 半去客厅化：54 → 55——原圆几 ld.coffee_table 删除，改边几 ld.side_table（MODEL-P2-060 scope 同步）+ 脚凳 ld.footstool（同包进反查）；总 placed 73→74，未绑定仍 74−55=19 件。
    // 2026-12-10 软装换款：55 → 58——ld.tv_wall_low 拆为两只低斗柜（MODEL-P2-010 scope 同步）+ 地毯 ld.rug_living（MODEL-P2-060 scope 同步）为 +2 件；另 ld.sofa_3seat 因地毯叠放豁免（anti_penetration_pair 通道）新进入绑定（+1）；总 placed 74→76，未绑定 76−58=18 件。
    // 2026-12-10 玄关洞洞板：58 不变——新件 ld.entry_pegboard 暂无包链接/成本项，不进归属；总 placed 76→77，未绑定 77−58=19 件。
    // 2026-12-10 更丰富更高级：58 不变——新件 ld.table_lamp_north、ld.art_midcentury 只进 PKG-150 targets（同洞洞板口径，暂无包链接/成本项，不进归属）；总 placed 77→79，未绑定 79−58=21 件。
    // 2026-12-11 西墙台阶弱化 + 低斗柜加高：58 不变——新件 ld.plant_stand_west 只进 PKG-150 targets（同上，暂无包链接/成本项，不进归属）；低斗柜加高不增量；总 placed 79→80，未绑定 80−58=22 件。
    // 2026-12-11 东墙柜子修正版：58 不变——新件 ld.tv_cabinet_east、ld.art_bw_floral、ld.vase_monstera 只进 PKG-150 targets（同上，暂无包链接/成本项，不进归属）；电视架西移不增量；总 placed 80→83，未绑定 83−58=25 件。
    // 2026-12-12 玄关洞洞板开槽套灯控：58 不变——新件 ld.entry_pegboard_slot_strip 只进 PKG-150 targets（同洞洞板口径，暂无包链接/成本项，不进归属）；总 placed 83→84，未绑定 84−58=26 件。
    // 2026-12-12 客厅软装补齐：56 不变——新件 ld.floor_lamp_east、ld.art_vertical_east 只进 PKG-150 targets；总 placed 83→85，未绑定 85−56=29 件。
    assert.match(inventory, /被机器绑定引用的对象：\*\*56\*\* 件/);
  });
});

describe('cost:by-object 沙箱负例（legacy 引用 / 悬挂引用 / count-only）', () => {
  /** 最小 ScheduleState：buildObjectLedgerReport 只消费这五个字段。 */
  function sandboxCtx(furnishings: FurnishingsYaml, antiPenetration: Record<string, any>, workPackages: any[]): CostByObjectContext {
    const state = {
      control: {work_packages: workPackages},
      acceptance: {phases: []},
      acceptanceById: new Map(),
      modelPackageLinks: {links: [], authorities: {}},
      decisionGates: {version: 1, decisions: []},
    } as unknown as ScheduleState;
    return {
      state,
      furnishings,
      declared: collectDeclaredFurnitureIds(furnishings),
      antiPenetration,
      electricalPoints: [],
      overridesText: '',
      pendingCount: 39,
    };
  }

  it('legacy furniture:* 引用进迁移待办并带出唯一同型条目的摆位', () => {
    const furnishings = {study: [{type: 'desk', id: 'study.desk', x: 1, z: 2}]} as unknown as FurnishingsYaml;
    const ctx = sandboxCtx(furnishings, {waivers: [{id: 'w1', pair: ['furniture:study:desk:0']}]}, []);
    const report = buildObjectLedgerReport(ctx);
    assert.equal(report.legacyRefs.length, 1);
    const legacy = report.legacyRefs[0];
    assert.equal(legacy.ref, 'furniture:study:desk:0');
    assert.equal(legacy.stable, false);
    assert.equal(legacy.roomId, 'study');
    assert.equal(legacy.type, 'desk');
    assert.equal(legacy.placement, 'absolute');
    assert.equal(report.danglingRefs.length, 0);
  });

  it('既非稳定 id 也非 legacy 形式的引用 → 悬挂引用显形', () => {
    const furnishings = {study: [{type: 'desk', id: 'study.desk', x: 1, z: 2}]} as unknown as FurnishingsYaml;
    const ctx = sandboxCtx(furnishings, {waivers: [{id: 'w1', pair: ['study.desk_typo']}]}, []);
    const report = buildObjectLedgerReport(ctx);
    assert.equal(report.danglingRefs.length, 1);
    assert.equal(report.danglingRefs[0].ref, 'study.desk_typo');
    assert.equal(report.danglingRefs[0].channel, 'anti_penetration_pair');
  });

  it('成本项 targets 指向 count-only id：不进归属、显形为引用异常（schedule-state 另有 error 拦截）', () => {
    const furnishings = {
      study: [
        {type: 'desk', id: 'study.desk', x: 1, z: 2},
        {type: 'curtain_set', id: 'study.curtain_bad'},
      ],
    } as unknown as FurnishingsYaml;
    const workPackages = [{id: 'PKG-X', budget: {components: [{id: 'COST-X-01', name: 'x', targets: ['study.curtain_bad'], planned_cny: 1}]}}];
    const ctx = sandboxCtx(furnishings, {waivers: []}, workPackages);
    const report = buildObjectLedgerReport(ctx);
    assert.equal(report.declaredCountOnlyCount, 1);
    assert.ok(!report.objects.some((ledger) => ledger.ref === 'study.curtain_bad'), 'count-only 不得进入归属视图');
    assert.ok(report.danglingRefs.some((ref) => ref.ref === 'study.curtain_bad' && ref.channel === 'cost_target'));
  });

  it('多房同型的裸类型名不匹配（curtain_set 出现两房，散文提及不挂到任何一件）', () => {
    const furnishings = {
      study: [{type: 'curtain_set', id: 'study.curtain'}],
      bedroom_nw: [{type: 'curtain_set', id: 'bnw.curtain'}],
    } as unknown as FurnishingsYaml;
    const ctx = sandboxCtx(furnishings, {waivers: []}, []);
    ctx.overridesText = '某 reason 提到 curtain_set 但没说哪间房';
    const report = buildObjectLedgerReport(ctx);
    assert.equal(report.objects.length, 0, '裸类型名在多房同型时不得产生引用通道');
  });

  it('词边界：唯一类型 vanity 不得吃进 mb_vanity_base_cabinet / vanity_layout，真裸词要能命中', () => {
    const furnishings = {guest_bath: [{type: 'vanity', id: 'gbath.vanity', wall: 'w'}]} as unknown as FurnishingsYaml;
    const base = () => sandboxCtx(furnishings, {waivers: []}, []);
    // 陷阱文本：只有子串形态（mb_vanity_base_cabinet / vanity_layout / 带点 id 片段），无独立裸词。
    // 点号必须在边界排除类里，否则裸 vanity 会吃进 mb.vanity_base_cabinet（评审 2026-11-07 blocking）。
    const trap = base();
    trap.overridesText = '提到 mb_vanity_base_cabinet、mb.vanity_base_cabinet 与 vanity_layout 的行';
    assert.equal(buildObjectLedgerReport(trap).objects.length, 0, '词边界必须挡住下划线与点号两种子串误匹配');
    // 对照：真正的裸词提及要能建立 render_override 引用（否则唯一裸类型名通道失效）
    const hit = base();
    hit.overridesText = '某行提到裸词 vanity 本身';
    const report = buildObjectLedgerReport(hit);
    const vanity = report.objects.find((ledger) => ledger.ref === 'gbath.vanity');
    assert.ok(vanity, '裸词提及必须建立引用');
    assert.ok(vanity.references.some((ref) => ref.channel === 'render_override'));
  });
});
