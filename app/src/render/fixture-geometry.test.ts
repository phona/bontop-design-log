import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createFixtureGeometry,
  DEFAULT_BOX_BEVEL_RADIUS_M,
  DEFAULT_BOX_BEVEL_THRESHOLD_M,
  DEFAULT_LATHE_SEGMENTS,
  DEFAULT_TUBE_RADIAL_SEGMENTS,
} from '@shared/render/fixture-geometry';

function bounds(geometry: THREE.BufferGeometry): THREE.Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

function expectSize(geometry: THREE.BufferGeometry, size: [number, number, number]): void {
  const actual = bounds(geometry).getSize(new THREE.Vector3());
  expect(actual.x).toBeCloseTo(size[0], 6);
  expect(actual.y).toBeCloseTo(size[1], 6);
  expect(actual.z).toBeCloseTo(size[2], 6);
}

describe('fixture geometry vocabulary', () => {
  it('bevels eligible boxes by default without changing their AABB', () => {
    const geometry = createFixtureGeometry({ shape: 'box', size: [0.20, 0.04, 0.10] });
    expect(geometry.constructor.name).toBe('RoundedBoxGeometry');
    expect(geometry.userData.bevelRadius).toBe(DEFAULT_BOX_BEVEL_RADIUS_M);
    expect((geometry as THREE.BoxGeometry).parameters.widthSegments).toBe(5);
    expectSize(geometry, [0.20, 0.04, 0.10]);
  });

  it('keeps thin plates and explicit opt-outs as sharp boxes', () => {
    for (const part of [
      { shape: 'box' as const, size: [0.20, DEFAULT_BOX_BEVEL_THRESHOLD_M - 0.001, 0.10] as [number, number, number] },
      { shape: 'box' as const, size: [0.20, 0.04, 0.10] as [number, number, number], bevel: false as const },
      { shape: 'box' as const, size: [0.20, 0.04, 0.10] as [number, number, number], bevel: 0 },
    ]) {
      const geometry = createFixtureGeometry(part);
      expect(geometry.constructor.name).toBe('BoxGeometry');
      expectSize(geometry, part.size);
    }
  });

  it('clamps an explicit box bevel to 45 percent of the shortest edge', () => {
    const geometry = createFixtureGeometry({ shape: 'box', size: [0.04, 0.04, 0.04], bevel: 0.10 });
    expect(geometry.constructor.name).toBe('RoundedBoxGeometry');
    expect(geometry.userData.bevelRadius).toBeCloseTo(0.018, 6);
    expectSize(geometry, [0.04, 0.04, 0.04]);
  });

  it('builds tapered cylinders with explicit radii and segment counts', () => {
    const geometry = createFixtureGeometry({ shape: 'frustum', size: [0.50, 2.0, 0.25], segments: 16 });
    expect(geometry).toBeInstanceOf(THREE.CylinderGeometry);
    expect((geometry as THREE.CylinderGeometry).parameters).toMatchObject({
      radiusBottom: 0.50,
      radiusTop: 0.25,
      height: 2.0,
      radialSegments: 16,
    });
    expectSize(geometry, [1.0, 2.0, 1.0]);
  });

  it('builds lathe profiles around Y with the declared height and segments', () => {
    const geometry = createFixtureGeometry({
      shape: 'lathe',
      size: [1.0, 1.0, 1.0],
      profile: [[0, 0], [0.5, 0], [0.25, 1], [0, 1]],
      segments: 20,
    });
    expect(geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect((geometry as THREE.LatheGeometry).parameters.segments).toBe(20);
    expectSize(geometry, [1.0, 1.0, 1.0]);
    expect(DEFAULT_LATHE_SEGMENTS).toBe(24);
  });

  it('builds open tubes with a fixed radial budget and radius-inclusive AABB', () => {
    const geometry = createFixtureGeometry({
      shape: 'tube',
      size: [0.02, 1.0, 0.02],
      points: [[0, 0, 0], [0, 1, 0]],
      radius: 0.01,
      radialSegments: 6,
    });
    expect(geometry).toBeInstanceOf(THREE.TubeGeometry);
    expect((geometry as THREE.TubeGeometry).parameters).toMatchObject({
      radius: 0.01,
      radialSegments: 6,
      tubularSegments: 1,
      closed: false,
    });
    expect(DEFAULT_TUBE_RADIAL_SEGMENTS).toBe(8);
    const box = bounds(geometry);
    expect(box.min.x).toBeCloseTo(-0.01 * Math.cos(Math.PI / 6), 6);
    expect(box.max.x).toBeCloseTo(0.01 * Math.cos(Math.PI / 6), 6);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(1, 6);
    expect(box.min.z).toBeCloseTo(-0.01, 6);
    expect(box.max.z).toBeCloseTo(0.01, 6);
  });

  it('supports closed tubes for footrest rings', () => {
    const geometry = createFixtureGeometry({
      shape: 'tube',
      size: [2.2, 0.2, 2.2],
      points: [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]],
      radius: 0.1,
      closed: true,
      segments: 32,
    });
    expect((geometry as THREE.TubeGeometry).parameters).toMatchObject({ closed: true, tubularSegments: 32 });
    const box = bounds(geometry);
    expect(box.min.x).toBeLessThan(-1);
    expect(box.max.x).toBeGreaterThan(1);
    expect(box.min.y).toBeCloseTo(-0.1, 6);
    expect(box.max.y).toBeCloseTo(0.1, 6);
  });
});
