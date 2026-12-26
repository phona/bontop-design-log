import * as THREE from 'three';
import { StateSync, type PhaseId } from './state/StateSync.js';
import { HouseScene } from './render/HouseScene.js';
import { SchemePanel } from './ui/SchemePanel.js';
import { InfoPanel } from './ui/InfoPanel.js';
import { OfflineIndicator } from './ui/OfflineIndicator.js';
import { Crosshair } from './ui/Crosshair.js';
import { SensitivitySlider } from './ui/SensitivitySlider.js';
import { HoverTooltip } from './ui/HoverTooltip.js';
import { OverviewMenu } from './ui/OverviewMenu.js';
import { CollisionDetector } from './scene/CollisionDetector.js';
import { FirstPersonController } from './scene/FirstPersonController.js';
import { extractCollisionWalls } from './scene/collision-utils.js';
import { resolveSpawnRoom } from './scene/spawn-utils.js';
import { shouldToggleSeeThrough, shouldInterruptCameraAnimation, shouldToggleInteriorLights } from './scene/mode-key-policy.js';
import { TopicRegistry } from './topics/TopicRegistry.js';
import { AnalysisTools } from './render/analysis/AnalysisTools.js';
import { AnnotationRenderer } from './render/annotations/AnnotationRenderer.js';
import { CommandPalette } from './ui/CommandPalette.js';
import { CommandRegistry, type Command } from './ui/CommandRegistry.js';
import { SurfaceManager } from './ui/SurfaceManager.js';
import { MobileTabBar } from './ui/MobileTabBar.js';
import { isMobileChrome, readCapabilities, subscribeCapabilities, type InputCapabilities } from './ui/input-capability.js';
import { VirtualJoystick } from './scene/VirtualJoystick.js';
import { PointerIntent } from './scene/pointer-intent.js';
import { readViewState, writeViewState, type ApprovalViewPage } from './ui/view-state-store.js';
import { TopDownButton } from './ui/TopDownButton.js';
import { HvacCoordinationButton, type HvacCoordinationButtonState } from './ui/HvacCoordinationButton.js';
import { WallTileButton, type WallTileButtonState } from './ui/WallTileButton.js';
import { PaintButton, type PaintButtonState } from './ui/PaintButton.js';
import { CeilingZoneButton, type CeilingZoneButtonState } from './ui/CeilingZoneButton.js';
import { DemolitionRenovationButton, type DemolitionRenovationButtonState } from './ui/DemolitionRenovationButton.js';
import { CeilingZonePanel } from './render/analysis/CeilingZonePanel.js';
import { ElementStateButton, type ElementStateButtonState } from './ui/ElementStateButton.js';
import { ElementStatePanel } from './render/analysis/ElementStatePanel.js';
import type { ElementStateLike } from './render/analysis/element-state-colors.js';
import { CeilingQuotePanel } from './render/analysis/CeilingQuotePanel.js';
import { CeilingQuoteButton } from './ui/CeilingQuoteButton.js';
import { SchedulePanel } from './ui/SchedulePanel.js';
import { NextActionPanel } from './ui/NextActionPanel.js';
import { ProjectStatusStrip } from './ui/ProjectStatusStrip.js';
import { ScheduleDetailPanel } from './ui/ScheduleDetailPanel.js';
import { FlowChartPanel } from './ui/FlowChartPanel.js';
import { GanttPanel } from './ui/GanttPanel.js';
import { RoleWorkbenchPanel } from './ui/RoleWorkbenchPanel.js';
import { CoordinationCalendarPanel } from './ui/CoordinationCalendarPanel.js';
import { ScheduleSelectionStore, type ScheduleSelection } from './state/schedule-selection.js';
import {
  parseApprovalRoute, getApprovalRoute, setApprovalRoute, navigateApproval, exitApproval,
  invalidateExitPop,
  type ApprovalRoute, type ApprovalSubPage,
} from './state/approval-route.js';
import { buildObjectPackageIndex, resolvePackageScope, sourcePipeBoxIdOf, sourceWallIdOf, type PackageScopeLink, type ProjectScopeInput } from '@shared/package-scope';
import { TRADE_LABEL } from './render/analysis/ceiling-zone-colors.js';
import { FurniturePanel } from './ui/FurniturePanel.js';
import { PlacementPanel } from './ui/PlacementPanel.js';
import { SunlightSystem } from './render/SunlightSystem.js';
import { InteriorLightingSystem } from './render/InteriorLightingSystem.js';
import { SunlightPanel } from './ui/SunlightPanel.js';
import { SunlightButton } from './ui/SunlightButton.js';
import { LightingPreviewPanel, type LightingPreviewRoom, type LightingPreviewState } from './ui/LightingPreviewPanel.js';
import { MaterialPreviewPanel, type MaterialPreviewOption, type MaterialPreviewPanelState, type PreviewSlot } from './ui/MaterialPreviewPanel.js';
import { PreviewWorkbench } from './ui/PreviewWorkbench.js';
import { resolvePreviewAtlas, type MaterialPreviewAtlas } from './data/materialPreviewAtlas.js';
import { GlassFidelityButton } from './ui/GlassFidelityButton.js';
import { Popover } from './ui/Popover.js';
import { LayersPanel, LAYER_KEYS, type LayerDescriptor, type LayerKey } from './ui/LayersPanel.js';

const SUNLIGHT_STORAGE_KEY = 'sunlight-enabled';
import { DaylightHeatmap } from './render/analysis/DaylightHeatmap.js';
import { HumidityOverlay } from './render/analysis/HumidityOverlay.js';
import { HumidityButton } from './ui/HumidityButton.js';
import { renderMepLintBadge } from './ui/MepLintSummary.js';
import { isInHuinanWindow } from '@shared/humidity-model';
import './ui/keybindings.js';
import { parseProjectRenderFactsProjection } from '@shared/project-render-facts-schema';
import { buildHvacBuilderSources } from '@shared/render/HvacBuilder';
import type { CaptureOptions, RoomAuditCaptureOptions, FurnishingsYaml } from '@shared/types';
import type { ProjectApiHouse, ProjectApiResponse, ProjectSnapshotResponse } from '@shared/api-project';
import type { CurrentScheme, CurtainPresentationState, CurtainState, DecisionLogEntry, ProjectRenderFacts, ProjectRenderFactsProjection, Topic, SelectionPatch, ElectricalTopology, ElectricalCircuitPurpose, BudgetSnapshot, MaterialAppearance, MaterialPreviewAtlasConfig } from '@shared/types';
import { endpointSourcesFromFacts, type MepCoordination } from '@shared/mep-hvac-coordination-schema';
import type { PointWallElementInput } from '@shared/point-placement';
import { buildPlacementIndexes } from '@shared/placement-indexes';
import { buildProjectDxf } from '@shared/dxf/project-dxf';
import type { PointCircuitTopologyLike } from '@shared/point-circuits';
import type { MepLintResult } from '@shared/mep-hvac-lint';

const ORBIT_DISTANCE = 15;

interface VisualPreviewSnapshot {
  material: MaterialPreviewPanelState;
  paintPreviewActive: boolean;
  lighting: LightingPreviewState;
  sunlight: { enabled: boolean; month: number; day: number; hour: number };
}

export class App {
  private stateSync: StateSync;
  private houseScene: HouseScene;
  private schemePanel: SchemePanel;
  private infoPanel: InfoPanel;
  private previewWorkbench: PreviewWorkbench;
  private offlineIndicator: OfflineIndicator;
  private crosshair: Crosshair;
  private sensitivitySlider: SensitivitySlider;
  private hoverTooltip: HoverTooltip;
  private overviewMenu: OverviewMenu;
  private topDownButton: TopDownButton | null = null;
  private hvacCoordinationButton: HvacCoordinationButton | null = null;
  private hvacCoordinationState: HvacCoordinationButtonState = 'loading';
  private hvacCoordinationVisible = false;
  // 贴砖检视态：独立子系统，与 HVAC / MEP / 电气回路开关平级且互不引用（DEC-2026-10-07-R08）
  private wallTileButton: WallTileButton | null = null;
  private wallTileState: WallTileButtonState = 'loading';
  private wallTileVisible = false;
  // 涂漆检视态：同样独立，与贴砖/HVAC/MEP/电气回路平级且互不引用
  private paintButton: PaintButton | null = null;
  private paintState: PaintButtonState = 'loading';
  private paintVisible = false;
  private lastBudget: BudgetSnapshot | null = null;
  // 吊顶分区高亮：独立子系统（DEC-2026-10-08-C01），与贴砖/HVAC/MEP 平级且互不引用
  private ceilingZoneButton: CeilingZoneButton | null = null;
  private ceilingZoneState: CeilingZoneButtonState = 'loading';
  private ceilingZoneVisible = false;
  private ceilingZonePanel: CeilingZonePanel | null = null;
  // 拆改检视层：只读投影现有模型声明派生的规格（拆除墙 / 新砌墙 / 找平 / 包管 / 表面剥离 / 门洞回填），
  // 派生只在 shared/render/renovation-inspection.ts 的 deriveRenovationInspectionSpecs；与其它检视层平级。
  private demolitionRenovationButton: DemolitionRenovationButton | null = null;
  private demolitionRenovationState: DemolitionRenovationButtonState = 'loading';
  private demolitionRenovationVisible = false;
  // 吊顶报价面板（DEC-2026-10-08-C03）：与分区高亮平级，纯数据面板，不碰 3D
  private ceilingQuoteButton: CeilingQuoteButton | null = null;
  private ceilingQuotePanel: CeilingQuotePanel | null = null;
  private ceilingQuoteVisible = false;
  // 构件级工程状态高亮（DEC-2026-10-09-E01）：独立子系统，与吊顶/贴砖/HVAC/MEP 平级且互不引用。
  // 数据来自 GET /api/element-state?conflicts=1；服务端未就绪时静默降级为「不可用」。
  private elementStateButton: ElementStateButton | null = null;
  private elementStateState: ElementStateButtonState = 'loading';
  private elementStateVisible = false;
  private elementStatePanel: ElementStatePanel | null = null;
  // 自装交互审批（2026-11-02，设计稿 v2）：进度图/门禁图/next-action/详情四面板
  // 共享 ScheduleSelectionStore 一个选中 ID（可进 URL hash）。与检视态叠加层
  // 平级且互不引用：进度着色不碰 set*InspectionVisible、不共享材质。
  private scheduleSelection: ScheduleSelectionStore | null = null;
  private nextActionPanel: NextActionPanel | null = null;
  // 首屏项目状态条（2026-11-17 UI 视觉刷新）：与 NextActionPanel 同源
  //（GET /api/schedule/state），只读呈现；点整条进审批·下一步。
  private projectStatusStrip: ProjectStatusStrip | null = null;
  private schedulePanel: SchedulePanel | null = null;
  private scheduleDetailPanel: ScheduleDetailPanel | null = null;
  private flowChartPanel: FlowChartPanel | null = null;
  // 动态甘特（2026-11-11 issue #202 S2，设计 §7）：只消费 GET /api/schedule/state
  // 快照的 schedule 键；条点击只写共享选中态，面板没有 onHighlight 钩子、不展开 scope。
  private ganttPanel: GanttPanel | null = null;
  // 角色工作台 / 协调日历（2026-11-11 issue #202 S3，设计 §7）：同样只消费
  // /api/schedule/state 快照（packages / coordination / next_actions / schedule 键），
  // 点项只写共享选中态，无 onHighlight 钩子、不展开 scope（D5）。
  private roleWorkbenchPanel: RoleWorkbenchPanel | null = null;
  private coordinationCalendarPanel: CoordinationCalendarPanel | null = null;
  private approvalView: ApprovalViewPage | null = null;
  /** 上次停留的审批页（关闭再开时回到那里；首次为 next_action）。 */
  private lastApprovalPage: ApprovalViewPage = 'next_action';
  private approvalToggleBtn: HTMLButtonElement | null = null;
  /** 3D 对象 id → 包 id 反查索引（点对象回详情用）；懒建懒缓存。 */
  private objectPackageIndex: Map<string, string[]> | null = null;
  private mepCoordinationVisible = false;
  private mepCoordinationReady = false;
  private mepLintResult: MepLintResult | null = null;
  private electricalTopology: (ElectricalTopology & { lint?: { counts: { circuits: number; uncoveredPoints: number; warnings: number } } }) | null = null;
  private electricalTopologyVisible = false;
  private mepOverviewVisible = false;
  private collision: CollisionDetector;
  private fpController: FirstPersonController;
  /**
   * /api/project 响应缓存（2026-11-09 issue #98 轨道③）：由 shared/api-project.ts 的
   * ProjectApiResponse 声明，不再 any。null = 尚未拉到（start 开头即赋值），
   * 每次使用前按需判空收窄；禁止 as any 绕过。
   */
  private projectData: ProjectApiResponse | null = null;
  /**
   * 定位基准墙全量（#98 Tier 1）：与 projectData 同一次快照下发（StateSync.fetchProjectSnapshot
   * 的 /api/project-snapshot，顶层 walls），与 projectData 分开持有——projectData 就是
   * /api/project 的响应本身，挂上去的字段会被 api-project-scene-contract 断言 4 判为
   * 「响应里不存在」（walls 只在快照响应里，App 只从快照局部量读它，见 start/doLayoutChange/
   * doPhaseChange，不读 projectData.walls）。经 HouseScene.buildFromCatalog 第二参数传入建场；
   * 快照整体失败即抛错、不拿旧墙表配新项目建场。
   * 新鲜性与 projectData 绑定（Codex 一审 blocking）：每次重建项目数据时同布局一并刷新
   * （start / 布局切换 / 阶段切换），回滚时随 projectData 一起恢复；
   * DXF 导出另受 configReloadDegraded 门禁（与 projectHouse 同规则）。
   */
  private anchorWalls: import('@shared/types').WallSegment[] | undefined;
  private phase: PhaseId = 'full';
  private activeLayout = 'model-geometry';
  private phaseReloading = false;
  /**
   * 重建串行化（#98 Tier 1，Codex 二审 blocking）：布局/阶段重建各含两次 await
   * （项目 + 墙表），连续切换会在 await 间交错——旧切换恢复后用新 projectData 配旧
   * 墙表建场，同名墙坐标不同即静默错位。所有重建（布局/阶段）排入同一条 promise 链，
   * 一次只跑一个；每轮用自己的快照（项目 + 墙表配对提交），不重读共享字段。队尾即最终态。
   * （2026-11-15 快照重做：两次 await 已并为一次 /api/project-snapshot 拉取，串行化
   * 保留——它是队尾即最终态的第二道防线；真正防「旧快照后完成」的是下面的快照序号。）
   */
  private rebuildQueue: Promise<void> = Promise.resolve();
  /**
   * 快照序号（#98 Tier 1，Codex 三审 blocking 快照重做）：每次建场拉取（启动/布局/
   * 阶段）先自增取号；提交时把号记进已提交水位。await 回来后只当取号高于已提交水位
   * 才提交——旧快照即使后完成也不覆盖新快照已提交的共享态。rebuildQueue 只串行化
   * 页面切换，拦不住启动与切换的交错（start() 不走队列）；水位是最后一道防线。
   * 注意水位语义：只拦「已有更新的快照提交过」的旧快照；更新的请求若只是在途
   * （未提交），旧快照仍可提交、更新的请求随后覆盖——不丢首建、不留空场景。
   * 丢弃旧快照时静默返回，不报错、不回滚。
   */
  private projectSnapshotSeq = 0;
  private projectSnapshotCommittedSeq = 0;
  private renderFacts?: ProjectRenderFacts;
  private topics: Topic[] = [];
  private rafId?: number;
  private renderQueued = false;
  private disposed = false;
  private lastTime = 0;
  private modeIndicator: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer?: number;
  private compareActive = false;
  private analysisTools: AnalysisTools;
  private compareShowing = false;
  private annotationRenderer?: AnnotationRenderer;
  private annotationGroupVisible = true;
  private commandRegistry = new CommandRegistry();
  private surfaceManager = new SurfaceManager();
  private commandPalette = new CommandPalette();
  private mobileTabBar: MobileTabBar | null = null;
  private viewPopover: Popover | null = null;
  private virtualJoystick: VirtualJoystick | null = null;
  private unsubscribeCapabilities: (() => void) | null = null;
  private capabilities: InputCapabilities = { touchPrimary: false, narrowViewport: false };
  private furniturePanel = new FurniturePanel();
  private furniturePlaceMode: { type: string } | null = null;
  private placementPanel = new PlacementPanel();
  private infrastructurePlaceMode: { category: string; type: string } | null = null;
  private sunlightPanel = new SunlightPanel();
  private sunlightSystem: SunlightSystem | null = null;
  private sunlightEnabled = false;
  private interiorLighting: InteriorLightingSystem | null = null;
  private lightingPreviewPanel: LightingPreviewPanel | null = null;
  private materialPreviewPanel: MaterialPreviewPanel | null = null;
  private materialPreviewAtlases: MaterialPreviewAtlas[] = [];
  private officialScheme: CurrentScheme | null = null;
  private materialPreviewState: MaterialPreviewPanelState | null = null;
  private visualPreviewActive = false;
  private visualPreviewPaintActive = false;
  private visualPreviewSlots: Record<PreviewSlot, VisualPreviewSnapshot | null> = { A: null, B: null };
  private sunlightButton: SunlightButton | null = null;
  private glassFidelityButton: GlassFidelityButton | null = null;
  private daylightHeatmap: DaylightHeatmap | null = null;
  private humidityOverlay: HumidityOverlay | null = null;
  private humidityButton: HumidityButton | null = null;
  // 顶栏收敛（图层抽屉 / 环境 / 告警 / 设置）：只做表现层编排，各检视层 setter 仍平级独立
  private layersPanel: LayersPanel | null = null;
  private envPopover: Popover | null = null;
  private alertsPopover: Popover | null = null;
  private settingsPopover: Popover | null = null;
  private layerComboSuppressed = false;
  private pendingComboRestore: LayerKey[] | null = null;
  private readonly surfaceDismissIntent = new PointerIntent();
  private curtainPresentationState: CurtainPresentationState = { default: 'open', roomOverrides: {}, updatedAt: '' };
  private readonly hvacCoordinationApi = (visible: boolean) => this.setHvacCoordinationVisible(Boolean(visible));
  private readonly materialTextureErrorHandler = (event: Event) => {
    const message = (event as CustomEvent<{ message?: string }>).detail?.message ?? 'unknown texture error';
    this.showToast(`厂家贴图加载失败：${message}`);
  };
  private readyState: 'loading' | 'ready' | 'failed' = 'loading';
  private readyPromise: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: unknown) => void;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.stateSync = new StateSync();
    this.commandPalette.setRegistry(this.commandRegistry);
    this.houseScene = new HouseScene(canvas);
    this.collision = new CollisionDetector();
    this.fpController = new FirstPersonController(this.houseScene.camera, canvas, this.collision);
    this.houseScene.setOnRenderRequested(() => this.requestRender());
    this.fpController.setOnRenderRequested(() => this.requestRender());
    (window as Window & { setHvacCoordinationVisible?: (visible: boolean) => void }).setHvacCoordinationVisible = this.hvacCoordinationApi;
    this.schemePanel = new SchemePanel({
      topicTabs: document.getElementById('topic-tabs')!,
      topicOptions: document.getElementById('topic-options')!,
      schemeName: document.getElementById('scheme-name')!,
      schemeDesc: document.getElementById('scheme-desc')!,
      schemePros: document.getElementById('scheme-pros')!,
      schemeCons: document.getElementById('scheme-cons')!,
      warnings: document.getElementById('warnings')!,
    });
    this.previewWorkbench = new PreviewWorkbench(document.getElementById('right-panel-stack')!);
    this.infoPanel = new InfoPanel({
      onSelectOption: (topicId, optionId, roomId) => {
        void this.handleOptionSelect(topicId, optionId, roomId);
      },
      onCurtainStateChange: (state, roomId) => void this.handleCurtainStateChange(state, roomId),
    });
    this.offlineIndicator = new OfflineIndicator('offline-indicator');
    this.crosshair = new Crosshair();
    this.sensitivitySlider = new SensitivitySlider();
    this.sensitivitySlider.onChange((s) => this.fpController.setSensitivity(s));
    this.fpController.setSensitivity(this.sensitivitySlider.getSensitivity());
    this.hoverTooltip = new HoverTooltip();
    this.analysisTools = new AnalysisTools(
      this.houseScene.scene,
      () => this.houseScene.activeCamera,
      document.getElementById('app')!,
    );
    this.overviewMenu = new OverviewMenu({
      onArchive: (name, reason) => void this.handleArchive(name, reason),
      onRestore: (id) => void this.handleRestore(id),
      onDeleteArchive: (id) => void this.handleDeleteArchive(id),
      onLayoutChange: (layoutName) => void this.handleLayoutChange(layoutName),
      onCompare: (archiveId) => void this.handleCompare(archiveId),
      onClearCompare: () => this.handleClearCompare(),
      onCurtainStateChange: (state) => void this.handleCurtainStateChange(state),
      onPhaseChange: (phase) => void this.handlePhaseChange(phase),
      onOpenApproval: () => this.navigateToApproval('next_action'),
    });
    this.modeIndicator = document.getElementById('mode-indicator') as HTMLDivElement;
    this.toastEl = document.getElementById('pointer-lock-toast') as HTMLDivElement;
    window.addEventListener('material-texture-error', this.materialTextureErrorHandler);

    this.setupFurniturePanel();
    this.setupPlacementPanel();
    this.setupExportDxfButton();
    this.setupTopDownButton();
    this.setupHvacCoordinationButton();
    this.setupMepCoordinationButton();
    this.setupElectricalTopologyButton();
    this.setupWallTileButton();
    this.setupPaintButton();
    this.setupCeilingZoneButton();
    this.setupDemolitionRenovationButton();
    this.setupCeilingQuoteButton();
    this.setupElementStateButton();
    this.setupLayersPanel();
    this.setupToolbarPopovers();
    this.setupSurfaces();
    const mepLintBadge = document.getElementById('mep-lint-badge');
    if (mepLintBadge) renderMepLintBadge(mepLintBadge, this.mepLintResult);
    this.setupDragHandlers();
    this.setupEventHandlers();
    this.setupKeyboard();
    this.setupPointerLockEvents();
    this.setupMeasurementHandlers(canvas);

    this.houseScene.cameraAnimator.setOnComplete((mode) => {
      this.houseScene.setMode(mode);
      if (mode === 'first-person') {
        this.previewWorkbench.setFirstPerson(true);
        this.fpController.syncFromCamera();
        this.crosshair.show();
        this.sensitivitySlider.show();
      } else {
        this.previewWorkbench.setFirstPerson(false);
        this.crosshair.hide();
        this.sensitivitySlider.hide();
        this.hoverTooltip.clear();
      }
      this.syncFirstPersonTouchControls();
      this.updateModeIndicator();
    });
  }

  isReady(): boolean {
    return this.readyState === 'ready';
  }

  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  async start(): Promise<void> {
    this.readyState = 'loading';
    try {
    this.stateSync.setPhase(this.phase);
    // 单次快照（#98 Tier 1，Codex 三审 blocking）：项目与墙表同一次服务端 catalog
    // 载入，不再分两次拉 /api/project + /api/walls。walls 只从快照局部量读——
    // projectData 本身仍是 /api/project 的响应形状，不读 projectData.walls。
    const snapshotSeq = ++this.projectSnapshotSeq;
    const snapshot = await this.stateSync.fetchProjectSnapshot({ phase: this.phase });
    // 旧快照后完成：已有更新的快照提交过时不提交本份，后续初始化读当前共享态
    // （胜出的切换已提交）；更新的请求若只是在途，本份仍提交、随后被覆盖。
    if (snapshotSeq > this.projectSnapshotCommittedSeq) {
      this.projectData = snapshot;
      this.anchorWalls = snapshot.walls;
      this.projectSnapshotCommittedSeq = snapshotSeq;
    }
    // 建场输入取当前共享态（本份快照，或胜出切换已提交的更新快照）。`?? snapshot`
    // 只是类型收窄：水位语义保证旧快照被丢弃时共享态必为已提交的更新快照（非 null），
    // 该分支实际走不到；即使走到也只影响本次建场的局部输入，不改共享态。
    const projectData = this.projectData ?? snapshot;
    // 宽容读取（issue #98）：闭合性失败随 200 下发诊断——显形但不中断建场与预览。
    this.reportPlacementClosureDiagnostics(this.projectData);
    const previewAtlasConfig = this.projectData?.materialPreview?.atlases as MaterialPreviewAtlasConfig[] | undefined;
    this.materialPreviewAtlases = (previewAtlasConfig ?? []).map(resolvePreviewAtlas);
    this.activeLayout = this.projectData?.house?.layoutSource ?? this.activeLayout;
    this.stateSync.setLayout(this.activeLayout);
    this.collision.setWalls(this.extractWalls(this.projectData?.house?.sceneElements));

    // 2026-11-09 修 Codex blocking（PR #122 §2.5-①）：renderFactsProjection 由 /api/project
    // 随项目数据一次下发，且在**响应顶层**（与 topics / materialPreview 平级）——与
    // ProjectData 的声明位置一致（app/src/render/HouseScene.ts:157）。此前它下发在 house 内，
    // 顶层恒 undefined → hvacSources 恒 undefined → SceneBuilder.resolveScenePlacementAnchors
    // 解不出 indoor_master 锚点 → condensate_pipe_ac_outlet / mb_vanity_pvc_wardrobe_entry /
    // mb_vanity_pvc_service_chase 三件冷凝链家具带诊断跳过，页面持续缺件。
    // HouseScene.buildFromCatalog 直接读 projectData.renderFactsProjection 构造 HVAC 源，
    // 四个建场入口因此拿到的都是同一份投影（layout 切换不再漏）。

    await this.houseScene.buildFromCatalog(projectData, this.anchorWalls);
    this.reportPlacementDiagnostics();
    this.annotationRenderer = new AnnotationRenderer(
      this.houseScene.scene,
      () => this.houseScene.activeCamera,
      this.houseScene.getViewOnlyRoot(),
    );
    // 标注层坐标一律走 shared/point-placement.ts 单一解算（issue #98 S1）；
    // mount 挂载点位的宿主索引同源注入（issue #98 S2）。
    await this.refreshInfrastructure();
    this.analysisTools.setFurnitureMeshes(this.houseScene.getFurnitureMeshes());
    this.analysisTools.setRooms(this.projectData?.house?.rooms ?? []);
    this.analysisTools.checkFurnitureCollisions();

    this.topics = new TopicRegistry(this.houseScene).list();
    this.schemePanel.init(this.topics, (topicId: string, optionId: string) => {
      this.finishVisualPreview();
      this.stateSync.updateScheme([{ topic: topicId, optionId }]);
    });
    this.infoPanel.setTopics(this.topics);
    this.overviewMenu.setTopics(this.topics);
    this.overviewMenu.setPhase(this.phase);

    try {
      const layoutsRes = await fetch('/api/layouts');
      const layoutsData = await layoutsRes.json();
      this.overviewMenu.setLayouts(layoutsData.layouts);
      this.overviewMenu.setActiveLayout(this.activeLayout);
    } catch (e) {
      // layouts not critical
    }

    this.stateSync.start();

    const scheme = await this.stateSync.fetchScheme();
    if (scheme) {
      this.applyScheme(scheme);
      this.infoPanel.setScheme(scheme);
      this.overviewMenu.setScheme(scheme);
      this.setupMaterialPreviewPanel(scheme);
    }

    // 呈现状态与决策日志统一走 refreshOverviewData（2026-11-30：删掉此处两个重复端点调用）——
    // 旧写法在这里单独 await getPresentationState()/fetchDecisions()，与 refreshOverviewData
    // 内的同两个端点重复，且任一端点失败都会让 start() 拒绝 → 整页白屏（详见该方法头注）。
    await this.refreshOverviewData();

    this.setupSunlight();
    this.setupLightingPreviewPanel();
    this.setupHumidity();
    this.setupGlassFidelity();
    this.setupRenderQuality();
    this.setupCommandRegistry();
    this.restorePersistedViewState();
    this.updateModeIndicator();
    this.requestRender();
    this.readyState = 'ready';
    this.syncDataReadyChip();
    // 贴砖检视态不依赖 HVAC projection 的就绪时序，只等场景本身加载完成即可用。
    this.setWallTileState('ready');
    // 涂漆检视态同理：只依赖 overlay.yaml 的 paint_region 声明随场景一起建好。
    this.setPaintState('ready');
    // 吊顶分区高亮同样只依赖场景本身：分区声明随 /api/project 的 house.ceilingZones 一起到。
    this.ceilingZonePanel = new CeilingZonePanel(this.houseScene);
    this.setCeilingZoneState('ready');
    // 拆改层只依赖场景元素，场景就绪即可用。
    this.setDemolitionRenovationState('ready');
    // 吊顶报价面板：拉 /api/ceiling/quotes，不进 3D，所以同样只在场景就绪后建
    this.ceilingQuotePanel = new CeilingQuotePanel(() => this.refreshOverviewData());
    // 构件工程状态面板（DEC-2026-10-09-E01）：数据来自 /api/element-state，静默拉取，
    // 不阻塞 ready；服务端没上这个端点就降级成「不可用」，不弹错误刷屏。
    this.elementStatePanel = new ElementStatePanel(this.houseScene);
    void this.loadElementStates();
    // 自装交互审批（2026-11-02）：store 先行，面板构造时注入；3D 高亮回调走
    // highlightApprovalPackage（resolvePackageScope 展开房间/对象 id 集合）。
    // 2026-11-11 issue #202 S3 起共七个审批面板：next_action / schedule / detail / flow /
    // gantt（S2）/ roles / calendar（S3）。
    this.scheduleSelection = new ScheduleSelectionStore();
    this.nextActionPanel = new NextActionPanel(this.scheduleSelection, {
      onOpenOverview: () => this.toggleOverviewMenu(),
    });
    this.projectStatusStrip = new ProjectStatusStrip({
      onOpenApproval: () => this.navigateToApproval('next_action'),
    });
    this.projectStatusStrip.mount();
    this.schedulePanel = new SchedulePanel(this.scheduleSelection, {
      onHighlight: (packageId) => this.viewPackageIn3d(packageId),
    });
    this.scheduleDetailPanel = new ScheduleDetailPanel(this.scheduleSelection, {
      onHighlight: (packageId) => this.viewPackageIn3d(packageId),
    });
    // 依赖流程图（2026-11-02 流程图任务）：包级节点/边/状态，点节点高亮 3D，
    // 点 3D 对象反向标亮节点（多包全标，不静默取首个）。
    this.flowChartPanel = new FlowChartPanel(this.scheduleSelection, {
      onHighlight: (packageId) => this.viewPackageIn3d(packageId),
      onOpenDetail: (packageId) => {
        this.scheduleSelection?.set({packageId, checkId: null});
        this.navigateToApproval('detail');
      },
    });
    // 动态甘特（2026-11-11 issue #202 S2，设计 §7）：构造只注入共享选中 store，
    // 不传 onHighlight——D5 规定定位与 scope 展开的唯一使用者仍是 ScheduleDetailPanel，
    // 本面板条点击只写 selection（#191 退役选择器时零改动）。
    this.ganttPanel = new GanttPanel(this.scheduleSelection);
    // 角色工作台 / 协调日历（2026-11-11 issue #202 S3，设计 §7）：同 D5 口径，只注入
    // 共享选中 store；点项（待办检查/协调条目/冲突行/日历条幅）一律只写 selection。
    this.roleWorkbenchPanel = new RoleWorkbenchPanel(this.scheduleSelection);
    this.coordinationCalendarPanel = new CoordinationCalendarPanel(this.scheduleSelection);
    // 详情页订阅选中态（subscribe 幂等：重复调用先退订再订）；直接打开带
    // #pkg=… 的链接时，restoreFromHash 会把选中写回 store 并触发渲染。
    this.scheduleDetailPanel?.subscribe();
    this.scheduleSelection?.restoreFromHash();
    this.setupApprovalButton();
    // 2026-11-03 路由级：hashchange 监听与页内 tab 接线（只碰 DOM，面板此时
    // 已就绪；boot 的路由应用在下方 start() 尾部）。
    this.setupApprovalRoute();
    this.setupApprovalPageTabs();
    // 2026-11-03 路由级：boot 不再无脑自动开审批页——地址栏说在才在
    // （#pkg=… 深链落 detail / #approval=… 落指定子页）。首访 = 3D 页
    // （画布优先，且不再 hijack 预演工作台——那正是「对象信息被挤没」的链源）。
    // 但「记忆上次所在审批页」的承诺要守：lastApprovalPage 从持久化状态恢复，
    // 点工具栏「审批」仍回上次那个子页（codex 审查 minor：曾随 boot 改造丢失）。
    // 必须放在面板就绪后：applyApprovalRoute 要 show/refresh 面板。
    this.lastApprovalPage = readViewState().approvalView ?? 'next_action';
    this.applyApprovalRoute(parseApprovalRoute(location.hash));
    this.resolveReady();
    } catch (error) {
      this.readyState = 'failed';
      this.syncDataReadyChip();
      this.rejectReady(error);
      throw error;
    }
  }

  async captureFloorPlan(options: CaptureOptions = {}): Promise<string> {
    await this.whenReady();
    return this.houseScene.captureFloorPlan(options);
  }

  async captureRoomAudit(options: RoomAuditCaptureOptions): Promise<string> {
    await this.whenReady();
    return this.houseScene.captureRoomAudit(options);
  }

  inspectMasterBedroomCondensate(): ReturnType<HouseScene['inspectMasterBedroomCondensate']> {
    return this.houseScene.inspectMasterBedroomCondensate();
  }

  private setupGlassFidelity(): void {
    this.glassFidelityButton = new GlassFidelityButton({
      onToggle: () => this.setGlassHighFidelity(!this.houseScene.getGlassHighFidelity()),
      getActive: () => this.houseScene.getGlassHighFidelity(),
    });
  }

  private setGlassHighFidelity(enabled: boolean): void {
    this.houseScene.setGlassHighFidelity(enabled);
    this.glassFidelityButton?.sync();
    this.requestRender();
  }

  private setCeilingXray(enabled: boolean): void {
    this.houseScene.setCeilingXray(enabled);
    this.syncViewPanelOptions();
    this.requestRender();
  }

  private setupRenderQuality(): void {
    const el = document.getElementById('render-quality-btn') as HTMLButtonElement | null;
    if (!el) throw new Error('App: #render-quality-btn element not found in DOM');
    el.addEventListener('click', () => {
      this.setRenderQuality(this.houseScene.getRenderQuality() === 'enhanced' ? 'plain' : 'enhanced');
    });
    this.syncRenderQualityButton();
  }

  private setRenderQuality(quality: 'enhanced' | 'plain'): void {
    this.houseScene.setRenderQuality(quality);
    this.syncRenderQualityButton();
    this.requestRender();
  }

  private syncRenderQualityButton(): void {
    const el = document.getElementById('render-quality-btn') as HTMLButtonElement | null;
    el?.classList.toggle('active', this.houseScene.getRenderQuality() === 'enhanced');
  }

  private setupSunlight(): void {
    const sunlightHost = document.getElementById('sunlight-preview-host');
    if (sunlightHost) this.sunlightPanel.mount(sunlightHost, () => this.previewWorkbench.focusSunlight());
    const env = this.projectData?.environment;
    if (!env) return;

    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(SUNLIGHT_STORAGE_KEY) : null;
    this.sunlightEnabled = stored === '1';
    this.houseScene.getEnvironmentManager().setSunlightEnabled(this.sunlightEnabled);

    const rooms: Array<{ x: number; z: number }> = this.projectData?.house?.rooms ?? [];
    const center = rooms.length > 0
      ? {
          x: rooms.reduce((s, r) => s + r.x, 0) / rooms.length,
          z: rooms.reduce((s, r) => s + r.z, 0) / rooms.length,
        }
      : { x: 7.4, z: 3.65 };

    this.sunlightSystem = new SunlightSystem(
      this.houseScene.scene,
      this.houseScene.getEnvironmentManager(),
      { latitude: env.location.latitude, longitude: env.location.longitude, timezone: env.location.timezone },
      center
    );

    this.sunlightPanel.onHourChange((hour) => {
      this.sunlightSystem?.setHour(hour);
      this.requestRender();
    });
    this.sunlightPanel.onPlayToggle(() => {
      const playing = this.sunlightSystem?.togglePlay() ?? false;
      this.sunlightPanel.setPlaying(playing);
      this.requestRender();
    });
    this.sunlightSystem.setPlayingListener((playing) => this.sunlightPanel.setPlaying(playing));
    this.sunlightSystem.setSolarChangeListener(() => {
      const st = this.houseScene.getEnvironmentManager().getLightingState();
      this.interiorLighting?.syncSolar({ isNight: st.isNight, altitudeDeg: st.altitudeDeg });
      this.syncLightingPreviewPanel();
      this.requestRender();
    });

    this.daylightHeatmap = new DaylightHeatmap(this.houseScene);
    this.sunlightPanel.onHeatmapToggle(() => {
      void this.daylightHeatmap?.toggle();
      this.requestRender();
    });

    this.sunlightButton = new SunlightButton({
      onToggle: () => {
        this.envPopover?.close();
        this.setSunlightEnabled(!this.sunlightEnabled);
      },
      getActive: () => this.sunlightEnabled,
    });
  }

  private setSunlightEnabled(enabled: boolean): void {
    this.sunlightEnabled = enabled;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(SUNLIGHT_STORAGE_KEY, enabled ? '1' : '0');
    } catch { /* 持久化失败不影响功能 */ }
    this.houseScene.getEnvironmentManager().setSunlightEnabled(enabled);
    if (enabled) {
      this.sunlightPanel.show();
      this.sunlightSystem?.showTrajectory();
    } else {
      this.sunlightPanel.hide();
      this.sunlightSystem?.hideTrajectory();
    }
    const st = this.houseScene.getEnvironmentManager().getLightingState();
    // Closing the solar controls preserves the selected day/night state; an actual night keeps interior lights on.
    this.interiorLighting?.syncSolar({ isNight: st.isNight, altitudeDeg: st.altitudeDeg });
    this.previewWorkbench.focusSunlight();
    this.syncLightingPreviewPanel();
    this.houseScene.requestShadowUpdate();
    this.sunlightButton?.sync();
    this.requestRender();
  }

  private setupLightingPreviewPanel(): void {
    if (!this.interiorLighting || this.lightingPreviewPanel) return;
    const host = document.getElementById('lighting-preview-host');
    if (!host) return;
    this.lightingPreviewPanel = new LightingPreviewPanel(host, {
      onModeChange: (mode) => {
        // 进入手动夜预演必须同时开灯：该模式的目的就是看室内照明，
        // 而白天 auto 状态 carried over 会让全屋灯具在一片夜态场景里保持全灭。
        this.interiorLighting?.setPreviewMode(mode, mode === 'manual');
        this.houseScene.getEnvironmentManager().setInteriorOnlyNightPreview(mode === 'manual');
        this.houseScene.requestShadowUpdate();
        this.syncLightingPreviewPanel();
        this.requestRender();
      },
      onManualOnChange: (on) => {
        this.interiorLighting?.setPreviewManualOn(on);
        this.syncLightingPreviewPanel();
        this.houseScene.requestShadowUpdate();
        this.requestRender();
      },
      onTemperatureChange: (temperatureK) => {
        this.interiorLighting?.setPreviewTemperature(temperatureK);
        this.syncLightingPreviewPanel();
        this.requestRender();
      },
      onColorAppearanceChange: (mode) => {
        this.interiorLighting?.setPreviewColorAppearanceMode(mode);
        this.syncLightingPreviewPanel();
        this.requestRender();
      },
      onBrightnessChange: (multiplier) => {
        this.interiorLighting?.setPreviewBrightness(multiplier);
        this.syncLightingPreviewPanel();
        this.requestRender();
      },
      onRoomChange: (roomId, enabled) => {
        this.interiorLighting?.setRoomLights(roomId, enabled);
        this.syncLightingPreviewPanel();
        this.requestRender();
      },
      onReset: () => {
        this.interiorLighting?.clearPreviewOverrides();
        this.houseScene.getEnvironmentManager().setInteriorOnlyNightPreview(false);
        this.syncLightingPreviewPanel();
        this.houseScene.requestShadowUpdate();
        this.requestRender();
      },
    }, this.getLightingPreviewState());
    this.syncLightingPreviewPanel();
  }

  private getLightingPreviewState(): LightingPreviewState {
    const systemState = this.interiorLighting?.getPreviewState();
    const roomNames = new Map<string, string>(
      (this.projectData?.house?.rooms ?? []).map((room: { id: string; name?: string }) => [room.id, room.name ?? room.id]),
    );
    const rooms: LightingPreviewRoom[] = (this.interiorLighting?.getPreviewRooms() ?? []).map((room) => ({
      ...room,
      label: roomNames.get(room.id) ?? room.id,
    }));
    return {
      mode: systemState?.mode ?? 'auto',
      manualOn: systemState?.manualOn ?? false,
      temperatureK: systemState?.temperatureK ?? null,
      colorAppearance: systemState?.colorAppearance ?? 'eye-adapted',
      brightness: systemState?.brightness ?? 1,
      rooms,
    };
  }

  private syncLightingPreviewPanel(): void {
    this.lightingPreviewPanel?.update(this.getLightingPreviewState());
  }

  private setupMaterialPreviewPanel(scheme: CurrentScheme): void {
    if (this.materialPreviewPanel) return;
    const host = document.getElementById('material-preview-host');
    const floorTopic = this.topics.find((topic) => topic.id === 'floor');
    if (!host || !floorTopic) return;
    const options: MaterialPreviewOption[] = floorTopic.options.map((option) => {
      const appearance = this.getFloorAppearance(option.id);
      return {
        id: option.id,
        label: option.name,
        supportsManufacturerAtlas: appearance?.type === 'wood_plank',
      };
    });
    const atlases = this.materialPreviewAtlases.map((atlas) => ({ id: atlas.id, label: atlas.label, note: atlas.note }));
    const initialPreviewState = this.makeMaterialPreviewState(scheme);
    this.materialPreviewState = initialPreviewState;
    this.materialPreviewPanel = new MaterialPreviewPanel(host, options, atlases, {
      onStateChange: (state) => this.handleMaterialPreviewChange(state),
      onReset: () => this.finishVisualPreview(),
      onSavePreset: (slot) => this.saveVisualPreviewPreset(slot),
      onRecallPreset: (slot) => this.recallVisualPreviewPreset(slot),
    }, this.materialPreviewState, document.getElementById('material-preview-actions') ?? undefined);
    // The preview workbench opens with the default floor direction visible in the scene.
    // This remains an in-memory preview; finishVisualPreview() restores the official scheme.
    // DEC-2026-10-19-R05 的「首屏呼出材质页」不在这里做——本方法早于 restorePersistedViewState
    // 执行，无条件 activate 会跨刷新覆盖用户上次的收起；改由 restore 按存档决定（见那里）。
    this.applyMaterialPreviewState(initialPreviewState, false);
  }

  private makeMaterialPreviewState(scheme: CurrentScheme): MaterialPreviewPanelState {
    const floorId = scheme.selections.floor?.default
      ?? this.topics.find((topic) => topic.id === 'floor')?.options[0]?.id
      ?? '';
    const paintId = scheme.selections.paint?.default;
    const paintOption = this.topics.find((topic) => topic.id === 'paint')?.options.find((option) => option.id === paintId);
    const paintData = paintOption?.data as Record<string, unknown> | undefined;
    const paintAppearance = paintData?.appearance as MaterialAppearance | undefined;
    const floorAppearance = this.getFloorAppearance(floorId);
    const floorRoughness = typeof floorAppearance?.roughness === 'number'
      ? floorAppearance.roughness
      : floorAppearance?.finish === 'soft' ? 0.5 : 0.85;
    return {
      floorId,
      floorMode: 'procedural',
      atlasId: this.materialPreviewAtlases[0]?.id ?? null,
      floorMattePercent: Math.round(floorRoughness * 100),
      floorRotationDeg: 0,
      paintColor: paintAppearance?.color ?? '#f7f5ef',
      paintLabel: paintOption?.name ?? '自定义预演色',
    };
  }

  private getFloorAppearance(optionId: string): MaterialAppearance | undefined {
    const option = this.topics.find((topic) => topic.id === 'floor')?.options.find((item) => item.id === optionId);
    const data = option?.data as Record<string, unknown> | undefined;
    return data?.appearance as MaterialAppearance | undefined;
  }

  private getPreviewFloorAppearance(optionId: string, state?: MaterialPreviewPanelState): MaterialAppearance | undefined {
    const base = this.getFloorAppearance(optionId);
    if (!base || !state) return base;
    const directionDeg = Number.isFinite(state.floorRotationDeg)
      ? Math.min(90, Math.max(0, state.floorRotationDeg))
      : 0;
    // The preview control is direction-oriented: 0° means north-south, while
    // TextureManager's UV rotation 0° keeps planks east-west.
    const textureRotationDeg = 90 - directionDeg;
    if (optionId !== state.floorId) return { ...base, rotationDeg: textureRotationDeg };
    const atlas = state.atlasId ? this.materialPreviewAtlases.find((candidate) => candidate.id === state.atlasId) : undefined;
    return {
      ...base,
      mode: state.floorMode,
      roughness: state.floorMattePercent / 100,
      rotationDeg: textureRotationDeg,
      ...(state.floorMode === 'manufacturer_atlas' && atlas ? { manufacturerAtlas: atlas.atlas } : {}),
    };
  }

  private handleMaterialPreviewChange(state: MaterialPreviewPanelState): void {
    const paintChanged = this.materialPreviewState !== null
      && state.paintColor !== this.materialPreviewState.paintColor;
    this.applyMaterialPreviewState(state, this.visualPreviewPaintActive || paintChanged);
  }

  private applyMaterialPreviewState(state: MaterialPreviewPanelState, applyPaint: boolean): void {
    this.materialPreviewState = { ...state };
    const floorSelection = this.officialScheme?.selections.floor;
    const roomOverrides = floorSelection?.roomOverrides ?? {};
    const defaultAppearance = this.getPreviewFloorAppearance(state.floorId, state);
    try {
      if (!defaultAppearance) throw new Error(`unknown floor preview option: ${state.floorId}`);
      for (const roomId of this.houseScene.getAllRoomIds()) {
        const roomOptionId = roomOverrides[roomId] ?? state.floorId;
        const appearance = this.getPreviewFloorAppearance(roomOptionId, state);
        if (appearance) this.houseScene.setFloorMaterial(roomId, appearance);
      }
      this.houseScene.applyFloorRegionMaterials(defaultAppearance, (roomId) => {
        const roomOptionId = roomOverrides[roomId];
        return roomOptionId ? this.getPreviewFloorAppearance(roomOptionId, state) ?? null : null;
      });
      if (applyPaint) {
        // setPaintColor targets only non-tile wall faces; ceilings and the saved paint selection are untouched.
        this.houseScene.setPaintColor(state.paintColor);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[material preview] failed', error);
      this.finishVisualPreview();
      this.showToast(`材料预演不可用：${message}`);
      return;
    }
    this.visualPreviewActive = true;
    this.visualPreviewPaintActive = applyPaint;
    this.syncMaterialPreviewPanel();
    this.requestRender();
  }

  private captureVisualPreviewSnapshot(): VisualPreviewSnapshot {
    const scheme = this.officialScheme;
    const material = this.materialPreviewState ?? (scheme ? this.makeMaterialPreviewState(scheme) : {
      floorId: '', floorMode: 'procedural' as const, atlasId: null, floorMattePercent: 85, floorRotationDeg: 0, paintColor: '#f7f5ef', paintLabel: '自定义预演色',
    });
    return {
      material: { ...material },
      paintPreviewActive: this.visualPreviewPaintActive,
      lighting: this.getLightingPreviewState(),
      sunlight: {
        enabled: this.sunlightEnabled,
        month: this.sunlightSystem?.getDate().month ?? 12,
        day: this.sunlightSystem?.getDate().day ?? 22,
        hour: this.sunlightSystem?.getHour() ?? 12,
      },
    };
  }

  private saveVisualPreviewPreset(slot: PreviewSlot): void {
    this.visualPreviewSlots[slot] = this.captureVisualPreviewSnapshot();
    this.syncMaterialPreviewPanel();
  }

  private recallVisualPreviewPreset(slot: PreviewSlot): void {
    const snapshot = this.visualPreviewSlots[slot];
    if (!snapshot) return;
    this.applySunlightPreviewState(snapshot.sunlight);
    this.applyMaterialPreviewState(snapshot.material, snapshot.paintPreviewActive);
    this.applyLightingPreviewState(snapshot.lighting);
  }

  private applySunlightPreviewState(state: VisualPreviewSnapshot['sunlight']): void {
    if (this.sunlightEnabled !== state.enabled) this.setSunlightEnabled(state.enabled);
    this.sunlightSystem?.setDate(state.month, state.day);
    this.sunlightSystem?.setHour(state.hour);
    this.sunlightPanel.setDateDisplay(state.month, state.day);
    this.sunlightPanel.setHourDisplay(state.hour);
    this.requestRender();
  }

  private applyLightingPreviewState(state: LightingPreviewState): void {
    const lights = this.interiorLighting;
    if (!lights) return;
    lights.clearPreviewOverrides();
    lights.setPreviewMode(state.mode, state.manualOn);
    this.houseScene.getEnvironmentManager().setInteriorOnlyNightPreview(state.mode === 'manual');
    lights.setPreviewTemperature(state.temperatureK);
    lights.setPreviewColorAppearanceMode(state.colorAppearance ?? 'eye-adapted');
    lights.setPreviewBrightness(state.brightness);
    const enabledByRoom = new Map(state.rooms.map((room) => [room.id, room.enabled]));
    for (const room of lights.getPreviewRooms()) {
      if (enabledByRoom.get(room.id) === false) lights.setRoomLights(room.id, false);
    }
    this.syncLightingPreviewPanel();
    this.requestRender();
  }

  private finishVisualPreview(): void {
    this.visualPreviewActive = false;
    this.visualPreviewPaintActive = false;
    this.interiorLighting?.clearPreviewOverrides();
    this.houseScene.getEnvironmentManager().setInteriorOnlyNightPreview(false);
    if (this.officialScheme) this.applyScheme(this.officialScheme);
    this.materialPreviewState = this.officialScheme ? this.makeMaterialPreviewState(this.officialScheme) : null;
    if (this.materialPreviewState) this.syncMaterialPreviewPanel();
    this.syncLightingPreviewPanel();
    this.houseScene.requestShadowUpdate();
    this.requestRender();
  }

  private syncMaterialPreviewPanel(): void {
    if (!this.materialPreviewPanel || !this.materialPreviewState) return;
    this.materialPreviewPanel.update(this.materialPreviewState, {
      A: this.visualPreviewSlots.A !== null,
      B: this.visualPreviewSlots.B !== null,
    });
  }

  private setupHumidity(): void {
    this.humidityOverlay = new HumidityOverlay(this.houseScene);

    this.humidityButton = new HumidityButton({
      onToggle: () => {
        void this.humidityOverlay?.toggle().then(() => {
          this.humidityButton?.sync();
          this.requestRender();
        });
      },
      getActive: () => this.humidityOverlay?.isActive() ?? false,
    });

    const huinanWindow = this.projectData?.environment?.climate?.huinan_window as
      | { start: string; end: string }
      | undefined;
    this.sunlightPanel.onDateChange((month, day) => {
      this.sunlightSystem?.setDate(month, day);
      const date = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

      void this.daylightHeatmap?.refresh(date);
      void this.humidityOverlay?.refresh(date);
      if (huinanWindow) {
        this.sunlightPanel.setHuinanHint(isInHuinanWindow({ month, day }, huinanWindow));
      }
      this.requestRender();
    });
  }

  private setupFurniturePanel(): void {
    this.furniturePanel.onSelect((type) => {
      this.furniturePanel.hide();
      this.furniturePlaceMode = { type };
      const { x: centerX, y: centerY } = this.getCanvasCenter();
      const pos = this.houseScene.getGroundPosition(centerX, centerY);
      if (pos) {
        this.houseScene.showGhost(pos.x, pos.z, 0, type);
        this.requestRender();
      }
    });
  }

  private setupTopDownButton(): void {
    this.topDownButton = new TopDownButton({
      onToggle: () => {
        this.houseScene.toggleTopDown();
        this.topDownButton?.sync();
        this.requestRender();
      },
      getActive: () => this.houseScene.isTopDown(),
    });
  }

  private setupHvacCoordinationButton(): void {
    this.hvacCoordinationButton = new HvacCoordinationButton({
      onToggle: () => this.setHvacCoordinationVisible(!this.hvacCoordinationVisible),
      getState: () => this.hvacCoordinationState,
      getActive: () => this.hvacCoordinationVisible,
    });
  }

  private setHvacCoordinationVisible(visible: boolean): void {
    this.hvacCoordinationVisible = this.hvacCoordinationState === 'ready' && visible;
    this.houseScene.setHvacCoordinationVisible(this.hvacCoordinationVisible);
    this.hvacCoordinationButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
  }

  private setHvacCoordinationState(state: HvacCoordinationButtonState): void {
    this.hvacCoordinationState = state;
    if (state !== 'ready') {
      this.hvacCoordinationVisible = false;
      this.houseScene.setHvacCoordinationVisible(false);
    }
    this.hvacCoordinationButton?.sync();
    this.syncLayersSummary();
  }

  private setupWallTileButton(): void {
    this.wallTileButton = new WallTileButton({
      onToggle: () => this.setWallTileInspectionVisible(!this.wallTileVisible),
      getState: () => this.wallTileState,
      getActive: () => this.wallTileVisible,
    });
  }

  private setWallTileInspectionVisible(visible: boolean, announce = true): void {
    this.wallTileVisible = this.wallTileState === 'ready' && visible;
    this.houseScene.setWallTileInspectionVisible(this.wallTileVisible);
    this.wallTileButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
    // 打开时同步播报数字摘要：3D 透视看不出准确高度（0.3m 与 1.8m 在广角下都像墙根一条带），
    // 所以「图」与「数」必须同时给出，避免拿眼睛当尺子（DEC-2026-10-07-R09）。
    if (this.wallTileVisible && announce) {
      const s = this.houseScene.getWallTileInspectionStatus();
      const rooms = Object.entries(s.byRoom).map(([r, v]) => `${r} ${v.lengthM.toFixed(2)}m`).join(' · ');
      const tiers = Object.entries(s.byHeightTier)
        .sort((a, b) => Number(b[0]) - Number(a[0]))
        .map(([h, v]) => `${h}m×${v.segments}段`).join(' / ');
      this.showToast(`贴砖区：${rooms}｜高度 ${tiers}｜${s.totalAreaSqm.toFixed(2)}㎡（可见 ${s.visibleAreaSqm.toFixed(2)} / 遮蔽 ${s.coveredAreaSqm.toFixed(2)}）`);
    }
  }

  private setWallTileState(state: WallTileButtonState): void {
    this.wallTileState = state;
    if (state !== 'ready') {
      this.wallTileVisible = false;
      this.houseScene.setWallTileInspectionVisible(false);
    }
    this.wallTileButton?.sync();
    this.syncLayersSummary();
  }

  private setupPaintButton(): void {
    this.paintButton = new PaintButton({
      onToggle: () => this.setPaintInspectionVisible(!this.paintVisible),
      getState: () => this.paintState,
      getActive: () => this.paintVisible,
    });
  }

  private setPaintInspectionVisible(visible: boolean, announce = true): void {
    this.paintVisible = this.paintState === 'ready' && visible;
    this.houseScene.setPaintInspectionVisible(this.paintVisible);
    this.paintButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
    // 打开时播报数字摘要：涂漆面到顶，3D 里看不出每面墙归属哪个房间、算不算在涂装范围内，
    // 「图」与「数」必须同时给出（同贴砖检视态 DEC-2026-10-07-R09 的理由）。
    if (this.paintVisible && announce) {
      const s = this.houseScene.getPaintInspectionStatus();
      const rooms = Object.entries(s.byRoom).map(([r, v]) => `${r} ${v.lengthM.toFixed(2)}m`).join(' · ');
      // 顶面涂装只在成本口径里单列（/api/budget 的 paintBudgetPreview），未在本 3D 层显示；
      // 预算是异步拉的，取不到就只报墙面，不猜数。
      const ceiling = (this.lastBudget as (BudgetSnapshot & { paintBudgetPreview?: { scope?: { ceilingAreaSqm?: number } } }) | null)
        ?.paintBudgetPreview?.scope?.ceilingAreaSqm;
      const ceilingText = typeof ceiling === 'number'
        ? `｜顶面 ${ceiling.toFixed(2)}㎡（成本口径，未在 3D 显示）`
        : '';
      // 净面积口径（DEC-2026-10-08-C06）：门洞已按实扣除，高亮范围 == 计费范围
      const gapText = s.gapAreaSqm > 0 ? `（已扣门洞 ${s.gapAreaSqm.toFixed(2)}㎡）` : '';
      // 构件面（上飘窗外露面）单独列：湿区完整系统/基层/人工都还没报价，
      // 既不能漏报（3D 里确实高亮了），也不能并进净墙面（那就按普通漆计价了）。
      const componentText = s.componentAreaSqm > 0
        ? `｜上飘窗外露面 ${s.componentAreaSqm.toFixed(3)}㎡（湿区待分项报价，未计入净墙面）`
        : '';
      this.showToast(`涂漆区：${rooms}｜净墙面 ${s.wallAreaSqm.toFixed(2)}㎡${gapText}${ceilingText}${componentText}`);
    }
  }

  private setPaintState(state: PaintButtonState): void {
    this.paintState = state;
    if (state !== 'ready') {
      this.paintVisible = false;
      this.houseScene.setPaintInspectionVisible(false);
    }
    this.paintButton?.sync();
    this.syncLayersSummary();
  }

  // ─── 吊顶分区高亮（DEC-2026-10-08-C01）───
  // 与贴砖检视态完全平级：自己的按钮、自己的面板、自己的开关函数；不引用 HVAC/MEP/贴砖。

  private setupCeilingZoneButton(): void {
    this.ceilingZoneButton = new CeilingZoneButton({
      onToggle: () => this.setCeilingZoneHighlightVisible(!this.ceilingZoneVisible),
      getState: () => this.ceilingZoneState,
      getActive: () => this.ceilingZoneVisible,
    });
  }

  private setCeilingZoneHighlightVisible(visible: boolean, announce = true): void {
    this.ceilingZoneVisible = this.ceilingZoneState === 'ready' && visible;
    this.houseScene.setCeilingZoneHighlightVisible(this.ceilingZoneVisible);
    this.ceilingZoneButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
    if (this.ceilingZoneVisible) {
      this.ceilingZonePanel?.show();
      // 开启即播报：3D 里「看得出一块吊顶」不等于「量得出多少面积」，图与数必须同时给出。
      const s = this.houseScene.getCeilingZoneHighlightStatus();
      const classes = Object.entries(s.byClass)
        .filter(([, v]) => v.zones > 0)
        .map(([k, v]) => `${TRADE_LABEL[k as keyof typeof TRADE_LABEL] ?? k} ${v.netAreaM2.toFixed(2)}㎡`
          + `${k === 'curtain_box' && v.linearM > 0 ? `/${v.linearM.toFixed(2)}m` : ''}`
          + `${v.panelCount > 0 ? `/${v.panelCount}块` : ''}`)
        .join(' · ');
      if (announce) {
        this.showToast(
          `吊顶分区 ${s.zonesInScene} 个：净 ${s.totalNetAreaM2.toFixed(2)}㎡（展开 ${s.totalExpandedAreaM2.toFixed(2)}㎡）｜${classes}`
          + `${s.unclassifiedZoneIds.length > 0 ? `｜未归类 ${s.unclassifiedZoneIds.join('、')}` : ''}`
        );
      }
      this.ceilingZonePanel?.refresh();
    } else {
      this.ceilingZonePanel?.hide();
    }
  }

  private setCeilingZoneState(state: CeilingZoneButtonState): void {
    this.ceilingZoneState = state;
    if (state !== 'ready') {
      this.ceilingZoneVisible = false;
      this.houseScene.setCeilingZoneHighlightVisible(false);
    }
    this.ceilingZoneButton?.sync();
    this.syncLayersSummary();
  }

  // ─── 拆改检视层（拆除 / 改造找平 / 新砌）───
  private setupDemolitionRenovationButton(): void {
    this.demolitionRenovationButton = new DemolitionRenovationButton({
      onToggle: () => this.setDemolitionRenovationVisible(!this.demolitionRenovationVisible),
      getState: () => this.demolitionRenovationState,
      getActive: () => this.demolitionRenovationVisible,
    });
  }

  private setDemolitionRenovationVisible(visible: boolean, announce = true): void {
    this.demolitionRenovationVisible = this.demolitionRenovationState === 'ready' && visible;
    this.houseScene.setDemolitionRenovationVisible(this.demolitionRenovationVisible);
    this.demolitionRenovationButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
    if (this.demolitionRenovationVisible && announce) {
      const status = this.houseScene.getDemolitionRenovationStatus();
      this.showToast(`拆改图层：拆除 ${status.demolish} 段 · 改造/找平 ${status.modify} 处 · 新砌 ${status.new} 段`);
    }
  }

  private setDemolitionRenovationState(state: DemolitionRenovationButtonState): void {
    this.demolitionRenovationState = state;
    if (state !== 'ready') {
      this.demolitionRenovationVisible = false;
      this.houseScene.setDemolitionRenovationVisible(false);
    }
    this.demolitionRenovationButton?.sync();
    this.syncLayersSummary();
  }

  // ─── 构件级工程状态高亮（DEC-2026-10-09-E01）───
  // 与吊顶分区高亮平级：自己的按钮、面板、开关函数；不引用 HVAC/MEP/贴砖/吊顶。
  // 差别只在数据来源（异步 fetch）与合批 split（后者在 HouseScene 内部，App 不感知）。

  /** 按需把 #element-state-btn 注入图层抽屉（跟在吊顶分区按钮后）；保持所有 DOM 改动在 app/src 内。 */
  private ensureElementStateButton(): void {
    if (document.getElementById('element-state-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'element-state-btn';
    btn.title = '构件工程状态高亮：按 /api/element-state 给每个构件上「确认了吗 / 卡在谁 / 和谁冲突」的状态色（电气/给排水为合批渲染，以状态标记层显示）；显示层，权威状态见 npm run state:project';
    btn.disabled = true;
    btn.textContent = '工程状态';
    const anchor = document.getElementById('ceiling-zone-btn');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(btn, anchor.nextSibling);
    else document.getElementById('layers-panel')?.appendChild(btn);
  }

  private setupElementStateButton(): void {
    this.ensureElementStateButton();
    this.elementStateButton = new ElementStateButton({
      onToggle: () => this.setElementStateHighlightVisible(!this.elementStateVisible),
      getState: () => this.elementStateState,
      getActive: () => this.elementStateVisible,
    });
  }

  /** 拉 /api/element-state（带 conflicts=1 让 conflicted 也显示）→ 注入 HouseScene。
   *  失败/无数据静默降级为「不可用」：服务端可能还没上这个端点，不弹错误刷屏。 */
  private async loadElementStates(): Promise<void> {
    try {
      const response = await fetch('/api/element-state?conflicts=1');
      if (!response.ok) throw new Error(`element-state ${response.status}`);
      const payload = await response.json() as { states?: ElementStateLike[] };
      const states = Array.isArray(payload.states) ? payload.states : [];
      if (states.length === 0) {
        this.setElementStateState('unavailable');
        return;
      }
      this.houseScene.setElementStates(states);
      this.setElementStateState('ready');
    } catch {
      this.setElementStateState('unavailable');
    }
  }

  private setElementStateHighlightVisible(visible: boolean): void {
    this.elementStateVisible = this.elementStateState === 'ready' && visible;
    this.houseScene.setElementStateHighlightVisible(this.elementStateVisible);
    this.elementStateButton?.sync();
    this.syncLayersSummary(true);
    this.requestRender();
    if (this.elementStateVisible) {
      this.elementStatePanel?.show();
      this.elementStatePanel?.refresh();
      // 开启即播报数字摘要：3D 里「看得出一片色」不等于「数得出几个待决/冲突」。
      const s = this.houseScene.getElementStateHighlightStatus();
      this.showToast(
        `构件状态 ${s.total} 个：已确认 ${s.byStatus.confirmed ?? 0} · 推断 ${s.byStatus.inferred ?? 0}`
        + ` · 待现场 ${s.pending} · 未申报 ${s.undeclared} · 冲突 ${s.conflicted}`,
      );
    } else {
      this.elementStatePanel?.hide();
    }
  }

  private setElementStateState(state: ElementStateButtonState): void {
    this.elementStateState = state;
    if (state !== 'ready') {
      this.elementStateVisible = false;
      this.houseScene.setElementStateHighlightVisible(false);
    }
    this.elementStateButton?.sync();
    this.syncLayersSummary();
  }

  private setupCeilingQuoteButton(): void {
    this.ceilingQuoteButton = new CeilingQuoteButton({
      onToggle: () => {
        this.ceilingQuoteVisible = !this.ceilingQuoteVisible;
        if (this.ceilingQuoteVisible) this.ceilingQuotePanel?.show();
        else this.ceilingQuotePanel?.hide();
        this.ceilingQuoteButton?.sync();
      },
      getActive: () => this.ceilingQuoteVisible,
    });
  }

  // ─── 自装交互审批（2026-11-03 起路由级独立页，设计稿 v2 §3/§6/§7） ───
  // 审批是 #approval-page 全屏表面（body.approval-page 控制显隐），与预演工作台
  // 右坞彻底脱钩——2026-11-03 前它寄生在 #right-panel-stack 里，靠强制拉开工台
  // 才能可见，挤出「对象信息点开没东西」/状态脱节/宽度互抢三个耦合病。
  // 路由真相在地址栏：approval-route.ts 管语法，本区只做「路由 → UI」与入口。

  /** 把路由应用到 UI（boot / hashchange / 程序内导航共用，幂等）。 */
  private applyApprovalRoute(route: ApprovalRoute): void {
    setApprovalRoute(route);
    // 退出/切换前先把详情面板里 debounce 中的草稿落盘——否则清选中会让待保存
    // 定时器跳过 PUT，业主改完备注立刻返回即丢编辑（codex 审查 blocking）。
    this.scheduleDetailPanel?.flushSave();
    this.showApprovalView(route.subPage);
    // 选中同步走 force：返回 3D 页时要把选中也清掉（不能因「没有 pkg」早退）；
    // restoreFromHash 不写 hash，不会回头触发 hashchange。
    this.scheduleSelection?.restoreFromHash({force: true});
  }

  /** 打开某个审批页（null = 3D 页）。记忆上次所在页（view-state-store）。 */
  private showApprovalView(page: ApprovalViewPage | null): void {
    this.approvalView = page;
    if (page !== null) this.lastApprovalPage = page;
    this.nextActionPanel?.hide();
    this.schedulePanel?.hide();
    this.scheduleDetailPanel?.hide();
    this.flowChartPanel?.hide();
    this.ganttPanel?.hide();
    this.roleWorkbenchPanel?.hide();
    this.coordinationCalendarPanel?.hide();
    if (page === 'next_action') {
      this.nextActionPanel?.show();
      void this.nextActionPanel?.refresh();
    } else if (page === 'schedule') {
      this.schedulePanel?.show();
      void this.schedulePanel?.refresh();
    } else if (page === 'detail') {
      this.scheduleDetailPanel?.show();
      void this.scheduleDetailPanel?.refresh();
    } else if (page === 'flow') {
      this.flowChartPanel?.show();
      void this.flowChartPanel?.refresh();
    } else if (page === 'gantt') {
      // 2026-11-11 issue #202 S2：动态甘特子页（设计 §7）。show() 内部已经 refresh，
      // 这里不再重复拉 /api/schedule/state——两次在途基线请求的后到者会 reset 掉用户
      // 刚跑完的演算。深链/历史/push-replace 由既有 hash 路由机制承担，这里不自造。
      this.ganttPanel?.show();
    } else if (page === 'roles') {
      // 2026-11-11 issue #202 S3：角色工作台（设计 §7）。同 gantt 口径——show() 内部
      // 已 refresh，不重复拉取；面板点项只写共享选中态（D5）。
      this.roleWorkbenchPanel?.show();
    } else if (page === 'calendar') {
      // 2026-11-11 issue #202 S3：协调日历（设计 §7）。同 gantt 口径。
      this.coordinationCalendarPanel?.show();
    }
    // 持久化「上次所在子页」而非「当前是否开着」：退出时若写 null，刷新后
    // lastApprovalPage 永远回落 next_action，「记忆上次所在审批页」的承诺就
    // 死了（2026-11-03 浏览器复验挖出的死代码）。lastApprovalPage 在上面刚
    // 更新过，关页时写它 = 记住最后看过的子页。view-state 里没有别的读者
    // 把这个字段当「开合状态」用（restorePersistedViewState 不碰它）。
    writeViewState({approvalView: page ?? this.lastApprovalPage});
    // 2026-11-03 codex 三审 blocking：第一人称带着指针锁进审批页（第一人称里点
    // 对象反查就会），鼠标还被锁定的画布绑着、审批按钮点不动。进入即释放——切回
    // orbit（fpController.disable() 放锁 + 相机回 orbit 视图）。不自动恢复第一
    // 人称：回来就重新锁指针是敌意体验，想回去按 V。
    if (page !== null && this.houseScene.mode === 'first-person') this.switchToOrbit();
    document.body.classList.toggle('approval-page', page !== null);
    this.syncApprovalTabs();
    this.approvalToggleBtn?.setAttribute('aria-expanded', String(page !== null));
    this.mobileTabBar?.sync();
  }

  /** 页内 tab 高亮（子页视觉真相，与 this.approvalView 单源）。 */
  private syncApprovalTabs(): void {
    const root = document.getElementById('approval-page');
    if (!root) return;
    for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-approval-tab]'))) {
      button.classList.toggle('on', button.dataset.approvalTab === this.approvalView);
    }
  }

  /**
   * 命令/按钮/tab/3D 反查的统一入口：进审批页落在指定子页（保留当前选中）。
   * 历史纪律：从 3D 页**进入**用 push（返回键 = 退出审批页）；已在审批页内切子页
   * 用 replace（不污染历史）。
   */
  private navigateToApproval(subPage: ApprovalSubPage): void {
    const current = getApprovalRoute();
    navigateApproval(
      {subPage, packageId: current.packageId, checkId: current.checkId},
      current.subPage === null ? 'push' : 'replace',
    );
    this.applyApprovalRoute(getApprovalRoute());
  }

  /**
   * 「在 3D 中高亮」（2026-11-03 路由级）：审批页是全屏的，高亮只有跳到 3D 页
   * 才看得见——退出审批页 + 6s 时长应用（1.2s 瞬时在跳转落地时必错过）。
   */
  private viewPackageIn3d(packageId: string): void {
    // exitApproval 返回 false = replace 兜底（深链首 entry 没得可 pop）——此时没人
    // 触发 hashchange，必须自己应用路由，否则 hash 回了 3D 但审批页还开着，
    // 6s 高亮在全屏页背后燃尽（2026-11-03 浏览器复验实证的缺陷 A）。
    if (!exitApproval()) this.applyApprovalRoute(getApprovalRoute());
    this.highlightApprovalPackage(packageId, 6000);
  }

  private toggleApprovalView(): void {
    if (this.approvalView === null) {
      this.navigateToApproval(this.lastApprovalPage);
      return;
    }
    // exitApproval 返回 true = 已 pop（hashchange 会驱动 UI）；false = replace 兜底，这里直接应用
    if (!exitApproval()) this.applyApprovalRoute(getApprovalRoute());
  }

  private setupApprovalButton(): void {
    const button = document.getElementById('approval-toggle-btn') as HTMLButtonElement | null;
    if (!button) return;
    this.approvalToggleBtn = button;
    button.addEventListener('click', () => this.toggleApprovalView());
  }

  /** 审批页的页内 tab 与「← 返回 3D」（2026-11-03 路由级新增的表面）。 */
  private setupApprovalPageTabs(): void {
    const root = document.getElementById('approval-page');
    if (!root) return;
    for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-approval-tab]'))) {
      button.addEventListener('click', () => {
        const subPage = button.dataset.approvalTab as ApprovalSubPage | undefined;
        if (subPage) this.navigateToApproval(subPage);
      });
    }
    document.getElementById('approval-page-back')?.addEventListener('click', () => this.toggleApprovalView());
  }

  /**
   * 2026-11-03 路由级：返回键/前进键/手改地址栏 → 应用路由。程序内导航不走这
   * （pushState/replaceState 不触发 hashchange），只服务浏览器历史与手改。
   */
  private setupApprovalRoute(): void {
    window.addEventListener('hashchange', () => {
      // 用户驱动的导航（返回/前进/手改）作废 pop 资格——否则「返回 3D」可能
      // back() 退到手改前的审批页，退不出去（codex 审查实证，blocking 2）。
      invalidateExitPop();
      this.applyApprovalRoute(parseApprovalRoute(location.hash));
    });
  }

  /**
   * 点包 → 3D 高亮该包范围。作用域展开走 shared/package-scope.ts（房间/墙/叠加层
   * 区域级 + 点位级：点位默认合批渲染，HouseScene.highlightPoints 按 batchUserData
   * 逐实例着色、未合批单件走 emissive 兜底；layers/trade/plan_ids 等仍不展开，
   * UI 在详情页明示）。数据用已在手的 projectData（house.rooms/sceneElements）
   * + /api/model-package-links。
   */
  /**
   * @param durationMs 高亮持续毫秒。审批页内调用默认 1200（瞬时反馈）；
   *   viewPackageIn3d 的跳转场景传 6000——落地时 1.2s 早已错过。
   */
  private highlightApprovalPackage(packageId: string, durationMs = 1200): void {
    const project = this.projectData as ProjectScopeInput | null;
    if (!project?.house) return;
    void (async () => {
      try {
        const response = await fetch('/api/model-package-links');
        if (!response.ok) return;
        const links = (await response.json()) as {links?: PackageScopeLink[]};
        // 聚合该包的**全部** link（2026-11-02 评审 P1：曾用 find 只取第一个，
        // 详情面板显示的范围与实际高亮的范围因此不一致）。点位 id 进
        // highlightPoints（第三步已落地：合批实例 setColorAt 逐实例着色，未合批
        // 单件在 highlightPoints 内走 emissive 兜底）——与详情面板的
        // 「房间/对象/点位」三段计数同口径。
        const roomIds = new Set<string>();
        const objectIds = new Set<string>();
        const pointIds = new Set<string>();
        for (const link of (links.links ?? []).filter((item) => (item as {budget_ref?: {id?: string}}).budget_ref?.id === packageId)) {
          const resolution = resolvePackageScope(link, project);
          for (const id of resolution.roomIds) roomIds.add(id);
          for (const id of resolution.objectIds) objectIds.add(id);
          // 点位：合批渲染走 BatchedMesh.setColorAt 逐实例着色，未合批单件走 emissive 兜底
          for (const id of resolution.pointIds) pointIds.add(id);
        }
        this.houseScene.highlightObjects([...roomIds, ...objectIds], durationMs);
        if (pointIds.size) this.houseScene.highlightPoints([...pointIds], durationMs);
      } catch {
        // 高亮失败不打断审批流（清单与详情仍可读）
      }
    })();
  }

  /** 3D 反查：点对象 → 归属包 → 打开详情页（设计稿 §6 双向联动）。 */
  private revealPackageForObject(objectId: string): void {
    const project = this.projectData as ProjectScopeInput | null;
    if (!project?.house) return;
    if (!this.objectPackageIndex) {
      // links 已在 projectData 里（phase=full 时）；当前 phase 过滤过的列表足够反查
      const links = (this.projectData?.modelPackageLinks ?? []) as PackageScopeLink[];
      this.objectPackageIndex = buildObjectPackageIndex(links, project);
    }
    // 二级命中（2026-11-07 issue #98 S4 评审 blocking）：索引键是 links 的稳定对象 id，
    // 而墙 mesh 的 objectId 带拆段/拆面后缀（`墙id:N`/`墙id:N.M`，见 sourceWallIdOf）。
    // 面层配方下沉后工作包按宿主对象 id 选墙，不桥接则点那 15 面墙反查不到归属包。
    const packageIds = this.objectPackageIndex.get(objectId)
      ?? this.objectPackageIndex.get(sourceWallIdOf(objectId))
      ?? this.objectPackageIndex.get(sourcePipeBoxIdOf(objectId));
    if (!packageIds?.length) return;
    // 选中与 hash：单包落在该包（详情/分享链接需要一个确定目标）；**多包不预设
    // 首个包**（#67：旧实现反查到多包时选中条/详情目标恒取 packageIds[0]，业主
    // 想看的另一个包被静默替换）——
    //  - 多包 → 打开流程图，全部节点标出 + 「同属 N 个包」提示，由业主点节点选；
    //  - 单包且流程图正开着 → 留在流程图反查高亮（选中条即详情摘要，「完整详情」一键可达，
    //    切去详情页会让刚标亮的节点消失，双向联动就断了）；
    //  - 单包且流程图没开 → 维持 #49 行为：打开详情页。
    // 2026-11-03 浏览器复验缺陷 B：**先导航、后写选中**。旧顺序 set→navigate，
    // set 的 replaceState 会把当前 3D 页历史条目改写成 #pkg=…，而深链规则
    // （pkg 无 approval 参数 = 开审批 detail）会在返回时把它重新解释成审批页——
    // 用户被弹回审批页、要退两次。先 push 审批条目、再在其上 replace 选中，
    // 3D 条目永不被染指，返回键一步回 3D。
    if (packageIds.length > 1) {
      // 多包共用：进流程图全部标出 + 「同属 N 个包」提示，由业主点选（不静默取首个）
      this.navigateToApproval('flow');
      this.flowChartPanel?.highlightPackages(packageIds);
    } else if (this.approvalView === 'flow') {
      this.flowChartPanel?.highlightPackages(packageIds);
    } else {
      this.navigateToApproval('detail');
    }
    if (packageIds.length > 1) {
      // #67：选中态不预设首个包。navigateToApproval 已把地址栏里的选中（深链或
      // 业主上次选择）经 restoreFromHash 恢复进 store——它若仍命中本轮反查集合
      // 就保留（= 记住用户上次选择，不用重新点）；否则清空，选中条显示「还没有
      // 选中 + 反查提示」，由业主点节点选。清空也顺带把 hash 里无关的旧 pkg 抹掉。
      const currentPackageId = this.scheduleSelection?.get().packageId ?? null;
      if (!currentPackageId || !packageIds.includes(currentPackageId)) {
        this.scheduleSelection?.set({packageId: null, checkId: null});
      }
    } else {
      // 选中与 hash 落在首个包（详情/分享链接需要一个确定目标）
      this.scheduleSelection?.set({packageId: packageIds[0], checkId: null});
    }
  }

  // ─── 顶栏收敛：图层抽屉 / 告警聚合 / 弹出面板 ───
  // 编排只发生在 UI 层：这里通过各平级 setter 组合调用，不绕过它们碰场景或互相引用。

  /** 检视层 ready/active 谓词：图层抽屉与命令注册表共用，禁止两处各写一份。 */
  private buildLayerDescriptors(): LayerDescriptor[] {
    return [
      { key: 'mep_overview', isReady: () => this.hvacCoordinationState === 'ready' || this.mepCoordinationReady, isActive: () => this.mepOverviewVisible },
      { key: 'mep_coordination', isReady: () => this.mepCoordinationReady, isActive: () => this.mepCoordinationVisible },
      { key: 'hvac', isReady: () => this.hvacCoordinationState === 'ready', isActive: () => this.hvacCoordinationVisible },
      { key: 'electrical_topology', isReady: () => this.electricalTopology !== null, isActive: () => this.electricalTopologyVisible || this.mepOverviewVisible },
      { key: 'wall_tile', isReady: () => this.wallTileState === 'ready', isActive: () => this.wallTileVisible },
      { key: 'paint', isReady: () => this.paintState === 'ready', isActive: () => this.paintVisible },
      { key: 'ceiling_zone', isReady: () => this.ceilingZoneState === 'ready', isActive: () => this.ceilingZoneVisible },
      { key: 'demolition_renovation', isReady: () => this.demolitionRenovationState === 'ready', isActive: () => this.demolitionRenovationVisible },
    ];
  }

  private setupLayersPanel(): void {
    this.layersPanel = new LayersPanel({
      layers: this.buildLayerDescriptors(),
      onClearAll: () => this.clearAllLayers(),
      onApplyCombo: (keys) => this.applyLayerCombo(keys),
      group: 'toolbar',
      onToggle: () => this.surfaceManager.toggle('layers'),
    });
    this.layersPanel.sync();
  }

  /**
   * 命令注册表：唯一命令源。顶栏（桌面）、tab bar（移动端）、命令面板、快捷键提示
   * 四处全部从这里渲染。run 一律委托上面的命令处理器，不重写业务逻辑；
   * 检视层的 available/getActive 与图层抽屉共用 buildLayerDescriptors() 谓词。
   */
  /** 刷新恢复：工作台开合与活跃页（瞬态不恢复——那些默认就是收起的）。 */
  private restorePersistedViewState(): void {
    const persisted = readViewState();
    this.previewWorkbench.onChange = (state) => writeViewState({
      workbenchOpen: state.open,
      workbenchPage: state.page,
    });
    if (persisted.workbenchOpen !== undefined) {
      // 有存档：严格遵从用户上次的开合（收起就不再自动展开）
      if (persisted.workbenchOpen) {
        this.previewWorkbench.setOpen(true);
        if (persisted.workbenchPage) this.previewWorkbench.activate(persisted.workbenchPage, false);
      }
    } else {
      // 无存档（首次访问）：DEC-2026-10-19-R05——自动展开材质页，铺向滑块首屏可见
      this.previewWorkbench.activate('material');
    }
    // 检视层组合：存档存在则启动自动恢复（替代手动点「上次组合」）
    const combo = this.layersPanel?.getSavedCombo() ?? [];
    if (combo.length > 0) {
      this.pendingComboRestore = combo;
      this.tryLayerComboRestore();
    }
  }

  /** 存档里的层全部就绪后才应用；未就绪则等 syncLayersSummary 再试。 */
  private tryLayerComboRestore(): void {
    const combo = this.pendingComboRestore;
    if (!combo) return;
    const descriptors = this.buildLayerDescriptors();
    const notReady = combo.filter((key) => {
      const d = descriptors.find((x) => x.key === key);
      return d ? !d.isReady() : false;
    });
    if (notReady.length > 0) return;
    this.pendingComboRestore = null;
    this.applyLayerCombo(combo);
  }

  /** 全局就绪指示：替代原先散落在按钮文案里的「：加载中」。 */
  private syncDataReadyChip(): void {
    const chip = document.getElementById('data-ready-chip');
    if (!chip) return;
    chip.hidden = this.readyState !== 'ready';
    chip.textContent = this.readyState === 'ready' ? '数据就绪' : '';
    chip.title = this.readyState === 'ready'
      ? '户型与检视层数据已加载；未就绪的检视层按钮保持禁用'
      : '';
  }

  private setupCommandRegistry(): void {
    const layerOf = (key: LayerKey) => this.buildLayerDescriptors().find((l) => l.key === key)!;
    const layerCommand = (key: LayerKey, label: string, engineeringNote: string, digit: string): Command => {
      const descriptor = layerOf(key);
      return {
        id: `layer.${key}`,
        label,
        engineeringNote,
        category: '检视',
        shortcut: { code: `Digit${digit}` },
        available: descriptor.isReady,
        unavailableReason: '该检视层数据未就绪',
        run: () => this.toggleLayerByKey(key),
        getActive: descriptor.isActive,
      };
    };

    this.commandRegistry.registerAll([
      // 视角
      {
        id: 'view.toggle_mode',
        label: '切换视角模式',
        engineeringNote: '轨道 ↔ 第一人称；第一人称需 pointer lock（移动端为拖拽+摇杆）',
        category: '视角',
        available: () => this.approvalView === null,
        unavailableReason: '审批页（全屏）打开时不可切视角——先返回 3D',
        shortcut: { code: 'KeyV' },
        run: () => this.toggleMode(),
      },
      {
        id: 'view.topdown',
        label: '俯视',
        engineeringNote: '正俯视平面图（T）',
        category: '视角',
        shortcut: { code: 'KeyT' },
        run: () => this.toggleTopDownView(),
      },
      {
        id: 'view.ceiling_xray',
        label: '吊顶透视',
        engineeringNote: '轨道模式下强制整片不画吊顶（边吊、空调带、窗帘盒一起）；相机高过屋顶看全屋时本来就会自动不画，进到室内默认实心',
        category: '视角',
        available: () => this.approvalView === null,
        unavailableReason: '审批页（全屏）打开时不可切换——先返回 3D',
        run: () => this.setCeilingXray(!this.houseScene.isCeilingXray()),
        getActive: () => this.houseScene.isCeilingXray(),
      },
      {
        id: 'overview.open',
        label: '总览菜单',
        engineeringNote: '布局切换 / 阶段方案 / 当前方案 / 窗帘 / 决策记录 / 预算 / 风险 / 归档',
        category: '视角',
        shortcut: { code: 'KeyM' },
        run: () => this.toggleOverviewMenu(),
        getActive: () => this.overviewMenu.isVisible(),
      },

      // 方案
      {
        id: 'scheme.export_dxf',
        label: '导出 DXF',
        engineeringNote: '施工图纸（单文件多图层、1:1 毫米、北朝上）；装配实现 shared/dxf/project-dxf.ts',
        category: '方案',
        run: () => { void this.handleExportDxf(); },
      },
      {
        // DEC-2026-10-19-R05「首屏显示地砖默认预演」的入口补全：铺向滑块在工作台
        // 「材质预演」页，画布优先默认收起工作台导致用户找不到；命令面板直达该页。
        id: 'material.floor_rotation',
        label: '地砖铺向',
        engineeringNote: '材质预演：地砖铺向 0°(南北向)↔90°(东西向)，仅临时预演，不改正式选材与铺贴',
        category: '方案',
        run: () => this.previewWorkbench.activate('material'),
      },

      // 检视
      layerCommand('mep_overview', '机电总览', '一键显示吊顶、点位、HVAC 与全部 MEP 路线', '1'),
      layerCommand('mep_coordination', '水电走向', 'MEP 实体路线：仅表示走向，非施工路径', '2'),
      layerCommand('hvac', '空调设备', 'HVAC 设备/约束（不显示实体路线）', '3'),
      layerCommand('electrical_topology', '电路归属', '电气回路归属：面板—回路—点位归属，非电缆/线管/施工路径', '4'),
      layerCommand('wall_tile', '贴砖', '贴砖检视态：厨卫已声明贴砖区（可见面蓝 / 遮蔽面橙）', '5'),
      layerCommand('paint', '涂漆', '涂漆检视态：已声明涂漆墙面（按房间外偏移避免共面）', '6'),
      layerCommand('ceiling_zone', '吊顶', '吊顶分区高亮：按 config/model/envelope/ceiling.yaml 逐分区声明上色', '7'),
      layerCommand('demolition_renovation', '拆改', '拆改检视层：红=拆除、橙=改造/找平、蓝=新砌；只读显示，不作为施工放线依据', '8'),
      {
        id: 'layer.clear_all',
        label: '关闭全部检视层',
        engineeringNote: '不覆盖「上次组合」存档',
        category: '检视',
        shortcut: { code: 'Digit0' },
        run: () => this.clearAllLayers(),
      },
      {
        id: 'layer.restore_combo',
        label: '恢复上次图层组合',
        engineeringNote: '恢复上一次保存的检视层组合',
        category: '检视',
        run: () => this.layersPanel?.applyLastCombo(),
      },

      // 环境
      {
        id: 'env.sunlight',
        label: '日照模拟',
        engineeringNote: '日期 / 时刻 / 播放 / 热力图',
        category: '环境',
        run: () => {
          this.envPopover?.close();
          this.setSunlightEnabled(!this.sunlightEnabled);
        },
        getActive: () => this.sunlightEnabled,
      },
      {
        id: 'env.humidity',
        label: '湿度风险',
        engineeringNote: '回南天窗口湿度风险',
        category: '环境',
        run: () => {
          void this.humidityOverlay?.toggle().then(() => {
            this.humidityButton?.sync();
            this.requestRender();
          });
        },
        getActive: () => this.humidityOverlay?.isActive() ?? false,
      },

      // 工具
      {
        id: 'tool.measurement',
        label: '测量',
        engineeringNote: '轨道模式点击两点测距',
        category: '工具',
        run: () => this.toggleMeasurementTool(),
        getActive: () => this.analysisTools.measurement.active,
      },
      {
        id: 'tool.lights',
        label: '室内灯光',
        engineeringNote: '室内照明总开关',
        category: '工具',
        shortcut: { code: 'KeyL' },
        available: () => this.interiorLighting !== null,
        unavailableReason: '室内灯光配置不可用',
        run: () => this.toggleInteriorLights(),
      },
      {
        id: 'tool.xray',
        label: '透视图',
        engineeringNote: 'X-ray 透视（轨道模式）',
        category: '工具',
        shortcut: { code: 'KeyX' },
        available: () => this.houseScene.mode === 'orbit',
        unavailableReason: '仅轨道模式可用',
        run: () => this.toggleSeeThroughView(),
      },
      {
        id: 'tool.curtains',
        label: '全屋窗帘',
        engineeringNote: '循环 open → privacy → blackout',
        category: '工具',
        shortcut: { code: 'KeyC' },
        run: () => this.cycleCurtainState(),
      },
      {
        id: 'tool.annotations',
        label: '标注标签',
        engineeringNote: '问题标注标签显隐',
        category: '工具',
        shortcut: { code: 'KeyP' },
        run: () => this.toggleAnnotations(),
        getActive: () => this.annotationGroupVisible,
      },

      // 设置
      {
        id: 'settings.glass_fidelity',
        label: '玻璃质感',
        engineeringNote: '高保真玻璃 transmission：draw call 翻倍，仅导出/取证时开启',
        category: '设置',
        run: () => this.setGlassHighFidelity(!this.houseScene.getGlassHighFidelity()),
        getActive: () => this.houseScene.getGlassHighFidelity(),
      },
      {
        id: 'settings.render_quality',
        label: '遮蔽与轮廓线',
        engineeringNote: 'GTAO 接触遮蔽 + 深度/法线轮廓线；桌面默认开启，触屏默认关闭',
        category: '设置',
        run: () => this.setRenderQuality(this.houseScene.getRenderQuality() === 'enhanced' ? 'plain' : 'enhanced'),
        getActive: () => this.houseScene.getRenderQuality() === 'enhanced',
      },

      // 工程（第一人称编辑态；桌面专属约束在 Step 4 由 available 收紧）
      {
        id: 'edit.furniture_panel',
        label: '家具面板',
        engineeringNote: '选择家具类型进入摆放模式',
        category: '工程',
        shortcut: { code: 'KeyB' },
        available: () => this.houseScene.mode === 'first-person' && !this.capabilities.touchPrimary,
        unavailableReason: this.capabilities.touchPrimary ? '编辑功能仅桌面端可用' : '仅第一人称模式可用',
        run: () => this.toggleFurniturePanel(),
      },
      {
        id: 'edit.place_point',
        label: '新增电气/给排水点位',
        engineeringNote: '进入点位摆放模式',
        category: '工程',
        shortcut: { code: 'KeyE' },
        available: () => this.houseScene.mode === 'first-person' && !this.capabilities.touchPrimary,
        unavailableReason: this.capabilities.touchPrimary ? '编辑功能仅桌面端可用' : '仅第一人称模式可用',
        run: () => this.togglePlacementPanel(),
      },
      {
        id: 'edit.drag',
        label: '拖拽选中物体',
        engineeringNote: '第一人称下拖拽准星对准的家具/点位',
        category: '工程',
        shortcut: { code: 'KeyG' },
        available: () => this.houseScene.mode === 'first-person' && !this.capabilities.touchPrimary,
        unavailableReason: this.capabilities.touchPrimary ? '编辑功能仅桌面端可用' : '仅第一人称模式可用',
        run: () => this.enterDragForHovered(),
      },
      {
        id: 'edit.delete_point',
        label: '删除选中点位',
        engineeringNote: '删除准星对准的电气/给排水点位',
        category: '工程',
        shortcut: { code: 'Delete' },
        available: () => this.houseScene.mode === 'first-person' && !this.capabilities.touchPrimary,
        unavailableReason: this.capabilities.touchPrimary ? '编辑功能仅桌面端可用' : '仅第一人称模式可用',
        run: () => { void this.deleteHoveredPoint(); },
      },
      // 自装交互审批（2026-11-02；2026-11-11 issue #202 S2 加甘特）：审批页各一条命令，
      // run 委托 navigateToApproval（路由 → UI 的统一入口）。
      {
        id: 'approval.next_action',
        label: '审批：下一步干什么',
        engineeringNote: 'next-action 视图：就绪包/待拍板门禁/待询价/等外部方，按解除下游排序；数据与 npm run verify:schedule 同源',
        category: '工程',
        run: () => this.navigateToApproval('next_action'),
        getActive: () => this.approvalView === 'next_action',
      },
      {
        id: 'approval.schedule',
        label: '审批：进度图与门禁图',
        engineeringNote: '一期包链进度 + 决策门禁/CI 口径（两个模式不合成一张）；点包高亮 3D 范围',
        category: '工程',
        run: () => this.navigateToApproval('schedule'),
        getActive: () => this.approvalView === 'schedule',
      },
      {
        id: 'approval.detail',
        label: '审批：包详情',
        engineeringNote: '选中工作包的检查项/证据/物料三档/阻塞/付款节点/审计史；选中态可发链接（#pkg=…）',
        category: '工程',
        run: () => this.navigateToApproval('detail'),
        getActive: () => this.approvalView === 'detail',
      },
      {
        id: 'approval.flow_chart',
        label: '审批：依赖流程图',
        engineeringNote: '一期包级依赖图：并行/汇合/阻塞一眼可见；点节点高亮 3D，点 3D 对象反向标亮节点（多包全标）',
        category: '工程',
        run: () => this.navigateToApproval('flow'),
        getActive: () => this.approvalView === 'flow',
      },
      {
        id: 'approval.gantt',
        label: '审批：动态甘特',
        engineeringNote: '区间条画 baseline/forecast 的 min–max 上下界（不是单值条）；无锚点时横轴为「第 N 工作日」、不造年月日；what-if 为演算视图，固定水印「非计划，落配置走 AI 会话/PR」；点条只写共享选中，不做 3D 高亮',
        category: '工程',
        run: () => this.navigateToApproval('gantt'),
        getActive: () => this.approvalView === 'gantt',
      },
      {
        id: 'approval.roles',
        label: '审批：角色工作台',
        engineeringNote: '按角色分组待办检查/待确认协调/现场冲突；冲突分两级——同角色 onsite 同日双现场（都已确认）才算冲突，未确认的窗口重叠只标潜在（§16.4）；协调是到场要求不是门禁输入；点行只写共享选中，不做 3D 高亮',
        category: '工程',
        run: () => this.navigateToApproval('roles'),
        getActive: () => this.approvalView === 'roles',
      },
      {
        id: 'approval.calendar',
        label: '审批：协调日历',
        engineeringNote: '按工作日列画 coordination 条目（onsite/remote/notify 三类 chip，颜色旁恒有文字）；chip 位置 = 所属包 forecast 潜在窗口，无锚点时只标「第 N 工作日」、不造年月日；site_pending 约束标「待定」；点条幅只写共享选中，不做 3D 高亮',
        category: '工程',
        run: () => this.navigateToApproval('calendar'),
        getActive: () => this.approvalView === 'calendar',
      },
    ]);

    window.addEventListener('command-unavailable', ((e: CustomEvent<{ label?: string; reason?: string }>) => {
      const label = e.detail?.label ?? '命令';
      const reason = e.detail?.reason;
      this.showToast(reason ? `${label}：${reason}` : `${label}当前不可用`);
    }) as EventListener);
  }

  /**
   * 控制面注册：一次只开一个、点画布即收、可钉住、Esc 一键清场。
   * 只编排开合——各面板的 open/close/isOpen 由既有组件提供，element id 与
   * body class 契约不变。命令面板/家具/点位面板用自建容器（固定 id）。
   */
  private setupSurfaces(): void {
    this.viewPopover = new Popover('view-toggle-btn', 'view-panel', { group: 'toolbar', onToggle: () => this.surfaceManager.toggle('view') });
    document.getElementById('view-orbit-btn')?.addEventListener('click', () => {
      if (this.houseScene.isTopDown()) this.toggleTopDownView();
      else if (this.houseScene.mode !== 'orbit') this.toggleMode();
      this.surfaceManager.close('view');
      this.syncViewPanelOptions();
    });
    document.getElementById('view-fp-btn')?.addEventListener('click', () => {
      if (this.houseScene.mode !== 'first-person') this.toggleMode();
      this.surfaceManager.close('view');
      this.syncViewPanelOptions();
    });
    // 吊顶透视（2026-12-26 业主裁定：默认不透视，需要时再开）。它是视角的一部分，
    // 不进图层抽屉与「上次组合」存档——页面每次打开开关都是关的，吊顶只按
    // 「相机在屋顶面以下实心、高过屋顶面看全屋时不画」的默认走。
    document.getElementById('ceiling-xray-btn')?.addEventListener('click', () => {
      this.setCeilingXray(!this.houseScene.isCeilingXray());
      this.surfaceManager.close('view');
    });

    this.surfaceManager.registerAll([
      {
        id: 'scheme',
        slot: 'left-drawer',
        el: document.getElementById('scheme-panel'),
        toggleEl: document.getElementById('scheme-toggle-btn'),
        open: () => { this.schemePanel.setPanelOpen(true); this.syncSurfaceToggleButton('scheme'); },
        close: () => { this.schemePanel.setPanelOpen(false); this.syncSurfaceToggleButton('scheme'); },
        isOpen: () => this.schemePanel.isPanelOpen(),
      },
      {
        id: 'workbench',
        slot: 'right-dock',
        el: document.getElementById('right-panel-stack'),
        toggleEl: document.getElementById('workbench-reopen'),
        open: () => this.previewWorkbench.setOpen(true),
        close: () => this.previewWorkbench.setOpen(false),
        isOpen: () => this.previewWorkbench.isOpen(),
      },
      {
        id: 'overview',
        slot: 'modal',
        el: document.getElementById('overview-menu'),
        toggleEl: document.getElementById('overview-toggle-btn'),
        open: () => { void this.refreshOverviewData(); this.overviewMenu.show(); this.syncSurfaceToggleButton('overview'); },
        close: () => { this.overviewMenu.hide(); this.syncSurfaceToggleButton('overview'); },
        isOpen: () => this.overviewMenu.isVisible(),
      },
      {
        id: 'view',
        slot: 'popover',
        el: document.getElementById('view-panel'),
        toggleEl: document.getElementById('view-toggle-btn'),
        open: () => { this.viewPopover?.openPanel(); this.syncViewPanelOptions(); },
        close: () => this.viewPopover?.close(),
        isOpen: () => this.viewPopover?.isOpen() ?? false,
      },
      {
        id: 'layers',
        slot: 'popover',
        el: document.getElementById('layers-panel'),
        toggleEl: document.getElementById('layers-toggle-btn'),
        open: () => this.layersPanel?.open(),
        close: () => this.layersPanel?.close(),
        isOpen: () => this.layersPanel?.isOpen() ?? false,
      },
      {
        id: 'env',
        slot: 'popover',
        el: document.getElementById('env-panel'),
        toggleEl: document.getElementById('env-toggle-btn'),
        open: () => this.envPopover?.openPanel(),
        close: () => this.envPopover?.close(),
        isOpen: () => this.envPopover?.isOpen() ?? false,
      },
      {
        id: 'alerts',
        slot: 'popover',
        el: document.getElementById('alerts-panel'),
        toggleEl: document.getElementById('alerts-toggle-btn'),
        open: () => this.alertsPopover?.openPanel(),
        close: () => this.alertsPopover?.close(),
        isOpen: () => this.alertsPopover?.isOpen() ?? false,
      },
      {
        id: 'settings',
        slot: 'popover',
        el: document.getElementById('settings-panel'),
        toggleEl: document.getElementById('settings-toggle-btn'),
        open: () => this.settingsPopover?.openPanel(),
        close: () => this.settingsPopover?.close(),
        isOpen: () => this.settingsPopover?.isOpen() ?? false,
      },
      {
        id: 'palette',
        slot: 'modal',
        el: document.getElementById('command-palette'),
        open: () => this.commandPalette.show(),
        close: () => this.commandPalette.hide(),
        isOpen: () => this.commandPalette.isVisible(),
      },
      {
        id: 'furniture',
        slot: 'panel',
        el: document.getElementById('furniture-panel'),
        open: () => this.furniturePanel.show(),
        close: () => this.furniturePanel.hide(),
        isOpen: () => this.furniturePanel.isVisible(),
      },
      {
        id: 'placement',
        slot: 'panel',
        el: document.getElementById('placement-panel'),
        open: () => this.placementPanel.show(),
        close: () => this.placementPanel.hide(),
        isOpen: () => this.placementPanel.isVisible(),
      },
    ]);

    // 钉住 / 收起按钮（index.html 各表面头部，data-surface-pin / data-surface-close）
    document.querySelectorAll<HTMLButtonElement>('[data-surface-pin]').forEach((btn) => {
      const id = btn.getAttribute('data-surface-pin')!;
      btn.addEventListener('click', () => {
        const pinned = !this.surfaceManager.isPinned(id);
        this.surfaceManager.setPinned(id, pinned);
        btn.classList.toggle('pinned', pinned);
        btn.title = pinned ? '已钉住：点画布不收起（Esc 仍可收）' : '钉住：点画布不收起（Esc 仍可收）';
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-surface-close]').forEach((btn) => {
      const id = btn.getAttribute('data-surface-close')!;
      btn.addEventListener('click', () => this.surfaceManager.close(id));
    });

    // 方案/总览工具栏入口：没有 Popover 承载 onToggle，直接挂管理器 toggle
    //（2026-10-27 review 修复：这两个按钮此前只作了 toggleEl 声明，从未挂监听）
    document.getElementById('scheme-toggle-btn')?.addEventListener('click', () => {
      this.surfaceManager.toggle('scheme');
    });
    document.getElementById('overview-toggle-btn')?.addEventListener('click', () => {
      this.surfaceManager.toggle('overview');
    });

    // 画布清场改 tap 判别（2026-10-27 review 修复）：拖拽旋转/环轨进行中的
    // 面板不再被误收——按下只记录，抬起时判定 tap 才清场。
    // 两个监听都挂「捕获阶段」（第三参 true）：document 捕获先于 canvas 目标阶段执行，
    // 于是「先清场、后拾取」。若用默认冒泡，canvas 的 pointerup → pickAt →
    // previewWorkbench.activate('object') 会先在目标阶段把工作台打开，事件继续冒泡到
    // document 才触发 dismissTransient，刚打开的对象信息被瞬间关掉（点击对象菜单闪退）。
    // ownsTarget 豁免对捕获同样有效：点表面内部或其开关不清场，交给自身 toggle 逻辑。
    document.addEventListener('pointerdown', (e: PointerEvent) => this.surfaceDismissIntent.begin(e.clientX, e.clientY), true);
    document.addEventListener('pointerup', (e: PointerEvent) => {
      if (this.surfaceDismissIntent.end(e.clientX, e.clientY) !== 'tap') return;
      this.surfaceManager.dismissTransient(e.target);
    }, true);

    // 移动端 tab bar：与桌面顶栏同一套 surface id，入口两端共用
    const tabBarRoot = document.getElementById('mobile-tabbar');
    if (tabBarRoot) {
      this.mobileTabBar = new MobileTabBar({
        root: tabBarRoot,
        onSurface: (id) => {
          // 'approval' 不是 SurfaceManager 的 surface（审批页是右侧动态面板，
          // 不走 slot 互斥模型）——自装交互审批 2026-11-02 在此分流。
          if (id === 'approval') {
            this.toggleApprovalView();
          } else {
            this.surfaceManager.toggle(id);
          }
          this.mobileTabBar?.sync();
        },
        onPalette: () => this.surfaceManager.toggle('palette'),
        isSurfaceOpen: (id) => (id === 'approval' ? this.approvalView !== null : this.surfaceManager.isOpen(id)),
        getAlertsCount: () => this.getAlertsTotal(),
      });
    }

    // 输入能力 → body.mobile-chrome：CSS 与 JS 共用同一判定（触摸主输入或窄视口）
    // 虚拟摇杆（移动端第一人称）：输出映射进 fpController 的 MovementKeys
    const appRoot = document.getElementById('app');
    if (appRoot && !this.virtualJoystick) {
      this.virtualJoystick = new VirtualJoystick(appRoot);
      this.virtualJoystick.onChange = (x, y) => this.fpController.setStickVector(x, y);
    }
    this.capabilities = readCapabilities();
    this.applyCapabilities(this.capabilities);
    this.unsubscribeCapabilities = subscribeCapabilities((caps) => {
      this.capabilities = caps;
      this.applyCapabilities(caps);
    });
  }

  /** 第一人称的触屏控件：摇杆显隐 + 触摸转向开关（仅触摸主输入）。 */
  private syncFirstPersonTouchControls(): void {
    const touch = this.capabilities.touchPrimary;
    this.fpController.setTouchLookEnabled(touch);
    this.virtualJoystick?.setVisible(touch && this.houseScene.mode === 'first-person');
  }

  private applyCapabilities(caps: InputCapabilities): void {
    const mobile = isMobileChrome(caps);
    document.body.classList.toggle('mobile-chrome', mobile);
    this.mobileTabBar?.setVisible(mobile);
    this.mobileTabBar?.sync();
    this.syncFirstPersonTouchControls();
    this.syncViewPanelOptions();
    this.updateModeIndicator();
  }

  private setupToolbarPopovers(): void {
    this.envPopover = new Popover('env-toggle-btn', 'env-panel', { group: 'toolbar', onToggle: () => this.surfaceManager.toggle('env') });
    this.alertsPopover = new Popover('alerts-toggle-btn', 'alerts-panel', { group: 'toolbar', onToggle: () => this.surfaceManager.toggle('alerts') });
    this.settingsPopover = new Popover('settings-toggle-btn', 'settings-panel', { group: 'toolbar', onToggle: () => this.surfaceManager.toggle('settings') });
    document.getElementById('alert-row-mep')?.addEventListener('click', () => {
      this.setMepCoordinationLayerVisible(true);
    });
    document.getElementById('alert-row-electrical')?.addEventListener('click', () => {
      this.setElectricalTopologyVisible(true);
    });
    this.syncAlertsSummary();
  }

  private syncLayersSummary(persist = false): void {
    // 全关/恢复组合期间抑制持久化：清空不是一次"手动组合"，不应覆盖「上次组合」存档
    this.layersPanel?.sync(persist && !this.layerComboSuppressed);
    this.tryLayerComboRestore();
  }

  /** 顶栏 ⚠ 徽章：聚合 MEP lint 与电气回路 lint 的告警计数（口径不同，明细在面板里分列）。 */
  private getAlertsTotal(): number {
    const mepCounts = this.mepLintResult?.counts;
    const elecCounts = this.electricalTopology?.lint?.counts;
    return (mepCounts?.errors ?? 0) + (mepCounts?.warnings ?? 0) + (elecCounts?.warnings ?? 0);
  }

  private syncAlertsSummary(): void {
    const mepCounts = this.mepLintResult?.counts;
    const elecCounts = this.electricalTopology?.lint?.counts;
    const mepErrors = mepCounts?.errors ?? 0;
    const mepWarnings = mepCounts?.warnings ?? 0;
    const elecWarnings = elecCounts?.warnings ?? 0;
    const total = mepErrors + mepWarnings + elecWarnings;
    const btn = document.getElementById('alerts-toggle-btn');
    if (btn) {
      btn.hidden = total === 0;
      btn.classList.toggle('alerts-error', mepErrors > 0);
      btn.title = mepErrors > 0
        ? `检视层问题：MEP lint error ${mepErrors} / warning ${mepWarnings}；电气回路 warning ${elecWarnings}`
        : `检视层问题：MEP lint warning ${mepWarnings}；电气回路 warning ${elecWarnings}`;
    }
    const countEl = document.getElementById('alerts-count');
    if (countEl) countEl.textContent = String(total);
    const mepDetail = document.getElementById('alert-mep-detail');
    if (mepDetail) {
      mepDetail.textContent = mepCounts
        ? `✗ ${mepErrors} · ⚠ ${mepWarnings} · 路线 resolved ${mepCounts.resolvedRoutes}/${mepCounts.routes}`
        : '未就绪';
    }
    const elecDetail = document.getElementById('alert-electrical-detail');
    if (elecDetail) {
      elecDetail.textContent = elecCounts
        ? `${elecCounts.circuits} 条回路 · ⚠ ${elecWarnings} · 未覆盖 ${elecCounts.uncoveredPoints}`
        : '未就绪';
    }
    this.mobileTabBar?.sync();
  }

  /** 视角面板选项的激活态（轨道/第一人称/吊顶透视；俯视由 TopDownButton 自己同步）。 */
  private syncViewPanelOptions(): void {
    document.getElementById('view-orbit-btn')?.classList.toggle('on', this.houseScene.mode === 'orbit' && !this.houseScene.isTopDown());
    document.getElementById('view-fp-btn')?.classList.toggle('on', this.houseScene.mode === 'first-person');
    const xrayOn = this.houseScene.isCeilingXray();
    const xrayButton = document.getElementById('ceiling-xray-btn');
    xrayButton?.classList.toggle('on', xrayOn);
    xrayButton?.setAttribute('aria-pressed', String(xrayOn));
  }

  /** 全关：逐个调用平级 setter；未就绪的层由 setter 自身的 ready 钳制兜住。不覆盖「上次组合」存档。 */
  private clearAllLayers(): void {
    this.layerComboSuppressed = true;
    try {
      this.setMepOverviewVisible(false);
      this.setMepCoordinationLayerVisible(false);
      this.setHvacCoordinationVisible(false);
      this.setElectricalTopologyVisible(false);
      this.setWallTileInspectionVisible(false);
      this.setPaintInspectionVisible(false);
      this.setCeilingZoneHighlightVisible(false);
      this.setDemolitionRenovationVisible(false);
      this.setElementStateHighlightVisible(false);
    } finally {
      this.layerComboSuppressed = false;
    }
    this.syncLayersSummary();
  }

  private applyLayerCombo(keys: LayerKey[]): void {
    this.clearAllLayers();
    this.layerComboSuppressed = true;
    try {
      for (const key of keys) this.toggleLayerByKey(key, { announce: false });
    } finally {
      this.layerComboSuppressed = false;
    }
    this.syncLayersSummary(true);
  }

  private toggleLayerByKey(key: LayerKey, opts: { announce?: boolean } = {}): void {
    const announce = opts.announce ?? true;
    switch (key) {
      case 'mep_overview': this.setMepOverviewVisible(!this.mepOverviewVisible); return;
      case 'mep_coordination': this.setMepCoordinationLayerVisible(!this.mepCoordinationVisible); return;
      case 'hvac': this.setHvacCoordinationVisible(!this.hvacCoordinationVisible); return;
      case 'electrical_topology': this.setElectricalTopologyVisible(!this.electricalTopologyVisible); return;
      case 'wall_tile': this.setWallTileInspectionVisible(!this.wallTileVisible, announce); return;
      case 'paint': this.setPaintInspectionVisible(!this.paintVisible, announce); return;
      case 'ceiling_zone': this.setCeilingZoneHighlightVisible(!this.ceilingZoneVisible, announce); return;
      case 'demolition_renovation': this.setDemolitionRenovationVisible(!this.demolitionRenovationVisible, announce); return;
    }
  }

  private setupMepCoordinationButton(): void {
    const overviewButton = document.getElementById('mep-overview-btn') as HTMLButtonElement | null;
    overviewButton?.addEventListener('click', () => {
      this.setMepOverviewVisible(!this.mepOverviewVisible);
    });
    const button = document.getElementById('mep-coordination-btn') as HTMLButtonElement | null;
    if (!button) return;
    button.addEventListener('click', () => {
      this.setMepCoordinationLayerVisible(!this.mepCoordinationVisible);
    });
    document.getElementById('mep-bends-toggle')?.addEventListener('change', (event) => {
      this.houseScene.setMepBendsVisible((event.target as HTMLInputElement).checked);
    });
  }

  /** 机电总览：组合层（吊顶+点位+HVAC+MEP 路线），顺带压亮电气回路，但不动用户对回路的独立开关意图。 */
  private setMepOverviewVisible(visible: boolean): void {
    this.mepOverviewVisible = visible;
    this.houseScene.setMepOverviewVisible(this.mepOverviewVisible, this.hvacCoordinationState === 'ready' || this.mepCoordinationReady);
    if (this.electricalTopology) {
      this.houseScene.setElectricalTopologyVisible(this.mepOverviewVisible || this.electricalTopologyVisible);
      this.syncElectricalTopologyButton();
    }
    const overviewButton = document.getElementById('mep-overview-btn') as HTMLButtonElement | null;
    overviewButton?.classList.toggle('active', this.mepOverviewVisible);
    if (overviewButton) overviewButton.textContent = this.mepOverviewVisible ? '退出机电总览' : '机电总览';
    this.syncLayersSummary(true);
    this.requestRender();
  }

  /** MEP 协调（实体水电 + HVAC 路线）：独立检视层。 */
  private setMepCoordinationLayerVisible(visible: boolean): void {
    this.mepCoordinationVisible = this.mepCoordinationReady && visible;
    this.houseScene.setMepCoordinationVisible(this.mepCoordinationVisible);
    const controls = document.getElementById('mep-coordination-controls');
    if (controls) controls.hidden = !this.mepCoordinationVisible;
    const button = document.getElementById('mep-coordination-btn') as HTMLButtonElement | null;
    button?.classList.toggle('active', this.mepCoordinationVisible);
    if (button) this.setButtonLabel(button, this.mepCoordinationVisible ? '水电走向 · 显示中' : '水电走向');
    this.syncLayersSummary(true);
    this.requestRender();
  }

  private setupElectricalTopologyButton(): void {
    const button = document.getElementById('electrical-topology-btn') as HTMLButtonElement | null;
    if (!button) return;
    button.addEventListener('click', () => {
      this.setElectricalTopologyVisible(!this.electricalTopologyVisible);
    });
    this.syncElectricalTopologyButton();
  }

  private setElectricalTopologyVisible(visible: boolean): void {
    if (!this.electricalTopology) return;
    this.electricalTopologyVisible = visible;
    this.houseScene.setElectricalTopologyVisible(this.mepOverviewVisible || this.electricalTopologyVisible);
    this.syncElectricalTopologyButton();
    this.syncLayersSummary(true);
    this.requestRender();
  }

  private syncElectricalTopologyButton(): void {
    const button = document.getElementById('electrical-topology-btn') as HTMLButtonElement | null;
    const controls = document.getElementById('electrical-topology-controls');
    if (!button) return;
    const ready = this.electricalTopology !== null;
    button.disabled = !ready;
    const effectivelyVisible = ready && (this.electricalTopologyVisible || this.mepOverviewVisible);
    button.classList.toggle('active', effectivelyVisible);
    this.setButtonLabel(button, !ready
      ? '电路归属：未就绪'
      : effectivelyVisible ? '电路归属 · 开' : '电路归属');
    if (!ready) {
      const badge = document.getElementById('electrical-topology-badge');
      if (badge) badge.hidden = true;
    }
    if (controls) controls.hidden = !effectivelyVisible;
    this.syncLayersSummary();
  }

  private setButtonLabel(button: HTMLButtonElement, text: string): void {
    const label = typeof button.querySelector === 'function' ? button.querySelector('.btn-label') : null;
    if (label) label.textContent = text;
    else button.textContent = text;
  }

  private setupElectricalTopologyControls(topology: ElectricalTopology): void {
    const controls = document.getElementById('electrical-topology-controls');
    const toggles = document.getElementById('electrical-topology-purpose-toggles');
    if (!controls || !toggles) return;
    toggles.replaceChildren();
    const labels: Record<ElectricalCircuitPurpose, string> = { lighting: '照明', hvac_power: '空调电源', dedicated_load: '专用负载', ordinary_power: '普通功能电源' };
    for (const purpose of Object.keys(labels) as ElectricalCircuitPurpose[]) {
      const label = document.createElement('label');
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = true;
      input.addEventListener('change', () => this.houseScene.setElectricalTopologyPurposeVisible(purpose, input.checked));
      label.append(input, ` ${labels[purpose]}`); toggles.append(label);
    }
    const summary = document.getElementById('electrical-topology-render-summary');
    const counts = this.houseScene.getElectricalTopologySummary();
    const skipped = counts.skippedEdges + counts.skippedPanels;
    if (summary) summary.textContent = `面板 ${counts.panels} · 回路 ${counts.circuits} · 负载归属 ${counts.edges}${skipped ? ` · 跳过 ${skipped}（面板 ${counts.skippedPanels}/成员 ${counts.skippedEdges}，原因见控制台）` : ''}`;
    // 跳过原因显形（issue #98 S3）：定位解算失败的点位不进回路图，但绝不静默——
    // 每个跳过都带诊断文本，修复配置（along/宿主墙/家具摆位）后重建即恢复。
    for (const diagnostic of this.houseScene.getElectricalTopologyDiagnostics()) {
      console.warn(`[electrical-topology] ${diagnostic}`);
    }
    const legend = document.getElementById('electrical-topology-legend');
    if (legend) legend.textContent = '颜色：照明/空调电源/专用负载/普通功能电源；状态：已确认关系/提议关系/待确认关系';
    controls.hidden = true;
  }

  private setupMepLayerControls(config: MepCoordination): void {
    const container = document.getElementById('mep-layer-toggles');
    if (!container) return;
    container.replaceChildren();
    for (const [layer, definition] of Object.entries(config.layers)) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      const swatch = document.createElement('span');
      swatch.className = 'mep-layer-swatch';
      swatch.style.backgroundColor = definition.color;
      input.addEventListener('change', () => this.houseScene.setMepLayerVisible(layer as MepCoordination['routes'][number]['layer'], input.checked));
      label.append(input, swatch, ` ${definition.label}`);
      container.append(label);
    }
    const summary = document.getElementById('mep-route-summary');
    if (summary) {
      const counts = this.houseScene.getMepStatusSummary();
      summary.textContent = `路线 ${counts.confirmed + counts.inferred + counts.pending + counts.requirement} 条：已确认 ${counts.confirmed} · 推断 ${counts.inferred} · 待确认 ${counts.pending} · 要求/候选 ${counts.requirement}`;
    }
    const legend = document.getElementById('mep-status-legend');
    if (legend) {
      legend.replaceChildren();
      const entries = [
        ['confirmed', '━ 已确认 · 实线实体'],
        ['inferred', '┄ 推断 · 虚线/标记'],
        ['pending', '┄ 待确认 · 低透明虚线'],
        ['requirement', '┄ 要求/候选 · 线框虚线'],
        ['reserve', '□ 增压泵预留位 · reserve-only（不装泵）'],
      ] as const;
      for (const [status, label] of entries) {
        const item = document.createElement('span');
        item.className = `mep-status ${status}`;
        item.textContent = label;
        legend.append(item);
      }
    }
  }

  private setMepCoordinationState(ready: boolean): void {
    this.mepCoordinationReady = ready;
    const button = document.getElementById('mep-coordination-btn') as HTMLButtonElement | null;
    const controls = document.getElementById('mep-coordination-controls');
    if (!button) return;
    if (!ready) {
      this.mepCoordinationVisible = false;
      this.houseScene.setMepCoordinationVisible(false);
      if (controls) controls.hidden = true;
      this.mepLintResult = null;
    }
    const mepLintBadge = document.getElementById('mep-lint-badge');
    if (mepLintBadge) renderMepLintBadge(mepLintBadge, this.mepLintResult);
    button.disabled = !ready;
    this.setButtonLabel(button, ready ? '水电走向' : '水电走向 · 未就绪');
    button.classList.toggle('active', this.mepCoordinationVisible);
    this.syncLayersSummary();
    this.syncAlertsSummary();
  }

  private setupExportDxfButton(): void {
    const btn = document.getElementById('export-dxf-btn');
    btn?.addEventListener('click', () => {
      void this.handleExportDxf();
    });
  }

  /**
   * 施工 DXF 导出（与 CLI npm run export:dxf 共用 shared/dxf/project-dxf.ts）。
   * render-facts（水路点位 + MEP 端点解析）与 mep-coordination 容错拉取：
   * 503/失败只降级对应图层（P-POINTS / M-* 为空 + warnings 显形），不阻断导出。
   */
  private async handleExportDxf(): Promise<void> {
    try {
      // projectData 缓存不再作为导出输入（十五审）：全部四路拉取失败时仍可导出骨架 + D-NOTES。
      // 全量新鲜拉取（codex 十二～十五审 blocking 系列）：projectData 是页面加载缓存，
      // 点位/家具/吊顶/几何的编辑都不回写——导出前重新拉服务端当前状态，杜绝混用新旧数据。
      // 项目 + 墙表同一次快照（#98 Tier 1，Codex 三审 blocking 快照重做）：
      // /api/project-snapshot 在同一次服务端 catalog 载入上拼装项目响应与顶层 walls，
      // 不再分两次拉 /api/project + /api/walls——两次拉取之间 AI 会话改墙时，旧项目
      // 配新墙表（或反之）会静默错位出图。其余端点（render-facts / furnishings /
      // config-status / topology / mep）仍各拉一次，各自的失败隔离口径不变。
      const [factsResponse, mepResponse, snapshotResponse, configStatusResponse, topologyResponse] = await Promise.all([
        fetch('/api/render-facts').then((response) => (response.ok ? response.json() : null)).catch(() => null),
        fetch('/api/mep-coordination').then((response) => (response.ok ? response.json() : null)).catch(() => null),
        fetch('/api/project-snapshot').then((response) => (response.ok ? response.json() : null)).catch(() => null),
        // 配置加载状态核验（codex 十六审 blocking）：loader 重载失败会保留上次成功数据且
        // render-facts 仍 200——HTTP 成功不等于数据新鲜，必须查 status。
        fetch('/api/config-status').then((response) => (response.ok ? response.json() : null)).catch(() => null),
        // 回路拓扑（issue #98 S3）：DXF 图上「点位属于哪条回路」的标注源（点位侧 circuit
        // 字段已退役，只认 topology 的 member_point_ids + controls）。缺它只丢回路标注。
        fetch('/api/electrical-topology').then((response) => (response.ok ? response.json() : null)).catch(() => null),
      ]);
      const configStatuses = (configStatusResponse?.configs ?? []) as Array<{ path?: string; status?: string }>;
      // 保守规则（codex 十六/十七/十八审 blocking 收口）：任何配置重载失败都不能假装数据
      // 新鲜——facts loader 是整包缓存（electrical/plumbing/ceiling/hvac/overrides/lighting
      // 任一失败整份 stale），geometry/overlay loader 同理。失败即隔离：facts 与几何全弃，
      // 只保留快照的 furnishingsAll + 完整 D-NOTES（四审 blocking 后 furnishings 不再直读
      // 磁盘，见下方）。config-status 本身失败同样不视为已核验。
      const configStatusTrusted = configStatusResponse !== null;
      const failedPaths = configStatuses.filter((item) => item.status === 'failed').map((item) => String(item.path ?? 'unknown'));
      const configReloadDegraded = !configStatusTrusted || failedPaths.length > 0;
      const factsStale = configReloadDegraded;
      const facts = !factsStale && factsResponse ? (factsResponse as ProjectRenderFacts) : null;
      const mepPayload = mepResponse as (MepCoordination & { lint?: MepLintResult }) | null;
      // 几何/overlay loader 重载失败同规则（codex 十八审 blocking）：隔离 projectHouse，
      // 不让旧墙体/旧洞口与新家具混装。
      const projectHouse: Partial<ProjectApiHouse> | undefined = (!configReloadDegraded && snapshotResponse !== null
        ? (snapshotResponse.house as Partial<ProjectApiHouse> | undefined) ?? undefined
        : undefined);
      // 与 App MEP 视图同款守卫（hvac.plans 缺失时端点解析必炸）：缺数据只降级 M-* 图层。
      // 家具声明与定位墙表来自同一份快照（#98 Tier 1，Codex 四审 blocking）：取快照
      // house.furnishingsAll（全量、不按阶段过滤，与顶层 walls 同一次 catalog 载入），
      // 不再另拉 /api/furnishings——两次请求之间墙起点移动、家具 along 同步补偿时，
      // 旧家具配新墙仍能合法解算、静默导出错误位置，config-status 全成功也识别不了
      // 这种跨批次组合。降级口径沿用十六/十七/十八审 carve-out：configReloadDegraded
      // 时几何与墙表隔离、furnishingsAll 仍保留——有墙锚的家具无墙可解、进 errors
      // fail-closed（一审 stale 墙用例钉住）；注意降级快照里的 furnishingsAll 是上次
      // 成功载入的旧表，绝对点位仍按旧值出图，图纸 D-NOTES 已声明 CONFIG RELOAD
      // FAILED + GEOMETRY NOT EXPORTED，降级仍画绝对家具本身是另一主题（旧直读口径
      // 同样如此），不在本次 blocking 范围内。
      // null 规范化为 undefined（codex 十五审 major）：null 会穿透 undefined 判空直接进
      // Object.entries 抛错，整次导出中止、缺失说明也无法交付。
      const furnishings: FurnishingsYaml | undefined = (
        snapshotResponse !== null
          ? (snapshotResponse.house?.furnishingsAll as FurnishingsYaml | undefined) ?? undefined
          : undefined
      );
      // 端点解析的宿主索引（issue #98 S1/S2）走 shared/placement-indexes.ts 单一产地（疗法②）：
      // 沿墙/挂载点位不再声明绝对 x/z，MEP 端点与 3D/DXF/lint 共用同一解算——墙几何取自本次
      // 快照顶层的 walls 全量表（含 suppressed 玻璃线，带 line_datum），与 house 来自同一份
      // catalog，家具宿主取自同一份快照的 house.furnishingsAll（全量，不按阶段过滤）。walls 缺省时
      // 回落 sceneElements 墙（旧行为）。几何不可得则 M-* 图层整体不导出（端点解不出比缺图更危险：
      // 路线会静默错位），由 D-NOTES 声明。
      // 墙表遵守同一配置可信性门禁（#98 Tier 1，Codex 一审 blocking）：模型几何重载失败后
      // 快照仍从保留上次成功数据的 catalog 返回 200——不隔离时旧墙表会与直读
      // 磁盘的新家具混装，along 仍合法就静默交付按旧几何定位的图纸。与 projectHouse 同规则。
      const anchorWalls: import('@shared/types').WallSegment[] | undefined = (
        !configReloadDegraded && snapshotResponse !== null && Array.isArray((snapshotResponse as { walls?: unknown }).walls)
          ? (snapshotResponse as { walls: import('@shared/types').WallSegment[] }).walls
          : undefined
      );
      const dxfPlacementIndexes = buildPlacementIndexes({
        geometry: {
          walls: (anchorWalls ?? ((projectHouse?.sceneElements ?? []) as PointWallElementInput[])
            .filter((element) => (element as { type?: string }).type === 'wall')) as PointWallElementInput[],
        },
        furnishings,
      });
      const mep = facts?.hvac?.plans && mepPayload && projectHouse?.sceneElements
        ? { coordination: mepPayload, sources: endpointSourcesFromFacts(facts, dxfPlacementIndexes.pointWalls, dxfPlacementIndexes.mountHosts) }
        : undefined;
      // 降级说明随图交付（codex 七审 major）：施工方拿到的 DXF 必须能区分「没设计」和「导出时接口失败」。
      // 家具全案口径后 PHASE 固定 full（3D 页面可能按阶段渲染，图内注明，codex 十一审 major）。
      const notes: string[] = ['PHASE: full (all furnishings; the 3D view may render a phase-filtered subset)'];
      if (!furnishings) notes.push('FURNISHINGS NOT EXPORTED: project-snapshot API failed at export time');
      if (!projectHouse) {
        notes.push(configReloadDegraded
          ? 'GEOMETRY/ROOMS/CEILINGS NOT EXPORTED: config reload failed — last-good server cache not trusted'
          : 'GEOMETRY/ROOMS/CEILINGS NOT EXPORTED: project-snapshot API failed at export time');
      }
      if (factsStale) notes.push('RENDER FACTS STALE: config reload failed — electrical/plumbing/ceilings/MEP NOT EXPORTED (server last-good cache not trusted)');
      if (!configStatusTrusted) notes.push('CONFIG STATUS UNVERIFIED: config-status API failed at export time');
      if (failedPaths.length > 0) notes.push(`CONFIG RELOAD FAILED: ${failedPaths.join(', ')} — affected layers excluded`);
      if (!facts) notes.push('PLUMBING NOT EXPORTED: render-facts API failed at export time');
      if (!mep) notes.push('MEP NOT EXPORTED: mep-coordination API failed at export time');
      if (!anchorWalls) notes.push(configReloadDegraded
        ? 'ANCHOR WALLS NOT EXPORTED: config reload failed — last-good server cache not trusted (furniture placement fell back to sceneElements walls, suppressed glass-line walls excluded)'
        : 'ANCHOR WALLS DEGRADED: project-snapshot API failed at export time — furniture placement fell back to sceneElements walls (suppressed glass-line walls excluded)');
      // 拉到的拓扑必须真的是拓扑（ circuits 数组）：接口降级/空响应时按缺失处理并随图声明，
      // 不把 `{}` 当电路表喂给装配器（那会让整次导出抛在解算器里）。
      const pointCircuitSources = (topologyResponse !== null && Array.isArray((topologyResponse as { circuits?: unknown }).circuits)
        ? (topologyResponse as PointCircuitTopologyLike)
        : undefined);
      if (!pointCircuitSources) notes.push('CIRCUIT LABELS NOT EXPORTED: electrical-topology API failed or returned no circuits at export time');
      const result = buildProjectDxf({
        house: {
          rooms: projectHouse?.rooms ?? undefined,
          furnishings,
          // 电气/水路/吊顶/MEP 全部来自本次拉取的 facts（codex 十二～十四审 blocking），
          // 几何来自本次 /api/project-snapshot（十五审）——任何一项不可得宁可缺图层并在 D-NOTES
          // 声明，也不混用页面缓存。
          electrical: facts?.electrical as never,
          // factsStale 时 projectHouse.ceilingZones 同样来自 stale facts 缓存（/api/project-snapshot
          // 的 ceilingZones 优先取 render-facts），不可兜底（codex 十六审 blocking）。
          ceilingZones: factsStale ? undefined : ((facts?.ceiling ?? projectHouse?.ceilingZones) ?? undefined) ?? undefined,
          // 定位基准墙全量（含 suppressed 玻璃线）：sceneElements 不含 suppressed 墙，
          // 玻璃线旁的落地家具墙锚在 DXF 里须同 3D/verify 一份墙段表解算（#98 Tier 1）。
          anchorWalls,
        },
        plumbing: facts?.plumbing,
        mep,
        pointCircuitSources,
        notes,
      });
      // 定位诊断 = 施工摆位/点位/路线不可得（issue #98：家具摆位、电气/给排水点位定位与
      // MEP 路线端点悬空同一 errors 通道）：与 CLI 同一口径，不交付缺件/错位/缺路线图纸。
      if (result.errors.length > 0) {
        for (const error of result.errors) console.error('[dxf] placement error:', error);
        throw new Error(`DXF 导出失败：${result.errors.length} 条定位诊断（${result.errors[0]}${result.errors.length > 1 ? ' 等' : ''}）`);
      }
      const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
      const url = URL.createObjectURL(new Blob([result.dxf], { type: 'application/dxf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `house-${stamp}.dxf`;
      a.click();
      URL.revokeObjectURL(url);
      if (result.warnings.length > 0) console.warn('[dxf] warnings:', result.warnings);
      const skipped = result.warnings.length > 0 ? `；${result.warnings.length} 条告警见控制台` : '';
      this.showToast(`DXF 已导出：${result.entityCount} 个实体、${result.layers.length} 图层${skipped}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DXF 导出失败';
      console.error(message, error);
      this.showToast(message);
    }
  }

  /**
   * 家具摆位诊断显形（issue #98 PR-3）：定位声明解析失败（断引用/越界/负净宽/mount 宿主缺失）
   * 的家具不会进场景。页面与 DXF 导出 / verify:furniture 同一口径——显形并指引 AI 会话修复，
   * 不静默少件；修复后重建即恢复。
   */
  private reportPlacementDiagnostics(): void {
    const diagnostics = this.houseScene.getPlacementDiagnostics();
    if (diagnostics.length === 0) return;
    console.error('[scene] furniture placement diagnostics:', diagnostics);
    const suffix = diagnostics.length > 1 ? ` 等 ${diagnostics.length} 条` : '';
    this.showToast(`家具摆位异常：${diagnostics[0]}${suffix}（请通过 AI 会话修复配置）`);
  }

  /**
   * 标注层定位诊断显形（issue #98「宽容读取 / 页面可显示问题并继续预览」，2026-11-10 修
   * Codex blocking）：AnnotationRenderer.planOf 解算失败的点位不再 throw 中断 load()，而是
   * 跳过该点并把原因记进它自己的诊断列表（不回落原点）。这里把「少画了哪些标注、为什么」
   * 显形到页面：console 清单 + toast 点名首个点位。权威判定仍在 verify 与正式 CAD/施工
   * 交付（那里对同样情况 fail-closed，严格输出）——页面只降级预览，不放松交付。
   * 调用点放在 refreshInfrastructure 内：初载 / 布局切换 / 阶段切换 / 异常恢复四条重建
   * 入口自动覆盖，将来新增入口也不会漏。
   */
  private reportAnnotationDiagnostics(): void {
    const diagnostics = this.annotationRenderer?.getPlacementDiagnostics() ?? [];
    if (diagnostics.length === 0) return;
    console.error('[annotations] placement diagnostics:', diagnostics);
    const first = diagnostics[0];
    const reason = first.reason.length > 80 ? `${first.reason.slice(0, 80)}…` : first.reason;
    const suffix = diagnostics.length > 1 ? ` 等 ${diagnostics.length} 条` : '';
    this.showToast(`标注定位异常：${first.pointId}（${reason}）${suffix}；该点未画标注，其余照常预览（请通过 AI 会话修复配置）`);
  }

  /**
   * 服务端交付闭合性诊断显形（issue #98「宽容读取」+ PR #122 深审修复）：/api/project 对
   * 闭合性失败返回 200 + placementClosureDiagnostics（不再 503 掐死页面）。页面在此显形
   * 「哪些点位缺哪个宿主、可能原因」并继续预览其余部分；正式 DXF 导出与模型验证脚本对
   * 同样的失败仍会报错（严格输出）——页面只降级预览，不放松交付。
   */
  private reportPlacementClosureDiagnostics(data: ProjectApiResponse | null | undefined): void {
    const diagnostics = data?.placementClosureDiagnostics;
    if (!diagnostics) return;
    console.error('[project] placement closure diagnostics:', diagnostics);
    const suffix = diagnostics.count > 1 ? ` 等 ${diagnostics.count} 条` : '';
    this.showToast(`交付闭合性异常：${diagnostics.violations[0] ?? ''}${suffix}（页面仅预览降级，正式导出/验证仍会失败；请通过 AI 会话修复配置）`);
  }

  private exitFurniturePlaceMode(): void {
    this.furniturePlaceMode = null;
    this.houseScene.hideGhost();
  }

  private exitInfrastructurePlaceMode(): void {
    this.infrastructurePlaceMode = null;
    this.houseScene.hideGhost();
  }

  private setupPlacementPanel(): void {
    this.placementPanel.onSelect((category, type) => {
      this.placementPanel.hide();
      this.infrastructurePlaceMode = { category, type };
      const { x: centerX, y: centerY } = this.getCanvasCenter();
      const pos = this.houseScene.getGroundPosition(centerX, centerY);
      if (pos) {
        this.houseScene.showGhost(pos.x, pos.z, 0, 'dining_chair');
        this.requestRender();
      }
    });
  }

  private setupDragHandlers(): void {
    this.fpController.setDragHandlers({
      onMove: (dx, dz) => {
        if (!this.fpController.isDragMode()) return;
        const rot = this.fpController.getDragRotation();
        const camera = this.houseScene.camera;
        const forward = new THREE.Vector3(0, 0, -1);
        forward.applyQuaternion(camera.quaternion);
        forward.y = 0;
        forward.normalize();
        const right = new THREE.Vector3(1, 0, 0);
        right.applyQuaternion(camera.quaternion);
        right.y = 0;
        right.normalize();
        const moveScale = 0.02;
        const mx = (forward.x * (-dz) + right.x * dx) * moveScale;
        const mz = (forward.z * (-dz) + right.z * dx) * moveScale;
        const pos = this.houseScene.getGhostPosition();
        if (pos) {
          const newX = pos.x + mx;
          const newZ = pos.z + mz;
          this.houseScene.updateGhostPosition(newX, newZ, rot);
          this.requestRender();
        }
      },
      onEnd: async (x, z, rotation) => {
        const objectId = this.fpController.getDraggedObjectId();
        if (!objectId) return;
        // 页面只读化（2026-11-04）：拖动只做本地预演，不回写配置——
        // 模型配置唯一写手是 AI 会话（AGENTS.md「页面只取证与体验」）。
        // 拖动只能经 enterDragForHovered 对家具/点位进入，故不再按 objectId 前缀二次判定
        // （稳定 id 如 gbath.vanity 无 furniture: 前缀，按前缀判会漏提示）。
        this.showToast('拖动为临时示意，松手即取消；要调整配置请通过 AI 会话');
        this.houseScene.hideGhost();
      },
    });
  }

  private setupEventHandlers(): void {
    this.stateSync.onSchemeChange((scheme: CurrentScheme) => {
      this.applyScheme(scheme);
      this.infoPanel.setScheme(scheme);
      this.overviewMenu.setScheme(scheme);
      this.requestRender();
    });

    this.stateSync.onPresentationStateChange((state) => this.applyCurtainPresentationState(state));

    this.stateSync.onVisualCommand((command) => {
      if (command.type === 'set_camera_target') {
        const payload = command.payload as { targetId: string };
        this.houseScene.setCameraTarget(payload.targetId);
      } else if (command.type === 'highlight_object') {
        const payload = command.payload as { objectId: string };
        this.houseScene.highlightObject(payload.objectId);
        this.requestRender();
      } else if (command.type === 'set_curtain_state') {
        const payload = command.payload as { roomId?: string; state: CurtainState };
        if (payload.roomId) this.houseScene.setRoomCurtainState(payload.roomId, payload.state);
        else this.houseScene.setAllCurtainStates(payload.state);
      }
    });

    this.stateSync.onOfflineChange((offline) => {
      this.offlineIndicator.setOffline(offline);
    });

    this.stateSync.onConfigError((errors) => {
      if (errors.length > 0) {
        this.showConfigErrorBanner(errors);
      } else {
        this.hideConfigErrorBanner();
      }
    });

    this.stateSync.onBudgetChange((budget) => {
      this.schemePanel.updateBudget(budget);
      // 涂漆区 toast 的顶面数字取自这里（paintBudgetPreview），轮询到新预算也要跟上。
      this.lastBudget = budget;
    });

    this.houseScene.setOnObjectClick((target) => {
      if (this.analysisTools.measurement.active) return;
      if (target.type === 'sliding_door') {
        this.toggleSlidingDoor(target.objectId.slice('sliding_door:'.length));
        return;
      }
      if (target.type === 'pocket_door') {
        const prefix = target.objectId.startsWith('single_pocket_door:') ? 'single_pocket_door:' : 'pocket_door:';
        this.togglePocketDoor(target.objectId.slice(prefix.length));
        return;
      }
      if (target.type === 'multi_panel_sliding_door_run') {
        this.toggleMultiPanelSlidingDoor(target.objectId);
        return;
      }
      // DEC-2026-10-27-R03：点检修口 → 面板开合 + 自动开 HVAC 协调层（吊顶半透明、机身包络可见）
      // + 高亮服务的内机；信息面板照常显示（服务哪台、尺寸、状态、只许放大不许缩小见 reason）。
      if (target.type === 'hvac_terminal' && target.objectId.startsWith('hvac:') && target.objectId.includes(':terminal:access_')) {
        this.houseScene.toggleAccessPanel(target.objectId);
        if (!this.hvacCoordinationVisible) this.setHvacCoordinationVisible(true);
      }
      this.infoPanel.showObject(target);
      this.previewWorkbench.activate('object');
      if (target.type === 'mep_coordination_route' && target.mep?.routeId) {
        this.houseScene.highlightMepRoute(String(target.mep.routeId));
      }
      if (target.type.startsWith('electrical_topology_')) {
        const circuitId = target.electricalTopology?.circuitIds[0];
        if (circuitId) this.houseScene.highlightElectricalCircuit(circuitId);
      }
      this.stateSync.postViewContext(target.objectId);
      // 自装交互审批（2026-11-02）：点 3D 对象 → 反查归属包 → 打开详情页（设计稿 §6）。
      // 只在对象确有归属时触发，不打扰既有信息面板行为。
      this.revealPackageForObject(target.objectId);
    });
  }

  private setupKeyboard(): void {
    document.addEventListener('keydown', (e: KeyboardEvent) => {
      this.requestRender();
      // 在输入框/可编辑元素中打字时不触发全局快捷键
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      // ── Special cases that need extra logic ──
      if (e.code === 'Escape') {
        // 控制面重构：表面开合全部走 SurfaceManager 一键清场（含钉住表面）；
        // 非表面动作（退出放置/拖拽模式）接力在后
        if (this.surfaceManager.dismissAll()) return;
        if (this.furniturePlaceMode) { this.exitFurniturePlaceMode(); return; }
        if (this.infrastructurePlaceMode) { this.exitInfrastructurePlaceMode(); return; }
        if (this.fpController.isDragMode()) { this.fpController.exitDragMode(); this.houseScene.hideGhost(); return; }
        // 2026-11-03 codex 审查 major：审批页是全屏表面，Esc 给个键盘出口——返回 3D
        if (this.approvalView !== null) { this.toggleApprovalView(); return; }
        return;
      }

      // 2026-11-03 codex 审查 major：审批页打开期间屏蔽场景快捷键——否则页内按
      // V 会切第一人称并请求指针锁定，鼠标被画布抓走、页内按钮全废。命令面板
      // （Shift+/，z 250 在审批页之上）不屏蔽：业主在审批页里仍要能叫命令。
      if (this.approvalView !== null && !(e.code === 'Slash' && e.shiftKey)) return;

      if (e.code === 'KeyV' && !e.repeat) {
        e.preventDefault();
        this.toggleMode();
        return;
      }

      // L 只负责灯（2026-10-26 去陷阱：旧行为在灯未就绪时变成测量，一个键两种
      // 含义）。测量改走命令面板/工具栏入口，不再占快捷键。
      if (shouldToggleInteriorLights(e.code, e.repeat)) {
        e.preventDefault();
        if (this.interiorLighting) this.toggleInteriorLights();
        else this.showToast('室内灯光配置不可用');
        return;
      }

      if (e.code === 'KeyM' && !e.repeat) {
        e.preventDefault();
        this.toggleOverviewMenu();
        return;
      }

      if (e.code === 'KeyT' && !e.repeat) {
        e.preventDefault();
        this.toggleTopDownView();
        return;
      }

      // ── 图层抽屉数字键（轨道模式）：1-8 开关对应检视层，0 全关 ──
      if (
        this.houseScene.mode === 'orbit'
        && !e.repeat
        && typeof e.code === 'string'
        && e.code.startsWith('Digit')
      ) {
        const digit = Number(e.code.slice('Digit'.length));
        if (!Number.isNaN(digit) && digit <= LAYER_KEYS.length) {
          e.preventDefault();
          if (digit === 0) this.clearAllLayers();
          else this.toggleLayerByKey(LAYER_KEYS[digit - 1]);
          return;
        }
      }

      if (shouldToggleSeeThrough(e.code, e.repeat, this.houseScene.mode)) {
        e.preventDefault();
        this.toggleSeeThroughView();
        return;
      }

      if (e.code === 'KeyC' && !e.repeat) {
        e.preventDefault();
        this.cycleCurtainState();
        return;
      }

      if (e.code === 'KeyP' && !e.repeat) {
        e.preventDefault();
        this.toggleAnnotations();
        return;
      }

      if (this.houseScene.mode === 'first-person' && !e.repeat) {
        if (e.code === 'BracketLeft') { e.preventDefault(); this.stepSensitivity(-1); return; }
        if (e.code === 'BracketRight') { e.preventDefault(); this.stepSensitivity(1); return; }

        if (e.code === 'KeyB') {
          e.preventDefault();
          this.toggleFurniturePanel();
          return;
        }

        if (e.code === 'KeyE') {
          e.preventDefault();
          this.togglePlacementPanel();
          return;
        }

        if (e.code === 'KeyG') {
          e.preventDefault();
          this.enterDragForHovered();
          return;
        }

        if (e.code === 'Delete') {
          e.preventDefault();
          void this.deleteHoveredPoint();
          return;
        }
      }

      if (e.code === 'Tab' && this.compareActive) {
        e.preventDefault();
        this.compareShowing = !this.compareShowing;
        if (this.compareShowing) {
          this.houseScene.applyCompareScheme();
        } else {
          this.stateSync.fetchScheme().then((s) => { if (s) this.applyScheme(s); });
        }
        return;
      }

      // ── Command palette toggle (shift + /) ──
      if (e.code === 'Slash' && e.shiftKey && !e.repeat) {
        e.preventDefault();
        this.surfaceManager.toggle('palette');
        return;
      }

      // ── Camera animation interrupt ──
      if (shouldInterruptCameraAnimation(
        this.houseScene.cameraAnimator.isAnimating(),
        this.houseScene.cameraAnimator.currentMode,
        e.code,
      )) {
        this.houseScene.cameraAnimator.interrupt();
      }
    });

    document.addEventListener('mousedown', (e: MouseEvent) => {
      this.requestRender();
      if (e.button !== 0) return;
      if (this.houseScene.mode === 'first-person' && !this.fpController.isLocked) {
        // 只有点击画布本身才重新锁定指针；点击面板/按钮等 UI 不应劫持鼠标
        if (e.target !== this.canvas) return;
        // 触摸主输入没有 pointer lock（iOS 完全不可用）：转向/摇杆路径不依赖它
        if (this.capabilities.touchPrimary) return;
        this.fpController.requestLock();
        return;
      }
      if (this.houseScene.mode === 'first-person' && this.fpController.isLocked) {
        this.handleCenterClick();
      }
    });
  }

  // ── 命令处理器：快捷键与命令面板共用同一实现，禁止两处各写一份 ──

  private toggleOverviewMenu(): void {
    // 走 SurfaceManager：modal 语义（打开时清场其它表面）与 Esc/画布清场才生效；
    // aria-expanded 同步在 surface 的 open/close 闭包里，所有路径共用
    this.surfaceManager.toggle('overview');
  }

  /** 方案/总览工具栏按钮的 aria-expanded 同步（这两个入口没有 Popover 代管）。 */
  private syncSurfaceToggleButton(id: 'scheme' | 'overview'): void {
    const btn = document.getElementById(id === 'scheme' ? 'scheme-toggle-btn' : 'overview-toggle-btn');
    btn?.setAttribute('aria-expanded', String(this.surfaceManager.isOpen(id)));
  }

  private toggleTopDownView(): void {
    this.houseScene.toggleTopDown();
    this.topDownButton?.sync();
  }

  private toggleSeeThroughView(): void {
    this.analysisTools.toggleSeeThrough();
    this.updateModeIndicator();
  }

  private toggleInteriorLights(): void {
    this.interiorLighting?.toggle();
    this.syncLightingPreviewPanel();
    this.houseScene.requestShadowUpdate();
  }

  private toggleMeasurementTool(): void {
    this.analysisTools.toggleMeasurement();
    if (this.houseScene.mode === 'orbit') {
      this.houseScene.controls.enabled = !this.analysisTools.measurement.active;
    }
    this.updateModeIndicator();
    this.updateCrosshairStyle();
  }

  private cycleCurtainState(): void {
    const next: CurtainState = this.curtainPresentationState.default === 'open'
      ? 'privacy'
      : this.curtainPresentationState.default === 'privacy'
        ? 'blackout'
        : 'open';
    void this.handleCurtainStateChange(next);
  }

  private toggleAnnotations(): void {
    this.annotationGroupVisible = !this.annotationGroupVisible;
    this.annotationRenderer?.setVisible('all', this.annotationGroupVisible);
  }

  private stepSensitivity(delta: number): void {
    this.sensitivitySlider.step(delta);
  }

  private toggleFurniturePanel(): void {
    if (this.furniturePlaceMode) {
      this.exitFurniturePlaceMode();
    }
    this.furniturePanel.toggle();
  }

  private togglePlacementPanel(): void {
    if (this.infrastructurePlaceMode) {
      this.exitInfrastructurePlaceMode();
    }
    this.placementPanel.toggle();
  }

  private enterDragForHovered(): void {
    if (this.fpController.isDragMode()) {
      this.fpController.exitDragMode();
      this.houseScene.hideGhost();
      return;
    }
    const hovered = this.hoverTooltip.getCurrent();
    if (hovered) {
      const isInfrastructure = hovered.objectId.startsWith('electrical:') || hovered.objectId.startsWith('plumbing:');
      if (hovered.type === 'furniture') {
        this.fpController.enterDragMode(hovered.objectId, 0);
        const pos = this.houseScene.getFurniturePosition(hovered.objectId);
        // 幽灵尺寸按家具类型取：读 SceneBuilder 写的 userData.furnishingType，不再解析 objectId
        // （稳定 id 如 gbath.vanity 不编码类型）。
        if (pos?.furnishingType) {
          this.houseScene.showGhost(pos.x, pos.z, pos.rotation, pos.furnishingType);
        }
      } else if (isInfrastructure) {
        this.fpController.enterDragMode(hovered.objectId, 0);
        const pos = this.houseScene.getObjectPosition(hovered.objectId);
        if (pos) {
          this.houseScene.showGhost(pos.x, pos.z, 0, 'dining_chair');
        }
      }
    }
  }

  private async deleteHoveredPoint(): Promise<void> {
    const hovered = this.hoverTooltip.getCurrent();
    if (!hovered) return;
    if (!hovered.objectId.startsWith('electrical:') && !hovered.objectId.startsWith('plumbing:')) return;
    // 页面只读化（2026-11-04）：删除点位是配置修改，指引到 AI 会话。
    this.showToast('删除点位请通过 AI 会话修改配置（页面只读）');
  }

  private setupPointerLockEvents(): void {
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.houseScene.mode === 'first-person') {
        this.hoverTooltip.clear();
      }
    });

    document.addEventListener('pointerlockerror', () => {
      // 触摸端本就不走 pointer lock，不弹无意义的提示
      if (this.capabilities.touchPrimary) return;
      this.showToast('请允许鼠标锁定以使用第一人称');
    });
  }

  private toggleMode(): void {
    // 2026-11-03 codex 四审 major：审批页（全屏）里切视角模式会 requestLock 把
    // 指针锁给背后的画布——命令面板的「切换视角模式」是键盘屏蔽的漏网入口
    // （V 已被 setupKeyboard 的审批页守卫挡住，命令不会）。视角模式是 3D 页的
    // 动作，审批页里一律不执行；命令同时标 available:false 不在面板里出现。
    if (this.approvalView !== null) return;
    if (this.houseScene.cameraAnimator.isAnimating()) {
      this.houseScene.cameraAnimator.interrupt();
      return;
    }

    if (this.houseScene.mode === 'orbit') {
      this.switchToFirstPerson();
    } else {
      this.switchToOrbit();
    }
  }

  private savedOrbitPos: THREE.Vector3 | null = null;
  private savedOrbitTarget: THREE.Vector3 | null = null;

  private switchToFirstPerson(): void {
    const rooms = (this.projectData?.house?.rooms ?? []) as Array<{ id: string; x: number; z: number; width: number; depth: number }>;
    const fallbackRoom = rooms.find((r) => r.id === 'living_dining') ?? rooms[0];

    const pointerRoomId = this.houseScene.raycastRoomAtPointer();
    const target = this.houseScene.controls.target;
    const room = resolveSpawnRoom(
      pointerRoomId,
      { x: target.x, z: target.z },
      rooms,
      fallbackRoom ?? null,
    );

    const spawnX = room?.x ?? 7.4;
    const spawnZ = room?.z ?? 3.65;
    const fpPos = new THREE.Vector3(spawnX, 1.7, spawnZ);
    const fpDir = new THREE.Vector3(0, 0, 1);

    this.savedOrbitPos = this.houseScene.camera.position.clone();
    this.savedOrbitTarget = this.houseScene.controls.target.clone();

    this.houseScene.controls.enabled = false;
    this.fpController.enable();
    this.fpController.requestLock();
    this.houseScene.cameraAnimator.transitionToFirstPerson(fpPos, fpDir);
    this.requestRender();
    this.crosshair.show();
    this.updateModeIndicator();
    this.updateCrosshairStyle();
  }

  private switchToOrbit(): void {
    this.fpController.disable();
    this.crosshair.hide();
    this.hoverTooltip.clear();

    const orbitPos = this.savedOrbitPos ?? new THREE.Vector3(7.4, 14, 19.2);
    const orbitTarget = this.savedOrbitTarget ?? new THREE.Vector3(7.4, 0, 3.65);

    this.houseScene.cameraAnimator.transitionToOrbit(orbitPos, orbitTarget);
    this.requestRender();
    this.updateModeIndicator();
  }

  private handleCenterClick(): void {
    if (this.analysisTools.measurement.active) {
      this.analysisTools.measurement.onFirstPersonAction();
      return;
    }

    if (this.fpController.isDragMode()) {
      const objectId = this.fpController.getDraggedObjectId();
      const pos = this.houseScene.getGhostPosition();
      if (objectId && pos) {
        // 页面只读化（2026-11-04）：本地预演，不回写配置（拖动入口已限家具/点位，不按前缀判）
        this.showToast('拖动为临时示意，松手即取消；要调整配置请通过 AI 会话');
      }
      this.fpController.exitDragMode();
      this.houseScene.hideGhost();
      return;
    }

    if (this.infrastructurePlaceMode) {
      const { x: centerX, y: centerY } = this.getCanvasCenter();
      const pos = this.houseScene.getGroundPosition(centerX, centerY);
      if (pos) {
        const { category, type } = this.infrastructurePlaceMode;
        const apiUrl = category === 'electrical' ? '/api/electrical' : '/api/plumbing';
        const id = `${type}_${Date.now()}`;
        const room = this.houseScene.getRoomIdAt(centerX, centerY);
        if (!room) {
          console.warn('Cannot place infrastructure outside a resolved room');
          this.exitInfrastructurePlaceMode();
          return;
        }
        // 页面只读化（2026-11-04）：新增点位是配置修改，指引到 AI 会话
        this.showToast('新增点位请通过 AI 会话修改配置（页面只读）');
      }
      this.exitInfrastructurePlaceMode();
      return;
    }

    if (this.furniturePlaceMode) {
      const { x: centerX, y: centerY } = this.getCanvasCenter();
      const pos = this.houseScene.getGroundPosition(centerX, centerY);
      if (pos) {
        // 页面只读化（2026-11-04）：新增家具是配置修改，指引到 AI 会话
        this.showToast('新增家具请通过 AI 会话修改配置（页面只读）');
      }
      this.exitFurniturePlaceMode();
      return;
    }

    const target = this.houseScene.raycastFromScreenCenter();
    if (!target) return;

    this.infoPanel.showObject(target);
    this.previewWorkbench.activate('object');
    if (target.type === 'mep_coordination_route' && target.mep?.routeId) {
      this.houseScene.highlightMepRoute(String(target.mep.routeId));
    }
    this.stateSync.postViewContext(target.objectId);
  }

  private async handleOptionSelect(topicId: string, optionId: string, roomId: string | null): Promise<void> {
    this.finishVisualPreview();
    const patch: SelectionPatch = { topic: topicId, optionId, roomId: roomId ?? null };
    await this.stateSync.updateScheme([patch]);

    const scheme = await this.stateSync.fetchScheme();
    if (scheme) {
      this.applyScheme(scheme);
      this.infoPanel.setScheme(scheme);
      this.overviewMenu.setScheme(scheme);
      // 画布优先后工作台默认收起：选材质/涂漆方案时呼出材质预演页，
      // 否则预览面板更新在看不见的地方（对象信息/日照走各自的 activate 路径）
      if (topicId === 'floor' || topicId === 'paint') {
        this.previewWorkbench.activate('material');
      }
    }

    const decisions = await this.stateSync.fetchDecisions();
    this.overviewMenu.setDecisionLog(decisions);
  }

  private async handleCurtainStateChange(state: CurtainState, roomId?: string): Promise<void> {
    const presentationState = await this.stateSync.updateCurtainState(state, roomId, this.curtainPresentationState.updatedAt || undefined);
    this.applyCurtainPresentationState(presentationState);
  }

  private applyCurtainPresentationState(state: CurtainPresentationState): void {
    this.curtainPresentationState = state;
    this.houseScene.applyCurtainPresentationState(state);
    this.infoPanel.setPresentationState(state);
    this.overviewMenu.setPresentationState(state);
    this.requestRender();
  }

  private async refreshOverviewData(): Promise<void> {
    // 后台面板数据与 3D 建场解耦（2026-11-30 浏览器验收实测的漏洞，测试加固 workflow 报出）：
    // 旧写法六个端点 Promise.all，任一 500/503 即整体拒绝 → start() 拒绝 → whenReady() 永不
    // resolve → 整页白屏，而 3D 场景在 buildFromCatalog 早已建好（/api/project 侧本来就有
    // placementClosureDiagnostics 宽容读取，这一层没有对应物）。现在每个端点单独容错：成功的
    // 照常上屏，失败的 console.error + toast 显形，不挡就绪承诺。
    const soft = <T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> =>
      p.then((value) => ({ ok: true as const, value })).catch((error) => ({ ok: false as const, error }));
    const [scheme, presentationState, decisions, budget, risks, archives] = await Promise.all([
      soft(this.stateSync.fetchScheme()),
      soft(this.stateSync.getPresentationState()),
      soft(this.stateSync.fetchDecisions()),
      soft(this.stateSync.fetchBudget()),
      soft(this.stateSync.fetchRisks()),
      soft(this.stateSync.fetchArchivedSchemes()),
    ]);
    const failed: string[] = [];
    if (scheme.ok) {
      this.infoPanel.setScheme(scheme.value);
      this.overviewMenu.setScheme(scheme.value);
    } else failed.push(`当前方案（${String(scheme.error)}）`);
    if (presentationState.ok) {
      this.applyCurtainPresentationState(presentationState.value);
    } else failed.push(`呈现状态（${String(presentationState.error)}）`);
    if (decisions.ok) this.overviewMenu.setDecisionLog(decisions.value);
    else failed.push(`决策日志（${String(decisions.error)}）`);
    if (budget.ok) {
      this.overviewMenu.setBudget(budget.value);
      this.lastBudget = budget.value;
    } else failed.push(`预算（${String(budget.error)}）`);
    if (risks.ok) this.overviewMenu.setRisks(risks.value);
    else failed.push(`风险（${String(risks.error)}）`);
    if (archives.ok) this.overviewMenu.setArchivedSchemes(archives.value);
    else failed.push(`归档方案（${String(archives.error)}）`);
    if (failed.length > 0) {
      console.error('[overview] 面板数据拉取失败：', failed);
      this.showToast(`总览数据拉取失败：${failed.join('、')}（3D 场景不受影响；请刷新，或报 AI 会话修服务端）`);
    }
  }

  private async handleArchive(name: string, reason?: string): Promise<void> {
    await this.stateSync.archiveScheme(name, reason);
    const archives = await this.stateSync.fetchArchivedSchemes();
    this.overviewMenu.setArchivedSchemes(archives);
  }

  private async handleRestore(id: string): Promise<void> {
    this.finishVisualPreview();
    await this.stateSync.restoreScheme(id);
    const scheme = await this.stateSync.fetchScheme();
    if (scheme) {
      this.applyScheme(scheme);
      this.infoPanel.setScheme(scheme);
      this.overviewMenu.setScheme(scheme);
    }
    await this.refreshOverviewData();
  }

  private async handleDeleteArchive(id: string): Promise<void> {
    await this.stateSync.deleteArchivedScheme(id);
    const archives = await this.stateSync.fetchArchivedSchemes();
    this.overviewMenu.setArchivedSchemes(archives);
  }

  private handleLayoutChange(layoutName: string): Promise<void> {
    const run = this.rebuildQueue.then(() => this.doLayoutChange(layoutName));
    this.rebuildQueue = run.catch(() => undefined);
    return run;
  }

  private async doLayoutChange(layoutName: string): Promise<void> {
    const previousLayout = this.activeLayout;
    // 同一次切换的完整快照：单次 /api/project-snapshot 拉取，项目与墙表同一版本、
    // 配对提交，建场与面板一律读本次快照、不重读共享字段。
    let data: ProjectApiResponse | undefined;
    let walls: import('@shared/types').WallSegment[] | undefined;
    try {
      const snapshotSeq = ++this.projectSnapshotSeq;
      const snapshot: ProjectSnapshotResponse = await this.stateSync.fetchProjectSnapshot({ phase: this.phase, layout: layoutName });
      // 旧快照后完成（已有更新的切换先提交）：静默丢弃，不提交、不建场。
      if (snapshotSeq <= this.projectSnapshotCommittedSeq) return;
      data = snapshot;
      walls = snapshot.walls;
      this.projectData = data;
      this.activeLayout = layoutName;
      this.stateSync.setLayout(layoutName);
      this.anchorWalls = walls;
      this.projectSnapshotCommittedSeq = snapshotSeq;
      // 宽容读取（issue #98）：闭合性失败随 200 下发诊断——显形但不中断布局切换预览。
      this.reportPlacementClosureDiagnostics(data);
    } catch (error) {
      this.activeLayout = previousLayout;
      this.overviewMenu.setActiveLayout(previousLayout);
      console.error('Failed to switch layout', error);
      this.showToast('布局切换失败，已恢复当前布局');
      return;
    }
    if (data === undefined) return;
    this.collision.setWalls(this.extractWalls(data.house?.sceneElements));
    // 2026-11-09 修 Codex 第 8 轮 blocking：布局切换建场同样要先补 render-facts 投影
    // （/api/project 不返回该字段）。漏它则 SceneBuilder 解不出 indoor_master 锚点，
    // 三件冷凝链家具带诊断跳过，页面缺件。
    await this.houseScene.buildFromCatalog(data, walls);
    this.reportPlacementDiagnostics();
    this.annotationRenderer?.clear();
    this.annotationRenderer = new AnnotationRenderer(
      this.houseScene.scene,
      () => this.houseScene.activeCamera,
      this.houseScene.getViewOnlyRoot(),
    );
    // 标注层坐标一律走 shared/point-placement.ts 单一解算（issue #98 S1）；
    // mount 挂载点位的宿主索引同源注入（issue #98 S2）。
    await this.refreshInfrastructure();
    this.analysisTools.setFurnitureMeshes(this.houseScene.getFurnitureMeshes());
    this.analysisTools.setRooms(data.house?.rooms ?? []);
    this.analysisTools.checkFurnitureCollisions();
    const [scheme, presentationState] = await Promise.all([
      this.stateSync.fetchScheme(),
      this.stateSync.getPresentationState(),
    ]);
    if (scheme) this.applyScheme(scheme);
    this.applyCurtainPresentationState(presentationState);
    this.requestRender();
  }

  private handlePhaseChange(phase: PhaseId): Promise<void> {
    const run = this.rebuildQueue.then(() => this.doPhaseChange(phase));
    this.rebuildQueue = run.catch(() => undefined);
    return run;
  }

  private async doPhaseChange(phase: PhaseId): Promise<void> {
    if (phase === this.phase || this.phaseReloading) return;
    const previousPhase = this.phase;
    const previousLayout = this.activeLayout;
    const previousProjectData = this.projectData;
    const previousAnchorWalls = this.anchorWalls;
    this.phaseReloading = true;
    this.overviewMenu.setPhaseLoading(true);
    // 同一次切换的完整快照：单次 /api/project-snapshot 拉取，建场读本次快照；共享字段
    // （墙表/项目/阶段）只在建场成功后一起提交——建场前失败/中断不留半份新状态。
    let data: ProjectApiResponse;
    let walls: import('@shared/types').WallSegment[] | undefined;
    try {
      this.stateSync.setPhase(phase);
      const snapshotSeq = ++this.projectSnapshotSeq;
      const snapshot: ProjectSnapshotResponse = await this.stateSync.fetchProjectSnapshot({ phase, layout: this.activeLayout });
      // 旧快照后完成（已有更新的切换先提交）：静默丢弃——先把切阶段前预置的
      // StateSync.phase 恢复，再返回（finally 会收 phaseLoading UI）。
      if (snapshotSeq <= this.projectSnapshotCommittedSeq) {
        this.stateSync.setPhase(previousPhase);
        return;
      }
      data = snapshot;
      walls = snapshot.walls;
      // 宽容读取（issue #98）：闭合性失败随 200 下发诊断——显形但不中断阶段切换预览。
      this.reportPlacementClosureDiagnostics(data);
      this.collision.setWalls(this.extractWalls(data.house?.sceneElements));
      await this.houseScene.buildFromCatalog(data, walls);
      this.reportPlacementDiagnostics();
      this.annotationRenderer?.clear();
      this.annotationRenderer = new AnnotationRenderer(
        this.houseScene.scene,
        () => this.houseScene.activeCamera,
        this.houseScene.getViewOnlyRoot(),
      );
      await this.refreshInfrastructure();
      this.analysisTools.setFurnitureMeshes(this.houseScene.getFurnitureMeshes());
      this.analysisTools.setRooms(data.house?.rooms ?? []);
      this.analysisTools.checkFurnitureCollisions();
      // 建场成功后一起提交：墙表/项目/阶段三者同批，半份新状态不进共享字段。
      this.anchorWalls = walls;
      this.projectData = data;
      this.phase = phase;
      this.projectSnapshotCommittedSeq = snapshotSeq;
      this.overviewMenu.setActiveLayout(this.activeLayout);
      this.topics = new TopicRegistry(this.houseScene).list();
      this.schemePanel.init(this.topics, (topicId: string, optionId: string) => {
        this.finishVisualPreview();
        void this.stateSync.updateScheme([{ topic: topicId, optionId }]);
      });
      this.infoPanel.setTopics(this.topics);
      this.overviewMenu.setTopics(this.topics);
      this.overviewMenu.setPhase(this.phase);
      const [scheme, presentationState] = await Promise.all([
        this.stateSync.fetchScheme(),
        this.stateSync.getPresentationState(),
      ]);
      this.applyScheme(scheme);
      this.infoPanel.setScheme(scheme);
      this.overviewMenu.setScheme(scheme);
      this.applyCurtainPresentationState(presentationState);
      await this.refreshOverviewData();
      this.requestRender();
    } catch (error) {
      this.stateSync.setPhase(previousPhase);
      this.stateSync.setLayout(previousLayout);
      this.phase = previousPhase;
      this.activeLayout = previousLayout;
      this.projectData = previousProjectData;
      this.anchorWalls = previousAnchorWalls;
      try {
        this.collision.setWalls(this.extractWalls(previousProjectData?.house?.sceneElements));
        // previousProjectData 为 null 只发生在首次加载尚未成功时：没有旧建场数据可恢复，
        // 跳过场景重建（不把 null 强转成 ProjectData）。
        if (previousProjectData) await this.houseScene.buildFromCatalog(previousProjectData, this.anchorWalls);
        this.reportPlacementDiagnostics();
        this.annotationRenderer?.clear();
        this.annotationRenderer = new AnnotationRenderer(
          this.houseScene.scene,
          () => this.houseScene.activeCamera,
          this.houseScene.getViewOnlyRoot(),
        );
        await this.refreshInfrastructure();
        this.analysisTools.setFurnitureMeshes(this.houseScene.getFurnitureMeshes());
        this.analysisTools.setRooms(previousProjectData?.house?.rooms ?? []);
        this.analysisTools.checkFurnitureCollisions();
        this.topics = new TopicRegistry(this.houseScene).list();
        this.schemePanel.init(this.topics, (topicId: string, optionId: string) => {
          this.finishVisualPreview();
          void this.stateSync.updateScheme([{ topic: topicId, optionId }]);
        });
        this.infoPanel.setTopics(this.topics);
        this.overviewMenu.setTopics(this.topics);
        const [scheme, presentationState] = await Promise.all([
          this.stateSync.fetchScheme(),
          this.stateSync.getPresentationState(),
        ]);
        this.applyScheme(scheme);
        this.infoPanel.setScheme(scheme);
        this.overviewMenu.setScheme(scheme);
        this.applyCurtainPresentationState(presentationState);
      } catch (restoreError) {
        console.error('Failed to restore previous phase after switch failure', restoreError);
      }
      this.overviewMenu.setPhase(previousPhase);
      this.overviewMenu.setActiveLayout(previousLayout);
      console.error('Failed to switch project phase', error);
      this.showToast('阶段切换失败，已恢复原阶段');
    } finally {
      this.phaseReloading = false;
      this.overviewMenu.setPhaseLoading(false);
      this.overviewMenu.setPhase(this.phase);
    }
  }

  private async handleCompare(archiveId: string): Promise<void> {
    const response = await fetch(`/api/schemes/compare?other=${archiveId}`);
    const data = await response.json();
    this.schemePanel.initCompare(archiveId, data.diff);
    this.houseScene.setCompareScheme(data.compare.scheme);
    this.compareActive = true;
  }



  private async refreshInfrastructure(): Promise<void> {
    // 索引注入下沉到这里（2026-11-09 修 Codex blocking）： AnnotationRenderer 的
    // setPointWalls/setMountHosts 原来只在初载（344）与普通重建（3011）两处调用，
    // 阶段切换（3045）与异常恢复（3086）会**新建** AnnotationRenderer 后直接进本函数，
    // 漏掉注入 → 新实例索引为空 → 挂墙/挂载点位解算失败 → AnnotationRenderer.planOf
    // 的 `return {x:0,z:0}` 无告警分支 → 全部标注静默聚到原点。
    // 点位的 x/z 声明已在第四阶段 S3 删光，那条回落分支永远走不到，所以失败必现。
    // 下沉到本函数后四个入口自动都拿到，且将来新增重建入口也不会再漏。
    // 2026-11-10：漏注入/断引用的后果已从「planOf 抛错中断建场」改为「跳过该点 + 诊断显形」
    // （issue #98 宽容读取），诊断在下面 load() 之后由 reportAnnotationDiagnostics() 上桌。
    if (this.annotationRenderer) {
      this.annotationRenderer.setPointWalls(this.houseScene.getPointWalls());
      this.annotationRenderer.setMountHosts(this.houseScene.getMountHosts());
    }
    const carriedPreview = this.visualPreviewActive ? this.captureVisualPreviewSnapshot() : null;
    this.setHvacCoordinationState('loading');
    this.houseScene.clearHvacProjection();
    this.houseScene.clearElectricalTopology();
    this.electricalTopology = null;
    this.electricalTopologyVisible = false;
    this.syncElectricalTopologyButton();
    this.annotationRenderer?.clear();
    await this.annotationRenderer?.load();
    // 解算失败的标注点位已跳过（不中断本函数）；在此显形，页面继续预览。
    this.reportAnnotationDiagnostics();
    if (this.annotationRenderer) {
      this.houseScene.placeInfrastructureFixtures(
        [],
        this.annotationRenderer.getPlumbingData(),
      );
      try {
        const topologyResponse = await fetch('/api/electrical-topology');
        if (topologyResponse.ok) {
          this.electricalTopology = await topologyResponse.json() as ElectricalTopology & { lint?: { counts: { circuits: number; uncoveredPoints: number; warnings: number } } };
          const electricalPoints = this.renderFacts?.electrical ?? this.projectData?.house?.electrical ?? this.annotationRenderer.getElectricalData();
          this.houseScene.loadElectricalTopology(this.electricalTopology, electricalPoints);
          this.infoPanel.setElectricalTopology(this.electricalTopology);
          this.setupElectricalTopologyControls(this.electricalTopology);
          const badge = document.getElementById('electrical-topology-badge');
          const lint = this.electricalTopology.lint;
          if (badge && lint) {
            badge.hidden = false;
            badge.textContent = `${lint.counts.circuits} 条${lint.counts.warnings > 0 ? ` ⚠${lint.counts.warnings}` : ''}`;
            badge.classList.toggle('btn-badge-warning', lint.counts.warnings > 0);
            badge.title = `电气回路 ${lint.counts.circuits} 条 / 未覆盖 ${lint.counts.uncoveredPoints} / warning ${lint.counts.warnings}`;
          }
          this.syncElectricalTopologyButton();
        } else {
          this.syncElectricalTopologyButton();
        }
      } catch {
        this.electricalTopology = null;
        this.houseScene.setElectricalTopologyVisible(false);
        this.syncElectricalTopologyButton();
      }      try {
        const response = await fetch('/api/render-facts/projection');
        if (!response.ok) throw new Error('render facts projection is not ready');

        const projection = parseProjectRenderFactsProjection(await response.json());
        const nextInteriorLighting = new InteriorLightingSystem(
          this.houseScene.scene,
          projection.lightingFixtures,
          projection.lighting,
        );
        const st = this.houseScene.getEnvironmentManager().getLightingState();
        nextInteriorLighting.syncSolar({ isNight: st.isNight, altitudeDeg: st.altitudeDeg });
        this.houseScene.requestShadowUpdate();
        this.interiorLighting?.dispose();
        this.interiorLighting = nextInteriorLighting;
        if (carriedPreview) {
          this.applyLightingPreviewState(carriedPreview.lighting);
          this.applyMaterialPreviewState(carriedPreview.material, carriedPreview.paintPreviewActive);
        } else {
          this.syncLightingPreviewPanel();
        }
        const factsResponse = await fetch('/api/render-facts');
        this.renderFacts = factsResponse.ok ? await factsResponse.json() as ProjectRenderFacts : undefined;
        const sources = buildHvacBuilderSources({
          projection,
          electrical: this.renderFacts?.electrical ?? this.annotationRenderer.getElectricalData(),
          hvac: this.renderFacts?.hvac,
          // 点位宿主墙索引（issue #98 S3）：暖通 ref → 电气点位的坐标走单一解算器。
          pointWalls: this.houseScene.getPointWalls(),
          // 家具宿主索引（issue #98 S2 / 第五阶段 S1）：与 MEP 视图同一份索引，补潜伏缺口
          // （暖通 anchor 今天不引用 mount 点位，但缺字段即将来静默解不出）。
          mountHosts: this.houseScene.getMountHosts(),
        });
        this.houseScene.rebuildHvacProjection(projection, sources);
        this.houseScene.loadHvacProjection(projection, sources);
        try {
          const mepResponse = await fetch('/api/mep-coordination');
          if (mepResponse.ok && this.renderFacts?.hvac?.plans) {
            const mepPayload = await mepResponse.json() as MepCoordination & { lint?: MepLintResult };
            const mep = mepPayload;
            const plan = this.renderFacts.hvac.plans[0];
            const mepSources = {
              electrical: this.renderFacts.electrical,
              plumbing: this.renderFacts.plumbing,
              ceiling: this.renderFacts.ceiling,
              hvacAnchors: plan?.diagram.anchors ?? [],
              hvacTerminals: plan?.diagram.terminals ?? [],
              outdoor: plan ? [plan.outdoor] : [],
              // 点位宿主墙索引（issue #98 S1）：浏览器 MEP 路线与服务端/DXF/3D 同一解算。
              pointWalls: this.houseScene.getPointWalls(),
              // mount 挂载点位的家具宿主索引（issue #98 S2）：起夜灯是 MEP 端点，
              // 浏览器渲染与服务端/DXF 同一宿主脸解算。
              mountHosts: this.houseScene.getMountHosts(),
              // 湿区成员点位标高与 3D/服务端同源，避免浏览器 MEP 回退到相对声明高度。
              plumbingHeights: this.houseScene.getPlumbingHeights().heights,
            };
            this.mepLintResult = mepPayload.lint ?? null;
            this.houseScene.loadMepCoordination(mep, mepSources, mepPayload.lint);
            const mepReport = this.houseScene.getMepRenderReport();
            if (mepReport.skipped > 0) {
              console.warn(`[mep] ${mepReport.skipped}/${mepReport.total} routes skipped: ${mepReport.skippedRoutes.join(', ')}`);
              this.showToast(`MEP 路线不完整：${mepReport.resolved}/${mepReport.total} 条已渲染`);
            }
            this.setupMepLayerControls(mep);
            this.setMepCoordinationState(true);
          } else {
            this.setMepCoordinationState(false);
          }
        } catch {
          this.setMepCoordinationState(false);
        }

        const hvac = this.houseScene.getHvacExportStatus();
        if (projection.hvac.status === 'implemented' && hvac.ready) {
          this.setHvacCoordinationState('ready');
          const anchors = projection.hvac.diagram.anchors;
          const outdoorCount = anchors.filter((anchor) => anchor.ref?.source === 'outdoor').length;
          const indoorCount = anchors.filter((anchor) => anchor.ref?.source === 'ceiling').length;
          this.showToast(`${projection.hvac.planId} 空调协调已就绪：外机 ${outdoorCount} / 内机 ${indoorCount} / 预深化路线 ${projection.hvac.diagram.routes.length}`);
        } else {
          this.houseScene.clearHvacProjection();
          this.setHvacCoordinationState('unimplemented');
        }
      } catch (error) {
        this.houseScene.clearHvacProjection();
        this.houseScene.setMepCoordinationVisible(false);
        this.setMepCoordinationState(false);
        this.setHvacCoordinationState('unimplemented');
        const message = error instanceof Error ? error.message : String(error);
        this.showToast(`室内灯光配置不可用：${message}`);
        console.warn('render facts projection is not ready; interior lights were not created', error);
      }
    } else {
      this.setHvacCoordinationState('unimplemented');
    }
    this.syncAlertsSummary();
    this.requestRender();
  }

  private handleClearCompare(): void {
    this.schemePanel.clearCompare();
    this.compareActive = false;
    this.compareShowing = false;
    this.stateSync.fetchScheme().then((s) => { if (s) this.applyScheme(s); });
  }

  private applyScheme(scheme: CurrentScheme): void {
    this.officialScheme = JSON.parse(JSON.stringify(scheme)) as CurrentScheme;
    for (const [topicId, selection] of Object.entries(scheme.selections)) {
      const effective = selection.default;
      if (effective) {
        // DEC-041：传整份 selection（default + roomOverrides），分房覆盖在渲染层生效
        this.houseScene.setSelection(topicId, effective, selection);
      }
    }
    // 方案面板改为「按主题记忆选案」展示第一个有选案的主题；不在这里逐键 setActiveOption——
    // 那会让 activeTopicId 停在最后一个 selections 键（如 robot_vacuum 不在面板导航主题里），
    // 导致无 tab 激活、选项列表全空（存量 bug，被控制面重构暴露）。
    this.schemePanel.applySchemeSelections(
      Object.fromEntries(Object.entries(scheme.selections).map(([k, v]) => [k, v.default])),
    );
    if (this.visualPreviewActive && this.materialPreviewState) {
      this.applyMaterialPreviewState(this.materialPreviewState, this.visualPreviewPaintActive);
    } else if (this.materialPreviewPanel) {
      this.materialPreviewState = this.makeMaterialPreviewState(scheme);
      this.syncMaterialPreviewPanel();
    }
    this.requestRender();
  }

  private updateModeIndicator(): void {
    const measSuffix = this.analysisTools?.measurement.active ? ' · 📏 测量开启' : '';
    const seeThroughSuffix = this.analysisTools?.isSeeThrough() ? ' · 👁 透视' : '';
    const mobile = isMobileChrome(this.capabilities);
    if (this.houseScene.mode === 'orbit') {
      this.modeIndicator.textContent = mobile
        ? `轨道模式 · 拖拽旋转 · 双指缩放${measSuffix}${seeThroughSuffix}`
        : `轨道模式 · 按 V 切换第一人称${measSuffix}${seeThroughSuffix}`;
    } else {
      this.modeIndicator.textContent = mobile
        ? `第一人称 · 拖拽转身 · 摇杆移动${measSuffix}${seeThroughSuffix}`
        : `第一人称 · WASD 移动 · [ ] 灵敏度 · 按 V 切换轨道 · 按 M 总览${measSuffix}${seeThroughSuffix}`;
    }
    this.syncViewPanelOptions();
  }

  private updateCrosshairStyle(): void {
    const isMeasuring = this.analysisTools?.measurement.active;
    if (this.houseScene.mode === 'first-person') {
      this.crosshair.setStyle(isMeasuring ? 'measure' : 'default');
    }
  }

  private setupMeasurementHandlers(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', (e: PointerEvent) => {
      if (this.houseScene.mode === 'orbit' && this.analysisTools.measurement.active) {
        this.analysisTools.measurement.onPointerClick(e);
      }
    });
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.display = 'block';
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.style.display = 'none';
    }, 3000);
  }

  private getCanvasCenter(): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  private showConfigErrorBanner(errors: Array<{ path: string; error: string }>): void {
    let banner = document.getElementById('config-error-banner') as HTMLDivElement | null;
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'config-error-banner';
      document.body.prepend(banner);
    }
    banner.textContent = `配置文件加载失败：${errors.map((e) => `${e.path} — ${e.error}`).join('; ')}`;
    banner.style.display = 'block';
  }

  private hideConfigErrorBanner(): void {
    const banner = document.getElementById('config-error-banner') as HTMLDivElement | null;
    if (banner) banner.style.display = 'none';
  }

  private extractWalls(sceneElements: any[] | undefined): import('@shared/types').WallSegment[] {
    return extractCollisionWalls(sceneElements);
  }

  private toggleSlidingDoor(id: string): void {
    const els = this.projectData?.house?.sceneElements as any[] | undefined;
    const el = els?.find((e) => e.type === 'sliding_door_run' && e.id === id);
    if (!el) return;
    el.open = !(el.open ?? true);
    this.houseScene.refreshSlidingDoor(el);
    this.collision.setWalls(this.extractWalls(els));
  }

  private togglePocketDoor(id: string): void {
    const els = this.projectData?.house?.sceneElements as any[] | undefined;
    const el = els?.find((e) => (e.type === 'pocket_door_run' || e.type === 'single_pocket_door_run') && e.id === id);
    if (!el) return;
    el.open = !(el.open ?? true);
    if (el.type === 'single_pocket_door_run') this.houseScene.refreshSinglePocketDoor(el);
    else this.houseScene.refreshPocketDoor(el);
    this.collision.setWalls(this.extractWalls(els));
  }

  private toggleMultiPanelSlidingDoor(id: string): void {
    const els = this.projectData?.house?.sceneElements as any[] | undefined;
    const el = els?.find((e) => e.type === 'multi_panel_sliding_door_run' && e.id === id);
    if (!el) return;
    el.open = !(el.open ?? true);
    this.houseScene.refreshMultiPanelSlidingDoor(el);
    this.collision.setWalls(this.extractWalls(els));
  }

  private requestRender(): void {
    if (this.disposed || this.renderQueued) return;
    this.renderQueued = true;
    this.rafId = requestAnimationFrame(this.renderLoop);
  }

  private renderLoop = (time: number) => {
    this.renderQueued = false;
    this.rafId = undefined;
    const dt = this.lastTime === 0 ? 0.016 : Math.min((time - this.lastTime) / 1000, 0.1);
    this.lastTime = time;

    this.houseScene.updateCameras();

    let externalCameraMotion = false;
    if (this.houseScene.mode === 'first-person' && !this.houseScene.cameraAnimator.isAnimating()) {
      externalCameraMotion = this.fpController.update(dt);

      if (this.furniturePlaceMode) {
        const { x: centerX, y: centerY } = this.getCanvasCenter();
        const pos = this.houseScene.getGroundPosition(centerX, centerY);
        if (pos) {
          this.houseScene.updateGhostPosition(pos.x, pos.z);
        }
      }

      if (this.infrastructurePlaceMode) {
        const { x: centerX, y: centerY } = this.getCanvasCenter();
        const pos = this.houseScene.getGroundPosition(centerX, centerY);
        if (pos) {
          this.houseScene.updateGhostPosition(pos.x, pos.z);
        }
      }

      if (this.fpController.isDragMode()) {
        const pos = this.houseScene.getGhostPosition();
        if (pos) {
          const rot = this.fpController.getDragRotation();
          this.houseScene.updateGhostPosition(pos.x, pos.z, rot);
        }
      }

      const target = this.houseScene.raycastFromScreenCenter({ hoverableOnly: true });
      this.hoverTooltip.update(target);
    }

    this.annotationRenderer?.updateLabels();
    this.analysisTools.updatePulse();
    this.houseScene.setExternalCameraMotion(externalCameraMotion);
    this.houseScene.renderFrame();

    if (this.sunlightSystem?.isPlaying()) {
      this.sunlightSystem.update(dt);
      this.sunlightPanel.setHourDisplay(this.sunlightSystem.getHour());
    }
    if (this.sunlightPanel.isVisible() && this.sunlightSystem) {
      const r = this.sunlightSystem.getSolarReadout();
      this.sunlightPanel.setSolarReadout(r.altitudeDeg, r.azimuthDeg);
    }
    this.humidityOverlay?.updatePulse();

    const needsContinuousRender =
      this.houseScene.cameraAnimator.isAnimating()
      || (this.houseScene.mode === 'first-person' && (this.fpController.isAnyKeyDown || this.fpController.isDragMode()))
      || this.sunlightSystem?.isPlaying()
      || this.analysisTools.isPulsing()
      || this.humidityOverlay?.isPulsing();
    if (needsContinuousRender) this.requestRender();
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== undefined) {
      cancelAnimationFrame(this.rafId);
    }
    this.fpController.dispose();
    this.virtualJoystick?.dispose();
    this.lightingPreviewPanel?.destroy();
    this.materialPreviewPanel?.destroy();
    this.unsubscribeCapabilities?.();
    window.removeEventListener('material-texture-error', this.materialTextureErrorHandler);
    this.houseScene.dispose();
    if ((window as Window & { setHvacCoordinationVisible?: unknown }).setHvacCoordinationVisible === this.hvacCoordinationApi) {
      delete (window as Window & { setHvacCoordinationVisible?: unknown }).setHvacCoordinationVisible;
    }
    this.stateSync.dispose();
  }
}
