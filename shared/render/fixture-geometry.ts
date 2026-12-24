import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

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

function boxGeometry(part: FixtureGeometryPart): THREE.BufferGeometry {
  const minEdge = Math.min(...part.size);
  const requestedRadius = part.bevel === false ? 0 : part.bevel ?? DEFAULT_BOX_BEVEL_RADIUS_M;
  if (requestedRadius < 0) throw new RangeError(`fixture box bevel must be non-negative (received ${requestedRadius})`);
  if (requestedRadius > 0 && (part.bevel !== undefined || minEdge >= DEFAULT_BOX_BEVEL_THRESHOLD_M)) {
    const radius = Math.min(requestedRadius, minEdge * 0.45);
    const geometry = new RoundedBoxGeometry(...part.size, 2, radius);
    geometry.userData.bevelRadius = radius;
    return geometry;
  }
  return new THREE.BoxGeometry(...part.size);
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
