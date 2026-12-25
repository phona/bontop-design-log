import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3 } from 'three';
import { buildCeilingZone, buildMixedRectangleOutline } from '../../shared/render/CeilingZoneBuilder.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';

const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const northBand = zones.find((zone) => zone.id === 'ceiling_dining_north_band');
const westBand = zones.find((zone) => zone.id === 'ceiling_dining_west_band');
const foyer = zones.find((zone) => zone.id === 'ceiling_entry_foyer');
const eastBand = zones.find((zone) => zone.id === 'ceiling_dining_east_band');
const stepEast = zones.find((zone) => zone.id === 'ceiling_dining_step_east');

const covesOf = (group: NonNullable<ReturnType<typeof buildCeilingZone>>) =>
  group.children.filter((child) => child.userData.part === 'cove');

const hasPoint = (outline: Array<{ x: number; z: number }>, x: number, z: number, eps = 1e-6): boolean =>
  outline.some((p) => Math.abs(p.x - x) < eps && Math.abs(p.z - z) < eps);

test('DEC-2026-10-08-R05: 垂面弧全拆（回 R02 硬垂直面），三区均无 cove', () => {
  assert.ok(northBand && westBand && foyer, '三个分区都应存在');
  for (const zone of zones) {
    assert.equal(zone.cove_fillets, undefined, `${zone.id} 不应声明 cove（R05 全拆）`);
  }
  // 平面语言：北带 SW 阴角 + SE 正交收头（2026-12-03 业主裁定取消 SE 镜像凹弧，因 0.62m 断口后相切对象已不存在）；西带 NW 直角（2026-12-22 裁定 C）+ SE 阴角
  assert.deepEqual(northBand?.concave_fillets, { sw: 0.20 }, 'SE 镜像凹弧已取消，只剩 SW 阴角（2026-12-24 R100→R200 四角统一）');
  assert.equal(northBand?.concave_fillets_open, undefined, 'SE 凹弧取消后不再有 concave_fillets_open');
  assert.equal(northBand?.corner_radii, undefined, '北带 SE 正交收头，不加阳角圆');
  assert.deepEqual(northBand?.area, [8.0005, 1.345, 11.06, 2.0475]); // 2026-12-25体验方案（42移玄关/71贴南立面，未定版）：北带东缘延至玄关吊顶西脸 x=11.06 齐平（原东墙西完成面 10.8655）；2026-12-23 封平实体化北缘延至厨房内侧墙面 z=1.345
  // 2026-12-22 业主裁定 C：凸弧外角全改直角——规则断言：西带无正半径阳角（声明缺失或全 0 均可），只留 SE 凹弧
  assert.ok(Object.values(westBand?.corner_radii ?? {}).every((r) => !r), '西带 NW 凸弧已改直角，不得有正半径 corner_radii');
  assert.deepEqual(westBand?.concave_fillets, { se: 0.20 }); // 2026-12-24 R200
  // 2026-12-16 补餐厅高顶东北/东南两内角、2026-12-24 半径 R100→R200：玄关北缘对齐餐厅北带南缘 2.0475、南缘对齐设备带北缘 4.30（为使圆弧与相邻立面相切）
  assert.deepEqual(foyer?.area, [11.06, 2.0475, 12.8855, 4.30]); // 2026-12-25体验方案（42移玄关/71贴南立面，未定版）：玄关吊顶西缘 10.8655→11.06（西立面开42侧出百叶拉通1460），与北带东缘齐平
  // 2026-12-25 东边带 234.5 恢复：东北/东南 R200 凹弧转挂东带 nw/sw（弧心
  // NE(10.6655,2.2475)/SE(10.6655,4.10)），玄关区西脸 x=11.06 为百叶立面、无弧；
  // 东台阶退回 x[10.8255,10.8655]，开口东缘 10.8255。
  assert.equal(foyer?.concave_fillets, undefined);
  assert.equal(foyer?.concave_fillets_open, undefined);
  assert.deepEqual(eastBand?.area, [10.8655, 2.0475, 11.06, 4.30]);
  assert.deepEqual(eastBand?.concave_fillets, { nw: 0.20, sw: 0.20 });
  assert.deepEqual(eastBand?.concave_fillets_open, { sw: 'nw' });
  assert.equal(eastBand?.bottom, 2.60); // 2026-12-25 手册修正：侧出风口高148，东带2.70时百叶仅剩120装不下，业主批准东带降回2.60与玄关/设备带齐平，百叶开口带y[2.63,2.778]
  assert.equal(stepEast?.bottom, 2.63); // 东台阶随东带2.63，东北角与北台阶2.73错台、东南角与南台阶2.63顺接
  assert.deepEqual(stepEast?.area, [10.8255, 2.0875, 10.8655, 4.26]); // 阶段 2 重标 + 2026-12-04 最终裁定：西缘西扩至柱线 10.9855（撤销口字东边带方案）；2026-12-07 业主裁定拉平到厨房东墙外皮 10.8655，南缘 2.155、东缘 12.8855、北缘 4.267
});

test('DEC-2026-10-08-R05: 三区渲染均无 cove mesh，立面与平顶硬相交', () => {
  for (const zone of [northBand!, westBand!, foyer!]) {
    const group = buildCeilingZone(zone as any);
    assert.ok(group, `${zone.id} 应生成几何`);
    assert.equal(covesOf(group!).length, 0, `${zone.id} 不应有 cove mesh`);
  }
});

test('2026-12-03 业主裁定：门头盒 SE 正交收头（取消镜像凹弧，0.62m 断口后无相切对象）', () => {
  const group = buildCeilingZone(northBand!);
  assert.ok(group);
  const box = new Box3().setFromObject(group!);
  // 正交收头在下述 outline 断言里按 SE 角点验证；bbox.max.z 因 SW 阴角自身西缘切点 (8.0005,2.1975) 仍到 2.1975，不能用来判 SE
  assert.ok(Math.abs(box.max.x - 11.06) < 0.01, `轮廓东界应收至玄关吊顶西脸 11.06（2026-12-25体验方案（42移玄关/71贴南立面，未定版）北带东延），实际 ${box.max.x}`);
  // 垂向：2026-12-25 分层变体北带厚 0.32→0.12，builder 默认原顶 2.8 → 底 2.682 / 顶 2.802（应用内按房间板高2.82渲染底2.70）
  assert.ok(Math.abs(box.min.y - 2.682) < 0.01 && Math.abs(box.max.y - 2.802) < 0.01, `底面 2.682 / 原顶 2.802，实际 ${box.min.y} / ${box.max.y}`);

  const radii = { nw: 0, ne: 0, se: 0, sw: 0 };
  const fillets = { nw: 0, ne: 0, se: 0, sw: 0.15 };
  const outline = buildMixedRectangleOutline(8.0005, 1.4475, 10.9855, 2.0475, radii, fillets)!;
  assert.ok(outline, '仅 SW 阴角的轮廓应能建出');
  // SW 阴角（默认方向）保留
  assert.ok(hasPoint(outline, 8.1505, 2.0475), 'SW 阴角南缘切点 (8.1505,2.0475) 仍在');
  assert.ok(hasPoint(outline, 8.0005, 2.1975), 'SW 阴角西缘切点 (8.0005,2.1975) 仍在');
  // SE 角正交收头：南缘到 (10.9855,2.0475) 直接成角，不再有 x>10.8355 且 z>2.0475 的弧采样
  assert.ok(hasPoint(outline, 10.9855, 2.0475), 'SE 正交角点 (10.9855,2.0475) 应在轮廓上');
  const seArcPts = outline.filter((p) => p.x > 10.8355 + 1e-6 && p.z > 2.0475 + 1e-6);
  assert.equal(seArcPts.length, 0, 'SE 不应再有镜像凹弧弧采样点（已改正交收头）');
});

test('镜像凹弧声明 fail-closed：非法象限 / 无凹弧的角', () => {
  const badQuadrant = { ...northBand!, concave_fillets_open: { se: 'ne' } } as never;
  assert.equal(buildCeilingZone(badQuadrant), null, 'se:ne 不是镜像弧心象限（应为 sw），必须 fail closed');
  const noFillet = { ...northBand!, concave_fillets_open: { sw: 'se' } } as never;
  assert.equal(buildCeilingZone(noFillet), null, '对没有凹弧的角声明开口象限，必须 fail closed');
  const badOutline = buildMixedRectangleOutline(7.5005, 1.4475, 10.9855, 2.0475,
    { nw: 0, ne: 0, se: 0, sw: 0 }, { nw: 0, ne: 0, se: 0.15, sw: 0.15 }, { se: 'ne' as never });
  // 直接调用只按象限存在性镜像，不做象限校验（校验在 schema/resolve 层）；此处仅确认不抛错
  assert.ok(badOutline === null || Array.isArray(badOutline), '直接调用不应抛错');
});
