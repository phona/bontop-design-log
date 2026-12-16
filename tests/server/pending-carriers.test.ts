// 待决视图载体覆盖的回归测试（2026-11-10 修 Codex major）。
//
// 守两件事：
// ① `config/layout/model-geometry.yaml` 的 `beams`（旧手账 #1 的迁入载体）逐条进量房清单，
//    每行带梁位/梁宽/梁底、推断值、not_for_construction 与量房 owner；
// ② 覆盖自检从「已采集 rows 的内部并集」升级为「源侧逐条对账」：把梁体整类从 rows 拿掉，
//    自检必须报缺 7 条——这正是原实现发现不了的形态（它没有源侧条目可对账）。

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { collectRows } from '../../scripts/docs/generate-pending-view.js';
import {
  PENDING_CARRIERS,
  buildAlterationPenetrationPendingRow,
  checkCarrierCoverage,
  findUnregisteredPendingSections,
} from '../../shared/pending-carriers.js';

describe('待决视图载体覆盖', () => {
  it('beams 逐条进入量房清单，字段完整且标明推断', () => {
    const rows = collectRows();
    const beams = rows.filter((row) => row.id.startsWith('layout:beam:'));
    const carrier = PENDING_CARRIERS.find((item) => item.id === 'layout:beams');
    assert.ok(carrier, '载体表必须登记 layout:beams');
    assert.equal(beams.length, 9); // 4 条结构梁推断 + 5 条指针式登记（2026-12-06 邻户图退役：3 条邻户指针梁换成自家图 5 条）
    assert.equal(beams.length, carrier.pendingIds().length);
    for (const row of beams) {
      assert.equal(row.kind, 'beam');
      assert.equal(row.status, 'inferred');
      assert.deepEqual(row.blocker.owner, ['量房']);
      assert.match(row.blocker.trigger, /交房量房/);
      assert.match(row.blocker.trigger, /梁位/);
      assert.match(row.blocker.trigger, /梁宽/);
      assert.match(row.blocker.trigger, /梁底/);
      assert.ok(row.measure, `${row.id} 缺「量什么/当前值」`);
      assert.match(row.measure, /梁位/);
      assert.match(row.measure, /梁宽/);
      assert.match(row.measure, /梁底/);
      assert.match(row.measure, /推断/);
      assert.match(row.measure, /not_for_construction=true/);
    }
  });

  it('包管盒逐条进入量房清单，字段完整且标明推断', () => {
    const rows = collectRows();
    const boxes = rows.filter((row) => row.id.startsWith('pipe_box:'));
    const carrier = PENDING_CARRIERS.find((item) => item.id === 'envelope:pipe_box');
    assert.ok(carrier, '载体表必须登记 envelope:pipe_box');
    assert.equal(boxes.length, 3);
    assert.equal(boxes.length, carrier.pendingIds().filter((id) => id.startsWith('pipe_box:')).length);
    assert.deepEqual(
      boxes.map((row) => row.id).sort(),
      ['pipe_box:pipe_box_gbath_riser', 'pipe_box:pipe_box_kitchen_riser', 'pipe_box:pipe_box_mbath_riser'],
    );
    for (const row of boxes) {
      assert.equal(row.kind, 'pipe_box');
      assert.equal(row.status, 'inferred');
      assert.equal(row.blocker.kind, 'site_measurement');
      // 2026-12-09 主卫/厨房立管按图纸回填后两盒 blocker 增挂电工；客卫盒仍只有业主。
      const expectedOwners = row.id === 'pipe_box:pipe_box_gbath_riser' ? ['业主', '商家', '设计'] : ['业主', '电工'];
      assert.deepEqual(row.blocker.owner, expectedOwners);
      assert.match(row.blocker.trigger, row.id === 'pipe_box:pipe_box_gbath_riser'
        ? /2026-12-14/
        : /现场复尺.*立管中心/);
      assert.ok(row.measure, `${row.id} 缺「量什么/当前值」`);
      assert.match(row.measure, /立管/);
      assert.match(row.measure, /当前推断/);
    }
  });

  it('hvac reference_constraints 逐条进入量房清单（梁底读数的权威副本）', () => {
    const rows = collectRows();
    const refs = rows.filter((row) => row.id.startsWith('hvac:ref:'));
    assert.equal(refs.length, 5); // 2026-12-03 删 ref_south_window_band_ld100（11→10）；2026-12-04 删 ref_kitchen_dashed_beam_candidate（10→9）；2026-12-06 邻户图退役，9 条邻户图约束换成自家图 5 条
    for (const row of refs) {
      assert.deepEqual(row.blocker.owner, ['量房']);
      assert.match(row.blocker.trigger, /交房量房/);
      assert.match(row.measure ?? '', /梁底/);
      assert.match(row.measure ?? '', /not_for_construction=true/);
    }
  });

  it('主卫通顶柜已删除，不再进入量房清单（2026-12-02：通顶柜删除，量房清单同步清零）', () => {
    // 2026-11-28 B4 旧口径（通顶柜随干湿分离放弃移入主卫、逐条进入量房清单）已随
    // 2026-12-02 通顶柜删除作废；主卫现无待量房家具，删除不得在清单里留孤儿行。
    const rows = collectRows();
    const items = rows.filter((row) => row.id === 'furniture:mb.full_height_cabinet');
    const carrier = PENDING_CARRIERS.find((item) => item.id === 'furniture:master_bath');
    assert.ok(carrier, '载体表必须登记 furniture:master_bath');
    assert.equal(items.length, 0, '已删通顶柜不得残留在量房清单');
    assert.equal(carrier.pendingIds().length, 0, '主卫已无待量房家具');
    assert.equal(items.length, carrier.pendingIds().length);
  });

  it('开发商预留空调孔逐条进入量房清单（2026-11-28 B4：7 处照片证据，H3 恢复）', () => {
    const rows = collectRows();
    const holes = rows.filter((row) => row.id.startsWith('hvac:hole:'));
    const carrier = PENDING_CARRIERS.find((item) => item.id === 'hvac:developer-reserved-holes');
    assert.ok(carrier, '载体表必须登记 hvac:developer-reserved-holes');
    assert.equal(holes.length, 7);
    assert.equal(holes.length, carrier.pendingIds().length);
    assert.deepEqual(
      holes.map((row) => row.id).sort(),
      [
        'hvac:hole:hole_bedroom_se_door_beam',
        'hvac:hole:hole_corridor_beam_far',
        'hvac:hole:hole_corridor_beam_near',
        'hvac:hole:hole_kitchen_balcony_door_wall',
        'hvac:hole:hole_kitchen_north_beam',
        'hvac:hole:hole_room_two_beams_a',
        'hvac:hole:hole_room_two_beams_b',
      ],
    );
    for (const row of holes) {
      assert.equal(row.kind, 'hvac_developer_hole');
      assert.equal(row.blocker.kind, 'site_measurement');
      assert.deepEqual(row.blocker.owner, ['经销商', '厂家']);
      assert.match(row.blocker.trigger, /现场定位/);
      assert.match(row.measure ?? '', /对应管路与精确位置/);
      assert.match(row.measure ?? '', /not_for_construction=true/); // collectRows 把 currentValue 折进 measure（「现场要量的字段 + 当前推断值」）
    }
    // H3（hole_kitchen_balcony_door_wall）2026-11-28 业主裁定由 void 恢复为 inferred，必须在清单里
    const h3 = holes.find((row) => row.id === 'hvac:hole:hole_kitchen_balcony_door_wall')!;
    assert.equal(h3.status, 'inferred');
  });

  it('给排水 construction_status: pending 的点位不再整类漏出清单', () => {
    const rows = collectRows();
    const ids = new Set(rows.map((row) => row.id));
    for (const id of ['plumbing:drain_riser_master_bath', 'plumbing:toilet_mbath', 'plumbing:water_entry']) {
      assert.ok(ids.has(id), `${id} 应进入量房清单`);
    }
  });

  it('热水器 2 个实体拆改孔逐条进入待决清单，blocker 与孔径/标高来自对象声明', () => {
    const rows = collectRows();
    const holes = rows.filter((row) => row.id.startsWith('mep:penetration:'));
    assert.deepEqual(
      holes.map((row) => row.id).sort(),
      [
        'mep:penetration:pen_kitchen_water_heater_hot',
        'mep:penetration:pen_kitchen_water_heater_recirc',
      ],
    );
    const carrier = PENDING_CARRIERS.find((item) => item.id === 'mep:alteration-penetrations');
    assert.ok(carrier, '载体表必须登记 mep:alteration-penetrations');
    assert.equal(holes.length, carrier.pendingIds().length);
    for (const row of holes) {
      assert.equal(row.kind, 'alteration_penetration');
      assert.equal(row.status, 'pending');
      assert.ok(row.blocker.owner.length > 0);
      assert.match(row.measure ?? '', /w_balc_south/);
      assert.match(row.measure ?? '', /开孔|套管|管径|排烟/);
    }
    // 2026-12-16 孔洞改道：热水/回水改经阳台上方既有孔洞，两条登记均为推断 φ100、孔心高
    // 2.60m（对象声明 hole_diameter 0.100 / height 2.6），原墙脚 φ40@0.18 / φ32@0.35 作废。
    const hot = holes.find((row) => row.id.endsWith('_hot'))!;
    assert.match(hot.measure ?? '', /φ100mm/);
    assert.match(hot.measure ?? '', /2\.60m/);
    const recirc = holes.find((row) => row.id.endsWith('_recirc'))!;
    assert.match(recirc.measure ?? '', /φ100mm/);
    assert.match(recirc.measure ?? '', /2\.60m/);
  });

  it('拆改孔缺 blocker 时拒绝生成合成属主的假行', () => {
    assert.throws(() => buildAlterationPenetrationPendingRow({
      id: 'probe_hole',
      route_id: 'probe_route',
      wall: 'w_probe',
      height: 1.0,
      hole_diameter: 0.04,
      service: 'water_hot',
      label: '探针孔',
      status: 'pending',
      serves_routes: ['probe_route'],
      seal: '封堵',
      repair: '修补',
    }), /未声明 blocker/);
  });

  it('客卫小台阶与门合并为一行，高度/斜面待决只由门顶层 blocker 承载', () => {
    const rows = collectRows();
    const doorRows = rows.filter((row) => row.id === 'multi_panel_sliding_door_gbath');
    assert.equal(doorRows.length, 1);
    const door = doorRows[0];
    assert.equal(door.kind, 'opening');
    assert.equal(door.room, 'guest_bath');
    assert.ok(door.blocker.owner.includes('业主'));
    assert.match(door.blocker.trigger, /台阶高度不再定别的，现场对齐即可/);
    assert.doesNotMatch(door.blocker.trigger, /2\/3\/5 公分/); // 台阶高度已裁定，不再挂「看图后定」
    assert.match(door.blocker.reverses_if, /现场改定台阶高度或斜面宽度/);
    assert.match(door.blocker.reverses_if, /shared\/masonry-takeoff\.ts/);
    assert.match(door.blocker.rationale, /找坡坡度未定/);
    assert.match(door.blocker.rationale, /台阶高度0\.03为业主2026-12-08裁定/);
    assert.match(door.blocker.rationale, /离湿区地面实际比声明值低0\.03/);
    assert.match(door.blocker.rationale, /台阶砖、砂浆\/结合层、找坡与收口工程量尚未算入/);
    assert.equal(rows.some((row) => row.id === 'wet_floor_step:multi_panel_sliding_door_gbath'), false);
  });

  it('反向锚：梁体整类缺席必须被自检报出来（原实现发现不了）', () => {
    const rows = collectRows();
    const withoutBeams = new Set(rows.filter((row) => !row.id.startsWith('layout:beam:')).map((row) => row.id));
    const issues = checkCarrierCoverage(withoutBeams);
    const beamIssue = issues.find((issue) => issue.carrier === 'layout:beams');
    assert.ok(beamIssue, '梁体整类被拿掉时自检必须报错');
    assert.equal(beamIssue.missing.length, 9);
    assert.ok(beamIssue.missing.every((id) => id.startsWith('layout:beam:')));
  });

  it('正向：全部现役载体的 pending 条目都在清单里', () => {
    const rows = collectRows();
    assert.deepEqual(checkCarrierCoverage(new Set(rows.map((row) => row.id))), []);
  });

  it('config 里没有未登记的 pending 载体段', () => {
    assert.deepEqual(findUnregisteredPendingSections(), []);
  });

  it('反向锚：新增一段 pending 语义但没登记时，反向扫描必须报出来', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pending-carriers-'));
    try {
      mkdirSync(path.join(dir, 'model'));
      writeFileSync(
        path.join(dir, 'model', 'probe.yaml'),
        ['items:', '  - id: probe_beam', '    status: pending', '    not_for_construction: true', ''].join('\n'),
      );
      const found = findUnregisteredPendingSections(dir);
      const issue = found.find((entry) => entry.section === 'items');
      assert.ok(issue, '未登记的 pending 段必须被报出来');
      assert.deepEqual(issue.ids, ['probe_beam']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
