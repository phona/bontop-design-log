/**
 * Shared types for the 3D roaming + AI co-design system.
 * Keep this file dependency-free so it can be imported by both
 * the browser app and the Node.js server.
 */

// 类型-only 引用（编译期擦除，不产生运行时依赖）：墙线基准枚举的唯一实现住
// shared/wall-faces.ts（wallFaces/faceDistance 单一解算）。
import type { LineDatum } from './wall-faces.js';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraState {
  position: Vec3;
  target?: Vec3;
  direction?: Vec3;
}

export interface ResolvedOpening {
  id: string;
  type: string; // 'door' | 'window' | 'cased_opening'（垭口：只开墙洞，无门扇）| 'sliding_door' | 'pocket_door'（口袋门，门扇由 envelope 的 pocket_door_run / single_pocket_door_run 渲染）
  x: number;
  z: number;
  width: number;
  height: number;
  sill?: number;
  room?: string;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  /** MEP 门洞净距检查是否按门处理；大跨度口袋门可显式关闭，避免把过梁穿孔误报为普通门净距。 */
  door_clearance?: boolean;
  /** 口袋门固定门框形式：single=门框外移留净宽；multi=既有洞边门框。 */
  pocket_frame?: 'single' | 'multi';
  /** 单扇口袋门固定框/门头的南北向安装深度；缺省时沿用既有 150mm 门框。 */
  frame_depth?: number;
  /** 单扇口袋门固定框/门头贴墙安装面；与 single_pocket_door_run.mount_side 同口径。 */
  frame_mount_side?: 'north' | 'south' | 'east' | 'west';
  /** 洞口过梁/上框藏入吊顶，正常视角不单独渲染。 */
  conceal_header?: boolean;
  /**
   * 成品门扇净尺寸（米，2026-12-04）：width/height 是 CAD 量房毛坯洞口（权威、不可改），
   * 本字段是装进去的成品门扇；3D 墙按 finishedDoorCut 补实差值，拆改层派生回填幽灵体。
   * 缺省时门扇=洞口、回填为 0，保证未声明的门行为不变。仅普通 door 消费；
   * 完成状态消费方跟成品切口；贴砖盖洞校验与量房对账仍按毛坯。
   */
  door_leaf_width?: number;
  door_leaf_height?: number;
  /** 门型：folding_37=铝合金三七折叠门（2026-12-17 主卫）；thermal_break_glass=断桥铝玻璃平开门（开发商既有，闭合玻璃扇）；n576_grooved_warm_ivory=美心N576造型槽线木门+同色60套线+哑黑把手（2026-12-24晚卧室四樘，色号#TSF1581暖象牙白、模型色值#f4f1e6近似待样板校准，套线上沿=门扇高+110）；alloy_frosted_glass=哑黑极窄框双层油砂合金平开门（2026-12-24 美心K400客卫，闭合玻璃扇，套线上沿=门扇高+100）；缺省普通平开。 */
  door_style?: 'folding_37' | 'thermal_break_glass' | 'n576_grooved_warm_ivory' | 'alloy_frosted_glass';
  /** 三七折叠小扇占成品门宽比例（0.30=三七开）；仅 door_style=folding_37 消费。 */
  door_fold_small_ratio?: number;
  /** 门扇展示开启角（度，0=闭合90=全开贴墙）；缺省90保持既有渲染。 */
  door_open_deg?: number;
}

export interface RoomLayout {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  type: 'public' | 'private' | 'service';
  /** Boundary participates in location/adjacency checks but has no implicit room floor/ceiling or room-level takeoff. */
  semantic_only?: boolean;
  needs_waterproof?: boolean;
  area?: number;
  wallOpenings?: ResolvedOpening[];
  /** 房间墙面完成面意图源为 config/house.yaml 的 room.wall_finish；预算/成本据此判定涂装范围。 */
  wall_finish?: 'paint' | 'tile' | 'unpainted';
  /** 非矩形房间的边界多边形（矩形房间缺省，按 x/z/width/depth 还原）；供共墙按面材质判定贴邻侧。 */
  points?: CurtainPoint[];
}

export interface IndoorUnit {
  roomId: string;
  type: 'ceiling' | 'wall' | 'cabinet';
  note?: string;
}

export interface OutdoorUnit {
  location: 'platform' | 'entry_garden' | 'south_balcony';
  w: number;
  d: number;
  h: number;
}

/**
 * HVAC 方案常量（2026-10-13 阶段 3 删除）。
 *
 * 原 `HvacScheme` 带 `price_per_unit` / `price_range` 两个字段，值来自 shared/houseData.ts 的
 * 七套 invented 报价表（A1 30,500 / A2 29,000 / … / F2 31,500 + 七个 invented 区间），
 * 与 DEC-2026-10-04-R1 的合同成交价 36,000 并存。现在选型/单价/取证态一律读
 * config/hvac.yaml 的 `commercial` 块（shared/hvac-plans.ts 做纯映射），类型里不再留价格字段，
 * 免得下次又有人往代码里写一口价。
 */

export interface TopicOption {
  id: string;
  name: string;
  description?: string;
  price?: string | number;
  pros?: string[];
  cons?: string[];
  color?: string;
  data?: unknown;
}

/** A generic 3D object reference. The app casts this to Three.js Object3D. */
export type Object3DRef = unknown;

export interface RoomObject {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  points?: CurtainPoint[];
  mesh?: Object3DRef;
}

export interface CaptureBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CaptureOptions {
  bounds?: CaptureBounds;
  includeFurniture?: boolean;
  includeViewOnly?: boolean;
  view?: 'top-down' | 'high-perspective';
  size?: number;
}

export interface RoomAuditCaptureOptions {
  bounds: CaptureBounds;
  size?: number;
}

export interface SceneApi {
  clearTopicObjects(topicId: string): void;
  addObject(topicId: string, objectId: string, obj: Object3DRef): void;
  getRoom(roomId: string): RoomObject | undefined;
  getPlatformRoomId(): string | undefined;
  highlightObject(objectId: string): void;
  setCameraTarget(targetId: string): void;
  rooms: Record<string, RoomObject>;
}

export interface Topic {
  id: string;
  name: string;
  options: TopicOption[];
  /** selection 为完整分房状态（default + roomOverrides）；支持分房的 topic（floor/paint/wall）消费它，其余 topic 可忽略 */
  apply(scene: SceneApi, optionId: string, selection?: TopicSelection): string[];
  validate?(scene: SceneApi, optionId: string): string[];
}

export interface MaterialItem {
  id: string;
  category: string;
  topic_id?: string;
  name: string;
  brand: string;
  model: string;
  spec: string;
  unit: string;
  price_per_unit: number;
  coverage_per_unit: number;
  loss_rate: number;
  supplier: string;
  online_link: string;
  sample_acquired: boolean;
  sample_date: string | null;
  status: string;
  notes: string;
  alternative_group?: string;
  calc_mode?: 'area' | 'length' | 'count' | 'fixed';
  pros?: string[];
  cons?: string[];
  price_source?: string;
  appearance?: MaterialAppearance;
  data?: Record<string, unknown>;
}

/** Pixel rectangle in a manufacturer atlas image. Coordinates are measured from the top-left. */
export interface MaterialAtlasFace {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MaterialManufacturerAtlas {
  atlasUrl: string;
  /** Stable asset digest/version; include this when replacing an image at the same URL. */
  atlasHash?: string;
  status?: 'partial' | 'reference' | 'complete';
  declaredFaceCount?: number;
  faces: MaterialAtlasFace[];
}

/** A user-facing atlas available only to temporary in-browser material previews. */
export interface MaterialPreviewAtlasConfig {
  id: string;
  label: string;
  atlasUrl: string;
  atlasHash?: string;
  status: 'partial' | 'reference' | 'complete';
  declaredFaceCount?: number;
  /** Regular contact-sheet layout, in source image pixels, excluding cell gutters. */
  grid: {
    x: number;
    y: number;
    columns: number;
    rows: number;
    cellWidth: number;
    cellHeight: number;
    gapX: number;
    gapY: number;
    inset?: number;
  };
  source: string;
  note: string;
}

export type MaterialAppearanceSource =
  | { kind: 'procedural' }
  | { kind: 'image'; textureUrl: string; contentHash?: string }
  | ({ kind: 'manufacturer_atlas' } & MaterialManufacturerAtlas);

/** Shared material contract. Existing untagged appearances continue to use procedural rendering. */
export interface MaterialAppearance {
  type: string;
  color: string;
  /** Explicit source selection; absent source preserves legacy procedural behavior. */
  source?: MaterialAppearanceSource;
  /** Temporary preview override. Keep both procedural parameters and manufacturerAtlas in one candidate. */
  mode?: 'procedural' | 'image' | 'manufacturer_atlas';
  /** Optional atlas asset, independent from `mode`, so the same SKU can preview both render modes. */
  manufacturerAtlas?: MaterialManufacturerAtlas;
  /** Legacy single-image mode retained for existing callers/configuration. */
  textureUrl?: string;
  species?: string;
  pattern?: string;
  variety?: string;
  tile_mm?: number | [number, number];
  /** Runtime validates the two dimensions; number[] preserves compatibility with existing YAML-derived callers. */
  plank_mm?: number[];
  seed?: number;
  grout_mm?: number;
  grout_color?: string;
  finish?: string;
  roughness?: number;
  tone_var?: number;
  grain_var?: number;
  seam?: number;
  /** Temporary preview rotation in degrees; 0 preserves the current world-X plank direction. */
  rotationDeg?: number;
  [key: string]: unknown;
}

export interface MaterialsYaml {
  notes?: string[];
  preview_assets?: MaterialPreviewAtlasConfig[];
  materials: MaterialItem[];
}

export interface OpeningDef {
  id: string;
  type: string;
  wall: string;
  anchor: string;
  offset: number;
  width: number;
  height: number;
  sill?: number;
  room?: string;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  /** MEP 门洞净距检查是否按门处理；大跨度口袋门可显式关闭，避免把过梁穿孔误报为普通门净距。 */
  door_clearance?: boolean;
  /** 口袋门固定门框形式：single=门框外移留净宽；multi=既有洞边门框。 */
  pocket_frame?: 'single' | 'multi';
  /** 单扇口袋门固定框/门头的南北向安装深度；缺省时沿用既有 150mm 门框。 */
  frame_depth?: number;
  /** 单扇口袋门固定框/门头贴墙安装面；与 single_pocket_door_run.mount_side 同口径。 */
  frame_mount_side?: 'north' | 'south' | 'east' | 'west';
  /** 洞口过梁/上框藏入吊顶，正常视角不单独渲染。 */
  conceal_header?: boolean;
  /**
   * 成品门扇净尺寸（米，2026-12-04）：width/height 是 CAD 量房毛坯洞口（权威、不可改），
   * 本字段是装进去的成品门扇；3D 墙按 finishedDoorCut 补实差值，拆改层派生回填幽灵体。
   * 缺省时门扇=洞口、回填为 0，保证未声明的门行为不变。仅普通 door 消费；
   * 完成状态消费方跟成品切口；贴砖盖洞校验与量房对账仍按毛坯。
   */
  door_leaf_width?: number;
  door_leaf_height?: number;
  door_style?: 'folding_37' | 'thermal_break_glass' | 'n576_grooved_warm_ivory' | 'alloy_frosted_glass';
  door_fold_small_ratio?: number;
  /** 门扇展示开启角（度，0=闭合90=全开贴墙）；缺省90保持既有渲染。 */
  door_open_deg?: number;
}

export interface HouseRoom {
  id: string;
  name?: string;
  type?: 'public' | 'private' | 'service';
  wall_finish?: 'paint' | 'tile' | 'unpainted';
  needs_waterproof?: boolean;
  [key: string]: unknown;
}

export interface HouseYaml {
  project: Record<string, unknown>;
  rooms: Array<HouseRoom>;
  gift_areas: Array<HouseRoom>;
  mechanical_electrical_plumbing: Record<string, unknown>;
  constraints: Record<string, unknown>;
  furnishings?: FurnishingsYaml;
  electrical?: ElectricalMarker[];
}

export type PhaseId = 'full' | 'phase_1_basic_occupancy';

export interface PhaseFurnishingRule {
  /**
   * 阶段归属按稳定 ID 指名（issue #98 方案 §四①）：准入该阶段的 placed 家具条目 id
   * （house.yaml 的 `id:`，如 `ld.wall_cabinet_tall`）。一期是冻结范围——新家具没被
   * 点名就不进该阶段：不会被同名 type 顺手带进来，也不会被同名 type 顺手排掉。
   */
  include_ids?: string[];
  exclude_ids?: string[];
  /**
   * 迁移期兼容（将逐步清退）：按 type 批量匹配，新声明一律用 include_ids /
   * exclude_ids。现存唯一合法用途是指名 count-only 条目（无 x/z、无 id，ID 指不到
   * 它们）——窗帘/灯具/床垫/龙头等预算计数条目只能靠 type 进阶段。
   */
  include_types?: string[];
  exclude_types?: string[];
  exclude_placed?: boolean;
}

export interface PhaseScope {
  label: string;
  budget_authority?: string;
  budget_ceiling_ref?: string;
  curtain_rooms: 'all' | string[];
  /** Policy for furnishing types/rooms without an explicit rule. */
  default_furnishing_policy?: 'include' | 'exclude';
  /** Declarative budget topics omitted from this phase's dynamic estimate. */
  budget_exclude_topics?: string[];
  furnishing_rules?: Record<string, PhaseFurnishingRule>;
}

/**
 * 阶段预算权限元数据（原 server/phase-scope.ts 声明，2026-11-09 迁到此处）：
 * /api/project 的 phaseMeta.budget 与阶段预算接口共用它。shared/ 不得反向依赖
 * server/（见 shared/model-package-links.ts 头注），故随 PhaseScope 一起放共享侧。
 */
export interface PhaseBudgetMeta {
  ceilingCny?: number;
  allocatedCny?: number;
  unallocatedCny?: number;
  authority?: string;
}

export interface TopicSelection {
  default: string | null;
  roomOverrides: Record<string, string>;
}

export interface CurrentScheme {
  updatedAt: string;
  selections: Record<string, TopicSelection>;
}

export interface DecisionLogEntry {
  id: string;
  topic: string;
  roomId: string | null;
  optionId: string | null;
  previousOptionId: string | null;
  archiveId: string | null;
  path: string;
  reason?: string;
  source: string;
  createdAt: string;
}

export type CurtainState = 'open' | 'privacy' | 'blackout';

export interface CurtainPresentationState {
  default: CurtainState;
  roomOverrides: Record<string, CurtainState>;
  updatedAt: string;
}

/** 窗帘渲染投影条目（shared/curtain-projection.ts 构建） */
export interface CurtainRenderItem {
  id: string;
  /** 来自 overlay 元素的 room 字段 */
  roomId: string;
  kind: 'sheer_blackout' | 'blinds';
  /** 归一化后的有效状态 */
  state: CurtainState;
  expectedVisibleNodes: string[];
}

export interface CurtainRenderProjection {
  source: {
    default: CurtainState;
    /** 归一化并删除冗余 override 后的结果（不修改输入文件） */
    roomOverrides: Record<string, CurtainState>;
    /** 审计字段，不进入 snapshotSha256 */
    updatedAt: string;
  };
  effectiveByRoom: Record<string, CurtainState>;
  curtains: CurtainRenderItem[];
  snapshotSha256: string;
}

/** 主卧 R6 窗帘软包络预演；不作为硬碰撞或地面禁区。 */
export interface CurtainSoftEnvelopePreview {
  roomId: string;
  topBox: { z: [number, number]; ceilingOnly: true; confidence: 'confirmed'; status: 'confirmed' };
  closedDrop: {
    wallZ: number;
    interiorOffset: number;
    thickness: number;
    z: [number, number];
    confidence: 'inferred';
    status: 'site_pending';
    conflictLevel: 'warning';
    acceptance: 'BLOCKED';
  };
  openStack: { end: null; thickness: null; confidence: 'site_pending'; status: 'site_pending' };
  checkedObjects: string[];
  retainedObjects: string[];
  floorHardExclusion: null;
  status: 'site_pending';
}

export interface CurtainSoftEnvelopePreviewDocument {
  schema: 'curtain-soft-envelope-preview/v1';
  iterationId: string;
  previews: CurtainSoftEnvelopePreview[];
}

/** 声明式主卧 R6 窗帘预演契约，不进入 SceneElement/collision。 */
export const MASTER_BEDROOM_R6_CURTAIN_SOFT_ENVELOPE: CurtainSoftEnvelopePreview = {
  roomId: 'master_bedroom',
  // 2026-12-12 随 2026-12-11 业主裁定「帘贴玻璃」更新：顶部盒体由旧南帘盒 z[8.7, 8.95] 改为
  // 上飘窗顶板下的薄盒 curtain_box_master_bay_south（z[9.24, 9.40]，厚 0.10、底 2.049）。
  // 旧值是 R6（2026-09-05）裁定值，随新轨位作废；本轮只改 z 带，checkedObjects 等历史字段不动。
  // 2026-12-15 业主裁定全屋窗帘盒进深统一 25cm：随 ceiling.yaml 同盒加宽更新为 z[9.15, 9.40]
  // （玻璃侧 9.40 不动、房间侧北缘 9.24→9.15）；z[9.24, 9.40] 作废，其余字段不动。
  topBox: { z: [9.15, 9.4], ceilingOnly: true, confidence: 'confirmed', status: 'confirmed' },
  closedDrop: {
    // 2026-11-30 阶段 2 几何重标：主卧南界 = 南玻璃中线 9.80→9.61，wallZ 与由它派生的
    // z 带（外缘 = wallZ − interiorOffset、内缘再 − thickness）同步下移；tests/server/
    // master-bedroom-dressing.test.ts 按房间几何断言 wallZ == 主卧南缘。
    wallZ: 9.61,
    // 2026-12-12：轨 z=9.32（南玻璃室内面 9.42 退 0.10），帘布厚按渲染口径 0.04；旧
    // interiorOffset 0.12 / thickness 0.12（z 带 [9.37, 9.49]）随帘贴玻璃作废。渲染器把展开的
    // 帘布画在轨道靠玻璃一侧（z[9.32, 9.36]），本带取靠房间一侧——它是给「家具别贴帘」报警用的。
    interiorOffset: 0.29,
    thickness: 0.04,
    z: [9.28, 9.32],
    confidence: 'inferred',
    status: 'site_pending',
    conflictLevel: 'warning',
    acceptance: 'BLOCKED',
  },
  openStack: { end: null, thickness: null, confidence: 'site_pending', status: 'site_pending' },
  // 2026-12-12 业主裁定：低斗柜 mb.low_dresser 删除，南床头柜 master_bedside_cabinet_350_south
  // 改由梳妆台组自带的 0.6m 三斗柜（mb.dressing_cabinet / master_dressing_cabinet_600）替代。
  // checkedObjects 是「闭帘软包络要盯谁」的清单，必须跟着现在占南带的对象走：原两件退场后改盯
  // 三斗柜 / 梳妆桌 / 凳。首落盘（616699ca）把清单清空，verify-furniture-placement 的闭帘 warning
  // 从此对谁都不跑——等于静默关掉一道既有检查，验收改正。原两件的登记沿革：R6 起
  // ['master_bedside_cabinet_350_south', 'master_hot_season_low_dresser']。
  // retainedObjects（R6 复核后保留不动的对象）随两件退场为空。
  checkedObjects: ['yuanshi_dressing_1236', 'dressing_stool'], // 2026-12-19源氏梳妆套装替代三斗柜+梳妆桌
  retainedObjects: [],
  floorHardExclusion: null,
  status: 'site_pending',
};

export function isCurtainSoftEnvelopePreview(value: unknown): value is CurtainSoftEnvelopePreview {
  if (!value || typeof value !== 'object') return false;
  const preview = value as Partial<CurtainSoftEnvelopePreview>;
  return preview.roomId === 'master_bedroom'
    && preview.topBox?.ceilingOnly === true
    && preview.topBox.confidence === 'confirmed'
    && preview.topBox.status === 'confirmed'
    && Array.isArray(preview.topBox.z)
    && preview.topBox.z[0] === 9.15
    && preview.topBox.z[1] === 9.4
    && preview.closedDrop?.thickness === 0.04
    && preview.closedDrop.confidence === 'inferred'
    && preview.closedDrop.status === 'site_pending'
    && preview.closedDrop.conflictLevel === 'warning'
    && preview.closedDrop.acceptance === 'BLOCKED'
    && Array.isArray(preview.checkedObjects)
    && preview.floorHardExclusion === null
    && preview.status === 'site_pending';
}

export interface VisualCommand {
  commandId: string;
  type: 'set_camera_target' | 'highlight_object' | 'set_curtain_state';
  payload: unknown;
  createdAt: string;
  expiresAt: string;
}

export interface ViewContext {
  objectId: string;
  updatedAt: string;
}

export interface SelectionPatch {
  topic: string;
  optionId: string | null;
  roomId?: string | null;
  reason?: string;
}

export interface DesignOption {
  id: string;
  topicId: string;
  name: string;
  description: string;
  price_per_unit: number;
  coverage_per_unit: number;
  loss_rate: number;
  data: unknown;
}

export interface CatalogTopic {
  id: string;
  name: string;
  perRoom: boolean;
  options: DesignOption[];
}

export interface Risk {
  id: string;
  severity: 'high' | 'medium' | 'low';
  message: string;
  topic: string;
  roomId: string | null;
}

export interface ConstraintViolation {
  id: string;
  description: string;
  topic: string;
  roomId: string | null;
  requirement: {
    topic: string;
    minValue?: { field: string; value: number };
    fields?: string[];
  };
}

export interface DesignCheckResult {
  risks: Risk[];
  constraintViolations: ConstraintViolation[];
}

export interface BudgetLineItem {
  topic: string;
  roomId: string | null;
  optionId: string;
  quantity: number;
  unitPrice: number;
  coveragePerUnit: number;
  lossRate: number;
  cost: number;
}

export interface BudgetCategory {
  key: string;
  budget: number;
  actual: number;
  manualActual: number;
  autoActual: number;
  status: 'draft' | 'ok' | 'near' | 'over' | 'reserved' | 'unpriced';
  notes: string;
  /**
   * 待报价的人工计价行：数量已实算，rate 未定，因此未计入 actual（显形而非静默归零）。
   */
  pendingLabor?: Array<{ area: string; quantity: number; unit: string; reason: string }>;
  /**
   * 有实算量但**没有计价归属**的材料条目（2026-10-13 预算计算架构根治（commit 749426e0）阶段 2 第二半，瓦工科目专用）。
   *
   * 与 `pendingLabor` 的分工：pendingLabor 是「rate 待报价」，这里是「量算出来了但不知道该按哪档
   * 计价」——例如生活阳台地面（control.yaml 记其口径未裁）、反边/海棠角/底盒开孔/壁龛
   * （overlay 无声明源，`shared/masonry-takeoff.ts` 不派生）。数量为 null 表示连量都无从派生。
   * 这些条目一律**不计入 actual**，但必须显形：静默不计就是静默归零，与静默发明同一类病。
   */
  pendingQuantity?: Array<{ id: string; quantity: number | null; unit: string; reason: string }>;
  /**
   * 候选价门控（2026-10-13 阶段 1，**纯加法**）：`autoActual` 中 status 属于
   * measured / confirmed / quoted_sheet / contracted / provided_by_developer /
   * user_budget_confirmed 的材料金额，即「已取证」的那一半。
   * 其余全部进 `candidateActual`：candidate / pending_verification / estimated /
   * owner_reported / rejected，以及没有 status 字段的合成选项（当前只有 hvac）。
   *
   * 为什么挂在科目上而不是 snapshot 顶层：OverviewMenu 的逐科渲染与 MCP 的
   * categoryDeltas 要能直接复用，才能回答「哪个科目超支是候选价造成的」。
   *
   * 不变量：`verifiedActual + candidateActual === autoActual`。人工（computeLabor）与
   * 人工录入（manualActual）都不进这两档，只进 `actual`。
   *
   * optional 是阶段 1 的接口约束：消费方（含 app 侧测试夹具）可以继续只造原有字段。
   * 本阶段**不动** `actual` / `autoActual` / `totalActual` 的口径——把 candidate 剔出
   * actual 是阶段 5 的独立一次改动，须配 baseline 前后对照。
   */
  verifiedActual?: number;
  /** 见 `verifiedActual`：未取证（候选/待核验/无 status）的材料金额，先让它显形。 */
  candidateActual?: number;
}

export interface BudgetAttribution {
  topItems: BudgetLineItem[];
  overBy: number;
  ratio: number;
}

export interface TileBudgetPreview {
  status: 'comparison_overlay_only';
  includedInTotalActual: false;
  includedInCategoryTotals: false;
  scopeNote: string;
  dryFloorMaterialAndOrdinaryLaborByCandidate: Array<{
    candidateId: string;
    displayName: string;
    netAreaSqm: number;
    modeledDryFloorMaterialYuan: number;
    ordinaryLaborRateYuanPerSqm: number;
    ordinaryLaborSubtotalYuan: number;
    sameScopeSubtotalYuan: number;
    scopeNote: string;
    excludesBathroom: true;
    excludesWalls: true;
    excludesBalcony: true;
    excludesOtherExtras: true;
    includedInOwnerLaborBudgetPool: false;
  }>;
}

export interface PaintBudgetPreview {
  status: 'comparison_overlay_only';
  includedInTotalActual: false;
  includedInCategoryTotals: false;
  scopeNote: string;
  scope: {
    entries: Array<{
      id: string;
      wall: string;
      room: string;
      along: [number, number];
      bottom: number;
      top: number;
      wallLength: number;
      /** 毛面积：声明区间 × 全高（未扣洞）。 */
      grossAreaSqm: number;
      /** 拆洞后的实刷矩形（3D 每块面对一个）。 */
      rects: Array<{ from: number; to: number; bottom: number; top: number }>;
      /** 净面积 = Σ rects。 */
      netAreaSqm: number;
      /** 落在本段声明里的门/窗洞。 */
      gaps: Array<{ id: string; kind: 'door' | 'window'; from: number; to: number; bottom: number; top: number; areaSqm: number }>;
    }>;
    paintRoomCount: number;
    wallRegionEntryCount: number;
    wallAreaByRoom: Record<string, number>;
    /** 毛墙面面积（含门洞窗洞）。 */
    grossWallAreaSqm: number;
    doorGapAreaSqm: number;
    /** 窗洞占位（当前 0：窗全在玻璃幕墙上）。 */
    windowGapAreaSqm: number;
    /** 净墙面面积 = 毛 − 门洞 − 窗洞。 */
    netWallAreaSqm: number;
    ceilingAreaByRoom: Record<string, number>;
    ceilingAreaSqm: number;
    grossAreaSqm: number;
    /** 墙 + 顶的净面积（默认计费口径）。 */
    netAreaSqm: number;
    highlightedIn3d: 'walls_only';
  };
  material: {
    id: string;
    name: string;
    brand: string;
    unit: string;
    pricePerUnit: number;
    coveragePerUnit: number;
    lossRate: number;
    priceYuanPerSqmPerCoat: number;
  };
  labor: {
    rateYuanPerSqm: number;
    rateSource: string;
    scopeNote: string;
  };
  reconciliation: {
    pkgId: string;
    plannedCny: number;
    ownerTargetCny: number;
    modeledRangeCny: [number, number];
    selectedScenarioId: null;
  };
  scenarios: Array<{
    scenarioId: string;
    topcoats: number;
    deductOpenings: boolean;
    areaSqm: number;
    topcoatBuckets: number;
    primerBuckets: number;
    totalBuckets: number;
    materialYuan: number;
    laborRateYuanPerSqm: number;
    laborYuan: number;
    subtotalYuan: number;
    vsPlannedDeltaYuan: number;
    vsOwnerTargetDeltaYuan: number;
  }>;
  /** 外部报价折算（证据，非本模型假设）；覆盖范围未确认的只对照、不划等号。 */
  quotes: Array<{
    quoteId: string;
    source: string;
    form: string;
    rateYuanPerSqm: number;
    areaSqm: number;
    totalYuan: number;
    vsPlannedDeltaYuan: number;
    vsOwnerTargetDeltaYuan: number;
    vsBrushingModelDeltaYuan: number;
    impliedAllowanceYuanPerSqm: number;
    coverage: string;
    coats: string;
    quoteStatus: string;
    observedAt?: string;
    evidence?: string;
    materialId?: string;
    note?: string;
  }>;
  assumptions: Array<{
    key: string;
    value: number | string | boolean;
    status: 'from_overlay_declaration' | 'from_materials_yaml' | 'from_budget_base_json' | 'assumed_unconfirmed';
    source: string;
    note?: string;
  }>;
  feesStatus: Record<string, string>;
  warnings: string[];
}

export interface BudgetSnapshot {
  totalBudget: number;
  totalActual: number;
  /** Optional view context; totalBudget remains the category baseline sum. */
  phase?: PhaseId;
  /** Execution ceiling for the selected phase, sourced from its control file. */
  phaseCeiling?: number;
  /** Allocated execution amount for the selected phase, sourced from its control file. */
  phaseAllocated?: number;
  /** Remaining unallocated amount for the selected phase, sourced from its control file. */
  phaseUnallocated?: number;
  projectCeiling?: number;
  overCeilingBy?: number;
  /**
   * 作废口径留档（config/budget/base.json 的四池快照），只读展示、不参与任何计算。
   * 经 schedule/phase-1/control.yaml `budget_reconciliation.historical_baseline` 段露出，
   * 该段自带 `status: historical_reference_only` 与 source 标注。
   */
  historicalBaseline?: {
    source: string;
    totalBudgetCny: number;
    projectCeilingCny: number;
    status: string;
  };
  categories: BudgetCategory[];
  lineItems: BudgetLineItem[];
  attribution?: Record<string, BudgetAttribution>;
  /** Dry-floor tile + ordinary labor comparison; informational overlay excluded from budget totals. */
  tileBudgetPreview?: TileBudgetPreview;
  /** 涂漆范围/用量/人工与 PKG-080 对账；同为只读叠加，不并入预算总额。 */
  paintBudgetPreview?: PaintBudgetPreview;
  /**
   * 吊顶报价卡片对比（DEC-2026-10-08-C03）。`active` 那一家就是当前 actual 的来源；
   * 其余候选仅并排展示，未生效不影响任何金额。工程量一律来自 ceiling takeoff。
   */
  ceilingQuotes?: {
    activeId: string;
    source: 'quote' | 'base.json';
    comparison: Array<{
      id: string;
      contractor: string;
      quoted_at: string | null;
      status: string;
      active: boolean;
      comparable: boolean;
      comparability_notes: string[];
      total: number | null;
      deltaVsActive: number | null;
      pendingRows: string[];
      /** C12：本家明确不报的行（≠ 待报价：不报的项目进总额，待报价的项目卡住总额）。 */
      outOfScopeRows: string[];
      /** C12：本家已报价的范围，便于与别家比。 */
      coveredScope: string;
      rows: Array<{ key: string; label: string; quantity: number; unit: string; per_unit: number | null; rate_source: string; subtotal: number | null; out_of_scope: boolean }>;
    }>;
  };
}

export interface DataConfidence {
  geometry: string;
  structure: string;
  mep: string;
  materials: { candidate: number; confirmed: number; total: number };
  surveyCompleted: boolean;
  sourceDoc?: string;
  overallMaturity: 'inferred' | 'partial' | 'measured';
  warning: string;
}

export interface ValueBreakdownItem {
  roomId: string | null;
  roomName: string;
  topic: string;
  optionId: string;
  materialName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  cost: number;
}

export interface ValueAlternative {
  topic: string;
  fromOptionId: string | null;
  fromName: string;
  toOptionId: string;
  toName: string;
  savings: number;
  loses: string;
}

export interface CategoryValue {
  category: string;
  actual: number;
  budget: number;
  overBy: number;
  status: string;
  breakdown: ValueBreakdownItem[];
  alternatives: ValueAlternative[];
}

export interface ArchivedScheme {
  id: string;
  name: string;
  selections: Record<string, TopicSelection>;
  reason?: string;
  createdAt: string;
}

export interface DiffEntry {
  path: string;
  current: string | null;
  archived: string | null;
}

export interface DesignRulesConfig {
  version: string;
  objectMapping?: Array<{ pattern: string; topics: string[] }>;
  budget?: {
    baseCategoriesFrom?: string;
    topicCategories?: Record<string, string>;
    furnishingTypeToTopic?: Record<string, string>;
    lineItems?: Array<{ topic: string; quantityField?: string; calcMode?: string; applyRooms?: string[] }>;
  };
  risks?: Array<{
    id: string;
    severity: 'high' | 'medium' | 'low';
    message: string;
    when: { topic: string; options?: string[]; condition?: string };
  }>;
  constraints?: Array<{
    id: string;
    description: string;
    when: { topic: string; condition: string };
    require: { topic: string; minValue?: { field: string; value: number }; fields?: string[] };
  }>;
}

export interface LayoutRoom {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  area?: number;
  perimeter?: number;
  /** 非矩形房间边界多边形（resolveRoom 输出）；共墙按面材质的贴邻侧判定用。 */
  points?: CurtainPoint[];
}

export interface PlatformLayout {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  area?: number;
}

export interface ResolvedWallSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** 墙厚（米，宿主墙 WallDef.thickness 逐段复制；除 suppressed 墙外解析层保证已声明且 > 0）。 */
  thickness?: number;
  /** 墙线基准（宿主墙 WallDef.line_datum 逐段复制；枚举唯一实现 shared/wall-faces.ts）。 */
  line_datum?: LineDatum;
  kind?: 'line' | 'arc';
  arcOwner?: string;
  radius?: number;
  cx?: number;
  cz?: number;
  arcStart?: { x: number; z: number };
  arcEnd?: { x: number; z: number };
}

export interface WallSegment {
  id?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** 墙厚（米，> 0；WallDef.thickness 透传）。除 suppressed 墙外必填——解析层强制，缺声明 fail-closed 抛错。 */
  thickness?: number;
  segments?: Array<ResolvedWallSegment>;
  fromX?: number;
  fromZ?: number;
  fromRadius?: number;
  arcCenterX?: number;
  arcCenterZ?: number;
  openings?: ResolvedOpening[];
  /** 墙段两侧的房间 id（model-geometry 拓扑：boundary 同时含 from/to 顶点的房间），供渲染端按房间挂材质 */
  rooms?: string[];
  /** 面层配方（WallDef.finish 透传，2026-11-07 issue #98 S4 下沉）：贴砖带 + 涂装带。 */
  finish?: WallFinish;
  /** 墙线基准语义（WallDef.line_datum 透传，口径见其注释；枚举唯一实现 shared/wall-faces.ts）。 */
  line_datum?: LineDatum;
  /** 结构类型（ResolvedWall.structure 透传，2026-11-28 平面示意图：剪力墙与隔墙区分出图）。 */
  structure?: 'shear' | 'fill' | 'curtain' | 'new_partition';
  structure_status?: 'confirmed' | 'inferred';
  /** 待拆除（ResolvedWall.demolish 透传）：拆除前保留在模型内，DXF 进 A-WALL-DEMO 图层。 */
  demolish?: boolean;
  /** suppress 改判透传（WallDef.suppressed，2026-11-07 issue #98 S3）：消费方经 shared/suppression.ts。 */
  suppressed?: WallSuppression;
}

export interface OverlayPoint {
  x: number;
  z: number;
}

export interface CurtainPoint extends OverlayPoint {
  radius?: number;
  cx?: number;
  cz?: number;
}

export interface BaySillSegment {
  wallId: string;
  rooms?: string[];
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  kind?: 'line' | 'arc';
  arcOwner?: string;
  radius?: number;
  cx?: number;
  cz?: number;
  arcStart?: { x: number; z: number };
  arcEnd?: { x: number; z: number };
}

export interface BaySillWallReference {
  wallId: string;
  rooms?: string[];
  segments: BaySillSegment[];
}

/**
 * 墙脸贴砖带（2026-11-07 issue #98 第三阶段 S4：wall_region 下沉为墙对象特征）。
 *
 * 判据（issue #98 架构决议）：贴砖带没有独立身份/状态/生命周期——它的「墙 + 房间侧 +
 * along」就是定位，采购与状态都挂在墙与房间上。故不再是 overlay 平级元素，而是
 * `WallDef.finish.tile_bands[]` 的一项。
 *
 * 口径与原 wall_region 声明逐字一致（未改语义）：
 * - `along` 沿墙折线距离，自该墙 from 端累计；
 * - `height` 是带【顶标高】（不是带高）；`bottom` 缺省 0；
 * - `room` 声明该面归属房间（共墙两侧各贴各的脸，预算/审计按 (wall, room) 去重）；
 * - 渲染仍走墙中心线（检视态 depthTest=false 真透视），不加侧向偏移。
 */
export interface WallTileBand {
  id: string;
  room: string;
  along: [number, number];
  bottom?: number;
  height: number;
  zone?: 'visible' | 'covered';
  color?: string;
  reason?: string;
}

/** 墙脸涂漆带（S4：paint_region 下沉）。口径同 WallTileBand；height 缺省取墙高。 */
export interface WallPaintBand {
  id: string;
  room: string;
  along: [number, number];
  bottom?: number;
  height?: number;
  color?: string;
  reason?: string;
}

/**
 * 墙对象的面层配方（S4 下沉成果）。tile_bands 与 paint_bands 同住一个对象后，
 * 「砖漆互斥」（paint.bottom ≥ 同脸 tile 带顶）由 loader 一条机器规则校验——
 * 取代原 DEC-2026-10-09-P07 的 7 处人工对齐（parseOverlayFiles 内实现）。
 */
export interface WallFinish {
  tile_bands?: WallTileBand[];
  paint_bands?: WallPaintBand[];
}

/** bay_sill 构件的贴砖面（S4：sill_region 下沉为构件特征）。 */
export interface SillTileBand {
  id: string;
  face: 'front' | 'top' | 'underside';
  along?: [number, number];
  zone?: 'visible' | 'covered';
  color?: string;
  room?: string;
  reason?: string;
}

/** bay_sill 构件的涂装面（S4：paint_sill_region 下沉）。 */
export interface SillPaintBand {
  id: string;
  room: string;
  faces: Array<'underside' | 'front' | 'start_end' | 'end_end'>;
  finish: 'ordinary' | 'anti_mold';
  color?: string;
  reason?: string;
}

export interface BaySillFinish {
  tile?: SillTileBand[];
  paint?: SillPaintBand[];
}

/**
 * 房间顶面涂装特征（S4：paint_ceiling_region 下沉为房间特征）。
 *
 * 8 段原声明只写 room——其范围本就是几何推导（房间 footprint 减铝扣板投影，
 * shared/paint-scope.ts 的 ceilingAreaByRoom），所以声明只剩「这间房的顶面刷漆」这个意图，
 * 铝扣板扣减继续走几何，不写 exclude_aluminum 之类的镜像布尔。
 */
export interface RoomCeilingFinish {
  paint: boolean;
  reason?: string;
}

export interface CurtainRunPart {
  id: string;
  points: CurtainPoint[];
  wallRefs: string[];
  /** 宿主墙声明的幕墙带厚度（米）；由 mergeSceneElements 从 model-geometry 透传，不在 overlay 重复声明。 */
  thickness?: number;
}

/** 包管盒的可选墙锚：北端沿位由声明给出，南端 = along_start + width。 */
export interface PipeBoxWallAnchor {
  wall: string;
  wall_side: WallSide;
  along_start: number;
}

/**
 * 壁龛沿墙一条边的参照：宿主包管自身的南面（host = 包管 id）、花洒冷热水口中点
 * （host = 热水/混水口点位 id）或三联动门线与壁龛宿主墙的交点（host = 门元素 id）。
 * 沿位 = 参照沿位 + offset；同类参照南北两边只能出现一次。
 */
export interface PipeBoxNicheEdgeRef {
  host: string;
  edge: 'south' | 'cold_hot_midpoint' | 'rail_center' | 'door_line';
  offset: number;
}

/**
 * 包管盒壁龛子声明（2026-12-07）：南北两边各挂一个参照（见 PipeBoxNicheEdgeRef），
 * 净宽由两条边的沿位差派生。深度、前脸齐平与工程状态都随宿主包管盒，
 * 不设第二份 id/depth/status。
 */
export interface PipeBoxNicheDeclaration {
  wall: string;
  wall_side: WallSide;
  along: {
    north: PipeBoxNicheEdgeRef;
    south: PipeBoxNicheEdgeRef;
  };
  bottom: number;
  height: number;
  layers: 1 | 2;
  /** 两层时的隔板厚（米）；两层净高各 = (height − shelf_thickness) / 2。单层不得声明。 */
  shelf_thickness?: number;
  note?: string;
}

/**
 * 花洒正常视图的预览尺寸（2026-12-08，2026-12-14 改实物）：全部逐项声明，渲染层不从薄件惯例或杆宽反推。
 * 数值由 shower 点位的 blocker 跟踪实物尺寸复核。
 */
export interface ShowerPreviewGeometryDeclaration {
  /** 明装开关体进深（米，安装面 → 房间侧外表面）。 */
  valve_body_depth: number;
  /** 明装开关体高度（米）。 */
  valve_body_height: number;
  /** 升降杆直径（米）。 */
  rail_diameter: number;
  /** 手持花洒预览长度（米，竖向）。 */
  handset_length: number;
  /** 手持停靠中心离所在地面的高度（米）。 */
  handset_rest_height: number;
  /** 组原点离开宿主墙完成面的距离（米，0=贴墙；挂包管柱面=柱深 0.20）。 */
  mount_standoff: number;
  /** 上下支架高度（米）。 */
  rail_bracket_height: number;
  /** 置物台进深（米，独立字段，实物不同只改这里）。 */
  platform_depth: number;
  /** 开关体底标高（米，仍从现行模型干区地面起量）。 */
  valve_bottom: number;
  /** 升降杆底标高（米，仍从现行模型干区地面起量）。 */
  rail_bottom: number;
  /** 升降杆顶标高（米，仍从现行模型干区地面起量）。 */
  rail_top: number;
}

/**
 * 花洒接口需要机器断言的包络：开关宽/顶面、杆区宽、手持停侧与伸出、置物台包络。
 * 杆/开关中心均由冷热水口中点派生。preview_geometry 存在时走专用预览件，缺任一尺寸即拒绝。
 */
export interface ShowerInterface {
  valve_max_width: number;
  valve_top_max: number;
  /** 杆区/支架包络宽（米），不是杆体直径。 */
  rail_max_width: number;
  /** 手持花洒停靠侧（罗盘方向）：包络自杆中心向这一侧伸出 handset_reach_max。 */
  handset_side: WallSide;
  handset_reach_max: number;
  /** 升降杆中心相对冷热水口中点的沿位偏移（米，带号：正值=沿位增大方向）。开关以水口居中，杆可以不居中。 */
  rail_offset: number;
  /** 置物台宽度/高度（米，可选成对；无置物台的花洒不声明）。 */
  platform_width?: number;
  platform_height?: number;
  /** 专用正常视图预览尺寸；未声明时保留既有通用花洒配方。 */
  preview_geometry?: ShowerPreviewGeometryDeclaration;
}

export interface WetFloorStepDeclaration {
  /** 湿区完成面相对干区地面的抬高量（米）。 */
  height: number;
  /** 干区侧棱部斜面的平面宽度（米）。 */
  bevel_width: number;
  /** 湿区北墙 id；由解算器验证它确为门所属房间边界。 */
  north_wall: string;
  /** 北墙朝向湿区的一侧。 */
  north_wall_side: WallSide;
  /** 顶面跟随湿区完成面的给排水点位 id。 */
  plumbing_point_ids: string[];
}

export type SceneElement =
  // 面层配方自 2026-11-07 issue #98 第三阶段 S4 起不再是平级元素：wall_region /
  // paint_region 下沉为 wall.finish（tile_bands / paint_bands），sill_region /
  // paint_sill_region 下沉为 bay_sill.finish（tile / paint），paint_ceiling_region
  // 下沉为房间特征 ceiling_finish。overlay schema 15 → 10 类，SceneBuilder 的
  // case 分支改为对象属性驱动；检视态三层隔离（wall-tile / wall-paint / pipe-chase）
  // 的 userData.inspectionLayer 与开关原样保留。
  // 2026-11-17 包管 pipe_box 入账：overlay schema 10 → 11 类。
  | { type: 'wall'; id: string; x1: number; z1: number; x2: number; z2: number; thickness?: number; segments?: Array<{ x1: number; z1: number; x2: number; z2: number }>; openings?: ResolvedOpening[]; rooms?: string[]; finish?: WallFinish; line_datum?: LineDatum; structure?: 'shear' | 'fill' | 'curtain' | 'new_partition'; structure_status?: 'confirmed' | 'inferred'; demolish?: boolean }
  | { type: 'curtain_run'; id: string; points: CurtainPoint[]; height: number; closed?: boolean; parts?: CurtainRunPart[]; thickness?: number; wallRefs?: string[] }
  | { type: 'wall_run'; id: string; points: OverlayPoint[]; height: number; thickness?: number; line_datum?: LineDatum; color?: string; roughness?: number }
  // 墙面找平/填平层（2026-12-05）：独立于结构墙厚的完成面补层。只渲染面层，不改墙中线/房间边界；
  // 碰撞不需要（与 wall_corner_fill 同属饰面），但必须声明宿主墙、房间侧和沿墙区间，禁止写绝对 x/z。
  | { type: 'wall_fill'; id: string; wall: string; room: string; wall_side: WallSide; along: [number, number]; bottom: number; height: number; thickness: number; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  // 踢脚线常显条带（DEC-2026-10-28-R01/R02）：与墙特征面层的检视态不同，
  // 本类型在正常视图里就可见、不透明、贴房间侧墙面。height 必填且代码里不得给默认值——
  // 高度是可调数据。S5（2026-11-07）：24 段平级声明已删（finish-surfaces.yaml 退场），
  // 本类型保留为**派生产物**——由墙特征 finish.paint_bands[] 派生（非湿区房间逐段生成，
  // shared/skirting-derivation.ts），height/color 取 finish-defaults.yaml 的 skirting 锚点；
  // 消费方（SceneBuilder/DXF A-SKIRT/HouseScene 审计/碰撞豁免）零改动。
  | { type: 'skirting_region'; id: string; wall: string; room: string; along: [number, number]; bottom?: number; height: number; color?: string; reason?: string }
  // glass_infill / hinged_glass_door 已于 issue #98 第三阶段 S1 删除：overlay 0 元素
  // （hinged 自 DEC-2026-09-07-054 客卫玻璃门取消后无声明；glass_infill 从未启用），
  // schema 与全部消费分支同步退场，不保留墓碑。
  | { type: 'frosted_privacy'; id: string; points: CurtainPoint[]; height: number; sill?: number; offset?: number; finish: 'frosted_privacy' }
  // floor_region 的算量口径（DEC-2026-10-09-P16）：**默认计入**，标了 `excluded: true` 才排除。
  // 与旧 `costed` 相反——旧标志要求每条都手工 opt-in，等于把「这块地是不是已被某个 applyRooms
  // 房间算过」这件几何已知的事再手抄一遍（改一处忘另一处即双计/漏计）。现在「整块落在已计费
  // 房间内」由 shared/masonry-takeoff.ts 的 floorRegionInsideCostedRoom 按几何处理：普通过渡区跳过
  // （2026-10-13 预算计算架构根治（commit 749426e0）阶段 2 第二半起唯一实现，server/budget-calculator.ts 只负责装配输入）；
  // `room + follow` 同时声明时表示已计费房间内部的独立地面材料区：从宿主房间面积扣出，
  // 再按 follow 房间的有效材质和干/湿费率计量；单独的 follow 仍表示外部过渡区。
  // `excluded` 只保留给几何说不清的例外（开发商已铺 / 业主裁定不铺），且必须带 reason。
  | { type: 'floor_region'; id: string; points: CurtainPoint[]; room?: string; reason?: string; follow?: string; excluded?: boolean }
  | { type: 'bay_sill'; id: string; points: OverlayPoint[]; depth: number; sill: number; height: number; reason?: string; wallRefs?: BaySillWallReference[]; front_path?: OverlayPoint[]; along?: [number, number]; finish?: BaySillFinish }
  | { type: 'railing_run'; id: string; points: CurtainPoint[]; height: number }
  | { type: 'sliding_door_run'; id: string; points: OverlayPoint[]; height: number; panels?: number; open?: boolean }
  // 口袋门（2026-12-02）：四联动长虹玻璃口袋门。pocket_side = 口袋所在端（'start' = points[0] 端，
  // 'end' = points[1] 端）；开态门扇叠收进口袋侧（沿位 panelWidth/2 - 0.05，无沿向错开），
  // 闭态铺满洞口。overlay schema 11 → 12 类。
  | { type: 'pocket_door_run'; id: string; points: OverlayPoint[]; height: number; panels?: number; open?: boolean; pocket_side: 'start' | 'end'; conceal_track?: boolean }
  // 单扇实心吊轨口袋门（2026-12-03）：门扇固定一枚，开态向 pocket_side 叠收；
  // mount_side 声明门扇/套板所处的墙脸，leaf_thickness 与 casing_depth 为设计推定值，厂家节点冻结后复核。
  | { type: 'single_pocket_door_run'; id: string; opening_id: string; points: OverlayPoint[]; height: number; open?: boolean; pocket_side: 'start' | 'end'; mount_side: 'north' | 'south' | 'east' | 'west'; leaf_thickness: number; casing_depth: number; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  // 多联动吊轨推拉门（2026-12-06）：清玻璃、轨道上结构板或梁为类型语义，不设 glass/track_mount。
  // 门线由 line_anchor 墙脸派生，两端只认 start_wall/end_wall 墙脸；frame_side 为干区框带侧，
  // stack_side 为开态叠收端。overlay schema 17 → 18 类。
  | { type: 'multi_panel_sliding_door_run'; id: string; room: string; line_anchor: { wall: string; wall_side: WallSide; along: number }; start_wall: { wall: string; wall_side: WallSide }; end_wall: { wall: string; wall_side: WallSide }; panels: number; height: number; leaf_bottom_gap: number; open: boolean; stack_side: WallSide; frame_side: WallSide; frame_depth: number; leaf_thickness: number; wet_floor_step?: WetFloorStepDeclaration; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  | { type: 'shower_screen'; id: string; points: OverlayPoint[]; height: number; sill?: number }
  | { type: 'curtain'; id: string; points: CurtainPoint[]; height: number; room?: string; kind?: 'sheer_blackout' | 'blinds'; offset?: number; note?: string }
  // 包管盒（2026-11-17）：排水立管贴砖包管盒。量走 masonry-takeoff。
  // 2026-12-08 起完整墙锚盒（客卫）在正常视图出实体；无墙锚盒仍只出检视幽灵体。
  // 碰撞不需要（贴墙角盒，不占通道）。
  | { type: 'pipe_box'; id: string; room: string; riser: string; pipes: 1 | 2; width: number; depth: number; faces: 2 | 3; bottom: number; top: number; pipeDiameterMm: number; wall?: string; wall_side?: WallSide; along_start?: number; column_width?: number; shower_mount?: string; niche?: PipeBoxNicheDeclaration; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  // 表面剥离（2026-12-05）：铲防水 / 铲腻子 / 去漆改贴砖等面积类拆改活。
  // 只进拆改检视层（橙色 modify），不渲染、不进碰撞/DXF/算量；墙面按命名墙 +
  // 房间侧出幽灵板（top 缺省取各墙自身高度），顶面克隆房间顶板。overlay schema 14 → 17 类。
  | { type: 'surface_strip'; id: string; room: string; surface: 'wall' | 'ceiling'; walls?: string[]; work: 'strip_waterproof' | 'strip_putty' | 'strip_paint_tile'; bottom?: number; top?: number; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  // 待拆门体 / 栏杆（2026-12-05）：原始门体、未建模栏杆等无几何可挂的拆除项。
  // 只有声明 + note，层里只出规格、几何进 missing，不编坐标。
  | { type: 'demo_door'; id: string; door: string; room?: string; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string }
  | { type: 'demo_railing'; id: string; scope: string; room?: string; status?: ComponentStatus; blocker?: ComponentBlocker; note?: string };

export interface CadLayoutYaml {
  version: string;
  source: string;
  unit: string;
  scale: number;
  origin: { x: number; z: number };
  export_date: string;
  rooms: LayoutRoom[];
  platform?: PlatformLayout;
  walls?: WallSegment[];
}

// ── Vertex 关系引擎新类型（Phase 1）──

export interface Vertex {
  id: string;
  x: number;
  z: number;
  radius?: number;
}

/**
 * 墙的 suppress 属性（2026-11-07 issue #98 第三阶段 S3）：该墙的实体盒不渲染、不碰撞、
 * 不可贴砖/涂漆/挂载，由 replacement 指定的围护对象（envelope curtain_run / railing_run）
 * 接管其实体表现。它不是"删除墙"——墙仍留在 model-geometry（topology / 家具宿主 /
 * MEP 穿墙判定都还在）。
 *
 * 改判来历：原 overlay.yaml 顶层 `suppress:`（8 条 wall/walls/region 选择器）有 10 处独立
 * 实现 + config/spatial-validation.yaml 的 overlay_replacements 镜像表，S3 把它们收敛成
 * 墙条目上的这一条属性 + replacement 对象 id 直引用。语义唯一权威实现在
 * shared/suppression.ts；region 包围盒选择器随镜像表一并退场（迁移前 0 使用）。
 */
export interface WallSuppression {
  reason: string;
  /** 接管该墙实体表现的围护对象 id（config/model/envelope/openings.yaml 的 curtain_run / railing_run）。 */
  replacement: string;
}

export interface WallDef {
  id: string;
  from: string;
  to: string;
  height: number;
  /**
   * 墙厚（米，必须 > 0；2026-11-29 阶段 1 起必填）：除 suppressed 墙外必填，缺失/非有限数/
   * ≤ 0 在解析层（server/layout-resolver.ts resolveWall）抛错，不许代码兜底默认。
   * 全部厚度/完成面距离解算走 shared/wall-faces.ts（wallFaces / faceDistance）。
   */
  thickness?: number;
  openings?: OpeningDef[];
  /** 结构类型：shear=剪力墙(禁开横槽/慎穿孔), fill=填充墙, curtain=幕墙(禁挂载), new_partition=新建隔墙 */
  structure?: 'shear' | 'fill' | 'curtain' | 'new_partition';
  /** 结构类型来源：confirmed=交房实测/图纸确认, inferred=按图纸或结构推断、未经现场确认 */
  structure_status?: 'confirmed' | 'inferred';
  /**
   * 待拆除（2026-11-27 业主裁定，PKG-020）：拆除前保留在模型内，拆除执行后按实测删除。
   * DXF 出图进 A-WALL-DEMO 图层（虚线 + 拆标注），平面示意图同口径。未声明 = 保留。
   */
  demolish?: boolean;
  /**
   * suppress 改判（2026-11-07 issue #98 第三阶段 S3）：实体表现被围护对象接管。
   * 声明侧语义与字段口径见 WallSuppression；消费方一律经 shared/suppression.ts，
   * 禁止各自 flatMap overlay.suppress（那 10 处副本已删）。
   */
  suppressed?: WallSuppression;
  /**
   * 墙线基准语义（2026-11-06 业主口径 A，落实 pending #76）：centerline = 模型线即渲染墙盒
   * 中心线，完成面 = 线 ± 墙厚之半（厚度按墙声明经 shared/wall-faces.ts 解出，不再有全局
   * WALL_THICKNESS）。挂墙家具的宿主墙必须声明（verify-furniture-placement 强制）。
   * 2026-11-29 阶段 1 起枚举扩为 LineDatum（centerline | face:north/south/east/west）：
   * face:* 只允许用在轴线对齐的墙段上，且 datum 方向须与墙轴一致——解析层经
   * shared/wall-faces.ts 的 assertFaceDatumOnAxis 校验。脸/心翻转待 #76 量房裁定，
   * 扩枚举时同步全部消费方（furniture-placement / InfrastructureBuilder / DXF），
   * 不得只改声明。
   */
  line_datum?: LineDatum;
  /**
   * 面层配方（2026-11-07 issue #98 第三阶段 S4 下沉）：该墙脸上的贴砖带与涂装带。
   * 原 overlay.yaml 的 wall_region(18)/paint_region(31) 平级元素，按 issue #98 判据
   * （无独立身份/状态/生命周期）下沉为墙对象特征。along/height/bottom/room 口径见
   * WallTileBand；砖漆互斥由 parseOverlayFiles() 机器校验。
   */
  finish?: WallFinish;
}

export interface RoomDef {
  id: string;
  name: string;
  boundary: string[];
  height: number;
  type?: string;
  /** Semantic boundary only; visible surfaces and quantities must come from explicit overlay/config declarations. */
  semantic_only?: boolean;
  /**
   * 顶面涂装特征（S4：paint_ceiling_region 下沉）。只表达「这间房顶面刷漆」的意图；
   * 范围由几何推导（房间 footprint − 铝扣板投影），不在此声明扣减明细。
   */
  ceiling_finish?: RoomCeilingFinish;
}

export interface PlatformDef {
  id: string;
  name: string;
  boundary: string[];
  height: number;
}

/**
 * 结构梁（issue #98 第六阶段 S2-A：把 `原量房台账（已于 S2-B 退场）` 的「梁体推断」表
 * 里的板跨推断，以及图纸读出的梁位，上到几何对象本体）。
 *
 * 全部条目都是**量房待填目标**：`structure_status: inferred` + `not_for_construction: true`，
 * 不得作为开孔/穿梁/压标高的施工依据。图纸梁位读数的权威副本住
 * `config/hvac.yaml` 的 `reference_constraints`（来源图纸只在那处登记一次），
 * 这里的 `inferred.constraint_ref` 是**指针**，不复制数字——避免第二份真相。
 * 2026-12-06 邻户图退役：原按邻户同户型图登记的三条指针梁删除，指针字段由 neighbor_ref 改名。
 */
export interface BeamDef {
  id: string;
  /** 梁的走向：east_west = 东西向梁，north_south = 南北向梁。 */
  orientation: 'east_west' | 'north_south';
  /** 定位线（米，model-geometry 局部坐标）：东西向梁给 z 与 x 范围，南北向梁给 x 与 z 范围。 */
  line: { x1: number; x2: number; z1: number; z2: number };
  /** 结构类型来源。梁体推断一律 inferred——自家量房前无 confirmed 梁。 */
  structure_status: 'inferred';
  /** true = 不得作为施工依据（推断值，量房后才可进交底）。 */
  not_for_construction: true;
  /** 推断依据：height/width 为区间时给 [min, max]；basis 说清凭什么推；constraint_ref 指 hvac 约束 id。 */
  inferred: {
    height?: [number, number];
    width?: [number, number] | number;
    basis: string;
    constraint_ref?: string;
  };
  note?: string;
}

export interface VertexLayoutYaml {
  version: string;
  unit: string;
  scale: number;
  origin: { x: number; z: number };
  vertices: Vertex[];
  rooms: RoomDef[];
  platform?: PlatformDef;
  /**
   * 其余独立室外构件（如北平台 north_platform）：与 platform: 同形（id/name/
   * boundary/height），只作几何记录、不进 rooms、不进套内与赠送面积汇总。
   * 渲染层读它画地面；其余消费方（算量/包/核查）不读，见 model-geometry.yaml
   * platforms: 注释。
   */
  platforms?: PlatformDef[];
  walls: WallDef[];
  /**
   * 结构梁（issue #98 S2-A 从 pending-site-data 台账上对象）。当前只作登记与测试读取，
   * 无运行期几何消费方——梁是量房待填项，`not_for_construction: true`。
   */
  beams?: BeamDef[];
}

export interface ResolvedRoom extends RoomLayout {
  points?: CurtainPoint[];
  area?: number;
  boundary_count: number;
}

export interface ResolvedWall {
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  height: number;
  /** 墙厚（米，WallDef.thickness 透传；除 suppressed 墙外解析层保证已声明且 > 0）。 */
  thickness?: number;
  segments?: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  openings?: ResolvedOpening[];
  fromX?: number;
  fromZ?: number;
  fromRadius?: number;
  arcCenterX?: number;
  arcCenterZ?: number;
  rooms?: string[];
  bayRooms?: string[];
  structure?: 'shear' | 'fill' | 'curtain' | 'new_partition';
  structure_status?: 'confirmed' | 'inferred';
  /** 待拆除（WallDef.demolish 透传）：拆除前保留在模型内，DXF 进 A-WALL-DEMO 图层。 */
  demolish?: boolean;
  /** 面层配方（WallDef.finish 透传，2026-11-07 issue #98 S4 下沉）。 */
  finish?: WallFinish;
  /** 墙线基准语义（WallDef.line_datum 透传，口径见其注释；枚举唯一实现 shared/wall-faces.ts）。 */
  line_datum?: LineDatum;
  /** suppress 改判透传（WallDef.suppressed，2026-11-07 issue #98 S3）：消费方经 shared/suppression.ts。 */
  suppressed?: WallSuppression;
}

export interface ResolvedLayout {
  rooms: ResolvedRoom[];
  platform?: ResolvedRoom;
  /** 其余独立室外构件（见 VertexLayoutYaml.platforms），渲染层画地面用。 */
  platforms?: ResolvedRoom[];
  walls: ResolvedWall[];
  vertices: Vertex[];
  openEdges: Array<{ room: string; from: string; to: string }>;
}

export type CalcMode = 'area' | 'length' | 'count' | 'fixed';

export interface FurnitureDef {
  roomId: string;
  type: string;
  position: { x: number; z: number };
  rotation?: number;
}

export interface ElectricalMarker {
  roomId: string;
  type: 'switch' | 'outlet' | 'network' | 'curtain_power';
  wall: 'north' | 'south' | 'east' | 'west';
  height: number;
  offset: number;
}

export type ElectricalPointType =
  | 'socket'
  | 'switch'
  | 'switch_2way'
  | 'network'
  | 'usb'
  | 'floor_socket'
  | 'strong_panel'
  | 'weak_panel'
  | 'ac_controller'
  | 'ceiling_light'
  | 'pendant'
  | 'dome'
  | 'wall_lamp'
  | 'downlight'
  | 'led_strip'
  | 'track_light'
  // 2026-10-05 起夜路径低位引导灯/床头小夜灯（DEC-2026-10-05-R15）：安装高度 0.25–0.40m，
  // 由 verify 规则强制区间；不复用 ceiling_light/downlight，避免污染天花净空校验。
  | 'night_light'
  // 2026-12-11 玄关感应开灯：吸顶式人体感应器（PIR），进门即亮玄关筒灯，墙控开关保留作备用；
  // 触发位置与灯位真实落位，不只写文字。
  | 'motion_sensor'
  // 2026-12-28 业主裁定（六台美的 P-SS 内机电源）：固定布线的接线点——吊顶内装接线盒 +
  // 固定线管，不装插座面板、不用插头（说明书第05页「室内机禁止用插头供电」）。id 保留
  // sock_ 前缀仅为引用稳定（见 config/electrical.yaml 六条 sock_*_ac 的 note）。
  | 'junction_box';

export type ElectricalPointStatus = 'measured' | 'likely' | 'inferred' | 'pending';

/**
 * 构件工程状态词（issue #98 第六阶段 S2-A「状态上对象」）。
 *
 * 电气/给排水/吊顶三类构件**只有一个**能写状态的字段：`status`。词汇在既有
 * measured / likely / inferred / pending 之上补两个词，与 `config/state-model.yaml`
 * 的 `status_vocabulary` 逐键对齐：
 *
 *   measured   现场实测几何（电气/给排水既有精度词）
 *   likely     未核实估计（电气/给排水既有精度词，词汇表映射为 inferred）
 *   inferred   图纸读数/设计推断，未经现场复核
 *   pending    明确待量房/待选型/待深化图/待裁定——**必须同时声明 `blocker`**
 *   confirmed  有成交/裁定依据的确认（HVAC anchor 既有词，S2-A 起三类构件同词同义）
 *   undeclared 显形申报「本构件状态未申报」——**必须同时声明 `blocker`**（卡在什么上）
 *
 * 为什么 electrical 曾经的 `position_status` 退场：它是第二个能写构件状态的字段
 * （采集器二选一读），同一事实两处可写。S2-A 后位置精度不再是独立状态字段，
 * 「位置待核」由 `status: pending` + `blocker.kind: site_measurement` 承载；
 * 仅 `shared/mep-takeoff.ts` 的算量延期仍按 `position_status === 'pending'` 判定的
 * 两个预留占位点（sock_child_ac / sock_kitchen_oven）保留该字段，见其 schema 注。
 */
export type ComponentStatus = ElectricalPointStatus | 'confirmed' | 'undeclared';

/** 阻塞项类别（`blocker.kind`）：这个构件卡在哪一类事上。 */
export type BlockerKind =
  | 'site_measurement'       // 量房待测
  | 'pending_selection'      // 待选型（SKU/型号/方案未定）
  | 'pending_vendor_drawing' // 待深化图（厂家/橱柜/柜商出图）
  | 'pending_adjudication'   // 待裁定（业主/设计决策未拍板）
  | 'unclosed_conflict';     // 冲突未闭（两处口径互相矛盾）

/** 阻塞项责任方（`blocker.owner`）：谁推动才能解锁。可多值。 */
export type BlockerOwner =
  | '业主' | '设计' | '量房' | '厂家' | '商家'
  | '电工' | '柜商' | '运营商' | '物业' | '燃气公司' | '经销商'; // 2026-11-28 B4：空调经销商（昊昊）为预留孔现场定位的属主之一

/**
 * 构件自带的未决声明（issue #98 S2-A）：`status` 为 pending / undeclared 时必填。
 *
 * 四个字段合起来回答决策铁律第 2 条的三问——谁负责（owner）、什么事件能解锁
 * （trigger）、为什么卡（rationale）、什么条件下结论反转（reverses_if）。
 * 缺任何一项 = 这条未决没有 owner 与期限，等于没写。
 */
export interface ComponentBlocker {
  kind: BlockerKind;
  owner: BlockerOwner[];
  /** 短语：什么事件能解锁（如「厂家深化图到手」「量房实测梁底」）。 */
  trigger: string;
  /** 散文：什么条件下结论反转。 */
  reverses_if: string;
  /** 散文：为什么卡。 */
  rationale: string;
}

export type ElectricalPointServiceability = 'usable' | 'blocked' | 'superseded';
export type WallSide = 'north' | 'south' | 'east' | 'west';
export interface FurnitureFaceMountAnchor {
  kind: 'furniture_face';
  furnitureId: string;
  face: WallSide;
  /** Distance from the furniture finish face to the fixture body. */
  surfaceGap?: number;
}

export interface ElectricalFixtureAppearance {
  style: 'warm_white_matte_modular';
  module: 'five_hole_replaceable_usb_c' | 'two_way_rocker';
  faceplate_width: number;
  faceplate_height: number;
  projection: number;
  panel_group?: {
    id: string;
    role: 'north' | 'south';
    center_spacing: number;
    union_width: number;
  };
}

export interface ElectricalPoint {
  id: string;
  room: string;
  type: ElectricalPointType;
  /**
   * 绝对坐标（issue #98 第四阶段 S3 起只属于绝对定位来源）：C/D/E/F 组点位（顶面灯位/
   * 建筑服务基准/地面排水口/器具邻接点）以声明 x/z 为唯一事实源。沿墙与挂载点位不再
   * 声明 x/z——平面位置由 wall + along / mount 解算（shared/point-placement.ts），
   * S1/S2 的迁移期断言（解析结果 == 声明值，容差 0.005m）已全绿并随字段一并删除。
   */
  x?: number;
  z?: number;
  wall?: string;
  wallSide?: WallSide;
  /** 沿墙距离（米），起算 = 墙段起点顶点沿折线累计（shared/point-placement.ts）。 */
  along?: number;
  /** 离开完成面的附加量（米，带符号；默认 0 = 完成面）。 */
  face_offset?: number;
  /** 家具挂载定位来源（issue #98 S2 真挂载：位置 = 宿主脸 + along + face_offset，解析见 shared/point-placement.ts）。 */
  mount?: { furniture_id: string; face: WallSide; surface_gap?: number; along: number; face_offset?: number };
  /** 上飘窗底面灯具宿主：x/z 仍走 absolute，height 必须等于 bay.sill；供空间校验核对安装面。 */
  bay_mount?: { bay_id: string; face: 'underside' };
  /** 驱动器与检修路径声明；禁止把驱动封死在飘窗空腔内。 */
  driver_service?: {
    location: 'ceiling_void' | 'fixture_base';
    access: string;
    replaceable_from_below: boolean;
    min_service_clearance_m: number;
  };
  /** 锚点引用定位来源（S4：F 组转家具挂载 / 暖通 ref 通道）。offset 为世界轴偏移（米），相对宿主中心（issue #98 二阶段 S1）。 */
  anchor?: { source: string; id: string; offset?: { x: number; z: number }; height_from?: 'host_top' };
  /** 显式绝对坐标意图（C/D/E/F 组：顶面灯位/建筑服务基准/地面排水/器具邻接点）。 */
  absolute?: boolean;
  /** 宿主意图标注（只作文档与校验输入，不参与解算）。 */
  host_intent?: string;
  /**
   * 沿墙位置由同墙宿主点位派生：along = 宿主 along + offset（成对点位；
   * 解算见 shared/point-placement.ts resolvePointPlacementInWalls，宿主移动本点自动跟随）。
   */
  along_host?: { id: string; offset: number };
  mountAnchor?: FurnitureFaceMountAnchor;
  temp?: number;
  /** 灯具光束角（全角，度）；与 temp 同为光学意图，供避障/眩光复核。 */
  beam_angle_deg?: number;
  /** 灯带长度（米）；仅 led_strip，缺省保持既有 2.4m。 */
  length?: number;
  /** 灯带走向；仅 led_strip，缺省保持既有沿 z。 */
  axis?: 'x' | 'z';
  count?: number;
  heads?: number;
  recessed?: boolean;
  width?: number;
  depth?: number;
  height?: number;
  mount_height?: number;
  body_height?: number;
  status?: ComponentStatus;
  /**
   * 位置精度（历史字段，2026-11-08 S2-A 起**不再是构件状态字段**）。
   *
   * 构件状态唯一来源是 `status`（见 ComponentStatus 注）。本字段只剩一个消费者：
   * `shared/mep-takeoff.ts` 的算量延期判定（`status === 'pending' && position_status === 'pending'`
   * = 「点位尚未具备可报价/施工的稳定归属」）。当前仅 sock_child_ac / sock_kitchen_oven /
   * sock_booster_pump_reserve 三个预留占位点声明它（2026-11-27 增压泵预留插座加入；双 pending
   * 仍是算量延期的判定条件，字段只许具名预留点用）；其余点位的「位置待核」已由 `status: pending` + `blocker` 承载。
   */
  position_status?: ElectricalPointStatus;
  /** 未决声明：`status` 为 pending / undeclared 时必填（issue #98 S2-A）。 */
  blocker?: ComponentBlocker;
  /** Machine-readable endpoint usability; point geometry may remain for history/rendering after it stops being serviceable. */
  serviceability_status?: ElectricalPointServiceability;
  /**
   * 智能开关零线口径（2026-10 电气 lint (c) `switch_neutral_policy_undeclared` 的落点）：
   * `true` = 底盒已预留零线（智能开关可回零线供电）、`false` = 单火线方案不回零。
   * 缺省即"未声明"，lint 会按 warning 登记；note 里写"零线/中性线/neutral"等价于显式声明。
   * 依据：config/house.yaml 智能家居条目承诺"智能开关零线"，schema 侧长期无字段可机器核验。
   */
  neutral?: boolean;
  appearance?: ElectricalFixtureAppearance;
  note?: string;
}

export type ElectricalTopologyStatus = 'confirmed' | 'proposed' | 'pending';
export type ElectricalPanelKind = 'strong' | 'weak';
export type ElectricalCircuitPurpose = 'lighting' | 'hvac_power' | 'dedicated_load' | 'ordinary_power';
export type ElectricalControlKind = 'switch' | 'switch_2way' | 'switch_multiway' | 'dimmer' | 'motion_sensor';

export interface ElectricalTopologyPanel {
  id: string;
  kind: ElectricalPanelKind;
  status: ElectricalTopologyStatus;
  source_point_id: string;
}

export interface ElectricalTopologyCircuit {
  id: string;
  panel_id: string;
  purpose: ElectricalCircuitPurpose;
  status: ElectricalTopologyStatus;
  member_point_ids: string[];
  dedicated_load?: boolean;
  // 2026-11-07 issue #98 S3：source_circuit_id（点位侧 circuit 词汇 → 回路 id 的间接层）已废——
  // 点位侧 circuit 字段退役后没有读者，留着就是一份会对不上的死映射。
  capacity?: string;
  wire_size?: string;
  breaker?: string;
  note?: string;
}

export interface ElectricalTopologyControl {
  id: string;
  kind: ElectricalControlKind;
  status: ElectricalTopologyStatus;
  switch_point_ids: string[];
  target_point_ids: string[];
  // 2026-12-11 玄关感应开灯：motion_sensor 控制组的触发器 id（感应器点位），与 switch_point_ids 二选一；
  // 感应触发与墙控开关是并联关系（感应自动亮、开关手动备用），不是两组互不联动的手动开关。
  sensor_point_ids?: string[];
  note?: string;
}

export interface ElectricalTopology {
  version: string;
  panels: ElectricalTopologyPanel[];
  circuits: ElectricalTopologyCircuit[];
  controls: ElectricalTopologyControl[];
  pending_parameters: string[];
}

export interface ElectricalLintIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  id?: string;
}

export interface ElectricalLintResult {
  errors: ElectricalLintIssue[];
  warnings: ElectricalLintIssue[];
  counts: { errors: number; warnings: number; circuits: number; controls: number; coveredPoints: number; uncoveredPoints: number };
}

// 2026-10-04 A6：新增 `leb`（局部等电位端子箱）。GB 55038-2025 7.4.7 要求设局部等电位
// 联结的场所应做 LEB，本项目主卫/客卫均在列。**枚举值补齐不等于可以造点位**——
// 端子箱位置未知，config/plumbing.yaml 里一个 leb 点都没建，登记见
// 原量房台账 #43（已退场，未决项现由对象 blocker 承载）；位置/联结清单回来后再落点。
// 2026-10-05 给排水 v1 落地：新增 `drain_riser` / `gas_meter` / `duct` —— 分别对应
// pending-site-data #6/#7/#16/#19（排水立管）、#9/#18（燃气表）、#10/#17（厨房排烟道，
// 业主 2026-10-05 批准并入 plumbing.yaml，不新建 ductwork.yaml）。三个值都只承载
// **已登记的推断锚点**：坐标必须能在 原量房台账（已于 S2-B 退场） 找到出处，一个数都不新造。
// pump_reserve 是 reserve-only 的柜内预留包络，不是给水管线端点：不得带 water_temp/water_dn/
// diameter，不进 MEP 路由、算量、topology 或验收必装项；仅由预留/MEP 检视层显示线框。
// 2026-12-05 新增 `gas_connection` / `flue_outlet`：热水器燃气/排烟接口的家具锚点，只作候选协调，不进入水电算量。
export type PlumbingPointType = 'faucet' | 'toilet' | 'shower' | 'shower_inlet' | 'drain' | 'washer' | 'faucet_outdoor' | 'leb' | 'drain_riser' | 'gas_meter' | 'gas_connection' | 'duct' | 'flue_outlet' | 'water_supply' | 'water_heater' | 'pump_reserve';

/**
 * 给排水点位精度等级。取值口径与 原量房台账（已于 S2-B 退场） 的三级精度一致
 * （`inferred` 图纸/规范推断 → `measured` 现场量房确认），并沿用电气点位的
 * `status` 字段先例（shared/types.ts ElectricalPointStatus）：「先推断、后实测」。
 */
export type PlumbingPointStatus = 'measured' | 'likely' | 'inferred' | 'pending';
/** 施工状态：点位是否可以进入施工交底。口径与 MEP 路线 construction_status 一致。 */
export type PlumbingConstructionStatus = 'confirmed' | 'inferred' | 'pending';

export interface PlumbingPoint {
  id: string;
  room: string;
  type: PlumbingPointType;
  /** 绝对坐标（S3 起只属于绝对定位来源）：建筑服务基准/地面排水口等 C/D/E 组点位的事实源。 */
  x?: number;
  z?: number;
  wall?: string;
  wallSide?: WallSide;
  /** 沿墙距离（米），起算 = 墙段起点顶点沿折线累计（shared/point-placement.ts）。 */
  along?: number;
  /** 离开完成面的附加量（米，带符号；默认 0 = 完成面）。 */
  face_offset?: number;
  /** 家具挂载定位来源（S4 启用）。 */
  mount?: { furniture_id: string; face: WallSide; surface_gap?: number; along?: number; face_offset?: number };
  /** 锚点引用定位来源（S4 启用）。offset 为世界轴偏移（米），相对宿主中心（issue #98 二阶段 S1）。 */
  anchor?: { source: string; id: string; offset?: { x: number; z: number }; height_from?: 'host_top' };
  /** 显式绝对坐标意图（C/D/E/F 组）。 */
  absolute?: boolean;
  /** 宿主意图标注（只作文本与校验输入，不参与解算）。 */
  host_intent?: string;
  /**
   * 沿墙位置由同墙宿主点位派生：along = 宿主 along + offset（混水阀双进水口等成对点位；
   * 解算见 shared/point-placement.ts resolvePointPlacementInWalls，宿主移动本点自动跟随）。
   */
  along_host?: { id: string; offset: number };
  note?: string;
  height?: number;
  /** 精度等级（推断/实测口径）。构件状态的唯一字段（issue #98 S2-A）。 */
  status?: ComponentStatus;
  /** 未决声明：`status` 为 pending / undeclared 时必填（issue #98 S2-A）。 */
  blocker?: ComponentBlocker;
  /** 施工状态：pending = 不作为施工依据，量房升级后才可进交底。 */
  construction_status?: PlumbingConstructionStatus;
  /** 推断坐标的不确定度（米）。仅推断点位填写，量房后删除。 */
  uncertainty_m?: number;
  /** true = 明确声明不作为施工依据（推断坐标/未冻结 SKU）。 */
  not_for_construction?: boolean;
  /** 管路/设备口径直径（米），如排水立管 0.075、排烟道 0.15。 */
  diameter?: number;
  /**
   * 给水水温口径（算量分冷热桶用）。mixed = 冷热双进（台盆/淋浴/洗衣机）。
   * 由 shared/mep-takeoff.ts 读取，禁止从 note 文字推断。
   */
  water_temp?: 'hot' | 'cold' | 'mixed';
  /** 给水管公称口径（PPR，mm）。仅给水类点位声明。 */
  water_dn?: 20 | 25 | 32;
  /** 排水管公称口径（PVC-U，mm）。分级见 docs/mep-construction-guidance.md §3.4（de110/de75/de50）。 */
  drain_dn?: 50 | 75 | 110;
  /** 花洒接口包络；仅花洒点位声明，杆/开关中心由冷热水口中点派生。 */
  interface?: ShowerInterface;
  /** 地面排水口饰面；invisible_tile = 100×100 方形嵌砖隐形地漏（仅地面 drain 可用）。 */
  finish?: 'invisible_tile';
}

export const VALID_CEILING_TYPES = [
  'drop',
  'integrated',
  'cove',
  'none',
  'ac_indoor',
  'aluminum_buckle',
] as const;

/** 吊顶工艺/计价类别（算量与高亮口径，与渲染类型正交）。真源在 shared/ceiling-takeoff.ts。 */
import type { CeilingPanelGloss, CeilingPricingForm, CeilingTradeClass, CeilingWaveEdge } from './ceiling-takeoff.js';
import type { CeilingFrameSpec } from './ceiling-frame.js';
export type { CeilingFrameSpec, CeilingFrameSide, CeilingFrameFace } from './ceiling-frame.js';
import type { CeilingBaySpec } from './ceiling-bay.js';
export type { CeilingBaySpec, CeilingBayFace, CeilingBayPortSpec, CeilingBayOpeningSpec } from './ceiling-bay.js';
export type { CeilingPanelGloss, CeilingPricingForm, CeilingTradeClass, CeilingWaveEdge };

export interface CeilingZone {
  id: string;
  room: string;
  type: (typeof VALID_CEILING_TYPES)[number];
  thickness?: number;
  /**
   * 显式完成面盒底标高（米，2026-12-10 主卧薄窗帘盒）：贴顶板底的薄盒用——不声明时
   * 完成面仍为 `roomHeight − thickness`（原行为完全不变）；声明时渲染（板面/侧壁/skirt）
   * 与算量同走此值，fail-closed 校验 `bottom + thickness == host_top`（见 ceilingZoneBottomY）。
   */
  bottom?: number;
  /** 宿主顶板底标高（米）：声明 bottom 时必填，用于 fail-closed 校验盒顶贴顶，不参与几何。 */
  host_top?: number;
  /**
   * 双眼皮台阶薄板 ledge（2026-12-24 餐厅/客厅内框边缘）：底面是台阶面、上方无封闭
   * 空腔（错台立面在台阶后方），不作吊顶完成面/管线依托比较——路线从台阶下穿过
   * 等同从内框开口穿过，由相邻边吊分区负责显形，避免同一路线重复报。
   */
  edge_ledge?: boolean;
  area?: [number, number, number, number];
  corner_radius?: number;
  /** 逐角圆角（米），键为平面角 nw/ne/se/sw；声明的角覆盖 corner_radius。 */
  corner_radii?: Partial<Record<'nw' | 'ne' | 'se' | 'sw', number>>;
  /** 阴角圆弧（米）：加材料把内凹角改成圆角拐肘，键同为平面角。 */
  concave_fillets?: Partial<Record<'nw' | 'ne' | 'se' | 'sw', number>>;
  /**
   * 镜像凹弧的开口象限（DEC-2026-10-08-R05）：键为角，值为该凹弧填补的开口象限，
   * 必须等于镜像弧心象限（sw→nw, se→sw, ne→se, nw→ne）。用于跨分区拐肘——
   * 门头盒 SE 凹弧填西南开口、与门厅吊顶西缘相切；不声明则走默认方向。
   */
  concave_fillets_open?: Partial<Record<'nw' | 'ne' | 'se' | 'sw', 'nw' | 'ne' | 'se' | 'sw'>>;
  /** 独立弧形线条实体：环形扇区扫掠（弧心/内外半径/起止角，角度为平面 atan2(z-cz,x-cx) 度，end>start）；area 为包围盒。orientation vertical=立面竖向弧线带（圆柱曲面、条高=thickness），缺省 horizontal=水平台阶弧条。窄条转弧用它，不用凹弧硬套。 */
  arc_strip?: { center: [number, number]; inner_radius: number; outer_radius: number; start_deg: number; end_deg: number; orientation?: 'horizontal' | 'vertical' };
  /**
   * 吊顶框实体（2026-12-26 重构第 1 步 + 卧室迁移 body 形态）：ring=内轮廓
   * 圆角矩形 + 台阶环带 + 各边带宽；body=轮廓即实心体外边界（波浪归轮廓、
   * 无台阶）。声明后几何全部由轮廓派生，area/thickness/bottom/host_top
   * 必须与框派生值一致（resolveCeilingFrame fail-closed 对账）；不得再与
   * corner/concave/arc_strip/wave_edge 混声明。见 shared/ceiling-frame.ts。
   */
  frame?: CeilingFrameSpec;
  /**
   * 设备舱（2026-12-26 重构第 2 步）：本分区整带作舱壳，内机是舱内内容
   * （位置只在 bay.unit.center_offset 声明一次，ac_* 的 x/z 由
   * shared/ceiling-bay.ts 派生），开孔锚在舱面、尺寸由风口投影+盲段
   * 扩展派生。接口规则 fail-closed，见 shared/ceiling-bay.ts。
   */
  bay?: CeilingBaySpec;
  /** 波浪双弧边（2026-12-26 客房波浪恢复，机制移植自 master 9769d463）：south/north 长边自 start 偏移起改双圆弧 S 边界至东缘，from/to 为波浪段西/东端向内缩进米数；几何真源 shared/ceiling-frame.ts ceilingWave*（新声明走 frame body 的 wave，本字段只留旧分区兼容）。与 frame/corner_radii/concave_fillets/arc_strip 互斥。 */
  wave_edge?: CeilingWaveEdge;
  /** 立面凹弧（米）：键为边 north/east/south/west，沿该边立面与房间平顶交线加四分之一圆弧过渡。 */
  cove_fillets?: Partial<Record<'north' | 'east' | 'south' | 'west', number>>;
  /**
   * 铝扣板分格与饰面声明（仅 type: aluminum_buckle 生效）：`module` 单块边长（米）、
   * `seam_width`/`seam_color` 分格缝；`color` 板面色（#rrggbb，渲染取证值，色号以门店样板为准）、
   * `gloss` 光泽档（采购口径）。多个铝扣板分区的 `color`/`gloss` 必须一致——
   * 业主 2026-12-05 裁定厨卫三区统一哑光白，由 verify:rules 的 ceiling_buckle_finish_consistent 执法；
   * 同一处还要求每个铝扣板分区都声明饰面（渲染层缺省回退占位色只是代码兜底，不是合法配置）。
   */
  buckle_panel?: { module: number; seam_width?: number; seam_color?: string; color?: string; gloss?: CeilingPanelGloss };
  /**
   * 工艺/计价类别：与渲染类型（type）正交，供算量与高亮分区着色用。
   * 省略时按 type 回退（aluminum_buckle→aluminum_buckle，其余 drop/integrated→gypsum_board），
   * **不靠 id 命名推断**（见 shared/ceiling-takeoff.ts）。
   */
  trade?: CeilingTradeClass;
  /**
   * 计价形态（DEC-2026-10-08-C12）：同一个 drop 类型下，边吊按**米**、满吊平顶按**㎡**计价，
   * 本案单价差一倍以上（160 元/米 vs 155 元/㎡）。不写 → takeoff 记 unclassifiedPricingFormIds，
   * **不猜**。省略时不允许回退默认值：猜错的代价是总额差上千元。
   */
  pricing_form?: CeilingPricingForm;
  inspection_layer?: string;
  inspection_opacity?: number;
  x?: number;
  z?: number;
  height?: number;
  model?: string;
  power_point?: string;
  note?: string;
  /**
   * 分区自身的显式工程状态（issue #98 S1-B 补录通道）。S2-A 起词汇与电气/给排水
   * 完全同源（`ComponentStatus`），并新增 confirmed / undeclared 两个词。
   * 不写 = 未申报（派生为 undeclared）。被 hvac anchor 引用的分区（ac_*）不读
   * 本字段——anchor 的权威状态优先。
   */
  status?: ComponentStatus;
  /** 未决声明：`status` 为 pending / undeclared 时必填（issue #98 S2-A）。 */
  blocker?: ComponentBlocker;
}

export type HvacStatus = 'confirmed' | 'inferred' | 'pending';
export type HvacSystem = 'refrigerant' | 'power' | 'condensate' | 'supply_air' | 'return_air' | 'access' | 'decorative';

export interface VrfOutdoorUnit {
  id: string;
  platform: string;
  x: number;
  z: number;
  direction: string;
  /** 上下风扇层数（双层外机=2）；缺省单层。 */
  fan_layers?: number;
  width: number;
  depth: number;
  height: number;
  /** 外机底面标高（米）；缺省 0，声明后实体中心 = bottom_y + height / 2。 */
  bottom_y?: number;
  /** 冷媒接管侧；MEP 端点按外机朝向与声明尺寸派生，不再把外机中心当接管点。 */
  connection?: { side: 'north' | 'south' | 'east' | 'west' };
  model: string;
  note?: string;
}

export interface HvacReference {
  source: 'outdoor' | 'ceiling' | 'electrical';
  id: string;
}

export interface HvacAnchor {
  id: string;
  status: HvacStatus;
  system: HvacSystem;
  ref?: HvacReference;
  position?: Vec3;
  reason?: string;
  /** 未决的结构化声明（issue #98 S2-A，与 reason 二选一）。 */
  blocker?: ComponentBlocker;
}

export interface HvacTerminal {
  id: string;
  status: HvacStatus;
  system: HvacSystem;
  position: Vec3;
  reason?: string;
  /** 未决的结构化声明（issue #98 S2-A，与 reason 二选一）。 */
  blocker?: ComponentBlocker;
  kind?: 'terminal' | 'condensate_drain_candidate' | 'decorative_louver' | 'unit_panel';
  confirmed?: boolean;
  render_interior?: boolean;
  render_coordination?: boolean;
  mount_face?: 'north' | 'south' | 'east' | 'west' | 'bottom';
  /** 风口长度（米，本地 x 向；mount_face=east/west 时映射到世界 z 向，bottom 时为世界 x 向宽、grille_height 为世界 z 向长），缺省按 system 给默认值（送风 0.8 / 回风 0.6）。unit_panel 底面板同口径：length=东西宽、grille_height=南北长。 */
  length?: number;
  /** 风口面板面漆：matte_white=标准浅灰塑料百叶（缺省）；matte_black=通长隐藏式风槽黑色内衬定制（客餐厅效果槽，DEC-2026-10-05-R16）；white_louver_black_slot=已退役（2026-12-16 白框黑线，2026-12-17 业主改全白线型款后不再使用）；white_linear_louver=白色线型风口（参考图第二款白色款：极窄白框+约13条极窄白色横栅细密排列、栅间深灰细缝，禁宽叶百叶/4–5条粗线/黑框整面黑槽）；white_abs_matte=全白哑光 ABS（底面短回风口兼检修口，融入白顶）。 */
  finish?: 'matte_white' | 'matte_black' | 'white_louver_black_slot' | 'white_linear_louver' | 'white_abs_matte';
  /** 风口渲染语言：panel=带外框成品百叶（缺省）；linear_slot=通长线性槽（满长连续叶片、无外框、无状态方框；DEC-2026-10-07-R03 客餐厅三层线）。 */
  render_style?: 'linear_slot' | 'panel';
  /** 风口面板高度（米）显式覆盖；缺省按 system 默认（回风 0.25 / 其余 0.15）。合同附件名义尺寸见 reason。 */
  grille_height?: number;
  /** 检修口服务的内机 ceiling id（如 ac_dining）；仅 system=access 的终端使用，DEC-2026-10-27-R03。 */
  serves_unit?: string;
}

export interface HvacReferenceConstraint {
  id: string;
  status: Exclude<HvacStatus, 'confirmed'>;
  /** 证据来源（仓内路径）。2026-12-06 邻户图退役后为自家原始结构图；现场复核后可换成实测记录。 */
  source: string;
  /** 读数不确定度（米）：按来源如实填，不钉死。 */
  uncertainty_m: number;
  not_for_construction: true;
  range: { x1: number; x2: number; z1: number; z2: number };
  reference_bottom_drop_m?: number;
  reference_beam_bottom_y?: number;
  risk: string;
  reason: string;
  survey_confirmation: string;
}

export interface HvacRoute {
  id: string;
  status: HvacStatus;
  system: HvacSystem;
  from: string;
  to: string;
  via?: string[];
  topology_role?: 'equipment_outlet' | 'branch' | 'shared_trunk';
  constraint_refs?: string[];
  reason?: string;
}

export interface HvacReservedHole {
  id: string;
  status: 'inferred' | 'pending' | 'void';
  room: string | null;
  host: string;
  position: { x: number; z: number; y: number } | null;
  diameter_m: number;
  source: string;
  uncertainty_m: number | null;
  not_for_construction: true;
  note: string;
  survey_confirmation: string;
  // 2026-11-27 自家设计走一轮：本孔对应的冷媒路由 id（设计声明，infer）；null = 本轮设计无路由用此孔。
  serves_route?: string | null;
}

export interface HvacDiagram {
  anchors: HvacAnchor[];
  terminals: HvacTerminal[];
  routes: HvacRoute[];
  reference_constraints: HvacReferenceConstraint[];
  developer_reserved_holes?: HvacReservedHole[];
}

export interface HvacLoadDesignRoom {
  room: string;
  basis: string;
  load_kw: number;
  indoor: string;
  note?: string;
}

export interface HvacLoadDesign {
  status: 'proposed' | 'confirmed';
  basis: string;
  indoor_nominal_kw_total: number;
  outdoor_nominal_kw: number;
  connection_ratio: string;
  diversity_note?: string;
  budget_impact?: string;
  rooms: HvacLoadDesignRoom[];
}

export interface ProjectHvacFacts {
  plans: Array<{
    id: string;
    kind: 'vrf_ducted';
    outdoor: VrfOutdoorUnit;
    load_design?: HvacLoadDesign;
    diagram: HvacDiagram;
  }>;
}

export interface ProjectRenderFacts {
  electrical: ElectricalPoint[];
  plumbing: PlumbingPoint[];
  ceiling: CeilingZone[];
  hvac: ProjectHvacFacts;
}

export type TrackLightHeadPurpose = 'coffee_table' | 'sofa' | 'living_seating' | 'living_south_or_corner';

export interface TrackLightHeadConfig {
  offset: { x: number; z: number };
  target: Vec3;
  purpose?: TrackLightHeadPurpose;
  role?: string;
}

export interface TrackLightResolvedHead {
  position: Vec3;
  target: Vec3;
  direction: Vec3;
  mountPosition: Vec3;
  headPosition: Vec3;
  lensPosition: Vec3;
  purpose?: TrackLightHeadPurpose;
  role?: string;
}

export interface TrackLightConfig {
  id: string;
  type: 'track_light';
  length: number;
  heads: TrackLightHeadConfig[];
  /** Whether each head target.y is relative to, or absolute in, world Y. */
  target_y_mode?: 'relative' | 'absolute';
  direction: Vec3;
  beam: number;
  energy: number;
  rotation: Vec3;
  resolvedHeads?: TrackLightResolvedHead[];
}

export interface WallLampConfig {
  id: string;
  type: 'wall_lamp';
  style: 'adjustable_short_cylinder';
  finish: 'matte_black';
  backplateDiameter: number;
  headDiameter: number;
  headLength: number;
  armLength: number;
  maxProjection: number;
  control: {
    kind: 'integral_push_button';
    location: 'backplate_bottom';
  };
  adjustability: {
    yawDeg: [number, number];
    tiltDeg: [number, number];
  };
}

export interface SculpturalDomeConfig {
  id: string;
  type: 'dome';
  style: 'suspended_offset_side_arch_opal_lantern';
  finish: 'satin_warm_bronze';
  outerWidth: number;
  outerDepth: number;
  totalThickness: number;
  /** Ceiling to the diffuser's lower face. */
  diffuserDrop: number;
  /** Maximum diffuser diameter at the ceiling-facing rim. */
  diffuserDiameter: number;
  /** Diffuser diameter at the lower emitting face. */
  diffuserBottomDiameter: number;
  diffuserThickness: number;
  housingBandHeight: number;
  /** Radial stand-off for the side shell so it does not z-fight with the diffuser surface. */
  housingBandOffset: number;
  canopyDiameter: number;
  canopyThickness: number;
  suspensionRodRadius: number;
  suspensionRods: Array<{
    ceiling: { x: number; z: number };
    /** Side-shell attachment measured upward from the diffuser's bottom face. */
    diffuser: { x: number; z: number; heightFromBottom: number };
  }>;
  arcSpan: number;
  arcRise: number;
  arcDepthExtension: number;
  arcTubeRadius: number;
  arcFootDiameter: number;
  arcFootHeight: number;
  arcOffset: { x: number; z: number };
}

/**
 * 2026-10-16 DEC-2026-10-16-R5：客厅主灯改 10 头球泡半吸顶造型。
 * 与 SculpturalDomeConfig 同属 type 'dome'，用 style 字面量区分；
 * 两者都保留作通用能力（同 track_light / wall_lamp 的处理）。
 */
export interface MultiGlobeChandelierConfig {
  id: string;
  type: 'dome';
  style: 'multi_globe_semi_flush_chandelier';
  finish: 'chrome_black_opal' | 'antique_wood_copper_opal';
  /** Fixture envelope diameter along x. */
  outerWidth: number;
  /** Fixture envelope diameter along z. */
  outerDepth: number;
  /** Ceiling anchor plane to the lowest visible point. */
  totalThickness: number;
  canopyDiameter: number;
  canopyThickness: number;
  stemRadius: number;
  stemLength: number;
  jointBallDiameter: number;
  hubUpperDiscDiameter: number;
  hubUpperDiscThickness: number;
  hubUpperDiscCenterOffsetY: number;
  hubDiscGap: number;
  hubLowerDiscDiameter: number;
  hubLowerDiscThickness: number;
  hubLowerDiscCenterOffsetY: number;
  hubFinialDiameter: number;
  armTubeRadius: number;
  /** Control-point bow of the swept arm, metres; direction follows the tier sweep. */
  armBow: number;
  socketDiameter: number;
  socketHeight: number;
  globeDiameter: number;
  /** Optional vertical globe dimension; omitted means a spherical globe. */
  globeHeight?: number;
  armTiers: Array<{
    count: number;
    /** Rotation of this tier's first arm, degrees. */
    angularOffsetDeg: number;
    globeRadius: number;
    /** Globe centre height relative to the ceiling anchor (negative below the ceiling). */
    globeCenterOffsetY: number;
    hubAttachment: 'upper_disc' | 'lower_disc';
    /** Radial distance from the fixture axis where the arm meets the hub disc. */
    armStartRadius: number;
    /** Height of the hub attachment relative to the ceiling anchor. */
    armStartOffsetY: number;
    /** Vertical Bézier bow direction relative to the root-to-socket chord; endpoints may be at either height. */
    sweep: 'rise' | 'droop';
    /**
     * Ring tilt in degrees about the east-west axis: positive droops the
     * south (near) side and lifts the north (far) side. 0 = flat ring.
     * Reproduces the product's varied globe depths instead of a flat ring.
     */
    tiltDeg: number;
  }>;
}

/**
 * 2026-10-16 R12：餐厅吊灯改半吸顶（DEC-2026-10-16-R12）。
 * 与其它 dome 变体同属 type 'dome'/'ceiling_light'，用 style 字面量区分。
 */
export interface SemiFlushDomeConfig {
  id: string;
  type: 'ceiling_light';
  style: 'semi_flush_ceiling_light';
  /** 餐厅半吸顶无黑色件（黑只留在客厅主灯 hub），标签须与 SemiFlushDomeGeometry 实际材质一致。 */
  finish: 'chrome_opal';
  /** Fixture envelope diameter along x. */
  outerWidth: number;
  /** Fixture envelope diameter along z. */
  outerDepth: number;
  /** Ceiling anchor plane to the lowest visible point. */
  totalThickness: number;
  canopyDiameter: number;
  canopyThickness: number;
  /** Stem length between the canopy bottom and the diffuser top. */
  stemLength: number;
  stemRadius: number;
  /** Shallow dome diffuser: wider upper rim, narrower lower face. */
  diffuserTopDiameter: number;
  diffuserBottomDiameter: number;
  diffuserDepth: number;
  /** Thin metal rim at the diffuser lower face. */
  rimTubeRadius: number;
}

/** 2026-10-17 R8：餐厅奶油云团灯主图比例预演；具体泡数/吊球长度是视觉估值。 */
export interface CloudOrbCeilingLightConfig {
  id: string;
  type: 'ceiling_light';
  style: 'antique_cloud_orb_ceiling_light';
  finish: 'walnut_pe_opal';
  /** Known body envelope from the owner-provided parameter image. */
  outerDiameter: number;
  canopyThickness: number;
  diffuserDepth: number;
  /** Decorative PE lobes are a visual approximation from the product image. */
  cloudRingRadius: number;
  lobeLayers: 2;
  lobesPerLayer: number;
  layerOffsetDeg: number;
  lobeTangentialDiameter: number;
  lobeRadialDiameter: number;
  lobeHeight: number;
  wireRadius: number;
  /** Cord length is measured from the canopy underside to the wood-orb top. */
  hangingBalls: Array<{
    id: string;
    xOffset: number;
    zOffset: number;
    cordLength: number;
    diameter: number;
  }>;
}

/** 2026-12-10 半去客厅化：客厅主灯改异形吸顶灯；与其它 dome 变体同属 type 'dome'，用 style 字面量区分。 */
export interface IrregularCeilingLightConfig {
  id: string;
  type: 'dome';
  style: 'irregular_ceiling_light';
  finish: 'walnut_opal';
  /** Fixture envelope along x（异形外轮廓长轴，预演值，待具体款式/SKU 定）。 */
  outerWidth: number;
  /** Fixture envelope along z（异形外轮廓短轴，预演值）。 */
  outerDepth: number;
  /** Ceiling anchor plane to the lowest visible point（贴顶 50–100mm 目标内，预演值）。 */
  totalThickness: number;
  canopyDiameter: number;
  canopyThickness: number;
  /** Three flattened opal lobes forming the irregular cluster; each entry is [xOffset, zOffset, diameter, thickness] relative to the fixture centre, all preview values. */
  lobes: Array<{
    id: string;
    xOffset: number;
    zOffset: number;
    diameter: number;
    thickness: number;
  }>;
}

export type DetailedLightingFixtureConfig = TrackLightConfig | WallLampConfig | SculpturalDomeConfig | MultiGlobeChandelierConfig | SemiFlushDomeConfig | CloudOrbCeilingLightConfig | IrregularCeilingLightConfig | SlimRingCeilingLightConfig | FlushDiscCeilingLightConfig;

/** 2026-12-10 软装/灯具：客厅主灯由异形吸顶灯改贴顶薄环；与其它 dome 变体同属 type 'dome'，用 style 字面量区分。 */
export interface SlimRingCeilingLightConfig {
  id: string;
  type: 'dome';
  style: 'slim_ring_ceiling_light';
  finish: 'brass_opal';
  /** Fixture envelope diameter（薄环外径，预演值，待具体款式/SKU 定）。 */
  outerDiameter: number;
  /** Brass ring centreline radius（预演值）。 */
  ringRadius: number;
  /** Brass ring tube radius（预演值）。 */
  ringTubeRadius: number;
  /** Frosted opal diffuser disc diameter（预演值，须落在黄铜环内圈内）。 */
  diffuserDiameter: number;
  /** Frosted opal diffuser disc thickness（预演值）。 */
  diffuserThickness: number;
  /** Ceiling anchor plane to the lowest visible point（贴顶薄环，总厚 ≤0.08m，预演值）。 */
  totalThickness: number;
  canopyDiameter: number;
  canopyThickness: number;
}
/** 2026-12-18 7+1：贴顶薄盘吸顶灯（米家 L90/D 系列、wow 上下发光），尺寸为产品标称值。 */
export interface FlushDiscCeilingLightConfig {
  id: string;
  type: 'dome' | 'ceiling_light';
  style: 'flush_disc_ceiling_light';
  finish: 'matte_white' | 'silver_white';
  shape: 'round' | 'rect';
  /** Fixture envelope along x（圆盘为直径）。 */
  width: number;
  /** Fixture envelope along z（圆盘与 width 相同）。 */
  depth: number;
  /** Ceiling anchor plane to the lowest visible point（产品标称厚度）。 */
  totalThickness: number;
  /** 边缘光晕环（wow 上光洗顶语义）；普通下照盘为 false。 */
  halo: boolean;
}
export interface LightingRenderConfig {
  fixtures: DetailedLightingFixtureConfig[];
}

/**
 * Render-only anchor adjustments; never write these values back to MEP facts.
 *
 * `anchorY_offset` 是**相对** config/electrical.yaml `height`（施工安装完成面）的
 * 渲染挂点偏移（米，正数更高）。派生锚点 = height + anchorY_offset，只在
 * shared/project-render-facts-projection.ts 一处计算。本结构里**不存在**第二个
 * 高度绝对值——那正是重构前 `anchorY` 与 `height` 双写 8 处不一致的病根。
 */
export interface RenderLightingOverride {
  id: string;
  anchorY_offset: number;
  offsetX?: number;
  offsetZ?: number;
  /** 偏移依据：为什么这个渲染挂点不等于安装完成面。facts 契约 c.light_height_parity 强制必填。 */
  basis: string;
  /** 历史审计留档（Blender 基线审计记录 / 整改决议），与 basis 互补。 */
  reason: string;
  applies_to: ['web', 'blender'];
}

export interface RenderLightingFixture {
  id: string;
  room: string;
  type: ElectricalPointType;
  position: Vec3;
  temperatureK: number;
  enabled: boolean;
  // 2026-11-07 issue #98 S3：circuit 直传已删——它唯一的来源是退役的点位侧 circuit 字段，
  // 渲染链没有任何消费者；回路归属改由 shared/point-circuits.ts 按 topology 单一派生，
  // 在真正消费它的地方（DXF 标注 / dressing-map / mep-takeoff 覆盖报告）显形。
  heads?: number;
  /** led_strip 长度（米），缺省 2.4m。 */
  length?: number;
  /** led_strip 走向，缺省 z。 */
  axis?: 'x' | 'z';
  /** ceiling_light 显式外形尺寸（米），仅 width/depth 同时声明时覆盖默认半球外形。 */
  width?: number;
  depth?: number;
  recessed?: boolean;
  /** Wall centerline host for wall-mounted fixtures. */
  wallId?: string;
  /** Cardinal direction from the wall into the owning room. */
  wallSide?: WallSide;
  /**
   * 模型线到宿主墙「wallSide 那一面」的距离（米，shared/wall-faces.ts faceDistance 解算，
   * 2026-11-29 阶段 1 起按墙声明解出）。挂墙灯具几何（WallLampGeometry / NightLightGeometry
   * 的 wall 分支）在此之上追加灯体半厚 + 安装缝；mount（柜面）分支不带此字段（宿主脸已在
   * position 上）。缺失 + wall 分支消费时灯具几何 fail-closed 抛错。
   */
  wallFaceDistance?: number;
  /** Explicit cabinet/furniture face anchor for wall-free mounted fixtures. */
  mountAnchor?: FurnitureFaceMountAnchor;
}

export interface ImplementedHvacProjection {
  status: 'implemented';
  planId: 'A2';
  diagram: HvacDiagram;
  /**
   * 本 plan 的外机（`ProjectHvacFacts.plans[].outdoor` 的投影，数组与
   * `HvacBuilderSources.outdoor` 同形，建场可直接透传）。
   *
   * 为什么投影必须带它（PR #122 Codex blocking，2026-11-10）：`diagram.anchors` 里有
   * `confirmed` 的 `outdoor_a2`（`ref: {source: outdoor, id: vrf_outdoor_a2}`），
   * 而 `buildHvacBuilderSources` 的签名只认 `hvac` / `outdoor` 两个入参——**投影本身
   * 取不到外机**。于是只拿投影建场的路径（页面首建）必然解不出这个 anchor：
   * 外机不画、诊断入列，`getHvacExportStatus` 判 missing，页面 HVAC 协调不就绪。
   * 外机是同一份 facts 的渲染数据，随投影一次下发，投影才自洽
   * （「数据源一次给全」的口径见 `commit ce93271e`）。
   */
  outdoor: VrfOutdoorUnit[];
}

export interface UnimplementedHvacProjection {
  status: 'unimplemented';
  planId: string | null;
}

export interface ProjectRenderFactsProjection {
  version: string;
  lighting?: LightingRenderConfig;
  lightingFixtures: RenderLightingFixture[];
  plumbing: PlumbingPoint[];
  ceiling: CeilingZone[];
  hvac: ImplementedHvacProjection | UnimplementedHvacProjection;
  materials: {
    floor: TopicSelection;
  };
  presentation: {
    curtains: CurtainRenderProjection;
  };
}

export interface FurnishingCutout {
  kind: string;
  id: string;
  center?: [number, number];
  offset?: [number, number];
  size: [number, number];
  /** robot_dock 柜体真实开口高度（m，inferred，待基站/柜体实物复核）。 */
  opening_height_m?: number;
  /** robot_dock 柜体真实开口底标高（m，inferred，避踢脚）。 */
  opening_bottom_m?: number;
  /** 缺口平开门（仅 robot_dock 缺口）：平时关着挡基站，维护时打开。 */
  door?: FurnishingCutoutDoor;
}

/**
 * 缺口平开门（2026-11-27 业主裁定）：缺口加一扇平开门，平时关着挡基站，
 * 维护时打开。门底部留口供机器人进出，门不封死（留口即通风口）。
 */
export interface FurnishingCutoutDoor {
  /** 平开门，合页装柜体端板上。 */
  type: 'hinged';
  /** 门板宽（m），与缺口同宽 0.45。 */
  width_m: number;
  /** 合页侧：柜体端板；east 避开水槽与进站通道。 */
  hinge: 'end_panel';
  hinge_side: 'west' | 'east';
  /** 门板顶标高（m，inferred）：0.84，台面 0.86 下留 20mm 散热缝。 */
  top_m: number;
  /** 门底部机器人进出开口 [宽, 高]（m）：约 0.40×0.12，对准基站正面（机器人实物 95mm 高、364mm 宽，留余量）；约数，现场按基站实物复核后钉死。 */
  bottom_opening_m: [number, number];
  /** 门不封死：底部开口即通风口，基站烘干拖布的热气须散出；门板顶部不顶死台面。 */
  vented: boolean;
}

/**
 * 挂载派生摆位（issue #98 PR-3）：家具不再写绝对 x/z，改挂到另一件已定位家具的槽位上，
 * 由 shared/furniture-placement.ts 从宿主位置与宿主布局参数推出世界坐标。
 * 与 wall/wall_side/along 并列的一种定位声明，三者互斥（同时声明即诊断失败）。
 */
export interface FurnitureMount {
  /** 宿主家具的稳定对象 id（house.yaml 条目上的 `id`，如 `gbath.vanity`）。 */
  furniture_id: string;
  /** 宿主家具上的槽位名（当前唯一受支持值：`robot_bay`）。 */
  slot: string;
}

/**
 * 锚点派生摆位（issue #98 PR-10）：家具位置改从**另一份配置里的锚点对象**推出，
 * 不再手写绝对坐标。与 wall/wall_side/along、mount 并列且互斥。
 *
 * 首个用户是主卫冷凝水遮蔽链三件（condensate_pipe_ac_outlet 等）：它们的接口坐标
 * 原先在 house.yaml、FixtureFactory 配方、MEP via 点里各写一份，改一段不跟随另一段。
 * 现在整条链由 shared/condensate-chain.ts 从锚点单一解算。
 */
export interface FurnitureAnchor {
  /**
   * 锚点来源：hvac / chain 为既有外部锚点；furniture 为家具中心 + 世界轴 offset；
   * furniture_wall 为家具沿墙脸派生（保持宿主沿墙坐标，背脸贴宿主墙完成面）；
   * wall_corner 为两道实体墙完成面的交点（角部实体，如公共烟道井）。
   */
  source: 'hvac' | 'chain' | 'furniture' | 'furniture_wall' | 'wall_corner' | 'masonry_wrap';
  /** 宿主家具 id，或 wall_corner 的第一道墙 id。 */
  id: string;
  /** furniture 来源的世界轴偏移；furniture_wall 来源的沿宿主长轴偏移。 */
  offset?: { x: number; z: number };
  /** furniture_wall：贴背宿主墙 id 与房间侧。 */
  wall?: string;
  wall_side?: WallSide;
  /** wall_corner：第二道墙 id 与房间侧；两墙须正交，交点按各自完成面解算。 */
  second_wall?: string;
  second_wall_side?: WallSide;
  /** masonry_wrap：西面取该墙已解洞口的东边缘；井体宿主由 id 指定。 */
  opening_wall?: string;
  opening_id?: string;
  /** masonry_wrap：立砖与抹灰贴砖面层厚度（m），由施工裁定声明。 */
  masonry_thickness?: number;
  finish_thickness?: number;
}

/**
 * 竖向支撑声明（2026-11-16 DDD 模型约束）：一件 placed 家具必须显式声明它靠什么承托，
 * 「不悬空」是对象自身的模型约束，不是事后校验约定。`support` 与定位声明（wall/anchor/
 * mount/room/绝对 x/z）正交：定位声明定平面位置，支撑声明定竖向承托。
 *
 * 五种承托（校验语义见 scripts/verify/placement/verify-furniture-placement.ts 的
 * 支撑检查；底/顶高取 FixtureFactory 建模实测 Box3，与 SceneBuilder 同口径）：
 * - `floor`：落地，建模底 = 0（地面）；声明 `platform` 时以该室外平台顶面为承托面，
 *   平台高度只读 model-geometry 的 `platforms[].height`，不在 furniture 条目重复写死。
 * - `wall`：挂墙，`bottom` = 挂件建模最低点（灯/镜柜/毛巾架/油烟机/壁挂炉等）。
 * - `furniture`：搁置在另一件家具的水平面上，`host` 为承托件的稳定 id（可多件，如
 *   桥接台面跨两段柜体），`surface` = 承托面高度，建模底须等于它。
 * - `inset`：嵌装进另一件家具的台面开孔（水槽/灶具），`host` + `surface` = 台面高度；
 *   建模底在台面之下、建模顶在台面之上（盆体/炉体沉入开孔、沿口搭在台面上）。
 * - `ceiling`：吊顶面挂件（排气扇），`face` = 吊顶完成面高度，建模顶须等于
 *   `face − drop`（`drop` 缺省为 0；排气扇 `drop: 0.075` 是 2026-11-12 配方注释
 *   钉死的顶缘与完成面间隙，不可静默改 0）。
 * 缺失即摆位解算诊断失败（shared/furniture-placement.ts）；count-only 条目不需要。
 */
export type FurnishingSupport =
  | { kind: 'floor'; platform?: string }
  | { kind: 'wall'; bottom: number }
  | { kind: 'furniture'; host: string | string[]; surface?: number; surface_from?: 'host_top' }
  | { kind: 'inset'; host: string | string[]; surface: number }
  | { kind: 'ceiling'; face: number; drop?: number };

/**
 * 客卫台盆柜（type:'vanity'）布局参数（DEC-2026-11-05-R5 定案「仓+抽屉」）。
 * 柜体分割的唯一声明源：3D FixtureFactory.buildVanity、摆位解算（robot_dock 挂载）、
 * DXF/校验外框全部读这里，FURNITURE_DIMS 不再存 vanity 尺寸（同一数字只留一处）。
 * 抽屉区宽度不声明，由 `width − robot_bay_width` 算出。
 */
export interface VanityLayoutDecl {
  /** 柜宽（沿墙，m）：可用跨度 = 南墙南脸至东墙段南端，两端贴死。 */
  width: number;
  /**
   * 柜深（carcass 包络，m）：背沿贴宿主墙完成面。校验与 DXF 外框按本值出口径；
   * 三只把手是正面装饰件、突出柜面 20mm（局部外深 0.52，不进外框——2026-11-06 Codex minor 口径）。
   */
  depth: number;
  /** 柜高（m）：通高到盆底；头顶余量兼作台盆排水过管走廊，不得加固定层板。 */
  height: number;
  /** 机器人仓区宽（沿墙，m）：贴北端（排水穿墙端）。 */
  robot_bay_width: number;
  /**
   * 仓净宽（m）= 基站宽 + 两侧间隙：机器人的占用要求。resolveVanityLayout 门禁保证
   * 仓区内腔（= robot_bay_width − 2×panel_thickness）≥ 本值；几何上门按内腔宽度生成，
   * 本值不直接进几何，避免同一个开口出现两个宽度。
   */
  robot_bay_clear_width: number;
  /** 板厚（m）：端板/隔板/门板厚度。 */
  panel_thickness: number;
}

/** resolveVanityLayout 解出的布局（含派生量），供 FixtureFactory 与挂位解算共用。 */
export interface VanityLayout extends VanityLayoutDecl {
  /** 抽屉区宽（m）= width − robot_bay_width（剩余尺寸算出，不声明）。 */
  drawer_width: number;
}

export interface FurnishingItem {
  type: string;
  /**
   * 可选稳定工程对象 ID（如 `gbath.vanity`）。声明后即为 runtime objectId，房间内重排不变；
   * 未声明沿用 `furniture:${room}:${type}:${index}`（见 shared/furniture-object-id.ts）。全屋唯一。
   */
  id?: string;
  /** Original house.yaml array index, attached to phase API responses for edits. */
  sourceIndex?: number;
  count?: number;
  x?: number;
  z?: number;
  rotation?: number;
  wall?: string;
  wall_side?: WallSide;
  along?: number;
  /**
   * Finish-face retreat for a wall-anchored body (metres). May be negative:
   * line-authored legacy backs sit inside the per-wall finish-face datum (faceDistance; stage-1 centerline = half thickness = 0.06)
   * (back at wall line − |clearance|), preserved as-is by equivalence migration.
   */
  wall_clearance?: number;
  /** Declarative dimensions for a continuous cabinet run (metres). */
  length?: number;
  /** Declarative width override for a single cabinet module (metres). When present, placement and render use it instead of the catalog width (e.g. the study south leg: 2.21 vs catalog 1.70). */
  width?: number;
  depth?: number;
  cabinetHeight?: number;
  /**
   * study_seasonal_wardrobe_wall 东端开放格列宽度（m，实际尺寸口径）。
   * 缺省或 0 = 现行整排三门配方（输出与 golden 完全一致）；声明正数时东端让出该宽度：
   * 0–0.90m 封闭抽屉柜，0.90m 至柜顶开放无门无背板、两层示意层板板面 1.70/2.05m，
   * 其余西段按剩余宽度等比缩放。必须 > 0、≥ 最小可行宽 2×18mm 立板 + 20mm 抽屉面留边（0.056m）
   * 且 < width − 0.60，否则抛错（不钳位）。
   */
  end_niche_width?: number;
  /** 屏风顶标高来源：由指定吊顶分区的房间板高减分区厚度解出，禁止写死顶标高。 */
  screen_top?: { ceiling_zone: string };
  /** entry_half_height_cabinet 屏风开关：缺省/true 必须声明 screen_top；false=只保留双面矮柜本体（2026-12-25 业主体验方案取消通顶长虹屏风），且不得再声明 screen_top。 */
  screen?: boolean;
  /** cabinetHeight 的证据等级；未实测的设计值必须显式标 inferred，不能冒充现场事实。 */
  height_confidence?: 'inferred' | 'measured' | 'estimated';
  countertopThickness?: number;
  /** 幕墙橱柜柜后检修散热空腔深（m，2026-12-16 业主方案）：仅 kitchen_cabinet_run /
   * kitchen_countertop_bridge 贴幕墙/北墙段声明；柜体位置由 wall_clearance 表达（=空腔深），
   * 本字段驱动 3D 台面后伸（后沿距墙面约 4mm 伸缩缝）、前拆纯白防潮背板与明装防溅盒色块。 */
  curtain_cavity_m?: number;
  cutouts?: FurnishingCutout[];
  /** cabinet_base 柜背取物方式；open 时必须在本地 +z 柜背生成无门开放格。 */
  back_access?: 'closed' | 'open';
  /** cabinet_base 柜背开放格进深（m），仅 back_access: open 时允许且必须声明。 */
  back_open_depth?: number;
  /** cabinet_base 柜背开放格层板数；仅 back_access: open 时允许且必须声明。 */
  back_shelves?: number;
  /** cabinet_base 南侧整宽抽屉层数；缺省为 1，保持既有「一抽一门」配方。 */
  drawer_rows?: number;
  /** cabinet_base 南侧正面形式；fixed 为无拉手固定门板，drawers 为整宽多抽，mixed 保持一抽一门。 */
  front_style?: 'mixed' | 'drawers' | 'fixed' | 'plain';
  /** wardrobe_180 定制通顶衣柜平开门扇数（2026-12-24 定版：儿童房/客房四扇、主卧三扇）；缺省 4。 */
  door_count?: number;
  /** cabinet_base 饰面：缺省奶油白平板；walnut=中深棕灰胡桃平板（岛台三段 2026-12-24 定版）。 */
  finish?: 'cream' | 'walnut';
  /** 挂载派生摆位：挂到 `furniture_id` 的 `slot` 上，世界坐标由解算推出，禁写 x/z。 */
  mount?: FurnitureMount;
  /** 锚点派生摆位：挂到另一份配置的锚点对象上（见 FurnitureAnchor），禁写 x/z。 */
  anchor?: FurnitureAnchor;
  /**
   * 房间相对摆位（2026-11-16 DDD 模型约束）：位置 = 房间包络西北角（minX, minZ）
   * + (room_dx 东向, room_dz 南向)。房间包络取 model-geometry.yaml 的 room bbox
   * （与 verify-furniture-placement 的 roomBounds 同口径）；西北角是包络的 minX/minZ，
   * 不跟随房间南/东墙移动（与 `along` 自墙段起点计量的语义一致）。与 wall/anchor/mount/
   * 绝对 x/z 互斥；room_dx/room_dz 须与 room 成对出现。
   */
  room?: string;
  /** 房间相对摆位：自房间包络西北角向东的距离（m），只允许与 `room` 成对声明。 */
  room_dx?: number;
  /** 房间相对摆位：自房间包络西北角向南的距离（m），只允许与 `room` 成对声明。 */
  room_dz?: number;
  /** 竖向支撑声明（2026-11-16 DDD 模型约束）：placed 条目必填，见 FurnishingSupport；count-only 条目不需要。 */
  support?: FurnishingSupport;
  /** 工程对象状态；新增烟道/烟机实体必须显式申报，pending 由 blocker 门禁接管。 */
  status?: ComponentStatus | 'design';
  /** 土建管井/新砌体：跳过家具—墙/吊顶规则，仍参与家具—家具与门洞规则。 */
  collisionRole?: 'structural' | 'internal';
  /** 顶脸与吊顶完成面共面：只对该对象跳过吊顶装饰缝的接触误报，不放宽其它家具。 */
  ceilingContact?: 'finish';
  /**
   * 盒式家具哪些面不生成几何（缺省全画）。面名按家具**局部**坐标、rotation 之前的方向：
   * +x 东、−x 西、+z 南、−z 北、+y 顶、−y 底（带 rotation 的条目按旋转前的局部方向声明）。
   * 用途：共面拼接处两件家具的内侧接触面——两个独立网格在交界处各留一面内侧侧面，
   * 抗锯齿把前脸与内侧面混色成 1 像素级细线（2026-12-27 验收），声明 hidden_faces 在
   * 几何层面不生成该面的三角形。非法面名 fail-closed：摆位解算（furniture-placement
   * resolveItem）出诊断、建模（fixture-geometry boxGeometry）抛 RangeError，不静默忽略。
   */
  hidden_faces?: BoxFace[];
  construction_status?: 'confirmed' | 'inferred' | 'pending';
  not_for_construction?: boolean;
  uncertainty_m?: number;
  blocker?: ComponentBlocker;
  note?: string;
  /** type:'vanity' 的柜体分割参数；缺失或非法即定位诊断失败（不静默按默认值建模）。 */
  vanity_layout?: VanityLayoutDecl;
}

/** Explicit countertop-only bridge; it creates no cabinet body. */
export interface KitchenCountertopBridgeFurnishing extends FurnishingItem {
  type: 'kitchen_countertop_bridge';
  length: number;
  depth: number;
  countertopThickness: number;
}

export interface FurnishingsYaml {
  [roomId: string]: FurnishingItem[];
}

export interface PlacedFurnishing {
  type: string;
  status?: ComponentStatus | 'design';
  collisionRole?: 'structural' | 'internal';
  ceilingContact?: 'finish';
  x: number;
  z: number;
  rotation: number;
  wall?: string;
  wall_side?: WallSide;
  along?: number;
  wall_clearance?: number;
  length?: number;
  depth?: number;
  cabinetHeight?: number;
  screen_top?: { ceiling_zone: string };
  screen?: boolean;
  countertopThickness?: number;
  curtain_cavity_m?: number;
  cutouts?: FurnishingCutout[];
  /** cabinet_base 柜背取物方式；open 时必须在本地 +z 柜背生成无门开放格。 */
  back_access?: 'closed' | 'open';
  /** cabinet_base 柜背开放格进深（m），仅 back_access: open 时允许且必须声明。 */
  back_open_depth?: number;
  /** cabinet_base 柜背开放格层板数；仅 back_access: open 时允许且必须声明。 */
  back_shelves?: number;
  /** cabinet_base 南侧整宽抽屉层数；缺省为 1，保持既有「一抽一门」配方。 */
  drawer_rows?: number;
  /** cabinet_base 南侧正面形式；fixed 为无拉手固定门板，drawers 为整宽多抽，mixed 保持一抽一门。 */
  front_style?: 'mixed' | 'drawers' | 'fixed' | 'plain';
  /** wardrobe_180 定制通顶衣柜平开门扇数（2026-12-24 定版：儿童房/客房四扇、主卧三扇）；缺省 4。 */
  door_count?: number;
  /** cabinet_base 饰面：缺省奶油白平板；walnut=中深棕灰胡桃平板（岛台三段 2026-12-24 定版）。 */
  finish?: 'cream' | 'walnut';
}

export interface RoomFurnishings {
  placed: PlacedFurnishing[];
  counts: Record<string, number>;
}

export interface FurnitureAabb {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface PartitionWardrobeDoorAabb extends FurnitureAabb {
  doorIndex: number;
  state: 'closed' | 'open';
}

/** Pure R5 candidate geometry helper; opening is a validation envelope, not a construction clearance claim. */
export function getPartitionWardrobeDoorAabbs(state: 'closed' | 'open' = 'closed'): PartitionWardrobeDoorAabb[] {
  const center = { x: 2.20, z: 5.25 };
  const doorWidth = 0.40;
  const closedSouthFace = 5.55;
  const doorThickness = 0.025;
  const openProjection = 0.40;
  const doors = Array.from({ length: 4 }, (_, doorIndex) => {
    const minX = center.x - 0.80 + doorIndex * doorWidth;
    const maxX = minX + doorWidth;
    if (state === 'closed') {
      return { doorIndex, state, minX, maxX, minZ: closedSouthFace - doorThickness, maxZ: closedSouthFace };
    }

    // The declared front is the cabinet's south face. Each leaf rotates toward +z
    // around its actual left/right hinge; the plan AABB therefore stays at the
    // hinge strip in x and expands only southward, never toward the west.
    const hingeX = doorIndex % 2 === 0 ? minX : maxX;
    return {
      doorIndex,
      state,
      minX: hingeX === minX ? hingeX : hingeX - doorThickness,
      maxX: hingeX === minX ? hingeX + doorThickness : hingeX,
      minZ: closedSouthFace + doorThickness,
      maxZ: closedSouthFace + doorThickness + openProjection,
    };
  });
  return doors;
}

/**
 * 主卫冷凝水遮蔽链三件（issue #98 PR-10）：协调示意家具，摆位改锚点派生
 * （shared/condensate-chain.ts 单一解算），绝对 x/z 对这三件已废——
 * resolver 见到绝对坐标即诊断失败，防止第二份坐标源静默回来。
 * 清单放 types.ts 而非 condensate-chain.ts：resolver 与链模块都要读，
 * 放中间模块会成循环依赖。
 */
export const CONDENSATE_CHAIN_FURNITURE_TYPES = [
  'condensate_pipe_ac_outlet',
  'mb_vanity_pvc_wardrobe_entry',
  'mb_vanity_pvc_service_chase',
] as const;
export type CondensateChainFurnitureType = (typeof CONDENSATE_CHAIN_FURNITURE_TYPES)[number];

/**
 * 盒体六面名（单一实现，runtime + type 同源）：按本仓坐标系（+x 东、−x 西、+z 南、−z 北、
 * +y 顶、−y 底），**局部**语义——带 rotation 的条目按旋转前的局部方向。消费方两处：
 * FurnishingItem.hidden_faces（哪些面不生成几何）与 fixture-geometry 的 BoxGeometry
 * 去面实现（group 顺序映射见 shared/render/fixture-geometry.ts）。
 */
export const BOX_FACES = ['east', 'west', 'north', 'south', 'top', 'bottom'] as const;
export type BoxFace = (typeof BOX_FACES)[number];

export const FURNITURE_DIMS: Record<string, { width: number; depth: number }> = {
  bed_200: { width: 2.0, depth: 2.0 }, // 2026-12-19 晚业主裁定主卧床换回2m宽（下午1.8定版作废）：北扩、南缘不动；外径含边梁2.06、采购外宽上限2.06
  bed_180: { width: 1.8, depth: 2.0 },
  bed_150: { width: 1.5, depth: 2.0 },
  wardrobe_240: { width: 2.4, depth: 0.6 },
  master_wardrobe_tall_240: { width: 2.4, depth: 0.6 }, // 主卧修正版高柜：2.4×0.6×2.7m，东西向、柜门朝北，东端贴 w_mb_east
  wardrobe_180: { width: 1.8, depth: 0.6 }, // 定制通顶衣柜基准 1.8×0.6（柜体2.40+顶封0.10=2.50）；行内 width/depth/cabinetHeight/door_count 参数化，奶油白平板隐拉手（2026-12-24 定版）
  // 2026-12-18晚业主明示儿童房衣柜向东延伸做镂空露出开关：主柜实算东缘x4.4255、成品门框切口x4.8355，
  // 延伸段仅0.36m宽（东留50mm门套收口），收浅0.35深（主柜0.60）让开关 recess 290mm可达、床尾通道更宽；
  // 开关双联switch_child+ac_panel_child h1.3 x[4.5635,4.7355]在镂空带y[0.95,1.55]内无背板无层板露出。
  wardrobe_open_niche_360: { width: 0.36, depth: 0.6 }, // 2026-12-30定版深350→600前脸与主柜齐平，开关段背板镂空
  wardrobe_open_niche_300: { width: 0.30, depth: 0.6 }, // 2026-12-26客房照参考图：300宽开放格层高均匀480；2026-12-27 深350→600与主柜同深（350 是接波浪的过渡，波浪已删）
  kitchen_countertop_bridge: { width: 0.6, depth: 0.6 },
  shelf: { width: 0.8, depth: 0.4 }, // 儿童房矮书架 0.8×0.4×1.10m 奶油白/浅木开架（2026-12-24 按定版重画，原 DEC-023 h2.0 棕色高架作废）
  bath_side_cabinet: { width: 0.45, depth: 0.5 }, // 2026-08-21 主卫干区封闭侧柜 h2.0
  // DEC-045 主卫东墙独立对象：rotation=270 后 width 沿墙 z、depth 朝 west；
  // wall anchor 是自身中心，local y 才是高度层次；柜体与悬浮板沿墙同轴组成一套墙面家具。
  mb_vanity_base_cabinet: { width: 1.38, depth: 0.565 }, // 2026-09-07：1.38m×0.565m×0.62m；摆位 AABB x[1.96,2.525] z[2.92,4.30]（背面=墙线 2.60−半墙厚 0.06−wall_clearance 0.015=2.525；2026-11-06 口径 A 校验共享化后按真实摆位更正，旧 x[1.975,2.54] 系忽略 clearance 的幻影包络），同时避开东墙与主卫南墙
  mirror_cabinet_gbath: { width: 0.66, depth: 0.14 }, // DEC-2026-09-09-R2 客卫镜柜（y[1.10,2.00] 挂墙，沿墙 0.66m——2026-11-06 随 DEC-2026-11-05-R5 柜体北移由 0.70 收窄，北缘避南墙南脸 3.61）
  heated_towel_rack: { width: 0.55, depth: 0.10 }, // DEC-2026-10-17-R20 客卫电热毛巾架：梯式 0.55W(沿墙)×0.10D(凸出)×0.75H，挂墙 y[1.05,1.80]；SKU 未选型，图示代理尺寸
  robot_dock_gbath: { width: 0.41, depth: 0.433 }, // 2026-12-03 冻结：云鲸 JX 超薄上下水版 YJCC034 实尺寸 410×433×280mm，泊入厨房西北柜东端真实通深开口
  // 2026-11-07（issue #98 PR-11）条带柜组 FURNITURE_DIMS 清理：两块悬浮板
  // （mb_vanity_lower_board / mb_vanity_main_board）的尺寸声明已在 PR-9「条带柜组摆位统一」
  // 随条目迁进 house.yaml 行内 width/depth（同一数字只留一处），目录条目删。
  // 其余 mb_* 条目**保留**——全仓 grep 确认仍有真实读者，删了会破门禁：
  //   mb_vanity_base_cabinet：house.yaml 行内不写尺寸（PR-9 测试明令「行内不写第二套」），
  //     挂墙解算的 along 合法域/退让与 verify-furniture 的柜组包络专项都读目录；
  //   mb_vanity_pvc_box：同上（挂墙解算 + 冷凝链 alongWallZSpan/wallRunSpan 派生读它）；
  //   condensate_pipe_ac_outlet：verify-furniture 的居中方框（itemAabb）用它算 AABB，
  //     且该型不在 MB_CONDENSATE_TYPES 豁免集里，方框要参与房间边界/门扫/重叠检查；
  //   mb_vanity_pvc_wardrobe_entry / mb_vanity_pvc_service_chase：verify-furniture 仍按
  //     目录算它们的（豁免）方框，目录值是「零件长度须与相邻段接口坐标一致」的声明参照
  //     （FixtureFactory 链构建器不持长度常量），删了只多两条 no-dims 警告、无迁移去处。
  condensate_pipe_ac_outlet: { width: 0.40, depth: 0.46 }, // ac_master 内冷凝水出口（冷凝链已退役，见 condensate-chain.ts；现行路由见 condensate-master：泵后梁内沿 z=5.30 东行至 x=4.12、贴 w_strip_east 北行穿墙进走廊）；厂家出口位置 pending，横向取机身中心轴 x=3.45
  mb_vanity_pvc_box: { width: 1.20, depth: 0.08 }, // w_mbath_east 西侧冷凝水墙行 (2.50,4.30)->(2.50,3.10)——冷凝链已退役（2026-11-13 issue #116），本条仅作目录尺寸留档，不参与现行路由；中心离墙完成面约40mm，wall anchor 使用 w_mbath_east west，管径/坡度待深化
  mb_vanity_pvc_wardrobe_entry: { width: 1.175, depth: 0.03 }, // 冷凝链已退役（2026-11-13 issue #116），本条仅作目录尺寸留档，不参与现行路由；现行冷凝路由见 condensate-master
  mb_vanity_pvc_service_chase: { width: 0.925, depth: 0.06 }, // 冷凝链已退役（2026-11-13 issue #116），本条仅作目录尺寸留档，不参与现行路由；现行冷凝路由见 condensate-master
  mb_washbasin_cabinet: { width: 1.40, depth: 0.56 }, // 2026-12-20 实测A=1.40：柜长1.40填满包管全高段南侧面z1.15至南墙z2.55，柜深0.56（前脸x2.0905比包管西面x2.3855多凸出0.295，2026-12-18退台凹口概念作废）
  mbath_mirror_wall: { width: 1.40, depth: 0.14 }, // 2026-12-20 实测A=1.40同步：北镜柜0.90+南平镜0.50，镜底1.15顶2.05（2026-12-18总宽1.50作废） // 2026-12-16 离墙整改：进深 0.50→0.52 + 柜背影缝 0.03（house.yaml wall_clearance，总投影 0.55）；此前 2026-12-04 迭代 mbath-vanity-extend-south：柜长 1.05→1.50m 南端顶主卫南墙北完成面 z=2.55（删南墙半高柜腾位），单盆偏北 0.35m 避开主卫门 d_mbath 内开扫掠；配方盆/龙头装配点同步移到局部 x=-0.35。旧 1.05（西让 5cm 百叶缝/东留 5cm 门套缝/盆居中）作废
  master_dressing_table: { width: 0.75, depth: 0.40 }, // 2026-12-13 改 750W×400D×750H 台面（梳妆台组主桌），北挑 150 盖住床头柜南端、Ø70 圆柱承托，坐东朝西墙锚 w_mb_east/rotation 270；行内 width 0.75 同值声明优先。旧 1.20×0.40（12-12 四腿桌、靠墙背板托台面）与更早 0.90×0.45 贴西窗版本作废，保留沿革见 config/house.yaml 该件 note
  dressing_stool: { width: 0.42, depth: 0.40 }, // 可完整收进 master_dressing_table 台下的专用小凳
  master_hot_season_low_dresser: { width: 1.40, depth: 0.48 }, // 2026-09-04 R1 主卧南侧窗带轻中古六抽矮柜：1400W×480D×850H（h<2.07 不挡窗带）；rotation=180 局部 +z 正面转朝北对房间
  master_north_wall_wardrobe_600: { width: 0.60, depth: 0.58 }, // R6 主卧北墙衣柜（已 superseded，保留供历史数据解析）：600W×580D×2050H
  master_north_wall_wardrobe_950: { width: 0.95, depth: 0.58 }, // 主卧北墙定制衣柜：950W×580D×2800H，三扇窄平开门+顶部固定木饰面门头；冷凝水管槽隐藏在顶部；位置由 config/house.yaml 的当前方案决定
  master_north_wall_wardrobe_650: { width: 0.65, depth: 0.58 }, // R7 历史收窄版主卧北墙定制衣柜：650W×580D×2450H，两扇窄平开门朝南，非通顶
  master_wardrobe_top_pelmet: { width: 0.95, depth: 0.58 }, // 通顶950衣柜顶部的独立薄收口/东侧竖向填板；主体固定门头由衣柜对象表达，不承担 HVAC 责任
  master_freestanding_wardrobe_062: { width: 0.62, depth: 0.60 }, // 历史 R3 类型：保留尺寸供旧数据解析，不再作为主卧 placed 对象
  master_partition_wardrobe_1600: { width: 1.60, depth: 0.60 }, // R5 横向隔断柜：四扇窄门，rotation=0 时逻辑 AABB x[1.40,3.00]、z[4.95,5.55]
  master_bedside_cabinet_350_north: { width: 0.38, depth: 0.32 }, // 2026-12-19 晚随床换回2m北扩收浅380W×320D×500H（下午1.8版350深作废）：避d_mb门扫z≤5.55、离床边梁≥0.035；中心z=5.72
  // 2026-12-12：南床头柜 master_bedside_cabinet_350_south（380W×350D×500H，锚 mb.bed_180 offset(0.81,1.155)、中心 z=8.555）整条退场，
  // 由梳妆台组自带的 0.6m 三斗柜 mb.dressing_cabinet 替代；此 type 仅供历史数据解析，不再 placed。
  master_bedside_cabinet_350_south: { width: 0.38, depth: 0.35 },
  // 2026-12-18 业主裁定儿童房/客房各加小床头柜（放水放药伸手可及）：单抽+开放下格、细腿、深胡桃、无把手。
  // 客房床南侧300宽；儿童房250型为北侧版历史保留（2026-12-18晚业主改南侧墙挂版，不再 placed）。
  bedside_cabinet_small_250: { width: 0.25, depth: 0.35 },
  // 2026-12-18晚业主明示儿童房床头柜放另一侧（床南侧）：南通道柜—床0.33m且南双联sock h0.3正落柜位，
  // 落地柜必挡插座+堵衣柜西扇，故墙挂250宽×250深×300高（底0.36顶0.66，插座面板在柜底下方露出）。
  bedside_cabinet_wall_250: { width: 0.25, depth: 0.25 },
  bedside_cabinet_small_300: { width: 0.30, depth: 0.35 }, // 历史细腿版（2026-12-18晚M4审计后客房改墙挂悬浮，不再 placed，保留解析）
  // 2026-12-18晚M4美学审计深化：客房小柜去细腿改墙挂悬浮300宽×350深，柜体高350（底0.15顶0.50），
  // 背板同宽上延至0.88把h0.75双联纳入构图（背板开孔露面板、不移点位）。
  bedside_cabinet_wall_300: { width: 0.30, depth: 0.35 }, // 历史墙挂版（2026-12-18 23:02客房改落地款当期做，不再 placed，保留解析）
  // 2026-12-18 23:02业主裁定客房双侧床头柜当期做、老人用：落地款350宽×400深×500高（23:03业主嫌300×350小，加大一档双侧对称），
  // 实心内退踢脚不用细腿（扶靠稳）、圆角、明拉手易拉、单抽放药；儿童房不做（书桌顶用）。
  bedside_cabinet_floor_350: { width: 0.35, depth: 0.40 }, // 历史350宽版（2026-12-18 23:09床南移0.15后加宽400，不再 placed，保留解析）
  // 2026-12-18 23:09业主裁定放松头顶原顶硬约束（床边贴上飘窗可接受）：床南移0.15，双侧柜加宽400宽×400深×500高。
  bedside_cabinet_floor_400: { width: 0.40, depth: 0.40 },
  // 2026-12-13 业主定稿：梳妆台组自带 0.6m 三斗柜当主卧南床头柜（坐东朝西：背靠东墙 w_mb_east、抽屉朝西），
  // 600W×400D×500H、三层抽屉；rotation 270 后长边沿世界 z、抽屉面（局部 +z）朝西（世界 -x）。
  // 柜顶露出、不托台面——上一版靠墙背板（0.5–0.705）删除，台面改由 Ø70 圆柱承托。
  // 不复用 master_bedside_cabinet_350_south 拉伸——抽屉面会被拉变形，故单列新 type/fixture。
  master_dressing_cabinet_600: { width: 0.60, depth: 0.40 },
  master_dressing_connection_storage: { width: 0.70, depth: 0.40 }, // R5 独立连接收纳段：recipe/runtime AABB 对齐，维护/安装条件仍 site_pending
  master_bedside_cabinet_north: { width: 0.24, depth: 0.30 }, // 历史 R3 类型，保留兼容尺寸但不再 placed
  master_bedside_tray_south: { width: 0.20, depth: 0.26 }, // 历史 R3 类型，保留兼容尺寸但不再 placed
  study_seasonal_wardrobe_wall: { width: 1.70, depth: 0.55 }, // 2026-09-03 书房东墙季节后台柜：1.70m 沿墙×0.55m 深×2.40m 高（非通顶）；rotation=270 后长边沿世界 z、柜门朝西；2026-11-16 核实：1.70 是配方基数，不改——三件行内宽 1.80/0.322/1.86 各自优先（vanity_layout > inline > DIMS），改目录会动渲染门面余量（furniture-inline-dimensions.test.ts 钉住 stub 北端 6.128），不拆 type
  towel_set: { width: 0.45, depth: 0.06 }, // 2026-12-07 实测包络纠偏：杆长0.45沿墙、含毛巾凸出0.06；配方以原点居中，rotation=90后贴南北向墙
  sofa_3seat: { width: 2.65, depth: 0.95 }, // 2026-12-10 半去客厅化：直排 3.2m 改 2.65m 米白布面细扶手低靠背（靠背高 70–75cm），贵妃取消；南侧通道回到 0.785m；旧 3.2m 口径见 git 历史
  dining_table: { width: 1.4, depth: 0.8 },
  dining_table_round: { width: 1.2, depth: 1.2 }, // 2026-12-02 抖家图圆桌：实测 Ø 约 1.21m，取 1.20m，配 4 椅
  kitchen_island: { width: 1.64, depth: 0.6 }, // 2026-12-02 抖家图岛台：实测 1.64×0.60m，高 0.90m，配 2 圆凳
  stool_round: { width: 0.34, depth: 0.34 }, // 2026-12-04 早餐吧台无背高吧凳：Ø0.34m、座面 0.66m、带方形脚踏
  dining_chair: { width: 0.45, depth: 0.45 },
  tv_stand: { width: 1.8, depth: 0.4 },
  tv_65: { width: 1.45, depth: 0.25 }, // 挂墙版配方保留（scene-builder 测试仍用）；现役 ld.tv_65 已改 tv_65_mobile_stand
  tv_65_mobile_stand: { width: 1.45, depth: 0.65 }, // 2026-12-10 半去客厅化：不锈钢 A 形带轮移动电视架，屏 1.45×0.84（中心 y 1.20），脚架深 0.65m；尺寸为设计值，待实物电视架实测改
  side_table: { width: 0.5, depth: 0.5 }, // 2026-12-10 半去客厅化：Ø0.50m 可移小圆边几，取代 Ø0.70 原圆几；中间地面空
  footstool_movable: { width: 0.5, depth: 0.4 }, // 2026-12-10 半去客厅化：可移小脚凳 0.50×0.40m（常规值，待成品选定后改）
  floor_lamp: { width: 0.32, depth: 0.32 },
  plant_fiddle: { width: 0.5, depth: 0.5 },
  coffee_table: { width: 0.7, depth: 0.7 }, // 旧 Ø0.70 圆几配方保留；现役 ld.coffee_table 已删，改 ld.side_table
  shoe_cabinet: { width: 1.5, depth: 0.35 },
  garden_entry_station: { width: 1.1, depth: 0.38 }, // 可移动鞋柜+自立洞洞板，不挂墙
  entry_half_height_cabinet: { width: 1.46, depth: 0.45 }, // 门内右手双面矮柜+通顶长虹玻璃屏风；声明 footprint x[11.1354,11.5854] z[2.65,4.11]
  wall_cabinet_tall: { width: 1.35, depth: 0.35 }, // 西墙实体墙段 z=5.55-6.90
  tv_display_cabinet: { width: 1.35, depth: 0.35 }, // 2026-12-04 西墙电视墙高柜：1.35×0.35×1.10m，下抽屉+上开架
  tv_wall_low: { width: 2.1, depth: 0.4 }, // DEC-029 西墙柜墙 TV 区悬空低柜（沿墙长度×进深，z 6.9-9.0）；2026-12-10 半去客厅化后现役 ld.tv_wall_low 已拆为两只 low_chest_closed_105，配方保留供历史引用
  low_chest_closed_105: { width: 1.20, depth: 0.4 }, // 2026-12-10 软装换款：成品低斗柜一只 1.05×0.40m、总高 0.48m（腿 0.12m + 柜身 0.36m），深胡桃平门、按压无拉手、无开放格；两只并排拼成 2.10m 放在沙发背后西侧；2026-12-11 加高：总高 0.43m→0.48m（腿不动 0.12m、身 0.31m→0.36m），不回 0.505m 旧值
  low_chest_closed_105_light: { width: 1.05, depth: 0.4 }, // 2026-12-11 roam3 评审 P0-3：东柜改浅木色，与 low_chest_closed_105 同款型同尺寸、只换木色；北扇为固定假门
  low_chest_closed_105_niche: { width: 1.20, depth: 0.4 },
  // 2026-12-19 源氏木语成品选型实核尺寸（京东产品页，色块建模看效果、未下单）：
  yuanshi_low_cabinet_116: { width: 1.16, depth: 0.38 }, // Y264N01 黑胡桃落地低柜 1160×380×500mm，沙发后×2
  yuanshi_low_module_058: { width: 0.58, depth: 0.38 }, // Y264N01 同系列0.58m模块 580×380×500mm，东墙单模块
  yuanshi_chest_160: { width: 1.60, depth: 0.40 }, // K182F02 黑胡桃九斗柜 1600×400×755mm
  yuanshi_bedside_400: { width: 0.40, depth: 0.365 }, // 北美黑胡桃床头柜 400×365×475mm 带腿（腿高0.10为比例估算）
  yuanshi_shoe_120: { width: 1.20, depth: 0.35 }, // K03LL3807 黑胡桃藤编门三门鞋柜 1200×350×1000mm
  yuanshi_bed_180_low: { width: 1.819, depth: 2.08 },
  // 第二轮（2026-12-19 京东实核）：
  yuanshi_sideboard_150: { width: 1.50, depth: 0.45 }, // K99Q03 矮餐边柜 1500×450×900mm 中棕胡桃：左长虹玻璃移门+右三抽（2026-12-24 定版，推翻高柜版）
  walnut_floating_shelf: { width: 1.20, depth: 0.25 },
  kitchen_flue_pegboard: { width: 0.42, depth: 0.075 }, // 烟道包管西脸洞洞板 D软肩定点孔 420×800×15mm板（上R160下R20、12定点孔三排、无框）+挂钩/调料架外伸60mm（包络深75mm，2026-12-24定版选D弃B） // 餐边柜上胡桃悬浮板 长约1.2m×深250×厚40mm，底面 h1.50 隐藏支架（2026-12-24 定版）
  yuanshi_chest_131: { width: 1.312, depth: 0.40 }, // K182F05 八斗柜 1312×400×949mm，抽面黑胡桃+柜体烟熏橡木混材
  yuanshi_side_table_050: { width: 0.50, depth: 0.50 }, // 黑胡桃圆边几 Ø500×540mm
  // 第三轮（2026-12-19 京东实核；胡桃色=染胡桃色非真黑胡桃，建模浅一档区分）：
  yuanshi_wardrobe_133: { width: 1.33, depth: 0.57 }, // Y154E03 胡桃色白蜡木衣柜 1330×570×2200mm（成品试摆已退役：2026-12-24 三间衣柜改 wardrobe_180 通顶定制奶油白平开，无 placed 实例）
  yuanshi_wardrobe_slide_180: { width: 1.80, depth: 0.62 }, // Q13EE2500 胡桃色橡胶木推拉门衣柜 1800×620×2200mm（推拉试摆已退役：客房改 wardrobe_180 四扇平开通顶，无 placed 实例）
  yuanshi_lift_desk_160: { width: 1.60, depth: 0.65 }, // 电动升降桌黑胡桃桌面 1600×650mm，桌面高按750建模
  yuanshi_desk_120: { width: 1.20, depth: 0.56 }, // K182X04 黑胡桃学习桌 1200×560×750mm
  yuanshi_chair: { width: 0.47, depth: 0.59 }, // 黑胡桃藤编椅 470×590×815mm（书房/学习/餐椅同款）
  yuanshi_dressing_1236: { width: 1.236, depth: 0.40 }, // 2026-12-20黑胡桃伸缩梳妆台包络 总长1236×深400（桌面1000×760高+北端斗柜360×340×605）镜56×36+架36×40，价待定
  yuanshi_sofa_280: { width: 2.80, depth: 0.94 }, // 胡桃色橡木框雪尼尔小麦色沙发 2800×940×930mm
  yuanshi_footstool_500: { width: 0.50, depth: 0.50 }, // 脚凳 500×500×300mm
  yuanshi_dining_round_110: { width: 1.10, depth: 1.10 }, // 源氏木语【团聚】柏林系列 H0750 胡桃色橡木圆桌 Ø1100×750mm（天猫564807334499，2026-12-20业主选定，取代Ø1350试摆）
  yuanshi_arc_chair_h00s12: { width: 0.46, depth: 0.54 }, // 源氏木语 H00S12 胡桃色圆弧餐椅：页面未公布宽深高/座高，460×540×800mm、座高450为常规餐椅包络估算，待客服确认
  yuanshi_bed_150_low: { width: 1.519, depth: 2.08 },
  yuanshi_sideboard_tall_150: { width: 1.50, depth: 0.45 }, // K99Q03移门+上架洞洞板高柜 1500×450×2000mm（2026-12-19 旧裁定，2026-12-24 已推翻改矮柜+悬浮板，无 placed 实例，配方留目录）
  yuanshi_grid_070: { width: 0.70, depth: 0.23 }, // H05YY2002格子柜 700×230×1770mm开放格
  yuanshi_module_combo_116: { width: 1.16, depth: 0.38 }, // H295N01卡门柜模块组合 1160×380×500mm（2×580）
  yuanshi_rattan_cabinet_080: { width: 0.80, depth: 0.35 }, // H49L01藤编柜 800×350×1000mm
  yuanshi_rattan_tv_180: { width: 1.80, depth: 0.35 }, // H14NN0000藤编电视柜 1800×350×440mm
  yuanshi_tv_stand_127: { width: 1.27, depth: 0.525 }, // 小银班Y12NN0000电视移动架含轮包络1270×525×1310mm（SKU1140宽/参数表高1240不一致，按含轮1270/高1310保守）
  yuanshi_bed_200_wide: { width: 2.09, depth: 2.17 }, // 星移K182B02真黑胡桃/H09BB0004同架外径2090x2170mm（天猫实核），超2060红线30mm主场景试摆
  plant_stand_legged: { width: 0.45, depth: 0.35 }, // 2026-12-11 西墙台阶弱化：带腿小花架一只 0.45×0.35m（沿墙宽 0.45m、进深 0.35m），四条腿 + 顶层板（板面 y 0.50m、腿下净空 0.50m，扫地机器人 95mm 可过），板上放一盆绿植（陶盆 Ø0.28m + 叶团，总高约 1.08m）；尺寸为设计值，待实物核对，品牌/价格待选
  rug_living: { width: 2.5, depth: 1.8 }, // 2026-12-10 软装：客厅浅色编织地毯 2.2×1.5m，沙发前正中、沙发前沿压后缘约 10cm；低绒 15mm，扫地机器人上毯待实测确认；2026-12-11 roam3 评审 P1-1：2.5×1.8m、颜色加深一档（黄麻本色加深 + 陶土边框），中心 (10.86,7.50)（见 house.yaml 备注：评审“南移 0.1m”与“边几全幅落毯”自相矛盾，实算取北移 0.07m）
  entry_pegboard_wall: { width: 0.6, depth: 0.14 }, // 2026-12-10 玄关洞洞板：后层米白大板 0.60m 宽 × 2.36m 高（顶半圆拱）+ 前层深胡桃波浪板 + 细黑框推拉全身镜 0.24×1.50m；进深 0.14m（板背到层板前缘）；板宽由 0.80m 缩到 0.60m：入户门 d_ent 洞口清宽南缘到 z=2.395，0.80m 板会挡东门框一侧进门（见 house.yaml 备注）；尺寸为设计值，待现场复尺 + 柜商深化后改
  entry_pegboard_slot_strip: { width: 0.47, depth: 0.14 }, // 2026-12-12 业主裁定洞洞板开槽套灯控：主板北延槽口段 0.47m（2026-12-12 开关组南移 0.20m、整板南移 0.21m 后 z 2.395–2.865，板北缘退出入户门洞清宽），与主板同一块定制板、配置拆件只因配方按宽缩放；槽口 z 2.407–2.763 × y 1.22–1.38 套三块开关面板，北桥仅 12mm；进深 0.14m 与主板同口径（名义包络，实件只有后板 0.025m + 孔凸点，不带层板/挂钩前伸）；尺寸为设计值，待柜商深化后改
  table_lamp_small: { width: 0.22, depth: 0.22 }, // 2026-12-10 更丰富更高级：北侧低斗柜顶小台灯，黄铜底座 + 细柱 + 米白布罩 Ø0.18m、总高 0.35m，灯罩自发光 3000K；电源走沙发后可移插线板，不新增电气点；型号/价格待选
  table_lamp_dining: { width: 0.22, depth: 0.22 }, // 2026-12-10 更丰富更高级：北侧低斗柜顶小台灯，黄铜底座 + 细柱 + 米白布罩 Ø0.18m、总高 0.35m，灯罩自发光 3000K；电源走沙发后可移插线板，不新增电气点；型号/价格待选
  wall_art_leaning: { width: 0.5, depth: 0.13 }, // 2026-12-10 更丰富更高级：50×70cm 中古几何植物画，8° 后仰倚北侧低斗柜顶、不挂墙；进深 0.13m 含倾角与背后木楔；具体画稿待选
  wall_art_leaning_dining: { width: 0.5, depth: 0.13 }, // 2026-12-10 更丰富更高级：50×70cm 中古几何植物画，8° 后仰倚北侧低斗柜顶、不挂墙；进深 0.13m 含倾角与背后木楔；具体画稿待选
  wall_art_bw_floral: { width: 0.5, depth: 0.11 }, // 2026-12-11 东墙柜顶：50×70cm 黑白花卉画，黑框 + 米白底 + 黑色花卉，8° 后仰倚东墙、不挂墙不打孔；进深 0.11m 含倾角；画稿为设计值，待实物选定
  vase_monstera_glass: { width: 0.36, depth: 0.28 },
  vase_dining_table: { width: 0.36, depth: 0.28 },
  wall_art_vertical_east: { width: 0.50, depth: 0.04 },
  wall_art_panel_cover: { width: 0.55, depth: 0.04 }, // 2027-01-02 强电箱遮挡画550x450，覆盖箱面419x319，可摘检修
  network_router_box: { width: 0.22, depth: 0.16 }, // 2027-01-02 导台东柜内路由器示意
  tray_plant_decor: { width: 0.30, depth: 0.22 }, // 2027-01-02 东柜台面托盘+小绿植 // 2026-12-12 东墙竖幅中古画 50x90cm 挂东墙北段，与落地灯一字排开 // 2026-12-11 东墙柜顶：龟背叶玻璃花瓶，透明玻璃柱形瓶 Ø0.16×0.30m + 龟背叶 3 片、总高约 0.82m；叶幅 ±0.18m；花瓶与叶为设计值，待实物选定
  desk: { width: 1.2, depth: 0.6 }, // 2026-11-16 核实：0.6 是 study.desk 的目录值（该件无行内尺寸，走目录）；bnw.desk 窄桌行内 depth 0.45 优先，目录不改——同 type 两件不同深，拆 type 成本高于收益，行内值优先（vanity_layout > inline > DIMS）
  bookshelf: { width: 0.8, depth: 0.3 },
  squat_rack: { width: 1.515, depth: 0.95 },
  barbell_olympic: { width: 2.2, depth: 0.08 },
  weight_plate_set: { width: 0.63, depth: 0.42 },
  bench_adjustable: { width: 1.24, depth: 0.55 },
  adjustable_dumbbell_pair: { width: 0.55, depth: 0.45 }, // 2026-09-03 可调哑铃对含底座包络（渲染用；2026-10-05 轻训练套整体删除，recipe/dims 保留备用）
  rollable_training_mat: { width: 0.25, depth: 0.25 }, // 2026-09-03 卷起态圆筒（立放 footprint；渲染用；2026-10-05 删除，dims 保留备用）
  rubber_training_mat: { width: 1.8, depth: 1.6 },
  low_weight_storage: { width: 0.95, depth: 0.42 },
  low_room_cabinet: { width: 0.40, depth: 1.20 }, // 2026-08-26 书房东墙低柜，世界 footprint 0.40×1.20m；配置 rotation=0 沿东墙南北向展开，柜门朝西，不是健身器材收纳
  chair: { width: 0.5, depth: 0.5 },
  fridge: { width: 0.833, depth: 0.600 }, // HR-518WUFIPZ visual-trial body footprint; height is rendered by FixtureFactory (1.910m)
  coffee_machine_em450: { width: 0.220, depth: 0.285 }, // User-supplied EM450 SKU dimensions; height is rendered by FixtureFactory (0.305m)
  mijia_tea_bar_pro: { width: 0.310, depth: 0.315 }, // User-supplied Mijia Tea Bar Pro dimensions; height is rendered by FixtureFactory (1.155m)
  waterbar_low_sideboard_400_preview: { width: 0.390, depth: 0.400 }, // Freestanding modular low cabinet candidate; top height 0.92m is rendered by FixtureFactory
  waterbar_low_cabinet_800_preview: { width: 0.800, depth: 0.420 }, // 800mm wall run ×420mm depth; total height 0.85m in FixtureFactory
  // V6 (2026-10-17): bay is on the 106mm narrow face, so local width=0.106 (local +x → world north
  // after rotationY=90°) and local depth=0.312 (local +z → world east). Height 0.28m.
  mijia_instant_dispenser_s1_preview: { width: 0.106, depth: 0.312 }, // User-supplied S1 countertop dispenser dimensions; height 0.28m
  mijia_ro_purifier_1400g_under_sink_preview: { width: 0.163, depth: 0.445 }, // User-supplied purifier body footprint; height 0.379m
  gas_stove: { width: 0.78, depth: 0.44 }, // 2026-12-23 猛火灶3 面板 780×440（旧 750×600 占位作废；缩放基准须与配方同尺寸，否则包络被拉成 811×323 压进烤箱柜）
  // 烟道井/装饰罩/烟机尺寸只认 house.yaml 行内声明：换 SKU 时改一处，解算与渲染跟随。
  sink: { width: 0.8, depth: 0.6 },
  // vanity 尺寸已随 issue #98 PR-3 迁到 config/house.yaml `gbath.vanity` 的 vanity_layout 声明
  // （FURNITURE_DIMS 与条目声明不得重复存同一数字）；目录不再存 vanity 宽深。
  toilet: { width: 0.4, depth: 0.68 }, // 2026-12-20 惠达1021无水箱一体机，通用进深0.68待商家尺寸复核（对齐 FixtureFactory 包络）
  exhaust_fan: { width: 0.3, depth: 0.3 },
  washer: { width: 0.6, depth: 0.6 }, // 2026-08-23 阳台洗烘叠放（贴 w_balc_west，与 dryer 同 footprint）
  dryer: { width: 0.6, depth: 0.6 }, // 叠放洗衣机上方，与 washer 同位（STACKED_PAIRS 豁免重叠）
  dishwasher: { width: 0.6, depth: 0.6 }, // 2026-08-23 厨下（北墙地柜留位 x∈[8.5,9.1]，水槽柜西侧紧邻）
  water_heater: { width: 0.34, depth: 0.175 }, // 2026-12-05 修正：KL7PRO 340mm 宽 × 540mm 高 × 175mm 厚，底 1.07m、顶 1.61m
  pocket_door_appliance_cabinet: { width: 0.60, depth: 0.35 }, // 西墙普通电器柜，600×350mm；2.0m 柜体 + 0.495m 固定顶封，总高 2.495m（按2.50m吊顶留5mm竣工缝，inferred/site_pending）
};

export interface LaborRate {
  /** null = 待报价：数量照算并显形进 BudgetCategory.pendingLabor，但不计入 actual。 */
  rate: number | null;
  unit: string;
  area: string;
}

export interface BudgetCategoryRaw {
  budget: number;
  material: number;
  /** 单条（既有分类）或多条（DEC-2026-10-08-C02 起 carpentry 按㎡/延长米分行）。 */
  labor?: LaborRate | LaborRate[];
  actual: number;
  status: string;
  notes: string;
}

export interface LayoutOption {
  name: string;
  path: string;
  rooms: Array<{ id: string; name: string }>;
  platform?: { id: string; name: string };
}

export interface SelectionDiff {
  topic: string;
  current: string | null;
  compare: string | null;
  priceDelta: number;
}

export interface SchemeDiff {
  budget: number;
  selections: SelectionDiff[];
  risks: {
    added: Array<{ id: string; severity: string }>;
    removed: Array<{ id: string; severity: string }>;
  };
}

export interface StructuralDiffEntry {
  roomId: string;
  current: { area: number };
  compare: { area: number };
  delta: number;
}

export interface CompareSchemesResult {
  current: { scheme: CurrentScheme; budget: BudgetSnapshot; risks: DesignCheckResult };
  compare: { scheme: CurrentScheme; budget: BudgetSnapshot; risks: DesignCheckResult };
  diff: SchemeDiff;
  structural?: {
    roomsOnlyInCurrent: string[];
    roomsOnlyInCompare: string[];
    areaDelta: StructuralDiffEntry[];
  };
}
