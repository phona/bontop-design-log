import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFixture } from '../../shared/render/FixtureFactory.js';
import { validateLighting } from '../../scripts/verify/spatial/verify-spatial.js';
import type { ElectricalPoint, ResolvedRoom, ResolvedWall } from '../../shared/types.js';
import type { PointWall } from '../../shared/point-placement.js';
import type { ShowerNichePlumbingPoint } from '../../shared/render/PipeBoxNicheGeometry.js';
import type { SceneElement } from '../../shared/types.js';
import {
  aabbOverlapDepth,
  aabbIntersects,
  collinearOverlapLength,
  requiredClearance,
  segmentCrossingDepth,
  segmentSolidOverlapDepth,
  validateGlassSegments,
  validateGlassAgainstWalls,
  validateOverlayJunctionSpecs,
  deriveRuntimeGlassJoins,
  validateRelationshipSpecs,
  validateRuntimeAuthority,
  validateShowerNicheRelations,
  validateWallLampMount,
  validateWallTopology,
  type Aabb3,
  type PlanSegment,
} from '../../shared/spatial-validation.js';

const wall = (wallId: string, x1: number, z1: number, x2: number, z2: number): PlanSegment => ({ wallId, x1, z1, x2, z2 });
const box = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): Aabb3 => ({ minX, maxX, minY, maxY, minZ, maxZ });

describe('spatial validation primitives', () => {
  it('fails on wall crossing and permits declared L/T junctions', () => {
    const crossing = validateWallTopology([
      wall('a', 0, 0, 2, 2),
      wall('b', 0, 2, 2, 0),
    ]);
    assert.ok(crossing.some((issue) => issue.code === 'wall_intersection_without_junction' && issue.level === 'error'));
    const wrongJunctionKind = validateWallTopology([
      wall('a', 0, 0, 2, 2),
      wall('b', 0, 2, 2, 0),
    ], { junctions: [{ id: 'not-a-cross', type: 't', walls: ['a', 'b'], x: 1, z: 1 }] });
    assert.ok(wrongJunctionKind.some((issue) => issue.code === 'wall_intersection_without_junction' && issue.level === 'error'), 'a T declaration must not suppress a true crossing');

    const legalL = validateWallTopology([
      wall('a', 0, 0, 2, 0),
      wall('b', 0, 0, 0, 2),
    ]);
    assert.equal(legalL.length, 0);

    const legalT = validateWallTopology([
      wall('main', 0, 0, 3, 0),
      wall('branch', 1, 0, 1, 2),
    ], { junctions: [{ id: 't', type: 't', walls: ['main', 'branch'], x: 1, z: 0 }] });
    assert.equal(legalT.length, 0);
  });

  it('reports near miss and rejects undeclared collinear overlap', () => {
    const nearMiss = validateWallTopology([
      wall('a', 0, 0, 1, 0),
      wall('b', 0, 0.006, 1, 0.006),
    ], { nearMissTolerance: 0.01 });
    assert.ok(nearMiss.some((issue) => issue.code === 'wall_near_miss'));

    const overlap = validateWallTopology([
      wall('a', 0, 0, 2, 0),
      wall('b', 1, 0, 3, 0),
    ]);
    assert.ok(overlap.some((issue) => issue.code === 'wall_collinear_overlap' && issue.level === 'error'));
    assert.equal(validateWallTopology([
      wall('a', 0, 0, 2, 0),
      wall('b', 1, 0, 3, 0),
    ], { allowedCollinearOverlaps: [{ walls: ['a', 'b'], max_overlap: 1.01 }] }).length, 0);
    assert.ok(Math.abs(collinearOverlapLength(
      wall('a', 0, 0, 2, 2),
      wall('b', 1, 1, 3, 3),
    ) - Math.SQRT2) < 1e-9, 'diagonal overlap must use Euclidean tangent length');
  });

  it('enforces one suppress replacement and catches duplicate glass paths', () => {
    // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：replacement 是墙属性上的对象 id
    // 直引用（原 overlay_replacements 镜像表已删），校验在 shared/suppression.ts 的
    // validateWallSuppressions；本用例只保留 deriveRuntimeGlassJoins 对 join 规格的消费。
    const elements = [{
      id: 'glass',
      type: 'curtain_run',
      walls: ['w1'],
      parts: [{ wallRefs: ['w1'] }],
    }];
    const duplicateGlass = validateGlassSegments([
      { ...wall('w1', 0, 0, 2, 0), elementId: 'glass_a' },
      { ...wall('w2', 1, 0, 3, 0), elementId: 'glass_b' },
    ]);
    assert.ok(duplicateGlass.some((issue) => issue.code === 'glass_duplicate_overlap'));
    assert.ok(validateGlassAgainstWalls(
      [{ ...wall('w1', 0, 0, 2, 0), elementId: 'glass' }],
      [wall('solid', 1, 0, 3, 0)],
    ).some((issue) => issue.code === 'glass_wall_overlap'));
    assert.ok(validateGlassAgainstWalls(
      [{ ...wall('w1', 0, 0, 2, 2), elementId: 'glass' }],
      [wall('solid', 0, 2, 2, 0)],
      [],
      'overlay',
      [{ element: 'glass', wall: 'solid', type: 'overlap' }],
    ).some((issue) => issue.code === 'glass_wall_intersection'), 'an overlap declaration must not suppress a crossing');
    assert.ok(validateGlassSegments([
      { ...wall('w1', 0, 0, 2, 2), elementId: 'glass_a' },
      { ...wall('w2', 0, 2, 2, 0), elementId: 'glass_b' },
    ]).some((issue) => issue.code === 'glass_path_intersection'));

    const duplicatePartRefs = validateGlassSegments([
      { ...wall('w1', 0, 0, 2, 0), elementId: 'same_element', partId: 'p1' },
      { ...wall('w1', 0.5, 0, 1.5, 0), elementId: 'same_element', partId: 'p2' },
    ]);
    assert.ok(duplicatePartRefs.some((issue) => issue.code === 'glass_duplicate_overlap'), 'same element/wall duplicate parts remain physical duplicates');

    const joinedPaths = deriveRuntimeGlassJoins([
      { ...wall('w-a', 0, 0, 1, 0), id: 'e:p-a:0:w-a:0', elementId: 'e', partId: 'p-a' },
      { ...wall('w-b', 1, 0, 1, 1), id: 'e:p-b:1:w-b:0', elementId: 'e', partId: 'p-b' },
    ], [
      { wall: 'w-a', replacement: 'e', kind: 'curtain_run', part: 'p-a', join: 'continuous' },
      { wall: 'w-b', replacement: 'e', kind: 'curtain_run', part: 'p-b', join: 'continuous' },
    ]);
    assert.deepEqual(joinedPaths, [{ elementId: 'e', pathA: 'e:p-a:0:w-a:0', pathB: 'e:p-b:1:w-b:0', join: 'continuous' }], 'replacement joins must retain concrete path identities');

    const junctionPath = [{ ...wall('source', 0, 0, 1, 0), elementId: 'e' }];
    assert.equal(validateOverlayJunctionSpecs(
      [{ element: 'e', wall: 'solid', type: 'endpoint', x: 1, z: 0 }],
      junctionPath,
      [wall('solid', 1, 0, 2, 0)],
    ).length, 0, 'only exact shared endpoint closure is accepted');
    const invalidJunctions = validateOverlayJunctionSpecs([
      { element: 'missing', wall: 'solid', type: 'endpoint', x: 1, z: 0 },
      { element: 'e', wall: 'missing', type: 'endpoint', x: 1, z: 0 },
      { element: 'e', wall: 'solid', type: 'endpoint' },
      { element: 'e', wall: 'solid', type: 'overlap', x: 1, z: 0, max_overlap: 0 },
    ], junctionPath, [wall('solid', 1, 0, 2, 0)]);
    assert.ok(invalidJunctions.some((issue) => issue.code === 'overlay_junction_element_unknown'));
    assert.ok(invalidJunctions.some((issue) => issue.code === 'overlay_junction_wall_unknown'));
    assert.ok(invalidJunctions.some((issue) => issue.code === 'overlay_junction_coordinate_missing'));
    assert.ok(invalidJunctions.some((issue) => issue.code === 'overlay_junction_overlap_range_invalid'));
  });

  it('distinguishes furniture contact from a wall/glass crossing and checks ceiling overlap', () => {
    const solidWall = wall('solid', 0, 0, 0, 3);
    assert.equal(segmentCrossingDepth(box(0, 1, 0, 1, 1, 2), solidWall), undefined, 'flush body is legal contact');
    assert.ok((segmentCrossingDepth(box(-0.08, 1, 0, 1, 1, 2), solidWall) ?? 0) > 0, 'body crossing wall must be visible to verifier');
    const glass = wall('glass', 0, 0, 3, 0);
    assert.ok((segmentCrossingDepth(box(1, 2, 0, 1, -0.1, 0.4), glass) ?? 0) > 0, 'body crossing glass must be visible to verifier');
    assert.ok((segmentSolidOverlapDepth(box(-0.061, 0.1, 0, 1, 1, 2), solidWall, 0.12) ?? 0) > 0, 'runtime wall thickness must expose shallow slab penetration');
    assert.equal(segmentSolidOverlapDepth(box(0.06, 1, 0, 1, 1, 2), solidWall, 0.12), undefined, 'touching the actual wall face is not a penetration');
    assert.equal(aabbIntersects(box(0, 0.5, 0, 1, 0, 0.5), box(0.4, 1, 0.2, 0.8, 0.4, 1)), true, 'ceiling/drop collision uses 3D envelope');
    assert.ok(Math.abs(requiredClearance({ survey_uncertainty: 0.01, fabrication_tolerance: 0.003, installation_tolerance: 0.005, minimum_clearance: 0.002 }) - 0.02) < 1e-9);
    const overlapDepth = aabbOverlapDepth(box(0, 1, 0, 1, 0, 1), box(0.5, 1.5, 0.2, 0.8, 0.1, 0.9));
    assert.ok(overlapDepth && Math.abs(overlapDepth.x - 0.5) < 1e-9 && Math.abs(overlapDepth.y - 0.6) < 1e-9 && Math.abs(overlapDepth.z - 0.8) < 1e-9);
    assert.equal(aabbOverlapDepth(box(0, 1, 0, 1, 0, 1), box(1, 2, 0, 1, 0, 1)), undefined);
  });

  it('fails closed for unknown placed fixture types and validates wall lamp hosts', () => {
    assert.equal(buildFixture('unknown_placed_type'), null);
    const missing = validateWallLampMount({ id: 'lamp', x: 0, z: 0 });
    assert.ok(missing.some((issue) => issue.code === 'lighting_mount_host_missing'));
    const reversed = validateWallLampMount({ id: 'lamp', x: 0, z: 1, wall: wall('solid', 0, 0, 0, 3), wallId: 'solid', wallSide: 'west', normalDot: -1 });
    assert.ok(reversed.some((issue) => issue.code === 'lighting_mount_orientation_reversed'));
    const onGlass = validateWallLampMount({ id: 'lamp', x: 0, z: 1, wall: wall('glass', 0, 0, 0, 3), wallId: 'glass', wallSide: 'west', suppressed: true });
    assert.ok(onGlass.some((issue) => issue.code === 'lighting_mount_glass_forbidden'));
    const dangling = validateWallLampMount({ id: 'lamp', x: 0.2, z: 1, wall: wall('solid', 0, 0, 0, 3), wallId: 'solid', wallSide: 'west' });
    assert.ok(dangling.some((issue) => issue.code === 'lighting_mount_off_wall'));
  });

  it('checks wall lamps against the finished door frame cut rather than the rough opening', () => {
    const finishedWall: ResolvedWall = {
      id: 'w_test', x1: 1, z1: -1, x2: 1, z2: 1, height: 2.8, thickness: 0.12, line_datum: 'centerline',
      openings: [{ id: 'd_finished', type: 'door', x: 1, z: 0, width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start' }],
    };
    const room: ResolvedRoom = { id: 'r', name: 'r', x: 0, z: 0, width: 2, depth: 2, height: 2.8, type: 'private', boundary_count: 4 };
    const lamp = (id: string, z: number): ElectricalPoint => ({ id, room: 'r', type: 'wall_lamp', wall: 'w_test', wallSide: 'west', x: 1, z, height: 1.35 });
    const inside = validateLighting([lamp('inside', 0)], [finishedWall], new Set(), [], [room], [], []);
    assert.ok(inside.some((issue) => issue.code === 'lighting_mount_in_opening' && issue.entity === 'inside'));
    const infill = validateLighting([lamp('infill', 0.47)], [finishedWall], new Set(), [], [room], [], []);
    assert.equal(infill.some((issue) => issue.code === 'lighting_mount_in_opening'), false);
  });

  it('validates injectable runtime cardinality and relationship declarations', () => {
    // 权威性：声明 ↔ runtime 是否一一对应。实体互撞属穿透层，见
    // tests/server/penetration.test.ts，两边不重复判同一件事。
    const missingAndUnknown = validateRuntimeAuthority({
      furniture: [{ id: 'f-a', type: 'cabinet', box: box(0, 1, 0, 1, 0, 1) }, { id: 'f-extra', type: 'cabinet', box: box(2, 3, 0, 1, 0, 1) }],
      expectedFurnitureIds: ['f-a', 'f-b'],
    });
    assert.ok(missingAndUnknown.some((issue) => issue.code === 'furniture_runtime_missing' && issue.entity === 'f-b'));
    assert.ok(missingAndUnknown.some((issue) => issue.code === 'furniture_runtime_unknown' && issue.entity === 'f-extra'));

    const unknownGlass = validateRuntimeAuthority({
      furniture: [],
      expectedGlassElementIds: ['known'],
      glass: [{ id: 'runtime-extra', type: 'curtain_run', elementId: 'extra', box: box(0, 1, 0, 1, 0, 1) }],
    });
    assert.ok(unknownGlass.some((issue) => issue.code === 'glass_runtime_missing' && issue.entity === 'known'));
    assert.ok(unknownGlass.some((issue) => issue.code === 'glass_runtime_unknown' && issue.entity === 'extra'));

    // 关系声明只体检形状与引用，不豁免互撞（豁免的执行在穿透层）。
    // 2026-10-09：关系声明的权威源已从 config/spatial-validation.yaml 的 relationships
    // 迁到 config/anti-penetration.yaml 的 waivers（由 relationshipSpecsFromWaivers 还原），
    // 体检仍在本侧——见 tests/server/penetration-registry.test.ts 的迁移锁。
    assert.ok(validateRelationshipSpecs(
      [{ id: 'bad-global', type: 'attached', objects: ['washer', 'dryer'] }],
      ['furniture:balcony:washer:0', 'furniture:balcony:dryer:1'],
      'config/anti-penetration.yaml',
    ).some((issue) => issue.code === 'relationship_instance_unstable'));
    // 声明的稳定对象 id（issue #98，如 gbath.vanity）不带 ':'，但属已知 runtime 实例，不算类型名。
    assert.deepEqual(validateRelationshipSpecs(
      [{ id: 'stable-pair', type: 'contained', objects: ['gbath.vanity', 'gbath.robot_dock'] }],
      ['gbath.vanity', 'gbath.robot_dock', 'furniture:guest_bath:toilet:1'],
      'config/anti-penetration.yaml',
    ), []);
  });
});

describe('shower niche cross-object validation', () => {
  const walls = new Map<string, PointWall>([
    ['w_gbath_east', { id: 'w_gbath_east', thickness: 0.215, line_datum: 'centerline', segments: [{ x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975 }] }],
    ['w_gbath_west', { id: 'w_gbath_west', thickness: 0.12, line_datum: 'centerline', segments: [{ x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975 }] }],
  ]);
  const box: SceneElement = {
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
  };
  const door: SceneElement = {
    id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' }, end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, leaf_bottom_gap: 0.005, open: true, stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
  };
  const plumbing: ShowerNichePlumbingPoint[] = [
    { id: 'shower_gbath', type: 'shower', wall: 'w_gbath_east', wallSide: 'west', along: 0.5565, interface: { valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088, handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0, platform_width: 0.35, platform_height: 0.022, preview_geometry: { valve_body_depth: 0.093, valve_body_height: 0.078, rail_diameter: 0.022, handset_length: 0.13, handset_rest_height: 1.8625, mount_standoff: 0.20, rail_bracket_height: 0.022, platform_depth: 0.093, valve_bottom: 0.985, rail_bottom: 1.281, rail_top: 1.95 } } },
    { id: 'shower_gbath_cold_inlet', type: 'shower_inlet', along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west', water_temp: 'cold' },
  ];
  const tileBands = [{
    id: 'walltile_gbath_east_shower', wall: 'w_gbath_east', room: 'guest_bath',
    along: [0.9925, 1.1425] as [number, number], height: 2.5,
  }];

  it('accepts the final column layout and fails closed when door/interface missing', () => {
    assert.deepEqual(validateShowerNicheRelations({ elements: [box, door], plumbing, walls, tileBands }), []);
    assert.ok(validateShowerNicheRelations({ elements: [box], plumbing, walls, tileBands }).some((issue) => issue.code === 'shower_column_door_line_missing'));
    assert.ok(validateShowerNicheRelations({ elements: [box, door], plumbing: [{ ...plumbing[0], interface: undefined }, plumbing[1]], walls, tileBands }).some((issue) => issue.code === 'shower_interface_missing'));
  });

  it('F5：砖带北端必须等于柱 along_start+column_width，漂移即报错', () => {
    const stale = validateShowerNicheRelations({ elements: [box, door], plumbing, walls, tileBands: [{ ...tileBands[0], along: [0.5375, 1.1425] }] });
    assert.ok(stale.some((issue) => issue.code === 'shower_tile_band_pipe_box_misaligned'));
    const noColumn = {
      ...box,
      width: 0.39,
      column_width: undefined,
      shower_mount: undefined,
      niche: {
        ...box.niche!,
        along: {
          north: { host: 'shower_gbath', edge: 'cold_hot_midpoint' as const, offset: -0.4315 },
          south: { host: 'shower_gbath', edge: 'cold_hot_midpoint' as const, offset: -0.2315 },
        },
      },
    } as SceneElement;
    const fallbackStale = validateShowerNicheRelations({ elements: [noColumn, door], plumbing, walls, tileBands });
    assert.ok(fallbackStale.some((issue) => issue.code === 'shower_tile_band_pipe_box_misaligned'), '无 column_width 时回落 width（0.5575），不能 NaN 恒过');
    const fallbackAligned = validateShowerNicheRelations({ elements: [noColumn, door], plumbing, walls, tileBands: [{ ...tileBands[0], along: [0.5175, 1.1425] }] });
    assert.deepEqual(fallbackAligned, []);
  });
});

describe('spatial validation CLI integration', () => {
  it('runs the project adapter, validates runtime lighting/furniture, and emits parseable stable JSON', () => {
    // 穿透族断言（家具穿墙、家具互撞、玻璃净距）已移至 tests/server/penetration.test.ts
    // 与 tests/server/penetration-boundary.test.ts；这里只保留 spatial 自身结论。
    const run = () => {
      const result = spawnSync('npx', ['tsx', 'scripts/verify/spatial/verify-spatial.ts', '--json'], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const first = run();
    const second = run();
    assert.equal(first.version, 1);
    assert.equal(first.report.counts.errors, 0);
    assert.ok(first.inputs.placedFurniture > 0);
    assert.deepEqual(first.report, second.report);
    assert.deepEqual(first.inputs, second.inputs);

    const outDir = mkdtempSync(join(tmpdir(), 'spatial-validation-'));
    const outputPath = join(outDir, 'report.json');
    const outResult = spawnSync('npx', ['tsx', 'scripts/verify/spatial/verify-spatial.ts', '--json', '--out', outputPath], { encoding: 'utf8' });
    assert.equal(outResult.status, 0, outResult.stderr);
    assert.deepEqual(JSON.parse(outResult.stdout), JSON.parse(readFileSync(outputPath, 'utf8')));
  });
});
