import * as THREE from 'three';
import type { ResolvedRoom, SceneElement, WallSide } from '../types.js';
import { centerOffsetVector, faceDistance, wallFaces, wallSegmentAxis } from '../wall-faces.js';
import { wallSourceSegments } from '../wall-segments.js';
import { sourceWallIdOf } from '../package-scope.js';
import { doorLeafSize, finishedDoorCut, openingAlongWall } from '../door-swing.js';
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
  /**
   * door_infill 不是独立元素：声明住在宿主墙洞口的 door_leaf_*（成品门扇小于毛坯洞口），
   * targetId 是洞口 id。拆改层按声明与 finishedDoorCut 自建幽灵体，不克隆正常场景网格。
   */
  targetType: 'wall' | 'wall_fill' | 'pipe_box' | 'pipe_box_niche' | 'surface_strip' | 'railing_run' | 'demo_door' | 'demo_railing' | 'door_infill';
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
      if (!element.demolish) {
        // 成品门小于毛坯洞口 → 3D 墙体按 finishedDoorCut 补实，拆改层按「改造」显形。
        // 幽灵体由声明自建，不再依赖正常场景里的 door_infill mesh（2026-12-06 业主裁定）。
        for (const opening of element.openings ?? []) {
          const leaf = doorLeafSize(opening);
          if (opening.type !== 'door' || !(leaf.infillHeader || leaf.infillSide)) continue;
          // 房间归属跟门走（opening.room 是门扇朝向的房间）；没有 room 的洞口才退回宿主墙的第一个房间。
          // 宿主墙常是两间房的界墙（过道 / 房间），按墙取会把回填记到隔壁。
          const roomId = opening.room ?? wallRoomId(element);
          specs.push({
            id: `${opening.id}:infill:modify`,
            action: 'modify',
            targetType: 'door_infill',
            targetId: opening.id,
            ...(roomId ? { roomId } : {}),
          });
        }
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
      // 正常视图已有墙锚实体；本层仍出橙色幽灵体供拆改检视，无墙锚盒只在本层出现。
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
    // door_infill 的声明住在宿主墙洞口上：按洞口 id 找宿主墙，找不到同样进 missing。
    const target = spec.targetType === 'door_infill'
      ? options.elements.find((element): element is Extract<SceneElement, { type: 'wall' }> => element.type === 'wall'
        && (element.openings ?? []).some((opening) => opening.id === spec.targetId))
      : options.elements.find((element) => element.id === spec.targetId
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

    // 门洞回填：按声明自建「毛坯洞口 − 成品门框外沿切口」的幽灵体。
    // 门头一块 + 锁侧一块，厚度取宿主墙；位置只认 wall-faces 的墙盒中心解算。
    if (spec.targetType === 'door_infill') {
      if (target.type !== 'wall') {
        missing.push(`${spec.id}: host wall for opening ${spec.targetId} not found`);
        continue;
      }
      const opening = (target.openings ?? []).find((candidate) => candidate.id === spec.targetId);
      if (!opening) {
        missing.push(`${spec.id}: opening ${spec.targetId} not found on host wall`);
        continue;
      }
      const segments = wallSourceSegments(target);
      const source = segments.find((candidate) => {
        const dx = candidate.x2 - candidate.x1;
        const dz = candidate.z2 - candidate.z1;
        const len = Math.hypot(dx, dz) || 1;
        return Math.abs((opening.x - candidate.x1) * dz - (opening.z - candidate.z1) * dx) < 0.01 * len;
      }) ?? segments[0];
      const cut = finishedDoorCut(source, opening);
      const along = openingAlongWall(source, opening);
      if (!cut || !along) {
        missing.push(`${spec.id}: cannot resolve finished door cut on wall ${target.id}`);
        continue;
      }
      const roughFrom = along.t - opening.width / 2;
      const roughTo = along.t + opening.width / 2;
      const bottom = opening.sill ?? 0;
      const roughTop = bottom + opening.height;
      const faces = wallFaces(target);
      const shift = centerOffsetVector(target);
      const wallRotation = Math.atan2(along.uz, along.ux);
      let built = 0;
      const addGhostBox = (from: number, to: number, low: number, high: number, part: 'header' | 'side') => {
        const width = to - from;
        const height = high - low;
        if (width <= 1e-9 || height <= 1e-9) return;
        const centerT = (from + to) / 2;
        const mesh = makeGhostMesh(new THREE.BoxGeometry(width, height, faces.thickness), spec);
        mesh.position.set(
          source.x1 + along.ux * centerT + shift.x,
          (low + high) / 2,
          source.z1 + along.uz * centerT + shift.z,
        );
        mesh.rotation.y = wallRotation;
        mesh.userData.infillPart = part;
        options.root.add(mesh);
        built++;
      };
      addGhostBox(roughFrom, roughTo, cut.top, roughTop, 'header');
      if (cut.from - roughFrom > 1e-9) addGhostBox(roughFrom, cut.from, bottom, cut.top, 'side');
      else if (roughTo - cut.to > 1e-9) addGhostBox(cut.to, roughTo, bottom, cut.top, 'side');
      if (built === 0) {
        missing.push(`${spec.id}: finished door cut leaves no infill region for ${spec.targetId}`);
        continue;
      }
      // 一扇门的门头 + 锁侧回填是同一处改造，不按分块数计。
      counts.modify++;
      continue;
    }

    // 包管盒：0.20×0.20 幽灵体，中心落在立管锚点上，底→顶按声明高度。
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
      let width = target.width;
      if (wallAnchored) {
        if (!options.pointWalls) {
          missing.push(`${spec.id}: pipe_box ${target.id} 声明墙锚/niche，但缺少 pointWalls 解算上下文`);
          continue;
        }
        try {
          const geometry = pipeBoxWallGeometry(target, options.pointWalls);
          if (!geometry) throw new Error(`包管 ${target.id}: 墙锚要求完整 wall/wall_side/along_start`);
          center = geometry.center;
          rotationY = geometry.rotationY;
          // 可见砌体柱总宽（column_width ?? width）；无柱时仍等于本体宽。
          width = geometry.width;
        } catch (error) {
          missing.push(`${spec.id}: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
      }
      const height = target.top - target.bottom;
      const mesh = makeGhostMesh(new THREE.BoxGeometry(width, height, target.depth), spec);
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
    // 栏杆、新砌墙都按一处活计 / 一面墙计 1，不按面板数计；门洞回填已在上方按门计 1。
    // 找平与表面剥离仍沿用既有按源 mesh 计的口径。
    if (target.type === 'railing_run' || target.type === 'wall') {
      counts[spec.action]++;
    } else {
      counts[spec.action] += sources.length;
    }
  }

  return { counts, missing, notes };
}
