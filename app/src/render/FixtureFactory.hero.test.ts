import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFixture } from './FixtureFactory.js';

function part(root: THREE.Object3D, id: string): THREE.Mesh {
  const mesh = root.children.find((child) => child.userData.part === id);
  expect(mesh, id).toBeDefined();
  return mesh as THREE.Mesh;
}

function colors(root: THREE.Object3D): string[] {
  return root.children.map((child) => ((child as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString());
}

describe('hero furniture geometry', () => {
  it('turns dining chairs into upholstered seats and backs on tapered legs', () => {
    const chair = buildFixture('dining_chair')!;
    expect(chair.children).toHaveLength(6);
    expect(part(chair, 'seat').geometry.constructor.name).toBe('RoundedBoxGeometry');
    expect(part(chair, 'back').geometry.constructor.name).toBe('RoundedBoxGeometry');
    expect(part(chair, 'seat').geometry.userData.bevelRadius).toBeCloseTo(0.0336, 6);
    expect(part(chair, 'back').geometry.userData.bevelRadius).toBeCloseTo(0.025, 6);
    for (const id of ['leg-back-left', 'leg-back-right', 'leg-front-left', 'leg-front-right']) {
      expect(part(chair, id).geometry).toBeInstanceOf(THREE.CylinderGeometry);
      expect((part(chair, id).geometry as THREE.CylinderGeometry).parameters.radiusBottom).toBeLessThan(
        (part(chair, id).geometry as THREE.CylinderGeometry).parameters.radiusTop,
      );
    }
    expect(colors(chair)).toEqual(['d8cbb8', 'cbb99f', '444444', '444444', '444444', '444444']);
  });

  it('gives the round dining table a thin lathe top, transition edge, and tapered pedestal', () => {
    const table = buildFixture('dining_table_round')!;
    expect(table.children).toHaveLength(4);
    expect(part(table, 'tabletop').geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect(part(table, 'tabletop-transition').geometry).toBeInstanceOf(THREE.CylinderGeometry);
    expect(part(table, 'center-column').geometry).toBeInstanceOf(THREE.CylinderGeometry);
    expect((part(table, 'center-column').geometry as THREE.CylinderGeometry).parameters.radiusBottom).toBeGreaterThan(
      (part(table, 'center-column').geometry as THREE.CylinderGeometry).parameters.radiusTop,
    );
    expect(colors(table)).toEqual(['a0846b', 'a0846b', '444444', '444444']);
  });

  it('splits the sofa into three seats, three backs, rounded arms, framed legs, throw, and pillows', () => {
    const sofa = buildFixture('sofa_3seat')!;
    // 2026-12-11 roam3 评审软装：抱枕改扁方枕 45×45cm 各一 + 留一只圆柱枕，件数 16→17（原 13 为 2026-12-10 软装换款前的值，毯 + 抱枕加入后未同步，本轮一并订正）。
    expect(sofa.children).toHaveLength(17);
    expect(sofa.children.filter((child) => String(child.userData.part).startsWith('seat-cushion-'))).toHaveLength(3);
    expect(sofa.children.filter((child) => String(child.userData.part).startsWith('back-cushion-'))).toHaveLength(3);
    expect(sofa.children.filter((child) => child.userData.materialRole === 'hardware')).toHaveLength(4);
    expect(sofa.children.every((child) => Boolean((child as THREE.Mesh).geometry?.attributes?.position))).toBe(true);
    // 2026-12-10 半去客厅化：沙发改米白布面（原蓝灰 #6b8e9b/#5a7d8a 见 git 历史）；米白底 #ece1cd / 靠垫 #e2d7c4。
    expect(colors(sofa)).toContain('ece1cd');
    expect(colors(sofa)).toContain('e2d7c4');
    const frameBox = new THREE.Box3().setFromObject(part(sofa, 'base-frame'));
    expect(frameBox.min.y).toBeGreaterThan(0.09);
  });

  it('uses a lathe lampshade and thin tube stem on the floor lamp', () => {
    const lamp = buildFixture('floor_lamp')!;
    expect(lamp.children).toHaveLength(3);
    expect(part(lamp, 'shade').geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect(part(lamp, 'stem').geometry).toBeInstanceOf(THREE.TubeGeometry);
    expect((part(lamp, 'stem').geometry as THREE.TubeGeometry).parameters.radius).toBe(0.015);
    expect(colors(lamp)).toEqual(['4a382a', '5a4632', 'f5e6c8']); // 2026-12-12 东墙170cm布罩胡桃木色
  });

  it('rounds the coffee table edge and tapers its base', () => {
    const table = buildFixture('coffee_table')!;
    expect(part(table, 'tabletop').geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect((part(table, 'base').geometry as THREE.CylinderGeometry).parameters.radiusBottom).toBeLessThan(
      (part(table, 'base').geometry as THREE.CylinderGeometry).parameters.radiusTop,
    );
    expect(colors(table)).toEqual(['3a2f26', '222222']);
  });

  it('replaces the stool square footrest with one closed tube ring', () => {
    const stool = buildFixture('stool_round')!;
    expect(stool.children).toHaveLength(4);
    expect(part(stool, 'seat').geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect(part(stool, 'footrest-ring').geometry).toBeInstanceOf(THREE.TubeGeometry);
    expect((part(stool, 'footrest-ring').geometry as THREE.TubeGeometry).parameters.closed).toBe(true);
    expect(colors(stool)).toEqual(['e8e0d4', '444444', '444444', '444444']);
  });
});
