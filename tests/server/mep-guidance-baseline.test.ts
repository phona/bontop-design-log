// tests/server/mep-guidance-baseline.test.ts
//
// 「文档不许再漂移」自审计：把 docs/mep-construction-guidance.md 的规模口径与
// §6 验收基线、原量房台账（已于 S2-B 退场） 的表头计数口径、以及 MEP/电气 lint 治理
// 台账（docs/design-iterations/mep-lint-governance-20261006/review-manifest.json）
// 全部绑到**实算**上。
//
// 设计原则（与 facts-lint.test.ts 同一套纪律，遵循 node:test/strict）：
//   1. 不写死任何 warning 总数（219 / 71 / 40 / 160 / 19 …）。文档侧写「与实算一致」
//      的语义，数字由本测试从 CLI 的 JSON 输出实时取，两侧逐项断言相等。
//   2. lint 新增规则/新增分桶时，本测试会因为「实算多出一个 code / 桶计数变大」
//      而 fail，从而强制同步文档与台账——自动跟随，而不是永久绿。
//   3. registry 已锁的规模数除了与机器条目数对账，
//      还额外与 verify:facts 的 INFO 输出对账（路线数 / 吊顶分区数，动态取 CLI 输出）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';

// ─── 被测文档 ────────────────────────────────────────────────────────────────

const GUIDANCE_PATH = 'docs/mep-construction-guidance.md';
const MANIFEST_PATH = 'docs/design-iterations/mep-lint-governance-20261006/review-manifest.json';

const guidance = readFileSync(GUIDANCE_PATH, 'utf8');
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as {
  dispositions: Array<{ code: string; count: number; category: string; disposition: string }>;
  summary?: Record<string, unknown>;
};

/** §6「验收自检」起的正文（规模口径在 §6 之前，分桶表在 §6 内）。 */
const section6 = guidance.slice(guidance.indexOf('## 6. 验收自检'));
assert.ok(section6.length > 0, `${GUIDANCE_PATH} 必须含 ## 6. 验收自检 一节`);

/** §0「规模口径」正文（表格 + 表头口径说明都在本节内）。 */
const section0 = guidance.slice(guidance.indexOf('## 0. 规模口径'), guidance.indexOf('## 1. 走线总则'));

// ─── 实算源 ──────────────────────────────────────────────────────────────────

type MepLintJson = {
  errors: Array<{ code: string; category?: string }>;
  warnings: Array<{ code: string }>;
  counts: { errors: number; warnings: number; routes: number; resolvedRoutes: number };
  categories: Record<string, { count: number; codes: Array<{ code: string; count: number }> }>;
};
type ElectricalLintJson = {
  errors: Array<{ code: string }>;
  warnings: Array<{ code: string }>;
  counts: { errors: number; warnings: number; byCode: Record<string, number> };
};

/** DEC-2026-10-17-R20：must_fix 硬门禁未清时 verify:mep 以 exit=1 退出（severity 口径见
 *  docs/mep-construction-guidance.md §6「2026-10-17」）。expectedStatus 把退出码契约显形：
 *  mep 钉 1（166 项 must_fix 在册），electrical 钉 0。 */
function runJson(script: string, expectedStatus: number): unknown {
  const run = spawnSync('npx', ['tsx', script, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, expectedStatus, `${script} --json 退出码 ${run.status}（期望 ${expectedStatus}）：${run.stderr ?? ''}`);
  return JSON.parse(run.stdout!) as unknown;
}

const mep = runJson('scripts/verify/mep/verify-mep-lint.ts', 1) as MepLintJson; // DEC-2026-10-18-R21：must_fix 139 在册 → exit=1 是契约，不是脚手架坏了
const electrical = runJson('scripts/verify/electrical/verify-electrical-lint.ts', 0) as ElectricalLintJson;
const registry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as {
  contracts: Array<{ id: string; registered_conflicts?: number; prose?: Array<{ extract: string; expect_matches?: number }> }>;
  facts: Array<{ id: string; value?: string }>;
};

/** verify:facts 的 INFO 行是「路线点位低于吊顶完成面」处数/路线数/分区数的唯一机器口径（动态解析）。 */
const factsRun = spawnSync('npx', ['tsx', 'scripts/verify/facts/verify-facts.ts'], { encoding: 'utf8' });
const factsOut = `${factsRun.stdout ?? ''}${factsRun.stderr ?? ''}`;

// ─── 解析帮助 ────────────────────────────────────────────────────────────────

/** 把 §6 的 markdown 表格行拆成 { label, count, codes }。 */
function parseGuidanceTable(text: string): Array<{ label: string; count: number; codes: Array<[string, number]> }> {
  const rows: Array<{ label: string; count: number; codes: Array<[string, number]> }> = [];
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').map((c) => c.trim()).filter((c, i, all) => !(i === 0 && c === '') && c !== '');
    if (cells.length < 3) continue;
    const [label, countCell, detail] = cells;
    if (!/^\d+$/.test(countCell)) continue;
    const codes: Array<[string, number]> = [];
    for (const m of detail.matchAll(/([a-z][a-z0-9_]*)\s+(\d+)/g)) codes.push([m[1], Number(m[2])]);
    rows.push({ label, count: Number(countCell), codes });
  }
  return rows;
}

const perCode = (items: Array<{ code: string }>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const item of items) out[item.code] = (out[item.code] ?? 0) + 1;
  return out;
};
const mepPerCode = perCode(mep.warnings);
const mepErrorPerCode = perCode(mep.errors);
const mepBucketPerCode: Record<string, Record<string, number>> = {};
for (const [bucket, bucketSummary] of Object.entries(mep.categories ?? {})) {
  mepBucketPerCode[bucket] = Object.fromEntries(bucketSummary.codes.map((c) => [c.code, c.count]));
}

// ─── §6：三桶 + 电气规则组与实算逐项相等（不写死总数） ─────────────────────

test('§6 验收基线：MEP 三桶/电气规则组的条数与代码明细必须等于实算（不写死 warning 总数）', () => {
  // ① error 契约：DEC-2026-10-17-R20 起 must_fix 桶统一进 errors（8aef523 硬门禁），
  //    verify:mep 的 errors = must_fix 实算 130（DEC-2026-10-28-R03 书房酒店布局后实测：route_overlap 63 / route_not_orthogonal 27 / route_furniture_collision 10 / unsupported_span 8 / floor_band_method_mismatch 1，其余 code 不变，较 R02 对账 126 净 −1（回风 return-air-parent 正交化），见 guidance §6 R03 对账增量；DEC-2026-10-26-R02 书房墙垛建模 + 书桌东移 + 衣柜南延后实测 127，DEC-2026-10-27-R01 删床头路线后 126）；electrical 仍 0 error。
  //    issue #98 第五阶段 S1（E4）：supply_air/return_air 纳入端点绑定兜底 + hvacTerminals 候选池，
  //    5 条 inline `to:` 抄 terminal xyz 的真双写首次显形 → endpoint_not_bound_to_point ×5（must_fix
  //    error），125→130；issue #98 第五阶段 S2（2026-11-08）：5 条已改绑 terminal id（to_height
  //    保留、坐标按构造不变，DXF/takeoff 零几何变化），endpoint_not_bound_to_point 归零并回钉 125
  //    （设计文档 §4.4-E4 / §5.3 指标 9）。
  //    2026-11-13 issue #116：950 衣柜 + 顶封 + 双悬浮板 + 三件 PVC 链件删除，
  //    route_furniture_collision 10→9（−3：condensate-master、strong-ded-bathheaters-mbath、
  //    strong-power-mbath-service 三条与 mb.wardrobe_950 的碰撞随柜删除而消失；
  //    +2：新通顶柜 mb.full_height_cabinet（柜身 2.50 + 顶封至 2.80，全高包络）引入
  //    condensate-master 1.61m 与 strong-ded-bathheaters-mbath 1.41m 穿入新柜——前者随
  //    全带泵改路由另案重画，后者待改道/开检修槽裁定；净 125→124）。其余 code 不变。
  //    2026-11-14 issue #98 MEP batch 1 全带泵重画：五条冷凝水支管改泵扬 2.70 + 1%
  //    坡直达客卫固定候选点，R25 汇流节点删除；must_fix 124→117（route_overlap 63→59：
  //    儿童房 4 条 must_fix 重叠随改道消失；route_furniture_collision 9→8：主卧 1.61m
  //    穿柜碰撞消除；unsupported_span 8→6：主卧/书房竖直下引段消失；其余 must_fix
  //    code 不变），warnings 226→231（survey 98→91、envelope 128→140，见 guidance §6 表）。
  //    2026-11-16 issue #98 MEP batch 强电关系化：51 条强电路由绝对 via 改关系步（逐点等价）
  //    + 13 处 gap-2 斜段拆分 + strong-light-child 补 w_strip_east 穿墙声明；must_fix 117→92
  //    （route_not_orthogonal 27→0：斜段全部正交化；route_endpoint_unusable 1→0：
  //    sock_balcony_washer/dryer h 1.2→1.85、washer blocked 清除；unsupported_span 6→9：
  //    新增 strong-light-master / strong-light-bedrooms-master-bed-north /
  //    strong-light-bedrooms-child-door 3 条；route_overlap 59 不变），warnings 231→232
  //    （survey 91→94：ceiling_clearance_unverified 42→43、penetration_door_clearance 17→18、
  //    shear_wall_penetration 12→13；envelope 140→138：route_overlap 53→48、
  //    route_clearance_unverified 35→38，见 guidance §6 表）；电气 53→52
  //    （circuit_member_dangling_or_superseded 随 washer blocked 清除归零）。
  //    同日并行改动（strong-power-parent-child-childbed 段几何调整，未提交）：route_overlap
  //    must_fix 59→60、envelope 48→49，当前实算 93 errors / 233 warnings。
  //    2026-11-16 Codex blocking 修复（PR #248）：strong-power-parent-child-study-curtain
  //    在 (7.20,6) 先 vertical_to 升至 2.70 再南行，南行段全程 2.70m 板上方明敷；
  //    route_overlap must_fix 60→58（与 weak-main-living / weak-parent 的 2.55m 共线
  //    重叠消失 2 处）、ceiling_clearance_unverified 43→41（2 处 110mm hit 清零），
  //    当前实算 91 errors / 231 warnings。
  //    2026-11-16 Codex blocking 修复（PR #248，第二轮）：strong-power-parent-child-childbed
  //    升位由 (4.35,4.60) 移至南行段 (5.60,4.00)——原竖直段穿冷媒主管/支管（2.60m 沿
  //    z=4.6）与冷凝水主管（约 2.69m）中心线共 3 处；route_overlap must_fix 58→56、
  //    envelope 49→47（冷凝水主管 1 处 + 冷凝水支管 1 处 envelope warning 同批消失），
  //    当前实算 89 errors / 229 warnings。
  //    2026-11-16 Codex blocking 修复（PR #248，第四轮）：7 条路由往返折返同批消除
  //    （strong-light-master/parent/child/study、strong-power-mbath-service、
  //    strong-power-parent-child-guest-bed-r、strong-light-bedrooms-child-door）；
  //    unsupported_span 9→8（child-door 改走 x=4.10 带北行后东行）、route_overlap
  //    envelope 47→45、route_clearance_unverified 38→37，当前实算 88 errors / 226 warnings。
  //    注：本数以 cabinetHeight: 2.80（总高）实测；若误写 2.50 会把柜压扁、少计 2 条。
  //    2026-11-23 通长假梁改道（门头盒暴露的飞线改贴墙/进梁，空调电源末段拆正交）：
  //    verify:mep 实算 88→83（route_overlap 56→54、unsupported_span 8→5、
  //    route_not_orthogonal 仍为 0）。这是几何变了以后的实算钉，不是放宽上限。
  //    2026-11-27 量房回填 + 自家设计走一轮：83→87（本轮接手时 HEAD 实测：
  //    量房回填与干湿分离放弃移台盆后，客卫南缘入口墙新增穿墙未声明 18 处 +
  //    孤儿声明 2 条；survey 91→95、envelope 134→132，见 guidance §6 表与台账）
  //    →67（本轮：补 17 条客卫南缘入口墙穿墙声明 + 清 2 条孤儿声明，
  //    penetration_missing 18→0、penetration_declaration_orphaned 2→0；
  //    其余 must_fix 码不变）。这是几何变了以后的实算钉，不是放宽上限。
  //    2026-11-28 9 条拍板实施：67→64（route_furniture_collision 7→5：A2 冰箱专线
  //    改地面开槽、冰箱↔客卫洗手台柜 0.43m 碰撞消除，A3 弱电备用线改走主卧入户门、
  //    弱电↔书房衣柜踏步 2.26m 碰撞消除；endpoint_inaccessible 1→0：A5 洗碗机插座
  //    东移 20 公分出机身；route_overlap 53 不变：A3 −1 与 A5 +1 相抵；其余码不变）。
  //    这是几何变了以后的实算钉，不是放宽上限。
  //    2026-11-28 家具/走线委托实施：64→65（unsupported_span 3→4：夜灯插座
  //    strong-light-entry-night-mid 由垫层改走吊顶 conduit，末段贴半高柜东脸竖直下引
  //    2.05m（2.55→0.30），lint 仅认吊顶/墙/地面为支撑、不认家具面，故报
  //    unsupported_span——为 lint 模型缺口（贴柜下引有实体依托），非设计缺陷，
  //    见路由 reason 接受记录；其余码不变）。这是几何变了以后的实算钉，不是放宽上限。
  // 2026-12-04 厨房墙插化后实算：47 = route_overlap 43 + suppressed_wall_crossing 2
  // + unsupported_span 1 + mep_endpoint_service_conflict 1。2026-12-03 的 48 为旧快照，
  // 后续并发布局/路由改动已使 must_fix 回到 48；本轮主卫换位与口袋门未新增 error。
  // 2026-12-06 走地整改落地（设计档 b2756d1d 重放到 6a69e1ef）：48→20 = route_overlap 19
  // + suppressed_wall_crossing 1（route_overlap 44→19、suppressed_wall_crossing 2→1、
  // unsupported_span 1→0、mep_endpoint_service_conflict 1→0）。30 条走地路线 0 error；
  // 余下 20 条全在基线既有路线（见 round.yaml wiring-floor-20261205 OI-WF-01）。
  // 设计档曾把本行放宽为 ≤48，落地按「实算钉、不放宽」的口径改回等号。
  // 2026-12-07 成品门框口径：20→21，仅新增 strong-floor-rooms-child-bed 在 d_bnw 的
  // must_fix penetration_door_clearance（x=4.90 距成品门框外沿 0.0645m）；路线不改、显形待业主定。
  // §6 表与治理台账须同步改，否则本测试在表行对账处红。
  // 2026-12-10 合并树实算：HEAD 主卧吸顶灯移位 (1.70,6.00)→(2.90,6.85) 清掉
  // strong-light-bedrooms-master-bed-north 起点 route_overlap 1 条（21→20 侧），远端走地第二批清掉
  // washer/refrigerant-trunk 共段 route_overlap 1 条（20→19 侧）；两侧独立减量同在合并树，实算 19→18。
  // 这是几何变了之后的实算钉，不是放宽上限。
  assert.equal(mep.counts.errors, 17, `verify:mep must_fix errors 应为 17（2026-12-15 业主裁定 d_study 合页改东端：完成切口西缘 6.1604→6.2104，既有走地路线 strong-floor-rooms-parent-bed-r 穿点 (6.35,5.51) 距西框 0.1896→0.1396m <0.15m，新增 must_fix penetration_door_clearance 1 条），实际 ${mep.counts.errors}`);
  assert.deepEqual(mepErrorPerCode, { penetration_door_clearance: 2, suppressed_wall_crossing: 1, route_overlap: 14 });
  assert.equal(mep.categories.must_fix_before_briefing?.count, mep.counts.errors, 'errors 必须恰为 must_fix 桶计数（硬门禁口径）');
  assert.equal(electrical.counts.errors, 0, `verify:electrical 应 0 error，实际 ${electrical.counts.errors}`);

  // ② 文档不写死总数，只写「与实算一致」的语义；一旦有人把总数抄回来，这里立刻炸
  assert.match(section6, /verify:mep`\s*=\s*\*\*与实算一致的 error \/ warning 数/);
  assert.match(section6, /verify:electrical`\s*=\s*\*\*0 error \/ 与实算一致/);
  assert.equal(/0 error \/ \d+ warning/.test(section6), false, '§6 不许写死 warning 总数，只许写「与实算一致」');

  const rows = parseGuidanceTable(section6);
  const grouped = rows.filter((r) => /^MEP\b/.test(r.label));
  const electricRows = rows.filter((r) => /^电气/.test(r.label));

  // ③ 实算的每个分桶在文档里都必须有一行，且行内计数 = 实算桶计数
  for (const bucket of Object.keys(mep.categories ?? {})) {
    const row = grouped.find((r) => r.label.includes(bucket));
    assert.ok(row, `§6 分桶表缺少 MEP 桶 ${bucket} 一行`);
    assert.equal(row!.count, mep.categories[bucket].count, `§6 桶 ${bucket} 声明 ${row!.count} ≠ 实算 ${mep.categories[bucket].count}`);
    const claimed = Object.fromEntries(row!.codes);
    assert.deepEqual(claimed, mepBucketPerCode[bucket], `§6 桶 ${bucket} 的代码明细必须与实算完全一致`);
  }
  assert.equal(grouped.length, Object.keys(mep.categories ?? {}).length, '§6 的 MEP 桶行数必须与实算分桶数一致');

  // ④ 三桶之和 = verify:mep 总 warning（新规则落入既有桶 → 桶计数变 → 文档必须同步）
  const bucketSum = grouped.reduce((acc, r) => acc + r.count, 0);
  // DEC-2026-10-17-R20：R19 硬门禁后 must_fix 桶计入 errors，三桶之和应对齐总 findings（errors+warnings=381），不再等于 warnings 单值
  assert.equal(bucketSum, mep.counts.errors + mep.counts.warnings, `§6 三桶之和 ${bucketSum} ≠ verify:mep 总 findings ${mep.counts.errors + mep.counts.warnings}`);

  // ⑤ 电气：文档的「电气」行合并起来必须覆盖 byCode 全部键，且逐 code 计数一致
  assert.ok(electricRows.length >= 1, '§6 分桶表必须含电气规则组行');
  const claimedElectrical: Record<string, number> = {};
  let electricalRowSum = 0;
  for (const row of electricRows) {
    electricalRowSum += row.count;
    for (const [code, count] of row.codes) claimedElectrical[code] = (claimedElectrical[code] ?? 0) + count;
  }
  assert.deepEqual(claimedElectrical, electrical.counts.byCode, '§6 电气规则组的代码明细必须与 verify:electrical 实算完全一致');
  assert.equal(electricalRowSum, electrical.counts.warnings, `§6 电气分组之和 ${electricalRowSum} ≠ 实算 ${electrical.counts.warnings}`);

  // ⑥ MEP 侧：文档声称出现的每个 code 必须真实存在于本次 lint 输出里（防写死历史 code）
  for (const row of grouped) {
    for (const [code] of row.codes) {
      // DEC-2026-10-17-R20：R19 硬门禁后 must_fix 桶 code 在 error 侧，双侧注册表都算数
      assert.ok(code in mepPerCode || code in mepErrorPerCode, `§6 提到 ${code}，但本次 verify:mep 的 warning/error 侧都没有该 code（要么漏登、要么已过时）`);
    }
  }
  // 反向：must_fix 桶与 envelope 桶里出现的 code 必须都在 §6 规则清单里有登记
  for (const bucket of ['must_fix_before_briefing', 'envelope_approximation', 'survey_dependent']) {
    for (const [code] of Object.entries(mepBucketPerCode[bucket] ?? {})) {
      assert.ok(section6.includes(code), `§6 规则清单漏登实算 code ${code}（桶 ${bucket}）`);
    }
  }
});

// ─── §0：规模口径与机器条目数逐项相等 ──────────────────────────────────────

test('§0 规模表：路由/层/电点/给排水点/吊顶分区与机器条目数一致，契约登记数与实算一致', () => {
  const mepCoordination = parseYaml(readFileSync('config/mep-hvac-coordination.yaml', 'utf8')) as {
    routes: unknown[];
    layers: Record<string, unknown>;
  };
  const electricalPoints = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as unknown[];
  const plumbingPoints = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as unknown[];
  const ceilingZones = parseYaml(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')) as unknown[];

  // 与 facts.yaml 的 mirror 正则同族：改写量必须同步改 facts.yaml 的 extract，否则本测试先炸
  const claims: Array<[string, RegExp, number]> = [
    ['mep 路由数', /mep-hvac-coordination\.yaml[^0-9]{0,12}共\s*(\d+)\s*条路由/, mepCoordination.routes.length],
    ['mep 层数', /mep-hvac-coordination\.yaml[^0-9]{0,12}共\s*(\d+)\s*层/, Object.keys(mepCoordination.layers).length],
    ['电点数', /electrical\.yaml[^0-9]{0,12}共\s*(\d+)\s*个点位/, electricalPoints.length],
    ['给排水点数', /plumbing\.yaml[^0-9]{0,12}共\s*(\d+)\s*个点位/, plumbingPoints.length],
    ['吊顶分区数', /ceiling\.yaml[^0-9]{0,12}共\s*(\d+)\s*个吊顶分区/, ceilingZones.length],
  ];
  for (const [name, re, expected] of claims) {
    const hits = [...guidance.matchAll(new RegExp(re.source, 'g'))];
    assert.equal(hits.length, 1, `§0 的 ${name} 口径必须恰好命中 1 次（lane-3 mirror 同族正则），实际 ${hits.length}`);
    assert.equal(Number(hits[0][1]), expected, `§0 声称 ${name}=${hits[0][1]}，机器实算 ${expected}`);
  }
  // 路由数还要与 lint 自己解析出来的条数一致（lint 解析不了 = 空跑，规模口径就失真）
  assert.equal(mep.counts.routes, mepCoordination.routes.length, 'verify:mep 解析出的路由数必须等于 yaml 条目数');

  // 契约 registered_conflicts ↔ §0 表行 prose ↔ verify:facts INFO 三方对账
  const contract = registry.contracts.find((c) => c.id === 'c.mep_layer_below_drop_bottom');
  assert.ok(contract, 'config/facts.yaml 必须登记契约 c.mep_layer_below_drop_bottom');
  assert.equal(typeof contract!.registered_conflicts, 'number', '契约 registered_conflicts 必须存在');
  const proseRe = contract!.prose?.find((p) => p.extract.includes('低于降板完成面的既有冲突'))?.extract;
  assert.ok(proseRe, '契约必须保留 §0 表行的 prose 回抽正则');
  const proseHits = [...guidance.matchAll(new RegExp(proseRe!, 'g'))];
  assert.equal(proseHits.length, 1, `§0 表行的登记数 prose 必须恰好命中 1 次，实际 ${proseHits.length}`);
  assert.equal(Number(proseHits[0][1]), contract!.registered_conflicts, '§0 表行登记数必须与契约 registered_conflicts 一致');
  // 登记事实列不许再把契约行挂到不存在的 fact 上
  const lastRow = section0.split('\n').find((l) => l.includes('低于降板完成面的既有冲突'))!;
  assert.match(lastRow, /契约 `c\.mep_layer_below_drop_bottom`/, '§0 末行的登记事实必须是契约名，不是 fact.mep_routes_count');
  assert.equal(/fact\.mep_routes_count`\s*\+\s*契约/.test(lastRow), false, '§0 末行不许再写「fact.* + 契约」这种不存在的组合');

  // verify:facts 的 INFO 口径：实算处数 / 路线数 / 吊顶分区数（动态）
  const info = factsOut.match(/实算\s*(\d+)\s*处「路线点位低于所经吊顶完成面」，涉及\s*(\d+)\s*条路线\s*\/\s*(\d+)\s*个吊顶分区/);
  assert.ok(info, `verify:facts 必须输出「实算 N 处…涉及 N 条路线 / N 个吊顶分区」，实际输出片段：${factsOut.slice(0, 400)}`);
  assert.equal(Number(info![1]), contract!.registered_conflicts, '契约登记数必须等于 verify:facts 实算数');
  const docChains = section0.match(/涉及\s*\*\*(\d+)\s*条路线\s*\/\s*(\d+)\s*个吊顶分区\*\*/);
  assert.ok(docChains, '§0 正文必须写「涉及 **N 条路线 / N 个吊顶分区**」');
  assert.equal(Number(docChains![1]), Number(info![2]), `§0 路线数 ${docChains![1]} ≠ verify:facts 实算 ${info![2]}`);
  assert.equal(Number(docChains![2]), Number(info![3]), `§0 吊顶分区数 ${docChains![2]} ≠ verify:facts 实算 ${info![3]}`);
});

// ─── 原量房手账表头计数口径（已随 S2-B 退场） ─────────────────────────────
// 2026-11-08 issue #98 S2-B：docs/pending-site-data.md 整份退场，未决项已全数搬到
// config 各对象自己的 status/blocker 字段上，「量表共 N 条」这个自证式计数口径随之消失。
// 替代的不变量在 tests/server/element-state.test.ts 的 blocker 门禁与
// tests/server/decision-knowledge.test.ts 的 landing 词表——都不再需要文档计数。

// ─── 治理台账：逐条与实算一致，且覆盖全部实算 code ───────────────────────

test('治理台账 review-manifest.json：15 条逐项等于实算，且覆盖本次 lint 的全部 code', () => {
  const dispositions = manifest.dispositions;
  const allowed = ['accept', 'reject', 'pending_adjudication'];
  const categories = new Set(Object.keys(mep.categories ?? {}));
  const byCode = new Map(dispositions.map((d) => [d.code, d]));

  // ① 覆盖性：实算出现了的 code，台账必须逐条登记（新规则进来 → 这里 fail）
  for (const code of Object.keys(mepPerCode)) {
    assert.ok(byCode.has(code), `台账漏登实算 MEP code ${code}（count=${mepPerCode[code]}）`);
  }
  for (const code of Object.keys(electrical.counts.byCode)) {
    assert.ok(byCode.has(code), `台账漏登实算电气 code ${code}（count=${electrical.counts.byCode[code]}）`);
  }
  // 反向：台账不许登记本次没出现的 code；count=0 的 must_fix 哨兵允许保留。
  for (const entry of dispositions) {
    if (entry.count === 0) {
      assert.equal(entry.category, 'must_fix_before_briefing', `零值哨兵 ${entry.code} 必须属 must_fix 桶`);
      continue;
    }
    assert.ok(entry.code in mepPerCode || entry.code in electrical.counts.byCode, `台账登记了本次未出现的 code ${entry.code}`);
  }

  // ② 逐条：count / category / disposition 合法
  for (const entry of dispositions) {
    if (entry.count === 0) {
      assert.equal(entry.category, 'must_fix_before_briefing', `零值哨兵 ${entry.code} 必须属 must_fix 桶`);
      continue;
    }
    assert.ok(allowed.includes(entry.disposition), `台账 ${entry.code} 的 disposition ${entry.disposition} 不合法`);
    const expected = entry.code in mepPerCode ? mepPerCode[entry.code] : electrical.counts.byCode[entry.code];
    assert.equal(entry.count, expected, `台账 ${entry.code} 登记 ${entry.count} ≠ 实算 ${expected}`);
    if (entry.code in mepPerCode) {
      assert.ok(categories.has(entry.category), `台账 ${entry.code} 的 category ${entry.category} 不是实算分桶`);
      const bucketCodes = mepBucketPerCode[entry.category] ?? {};
      assert.ok(entry.code in bucketCodes, `台账 ${entry.code} 声称属桶 ${entry.category}，实算不在该桶`);
    }
  }

  // ③ must_fix 桶一律 reject（不许接受）
  for (const entry of dispositions) {
    if (entry.category === 'must_fix_before_briefing') {
      assert.equal(entry.disposition, 'reject', `交底前必须清的 ${entry.code} 一律 reject，不许 accept`);
    }
  }

  // ④ 汇总与实算闭合
  const summary = manifest.summary as {
    mep_total_warnings: number;
    electrical_total_warnings: number;
    disposition_counts: Record<string, number>;
  };
  assert.equal(summary.mep_total_warnings, mep.counts.warnings, '台账 MEP 总数必须等于 verify:mep 实算');
  assert.equal(summary.electrical_total_warnings, electrical.counts.warnings, '台账电气总数必须等于 verify:electrical 实算');
  const counted: Record<string, number> = {};
  for (const entry of dispositions) counted[entry.disposition] = (counted[entry.disposition] ?? 0) + 1;
  assert.deepEqual(counted, summary.disposition_counts, '台账 disposition 汇总必须与逐条统计一致');
});

// ─── 过期基线必须已经清场 ─────────────────────────────────────────────────

test('文档不许再把 2026-09-07 的快照当现行基线', () => {
  // 旧基线 0 error / 22 warning、15 条已接受项、68 条路线 / 13 个吊顶分区、13 处穿墙点
  assert.equal(/0 error \/ 22 warning/.test(guidance), false, '§6 的旧基线「0 error / 22 warning」必须已替换为实跑口径');
  assert.equal(/68 条路线/.test(guidance), false, '§0 不许再出现旧口径 68 条路线');
  // 2026-11-30 阶段 2 几何重标：现值 38/16 → 25/14（沿革链写在文档 §0 与本文件 §0 测试）。
  // 本行原为「钉现值 38/16」，与 §0 测试（文档数 == 机器实算）重复且几何一动就红；
  // 按业主 2026-11-30「只断言规则/句式、不钉数字」的口径改为钉句式：文档必须给出一条
  // 「当前实算 **N 处**…涉及 **N 条路线 / N 个吊顶分区**」的现值句（数值由 §0 测试对机器实算）。
  assert.match(guidance, /当前实算 \*\*\d+ 处\*\*「路线点位低于所经吊顶完成面」，涉及 \*\*\d+ 条路线 \/ \d+ 个吊顶分区\*\*/);
  // 注意：本行只钉「文档不是 2026-09-07 旧快照」，不等同于「文档与实算一致」——与实算一致由 §0 测试钉住。
  // DEC-2026-10-28-R05：三个旧 curtain_box_* 分区退出涉及集合，分区数合法回到 13（16→13），旧快照守卫改钉路线数
  assert.equal(/68 条路线/.test(guidance), false, '§0 不许再出现旧口径 68 条路线');
  assert.equal(/design-datum\.yaml`（13 处）/.test(guidance), false, '§1 的穿墙点留档条数必须已按 design-datum.yaml 实条数改写');
  assert.equal(/plumbing type 枚举暂不扩展/.test(guidance), false, '§3.1a 的 LEB 枚举口径必须已按 shared/types.ts 现状改写');
  assert.equal(/两卫所有插座 note 已声明防溅盒/.test(guidance), false, '§3.1a 的防溅盒口径必须已按 6/8 实况改写');
  assert.equal(/当前 5 条约束全部 inferred/.test(guidance), false, '§6 的参考梁位状态必须已改为 3 inferred + 2 pending');
  assert.equal(/冷凝水竖管段/.test(guidance), false, '§5 已过期的「冷凝水竖管段」必须已按 DEC-2026-10-05-R11 移除');
});

// ─── MEP error 侧：LINT 一侧的硬门禁必须仍然为空 ─────────────────────────

test('verify:mep / verify:electrical 的 error 侧必须为空，且 error code 与台账一致', () => {
  // DEC-2026-10-17-R20 口径：verify:mep 的 error 侧不再为空（must_fix 硬门禁显形（DEC-2026-10-22-R01 对账时点 138 项）），
  // 但 error 必须全部落在 must_fix 桶——出现 must_fix 之外的 error 仍然禁止（分桶契约不破）。
  // R19 裁决通道的 13 条以 warning_class_unadjudicated 为 code 挂 must_fix 桶，
  // 桶代码明细里保留的是原 warning 类 code，故这两套 code 都算合法。
  const mustFixBucketCodes = new Set((mep.categories.must_fix_before_briefing?.codes ?? []).map((c) => c.code));
  assert.ok(mep.counts.errors > 0, 'must_fix 硬门禁清零前 error 侧不得为空（清零后本断言随 138 一起改）');
  for (const error of mep.errors) {
    assert.equal(error.category, 'must_fix_before_briefing', `error ${error.code} 必须属 must_fix_before_briefing 桶，实际 ${error.category}`);
    assert.ok(
      mustFixBucketCodes.has(error.code) || error.code === 'warning_class_unadjudicated',
      `error code ${error.code} 必须在 must_fix 桶代码明细里（或为 R19 裁决通道 warning_class_unadjudicated）`,
    );
  }
  assert.deepEqual(Object.keys(perCode(electrical.errors)), [], 'verify:electrical 不允许出现 error');
  assert.ok(factsRun.status === 0, `verify:facts 应为 0 fail，实际退出码 ${factsRun.status}`);
});
