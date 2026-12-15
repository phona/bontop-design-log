import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildCliHouseScene } from '../../scripts/render/cli-house-scene.js';
import { pipeBoxStateIdOf, sourcePipeBoxIdOf } from '../../shared/package-scope.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { PipeBoxElement } from '../../shared/render/PipeBoxNicheGeometry.js';
import type { ResolvedWall } from '../../shared/types.js';

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
}

test('客卫正常视图：0.865m 砌体柱由 4 块围合 0.199×0.60 空腔，主卫/厨房盒仍不进正常视图', () => {
  const scene = buildCliHouseScene();
  const root = scene.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser');
  assert.ok(root instanceof THREE.Group);
  for (const part of ['north', 'south', 'below', 'above']) {
    const piece = root.getObjectByName(`pipe_box:pipe_box_gbath_riser:body:${part}`) as THREE.Mesh;
    assert.ok(piece instanceof THREE.Mesh, `missing body:${part}`);
    assert.equal(piece.userData.objectId, 'pipe_box:pipe_box_gbath_riser:body');
    assert.equal(piece.userData.part, `body-${part}`);
    close((piece.geometry as THREE.BoxGeometry).parameters.depth, 0.20, `${part} depth`);
  }
  const north = root.getObjectByName('pipe_box:pipe_box_gbath_riser:body:north') as THREE.Mesh;
  close((north.geometry as THREE.BoxGeometry).parameters.width, 0.588, 'north pier width 0.7155-0.1275');
  close((north.geometry as THREE.BoxGeometry).parameters.height, 2.50, 'north pier height');
  const south = root.getObjectByName('pipe_box:pipe_box_gbath_riser:body:south') as THREE.Mesh;
  close((south.geometry as THREE.BoxGeometry).parameters.width, 0.078, 'south pier width 0.9925-0.9145');
  const below = root.getObjectByName('pipe_box:pipe_box_gbath_riser:body:below') as THREE.Mesh;
  close((below.geometry as THREE.BoxGeometry).parameters.width, 0.199, 'cavity width');
  close((below.geometry as THREE.BoxGeometry).parameters.height, 1.20, 'cavity bottom');
  const above = root.getObjectByName('pipe_box:pipe_box_gbath_riser:body:above') as THREE.Mesh;
  close((above.geometry as THREE.BoxGeometry).parameters.height, 0.70, 'cavity top to 2.50');
  close(north.position.z, 1.779, 'north pier centre z');

  const niche = root.getObjectByName('pipe_box:pipe_box_gbath_riser:niche');
  assert.ok(niche instanceof THREE.Group);
  close(niche.position.x, 7.193, 'niche centre x');
  close(niche.position.z, 2.1725, 'niche centre z');
  close(niche.position.y, 1.50, 'niche centre y');
  const shelf = niche.getObjectByName('pipe_box:pipe_box_gbath_riser:niche:shelf') as THREE.Mesh;
  assert.ok(shelf instanceof THREE.Mesh);
  close((shelf.geometry as THREE.BoxGeometry).parameters.height, 0.01, 'shelf thickness');
  for (const part of ['niche-bottom', 'niche-top', 'niche-north-side', 'niche-south-side']) {
    assert.equal(niche.getObjectByName(`pipe_box:pipe_box_gbath_riser:niche:${part}`), undefined, `旧零厚度面 ${part} 必须删除`);
  }

  const normalPipeBoxes = new Set<string>();
  scene.exportRoot.traverse((object) => {
    const objectId = String(object.userData?.objectId ?? '');
    if (objectId.startsWith('pipe_box:')) normalPipeBoxes.add(sourcePipeBoxIdOf(objectId));
  });
  assert.deepEqual([...normalPipeBoxes], ['pipe_box_gbath_riser']);
});

test('空腔开口朝房间：从房间侧打射线不命中封口面，空腔下方命中柱体前脸', () => {
  const scene = buildCliHouseScene();
  const root = scene.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser');
  assert.ok(root instanceof THREE.Group);
  scene.exportRoot.updateMatrixWorld(true);
  const through = new THREE.Raycaster(new THREE.Vector3(6.0, 1.40, 2.1725), new THREE.Vector3(1, 0, 0));
  assert.equal(through.intersectObject(root, true).length, 0, '空腔中心不应命中任何封口面');
  const below = new THREE.Raycaster(new THREE.Vector3(6.0, 1.10, 2.1725), new THREE.Vector3(1, 0, 0));
  const hits = below.intersectObject(root, true);
  assert.ok(hits.length > 0, '空腔下方应有柱体前脸');
  assert.ok(Math.abs(hits[0].point.x - 7.093) < 1e-5, `柱体前脸 x: ${hits[0].point.x}`);
  assert.equal(hits[0].object.userData.part, 'body-below');
});

test('砌体柱渲染跟随宿主墙与 column_width 变化，不在渲染层钉死坐标', () => {
  const build = (wallX: number, columnWidth: number) => {
    const wall: ResolvedWall = {
      id: 'w_gbath_east', x1: wallX, z1: 1.3575, x2: wallX, z2: 4.0975,
      height: 2.8, thickness: 0.215, line_datum: 'centerline',
    };
    const box: PipeBoxElement = {
      id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
      pipes: 2, width: 0.41, column_width: columnWidth, depth: 0.20, faces: 2, bottom: 0, top: 2.50, pipeDiameterMm: 110,
      wall: wall.id, wall_side: 'west', along_start: 0.1275,
    };
    return buildScene({ rooms: [], walls: [wall], elements: [box], furnishings: {} });
  };
  const baseline = build(7.4005, 0.865);
  const moved = build(7.6005, 0.90);
  const baselineSouth = baseline.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser:body:full') as THREE.Mesh;
  const movedSouth = moved.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser:body:full') as THREE.Mesh;
  assert.ok(baselineSouth instanceof THREE.Mesh);
  assert.ok(movedSouth instanceof THREE.Mesh);
  close(movedSouth.position.x - baselineSouth.position.x, 0.20, 'host wall delta');
  close((baselineSouth.geometry as THREE.BoxGeometry).parameters.width, 0.865, 'baseline column width');
  close((movedSouth.geometry as THREE.BoxGeometry).parameters.width, 0.90, 'declared column width mutation');
  close((movedSouth.geometry as THREE.BoxGeometry).parameters.depth, 0.20, 'declared depth');
});

test('包管状态 id 与工作包裸 id 显式桥接，两种查法都命中', () => {
  assert.equal(sourcePipeBoxIdOf('pipe_box:pipe_box_gbath_riser'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('pipe_box:pipe_box_gbath_riser:niche'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('pipe_box:pipe_box_gbath_riser:body:north'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('pipe_box_gbath_riser:modify'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('electrical:sock_gbath'), 'electrical:sock_gbath');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:niche'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:niche:shelf'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:body:north'), 'pipe_box:pipe_box_gbath_riser');
});
