import type { PlumbingPoint } from './types.js';
import { resolvePointHeight, type PointMountHost } from './point-placement.js';
import {
  resolveMultiPanelSlidingDoorAssembly,
  type MultiPanelSlidingDoorAssembly,
  type MultiPanelSlidingDoorRoom,
  type MultiPanelSlidingDoorWall,
  type WetFloorStepGeometry,
} from './render/MultiPanelSlidingDoorGeometry.js';

export interface PlumbingHeightResolution {
  dryFloorY: number;
  /** key = 多联动门 id；值是该门唯一解算出的台阶几何。 */
  steps: ReadonlyMap<string, WetFloorStepGeometry>;
  /** key = plumbing point id；value = 完成面世界标高。 */
  heights: ReadonlyMap<string, number>;
}

export interface PlumbingHeightResolutionInput {
  elements: readonly import('./types.js').SceneElement[];
  walls: ReadonlyMap<string, MultiPanelSlidingDoorWall> | Iterable<MultiPanelSlidingDoorWall>;
  rooms: readonly MultiPanelSlidingDoorRoom[];
  dryFloorY: number;
  plumbing: readonly PlumbingPoint[];
}

/**
 * 给排水点位的湿区标高只有一个解算入口。声明 height 保持“相对湿区地面”不变，
 * 世界标高 = 台阶顶面 + 声明 height；缺点位、缺高度、重复归属均抛错。
 */
export function resolvePlumbingHeightResolution(input: PlumbingHeightResolutionInput): PlumbingHeightResolution {
  const points = new Map(input.plumbing.map((point) => [point.id, point]));
  const steps = new Map<string, WetFloorStepGeometry>();
  const heights = new Map<string, number>();
  for (const element of input.elements) {
    if (element.type !== 'multi_panel_sliding_door_run' || !element.wet_floor_step) continue;
    const assembly: MultiPanelSlidingDoorAssembly = resolveMultiPanelSlidingDoorAssembly(
      element,
      input.walls,
      input.rooms,
      input.dryFloorY,
    );
    if (!assembly.step) throw new Error(`多联动推拉门 ${element.id}: 声明 wet_floor_step 但未解出台阶`);
    steps.set(element.id, assembly.step);
    for (const pointId of element.wet_floor_step.plumbing_point_ids) {
      if (heights.has(pointId)) {
        throw new Error(`给排水点位 ${pointId}: 被多个湿区台阶重复归属`);
      }
      const point = points.get(pointId);
      if (!point) throw new Error(`给排水点位 ${pointId}: wet_floor_step 引用了不存在的点位`);
      if (point.room !== element.room) {
        throw new Error(`给排水点位 ${pointId}: 房间 ${point.room} 与台阶宿主 ${element.room} 不一致`);
      }
      if (point.height === undefined || !Number.isFinite(point.height)) {
        throw new Error(`给排水点位 ${pointId}: 缺相对湿区地面的声明 height`);
      }
      heights.set(pointId, assembly.step.topY + point.height);
    }
  }
  return { dryFloorY: input.dryFloorY, steps, heights };
}

/** 渲染/MEP 共用：命中台阶成员取派生世界标高，其余点位保持既有声明/宿主顶面语义。 */
export function resolvePlumbingPointHeight(
  point: PlumbingPoint,
  resolution: PlumbingHeightResolution | undefined,
  mountHosts?: ReadonlyMap<string, PointMountHost>,
): number | undefined {
  const resolved = resolution?.heights.get(point.id);
  return resolved ?? resolvePointHeight(point, mountHosts);
}
