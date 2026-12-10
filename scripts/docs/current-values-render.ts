/**
 * CURRENT-VALUES.md 的渲染器（文档精简批 4，2026-10-22）。
 *
 * 本表原为手抄转抄层，靠维护纪律人工同步，是典型的「第二份真相」漂移源。
 * 批 4 将其改为生成视图（与 schedule 生成视图同构）：
 *   - 能从权威源机械取值的行（计数、金额、标高、面积、型号串）由本渲染器
 *     现场从 config / 台账文件抽取，改源即变；
 *   - 只能编辑判断的行（选型串、口径注脚）保留字面文本，但其权威源文件
 *     全部纳入输入指纹——源一变，指纹即不符，verify:current-values 报红，
 *     迫使逐行复核后重跑生成，不再静默过期。
 * 生成：npm run docs:generate-current-values；校验：verify:current-values
 * （已挂 verify:all）。禁止手改 docs/CURRENT-VALUES.md。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { load as loadYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { loadOverlayDoc } from '../../server/overlay-merge.js';
import { loadMasonryTakeoff } from '../../server/budget-calculator.js';
import { countPendingComponents } from '../../shared/pending-count.js';
import { ProjectCatalog } from '../../server/project-catalog.js';

const ROOT = path.resolve(import.meta.dirname, '../..');

export const CV_INPUTS = [
  'config/model/envelope/ceiling.yaml',
  'config/electrical-topology.yaml',
  'config/electrical.yaml',
  'config/house.yaml',
  'config/hvac.yaml',
  'config/layout/model-geometry.yaml',
  'config/model/envelope/openings.yaml',
  'config/model/envelope/floor-zones.yaml',
  'config/model/envelope/finish-defaults.yaml',
  'config/materials.yaml',
  'config/mep-hvac-coordination.yaml',
  'config/tile-comparison.yaml',
  'docs/mep-construction-guidance.md',
  'schedule/phase-1/control.yaml',
  'shared/masonry-takeoff.ts',
];

export function inputsFingerprint(): string {
  const h = crypto.createHash('sha256');
  for (const rel of CV_INPUTS) {
    h.update(rel);
    h.update('\0');
    h.update(fs.readFileSync(path.join(ROOT, rel)));
    h.update('\0');
  }
  return h.digest('hex');
}

function yaml(rel: string): any {
  return loadYaml(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}
const fmt = (n: number): string => String(parseFloat(n.toFixed(3)));
const fmt2 = (n: number): string => n.toFixed(2);
const round4 = (n: number): string => String(parseFloat(n.toFixed(4)));
const round3 = (n: number): string => String(parseFloat(n.toFixed(3)));

function masonryAreas(): { wall: number; sill: number; pipeBox: number } {
  // 2026-11-07 issue #98 第三阶段 S4：贴砖带下沉为墙/构件特征后，装配改走**生产唯一入口**
  // server/budget-calculator.ts 的 loadMasonryTakeoff（此前本脚本手抄了第三份
  // config→模块输入装配，连 wall_region/sill_region 的过滤都抄了一份——面层配方一改类型名
  // 就会静默算出 0 ㎡）。面积数学仍只有 shared/masonry-takeoff.ts 一处。
  const result = loadMasonryTakeoff(ProjectCatalog.load('.'));
  return { wall: result.wallTileSqm, sill: result.sillTileSqm, pipeBox: result.pipeBoxTileSqm };
}

interface Ctx {
  control: any;
  hvac: any;
  topology: any;
  electrical: any[];
  house: any;
  ceiling: any[];
  mep: any;
  geometry: any;
  /** 卡着的构件数（pending / undeclared）——原量房手账的编号数，S2-B 起改由对象派生。 */
  pendingCount: number;
}

function loadCtx(): Ctx {
  return {
    control: yaml('schedule/phase-1/control.yaml'),
    hvac: yaml('config/hvac.yaml'),
    topology: yaml('config/electrical-topology.yaml'),
    electrical: yaml('config/electrical.yaml'),
    house: yaml('config/house.yaml'),
    ceiling: yaml('config/model/envelope/ceiling.yaml'),
    mep: yaml('config/mep-hvac-coordination.yaml'),
    geometry: yaml('config/layout/model-geometry.yaml'),
    pendingCount: countPendingComponents(),
  };
}

interface Row {
  label: string;
  value: (c: Ctx) => string;
  source: string;
  note: string | ((c: Ctx) => string);
}
interface Section {
  title: string;
  rows: Row[];
}

const plan = (c: Ctx): any => c.hvac.plans.find((p: any) => p.id === 'A2');

/**
 * 吊顶分区完成面 = 分区所在房间的板底（house.yaml rooms[].height）− 降板厚度，
 * 与 SceneBuilder 的 `buildCeilingZone(zone, room.height)` 同一式子。
 * 不用 project.floor_height（全屋 2.80 口径）：厨房板底 2.91、客餐厅 2.82，拿 2.80 去减会少 0.02～0.11m
 * （2026-12-05 前本表印 2.48 / 2.39，实际均为 2.50）。分区或房间缺失时抛错，不回落到 2.80 编数。
 */
function ceilingFinishOf(c: Ctx, zoneId: string): string {
  const zone = (c.ceiling as any[]).find((x) => x.id === zoneId);
  const room = (c.house.rooms as any[]).find((r) => r.id === zone?.room);
  if (!zone || !room || typeof room.height !== 'number' || typeof zone.thickness !== 'number') {
    throw new Error(`ceilingFinishOf：找不到分区 ${zoneId} 或其房间板底 height，无法折算完成面`);
  }
  return `${fmt2(room.height - zone.thickness)} m`;
}

const SECTIONS: Section[] = [
  {
    title: '预算与阶段',
    rows: [
      {
        label: '一期执行上限',
        value: (c) => `${c.control.control.phase_ceiling_cny} 元`,
        source: 'schedule/phase-1/control.yaml:17,56',
        note: '已分配额同值、未分配 0；历史基线 208000/190000 已作废 ※',
      },
      {
        label: '一期预算池',
        value: (c) => {
          const pools = c.control.budget_pools as Array<{ name: string; planned_cny: number }>;
          const sum = pools.reduce((a, p) => a + p.planned_cny, 0);
          if (sum !== c.control.control.phase_ceiling_cny) {
            throw new Error(`预算池合计 ${sum} ≠ 执行上限 ${c.control.control.phase_ceiling_cny}`);
          }
          return `${pools.length} 池：${pools.map((p) => `${p.name} ${p.planned_cny}`).join(' / ')}`;
        },
        source: 'schedule/phase-1/control.yaml:34-52',
        note: '六池合计 = 执行上限；家电 16099 含 GC5 追加 4000 与 JX ¥99 追加（2026-11-04 DEC-2026-11-04-R2）',
      },
      {
        label: '暖通执行池',
        value: (c) => {
          const pool = (c.control.budget_pools as any[]).find((p) => p.id === 'hvac');
          if (!pool) throw new Error('budget_pools 缺 hvac 池');
          return `${pool.planned_cny} 元`;
        },
        source: 'schedule/phase-1/control.yaml:40',
        note: '与合同成交价同额；原 33000 询价口径作废',
      },
      {
        label: '全硬装询价轮次目标',
        value: (c) => {
          const s = c.control.hard_finish_quote_rounds.round_summary;
          return `all_in ${s.all_in_target_cny} 元（核心 ${s.core_hard_finish_target_cny} + 柜体 ${s.extended_cabinet_target_cny}）`;
        },
        source: 'schedule/phase-1/control.yaml:203-207',
        note: '业主提供的预算池/封顶/候选价，**不是合同承诺**',
      },
      {
        label: '墙砖面积（墙 finish.tile_bands 实算）',
        value: () => `${round4(masonryAreas().wall)} ㎡`,
        source: 'config/layout/model-geometry.yaml（墙 finish.tile_bands 声明 + 几何）+ config/model/envelope/openings.yaml（bay_sill finish.tile）+ config/tile-comparison.yaml（干湿分区）+ config/model/envelope/ceiling.yaml（净高上限）→ server/budget-calculator.ts loadMasonryTakeoff → shared/masonry-takeoff.ts 实算；tests/server/masonry-takeoff.test.ts',
        note: () => {
          const a = masonryAreas();
          return `窗台/防水台 bay_sill finish.tile 另计 ${round3(a.sill)} ㎡、包管盒面 pipe_box 另计 ${round3(a.pipeBox)} ㎡；合计 ${round4(a.wall + a.sill + a.pipeBox)} ㎡由契约 c.masonry_tile_area_parity 三方对账 ※`;
        },
      },
    ],
  },
  {
    title: '暖通',
    rows: [
      {
        label: '外机（成交配置）',
        value: (c) => {
          const p = plan(c);
          const model = (p.outdoor.model as string).match(/MJV-[A-Z0-9-]+/)?.[0];
          if (!model) throw new Error('外机型号串解析失败：hvac.yaml outdoor.model 格式已变');
          const kw = p.load_design.outdoor_nominal_kw;
          return `美的领航者Ⅳ ${model}，${fmt(kw)}kW / 大7匹 / 220V`;
        },
        source: 'config/hvac.yaml:23-32',
        note: '成交配置 DEC-2026-10-04-R1；区别于三代 MJV-200W-E01-LHⅢ',
      },
      {
        label: '内机额定合计',
        value: (c) => `${fmt(plan(c).load_design.indoor_nominal_kw_total)}kW`,
        source: 'config/hvac.yaml:37',
        note: '六台双出风 /P-SS 全带泵；由 tests/server/vrf-config.test.ts 强制 ※',
      },
      {
        label: '连接率',
        value: (c) => {
          const ld = plan(c).load_design;
          const r = ld.indoor_nominal_kw_total / ld.outdoor_nominal_kw;
          return `${r.toFixed(3)}（约 ${r.toFixed(2)}）`;
        },
        source: 'config/hvac.yaml:39',
        note: '25.3÷20.0；行业上限 1.30；同由 vrf-config.test.ts 断言',
      },
      {
        label: '合同成交价',
        value: (c) => `${plan(c).commercial.price_cny} 元`,
        source: 'config/hvac.yaml:12,18',
        note: '含辅材；**不含**复合风管与风口加长（加长 100 元/米另计）、不含税 ※',
      },
      {
        label: '逐房内机映射',
        value: (c) => {
          // 按房间逐条派生（批 4 审阅修复）：型号/容量从各房 indoor 串解析，
          // 房间标签由 ac 锚点映射，互换任一房间型号都会改变输出。
          // 房间标签由 indoor 串内的 ac_* 锚点决定（三审修复：不依赖数组顺序——
          // 两条 living_dining 仅靠顺序区分会把 71T2/42T2 静默标错房间），
          // 并校验锚点与结构化 rooms[].room 一致，不一致即抛错。
          const ANCHORS: Record<string, { room: string; label: string }> = {
            ac_living: { room: 'living_dining', label: '客厅' },
            ac_dining: { room: 'living_dining', label: '餐厅' },
            ac_master: { room: 'master_bedroom', label: '主卧' },
            ac_parent: { room: 'study', label: '书房' },
            ac_child: { room: 'bedroom_nw', label: '儿童房' },
            ac_study: { room: 'bedroom_se', label: '客房' },
          };
          const labelOf = (r: { room: string; indoor: string }): string => {
            const ac = r.indoor.match(/ac_\w+/)?.[0];
            if (!ac || !ANCHORS[ac]) throw new Error(`逐房映射：indoor 缺 ac_* 锚点：${r.indoor.slice(0, 60)}`);
            const expected = ANCHORS[ac];
            if (r.room !== expected.room) {
              throw new Error(`逐房映射锚点与房间不一致：${ac} 应属 ${expected.room}，实际登记 ${r.room}`);
            }
            return expected.label;
          };
          const rooms = plan(c).load_design.rooms as Array<{ room: string; indoor: string }>;
          const parsed = rooms.map((r) => {
            const model = r.indoor.match(/MJV-[0-9A-Z/-]+/)?.[0];
            const kw = r.indoor.match(/(\d+\.\d+)kW/)?.[1];
            if (!model || !kw) throw new Error(`逐房映射解析失败：${r.indoor.slice(0, 60)}`);
            const ac = r.indoor.match(/ac_\w+/)?.[0] ?? '';
            return { ac, label: labelOf(r), model, kw };
          });
          // 完整性断言（四审修复）：恰 6 条内机记录、锚点集合恰为预期六个且无重复——
          // 锚点重复（如两个 ac_living）或整条记录缺失（如删 ac_study）必须报红，不得静默错置/漏房。
          const EXPECTED = ['ac_living', 'ac_dining', 'ac_master', 'ac_parent', 'ac_child', 'ac_study'];
          const got = parsed.map((p) => p.ac);
          if (parsed.length !== EXPECTED.length || new Set(got).size !== EXPECTED.length || !EXPECTED.every((a) => got.includes(a))) {
            throw new Error(`逐房映射不完整：应有锚点 ${EXPECTED.join('/')} 各一条，实际 ${got.join('/') || '（空）'}`);
          }
          // 展示顺序固定为锚点规范序，与配置中的记录顺序无关。
          parsed.sort((a, b) => EXPECTED.indexOf(a.ac) - EXPECTED.indexOf(b.ac));
          const head = parsed.slice(0, 3).map((p) => `${p.label} ${p.model} ${p.kw}kW`);
          const tail = parsed.slice(3);
          const same = tail.every((p) => p.model === tail[0].model && p.kw === tail[0].kw);
          const tailText = same
            ? `${tail.map((p) => p.label).join('/')}各 ${tail[0].model} ${tail[0].kw}kW`
            : tail.map((p) => `${p.label} ${p.model} ${p.kw}kW`).join('；');
          return [...head, tailText].join('；');
        },
        source: 'config/hvac.yaml:42-72',
        note: '2026-10-05 业主确认；机位/风口/吊顶净空仍待量房与厂家深化',
      },
      {
        label: '北平台（外机位）',
        value: (c) => {
          const verts = new Map((c.geometry.vertices as any[]).map((v) => [v.id, v]));
          const platform = (c.geometry.platforms as any[] | undefined)?.find((item) => item.id === 'north_platform');
          const pts = (platform?.boundary as string[]).map((id) => verts.get(id));
          const xs = pts.map((p: any) => p.x);
          const zs = pts.map((p: any) => p.z);
          const sx = Math.max(...xs) - Math.min(...xs);
          const sz = Math.max(...zs) - Math.min(...zs);
          return `${fmt(sx)}×${fmt2(sz)} m（bbox ${(sx * sz).toFixed(2)} ㎡）`;
        },
        source: 'config/layout/model-geometry.yaml:platforms.north_platform',
        note: '外机 provisional (6.60,−0.8275)；平台 bbox 不等于安装净空，通风/检修/搬运与底座仍待现场复核',
      },
      {
        label: '外机外廓',
        value: (c) => {
          const o = plan(c).outdoor;
          return `${o.width.toFixed(3)}×${o.depth.toFixed(3)}×${o.height.toFixed(3)} m；底面 y=${o.bottom_y.toFixed(2)}m`;
        },
        source: 'config/hvac.yaml:outdoor',
        note: 'north_platform provisional；宽/高按 200 机型手册，depth 0.400m 为 inferred，完整合同机型手册与现场落位仍待核',
      },
    ],
  },
  {
    title: '电气',
    rows: [
      {
        label: '回路总数',
        value: (c) => `${(c.topology.circuits as any[]).length} 路`,
        source: 'config/electrical-topology.yaml:5',
        note: (c) => `circuits.length=${(c.topology.circuits as any[]).length}；2026-12-05 走地整改新增 dedicated_waterbar_s1 后为 23 路；fact.circuit_count 对账 ※`,
      },
      {
        label: '空调内机回路',
        value: (c) => {
          const ids = (c.topology.circuits as any[])
            .map((x) => x.id as string)
            .filter((id) => id.startsWith('hvac_power_') && !id.includes('outdoor'));
          if (ids.length === 0) throw new Error('topology 未找到 hvac 内机回路');
          return `${ids.length} 路：${ids.join(' + ')}`;
        },
        source: 'config/electrical-topology.yaml:71,82',
        note: '6 台内机暂并口径；厂家正式配电图确认前不冻结供电分组',
      },
      {
        label: '空调外机回路',
        value: (c) => {
          const ids = (c.topology.circuits as any[])
            .map((x) => x.id as string)
            .filter((id) => id.includes('hvac_power_outdoor'));
          if (ids.length === 0) throw new Error('topology 未找到 hvac 外机回路：拒绝输出 0 路');
          return `${ids.length} 路 ${ids.join(' + ')}`;
        },
        source: 'config/electrical-topology.yaml:hvac_power_outdoor_a2',
        note: 'GB 55038 7.4.4 单独成路；220V 单相 / C40A+漏保 / 3×10mm²；通讯 2 芯屏蔽×2.75mm²',
      },
      {
        label: '电气点位数',
        value: (c) => `${c.electrical.length} 个`,
        source: 'config/electrical-topology.yaml:15',
        note: '即 config/electrical.yaml 条目数；点位增删必须同步此数与 fact.electrical_points_count ※',
      },
      {
        label: '强电箱',
        value: (c) => {
          const p = (c.electrical as any[]).find((x) => x.id === 'panel_strong_entry_left');
          if (!p) throw new Error('electrical.yaml 缺 panel_strong_entry_left 点位');
          const mm = (n: number) => Math.round(n * 1000);
          return `底边离地 ${fmt(p.mount_height)}m；箱体 ${mm(p.width)}×${mm(p.body_height)}×${mm(p.depth)}mm`;
        },
        source: 'config/electrical.yaml:702-705',
        note: '20 路 + 2P 进线 + 浪涌需**双排**；单/双排与进线截面待复测（pending-site-data.md #30）',
      },
    ],
  },
  {
    title: '几何与标高',
    rows: [
      {
        label: '结构层高/室内净高',
        value: (c) => `${fmt2(c.house.project.floor_height)} m`,
        source: 'config/house.yaml:7；survey/701_survey_corrected.yaml room_heights_mm',
        note: '业主 2026-11-27 激光实测客厅 2820 / 餐厅 2826（卧室区 2885–2910）佐证；fact.floor_height_net 由 house.yaml 派生 ※',
      },
      {
        label: 'A 区吊顶完成面',
        value: (c) => ceilingFinishOf(c, 'ceiling_living'),
        source: 'config/mep-hvac-coordination.yaml:7',
        note: '0.32m 降板（板底 2.82−0.32）；完成面权威为 config/model/envelope/ceiling.yaml（guidance:141 明文）。2026-12-05 修正折算口径：原按全屋层高 2.80 折算显示 2.48，改按分区所在房间的板底（house.yaml rooms[].height，与 SceneBuilder 同源）',
      },
      {
        label: 'B 区铝扣板完成面',
        value: (c) => ceilingFinishOf(c, 'ceiling_kitchen'),
        source: 'config/mep-hvac-coordination.yaml:12',
        note: '降板厚度随房间板底（厨房 2.91−0.41、主卫 2.882−0.382、客卫 2.907−0.407，完成面均 2.50）；厨房/主卫/客卫三区，空腔 = 板底 − 2.50（410 / 382 / 407mm；2026-11-12 由 0.15m 板厚下调）。2026-12-05 修正折算口径：原按全屋层高 2.80 折算显示 2.39',
      },
      {
        label: '厨卫铝扣板饰面',
        // 读对象本体（buckle_panel.color / gloss），三区不一致直接抛错——与 verify:rules 的
        // ceiling_buckle_finish_consistent 同一判据，这里不另立口径、不手抄「哑光白」三个字。
        value: (c) => {
          const panels = (c.ceiling as any[]).filter((x) => x.type === 'aluminum_buckle' && x.buckle_panel?.gloss !== undefined);
          const keys = new Set(panels.map((x) => `${x.buckle_panel.gloss} ${String(x.buckle_panel.color).toLowerCase()}`));
          if (panels.length === 0 || keys.size !== 1) {
            throw new Error(`铝扣板饰面须全部分区一致，实得 ${panels.length === 0 ? '（无分区声明）' : [...keys].join(' / ')}`);
          }
          const { color, gloss } = panels[0].buckle_panel;
          const glossLabel: Record<string, string> = { matte: '哑光', satin: '缎光', gloss: '亮光' };
          return `${glossLabel[gloss]} ${color}（${panels.map((p) => p.id.replace(/^ceiling_/, '')).join('/')} 统一）`;
        },
        source: 'config/model/envelope/ceiling.yaml（ceiling_kitchen / ceiling_master_bath / ceiling_guest_bath 的 buckle_panel）',
        note: '2026-12-05 业主裁定三区统一哑光白；color 是渲染取证值、不是色号——真实色号、表面工艺与厚度待门店样板（决策门 D15 仍 open）',
      },
      {
        label: '客餐厅面积',
        value: (c) => {
          const room = (c.house.rooms as any[]).find((r) => r.id === 'living_dining');
          return `${fmt2(room.area)} ㎡`;
        },
        source: 'config/house.yaml:178；config/hvac.yaml:36',
        note: 'polygon 实测；bbox 45.88 ㎡含 2.71㎡ 凹口 ※（2026-10-25 DEC-2026-10-25-R01 本体标定重算后客餐厅 44.58→43.1734㎡，凹口 1.30→2.71㎡）',
      },
      {
        label: '套内面积',
        value: (c) => `${fmt2(c.house.project.usable_area)} ㎡`,
        source: 'config/house.yaml:6',
        note: '合同净口径；与毛口径/赠送/建面三口径未闭合见 pending-site-data.md #40 ※',
      },
      {
        label: 'MEP 路线总数',
        value: (c) => `${(c.mep.routes as any[]).length} 条`,
        source: 'config/mep-hvac-coordination.yaml:4',
        note: '走线表 routes 条目数；fact.mep_routes_count ※',
      },
    ],
  },
  {
    title: '材料选型',
    rows: [
      {
        label: '地砖选型基准',
        value: () => 'KT 200×1200 木纹长条砖，29 元/片',
        source: 'config/materials.yaml:748-769；config/tile-comparison.yaml:163-166',
        note: '2026-10-12 业主定的**可推翻工作基准**（非终选）；手写报价 516 片=14964 元；箱规 unknown 前不能下单',
      },
      {
        label: '燃气热水器',
        value: () => '海尔 KL7PRO（静音王，16L 水伺服+增压）',
        source: 'schedule/phase-1/control.yaml:71,181-186',
        note: 'DEC-2026-10-05-R5 定方向；BLK-WATER-HEATER-SITE 未解且一手核价前不下单',
      },
      {
        label: '微蒸烤一体机',
        value: () => '美的 GC5（TR850E-TSBC00，55L，3200W）',
        source: 'schedule/phase-1/control.yaml:191-193',
        note: 'DEC-2026-10-05-R4 定标方向；需 16A 专用回路，激活时同步 fact.circuit_count',
      },
      {
        label: '智能马桶',
        value: () => '九牧 ZQ6650 ×2，封顶 5598 元',
        source: 'schedule/phase-1/control.yaml:395-402',
        note: '封顶价不是成交价；坑距 305/400 待核（pending-site-data.md #31）',
      },
    ],
  },
  {
    title: '待决',
    rows: [
      {
        label: '未决断构件数',
        value: (c) => {
          if (c.pendingCount === 0) throw new Error('未决断构件数为 0：与 blocker 门禁的 checked 不符，拒绝静默输出');
          return `${c.pendingCount} 个构件`;
        },
        source: 'config 各对象 status/blocker 字段（shared/pending-count.ts 派生）',
        note: (c) => `每个都带 blocker（kind/owner/trigger/reverses_if/rationale）；可读视图跑 npm run docs:generate-pending-view（输出 tmp/capture/）。原量房手账已于 S2-B 退场`,
      },
      {
        label: '#30 强电箱规格',
        value: () => 'pending（单/双排、回路数、进线截面）',
        source: 'config/electrical.yaml panel_strong_entry_left 的 blocker',
        note: '20 路 + 2P + 浪涌需双排；1.65m 底边仅在双排时合规',
      },
      {
        label: '#39 暖通待验证项',
        value: () => 'pending（北平台 provisional 落位/合同机型完整手册/厂家配电图/风口加长计价/冷负荷计算书）',
        source: 'config/hvac.yaml commercial 块 + plans 的 blocker',
        note: '已成交 36000，但上述项闭环前不冻结施工',
      },
    ],
  },
];

export function renderCurrentValues(): string {
  const c = loadCtx();
  const fp = inputsFingerprint();
  const out: string[] = [];
  out.push('# 现行值速查表（CURRENT-VALUES）');
  out.push('');
  out.push(
    `<!-- 生成物，禁止手改：由 scripts/docs/current-values-render.ts 从权威源渲染（文档精简批 4）。`,
  );
  out.push(`     重跑：npm run docs:generate-current-values；校验：npm run verify:all -- --only verify-current-values`);
  out.push(`     inputs-fingerprint: sha256:${fp} -->`);
  out.push('');
  out.push(
    '> **本表是什么**：一张回答「现在的准数是什么」的表。服务两类读者——AI（grep 到冲突值时第一步查这里，判断哪条现行）和人（不用翻 5 份文档）。',
  );
  out.push('>');
  out.push(
    '> **权威声明**：本表是速查汇总，**权威仍在各 config / docs 原文**。本表与权威冲突时，**以权威为准，并立即修订本表**（连同「权威源」列里的 `file:line`）。本表不创设事实，只转抄；任何情况下不得为了让本表好看而反向改权威源。',
  );
  out.push('>');
  out.push('> **读法**：');
  out.push(
    '> - 「现行值」列是当前生效口径；带 `pending` / `estimated` / `候选` / `封顶` 字样的是未冻结项，引用时必须连同状态一起引。',
  );
  out.push('> - 「权威源」列为 `file:line`，可逐处跳转核对。');
  out.push(
    '> - 「备注」列写口径边界（含/不含、估算/实测、封顶/成交）。**引用本表必须连同边界一起引**，只引数字会丢口径。',
  );
  out.push(
    '> - 标 ※ 的口径已由 `config/facts.yaml` 的 fact / 契约或 `tests/server/` 断言做机器对账；改这些数会先被门禁拦住，改完必须同步本表。',
  );
  out.push(
    '> - **生成口径（批 4 起）**：可机械取值的行由渲染器从权威源现取；编辑判断行保留字面，但其全部权威源已纳入文件头指纹——源文件一变，`verify:current-values` 即报红，须逐行复核后重跑生成。',
  );
  for (const section of SECTIONS) {
    out.push('');
    out.push(`## ${section.title}`);
    out.push('');
    out.push('| 口径 | 现行值 | 权威源（file:line） | 备注 |');
    out.push('|---|---|---|---|');
    for (const row of section.rows) {
      const note = typeof row.note === 'function' ? row.note(c) : row.note;
      out.push(`| ${row.label} | ${row.value(c)} | ${row.source} | ${note} |`);
    }
  }
  out.push('');
  out.push('---');
  out.push('');
  out.push('## 维护纪律');
  out.push('');
  out.push(
    '1. **新增口径**：先定位权威源（config 优先，docs 次之），在本表登记一行并写全 `file:line`；同时确认该数已被 `verify:facts` 的 fact / 契约或 `tests/server/` 覆盖。未被覆盖的高频数，按 `config/facts.yaml` 头部维护铁律补 mirror（必须写 `extract` + `expect_matches`，命中数不符即失败，不许静默跳过）。',
  );
  out.push(
    '2. **改数顺序**：改权威源 → 跑 `npm run verify:facts` 与 `npm run test:server` → 重跑 `npm run docs:generate-current-values` 同步本表。本表与权威冲突时，以权威为准并立即修本表；**不许反向改权威来迁就本表**。',
  );
  out.push(
    '3. **引用方纪律**：任何文档引用本表发现冲突，以权威源为准，并回来修本表；不得把本表当作第二权威，也不得因「本表已登记」就跳过权威源核对。',
  );
  out.push(
    '4. **汇总视图身份**：本表已按汇总视图整文件登记进 `config/facts.yaml` 的 `scan.exempt_occurrences`（数值均为已登记权威值的转抄），关键行另由 fact mirror 逐条对账。该豁免只免 T1 发现层的重复报警，**不免权威源侧的对账**；不得以本表已豁免为由在权威源里放松登记。',
  );
  out.push(
    '5. **生成纪律（批 4 起）**：本表禁止手改。新增/修改行请改 `scripts/docs/current-values-render.ts` 的行规约（取值器或字面行）后重跑生成；`verify:current-values` 以「渲染结果与文件逐字节一致」为契约，源文件变动而本表未复核重生成时必然报红。',
  );
  out.push('');
  return out.join('\n');
}
