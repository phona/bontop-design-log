import { parseOverlayFiles } from '../../../server/overlay-merge.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { baySillBbox, buildBaySillGeometry } from '../../../shared/render/BaySillGeometry.js';
import type { ResolvedRoom } from '../../../shared/types.js';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlay } from '../../../server/overlay-merge.js';

const room = (id: string, x: number, z: number, width: number, depth: number): ResolvedRoom => ({ id, name: id, x, z, width, depth, height: 2.8, type: 'private', boundary_count: 4 });

test('bay sill expands a south wall inward (into the room) by the full depth', () => {
  // 上飘窗收敛到户型内部：南墙飘窗占用室内南侧条带 z 8.7..9.8，不向室外凸出
  const geometry = buildBaySillGeometry([{ wallId: 'south', rooms: ['r'], segments: [{ wallId: 'south', rooms: ['r'], x1: 0, z1: 9.8, x2: 4.2, z2: 9.8 }] }], [room('r', 2.1, 7, 4.2, 5.6)], 1.1);
  const box = baySillBbox(geometry);
  assert.ok(Math.abs(box.minX - 0) < 1e-6 && Math.abs(box.maxX - 4.2) < 1e-6, JSON.stringify(box));
  assert.ok(Math.abs(box.minZ - 8.7) < 1e-6 && Math.abs(box.maxZ - 9.8) < 1e-6, JSON.stringify(box));
});

test('bay sill along clips a high window to its clear width, leaving the wall pier outside', () => {
  const refs = [{ wallId: 'north', rooms: ['r'], segments: [{ wallId: 'north', rooms: ['r'], x1: 0, z1: 0, x2: 3.585, z2: 0 }] }];
  const geometry = buildBaySillGeometry(refs, [room('r', 1.7925, 2, 3.585, 4)], 1.1, undefined, [0, 2.575]);
  const box = baySillBbox(geometry);
  assert.ok(Math.abs(box.minX - 0) < 1e-6 && Math.abs(box.maxX - 2.575) < 1e-6, JSON.stringify(box));
  assert.ok(Math.abs(box.minZ - 0) < 1e-6 && Math.abs(box.maxZ - 1.1) < 1e-6, JSON.stringify(box));
});

test('bay sill expands north/east/west walls inward by the full depth', () => {
  const cases = [
    { id: 'north', segment: { x1: 0, z1: 0, x2: 4, z2: 0 }, r: room('r', 2, 2, 4, 4), expected: { minX: 0, maxX: 4, minZ: 0, maxZ: 1.1 } },
    { id: 'east', segment: { x1: 4, z1: 0, x2: 4, z2: 4 }, r: room('r', 2, 2, 4, 4), expected: { minX: 2.9, maxX: 4, minZ: 0, maxZ: 4 } },
    { id: 'west', segment: { x1: 0, z1: 4, x2: 0, z2: 0 }, r: room('r', 2, 2, 4, 4), expected: { minX: 0, maxX: 1.1, minZ: 0, maxZ: 4 } },
  ] as const;
  for (const item of cases) {
    const geometry = buildBaySillGeometry([{ wallId: item.id, rooms: ['r'], segments: [{ wallId: item.id, rooms: ['r'], ...item.segment }] }], [item.r], 1.1);
    const box = baySillBbox(geometry);
    for (const key of ['minX', 'maxX', 'minZ', 'maxZ'] as const) {
      assert.ok(Math.abs(box[key] - item.expected[key]) < 1e-6, `${item.id} ${key}: ${JSON.stringify(box)}`);
    }
  }
});

test('bay sill joins an interior corner without leaving the room', () => {
  const geometry = buildBaySillGeometry([
    { wallId: 'west', rooms: ['r'], segments: [{ wallId: 'west', rooms: ['r'], x1: 0, z1: 4, x2: 0, z2: 0 }] },
    { wallId: 'north', rooms: ['r'], segments: [{ wallId: 'north', rooms: ['r'], x1: 0, z1: 0, x2: 4, z2: 0 }] },
  ], [room('r', 2, 2, 4, 4)], 1.1);
  const box = baySillBbox(geometry);
  // 收敛到室内：西臂 x 0..1.1 + 北臂 z 0..1.1，角部在室内闭合，不越过墙线
  assert.ok(Math.abs(box.minX - 0) < 1e-6, JSON.stringify(box));
  assert.ok(Math.abs(box.maxZ - 4) < 1e-6, JSON.stringify(box));
  assert.ok(geometry.outline.every((point) => point.x >= -1e-6 && point.z >= -1e-6), 'must stay on the room side of the walls');
});

test('bay sill retains arc segments owned by the referenced wall only', () => {
  const geometry = buildBaySillGeometry([{ wallId: 'arc-wall', rooms: ['r'], segments: [
    { wallId: 'arc-wall', rooms: ['r'], x1: 0, z1: 0, x2: 0, z2: 1, kind: 'arc', radius: 1, cx: 1, cz: 1 },
    { wallId: 'arc-wall', rooms: ['r'], x1: 0, z1: 1, x2: 1, z2: 2, kind: 'arc', radius: 1, cx: 1, cz: 1 },
  ] }], [room('r', 2, 2, 4, 4)], 1.1);
  assert.equal(geometry.segments.length, 2);
  assert.ok(geometry.segments.every((segment) => segment.wallId === 'arc-wall'));
});

test('bay sill rejects a source gap instead of mitering across it', () => {
  assert.throws(() => buildBaySillGeometry([{ wallId: 'gap', rooms: ['r'], segments: [
    { wallId: 'gap', rooms: ['r'], x1: 0, z1: 0, x2: 1, z2: 0 },
    { wallId: 'gap', rooms: ['r'], x1: 1.01, z1: 0, x2: 1, z2: 1 },
  ] }], [room('r', 0.5, 0.5, 2, 2)], 1.1), /gap/);
});

test('bay sill accepts a reversed contiguous segment without a diagonal gap', () => {
  const geometry = buildBaySillGeometry([{ wallId: 'corner', rooms: ['r'], segments: [
    { wallId: 'corner', rooms: ['r'], x1: 0, z1: 1, x2: 0, z2: 0 },
    { wallId: 'corner', rooms: ['r'], x1: 1, z1: 0, x2: 0, z2: 0 },
  ] }], [room('r', 0.5, 0.5, 2, 2)], 1.1);
  assert.equal(geometry.segments[1].x1, 0);
  assert.equal(geometry.segments[1].z1, 0);
  assert.equal(geometry.segments[1].x2, 1);
  assert.equal(geometry.segments[1].z2, 0);
});

// 2026-12-03 主卧 SW 飘窗窄修复：显式前缘按对象 opt-in，墙侧弧与未声明对象零影响。
test('explicit front_path replaces the radial arc front but keeps the wall-side arc and wallPath order', () => {
  // 圆心 (1,0)、半径 1 的四分之一圆：起点 (0,0)、终点 (1,1)。
  const refs = [{ wallId: 'arc-wall', rooms: ['r'], segments: [
    { wallId: 'arc-wall', rooms: ['r'], x1: 0, z1: 0, x2: 1, z2: 1, kind: 'arc' as const, radius: 1, cx: 1, cz: 0 },
  ] }];
  const rooms = [room('r', 2, 2, 4, 4)];
  const front = [{ x: 1, z: 0.4 }, { x: 2, z: 0.4 }];
  const g = buildBaySillGeometry(refs, rooms, 1.18, front);
  assert.deepEqual(g.frontPath, front, '前缘必须逐点等于显式声明，不做径向偏移');
  assert.equal(g.wallPath[0].x, 0, 'wallPath[0] 必须保持墙线起点（不能被 reverse 翻转）');
  assert.ok(Math.abs(g.wallPath.at(-1)!.z - 1) < 1e-6, 'wallPath 末点必须保持墙线终点');
  assert.equal(g.segments[0].kind, 'arc', '墙侧弧段仍需保留供外轮廓使用');
  // baseline 用一条与显式前缘同向的直墙：径向偏移会把它推到 z=1.18，与显式 z=0.4 不同。
  const straight = [{ wallId: 'wall', rooms: ['r'], segments: [
    { wallId: 'wall', rooms: ['r'], x1: 1, z1: 0, x2: 2, z2: 0 },
  ] }];
  const withoutFront = buildBaySillGeometry(straight, rooms, 0.4);
  assert.notDeepEqual(withoutFront.frontPath, [{ x: 1, z: 0 }, { x: 2, z: 0 }], '未声明 front_path 时前缘必须发生径向偏移');
});

// 2026-12-03 主卧西墙补齐：西三段（lower/mid/upper）前缘必须连续、无断口。
test('master bedroom west bays form one continuous front edge across lower/mid/upper', () => {
  const MG: any = yaml.load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
  const layout = resolveLayout(MG);
  const merged = mergeSceneElements(layout.walls as any, parseOverlayFiles()) as any[];
  const ids = ['master_bedroom_west_lower_bay', 'master_bedroom_west_mid_bay', 'master_bedroom_west_bay'];
  let previousEnd: { x: number; z: number } | undefined;
  for (const id of ids) {
    const element = merged.find((e) => e.type === 'bay_sill' && e.id === id);
    assert.ok(element, `${id} 必须存在`);
    const geometry = buildBaySillGeometry(element.wallRefs, layout.rooms, element.depth, element.front_path, element.along);
    if (previousEnd) {
      const gap = Math.hypot(geometry.frontPath[0].x - previousEnd.x, geometry.frontPath[0].z - previousEnd.z);
      assert.ok(gap < 1e-6, `${id} 前缘起点必须接上上一段终点，实际差 ${gap}`);
    }
    previousEnd = geometry.frontPath.at(-1);
  }
  assert.ok(Math.abs(previousEnd!.x - 1.060) < 1e-6 && Math.abs(previousEnd!.z - 8.320) < 1e-6, '最南端收在 SW 直角交点 (1.060,8.320)（2026-12-19 A1 对齐 DXF 前缘，旧 (1.1404,8.43) 作废）');
});
