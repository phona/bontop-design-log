import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  frameLabel,
  groupTerminalRows,
  projectPoint,
  type TerminalLike,
} from '../../scripts/render/shots/gen-lock.js';

// 客厅机位（views.json living）：投影口径与 2026-12-17 手写审计值对齐——
// 东边带筒灯 3 盏 NDC y +0.63..+0.78 入画、吸顶灯 y≈+1.30 画框外、
// 西边带筒灯画框外。生成器替代手写审计后，这组数是回归锚点。
const LIVING = { pos: [8.6, 1.5, 5.6] as [number, number, number], target: [12.2, 0.9, 8.6] as [number, number, number], tilt: 0.03 };

describe('gen-lock projectPoint', () => {
  it('客厅东边带筒灯 3 盏入画，落点与手写审计一致（宽19/32.5/43%、高13/16/19%）', () => {
    const expected: Array<[number, number, number]> = [
      [6.47, 19, 13],
      [7.47, 32.5, 16],
      [8.47, 43, 19],
    ];
    for (const [z, w, h] of expected) {
      const pr = projectPoint(LIVING, [13.1204, 2.5, z]);
      assert.equal(pr.inFrame, true, `z=${z} 应入画`);
      assert.ok(Math.abs(((pr.nx + 1) / 2) * 100 - w) <= 2, `z=${z} 宽落点 ${pr.nx}`);
      assert.ok(Math.abs(((1 - pr.ny) / 2) * 100 - h) <= 2, `z=${z} 高落点 ${pr.ny}`);
      assert.ok(pr.ny >= 0.6 && pr.ny <= 0.8, `z=${z} NDC y ${pr.ny}`);
    }
  });

  it('客厅吸顶灯画框上沿外（NDC y≈+1.30），西边带筒灯不入画', () => {
    const dome = projectPoint(LIVING, [10.4227, 2.82, 7.47]);
    assert.equal(dome.inFrame, false);
    assert.ok(Math.abs(dome.ny - 1.3) <= 0.05, `dome NDC y ${dome.ny}`);
    for (const z of [6.47, 7.47, 8.47]) {
      assert.equal(projectPoint(LIVING, [7.7254, 2.5, z]).inFrame, false, `西筒灯 z=${z}`);
    }
  });

  it('身后点 depth<=0 标机位身后', () => {
    const pr = projectPoint(LIVING, [9.25, 2.83, 3.65]);
    assert.ok(pr.depth <= 0);
    assert.match(frameLabel(pr), /身后/);
  });
});

describe('gen-lock groupTerminalRows', () => {
  const term = (id: string, face: string, x: number, z: number, length: number): TerminalLike => ({
    id, mount_face: face, length, finish: 'white_louver_black_slot', position: { x, y: 2.65, z },
  });

  it('功能段+装饰段相接合并为外观连续行（客厅南行 5.29m）', () => {
    const rows = groupTerminalRows([
      term('LD-deco-side-south', 'south', 8.27525, 5.52, 1.2495),
      term('supply_living', 'south', 10.1, 5.52, 2.4),
      term('LD-deco-side-south-east', 'south', 12.1202, 5.52, 1.6404),
      term('supply_dining', 'north', 9.7, 4.3, 1.8),
    ]);
    const south = rows.find((r) => r.mountFace === 'south');
    assert.ok(south);
    assert.equal(south.spans.length, 1);
    assert.ok(Math.abs(south.spans[0][0] - 7.6505) < 0.01);
    assert.ok(Math.abs(south.spans[0][1] - 12.9404) < 0.01);
    assert.equal(rows.length, 2);
  });

  it('底面两只回风同平面不同跨度不合并', () => {
    const rows = groupTerminalRows([
      term('return_dining', 'bottom', 8.6, 4.705, 1.0),
      term('return_living', 'bottom', 10.95, 4.705, 1.3),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].spans.length, 2);
  });

  it('无 mount_face/length 的端子跳过（冷凝排水等非风口）', () => {
    const rows = groupTerminalRows([
      { id: 'condensate_platform_discharge', position: { x: 6.95, y: 0.1, z: -1.05 } },
    ]);
    assert.equal(rows.length, 0);
  });
});
