import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

/**
 * 普通门上框高度回归（2026-12-04）：书房门框在地面交叉凸出。
 * 根因：普通 door 分支的 topFrame 误用 sill + frameThick*1.5 = 0.075m（地面），
 * 应为 sill + 门扇高 + frameThick/2，与电梯门/口袋门同口径；本夹具没有成品门字段，门扇高 = 洞高
 * opening.height，即门洞顶部。2026-12-06 起门框箍成品门洞，带成品门字段的钉值见 door-frame-around-leaf.test.ts。
 */

test('普通门上框落在门洞顶部而非地面', () => {
  const height = 2.445, frameThick = 0.05, sill = 0;
  const wall: SceneElement = {
    type: 'wall', id: 'w_study', x1: 0, z1: 0, x2: 3, z2: 0,
    thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd_study', type: 'door', x: 1.5, z: 0, width: 0.9, height, room: 'study' }],
  };
  const result = buildScene({
    rooms: [],
    walls: [{ id: 'w_study', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);

  const topFrames: THREE.Mesh[] = [];
  result.exportRoot.traverse((obj: any) => {
    if (obj.userData?.objectId === 'd_study:frame:top') topFrames.push(obj as THREE.Mesh);
  });
  assert.equal(topFrames.length, 1, '应有一个门洞上框');
  const top = topFrames[0];
  assert.ok(Math.abs(top.position.y - (sill + height + frameThick / 2)) < 1e-6,
    `上框应在门洞顶 y=${sill + height + frameThick / 2}，实际 ${top.position.y}`);
  assert.ok(top.position.y > 2, '上框绝不能掉到地面');

  // 侧框顶必须与上框顶齐平（不冒出小方块），侧框底齐地。
  const sideFrames: THREE.Mesh[] = [];
  result.exportRoot.traverse((obj: any) => {
    if (/^d_study:frame:(left|right)$/.test(String(obj.userData?.objectId))) sideFrames.push(obj as THREE.Mesh);
  });
  assert.equal(sideFrames.length, 2);
  const topY = top.position.y + (top.geometry as THREE.BoxGeometry).parameters.height / 2;
  for (const side of sideFrames) {
    const g = side.geometry as THREE.BoxGeometry;
    const sideTop = side.position.y + g.parameters.height / 2;
    const sideBottom = side.position.y - g.parameters.height / 2;
    assert.ok(Math.abs(sideTop - topY) < 1e-6,
      `侧框顶 ${sideTop.toFixed(4)} 应与上框顶 ${topY.toFixed(4)} 齐平，不冒出小方块`);
    assert.ok(Math.abs(sideBottom - sill) < 1e-6, `侧框底应齐地 sill=${sill}`);
  }
});

test('带 sill 的门上框 = sill + 门高 + 半框厚', () => {
  const height = 2.1, frameThick = 0.05, sill = 0.15;
  const wall: SceneElement = {
    type: 'wall', id: 'w_sill', x1: 0, z1: 0, x2: 3, z2: 0,
    thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd_sill', type: 'door', x: 1.5, z: 0, width: 0.9, height, sill, room: 'study' }],
  };
  const result = buildScene({
    rooms: [],
    walls: [{ id: 'w_sill', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);
  const tops: THREE.Mesh[] = [];
  result.exportRoot.traverse((obj: any) => { if (obj.userData?.objectId === 'd_sill:frame:top') tops.push(obj as THREE.Mesh); });
  assert.equal(tops.length, 1);
  assert.ok(Math.abs(tops[0].position.y - (sill + height + frameThick / 2)) < 1e-6);
});

test('没有成品门字段的普通门保留旧框深 150mm 与 18×12mm 套线', () => {
  const wall: SceneElement = {
    type: 'wall', id: 'w_plain', x1: 0, z1: 0, x2: 3, z2: 0,
    thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd_plain', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.445, room: 'study' }],
  };
  const result = buildScene({
    rooms: [],
    walls: [{ id: 'w_plain', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);
  const top = result.exportRoot.getObjectByName('d_plain:frame:top') as THREE.Mesh;
  assert.equal((top.geometry as THREE.BoxGeometry).parameters.depth, 0.15);
  const casings: THREE.Mesh[] = [];
  result.exportRoot.traverse((object) => {
    if (object.userData?.doorDetail?.startsWith('casing-')) casings.push(object as THREE.Mesh);
  });
  assert.equal(casings.length, 6);
  for (const casing of casings) {
    const geometry = casing.geometry as THREE.BoxGeometry;
    assert.equal(geometry.parameters.depth, 0.012);
    if (casing.userData.doorDetail === 'casing-vertical') assert.equal(geometry.parameters.width, 0.018);
    else assert.equal(geometry.parameters.height, 0.018);
  }
});
