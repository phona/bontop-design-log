import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { PlumbingPoint, ResolvedRoom, SceneElement } from '../../shared/types.js';
import {
  resolveMultiPanelSlidingDoorAssembly,
  type MultiPanelSlidingDoorElement,
  type MultiPanelSlidingDoorWall,
} from '../../shared/render/MultiPanelSlidingDoorGeometry.js';
import { buildScene, FLOOR_Y } from '../../shared/render/SceneBuilder.js';
import { multiPanelSlidingDoorOpenObbs } from '../../shared/penetration/envelopes.js';
import { resolvePlumbingHeightResolution } from '../../shared/plumbing-height.js';

const walls: MultiPanelSlidingDoorWall[] = [
  { id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, thickness: 0.12, line_datum: 'centerline' },
  { id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' },
  { id: 'w_balc_south', x1: 5.8005, z1: 1.3575, x2: 7.4005, z2: 1.3575, thickness: 0.255, line_datum: 'centerline', rooms: ['guest_bath', 'balcony'] },
];

const room: ResolvedRoom = {
  id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74,
  height: 2.8, type: 'private', boundary_count: 4,
};

function door(overrides: Partial<MultiPanelSlidingDoorElement> = {}): MultiPanelSlidingDoorElement {
  return {
    id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
    end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, leaf_bottom_gap: 0.005, open: true,
    stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
    wet_floor_step: {
      height: 0.03, bevel_width: 0.01, north_wall: 'w_balc_south', north_wall_side: 'south',
      plumbing_point_ids: ['drain_gbath_shower'],
    },
    ...overrides,
  };
}

function plumbing(height = 0.02): PlumbingPoint[] {
  return [{ id: 'drain_gbath_shower', room: 'guest_bath', type: 'drain', absolute: true, x: 6.30, z: 2.00, height, drain_dn: 50 }];
}

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
}

test('台阶按 plan→step→vertical 解算：湿区 1.485–2.35，门扇底 0.040、顶 2.140', () => {
  assert.throws(() => buildScene({ rooms: [room], walls: walls as any, elements: [door()] }), /需要 plumbing 上下文/);
  const assembly = resolveMultiPanelSlidingDoorAssembly(door(), walls, [room], FLOOR_Y);
  close(assembly.step!.wetRect.minX, 5.8154, 'wet west');
  close(assembly.step!.wetRect.maxX, 7.293, 'wet east');
  close(assembly.step!.wetRect.minZ, 1.485, 'wet north');
  close(assembly.step!.wetRect.maxZ, 2.35, 'wet south');
  close(assembly.step!.topY, 0.035, 'step top');
  close(assembly.step!.section.dryBottom.z, 2.36, 'bevel dry edge');
  close(assembly.vertical.leafBottom, 0.040, 'leaf bottom');
  close(assembly.vertical.leafTop, 2.140, 'leaf top');
  close(assembly.vertical.trackCenter, 2.170, 'track center');
  close(assembly.vertical.postBottom, FLOOR_Y, 'post bottom');
  close(assembly.vertical.postTop, 2.140, 'post top');

  const noStep = resolveMultiPanelSlidingDoorAssembly(door({ wet_floor_step: undefined }), walls, [room], FLOOR_Y);
  close(noStep.vertical.leafBottom, 0.010, 'no-step leaf bottom');
});

test('错房、错侧、越界与斜面超框带全部 fail-closed', () => {
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(door({ room: 'master_bath' }), walls, [room], FLOOR_Y), /房间/);
  const wrongSide = door();
  wrongSide.wet_floor_step!.north_wall_side = 'north';
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(wrongSide, walls, [room], FLOOR_Y), /不朝湿区/);
  const tooWide = door();
  tooWide.wet_floor_step!.bevel_width = 0.081;
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(tooWide, walls, [room], FLOOR_Y), /超过 frame_depth/);
  const zeroHeight = door();
  zeroHeight.wet_floor_step!.height = 0;
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(zeroHeight, walls, [room], FLOOR_Y), /height 必须 > 0/);
  const narrowRoom = { ...room, width: 1.0 };
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(door(), walls, [narrowRoom], FLOOR_Y), /越出房间/);
  assert.throws(() => resolveMultiPanelSlidingDoorAssembly(door(), walls, undefined as never, FLOOR_Y));
});

test('正常视图台阶覆盖整个湿区，门 mesh 与 OBB 同竖向，地漏顶面=0.055', () => {
  const element = door();
  const points = plumbing();
  const result = buildScene({ rooms: [room], walls: walls as any, elements: [element], plumbing: points });
  result.scene.updateMatrixWorld(true);
  const group = result.index.multiPanelSlidingDoorGroups.get(element.id)!;
  const step = group.getObjectByName(`multi_panel_sliding_door:${element.id}:wet-floor-step`) as THREE.Mesh;
  assert.ok(step);
  const stepBounds = new THREE.Box3().setFromObject(step);
  close(stepBounds.min.x, 5.8154, 'step west');
  close(stepBounds.max.x, 7.293, 'step east');
  close(stepBounds.min.z, 1.485, 'step north');
  close(stepBounds.max.z, 2.36, 'step bevel south');
  close(stepBounds.min.y, FLOOR_Y, 'step bottom');
  close(stepBounds.max.y, 0.035, 'step top');
  assert.equal(step.userData.objectId, element.id, 'step must use the door host id for package/state lookup');
  assert.equal(step.userData.sourceObjectId, element.id);
  assert.equal(step.userData.type, 'wet_floor_step');
  assert.equal(step.userData.noBatch, true);

  // AABB 不能证明斜面方向：直接核对截面顶点与索引面，顶面在门线处仍为 topY，
  // 只有干区侧 0.01m 从 topY 降到 bottomY；接反时这里必红。
  const position = step.geometry.getAttribute('position');
  const index = step.geometry.getIndex()!;
  const vertexY = (vertex: number) => position.getY(vertex);
  close(position.getZ(0), 1.485, 'section north bottom z');
  close(position.getZ(1), 1.485, 'section north top z');
  close(position.getZ(2), 2.35, 'section door top z');
  close(position.getZ(3), 2.36, 'section dry bottom z');
  close(vertexY(0), FLOOR_Y, 'section north bottom y');
  close(vertexY(1), 0.035, 'section north top y');
  close(vertexY(2), 0.035, 'section door top y');
  close(vertexY(3), FLOOR_Y, 'section dry bottom y');
  const triangles = Array.from({ length: index.count / 3 }, (_, triangleIndex) => [
    index.getX(triangleIndex * 3),
    index.getX(triangleIndex * 3 + 1),
    index.getX(triangleIndex * 3 + 2),
  ]);
  for (const triangle of triangles.slice(0, 2)) {
    for (const vertex of triangle) close(vertexY(vertex), 0.035, 'flat top triangle');
  }
  for (const triangle of triangles.slice(2, 4)) {
    for (const vertex of triangle) {
      const z = position.getZ(vertex);
      if (Math.abs(z - 2.35) < 1e-6) close(vertexY(vertex), 0.035, 'bevel wet-edge y');
      else if (Math.abs(z - 2.36) < 1e-6) close(vertexY(vertex), FLOOR_Y, 'bevel dry-edge y');
      else assert.fail(`bevel vertex outside declared section: z=${z}`);
    }
  }

  const leafBottomMesh = group.getObjectByName(`multi_panel_sliding_door:${element.id}:bar:0:-1`) as THREE.Mesh;
  const leafTopMesh = group.getObjectByName(`multi_panel_sliding_door:${element.id}:bar:0:1`) as THREE.Mesh;
  const leafBottomBounds = new THREE.Box3().setFromObject(leafBottomMesh);
  const leafTopBounds = new THREE.Box3().setFromObject(leafTopMesh);
  close(leafBottomBounds.min.y, 0.040, 'leaf bottom');
  close(leafTopBounds.max.y, 2.140, 'leaf top');
  const obb = multiPanelSlidingDoorOpenObbs(element, walls, [room], FLOOR_Y)[0];
  close(obb.center.y - obb.half[1], leafBottomBounds.min.y, 'OBB bottom');
  close(obb.center.y + obb.half[1], leafTopBounds.max.y, 'OBB top');

  const drain = result.index.plumbing.get('plumbing:drain_gbath_shower')!;
  const drainBounds = new THREE.Box3().setFromObject(drain);
  close(drainBounds.max.y, 0.055, 'drain top');
  close(result.index.plumbingHeights.heights.get('drain_gbath_shower')!, 0.055, 'resolved drain height');
});

test('台阶高度联动门扇与地漏，其他房间地面仍为 FLOOR_Y', () => {
  const element = door();
  element.wet_floor_step!.height = 0.05;
  const otherRoom: ResolvedRoom = { id: 'dry_room', name: '干房', x: 0, z: 0, width: 2, depth: 2, height: 2.8, type: 'public', boundary_count: 4 };
  const result = buildScene({ rooms: [room, otherRoom], walls: walls as any, elements: [element], plumbing: plumbing() });
  result.scene.updateMatrixWorld(true);
  const group = result.index.multiPanelSlidingDoorGroups.get(element.id)!;
  const leafBottomMesh = group.getObjectByName(`multi_panel_sliding_door:${element.id}:bar:0:-1`) as THREE.Mesh;
  const leafBottomBounds = new THREE.Box3().setFromObject(leafBottomMesh);
  close(leafBottomBounds.min.y, 0.060, 'raised leaf bottom');
  const drainBounds = new THREE.Box3().setFromObject(result.index.plumbing.get('plumbing:drain_gbath_shower')!);
  close(drainBounds.max.y, 0.075, 'raised drain top');
  const dryFloor = result.exportRoot.getObjectByName('floor:dry_room') as THREE.Mesh;
  close(dryFloor.position.y, FLOOR_Y, 'unrelated room floor');
});

test('湿区标高解析缺点位、缺声明高度、重复归属均抛错', () => {
  const base = { elements: [door()] as SceneElement[], walls, rooms: [room], dryFloorY: FLOOR_Y };
  assert.throws(() => resolvePlumbingHeightResolution({ ...base, plumbing: [] }), /不存在/);
  assert.throws(() => resolvePlumbingHeightResolution({ ...base, plumbing: [{ ...plumbing()[0], height: undefined }] }), /缺相对湿区地面/);
  const second = door({ id: 'second_door' });
  assert.throws(() => resolvePlumbingHeightResolution({ ...base, elements: [door(), second], plumbing: plumbing() }), /重复归属/);
});
