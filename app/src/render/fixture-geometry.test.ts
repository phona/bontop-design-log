import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createFixtureGeometry,
  DEFAULT_BOX_BEVEL_RADIUS_M,
  DEFAULT_BOX_BEVEL_THRESHOLD_M,
  DEFAULT_LATHE_SEGMENTS,
  DEFAULT_TUBE_RADIAL_SEGMENTS,
} from '@shared/render/fixture-geometry';
import { BOX_FACES, type BoxFace } from '@shared/types';

function bounds(geometry: THREE.BufferGeometry): THREE.Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

/** 面名 → 该面外法线方向（本仓坐标系：+x 东、−x 西、+y 顶、−y 底、+z 南、−z 北）。 */
const FACE_NORMALS: Record<BoxFace, [number, number, number]> = {
  east: [1, 0, 0],
  west: [-1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  south: [0, 0, 1],
  north: [0, 0, -1],
};

/** 每个三角形首顶点的法线方向集合（BoxGeometry 同面三角形法线相同）。 */
function triangleNormalDirections(geometry: THREE.BufferGeometry): Set<string> {
  const index = geometry.getIndex();
  const normals = geometry.getAttribute('normal');
  const directions = new Set<string>();
  for (let triangle = 0; triangle < index!.count / 3; triangle++) {
    const vertex = index!.getX(triangle * 3);
    directions.add([normals.getX(vertex), normals.getY(vertex), normals.getZ(vertex)].map((v) => Math.round(v)).join(','));
  }
  return directions;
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

  it('drops exactly two triangles per hidden box face and keeps the remaining normals', () => {
    const size: [number, number, number] = [0.24, 2.78, 0.05]; // entry_furring_wall 封头实尺寸级
    const base = createFixtureGeometry({ shape: 'box', size, bevel: false });
    expect(base.getIndex()!.count).toBe(36); // 12 三角形 = 6 面 × 2
    const baseNormals = triangleNormalDirections(base);
    expect(baseNormals.size).toBe(6);
    for (const face of BOX_FACES) {
      const geometry = createFixtureGeometry({ shape: 'box', size, bevel: false, hiddenFaces: [face] });
      expect(geometry.getIndex()!.count, `隐藏 ${face} 面后索引数`).toBe(30); // 少 1 面 = 少 2 三角形
      const remaining = triangleNormalDirections(geometry);
      expect(remaining.size, `隐藏 ${face} 后剩余法线方向数`).toBe(5);
      expect(remaining.has(FACE_NORMALS[face].join(',')), `隐藏 ${face} 后不得再有该面法线`).toBe(false);
      for (const [other, normal] of Object.entries(FACE_NORMALS) as Array<[BoxFace, [number, number, number]]>) {
        if (other === face) continue;
        expect(remaining.has(normal.join(',')), `隐藏 ${face} 后 ${other} 面法线必须保留`).toBe(true);
      }
      expect(geometry.groups.length, `隐藏 ${face} 后 group 数`).toBe(5);
    }
    const twoFaces = createFixtureGeometry({ shape: 'box', size, bevel: false, hiddenFaces: ['east', 'west'] });
    expect(twoFaces.getIndex()!.count).toBe(24); // 少 2 面 = 少 4 三角形
    expect(triangleNormalDirections(twoFaces).size).toBe(4);
    // 顶点属性保留全量（只删索引），AABB 不变
    expectSize(twoFaces, size);
  });

  it('rejects unknown hidden-face names and hidden faces on beveled boxes (fail-closed)', () => {
    const size: [number, number, number] = [0.24, 2.78, 0.05];
    expect(() => createFixtureGeometry({ shape: 'box', size, bevel: false, hiddenFaces: ['souht' as BoxFace] }))
      .toThrow(RangeError);
    expect(() => createFixtureGeometry({ shape: 'box', size, bevel: false, hiddenFaces: ['outside' as BoxFace] }))
      .toThrow(/非法面名/);
    // 圆角路径（显式 bevel 数值）+ hiddenFaces：圆角盒没有可分离的整面，必须抛错
    expect(() => createFixtureGeometry({ shape: 'box', size, bevel: 0.01, hiddenFaces: ['east'] }))
      .toThrow(/只支持无圆角平面盒/);
    // 缺省/空数组 = 全画，不得抛错
    expect(createFixtureGeometry({ shape: 'box', size, bevel: false, hiddenFaces: [] }).getIndex()!.count).toBe(36);
  });
});
