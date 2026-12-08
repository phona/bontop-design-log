import assert from 'node:assert/strict';
import test from 'node:test';

import type { SceneElement } from '../../shared/types.js';
import { computeLayoutBounds } from '../../shared/render/layout-bounds.js';
import {
  multiPanelSlidingDoorCollisionSegments,
  multiPanelSlidingDoorGeometry,
  type MultiPanelSlidingDoorElement,
  type MultiPanelSlidingDoorWall,
} from '../../shared/render/MultiPanelSlidingDoorGeometry.js';

const walls: MultiPanelSlidingDoorWall[] = [
  { id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, thickness: 0.12, line_datum: 'centerline' },
  { id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' },
];

const door = (overrides: Partial<MultiPanelSlidingDoorElement> = {}): MultiPanelSlidingDoorElement => ({
  id: 'multi_panel_sliding_door_gbath',
  type: 'multi_panel_sliding_door_run',
  room: 'guest_bath',
  line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
  start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
  end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
  panels: 3,
  height: 2.10,
  leaf_bottom_gap: 0.005,
  open: true,
  stack_side: 'east',
  frame_side: 'south',
  frame_depth: 0.08,
  leaf_thickness: 0.008,
  ...overrides,
});

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('多联动门由两面平行墙脸派生：x=5.8154→7.2930、z=2.35，净宽 1.4776', () => {
  const geometry = multiPanelSlidingDoorGeometry(door(), walls);
  close(geometry.start.x, 5.8154);
  close(geometry.end.x, 7.2930);
  close(geometry.start.z, 2.35);
  close(geometry.end.z, 2.35);
  close(geometry.length, 1.4776);
  close(geometry.panelWidth, 1.4776 / 3);
  close(geometry.frameBand.aabb.minZ, 2.35);
  close(geometry.frameBand.aabb.maxZ, 2.43);
  close(geometry.track.center.z, 2.39);
});

test('闭态三扇铺满门线，开态三扇同沿位东叠且栈体落在 0.08 框带内', () => {
  const closed = multiPanelSlidingDoorGeometry(door({ open: false }), walls);
  assert.deepEqual(closed.panels.map((panel) => [panel.from, panel.to]), [
    [0, closed.panelWidth],
    [closed.panelWidth, closed.panelWidth * 2],
    [closed.panelWidth * 2, closed.panelWidth * 3],
  ]);
  assert.ok(closed.panels.every((panel) => panel.normalOffset === 0));

  const open = multiPanelSlidingDoorGeometry(door(), walls);
  for (const panel of open.panels) {
    close(panel.from, open.length - open.panelWidth);
    close(panel.to, open.length);
  }
  assert.deepEqual(open.panels.map((panel) => Number(panel.normalOffset.toFixed(3))), [0.004, 0.014, 0.024]);
  close(open.stack.minX, 6.800466666666667);
  close(open.stack.maxX, 7.2930);
  close(open.stack.minZ, 2.35);
  close(open.stack.maxZ, 2.378);
  assert.ok(open.stack.maxZ <= open.frameBand.aabb.maxZ + 1e-9);
});

test('碰撞：闭态整线屏障；开态仅东叠栈体与东端立柱，不封主通道', () => {
  const geometry = multiPanelSlidingDoorGeometry(door(), walls);
  const closed = multiPanelSlidingDoorCollisionSegments(geometry, false, 0.008);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].role, 'closed_barrier');
  close(closed[0].x1, 5.8154);
  close(closed[0].x2, 7.2930);

  const open = multiPanelSlidingDoorCollisionSegments(geometry, true, 0.008);
  assert.deepEqual(open.map((segment) => segment.role), ['stack', 'stack_post']);
  assert.ok(open.every((segment) => Math.min(segment.x1, segment.x2) >= geometry.stack.minX - 1e-9));
  close(Math.min(open[0].x1, open[0].x2), 6.800466666666667);
  close(open[1].x1, 7.2930);
  close(open[1].z1, 2.35);
  close(open[1].z2, 2.43);
});

test('坏锚点、坏框带与坏叠收方向全部 fail-closed', () => {
  assert.throws(() => multiPanelSlidingDoorGeometry(door({ line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 99 } }), walls), /越出墙段/);
  assert.throws(() => multiPanelSlidingDoorGeometry(door({ frame_depth: 0.02 }), walls), /框带过窄/);
  assert.throws(() => multiPanelSlidingDoorGeometry(door({ stack_side: 'north' }), walls), /stack_side/);
  assert.throws(() => multiPanelSlidingDoorGeometry(door({ end_wall: { wall: 'missing', wall_side: 'west' } }), walls), /不存在/);
});

test('边界盒展开门框带与开态栈体，不只包含门线两端', () => {
  const shortWalls: SceneElement[] = [
    { type: 'wall', id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 1.4575, thickness: 0.001, line_datum: 'centerline' },
    { type: 'wall', id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 1.4575, thickness: 0.001, line_datum: 'centerline' },
  ];
  const bounds = computeLayoutBounds({
    rooms: [],
    elements: [...shortWalls, door({ line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0 }, frame_side: 'north' })],
  });
  close(bounds.minZ, 1.2775);
  close(bounds.maxX, 7.401);
});

test('清玻璃与轨道上结构板/梁是类型语义，不依赖 glass/track_mount 字段', () => {
  const element = door() as SceneElement & Record<string, unknown>;
  assert.equal('glass' in element, false);
  assert.equal('track_mount' in element, false);
  assert.equal(element.type, 'multi_panel_sliding_door_run');
});
