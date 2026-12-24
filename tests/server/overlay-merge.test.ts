import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { parseOverlay, mergeSceneElements, resolveWallRef } from '../../server/overlay-merge.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { WallSegment, VertexLayoutYaml } from '../../shared/types.js';
import { parsePlumbingPoints, PlumbingPointProjectionSchema } from '../../shared/project-render-facts-schema.js';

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

  it('derives curtain_run thickness from host walls and keeps per-part thickness', () => {
    const walls: WallSegment[] = [
      { id: 'w_a', x1: 0, z1: 0, x2: 2, z2: 0, thickness: 0.24, line_datum: 'centerline' },
      { id: 'w_b', x1: 2, z1: 0, x2: 4, z2: 0, thickness: 0.38, line_datum: 'centerline' },
    ];
    const cfg = parseOverlay(`
version: 1
elements:
  - id: single
    type: curtain_run
    wall: w_a
  - id: segmented
    type: curtain_run
    walls: [w_a, w_b]
    parts:
      - { id: a, wall: w_a }
      - { id: b, wall: w_b }
`);
    const elements = mergeSceneElements(walls, cfg);
    const single = elements.find((element) => element.id === 'single');
    assert.ok(single?.type === 'curtain_run');
    assert.equal(single.thickness, 0.24);
    assert.deepEqual(single.wallRefs, ['w_a']);
    const segmented = elements.find((element) => element.id === 'segmented');
    assert.ok(segmented?.type === 'curtain_run');
    assert.equal(segmented.thickness, undefined, '不同厚度连续 run 不塌成一个整体厚度');
    assert.deepEqual(segmented.parts?.map((part) => part.thickness), [0.24, 0.38]);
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
  it('parses wall_run color/roughness optional fields and passes them through', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: baffle
    type: wall_run
    points: [{x: 7.4805, z: 1.6}, {x: 8.11675, z: 1.6}]
    height: 2.5
    thickness: 0.018
    line_datum: centerline
    color: '#b79e7c'
    roughness: 0.6
`);
    const el = cfg.elements[0];
    assert.equal(el.type, 'wall_run');
    if (el.type === 'wall_run') {
      assert.equal(el.color, '#b79e7c');
      assert.equal(el.roughness, 0.6);
    }
  });

  it('leaves wall_run color/roughness undefined when omitted', () => {
    const cfg = parseOverlay(`
version: 1
elements:
  - id: plain
    type: wall_run
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
    height: 2.4
    thickness: 0.12
    line_datum: centerline
`);
    const el = cfg.elements[0];
    assert.equal(el.type, 'wall_run');
    if (el.type === 'wall_run') {
      assert.equal(el.color, undefined);
      assert.equal(el.roughness, undefined);
    }
  });

  it('rejects wall_run with out-of-range roughness', () => {
    assert.throws(() => parseOverlay(`
version: 1
elements:
  - id: bad_rough
    type: wall_run
    points: [{x: 0, z: 0}, {x: 1, z: 0}]
    height: 2.4
    thickness: 0.12
    line_datum: centerline
    roughness: 1.5
`));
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


  it('real curtain runs carry their host-wall band thickness into plan/DXF consumers', () => {
    const layout = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
    const elements = mergeSceneElements(layout.walls as WallSegment[], parseOverlayFiles());
    const byId = new Map(elements.map((element) => [element.id, element]));
    const west = byId.get('west_curtain');
    assert.ok(west?.type === 'curtain_run');
    assert.deepEqual(west.parts?.map((part) => part.thickness), [0.238, 0.360, 0.360, 0.360, 0.380, 0.380]);
    // north_recess_curtain 2026-12-15 起按墙拆 parts（west_curtain 同款 per-wall parts）：
    // 本钉数的是「幕墙带厚度仍从宿主墙透传」——拆段后厚度住 part.thickness（每段 0.240 = 宿主墙 0.24），
    // 元素级 thickness 与 west_curtain 同形（有 parts 时不再重复落元素级值），DXF/平面消费方
    // 走 part.thickness ?? element.thickness 兜底链（shared/dxf/project-dxf.ts 幕墙段）。
    const recess = byId.get('north_recess_curtain');
    assert.ok(recess?.type === 'curtain_run', 'north_recess_curtain 必须解析为 curtain_run');
    assert.deepEqual(recess.parts?.map((part) => part.thickness), [0.240, 0.240]);
    const livingSouth = byId.get('living_south_curtain');
    assert.ok(livingSouth?.type === 'curtain_run', 'living_south_curtain 必须解析为 curtain_run');
    assert.equal(livingSouth.thickness, 0.240, 'living_south_curtain 必须带宿主墙厚度');
    assert.equal(byId.has('kitchen_north_curtain'), false, '厨房北墙玻璃由 w_kit_north 窗洞表达，不另建 curtain_run');
    const kitchenWall = byId.get('w_kit_north');
    assert.ok(kitchenWall?.type === 'wall');
    const kitchenWindow = kitchenWall.openings?.find((opening) => opening.id === 'win_kitchen_north');
    assert.ok(kitchenWindow, '厨房北墙必须保留落地玻璃洞口');
    assert.equal(kitchenWindow.width, 2.575);
    assert.equal(kitchenWindow.sill, 0.15);
    assert.equal(kitchenWindow.height, 2.051);
    const kitchenBay = byId.get('kitchen_north_bay');
    assert.ok(kitchenBay?.type === 'bay_sill');
    assert.deepEqual(kitchenBay?.along?.map((v) => +v.toFixed(6)), [0, 3.465], '2026-12-16 业主裁定：飘窗板通长到东墙室内面，不限于窗洞');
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

describe('parseOverlay multi_panel_sliding_door_run', () => {
  const base = `
version: 1
elements:
  - id: multi_panel_sliding_door_gbath
    type: multi_panel_sliding_door_run
    room: guest_bath
    line_anchor: {wall: w_gbath_east, wall_side: west, along: 0.9925}
    start_wall: {wall: w_gbath_west, wall_side: east}
    end_wall: {wall: w_gbath_east, wall_side: west}
    panels: 3
    height: 2.10
    leaf_bottom_gap: 0.005
    open: true
    stack_side: east
    frame_side: south
    frame_depth: 0.08
    leaf_thickness: 0.008
    status: pending
    blocker:
      kind: pending_vendor_drawing
      owner: [业主, 商家, 设计]
      trigger: 销售深化与贴砖后复尺
      reverses_if: 框位或叠收厚度改变时重算
      rationale: 节点与尺寸未冻结
`;

  it('accepts wall-face anchors and preserves the strict door contract', () => {
    const cfg = parseOverlay(base);
    const el = cfg.elements[0] as Extract<typeof cfg.elements[number], { type: 'multi_panel_sliding_door_run' }>;
    assert.equal(el.type, 'multi_panel_sliding_door_run');
    assert.equal(el.panels, 3);
    assert.equal(el.open, true);
    assert.equal(el.stack_side, 'east');
    assert.equal(el.frame_side, 'south');
    assert.equal(el.line_anchor.along, 0.9925);
  });

  it('rejects absolute coordinates and single-value glass/track fields', () => {
    assert.throws(() => parseOverlay(`${base}    points: [{x: 5.8154, z: 2.35}, {x: 7.293, z: 2.35}]\n`), /Unrecognized|strict/i);
    assert.throws(() => parseOverlay(`${base}    glass: clear\n`), /Unrecognized|strict/i);
    assert.throws(() => parseOverlay(`${base}    track_mount: ceiling\n`), /Unrecognized|strict/i);
  });

  it('requires blocker, both end-wall anchors and at least two panels', () => {
    assert.throws(() => parseOverlay(base.replace(/    status: pending[\s\S]*?      rationale: 节点与尺寸未冻结\n/, '')), /blocker/);
    assert.throws(() => parseOverlay(base.replace('    end_wall: {wall: w_gbath_east, wall_side: west}\n', '')), /end_wall/);
    assert.throws(() => parseOverlay(base.replace('    panels: 3\n', '    panels: 1\n')), /panels/);
  });

  const step = `    wet_floor_step:
      height: 0.03
      bevel_width: 0.01
      north_wall: w_balc_south
      north_wall_side: south
      plumbing_point_ids: [drain_gbath_shower]
`;

  it('requires leaf_bottom_gap and every wet-floor-step field', () => {
    assert.throws(() => parseOverlay(base.replace('    leaf_bottom_gap: 0.005\n', '')), /leaf_bottom_gap/);
    const withStep = parseOverlay(base + step);
    const parsed = withStep.elements[0] as Extract<typeof withStep.elements[number], { type: 'multi_panel_sliding_door_run' }>;
    assert.equal(parsed.wet_floor_step?.height, 0.03);
    assert.equal(parsed.wet_floor_step?.bevel_width, 0.01);
    for (const line of [
      '      height: 0.03\n',
      '      bevel_width: 0.01\n',
      '      north_wall: w_balc_south\n',
      '      north_wall_side: south\n',
      '      plumbing_point_ids: [drain_gbath_shower]\n',
    ]) {
      assert.throws(() => parseOverlay(base + step.replace(line, '')), /wet_floor_step|height|bevel_width|north_wall|plumbing_point_ids/);
    }
    assert.throws(() => parseOverlay(base + step + '      blocker: {kind: pending_adjudication, owner: [业主], trigger: t, reverses_if: r, rationale: x}\n'), /Unrecognized|blocker/);
    assert.throws(() => parseOverlay(base + step + '      bevel_blocker: {kind: pending_adjudication, owner: [业主], trigger: t, reverses_if: r, rationale: x}\n'), /Unrecognized|bevel_blocker/);
  });

  it('rejects a step bevel wider than the door frame band', () => {
    assert.throws(() => parseOverlay(base + step.replace('      bevel_width: 0.01', '      bevel_width: 0.081')), /bevel_width/);
    assert.throws(() => parseOverlay(base + step.replace('      height: 0.03', '      height: 0')), /height/);
  });
});

describe('parseOverlay pipe_box wall anchor + niche', () => {
  const base = `
version: 1
elements:
  - id: pipe_box_gbath_riser
    type: pipe_box
    room: guest_bath
    riser: drain_riser_guest_bath
    pipes: 1
    width: 0.20
    depth: 0.20
    faces: 3
    bottom: 0
    top: 2.50
    wall: w_gbath_east
    wall_side: west
    along_start: 0.1275
    niche:
      wall: w_gbath_east
      wall_side: west
      along:
        north: {host: pipe_box_gbath_riser, edge: south, offset: 0}
        south: {host: shower_gbath, edge: cold_hot_midpoint, offset: -0.075}
      bottom: 1.20
      height: 0.35
      layers: 1
    status: confirmed
`;

  it('accepts the niche contract and layers=2 + shelf_thickness without creating a top-level element', () => {
    const cfg = parseOverlay(base.replace('      layers: 1', '      layers: 2\n      shelf_thickness: 0.04'));
    assert.equal(cfg.elements.length, 1);
    const box = cfg.elements[0] as Extract<typeof cfg.elements[number], { type: 'pipe_box' }>;
    assert.equal(box.type, 'pipe_box');
    assert.equal(box.along_start, 0.1275);
    assert.equal(box.niche?.layers, 2);
    assert.equal(box.niche?.shelf_thickness, 0.04);
    assert.equal(box.niche?.along.south.offset, -0.075);
    assert.equal('id' in box.niche!, false);
  });

  it('2026-12-07 贴门边两层壁龛：南北边各挂一个参照，offset 自由、层数与隔板必须配套', () => {
    const doorSide = base
      .replace('north: {host: pipe_box_gbath_riser, edge: south, offset: 0}', 'north: {host: shower_gbath, edge: cold_hot_midpoint, offset: 0.07}')
      .replace('south: {host: shower_gbath, edge: cold_hot_midpoint, offset: -0.075}', 'south: {host: multi_panel_sliding_door_gbath, edge: door_line, offset: -0.078}')
      .replace('      layers: 1', '      layers: 2\n      shelf_thickness: 0.04');
    const cfg = parseOverlay(doorSide);
    const box = cfg.elements[0] as Extract<typeof cfg.elements[number], { type: 'pipe_box' }>;
    assert.deepEqual(box.niche?.along, {
      north: { host: 'shower_gbath', edge: 'cold_hot_midpoint', offset: 0.07 },
      south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line', offset: -0.078 },
    });
    assert.equal(box.niche?.shelf_thickness, 0.04);
    // 两层缺隔板 / 单层带隔板 → 都拒绝
    assert.throws(() => parseOverlay(base.replace('      layers: 1', '      layers: 2')), /layers=2 必须声明 shelf_thickness/);
    assert.throws(() => parseOverlay(base.replace('      layers: 1', '      layers: 1\n      shelf_thickness: 0.04')), /layers=2 必须声明 shelf_thickness/);
    // 未知参照边
    assert.throws(() => parseOverlay(base.replace('edge: cold_hot_midpoint', 'edge: valve_center')), /Invalid option/);
  });

  it('rejects partial anchors and niche/host relation drift（L 上限已随两根立管实测撤销）', () => {
    assert.throws(() => parseOverlay(base.replace('    along_start: 0.1275\n', '')), /同时声明或同时省略/);
    assert.doesNotThrow(() => parseOverlay(base.replace('    width: 0.20', '    width: 0.41')));
    assert.throws(() => parseOverlay(base.replace('host: pipe_box_gbath_riser', 'host: another_box')), /edge=south 的宿主必须是包管自身/);
    assert.throws(() => parseOverlay(base.replace('      wall: w_gbath_east\n      wall_side: west\n      along:', '      wall: w_gbath_west\n      wall_side: west\n      along:')), /墙与墙侧必须与宿主包管一致/);
    assert.throws(() => parseOverlay(base.replace('      bottom: 1.20', '      bottom: 2.30')), /标高范围/);
    assert.throws(() => parseOverlay(base.replace('      bottom: 1.20', '      bottom: 1.19')), /壁龛底下限/);
  });

  it('column_width 必须 ≥ width 且要求墙锚；shower_mount 要求墙锚', () => {
    const noAnchor = base
      .replace('    wall: w_gbath_east\n', '')
      .replace('    wall_side: west\n', '')
      .replace('    along_start: 0.1275\n', '');
    assert.doesNotThrow(() => parseOverlay(base.replace('    width: 0.20', '    width: 0.20\n    column_width: 0.60')));
    assert.throws(() => parseOverlay(base.replace('    width: 0.20', '    width: 0.20\n    column_width: 0.10')), /column_width 是砌体柱总宽/);
    assert.throws(() => parseOverlay(noAnchor.replace('    width: 0.20', '    width: 0.20\n    column_width: 0.60')), /column_width 要求宿主包管声明/);
    assert.throws(() => parseOverlay(noAnchor.replace('    width: 0.20', '    width: 0.20\n    shower_mount: shower_gbath')), /shower_mount 要求宿主包管声明/);
  });

  it('rejects independent niche identity, depth, face, status and absolute geometry', () => {
    for (const field of [
      '      id: niche_gbath\n',
      '      depth: 0.20\n',
      '      depth_from: pipe_box\n',
      '      face_alignment: flush\n',
      '      status: inferred\n',
      '      x: 7.19\n',
      '      z: 1.84\n',
      '      points: [{x: 7.19, z: 1.84}]\n',
    ]) {
      assert.throws(() => parseOverlay(base.replace('    niche:\n', `    niche:\n${field}`)), /Unrecognized|strict/i, field);
    }
  });
});

describe('plumbing shower interface schema', () => {
  const base = `
- id: shower_gbath
  room: guest_bath
  type: shower
  wall: w_gbath_east
  wall_side: west
  along: 0.6425
  interface: {valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06, handset_side: north, handset_reach_max: 0.105, rail_offset: 0}
`;
  const expected = { valve_max_width: 0.39, valve_top_max: 1.12, rail_max_width: 0.06, handset_side: 'north', handset_reach_max: 0.105, rail_offset: 0 };

  it('parses and projects only the machine envelope numbers (开关/杆/手持)', () => {
    const points = parsePlumbingPoints(base);
    assert.deepEqual(points[0].interface, expected);
    assert.deepEqual(PlumbingPointProjectionSchema.parse(points[0]).interface, points[0].interface);
  });

  it('手持停侧与伸出包络必填：缺一个即拒绝', () => {
    assert.throws(() => parsePlumbingPoints(base.replace(', handset_side: north, handset_reach_max: 0.105', '')), /Invalid input/);
    assert.throws(() => parsePlumbingPoints(base.replace('handset_side: north', 'handset_side: northeast')), /Invalid option/);
    assert.throws(() => parsePlumbingPoints(base.replace('handset_reach_max: 0.105', 'handset_reach_max: 0')), /expected number to be >0/);
  });

  it('rejects extra centre/rail-zone fields and non-positive numbers', () => {
    assert.throws(() => parsePlumbingPoints(base.replace('rail_max_width: 0.06', 'rail_max_width: 0.06, rail_center_offset_from_box_south: 0.08')), /Unrecognized|strict/i);
    assert.throws(() => parsePlumbingPoints(base.replace('rail_max_width: 0.06', 'rail_max_width: 0')), /expected number to be >0/);
  });
});
