import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { assertDoorLeafSize, DOOR_FRAME_THICK, doorLeafSpan, finishedDoorCut, openingAlongWall } from '../../shared/door-swing.js';
import { doorSwingGeometry } from '../../shared/penetration/envelopes.js';
import { buildFloorPlan, type PlanArc, type PlanLine, type PlanWallInput } from '../../shared/plan/floor-plan.js';
import { toDxf } from '../../shared/dxf/project-dxf.js';
import type { ResolvedOpening, ResolvedRoom, ResolvedWall, RoomLayout, SceneElement, VertexLayoutYaml } from '../../shared/types.js';

/**
 * 成品门框与完成态切口（2026-12-06 业主看图裁定）。
 * 门扇 / 门框沿墙范围仍取 doorLeafSpan；3D 墙体另取 finishedDoorCut，正常场景不再画回填 mesh。
 * 钉值按夹具现算：墙 (0,0,0)→(3,0,0)、门洞中心 x=1.5、框厚 0.05、成品门 800×2000。
 */

function byObjectId(root: THREE.Object3D): Map<string, THREE.Mesh> {
  const byId = new Map<string, THREE.Mesh>();
  root.traverse((object) => {
    if (object.userData?.objectId) byId.set(String(object.userData.objectId), object as THREE.Mesh);
  });
  return byId;
}

function buildDoor(opening: Record<string, unknown>) {
  const wall: SceneElement = {
    type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd_probe', type: 'door', x: 1.5, z: 0, ...opening } as any],
  };
  const scene = buildScene({
    rooms: [],
    walls: [{ id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);
  return byObjectId(scene.exportRoot);
}

/** 世界矩阵是 float32（实测 2e-8 量级误差），世界坐标比较容差放到 1e-6。 */
function near(actual: number, expected: number, label: string) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label} 应为 ${expected}，实际 ${actual}`);
}

/** 只量 mesh 自身几何的世界包围盒（不含门套线等子 mesh）。 */
function box(mesh: THREE.Mesh): { min: number[]; max: number[] } {
  mesh.updateWorldMatrix(true, false);
  mesh.geometry.computeBoundingBox();
  const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
  return { min: bounds.min.toArray(), max: bounds.max.toArray() };
}

function casingDetails(root: THREE.Object3D, doorId: string): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    const parentId = String(object.parent?.userData?.objectId ?? '');
    if (object.userData?.doorDetail?.startsWith('casing-')
      && (parentId === doorId || parentId.startsWith(`${doorId}:`))) found.push(object as THREE.Mesh);
  });
  return found;
}

test('合页在 end：侧框中心落在门扇两边、上框跨满切口，框深随 120mm 墙退 1mm', () => {
  const byId = buildDoor({ width: 0.98, height: 2.445, room: 'study', swing: 'inward', hinge: 'end', door_leaf_width: 0.8, door_leaf_height: 2.0 });
  const left = byId.get('d_probe:frame:left')!;
  const right = byId.get('d_probe:frame:right')!;
  const top = byId.get('d_probe:frame:top')!;
  assert.ok(left && right && top);
  near(right.position.x, 1.99, '合页侧框中心 x = 门扇合页边');
  near(left.position.x, 1.19, '锁侧框中心 x = 门扇锁边');
  // 成品门侧框只到门扇顶，上框坐在两侧框之上：三框只对接、不体积重叠（2026-12-07 独立评审发现后的口径）。
  near((left.geometry as THREE.BoxGeometry).parameters.height, 2.0, '侧框高 = 门扇高 2.0');
  assert.equal((left.geometry as THREE.BoxGeometry).parameters.height, (right.geometry as THREE.BoxGeometry).parameters.height);
  near(left.position.y, 1.0, '侧框中心 y（底齐地、顶与门扇顶齐平）');
  near(top.position.x, 1.59, '上框中心 x = 合页边与门扇远边的中点');
  near(top.position.y, 2.025, '上框 y = 门扇顶 2.0 + 半框厚');
  near((top.geometry as THREE.BoxGeometry).parameters.width, 0.9, '上框宽 = 门扇宽 + 两道框厚');
  for (const frame of [left, right, top]) near((frame.geometry as THREE.BoxGeometry).parameters.depth, 0.118, '成品门框深 = 墙厚 0.12 − 0.002');
});

test('finishedDoorCut：合页侧裁到毛坯边、锁侧外扩 50mm，顶标高落到门扇顶 + 50mm', () => {
  const source = { x1: 0, z1: 0, x2: 3, z2: 0 };
  const base = { id: 'd_cut', x: 1.5, z: 0, width: 0.98, height: 2.445, door_leaf_width: 0.8, door_leaf_height: 2.0 };
  near(finishedDoorCut(source, { ...base, swing: 'inward', hinge: 'start' })!.from, 1.01, 'start 合页侧 from');
  near(finishedDoorCut(source, { ...base, swing: 'inward', hinge: 'start' })!.to, 1.86, 'start 锁侧 to');
  near(finishedDoorCut(source, { ...base, swing: 'inward', hinge: 'start' })!.top, 2.05, '成品门顶 + 框厚');
  near(finishedDoorCut(source, { ...base, swing: 'inward', hinge: 'end' })!.from, 1.14, 'end 锁侧 from');
  near(finishedDoorCut(source, { ...base, swing: 'inward', hinge: 'end' })!.to, 1.99, 'end 合页侧 to');
  near(finishedDoorCut(source, { ...base, sill: 0.15 })!.top, 2.2, '带 sill 的切口顶');
  const plain = finishedDoorCut(source, { id: 'd_plain', x: 1.5, z: 0, width: 0.98, height: 2.445 })!;
  near(plain.from, 1.01, '无成品门字段 from');
  near(plain.to, 1.99, '无成品门字段 to');
  near(plain.top, 2.445, '无成品门字段 top');
  assert.equal(finishedDoorCut({ x1: 0, z1: 0, x2: 0, z2: 0 }, base), null, '墙零长度 → null');
});

test('d_mb 情形 0.9×2.1：切口只留下 50mm 门头与 50mm 锁侧回填，正常场景无回填 mesh', () => {
  const byId = buildDoor({ width: 0.9, height: 2.1, room: 'study', swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0 });
  near(byId.get('d_probe:frame:top')!.position.y, 2.025, '上框 y');
  assert.equal(byId.has('d_probe:header_infill'), false);
  assert.equal(byId.has('d_probe:side_infill'), false);
  const cut = finishedDoorCut({ x1: 0, z1: 0, x2: 3, z2: 0 }, { id: 'd_probe', x: 1.5, z: 0, width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start' })!;
  near(cut.from, 1.05, 'd_mb 切口 from');
  near(cut.to, 1.9, 'd_mb 切口 to');
  near(cut.top, 2.05, 'd_mb 切口 top');
});

test('带 sill 的成品门：门框底齐 sill，上框 = sill + 门扇高 + 半框厚', () => {
  const byId = buildDoor({ width: 0.9, height: 2.1, sill: 0.15, room: 'study', swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0 });
  const left = byId.get('d_probe:frame:left')!;
  const top = byId.get('d_probe:frame:top')!;
  near(box(left).min[1], 0.15, '侧框底');
  near(left.position.y, 0.15 + 2.0 / 2, '侧框中心 y');
  near(top.position.y, 0.15 + 2.0 + 0.05 / 2, '上框中心 y');
});

test('真实配置 6 樘成品门（主卫只声明门扇高）：框深随宿主墙、套线 60×20mm，侧框内侧面不撞墙切口面', () => {
  const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);
  const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());
  const scene = buildScene({ rooms: layout.rooms, walls: layout.walls, elements, furnishings: {},
  // 2026-12-09 合入客卫分支：场景里有客卫三联动门（带台阶）与壁龛，缺 plumbing / pointWalls 会 fail-closed。
  pointWalls: buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} }).pointWalls,
  plumbing: parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as any, } as any);
  const byId = byObjectId(scene.exportRoot);
  const thickness: Record<string, number> = { d_mb: 0.21, d_bnw: 0.205, d_bese: 0.2, d_study: 0.12, d_gbath: 0.115 };
  for (const id of Object.keys(thickness)) {
    const leafHeight = id === 'd_gbath' ? 2.04 : 2.1;
    const leafWidth = id === 'd_gbath' ? 0.8 : 0.85;
    const top = byId.get(`${id}:frame:top`)!;
    assert.ok(top, `${id} 应有上框`);
    near((top.geometry as THREE.BoxGeometry).parameters.width, leafWidth + 0.1, `${id} 上框宽 = 门扇宽 + 两道框厚`);
    near(top.position.y, leafHeight + 0.025, `${id} 上框 y`);
    for (const side of ['left', 'right']) {
      const jamb = byId.get(`${id}:frame:${side}`)!;
      assert.ok(jamb, `${id} 应有 ${side} 侧框`);
      near((jamb.geometry as THREE.BoxGeometry).parameters.height, leafHeight, `${id} ${side} 侧框高`);
      near(box(jamb).max[1], leafHeight, `${id} ${side} 侧框顶 = 门扇顶`);
      near(box(top).min[1], leafHeight, `${id} 上框底 = 门扇顶（与侧框只对接、不重叠）`);
    }
    for (const frame of [top, byId.get(`${id}:frame:left`)!, byId.get(`${id}:frame:right`)!]) {
      near((frame.geometry as THREE.BoxGeometry).parameters.depth, thickness[id] - 0.002, `${id} 框深随宿主墙`);
    }
    const casings = casingDetails(scene.exportRoot, id);
    assert.equal(casings.length, 6, `${id} 两侧墙各一整套竖套线 + 上套线`);
    for (const casing of casings) {
      const geometry = casing.geometry as THREE.BoxGeometry;
      near(geometry.parameters.depth, 0.02, `${id} 套线厚`);
      if (casing.userData.doorDetail === 'casing-vertical') near(geometry.parameters.width, 0.06, `${id} 竖套线宽`);
      else {
        near(geometry.parameters.width, leafWidth + 0.11, `${id} 上套线长 = 门扇宽 + 框厚 + 套线宽`);
        near(geometry.parameters.height, 0.06, `${id} 上套线宽`);
        // 2026-12-24 定版套线上沿：卧室2210、客卫2140（错70保留层级，走廊并排可读）。
        near(box(casing).max[1], id === 'd_gbath' ? 2.14 : 2.21, `${id} 上套线上沿标高`);
      }
    }

    // 合页侧始终贴毛坯洞口边，墙切口在该侧被裁齐；侧框中心移到门扇边后，
    // 其内侧面必须与切口面相距半框厚 25mm，不能再共面同向。
    const host = layout.walls.find((wall) => wall.openings?.some((opening) => opening.id === id))!;
    const opening = host.openings!.find((candidate) => candidate.id === id)!;
    const segments = host.segments?.length ? host.segments : [host];
    const source = segments.find((candidate) => {
      const dx = candidate.x2 - candidate.x1; const dz = candidate.z2 - candidate.z1; const len = Math.hypot(dx, dz) || 1;
      return Math.abs((opening.x - candidate.x1) * dz - (opening.z - candidate.z1) * dx) < 0.01 * len;
    }) ?? segments[0];
    const along = openingAlongWall(source, opening)!;
    const span = doorLeafSpan(source, opening)!;
    const cut = finishedDoorCut(source, opening)!;
    const hingeSide = span.hingeT < span.latchT ? 'left' : 'right';
    const hingeFrame = byId.get(`${id}:frame:${hingeSide}`)!;
    const hingeFrameT = (hingeFrame.position.x - source.x1) * along.ux + (hingeFrame.position.z - source.z1) * along.uz;
    const innerFaceT = hingeSide === 'left' ? hingeFrameT + DOOR_FRAME_THICK / 2 : hingeFrameT - DOOR_FRAME_THICK / 2;
    const cutFaceT = hingeSide === 'left' ? cut.from : cut.to;
    near(Math.abs(innerFaceT - cutFaceT), DOOR_FRAME_THICK / 2, `${id} 合页侧侧框内侧面与墙切口面相距半框厚`);
  }
  let infillCount = 0;
  scene.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0);
});

test('d_mbath 声明门扇高 2.1 后走成品门分支：框深随宿主墙、套线 60×20mm', () => {
  const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);
  const wall = layout.walls.find((candidate) => candidate.id === 'w_mbath_south')!;
  const opening = wall.openings!.find((candidate) => candidate.id === 'd_mbath')!;
  const element: SceneElement = { type: 'wall', id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, thickness: wall.thickness, line_datum: wall.line_datum, openings: wall.openings };
  const scene = buildScene({ rooms: layout.rooms, walls: [wall], elements: [element], furnishings: {} });
  const byId = byObjectId(scene.exportRoot);
  near((byId.get('d_mbath:frame:top')!.geometry as THREE.BoxGeometry).parameters.depth, wall.thickness! - 0.002, 'd_mbath 框深随宿主墙');
  near(byId.get('d_mbath:frame:top')!.position.y, 2.125, 'd_mbath 上框 y = 门扇高 + 框厚/2');
  for (const side of ['left', 'right']) {
    near((byId.get(`d_mbath:frame:${side}`)!.geometry as THREE.BoxGeometry).parameters.height, 2.1, `d_mbath ${side} 侧框高 = 门扇高`);
    near(box(byId.get(`d_mbath:frame:${side}`)!).max[1], 2.1, `d_mbath ${side} 侧框顶 = 门扇顶`);
  }
  const casings = casingDetails(scene.exportRoot, 'd_mbath');
  assert.equal(casings.length, 6);
  for (const casing of casings) {
    const geometry = casing.geometry as THREE.BoxGeometry;
    near(geometry.parameters.depth, 0.02, 'd_mbath 套线厚');
    if (casing.userData.doorDetail === 'casing-vertical') near(geometry.parameters.width, 0.06, 'd_mbath 竖套线宽');
    else near(geometry.parameters.width, 0.90, 'd_mbath 上套线长 = 毛坯宽回落 0.79 + 框厚 + 套线宽');
  }
  assert.equal(opening.door_leaf_width, undefined, '门宽待门厂按贴砖面复尺');
  assert.equal(opening.door_leaf_height, 2.1);
});

test('swing 缺省 + hinge: end：合页仍在 from 端，门框箍住门扇，切口只收锁侧 50mm', () => {
  const byId = buildDoor({ width: 0.98, height: 2.445, room: 'study', hinge: 'end', door_leaf_width: 0.8, door_leaf_height: 2.0 });
  near(byId.get('d_probe')!.position.x, 1.01, '门板铰链边');
  near(byId.get('d_probe:frame:left')!.position.x, 1.01, '合页侧框中心 = 门扇合页边');
  near(byId.get('d_probe:frame:right')!.position.x, 1.81, '锁侧框中心 = 门扇锁边');
  near(byId.get('d_probe:frame:top')!.position.x, 1.41, '上框中心');
  assert.equal(byId.has('d_probe:side_infill'), false);
  const cut = finishedDoorCut({ x1: 0, z1: 0, x2: 3, z2: 0 }, { id: 'd_probe', x: 1.5, z: 0, width: 0.98, height: 2.445, hinge: 'end', door_leaf_width: 0.8, door_leaf_height: 2.0 })!;
  near(cut.from, 1.01, 'swing 缺省切口 from');
  near(cut.to, 1.86, 'swing 缺省切口 to');
});

test('doorLeafSpan：合页贴毛坯洞口边、门扇伸向洞内另一边；swing 缺省时 hinge 标志不改合页位置', () => {
  const source = { x1: 0, z1: 0, x2: 3, z2: 0 };
  const base = { id: 'd_span', x: 1.5, z: 0, width: 0.98, height: 2.445, door_leaf_width: 0.8, door_leaf_height: 2.0 };
  const start = doorLeafSpan(source, { ...base, swing: 'inward', hinge: 'start' })!;
  near(start.hingeT, 1.01, 'hinge start：合页边');
  near(start.latchT, 1.81, 'hinge start：锁边');
  near(start.leafWidth, 0.8, '门扇宽 = 成品门宽');
  const end = doorLeafSpan(source, { ...base, swing: 'outward', hinge: 'end' })!;
  near(end.hingeT, 1.99, 'hinge end：合页边');
  near(end.latchT, 1.19, 'hinge end：锁边');
  const undeclared = doorLeafSpan(source, { ...base, hinge: 'end' })!;
  near(undeclared.hingeT, 1.01, 'swing 缺省：合页仍在 from 端');
  near(undeclared.latchT, 1.81, 'swing 缺省：门扇伸向 to 端');
  near(doorLeafSpan(source, { ...base, door_leaf_width: undefined })!.leafWidth, 0.98, '无成品门字段 = 毛坯洞宽');
  assert.equal(doorLeafSpan({ x1: 0, z1: 0, x2: 0, z2: 0 }, base), null, '墙零长度 → null');
});

test('平面图门扇线与开启弧按成品门宽画，弧收到锁边（门框处），不再画到毛坯洞口边', () => {
  const rooms: RoomLayout[] = [{ id: 'r', name: '房', x: 2.06, z: 1.56, width: 4.12, depth: 3.12, height: 2.8, type: 'private', area: 12 }];
  const wall: PlanWallInput = {
    id: 'w', thickness: 0.12, line_datum: 'centerline', x1: 0, z1: 3.12, x2: 4.12, z2: 3.12,
    openings: [{ id: 'd_plan', type: 'door', x: 2.0, z: 3.12, width: 0.98, height: 2.445, swing: 'inward', hinge: 'end', room: 'r', door_leaf_width: 0.8, door_leaf_height: 2.0 }],
  };
  const result = buildFloorPlan({ walls: [wall], sceneElements: [], rooms });
  assert.deepEqual(result.errors, []);
  const leaf = result.primitives.find((p): p is PlanLine => p.kind === 'line' && p.layer === 'door')!;
  const arc = result.primitives.find((p): p is PlanArc => p.kind === 'arc' && p.layer === 'door')!;
  assert.ok(leaf && arc, '应有门扇线与弧');
  const close = (actual: number, expected: number, label: string) => assert.ok(Math.abs(actual - expected) <= 0.011, `${label} 应为 ${expected}，实际 ${actual}`);
  const [hx, hy] = toDxf(2.49, 3.12);
  const [lx, ly] = toDxf(1.69, 3.12);
  close(leaf.x1, hx, '门扇线铰链端 x'); close(leaf.y1, hy, '门扇线铰链端 y');
  close(Math.hypot(leaf.x2 - leaf.x1, leaf.y2 - leaf.y1), 800, '门扇线长 = 成品门宽');
  close(arc.cx, hx, '弧心 x = 合页'); close(arc.cy, hy, '弧心 y = 合页');
  close(arc.r, 800, '弧半径 = 成品门宽（修前按毛坯洞宽 980）');
  const endRad = (arc.endDeg * Math.PI) / 180;
  close(arc.cx + arc.r * Math.cos(endRad), lx, '弧终点 x = 锁边');
  close(arc.cy + arc.r * Math.sin(endRad), ly, '弧终点 y = 锁边');
});

test('door_leaf_* 校验（fail-closed）：装不进毛坯洞口 / 非有限正数 / 写在非 door 类型上，一律拒绝', () => {
  const ok = { id: 'd_ok', type: 'door', width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0 };
  assert.doesNotThrow(() => assertDoorLeafSize(ok));
  assert.doesNotThrow(() => assertDoorLeafSize({ ...ok, door_leaf_width: 0.9 }), '等于毛坯洞口 = 无回填，合法');
  assert.doesNotThrow(() => assertDoorLeafSize({ id: 'd_plain', type: 'door', width: 0.9, height: 2.1 }), '没有成品门字段 = 不校验');
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_width: 0.95 }), /Opening d_ok: door_leaf_width 0\.95 exceeds the rough opening \(0\.9\)/);
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_height: 2.2 }), /Opening d_ok: door_leaf_height 2\.2 exceeds the rough opening \(2\.1\)/);
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_width: Number.NaN }), /door_leaf_width must be a finite positive number/);
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_width: 0 }), /door_leaf_width must be a finite positive number/);
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_height: -2 }), /door_leaf_height must be a finite positive number/);
  assert.throws(() => assertDoorLeafSize({ ...ok, door_leaf_width: '0.8' as unknown as number }), /door_leaf_width must be a finite positive number/);
  assert.throws(() => assertDoorLeafSize({ ...ok, type: 'window' }), /only apply to type door \(got window\)/);
});

/** 一间 4m × 3m 房的原始布局，北墙带一个门洞（openings 可覆盖）。 */
function rawLayout(opening: Record<string, unknown>): VertexLayoutYaml {
  const face = { height: 3.0, thickness: 0.12, line_datum: 'centerline' as const };
  return {
    version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
    vertices: [{ id: 'v1', x: 0, z: 0 }, { id: 'v2', x: 4, z: 0 }, { id: 'v3', x: 4, z: 3 }, { id: 'v4', x: 0, z: 3 }],
    rooms: [{ id: 'test_room', name: 'Test', boundary: ['v1', 'v2', 'v3', 'v4'], height: 3.0, type: 'private' }],
    walls: [
      { id: 'w_north', from: 'v1', to: 'v2', ...face, openings: [{ id: 'd_probe', type: 'door', wall: 'w_north', anchor: 'v1', offset: 2, width: 0.98, height: 2.445, ...opening }] },
      { id: 'w_east', from: 'v2', to: 'v3', ...face },
      { id: 'w_south', from: 'v3', to: 'v4', ...face },
      { id: 'w_west', from: 'v4', to: 'v1', ...face },
    ],
  } as VertexLayoutYaml;
}

test('resolveLayout 对 door_leaf_* fail-closed：合法值原样透传，非法值解析即抛错', () => {
  const ok = resolveLayout(rawLayout({ door_leaf_width: 0.8, door_leaf_height: 2.0 }));
  const opening = ok.walls.find((wall) => wall.id === 'w_north')!.openings![0];
  near(opening.door_leaf_width!, 0.8, 'door_leaf_width 透传');
  near(opening.door_leaf_height!, 2.0, 'door_leaf_height 透传');
  assert.throws(() => resolveLayout(rawLayout({ door_leaf_width: 1.2 })), /Opening d_probe: door_leaf_width 1\.2 exceeds the rough opening \(0\.98\)/);
  assert.throws(() => resolveLayout(rawLayout({ door_leaf_height: Number.NaN })), /Opening d_probe: door_leaf_height must be a finite positive number/);
  assert.throws(() => resolveLayout(rawLayout({ type: 'window', door_leaf_width: 0.8 })), /Opening d_probe: door_leaf_width\/door_leaf_height only apply to type door \(got window\)/);
});

test('穿墙核查的门扇包络按成品门宽：合页贴毛坯洞口边，关闭态径向指向锁边', () => {
  const wall = { id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline', openings: [] } as unknown as ResolvedWall;
  const opening = {
    id: 'd_env', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445, swing: 'inward', hinge: 'end', room: 'study',
    door_leaf_width: 0.8, door_leaf_height: 2.0,
  } as ResolvedOpening;
  const rooms = [{ id: 'study', name: '书房', x: 1.5, z: 2, width: 3, depth: 4, height: 2.9, type: 'private' }] as unknown as ResolvedRoom[];
  const geometry = doorSwingGeometry(wall, opening, rooms)!;
  assert.ok(geometry, '已声明 swing 与 hinge，应解出包络');
  near(geometry.hinge.x, 1.99, '合页贴 to 端毛坯洞口边');
  near(geometry.leafLength, 0.8, '叶长 = 成品门宽');
  near(geometry.height, 2.0, '叶高 = 成品门高');
  near(geometry.closedDir.x, -1, '关闭态径向 x：自合页指向锁边（from 端）');
  near(geometry.closedDir.z, 0, '关闭态径向 z');
  near(geometry.hinge.x + geometry.closedDir.x * geometry.leafLength, 1.19, '锁边 = 合页 − 成品门宽（毛坯洞口 from 端边在 1.01）');
  near(geometry.openDir.x, 0, '开启态径向 x');
  near(geometry.openDir.z, 1, '开启态径向 z：指向 opening.room 一侧');
});
