/**
 * 点位避让烟道井 / 包管 / 装饰罩（2026-12-05）。
 *
 * 排除体不是第二套几何：平面外框复用 point-placement.ts 的家具宿主 AABB
 * （pointMountHostBounds，旋转与 declaredFurnitureDims 同源），摆位复用
 * placement-indexes.ts → resolveFurniturePlacements 的唯一解算。竖向只读对象
 * support 与 cabinetHeight；缺声明即抛错，不默认高度、不静默漏检。
 */

import type { ElectricalLintIssue, FurnishingsYaml, FurnishingItem } from './types.js';
import {
  pointMountHostBounds,
  resolvePointPlacementInWalls,
  resolvePointHeight,
  pointPlacementIndex,
  type PointMountHost,
  type PointPlacementInput,
} from './point-placement.js';

export const DUCT_EXCLUSION_RULE_CODE = 'point_in_duct_exclusion_zone';
/** 井体、砌砖包管、装饰罩；将来过渡包管板也须加入此集合。2026-12-16 装饰罩 kitchen.hood_chimney_cover 退场后
 * 现行配置已无 duct_cover 对象，但渲染/DXF/spatial-validation/mep-lint-context 仍支持该类型（不在本集合会缩小
 * 点位避让范围），故保留 duct_cover，重新引入时仍被覆盖。 */
export const DUCT_EXCLUSION_TYPES: ReadonlySet<string> = new Set(['flue_shaft', 'masonry_wrap', 'duct_cover']);
/** 86×86mm 面板半宽 / 半高。 */
export const DUCT_PANEL_HALF_SIZE_M = 0.043;

export interface DuctExclusionVolume {
  id: string;
  type: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

function exclusionBottom(item: FurnishingItem, mountHosts: ReadonlyMap<string, PointMountHost>): number {
  const support = item.support;
  if (support?.kind === 'floor') return 0;
  if (support?.kind === 'wall') return support.bottom;
  if (support?.kind === 'furniture') {
    if (support.surface_from === 'host_top') {
      const hostId = Array.isArray(support.host) ? support.host[0] : support.host;
      const top = mountHosts.get(hostId)?.top;
      if (typeof top !== 'number') throw new Error(`duct exclusion "${item.id ?? item.type}" 的 host_top 承托面未解出`);
      return top;
    }
    if (typeof support.surface === 'number') return support.surface;
  }
  throw new Error(`duct exclusion "${item.id ?? item.type}" 的竖向支撑无法解算：只接受 floor / wall(bottom) / furniture(surface|host_top)，收到 ${JSON.stringify(support)}`);
}

/** 从已解家具宿主建排除体；声明缺失或解算失败均抛错，禁止空集合放行。 */
export function buildDuctExclusionVolumes(
  furnishings: FurnishingsYaml,
  mountHosts: ReadonlyMap<string, PointMountHost> | undefined,
): DuctExclusionVolume[] {
  const exclusions = Object.values(furnishings).flat().filter((item) => DUCT_EXCLUSION_TYPES.has(item.type));
  if (exclusions.length === 0) return [];
  if (mountHosts === undefined) throw new Error('点位避让规则要求调用方提供已解家具宿主索引（buildPlacementIndexes.mountHosts）');
  return exclusions.map((item) => {
    const host = item.id === undefined ? undefined : mountHosts.get(item.id);
    if (host === undefined) throw new Error(`duct exclusion "${item.id ?? item.type}" 未解出平面位置；不得跳过避让检查`);
    const bounds = pointMountHostBounds(host);
    if (bounds === null) throw new Error(`duct exclusion "${item.id ?? item.type}" 的家具包络无法解算（缺尺寸或旋转非 90° 整数倍）`);
    if (typeof item.cabinetHeight !== 'number' || !Number.isFinite(item.cabinetHeight) || item.cabinetHeight <= 0) {
      throw new Error(`duct exclusion "${item.id ?? item.type}" 缺少有限正数 cabinetHeight；不得默认高度`);
    }
    const minY = exclusionBottom(item, mountHosts);
    return {
      id: item.id!,
      type: item.type,
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
      minY,
      maxY: minY + item.cabinetHeight,
    };
  });
}

export interface PointDuctExclusionIssue extends ElectricalLintIssue {
  level: 'error';
  code: typeof DUCT_EXCLUSION_RULE_CODE;
  exclusionObjectId: string;
  x: number;
  z: number;
  height: number;
}

export interface PointDuctExclusionReport {
  issues: PointDuctExclusionIssue[];
  /** 排烟接口按定义位于井体/包管/罩体表面，不适用 86mm 面板规则；显式列出以便核对。 */
  ductInterfaceExemptions: Array<{ id?: string; exclusionObjectId: string }>;
}

const EPSILON = 1e-9;

function contains(outer: DuctExclusionVolume, inner: DuctExclusionVolume): boolean {
  return outer.minX <= inner.minX + EPSILON && outer.maxX >= inner.maxX - EPSILON
    && outer.minZ <= inner.minZ + EPSILON && outer.maxZ >= inner.maxZ - EPSILON
    && outer.minY <= inner.minY + EPSILON && outer.maxY >= inner.maxY - EPSILON;
}

/**
 * 所有可解平面点位共用判定。解不出平面位置的点位交给既有
 * point_placement_unresolved / 点位专项，不在这里重复报错。
 * 唯一类型豁免：type === 'duct'（排烟接口锚点）；其它类型全部按 86mm 面板检查。
 * 包管包含井体时只报最外层实际相交对象，避免同一实体空间重复计数。
 */
export function lintPointDuctExclusions(
  points: ReadonlyArray<PointPlacementInput & { height?: number; mount_height?: number; type?: string }>,
  furnishings: FurnishingsYaml,
  indexes: { pointWalls?: ReadonlyMap<string, import('./point-placement.js').PointWall>; mountHosts: ReadonlyMap<string, PointMountHost> | undefined },
): PointDuctExclusionReport {
  const volumes = buildDuctExclusionVolumes(furnishings, indexes.mountHosts);
  const report: PointDuctExclusionReport = { issues: [], ductInterfaceExemptions: [] };
  if (volumes.length === 0) return report;
  const siblings = pointPlacementIndex(points);
  for (const point of points) {
    const { placement } = resolvePointPlacementInWalls(point, indexes.pointWalls, indexes.mountHosts, siblings);
    const height = resolvePointHeight(point, indexes.mountHosts);
    if (placement === null || typeof height !== 'number' || !Number.isFinite(height)) continue;
    const hits = volumes.filter((volume) => {
      const panelMinX = placement.x - DUCT_PANEL_HALF_SIZE_M;
      const panelMaxX = placement.x + DUCT_PANEL_HALF_SIZE_M;
      const panelMinZ = placement.z - DUCT_PANEL_HALF_SIZE_M;
      const panelMaxZ = placement.z + DUCT_PANEL_HALF_SIZE_M;
      const planarHit = panelMaxX >= volume.minX && panelMinX <= volume.maxX
        && panelMaxZ >= volume.minZ && panelMinZ <= volume.maxZ;
      const heightHit = height + DUCT_PANEL_HALF_SIZE_M >= volume.minY
        && height - DUCT_PANEL_HALF_SIZE_M <= volume.maxY;
      return planarHit && heightHit;
    });
    const outermostHits = hits.filter((hit) => !hits.some((other) => other.id !== hit.id && contains(other, hit)));
    for (const volume of outermostHits) {
      if (point.type === 'duct') {
        report.ductInterfaceExemptions.push({ id: point.id, exclusionObjectId: volume.id });
        continue;
      }
      report.issues.push({
        level: 'error',
        code: DUCT_EXCLUSION_RULE_CODE,
        id: point.id,
        exclusionObjectId: volume.id,
        x: placement.x,
        z: placement.z,
        height,
        message: `Point ${point.id ?? '(无 id)'} at (${placement.x.toFixed(3)}, ${placement.z.toFixed(3)}) h=${height.toFixed(3)}m intersects duct exclusion ${volume.id} (${volume.type}); 86mm panel / ±43mm height envelope must stay outside (only type=duct exhaust interfaces are exempt because they are defined on the shaft/cover surface)`,
      });
    }
  }
  return report;
}
