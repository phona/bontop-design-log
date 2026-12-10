import type { SceneElement } from '../types.js';
import { singlePocketDoorGeometry } from './SinglePocketDoorGeometry.js';
import { multiPanelSlidingDoorGeometry } from './MultiPanelSlidingDoorGeometry.js';
import { centerOffsetVector, wallFaces } from '../wall-faces.js';

export interface LayoutBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface LayoutBoundsRect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface LayoutBoundsInput {
  rooms: LayoutBoundsRect[];
  platform?: LayoutBoundsRect;
  /** 其余独立室外构件（如北平台）：同款计入俯瞰范围。 */
  platforms?: LayoutBoundsRect[];
  elements?: SceneElement[];
  glassThickness?: number;
  defaultBounds?: LayoutBounds;
}

export const DEFAULT_LAYOUT_BOUNDS: LayoutBounds = { minX: -1.6, maxX: 16.4, minZ: -2.9, maxZ: 12.0 };

export function computeLayoutBounds(input: LayoutBoundsInput): LayoutBounds {
  const rects = [...input.rooms];
  if (input.platform) rects.push(input.platform);
  rects.push(...(input.platforms ?? []));
  // 墙厚不再有全局默认（2026-11-29 阶段 1）：逐墙按声明经 shared/wall-faces.ts 解出，
  // 缺声明 fail-closed 抛错（旧 `?? 0.12` 兜底已废）。
  const glassThickness = input.glassThickness ?? 0.024;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const include = (x: number, z: number) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  };
  for (const rect of rects) {
    include(rect.x - rect.width / 2, rect.z - rect.depth / 2);
    include(rect.x + rect.width / 2, rect.z + rect.depth / 2);
  }
  const expandSegment = (x1: number, z1: number, x2: number, z2: number, halfThickness: number) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    if (length < 1e-9) return;
    const nx = (-dz / length) * halfThickness;
    const nz = (dx / length) * halfThickness;
    include(x1 + nx, z1 + nz); include(x1 - nx, z1 - nz);
    include(x2 + nx, z2 + nz); include(x2 - nx, z2 - nz);
  };
  const includePoints = (points: Array<{ x: number; z: number }>) => points.forEach((point) => include(point.x, point.z));
  for (const element of input.elements ?? []) {
    switch (element.type) {
      case 'wall': {
        // 墙盒按墙声明解算：外扩半径 = 模型线到最远面的距离（centerline = t/2，与旧全局
        // WALL_THICKNESS 口径逐值相同；face:* = t/2 + |centerOffset|），段端点随盒中心
        // 位移平移后再外扩（face:* 下墙盒整体偏移）。
        const faces = wallFaces(element);
        const shift = centerOffsetVector(element);
        const half = faces.thickness / 2 + Math.abs(faces.centerOffset);
        expandSegment(element.x1 + shift.x, element.z1 + shift.z, element.x2 + shift.x, element.z2 + shift.z, half);
        break;
      }
      case 'wall_run': {
        const faces = wallFaces(element);
        const shift = centerOffsetVector(element);
        const half = faces.thickness / 2 + Math.abs(faces.centerOffset);
        for (let i = 0; i < element.points.length - 1; i++) expandSegment(element.points[i].x + shift.x, element.points[i].z + shift.z, element.points[i + 1].x + shift.x, element.points[i + 1].z + shift.z, half);
        break;
      }
      // 面层配方（S4 下沉后不再是元素类型）：贴砖带/涂装带住在 wall.finish、防水台贴砖与
      // 飘窗涂装住在 bay_sill.finish、顶面涂装住在房间特征——它们的几何全部落在宿主
      // 墙段/构件轮廓内，bounds 由宿主承担，无需（也无法）按元素类型展开。
      case 'skirting_region':
        // 踢脚线常显条带（S5 起也下沉）：几何落在所引用墙的 along 区间内，bounds 同理由该墙线段承担。
        break;
      case 'pipe_box':
        // 包管盒不参与布局 bounds、无线段/点位：盒贴所包立管的墙角，bounds 由宿主墙承担。
        break;
      case 'surface_strip': {
        // 表面剥离：墙面按命名宿主墙外扩，顶面在房间轮廓内，bounds 由宿主承担。
        if (element.surface === 'wall') {
          for (const wallId of element.walls ?? []) {
            const host = (input.elements ?? []).find((candidate) => candidate.type === 'wall' && candidate.id === wallId);
            if (host?.type === 'wall') expandSegment(host.x1, host.z1, host.x2, host.z2, wallFaces(host).thickness / 2 + 0.02);
          }
        }
        break;
      }
      case 'demo_door':
      case 'demo_railing':
        // 待拆门体/栏杆：无自有几何，bounds 由宿主墙/栏杆承担。
        break;
      case 'wall_fill': {
        // 找平层依附宿主墙；用宿主墙整段外扩一个找平厚度，保证俯视/相机 bounds 不裁掉补层。
        const host = (input.elements ?? []).find((candidate) => candidate.type === 'wall' && candidate.id === element.wall);
        if (host?.type === 'wall') expandSegment(host.x1, host.z1, host.x2, host.z2, wallFaces(host).thickness / 2 + element.thickness);
        break;
      }
      case 'curtain_run':
      case 'shower_screen':
        for (let i = 0; i < element.points.length - 1; i++) expandSegment(element.points[i].x, element.points[i].z, element.points[i + 1].x, element.points[i + 1].z, glassThickness / 2);
        break;
      case 'floor_region':
      case 'bay_sill':
      case 'railing_run':
      case 'curtain':
      case 'sliding_door_run':
      case 'pocket_door_run':
        includePoints(element.points);
        break;
      case 'multi_panel_sliding_door_run': {
        const geometry = multiPanelSlidingDoorGeometry(element, (input.elements ?? []).filter((candidate): candidate is Extract<SceneElement, { type: 'wall' }> => candidate.type === 'wall'));
        for (const point of [
          geometry.frameBand.wetEdge.start, geometry.frameBand.wetEdge.end,
          geometry.frameBand.dryEdge.start, geometry.frameBand.dryEdge.end,
          { x: geometry.stack.minX, z: geometry.stack.minZ }, { x: geometry.stack.maxX, z: geometry.stack.maxZ },
        ]) include(point.x, point.z);
        break;
      }
      case 'single_pocket_door_run': {
        const geometry = singlePocketDoorGeometry(element);
        if (!geometry) break;
        expandSegment(geometry.leaf.x - geometry.ux * geometry.leaf.width / 2, geometry.leaf.z - geometry.uz * geometry.leaf.width / 2, geometry.leaf.x + geometry.ux * geometry.leaf.width / 2, geometry.leaf.z + geometry.uz * geometry.leaf.width / 2, geometry.leaf.thickness / 2);
        const front = geometry.casing.front;
        expandSegment(front.x - geometry.ux * front.width / 2, front.z - geometry.uz * front.width / 2, front.x + geometry.ux * front.width / 2, front.z + geometry.uz * front.width / 2, front.thickness / 2);
        for (const side of geometry.casing.sides) expandSegment(side.x - geometry.mountX * side.depth / 2, side.z - geometry.mountZ * side.depth / 2, side.x + geometry.mountX * side.depth / 2, side.z + geometry.mountZ * side.depth / 2, side.thickness / 2);
        break;
      }
      case 'frosted_privacy':
        includePoints(element.points);
        break;
      default: {
        const exhaustive: never = element;
        throw new Error(`Unknown scene element type in bounds: ${(exhaustive as { type: string }).type}`);
      }
    }
  }
  return minX === Infinity ? (input.defaultBounds ?? DEFAULT_LAYOUT_BOUNDS) : { minX, maxX, minZ, maxZ };
}
