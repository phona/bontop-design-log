/**
 * 门扇开向 / 铰链的单一生成地（3D 渲染、穿墙核查、平面图导出共用）。
 *
 * 2026-11-29 平面图导出复核（门扇开向判错）时建立：此前 `doorInwardNormal` 在
 * shared/render/SceneBuilder.ts 与 shared/penetration/envelopes.ts 各有一份（后者注明「复刻」），
 * 平面图若再猜一遍就是第四套。现在全仓只留这一份——三处 import。函数体逐字自 SceneBuilder 搬出，
 * 3D 行为不变（见 tests/server/floor-plan.test.ts 对 outward / 无 room 两分支的钉断）。
 *
 * 口径：「内」= `opening.room` 所属房间的中心相对**墙段中点**所在的那一侧（按墙 from→to 方向的
 * 左侧法向判别）；inward 门扇朝内、outward 朝外；铰链在 `hinge: start|end`（墙 from / to 端）。
 * 无 room 或房间中心恰在墙线上时，保持历史缺省：内侧取墙左侧法向的负向。
 */

import type { ResolvedOpening, ResolvedRoom } from './types.js';

export interface DoorWallSource { x1: number; z1: number; x2: number; z2: number }
export interface DoorRoomRef { id: string; x: number; z: number }
export interface DoorOpeningRef {
  id: string;
  /** 门扇朝向声明房间（layout-resolver 透传的 opening.room）。 */
  room?: string;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  width: number;
}

/** 门扇朝「声明房间」一侧的墙法向（local，y-up）。 */
export function doorInwardNormal(source: DoorWallSource, opening: Pick<DoorOpeningRef, 'room'>, rooms: ReadonlyArray<DoorRoomRef>): { x: number; z: number } {
  const dx = source.x2 - source.x1;
  const dz = source.z2 - source.z1;
  const length = Math.hypot(dx, dz) || 1;
  const left = { x: -dz / length, z: dx / length };
  const room = opening.room ? rooms.find((candidate) => candidate.id === opening.room) : undefined;
  if (room) {
    const wallCenter = { x: (source.x1 + source.x2) / 2, z: (source.z1 + source.z2) / 2 };
    const side = (room.x - wallCenter.x) * left.x + (room.z - wallCenter.z) * left.z;
    if (Math.abs(side) > 1e-6) return side > 0 ? left : { x: -left.x, z: -left.z };
  }
  // Preserve the historical inward side when no room side can be established.
  return { x: -left.x, z: -left.z };
}

/** 洞口中心在墙段上的沿墙参数 t（米）与墙单位向量；墙段退化返回 null。 */
export function openingAlongWall(source: DoorWallSource, opening: { x: number; z: number }): { t: number; ux: number; uz: number } | null {
  const dx = source.x2 - source.x1;
  const dz = source.z2 - source.z1;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return null;
  const ux = dx / length;
  const uz = dz / length;
  return { t: (opening.x - source.x1) * ux + (opening.z - source.z1) * uz, ux, uz };
}

/**
 * 洞口在墙上的两端点（沿墙方向、宽度的两端，米，local 坐标）。洞口中心 x/z 是世界坐标，按墙
 * from→to 方向（openingAlongWall 的单位向量）左右各半宽；墙零长度返回 null。
 * 原为 shared/dxf/project-dxf.ts emitWalls 洞口封头的端点计算，现 DXF 与平面图共用。
 */
export function openingEnds(
  source: DoorWallSource,
  opening: { x: number; z: number; width: number },
): { a: { x: number; z: number }; b: { x: number; z: number }; ux: number; uz: number } | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const { ux, uz } = along;
  const half = opening.width / 2;
  return {
    a: { x: opening.x - ux * half, z: opening.z - uz * half },
    b: { x: opening.x + ux * half, z: opening.z + uz * half },
    ux,
    uz,
  };
}

/**
 * 门扇摆位（local，米）：铰链点与门扇方向（单位向量，自铰链指向门扇尖端），长 = 洞宽。
 * 与 SceneBuilder 门板构造同一公式（hingeOffset / panelDir 逐字一致）。
 */
export function doorLeaf(
  source: DoorWallSource,
  opening: DoorOpeningRef & { x: number; z: number },
  rooms: ReadonlyArray<DoorRoomRef>,
): { hinge: { x: number; z: number }; dir: { x: number; z: number }; width: number; hingeAtEnd: boolean } | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const { t, ux, uz } = along;
  const half = opening.width / 2;
  const inwardNormal = doorInwardNormal(source, opening, rooms);
  const wallNormal = { x: -uz, z: ux };
  const inward = opening.swing === 'inward';
  const hingeAtEnd = opening.hinge === 'end';
  const hingeOffset = inward || opening.swing === 'outward' ? (hingeAtEnd ? half : -half) : -half;
  const hinge = { x: source.x1 + ux * (t + hingeOffset), z: source.z1 + uz * (t + hingeOffset) };
  const dir = inward ? inwardNormal : opening.swing === 'outward' ? wallNormal : { x: -uz, z: ux };
  return { hinge, dir, width: opening.width, hingeAtEnd };
}
