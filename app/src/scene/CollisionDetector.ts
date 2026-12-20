import type { WallSegment, ResolvedOpening, Vec3 } from '@shared/types';
import { centerOffsetVector, wallFaces } from '@shared/wall-faces';
import { doorLeafSpan } from '@shared/door-swing';

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const PLAYER_RADIUS = 0.3;

export class CollisionDetector {
  private walls: AABB[] = [];

  constructor(walls: WallSegment[] = []) {
    this.walls = this.buildWallAABBs(walls);
  }

  setWalls(walls: WallSegment[]): void {
    this.walls = this.buildWallAABBs(walls);
  }

  private buildWallAABBs(walls: WallSegment[]): AABB[] {
    const result: AABB[] = [];

    for (const w of walls) {
      const dx = w.x2 - w.x1;
      const dz = w.z2 - w.z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.001) continue;

      const ux = dx / len;
      const uz = dz / len;
      const doors = (w.openings ?? []).filter(o => o.type === 'door' || o.type === 'cased_opening' || o.type === 'sliding_door' || o.type === 'pocket_door');

      const isHorizontal = Math.abs(ux) > Math.abs(uz);
      const gaps = doors
        .map(o => {
          const t = (o.x - w.x1) * ux + (o.z - w.z1) * uz;
          // 成品门小于毛坯洞口（有侧边回填）时缺口收到门扇范围：侧边回填是墙、锁侧框内移到门扇远边，
          // 再按毛坯洞宽放行就会走进回填与门框里。范围与 3D 门板 / 门框同取 doorLeafSpan（2026-12-06）。
          const leaf = o.type === 'door' ? doorLeafSpan(w, o) : null;
          if (leaf) return { min: Math.min(leaf.hingeT, leaf.latchT), max: Math.max(leaf.hingeT, leaf.latchT) };
          return { min: t - o.width / 2, max: t + o.width / 2 };
        })
        .sort((a, b) => a.min - b.min);

      // 墙厚按墙声明解算（2026-11-29 阶段 1，shared/wall-faces.ts）：缺声明 fail-closed
      // 抛错，不再有全局 WALL_THICKNESS 兜底。face:* 线别下墙盒中心随声明面平移
      // （centerOffsetVector；centerline 时为 0，阶段 1 行为不变）。
      const halfT = wallFaces(w).thickness / 2;
      const shift = centerOffsetVector(w);
      // 端点扩张只为封转角：端点有共线续墙时不扩张——续墙自带厚度封口，
      // 再扩张会吃掉两段墙之间整段门洞（如生活阳台门墙整段是洞口、两侧续墙
      // 各扩张半墙厚，820 洞口只剩 620，胶囊直径 600 实际走不进去，2026-12-20）。
      const collinearAt = (px: number, pz: number) => walls.some(other => {
        if (other === w) return false;
        const odx = other.x2 - other.x1;
        const odz = other.z2 - other.z1;
        const olen = Math.hypot(odx, odz);
        if (olen < 0.001) return false;
        const parallel = Math.abs((odx / olen) * uz - (odz / olen) * ux) < 1e-6;
        const touches = Math.hypot(other.x1 - px, other.z1 - pz) < 1e-6
          || Math.hypot(other.x2 - px, other.z2 - pz) < 1e-6;
        return parallel && touches;
      });
      const expandStart = !collinearAt(w.x1, w.z1);
      const expandEnd = !collinearAt(w.x2, w.z2);
      for (const seg of this.splitRange(0, len, gaps)) {
        const atWallStart = seg.min < 1e-6;
        const atWallEnd = seg.max > len - 1e-6;
        const effMin = seg.min - (atWallStart && expandStart ? halfT : 0);
        const effMax = seg.max + (atWallEnd && expandEnd ? halfT : 0);
        const sx1 = w.x1 + ux * effMin + shift.x;
        const sz1 = w.z1 + uz * effMin + shift.z;
        const sx2 = w.x1 + ux * effMax + shift.x;
        const sz2 = w.z1 + uz * effMax + shift.z;
        const cx = (sx1 + sx2) / 2;
        const cz = (sz1 + sz2) / 2;
        const segLen = Math.hypot(sx2 - sx1, sz2 - sz1);
        if (segLen < 0.01) continue;

        if (isHorizontal) {
          result.push({
            minX: Math.min(sx1, sx2),
            maxX: Math.max(sx1, sx2),
            minZ: cz - halfT,
            maxZ: cz + halfT,
          });
        } else {
          result.push({
            minX: cx - halfT,
            maxX: cx + halfT,
            minZ: Math.min(sz1, sz2),
            maxZ: Math.max(sz1, sz2),
          });
        }
      }
    }

    return result;
  }

  private splitRange(min: number, max: number, gaps: Array<{ min: number; max: number }>): Array<{ min: number; max: number }> {
    const segments: Array<{ min: number; max: number }> = [];
    let cursor = min;
    for (const gap of gaps) {
      const gapStart = Math.max(cursor, Math.min(gap.min, max));
      const gapEnd = Math.min(max, Math.max(gap.max, cursor));
      if (gapStart > cursor) {
        segments.push({ min: cursor, max: gapStart });
      }
      cursor = Math.max(cursor, gapEnd);
    }
    if (cursor < max) {
      segments.push({ min: cursor, max });
    }
    return segments;
  }

  tryMove(from: Vec3, desired: Vec3): Vec3 {
    if (!this.collidesAt(desired.x, desired.z)) {
      return { x: desired.x, y: desired.y, z: desired.z };
    }

    if (!this.collidesAt(desired.x, from.z)) {
      return { x: desired.x, y: desired.y, z: from.z };
    }

    if (!this.collidesAt(from.x, desired.z)) {
      return { x: from.x, y: desired.y, z: desired.z };
    }

    return { x: from.x, y: desired.y, z: from.z };
  }

  private collidesAt(x: number, z: number): boolean {
    for (const wall of this.walls) {
      if (this.capsuleOverlapsAABB(x, z, wall)) {
        return true;
      }
    }
    return false;
  }

  private capsuleOverlapsAABB(cx: number, cz: number, aabb: AABB): boolean {
    const closestX = Math.max(aabb.minX, Math.min(cx, aabb.maxX));
    const closestZ = Math.max(aabb.minZ, Math.min(cz, aabb.maxZ));
    const dx = cx - closestX;
    const dz = cz - closestZ;
    return dx * dx + dz * dz <= PLAYER_RADIUS * PLAYER_RADIUS;
  }

  getWalls(): AABB[] {
    return [...this.walls];
  }
}
