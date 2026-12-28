import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHvacBuilderSources, buildHvacEntityDescriptors } from './HvacBuilder.js';
import { buildHvacGeometry } from './HvacGeometryBuilder.js';
import type { HvacDiagram, ProjectRenderFactsProjection } from '../types.js';
import * as THREE from 'three';
import {
  WHITE_LINEAR_LOUVER_FRAME,
  WHITE_LINEAR_LOUVER_FRAME_DEPTH,
  WHITE_LINEAR_LOUVER_GAP,
  WHITE_LINEAR_LOUVER_SHADOW_COLOR,
  WHITE_LINEAR_LOUVER_SLAT_DEPTH,
  whiteLinearLouverSlatArea,
  whiteLinearSlatCount,
} from '../hvac-louver.js';

const diagram: HvacDiagram = {
  anchors: [
    { id: 'outdoor', status: 'confirmed', system: 'refrigerant', ref: { source: 'outdoor', id: 'outdoor_a2' } },
    { id: 'indoor', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_living' } },
    { id: 'inferred', status: 'inferred', system: 'refrigerant', position: { x: 0, y: 0, z: 0 }, reason: '待确认' },
  ],
  terminals: [{ id: 'supply_living', status: 'inferred', system: 'supply_air', position: { x: 2, y: 2.5, z: 3 } }],
  routes: [],
  reference_constraints: [],
};

test('shared HVAC builder emits stable export entity descriptors', () => {
  const entities = buildHvacEntityDescriptors('A2', diagram, {
    ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor', x: 10, z: 7, height: 2.85 }],
    outdoor: [{ id: 'outdoor_a2', platform: 'north_platform', x: 6.6, z: -0.75, direction: 'north', fan_layers: 2, width: 0.951, depth: 0.382, height: 1.333, bottom_y: 0.05, connection: { side: 'west' }, model: '6HP' }],
  });
  assert.deepEqual(entities.map((entity) => entity.objectId), [
    'hvac:A2:anchor:outdoor',
    'hvac:A2:anchor:indoor',
    'hvac:A2:anchor:inferred',
    'hvac:A2:terminal:supply_living',
  ]);
  assert.deepEqual(entities[1].position, { x: 10, y: 2.85, z: 7 });
  assert.deepEqual(entities[0].position, { x: 6.6, y: 0.7165, z: -0.75 });
  assert.deepEqual(entities[0].dimensions, { width: 0.951, depth: 0.382, height: 1.333 });
  assert.equal(entities[0].direction, 'north');
  assert.equal(entities[0].fan_layers, 2);
  assert.equal(entities[0].bottom_y, 0.05);
  assert.deepEqual(entities[2].position, { x: 0, y: 0, z: 0 });
  assert.equal(entities[2].status, 'inferred');
});

test('shared HVAC geometry preserves Web dimensions, metadata, root, and unique IDs', () => {
  const projection = { version: '2.0', lightingFixtures: [], plumbing: [], ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor', x: 10, z: 7, height: 2.85 }], hvac: { status: 'implemented', planId: 'A2', diagram }, materials: { floor: { default: null, roomOverrides: {} } }, presentation: { curtains: {} } } as unknown as ProjectRenderFactsProjection;
  const root = new THREE.Group();
  const result = buildHvacGeometry(root, projection, {
    ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor', x: 10, z: 7, height: 2.85 }],
    outdoor: [{ id: 'outdoor_a2', platform: 'north_platform', x: 6.6, z: -0.75, direction: 'north', fan_layers: 2, width: 0.951, depth: 0.382, height: 1.333, bottom_y: 0.05, connection: { side: 'west' }, model: '6HP' }],
  });
  assert.equal(root.getObjectByName('HVAC_CONFIRMED_ENTITIES')?.parent, root);
  assert.equal(result.index.equipment.size, 3);
  assert.equal(result.index.terminals.size, 1);
  assert.equal(result.index.all.size, 4);
  const outdoor = result.index.equipment.get('hvac:A2:anchor:outdoor')! as THREE.Group;
  assert.deepEqual(outdoor.position.toArray(), [6.6, 0.7165, -0.75]);
  assert.deepEqual(((outdoor.children[0] as THREE.Mesh).geometry as THREE.BoxGeometry).parameters, { width: 0.951, height: 1.333, depth: 0.382, widthSegments: 1, heightSegments: 1, depthSegments: 1 });
  assert.equal(outdoor.children.filter((c) => (c as THREE.Mesh).geometry?.type === 'CylinderGeometry').length, 4); // 双层风扇盘+轮毂
  assert.equal(outdoor.rotation.y, Math.PI);
  assert.deepEqual(outdoor.userData.dimensions, { width: 0.951, depth: 0.382, height: 1.333 });
  assert.equal(outdoor.userData.direction, 'north');
  assert.equal(outdoor.userData.fan_layers, 2);
  assert.equal(outdoor.userData.bottom_y, 0.05);
  assert.equal(outdoor.userData.hvacKind, 'outdoor');
  const inferred = result.index.equipment.get('hvac:A2:anchor:inferred')!;
  assert.deepEqual(inferred.position.toArray(), [0, 0, 0]);
  assert.equal(inferred.userData.status, 'inferred');
  const indoor = result.index.equipment.get('hvac:A2:anchor:indoor')! as THREE.Mesh;
  assert.deepEqual(indoor.position.toArray(), [10, 2.85, 7]);
  assert.deepEqual((indoor.geometry as THREE.BoxGeometry).parameters, { width: 0.8, height: 0.12, depth: 0.5, widthSegments: 1, heightSegments: 1, depthSegments: 1 });
  assert.equal(indoor.userData.hvacKind, 'indoor');
  const terminal = result.index.terminals.get('hvac:A2:terminal:supply_living')!;
  assert.equal(terminal.userData.mount_face, 'bottom');
  const ids: string[] = [];
  root.traverse((object) => { if (object.userData.objectId) ids.push(object.userData.objectId); });
  assert.equal(new Set(ids).size, ids.length);
});

test('shared HVAC sources derive ceiling anchors from declared areas and deduplicate records', () => {
  const sources = buildHvacBuilderSources({
    projection: { ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor', area: [8, 4, 12, 6] }], hvac: { status: 'implemented', planId: 'A2', diagram } } as unknown as ProjectRenderFactsProjection,
    ceiling: [{ id: 'ac_living', room: 'wrong', type: 'ac_indoor', x: 99, z: 99 }],
    electrical: [],
    outdoor: [],
  });
  assert.deepEqual(sources.ceiling, [{ id: 'ac_living', room: 'living', type: 'ac_indoor', area: [8, 4, 12, 6], x: 10, z: 5 }]);
});

test('shared HVAC geometry emits no export entities without implemented projection', () => {
  const root = new THREE.Group();
  const result = buildHvacGeometry(root, undefined);
  assert.equal(result.index.all.size, 0);
  assert.equal(root.children.length, 0);
});

test('DEC-2026-10-07-R03 linear_slot: no frame/status rectangle, decorative segments render closed and status-free', () => {
  const threeLineDiagram: HvacDiagram = {
    anchors: [],
    terminals: [
      { id: 'supply_living_bottom', status: 'inferred', system: 'supply_air', position: { x: 10.3, y: 2.5, z: 4.85 }, mount_face: 'bottom', length: 0.9, finish: 'matte_black', render_style: 'linear_slot', reason: '三层线功能段' },
      { id: 'LD-deco-supply-mid', kind: 'decorative_louver', status: 'pending', confirmed: false, render_interior: true, render_coordination: false, system: 'decorative', position: { x: 9.15, y: 2.5, z: 4.85 }, mount_face: 'bottom', length: 1.4, grille_height: 0.15, finish: 'matte_black', render_style: 'linear_slot', reason: '封闭装饰段' },
      { id: 'LD-deco-return-mid', kind: 'decorative_louver', status: 'pending', confirmed: false, render_interior: true, render_coordination: false, system: 'decorative', position: { x: 10.225, y: 2.49, z: 4.45 }, mount_face: 'bottom', length: 3.75, grille_height: 0.25, finish: 'matte_black', render_style: 'linear_slot', reason: '封闭装饰段' },
    ],
    routes: [],
    reference_constraints: [],
  };
  const projection = { version: '2.0', hvac: { status: 'implemented', planId: 'A2', diagram: threeLineDiagram } } as unknown as ProjectRenderFactsProjection;
  const root = new THREE.Group();
  const result = buildHvacGeometry(root, projection);
  assert.equal(result.index.terminals.size, 3);
  const functional = result.index.terminals.get('hvac:A2:terminal:supply_living_bottom')!;
  const decorative = result.index.terminals.get('hvac:A2:terminal:LD-deco-supply-mid')!;
  const returnDeco = result.index.terminals.get('hvac:A2:terminal:LD-deco-return-mid')!;
  // 功能段保留一条槽内贴边状态发丝线；装饰段无任何 Line 子件（无状态框）。
  const functionalLines = functional.children.filter((child) => (child as THREE.LineSegments).isLineSegments);
  const decorativeLines = decorative.children.filter((child) => (child as THREE.LineSegments).isLineSegments);
  assert.equal(functionalLines.length, 1, 'functional linear slot keeps exactly one status hairline');
  assert.equal(decorativeLines.length, 0, 'decorative louver renders without status line');
  assert.equal(functional.userData.render_style, 'linear_slot');
  assert.equal(decorative.userData.decorative, true);
  assert.equal(functional.userData.decorative, false);
  // linear_slot 用满长连续叶片：无 frameOutline 收口框（panel 语言才有 4 根外框条）。
  const functionalBoxes = functional.children.filter((child) => child instanceof THREE.Mesh).length;
  assert.ok(functionalBoxes >= 6, `linear slot keeps back + slats + end caps (${functionalBoxes} meshes)`);
  // grille_height 覆盖：回风排装饰段面板更高（0.25 vs 送风排 0.15）。
  const supplyBox = new THREE.Box3().setFromObject(decorative);
  const returnBox = new THREE.Box3().setFromObject(returnDeco);
  assert.ok(Math.abs((returnBox.max.z - returnBox.min.z) - 0.25) < 0.06, `return-row height ${returnBox.max.z - returnBox.min.z}`);
  assert.ok(Math.abs((supplyBox.max.z - supplyBox.min.z) - 0.15) < 0.06, `supply-row height ${supplyBox.max.z - supplyBox.min.z}`);
});

test('shared HVAC geometry renders access panels at declared length x grille_height with served unit metadata', () => {
  // DEC-2026-10-27-R03：检修口按 length×grille_height 出尺寸；缺省 0.45×0.42 保持旧行为；serves_unit 进 metadata。
  const diagram: HvacDiagram = {
    anchors: [],
    terminals: [
      { id: 'access_parent_side', status: 'inferred', system: 'access', position: { x: 5.75, y: 2.65, z: 6.45 }, mount_face: 'south', length: 0.6, grille_height: 0.25, serves_unit: 'ac_parent', reason: '书房侧口' },
      { id: 'access_legacy', status: 'inferred', system: 'access', position: { x: 1, y: 2.49, z: 1 }, reason: '旧口（无尺寸）' },
    ],
    routes: [],
    reference_constraints: [],
  };
  const projection = { version: '2.0', lightingFixtures: [], plumbing: [], ceiling: [], hvac: { status: 'implemented', planId: 'A2', diagram }, materials: { floor: { default: null, roomOverrides: {} } }, presentation: { curtains: {} } } as unknown as ProjectRenderFactsProjection;
  const root = new THREE.Group();
  const result = buildHvacGeometry(root, projection, { ceiling: [], outdoor: [] });
  const side = result.index.terminals.get('hvac:A2:terminal:access_parent_side')!;
  assert.equal(side.userData.serves_unit, 'ac_parent');
  assert.equal(side.userData.mount_face, 'south');
  assert.equal(side.userData.status, 'inferred');
  const sideBody = side.children.find((child) => child instanceof THREE.Mesh) as THREE.Mesh;
  assert.deepEqual((sideBody.geometry as THREE.BoxGeometry).parameters, { width: 0.6, height: 0.25, depth: 0.015, widthSegments: 1, heightSegments: 1, depthSegments: 1 });
  assert.deepEqual(side.position.toArray(), [5.75, 2.65, 6.45]);
  const legacy = result.index.terminals.get('hvac:A2:terminal:access_legacy')!;
  const legacyBody = legacy.children.find((child) => child instanceof THREE.Mesh) as THREE.Mesh;
  assert.deepEqual((legacyBody.geometry as THREE.BoxGeometry).parameters, { width: 0.45, height: 0.42, depth: 0.015, widthSegments: 1, heightSegments: 1, depthSegments: 1 });
  assert.equal(legacy.userData.serves_unit, undefined);
});

test('白色线型风口（2026-12-26 照参考图改）：四边窄白框、白叶为主细影缝、不露深色底', () => {
  // 业主「一长条的百叶很丑，照参考图改」。规则断言（不钉无关数值）：外沿 = 声明尺寸；全口只有白件 +
  // 一块中灰底板（无深灰托盘/黑线）；叶高占条距 ≥ 60%（白叶为主，缝是细线）；叶数随高度取；
  // 叶片是薄片（厚度 < 缝宽，斜看缝里透得出底板）；状态发丝线凹在白框后面（不描在框面上）；
  // 装不下窄白框直接抛错。
  const build = (terminal: Record<string, unknown>) => {
    const diagram = {
      anchors: [],
      terminals: [{ id: 'wl', status: 'inferred', system: 'supply_air', position: { x: 0, y: 2.7, z: 5 }, mount_face: 'south', finish: 'white_linear_louver', render_style: 'linear_slot', ...terminal }],
      routes: [],
      reference_constraints: [],
    } as unknown as HvacDiagram;
    const projection = { version: '2.0', hvac: { status: 'implemented', planId: 'A2', diagram } } as unknown as ProjectRenderFactsProjection;
    const root = new THREE.Group();
    const group = buildHvacGeometry(root, projection).index.terminals.get('hvac:A2:terminal:wl')!;
    const meshes: THREE.Mesh[] = [];
    group.traverse((child) => { if (child instanceof THREE.Mesh) meshes.push(child); });
    root.updateMatrixWorld(true);
    // 终端坐标系（含终端自身位置与朝向）下的外廓：窄长槽整体转 90° 后要看这个，不看局部 geometry 参数
    const toTerminal = group.matrixWorld.clone().invert();
    const boxInTerminal = (mesh: THREE.Mesh) => {
      const world = new THREE.Box3().setFromObject(mesh);
      const box = new THREE.Box3().makeEmpty();
      for (const x of [world.min.x, world.max.x]) {
        for (const y of [world.min.y, world.max.y]) {
          for (const z of [world.min.z, world.max.z]) box.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(toTerminal));
        }
      }
      return box;
    };
    return meshes
      .map((mesh) => ({
        p: (mesh.geometry as THREE.BoxGeometry).parameters,
        color: (mesh.material as THREE.MeshStandardMaterial).color.getHex(),
        pos: mesh.position.toArray(),
        rot: mesh.rotation.x,
        size: boxInTerminal(mesh).getSize(new THREE.Vector3()).toArray(),
        extent: (() => { const box = boxInTerminal(mesh); return [Math.max(Math.abs(box.min.x), Math.abs(box.max.x)), Math.max(Math.abs(box.min.y), Math.abs(box.max.y))]; })(),
      }));
  };
  const WHITE = 0xf7f7f5;
  const near = (actual: number, expected: number, label: string) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

  // 儿童房口径：0.80×0.168，整口都是百叶。
  const full = build({ length: 0.80, grille_height: 0.168 });
  const innerW = 0.80 - 2 * WHITE_LINEAR_LOUVER_FRAME;
  const [slatW, fullHeight] = whiteLinearLouverSlatArea(0.80, 0.168);
  near(Math.max(...full.map((b) => Math.abs(b.pos[0]) + b.p.width / 2)), 0.40, '外沿宽=声明 0.80（框在外沿，不外凸）');
  near(Math.max(...full.map((b) => Math.abs(b.pos[1]) + b.p.height / 2)), 0.084, '外沿高=声明 0.168');
  const shadow = full.filter((b) => b.color !== WHITE);
  assert.equal(shadow.length, 1, '只有一块非白件=影灰底板（无深灰托盘、无黑线件）');
  near(shadow[0].p.width, innerW, '底板宽=框内宽');
  assert.ok(full.every((b) => b.color === WHITE || b.color === WHITE_LINEAR_LOUVER_SHADOW_COLOR), '全口只有白与中灰两种面');
  const frameBars = full.filter((b) => b.p.depth === WHITE_LINEAR_LOUVER_FRAME_DEPTH);
  assert.equal(frameBars.length, 4, '四边窄白框');
  near(frameBars.filter((b) => b.p.height === WHITE_LINEAR_LOUVER_FRAME).length, 2, '上下框条');
  near(frameBars.filter((b) => b.p.width === WHITE_LINEAR_LOUVER_FRAME).length, 2, '左右框条');
  const slats = full.filter((b) => b.p.depth === WHITE_LINEAR_LOUVER_SLAT_DEPTH);
  assert.equal(slats.length, whiteLinearSlatCount(fullHeight), '叶数随高度取');
  assert.ok(WHITE_LINEAR_LOUVER_SLAT_DEPTH < WHITE_LINEAR_LOUVER_GAP, '叶片是薄片：厚度 < 缝宽，斜看时缝里透得出底板');
  // 叶片平置（不斜置）：斜置厚叶会让缝里全是叶片背面，读成深灰格栅。
  assert.ok(slats.every((b) => b.rot === 0), '叶片平置');
  near(slats[0].p.width, slatW, '叶片宽=框内宽−分界缝');
  const pitch = fullHeight / slats.length;
  assert.ok(slats[0].p.height / pitch >= 0.6, `白叶为主：叶高/条距=${(slats[0].p.height / pitch).toFixed(2)} 须≥0.6`);
  near(pitch - slats[0].p.height, WHITE_LINEAR_LOUVER_GAP, '叶间影缝=口径常数');
  for (const [i, slat] of slats.entries()) near(slat.pos[1], -fullHeight / 2 + pitch * (i + 0.5), `第${i + 1}片位置`);

  // 客房口径：0.78×0.28 面板，同一画法——矮胖面板也是白叶为主，不再读成一条细白条。
  const tall = build({ length: 0.78, grille_height: 0.28 });
  const tallSlats = tall.filter((b) => b.p.depth === WHITE_LINEAR_LOUVER_SLAT_DEPTH);
  const [, tallH] = whiteLinearLouverSlatArea(0.78, 0.28);
  assert.equal(tallSlats.length, whiteLinearSlatCount(tallH), '叶片数随高度取');
  const tallPitch = tallH / tallSlats.length;
  assert.ok(tallSlats[0].p.height / tallPitch >= 0.6, `矮胖面板仍白叶为主：${(tallSlats[0].p.height / tallPitch).toFixed(2)}`);
  near(Math.max(...tall.map((b) => Math.abs(b.pos[1]) + b.p.height / 2)), 0.14, '外沿高=声明 0.28');

  // 窄长槽（底面 80 宽的线槽，高 > 宽）：叶片顺长边——沿 0.644 方向是整根长叶，横过槽宽只有 3–4 根，
  // 不排成一排排短横条的梯格；外沿仍是声明尺寸。
  const narrow = build({ length: 0.08, grille_height: 0.644 });
  const narrowSlats = narrow.filter((b) => b.p.depth === WHITE_LINEAR_LOUVER_SLAT_DEPTH);
  assert.ok(narrowSlats.length >= 3 && narrowSlats.length <= 4, `80 宽的槽顺长边只有 3–4 根长叶（实际 ${narrowSlats.length}）`);
  assert.ok(narrowSlats.every((b) => b.size[1] > 0.6 && b.size[0] < 0.06), `叶片顺长边：沿槽长 ${narrowSlats[0].size[1].toFixed(3)}、横过槽宽 ${narrowSlats[0].size[0].toFixed(3)}`);
  near(Math.max(...narrow.map((b) => b.extent[0])), 0.04, '窄槽外沿宽=声明 0.08');
  near(Math.max(...narrow.map((b) => b.extent[1])), 0.322, '窄槽外沿长=声明 0.644');

  // 装不下 fail-closed：窄过框+缝直接抛错，不钳位。
  assert.throws(() => build({ length: 0.02, grille_height: 0.28 }), /装不下窄白框/);
});

