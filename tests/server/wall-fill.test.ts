import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlay, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

const MG: any = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8'));

test('wall_fill schema requires blocker for inferred status', () => {
  const base = {
    id: 'bad_fill',
    type: 'wall_fill',
    wall: 'w_st_east',
    room: 'living_dining',
    wall_side: 'east',
    along: [0, 1],
    bottom: 0,
    height: 2.9,
    thickness: 0.1,
    status: 'inferred',
  };
  assert.throws(() => parseOverlay(JSON.stringify({ version: 1, elements: [base] })), /blocker/);
});

test('2026-12-10 西墙不做回填：living_west_step_fill 已删，西墙保留 100mm 台阶', () => {
  // 业主 2026-12-10 21:53 定西墙不砌墙、不做回填，电视放移动架停西墙；找平层 blocker 的
  // reverses_if（业主决定保留台阶）已触发。结构墙（225/325mm）与房间边界不动：薄段墙脸
  // 仍为 x=7.3755，移动架后脚（x 7.425）离墙脸约 0.05m；若留找平层（面 7.4755）反而压住架脚。
  const overlay = parseOverlayFiles();
  const fill = overlay.elements.find((element): element is Extract<SceneElement, { type: 'wall_fill' }> => element.type === 'wall_fill' && element.id === 'living_west_step_fill');
  assert.equal(fill, undefined, 'living_west_step_fill 必须已删除，不许留找平层');

  const layout = resolveLayout(MG);
  const wall = layout.walls.find((candidate: any) => candidate.id === 'w_st_east');
  assert.ok(wall);
  assert.equal(wall.thickness, 0.225);
  assert.equal(wall.x1, 7.263);
  assert.equal(wall.x2, 7.263);
});

test('wall_fill 通用 3D 装配：沿墙区间 / 墙侧 / 完成面偏移 / 高度（合成 overlay）', () => {
  // 2026-12-14：`living_west_step_fill` 删除后 wall_fill 的通用装配一度零覆盖，本条用合成
  // 声明重建（同宿主墙 w_st_east 东脸、厚度 0.10、沿墙 [0, 2.705]、高 2.909），断言与
  // 2026-12-05 原声明（x 7.3755→7.4755、z 5.51→8.215、y 0→2.909）同构。
  const synthetic = {
    id: 'synthetic_west_step_fill',
    type: 'wall_fill',
    wall: 'w_st_east',
    room: 'living_dining',
    wall_side: 'east',
    along: [0, 2.705],
    bottom: 0,
    height: 2.909,
    thickness: 0.10,
    status: 'inferred',
    blocker: {
      kind: 'site_measurement',
      owner: ['设计', '量房'],
      trigger: '合成 overlay 测试夹具，不涉及现场事件',
      reverses_if: '合成夹具随本测试删除即反转',
      rationale: '为覆盖 wall_fill 3D 装配而构造的声明，不是施工配置',
    },
  };
  const overlay = parseOverlay(JSON.stringify({ version: 1, elements: [synthetic] }));
  const layout = resolveLayout(MG);
  const merged = mergeSceneElements(layout.walls as any, overlay);
  const scene = buildScene({
    walls: layout.walls,
    rooms: layout.rooms,
    elements: merged,
    furnishings: {},
  } as any);

  const meshes: THREE.Mesh[] = [];
  scene.exportRoot.traverse((object: any) => {
    if (object.userData?.type === 'wall_fill' && String(object.userData.objectId).startsWith('synthetic_west_step_fill')) {
      meshes.push(object as THREE.Mesh);
    }
  });
  assert.equal(meshes.length, 1);
  const box = new THREE.Box3().setFromObject(meshes[0]);
  const { min, max } = box;
  assert.ok(Math.abs(min.x - 7.3755) < 1e-6, `fill min x ${min.x}`);
  assert.ok(Math.abs(max.x - 7.4755) < 1e-6, `fill max x ${max.x}`);
  assert.ok(Math.abs(min.z - 5.51) < 1e-6, `fill min z ${min.z}`);
  assert.ok(Math.abs(max.z - 8.215) < 1e-6, `fill max z ${max.z}`);
  assert.ok(Math.abs(min.y - 0) < 1e-6, `fill min y ${min.y}`);
  assert.ok(Math.abs(max.y - 2.909) < 1e-6, `fill max y ${max.y}`);
});
