import type { VrfOutdoorUnit } from './types.js';

/** 外机正面朝向对应的 Three.js Y 轴旋转量（南=0、东=+90°、北=180°、西=-90°）。 */
export function hvacDirectionRotation(direction: string): number {
  switch (direction) {
    case 'south': return 0;
    case 'east': return Math.PI / 2;
    case 'north': return Math.PI;
    case 'west': return -Math.PI / 2;
    default: throw new Error(`unsupported HVAC outdoor direction "${direction}"`);
  }
}

/**
 * MEP 冷媒端点：声明 connection 时取该侧接管的平面中心，否则保留外机中心。
 * 侧向向量先在外机本地坐标声明，再按正面朝向旋转；宽度/深度只从对象读一次。
 */
export function outdoorConnectionPlan(outdoor: VrfOutdoorUnit): { x: number; z: number } {
  if (!outdoor.connection) return { x: outdoor.x, z: outdoor.z };
  const local = outdoor.connection.side === 'east'
    ? { x: outdoor.width / 2, z: 0 }
    : outdoor.connection.side === 'west'
      ? { x: -outdoor.width / 2, z: 0 }
      : outdoor.connection.side === 'south'
        ? { x: 0, z: outdoor.depth / 2 }
        : { x: 0, z: -outdoor.depth / 2 };
  const angle = hvacDirectionRotation(outdoor.direction);
  return {
    x: outdoor.x + local.x * Math.cos(angle) + local.z * Math.sin(angle),
    z: outdoor.z - local.x * Math.sin(angle) + local.z * Math.cos(angle),
  };
}
