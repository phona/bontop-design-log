import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { PlumbingPoint, ResolvedRoom, ResolvedWall, SceneElement, ShowerInterface, WallSide } from '../../shared/types.js';
import type { PointWall } from '../../shared/point-placement.js';
import {
  pipeBoxNicheGeometry,
  pipeBoxWallGeometry,
  resolveShowerColdHotMidpoint,
  showerInterfaceEnvelope,
  type PipeBoxElement,
} from '../../shared/render/PipeBoxNicheGeometry.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { computeLayoutBounds } from '../../shared/render/layout-bounds.js';
import { buildFloorPlan } from '../../shared/plan/floor-plan.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import { validateShowerNicheRelations } from '../../shared/spatial-validation.js';

const WALLS: ResolvedWall[] = [
  { id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, height: 2.8, thickness: 0.215, line_datum: 'centerline' },
  { id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, height: 2.8, thickness: 0.12, line_datum: 'centerline' },
];
const POINT_WALLS = new Map<string, PointWall>(WALLS.map((wall) => [wall.id, {
  id: wall.id,
  thickness: wall.thickness,
  line_datum: wall.line_datum,
  segments: [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }],
}]));
const TILE_BANDS = [{
  id: 'walltile_gbath_east_shower', wall: 'w_gbath_east', room: 'guest_bath',
  along: [0.3275, 1.1425] as [number, number], height: 2.5,
}];
const ROOM: ResolvedRoom = {
  id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74,
  height: 2.8, type: 'private', boundary_count: 4,
};
const WALL_ELEMENTS: SceneElement[] = WALLS.map((wall) => ({
  type: 'wall', id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2,
  thickness: wall.thickness, line_datum: wall.line_datum,
}));

function makeBox(width = 0.20): PipeBoxElement {
  return {
    id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
    pipes: 1, width, depth: 0.20, faces: 3, bottom: 0, top: 2.50, pipeDiameterMm: 110,
    wall: 'w_gbath_east', wall_side: 'west', along_start: 0.1275,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'pipe_box_gbath_riser', edge: 'south', offset: 0 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.075 },
      },
      bottom: 1.40, height: 0.35, layers: 1,
    },
    status: 'inferred',
  };
}

function makePlumbing(overrides: Partial<ShowerInterface> = {}, along = 0.6425): PlumbingPoint[] {
  const value: ShowerInterface = { valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06, ...overrides };
  return [
    {
      id: 'shower_gbath', room: 'guest_bath', type: 'shower', wall: 'w_gbath_east', wallSide: 'west',
      along, face_offset: -0.06, height: 1.0, water_temp: 'mixed', interface: value,
    },
    {
      id: 'shower_gbath_cold_inlet', room: 'guest_bath', type: 'shower_inlet',
      along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west', face_offset: -0.06,
      height: 1.0, water_temp: 'cold',
    },
    { id: 'drain_riser_guest_bath', room: 'guest_bath', type: 'drain_riser', absolute: true, x: 7.38, z: 1.48 },
  ];
}

function makeDoor(frameSide: WallSide = 'south'): Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }> {
  return {
    id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
    end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, open: true, stack_side: 'east', frame_side: frameSide,
    frame_depth: 0.08, leaf_thickness: 0.008,
  };
}

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
}

test('居中版壁龛：L=0.20/0.25 得净宽 0.315/0.265，北边贴包管南面', () => {
  for (const [width, expected] of [[0.20, 0.315], [0.25, 0.265]] as const) {
    const geometry = pipeBoxNicheGeometry(makeBox(width), makePlumbing(), POINT_WALLS);
    close(geometry.alongNorth, 0.1275 + width, 'north');
    close(geometry.alongSouth, 0.6425, 'south');
    close(geometry.width, expected, 'width');
    close(geometry.midpointAlong, 0.7175, 'shower midpoint');
    close(geometry.bottom, 1.40, 'bottom');
    close(geometry.top, 1.75, 'top');
    assert.equal(geometry.layers, 1);
  }
});

test('冷热水口中点移动后净宽按南北沿位关系变化，不绑定 0.515 跨度', () => {
  for (const [hostAlong, expectedSouth, expectedWidth] of [
    [0.5925, 0.5925, 0.265],
    [0.6675, 0.6675, 0.34],
  ] as const) {
    const geometry = pipeBoxNicheGeometry(makeBox(), makePlumbing({}, hostAlong), POINT_WALLS);
    close(geometry.alongNorth, 0.3275, 'north');
    close(geometry.alongSouth, expectedSouth, 'south');
    close(geometry.width, expectedWidth, 'width');
    close(geometry.width, geometry.alongSouth - geometry.alongNorth, 'derived width');
  }
});

test('L>0.25 fail-closed；不钳位、不缩小壁龛', () => {
  assert.throws(() => pipeBoxNicheGeometry(makeBox(0.26), makePlumbing(), POINT_WALLS), /L=0\.260m > 0\.25m/);
});

test('深度取包管 depth、前脸齐平；墙锚包管与壁龛共用完成面', () => {
  const box = makeBox();
  const boxGeometry = pipeBoxWallGeometry(box, POINT_WALLS)!;
  const niche = pipeBoxNicheGeometry(box, makePlumbing(), POINT_WALLS);
  close(boxGeometry.frontCenter.x, 7.293, 'box front x');
  close(niche.frontCenter.x, 7.293, 'niche front x');
  close(niche.depth, box.depth, 'niche depth');
  close(niche.center.x, 7.193, 'niche centre x');
  close(niche.center.z, 1.8425, 'niche centre z');
  close(niche.bottom + niche.height / 2, 1.575, 'niche centre y');
  close(niche.rotationY, -Math.PI / 2, 'niche rotation');
  close(niche.aabb.minX, 7.093, 'niche aabb minX');
  close(niche.aabb.maxX, 7.293, 'niche aabb maxX');
});

test('冷热水口中点由 along_host 解出，杆区与开关包络由此展开', () => {
  const midpoint = resolveShowerColdHotMidpoint('shower_gbath', makePlumbing(), POINT_WALLS);
  close(midpoint.along, 0.7175, 'midpoint along');
  close(midpoint.z, 2.075, 'midpoint z');
  const envelope = showerInterfaceEnvelope(midpoint.along, { valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06 });
  close(envelope.railNorthAlong - 0.6425, 0.045, 'rail/niche gap');
  close(0.9925 - envelope.valveSouthAlong, 0.08, 'valve/door gap');
});

test('spatial verifier：F3/F4 与杆区净空正反例，门框侧别不改变壁龛南边', () => {
  const box = makeBox();
  const base = { elements: [...WALL_ELEMENTS, box, makeDoor()] as SceneElement[], walls: POINT_WALLS };
  assert.deepEqual(validateShowerNicheRelations({ ...base, plumbing: makePlumbing(), tileBands: TILE_BANDS }), []);
  assert.deepEqual(validateShowerNicheRelations({ ...base, elements: [...WALL_ELEMENTS, box, makeDoor('north')], plumbing: makePlumbing(), tileBands: TILE_BANDS }), []);
  close(pipeBoxNicheGeometry(box, makePlumbing(), POINT_WALLS).alongSouth, 0.6425, 'frame-independent south');

  const rail = validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ rail_max_width: 0.15 }), tileBands: TILE_BANDS });
  assert.ok(rail.some((issue) => issue.code === 'shower_rail_niche_clearance'));
  const vertical = validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ valve_top_max: 1.13 }), tileBands: TILE_BANDS });
  assert.ok(vertical.some((issue) => issue.code === 'shower_valve_niche_vertical_clearance'));
  const door = validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ valve_max_width: 0.41 }), tileBands: TILE_BANDS });
  assert.ok(door.some((issue) => issue.code === 'shower_valve_door_clearance'));
  const tooWide = validateShowerNicheRelations({ ...base, elements: [...WALL_ELEMENTS, makeBox(0.26), makeDoor()], plumbing: makePlumbing(), tileBands: TILE_BANDS });
  assert.ok(tooWide.some((issue) => issue.code === 'shower_niche_geometry_invalid'));
});

test('正常 SceneBuilder 与 bounds 不出壁龛；拆改检视层出包管+壁龛幽灵体', () => {
  const box = makeBox();
  const door = makeDoor();
  const scene = buildScene({
    rooms: [ROOM], walls: WALLS, elements: [...WALL_ELEMENTS, box, door], furnishings: {}, plumbing: makePlumbing(), tileBands: TILE_BANDS,
  } as any);
  const exportIds: string[] = [];
  scene.exportRoot.traverse((object) => {
    if (object.userData?.objectId) exportIds.push(String(object.userData.objectId));
  });
  assert.equal(exportIds.some((id) => id.endsWith(':niche')), false);
  const niche = scene.viewOnlyRoot.getObjectByName('pipe_box_gbath_riser:niche');
  assert.ok(niche instanceof THREE.Mesh);
  assert.equal(niche.userData.targetType, 'pipe_box_niche');
  assert.equal(niche.userData.renovationStatus, 'inferred');
  close(niche.position.x, 7.193, 'ghost x');
  close(niche.position.z, 1.8425, 'ghost z');
  assert.deepEqual(scene.report.unsupported, []);

  const boundsInput = { rooms: [{ x: ROOM.x, z: ROOM.z, width: ROOM.width, depth: ROOM.depth }] };
  assert.deepEqual(
    computeLayoutBounds({ ...boundsInput, elements: [...WALL_ELEMENTS, box] }),
    computeLayoutBounds({ ...boundsInput, elements: WALL_ELEMENTS }),
  );
  assert.deepEqual(
    buildFloorPlan({ walls: WALLS, rooms: [ROOM], sceneElements: [...WALL_ELEMENTS, box, door] }),
    buildFloorPlan({ walls: WALLS, rooms: [ROOM], sceneElements: [...WALL_ELEMENTS, door] }),
  );
  assert.deepEqual(
    buildProjectDxf({ house: { rooms: [ROOM], sceneElements: [...WALL_ELEMENTS, box, door], anchorWalls: WALLS } }),
    buildProjectDxf({ house: { rooms: [ROOM], sceneElements: [...WALL_ELEMENTS, door], anchorWalls: WALLS } }),
  );
});
