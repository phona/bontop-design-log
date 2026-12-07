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

/** 普通成品门框厚（米）。3D 墙体切口、门套与拆改回填幽灵体共用这一口径。 */
export const DOOR_FRAME_THICK = 0.05;
export interface DoorOpeningRef {
  id: string;
  /** 门扇朝向声明房间（layout-resolver 透传的 opening.room）。 */
  room?: string;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  /** 毛坯洞口宽（量房事实，米）。 */
  width: number;
  /** 成品门扇宽 / 高（米），缺省 = 毛坯洞口；3D 墙按 finishedDoorCut 补实，拆改层派生回填幽灵体。 */
  door_leaf_width?: number;
  door_leaf_height?: number;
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
 * 合页点的沿墙偏移（米，相对洞口中心；负 = 墙 from 端一侧）。合页贴毛坯洞口边；`hinge: start|end` 只在
 * 声明了 swing（inward / outward）时决定合页在哪一端——未声明 swing 时保持历史缺省：合页在 from 端，
 * 此时 `hinge: end` 不改合页位置。
 * 3D 门板、门框、拆改回填幽灵体、平面图门扇、第一人称碰撞缺口、穿墙核查的门扇包络都经本函数
 * （或 doorLeafSpan）取值。此前门板与门框各写一遍三元式、门框只看 `hinge` 标志：swing 缺省 +
 * `hinge: end` 时锁侧框落到洞口外、回填落错侧（2026-12-06 门框改动评审发现）。
 */
export function doorHingeOffset(opening: Pick<DoorOpeningRef, 'width' | 'swing' | 'hinge'>): number {
  const half = opening.width / 2;
  const hingeSideDeclared = opening.swing === 'inward' || opening.swing === 'outward';
  return hingeSideDeclared && opening.hinge === 'end' ? half : -half;
}

/** 门扇沿墙范围（沿墙参数 t，米，自墙 from 端起算）：合页边、锁边与门扇宽（成品门宽）。 */
export interface DoorLeafSpan {
  hingeT: number;
  latchT: number;
  leafWidth: number;
}

/**
 * 成品门扇落在毛坯洞口里的沿墙范围（单一实现）：合页贴一侧毛坯洞口边，门扇自合页伸向洞内另一边；
 * 有侧边回填时，回填落在锁边与远端毛坯洞口边之间。门框（合页侧框 / 锁侧框 / 上框）、平面图门扇、
 * 碰撞缺口都取这同一组数；3D 墙体与拆改幽灵体再按 finishedDoorCut 外扩框厚。
 */
export function doorLeafSpan(source: DoorWallSource, opening: DoorOpeningRef & { x: number; z: number; height: number }): DoorLeafSpan | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const hingeOffset = doorHingeOffset(opening);
  const hingeT = along.t + hingeOffset;
  const leafWidth = doorLeafSize(opening).width;
  // 合页在 from 端（偏移为负）→ 门扇伸向 to 端；合页在 to 端 → 门扇伸向 from 端。
  return { hingeT, latchT: hingeT + (hingeOffset < 0 ? leafWidth : -leafWidth), leafWidth };
}

/** 成品门在墙上的切口矩形（沿墙参数自墙 from 端起算，米）。 */
export interface FinishedDoorCut {
  from: number;
  to: number;
  /** 洞顶标高（世界 Y，米）。 */
  top: number;
}

/**
 * 成品门框外沿在毛坯洞口内的切口矩形（单一实现）。
 *
 * 2026-12-06 业主裁定：普通 3D 视图只表达完成状态，不能再描一圈毛坯洞口。
 * 切口 = 门扇沿墙范围向两侧各扩一道框厚，再裁进毛坯洞口；顶标高同理。没有成品门字段的
 * 洞口原样返回毛坯矩形，保证未声明门的墙体 / 饰面 / 平面图行为不变。墙段退化返回 null。
 */
export function finishedDoorCut(
  source: DoorWallSource,
  opening: DoorOpeningRef & { x: number; z: number; height: number; sill?: number },
): FinishedDoorCut | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const roughFrom = along.t - opening.width / 2;
  const roughTo = along.t + opening.width / 2;
  const bottom = opening.sill ?? 0;
  const roughTop = bottom + opening.height;
  if (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined) {
    return { from: roughFrom, to: roughTo, top: roughTop };
  }
  const span = doorLeafSpan(source, opening);
  if (!span) return null;
  return {
    from: Math.max(roughFrom, Math.min(span.hingeT, span.latchT) - DOOR_FRAME_THICK),
    to: Math.min(roughTo, Math.max(span.hingeT, span.latchT) + DOOR_FRAME_THICK),
    top: Math.min(roughTop, bottom + doorLeafSize(opening).height + DOOR_FRAME_THICK),
  };
}

/**
 * 门扇摆位（local，米）：铰链点、门扇方向（单位向量，自铰链指向门扇尖端）、门扇宽（成品门宽）、
 * 关闭态方向（单位向量，自铰链沿墙指向锁边）。沿墙位置与宽度取 doorLeafSpan，与 3D 门板同一组数；
 * 平面图门扇线与开启弧用它画——有侧边回填时弧线收到锁边（门框处），不再画到毛坯洞口边。
 */
export function doorLeaf(
  source: DoorWallSource,
  opening: DoorOpeningRef & { x: number; z: number; height: number },
  rooms: ReadonlyArray<DoorRoomRef>,
): { hinge: { x: number; z: number }; dir: { x: number; z: number }; closedDir: { x: number; z: number }; width: number } | null {
  const along = openingAlongWall(source, opening);
  const span = doorLeafSpan(source, opening);
  if (!along || !span) return null;
  const { ux, uz } = along;
  const wallNormal = { x: -uz, z: ux };
  return {
    hinge: { x: source.x1 + ux * span.hingeT, z: source.z1 + uz * span.hingeT },
    dir: opening.swing === 'inward' ? doorInwardNormal(source, opening, rooms) : wallNormal,
    closedDir: span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz },
    width: span.leafWidth,
  };
}

/** 成品门洞：门扇尺寸（缺省 = 毛坯洞口）与回填标志。 */
export interface DoorLeafSize {
  width: number;
  height: number;
  /** 门扇矮于毛坯洞口：门头回填。 */
  infillHeader: boolean;
  /** 门扇窄于毛坯洞口：非合页侧回填。 */
  infillSide: boolean;
}

/** doorLeafSize 判「门扇小于毛坯洞口」与 assertDoorLeafSize 判「不大于毛坯洞口」共用的容差（米）。 */
const LEAF_SIZE_EPSILON = 1e-4;

/**
 * 成品门扇尺寸与回填判定（单一实现）：width/height 是毛坯洞口，door_leaf_* 是装进去的成品门扇；
 * 门扇小于洞口时，3D 墙按 finishedDoorCut 补实，拆改层按「毛坯洞口 − 切口」派生回填幽灵体。
 * SceneBuilder 与拆改检视层共用这组尺寸判定，避免门扇 / 切口 / 层显形三处漂移。
 */
export function doorLeafSize(opening: Pick<DoorOpeningRef, 'width' | 'door_leaf_width'> & { height: number; door_leaf_height?: number }): DoorLeafSize {
  const width = opening.door_leaf_width ?? opening.width;
  const height = opening.door_leaf_height ?? opening.height;
  return {
    width,
    height,
    infillHeader: height < opening.height - LEAF_SIZE_EPSILON,
    infillSide: width < opening.width - LEAF_SIZE_EPSILON,
  };
}

/**
 * door_leaf_* 的模型内校验（fail-closed；layout-resolver 的 resolveOpening 对每个洞口调用）：
 * 成品门扇必须是有限正数、不大于毛坯洞口，且只允许写在 door 类型上。装不进洞口的门、NaN / 0 / 负数、
 * 写在窗洞上的字段都在解析层拒绝——留给渲染层就是一块负宽的回填，或一个没有报错的被忽略字段。
 */
export function assertDoorLeafSize(
  opening: { id: string; type?: string; width: number; height: number; door_leaf_width?: number; door_leaf_height?: number },
  label = 'Opening',
): void {
  if (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined) return;
  const name = `${label} ${opening.id}`;
  if (opening.type !== 'door') throw new Error(`${name}: door_leaf_width/door_leaf_height only apply to type door (got ${opening.type ?? 'untyped'})`);
  for (const [field, value, rough] of [
    ['door_leaf_width', opening.door_leaf_width, opening.width],
    ['door_leaf_height', opening.door_leaf_height, opening.height],
  ] as const) {
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name}: ${field} must be a finite positive number (got ${value})`);
    if (value > rough + LEAF_SIZE_EPSILON) throw new Error(`${name}: ${field} ${value} exceeds the rough opening (${rough}); the finished leaf must fit inside it`);
  }
}
