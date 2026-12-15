/**
 * 一期成本总表（硬装，含中央空调）——生成源。
 *
 * 为什么需要这张表：预算有正式总表（phase-1/budget.md + 计算器科目视图），成本没有。
 * 成本数字散在各包 estimated_need_cny、报价卡与计算器快照里，靠人誊抄拼表，已经造成
 * 严重误读（把科目视图的「承诺额」已定价小计当成硬装总价）。本模块把成本行逐行钉死
 * 到唯一权威来源，由 scripts/schedule/control.ts 在 render 时生成 phase-1/cost.md，
 * verify:schedule 用同一条流水线做时效校验（指纹 + 内容全等），禁止手改生成物。
 *
 * 业主口径（2026-10-23 裁定，违背即错）：
 *  1. 只列实际成本：planned_cny / 批准额不得作为任何一行的金额或垫数出现（本模块
 *     在计算上根本不读 planned_cny；测试以篡改 planned 全量不变断言防回归）。
 *  2. 硬装包含中央空调：hvac 池并入本表硬装板块，不拆开单列。
 *  3. 没有真实价格的行只标「未定价」、金额为 null，绝不按 0 计入合计；合计行固定
 *     写作「已知小计（不含未定价）」。
 *  4. 每行标注成色且不得拔高：已签约 / 报价卡实算 / 报价轮实算 / 定标目标 / 参考实付 /
 *     算量费率 / 候选价 / 定额暂估。推导在现有数据里追不到构成时，只许降格成色，
 *     不许编造拆解；构成分解与来源金额对不上时构建直接抛错（fail-closed），逼着先
 *     更新本映射表再出表。
 *  5. 小计必须分层（2026-10-23 评审 P1）：每行登记核实层级（tier）——已核实 =
 *     金额已锁定（签约）或由生效数据源完整实算（生效报价卡全行计价、无待报价行），
 *     且无未决去重/待报价标记；其余未锁价等级（封顶价、预算池、候选价、定标目标、
 *     参考实付、定额暂估，以及带未关闭 dedup 的实算行）一律暂估。汇总分三行呈现：
 *     已核实小计 + 暂估小计 = 已知合计；已知合计不得被表述为已核实成本。
 *     层级不是静态标签（2026-10-23 复核）：tier = verified 的行必须登记
 *     verifiedBasis 并过 assertVerifiedTierBasis 守卫。守卫查的是实际凭据、
 *     不是 control.yaml 的自报字段（2026-10-23 复审续）：合同行除断言
 *     contracted_cny 与轮次 contract_ref/locked 状态齐备外，凭据走轮次上的
 *     contract 结构化登记块（2026-10-23 归档收口）：登记金额与 locked_cny、
 *     contracted_cny 三方一致、deal_status 为 signed、archive_paths 逐条
 *     实算 sha256 与登记钉死值一致，再按 contract_ref 回 config/hvac.yaml 的 commercial.evidence（S2-C 起；原回 docs/decisions/ 的 DEC 章节）
 *     核对 DEC 章节存在、含正向成交表述且登记金额在章节中锚定到总价
 *     表述——金额的权威值只认登记，DEC 只作总价锚定核对、不作辖域提
 *     取（旧辖域提取整套已退役：从散文抠金额先后被子串误配、分项冒
 *     充、双总价歧义等形态逐轮攻破，根因在方法本身；第一轮的纯在场
 *     核对又被同章分项金额绕过，第二轮起改锚总价语义）；
 *     报价卡行除断言生效卡 status ∈ 锁定类（contracted/locked；baseline/
 *     candidate/quoted 不许）外，还按卡 id 回 config/mep-quotes.yaml 原卡
 *     核对 status 与登记一致、承包商名与 quoted_at 非空。来源状态变未决即
 *     生成抛错。水电行即因此降层：生效卡 owner_baseline_40 是业主口径基线
 *     （status: baseline、费率多为 public_reference），且 COST-040-15 的
 *     interface_pending 未关闭，两点都写在该行 tierReason 里。
 *
 * ── 数据源映射裁定（每行唯一来源 + 防双算理由）────────────────────────────
 *  中央空调 36,000 ← control.yaml PKG-030 budget.contracted_cny（已转合同，
 *    QR-2026-10-03-24 locked_cny 与 contract 登记块 amount_cny 同值、
 *    contract_ref DEC-2026-10-04-R1、原件归档 contracts/2026-10-03/）。
 *    计算器 hvac 科目的 36,000 是同一笔钱的镜像，不另计。
 *  拆改 7,059 ← PKG-020 description 的同户型半包实付锚（拆砌人工 6,000 + 物业垃圾
 *    清运 1,059，程序从原文解析、解析不到即抛错）。科目 demolition 无计价行；
 *    QR-2026-10-03-01 的 3,000 是候选目标，不是价格，不采用。
 *  水电 ← compareMepQuotes 生效卡总额（shared/mep-takeoff.ts 算量 ×
 *    config/mep-quotes.yaml 生效卡单价，与 scripts/project/mep-takeoff.ts 同一条路）。
 *    科目 water_electric 的 6,218（人工一口价 5,000 + 候选 1,218）是同范围的旧科目
 *    口径，且其候选里混着热水器（属家电包）与开关插座占位价，不采用。
 *    层级只入暂估：生效卡是业主基线（baseline）而非锁价，且 COST-040-15 的
 *    施工界面未书面划清（interface_pending）——见该行 tierReason 与层级守卫。
 *  防水人工 366 ← 计算器科目 waterproof 的 actual。经核：该科目 verified/candidate/
 *    manual/auto 全为 0，366 纯粹是 computeLabor 的防水人工——base.json 费率 20 元/㎡ ×
 *    needs_waterproof 房间面积 18.2814 ㎡（2026-11-16 量价算法审计 D2：resolved 面积，
 *    主卫圆角扣 0.2146㎡；旧值 18.496㎡/¥370 为 bbox 口径）。（曾被误读为「材料候选价」，以数据为准纠正：
 *    未定价的是防水**材料**，不是人工。）金额虽为费率实算，但 QR-2026-10-03-03 的
 *    dedup_rule 明文「若瓦工 18,500 元预算池已含防水人工，最终报价必须去重」且未关闭，
 *    本行可能已含于泥瓦行内——去重关闭前只入暂估层（评审 P1）。
 *  泥瓦 45,091 ← PKG-060 estimated_need_cny（构成：QR-2026-10-03-04/05/06 的
 *    20,000 + 18,500 + 4,000 = 42,500，加 DEC-2026-10-16-TILE-01 终核的墙砖主材
 *    × 70 元/㎡；墙砖量 2026-10-23 DEC-2026-10-23-R04 后 37.0186 ㎡ ≈ 2,591（原 36.7236 ㎡ ≈ 2,571）；
 *    代码断言构成和 == need）。
 *    科目 masonry 的人工 + 地砖候选与本行同范围，不另计。
 *  美缝 4,500 ← hard_finish_quote_rounds 的 QR-2026-10-03-07 登记定额
 *    （DEC-2026-08-22 暂估入账、price_type candidate、文件自述「暂估非算量」），
 *    成色只能给「定额暂估」。金额**不**取 PKG-065/130 的 planned_cny（500 + 4,000
 *    是这笔定额按 DEC-2026-10-22-R03 拆进预算的镜像，读它即违反口径 1）；
 *    config/tile-comparison.yaml grout_model 的干区实算 2,308 只作交叉核对（R04 后干区 115.404 ㎡）
 *    （仅干区：湿区约 56 m 按米成本无估值，该核对不构成全屋 ≤ 定额的证明，
 *    推导文本已按此限定，防读者误读为全屋定额已被验证）。
 *  吊顶 18,000 ← PKG-070 estimated_need_cny（DEC-2026-10-05-R3 定标目标
 *    13,500 + 4,500，断言构成和）。科目 carpentry 的 1,714 是吊顶板面人工
 *    （40 元/㎡ × ceiling_zones），与本行同范围，不另计；窗帘盒人工在科目侧
 *    待报价显形，已含在定标目标口径内。
 *  涂装 9,357 ← 计算器科目 painting：actual（人工，paint-scope 实算面积 × base.json
 *    费率 25 元/㎡）+ candidateActual（latex_paint_01 候选材料）。PKG-080 无
 *    estimated_need，包侧没有第二个数，不构成双算。
 *  洁具已知 13,126 ← control 的 COST-100-01..05 known_cny 逐项汇总（当前
 *    4,826 + 3,500 + 1,300 + 2,600 + 900）；客卫三联动门另列未定价。
 *    estimated_need 14,026 仍作历史询价目标与构成断言，不作为本行金额。
 *    科目 sanitary 的 1,600 只是安装人工（200 元/件 × fixture_count），与本行同范围，不另计。
 *  橱柜 13,500 ← PKG-110 estimated_need_cny（构成 12,000 + 1,500，断言构成和）。
 *    科目 kitchen_cabinet 候选（cabinet + countertop 两 topic）与本行同范围，不另计。
 *  灯具 2,500 ← 计算器科目 lighting 的 candidateActual（lighting_01 选品候选价）。
 *    QR-2026-10-03-23 的 3,000 是询价目标、非价格，不采用。
 *  烟灶（油烟机）不设行（2026-10-23 复核 P2）：科目 range_hood 的候选价 1,200
 *    曾设为定价行，与本表范围自相矛盾——控制源将油烟机归家电包（PKG-160），
 *    本表口径明确排除家电。现只登记在文末防双算/范围外登记，不计入合计；
 *    其候选价在家电口径另行处理。
 *  未定价六项 ← 包侧未定价显形登记（PKG-005 物业手续 / PKG-050 防水材料 /
 *    PKG-090 室内门 / PKG-100 客卫三联动门 / PKG-125 开关面板 / PKG-135 踢脚线收边保洁）。科目 smart_home 的 2,000 是一口价占位选品、无逐项构成，
 *    不足以给 PKG-125 定价；switch_socket 候选 ¥18 同为占位价，均不采用。
 *
 * ── 覆盖检查（2026-10-23 评审 P2）：清单不许手写，漏项必须出不了表 ──────────
 *  生成时全量扫描 control.yaml 全部工作包的 budget.components 与
 *  hard_finish_quote_rounds 全部记录。凡「未决」条目，必须在本模块的覆盖登记里
 *  有且至少一处归属：(a) 某定价行的 coversItems（计入该行）；(b) 未定价/待核
 *  条目的 coversItems；(c) 不计价登记 excludedItems（带理由）。无归属或登记指向
 *  不存在的条目 → 构建抛错、verify 失败。归属是集合语义：同一条目可以同时属
 *  两个分类，但多重归属必须在 DUAL_ATTRIBUTIONS 显式声明并附理由（现声明
 *  COST-030-02、COST-030-07、COST-040-15、COST-100-05），未声明的多重归属或已腐烂的声明
 *  同样抛错；双归属上限为恰两个分类——同一条目出现在三个及以上分类必有
 *  重复计价或处置冲突，抛错。另有一道防重复计价：同一条目被两条不同定价行
 *  同时计入（同属 counted 分类、集合语义下看不见）必须抛错并点名两条行。
 *  覆盖计数按分类如实呈现、三类之和 = 未决总数 + 双归属数。本表范围外包
 *  （design_preparation / curtains / furniture / appliances 池）的组件按包登记
 *  排除理由，不逐项进本表。
 *  未决分类（按 control.yaml 实际数据摸全，代码内 assertCoverage 注释同步）：
 *  组件 status 除已决白名单 {ownership_resolved, deferred_to_phase_2,
 *  excluded_to_phase_2} 外全部按未决处理——含 *_pending / pending_* /
 *  duplication_check_required / alignment_required / candidate 等，未知新 status
 *  默认未决（fail-closed）；询价轮次 status ≠ locked 即未决（每条记录都带
 *  dedup_rule，记录未 locked 视为去重未关闭）。appliance_quote_register 属家电
 *  池、budget_reconciliation 无条目级状态，两者不在本表扫描内。
 *  miscellaneous 科目的 1,800（hardware_01 通用五金候选）与洁具行构成里的通用
 *    五金 1,500 同范围，不另计（防双算登记里显形）。
 * ────────────────────────────────────────────────────────────────────────
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { resolveCatalogPlumbingHeights } from '../../server/plumbing-height-context.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { RuleEngine } from '../../server/rule-engine.js';
import {
  BudgetCalculator,
  loadFloorRoomSplit,
  loadMasonryTakeoff,
  loadPaintScopeAreaByRoom,
  roomArea,
} from '../../server/budget-calculator.js';
import { loadPaintScopeInputs } from '../../server/paint-cost-comparison.js';
import {
  compareMepQuotes,
  loadMepQuotes,
  mepQuoteFallback,
  type MepQuoteComparison,
  type MepQuoteFallback,
  type MepQuoteRateKey,
} from '../../server/mep-quotes.js';
import {
  activeMasonryCard,
  loadMasonryQuotes,
  masonryQuoteFallback,
  masonrySpecSelection,
  nicheCosts,
  pipeBoxCosts,
  pipeBoxLaborPrices,
  pipeBoxMaterialPrices,
  resolveActiveMasonryRates,
  type MasonryResolvedRate,
} from '../../server/masonry-quotes.js';
import {
  computeMepTakeoff,
  type MepTakeoff,
  type MepTakeoffRules,
} from '../../shared/mep-takeoff.js';
import { SOURCES, sourceFile } from '../../shared/envelope-sources.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
// 2026-11-02（自装交互审批第一步）：两个合同归档核查函数下沉 shared/contract-archive.ts
// ——shared/schedule-state.ts 的数据层校验要用它们，shared/ 不得反向依赖 scripts/。
// 此处仅转发导出，保持既有 import 路径（control.ts 等）与行为不变。
import { contractArchivePathProblem, isValidCalendarDateText } from '../../shared/contract-archive.js';
export { contractArchivePathProblem, isValidCalendarDateText };
import type { BudgetCategory, CurrentScheme } from '../../shared/types.js';

type AnyRecord = Record<string, any>;

export const COST_SUMMARY_PATH = 'schedule/phase-1/cost.md';

/** 本表全部数据输入（指纹用；时效判定以 verify 时重算内容全等为准，此表决定报错时列哪些变更文件）。 */
export const COST_INPUT_PATHS: string[] = [
  'config/budget/base.json',
  'config/ceiling-quotes.yaml',
  // 2026-11-07（issue #98 S6）：吊顶与围护构件的文件清单取自来源注册表（S1 搬迁的落点），
  // 不再在本表手抄路径——这是第七张会随搬迁漂移的 file 表。
  ...SOURCES.ceiling.files,
  ...SOURCES.overlay.files,
  'config/design-rules.yaml',
  'config/electrical-topology.yaml',
  'config/electrical.yaml',
  'config/house.yaml',
  'config/hvac.yaml',
  'config/layout/model-geometry.yaml',
  'config/masonry-labor.yaml',
  'config/materials.yaml',
  'config/mep-hvac-coordination.yaml',
  'config/mep-labor.yaml',
  'config/mep-quotes.yaml',
  'config/mep-takeoff.yaml',
  'config/plumbing.yaml',
  'config/tile-comparison.yaml',
  'data/current-scheme.json',
  'schedule/phase-1/control.yaml',
].sort();

/** 核实层级：verified = 已锁定或完整实算且无未决去重/待报价；provisional = 暂估（未锁价等级）。 */
export type CostTier = 'verified' | 'provisional';

/**
 * 已核实层的来源凭据（层级守卫的断言对象，见 assertVerifiedTierBasis）：
 *  - contract：合同行——control.yaml 里该包 contracted_cny 存在，且对应询价轮次
 *    status = locked、locked_cny 与合同额一致、contract_ref 非空，并带 contract
 *    结构化登记块；凭据核验见 assertContractCredential（登记三方一致 + 归档
 *    原件哈希实算一致 + DEC 章节存在性/成交语义/登记金额在场）。
 *  - quote-card：报价卡行——生效卡 status 必须是锁定类（见
 *    LOCKED_QUOTE_CARD_STATUSES）；cardStatus 在构建时从比较结果原样捕获，
 *    不是登记处自填的字符串，且守卫会回原卡文件核对（见
 *    assertQuoteCardCredential）。
 */
export type VerifiedBasis =
  | { type: 'contract'; packageId: string; quoteRoundId: string }
  | { type: 'quote-card'; cardId: string; cardStatus: string };

/** 报价卡 status 的锁定类白名单（QuoteCardStatus 枚举）：contracted 才算锁定；baseline / candidate / quoted / rejected 一律不许支撑已核实层。另接受 locked（询价轮次口径）以防枚举扩展。 */
export const LOCKED_QUOTE_CARD_STATUSES: ReadonlySet<string> = new Set(['contracted', 'locked']);

/** DEC id 严格格式（AGENTS.md 口径）：DEC-YYYY-MM-DD-(三位序号 | R 序号）。 */
const DEC_ID_PATTERN = /^DEC-\d{4}-\d{2}-\d{2}-(?:\d{3}|R\d{1,3})$/;

/**
 * 按 DEC id 在指定目录的 md 中定位该决策的章节原文（生产路径已改读报价卡，本函数保留为 md 档案的章节定位工具；docs/decisions/ 已于 S3 退场）（从 `### <DEC id> …`
 * 标题行到下一个同级或更高级标题之前）。找不到返回 null。仓库现行 DEC 章节
 * 均为 ### 级标题；这里接受 ##–#### 级以防分卷调整。
 * 两道 fail-closed（自主扫描 G5/G6）：
 *  - decId 先按严格格式校验、再转义后拼进 RegExp——未校验未转义的原始拼
 *    接下，「R8|R7」式交替可劫持到别的章节、含括号的值会让 RegExp 构造抛
 *    裸 SyntaxError；非法 id 一律守卫式抛错点名，不进检索。
 *  - 全部匹配章节都收集：同 id 出现在 >1 处（跨文件或同文件两章）即章
 *    节歧义抛错并点名全部文件——旧实现首命中即返回，分卷重复时静默读
 *    错卷、用错凭据原文。
 * 2026-11-09 issue #98 S2：DEC 退役（业主裁定）后，**生产路径的合同凭据核验
 * 不再走本函数**（改读 config/hvac.yaml 的 commercial.evidence，见
 * findContractEvidence）。docs/decisions/ 已于 S3 整份退场，本函数因此**不设默认目录**：
 * `dir` 必填，调用方必须显式给出要检索的 md 目录（生产路径无调用，单测一律注入
 * 临时目录 fixture）。原文取用 git：`git show 8abfbe3b:docs/decisions/<file>.md`。
 */
export function findDecisionSection(decId: string, dir: string): { file: string; text: string } | null {
  if (!DEC_ID_PATTERN.test(decId)) {
    throw new Error(`cost summary: DEC id「${decId}」不符合严格格式 DEC-YYYY-MM-DD-(三位序号|R 序号）——contract_ref 只能是合法 DEC id，非法值不得拼进章节检索`);
  }
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return null;
  }
  const escapedId = decId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingPattern = new RegExp(`^#{2,4}\\s+${escapedId}(\\s|$)`);
  const matches: Array<{ file: string; text: string }> = [];
  for (const name of names) {
    const lines = readFileSync(`${dir}/${name}`, 'utf8').split('\n');
    for (let start = 0; start < lines.length; start += 1) {
      if (!headingPattern.test(lines[start])) continue;
      const level = (lines[start].match(/^#+/) as RegExpMatchArray)[0].length;
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i += 1) {
        const heading = lines[i].match(/^(#{1,6})\s/);
        if (heading && heading[1].length <= level) {
          end = i;
          break;
        }
      }
      matches.push({ file: `${dir}/${name}`, text: lines.slice(start, end).join('\n') });
    }
  }
  if (matches.length > 1) {
    throw new Error(`cost summary: DEC ${decId} 有 ${matches.length} 个同名章节（${matches.map((match) => match.file).join('、')}）——章节歧义，无法判定哪一卷是凭据原文，须先消歧（合并或改名）再生成`);
  }
  return matches[0] ?? null;
}

/**
 * 正向成交语义（自主扫描 G4）：旧检查 /(成交|签约|合同)/ 任中其一即过，
 * 「尚未签约…未成合同」的纯询价章节也能全过——否定式提及不算成交事实。
 * 改为正向成交表述集合：定标成交 / 成交事实 / 已签约 / 签订 / 签约方 /
 * 已成交，任一命中才算。实测覆盖（2026-10-23，docs/decisions 全部 271
 * 个 DEC 章节）：17 个章节命中旧正则但不命中本集合，逐一核对均为询价记
 * 录 / 合同外事项 / 否定式提及，无一是成交章节；现行唯一生产合同章节
 * DEC-2026-10-04-R1 同时命中定标成交、成交事实、签约方三项，通过有余量。
 * 2026-11-09 issue #98 S2：DEC 退役后本集合改用于**报价卡 evidence 的总价陈述**
 * （config/hvac.yaml 的 commercial.evidence）——成交语义的落点从 DEC 章节换成
 * 报价卡，函数本身（正向集合 + 否定屏蔽）不变，仍是 fail-closed。
 * 紧邻否定屏蔽（复审 P2-b）：正向集合是子串匹配，分不清「定标成交」与
 * 「并非定标成交」——后者也含「定标成交」。故逐个命中点查紧邻前文：关键
 * 词起点前最近 1–3 字以「并非 / 不是 / 尚未 / 没有 / 不日」结尾、或最后
 * 一字为「未 / 没 / 非 / 待 / 拟 / 将」，该命中视为被否定屏蔽、不计数；
 * 至少一个未被屏蔽的命中才算通过。「待 / 拟 / 将」是未然屏蔽（独立复审
 * F4）：「合同待签订 / 拟签订 / 将签订」里的签订尚未发生，与已签约是两
 * 回事，现行语料 0 处该写法、属防患。边界：裸「不」不入屏蔽集——「不改
 * 变定标成交事实」是正向陈述，纳入裸「不」会把这类句子误杀；只屏蔽紧
 * 邻的明确否定/未然形态。
 */
const AFFIRMATIVE_DEAL_PATTERN = /(?:定标成交|成交事实|已签约|签订|签约方|已成交)/g;

const DEAL_NEGATION_SUFFIXES = ['并非', '不是', '尚未', '没有', '不日'] as const;
const DEAL_NEGATION_TRAILING = new Set(['未', '没', '非', '待', '拟', '将']);

export function hasAffirmativeDealSemantics(sectionText: string): boolean {
  for (const match of sectionText.matchAll(AFFIRMATIVE_DEAL_PATTERN)) {
    const start = match.index ?? 0;
    const prefix = sectionText.slice(Math.max(0, start - 3), start);
    const shielded = DEAL_NEGATION_SUFFIXES.some((suffix) => prefix.endsWith(suffix))
      || (prefix.length > 0 && DEAL_NEGATION_TRAILING.has(prefix.slice(-1)));
    if (!shielded) return true;
  }
  return false;
}

/** 完整金额 token 在文本中的全部出现位置（起点下标，边界规则见下）。 */
function amountTokenOccurrences(sectionText: string, amountCny: number): number[] {
  const token = amountCny.toLocaleString('en-US');
  const starts: number[] = [];
  let index = sectionText.indexOf(token);
  while (index !== -1) {
    const before = index > 0 ? sectionText[index - 1] : '';
    const after = index + token.length < sectionText.length ? sectionText[index + token.length] : '';
    const afterNext = index + token.length + 1 < sectionText.length ? sectionText[index + token.length + 1] : '';
    const decimalTail = after === '.' && /[0-9]/.test(afterNext);
    if (!/[0-9,]/.test(before) && !/[0-9,]/.test(after) && !decimalTail) starts.push(index);
    index = sectionText.indexOf(token, index + 1);
  }
  return starts;
}

/**
 * 金额完整 token 在场（复审 P1 的基础件）：千分位写法（如 36,000）作为
 * 完整 token 出现——token 前后不得紧贴数字或逗号（紧贴即更长数字的一部
 * 分：136,000 中的 36,000、36,000,000 的首段都不算），token 后紧跟
 * 「.数字」也不算（36,000.5 是小数，不是 36,000；复审第二轮 P1 反例）。
 * 只认千分位写法：无千分位的裸数字（36000）不算，与 DEC 原文的书写口
 * 径一致。注意本函数只判「数在不在」，不判它是不是总价——把它单独当
 * 合同金额回锚已被复审第二轮否掉（同章分项金额同样在场），凭据核验走
 * 下面的 sectionAnchorsContractTotal；本函数是该锚定的在场前置（独立
 * 复审 F3：生产调用点即在此，不得再沦为只有测试引用的死导出）。
 */
export function sectionContainsAmountToken(sectionText: string, amountCny: number): boolean {
  return amountTokenOccurrences(sectionText, amountCny).length > 0;
}

/**
 * 合同总价语义关键词：关键词须与具体金额**位置对应**（见下方锚定函
 * 数），才算把该金额锚定为合同总价。裸「总价」不在集合内（第三轮
 * P1）：它是「分项总价 / 单项总价 / 外机总价」等子目总价的子串，子
 * 目价写成「分项总价：14,124」时同分句命中即误锚——明确关联合同总
 * 价的词只有合同总价 / 合同额 / 成交价 / 定标成交 / 整包含价 / 合计。
 */
const CONTRACT_TOTAL_KEYWORDS = ['合同总价', '合同额', '合计', '成交价', '定标成交', '整包含价'] as const;

/**
 * 关键词与金额之间的「连接段」白名单（第四轮 P1）：二者直接对应时，
 * 中间只可能有空白、冒号、系词与单位词（为/是/共/计/达/约/元/整/
 * 人民币/¥），且总长 ≤10 字。连接段里只要出现另一个金额、括号、
 * 逗号（含英文逗号）、「其中」等插入成分，对应关系即断裂——同句多
 * 金额时，总价词只对应与它直接相连的那一个金额。
 */
const ANCHOR_LINK_PATTERN = /^[\s：:为是共计达约元整人民币¥]{0,10}$/;

/**
 * 总价关键词的屏蔽词：关键词命中点前 10 字内出现任一屏蔽词，该命中按
 * 子目语义屏蔽、不计数（第三轮 P1，承 #13 第九轮「分项总价子类屏
 * 蔽」的口径）。堵的是「外机分项合计：14,124」「设备合计 14,124」
 * 这类子目合计借关键词锚定：合计前紧邻的部件/子目词说明这个合计是
 * 某个子目的合计，不是合同总价。代价如实：DEC 里写总价陈述时不得在
 * 关键词前紧邻部件名（如「设备与安装合计」会被屏蔽）——现行章节的
 * 三处锚点均不受影响，措辞规约写在这里即为契约。
 */
const TOTAL_ANCHOR_SHIELD_WORDS = ['分项', '单项', '小计', '子项', '分部', '外机', '内机', '安装', '辅材', '设备', '主机'] as const;

/**
 * 登记金额回锚 DEC 合同总价语义（复审第二轮 P1；第三、四轮再收紧）：
 * presence 核对不够——真实章节 DEC-2026-10-04-R1 同章并列外机分项
 * 14,124、安装 8,400 与合同合计 36,000，三方金额若被同步误改成
 * 14,124，旧 presence 检查会命中分项行放行。故回锚逐轮收紧为**位置
 * 对应**：金额以完整 token 出现，且与一个未被子目语义屏蔽的合同总
 * 价关键词**直接相连**——关键词在金额之前（「合同总价：36,000」）
 * 或之后（「36,000 为整包含价」），连接段只含空白/冒号/系词（见
 * ANCHOR_LINK_PATTERN）。历轮失效形态：第二轮「同分句有总价词」被
 * 第三轮以「外机分项总价：14,124 元。合同总价：36,000 元」复现——
 * 去裸「总价」+ 子目屏蔽后，第三轮口径又被第四轮以同句多金额复现：
 * 「合同总价36,000元（其中外机14,124元）」里两个金额同处一句、无分
 * 句隔断，分项价仍借总价词锚上；英文逗号分隔的同句写法同理。位置
 * 对应下，总价词只对应与它直接相连的金额：上句中 36,000 与「合同
 * 总价」连接段为空、成立；14,124 与关键词之间的连接段含另一个金额
 * 与括号插入，断裂、不成立。真实章节里 36,000 有三处锚点（标题
 * 「定标成交：36,000 元」、「合计 36,000 元」、「36,000 为整包含
 * 价」），14,124 与 8,400 锚不上。代价如实：总价陈述必须让关键词与
 * 金额直接相连，隔着括注写总价（如「合同总价（含税）36,000 元」）
 * 锚不上——现行章节无此写法，措辞规约写在这里即为契约。这不是已退
 * 役的辖域提取：不从散文抠金额、不做候选唯一性判定，金额权威值仍
 * 只认登记块；这里只问「登记金额在 DEC 里被合同总价词直接指称过没
 * 有」。
 */
export function sectionAnchorsContractTotal(sectionText: string, amountCny: number): boolean {
  if (!sectionContainsAmountToken(sectionText, amountCny)) return false;
  const tokenLength = amountCny.toLocaleString('en-US').length;
  const amountStarts = amountTokenOccurrences(sectionText, amountCny);
  for (const keyword of CONTRACT_TOTAL_KEYWORDS) {
    let keywordIndex = sectionText.indexOf(keyword);
    while (keywordIndex !== -1) {
      const prefix = sectionText.slice(Math.max(0, keywordIndex - 10), keywordIndex);
      if (!TOTAL_ANCHOR_SHIELD_WORDS.some((word) => prefix.includes(word))) {
        const keywordEnd = keywordIndex + keyword.length;
        for (const amountStart of amountStarts) {
          const amountEnd = amountStart + tokenLength;
          if (amountStart >= keywordEnd && ANCHOR_LINK_PATTERN.test(sectionText.slice(keywordEnd, amountStart))) return true;
          if (keywordIndex >= amountEnd && ANCHOR_LINK_PATTERN.test(sectionText.slice(amountEnd, keywordIndex))) return true;
        }
      }
      keywordIndex = sectionText.indexOf(keyword, keywordIndex + 1);
    }
  }
  return false;
}

/**
 * 章节内被锚定为合同总价的**全部不同金额**（独立复审 F2）：枚举章节
 * 里所有千分位金额 token，逐个过 sectionAnchorsContractTotal，收集锚
 * 定成立的不同值。用途是恢复随旧辖域提取器退役的双总价歧义检测：锚
 * 定检查本身只问「登记金额锚没锚上」，章节日后若多出第二个被锚定的
 * 总价（如补充协议改价后新旧总价并存），登记未变也会放行——歧义检
 * 测要求全章被锚定的不同金额恰为一个。现行 R1 章节三处锚点同为
 * 36,000，集合恒为 {36,000}。
 */
export function anchoredContractTotalAmounts(sectionText: string): number[] {
  const candidates = new Set<number>();
  for (const match of sectionText.matchAll(/[0-9]{1,3}(?:,[0-9]{3})+/g)) {
    candidates.add(Number(match[0].replace(/,/g, '')));
  }
  return [...candidates].filter((amount) => sectionAnchorsContractTotal(sectionText, amount)).sort((a, b) => a - b);
}

/**
 * 严格日历日期（YYYY-MM-DD 须为真实存在的日期）与合同归档路径核查已下沉
 * shared/contract-archive.ts（2026-11-02，自装交互审批第一步）：数据层校验
 * （shared/schedule-state.ts）与生成时核查（本模块）共用，两处同口径。上面
 * 已转发导出，import 路径不变。
 */

/** 报价卡 evidence 的合同专用扩展（与 shared/hvac-plans.ts 的 HvacPlanCommercial.evidence 同形）。 */
interface ContractEvidence {
  kind?: string;
  status?: string;
  source?: string;
  observed_at?: string;
  quote_status?: string;
  currency?: string;
  /** 分项报价原文（外机/安装等），与 contract_total_terms 一起供总价回锚与歧义检测。 */
  price_basis?: string;
  contract_total_cny?: number;
  contract_total_terms?: string;
  transcript_grade_limit?: string;
}

/** evidence 的定位信息（报错时点名文件，便于人跳过去改）。 */
interface LocatedContractEvidence extends ContractEvidence { file: string }

/**
 * 按 contract_ref（DEC 全引）在**报价卡**里定位合同成交语义的 evidence 结构
 * （2026-11-09 issue #98 S2）。
 *
 * 为什么换源：DEC 退役前，本核对回 git show 8abfbe3b:docs/decisions/05-hvac.md 的 DEC-2026-10-04-R1 章节
 * 散文找「成交表述 + 总价锚点」；S3 一删档这道 fail-closed 就 throw（设计文档 §6.1 停止
 * 条件 5）。业主裁定⑤「数据全上对象；代码只剩读对象 + 断言」+ S2 任务 3：成交语义改落
 * 报价卡 config/hvac.yaml 的 commercial.evidence（L2 价层本就是它的归属地），
 * evidence.kind 必须是 written_quote、contract_total_cny 显式登记合同总价、
 * contract_total_terms 是可供回锚的总价陈述原文、source 指回已归档原件。
 *
 * 两条 fail-closed：
 *  - 找不到 / 找到多条（同一 DEC 全引被两个方案的 evidence 引用）→ 返回 null 或抛错，
 *    调用方一律抛错，不许静默降级；
 *  - evidenceOverride 只供测试注入，生产路径不传、读真实 config/hvac.yaml。
 */
export function findContractEvidence(contractRef: string, override?: ContractEvidence & { file?: string }): LocatedContractEvidence | null {
  if (!DEC_ID_PATTERN.test(contractRef)) {
    throw new Error(`cost summary: contract_ref「${contractRef}」不符合严格格式 DEC-YYYY-MM-DD-(三位序号|R 序号）——合同引用只能是合法 DEC id，非法值不得拼进凭据检索`);
  }
  if (override !== undefined) {
    if (!override || typeof override !== 'object') return null;
    const kind = typeof override.kind === 'string' ? override.kind : undefined;
    if (!kind) return null;
    return { ...override, file: override.file ?? 'config/hvac.yaml' };
  }
  const doc = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as { plans?: Array<{ id?: string; commercial?: { decision_ref?: string; evidence?: ContractEvidence } }> };
  const plans = Array.isArray(doc.plans) ? doc.plans : [];
  const matched = plans.filter((plan) => plan?.commercial?.decision_ref === contractRef);
  if (matched.length === 0) return null;
  if (matched.length > 1) {
    throw new Error(`cost summary: contract_ref ${contractRef} 在 config/hvac.yaml 里被 ${matched.length} 个方案的 evidence 引用（${matched.map((plan) => plan.id ?? '?').join('、')}）——成交语义歧义，无法判定哪一份是凭据，须先消歧再生成`);
  }
  const evidence = matched[0].commercial?.evidence;
  if (!evidence || typeof evidence !== 'object') return null;
  return { ...evidence, file: `config/hvac.yaml#plans[${matched[0].id ?? '?'}].commercial.evidence` };
}

/** 把 evidence 里可供「成交语义 + 总价回锚」的文本拼成一段（顺序固定，措辞自由不影响判定）。 */
export function contractEvidenceText(evidence: ContractEvidence): string {
  return [
    evidence.contract_total_terms ?? '',
    evidence.price_basis ?? '',
    evidence.quote_status ?? '',
    evidence.transcript_grade_limit ?? '',
    evidence.status ?? '',
  ].filter((part) => part.trim().length > 0).join('\n');
}

/**
 * 合同凭据核验（2026-10-23 归档收口改口）：凭据 = 询价轮次记录上的 contract
 * 结构化登记块，金额的权威值只认登记，不再从 DEC 散文提取。旧实现按
 * contract_ref 回 DEC 章节、用总价关键词辖域正则从散文抠金额，先后被子串
 * 误配（6,000 ⊂ 36,000）、分项金额冒充（外机 14,124）、双总价歧义、身份
 * 否定绕过、同 id 伪造章节逐轮攻破——根因是「从散文抠金额」本身，补丁只
 * 能收窄攻击面。故辖域提取整套（extractGovernedTotalAmounts /
 * assertGovernedAmountsUnambiguous）退役，合同事实改走结构化单源：
 * control.yaml 的 contract 块（control.ts 已在数据层校验其金额与
 * locked_cny 一致、archive_paths 条目形态、signed_at 格式）。
 * 本核验在生成时再断言：
 *  ① contract 块存在（缺登记即无凭据）；
 *  ② 三方金额一致：contract.amount_cny == 轮次 locked_cny == 定价行
 *     contracted_cny——任一处被单独改动即抛错（前置断言已核 locked_cny ==
 *     contracted_cny，这里把登记值钉进同一等式）；
 *  ③ deal_status === 'signed'；
 *  ④ archive_paths 逐条 {path, sha256}（复审 P2-a；第二轮 P1 再收紧）：
 *     path 必须经 contractArchivePathProblem 核查合格——contracts/ 内
 *     的规范路径（.. / . 段与多余斜杠一律越界）、真实文件非空、非符号
 *     链接、realpath 不离开归档区；再实算 sha256 与登记钉死值比对。
 *     原件在原路径被换字节、登记指向归档区外文件、或用 ../ 与 symlink
 *     把区外文件冒充原件，一律抛错点名路径；
 *  ⑤ contract_ref 的 DEC 章节存在且含正向成交表述（紧邻否定屏蔽，见
 *     hasAffirmativeDealSemantics）；
 *  ⑥ 登记金额回锚 DEC 合同总价语义（复审 P1；第二至四轮逐轮收
 *     紧）：登记金额必须在该 DEC 章节中锚定到合同总价表述
 *     （sectionAnchorsContractTotal：完整 token 与合同总价/合同额/
 *     合计/成交价/定标成交/整包含价直接相连、仅隔空白/冒号/系词，
 *     且关键词命中未被分项等子目语义屏蔽；裸「总价」不入集合——它
 *     是分项总价的子串）。第一轮的纯在场核对（presence）已被否：
 *     同章分项金额同样在场；第二轮的同分句关键词被「分项总价」绕
 *     过（第三轮）；第三轮的同句口径又被同句多金额绕过（第四轮：
 *     总价与分项同句并列时分项借词锚上），故第四轮改位置对应。收
 *     紧后三方金额若被同步改错，只要报价卡 evidence 里的合同总价
 *     陈述没跟着改，⑥ 即抛错——金额不再只证登记自洽；总价陈述的
 *     措辞在关键词集合与连接段白名单内变化不影响结论。⑥ 附带双总价歧
 *     义检测（独立复审 F2，恢复随旧提取器退役的性质）：陈述内被锚
 *     定的不同金额（anchoredContractTotalAmounts）超过一个即抛
 *     错——补充协议改价后新旧总价并存时，登记金额仍能锚上也不放
 *     行，须先清理旧总价陈述或更新登记。
 *     2026-11-09 issue #98 S2：⑥ 的核对源从 DEC 章节（docs/decisions/
 *     的散文）改为报价卡 evidence 结构（config/hvac.yaml 的
 *     commercial.evidence）——DEC 退役后前者不存在，后者是 L2 价层
 *     里成交语义的归属地。fail-closed 语义不变：取不到值仍抛错，
 *     不许 `?? default`。新增一道 source 回归档区核对（见函数体末）。
 * 强度边界（如实）：守卫能拦「登记缺失、三方不一致、原件缺位或被替换、
 * 报价卡凭据消失、成交语义被否定句冒充、登记金额与总价陈述脱节、
 * 自称书面报价却指不回已归档原件」，拦不住「登记时就把假数同时写进
 * 登记块与 evidence、并按假原件重算登记哈希」——那一步的真实性靠登记
 * 时的人工复核（拿 contracts/ 归档原件与合同叙事逐项对）追溯，与
 * 「纸质合同不在机读范围」同级边界。
 * evidenceOverride 参数仅供测试注入，生产路径不传、读真实 config/hvac.yaml。
 */
function assertContractCredential(rowId: string, qr: AnyRecord, contracted: number, packageId: string, evidenceOverride?: ContractEvidence & { file?: string }): void {
  const contractRef = qr.contract_ref as string;
  const contract = qr.contract as AnyRecord | undefined;
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据缺失：询价轮次 ${qr.id ?? ''} 缺 contract 结构化登记块——已转合同的轮次必须登记 contract（amount_cny / deal_status / signed_at / includes / excludes / archive_paths），已核实层不成立`);
  }
  if (typeof contract.amount_cny !== 'number' || contract.amount_cny !== qr.locked_cny || contract.amount_cny !== contracted) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据金额对不上：contract.amount_cny=${contract.amount_cny}、轮次 locked_cny=${qr.locked_cny}、${packageId} contracted_cny=${contracted} 三方必须一致——登记金额被改动或与锁定/合同额脱节，已核实层不成立`);
  }
  if (contract.deal_status !== 'signed') {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据状态对不上：contract.deal_status=${contract.deal_status}，不是 signed——未登记为已签约，已核实层不成立`);
  }
  if (!Array.isArray(contract.archive_paths) || contract.archive_paths.length === 0) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据缺归档原件：contract.archive_paths 为空——合同原件必须归档于 contracts/ 并登记路径，已核实层不成立`);
  }
  for (const archiveEntry of contract.archive_paths) {
    if (typeof archiveEntry !== 'object' || archiveEntry === null || Array.isArray(archiveEntry)
      || typeof archiveEntry.path !== 'string' || typeof archiveEntry.sha256 !== 'string') {
      throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据归档登记形态不合格：contract.archive_paths 条目必须是 {path, sha256}（path 登记归档路径、sha256 为登记时钉死的原件字节哈希）——已核实层不成立`);
    }
    const archivePath = archiveEntry.path as string;
    const archiveProblem = contractArchivePathProblem(archivePath, process.cwd());
    if (archiveProblem) {
      throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据${archiveProblem}，已核实层不成立`);
    }
    const actualSha256 = createHash('sha256').update(readFileSync(archivePath)).digest('hex');
    if (actualSha256 !== archiveEntry.sha256) {
      throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据归档原件被替换：${archivePath} 实算 sha256=${actualSha256}，与登记钉死值 ${archiveEntry.sha256} 不符——原件字节与登记脱节，已核实层不成立`);
    }
  }
  const evidence = findContractEvidence(contractRef, evidenceOverride);
  if (!evidence) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据无从核验：contract_ref ${contractRef} 在报价卡（config/hvac.yaml 的 commercial.evidence）里解析不到对应条目——引用不存在，已核实层不成立`);
  }
  if (evidence.kind !== 'written_quote') {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据证据等级不够：${contractRef} 的 evidence.kind=${evidence.kind ?? '缺失'}，不是 written_quote——已核实层只认一级证据（施工方/商家的书面报价单，可签字、可追溯）；photo / owner_reported 一律不得支撑已核实层`);
  }
  if (evidence.contract_total_cny === undefined) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据缺合同总价登记：${contractRef} 的 evidence 没有 contract_total_cny——总价不是分项之和（外机 14,124 + 安装 8,400 = 22,524 ≠ 成交总额），必须显式登记，已核实层不成立`);
  }
  if (evidence.contract_total_cny !== contract.amount_cny) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据总价与登记金额脱节：evidence.contract_total_cny=${evidence.contract_total_cny}、contract.amount_cny=${contract.amount_cny}、轮次 locked_cny=${qr.locked_cny}、${packageId} contracted_cny=${contracted} 必须一致——任一处被单独改动即抛错，已核实层不成立`);
  }
  const evidenceText = contractEvidenceText(evidence);
  if (!evidenceText.trim()) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据缺总价陈述：${contractRef} 的 evidence 没有 contract_total_terms / price_basis / quote_status 任一文本——无陈述即无回锚对象，已核实层不成立`);
  }
  if (!hasAffirmativeDealSemantics(evidenceText)) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据语义对不上：${contractRef} 的 evidence 陈述（${evidence.file}）未见正向成交表述（定标成交 / 成交事实 / 已签约 / 签订 / 签约方 / 已成交）——只有「合同 / 签约」字样（含「尚未签约」「未成合同」式否定提及，或「并非定标成交」式紧邻否定屏蔽后的命中）不算成交凭据，该决策不是成交凭据`);
  }
  if (!sectionAnchorsContractTotal(evidenceText, contract.amount_cny)) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据金额与总价陈述脱节：登记金额 ${(contract.amount_cny as number).toLocaleString('en-US')} 未在 ${contractRef} 的 evidence 陈述（${evidence.file}）中锚定到合同总价表述（合同总价 / 合同额 / 合计 / 成交价 / 定标成交 / 整包含价须与金额直接相连、仅隔空白/冒号/系词，且命中未被分项等子目语义屏蔽）——陈述里只有分项金额同值（含写成「分项总价」的子目价、或与总价同句并列的括注金额）、或合同总价已被删改时同样判脱节，已核实层不成立`);
  }
  const anchoredAmounts = anchoredContractTotalAmounts(evidenceText);
  if (anchoredAmounts.length > 1) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据总价歧义：${contractRef} 的 evidence 陈述（${evidence.file}）中同时锚定了 ${anchoredAmounts.map((amount) => amount.toLocaleString('en-US')).join(' 与 ')} 两个以上不同的合同总价——出现第二个被总价词直接指称的金额（如补充协议改价后新旧总价并存）时，登记金额即使仍能锚上也不得放行，须先清理旧总价陈述或更新登记，已核实层不成立`);
  }
  // 总价陈述必须指回已归档原件：evidence.source 若不落在 contract.archive_paths 里，
  // 「书面报价」就只是一句自述文案（谁都能写 kind: written_quote）；原件路径上面已逐条
  // 实算 sha256 与登记钉死值比对，字节被替换即抛错。这条把「自称一级证据」接到「字节可验」。
  const sourcePath = typeof evidence.source === 'string' ? evidence.source : '';
  const archived = (contract.archive_paths as Array<{ path?: unknown }>)
    .some((entry) => entry && typeof entry.path === 'string' && entry.path === sourcePath);
  if (!archived) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据出处不在归档区：evidence.source「${sourcePath || '缺失'}」不是 contract.archive_paths 里登记的归档原件——总价陈述必须指回已按 sha256 钉死字节的原件，否则「书面报价」只是自述文案，已核实层不成立`);
  }
}

/**
 * 报价卡凭据核验（2026-10-23 复审续）：在 status 锁定类断言之外，按卡 id 回
 * config/mep-quotes.yaml 原卡（经 loadMepQuotes 的规范解析路径）核对：
 * ① 原卡存在；② 原卡 status 与登记处捕获的 cardStatus 一致（口径如实：
 * 生产路径上捕获值与原卡同出一文件、同一 parser，本检查实际防的是「捕
 * 获 / 注入两份数据的口径不一致」——捕获链将来若改走独立来源，该漂移
 * 检查自动生效；在那之前不得把它称作防生产漂移）；③ 承包商名
 *（contractor）非空；④ 报价日期（quoted_at）非空；
 * ⑤ 证据等级必须为 written_quote（正向强制，见下）；⑥ 费率来源不得为公开
 * 参考价（第二层，见下）；⑦ 被引用卡必须为文件的 active 卡（生效绑定，
 * 自主扫描 D4）；⑧ evidence.currency 若声明必须为 CNY（自主扫描 D5）；
 * ⑨ 费率行级 evidence 若存在必须同为 written_quote（复审 P2-c，见下）。
 * ⑤ 的来由（复审再续·凭据边界收紧）：早先版本只**拒**公开参考价来源——缺
 * 证据、或只有照片 / 业主转述的卡仍能过关，与证据分级口径不一致。
 * shared/quote-cards.ts 的 QuoteCardEvidenceKind 三级（photo /
 * owner_reported / written_quote）中，只有 written_quote（施工方/商家的书面
 * 报价单，可签字、可追溯）是一级证据、能放心比价，该系统自身的 comparable
 * 门禁同样以 `evidence.kind !== 'written_quote'` 判不可比。故本守卫正向强
 * 制：卡必须带结构化 evidence 且 kind === 'written_quote'，缺失或为 photo /
 * owner_reported 一律抛错点名。
 * ⑥ 费率来源：status=contracted 只证明登记状态，不证明费率是施工方真实报
 * 价——一张费率取自公开参考价的卡若被标成 contracted，公开参考价照样进已
 * 核实层。故逐行核验该卡 rates 的来源：任一行 scope_note 含
 * `public_reference` 标记、或行级 evidence.kind 为 public_reference 类，即
 * 视为公开参考价来源，抛错并点名行键（evidence.kind === 'written_quote' 的
 * 卡也过不了这一层）。两条如实边界（自主扫描 G7/G9）：(i) scope_note 的
 * public_reference 标记是卡作者的**自愿声明**——本检查只能拦已声明者，
 * 未声明的公开来源是数据纪律问题，不在守卫可核范围（与「纸质合同不在仓
 * 内」同级边界）；行级 evidence.kind 分支 2026-10-23 前因上游 parseRate
 * 静默丢弃行级 evidence 而在生产路径永假，现 parser 已同口径保留，且
 * kind='public_reference' 不在三级枚举内、会在解析期即被拒并点名行键，
 * 守卫侧判断保留为注入路径的第二道。(ii) evidence 的 status / source /
 * observed_at / quote_status 由 parser 透传、本守卫**不解读**（与上游
 * comparable 门禁同口径）——它们不构成凭据强度的一部分。
 * ⑨ 行级证据（复审 P2-c）：⑤ 的卡级 written_quote 只证明整卡带一份书面凭
 * 据，证明不了每一行费率都来自书面报价——某行自带 photo / owner_reported
 * 行级证据时，那一行就是照片判读 / 业主转述价；若只查卡级，这类行会逐行
 * 漏进已核实层。故逐行再查：行级 evidence 存在且 kind !== 'written_quote'
 * 一律抛错点名行键与 kind；无行级 evidence 的行沿用卡级凭据（现行生产卡
 * 的形态，不受影响）。行级 kind='public_reference' 不在三级枚举内、生产
 * 解析期即被拒，守卫侧由 ⑥ 的行级分支在注入路径兜住。
 * 作用域边界（如实）：本函数只在某行**声称已核实**（tier=verified 且凭据为
 * 报价卡）时被调用。现行 5 张 MEP 卡均无结构化 evidence 字段——按 ⑤，此后
 * 任何 MEP 卡在补登书面证据前**不得**支撑已核实层，这是刻意的 fail-closed；
 * 现行已核实行（签约空调）走合同凭据、不经本核验，不受影响；水电行在暂估
 * 层，生效卡 owner_baseline_40 不经本核验、其 public_reference 费率行不因
 * 此报错。强度边界：本守卫拦的是「凭据指向空卡/无名卡/状态漂移/证据等级
 * 不足/公开参考价冒充」，不证明报价的商业真实性本身。
 * 另一条边界（自主扫描 D4）：被引用卡「全行计价、无待报价行」的性质**不**
 * 在本守卫的断言范围——它由金额计算路径（computeActiveMepQuote 对生效卡
 * 的 total / pendingRows / 完整性断言）在出金额时保证；本守卫只核凭据本
 * 身（卡存在 / 状态 / 身份字段 / 生效绑定 / 证据等级 / 币种 / 费率来源）。
 * quotesFile 参数仅供测试注入合成卡文件；生产路径不传、走真实文件。
 */
function assertQuoteCardCredential(rowId: string, basis: { cardId: string; cardStatus: string }, quotesFile?: AnyRecord): void {
  const file = quotesFile ?? (loadMepQuotes() as unknown as AnyRecord);
  const card = ((file.quotes ?? []) as AnyRecord[]).find((quote) => quote.id === basis.cardId);
  if (card && card.status !== basis.cardStatus) {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据漂移：登记捕获的 ${basis.cardId} status=${basis.cardStatus}，与 config/mep-quotes.yaml 原卡 status=${card.status} 不一致——请重新生成捕获`);
  }
  if (!LOCKED_QUOTE_CARD_STATUSES.has(basis.cardStatus)) {
    throw new Error(`cost summary: 定价行 ${rowId} 声称已核实，但其依据的报价卡 ${basis.cardId} 的 status=${basis.cardStatus} 不是锁定类状态（仅 contracted/locked 可支撑已核实层；baseline/candidate/quoted/rejected 一律不许）——请把该行降为暂估层，或更换为锁定类生效卡`);
  }
  if (!card) {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据无从核验：config/mep-quotes.yaml 中找不到卡 ${basis.cardId}——凭据指向不存在的卡，已核实层不成立`);
  }
  if (typeof card.contractor !== 'string' || card.contractor.trim().length === 0) {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据不全：卡 ${basis.cardId} 在 config/mep-quotes.yaml 中缺承包商名（contractor）——无名报价不算凭据`);
  }
  if (typeof card.quoted_at !== 'string' || card.quoted_at.trim().length === 0) {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据不全：卡 ${basis.cardId} 在 config/mep-quotes.yaml 中缺报价日期（quoted_at）——无日期报价不算凭据`);
  }
  // ⑦ 生效卡绑定（自主扫描 D4）：被引用卡必须是文件里 active 的那张——引
  // 用一张非生效的 contracted 卡过守卫，等于让一张没在用的卡给已核实层
  // 背书。解析层（parseQuoteCards）保证 active 必在 quotes 内且恒有值；
  // 注入对象缺 active 视为未绑定，同样抛错。
  const activeCardId = (file as AnyRecord).active;
  if (activeCardId !== basis.cardId) {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据未绑定生效卡：引用的是 ${basis.cardId}，但报价文件当前 active 是 ${typeof activeCardId === 'string' ? activeCardId : '缺失'}——已核实层只能由生效卡支撑，请改引生效卡或先切换 active`);
  }
  // ⑤ 证据等级正向强制：已核实层只认一级证据 written_quote（书面报价单）；
  // 缺 evidence、或 kind 为 photo / owner_reported（照片判读 / 业主转述）一律
  // 不许——与 shared/quote-cards.ts 的证据分级及 comparable 门禁同口径。
  const cardEvidenceKind = (card.evidence as AnyRecord | undefined)?.kind;
  if (cardEvidenceKind !== 'written_quote') {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据证据不合格：卡 ${basis.cardId} 的 evidence.kind=${typeof cardEvidenceKind === 'string' ? cardEvidenceKind : '缺失'}，不是 written_quote（书面报价单）——照片判读（photo）/ 业主转述（owner_reported）/ 无证据的卡不得支撑已核实层，请补登书面证据或降为暂估层`);
  }
  // ⑧ 币种（自主扫描 D5）：evidence.currency 若声明必须为 CNY——本表金额
  // 一律按人民币入表，一张 USD 计价的 written_quote 卡不得静默按 ¥ 汇总。
  // 现行卡均无 evidence（已在 ⑤ 被拦下），本检查只在 evidence 存在且过
  // ⑤ 后生效。
  const cardCurrency = (card.evidence as AnyRecord | undefined)?.currency;
  if (cardCurrency !== undefined && cardCurrency !== 'CNY') {
    throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据币种不合格：卡 ${basis.cardId} 的 evidence.currency=${cardCurrency}，不是 CNY——外币报价不得静默按人民币入表，请换算登记或降为暂估层`);
  }
  // ⑥ 费率来源核验（第二层）：公开参考价（public_reference）不是施工方报价，
  // 哪怕卡被标成 contracted、且 evidence 为 written_quote 也不许据此声称已核
  // 实。逐行查 rates 的 scope_note 标记与行级 evidence.kind，命中即点名行键。
  // ⑨ 行级证据等级（复审 P2-c）：同一循环内再查行级 evidence.kind——存在且
  // 不是 written_quote（photo / owner_reported）即抛错点名行键与 kind；卡级
  // 书面证据不能替行级低等级证据背书。
  for (const [rateKey, rate] of Object.entries((card.rates ?? {}) as Record<string, AnyRecord>)) {
    const scopeNote = typeof rate?.scope_note === 'string' ? rate.scope_note : '';
    const rateEvidenceKind = (rate?.evidence as AnyRecord | undefined)?.kind;
    if (scopeNote.includes('public_reference') || rateEvidenceKind === 'public_reference') {
      throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据来源不合格：卡 ${basis.cardId} 的费率行 ${rateKey} 来源为公开参考价（public_reference）——公开参考价不是施工方报价，不得支撑已核实层，请把该行降为暂估层或更换为施工方报价卡`);
    }
    if (rateEvidenceKind !== undefined && rateEvidenceKind !== 'written_quote') {
      throw new Error(`cost summary: 定价行 ${rowId} 的报价卡凭据行级证据不合格：卡 ${basis.cardId} 的费率行 ${rateKey} 的 evidence.kind=${rateEvidenceKind}，不是 written_quote——照片判读（photo）/ 业主转述（owner_reported）级别的行级证据不得支撑已核实层（卡级书面证据不能替行级低等级证据背书），请把该行降为暂估层或补书面报价`);
    }
  }
}

/**
 * 层级守卫（2026-10-23 复核总评：层级不能是静态标记）：tier = verified 的行必须
 * 凭 verifiedBasis 过本断言——来源状态一旦变未决（生效卡被换成 baseline、
 * 合同额或 contract_ref 被删），生成直接抛错，而不是让旧层级静默通过。
 * 断言分两层：先对 control.yaml 内的字段一致性（合同额/轮次锁定/引用在位、
 * 卡状态锁定类），再核凭据本体（合同 → contract 登记块三方一致 + 归档原
 * 件存在 + 报价卡 evidence 的成交语义与总价回锚；报价卡 → 原卡字段），
 * 字段自报对不上凭据同样抛错。quotesFile / evidenceOverride 仅供测试注入。
 */
export function assertVerifiedTierBasis(rowId: string, basis: VerifiedBasis | undefined, control: AnyRecord, quotesFile?: AnyRecord, evidenceOverride?: ContractEvidence & { file?: string }): void {
  if (!basis) {
    throw new Error(`cost summary: 定价行 ${rowId} 声称已核实（tier=verified）但未登记来源凭据（verifiedBasis）——已核实层必须有可断言的锁定来源，请先在登记处补凭据或降为暂估层`);
  }
  if (basis.type === 'quote-card') {
    assertQuoteCardCredential(rowId, basis, quotesFile);
    return;
  }
  const pkg = pkgOf(control, basis.packageId);
  const contracted = pkg.budget?.contracted_cny;
  if (typeof contracted !== 'number' || contracted <= 0) {
    throw new Error(`cost summary: 定价行 ${rowId} 声称已核实（合同凭据），但 ${basis.packageId} 缺 contracted_cny——合同额不存在，已核实层不成立`);
  }
  const qr = qrOf(control, basis.quoteRoundId);
  if (typeof qr.contract_ref !== 'string' || qr.contract_ref.length === 0) {
    throw new Error(`cost summary: 定价行 ${rowId} 声称已核实（合同凭据），但询价轮次 ${basis.quoteRoundId} 缺 contract_ref——无合同引用，已核实层不成立`);
  }
  if (qr.status !== 'locked' || qr.locked_cny !== contracted) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据对不上：${basis.quoteRoundId} status=${qr.status}、locked_cny=${qr.locked_cny}，与 ${basis.packageId} contracted_cny=${contracted} 不一致`);
  }
  // 主体绑定（自主扫描 G8）：轮次记录自带 pkg_id（如 QR-2026-10-03-24 的
  // pkg_id: PKG-030）——登记的 packageId 必须与轮次自己声明的归属包一
  // 致；否则包 A 的合同轮次能给包 B 的行背书（金额碰巧相等时其余检查全
  // 过）。缺失同样不许。
  if (qr.pkg_id !== basis.packageId) {
    throw new Error(`cost summary: 定价行 ${rowId} 的合同凭据主体对不上：询价轮次 ${basis.quoteRoundId} 自带 pkg_id=${typeof qr.pkg_id === 'string' ? qr.pkg_id : '缺失'}，与登记的 packageId=${basis.packageId} 不一致——轮次归属与行归属不是同一个包，已核实层不成立`);
  }
  assertContractCredential(rowId, qr, contracted, basis.packageId, evidenceOverride);
}

export interface CostRow {
  id: string;
  name: string;
  packageIds: string[];
  /** null = 未定价：不进合计、不按 0 显示。 */
  amountCny: number | null;
  grade: string;
  derivation: string;
  /**
   * 核实层级与理由：定价行必须在登记处显式裁定（数据驱动，渲染层不临时判断），
   * buildCostSummary 对缺失 tier 的定价行直接抛错；未定价行不入层级，留空。
   */
  tier?: CostTier;
  tierReason?: string;
  /** 已核实层的来源凭据：tier = verified 的行必填，由 assertVerifiedTierBasis 在构建时断言（层级守卫）。 */
  verifiedBasis?: VerifiedBasis;
  /** 覆盖登记：本行金额显式计入的未决条目 id（组件 COST-* / 询价轮次 QR-*）。 */
  coversItems?: string[];
}

/**
 * 待核条目的**计入状态**（2026-10-23 复审 P2）：这条待核事项所涉金额是否已在
 * 已知合计里。注意它与覆盖归属（counted/pending/excluded 三类登记）是两个不同
 * 的轴：覆盖归属管「未决条目在哪登记」，计入状态管「这条事项的钱在不在合计
 * 里」——如 COST-030-02 覆盖上是双归属，其待核条目登记的却是合同**外**增量
 * （钱不在合计里，计入状态为 uncounted）；防水去重覆盖上是 pending 登记，
 * 其 ¥366 却已在定价行里（计入状态为 counted）。
 *  - counted：金额已计入定价行，本条待确认/划界/去重核对——**不得作为新费用
 *    再往总额加一次**；但结案不是「只关事项、金额不动」：核对坐实后须对已计
 *    金额做修正（去重坐实则把重复部分扣回、确认未含则补计），可增可减；
 *  - uncounted：金额未计入任何定价行；本类含或然项（触发才发生）、待业主
 *    裁定项与范围未定项，只有在确认纳入一期、实际发生、且未被其他定价行
 *    包含后才计入并增加总额，未触发/未纳入/范围缩减的则不计；
 *  - uncertain：是否已含于某合同/报价未定，以确认结果为准，确认前不预断增减。
 * 每条待核条目必填（assertPendingClassifications 在构建时断言，缺失/非法即
 * 抛错）——早先 cost.md 总述笼统称「待核取得价格后会增加总额」，与已计入条目
 * 自相矛盾、会引导读者重复加算，本分类就是来堵这个口子的。
 */
export type PendingCountedStatus = 'counted' | 'uncounted' | 'uncertain';

/** 计入状态的渲染标签（待核清单逐条在状态列明示，防读者按总述误加）。 */
export const PENDING_COUNTED_STATUS_LABELS: Record<PendingCountedStatus, string> = {
  counted: '已计入 · 待确认',
  uncounted: '未计入 · 待定价',
  uncertain: '待确认是否已含',
};

const PENDING_COUNTED_STATUSES: ReadonlySet<string> = new Set(['counted', 'uncounted', 'uncertain']);

/** 待核分类完整性（fail-closed）：每条待核条目必须已裁定计入状态，缺失或非法值即抛错——不许渲染层默认、不许新条目裸奔进清单。 */
export function assertPendingClassifications(entries: PendingEntry[]): void {
  for (const entry of entries) {
    if (!entry.countedStatus || !PENDING_COUNTED_STATUSES.has(entry.countedStatus)) {
      throw new Error(`cost summary: 待核条目 ${entry.id} 缺计入状态分类（countedStatus 必须为 counted / uncounted / uncertain 之一，实际 ${entry.countedStatus ?? '缺失'}）——请先按其注脚事实裁定：金额已在定价行内 = counted，未计入 = uncounted，是否已含未定 = uncertain`);
    }
  }
}

/** 待核清单条目（本条自身不作定价行；所涉金额是否已在合计内逐条以 countedStatus 标注）。 */
export interface PendingEntry {
  id: string;
  name: string;
  packageIds: string[];
  /** 渲染用状态标签：数据里的实际 status + 中文短注。 */
  statusLabel: string;
  note: string;
  /** 计入状态分类（必填，见 PendingCountedStatus）：本条所涉金额是否已在已知合计里。 */
  countedStatus: PendingCountedStatus;
  /** 本条目承接的未决条目 id（组件 / 询价轮次）。 */
  coversItems: string[];
}

/** 不计价登记：未决条目经裁定不进本表（带理由）。 */
export interface ExcludedItem {
  item: string;
  label: string;
  reason: string;
}

export interface CoverageReport {
  scannedComponentCount: number;
  scannedQuoteRoundCount: number;
  /** 强制归属的未决条目数（本表范围组件未决 + 询价轮次未 locked）。 */
  unresolvedItemCount: number;
  countedItemCount: number;
  pendingItemCount: number;
  excludedItemCount: number;
  /** 显式声明的双归属条目数：同一条目在两个分类里各计一次（已含在上面分类计数内），故三类计数之和 = 未决总数 + 双归属数。 */
  dualAttributedItemCount: number;
  dualAttributedItemIds: string[];
  /** 范围外包（设计准备/窗帘/家具/家电）的组件数，按包登记排除。 */
  outOfScopeComponentCount: number;
}

export interface ExcludedFigure {
  label: string;
  amountCny: number;
  reason: string;
}

export interface CostSummaryData {
  rows: CostRow[];
  unpriced: CostRow[];
  /** 待核条目（去重/合同包含/范围对齐等未关闭事项），与 unpriced 同表呈现，计入状态逐条标注（已计入项的金额在定价行内）。 */
  pendingChecks: PendingEntry[];
  /** 未决条目的不计价登记（带理由）。 */
  excludedItems: ExcludedItem[];
  coverage: CoverageReport;
  notSeparate: Array<{ name: string; packageIds: string[]; note: string }>;
  excluded: ExcludedFigure[];
  /** 已核实层小计（tier = verified 的行）。 */
  verifiedSubtotalCny: number;
  /** 暂估层小计（tier = provisional 的行）。 */
  provisionalSubtotalCny: number;
  /** 已知合计 = 已核实 + 暂估；只是已定价行之和，不得读作已核实成本。 */
  knownSubtotalCny: number;
}

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`;
const qty = (value: number, digits = 1) => {
  const text = value.toFixed(digits);
  return text.replace(/\.?0+$/, '') || '0';
};

function pkgOf(control: AnyRecord, id: string): AnyRecord {
  const pkg = (control.work_packages ?? []).find((item: AnyRecord) => item.id === id);
  if (!pkg) throw new Error(`cost summary: control.yaml 缺工作包 ${id}`);
  return pkg;
}

function qrOf(control: AnyRecord, id: string): AnyRecord {
  const record = (control.hard_finish_quote_rounds?.records ?? []).find((item: AnyRecord) => item.id === id);
  if (!record) throw new Error(`cost summary: control.yaml 缺询价轮次记录 ${id}`);
  return record;
}

function needOf(control: AnyRecord, id: string): number {
  const need = pkgOf(control, id).budget?.estimated_need_cny;
  if (typeof need !== 'number') throw new Error(`cost summary: ${id} 缺 estimated_need_cny，成本行无来源`);
  return need;
}

/** 构成分解必须与来源金额逐分对上；对不上说明映射表已过期，先更新映射再出表。 */
function assertDecomposition(rowId: string, parts: number[], total: number): void {
  const sum = parts.reduce((acc, part) => acc + part, 0);
  if (sum !== total) {
    throw new Error(`cost summary: ${rowId} 构成分解合计 ${sum} != 来源金额 ${total}——请先更新 scripts/schedule/cost-summary.ts 的映射与推导，再重新生成`);
  }
}

function categoryOf(categories: BudgetCategory[], key: string): BudgetCategory {
  const category = categories.find((item) => item.key === key);
  if (!category) throw new Error(`cost summary: 计算器快照缺科目 ${key}`);
  return category;
}

/** 与 scripts/project/mep-takeoff.ts 完全同一条装配路径（量只有一份，不许第二套）。 */
export function computeActiveMepQuote(): { comparison: MepQuoteComparison; takeoff: MepTakeoff; areaSqm: number } {
  const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules & { sources: Record<string, string> };
  const electrical = parseYaml(readFileSync(rules.sources.electrical_points, 'utf8')) as Parameters<typeof endpointSourcesFromFacts>[0]['electrical'];
  const plumbing = parseYaml(readFileSync(rules.sources.plumbing_points, 'utf8')) as Parameters<typeof endpointSourcesFromFacts>[0]['plumbing'];
  // 2026-11-07（issue #98 S6）：吊顶声明文件的路径取自来源注册表，不再读 rules.sources.ceiling
const ceiling = parseYaml(readFileSync(sourceFile('ceiling'), 'utf8')) as unknown[];
  const hvac = parseYaml(readFileSync(rules.sources.hvac, 'utf8')) as { plans: unknown[] };
  const coordination = parseMepCoordination(readFileSync(rules.sources.routes, 'utf8'));
  const topology = parseYaml(readFileSync(rules.sources.circuits, 'utf8')) as {
    circuits: Parameters<typeof computeMepTakeoff>[0]['circuits'];
    controls?: Parameters<typeof computeMepTakeoff>[0]['controls'];
  };
  // 宿主索引单一产地（issue #98 二阶段 S1）：见下 endpointSourcesFromFacts 的 costIndexes。
  const costCatalog = ProjectCatalog.load('.');
  const costPlumbingHeights = resolveCatalogPlumbingHeights(costCatalog, plumbing as unknown as Parameters<typeof resolveCatalogPlumbingHeights>[1]);
  const costIndexes = buildPlacementIndexes({ geometry: { walls: costCatalog.getWalls() }, furnishings: costCatalog.getFurnishings(), anchors: { rooms: new Map(costCatalog.getRooms().map((room) => [room.id, room])) } });
  const sources = endpointSourcesFromFacts({
    electrical,
    plumbing,
    ceiling: ceiling as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'],
    hvac: hvac as unknown as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'],
    // 点位宿主墙索引（issue #98 S1）+ mount 家具宿主索引（issue #98 S2）：与 takeoff:mep
    // （scripts/project/mep-takeoff.ts 同式）完全同一条装配路径——mount 挂载点位（两条起夜灯
    // 路线端点）由宿主脸解出，漏传会让 resolveMepRoutes 少解析 2 条路线、计价管长/导线量
    // 静默缩水（2026-11-07 独立评审 blocking：¥16,035→¥15,986 即此错）。
  }, costIndexes.pointWalls, costIndexes.mountHosts, costPlumbingHeights.heights);
  const takeoff = computeMepTakeoff({
    electrical: electrical as unknown as Parameters<typeof computeMepTakeoff>[0]['electrical'],
    plumbing: plumbing as unknown as Parameters<typeof computeMepTakeoff>[0]['plumbing'],
    circuits: topology.circuits ?? [],
    controls: topology.controls ?? [],
    routes: coordination.routes,
    resolution: resolveMepRoutes(coordination, sources),
    rules,
    // 穿墙孔数按派生交点计（issue #98 第五阶段 S3）：与 takeoff:mep 同一条装配路径。
    penetrationWalls: costCatalog.getWalls(),
    plumbingHeights: costPlumbingHeights.heights,
    alterationPenetrations: coordination.alteration_penetrations.length,
  });
  const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { project?: { usable_area?: number } };
  const areaSqm = house.project?.usable_area;
  if (typeof areaSqm !== 'number' || !(areaSqm > 0)) {
    throw new Error('cost summary: config/house.yaml 的 project.usable_area 必须是正数（水电清包人工按㎡计价）');
  }
  const labor = parseYaml(readFileSync('config/mep-labor.yaml', 'utf8')) as Parameters<typeof mepQuoteFallback>[0];
  const fallback = mepQuoteFallback(labor);
  const comparisons = compareMepQuotes(loadMepQuotes(), takeoff, areaSqm, fallback);
  const comparison = comparisons.find((entry) => entry.active);
  if (!comparison) throw new Error('cost summary: config/mep-quotes.yaml 没有生效报价卡');
  if (comparison.total == null || comparison.pendingRows.length) {
    throw new Error(`cost summary: 生效水电报价卡 ${comparison.id} 存在待报价行（${comparison.pendingRows.join(', ')}），总额不可用`);
  }
  assertActiveMepQuoteIntegrity(comparison, fallback, takeoff);
  return { comparison, takeoff, areaSqm };
}

/**
 * 生效水电报价卡的完整性断言（自主扫描 D1 / D2 / D6）：computeActiveMepQuote
 * 原只断言 total 非 null + pendingRows 为空，三条静默通道不在其内——
 * ① **fallback 顶替计价**（D1）：compareQuoteCards 对卡内**未声明**的费率
 * 行以 fallback 计价并标 rate_source（上游铁律「回落必须看得见」）；材料行
 * fallback 为 null（会进 pendingRows、安全），但 5 个人工行的 fallback 是
 * mep-labor.yaml 的真实费率——生效卡整行漏声明任一人工行时，总额照常算
 * 出、水电行推导却仍声称金额来自「生效卡单价」。本域实测细节：MEP 的
 * spec.fallbackLabel = 'mep-labor.yaml'，回落行的 rate_source 运行时值是
 * 回落源名而非字面 'fallback'，故断言以 `rate_source !== 'quote'` 判之
 * （任何非卡内声明的来源都算顶替）。本表口径：水电金额必须全部来自生效
 * 卡本身，顶替行必须显形为构建失败、点名行键。
 * ② **单位一致**（D2）：量纲在解析层只是非空字符串、从不校验——某行被改
 * 成不同量纲口径报价（如 panel 按 元/个 而非 元/模）时，per_unit 仍按原
 * 量纲的数量相乘、静默倍乘/漏乘。故每行 unit 须与 mepQuoteFallback 的规
 * 范单位表一致，不符抛错并点名行键与两个单位。
 * ③ **总额健全性**（D6）：本行原是全表唯一定价行没有正数断言的（合同行
 * 断言 contracted > 0、灯具行断言 amount > 0、美缝断言 target > 0）——算
 * 量整体归零会静默出 ¥0 行、NaN 会渲染成 ¥NaN 且全文全等校验因确定性输
 * 出而通过。故 total 必须有限且 > 0。
 * ④ **导线/网线量与 takeoff 对账**（2026-11-16 量价算法审计 D6/D7，
 * 仅 takeoff 传入时查）：报价行 wire_1_5+wire_2_5+wire_4_0+wire_10 必须等于
 * `takeoff.wire.totalWireM`（含双控附加线 dualControlExtraM；wire_trunk
 * 是主干线、另行计价，不在 totalWireM 内），cat6 必须等于
 * `cat6M + ΣextraCoresApplied×lossApplied`（net_gateway 第二根线）。
 * 两处都曾静默漏计（D6 ¥54.87、D7 ¥24.88）。
 * out_of_scope 行不参与以上三查（它们已被排除在总额外，处置走
 * assertMepOutOfScopeDispositions 的登记通道）。
 */
export function assertActiveMepQuoteIntegrity(
  comparison: MepQuoteComparison,
  fallback: MepQuoteFallback,
  takeoff?: MepTakeoff,
): void {
  if (typeof comparison.total !== 'number' || !Number.isFinite(comparison.total) || comparison.total <= 0) {
    throw new Error(`cost summary: 生效水电报价卡 ${comparison.id} 总额不健全（total=${comparison.total}）——总额必须是有限正数；算量整体归零或出现 NaN 时不得静默出 ¥0 / ¥NaN 水电行`);
  }
  if (takeoff) {
    const qty = (key: MepQuoteRateKey): number => {
      const row = comparison.rows.find((r) => r.key === key);
      if (!row || typeof row.quantity !== 'number' || !Number.isFinite(row.quantity)) {
        throw new Error(`cost summary: 生效水电报价卡 ${comparison.id} 缺 ${key} 计价行数量，无法与 takeoff 对账`);
      }
      return row.quantity;
    };
    const wireSum = qty('wire_1_5') + qty('wire_2_5') + qty('wire_4_0') + qty('wire_10');
    if (Math.abs(wireSum - takeoff.wire.totalWireM) > 1e-6) {
      throw new Error(`cost summary: 报价导线量 ${wireSum} ≠ takeoff.wire.totalWireM ${takeoff.wire.totalWireM}——双控附加线（dualControlExtraM ${takeoff.wire.dualControlExtraM}m）漏进报价行或被重复计入；wire_trunk（主干线）另行计价，不参与本式`);
    }
    const extraCat6 = Object.values(takeoff.cable.extraCoresApplied).reduce((sum, meters) => sum + meters, 0)
      * takeoff.wire.lossApplied;
    if (Math.abs(qty('cat6') - (takeoff.cable.cat6M + extraCat6)) > 1e-6) {
      throw new Error(`cost summary: 报价 cat6 量 ${qty('cat6')} ≠ cat6M ${takeoff.cable.cat6M} + 第二根线 ${extraCat6}（net_gateway extraCoresApplied × 损耗）——第二根 Cat6 漏进报价行`);
    }
  }
  for (const row of comparison.rows) {
    if (row.out_of_scope) continue;
    if (row.rate_source !== 'quote') {
      throw new Error(`cost summary: 生效水电报价卡 ${comparison.id} 的计价行 ${row.key} 未在卡内声明单价、由 fallback（${row.rate_source}）顶替计价——本表水电金额必须全部来自生效卡本身，请先在卡内补登该行单价（或标 out_of_scope 并登记处置）再生成`);
    }
    const canonicalUnit = fallback[row.key]?.unit;
    if (canonicalUnit && row.unit !== canonicalUnit) {
      throw new Error(`cost summary: 生效水电报价卡 ${comparison.id} 的计价行 ${row.key} 单位为「${row.unit}」，与规范单位「${canonicalUnit}」不一致——量纲对不上时 per_unit × 数量会静默倍乘/漏乘，请先对齐单位口径再生成`);
    }
  }
}

/**
 * 水电报价卡 out_of_scope 行处置登记（2026-10-23 复审再续 · P2）：
 * compareMepQuotes 把卡上标 out_of_scope 的行排除在 comparison.total 之外
 * （「这家不报这项」，见 shared/quote-cards.ts），这类行也不进 pendingRows
 * ——水电行推导若只核总额与待报价行，它们会被**静默少算**：总额不含、清单
 * 不显，覆盖检查对着 control.yaml 组件扫描、也看不见费率行这一层。故
 * fail-closed：生效卡每有一行 out_of_scope，必须在本表逐行登记处置（由哪条
 * 待核/哪张卡覆盖，或为何不计价），缺登记者构建抛错并点名行键。行键是 MEP
 * 费率行键（MEP_SPEC.keys，如 gas_alarm_kit），与 COST 组件 id 无自然对应，
 * 故走显式登记表而非 coversItems 归属。现行生效卡 owner_baseline_40 无
 * out_of_scope 行（其 comparability_notes 为空），本表为空——将来有行时先
 * 登记再生成，登记内容会随推导注脚在成本表表面显形。
 */
export const OUT_OF_SCOPE_DISPOSITIONS: Record<string, string> = {};

/** out_of_scope 处置校验（纯函数，可独立测试）：每个被排除行键必须有非空处置登记，缺一抛错并点名全部缺登行键。 */
export function assertMepOutOfScopeDispositions(
  outOfScopeRows: readonly string[],
  dispositions: Record<string, string> = OUT_OF_SCOPE_DISPOSITIONS,
): void {
  const unregistered = outOfScopeRows.filter((key) => !dispositions[key]?.trim());
  if (unregistered.length > 0) {
    throw new Error(`cost summary: 生效水电报价卡有 ${unregistered.length} 行被标为 out_of_scope（不在本家报价范围：${unregistered.join('、')}），但未在 OUT_OF_SCOPE_DISPOSITIONS 登记处置——这类行被排除在卡总额之外、也不是待报价行，不登记就会被静默少算；请逐行登记处置（由哪条待核/哪张卡覆盖，或为何不计价）后重新生成`);
  }
}

/**
 * out_of_scope 渲染注脚（纯函数）：无被排除行时为空串（现行渲染不变）；
 * 有则在水电行推导里显形行数与行键，并**逐行带上登记表中的处置全文**——
 * 只写「已登记处置」而理由不进表，读者仍须回生成器源码才知道这些钱去了
 * 哪（复审四轮点名）。处置缺登记时渲染占位（生产路径有
 * assertMepOutOfScopeDispositions 先行抛错，此形态只会出现在绕过守卫的
 * 直接调用里）。
 */
export function mepOutOfScopeFootnote(
  outOfScopeRows: readonly string[],
  dispositions: Record<string, string> = OUT_OF_SCOPE_DISPOSITIONS,
): string {
  if (outOfScopeRows.length === 0) return '';
  const details = outOfScopeRows
    .map((key) => `${key}：${dispositions[key]?.trim() || '（处置未登记）'}`)
    .join('；');
  return `；另有 ${outOfScopeRows.length} 行被生效卡标为不在本家报价范围，金额未计入本行，逐行处置（登记于生成器 OUT_OF_SCOPE_DISPOSITIONS）——${details}`;
}

/**
 * 水电行层级理由的事实绑定（自主扫描 D3）：cost-mep 的 tierReason 是写死
 * 生效卡身份的静态散文——卡 id（owner_baseline_40）、status（baseline）、
 * contractor（业主口径基线）、费率来源构成（多取 public_reference）与
 * COST-040-15 的 interface_pending 状态。本行金额与 verifiedBasis 都在构
 * 建时实时捕获，唯独理由是人写死的文本：生效卡切换或状态迁移后，金额跟
 * 随新卡、理由却继续描述旧卡，verify:schedule 只核产物与输入一致、照样
 * 绿灯。故构建时逐项断言理由所述事实此刻仍成立，任一不符抛错点名，迫使
 * 改卡/改状态时同步重写理由（与层级守卫同一 fail-closed 口径）。
 * 阈值按现行实测写死：生效卡共 32 行声明费率，其中 15 行 scope_note 带
 * public_reference 标记（≈47%，即理由所称「费率多取 public_reference
 * 公开参考价」）；公开参考价行数少于 15 即视为来源构成已变、理由失实。
 * contractor 实测全称以「业主口径基线」开头（「业主口径基线（伟星家装绿
 * + 远东 + …）」），理由里引的是其身份简称，故按前缀绑定。
 */
export function assertMepTierReasonFacts(
  comparison: { id: string; status: string; contractor: string },
  card: AnyRecord | undefined,
  cost04015Status: string | undefined,
): void {
  if (comparison.id !== 'owner_baseline_40') {
    throw new Error(`cost summary: 水电行 tierReason 绑定的是生效卡 owner_baseline_40，但当前生效卡是 ${comparison.id}——层级理由已失实，请先按新卡事实重写 tierReason 与本断言再生成`);
  }
  if (comparison.status !== 'baseline') {
    throw new Error(`cost summary: 水电行 tierReason 称生效卡 status 为 baseline，实际 ${comparison.status}——层级理由已失实，请先重写理由与层级裁定再生成`);
  }
  if (!comparison.contractor.startsWith('业主口径基线')) {
    throw new Error(`cost summary: 水电行 tierReason 称生效卡 contractor 为「业主口径基线」，实际「${comparison.contractor}」——层级理由已失实，请先重写理由与层级裁定再生成`);
  }
  if (!card) {
    throw new Error(`cost summary: 水电行 tierReason 事实无从核验：报价文件里找不到生效卡 ${comparison.id}`);
  }
  const rates = Object.values((card.rates ?? {}) as Record<string, AnyRecord>);
  const publicReferenceCount = rates.filter(
    (rate) => typeof rate?.scope_note === 'string' && rate.scope_note.includes('public_reference'),
  ).length;
  if (publicReferenceCount < 15) {
    throw new Error(`cost summary: 水电行 tierReason 称生效卡「费率多取 public_reference 公开参考价」，实测 ${rates.length} 行声明费率中只有 ${publicReferenceCount} 行带 public_reference 标记（绑定阈值 15，现行实测 15/32）——费率来源构成已变、理由失实，请先重写理由与本断言阈值再生成`);
  }
  if (cost04015Status !== 'interface_pending') {
    throw new Error(`cost summary: 水电行 tierReason 称 COST-040-15 状态为 interface_pending，实际 ${cost04015Status ?? '缺失'}——界面未决状态已变，请先重写理由（并同步待核清单与双归属登记）再生成`);
  }
}

/** 本表范围：硬装（hard_finish）+ 中央空调（hvac）两个预算池。范围外包的组件按包登记排除理由。 */
const IN_SCOPE_POOLS = new Set(['hard_finish', 'hvac']);
const OUT_OF_SCOPE_PACKAGE_REASONS: Record<string, string> = {
  'PKG-000': '设计准备池，不在本表硬装范围',
  'PKG-145': '窗帘池，不在本表范围',
  'PKG-150': '家具池，不在本表范围',
  'PKG-160': '家电池，不在本表范围',
};

/**
 * 组件已决状态白名单（按 control.yaml 实际数据摸全）：
 *  ownership_resolved = 归属已裁定（且已在洁具 need 构成内）；deferred_to_phase_2 /
 *  excluded_to_phase_2 = 已裁定移出的一期范围。其余全部 status 一律按未决处理：
 *  notice_pending / quote_pending / quantity_pending / selection_pending /
 *  site_measurement_pending / interface_pending / duplication_check_required /
 *  contract_scope_pending / risk_pending / vendor_written_confirmation_pending /
 *  equipment_parameters_pending / cap_pending_store_quote /
 *  budget_pool_confirmed_quote_pending / owner_decision_pending / alignment_required /
 *  quoted_pending_optimization / gas_requirement_pending /
 *  owner_selected_pending_verification / candidate_pending_quote / candidate /
 *  scope_schedule_pending / responsibility_pending（以上为本表范围内实际出现者）；
 *  status 缺失同样按未决处理——未知状态默认未决（fail-closed），新 status 不登记
 *  白名单就必须走覆盖归属。询价轮次 status ≠ locked 即未决（每条记录都带
 *  dedup_rule，记录未 locked 视为去重未关闭）。
 */
const RESOLVED_COMPONENT_STATUSES = new Set(['ownership_resolved', 'deferred_to_phase_2', 'excluded_to_phase_2']);

/** 覆盖归属的三个分类：定价行计入 / 未定价与待核 / 不计价登记。 */
export type AttributionKind = 'counted' | 'pending' | 'excluded';

/** 双归属声明：同一未决条目同时登记在两个分类的唯一合法通道（带理由，逐条裁定）。 */
export interface DualAttributionDeclaration {
  item: string;
  reason: string;
}

/**
 * 双归属登记（2026-10-23 复核 P2）：归属是集合语义——一条目可以同时属于两个
 * 分类，但多重归属必须在此显式声明并附理由；未声明的多重归属一律抛错，
 * 声明与实际归属不符（条目已不再多重归属）同样抛错（防登记腐烂）。
 *  COST-030-02：铜管主体金额计入空调签约行，其合同外增量（风口加长/复合风管/
 *    税，DEC-2026-10-04-R1/R2 核清不含于 36,000）另列待核——「已计金额」与
 *    「未决增量」是同一组件的两面。
 *  COST-030-07：线控器金额按业主 2026-10-12 口述计入空调签约行（含在 36,000
 *    内、增量 ¥0），但型号（须 KJRF-90RT/MW）/数量 6 只/安装对码责任/控制线
 *    芯数四项门店书面确认未闭，另列待核——金额归属与确认归属分离，只登记
 *    counted 会把 closure 夸大成「已全闭」。
 *  COST-040-15：封槽料与阴阳角网格布的金额已在水电报价卡辅材包干内计一次
 *    （水电行计入），但它与 PKG-080 基层修补的施工界面须书面划清
 *    （interface_pending，control 原文「防止两边都说含」）——金额归属与界面
 *    归属分离，只藏在水电行 coversItems 里则成本表表面看不见这件未决事。
 *  COST-100-05：主卫固定玻璃已知900元计入洁具行；客卫三联动门仍待报价，
 *    同一组件另列未定价行——已知金额与未定价缺口分属两类，不能只挂 pending。
 */
export const DUAL_ATTRIBUTIONS: DualAttributionDeclaration[] = [
  { item: 'COST-030-02', reason: '铜管主体计入空调签约行，合同外增量另列待核（已计金额与未决增量分属两类）' },
  { item: 'COST-030-07', reason: '线控器金额按业主口述计入空调签约行（增量 ¥0），型号/数量/对码责任/线芯数四项书面确认另列待核（金额归属与确认归属分离）' },
  { item: 'COST-040-15', reason: '封槽料金额已计入水电行（报价卡辅材包干），与 PKG-080 基层修补的书面界面划分另列待核（金额归属与界面归属分离）' },
  { item: 'COST-100-05', reason: '主卫固定玻璃已知900元计入洁具行，客卫三联动门待报价另列未定价（同一组件的已知金额与未定价缺口分属两类）' },
];

/**
 * 双归属校验（纯函数，可独立测试）：claims 是条目 → 归属分类集合。
 * 双归属上限为**恰两个分类**：同一条目出现在三个及以上分类（counted +
 * pending + excluded 任意三路），无论是否已声明都抛错——三路登记必有重复
 * 计价或处置冲突（2026-10-23 复审续）。两个分类的多重归属必须命中显式
 * 声明，未声明抛错并点名 id；声明腐烂（声明的条目并非多重归属的未决
 * 条目）同样抛错。返回实际生效的双归属条目 id（排序后）。
 */
export function assertAttributionClaims(
  claims: ReadonlyMap<string, ReadonlySet<AttributionKind>>,
  declarations: readonly DualAttributionDeclaration[],
  unresolvedIds: ReadonlySet<string>,
): string[] {
  const declared = new Map(declarations.map((declaration) => [declaration.item, declaration]));
  const dualIds: string[] = [];
  for (const [id, kinds] of claims) {
    if (!unresolvedIds.has(id)) continue;
    if (kinds.size > 2) {
      throw new Error(`cost summary: 覆盖检查失败，条目 ${id} 被三重归属（${[...kinds].join(' + ')}）——双归属上限为恰两个分类，三路登记必有重复计价或处置冲突，请裁定唯一处置后重新生成`);
    }
    if (kinds.size <= 1) continue;
    if (!declared.has(id)) {
      throw new Error(`cost summary: 覆盖检查失败，条目 ${id} 被多重归属（${[...kinds].join(' + ')}）但未在 DUAL_ATTRIBUTIONS 显式声明双归属及理由——多重归属不许静默取首个分类，请先裁定并声明，再重新生成`);
    }
    dualIds.push(id);
  }
  for (const declaration of declarations) {
    const kinds = claims.get(declaration.item);
    if (!kinds || kinds.size <= 1 || !unresolvedIds.has(declaration.item)) {
      throw new Error(`cost summary: 双归属声明 ${declaration.item} 已腐烂——该条目当前并非「多重归属的未决条目」，请删除声明或修正归属登记`);
    }
  }
  return dualIds.sort();
}

/**
 * 重复计入校验（纯函数，可独立测试）：countedClaims 是条目 → 计入它的定价行
 * 标识列表。集合语义的归属收集只能看见「分类」，看不见「同属 counted 的两条
 * 不同定价行」——同一条目被两条定价行各计一次金额就是重复计价，必须抛错
 * 并点名条目与两条行（2026-10-23 复审续）。同一行内重复登记同一条目不算
 * （按行去重后判断）。
 */
export function assertNoDuplicateCountedClaims(
  countedClaims: ReadonlyMap<string, readonly string[]>,
): void {
  for (const [id, rowIds] of countedClaims) {
    const distinctRows = [...new Set(rowIds)];
    if (distinctRows.length > 1) {
      throw new Error(`cost summary: 覆盖检查失败，条目 ${id} 被多条定价行重复计入（${distinctRows.join('、')}）——同一条目的金额不许在两条定价行各计一次，请裁定唯一计入行，另一处改走未定价与待核或不计价登记`);
    }
  }
}

/**
 * 覆盖检查（fail-closed）：全量扫描 control.yaml 的组件与询价轮次，每个未决条目
 * 必须在覆盖登记里有归属（定价行 coversItems / 未定价与待核 coversItems / 不计价
 * 登记），登记指向不存在的条目同样报错。归属按集合语义收集：同一条目登记在
 * 多个分类时不取首个了事，必须命中 DUAL_ATTRIBUTIONS 的显式双归属声明
 * （见 assertAttributionClaims）；同属 counted 分类的两条不同定价行重复计入
 * 同一条目另由 assertNoDuplicateCountedClaims 拦截。清单因此不是手写名单：
 * 数据新增未决条目而登记未跟上时，生成直接失败、verify 报错。
 */
function assertCoverage(
  control: AnyRecord,
  rows: CostRow[],
  unpriced: CostRow[],
  pendingChecks: PendingEntry[],
  excludedItems: ExcludedItem[],
): CoverageReport {
  const claims = new Map<string, Set<AttributionKind>>();
  const claim = (id: string, kind: AttributionKind) => {
    const kinds = claims.get(id) ?? new Set<AttributionKind>();
    kinds.add(kind);
    claims.set(id, kinds);
  };
  // counted 归属另按行收集：集合语义看不见「两条不同定价行计入同一条目」，
  // 重复计入（重复计价）由 assertNoDuplicateCountedClaims 单独拦截并点名。
  const countedClaims = new Map<string, string[]>();
  for (const row of rows) {
    for (const id of row.coversItems ?? []) {
      claim(id, 'counted');
      countedClaims.set(id, [...(countedClaims.get(id) ?? []), `${row.id}（${row.name}）`]);
    }
  }
  assertNoDuplicateCountedClaims(countedClaims);
  for (const entry of unpriced) for (const id of entry.coversItems ?? []) claim(id, 'pending');
  for (const entry of pendingChecks) for (const id of entry.coversItems) claim(id, 'pending');
  for (const item of excludedItems) claim(item.item, 'excluded');

  const knownIds = new Set<string>();
  const unresolvedIds = new Set<string>();
  const missing: string[] = [];
  let scannedComponentCount = 0;
  let outOfScopeComponentCount = 0;
  const referencedPackages = new Set<string>();
  for (const list of [rows, unpriced]) for (const entry of list) for (const id of entry.packageIds) referencedPackages.add(id);
  for (const entry of pendingChecks) for (const id of entry.packageIds) referencedPackages.add(id);

  for (const pkg of control.work_packages ?? []) {
    const components: AnyRecord[] = pkg.budget?.components ?? [];
    const inScope = IN_SCOPE_POOLS.has(pkg.budget_pool);
    if (!inScope && !OUT_OF_SCOPE_PACKAGE_REASONS[pkg.id]) {
      missing.push(`${pkg.id}（范围外工作包未在 OUT_OF_SCOPE_PACKAGE_REASONS 登记）`);
    }
    if (inScope && components.length > 0 && !referencedPackages.has(pkg.id)) {
      missing.push(`${pkg.id}（带组件的本表范围工作包未被任何定价行/清单引用）`);
    }
    for (const component of components) {
      scannedComponentCount += 1;
      knownIds.add(component.id);
      if (!inScope) {
        outOfScopeComponentCount += 1;
        continue;
      }
      if (typeof component.status === 'string' && RESOLVED_COMPONENT_STATUSES.has(component.status)) continue;
      unresolvedIds.add(component.id);
      if (!claims.has(component.id)) {
        missing.push(`${component.id}（${pkg.id} 组件，status=${component.status ?? '缺失'}）`);
      }
    }
  }
  let scannedQuoteRoundCount = 0;
  for (const record of control.hard_finish_quote_rounds?.records ?? []) {
    scannedQuoteRoundCount += 1;
    knownIds.add(record.id);
    if (record.status === 'locked') continue;
    unresolvedIds.add(record.id);
    if (!claims.has(record.id)) {
      missing.push(`${record.id}（询价轮次，status=${record.status}）`);
    }
  }
  for (const id of claims.keys()) {
    if (!knownIds.has(id)) missing.push(`${id}（覆盖登记指向不存在的条目，登记已腐烂）`);
  }
  if (missing.length > 0) {
    throw new Error(`cost summary: 覆盖检查失败，下列未决条目未登记归属：${missing.join('；')}——请先在 scripts/schedule/cost-summary.ts 的覆盖登记中裁定（计入定价行 coversItems / 未定价与待核条目 / 不计价登记 excludedItems），再重新生成`);
  }
  // 双归属校验：多重归属必须命中显式声明（未声明或声明腐烂都在此抛错并点名）。
  const dualAttributedItemIds = assertAttributionClaims(claims, DUAL_ATTRIBUTIONS, unresolvedIds);
  // 计数按集合语义逐类统计：双归属条目在两个分类各计一次，故三类之和
  // = 未决总数 + 双归属数（渲染层与测试都按这个恒等式对账，不再假装互斥）。
  const hasKind = (id: string, kind: AttributionKind) => claims.get(id)?.has(kind) ?? false;
  const countedItemCount = [...unresolvedIds].filter((id) => hasKind(id, 'counted')).length;
  const pendingItemCount = [...unresolvedIds].filter((id) => hasKind(id, 'pending')).length;
  const excludedItemCount = [...unresolvedIds].filter((id) => hasKind(id, 'excluded')).length;
  return {
    scannedComponentCount,
    scannedQuoteRoundCount,
    unresolvedItemCount: unresolvedIds.size,
    countedItemCount,
    pendingItemCount,
    excludedItemCount,
    dualAttributedItemCount: dualAttributedItemIds.length,
    dualAttributedItemIds,
    outOfScopeComponentCount,
  };
}

/**
 * 盒面贴砖人工费率注脚片段（Codex review 5937110969 major：不许手写 50/㎡；
 * Codex review 5938395280 major：直接报价也是合法卡价；
 * Codex review 5939002602 major：待报价是合法状态，不得阻断成本总表）。
 * 费率必须取自费率卡：直接报价（source 'quote'、matchedSpecification null）
 * 与规格行命中（source 'quote'、matchedSpecification 有值）都合法；
 * per_unit null 是合法待报价——注脚保留盒面数量并显形待报价，不抛错；
 * 只有回落给了数（source 非 'quote' 且 per_unit 非空，如 base.json）才抛错。
 * 直接报价的注脚写「直接报价」而不是 wall_rates「null」行。
 */
export function pipeBoxTileLaborNote(
  rate: MasonryResolvedRate,
  pipeBoxTileSqm: number,
): { perSqm: number | null; fragment: string } {
  if (rate.per_unit === null) {
    // 合法待报价：生效卡未报价、选型规格无匹配行（解析器口径见
    // resolveActiveMasonryRates）。注脚只用于未计入 need 的去重说明，
    // 保留盒面数量并显形待报价，不得让整个 buildCostSummary 失败。
    return {
      perSqm: null,
      fragment: `盒面 ${qty(pipeBoxTileSqm, 3)}㎡贴砖人工待报价（费率卡未报价、选型规格无匹配行）`,
    };
  }
  if (rate.source !== 'quote') {
    throw new Error('cost summary: 墙砖人工费率未取自费率卡（直接报价或选型规格行命中才合法；base.json 回落无墙砖兜底），盒面贴砖人工无法计价');
  }
  if (rate.unit !== '元/㎡') {
    // 注脚固定写「元/㎡」并乘盒面面积：单位不是面积价时，沿用注脚会篡改报价口径
    // （Codex review 5940338419 blocking；与板材/砂浆/人工单位校验同口径）。
    throw new Error(`cost summary: 墙砖人工费率单位必须是 元/㎡（盒面贴砖按面积计价），rates.wall_tile 实际单位为「${rate.unit}」——卡行改单位后不得沿用面积注脚`);
  }
  const anchor =
    rate.matchedSpecification === null
      ? '直接报价（rates.wall_tile.per_unit）'
      : `wall_rates「${rate.matchedSpecification}」行、生成器按选型规格实读`;
  return {
    perSqm: rate.per_unit,
    fragment: `面积费率（${rate.per_unit} 元/㎡，费率锚点 config/masonry-labor.yaml 生效卡 ${anchor}）已含约 ${yuan(Math.round(pipeBoxTileSqm * rate.per_unit))} 盒面贴砖人工`,
  };
}

/**
 * 面板点位口径（COST-125-01）：按 config/electrical.yaml 的 type 实数派生，不再手写计数。
 * 灯控 = switch / switch_2way / dimmer 点位数（双开面板按 1 个点位计）；底盒、线管在水电项目另计。
 */
export function panelPointBreakdown(): { lightControl: number; socket: number; floorSocket: number; network: number; total: number } {
  const points = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as Array<{ type?: string }>;
  const count = (...types: string[]): number => points.filter((point) => types.includes(point.type ?? '')).length;
  const lightControl = count('switch', 'switch_2way', 'dimmer');
  const socket = count('socket');
  const floorSocket = count('floor_socket');
  const network = count('network');
  return { lightControl, socket, floorSocket, network, total: lightControl + socket + floorSocket + network };
}

export function buildCostSummary(control: AnyRecord): CostSummaryData {
  const catalog = ProjectCatalog.load('.');
  const panels = panelPointBreakdown();
  const rulesConfig = RuleEngine.load('config/design-rules.yaml').getConfig();
  const calculator = new BudgetCalculator(catalog, rulesConfig);
  const scheme = JSON.parse(readFileSync('data/current-scheme.json', 'utf8')) as CurrentScheme;
  const snapshot = calculator.calculate(scheme);
  const cat = (key: string) => categoryOf(snapshot.categories, key);
  /** 科目「已定价总额」口径：actual（已取证材料 + 人工）+ candidateActual（候选材料）。仅用于防双算登记与涂装行。 */
  const categoryTotal = (key: string) => Math.round(cat(key).actual + (cat(key).candidateActual ?? 0));

  const rows: CostRow[] = [];

  // ── 拆改（PKG-020）：同户型实付锚，从包说明原文解析，解析不到即抛错 ──
  {
    const description = String(pkgOf(control, 'PKG-020').description ?? '');
    const match = description.match(/拆砌人工([\d,]+)元\+物业垃圾清运([\d,]+)元/);
    if (!match) throw new Error('cost summary: PKG-020 说明里的同户型实付锚（拆砌人工+物业垃圾清运）解析失败');
    const labor = Number(match[1].replaceAll(',', ''));
    const haul = Number(match[2].replaceAll(',', ''));
    rows.push({
      id: 'cost-demolition',
      name: '拆改、墙体新建与清运',
      packageIds: ['PKG-020'],
      amountCny: labor + haul,
      grade: '参考实付',
      tier: 'provisional',
      tierReason: '同户型实付锚、非本户报价，未锁价',
      // 实付锚覆盖拆除/新建/清运三项范围；-04 清运核重是去重问题，另列待核。
      coversItems: ['COST-020-01', 'COST-020-02', 'COST-020-03', 'QR-2026-10-03-01'],
      derivation: `同户型半包实付锚（PKG-020 说明原文）：拆砌人工 ${yuan(labor)} + 物业垃圾清运 ${yuan(haul)}。非本户报价，本户金额待量房后按确认图纸复核；QR-2026-10-03-01 的 ${yuan(qrOf(control, 'QR-2026-10-03-01').owner_target_cny)} 是候选目标、非价格，不采用`,
    });
  }

  // ── 中央空调（PKG-030 + PKG-140）：合同额 ──
  {
    const contracted = pkgOf(control, 'PKG-030').budget?.contracted_cny;
    if (typeof contracted !== 'number') throw new Error('cost summary: PKG-030 缺 contracted_cny');
    const qr = qrOf(control, 'QR-2026-10-03-24');
    if (qr.locked_cny !== contracted) {
      throw new Error(`cost summary: QR-2026-10-03-24 locked_cny=${qr.locked_cny} 与 PKG-030 contracted_cny=${contracted} 不一致`);
    }
    const contract = qr.contract as AnyRecord | undefined;
    if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
      throw new Error('cost summary: QR-2026-10-03-24 缺 contract 登记块，合同行推导无从渲染（含/不含与归档路径均来自登记，见 control.yaml contract_note）');
    }
    rows.push({
      id: 'cost-hvac',
      name: '中央空调',
      packageIds: ['PKG-030', 'PKG-140'],
      amountCny: contracted,
      grade: '已签约',
      tier: 'verified',
      tierReason: '已转合同、成交价锁定（合同外不含项另在未定价与待核清单登记，不属本行金额）',
      verifiedBasis: { type: 'contract', packageId: 'PKG-030', quoteRoundId: 'QR-2026-10-03-24' },
      // 整包合同覆盖机组/管路主体/支架风口/两次安装/线控器本体（-07 金额按业主口述
      // 含在合同内、增量 ¥0，但型号/数量/对码责任/线芯数四项门店书面确认未闭，
      // 与待核清单双归属登记，见 DUAL_ATTRIBUTIONS）；
      // -02 的合同外增量与 -06 的可能增项另列待核，与本行并行登记（-02 同为双归属）。
      coversItems: ['COST-030-01', 'COST-030-02', 'COST-030-03', 'COST-030-04', 'COST-030-05', 'COST-030-07', 'QR-2026-10-03-24'],
      derivation: `合同额：QR-2026-10-03-24（${qr.item}）已转合同（contract_ref ${qr.contract_ref}），成交 ${yuan(contracted)}（${contract.includes}；${contract.excludes}）；合同原件归档：${(contract.archive_paths as Array<{ path: string }>).map((entry) => entry.path).join('、')}；本行金额 = PKG-030 的 contracted_cny。PKG-140 二次安装含在本包合同（included_in_other_package），不另计`,
    });
  }

  // ── 水电（PKG-040）：算量 × 生效报价卡 ──
  {
    const { comparison, takeoff, areaSqm } = computeActiveMepQuote();
    // out_of_scope 行 fail-closed（见 OUT_OF_SCOPE_DISPOSITIONS 头注）：被生效
    // 卡排除在总额之外的行既非待报价行、也不进总额，必须逐行登记处置，
    // 否则静默少算；有此行时推导口径同步改写并附注脚显形。
    const outOfScopeRows = comparison.outOfScopeRows;
    assertMepOutOfScopeDispositions(outOfScopeRows);
    // 层级理由事实绑定（见 assertMepTierReasonFacts）：理由是静态散文，
    // 生效卡身份/状态/费率来源构成与 COST-040-15 未决状态任一变化都必须
    // 先改理由再出表，不许金额跟新卡走、理由还停在旧卡。
    const mepCard = (loadMepQuotes().quotes as unknown as AnyRecord[]).find((quote) => quote.id === comparison.id);
    const cost04015Status = ((pkgOf(control, 'PKG-040').budget?.components ?? []) as AnyRecord[])
      .find((component) => component.id === 'COST-040-15')?.status as string | undefined;
    assertMepTierReasonFacts(comparison, mepCard, cost04015Status);
    const pricingNote = outOfScopeRows.length === 0
      ? `${comparison.rows.length} 行全部计价、无待报价行`
      : `${comparison.rows.length} 行中 ${comparison.rows.length - outOfScopeRows.length} 行计价、无待报价行${mepOutOfScopeFootnote(outOfScopeRows)}`;
    const total = comparison.total as number;
    const subtotalOf = (...keys: string[]) => comparison.rows
      .filter((row) => keys.includes(row.key))
      .reduce((sum, row) => sum + (row.subtotal ?? 0), 0);
    const laborPart = subtotalOf('labor_by_area');
    const laborRate = comparison.rows.find((row) => row.key === 'labor_by_area')?.per_unit;
    if (laborRate == null) throw new Error('cost summary: 生效水电报价卡缺清包人工单价');
    const wirePart = subtotalOf('wire_1_5', 'wire_2_5', 'wire_4_0', 'wire_10', 'wire_trunk');
    const conduitPart = subtotalOf('conduit_20', 'conduit_25');
    const restPart = total - laborPart - wirePart - conduitPart;
    rows.push({
      id: 'cost-mep',
      name: '水电改造',
      packageIds: ['PKG-040'],
      amountCny: Math.round(total),
      grade: '报价卡实算',
      tier: 'provisional',
      tierReason: '生效卡 owner_baseline_40 是业主口径基线（contractor 为「业主口径基线」、status: baseline、费率多取 public_reference 公开参考价），属业主自建基线而非施工方书面报价或锁价；且 coversItems 中 COST-040-15 状态 interface_pending（封槽料与 PKG-080 基层修补的边界须书面划清、尚未关闭）——两点都与已核实口径（锁定或完整实算且无未决标记）不符，降暂估层（2026-10-23 复核 P1）',
      // 来源凭据照实登记（卡 id + 构建时捕获的 status）：本行现为暂估层不触发守卫；
      // 若将来把本行改回已核实，层级守卫会按此 status 断言、baseline 必抛错。
      verifiedBasis: { type: 'quote-card', cardId: comparison.id, cardStatus: comparison.status },
      // 报价卡逐行覆盖给排水/线路/器件：panel=强电箱、leb_kit+增项=等电位、gas_alarm_kit=报警器、
      // exhaust_duct_kit=排风、spd=浪涌、breaker=断路器、entry_valve_kit=阀件、hot_pipe_insulation=保温、
      // aux_lump 包干行与 -18 同名同范围、开孔/打压测试在增项行、封槽料与套管属辅材包干（金额已在
      // 卡内计一次）；其中 -15 封槽料与 PKG-080 基层修补的边界须书面划清（interface_pending），
      // 该未决事项另列待核清单与本行双归属登记（见 DUAL_ATTRIBUTIONS），不许只藏在本行里。
      // 只有 -09 燃气管道不在卡内，另列待核。
      coversItems: ['COST-040-01', 'COST-040-02', 'COST-040-03', 'COST-040-04', 'COST-040-05', 'COST-040-06', 'COST-040-07', 'COST-040-08', 'COST-040-10', 'COST-040-11', 'COST-040-12', 'COST-040-13', 'COST-040-14', 'COST-040-15', 'COST-040-16', 'COST-040-17', 'COST-040-18', 'COST-040-19', 'COST-040-20'],
      derivation: `算量 × 生效报价卡：shared/mep-takeoff.ts 按路由实算（强电计价管长 ${qty(takeoff.conduit.strongPowerTotalM)} m、导线 ${qty(takeoff.wire.totalWireM)} m，给排水与器件逐项），× config/mep-quotes.yaml 生效卡 ${comparison.id} 单价，${pricingNote}——清包人工 ${yuan(laborPart)}（${qty(areaSqm, 2)} ㎡ × ${yuan(laborRate)}/㎡）、导线 ${yuan(wirePart)}、线管 ${yuan(conduitPart)}、其余管材/器件/增项 ${yuan(restPart)}，卡总额 ${yuan(total)} 取整。算量口径含竖直段补计（DEC-2026-10-23-R01：计价基数 = 平面 union + 竖直段，PR #11 已合入）`,
    });
  }

  // ── 防水人工（PKG-050 的人工部分）：计算器科目 waterproof 的算量费率 ──
  {
    const waterproof = cat('waterproof');
    if ((waterproof.verifiedActual ?? 0) !== 0 || (waterproof.candidateActual ?? 0) !== 0 || waterproof.manualActual !== 0 || waterproof.autoActual !== 0) {
      throw new Error('cost summary: 科目 waterproof 出现材料金额——366 元「纯人工」口径已变化，请重新裁定防水行来源');
    }
    const baseRaw = JSON.parse(readFileSync('config/budget/base.json', 'utf8')) as AnyRecord;
    const wetRate = baseRaw.categories?.waterproof?.labor?.rate;
    if (typeof wetRate !== 'number') throw new Error('cost summary: base.json 的 waterproof.labor.rate 缺失');
    // 2026-11-16 量价算法审计 D2：曾与计算器用同一套 bbox 公式互相印证；
    // 改走 resolved 面积 roomArea（主卫圆角 −0.2146㎡，18.496→18.2814㎡）。
    const wetArea = catalog.getRooms()
      .filter((room: AnyRecord) => room.needs_waterproof === true)
      .reduce((sum: number, room: AnyRecord) => sum + roomArea(room as unknown as Parameters<typeof roomArea>[0]), 0);
    if (Math.abs(wetArea * wetRate - waterproof.actual) > 1) {
      throw new Error(`cost summary: 防水人工对不上（${qty(wetArea, 2)} ㎡ × ${wetRate} = ${qty(wetArea * wetRate, 2)}，科目 actual = ${waterproof.actual}）`);
    }
    rows.push({
      id: 'cost-waterproof-labor',
      name: '防水人工',
      packageIds: ['PKG-050'],
      amountCny: Math.round(waterproof.actual),
      grade: '算量费率',
      tier: 'provisional',
      tierReason: '费率实算，但 QR-2026-10-03-03 的 dedup_rule 未关闭——可能已含于瓦工预算池，去重确认前不入已核实层',
      derivation: `计算器科目 waterproof 的人工：费率 ${yuan(wetRate)}/㎡（config/budget/base.json 的 waterproof.labor）× 湿区面积 ${qty(wetArea, 2)} ㎡（needs_waterproof 房间——主卫、客卫、厨房、北阳台——面积合计）= ${yuan(waterproof.actual)}，仅人工；防水材料未定价（见未定价与待核清单）。**待去重确认**：QR-2026-10-03-03 的 dedup_rule 明文「若瓦工 ${yuan(18500)} 预算池已含防水人工，最终报价必须去重」，该去重尚未关闭，本行可能已含于泥瓦行的瓦工预算池内——去重关闭前只入暂估层`,
    });
  }

  // 包管价读卡（PR #259 第二轮，Codex review 5935989455 major）：此前生成器手写
  // 单管 ¥200/双管 ¥300/板材 ¥35/㎡/砂浆 ¥300/m³，卡价一变生成值照旧错。
  // 本轮起人工与板材/砂浆价一律读生效卡（server/masonry-quotes.ts 的 pipeBoxCosts），
  // 泥瓦行与下方待核注脚共用同一张卡；卡缺项即抛错。control.yaml 登记侧由
  // c.masonry_pipe_box_labor_parity / c.masonry_pipe_box_material_parity 对账。
  const masonryCard = activeMasonryCard(loadMasonryQuotes());
  const masonryTakeoffForNiche = loadMasonryTakeoff(catalog);
  const nichePrices = nicheCosts(
    { singleCount: masonryTakeoffForNiche.nicheSingleCount, doubleCount: masonryTakeoffForNiche.nicheDoubleCount },
    masonryCard,
  );

  // ── 泥瓦（PKG-060）：estimated_need，构成断言 ──
  {
    const need = needOf(control, 'PKG-060');
    // 包管派生量与墙砖全量同取一次 takeoff（Codex blocking②）：注脚数字不许手抄常量，
    // 盒截面改了但注脚没跟时，生成结果与实算脱节；control.yaml 登记侧由
    // c.masonry_pipe_box_*_parity 对账（verify:facts）。
    const masonryTakeoff = masonryTakeoffForNiche;
    const tileSqm = masonryTakeoff.totalTileSqm;
    const pipeBoxTileCny = Math.round(masonryTakeoff.pipeBoxTileSqm * 70);
    const pipeBoxPrices = pipeBoxCosts(
      {
        singleCount: masonryTakeoff.pipeBoxSingleCount,
        doubleCount: masonryTakeoff.pipeBoxDoubleCount,
        boardSqm: masonryTakeoff.pipeBoxBoardSqm,
        mortarCum: masonryTakeoff.pipeBoxMortarCum,
      },
      masonryCard,
    );
    const pipeBoxLabor = pipeBoxLaborPrices(masonryCard);
    const pipeBoxLaborCny = pipeBoxPrices.laborCny;
    const pipeBoxMaterialCny = pipeBoxPrices.materialCny;
    // 2026-12-03 本轮飘窗改动全撤：恢复两条低反坎，全量 40.63894㎡ ×70 ≈ 2,845。
    const wallTilePart = 3358;
    const currentWallTilePart = Math.round(tileSqm * 70); // 2026-12-06 矮墙更正：全量 41.418186→47.968579㎡ ×70 ≈ 3,357.80 → 3,358。2026-12-04 主卫南墙回退：全量 40.63894→40.998936㎡ ×70 ≈ 2,869.93 → 2,870。历史：2026-11-17 包管量入账：墙砖量 35.9836→38.6276 ㎡（pipe_box 盒面 +2.644）×70 ≈ 2,704（R04 后 2,591；2026-11-12 PR #225 后 2,519；2026-11-26 量房回填后 2,672：墙砖量 38.6276→38.1724 ㎡；2026-11-27 业主实测回填后 2,670：墙砖量 38.1724→38.1363 ㎡，窗台面 15.9774→15.9413 ㎡；2026-11-27 干湿分离放弃后 2,698：台盆贴砖带移墙（客卫旧带 −0.170 + 新带 +0.228、主卫新带 +0.347），墙段 19.5510→19.9552 ㎡，全量 38.1363→38.5405 ㎡；2026-11-27 客卫门洞移至开发商口后 2,693：入口墙两侧饰面带 0.515→0.40m（墙砖 −0.069㎡），全量 38.5405→38.4715 ㎡；2026-11-27 阳台门取消后 2,678：w_balc_east 待拆隔断上的阳台门 d_kit_balc 并不存在，门段两砖带删除（墙砖 −0.216㎡），全量 38.4715→38.2555 ㎡；2026-11-30 阶段 2 几何重标后 2,713：墙砖/窗台面随宿主墙与构件按参照墙中线重标（墙段 19.6702→20.9348㎡、窗台面 15.9413→15.1770㎡、包管盒面 2.644㎡ 不变），全量 38.2555→38.7558㎡ ×70 ≈ 2,712.91；2026-12-02 主卫南墙北移 600mm 后 2,700：窗台面 15.1770→14.9970㎡，全量 38.7558→38.5758㎡ ×70 ≈ 2,700.31；2026-12-03 w_vrv_east 新增厨房侧贴砖带后 2,820：全量 38.5758→40.2821㎡；2026-12-03 主卫换位后 2,833：全量 40.2821→40.46884㎡；2026-12-03 几何对账后 2,825：弧段按共享 footprint 实算，全量 40.46884→40.36258㎡；2026-12-03 客卫台盆移东墙后 2,826：全量 40.36258→40.36768㎡；2026-12-03 客卫淋浴缩小后 2,837：全量 40.36768→40.53268㎡；2026-12-03 飘窗回退后 2,845：全量 40.53268→40.63894㎡）
    assertDecomposition('cost-masonry', [20000, 18500, 4000, wallTilePart], need);
    rows.push({
      id: 'cost-masonry',
      name: '泥瓦与铺贴',
      packageIds: ['PKG-060'],
      amountCny: need,
      grade: '报价轮实算',
      tier: 'provisional',
      tierReason: '构成含瓷砖封顶价、瓦工预算池（quote_pending）、待报价辅材与候选墙砖，均未锁价',
      // need 构成逐项对应：-01 主材封顶、-04 人工池、-02 辅材、-08 墙砖；其余四项不在构成内，另列待核。
      coversItems: ['COST-060-01', 'COST-060-02', 'COST-060-04', 'COST-060-08', 'QR-2026-10-03-04', 'QR-2026-10-03-05', 'QR-2026-10-03-06'],
      derivation: `业主询价轮次（QR-2026-10-03-04/05/06）：瓷砖主材封顶 ${yuan(20000)} + 瓦工人工预算池 ${yuan(18500)} + 辅材约 ${yuan(4000)} = ${yuan(42500)}；墙砖主材按 DEC-2026-10-16-TILE-01 终核另计：masonry-takeoff 全量 ${qty(tileSqm, 4)} ㎡ × wall_tile_01 候选 ${yuan(70)}/㎡ ≈ ${yuan(currentWallTilePart)}（当前声明实算；PKG-060 need 仍按历史构成 ${yuan(wallTilePart)} 对账；含包管盒面 ${qty(masonryTakeoff.pipeBoxTileSqm, 3)}㎡ × 70 ≈ ${yuan(pipeBoxTileCny)}）；合计 = PKG-060 的 estimated_need_cny ${yuan(need)}。COST-060-05 小砖条人工与包管人工（单管 ${masonryTakeoff.pipeBoxSingleCount}×${pipeBoxLabor.singleCnyPerBox} + 双管 ${masonryTakeoff.pipeBoxDoubleCount}×${pipeBoxLabor.doubleCnyPerBox} = ${yuan(pipeBoxLaborCny)}）待书面报价、未计入 need（已登记在未定价与待核清单）；COST-060-09 包管板材与砂浆主材约 ${yuan(pipeBoxMaterialCny)} 待供应商确认、未计入 need（同清单）；客卫壁龛 ${masonryTakeoff.nicheCount} 个（单层 ${masonryTakeoff.nicheSingleCount} × ${yuan(nichePrices.singleCnyPerNiche)}）= ${yuan(nichePrices.laborCny)}，待书面报价、未计入 need，内衬/防水/美缝展开面积另待报价`,
    });
  }

  // ── 美缝（PKG-065 + PKG-130）：询价轮次登记定额，暂估非算量 ──
  {
    const qr = qrOf(control, 'QR-2026-10-03-07');
    const target = qr.owner_target_cny;
    if (typeof target !== 'number' || target <= 0) throw new Error('cost summary: QR-2026-10-03-07 缺 owner_target_cny');
    const tileComparison = parseYaml(readFileSync('config/tile-comparison.yaml', 'utf8')) as AnyRecord;
    const grout = tileComparison.grout_model;
    const computed = grout?.pkg130_reconciliation?.computed_need_cny;
    if (grout?.pkg130_reconciliation?.owner_target_cny !== target || typeof computed !== 'number') {
      throw new Error('cost summary: tile-comparison.yaml 的 grout_model 对账与 QR-2026-10-03-07 定额不一致');
    }
    rows.push({
      id: 'cost-grout',
      name: '美缝（全屋）',
      packageIds: ['PKG-065', 'PKG-130'],
      amountCny: target,
      grade: '定额暂估',
      tier: 'provisional',
      tierReason: '定额暂估、pending_quote，门店按米终核未取得',
      coversItems: ['COST-065-01', 'COST-065-02', 'COST-130-01', 'COST-130-02', 'QR-2026-10-03-07'],
      derivation: `定额暂估：DEC-2026-08-22 环氧彩砂暂估入账，QR-2026-10-03-07 登记 ${yuan(target)}（price_type: candidate、pending_quote，暂估非算量）；DEC-2026-10-22-R03 按砖缝长度估算拆两包（湿区约 56 m → PKG-065、其余全屋约 750 m → PKG-130），本表合并一行，金额取 QR 登记定额、不取两包 planned_cny。交叉核对（仅干区）：干区实算 ${yuan(computed)}（115.404 ㎡ × ${yuan(20)}/㎡ 包工包料，业主口述、未确认；config/tile-comparison.yaml grout_model），未超定额；但本核对只覆盖干区——湿区约 56 m 的按米成本尚无任何估值，门店按米终核未取得前，不能据此证明全屋美缝 ≤ 定额 ${yuan(target)}`,
    });
  }

  // ── 吊顶（PKG-070）：estimated_need = 定标目标 ──
  {
    const need = needOf(control, 'PKG-070');
    assertDecomposition('cost-ceiling', [13500, 4500], need);
    rows.push({
      id: 'cost-ceiling',
      name: '吊顶',
      packageIds: ['PKG-070'],
      amountCny: need,
      grade: '定标目标',
      tier: 'provisional',
      tierReason: '定标目标价、非成交价，裸价重报未取得',
      // 定标目标覆盖面层/集成吊顶/边缘处理与两条来源轮次；-01 龙骨材料含否未明示，另列待核。
      coversItems: ['COST-070-02', 'COST-070-03', 'COST-070-04', 'QR-2026-10-03-08', 'QR-2026-10-03-09'],
      derivation: `业主定标后重算（DEC-2026-10-05-R3）：石膏板吊顶与窗帘盒目标 ${yuan(13500)} + 铝扣板裸价目标 ${yuan(4500)}（设备拆分后反推目标、非成交价，裸价重报待取得）= PKG-070 的 estimated_need_cny ${yuan(need)}；实际以生效报价卡 + COST-070 逐项报价为准`,
    });
  }

  // ── 涂装（PKG-080）：计算器科目 painting（人工算量费率 + 材料候选价） ──
  {
    const painting = cat('painting');
    if ((painting.verifiedActual ?? 0) !== 0 || painting.manualActual !== 0) {
      throw new Error('cost summary: 科目 painting 出现已取证/录入金额——涂装行构成已变化，请重新裁定');
    }
    const baseRaw = JSON.parse(readFileSync('config/budget/base.json', 'utf8')) as AnyRecord;
    const paintRate = baseRaw.categories?.painting?.labor?.rate;
    if (typeof paintRate !== 'number') throw new Error('cost summary: base.json 的 painting.labor.rate 缺失');
    const paintArea = [...loadPaintScopeAreaByRoom(catalog, loadPaintScopeInputs()).values()]
      .reduce((sum, area) => sum + area, 0);
    if (Math.abs(paintArea * paintRate - painting.actual) > 1) {
      throw new Error(`cost summary: 涂装人工对不上（${qty(paintArea, 2)} ㎡ × ${paintRate} = ${qty(paintArea * paintRate, 2)}，科目 actual = ${painting.actual}）`);
    }
    const paintItem = snapshot.lineItems.find((item) => item.topic === 'paint' && item.cost > 0);
    if (!paintItem) throw new Error('cost summary: 计算器快照缺 paint 材料行');
    const laborPart = Math.round(painting.actual);
    const materialPart = Math.round(painting.candidateActual ?? 0);
    rows.push({
      id: 'cost-painting',
      name: '墙顶面基层与涂装',
      packageIds: ['PKG-080'],
      amountCny: laborPart + materialPart,
      grade: '算量费率+候选价',
      tier: 'provisional',
      tierReason: '人工为静态费率、材料为候选价，均未锁价',
      coversItems: ['COST-080-01', 'COST-080-02', 'COST-080-03', 'COST-080-04'],
      derivation: `计算器科目 painting：人工 ${yuan(laborPart)} = 涂装净面积约 ${qty(paintArea, 1)} ㎡（shared/paint-scope.ts 按 overlay 的 paint_region 声明实算）× ${yuan(paintRate)}/㎡（config/budget/base.json 的 painting.labor）；材料 ${yuan(materialPart)} = 选品 ${paintItem.optionId} 候选价 ${yuan(paintItem.unitPrice)}/桶 ÷ ${qty(paintItem.coveragePerUnit)} ㎡/桶 × ${qty(paintItem.lossRate, 2)} 损耗 × 同面积`,
    });
  }

  // ── 洁具（PKG-100）：estimated_need，构成断言 ──
  {
    const need = needOf(control, 'PKG-100');
    assertDecomposition('cost-sanitary', [4826, 3500, 1300, 1100, 1800, 1500], need);
    const components = pkgOf(control, 'PKG-100').budget.components as AnyRecord[];
    if (components.length === 0) throw new Error('cost summary: PKG-100 缺成本组件，无法推导洁具已知金额');
    // 已知金额只认 control 的 known_cny；planned_cny 是批准额，篡改它不得改变本行。
    // null = 不计入（COST-100-06 业主自购）；缺字段直接失败，禁止静默跳过。
    for (const component of components) {
      if (!Object.prototype.hasOwnProperty.call(component, 'known_cny')) {
        throw new Error(`cost summary: ${component.id} 缺 known_cny，无法推导洁具已知金额`);
      }
      if (component.known_cny !== null && (!Number.isInteger(component.known_cny) || component.known_cny < 0)) {
        throw new Error(`cost summary: ${component.id} known_cny 必须为 null 或非负整数`);
      }
    }
    const knownAmount = components.reduce((sum, component) => sum + (component.known_cny ?? 0), 0);
    if (knownAmount <= 0) throw new Error('cost summary: PKG-100 known_cny 合计必须为正数');
    const knownOf = (id: string): number => {
      const value = components.find((component) => component.id === id)?.known_cny;
      if (typeof value !== 'number') throw new Error(`cost summary: ${id} 缺已知金额构成`);
      return value;
    };
    rows.push({
      id: 'cost-sanitary',
      name: '洁具与五金',
      packageIds: ['PKG-100'],
      amountCny: knownAmount,
      grade: '报价轮实算',
      tier: 'provisional',
      tierReason: '报价轮构成含封顶价与候选项（马桶未锁定、浴室柜待报价），未锁价',
      // need 构成逐项对应 -01..-05 与六条来源轮次；-06 浴霸自购，不计价登记。
      // COST-100-05 同时含主卫已知900与客卫未定价门，故 counted+pending 双归属显式登记。
      coversItems: ['COST-100-01', 'COST-100-02', 'COST-100-03', 'COST-100-04', 'COST-100-05', 'QR-2026-10-03-14', 'QR-2026-10-03-15', 'QR-2026-10-03-16', 'QR-2026-10-03-17', 'QR-2026-10-03-19'],
      derivation: `业主询价轮次（2026-10-03）经 DEC-2026-10-05-R12、DEC-2026-10-07-R02 两次收口，2026-11-27 自家设计走一轮马桶换型：智能马桶 ${yuan(knownOf('COST-100-01'))}（九牧 ZS690P ¥2,413.15/台×2=¥4,826.30，计价取整 ¥4,826；京东/天猫实付价，ZQ6650 cap 作废）+ 浴室柜 ${yuan(knownOf('COST-100-02'))}（主卫 ${yuan(1500)} + 客卫 ${yuan(2000)}）+ 花洒 ${yuan(knownOf('COST-100-03'))} + 龙头下水角阀及通用五金 ${yuan(knownOf('COST-100-04'))} + 主卫固定玻璃 ${yuan(knownOf('COST-100-05'))} = 已知金额 ${yuan(knownAmount)}。PKG-100 的 estimated_need_cny ${yuan(need)} 保留为历史询价目标（其中含已退场的客卫固定玻璃目标900）；2026-12-07 客卫改三联动门1樘，价格待销售报价、缺口未知，另列未定价行，不用0/900/1500顶替。不含浴霸：COST-100-06 业主自购待决策（QR-2026-10-05-01 ${yuan(1362)}）known_cny=null，未计入`,
    });
  }

  // ── 橱柜（PKG-110）：estimated_need，构成断言 ──
  {
    const need = needOf(control, 'PKG-110');
    assertDecomposition('cost-cabinet', [12000, 1500], need);
    rows.push({
      id: 'cost-cabinet',
      name: '橱柜及台面',
      packageIds: ['PKG-110'],
      amountCny: need,
      grade: '报价轮实算',
      tier: 'provisional',
      tierReason: '报价轮目标构成、两轮询价均 pending_quote，未锁价',
      coversItems: ['COST-110-01', 'COST-110-02', 'COST-110-03', 'COST-110-04', 'COST-110-05', 'QR-2026-10-03-20', 'QR-2026-10-03-21'],
      derivation: `业主询价轮次（QR-2026-10-03-20/21）：橱柜 + PET 柜门 + 20mm 石英石目标 ${yuan(12000)} + 水槽与厨房龙头约 ${yuan(1500)} = PKG-110 的 estimated_need_cny ${yuan(need)}`,
    });
  }

  // ── 灯具（PKG-120）：计算器科目 lighting 候选价 ──
  {
    const lighting = cat('lighting');
    if (lighting.actual !== 0 || (lighting.verifiedActual ?? 0) !== 0) {
      throw new Error('cost summary: 科目 lighting 构成已变化（出现 actual/已取证金额），请重新裁定灯具行');
    }
    const amount = Math.round(lighting.candidateActual ?? 0);
    if (amount <= 0) throw new Error('cost summary: 科目 lighting 无候选价，灯具行无来源');
    rows.push({
      id: 'cost-lighting',
      name: '基础灯具',
      packageIds: ['PKG-120'],
      amountCny: amount,
      grade: '候选价',
      tier: 'provisional',
      tierReason: '选品候选价、未取证未成交',
      // 本行只有灯具本体候选价；-02 安装人工的合同包含关系未确认，另列待核。
      coversItems: ['COST-120-01'],
      derivation: `选品候选价：config/materials.yaml 的 lighting_01 ${yuan(amount)} × 1 套（计算器科目 lighting 的 candidateActual）；QR-2026-10-03-23 的 ${yuan(qrOf(control, 'QR-2026-10-03-23').owner_target_cny)} 是询价目标、非价格，不采用`,
    });
  }

  // ── 烟灶（油烟机）不设行：控制源归家电包（PKG-160），本表范围排除家电 ──
  // 科目 range_hood 的候选价只登记在文末「防双算/范围外登记」，不计入合计
  // （2026-10-23 复核 P2：原定价行与本表范围说明自相矛盾，已移除）。

  const unpriced: CostRow[] = [
    {
      id: 'unpriced-property-fees',
      name: '物业手续与物业收费',
      packageIds: ['PKG-005'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-005-01', 'COST-005-02'],
      derivation: '量未建模：金额以物业收费通知与票据为准（COST-005-01/02 均为 notice_pending）；其中可退押金属临时现金占用、非最终成本，须与本表分开记账',
    },
    {
      id: 'unpriced-waterproof-material',
      name: '防水材料',
      packageIds: ['PKG-050'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-050-01', 'COST-050-02'],
      derivation: '量未建模：COST-050-01/02 待量房后按面积、高度、涂刷遍数报价（site_measurement_pending）；base.json 的 waterproof 无材料价、无对应选品 topic。人工已按算量费率计入定价行',
    },
    {
      id: 'unpriced-shower-door-gbath',
      name: '客卫三联动淋浴门',
      packageIds: ['PKG-100'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-100-05', 'QR-2026-10-03-18'],
      derivation: '量已声明：三联动吊轨推拉门1樘，东端叠收、干区框带0.08、门高2.10推定、轨道上结构板或梁、贴砖后复尺。销售报价未取得，缺口未知；不得用旧客卫固定玻璃900目标或主卫固定玻璃1500候选价顶替',
    },
    {
      id: 'unpriced-doors',
      name: '室内门及厨房门',
      packageIds: ['PKG-090'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-090-01', 'COST-090-02', 'COST-090-03', 'COST-090-04', 'QR-2026-10-03-11', 'QR-2026-10-03-12'],
      derivation: '量已声明：室内门 4 樘 + 卫生间门 2 樘 + 厨房联动玻璃推拉门 1 组（COST-090-01/02/03，quote_pending），门洞修正待复尺；门扇价格待询价（计算器 door_count 未接通家具清单、当前为 0，不构成价格）',
    },
    {
      id: 'unpriced-waterheater-penetrations',
      name: '热水器穿墙开孔、套管与修补',
      packageIds: ['PKG-020'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-020-05'],
      derivation: '量已声明：生活阳台南墙 w_balc_south 东段 2 个物理孔（热水共段 φ40 @h0.18、回水 φ32 @h0.35；2026-12-15 热水器迁生活阳台西墙后排烟/冷水/燃气均不穿墙），含机械开孔、套管、封堵与两侧修补；现场有可用预留孔时逐孔核减，报价待取得',
    },
    {
      id: 'unpriced-switch-panels',
      name: '开关插座面板与基础智能',
      packageIds: ['PKG-125'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-125-01', 'COST-125-02', 'QR-2026-10-03-22'],
      derivation: `量已算出：面板点位 ${panels.lightControl} 只灯控 + ${panels.socket} 只普通插座 + ${panels.floorSocket} 只地插 + ${panels.network} 个网口面板，合计 ${panels.total} 个面板点（COST-125-01，quantity_pending；按 config/electrical.yaml 的 type 实数派生），智能开关 11 只 + 无线 6 只 + 网关 0–1 台待选型（COST-125-02，selection_pending）；面板选品未定价。计算器 switch_socket 候选 ¥18 与 smart_home 一口价候选均为占位价、无逐项构成，不采用`,
    },
    {
      id: 'unpriced-finishing',
      name: '踢脚线、收边与竣工保洁',
      packageIds: ['PKG-135'],
      amountCny: null,
      grade: '未定价',
      coversItems: ['COST-135-01', 'COST-135-02', 'COST-135-03', 'COST-135-04', 'QR-2026-10-03-13'],
      derivation: '量未算出：踢脚线长度待完成面复核（COST-135-01，quantity_pending）、收边位置清单未形成（COST-135-02，scope_schedule_pending）、验收缺陷修复待责任判定、竣工保洁按面积报价未取得（COST-135-04，quote_pending）',
    },
  ];

  // 待核清单：金额未定或归属未决的在册事项（去重 / 合同包含 / 范围对齐 / 待决策）。
  // 每条都由覆盖检查与 control.yaml 的扫描结果对齐——这里漏登任何一条在册未决
  // 条目，构建就会抛错（见 assertCoverage），不许靠人记得补。
  // 每条的 countedStatus 按注脚事实逐条裁定（复审 P2，口径见 PendingCountedStatus）：
  //  counted（4 条）——防水人工去重（¥366 已在防水人工行、待核对是否与瓦工池重叠）、
  //    封槽界面（封槽料金额已在水电卡辅材包干内、待核的只是与涂装的划界）、
  //    线控器确认（金额已按业主口述含于空调合同、待核的只是门店书面确认）、
  //    清运核重（¥1,059 已在拆改行实付锚内、待核对物业收费是否已含）；
  //  uncertain（3 条）——灯具安装人工、面板安装人工（是否已含于水电合同未
  //    定）、墙地面找平（是否含于瓦工人工预算池未明示——候选包含方是现行定
  //    价行内的瓦工池，按 uncertain 的自有定义「是否已含未定」改判，自主扫
  //    描 C1；与搬运退补区分：搬运的待决是未来施工合同的范围、无现行定价
  //    行可含，仍判 uncounted）；
  //  uncounted（10 条）——小砖条人工、包管板材与砂浆主材、燃气管道费、空调合同外增量（COST-030-02
  //    待核面）、空调可能增项、搬运退补、南阳台范围、吊顶龙骨、闭水责任、
  //    固定柜体：注脚均明示未计入任何定价行；其中含或然/待裁定/范围未定项，
  //    须确认纳入一期、实际发生且未被其他行包含后才进总额。
  // 包管派生量与泥瓦行同取一次 takeoff（Codex blocking②）：注脚里的条数/面积/体积
  // 不许手抄常量；control.yaml 登记侧由 c.masonry_pipe_box_*_parity 对账。
  const pipeBoxTakeoff = loadMasonryTakeoff(catalog);
  const pipeBoxPrices = pipeBoxCosts(
    {
      singleCount: pipeBoxTakeoff.pipeBoxSingleCount,
      doubleCount: pipeBoxTakeoff.pipeBoxDoubleCount,
      boardSqm: pipeBoxTakeoff.pipeBoxBoardSqm,
      mortarCum: pipeBoxTakeoff.pipeBoxMortarCum,
    },
    masonryCard,
  );
  const pipeBoxLabor = pipeBoxLaborPrices(masonryCard);
  const pipeBoxMaterial = pipeBoxMaterialPrices(masonryCard);
  const pipeBoxLaborCny = pipeBoxPrices.laborCny;
  const pipeBoxBoardCny = pipeBoxPrices.boardCny;
  const pipeBoxMortarCny = pipeBoxPrices.mortarCny;
  // 盒面贴砖人工费率（Codex review 5937110969 major）：不许手写 50/㎡——与泥瓦行
  // 同读生效卡 resolveActiveMasonryRates（选型规格 → wall_rates 行），选型一变
  // （如改 600×1200 → 65）费率跟变；回落给了数（非卡价）时抛错，不许悄悄按旧价；
  // 合法待报价（per_unit null）时注脚显形待报价，不阻断成本总表。
  // 直接报价与规格行命中都是合法卡价（Codex review 5938395280 major），
  // 判据见 pipeBoxTileLaborNote。
  const wallTileLaborRate = resolveActiveMasonryRates(
    loadMasonryQuotes(),
    masonryQuoteFallback(JSON.parse(readFileSync('config/budget/base.json', 'utf8')).categories),
    masonrySpecSelection(catalog, scheme, loadFloorRoomSplit()),
  ).wall_tile;
  const wallTileLabor = pipeBoxTileLaborNote(wallTileLaborRate, pipeBoxTakeoff.pipeBoxTileSqm);
  const wallTileLaborPerSqm = wallTileLabor.perSqm;
  const pendingChecks: PendingEntry[] = [
    {
      id: 'pending-sill-tile-labor',
      name: '窗边台小砖条等特殊铺贴人工',
      packageIds: ['PKG-060'],
      statusLabel: 'quote_pending · 待书面报价',
      countedStatus: 'uncounted',
      note: `未计入泥瓦行：低反坎约 29.84 m × ${yuan(20)}/m 名义约 ${yuan(597)}、本轮增量约 ${yuan(394)}（DEC-2026-10-07-R05/R11 登记费率锚点）；若瓦工按常规墙地砖人工一并报价则去重、不得双计，宽飘窗台面贴砖另案核价。另：包管人工 ${pipeBoxTakeoff.pipeBoxCount} 条（单管 ${pipeBoxTakeoff.pipeBoxSingleCount} × ${yuan(pipeBoxLabor.singleCnyPerBox)} + 双管 ${pipeBoxTakeoff.pipeBoxDoubleCount} × ${yuan(pipeBoxLabor.doubleCnyPerBox)}）= ${yuan(pipeBoxLaborCny)}（主卫/客卫/厨房，infer——量房 11-27 复核；费率锚点 config/masonry-labor.yaml 生效卡 extras「卫生间贴砖灌砂浆包管」，生成器实读该行），待书面报价、未计入 need；单管 ¥${pipeBoxLabor.singleCnyPerBox}/条含贴砖，而盒面 ${qty(pipeBoxTakeoff.pipeBoxTileSqm, 3)}㎡ 已进 totalTileSqm、${wallTileLabor.fragment}，书面报价须确认拆分、不得双计；客卫壁龛 ${masonryTakeoffForNiche.nicheCount} 个单层 × ${yuan(nichePrices.singleCnyPerNiche)} = ${yuan(nichePrices.laborCny)}（费率锚点 config/masonry-labor.yaml 生效卡 extras「壁龛」），待书面报价、未计入 need；内衬/防水/美缝展开面积因净深/板厚未定另待瓦工报价`,
      coversItems: ['COST-060-05'],
    },
    {
      id: 'pending-pipe-box-materials',
      name: '包管板材与砂浆主材',
      packageIds: ['PKG-060'],
      statusLabel: 'quote_pending · 待供应商确认',
      countedStatus: 'uncounted',
      note: `未计入泥瓦行：9mm 纤维水泥压力板 ${qty(pipeBoxTakeoff.pipeBoxBoardSqm, 3)}㎡ × ${yuan(pipeBoxMaterial.boardCnyPerSqm)}/㎡ ≈ ${yuan(pipeBoxBoardCny)} + 灌砂浆 ${qty(pipeBoxTakeoff.pipeBoxMortarCum, 4)}m³ × ${yuan(pipeBoxMaterial.mortarCnyPerCum)}/m³ ≈ ${yuan(pipeBoxMortarCny)}，合计约 ${yuan(pipeBoxBoardCny + pipeBoxMortarCny)}；量自 shared/masonry-takeoff.ts 的 pipe_box 声明派生（${pipeBoxTakeoff.pipeBoxCount} 条：单管 ${pipeBoxTakeoff.pipeBoxSingleCount}、双管 ${pipeBoxTakeoff.pipeBoxDoubleCount}，infer——量房 11-27 复核）。板材与砂浆单价均为市场价 infer/待核实（非门店成交价），锚点 config/masonry-labor.yaml 生效卡 domain.pipe_box_material_reference（生成器实读该登记）；辅材由谁供应仍未知，待供应商确认后计入`,
      coversItems: ['COST-060-09'],
    },
    {
      id: 'pending-lighting-install-labor',
      name: '灯具安装和调试人工',
      packageIds: ['PKG-120'],
      statusLabel: 'duplication_check_required · 待确认合同包含',
      countedStatus: 'uncertain',
      note: '灯具行只有灯具本体候选价；本项待明确是否包含开孔、组装、安装和故障排查，避免与水电人工重复计取',
      coversItems: ['COST-120-02'],
    },
    {
      id: 'pending-panel-install-labor',
      name: '面板安装标识和调试人工',
      packageIds: ['PKG-125'],
      statusLabel: 'duplication_check_required · 待确认合同包含',
      countedStatus: 'uncertain',
      note: '待核对是否包含在水电合同中；面板本体在未定价清单内，本项只涉逐点安装、测试与配电箱回路标识人工',
      coversItems: ['COST-125-03'],
    },
    {
      id: 'pending-waterproof-dedup',
      name: '防水人工去重确认',
      packageIds: ['PKG-050', 'PKG-060'],
      statusLabel: 'dedup_rule 未关闭 · 待最终报价核对',
      countedStatus: 'counted',
      note: `QR-2026-10-03-03 的 dedup_rule 明文：若瓦工 ${yuan(18500)} 预算池已含防水人工，最终报价必须去重。关闭前防水人工 ${yuan(366)} 只入暂估层，且不得与泥瓦行重复主张`,
      coversItems: ['QR-2026-10-03-03'],
    },
    {
      id: 'pending-gas-piping',
      name: '燃气管道改造或移位费',
      packageIds: ['PKG-040'],
      statusLabel: 'quote_pending · 燃气公司单独结算',
      countedStatus: 'uncounted',
      note: `须由燃气公司或其授权单位施工、单独报价单独结算，不在水电报价卡范围内，未计入水电行；参考同类实付约 ${yuan(570)}，以燃气公司书面报价为准`,
      coversItems: ['COST-040-09'],
    },
    {
      id: 'pending-mep-paint-interface',
      name: '封槽料与基层修补的界面划分（水电/涂装）',
      packageIds: ['PKG-040', 'PKG-080'],
      statusLabel: 'interface_pending · 待书面划清',
      countedStatus: 'counted',
      note: 'COST-040-15（封槽料与阴阳角网格布）金额已在水电报价卡辅材包干内计一次（水电行在册），本条待核的不是金额而是界面：它属水电开槽后的收口，与 PKG-080 基层修补的边界须书面划清（control 原文），防两边都说含或两边都不含。与水电行双归属登记（DUAL_ATTRIBUTIONS 已声明）：金额在水电行、界面事项在本清单',
      coversItems: ['COST-040-15'],
    },
    {
      id: 'pending-hvac-excluded-extras',
      name: '空调合同明确不含项（风口加长/复合风管/税）',
      packageIds: ['PKG-030'],
      statusLabel: 'site_measurement_pending · 合同外增量',
      countedStatus: 'uncounted',
      note: `据合同附件备注转录（evidence-notes）核清方向：风口加长 ${yuan(100)}/米、复合风管、不含税均不含于 ${yuan(36000)} 合同额（DEC-2026-10-04-R1/R2）；备注 2/5 原文页未归档、原件核验待办见 pending-site-data #39 ⑥，现为转录级证据；铜管主体在签约行内，本项只登记合同外增量，金额待最终风口布置图核定`,
      coversItems: ['COST-030-02'],
    },
    {
      id: 'pending-hvac-risk-extras',
      name: '空调可能增项（运输/高空/超长管等）',
      packageIds: ['PKG-030'],
      statusLabel: 'risk_pending · 触发条件未定',
      countedStatus: 'uncounted',
      note: '可能增加费用的触发条件和单价必须在合同中写明，现未计入任何行',
      coversItems: ['COST-030-06'],
    },
    {
      id: 'pending-hvac-controller-confirmation',
      name: '空调线控器书面确认（型号/数量/对码/线芯数）',
      packageIds: ['PKG-030'],
      statusLabel: 'vendor_written_confirmation_pending · 待门店书面确认',
      countedStatus: 'counted',
      note: `金额已按业主 2026-10-12 口述含于空调行（路径 A：含在 ${yuan(36000)} 内、增量 ¥0），本条待核的不是金额而是门店书面确认四项：① 型号须 KJRF-90RT/MW（错配驱动不了双出风摆风与水泵功能）② 数量 6 只 ③ 安装对码责任与是否另收费 ④ 控制线芯数（同族 2/4/5 芯未定，封槽后不可逆）。与签约行双归属登记（DUAL_ATTRIBUTIONS 已声明）：钱在合同行、确认事项在本清单，口述不等于书面闭环`,
      coversItems: ['COST-030-07'],
    },
    {
      id: 'pending-masonry-leveling',
      name: '墙地面找平',
      packageIds: ['PKG-060'],
      statusLabel: 'site_measurement_pending · 待量房',
      countedStatus: 'uncertain',
      note: '待现场测量平整度，超厚找平的触发条件和单价另列；是否含于瓦工人工预算池未明示，未计入泥瓦行构成——因「是否已含」未定，本条计入状态按定义判「待确认是否已含」：确认含于池则不另计，未含则按实测另计',
      coversItems: ['COST-060-03'],
    },
    {
      id: 'pending-masonry-logistics',
      name: '搬运上楼和材料退补',
      packageIds: ['PKG-060'],
      statusLabel: 'contract_scope_pending · 待合同说明',
      countedStatus: 'uncounted',
      note: '电梯搬运上楼费及剩余材料处理待合同说明，未计入泥瓦行构成',
      coversItems: ['COST-060-06'],
    },
    {
      id: 'pending-south-balcony-tiling',
      name: '南阳台铺贴范围',
      packageIds: ['PKG-060'],
      statusLabel: 'alignment_required · 范围待对齐',
      countedStatus: 'uncounted',
      note: '铺贴范围待对齐；范围变化会改变泥瓦算量与 estimated_need，现状按未含处理',
      coversItems: ['COST-060-07'],
    },
    {
      id: 'pending-ceiling-keel',
      name: '吊顶龙骨材料',
      packageIds: ['PKG-070'],
      statusLabel: 'quantity_pending · 含否待确认',
      countedStatus: 'uncounted',
      note: 'QR-2026-10-03-09 的 dedup_rule 称龙骨材料（COST-070-01）未含在本项；吊顶定标目标是否含龙骨待拆项报价确认，未单独计入吊顶行构成',
      coversItems: ['COST-070-01'],
    },
    {
      id: 'pending-master-bay-arc-collar',
      name: '主卧西南转角弧形收口板',
      packageIds: ['PKG-070'],
      statusLabel: 'quote_pending · 待报价',
      countedStatus: 'uncounted',
      note: '2026-12-15 业主裁定做弧形收口板：顺弧包住 curtain_master_west 轨道 SW 圆角弧段（声明弧 R0.435、圆心 (0.8954,8.885)，shared/arc-polyline.ts 实算弧长 0.6833m）、材质同相邻薄窗帘盒；数量显形（COST-070-05 quantity_declared.arc_collar_linear），单价待报价、金额不编，未计入吊顶行构成',
      coversItems: ['COST-070-05'],
    },
    {
      id: 'pending-flood-test-liability',
      name: '闭水试验及问题重做责任',
      packageIds: ['PKG-050'],
      statusLabel: 'contract_scope_pending · 待防水合同写明',
      countedStatus: 'uncounted',
      note: '测试时长、楼下检查和不合格后的返工责任待防水合同写清；防水行现只计涂刷人工，闭水人工未单独计价',
      coversItems: ['COST-050-03'],
    },
    {
      id: 'pending-demolition-haulage-dedup',
      name: '物业垃圾清运费核重',
      packageIds: ['PKG-020', 'PKG-005'],
      statusLabel: 'duplication_check_required · 待票据核对',
      countedStatus: 'counted',
      note: `如果物业收费中已含垃圾清运费，拆改行实付锚中的 ${yuan(1059)} 不得重复支付，以物业票据和施工合同核对为准`,
      coversItems: ['COST-020-04'],
    },
    {
      id: 'pending-fixed-cabinetry',
      name: '固定柜体（衣柜/玄关柜等扩展硬装）',
      packageIds: [],
      statusLabel: 'pending_decision · 业主待决策',
      countedStatus: 'uncounted',
      note: `QR-2026-10-03-26 登记的扩展硬装询价，目标 ${yuan(18000)} 是目标非价格；是否纳入一期硬装待业主决策，未计入任何行（橱柜行只是厨房橱柜）`,
      coversItems: ['QR-2026-10-03-26'],
    },
  ];

  // 不计价登记：未决条目经裁定不进本表（业主自购 / 同范围未采用 / 合同包含），逐条带理由。
  const bathHeaterQr = qrOf(control, 'QR-2026-10-05-01');
  const excludedItems: ExcludedItem[] = [
    { item: 'COST-100-06', label: '卫生间取暖换气设备（浴霸 ×2）', reason: `业主定标自购（DEC-2026-10-05-R3），不属施工成本支出口径，未计入；与 QR-2026-10-05-01 同项，洁具行推导已显形` },
    { item: 'QR-2026-10-05-01', label: '奥普 S2-Air 浴霸询价登记', reason: `与 COST-100-06 同项：业主自购待决策，当前观察价 ${yuan(bathHeaterQr.owner_current_cny)}（非成交价），未计入` },
    { item: 'QR-2026-10-03-02', label: '水电改造打包询价', reason: '同范围未采用：本表水电以生效报价卡实算为准；本轮回价后须与卡对账去重，不得叠加' },
    { item: 'QR-2026-10-03-10', label: '墙顶面涂装询价', reason: `同范围未采用：涂装行以科目算量费率 + 候选价计价；本轮目标 ${yuan(11000)} 非价格` },
    { item: 'QR-2026-10-03-23', label: '基础灯具询价', reason: `目标 ${yuan(3000)} 非价格，未采用：灯具行以选品候选价计价（推导已注明）` },
    { item: 'QR-2026-10-03-25', label: '成品保护/垃圾清运/零星修补询价', reason: 'PKG-010 拟包含在施工合同中（contract_inclusion_pending），目标为待拆分候选、非价格，见「不单独计价」' },
  ];

  const excluded: ExcludedFigure[] = [
    { label: '科目 masonry（人工 + 地砖/墙砖候选）', amountCny: categoryTotal('masonry'), reason: '与泥瓦行同范围：包口径 estimated_need 为业主轮次口径，优先' },
    { label: '科目 water_electric（人工一口价 + 候选）', amountCny: categoryTotal('water_electric'), reason: '与水电行同范围：报价卡实算优先；且其候选混有热水器（属家电包）与开关插座占位价' },
    { label: '科目 kitchen_cabinet（柜体 + 台面候选）', amountCny: categoryTotal('kitchen_cabinet'), reason: '与橱柜行同范围：包口径 estimated_need 优先' },
    { label: '科目 sanitary（洁具安装人工）', amountCny: categoryTotal('sanitary'), reason: '只是安装人工（200 元/件 × 点位数），洁具本体在洁具行内' },
    { label: '科目 carpentry（吊顶板面人工）', amountCny: categoryTotal('carpentry'), reason: '与吊顶行同范围：只是板面人工，吊顶行是定标全包目标' },
    { label: '科目 miscellaneous（通用五金候选）', amountCny: categoryTotal('miscellaneous'), reason: 'hardware_01 候选与洁具行构成里的通用五金同范围' },
    { label: '科目 smart_home（一口价候选）', amountCny: categoryTotal('smart_home'), reason: '占位选品、无逐项构成；PKG-125 组件口径为未定价，不足以据此定价' },
    { label: '科目 hvac（选品镜像）', amountCny: categoryTotal('hvac'), reason: '与空调合同同额：来源以 control.yaml 的 contracted_cny 为准，科目侧只是镜像' },
    { label: '科目 range_hood（油烟机候选价）', amountCny: categoryTotal('range_hood'), reason: '范围外：油烟机在控制源归家电包（PKG-160），本表口径说明明确排除家电；其候选价在家电口径另行处理，不计入硬装合计' },
  ];

  // 待核分类完整性：每条待核条目必须已裁定计入状态（countedStatus），缺失即抛错
  // （复审 P2：总述与清单按此分类表述，分类缺位会让读者无从判断该不该往总额加）。
  assertPendingClassifications(pendingChecks);
  // 层级完整性：每条定价行必须已在登记处裁定 tier 与理由，缺失即抛错（不许渲染层猜）；
  // 声称已核实的行还要过层级守卫——凭 verifiedBasis 断言来源此刻仍是锁定状态，
  // 来源状态变未决（生效卡换成 baseline、合同凭据缺失）时生成失败，不许静默沿用旧层级。
  for (const row of rows) {
    if (!row.tier || !row.tierReason) {
      throw new Error(`cost summary: 定价行 ${row.id} 缺核实层级裁定（tier/tierReason）——请先在 cost-summary.ts 登记处裁定，再重新生成`);
    }
    if (row.tier === 'verified') assertVerifiedTierBasis(row.id, row.verifiedBasis, control);
  }
  const coverage = assertCoverage(control, rows, unpriced, pendingChecks, excludedItems);
  const verifiedSubtotalCny = rows.filter((row) => row.tier === 'verified').reduce((sum, row) => sum + (row.amountCny ?? 0), 0);
  const provisionalSubtotalCny = rows.filter((row) => row.tier === 'provisional').reduce((sum, row) => sum + (row.amountCny ?? 0), 0);
  const knownSubtotalCny = verifiedSubtotalCny + provisionalSubtotalCny;
  return {
    rows,
    unpriced,
    pendingChecks,
    excludedItems,
    coverage,
    notSeparate: [
      { name: '施工现场保护与施工位置标记', packageIds: ['PKG-010'], note: 'funding_status 为 contract_inclusion_pending：拟包含在施工合同中，未落实为合同条款前不计价（QR-2026-10-03-25 的目标为待拆分候选、非价格）' },
      { name: '中央空调第二次安装与调试', packageIds: ['PKG-140'], note: '含在中央空调行（PKG-030 合同，included_in_other_package），不另计' },
      { name: '基础硬装后的临时入住放行', packageIds: ['PKG-142'], note: '流程放行包，无独立成本' },
      { name: '竣工联合验收、整改与资料移交', packageIds: ['PKG-170'], note: '验收流程包，无独立成本' },
      { name: '硬装预备金', packageIds: ['PKG-900'], note: '预算储备，不是成本，按本表口径不列' },
    ],
    excluded,
    verifiedSubtotalCny,
    provisionalSubtotalCny,
    knownSubtotalCny,
  };
}

export function renderCostSummary(data: CostSummaryData, headerText: string): string {
  const escapeCell = (value: unknown) => String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', '<br>');
  let markdown = headerText;
  markdown += '本表是**成本**总表，不是预算表：每一行都是按当前数据实际算出或已有来源的价格，并标注成色与推导；没有真实价格的项目只登记为「未定价」、金额或归属未决的登记为「待核」——未定价与待核条目本身都不填金额；但待核中标注「已计入」的，所涉金额已含在定价行里（不重复计，计入状态见下「未定价与待核」），其余待核与未定价一样不计入合计。\n\n';
  markdown += '## 口径说明\n\n';
  markdown += '- **范围**：一期硬装，**含中央空调**（hvac 池并入本表，不单列）。家具、家电、窗帘、设计准备等其他预算池不在本表。\n';
  markdown += '- **无预算数**：本表任何一行都不取 planned_cny / 批准额；预算口径见 [一期预算控制表](budget.md)。\n';
  markdown += '- **小计分三层**：**已核实小计** = 金额已锁定且无未决去重/待报价标记的行——合同行须有 contracted_cny 与询价轮次 contract 登记块（轮次 status 须 locked），且生成器核对登记金额与 locked_cny、contracted_cny 三方一致、deal_status 为 signed、登记的合同原件逐条实算 sha256 与登记钉死值一致，并按 contract_ref 核对决策章节存在、含成交事实表述且登记金额在章节中锚定到总价表述（金额权威值只认登记，DEC 只作总价锚定核对、不作辖域提取）；报价卡行须生效卡 status 为锁定类（contracted）且全行计价、无待报价行，生成器另回原卡核对承包商名、报价日期与书面报价证据（evidence.kind 须为 written_quote，费率不得取自公开参考价、费率行级证据若存在亦须为 written_quote）；**暂估小计** = 其余未锁价等级的行（封顶价、预算池、候选价、定标目标、参考实付、定额暂估、业主基线卡实算，以及带未关闭去重规则的实算行）；**已知合计** = 两者之和，只是已定价行的总和，**不得读作已核实成本**。层级不是静态标签：生成器逐行凭来源凭据断言（合同登记与归档原件/原卡凭据在构建时读取核对），来源状态变未决即生成失败；每行的层级与理由登记在生成器中，逐行可查。\n';
  const pendingCountedN = data.pendingChecks.filter((entry) => entry.countedStatus === 'counted').length;
  const pendingUncountedN = data.pendingChecks.filter((entry) => entry.countedStatus === 'uncounted').length;
  const pendingUncertainN = data.pendingChecks.filter((entry) => entry.countedStatus === 'uncertain').length;
  // 未定价概述不得把可退押金笼统称作必花项（复审四轮）：未定价条目中承接
  // COST-005-02（可退装修押金）的条数由登记生成，在概述里单列说明——押金
  // 是临时现金占用、不是最终成本（control.yaml 该组件名本身即此口径）。
  const depositBearingUnpricedN = data.unpriced.filter((row) => (row.coversItems ?? []).includes('COST-005-02')).length;
  const depositNote = depositBearingUnpricedN > 0
    ? `，但其中 ${depositBearingUnpricedN} 项（物业手续与物业收费）内含可退装修押金（COST-005-02）——押金是临时现金占用、验收后退回，不是最终成本，该项不得整体读作必花支出`
    : '';
  markdown += `- 未定价与待核对总额的影响必须按**计入状态**分别看（下列条数由清单登记生成）：**未计入**的（未定价 ${data.unpriced.length} 项 + 待核未计入 ${pendingUncountedN} 项）尚未计入合计：未定价的以必花项为主、取得价格后计入${depositNote}；待核未计入的含或然项（触发条件成立才发生，如空调可能增项）、待业主裁定项（如固定柜体是否纳入一期）与范围未定项（如南阳台铺贴范围可能缩小），只有在**确认纳入一期、实际发生、且未被其他定价行包含**后才计入并增加总额，未触发、裁定不纳入或范围缩减的则不计；**已计入**的（待核 ${pendingCountedN} 项）金额已经在定价行里，只是界面划分、书面确认或去重核对尚未关闭——**不得再把它们作为新费用往总额上加一遍**；事项关闭时以核对结果对已计金额做修正（去重坐实则扣回、确认未含则补计），已计金额可增可减；**待确认是否已含**的（待核 ${pendingUncertainN} 项）以确认结果为准，确认前不预断增减。同时，已知合计含未锁定的暂估金额（结算时可能调减），个别款项还是可退押金性质（如物业可退装修押金，只是临时现金占用、不是最终成本）——真实总成本以正式报价与结算为准，不必然高于、也不必然低于已知合计。\n`;
  markdown += '- **覆盖检查**：生成时全量扫描 `schedule/phase-1/control.yaml` 的成本组件与询价轮次登记，凡状态未决或去重未关闭的条目必须登记归属（计入定价行 / 未定价与待核 / 不计价登记），缺一即生成失败——未定价与待核清单不是手写名单。同一条目同时属两个分类（双归属）必须在生成器中显式声明并附理由，未声明的多重归属、出现在三个及以上分类、或被两条定价行重复计入，同样使生成失败。\n';
  markdown += '- **成色定义**：已签约 = 已转合同的成交价；报价卡实算 = 算量引擎实算量 × 生效报价卡单价；报价轮实算 = 业主询价轮次逐项构成的实算目标；定标目标 = 业主定标时裁定的目标价、非成交价；参考实付 = 同户型已发生的实付锚、非本户报价；算量费率 = 算量面积 × 静态费率（人工）；候选价 = 当前选品的候选价、未取证未成交；定额暂估 = 按定额登记的暂估额、非算量非报价。\n';
  markdown += '- **数据源**：`schedule/phase-1/control.yaml`（合同额、estimated_need、询价轮次）、`server/budget-calculator.ts` 科目快照（量 × 选品价）、`shared/mep-takeoff.ts` 算量 × `config/mep-quotes.yaml` 生效报价卡。映射裁定与防双算理由固化在 `scripts/schedule/cost-summary.ts` 文件头。\n\n';
  markdown += '## 硬装成本（含中央空调）\n\n';
  markdown += '| 项目 | 归属工作包 | 成本 | 成色 | 推导 |\n|---|---|---:|---|---|\n';
  for (const row of data.rows) {
    markdown += `| ${escapeCell(row.name)} | ${row.packageIds.join('、') || '—'} | ${row.amountCny == null ? '—' : yuan(row.amountCny)} | ${escapeCell(row.grade)} | ${escapeCell(row.derivation)} |\n`;
  }
  markdown += `| **已核实小计** | | **${yuan(data.verifiedSubtotalCny)}** | | 金额已锁定且无未决去重/待报价标记的行之和（已核实口径见上「小计分三层」） |\n`;
  markdown += `| **暂估小计** | | **${yuan(data.provisionalSubtotalCny)}** | | 未锁价等级的行之和（封顶/预算池/候选/目标/参考/暂估/待去重） |\n`;
  markdown += `| **已知合计（不含未定价）** | | **${yuan(data.knownSubtotalCny)}** | | 已核实 + 暂估，共 ${data.rows.length} 行；未定价 ${data.unpriced.length} 项不在内；待核 ${data.pendingChecks.length} 项不在本表逐行列示，其中已计入 ${pendingCountedN} 项的金额已含于定价行，本行不是已核实成本 |\n`;
  markdown += '\n## 未定价与待核（计入状态逐条标注）\n\n';
  markdown += '「未定价」= 尚无真实价格（以必花项为主；物业手续与物业收费一条内含可退装修押金，属临时现金占用、非最终成本，见该条推导）；「待核」= 金额或归属未决（去重未关闭、合同包含未确认、范围未对齐、待决策）。待核条目逐条标注**计入状态**：「已计入 · 待确认」= 金额已在定价行内、不得作为新费用再加，事项关闭时按核对结果修正已计金额（可增可减）；「未计入 · 待定价」= 金额不在合计内，确认纳入一期、实际发生且未被其他定价行包含后才计入并增加总额（或然项未触发、裁定不纳入、范围缩减的则不计）；「待确认是否已含」= 是否已含于合同未定、以确认为准。本清单由覆盖检查对着 control.yaml 全量扫描生成，漏登在册未决条目时本表生成失败（见文末覆盖登记）。\n\n';
  markdown += '| 项目 | 归属工作包 | 成本 | 状态与现状 |\n|---|---|---|---|\n';
  for (const row of data.unpriced) {
    markdown += `| ${escapeCell(row.name)} | ${row.packageIds.join('、') || '—'} | 未定价 | ${escapeCell(row.derivation)} |\n`;
  }
  for (const entry of data.pendingChecks) {
    markdown += `| ${escapeCell(entry.name)} | ${entry.packageIds.join('、') || '—'} | 待核 | ${PENDING_COUNTED_STATUS_LABELS[entry.countedStatus]}｜${escapeCell(entry.statusLabel)}：${escapeCell(entry.note)} |\n`;
  }
  markdown += '\n## 不单独计价\n\n';
  for (const item of data.notSeparate) {
    markdown += `- **${escapeCell(item.name)}**（${item.packageIds.join('、')}）：${escapeCell(item.note)}。\n`;
  }
  markdown += '\n## 防双算与范围外登记（科目侧数字，未采用）\n\n';
  markdown += '计算器科目视图与本表是同一所房子的两套切分：下列科目数字与上表行同范围、或属本表范围外，一律不计入合计，只登记备查。\n\n';
  markdown += '| 科目侧数字 | 金额 | 不采用理由 |\n|---|---:|---|\n';
  for (const figure of data.excluded) {
    markdown += `| ${escapeCell(figure.label)} | ${yuan(figure.amountCny)} | ${escapeCell(figure.reason)} |\n`;
  }
  markdown += '\n## 不计价登记（未决条目的排除归属）\n\n';
  markdown += '下列在册未决条目经裁定不进本表金额，逐条带理由；与「未定价与待核」的区别是：它们已有明确处置（自购/未采用/合同包含），不是悬而未决。\n\n';
  markdown += '| 条目 | 内容 | 不计价理由 |\n|---|---|---|\n';
  for (const item of data.excludedItems) {
    markdown += `| ${escapeCell(item.item)} | ${escapeCell(item.label)} | ${escapeCell(item.reason)} |\n`;
  }
  markdown += `\n覆盖扫描：control.yaml 共 ${data.coverage.scannedComponentCount} 个成本组件、${data.coverage.scannedQuoteRoundCount} 条询价轮次登记；其中未决条目 ${data.coverage.unresolvedItemCount} 个已全部登记归属（计入定价行 ${data.coverage.countedItemCount} / 未定价与待核 ${data.coverage.pendingItemCount} / 不计价登记 ${data.coverage.excludedItemCount}）；其中双归属条目 ${data.coverage.dualAttributedItemCount} 个（${data.coverage.dualAttributedItemIds.join('、')}）同时登记在两个分类、在两类各计一次，故三类计数之和 = 未决总数 + 双归属数；范围外工作包（PKG-000 设计准备、PKG-145 窗帘、PKG-150 家具、PKG-160 家电）的 ${data.coverage.outOfScopeComponentCount} 个组件不属本表硬装范围，按包排除。（本段计数按条目计；上「未定价与待核」清单按归并条目行列示，共 ${data.unpriced.length + data.pendingChecks.length} 行——行数与条目数不相等是计数口径不同，不是漏登。）\n`;
  return markdown;
}
