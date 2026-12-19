import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildDiningTableRoundParam,
  buildFixture,
  buildFurnishingModel,
  buildYuanshiChest,
  buildYuanshiFootstool,
  buildYuanshiSideboard,
  buildYuanshiSofa,
} from './FixtureFactory.js';

function sizeOf(root: THREE.Object3D): THREE.Vector3 {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
}

function partNames(root: THREE.Object3D): string[] {
  return root.children.map((child) => String(child.userData.part ?? ''));
}

describe('yuanshi living/dining parametric recipes', () => {
  it('sofa envelope follows declared width/depth/back height, cushions parameterised', () => {
    const sofa = buildYuanshiSofa({ width: 2.65, depth: 0.95, cabinetHeight: 0.75 });
    const size = sizeOf(sofa);
    expect(size.x).toBeCloseTo(2.65, 2);
    expect(size.z).toBeCloseTo(0.95, 2);
    expect(size.y).toBeCloseTo(0.75, 2);
    expect(partNames(sofa).filter((name) => name.startsWith('seat-cushion-'))).toHaveLength(3);

    const walnutArm = buildYuanshiSofa({
      width: 2.4, depth: 0.9, cabinetHeight: 0.72, seatHeight: 0.42, cushionCount: 2, armStyle: 'walnut',
    });
    expect(sizeOf(walnutArm).x).toBeCloseTo(2.4, 2);
    expect(partNames(walnutArm)).toContain('arm-left-walnut-panel');
    expect(partNames(walnutArm).filter((name) => name.startsWith('back-cushion-'))).toHaveLength(2);
  });

  it('footstool envelope matches declared dims', () => {
    const stool = buildYuanshiFootstool({ width: 0.6, depth: 0.45, cabinetHeight: 0.42 });
    const size = sizeOf(stool);
    expect(size.x).toBeCloseTo(0.6, 3);
    expect(size.z).toBeCloseTo(0.45, 3);
    expect(size.y).toBeCloseTo(0.42, 3);
  });

  it('round dining table: diameter/height/leg style parameterised, default recipe untouched', () => {
    for (const legStyle of ['pedestal', 'four_leg', 'trestle'] as const) {
      const table = buildDiningTableRoundParam({ diameter: 1.35, height: 0.75, legStyle });
      const size = sizeOf(table);
      expect(size.x).toBeCloseTo(1.35, 2);
      expect(size.z).toBeCloseTo(1.35, 2);
      expect(size.y).toBeCloseTo(0.75, 3);
    }
    // 未声明 yuanshi_spec 的现役条目仍走静态配方 + 行内缩放，包络 Ø1.35 不漂移。
    const placed = buildFurnishingModel({
      type: 'dining_table_round', width: 1.35, depth: 1.35, support: { kind: 'floor' },
    });
    expect(placed).not.toBeNull();
    expect(sizeOf(placed!).x).toBeCloseTo(1.35, 2);
    // 声明 yuanshi_spec 后走参数化配方（四腿）。
    const param = buildFurnishingModel({
      type: 'dining_table_round', width: 1.4, depth: 1.4, cabinetHeight: 0.74,
      support: { kind: 'floor' }, yuanshi_spec: { table_leg_style: 'four_leg' },
    });
    expect(partNames(param!)).toContain('leg-left-front');
    expect(sizeOf(param!).y).toBeCloseTo(0.74, 3);
  });

  it('sideboard: drawer/door grid, countertop styles and cable holes', () => {
    const sideboard = buildYuanshiSideboard({ width: 1.5, depth: 0.45, cabinetHeight: 0.85 });
    const size = sizeOf(sideboard);
    expect(size.x).toBeCloseTo(1.51, 2);
    expect(size.y).toBeCloseTo(0.85, 3);
    const names = partNames(sideboard);
    expect(names.filter((name) => name.startsWith('door-front-'))).toHaveLength(3);
    expect(names.filter((name) => name.startsWith('cable-hole-'))).toHaveLength(2);

    const walnutTop = buildYuanshiSideboard({
      width: 1.56, depth: 0.42, cabinetHeight: 0.85, drawerRows: 2, doorColumns: 2,
      countertopStyle: 'walnut', legStyle: 'plinth', cableHole: false,
    });
    const walnutNames = partNames(walnutTop);
    expect(walnutNames).toContain('plinth');
    expect(walnutNames.filter((name) => name.startsWith('drawer-front-'))).toHaveLength(4);
    expect(walnutNames.filter((name) => name.startsWith('cable-hole-'))).toHaveLength(0);
  });

  it('chest: drawer grid covers west chest / three-drawer / stacked east module', () => {
    const west = buildYuanshiChest({ width: 1.6, depth: 0.4, cabinetHeight: 0.755, drawerRows: 3, drawerColumns: 3 });
    expect(partNames(west).filter((name) => name.startsWith('drawer-front-'))).toHaveLength(9);
    expect(sizeOf(west).y).toBeCloseTo(0.755, 3);

    const threeDrawer = buildYuanshiChest({ width: 0.6, depth: 0.4, cabinetHeight: 0.5, drawerRows: 3, drawerColumns: 1 });
    expect(partNames(threeDrawer).filter((name) => name.startsWith('drawer-front-'))).toHaveLength(3);

    const stacked = buildYuanshiChest({
      width: 0.58, depth: 0.38, cabinetHeight: 1.0, drawerRows: 2, drawerColumns: 1, stackLevels: 2,
    });
    const names = partNames(stacked);
    expect(names).toContain('stack-seam-1');
    expect(names.filter((name) => name.startsWith('anti-tip-strap-'))).toHaveLength(2);
    expect(sizeOf(stacked).y).toBeCloseTo(1.0, 3);
  });

  it('placed yuanshi items fail closed without declared outer dims', () => {
    for (const type of ['yuanshi_sofa', 'yuanshi_footstool', 'yuanshi_sideboard', 'yuanshi_chest']) {
      expect(() => buildFurnishingModel({ type, support: { kind: 'floor' } })).toThrow(/width\/depth\/cabinetHeight/);
      expect(buildFixture(type)).not.toBeNull();
    }
    expect(() => buildYuanshiChest({ width: 0.58, depth: 0.38, cabinetHeight: 1.0, stackLevels: 0 })).toThrow(RangeError);
    expect(() => buildYuanshiSofa({ width: 2.65, depth: 0.95, cabinetHeight: 0.75, seatHeight: 0.8 })).toThrow(RangeError);
  });
});
