// hidden_faces 门禁测试（2026-12-27 假墙接缝细线修复）：盒式家具「不画哪些面」的声明
// 在摆位解算入口（shared/furniture-placement.ts resolveItem → validateHiddenFaces）
// fail-closed——非法面名/非数组声明一律诊断失败，不许静默穿到渲染层（渲染层
// fixture-geometry 还有第二道 RangeError，见 app/src/render/fixture-geometry.test.ts）。
// 合法面名 = shared/types.ts BOX_FACES 六面（局部坐标，rotation 前方向）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFurniturePlacement, type PlacementItem } from '../../shared/furniture-placement.js';

// 绝对摆位条目夹具：entry_furring_wall 形态（行内尺寸 + floor 支撑），不依赖墙段/锚点。
function furringItem(hiddenFaces?: unknown): PlacementItem {
  return {
    type: 'entry_furring_wall',
    id: 'ld.test_furring',
    x: 11.0,
    z: 2.5,
    rotation: 0,
    width: 0.24,
    depth: 0.17,
    cabinetHeight: 2.78,
    support: { kind: 'floor' },
    ...(hiddenFaces !== undefined ? { hidden_faces: hiddenFaces as never } : {}),
  };
}

describe('furniture hidden_faces 门禁（2026-12-27 假墙接缝）', () => {
  it('合法面名照常解出摆位（声明只影响渲染几何，不影响定位）', () => {
    for (const hiddenFaces of [['east'], ['west'], ['east', 'west'], []] as const) {
      const resolution = resolveFurniturePlacement(furringItem(hiddenFaces), new Map());
      assert.equal(resolution.diagnostic, undefined, `面名 ${JSON.stringify(hiddenFaces)} 必须可解，实得诊断：${resolution.diagnostic ?? ''}`);
      assert.ok(resolution.placement);
      assert.ok(Math.abs(resolution.placement.x - 11.0) < 1e-9);
      assert.ok(Math.abs(resolution.placement.z - 2.5) < 1e-9);
    }
  });

  it('非法面名（拼写错误/越界方向）诊断失败，placement 为 null', () => {
    for (const bad of [['souht'], ['outside'], ['东'], [null], [42]] as const) {
      const resolution = resolveFurniturePlacement(furringItem(bad), new Map());
      assert.equal(resolution.placement, null, `面名 ${JSON.stringify(bad)} 不得解出摆位`);
      assert.match(resolution.diagnostic ?? '', /hidden_faces 非法面名/, `诊断必须点名非法面名，实得：${resolution.diagnostic ?? '(无)'}`);
    }
  });

  it('非数组声明（字符串/标量/null）同样诊断失败', () => {
    for (const bad of ['east', 3, true, null] as const) {
      const resolution = resolveFurniturePlacement(furringItem(bad), new Map());
      assert.equal(resolution.placement, null, `非数组声明 ${JSON.stringify(bad)} 不得解出摆位`);
      assert.match(resolution.diagnostic ?? '', /hidden_faces 须为面名数组/);
    }
  });

  it('未声明 hidden_faces 行为不变（缺省全画）', () => {
    const resolution = resolveFurniturePlacement(furringItem(), new Map());
    assert.equal(resolution.diagnostic, undefined);
    assert.ok(resolution.placement);
  });
});
