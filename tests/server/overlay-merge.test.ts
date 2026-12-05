import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { parseOverlay, mergeSceneElements, resolveWallRef } from '../../server/overlay-merge.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { WallSegment, VertexLayoutYaml } from '../../shared/types.js';

const WALLS: WallSegment[] = [
  { id: 'w_west', x1: -5.88, z1: -3.0, x2: -5.88, z2: 5.0 },
  { id: 'w_east', x1: 0, z1: 0, x2: 3, z2: 0 },
];

describe('parseOverlay', () => {
  it('parses a valid overlay', () => {
    // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：suppress 不再是 overlay 顶层清单，
    // 改为 model-geometry 墙条目的 suppressed 属性（语义与校验在 shared/suppression.ts），
    // 故 overlay schema 不再有 suppress 键；原 region 包围盒选择器随镜像表一并退场。
    const cfg = parseOverlay(`
version: 1
elements:
  - id: west_curtain
    type: curtain_run
    points: [{x: -5.88, z: 4.87}, {x: -5.37, z: -3.36}]
    height: 3.0
`);
    assert.equal(cfg.elements.length, 1);
  });

  it('rejects unknown element type', () => {
    assert.throws(
      () => parseOverlay(`
version: 1
elements:
  - id: x
    type: magic_auto_wall
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
`),
      /type/
    );
  });

  it('rejects unknown extra fields (strict)', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: x
    type: curtain_run
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
    auto_detect: true
`)
    );
  });

  it('accepts optional radius on curtain_run points', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: west_curtain
    type: curtain_run
    points:
      - {x: 3.75, z: -4.32}
      - {x: -5.88, z: -4.32, radius: 0.8}
      - {x: -5.88, z: 5.39, radius: 0.8}
      - {x: 3.75, z: 5.39}
`);
    assert.equal(cfg.elements.length, 1);
    const el = cfg.elements[0];
    if (el.type === 'curtain_run') {
      assert.equal(el.points![1].radius, 0.8);
      assert.equal(el.points![2].radius, 0.8);
      assert.equal(el.points![0].radius, undefined);
    }
  });

  it('rejects unknown extra fields on curtain_run point (strict)', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: x
    type: curtain_run
    points: [{x: 0, z: 0, radius: 0.8, foo: 1}]
`)
    );
  });

  it('parses curtain_run parts as wall references', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: segmented
    type: curtain_run
    walls: [w_west, w_east]
    parts:
      - { id: west, wall: w_west }
      - { id: east, walls: [w_east] }
`);
    const element = cfg.elements[0];
    assert.equal(element.type, 'curtain_run');
    if (element.type === 'curtain_run') assert.deepEqual(element.parts?.map((part) => part.id), ['west', 'east']);
  });

  it('accepts closed: true on curtain_run', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: glass_facade
    type: curtain_run
    closed: true
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
`);
    assert.equal(cfg.elements.length, 1);
    const el = cfg.elements[0];
    if (el.type === 'curtain_run') assert.equal(el.closed, true);
  });

  it('rejects non-boolean closed on curtain_run', () => {
    assert.throws(() => parseOverlay(`
version: 1
elements:
  - id: x
    type: curtain_run
    closed: "yes"
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
`));
  });

  it('rejects floor_region with fewer than 3 points', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: bad_floor
    type: floor_region
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
`)
    );
  });

  it('requires follow when floor_region declares an internal host room', () => {
    assert.throws(() => parseOverlay(`
version: 1
elements:
  - id: internal_floor_without_material
    type: floor_region
    points: [{x: 0, z: 0}, {x: 2, z: 0}, {x: 2, z: 1}, {x: 0, z: 1}]
    room: guest_bath
`), /must be paired with follow/);
  });

  it('rejects bay_sill with fewer than 2 points', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: bad_bay
    type: bay_sill
    points: [{x: 0, z: 0}]
    depth: 1.0
    sill: 0.45
    height: 2.55
`)
    );
  });

  it('rejects floor_region with unknown extra fields', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: bad_floor
    type: floor_region
    points: [{x: 0, z: 0}, {x: 1, z: 0}, {x: 1, z: 1}]
    auto_fill: true
`)
    );
  });

  it('accepts optional radius on floor_region points', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: floor_with_radius
    type: floor_region
    points:
      - {x: 0, z: 0}
      - {x: 2, z: 0, radius: 0.5}
      - {x: 2, z: 1}
      - {x: 0, z: 1}
`);
    assert.equal(cfg.elements.length, 1);
    const el = cfg.elements[0];
    if (el.type === 'floor_region') {
      assert.equal(el.points[0].radius, undefined);
      assert.equal(el.points[1].radius, 0.5);
    }
  });

  it('rejects negative radius on floor_region points', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: bad_floor
    type: floor_region
    points: [{x: 0, z: 0}, {x: 1, z: 0, radius: -0.1}, {x: 1, z: 1}]
`)
    );
  });

  it('rejects bay_sill with unknown extra fields', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: bad_bay
    type: bay_sill
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
    depth: 1.0
    sill: 0.45
    height: 2.55
    width: 3.0
`)
    );
  });
});

describe('mergeSceneElements', () => {
  it('undefined overlay → all DXF segments output as wall', () => {
    const out = mergeSceneElements(WALLS, undefined);
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((e) => e.type), ['wall', 'wall']);
    assert.equal(out[0].id, 'w_west');
  });

  it('guard: un-declared boundary wall is always wall', () => {
    const out = mergeSceneElements(WALLS, parseOverlay('version: 1'));
    for (const el of out) assert.equal(el.type, 'wall');
  });

  it('passes wall rooms (model-geometry 拓扑归属) through to scene elements', () => {
    const walls: WallSegment[] = [
      { id: 'w_k_north', x1: 0, z1: 0, x2: 3, z2: 0, rooms: ['kitchen', 'living_dining'] },
      { id: 'w_east', x1: 5, z1: 0, x2: 8, z2: 0 },
    ];
    const out = mergeSceneElements(walls, undefined);
    assert.deepEqual(out[0], { type: 'wall', id: 'w_k_north', x1: 0, z1: 0, x2: 3, z2: 0, rooms: ['kitchen', 'living_dining'] });
    assert.deepEqual(out[1], { type: 'wall', id: 'w_east', x1: 5, z1: 0, x2: 8, z2: 0 });
  });

  it('suppress 改判（S3）：墙条目自带 suppressed 属性，实体盒不进场景', () => {
    const walls: WallSegment[] = [
      { id: 'w_west', x1: -5.88, z1: -3.0, x2: -5.88, z2: 5.0, suppressed: { reason: '西墙实体删除，改玻璃幕墙', replacement: 'west_curtain' } },
      { id: 'w_east', x1: 0, z1: 0, x2: 3, z2: 0 },
    ];
    const out = mergeSceneElements(walls, parseOverlay('version: 1'));
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], { type: 'wall', id: 'w_east', x1: 0, z1: 0, x2: 3, z2: 0 });
    // 被 suppress 的墙连 curtain_run 的 wall ref 都还能解析（玻璃仍要几何），只是不产实体盒
    const withGlass = mergeSceneElements(walls, parseOverlay(`
version: 1
elements:
  - id: west_curtain
    type: curtain_run
    wall: w_west
`));
    assert.ok(withGlass.some((el) => el.id === 'west_curtain'));
    assert.ok(!withGlass.some((el) => el.type === 'wall' && el.id === 'w_west'));
  });

  it('rejects join 值 outside the declared glass join semantics', () => {
    assert.throws(() =>
      parseOverlay(`
version: 1
elements:
  - id: x
    type: curtain_run
    wall: w_west
    join: mystery
`),
      /join/,
    );
    const cfg = parseOverlay(`
version: 1
elements:
  - id: x
    type: curtain_run
    wall: w_west
    join: continuous
  - id: y
    type: railing_run
    walls: [w_west, w_east]
    join: butt
`);
    assert.equal(cfg.elements[0].type === 'curtain_run' && cfg.elements[0].join, 'continuous');
  });

  it('elements appended to output after validation', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: west_curtain
    type: curtain_run
    points: [{x: -5.88, z: 4.87}, {x: -5.37, z: -3.36}]
  - id: living_frosted
    type: frosted_privacy
    points: [{x: 0, z: 2.86}, {x: 0, z: 4.00}]
    height: 2.8
`);
    const out = mergeSceneElements(WALLS, cfg);
    assert.equal(out.length, 4);
    const curtain = out.find((e) => e.id === 'west_curtain');
    assert.equal(curtain?.type, 'curtain_run');
    if (curtain?.type === 'curtain_run') assert.equal(curtain.height, 3.0);
    const frosted = out.find((e) => e.id === 'living_frosted');
    if (frosted?.type === 'frosted_privacy') {
      assert.equal(frosted.height, 2.8);
    }
  });

  // hinged_glass_door 三个用例（accept/reject/未声明字段）已随 issue #98 第三阶段 S1 删除：
  // overlay 0 元素死类型，schema 分支退场（DEC-2026-09-07-054 客卫玻璃门取消后无声明）。

  it('accepts shower_screen and passes points through untouched (2026-08-21)', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: shower_screen_mbath
    type: shower_screen
    points: [{x: 1.20, z: 1.10}, {x: 1.20, z: 2.60}]
    height: 2.0
`);
    const out = mergeSceneElements(WALLS, cfg);
    const screen = out.find((e) => e.id === 'shower_screen_mbath');
    assert.equal(screen?.type, 'shower_screen');
    if (screen?.type === 'shower_screen') {
      assert.equal(screen.points.length, 2);
      assert.equal(screen.points[0].x, 1.20);
      assert.equal(screen.points[1].z, 2.60);
      assert.equal(screen.height, 2.0);
      assert.equal(screen.sill, 0);
    }
  });

  it('guest bath glass door is removed (DEC-2026-09-07-054: fixed screen, open entry)', () => {
    const overlay = parseOverlayFiles();
    // DEC-2026-09-07-054：客卫取消铰接玻璃门，改整面固定玻璃 + 西端 0.70m 开敞入口
    const door = overlay.elements.find((element) => element.id === 'gbath_west_glass_door');
    assert.equal(door, undefined);
  });

  it('entry garden railing covers the north and west edges as one continuous run', () => {
    const layout = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
    const elements = mergeSceneElements(layout.walls as WallSegment[], parseOverlayFiles());
    const railing = elements.find((element) => element.id === 'entry_garden_nw_railing');
    assert.ok(railing && railing.type === 'railing_run');
    if (railing?.type !== 'railing_run') return;
    assert.equal(railing.height, 1.0);
    assert.deepEqual(railing.points, [
      { x: 15.5555, z: -1.315 },
      { x: 11.5105, z: -1.315 },
      { x: 11.5105, z: 2.155 },
    ]);
    assert.ok(!elements.some((element) => element.type === 'wall'
      && (element.id === 'w_ent_north_railing' || element.id === 'w_ent_west_railing')));
  });


  it('accepts floor_region and bay_sill in overlay', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: corridor_floor
    type: floor_region
    points:
      - {x: 0, z: 0}
      - {x: 2, z: 0}
      - {x: 2, z: 1}
      - {x: 0, z: 1}
    room: living_dining
    follow: living_dining
  - id: master_bay
    type: bay_sill
    points:
      - {x: -5.88, z: -0.93}
      - {x: -5.88, z: 4.39}
    depth: 1.10
    sill: 0.45
    height: 2.55
`);
    const out = mergeSceneElements(WALLS, cfg);
    const floor = out.find((e) => e.id === 'corridor_floor');
    assert.equal(floor?.type, 'floor_region');
    if (floor?.type === 'floor_region') {
      assert.equal(floor.room, 'living_dining');
      assert.equal(floor.points.length, 4);
    }
    const bay = out.find((e) => e.id === 'master_bay');
    assert.equal(bay?.type, 'bay_sill');
    if (bay?.type === 'bay_sill') {
      assert.equal(bay.depth, 1.10);
      assert.equal(bay.sill, 0.45);
      assert.equal(bay.height, 2.55);
    }
  });
});

describe('resolveWallRef', () => {
  const walls = [
    { id: 'w1', x1: 0, z1: 0, x2: 0, z2: 5 },
    { id: 'w2', x1: 0, z1: 5, x2: 0, z2: 10 },
  ];

  it('resolves single wall to two points', () => {
    const pts = resolveWallRef('w1', walls);
    assert.deepEqual(pts, [{ x: 0, z: 0 }, { x: 0, z: 5 }]);
  });

  it('merges collinear multi-wall into single segment', () => {
    const pts = resolveWallRef(['w1', 'w2'], walls);
    assert.equal(pts.length, 3);
    assert.deepEqual(pts[0], { x: 0, z: 0 });
    assert.deepEqual(pts[pts.length - 1], { x: 0, z: 10 });
  });

  it('throws on unknown wall id', () => {
    assert.throws(() => resolveWallRef('w999', walls), /Unknown wall id: w999/);
  });



});

describe('parseOverlay sliding_door_run (DEC-022)', () => {
  it('parses with defaults height 2.1 / panels 3 / open true', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: kitchen_dining_sliding_door
    type: sliding_door_run
    points: [{x: 7.2, z: 2.4}, {x: 10.8, z: 2.4}]
`);
    const el = cfg.elements[0] as Extract<typeof cfg.elements[number], { type: 'sliding_door_run' }>;
    assert.equal(el.type, 'sliding_door_run');
    assert.equal(el.height, 2.1);
    assert.equal(el.panels, 3);
    assert.equal(el.open, true);
  });

  it('rejects sliding_door_run without points', () => {
    assert.throws(
      () => parseOverlay(`
version: 1
elements:
  - id: d
    type: sliding_door_run
`),
      /points/
    );
  });

  it('accepts a single solid pocket door with blocker', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: mbath_single_pocket_door
    type: single_pocket_door_run
    opening_id: d_mbath
    points: [{x: 1.1604, z: 2.055}, {x: 1.9504, z: 2.055}]
    height: 2.45
    pocket_side: start
    mount_side: south
    leaf_thickness: 0.04
    casing_depth: 0.10
    status: inferred
    blocker:
      kind: pending_vendor_drawing
      owner: [业主, 商家]
      trigger: 厂家节点
      reverses_if: 尺寸不符时重算
      rationale: 厂家尺寸待核
`);
    const el = cfg.elements[0] as Extract<typeof cfg.elements[number], { type: 'single_pocket_door_run' }>;
    assert.equal(el.type, 'single_pocket_door_run');
    assert.equal(el.open, true);
    assert.equal(el.pocket_side, 'start');
    assert.equal(el.mount_side, 'south');
  });

  it('rejects single pocket door without blocker or with invalid casing depth', () => {
    const base = `
version: 1
elements:
  - id: d
    type: single_pocket_door_run
    opening_id: d_pocket
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
    height: 2.2
    pocket_side: start
    mount_side: south
    leaf_thickness: 0.04
    casing_depth: 0.10
`;
    assert.throws(() => parseOverlay(base), /blocker/);
    assert.throws(() => parseOverlay(`${base}    status: confirmed\n`.replace('casing_depth: 0.10', 'casing_depth: 0.03')), /casing_depth/);
  });
});
