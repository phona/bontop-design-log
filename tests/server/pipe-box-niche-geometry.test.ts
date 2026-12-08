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
const TILE_BANDS = [{
  id: 'walltile_gbath_east_shower', wall: 'w_gbath_east', room: 'guest_bath',
  along: [0.3275, 1.1425] as [number, number], height: 2.5,
}];
/** 定稿包管 0.41 宽：整高砖带北端 = 0.1275 + 0.41（F5 跨对象检查）。 */
const TILE_BANDS_FINAL = [{ ...TILE_BANDS[0], along: [0.5375, 1.1425] as [number, number] }];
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
  const value: ShowerInterface = {
    valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06,
    // 居中版（壁龛在杆北侧）：手持停门侧（南）
    handset_side: 'south', handset_reach_max: 0.105, rail_offset: 0,
    ...overrides,
  };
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
    frame_depth: 0.08, leaf_thickness: 0.008, leaf_bottom_gap: 0.005,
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
    close(geometry.midpointAlong ?? Number.NaN, 0.7175, 'shower midpoint');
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

test('L 不设上限（2026-12-07 业主实测两根立管后撤销 0.25 硬限）；不钳位、不缩小壁龛', () => {
  for (const width of [0.41, 0.50]) {
    close(pipeBoxNicheGeometry(makeDoorSideBox(width), makeDoorSidePlumbing(), POINT_WALLS, [makeDoor()]).width, 0.192, `L=${width}`);
  }
  // 2026-12-08 主会话裁定：壁龛沿墙范围与包管重叠即 fail-closed，不再用遮挡补救。
  assert.throws(() => pipeBoxNicheGeometry(makeDoorSideBox(0.60), makeDoorSidePlumbing(), POINT_WALLS, [makeDoor()]), /niche 沿墙范围 .* 与包管范围 .* 重叠/);
});

test('深度取包管 depth、前脸齐平；墙锚包管与壁龛共用完成面', () => {
  const box = makeBox();
  const boxGeometry = pipeBoxWallGeometry(box, POINT_WALLS)!;
  const niche = pipeBoxNicheGeometry(box, makePlumbing(), POINT_WALLS);
  close(boxGeometry.frontCenter.x, 7.293, 'box front x');
  close(niche.frontCenter.x, 7.293, 'niche front x');
  close(niche.backCenter.x, 7.293, 'niche back x');
  close(niche.openingCenter.x, 7.093, 'niche opening x');
  close(niche.openingAabb.minX, 7.093, 'niche opening aabb minX');
  close(niche.openingAabb.maxX, 7.093, 'niche opening aabb maxX');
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
  const envelope = showerInterfaceEnvelope(midpoint.along, {
    valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06, handset_side: 'south', handset_reach_max: 0.105, rail_offset: 0,
  });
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
  const door = validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ valve_max_width: 0.43 }), tileBands: TILE_BANDS });
  assert.ok(door.some((issue) => issue.code === 'shower_valve_door_clearance')); // 中点 0.7175 + 0.215，离门线 60 < 70
});

/** 2026-12-07 业主定稿：包管—开关—壁龛—三联门，开关与壁龛上下错位。北边=升降杆中心+0.07，南边=门线-0.078。 */
function makeDoorSideBox(width = 0.41): PipeBoxElement {
  const box = makeBox(width);
  return {
    ...box,
    niche: {
      wall: 'w_gbath_east', wall_side: 'west',
      along: {
        north: { host: 'shower_gbath', edge: 'rail_center', offset: 0.07 },
        south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line', offset: -0.078 },
      },
      bottom: 1.40, height: 0.60, layers: 2, shelf_thickness: 0.04,
    },
  };
}

function makeDoorSidePlumbing(overrides: Partial<ShowerInterface> = {}, along = 0.6525): PlumbingPoint[] {
  // 开关 380（销售实测）以水口中点居中；升降杆偏包管一侧 75；手持停包管侧（北）。数值同生产：热水口 along 0.6525。
  return makePlumbing({ handset_side: 'north', valve_max_width: 0.38, rail_offset: -0.075, ...overrides }, along);
}

test('定稿两层壁龛：净宽由升降杆中心与门线派生；两层净高与隔板随声明', () => {
  for (const width of [0.41, 0.50]) {
    const geometry = pipeBoxNicheGeometry(makeDoorSideBox(width), makeDoorSidePlumbing(), POINT_WALLS, [makeDoor()]);
    close(geometry.alongNorth, 0.7225, 'north = rail center 0.6525 + 0.07');
    close(geometry.alongSouth, 0.9145, 'south = door line 0.9925 - 0.078');
    close(geometry.width, 0.192, 'width independent of L');
    close(geometry.midpointAlong ?? Number.NaN, 0.7275, 'shower midpoint');
    close(geometry.doorLineAlong ?? Number.NaN, 0.9925, 'door line along');
    close(geometry.bottom, 1.40, 'bottom');
    close(geometry.top, 2.0, 'top');
    assert.equal(geometry.layers, 2);
    close(geometry.shelfThickness ?? Number.NaN, 0.04, 'shelf');
    assert.deepEqual(geometry.layerHeights.map((height) => Number(height.toFixed(6))), [0.28, 0.28]);
  }
  // 门线或花洒移动，壁龛跟着变宽变窄
  const movedDoor = { ...makeDoor(), line_anchor: { wall: 'w_gbath_east', wall_side: 'west' as const, along: 1.0925 } };
  close(pipeBoxNicheGeometry(makeDoorSideBox(), makeDoorSidePlumbing(), POINT_WALLS, [movedDoor]).width, 0.292, 'door +0.10');
  close(pipeBoxNicheGeometry(makeDoorSideBox(), makeDoorSidePlumbing({}, 0.7225), POINT_WALLS, [makeDoor()]).width, 0.122, 'shower +0.07');
  close(pipeBoxNicheGeometry(makeDoorSideBox(), makeDoorSidePlumbing({}, 0.7225), POINT_WALLS, [makeDoor()]).alongNorth, 0.7925, 'north follows rail');
});

test('定稿壁龛 fail-closed：缺门元素、门不在本房间、门线不落在本墙、两层缺隔板、缺杆偏移', () => {
  assert.throws(() => pipeBoxNicheGeometry(makeDoorSideBox(), makeDoorSidePlumbing(), POINT_WALLS), /宿主三联动门 "multi_panel_sliding_door_gbath" 不存在或未随解算上下文传入/);
  const otherRoomDoor = { ...makeDoor(), room: 'master_bath' };
  assert.throws(() => pipeBoxNicheGeometry(makeDoorSideBox(), makeDoorSidePlumbing(), POINT_WALLS, [otherRoomDoor]), /不在包管所在房间 guest_bath/);
  const { shelf_thickness: _omitted, ...nicheWithoutShelf } = makeDoorSideBox().niche!;
  assert.throws(() => pipeBoxNicheGeometry({ ...makeDoorSideBox(), niche: nicheWithoutShelf }, makeDoorSidePlumbing(), POINT_WALLS, [makeDoor()]), /layers=2 必须声明 shelf_thickness/);
  const { rail_offset: _noOffset, ...interfaceWithoutOffset } = makeDoorSidePlumbing()[0].interface!;
  // 故意造缺字段运行态：类型断言只绕过静态夹具，下面仍断言解算器 fail-closed。
  const noOffset = makeDoorSidePlumbing().map((point, index) => index === 0 ? { ...point, interface: interfaceWithoutOffset as ShowerInterface } : point);
  assert.throws(() => pipeBoxNicheGeometry(makeDoorSideBox(), noOffset, POINT_WALLS, [makeDoor()]), /缺 interface\.rail_offset/);
});

test('定稿布局的净空正反例：杆/开关/手持/门框预留与高度错开', () => {
  const box = makeDoorSideBox();
  const base = { elements: [...WALL_ELEMENTS, box, makeDoor()] as SceneElement[], walls: POINT_WALLS, tileBands: TILE_BANDS_FINAL };
  assert.deepEqual(validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing() }), []);

  // 杆加宽到 0.15：杆南端越过壁龛北边
  const rail = validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing({ rail_max_width: 0.15 }) });
  assert.ok(rail.some((issue) => issue.code === 'shower_rail_niche_clearance' && issue.evidence.niche_south_of_rail === true));
  // 开关顶面 1.13：盖在开关上方的那 125 不够留手
  assert.ok(validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing({ valve_top_max: 1.13 }) }).some((issue) => issue.code === 'shower_valve_niche_vertical_clearance'));
  // 开关 0.41 宽：北端 0.5225 探进包管南面 0.5375
  assert.ok(validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing({ valve_max_width: 0.41 }) }).some((issue) => issue.code === 'shower_valve_pipe_box_clearance'));
  // 手持停到壁龛那侧
  const handset = validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing({ handset_side: 'south' }) });
  assert.ok(handset.some((issue) => issue.code === 'shower_handset_niche_clearance'));
  // 手持伸出 0.22：压到包管
  assert.ok(validateShowerNicheRelations({ ...base, plumbing: makeDoorSidePlumbing({ handset_reach_max: 0.22 }) }).some((issue) => issue.code === 'shower_handset_pipe_box_clearance'));
  // 壁龛南边跟着门线走，门线移动不会破预留；破预留的是声明偏移本身（70 < 75）
  const fartherDoor = { ...makeDoor(), line_anchor: { wall: 'w_gbath_east', wall_side: 'west' as const, along: 1.0125 } };
  assert.deepEqual(validateShowerNicheRelations({ ...base, elements: [...WALL_ELEMENTS, box, fartherDoor], plumbing: makeDoorSidePlumbing() }), []);
  close(pipeBoxNicheGeometry(box, makeDoorSidePlumbing(), POINT_WALLS, [fartherDoor]).width, 0.212, '门线南移 20，壁龛宽 20');
  // 开关离门线下限 70：门线北移 10 就只剩 65
  assert.ok(validateShowerNicheRelations({ ...base, elements: [...WALL_ELEMENTS, box, { ...makeDoor(), line_anchor: { wall: 'w_gbath_east', wall_side: 'west' as const, along: 0.9825 } }], plumbing: makeDoorSidePlumbing() })
    .some((issue) => issue.code === 'shower_valve_door_clearance'));
  const tightReserve: PipeBoxElement = {
    ...box,
    niche: { ...box.niche!, along: { ...box.niche!.along, south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line', offset: -0.07 } } },
  };
  assert.ok(validateShowerNicheRelations({ ...base, elements: [...WALL_ELEMENTS, tightReserve, makeDoor()], plumbing: makeDoorSidePlumbing() })
    .some((issue) => issue.code === 'shower_niche_door_reserve'));
});

test('居中版仍成立：壁龛在杆北侧，开关整段在壁龛下方须留手，手持停门侧', () => {
  const box = makeBox();
  const base = { elements: [...WALL_ELEMENTS, box, makeDoor()] as SceneElement[], walls: POINT_WALLS, tileBands: TILE_BANDS };
  assert.deepEqual(validateShowerNicheRelations({ ...base, plumbing: makePlumbing() }), []);
  // 居中版手持若停包管侧：伸出 0.105 自杆中心 0.7175 到 0.6125，压到壁龛南边 0.6425
  const handset = validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ handset_side: 'north' }) });
  assert.ok(handset.some((issue) => issue.code === 'shower_handset_niche_clearance'));
  // 手停方向不沿墙
  assert.ok(validateShowerNicheRelations({ ...base, plumbing: makePlumbing({ handset_side: 'east' }) }).some((issue) => issue.code === 'shower_handset_side_not_along_wall'));
});

test('正常 SceneBuilder 出墙锚包管/壁龛；bounds、plan 与 DXF 仍不消费，拆改层继续出幽灵体', () => {
  const box = makeBox();
  const door = makeDoor();
  const pointWalls = buildPlacementIndexes({ geometry: { walls: WALLS }, furnishings: {} }).pointWalls;
  const scene = buildScene({
    rooms: [ROOM], walls: WALLS, pointWalls, elements: [...WALL_ELEMENTS, box, door], furnishings: {}, plumbing: makePlumbing(), tileBands: TILE_BANDS,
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
  close(niche.position.z, 1.8425, 'ghost z');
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
