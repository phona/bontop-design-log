import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parseOverlay, parseOverlayFiles } from '../../server/overlay-merge.js';
import type { SceneElement } from '../../shared/types.js';

const MG: any = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8'));

test('wall_fill schema requires blocker for inferred status', () => {
  const base = {
    id: 'bad_fill',
    type: 'wall_fill',
    wall: 'w_st_east',
    room: 'living_dining',
    wall_side: 'east',
    along: [0, 1],
    bottom: 0,
    height: 2.9,
    thickness: 0.1,
    status: 'inferred',
  };
  assert.throws(() => parseOverlay(JSON.stringify({ version: 1, elements: [base] })), /blocker/);
});

test('2026-12-10 西墙不做回填：living_west_step_fill 已删，西墙保留 100mm 台阶', () => {
  // 业主 2026-12-10 21:53 定西墙不砌墙、不做回填，电视放移动架停西墙；找平层 blocker 的
  // reverses_if（业主决定保留台阶）已触发。结构墙（225/325mm）与房间边界不动：薄段墙脸
  // 仍为 x=7.3755，移动架后脚（x 7.425）离墙脸约 0.05m；若留找平层（面 7.4755）反而压住架脚。
  const overlay = parseOverlayFiles();
  const fill = overlay.elements.find((element): element is Extract<SceneElement, { type: 'wall_fill' }> => element.type === 'wall_fill' && element.id === 'living_west_step_fill');
  assert.equal(fill, undefined, 'living_west_step_fill 必须已删除，不许留找平层');
  assert.equal(overlay.elements.filter((element) => element.type === 'wall_fill').length, 0, '全仓不再有 wall_fill 实例；类型与 schema 保留供以后复用');

  const layout = resolveLayout(MG);
  const wall = layout.walls.find((candidate: any) => candidate.id === 'w_st_east');
  assert.ok(wall);
  assert.equal(wall.thickness, 0.225);
  assert.equal(wall.x1, 7.263);
  assert.equal(wall.x2, 7.263);
});
