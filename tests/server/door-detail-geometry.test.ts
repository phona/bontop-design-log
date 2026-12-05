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

test('门套线贴墙完成面两侧，凸出 12mm，且不改门框和回填 mesh', () => {
  const result = buildDoorScene();
  const vertical = details(result.exportRoot, 'casing-vertical');
  const top = details(result.exportRoot, 'casing-top');
  assert.equal(vertical.length, 4);
  assert.equal(top.length, 2);
  for (const casing of [...vertical, ...top]) {
    const geometry = casing.geometry as THREE.BoxGeometry;
    assert.equal(geometry.parameters.depth, 0.012);
    assert.equal(casing.userData.noBatch, undefined);
    assert.equal(casing.userData.objectId, undefined);
    casing.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(casing);
    assert.ok(Math.abs(box.min.z) <= 0.072 + 1e-6 && Math.abs(box.max.z) <= 0.072 + 1e-6,
      `门套线不得凸出墙完成面 12mm 以上：${box.min.z}..${box.max.z}`);
  }

  const header = result.exportRoot.getObjectByName('d_probe:header_infill') as THREE.Mesh;
  const side = result.exportRoot.getObjectByName('d_probe:side_infill') as THREE.Mesh;
  assert.ok(header && side);
  assert.equal(header.children.length, 0);
  assert.equal(side.children.length, 0);
  assert.equal((header.geometry as THREE.BoxGeometry).parameters.depth, 0.12);
  assert.equal((side.geometry as THREE.BoxGeometry).parameters.depth, 0.12);
});
