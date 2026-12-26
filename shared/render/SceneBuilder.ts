import * as THREE from 'three';
import type { CurtainPoint, ElectricalPoint, FurnishingsYaml, HvacDiagram, LightingRenderConfig, PlumbingPoint, ProjectRenderFactsProjection, RenderLightingFixture, ResolvedOpening, ResolvedRoom, SceneElement, SillPaintBand, SillTileBand, WallPaintBand, WallSegment, WallTileBand, RoomObject, WallSide } from '../types.js';
import { CONDENSATE_CHAIN_FURNITURE_TYPES } from '../types.js';
import { buildInfrastructure } from './InfrastructureBuilder.js';
import { type PointMountHost, type PointWall } from '../point-placement.js';
import { DOOR_FRAME_THICK, doorInwardNormal, doorLeafSize, doorLeafSpan, finishedDoorOpenings, foldingDoorLeafWidths, openingAlongWall, openingSourceSegment } from '../door-swing.js';
import { buildPlacementIndexes } from '../placement-indexes.js';
import { buildLightingFixtures } from './LightingFixtureBuilder.js';
import { type HvacBuilderSources } from './HvacBuilder.js';
import { buildHvacGeometry, type HvacEntityIndex } from './HvacGeometryBuilder.js';
import { buildCeilingZone, type CeilingZoneSpec } from './CeilingZoneBuilder.js';
import { materializeCeilingBays } from '../ceiling-bay.js';
import type { CeilingZone } from '../types.js';
import {
  buildCondensateAcOutlet,
  buildCondensateServiceChase,
  buildCondensateWardrobeEntry,
  buildFurnishingModel,
  type FurnishingCeilingContext,
} from './FixtureFactory.js';
import { computeWallFaceSpans, createLineMesh, createPolygonGeometry, setSceneObjectMetadata, splitSegmentByOpenings, wallFaceSlots } from '../three-scene-geometry.js';
import { clipAlongSpan, pointAlongPolyline, polylineLength, wallFaceOffset } from '../wall-segments.js';
import { scalePlaneUvToMeters } from './uv-utils.js';
import { curtainRibbonShape, curtainShape, gatheredCurtainSegments, offsetCurtainPointsInterior, roundedShape } from './CurtainGeometry.js';
import { buildBaySillGeometry } from './BaySillGeometry.js';
import { singlePocketDoorGeometry } from './SinglePocketDoorGeometry.js';
import { resolveMultiPanelSlidingDoorAssembly, type MultiPanelSlidingDoorAssembly, type MultiPanelSlidingDoorElement, type MultiPanelSlidingDoorGeometry, type MultiPanelSlidingDoorRoom, type MultiPanelSlidingDoorWall } from './MultiPanelSlidingDoorGeometry.js';
import { computePaintSillScope } from '../paint-sill-scope.js';
import { buildRailingGeometry } from './RailingGeometryBuilder.js';
import { computePaintScope, type PaintWallInput, type PaintWindowInput } from '../paint-scope.js';
import { declaredFurnitureDims, furnitureHostIndex, resolveFurniturePlacement, resolveVanityLayout, type PlacementAnchors, type PlacementItem } from '../furniture-placement.js';
import { centerOffsetVector, faceDistance, wallFaces, wallSegmentAxis } from '../wall-faces.js';
import { suppressedWallIdSet } from '../suppression.js';
import { resolveCondensatePlacementAnchors, type CondensateChainGeometry } from '../condensate-chain.js';
import { furnitureObjectId } from '../furniture-object-id.js';
import { floorSupportElevation, type FurnishingPlatformHeight } from '../furniture-support.js';
import { buildRenovationInspectionOverlays } from './renovation-inspection.js';
import { pipeBoxNicheGeometry, pipeBoxWallGeometry, type PipeBoxNicheGeometry, type PipeBoxWallGeometry } from './PipeBoxNicheGeometry.js';
import { buildPipeBoxNicheNormal } from './PipeBoxNicheRenderer.js';
import { resolvePlumbingHeightResolution, type PlumbingHeightResolution } from '../plumbing-height.js';

export { resolveFurniturePlacement };
/** Tile inspection overlay colors. Visible face (正砖) vs cabinet-covered face (杂砖). */
const TILE_VISIBLE_COLOR = 0x3f7fbf;
const TILE_COVERED_COLOR = 0xd98c2b;
/** Tile inspection overlay opacity in its own (inspection) state. */
const TILE_INSPECTION_OPACITY = 0.55;
/** Paint inspection overlay color (single scope: every declared 涂漆 face). */
const PAINT_INSPECTION_COLOR = 0x5c9e52;
/** Paint inspection overlay opacity in its own (inspection) state. */
const PAINT_INSPECTION_OPACITY = 0.55;
/**
 * 完成面外偏移量（半墙厚 + 间隙）不再由本文件私有常量持有：2026-11-07 issue #98
 * 第三阶段 S4 起收编进 shared/wall-segments.ts 的 wallFaceOffset(wall, room) 解析器——
 * 按 line_datum 统一算「房间侧完成面」，SceneBuilder（paint/skirting）、DXF 标注与
 * finish/rules 的 F09 容差全部消费它。原私有常量 PAINT_FACE_OFFSET 随之删除。
 */
/** Room floors and declared floor regions intentionally share one elevation. */
export const FLOOR_Y = 0.005;
const DEFAULT_FLOOR = 0xe8e0d5;
const DEFAULT_CEILING = 0xf5f5f5;
const DEFAULT_PAINT = 0xf7f5ef;
const SHAFT_WALL = 0x555555;

export interface SceneBuildReport {
  rooms: number;
  walls: number;
  ceilings: number;
  ceilingZones: number;
  furniture: number;
  electrical: number;
  plumbing: number;
  lightingFixtures: number;
  hvacEquipment: number;
  hvacTerminals: number;
  hvacStatus: 'implemented' | 'unimplemented';
  /** 墙角补块数量（2026-12-04）：渲染层按共享端点直角推导补的角块，仅视觉、不进碰撞/算量。 */
  wallCornerFills: number;
  skippedFurniture: string[];
  /**
   * 家具摆位诊断（issue #98 PR-3）：定位声明解析失败（断引用 / along 越界 / 负净宽 /
   * mount 宿主缺失等）逐条入列——页面显形、DXF 导出与 verify:furniture 据此判失败。
   * count-only 条目无平面几何属预期跳过，不进这里（那是 skippedFurniture 之外的静默项）。
   */
  placementDiagnostics: string[];
  skippedPlumbing: string[];
  unsupported: string[];
}

export interface SceneMaterialProvider {
  wall?: (context: { element: Extract<SceneElement, { type: 'wall' }>; shaft: boolean }) => THREE.Material;
  door?: (context: { opening: ResolvedOpening; elevator: boolean }) => THREE.Material;
  doorFrame?: (context: { opening: ResolvedOpening; elevator: boolean }) => THREE.Material;
  windowFrame?: (opening: ResolvedOpening) => THREE.Material;
  windowGlass?: (opening: ResolvedOpening) => THREE.Material;
  windowSill?: (opening: ResolvedOpening) => THREE.Material;
  lintel?: (context: { wall: Extract<SceneElement, { type: 'wall' }>; opening: ResolvedOpening }) => THREE.Material;
  curtain?: (context: { element: Extract<SceneElement, { type: 'curtain' }>; layer: 'sheer' | 'blackout' | 'blinds'; variant: 'deployed' | 'gathered' }) => THREE.Material;
  curtainRun?: (element: Extract<SceneElement, { type: 'curtain_run' }>) => THREE.Material;
  frostedPrivacy?: (element: Extract<SceneElement, { type: 'frosted_privacy' }>) => THREE.Material;
  showerScreen?: (element: Extract<SceneElement, { type: 'shower_screen' }>) => THREE.Material;
  slidingDoorRail?: (element: Extract<SceneElement, { type: 'sliding_door_run' | 'pocket_door_run' | 'single_pocket_door_run' | 'multi_panel_sliding_door_run' }>) => THREE.Material;
  slidingDoorFrame?: (element: Extract<SceneElement, { type: 'sliding_door_run' | 'pocket_door_run' | 'single_pocket_door_run' | 'multi_panel_sliding_door_run' }>) => THREE.Material;
  slidingDoorGlass?: (context: { element: Extract<SceneElement, { type: 'sliding_door_run' | 'pocket_door_run' | 'single_pocket_door_run' }>; paneWidth: number }) => THREE.Material;
  /** 家具内置长虹玻璃：shared 先建透明实体，浏览器在此换成已注册材质。tint 缺省为淡蓝。 */
  furnitureGlass?: (context: { paneWidth: number; tint?: number }) => THREE.Material;
  multiPanelSlidingDoorGlass?: (element: Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }>) => THREE.Material;
  singlePocketDoorLeaf?: (element: Extract<SceneElement, { type: 'single_pocket_door_run' }>) => THREE.Material;
  singlePocketDoorCasing?: (element: Extract<SceneElement, { type: 'single_pocket_door_run' }>) => THREE.Material;
}

export interface SceneBuilderOptions {
  materialProvider?: SceneMaterialProvider;
  curtainRooms?: ResolvedRoom[];
  curtainOffset?: number;
  hvac?: {
    /** 权威投影（页面 / CLI 路径）：带 projection 时 HVAC 实体照常构建。 */
    projection?: ProjectRenderFactsProjection;
    /** 无投影的 CLI/校验路径可直接给 diagram：只供锚点派生用，不建 HVAC 实体。 */
    diagram?: HvacDiagram;
    sources?: HvacBuilderSources;
  };
  lighting?: LightingRenderConfig;
  /**
   * 主卫冷凝链的 MEP 侧锚点（issue #98 PR-10）：家具链（遮蔽构造）的穿墙段从 MEP
   * `condensate-master` 在 w_mbath_south 的穿墙点派生；hvac 侧锚点（内机 / 候选接入点）
   * 走 options.hvac 投影。缺失时三件链条家具解析失败并显形（禁回退绝对坐标）——
   * 与「取不到值时禁止静默发明」同一口径。
   */
  condensatePenetration?: { x: number; z: number };
}

export interface ScenePlatform {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  points?: CurtainPoint[];
}

export interface SceneBuilderInput {
  rooms: ResolvedRoom[];
  platform?: ScenePlatform;
  /** 其余独立室外构件（如北平台）：与 platform: 同款画地面，不进 rooms。 */
  platforms?: ScenePlatform[];
  walls: Array<WallSegment & { height?: number }>;
  elements: SceneElement[];
  ceilingZones?: CeilingZoneSpec[];
  furnishings?: FurnishingsYaml;
  /** 未按阶段过滤的全量家具——**仅**用于 mountHosts 定位宿主（issue #98 S2 / 2026-11-09 结构修复）。 */
  furnishingsAll?: FurnishingsYaml;
  electrical?: ElectricalPoint[];
  plumbing?: PlumbingPoint[];
  /** 点位宿主墙索引；生产入口显式传入同一 placement-indexes 产地，缺省时建场入口按同一 walls 构造。 */
  pointWalls?: ReadonlyMap<string, PointWall>;
  lightingFixtures?: RenderLightingFixture[];
  sceneName?: string;
  options?: SceneBuilderOptions;
}

export interface CurtainBuildVariants {
  sheer?: { deployed: THREE.Mesh; gathered: THREE.Mesh[] };
  blackout?: { deployed: THREE.Mesh; gathered: THREE.Mesh[] };
  blinds?: { deployed: THREE.Mesh; gathered: THREE.Mesh };
}

export interface CurtainBuildEntry {
  id: string;
  roomId?: string;
  kind: 'sheer_blackout' | 'blinds';
  variants: CurtainBuildVariants;
}

export interface SceneBuildIndex {
  rooms: Record<string, RoomObject>;
  floorMeshes: THREE.Mesh[];
  wallMeshes: THREE.Mesh[];
  ceilingMeshes: THREE.Mesh[];
  furnitureMeshes: THREE.Group[];
  countertopMeshes: THREE.Mesh[];
  glassMeshes: THREE.Mesh[];
  doorMeshes: THREE.Mesh[];
  curtainRuns: Map<string, THREE.Object3D[]>;
  curtains: Map<string, CurtainBuildEntry>;
  slidingDoorGroups: Map<string, THREE.Group>;
  pocketDoorGroups: Map<string, THREE.Group>;
  singlePocketDoorGroups: Map<string, THREE.Group>;
  multiPanelSlidingDoorGroups: Map<string, THREE.Group>;
  /** 门几何 pre-pass：后续包管/壁龛等宿主引用与所有消费者共用，不重复叠收公式。 */
  multiPanelSlidingDoorGeometries: Map<string, MultiPanelSlidingDoorGeometry>;
  /** 门组件 pre-pass：plan → step → vertical，渲染与穿透 OBB 共用同一竖向结果。 */
  multiPanelSlidingDoorAssemblies: Map<string, MultiPanelSlidingDoorAssembly>;
  /** 湿区完成面给排水标高；首建与浏览器刷新共用，缺上下文不得回退声明高度。 */
  plumbingHeights: PlumbingHeightResolution;
  /** 墙锚包管正常实体与拆改幽灵体共用的解算结果。 */
  pipeBoxWallGeometries: Map<string, PipeBoxWallGeometry>;
  /** 壁龛正常实体与拆改幽灵体共用的解算结果；key = 宿主包管 id。 */
  pipeBoxNicheGeometries: Map<string, PipeBoxNicheGeometry>;
  electrical: Map<string, THREE.Group>;
  plumbing: Map<string, THREE.Group>;
  lightingFixtures: Map<string, THREE.Group>;
  wallSegments: Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>;
  /** 点位宿主墙索引（id → 折线段 + line_datum）：电气/给排水点位与浏览器 MEP 端点的单一解算输入。 */
  pointWalls: Map<string, PointWall>;
  /** mount 挂载点位的家具宿主索引（issue #98 S2）：浏览器 MEP 端点与标注层解算 mount 点位用。 */
  mountHosts: Map<string, PointMountHost>;
  openingWallSegments: Map<string, THREE.Mesh[]>;
  lintels: Map<string, THREE.Mesh[]>;
  hvac: HvacEntityIndex;
}

export interface SceneBuildResult {
  /** 常驻建筑内容根：默认渲染与平面图截图的内容源（`viewOnlyRoot` 默认不参与截图）。 */
  exportRoot: THREE.Group;
  /** 浏览专用叠加根：网格/平台/MEP 等，默认在平面图截图中隐藏。 */
  viewOnlyRoot: THREE.Group;
  /** Compatibility scene containing both persistent roots. */
  scene: THREE.Scene;
  report: SceneBuildReport;
  index: SceneBuildIndex;
}

type Point = { x: number; z: number };
type WallElement = Extract<SceneElement, { type: 'wall' }>;
type CurtainElement = Extract<SceneElement, { type: 'curtain' }>;
type SlidingDoorElement = Extract<SceneElement, { type: 'sliding_door_run' }>;
type PocketDoorElement = Extract<SceneElement, { type: 'pocket_door_run' }>;
type SinglePocketDoorElement = Extract<SceneElement, { type: 'single_pocket_door_run' }>;
type BaySillElement = Extract<SceneElement, { type: 'bay_sill' }>;

/**
 * 平面 Shape(x,z) → 世界 (x,z) 的唯一映射：绕 X 轴 −90° 立起来，再用 y 轴负向缩放把
 * z 翻回正值（Shape 的第二个坐标就是局部 y，翻负后经旋转正好落回世界 +z）。
 * bay_sill 本体（extrude 沿 +y 长高）与 paint_sill_region 底面（flat ShapeGeometry）
 * 必须共用它，否则「预算里算了面积的涂装面」与「模型里的实体」不会重合。
 */
function applyPlanFootprint(mesh: THREE.Mesh): void {
  mesh.rotation.x = -Math.PI / 2;
  mesh.scale.set(1, -1, 1);
}

/**
 * 沿折线把沿墙区间 [from,to] 裁成一段段直线（DEC-2026-10-09-P14）。
 *
 * 为什么必须有这一步：贴砖/涂漆面原来都直接取「起终点弦」当整块平面——
 * 直墙上弦就是墙，成立；**弧墙（圆角）上弦不是墙**。真实案例：圆角墙
 * w_bath_north（r=1.0 圆角弧 + z=1.10 直线，沿墙总长 3.170m）上一条全跨度声明，
 * 弦中点被算成 (1.30,1.60)，离真实墙面 0.50m，整块面悬在空中。
 *
 * 这里按折线逐段裁剪，返回的每段都是墙上真实的一段直线，调用方逐段出网即可。
 * 直墙只有一段（不拆）；只有沿墙区间跨越多个折线段时才拆。
 */
function defaultMaterials(): Required<Pick<SceneMaterialProvider, 'wall' | 'door' | 'doorFrame' | 'windowFrame' | 'windowGlass' | 'windowSill' | 'lintel' | 'curtain' | 'curtainRun' | 'frostedPrivacy' | 'showerScreen' | 'slidingDoorRail' | 'slidingDoorFrame' | 'slidingDoorGlass' | 'singlePocketDoorLeaf' | 'singlePocketDoorCasing' | 'multiPanelSlidingDoorGlass'>> {
  return {
    wall: ({ shaft }) => new THREE.MeshStandardMaterial({ color: shaft ? SHAFT_WALL : DEFAULT_PAINT, roughness: 0.85 }),
    // 2026-12-12 业主裁定门扇奶白 #f2ede2，推翻旧默认棕 0x8b4513；电梯门灰色不变。
    // 2026-12-24晚卧室四樘改美心N576、色号#TSF1581暖象牙白：色卡截图取色#F9FAF5偏白，
    // 模型取暖白微黄 0xf4f1e6 近似（门扇/门套/套线同色），待实物样板校准。
    door: ({ opening, elevator }) => new THREE.MeshStandardMaterial({
      color: elevator ? 0x888899 : opening.door_style === 'n576_grooved_warm_ivory' ? 0xf4f1e6 : 0xf2ede2,
      roughness: elevator ? 0.25 : 0.6, metalness: elevator ? 0.85 : 0,
    }),
    doorFrame: ({ elevator }) => new THREE.MeshStandardMaterial({ color: elevator ? 0x333336 : 0x555555, roughness: elevator ? 0.35 : 0.7, metalness: elevator ? 0.6 : 0 }),
    windowFrame: () => new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.45, metalness: 0.5 }),
    windowGlass: () => glassMaterial(),
    windowSill: () => new THREE.MeshStandardMaterial({ color: 0xe5e2db, roughness: 0.75 }),
    lintel: ({ wall }) => new THREE.MeshStandardMaterial({ color: wall.id.includes('elev') ? SHAFT_WALL : DEFAULT_PAINT, roughness: 0.85 }),
    curtain: ({ layer, variant }) => new THREE.MeshStandardMaterial({ color: layer === 'sheer' ? 0xf5f2ea : layer === 'blackout' ? 0xcfc8ba : 0xdfe3e6, transparent: layer !== 'blackout', opacity: layer === 'sheer' ? 0.35 : layer === 'blinds' ? 0.75 : 1, roughness: layer === 'sheer' ? 0.9 : layer === 'blinds' ? 0.6 : 0.95, side: THREE.DoubleSide, depthWrite: false }),
    curtainRun: () => glassMaterial(),
    frostedPrivacy: () => new THREE.MeshStandardMaterial({ color: 0xe8edf0, transparent: true, opacity: 0.58, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, depthWrite: false }),
    showerScreen: () => glassMaterial(),
    slidingDoorRail: () => new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0.6, roughness: 0.4 }),
    slidingDoorFrame: () => new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.5, roughness: 0.45 }),
    slidingDoorGlass: () => glassMaterial(),
    // 2026-12-12 门扇奶白：口袋门扇同室内门色 #f2ede2（原 0x8b4513 作废）。
    singlePocketDoorLeaf: () => new THREE.MeshStandardMaterial({ color: 0xf2ede2, roughness: 0.6, metalness: 0 }),
    singlePocketDoorCasing: () => new THREE.MeshStandardMaterial({ color: DEFAULT_PAINT, roughness: 0.85 }),
    multiPanelSlidingDoorGlass: () => glassMaterial(),
  };
}

function addRoomGeometry(root: THREE.Group, room: ResolvedRoom, report: SceneBuildReport): void {
  // semantic_only boundaries define ownership/adjacency for points and walls;
  // their explicit floor_region / ceiling-zone declarations own the visible surfaces.
  if (room.semantic_only) return;
  // ResolvedRoom.points are world/layout coordinates. Room meshes use a group-local
  // contour, then the mesh is translated back to the room center. In particular,
  // rounded-vertex cx/cz are converted together with x/z; never mix absolute and
  // room-local points in the same Shape.
  const points = room.points ?? [];
  const localPoints = points.map((point) => ({
    ...point,
    x: point.x - room.x,
    z: point.z - room.z,
    ...(point.cx !== undefined ? { cx: point.cx - room.x } : {}),
    ...(point.cz !== undefined ? { cz: point.cz - room.z } : {}),
  }));
  const hasRoundedCorners = localPoints.some((point) => point.radius !== undefined || point.cx !== undefined || point.cz !== undefined);
  const makeGeometry = (): THREE.BufferGeometry => {
    if (localPoints.length < 3) {
      const geometry = new THREE.PlaneGeometry(room.width, room.depth);
      scalePlaneUvToMeters(geometry, room.width, room.depth);
      return geometry;
    }
    if (hasRoundedCorners) {
      const geometry = new THREE.ShapeGeometry(roundedShape(localPoints));
      const position = geometry.getAttribute('position');
      const uv = geometry.getAttribute('uv');
      for (let i = 0; i < position.count; i++) {
        uv.setXY(i, position.getX(i), -position.getY(i));
      }
      uv.needsUpdate = true;
      return geometry;
    }
    return createPolygonGeometry(localPoints);
  };
  const isShaft = room.id === 'elevator_shaft';
  // 电梯井不属于套内：HEAD 起就不生成地面/天花（俯视应留空，而不是铺地板）。
  if (!isShaft) {
    const floor = new THREE.Mesh(
      makeGeometry(),
      new THREE.MeshStandardMaterial({ color: DEFAULT_FLOOR, roughness: 0.75, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(room.x, FLOOR_Y, room.z);
    floor.receiveShadow = true;
    setSceneObjectMetadata(floor, 'floor', `floor:${room.id}`);
    floor.userData.roomId = room.id;
    root.add(floor);
    report.rooms++;

    const ceiling = new THREE.Mesh(
      makeGeometry(),
      new THREE.MeshStandardMaterial({ color: DEFAULT_CEILING, roughness: 0.9, side: THREE.DoubleSide }),
    );
    ceiling.rotation.x = -Math.PI / 2;
    ceiling.position.set(room.x, room.height - 0.005, room.z);
    setSceneObjectMetadata(ceiling, 'ceiling', `ceiling:${room.id}`);
    root.add(ceiling);
    report.ceilings++;
  }
}

function addLineMeshes(root: THREE.Group, points: Point[], height: number, thickness: number, material: THREE.Material, type: string, id: string, y = 0): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const mesh = createLineMesh(points[i], points[i + 1], height, thickness, material);
    if (!mesh) continue;
    setSceneObjectMetadata(mesh, type, `${id}:${i}`);
    mesh.position.y += y;
    root.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}

/** 单位法线 → WallSide 方位词（faceDistance 的 side 参数）：轴对齐墙段下法线必与某轴对齐。 */
function sideOfNormal(normal: { x: number; z: number }): 'north' | 'south' | 'east' | 'west' {
  return Math.abs(normal.x) >= Math.abs(normal.z)
    ? (normal.x > 0 ? 'east' : 'west')
    : (normal.z > 0 ? 'south' : 'north');
}

// doorInwardNormal 已抽至 shared/door-swing.ts（2026-11-29，平面图导出共用同一开向判定），本文件 import。

/**
 * 墙角补块（2026-12-04 业主看图裁定）：墙盒按中心线端点建（createLineMesh），两墙在共享
 * 顶点成角时，各自只覆盖到自身中心线 ±半厚，外侧象限缺一块约 (t/2)×(t/2) 的矩形，第一人称
 * 近景读作「两面墙夹一条竖缝 / 阳角没墙体对象」。DXF 平面图墙角本就是实心（双线 + 段端封头），
 * 补块让 3D 与 DXF 同口径——是把已声明的墙变成实体几何，与 createLineMesh 同类，不发明设计意图。
 *
 * 判定（只用墙体声明拓扑，不读 room.boundary，因此开放边/自由端自然不进候选）：
 * - 收集所有实际渲染的墙段（非 demolish / 非 suppressed）的 source segment 原始两端点
 *   （在 splitSegmentByOpenings 之前取，门洞切出的端点不参与）；
 * - 端点按坐标量化分组（1e-4m）；同一点需被 ≥2 道**不同墙**用到，且不同墙的射线方向不共线
 *   （|点积| ≤ 0.999）才判为真墙角（同墙折点/跨墙共线不补）；
 * - 补块中心 = 角点 − normalize(ûA + ûB) × max(t)/2（外角象限），边长 = max(tA,tB)，
 *   高度 = min(两墙高)。与两墙适度重叠确保填满缺口；同材质不产生可见 z-fighting。
 *
 * 只加渲染 mesh，不改 model-geometry / input.walls / 碰撞墙表，符合页面只读铁律。
 */
interface CornerEnd {
  wallId: string;
  x: number;
  z: number;
  /** 从角点指向该段另一端的内指单位向量。 */
  ux: number;
  uz: number;
  thickness: number;
  height: number;
  roomId?: string;
  shaft: boolean;
}
const CORNER_GROUP_EPS = 1e-4;
const CORNER_COLLINEAR_DOT = 0.999;

function addWallCornerFills(
  root: THREE.Group,
  walls: readonly WallElement[],
  wallHeights: ReadonlyMap<string | undefined, number>,
  suppressedIds: ReadonlySet<string>,
  provider: SceneMaterialProvider,
  report: SceneBuildReport,
): void {
  const ends: CornerEnd[] = [];
  for (const wall of walls) {
    if (wall.demolish || suppressedIds.has(wall.id)) continue;
    let faces;
    try { faces = wallFaces(wall); } catch { continue; }
    if (faces.thickness <= 0) continue; // suppressed 墙按零厚线计，无实体可补
    const off = centerOffsetVector(wall);
    const shaft = wall.id.includes('elev') || wall.id.includes('foyer_outer_east') || wall.id.includes('foyer_north_east');
    const height = wallHeights.get(wall.id) ?? 3.0;
    // source segment 原始端点；弧墙 segments 的相邻段端点同属一道墙，会在分组阶段被排除。
    const sourceSegments = wall.segments?.length ? wall.segments : [wall];
    for (const seg of sourceSegments) {
      const dx = seg.x2 - seg.x1, dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      if (len < CORNER_GROUP_EPS) continue;
      for (const [x, z] of [[seg.x1, seg.z1], [seg.x2, seg.z2]] as const) {
        // 内指方向：从此端点指向另一端
        const atStart = Math.abs(x - seg.x1) < CORNER_GROUP_EPS && Math.abs(z - seg.z1) < CORNER_GROUP_EPS;
        const sign = atStart ? 1 : -1;
        ends.push({
          wallId: wall.id, x: x + off.x, z: z + off.z,
          ux: (sign * dx) / len, uz: (sign * dz) / len,
          thickness: faces.thickness, height, roomId: wall.rooms?.[0], shaft,
        });
      }
    }
  }

  const groups = new Map<string, CornerEnd[]>();
  for (const end of ends) {
    const key = `${Math.round(end.x / CORNER_GROUP_EPS)}:${Math.round(end.z / CORNER_GROUP_EPS)}`;
    const group = groups.get(key) ?? [];
    group.push(end);
    groups.set(key, group);
  }

  const materials = { ...defaultMaterials(), ...provider };
  let filled = 0;
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const byWall = new Map<string, CornerEnd>();
    for (const end of group) if (!byWall.has(end.wallId)) byWall.set(end.wallId, end);
    if (byWall.size < 2) continue; // 同墙折点（含弧墙）不是墙角
    const distinct = [...byWall.values()];
    // 必须有一对不同墙的射线不共线；全共线则是同墙延续或跨墙对接，不补。
    let angled = false;
    for (let i = 0; i < distinct.length; i++) for (let j = i + 1; j < distinct.length; j++) {
      if (Math.abs(distinct[i].ux * distinct[j].ux + distinct[i].uz * distinct[j].uz) <= CORNER_COLLINEAR_DOT) {
        angled = true;
        break;
      }
    }
    if (!angled) continue;

    // 选一对不共线的墙算缺口；>2 墙共享一点时取第一对，补块覆盖公共外角。
    let a = distinct[0], b = distinct[1];
    outer: for (let i = 0; i < distinct.length; i++) for (let j = i + 1; j < distinct.length; j++) {
      if (Math.abs(distinct[i].ux * distinct[j].ux + distinct[i].uz * distinct[j].uz) <= CORNER_COLLINEAR_DOT) {
        a = distinct[i]; b = distinct[j]; break outer;
      }
    }
    // 精确缺口矩形（不外凸）：墙 A 覆盖沿 ûA 的半无限带（垂直方向 ±tA/2），墙 B 同理。
    // 外角缺口是两带都没覆盖的那个楔形紧邻角点的部分——从角点出发，一条边沿墙 A 的法线
    // （朝 B 的反方向，即 −ûB 去掉平行于 ûA 的分量）走 tA/2，另一条边沿墙 B 的法线走 tB/2。
    // 结果矩形严格落在两墙厚度包络内（例：tA=0.215/tB=0.115 的直角，缺口 0.1075×0.0575），
    // 不向外凸出——早期用 t×t 沿 45° 外偏 t/2 会凸进房间，已推翻。
    const projOnA = -b.ux * a.ux + -b.uz * a.uz;
    let nAx = -b.ux - projOnA * a.ux, nAz = -b.uz - projOnA * a.uz;
    const nALen = Math.hypot(nAx, nAz);
    const projOnB = -a.ux * b.ux + -a.uz * b.uz;
    let nBx = -a.ux - projOnB * b.ux, nBz = -a.uz - projOnB * b.uz;
    const nBLen = Math.hypot(nBx, nBz);
    if (nALen < CORNER_GROUP_EPS || nBLen < CORNER_GROUP_EPS) continue; // 退化（共线）无外角
    nAx /= nALen; nAz /= nALen; nBx /= nBLen; nBz /= nBLen;
    const cornerX = (a.x + b.x) / 2, cornerZ = (a.z + b.z) / 2;
    const cx = cornerX + nAx * (a.thickness / 4) + nBx * (b.thickness / 4);
    const cz = cornerZ + nAz * (a.thickness / 4) + nBz * (b.thickness / 4);
    const sizeX = Math.abs(nAx) * (a.thickness / 2) + Math.abs(nBx) * (b.thickness / 2);
    const sizeZ = Math.abs(nAz) * (a.thickness / 2) + Math.abs(nBz) * (b.thickness / 2);
    if (sizeX < CORNER_GROUP_EPS || sizeZ < CORNER_GROUP_EPS) continue;
    const h = Math.min(a.height, b.height);
    const [gx, gz] = key.split(':').map((n) => Number(n) * CORNER_GROUP_EPS);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(sizeX, h, sizeZ),
      materials.wall({ element: { type: 'wall', id: `corner:${gx},${gz}`, x1: gx, z1: gz, x2: gx, z2: gz }, shaft: a.shaft || b.shaft }),
    );
    mesh.position.set(cx, h / 2, cz);
    // 独立 type（不进 wallMeshes）：穿墙判定/快照只读真实墙，补块是角部视觉填充，
    // 若标 'wall' 会因粗略的方形角块侵入贴墙家具而误报 furniture_wall_collision。
    setSceneObjectMetadata(mesh, 'wall_corner_fill', `corner:${gx.toFixed(4)},${gz.toFixed(4)}`);
    mesh.userData.wallType = a.shaft || b.shaft ? 'structure' : 'interior';
    mesh.userData.isCornerFill = true;
    mesh.userData.roomId = a.roomId;
    root.add(mesh);
    filled++;
  }
  report.wallCornerFills = filled;
}

function addWallElement(root: THREE.Group, wall: WallElement, height: number, report: SceneBuildReport, index: SceneBuildIndex, provider: SceneMaterialProvider, rooms: ResolvedRoom[], paintWindows: PaintWindowInput[] = []): void {
  const sourceSegments = wall.segments?.length ? wall.segments : [wall];
  const materials = { ...defaultMaterials(), ...provider };
  const shaft = wall.id.includes('elev') || wall.id.includes('foyer_outer_east') || wall.id.includes('foyer_north_east');
  const material = materials.wall({ element: wall, shaft });
  const wallType = shaft ? 'structure' : 'interior';
  const exportName = wall.rooms?.length ? `${wall.id}:room=${wall.rooms.join('|')}` : undefined;
  const renderOpenings = finishedDoorOpenings(wall);
  const wallSegments: THREE.Mesh[] = [];
  const lintels: THREE.Mesh[] = [];
  let segmentIndex = 0;
  // 墙厚按墙声明解算（2026-11-29 阶段 1，shared/wall-faces.ts）：墙盒厚度 + face:* 线别下
  // 盒中心相对模型线的位移。缺声明（thickness/line_datum）时 fail-closed 抛错——场景墙元素
  // 来自解析层强制过声明的墙表，走不到这里即说明上游漏透传。
  const faces = wallFaces(wall);
  const boxShift = centerOffsetVector(wall);
  const addWallPanel = (
    segA: Point,
    segB: Point,
    panelHeight: number,
    baseId: string,
    faceSpans: ReturnType<typeof computeWallFaceSpans>,
    bottom = 0,
  ) => {
    for (let spanIndex = 0; spanIndex < faceSpans.length; spanIndex++) {
      const span = faceSpans[spanIndex];
      const a = { x: segA.x + (segB.x - segA.x) * span.t0, z: segA.z + (segB.z - segA.z) * span.t0 };
      const b = { x: segA.x + (segB.x - segA.x) * span.t1, z: segA.z + (segB.z - segA.z) * span.t1 };
      const useFaceMaterials = !!span.left && !!span.right && span.left !== span.right;
      let meshMaterial: THREE.Material | THREE.Material[] = material;
      let faceRooms: { left: string | null; right: string | null } | undefined;
      let faceSlots: { left: number; right: number } | undefined;
      if (useFaceMaterials) {
        faceSlots = wallFaceSlots(b.x - a.x, b.z - a.z);
        faceRooms = { left: span.left, right: span.right };
        const mats: THREE.Material[] = [material, material, material, material, material, material];
        mats[faceSlots.left] = material.clone();
        mats[faceSlots.right] = material.clone();
        meshMaterial = mats;
      }
      const mesh = createLineMesh(a, b, panelHeight, faces.thickness, meshMaterial, { uvUnits: 'meters' });
      if (!mesh) continue;
      mesh.position.x += boxShift.x;
      mesh.position.z += boxShift.z;
      mesh.position.y += bottom;
      const objectId = faceSpans.length > 1 ? `${baseId}.${spanIndex}` : baseId;
      const segmentExportName = exportName ? `${objectId}:room=${wall.rooms!.join('|')}` : objectId;
      setSceneObjectMetadata(mesh, 'wall', objectId, segmentExportName);
      mesh.userData.wallType = wallType;
      mesh.userData.roomId = wall.rooms?.[0];
      if (faceRooms && faceSlots) {
        mesh.userData.faceRooms = faceRooms;
        mesh.userData.faceSlots = faceSlots;
      }
      root.add(mesh); wallSegments.push(mesh); report.walls++;
    }
  };
  for (const source of sourceSegments) {
    const segments = renderOpenings.length ? splitSegmentByOpenings(source, renderOpenings) : [source];
    for (const segment of segments) {
      const faceSpans = computeWallFaceSpans(segment, rooms, faces.thickness / 2 + Math.abs(faces.centerOffset) + 0.02);
      const baseId = sourceSegments.length === 1 && segments.length === 1 && faceSpans.length === 1 ? wall.id : `${wall.id}:${segmentIndex}`;
      addWallPanel(
        { x: segment.x1, z: segment.z1 },
        { x: segment.x2, z: segment.z2 },
        height,
        baseId,
        faceSpans,
      );
      segmentIndex++;
    }
  }
  // 面层配方（S4 下沉）：贴砖带 / 涂装带是墙对象自己的特征，随墙体一起出网——
  // 原 `case 'wall_region'` / `case 'paint_region'` 两个平级元素分支已删。
  for (const band of wall.finish?.tile_bands ?? []) {
    addWallTileBand(root, band, wall, rooms, report);
  }
  for (const band of wall.finish?.paint_bands ?? []) {
    addWallPaintBand(root, band, wall, rooms, report, paintWindows, renderOpenings);
  }
  for (const opening of wall.openings ?? []) {
    const source = openingSourceSegment(wall, opening);
    const dx = source.x2 - source.x1; const dz = source.z2 - source.z1; const len = Math.hypot(dx, dz); if (len < 0.001) continue;
    const ux = dx / len; const uz = dz / len; const t = (opening.x - source.x1) * ux + (opening.z - source.z1) * uz;
    const half = opening.width / 2; const elevator = opening.id === 'd_elev';
    const wallOpening = renderOpenings.find((candidate) => candidate.id === opening.id) ?? opening;
    const wallHalf = wallOpening.width / 2;
    const wallT = openingAlongWall(source, wallOpening)?.t ?? t;
    const hasFinishedLeaf = opening.type === 'door'
      && (opening.door_leaf_width !== undefined || opening.door_leaf_height !== undefined);
    const doorMat = materials.door({ opening, elevator });
    // 2026-12-24晚门款式定版：N576 门框/套线与门扇同 #TSF1581 暖象牙白（不做黑框门，黑只剩把手细线）；
    // alloy_frosted_glass / folding_37 门框/套线哑黑极窄框。其余门保留 provider 门框色。
    const frameMat = opening.door_style === 'n576_grooved_warm_ivory' ? doorMat
      : (opening.door_style === 'alloy_frosted_glass' || opening.door_style === 'folding_37')
        ? new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.45, metalness: 0.35 })
        : materials.doorFrame({ opening, elevator });
    const sill = opening.sill ?? 0; const wallRotation = Math.atan2(uz, ux);
    const make = (mesh: THREE.Mesh, id: string) => { setSceneObjectMetadata(mesh, 'door', id); mesh.userData.wallType = wallType; mesh.castShadow = true; root.add(mesh); index.doorMeshes.push(mesh); };
    const center = { x: source.x1 + ux * t, z: source.z1 + uz * t };
    if (opening.type === 'door' && elevator) {
      const panelThick = 0.03; const seamGap = 0.015; const panelWidth = (opening.width - seamGap) / 2;
      for (const side of [-1, 1] as const) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(panelWidth, opening.height, panelThick), doorMat);
        const panelT = t + side * (panelWidth / 2 + seamGap / 2);
        panel.position.set(source.x1 + ux * panelT, sill + opening.height / 2, source.z1 + uz * panelT);
        panel.rotation.y = wallRotation; make(panel, `${opening.id}:panel:${side < 0 ? 'left' : 'right'}`);
      }
      const seam = new THREE.Mesh(new THREE.BoxGeometry(seamGap, opening.height, panelThick + 0.004), new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.5, metalness: 0.4 }));
      seam.position.set(center.x, sill + opening.height / 2, center.z); seam.rotation.y = wallRotation; make(seam, `${opening.id}:seam`);
      const frameWidth = 0.1; const frameDepth = 0.16;
      for (const side of [-1, 1] as const) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(frameWidth, opening.height + frameWidth, frameDepth), frameMat);
        const frameT = t + side * (half + frameWidth / 2);
        frame.position.set(source.x1 + ux * frameT, sill + (opening.height + frameWidth) / 2, source.z1 + uz * frameT);
        frame.rotation.y = wallRotation; make(frame, `${opening.id}:frame:${side < 0 ? 'left' : 'right'}`);
      }
      const topFrame = new THREE.Mesh(new THREE.BoxGeometry(opening.width + frameWidth * 2, frameWidth, frameDepth), frameMat);
      topFrame.position.set(center.x, sill + opening.height + frameWidth / 2, center.z); topFrame.rotation.y = wallRotation; make(topFrame, `${opening.id}:frame:top`);
    } else if (opening.type === 'door') {
      // 成品门扇尺寸（缺省 = 原始洞口）走 shared/door-swing.ts 的 doorLeafSize（单一实现）。
      // 原始 width/height 是 CAD 量房毛坯洞口、不可改；成品门较小处由 3D 墙体按 finishedDoorCut 补实，
      // 拆改层另建回填幽灵体，正常场景不再生成独立回填 mesh（2026-12-06 业主看图裁定）。
      const leafSize = doorLeafSize(opening);
      const leafW = leafSize.width; const leafH = leafSize.height;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 0.04), doorMat);
      const inwardNormal = doorInwardNormal(source, opening, rooms);
      const wallNormal = { x: -uz, z: ux }; const inward = opening.swing === 'inward';
      // 门扇沿墙范围（合页边 hingeT / 锁边 latchT / 门扇宽）走 shared/door-swing.ts 的 doorLeafSpan（单一实现）：
      // 合页贴毛坯洞口边，门扇自合页伸向洞内另一边。门板、门框、碰撞缺口、平面图门扇共用这一组数；
      // 3D 墙体切口另取 finishedDoorCut，拆改层按同一切口自建回填幽灵体。
      // 墙长已在上方判过 ≥ 0.001，不会返回 null。
      const span = doorLeafSpan(source, opening)!;
      const hinge = { x: source.x1 + ux * span.hingeT, z: source.z1 + uz * span.hingeT };
      const folding = foldingDoorLeafWidths(opening);
      if (opening.door_style === 'thermal_break_glass') {
        // 断桥铝玻璃门（2026-12-17 生活阳台定型）：闭合态单扇在墙面内，深灰铝框（工业风暂定色，交房核对）
        // + 通透玻璃（Low-E/中空待核），禁普通白扇/木门。开启方向仍由 swing/hinge 声明（内开、北端合页）。
        const closedDir = span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz };
        const aluFrame = new THREE.MeshStandardMaterial({ color: 0x3a3f44, roughness: 0.45, metalness: 0.55 });
        const clearGlass = new THREE.MeshStandardMaterial({ color: 0xb9d2d8, transparent: true, opacity: 0.32, roughness: 0.12, metalness: 0.0, side: THREE.DoubleSide });
        const cx = hinge.x + closedDir.x * leafW / 2;
        const cz = hinge.z + closedDir.z * leafW / 2;
        const leafFrame = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 0.055), aluFrame);
        leafFrame.position.set(cx, sill + leafH / 2, cz);
        leafFrame.rotation.y = wallRotation; make(leafFrame, `${opening.id}:thermal-break`);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(Math.max(leafW - 0.14, 0.05), leafH - 0.24, 0.018), clearGlass);
        glass.position.set(cx, sill + leafH / 2 + 0.04, cz);
        glass.rotation.y = wallRotation; make(glass, `${opening.id}:thermal-break:glass`);
        for (const face of [-1, 1] as const) {
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.22, 0.025), aluFrame);
          const hx = hinge.x + closedDir.x * (leafW - 0.09) + wallNormal.x * face * 0.055;
          const hz = hinge.z + closedDir.z * (leafW - 0.09) + wallNormal.z * face * 0.055;
          handle.position.set(hx, sill + 1.05, hz);
          handle.rotation.y = wallRotation; make(handle, `${opening.id}:thermal-break:handle:${face < 0 ? 'in' : 'out'}`);
        }
      } else if (opening.door_style === 'alloy_frosted_glass') {
        // 客卫合金玻璃门（2026-12-24 美心 K400 定版）：闭合态单扇在墙面内，爵士黑极窄框
        // + 双层油砂玻璃（透光不透影，半透明白；禁长虹纹理），磁吸机械锁哑黑把手双面。
        const closedDir = span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz };
        const blackFrame = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.45, metalness: 0.35 });
        const frostedGlass = new THREE.MeshStandardMaterial({ color: 0xeef2f0, transparent: true, opacity: 0.62, roughness: 0.65, metalness: 0.0, side: THREE.DoubleSide });
        const cx = hinge.x + closedDir.x * leafW / 2;
        const cz = hinge.z + closedDir.z * leafW / 2;
        const leafFrame = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 0.035), blackFrame);
        leafFrame.position.set(cx, sill + leafH / 2, cz);
        leafFrame.rotation.y = wallRotation; make(leafFrame, `${opening.id}:alloy-frosted`);
        // 玻璃厚须凸出黑框盒（0.035）双面，否则整块埋进实心框盒不可见（同 folding 口径）。
        const glass = new THREE.Mesh(new THREE.BoxGeometry(Math.max(leafW - 0.07, 0.05), leafH - 0.07, 0.042), frostedGlass);
        glass.position.set(cx, sill + leafH / 2, cz);
        glass.rotation.y = wallRotation; make(glass, `${opening.id}:alloy-frosted:glass`);
        for (const face of [-1, 1] as const) {
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.02), blackFrame);
          const hx = hinge.x + closedDir.x * (leafW - 0.13) + wallNormal.x * face * 0.035;
          const hz = hinge.z + closedDir.z * (leafW - 0.13) + wallNormal.z * face * 0.035;
          handle.position.set(hx, sill + 1.05, hz);
          handle.rotation.y = wallRotation; make(handle, `${opening.id}:alloy-frosted:handle:${face < 0 ? 'in' : 'out'}`);
        }
      } else if (folding) {
        // 三七折叠门（2026-12-17 主卫定型）：闭合态双扇在墙面内，小扇合页侧、大扇折叠，
        // 哑光黑铝框 + 油砂/水纹玻璃（透光不透影，半透明白）；分扇宽走 foldingDoorLeafWidths。
        const closedDir = span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz };
        const blackFrame = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.45, metalness: 0.35 });
        const frostedGlass = new THREE.MeshStandardMaterial({ color: 0xeef2f0, transparent: true, opacity: 0.62, roughness: 0.65, metalness: 0.0, side: THREE.DoubleSide });
        let alongLeaf = 0;
        for (const [part, leafPartW] of [['small', folding.small], ['big', folding.big]] as const) {
          const cx = hinge.x + closedDir.x * (alongLeaf + leafPartW / 2);
          const cz = hinge.z + closedDir.z * (alongLeaf + leafPartW / 2);
          const leafFrame = new THREE.Mesh(new THREE.BoxGeometry(leafPartW, leafH, 0.035), blackFrame);
          leafFrame.position.set(cx, sill + leafH / 2, cz);
          leafFrame.rotation.y = wallRotation; make(leafFrame, `${opening.id}:folding:${part}`);
          // 玻璃厚须凸出黑框盒（0.035）双面，否则整块埋进实心框盒不可见（2026-12-17 截图验收抓到纯黑门）。
          const glass = new THREE.Mesh(new THREE.BoxGeometry(Math.max(leafPartW - 0.07, 0.05), leafH - 0.07, 0.042), frostedGlass);
          glass.position.set(cx, sill + leafH / 2, cz);
          glass.rotation.y = wallRotation; make(glass, `${opening.id}:folding:${part}:glass`);
          alongLeaf += leafPartW;
        }
        // 磁吸锁把手在大扇靠折叠铰一侧（距分扇线 60mm），双面。
        const handleMatFold = new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.5, roughness: 0.4 });
        for (const face of [-1, 1] as const) {
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.02), handleMatFold);
          const hx = hinge.x + closedDir.x * (folding.small + 0.13) + wallNormal.x * face * 0.035;
          const hz = hinge.z + closedDir.z * (folding.small + 0.13) + wallNormal.z * face * 0.035;
          handle.position.set(hx, sill + 1.05, hz);
          handle.rotation.y = wallRotation; make(handle, `${opening.id}:folding:handle:${face < 0 ? 'in' : 'out'}`);
        }
      } else {
      const swingNormal = inward ? inwardNormal : wallNormal;
      const closedDir = span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz };
      const openRad = ((opening.door_open_deg ?? 90) * Math.PI) / 180;
      const panelDir = { x: closedDir.x * Math.cos(openRad) + swingNormal.x * Math.sin(openRad), z: closedDir.z * Math.cos(openRad) + swingNormal.z * Math.sin(openRad) };
      panel.position.set(hinge.x + panelDir.x * leafW / 2, sill + leafH / 2, hinge.z + panelDir.z * leafW / 2);
      panel.rotation.y = Math.atan2(-panelDir.z, panelDir.x); make(panel, opening.id);
      // 门扇细节只作为 panel 的子 mesh 叠加：原门扇几何、命名与 userData 保持不变。
      // 同一材质的压线会随 doors scope 合批，不增加逐门 draw call。
      // N576（2026-12-24晚改款，推翻同日2000平板）：造型槽线按京东商品图近似——
      // 锁侧双竖槽（距锁边约170/280mm、通高）+ 把手高附近双横槽（把手中心上下约+35/−45mm、通宽），
      // 槽宽8mm、槽色为同色系阴影 #d9d3c6，双面同型；槽距/槽宽待样板或客服图确认。
      // 哑黑磁吸把手；其余普通门保留框型压线+古铜把手。
      const n576Panel = opening.door_style === 'n576_grooved_warm_ivory';
      const handleMat = n576Panel
        ? new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.5, roughness: 0.4 })
        : new THREE.MeshStandardMaterial({ color: 0x6f5b45, metalness: 0.75, roughness: 0.32 });
      const addPanelDetail = (mesh: THREE.Mesh, detail: string) => {
        mesh.userData.doorDetail = detail;
        mesh.castShadow = true;
        panel.add(mesh);
      };
      const grooveMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a0, roughness: 0.7, metalness: 0 });
      for (const face of [-1, 1] as const) {
        if (n576Panel) {
          // panel 局部 +x 指向锁边（把手在 +x 侧）；竖槽自锁边向合页侧量 170/280mm（按850扇宽比例缩放）。
          for (const latchOffset of [0.17, 0.28]) {
            const groove = new THREE.Mesh(new THREE.BoxGeometry(0.012, leafH - 0.02, 0.003), grooveMat);
            groove.position.set(leafW / 2 - latchOffset * (leafW / 0.85), 0, face * 0.0205);
            addPanelDetail(groove, 'n576-groove-vertical');
          }
          for (const handleOffset of [0.035, -0.045]) {
            const groove = new THREE.Mesh(new THREE.BoxGeometry(leafW - 0.02, 0.012, 0.003), grooveMat);
            groove.position.set(0, handleOffset, face * 0.0205);
            addPanelDetail(groove, 'n576-groove-horizontal');
          }
        } else {
          for (const side of [-1, 1] as const) {
            const verticalMolding = new THREE.Mesh(new THREE.BoxGeometry(0.012, leafH - 0.12, 0.002), doorMat);
            verticalMolding.position.set(side * (leafW / 2 - 0.06), 0, face * 0.021);
            addPanelDetail(verticalMolding, 'leaf-molding-vertical');
            const horizontalMolding = new THREE.Mesh(new THREE.BoxGeometry(leafW - 0.12, 0.012, 0.002), doorMat);
            horizontalMolding.position.set(0, side * (leafH / 2 - 0.06), face * 0.021);
            addPanelDetail(horizontalMolding, 'leaf-molding-horizontal');
          }
        }
        const backplate = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.10, 0.006), handleMat);
        backplate.position.set(leafW / 2 - 0.07, 0, face * 0.023);
        addPanelDetail(backplate, 'handle-backplate');
        const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.018, 0.018), handleMat);
        lever.position.set(leafW / 2 - 0.12, 0, face * 0.035);
        addPanelDetail(lever, 'handle-lever');
      }
      }
      const frameThick = DOOR_FRAME_THICK;
      const hasFinishedFrame = hasFinishedLeaf;
      const frameDepth = hasFinishedFrame ? faces.thickness - 0.002 : 0.15;
      // 侧框高度：未声明成品门的门 = 成品门高 + 一次框厚（顶部与上框齐平、底部齐地），与电梯门同口径；
      // 成品门的侧框只到门扇顶，上框（门扇宽 + 两道框厚）坐在两侧框之上，三框只对接、不体积重叠。
      // 门框箍的是成品门洞，不是毛坯洞口；毛坯与成品门框之间的墙由 3D 切口直接补实，
      // 不再生成独立 door_infill mesh（2026-12-06 业主看图裁定）。
      const frameHeight = hasFinishedFrame ? leafH : leafH + frameThick;
      const casingWidth = hasFinishedFrame ? 0.06 : 0.018;
      const casingDepth = hasFinishedFrame ? 0.02 : 0.012;
      const frameRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), wallRotation);
      const inverseFrameRotation = frameRotation.clone().invert();
      const localWallNormal = new THREE.Vector3(-uz, 0, ux).applyQuaternion(inverseFrameRotation);
      const localWallShift = new THREE.Vector3(hasFinishedFrame ? 0 : boxShift.x, 0, hasFinishedFrame ? 0 : boxShift.z).applyQuaternion(inverseFrameRotation);
      const wallCenterAlongNormal = localWallShift.dot(localWallNormal);
      const addCasing = (parent: THREE.Mesh, detail: string, size: [number, number, number], position: [number, number, number]) => {
        for (const face of [-1, 1] as const) {
          // 成品门框退墙面 1mm；套线内面贴在完成面上，厚 20mm 向外。未声明成品门的门保留旧尺寸。
          const surface = hasFinishedFrame
            ? face * faces.thickness / 2
            : wallCenterAlongNormal + face * faces.thickness / 2;
          const casing = new THREE.Mesh(new THREE.BoxGeometry(...size), frameMat);
          casing.position.set(position[0], position[1], surface + face * casingDepth / 2);
          casing.userData.doorDetail = detail;
          casing.castShadow = true;
          parent.add(casing);
        }
      };
      const { hingeT, latchT } = span;
      const frameEdges = [Math.min(hingeT, latchT), Math.max(hingeT, latchT)] as const;
      const frameCenterT = (hingeT + latchT) / 2;
      // 成品门侧框中心落在门扇合页边 / 锁边上；上框宽 = 门扇宽 + 两道框厚，跨满 finishedDoorCut
      // 切口（切口被毛坯洞口裁齐时，上框在合页侧多出 50mm）。未声明成品门的门保留旧框位与旧跨度。
      const frameSpan = Math.abs(latchT - hingeT) + frameThick * 2;
      const frameOffset = hasFinishedFrame ? boxShift : { x: 0, z: 0 };
      // 成品门竖套线从地面到「上框外沿 − 半套线宽」（= 上套线底边），位置按侧框中心换算；
      // 未声明成品门的门沿用侧框高度。
      // 套线上沿标高 = 门扇高 + casingTopOffset：N576 +0.11（洞口2150+60套线=2210）、
      // alloy_frosted_glass +0.10（洞口2100+40=2140，与卧室错70保留层级）、其余成品门 +0.08（现行几何）。
      const casingTopOffset = opening.door_style === 'n576_grooved_warm_ivory' ? 0.11
        : opening.door_style === 'alloy_frosted_glass' ? 0.10 : frameThick + casingWidth / 2;
      const verticalCasingHeight = hasFinishedFrame ? leafH + casingTopOffset - casingWidth : frameHeight;
      const verticalCasingY = hasFinishedFrame ? (casingTopOffset - casingWidth) / 2 : 0;
      for (const side of [-1, 1] as const) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(frameThick, frameHeight, frameDepth), frameMat);
        const frameT = frameEdges[side < 0 ? 0 : 1];
        frame.position.set(source.x1 + ux * frameT + frameOffset.x, sill + frameHeight / 2, source.z1 + uz * frameT + frameOffset.z);
        frame.rotation.y = wallRotation;
        // 顶框/过梁隐藏后，侧框是这面墙的唯一可见实体；objectId 保留墙前缀，包范围与反查仍可桥接源墙。
        const frameId = opening.conceal_header
          ? `${wall.id}:${opening.id}:frame:${side < 0 ? 'left' : 'right'}`
          : `${opening.id}:frame:${side < 0 ? 'left' : 'right'}`;
        make(frame, frameId);
        // 成品门：竖套线中心线落在侧框外沿，向门扇侧覆盖 5mm、向墙面侧覆盖 30mm；
        // 上端止于上套线底边，互不体积重叠。未声明成品门的门保留旧套线位置。
        const casingX = hasFinishedFrame ? side * frameThick / 2 : side * (frameThick / 2 + casingWidth / 2);
        addCasing(frame, 'casing-vertical', [casingWidth, verticalCasingHeight, casingDepth], [casingX, verticalCasingY, 0]);
      }
      if (!opening.conceal_header) {
        const topFrame = new THREE.Mesh(new THREE.BoxGeometry(frameSpan, frameThick, frameDepth), frameMat);
        // 上框横档落在成品门顶（sill + leafH + frameThick/2），与电梯门/口袋门同口径。
        topFrame.position.set(source.x1 + ux * frameCenterT + frameOffset.x, sill + leafH + frameThick / 2, source.z1 + uz * frameCenterT + frameOffset.z);
        topFrame.rotation.y = wallRotation; make(topFrame, `${opening.id}:frame:top`);
        // 成品门上套线中心线落在上框外沿，长度 = 门扇宽 + 框厚 + 套线宽，正好盖到两侧竖套线外沿。
        const topCasingWidth = hasFinishedFrame ? leafW + frameThick + casingWidth : frameSpan + casingWidth * 2;
        const topCasingY = hasFinishedFrame ? casingTopOffset - casingWidth / 2 - frameThick / 2 : frameThick / 2 + casingWidth / 2;
        addCasing(topFrame, 'casing-top', [topCasingWidth, casingWidth, casingDepth], [0, topCasingY, 0]);
      }
    } else if (opening.type === 'pocket_door') {
      // 口袋门只画固定门框；门扇与套板由 single_pocket_door_run / pocket_door_run 负责。
      const frameThick = 0.05;
      const singleFrame = opening.pocket_frame === 'single';
      const frameDepth = singleFrame ? (opening.frame_depth ?? 0.08) : 0.15;
      const frameHeight = opening.height + frameThick * 2;
      const frameShift = { x: 0, z: 0 };
      if (singleFrame && opening.frame_mount_side) {
        const left = { x: -uz, z: ux };
        const right = { x: uz, z: -ux };
        const side = opening.frame_mount_side;
        const mountNormal = side === 'south' ? (left.z >= right.z ? left : right)
          : side === 'north' ? (left.z <= right.z ? left : right)
          : side === 'east' ? (left.x >= right.x ? left : right)
          : (left.x <= right.x ? left : right);
        const offset = faces.thickness / 2 - frameDepth / 2;
        frameShift.x = boxShift.x + mountNormal.x * offset;
        frameShift.z = boxShift.z + mountNormal.z * offset;
      }
      for (const side of [-1, 1]) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(frameThick, frameHeight, frameDepth), frameMat);
        const frameT = t + side * (half + (singleFrame ? frameThick / 2 : 0));
        frame.position.set(source.x1 + ux * frameT + frameShift.x, sill + frameHeight / 2, source.z1 + uz * frameT + frameShift.z);
        frame.rotation.y = wallRotation; make(frame, `${opening.id}:frame:${side < 0 ? 'left' : 'right'}`);
      }
      // 多扇口袋门的顶轨由 pocket_door_run 自身承担并藏入吊顶，不再额外画洞口上框。
      if (singleFrame && !opening.conceal_header) {
        const topFrame = new THREE.Mesh(new THREE.BoxGeometry(opening.width + frameThick * 2, frameThick, frameDepth), frameMat);
        topFrame.position.set(center.x + frameShift.x, sill + opening.height + frameThick / 2, center.z + frameShift.z); topFrame.rotation.y = wallRotation; make(topFrame, `${opening.id}:frame:top`);
      }
    } else if (opening.type === 'window') {
      // 视觉默认（非施工尺寸）：框 40mm、玻璃 18mm、窗台出墙 30mm；洞口宽/高/窗台标高仍只读声明。
      const frameWidth = 0.04;
      const glassThickness = 0.018;
      const sillProjection = 0.03;
      const windowCenter = { x: center.x + boxShift.x, z: center.z + boxShift.z };
      const frameMatWindow = materials.windowFrame(opening);
      const glassMatWindow = materials.windowGlass(opening);
      const sillMatWindow = materials.windowSill(opening);
      const makeWindow = (mesh: THREE.Mesh, part: string, castShadow = true) => {
        setSceneObjectMetadata(mesh, 'window', opening.id);
        mesh.userData.windowPart = part;
        mesh.rotation.y = wallRotation;
        mesh.castShadow = castShadow;
        root.add(mesh);
      };
      // 外框占满声明洞口，玻璃净空由框宽扣除；整体 width/height 不因视觉框宽而放大。
      for (const side of [-1, 1] as const) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(frameWidth, opening.height, faces.thickness), frameMatWindow);
        frame.position.set(windowCenter.x + ux * side * (half - frameWidth / 2), sill + opening.height / 2, windowCenter.z + uz * side * (half - frameWidth / 2));
        makeWindow(frame, `frame:${side < 0 ? 'left' : 'right'}`);
      }
      for (const edge of ['bottom', 'top'] as const) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(opening.width - frameWidth * 2, frameWidth, faces.thickness), frameMatWindow);
        frame.position.set(windowCenter.x, sill + (edge === 'bottom' ? frameWidth / 2 : opening.height - frameWidth / 2), windowCenter.z);
        makeWindow(frame, `frame:${edge}`);
      }
      const glass = new THREE.Mesh(new THREE.BoxGeometry(opening.width - frameWidth * 2, opening.height - frameWidth * 2, glassThickness), glassMatWindow);
      glass.position.set(windowCenter.x, sill + opening.height / 2, windowCenter.z);
      makeWindow(glass, 'glass', false);
      // 窗台顶面 = 声明 sill；厚度借用框宽，沿墙法向两侧各出墙 30mm。
      const sillMesh = new THREE.Mesh(new THREE.BoxGeometry(opening.width, frameWidth, faces.thickness + sillProjection * 2), sillMatWindow);
      sillMesh.position.set(windowCenter.x, sill - frameWidth / 2, windowCenter.z);
      makeWindow(sillMesh, 'sill');
    }
    // 窗台以下实体必须单独补回：splitSegmentByOpenings 只负责 2D 沿墙缺口，
    // 不能把 sill>0 的窗下墙整段删掉。该 panel 与墙盒共用厚度、线别、共墙双面材质和索引。
    if (sill > 0.001) {
      const spandrelA = { x: source.x1 + ux * (wallT - wallHalf), z: source.z1 + uz * (wallT - wallHalf) };
      const spandrelB = { x: source.x1 + ux * (wallT + wallHalf), z: source.z1 + uz * (wallT + wallHalf) };
      const spandrelSpans = computeWallFaceSpans(
        { x1: spandrelA.x, z1: spandrelA.z, x2: spandrelB.x, z2: spandrelB.z },
        rooms,
        faces.thickness / 2 + Math.abs(faces.centerOffset) + 0.02,
      );
      addWallPanel(spandrelA, spandrelB, sill, `${wall.id}:${opening.id}:spandrel`, spandrelSpans);
    }
    // sliding_door 不再补实心板：洞口只留玻璃扇渲染，实心板（doorMat）已按业主裁定删除。
    // 多扇口袋门的门头/过梁藏入吊顶；声明 conceal_header 的洞口同样不单独渲染，避免正常视角露出深色上框。
    const top = sill + wallOpening.height;
    const concealHeader =
      opening.conceal_header === true
      || (opening.type === 'pocket_door' && opening.pocket_frame !== 'single');
    if (!concealHeader && top < height - 0.001) {
      const headA = { x: source.x1 + ux * (wallT - wallHalf), z: source.z1 + uz * (wallT - wallHalf) };
      const headB = { x: source.x1 + ux * (wallT + wallHalf), z: source.z1 + uz * (wallT + wallHalf) };
      if (hasFinishedLeaf) {
        // 成品门的门头是墙的一部分（原回填区连同毛坯洞口以上的墙）：按墙面板出网、进 wallMeshes。
        // 墙面换漆 / 换材质只遍历 wallMeshes 且按 roomId / faceRooms 匹配，走 lintel 会让这一段
        // 在彩色墙预演里仍是素墙色（2026-12-07 独立评审发现）。objectId 沿用 :lintel 后缀。
        const headSpans = computeWallFaceSpans(
          { x1: headA.x, z1: headA.z, x2: headB.x, z2: headB.z },
          rooms,
          faces.thickness / 2 + Math.abs(faces.centerOffset) + 0.02,
        );
        addWallPanel(headA, headB, height - top, `${wall.id}:${opening.id}:lintel`, headSpans, top);
      } else {
        const lintel = createLineMesh(headA, headB, height - top, faces.thickness, materials.lintel({ wall, opening }));
        if (lintel) {
          lintel.position.y = top + (height - top) / 2;
          // 过梁随墙盒平移（face:* 线别；centerline 时为 0）。
          lintel.position.x += boxShift.x;
          lintel.position.z += boxShift.z;
          setSceneObjectMetadata(lintel, 'lintel', `${wall.id}:${opening.id}:lintel`); root.add(lintel); lintels.push(lintel);
        }
      }
    }
  }
  index.openingWallSegments.set(wall.id, wallSegments); index.lintels.set(wall.id, lintels); if (wall.openings?.length) report.unsupported = report.unsupported.filter((entry) => !entry.startsWith(`${wall.id}:`));
}

function glassMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0xbfd8e8, transparent: true, opacity: 0.32, roughness: 0.25, metalness: 0.05, side: THREE.DoubleSide, depthWrite: false });
}

function addSlidingDoorRun(root: THREE.Group, element: SlidingDoorElement, provider: SceneMaterialProvider, existing?: THREE.Group): THREE.Group | null {
  if (element.points.length < 2) return null;
  if (existing) { while (existing.children.length) existing.remove(existing.children[0]); }
  const materials = { ...defaultMaterials(), ...provider };
  const [a, b] = [element.points[0], element.points[1]];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-9) return null;
  const angle = Math.atan2(b.z - a.z, b.x - a.x);
  const nx = -(b.z - a.z) / length;
  const nz = (b.x - a.x) / length;
  const group = existing ?? new THREE.Group();
  setSceneObjectMetadata(group, 'sliding_door_run', element.id);
  group.name = `sliding_door:${element.id}`;
  const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.16), materials.slidingDoorRail(element));
  rail.name = `sliding_door:${element.id}:rail`;
  rail.position.set((a.x + b.x) / 2, element.height + 0.03, (a.z + b.z) / 2);
  rail.rotation.y = angle;
  group.add(rail);
  const panels = element.panels ?? 3;
  const panelWidth = length / panels;
  const frame = 0.025;
  const depth = 0.04;
  const outerWidth = panelWidth - 0.06;
  const paneWidth = outerWidth - 2 * frame;
  const paneHeight = element.height - 2 * frame;
  const frameMaterial = materials.slidingDoorFrame(element);
  const glass = materials.slidingDoorGlass({ element, paneWidth });
  for (let i = 0; i < panels; i++) {
    const along = element.open === false ? (i + 0.5) * panelWidth : length - panelWidth / 2 - (panels - 1 - i) * 0.08;
    const track = i * 0.05 - 0.05;
    const panel = new THREE.Group();
    panel.name = `sliding_door:${element.id}:panel:${i}`;
    const metadata = { objectId: `sliding_door:${element.id}`, hoverable: true, type: 'sliding_door' };
    const pane = new THREE.Mesh(new THREE.BoxGeometry(paneWidth, paneHeight, 0.008), glass);
    pane.userData = metadata;
    pane.name = `sliding_door:${element.id}:pane:${i}`;
    panel.add(pane);
    for (const ySign of [1, -1] as const) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(outerWidth, frame, depth), frameMaterial);
      bar.position.y = ySign * (element.height / 2 - frame / 2);
      bar.userData = metadata;
      bar.name = `sliding_door:${element.id}:bar:${i}:${ySign}`;
      panel.add(bar);
    }
    for (const xSign of [1, -1] as const) {
      const stile = new THREE.Mesh(new THREE.BoxGeometry(frame, paneHeight, depth), frameMaterial);
      stile.position.x = xSign * (outerWidth / 2 - frame / 2);
      stile.userData = metadata;
      stile.name = `sliding_door:${element.id}:stile:${i}:${xSign}`;
      panel.add(stile);
    }
    panel.position.set(a.x + (b.x - a.x) * (along / length) + nx * track, element.height / 2, a.z + (b.z - a.z) * (along / length) + nz * track);
    panel.rotation.y = angle;
    group.add(panel);
  }
  if (!existing) root.add(group);
  return group;
}

// 口袋门（2026-12-02）：四联动长虹玻璃口袋门。复用 sliding_door_run 的轨道/边框/
// 长虹玻璃材质与闭态铺满逻辑；开态门扇无沿向错开、同沿位叠收进口袋侧
// （pocket_side 'start' = points[0] 端，沿位 panelWidth/2 - 0.05；
// 'end' = points[1] 端，沿位 length - panelWidth/2 + 0.05），
// 栈体藏进口袋侧，洞口全开。栈体宽 = 一扇宽（无错开）；
// conceal_track=true 时轨道藏入吊顶，不另渲染黑色上轨。
function addPocketDoorRun(root: THREE.Group, element: PocketDoorElement, provider: SceneMaterialProvider, existing?: THREE.Group): THREE.Group | null {
  if (element.points.length < 2) return null;
  if (existing) { while (existing.children.length) existing.remove(existing.children[0]); }
  const materials = { ...defaultMaterials(), ...provider };
  const [a, b] = [element.points[0], element.points[1]];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-9) return null;
  const angle = Math.atan2(b.z - a.z, b.x - a.x);
  const nx = -(b.z - a.z) / length;
  const nz = (b.x - a.x) / length;
  const group = existing ?? new THREE.Group();
  setSceneObjectMetadata(group, 'pocket_door_run', element.id);
  group.name = `pocket_door:${element.id}`;
  if (!element.conceal_track) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.16), materials.slidingDoorRail(element));
    rail.name = `pocket_door:${element.id}:rail`;
    rail.position.set((a.x + b.x) / 2, element.height + 0.03, (a.z + b.z) / 2);
    rail.rotation.y = angle;
    group.add(rail);
  }
  const panels = element.panels ?? 3;
  const panelWidth = length / panels;
  const frame = 0.025;
  const depth = 0.04;
  const outerWidth = panelWidth - 0.06;
  const paneWidth = outerWidth - 2 * frame;
  const paneHeight = element.height - 2 * frame;
  const frameMaterial = materials.slidingDoorFrame(element);
  const glass = materials.slidingDoorGlass({ element, paneWidth });
  for (let i = 0; i < panels; i++) {
    // 闭态铺满洞口；开态同沿位叠收进口袋侧（无沿向错开，栈体宽 = 一扇宽）。
    const along = element.open === false ? (i + 0.5) * panelWidth : (element.pocket_side === 'end' ? length - panelWidth / 2 + 0.05 : panelWidth / 2 - 0.05);
    const track = i * 0.05 - 0.05;
    const panel = new THREE.Group();
    panel.name = `pocket_door:${element.id}:panel:${i}`;
    const metadata = { objectId: `pocket_door:${element.id}`, hoverable: true, type: 'pocket_door' };
    const pane = new THREE.Mesh(new THREE.BoxGeometry(paneWidth, paneHeight, 0.008), glass);
    pane.userData = metadata;
    pane.name = `pocket_door:${element.id}:pane:${i}`;
    panel.add(pane);
    for (const ySign of [1, -1] as const) {
      // 顶轨隐藏时，门扇上框也一并藏入吊顶，只保留下框和两侧边框。
      if (element.conceal_track && ySign === 1) continue;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(outerWidth, frame, depth), frameMaterial);
      bar.position.y = ySign * (element.height / 2 - frame / 2);
      bar.userData = metadata;
      bar.name = `pocket_door:${element.id}:bar:${i}:${ySign}`;
      panel.add(bar);
    }
    for (const xSign of [1, -1] as const) {
      const stile = new THREE.Mesh(new THREE.BoxGeometry(frame, paneHeight, depth), frameMaterial);
      stile.position.x = xSign * (outerWidth / 2 - frame / 2);
      stile.userData = metadata;
      stile.name = `pocket_door:${element.id}:stile:${i}:${xSign}`;
      panel.add(stile);
    }
    panel.position.set(a.x + (b.x - a.x) * (along / length) + nx * track, element.height / 2, a.z + (b.z - a.z) * (along / length) + nz * track);
    panel.rotation.y = angle;
    group.add(panel);
  }
  // 南挡板 2026-12-15 起为 openings.yaml 的独立 wall_run 对象 kitchen_pocket_door_south_baffle；
  // 本函数不派生、不渲染挡板（缺该对象声明即无挡板，见 config/model/envelope/openings.yaml）。
  if (!existing) root.add(group);
  return group;
}

// 单扇实心吊轨口袋门：门扇开态向 pocket_side 叠收，主卧侧 U 形套板遮住门扇；
// 与厨房四联动长虹玻璃 pocket_door_run 分型，避免把实心门套进玻璃渲染语义。
function addSinglePocketDoorRun(root: THREE.Group, element: SinglePocketDoorElement, provider: SceneMaterialProvider, existing?: THREE.Group): THREE.Group | null {
  const geometry = singlePocketDoorGeometry(element);
  if (!geometry) return null;
  if (existing) { while (existing.children.length) existing.remove(existing.children[0]); }
  const materials = { ...defaultMaterials(), ...provider };
  const group = existing ?? new THREE.Group();
  setSceneObjectMetadata(group, 'single_pocket_door_run', element.id);
  group.name = `single_pocket_door:${element.id}`;

  const rail = new THREE.Mesh(new THREE.BoxGeometry(geometry.rail.length, 0.06, geometry.rail.depth), materials.slidingDoorRail(element));
  rail.name = `single_pocket_door:${element.id}:rail`;
  rail.position.set(geometry.rail.x, element.height + 0.03, geometry.rail.z);
  rail.rotation.y = geometry.angle;
  group.add(rail);

  const leaf = new THREE.Mesh(new THREE.BoxGeometry(geometry.leaf.width, element.height, geometry.leaf.thickness), materials.singlePocketDoorLeaf(element));
  leaf.name = `single_pocket_door:${element.id}:leaf`;
  leaf.userData = { objectId: `single_pocket_door:${element.id}`, hoverable: true, type: 'pocket_door', singlePocketDoorLeaf: true };
  leaf.position.set(geometry.leaf.x, element.height / 2, geometry.leaf.z);
  leaf.rotation.y = geometry.angle;
  group.add(leaf);

  const casingParts: THREE.Mesh[] = [];
  const front = new THREE.Mesh(new THREE.BoxGeometry(geometry.casing.front.width, element.height, geometry.casing.front.thickness), materials.singlePocketDoorCasing(element));
  front.name = `single_pocket_door:${element.id}:casing:front`;
  front.position.set(geometry.casing.front.x, element.height / 2, geometry.casing.front.z);
  front.rotation.y = geometry.angle;
  casingParts.push(front);
  geometry.casing.sides.forEach((side, index) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(side.thickness, element.height, side.depth), materials.singlePocketDoorCasing(element));
    mesh.name = `single_pocket_door:${element.id}:casing:side:${index}`;
    mesh.position.set(side.x, element.height / 2, side.z);
    mesh.rotation.y = geometry.angle;
    casingParts.push(mesh);
  });
  for (const part of casingParts) {
    part.userData = { objectId: `single_pocket_door:${element.id}`, hoverable: false, type: 'single_pocket_door_casing' };
    group.add(part);
  }
  if (!existing) root.add(group);
  return group;
}

// 多联动吊轨推拉门：清玻璃 + 结构板/梁固定轨道；开态仅在 stack_side 端叠收。
// 所有面板/框带/台阶位置来自 MultiPanelSlidingDoorGeometry，动态开门不合批。
function addWetFloorStepMesh(
  group: THREE.Group,
  element: MultiPanelSlidingDoorElement,
  plan: MultiPanelSlidingDoorGeometry,
  step: NonNullable<MultiPanelSlidingDoorAssembly['step']>,
): void {
  const { section } = step;
  const end = { x: plan.end.x, z: plan.end.z };
  const offset = { x: end.x - plan.start.x, z: end.z - plan.start.z };
  const vertices = [
    section.northBottom, section.northTop, section.doorTop, section.dryBottom,
    section.northBottom, section.northTop, section.doorTop, section.dryBottom,
  ].map((point, index) => new THREE.Vector3(
    point.x + (index >= 4 ? offset.x : 0),
    index % 4 === 0 ? step.bottomY : index % 4 === 3 ? step.bottomY : step.topY,
    point.z + (index >= 4 ? offset.z : 0),
  ));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flatMap((point) => [point.x, point.y, point.z]), 3));
  geometry.setIndex([
    1, 5, 6, 1, 6, 2, // 平顶面
    2, 6, 7, 2, 7, 3, // 干区侧小斜面
    3, 7, 4, 3, 4, 0, // 底面
    0, 4, 5, 0, 5, 1, // 北侧竖向
    0, 1, 2, 0, 2, 3, // 西端盖
    4, 7, 6, 4, 6, 5, // 东端盖
  ]);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: DEFAULT_FLOOR,
    roughness: 0.75,
    metalness: 0.05,
    side: THREE.DoubleSide,
  }));
  mesh.name = `multi_panel_sliding_door:${element.id}:wet-floor-step`;
  mesh.userData = {
    // 与门扇/轨道/框带同用宿主裸 id：包高亮、状态上色与工作包反查都直接命中。
    objectId: element.id,
    sourceObjectId: element.id,
    roomId: element.room,
    type: 'wet_floor_step',
    hoverable: false,
    noBatch: true,
    wetFloorStep: true,
    height: step.height,
    bevelWidth: step.bevelWidth,
    topY: step.topY,
    bottomY: step.bottomY,
  };
  mesh.receiveShadow = true;
  group.add(mesh);
}

function addMultiPanelSlidingDoorRun(
  root: THREE.Group,
  element: MultiPanelSlidingDoorElement,
  assembly: MultiPanelSlidingDoorAssembly,
  provider: SceneMaterialProvider,
  existing?: THREE.Group,
): THREE.Group {
  if (existing) { while (existing.children.length) existing.remove(existing.children[0]); }
  const materials = { ...defaultMaterials(), ...provider };
  const group = existing ?? new THREE.Group();
  const geometry = assembly.plan;
  const vertical = assembly.vertical;
  setSceneObjectMetadata(group, element.type, element.id);
  group.name = `multi_panel_sliding_door:${element.id}`;
  group.userData.noBatch = true;
  group.userData.multiPanelSlidingDoorVertical = { ...vertical };
  if (assembly.step) addWetFloorStepMesh(group, element, geometry, assembly.step);

  const rail = new THREE.Mesh(new THREE.BoxGeometry(geometry.track.length, 0.06, geometry.track.depth), materials.slidingDoorRail(element));
  rail.name = `multi_panel_sliding_door:${element.id}:track`;
  rail.position.set(geometry.track.center.x, vertical.trackCenter, geometry.track.center.z);
  rail.rotation.y = geometry.angle;
  rail.userData = { objectId: element.id, hoverable: false, type: 'multi_panel_sliding_door_track', noBatch: true };
  group.add(rail);

  const frameMaterial = materials.slidingDoorFrame(element);
  const postHeight = vertical.postTop - vertical.postBottom;
  for (const [index, point] of [geometry.start, geometry.end].entries()) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.02, postHeight, element.frame_depth), frameMaterial);
    post.name = `multi_panel_sliding_door:${element.id}:frame-post:${index}`;
    post.position.set(
      point.x + geometry.normal.x * element.frame_depth / 2,
      (vertical.postBottom + vertical.postTop) / 2,
      point.z + geometry.normal.z * element.frame_depth / 2,
    );
    post.rotation.y = geometry.angle;
    post.userData = { objectId: element.id, hoverable: false, type: 'multi_panel_sliding_door_frame', noBatch: true };
    group.add(post);
  }

  const frame = 0.025;
  const outerWidth = geometry.panelWidth - 0.06;
  const paneWidth = outerWidth - 2 * frame;
  const paneHeight = element.height - 2 * frame;
  const glass = materials.multiPanelSlidingDoorGlass(element);
  for (const panel of geometry.panels) {
    const leaf = new THREE.Group();
    leaf.name = `multi_panel_sliding_door:${element.id}:panel:${panel.index}`;
    const metadata = { objectId: element.id, hoverable: true, type: element.type, noBatch: true, panelIndex: panel.index };
    const pane = new THREE.Mesh(new THREE.BoxGeometry(paneWidth, paneHeight, element.leaf_thickness), glass);
    pane.name = `multi_panel_sliding_door:${element.id}:pane:${panel.index}`;
    pane.userData = { ...metadata, glass: true, multiPanelSlidingDoorLeaf: true };
    leaf.add(pane);
    for (const ySign of [1, -1] as const) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(outerWidth, frame, element.leaf_thickness), frameMaterial);
      bar.position.y = ySign * (element.height / 2 - frame / 2);
      bar.userData = { ...metadata, multiPanelSlidingDoorLeaf: true };
      bar.name = `multi_panel_sliding_door:${element.id}:bar:${panel.index}:${ySign}`;
      leaf.add(bar);
    }
    for (const xSign of [1, -1] as const) {
      const stile = new THREE.Mesh(new THREE.BoxGeometry(frame, paneHeight, element.leaf_thickness), frameMaterial);
      stile.position.x = xSign * (outerWidth / 2 - frame / 2);
      stile.userData = { ...metadata, multiPanelSlidingDoorLeaf: true };
      stile.name = `multi_panel_sliding_door:${element.id}:stile:${panel.index}:${xSign}`;
      leaf.add(stile);
    }
    leaf.position.set(panel.center.x, (vertical.leafBottom + vertical.leafTop) / 2, panel.center.z);
    leaf.rotation.y = geometry.angle;
    group.add(leaf);
  }
  if (!existing) root.add(group);
  return group;
}

// hinged_glass_door / glass_infill 的构建分支已于 issue #98 第三阶段 S1 删除：
// overlay.yaml 0 元素（DEC-2026-09-07-054 客卫玻璃门取消后 hinged 无声明；glass_infill 从未启用），
// schema 联合类型与各消费点同步退场，见 shared/types.ts SceneElement。

function addCurtain(root: THREE.Group, element: CurtainElement, rooms: ResolvedRoom[], provider: SceneMaterialProvider, index: SceneBuildIndex): void {
  if (element.points.length < 2) return;
  const materials = { ...defaultMaterials(), ...provider };
  // offset 声明式可配（默认 0.12 布帘位）：百叶贴框安装时用更小值，避免与台下柜体干涉
  const points = offsetCurtainPointsInterior(element.points, rooms, element.offset ?? 0.12);
  const gathered = gatheredCurtainSegments(points);
  const height = element.height - 0.1;
  const create = (path: CurtainPoint[], layer: 'sheer' | 'blackout' | 'blinds', variant: 'deployed' | 'gathered', meshHeight = height, y = 0.05, segment: 'left' | 'right' | null = null) => {
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(curtainShape(path, variant === 'gathered' ? 0.12 : 0.04), { depth: meshHeight, bevelEnabled: false, steps: 1 }), materials.curtain({ element, layer, variant }));
    mesh.rotation.x = -Math.PI / 2; mesh.scale.set(1, -1, 1); mesh.position.y = y;
    const objectId = `${element.id}:${layer}:${variant}${segment ? `:${segment}` : ''}`;
    setSceneObjectMetadata(mesh, 'curtain', objectId);
    mesh.userData = { ...mesh.userData, curtainId: element.id, roomId: element.room, layer, variant, segment, state: 'open' };
    root.add(mesh); return mesh;
  };
  const entry: CurtainBuildEntry = { id: element.id, roomId: element.room, kind: element.kind ?? 'sheer_blackout', variants: {} };
  if (entry.kind === 'sheer_blackout') entry.variants = { sheer: { deployed: create(points, 'sheer', 'deployed'), gathered: gathered.map((p, i) => create(p, 'sheer', 'gathered', height, 0.05, i === 0 ? 'left' : 'right')) }, blackout: { deployed: create(points, 'blackout', 'deployed'), gathered: gathered.map((p, i) => create(p, 'blackout', 'gathered', height, 0.05, i === 0 ? 'left' : 'right')) } };
  else { const gatheredHeight = Math.min(0.28, Math.max(0.16, height * 0.08)); entry.variants = { blinds: { deployed: create(points, 'blinds', 'deployed'), gathered: create(points, 'blinds', 'gathered', gatheredHeight, element.height - gatheredHeight) } }; }
  index.curtains.set(element.id, entry);
}

/**
 * 墙脸贴砖带出网（2026-11-07 issue #98 第三阶段 S4：原 `case 'wall_region'`）。
 *
 * mesh 产出方从「SceneBuilder case 分支 + overlay 平级元素」改为「墙对象属性驱动」：
 * 声明住在 config/layout/model-geometry.yaml 的 `wall.finish.tile_bands[]`，这里按带出网。
 * 检视态契约原样保留：userData.inspectionLayer === 'wall-tile'、inspectionInitial 快照、
 * 关闭态按快照恢复（三层隔离铁律——wall-tile / wall-paint / pipe-chase 互不遍历）。
 * userData.type 仍写 'wall_region'：那是**网格语义标签**（面层核查 F08/F09 与审计按它
 * 分类锚点），不是元素类型；元素类型已在 S4 随 schema 退场。
 *
 * 口径未改：along 沿墙折线自 from 端累计；height 是带顶标高；渲染走墙中心线
 * （检视态 depthTest=false 真透视），不加侧向偏移。
 */
function addWallTileBand(
  root: THREE.Group,
  band: WallTileBand,
  wall: WallSegment & { height?: number },
  rooms: ResolvedRoom[],
  report: SceneBuildReport,
): void {
  const id = band.id;
  const polyline: WallSegment[] = wall.segments?.length
    ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 }))
    : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
  // along 插值与总长：与 DXF 导出共用 shared/wall-segments.ts 的单一实现。
  const pointAt = (distance: number): Point | null => pointAlongPolyline(polyline, distance);
  const total = polylineLength(polyline);
  const from = Math.min(band.along[0], band.along[1]);
  const to = Math.max(band.along[0], band.along[1]);
  const bottom = band.bottom ?? 0;
  if (!(total > 0) || from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
    report.unsupported.push(`${id}: wall_region along [${from}, ${to}] is outside wall ${wall.id} (length ${total.toFixed(3)})`);
    return;
  }
  if (!(band.height > bottom)) {
    report.unsupported.push(`${id}: wall_region height ${band.height} must exceed bottom ${bottom}`);
    return;
  }
  const start = pointAt(Math.max(0, from));
  const end = pointAt(Math.min(total, to));
  if (!start || !end) {
    report.unsupported.push(`${id}: wall_region could not resolve along interval on wall ${wall.id}`);
    return;
  }
  // R11 room 语义：贴砖面归属房间（共墙两侧各贴各的脸，预算/审计按 (wall, room) 去重）。
  // 只校验房间存在，不要求中心点（wall_region 不做侧向偏移：渲染仍走墙中心线，
  // 检视态 depthTest=false 真透视，从两侧都能看到砖面带）。
  if (!rooms.some((candidate) => candidate.id === band.room)) {
    report.unsupported.push(`${id}: wall_region references unknown room ${band.room}`);
    return;
  }
  const color = band.color ?? (band.zone === 'covered' ? TILE_COVERED_COLOR : TILE_VISIBLE_COLOR);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: 0.9,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });
  // DEC-2026-10-09-P14：沿折线把 [from,to] 裁成一段段直线。
  // 旧算法直接用「起终点弦」当整块面——直墙上成立，**弧墙（圆角）上不成立**：
  // 圆角墙 w_bath_north（r=1.0 圆角弧 + 直线，沿墙 3.170m）上一条全跨度声明，
  // 弦中点被算成 (1.30,1.60)，离真实墙面 0.50m，整块砖面悬在空中。逐段出网后每块都贴在墙上。
  const clipped = clipAlongSpan(polyline, from, to);
  if (!clipped.length) {
    report.unsupported.push(`${id}: wall_region resolved to a zero-length span on wall ${wall.id}`);
    return;
  }
  const writeMeta = (mesh: THREE.Mesh, part = 0, parts = 1) => {
    // 弧墙上沿折线逐段出网，objectId 必须唯一（parts>1 时加 :sN 后缀），
    // 否则多块共用一个 id，导出与检视都去重不出。
    setSceneObjectMetadata(mesh, 'wall_region', parts > 1 ? `${id}:s${part}` : id);
    mesh.userData = {
      ...mesh.userData,
      wallId: wall.id,
      roomId: band.room,
      along: [from, to],
      bottom,
      zone: band.zone ?? 'visible',
      inspectionLayer: 'wall-tile',
      inspectionVisibleOnly: true,
      inspectionOpacity: TILE_INSPECTION_OPACITY,
      // 关闭态恢复快照：刻意保存初始值而不是硬编码，避免重写 pipe-chase 那套丢初始态的写法。
      inspectionInitial: {
        visible: false,
        opacity: 0.38,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        renderOrder: 0,
        bottom,
      },
    };
    mesh.visible = false;
    root.add(mesh);
  };
  // 逐段出网（DEC-2026-10-09-P14）：每段用自己的中点与旋转角，弧墙上才不会整块飘出去。
  clipped.forEach(({ a, b }, index) => {
    const segSpan = Math.hypot(b.x - a.x, b.z - a.z);
    if (segSpan <= 1e-9) return;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segSpan, band.height - bottom), material);
    mesh.position.set((a.x + b.x) / 2, bottom + (band.height - bottom) / 2, (a.z + b.z) / 2);
    // PlaneGeometry 法线为局部 +Z；绕 Y 旋转使其立起并垂直于墙段走向。
    mesh.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
    writeMeta(mesh, index, clipped.length);
  });
}

/**
 * 墙脸涂装带出网（S4：原 `case 'paint_region'`）。口径与检视态契约同 addWallTileBand；
 * 完成面外偏移由 wallFace 解析器按 line_datum 统一算（原 SceneBuilder 私有常量
 * PAINT_FACE_OFFSET 已收编进 shared/wall-segments.ts 的 wallFaceOffset）。
 */
function addWallPaintBand(
  root: THREE.Group,
  band: WallPaintBand,
  wall: WallSegment & { height?: number },
  rooms: ResolvedRoom[],
  report: SceneBuildReport,
  paintWindows: PaintWindowInput[],
  renderOpenings: ResolvedOpening[],
): void {
  const id = band.id;
  const polyline: WallSegment[] = wall.segments?.length
    ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 }))
    : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
  // along 插值与总长：与 DXF 导出共用 shared/wall-segments.ts 的单一实现。
  const pointAt = (distance: number): Point | null => pointAlongPolyline(polyline, distance);
  const total = polylineLength(polyline);
  const from = Math.min(band.along[0], band.along[1]);
  const to = Math.max(band.along[0], band.along[1]);
  const bottom = band.bottom ?? 0;
  const height = band.height ?? wall.height ?? 2.8;
  if (!(total > 0) || from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
    report.unsupported.push(`${id}: paint_region along [${from}, ${to}] is outside wall ${wall.id} (length ${total.toFixed(3)})`);
    return;
  }
  if (!(height > bottom)) {
    report.unsupported.push(`${id}: paint_region height ${height} must exceed bottom ${bottom}`);
    return;
  }
  const start = pointAt(Math.max(0, from));
  const end = pointAt(Math.min(total, to));
  if (!start || !end) {
    report.unsupported.push(`${id}: paint_region could not resolve along interval on wall ${wall.id}`);
    return;
  }
  const span = Math.hypot(end.x - start.x, end.z - start.z);
  if (span <= 1e-9) {
    report.unsupported.push(`${id}: paint_region resolved to a zero-length span on wall ${wall.id}`);
    return;
  }
  // 朝声明房间侧外偏移：用房间中心点与墙面中点判定墙向量的左右侧（同 doorInwardNormal）。
  const room = rooms.find((candidate) => candidate.id === band.room);
  if (!room) {
    report.unsupported.push(`${id}: paint_region references unknown room ${band.room}`);
    return;
  }
  if (!Number.isFinite(room.x) || !Number.isFinite(room.z)) {
    // 拿不到房间中心点就无法定向偏移；此时若默认某一侧，双面涂漆的两个平面会共面 z-fighting。
    // 宁可让它在这里现形，也不静默产出一层错几何。
    report.unsupported.push(`${id}: paint_region room ${band.room} has no resolved centre (x/z)`);
    return;
  }
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(band.color ?? PAINT_INSPECTION_COLOR),
    roughness: 0.9,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });

  // 门窗洞按实扣除（DEC-2026-10-08-C06）：一段声明拆成多块实刷矩形
  // （门洞 → 左条 + 右条 + 门楣条；窗洞同理）。3D 普通成品门传 finishedDoorCut 派生洞口，
  // 使原回填位置保持连续漆面；成本 / 算量仍传毛坯洞口，本轮暂不统一，范围待业主定。
  // openings 必填：与 server/paint-cost-comparison.ts 的 toPaintWalls 同为
  // 「model-geometry 不写 openings 键 = 无洞」这一声明约定的落地处（两处适配器，
  // 不含第三处）。少了它，3D 里不扣洞而预算里扣，两侧面积分叉。
  const wallInput: PaintWallInput = {
    id: wall.id ?? id,
    x1: wall.x1,
    z1: wall.z1,
    x2: wall.x2,
    z2: wall.z2,
    ...(wall.segments ? { segments: wall.segments } : {}),
    ...(wall.height !== undefined ? { height: wall.height } : {}),
    openings: renderOpenings,
  };
  const scope = computePaintScope([wallInput], [{ id, wall: wall.id ?? id, room: band.room, along: [from, to], bottom, height }], paintWindows);
  const rects = scope.regions[0]?.rects ?? [];

  // DEC-2026-10-09-P14：拆洞得到的每个矩形还要**沿折线再裁成一段段直线**。
  // 旧算法在每个矩形内直接取「起终点弦」当整块面——直墙上成立，弧墙（圆角）上不成立：
  // 圆角墙 w_bath_north（r=1.0 圆角弧 + 直线）上一条全跨度声明，弦中点离真实墙面 0.50m，
  // 整块漆面悬在空中。逐段出网后每块都贴在墙上，且每段各自算法线方向（朝房间侧外偏移）。
  const pieces = rects.flatMap((rect) =>
    clipAlongSpan(polyline, rect.from, rect.to).map(({ a, b }) => ({ rect, a, b })),
  );
  if (!pieces.length) {
    report.unsupported.push(`${id}: paint_region resolved to a zero-length span on wall ${wall.id}`);
    return;
  }

  // 完成面偏移：解析器按墙声明（line_datum + thickness）逐段算——每段按自己的房间侧
  // （segNormal）与轴向取 faceDistance + 8mm 避 z-fighting（centerline 下两面等距，
  // 阶段 1 全墙 = 0.068，与旧全局口径逐值相同；face:* 下两面距离不同，按侧解算才不出错面）。
  // 宿主墙缺声明/声明非法时**不猜基准**（#76 量房未裁前不设默认值）：与「拿不到房间
  // 中心点」同一处理——进 report.unsupported 显形，不静默产出一层错几何（也不抛异常炸掉
  // 整个场景）。生产配置里涂漆/踢脚宿主墙已全部显式声明。
  let pieceOffsets: number[];
  try {
    pieceOffsets = pieces.map(({ a, b }) => {
      const segDir = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const segLeft = { x: -(b.z - a.z) / segDir, z: (b.x - a.x) / segDir };
      const segMid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const segSide = (room.x - segMid.x) * segLeft.x + (room.z - segMid.z) * segLeft.z;
      const segNormal = Math.abs(segSide) > 1e-6 ? (segSide > 0 ? segLeft : { x: -segLeft.x, z: -segLeft.z }) : segLeft;
      return wallFaceOffset(wall, sideOfNormal(segNormal), wallSegmentAxis({ x1: a.x, z1: a.z, x2: b.x, z2: b.z }));
    });
  } catch (error) {
    report.unsupported.push(`${id}: paint_band 宿主墙 ${wall.id} 完成面偏移无法解算（${(error as Error).message}；pending #76 量房裁定前不设默认值），本段不出网`);
    return;
  }
  pieces.forEach(({ rect, a, b }, index) => {
    const segSpan = Math.hypot(b.x - a.x, b.z - a.z);
    if (segSpan <= 1e-9) return;
    const segDx = b.x - a.x;
    const segDz = b.z - a.z;
    const segDir = Math.hypot(segDx, segDz) || 1;
    const segLeft = { x: -segDz / segDir, z: segDx / segDir };
    const segMid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const segSide = (room.x - segMid.x) * segLeft.x + (room.z - segMid.z) * segLeft.z;
    const segNormal = Math.abs(segSide) > 1e-6 ? (segSide > 0 ? segLeft : { x: -segLeft.x, z: -segLeft.z }) : segLeft;
    const faceOffset = pieceOffsets[index];
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segSpan, rect.top - rect.bottom), material);
    mesh.position.set(
      segMid.x + segNormal.x * faceOffset,
      (rect.bottom + rect.top) / 2,
      segMid.z + segNormal.z * faceOffset,
    );
    mesh.rotation.y = Math.atan2(-segDz, segDx);
    // 拆洞 + 弧墙逐段后一段声明对应多个网格，objectId 必须唯一；regionId 仍指向声明本身，
    // 供 inspectPaintRegions 按声明去重（26 段声明的语义不变）。
    const meshId = pieces.length > 1 ? `${id}:s${index}` : id;
    setSceneObjectMetadata(mesh, 'paint_region', meshId);
    mesh.userData = {
      ...mesh.userData,
      wallId: wall.id,
      roomId: band.room,
      regionId: id,
      regionAlong: [from, to],
      along: [rect.from, rect.to],
      // 拆洞后每块矩形有自己的竖向带；审计面据此还原整段声明的竖向范围算毛面积
      rectBottom: rect.bottom,
      inspectionLayer: 'wall-paint',
      inspectionVisibleOnly: true,
      inspectionOpacity: PAINT_INSPECTION_OPACITY,
      // 关闭态恢复快照：保存初始值而不是硬编码，避免重写 pipe-chase 那套丢初始态的写法。
      inspectionInitial: {
        visible: false,
        opacity: 0.38,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        renderOrder: 0,
      },
    };
    mesh.visible = false;
    root.add(mesh);
  });
}

/**
 * bay_sill 构件的贴砖面出网（S4：原 `case 'sill_region'` + `allElements.find` 查找）。
 * 声明住在 openings.yaml 的 `bay_sill.finish.tile[]`，元素间引用（28 处）随之归零。
 */
function addSillTileBand(
  root: THREE.Group,
  band: SillTileBand,
  bay: BaySillElement,
  rooms: ResolvedRoom[],
  walls: Array<WallSegment & { height?: number }>,
  report: SceneBuildReport,
): void {
  const id = band.id;
  const targetWallIds = bay.wallRefs?.length
    ? bay.wallRefs.map((ref) => ref.wallId)
    : ((bay as { walls?: string[] }).walls ?? ((bay as { wall?: string }).wall ? [(bay as { wall?: string }).wall!] : []));
  if (targetWallIds.length === 0) {
    report.unsupported.push(`${id}: sill_region 暂不支持 points-only bay_sill（${bay.id}）`);
    return;
  }
  // bay_sill 的 wallRefs 段自带坐标（服务端 mergeSceneElements 已解析，含被 suppress 的玻璃幕墙），
  // 优先直用；仅裸 walls/wall 引用（未走 merge 的路径）才回退到墙表查找。
  const sourcePolyline: WallSegment[] = bay.wallRefs?.length
    ? bay.wallRefs.flatMap((ref) => ref.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 })))
    : targetWallIds.flatMap((wallId) => {
        const wall = walls.find((candidate) => candidate.id === wallId);
        if (!wall) {
          report.unsupported.push(`${id}: sill_region target references unknown wall ${wallId}`);
          return [];
        }
        return wall.segments?.length
          ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 }))
          : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
      });
  const sourceLength = polylineLength(sourcePolyline);
  if (bay.along && (Math.min(...bay.along) < -1e-9 || Math.max(...bay.along) > sourceLength + 1e-9)) {
    report.unsupported.push(`${id}: bay_sill ${bay.id} along [${bay.along}] outside host wall length ${sourceLength.toFixed(3)}`);
    return;
  }
  const polyline: WallSegment[] = bay.along
    ? clipAlongSpan(sourcePolyline, bay.along[0], bay.along[1]).map(({ a, b }) => ({ x1: a.x, z1: a.z, x2: b.x, z2: b.z }))
    : sourcePolyline;
  // along 插值与总长：与 wall_region / paint_region 分支及 DXF 导出共用
  // shared/wall-segments.ts 的单一实现（原 inline 第五份 pointAt 副本，
  // 2026-11-07 issue #98 第三阶段 S2 删除）。
  const pointAt = (distance: number): Point | null => pointAlongPolyline(polyline, distance);
  const total = polylineLength(polyline);
  if (!(total > 0)) {
    report.unsupported.push(`${id}: sill_region target ${bay.id} resolved to zero-length run`);
    return;
  }
  const from = Math.min(band.along?.[0] ?? 0, band.along?.[1] ?? total);
  const to = Math.max(band.along?.[0] ?? 0, band.along?.[1] ?? total);
  if (from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
    report.unsupported.push(`${id}: sill_region along [${from},${to}] outside target run (length ${total.toFixed(3)})`);
    return;
  }
  const start = pointAt(Math.max(0, from));
  const end = pointAt(Math.min(total, to));
  if (!start || !end) {
    report.unsupported.push(`${id}: sill_region could not resolve along interval on target ${bay.id}`);
    return;
  }
  const span = Math.hypot(end.x - start.x, end.z - start.z);
  if (span <= 1e-9) {
    report.unsupported.push(`${id}: sill_region resolved to a zero-length span`);
    return;
  }
  const color = band.color ?? (band.zone === 'covered' ? TILE_COVERED_COLOR : TILE_VISIBLE_COLOR);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: 0.9,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });
  // DEC-2026-10-09-P14：沿折线把 [from,to] 裁成一段段直线。
  // 旧算法直接用「起终点弦」当整块面——直墙上成立，**弧墙（圆角）上不成立**：
  // 真实案例 mbath_north_waterproof_ledge 挂在 w_bath_north（r=1.0 圆角弧 + 直线），
  // 弦中点被算到 (1.30,1.60)，离真实墙面 0.50m，整块砖面悬在空中。逐段出网后每块都贴在墙上。
  const clipped = clipAlongSpan(polyline, from, to);
  if (!clipped.length) {
    report.unsupported.push(`${id}: sill_region resolved to a zero-length span`);
    return;
  }
  const geometry = bay.wallRefs?.length
    ? buildBaySillGeometry(bay.wallRefs, rooms, bay.depth, bay.front_path, bay.along)
    : undefined;
  const writeMeta = (mesh: THREE.Mesh, kind: 'sill-front' | 'sill-top' | 'sill-underside', bottom: number, part = 0, parts = 1) => {
    // DEC-2026-10-09-P14：弧墙上沿折线逐段出网，objectId 必须唯一（parts>1 时加 :sN 后缀），
    // 否则多块共用一个 id，导出与检视都去重不出。
    setSceneObjectMetadata(mesh, 'sill_region', parts > 1 ? `${id}:s${part}` : id);
    mesh.userData = {
      ...mesh.userData,
      wallId: targetWallIds[0],
      elementId: bay.id,
      roomId: band.room,
      kind,
      along: [from, to],
      bottom,
      zone: band.zone ?? 'visible',
      inspectionLayer: 'wall-tile',
      inspectionVisibleOnly: true,
      inspectionOpacity: TILE_INSPECTION_OPACITY,
      inspectionInitial: {
        visible: false,
        opacity: 0.38,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        renderOrder: 0,
        bottom,
      },
    };
    mesh.visible = false;
    root.add(mesh);
  };
  if (band.face === 'front') {
    // 竖面必须落在 bay footprint 的室内前缘（frontPath），不能落在玻璃/墙线上。
    // 旧实现把 front 画在墙线上，既会把「室内矮墙正面」误判成盖住窗洞，也会让 3D 与
    // computePaintSillScope 的前缘几何分叉。along 仍按宿主墙的累计长度声明，按比例映射到前缘。
    if (!geometry) {
      report.unsupported.push(`${id}: sill_region face=front 需要 target 带 resolved wallRefs`);
      return;
    }
    const frontPolyline: WallSegment[] = geometry.frontPath.slice(0, -1).map((point, index) => ({
      x1: point.x, z1: point.z, x2: geometry.frontPath[index + 1].x, z2: geometry.frontPath[index + 1].z,
    }));
    const frontTotal = polylineLength(frontPolyline);
    if (!(frontTotal > 0)) {
      report.unsupported.push(`${id}: sill_region frontPath resolved to zero-length run`);
      return;
    }
    const frontFrom = from / total * frontTotal;
    const frontTo = to / total * frontTotal;
    const frontClipped = clipAlongSpan(frontPolyline, frontFrom, frontTo);
    if (!frontClipped.length) {
      report.unsupported.push(`${id}: sill_region frontPath resolved to a zero-length span`);
      return;
    }
    frontClipped.forEach(({ a, b }, index) => {
      const segSpan = Math.hypot(b.x - a.x, b.z - a.z);
      if (segSpan <= 1e-9) return;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segSpan, bay.height), material);
      mesh.position.set((a.x + b.x) / 2, bay.sill + bay.height / 2, (a.z + b.z) / 2);
      mesh.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
      writeMeta(mesh, 'sill-front', bay.sill, index, frontClipped.length);
    });
    return;
  }
  if (band.face === 'underside') {
    // DEC-2026-10-09-P09：飘窗盒**底面**（朝下、标高 = target.sill）。业主 2026-10-09
    // 裁定厨房上飘窗整体贴砖，「底面肯定要的，以现实使用的合理度为准」——高飘窗
    // （sill 2.12m）的底面是抬头可见的实体面，只贴竖面会留一片没人管的面。
    // 几何必须与 paint_sill_region 的 underside 同源：buildBaySillGeometry 的
    // footprint + applyPlanFootprint 映射，否则「预算算的面积」与「模型里的面」不重合
    // （真实飘窗脚印 z=[1.10,2.20] 曾因只写 rotation.x 被打到 z=[-2.20,-1.10]）。
    if (!bay.wallRefs?.length) {
      report.unsupported.push(`${id}: sill_region face=underside 需要 target 带 resolved wallRefs`);
      return;
    }
    const geometry = buildBaySillGeometry(bay.wallRefs, rooms, bay.depth, bay.front_path, bay.along);
    const shape = new THREE.Shape();
    shape.moveTo(geometry.outline[0].x, geometry.outline[0].z);
    for (const point of geometry.outline.slice(1)) shape.lineTo(point.x, point.z);
    shape.closePath();
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
    applyPlanFootprint(mesh);
    mesh.position.y = bay.sill;
    writeMeta(mesh, 'sill-underside', bay.sill);
    return;
  }
  // 水平台面：自墙线向房间侧延伸 target.depth，顶面标高 = target.sill + target.height
  const room = rooms.find((candidate) => candidate.id === band.room);
  if (!room) {
    report.unsupported.push(`${id}: sill_region face=top references unknown room ${band.room}`);
    return;
  }
  if (!Number.isFinite(room.x) || !Number.isFinite(room.z)) {
    report.unsupported.push(`${id}: sill_region face=top room ${band.room} has no resolved centre (x/z)`);
    return;
  }
  // 逐段出网（DEC-2026-10-09-P14）：每段各自算法线方向，弧墙上才不会整块飘出去。
  clipped.forEach(({ a, b }, index) => {
    const segSpan = Math.hypot(b.x - a.x, b.z - a.z);
    if (segSpan <= 1e-9) return;
    const segMid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const left = { x: -(b.z - a.z) / segSpan, z: (b.x - a.x) / segSpan };
    const side = (room.x - segMid.x) * left.x + (room.z - segMid.z) * left.z;
    const normal = Math.abs(side) > 1e-6 ? (side > 0 ? left : { x: -left.x, z: -left.z }) : left;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segSpan, bay.depth), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(segMid.x + normal.x * (bay.depth / 2), bay.sill + bay.height, segMid.z + normal.z * (bay.depth / 2));
    writeMeta(mesh, 'sill-top', bay.sill + bay.height, index, clipped.length);
  });
}

/**
 * bay_sill 构件的涂装面出网（S4：原 `case 'paint_sill_region'`）。
 * 几何与算量共用 computePaintSillScope（shared/paint-sill-scope.ts 唯一算法源）。
 */
function addSillPaintBand(
  root: THREE.Group,
  band: SillPaintBand,
  bay: BaySillElement,
  rooms: ResolvedRoom[],
  walls: Array<WallSegment & { height?: number }>,
  ceilingZones: CeilingZoneSpec[],
  report: SceneBuildReport,
): void {
  const id = band.id;
  const room = rooms.find((candidate) => candidate.id === band.room);
  if (!bay.wallRefs?.length || !room) {
    report.unsupported.push(`${id}: paint_sill_region requires bay_sill ${bay.id} with resolved wallRefs and room ${band.room}`);
    return;
  }
  const geometry = buildBaySillGeometry(bay.wallRefs, rooms, bay.depth, bay.front_path, bay.along);
  // element 由宿主构件给出（S4 前是声明的 element: 引用，现在声明就住在构件里）——
  // dedupeAdjacentBayCaps 靠它把「自己」从相邻构件表里排除。
  const scope = computePaintSillScope({ ...band, element: bay.id }, geometry, bay, room, ceilingZones, walls);
  report.unsupported.push(...scope.warnings);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(band.color ?? PAINT_INSPECTION_COLOR),
    roughness: 0.9,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });
  scope.surfaces.forEach((surface) => {
    let mesh: THREE.Mesh;
    if (surface.kind === 'underside') {
      const shape = new THREE.Shape();
      shape.moveTo(surface.points[0].x, surface.points[0].z);
      for (const point of surface.points.slice(1)) shape.lineTo(point.x, point.z);
      shape.closePath();
      mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
      // 底面必须与 bay_sill 本体同位同形：本体用 rotation.x=-PI/2 + scale.y=-1 把
      // 平面 Shape(x,z) 原样升到世界 (x,z)。只写 rotation.x 会把 z 翻成负值——
      // 真实飘窗脚印 z=[1.10,2.20] 曾被打到 z=[-2.20,-1.10]，预算里算了 2.536㎡
      // 却盖不到目标实体。故两处共用同一个映射函数。
      applyPlanFootprint(mesh);
      mesh.position.y = surface.bottom;
    } else {
      const [a, b] = surface.points;
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(span, surface.top - surface.bottom), material);
      mesh.position.set((a.x + b.x) / 2, (surface.top + surface.bottom) / 2, (a.z + b.z) / 2);
      mesh.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
    }
    setSceneObjectMetadata(mesh, 'paint_sill_region', surface.id);
    mesh.userData = {
      ...mesh.userData,
      regionId: id,
      elementId: bay.id,
      roomId: band.room,
      face: surface.kind,
      // 供审计区分「墙平面 / 构件水平面 / 构件垂直面」：水平面只有面积有意义，
      // 不能套墙的面积÷高公式去反推一段墙长（曾把 4.198㎡ 变成 4,198,000,003.81m）。
      surfaceOrientation: surface.kind === 'underside' ? 'horizontal' : 'vertical',
      // 立面给真实标高（bottom/top），审计据此算带高与长度；水平面 bottom===top。
      bottom: surface.bottom,
      top: surface.top,
      finish: band.finish,
      areaSqm: surface.areaSqm,
      occludedAreaSqm: surface.occludedAreaSqm,
      inspectionLayer: 'wall-paint',
      inspectionVisibleOnly: true,
      inspectionOpacity: PAINT_INSPECTION_OPACITY,
      inspectionInitial: { visible: false, opacity: 0.38, transparent: true, depthTest: true, depthWrite: false, renderOrder: 0 },
    };
    mesh.visible = false;
    root.add(mesh);
  });
}

function addOverlayElement(root: THREE.Group, element: Exclude<SceneElement, { type: 'wall' }>, report: SceneBuildReport, rooms: ResolvedRoom[], provider: SceneMaterialProvider, index: SceneBuildIndex, walls: Array<WallSegment & { height?: number }> = [], paintWindows: PaintWindowInput[] = [], ceilingZones: CeilingZoneSpec[] = [], multiPanelSlidingDoorGeometries?: ReadonlyMap<string, MultiPanelSlidingDoorGeometry>, multiPanelSlidingDoorAssemblies?: ReadonlyMap<string, MultiPanelSlidingDoorAssembly>): void {
  const id = element.id;
  switch (element.type) {
    case 'floor_region': {
      if (element.points.length < 3) return;
      const material = new THREE.MeshStandardMaterial({
        color: DEFAULT_FLOOR,
        roughness: 0.75,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(roundedShape(element.points)), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = FLOOR_Y;
      mesh.receiveShadow = true;
      setSceneObjectMetadata(mesh, element.type, id);
      mesh.userData.roomId = element.room;
      mesh.userData.follow = element.follow;
      root.add(mesh);
      return;
    }
    case 'bay_sill': {
      if (element.points.length < 2) return;
      const geometry = element.wallRefs
        ? buildBaySillGeometry(element.wallRefs, rooms, element.depth, element.front_path, element.along)
        : { outline: element.points, segments: [] };
      const shape = new THREE.Shape();
      shape.moveTo(geometry.outline[0].x, geometry.outline[0].z);
      for (const point of geometry.outline.slice(1)) shape.lineTo(point.x, point.z);
      shape.closePath();
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: element.height, bevelEnabled: false, steps: 1 }), new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.9 }));
      applyPlanFootprint(mesh);
      mesh.position.y = element.sill;
      setSceneObjectMetadata(mesh, element.type, id);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      // 面层配方（S4 下沉）：sill_region(20)/paint_sill_region(8) 不再是平级元素，而是构件
      // 自己的 finish.tile[] / finish.paint[]——出网方从 case 分支改为对象属性驱动，
      // 元素间引用 28 → 0（原 allElements.find 查找整段删除）。
      for (const band of element.finish?.tile ?? []) {
        addSillTileBand(root, band, element, rooms, walls, report);
      }
      for (const band of element.finish?.paint ?? []) {
        addSillPaintBand(root, band, element, rooms, walls, ceilingZones, report);
      }
      return;
    }
    case 'wall_run': {
      // 墙厚按 wall_run 自己的声明解算（2026-11-29 阶段 1：与 model-geometry 墙一视同仁，
      // envelope schema 必填）。face:* 线别下盒中心随声明面平移（centerline 时为 0）。
      // 2026-12-15：可选 color / roughness 来自声明（口袋门南挡板木饰面 #b79e7c / 0.6）；
      // 未声明时保持原默认漆色与 0.85，旧 wall_run 行为不变。
      const faces = wallFaces(element);
      const shift = centerOffsetVector(element);
      const material = new THREE.MeshStandardMaterial({
        color: element.color ?? DEFAULT_PAINT,
        roughness: element.roughness ?? 0.85,
      });
      const runMeshes = addLineMeshes(root, element.points, element.height, faces.thickness, material, element.type, id);
      for (const mesh of runMeshes) {
        mesh.position.x += shift.x;
        mesh.position.z += shift.z;
      }
      return;
    }
    case 'wall_fill': {
      // 墙面找平/填平层：宿主墙结构不动，只在声明房间侧补出完成面厚度。
      // 与 wall_corner_fill 一样只出渲染网格，不进碰撞墙表；沿墙区间/墙侧必须显式声明。
      const wall = walls.find((candidate) => candidate.id === element.wall);
      if (!wall) {
        report.unsupported.push(`${id}: wall_fill references unknown wall ${element.wall}`);
        return;
      }
      const room = rooms.find((candidate) => candidate.id === element.room);
      if (!room) {
        report.unsupported.push(`${id}: wall_fill references unknown room ${element.room}`);
        return;
      }
      const polyline: WallSegment[] = wall.segments?.length
        ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 }))
        : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
      const total = polylineLength(polyline);
      const from = Math.min(element.along[0], element.along[1]);
      const to = Math.max(element.along[0], element.along[1]);
      if (!(total > 0) || from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
        report.unsupported.push(`${id}: wall_fill along [${from}, ${to}] is outside wall ${element.wall} (length ${total.toFixed(3)})`);
        return;
      }
      if (!(element.height > element.bottom) || !(element.thickness > 0)) {
        report.unsupported.push(`${id}: wall_fill requires height > bottom and thickness > 0`);
        return;
      }
      const clipped = clipAlongSpan(polyline, from, to);
      const wallElement: Extract<SceneElement, { type: 'wall' }> = {
        type: 'wall',
        id: wall.id ?? element.wall,
        x1: wall.x1,
        z1: wall.z1,
        x2: wall.x2,
        z2: wall.z2,
        ...(wall.thickness !== undefined ? { thickness: wall.thickness } : {}),
        ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}),
      };
      const material = provider.wall?.({ element: wallElement, shaft: false }) ?? new THREE.MeshStandardMaterial({ color: DEFAULT_PAINT, roughness: 0.85 });
      const sideDirection: Record<WallSide, { x: number; z: number }> = {
        north: { x: 0, z: -1 },
        south: { x: 0, z: 1 },
        east: { x: 1, z: 0 },
        west: { x: -1, z: 0 },
      };
      clipped.forEach((segment, index) => {
        const dx = segment.b.x - segment.a.x;
        const dz = segment.b.z - segment.a.z;
        const length = Math.hypot(dx, dz);
        if (length <= 1e-9) return;
        const tangent = { x: dx / length, z: dz / length };
        const left = { x: -tangent.z, z: tangent.x };
        const right = { x: -left.x, z: -left.z };
        const authored = sideDirection[element.wall_side];
        const normal = left.x * authored.x + left.z * authored.z >= right.x * authored.x + right.z * authored.z ? left : right;
        const axis = wallSegmentAxis({ x1: segment.a.x, z1: segment.a.z, x2: segment.b.x, z2: segment.b.z });
        let faceOffset: number;
        try {
          faceOffset = faceDistance(wall, element.wall_side, axis);
        } catch (error) {
          report.unsupported.push(`${id}: wall_fill 完成面距离解不出（${(error as Error).message}）`);
          return;
        }
        const offset = faceOffset + element.thickness / 2;
        const a = { x: segment.a.x + normal.x * offset, z: segment.a.z + normal.z * offset };
        const b = { x: segment.b.x + normal.x * offset, z: segment.b.z + normal.z * offset };
        const meshes = addLineMeshes(root, [a, b], element.height - element.bottom, element.thickness, material, element.type, `${id}:${index}`, element.bottom);
        for (const mesh of meshes) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });
      return;
    }
    case 'skirting_region': {
      // 踢脚线常显条带（DEC-2026-10-28-R02）：与墙特征面层（wall.finish.*）的检视态不同，
      // 本类型在正常视图里就可见：不透明、贴房间侧墙面（wallFaceOffset 解析器输出，半墙厚 + 8mm，
      // 约等于瓷砖条带出墙面厚度）、门洞处由 splitSegmentByOpenings 实扣断开。
      // 高度不得在代码里写死：element.height 必填（类型与 overlay schema 均无默认值），
      // 读不到合法高度时 fail-closed 报 unsupported，不静默用一个数顶上。
      // 碰撞：按 AGENTS.md 新类型评估，本类型是墙脚薄片饰面，与 floor_region/bay_sill 同款
      // 不需要碰撞（不参与 extractCollisionWalls 的墙/幕墙清单）。
      const wall = walls.find((candidate) => candidate.id === element.wall);
      if (!wall) {
        report.unsupported.push(`${id}: skirting_region references unknown wall ${element.wall}`);
        return;
      }
      const room = rooms.find((candidate) => candidate.id === element.room);
      if (!room) {
        report.unsupported.push(`${id}: skirting_region references unknown room ${element.room}`);
        return;
      }
      if (!Number.isFinite(room.x) || !Number.isFinite(room.z)) {
        report.unsupported.push(`${id}: skirting_region room ${element.room} has no resolved centre (x/z)`);
        return;
      }
      const polyline: WallSegment[] = wall.segments?.length
        ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 }))
        : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
      const total = polyline.reduce((sum, segment) => sum + Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1), 0);
      const from = Math.min(element.along[0], element.along[1]);
      const to = Math.max(element.along[0], element.along[1]);
      const bottom = element.bottom ?? 0;
      const height = element.height;
      if (!(total > 0) || from < -1e-9 || to > total + 1e-9 || to - from <= 1e-9) {
        report.unsupported.push(`${id}: skirting_region along [${from}, ${to}] is outside wall ${element.wall} (length ${total.toFixed(3)})`);
        return;
      }
      if (!(height > bottom)) {
        report.unsupported.push(`${id}: skirting_region height ${height} must exceed bottom ${bottom} (height is data, never defaulted in code)`);
        return;
      }
      const clipped = clipAlongSpan(polyline, from, to);
      if (!clipped.length) {
        report.unsupported.push(`${id}: skirting_region resolved to a zero-length span on wall ${element.wall}`);
        return;
      }
      // 完成面偏移同样走 wallFaceOffset 解析器（S4 收编私有常量；2026-11-29 阶段 1 起按墙
      // 声明 line_datum + thickness 逐段解算）：宿主墙缺声明/声明非法时显形不出网，不猜基准
      // （#76 未裁前不设默认值）。
      let subOffsets: number[];
      try {
        subOffsets = clipped.map(({ a, b }) => {
          const segDir = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          const segLeft = { x: -(b.z - a.z) / segDir, z: (b.x - a.x) / segDir };
          const segMid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
          const segSide = (room.x - segMid.x) * segLeft.x + (room.z - segMid.z) * segLeft.z;
          const segNormal = Math.abs(segSide) > 1e-6 ? (segSide > 0 ? segLeft : { x: -segLeft.x, z: -segLeft.z }) : segLeft;
          return wallFaceOffset(wall, sideOfNormal(segNormal), wallSegmentAxis({ x1: a.x, z1: a.z, x2: b.x, z2: b.z }));
        });
      } catch (error) {
        report.unsupported.push(`${id}: skirting_region 宿主墙 ${element.wall} 完成面偏移无法解算（${(error as Error).message}），本段不出网`);
        return;
      }
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(element.color ?? DEFAULT_PAINT),
        roughness: 0.9,
        side: THREE.DoubleSide,
      });
      let pieceIndex = 0;
      for (let clippedIndex = 0; clippedIndex < clipped.length; clippedIndex++) {
        const { a, b } = clipped[clippedIndex];
        const renderOpenings = finishedDoorOpenings(wall);
        const subsegments = renderOpenings.length
          ? splitSegmentByOpenings({ x1: a.x, z1: a.z, x2: b.x, z2: b.z }, renderOpenings)
          : [{ x1: a.x, z1: a.z, x2: b.x, z2: b.z }];
        for (const sub of subsegments) {
          const segSpan = Math.hypot(sub.x2 - sub.x1, sub.z2 - sub.z1);
          if (segSpan <= 1e-9) continue;
          const segDx = sub.x2 - sub.x1;
          const segDz = sub.z2 - sub.z1;
          const segDir = Math.hypot(segDx, segDz) || 1;
          const segLeft = { x: -segDz / segDir, z: segDx / segDir };
          const segMid = { x: (sub.x1 + sub.x2) / 2, z: (sub.z1 + sub.z2) / 2 };
          const segSide = (room.x - segMid.x) * segLeft.x + (room.z - segMid.z) * segLeft.z;
          const segNormal = Math.abs(segSide) > 1e-6 ? (segSide > 0 ? segLeft : { x: -segLeft.x, z: -segLeft.z }) : segLeft;
          const skirtFaceOffset = subOffsets[clippedIndex];
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segSpan, height - bottom), material);
          mesh.position.set(
            segMid.x + segNormal.x * skirtFaceOffset,
            bottom + (height - bottom) / 2,
            segMid.z + segNormal.z * skirtFaceOffset,
          );
          mesh.rotation.y = Math.atan2(-segDz, segDx);
          mesh.receiveShadow = true;
          const meshId = pieceIndex === 0 ? id : `${id}:s${pieceIndex}`;
          setSceneObjectMetadata(mesh, element.type, meshId);
          mesh.userData = {
            ...mesh.userData,
            wallId: element.wall,
            roomId: element.room,
            regionId: id,
            regionAlong: [from, to],
            bottom,
            height,
            lengthM: segSpan,
          };
          mesh.visible = true;
          root.add(mesh);
          pieceIndex += 1;
        }
      }
      if (pieceIndex === 0) {
        report.unsupported.push(`${id}: skirting_region resolved to no visible piece on wall ${element.wall} (fully blocked by openings)`);
      }
      return;
    }
    case 'curtain_run': {
      if (element.points.length < 2) return;
      const materials = { ...defaultMaterials(), ...provider };
      const buildMesh = (points: CurtainPoint[], objectId: string, metadata?: Record<string, unknown>, exportName = objectId): THREE.Mesh => {
        const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(curtainRibbonShape(points, element.closed ?? false), { depth: element.height, bevelEnabled: false, steps: 1 }), materials.curtainRun(element));
        mesh.rotation.x = -Math.PI / 2;
        mesh.scale.set(1, -1, 1);
        setSceneObjectMetadata(mesh, element.type, objectId, exportName);
        mesh.userData = { ...mesh.userData, ...metadata };
        mesh.receiveShadow = true;
        return mesh;
      };
      if (!element.parts?.length) {
        root.add(buildMesh(element.points, id));
        return;
      }
      const group = new THREE.Group();
      setSceneObjectMetadata(group, element.type, id);
      root.add(group);
      for (const part of element.parts) {
        if (part.points.length < 2) continue;
        const partName = `${id}:part=${part.id}`;
        const mesh = buildMesh(part.points, id, {
          wallId: part.wallRefs.length === 1 ? part.wallRefs[0] : part.wallRefs.join('|'),
          wallRefs: part.wallRefs,
          partId: part.id,
        }, partName);
        group.add(mesh);
      }
      return;
    }
    case 'shower_screen': {
      const materials = { ...defaultMaterials(), ...provider };
      addLineMeshes(root, element.points, element.height, 0.025, materials.showerScreen(element), element.type, id);
      return;
    }
    case 'railing_run': {
      const result = buildRailingGeometry(id, element.points, element.height);
      if (!result) return;
      root.add(result.group);
      return;
    }
    case 'sliding_door_run':
      addSlidingDoorRun(root, element, provider, undefined);
      return;
    case 'pocket_door_run':
      addPocketDoorRun(root, element, provider, undefined);
      return;
    case 'single_pocket_door_run':
      addSinglePocketDoorRun(root, element, provider, undefined);
      return;
    case 'multi_panel_sliding_door_run': {
      const assembly = multiPanelSlidingDoorAssemblies?.get(element.id);
      if (!assembly) throw new Error(`多联动推拉门 ${element.id}: 缺少共享组件 pre-pass，拒绝渲染`);
      addMultiPanelSlidingDoorRun(root, element, assembly, provider);
      return;
    }
    case 'frosted_privacy': {
      if (element.points.length < 2) return;
      const materials = { ...defaultMaterials(), ...provider };
      // Frosted film sits on the glass-side of the curtain-wall path; the blind remains on the room-side.
      const side = element.points.at(-1)!.x === element.points[0].x ? -1 : 1;
      const offset = element.offset ?? 0.06;
      const filmPoints = element.points.map((point) => ({ ...point, x: point.x + side * offset }));
      addLineMeshes(root, filmPoints, element.height, 0.012, materials.frostedPrivacy(element), element.type, id, element.sill ?? 0.01);
      return;
    }
    case 'curtain':
      addCurtain(root, element, rooms, provider, index);
      return;
    case 'pipe_box': {
      // 墙锚包管出正常贴砖实体；无墙锚的主卫/厨房盒仍只留拆改幽灵体。
      // 碰撞：不需要（贴墙角盒，不占通道）；正常/检视双现共用同一解算结果。
      const wallGeometry = index.pipeBoxWallGeometries.get(id);
      if (!wallGeometry) return;
      const rootGroup = buildPipeBoxNicheNormal(element, wallGeometry, index.pipeBoxNicheGeometries.get(id));
      root.add(rootGroup);
      return;
    }
    case 'surface_strip':
    case 'demo_door':
    case 'demo_railing':
      // 拆改检视层专属声明：面积剥离 / 待拆门体 / 待拆栏杆，只在检视层显示，
      // 正常视图不渲染、不进碰撞/DXF/算量。
      return;
    default: {
      const exhaustive: never = element;
      report.unsupported.push(`${id}: unsupported element ${(exhaustive as { type: string }).type}`);
    }
  }
}

interface FurnitureBuildContext {
  ceiling?: FurnishingCeilingContext;
  materialProvider?: SceneMaterialProvider;
}

function buildFurniture(item: FurnishingsYaml[string][number], condensateChain?: CondensateChainGeometry, hosts?: ReadonlyMap<string, PlacementItem>, context?: FurnitureBuildContext): THREE.Group | null {
  // 主卫冷凝链三件走锚定链几何；其余全部委托 FixtureFactory 单一建模入口。
  // 竖向缩放、支撑脸锚定、duct_cover 的 host_top 派生在此只有一份实现，3D 与 verify 不再分叉。
  if (item.type === 'condensate_pipe_ac_outlet') return condensateChain ? buildCondensateAcOutlet(condensateChain) : null;
  if (item.type === 'mb_vanity_pvc_wardrobe_entry') return condensateChain ? buildCondensateWardrobeEntry(condensateChain) : null;
  if (item.type === 'mb_vanity_pvc_service_chase') return condensateChain ? buildCondensateServiceChase(condensateChain) : null;
  const model = buildFurnishingModel(item, hosts, context?.ceiling);
  if (model && context?.materialProvider?.furnitureGlass) {
    model.traverse((object) => {
      if (!(object as THREE.Mesh).isMesh || object.userData.materialRole !== 'fluted_glass') return;
      const paneWidth = object.userData.glassPaneWidth;
      if (typeof paneWidth !== 'number' || !Number.isFinite(paneWidth) || paneWidth <= 0) {
        throw new Error(`家具 ${item.id ?? item.type} 长虹玻璃缺 glassPaneWidth，无法按玻璃宽度设置竖纹`);
      }
      const previous = (object as THREE.Mesh).material;
      const tint = object.userData.glassTint;
      (object as THREE.Mesh).material = context.materialProvider!.furnitureGlass!({ paneWidth, tint: typeof tint === 'number' ? tint : undefined });
      if (previous instanceof THREE.Material) previous.dispose();
    });
  }
  return model;
}

function addCeilingZones(root: THREE.Group, zones: CeilingZoneSpec[], rooms: ResolvedRoom[], report: SceneBuildReport): void {
  // 设备舱物化（第 2 步）：框边开孔由舱风口投影派生注入后再建几何；幂等。
  zones = materializeCeilingBays(zones as CeilingZone[]) as CeilingZoneSpec[];
  for (const zone of zones) {
    const group = buildCeilingZone(zone, rooms.find((room) => room.id === zone.room)?.height ?? 2.8);
    if (!group) continue;
    const objectId = `ceiling:${zone.id}`;
    setSceneObjectMetadata(group, 'ceiling_zone', objectId);
    group.userData.roomId = zone.room;
    group.userData.ceiling = {
      area: zone.area,
      thickness: zone.thickness,
      corner_radius: zone.corner_radius,
      corner_radii: zone.corner_radii,
      concave_fillets: zone.concave_fillets,
      wave_edge: zone.wave_edge,
      frame: zone.frame,
      buckle_panel: zone.buckle_panel,
      inspection_layer: zone.inspection_layer,
      inspection_opacity: zone.inspection_opacity,
      trade: zone.trade,
      type: zone.type,
      room: zone.room,
    };
    let meshIndex = 0;
    group.traverse((object) => {
      if (!(object as THREE.Mesh).isMesh) return;
      const part = typeof object.userData.part === 'string' ? object.userData.part : 'part';
      setSceneObjectMetadata(object, 'ceiling_zone_solid', objectId, `${objectId}:${part}:${meshIndex}`);
      object.userData.roomId = zone.room;
      object.userData.ceiling = group.userData.ceiling;
      meshIndex++;
    });
    root.add(group);
    report.ceilingZones++;
  }
}

function addPlatform(root: THREE.Group, platform: ScenePlatform): THREE.Mesh {
  const height = platform.height ?? 0.15;
  const points = platform.points ?? [];
  const hasRoundedCorners = points.some((point) => point.radius !== undefined);
  const geometry = hasRoundedCorners
    ? new THREE.ExtrudeGeometry(roundedShape(points), { depth: height, bevelEnabled: false })
    : new THREE.BoxGeometry(platform.width, height, platform.depth);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8 }),
  );
  if (hasRoundedCorners) {
    mesh.rotation.x = -Math.PI / 2;
  } else {
    mesh.position.set(platform.x, height / 2, platform.z);
  }
  setSceneObjectMetadata(mesh, 'platform', 'platform_boundary');
  mesh.userData.roomId = platform.id;
  mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

function addHvacEntities(root: THREE.Group, projection: ProjectRenderFactsProjection | undefined, sources: HvacBuilderSources | undefined, report: SceneBuildReport): HvacEntityIndex {
  const { index, diagnostics } = buildHvacGeometry(root, projection, sources);
  // issue #98 S1（E7）：暖通 anchor 解析失败走同一 placementDiagnostics 通道显形——
  // 禁止 HvacBuilder 式静默 continue（projection-only 源曾静默丢 6/47 个 power anchor，
  // 导出检查还自产期望集报 ready=true，A §2c/§4.1）。
  for (const diagnostic of diagnostics) report.placementDiagnostics.push(`hvac: ${diagnostic}`);
  return index;
}

const MAX_EXPORT_NAME_LENGTH = 63;
const FIXTURE_MATERIAL_ROLES = new Set([
  'cabinet_body', 'door_front', 'door_seam', 'drawer_front', 'back_panel',
  'frame', 'top_filler', 'plinth', 'shelf', 'hardware', 'countertop', 'end_panel',
  'tv_frame', 'tv_screen', 'fixture_diffuser', 'fixture_track', 'fixture_metal', 'cooktop_burner', 'cooktop_surface',
  'cove_light', 'ceramic', 'mirror', 'fabric', 'weight_plate', 'upholstery',
  'floor_protection', 'cabinet_foot', 'cabinet_support', 'safety_bar', 'railing', 'hvac_coordination_cover', 'hvac_cover',
  'walnut_panel', 'screen_frame', 'fluted_glass', 'led_strip',
]);

function stableFurnitureNameHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function furnitureChildExportName(objectId: string, child: THREE.Object3D, childIndex: number): string {
  const originalName = child.name || 'part';
  const fullName = `${objectId}:${originalName}`;
  if (fullName.length <= MAX_EXPORT_NAME_LENGTH) return fullName;

  const declaredRole = typeof child.userData.materialRole === 'string'
    ? child.userData.materialRole
    : originalName.match(/:role=([^:]+)/u)?.[1];
  // Keep the semantic role in userData, but use a bounded export token for
  // Blender's 63-character object-name limit. Blender-side role parsing maps
  // this token back to the canonical material role.
  const exportRole = declaredRole === 'hvac_coordination_cover' ? 'hvac_cover' : declaredRole;
  const roleSuffix = exportRole && FIXTURE_MATERIAL_ROLES.has(exportRole)
    ? `:role=${exportRole}`
    : '';
  const part = typeof child.userData.part === 'string'
    ? child.userData.part
    : originalName.match(/:part=([^:]+)/u)?.[1] ?? 'part';
  // Blender limits object names to 63 characters. Preserve the room and
  // furniture type prefix used by preview scope, keep legal roles complete,
  // and compress only the instance/part suffix when the full instance key
  // cannot fit. The stable hash prevents collisions between compressed child
  // names. Default/unknown roles are omitted so Blender classifies the part
  // from its furniture parent/metadata instead of rejecting the export.
  const objectParts = objectId.split(':');
  const scopePrefix = objectParts.length >= 2
    ? `${objectParts[0]}:${objectParts[1]}:`
    : `${objectId}:`;
  // Six hex characters are enough to keep the real room scope and the full
  // part/role tags for the long appliance and countertop names. Include the
  // child index in the hash input so parts in one instance remain distinct.
  const hash = stableFurnitureNameHash(`${fullName}:${childIndex}`).slice(0, 6);
  const fullPrefix = `${objectId}:part=`;
  const fullBudget = MAX_EXPORT_NAME_LENGTH - fullPrefix.length - roleSuffix.length;
  if (fullBudget > hash.length + 1) {
    const readableBudget = fullBudget - hash.length - 1;
    return `${fullPrefix}${part.slice(0, Math.max(1, readableBudget))}-${hash}${roleSuffix}`;
  }
  const compressedPrefix = `${scopePrefix}${hash}:part=`;
  const compressedBudget = MAX_EXPORT_NAME_LENGTH - compressedPrefix.length - roleSuffix.length;
  return `${compressedPrefix}${part.slice(0, Math.max(1, compressedBudget))}${roleSuffix}`;
}

/**
 * 场景级摆位锚点（issue #98 PR-10）：hvac 锚点表 + 主卫冷凝链派生几何，一份解算供
 * 摆位（resolveFurniturePlacement）与配方布件（buildCondensate*）共用。
 *
 * 解算本体在 shared/condensate-chain.ts（verify:spatial / verify:furniture 同调）；
 * 这里只做「有没有链条家具」的门禁——没有链条家具的场景直接返回空 anchors，不给无关
 * 场景塞链诊断（合成测试/面层采集）。
 */
function resolveScenePlacementAnchors(
  furnishings: FurnishingsYaml,
  wallSegments: Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>,
  hosts: ReadonlyMap<string, PlacementItem>,
  options: SceneBuilderOptions | undefined,
  report: SceneBuildReport,
): PlacementAnchors {
  const hasChainItems = Object.values(furnishings).some((items) =>
    items.some((item) => (CONDENSATE_CHAIN_FURNITURE_TYPES as readonly string[]).includes(item.type)));
  if (!hasChainItems) return {};
  const hvac = options?.hvac;
  const diagram = hvac?.projection?.hvac.status === 'implemented' ? hvac.projection.hvac.diagram : hvac?.diagram;
  const { anchors, diagnostics } = resolveCondensatePlacementAnchors({
    hvacDiagram: diagram,
    hvacSources: hvac?.sources,
    penetration: options?.condensatePenetration,
    wardrobe: hosts.get('mb.wardrobe_950'),
    wallRun: hosts.get('mb.vanity_pvc_box'),
    wallSegments,
    hosts,
  });
  // 链解算失败：根因诊断入列并**不给** condensateChain——三件链条家具随即可解出失败并
  // 跳过（addFurniture 里不按件重复根因），断链显形，不 invent 坐标。
  for (const diagnostic of diagnostics) report.placementDiagnostics.push(`condensate chain: ${diagnostic}`);
  return anchors;
}

function addFurniture(
  root: THREE.Group,
  furnishings: FurnishingsYaml,
  report: SceneBuildReport,
  wallSegments: Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>,
  options?: SceneBuilderOptions,
  preResolvedAnchors?: PlacementAnchors,
  preResolvedHosts?: ReadonlyMap<string, PlacementItem>,
  platforms?: ReadonlyMap<string, FurnishingPlatformHeight>,
  furnitureContext?: FurnitureBuildContext,
): void {
  // mount 宿主索引（稳定 id → 条目）：挂载家具的世界坐标由宿主摆位 + 宿主布局推出。
  // （二阶段 S1 修复轮 / Codex blocking）buildScene 传入全量宿主表时直接复用：逐件解算
  // 的 hosts 必须与批量索引同一份全量表，否则阶段外宿主在批量侧解出、逐件侧断引用。
  const hosts = preResolvedHosts ?? furnitureHostIndex(Object.values(furnishings).flat());
  // 主卫冷凝链（issue #98 PR-10）：整条链的锚点派生几何在此解出一次，摆位解算与配方
  // 布件共用同一份。解算失败（缺 hvac 投影 / 缺 MEP 穿墙点 / 衣柜断引用 / 段反向）时
  // 根因诊断记在链级，三件链条家具按件跳过——不按件重复三遍同一条根因。
  // （二阶段 S1 修复轮）buildScene 已提前解出同一份 anchors 时直接复用：批量索引与
  // 逐件循环不得各自解算——否则阶段外链条家具在两路口径分裂；未传入时仍在此解出。
  const anchors = preResolvedAnchors ?? resolveScenePlacementAnchors(furnishings, wallSegments, hosts, options, report);
  for (const [roomId, items] of Object.entries(furnishings)) {
    let index = 0;
    for (const item of items) {
      if (anchors.condensateChain === undefined
        && (CONDENSATE_CHAIN_FURNITURE_TYPES as readonly string[]).includes(item.type)) {
        // 链解算失败的件：根因已由 resolveScenePlacementAnchors 入列，这里不重复。
        continue;
      }
      const { placement, diagnostic } = resolveFurniturePlacement(item, wallSegments, hosts, anchors);
      if (diagnostic !== undefined) {
        // 定位声明解不出来：显形并跳过该件，禁止按 null 静默消失（issue #98 PR-3）。
        report.placementDiagnostics.push(`${roomId}:${item.type}: ${diagnostic}`);
        continue;
      }
      if (!placement) continue;
      let model: THREE.Group | null;
      try {
        model = buildFurniture(item, anchors.condensateChain, hosts, furnitureContext);
      } catch (error) {
        report.placementDiagnostics.push(`${roomId}:${item.type}: ${(error as Error).message}`);
        continue;
      }
      if (!model) {
        report.skippedFurniture.push(`${roomId}:${item.type}`);
        continue;
      }
      const objectId = furnitureObjectId(roomId, item, index);
      const supportElevation = floorSupportElevation(item.support, platforms);
      if (supportElevation === null) {
        report.placementDiagnostics.push(`${roomId}:${item.type}: floor 支撑平台 "${item.support?.kind === 'floor' ? item.support.platform : ''}" 不在平台索引中`);
        continue;
      }
      model.position.set(placement.x, supportElevation + model.position.y, placement.z);
      model.rotation.y = THREE.MathUtils.degToRad(item.rotation ?? 0);
      setSceneObjectMetadata(model, 'furniture', objectId);
      model.userData.furnishingType = item.type;
      if (item.collisionRole !== undefined) model.userData.collisionRole = item.collisionRole;
      if (item.ceilingContact !== undefined) model.userData.ceilingContact = item.ceilingContact;
      // 稳定 id（如 gbath.vanity）不再编码房间/类型，消费方按 userData 取，不解析 objectId。
      model.userData.roomId = roomId;
      if (item.sourceIndex !== undefined) model.userData.sourceIndex = item.sourceIndex;
      const declaredDimensions = declaredFurnitureDims(item);
      if (declaredDimensions.width !== undefined && declaredDimensions.depth !== undefined) {
        model.userData.declaredDimensions = {
          width: declaredDimensions.width,
          depth: declaredDimensions.depth,
          // 高度只在行内 cabinetHeight 存在时登记，不给其他件编造目录高度（目录无 height 字段）。
          ...(item.cabinetHeight !== undefined ? { height: item.cabinetHeight } : {}),
        };
      }
      if (placement.wallId !== undefined) {
        model.userData.wallId = placement.wallId;
        model.userData.wallSide = placement.wallSide;
        model.userData.anchorAlong = placement.anchorAlong;
      }
      let childIndex = 0;
      model.traverse((child) => {
        if (child === model) return;
        const exportName = furnitureChildExportName(objectId, child, childIndex++);
        child.name = exportName;
        child.userData = {
          ...child.userData,
          exportName,
          roomId,
          objectId,
          type: 'furniture',
          ...(item.sourceIndex !== undefined ? { sourceIndex: item.sourceIndex } : {}),
        };
      });
      root.add(model);
      report.furniture++;
      index++;
    }
  }
}

export function buildScene(input: SceneBuilderInput): SceneBuildResult {
  const report: SceneBuildReport = { rooms: 0, walls: 0, ceilings: 0, ceilingZones: 0, furniture: 0, electrical: 0, plumbing: 0, lightingFixtures: 0, hvacEquipment: 0, hvacTerminals: 0, hvacStatus: input.options?.hvac?.projection?.hvac.status ?? 'unimplemented', wallCornerFills: 0, skippedFurniture: [], placementDiagnostics: [], skippedPlumbing: [], unsupported: [] };
  const provider = input.options?.materialProvider ?? {};
  const index = {
    rooms: Object.fromEntries(input.rooms.map((room) => [room.id, { ...room }])),
    floorMeshes: [], wallMeshes: [], ceilingMeshes: [], furnitureMeshes: [],
    countertopMeshes: [], glassMeshes: [], doorMeshes: [], curtainRuns: new Map(), curtains: new Map(), slidingDoorGroups: new Map(), pocketDoorGroups: new Map(), singlePocketDoorGroups: new Map(), multiPanelSlidingDoorGroups: new Map(), multiPanelSlidingDoorGeometries: new Map(), multiPanelSlidingDoorAssemblies: new Map(), pipeBoxWallGeometries: new Map(), pipeBoxNicheGeometries: new Map(), electrical: new Map(), plumbing: new Map(), lightingFixtures: new Map(), wallSegments: new Map(), pointWalls: new Map(), mountHosts: new Map(), openingWallSegments: new Map(), lintels: new Map(), hvac: { equipment: new Map(), terminals: new Map(), all: new Map() }, plumbingHeights: { dryFloorY: FLOOR_Y, steps: new Map(), heights: new Map() },
  } as SceneBuildIndex;
  const exportRoot = new THREE.Group();
  exportRoot.name = 'HOUSE_EXPORT';
  const viewOnlyRoot = new THREE.Group();
  viewOnlyRoot.name = 'HOUSE_VIEW_ONLY';
  for (const room of input.rooms) addRoomGeometry(exportRoot, room, report);
  if (input.platform) {
    addPlatform(viewOnlyRoot, input.platform);
    index.rooms[input.platform.id] = { ...input.platform };
  }
  // 其余独立室外构件（如北平台）：与 platform: 同款画地面；index.rooms 登记 id，
  // 以便点选名字按 roomId 找对（见 HouseScene.objectDisplayName）。
  for (const extra of input.platforms ?? []) {
    addPlatform(viewOnlyRoot, extra);
    index.rooms[extra.id] = { ...extra };
  }
  const wallHeights = new Map(input.walls.map((wall) => [wall.id, wall.height ?? 3.0]));
  // 涂装按实扣窗洞的声明源：envelope/openings.yaml 的 bay_sill（sill=洞底，height=窗带高）。
  // 只有写了 along 的才能定位；没写的会在 computePaintScope 里记 warning（显形而非静默少扣）。
  const paintWindows: PaintWindowInput[] = (input.elements ?? [])
    .filter((element) => element.type === 'bay_sill')
    .flatMap((element) => {
      const sill = element.sill ?? 0;
      const along = (element as { along?: [number, number] }).along;
      const wallIds = (element as { walls?: string[] }).walls
        ?? ((element as { wall?: string }).wall ? [(element as { wall?: string }).wall!] : []);
      return wallIds
        .filter((wallId): wallId is string => Boolean(wallId))
        .map((wallId) => ({
          id: element.id,
          wall: wallId,
          sill,
          height: element.height,
          ...(along ? { along } : {}),
        }));
    });
  const multiPanelSlidingDoorWalls = new Map<string, MultiPanelSlidingDoorWall>();
  for (const wall of input.walls) {
    if (wall.id) multiPanelSlidingDoorWalls.set(wall.id, wall);
  }
  // 正常实体所需的上下文在唯一入口 fail-closed；没有这些对象的小型夹具仍可不传。
  const needsNichePlumbing = input.elements.some((element) => element.type === 'pipe_box' && element.niche !== undefined);
  const needsStepPlumbing = input.elements.some((element) => element.type === 'multi_panel_sliding_door_run' && element.wet_floor_step !== undefined);
  const needsShowerPlumbing = (input.plumbing ?? []).some((point) => point.type === 'shower' && point.interface?.preview_geometry !== undefined);
  if ((needsNichePlumbing || needsStepPlumbing || needsShowerPlumbing) && input.plumbing === undefined) {
    const id = input.elements.find((element) => (element.type === 'pipe_box' && element.niche !== undefined)
      || (element.type === 'multi_panel_sliding_door_run' && element.wet_floor_step !== undefined))?.id
      ?? '专用花洒';
    throw new Error(`buildScene: ${id} 需要 plumbing 上下文，拒绝静默回退为空`);
  }
  const needsPointWalls = needsNichePlumbing || needsShowerPlumbing;
  if (needsPointWalls && input.pointWalls === undefined) {
    const id = input.elements.find((element) => element.type === 'pipe_box' && element.niche !== undefined)?.id
      ?? input.plumbing?.find((point) => point.interface?.preview_geometry !== undefined)?.id;
    throw new Error(`buildScene: ${id ?? '未知对象'} 需要 pointWalls 上下文，拒绝静默回退为空`);
  }
  const multiPanelSlidingDoorGeometries = new Map<string, MultiPanelSlidingDoorGeometry>();
  const multiPanelSlidingDoorAssemblies = new Map<string, MultiPanelSlidingDoorAssembly>();
  for (const element of input.elements) {
    if (element.type !== 'multi_panel_sliding_door_run') continue;
    const assembly = resolveMultiPanelSlidingDoorAssembly(element, multiPanelSlidingDoorWalls, input.rooms, FLOOR_Y);
    multiPanelSlidingDoorAssemblies.set(element.id, assembly);
    multiPanelSlidingDoorGeometries.set(element.id, assembly.plan);
    index.multiPanelSlidingDoorGeometries.set(element.id, assembly.plan);
    index.multiPanelSlidingDoorAssemblies.set(element.id, assembly);
  }
  // 包管/壁龛 pre-pass：生产入口显式给 pointWalls；局部测试夹具缺省时也只从本次 walls
  // 经 placement-indexes 单一产地构造，不在渲染层拼第二套墙脸/along。
  const scenePointWalls = input.pointWalls
    ?? buildPlacementIndexes({ geometry: { walls: input.walls }, furnishings: {} }).pointWalls;
  index.pointWalls = new Map(scenePointWalls);
  const doorElements = input.elements.filter((element): element is MultiPanelSlidingDoorElement => element.type === 'multi_panel_sliding_door_run');
  for (const element of input.elements) {
    if (element.type !== 'pipe_box') continue;
    const wallGeometry = pipeBoxWallGeometry(element, scenePointWalls);
    if (!wallGeometry) continue; // 无墙锚盒仍只出拆改幽灵体
    index.pipeBoxWallGeometries.set(element.id, wallGeometry);
    if (element.niche) {
      if (input.plumbing === undefined) {
        throw new Error(`包管 ${element.id}: 声明 niche 但 buildScene 缺 plumbing 上下文，拒绝渲染`);
      }
      index.pipeBoxNicheGeometries.set(
        element.id,
        pipeBoxNicheGeometry(element, input.plumbing, scenePointWalls, doorElements),
      );
    }
  }
  for (const element of input.elements) {
    // demolish: true 的待拆除墙不渲染（拆改算量视图看拆除后的打通状态）；
    // 墙仍保留在模型与 wallSegments 索引内，DXF 另走 A-WALL-DEMO 图层。
    if (element.type === 'wall' && element.demolish) continue;
    if (element.type === 'wall') addWallElement(exportRoot, element, wallHeights.get(element.id) ?? 3.0, report, index, provider, input.rooms, paintWindows);
    else addOverlayElement(exportRoot, element, report, input.options?.curtainRooms ?? input.rooms, provider, index, input.walls, paintWindows, input.ceilingZones, multiPanelSlidingDoorGeometries, multiPanelSlidingDoorAssemblies);
  }
  // 墙角补块：所有墙建完后一次性推导，判定只用墙体声明拓扑（与 addWallElement 同源的
  // input.elements wall 列表），开放边/自由端/弧墙折点/门洞切点自然不进候选。
  addWallCornerFills(
    exportRoot,
    input.elements.filter((element): element is WallElement => element.type === 'wall'),
    wallHeights,
    suppressedWallIdSet(input.walls),
    provider,
    report,
  );
  // 拆改检视层只进 viewOnlyRoot：正常视图仍看拆除后的打通状态，碰撞/DXF/算量不消费本层。
  // 无墙锚包管仍以立管锚点落幽灵体；墙锚包管与壁龛由墙脸/along 解算，缺 riser 宿主同样 fail-closed。
  const risers = new Map<string, { x: number; z: number }>();
  for (const point of input.plumbing ?? []) {
    const x = point.x;
    const z = point.z;
    if (point.type === 'drain_riser' && x !== undefined && z !== undefined && Number.isFinite(x) && Number.isFinite(z)) {
      risers.set(point.id, { x, z });
    }
  }
  // 墙锚包管/壁龛与点位解算共用同一墙表产地；正常实体 pre-pass 已算出同一份 pointWalls。
  const renovationInspection = buildRenovationInspectionOverlays({
    root: viewOnlyRoot,
    sourceRoot: exportRoot,
    elements: input.elements,
    wallHeights,
    risers,
    pointWalls: scenePointWalls,
    plumbing: input.plumbing ?? [],
    rooms: input.rooms,
  });
  for (const message of renovationInspection.missing) report.unsupported.push(message);
  for (const wall of input.walls) {
    if (!wall.id) continue;
    // 挂墙解算用墙段表：thickness/line_datum 随宿主墙声明复制到每一段（2026-11-29 阶段 1，
    // 与 placement-indexes.wallSegmentsFromElements 同一构造）——resolveItem 经
    // shared/wall-faces.ts 按墙解算完成面距离，段上必须带得有声明。
    const wallFacesDecl = {
      ...(wall.thickness !== undefined ? { thickness: wall.thickness } : {}),
      ...(wall.line_datum !== undefined ? { line_datum: wall.line_datum } : {}),
      ...(wall.openings !== undefined ? { openings: wall.openings } : {}),
    };
    const segments = wall.segments?.length
      ? wall.segments.map((segment) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2, ...wallFacesDecl }))
      : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, ...wallFacesDecl }];
    index.wallSegments.set(wall.id, segments);
  }
  const furnishings = input.furnishings ?? {};
  // mount 挂载点位的家具宿主索引（issue #98 S2）：与 DXF/MEP/verify 同一份 furnishings 来源。
  // 2026-11-09 结构修复：宿主索引取**未按阶段过滤**的 furnishingsAll（缺省回退 furnishings）。
  // 阶段可见性只该管几何渲染，不该让挂载点位失去定位宿主——night_corridor 挂
  // ld.wall_cabinet_tall，一期排除该柜，若宿主也被过滤则解算失败回落原点。
  const hostFurnishings = input.furnishingsAll ?? furnishings;
  // （二阶段 S1 修复轮 / Codex blocking）宿主索引取全量表：阶段过滤只控制是否显示，
  // 不控制定位宿主——锚点/挂载的宿主在阶段外时，逐件解算仍须解出（与点位 mountHosts
  // 全量口径一致；night_corridor 挂阶段外 wall_cabinet_tall 即此前例）。过滤表重建
  // hosts 会使批量解出、逐件报 anchor host not found，两路分裂。
  const hostIndex = furnitureHostIndex(Object.values(hostFurnishings).flat());
  // （二阶段 S1 修复轮）链锚点一次解出、两路共用：批量索引与逐件循环必须拿到同一份
  // anchors——否则阶段外链条家具在批量侧报失败、逐件侧解出（或反之），诊断口径分裂。
  // 链根因诊断由本调用入列一次，addFurniture 不再重复解算（见 preResolvedAnchors）。
  const sceneAnchors = resolveScenePlacementAnchors(
    furnishings,
    index.wallSegments,
    hostIndex,
    input.options,
    report,
  );
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入，`room` 条目由
  // 西北角 + 偏移推出；不传时房间相对条目诊断失败（不回落绝对坐标）。
  sceneAnchors.rooms = new Map(input.rooms.map((room) => [room.id, room]));
  // 点位定位索引走 shared/placement-indexes.ts 单一产地（issue #98 疗法②）：pointWalls 用
  // 本次建场的墙几何，mountHosts 用全量 furnishings——与 DXF/MEP/lint/闭合性断言同一构造。
  const placementIndexes = buildPlacementIndexes({
    geometry: { walls: input.walls },
    furnishings: hostFurnishings,
    anchors: sceneAnchors,
  });
  index.pointWalls = new Map(scenePointWalls);
  index.mountHosts = placementIndexes.mountHosts;
  const placedFurnitureKeys = new Set(
    Object.entries(furnishings).flatMap(([roomId, items]) => items
      // placed = 有世界位置的实例（x/z 绝对、wall 墙锚、mount/anchor/room 派生均算）。
      // #98 Tier 1：旧口径只认 x/z，已迁移的墙锚洗衣机不再「拥有」对应 plumbing 点，
      // 洗烘点位会被重复建模（今天无 washer 型 plumbing 点，属潜伏缺口）。
      .filter((item) => (item.x !== undefined && item.z !== undefined) || item.wall !== undefined || item.mount !== undefined || item.anchor !== undefined || item.room !== undefined)
      .map((item) => `${roomId}:${item.type}`)),
  );
  // Plumbing points remain in the index/report contract, but a placed furnishing
  // owns the visible appliance/fixture geometry when the types overlap in a room.
  const plumbing = (input.plumbing ?? []).filter((point) => {
    const duplicate = (point.type === 'toilet' || point.type === 'washer')
      && placedFurnitureKeys.has(`${point.room}:${point.type}`);
    if (duplicate) report.skippedPlumbing.push(`${point.id}:furnishing:${point.room}:${point.type}`);
    return !duplicate;
  });
  const plumbingHeights = resolvePlumbingHeightResolution({
    elements: input.elements,
    walls: input.walls,
    rooms: input.rooms,
    dryFloorY: FLOOR_Y,
    plumbing: input.plumbing ?? [],
  });
  index.plumbingHeights = plumbingHeights;
  const infrastructure = buildInfrastructure({ electrical: input.electrical ?? [], plumbing, pointWalls: index.pointWalls, mountHosts: index.mountHosts, plumbingHeights });
  for (const diagnostic of infrastructure.placementDiagnostics) {
    report.placementDiagnostics.push(diagnostic);
  }
  for (const model of infrastructure.electrical) {
    exportRoot.add(model);
    index.electrical.set(String(model.userData.objectId), model);
  }
  report.electrical = infrastructure.electrical.length;
  for (const model of infrastructure.plumbing) {
    exportRoot.add(model);
    index.plumbing.set(String(model.userData.objectId), model);
  }
  report.plumbing = infrastructure.plumbing.length;
  addCeilingZones(exportRoot, input.ceilingZones ?? [], input.rooms, report);
  const platformHeights = new Map<string, FurnishingPlatformHeight>(
    [input.platform, ...(input.platforms ?? [])]
      .filter((platform): platform is ScenePlatform => platform !== undefined)
      .map((platform) => [platform.id, { height: platform.height }]),
  );
  addFurniture(exportRoot, furnishings, report, index.wallSegments, input.options, sceneAnchors, hostIndex, platformHeights, {
    ceiling: { ceilingZones: input.ceilingZones ?? [], rooms: input.rooms },
    materialProvider: input.options?.materialProvider,
  });
  // （二阶段 S1 修复轮）批量诊断补入报告：逐件循环只走渲染表（阶段过滤），阶段外宿主
  // 的解算失败只在批量解算里出现——不补入即静默丢件。已渲染件的失败逐件循环已报，
  // 按 id 去重，不重复入列。
  const renderedIds = new Set(
    Object.values(furnishings).flatMap((items) => items
      .map((item) => item.id)
      .filter((id): id is string => id !== undefined)),
  );
  for (const diagnostic of placementIndexes.furnitureDiagnostics) {
    if (!renderedIds.has(diagnostic.id)) {
      report.placementDiagnostics.push(`furniture "${diagnostic.id}": ${diagnostic.diagnostic}`);
    }
  }
  if (input.lightingFixtures?.length) {
    const lighting = buildLightingFixtures(input.lightingFixtures, input.options?.lighting);
    exportRoot.add(lighting.group);
    report.lightingFixtures = lighting.fixtures.size;
    index.lightingFixtures = lighting.fixtures;
  }
  index.hvac = addHvacEntities(exportRoot, input.options?.hvac?.projection, input.options?.hvac?.sources, report);
  report.hvacEquipment = index.hvac.equipment.size;
  report.hvacTerminals = index.hvac.terminals.size;

  exportRoot.traverse((object) => {
    const type = object.userData.type;
    if (type === 'floor' || type === 'floor_region') index.floorMeshes.push(object as THREE.Mesh);
    if (type === 'wall' || type === 'wall_run') index.wallMeshes.push(object as THREE.Mesh);
    if (type === 'ceiling' || (type === 'ceiling_zone_solid' && object.userData.ceilingPersistent !== true)) index.ceilingMeshes.push(object as THREE.Mesh);
    if (type === 'furniture' && object.parent?.userData.type !== 'furniture') {
      index.furnitureMeshes.push(object as THREE.Group);
      object.traverse((descendant) => {
        if (descendant !== object && descendant.userData.surface === 'countertop') index.countertopMeshes.push(descendant as THREE.Mesh);
      });
    }
    if (type === 'curtain_run' || type === 'shower_screen' || (type === 'multi_panel_sliding_door_run' && object.userData.glass === true)) {
      if ((object as THREE.Mesh).isMesh) index.glassMeshes.push(object as THREE.Mesh);
      if (type === 'curtain_run' && (object as THREE.Mesh).isMesh) {
        const id = String(object.userData.objectId);
        const meshes = index.curtainRuns.get(id) ?? [];
        meshes.push(object as THREE.Mesh);
        index.curtainRuns.set(id, meshes);
      }
    }
    if (type === 'sliding_door_run') index.slidingDoorGroups.set(String(object.userData.objectId), object as THREE.Group);
    if (type === 'pocket_door_run') index.pocketDoorGroups.set(String(object.userData.objectId), object as THREE.Group);
    if (type === 'single_pocket_door_run') index.singlePocketDoorGroups.set(String(object.userData.objectId), object as THREE.Group);
    if (type === 'multi_panel_sliding_door_run' && !(object as THREE.Mesh).isMesh) index.multiPanelSlidingDoorGroups.set(String(object.userData.objectId), object as THREE.Group);
    if (type === 'door') index.doorMeshes.push(object as THREE.Mesh);
  });

  const scene = new THREE.Scene();
  scene.name = input.sceneName ?? 'house-cli-phase-2';
  scene.add(exportRoot, viewOnlyRoot);
  return { exportRoot, viewOnlyRoot, scene, report, index };
}

export function refreshSlidingDoorGroup(root: THREE.Group, group: THREE.Group, element: SlidingDoorElement, provider: SceneMaterialProvider = {}): THREE.Group | null {
  if (!group.parent) root.add(group);
  return addSlidingDoorRun(root, element, provider, group);
}

export function refreshPocketDoorGroup(root: THREE.Group, group: THREE.Group, element: PocketDoorElement, provider: SceneMaterialProvider = {}): THREE.Group | null {
  if (!group.parent) root.add(group);
  return addPocketDoorRun(root, element, provider, group);
}

export function refreshSinglePocketDoorGroup(root: THREE.Group, group: THREE.Group, element: SinglePocketDoorElement, provider: SceneMaterialProvider = {}): THREE.Group | null {
  if (!group.parent) root.add(group);
  return addSinglePocketDoorRun(root, element, provider, group);
}

export function refreshMultiPanelSlidingDoorGroup(
  root: THREE.Group,
  group: THREE.Group,
  element: MultiPanelSlidingDoorElement,
  walls: ReadonlyMap<string, MultiPanelSlidingDoorWall> | Iterable<MultiPanelSlidingDoorWall>,
  rooms: readonly MultiPanelSlidingDoorRoom[],
  dryFloorY: number,
  provider: SceneMaterialProvider = {},
): THREE.Group {
  if (!group.parent) root.add(group);
  const assembly = resolveMultiPanelSlidingDoorAssembly(element, walls, rooms, dryFloorY);
  return addMultiPanelSlidingDoorRun(root, element, assembly, provider, group);
}

export type CliBuildReport = SceneBuildReport;
