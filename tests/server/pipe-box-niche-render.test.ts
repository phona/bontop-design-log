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

test('客卫正常视图：0.41m 包管柱与两层壁龛只认解算结果，主卫/厨房盒仍不进正常视图', () => {
  const scene = buildCliHouseScene();
  const root = scene.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser');
  assert.ok(root instanceof THREE.Group);
  const body = root.getObjectByName('pipe_box:pipe_box_gbath_riser:body') as THREE.Mesh;
  assert.ok(body instanceof THREE.Mesh);
  const bodyGeometry = body.geometry as THREE.BoxGeometry;
  close(bodyGeometry.parameters.width, 0.41, 'model box width');
  close(bodyGeometry.parameters.depth, 0.20, 'model box depth');
  close(bodyGeometry.parameters.height, 2.50, 'model box height');
  close(body.position.x, 7.193, 'box center x');
  close(body.position.z, 1.690, 'box center z');

  const niche = root.getObjectByName('pipe_box:pipe_box_gbath_riser:niche');
  assert.ok(niche instanceof THREE.Group);
  close(niche.position.x, 7.193, 'niche center x');
  close(niche.position.z, 2.176, 'niche center z');
  close(niche.position.y, 1.70, 'niche center y');
  for (const part of ['niche-bottom', 'niche-top', 'niche-north-side', 'niche-south-side', 'shelf']) {
    assert.ok(niche.getObjectByName(`pipe_box:pipe_box_gbath_riser:niche:${part}`), `missing ${part}`);
  }
  assert.equal(niche.getObjectByName('pipe_box:pipe_box_gbath_riser:niche:front'), undefined);

  const normalPipeBoxes = new Set<string>();
  scene.exportRoot.traverse((object) => {
    const objectId = String(object.userData?.objectId ?? '');
    if (objectId.startsWith('pipe_box:')) normalPipeBoxes.add(sourcePipeBoxIdOf(objectId));
  });
  assert.deepEqual([...normalPipeBoxes], ['pipe_box_gbath_riser']);
});

test('壁龛开口朝房间：从房间侧沿墙法线打射线先命中底板，不命中封口面', () => {
  const scene = buildCliHouseScene();
  const niche = scene.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser:niche');
  assert.ok(niche instanceof THREE.Group);
  scene.exportRoot.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(6.093, 1.40, 2.176),
    new THREE.Vector3(1, 0, 0),
  );
  const hits = raycaster.intersectObject(niche, true);
  assert.ok(hits.length > 0, 'niche raycast returned no hit');
  assert.equal(hits[0].object.userData.part, 'niche-bottom');
});

test('包管渲染跟随宿主墙与声明尺寸变化，不在渲染层钉死坐标', () => {
  const build = (wallX: number, width: number) => {
    const wall: ResolvedWall = {
      id: 'w_gbath_east', x1: wallX, z1: 1.3575, x2: wallX, z2: 4.0975,
      height: 2.8, thickness: 0.215, line_datum: 'centerline',
    };
    const box: PipeBoxElement = {
      id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
      pipes: 2, width, depth: 0.20, faces: 2, bottom: 0, top: 2.50, pipeDiameterMm: 110,
      wall: wall.id, wall_side: 'west', along_start: 0.1275,
    };
    return buildScene({ rooms: [], walls: [wall], elements: [box], furnishings: {} });
  };
  const baseline = build(7.4005, 0.41);
  const moved = build(7.6005, 0.46);
  const baselineBody = baseline.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser:body') as THREE.Mesh;
  const movedBody = moved.exportRoot.getObjectByName('pipe_box:pipe_box_gbath_riser:body') as THREE.Mesh;
  assert.ok(baselineBody instanceof THREE.Mesh);
  assert.ok(movedBody instanceof THREE.Mesh);
  close(movedBody.position.x - baselineBody.position.x, 0.20, 'host wall delta');
  close((movedBody.geometry as THREE.BoxGeometry).parameters.width, 0.46, 'declared width mutation');
  close((movedBody.geometry as THREE.BoxGeometry).parameters.depth, 0.20, 'declared depth');
});

test('包管状态 id 与工作包裸 id 显式桥接，两种查法都命中', () => {
  assert.equal(sourcePipeBoxIdOf('pipe_box:pipe_box_gbath_riser'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('pipe_box:pipe_box_gbath_riser:niche'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('pipe_box_gbath_riser:modify'), 'pipe_box_gbath_riser');
  assert.equal(sourcePipeBoxIdOf('electrical:sock_gbath'), 'electrical:sock_gbath');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:niche'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:niche:shelf'), 'pipe_box:pipe_box_gbath_riser');
  assert.equal(pipeBoxStateIdOf('pipe_box:pipe_box_gbath_riser:body'), 'pipe_box:pipe_box_gbath_riser');
});
