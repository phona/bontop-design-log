import * as THREE from 'three';
import type { SceneElement } from '../types.js';
import { centerOffsetVector, wallFaces } from '../wall-faces.js';
import { wallSourceSegments } from '../wall-segments.js';
import { sourceWallIdOf } from '../package-scope.js';
import { createLineMesh, setSceneObjectMetadata } from '../three-scene-geometry.js';

/** 拆改检视层的动作语义：拆除、改造/找平、新砌。 */
export type RenovationAction = 'demolish' | 'modify' | 'new';

/**
 * 拆改检视层的中间规格。后续若新增局部拆改区域，只需把声明数据转换成同一规格，
 * 不需要改渲染器或页面写入逻辑。
 */
export interface RenovationInspectionSpec {
  id: string;
  action: RenovationAction;
  targetType: 'wall' | 'wall_fill';
  targetId: string;
  roomId?: string;
  status?: string;
}

export interface RenovationInspectionBuildResult {
  counts: Record<RenovationAction, number>;
  missing: string[];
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
    }
  }
  return specs;
}

function makeInspectionMesh(source: THREE.Mesh, spec: RenovationInspectionSpec): THREE.Mesh {
  const opacity = ACTION_OPACITY[spec.action];
  const material = new THREE.MeshBasicMaterial({
    color: ACTION_COLOR[spec.action],
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(source.geometry, material);
  if (source.position && typeof source.position.copy === 'function') mesh.position.copy(source.position);
  if (source.quaternion && typeof source.quaternion.copy === 'function') mesh.quaternion.copy(source.quaternion);
  if (source.scale && typeof source.scale.copy === 'function') mesh.scale.copy(source.scale);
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
}): RenovationInspectionBuildResult {
  const specs = options.specs ?? deriveRenovationInspectionSpecs(options.elements);
  const counts: Record<RenovationAction, number> = { demolish: 0, modify: 0, new: 0 };
  const missing: string[] = [];

  for (const spec of specs) {
    const target = options.elements.find((element) => element.id === spec.targetId
      && (spec.targetType === 'wall' ? element.type === 'wall' : element.type === 'wall_fill'));
    if (!target) {
      missing.push(`${spec.id}: target ${spec.targetType} ${spec.targetId} not found`);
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
      counts[spec.action]++;
    }
  }

  return { counts, missing };
}
