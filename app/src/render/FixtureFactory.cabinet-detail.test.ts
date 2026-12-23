import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildCabinetBase, buildKitchenCabinetRun, buildKitchenCountertopBridge } from './FixtureFactory.js';

function parts(root: THREE.Object3D, role: string): THREE.Mesh[] {
  return root.children.filter((child) => child.userData.materialRole === role) as THREE.Mesh[];
}

function expectInside(parent: THREE.Object3D, child: THREE.Object3D): void {
  parent.updateMatrixWorld(true);
  const outer = new THREE.Box3().setFromObject(parent);
  const inner = new THREE.Box3().setFromObject(child);
  expect(inner.min.x).toBeGreaterThanOrEqual(outer.min.x - 1e-6);
  expect(inner.min.y).toBeGreaterThanOrEqual(outer.min.y - 1e-6);
  expect(inner.min.z).toBeGreaterThanOrEqual(outer.min.z - 1e-6);
  expect(inner.max.x).toBeLessThanOrEqual(outer.max.x + 1e-6);
  expect(inner.max.y).toBeLessThanOrEqual(outer.max.y + 1e-6);
  expect(inner.max.z).toBeLessThanOrEqual(outer.max.z + 1e-6);
}

describe('cabinet front details', () => {
  it('adds handleless slots to fixed cabinet doors without changing the envelope', () => {
    const cabinet = buildCabinetBase({ width: 0.90, depth: 0.60, cabinetHeight: 0.86, front_style: 'fixed' });
    const slots = parts(cabinet, 'door_reveal');
    expect(slots).toHaveLength(2);
    expect(slots.map((mesh) => mesh.userData.part)).toEqual(['fixed-handleless-slot-1', 'fixed-handleless-slot-2']);
    for (const slot of slots) expectInside(cabinet, slot);
  });

  it('plain 装饰罩为整块无拉手平板：无踢脚、无门缝、无拉手槽', () => {
    const cover = buildCabinetBase({ width: 0.995, depth: 0.495, cabinetHeight: 0.212, front_style: 'plain' });
    expect(cover.children.map((child) => child.userData.part)).toEqual(['carcass', 'plain-cover-panel']);
  });

  it('adds dark shadow reveals between drawer rows and below the mixed drawer', () => {
    const drawers = buildCabinetBase({ width: 0.60, depth: 0.60, cabinetHeight: 0.86, front_style: 'drawers', drawer_rows: 3 });
    expect(parts(drawers, 'door_reveal').map((mesh) => mesh.userData.part)).toEqual([
      'drawer-shadow-reveal-1',
      'drawer-shadow-reveal-2',
    ]);
    const mixed = buildCabinetBase({ width: 0.40, depth: 0.665, cabinetHeight: 0.86 });
    expect(parts(mixed, 'door_reveal').map((mesh) => mesh.userData.part)).toEqual(['drawer-door-shadow-reveal']);
  });

  it('adds generic kitchen door slots and a drawer shadow line while retaining seams and hardware', () => {
    const kitchen = buildKitchenCabinetRun({ length: 3.6, depth: 0.6 });
    const reveals = parts(kitchen, 'door_reveal');
    expect(reveals).toHaveLength(7);
    expect(reveals.filter((mesh) => String(mesh.userData.part).startsWith('door-handleless-slot-'))).toHaveLength(6);
    expect(reveals.filter((mesh) => mesh.userData.part === 'drawer-door-shadow-reveal')).toHaveLength(1);
    expect(parts(kitchen, 'door_seam')).toHaveLength(5);
    expect(parts(kitchen, 'hardware')).toHaveLength(1);
    for (const reveal of reveals) expectInside(kitchen, reveal);

    const plinth = kitchen.children.find((child) => child.userData.part === 'plinth') as THREE.Mesh;
    const plinthBox = new THREE.Box3().setFromObject(plinth);
    expect(plinthBox.getSize(new THREE.Vector3()).x).toBeCloseTo(3.52, 6);
    expect(plinthBox.getSize(new THREE.Vector3()).z).toBeCloseTo(0.54, 6);
  });

  it('幕墙橱柜：后退空腔出台面后伸、前拆背板、明装防溅盒与后挡水条', () => {
    const run = buildKitchenCabinetRun({
      length: 1.08, depth: 0.6, cabinetHeight: 0.86, countertopThickness: 0.03,
      wallSide: 'south', rotation: 0, curtainCavityM: 0.06,
    });
    const byPart = (part: string) => run.children.find((c) => c.userData.part === part) as THREE.Mesh;
    for (const part of ['curtain-front-removable-back-panel', 'curtain-surface-splash-box',
      'curtain-rear-water-stop', 'curtain-kick-soft-seal']) {
      expect(byPart(part), part).toBeTruthy();
    }
    // 北墙 rotation 0 正面朝南：背板在柜背北侧（z < -0.3）、防溅盒离地 0.18
    expect(new THREE.Box3().setFromObject(byPart('curtain-front-removable-back-panel')).max.z)
      .toBeCloseTo(-0.3, 6);
    expect(byPart('curtain-surface-splash-box').position.y).toBeCloseTo(0.18, 6);
    // 防溅盒在柜内（|z| < 柜深半宽）、贴东侧固定立板，不进柜后空腔/活动背板
    const splashBox = new THREE.Box3().setFromObject(byPart('curtain-surface-splash-box'));
    expect(splashBox.min.z).toBeGreaterThan(-0.3);
    expect(splashBox.max.x).toBeCloseTo(0.54 - 0.012, 6);
    // 台面后沿：柜背 -0.3、空腔 0.06 → 墙面 -0.36，后沿距墙面约 4mm
    const top = byPart('countertop');
    expect(new THREE.Box3().setFromObject(top).min.z).toBeCloseTo(-0.356, 6);
    expect(new THREE.Box3().setFromObject(top).max.z).toBeCloseTo(0.32, 6);
    // 未声明空腔的普通柜不生成构造色块；非法空腔抛错不钳位
    const plain = buildKitchenCabinetRun({ length: 1.08, depth: 0.6, wallSide: 'south', rotation: 0 });
    expect(plain.children.some((c) => String(c.userData.part).startsWith('curtain-'))).toBe(false);
    expect(() => buildKitchenCabinetRun({ length: 1, depth: 0.6, curtainCavityM: 0.03 })).toThrow(RangeError);
    const bridge = buildKitchenCountertopBridge({ length: 0.6, depth: 0.6, countertopThickness: 0.03, curtainCavityM: 0.06 });
    const bridgeTop = bridge.children.find((c) => c.userData.part === 'countertop-bridge') as THREE.Mesh;
    expect(new THREE.Box3().setFromObject(bridgeTop).min.z).toBeCloseTo(-0.356, 6);
    expect(bridge.children.some((c) => c.userData.part === 'curtain-rear-water-stop')).toBe(true);
  });
});
