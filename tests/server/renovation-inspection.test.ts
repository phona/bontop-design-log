import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { deriveRenovationInspectionSpecs } from '../../shared/render/renovation-inspection.js';
import type { SceneElement } from '../../shared/types.js';

const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);
const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());

function build() {
  return buildScene({ rooms: layout.rooms, walls: layout.walls, elements, furnishings: {} } as any);
}

function overlays(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object.userData?.inspectionLayer === 'demolition-renovation') meshes.push(object as THREE.Mesh);
  });
  return meshes;
}

test('现有声明派生拆改规格，demolish 优先于 new_partition', () => {
  const specs = deriveRenovationInspectionSpecs(elements);
  const partition = specs.find((spec) => spec.targetId === 'w_st_partition');
  assert.ok(partition);
  assert.equal(partition.action, 'demolish');
  assert.equal(specs.some((spec) => spec.targetId === 'w_st_partition' && spec.action === 'new'), false);
  assert.ok(specs.some((spec) => spec.targetId === 'living_west_step_fill' && spec.action === 'modify'));
});

test('拆改检视层默认隐藏，只进入 viewOnlyRoot，不混入正常墙体', () => {
  const scene = build();
  const viewMeshes = overlays(scene.viewOnlyRoot);
  const exportMeshes = overlays(scene.exportRoot);
  assert.ok(viewMeshes.length >= 4, `当前至少有 3 段拆除墙 + 1 处找平层，实际 ${viewMeshes.length}`);
  assert.equal(exportMeshes.length, 0);
  assert.deepEqual(scene.report.unsupported, []);

  const actions = new Set(viewMeshes.map((mesh) => mesh.userData.renovationAction));
  assert.deepEqual([...actions].sort(), ['demolish', 'modify', 'new']);

  for (const mesh of viewMeshes) {
    assert.equal(mesh.visible, false);
    assert.equal(mesh.renderOrder, 0);
    assert.equal(mesh.userData.inspectionVisibleOnly, true);
    assert.ok(mesh.userData.inspectionInitial);
    assert.equal(mesh.userData.inspectionInitial.visible, false);
    assert.ok(mesh.userData.sourceObjectId);
    const material = mesh.material as THREE.MeshBasicMaterial;
    assert.equal(material.transparent, true);
    assert.equal(material.depthTest, false);
    assert.equal(material.depthWrite, false);
  }

  const demolitionIds = new Set(viewMeshes.filter((mesh) => mesh.userData.renovationAction === 'demolish').map((mesh) => mesh.userData.sourceObjectId));
  assert.deepEqual([...demolitionIds].sort(), ['w_part_a', 'w_part_b', 'w_st_partition']);

  const normalWallIds = new Set<string>();
  scene.exportRoot.traverse((object) => {
    if (object.userData?.type === 'wall' && object.userData?.objectId) normalWallIds.add(String(object.userData.objectId));
  });
  for (const id of demolitionIds) assert.equal(normalWallIds.has(id), false, `${id} 正常视图仍应跳过`);

  const fill = viewMeshes.find((mesh) => mesh.userData.sourceObjectId === 'living_west_step_fill');
  assert.ok(fill);
  assert.equal(fill.userData.renovationAction, 'modify');
  assert.equal((fill.material as THREE.MeshBasicMaterial).color.getHex(), 0xf2a541);
});

test('拆除墙幽灵体按结构墙厚与标高构建，不依赖正常墙体 mesh', () => {
  const scene = build();
  const demolition = overlays(scene.viewOnlyRoot).filter((mesh) => mesh.userData.renovationAction === 'demolish');
  assert.ok(demolition.length >= 3);
  for (const mesh of demolition) {
    const geometry = mesh.geometry as THREE.BoxGeometry;
    assert.ok(geometry.parameters.height > 2.8);
    assert.ok(geometry.parameters.depth > 0);
  }
});
