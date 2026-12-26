import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertCabinetLouvreJunction, assertContourPlate, assertDoorCasingClosure, isLabelType,
} from '../../shared/render-infrastructure.js';

/** 基础设施规则守卫：只断言关系，逐项破坏验证 fail-closed，不钉数值。 */
const rect = [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 0, z: 1 }];

test('封板按轮廓：孔在轮廓内过，骑边/越界/退化拒绝', () => {
  assertContourPlate(rect, [{ x1: 0.5, z1: 0.2, x2: 1, z2: 0.5 }], 't');
  assert.throws(() => assertContourPlate(rect, [{ x1: 1.8, z1: 0.2, x2: 2.2, z2: 0.5 }], 't'), /超出轮廓/);
  assert.throws(() => assertContourPlate(rect.slice(0, 2), [], 't'), /不足 3/);
  assert.throws(() => assertContourPlate(rect, [{ x1: 0, z1: 0, x2: 2, z2: 1 }], 't'), /吞没/);
});

test('门套闭合：框厚完整过，任一侧被裁拒绝', () => {
  const base = { roughFrom: 0, roughTo: 1, roughTop: 2.2, bottom: 0, leafFrom: 0.05, leafTo: 0.9, leafTop: 2.1, frameThick: 0.05, label: 't' };
  assertDoorCasingClosure(base);
  assertDoorCasingClosure({ ...base, leafFrom: 0 }); // 合页贴边合法
  assert.throws(() => assertDoorCasingClosure({ ...base, leafFrom: -0.02 }), /合页侧/);
  assertDoorCasingClosure({ ...base, leafTo: 1 });
  assert.throws(() => assertDoorCasingClosure({ ...base, leafTo: 1.02 }), /锁侧/);
  assertDoorCasingClosure({ ...base, leafTop: 2.2 });
  assert.throws(() => assertDoorCasingClosure({ ...base, leafTop: 2.22 }), /门扇顶/);
});

test('柜顶风口交接：百叶在带内且柜顶齐平/声明缝过，错台拒绝', () => {
  const base = { bandBottom: 2.5, bandTop: 2.82, louvreBottom: 2.55, louvreTop: 2.7, cabinetTop: 2.5, label: 't' };
  assertCabinetLouvreJunction(base);
  assertCabinetLouvreJunction({ ...base, cabinetTop: 2.492, declaredShadowGap: 0.008 });
  assert.throws(() => assertCabinetLouvreJunction({ ...base, louvreBottom: 2.45 }), /低于/);
  assert.throws(() => assertCabinetLouvreJunction({ ...base, louvreTop: 2.9 }), /高于/);
  assert.throws(() => assertCabinetLouvreJunction({ ...base, cabinetTop: 2.45 }), /错台/);
});

test('标注默认隐藏：label 家族全覆盖，实物不误伤', () => {
  for (const t of ['annotation', 'label', 'room_label', 'dimension_label']) assert.equal(isLabelType(t), true);
  for (const t of ['furniture', 'ceiling_zone', undefined]) assert.equal(isLabelType(t), false);
});
