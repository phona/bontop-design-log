import * as THREE from 'three';
import type { ResolvedRoom, SceneElement, WallSide } from '../types.js';
import { centerOffsetVector, faceDistance, wallFaces, wallSegmentAxis } from '../wall-faces.js';
import { wallSourceSegments } from '../wall-segments.js';
import { sourceWallIdOf } from '../package-scope.js';
import { createLineMesh, setSceneObjectMetadata } from '../three-scene-geometry.js';
import type { PointWall } from '../point-placement.js';
import { pipeBoxNicheGeometry, pipeBoxWallGeometry, type MultiPanelSlidingDoorRunElement, type ShowerNichePlumbingPoint } from './PipeBoxNicheGeometry.js';

/** 拆改检视层的动作语义：拆除、改造/找平、新砌。 */
export type RenovationAction = 'demolish' | 'modify' | 'new';

/**
 * 拆改检视层的中间规格。后续若新增局部拆改区域，只需把声明数据转换成同一规格，
 * 不需要改渲染器或页面写入逻辑。
 */
export interface RenovationInspectionSpec {
  id: string;
  action: RenovationAction;
  targetType: 'wall' | 'wall_fill' | 'pipe_box' | 'pipe_box_niche' | 'surface_strip' | 'railing_run' | 'demo_door' | 'demo_railing';
  targetId: string;
  roomId?: string;
  status?: string;
  /** surface_strip 的面：'wall' 按命名墙出板，'ceiling' 克隆房间顶板。 */
  surface?: 'wall' | 'ceiling';
  /** 克隆源是单面平片（如顶板）时用双面材质，否则从下往上看不见。 */
  side?: 'double';
}

export interface RenovationInspectionBuildResult {
  counts: Record<RenovationAction, number>;
  /** 应有几何但没画出来的项（缺立管锚点、缺宿主墙/房间等）：调用方进 report.unsupported，fail-closed。 */
  missing: string[];
  /** 声明性记录：本就无几何可画的项（原始门体 / 未建模栏杆），只有声明 + note；
   * 不进 report.unsupported——否则 verify-spatial 会把"设计如此"当成运行期错误永久报红。 */
  notes: string[];
}

const ACTION_COLOR: Record<RenovationAction, number> = {
  demolish: 0xe45756,
  modify: 0xf2a541,
  new: 0x4c78a8,
};

const ACTION_OPACITY: Record<RenovationAction, number> = {
  demolish: 0.55,
  modify: 0.55,
  new: 0.55,
};

const ACTION_TYPE: Record<RenovationAction, string> = {
  demolish: 'demolition_region',
  modify: 'renovation_region',
  new: 'new_partition_region',
};

function wallRoomId(wall: Extract<SceneElement, { type: 'wall' }>): string | undefined {
  return wall.rooms?.[0];
}

/**
 * 从现有模型声明派生拆改检视规格。demolish 优先于 new_partition：
 * w_st_partition 同时带两种语义时只按拆除显示，避免同墙双色。
 */
export function deriveRenovationInspectionSpecs(elements: readonly SceneElement[]): RenovationInspectionSpec[] {
  const specs: RenovationInspectionSpec[] = [];
  for (const element of elements) {
    if (element.type === 'wall') {
      if (element.demolish) {
        specs.push({
          id: `${element.id}:demolition`,
          action: 'demolish',
          targetType: 'wall',
          targetId: element.id,
          ...(wallRoomId(element) ? { roomId: wallRoomId(element) } : {}),
          ...(element.structure_status ? { status: element.structure_status } : {}),
        });
      } else if (element.structure === 'new_partition') {
        specs.push({
          id: `${element.id}:new-partition`,
          action: 'new',
          targetType: 'wall',
          targetId: element.id,
          ...(wallRoomId(element) ? { roomId: wallRoomId(element) } : {}),
          ...(element.structure_status ? { status: element.structure_status } : {}),
        });
      }
    } else if (element.type === 'wall_fill') {
      specs.push({
        id: `${element.id}:modify`,
        action: 'modify',
        targetType: 'wall_fill',
        targetId: element.id,
        roomId: element.room,
        ...(element.status ? { status: element.status } : {}),
      });
    } else if (element.type === 'pipe_box') {
      // 包管盒不渲染（立管位是推断）：层里现建幽灵体，位置取立管锚点（见 build）。
      specs.push({
        id: `${element.id}:modify`,
        action: 'modify',
        targetType: 'pipe_box',
        targetId: element.id,
        roomId: element.room,
        ...(element.status ? { status: element.status } : {}),
      });
    } else if (element.type === 'surface_strip') {
      specs.push({
        id: `${element.id}:modify`,
        action: 'modify',
        targetType: 'surface_strip',
        targetId: element.id,
        roomId: element.room,
        surface: element.surface,
        ...(element.surface === 'ceiling' ? { side: 'double' as const } : {}),
        ...(element.status ? { status: element.status } : {}),
      });
    } else if (element.type === 'demo_door' || element.type === 'demo_railing') {
      // 注意：已建模的 railing_run 不自动染红（2026-12-05 用户定：生活阳台
      // vrv_nw_railing 与入户花园 entry_garden_nw_railing 两处栏杆不拆）。
      // 栏杆拆除须由 demo_railing 显式声明，不得按类型批量染红。
      // 原始门体 / 未建模栏杆：只有声明 + note，无几何——build 里进 missing，不编坐标。
      specs.push({
        id: `${element.id}:demolition`,
        action: 'demolish',
        targetType: element.type,
        targetId: element.id,
        ...(element.room ? { roomId: element.room } : {}),
        ...(element.status ? { status: element.status } : {}),
      });
    }
  }
  return specs;
}

/** 检视层 mesh 的统一标注：默认隐藏、只读叠加、按 action 上色。 */
function tagInspectionMesh(mesh: THREE.Mesh, spec: RenovationInspectionSpec): void {
  const opacity = ACTION_OPACITY[spec.action];
  mesh.visible = false;
  mesh.renderOrder = 0;
  setSceneObjectMetadata(mesh, ACTION_TYPE[spec.action], spec.id);
  mesh.userData.inspectionLayer = 'demolition-renovation';
  mesh.userData.inspectionVisibleOnly = true;
  mesh.userData.inspectionOpacity = opacity;
  mesh.userData.inspectionInitial = {
    visible: false,
    opacity,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    renderOrder: 0,
  };
  mesh.userData.renovationAction = spec.action;
  mesh.userData.sourceObjectId = spec.targetId;
  mesh.userData.targetType = spec.targetType;
  if (spec.roomId) mesh.userData.roomId = spec.roomId;
  if (spec.status) mesh.userData.renovationStatus = spec.status;
}

function makeInspectionMesh(source: THREE.Mesh, spec: RenovationInspectionSpec): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({
    color: ACTION_COLOR[spec.action],
    transparent: true,
    opacity: ACTION_OPACITY[spec.action],
    depthTest: false,
    depthWrite: false,
    ...(spec.side === 'double' ? { side: THREE.DoubleSide } : {}),
  });
  const mesh = new THREE.Mesh(source.geometry, material);
  if (source.position && typeof source.position.copy === 'function') mesh.position.copy(source.position);
  if (source.quaternion && typeof source.quaternion.copy === 'function') mesh.quaternion.copy(source.quaternion);
  if (source.scale && typeof source.scale.copy === 'function') mesh.scale.copy(source.scale);
  tagInspectionMesh(mesh, spec);
  return mesh;
}

/** 现建的幽灵体（无源 mesh 可克隆时用，如包管盒、墙面剥离板）。 */
function makeGhostMesh(geometry: THREE.BufferGeometry, spec: RenovationInspectionSpec, side?: THREE.Side): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({
    color: ACTION_COLOR[spec.action],
    transparent: true,
    opacity: ACTION_OPACITY[spec.action],
    depthTest: false,
    depthWrite: false,
    ...(side !== undefined ? { side } : {}),
  });
  const mesh = new THREE.Mesh(geometry, material);
  tagInspectionMesh(mesh, spec);
  return mesh;
}

function sourceMeshesForSpec(
  sourceRoot: THREE.Group,
  spec: RenovationInspectionSpec,
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  sourceRoot.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const objectId = String(object.userData?.objectId ?? '');
    if (spec.targetType === 'wall') {
      if (object.userData?.type === 'wall' && sourceWallIdOf(objectId) === spec.targetId) meshes.push(object);
    } else if (object.userData?.type === 'wall_fill'
      && (objectId === spec.targetId || objectId.startsWith(`${spec.targetId}:`))) {
      meshes.push(object);
    } else if (spec.targetType === 'railing_run'
      && object.userData?.type === 'railing_run'
      && (objectId === spec.targetId || objectId.startsWith(`${spec.targetId}:`))) {
      meshes.push(object);
    } else if (spec.targetType === 'surface_strip' && spec.surface === 'ceiling'
      && object.userData?.type === 'ceiling' && objectId === `ceiling:${spec.roomId}`) {
      meshes.push(object);
    }
  });
  return meshes;
}

/**
 * 构建拆改检视层。目标 root 必须是 viewOnlyRoot：正常实体、碰撞、DXF、算量都不消费本层。
 */
export function buildRenovationInspectionOverlays(options: {
  root: THREE.Group;
  sourceRoot: THREE.Group;
  elements: readonly SceneElement[];
  specs?: readonly RenovationInspectionSpec[];
  wallHeights?: ReadonlyMap<string | undefined, number>;
  /** 排水立管锚点（id → 平面坐标）：包管幽灵体的唯一位置来源；缺失时进 missing，不编坐标。 */
  risers?: ReadonlyMap<string, { x: number; z: number }>;
  /** 墙锚包管/壁龛的完成面解算上下文；由 shared/placement-indexes.ts 单一产地构造。 */
  pointWalls?: ReadonlyMap<string, PointWall>;
  /** 花洒冷热水口与 interface；壁龛南边只认冷热水口中点。 */
  plumbing?: readonly ShowerNichePlumbingPoint[];
  /** 房间（中心点用于判定墙面朝向；顶板克隆不依赖本项）。 */
  rooms?: readonly ResolvedRoom[];
}): RenovationInspectionBuildResult {
  const specs = options.specs ?? deriveRenovationInspectionSpecs(options.elements);
  const counts: Record<RenovationAction, number> = { demolish: 0, modify: 0, new: 0 };
  const missing: string[] = [];
  const notes: string[] = [];

  for (const spec of specs) {
    const target = options.elements.find((element) => element.id === spec.targetId
      && element.type === spec.targetType);
    if (!target) {
      missing.push(`${spec.id}: target ${spec.targetType} ${spec.targetId} not found`);
      continue;
    }

    // 无几何可挂的待拆项：只有声明 + note，几何记进 notes（声明性记录），不编坐标、
    // 不进 missing——missing 是 fail-closed 通道，设计如此的无几何项进那里会永久报红。
    if (target.type === 'demo_door' || target.type === 'demo_railing') {
      notes.push(`${spec.id}: ${target.type} ${target.id} has no modeled geometry (original leaf / railing not in the model); scope is recorded in the declaration only`);
      continue;
    }

    // 包管盒：无墙锚时保持立管锚点幽灵体；有墙锚（含 niche）时改由墙脸 + along_start
    // 派生，南端 = along_start + width。壁龛只在本检视层随包管出现，正常视图/出图不消费。
    if (target.type === 'pipe_box') {
      const riser = options.risers?.get(target.riser);
      if (!riser) {
        missing.push(`${spec.id}: no riser anchor ${target.riser} for pipe_box ${target.id} (pass plumbing drain_riser points)`);
        continue;
      }
      const wallAnchored = target.niche !== undefined
        || target.wall !== undefined || target.wall_side !== undefined || target.along_start !== undefined;
      let center = riser;
      let rotationY = 0;
      if (wallAnchored) {
        if (!options.pointWalls) {
          missing.push(`${spec.id}: pipe_box ${target.id} 声明墙锚/niche，但缺少 pointWalls 解算上下文`);
          continue;
        }
        try {
          const geometry = pipeBoxWallGeometry(target, options.pointWalls);
          if (!geometry) throw new Error(`包管 ${target.id}: niche 要求完整墙锚`);
          center = geometry.center;
          rotationY = geometry.rotationY;
        } catch (error) {
          missing.push(`${spec.id}: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
      }
      const height = target.top - target.bottom;
      const mesh = makeGhostMesh(new THREE.BoxGeometry(target.width, height, target.depth), spec);
      mesh.position.set(center.x, target.bottom + height / 2, center.z);
      mesh.rotation.y = rotationY;
      options.root.add(mesh);
      counts.modify++;

      if (target.niche) {
        const nicheSpec: RenovationInspectionSpec = {
          ...spec,
          id: `${target.id}:niche`,
          targetType: 'pipe_box_niche',
          targetId: `${target.id}:niche`,
        };
        if (!options.pointWalls || !options.plumbing) {
          missing.push(`${nicheSpec.id}: 缺少 pointWalls 或花洒冷热水口，无法解算壁龛沿墙边`);
          continue;
        }
        try {
          const geometry = pipeBoxNicheGeometry(
            target,
            options.plumbing,
            options.pointWalls,
            options.elements.filter((candidate): candidate is MultiPanelSlidingDoorRunElement => candidate.type === 'multi_panel_sliding_door_run'),
          );
          const nicheMesh = makeGhostMesh(new THREE.BoxGeometry(geometry.width, geometry.height, geometry.depth), nicheSpec);
          nicheMesh.position.set(geometry.center.x, geometry.bottom + geometry.height / 2, geometry.center.z);
          nicheMesh.rotation.y = geometry.rotationY;
          nicheMesh.userData.hostObjectId = target.id;
          options.root.add(nicheMesh);
          counts.modify++;
          // 两层壁龛加一块隔板幽灵板，让「两层」在检视层里读得出来；隔板厚是声明值，不 infer。
          if (geometry.shelfThickness !== null) {
            const shelfY = geometry.bottom + geometry.layerHeights[0] + geometry.shelfThickness / 2;
            const shelfMesh = makeGhostMesh(new THREE.BoxGeometry(geometry.width, geometry.shelfThickness, geometry.depth), nicheSpec);
            shelfMesh.name = `${nicheSpec.id}:shelf`;
            shelfMesh.position.set(geometry.center.x, shelfY, geometry.center.z);
            shelfMesh.rotation.y = geometry.rotationY;
            shelfMesh.userData.hostObjectId = target.id;
            options.root.add(shelfMesh);
          }
        } catch (error) {
          missing.push(`${nicheSpec.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      continue;
    }

    // 表面剥离（墙面）：在命名墙的房间侧贴一层 10mm 幽灵板，高度按声明（缺省取各墙自身高度）。
    if (target.type === 'surface_strip' && target.surface === 'wall') {
      const room = options.rooms?.find((candidate) => candidate.id === target.room);
      if (!room) {
        missing.push(`${spec.id}: unknown room ${target.room} for surface_strip ${target.id}`);
        continue;
      }
      if (!Number.isFinite(room.x) || !Number.isFinite(room.z)) {
        missing.push(`${spec.id}: room ${target.room} has no resolved centre (x/z), cannot face the plate`);
        continue;
      }
      let built = 0;
      for (const wallId of target.walls ?? []) {
        const wall = options.elements.find((candidate): candidate is Extract<SceneElement, { type: 'wall' }> => candidate.type === 'wall' && candidate.id === wallId);
        if (!wall) {
          missing.push(`${spec.id}: unknown wall ${wallId} for surface_strip ${target.id}`);
          continue;
        }
        const height = options.wallHeights?.get(wall.id) ?? 3.0;
        const bottom = target.bottom ?? 0;
        const top = target.top ?? height;
        if (!(top > bottom)) {
          missing.push(`${spec.id}: top ${top} must exceed bottom ${bottom} for wall ${wallId}`);
          continue;
        }
        const material = new THREE.MeshBasicMaterial({
          color: ACTION_COLOR.modify,
          transparent: true,
          opacity: ACTION_OPACITY.modify,
          depthTest: false,
          depthWrite: false,
        });
        for (const segment of wallSourceSegments(wall)) {
          const axis = wallSegmentAxis(segment);
          if (axis === null) {
            missing.push(`${spec.id}: wall ${wallId} is not axis-aligned, cannot place a face plate`);
            continue;
          }
          const midX = (segment.x1 + segment.x2) / 2;
          const midZ = (segment.z1 + segment.z2) / 2;
          const side: WallSide = axis === 'ns'
            ? (room.x > midX ? 'east' : 'west')
            : (room.z > midZ ? 'south' : 'north');
          // 板中心落在房间侧完成面外 13mm（8mm 避让 + 5mm 半厚），不与墙面共面。
          const shift = faceDistance(wall, side, axis) + 0.013;
          const normal = axis === 'ns'
            ? { x: side === 'east' ? 1 : -1, z: 0 }
            : { x: 0, z: side === 'south' ? 1 : -1 };
          const mesh = createLineMesh({ x: segment.x1, z: segment.z1 }, { x: segment.x2, z: segment.z2 }, top - bottom, 0.01, material);
          if (!mesh) continue;
          mesh.position.x += normal.x * shift;
          mesh.position.z += normal.z * shift;
          mesh.position.y += bottom;
          tagInspectionMesh(mesh, spec);
          options.root.add(mesh);
          built++;
        }
      }
      if (built === 0) {
        missing.push(`${spec.id}: no face plate built for surface_strip ${target.id}`);
      } else {
        // 一处剥离活计 1 处，不按板数计（同一项跨多墙仍是同一处活）。
        counts.modify++;
      }
      continue;
    }

    if (spec.action === 'demolish' && target.type === 'wall') {
      const faces = wallFaces(target);
      const shift = centerOffsetVector(target);
      const height = options.wallHeights?.get(target.id) ?? 3.0;
      const material = new THREE.MeshBasicMaterial({
        color: ACTION_COLOR.demolish,
        transparent: true,
        opacity: ACTION_OPACITY.demolish,
        depthTest: false,
        depthWrite: false,
      });
      for (const segment of wallSourceSegments(target)) {
        const mesh = createLineMesh({ x: segment.x1, z: segment.z1 }, { x: segment.x2, z: segment.z2 }, height, faces.thickness, material);
        if (!mesh) continue;
        mesh.position.x += shift.x;
        mesh.position.z += shift.z;
        mesh.visible = false;
        mesh.renderOrder = 0;
        setSceneObjectMetadata(mesh, ACTION_TYPE.demolish, spec.id);
        mesh.userData.inspectionLayer = 'demolition-renovation';
        mesh.userData.inspectionVisibleOnly = true;
        mesh.userData.inspectionOpacity = ACTION_OPACITY.demolish;
        mesh.userData.inspectionInitial = {
          visible: false,
          opacity: ACTION_OPACITY.demolish,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          renderOrder: 0,
        };
        mesh.userData.renovationAction = 'demolish';
        mesh.userData.sourceObjectId = target.id;
        mesh.userData.targetType = 'wall';
        const roomId = wallRoomId(target);
        if (roomId) mesh.userData.roomId = roomId;
        if (target.structure_status) mesh.userData.renovationStatus = target.structure_status;
        options.root.add(mesh);
        counts.demolish++;
      }
      continue;
    }

    const sources = sourceMeshesForSpec(options.sourceRoot, spec);
    if (sources.length === 0) {
      missing.push(`${spec.id}: no rendered source mesh for ${spec.targetType} ${spec.targetId}`);
      continue;
    }
    for (const source of sources) {
      options.root.add(makeInspectionMesh(source, spec));
    }
    // 栏杆一处算 1 段（不按扶手段/竖杆数计，否则计数会被几十根竖杆撑爆）。
    if (target.type === 'railing_run') {
      counts[spec.action]++;
    } else {
      counts[spec.action] += sources.length;
    }
  }

  return { counts, missing, notes };
}
