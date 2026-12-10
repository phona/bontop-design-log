import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import type { SceneElement } from '../../shared/types.js';

/**
 * 墙角补块（2026-12-04）：墙盒按中心线端点建，两墙在共享顶点成角时外象限缺
 * (t/2)×(t/2) 方块。这些测试钉「判定规则」（真角补、共线/同墙/自由端/demolish 不补），
 * 不钉具体块数快照。
 */

type Wall = Extract<SceneElement, { type: 'wall' }>;
type WallWithHeight = { wall: Wall; height: number };
function wall(id: string, x1: number, z1: number, x2: number, z2: number, extra: Partial<Wall> & { height?: number } = {}): WallWithHeight {
  const { height = 2.9, ...rest } = extra;
  return { wall: { type: 'wall', id, x1, z1, x2, z2, thickness: 0.12, line_datum: 'centerline', ...rest }, height };
}
function sceneWith(walls: WallWithHeight[]) {
  const result = buildScene({
    rooms: [],
    walls: walls.map(({ wall: w, height }) => ({ id: w.id, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, height, thickness: w.thickness, line_datum: w.line_datum })),
    elements: walls.map(({ wall: w }) => w),
    furnishings: {},
  } as any);
  const fills: THREE.Mesh[] = [];
  result.exportRoot.traverse((obj: any) => { if (obj.userData?.isCornerFill) fills.push(obj as THREE.Mesh); });
  return { result, fills };
}

test('两墙直角共享端点 → 补 1 块，严格落在两墙厚度包络内不外凸', () => {
  // A 东西向 (0,1)→(1,1)、B 南北向 (1,1)→(1,2)，t 均 0.12。
  // 缺口 = corner(1,1) + 各墙半厚方向：x[1.0,1.06] × z[0.94,1.0]，尺寸 0.06×0.06。
  const { result, fills } = sceneWith([
    wall('wA', 0, 1, 1, 1),
    wall('wB', 1, 1, 1, 2),
  ]);
  assert.equal(result.report.wallCornerFills, 1, '真墙角应补 1 块');
  assert.equal(fills.length, 1);
  const f = fills[0];
  const g = f.geometry as THREE.BoxGeometry;
  // 补块中心 (1.03, 0.97)：外角象限，但只偏半厚的一半，不沿 45° 外凸。
  assert.ok(Math.abs(f.position.x - 1.03) < 1e-6 && Math.abs(f.position.z - 0.97) < 1e-6,
    `补块中心应在 (1.03,0.97)，实际 (${f.position.x},${f.position.z})`);
  assert.ok(Math.abs(g.parameters.width - 0.06) < 1e-6 && Math.abs(g.parameters.depth - 0.06) < 1e-6,
    `补块尺寸应为半厚 0.06×0.06（不外凸），实际 ${g.parameters.width}×${g.parameters.depth}`);
  // 严格落在两墙厚度包络内：x∈[1,1.06]（A 墙在 z=1 处的 x 端）、z∈[0.94,1]（B 墙在 x=1 处的 z 端）
  assert.ok(f.position.x - g.parameters.width / 2 >= 1 - 1e-6 && f.position.x + g.parameters.width / 2 <= 1.06 + 1e-6);
  assert.ok(f.position.z - g.parameters.depth / 2 >= 0.94 - 1e-6 && f.position.z + g.parameters.depth / 2 <= 1 + 1e-6);
  assert.equal(f.userData.type, 'wall_corner_fill', '补块用独立 type，不进 wallMeshes/穿墙判定');
  assert.match(String(f.userData.objectId), /^corner:/);
});

test('同墙拆两段共端点 → 不补（弧墙折点同类）', () => {
  const { fills } = sceneWith([
    wall('wA', 0, 1, 1, 1),
    wall('wA', 1, 1, 2, 1), // 同 id 两段
  ]);
  assert.equal(fills.length, 0, '同墙折点不是墙角');
});

test('跨墙共线对接 → 不补', () => {
  const { fills } = sceneWith([
    wall('wA', 0, 1, 1, 1),
    wall('wB', 1, 1, 2, 1), // 不同墙但共线
  ]);
  assert.equal(fills.length, 0, '共线对接不产生外角缺口');
});

test('自由端（单点单墙）→ 不补', () => {
  const { fills } = sceneWith([
    wall('wA', 0, 1, 1, 1),
  ]);
  assert.equal(fills.length, 0);
});

test('demolish 墙不参与补角', () => {
  const { fills } = sceneWith([
    wall('wA', 0, 1, 1, 1),
    wall('wB', 1, 1, 1, 2, { demolish: true }),
  ]);
  assert.equal(fills.length, 0, '待拆墙不渲染，不计入角点');
});

test('补块尺寸 = 各墙半厚对应轴向、高度取较小墙高', () => {
  // wA 横向（厚在 z，t=0.2 → z 方向半厚 0.1）；wB 纵向（厚在 x，t=0.12 → x 半厚 0.06）。
  const { fills } = sceneWith([
    wall('wA', 0, 1, 1, 1, { thickness: 0.2, height: 3.0 }),
    wall('wB', 1, 1, 1, 2, { thickness: 0.12, height: 2.6 }),
  ]);
  assert.equal(fills.length, 1);
  const g = fills[0].geometry as THREE.BoxGeometry;
  assert.ok(Math.abs(g.parameters.width - 0.06) < 1e-6,
    `x 尺寸取纵向墙 wB 半厚 0.06，实际 ${g.parameters.width}`);
  assert.ok(Math.abs(g.parameters.depth - 0.10) < 1e-6,
    `z 尺寸取横向墙 wA 半厚 0.10，实际 ${g.parameters.depth}`);
  assert.ok(Math.abs(g.parameters.height - 2.6) < 1e-6, '高度取较小墙高 2.6');
});
