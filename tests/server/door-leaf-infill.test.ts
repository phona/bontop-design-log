import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import test from 'node:test';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import * as THREE from 'three';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { SceneElement } from '../../shared/types.js';

/**
 * 成品门 800×2000 的完成态墙体（2026-12-06 业主看图裁定）：
 * 毛坯洞口 width/height 不动；3D 墙按 finishedDoorCut 切，原回填位置成为连续墙体，
 * 正常场景不再生成 door_infill mesh。拆改层的回填幽灵体另由 renovation-inspection 测试钉断。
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

function worldBox(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateWorldMatrix(true, false);
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
}

function near(actual: number, expected: number, label: string) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label} 应为 ${expected}，实际 ${actual}`);
}

function assertBox(mesh: THREE.Mesh, min: number[], max: number[], label: string) {
  const box = worldBox(mesh);
  for (let axis = 0; axis < 3; axis++) {
    near(box.min.getComponent(axis), min[axis], `${label} min[${axis}]`);
    near(box.max.getComponent(axis), max[axis], `${label} max[${axis}]`);
  }
}

test('成品门字段存在：门扇 800×2000，正常场景无回填网格，墙实体补到成品门框切口', () => {
  const { result, byId } = sceneWith({ door_leaf_width: 0.8, door_leaf_height: 2.0 });
  const panel = byId.get('d_probe')!;
  const pg = panel.geometry as THREE.BoxGeometry;
  near(pg.parameters.width, 0.8, '门扇宽');
  near(pg.parameters.height, 2.0, '门扇高');
  near(pg.parameters.depth, 0.04, '门扇厚');

  // 毛坯洞口 1.01..1.99；合页在 end，门扇 1.19..1.99，成品门框切口 1.14..1.99、顶 2.05。
  // 原锁侧回填 1.01..1.14 与门头 2.05..2.445 都由墙实体连续补实；门头也进 wallMeshes（第 3 块），
  // 墙面换漆 / 换材质才会覆盖它（2026-12-07 独立评审发现）。
  const walls = result.index.wallMeshes;
  assert.equal(walls.length, 3);
  assertBox(walls[0], [0, 0, -0.06], [1.14, 2.9, 0.06], '锁侧连续墙');
  assertBox(walls[1], [1.99, 0, -0.06], [3, 2.9, 0.06], '合页侧墙');
  const lintel = byId.get('w_probe:d_probe:lintel')!;
  assert.ok(lintel, '门头回填位置应有墙实体');
  assertBox(lintel, [1.14, 2.05, -0.06], [1.99, 2.9, 0.06], '门头连续墙');
  assert.equal(lintel.userData.type, 'wall', '成品门门头按墙面板出网');
  assert.equal(walls[2], lintel, '成品门门头在 wallMeshes 里');
  assert.equal((result.index.lintels.get('w_probe') ?? []).length, 0, '成品门门头不再走 lintel 索引');

  let infillCount = 0;
  result.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0, '正常场景不得再有 door_infill mesh');
  assert.equal(byId.has('d_probe:header_infill'), false);
  assert.equal(byId.has('d_probe:side_infill'), false);
});

test('成品门字段缺省：门扇与墙体仍按毛坯洞口，外观口径不变', () => {
  const { result, byId } = sceneWith();
  const pg = (byId.get('d_probe')!.geometry as THREE.BoxGeometry);
  near(pg.parameters.width, 0.98, '缺省门扇宽');
  near(pg.parameters.height, 2.445, '缺省门扇高');
  assert.equal(result.index.wallMeshes.length, 2);
  assertBox(result.index.wallMeshes[0], [0, 0, -0.06], [1.01, 2.9, 0.06], '缺省锁侧墙');
  assertBox(result.index.wallMeshes[1], [1.99, 0, -0.06], [3, 2.9, 0.06], '缺省合页侧墙');
  assertBox(byId.get('w_probe:d_probe:lintel')!, [1.01, 2.445, -0.06], [1.99, 2.9, 0.06], '缺省门头过梁');
  // 未声明成品门的门：门头仍是 lintel 类型、不进 wallMeshes，行为不变。
  assert.equal(byId.get('w_probe:d_probe:lintel')!.userData.type, 'lintel', '缺省门头仍是过梁类型');
  assert.equal(result.index.wallMeshes.includes(byId.get('w_probe:d_probe:lintel')!), false);
  assert.equal((result.index.lintels.get('w_probe') ?? []).length, 1, '缺省门头在 lintel 索引里');
  assert.equal(byId.has('d_probe:header_infill'), false);
  assert.equal(byId.has('d_probe:side_infill'), false);
});

test('d_mb 情形 0.9×2.1 毛坯洞：切口 1.10..1.95、顶 2.05，侧边与门头各有 50mm 墙', () => {
  const { result, byId } = sceneWith({ width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0 });
  assert.equal(result.index.wallMeshes.length, 3);
  assertBox(result.index.wallMeshes[0], [0, 0, -0.06], [1.1, 2.9, 0.06], 'd_mb 锁侧墙');
  assertBox(result.index.wallMeshes[1], [1.95, 0, -0.06], [3, 2.9, 0.06], 'd_mb 合页侧墙');
  assert.equal(result.index.wallMeshes[2], byId.get('w_probe:d_probe:lintel'), 'd_mb 门头墙在 wallMeshes 里');
  assertBox(byId.get('w_probe:d_probe:lintel')!, [1.1, 2.05, -0.06], [1.95, 2.9, 0.06], 'd_mb 门头墙');
  let infillCount = 0;
  result.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0);
});

test('6 樘成品门配置一致（主卫只有门扇高）：door_leaf_* 落齐、原始洞口未被改、正常场景无 door_infill', () => {
  const mg: any = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
  const expected: Record<string, { width: number; height: number }> = {
    d_mb: { width: 0.9, height: 2.3 },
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
    // 2026-12-24 全标准尺寸定版：卧室四樘美心N576造型槽线#TSF1581暖象牙白850×2100、客卫美心K400合金油砂800×2040。
    assert.equal(op.door_leaf_width, id === 'd_gbath' ? 0.8 : 0.85, `${id} door_leaf_width`);
    assert.equal(op.door_leaf_height, id === 'd_gbath' ? 2.04 : 2.1, `${id} door_leaf_height`);
    assert.equal(op.door_style, id === 'd_gbath' ? 'alloy_frosted_glass' : 'n576_grooved_warm_ivory', `${id} door_style`);
    assert.equal(op.width, dims.width, `${id} 原始洞宽未被改`);
    assert.equal(op.height, dims.height, `${id} 原始洞高未被改`);
  }
  const mbath = found.get('d_mbath');
  assert.equal(mbath.door_leaf_width, undefined, 'd_mbath 门宽待门厂按贴砖面复尺，不声明成品门宽');
  assert.equal(mbath.door_leaf_height, 2.1, 'd_mbath 门扇高 2.1（2026-12-14 裁定，2026-12-24 标准尺寸定版不变）');
  assert.equal(mbath.door_style, 'folding_37', 'd_mbath 三七折叠黑框油砂不变');

  const layout = resolveLayout(mg);
  const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());
  const scene = buildScene({ rooms: layout.rooms, walls: layout.walls, elements, furnishings: {},
  // 2026-12-09 合入客卫分支：场景里有客卫三联动门（带台阶）与壁龛，缺 plumbing / pointWalls 会 fail-closed。
  pointWalls: buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} }).pointWalls,
  plumbing: parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as any, } as any);
  let infillCount = 0;
  scene.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0);
});

test('涂料区按完成态切口扣除：原锁侧与门头回填位置保持连续漆面', () => {
  const opening = { id: 'd_probe', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445, room: 'study', swing: 'inward', hinge: 'end', door_leaf_width: 0.8, door_leaf_height: 2.0 } as any;
  const wall: SceneElement = {
    type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline', openings: [opening],
    finish: { paint_bands: [{ id: 'paint_probe', room: 'study', along: [0, 3], height: 2.8 }] },
  };
  const result = buildScene({
    rooms: [{ id: 'study', name: '书房', x: 1.5, z: 1, width: 3, depth: 2, height: 2.9, type: 'private' }],
    walls: [{ id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline', openings: [opening] }],
    elements: [wall],
    furnishings: {},
  } as any);
  assert.deepEqual(result.report.unsupported, []);
  const paint: THREE.Mesh[] = [];
  result.exportRoot.traverse((object) => { if (object.userData?.type === 'paint_region') paint.push(object as THREE.Mesh); });
  assert.equal(paint.length, 3, '完成态切口应拆出左墙 + 右墙 + 门头漆面');
  const boxes = paint.map(worldBox).sort((a, b) => a.min.y - b.min.y || a.min.x - b.min.x);
  near(boxes[0].min.x, 0, '左漆面 minX');
  near(boxes[0].max.x, 1.14, '左漆面覆盖原锁侧回填到切口');
  near(boxes[0].min.y, 0, '左漆面 minY');
  near(boxes[0].max.y, 2.05, '左漆面 maxY');
  near(boxes[1].min.x, 1.99, '右漆面 minX');
  near(boxes[1].max.x, 3, '右漆面 maxX');
  near(boxes[1].min.y, 0, '右漆面 minY');
  near(boxes[1].max.y, 2.05, '右漆面 maxY');
  near(boxes[2].min.x, 0, '门头漆面 minX');
  near(boxes[2].max.x, 3, '门头漆面 maxX');
  near(boxes[2].min.y, 2.05, '门头漆面从成品门框顶开始');
  near(boxes[2].max.y, 2.8, '门头漆面 maxY');
});
