import type { ResolvedWall } from '../../shared/types.js';
import type { Aabb3, SpatialIssue } from '../spatial-validation.js';
import { finishedDoorOpenings } from '../door-swing.js';
import { wallFaces } from '../wall-faces.js';
import type { BoxEntry } from './scene.js';

/**
 * 家具不得压住门洞清宽。
 *
 * 判据是「两块实体争同一块空间」的平面特例：门洞是墙上的开口，家具 footprint 落在
 * 洞口清宽内即挡住通行。开口位置一律取 `resolveLayout` 已算出的绝对坐标
 * （`server/layout-resolver.ts` 的 resolveOpening），本模块不重新推导 offset。
 *
 * 只查门类开口（door / cased_opening / sliding_door）；窗洞不挡通行，不在本规则内。
 *
 * 开放垭口（cased_opening，无门扇）按「剩余净宽」判（2026-12-23）：垭口没有门扇开合，家具压住垭口的
 * 一段并不等于挡住通行，只要沿洞口方向还剩一段连续净宽 ≥ CASED_OPENING_MIN_CLEAR 就放行；
 * 与墙连成一体的柜子（厨房西南角下柜跨餐厨垭口墙线）属此类。带门扇的门仍是压住清宽即 error。
 * 已声明成品门的普通 door 按完成状态切口取清宽矩形；其余门类保持毛坯洞口口径。
 */

const DOOR_OPENING_TYPES = new Set(['door', 'cased_opening', 'sliding_door', 'pocket_door']);
/** 低于 20mm 的物体视为踢脚线/压条，不挡门。 */
const MIN_BLOCKING_HEIGHT = 0.02;
/** 通行净高：整体高于此高度的物体（吊顶上的空调管/灯具）不挡门。 */
const PASSAGE_CLEAR_HEIGHT = 2.0;
/** 开放垭口内家具占位后，沿洞口方向必须保留的最小连续净宽（成品门扇宽 0.80m 同口径）。 */
export const CASED_OPENING_MIN_CLEAR = 0.80;
const EPS = 1e-6;

interface OpeningRect {
  id: string;
  wallId: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** 墙盒在洞口法线上的实际投影区间； expanded rect 只用于包容门套，不能单独判挡门。 */
  normal: { x: number; z: number };
  wallMinN: number;
  wallMaxN: number;
  /** 毛坯洞口类型；开放垭口（cased_opening）按剩余净宽判。 */
  type: string;
}

function openingRect(wall: ResolvedWall, opening: { id: string; x: number; z: number; width: number }): OpeningRect {
  const dx = wall.x2 - wall.x1;
  const dz = wall.z2 - wall.z1;
  const length = Math.hypot(dx, dz) || 1;
  const tx = dx / length;
  const tz = dz / length;
  const nx = -tz;
  const nz = tx;
  const half = opening.width / 2;
  // 清宽矩形在墙厚方向的取值按宿主墙解算（2026-11-29 阶段 1，shared/wall-faces.ts）：
  // 厚度本体（旧 OPENING_DEPTH = 0.12 常量已废，阶段 1 逐值相同）。沿法向两侧各扩一个
  // 厚度——face:* 线别下墙盒偏移 centerOffset ∈ [−t/2, +t/2]，±t 的对称窗仍完整覆盖
  // 墙盒 + 门套塞口余量，无需按侧偏移。
  const { thickness: depth, centerOffset } = wallFaces(wall);
  const vertical = Math.abs(dz) > Math.abs(dx);
  const normalSign = vertical ? Math.sign(nx) : Math.sign(nz);
  const wallCenterN = opening.x * nx + opening.z * nz + centerOffset * normalSign;
  return {
    id: opening.id,
    wallId: wall.id,
    minX: Math.min(opening.x - tx * half - nx * depth, opening.x + tx * half + nx * depth),
    maxX: Math.max(opening.x - tx * half - nx * depth, opening.x + tx * half + nx * depth),
    minZ: Math.min(opening.z - tz * half - nz * depth, opening.z + tz * half + nz * depth),
    maxZ: Math.max(opening.z - tz * half - nz * depth, opening.z + tz * half + nz * depth),
    normal: { x: nx, z: nz },
    wallMinN: wallCenterN - depth / 2,
    wallMaxN: wallCenterN + depth / 2,
    type: (opening as { type?: string }).type ?? 'door',
  };
}

export interface FurnitureOpeningsInput {
  walls: ResolvedWall[];
  furniture: BoxEntry[];
  source: string;
}

function projectBox(box: Aabb3, normal: { x: number; z: number }): { min: number; max: number } {
  const projections = [
    box.minX * normal.x + box.minZ * normal.z,
    box.minX * normal.x + box.maxZ * normal.z,
    box.maxX * normal.x + box.minZ * normal.z,
    box.maxX * normal.x + box.maxZ * normal.z,
  ];
  return { min: Math.min(...projections), max: Math.max(...projections) };
}

export function validateFurnitureOpenings(input: FurnitureOpeningsInput): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const rects: OpeningRect[] = [];
  for (const wall of input.walls) {
    for (const opening of finishedDoorOpenings(wall)) {
      if (!DOOR_OPENING_TYPES.has(opening.type)) continue;
      rects.push(openingRect(wall, opening));
    }
  }
  // 开放垭口：先收集压住洞口的家具及其沿洞口方向的占位区间，循环后按剩余净宽统判。
  const casedBlocked = new Map<OpeningRect, Array<{ entry: BoxEntry; lo: number; hi: number }>>();
  for (const entry of input.furniture) {
    const box: Aabb3 = entry.box;
    if (box.maxY <= MIN_BLOCKING_HEIGHT) continue;
    // 只挡「从地面到通行净高」这一段：吊顶上的冷凝管/灯具即使平面落在洞口中也不挡门。
    if (box.minY >= PASSAGE_CLEAR_HEIGHT) continue;
    for (const rect of rects) {
      // expanded rect 沿墙厚向外扩一个厚度，用于包容门套塞口；若家具已完全在墙盒外，
      // 它并不占用洞口清宽，不能仅因落入 expanded rect 就判挡门（2026-12-03 电器柜误报）。
      const furnitureN = projectBox(box, rect.normal);
      // 结构声明件（管井/新砌体）贴墙完成面时仍须守住洞口清宽：不能只因盒体在墙盒外
      // 就忽略其向洞口内的水平侵入。普通家具保持既有「墙盒外不挡门」口径。
      if (entry.collisionRole !== 'structural'
        && (furnitureN.max <= rect.wallMinN + EPS || furnitureN.min >= rect.wallMaxN - EPS)) continue;
      const overlapX = Math.min(box.maxX, rect.maxX) - Math.max(box.minX, rect.minX);
      const overlapZ = Math.min(box.maxZ, rect.maxZ) - Math.max(box.minZ, rect.minZ);
      if (overlapX <= EPS || overlapZ <= EPS) continue;
      if (rect.type === 'cased_opening') {
        const horizontal = Math.abs(rect.maxX - rect.minX) >= Math.abs(rect.maxZ - rect.minZ);
        const list = casedBlocked.get(rect) ?? [];
        list.push({ entry, lo: horizontal ? Math.max(box.minX, rect.minX) : Math.max(box.minZ, rect.minZ), hi: horizontal ? Math.min(box.maxX, rect.maxX) : Math.min(box.maxZ, rect.maxZ) });
        casedBlocked.set(rect, list);
        continue;
      }
      issues.push({
        level: 'error',
        code: 'pen.furniture.opening_blocked',
        entity: `${entry.entity}↔${rect.id}`,
        source: input.source,
        message: `furniture ${entry.type} blocks door opening ${rect.id} on ${rect.wallId}`,
        evidence: {
          furniture: entry.entity,
          furniture_type: entry.type,
          opening: rect.id,
          wall: rect.wallId,
          overlap_x_m: Number(overlapX.toFixed(4)),
          overlap_z_m: Number(overlapZ.toFixed(4)),
          furniture_box: box,
        },
      });
    }
  }
  for (const [rect, blocked] of casedBlocked) {
    const horizontal = Math.abs(rect.maxX - rect.minX) >= Math.abs(rect.maxZ - rect.minZ);
    const spanLo = horizontal ? rect.minX : rect.minZ;
    const spanHi = horizontal ? rect.maxX : rect.maxZ;
    const merged: Array<[number, number]> = [];
    for (const { lo, hi } of [...blocked].sort((a, b) => a.lo - b.lo)) {
      const last = merged[merged.length - 1];
      if (last && lo <= last[1] + EPS) last[1] = Math.max(last[1], hi);
      else merged.push([lo, hi]);
    }
    let free = 0;
    let cursor = spanLo;
    for (const [lo, hi] of merged) {
      free = Math.max(free, lo - cursor);
      cursor = Math.max(cursor, hi);
    }
    free = Math.max(free, spanHi - cursor);
    if (free + EPS >= CASED_OPENING_MIN_CLEAR) continue;
    for (const { entry } of blocked) {
      issues.push({
        level: 'error',
        code: 'pen.furniture.opening_blocked',
        entity: `${entry.entity}↔${rect.id}`,
        source: input.source,
        message: `furniture ${entry.type} leaves only ${free.toFixed(3)}m clear in cased opening ${rect.id} on ${rect.wallId} (min ${CASED_OPENING_MIN_CLEAR})`,
        evidence: { furniture: entry.entity, furniture_type: entry.type, opening: rect.id, wall: rect.wallId, remaining_clear_m: Number(free.toFixed(4)) },
      });
    }
  }
  return issues;
}
