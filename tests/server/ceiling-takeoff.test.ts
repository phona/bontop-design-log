import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { buildMixedRectangleOutline } from '../../shared/render/CeilingZoneBuilder.js';
import {
  CEILING_TRADE_CLASSES,
  ceilingZoneBottomY,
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


/** 规则断言：净面积 = 外框 − Σ阳角切料 r²(1−π/4) + Σ凹弧加料 f²(1−π/4)，半径由声明派生、不钉数值。 */
function expectedNetArea(id: string): number {
  const zone = zones.find((candidate) => candidate.id === id)!;
  const [x1, z1, x2, z2] = zone.area!;
  let area = (x2 - x1) * (z2 - z1);
  for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
    const r = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
    const f = zone.concave_fillets?.[corner] ?? 0;
    area += (f * f - r * r) * (1 - Math.PI / 4);
  }
  return area;
}


/** 规则断言：周长 = 外框周长 + Σ凹弧 πf/2 + Σ阳角 (−2r + πr/2)，半径由声明派生。 */
function expectedPerimeter(id: string): number {
  const zone = zones.find((candidate) => candidate.id === id)!;
  const [x1, z1, x2, z2] = zone.area!;
  let perimeter = 2 * ((x2 - x1) + (z2 - z1));
  for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
    const r = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
    const f = zone.concave_fillets?.[corner] ?? 0;
    perimeter += (Math.PI * f) / 2 - 2 * r + (Math.PI * r) / 2;
  }
  return perimeter;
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

test('只量实心分区：33 个计量、6 台 ac_indoor 排除', () => {
  assert.equal(takeoff.zones.length, 33); // 2026-12-25 东边带 234.5 恢复新增 ceiling_dining_east_band 薄板区 32→33； 2026-12-15 业主裁定儿童房加 25cm 窗帘盒：新增 curtain_box_child_north，23→24；上一态 2026-12-09 删 drying_rack_living 吊顶体，24→23（2026-12-04 客厅浅口字顶新增西二/东一三条边带，21→24）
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
  assert.ok(Math.abs(byId.get('ceiling_kitchen')!.netAreaM2 - 5.31297) < 1e-9); // 2026-12-23 铝扣板南缘收至 z=1.337 留阴影缝：x[7.4005,10.9855]×z[−0.145,1.337] = 3.585×1.482（2026-12-05 厨房无主灯：北界由厨房北墙线 z=−1.315 收到上飘窗 kitchen_north_bay 前缘，北带 3.585×1.1 是上飘窗底板、上方为台体，本无铝扣板；旧值 9.9035625 = 3.585×2.7625 把它多算了）
  assert.ok(Math.abs(byId.get('ceiling_guest_bath')!.netAreaM2 - 4.521274) < 1e-9); // 客卫 x[5.7504,7.4005]×z[1.3575,4.0975] = 1.6501×2.74
  assert.ok(Math.abs(byId.get('ceiling_main_corridor')!.netAreaM2 - 2.1643875) < 1e-9); // 主走廊西段 x[4.2654,5.7504]×z[4.0525,5.51] = 1.485×1.4575
  assert.ok(Math.abs(byId.get('ceiling_main_corridor_east')!.netAreaM2 - 2.33076625) < 1e-9); // 主走廊东段 x[5.7504,7.4005]×z[4.0975,5.51] = 1.6501×1.4125
  // 客厅北缘边吊：2026-12-22 裁定 C 后 NE 凸弧改直角，净面积按声明派生（规则断言）
  assert.ok(Math.abs(byId.get('ceiling_living')!.netAreaM2 - expectedNetArea('ceiling_living')) < 1e-9);
  // 2026-12-05 修正：原 25cm 从墙中线起算，西侧南段实际只露出 8.75cm；现外缘贴墙中线、内缘统一 x=7.7254。
  // 北段可见净宽 = 7.7254 − (7.263 + 0.225/2) = 35cm；南段可见净宽 = 7.7254 − (7.3129 + 0.325/2) = 25cm。
  assert.ok(Math.abs(byId.get('ceiling_living_west_band_north')!.netAreaM2 - expectedNetArea('ceiling_living_west_band_north')) < 1e-9); // 2026-12-22 裁定 C：NW 凸弧改直角，规则断言
  assert.ok(Math.abs(byId.get('ceiling_living_west_band_south')!.netAreaM2 - ((7.8754 - 7.3129) * 1.215)) < 1e-9); // 2026-12-16 业主裁定东西边带加宽到可见 40cm：内缘 7.7254→7.8754 // 2026-12-10 修客厅西边吊与窗帘盒断口：南段 z 8.215→9.43（深 0.865→1.215），接南侧窗帘盒；2026-12-16 业主要求取消窗帘盒端头圆角，SE 凹弧删除
  // 2026-12-06 业主裁定（尺寸审计）：东边带名义宽 240→350mm（内缘 x 13.23→13.12），扣 200mm 墙身后可见 140→250mm，与西侧齐；风口 supply_living 东端同步收到 13.09。
  assert.ok(Math.abs(byId.get('ceiling_living_east_band')!.netAreaM2 - ((13.4704 - 12.9704) * 3.92)) < 1e-9); // 2026-12-16 内缘 13.12→12.9704（可见 40cm） // 2026-12-16 取消 SW 镜像凹弧（窗帘盒端头圆角一律取消）
  // 主卧通长假梁：4.085×0.50 直角区，净面积 2.0425（2026-11-30 阶段 2：东墙 4.16→4.2654、西缘 0.1804，4.2654−0.1804=4.085）
  assert.ok(Math.abs(byId.get('ceiling_master_beam')!.netAreaM2 - 5.9538875) < 1e-9);
  // 餐厅服务带：一阳角 R150 配一阴角 R150，净面积回到外框 0.5×2.9075 = 1.45375
  // 2026-11-30 阶段 2 重标：西带北缘随厨房南墙北移至 1.4475、南缘与客厅北缘共边 4.30，
  // 带深 1.9→2.8525；一阳角 R150 配一阴角 R150 相消，净面积 = 外框 0.5×2.8525 = 1.42625。
  assert.ok(Math.abs(byId.get('ceiling_dining_west_band')!.netAreaM2 - expectedNetArea('ceiling_dining_west_band')) < 1e-9); // 2026-12-22 裁定 C：NW 凸弧改直角、SE 凹弧保留，规则断言
  // 北带：2026-12-03 业主裁定取消 SE 镜像凹弧、改正交收头（0.62m 断口后无相切对象），只剩 SW 阴角一处加料 0.15²(1−π/4)
  assert.ok(
    Math.abs(byId.get('ceiling_dining_north_band')!.netAreaM2 - (3.0595 * 0.7025 + 0.20 * 0.20 * (1 - Math.PI / 4))) < 1e-9, // 2026-12-25 体验方案东缘 10.8655→11.06 与玄关吊顶西脸齐平，外框 3.0595×0.7025；2026-12-23 封平实体化：北缘延至 z=1.345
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
  assert.ok(Math.abs(byId.get('ceiling_dining_north_band')!.perimeterM - (7.524 + (Math.PI * 0.20) / 2)) < 1e-9); // 2026-12-25 体验方案东缘延 0.1945，周长 +0.389；2026-12-24 R100→R200 // 阶段 2：北带外框 2.985+0.60 两边，周长 7.22→7.17；2026-12-03 SE 凹弧取消，只剩 SW 一处 πf/2
  // 2026-11-30 阶段 2 几何重标：西带北缘随厨房南墙由 2.40 北移至 1.4475、南缘与客厅北缘共边 4.30，带深 1.9→2.8525。
  assert.ok(Math.abs(byId.get('ceiling_dining_west_band')!.perimeterM - expectedPerimeter('ceiling_dining_west_band')) < 1e-9); // 2026-12-22 裁定 C：NW 凸弧改直角，规则断言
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
  assert.equal(byClass.gypsum_board.zones, 24); // 2026-12-25 东边带薄板区入石膏板 23→24； 2026-12-24 双眼皮台阶新增 8 区 15→23；2026-12-04 客厅浅口字顶新增三条边带，12→15
  assert.ok(Math.abs(byClass.gypsum_board.netAreaM2 - 40.37746502) < 0.01); // 2026-12-25 东边带恢复：东带薄板 +0.4553、玄关弧转挂 −0.0172、南北台阶退回 −0.0156，净 +0.4226㎡（39.9549→40.3775）；同日体验方案：北带东延 +0.1366、玄关西缘东移 −0.4381、双眼皮南北台阶东延 +0.0156，净 -0.2859㎡；2026-12-24 餐厅四角R100→R200：四阴角加料净+0.0258㎡（机器实算39.1075）；2026-12-22 PR #379 边吊收0.60m+裁定C // 2026-12-16 业主裁定全屋圆角统一 R100、窗帘盒圆角取消、玄关平顶补餐厅高顶两内角（北缘 2.155→2.0475、南缘 4.267→4.30）：玄关平顶 +0.2881㎡，37.9486→38.2297；圆角改小/取消的 ±0.002 量级净额已含 // 2026-12-06 东边带加宽 +0.4312㎡：37.1196→37.5508；2026-12-07 玄关平顶拉平到墙外皮 +0.2534㎡：37.5508→37.8042；2026-12-10 修客厅西边吊与窗帘盒断口（west_band_south z 9.08→9.43，+0.144375㎡）：37.8042→37.9486
  assert.equal(byClass.aluminum_buckle.zones, 3);
  assert.ok(Math.abs(byClass.aluminum_buckle.netAreaM2 - 12.4915565) < 0.01); // 2026-12-12 两卫通铺：主卫扣板 area 让开两处飘窗投影 + 30mm 同色铝收边（[0.1205,-0.27,2.7755,2.6025]→[1.2505,0.86,2.7755,2.6025]，仓内 buildBaySillGeometry 解算），主卫净 7.6265→2.6573㎡，全屋铝扣板 18.1078→13.1386㎡（机器实算）
  assert.equal(byClass.aluminum_buckle.panelCount, 156); // 2026-12-23 厨房扣板南缘收至阴影缝，厨房 72→60，全屋 168→156
  // 窗帘盒：6 个分区全部计入，另单列延长米（行业主口径是元/米）
  assert.equal(byClass.curtain_box.zones, 6); // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒：新增 curtain_box_child_north，5→6
  assert.ok(Math.abs(byClass.curtain_box.netAreaM2 - 5.22065) < 0.01); // 2026-12-15 业主裁定全屋窗帘盒进深统一 25cm：四条薄盒玻璃侧边不动、房间侧各加宽 0.09m（西盒 x[0.3804,0.6304] z[5.23,8.885]、南盒 x[0.8954,4.1104] z[9.15,9.40]、书房盒 z[9.13,9.38]、客房盒 z[8.386,8.636]；客厅盒 0.25 不动），净面积 3.4282→4.4907；同日业主裁定儿童房加 25cm 窗帘盒：新增 curtain_box_child_north（3.025×0.25，净 0.75625㎡），4.4907→5.2469（机器实算）；2026-12-19 业主裁定书房盒西端落西墙东脸 x=4.3704，盒长 2.8851→2.7801，净 −0.02625→5.22065（机器实算）
  assert.ok(Math.abs(byClass.curtain_box.linearM - 20.882600000000004) < 1e-9); // 2026-12-11 帘改贴玻璃：主卧两薄盒改位后西段 3.655 + 南段 3.215 等合计，延长米 17.213→17.9626（机器实算）；2026-12-15 加宽 25cm 只加深不加长，延长米不变；同日儿童房新盒长边 3.025m（=轨端点 x[2.7755,5.8005]），17.9626→20.9876（机器实算）
  assert.equal(byClass.curtain_box.pricingUnit, 'linear_m');
  assert.equal(byClass.drying_rack.zones, 0); // 2026-12-09 业主裁定删客厅隐藏式电动晾衣架吊顶体，drying_rack 计价类全册无对象
  assert.ok(Math.abs(takeoff.totalNetAreaM2 - 58.08967152) < 0.01) // 2026-12-25 东边带恢复净 +0.4226㎡（57.6671→58.0897）；同日体验方案吊顶东界调整净 -0.2859㎡（见分类小计注）；2026-12-22 PR #379 边吊收0.60m+裁定C：60.0011→56.6468（机器实算） // 2026-12-16 业主裁定全屋圆角统一 R100、窗帘盒圆角取消、玄关平顶补餐厅高顶两内角（北缘 2.155→2.0475、南缘 4.267→4.30）：56.3341→56.6153（机器实算） // 2026-12-15 窗帘盒统一 25cm：总净 54.5154→55.5779；同日儿童房新盒净 0.75625㎡，55.5779→56.3341（机器实算）
  assert.ok(Math.abs(takeoff.totalExpandedAreaM2 - 106.02350519) < 0.05) // 2026-12-25 分层吊顶变体：装饰边带厚 0.32→0.12、设备带 0.32→0.22、玄关 0.40→0.30，立面展开净 −11.6530㎡（117.6765→106.0235，机器实算）；同日东边带恢复展开 delta +0.3136㎡（东带薄板展开 +0.6209、玄关去弧 −0.2685、南北台阶退回 −0.0389）；同日体验方案展开面积 delta -0.2937㎡（北带/玄关/台阶净面积与周长变化×各自厚度）; // 2026-12-22 PR #379 边吊收0.60m+裁定C：118.6897→114.3480（机器实算） // 2026-12-16 业主裁定全屋圆角统一 R100、窗帘盒圆角取消、玄关平顶补餐厅高顶两内角（北缘 2.155→2.0475、南缘 4.267→4.30）：113.9876→114.3263（机器实算） // 2026-12-15 窗帘盒统一 25cm：总展开 111.4418→112.5763；同日儿童房新盒展开 1.41125㎡，112.5763→113.9876（机器实算）
});

test('窗帘盒逐个点名：6 个都在，且都是显式声明的 trade', () => {
  const ids = ['curtain_box_living', 'curtain_box_master_bay_west', 'curtain_box_master_bay_south', 'curtain_box_parent_south', 'curtain_box_child_north', 'curtain_box_study_south'];
  for (const id of ids) {
    const zone = byId.get(id);
    assert.ok(zone, `${id} 必须进算量`);
    assert.equal(zone.trade, 'curtain_box');
    assert.equal(zone.tradeDeclared, true, `${id} 的 trade 必须显式声明，不能靠 id 猜`);
    assert.equal(zone.type, 'drop');
    assert.ok(Math.abs(zone.thickness - (id === 'curtain_box_living' ? 0.12 : 0.10)) < 1e-9); // 2026-12-25 分层吊顶变体客厅窗帘盒随边带抬至底2.70、厚0.32→0.12；2026-12-10 主卧薄盒厚 0.10；2026-12-11 书房/客房两处深盒（0.15）同改薄盒 0.10
  }
  // 2026-12-09 起 drying_rack_living 已删，drying_rack 计价类无对象；直接改 id 取值为断言会炸，故按缺席断言
  assert.equal(byId.get('drying_rack_living'), undefined);
});

test('铝扣板板块数：eps-ceil，浮点不会多算一块板', () => {
  assert.equal(byId.get('ceiling_kitchen')!.panelCount, 60);   // 2026-12-23 南缘收至 z=1.337：⌈3.585/0.3⌉×⌈1.482/0.3⌉ = 12×5（2026-11-30 阶段 2：厨房北带算厨房、北墙柜线北移 1.165m，3.585×2.7625；2026-12-05 厨房无主灯：北界收到上飘窗前缘 z=−0.215，深 2.7625→1.6625，120→72）
  assert.equal(byId.get('ceiling_master_bath')!.panelCount, 36); // 2026-12-12 两卫通铺：主卫扣板 area 让开两处飘窗投影 + 30mm 铝收边（[0.1205,-0.27,2.7755,2.6025]→[1.2505,0.86,2.7755,2.6025]），净 7.6265→2.6573㎡、板块 90→36。旧 90 作废
  // 旧宽 1.5/0.3 在浮点下是 5.000000000000001：裸 Math.ceil 会误算 6 列（eps-ceil 防线见实现）；
  // 2026-11-30 阶段 2 后客卫 1.6501×2.74 → ⌈1.6501/0.3⌉=6 列 × ⌈2.74/0.3⌉=10 行 = 60
  assert.equal(byId.get('ceiling_guest_bath')!.panelCount, 60);
  assert.equal(takeoff.aluminumBucklePanelCount, 156); // 2026-12-23 厨房 72→60，全屋 168→156（厨房 60 + 主卫 36 + 客卫 60）
});

test('完成面标高与房间对照：原顶房间显形，不静默跳过', () => {
  assert.ok(Math.abs(byId.get('ceiling_living')!.bottomY - 2.6) < 1e-9); // 2026-12-25 分层吊顶变体：设备横带底 2.50→2.60
  assert.ok(Math.abs(byId.get('ceiling_kitchen')!.bottomY - (2.8 - 0.3)) < 1e-9); // 2026-11-12：厨房铝扣板 0.15→0.30，完成面 2.65→2.50
  // 走廊语义区与其实际降板分别归属；语义区不生成默认房间顶面，但会计入吊顶分区归属。
  assert.equal(takeoff.roomIdsWithCeiling.length, 10);
  assert.ok(takeoff.roomIdsWithCeiling.includes('main_corridor'), '走廊实际降板归属走廊语义区域');
  assert.ok(takeoff.roomIdsWithoutCeiling.includes('elevator_shaft'));
  assert.ok(takeoff.roomIdsWithoutCeiling.includes('master_bedroom') === false, '主卧有通长假梁吊顶');
  assert.deepEqual(takeoff.unknownRoomZoneIds, []);
});

// 2026-12-10 主卧薄窗帘盒：CeilingZone 可选 bottom（完成面盒底）+ host_top（宿主顶板底）。
test('bottom 生效：薄窗帘盒两直段按声明盒底算完成面与展开面积（丁方案实算）', () => {
  const west = byId.get('curtain_box_master_bay_west')!;
  const south = byId.get('curtain_box_master_bay_south')!;
  assert.ok(west && south, '两条薄盒直段分区必须存在（旧 L 形灯盒已退场）');
  // 完成面盒底取 bottom=2.049，而不是房间板高 2.904−0.10=2.804。
  assert.ok(Math.abs(west.bottomY - 2.049) < 1e-9, `west bottomY=${west.bottomY}`);
  assert.ok(Math.abs(south.bottomY - 2.049) < 1e-9, `south bottomY=${south.bottomY}`);
  // 2026-12-11 帘改贴玻璃：两薄盒平面跟新轨走（西盒 x[0.3804,0.5404] z[5.23,8.885]、
  // 南盒 x[0.8954,4.1104] z[9.24,9.40]，落盘口径 net 1.0992㎡ / exp 2.5372㎡）。
  // 2026-12-15 业主裁定全屋窗帘盒进深统一 25cm：两盒各向房间侧加宽 0.09m
  // （西盒 x[0.3804,0.6304]、南盒 z[9.15,9.40]），落盘口径 net 1.7175㎡ / exp 3.1915㎡（机器实算）。
  const net = west.netAreaM2 + south.netAreaM2;
  const exp = west.expandedAreaM2 + south.expandedAreaM2;
  assert.ok(Math.abs(net - 1.7175) < 1e-4, `net=${net}`);
  assert.ok(Math.abs(exp - 3.1915) < 1e-4, `expanded=${exp}`);
});

test('bottom 不声明时完全不变：完成面仍为房间板高 − 厚度', () => {
  // 不声明 bottom 的存量分区走原公式；回归防线防新字段改变老对象行为。
  assert.ok(Math.abs(ceilingZoneBottomY({ thickness: 0.32 }, 2.82) - (2.82 - 0.32)) < 1e-9);
  assert.ok(Math.abs(byId.get('ceiling_living')!.bottomY - 2.6) < 1e-9); // 2026-12-25 分层变体设备带底2.60（板高2.82−厚0.22）
});

test('bottom fail-closed：盒顶必须贴 host_top，且缺 host_top/非法值即抛', () => {
  // 自洽：bottom + thickness == host_top（2.049 + 0.10 == 2.149）。
  assert.ok(Math.abs(ceilingZoneBottomY({ thickness: 0.1, bottom: 2.049, host_top: 2.149 }, 2.904) - 2.049) < 1e-9);
  assert.throws(
    () => ceilingZoneBottomY({ thickness: 0.1, bottom: 2.049, host_top: 2.159 }, 2.904),
    /bottom\+thickness 必须等于 host_top/,
  );
  assert.throws(
    () => ceilingZoneBottomY({ thickness: 0.1, bottom: 2.049 }, 2.904),
    /未声明有限数 host_top/,
  );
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
  assert.equal(result.byClass.curtain_box.zones, 5); // 2026-12-15 儿童房新盒后夹具 curtain_box 计 5（zones 夹具含 child_north），改名夹具同源 +1
  // 声明了非法 trade 时进 unclassifiedZoneIds，不猜
  const typo = zones.map((zone) => zone.id === 'curtain_box_living' ? { ...zone, trade: 'curtainbox' as any } : zone);
  const typoResult = computeCeilingTakeoff(typo, rooms);
  assert.deepEqual(typoResult.unclassifiedZoneIds, ['curtain_box_living']);
  assert.equal(typoResult.byClass.curtain_box.zones, 5); // 同上：curtain_box 夹具 4→5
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
