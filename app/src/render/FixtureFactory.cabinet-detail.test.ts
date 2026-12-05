import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildCabinetBase, buildKitchenCabinetRun } from './FixtureFactory.js';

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
});
