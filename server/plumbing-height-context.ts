import type { ProjectCatalog } from './project-catalog.js';
import { mergeSceneElements, parseOverlayFiles, type OverlayConfig } from './overlay-merge.js';
import { resolvePlumbingHeightResolution, type PlumbingHeightResolution } from '../shared/plumbing-height.js';
import { FLOOR_Y } from '../shared/render/SceneBuilder.js';
import type { PlumbingPoint } from '../shared/types.js';

/**
 * CLI/服务端共用的湿区标高上下文：墙、房间、overlay 与给排水均来自同一 catalog/配置批次。
 * 不在脚本里复制台阶公式，也不把 FLOOR_Y 再写第二份。
 */
export function resolveCatalogPlumbingHeights(
  catalog: Pick<ProjectCatalog, 'getRooms' | 'getWalls'>,
  plumbing: readonly PlumbingPoint[],
  overlay?: OverlayConfig,
): PlumbingHeightResolution {
  const walls = catalog.getWalls();
  const elements = mergeSceneElements(walls, overlay ?? parseOverlayFiles());
  return resolvePlumbingHeightResolution({
    elements,
    walls,
    rooms: catalog.getRooms(),
    dryFloorY: FLOOR_Y,
    plumbing,
  });
}
