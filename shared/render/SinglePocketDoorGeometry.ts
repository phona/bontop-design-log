import type { SceneElement } from '../types.js';

export type SinglePocketDoorElement = Extract<SceneElement, { type: 'single_pocket_door_run' }>;

export interface SinglePocketDoorGeometry {
  length: number;
  angle: number;
  ux: number;
  uz: number;
  mountX: number;
  mountZ: number;
  leaf: { x: number; z: number; width: number; thickness: number };
  rail: { x: number; z: number; length: number; depth: number };
  pocket: { x: number; z: number };
  casing: {
    thickness: number;
    depth: number;
    front: { x: number; z: number; width: number; thickness: number };
    sides: Array<{ x: number; z: number; thickness: number; depth: number }>;
  };
}

const SIDE_VECTORS = {
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
} as const;

/** 单扇实心口袋门的唯一几何解算：渲染、碰撞、穿透、DXF 与平面图共用。 */
export function singlePocketDoorGeometry(element: SinglePocketDoorElement): SinglePocketDoorGeometry | null {
  if (element.points.length < 2) return null;
  const a = element.points[0]; const b = element.points[1];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-9) return null;
  const ux = (b.x - a.x) / length; const uz = (b.z - a.z) / length;
  const leftX = -uz; const leftZ = ux;
  const side = SIDE_VECTORS[element.mount_side];
  const mountSign = leftX * side.x + leftZ * side.z >= 0 ? 1 : -1;
  const mountX = leftX * mountSign; const mountZ = leftZ * mountSign;
  const leafAlong = element.open === false ? length / 2 : (element.pocket_side === 'start' ? -length / 2 : length + length / 2);
  const pocketAlong = element.pocket_side === 'start' ? -length / 2 : length + length / 2;
  const pocket = { x: a.x + ux * pocketAlong, z: a.z + uz * pocketAlong };
  const railCenterAlong = element.pocket_side === 'start' ? 0 : length;
  const railDepth = element.casing_depth;
  const casingThickness = 0.018;
  return {
    length,
    angle: Math.atan2(b.z - a.z, b.x - a.x),
    ux,
    uz,
    mountX,
    mountZ,
    leaf: {
      x: a.x + ux * leafAlong + mountX * element.leaf_thickness / 2,
      z: a.z + uz * leafAlong + mountZ * element.leaf_thickness / 2,
      width: length,
      thickness: element.leaf_thickness,
    },
    pocket,
    rail: {
      x: a.x + ux * railCenterAlong + mountX * railDepth / 2,
      z: a.z + uz * railCenterAlong + mountZ * railDepth / 2,
      length: length * 2,
      depth: railDepth,
    },
    casing: {
      thickness: casingThickness,
      depth: element.casing_depth,
      front: {
        x: pocket.x + mountX * (element.casing_depth + casingThickness / 2),
        z: pocket.z + mountZ * (element.casing_depth + casingThickness / 2),
        width: length + casingThickness * 2,
        thickness: casingThickness,
      },
      sides: [-1, 1].map((endSign) => ({
        x: pocket.x + ux * endSign * (length / 2 + casingThickness / 2) + mountX * element.casing_depth / 2,
        z: pocket.z + uz * endSign * (length / 2 + casingThickness / 2) + mountZ * element.casing_depth / 2,
        thickness: casingThickness,
        depth: element.casing_depth,
      })),
    },
  };
}
