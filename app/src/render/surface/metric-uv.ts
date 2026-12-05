import * as THREE from 'three';

export type MetricScale = readonly [number, number, number];

function isRoundedBox(geometry: THREE.BufferGeometry): boolean {
  // three 的 RoundedBoxGeometry 继承 BoxGeometry，type/parameters 仍是盒体值；
  // 它只重写位置/法线且为非索引高细分网格，不能按 parameters 再标一次。
  return geometry.constructor.name === 'RoundedBoxGeometry'
    || (geometry.type === 'BoxGeometry' && geometry.index === null && geometry.getAttribute('uv')?.count > 24);
}

/**
 * BoxGeometry 的每个面仍是 0–1；把 UV 改成「米」，贴图 repeat=1/世界边长
 * 后才是稳定的物理尺度。按顶点法线选面，兼容索引/非索引几何。
 */
export function calibrateBoxUvToMeters(geometry: THREE.BufferGeometry, scale: MetricScale = [1, 1, 1]): boolean {
  if (isRoundedBox(geometry) || geometry.type !== 'BoxGeometry' || geometry.userData.surfaceMetricUv === true) return false;
  const parameters = (geometry as THREE.BoxGeometry).parameters;
  if (!parameters) return false;
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  if (!uv || !normal) return false;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const uSize = (nx > 0.5 ? parameters.depth * Math.abs(scale[2]) : parameters.width * Math.abs(scale[0]));
    const vSize = (ny > 0.5 ? parameters.depth * Math.abs(scale[2]) : parameters.height * Math.abs(scale[1]));
    uv.setXY(i, uv.getX(i) * uSize, uv.getY(i) * vSize);
  }
  uv.needsUpdate = true;
  geometry.userData.surfaceMetricUv = true;
  return true;
}

/** 圆柱/锥台端盖以局部原点为中心按 XZ 平面投影；侧壁保持周向等距米制。 */
export function calibrateCylinderUvToMeters(geometry: THREE.BufferGeometry, scale: MetricScale = [1, 1, 1]): boolean {
  if (geometry.type !== 'CylinderGeometry' || geometry.userData.surfaceMetricUv === true) return false;
  const parameters = (geometry as THREE.CylinderGeometry).parameters;
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const position = geometry.getAttribute('position');
  if (!parameters || !uv || !normal || !position) return false;
  for (let i = 0; i < uv.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (Math.abs(normal.getY(i)) > 0.5) {
      uv.setXY(i, x * Math.abs(scale[0]), z * Math.abs(scale[2]));
    } else {
      const radius = Math.hypot(x, z);
      const angle = Math.atan2(z, x) + Math.PI;
      uv.setXY(i, (angle / (Math.PI * 2)) * Math.PI * 2 * radius, y * Math.abs(scale[1]));
    }
  }
  uv.needsUpdate = true;
  geometry.userData.surfaceMetricUv = true;
  return true;
}

/** 旋转体端盖同样按 XZ 平面投影；侧面用角度×当前半径与高度保持等距米制。 */
export function calibrateLatheUvToMeters(geometry: THREE.BufferGeometry, scale: MetricScale = [1, 1, 1]): boolean {
  if (geometry.type !== 'LatheGeometry' || geometry.userData.surfaceMetricUv === true) return false;
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const position = geometry.getAttribute('position');
  if (!uv || !normal || !position) return false;
  for (let i = 0; i < uv.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (Math.abs(normal.getY(i)) > 0.5) {
      uv.setXY(i, x * Math.abs(scale[0]), z * Math.abs(scale[2]));
    } else {
      const radius = Math.hypot(x, z);
      const angle = Math.atan2(z, x) + Math.PI;
      const radialScale = (Math.abs(scale[0]) + Math.abs(scale[2])) / 2;
      uv.setXY(i, angle * radius * radialScale, y * Math.abs(scale[1]));
    }
  }
  uv.needsUpdate = true;
  geometry.userData.surfaceMetricUv = true;
  return true;
}

/**
 * C2 的 RoundedBoxGeometry 不是盒式展开。按主导法线做三平面投影，倒角处
 * 用位置连续接管；纹理在圆角上不会被拉成一条细线，45° 处只会有细微接缝。
 */
export function calibrateRoundedBoxUvToMeters(geometry: THREE.BufferGeometry, scale: MetricScale = [1, 1, 1]): boolean {
  if (!isRoundedBox(geometry) || geometry.userData.surfaceMetricUv === true) return false;
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const position = geometry.getAttribute('position');
  if (!uv || !normal || !position) return false;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const nz = Math.abs(normal.getZ(i));
    let u: number, v: number;
    if (nx >= ny && nx >= nz) {
      u = (position.getZ(i) - box.min.z) * Math.abs(scale[2]);
      v = (position.getY(i) - box.min.y) * Math.abs(scale[1]);
    } else if (ny >= nz) {
      u = (position.getX(i) - box.min.x) * Math.abs(scale[0]);
      v = (position.getZ(i) - box.min.z) * Math.abs(scale[2]);
    } else {
      u = (position.getX(i) - box.min.x) * Math.abs(scale[0]);
      v = (position.getY(i) - box.min.y) * Math.abs(scale[1]);
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  geometry.userData.surfaceMetricUv = true;
  return true;
}
