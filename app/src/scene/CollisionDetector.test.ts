import { describe, it, expect } from 'vitest';
import { CollisionDetector } from './CollisionDetector.js';
import type { WallSegment } from '@shared/types';

// 墙夹具带 thickness/line_datum（2026-11-29 阶段 1）：碰撞 AABB 半厚按墙声明解算
//（shared/wall-faces.ts），无声明的墙 fail-closed 拒解；0.12 + centerline 下盒逐值不变。
const simpleWalls: WallSegment[] = [
  { id: 'north', x1: -2, z1: -2, x2: 2, z2: -2, thickness: 0.12, line_datum: 'centerline' },
  { id: 'south', x1: 2, z1: 2, x2: -2, z2: 2, thickness: 0.12, line_datum: 'centerline' },
  { id: 'east', x1: 2, z1: -2, x2: 2, z2: 2, thickness: 0.12, line_datum: 'centerline' },
  { id: 'west', x1: -2, z1: 2, x2: -2, z2: -2, thickness: 0.12, line_datum: 'centerline' },
];

describe('CollisionDetector', () => {
  it('allows movement in open space', () => {
    const cd = new CollisionDetector(simpleWalls);
    const result = cd.tryMove({ x: 0, y: 1.6, z: 0 }, { x: 0.5, y: 1.6, z: 0.5 });
    expect(result.x).toBeCloseTo(0.5);
    expect(result.z).toBeCloseTo(0.5);
  });

  it('blocks movement through north wall', () => {
    const cd = new CollisionDetector(simpleWalls);
    const from = { x: 0, y: 1.6, z: -1.6 };
    const desired = { x: 0, y: 1.6, z: -2.0 };
    const result = cd.tryMove(from, desired);
    expect(result.z).toBeCloseTo(-1.6);
  });

  it('slides along wall on X axis when Z is blocked', () => {
    const cd = new CollisionDetector(simpleWalls);
    const from = { x: 1.0, y: 1.6, z: -1.6 };
    const desired = { x: 1.3, y: 1.6, z: -2.0 };
    const result = cd.tryMove(from, desired);
    expect(result.x).toBeCloseTo(1.3);
    expect(result.z).toBeCloseTo(-1.6);
  });

  it('preserves Y coordinate', () => {
    const cd = new CollisionDetector(simpleWalls);
    const result = cd.tryMove({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 2.0, z: 0 });
    expect(result.y).toBeCloseTo(2.0);
  });

  it('returns from position when fully blocked', () => {
    const cd = new CollisionDetector(simpleWalls);
    const from = { x: 0, y: 1.6, z: -1.6 };
    const desired = { x: 0, y: 1.6, z: -2.0 };
    const result = cd.tryMove(from, desired);
    expect(result.x).toBeCloseTo(0);
    expect(result.z).toBeCloseTo(-1.6);
  });

  it('exposes wall AABBs', () => {
    const cd = new CollisionDetector(simpleWalls);
    expect(cd.getWalls().length).toBe(4);
  });

  it('creates gap in wall for door opening', () => {
    const wallWithDoor: WallSegment[] = [
      { id: 'north', x1: -2, z1: -2, x2: 2, z2: -2,  thickness: 0.12, line_datum: 'centerline', openings: [
        { id: 'd1', type: 'door', x: 0, z: -2, width: 1.0, height: 2.1 },
      ]},
    ];
    const cd = new CollisionDetector(wallWithDoor);
    expect(cd.getWalls().length).toBe(2);
    const result = cd.tryMove({ x: 0, y: 1.6, z: -1.6 }, { x: 0, y: 1.6, z: -2.0 });
    expect(result.z).toBeCloseTo(-2.0);
  });

  it('no collision when no walls', () => {
    const cd = new CollisionDetector([]);
    const result = cd.tryMove({ x: 0, y: 1.6, z: 0 }, { x: 100, y: 1.6, z: 100 });
    expect(result.x).toBeCloseTo(100);
    expect(result.z).toBeCloseTo(100);
  });

  describe('curtain_run collision segments', () => {
    it('blocks movement through multi-segment curtain wall', () => {
      const curtainWalls: WallSegment[] = [
        { id: 'cr:col:0', x1: 7.2, z1: 9.8, x2: 13.4, z2: 9.8 , thickness: 0.12, line_datum: 'centerline' },
        { id: 'cr:col:1', x1: 13.4, z1: 9.8, x2: 16.4, z2: 9.8 , thickness: 0.12, line_datum: 'centerline' },
      ];
      const cd = new CollisionDetector(curtainWalls);
      const result = cd.tryMove({ x: 10, y: 1.7, z: 9.4 }, { x: 10, y: 1.7, z: 9.9 });
      expect(result.z).toBeCloseTo(9.4);
    });

    it('each curtain segment produces an AABB', () => {
      const curtainWalls: WallSegment[] = [
        { id: 'c:0', x1: 0, z1: 5, x2: 3, z2: 5 , thickness: 0.12, line_datum: 'centerline' },
        { id: 'c:1', x1: 3, z1: 5, x2: 3, z2: 8 , thickness: 0.12, line_datum: 'centerline' },
      ];
      const cd = new CollisionDetector(curtainWalls);
      expect(cd.getWalls().length).toBe(2);
    });

    it('allows movement parallel to curtain wall', () => {
      const curtainWalls: WallSegment[] = [
        { id: 'c:0', x1: 7.2, z1: 9.8, x2: 16.4, z2: 9.8 , thickness: 0.12, line_datum: 'centerline' },
      ];
      const cd = new CollisionDetector(curtainWalls);
      const result = cd.tryMove({ x: 8, y: 1.7, z: 9.4 }, { x: 12, y: 1.7, z: 9.4 });
      expect(result.x).toBeCloseTo(12);
      expect(result.z).toBeCloseTo(9.4);
    });
  });

  describe('narrow door passability', () => {
    it('lets a centered capsule walk straight through a 0.7m door', () => {
      const wallWithNarrowDoor: WallSegment[] = [
        { id: 'south', x1: -2, z1: 2, x2: 2, z2: 2,  thickness: 0.12, line_datum: 'centerline', openings: [
          { id: 'd_narrow', type: 'door', x: 0, z: 2, width: 0.7, height: 2.1 },
        ]},
      ];
      const cd = new CollisionDetector(wallWithNarrowDoor);
      let pos = { x: 0, y: 1.7, z: 1.6 };
      for (let i = 0; i < 30; i++) {
        pos = cd.tryMove(pos, { x: 0, y: 1.7, z: pos.z + 0.032 });
      }
      expect(pos.z).toBeGreaterThan(2.2);
    });

    it('does not erode the door gap with longitudinal wall expansion', () => {
      const wallWithNarrowDoor: WallSegment[] = [
        { id: 'south', x1: -2, z1: 2, x2: 2, z2: 2,  thickness: 0.12, line_datum: 'centerline', openings: [
          { id: 'd_narrow', type: 'door', x: 0, z: 2, width: 0.7, height: 2.1 },
        ]},
      ];
      const cd = new CollisionDetector(wallWithNarrowDoor);
      const aabbs = cd.getWalls();
      const leftMaxX = Math.max(...aabbs.filter(a => a.maxX < 0).map(a => a.maxX));
      const rightMinX = Math.min(...aabbs.filter(a => a.minX > 0).map(a => a.minX));
      expect(rightMinX - leftMaxX).toBeGreaterThanOrEqual(0.7 - 0.001);
    });
  });

  // 成品门小于毛坯洞口（2026-12-06 门框改动评审发现）：侧边回填是墙、锁侧框内移到门扇远边，
  // 碰撞缺口收到门扇范围，不再按毛坯洞宽放行（否则会走进回填与门框里）。
  describe('finished-leaf door gap (door_leaf_width)', () => {
    const wallWith = (opening: Record<string, unknown>): WallSegment[] => [
      { id: 'north', x1: 0, z1: 0, x2: 3, z2: 0, thickness: 0.12, line_datum: 'centerline', openings: [
        { id: 'd_leaf', type: 'door', x: 1.5, z: 0, width: 0.98, height: 2.445, swing: 'inward', hinge: 'start', ...opening },
      ] },
    ];
    const solidAt = (walls: WallSegment[], x: number) => new CollisionDetector(walls).getWalls().some(a => x > a.minX && x < a.maxX);

    it('narrows the walk-through gap to the leaf span: the side infill is solid', () => {
      // 毛坯洞口 1.01..1.99、成品门 800：合页在 from 端 → 门扇 1.01..1.81，侧边回填 1.81..1.99 是墙。
      const walls = wallWith({ door_leaf_width: 0.8, door_leaf_height: 2.0 });
      expect(new CollisionDetector(walls).getWalls().length).toBe(2);
      expect(solidAt(walls, 1.9)).toBe(true);
      expect(solidAt(walls, 1.5)).toBe(false);
      expect(solidAt(walls, 0.5)).toBe(true);
    });

    it('keeps the rough-opening gap when the leaf fills the rough opening', () => {
      const walls = wallWith({});
      expect(solidAt(walls, 1.9)).toBe(false);
      expect(solidAt(walls, 1.5)).toBe(false);
    });

    it('follows the hinge side: with the hinge at the to end the solid infill sits on the from-end side', () => {
      const walls = wallWith({ door_leaf_width: 0.8, door_leaf_height: 2.0, hinge: 'end' });
      // 毛坯洞口 1.01..1.99；合页在 to 端 → 门扇 1.19..1.99，侧边回填 1.01..1.19 是墙。
      expect(solidAt(walls, 1.1)).toBe(true);
      expect(solidAt(walls, 1.9)).toBe(false);
      expect(solidAt(walls, 1.5)).toBe(false);
    });

    it('uses the same leaf span on a diagonal wall', () => {
      // 斜墙 (0,0)→(3,4)，长 5；洞口中心在沿墙 2.5 处 = (1.5, 2.0)，毛坯宽 0.98、成品门 0.8、合页在 from 端。
      const walls: WallSegment[] = [
        { id: 'diag', x1: 0, z1: 0, x2: 3, z2: 4, thickness: 0.12, line_datum: 'centerline', openings: [
          { id: 'd_diag', type: 'door', x: 1.5, z: 2, width: 0.98, height: 2.445, swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0 },
        ] },
      ];
      const aabbs = new CollisionDetector(walls).getWalls();
      // 非轴对齐墙按「更接近水平还是竖直」落成盒：这里 |ux| = 0.6 < |uz| = 0.8 → 竖直盒，z 取该段的 z 范围。
      // 门扇沿墙范围 2.01..2.81 → 远段从沿墙 2.81 起（到墙端再延半个墙厚 0.06 → z = 5.06 × 0.8 = 4.048），
      // 近端 z = 2.81 × 0.8 = 2.248；若退回毛坯洞宽则是 2.99 × 0.8 = 2.392。
      const far = aabbs.filter((a) => Math.abs(a.maxZ - 4.048) < 1e-6);
      expect(far.length).toBe(1);
      expect(far[0].minZ).toBeCloseTo(2.248, 6);
    });
  });
});
