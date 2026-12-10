import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { calibrateBoxUvToMeters, calibrateCylinderUvToMeters, calibrateLatheUvToMeters, calibrateRoundedBoxUvToMeters } from './metric-uv.js';

describe('米制 UV 标定', () => {
  it('1m×2m×3m 盒体六面均为 1 米 = 1 个 UV 周期，且重复执行不再放大', () => {
    const geometry = new THREE.BoxGeometry(1, 2, 3);
    expect(calibrateBoxUvToMeters(geometry)).toBe(true);
    const uv = geometry.getAttribute('uv');
    for (let face = 0; face < 6; face++) {
      const offset = face * 4;
      const us = [0, 1, 2, 3].map((i) => uv.getX(offset + i));
      const vs = [0, 1, 2, 3].map((i) => uv.getY(offset + i));
      expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(face < 2 ? 3 : face < 4 ? 1 : 1);
      expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(face < 2 ? 2 : face < 4 ? 3 : 2);
    }
    expect(calibrateBoxUvToMeters(geometry)).toBe(false);
  });

  it('世界缩放进入标定，不把实例宽度误当作 1m', () => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    calibrateBoxUvToMeters(geometry, [2, 1, 0.5]);
    const uv = geometry.getAttribute('uv');
    expect(Math.max(...[0, 1, 2, 3].map((i) => uv.getX(i)))).toBeCloseTo(0.5);
    expect(Math.max(...[0, 1, 2, 3].map((i) => uv.getX(8 + i)))).toBeCloseTo(2);
    expect(Math.max(...[0, 1, 2, 3].map((i) => uv.getY(8 + i)))).toBeCloseTo(0.5);
  });

  it('圆柱桌面按 XZ 平面投影，直径 2m 对应 2 个纹理周期', () => {
    const geometry = new THREE.CylinderGeometry(1, 1, 0.05, 64);
    expect(calibrateCylinderUvToMeters(geometry)).toBe(true);
    const uv = geometry.getAttribute('uv');
    const capStart = (64 + 1) * 2;
    const us: number[] = [], vs: number[] = [];
    for (let i = capStart; i < uv.count; i++) {
      us.push(uv.getX(i));
      vs.push(uv.getY(i));
    }
    expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(2);
    expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(2);
    const topIndex = Array.from({ length: uv.count }, (_, i) => i).find((i) => geometry.getAttribute('normal').getY(i) > 0.9)!;
    expect(uv.getX(topIndex)).toBeCloseTo(geometry.getAttribute('position').getX(topIndex));
    expect(uv.getY(topIndex)).toBeCloseTo(geometry.getAttribute('position').getZ(topIndex));
    expect(calibrateCylinderUvToMeters(geometry)).toBe(false);
  });

  it('旋转体端盖以局部原点为中心按 XZ 投影，侧面保持等距米制', () => {
    const profile = [[0, 0], [0.5975, 0], [0.6, 0.0025], [0.6, 0.0375], [0.5975, 0.04], [0, 0.04]] as Array<[number, number]>;
    const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24);
    geometry.translate(0, -0.02, 0);
    expect(calibrateLatheUvToMeters(geometry)).toBe(true);
    const uv = geometry.getAttribute('uv');
    const normal = geometry.getAttribute('normal');
    const position = geometry.getAttribute('position');
    let caps = 0, sides = 0;
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(normal.getY(i)) > 0.5) {
        caps++;
        expect(uv.getX(i)).toBeCloseTo(position.getX(i));
        expect(uv.getY(i)).toBeCloseTo(position.getZ(i));
      } else {
        sides++;
        expect(uv.getY(i)).toBeCloseTo(position.getY(i));
      }
    }
    expect(caps).toBeGreaterThan(0);
    expect(sides).toBeGreaterThan(0);
    expect(calibrateLatheUvToMeters(geometry)).toBe(false);
  });

  it('圆角盒按主导面投影，1m 面仍保持 1 米周期', () => {
    const geometry = new RoundedBoxGeometry(1, 2, 3, 2, 0.05);
    expect(calibrateRoundedBoxUvToMeters(geometry)).toBe(true);
    const uv = geometry.getAttribute('uv');
    const values: number[] = [];
    for (let i = 0; i < uv.count; i++) values.push(uv.getX(i), uv.getY(i));
    expect(Math.max(...values)).toBeLessThanOrEqual(3.000001);
    expect(Math.max(...values)).toBeGreaterThan(2.9);
    expect(calibrateRoundedBoxUvToMeters(geometry)).toBe(false);
  });
});
