import type { WallSegment } from '@shared/types';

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
  swing?: 'north' | 'south';
  hinge?: 'start' | 'end';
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
    }
  }
  return walls;
}
