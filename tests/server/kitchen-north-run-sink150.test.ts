import assert from 'node:assert/strict';
import test from 'node:test';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';

// 2026-12-19 业主裁定：厨房水槽西侧留白 150mm 定版。
// 规则断言（不钉死计数）：北墙柜排按两侧完成面起排，分段和 = 净宽，
// 水槽开孔西沿距西墙完成面 150，机器人开口与水槽间隔 45，隔板在机器人开口西沿。
const catalog = ProjectCatalog.load('.');
const items = Object.values(catalog.getFurnishings()).flat();
const rooms = new Map(catalog.getRooms().map((room) => [room.id, room]));
const { placements, diagnostics } = resolveFurniturePlacements(
  items,
  wallSegmentsFromElements(catalog.getWalls()),
  { rooms },
);

const WEST_FACE = 7.5005; // 西墙 w_kit_west 东完成面（中线 7.4005 + 厚 0.20/2）
const EAST_FACE = 10.8655; // 东墙 w_ent_west 西完成面（中线 10.9855 − 厚 0.24/2）
const EPS = 1e-6;

function box(id: string) {
  const p = placements.get(id);
  assert.ok(p, `${id} must resolve`);
  const width = p.width ?? 0;
  return { west: p.x - width / 2, east: p.x + width / 2, center: p.x, width };
}

test('北墙柜排四段按完成面起排：西端贴西墙完成面、东端贴东墙完成面、分段和=净宽', () => {
  const segments = [
    'kitchen.cabinet_run_north_west',
    'kitchen.countertop_bridge',
    'kitchen.cabinet_run_north_oven',
    'kitchen.cabinet_run_north_east',
  ].map(box);
  assert.ok(Math.abs(segments[0].west - WEST_FACE) < EPS, '柜排西端不压西墙不留缝');
  assert.ok(Math.abs(segments[3].east - EAST_FACE) < EPS, '柜排东端不压东墙不留缝');
  for (let i = 1; i < segments.length; i += 1) {
    assert.ok(Math.abs(segments[i].west - segments[i - 1].east) < EPS, `段${i}与前段相接无缝无叠`);
  }
  const total = segments.reduce((sum, s) => sum + s.width, 0);
  assert.ok(Math.abs(total - (EAST_FACE - WEST_FACE)) < EPS, '分段和 = 北墙净宽');
  assert.deepEqual(
    diagnostics.filter((d) => JSON.stringify(d).includes('cabinet_run_north')),
    [],
  );
});

test('水槽西侧留白150：开孔700×400西沿距西墙完成面150，与机器人开口间隔45', () => {
  const west = items.find((item) => item.id === 'kitchen.cabinet_run_north_west');
  assert.ok(west?.cutouts);
  const sink = west.cutouts.find((c) => c.kind === 'sink');
  const robot = west.cutouts.find((c) => c.kind === 'robot_dock');
  assert.ok(sink && robot);
  const cabinet = box('kitchen.cabinet_run_north_west');
  const sinkWest = cabinet.center + (sink.offset?.[0] ?? 0) - sink.size[0] / 2;
  const sinkEast = cabinet.center + (sink.offset?.[0] ?? 0) + sink.size[0] / 2;
  const robotWest = cabinet.center + (robot.offset?.[0] ?? 0) - robot.size[0] / 2;
  const robotEast = cabinet.center + (robot.offset?.[0] ?? 0) + robot.size[0] / 2;
  assert.ok(Math.abs(sinkWest - WEST_FACE - 0.15) < EPS, '水槽西沿留白 150mm');
  assert.deepEqual(sink.size, [0.7, 0.4], '水槽开孔登记 700×400（柜商深化按厂家模板切）');
  assert.ok(Math.abs(robotWest - sinkEast - 0.045) < EPS, '水槽与机器人开口间隔 45mm（隔板在机器人开口西沿）');
  assert.ok(Math.abs(cabinet.east - robotEast - 0.026) < EPS, '机器人开口480东边距 26mm（含侧板18）');
  assert.equal(robot.size[0], 0.48, '机器人开口宽 480mm（2026-12-19 定版放宽）');
  // 水槽/机器人/RO 锚点随宿主：中心与开孔中心对齐
  assert.ok(Math.abs(box('kitchen.sink').center - (sinkWest + sinkEast) / 2) < EPS);
  assert.ok(Math.abs(box('gbath.robot_dock').center - (robotWest + robotEast) / 2) < EPS);
});
