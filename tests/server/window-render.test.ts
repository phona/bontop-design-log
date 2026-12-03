import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { load } from 'js-yaml';
import { buildScene, type SceneMaterialProvider } from '../../shared/render/SceneBuilder.js';
import { resolveLayout } from '../../server/layout-resolver.js';

const MG = load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any;
const layout = resolveLayout(MG);
const wall = layout.walls.find((candidate) => candidate.id === 'w_balc_south')!;
assert.ok(wall, '客卫北窗宿主墙必须存在');
const opening = wall.openings?.find((candidate) => candidate.id === 'win_gbath_north')!;
assert.ok(opening, 'win_gbath_north 必须保持声明');
assert.deepEqual(
  { width: opening.width, height: opening.height, sill: opening.sill },
  { width: 0.55, height: 1.155, sill: 1.36 },
  '渲染不得改动既有窗洞尺寸/窗台标高',
);

function buildTargetWindow(materialProvider?: SceneMaterialProvider) {
  return buildScene({
    rooms: layout.rooms,
    walls: [wall],
    elements: [{ type: 'wall', ...wall }],
    furnishings: {},
    options: { materialProvider },
  });
}

function windowParts(scene: ReturnType<typeof buildTargetWindow>): THREE.Mesh[] {
  const parts: THREE.Mesh[] = [];
  scene.exportRoot.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && object.userData.type === 'window' && object.userData.objectId === 'win_gbath_north') {
      parts.push(object as THREE.Mesh);
    }
  });
  return parts;
}

function hostWallMeshes(scene: ReturnType<typeof buildTargetWindow>): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  scene.exportRoot.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && object.userData.type === 'wall' && String(object.userData.objectId).startsWith('w_balc_south')) {
      meshes.push(object as THREE.Mesh);
    }
  });
  return meshes;
}

function closeTo(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `expected ${actual} ≈ ${expected}`);
}

test('客卫北窗按声明生成窗框/玻璃/窗台，视觉默认尺寸不放大洞口', () => {
  const scene = buildTargetWindow();
  const parts = windowParts(scene);
  assert.equal(parts.length, 6, '四边框 + 玻璃 + 窗台');
  for (const part of parts) assert.equal(part.userData.type, 'window');
  assert.equal(scene.index.doorMeshes.length, 0, '窗不得混入门索引');

  const byPart = (part: string) => {
    const mesh = parts.find((candidate) => candidate.userData.windowPart === part);
    assert.ok(mesh, `missing window part ${part}`);
    return mesh;
  };
  const frameParts = ['frame:left', 'frame:right', 'frame:bottom', 'frame:top'].map(byPart);
  const frameBounds = new THREE.Box3();
  for (const frame of frameParts) frameBounds.expandByObject(frame);
  closeTo(frameBounds.max.x - frameBounds.min.x, opening.width);
  closeTo(frameBounds.max.y - frameBounds.min.y, opening.height);
  closeTo(frameBounds.min.y, opening.sill!);
  closeTo(frameBounds.max.y, opening.sill! + opening.height);

  const glass = byPart('glass');
  const glassGeometry = glass.geometry as THREE.BoxGeometry;
  closeTo(glassGeometry.parameters.depth, 0.018);
  assert.equal(glass.castShadow, false);
  assert.equal((glass.material as THREE.MeshStandardMaterial).transparent, true);
  assert.equal((glass.material as THREE.MeshStandardMaterial).depthWrite, false);

  const sill = byPart('sill');
  const sillGeometry = sill.geometry as THREE.BoxGeometry;
  closeTo(sillGeometry.parameters.depth, wall.thickness! + 0.06);
  sill.updateWorldMatrix(true, false);
  const sillBounds = new THREE.Box3().setFromObject(sill);
  closeTo(sillBounds.max.y, opening.sill!);
});

test('客卫北窗窗台以下补回实体墙，洞口竖向范围只保留窗框/玻璃', () => {
  const scene = buildTargetWindow();
  const walls = hostWallMeshes(scene);
  const spandrel = walls.find((mesh) => String(mesh.userData.objectId).includes('win_gbath_north:spandrel'));
  assert.ok(spandrel, '窗下墙必须作为实体 wall panel 生成');
  spandrel.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(spandrel);
  closeTo(box.min.y, 0);
  closeTo(box.max.y, opening.sill!);
  closeTo(box.max.x - box.min.x, opening.width);
  closeTo(box.max.z - box.min.z, wall.thickness!);

  const frames = windowParts(scene).filter((part) => String(part.userData.windowPart).startsWith('frame:'));
  const frameBounds = new THREE.Box3();
  for (const frame of frames) frameBounds.expandByObject(frame);
  for (const mesh of walls) {
    if (mesh === spandrel) continue;
    mesh.updateWorldMatrix(true, true);
    const meshBox = new THREE.Box3().setFromObject(mesh);
    const overlapX = Math.min(meshBox.max.x, frameBounds.max.x) - Math.max(meshBox.min.x, frameBounds.min.x);
    if (overlapX > 1e-6) {
      assert.ok(
        meshBox.min.y >= opening.sill! + opening.height - 1e-6 || meshBox.max.y <= opening.sill! + 1e-6,
        `洞口竖向范围内不得有整高墙盒：${mesh.userData.objectId}`,
      );
    }
  }
});

test('窗口玻璃材质经 provider 注入，保留 BrowserSceneMaterials 注册入口', () => {
  const glass = new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.6 });
  const scene = buildTargetWindow({ windowGlass: () => glass });
  const pane = windowParts(scene).find((part) => part.userData.windowPart === 'glass');
  assert.ok(pane);
  assert.equal(pane.material, glass);
});
