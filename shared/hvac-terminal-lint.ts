/**
 * hvac terminal 三项几何对账 lint（issue #98 第五阶段 S2 hvac 侧，业主 2026-11-08 裁定①②④）。
 *
 * 由来（phase5-survey.md §1.4 审计小结）：暖通侧「引用卫生干净 + 几何对账空缺」——
 * `scripts/verify/` 无一直读 terminal.position，校验器不校验任何位置关系。本文件补三个
 * 纯函数检查（无 I/O，输入是已解析对象），消费方：
 *   - tests/server/hvac-terminal-placement-guard.test.ts（test:server 门禁 + 绿/红变异固化）；
 *   - validateProjectHvacFacts（shared/project-render-facts-schema.ts）把 access offset 断言
 *     升为加载期硬门禁。
 *
 * 三项检查与裁定的对应：
 *   ① lintHvacTerminalCeilingBands —— 裁定一「风口必须落在吊顶带内」：terminal.position
 *      （单一源，不动）必须落在宿主房间某个吊顶分区的 area 边界内。这是物理必需
 *      （百叶装不进吊顶带就是废口），不是人造检查；**不是** zone 派生断言（§6.3-1 父对象
 *      口径未裁，停止条件 -1 禁止写解算分支——本检查只判「在带内/不在带内」，不计算派生值）。
 *   ② lintHvacAccessOffsets —— 裁定一落地：access 检修口 = 宿主 + 显式结构化 offset，
 *      断言 offset == position − serves_unit 宿主 position（容差 0.005m，验收铁律①）。
 *      坐标真值仍只有 position 一份，offset 是可校验的关系声明。
 *   ③ lintHvacLdDecoBandFill —— LD-deco 铺满 lint（§4.2 LD-deco 行 / §5.3 指标 7）：
 *      同一行上装饰段与功能段必须精确铺满带边界（ceiling_living area x 向），不留缝隙也不
 *      重叠；R18 附则的有意空白作为显式例外登记（例外本身受反向执法：不许为铺满把空白堵上）。
 */
import type { CeilingZone, HvacAnchor, HvacRoute, HvacTerminal } from './types.js';
import type { ResolvedMepRoute } from './mep-hvac-coordination-schema.js';
import { normalizeCeilingZone } from './ceiling-zone.js';
import { ceilingWaveOffset } from './ceiling-frame.js';

export type HvacTerminalLintLevel = 'error' | 'warning';
export interface HvacTerminalLintIssue {
  level: HvacTerminalLintLevel;
  code: string;
  message: string;
  terminalId?: string;
}

/**
 * S2 新增字段的局部交叉类型。`shared/types.ts` 不在本切片文件清单内，故这里以交叉类型
 * 承载 `offset`（access 检修口）——zod schema（project-render-facts-schema.ts）已把字段
 * 纳入 strict 解析，运行期形状由 superRefine + lintHvacAccessOffsets 保证一致。
 */
export type HvacTerminalWithOffset = HvacTerminal & { offset?: { x: number; z: number } };

/** 同上：schematic_only（裁定四的示意标注）的局部交叉类型，types.ts 不在本切片清单内。 */
export type HvacAnchorWithSchematicOnly = HvacAnchor & { schematic_only?: boolean };

/**
 * 同上：power 取电锚点的 serves_unit（issue #98 S3 显式化「哪个 anchor 服务哪台内机」）的
 * 局部交叉类型，types.ts 不在本切片清单内。zod schema（project-render-facts-schema.ts 的
 * HvacAnchorSchema）已把字段纳入 strict 解析并限 system=power。
 */
export type HvacAnchorWithServesUnit = HvacAnchor & { serves_unit?: string };

/**
 * 侧装口（mount_face ∈ north/south/east/west）的面容差（米）。
 *
 * 依据：既有声明惯例里侧装百叶中心线与分区面线差 0.010m——supply_living z=5.56 对
 * ceiling_living 南界 5.55（DEC-2026-10-15-C02「随新南边界 z=5.55 外移至中心 z=5.56」）、
 * supply_study z=6.16 对 ceiling_study_ac 旧南界 6.15（2026-12-03 边吊贴北墙后为 z=4.817 对
 * 南界 4.807，同款 0.010m 惯例）、supply_child z=3.69 对 ceiling_child_ac
 * 北界 3.70（DEC-2026-10-28-R03 同款）。百叶面板骑在吊顶带立面上，中心线越出面线半板厚
 * 是装配语言不是漂移；0.02 > 0.010 惯例差、远小于有意义的位移，底装口不享受容差。
 */
export const TERMINAL_FACE_PLANE_TOLERANCE_M = 0.02;

/** 转写/对账断言容差（米）：验收铁律①的 0.005m，同第四阶段 S1/S2 节奏。 */
export const HVAC_ASSERT_TOLERANCE_M = 0.005;

/** LD-deco 行分组与铺满判定的精确容差（米）：段端 = 相邻段边或带边，是字面同一数值。 */
export const LD_DECO_EXACT_EPSILON_M = 1e-6;

/** LD-deco 行 z 分组容差（米）：同一行各段 z 是同一字面值，0.005 只吸收手改抖动。 */
export const LD_DECO_ROW_EPSILON_M = 0.005;

/**
 * R18 附则有意空白登记（显式例外，不许为铺满把空白堵上）。
 *
 * 证据：phase5-survey.md §3-7「两条底面行恰好铺满 [7.20,13.40]（A survey2 §C 实跑 tiles
 * band exactly），侧面南行缺口 [13.2,13.4]、北行缺口 [7.2,7.7]（R18 附则写明的有意空白）」；
 * 北行空白的 config 内声明见 hvac.yaml supply_dining / LD-deco-side-north reason
 * 「西端 x[7.15,7.70] 保持与餐厅西服务带 ceiling_dining_west_band 的正交交接、不贴百叶
 * （R18 附则）」。blank x1/x2 必须与带边界或相邻段端字面相等（ld_deco_row_gap 联合执法）。
 * 2026-11-27 量房回填：设备带由 [7.20,13.40] 改为 [7.15,13.37]（客厅西墙 7.20→7.15、
 * 东墙 13.40→13.37），北空白西端随之 7.20→7.15，南空白随行 z 5.56→5.465；各段端点同步改，见本轮 hvac.yaml。
 * 2026-11-30 阶段 2 几何重标：ceiling_living 带改 [7.4005,4.30,13.4704,5.51]、带心 4.8775→4.905，
 * 两个底面行 z 整行 +0.0275m（→5.105/4.705）；北空白西端随带西界 7.15→7.4005，南空白随行
 * z 5.465→5.52、东端随带东界 13.37→13.4704；各段端点同步改，见本轮 hvac.yaml
 * （supply_living / return_living / supply_dining 的 reason 已逐条登记同一组新值）。
 */
export interface LdDecoIntentionalBlank {
  mount_face: 'north' | 'south' | 'east' | 'west' | 'bottom';
  /** 行平面坐标：axis=x 行为 z，axis=z 行为 x（玄关西立面行 + 42机底面板纵列，2026-12-25 泛化）。 */
  z: number;
  /** 沿行轴的空白起止：axis=x 时为 x 范围，axis=z 时为 z 范围。 */
  x1: number;
  x2: number;
  /** 行轴，缺省 x（客餐厅设备带南北立面行）；玄关西立面行与42机底面板纵列沿 z。 */
  axis?: 'x' | 'z';
  basis: string;
}
export const LD_DECO_INTENTIONAL_BLANKS: readonly LdDecoIntentionalBlank[] = [
  {
    mount_face: 'south', z: 5.52, x1: 11.70, x2: 13.4704,
    basis: '2026-12-26 业主裁定71侧槽总长1.8m x[9.90,11.70]、槽外南立面实心封板（装饰延续段删除），东空白自槽东端11.70至带东界；此前2026-12-26 重构第 4 步客厅框东内缘东移至 13.0204、东装饰段延至 12.9904 恢复 30mm 净距，空白西端随之东移；2026-12-16 业主裁定客厅东边带加宽到可见 40cm（内缘 13.12→12.9704）：supply_living 东端 13.09→12.9404 保留 30mm 净距，空白西端随之西移；前次 R18 附则：南侧立面东端有意空白（phase5-survey.md §3-7 南行缺口，A survey2 §C 实测）；2026-11-27 量房回填：南行 z 5.56→5.465（边吊南缘 5.55→5.455），空白随行北移，x 范围不动；2026-11-30 阶段 2 重标：ceiling_living 带心 4.8775→4.905，南行 z 5.465→5.52、东端随带东界 13.37→13.4704（hvac.yaml supply_living reason 已登记）；2026-12-06 业主裁定（客厅边吊尺寸审计）：supply_living 东端 13.20→13.09、东边带加宽到可见 250mm（内缘 13.12），空白西端随之 13.20→13.09；2026-12-25 体验方案 71 机贴南立面、功能槽对机身居中 x[9.60,12.00]，东装饰段收到 x=12.9404，本空白不变',
  },
  {
    mount_face: 'south', z: 5.52, x1: 7.4005, x2: 9.90,
    basis: '2026-12-26 业主裁定71侧槽总长1.8m x[9.90,11.70]、槽外南立面实心封板（装饰延续段删除），西空白自带西界至槽西端9.90；此前2026-12-16 侧长底短定型南行西端留 0.25m 实心白边、2026-12-25 西装饰段延至 x=9.60，均已被1.8m槽裁定取代',
  },
  {
    mount_face: 'south', z: 5.52, x1: 0.1804, x2: 0.4304,
    basis: '2026-12-16 侧长底短定型：主卧假梁南立面侧槽 x[0.4304,4.0154]、两头各留0.25m实心白边（hvac.yaml supply_master reason 登记）；2026-12-26 living215 lint 泛化执法无装饰段行后补登记本空白，几何不变',
  },
  {
    mount_face: 'south', z: 5.52, x1: 4.0154, x2: 4.2654,
    basis: '同上：主卧假梁南立面侧槽东端至带东界0.25m实心白边有意空白',
  },
  {
    mount_face: 'west', z: 10.6655, x1: 1.5525, x2: 2.65, axis: 'z',
    basis: '2026-12-25 业主体验方案（未定版）：42 机移玄关鞋柜上方，侧出百叶开在玄关吊顶西立面 x=10.986（2026-12-26 框实体迁移后齐柱西面，原 11.06）、拉通 1460 与鞋柜同长对齐 z[2.65,4.11]（功能段 700 居中 + 两端装饰盲段）；百叶北端以北至吊顶北缘 z=1.5525（框迁移后玄关北缘） 为实心封板有意空白，不贴百叶。厂家模板未核，方案反转则本登记随行删除',
  },
  {
    mount_face: 'bottom', z: 10.8505, x1: 1.5525, x2: 2.88, axis: 'z',
    basis: '2026-12-30现场实装过渡150：下出工程面板列x[10.8105,10.8905]长1000 z[2.88,3.88]，面板以北至玄关吊顶北缘为实心吊顶有意空白；底面板西缘x10.7405内退百叶面75、不再越吊顶西界。沿革作废：2026-12-29过渡50列x[10.7105,10.7905]、底面板西缘越界25；2026-12-28贴百叶面列x[10.6655,10.7455]、越界70；2026-12-26双格栅曾对鞋柜居中',
  },
  {
    mount_face: 'bottom', z: 10.8505, x1: 3.88, x2: 4.30, axis: 'z',
    basis: '2026-12-25 手册尺寸修正（未定版）：同上，下出面板列以南至玄关吊顶南缘实心空白',
  },
  {
    mount_face: 'bottom', z: 11.163, x1: 1.5525, x2: 2.88, axis: 'z',
    basis: '2026-12-30现场实装过渡150：回风工程面板列x[11.0705,11.2555]长1000 z[2.88,3.88]，面板以北实心吊顶有意空白，不对鞋柜居中。沿革作废：2026-12-29过渡50列x[10.9705,11.1555]',
  },
  {
    mount_face: 'bottom', z: 11.163, x1: 3.88, x2: 4.30, axis: 'z',
    basis: '2026-12-25 手册尺寸修正（未定版）：同上，回风面板列以南实心空白',
  },
  {
    mount_face: 'west', z: 10.6655, x1: 4.11, x2: 4.30, axis: 'z',
    basis: '2026-12-25 业主体验方案（未定版）：同上，百叶南端 z=4.11 以南至玄关吊顶南缘 z=4.30 为实心封板有意空白（双眼皮台阶顺弧段在其下，不包百叶）。厂家模板未核，方案反转则本登记随行删除',
  },
  {
    mount_face: 'west', z: 10.6655, x1: 1.6725, x2: 2.65, axis: 'z',
    basis: '2026-12-27 北带收窄205→120，餐厅框东立面行北界随北带120从北墙面算至z1.6725（旧界z1.7575随「北带宽205贴墙不变」口径作废），百叶北端以北实心封板空白（与玄关行同面不同界，各登记一份）；2026-12-26 端点修正：北界随北带205从北墙面算至z1.7575',
  },
  {
    mount_face: 'west', z: 10.6655, x1: 4.11, x2: 4.30, axis: 'z',
    basis: '2026-12-26 端点修正：餐厅框东立面行南段实心封板空白（与玄关行同面不同界，各登记一份）',
  },
  // ── 2026-12-28 双出风面板（业主原话「不用封掉其中一个口呀」「开，用不用是我的事」「开始」，
  //    美的P-SS室内机说明书第13页「双出风工程面板」）：五台内机底面板两条工程面板行 + 三间
  //    侧出加长开孔后的盲段行，行外实心吊顶/封板为有意空白（与餐厅 42 机底面板同款口径）。
  //    axis=x 底面行：z 为行平面（世界 z），x1/x2 为沿 x 的空白起止。
  { mount_face: 'bottom', z: 5.3175, x1: 7.4005, x2: 10.05, basis: '2026-12-30实装北移125：71机下出工程面板行（z=5.3175，开孔1500 x[10.05,11.55]）西端以西至带西界实心吊顶有意空白；沿革行z=5.4425作废' },
  { mount_face: 'bottom', z: 5.3175, x1: 11.55, x2: 13.4704, basis: '2026-12-30实装北移125：71机下出行（z=5.3175）东端 11.55 以东至带东界实心吊顶有意空白' },
  { mount_face: 'bottom', z: 5.005, x1: 7.4005, x2: 10.05, basis: '2026-12-28 双出风面板：71机回风工程面板行（z=5.005，开孔1500 x[10.05,11.55]）西端以西实心吊顶有意空白' },
  { mount_face: 'bottom', z: 5.005, x1: 11.55, x2: 13.4704, basis: '2026-12-28 双出风面板：71机回风行东端以东实心吊顶有意空白' },
  { mount_face: 'bottom', z: 4.56, x1: 0.1804, x2: 1.5154, basis: '2026-12-30实装北移50（空白行同步修正：旧登记z=4.96375系600带试摆前残留、与终端行错位）：56机下出工程面板行（z=4.56，开孔1500 x[1.5154,3.0154]）西端以西至假梁西界实心吊顶有意空白' },
  { mount_face: 'bottom', z: 4.56, x1: 3.0154, x2: 4.2654, basis: '2026-12-28 双出风面板：56机下出行东端以东至假梁东界实心吊顶有意空白' },
  { mount_face: 'bottom', z: 4.2475, x1: 0.1804, x2: 1.5154, basis: '2026-12-30实装北移50（空白行同步修正：旧登记z=4.65125残留错位）：56机回风工程面板行（z=4.2475）西端以西实心吊顶有意空白' },
  { mount_face: 'bottom', z: 4.2475, x1: 3.0154, x2: 4.2654, basis: '2026-12-28 双出风面板：56机回风行东端以东实心吊顶有意空白' },
  { mount_face: 'bottom', z: 4.787, x1: 14.4704, x2: 16.4505, basis: '2026-12-28 双出风面板：客房下出工程面板行（z=4.787，开孔1000 x[13.4704,14.4704] 西端贴带西缘）东端以东至带东界实心吊顶有意空白；面板西贴带缘系避让开放格前脸 x14.46 的西移取整，东端 14.4704 超前脸 10.4mm 登记（纸模定位复核）' },
  { mount_face: 'bottom', z: 4.4745, x1: 14.4704, x2: 16.4505, basis: '2026-12-28 双出风面板：客房回风工程面板行（z=4.4745）东端以东实心吊顶有意空白' },
  { mount_face: 'south', z: 4.9895, x1: 14.4704, x2: 16.4505, basis: '2026-12-28 双出风面板：客房侧出开孔加长到1000 x[13.4704,14.4704]（功能676居中+盲段162x2）后东段实心封板有意空白' },
  { mount_face: 'bottom', z: 5.7425, x1: 6.0654, x2: 6.1354, basis: '2026-12-28 双出风面板：书房下出工程面板行（z=5.7425，开孔1000 x[6.1354,7.1354]）西端以西至盒西界（北柜东脸）实心吊顶有意空白' },
  { mount_face: 'bottom', z: 5.7425, x1: 7.1354, x2: 7.263, basis: '2026-12-28 双出风面板：书房下出行东端以东至盒东界实心吊顶有意空白' },
  { mount_face: 'bottom', z: 5.43, x1: 6.0654, x2: 6.1354, basis: '2026-12-28 双出风面板：书房回风工程面板行（z=5.43）西端以西实心吊顶有意空白' },
  { mount_face: 'bottom', z: 5.43, x1: 7.1354, x2: 7.263, basis: '2026-12-28 双出风面板：书房回风行东端以东实心吊顶有意空白' },
  { mount_face: 'south', z: 5.925, x1: 6.0654, x2: 6.1354, basis: '2026-12-28 双出风面板：书房侧出开孔1000（功能676居中+盲段162x2）西段70实心封板有意空白' },
  { mount_face: 'south', z: 5.925, x1: 7.1354, x2: 7.263, basis: '2026-12-28 双出风面板：书房侧出开孔东段127.6实心封板有意空白' },
  { mount_face: 'bottom', z: 3.2675, x1: 2.7755, x2: 4.70, basis: '2026-12-28 双出风面板：儿童房下出工程面板行（z=3.2675，开孔1000 x[4.70,5.70] 西端贴波浪东切点）西端以西至带西界（含波浪弧段）实心吊顶有意空白' },
  { mount_face: 'bottom', z: 3.2675, x1: 5.70, x2: 5.7504, basis: '2026-12-28 双出风面板：儿童房下出行东端以东至带东界实心吊顶有意空白' },
  { mount_face: 'bottom', z: 3.58, x1: 2.7755, x2: 4.70, basis: '2026-12-28 双出风面板：儿童房回风工程面板行（z=3.58）西端以西实心吊顶有意空白' },
  { mount_face: 'bottom', z: 3.58, x1: 5.70, x2: 5.7504, basis: '2026-12-28 双出风面板：儿童房回风行东端以东实心吊顶有意空白' },
  { mount_face: 'north', z: 3.145, x1: 2.7755, x2: 4.70, basis: '2026-12-28 双出风面板：儿童房侧出开孔1000（西端贴波浪东切点、功能676居中+盲段162x2）西段（波浪弧+西直段）实心封板有意空白' },
  { mount_face: 'north', z: 3.145, x1: 5.70, x2: 5.7504, basis: '2026-12-28 双出风面板：儿童房侧出开孔东段50.4实心封板有意空白' },
];

export interface HvacTerminalLintInput {
  terminals: readonly HvacTerminalWithOffset[];
  ceiling: readonly CeilingZone[];
  /** 宿主房间经 route 链（indoor_* anchor → terminal）解析时需要；access 走 serves_unit。 */
  anchors?: readonly HvacAnchor[];
  routes?: readonly HvacRoute[];
}

function issue(level: HvacTerminalLintLevel, code: string, message: string, terminalId?: string): HvacTerminalLintIssue {
  return { level, code, message, terminalId };
}

function bandZones(ceiling: readonly CeilingZone[]): CeilingZone[] {
  // 双眼皮台阶 ledge 不是风口宿主带（薄板无空腔），不得让口落在台阶条上冒充在带内。
  return ceiling.filter((zone) => zone.area !== undefined && !zone.edge_ledge);
}

/** 侧装口享面容差（见 TERMINAL_FACE_PLANE_TOLERANCE_M），底装/检修口必须严格在界内。 */
function zoneContainsPoint(zone: CeilingZone, x: number, z: number, sideTolerance: number): boolean {
  const [x1, z1, x2, z2] = zone.area as [number, number, number, number];
  if (!(x >= x1 - sideTolerance && x <= x2 + sideTolerance && z >= z1 - sideTolerance && z <= z2 + sideTolerance)) {
    return false;
  }
  // 框实体 area 是外矩形、轮廓内是开口（原顶）：开口内的口不算落在框带内
  // （客厅框北边邻舱百叶行 z 在轮廓内侧，宿主是设备横带不是客厅框）；
  // 立面边终端压在轮廓边界上（餐厅东立面百叶）仍算宿主。转角弧按轮廓
  // 包围盒近似（弧外角部小三角保守判开口）。
  if (zone.frame?.form === 'body') {
    // body 轮廓内即体内；波浪缩进段是体外（柜顶/开放格上方不是吊顶带），
    // 按轮廓波浪边界判，不按包围矩形冒充。
    const wave = zone.frame.wave;
    if (wave) {
      const [cx1, cz1, cx2, cz2] = zone.frame.contour;
      const start = wave.start ?? 0;
      const end = wave.end ?? (cx2 - cx1);
      const segW = end - start;
      const t = segW > 0 ? Math.min(1, Math.max(0, (x - cx1 - start) / segW)) : 0;
      const inset = x <= cx1 + start ? wave.from : x >= cx1 + end ? wave.to : ceilingWaveOffset(wave, segW, t);
      if (wave.edge === 'south' && z > cz2 - inset + sideTolerance) return false;
      if (wave.edge === 'north' && z < cz1 + inset - sideTolerance) return false;
    }
  } else if (zone.frame) {
    const [cx1, cz1, cx2, cz2] = zone.frame.contour;
    if (x > cx1 + 1e-9 && x < cx2 - 1e-9 && z > cz1 + 1e-9 && z < cz2 - 1e-9) return false;
  }
  return true;
}

function terminalFaceTolerance(terminal: HvacTerminal): number {
  return terminal.mount_face !== undefined && terminal.mount_face !== 'bottom' ? TERMINAL_FACE_PLANE_TOLERANCE_M : 0;
}

/**
 * terminal 的宿主房间（若可解析）：access 走 serves_unit → ac_*.room；supply/return 走
 * route 链（from = ref ceiling ac_* 的 indoor anchor，to = 本 terminal）→ ac_*.room。
 * LD-deco 无宿主声明 → 返回 undefined（退化为「任意吊顶分区」的粗检查）。
 * 只读既有声明（route/ref/serves_unit），**不发明 placement:{ref} 类新声明**（裁定一）。
 */
function resolveHostRoomId(terminal: HvacTerminal, anchors: readonly HvacAnchor[], routes: readonly HvacRoute[], zoneById: Map<string, CeilingZone>): string | undefined {
  if (terminal.serves_unit !== undefined) return zoneById.get(terminal.serves_unit)?.room;
  if (terminal.system === 'supply_air' || terminal.system === 'return_air') {
    for (const route of routes) {
      if (route.to !== terminal.id) continue;
      const from = anchors.find((anchor) => anchor.id === route.from);
      if (from?.ref?.source === 'ceiling') {
        const room = zoneById.get(from.ref.id)?.room;
        if (room !== undefined) return room;
      }
    }
  }
  return undefined;
}

/**
 * 裁定一：「风口必须落在吊顶带内」。对每个非冷凝候选 terminal（25 个吊顶口），其
 * position 必须落在宿主房间（可解析时）某个带 area 的吊顶分区边界内；落在所有分区之外
 * 即 error。冷凝候选是 y=0.10 地面独立物理量（§4.2「合法单源」行），不是风口，不参与。
 */
export function lintHvacTerminalCeilingBands(input: HvacTerminalLintInput): HvacTerminalLintIssue[] {
  const issues: HvacTerminalLintIssue[] = [];
  const { terminals, ceiling, anchors = [], routes = [] } = input;
  const bands = bandZones(ceiling);
  const zoneById = new Map(ceiling.map((zone) => [zone.id, zone]));
  for (const terminal of terminals) {
    if (terminal.kind === 'condensate_drain_candidate') continue;
    const hostRoom = resolveHostRoomId(terminal, anchors, routes, zoneById);
    const candidates = hostRoom === undefined ? bands : bands.filter((zone) => zone.room === hostRoom);
    if (hostRoom !== undefined && candidates.length === 0) {
      issues.push(issue('error', 'terminal_host_room_without_band',
        `宿主房间 ${hostRoom} 没有任何带 area 的吊顶分区，${terminal.id} 无法核对落位（分区数据缺失或 room 字段漂移）`, terminal.id));
      continue;
    }
    const tolerance = terminalFaceTolerance(terminal);
    const hit = candidates.find((zone) => zoneContainsPoint(zone, terminal.position.x, terminal.position.z, tolerance));
    if (!hit) {
      const detail = candidates.map((zone) => {
        const [x1, z1, x2, z2] = zone.area as [number, number, number, number];
        const dx = Math.max(x1 - terminal.position.x, terminal.position.x - x2, 0);
        const dz = Math.max(z1 - terminal.position.z, terminal.position.z - z2, 0);
        return `${zone.id}(越出 x=${dx.toFixed(3)}/z=${dz.toFixed(3)})`;
      }).join(', ');
      issues.push(issue('error', 'terminal_outside_ceiling_band',
        `风口 ${terminal.id} (${terminal.position.x},${terminal.position.z}) 不在${hostRoom ? `宿主房间 ${hostRoom} 的` : '任何'}吊顶分区带内`
        + `（百叶装不进吊顶带就是废口；侧装面容差 ${TERMINAL_FACE_PLANE_TOLERANCE_M}m）。候选：${detail || '无'}`, terminal.id));
    }
  }
  return issues;
}

/**
 * 裁定一落地：access 检修口 = 宿主 + 结构化 offset，断言
 *   offset == position − serves_unit 宿主 position（容差 0.005m）。
 * 坐标真值仍只有 position 一份；offset 是机器可校验的关系声明，取代 reason 散文。
 */
export function lintHvacAccessOffsets(input: Pick<HvacTerminalLintInput, 'terminals' | 'ceiling'>): HvacTerminalLintIssue[] {
  const issues: HvacTerminalLintIssue[] = [];
  const zoneById = new Map(input.ceiling.map((zone) => [zone.id, zone]));
  for (const terminal of input.terminals) {
    if (terminal.offset !== undefined && terminal.system !== 'access') {
      issues.push(issue('error', 'terminal_offset_outside_access',
        `${terminal.id} 声明了 offset 但 system=${terminal.system}——offset 仅限 access 检修口（宿主+偏移关系声明）`, terminal.id));
    }
    if (terminal.system !== 'access') continue;
    if (terminal.serves_unit === undefined) {
      issues.push(issue('error', 'access_serves_unit_missing', `access 检修口 ${terminal.id} 未声明 serves_unit（宿主内机 ceiling id）`, terminal.id));
      continue;
    }
    if (terminal.offset === undefined) {
      issues.push(issue('error', 'access_offset_missing', `access 检修口 ${terminal.id} 未声明结构化 offset（= position − 宿主 position；裁定一 2026-11-08）`, terminal.id));
      continue;
    }
    const host = zoneById.get(terminal.serves_unit);
    if (!host) {
      issues.push(issue('error', 'access_offset_host_missing', `access 检修口 ${terminal.id} 的宿主 ${terminal.serves_unit} 不存在`, terminal.id));
      continue;
    }
    const hostPos = normalizeCeilingZone(host);
    if (hostPos.x === undefined || hostPos.z === undefined) {
      issues.push(issue('error', 'access_offset_host_position_missing', `宿主 ${host.id} 无 x/z 且无 area，${terminal.id} 的 offset 无法对账`, terminal.id));
      continue;
    }
    const expectedX = terminal.position.x - hostPos.x;
    const expectedZ = terminal.position.z - hostPos.z;
    if (Math.abs(terminal.offset.x - expectedX) > HVAC_ASSERT_TOLERANCE_M || Math.abs(terminal.offset.z - expectedZ) > HVAC_ASSERT_TOLERANCE_M) {
      issues.push(issue('error', 'access_offset_mismatch',
        `${terminal.id} 的 offset (${terminal.offset.x},${terminal.offset.z}) ≠ position − 宿主 ${host.id} position `
        + `= (${expectedX.toFixed(3)},${expectedZ.toFixed(3)})（容差 ${HVAC_ASSERT_TOLERANCE_M}m）——真值只有 position 一份，两处必须恒等`, terminal.id));
    }
  }
  return issues;
}

interface LdDecoSegment { terminal: HvacTerminalWithOffset; start: number; end: number; }

function rowAxis(terminal: HvacTerminalWithOffset): 'x' | 'z' {
  // east/west 立面行的长度沿 z（玄关西立面百叶拉通南北向）。
  // bottom 纵列（2026-12-25 手册修正）：42机底面板两条工程面板沿南北长1000，
  // length=东西宽、grille_height=南北长，grille_height>length 时行轴为 z、行平面为 x 列心；
  // 常规底面短回风（length>grille_height）仍沿 x。
  if (terminal.mount_face === 'east' || terminal.mount_face === 'west') return 'z';
  if (terminal.mount_face === 'bottom' && (terminal.grille_height ?? 0) > (terminal.length ?? 0)) return 'z';
  return 'x';
}

function rowPlane(terminal: HvacTerminalWithOffset): number {
  return rowAxis(terminal) === 'z' ? terminal.position.x : terminal.position.z;
}

function segmentOf(terminal: HvacTerminalWithOffset): LdDecoSegment | undefined {
  if (terminal.length === undefined) return undefined;
  if (rowAxis(terminal) === 'z' && terminal.mount_face === 'bottom') {
    if (terminal.grille_height === undefined) return undefined;
    return { terminal, start: terminal.position.z - terminal.grille_height / 2, end: terminal.position.z + terminal.grille_height / 2 };
  }
  const center = rowAxis(terminal) === 'z' ? terminal.position.z : terminal.position.x;
  return { terminal, start: center - terminal.length / 2, end: center + terminal.length / 2 };
}

/**
 * LD-deco 铺满 lint（§5.3 指标 7「8 + 铺满 lint」结局）：带 = 吊顶带边界（宿主分区的
 * area x 向）；同一行（mount_face + z）上装饰段与功能段必须精确铺满带边界，不留缝隙
 * 也不重叠；登记的 R18 有意空白是唯一合法缺口，且任何段压进空白即 error（不许堵上）。
 * 只检查「含装饰段的行」：检修口/纯功能行不属 LD 三层线语言。
 */
export function lintHvacLdDecoBandFill(input: Pick<HvacTerminalLintInput, 'terminals' | 'ceiling'>): HvacTerminalLintIssue[] {
  const issues: HvacTerminalLintIssue[] = [];
  const { terminals, ceiling } = input;
  const deco = terminals.filter((terminal) => terminal.kind === 'decorative_louver');
  if (deco.length === 0) return issues;
  const bands = bandZones(ceiling);
  // 宿主带逐带解析（2026-12-25 泛化）：装饰段可分布在多个吊顶带（客厅设备带南行 +
  // 玄关西立面行），每个含装饰段的带各自做行铺满判定；旧「多数决唯一带」在两带
  // 各 2 段时误报歧义。段中心同时命中相邻带（共享边线）时两带都查，段端越界即红。
  // 宿主带含装饰段的带 + 登记空白行所在带（2026-12-26 71侧槽1.8m南行
  // 无装饰段、只剩功能槽+实心空白，仍须执法铺满）。
  const blankRowTerminals = terminals.filter((terminal) => terminal.mount_face !== undefined
    && LD_DECO_INTENTIONAL_BLANKS.some((blank) => blank.mount_face === terminal.mount_face
      && (blank.axis ?? 'x') === rowAxis(terminal)
      && Math.abs(blank.z - rowPlane(terminal)) <= LD_DECO_ROW_EPSILON_M));
  const hostBands = bands.filter((zone) => [...deco, ...blankRowTerminals].some((segment) =>
    zoneContainsPoint(zone, segment.position.x, segment.position.z, terminalFaceTolerance(segment))));
  if (hostBands.length === 0) {
    issues.push(issue('error', 'ld_deco_band_zone_ambiguous',
      '装饰段不落在任何吊顶分区内——LD-deco 带边界检查挂起', deco[0]!.id));
    return issues;
  }

  for (const band of hostBands) {
    const area = band.area as [number, number, number, number];
    // 行分组：带内、声明了长度的 terminal，按 (mount_face, 行平面坐标) 聚合。
    interface Row { mountFace: string; plane: number; axis: 'x' | 'z'; segments: LdDecoSegment[]; }
    const rows: Row[] = [];
    for (const terminal of terminals) {
      if (terminal.kind === 'condensate_drain_candidate') continue;
      const tolerance = terminalFaceTolerance(terminal);
      if (!zoneContainsPoint(band, terminal.position.x, terminal.position.z, tolerance)) continue;
      if (terminal.mount_face === undefined) continue;
      const segment = segmentOf(terminal);
      if (!segment) continue;
      const plane = rowPlane(terminal);
      const row = rows.find((candidate) => candidate.mountFace === terminal.mount_face && Math.abs(candidate.plane - plane) <= LD_DECO_ROW_EPSILON_M);
      if (row) row.segments.push(segment);
      else rows.push({ mountFace: terminal.mount_face, plane, axis: rowAxis(terminal), segments: [segment] });
    }

    const blanksFor = (row: Row, bandStart: number, bandEnd: number): LdDecoIntentionalBlank[] => LD_DECO_INTENTIONAL_BLANKS.filter((blank) =>
      blank.mount_face === row.mountFace && (blank.axis ?? 'x') === row.axis
      && Math.abs(blank.z - row.plane) <= LD_DECO_ROW_EPSILON_M
      && blank.x1 < bandEnd + LD_DECO_EXACT_EPSILON_M && blank.x2 > bandStart - LD_DECO_EXACT_EPSILON_M).sort((a, b) => a.x1 - b.x1);

    for (const row of rows) {
      const hasDeco = row.segments.some((segment) => segment.terminal.kind === 'decorative_louver');
      // 框实体带边界取内轮廓（立面边在轮廓上），不取外矩形 area——
      // 北带外缘不是东立面百叶行的铺满边界（2026-12-26 框迁移）。
      const contour = (band as { frame?: { contour: [number, number, number, number] } }).frame?.contour;
      const bandStart = row.axis === 'z' ? (contour ? contour[1] : area[1]) : (contour ? contour[0] : area[0]);
      const bandEnd = row.axis === 'z' ? (contour ? contour[3] : area[3]) : (contour ? contour[2] : area[2]);
      // 空白按带取（2026-12-28 双出风面板：不同带的行平面可能落在 5mm 行分组容差内
      // ——主卧回风行与客房底面板行曾落在 5mm 行分组容差内（2026-12-30实装后主卧回风行 z=4.2475、客房面板中心 z=4.6045 已分开）——空白登记只对落在其带范围内的行生效，
      // 不跨带串扰（否则甲带的空白会把乙带的无装饰行误拉进铺满执法）。
      const blanks = blanksFor(row, bandStart, bandEnd);
      // 无装饰段但登记了有意空白的行同样执法铺满（2026-12-26 71侧槽1.8m：
      // 南行只剩功能槽+两侧实心封板空白，槽长漂移必须红，不因删装饰段失守）。
      if (!hasDeco && blanks.length === 0) continue;
      const rowId = `行 (${band.id} ${row.mountFace}, ${row.axis === 'z' ? 'x' : 'z'}=${row.plane})`;
      for (const segment of row.segments) {
        if (segment.start < bandStart - LD_DECO_EXACT_EPSILON_M || segment.end > bandEnd + LD_DECO_EXACT_EPSILON_M) {
          issues.push(issue('error', 'ld_deco_row_out_of_band',
            `${rowId} 的 ${segment.terminal.id} 段 [${segment.start.toFixed(3)},${segment.end.toFixed(3)}] 越出带边界 [${bandStart},${bandEnd}]`, segment.terminal.id));
        }
        for (const blank of blanks) {
          if (segment.start < blank.x2 - LD_DECO_EXACT_EPSILON_M && segment.end > blank.x1 + LD_DECO_EXACT_EPSILON_M) {
            issues.push(issue('error', 'ld_deco_row_fills_intentional_blank',
              `${rowId} 的 ${segment.terminal.id} 段 [${segment.start.toFixed(3)},${segment.end.toFixed(3)}] 压进有意空白 [${blank.x1},${blank.x2}]`
              + `——不许为了铺满把有意空白堵上（${blank.basis}）`, segment.terminal.id));
          }
        }
      }
      const sorted = [...row.segments].sort((a, b) => a.start - b.start);
      let cursor = bandStart;
      // 同一平面可有两行不同带边界（餐厅框东立面与玄关西面共面），
      // 空白按游标位置匹配消费，不假设单行顺序。
      const remainingBlanks = [...blanks];
      const consumeBlankAtCursor = (nextStart: number): boolean => {
        const i = remainingBlanks.findIndex((b) => Math.abs(cursor - b.x1) <= LD_DECO_EXACT_EPSILON_M
          && Math.abs(nextStart - b.x1) > LD_DECO_EXACT_EPSILON_M
          && nextStart >= b.x2 - LD_DECO_EXACT_EPSILON_M);
        if (i < 0) return false;
        cursor = remainingBlanks[i].x2;
        remainingBlanks.splice(i, 1);
        return true;
      };
      for (const segment of sorted) {
        consumeBlankAtCursor(segment.start);
        if (segment.start > cursor + LD_DECO_EXACT_EPSILON_M) {
          issues.push(issue('error', 'ld_deco_row_gap',
            `${rowId} 在 [${cursor.toFixed(3)},${segment.start.toFixed(3)}] 有缝隙——同一行上装饰段与功能段必须精确铺满带边界`, segment.terminal.id));
        } else if (segment.start < cursor - LD_DECO_EXACT_EPSILON_M) {
          issues.push(issue('error', 'ld_deco_row_overlap',
            `${rowId} 的 ${segment.terminal.id} 段起点 ${segment.start.toFixed(3)} 与前段末端 ${cursor.toFixed(3)} 重叠——不许重叠`, segment.terminal.id));
        }
        cursor = Math.max(cursor, segment.end);
      }
      consumeBlankAtCursor(bandEnd);
      if (cursor < bandEnd - LD_DECO_EXACT_EPSILON_M) {
        issues.push(issue('error', 'ld_deco_row_gap',
          `${rowId} 在 [${cursor.toFixed(3)},${bandEnd.toFixed(3)}] 未铺满带边界（若为有意空白须先登记 LD_DECO_INTENTIONAL_BLANKS）`, row.segments[0]?.terminal.id));
      }
    }
  }
  return issues;
}

/** 三项检查合并入口（test:server 与后续 verify:all 接线共用）。 */
export function lintHvacTerminals(input: HvacTerminalLintInput): HvacTerminalLintIssue[] {
  return [
    ...lintHvacTerminalCeilingBands(input),
    ...lintHvacAccessOffsets(input),
    ...lintHvacLdDecoBandFill(input),
  ];
}

/**
 * branch_dining ↔ MEP refrigerant-dining via 节点的跨文件逐位 parity 门禁
 * （issue #98 S2-B 验伪轮修复：业主裁定三只裁了「对齐到 2.6」，对齐本身不产生门禁——
 * 既有 junction↔hvac-anchor 等值断言（mep-hvac-coordination-schema.ts:238-252）只遍历
 * MEP junctions（2026-11-14 全带泵重画后 MEP junctions 为空——R25 汇流节点已删除），branch_dining 是 hvac.yaml route
 * via 引用的锚点、refrigerant-dining 的 (8.00,4.30,2.60) 是 MEP yaml 的 via 内联点，两文件
 * 之间此前无任何机器对账，变异 branch_dining y→2.55 时上述断言零红（空转面，独立验伪员
 * m2-dining255 实测）。§6.1-8 明文不许留无门禁的中间态，故补此对账。
 *
 * 范围有意收窄：对账表只登记裁定三明确认定的同源对（branch_dining reason「沿用 MEP
 * refrigerant-dining 显式协调节点」，DEC-2026-10-06-R5）；其余 4 个 branch_* 是 schematic_only
 * 示意（裁定四，离 MEP 折线 0.000–0.364m，MEP 不引用），不做 parity——把 22 条 diagram
 * route 全量对齐 MEP 属 §6.3-10 未裁口径，不许顺手写进数据。对账表是快照：扩展/收缩都是
 * 评审事件。判据与 junction 门禁同口径：逐位 ≤1e-6，两端任一漂移即红。
 */
export interface HvacMepNodeParityPair {
  anchorId: string;
  mepRouteId: string;
  viaIndex: number;
}
export const HVAC_MEP_NODE_PARITY_PAIRS: readonly HvacMepNodeParityPair[] = [
  { anchorId: 'branch_dining', mepRouteId: 'refrigerant-dining', viaIndex: 0 },
];
/** 跨文件逐位等值容差：与 junction↔anchor 门禁（schema.ts:247 同类比较）同口径。 */
export const HVAC_MEP_PARITY_EPSILON_M = 1e-6;

export function lintHvacMepNodeParity(input: {
  anchors: readonly HvacAnchorWithSchematicOnly[];
  /** 统一出口的已解路由（issue #98 二阶段 S1）：对账读 resolved.viaPoints，不读原始 route.via。 */
  mepRoutes: ReadonlyArray<ResolvedMepRoute>;
}): HvacTerminalLintIssue[] {
  const issues: HvacTerminalLintIssue[] = [];
  for (const pair of HVAC_MEP_NODE_PARITY_PAIRS) {
    const anchor = input.anchors.find((item) => item.id === pair.anchorId);
    if (!anchor) {
      issues.push(issue('error', 'mep_node_parity_pair_broken', `parity 对账的 hvac 锚点 ${pair.anchorId} 不存在（对账表失效，须复核 HVAC_MEP_NODE_PARITY_PAIRS）`));
      continue;
    }
    if (!anchor.position) {
      issues.push(issue('error', 'mep_node_parity_pair_broken', `parity 对账的 hvac 锚点 ${pair.anchorId} 无 position（对账表只覆盖内联坐标锚点）`));
      continue;
    }
    const resolved = input.mepRoutes.find((item) => item.route.id === pair.mepRouteId);
    if (!resolved) {
      issues.push(issue('error', 'mep_node_parity_pair_broken', `parity 对账的 MEP route ${pair.mepRouteId} 不存在（对账表失效，须复核 HVAC_MEP_NODE_PARITY_PAIRS）`));
      continue;
    }
    if (resolved.unresolved.includes('via')) {
      issues.push(issue('error', 'mep_node_parity_pair_broken', `MEP route ${pair.mepRouteId} 的 via 未解出（${resolved.diagnostics.join('；')}），无法与 ${pair.anchorId} 对账`));
      continue;
    }
    const node = resolved.viaPoints[pair.viaIndex];
    if (!node) {
      issues.push(issue('error', 'mep_node_parity_pair_broken', `MEP route ${pair.mepRouteId} 的 via[${pair.viaIndex}] 不存在，无法与 ${pair.anchorId} 对账`));
      continue;
    }
    if (node.y === undefined) {
      issues.push(issue('error', 'mep_node_parity_pair_broken',
        `MEP route ${pair.mepRouteId} 的 via[${pair.viaIndex}] 缺 y——对账表承诺三维逐位相等，缺维即 fail-closed`, pair.anchorId));
      continue;
    }
    const axes: Array<['x' | 'y' | 'z', number, number]> = [
      ['x', anchor.position.x, node.x],
      ['y', anchor.position.y, node.y],
      ['z', anchor.position.z, node.z],
    ];
    for (const [axis, hvacValue, mepValue] of axes) {
      if (Math.abs(hvacValue - mepValue) > HVAC_MEP_PARITY_EPSILON_M) {
        issues.push(issue('error', 'mep_node_parity_mismatch',
          `hvac 锚点 ${pair.anchorId} 的 ${axis}=${hvacValue} 与 MEP ${pair.mepRouteId} via[${pair.viaIndex}] 的 ${axis}=${mepValue}`
          + ` 漂移 ${Math.abs(hvacValue - mepValue).toFixed(4)}m（> ${HVAC_MEP_PARITY_EPSILON_M}）——该锚点 reason 自称沿用此 MEP 协调节点（裁定三/DEC-2026-10-06-R5），两侧必须逐位相等`, pair.anchorId));
      }
    }
  }
  return issues;
}

/**
 * power_* 取电锚点的三方配对 lint（issue #98 第五阶段 S3，任务书第 3 项①②）。
 *
 * 由来（phase5-survey.md §3-2）：「哪个插座供哪台内机」今天住 3 处——ceiling `ac_*.power_point`
 * （6 处，无运行时读者）、hvac `power_*` anchor ref（有读者）、electrical `host_intent` 散文
 * （5 处，sock_child_ac 缺）——但「哪个 anchor 服务哪台内机」只靠 id 里的房间名推断
 * （power_living ↔ ac_living），是隐式映射，不够作为唯一源。S3 给 6 个 power anchor 加显式
 * `serves_unit`（宿主内机 ceiling id），本检查把配对钉成机器断言（四条腿）：
 *   ① anchor.serves_unit 必须声明且指向真实存在的 ac_indoor ceiling 对象；
 *   ② anchor.ref 必须指向 electrical 取电点位，该点位声明的 host_intent（若声明）必须点名
 *      serves_unit；未声明 host_intent 记 warning（登记缺口：sock_child_ac，C FM-4）；
 *   ③ 以该 anchor 为起点的 power route 终点必须是 ref 指向同一 serves_unit 的 indoor anchor
 *      ——serves_unit 因此被 ref / route / host_intent 三面夹住，成为真值而非又一份散文；
 *   ④ 刻意与 S2 的 E8 三方配对测试（hvac-mep-drift-guard.test.ts，读 ceiling
 *      ac_*.power_point）并存：那份断言在 power_point 退场前仍是活门禁，两份配对在同一
 *      配置上必须同时全绿——power_point 的退场（本切片判定保留，消费方在另一路文件清单里）
 *      以本检查 + ④ 的并存绿为替代机制就位的证据。
 *
 * 消费方：tests/server/hvac-terminal-placement-guard.test.ts（test:server 绿/红变异固化）；
 * serves_unit 存在性校验（写错 id 加载期即抛）住 validateProjectHvacFacts，与本函数分工同
 * access offset 的「validate 管存在性、lint 管对账」两层结构。
 */
export interface HvacPowerPairingInput {
  anchors: readonly HvacAnchorWithServesUnit[];
  ceiling: readonly CeilingZone[];
  electrical: ReadonlyArray<{ id: string; host_intent?: string }>;
  routes?: readonly HvacRoute[];
}

export function lintHvacPowerPairing(input: HvacPowerPairingInput): HvacTerminalLintIssue[] {
  const issues: HvacTerminalLintIssue[] = [];
  const { anchors, ceiling, electrical, routes } = input;
  const zoneById = new Map(ceiling.map((zone) => [zone.id, zone]));
  const anchorById = new Map(anchors.map((anchor) => [anchor.id, anchor]));
  for (const anchor of anchors) {
    if (anchor.system !== 'power') continue;
    const servesUnit = anchor.serves_unit;
    if (servesUnit === undefined) {
      issues.push(issue('error', 'power_serves_unit_missing',
        `power 锚点 ${anchor.id} 未声明 serves_unit（服务内机 ceiling id）——「哪个 anchor 服务哪台内机」不得只靠 id 房间名推断（issue #98 S3）`, anchor.id));
      continue;
    }
    const unit = zoneById.get(servesUnit);
    if (!unit) {
      issues.push(issue('error', 'power_serves_unit_unknown', `power 锚点 ${anchor.id} 的 serves_unit ${servesUnit} 不存在`, anchor.id));
      continue;
    }
    if (unit.type !== 'ac_indoor') {
      issues.push(issue('error', 'power_serves_unit_not_indoor',
        `power 锚点 ${anchor.id} 的 serves_unit ${servesUnit} 不是 ac_indoor 内机对象（type=${unit.type}）`, anchor.id));
    }
    if (anchor.ref?.source !== 'electrical') {
      issues.push(issue('error', 'power_ref_not_electrical',
        `power 锚点 ${anchor.id} 的 ref 不是 electrical 取电点位（source=${anchor.ref?.source ?? '无 ref'}）`, anchor.id));
    } else {
      const point = electrical.find((item) => item.id === anchor.ref!.id);
      if (!point) {
        issues.push(issue('error', 'power_ref_point_missing',
          `power 锚点 ${anchor.id} 的 ref 指向不存在的 electrical 点位 ${anchor.ref.id}`, anchor.id));
      } else if (point.host_intent === undefined) {
        issues.push(issue('warning', 'power_host_intent_missing',
          `${point.id} 未声明 host_intent 散文（登记缺口：sock_child_ac，C FM-4）——配对由 anchor.serves_unit 承担`, anchor.id));
      } else if (!point.host_intent.includes(servesUnit)) {
        issues.push(issue('error', 'power_host_intent_mismatch',
          `${point.id} 的 host_intent「${point.host_intent}」未点名 serves_unit ${servesUnit}`, anchor.id));
      }
    }
    if (routes !== undefined) {
      const powerRoutes = routes.filter((route) => route.system === 'power' && route.from === anchor.id);
      if (powerRoutes.length === 0) {
        issues.push(issue('error', 'power_route_missing', `power 锚点 ${anchor.id} 没有任何以它为起点的 power route`, anchor.id));
        continue;
      }
      for (const route of powerRoutes) {
        const target = anchorById.get(route.to);
        if (!target || target.ref?.source !== 'ceiling' || target.ref.id !== servesUnit) {
          issues.push(issue('error', 'power_route_target_mismatch',
            `power route ${route.id} 的终点 ${route.to} 不是 ref 指向 ${anchor.id}.serves_unit=${servesUnit} 的 indoor anchor`
            + `（实际 ref=${target?.ref ? `${target.ref.source}:${target.ref.id}` : '无 ref 或终点不存在'}）`, anchor.id));
        }
      }
    }
  }
  return issues;
}
