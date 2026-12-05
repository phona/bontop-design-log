import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { calibrateBoxUvToMeters, calibrateCylinderUvToMeters, calibrateRoundedBoxUvToMeters } from './metric-uv.js';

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
    expect(calibrateCylinderUvToMeters(geometry)).toBe(false);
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
