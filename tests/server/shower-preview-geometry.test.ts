import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { PlumbingPoint, ResolvedRoom, ResolvedWall, SceneElement, ShowerInterface } from '../../shared/types.js';
import type { PointWall } from '../../shared/point-placement.js';
import { ShowerPreviewGeometrySchema, parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { buildInfrastructure } from '../../shared/render/InfrastructureBuilder.js';
import { buildShowerPreview } from '../../shared/render/ShowerPreviewGeometry.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildCliHouseScene } from '../../scripts/render/cli-house-scene.js';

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
const ROOM: ResolvedRoom = {
  id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74,
  height: 2.8, type: 'private', boundary_count: 4,
};
const PREVIEW = {
  valve_body_depth: 0.093,
  valve_body_height: 0.078,
  rail_diameter: 0.022,
  handset_length: 0.13,
  handset_rest_height: 1.8625,
  mount_standoff: 0.20,
  rail_bracket_height: 0.022,
  platform_depth: 0.093,
  valve_bottom: 0.985,
  rail_bottom: 1.281,
  rail_top: 1.950,
};
const INTERFACE: ShowerInterface = {
  valve_max_width: 0.144,
  valve_top_max: 1.063,
  rail_max_width: 0.088,
  handset_side: 'north',
  handset_reach_max: 0.105,
  rail_offset: 0,
  platform_width: 0.35,
  platform_height: 0.022,
  preview_geometry: PREVIEW,
};

function plumbing(): PlumbingPoint[] {
  return [
    {
      id: 'shower_gbath', room: 'guest_bath', type: 'shower', wall: 'w_gbath_east', wallSide: 'west',
      along: 0.5565, face_offset: 0.14, height: 1.0, water_temp: 'mixed', interface: INTERFACE,
    },
    {
      id: 'shower_gbath_cold_inlet', room: 'guest_bath', type: 'shower_inlet',
      along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west', face_offset: 0.14,
      height: 1.0, water_temp: 'cold',
    },
    { id: 'faucet_gbath_vanity', room: 'guest_bath', type: 'faucet', wall: 'w_gbath_east', wallSide: 'west', along: 2.2825, height: 1.0 },
  ];
}

function elements(): SceneElement[] {
  return [
    ...WALLS.map((wall): SceneElement => ({ type: 'wall', id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, thickness: wall.thickness, line_datum: wall.line_datum })),
    {
      id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run', room: 'guest_bath',
      line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
      start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
      end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
      panels: 3, height: 2.10, open: true, stack_side: 'east', frame_side: 'south',
      frame_depth: 0.08, leaf_thickness: 0.008, leaf_bottom_gap: 0.005,
    },
    {
      id: 'pipe_box_gbath_riser', type: 'pipe_box', room: 'guest_bath', riser: 'drain_riser_guest_bath',
      pipes: 2, width: 0.41, column_width: 0.865, depth: 0.20, faces: 2, bottom: 0, top: 2.50, pipeDiameterMm: 110,
      wall: 'w_gbath_east', wall_side: 'west', along_start: 0.1275, shower_mount: 'shower_gbath',
      niche: {
        wall: 'w_gbath_east', wall_side: 'west',
        along: {
          north: { host: 'shower_gbath', edge: 'rail_center', offset: 0.084 },
          south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line', offset: -0.078 },
        },
        bottom: 1.20, height: 0.60, layers: 2, shelf_thickness: 0.01,
      },
    },
  ];
}

function close(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual} != ${expected}`);
}

function countObject(root: THREE.Object3D, objectId: string): number {
  let count = 0;
  root.traverse((object) => { if (object.userData?.objectId === objectId) count++; });
  return count;
}

test('preview_geometry 逐项必填：缺任一字段即被 schema 拒绝', () => {
  assert.deepEqual(ShowerPreviewGeometrySchema.parse(PREVIEW), PREVIEW);
  for (const key of Object.keys(PREVIEW)) {
    const missing: Record<string, unknown> = { ...PREVIEW };
    delete missing[key];
    assert.throws(() => ShowerPreviewGeometrySchema.parse(missing), /./, `missing ${key}`);
  }
  const parsed = parsePlumbingPoints(`- id: shower_gbath
  room: guest_bath
  type: shower
  wall: w_gbath_east
  wall_side: west
  along: 0.5565
  height: 1.0
  interface:
    valve_max_width: 0.144
    valve_top_max: 1.063
    rail_max_width: 0.088
    handset_side: north
    handset_reach_max: 0.105
    rail_offset: 0
    platform_width: 0.35
    platform_height: 0.022
    preview_geometry:
      valve_body_depth: 0.093
      valve_body_height: 0.078
      rail_diameter: 0.022
      handset_length: 0.13
      handset_rest_height: 1.8625
      mount_standoff: 0.20
      rail_bracket_height: 0.022
      platform_depth: 0.093
      valve_bottom: 0.985
      rail_bottom: 1.281
      rail_top: 1.950
`);
  assert.deepEqual(parsed[0].interface?.preview_geometry, PREVIEW);
});

test('专用花洒尺寸全部来自声明；安装面在柱面，实际开关顶超限 fail-closed', () => {
  const points = plumbing();
  const built = buildShowerPreview(points[0], points, POINT_WALLS);
  close(built.geometry.mountFace.x, 7.093, 'mount face x');
  close(built.geometry.valve.width, 0.144, 'valve width');
  close(built.geometry.valve.height, 0.078, 'valve height');
  close(built.geometry.valve.depth, 0.093, 'valve depth');
  close(built.geometry.valve.top, 1.063, 'valve top');
  close(built.geometry.platform!.width, 0.35, 'platform width');
  close(built.geometry.platform!.height, 0.022, 'platform height');
  close(built.geometry.platform!.depth, 0.093, 'platform depth');
  close(built.geometry.platform!.top, 1.085, 'platform top');
  close(built.geometry.rail.diameter, 0.022, 'rail diameter');
  close(built.geometry.rail.bracketHeight, 0.022, 'bracket height');
  close(built.geometry.handset.length, 0.13, 'handset length');
  close(built.geometry.handset.restHeight, 1.8625, 'handset rest height');
  close(built.geometry.handset.centerAlongOffset, -0.105, 'handset north offset');

  const tooTall = structuredClone(points);
  tooTall[0].interface = { ...INTERFACE, preview_geometry: { ...PREVIEW, valve_bottom: 1.0 } };
  assert.throws(() => buildShowerPreview(tooTall[0], tooTall, POINT_WALLS), /实际顶标高 1\.0780 超过 valve_top_max=1\.063/);

  const narrowPlatform = structuredClone(points);
  narrowPlatform[0].interface = { ...INTERFACE, platform_width: 0.12 };
  assert.throws(() => buildShowerPreview(narrowPlatform[0], narrowPlatform, POINT_WALLS), /置物台宽 0\.12 < 开关宽 0\.144/);
});

test('宿主墙移动与 preview_geometry 改动直接传到花洒网格', () => {
  const points = plumbing();
  const baseline = buildShowerPreview(points[0], points, POINT_WALLS);
  const movedWalls = new Map<string, PointWall>();
  for (const [id, wall] of POINT_WALLS) {
    movedWalls.set(id, {
      ...wall,
      segments: wall.segments?.map((segment) => ({ ...segment, x1: segment.x1 + 0.20, x2: segment.x2 + 0.20 })),
    });
  }
  const moved = buildShowerPreview(points[0], points, movedWalls);
  close(moved.group.position.x - baseline.group.position.x, 0.20, 'host wall delta');
  close(moved.geometry.mountFace.x - baseline.geometry.mountFace.x, 0.20, 'solved mount face delta');

  const resizedPoints = structuredClone(points);
  resizedPoints[0].interface = {
    ...INTERFACE,
    preview_geometry: {
      ...PREVIEW,
      valve_body_depth: 0.08,
      valve_body_height: 0.06,
      rail_diameter: 0.020,
      handset_length: 0.12,
      handset_rest_height: 1.86,
      rail_bracket_height: 0.03,
      platform_depth: 0.10,
    },
  };
  const resized = buildShowerPreview(resizedPoints[0], resizedPoints, POINT_WALLS);
  const valve = resized.group.getObjectByName('valve-body') as THREE.Mesh;
  const rail = resized.group.getObjectByName('lift-rail') as THREE.Mesh;
  const bracketTop = resized.group.getObjectByName('rail-bracket-top') as THREE.Mesh;
  const platform = resized.group.getObjectByName('platform-shelf') as THREE.Mesh;
  const handset = resized.group.getObjectByName('handset-silhouette') as THREE.Line;
  assert.ok(valve instanceof THREE.Mesh);
  assert.ok(rail instanceof THREE.Mesh);
  assert.ok(bracketTop instanceof THREE.Mesh);
  assert.ok(platform instanceof THREE.Mesh);
  assert.ok(handset instanceof THREE.Line);
  assert.equal(resized.group.getObjectByName('top-spout-arm'), undefined, '本款无顶喷出水臂');
  assert.equal(resized.group.getObjectByName('top-spout-joint'), undefined, '本款无顶喷弯头');
  close((valve.geometry as THREE.BoxGeometry).parameters.depth, 0.08, 'valve depth mutation');
  close((valve.geometry as THREE.BoxGeometry).parameters.height, 0.06, 'valve height mutation');
  close((rail.geometry as THREE.CylinderGeometry).parameters.radiusTop * 2, 0.020, 'rail diameter mutation');
  close((bracketTop.geometry as THREE.BoxGeometry).parameters.height, 0.03, 'bracket height mutation');
  close((platform.geometry as THREE.BoxGeometry).parameters.depth, 0.10, 'platform depth mutation');
  close(handset.position.y, 1.86, 'handset rest height mutation');
  const handsetPositions = handset.geometry.getAttribute('position');
  close(handsetPositions.getY(1) - handsetPositions.getY(0), 0.12, 'handset length mutation', 1e-6);
});

test('开关体背面贴安装面（柱面）：不埋进柱、也不悬空', () => {
  const result = buildInfrastructure({ electrical: [], plumbing: plumbing(), pointWalls: POINT_WALLS });
  assert.deepEqual(result.placementDiagnostics, []);
  const shower = result.plumbing.find((model) => model.userData.objectId === 'plumbing:shower_gbath');
  assert.ok(shower);
  shower.updateMatrixWorld(true);
  const valve = shower.getObjectByName('plumbing:shower_gbath:valve-body') as THREE.Mesh;
  assert.ok(valve instanceof THREE.Mesh);
  const bounds = new THREE.Box3().setFromObject(valve);
  assert.ok(Math.abs(bounds.max.x - 7.093) < 1e-5, `valve mount-side extreme: ${bounds.max.x}`);
  assert.ok(Math.abs(bounds.min.x - 7.000) < 1e-5, `valve room-side extreme: ${bounds.min.x}`);
});

test('专用花洒只替换客卫一件，其它给排水照旧；direct/CLI 两条建场路径都只有一件', () => {
  const points = plumbing();
  const infrastructure = buildInfrastructure({ electrical: [], plumbing: points, pointWalls: POINT_WALLS });
  assert.equal(infrastructure.plumbing.filter((model) => model.userData.objectId === 'plumbing:shower_gbath').length, 1);
  assert.equal(infrastructure.plumbing.filter((model) => model.userData.objectId === 'plumbing:faucet_gbath_vanity').length, 1);

  const direct = buildScene({ rooms: [ROOM], walls: WALLS, elements: elements(), furnishings: {}, plumbing: points, pointWalls: POINT_WALLS });
  assert.equal(countObject(direct.exportRoot, 'plumbing:shower_gbath'), 1);
  assert.equal(countObject(direct.exportRoot, 'plumbing:faucet_gbath_vanity'), 1);

  const cli = buildCliHouseScene();
  assert.equal(countObject(cli.exportRoot, 'plumbing:shower_gbath'), 1);
  assert.equal(countObject(cli.exportRoot, 'plumbing:shower_mbath'), 1);
  assert.throws(() => buildScene({ rooms: [ROOM], walls: WALLS, elements: elements(), furnishings: {}, plumbing: points }), /需要 pointWalls 上下文/);
  assert.throws(() => buildScene({ rooms: [ROOM], walls: WALLS, elements: elements(), furnishings: {}, pointWalls: POINT_WALLS }), /需要 plumbing 上下文/);
});
