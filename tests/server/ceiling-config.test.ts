import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { VALID_CEILING_TYPES } from '../../server/config-loader.js';
import { CeilingZoneSchema } from '../../shared/project-render-facts-schema.js';

interface CeilingEntry {
  id: string;
  room: string;
  type: string;
  thickness?: number;
  area?: [number, number, number, number];
}

const entries = parseYaml(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')) as CeilingEntry[];

test('ceiling.yaml: every entry type is in VALID_CEILING_TYPES', () => {
  for (const e of entries) {
    assert.ok(
      (VALID_CEILING_TYPES as readonly string[]).includes(e.type),
      `ceiling/${e.id}: unknown type "${e.type}"`,
    );
  }
});

test('ceiling.yaml: corridor/foyer gap entries exist with matching floor_region areas', () => {
  const byId = new Map(entries.map((e) => [e.id, e]));
  // 2026-11-27 量房回填：矩形随实测几何改（x 4.20→4.16、z 5.55→5.455、门厅西缘 10.80→11.11、
  // 客卫南缘 4.155→4.04）；厚度不再是统一 0.30，而是实测板底高 − 2.50m 完成面：
  // 主走廊 2.898−2.50=0.398、书房北缘 2.909−2.50=0.409、门厅板底约 2.90−2.50=0.40。
  // 2026-11-30 阶段 2 几何重标（B6）：矩形随新墙线再改——
  // 主走廊西缘/南缘 4.16→4.2654、3.75→4.0525、东缘 5.69→5.7504（客卫西墙中线 X=5390）；
  // 走廊东段北缘 4.04→4.0975（客卫门墙中线 Z=5222.5）、东缘 7.15→7.4005（客卫东墙中线 X=7040）；
  // ceiling_corridor 北缘 5.455→5.51（书房/走廊分界）、东缘 7.15→7.263（w_st_east 中线 X=6902.5）；
  // 门厅西缘 11.11→11.6054、南缘 3.00→2.155、东缘 12.77→12.8855、北缘 4.155→4.267。
  // 矩形与 floor-zones.yaml 对应 floor_region 一致（厚度三项均不变）。2026-12-04 门厅吊顶曾一度西扩至柱线，同日业主改口字东边带方案，平顶扩张撤销——门厅吊顶重新与 entry_foyer_floor 同矩形。
  const expected: Record<string, { area: [number, number, number, number]; thickness: number }> = {
    // 2026-11-28 业主裁定 B2：走廊吊顶拆分——西段保留（x 至 5.69），东段另立
    // ceiling_main_corridor_east（北缘收到客卫门口墙 z=4.04），去与客卫吊顶的重叠
    // 0.4234㎡；两段与 floor-zones.yaml 的 L 形 main_corridor_floor 拆分一致
    //（东段条带 z[3.75,4.04]×x[5.69,7.15] 在地面侧属客卫 footprint，不另计）。
    ceiling_main_corridor: { area: [4.2654, 4.0525, 5.7504, 5.51], thickness: 0.398 },
    ceiling_main_corridor_east: { area: [5.7504, 4.0975, 7.4005, 5.51], thickness: 0.398 },
    // 2026-08-26：父母房走廊吊顶收窄为衣柜深度边吊（z 5.55–6.45），z[6.45,7.8] 走廊地面由 study 房间基础顶面覆盖
    ceiling_corridor: { area: [4.2654, 5.51, 7.263, 6.11], thickness: 0.409 }, // 2026-12-22 业主裁定边吊进深 0.60m
    ceiling_entry_foyer: { area: [11.06, 2.0475, 12.8855, 4.30], thickness: 0.30 }, // 2026-12-25 分层吊顶变体：玄关平顶底 2.50→2.60，厚 0.40→0.30；同日体验方案西缘 10.8655→11.06（42 机底面板西缘齐平、北带东缘延到 11.06）；2026-12-23 西缘拉到墙西完成面与北带东缘齐平；2026-12-16 业主裁定补餐厅高顶东北/东南内角 R100：北缘对齐餐厅北带南缘、南缘对齐设备带北缘（与 entry_foyer_floor 地面分区不再同矩形，已知并存差异）；R01 重算；2026-12-04 最终裁定：撤销口字东边带，恢复平顶西扩到柱线 x=10.9855，与餐厅北带连成连续 2.50 平顶；2026-12-07 业主裁定拉平到厨房东墙外皮 x=10.8655（标高不动）
  };
  for (const [id, want] of Object.entries(expected)) {
    const e = byId.get(id);
    assert.ok(e, `missing ceiling entry ${id}`);
    assert.equal(e.type, 'drop');
    assert.equal(e.thickness, want.thickness);
    assert.deepEqual(e.area, want.area);
  }
});

test('ceiling corner_radii accepts a partial set of known corners and rejects unknown keys', () => {
  const partialCorners = CeilingZoneSchema.safeParse({
    id: 'ceiling_test', room: 'living', type: 'drop', corner_radii: { nw: 0.4, se: 0.2 },
  });
  assert.equal(partialCorners.success, true);

  const typoCorner = CeilingZoneSchema.safeParse({
    id: 'ceiling_test', room: 'living', type: 'drop', corner_radii: { north_west: 0.4 },
  });
  assert.equal(typoCorner.success, false);
});
