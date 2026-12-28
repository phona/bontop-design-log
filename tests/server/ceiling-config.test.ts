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
  bay?: {
    ports: Array<{ terminal: string; size: [number, number] }>;
    openings: Array<{ terminal: string; anchor_offset: [number, number]; extend: [number, number, number, number] }>;
  };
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
  // 主走廊两段南缘与书房局部盒北缘共边（无缝无叠）、局部盒长1.1976×深0.62
  // （2026-12-26局部盒定版按北移墙线对齐）、主走廊西/东段共竖边、玄关平顶存在。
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
  assert.ok(Math.abs((study[3] - study[1]) - 0.62) < 1e-9, '书房局部盒进深 0.62m（定版）');
  assert.ok(Math.abs((study[2] - study[0]) - 1.1976) < 1e-9, '书房局部盒长 1.1976m（定版）');
  assert.ok(Math.abs(study[0] - 6.0654) < 1e-9, '局部盒西面与北柜东脸 x6.0654 共面');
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

test('儿童房回风面板东边距避让：开孔1000x185且东边距>=50mm，功能605居中+盲段197.5x2（2026-12-28 双出风面板）', () => {
  const child = entries.find((e) => e.id === 'ceiling_child_ac')!;
  const port = child.bay!.ports.find((p) => p.terminal === 'return_child')!;
  const opening = child.bay!.openings.find((o) => o.terminal === 'return_child')!;
  const width = port.size[0] + opening.extend[0] + opening.extend[1];
  const depth = port.size[1] + opening.extend[2] + opening.extend[3];
  assert.ok(Math.abs(width - 1.0) < 1e-9 && Math.abs(depth - 0.185) < 1e-9, '回风工程面板 1000x185（手册 22-42 档 B/E≥1000、回风条≥185；旧维修口 1100x300 随双出风面板改版删除）');
  const eastEdge = child.area![0] + opening.anchor_offset[0] + width / 2;
  const eastMargin = child.area![2] - eastEdge;
  assert.ok(eastMargin >= 0.05, `东边距 ${(eastMargin * 1000).toFixed(1)}mm 必须 >=50mm（旧54.9口径随改版为50.4）`);
  // 回风功能口东缘距开孔东缘（盖板边框）同样 >=50mm，两头平衡不靠挤一头。
  assert.ok(opening.extend[1] >= 0.05, '回风东扩展（盲段197.5）>=50mm');
});
