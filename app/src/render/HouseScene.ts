/**
 * 3D 场景渲染。
 * 铁律：场景元素按 /api/project 下发的声明 type 渲染（见 AGENTS.md）。
 * 本文件禁止出现任何"根据位置猜这是什么"的逻辑。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PointerIntent } from '../scene/pointer-intent.js';
import { mergeUnitMaterials } from './SceneMeshMerger.js';
import { SceneBatcher } from './SceneBatcher.js';
import { HighlightStack, HIGHLIGHT_EMISSIVE } from './highlight-layers.js';

const MERGE_STATIC_UNITS = true;

function isMergeableUnit(obj: THREE.Object3D): boolean {
  if (obj.userData?.type === 'railing_run') return true;
  // 家具按 userData.type 判：稳定 id（如 gbath.vanity）不带 furniture: 前缀。
  return obj.userData?.type === 'furniture'
    || obj.name.startsWith('electrical:')
    || obj.name.startsWith('plumbing:');
}
import type {
  SceneApi,
  RoomObject,
  CameraState,
  CurrentScheme,
  TopicSelection,
  SceneElement,
  FurnishingsYaml,
  ProjectRenderFactsProjection,
  VrfOutdoorUnit,
  ElectricalPoint,
  WallSide,
  CurtainPresentationState,
  CurtainState,
  PlumbingPoint,
  CaptureOptions,
  CaptureBounds,
  RoomAuditCaptureOptions,
} from '@shared/types';
import { CameraAnimator } from '../scene/CameraAnimator.js';
import { TopDownView } from '../scene/TopDownView.js';
import { pickRoomIdFromHits } from '../scene/spawn-utils.js';
import { scalePlaneUvToMeters } from './uv-utils.js';

import { TopicRegistry } from '../topics/TopicRegistry.js';
import type { HoverTarget } from '../ui/HoverTooltip.js';
import { TextureManager } from './TextureManager.js';
import { SurfaceDetailDecorator } from './surface/SurfaceDetailDecorator.js';
import type { MaterialAppearance } from './TextureFactory.js';
import { EnvironmentManager } from './EnvironmentManager.js';
import { RenderPostPipeline } from './post/RenderPostPipeline.js';
import { FinishedPresentation } from './FinishedPresentation.js';
import { parseSceneInput } from '@shared/render/scene-input';
import { HvacDiagramRenderer } from './HvacDiagramRenderer.js';
import { MepCoordinationRenderer } from './MepCoordinationRenderer.js';
import { ElectricalTopologyRenderer } from './ElectricalTopologyRenderer.js';
import type { MepCoordination } from '@shared/mep-hvac-coordination-schema';
import { checkHvacExport } from './hvac-export-check.js';
import { BrowserSceneDecorations } from './BrowserSceneDecorations.js';
import { BrowserSceneMaterials } from './BrowserSceneMaterials.js';
import { buildScene, FLOOR_Y, refreshMultiPanelSlidingDoorGroup, refreshPocketDoorGroup, refreshSinglePocketDoorGroup, refreshSlidingDoorGroup, type CurtainBuildEntry, type SceneMaterialProvider } from '@shared/render/SceneBuilder';
import { buildHvacGeometry, type HvacEntityIndex } from '@shared/render/HvacGeometryBuilder';
import { buildHvacBuilderSources, expectedHvacExportIds, type HvacBuilderSources } from '@shared/render/HvacBuilder';
import { buildInfrastructure } from '@shared/render/InfrastructureBuilder';
import { pointPlacementIndex, resolvePointPlacementInWalls, type PointMountHost, type PointWall } from '@shared/point-placement';
import { multiPanelSlidingDoorGeometry } from '@shared/render/MultiPanelSlidingDoorGeometry';
import { buildPlacementIndexes } from '@shared/placement-indexes';
import type { PlumbingHeightResolution } from '@shared/plumbing-height';
import { computeLayoutBounds, DEFAULT_LAYOUT_BOUNDS, type LayoutBounds } from '@shared/render/layout-bounds';
import { computeCeilingTakeoff, type CeilingTakeoff, type CeilingTradeClass } from '@shared/ceiling-takeoff';
import type { CeilingZone } from '@shared/types';
import { ceilingZoneColor, type CeilingZoneColorMode } from './analysis/ceiling-zone-colors.js';
import { filterPickHits } from './pick-visibility.js';
import {
  elementStatusColor,
  isElementStatus,
  ELEMENT_STATUS_ORDER,
  type ElementStateLike,
  type ElementStatus,
} from './analysis/element-state-colors.js';
import type { WallSegment, ResolvedRoom, ResolvedOpening } from '@shared/types';
import type { ProjectApiHouse, ProjectApiResponse } from '@shared/api-project';
// 墙 mesh objectId → 源墙 id 的唯一实现（shared/package-scope.ts）：审计面判 suppress、
// 以及 applyEmissiveHighlight 的二级命中都靠它把 `墙id:N`/`墙id:N.M` 桥回稳定墙 id——
// links 的墙 select.ids 是稳定 id，不桥接就会「选了墙却高亮不到」。
import { pipeBoxStateIdOf, sourcePipeBoxIdOf, sourceWallIdOf } from '@shared/package-scope';

export const GLASS_THICKNESS = 0.024;
/** 俯视剖切面：高于 0.90–0.95m 台面与 0.75m 餐桌，低于 2.0–2.1m 门洞顶及约 1.5m 吊柜底。 */
export const PLAN_CUT_HEIGHT_Y = 1.3;
const PLAN_CUT_NORMAL_COLOR = 0x8d949b;
const PLAN_CUT_SHEAR_COLOR = 0x4a5057;
const PLAN_CUT_LAYER = 1;
const ARCHITECTURAL_CUT_TYPES = new Set([
  'wall',
  'wall_run',
  'wall_corner_fill',
  'lintel',
  'door',
  'window',
  'bay_sill',
  'curtain_run',
  'sliding_door_run',
  'pocket_door_run',
  'single_pocket_door_run',
  'multi_panel_sliding_door_run',
  'frosted_privacy',
  'shower_screen',
]);
const CEILING_FIXTURE_TYPES = new Set(['ceiling_light', 'dome', 'pendant', 'track_light', 'downlight', 'led_strip']);
const DEFAULT_FLOOR = '#e8e0d5';

/**
 * Area of a flat inspection mesh, including ShapeGeometry (which has no
 * PlaneGeometry `parameters.width/height`). Kept local to each inspection
 * path so one inspection layer cannot affect another layer's behavior.
 */
function geometrySurfaceAreaSqm(geometry: THREE.BufferGeometry): number {
  const positions = geometry.getAttribute('position');
  if (!positions || positions.count < 3) return 0;
  const index = geometry.getIndex();
  let area = 0;
  const triangleCount = index ? index.count / 3 : positions.count / 3;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const ia = index ? index.getX(triangle * 3) : triangle * 3;
    const ib = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
    const ic = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
    const ax = positions.getX(ia); const ay = positions.getY(ia); const az = positions.getZ(ia);
    const abx = positions.getX(ib) - ax; const aby = positions.getY(ib) - ay; const abz = positions.getZ(ib) - az;
    const acx = positions.getX(ic) - ax; const acy = positions.getY(ic) - ay; const acz = positions.getZ(ic) - az;
    const crossX = aby * acz - abz * acy;
    const crossY = abz * acx - abx * acz;
    const crossZ = abx * acy - aby * acx;
    area += Math.hypot(crossX, crossY, crossZ) / 2;
  }
  return area;
}
/** 吊顶分区高亮的显示参数（DEC-2026-10-08-C01）：不透明度高于贴砖检视态——分区是"面"不是"带"。 */
const CEILING_ZONE_HIGHLIGHT_OPACITY = 0.92;
const CEILING_ZONE_SOLO_DIM_OPACITY = 0.14;

// ─── 构件级工程状态叠加层（DEC-2026-10-09-E01 的 3D 出口）────────────────────
// 与吊顶分区高亮同一手法（traverse + userData 过滤 + 材质快照 + solo 隔离），但多一条
// **合批 split**：electrical/plumbing 点位被 SceneBatcher 合成 BatchedMesh，只支持逐 unit
// 可见（setUnitVisible）与整 scope 上色（updateScopeMaterials），**不支持逐件上色**——而这些
// 恰恰是状态最多的构件（electrical 107 + plumbing 32 = 139/164）。所以：
//   非合批的（吊顶分区/家具/墙/地，含 kind=hvac 的 ceiling:ac_*）→ 材质快照直接上色；
//   合批的（electrical/plumbing）→ 独立标记层：按点位世界坐标放小标记 mesh，按 status 上色，
//     挂在 elementStateMarkerGroup 下，关闭时整组移除。默认关闭 = 视觉零变化（铁律）。
/** 被 SceneBatcher 合批、无法逐件上色的构件类别（见 SceneBatcher.ts 顶部说明）。 */
const BATCHED_ELEMENT_KINDS = new Set<string>(['electrical', 'plumbing']);
const ELEMENT_STATE_HIGHLIGHT_OPACITY = 0.9;
const ELEMENT_STATE_SOLO_DIM_OPACITY = 0.12;
/** 合批点位的状态标记几何：半径 0.03m 的球（电气面板面片约 0.086m，球径 0.06m 不喧宾夺主）。 */
const ELEMENT_STATE_MARKER_RADIUS = 0.03;
/** 直接上色的非合批 mesh 的 renderOrder（避开吊顶分区高亮的 60，两者可叠加）。 */
const ELEMENT_STATE_RENDER_ORDER = 70;
/** 标记层画在最上层（关深度测试，保证状态点穿过墙体家具也看得见）。 */
const ELEMENT_STATE_MARKER_RENDER_ORDER = 200;

/**
 * 建场诊断的三个产地（PR #122 Codex blocking，2026-11-10）。每个产地一条构建路径、
 * 一次整体替换：
 * - `scene`：buildFromCatalog 的 buildScene 报告（家具摆位 / 冷凝链 / 建场期点位）；
 * - `hvac`：rebuildHvacProjection（HVAC anchor 解算）——首建与后续重建共用这一条产地；
 * - `points`：placeInfrastructureFixtures（刷新时重新落位的点位）。
 * 分段的唯一目的：让「成功重建」能清掉同一产地上一次的错误，同时不误清其它产地的结论。
 */
interface ScenePlacementDiagnostics {
  scene: string[];
  hvac: string[];
  points: string[];
}

interface CurtainRegistryEntry {
  id: string;
  roomId?: string;
  kind: 'sheer_blackout' | 'blinds';
  state: CurtainState;
  sheer?: { deployed: THREE.Mesh; gathered: THREE.Mesh[] };
  blackout?: { deployed: THREE.Mesh; gathered: THREE.Mesh[] };
  blinds?: { deployed: THREE.Mesh; gathered: THREE.Mesh };
}

/**
 * buildFromCatalog 的输入 = /api/project 响应中建场要用的部分（2026-11-09 issue #98
 * 轨道③）。不再手抄第二份：从 shared/api-project.ts 的共享响应类型派生，字段层级与
 * 服务端实际下发逐条对齐——renderFactsProjection 在**响应顶层**（疗法① PR #162 归位，
 * routes.ts 的条件 spread 在 house 字面量闭合之后），不在 house 内；topics 是摘要
 * （id/name/perRoom/optionCount），没有 options。
 */
type ProjectData = {
  /**
   * house 内字段取 Partial：buildFromCatalog 历来按 `?? {}` / `?? []` 容缺
   * （furnishings / electrical / ceilingZones 等），测试与容缺路径传的就是局部数据。
   * 契约类型 ProjectApiResponse 本身保持字段必填——严的是「服务端下发什么」，
   * 宽的是「函数能吃进什么」，两个职责不同，不要把契约改松来迁就这里。
   */
  house: Partial<ProjectApiHouse>;
  topics: ProjectApiResponse['topics'];
  /** 与响应同层级：顶层下发，缺省即投影端点未就绪。 */
  renderFactsProjection?: ProjectApiResponse['renderFactsProjection'];
};
// issue #98 S1（E7）：原 `renderFactsSources?: HvacBuilderSources` 注入位全仓无赋值，唯一实际
// 路径是它后面的 projection-only 回退（缺 electrical → 6 个 power anchor 静默丢）。已删字段与
// 回退，装配源改由 buildFromCatalog 内按同一构造现算（见下方 hvacSources）。

export class HouseScene implements SceneApi {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  private readonly topDownCamera: THREE.OrthographicCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  rooms: Record<string, RoomObject> = {};
  private platform?: ProjectData['house']['platform'];
  private canvas: HTMLCanvasElement;
  private topicGroup = new THREE.Group();
  private readonly exportRoot = new THREE.Group();
  private readonly decorations: BrowserSceneDecorations;
  private readonly materials = new BrowserSceneMaterials();
  private readonly batcher = new SceneBatcher();
  private readonly viewOnlyRoot: THREE.Group;
  private readonly builderViewRoot = new THREE.Group();
  private floorMeshes: THREE.Mesh[] = [];
  private wallMeshes: THREE.Mesh[] = [];
  private ceilingMeshes: THREE.Mesh[] = [];
  private ceilingRaycast: Array<THREE.Mesh['raycast']> = [];
  // ─── 吊顶分区高亮（DEC-2026-10-08-C01）───
  // 做成 HouseScene 的状态而不是一次性 traverse：setMode / buildFromCatalog 重建 /
  // MEP 总览都会重写天花可见性与材质，高亮必须在这些路径之后重放，否则"开着开着就灭了"。
  private ceilingZoneHighlightActive = false;
  private ceilingZoneHighlightMode: CeilingZoneColorMode = 'zone';
  private ceilingZoneSoloId: string | null = null;
  private ceilingZoneOriginalMaterials = new Map<THREE.Mesh, THREE.Material>();
  // ─── 构件级工程状态叠加层（DEC-2026-10-09-E01）───
  // 与吊顶分区高亮一样做成 HouseScene 的状态而非一次性 traverse：setMode / buildFromCatalog
  // 重建 / placeInfrastructureFixtures 都会重写场景，高亮必须能重放，否则"开着开着就灭了"。
  private elementStateHighlightActive = false;
  private elementStateSoloTarget: string | null = null;
  private elementStateStates: ElementStateLike[] = [];
  private elementStateById = new Map<string, ElementStateLike>();
  // 快照同时存材质克隆 + renderOrder + visible：关闭时逐项还原，不写死默认值（铁律：零变化）。
  private elementStateOriginalMaterials = new Map<THREE.Mesh, { material: THREE.Material; renderOrder: number; visible: boolean }>();
  private elementStateMarkerGroup: THREE.Group | null = null;
  private elementStateMarkerGeometry: THREE.SphereGeometry | null = null;
  // 拆改检视层：只读投影现有模型声明派生的规格（拆除墙 / 新砌墙 / 找平 / 包管 / 表面剥离 / 门洞回填），
  // 派生只在 shared/render/renovation-inspection.ts；平级独立且重建后可重放。
  private demolitionRenovationActive = false;
  private curtainRegistry = new Map<string, CurtainRegistryEntry>();
  private curtainPresentationState: CurtainPresentationState = { default: 'open', roomOverrides: {}, updatedAt: '' };
  private glassMeshes: THREE.Mesh[] = [];
  private furnitureMeshes: THREE.Group[] = [];
  private countertopMeshes: THREE.Mesh[] = [];
  private electricalMeshes: THREE.Group[] = [];
  private infrastructureMeshes: THREE.Group[] = [];
  private doorMeshes: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private readonly pointerIntent = new PointerIntent();
  private lastPointer = new THREE.Vector2(0, 0);
  cameraAnimator: CameraAnimator;
  topDownView: TopDownView;
  private topicRegistry: TopicRegistry;
  private onClickCallback?: (target: HoverTarget) => void;
  private onRenderRequested?: () => void;
  private boundOnWindowResize: () => void;
  private canvasResizeObserver: ResizeObserver;
  private _mode: 'orbit' | 'first-person' | 'top-down' = 'orbit';
  /** 吊顶透视开关（2026-12-26 业主裁定：默认不透视，需要时再开）：开启期间轨道模式整片不画吊顶。 */
  private ceilingXray = false;
  /** 屋顶面标高（最高房间原顶板顶面）：相机高过它时轨道模式自动不画吊顶；未建场景前为 +∞（不自动藏）。 */
  private roofTopY = Number.POSITIVE_INFINITY;
  /** 相机是否在屋顶面以上（带迟滞的当前态，见 isCameraAboveRoof）。 */
  private cameraAboveRoof = false;
  private compareSchemeData?: CurrentScheme;
  private roomMeta = new Map<string, { wall_finish?: string; wallOpenings?: ResolvedOpening[] }>();
  private auditFurnishings: FurnishingsYaml = {};
  private auditSceneElements: SceneElement[] = [];
  private auditPlumbing: PlumbingPoint[] = [];
  /**
   * 建场诊断，**按产地分段**（PR #122 Codex blocking，2026-11-10）：
   * 每段只由自己的构建路径整体替换，绝不追加到别的产地的段落里。因此任何重建之后
   * `getPlacementDiagnostics()` 描述的都是「当前这次场景」——首建/上次构建的陈旧错误不会
   * 残留，页面诊断（App.reportPlacementDiagnostics）拿到的就是本次场景缺了什么。
   * 病根：原先是单一数组，buildFromCatalog 覆盖赋值、rebuildHvacProjection 却 push——
   * 首建那条「outdoor_a2 断引用」即使外机恢复显示也不会消失。
   */
  private placementDiagnostics: ScenePlacementDiagnostics = { scene: [], hvac: [], points: [] };
  private readonly surfaceDetails = new SurfaceDetailDecorator();
  private textureManager = new TextureManager(undefined, (mesh) => this.surfaceDetails.refreshMesh(mesh));
  private envManager: EnvironmentManager;
  private postPipeline: RenderPostPipeline | null = null;
  // 完成面呈现模式（截图/Gemini 底图）：隐藏腔内检视构件+补封板+关描边，与工程协调视图分开。
  private readonly finishedPresentation = new FinishedPresentation();
  private finishedPresentationLayers?: { hvac: boolean; mep: boolean; electricalTopology: boolean };
  private renderQuality: 'enhanced' | 'plain' = 'enhanced';
  private ambientOcclusionEnabled = true;
  private orbitInteracting = false;
  private externalCameraMotion = false;
  private cameraMotionActive = false;
  private topDownLayoutBounds: LayoutBounds = DEFAULT_LAYOUT_BOUNDS;
  // 俯视剖切是表现层状态：只快照建筑外壳材质与高层表现件显隐，绝不遍历检视层规则。
  private readonly planCutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), PLAN_CUT_HEIGHT_Y);
  private readonly planCutRoot = new THREE.Group();
  private planCutActive = false;
  private planCutMeshes: THREE.Mesh[] = [];
  private planCutMeshMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private planCutMaterialSnapshots = new Map<THREE.Material, { clippingPlanes: THREE.Plane[] | null; clipShadows: boolean }>();
  private planCutHiddenObjects = new Map<THREE.Object3D, boolean>();
  private planCutHvacUnits = new Map<THREE.Object3D, { bounds: THREE.Box3; visible: boolean }>();
  private planCutHvacHidden = new Set<THREE.Object3D>();
  private planCutCameraLayers = new Map<THREE.Camera, number>();
  private planCutFillMaterials: Array<THREE.MeshBasicMaterial | THREE.LineBasicMaterial> = [];
  private readonly ORBIT_POSITION = new THREE.Vector3(7.4, 14, 19.2);
  private readonly ORBIT_TARGET = new THREE.Vector3(7.4, 0, 3.65);
  private hvacRenderer: HvacDiagramRenderer;
  private mepRenderer: MepCoordinationRenderer;
  private electricalTopologyRenderer: ElectricalTopologyRenderer;
  private mepOverviewState?: {
    ceiling: boolean;
    infrastructure: boolean;
    hvac: boolean;
    mep: boolean;
    mepOpacityMultiplier: number;
    ceilingOpacity: number;
    electricalTopology: boolean;
  };
  private hvacExpectedExportIds: string[] = [];
  private hvacProjection?: ProjectRenderFactsProjection;
  private hvacEntityIndex: HvacEntityIndex = { equipment: new Map(), terminals: new Map(), all: new Map() };
  /** HVAC 开层前吊顶可见态快照（开层时吊顶半透明、关层时恢复；与 MEP 总览透视非 LIFO 叠加，见 setHvacCoordinationVisible）。 */
  private hvacCeilingState?: { visible: boolean; opacity: number };
  /** 已打开（隐藏面板）的检修口 objectId 集合。DEC-2026-10-27-R03。 */
  private readonly accessPanelOpen = new Set<string>();
  private wallSegmentIndex = new Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>();
  /** 点位宿主墙索引（id → 折线段 + line_datum）：电气/给排水点位与 MEP 端点的单一解算输入。 */
  private pointWallIndex = new Map<string, PointWall>();
  /** mount 挂载点位的家具宿主索引（issue #98 S2）：标注层与浏览器 MEP 端点解算用。 */
  private mountHostIndex: ReadonlyMap<string, PointMountHost> = new Map();
  /** 首建解算出的湿区给排水标高；刷新必须整体复用，缺失即拒绝重建。 */
  private plumbingHeights: PlumbingHeightResolution | null = null;
  private readyState: 'loading' | 'ready' | 'failed' = 'loading';
  private readyPromise: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: unknown) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.canvas = canvas;
    this.renderQuality = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
      ? 'plain'
      : 'enhanced';
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1a1a20');

    this.camera = new THREE.PerspectiveCamera(
      55,
      Math.max(1, canvas.clientWidth || window.innerWidth) / Math.max(1, canvas.clientHeight || window.innerHeight),
      0.1,
      200
    );
    this.camera.position.copy(this.ORBIT_POSITION);
    this.topDownCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.topDownCamera.up.set(0, 0, -1);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    // Keep the browser preview on an explicit, stable display pipeline. Scene and
    // material colors are evaluated in Linear-sRGB; the canvas is encoded as sRGB
    // once at the renderer boundary. NeutralToneMapping keeps bright fixtures from
    // clipping individual channels as aggressively as NoToneMapping while keeping
    // material comparisons more neutral than a cinematic curve.
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.32;
    this.renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(this.ORBIT_TARGET);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 60;

    this.cameraAnimator = new CameraAnimator(this.camera, this.controls);
    this.topDownView = new TopDownView(
      this.cameraAnimator,
      this.camera,
      this.topDownCamera,
      this.controls,
      {
        bounds: this.topDownLayoutBounds,
        orbitPosition: this.ORBIT_POSITION,
        orbitTarget: this.ORBIT_TARGET,
        topDownHeight: 28,
        durationMs: 400,
      },
    );
    this.topDownView.setOnChange((enabled) => this.onTopDownChange(enabled));
    this.cameraAnimator.addOnComplete((mode) => this.setMode(mode));
    this.cameraAnimator.addOnInterrupt((mode) => this.setMode(mode));
    this.topicRegistry = new TopicRegistry(this);

    this.exportRoot.name = 'HOUSE_EXPORT';
    this.scene.add(this.exportRoot);
    this.decorations = new BrowserSceneDecorations(this.scene);
    this.viewOnlyRoot = this.decorations.root;
    this.builderViewRoot.name = 'HOUSE_VIEW_ONLY_DYNAMIC';
    this.viewOnlyRoot.add(this.builderViewRoot);
    this.planCutRoot.name = 'PLAN_CUT_OVERLAY';
    this.planCutRoot.visible = false;
    this.viewOnlyRoot.add(this.planCutRoot);
    this.envManager = new EnvironmentManager(this.scene, this.renderer);
    this.hvacRenderer = new HvacDiagramRenderer(this.scene);
    this.mepRenderer = new MepCoordinationRenderer(this.scene);
    this.electricalTopologyRenderer = new ElectricalTopologyRenderer(this.viewOnlyRoot);
    this.hvacRenderer.attach(this.exportRoot, this.viewOnlyRoot);
    this.mepRenderer.attach(this.viewOnlyRoot);
    this.setupLights();
    this.scene.add(this.topicGroup);

    this.controls.addEventListener('start', () => {
      this.cameraAnimator.interrupt();
      this.orbitInteracting = true;
      this.syncCameraMotionState(false);
      this.requestRender();
    });
    this.controls.addEventListener('change', () => {
      this.syncCeilingVisibilityForCamera();
      this.requestRender();
    });
    // end 不代表相机已停：阻尼还会继续运动，交给 updateCameras 的 update 返回值判定。
    this.controls.addEventListener('end', () => {
      this.orbitInteracting = false;
      this.requestRender();
    });
    // 兜底：交互结束补一次阴影更新，覆盖未显式登记的场景改动
    this.controls.addEventListener('end', () => this.requestShadowUpdate());

    this.boundOnWindowResize = () => this.onResize();
    window.addEventListener('resize', this.boundOnWindowResize);
    this.canvasResizeObserver = new ResizeObserver(() => this.onResize());
    this.canvasResizeObserver.observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.pointerIntent.begin(e.clientX, e.clientY));
    canvas.addEventListener('pointerup', (e) => {
      // 控制面重构：按下即拾取改为 tap 判定——拖拽（旋转/环轨）不再误触对象信息
      if (this.pointerIntent.end(e.clientX, e.clientY) !== 'tap') return;
      this.pickAt(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement) return;
      const rect = canvas.getBoundingClientRect();
      this.lastPointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
    });
  }

  getScene(): THREE.Scene {
    return this.scene;
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  /** 当前唯一出帧相机；轨道/第一人为透视，俯视完成后为正交。 */
  get activeCamera(): THREE.Camera {
    return this.topDownView?.activeCamera ?? this.camera;
  }

  getViewOnlyRoot(): THREE.Group {
    return this.viewOnlyRoot;
  }

  private clearRoot(root: THREE.Group, predicate?: (object: THREE.Object3D) => boolean): void {
    for (const child of [...root.children]) {
      if (!predicate || predicate(child)) root.remove(child);
    }
  }

  private addExportObject(object: THREE.Object3D): void {
    this.exportRoot.add(object);
  }

  setOnObjectClick(cb: (target: HoverTarget) => void) {
    this.onClickCallback = cb;
  }

  setOnRenderRequested(cb: () => void): void {
    this.onRenderRequested = cb;
  }

  private requestRender(): void {
    this.onRenderRequested?.();
  }

  requestShadowUpdate(): void {
    this.envManager.requestShadowUpdate();
  }

  remergeStaticUnits(): void {
    if (!MERGE_STATIC_UNITS) return;
    for (const child of [...this.exportRoot.children]) {
      if (isMergeableUnit(child)) mergeUnitMaterials(child);
    }
  }

  isTopDown(): boolean {
    return this.topDownView?.isEnabled() ?? false;
  }

  setTopDown(enabled: boolean): void {
    if (!this.topDownView) return;
    if (enabled) {
      this.topDownView.enable();
    } else {
      this.topDownView.disable();
    }
  }

  toggleTopDown(): void {
    this.topDownView?.toggle();
  }

  /** 验收/合流接口：同步把俯视相机完整取景到给定 model-geometry 矩形。 */
  frameTopDown(minX: number, maxX: number, minZ: number, maxZ: number): void {
    this.topDownView.frameTopDown(minX, maxX, minZ, maxZ);
    this.requestRender();
  }

  isReady(): boolean {
    return this.readyState === 'ready';
  }

  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  async captureFloorPlan(options: CaptureOptions = {}): Promise<string> {
    await this.whenReady();
    // 取证入口保持原语义：即使当前处于俯视态，也按未剖切场景渲染，结束后恢复俯视剖切。
    const resumePlanCut = this.planCutActive;
    if (resumePlanCut) this.restorePlanCut();
    let renderTarget: THREE.WebGLRenderTarget | null = null;
    const prevTopicVisible = this.topicGroup.visible;
    const prevExportVisible = this.exportRoot.visible;
    const prevViewOnlyVisible = this.viewOnlyRoot.visible;
    const prevGridOpacity = this.decorations.getGridOpacity();
    const prevFurnitureVisible = this.furnitureMeshes.map((m) => m.visible);
    const prevElectricalVisible = this.electricalMeshes.map((m) => m.visible);
    const prevCeilingVisible = this.ceilingMeshes.map((m) => m.visible);
    const prevShadowMapEnabled = this.renderer.shadowMap.enabled;

    this.topicGroup.visible = false;
    this.exportRoot.visible = true;
    this.viewOnlyRoot.visible = options.includeViewOnly === true;
    // 平台地面是建筑实体几何，俯瞰要画出来；其余 view-only 覆盖层（MEP/电气拓扑
    // 等）仍隐藏。viewOnlyRoot 隐藏时子节点不渲染，所以抓图期间把平台 mesh 临时
    // 挂到 exportRoot 下（平台本来就是 viewOnlyRoot 的直属子节点，抓完原样挂回）。
    const platformMeshes: THREE.Object3D[] = [];
    this.viewOnlyRoot.traverse((object) => {
      if (object.userData.type === 'platform') platformMeshes.push(object);
    });
    for (const mesh of platformMeshes) this.exportRoot.add(mesh);
    this.decorations.setGridOpacity(0);
    if (!options.includeFurniture) {
      for (const mesh of this.furnitureMeshes) {
        mesh.visible = false;
      }
    }
    for (const mesh of this.electricalMeshes) {
      mesh.visible = false;
    }
    for (const mesh of this.ceilingMeshes) {
      mesh.visible = false;
    }
    this.renderer.shadowMap.enabled = false;

    try {
      const bounds = options.bounds ?? this.topDownLayoutBounds;
      const padding = options.bounds ? 0.12 : 0;
      const minX = bounds.minX - padding;
      const maxX = bounds.maxX + padding;
      const minZ = bounds.minZ - padding;
      const maxZ = bounds.maxZ + padding;
      const width = maxX - minX;
      const depth = maxZ - minZ;
      const size = options.size ?? 2048;
      const aspect = width / depth;
      const renderWidth = Math.round(size * Math.max(aspect, 1));
      const renderHeight = Math.round(size / Math.min(aspect, 1));

      const centerX = (minX + maxX) / 2;
      const centerZ = (minZ + maxZ) / 2;
      const orthoCam = options.view === 'high-perspective'
        ? new THREE.PerspectiveCamera(48, renderWidth / renderHeight, 0.1, 200)
        : new THREE.OrthographicCamera(width / -2, width / 2, depth / 2, depth / -2, 0.1, 200);
      if (options.view === 'high-perspective') {
        orthoCam.position.set(centerX + width * 0.72, 8.5, centerZ + depth * 0.78);
        orthoCam.lookAt(centerX, 0.7, centerZ);
      } else {
        orthoCam.position.set(centerX, 50, centerZ);
        orthoCam.up.set(0, 0, -1);
        orthoCam.lookAt(centerX, 0, centerZ);
      }
      orthoCam.updateProjectionMatrix();

      renderTarget = new THREE.WebGLRenderTarget(renderWidth, renderHeight);
      this.renderer.setRenderTarget(renderTarget);
      // 渲染 scene 而非孤立 exportRoot：灯光/scene.environment 挂在 scene 上，
      // 只渲染 exportRoot 会丢光导致全黑。capture 前已隐藏 viewOnlyRoot/topicGroup，
      // 因此画面仍只包含 HOUSE_EXPORT 内容。
      this.renderer.render(this.scene, orthoCam);

      const buffer = new Uint8Array(renderWidth * renderHeight * 4);
      this.renderer.readRenderTargetPixels(renderTarget, 0, 0, renderWidth, renderHeight, buffer);
      return this.rgbaToPng(buffer, renderWidth, renderHeight, options.bounds, options.view);
    } finally {
      this.topicGroup.visible = prevTopicVisible;
      this.exportRoot.visible = prevExportVisible;
      this.viewOnlyRoot.visible = prevViewOnlyVisible;
      for (const mesh of platformMeshes) this.viewOnlyRoot.add(mesh);
      this.decorations.setGridOpacity(prevGridOpacity);
      for (let i = 0; i < this.furnitureMeshes.length; i++) {
        this.furnitureMeshes[i].visible = prevFurnitureVisible[i];
      }
      for (let i = 0; i < this.electricalMeshes.length; i++) {
        this.electricalMeshes[i].visible = prevElectricalVisible[i];
      }
      for (let i = 0; i < this.ceilingMeshes.length; i++) {
        this.ceilingMeshes[i].visible = prevCeilingVisible[i];
      }
      this.renderer.shadowMap.enabled = prevShadowMapEnabled;
      this.renderer.setRenderTarget(null);
      if (renderTarget) {
        renderTarget.dispose();
      }
      if (resumePlanCut) this.applyPlanCut();
    }
  }

  async captureRoomAudit(options: RoomAuditCaptureOptions): Promise<string> {
    await this.whenReady();
    const bounds = options.bounds;
    const size = options.size ?? 1800;
    const width = Math.round(size * Math.max((bounds.maxX - bounds.minX) / (bounds.maxZ - bounds.minZ), 1));
    const height = Math.round(size / Math.min((bounds.maxX - bounds.minX) / (bounds.maxZ - bounds.minZ), 1));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const pad = 110;
    const sx = (width - pad * 2) / (bounds.maxX - bounds.minX);
    const sz = (height - pad * 2) / (bounds.maxZ - bounds.minZ);
    const point = (x: number, z: number) => ({ x: pad + (x - bounds.minX) * sx, y: height - pad - (z - bounds.minZ) * sz });
    const rect = (minX: number, maxX: number, minZ: number, maxZ: number, fill: string, stroke = fill, lineWidth = 3) => {
      const a = point(minX, minZ); const b = point(maxX, maxZ);
      ctx.fillStyle = fill; ctx.fillRect(a.x, b.y, b.x - a.x, a.y - b.y);
      ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.strokeRect(a.x, b.y, b.x - a.x, a.y - b.y);
    };
    const line = (x1: number, z1: number, x2: number, z2: number, color: string, lineWidth = 8, dash: number[] = []) => {
      const a = point(x1, z1); const b = point(x2, z2); ctx.beginPath(); ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = lineWidth; ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    };
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
    const label = (text: string, x: number, z: number, _color = '#000000', font = 'bold 42px sans-serif') => {
      ctx.font = font;
      const metrics = ctx.measureText(text);
      const margin = 18;
      const p = point(x, z);
      const px = clamp(p.x, margin + metrics.width / 2, width - margin - metrics.width / 2);
      const fontSize = Number.parseFloat(font) || 42;
      const py = clamp(p.y, margin + fontSize, height - margin);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px - metrics.width / 2 - 12, py - fontSize - 10, metrics.width + 24, fontSize + 20);
      ctx.fillStyle = '#000000';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 8;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.strokeText(text, px, py);
      ctx.fillText(text, px, py);
      ctx.textAlign = 'start';
    };
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, width, height);
    rect(bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, '#eef2f6', '#17212b', 12);
    const aabb = (object: THREE.Object3D | undefined) => { if (!object) return undefined; const box = new THREE.Box3().setFromObject(object); return { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z }; };
    // vanity 自 issue #98 PR-3 起挂墙定位（无绝对 x/z）：审计框直接取 runtime mesh AABB，
    // 不再按手写半宽拼框（旧 ±0.20/±0.40 是柜深 0.40 时代的口径，已随声明源删除）。
    const vanityBox = aabb(this.findAuditObject('gbath.vanity'));
    const vanityConfig = this.auditFurnishings.guest_bath?.find((item) => item.id === 'gbath.vanity');
    const vanityFacing = vanityConfig?.wall_side ?? 'west';
    const facingArrow: Record<WallSide, string> = { north: '↑', south: '↓', east: '→', west: '←' };
    const facingName: Record<WallSide, string> = { north: '北', south: '南', east: '东', west: '西' };
    const configuredToilet = this.auditFurnishings.guest_bath?.find((item) => item.type === 'toilet' && item.x !== undefined && item.z !== undefined);
    const toiletBox = configuredToilet ? { minX: configuredToilet.x! - 0.225, maxX: configuredToilet.x! + 0.325, minZ: configuredToilet.z! - 0.20, maxZ: configuredToilet.z! + 0.20 } : aabb(this.findAuditObject('gbath.toilet'));
    const showerDoor = this.auditSceneElements.find((candidate) => candidate.id === 'multi_panel_sliding_door_gbath');
    if (!showerDoor || showerDoor.type !== 'multi_panel_sliding_door_run') throw new Error('captureRoomAudit: 缺 multi_panel_sliding_door_gbath，无法解算三联动门');
    const showerDoorGeometry = multiPanelSlidingDoorGeometry(
      showerDoor,
      this.auditSceneElements.filter((candidate): candidate is Extract<SceneElement, { type: 'wall' }> => candidate.type === 'wall'),
    );
    const shower = this.auditPlumbing.find((candidate) => candidate.room === 'guest_bath' && candidate.type === 'shower');
    // 花洒点位只走单一墙锚解算；失败即审计失败，不回落旧硬编码坐标。
    const showerPlacement = shower ? resolvePointPlacementInWalls(shower, this.pointWallIndex, this.mountHostIndex, pointPlacementIndex(this.auditPlumbing)).placement : undefined;
    if (!showerPlacement) throw new Error('captureRoomAudit: shower_gbath 墙锚解算失败');
    const showerPoint = { x: showerPlacement.x, z: showerPlacement.z };
    const dividerZ = (showerDoorGeometry.start.z + showerDoorGeometry.end.z) / 2;
    rect(bounds.minX, bounds.maxX, dividerZ, bounds.maxZ, 'rgba(245, 158, 11, 0.18)', '#d97706', 4);
    rect(bounds.minX, bounds.maxX, bounds.minZ, dividerZ, 'rgba(14, 165, 233, 0.18)', '#0284c7', 4);
    for (const candidate of this.auditSceneElements) {
      if (candidate.type === 'wall') {
        const x1 = candidate.x1; const z1 = candidate.z1; const x2 = candidate.x2; const z2 = candidate.z2;
        if (Math.max(x1, x2) >= bounds.minX && Math.min(x1, x2) <= bounds.maxX && Math.max(z1, z2) >= bounds.minZ && Math.min(z1, z2) <= bounds.maxZ) line(x1, z1, x2, z2, '#17212b', 12);
      }
    }
    const arrowWest = (x: number, z: number, _color = '#000000', length = 0.7) => {
      const head = Math.max(24, Math.min(42, Math.abs(sx) * 0.14));
      const margin = 24;
      const center = point(x, z);
      const startX = clamp(center.x + Math.abs(sx) * length / 2, margin + head, width - margin);
      const endX = clamp(center.x - Math.abs(sx) * length / 2, margin, width - margin - head);
      const y = clamp(center.y, margin + head, height - margin - head);
      ctx.strokeStyle = '#000000'; ctx.fillStyle = '#000000'; ctx.lineWidth = 18; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(endX, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(endX, y); ctx.lineTo(endX + head, y - head * 0.62); ctx.lineTo(endX + head, y + head * 0.62); ctx.closePath(); ctx.fill(); ctx.lineCap = 'butt';
    };
    const drawVanity = (box: ReturnType<typeof aabb>) => {
      if (!box) return; const w = box.maxX - box.minX; const d = box.maxZ - box.minZ; const inset = Math.min(w, d) * 0.16;
      rect(box.minX, box.maxX, box.minZ, box.maxZ, 'rgba(124, 58, 237, 0.28)', '#4c1d95', 8);
      if (vanityFacing === 'west') line(box.maxX, box.minZ, box.maxX, box.maxZ, '#2e1065', 14);
      else if (vanityFacing === 'east') line(box.minX, box.minZ, box.minX, box.maxZ, '#2e1065', 14);
      else if (vanityFacing === 'north') line(box.minX, box.minZ, box.maxX, box.minZ, '#2e1065', 14);
      else line(box.minX, box.maxZ, box.maxX, box.maxZ, '#2e1065', 14);
      rect(box.minX + inset, box.maxX - inset, box.minZ + inset, box.maxZ - inset, 'rgba(255,255,255,0.82)', '#6d28d9', 5);
      const basin = point((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2); ctx.fillStyle = '#bfdbfe'; ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(basin.x, basin.y, Math.max(18, Math.abs(sx) * w * 0.19), Math.max(12, Math.abs(sz) * d * 0.22), 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const markerZ = clamp(box.minZ + d * 0.5, bounds.minZ + 0.45, bounds.maxZ - 0.45);
      if (vanityFacing === 'west') arrowWest((box.minX + box.maxX) / 2, markerZ);
      label(`台盆正面${facingArrow[vanityFacing]}${facingName[vanityFacing]}`, (box.minX + box.maxX) / 2, markerZ - 0.32);
    };
    const drawToilet = (box: ReturnType<typeof aabb>) => {
      if (!box) return; const w = box.maxX - box.minX; const d = box.maxZ - box.minZ; const tankW = Math.max(w * 0.28, 0.12); const tankX = box.maxX - tankW;
      rect(box.minX, box.maxX, box.minZ, box.maxZ, 'rgba(220, 38, 38, 0.16)', '#991b1b', 7); rect(tankX, box.maxX, box.minZ, box.maxZ, 'rgba(127, 29, 29, 0.72)', '#450a0a', 6);
      const bowl = point((box.minX + tankX) / 2, (box.minZ + box.maxZ) / 2); ctx.fillStyle = '#fee2e2'; ctx.strokeStyle = '#991b1b'; ctx.lineWidth = 6; ctx.beginPath(); ctx.ellipse(bowl.x, bowl.y, Math.max(20, Math.abs(sx) * w * 0.25), Math.max(14, Math.abs(sz) * d * 0.32), 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const markerZ = clamp(box.minZ + d * 0.5, bounds.minZ + 0.45, bounds.maxZ - 0.45);
      arrowWest((box.minX + box.maxX) / 2, markerZ); label('马桶朝西', (box.minX + box.maxX) / 2, markerZ + 0.32);
    };
    const drawShower = (box: ReturnType<typeof aabb>) => {
      if (!box) return; const x = box.maxX - Math.max(0.14, (box.maxX - box.minX) * 0.12); const z = clamp(bounds.minZ + Math.max(0.28, (dividerZ - bounds.minZ) * 0.28), bounds.minZ + 0.45, bounds.maxZ - 0.45); const p = point(x, z);
      ctx.fillStyle = '#0f766e'; ctx.strokeStyle = '#064e3b'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(p.x, p.y, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      line(x - 0.08, z, x - 0.42, z, '#000000', 12); line(x - 0.18, z - 0.12, x - 0.42, z, '#000000', 10); line(x - 0.18, z + 0.12, x - 0.42, z, '#000000', 10);
      label('花洒朝西', clamp(x - 0.55, bounds.minX + 0.7, bounds.maxX - 0.7), z + 0.32);
    };
    for (const panel of showerDoorGeometry.panels) {
      line(
        showerDoorGeometry.start.x + showerDoorGeometry.ux * panel.from,
        showerDoorGeometry.start.z + showerDoorGeometry.uz * panel.from,
        showerDoorGeometry.start.x + showerDoorGeometry.ux * panel.to,
        showerDoorGeometry.start.z + showerDoorGeometry.uz * panel.to,
        '#075bd5', 18,
      );
    }
    const frameBox = showerDoorGeometry.frameBand.aabb;
    rect(frameBox.minX, frameBox.maxX, frameBox.minZ, frameBox.maxZ, 'rgba(14,165,233,0.08)', '#075bd5', 5);
    const stackBox = showerDoorGeometry.stack;
    rect(stackBox.minX, stackBox.maxX, stackBox.minZ, stackBox.maxZ, 'rgba(245,158,11,0.28)', '#d97706', 6);
    const postAlong = stackBox.to >= showerDoorGeometry.length - 1e-6 ? showerDoorGeometry.length : 0;
    const postBase = { x: showerDoorGeometry.start.x + showerDoorGeometry.ux * postAlong, z: showerDoorGeometry.start.z + showerDoorGeometry.uz * postAlong };
    line(postBase.x, postBase.z, postBase.x + showerDoorGeometry.normal.x * showerDoorGeometry.track.depth, postBase.z + showerDoorGeometry.normal.z * showerDoorGeometry.track.depth, '#7c2d12', 14);
    const openClearance = showerDoorGeometry.length - showerDoorGeometry.panelWidth;
    label(`三联动门 ${showerDoor.open ? '开' : '关'}态 · 东叠`, (showerDoorGeometry.start.x + showerDoorGeometry.end.x) / 2, dividerZ - 0.32);
    label(`开态净空≈${openClearance.toFixed(3)}m`, (stackBox.minX + showerDoorGeometry.start.x) / 2, dividerZ + 0.30);
    label('东端叠收栈体', (stackBox.minX + stackBox.maxX) / 2, stackBox.maxZ + 0.18, '#9a3412', 'bold 20px sans-serif');
    drawVanity(vanityBox); drawToilet(toiletBox); drawShower({ minX: showerPoint.x, maxX: showerPoint.x, minZ: showerPoint.z, maxZ: showerPoint.z });
    label(`马桶 AABB x[${toiletBox?.minX.toFixed(3) ?? 'n/a'},${toiletBox?.maxX.toFixed(3) ?? 'n/a'}] z[${toiletBox?.minZ.toFixed(3) ?? 'n/a'},${toiletBox?.maxZ.toFixed(3) ?? 'n/a'}]`, bounds.minX + 0.05, bounds.minZ + 0.28, '#991b1b', 'bold 20px sans-serif');
    line(bounds.minX, bounds.maxZ, bounds.maxX, bounds.maxZ, '#17212b', 12); label(`南墙 z=${bounds.maxZ.toFixed(2)}`, bounds.minX + 0.08, bounds.maxZ - 0.16, '#17212b', 'bold 20px sans-serif');
    line(bounds.minX, bounds.minZ, bounds.minX, bounds.maxZ, '#17212b', 12); line(bounds.maxX, bounds.minZ, bounds.maxX, bounds.maxZ, '#17212b', 12);
    label('北 ↑', bounds.minX + 0.12, bounds.minZ + 0.34, '#111827'); label('东 →', bounds.maxX - 0.58, (bounds.minZ + bounds.maxZ) / 2, '#111827');
    ctx.font = 'bold 26px sans-serif'; ctx.fillStyle = '#111827'; ctx.fillText(`客卫专用平面审查 · bounds x[${bounds.minX.toFixed(2)}, ${bounds.maxX.toFixed(2)}] z[${bounds.minZ.toFixed(2)}, ${bounds.maxZ.toFixed(2)}]`, 30, 42);
    return canvas.toDataURL('image/png');
  }

  private findAuditObject(objectId: string): THREE.Object3D | undefined {
    let found: THREE.Object3D | undefined;
    this.scene.traverse((object) => { if (!found && object.userData?.objectId === objectId) found = object; });
    return found;
  }

  private rgbaToPng(rgba: Uint8Array, width: number, height: number, bounds?: CaptureBounds, view?: CaptureOptions['view']): string {
    const flipped = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * width * 4;
      const dstRow = y * width * 4;
      flipped.set(rgba.subarray(srcRow, srcRow + width * 4), dstRow);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const imageData = new ImageData(new Uint8ClampedArray(flipped), width, height);
    ctx.putImageData(imageData, 0, 0);
    if (bounds) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(18, 18, Math.min(width - 36, 560), 72);
      ctx.fillStyle = '#18212b';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(view === 'high-perspective' ? '客卫高位透视审查' : '客卫正俯瞰审查 · 北↑ 东→', 32, 48);
      ctx.font = '16px sans-serif';
      ctx.fillText(`bounds x[${bounds.minX.toFixed(2)}, ${bounds.maxX.toFixed(2)}] z[${bounds.minZ.toFixed(2)}, ${bounds.maxZ.toFixed(2)}] · 洁具朝向见平面标注`, 32, 74);
      ctx.restore();
    }
    return canvas.toDataURL('image/png');
  }

  private onTopDownChange(enabled: boolean): void {
    this.topicGroup.visible = !enabled;
    this.decorations.setGridOpacity(enabled ? 0.15 : 1.0);
    this.controls.enabled = enabled ? !this.cameraAnimator.isAnimating() : this._mode === 'orbit';
    this.controls.enableRotate = !enabled;
    this.controls.maxPolarAngle = enabled ? 0.1 : Math.PI / 2 - 0.05;
    if (enabled) this.applyPlanCut();
    else this.restorePlanCut();
    this.applyAmbientOcclusion();
    this.requestRender();
  }

  /** 只在俯视态启用；检视层/诊断层按 type 与 inspectionLayer 明确排除。 */
  private applyPlanCut(): void {
    if (!this.isTopDown() || this.planCutActive) return;
    this.planCutActive = true;
    this.renderer.localClippingEnabled = true;
    if (this.planCutRoot.parent !== this.viewOnlyRoot) this.viewOnlyRoot.add(this.planCutRoot);
    this.clearPlanCutOverlay();
    this.planCutRoot.visible = true;

    const shearWallIds = new Set<string>();
    for (const element of this.auditSceneElements) {
      if ((element.type === 'wall' || element.type === 'wall_run')
        && (element as { structure?: string }).structure === 'shear') {
        shearWallIds.add(element.id);
      }
    }

    const cutMeshes = new Set<THREE.Mesh>();
    const hiddenRoots = new Set<THREE.Object3D>();
    this.exportRoot.traverse((object) => {
      if (this.isPlanCutProtected(object)) return;
      const type = String(object.userData?.type ?? '');
      if (ARCHITECTURAL_CUT_TYPES.has(type)) {
        if ((object as THREE.Mesh).isMesh) cutMeshes.add(object as THREE.Mesh);
        else object.traverse((child) => {
          if ((child as THREE.Mesh).isMesh && !this.isPlanCutProtected(child)) cutMeshes.add(child as THREE.Mesh);
        });
      }
    });
    // InteriorLightingSystem 直接挂 scene；灯具表现mesh与点位/检视层按元数据区分。
    this.scene.traverse((object) => {
      if (this.isPlanCutProtected(object)) return;
      const type = String(object.userData?.type ?? '');
      const fixtureType = String(object.userData?.fixtureType ?? '');
      const furnishingType = String(object.userData?.furnishingType ?? '');
      if (type === 'ceiling_zone_solid'
        || furnishingType === 'ceiling_light'
        || (type === 'lighting_fixture' && CEILING_FIXTURE_TYPES.has(fixtureType))) {
        hiddenRoots.add(object);
        return;
      }
      // 其余表现件仅当整个包围盒都在剖切面之上时隐藏；高柜不在此列。
      if ((type === 'curtain' || type === 'lighting_fixture') && !hiddenRoots.has(object)) {
        const bounds = new THREE.Box3().setFromObject(object);
        if (!bounds.isEmpty() && bounds.min.y >= PLAN_CUT_HEIGHT_Y) hiddenRoots.add(object);
      }
    });

    this.planCutMeshes = [...cutMeshes];
    for (const mesh of this.planCutMeshes) {
      this.syncPlanCutMeshMaterial(mesh);
      this.addPlanCutCap(mesh, shearWallIds);
    }
    for (const object of hiddenRoots) {
      if (!this.planCutHiddenObjects.has(object)) this.planCutHiddenObjects.set(object, object.visible);
      object.visible = false;
    }

    this.addPlanCutLines();
    this.planCutRoot.traverse((object) => object.layers.set(PLAN_CUT_LAYER));
    for (const camera of [this.camera, this.topDownCamera]) {
      if (!this.planCutCameraLayers.has(camera)) this.planCutCameraLayers.set(camera, camera.layers.mask);
      camera.layers.enable(PLAN_CUT_LAYER);
    }
    this.syncPlanCutHvacVisibility();
  }

  private isPlanCutProtected(object: THREE.Object3D): boolean {
    return typeof object.userData?.inspectionLayer === 'string'
      || object.userData?.inspectionVisibleOnly === true
      || object.userData?.type === 'plan_cut_fill';
  }

  /** 高亮/材质预览可能替换墙材质；每帧只对新材质补裁剪，不改检视层材质。 */
  private syncPlanCutMaterials(): void {
    if (!this.planCutActive) return;
    for (const mesh of this.planCutMeshes) this.syncPlanCutMeshMaterial(mesh);
    // 灯光系统会在日间/夜间同步时重写 visual.visible；俯视态每帧重新守住隐藏快照。
    for (const object of this.planCutHiddenObjects.keys()) object.visible = false;
    this.syncPlanCutHvacVisibility();
  }

  /**
   * 俯视默认态隐藏剖切面以上的暖通表现实体；显式空调设备/机电总览打开时恢复。
   * 合批 unit 走 SceneBatcher 桥接，未合批 LineSegments 随 unit.visible 一起隐藏。
   */
  private syncPlanCutHvacVisibility(forceRestore = false): void {
    if (!this.planCutHvacUnits?.size) return;
    const hideForPlan = !forceRestore
      && this.planCutActive
      && this.hvacRenderer?.isCoordinationVisible() !== true
      && !this.mepOverviewState;
    for (const [unit, snapshot] of this.planCutHvacUnits) {
      const shouldHide = hideForPlan && snapshot.bounds.min.y >= PLAN_CUT_HEIGHT_Y;
      if (shouldHide) {
        if (this.planCutHvacHidden.has(unit)) continue;
        this.batcher.setUnitVisible(unit, false);
        unit.visible = false;
        this.planCutHvacHidden.add(unit);
        continue;
      }
      if (!this.planCutHvacHidden.delete(unit)) continue;
      const objectId = String(unit.userData?.objectId ?? '');
      const visible = this.accessPanelOpen.has(objectId) ? false : snapshot.visible;
      this.batcher.setUnitVisible(unit, visible);
      unit.visible = visible;
    }
  }

  private syncPlanCutMeshMaterial(mesh: THREE.Mesh): void {
    const current = mesh.material;
    if (this.planCutMeshMaterials.get(mesh) === current) return;
    const materials = Array.isArray(current) ? current : [current];
    for (const material of materials) {
      if (this.planCutMaterialSnapshots.has(material)) continue;
      this.planCutMaterialSnapshots.set(material, {
        clippingPlanes: material.clippingPlanes,
        clipShadows: material.clipShadows,
      });
      material.clippingPlanes = [this.planCutPlane];
      material.clipShadows = true;
      material.needsUpdate = true;
    }
    this.planCutMeshMaterials.set(mesh, current);
  }

  private addPlanCutCap(mesh: THREE.Mesh, shearWallIds: ReadonlySet<string>): void {
    const parameters = (mesh.geometry as THREE.BufferGeometry & {
      parameters?: { width?: number; depth?: number };
    }).parameters;
    if (!parameters?.width || !parameters?.depth) return;
    mesh.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3().setFromObject(mesh);
    if (bounds.isEmpty() || bounds.min.y >= PLAN_CUT_HEIGHT_Y || bounds.max.y <= PLAN_CUT_HEIGHT_Y) return;

    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    mesh.matrixWorld.decompose(position, quaternion, scale);
    const sourceId = sourceWallIdOf(String(mesh.userData?.objectId ?? ''));
    const shear = shearWallIds.has(sourceId) || mesh.userData?.wallType === 'structure';
    let material = this.planCutFillMaterials[shear ? 1 : 0];
    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color: shear ? PLAN_CUT_SHEAR_COLOR : PLAN_CUT_NORMAL_COLOR,
        side: THREE.FrontSide,
        toneMapped: false,
      });
      this.planCutFillMaterials[shear ? 1 : 0] = material;
    }
    const geometry = new THREE.PlaneGeometry(
      parameters.width * Math.abs(scale.x),
      parameters.depth * Math.abs(scale.z),
    );
    geometry.rotateX(-Math.PI / 2);
    geometry.applyQuaternion(quaternion);
    const cap = new THREE.Mesh(geometry, material);
    cap.position.set(position.x, PLAN_CUT_HEIGHT_Y + 0.002, position.z);
    cap.userData = {
      type: 'plan_cut_fill',
      fillKind: shear ? 'shear' : 'wall',
      sourceObjectId: mesh.userData?.objectId,
    };
    cap.renderOrder = 5;
    cap.raycast = () => undefined;
    this.planCutRoot.add(cap);
  }

  /** 窗/幕墙在正俯视下只留声明几何的细线，不保留整高玻璃面。 */
  private addPlanCutLines(): void {
    const material = new THREE.LineBasicMaterial({
      color: 0x6f7780,
      transparent: true,
      opacity: 0.75,
      toneMapped: false,
    });
    this.planCutFillMaterials.push(material);
    const addLine = (a: { x: number; z: number }, b: { x: number; z: number }) => {
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(a.x, PLAN_CUT_HEIGHT_Y + 0.004, a.z),
        new THREE.Vector3(b.x, PLAN_CUT_HEIGHT_Y + 0.004, b.z),
      ]);
      const line = new THREE.Line(geometry, material);
      line.raycast = () => undefined;
      this.planCutRoot.add(line);
    };

    for (const element of this.auditSceneElements) {
      if (element.type === 'curtain_run') {
        const paths = element.parts?.length ? element.parts.map((part) => part.points) : [element.points];
        for (const points of paths) {
          for (let index = 1; index < points.length; index++) addLine(points[index - 1], points[index]);
        }
      }
      if (element.type !== 'wall') continue;
      const segments = element.segments?.length ? element.segments : [element];
      for (const opening of element.openings ?? []) {
        if (opening.type !== 'window') continue;
        const segment = segments.find((candidate) => {
          const dx = candidate.x2 - candidate.x1;
          const dz = candidate.z2 - candidate.z1;
          const lengthSq = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((opening.x - candidate.x1) * dx + (opening.z - candidate.z1) * dz) / lengthSq));
          return Math.hypot(opening.x - (candidate.x1 + t * dx), opening.z - (candidate.z1 + t * dz)) < 0.05;
        }) ?? segments[0];
        const length = Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1) || 1;
        const ux = (segment.x2 - segment.x1) / length;
        const uz = (segment.z2 - segment.z1) / length;
        const half = opening.width / 2;
        addLine(
          { x: opening.x - ux * half, z: opening.z - uz * half },
          { x: opening.x + ux * half, z: opening.z + uz * half },
        );
      }
    }
  }

  private restorePlanCut(): void {
    if (!this.planCutActive) return;
    this.syncPlanCutHvacVisibility(true);
    for (const [object, visible] of this.planCutHiddenObjects) object.visible = visible;
    for (const [material, snapshot] of this.planCutMaterialSnapshots) {
      material.clippingPlanes = snapshot.clippingPlanes;
      material.clipShadows = snapshot.clipShadows;
      material.needsUpdate = true;
    }
    for (const [camera, mask] of this.planCutCameraLayers) camera.layers.mask = mask;
    this.planCutRoot.visible = false;
    this.planCutHiddenObjects.clear();
    this.planCutHvacHidden.clear();
    this.planCutMaterialSnapshots.clear();
    this.planCutMeshMaterials.clear();
    this.planCutCameraLayers.clear();
    this.planCutMeshes = [];
    this.planCutActive = false;
  }

  private clearPlanCutOverlay(): void {
    const materials = new Set<THREE.Material>();
    for (const child of [...this.planCutRoot.children]) {
      this.planCutRoot.remove(child);
      child.traverse((object) => {
        const renderable = object as THREE.Mesh;
        renderable.geometry?.dispose();
        const material = renderable.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) for (const item of material) materials.add(item);
        else if (material) materials.add(material);
      });
    }
    for (const material of materials) material.dispose();
    this.planCutFillMaterials = [];
  }

  async buildFromCatalog(projectData: ProjectData, anchorWalls?: WallSegment[]): Promise<void> {
    this.readyState = 'loading';
    // 整场重建 = 三段诊断全部作废（上一次场景的结论不再描述这次场景）；
    // 各自的产地随后重新填自己那一段，没填 = 该产地本次无诊断。
    this.placementDiagnostics = { scene: [], hvac: [], points: [] };
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    try {
    this.restorePlanCut();
    this.planCutHvacUnits.clear();
    this.clearPlanCutOverlay();
    this.clearRoot(this.exportRoot);
    this.clearRoot(this.builderViewRoot);
    this.clearRoot(this.viewOnlyRoot, (object) => object.userData.type === 'platform');
    this.decorations.clearDynamic();
    this.rooms = {};
    this.platform = undefined;
    this.floorMeshes = [];
    this.wallMeshes = [];
    this.ceilingMeshes = [];
    this.ceilingRaycast = [];
    this.curtainRegistry.clear();
    this.glassMeshes = [];
    this.materials.clearGlassRegistry();
    this.batcher.clearScope('electrical');
    this.batcher.clearScope('hvac');
    this.batcher.clearScope('doors');
    this.furnitureMeshes = [];
    this.countertopMeshes = [];
    this.electricalMeshes = [];
    this.infrastructureMeshes = [];
    this.doorMeshes = [];
    this.slidingDoorGroups.clear();
    this.singlePocketDoorGroups.clear();
    this.multiPanelSlidingDoorGroups.clear();
    this.wallSegmentIndex.clear();
    this.pointWallIndex.clear();
    this.plumbingHeights = null;
    this.roomMeta.clear();
    this.auditFurnishings = projectData.house.furnishings ?? {};
    this.auditSceneElements = projectData.house.sceneElements ?? [];
    this.auditPlumbing = [];

    this.clearRoot(this.topicGroup);
    if (this.topicGroup.parent !== this.scene) this.scene.add(this.topicGroup);

    const input = parseSceneInput({
      // rooms 缺省按空场景处理：入参是 Partial（容缺路径与测试只传局部数据），
      // 与下方 furnishings/electrical 的 `?? {}` / `?? []` 同一口径。
      rooms: projectData.house.rooms ?? [],
      platform: projectData.house.platform,
      platforms: projectData.house.platforms,
      elements: projectData.house.sceneElements,
      // 定位基准墙全量（#98 Tier 1）：/api/project-snapshot 顶层 walls 下发的表，由 App 经
      // buildFromCatalog 第二参数传入——不挂在 projectData 上（api-project-scene-
      // contract 断言 4 会把 projectData.* 读取逐条到 /api/project 响应里取值，
      // 该字段不是该响应的字段）。含 suppressed 玻璃线；缺省时 parseSceneInput
      // 从 sceneElements 派生墙表（旧行为，玻璃线旁的墙锚家具解不出、走
      // placementDiagnostics 显形）。
      walls: anchorWalls,
      ceilingZones: projectData.house.ceilingZones,
      furnishings: projectData.house.furnishings,
      // 未按阶段过滤的全量家具——仅用于 mountHosts 定位宿主（2026-11-09 结构修复：
      // 阶段可见性不该让挂载点位失去宿主）。缺省时 SceneBuilder 回退到 furnishings。
      // 直传字段（不再用条件展开）：字段声明在 scene-input.ts，excess property check 才能生效。
      furnishingsAll: projectData.house.furnishingsAll,
      electrical: projectData.house.electrical,
      // 包管/壁龛与专用花洒首建就要解算，不能等刷新才补 plumbing。
      plumbing: projectData.house.plumbing,
    });
    const materialProvider: SceneMaterialProvider = {
      curtain: ({ element, layer }) => layer === 'sheer' ? this.materials.makeSheerMaterial() : layer === 'blackout' ? this.materials.makeBlackoutMaterial() : this.materials.makeBlindMaterial(element.height),
      curtainRun: () => this.materials.makeLowEGlassMaterial(),
      frostedPrivacy: () => this.materials.makeFrostedPrivacyMaterial(),
      showerScreen: () => this.materials.makeShowerScreenMaterial(),
      multiPanelSlidingDoorGlass: () => this.materials.makeShowerScreenMaterial(),
      windowGlass: () => this.materials.makeWindowGlassMaterial(),
      slidingDoorGlass: ({ paneWidth }) => this.materials.makeFlutedGlassMaterial(paneWidth, undefined, 0.35),
      furnitureGlass: ({ paneWidth, tint }) => this.materials.makeFlutedGlassMaterial(paneWidth, tint),
    };
    // 暖通实体装配源（issue #98 S1，E7）：原 `projectData.renderFactsSources ?? buildHvacBuilderSources({projection})`
    // 回退产出 **projection-only 源**——projection 没有 electrical，6 个 power anchor 解析失败被
    // HvacBuilder 静默 continue 丢掉（A §2c 实测丢 6/47），且 renderFactsSources 全仓无赋值、
    // 回退是唯一实际路径。现删回退与死字段，首建即按 SceneBuilder/DXF/verify 同一构造补
    // electrical + pointWalls/mountHosts（App 随后 rebuildHvacProjection 传的同源完整集）。
    // 投影随 /api/project 一次下发，位置是**响应顶层**（疗法① PR #162 归位；2026-11-09 起
    // 路由的条件 spread 已移到 house 字面量之外）。此前消费方按顶层读而路由发在 house 内，
    // 顶层恒 undefined → HVAC 源空 → 三件冷凝链家具静默缺失。
    // 外机随投影一起下发（PR #122 Codex blocking，2026-11-10）：implemented 投影带
    // `hvac.outdoor`，`buildHvacBuilderSources` 在没有 hvac facts 的路径上取它，首建因此
    // 能解出 confirmed `outdoor_a2`——不再产生「ref outdoor 宿主不在来源里」这条本可避免
    // 的诊断（该诊断曾长期残留并让 #181 的导出守卫拒绝一份完好场景）。
    // 点位定位索引走 shared/placement-indexes.ts 单一产地（issue #98 疗法②）：墙取本次建场
    // 墙几何，mountHosts 取**全量** furnishingsAll（一期不显示的柜仍可能是已交付点位的宿主；
    // 缺省回退 furnishings，与 SceneBuilder 的 hostFurnishings 同口径）。
    const placementIndexes = buildPlacementIndexes({
      geometry: { walls: input.walls },
      furnishings: input.furnishingsAll ?? input.furnishings ?? {},
    });
    const hvacSources: HvacBuilderSources | undefined = projectData.renderFactsProjection
      ? buildHvacBuilderSources({
        projection: projectData.renderFactsProjection,
        electrical: projectData.house.electrical ?? [],
        pointWalls: placementIndexes.pointWalls,
        mountHosts: placementIndexes.mountHosts,
      })
      : undefined;
    // HVAC **实体**不在这次 buildScene 里建：这里只给 `diagram`（供冷凝链锚点派生），
    // entity 由本方法末尾唯一的 HVAC 构建路径 rebuildHvacProjection 建（PR #122 Codex
    // blocking，2026-11-10）。理由：诊断必须只有一个产地，重建时才能整体替换而不是追加——
    // buildScene 的 report 里混着家具/冷凝链/点位诊断，若 HVAC 诊断也混进去，成功重建也
    // 清不掉它（首建那条 outdoor_a2 残留就是这么来的）。
    const hvacDiagram = projectData.renderFactsProjection?.hvac.status === 'implemented'
      ? projectData.renderFactsProjection.hvac.diagram
      : undefined;
    const result = buildScene({
      ...input,
      // 与 HVAC/标注/刷新同一 placement-indexes 产地；缺它时包管/壁龛拒绝渲染。
      pointWalls: placementIndexes.pointWalls,
      options: {
        materialProvider,
        curtainRooms: input.rooms,
        hvac: hvacDiagram && hvacSources ? { diagram: hvacDiagram, sources: hvacSources } : undefined,
        // condensate-master 穿墙锚点（issue #98 PR-10 立项；三件链家具已随 #116 删除、
        // 链随 2026-11-14 全带泵重画退役，现为路由首条穿墙声明 w_strip_east 的派生点）。
        condensatePenetration: projectData.house.condensatePenetration,
      },
    });
    for (const child of [...result.exportRoot.children]) this.exportRoot.add(child);
    // 建场诊断（issue #98 PR-3）：定位声明解不出来的件不会进场景，逐条留在这里由 App 显形
    // （DXF 导出与 verify:furniture 同口径判失败）——页面同样不许静默少件。
    // 整体**替换** scene 段（不是追加）：本次建场的结论就是这一段，上一次的结论作废。
    this.placementDiagnostics.scene = result.report.placementDiagnostics ?? [];
    for (const diagnostic of this.placementDiagnostics.scene) console.error('[scene] furniture placement:', diagnostic);
    for (const child of [...result.viewOnlyRoot.children]) {
      if (child.userData.type === 'platform') this.viewOnlyRoot.add(child);
      else this.builderViewRoot.add(child);
    }
    const index = result.index;
    this.rooms = index.rooms;
    // 屋顶面 = 最高的房间原顶板：相机高过它时轨道模式自动不画吊顶（见 isCameraAboveRoof）。
    const roomHeights = Object.values(index.rooms).map((room) => room.height);
    this.roofTopY = roomHeights.length > 0 ? Math.max(...roomHeights) : Number.POSITIVE_INFINITY;
    this.floorMeshes = index.floorMeshes;
    this.wallMeshes = index.wallMeshes;
    this.ceilingMeshes = index.ceilingMeshes;
    this.furnitureMeshes = index.furnitureMeshes;
    this.countertopMeshes = index.countertopMeshes;
    this.glassMeshes = index.glassMeshes;
    this.doorMeshes = index.doorMeshes;
    this.slidingDoorGroups = index.slidingDoorGroups;
    this.pocketDoorGroups = index.pocketDoorGroups;
    this.singlePocketDoorGroups = index.singlePocketDoorGroups;
    this.multiPanelSlidingDoorGroups = index.multiPanelSlidingDoorGroups;
    this.wallSegmentIndex = index.wallSegments;
    this.pointWallIndex = index.pointWalls;
    this.mountHostIndex = index.mountHosts;
    this.plumbingHeights = index.plumbingHeights;
    // HVAC 的三份状态（实体索引 / 当前投影 / 导出期望集）不在这里赋值：本次 buildScene
    // 不建 HVAC 实体，它们由本方法末尾的 rebuildHvacProjection（唯一 HVAC 构建产地）设置。
    for (const [id, curtain] of index.curtains) this.registerSharedCurtain(curtain);
    for (const room of projectData.house.rooms ?? []) {
      this.roomMeta.set(room.id, { wall_finish: room.wall_finish, wallOpenings: room.wallOpenings });
    }
    if (projectData.house.platform) this.platform = projectData.house.platform;

    this.topDownLayoutBounds = computeLayoutBounds({
      rooms: projectData.house.rooms ?? [],
      platform: projectData.house.platform,
      platforms: projectData.house.platforms,
      elements: projectData.house.sceneElements,
      // 墙厚逐墙按声明解算（2026-11-29 阶段 1，shared/wall-faces.ts）：
      // 不再传全局 WALL_THICKNESS（该常量已删，computeLayoutBounds 也无兜底默认）。
      glassThickness: GLASS_THICKNESS,
      defaultBounds: DEFAULT_LAYOUT_BOUNDS,
    });
    this.topDownView.updateBounds(this.topDownLayoutBounds);

    this.hvacRenderer.attach(this.exportRoot, this.viewOnlyRoot);
    this.mepRenderer.attach(this.viewOnlyRoot);
    this.textureManager.setMeshes(this.floorMeshes, this.wallMeshes, this.ceilingMeshes);
    // 重建后按当前模式恢复天花可见性（新 ceiling mesh 默认 visible=true，
    // 否则俯视模式下天花板会盖住房间，直到下一次模式切换才被隐藏）
    // 高亮激活时先丢掉旧快照（旧 mesh 已被移出场景），再由 setCeilingVisible 重新上色。
    if (this.ceilingZoneHighlightActive) this.restoreCeilingZoneMaterials();
    // hover 用的分区算量缓存随重建失效
    this.ceilingZoneInfoCache = null;
    // 这里只落模式默认态：透视类图层的旧快照指向已移出场景的 mesh，由后文的还原逻辑接管。
    this.setCeilingVisible(this.ceilingVisibleByMode());
    if (this.planCutRoot.parent !== this.viewOnlyRoot) this.viewOnlyRoot.add(this.planCutRoot);
    if (this.isTopDown()) this.applyPlanCut();
    // 状态叠加层若正开着：旧快照指向已被移出场景的 mesh，先还原（清快照+移标记），
    // 稍后 electrical/plumbing 合批完再重放（见文件末尾 remergeStaticUnits 之后）。
    if (this.elementStateHighlightActive) this.restoreElementStateMaterials();
    const materials = HouseScene.extractMaterials(projectData.topics);
    this.textureManager.loadMaterials(materials);
    this.textureManager.preload();
    // 体验层表面细节只装饰当前场景；电气/HVAC/门合批 scope 由 decorator 显式排除。
    this.surfaceDetails.decorateScene(this.exportRoot);
    this.remergeStaticUnits();
    // 跨 unit 静态合批：电气点位（76 unit ~290 mesh）按材质外观合成少量 BatchedMesh。
    // 家具不合批——碰撞分析需要逐 unit 改 emissive。
    this.batcher.batchScope(
      'electrical',
      this.exportRoot.children.filter((child) => child.name.startsWith('electrical:')),
      this.exportRoot,
    );
    // HVAC 实体（26 组 ~106 mesh、仅 4 种材质外观）：静态、整组重建，合批收益大。
    // **唯一构建产地**（PR #122 Codex blocking，2026-11-10）：首建也走 rebuildHvacProjection，
    // 不在这里另起一条。于是「HVAC 诊断」只有一个生命周期——每次（重）建替换上一次的结论，
    // 成功重建即清掉首建/上次构建的错误（此前 rebuildHvacProjection 只追加，outdoor_a2
    // 那条首建诊断残留下来，让 #181 的导出守卫拒绝一份完好场景）。
    // 它在 doors 合批之前调用：rebuildHvacProjection 内部完成 hvac scope 合批。
    this.rebuildHvacProjection(projectData.renderFactsProjection, hvacSources);
    // 铰链门（~42 mesh）：静态无开合动画；换色经 setDoorMaterial → updateScopeMaterials 桥接。
    this.batcher.batchScope(
      'doors',
      this.exportRoot.children.filter((child) => child.userData?.type === 'door'),
      this.exportRoot,
    );
    this.applyTransparentRenderOrder();
    // 状态叠加层重放：此时 electrical 已合批、unit 组带坐标在场；给排水点位由
    // placeInfrastructureFixtures 稍后落位，那里会再重放一次把 plumbing 标记补齐。
    if (this.elementStateHighlightActive) this.applyElementStateColors();
    // 拆改层在重建后重放；新 mesh 已带 inspectionInitial，不依赖旧场景快照。
    if (this.demolitionRenovationActive) this.setDemolitionRenovationVisible(true);
    this.readyState = 'ready';
    this.resolveReady();
    } catch (error) {
      this.readyState = 'failed';
      this.rejectReady(error);
      throw error;
    }
  }

  /**
   * 从主题清单抽材质外观喂 TextureManager。
   *
   * **存量漂移（2026-11-09 类型对照发现，本次只记录不擅改）**：/api/project 的 topics 是
   * 摘要（id/name/perRoom/optionCount），**服务端从未下发 options**——本方法此前按手抄
   * 类型读 `topic.options`，运行时恒为 undefined，故实际一直返回空数组。现在类型按服务端
   * 真实下发声明，这一失效随之显形。要把主题材质真正接进 TextureManager，候选通道有两条：
   * ① /api/project 的 materialPreview.materials（已下发 floor/paint 的 appearance，前端
   * 目前只消费 atlases）；② /api/topics 完整清单。选哪条属渲染行为决策，不在本次
   * 「边界上类型」范围内，移交记录见 PR 正文。
   */
  private static extractMaterials(topics: ProjectData['topics']): Array<{ id: string; appearance: MaterialAppearance }> {
    void topics;
    return [];
  }

  setSelection(topic: string, optionId: string, selection?: TopicSelection): void {
    const topicImpl = this.topicRegistry.get(topic);
    if (topicImpl) {
      topicImpl.apply(this, optionId, selection);
    }
  }

  /**
   * HVAC 实体构建——**全仓唯一产地**（首建 buildFromCatalog 与后续 refreshInfrastructure
   * 都走这里，PR #122 Codex blocking，2026-11-10）。
   *
   * 诊断随之整体替换 `hvac` 段：本次构建就是当前场景的全部 HVAC 结论，上一次（哪怕是首建
   * 缺源时）的结论在这里作废。原先这里是 `push`，所以缺 outdoor 的首建诊断在成功重建后
   * 仍然存活，旧导出守卫据此拒绝导出——守卫没错，是诊断生命周期错了。
   */
  rebuildHvacProjection(projection: ProjectRenderFactsProjection | undefined, sources: HvacBuilderSources = buildHvacBuilderSources({ projection })): void {
    this.batcher.clearScope('hvac');
    this.clearRoot(this.exportRoot, (object) => object.name === 'HVAC_CONFIRMED_ENTITIES');
    const built = buildHvacGeometry(this.exportRoot, projection, sources);
    this.hvacEntityIndex = built.index;
    this.hvacProjection = projection;
    // anchor 解析失败诊断（issue #98 S1，E7）上浮到页面同一通道，不静默少件。
    this.placementDiagnostics.hvac = [...built.diagnostics];
    for (const diagnostic of this.placementDiagnostics.hvac) {
      console.error('[scene] hvac placement:', diagnostic);
    }
    // 期望集独立化（issue #98 S1，E7）：见 expectedHvacExportIdsFor。
    this.hvacExpectedExportIds = this.expectedHvacExportIdsFor(projection);
    this.batchHvacEntities();
  }

  /**
   * 导出期望集（issue #98 S1，E7 独立化）：按**声明态**枚举可渲染实体 id——只读 diagram，
   * 不解算位置、不读已建索引。
   *
   * 唯一调用点 = rebuildHvacProjection（HVAC 构建的唯一产地，2026-11-10 起首建也走它）。
   * 旧的 `[...this.hvacEntityIndex.all.keys()]`
   * 与「期望集过同一装配解算器」是同一个病：场景丢了实体，期望里也没有，ready 恒真（A §4.1）。
   * 声明态与解算解耦后，源缺件（少传 pointWalls/electrical）会以 missing + ready=false 显形。
   * 判别性测试：app/src/scene/HouseScene.test.ts「期望集独立化」。
   */
  private expectedHvacExportIdsFor(projection: ProjectRenderFactsProjection | undefined): string[] {
    return projection?.hvac.status === 'implemented'
      ? expectedHvacExportIds(projection.hvac.planId, projection.hvac.diagram)
      : [];
  }

  private batchHvacEntities(): void {
    const hvacGroup = this.exportRoot.children.find((child) => child.name === 'HVAC_CONFIRMED_ENTITIES');
    if (!hvacGroup) return;
    const units = [...hvacGroup.children];
    this.planCutHvacHidden.clear();
    this.planCutHvacUnits.clear();
    for (const unit of units) {
      if (typeof (unit as { updateWorldMatrix?: unknown }).updateWorldMatrix !== 'function') continue;
      unit.updateWorldMatrix(true, true);
      const bounds = new THREE.Box3().setFromObject(unit);
      if (!bounds.isEmpty()) this.planCutHvacUnits.set(unit, { bounds, visible: unit.visible });
    }
    this.batcher.batchScope('hvac', units, hvacGroup);
    this.syncPlanCutHvacVisibility();
  }

  // 玻璃快路径（transparent+opacity）下 alpha 混合对绘制顺序敏感：three.js 默认按物体中心
  // 深度排序，转相机时重叠透明层的顺序会翻转，重叠区混合结果跳变（观感=材质闪烁）。
  // 按空间壳层固定 renderOrder：外墙玻璃幕 → 纱帘/百叶 → 磨砂 → 室内玻璃 → 推拉门。
  // 顺序不再随视角变化；代价是反方向看时层间混合恒定偏差（固定、不闪烁）。
  private static readonly TRANSPARENT_RENDER_ORDER: Record<string, number> = {
    curtain_run: 10,
    glass_infill: 10,
    frosted_privacy: 12,
    shower_screen: 13,
    multi_panel_sliding_door_run: 14,
    hinged_glass_door: 13,
    sliding_door: 14,
  };

  private applyTransparentRenderOrder(): void {
    for (const root of [this.exportRoot, this.builderViewRoot, this.viewOnlyRoot]) {
      root.traverse((object) => {
        const type = object.userData?.type as string | undefined;
        const order = type ? HouseScene.TRANSPARENT_RENDER_ORDER[type] : undefined;
        if (order !== undefined) {
          object.renderOrder = order;
          return;
        }
        // 纱帘/百叶贴在幕墙内侧，比外壳玻璃后画
        if (object.userData?.curtainId && (object.userData.layer === 'sheer' || object.userData.layer === 'blinds')) {
          object.renderOrder = 11;
        }
      });
    }
  }

  loadHvacProjection(projection: ProjectRenderFactsProjection, sources: HvacBuilderSources = buildHvacBuilderSources({ projection })): void {
    this.hvacRenderer.clear();
    if (projection.hvac?.status !== 'implemented') {
      this.hvacProjection = projection;
      this.hvacExpectedExportIds = [];
      this.hvacRenderer.setCoordinationVisible(false);
      return;
    }
    if (!this.hvacProjection || this.hvacProjection !== projection) this.rebuildHvacProjection(projection, sources);
    const { planId, diagram } = projection.hvac;
    this.hvacRenderer.render(planId, diagram, { ceiling: sources.ceiling ?? [], electrical: sources.electrical ?? [], outdoor: sources.outdoor ?? [] });
    this.hvacRenderer.setCoordinationVisible(false);
  }

  getHvacExportStatus(): { required: boolean; ready: boolean; expected: string[]; included: string[]; missing: string[]; terminalCount: number } {
    const expected = [...this.hvacExpectedExportIds];
    const checked = checkHvacExport(this.exportRoot, expected);
    return {
      required: expected.length > 0,
      ready: checked.missing.length === 0,
      expected,
      included: checked.included,
      missing: checked.missing,
      terminalCount: checked.terminalCount,
    };
  }

  clearHvacProjection(): void {
    this.hvacRenderer.clear();
    this.batcher.clearScope('hvac');
    this.clearRoot(this.exportRoot, (object) => object.name === 'HVAC_CONFIRMED_ENTITIES');
    this.planCutHvacUnits.clear();
    this.planCutHvacHidden.clear();
    this.hvacEntityIndex = { equipment: new Map(), terminals: new Map(), all: new Map() };
    this.hvacProjection = undefined;
    this.hvacExpectedExportIds = [];
  }

  setHvacCoordinationVisible(visible: boolean): void {
    this.hvacRenderer.setCoordinationVisible(visible);
    this.setPipeChaseInspectionVisible(visible);
    // DEC-2026-10-27-R03：开 HVAC 协调层时吊顶半透明（腔内机身包络才可见），关层时恢复开层前吊顶态。
    // 不走检视态的 inspectionInitial 快照机制（各检视层隔离、本开关自带保存/恢复、不互调）；
    // 与 MEP 总览的吊顶透视非 LIFO 叠加——后关的一方恢复的是它开层前的快照，可能覆盖先开方的状态（同类既有限制）。
    // 吊顶不存在时（或裸 prototype 测试替身未建 ceilingMeshes 时）跳过吊顶步，不抛错、不碰其他层。
    const ceilings = this.ceilingMeshes ?? [];
    if (visible) {
      if (!this.hvacCeilingState && ceilings.length > 0) {
        const first = ceilings[0];
        this.hvacCeilingState = { visible: first.visible, opacity: (first.material as THREE.MeshStandardMaterial).opacity };
      }
      if (ceilings.length > 0) this.setCeilingVisible(true, 0.22);
    } else if (this.hvacCeilingState) {
      const state = this.hvacCeilingState;
      this.hvacCeilingState = undefined;
      if (ceilings.length > 0) this.setCeilingVisible(state.visible, state.opacity);
    }
    // 吊顶透视开着时图层怎么切换吊顶都不画（图层恢复的是它开层前的快照，可能早于透视切换）。
    if (this.isCeilingXrayEffective()) this.hideCeilingsForXray();
    this.syncPlanCutHvacVisibility();
    this.requestRender();
  }

  /**
   * 检修口开合（DEC-2026-10-27-R03，最小可用版）：点口 → 面板隐藏（移开）并高亮服务的内机包络；
   * 再点 → 面板复位。打开时自动开 HVAC 协调层（吊顶半透明、包络可见）由调用方（App 点击分支）保证。
   * 双通道：合批 unit 走 batcher.setUnitVisible；未合批的单件几何（单件不合批）走组 visible。
   * 未找到面板返回 false；服务侧一律不猜（包络 service_side 恒为 pending）。
   */
  toggleAccessPanel(panelObjectId: string): boolean {
    const panel = this.hvacEntityIndex.terminals.get(panelObjectId);
    if (!panel) return false;
    const open = !this.accessPanelOpen.has(panelObjectId);
    this.batcher.setUnitVisible(panel, !open);
    panel.visible = !open;
    if (open) this.accessPanelOpen.add(panelObjectId);
    else this.accessPanelOpen.delete(panelObjectId);
    if (open) {
      const servesUnit = panel.userData?.serves_unit as string | undefined;
      if (servesUnit) this.hvacRenderer.highlightUnit(servesUnit);
    }
    this.requestRender();
    return true;
  }

  setGlassHighFidelity(enabled: boolean): void {
    this.materials.setGlassHighFidelity(enabled);
    this.requestRender();
  }

  getGlassHighFidelity(): boolean {
    return this.materials.glassHighFidelityEnabled;
  }

  /**
   * 贴砖检视态（DEC-2026-10-07-R08）。与 HVAC 协调态 / 管井检视态 / MEP 总览**完全独立**：
   * 只遍历 inspectionLayer === 'wall-tile'；不被 setHvacCoordinationVisible 调用，也不调用 HVAC 路径。
   *
   * 材质策略刻意重写一份而不与 setPipeChaseInspectionVisible 抽共享 helper（业主明确要求
   * 不共用渲染机制）：pipe-chase 的关闭分支把材质硬编码回默认值，会丢掉本层初始态。
   * 这里改为按 SceneBuilder 建网格时写入的 userData.inspectionInitial 快照可逆恢复。
   */
  setWallTileInspectionVisible(visible: boolean): void {
    this.exportRoot.traverse((object) => {
      if (object.userData?.inspectionLayer !== 'wall-tile') return;
      const mesh = object as THREE.Mesh;
      const initial = (mesh.userData?.inspectionInitial ?? {}) as Record<string, unknown>;
      const materials = Array.isArray(mesh.material)
        ? (mesh.material as THREE.Material[])
        : mesh.material
          ? [(mesh.material as THREE.Material)]
          : [];
      // 真透视：关掉深度测试，贴砖区可穿过墙体与柜体被看到；
      // 这同时顺带避开叠加面与墙体的共面 z-fighting，无需做侧向偏移。
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (visible) {
          material.transparent = true;
          material.opacity = Number(mesh.userData?.inspectionOpacity ?? 0.55);
          material.depthTest = false;
          material.depthWrite = false;
        } else {
          material.transparent = initial.transparent !== false;
          material.opacity = Number(initial.opacity ?? 0.38);
          material.depthTest = initial.depthTest !== false;
          material.depthWrite = initial.depthWrite !== false;
        }
        material.needsUpdate = true;
      }
      mesh.renderOrder = visible ? 100 : 0;
      mesh.visible = visible ? true : Boolean(initial.visible ?? false);
    });
    this.requestRender();
  }

  /**
   * 贴砖检视态·状态摘要（对齐 HVAC 的 getHvacExportStatus，DEC-2026-10-07-R09）。
   * 一眼看清：声明了几段、场景里真有这几段吗、各房各档多少面积、可见/遮蔽如何分。
   */
  getWallTileInspectionStatus(): {
    required: boolean;
    ready: boolean;
    expected: string[];
    included: string[];
    missing: string[];
    byRoom: Record<string, { lengthM: number; areaSqm: number }>;
    byHeightTier: Record<string, { segments: number; lengthM: number; areaSqm: number }>;
    totalAreaSqm: number;
    visibleAreaSqm: number;
    coveredAreaSqm: number;
  } {
    const regions = this.inspectWallTileRegions();
    const byRoom: Record<string, { lengthM: number; areaSqm: number }> = {};
    const byHeightTier: Record<string, { segments: number; lengthM: number; areaSqm: number }> = {};
    for (const r of regions.regions) {
      byRoom[r.room] ??= { lengthM: 0, areaSqm: 0 };
      byRoom[r.room].lengthM += r.lengthM;
      byRoom[r.room].areaSqm += r.areaSqm;
      const tier = r.height.toFixed(2);
      byHeightTier[tier] ??= { segments: 0, lengthM: 0, areaSqm: 0 };
      byHeightTier[tier].segments += 1;
      byHeightTier[tier].lengthM += r.lengthM;
      byHeightTier[tier].areaSqm += r.areaSqm;
    }
    const included = regions.regions.map((r) => r.id);
    const missing = regions.checks.missingWallRefs;
    return {
      required: included.length > 0,
      ready: regions.ok && missing.length === 0,
      expected: included,
      included,
      missing,
      byRoom,
      byHeightTier,
      totalAreaSqm: +regions.regions.reduce((s, r) => s + r.areaSqm, 0).toFixed(3),
      visibleAreaSqm: +regions.regions.filter((r) => r.zone === 'visible').reduce((s, r) => s + r.areaSqm, 0).toFixed(3),
      coveredAreaSqm: +regions.regions.filter((r) => r.zone === 'covered').reduce((s, r) => s + r.areaSqm, 0).toFixed(3),
    };
  }

  /**
   * 贴砖检视态·逐段明细与自检（对齐 HVAC 的 inspectMasterBedroomCondensate，DEC-2026-10-07-R09）。
   * checks 与 CLI tmp/verify-wall-tile.ts 的 L2 交叉层同一套规则：墙存在、未被 suppress、
   * along 不越界、同墙同脸竖向堆叠不重叠、顶标高不超净高。浏览器侧与 CLI 侧结论必须一致。
   * R11：room 取 SceneBuilder 写入的 userData.roomId（共墙两侧各贴各的脸，按 (wall, room) 分组）；
   * 旧声明无 roomId 时退回 id 前缀映射。
   */
  inspectWallTileRegions(): {
    ok: boolean;
    regions: Array<{ id: string; objectId: string; wall: string; room: string; along: [number, number]; bottom: number; height: number; lengthM: number; areaSqm: number; zone: 'visible' | 'covered' }>;
    checks: { missingWallRefs: string[]; suppressedWallRefs: string[]; duplicateOverlaps: string[]; overCeiling: string[] };
  } {
    const meshes: THREE.Mesh[] = [];
    this.exportRoot.traverse((object) => {
      if (object.userData?.inspectionLayer === 'wall-tile') meshes.push(object as THREE.Mesh);
    });
    const wallIds = new Set<string>();
    this.exportRoot.traverse((object) => {
      if (object.userData?.type === 'wall' && object.userData?.objectId) wallIds.add(String(object.userData.objectId));
    });
    const roomOf = (id: string, roomId: unknown): string => {
      if (typeof roomId === 'string' && roomId.length > 0) {
        return ({
          kitchen: '厨房', master_bath: '主卫', guest_bath: '客卫', balcony: '阳台',
          living_dining: '客厅', master_bedroom: '主卧', study: '书房',
          bedroom_nw: '西北次卧', bedroom_se: '东南客房',
        } as Record<string, string>)[roomId] ?? roomId;
      }
      return id.startsWith('walltile_kitchen') ? '厨房' : id.startsWith('walltile_mbath') ? '主卫' : id.startsWith('walltile_balc') ? '阳台' : '客卫';
    };
    const regions = meshes.map((mesh) => {
      const geometry = mesh.geometry as THREE.BufferGeometry & { parameters?: { width?: number; height?: number } };
      const along = (mesh.userData.along as [number, number]) ?? [0, 0];
      const width = Number(geometry.parameters?.width);
      const geometryHeight = Number(geometry.parameters?.height);
      const hasRectangularDimensions = Number.isFinite(width) && width > 0
        && Number.isFinite(geometryHeight) && geometryHeight > 0;
      // sill_region underside uses ShapeGeometry for its resolved footprint.
      // Its exact area comes from triangles; it has no width/height parameters.
      const lengthM = +(hasRectangularDimensions ? width : 0).toFixed(4);
      const height = +(hasRectangularDimensions ? geometryHeight : 0).toFixed(4);
      const areaSqm = +(hasRectangularDimensions
        ? width * geometryHeight
        : geometrySurfaceAreaSqm(geometry)).toFixed(4);
      const id = String(mesh.userData.objectId ?? '');
      return {
        id, objectId: id, wall: String(mesh.userData.wallId ?? ''),
        room: roomOf(id, mesh.userData.roomId),
        along, bottom: +(((mesh.userData.bottom as number | undefined) ?? (mesh.userData.inspectionInitial as any)?.bottom ?? 0)).toFixed(4),
        height, lengthM, areaSqm,
        zone: (mesh.userData.zone ?? 'visible') as 'visible' | 'covered',
      };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const missingWallRefs = [...new Set(regions.filter((r) => !wallIds.has(r.wall)).map((r) => r.wall))];
    // 浏览器侧无 suppress 数据源：被 suppress 的墙（玻璃幕墙/已删除）不会生成 wall mesh，
    // 因此一并落入 missingWallRefs——审计仍会失败告警，只是标签较粗。
    // 「不存在」与「已 suppress」的细分以 CLI tmp/verify-wall-tile.ts 的 L2 交叉层为准。
    const suppressedWallRefs: string[] = [];
    const duplicateOverlaps: string[] = [];
    // R11：重叠判定改二维——同一面墙同一侧脸（wall+room）上 along 与竖向同时重叠才算双计。
    // 共墙两侧脸（w_balc_south 客卫淋浴 1.80m / 阳台 0.30m）各归各的脸；
    // 同一侧脸的上下堆叠段（东墙 0.90 杂砖带 + 0.90→1.40 挡水条）竖向不重叠，不算双计。
    // DEC-2026-10-09-P14：弧墙上同一段声明会沿折线拆成多块网格（objectId 带 :sN 后缀），
    // 判重必须按**声明**先去重——否则同段声明的各块会互相"重叠"，把审计变成假警报
    // （与 inspectPaintRegions 按 regionId 去重同款，那侧的注释在 :1259）。
    const declarationIdOf = (objectId: string): string => objectId.replace(/:s\d+$/, '');
    const byFace = new Map<string, typeof regions>();
    for (const r of regions) {
      const k = `${r.wall}|${r.room}`;
      const list = byFace.get(k) ?? byFace.set(k, []).get(k)!;
      if (list.some((item) => declarationIdOf(item.id) === declarationIdOf(r.id))) continue;
      list.push(r);
    }
    for (const [face, group] of byFace) {
      // along 起点相同时按 bottom 排序：竖向堆叠段必须让低段在前，否则"上段 vs 下段"的竖向比较会误判。
      const sorted = group.slice().sort((a, b) => a.along[0] - b.along[0] || a.bottom - b.bottom);
      for (let i = 1; i < sorted.length; i++) {
        const alongOverlap = sorted[i].along[0] < sorted[i - 1].along[1] - 1e-6;
        const verticalOverlap = sorted[i].bottom < sorted[i - 1].bottom + sorted[i - 1].height - 1e-6;
        if (alongOverlap && verticalOverlap) {
          duplicateOverlaps.push(`${face}: ${sorted[i - 1].id} ↔ ${sorted[i].id}`);
        }
      }
    }
    const overCeiling = regions.filter((r) => r.bottom + r.height > 2.65 + 1e-6).map((r) => `${r.id} bottom=${r.bottom} h=${r.height}`);
    return {
      ok: missingWallRefs.length === 0 && suppressedWallRefs.length === 0 && duplicateOverlaps.length === 0 && overCeiling.length === 0,
      regions,
      checks: { missingWallRefs, suppressedWallRefs, duplicateOverlaps, overCeiling },
    };
  }

  /**
   * 涂漆检视态（墙顶面涂装 PKG-080）。与贴砖检视态 / HVAC 协调态 / 管井检视态 / MEP 总览**完全独立**：
   * 只遍历 inspectionLayer === 'wall-paint'；不被任何其他开关调用，也不调用其他路径。
   *
   * 材质策略同样按 userData.inspectionInitial 快照可逆恢复（不共用 pipe-chase 的硬编码恢复）。
   * 与贴砖层的唯一差别：涂漆平面在 SceneBuilder 已沿墙法线朝声明房间侧外偏移，
   * 故同一段墙上的贴砖面与本侧/另一侧涂漆面不会共面 z-fighting。
   */
  /**
   * 踢脚线常显条带·逐段明细（DEC-2026-10-28-R02）。与贴砖/涂漆检视态不同：
   * 踢脚线在正常视图里就可见，没有层开关可关，所以审计面不做显隐切换，只做
   * 「声明了几段、场景里真有这几段吗、各房多少米」的卡点对账。长度取 SceneBuilder
   * 写入的 userData.lengthM（门洞实扣后的每块净长），不重算沿墙区间，避免弧墙
   * 逐段拆块后沿墙区间重复计。
   */
  inspectSkirtingRegions(): {
    ok: boolean;
    regions: Array<{ id: string; objectId: string; wall: string; room: string; bottom: number; height: number; lengthM: number; areaSqm: number }>;
    checks: { missingWallRefs: string[] };
  } {
    const meshes: THREE.Mesh[] = [];
    this.exportRoot.traverse((object) => {
      if (object.userData?.type === 'skirting_region') meshes.push(object as THREE.Mesh);
    });
    const wallIds = new Set<string>();
    this.exportRoot.traverse((object) => {
      if (object.userData?.type === 'wall' && object.userData?.objectId) {
        const raw = String(object.userData.objectId);
        wallIds.add(raw);
        // 墙网格 objectId 常带 :segment / .faceSpan 后缀（addWallElement），去后缀后才是墙 id。
        wallIds.add(raw.replace(/:\d+(\.\d+)?$/, '').replace(/\.\d+$/, ''));
      }
    });
    const regions = meshes.map((mesh) => {
      const height = Number(mesh.userData.height ?? 0);
      const lengthM = +(Number(mesh.userData.lengthM ?? 0)).toFixed(4);
      const id = String(mesh.userData.objectId ?? '');
      return {
        id, objectId: id, wall: String(mesh.userData.wallId ?? ''),
        room: String(mesh.userData.roomId ?? ''),
        bottom: Number(mesh.userData.bottom ?? 0), height,
        lengthM, areaSqm: +(lengthM * height).toFixed(4),
      };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const missingWallRefs = [...new Set(regions.filter((r) => r.wall && !wallIds.has(r.wall)).map((r) => r.wall))];
    return { ok: missingWallRefs.length === 0 && regions.length > 0, regions, checks: { missingWallRefs } };
  }

  /** 踢脚线常显条带·状态摘要（对齐 getWallTileInspectionStatus 的 required/ready 口径）。 */
  getSkirtingStatus(): {
    required: boolean;
    ready: boolean;
    expected: string[];
    included: string[];
    missing: string[];
    byRoom: Record<string, { segments: number; lengthM: number; areaSqm: number }>;
    totalLengthM: number;
    totalAreaSqm: number;
  } {
    const inspected = this.inspectSkirtingRegions();
    const byRoom: Record<string, { segments: number; lengthM: number; areaSqm: number }> = {};
    for (const r of inspected.regions) {
      byRoom[r.room] ??= { segments: 0, lengthM: 0, areaSqm: 0 };
      byRoom[r.room].segments += 1;
      byRoom[r.room].lengthM += r.lengthM;
      byRoom[r.room].areaSqm += r.areaSqm;
    }
    for (const room of Object.values(byRoom)) {
      room.lengthM = +room.lengthM.toFixed(3);
      room.areaSqm = +room.areaSqm.toFixed(3);
    }
    const included = [...new Set(inspected.regions.map((r) => String(r.id).replace(/:s\d+$/, '')))];
    return {
      required: included.length > 0,
      ready: inspected.ok && inspected.checks.missingWallRefs.length === 0,
      expected: included,
      included,
      missing: inspected.checks.missingWallRefs,
      byRoom,
      totalLengthM: +inspected.regions.reduce((s, r) => s + r.lengthM, 0).toFixed(3),
      totalAreaSqm: +inspected.regions.reduce((s, r) => s + r.areaSqm, 0).toFixed(3),
    };
  }

  setPaintInspectionVisible(visible: boolean): void {
    this.exportRoot.traverse((object) => {
      if (object.userData?.inspectionLayer !== 'wall-paint') return;
      const mesh = object as THREE.Mesh;
      const initial = (mesh.userData?.inspectionInitial ?? {}) as Record<string, unknown>;
      const materials = Array.isArray(mesh.material)
        ? (mesh.material as THREE.Material[])
        : mesh.material
          ? [(mesh.material as THREE.Material)]
          : [];
      // 真透视：关掉深度测试，涂漆面可穿过墙体与柜体被看到。
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (visible) {
          material.transparent = true;
          material.opacity = Number(mesh.userData?.inspectionOpacity ?? 0.55);
          material.depthTest = false;
          material.depthWrite = false;
        } else {
          material.transparent = initial.transparent !== false;
          material.opacity = Number(initial.opacity ?? 0.38);
          material.depthTest = initial.depthTest !== false;
          material.depthWrite = initial.depthWrite !== false;
        }
        material.needsUpdate = true;
      }
      mesh.renderOrder = visible ? 100 : 0;
      mesh.visible = visible ? true : Boolean(initial.visible ?? false);
    });
    this.requestRender();
  }

  /** 拆改检视层：红=拆除、橙=改造/找平、蓝=新砌；只碰自己的 inspectionLayer。 */
  setDemolitionRenovationVisible(visible: boolean): void {
    this.builderViewRoot.traverse((object) => {
      if (object.userData?.inspectionLayer !== 'demolition-renovation') return;
      const mesh = object as THREE.Mesh;
      const initial = (mesh.userData?.inspectionInitial ?? {}) as Record<string, unknown>;
      const materials = Array.isArray(mesh.material)
        ? (mesh.material as THREE.Material[])
        : mesh.material
          ? [(mesh.material as THREE.Material)]
          : [];
      for (const material of materials) {
        if (visible) {
          material.transparent = true;
          material.opacity = Number(mesh.userData?.inspectionOpacity ?? 0.38);
          material.depthTest = false;
          material.depthWrite = false;
        } else {
          material.transparent = initial.transparent !== false;
          material.opacity = Number(initial.opacity ?? 0.38);
          material.depthTest = initial.depthTest !== false;
          material.depthWrite = initial.depthWrite !== false;
        }
        material.needsUpdate = true;
      }
      mesh.renderOrder = visible ? 110 : Number(initial.renderOrder ?? 0);
      mesh.visible = visible ? true : Boolean(initial.visible ?? false);
    });
    this.demolitionRenovationActive = visible;
    this.requestRender();
  }

  /** 按源对象去重计数，避免一段墙拆成多 mesh 后把数量报大。 */
  getDemolitionRenovationStatus(): {
    active: boolean;
    total: number;
    demolish: number;
    modify: number;
    new: number;
  } {
    const ids: Record<'demolish' | 'modify' | 'new', Set<string>> = {
      demolish: new Set(),
      modify: new Set(),
      new: new Set(),
    };
    this.builderViewRoot.traverse((object) => {
      if (object.userData?.inspectionLayer !== 'demolition-renovation') return;
      const action = object.userData?.renovationAction as 'demolish' | 'modify' | 'new' | undefined;
      if (!action) return;
      const sourceId = String(object.userData?.sourceObjectId ?? object.userData?.objectId ?? '');
      if (sourceId) ids[action].add(sourceId);
    });
    return {
      active: this.demolitionRenovationActive,
      total: ids.demolish.size + ids.modify.size + ids.new.size,
      demolish: ids.demolish.size,
      modify: ids.modify.size,
      new: ids.new.size,
    };
  }

  /**
   * 涂漆检视态·状态摘要（对齐 getWallTileInspectionStatus）。
   * **墙面与构件面严格分列**：wallAreaSqm 只含墙面（已扣门洞/窗洞），与 /api/budget 的
   * paintBudgetPreview.scope.netWallAreaSqm 同口径；构件（上飘窗）外露面单列 componentAreaSqm，
   * 绝不并进墙面——湿区系统/基层/人工都还没报价，混进去就等于按普通漆计价。
   * 顶面涂装面积是成本口径，见 /api/budget 的 paintBudgetPreview，3D 不显示。
   */
  getPaintInspectionStatus(): {
    required: boolean;
    ready: boolean;
    expected: string[];
    included: string[];
    missing: string[];
    byRoom: Record<string, { segments: number; lengthM: number; areaSqm: number; componentAreaSqm: number }>;
    /** 净墙面面积（已扣门洞/窗洞；不含构件面）。 */
    wallAreaSqm: number;
    /** 毛墙面面积（未扣洞，= 净 + 洞口占位；不含构件面）。 */
    grossWallAreaSqm: number;
    /** 洞口占位合计 = 毛 − 净。 */
    gapAreaSqm: number;
    /** 构件（上飘窗）外露面面积合计：湿区待分项报价，单独列、不计入 wallAreaSqm。 */
    componentAreaSqm: number;
    /** 其中 finish=anti_mold 的部分（当前全部来自主卫上飘窗）。 */
    wetComponentAreaSqm: number;
    highlightedIn3d: 'walls_and_declared_sill_faces';
  } {
    const inspection = this.inspectPaintRegions();
    const byRoom: Record<string, { segments: number; lengthM: number; areaSqm: number; componentAreaSqm: number }> = {};
    const seenRegion = new Set<string>();
    for (const r of inspection.regions) {
      byRoom[r.room] ??= { segments: 0, lengthM: 0, areaSqm: 0, componentAreaSqm: 0 };
      // 构件面只进 componentAreaSqm（lengthM 恒 0，水平底面没有墙长），不碰墙面两列
      if (r.orientation === 'wall') {
        byRoom[r.room].lengthM += r.lengthM;
        byRoom[r.room].areaSqm += r.areaSqm;
      } else {
        byRoom[r.room].componentAreaSqm += r.areaSqm;
      }
      if (!seenRegion.has(r.regionId)) {
        // 一段声明被门洞拆成多块平面，段数按声明计，不按网格计
        seenRegion.add(r.regionId);
        byRoom[r.room].segments += 1;
      }
    }
    const included = [...new Set(inspection.regions.map((r) => r.regionId))];
    const walls = inspection.regions.filter((r) => r.orientation === 'wall');
    const components = inspection.regions.filter((r) => r.orientation !== 'wall');
    const net = +walls.reduce((s, r) => s + r.areaSqm, 0).toFixed(3);
    const grossByRegion = new Map<string, number>();
    for (const r of walls) if (!grossByRegion.has(r.regionId)) grossByRegion.set(r.regionId, r.grossAreaSqm);
    const gross = +[...grossByRegion.values()].reduce((s, v) => s + v, 0).toFixed(3);
    const componentAreaSqm = +components.reduce((s, r) => s + r.areaSqm, 0).toFixed(3);
    const wetComponentAreaSqm = +components.filter((r) => r.finish === 'anti_mold').reduce((s, r) => s + r.areaSqm, 0).toFixed(3);
    return {
      required: included.length > 0,
      ready: inspection.ok && included.length > 0,
      expected: included,
      included,
      missing: inspection.checks.missingWallRefs,
      byRoom,
      wallAreaSqm: net,
      grossWallAreaSqm: gross,
      gapAreaSqm: +(gross - net).toFixed(3),
      componentAreaSqm,
      wetComponentAreaSqm,
      highlightedIn3d: 'walls_and_declared_sill_faces',
    };
  }

  /**
   * 涂漆检视态·逐段明细与自检（规则与贴砖层同一套，但有四处涂漆专属差异）：
   *   1. room 取 SceneBuilder 写入的 userData.roomId（声明式归属），不做 id 前缀猜测；
   *   2. 双面涂漆的共墙（w_mb_east / w_st_east / w_be_west / w_nw_south / w_mbath_east /
   *      w_ent_west / w_ent_south_w）两个房间各占一面，越界与重叠判定必须按 (墙, 房间) 分组，
   *      不能按墙分组，否则双面合法声明会被误判为双计；
   *   3. 高度上限是该墙自身高度（涂装到顶），不是贴砖那套 2.65 净高口径；
   *   4. suppress 判定按**源墙 id**（sourceWallIdOf）桥接：墙 mesh 的 objectId 在开门洞拆段 /
   *      共墙拆面后带 `:N` / `.M` 后缀，精确 objectId 比对会把 10 段实体墙误判成玻璃幕墙。
   *      三类面（墙 / 构件垂直面 / 构件水平面）也在此分开：墙面按 PlaneGeometry 宽高取长度与
   *      净面积，构件垂直面按真实标高 bottom→top，构件水平面只保留面积、长度恒 0。
   */
  inspectPaintRegions(): {
    ok: boolean;
    /** 逐网格明细：一段声明可能因门洞/窗洞被拆成多块（id 带 :sN 后缀，regionId 指向声明）。 */
    regions: Array<{ id: string; regionId: string; objectId: string; wall: string; room: string; along: [number, number]; regionAlong: [number, number]; bottom: number; top: number; height: number; lengthM: number; areaSqm: number; grossAreaSqm: number; face: string; orientation: 'wall' | 'vertical' | 'horizontal'; finish: string }>;
    checks: { missingWallRefs: string[]; suppressedWallRefs: string[]; outOfWallSpan: string[]; duplicateOverlaps: string[]; overWallHeight: string[] };
  } {
    const meshes: THREE.Mesh[] = [];
    this.exportRoot.traverse((object) => {
      if (object.userData?.inspectionLayer === 'wall-paint') meshes.push(object as THREE.Mesh);
    });
    const wallLengthById = new Map<string, number>();
    const wallHeightById = new Map<string, number>();
    for (const [id, segments] of this.wallSegmentIndex) {
      wallLengthById.set(id, segments.reduce((sum, segment) => sum + Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1), 0));
      wallHeightById.set(id, Math.max(0, ...Object.values(this.rooms).map((room) => room.height)));
    }
    // 墙 mesh 的 objectId 不恒等于源墙 id：开门洞拆段后是 `墙:N`，共墙按房间拆面后再加 `.M`
    // （SceneBuilder.addWallElement）。用精确 objectId 判断「整墙 mesh 是否存在」会把 10 段
    // 实体墙误判成 suppress 的玻璃幕墙（getPaintInspectionStatus().ready 直接变 false）。
    // 这里按源墙 id 桥接：截掉第一个 ':' 及其后的拆分后缀，还原它真正属于的那面墙。
    const renderedWallIds = new Set<string>();
    this.exportRoot.traverse((object) => {
      if (object.userData?.type !== 'wall') return;
      const objectId = object.userData?.objectId ? String(object.userData.objectId) : '';
      if (!objectId) return;
      renderedWallIds.add(objectId);
      renderedWallIds.add(sourceWallIdOf(objectId));
    });
    const maxWallHeight = Math.max(0, ...[...wallHeightById.values()]);
    const rawRegions = meshes.map((mesh) => {
      const along = (mesh.userData.along as [number, number]) ?? [0, 0];
      const regionAlong = (mesh.userData.regionAlong as [number, number]) ?? along;
      const face = typeof mesh.userData.face === 'string' ? String(mesh.userData.face) : 'wall';
      // 三类面必须分开：墙平面（PlaneGeometry，长宽即几何）/ 构件垂直面（真实标高 bottom→top）/
      // 构件水平面（底面，只有面积有意义）。混在一起就会把 4.198㎡ 的底面按「面积÷高」
      // 反推出 4,198,000,003.81m 的假墙长。
      const orientation: 'wall' | 'vertical' | 'horizontal' = face === 'wall'
        ? 'wall'
        : (typeof mesh.userData.surfaceOrientation === 'string' && mesh.userData.surfaceOrientation === 'horizontal' ? 'horizontal' : 'vertical');
      const bounds = face === 'wall'
        ? null
        : { bottom: Number(mesh.userData.rectBottom ?? mesh.userData.bottom ?? 0), top: Number(mesh.userData.rectTop ?? mesh.userData.top ?? mesh.userData.bottom ?? 0) };
      const geometry = mesh.geometry as unknown as { parameters?: { width?: number; height?: number } };
      const height = bounds ? Math.max(0, bounds.top - bounds.bottom) : Number(geometry.parameters?.height ?? 0);
      const lengthM = orientation === 'horizontal'
        // 水平底面没有墙长：不造长度，面积单独列
        ? 0
        : face === 'wall'
          ? Number(geometry.parameters?.width ?? 0)
          // 构件垂直面：平面跨度 × 带高 == 面积，反推长度是精确的（且此时 top/bottom 已是真实标高）
          : (height > 1e-9 ? Number(mesh.userData.areaSqm ?? 0) / height : 0);
      const id = String(mesh.userData.objectId ?? '');
      return {
        id, regionId: String(mesh.userData.regionId ?? id), objectId: id, wall: String(mesh.userData.wallId ?? ''), face,
        room: String(mesh.userData.roomId ?? ''),
        along, regionAlong,
        // 竖向带下沿：SceneBuilder 拆洞时写在 userData.rectBottom；兼容未拆洞的旧网格
        bottom: +Number(bounds?.bottom ?? mesh.userData.rectBottom ?? (mesh.userData.inspectionInitial as any)?.bottom ?? 0).toFixed(4),
        top: +Number(bounds?.top ?? mesh.userData.top ?? 0).toFixed(4),
        height, lengthM, orientation,
        finish: String(mesh.userData.finish ?? 'ordinary'),
        // 拆洞后 areaSqm 是净面积；grossAreaSqm 由下方按声明汇总后回填（同一段声明只算一次）
        areaSqm: face === 'wall' ? +(lengthM * height).toFixed(4) : Number(mesh.userData.areaSqm ?? 0),
        grossAreaSqm: 0,
      };
    }).sort((a, b) => a.id.localeCompare(b.id));

    // 毛面积按**声明**算一次（拆洞后一段声明有多块网格，逐块算会把同一段重复计）
    // 构件外露面（face ≠ 'wall'）没有「声明跨度」可言，按各网格实测面积直接累加；
    // grossByRegion 必须先声明再使用——它同时被下面的墙面分支与构件分支写入。
    const grossByRegion = new Map<string, number>();
    const regionExtent = new Map<string, { span: number; bottom: number; top: number }>();
    for (const r of rawRegions) {
      if (r.face !== 'wall') { grossByRegion.set(r.regionId, (grossByRegion.get(r.regionId) ?? 0) + r.areaSqm); continue; }
      const top = r.bottom + r.height;
      const current = regionExtent.get(r.regionId);
      if (!current) regionExtent.set(r.regionId, { span: r.regionAlong[1] - r.regionAlong[0], bottom: r.bottom, top });
      else {
        current.bottom = Math.min(current.bottom, r.bottom);
        current.top = Math.max(current.top, top);
      }
    }
    for (const [regionId, extent] of regionExtent) {
      grossByRegion.set(regionId, +((extent.span * (extent.top - extent.bottom)).toFixed(4)));
    }
    const regions = rawRegions.map((r) => ({ ...r, grossAreaSqm: grossByRegion.get(r.regionId) ?? r.grossAreaSqm }));

    const missingWallRefs = [...new Set(regions.filter((r) => r.face === 'wall' && r.room && !wallLengthById.has(r.wall)).map((r) => r.wall))];
    // 被 suppress 的墙（玻璃幕墙/已删除）不会生成 wall mesh。判定必须走「源墙 id」而不是
    // 精确 objectId：开门洞/共墙拆面后 objectId 带 `:N` / `.M` 后缀，精确比对会把 10 段
    // 实体墙误判成玻璃幕墙。真正被 suppress 的墙（如 w_west_ap）连拆分 mesh 都没有，仍然检出。
    const suppressedWallRefs = [...new Set(regions.filter((r) => r.face === 'wall' && r.wall && wallLengthById.has(r.wall) && !renderedWallIds.has(r.wall) && !renderedWallIds.has(sourceWallIdOf(r.wall))).map((r) => r.wall))];
    const outOfWallSpan: string[] = [];
    const duplicateOverlaps: string[] = [];
    // 按 (墙, 房间) 分组：双面涂漆的共墙由两个房间各声明一段，不能跨房间判重。
    // 判重/越界一律用**整段声明的跨度**（regionAlong），不能用拆洞后的条带跨度——
    // 否则同一段声明被门洞拆成的左右条会被误判成互不重叠。
    const byWallRoom = new Map<string, Array<{ regionId: string; regionAlong: [number, number] }>>();
    for (const r of regions) {
      if (r.face !== 'wall') continue;
      if (!r.room) continue;
      const key = `${r.wall}|${r.room}`;
      (byWallRoom.get(key) ?? byWallRoom.set(key, []).get(key)!).push({ regionId: r.regionId, regionAlong: r.regionAlong });
    }
    for (const [key, group] of byWallRoom) {
      const wall = key.split('|')[0];
      const perRegion = new Map<string, [number, number]>();
      for (const item of group) if (!perRegion.has(item.regionId)) perRegion.set(item.regionId, item.regionAlong);
      const total = [...perRegion.values()].reduce((sum, span) => sum + (span[1] - span[0]), 0);
      const wallLength = wallLengthById.get(wall);
      if (wallLength !== undefined && total > wallLength + 1e-6) {
        outOfWallSpan.push(`${wall}: declared ${total.toFixed(3)}m exceeds wall length ${wallLength.toFixed(3)}m`);
      }
      const sorted = [...perRegion.entries()].sort((a, b) => a[1][0] - b[1][0]);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i][1][0] < sorted[i - 1][1][1] - 1e-6) {
          duplicateOverlaps.push(`${wall}: ${sorted[i - 1][0]} ↔ ${sorted[i][0]}`);
        }
      }
    }
    const overWallHeight = maxWallHeight > 0
      ? regions.filter((r) => r.face === 'wall' && r.height > maxWallHeight + 1e-6).map((r) => `${r.id} h=${r.height} > wall ${maxWallHeight}`)
      : [];
    return {
      ok: missingWallRefs.length === 0 && suppressedWallRefs.length === 0 && outOfWallSpan.length === 0 && duplicateOverlaps.length === 0 && overWallHeight.length === 0,
      regions,
      checks: { missingWallRefs, suppressedWallRefs, outOfWallSpan, duplicateOverlaps, overWallHeight },
    };
  }

  private setPipeChaseInspectionVisible(visible: boolean): void {
    this.exportRoot.traverse((object) => {
      if (object.userData?.inspectionLayer !== 'pipe-chase') return;
      const inspectionVisibleOnly = object.userData.inspectionVisibleOnly === true;
      if (inspectionVisibleOnly) object.visible = visible;
      const materials = Array.isArray((object as THREE.Mesh).material)
        ? (object as THREE.Mesh).material as THREE.Material[]
        : (object as THREE.Mesh).material
          ? [(object as THREE.Mesh).material as THREE.Material]
          : [];
      // The condensate is an inspection overlay. Keep it in front of the
      // declared cover layer so the route remains readable through the
      // semi-transparent chase and wardrobe, even where their depth buffers
      // overlap the pipe. The layer declaration is the switch; this is the
      // single renderer policy for that layer.
      object.renderOrder = visible ? (inspectionVisibleOnly ? 100 : 80) : 0;
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (visible) {
          const opacity = Number(object.userData.inspectionOpacity ?? 0.18);
          material.transparent = !inspectionVisibleOnly;
          material.opacity = inspectionVisibleOnly ? 1 : opacity;
          material.depthTest = !inspectionVisibleOnly;
          material.depthWrite = false;
        } else {
          material.transparent = false;
          material.opacity = 1;
          material.depthTest = true;
          material.depthWrite = true;
        }
        material.needsUpdate = true;
      }
    });
  }

  inspectMasterBedroomCondensate(): { ok: boolean; segments: Array<{ part: string; aabb: { min: [number, number, number]; max: [number, number, number] } }>; joins: Record<string, number>; checks: Record<string, boolean> } {
    const tolerance = 0.03;
    const requiredParts = [
      'condensate-pipe-ac-outlet-to-wall',
      'condensate-pipe-ac-box-to-wardrobe-top',
      'condensate-pipe-wall-to-wardrobe-top',
      'condensate-pipe-wardrobe-top-to-wall',
      'condensate-pipe-wardrobe-drop-to-wall',
      'condensate-pipe-wall-run',
      'condensate-pipe-wall-to-penetration',
      'condensate-pipe-penetration-to-bath-ceiling',
      'condensate-pipe-bath-ceiling-to-candidate',
      'condensate-pipe-at-master-bath-candidate',
    ];
    const roots = new Map<string, THREE.Object3D>();
    this.exportRoot.traverse((object) => {
      const part = object.userData?.part as string | undefined;
      if (part?.startsWith('condensate-pipe-')) roots.set(part, object);
    });
    this.exportRoot.updateMatrixWorld(true);
    const object = (part: string): THREE.Object3D | undefined => roots.get(part);
    const box = (part: string) => {
      const found = object(part);
      if (!found) return { min: [Number.NaN, Number.NaN, Number.NaN] as [number, number, number], max: [Number.NaN, Number.NaN, Number.NaN] as [number, number, number] };
      const bounds = new THREE.Box3().setFromObject(found);
      return { min: [bounds.min.x, bounds.min.y, bounds.min.z] as [number, number, number], max: [bounds.max.x, bounds.max.y, bounds.max.z] as [number, number, number] };
    };
    const parts = [...roots.keys()].map((part) => ({ part, aabb: box(part) }));
    const missingParts = requiredParts.filter((part) => !roots.has(part));
    const unexpectedParts = [...roots.keys()].filter((part) => !requiredParts.includes(part));
    const endpoints = (part: string): [THREE.Vector3, THREE.Vector3] | undefined => {
      const mesh = object(part) as THREE.Mesh | undefined;
      if (!mesh?.geometry) return undefined;
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      if (!bounds) return undefined;
      return [
        new THREE.Vector3(0, bounds.min.y, 0).applyMatrix4(mesh.matrixWorld),
        new THREE.Vector3(0, bounds.max.y, 0).applyMatrix4(mesh.matrixWorld),
      ];
    };
    const endpointGap = (first: string, second: string): number => {
      const a = endpoints(first);
      const b = endpoints(second);
      if (!a || !b) return Number.POSITIVE_INFINITY;
      return Math.min(...a.flatMap((from) => b.map((to) => from.distanceTo(to))));
    };
    const joins = {
      outletToWall: endpointGap('condensate-pipe-ac-outlet-to-wall', 'condensate-pipe-ac-box-to-wardrobe-top'),
      boxToWardrobe: endpointGap('condensate-pipe-ac-box-to-wardrobe-top', 'condensate-pipe-wall-to-wardrobe-top'),
      wardrobeToWallTop: endpointGap('condensate-pipe-wall-to-wardrobe-top', 'condensate-pipe-wardrobe-top-to-wall'),
      wallTopToWallDrop: endpointGap('condensate-pipe-wardrobe-top-to-wall', 'condensate-pipe-wardrobe-drop-to-wall'),
      wallDropToWallRun: endpointGap('condensate-pipe-wardrobe-drop-to-wall', 'condensate-pipe-wall-run'),
      wallRunToPenetration: endpointGap('condensate-pipe-wall-run', 'condensate-pipe-wall-to-penetration'),
      penetrationToBathCeiling: endpointGap('condensate-pipe-wall-to-penetration', 'condensate-pipe-penetration-to-bath-ceiling'),
      bathCeilingToCandidate: endpointGap('condensate-pipe-penetration-to-bath-ceiling', 'condensate-pipe-bath-ceiling-to-candidate'),
      candidateToDrop: endpointGap('condensate-pipe-bath-ceiling-to-candidate', 'condensate-pipe-at-master-bath-candidate'),
    };
    const endpointMatches = (part: string, expected: [THREE.Vector3, THREE.Vector3]): boolean => {
      const actual = endpoints(part);
      if (!actual) return false;
      const direct = actual[0].distanceTo(expected[0]) <= tolerance && actual[1].distanceTo(expected[1]) <= tolerance;
      const reverse = actual[0].distanceTo(expected[1]) <= tolerance && actual[1].distanceTo(expected[0]) <= tolerance;
      return direct || reverse;
    };
    const pointOnSegmentInterior = (start: THREE.Vector3, end: THREE.Vector3, point: THREE.Vector3): boolean => {
      const line = new THREE.Line3(start, end);
      const closest = line.closestPointToPoint(point, true, new THREE.Vector3());
      return closest.distanceTo(point) <= tolerance
        && point.distanceTo(start) > tolerance
        && point.distanceTo(end) > tolerance;
    };
    const planInteriorIntersection = (a: [THREE.Vector3, THREE.Vector3], b: [THREE.Vector3, THREE.Vector3]): boolean => {
      const ax = a[1].x - a[0].x;
      const az = a[1].z - a[0].z;
      const bx = b[1].x - b[0].x;
      const bz = b[1].z - b[0].z;
      const denominator = ax * bz - az * bx;
      if (Math.abs(denominator) <= 1e-9) return false;
      const cx = b[0].x - a[0].x;
      const cz = b[0].z - a[0].z;
      const t = (cx * bz - cz * bx) / denominator;
      const u = (cx * az - cz * ax) / denominator;
      if (t <= tolerance || t >= 1 - tolerance || u <= tolerance || u >= 1 - tolerance) return false;
      const yA = a[0].y + (a[1].y - a[0].y) * t;
      const yB = b[0].y + (b[1].y - b[0].y) * u;
      return Math.abs(yA - yB) <= tolerance;
    };
    const adjacentSegmentsOnlyMeetAtJoin = (first: string, second: string): boolean => {
      const a = endpoints(first);
      const b = endpoints(second);
      if (!a || !b || endpointGap(first, second) > tolerance) return false;
      let aJoin = a[0], bJoin = b[0];
      let best = a[0].distanceTo(b[0]);
      for (let ai = 0; ai < 2; ai += 1) for (let bi = 0; bi < 2; bi += 1) {
        const distance = a[ai].distanceTo(b[bi]);
        if (distance < best) { best = distance; aJoin = a[ai]; bJoin = b[bi]; }
      }
      const aOther = a[0] === aJoin ? a[1] : a[0];
      const bOther = b[0] === bJoin ? b[1] : b[0];
      return !pointOnSegmentInterior(a[0], a[1], bOther) && !pointOnSegmentInterior(b[0], b[1], aOther);
    };
    const orderedEndpoints = requiredParts.map((part) => endpoints(part));
    const expectedEndpoints: Array<[THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(3.70, 2.65, 5.10), new THREE.Vector3(4.10, 2.65, 5.10)],
      [new THREE.Vector3(4.10, 2.65, 5.10), new THREE.Vector3(4.10, 2.65, 4.62)],
      [new THREE.Vector3(4.10, 2.65, 4.62), new THREE.Vector3(2.925, 2.65, 4.62)],
      [new THREE.Vector3(2.925, 2.65, 4.62), new THREE.Vector3(2.50, 2.65, 4.62)],
      [new THREE.Vector3(2.50, 2.65, 4.62), new THREE.Vector3(2.50, 2.65, 4.30)],
      [new THREE.Vector3(2.50, 2.65, 4.30), new THREE.Vector3(2.50, 2.65, 3.10)],
      [new THREE.Vector3(2.50, 2.65, 3.10), new THREE.Vector3(2.30, 2.65, 3.10)],
      [new THREE.Vector3(2.30, 2.65, 3.10), new THREE.Vector3(2.30, 2.65, 2.50)],
      [new THREE.Vector3(2.30, 2.65, 2.50), new THREE.Vector3(2.00, 2.65, 2.50)],
      [new THREE.Vector3(2.00, 2.65, 2.50), new THREE.Vector3(2.00, 0.10, 2.50)],
    ];
    const orderedConnectionsAreEndpointOnly = requiredParts.slice(0, -1).every((part, index) => adjacentSegmentsOnlyMeetAtJoin(part, requiredParts[index + 1]));
    let hasUnexpectedIntersection = false;
    for (let first = 0; first < requiredParts.length; first += 1) {
      const firstEndpoints = orderedEndpoints[first];
      if (!firstEndpoints) { hasUnexpectedIntersection = true; continue; }
      for (let second = first + 1; second < requiredParts.length; second += 1) {
        const secondEndpoints = orderedEndpoints[second];
        if (!secondEndpoints) { hasUnexpectedIntersection = true; continue; }
        const adjacent = second === first + 1;
        const endpointInside = pointOnSegmentInterior(firstEndpoints[0], firstEndpoints[1], secondEndpoints[0])
          || pointOnSegmentInterior(firstEndpoints[0], firstEndpoints[1], secondEndpoints[1])
          || pointOnSegmentInterior(secondEndpoints[0], secondEndpoints[1], firstEndpoints[0])
          || pointOnSegmentInterior(secondEndpoints[0], secondEndpoints[1], firstEndpoints[1]);
        const crossing = planInteriorIntersection(firstEndpoints, secondEndpoints);
        if ((adjacent && !adjacentSegmentsOnlyMeetAtJoin(requiredParts[first], requiredParts[second])) || (!adjacent && (endpointInside || crossing))) {
          hasUnexpectedIntersection = true;
        }
      }
    }
    const wall = parts.find((item) => item.part === 'condensate-pipe-wall-run')?.aabb ?? box('condensate-pipe-wall-run');
    const entry = parts.find((item) => item.part === 'condensate-pipe-wall-to-wardrobe-top')?.aabb ?? box('condensate-pipe-wall-to-wardrobe-top');
    const northRun = parts.find((item) => item.part === 'condensate-pipe-penetration-to-bath-ceiling')?.aabb ?? box('condensate-pipe-penetration-to-bath-ceiling');
    const drop = parts.find((item) => item.part === 'condensate-pipe-at-master-bath-candidate')?.aabb ?? box('condensate-pipe-at-master-bath-candidate');
    const candidate = new THREE.Vector3(2.0, 0.1, 2.5);
    const dropPoints = endpoints('condensate-pipe-at-master-bath-candidate') ?? [new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN), new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN)];
    const dropEndpointDistance = Math.min(...dropPoints.map((point) => point.distanceTo(candidate)));
    const northPoints = endpoints('condensate-pipe-penetration-to-bath-ceiling');
    const declaredWallPoint = new THREE.Vector3(2.30, 2.65, 2.86);
    const trimByPart = new Map<string, THREE.Object3D>();
    this.exportRoot.traverse((candidate) => {
      const part = candidate.userData?.part as string | undefined;
      if (part?.startsWith('condensate-wall-trim')) trimByPart.set(part, candidate);
    });
    const trim = trimByPart.get('condensate-wall-trim');
    const shortFoldTrim = trimByPart.get('condensate-wall-trim-short-fold');
    const southWallTrim = trimByPart.get('condensate-wall-trim-to-south-wall');
    const trimBox = trim ? new THREE.Box3().setFromObject(trim) : undefined;
    const shortFoldTrimBox = shortFoldTrim ? new THREE.Box3().setFromObject(shortFoldTrim) : undefined;
    const southWallTrimBox = southWallTrim ? new THREE.Box3().setFromObject(southWallTrim) : undefined;
    const boxGap = (a: THREE.Box3 | undefined, b: THREE.Box3 | undefined): number => {
      if (!a || !b) return Number.POSITIVE_INFINITY;
      const dx = Math.max(a.min.x - b.max.x, b.min.x - a.max.x, 0);
      const dy = Math.max(a.min.y - b.max.y, b.min.y - a.max.y, 0);
      const dz = Math.max(a.min.z - b.max.z, b.min.z - a.max.z, 0);
      return Math.hypot(dx, dy, dz);
    };
    const checks = {
      routeHasExpectedSegmentSet: missingParts.length === 0 && unexpectedParts.length === 0 && roots.size === requiredParts.length,
      allAabbFinite: parts.every(({ aabb }) => aabb.min.every(Number.isFinite) && aabb.max.every(Number.isFinite)),
      expectedEndpoints: orderedEndpoints.every((actual, index) => Boolean(actual && endpointMatches(requiredParts[index], expectedEndpoints[index]))),
      routeHasNoUnexpectedIntersections: !hasUnexpectedIntersection,
      wallRunInMasterBedroomSide: wall.min[0] >= 2.48 - tolerance && wall.max[0] <= 2.52 + tolerance && wall.min[2] >= 3.10 - tolerance && wall.max[2] <= 4.30 + tolerance,
      wallRunDoesNotCrossWall: wall.max[0] < 2.54,
      joinsAreConnected: Object.values(joins).every((join) => join <= tolerance),
      outletTouchesBoxContinuation: joins.outletToWall <= tolerance,
      boxToWardrobeEntryConnected: joins.boxToWardrobe <= tolerance,
      wardrobeEntryToWallTopConnected: joins.wardrobeToWallTop <= tolerance,
      wallTopToWallDropConnected: joins.wallTopToWallDrop <= tolerance,
      wallDropToWallRunConnected: joins.wallDropToWallRun <= tolerance,
      wallRunToPenetrationConnected: joins.wallRunToPenetration <= tolerance,
      penetrationToBathCeilingConnected: joins.penetrationToBathCeiling <= tolerance,
      bathCeilingToCandidateConnected: joins.bathCeilingToCandidate <= tolerance,
      candidateToDropConnected: joins.candidateToDrop <= tolerance,
      adjacentConnectionsAreEndpointOnly: orderedConnectionsAreEndpointOnly,
      entryInWardrobeTopServiceZone: entry.min[1] >= 2.60 && entry.max[1] <= 2.70 && entry.min[0] <= 2.925 + tolerance && entry.max[0] >= 4.10 - tolerance,
      northRunReachesMasterBath: northRun.min[0] >= 2.28 - tolerance && northRun.max[0] <= 2.32 + tolerance && northRun.min[2] <= 2.50 + tolerance && northRun.max[2] >= 3.10 - tolerance,
      crossesMasterBathSouthWallAtDeclaredPoint: Boolean(northPoints && pointOnSegmentInterior(northPoints[0], northPoints[1], declaredWallPoint)),
      dropReachesCandidate: dropEndpointDistance <= tolerance && drop.min[1] <= 0.10 + tolerance && drop.min[2] <= 2.50 + tolerance && drop.max[2] >= 2.50 - tolerance,
      wallTrimVisibleAndFlush: Boolean(trimBox && trim?.visible && trimBox.max.x <= 2.54 + tolerance && trimBox.min.x >= 2.46 - tolerance),
      wallTrimShortFoldCoversTurn: Boolean(shortFoldTrimBox && shortFoldTrim?.visible && shortFoldTrimBox.min.x <= 2.30 + tolerance && shortFoldTrimBox.max.x >= 2.50 - tolerance && shortFoldTrimBox.min.z <= 3.10 + tolerance && shortFoldTrimBox.max.z >= 3.10 - tolerance),
      wallTrimReachesSouthWallFinish: Boolean(southWallTrimBox && southWallTrim?.visible && southWallTrimBox.min.x <= 2.30 + tolerance && southWallTrimBox.max.x >= 2.30 - tolerance && Math.abs(southWallTrimBox.min.z - 2.92) <= tolerance),
      wallTrimIsContinuousToSouthWall: boxGap(trimBox, shortFoldTrimBox) <= tolerance && boxGap(shortFoldTrimBox, southWallTrimBox) <= tolerance,
    };
    return { ok: Object.values(checks).every(Boolean), segments: parts, joins, checks };
  }

  loadMepCoordination(config: MepCoordination, sources: import('@shared/mep-hvac-coordination-schema').MepEndpointSources, lint?: import('@shared/mep-hvac-lint').MepLintResult): void {
    this.mepRenderer.attach(this.viewOnlyRoot);
    this.mepRenderer.render(config, sources, lint);
    this.mepRenderer.setVisible(false);
  }

  getMepRenderReport(): import('./MepCoordinationRenderer.js').MepRenderReport {
    return this.mepRenderer.getRenderReport();
  }

  getMepStatusSummary(): Record<'confirmed' | 'inferred' | 'pending' | 'requirement', number> {
    return this.mepRenderer.getRouteStatusSummary();
  }

  loadElectricalTopology(topology: import('@shared/types').ElectricalTopology, points: ElectricalPoint[]): void {
    // 点位宿主墙/家具索引随场景重建刷新，这里取当前值注入（issue #98 S3：回路图坐标走单一解算，
    // 沿墙/挂载点位不再声明绝对 x/z——与标注层、3D 基础设施、DXF、MEP 同一解算器）。
    this.electricalTopologyRenderer.render(topology, points, {
      pointWalls: this.pointWallIndex,
      mountHosts: this.mountHostIndex,
    });
    this.electricalTopologyRenderer.setVisible(false);
  }

  getElectricalTopologySummary(): import('./ElectricalTopologyRenderer.js').ElectricalTopologyRenderSummary {
    return this.electricalTopologyRenderer.getSummary();
  }

  /** 回路图跳过原因（issue #98 S3 诊断显形通道）。 */
  getElectricalTopologyDiagnostics(): readonly string[] {
    return this.electricalTopologyRenderer.getDiagnostics();
  }

  clearElectricalTopology(): void {
    this.electricalTopologyRenderer.clear();
  }

  setElectricalTopologyVisible(visible: boolean): void {
    this.electricalTopologyRenderer.setVisible(visible);
    this.requestRender();
  }

  setElectricalTopologyPurposeVisible(purpose: import('@shared/types').ElectricalCircuitPurpose, visible: boolean): void {
    this.electricalTopologyRenderer.setPurposeVisible(purpose, visible);
    this.requestRender();
  }

  highlightElectricalCircuit(circuitId: string): void {
    this.electricalTopologyRenderer.highlightCircuit(circuitId);
    this.requestRender();
  }

  highlightMepRoute(routeId: string): void {
    this.mepRenderer.highlightRoute(routeId);
    this.requestRender();
  }

  setMepCoordinationVisible(visible: boolean): void {
    this.mepRenderer.setVisible(visible);
    this.setPumpReserveInspectionVisible(visible || this.mepOverviewState !== undefined);
    this.setWaterEntryInspectionVisible(visible || this.mepOverviewState !== undefined);
    this.requestRender();
  }

  /** 为 reserve-only 线框包络补可见名称，避免与通用选择/调试包围盒混淆。 */
  private ensurePumpReserveLabel(root: THREE.Group): void {
    if (root.getObjectByName('pump-reserve-label')) return;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = 'rgba(20,24,28,0.88)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#8a9298';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = '#f3f4f6';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('增压泵预留位', 20, 52);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '24px sans-serif';
    ctx.fillText('reserve-only · 不装泵', 20, 96);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, transparent: true, depthTest: false, depthWrite: false,
    }));
    label.name = 'pump-reserve-label';
    label.position.set(0, 0.28, 0);
    label.scale.set(1.2, 0.3, 1);
    label.renderOrder = 130;
    label.raycast = () => undefined;
    label.userData = { inspectionLayer: 'pump-reserve', reserveLabel: true };
    root.add(label);
    // 预留位在柜内，普通深度测试会被柜门/侧板完全遮住；检视层用透视线框 + 名称浮签
    // 让业主能定位“预留在这里”，正常 3D 仍随 root 一起隐藏。
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        material.depthTest = false;
        material.transparent = true;
        material.opacity = 0.9;
        material.needsUpdate = true;
      }
      mesh.renderOrder = 120;
    });
  }

  /** 增压泵预留包络只在 MEP/预留检视层显示；正常 3D 必须保持隐藏。 */
  private setPumpReserveInspectionVisible(visible: boolean): void {
    for (const root of this.infrastructureMeshes) {
      if (root.userData?.inspectionLayer !== 'pump-reserve') continue;
      root.traverse((object) => {
        if (object !== root && object.userData?.inspectionLayer !== 'pump-reserve') return;
        object.visible = visible;
      });
      this.batcher?.setUnitVisible(root, visible);
    }
  }

  /** 入户阀件锚点只在 MEP 检视层显示；正常 3D 不画成实体设备箱。 */
  private setWaterEntryInspectionVisible(visible: boolean): void {
    for (const root of this.infrastructureMeshes) {
      if (root.userData?.inspectionLayer !== 'water-entry') continue;
      root.traverse((object) => {
        if (object !== root && object.userData?.inspectionLayer !== 'water-entry') return;
        object.visible = visible;
      });
      this.batcher?.setUnitVisible(root, visible);
    }
  }

  setMepLayerVisible(layer: import('@shared/mep-hvac-coordination-schema').MepRoute['layer'], visible: boolean): void {
    this.mepRenderer.setLayerVisible(layer, visible);
    this.requestRender();
  }

  setMepBendsVisible(visible: boolean): void {
    this.mepRenderer.setBendsVisible(visible);
    this.requestRender();
  }

  setMepOverviewVisible(visible: boolean, hvacVisible: boolean): void {
    if (visible) {
      if (!this.mepOverviewState) {
        this.mepOverviewState = {
          ceiling: this.ceilingMeshes[0]?.visible ?? false,
          infrastructure: this.infrastructureMeshes[0]?.visible ?? true,
          hvac: this.hvacRenderer.isCoordinationVisible(),
          mep: this.mepRenderer.group.visible,
          mepOpacityMultiplier: this.mepRenderer.getOpacityMultiplier(),
          ceilingOpacity: this.ceilingMeshes[0]?.material instanceof THREE.Material ? (this.ceilingMeshes[0].material as THREE.MeshStandardMaterial).opacity : 1,
          electricalTopology: this.electricalTopologyRenderer.group.visible,
        };
      }
      this.setCeilingVisible(true, 0.22);
      this.ceilingRaycast = this.ceilingMeshes.map((mesh) => mesh.raycast);
      this.ceilingMeshes.forEach((mesh) => { mesh.raycast = () => undefined; });
      this.infrastructureMeshes.forEach((mesh) => {
        if (mesh.userData?.inspectionLayer === 'pump-reserve' || mesh.userData?.inspectionLayer === 'water-entry') return;
        mesh.visible = true;
        this.batcher?.setUnitVisible(mesh, true);
      });
      this.setHvacCoordinationVisible(hvacVisible);
      // Overview must not flatten confirmed/inferred/pending base opacity differences.
      this.mepRenderer.setOpacityMultiplier(1);
      this.setMepCoordinationVisible(true);
      if (this.electricalTopologyRenderer.group.children.length > 0) {
        this.setElectricalTopologyVisible(true);
      }
    } else {
      const state = this.mepOverviewState;
      this.mepOverviewState = undefined;
      if (state) {
        this.setCeilingVisible(state.ceiling, state.ceilingOpacity);
        this.ceilingMeshes.forEach((mesh, index) => {
          const raycast = this.ceilingRaycast[index];
          if (raycast) mesh.raycast = raycast;
        });
        this.ceilingRaycast = [];
        this.infrastructureMeshes.forEach((mesh) => {
          if (mesh.userData?.inspectionLayer === 'pump-reserve' || mesh.userData?.inspectionLayer === 'water-entry') return;
          mesh.visible = state.infrastructure;
          this.batcher?.setUnitVisible(mesh, state.infrastructure);
        });
        this.setHvacCoordinationVisible(state.hvac);
        this.mepRenderer.setOpacityMultiplier(state.mepOpacityMultiplier);
        this.setMepCoordinationVisible(state.mep);
        this.setElectricalTopologyVisible(state.electricalTopology);
      }
    }
    if (this.isCeilingXrayEffective()) this.hideCeilingsForXray();
    this.syncPlanCutHvacVisibility();
    this.requestRender();
  }

  private setupLights() {
    this.envManager.setup();
  }

  private registerSharedCurtain(shared: CurtainBuildEntry): void {
    const variants = shared.variants;
    const entry: CurtainRegistryEntry = { id: shared.id, roomId: shared.roomId, kind: shared.kind, state: 'open' };
    if (shared.kind === 'sheer_blackout' && variants.sheer && variants.blackout) {
      entry.sheer = variants.sheer; entry.blackout = variants.blackout;
    } else if (variants.blinds) entry.blinds = variants.blinds;
    this.curtainRegistry.set(shared.id, entry);
    this.setCurtainState(shared.id, this.effectiveCurtainState(shared.roomId));
  }

  private effectiveCurtainState(roomId?: string): CurtainState {
    return roomId ? (this.curtainPresentationState.roomOverrides[roomId] ?? this.curtainPresentationState.default) : this.curtainPresentationState.default;
  }

  setCurtainState(curtainId: string, state: CurtainState): void {
    const entry = this.curtainRegistry.get(curtainId);
    if (!entry) return;
    const normalized = entry.kind === 'blinds' && state === 'blackout' ? 'privacy' : state;
    entry.state = normalized;
    const setVariant = (mesh: THREE.Mesh, visible: boolean) => {
      mesh.visible = visible;
      mesh.userData.state = normalized;
    };
    if (entry.kind === 'sheer_blackout' && entry.sheer && entry.blackout) {
      setVariant(entry.sheer.deployed, normalized !== 'open');
      entry.sheer.gathered.forEach((mesh) => setVariant(mesh, false));
      setVariant(entry.blackout.deployed, normalized === 'blackout');
      entry.blackout.gathered.forEach((mesh) => setVariant(mesh, normalized === 'privacy'));
    } else if (entry.blinds) {
      setVariant(entry.blinds.deployed, normalized === 'privacy');
      setVariant(entry.blinds.gathered, false);
    }
    this.requestShadowUpdate();
    this.requestRender();
  }

  setRoomCurtainState(roomId: string, state: CurtainState): void {
    for (const entry of this.curtainRegistry.values()) {
      if (entry.roomId === roomId) this.setCurtainState(entry.id, state);
    }
  }

  setAllCurtainStates(state: CurtainState): void {
    for (const entry of this.curtainRegistry.values()) this.setCurtainState(entry.id, state);
  }

  applyCurtainPresentationState(state: CurtainPresentationState): void {
    this.curtainPresentationState = structuredClone(state);
    for (const entry of this.curtainRegistry.values()) {
      this.setCurtainState(entry.id, this.effectiveCurtainState(entry.roomId));
    }
  }

  getCurtainState(curtainId: string): CurtainState | undefined {
    return this.curtainRegistry.get(curtainId)?.state;
  }

  setCurtainMaterial(appearance: { color?: string; opacity?: number }): void {
    const color = appearance.color ? new THREE.Color(appearance.color) : undefined;
    const meshes: THREE.Mesh[] = [];
    for (const entry of this.curtainRegistry.values()) {
      if (entry.sheer) meshes.push(entry.sheer.deployed, ...entry.sheer.gathered);
      if (entry.blackout) meshes.push(entry.blackout.deployed, ...entry.blackout.gathered);
    }
    for (const mesh of meshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (color) mat.color = color;
      if (appearance.opacity !== undefined) {
        mat.transparent = true;
        mat.opacity = appearance.opacity;
      }
      mat.needsUpdate = true;
    }
  }

  private slidingDoorGroups = new Map<string, THREE.Group>();
  private pocketDoorGroups = new Map<string, THREE.Group>();
  private singlePocketDoorGroups = new Map<string, THREE.Group>();
  private multiPanelSlidingDoorGroups = new Map<string, THREE.Group>();

  refreshSlidingDoor(el: Extract<SceneElement, { type: 'sliding_door_run' }>): void {
    const group = this.slidingDoorGroups.get(el.id);
    if (!group) return;
    refreshSlidingDoorGroup(this.exportRoot, group, el, {
      slidingDoorGlass: ({ paneWidth }) => this.materials.makeFlutedGlassMaterial(paneWidth, undefined, 0.35),
    });
    this.applyTransparentRenderOrder(); // 重建的扇页 renderOrder 归零，需重挂
    this.requestShadowUpdate();
    this.requestRender();
  }

  refreshPocketDoor(el: Extract<SceneElement, { type: 'pocket_door_run' }>): void {
    const group = this.pocketDoorGroups.get(el.id);
    if (!group) return;
    refreshPocketDoorGroup(this.exportRoot, group, el, {
      slidingDoorGlass: ({ paneWidth }) => this.materials.makeFlutedGlassMaterial(paneWidth, undefined, 0.35),
    });
    this.applyTransparentRenderOrder(); // 重建的扇页 renderOrder 归零，需重挂
    this.requestShadowUpdate();
    this.requestRender();
  }

  refreshSinglePocketDoor(el: Extract<SceneElement, { type: 'single_pocket_door_run' }>): void {
    const group = this.singlePocketDoorGroups.get(el.id);
    if (!group) return;
    let leafMaterial: THREE.Material | undefined;
    let casingMaterial: THREE.Material | undefined;
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (object.userData.singlePocketDoorLeaf) leafMaterial = object.material;
      else if (object.userData.type === 'single_pocket_door_casing') casingMaterial = object.material;
    });
    const provider: SceneMaterialProvider = {};
    if (leafMaterial) provider.singlePocketDoorLeaf = () => leafMaterial!;
    if (casingMaterial) provider.singlePocketDoorCasing = () => casingMaterial!;
    refreshSinglePocketDoorGroup(this.exportRoot, group, el, provider);
    this.requestShadowUpdate();
    this.requestRender();
  }

  refreshMultiPanelSlidingDoor(el: Extract<SceneElement, { type: 'multi_panel_sliding_door_run' }>): void {
    const group = this.multiPanelSlidingDoorGroups.get(el.id);
    if (!group) return;
    refreshMultiPanelSlidingDoorGroup(this.exportRoot, group, el, this.pointWallIndex, Object.values(this.rooms), FLOOR_Y, {
      multiPanelSlidingDoorGlass: () => this.materials.makeShowerScreenMaterial(),
    });
    // 旧玻璃 mesh 已随 group 重建；AO/高保真掩膜每帧读 glassMeshes，必须同步替换引用。
    this.glassMeshes = this.glassMeshes.filter((mesh) => !(mesh.userData.objectId === el.id && mesh.userData.type === 'multi_panel_sliding_door_run'));
    group.traverse((object) => {
      if ((object as THREE.Mesh).isMesh && object.userData.type === 'multi_panel_sliding_door_run' && object.userData.glass === true) {
        this.glassMeshes.push(object as THREE.Mesh);
      }
    });
    this.applyTransparentRenderOrder();
    this.requestShadowUpdate();
    this.requestRender();
  }

  /** 点位宿主墙索引（issue #98 S1）：标注层解析坐标与 MEP 端点解算共用。 */
  getPointWalls(): ReadonlyMap<string, PointWall> {
    return this.pointWallIndex;
  }

  /** mount 挂载点位的家具宿主索引（issue #98 S2）：标注层与浏览器 MEP 端点解算共用。 */
  getMountHosts(): ReadonlyMap<string, PointMountHost> {
    return this.mountHostIndex;
  }

  /** 湿区给排水世界标高：浏览器 MEP 端点与首建/刷新共用同一解算结果。 */
  getPlumbingHeights(): PlumbingHeightResolution {
    if (!this.plumbingHeights) throw new Error('HouseScene 尚未解出 PlumbingHeightResolution');
    return this.plumbingHeights;
  }

  placeInfrastructureFixtures(electrical: ElectricalPoint[], plumbing: PlumbingPoint[]): void {
    // 空点位刷新不消费任何标高；非空刷新必须带首建同一上下文，不能回退声明高度。
    if (plumbing.length > 0 && !this.plumbingHeights) {
      throw new Error('给排水刷新缺首建 PlumbingHeightResolution 上下文，拒绝回退到声明高度');
    }
    this.auditPlumbing = plumbing;
    // 首建已由 buildScene 出给排水；刷新必须整体替换，不能把旧 plumbing unit 留在 exportRoot。
    // 电气仍走首建 batchScope('electrical') 原路径，这里不清、不重建。
    this.batcher.clearScope('plumbing');
    this.clearRoot(this.exportRoot, (object) => object.userData?.type === 'plumbing');
    this.decorations.clearMarkers();
    const result = buildInfrastructure({
      electrical,
      plumbing,
      // 点位宿主墙索引（issue #98 S1）：与 buildScene 首帧、DXF、MEP 共用同一解算。
      pointWalls: this.pointWallIndex,
      // 家具宿主索引（issue #98 二阶段 S1）：mount / anchor 点位无它即抛错。
      mountHosts: this.mountHostIndex,
      // 湿区完成面标高必须来自首建同一解算；渲染层不补台阶高度。
      plumbingHeights: this.plumbingHeights ?? undefined,
    });
    this.electricalMeshes = result.electrical;
    this.infrastructureMeshes = result.objects;
    // 点位定位诊断（issue #98 S1）：沿墙点位解算失败（缺 along/越界/断引用）不出场景，
    // 逐条显形——与家具摆位诊断同一通道，页面同样不许静默少件。
    // 整体替换 points 段：本次落位就是这些点位的当前结论（不是把上次的结论再追加一遍）。
    this.placementDiagnostics.points = [...result.placementDiagnostics];
    for (const diagnostic of this.placementDiagnostics.points) {
      console.error('[scene] point placement:', diagnostic);
    }
    const floorFollowers: Array<{ mesh: THREE.Mesh; roomId: string }> = [];
    for (const model of result.objects) {
      this.decorations.addMarker(model);
      if (MERGE_STATIC_UNITS && isMergeableUnit(model)) mergeUnitMaterials(model);
      if (model.userData?.inspectionLayer === 'pump-reserve') this.ensurePumpReserveLabel(model);
      const roomId = model.userData?.roomId as string | undefined;
      if (roomId) {
        model.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh && mesh.userData?.materialRole === 'invisible_drain_tile') {
            floorFollowers.push({ mesh, roomId });
          }
        });
      }
    }
    this.batcher.batchScope('plumbing', result.objects, this.decorations.root);
    this.textureManager.setFloorFollowers(floorFollowers);
    // 点位重载时若 MEP 检视层仍开着，预留包络跟随当前层状态，不因重建回到正常 3D。
    this.setPumpReserveInspectionVisible(this.mepRenderer.group.visible || this.mepOverviewState !== undefined);
    // 状态叠加层若正开着：给排水点位刚落位，重放一次把 plumbing 标记层补齐
    // （非合批 mesh 已在快照里，重复进入只是重新上色，不重复快照）。
    if (this.elementStateHighlightActive) this.applyElementStateColors();
  }

  clearTopicObjects(topicId: string) {
    const toRemove: THREE.Object3D[] = [];
    this.topicGroup.traverse((child) => {
      if (child.userData?.topic === topicId && child.parent === this.topicGroup) {
        toRemove.push(child);
      }
    });
    for (const obj of toRemove) {
      this.topicGroup.remove(obj);
    }
  }

  setCompareScheme(scheme: CurrentScheme): void {
    this.compareSchemeData = scheme;
  }

  applyCompareScheme(): void {
    if (!this.compareSchemeData) return;
    // DEC-041：对比路径与主路径同走 setSelection → topic.apply，分房覆盖（roomOverrides）两处一致生效
    for (const [topicId, selection] of Object.entries(this.compareSchemeData.selections)) {
      const effective = selection.default;
      if (effective) {
        this.setSelection(topicId, effective, selection);
      }
    }
  }

  setCountertopMaterial(appearance: MaterialAppearance): void {
    for (const mesh of this.countertopMeshes) {
      const material = mesh.material;
      if (material instanceof THREE.MeshStandardMaterial) {
        material.color.set(appearance.color);
        material.needsUpdate = true;
      }
    }
  }

  addObject(topicId: string, objectId: string, obj: unknown) {
    const threeObj = obj as THREE.Object3D;
    threeObj.userData = { ...threeObj.userData, topic: topicId, objectId };
    this.topicGroup.add(threeObj);
    if (MERGE_STATIC_UNITS && isMergeableUnit(threeObj)) mergeUnitMaterials(threeObj);
    this.requestShadowUpdate();
  }

  getRoom(roomId: string): RoomObject | undefined {
    return this.rooms[roomId];
  }

  getPlatformRoomId(): string | undefined {
    return this.platform?.id;
  }

  getObjectPosition(objectId: string): { x: number; z: number } | null {
    let result: { x: number; z: number } | null = null;
    this.scene.traverse((obj) => {
      if (!result && obj.userData?.objectId === objectId) {
        result = { x: obj.position.x, z: obj.position.z };
      }
    });
    return result;
  }

  getFurnitureMeshes(): THREE.Group[] {
    return this.furnitureMeshes;
  }

  /**
   * 当前场景的定位诊断（家具摆位 / 冷凝链 / HVAC anchor / 点位落位）：非空 = 场景里有件
   * 因定位声明解析失败而缺席。页面诊断（App.reportPlacementDiagnostics）据此显形。
   *
   * 返回的是**三个产地的当前结论**（见 ScenePlacementDiagnostics）：每段在各自构建路径上
   * 被整体替换，所以这里永远描述「当前这次场景」，不含任何已重建掉的陈旧错误。
   */
  getPlacementDiagnostics(): string[] {
    return [
      ...this.placementDiagnostics.scene,
      ...this.placementDiagnostics.hvac,
      ...this.placementDiagnostics.points,
    ];
  }

  getEnvironmentManager(): EnvironmentManager {
    return this.envManager;
  }

  getFloorMeshes(): THREE.Mesh[] {
    return this.floorMeshes;
  }

  getFurniturePosition(objectId: string): { x: number; z: number; rotation: number; furnishingType?: string; sourceIndex?: number } | null {
    for (const mesh of this.furnitureMeshes) {
      if (mesh.userData.objectId === objectId) {
        return {
          x: mesh.position.x,
          z: mesh.position.z,
          rotation: mesh.rotation.y * 180 / Math.PI,
          ...(typeof mesh.userData.furnishingType === 'string' ? { furnishingType: mesh.userData.furnishingType } : {}),
          ...(typeof mesh.userData.sourceIndex === 'number' ? { sourceIndex: mesh.userData.sourceIndex } : {}),
        };
      }
    }
    return null;
  }

  setFloorColor(color: string) {
    for (const mesh of this.floorMeshes) {
      (mesh.material as THREE.MeshStandardMaterial).color.set(color);
    }
  }

  /**
   * 共墙按面给材质（DEC-2026-10-07-R12）：取 face-split 墙某个侧面的材质。
   * userData 不完整（缺 faceSlots，或 material 不是材质数组）时返回 null，由调用方跳过该侧面——
   * 与 TextureManager.copyToMeshAt 同一套 fail-closed 口径。绝不回退到整段单材质：
   * 那会把一个房间的颜色染到共墙另一侧贴邻的房间（本机制要修的正是"材质串脸"）。
   */
  private faceMaterial(mesh: THREE.Mesh, side: 'left' | 'right'): THREE.MeshStandardMaterial | null {
    const slots = mesh.userData.faceSlots as { left: number; right: number } | undefined;
    if (!slots) return null;
    const materials = mesh.material as THREE.Material[] | THREE.Material;
    if (!Array.isArray(materials)) return null;
    const mat = materials[slots[side]];
    return mat instanceof THREE.MeshStandardMaterial ? mat : null;
  }

  setWallColor(roomIds: string[], color: string) {
    const set = new Set(roomIds);
    for (const mesh of this.wallMeshes) {
      // 共墙按面给材质（DEC-2026-10-07-R12）：face-split 墙只染贴邻目标房间的侧面槽位。
      const faceRooms = mesh.userData.faceRooms as { left: string | null; right: string | null } | undefined;
      if (faceRooms) {
        for (const side of ['left', 'right'] as const) {
          const roomId = faceRooms[side];
          if (!roomId || !set.has(roomId)) continue;
          this.faceMaterial(mesh, side)?.color.set(color);
        }
        continue;
      }
      if (set.has(mesh.userData.roomId as string)) {
        (mesh.material as THREE.MeshStandardMaterial).color.set(color);
      }
    }
  }

  setPaintColor(color: string) {
    for (const mesh of this.wallMeshes) {
      const faceRooms = mesh.userData.faceRooms as { left: string | null; right: string | null } | undefined;
      if (faceRooms) {
        for (const side of ['left', 'right'] as const) {
          const roomId = faceRooms[side];
          const room = roomId ? this.roomMeta.get(roomId) : undefined;
          if (room?.wall_finish === 'tile') continue;
          this.faceMaterial(mesh, side)?.color.set(color);
        }
        continue;
      }
      const roomId = mesh.userData.roomId as string;
      const room = this.roomMeta.get(roomId);
      if (room?.wall_finish === 'tile') continue;
      (mesh.material as THREE.MeshStandardMaterial).color.set(color);
    }
  }

  getRoomIdsWithWallFinish(finish: 'paint' | 'tile'): string[] {
    const ids: string[] = [];
    for (const [id, meta] of this.roomMeta.entries()) {
      if (meta.wall_finish === finish) ids.push(id);
    }
    return ids;
  }

  setFloorMaterial(roomId: string, appearance: MaterialAppearance): void {
    this.textureManager.applyToRoom(roomId, appearance, 'floor');
  }

  setWallMaterial(roomId: string, appearance: MaterialAppearance): void {
    this.textureManager.applyToRoom(roomId, appearance, 'wall');
  }

  // DEC-041：天花跟随所在房间墙漆（点击天花=选该房间漆面，消除旧映射误导）
  setCeilingMaterial(roomId: string, appearance: MaterialAppearance): void {
    this.textureManager.applyToRoom(roomId, appearance, 'ceiling');
  }

  // DEC-041：floor_region 换材——default 兜底，带 follow 的过渡带跟随目标房间有效地材
  applyFloorRegionMaterials(
    defaultAppearance: MaterialAppearance,
    followAppearance?: (roomId: string) => MaterialAppearance | null
  ): void {
    this.textureManager.applyToFloorRegions(defaultAppearance, followAppearance);
  }

  setDoorMaterial(_roomId: string, appearance: { type: string; color: string; scale?: number }): void {
    for (const mesh of this.doorMeshes) {
      (mesh.material as THREE.MeshStandardMaterial).color.set(appearance.color);
    }
    // 门已合批：同步改批次共享材质（暂存的原始材质上面已改，恢复导出时颜色一致）
    this.batcher?.updateScopeMaterials('doors', (material) => {
      (material as THREE.MeshStandardMaterial).color?.set(appearance.color);
    });
    // 单扇口袋门是动态门，不进入 doors 合批；换色时单独遍历其门扇。
    for (const group of this.singlePocketDoorGroups.values()) {
      group.traverse((object) => {
        if (object.userData?.singlePocketDoorLeaf && object instanceof THREE.Mesh) {
          (object.material as THREE.MeshStandardMaterial).color?.set(appearance.color);
        }
      });
    }
  }

  getAllRoomIds(): string[] {
    const ids = new Set<string>();
    for (const mesh of this.floorMeshes) {
      ids.add(mesh.userData.roomId as string);
    }
    return [...ids];
  }

  /**
   * 全场景高亮簿记（issue #66，2026-11-04）：分层栈替代旧的「按材质实例键的
   * highlightTokens/highlightOriginals」。旧簿记只防同一路径内的连点竞态；审批包
   * 高亮（6000ms）、StateSync 的 highlight_object（1200ms）、点位级高亮与不经簿记的
   * 外来写入（灯具 applyAppearance / 家具碰撞检查的红色 emissive）同时改同一个
   * emissive 时仍互相覆盖（后到者把橙当原色 → 永久卡橙；到期写回原色 → 吞掉外来
   * 系统的当前值）。分层栈的三条纪律（捕获一次 / 叠加不覆盖 / 外来写入让笔）与
   * 回归测试见 ./highlight-layers.ts 与 HouseScene.test.ts「高亮分层叠加」组。
   * 变更经 onChange 请帧：按需渲染门控下不着一帧，业主看到「点了没反应」。
   */
  private readonly highlightStack = new HighlightStack(() => this.requestRender());

  /**
   * MEP 协调路线单点高亮（StateSync highlight_object 命令，1200ms 瞬时态）。
   * 匹配口径与 highlightObjects 相同（userData.objectId / roomId），路线对象额外
   * 展开两端 endpoint ref；落色与恢复统一走 highlightStack 分层栈——旧实现自带一套
   * clone/setTimeout 簿记，与包级高亮互不相识：包高亮窗口内它会把橙色当原色捕获，
   * 到期写回橙色（永久卡橙），且数组材质墙（墙按 group 分材质）在这里直接抛
   * TypeError（App 的 onVisualCommand 没有 catch，会打断命令处理）。
   */
  highlightObject(objectId: string) {
    const targetIds = new Set([objectId]);
    let route: THREE.Object3D | undefined;
    this.scene.traverse((object) => {
      if (!route && object.name === objectId) route = object;
    });
    if (route?.userData?.type === 'mep_coordination_route') {
      const endpointMeta = route.userData.endpointMeta as { from?: { ref?: unknown }; to?: { ref?: unknown } } | undefined;
      if (typeof endpointMeta?.from?.ref === 'string') targetIds.add(endpointMeta.from.ref);
      if (typeof endpointMeta?.to?.ref === 'string') targetIds.add(endpointMeta.to.ref);
    }
    this.applyEmissiveHighlight(targetIds, 1200);
  }

  /**
   * 包级高亮（自装交互审批第一步，2026-11-02）：把一组对象/房间 id 同时闪烁
   * 高亮，供「点包 → 高亮该包 3D 范围」用。与 highlightObject 同一匹配口径
   * （userData.objectId / userData.roomId），集合版。
   * 已知边界：合批渲染的电气点位等 BatchedMesh 实例不在 traverse 的
   * mesh.userData 上逐件命中（拾取侧才走 batchUserData 桥接）——点位级高亮不走
   * 本方法，走 highlightPoints（第三步已落地：合批实例按 batchUserData 逐实例
   * 着色，未合批的单件点位在那里按父链 objectId 走 emissive 兜底）。
   *
   * 簿记（2026-11-04 issue #66 起）：统一走 highlightStack 分层栈。历史两轮修正——
   * 2026-11-02 评审 P1 修同一路径内连点（递增令牌 + 首次捕获真原色）；浏览器终验
   * 发现材质跨 mesh 共享（78 个共享材质，同一实例被 8 个 (mesh,slot) 共用），簿记
   * 键从 mesh 改成材质实例。但跨系统仍互辖：6000ms 包高亮窗口内 StateSync 的
   * highlight_object、灯具/碰撞系统的直接 emissive 写入与这里互相覆盖。分层栈按
   * 「捕获一次 / 叠加不覆盖 / 外来写入让笔」三条纪律收口，细节见 highlight-layers.ts。
   *
   * @param durationMs 高亮持续毫秒。默认 1200（审批页内点包的瞬时反馈）；
   *   2026-11-03 起「去 3D 看这包」跳转后用 6000——跳转落地时 1.2s 早已错过，
   *   延长到可观察。窗口面放大的碰撞由分层栈兜底（见上）。
   */
  highlightObjects(ids: string[], durationMs = 1200) {
    const targetIds = new Set(ids);
    if (!targetIds.size) return;
    this.applyEmissiveHighlight(targetIds, durationMs);
  }

  /**
   * highlightObjects / highlightObject 共用的落色路径：按 userData.objectId /
   * roomId 命中 mesh，逐材质元素压一层高亮（数组材质必须逐元素：缺 emissive 的
   * 元素跳过，见下）。着色/熄灯的请帧由 highlightStack 的 onChange 触发（按需渲染
   * 门控下不着一帧，业主看到「点了没反应」——2026-11-02 浏览器实证），因此这里
   * 不再单独 requestRender：命中为零时本来也无画面变化。
   */
  private applyEmissiveHighlight(targetIds: Set<string>, durationMs: number): void {
    const color = new THREE.Color(HIGHLIGHT_EMISSIVE);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.userData) return;
      const objectId = mesh.userData.objectId as string | undefined;
      const roomId = mesh.userData.roomId as string | undefined;
      // 二级命中（2026-11-07 issue #98 S4 评审 blocking）：墙 mesh 的 objectId 在开门洞
      // 拆段/共墙拆面后是 `墙id:N`/`墙id:N.M`，而 links 的墙 select.ids 是稳定墙 id
      // （面层配方下沉后工作包按宿主对象 id 选墙）——只按 objectId 精确匹配会让这 15 面
      // 墙静默不高亮（业主点包没反应，与 2026-11-02 那次 ids no-op 同一失效类）。
      // sourceWallIdOf 把拆段/拆面后缀桥回源墙 id再比一次。
      const wallId = objectId ? sourceWallIdOf(objectId) : undefined;
      const pipeBoxId = objectId ? sourcePipeBoxIdOf(objectId) : undefined;
      if (!((objectId && targetIds.has(objectId)) || (wallId && targetIds.has(wallId)) || (pipeBoxId && targetIds.has(pipeBoxId)) || (roomId && targetIds.has(roomId)))) return;
      // 数组材质（墙按 group 分材质）必须逐元素处理：旧守卫只挡 !mat，mat.emissive
      // 对数组是 undefined，.set 直接抛 TypeError——被 App 的「高亮失败不打断审批流」
      // 静默吞掉，traverse 在第一个数组材质墙处中断：后续范围全部不高亮、末尾的
      // requestRender 也不执行，业主看到「点了没反应」（2026-11-02 浏览器实证，
      // PKG-060 56 个 scope id 只有中断前 13 个变色）。缺 emissive 的元素跳过。
      const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
        .filter((mat): mat is THREE.MeshStandardMaterial =>
          !!mat && !!(mat as THREE.MeshStandardMaterial).emissive);
      for (const mat of materials) {
        this.highlightStack.acquireMaterial(mat, color, durationMs);
      }
    });
  }

  /**
   * 点位级高亮（自装审批第三步，2026-11-02）：电气/给排水点位走合批渲染
   * （BatchedMesh），实例不在 traverse 的 mesh.userData 上逐件命中——这里按
   * 合批器的 batchUserData（instanceId → userData，见 SceneBatcher）反查目标
   * 实例，用 BatchedMesh.setColorAt 逐实例着色，超时恢复。簿记同样走
   * highlightStack（按 (batch, instanceId) 各成一层栈）：多包共用同一实例时叠加，
   * 短窗口到期不掐断长窗口（2026-11-04 issue #66 前这里只有单路径内的递增令牌，
   * 6000ms + 1200ms 两层叠加时短层到期会把实例直接恢复成原色）。
   *
   * 未合批兜底（2026-11-02 评审 P1-1）：SceneBatcher「组内不足 2 件不合批，留在
   * 原位」——独占一组的单件点位不进任何批次，只认 isBatchedMesh 的实现会静默漏掉
   * 它（业主点点位包毫无反应）。点位 id 声明在 unit 组 userData 上（零件 mesh 只有
   * part/materialRole，见 InfrastructureBuilder/InteriorLightingSystem），故兜底按
   * 拾取侧 targetFromIntersects 同口径的父链上浮找 objectId，命中后走
   * highlightObjects 同款 emissive 分层栈高亮——同一材质被两条路径同时命中时层栈
   * 自洽（先到者捕获真原色，后到者只压层），不会各存一份原色、把橙色当原色恢复。
   *
   * 已知边界（真实浏览器验证待补）：setColorAt 是**乘法调制**（实例色 × 材质色），
   * 不是 emissive 发光——深色材质点位的点亮亮度会明显低于 highlightObjects 的
   * emissive 橙，两类高亮并排时有视觉差。回归验证须覆盖深色材质点位。
   */
  highlightPoints(ids: string[], durationMs = 1200) {
    const targetIds = new Set(ids);
    if (!targetIds.size) return;
    const color = new THREE.Color(HIGHLIGHT_EMISSIVE);
    this.scene.traverse((obj) => {
      const batch = obj as THREE.BatchedMesh;
      if (batch.isBatchedMesh) {
        const userDataById = batch.userData?.batchUserData as Map<number, Record<string, unknown>> | undefined;
        if (!(userDataById instanceof Map)) return;
        for (const [instanceId, userData] of userDataById) {
          const objectId = userData.objectId as string | undefined;
          if (!objectId || !targetIds.has(objectId)) continue;
          this.highlightStack.acquireInstance(batch, instanceId, color, durationMs);
        }
        return;
      }
      // 非批 mesh：单件点位兜底（组内不足 2 件不合批，留在原位）
      this.highlightUnbatchedPoint(obj as THREE.Mesh, targetIds, durationMs, color);
    });
    // 着色/熄灭请帧由 highlightStack 的 onChange 触发（见 applyEmissiveHighlight）；
    // 命中为零时无画面变化，不单独请帧。
  }

  /**
   * 未合批单件点位的 emissive 兜底（2026-11-02 评审 P1-1）。匹配口径与拾取侧
   * targetFromIntersects 一致：点位 id 在 unit 组 userData 上，零件 mesh 只有
   * part/materialRole，故从 mesh 沿父链上浮找第一个 objectId。落色与恢复走
   * highlightStack 分层栈（与 highlightObjects 完全同一条纪律、同一个栈）——同一材质
   * 被两条路径同时命中时层栈自洽，不会把第一次留下的橙当成原色。
   */
  private highlightUnbatchedPoint(mesh: THREE.Mesh, targetIds: Set<string>, durationMs: number, color: THREE.Color): void {
    const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
    // 只认带 emissive 的材质：真实 three 的 Group/Light/Sprite 没有 emissive，天然跳过
    if (!mat?.emissive || !mesh.userData) return;
    let node: THREE.Object3D | null = mesh;
    let objectId: string | undefined;
    while (node && !objectId) {
      const candidate = node.userData?.objectId as string | undefined;
      if (candidate) objectId = candidate;
      else node = node.parent;
    }
    if (!objectId || !targetIds.has(objectId)) return;
    this.highlightStack.acquireMaterial(mat, color, durationMs);
  }

  /** 目标对象的世界坐标：普通场景对象、HVAC 实体索引、合批实例、topic 对象四路同源。 */
  private resolveObjectWorldPosition(targetId: string): THREE.Vector3 | null {
    let position: THREE.Vector3 | null = null;
    this.scene.traverse((obj) => {
      if (position || obj.userData?.objectId !== targetId) return;
      position = obj.getWorldPosition(new THREE.Vector3());
    });
    if (position) return position;

    // 合批器会把源 mesh 从父节点摘下；HVAC 索引仍持有该 mesh 及其最后更新的 matrixWorld。
    // 用它还原实体中心，避免 setCameraTarget 把“已合批”误判成“对象不存在”。
    const indexed = this.hvacEntityIndex.all.get(targetId) as THREE.Mesh | undefined;
    if (indexed?.geometry) {
      if (!indexed.geometry.boundingBox) indexed.geometry.computeBoundingBox();
      if (indexed.geometry.boundingBox) {
        return indexed.geometry.boundingBox.clone().applyMatrix4(indexed.matrixWorld).getCenter(new THREE.Vector3());
      }
    }

    // 其它合批对象（电气/给排水等）没有 HVAC 索引：从 batchUserData 找实例矩阵。
    // 同一 unit 可能拆成多个零件，取全部命中实例的世界位置均值，避免相机对准某个边角。
    const batchPositions: THREE.Vector3[] = [];
    this.scene.traverse((obj) => {
      const batch = obj as THREE.BatchedMesh;
      if (!batch.isBatchedMesh || typeof batch.getMatrixAt !== 'function') return;
      const userDataById = batch.userData?.batchUserData as Map<number, Record<string, unknown>> | undefined;
      if (!(userDataById instanceof Map)) return;
      for (const [instanceId, userData] of userDataById) {
        if (userData.objectId !== targetId) continue;
        if (typeof batch.getVisibleAt === 'function' && !batch.getVisibleAt(instanceId)) continue;
        const matrix = new THREE.Matrix4();
        batch.getMatrixAt(instanceId, matrix).premultiply(batch.matrixWorld);
        batchPositions.push(new THREE.Vector3().setFromMatrixPosition(matrix));
      }
    });
    if (batchPositions.length > 0) {
      const center = new THREE.Vector3();
      for (const point of batchPositions) center.add(point);
      return center.multiplyScalar(1 / batchPositions.length);
    }

    this.topicGroup.traverse((obj) => {
      if (!position && obj.userData?.objectId === targetId) {
        position = obj.getWorldPosition(new THREE.Vector3());
      }
    });
    return position;
  }

  setCameraTarget(targetId: string) {
    const r = this.rooms[targetId];
    if (this.isTopDown()) {
      if (r) {
        this.frameTopDown(r.x - r.width / 2, r.x + r.width / 2, r.z - r.depth / 2, r.z + r.depth / 2);
        return;
      }
      const target = this.resolveObjectWorldPosition(targetId);
      if (target) {
        this.frameTopDown(target.x - 2.5, target.x + 2.5, target.z - 2.5, target.z + 2.5);
        return;
      }
    }
    if (r) {
      const target = new THREE.Vector3(r.x, 0, r.z);
      const camPos = new THREE.Vector3(r.x + 6, 8, r.z + 8);
      this.cameraAnimator.animateTo(camPos, target, 500);
    } else {
      const target = this.resolveObjectWorldPosition(targetId);
      if (target) {
        const camPos = new THREE.Vector3(target.x + 4, target.y + 4, target.z + 4);
        this.cameraAnimator.animateTo(camPos, target, 500);
      }
    }
    this.requestRender();
  }

  getCameraState(): CameraState {
    const camera = this.activeCamera;
    return {
      position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      target: { x: this.controls.target.x, y: this.controls.target.y, z: this.controls.target.z },
    };
  }

  get mode(): 'orbit' | 'first-person' | 'top-down' {
    return this._mode;
  }

  setMode(mode: 'orbit' | 'first-person' | 'top-down') {
    this._mode = mode;
    if (mode === 'top-down' && !this.isTopDown()) this.topDownView.enable();
    if (mode !== 'top-down' && this.isTopDown()) this.topDownView.disable();
    this.controls.enabled = mode === 'top-down'
      ? this.topDownView.isOrthographicActive()
      : mode === 'orbit' && !this.isTopDown();
    // 天花板：第一人称、轨道都显示（沉浸）。2026-12-26 业主裁定默认不透视——原「轨道/俯视一律
    // 隐藏」作废；只有相机高过屋顶面（看全屋）或手动开「吊顶透视」时轨道模式才不画；俯视仍隐藏。
    this.applyCeilingVisibility();
  }

  /**
   * 吊顶的模式默认可见性：第一人称、轨道显示；俯视隐藏；轨道模式下相机高过屋顶面
   * （从上往下看全屋——否则总览会被屋顶盖成白盒子）或「吊顶透视」生效时隐藏。
   */
  private ceilingVisibleByMode(): boolean {
    if (this._mode === 'top-down') return false;
    if (this._mode === 'orbit' && (this.isCeilingXrayEffective() || this.isCameraAboveRoof())) return false;
    return true;
  }

  /** 吊顶透视只作用于轨道模式（第一人称始终画吊顶）：开关开着且当前在轨道模式才生效。 */
  private isCeilingXrayEffective(): boolean {
    return this._mode === 'orbit' && this.ceilingXray === true;
  }

  /**
   * 相机是否在屋顶面以上：高出屋顶面 0.15m 才算上去、回到屋顶面以下才算下来，
   * 相机贴着屋顶高度盘旋时不会来回闪。每次调用都刷新当前态；屋顶面未知时不自动藏。
   */
  private isCameraAboveRoof(): boolean {
    if (!Number.isFinite(this.roofTopY)) return false;
    const y = this.camera.position.y;
    if (this.cameraAboveRoof) {
      if (y <= this.roofTopY) this.cameraAboveRoof = false;
    } else if (y > this.roofTopY + 0.15) {
      this.cameraAboveRoof = true;
    }
    return this.cameraAboveRoof;
  }

  /** 相机跨过屋顶面时按模式默认重落一次吊顶可见性；透视类图层或分区高亮接管期间不动。 */
  private syncCeilingVisibilityForCamera(): void {
    const before = this.cameraAboveRoof;
    const after = this.isCameraAboveRoof();
    if (before === after || this._mode !== 'orbit') return;
    if (this.ceilingSeeThroughLayerActive() || this.ceilingZoneHighlightActive) return;
    this.setCeilingVisible(this.ceilingVisibleByMode());
  }

  /** 透视类图层（暖通协调 / 机电总览）是否开着：开着时吊顶半透明，腔内构件才可见。 */
  private ceilingSeeThroughLayerActive(): boolean {
    return this.hvacRenderer.isCoordinationVisible() || Boolean(this.mepOverviewState);
  }

  /**
   * 按当前状态落吊顶可见性（模式切换、开关切换后调用；场景重建不走这里，见重建处注记）：
   * 透视类图层开着 → 半透明 0.22；否则按模式默认；吊顶透视在轨道模式生效时最后整片不画。
   */
  private applyCeilingVisibility(): void {
    if (this.ceilingSeeThroughLayerActive()) this.setCeilingVisible(true, 0.22);
    else this.setCeilingVisible(this.ceilingVisibleByMode());
    if (this.isCeilingXrayEffective()) this.hideCeilingsForXray();
  }

  /** 吊顶透视生效：只改可见性、不动材质，图层关层时要恢复的透明度快照不受影响。 */
  private hideCeilingsForXray(): void {
    for (const mesh of this.ceilingMeshes ?? []) mesh.visible = false;
  }

  /** 吊顶透视开关（2026-12-26 业主裁定）：默认关；开着时轨道模式整片不画吊顶（含框实体）。 */
  setCeilingXray(enabled: boolean): void {
    if (Boolean(this.ceilingXray) === enabled) return;
    this.ceilingXray = enabled;
    if (this.ceilingSeeThroughLayerActive()) {
      // 图层开着时吊顶归图层管：把「开层前可见性」快照对齐到当前模式默认，关层时才不会
      // 恢复成透视切换之前的旧态；画面上只叠加「不画」或撤回到图层的半透明。
      if (this.hvacCeilingState) this.hvacCeilingState.visible = this.ceilingVisibleByMode();
      if (this.mepOverviewState) this.mepOverviewState.ceiling = this.ceilingVisibleByMode();
      if (enabled) this.hideCeilingsForXray();
      else this.setCeilingVisible(true, 0.22);
    } else {
      this.setCeilingVisible(this.ceilingVisibleByMode());
    }
    this.requestRender();
  }

  isCeilingXray(): boolean {
    return this.ceilingXray === true;
  }

  setCeilingVisible(visible: boolean, opacity = 1): void {
    const inspectionVisible = this.hvacRenderer.isCoordinationVisible();
    for (const mesh of this.ceilingMeshes) {
      mesh.visible = visible;
      const material = mesh.material as THREE.MeshStandardMaterial;
      const inspectionLayer = typeof mesh.userData?.inspectionLayer === 'string';
      const declaredOpacity = Number(mesh.userData?.inspectionOpacity);
      const inspectionOpacity = Number.isFinite(declaredOpacity) ? declaredOpacity : 0.18;
      const effectiveOpacity = inspectionVisible && inspectionLayer ? inspectionOpacity : opacity;
      material.transparent = effectiveOpacity < 1;
      material.opacity = effectiveOpacity;
      material.depthTest = true;
      material.depthWrite = effectiveOpacity >= 1;
      if (inspectionVisible && inspectionLayer) {
        // Covers render before inspection-only pipes; other ceiling zones have
        // no inspectionLayer and retain their normal material state.
        mesh.renderOrder = 80;
      } else {
        mesh.renderOrder = 0;
      }
      material.needsUpdate = true;
    }
    // 高亮激活时重放分区配色：本函数会在 setMode / MEP 总览 / 重建后被反复调用，
    // 不重放就会出现"开着开关了个模式，高亮灭了"。
    if (this.ceilingZoneHighlightActive) this.applyCeilingZoneColors();
  }

  // ─── 吊顶分区高亮（DEC-2026-10-08-C01）───────────────────────────────
  // 与 pipe-chase 检视态、贴砖检视态同一手法但**互不引用**：层标签隔离、各自的开关与恢复路径。
  // 唯一区别：高亮按 zone 上色（不是开关），因此需要"配色模式 + solo 隔离"两个状态。

  /**
   * 打开/关闭「吊顶分区高亮」。开启期间强制天花可见——俯视模式或吊顶透视开着时
   * setCeilingVisible(false) 会把天花藏掉，而"一键看见哪里要吊顶"必须看得见；
   * 关闭后恢复当前状态默认可见性。
   */
  setCeilingZoneHighlightVisible(visible: boolean): void {
    if (!visible) {
      this.restoreCeilingZoneMaterials();
      this.ceilingZoneSoloId = null;
    }
    this.ceilingZoneHighlightActive = visible;
    if (visible) {
      this.setCeilingVisible(true, CEILING_ZONE_HIGHLIGHT_OPACITY);
    } else {
      // 恢复当前状态默认（透视类图层开着保持半透明；否则按模式默认）
      this.applyCeilingVisibility();
    }
    this.requestRender();
  }

  /** 配色模式：'zone' = 每分区独立色（默认）；'trade' = 按工艺类别归并。 */
  setCeilingZoneHighlightMode(mode: CeilingZoneColorMode): void {
    this.ceilingZoneHighlightMode = mode;
    if (this.ceilingZoneHighlightActive) this.applyCeilingZoneColors();
    this.requestRender();
  }

  /** 隔离单个分区（图例行点击）：该区满色，其余压暗；传 null 取消隔离。 */
  setCeilingZoneSolo(zoneId: string | null): void {
    this.ceilingZoneSoloId = zoneId;
    if (this.ceilingZoneHighlightActive) {
      if (zoneId === null) {
        // 取消隔离时清掉上一轮压暗，重新按配色铺一遍
        this.restoreCeilingZoneMaterials();
        this.applyCeilingZoneColors();
      } else {
        this.applyCeilingZoneColors();
      }
    }
    this.requestRender();
  }

  /**
   * 给每个吊顶分区上色。必须走 `exportRoot.traverse` 而不是 `this.ceilingMeshes`：
   * `SceneBuilder` 把 `ceilingPersistent` 分区排除在 ceilingMeshes 之外，
   * 只用那个数组会漏掉圆角/阴角分区。通长假梁 ceiling_master_beam 本身无
   * radius/filletRadius 字段（`CeilingZoneBuilder` 只在 radius/filletRadius>0
   * 时才设 ceilingPersistent），不走这条排除；这里走 traverse 是为覆盖全部
   * ceiling_zone/ceiling_zone_solid，不依赖该排除。
   */
  private applyCeilingZoneColors(): void {
    this.exportRoot.traverse((object) => {
      const type = object.userData?.type;
      if (type !== 'ceiling_zone' && type !== 'ceiling_zone_solid') return;
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const objectId = String(mesh.userData?.objectId ?? '');
      const zoneId = objectId.startsWith('ceiling:') ? objectId.slice('ceiling:'.length) : '';
      if (!zoneId) return;
      if (!this.ceilingZoneOriginalMaterials.has(mesh)) {
        this.ceilingZoneOriginalMaterials.set(mesh, (mesh.material as THREE.Material).clone());
      }
      const ceiling = (mesh.userData?.ceiling ?? {}) as { trade?: CeilingTradeClass };
      const soloDim = this.ceilingZoneSoloId !== null && this.ceilingZoneSoloId !== zoneId;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material instanceof THREE.MeshStandardMaterial) {
        material.color.set(ceilingZoneColor(zoneId, ceiling.trade ?? null, this.ceilingZoneHighlightMode));
        material.transparent = true;
        material.opacity = soloDim ? CEILING_ZONE_SOLO_DIM_OPACITY : CEILING_ZONE_HIGHLIGHT_OPACITY;
        material.depthTest = false;
        material.depthWrite = false;
        material.needsUpdate = true;
      }
      // 真透视：关掉深度测试，吊顶分区可穿过墙体家具被看到（与贴砖检视态同手法）
      mesh.visible = true;
      mesh.renderOrder = 60;
    });
  }

  /** 关闭高亮时按快照还原材质与可见性，不写死默认值（与 inspectionInitial 同一原则）。 */
  private restoreCeilingZoneMaterials(): void {
    for (const [mesh, material] of this.ceilingZoneOriginalMaterials) {
      mesh.material = material;
      mesh.renderOrder = 0;
    }
    this.ceilingZoneOriginalMaterials.clear();
  }

  /** 场景里真实存在的吊顶分区（按 objectId 去重，含 persistent 区）。 */
  private collectCeilingZoneMeshes(): Map<string, THREE.Mesh[]> {
    const byZone = new Map<string, THREE.Mesh[]>();
    this.exportRoot.traverse((object) => {
      const type = object.userData?.type;
      if (type !== 'ceiling_zone' && type !== 'ceiling_zone_solid') return;
      const objectId = String(object.userData?.objectId ?? '');
      if (!objectId.startsWith('ceiling:')) return;
      const zoneId = objectId.slice('ceiling:'.length);
      const list = byZone.get(zoneId) ?? [];
      list.push(object as THREE.Mesh);
      byZone.set(zoneId, list);
    });
    return byZone;
  }

  /**
   * 吊顶分区·状态摘要（对齐 getWallTileInspectionStatus，DEC-2026-10-08-C01）。
   * 图与数必须同时给出：3D 里"看得出有一块吊顶"不等于"量得出多少面积"。
   */
  getCeilingZoneHighlightStatus(): {
    required: boolean;
    ready: boolean;
    active: boolean;
    mode: CeilingZoneColorMode;
    zonesInScene: number;
    unclassifiedZoneIds: string[];
    totalNetAreaM2: number;
    totalExpandedAreaM2: number;
    curtainBoxLinearM: number;
    aluminumBucklePanelCount: number;
    byClass: Record<string, { zones: number; netAreaM2: number; expandedAreaM2: number; linearM: number; panelCount: number }>;
  } {
    const takeoff = this.getCeilingZoneTakeoff();
    const byClass: Record<string, { zones: number; netAreaM2: number; expandedAreaM2: number; linearM: number; panelCount: number }> = {};
    for (const [key, rollup] of Object.entries(takeoff.byClass)) {
      byClass[key] = {
        zones: rollup.zones,
        netAreaM2: rollup.netAreaM2,
        expandedAreaM2: rollup.expandedAreaM2,
        linearM: rollup.linearM,
        panelCount: rollup.panelCount,
      };
    }
    return {
      required: takeoff.zones.length > 0,
      ready: takeoff.zones.length > 0 && takeoff.unclassifiedZoneIds.length === 0,
      active: this.ceilingZoneHighlightActive,
      mode: this.ceilingZoneHighlightMode,
      zonesInScene: takeoff.zones.length,
      unclassifiedZoneIds: takeoff.unclassifiedZoneIds,
      totalNetAreaM2: takeoff.totalNetAreaM2,
      totalExpandedAreaM2: takeoff.totalExpandedAreaM2,
      curtainBoxLinearM: takeoff.curtainBoxLinearM,
      aluminumBucklePanelCount: takeoff.aluminumBucklePanelCount,
      byClass,
    };
  }

  /**
   * 吊顶分区·逐区明细 + 算量（与 shared/ceiling-takeoff.ts 同口径，数据源是场景里的
   * `userData.ceiling` 声明 blob——浏览器不直读 config/model/envelope/ceiling.yaml）。
   */
  inspectCeilingZones(): {
    takeoff: CeilingTakeoff;
    zones: Array<{
      id: string; objectId: string; room: string; roomName: string;
      trade: CeilingTradeClass | null; type: string; thickness: number; bottomY: number;
      netAreaM2: number; expandedAreaM2: number; perimeterM: number; longSideM: number;
      panelCount?: number; color: string; meshCount: number;
    }>;
    sceneZoneIds: string[];
  } {
    const byZone = this.collectCeilingZoneMeshes();
    const zones: CeilingZone[] = [];
    for (const [zoneId] of byZone) {
      const sample = byZone.get(zoneId)![0];
      const ceiling = (sample.userData?.ceiling ?? {}) as Partial<CeilingZone> & { room?: string };
      zones.push({
        id: zoneId,
        room: String(ceiling.room ?? sample.userData?.roomId ?? ''),
        type: String(ceiling.type ?? 'drop'),
        thickness: ceiling.thickness,
        area: ceiling.area,
        corner_radius: ceiling.corner_radius,
        corner_radii: ceiling.corner_radii,
        concave_fillets: ceiling.concave_fillets,
        buckle_panel: ceiling.buckle_panel,
        trade: ceiling.trade,
      } as CeilingZone);
    }
    const takeoff = computeCeilingTakeoff(
      zones,
      Object.values(this.rooms).map((room) => ({ id: room.id, height: room.height })),
    );
    const measured = new Map(takeoff.zones.map((zone) => [zone.id, zone]));
    return {
      takeoff,
      sceneZoneIds: [...byZone.keys()].sort(),
      zones: zones.map((zone) => {
        const entry = measured.get(zone.id);
        const roomName = this.rooms[zone.room]?.name ?? zone.room;
        return {
          id: zone.id,
          objectId: `ceiling:${zone.id}`,
          room: zone.room,
          roomName,
          trade: entry?.trade ?? null,
          type: zone.type,
          thickness: entry?.thickness ?? zone.thickness ?? 0,
          bottomY: entry?.bottomY ?? 0,
          netAreaM2: entry?.netAreaM2 ?? 0,
          expandedAreaM2: entry?.expandedAreaM2 ?? 0,
          perimeterM: entry?.perimeterM ?? 0,
          longSideM: entry?.longSideM ?? 0,
          panelCount: entry?.panelCount,
          color: ceilingZoneColor(zone.id, entry?.trade ?? null, this.ceilingZoneHighlightMode),
          meshCount: byZone.get(zone.id)?.length ?? 0,
        };
      }).sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  /** 算量口径直接复用：图例面板的数字与预算/CLI 出自同一个函数。 */
  getCeilingZoneTakeoff(): CeilingTakeoff {
    return this.inspectCeilingZones().takeoff;
  }

  /** 当前隔离的分区 id（null = 无隔离）；图例面板回显用。 */
  getCeilingZoneSolo(): string | null {
    return this.ceilingZoneSoloId;
  }

  // ─── 构件级工程状态叠加层（DEC-2026-10-09-E01）────────────────────────────
  // 完全对称于吊顶分区高亮：快照-还原不写死默认值、solo 隔离、状态摘要在 HouseScene 里算。
  // 唯一结构差异是合批 split（见文件顶部 BATCHED_ELEMENT_KINDS 注释）：electrical/plumbing
  // 无法逐件上色，改走独立标记层。

  /**
   * 注入服务端 /api/element-state 的 states[]。**只存数据，不碰任何材质/可见性**——
   * 这是「默认关闭 = 视觉零变化」铁律的第一道保证：App fetch 到就调用，用户不点开关前场景不动。
   * 高亮已激活时才重放（场景重建后 App 重新拉取数据的路径）。
   */
  setElementStates(states: ElementStateLike[]): void {
    this.elementStateStates = Array.isArray(states) ? states.slice() : [];
    this.elementStateById = new Map(this.elementStateStates.map((state) => [state.id, state]));
    if (this.elementStateHighlightActive) this.applyElementStateColors();
  }

  /** 打开/关闭「构件状态高亮」。关闭即按快照还原 + 移除标记层，视觉回到注入前。 */
  setElementStateHighlightVisible(visible: boolean): void {
    if (!visible) {
      this.restoreElementStateMaterials();
      this.elementStateSoloTarget = null;
    }
    this.elementStateHighlightActive = visible;
    if (visible) this.applyElementStateColors();
    this.requestRender();
  }

  /**
   * solo 一个 **status** 或一个 **构件 id**：命中的满色，其余压暗；传 null 取消。
   * 两种语义共用一个入口（isElementStatus 判别），面板与 InfoPanel 都能调。
   */
  setElementStateSolo(target: string | null): void {
    this.elementStateSoloTarget = target;
    if (this.elementStateHighlightActive) {
      if (target === null) {
        // 取消隔离时清掉上一轮压暗，重新按配色铺一遍
        this.restoreElementStateMaterials();
        this.applyElementStateColors();
      } else {
        this.applyElementStateColors();
      }
    }
    this.requestRender();
  }

  /** 当前 solo 目标（null = 无隔离）；面板回显用。 */
  getElementStateSolo(): string | null {
    return this.elementStateSoloTarget;
  }

  /** 一个状态记录是否是当前 solo 的「高亮对象」。无 solo 时一律算高亮（不压暗）。 */
  private isElementStateSoloTarget(state: ElementStateLike): boolean {
    const target = this.elementStateSoloTarget;
    if (target === null) return true;
    if (isElementStatus(target)) return state.status === target;
    return state.id === target;
  }

  /**
   * 给场景里的构件上状态色。两条路：
   *  ① 非合批（吊顶分区/家具/墙/地/ceiling:ac_*）：traverse exportRoot，按 userData.objectId
   *     命中状态表，材质快照后上色（与 applyCeilingZoneColors 同手法，快照多存 renderOrder/visible）。
   *  ② 合批（electrical/plumbing）：交给 applyElementStateMarkers 放独立标记层。
   * 所有局部 Map/常量先声明再使用（铁律：不得先用后声明）。
   */
  private applyElementStateColors(): void {
    const direct = new Map<string, ElementStateLike>();
    const batched = new Map<string, ElementStateLike>();
    for (const state of this.elementStateStates) {
      if (BATCHED_ELEMENT_KINDS.has(state.kind)) batched.set(state.id, state);
      else direct.set(state.id, state);
    }
    if (direct.size > 0) {
      this.exportRoot.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const objectId = String(mesh.userData?.objectId ?? '');
        const state = direct.get(objectId)
          ?? (objectId.startsWith('pipe_box:') ? direct.get(pipeBoxStateIdOf(objectId)) : undefined);
        if (!state) return;
        if (Array.isArray(mesh.material)) return; // 多材质 mesh 不逐件上色（罕见；避免 array.clone 崩）
        if (!this.elementStateOriginalMaterials.has(mesh)) {
          // 快照存**原材质引用**（不克隆），随即换上一个克隆体来上色。比吊顶分区的
          // 「克隆快照 + 原地改原材质」更强：① 关闭时还原的是同一个对象，视觉/引用零变化；
          // ② 墙/地等非合批 mesh 可能与别的 mesh 共享材质（TextureManager），原地改会误染他人。
          this.elementStateOriginalMaterials.set(mesh, {
            material: mesh.material as THREE.Material,
            renderOrder: mesh.renderOrder,
            visible: mesh.visible,
          });
          mesh.material = (mesh.material as THREE.Material).clone();
        }
        const soloDim = this.elementStateSoloTarget !== null && !this.isElementStateSoloTarget(state);
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (material instanceof THREE.MeshStandardMaterial) {
          material.color.set(elementStatusColor(state.status));
          material.transparent = true;
          material.opacity = soloDim ? ELEMENT_STATE_SOLO_DIM_OPACITY : ELEMENT_STATE_HIGHLIGHT_OPACITY;
          material.depthTest = false;
          material.depthWrite = false;
          material.needsUpdate = true;
        }
        // 真透视：关深度测试，状态层可穿过墙体家具被看到（与吊顶/贴砖/涂漆检视态同手法）。
        mesh.visible = true;
        mesh.renderOrder = ELEMENT_STATE_RENDER_ORDER;
      });
    }
    this.applyElementStateMarkers(batched);
  }

  /**
   * 合批构件的独立标记层：按点位世界坐标放半径 0.03m 的小球，按 status 上色。
   * 为什么不直接给 BatchedMesh 上色：SceneBatcher 只支持整 scope 上色（updateScopeMaterials），
   * 一改就把 76 个插座全染成同一个 status 色——而它们状态各异。标记层绕开合批，逐点各自上色。
   * 性能：≤164 个球（实际 electrical 107 + plumbing 32 = 139），共享一个 SphereGeometry，
   * 每球一个 MeshBasicMaterial（为 solo 压暗各自调 opacity），关深度测试画在最上层；
   * 只在开启期间存在，关闭即整组移除并 dispose。
   */
  private applyElementStateMarkers(batched: Map<string, ElementStateLike>): void {
    this.clearElementStateMarkers();
    if (batched.size === 0) return;
    const positions = this.collectBatchedElementPositions();
    const group = new THREE.Group();
    group.name = 'ELEMENT_STATE_MARKERS';
    const geometry = new THREE.SphereGeometry(ELEMENT_STATE_MARKER_RADIUS, 10, 8);
    for (const state of batched.values()) {
      const position = positions.get(state.id);
      if (!position) continue; // 申报了但场景里没落图——不造幽灵标记
      const soloDim = this.elementStateSoloTarget !== null && !this.isElementStateSoloTarget(state);
      const material = new THREE.MeshBasicMaterial({
        color: elementStatusColor(state.status),
        transparent: soloDim,
        opacity: soloDim ? ELEMENT_STATE_SOLO_DIM_OPACITY : 1,
        depthTest: false,
        depthWrite: false,
      });
      const marker = new THREE.Mesh(geometry, material);
      marker.position.copy(position);
      marker.userData = { elementStateId: state.id, elementStateStatus: state.status };
      marker.renderOrder = ELEMENT_STATE_MARKER_RENDER_ORDER;
      group.add(marker);
    }
    this.elementStateMarkerGeometry = geometry;
    this.elementStateMarkerGroup = group;
    this.scene.add(group);
  }

  /** 合批点位的世界坐标索引：合批后零件 mesh 被 SceneBatcher 摘下暂存，但 unit 组本身仍在场景里
   * （只摘零件不摘组），且 model.position 就是点位 x/z/height——读组的世界坐标即可。 */
  private collectBatchedElementPositions(): Map<string, THREE.Vector3> {
    const positions = new Map<string, THREE.Vector3>();
    const world = new THREE.Vector3();
    this.scene.traverse((object) => {
      const objectId = String(object.userData?.objectId ?? '');
      if (!objectId || positions.has(objectId)) return;
      const kind = objectId.slice(0, objectId.indexOf(':'));
      if (!BATCHED_ELEMENT_KINDS.has(kind)) return;
      // 一律取子树包围盒中心：一部分构件（吊灯/轨道灯/壁灯）的模型组 position 是原点、
      // 偏移全在子 mesh 上，直接取组坐标会把标记拍到 (0,0,0)；而 (0,0,0) 在本户型是合法
      // 坐标（西北角），不能用「是否原点」判退化。空盒（理论上不该发生）才回落到组坐标。
      const box = new THREE.Box3().setFromObject(object);
      if (!box.isEmpty()) {
        positions.set(objectId, box.getCenter(new THREE.Vector3()));
        return;
      }
      object.getWorldPosition(world);
      positions.set(objectId, world.clone());
    });
    return positions;
  }

  /** 移除并 dispose 标记层（含每球材质与共享几何）；整组从场景摘掉，关闭后零残留。 */
  private clearElementStateMarkers(): void {
    if (this.elementStateMarkerGroup) {
      this.elementStateMarkerGroup.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const material = mesh.material as THREE.Material | undefined;
        material?.dispose?.();
      });
      this.elementStateMarkerGroup.parent?.remove(this.elementStateMarkerGroup);
      this.elementStateMarkerGroup = null;
    }
    this.elementStateMarkerGeometry?.dispose();
    this.elementStateMarkerGeometry = null;
  }

  /** 关闭高亮时按快照还原（材质/visible/renderOrder 全还原，不写死默认值）+ 移除标记层。 */
  private restoreElementStateMaterials(): void {
    for (const [mesh, snapshot] of this.elementStateOriginalMaterials) {
      const highlight = mesh.material;
      // 还原的是快照里存的**同一个原材质对象**——视觉与引用都回到注入前（铁律：零变化）。
      mesh.material = snapshot.material;
      mesh.renderOrder = snapshot.renderOrder;
      mesh.visible = snapshot.visible;
      // 归还高亮期换上的克隆体（原材质可能被别处共享，绝不能 dispose 它）。
      if (highlight !== snapshot.material && !Array.isArray(highlight)) highlight.dispose?.();
    }
    this.elementStateOriginalMaterials.clear();
    this.clearElementStateMarkers();
  }

  /** 场景里出现过的 objectId 集合（含合批后存活的 unit 组）；用于 inScene 判定。 */
  private collectSceneElementIds(): Set<string> {
    const ids = new Set<string>();
    this.scene.traverse((object) => {
      const objectId = String(object.userData?.objectId ?? '');
      if (objectId) ids.add(objectId);
    });
    return ids;
  }

  /**
   * 状态叠加层·聚合（喂 ElementStatePanel）。图与数同源：面板不另行抓数，
   * 全部来自注入的 states + 场景里真实落位的 id。遍历场景判 inScene，只在开面板时跑一次。
   */
  inspectElementStates(): {
    summary: { total: number; byStatus: Record<string, number>; byKind: Record<string, number> };
    byStatus: Array<{ status: ElementStatus; count: number }>;
    byKind: Array<{ kind: string; count: number }>;
    elements: Array<ElementStateLike & { batched: boolean; inScene: boolean }>;
  } {
    const byStatus: Record<string, number> = {};
    const byKind: Record<string, number> = {};
    for (const state of this.elementStateStates) {
      byStatus[state.status] = (byStatus[state.status] ?? 0) + 1;
      byKind[state.kind] = (byKind[state.kind] ?? 0) + 1;
    }
    const sceneIds = this.collectSceneElementIds();
    const elements = this.elementStateStates.map((state) => ({
      ...state,
      batched: BATCHED_ELEMENT_KINDS.has(state.kind),
      inScene: sceneIds.has(state.id),
    }));
    return {
      summary: { total: this.elementStateStates.length, byStatus, byKind },
      byStatus: ELEMENT_STATUS_ORDER.map((status) => ({ status, count: byStatus[status] ?? 0 })),
      byKind: Object.keys(byKind).sort().map((kind) => ({ kind, count: byKind[kind] })),
      elements,
    };
  }

  /**
   * 状态叠加层·状态摘要（对齐 getCeilingZoneHighlightStatus 的返回形状）。
   * 按钮据此显示「可用/不可用」，开启 toast 播报数字。
   */
  getElementStateHighlightStatus(): {
    required: boolean;
    ready: boolean;
    active: boolean;
    total: number;
    byStatus: Record<string, number>;
    byKind: Record<string, number>;
    undeclared: number;
    conflicted: number;
    pending: number;
    solo: string | null;
    unmatchedIds: string[];
  } {
    const { summary, elements } = this.inspectElementStates();
    const unmatchedIds = elements.filter((element) => !element.inScene).map((element) => element.id);
    return {
      required: summary.total > 0,
      ready: summary.total > 0 && elements.some((element) => element.inScene),
      active: this.elementStateHighlightActive,
      total: summary.total,
      byStatus: summary.byStatus,
      byKind: summary.byKind,
      undeclared: summary.byStatus.undeclared ?? 0,
      conflicted: summary.byStatus.conflicted ?? 0,
      pending: summary.byStatus.pending ?? 0,
      solo: this.elementStateSoloTarget,
      unmatchedIds,
    };
  }

  /** 按 objectId 取一条状态记录（InfoPanel 通用渲染用）；无则 undefined。 */
  getElementState(objectId: string): ElementStateLike | undefined {
    return this.elementStateById.get(objectId);
  }

  /**
   * 分区算量缓存：hover 每帧都会构造 target，不能每次重算 traverse + shoelace。
   * 只在 buildFromCatalog 重建时失效。
   */
  private ceilingZoneInfoCache: Map<string, { netAreaM2: number; expandedAreaM2: number; panelCount?: number; trade: CeilingTradeClass | null }> | null = null;

  private ceilingZoneInfo(): Map<string, { netAreaM2: number; expandedAreaM2: number; panelCount?: number; trade: CeilingTradeClass | null }> {
    if (!this.ceilingZoneInfoCache) {
      const { zones } = this.inspectCeilingZones();
      this.ceilingZoneInfoCache = new Map(zones.map((zone) => [zone.id, {
        netAreaM2: zone.netAreaM2,
        expandedAreaM2: zone.expandedAreaM2,
        panelCount: zone.panelCount,
        trade: zone.trade,
      }]));
    }
    return this.ceilingZoneInfoCache;
  }

  private objectDisplayName(objectId: string, type: string, roomId?: string, fixtureType?: string, wallSide?: WallSide): string {
    const room = roomId ? this.rooms[roomId] : undefined;
    const roomName = room?.name ?? '';
    const typeLabel: Record<string, string> = {
      floor: '地面',
      wall: '墙面',
      ceiling: '顶面',
      ceiling_zone_solid: '吊顶',
      demolition_region: '拆改 · 拆除',
      renovation_region: '拆改 · 改造/找平',
      new_partition_region: '拆改 · 新砌',
      door: '门',
      window: '窗',
      hvac_indoor: '空调内机',
      hvac_outdoor: '空调外机',
      platform: '平台',
      shower_screen: '淋浴玻璃隔断',
      multi_panel_sliding_door_run: '三联动淋浴推拉门',
      hvac_condensate_candidate: 'HVAC · 冷凝水候选接入点 · 待确认',
    };
    if (type === 'hvac_condensate_candidate') return `${typeLabel[type]} + ${objectId.slice(objectId.lastIndexOf(':') + 1)}`;
    const dirLabel: Record<string, string> = {
      north: '北',
      south: '南',
      west: '西',
      east: '东',
    };

    // 平台点选名字按 roomId 找（北平台等其余构件与西设备平台各有名字；
    // 只读 this.platform 会把北平台也叫成西设备平台）。
    if (type === 'platform') {
      if (roomId && room?.name) return room.name;
      if (this.platform) return this.platform.name;
    }

    const fixtureLabel: Record<string, string> = {
      socket: '插座',
      switch: '开关',
      switch_2way: '开关',
      ac_controller: '线控器',
      junction_box: '接线盒',
      network: '网口',
      usb: 'USB',
      floor_socket: '地插',
      strong_panel: '强电箱',
      weak_panel: '弱电箱',
      faucet: '水龙头',
      faucet_outdoor: '户外水龙头',
      toilet: '马桶',
      shower: '淋浴',
      drain: '地漏',
      water_supply: '入户阀件锚点',
      pump_reserve: '增压泵预留位',
      washer: '洗衣机给排水',
      ceiling_light: '吸顶灯',
      pendant: '吊灯',
      dome: '吸顶灯',
      downlight: '筒灯',
      track_light: '轨道灯',
      wall_lamp: '壁灯',
      led_strip: '灯带',
    };
    if (objectId.startsWith('electrical:')) {
      const label = fixtureLabel[fixtureType ?? ''] ?? '电气';
      const sideLabel = wallSide ? ` · ${roomId === 'kitchen' && wallSide === 'west' ? '厨房侧' : roomId === 'entry_garden' && wallSide === 'east' ? '入户花园侧' : wallSide === 'east' ? '东侧' : wallSide === 'west' ? '西侧' : wallSide === 'north' ? '北侧' : '南侧'}` : '';
      return roomName ? `${roomName} · ${label}${sideLabel}` : `${label}${sideLabel}`;
    }
    if (objectId.startsWith('plumbing:')) {
      const pointName = objectId.slice('plumbing:'.length);
      const label = fixtureLabel[fixtureType ?? ''] ?? '给排水';
      const sideLabel = wallSide ? ` · ${roomId === 'kitchen' && wallSide === 'west' ? '厨房侧' : roomId === 'entry_garden' && wallSide === 'east' ? '入户花园侧' : wallSide === 'east' ? '东侧' : wallSide === 'west' ? '西侧' : wallSide === 'north' ? '北侧' : '南侧'}` : '';
      return roomName ? `${roomName} · ${label} · ${pointName}${sideLabel}` : `${label} · ${pointName}${sideLabel}`;
    }
    if (type === 'wall' && objectId.startsWith('wall:')) {
      const parts = objectId.split(':');
      const dir = parts[2];
      const direction = dir && dirLabel[dir];
      if (direction) {
        return roomName ? `${roomName}${direction}墙` : objectId;
      }
    }

    if (type === 'furniture') {
      // 下标 ID 取类型段；稳定 ID（如 gbath.vanity）本身即对象名，直接显示。
      const furnitureType = objectId.startsWith('furniture:') ? (objectId.split(':')[2] ?? '') : objectId;
      return roomName ? `${roomName} · 家具 · ${furnitureType}` : `家具 · ${furnitureType}`;
    }
    const label = typeLabel[type] ?? type;
    if (roomName) return `${roomName}${label}`;
    return objectId;
  }

  private targetFromIntersects(
    intersects: Array<{ object: THREE.Object3D }>,
    hoverableOnly: boolean,
  ): HoverTarget | null {
    // 【B1 修复】构件状态标记层优先认领指针命中。
    // 标记是画在最上层的诊断层（depthTest=false + renderOrder=ELEMENT_STATE_MARKER_RENDER_ORDER=200），
    // 用户视觉上点它就该读到它本身；但 raycast 按**真实几何距离**排序，而标记 userData 没有
    // objectId/roomId，会被下方 `if (!data?.objectId && !data?.roomId) continue;` 守卫直接跳过、
    // 且常排在真实构件之后——于是点一个灰色待定球弹出背后风管信息（误导，见缺陷 B1）。
    // 故先单独扫一遍 intersects：命中任一标记（userData.elementStateId 存在）就用它构造 HoverTarget，
    // **显式优先**于下方一切距离/类别优先级排序——诊断层的视觉优先级在此覆盖 raycast 的几何排序。
    const markerTarget = this.markerTargetFromIntersects(intersects);
    if (markerTarget) return markerTarget;

    let best: { target: HoverTarget; priority: number } | null = null;
    for (const hit of intersects) {
      let object: THREE.Object3D | null = hit.object;
      let data: Record<string, unknown> | undefined;
      // BatchedMesh 合批：raycast 返回 batchId，从批次映射取回源 userData（不走父链）
      const batchUserData = object.userData?.isSceneBatch
        ? (object.userData.batchUserData as Map<number, Record<string, unknown>> | undefined)
        : undefined;
      if (batchUserData) {
        data = batchUserData.get((hit as { batchId?: number }).batchId ?? -1);
      } else {
        while (object && !object.userData?.objectId && !object.userData?.roomId) {
          object = object.parent;
        }
        data = object?.userData;
      }
      if (hoverableOnly && data?.hoverable === false) continue;
      if (!data?.objectId && !data?.roomId) continue;

      const id = (data.objectId as string) ?? (data.roomId as string);
      const type = (data.type as string) ?? (data.part as string) ?? 'room';
      const room = data.roomId as string | undefined;
      const name = this.objectDisplayName(id, type, room, data.fixtureType as string | undefined, data.wallSide as WallSide | undefined);
      const target: HoverTarget = {
        objectId: id,
        name,
        type,
        room,
        // 挂上构件工程状态记录（用 objectId 查表）；InfoPanel 据此通用渲染，不按类别加分支。
        elementState: this.elementStateById.get(id),
        curtainId: data.curtainId as string | undefined,
        curtainKind: data.curtainId ? this.curtainRegistry.get(data.curtainId as string)?.kind : undefined,
        layer: data.layer as HoverTarget['layer'],
        mep: type === 'mep_coordination_route' || type.startsWith('hvac_') || type === 'hvac_reference_constraint' ? {
          routeId: data.routeId as string | undefined, status: data.status as string | undefined,
          sourceStatus: data.source_status as string | undefined, constructionStatus: data.construction_status as string | undefined,
          from: data.endpointMeta ? (data.endpointMeta as { from?: { ref?: unknown } }).from?.ref : undefined,
          to: data.endpointMeta ? (data.endpointMeta as { to?: { ref?: unknown } }).to?.ref : undefined,
          points: data.points as Array<{ x: number; y?: number; z: number }> | undefined,
          reason: data.reason as string | undefined, label: data.label as string | undefined,
          receiverStatus: data.receiverStatus as 'unverified_candidate' | undefined,
          dimensions: { diameter: data.diameter as number | undefined, width: data.width as number | undefined, depth: data.depth as number | undefined },
          lintLevel: data.lintLevel as string | undefined, lintCodes: data.lintCodes as string[] | undefined, lintWarnings: data.lintWarnings as string[] | undefined,
          notForConstruction: Boolean(data.notForConstruction ?? data.not_for_construction), source: data.source as string | undefined,
          range: data.range as { x1: number; x2: number; z1: number; z2: number } | undefined,
          height: data.height as number | undefined, uncertainty: data.uncertainty as string | undefined,
          risk: data.risk as string | undefined, surveyConfirmation: data.surveyConfirmation as string | undefined,
        } : undefined,
        infrastructure: type === 'electrical' || type === 'plumbing' ? {
          fixtureType: data.fixtureType as string | undefined, height: data.height as number | undefined,
          mountHeight: data.mount_height as number | undefined, bodyHeight: data.body_height as number | undefined,
          wallSide: data.wallSide as string | undefined,
        } : undefined,
        electricalTopology: type.startsWith('electrical_topology_') ? {
          circuitIds: data.circuitId ? [String(data.circuitId)] : (data.circuitIds as string[] | undefined) ?? [],
          controlIds: Array.isArray(data.controlIds) ? data.controlIds.filter((id): id is string => typeof id === 'string') : [],
          notes: [data.note, ...(Array.isArray(data.notes) ? data.notes : []), data.notForConstruction ? '仅表示面板—回路—点位归属，不表示施工路径' : ''].filter((note): note is string => typeof note === 'string' && note.length > 0),
          panelId: data.panelId as string | undefined,
          memberPointIds: data.memberPointIds as string[] | undefined,
          memberPointId: data.memberPointId as string | undefined,
          purpose: data.purpose as string | undefined,
          status: data.status as string | undefined,
          pendingParameters: data.pendingParameters as string[] | undefined,
          controlsIncomplete: data.controlsIncomplete === true,
          controlsPending: data.controlsPending === true,
          representation: data.representation as string | undefined,
          relation: data.relation as string | undefined,
          notForConstruction: Boolean(data.notForConstruction ?? data.not_for_construction),
        } : undefined,
        ceiling: type === 'ceiling_zone' || type === 'ceiling_zone_solid'
          ? (() => {
              const blob = (data.ceiling ?? {}) as Record<string, unknown>;
              const zoneId = String(data.objectId ?? '').replace(/^ceiling:/, '');
              // 挂上分区算量（hover 就看得到净面积/展开面积/板块数），图数同源
              const info = zoneId ? this.ceilingZoneInfo().get(zoneId) : undefined;
              return (info ? { ...blob, ...info } : blob) as Record<string, unknown>;
            })()
          : undefined,
      };
      const isMepRouteTarget = type === 'mep_coordination_route';
      const isElectricalTopologyTarget = type.startsWith('electrical_topology_');
      const isHvacTarget = type === 'hvac_equipment'
        || type === 'hvac_terminal'
        || type === 'hvac_condensate_candidate'
        || type === 'hvac_reference_constraint'
        || type.startsWith('hvac_');
      const isInfrastructureTarget = type === 'electrical'
        || type === 'plumbing'
        || type === 'lighting_fixture';
      const isCeilingTarget = type === 'ceiling_zone_solid'
        || (type === 'annotation' && data.category === 'ceiling');
      const priority = this.mepOverviewState
        ? isMepRouteTarget
          ? 0
          : isElectricalTopologyTarget
            ? 1
            : isHvacTarget
              ? 2
              : isInfrastructureTarget
                ? 3
                : isCeilingTarget
                  ? 4
                  : 5
        : type === 'lighting_fixture'
          ? 0
          : isCeilingTarget
            ? 2
            : 1;
      if (!best || priority < best.priority) best = { target, priority };
      if (best.priority === 0) break;
    }
    return best?.target ?? null;
  }

  /**
   * B1 修复·标记优先：从 intersects 里挑出第一个「构件状态标记」命中并构造 HoverTarget。
   * 判据：hit.object.userData.elementStateId 存在（标记层见 applyElementStateMarkers，其 userData
   * 只有 { elementStateId, elementStateStatus }，没有 objectId/roomId）。
   * 用 elementStateId 作 objectId，并查 elementStateById 挂 elementState：InfoPanel 的标题、
   * 电气回路归属（按 electrical: 前缀取 pointId）都按真实点位走，工程状态节由 elementState 驱动。
   * 为何不用既有 objectId 顺序逻辑：那按真实几何距离排序，标记没有 objectId 会被守卫跳过、
   * 又排在真实构件之后——修不了「距离排序」这条（缺陷 B1 第 2 条机理），必须显式优先。
   * 查不到状态记录（标记在、表里没有）时跳过该命中、交回既有逻辑，不臆造读数。
   */
  private markerTargetFromIntersects(
    intersects: Array<{ object: THREE.Object3D }>,
  ): HoverTarget | null {
    for (const hit of intersects) {
      const elementStateId = hit.object?.userData?.elementStateId as string | undefined;
      if (!elementStateId) continue;
      const elementState = this.elementStateById.get(elementStateId);
      if (!elementState) continue;
      return {
        objectId: elementStateId,
        name: this.objectDisplayName(elementStateId, elementState.kind, elementState.room),
        type: elementState.kind,
        room: elementState.room,
        elementState,
      };
    }
    return null;
  }

  raycastFromScreenCenter(options?: { hoverableOnly?: boolean }): HoverTarget | null {
    const { hoverableOnly = false } = options ?? {};
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.activeCamera);
    return this.targetFromIntersects(this.pickIntersects(), hoverableOnly);
  }

  /**
   * 拾取用求交：原始求交后按「指着什么就是什么」过滤（可见链路 + 遮挡剔除，口径见
   * pick-visibility.ts）再交给类别优先级。默认视图里指着实心吊顶读到的是吊顶，不是腔里的
   * 空调内机/管线；协调层/机电总览把吊顶降成半透明后，腔内构件照常可拾取。
   */
  private pickIntersects(): THREE.Intersection[] {
    return filterPickHits(this.raycaster.intersectObjects(this.scene.children, true), this.raycaster.ray);
  }

  getVisibleObjects(): string[] {
    return [
      ...Object.keys(this.rooms),
      ...this.getTopicObjectIds(),
      'platform_boundary',
    ];
  }

  getSelectedObjects(): string[] {
    // future: raycast selection
    return [];
  }

  getTopicObjectIds(): string[] {
    const ids: string[] = [];
    this.topicGroup.traverse((obj) => {
      if (obj.userData?.objectId) ids.push(obj.userData.objectId as string);
    });
    return ids;
  }

  private onResize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.topDownView.setAspect(this.camera.aspect);
    this.renderer.setSize(width, height, false);
    this.postPipeline?.setSize(width, height, this.renderer.getPixelRatio());
    this.requestRender();
  }

  raycastRoomAtPointer(): string | null {
    this.raycaster.setFromCamera(this.lastPointer, this.activeCamera);
    const intersects = this.raycaster.intersectObjects(this.scene.children, true);
    const hits = intersects.map((hit) => ({
      roomId: hit.object.userData?.roomId as string | undefined,
      type: hit.object.userData?.type as string | undefined,
    }));
    return pickRoomIdFromHits(hits);
  }

  getRoomIdAt(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.activeCamera);
    const intersects = this.raycaster.intersectObjects(this.scene.children, true);
    return pickRoomIdFromHits(intersects.map((hit) => ({
      roomId: hit.object.userData?.roomId as string | undefined,
      type: hit.object.userData?.type as string | undefined,
    })));
  }

  private onPointerDown(event: PointerEvent) {
    this.pickAt(event.clientX, event.clientY);
  }

  /** tap 手势的拾取：raycast 场景并回调 onClickCallback。 */
  private pickAt(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.activeCamera);
    const target = this.targetFromIntersects(this.pickIntersects(), false);
    if (target) {
      this.onClickCallback?.(target);
    }
  }

  private lastRenderTime = performance.now();

  updateCameras(): void {
    this.syncPlanCutMaterials();
    const now = performance.now();
    const deltaTime = now - this.lastRenderTime;
    this.lastRenderTime = now;
    let controlsChanged = false;
    if ((this._mode === 'orbit' || this.topDownView.isOrthographicActive()) && !this.cameraAnimator.isAnimating()) {
      controlsChanged = this.controls.update();
    }
    this.cameraAnimator.update(deltaTime);
    this.syncCameraMotionState(controlsChanged);
  }

  /** 第一人称移动/转向由 App 每帧上报；与轨道阻尼、相机动画汇成同一个运动态。 */
  setExternalCameraMotion(active: boolean): void {
    if (this.externalCameraMotion === active) return;
    this.externalCameraMotion = active;
    this.syncCameraMotionState(false);
  }

  private syncCameraMotionState(controlsChanged: boolean): void {
    const active = this.orbitInteracting
      || controlsChanged
      || this.cameraAnimator.isAnimating()
      || this.externalCameraMotion;
    if (active === this.cameraMotionActive) return;
    this.cameraMotionActive = active;
    this.applyAmbientOcclusion();
  }

  getRenderQuality(): 'enhanced' | 'plain' {
    return this.renderQuality;
  }

  setRenderQuality(quality: 'enhanced' | 'plain'): void {
    if (this.renderQuality === quality) return;
    this.renderQuality = quality;
    this.requestRender();
  }

  setAmbientOcclusionEnabled(enabled: boolean): void {
    if (this.ambientOcclusionEnabled === enabled) return;
    this.ambientOcclusionEnabled = enabled;
    this.applyAmbientOcclusion();
    this.requestRender();
  }

  isFinishedPresentation(): boolean {
    return this.finishedPresentation.active;
  }

  /**
   * 完成面呈现模式开关（2026-12-25）：开启时强制关 HVAC/MEP/电气回路协调层、
   * 隐藏腔内检视构件、补完成面封板（原顶/平顶整板开孔/百叶背板）、关后期描边；
   * 关闭时逐项恢复开启前状态。只动呈现，不改几何/配置/工程量。
   * 拍摄入口：scripts/render/shots/shoot.mjs --presentation finished。
   */
  setFinishedPresentation(enabled: boolean): void {
    if (enabled === this.finishedPresentation.active) return;
    if (enabled) {
      this.finishedPresentationLayers = {
        hvac: this.hvacRenderer.isCoordinationVisible(),
        mep: this.mepRenderer.group.visible,
        electricalTopology: this.electricalTopologyRenderer.group.visible,
      };
      if (this.finishedPresentationLayers.hvac) this.setHvacCoordinationVisible(false);
      if (this.finishedPresentationLayers.mep) this.setMepCoordinationVisible(false);
      if (this.finishedPresentationLayers.electricalTopology) this.setElectricalTopologyVisible(false);
      const panelUnits: THREE.Object3D[] = [];
      const projection = this.hvacProjection;
      if (projection?.hvac.status === 'implemented') {
        for (const terminal of projection.hvac.diagram.terminals) {
          if (terminal.kind !== 'unit_panel') continue;
          const unit = this.hvacEntityIndex.terminals.get(`hvac:${projection.hvac.planId}:terminal:${terminal.id}`)
            ?? this.exportRoot.getObjectByName(`hvac:${projection.hvac.planId}:terminal:${terminal.id}`);
          if (unit) panelUnits.push(unit);
        }
      }
      this.finishedPresentation.apply({
        scene: this.scene,
        exportRoot: this.exportRoot,
        viewOnlyRoot: this.viewOnlyRoot,
        batcher: this.batcher,
        panelUnits,
        projection,
      });
      this.postPipeline?.setOutlineEnabled?.(false);
    } else {
      this.finishedPresentation.restore(this.batcher);
      this.postPipeline?.setOutlineEnabled?.(true);
      const layers = this.finishedPresentationLayers;
      this.finishedPresentationLayers = undefined;
      if (layers?.hvac) this.setHvacCoordinationVisible(true);
      if (layers?.mep) this.setMepCoordinationVisible(true);
      if (layers?.electricalTopology) this.setElectricalTopologyVisible(true);
    }
    this.requestRender();
  }

  /**
   * 遮蔽的实际生效态 = 用户开关 且 非俯视。俯视是正交 + 1.30 m 剖切：遮蔽用的 G-buffer 是覆盖材质渲染、
   * 不带裁剪平面，剖切处只会出脏边；合流约定俯视只留轮廓线。
   */
  private applyAmbientOcclusion(): void {
    this.postPipeline?.setAoEnabled(this.ambientOcclusionEnabled && !this.isTopDown() && !this.cameraMotionActive);
  }

  private ensurePostPipeline(): RenderPostPipeline {
    if (!this.postPipeline) {
      this.postPipeline = new RenderPostPipeline({
        scene: this.scene,
        camera: this.camera,
        renderer: this.renderer,
        includedRoots: [this.exportRoot],
        includedObjectTypes: ['platform'],
        glassMeshes: () => this.glassMeshes,
      });
      this.applyAmbientOcclusion();
      this.postPipeline.setOutlineEnabled?.(!this.finishedPresentation.active);
    }
    return this.postPipeline;
  }

  renderFrame(): void {
    this.updateCompassLabels();
    // 两条渲染路径都走活动相机：俯视模式是正交相机（任务 B），直渲与后期管线不得各看一台相机。
    if (this.renderQuality === 'enhanced') {
      const pipeline = this.ensurePostPipeline();
      pipeline.setCamera(this.activeCamera);
      pipeline.render();
    } else {
      this.renderer.render(this.scene, this.activeCamera);
    }
  }

  render(): void {
    this.updateCameras();
    this.renderFrame();
  }

  private readonly COMPASS_ANCHORS: Record<'n' | 's' | 'e' | 'w', THREE.Vector3> = {
    n: new THREE.Vector3(7.4, 0.05, -5.0),
    s: new THREE.Vector3(7.4, 0.05, 12.5),
    e: new THREE.Vector3(18.6, 0.05, 3.65),
    w: new THREE.Vector3(-3.0, 0.05, 3.65),
  };

  private readonly compassEls: Partial<Record<'n' | 's' | 'e' | 'w', HTMLElement | null>> = {};

  private initCompassLabels() {
    if (Object.keys(this.compassEls).length > 0) return;
    for (const key of ['n', 's', 'e', 'w'] as const) {
      this.compassEls[key] = document.getElementById(`compass-${key}`);
    }
  }

  private updateCompassLabels() {
    this.initCompassLabels();
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    for (const key of ['n', 's', 'e', 'w'] as const) {
      const el = this.compassEls[key];
      if (!el) continue;
      const anchor = this.COMPASS_ANCHORS[key];
      const projected = anchor.clone().project(this.activeCamera);
      if (projected.z > 1) {
        el.style.opacity = '0';
        continue;
      }
      const x = rect.left + (projected.x + 1) * 0.5 * w;
      const y = rect.top + (1 - projected.y) * 0.5 * h;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.opacity = '0.95';
    }
  }

  getGroundPosition(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(mouse, this.activeCamera);
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const intersection = new THREE.Vector3();
    const hit = raycaster.ray.intersectPlane(floorPlane, intersection);
    if (hit) return { x: intersection.x, z: intersection.z };
    return null;
  }

  showGhost(x: number, z: number, rotation: number, type: string): void {
    this.decorations.showGhost(x, z, rotation, type);
  }

  hideGhost(): void {
    this.decorations.hideGhost();
  }

  updateGhostPosition(x: number, z: number, rotation?: number): void {
    this.decorations.updateGhostPosition(x, z, rotation);
  }

  getGhostPosition(): { x: number; z: number } | null {
    return this.decorations.getGhostPosition();
  }

  dispose(): void {
    window.removeEventListener('resize', this.boundOnWindowResize);
    this.canvasResizeObserver.disconnect();
    this.restorePlanCut();
    this.clearPlanCutOverlay();
    // 高亮层栈：清掉所有未触发定时器——整体销毁中，恢复动作反而可能写进已 dispose 的批次纹理
    this.highlightStack.dispose();
    this.hvacRenderer.dispose();
    this.mepRenderer.dispose();
    this.electricalTopologyRenderer.dispose();
    this.decorations.dispose();
    this.surfaceDetails.dispose();
    this.materials.dispose();
    this.batcher.disposeAll();
    this.envManager.dispose();
    this.postPipeline?.dispose();
    this.renderer.dispose();
  }
}
