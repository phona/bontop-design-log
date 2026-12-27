import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BOX_FACES, type BoxFace } from '../types.js';

export type FixtureShape = 'box' | 'rounded_box' | 'rounded_panel' | 'capsule' | 'cylinder' | 'frustum' | 'lathe' | 'tube';

export interface FixtureGeometryPart {
  shape: FixtureShape;
  /** Box/rounded-box/panel dimensions; cylinder/frustum use [radius, height, radius]. */
  size: [number, number, number];
  cornerRadius?: number;
  /** Rounded-panel top corner radius in metres (soft-shoulder panels). */
  topCornerRadius?: number;
  /** Rounded-panel bottom corner radius in metres. */
  bottomCornerRadius?: number;
  /** Box-only override: false/0 keeps a sharp box; a number sets the bevel radius. */
  bevel?: number | false;
  /**
   * Box 专属：不生成几何的面（BoxFace 为零件局部坐标，rotation 前方向；语义与
   * FurnishingItem.hidden_faces 同源）。只在无圆角平面盒（bevel: false / 0）下支持——
   * 带圆角的 RoundedBoxGeometry 没有可分离的整面，声明 hiddenFaces 时走圆角路径即抛错
   * （fail-closed，不静默忽略）。缺省/空数组 = 六面全画。
   */
  hiddenFaces?: readonly BoxFace[];
  /** Radial segments for cylinder/frustum/lathe; tubular segments for tube. */
  segments?: number;
  /** Tube radial segments (default 8). */
  radialSegments?: number;
  /** Lathe profile as [radius, y] from bottom y=0 to top y=size[1]. */
  profile?: Array<[number, number]>;
  /** Tube control points in the part's local coordinate system. */
  points?: Array<[number, number, number]>;
  /** Tube radius in metres. */
  radius?: number;
  closed?: boolean;
}

export const DEFAULT_BOX_BEVEL_THRESHOLD_M = 0.04;
export const DEFAULT_BOX_BEVEL_RADIUS_M = 0.0025;
export const DEFAULT_RADIAL_SEGMENTS = 12;
export const DEFAULT_LATHE_SEGMENTS = 24;
export const DEFAULT_TUBE_RADIAL_SEGMENTS = 8;

function capsuleGeometry([width, height, depth]: [number, number, number]): THREE.ExtrudeGeometry {
  const radius = width / 2;
  const straightHalf = Math.max(0, height / 2 - radius);
  const shape = new THREE.Shape();
  shape.moveTo(-radius, -straightHalf);
  shape.lineTo(-radius, straightHalf);
  shape.absarc(0, straightHalf, radius, Math.PI, 0, true);
  shape.lineTo(radius, -straightHalf);
  shape.absarc(0, -straightHalf, radius, 0, -Math.PI, true);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 12,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

/** Flat panel extruded along z with independent top/bottom corner radii
 *  (soft-shoulder board: large top radius, small bottom radius). Centred on origin. */
function roundedPanelGeometry(part: FixtureGeometryPart): THREE.ExtrudeGeometry {
  const [width, height, depth] = part.size;
  const top = part.topCornerRadius ?? part.cornerRadius ?? 0;
  const bottom = part.bottomCornerRadius ?? part.cornerRadius ?? 0;
  if (top < 0 || bottom < 0 || top > width / 2 || bottom > width / 2 || top + bottom > height) {
    throw new RangeError(`fixture rounded_panel radii out of range (top ${top}, bottom ${bottom}, size ${part.size})`);
  }
  const x = width / 2;
  const y = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + bottom, -y);
  shape.lineTo(x - bottom, -y);
  shape.absarc(x - bottom, -y + bottom, bottom, -Math.PI / 2, 0, false);
  shape.lineTo(x, y - top);
  shape.absarc(x - top, y - top, top, 0, Math.PI / 2, false);
  shape.lineTo(-x + top, y);
  shape.absarc(-x + top, y - top, top, Math.PI / 2, Math.PI, false);
  shape.lineTo(-x, -y + bottom);
  shape.absarc(-x + bottom, -y + bottom, bottom, Math.PI, Math.PI * 1.5, false);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 24,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.userData.topCornerRadius = top;
  geometry.userData.bottomCornerRadius = bottom;
  return geometry;
}

/**
 * BoxGeometry 六个 group 的生成顺序（three.js 固定）：px nx py ny pz nz，按本仓坐标约定
 * 映到面名（+x 东、−x 西、+y 顶、−y 底、+z 南、−z 北）。去面实现按此映射删 group。
 */
const BOX_FACE_GROUP_ORDER: readonly BoxFace[] = ['east', 'west', 'top', 'bottom', 'south', 'north'];

/** 面名合法性 + 只许无圆角平面盒（fail-closed：非法面名/圆角盒去面都抛错，不静默忽略）。 */
function normalizeHiddenBoxFaces(part: FixtureGeometryPart): ReadonlySet<BoxFace> {
  const declared = part.hiddenFaces;
  if (declared === undefined || declared.length === 0) return new Set<BoxFace>();
  const hidden = new Set<BoxFace>();
  for (const face of declared) {
    if (typeof face !== 'string' || !(BOX_FACES as readonly string[]).includes(face)) {
      throw new RangeError(`fixture box hiddenFaces 非法面名「${String(face)}」（合法：${BOX_FACES.join('/')}，按零件局部坐标 rotation 前方向）`);
    }
    hidden.add(face);
  }
  const minEdge = Math.min(...part.size);
  const requestedRadius = part.bevel === false ? 0 : part.bevel ?? DEFAULT_BOX_BEVEL_RADIUS_M;
  if (requestedRadius > 0 && (part.bevel !== undefined || minEdge >= DEFAULT_BOX_BEVEL_THRESHOLD_M)) {
    throw new RangeError(`fixture box hiddenFaces 只支持无圆角平面盒（bevel: false/0）；圆角盒没有可分离的整面（received bevel ${String(part.bevel)}）`);
  }
  return hidden;
}

/** 从 BoxGeometry 删掉隐藏面的两个三角形：重写 index + groups（顶点属性保留，索引不再引用）。 */
function dropHiddenBoxFaces(geometry: THREE.BoxGeometry, hidden: ReadonlySet<BoxFace>): THREE.BufferGeometry {
  const index = geometry.getIndex();
  if (!index) throw new RangeError('fixture box hiddenFaces requires an indexed BoxGeometry');
  const groups = geometry.groups;
  if (groups.length !== BOX_FACE_GROUP_ORDER.length) {
    throw new RangeError(`fixture box hiddenFaces expects ${BOX_FACE_GROUP_ORDER.length} face groups, got ${groups.length}`);
  }
  const keptIndex: number[] = [];
  const keptGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
  let start = 0;
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g];
    if (hidden.has(BOX_FACE_GROUP_ORDER[g])) continue;
    for (let i = group.start; i < group.start + group.count; i++) keptIndex.push(index.getX(i));
    keptGroups.push({ start, count: group.count, materialIndex: 0 });
    start += group.count;
  }
  geometry.setIndex(keptIndex);
  geometry.groups = keptGroups;
  geometry.userData.hiddenBoxFaces = [...hidden];
  return geometry;
}

function boxGeometry(part: FixtureGeometryPart): THREE.BufferGeometry {
  const minEdge = Math.min(...part.size);
  const requestedRadius = part.bevel === false ? 0 : part.bevel ?? DEFAULT_BOX_BEVEL_RADIUS_M;
  if (requestedRadius < 0) throw new RangeError(`fixture box bevel must be non-negative (received ${requestedRadius})`);
  const hidden = normalizeHiddenBoxFaces(part);
  if (requestedRadius > 0 && (part.bevel !== undefined || minEdge >= DEFAULT_BOX_BEVEL_THRESHOLD_M)) {
    const radius = Math.min(requestedRadius, minEdge * 0.45);
    const geometry = new RoundedBoxGeometry(...part.size, 2, radius);
    geometry.userData.bevelRadius = radius;
    return geometry;
  }
  const geometry = new THREE.BoxGeometry(...part.size);
  if (hidden.size > 0) return dropHiddenBoxFaces(geometry, hidden);
  return geometry;
}

function frustumGeometry(part: FixtureGeometryPart): THREE.CylinderGeometry {
  return new THREE.CylinderGeometry(
    part.size[2],
    part.size[0],
    part.size[1],
    part.segments ?? DEFAULT_RADIAL_SEGMENTS,
  );
}

function latheGeometry(part: FixtureGeometryPart): THREE.LatheGeometry {
  if (!part.profile || part.profile.length < 2) {
    throw new RangeError('fixture lathe requires a profile with at least two [radius, y] points');
  }
  const points = part.profile.map(([radius, y]) => new THREE.Vector2(radius, y));
  const geometry = new THREE.LatheGeometry(points, part.segments ?? DEFAULT_LATHE_SEGMENTS);
  geometry.translate(0, -part.size[1] / 2, 0);
  return geometry;
}

function tubeGeometry(part: FixtureGeometryPart): THREE.TubeGeometry {
  if (!part.points || part.points.length < 2) {
    throw new RangeError('fixture tube requires at least two points');
  }
  if (part.radius === undefined || part.radius <= 0) {
    throw new RangeError('fixture tube requires a positive radius');
  }
  const points = part.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const closed = part.closed === true;
  if (closed && points.length < 3) throw new RangeError('closed fixture tube requires at least three points');
  const curve = closed
    ? new THREE.CatmullRomCurve3(points, true, 'centripetal')
    : new THREE.CurvePath<THREE.Vector3>();
  if (!closed) {
    for (let index = 1; index < points.length; index++) {
      (curve as THREE.CurvePath<THREE.Vector3>).add(new THREE.LineCurve3(points[index - 1], points[index]));
    }
  }
  const tubularSegments = part.segments ?? (closed ? Math.max(16, points.length * 4) : points.length - 1);
  return new THREE.TubeGeometry(curve, tubularSegments, part.radius, part.radialSegments ?? DEFAULT_TUBE_RADIAL_SEGMENTS, closed);
}

export function createFixtureGeometry(part: FixtureGeometryPart): THREE.BufferGeometry {
  switch (part.shape) {
    case 'box':
      return boxGeometry(part);
    case 'rounded_box': {
      const radius = part.cornerRadius ?? 0.004;
      const geometry = new RoundedBoxGeometry(...part.size, 3, radius);
      geometry.userData.bevelRadius = radius;
      return geometry;
    }
    case 'rounded_panel':
      return roundedPanelGeometry(part);
    case 'capsule':
      return capsuleGeometry(part.size);
    case 'cylinder':
      return new THREE.CylinderGeometry(part.size[0], part.size[0], part.size[1], part.segments ?? DEFAULT_RADIAL_SEGMENTS);
    case 'frustum':
      return frustumGeometry(part);
    case 'lathe':
      return latheGeometry(part);
    case 'tube':
      return tubeGeometry(part);
  }
}
