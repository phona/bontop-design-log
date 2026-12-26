import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import { resolveCeilingBays } from '../../shared/ceiling-bay.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';

// 2026-12-26 业主五件裁定落模型守卫：断言裁定关系（净距/框高/下沿/直边/
// 分配登记），不钉无关计数。基线不含 master 波浪/C线几何（#393/#394/#395），
// 合并时本文件即冲突判据：波浪/单眼皮/石膏线不得回潮。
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

test('裁定1 客房A：主柜1.47东锚让1100x300维修口、百叶拉通主带、盖板同色', () => {
  const house = load<{ furnishings: Record<string, Array<Record<string, unknown>>> }>('config/house.yaml');
  const wardrobe = Object.values(house.furnishings).flat().find((i) => i.id === 'bese.wardrobe_180')!;
  near(wardrobe.width as number, 1.47, '主柜宽1.47');
  assert.equal(wardrobe.door_count, 3, '三扇0.49');
  const access = opening('return_study');
  near(access.size[0], 1.1, '维修口长1100');
  near(access.size[1], 0.3, '维修口宽300');
  // 柜西脸 = 东锚16.2305 − 1.47；与维修口东缘净距须为正（不压柜）
  const cabinetWest = 16.2305 - 1.47;
  assert.ok(cabinetWest - access.along[1] >= 0.15, `维修口东缘距柜西脸 ${cabinetWest - access.along[1]} 须≥150mm`);
  const louvre = opening('supply_study');
  const band = zone('ceiling_study_ac').area!;
  near(louvre.along[0], band[0], '百叶西端齐主带西面');
  near(louvre.along[1], band[2], '百叶东端齐主带东面（拉长拉通）');
  const hvac = readFileSync('config/hvac.yaml', 'utf8');
  assert.ok(hvac.includes('维修盖板与吊顶同色哑光白'), '盖板同色登记');
});

test('裁定2 客房B：浅格直边取消波浪（600主带+300浅格直角错台）', () => {
  const main = zone('ceiling_study_ac').area!;
  const shallow = zone('ceiling_study_ac_corner').area!;
  near(main[3] - main[1], 0.6, '主带深600');
  near(shallow[3] - shallow[1], 0.3, '浅格深300');
  near(shallow[0], main[2], '浅格西接主带东面直角错台');
  near(shallow[1], main[1], '北缘共线');
  assert.ok(!('frame' in zone('ceiling_study_ac')) && !('frame' in zone('ceiling_study_ac_corner')), '无框/弧造型实体');
  assert.ok((zone('ceiling_study_ac_corner').note ?? '').includes('浅格直边取消波浪'), '裁定B登记');
});

test('裁定3+4 主卧：百叶框高240下沿离带底80；不做单眼皮不做石膏线', () => {
  const louvre = opening('supply_master');
  near(louvre.size[1], 0.24, '框高240');
  near(louvre.cross[0] - 2.5, 0.08, '下沿离带底80');
  const beam = zone('ceiling_master_beam');
  assert.ok(!('frame' in beam), '假梁无单眼皮台阶框实体');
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
