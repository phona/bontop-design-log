import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFixture, buildFurnishingModel, buildYuanshiRoomFurniture } from './FixtureFactory.js';
import type { FurnishingItem } from '@shared/types';

// 源氏成品试摆卧室/书房配方（2026-12-19 并行预备）：只验规则不钉摆位——
// 包络等于声明尺寸、门型/抽屉/镜形/坐面开关真实改变零件、非法参数 fail-closed。
// 集成线填选型尺寸后，本文件不用改。

function bounds(object: THREE.Object3D | null): THREE.Box3 {
  expect(object).not.toBeNull();
  object!.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(object!);
}

function expectEnvelope(object: THREE.Object3D | null, width: number, depth: number, height: number): void {
  const box = bounds(object);
  expect(box.max.x - box.min.x).toBeCloseTo(width, 6);
  expect(box.max.z - box.min.z).toBeCloseTo(depth, 6);
  expect(box.max.y - box.min.y).toBeCloseTo(height, 6);
  expect(box.min.y).toBeCloseTo(0, 6);
}

function partNames(object: THREE.Object3D | null): string[] {
  const names: string[] = [];
  object?.traverse((child) => {
    if (typeof child.userData.part === 'string') names.push(child.userData.part);
  });
  return names;
}

function item(partial: Partial<FurnishingItem> & { type: string }): FurnishingItem {
  return { support: { kind: 'floor' }, ...partial } as FurnishingItem;
}

describe('yuanshi room furniture recipes', () => {
  it('builds swing wardrobes at the three room widths with derived door counts and no top filler', () => {
    // 主卧 1.449 / 儿童房 1.5 / 客房平开备选 1.8；成品高按 2.1 试摆（顶空如实呈现）
    for (const [width, doors] of [[1.449, 3], [1.5, 3], [1.8, 4]] as const) {
      const model = buildFurnishingModel(item({
        type: 'yuanshi_wardrobe_swing', width, depth: 0.6, cabinetHeight: 2.1,
      }));
      expectEnvelope(model, width, 0.6, 2.1);
      const parts = partNames(model);
      expect(parts.filter((name) => name.startsWith('door-panel-'))).toHaveLength(doors);
      // 成品替代定制的代价显形：绝不生成顶封板
      expect(parts).not.toContain('top-filler');
    }
  });

  it('builds the sliding wardrobe with two offset panels and tracks inside the envelope', () => {
    const model = buildFurnishingModel(item({
      type: 'yuanshi_wardrobe_sliding', width: 1.8, depth: 0.6, cabinetHeight: 2.1,
    }));
    expectEnvelope(model, 1.8, 0.6, 2.1);
    const parts = partNames(model);
    expect(parts).toContain('sliding-panel-front');
    expect(parts).toContain('sliding-panel-back');
    expect(parts).toContain('sliding-track-top');
    expect(parts).not.toContain('top-filler');
  });

  it('desk drawer_rows switches between four-leg and drawer-pedestal builds', () => {
    const plain = buildFurnishingModel(item({ type: 'yuanshi_desk', width: 1.2, depth: 0.6, cabinetHeight: 0.75 }));
    expectEnvelope(plain, 1.2, 0.6, 0.75);
    expect(partNames(plain)).not.toContain('drawer-pedestal');
    expect(partNames(plain)).toContain('leg-front-right');

    const withDrawers = buildFurnishingModel(item({
      type: 'yuanshi_desk', width: 1.4, depth: 0.7, cabinetHeight: 0.75, drawer_rows: 3,
    }));
    expectEnvelope(withDrawers, 1.4, 0.7, 0.75);
    expect(partNames(withDrawers).filter((name) => name.startsWith('drawer-front-'))).toHaveLength(3);
  });

  it('lift desk keeps the envelope at sitting and standing heights', () => {
    for (const height of [0.72, 1.1]) {
      const model = buildFurnishingModel(item({
        type: 'yuanshi_desk_lift', width: 1.4, depth: 0.7, cabinetHeight: height,
      }));
      expectEnvelope(model, 1.4, 0.7, height);
      expect(partNames(model)).toContain('lift-column-upper-left');
      expect(partNames(model)).toContain('control-box');
    }
  });

  it('dressing set fits the 1.25m group width and switches mirror shape', () => {
    const round = buildFurnishingModel(item({
      type: 'yuanshi_dressing_set', width: 1.2, depth: 0.45, cabinetHeight: 0.75,
    }));
    const roundBox = bounds(round);
    expect(roundBox.max.x - roundBox.min.x).toBeCloseTo(1.2, 6);
    expect(roundBox.max.z - roundBox.min.z).toBeCloseTo(0.45, 6);
    // 镜顶 = 台面 + 0.60（圆镜 Ø0.54、圆心台面+0.33）
    expect(roundBox.max.y).toBeCloseTo(1.35, 6);
    expect(partNames(round)).toContain('mirror-round');
    expect(partNames(round)).toContain('stool-seat');

    const rect = buildFurnishingModel(item({
      type: 'yuanshi_dressing_set', width: 1.25, depth: 0.45, cabinetHeight: 0.75, mirror_shape: 'rect',
    }));
    expect(partNames(rect)).toContain('mirror-rect');
    expect(partNames(rect)).not.toContain('mirror-round');
  });

  it('chair seat_style switches seat material role without changing the envelope', () => {
    const walnut = buildFurnishingModel(item({ type: 'yuanshi_chair_generic' }));
    expectEnvelope(walnut, 0.45, 0.48, 0.82);
    const light = buildFurnishingModel(item({ type: 'yuanshi_chair_generic', seat_style: 'light' }));
    expectEnvelope(light, 0.45, 0.48, 0.82);
    const seatRole = (model: THREE.Object3D | null) => {
      let role: unknown;
      model?.traverse((child) => {
        if (child.userData.part === 'seat') role = child.userData.materialRole;
      });
      return role;
    };
    expect(seatRole(walnut)).toBe('countertop');
    expect(seatRole(light)).toBe('upholstery');
  });

  it('buildFixture returns catalog-default models for every new type', () => {
    for (const type of [
      'yuanshi_wardrobe_swing', 'yuanshi_wardrobe_sliding', 'yuanshi_desk',
      'yuanshi_desk_lift', 'yuanshi_dressing_set', 'yuanshi_chair_generic',
    ]) {
      expect(buildFixture(type), type).not.toBeNull();
    }
    expect(buildYuanshiRoomFurniture('not_a_yuanshi_type')).toBeNull();
  });

  it('rejects invalid parameters fail-closed instead of clamping', () => {
    expect(() => buildYuanshiRoomFurniture('yuanshi_wardrobe_swing', { width: 0.5 })).toThrow(RangeError);
    expect(() => buildYuanshiRoomFurniture('yuanshi_desk', { width: 0.9, drawer_rows: 2 })).toThrow(RangeError);
    expect(() => buildYuanshiRoomFurniture('yuanshi_desk', { drawer_rows: 9 })).toThrow(RangeError);
    expect(() => buildYuanshiRoomFurniture('yuanshi_desk_lift', { cabinetHeight: 1.5 })).toThrow(RangeError);
    expect(() => buildYuanshiRoomFurniture('yuanshi_dressing_set', { mirror_shape: 'oval' as never })).toThrow(RangeError);
    expect(() => buildYuanshiRoomFurniture('yuanshi_chair_generic', { seat_style: 'leather' as never })).toThrow(RangeError);
  });
});
