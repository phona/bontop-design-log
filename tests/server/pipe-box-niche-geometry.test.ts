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
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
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
const TILE_BANDS_FINAL = [{
  id: 'walltile_gbath_east_shower', wall: 'w_gbath_east', room: 'guest_bath',
  along: [0.9925, 1.1425] as [number, number], height: 2.5,
}];
const ROOM: ResolvedRoom = {
  id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74,
  height: 2.8, type: 'private', boundary_count: 4,
};
const WALL_ELEMENTS: SceneElement[] = WALLS.map((wall) => ({
  type: 'wall', id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2,
  thickness: wall.thickness, line_datum: wall.line_datum,
}));

function makeBox(overrides: Partial<PipeBoxElement> = {}): PipeBoxElement {
  return {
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
    status: 'inferred',
    ...overrides,
  };
}

function makePlumbing(overrides: Partial<ShowerInterface> = {}, along = 0.5565): PlumbingPoint[] {
  const value: ShowerInterface = {
    valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088,
    handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0,
    platform_width: 0.35, platform_height: 0.022,
    preview_geometry: {
      valve_body_depth: 0.093, valve_body_height: 0.078, rail_diameter: 0.022,
      handset_length: 0.13, handset_rest_height: 1.8625,
      mount_standoff: 0.20, rail_bracket_height: 0.022, platform_depth: 0.093,
      valve_bottom: 0.985, rail_bottom: 1.281, rail_top: 1.95,
    },
    ...overrides,
  };
  return [
    {
      id: 'shower_gbath', room: 'guest_bath', type: 'shower', wall: 'w_gbath_east', wallSide: 'west',
      along, face_offset: 0.14, height: 1.0, water_temp: 'mixed', interface: value,
    },
    {
      id: 'shower_gbath_cold_inlet', room: 'guest_bath', type: 'shower_inlet',
      along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west', face_offset: 0.14,
      height: 1.0, water_temp: 'cold',
    },
    { id: 'drain_riser_guest_bath', room: 'guest_bath', type: 'drain_riser', absolute: true, x: 7.38, z: 1.48 },
  ];
}

function makeDoor(along = 0.9925): Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }> {
  return {
    id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
    end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, open: true, stack_side: 'east', frame_side: 'south',
    frame_depth: 0.08, leaf_thickness: 0.008, leaf_bottom_gap: 0.005,
  };
}

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
}

test('柱内空腔：北边=杆中心+0.084、南边=门线−0.078、底1.20顶1.80、成品框隔板0.01', () => {
  const geometry = pipeBoxNicheGeometry(makeBox(), makePlumbing(), POINT_WALLS, [makeDoor()]);
  close(geometry.alongNorth, 0.7155, 'north');
  close(geometry.alongSouth, 0.9145, 'south');
  close(geometry.width, 0.199, 'width');
  close(geometry.midpointAlong ?? Number.NaN, 0.6315, 'shower midpoint');
  close(geometry.doorLineAlong ?? Number.NaN, 0.9925, 'door line along');
  close(geometry.bottom, 1.20, 'bottom');
  close(geometry.top, 1.80, 'top');
  close(geometry.height, 0.60, 'height');
  assert.equal(geometry.layers, 2);
  close(geometry.shelfThickness ?? Number.NaN, 0.01, 'shelf');
  assert.deepEqual(geometry.layerHeights.map((height) => Number(height.toFixed(6))), [0.295, 0.295]);
  close(geometry.depth, 0.20, 'depth');
});

test('砌体柱总宽 = column_width ?? width；无柱回落 width，柱内包含 fail-closed，column_width<width 抛错', () => {
  // 柱宽变化不改壁龛沿墙（壁龛由杆中心/门线派生）
  for (const width of [0.865, 0.90]) {
    close(pipeBoxNicheGeometry(makeBox({ column_width: width }), makePlumbing(), POINT_WALLS, [makeDoor()]).width, 0.199, `column=${width}`);
  }
  // 无 column_width：回落 width=0.90，壁龛 0.40–0.70 严格在盒内
  const fallback = makeBox({
    width: 0.90,
    column_width: undefined,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.2315 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: 0.0685 },
      },
      bottom: 1.20, height: 0.60, layers: 1,
    },
  });
  const fallbackGeometry = pipeBoxNicheGeometry(fallback, makePlumbing(), POINT_WALLS);
  close(fallbackGeometry.width, 0.30, 'fallback niche width');
  // 越出柱体 → 抛错（column 0.70，柱南端 0.8275 < 壁龛南 0.9145）
  assert.throws(() => pipeBoxNicheGeometry(makeBox({ column_width: 0.70 }), makePlumbing(), POINT_WALLS, [makeDoor()]), /必须严格落在砌体柱/);
  // column_width < width → 抛错
  assert.throws(() => pipeBoxWallGeometry(makeBox({ width: 0.60, column_width: 0.50 }), POINT_WALLS), /column_width .*必须 ≥ width/);
});

test('深度取柱深、前脸齐平；墙锚盒与空腔共用完成面', () => {
  const box = makeBox();
  const boxGeometry = pipeBoxWallGeometry(box, POINT_WALLS)!;
  const niche = pipeBoxNicheGeometry(box, makePlumbing(), POINT_WALLS, [makeDoor()]);
  close(boxGeometry.width, 0.865, 'column width');
  close(boxGeometry.frontCenter.x, 7.293, 'box front x');
  close(niche.frontCenter.x, 7.293, 'niche back x');
  close(niche.openingCenter.x, 7.093, 'niche opening x');
  close(niche.openingAabb.minX, 7.093, 'niche opening aabb minX');
  close(niche.openingAabb.maxX, 7.093, 'niche opening aabb maxX');
  close(niche.depth, box.depth, 'niche depth');
  close(niche.center.x, 7.193, 'niche centre x');
  close(niche.center.z, 2.1725, 'niche centre z');
  close(niche.bottom + niche.height / 2, 1.50, 'niche centre y');
  close(niche.rotationY, -Math.PI / 2, 'niche rotation');
  close(niche.aabb.minX, 7.093, 'niche aabb minX');
  close(niche.aabb.maxX, 7.293, 'niche aabb maxX');
});

test('冷热水口中点由 along_host 解出；包络含开关/杆区/置物台，platform 成对不然抛错', () => {
  const midpoint = resolveShowerColdHotMidpoint('shower_gbath', makePlumbing(), POINT_WALLS);
  close(midpoint.along, 0.6315, 'midpoint along');
  close(midpoint.z, 1.989, 'midpoint z');
  const envelope = showerInterfaceEnvelope(midpoint.along, {
    valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088,
    handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0,
    platform_width: 0.35, platform_height: 0.022,
  });
  close(envelope.valveNorthAlong, 0.5595, 'valve north');
  close(envelope.railSouthAlong, 0.6755, 'rail south');
  close(envelope.platformSouthAlong ?? Number.NaN, 0.8065, 'platform south');
  close(envelope.fixtureNorthAlong, 0.4565, 'fixture north');
  close(envelope.fixtureSouthAlong, 0.8065, 'fixture south');
  assert.throws(() => showerInterfaceEnvelope(0.6315, {
    valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088,
    handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0,
    platform_width: 0.35,
  }), /platform_width\/platform_height 必须成对/);
});

function validationBase(box: PipeBoxElement = makeBox(), plumbing: PlumbingPoint[] = makePlumbing(), door = makeDoor()) {
  return {
    elements: [...WALL_ELEMENTS, box, door] as SceneElement[],
    plumbing,
    walls: POINT_WALLS,
    tileBands: TILE_BANDS_FINAL,
  };
}

test('最终布局通过：杆—壁龛 0.04、整组—门线 0.186、壁龛—门线 0.078、置物台顶—壁龛底 0.115', () => {
  assert.deepEqual(validateShowerNicheRelations(validationBase()), []);
});

test('反向：杆宽/门线/壁龛预留/置物台竖向/窄置物台/挂载越柱/柱—门线/未挂载压包管', () => {
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), makePlumbing({ rail_max_width: 0.20 })))
    .some((issue) => issue.code === 'shower_rail_niche_clearance'));
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), makePlumbing(), makeDoor(0.87)))
    .some((issue) => issue.code === 'shower_valve_door_clearance'));
  const tightReserve = makeBox({
    niche: { ...makeBox().niche!, along: { ...makeBox().niche!.along, south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line', offset: -0.07 } } },
  });
  assert.ok(validateShowerNicheRelations(validationBase(tightReserve)).some((issue) => issue.code === 'shower_niche_door_reserve'));
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), makePlumbing({ valve_top_max: 1.13 })))
    .some((issue) => issue.code === 'shower_platform_niche_vertical_clearance'));
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), makePlumbing({ platform_width: 0.12, platform_height: 0.022 })))
    .some((issue) => issue.code === 'shower_platform_narrower_than_valve'));
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), makePlumbing({ platform_width: 1.2, platform_height: 0.022 })))
    .some((issue) => issue.code === 'shower_mount_outside_column'));
  assert.ok(validateShowerNicheRelations(validationBase(makeBox({ column_width: 0.70 })))
    .some((issue) => issue.code === 'shower_column_door_line_mismatch'));
  // 未挂载：开关/手持压包管仍报（盒 0.1275–0.80、壁龛 0.70–0.78 在盒内）
  const noMount = makeBox({
    width: 0.6725,
    column_width: undefined,
    shower_mount: undefined,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: 0.0685 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: 0.1485 },
      },
      bottom: 1.20, height: 0.60, layers: 1,
    },
  });
  const noMountPlumbing = makePlumbing({ valve_max_width: 0.50 });
  assert.ok(validateShowerNicheRelations(validationBase(noMount, noMountPlumbing))
    .some((issue) => issue.code === 'shower_valve_pipe_box_clearance'));
  const wideHandset = makePlumbing({ handset_reach_max: 0.30 });
  assert.ok(validateShowerNicheRelations(validationBase(noMount, wideHandset))
    .some((issue) => issue.code === 'shower_handset_pipe_box_clearance'));
});

test('无 column_width 的 niche 盒：F5 回落 width，砖带漂移仍被拦（不得 NaN 恒过）', () => {
  const box = makeBox({
    width: 0.39,
    column_width: undefined,
    shower_mount: undefined,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.4315 },
        south: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: -0.2315 },
      },
      bottom: 1.20, height: 0.60, layers: 1,
    },
  });
  const aligned = validationBase(box, makePlumbing(), makeDoor());
  aligned.tileBands = [{ ...TILE_BANDS_FINAL[0], along: [0.5175, 1.1425] }];
  assert.deepEqual(validateShowerNicheRelations(aligned), []);
  const drifted = validationBase(box, makePlumbing(), makeDoor());
  drifted.tileBands = [{ ...TILE_BANDS_FINAL[0], along: [0.60, 1.1425] }];
  assert.ok(validateShowerNicheRelations(drifted).some((issue) => issue.code === 'shower_tile_band_pipe_box_misaligned'));
});

test('挂载声明体检：缺 preview/standoff 不符/目标缺失/墙侧不符/手持停侧不沿墙只报一次', () => {
  const noPreview = makePlumbing();
  noPreview[0].interface = { valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088, handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0 };
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), noPreview)).some((issue) => issue.code === 'shower_mount_preview_missing'));

  const badStandoff = makePlumbing();
  badStandoff[0].interface = { ...badStandoff[0].interface!, preview_geometry: { ...badStandoff[0].interface!.preview_geometry!, mount_standoff: 0.15 } };
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), badStandoff)).some((issue) => issue.code === 'shower_mount_standoff_mismatch'));

  assert.ok(validateShowerNicheRelations(validationBase(makeBox({ shower_mount: 'missing_shower' })))
    .some((issue) => issue.code === 'shower_mount_target_missing'));

  const wrongSide = makePlumbing();
  wrongSide[0].wallSide = 'east';
  assert.ok(validateShowerNicheRelations(validationBase(makeBox(), wrongSide)).some((issue) => issue.code === 'shower_mount_wall_mismatch'));

  const sideIssues = validateShowerNicheRelations(validationBase(makeBox(), makePlumbing({ handset_side: 'east' })))
    .filter((issue) => issue.code === 'shower_handset_side_not_along_wall');
  assert.equal(sideIssues.length, 1, 'A 已报过，B 不重复');
});

test('正常 SceneBuilder 出砌体柱/空腔；bounds、plan 与 DXF 仍不消费，拆改层继续出幽灵体', () => {
  const box = makeBox();
  const door = makeDoor();
  const pointWalls = buildPlacementIndexes({ geometry: { walls: WALLS }, furnishings: {} }).pointWalls;
  const scene = buildScene({
    rooms: [ROOM], walls: WALLS, pointWalls, elements: [...WALL_ELEMENTS, box, door], furnishings: {}, plumbing: makePlumbing(), tileBands: TILE_BANDS_FINAL,
  } as any);
  const exportIds: string[] = [];
  scene.exportRoot.traverse((object) => {
    if (object.userData?.objectId) exportIds.push(String(object.userData.objectId));
  });
  assert.ok(exportIds.includes('pipe_box:pipe_box_gbath_riser'));
  assert.ok(exportIds.includes('pipe_box:pipe_box_gbath_riser:niche'));
  const niche = scene.viewOnlyRoot.getObjectByName('pipe_box_gbath_riser:niche');
  assert.ok(niche instanceof THREE.Mesh);
  assert.equal(niche.userData.targetType, 'pipe_box_niche');
  assert.equal(niche.userData.renovationStatus, 'inferred');
  close(niche.position.x, 7.193, 'ghost x');
  close(niche.position.z, 2.1725, 'ghost z');
  assert.deepEqual(scene.report.unsupported, []);

  assert.throws(() => buildScene({
    rooms: [ROOM], walls: WALLS, elements: [...WALL_ELEMENTS, box, door], furnishings: {},
  } as any), /pipe_box_gbath_riser 需要 plumbing 上下文/);
  assert.throws(() => buildScene({
    rooms: [ROOM], walls: WALLS, elements: [...WALL_ELEMENTS, box, door], furnishings: {}, plumbing: makePlumbing(),
  } as any), /pipe_box_gbath_riser 需要 pointWalls 上下文/);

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
