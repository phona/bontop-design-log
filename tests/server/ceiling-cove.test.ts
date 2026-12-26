import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCeilingZone, buildMixedRectangleOutline } from '../../shared/render/CeilingZoneBuilder.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';

/**
 * DEC-2026-10-08-R05 垂面弧全拆 + 2026-12-26 框实体重构第 1 步：
 * 餐厅旧分区/台阶段/弧条实体退役为框实体，弧是轮廓转弯。
 * 只断言规则（无 cove、框不混旧声明、渲染无 cove mesh），不钉数值对象；
 * 旧版钉死的分区坐标在分支 HEAD 已与 config 不符，随迁移一并退役。
 */

const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const frame = zones.find((zone) => zone.frame);
const foyer = zones.find((zone) => zone.id === 'ceiling_entry_foyer');

const covesOf = (group: NonNullable<ReturnType<typeof buildCeilingZone>>) =>
  group.children.filter((child) => child.userData.part === 'cove');

test('R05: 全屋无 cove 声明，餐厅为框实体且不混旧弧声明', () => {
  for (const zone of zones) {
    assert.equal(zone.cove_fillets, undefined, `${zone.id} 不应声明 cove（R05 全拆）`);
  }
  assert.ok(frame, '应存在框实体分区');
  assert.equal(frame?.concave_fillets, undefined);
  assert.equal(frame?.arc_strip, undefined);
  assert.equal(frame?.corner_radius, undefined);
  // 东北/东南弧填料归框带体，玄关区回纯矩形（无凹弧补丁）
  assert.equal(foyer?.concave_fillets, undefined);
  assert.equal(foyer?.concave_fillets_open, undefined);
});

test('R05: 框与玄关渲染均无 cove mesh，立面与平顶硬相交', () => {
  for (const zone of [frame!, foyer!]) {
    const group = buildCeilingZone(zone as never);
    assert.ok(group, `${zone.id} 应生成几何`);
    assert.equal(covesOf(group!).length, 0, `${zone.id} 不应有 cove mesh`);
  }
});

test('镜像凹弧声明 fail-closed：非法象限 / 无凹弧的角（合成夹具）', () => {
  const synthetic = {
    id: 'synthetic_band', room: 'living_dining', type: 'drop',
    thickness: 0.22, area: [0, 0, 3, 1] as [number, number, number, number],
    concave_fillets: { sw: 0.2 },
  };
  assert.equal(buildCeilingZone({ ...synthetic, concave_fillets_open: { se: 'ne' } } as never), null,
    'se:ne 不是镜像弧心象限（应为 sw），必须 fail closed');
  assert.equal(buildCeilingZone({ ...synthetic, concave_fillets_open: { sw: 'se' } } as never), null,
    '对没有凹弧的角声明开口象限，必须 fail closed');
  const badOutline = buildMixedRectangleOutline(0, 0, 3, 1,
    { nw: 0, ne: 0, se: 0, sw: 0 }, { nw: 0, ne: 0, se: 0.15, sw: 0.15 }, { se: 'ne' as never });
  assert.ok(badOutline === null || Array.isArray(badOutline), '直接调用不应抛错');
});
