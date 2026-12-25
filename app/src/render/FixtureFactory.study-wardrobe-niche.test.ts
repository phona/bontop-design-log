import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFixture, buildFurnishingModel } from './FixtureFactory.js';
import type { FurnishingItem } from '@shared/types';

type Bounds = { min: number[]; max: number[]; size: number[] } | null;
const goldenUrl = new URL('../../../shared/render/fixture-geometry-golden.json', import.meta.url.replace(/^\/@fs/, ''));
const golden = JSON.parse(readFileSync(goldenUrl, 'utf8')) as { recipes: Record<string, Bounds> };

function boundsOf(object: THREE.Object3D): THREE.Box3 {
  object.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(object);
}

const baseItem: FurnishingItem = {
  type: 'study_seasonal_wardrobe_wall',
  id: 'study.seasonal_wardrobe_wall',
  support: { kind: 'floor' },
  wall: 'w_st_north',
  wall_side: 'south',
  rotation: 0,
  along: 0.9,
  wall_clearance: -0.06,
  width: 1.8,
  depth: 0.55,
};

describe('study_seasonal_wardrobe_wall end niche', () => {
  it('keeps the default recipe output identical to golden bounds', () => {
    const recipe = buildFixture('study_seasonal_wardrobe_wall')!;
    const box = boundsOf(recipe);
    const expected = golden.recipes.study_seasonal_wardrobe_wall!;
    expect(expected).not.toBeNull();
    expect(box.min.x).toBeCloseTo(expected.min[0], 6);
    expect(box.min.y).toBeCloseTo(expected.min[1], 6);
    expect(box.min.z).toBeCloseTo(expected.min[2], 6);
    expect(box.max.x).toBeCloseTo(expected.max[0], 6);
    expect(box.max.y).toBeCloseTo(expected.max[1], 6);
    expect(box.max.z).toBeCloseTo(expected.max[2], 6);
  });

  it('treats omitted and 0 end_niche_width as the legacy model (same AABB and part count)', () => {
    const omitted = buildFurnishingModel(baseItem);
    const zero = buildFurnishingModel({ ...baseItem, end_niche_width: 0 });
    expect(omitted).not.toBeNull();
    expect(zero).not.toBeNull();
    const omittedBox = boundsOf(omitted!);
    const zeroBox = boundsOf(zero!);
    expect(zero!.children.length).toBe(omitted!.children.length);
    expect(zeroBox.min.x).toBeCloseTo(omittedBox.min.x, 6);
    expect(zeroBox.min.y).toBeCloseTo(omittedBox.min.y, 6);
    expect(zeroBox.min.z).toBeCloseTo(omittedBox.min.z, 6);
    expect(zeroBox.max.x).toBeCloseTo(omittedBox.max.x, 6);
    expect(zeroBox.max.y).toBeCloseTo(omittedBox.max.y, 6);
    expect(zeroBox.max.z).toBeCloseTo(omittedBox.max.z, 6);
  });

  it('opens the east-end niche with lower drawer cabinet, open upper column and shelves at 1.70/2.05', () => {
    const legacy = buildFurnishingModel(baseItem)!;
    const model = buildFurnishingModel({ ...baseItem, end_niche_width: 0.30 })!;
    const legacyBox = boundsOf(legacy);
    const box = boundsOf(model);
    // 整柜 AABB 不变：x 1.8m（西 -0.90 / 东 +0.90）、y 原高 2.40、z 与现行同（门面/拉手余量不变）。
    expect(box.min.x).toBeCloseTo(-0.90, 6);
    expect(box.max.x).toBeCloseTo(0.90, 6);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.8, 6);
    expect(size.y).toBeCloseTo(2.4, 6);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.min.z).toBeCloseTo(legacyBox.min.z, 6);
    expect(box.max.z).toBeCloseTo(legacyBox.max.z, 6);

    const nickParts = model.children.filter((child) => String(child.userData.part ?? '').startsWith('niche-'));
    expect(nickParts.length).toBeGreaterThan(0);
    expect(nickParts.every((child) => child.userData.materialRole)).toBe(true);
    expect(nickParts.some((child) => child.userData.materialRole === 'back_panel' || child.userData.materialRole === 'door_front')).toBe(false);

    const byPart = new Map(nickParts.map((child) => [String(child.userData.part), child]));
    const carcass = byPart.get('niche-drawer-cabinet-carcass')!;
    expect(carcass).toBeDefined();
    expect(boundsOf(carcass).max.y).toBeCloseTo(0.90, 6);
    expect(boundsOf(carcass).min.x).toBeCloseTo(0.60, 6);
    expect(boundsOf(carcass).max.x).toBeCloseTo(0.90, 6);
    expect(byPart.has('niche-drawer-lower')).toBe(true);
    expect(byPart.has('niche-drawer-upper')).toBe(true);
    expect(byPart.has('niche-drawer-handle-lower')).toBe(true);
    expect(byPart.has('niche-drawer-handle-upper')).toBe(true);

    for (const [part, top] of [['niche-shelf-low', 1.70], ['niche-shelf-high', 2.05]] as const) {
      const shelf = byPart.get(part)!;
      expect(shelf).toBeDefined();
      const shelfBox = boundsOf(shelf);
      expect(shelfBox.max.y).toBeCloseTo(top, 6);
      expect(shelfBox.max.y - shelfBox.min.y).toBeCloseTo(0.018, 6);
      expect(shelfBox.min.x).toBeGreaterThanOrEqual(0.60);
      expect(shelfBox.max.x).toBeLessThanOrEqual(0.90 + 1e-6);
    }
    // 2026-12-16 业主裁定：靠门（东）一侧不设立板，门口伸手可及格内墙面面板；顶板与层板伸到柜东缘 0.90。
    expect(byPart.has('niche-side-east')).toBe(false);
    const sideWest = byPart.get('niche-side-west')!;
    expect(sideWest).toBeDefined();
    expect(boundsOf(sideWest).max.x).toBeCloseTo(0.618, 6);
    expect(boundsOf(byPart.get('niche-top')!).max.x).toBeCloseTo(0.90, 6);
    expect(boundsOf(byPart.get('niche-shelf-low')!).max.x).toBeCloseTo(0.90, 6);
    // 开放段（0.90–柜顶）包围盒：东西立板 + 顶板 + 层板覆盖 x[0.60,0.90] × y[0.90,2.40]；
    // 无背板件、无门板/抽屉面伸入开放段。
    const openParts = nickParts.filter((child) => boundsOf(child).min.y >= 0.90 - 1e-6);
    const openBox = new THREE.Box3();
    for (const child of openParts) openBox.union(boundsOf(child));
    expect(openBox.min.x).toBeCloseTo(0.60, 6);
    expect(openBox.max.x).toBeCloseTo(0.90, 6);
    expect(openBox.min.y).toBeCloseTo(0.90, 6);
    expect(openBox.max.y).toBeCloseTo(2.40, 6);
    expect(openParts.some((child) => child.userData.materialRole === 'back_panel' || child.userData.materialRole === 'drawer_front')).toBe(false);

    // 西段三门区保持原配方形状（三门仍在），按剩余宽度 1.50m 等比缩放并西对齐。
    const doors = model.children[0].children.filter((child) => child.userData.materialRole === 'door_front');
    expect(doors).toHaveLength(3);
    const westBox = new THREE.Box3();
    for (const child of model.children[0].children) westBox.union(boundsOf(child));
    expect(westBox.min.x).toBeCloseTo(-0.90, 6);
    expect(westBox.max.x).toBeCloseTo(0.60, 6);
  });

  it('2026-12-26 通顶混合段：2.50 分缝、开关龛 0.90–1.90 镂空收浅 350、上段封闭', () => {
    const model = buildFurnishingModel({ ...baseItem, depth: 0.60, cabinetHeight: 2.909, end_niche_width: 0.30 })!;
    const box = boundsOf(model);
    expect(box.min.x).toBeCloseTo(-0.90, 6);
    expect(box.max.x).toBeCloseTo(0.90, 6);
    expect(box.max.y).toBeCloseTo(2.909, 6);
    const byPart = new Map(model.children.map((child) => [String(child.userData.part), child]));
    // 西段三扇下门 + 三扇上门，2.50 分缝两侧门边各退 30mm。
    for (let door = 0; door < 3; door++) {
      expect(boundsOf(byPart.get(`west-door-lower-${door}`)!).max.y).toBeCloseTo(2.47, 6);
      expect(boundsOf(byPart.get(`west-door-upper-${door}`)!).min.y).toBeCloseTo(2.53, 6);
    }
    expect(boundsOf(byPart.get('west-seam-250')!).min.y).toBeCloseTo(2.495, 6);
    // 开关龛：下抽屉顶 0.90 台面、上封闭柜底 1.90，龛内无层板/背板/门板挡开关。
    expect(boundsOf(byPart.get('niche-countertop')!).max.y).toBeCloseTo(0.90, 6);
    expect(boundsOf(byPart.get('niche-upper-carcass')!).min.y).toBeCloseTo(1.90, 6);
    expect(byPart.has('niche-shelf-low')).toBe(false);
    expect(byPart.has('niche-shelf-high')).toBe(false);
    expect(byPart.has('niche-side-east')).toBe(false);
    // 龛西立板只做 350 深：背墙 z=-0.30 起，龛口 z=+0.05，退闭柜前脸（z≈0.318）约 268mm。
    const sideWest = boundsOf(byPart.get('niche-side-west')!);
    expect(sideWest.min.z).toBeCloseTo(-0.30, 6);
    expect(sideWest.max.z).toBeCloseTo(0.05, 6);
    expect(sideWest.min.y).toBeCloseTo(0.90, 6);
    expect(sideWest.max.y).toBeCloseTo(1.90, 6);
    // 上段封闭门 2.50 分缝与西段同线。
    expect(boundsOf(byPart.get('niche-upper-door-lower')!).max.y).toBeCloseTo(2.47, 6);
    expect(boundsOf(byPart.get('niche-upper-door-upper')!).min.y).toBeCloseTo(2.53, 6);
    // 龛段 x[0.60,0.90]、y[0.90,1.90] 内除西立板外无实体挡开关面（z 前脸区为空）。
    const blockers = model.children.filter((child) => {
      if (child.userData.part === 'niche-side-west') return false;
      const b = boundsOf(child);
      return b.max.x > 0.62 && b.min.x < 0.90 && b.max.y > 0.92 && b.min.y < 1.88 && b.max.z > -0.28;
    });
    expect(blockers).toHaveLength(0);
  });

  it('fails closed for invalid end_niche_width instead of clamping', () => {
    // 包含过小正数（0.001/0.01/0.05 < 最小可行 0.056）：若放行会生成负宽抽屉面/立板重叠并撑破整体 AABB。
    for (const value of [-0.1, Number.NaN, 0.001, 0.01, 0.05, 1.2, 1.5]) {
      expect(() => buildFurnishingModel({ ...baseItem, end_niche_width: value })).toThrow(/end_niche_width/);
    }
  });

  it('accepts the minimum feasible niche width without overflowing the cabinet envelope', () => {
    const model = buildFurnishingModel({ ...baseItem, end_niche_width: 0.056 })!;
    const box = boundsOf(model);
    expect(box.min.x).toBeCloseTo(-0.90, 6);
    expect(box.max.x).toBeCloseTo(0.90, 6);
    for (const part of ['niche-drawer-lower', 'niche-drawer-upper']) {
      const drawer = model.children.find((child) => child.userData.part === part)!;
      expect(drawer).toBeDefined();
      const geometry = (drawer as THREE.Mesh).geometry as THREE.BoxGeometry;
      expect(geometry.parameters.width).toBeGreaterThan(0);
      const box = boundsOf(drawer);
      expect(box.min.x).toBeGreaterThanOrEqual(0.9 - 0.056 - 1e-6);
      expect(box.max.x).toBeLessThanOrEqual(0.9 + 1e-6);
    }
  });
});
