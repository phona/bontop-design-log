import type { WallSegment } from '@shared/types';
import { singlePocketDoorGeometry } from '@shared/render/SinglePocketDoorGeometry';
import { multiPanelSlidingDoorCollisionSegments, multiPanelSlidingDoorGeometry } from '@shared/render/MultiPanelSlidingDoorGeometry';

interface SceneElementLike {
  type: string;
  id: string;
  x1?: number;
  z1?: number;
  x2?: number;
  z2?: number;
  /** 墙厚与线别（2026-11-29 阶段 1）：wall/wall_run 元素随墙声明携带，碰撞 AABB 按墙解算（shared/wall-faces.ts）。 */
  thickness?: number;
  line_datum?: import('@shared/wall-faces').LineDatum;
  segments?: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  openings?: Array<{ id: string; type: string; x: number; z: number; width: number; height: number }>;
  points?: Array<{ x: number; z: number }>;
  open?: boolean;
  pocket_side?: 'start' | 'end';
  mount_side?: 'north' | 'south' | 'east' | 'west';
  leaf_thickness?: number;
  casing_depth?: number;
  height?: number;
  panels?: number;
  line_anchor?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west'; along: number };
  start_wall?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west' };
  end_wall?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west' };
  stack_side?: 'north' | 'south' | 'east' | 'west';
  frame_side?: 'north' | 'south' | 'east' | 'west';
  frame_depth?: number;
  swing?: 'north' | 'south';
  hinge?: 'start' | 'end';
  /** 待拆除墙与 SceneBuilder 同口径：不渲染，也不进入第一人称碰撞体。 */
  demolish?: boolean;
}

/**
 * 玻璃/推拉门线碰撞代理盒的厚度（米）。
 *
 * 这**不是墙厚声明**：curtain_run / sliding_door_run 不是墙（宿主墙已被 suppress、不入
 * 场景元素），它们的碰撞盒是把玻璃线当作一道实体屏障的调参量——旧实现经全局
 * WALL_THICKNESS 隐式取 0.12，2026-11-29 阶段 1 全局常量删除后在此显式声明，
 * 碰撞盒逐值不变。它不参与任何墙面/完成面解算（faceDistance 不会消费它）。
 */
const CURTAIN_COLLISION_BOX_THICKNESS = 0.12;

export function extractCollisionWalls(sceneElements: SceneElementLike[] | undefined): WallSegment[] {
  if (!sceneElements) return [];
  const walls: WallSegment[] = [];

  for (const el of sceneElements) {
    if (el.type === 'wall') {
      // 拆改墙在 SceneBuilder 中已整条跳过；碰撞必须同口径，否则会出现“看不见但撞不动”。
      if (el.demolish) continue;
      // wall 元素的 thickness/line_datum 同路拷贝（2026-11-29 阶段 1）：此前这里把
      // line_datum 整个丢掉，CollisionDetector 想按墙解算时这条链先得补齐声明。
      walls.push({
        id: el.id,
        x1: el.x1!,
        z1: el.z1!,
        x2: el.x2!,
        z2: el.z2!,
        ...(el.thickness !== undefined ? { thickness: el.thickness } : {}),
        ...(el.line_datum !== undefined ? { line_datum: el.line_datum } : {}),
        segments: el.segments,
        openings: el.openings,
      });
    } else if (el.type === 'curtain_run' && el.points && el.points.length >= 2) {
      for (let i = 0; i < el.points.length - 1; i++) {
        const a = el.points[i];
        const b = el.points[i + 1];
        walls.push({
          id: `${el.id}:col:${i}`,
          x1: a.x,
          z1: a.z,
          x2: b.x,
          z2: b.z,
          thickness: CURTAIN_COLLISION_BOX_THICKNESS,
          line_datum: 'centerline',
        });
      }
    } else if (el.type === 'wall_run' && el.points && el.points.length >= 2) {
      // 2026-08-25：wall_run 纳入碰撞（如条带洗漱区半墙，虽只有 1.05m 高但不可穿行）。
      // wall_run 是实体墙（envelope schema 必填 thickness/line_datum），随元素声明走。
      for (let i = 0; i < el.points.length - 1; i++) {
        const a = el.points[i];
        const b = el.points[i + 1];
        walls.push({
          id: `${el.id}:col:${i}`,
          x1: a.x,
          z1: a.z,
          x2: b.x,
          z2: b.z,
          ...(el.thickness !== undefined ? { thickness: el.thickness } : {}),
          ...(el.line_datum !== undefined ? { line_datum: el.line_datum } : {}),
        });
      }
    } else if ((el.type === 'sliding_door_run' || el.type === 'pocket_door_run') && el.open === false && el.points && el.points.length >= 2) {
      for (let i = 0; i < el.points.length - 1; i++) {
        const a = el.points[i];
        const b = el.points[i + 1];
        walls.push({
          id: `${el.id}:col:${i}`,
          x1: a.x,
          z1: a.z,
          x2: b.x,
          z2: b.z,
          thickness: CURTAIN_COLLISION_BOX_THICKNESS,
          line_datum: 'centerline',
        });
      }
    } else if (el.type === 'multi_panel_sliding_door_run') {
      const geometry = multiPanelSlidingDoorGeometry(
        el as unknown as import('@shared/types').SceneElement & { type: 'multi_panel_sliding_door_run' },
        sceneElements.filter((candidate) => candidate.type === 'wall'),
      );
      for (const segment of multiPanelSlidingDoorCollisionSegments(geometry, el.open ?? true, el.leaf_thickness!)) {
        walls.push({
          id: `${el.id}:col:${segment.role}`,
          x1: segment.x1,
          z1: segment.z1,
          x2: segment.x2,
          z2: segment.z2,
          thickness: segment.thickness,
          line_datum: 'centerline',
        });
      }
    } else if (el.type === 'single_pocket_door_run' && el.points && el.points.length >= 2 && el.pocket_side && el.mount_side && el.leaf_thickness && el.casing_depth) {
      const geometry = singlePocketDoorGeometry(el as unknown as import('@shared/types').SceneElement & { type: 'single_pocket_door_run' });
      if (!geometry) continue;
      walls.push({
        id: `${el.id}:col:leaf`,
        x1: geometry.leaf.x - geometry.ux * geometry.leaf.width / 2,
        z1: geometry.leaf.z - geometry.uz * geometry.leaf.width / 2,
        x2: geometry.leaf.x + geometry.ux * geometry.leaf.width / 2,
        z2: geometry.leaf.z + geometry.uz * geometry.leaf.width / 2,
        thickness: geometry.leaf.thickness,
        line_datum: 'centerline',
      });
      const front = geometry.casing.front;
      walls.push({
        id: `${el.id}:col:casing-front`,
        x1: front.x - geometry.ux * front.width / 2,
        z1: front.z - geometry.uz * front.width / 2,
        x2: front.x + geometry.ux * front.width / 2,
        z2: front.z + geometry.uz * front.width / 2,
        thickness: front.thickness,
        line_datum: 'centerline',
      });
      geometry.casing.sides.forEach((side, index) => walls.push({
        id: `${el.id}:col:casing-side:${index}`,
        x1: side.x - geometry.mountX * side.depth / 2,
        z1: side.z - geometry.mountZ * side.depth / 2,
        x2: side.x + geometry.mountX * side.depth / 2,
        z2: side.z + geometry.mountZ * side.depth / 2,
        thickness: side.thickness,
        line_datum: 'centerline',
      }));
    }
  }
  return walls;
}
