import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import test from 'node:test';
import * as THREE from 'three';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

/**
 * 成品门扇 800×2000 + 门头/侧边回填（2026-12-04）：
 * 原始洞口 width/height（量房事实）不动，door_leaf_* 是成品门扇，渲染层补 door_infill。
 */

function sceneWith(overrides: Record<string, unknown> = {}) {
  const opening = {
    id: 'd_probe', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445,
    room: 'study', swing: 'inward', hinge: 'end', ...overrides,
  } as any;
  const wall: SceneElement = { type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline', openings: [opening] };
  const result = buildScene({
    rooms: [],
    walls: [{ id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);
  const byId = new Map<string, THREE.Mesh>();
  result.exportRoot.traverse((o: any) => { if (o.userData?.objectId) byId.set(o.userData.objectId, o as THREE.Mesh); });
  return { result, byId };
}

test('成品门字段存在：门扇=800×2000，门头与侧边回填 mesh 尺寸逐值正确', () => {
  const { byId } = sceneWith({ door_leaf_width: 0.8, door_leaf_height: 2.0 });
  const panel = byId.get('d_probe')!;
  const pg = panel.geometry as THREE.BoxGeometry;
  assert.ok(Math.abs(pg.parameters.width - 0.8) < 1e-6 && Math.abs(pg.parameters.height - 2.0) < 1e-6,
    `门扇应 800×2000，实际 ${pg.parameters.width}×${pg.parameters.height}`);

  const header = byId.get('d_probe:header_infill')!;
  const side = byId.get('d_probe:side_infill')!;
  const hg = header.geometry as THREE.BoxGeometry;
  const sg = side.geometry as THREE.BoxGeometry;
  assert.ok(Math.abs(hg.parameters.width - 0.98) < 1e-6, '门头回填宽 = 原始洞宽 0.98');
  assert.ok(Math.abs(hg.parameters.height - 0.445) < 1e-6, `门头回填高 = 2.445−2.0 = 0.445，实际 ${hg.parameters.height}`);
  assert.ok(Math.abs(sg.parameters.width - 0.18) < 1e-6, `侧边回填宽 = 0.98−0.8 = 0.18，实际 ${sg.parameters.width}`);
  assert.ok(Math.abs(sg.parameters.height - 2.0) < 1e-6, '侧边回填高 = 成品门高 2.0');
  assert.equal(header.userData.type, 'door_infill');
  assert.equal(side.userData.type, 'door_infill');
  assert.equal(header.userData.infill, true);
  // 回填深度必须 = 宿主墙厚（0.12），不能是门框深 0.15——否则薄墙凸出墙面不好看。
  assert.ok(Math.abs(hg.parameters.depth - 0.12) < 1e-6, `门头回填深应=墙厚 0.12，实际 ${hg.parameters.depth}`);
  assert.ok(Math.abs(sg.parameters.depth - 0.12) < 1e-6, `侧边回填深应=墙厚 0.12，实际 ${sg.parameters.depth}`);
});

test('成品门字段缺省：门扇=原始洞口，不生成回填', () => {
  const { byId } = sceneWith();
  const panel = byId.get('d_probe')!;
  const pg = panel.geometry as THREE.BoxGeometry;
  assert.ok(Math.abs(pg.parameters.width - 0.98) < 1e-6 && Math.abs(pg.parameters.height - 2.445) < 1e-6);
  assert.equal(byId.has('d_probe:header_infill'), false, '缺省不生成门头回填');
  assert.equal(byId.has('d_probe:side_infill'), false, '缺省不生成侧边回填');
});

test('原始洞口只回填门头不回填侧边（d_mb 情形：洞宽 0.9）', () => {
  const { byId } = sceneWith({ width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0 });
  const header = byId.get('d_probe:header_infill')!;
  const side = byId.get('d_probe:side_infill')!;
  assert.ok(Math.abs((header.geometry as THREE.BoxGeometry).parameters.height - 0.1) < 1e-6);
  assert.ok(Math.abs((side.geometry as THREE.BoxGeometry).parameters.width - 0.1) < 1e-6);
});

test('5 扇成品门配置一致：door_leaf_* 落齐、原始洞口未被改', () => {
  const mg: any = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
  const expected: Record<string, { width: number; height: number }> = {
    d_mb: { width: 0.9, height: 2.1 },
    d_bnw: { width: 0.98, height: 2.445 },
    d_bese: { width: 0.885, height: 2.465 },
    d_study: { width: 0.9, height: 2.445 },
    d_gbath: { width: 0.865, height: 2.445 },
  };
  const found = new Map<string, any>();
  for (const w of mg.walls ?? []) for (const op of w.openings ?? []) found.set(op.id, op);
  for (const [id, dims] of Object.entries(expected)) {
    const op = found.get(id);
    assert.ok(op, `${id} 应存在`);
    assert.equal(op.door_leaf_width, 0.8, `${id} door_leaf_width`);
    assert.equal(op.door_leaf_height, 2.0, `${id} door_leaf_height`);
    assert.equal(op.width, dims.width, `${id} 原始洞宽未被改`);
    assert.equal(op.height, dims.height, `${id} 原始洞高未被改`);
  }
  const mbath = found.get('d_mbath');
  assert.equal(mbath.door_leaf_width, undefined, 'd_mbath 本轮不纳入，无成品门字段');
});
