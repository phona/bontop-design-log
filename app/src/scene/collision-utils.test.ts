import { describe, it, expect } from 'vitest';
import { extractCollisionWalls } from './collision-utils.js';

describe('extractCollisionWalls', () => {
  it('extracts type=wall elements', () => {
    const elements = [
      { type: 'wall', id: 'w1', x1: 0, z1: 0, x2: 5, z2: 0 },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls.length).toBe(1);
    expect(walls[0].id).toBe('w1');
    expect(walls[0].x1).toBe(0);
    expect(walls[0].x2).toBe(5);
  });

  it('skips demolish walls so invisible demolition walls do not block movement', () => {
    const elements = [
      { type: 'wall', id: 'w_keep', x1: 0, z1: 0, x2: 5, z2: 0 },
      { type: 'wall', id: 'w_demo', x1: 0, z1: 1, x2: 5, z2: 1, demolish: true },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls.map((wall) => wall.id)).toEqual(['w_keep']);
  });

  it('includes curtain_run points as collision segments', () => {
    const elements = [
      { type: 'wall', id: 'w1', x1: 0, z1: 0, x2: 5, z2: 0 },
      {
        type: 'curtain_run', id: 'cr1', points: [
          { x: 7.2, z: 9.8 }, { x: 13.4, z: 9.8 }, { x: 16.4, z: 9.8 },
        ],
      },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls.length).toBe(3);
    expect(walls[1].id).toBe('cr1:col:0');
    expect(walls[1].x1).toBeCloseTo(7.2);
    expect(walls[1].x2).toBeCloseTo(13.4);
    expect(walls[2].id).toBe('cr1:col:1');
    expect(walls[2].x1).toBeCloseTo(13.4);
    expect(walls[2].x2).toBeCloseTo(16.4);
  });

  it('includes wall_run points as collision segments (e.g. 半墙)', () => {
    const elements = [
      { type: 'wall_run', id: 'wr1', points: [{ x: 1.11, z: 2.91 }, { x: 1.11, z: 3.41 }] },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls.length).toBe(1);
    expect(walls[0].id).toBe('wr1:col:0');
    expect(walls[0].z1).toBeCloseTo(2.91);
    expect(walls[0].z2).toBeCloseTo(3.41);
  });

  it('ignores non-collidable element types', () => {
    const elements = [
      { type: 'floor_region', id: 'f1', points: [{ x: 0, z: 0 }] },
      { type: 'railing_run', id: 'r1', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
      { type: 'bay_sill', id: 'bs1', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
      { type: 'shower_screen', id: 'ss1', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls.length).toBe(0);
  });

  it('returns empty for undefined input', () => {
    expect(extractCollisionWalls(undefined)).toEqual([]);
  });

  it('skips curtain_run with fewer than 2 points', () => {
    const elements = [
      { type: 'curtain_run', id: 'cr1', points: [{ x: 0, z: 0 }] },
    ];
    expect(extractCollisionWalls(elements).length).toBe(0);
  });

  it('preserves wall openings for door gap splitting', () => {
    const elements = [
      {
        type: 'wall', id: 'w1', x1: 0, z1: 0, x2: 5, z2: 0,
        openings: [{ id: 'd1', type: 'door', x: 2.5, z: 0, width: 1.0, height: 2.1 }],
      },
    ];
    const walls = extractCollisionWalls(elements);
    expect(walls[0].openings).toHaveLength(1);
    expect(walls[0].openings![0].id).toBe('d1');
  });
});

// extractCollisionWalls hinged_glass_door 用例已随 issue #98 第三阶段 S1 删除
// （overlay 0 元素死类型，碰撞提取分支同步退场）。

describe('extractCollisionWalls sliding_door_run (DEC-022)', () => {
  it('collides only when closed', () => {
    const closed = extractCollisionWalls([
      { type: 'sliding_door_run', id: 'sd1', open: false, points: [{ x: 7.2, z: 2.4 }, { x: 10.8, z: 2.4 }] },
    ] as any);
    expect(closed.length).toBe(1);
    expect(closed[0].id).toBe('sd1:col:0');
    expect(closed[0].x1).toBeCloseTo(7.2);
    expect(closed[0].x2).toBeCloseTo(10.8);
  });

  it('no collision when open (default state)', () => {
    const open = extractCollisionWalls([
      { type: 'sliding_door_run', id: 'sd1', open: true, points: [{ x: 7.2, z: 2.4 }, { x: 10.8, z: 2.4 }] },
      { type: 'sliding_door_run', id: 'sd2', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
    ] as any);
    expect(open.length).toBe(0);
  });
});

describe('extractCollisionWalls single_pocket_door_run', () => {
  const door = {
    type: 'single_pocket_door_run', id: 'mbath_single_pocket_door', opening_id: 'd_mbath', open: true,
    points: [{ x: 1.1604, z: 2.055 }, { x: 1.9504, z: 2.055 }],
    pocket_side: 'start', mount_side: 'south', leaf_thickness: 0.04, casing_depth: 0.10,
  } as any;

  it('keeps both the parked leaf and fixed casing collision when open', () => {
    const walls = extractCollisionWalls([door]);
    expect(walls.map((wall) => wall.id)).toEqual([
      'mbath_single_pocket_door:col:leaf',
      'mbath_single_pocket_door:col:casing-front',
      'mbath_single_pocket_door:col:casing-side:0',
      'mbath_single_pocket_door:col:casing-side:1',
    ]);
  });

  it('adds the leaf collision when closed', () => {
    const walls = extractCollisionWalls([{ ...door, open: false }]);
    expect(walls.map((wall) => wall.id)).toContain('mbath_single_pocket_door:col:leaf');
    expect(walls).toHaveLength(4);
  });
});

describe('extractCollisionWalls multi_panel_sliding_door_run', () => {
  const walls = [
    { type: 'wall', id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, thickness: 0.12, line_datum: 'centerline' as const },
    { type: 'wall', id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' as const },
  ];
  const door = {
    type: 'multi_panel_sliding_door_run', id: 'multi_panel_sliding_door_gbath', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
    end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, leaf_bottom_gap: 0.005, open: true, stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
  } as any;

  it('closed state is one full-line barrier', () => {
    const collisions = extractCollisionWalls([...walls, { ...door, open: false }]).filter((wall) => (wall.id ?? '').startsWith(door.id));
    expect(collisions.map((wall) => wall.id)).toEqual(['multi_panel_sliding_door_gbath:col:closed_barrier']);
    expect(collisions[0].x1).toBeCloseTo(5.8154);
    expect(collisions[0].x2).toBeCloseTo(7.293);
  });

  it('open state only collides with the east stack and east post', () => {
    const collisions = extractCollisionWalls([...walls, door]).filter((wall) => (wall.id ?? '').startsWith(door.id));
    expect(collisions.map((wall) => wall.id)).toEqual([
      'multi_panel_sliding_door_gbath:col:stack',
      'multi_panel_sliding_door_gbath:col:stack_post',
    ]);
    expect(Math.min(collisions[0].x1, collisions[0].x2)).toBeGreaterThanOrEqual(6.800466 - 1e-6);
    expect(collisions[1].x1).toBeCloseTo(7.293);
    expect(collisions[1].z2).toBeCloseTo(2.43);
  });
});
