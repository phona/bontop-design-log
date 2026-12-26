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

test('ceiling.yaml: corridor/foyer 分区存在且共边关系成立（规则断言，不钉矩形）', () => {
  const byId = new Map(entries.map((e) => [e.id, e]));
  // 2026-12-26 钉值改规则：矩形坐标随墙线/走廊净宽修正漂移，守的是共边与进深关系——
  // 主走廊两段南缘与书房边吊北缘共边（无缝无叠）、书房边吊进深 0.60（业主裁定）、
  // 主走廊西/东段共竖边、玄关平顶存在。四区均为 drop 且厚度为正。
  const ids = ['ceiling_main_corridor', 'ceiling_main_corridor_east', 'ceiling_corridor', 'ceiling_entry_foyer'];
  for (const id of ids) {
    const e = byId.get(id);
    assert.ok(e, `missing ceiling entry ${id}`);
    assert.equal(e.type, 'drop');
    assert.ok(e.area && e.area.length === 4, `${id} 必须声明 area`);
    assert.ok((e.thickness ?? 0) > 0, `${id} thickness 必须为正`);
  }
  const west = byId.get('ceiling_main_corridor')!.area!;
  const east = byId.get('ceiling_main_corridor_east')!.area!;
  const study = byId.get('ceiling_corridor')!.area!;
  assert.ok(Math.abs(west[3] - study[1]) < 1e-9, '主走廊西段南缘与书房边吊北缘共边');
  assert.ok(Math.abs(east[3] - study[1]) < 1e-9, '主走廊东段南缘与书房边吊北缘共边');
  assert.ok(Math.abs(west[2] - east[0]) < 1e-9, '主走廊西/东段共竖边');
  assert.ok(Math.abs((study[3] - study[1]) - 0.6) < 1e-9, '书房边吊进深 0.60m（业主裁定）');
  assert.ok(Math.abs(west[0] - study[0]) < 1e-9, '主走廊西段与书房边吊西缘齐平');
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
