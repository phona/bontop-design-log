import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { load as parseYaml } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import type { PlumbingPoint } from '../../shared/types.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlay, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

const MG: any = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8'));

test('wall_fill schema accepts the declared west wall finish layer and requires blocker for inferred status', () => {
  const overlay = parseOverlayFiles();
  const fill = overlay.elements.find((element): element is Extract<SceneElement, { type: 'wall_fill' }> => element.type === 'wall_fill' && element.id === 'living_west_step_fill');
  assert.ok(fill);
  assert.equal(fill.wall, 'w_st_east');
  assert.equal(fill.wall_side, 'east');
  assert.equal(fill.thickness, 0.10);
  assert.ok(fill.blocker);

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

test('wall_fill renders the 100mm living-side finish layer without moving the structural wall', () => {
  const layout = resolveLayout(MG);
  const merged = mergeSceneElements(layout.walls as any, parseOverlayFiles());
  const scene = buildScene({
    walls: layout.walls,
    rooms: layout.rooms,
    elements: merged,
    furnishings: {},
    plumbing: parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as PlumbingPoint[],
    pointWalls: buildPlacementIndexes({ geometry: { walls: ProjectCatalog.load('.').getWalls() }, furnishings: {} }).pointWalls,
  } as any);

  const meshes: THREE.Mesh[] = [];
  scene.exportRoot.traverse((object: any) => {
    if (object.userData?.type === 'wall_fill' && String(object.userData.objectId).startsWith('living_west_step_fill')) {
      meshes.push(object as THREE.Mesh);
    }
  });
  assert.equal(meshes.length, 1);
  const box = new THREE.Box3().setFromObject(meshes[0]);
  const min = box.min;
  const max = box.max;
  assert.ok(Math.abs(min.x - 7.3755) < 1e-6, `fill min x ${min.x}`);
  assert.ok(Math.abs(max.x - 7.4755) < 1e-6, `fill max x ${max.x}`);
  assert.ok(Math.abs(min.z - 5.51) < 1e-6, `fill min z ${min.z}`);
  assert.ok(Math.abs(max.z - 8.215) < 1e-6, `fill max z ${max.z}`);
  assert.ok(Math.abs(min.y - 0) < 1e-6, `fill min y ${min.y}`);
  assert.ok(Math.abs(max.y - 2.909) < 1e-6, `fill max y ${max.y}`);

  const wall = layout.walls.find((candidate: any) => candidate.id === 'w_st_east');
  assert.ok(wall);
  assert.equal(wall.thickness, 0.225);
  assert.equal(wall.x1, 7.263);
  assert.equal(wall.x2, 7.263);
});
