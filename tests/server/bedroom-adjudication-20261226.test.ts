import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { resolveCeilingBays } from '../../shared/ceiling-bay.js';
import { ceilingWaveOffset, ceilingWaveOutline, ceilingWaveRadius } from '../../shared/ceiling-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';

// 2026-12-26 业主五件裁定落模型守卫：断言裁定关系（净距/框高/下沿/波浪/
// 分配登记），不钉无关计数。客房浅格直边同日再裁定作废、恢复波浪（盒深600/
// 门800直切丑）；基线不含 master #393 盒南凸几何，只移植波浪机制（现归框轮廓 frame.wave）。
// 合并时本文件即冲突判据：浅格直边/主卧单眼皮石膏线不得回潮；儿童房例外
// 保留 master 波浪（收进框轮廓）、儿童+客房 C 线石膏线定版保留。
const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const bays = resolveCeilingBays(zones);
const zone = (id: string) => {
  const found = zones.find((z) => z.id === id);
  assert.ok(found, `${id} 必须存在`);
  return found;
};
const opening = (terminal: string) => {
  const found = bays.flatMap((b) => b.openings).find((o) => o.terminal === terminal);
  assert.ok(found, `${terminal} 开孔必须存在`);
  return found;
};
const near = (actual: number, expected: number, label: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);

test('裁定1 客房A改：主柜1.47让维修口、百叶照参考图缩950不拉通、盖板同色', () => {
  const house = load<{ furnishings: Record<string, Array<Record<string, unknown>>> }>('config/house.yaml');
  const wardrobe = Object.values(house.furnishings).flat().find((i) => i.id === 'bese.wardrobe_180')!;
  near(wardrobe.width as number, 1.47, '主柜宽1.47');
  assert.equal(wardrobe.door_count, 4, '四扇照参考图');
  const access = opening('return_study');
  near(access.size[0], 1.1, '维修口长1100');
  near(access.size[1], 0.3, '维修口宽300');
  // 柜西脸 = 东锚16.2305 − 1.47；与维修口东缘净距须为正（不压柜）
  const cabinetWest = 16.2305 - 1.47;
  assert.ok(cabinetWest - access.along[1] >= 0.15, `维修口东缘距柜西脸 ${cabinetWest - access.along[1]} 须≥150mm`);
  const louvre = opening('supply_study');
  // 照参考图：百叶总长950（功能700+盲段125x2），中心对内机，不拉通整带。
  near(louvre.size[0], 0.95, '百叶总长950');
  near(louvre.size[1], 0.08, '百叶高80线性12:1');
  near(louvre.size[0] - 0.25, 0.70, '百叶功能段700');
  const bay = bays.find((b) => b.id === 'bay_guest_28')!;
  near((louvre.along[0] + louvre.along[1]) / 2, bay.unit.center.x, '百叶中心对内机');
  assert.ok(louvre.along[1] < 15.5505, '百叶东端避波浪段');
  const hvac = readFileSync('config/hvac.yaml', 'utf8');
  assert.ok(hvac.includes('维修盖板与吊顶同色哑光白'), '盖板同色登记');
});

test('裁定2 客房B改：浅格直边作废、恢复波浪双弧（Δ900x360/R≈653/相切/不压维修口）', () => {
  const main = zone('ceiling_study_ac');
  const area = main.area!;
  assert.equal(main.frame?.form, 'body', '客房吊顶是 body 框实体（轮廓拥有边界）');
  assert.ok(!main.wave_edge, '旧 wave_edge 补丁已删除，波浪归框轮廓');
  const wave = main.frame!.wave!;
  assert.ok(wave, 'frame.wave 必须声明');
  assert.equal(wave.edge, 'south');
  // 坐标链（2026-12-26晚内机南移修正）：北墙完成面 z4.3795 基准；盒南凸960
  // 西直边南脸 z5.167（距完成面787.5、凸衣柜脸247.5），波浪段 x[15.5505,16.4505]
  // 双弧收至东端南脸 z4.807（600带）。内机中心须在门洞南侧（≥门心z4.8725）、
  // 维修口与内机同轴跟随盒底——断言关系不钉死南移量。
  const northFinished = 4.3795;
  near(area[3] - wave.from - northFinished, 0.7875, '西段南脸距北墙完成面787.5（盒南凸960）');
  near(area[3] - wave.to - northFinished, 0.4275, '东端南脸距北墙完成面427.5（600带）');
  const bay = bays.find((b) => b.id === 'bay_guest_28')!;
  assert.ok(bay.unit.center.z >= 4.8725, `内机中心z${bay.unit.center.z} 须在门洞南侧（≥门心4.8725）`);
  assert.ok(area[3] - wave.from > 4.9195, '盒南脸须凸出衣柜脸z4.9195');
  const access0 = opening('return_study');
  near((access0.cross[0] + access0.cross[1]) / 2, bay.unit.center.z, '维修口中心与内机同轴');
  const waveX1 = area[0] + (wave.start ?? 0);
  const dx = area[2] - waveX1;
  const dz = wave.to - wave.from;
  near(dx, 0.9, '波浪Δx900');
  near(dz, 0.36, '波浪Δz360');
  const radius = ceilingWaveRadius(dx, dz);
  assert.ok(Math.abs(radius - 0.6525) < 1e-9, `双弧R=${radius} 应≈653mm`);
  // 相切：两端斜率≈0（端点邻域缩进变化远小于线性），拐点居中缩进=均值。
  const eps = 0.001;
  assert.ok(Math.abs(ceilingWaveOffset(wave, dx, eps) - wave.from) < dz * eps * 0.1, '西端与直边相切');
  assert.ok(Math.abs(ceilingWaveOffset(wave, dx, 1 - eps) - wave.to) < dz * eps * 0.1, '东端与浅格线相切');
  near(ceilingWaveOffset(wave, dx, 0.5), (wave.from + wave.to) / 2, '拐点居中');
  // 落点避让：波浪起于百叶功能段东缘（开孔东端−250盲段）以东、维修口以东。
  const louvre = opening('supply_study');
  const functionalEast = louvre.along[1] - 0.125;
  assert.ok(waveX1 >= functionalEast, `波浪起点${waveX1} 须≥功能段东缘${functionalEast}`);
  const access = opening('return_study');
  assert.ok(waveX1 > access.along[1], '波浪不压维修口');
  // 轮廓端点与坐标链一致，浅格分区已并入单实体不回潮。
  const outline = ceilingWaveOutline(area[0], area[1], area[2], area[3], wave);
  assert.ok(outline.some((pt) => Math.abs(pt.x - waveX1) < 1e-9 && Math.abs(pt.z - 5.167) < 1e-9), '波浪西端点(15.5505,5.167)');
  assert.ok(outline.some((pt) => Math.abs(pt.x - area[2]) < 1e-9 && Math.abs(pt.z - 4.807) < 1e-9), '波浪东端点(16.4505,4.807)');
  assert.ok(!zones.some((z) => z.id === 'ceiling_study_ac_corner'), '浅格分区已合并、不回潮');
  assert.ok((main.note ?? '').includes('只能走波浪') && (main.note ?? '').includes('浅格直边裁定作废'), '波浪恢复登记');
});

test('裁定3+4 主卧：百叶框高240下沿离带底80；不做单眼皮不做石膏线', () => {
  const louvre = opening('supply_master');
  near(louvre.size[1], 0.24, '框高240');
  near(louvre.cross[0] - 2.5, 0.08, '下沿离带底80');
  const beam = zone('ceiling_master_beam');
  // 迁移后假梁是 body 框：无 step 即无单眼皮（形态保证，不靠无 frame 代理）。
  assert.equal(beam.frame?.form, 'body', '假梁 body 框实体');
  assert.ok(!beam.frame?.step, 'body 框无台阶环带=不做单眼皮');
  const masterZones = zones.filter((z) => z.room === 'master_bedroom');
  assert.ok(masterZones.every((z) => !/石膏线|单眼皮/.test(z.id)), '主卧无石膏线/单眼皮分区');
  assert.ok((beam.note ?? '').includes('不做单眼皮、不做石膏线'), '裁定4登记');
});

test('裁定5 落地灯用west_down_3正下方现成两插座登记分配、不新增点位', () => {
  const electrical = load<Array<Record<string, unknown>>>('config/electrical.yaml');
  const south = electrical.find((p) => p.id === 'sock_living_west_south')!;
  assert.equal(south.count, 2, '现成两插座');
  assert.ok(String(south.note).includes('落地灯') && String(south.note).includes('任务灯'), '分配登记落地灯+任务灯');
  assert.ok(!electrical.some((p) => p.id === 'light_living_west_down_3'), 'west_down_3已删不回潮');
  const house = load<{ furnishings: Record<string, Array<Record<string, unknown>>> }>('config/house.yaml');
  const lamp = Object.values(house.furnishings).flat().find((i) => i.id === 'ld.floor_lamp_southwest')!;
  assert.ok(String(lamp.note).includes('sock_living_west_south') && String(lamp.note).includes('不新增点位'), '落地灯分配登记');
});

test('框迁移四间：body 轮廓拥有边界、bay 包含、百叶是框解释（规则断言）', async () => {
  const { materializeCeilingBays } = await import('../../shared/ceiling-bay.js');
  const { interpretCeilingFrameSides } = await import('../../shared/ceiling-semantics.js');
  const materialized = materializeCeilingBays(zones);
  const hosts: Array<[string, string]> = [
    ['ceiling_study_ac', 'south'], ['ceiling_child_ac', 'north'],
    ['ceiling_master_beam', 'south'], ['ceiling_corridor', 'south'],
  ];
  for (const [id, louvreSide] of hosts) {
    const z = materialized.find((item) => item.id === id)!;
    assert.equal(z.frame?.form, 'body', `${id} body 框`);
    assert.ok(!z.frame?.step && !z.wave_edge, `${id} 无台阶/无旧波浪补丁`);
    assert.deepEqual(z.frame!.contour, z.area, `${id} 轮廓=area 包围盒`);
    assert.ok(z.bay, `${id} 内机 bay 包含`);
    const readings = interpretCeilingFrameSides(z, bays);
    assert.equal(readings[louvreSide as 'south'].kind, 'ac_fascia', `${id} 百叶边读作空调立面`);
    assert.ok(readings[louvreSide as 'south'].openingTerminals.length > 0, `${id} 百叶开孔由 bay 派生注入`);
    for (const reading of Object.values(readings)) {
      assert.notEqual(reading.kind, 'double_eyelid_band', `${id} 无双眼皮读法`);
    }
  }
});

test('合并裁定 儿童房：master波浪收进框轮廓（Δ900x200/R≈1063/百叶920/维修口东边距54.9/C线）', () => {
  const main = zone('ceiling_child_ac');
  const area = main.area!;
  assert.equal(main.frame?.form, 'body', '儿童吊顶 body 框实体');
  assert.ok(!main.wave_edge, '波浪归框轮廓，不用旧 wave_edge 补丁');
  assert.ok(!zones.some((z) => z.id === 'ceiling_child_ac_east' || z.id === 'ceiling_child_wave'),
    'master 独立 east/wave 双实体不保留（与框轮廓重叠双算）');
  const wave = main.frame!.wave!;
  assert.equal(wave.edge, 'north');
  // 坐标链：西直段北立面 z3.35（600深）、波浪 x[3.80,4.70]、东直段 z3.15（800深），
  // 深自南墙完成面 z3.95 量。
  near(area[1] + wave.from, 3.35, '西段北立面z3.35');
  near(3.95 - (area[1] + wave.from), 0.60, '西段600深');
  near(area[1] + wave.to, 3.15, '东段北立面z3.15');
  near(3.95 - (area[1] + wave.to), 0.80, '东段800深');
  const waveX1 = area[0] + (wave.start ?? 0);
  const waveX2 = area[0] + (wave.end ?? (area[2] - area[0]));
  near(waveX1, 3.80, '波浪西端x3.80');
  near(waveX2, 4.70, '波浪东端x4.70');
  near(waveX2 - waveX1, 0.9, '波浪Δx900');
  near(wave.from - wave.to, 0.2, '波浪Δz200');
  const radius = ceilingWaveRadius(0.9, 0.2);
  assert.ok(Math.abs(radius - 1.0625) < 1e-9, `双弧R=${radius} 应≈1063mm`);
  const outline = ceilingWaveOutline(area[0], area[1], area[2], area[3], wave);
  assert.ok(outline.some((pt) => Math.abs(pt.x - 3.80) < 1e-9 && Math.abs(pt.z - 3.35) < 1e-9), '波浪西端点(3.80,3.35)');
  assert.ok(outline.some((pt) => Math.abs(pt.x - 4.70) < 1e-9 && Math.abs(pt.z - 3.15) < 1e-9), '波浪东端点(4.70,3.15)');
  assert.ok(outline.some((pt) => Math.abs(pt.x - area[2]) < 1e-9 && Math.abs(pt.z - 3.15) < 1e-9), '东直段至东缘z3.15');
  // 内机 bay 派生与 master 一致，包络在东直段轮廓内。
  const bay = bays.find((b) => b.id === 'bay_child_28')!;
  near(bay.unit.center.x, 5.1955, 'ac_child x5.1955');
  near(bay.unit.center.z, 3.45, 'ac_child z3.45');
  assert.ok(bay.unit.rect[0] >= waveX2 && bay.unit.rect[1] >= 3.15, '包络在东直段轮廓内');
  // 百叶920x168落东直段、功能676对内机、盲段封；维修口1100x300东边距54.9。
  const louvre = opening('supply_child');
  near(louvre.size[0], 0.92, '百叶总长920');
  near(louvre.size[1], 0.168, '百叶高168');
  near((louvre.along[0] + louvre.along[1]) / 2, bay.unit.center.x, '百叶中心对内机');
  assert.ok(louvre.along[0] >= waveX2, '百叶不骑波浪弧段');
  near(louvre.along[0] - waveX2, 0.0355, '百叶西边距波浪切点35.5');
  const access = opening('return_child');
  near(access.size[0], 1.1, '维修口长1100');
  near(access.size[1], 0.3, '维修口宽300');
  near(area[2] - access.along[1], 0.0549, '维修口东边距54.9');
  // C线：儿童+客房四区 trade=cornice，终止顶边吊/盒立面。
  for (const id of ['cornice_child_west', 'cornice_child_east', 'cornice_guest_west', 'cornice_guest_east']) {
    assert.equal(zone(id).trade, 'cornice', `${id} trade=cornice`);
  }
  near(zone('cornice_child_west').area![3], 3.35, '儿童西C线顶西段北立面');
  near(zone('cornice_child_east').area![3], 3.15, '儿童东C线顶东段北立面');
  near(zone('cornice_guest_west').area![1], 5.167, '客房西C线顶盒南脸（分支几何）');
  near(zone('cornice_guest_east').area![1], 4.807, '客房东C线顶波浪东端（分支几何）');
});
