// tests/server/pipe-box-blocker-gate.test.ts
//
// Codex review 5935989455（PR #259 第二轮）的 blocking 项：pipe_box 绕过了
// blocker 完整性门禁——
//   ① overlay schema 允许 pending/undeclared 的盒不带 blocker；
//   ② pipe_box 不进 collectElements()，checkBlockers 永远看不到它；
//   ③ pending-carriers 的载体行在盒缺 blocker 时合成一个 fallback blocker，
//      待决视图看起来「已登记属主」，实则掩盖了缺失的真实声明。
//
// 本文件钉死修复后的三道防线：schema 拒收、采集进门禁、载体不合成。
// 反向锚：每道防线都有「抹掉 blocker 必须红」的用例，不是恒真式。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOverlay } from '../../server/overlay-merge.js';
import { collectElements } from '../../shared/element-sources.js';
import { deriveElementStates, type ElementInput } from '../../shared/element-state.js';
import {
  checkBlockers,
  formatBlockerIssue,
  type BlockerSubject,
} from '../../shared/element-blockers.js';
import { collectRows } from '../../scripts/docs/generate-pending-view.js';
import { buildPipeBoxPendingRow, parsePipeBoxPendingItem } from '../../shared/pending-carriers.js';

const REAL_BLOCKER = `
    blocker:
      kind: site_measurement
      owner: [业主]
      trigger: 2026-11-27 量房
      reverses_if: 实测后按结果回改或销号
      rationale: 立管实位未经实测`;

function pipeBoxYaml(extra: string): string {
  return `
version: 1
elements:
  - id: box_test
    type: pipe_box
    room: master_bath
    riser: drain_riser_master_bath
    width: 0.20
    depth: 0.20
    faces: 2
    bottom: 0
    top: 2.50
${extra}`;
}

describe('pipe_box schema：未确认状态无 blocker 即拒收（Codex blocking）', () => {
  // 未确认 = pending / undeclared / inferred / likely / 缺省 status。
  // 只有实测（measured）与已确认（confirmed）的盒可以不带 blocker。
  for (const status of ['pending', 'undeclared', 'inferred', 'likely']) {
    it(`status=${status} 且无 blocker → parse 抛错`, () => {
      assert.throws(() => parseOverlay(pipeBoxYaml(`    status: ${status}\n`)), /blocker/);
    });
  }

  it('缺省 status 且无 blocker → parse 抛错', () => {
    assert.throws(() => parseOverlay(pipeBoxYaml('')), /blocker/);
  });

  it('status=measured 且无 blocker → 通过（已实测，无未决口径）', () => {
    const cfg = parseOverlay(pipeBoxYaml('    status: measured\n'));
    assert.equal(cfg.elements.length, 1);
  });

  it('status=confirmed 且无 blocker → 通过（已裁定，无未决口径）', () => {
    const cfg = parseOverlay(pipeBoxYaml('    status: confirmed\n'));
    assert.equal(cfg.elements.length, 1);
  });

  it('status=pending + 真实 blocker → 通过', () => {
    const cfg = parseOverlay(pipeBoxYaml(`    status: pending\n${REAL_BLOCKER}\n`));
    assert.equal(cfg.elements.length, 1);
  });

  it('status=inferred + 真实 blocker → 通过（生产 3 盒即此形态）', () => {
    const cfg = parseOverlay(pipeBoxYaml(`    status: inferred\n${REAL_BLOCKER}\n`));
    assert.equal(cfg.elements.length, 1);
  });
});

describe('pipe_box 进 collectElements：门禁看得见它', () => {
  const BOX_IDS = [
    'pipe_box:pipe_box_mbath_riser',
    'pipe_box:pipe_box_gbath_riser',
    'pipe_box:pipe_box_kitchen_riser',
  ];

  it('采集到生产 3 盒，带真实 blocker（非合成）', () => {
    const elements = collectElements();
    const byId = new Map(elements.map((item) => [item.id, item]));
    for (const id of BOX_IDS) {
      const box = byId.get(id);
      assert.ok(box, `${id} 必须被采集到`);
      assert.equal(box.kind, 'pipe_box');
      assert.equal(box.configStatus, 'inferred');
      assert.ok(box.blocker, `${id} 必须带对象本体声明的 blocker`);
      // 2026-12-09 主卫/厨房立管按图纸回填后，两盒 blocker 增挂电工（现场复尺立管中心）；
      // 客卫盒仍只有业主。按盒逐一钉实值，不放松为「含业主」之类的规则断言。
      const expectedOwners = id === 'pipe_box:pipe_box_gbath_riser' ? ['业主', '商家', '设计'] : ['业主', '电工'];
      assert.deepEqual(box.blocker!.owner, expectedOwners);
      assert.match(box.blocker!.trigger, id === 'pipe_box:pipe_box_gbath_riser'
        ? /2026-12-14/
        : /现场复尺.*立管中心/);
    }
  });

  it('生产 3 盒派生为 inferred，不进 pending/undeclared 门禁计数（30）', () => {
    const elements = collectElements();
    const result = deriveElementStates({ elements, issues: [] });
    const statusById = new Map(result.states.map((state) => [state.id, state.status]));
    for (const id of BOX_IDS) assert.equal(statusById.get(id), 'inferred');
    const gate = checkBlockers(elements as BlockerSubject[], (subject) => statusById.get(subject.id));
    assert.equal(gate.checked, 26, `受门禁管辖的 pending/undeclared 构件数（2026-12-19 洗烘取消待核 sock_balcony_washer/dryer pending→inferred，28→26；应为 30（2026-12-16 业主确认冰箱插座改机身上方 h2.02m，sock_fridge_living status pending→inferred，31→30，再删退役机器人插座 30→29；2026-12-14 室内点位与开关：sock_kitchen_purifier 按 PUB-08 改 status pending，30→31；sock_weakbox 2026-12-14 改 inferred、退出待决，#72 位置裁定后 blocker 解除，31→30，再删退役机器人插座 30→29；此前 sock_master_projector pending 地插 2026-12-11 退役，32→31）：${gate.checked}`); // 2026-12-09 删 sock_living_drying / sock_balcony_drying、night_corridor 改普通插座（pending_selection 退出）后实算 33→32；旧沿革：2026-12-06 浴霸线控面板 33→32→33
    assert.deepEqual(gate.issues.map((issue) => formatBlockerIssue(issue)), [], '门禁仍全绿');
  });

  it('反向锚：门禁不是恒真式——合成一个无 blocker 的 pending 盒必须报红', () => {
    const synthetic: ElementInput[] = [
      {
        id: 'pipe_box:box_no_blocker',
        kind: 'pipe_box',
        label: '包管盒 box_no_blocker',
        room: 'master_bath',
        configStatus: 'pending',
      },
      {
        id: 'pipe_box:box_with_blocker',
        kind: 'pipe_box',
        label: '包管盒 box_with_blocker',
        room: 'master_bath',
        configStatus: 'pending',
        blocker: {
          kind: 'site_measurement',
          owner: ['业主'],
          trigger: '2026-11-27 量房',
          reverses_if: '实测后按结果回改或销号',
          rationale: '立管实位未经实测',
        },
      },
    ];
    const result = deriveElementStates({ elements: synthetic, issues: [] });
    const statusById = new Map(result.states.map((state) => [state.id, state.status]));
    const gate = checkBlockers(synthetic as BlockerSubject[], (subject) => statusById.get(subject.id));
    assert.equal(gate.checked, 2);
    assert.ok(
      gate.issues.some((issue) => issue.id === 'pipe_box:box_no_blocker' && issue.code === 'blocker_missing'),
      '无 blocker 的 pending 盒必须报 blocker_missing',
    );
    assert.ok(
      !gate.issues.some((issue) => issue.id === 'pipe_box:box_with_blocker'),
      '带真实 blocker 的盒不得报红',
    );
  });
});

describe('pipe_box 载体行：缺 blocker 即抛错，不许合成 fallback（Codex blocking）', () => {
  const BOX = {
    id: 'pipe_box_mbath_riser',
    room: 'master_bath',
    riser: 'drain_riser_master_bath',
    pipes: 1,
    width: 0.2,
    depth: 0.2,
    faces: 2,
    bottom: 0,
    top: 2.5,
    status: 'inferred',
    note: '立管实位未经实测',
  };

  it('无 blocker → 抛错（此前会合成 owner 量房的 fallback 行）', () => {
    assert.throws(() => buildPipeBoxPendingRow(BOX), /未声明 blocker/);
  });

  it('有 blocker → 原样采用，不合成、不改写', () => {
    const blocker = {
      kind: 'site_measurement',
      owner: ['业主'],
      trigger: '2026-11-27 量房',
      reverses_if: '实测后按结果回改或销号',
      rationale: '立管实位未经实测',
    } as const;
    const row = buildPipeBoxPendingRow({ ...BOX, blocker: { ...blocker, owner: ['业主'] } });
    assert.equal(row.id, 'pipe_box:pipe_box_mbath_riser');
    assert.deepEqual(row.blocker.owner, ['业主']);
    assert.match(row.blocker.trigger, /2026-11-27 量房/);
    assert.ok(row.measure.includes('drain_riser_master_bath'));
  });

  it('缺省 status 的盒 → 载体行 status=undeclared（Codex review 5937110969 minor；与 element-state 缺省派生一致）', () => {
    const blocker = {
      kind: 'site_measurement',
      owner: ['业主'],
      trigger: '2026-11-27 量房',
      reverses_if: '实测后按结果回改或销号',
      rationale: '立管实位未经实测',
    } as const;
    const { status, ...noStatus } = BOX;
    assert.equal(status, 'inferred', '本用例的前提：BOX 声明了 inferred，要测的是去掉它');
    const row = buildPipeBoxPendingRow({ ...noStatus, blocker: { ...blocker, owner: ['业主'] } });
    assert.equal(row.status, 'undeclared');
    assert.match(row.currentValue, /status=undeclared/);
  });

  it('缺省 status 且无 blocker → 抛错文案也写 undeclared，不写 inferred', () => {
    const { status, ...noStatus } = BOX;
    assert.equal(status, 'inferred', '本用例的前提：BOX 声明了 inferred，要测的是去掉它');
    assert.throws(() => buildPipeBoxPendingRow(noStatus), /status=undeclared/);
  });
});

describe('待决视图：pipe_box 不重复、不合成（载体行胜出）', () => {
  it('pipe_box 恰好 3 行、id 唯一、每行都有载体的 measure 文本', () => {
    const rows = collectRows();
    const boxes = rows.filter((row) => row.id.startsWith('pipe_box:'));
    assert.equal(boxes.length, 3, `pipe_box 行数：${boxes.map((row) => row.id).join(', ')}`);
    assert.equal(new Set(boxes.map((row) => row.id)).size, 3, 'pipe_box 行 id 不得重复');
    for (const row of boxes) {
      assert.ok(row.measure, `${row.id} 必须带载体的 measure（量什么 + 当前推断），不是采集侧的空行`);
      // 2026-12-09 主卫/厨房立管按图纸回填后两盒 owner 增挂电工，客卫仍业主；均为对象声明，非合成量房。
      const declaredOwners = row.id === 'pipe_box:pipe_box_gbath_riser' ? ['业主', '商家', '设计'] : ['业主', '电工'];
      assert.deepEqual(row.blocker.owner, declaredOwners, `${row.id} 的 blocker 必须是对象声明的属主，不是合成的量房`);
    }
  });

  it('全视图 id 唯一：采集侧与载体侧不得对同一构件各出一行', () => {
    const rows = collectRows();
    const ids = rows.map((row) => row.id);
    assert.equal(new Set(ids).size, ids.length, '待决视图不得有重复 id');
    const total = rows.length;
    // 2026-12-05 飘窗补光新增 16 个带 blocker 点位，109→125；
    // 同日铝扣板饰面定标（哑光白，三区统一）给 ceiling_kitchen / ceiling_master_bath / ceiling_guest_bath 各加 1 条 blocker；
    // 厨房照明并线后 125→120；2026-12-06 邻户图退役后 120→118；2026-12-06 烟道建模并入（烟道井/包管/烟机/装饰罩进厨房家具载体、
    // 烟机顶出风口 duct_kitchen_hood_outlet 带 blocker）118→123；三区 blocker 并入后 123→126
    // 2026-12-06 浴霸线控面板追改：删无线面板、增两个带 blocker 的机器自带线控面板，127→128。
    // 2026-12-07 全屋筒灯评审：删主卧四筒灯/主卫一筒灯 blocker，新增两灯带与两灯盒 blocker，128→127。
    // 2026-12-07 独立复核修复：八个新灯具补对象级 blocker，127→135；同日验收：四盏挪位的客厅筒灯补对象级 blocker，135→139。
    // B1：热水器拆改孔 5 条 + flue/gas 接口 2 条（140→147）；远端：立管回填/六台内机 pending/水槽 blocker 等（140→145）。
    // 两者叠加，合并后按 docs:generate-pending-view 实算 152。
    // 2026-12-10 床边对称性核查：客房北床头补灯控 switch_guest_bed_n（带 blocker），151→152。
    // 2026-12-11 全屋排查（客房窗帘装不上）：书房/客房两处薄窗帘盒补对象级 blocker，152→154
    // 2026-12-12 梳妆台组：mb.dressing_table / mb.dressing_stool 各补一条「帘线南移前提」对象级
    // blocker（业主裁定），153→155；同日验收：三斗柜 mb.dressing_cabinet 柜南缘 8.98 同样越过现帘线
    // 8.84，补同一条前提的对象级 blocker，155→156。
    // 2026-12-16 厨房 A 方案：删 3 个带 blocker 对象（kitchen.hood_chimney_cover / kitchen.cabinet_wall_north / kitchen.cabinet_wall_south，−3），
    // 新增/补 blocker 5 个（新增 kitchen.cabinet_hood_band / kitchen.cabinet_run_north_oven，且 kitchen.cabinet_run_north_east /
    // kitchen.cabinet_run_oven / kitchen.ro_purifier 补对象级 blocker，+5），155→157。
    assert.equal(total, 157, `待决条目总数：${total}（2027-01-02导台C落模净+2，155→157；2026-12-26 入户花园给水端点 water_garden_cold 新增（复用原有穿墙孔候选、site_measurement blocker）+1，154→155；2026-12-24 烟道包管西脸洞洞板 kitchen.flue_pegboard 带 pending_vendor_drawing blocker +1，156→157；2026-12-23 业主改选乙版、上方浅柜 kitchen.sw_upper_cabinet 带 pending_vendor_drawing blocker +1，155→156；2026-12-23 厨房西南角带台面下柜 kitchen.sw_base_cabinet 带 pending_selection blocker +1，154→155；2026-12-22 合并 master：master 侧待决 151→150（其断言消息未同步登记该 −1），本分支 7+1 主灯方案 blocker +4（走廊/玄关 D20 与石膏板吊顶筒灯冲突及主灯未核实项），150→154；此前 2026-12-18 业主裁定删主卫马桶/淋浴筒灯 light_mbath_bay_north / light_mbath_bay_corner：两灯各带 site_measurement blocker，随点位删除待决 −2，153→151；同轮新增两卫备用漫射灯点 light_mbath_spare_dome / light_gbath_spare_dome 无 blocker、不进待决视图，计数不变；2026-12-17 镜柜面光新增带 blocker 点位净 +1，152→153；2026-12-16 零承重墙开孔拆改孔 2→0，154→152；上一态：2026-12-16 厨房 A 方案：删 3 个带 blocker 对象、新增/补 5 个带 blocker 对象，155→157；2026-12-15 业主裁定儿童房加 25cm 窗帘盒：新增 curtain_box_child_north 带 site_measurement blocker，待决 +1，154→155；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯 light_living_east_down_4：该灯 site_measurement blocker 随点位删除，154=155−1；2026-12-15 热水器迁生活阳台西墙：实体拆改孔 5→2，待决条目 −3，158→155；2026-12-14 合并客厅半去客厅化/玄关改造：light_living_east_down_4 与 sensor_entry_foyer 各 +1 blocker，156→158；sock_master_projector 退役 −1 得 153；2026-12-12 梳妆台组三条 blocker +3，153→156；2026-12-13 合并 landing 后儿童房/阳台等新对象 blocker +1，156→157）`);
    for (const id of ['ceiling:ceiling_kitchen', 'ceiling:ceiling_master_bath', 'ceiling:ceiling_guest_bath']) {
      assert.ok(ids.includes(id), `铝扣板饰面未决项必须显形在待决视图：${id}`);
    }
  });
});

describe('pipe_box 省略 pipes 即单管，不炸待决视图（Codex review 5936494593 major）', () => {
  // PipeBoxSchema 把 pipes 声明为 .default(1)，省略是 schema 合法写法；
  // 但载体直读曾用 requireNumber，省略即抛错，整份待决清单都生成不了。
  // 反向锚：非法管数仍必须红，不是恒真式。
  const BLOCKER = {
    kind: 'site_measurement',
    owner: ['业主'],
    trigger: '2026-11-27 量房',
    reverses_if: '实测后按结果回改或销号',
    rationale: '立管实位未经实测',
  } as const;
  const RECORD = {
    id: 'pipe_box_mbath_riser',
    type: 'pipe_box',
    room: 'master_bath',
    riser: 'drain_riser_master_bath',
    width: 0.2,
    depth: 0.2,
    faces: 2,
    bottom: 0,
    top: 2.5,
    status: 'inferred',
    note: '立管实位未经实测',
    blocker: { ...BLOCKER, owner: ['业主'] },
  } as Record<string, unknown>;

  it('省略 pipes → 解析为 1，载体行渲染为单管，不抛错', () => {
    const { pipes, ...rest } = RECORD;
    assert.equal(pipes, undefined, '本用例的前提：记录确实省略了 pipes');
    const source = parsePipeBoxPendingItem(rest, 'config/model/envelope/openings.yaml');
    assert.equal(source.pipes, 1);
    const row = buildPipeBoxPendingRow(source);
    assert.equal(row.id, 'pipe_box:pipe_box_mbath_riser');
    assert.match(row.currentValue, /^单管 0\.20×0\.20m/);
  });

  it('pipes: 2 → 解析为 2，渲染为双管', () => {
    const source = parsePipeBoxPendingItem({ ...RECORD, pipes: 2 }, 'config/model/envelope/openings.yaml');
    assert.equal(source.pipes, 2);
    const row = buildPipeBoxPendingRow(source);
    assert.match(row.currentValue, /^双管 0\.20×0\.20m/);
  });

  it('反向锚：pipes 为字符串仍抛错（不许悄悄当成数字）', () => {
    assert.throws(
      () => parsePipeBoxPendingItem({ ...RECORD, pipes: '1' }, 'config/model/envelope/openings.yaml'),
      /pipes 缺有限数字段/,
    );
  });

  it('反向锚：pipes 为 3 仍抛错（schema 只接受 1/2）', () => {
    assert.throws(
      () => parsePipeBoxPendingItem({ ...RECORD, pipes: 3 }, 'config/model/envelope/openings.yaml'),
      /只能是 1（单管）或 2（双管）/,
    );
  });
});

describe('pipe_box niche 不产生第二条状态/待决载体', () => {
  it('niche 只是包管子声明：overlay 仍 1 个元素，载体行仍只有包管 id', () => {
    const cfg = parseOverlay(pipeBoxYaml(`    status: inferred
    wall: w_gbath_east
    wall_side: west
    along_start: 0.1275
    niche:
      wall: w_gbath_east
      wall_side: west
      along:
        north: {host: box_test, edge: south, offset: 0}
        south: {host: shower_gbath, edge: cold_hot_midpoint, offset: -0.075}
      bottom: 1.40
      height: 0.35
      layers: 1
${REAL_BLOCKER}
`));
    assert.equal(cfg.elements.length, 1);
    assert.equal(cfg.elements[0].type, 'pipe_box');
    const source = parsePipeBoxPendingItem(cfg.elements[0] as Record<string, unknown>, 'fixture');
    const row = buildPipeBoxPendingRow(source);
    assert.equal(row.id, 'pipe_box:box_test');
    assert.equal(row.id.includes(':niche'), false);
  });
});
