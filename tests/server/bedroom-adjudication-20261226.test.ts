import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { resolveCeilingBays } from '../../shared/ceiling-bay.js';
import { ceilingWaveOffset, ceilingWaveOutline, ceilingWaveRadius } from '../../shared/ceiling-takeoff.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';

// 2026-12-26 业主五件裁定落模型守卫：断言裁定关系（净距/框高/下沿/波浪/
// 分配登记），不钉无关计数。
// 2026-12-27 业主看预演图改裁：客房吊顶整条 60 深齐柜前脸、底 2.50 齐柜顶、
// 波浪删除，内机随带北移贴墙（后离墙 0.05 待厂家图）；儿童房维持波浪不动。
// 合并时本文件即冲突判据：客房深盒/波浪/浅格不得回潮；主卧单眼皮石膏线
// 不得回潮；儿童房保留 master 波浪（收进框轮廓）、儿童+客房 C 线石膏线保留。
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

test('裁定1 客房A改：主柜1.47让维修口、百叶带框面板780x170（2026-12-27 由 280 收窄）、盖板同色', () => {
  const house = load<{ furnishings: Record<string, Array<Record<string, unknown>>> }>('config/house.yaml');
  const wardrobe = Object.values(house.furnishings).flat().find((i) => i.id === 'bese.wardrobe_180')!;
  near(wardrobe.width as number, 1.47, '主柜宽1.47');
  assert.equal(wardrobe.door_count, 4, '四扇照参考图');
  // 2026-12-28 双出风面板（业主「不用封掉其中一个口呀」）：回检一体口删除，改工程面板回风条
  // 1000×185（功能605居中+两端197.5盲段装滤网）+ 下出条 1000×80（功能644居中+两端178盲段）；
  // 检修=整块底面板可拆（手册 450×450 控制盒端要求由整面板可拆满足）。旧 1100×300 维修口作废。
  const access = opening('return_study');
  near(access.size[0], 1.0, '回风面板长1000（手册 B/E ≥1000）');
  near(access.size[1], 0.185, '回风条宽185（功能605x180，面板宽185口径同餐厅）');
  const downOpening = opening('supply_study_down');
  near(downOpening.size[0], 1.0, '下出面板长1000');
  near(downOpening.size[1], 0.08, '下出条宽80（功能644x80）');
  // 柜西脸 = 东锚16.2305 − 1.47；与回风条东缘净距须为正（不压柜）
  const cabinetWest = 16.2305 - 1.47;
  assert.ok(cabinetWest - access.along[1] >= 0.15, `回风条东缘距柜西脸 ${cabinetWest - access.along[1]} 须≥150mm`);
  // 下出/回风中间间隔 ≥180（手册第13页）；面板与侧出开孔同跨 x[13.4704,14.4704]。
  const gapStudy = downOpening.cross[0] - access.cross[1];
  assert.ok(gapStudy >= 0.18 - 1e-9, `客房下出/回风中间间隔 ${gapStudy.toFixed(3)} 须≥180`);
  const louvre = opening('supply_study');
  // 2026-12-28 双出风面板：侧出开孔随面板加长到 1000（功能676=手册28档法兰，盲段162x2）；
  // 上一态 2026-12-27「780×170/功能700x150」与更早 780×280/700×220、950×80 作废（画法白框白叶不变）。
  near(louvre.size[0], 1.0, '侧出开孔长1000');
  near(louvre.size[1], 0.17, '开孔高170');
  near(louvre.size[0] - 0.324, 0.676, '功能段676（手册28档法兰）');
  near(louvre.size[1] - 0.02, 0.15, '功能段高150（≥机身出风口148）');
  const bay = bays.find((b) => b.id === 'bay_guest_28')!;
  // 面板西贴带西缘13.4704（1000居中机身会越带西缘0.4mm，西移取整；开放格前脸14.46避让取整后
  // 东端14.4704仍超前脸10.4mm，登记纸模复核）。
  near((louvre.along[0] + louvre.along[1]) / 2, 13.9704, '面板中心 = 带西缘13.4704+500');
  near((louvre.cross[0] + louvre.cross[1]) / 2, (2.50 + 2.885) / 2, '面板对立面上下居中');
  near(louvre.along[0], 13.4704, '面板西端贴带西缘（不埋墙的极限位）');
  assert.ok(louvre.along[1] <= bay.unit.rect[2] + 0.151, `面板东端 ${louvre.along[1]} 超开放格前脸14.46的余量登记（≤机身东端+151mm）`);
  // hvac.yaml 终端声明与舱开孔同口径：功能段 = 开孔 − 两侧盲段扩展。
  const hvacFacts = load<{ plans: Array<{ diagram: { terminals: Array<{ id: string; length?: number; grille_height?: number }> } }> }>('config/hvac.yaml');
  const terminal = hvacFacts.plans[0].diagram.terminals.find((t) => t.id === 'supply_study')!;
  near(terminal.length! + 0.324, louvre.size[0], 'hvac.yaml 功能段676 + 盲段162x2 = 舱开孔长');
  near(terminal.grille_height!, louvre.size[1], 'hvac.yaml 开孔高 = 舱开孔高');
  const hvac = readFileSync('config/hvac.yaml', 'utf8');
  assert.ok(hvac.includes('维修盖板与吊顶同色哑光白'), '盖板同色登记');
});

test('裁定2 客房改（2026-12-27）：整带60深齐柜前脸、无波浪、内机贴墙、检修口在带内', () => {
  const main = zone('ceiling_study_ac');
  const area = main.area!;
  assert.equal(main.frame?.form, 'body', '客房吊顶是 body 框实体（轮廓拥有边界）');
  assert.ok(!main.wave_edge, '旧 wave_edge 补丁已删除');
  assert.ok(!main.frame!.wave, '2026-12-27 业主裁定整带齐柜前脸：波浪删除');
  assert.deepEqual(main.frame!.contour, area, '轮廓=area 包围盒（直矩形带）');
  // 坐标链：北墙完成面 z4.3795；带南脸 = 衣柜前脸 z4.9795（衣柜正常贴墙、深 0.60）。
  // 2026-12-27 厂家口径：墙面完成面到吊顶完成面须 600——此前模型柜背嵌墙 60（wall_clearance −0.06）
  // 使带只有 540，现衣柜改贴墙、带前沿随至 z4.9795。
  const northFinished = 4.3795;
  const wardrobeFace = 4.9795;
  near(area[1], 4.207, '带北缘贴北墙中线');
  near(area[3], wardrobeFace, '带南脸=衣柜前脸');
  near(area[3] - northFinished, 0.60, '带自北墙完成面深600（厂家口径，量到吊顶完成面）');
  assert.ok(main.bottom !== undefined, '客房吊顶须声明 bottom');
  near(main.bottom, 2.50, '带底 2.50 齐柜顶 2.50');
  assert.ok((main.note ?? '').includes('改成 60cm 的深度'), '裁定登记');
  // 内机贴墙放（2026-12-30现场实装）：机背贴北墙完成面（后离墙0）、机深450+前帆布150=600闭合；沿革2026-12-27后离墙50/前离前脸100作废。
  const bay = bays.find((b) => b.id === 'bay_guest_28')!;
  near(bay.unit.center.x, 13.97, '内机 x 仍对门洞中心');
  near(bay.unit.rect[1] - northFinished, 0, '机背贴北墙完成面（2026-12-30实装）');
  near(area[3] - bay.unit.rect[3], 0.15, '出风脸前150帆布段至带南脸（2026-12-30实装）');
  near(4.8725 - bay.unit.center.z, 0.268, '内机自门洞正中北移 268（2026-12-30实装再北移50）');
  // 回风条在非出风侧（北）长边：中心 = 机身中心 −0.13；整口落在带内（不进墙、不出前脸）。
  const access = opening('return_study');
  near((access.cross[0] + access.cross[1]) / 2, bay.unit.center.z - 0.13, '回风条中心 = 机身中心北移130（非出侧长边）');
  assert.ok(access.cross[0] > northFinished && access.cross[1] < area[3], '回风条在带内（墙完成面与前脸之间）');
  assert.ok(access.along[1] < 16.2305 - 1.47, '回风条不压主柜');
  // 百叶开孔落在新南脸直段上。
  const louvre = opening('supply_study');
  near(louvre.plane, area[3], '百叶开孔面=带南脸');
  assert.ok(louvre.along[0] >= area[0] && louvre.along[1] <= area[2], '百叶开孔在南脸范围内（2026-12-28 双出风面板西端贴带西缘，闭区间允许）');
  // 浅格/分段不回潮：整带单实体。
  assert.ok(!zones.some((z) => z.id === 'ceiling_study_ac_corner' || z.id === 'ceiling_study_beam'), '无浅格/薄梁分区');
});

test('裁定3+4 主卧：百叶框高240下沿离带底89（2026-12-28 机身包络按手册 218 上移 9，原 80）；不做单眼皮不做石膏线', () => {
  const louvre = opening('supply_master');
  near(louvre.size[1], 0.24, '框高240');
  near(louvre.cross[0] - 2.5, 0.089, '下沿离带底89（2026-12-28 机身包络 200→218，侧出风口中心随机身上移 9；原 80）');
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

test('合并裁定 儿童房：master波浪收进框轮廓（Δ900x200/R≈1063/百叶800两头留白边/维修口东边距54.9/C线）', () => {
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
  // 2026-12-26晚业主「一长条的百叶很丑，照参考图改」：百叶 800×168 落东直段、功能 676 对内机、盲段封；
  // 两头各留约 90mm 白边，不再横贯整条立面（旧 920 占直段 93%）。维修口1100x300东边距54.9。
  // 2026-12-28 双出风面板：侧出开孔由 800 加长到 1000 x[4.70,5.70]（手册面板组合 B≥1000；
  // 西端贴波浪东切点、功能676居中x[4.862,5.538]（中心5.20较机身中心东移4.5mm保盲段对称）、
  // 盲段162x2）；上一态 800/盲段62x2 与更早 920 作废。东端5.70超东墙完成面5.6854约14.6mm
  // （登记待纸模复核：东盲段可现场收短，功能段不动）。
  const louvre = opening('supply_child');
  near(louvre.size[0], 1.0, '百叶开孔总长1000');
  near(louvre.size[1], 0.168, '百叶高168');
  near(louvre.size[0] - 0.324, 0.676, '功能段676');
  near((louvre.along[0] + louvre.along[1]) / 2, 5.20, '开孔/面板中心5.20（西贴波浪切点+500）');
  near(louvre.along[0], waveX2, '百叶西端贴波浪切点（不骑弧的极限位）');
  near(louvre.along[1] - 5.6854, 0.0146, '东端超东墙完成面14.6mm（双出风面板西贴切点取长的代价，登记纸模复核）');
  // 底面板两条工程面板与侧出开孔同跨，中间间隔≥180（手册第13页）。
  const downChild = opening('supply_child_down');
  const retChild = opening('return_child');
  near(downChild.size[0], 1.0, '下出面板长1000');
  near(downChild.size[1], 0.08, '下出条宽80');
  near(retChild.size[0], 1.0, '回风面板长1000');
  near(retChild.size[1], 0.185, '回风条宽185');
  const gapChild = Math.abs((downChild.cross[0] + downChild.cross[1]) / 2 - (retChild.cross[0] + retChild.cross[1]) / 2) - (downChild.size[1] + retChild.size[1]) / 2;
  assert.ok(gapChild >= 0.18 - 1e-9, `儿童房下出/回风中间间隔 ${gapChild.toFixed(3)} ≥180（下出条在北、回风条在南）`);
  near(area[2] - retChild.along[1], 0.0504, '回风条东边距50.4（≥50 保持）');
  // C线：儿童+客房四区 trade=cornice，终止顶边吊/带立面。
  for (const id of ['cornice_child_west', 'cornice_child_east', 'cornice_guest_west', 'cornice_guest_east']) {
    assert.equal(zone(id).trade, 'cornice', `${id} trade=cornice`);
  }
  near(zone('cornice_child_west').area![3], 3.35, '儿童西C线顶西段北立面');
  near(zone('cornice_child_east').area![3], 3.15, '儿童东C线顶东段北立面');
  // 客房 C 线：两条北端同抵带南脸 z4.9795（2026-12-27 厂家口径 600 后前沿南移 60）、等长。
  near(zone('cornice_guest_west').area![1], 4.9795, '客房西C线顶带南脸');
  near(zone('cornice_guest_east').area![1], 4.9795, '客房东C线顶带南脸');
  near(zone('cornice_guest_west').area![3] - zone('cornice_guest_west').area![1], zone('cornice_guest_east').area![3] - zone('cornice_guest_east').area![1], '客房两条C线等长');
});
