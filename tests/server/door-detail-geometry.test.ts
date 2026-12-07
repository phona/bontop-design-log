import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

function buildDoorScene() {
  const wall: SceneElement = {
    type: 'wall', id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0,
    thickness: 0.12, line_datum: 'centerline',
    openings: [{
      id: 'd_probe', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445,
      room: 'study', swing: 'inward', hinge: 'end', door_leaf_width: 0.8, door_leaf_height: 2.0,
    }],
  };
  return buildScene({
    rooms: [],
    walls: [{ id: 'w_probe', x1: 0, z1: 0, x2: 3, z2: 0, height: 2.9, thickness: 0.12, line_datum: 'centerline' }],
    elements: [wall],
    furnishings: {},
  } as any);
}

function details(root: THREE.Object3D, kind: string): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object.userData?.doorDetail === kind) found.push(object as THREE.Mesh);
  });
  return found;
}

function near(actual: number, expected: number, label: string) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label} 应为 ${expected}，实际 ${actual}`);
}

function worldBox(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateWorldMatrix(true, false);
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
}

function overlapVolume(a: THREE.Box3, b: THREE.Box3): number {
  const x = Math.max(0, Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x));
  const y = Math.max(0, Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y));
  const z = Math.max(0, Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z));
  return x * y * z;
}

test('门扇原几何与 userData 不变，压线和双面执手只作为子 mesh 叠加', () => {
  const result = buildDoorScene();
  const panel = result.exportRoot.getObjectByName('d_probe') as THREE.Mesh;
  assert.ok(panel);
  assert.equal(panel.userData.objectId, 'd_probe');
  assert.equal(panel.userData.type, 'door');
  const geometry = panel.geometry as THREE.BoxGeometry;
  assert.equal(geometry.parameters.width, 0.8);
  assert.equal(geometry.parameters.height, 2.0);
  assert.equal(geometry.parameters.depth, 0.04);

  assert.equal(details(panel, 'leaf-molding-vertical').length, 4);
  assert.equal(details(panel, 'leaf-molding-horizontal').length, 4);
  assert.equal(details(panel, 'handle-backplate').length, 2);
  assert.equal(details(panel, 'handle-lever').length, 2);
  assert.equal(panel.children.length, 12);
  assert.deepEqual(
    details(panel, 'handle-lever').map((mesh) => mesh.position.z).sort((a, b) => a - b),
    [-0.035, 0.035],
  );
  for (const child of panel.children) {
    assert.equal(child.userData.objectId, undefined, '细节不得抢走原门扇 objectId');
    assert.notEqual(child.userData.noBatch, true, '静态门细节应保留 doors 合批能力');
  }
});

test('门扇、执手、压线的世界坐标保持原值', () => {
  const result = buildDoorScene();
  result.exportRoot.updateMatrixWorld(true);
  const panel = result.exportRoot.getObjectByName('d_probe') as THREE.Mesh;
  const panelBox = worldBox(panel);
  near(panelBox.min.x, 1.97, '门扇 minX');
  near(panelBox.max.x, 2.01, '门扇 maxX');
  near(panelBox.min.y, 0, '门扇 minY');
  near(panelBox.max.y, 2, '门扇 maxY');
  near(panelBox.min.z, -0.8, '门扇 minZ');
  near(panelBox.max.z, 0, '门扇 maxZ');

  const leverCentres = details(panel, 'handle-lever').map((mesh) => mesh.getWorldPosition(new THREE.Vector3()).toArray());
  leverCentres.sort((a, b) => a[0] - b[0]);
  for (let index = 0; index < 2; index++) {
    near(leverCentres[index][0], index === 0 ? 1.955 : 2.025, `执手 world x[${index}]`);
    near(leverCentres[index][1], 1, `执手 world y[${index}]`);
    near(leverCentres[index][2], -0.68, `执手 world z[${index}]`);
  }
  const backplateCentres = details(panel, 'handle-backplate').map((mesh) => mesh.getWorldPosition(new THREE.Vector3()).toArray());
  backplateCentres.sort((a, b) => a[0] - b[0]);
  for (let index = 0; index < 2; index++) {
    near(backplateCentres[index][0], index === 0 ? 1.967 : 2.013, `背板 world x[${index}]`);
    near(backplateCentres[index][1], 1, `背板 world y[${index}]`);
    near(backplateCentres[index][2], -0.73, `背板 world z[${index}]`);
  }
  const verticalCentres = details(panel, 'leaf-molding-vertical').map((mesh) => mesh.getWorldPosition(new THREE.Vector3()).toArray());
  verticalCentres.sort((a, b) => a[0] - b[0] || b[2] - a[2]);
  const expectedVertical = [
    [1.969, 1, -0.06], [1.969, 1, -0.74],
    [2.011, 1, -0.06], [2.011, 1, -0.74],
  ];
  verticalCentres.forEach((centre, index) => centre.forEach((value, axis) => near(value, expectedVertical[index][axis], `竖压线 ${index} axis${axis}`)));
  const horizontalCentres = details(panel, 'leaf-molding-horizontal').map((mesh) => mesh.getWorldPosition(new THREE.Vector3()).toArray());
  horizontalCentres.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const expectedHorizontal = [
    [1.969, 0.06, -0.4], [1.969, 1.94, -0.4],
    [2.011, 0.06, -0.4], [2.011, 1.94, -0.4],
  ];
  horizontalCentres.forEach((centre, index) => centre.forEach((value, axis) => near(value, expectedHorizontal[index][axis], `横压线 ${index} axis${axis}`)));
});

test('成品门套线 60×20mm 贴墙，框面退墙面 1mm，竖上套线对接不重叠', () => {
  const result = buildDoorScene();
  const vertical = details(result.exportRoot, 'casing-vertical');
  const top = details(result.exportRoot, 'casing-top');
  assert.equal(vertical.length, 4);
  assert.equal(top.length, 2);
  for (const casing of [...vertical, ...top]) {
    const geometry = casing.geometry as THREE.BoxGeometry;
    assert.equal(geometry.parameters.depth, 0.02);
    assert.equal(casing.userData.noBatch, undefined);
    assert.equal(casing.userData.objectId, undefined);
  }
  for (const casing of vertical) assert.equal((casing.geometry as THREE.BoxGeometry).parameters.width, 0.06);
  for (const casing of top) {
    near((casing.geometry as THREE.BoxGeometry).parameters.width, 0.91, '上套线长 = 门扇宽 + 框厚 + 套线宽');
    assert.equal((casing.geometry as THREE.BoxGeometry).parameters.height, 0.06);
  }

  const leftFrame = result.exportRoot.getObjectByName('d_probe:frame:left') as THREE.Mesh;
  const rightFrame = result.exportRoot.getObjectByName('d_probe:frame:right') as THREE.Mesh;
  const topFrame = result.exportRoot.getObjectByName('d_probe:frame:top') as THREE.Mesh;
  for (const frame of [leftFrame, rightFrame, topFrame]) {
    assert.equal((frame.geometry as THREE.BoxGeometry).parameters.depth, 0.118);
    const bounds = worldBox(frame);
    near(bounds.min.z, -0.059, '框面退墙面 1mm（南侧）');
    near(bounds.max.z, 0.059, '框面退墙面 1mm（北侧）');
  }
  const leftBox = worldBox(leftFrame);
  const rightBox = worldBox(rightFrame);
  const topBox = worldBox(topFrame);
  near(leftBox.min.x, 1.165, '锁侧框外沿');
  near(leftBox.max.x, 1.215, '锁侧框内边 = 门扇锁边 + 半框厚');
  near(rightBox.min.x, 1.965, '合页侧框内边 = 门扇合页边 − 半框厚');
  near(rightBox.max.x, 2.015, '合页侧框外沿');
  near(topBox.min.x, 1.14, '上框西端 = 切口西沿');
  near(topBox.max.x, 2.04, '上框东端 = 门扇合页边 + 框厚');
  // 成品门侧框只到门扇顶，上框坐在两侧框之上：三框只对接，不体积重叠（独立评审发现后的口径）。
  near(leftBox.max.y, 2.0, '锁侧框顶 = 门扇顶');
  near(rightBox.max.y, 2.0, '合页侧框顶 = 门扇顶');
  near(topBox.min.y, 2.0, '上框底 = 门扇顶');
  near(overlapVolume(leftBox, topBox), 0, '上框与锁侧框不重叠');
  near(overlapVolume(rightBox, topBox), 0, '上框与合页侧框不重叠');
  near(overlapVolume(leftBox, rightBox), 0, '两侧框不重叠');
  const verticalBoxes = vertical.map(worldBox);
  near(Math.min(...verticalBoxes.map((bounds) => bounds.getCenter(new THREE.Vector3()).x)), leftBox.min.x, '左竖套线中心 = 侧框外沿');
  near(Math.max(...verticalBoxes.map((bounds) => bounds.getCenter(new THREE.Vector3()).x)), rightBox.max.x, '右竖套线中心 = 侧框外沿');
  for (const bounds of verticalBoxes) {
    const centerX = bounds.getCenter(new THREE.Vector3()).x;
    assert.ok(Math.abs(centerX - leftBox.min.x) < 1e-6 || Math.abs(centerX - rightBox.max.x) < 1e-6, '竖套线中心只落在两侧框外沿');
  }
  for (const bounds of top.map(worldBox)) near(bounds.getCenter(new THREE.Vector3()).y, topBox.max.y, '上套线中心 = 上框外沿');

  const boxes = [...vertical, ...top].map(worldBox);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.ok(overlapVolume(boxes[i], boxes[j]) < 1e-9, `套线 ${i}/${j} 不得体积重叠`);
    }
  }
  // 同一墙面的竖套线上端与上套线下端精确对接。
  for (const face of [-1, 1]) {
    const side = vertical.filter((mesh) => Math.sign(worldBox(mesh).getCenter(new THREE.Vector3()).z) === face);
    const header = top.filter((mesh) => Math.sign(worldBox(mesh).getCenter(new THREE.Vector3()).z) === face);
    assert.equal(side.length, 2);
    assert.equal(header.length, 1);
    for (const mesh of side) near(worldBox(mesh).max.y, worldBox(header[0]).min.y, '竖套线顶 = 上套线底');
    near(worldBox(header[0]).min.x, Math.min(...side.map((mesh) => worldBox(mesh).min.x)), '上套线西端 = 竖套线外沿');
    near(worldBox(header[0]).max.x, Math.max(...side.map((mesh) => worldBox(mesh).max.x)), '上套线东端 = 竖套线外沿');
  }
});

test('正常场景没有 door_infill，套线不再依附回填 mesh', () => {
  const result = buildDoorScene();
  let infillCount = 0;
  result.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0);
  assert.equal(result.exportRoot.getObjectByName('d_probe:header_infill'), undefined);
  assert.equal(result.exportRoot.getObjectByName('d_probe:side_infill'), undefined);
});
