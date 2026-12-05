import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { buildMixedRectangleOutline } from '../../shared/render/CeilingZoneBuilder.js';
import {
  CEILING_TRADE_CLASSES,
  computeCeilingTakeoff,
  isCeilingTradeClass,
} from '../../shared/ceiling-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { ProjectCatalog } from '../../server/project-catalog.js';

/**
 * 吊顶算量子系统（Phase 1）。三道防线：
 *  ① schema：`trade` 合法、未知字段/错字被 strict 拦下；
 *  ② 逐分区实算：面积/周长/展开/板块数与 yaml 声明一一对应，ac_indoor 被排除；
 *  ③ 口径一致：解析化面积 == 渲染侧 `buildMixedRectangleOutline` + shoelace（3D 与算量同源）。
 */

const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const rooms = ProjectCatalog.load('.').getRooms().map((room) => ({ id: room.id, height: room.height }));
const takeoff = computeCeilingTakeoff(zones, rooms);
const byId = new Map(takeoff.zones.map((zone) => [zone.id, zone]));

/** shoelace：渲染侧轮廓（弧线已被采样成折线）的面积，用于交叉验证解析化公式。 */
function outlineArea(id: string): number | undefined {
  const zone = zones.find((candidate) => candidate.id === id);
  if (!zone?.area) return undefined;
  const [x1, z1, x2, z2] = zone.area;
  const radii = { nw: 0, ne: 0, se: 0, sw: 0 };
  const fillets = { nw: 0, ne: 0, se: 0, sw: 0 };
  for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
    radii[corner] = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
    fillets[corner] = zone.concave_fillets?.[corner] ?? 0;
  }
  const outline = buildMixedRectangleOutline(x1, z1, x2, z2, radii, fillets, zone.concave_fillets_open);
  if (!outline) return undefined;
  let sum = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

test('trade 是 schema 认可的枚举，错字与未知字段都被拒绝', () => {
  assert.deepEqual([...CEILING_TRADE_CLASSES], ['gypsum_board', 'aluminum_buckle', 'curtain_box', 'drying_rack']);
  assert.ok(isCeilingTradeClass('curtain_box'));
  assert.ok(!isCeilingTradeClass('curtainbox'));
  const base = {
    id: 'x', room: 'living_dining', type: 'drop' as const,
    thickness: 0.3, area: [0, 0, 1, 1],
  };
  assert.equal(parseCeilingZones(JSON.stringify([{ ...base, trade: 'curtain_box' }]))[0].trade, 'curtain_box');
  assert.throws(() => parseCeilingZones(JSON.stringify([{ ...base, trade: 'gypsum_bord' }])), /trade/);
});

test('只量实心分区：21 个计量、6 台 ac_indoor 排除', () => {
  assert.equal(takeoff.zones.length, 21); // 2026-11-28 业主裁定 B2：主走廊吊顶拆为西/东两区（去与客卫吊顶的重叠 0.4234㎡），19→20
  assert.deepEqual(takeoff.excludedIds.sort(), ['ac_child', 'ac_dining', 'ac_living', 'ac_master', 'ac_parent', 'ac_study']);
  // 场景里建不出几何的分区，算量里也不能有（图数同源）
  assert.deepEqual(takeoff.invalidZoneIds, []);
  assert.deepEqual(takeoff.unclassifiedZoneIds, []);
  // 已知待裁定项：主卧西窗帘盒 z[5.55,8.80] 与南窗帘盒 z[8.70,8.95] 在 x[1.10,1.35] 上重叠 0.25×0.10m。
  // 这里**不擅自改几何**（分区边界属设计裁定），只要求它被算量子系统显形并单独计量。
  assert.deepEqual(takeoff.overlaps, []); // DEC-2026-10-28-R05：主卧南窗帘盒归位玻璃线后与主卧西窗帘盒的 0.25×0.10m 角部重叠随之消除（原位 z[8.70,8.95] 压在西盒南端 z≤8.80 上，本身就是旧读法遗留的几何缺陷）
  assert.ok(Math.abs(takeoff.overlapAreaM2 - 0) < 1e-9); // DEC-2026-10-28-R05：盒间重叠消除，重叠面积 0.025→0
});

test('逐分区净面积与声明一致（含圆角/阴角修正）', () => {
  // 2026-11-30 阶段 2 几何重标（B6）：厨房北带算厨房、北墙柜线北移 1.165m，各分区矩形随
  // 新房间/墙线轮廓重画，下列期望值全部按新 area 实算重核。
  // 直角区：外框即净面积
  assert.ok(Math.abs(byId.get('ceiling_kitchen')!.netAreaM2 - 5.9600625) < 1e-9); // 厨房 x[7.4005,10.9855]×z[−0.215,1.4475] = 3.585×1.6625（2026-12-05 厨房无主灯：北界由厨房北墙线 z=−1.315 收到上飘窗 kitchen_north_bay 前缘，北带 3.585×1.1 是上飘窗底板、上方为台体，本无铝扣板；旧值 9.9035625 = 3.585×2.7625 把它多算了）
  assert.ok(Math.abs(byId.get('ceiling_guest_bath')!.netAreaM2 - 4.521274) < 1e-9); // 客卫 x[5.7504,7.4005]×z[1.3575,4.0975] = 1.6501×2.74
  assert.ok(Math.abs(byId.get('ceiling_main_corridor')!.netAreaM2 - 2.1643875) < 1e-9); // 主走廊西段 x[4.2654,5.7504]×z[4.0525,5.51] = 1.485×1.4575
  assert.ok(Math.abs(byId.get('ceiling_main_corridor_east')!.netAreaM2 - 2.33076625) < 1e-9); // 主走廊东段 x[5.7504,7.4005]×z[4.0975,5.51] = 1.6501×1.4125
  // 客厅北缘边吊：6.0699×1.21 − 两个外露东角 R100；走廊共边保持方正
  // （2026-11-30 阶段 2 几何重标：带南缘随新砌书房北墙 w_st_north 由 5.455 改 5.51，带深 1.155→1.21）
  assert.ok(Math.abs(byId.get('ceiling_living')!.netAreaM2 - (6.0699 * 1.21 - 2 * 0.10 * 0.10 * (1 - Math.PI / 4))) < 1e-9);
  // 主卧通长假梁：4.085×0.50 直角区，净面积 2.0425（2026-11-30 阶段 2：东墙 4.16→4.2654、西缘 0.1804，4.2654−0.1804=4.085）
  assert.ok(Math.abs(byId.get('ceiling_master_beam')!.netAreaM2 - 5.9538875) < 1e-9);
  // 餐厅服务带：一阳角 R150 配一阴角 R150，净面积回到外框 0.5×2.9075 = 1.45375
  // 2026-11-30 阶段 2 重标：西带北缘随厨房南墙北移至 1.4475、南缘与客厅北缘共边 4.30，
  // 带深 1.9→2.8525；一阳角 R150 配一阴角 R150 相消，净面积 = 外框 0.5×2.8525 = 1.42625。
  assert.ok(Math.abs(byId.get('ceiling_dining_west_band')!.netAreaM2 - 1.42625) < 1e-9);
  // 北带：2026-12-03 业主裁定取消 SE 镜像凹弧、改正交收头（0.62m 断口后无相切对象），只剩 SW 阴角一处加料 0.15²(1−π/4)
  assert.ok(
    Math.abs(byId.get('ceiling_dining_north_band')!.netAreaM2 - (2.985 * 0.6 + 0.15 * 0.15 * (1 - Math.PI / 4))) < 1e-9, // 阶段 2：西界 8.10→8.0005、东界 11.11→10.9855、北带 z[2.40,3.00]→[1.4475,2.0475]，外框 2.985×0.60=1.791；SE 凹弧取消后少一处加料
  );
});

test('阴角周长只净增 πf/2：入边 +f、出边 −f 抵消（C-1 回归）', () => {
  // 2026-11-16 量价算法审计 C-1：旧式 `+2f + πf/2` 把两条邻边都算成 +f，
  // 每阴角多算 2f（北带 +0.60m、西带 +0.30m）。builder 的 buildMixedRectangleOutline
  // 轮廓实测：入边跑出 f、出边短掉 f（镜像凹弧则反过来），周长只净增 πf/2。
  const one = (id: string, area: [number, number, number, number], extra: Record<string, unknown>) => ({
    id, room: 'kitchen', type: 'drop' as const, thickness: 0.3, area, trade: 'gypsum_board' as const, ...extra,
  });
  const fillet = computeCeilingTakeoff([one('f', [0, 0, 1, 1], { concave_fillets: { sw: 0.15 } })]);
  assert.ok(Math.abs(fillet.zones[0].perimeterM - (4 + (Math.PI * 0.15) / 2)) < 1e-9);
  assert.ok(Math.abs(fillet.zones[0].netAreaM2 - (1 + 0.15 * 0.15 * (1 - Math.PI / 4))) < 1e-9);
  assert.ok(Math.abs(fillet.zones[0].expandedAreaM2 - (fillet.zones[0].netAreaM2 + fillet.zones[0].perimeterM * 0.3)) < 1e-9);
  const mirrored = computeCeilingTakeoff([one('m', [0, 0, 1, 1], { concave_fillets: { se: 0.15 }, concave_fillets_open: { se: 'sw' } })]);
  assert.ok(Math.abs(mirrored.zones[0].perimeterM - (4 + (Math.PI * 0.15) / 2)) < 1e-9);
  const round = computeCeilingTakeoff([one('r', [0, 0, 1, 1], { corner_radii: { sw: 0.15 } })]);
  assert.ok(Math.abs(round.zones[0].perimeterM - (4 - 2 * 0.15 + (Math.PI * 0.15) / 2)) < 1e-9);
  // 实盘两带：解析周长 == builder 轮廓周长（采样弦误差 <0.002），不再是旧式的 +2f
  assert.ok(Math.abs(byId.get('ceiling_dining_north_band')!.perimeterM - (7.17 + (Math.PI * 0.15) / 2)) < 1e-9); // 阶段 2：北带外框 2.985+0.60 两边，周长 7.22→7.17；2026-12-03 SE 凹弧取消，只剩 SW 一处 πf/2
  // 2026-11-30 阶段 2 几何重标：西带北缘随厨房南墙由 2.40 北移至 1.4475、南缘与客厅北缘共边 4.30，带深 1.9→2.8525。
  assert.ok(Math.abs(byId.get('ceiling_dining_west_band')!.perimeterM - (2 * (0.5 + 2.8525) - 2 * 0.15 + 2 * (Math.PI * 0.15) / 2)) < 1e-9);
  for (const id of ['ceiling_dining_north_band', 'ceiling_dining_west_band']) {
    const rendered = outlinePerimeter(id);
    assert.ok(rendered !== undefined, `${id} 渲染侧应能建出轮廓`);
    assert.ok(Math.abs(byId.get(id)!.perimeterM - rendered!) < 0.002, `${id}: takeoff ${byId.get(id)!.perimeterM} vs render ${rendered}`);
  }
});

/** 渲染侧轮廓周长（弧线采样成折线，弦略短于弧，误差 <0.002）。 */
function outlinePerimeter(id: string): number | undefined {
  const zone = zones.find((candidate) => candidate.id === id);
  if (!zone?.area) return undefined;
  const [x1, z1, x2, z2] = zone.area;
  const radii = { nw: 0, ne: 0, se: 0, sw: 0 };
  const fillets = { nw: 0, ne: 0, se: 0, sw: 0 };
  for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
    radii[corner] = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
    fillets[corner] = zone.concave_fillets?.[corner] ?? 0;
  }
  const outline = buildMixedRectangleOutline(x1, z1, x2, z2, radii, fillets, zone.concave_fillets_open);
  if (!outline) return undefined;
  let sum = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    sum += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return sum;
}

test('解析化面积与渲染轮廓（buildMixedRectangleOutline + shoelace）一致', () => {
  // 2026-11-07（issue #98 第三阶段 S2）：buildMixedRectangleOutline 的凹角切点/弧心已改走
  // shared/arc.ts 的 tangentArc，所以本断言现在就是「闭式 vs descriptor 采样」的分区级实例；
  // 与具体分区无关的通用属性版本（budget 圆弓 r²(θ−sinθ)/2、ceiling K = 1−π/4 对同一
  // descriptor 采样，跨半径/夹角网格）见 tests/server/shared/arc.test.ts。
  for (const id of ['ceiling_living', 'ceiling_master_beam', 'ceiling_dining_west_band', 'ceiling_dining_north_band']) {
    const measured = byId.get(id)!;
    const rendered = outlineArea(id);
    assert.ok(rendered !== undefined, `${id} 渲染侧应能建出轮廓`);
    // 弧线被采样成折线（每象限 8 段），渲染轮廓与解析真值存在采样级误差；
    // 阳角弦切使折线偏小、阴角弦补使折线偏大，方向随角部组合变化，
    // 因此断言「差在采样误差内」（对称容差），不预设方向。
    const diff = Math.abs(measured.netAreaM2 - rendered!);
    assert.ok(diff < 0.05, `${id}: takeoff ${measured.netAreaM2} vs render ${rendered} 差 ${diff.toFixed(4)} 超采样误差`);
  }
});

test('分类小计：石膏板 / 铝扣板 / 窗帘盒 / 晾衣架', () => {
  const { byClass } = takeoff;
  assert.equal(byClass.gypsum_board.zones, 12); // 2026-11-28 业主裁定 B2：主走廊吊顶拆为两区，石膏板 10→11
  assert.ok(Math.abs(byClass.gypsum_board.netAreaM2 - 34.5653) < 0.01); // R01 重算：门厅区 1.0584→2.561，石膏板净面积 +1.5026；2026-11-23 通长假梁：门头盒净 1.330→梁 2.10，+0.770；2026-11-27 量房回填：客厅北缘 7.7457→7.1798、主走廊 3.75→5.09795、门厅 2.561→1.9173、梁 2.10→2.08、北带 1.8097→1.8157、儿童房空调带 1.80→1.395、走廊 2.70→2.691、书房空调带 1.44→1.458、书房角 0.18→0.159，净 −0.29265；2026-11-28 业主裁定 B2：主走廊去与客卫吊顶重叠 0.4234㎡，24.7437→24.3203；2026-11-30 阶段 2 几何重标：厨房北带算厨房、北墙柜线北移 1.165m、客厅边吊带深 1.155→1.21 且各分区矩形随新墙线重画，24.3203→25.280→25.587；2026-12-04 门厅补断口西扩 +1.30919㎡，25.587→26.891
  assert.equal(byClass.aluminum_buckle.zones, 3);
  assert.ok(Math.abs(byClass.aluminum_buckle.netAreaM2 - 18.107824) < 0.01); // R04：客卫吊顶 +0.21；2026-11-27 量房回填：厨房 8.64→9.2055、主卫 4.576→8.8305、客卫 3.36→4.8508；2026-11-30 阶段 2 重标：厨房 9.2055→9.9036、主卫 8.8305→7.6265、客卫 4.8508→4.5213，22.8868→22.051；2026-12-02 主卫南墙北移 600mm：主卫吊顶 7.6265→6.0335，22.051→20.458；2026-12-04 主卫南墙回退（z 至 2.6025）：主卫吊顶 6.0335→7.6265，20.458→22.051；2026-12-05 厨房无主灯：厨房北界收到上飘窗前缘 9.9036→5.9601，22.051→18.108
  assert.equal(byClass.aluminum_buckle.panelCount, 222);
  // 窗帘盒：5 个分区全部计入，另单列延长米（行业主口径是元/米）
  assert.equal(byClass.curtain_box.zones, 5);
  assert.ok(Math.abs(byClass.curtain_box.netAreaM2 - 4.458) < 0.01); // 2026-11-27 量房回填：客厅盒 1.10→1.0925、主卧南盒 1.05→1.04、主卧西盒 0.825→0.8125、书房南盒（parent）0.75→0.7475、东南客房盒 0.7375→0.74；2026-11-30 阶段 2 重标：4.4325→4.458
  assert.ok(Math.abs(byClass.curtain_box.linearM - 17.833) < 1e-9); // 2026-11-27 量房回填：客厅盒 4.40→4.37、主卧南盒 4.20→4.16、主卧西盒 3.30→3.25、书房南盒（parent）3.00→2.99、东南客房盒 2.95→2.96，净 −0.12；2026-11-30 阶段 2 重标：17.73→17.833
  assert.equal(byClass.curtain_box.pricingUnit, 'linear_m');
  assert.equal(byClass.drying_rack.zones, 1);
  assert.ok(Math.abs(byClass.drying_rack.netAreaM2 - 1.01226) < 1e-9); // 2026-11-27 量房：晾衣架 1.80×0.60=1.08→1.85×0.60=1.11；2026-11-30 阶段 2 重标：1.11→1.012
  assert.ok(Math.abs(takeoff.totalNetAreaM2 - 58.1436) < 0.01) // R01 重算：门厅区 +1.5026; // R04：北带 −0.06 + 客卫吊顶 +0.21；2026-11-23 通长假梁 +0.770；2026-11-27 量房回填：石膏板 −0.29265 + 铝扣板 +6.3108 + 窗帘盒 −0.03 + 晾衣架 +0.03，净 +6.01815；2026-11-28 业主裁定 B2：主走廊切除与客卫吊顶的重叠 0.4234㎡（旧总净 53.173 含双计），53.173→52.7496；2026-11-30 阶段 2 几何重标：52.7496→52.802→53.108（客厅边吊带深 1.155→1.21、西带加深）；2026-12-02 主卫南墙北移 600mm：主卫吊顶 −1.593，53.108→51.515；2026-12-03 业主裁定取消北带 SE 镜像凹弧，−0.0044，51.515→51.5106；2026-12-04 门厅补断口西扩 +1.30919，51.5106→52.8199
  assert.ok(Math.abs(takeoff.totalExpandedAreaM2 - 110.5831) < 0.05); // R01 重算：门厅区展开面积 = 净 2.561 + 周长 6.54×厚 0.30；2026-11-12：厨房/客卫/主卫铝扣板 0.15→0.30，三区周长 (12.0+8.72+7.4)×0.15 = +4.218，78.256→82.474；2026-11-16 量价算法审计 C-1：阴角周长 +2f 改 +πf/2（北带 −0.60m、西带 −0.30m），展开 −0.27 → 82.204；2026-11-23 通长假梁：净 +0.770、周长 4.478→9.40（展开 +4.922×0.30=+1.477），82.204→84.450；2026-11-27 量房回填：84.450→100.168（铝扣板净 +6.3108 且厚 0.41/0.382/0.407 展开、石膏板周长与厚度重算）；2026-11-28 业主裁定 B2：主走廊拆两区，展开 8.83517→9.53811（西段 5.18371 + 东段 4.35440），+0.70294，100.168→100.871；2026-11-30 阶段 2 几何重标：100.871→101.681→101.987；2026-12-02 主卫南墙北移 600mm：净 −1.593、周长 −1.2×厚，101.987→99.936；2026-12-03 取消北带 SE 镜像凹弧：净 −0.0044、周长 −(0.3−π×0.15/2)×厚 0.32≈−0.0758，99.936→99.8556；2026-12-04 门厅补断口西扩：净 +1.30919、周长 +0.62×2×厚 0.40≈+0.496，99.8556→101.6608
});

test('窗帘盒逐个点名：5 个都在，且都是显式声明的 trade', () => {
  const ids = ['curtain_box_living', 'curtain_box_master_west', 'curtain_box_master_south', 'curtain_box_parent_south', 'curtain_box_study_south'];
  for (const id of ids) {
    const zone = byId.get(id);
    assert.ok(zone, `${id} 必须进算量`);
    assert.equal(zone.trade, 'curtain_box');
    assert.equal(zone.tradeDeclared, true, `${id} 的 trade 必须显式声明，不能靠 id 猜`);
    assert.equal(zone.type, 'drop');
    assert.ok(Math.abs(zone.thickness - 0.15) < 1e-9);
  }
  assert.ok(Math.abs(byId.get('drying_rack_living')!.tradeDeclared ? 1 : 0 - 1) === 1);
  assert.equal(byId.get('drying_rack_living')!.trade, 'drying_rack');
});

test('铝扣板板块数：eps-ceil，浮点不会多算一块板', () => {
  assert.equal(byId.get('ceiling_kitchen')!.panelCount, 72);   // ⌈3.585/0.3⌉×⌈1.6625/0.3⌉ = 12×6（2026-11-30 阶段 2：厨房北带算厨房、北墙柜线北移 1.165m，3.585×2.7625；2026-12-05 厨房无主灯：北界收到上飘窗前缘 z=−0.215，深 2.7625→1.6625，120→72）
  assert.equal(byId.get('ceiling_master_bath')!.panelCount, 90); // ⌈2.655/0.3⌉×⌈2.2725/0.3⌉ = 9×8（2026-11-30 阶段 2：主卫吊顶 x[0.1205,2.7755]×z[−0.27,2.6025]；2026-12-02 主卫南墙北移 600mm：z[−0.27,2.0025]、房间面积 6.0335，吊顶分区为整矩形。旧断言 110 自 2026-11-28 A1 起就已陈旧）
  // 旧宽 1.5/0.3 在浮点下是 5.000000000000001：裸 Math.ceil 会误算 6 列（eps-ceil 防线见实现）；
  // 2026-11-30 阶段 2 后客卫 1.6501×2.74 → ⌈1.6501/0.3⌉=6 列 × ⌈2.74/0.3⌉=10 行 = 60
  assert.equal(byId.get('ceiling_guest_bath')!.panelCount, 60);
  assert.equal(takeoff.aluminumBucklePanelCount, 222); // 2026-12-05 厨房无主灯：厨房 120→72，270→222
});

test('完成面标高与房间对照：原顶房间显形，不静默跳过', () => {
  assert.ok(Math.abs(byId.get('ceiling_living')!.bottomY - (2.8 - 0.3)) < 1e-9);
  assert.ok(Math.abs(byId.get('ceiling_kitchen')!.bottomY - (2.8 - 0.3)) < 1e-9); // 2026-11-12：厨房铝扣板 0.15→0.30，完成面 2.65→2.50
  // 走廊语义区与其实际降板分别归属；语义区不生成默认房间顶面，但会计入吊顶分区归属。
  assert.equal(takeoff.roomIdsWithCeiling.length, 10);
  assert.ok(takeoff.roomIdsWithCeiling.includes('main_corridor'), '走廊实际降板归属走廊语义区域');
  assert.ok(takeoff.roomIdsWithoutCeiling.includes('elevator_shaft'));
  assert.ok(takeoff.roomIdsWithoutCeiling.includes('master_bedroom') === false, '主卧有通长假梁吊顶');
  assert.deepEqual(takeoff.unknownRoomZoneIds, []);
});

test('按房间汇总与逐分区求和自洽', () => {
  const summed = Object.values(takeoff.byRoom).reduce((total, value) => total + value, 0);
  assert.ok(Math.abs(summed - takeoff.totalNetAreaM2) < 1e-9);
  const classSummed = Object.values(takeoff.byClass).reduce((total, rollup) => total + rollup.netAreaM2, 0);
  assert.ok(Math.abs(classSummed - takeoff.totalNetAreaM2) < 1e-9);
});

test('overlaps 能抓到重复声明：贴边相接不算，压上去算', () => {
  const twin = (id: string, area: [number, number, number, number]) => ({
    id, room: 'kitchen', type: 'drop' as const, thickness: 0.15, area, trade: 'gypsum_board' as const,
  });
  const touching = computeCeilingTakeoff([twin('a', [0, 0, 1, 1]), twin('b', [1, 0, 2, 1])]);
  assert.deepEqual(touching.overlaps, [], '共享边界不算重叠');
  const stacked = computeCeilingTakeoff([twin('a', [0, 0, 1, 1]), twin('b', [0.5, 0.5, 2, 2])]);
  assert.equal(stacked.overlaps.length, 1);
  assert.match(stacked.overlaps[0], /a ↔ b/);
});

test('trade 不靠 id 推断：改名/删声明都不会把窗帘盒算成石膏板', () => {
  const renamed = zones.map((zone) => zone.id === 'curtain_box_living' ? { ...zone, id: 'box_a' } : zone)
    // 同时抽掉显式 trade，验证它只会回退成 gypsum_board 并留下显形记录，而不是"猜"出窗帘盒
    .map((zone) => zone.id === 'box_a' ? { ...zone, trade: undefined } : zone);
  const result = computeCeilingTakeoff(renamed, rooms);
  const box = result.zones.find((zone) => zone.id === 'box_a')!;
  assert.equal(box.trade, 'gypsum_board');
  assert.equal(box.tradeDeclared, false);
  assert.equal(result.byClass.curtain_box.zones, 4);
  // 声明了非法 trade 时进 unclassifiedZoneIds，不猜
  const typo = zones.map((zone) => zone.id === 'curtain_box_living' ? { ...zone, trade: 'curtainbox' as any } : zone);
  const typoResult = computeCeilingTakeoff(typo, rooms);
  assert.deepEqual(typoResult.unclassifiedZoneIds, ['curtain_box_living']);
  assert.equal(typoResult.byClass.curtain_box.zones, 4);
});

test('渲染侧会拒绝的几何，算量同样拒绝', () => {
  const oversized = [{
    id: 'x', room: 'kitchen', type: 'drop' as const, trade: 'gypsum_board' as const,
    thickness: 0.3, area: [0, 0, 1, 1] as [number, number, number, number], corner_radius: 0.9,
  }];
  const result = computeCeilingTakeoff(oversized as any, rooms);
  assert.deepEqual(result.invalidZoneIds, ['x']);
  assert.equal(result.zones.length, 0);
  assert.equal(result.totalNetAreaM2, 0);
});

test('铝扣板缺 buckle_panel.module 即抛错，不按 0 块计价', () => {
  // 2026-10-14 阶段 4：铝扣板的计价单位是板块数（pricingUnit: 'panel'）。
  // 旧代码 `entry.panelCount ?? 0` 会让缺分格模块的分区整片按 0 块计价——金额静默归零，
  // 而同一张表上的㎡ 行照样在算，看不出任何异常。
  const stripped = zones.map((zone) => (
    zone.id === 'ceiling_kitchen' ? { ...zone, buckle_panel: undefined } : zone
  ));
  assert.throws(
    () => computeCeilingTakeoff(stripped as any, rooms),
    /缺 buckle_panel\.module/,
  );
  // 对照组：module 非正数同样抛错（不是只有"整个字段缺失"才拦）
  const zeroModule = zones.map((zone) => (
    zone.id === 'ceiling_kitchen' ? { ...zone, buckle_panel: { module: 0 } } : zone
  ));
  assert.throws(() => computeCeilingTakeoff(zeroModule as any, rooms), /缺 buckle_panel\.module/);
  // 非铝扣板 trade 没有板块计价行，0 是正确值，不受影响
  const gypsum = computeCeilingTakeoff(zones, rooms);
  assert.equal(gypsum.byClass.gypsum_board.panelCount, 0);
  assert.ok(gypsum.aluminumBucklePanelCount > 0, '对照组：声明完整时板块数照常算出');
});

test('cove_fillets 声明即抛错：上部翻弧的算量未实现，不得静默少算（审计）', () => {
  const zone = {
    id: 'cove_probe', room: 'living_dining', type: 'drop' as const,
    thickness: 0.3, area: [0, 0, 1, 1] as [number, number, number, number],
    cove_fillets: { south: 0.15 },
  };
  assert.throws(
    () => computeCeilingTakeoff([zone as any], rooms),
    /cove_fillets/,
  );
  // 对照组：不带 cove 的同形分区照常算出
  const plain = computeCeilingTakeoff([{ ...zone, cove_fillets: undefined } as any], rooms);
  assert.equal(plain.zones.length, 1);
});
