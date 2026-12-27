/**
 * 家具摆位解算（纯几何，无 THREE）。原实现自 render/SceneBuilder.ts 抽出（2026-11-03，
 * DXF 导出需要同一口径但不引入 three.js），SceneBuilder 改为 re-export，全仓仍只有这一份实现。
 *
 * issue #98 PR-3 起兼作「定位声明解算器」：挂墙（wall/wall_side/along）、挂载宿主
 * （mount: {furniture_id, slot}）、锚点引用（anchor: {source, id}，PR-10）、房间相对
 * （room/room_dx/room_dz，2026-11-16 DDD 模型约束）、绝对 x/z 五种定位声明都在这里解算，
 * 解析失败返回 **诊断文本**而不是 null——null 只保留给
 * count-only 条目（无平面几何，预期跳过），「声明了却解不出来」必须让页面/DXF/verify:furniture 显形并失败。
 * （二阶段 S1 无来源规则：声明了稳定 id 的条目无任何定位来源也算「声明了却解不出来」，
 * 同样出诊断；无 id 的 count-only / type-only 条目仍合法 null。）
 */

import { CONDENSATE_CHAIN_FURNITURE_TYPES, FURNITURE_DIMS, BOX_FACES, type BoxFace, type FurnishingItem, type FurnishingSupport, type VanityLayout, type VanityLayoutDecl, type WallSide } from './types.js';
import type { CondensateChainGeometry } from './condensate-chain.js';
import { resolveSupportBottom, validateSupportDeclaration } from './furniture-support.js';
import { faceDistance, wallSegmentAxis } from './wall-faces.js';
import type { WallOpeningInput } from './wall-segments.js';

/**
 * 墙厚单一声明已废（2026-11-29 阶段 1）：旧全局 `WALL_THICKNESS = 0.12` 删除，厚度与
 * 完成面距离一律按每道墙自己的声明经 shared/wall-faces.ts（wallFaces / faceDistance）解出。
 * 墙线基准语义（2026-11-06 业主口径 A，落实 pending #76「渲染口径先行」）：挂墙家具的宿主墙
 * 必须在 config/layout/model-geometry.yaml 声明 `line_datum`（verify-furniture-placement 强制）。
 */

/**
 * 协调示意类家具（冷凝水 PVC 走向代理件，FixtureFactory 配方零件全部 materialRole:
 * hvac_coordination_cover + pipe-chase 检视层）：不是施工家具，DXF 导出排除——冷凝水
 * 几何以 M-CAND 候选路线为准，双重表达会产生位置漂移的第二个"事实"（codex 十一审
 * blocking：wardrobe_entry 的 x=4.10 是线段端点锚，居中外框漂移 0.6m）。
 */
export const COORDINATION_SCHEMATIC_FURNITURE_TYPES: ReadonlySet<string> = new Set([
  'condensate_pipe_ac_outlet',
  'mb_vanity_pvc_box',
  'mb_vanity_pvc_wardrobe_entry',
  'mb_vanity_pvc_service_chase',
]);

export interface FurniturePlacement {
  x: number;
  z: number;
  wallId?: string;
  wallSide?: WallSide;
  anchorAlong?: number;
}

export interface FurniturePlacementResolution {
  /** 解析出的平面位置。count-only 条目（无任何定位声明）为 null——预期跳过，非失败。 */
  placement: FurniturePlacement | null;
  /** 定位声明存在但解析失败时的诊断文本（断引用/越界/负净宽/声明互斥等）。 */
  diagnostic?: string;
}

/** 摆位解算可见的最小条目形态（house.yaml FurnishingItem 的定位相关子集）。 */
export type PlacementItem = Pick<FurnishingItem,
  | 'type' | 'id' | 'rotation' | 'wall' | 'wall_side' | 'along' | 'x' | 'z'
  | 'wall_clearance' | 'width' | 'depth' | 'length' | 'vanity_layout' | 'mount' | 'anchor'
  | 'room' | 'room_dx' | 'room_dz' | 'support' | 'count' | 'cabinetHeight' | 'hidden_faces'>;

/**
 * 房间相对摆位用的房间包络：中心 + 总尺寸（与 shared/types.ts RoomLayout 同口径；
 * 西北角 = (x − width/2, z − depth/2)，与 verify-furniture-placement 的 roomBounds 同构造）。
 */
export interface RoomAnchor {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/**
 * 锚点派生摆位的上下文（issue #98 PR-10）：`anchor: {source, id}` 声明按来源解析。
 * 缺失即诊断失败——取不到值时禁止静默发明坐标（与预算三层架构「不许 ?? default」同口径）。
 */
export interface PlacementAnchors {
  /** config/hvac.yaml `diagram.anchors`（id → 平面位置），供 `anchor: {source: 'hvac'}` 引用。 */
  hvacAnchors?: ReadonlyMap<string, { x: number; z: number }>;
  /** 主卫冷凝链派生几何（shared/condensate-chain.ts 解出），供 `anchor: {source: 'chain'}` 引用。 */
  condensateChain?: CondensateChainGeometry;
  /**
   * 房间包络（room id → 中心 + 尺寸），供 `room` / `room_dx` / `room_dz` 房间相对摆位引用。
   * 缺失或查无此房间时房间相对条目诊断失败（不回落绝对坐标）——调用方（3D/DXF/verify）
   * 须从 model-geometry.yaml 的 rooms 传入；不提供即显形，不静默。
   */
  rooms?: ReadonlyMap<string, RoomAnchor>;
}

/** 链上可引用的锚点名 → geometry.points 键（house.yaml 写名字，不写坐标）。 */
const CHAIN_ANCHOR_POINT_IDS: Record<string, keyof CondensateChainGeometry['points']> = {
  unit: 'unit',
  box_turn: 'boxTurn',
  wardrobe_east_band: 'wardrobeEastBand',
};

/** 墙段最小形态（ ChainWallLike 与之同构，供链模块共用）。thickness/line_datum 随墙声明
 * 逐段携带（2026-11-29 阶段 1），挂墙解算经 shared/wall-faces.ts 按墙解算完成面距离。 */
export type WallLike = {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  thickness?: number;
  line_datum?: import('./wall-faces.js').LineDatum;
  /** 已解洞口中心 World 坐标；masonry_wrap 由此读洞口东边缘，不手写第二坐标。 */
  openings?: readonly WallOpeningInput[];
};

const WALL_SIDES: readonly WallSide[] = ['north', 'south', 'east', 'west'];

/**
 * 主卫柜组端部收口特例：两端贴死的柜组允许 20mm 丈量余量（与原 verify 本地复算同值）。
 * 注意这是「丈量余量」，不是 along 语义特例——along 本身一律沿墙距离，见 resolveItem。
 */
const MB_VANITY_ENDPOINT_TOLERANCE_TYPES: ReadonlySet<string> = new Set([
  'mb_vanity_base_cabinet',
  'mb_vanity_lower_board',
  'mb_vanity_main_board',
]);

/**
 * along 合法域的数值容差：客卫台盆柜「两端贴死 0 容差」的设计值恰好落在墙段边界上
 * （along 0.405 = 墙长 0.75 − 柜半宽 0.345），二进制下 0.75−0.345 与字面 0.405 差 1e-17，
 * 无容差会误判越界。1µm 对施工无意义，仅消浮点噪声。
 */
const ALONG_FIT_EPS = 1e-6;

/** 当前唯一受支持的挂载槽位：机器人仓（贴柜体北端，见 resolveVanityLayout）。 */
const MOUNT_SLOTS: readonly string[] = ['robot_bay'];

/**
 * 行内声明 / vanity_layout / 目录三源合一的平面外框（不含 kitchen run 的台面外伸 0.04，
 * 那是 verify AABB 的包络口径，DXF 按 carcass 出口径，两者刻意保持差异）。
 * 优先级：vanity_layout（柜体分割唯一声明源）> 行内 width/depth > FURNITURE_DIMS 目录。
 */
/** length 型家具：3D buildFurniture 对这三类按 item.length 建模（连续柜/桥接台面/洁柜侧柜），不咨询目录宽度。 */
const LENGTH_BASED_FURNITURE_TYPES: ReadonlySet<string> = new Set([
  'kitchen_cabinet_run',
  'kitchen_countertop_bridge',
  'bath_side_cabinet',
]);

export function declaredFurnitureDims(item: PlacementItem): { width: number | undefined; depth: number | undefined } {
  if (item.type === 'vanity' && item.vanity_layout !== undefined) {
    return { width: item.vanity_layout.width, depth: item.vanity_layout.depth };
  }
  // length 型柜体/台面的“宽”就是声明 length；mount 宿主与墙锚共用同一尺寸来源，
  // 否则柜侧固定插座会因 width 缺失而无法解算宿主脸。
  if (LENGTH_BASED_FURNITURE_TYPES.has(item.type) && item.length !== undefined) {
    return { width: item.length, depth: item.depth ?? FURNITURE_DIMS[item.type]?.depth };
  }
  // cabinet_base 是参数化 placed 柜体：宽深只认条目行内声明，禁止目录或默认尺寸兜底。
  // 缺声明时保持 undefined，由摆位/建模门禁显形；count-only 条目仍走 placement=null。
  if (item.type === 'cabinet_base') {
    return { width: item.width, depth: item.depth };
  }
  const dims = FURNITURE_DIMS[item.type];
  return { width: item.width ?? dims?.width, depth: item.depth ?? dims?.depth };
}

/**
 * 家具平面外包络尺寸（3D buildFurniture 同优先级，codex 十六审 major）：
 * length 型声明了 length 时外框 = length（显式声明优先于目录宽，否则与 3D 实际建模不一致）；
 * 其余类型走 declaredFurnitureDims（行内 > 目录；vanity 走 vanity_layout）。
 */
export function furnitureFootprint(item: PlacementItem): { width: number | undefined; depth: number | undefined } {
  if (LENGTH_BASED_FURNITURE_TYPES.has(item.type) && item.length !== undefined) {
    return { width: item.length, depth: item.depth ?? FURNITURE_DIMS[item.type]?.depth };
  }
  return declaredFurnitureDims(item);
}

/** 按稳定对象 id 索引全部条目，供 mount 宿主查找；id 缺失的条目不进索引。 */
export function furnitureHostIndex(items: Iterable<PlacementItem>): Map<string, PlacementItem> {
  const index = new Map<string, PlacementItem>();
  for (const item of items) {
    if (item.id !== undefined && !index.has(item.id)) index.set(item.id, item);
  }
  return index;
}

/**
 * 解出客卫台盆柜（type:'vanity'）布局：声明缺失或尺寸非法即失败——取不到值时禁止静默
 * 发明默认值（预算三层架构铁律），调用方（3D 建模 / 挂位解算 / DXF 外框）共用这一份。
 */
export function resolveVanityLayout(
  decl: VanityLayoutDecl | undefined,
): { ok: true; layout: VanityLayout } | { ok: false; diagnostic: string } {
  if (decl === undefined) {
    return { ok: false, diagnostic: 'vanity 缺少 vanity_layout 声明（width/depth/height/robot_bay_width/robot_bay_clear_width/panel_thickness）' };
  }
  const fields: Array<[string, number]> = [
    ['width', decl.width],
    ['depth', decl.depth],
    ['height', decl.height],
    ['robot_bay_width', decl.robot_bay_width],
    ['robot_bay_clear_width', decl.robot_bay_clear_width],
    ['panel_thickness', decl.panel_thickness],
  ];
  for (const [name, value] of fields) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return { ok: false, diagnostic: `vanity_layout.${name} 必须为正数（现为 ${String(value)}）` };
    }
  }
  // 2026-12-16 洗手台离墙整改：进深下限 0.48——0.30 占位曾把盆挤贴墙（盆后沿入墙），
  // 标准台盆（盆深 0.34 + 盆后放物带 + 盆前边）在此以下排不下，解算直接拒绝。
  if (decl.depth < 0.48) {
    return {
      ok: false,
      diagnostic: `vanity_layout.depth ${decl.depth} 小于台盆柜进深下限 0.48m（盆深+盆后放物带+盆前边排不下，盆会被挤贴墙）`,
    };
  }
  const drawerWidth = decl.width - decl.robot_bay_width;
  if (drawerWidth <= 0) {
    return {
      ok: false,
      diagnostic: `vanity_layout 剩余尺寸为负：width ${decl.width} − robot_bay_width ${decl.robot_bay_width} = ${drawerWidth.toFixed(3)}m（抽屉区宽度必须 > 0）`,
    };
  }
  const bayInterior = decl.robot_bay_width - 2 * decl.panel_thickness;
  if (decl.robot_bay_clear_width > bayInterior + 1e-9) {
    return {
      ok: false,
      diagnostic: `vanity_layout.robot_bay_clear_width ${decl.robot_bay_clear_width} 超过仓区内腔 ${bayInterior.toFixed(3)}m（= robot_bay_width − 2×panel_thickness）`,
    };
  }
  return { ok: true, layout: { ...decl, drawer_width: drawerWidth } };
}

export function resolveFurniturePlacement(
  item: PlacementItem,
  wallSegments: Map<string, WallLike[]>,
  hosts?: ReadonlyMap<string, PlacementItem>,
  anchors?: PlacementAnchors,
): FurniturePlacementResolution {
  return resolveItem(item, wallSegments, hosts, anchors, new Set<string>());
}

/**
 * 已解家具宿主（issue #98 二阶段 S1 共享解算出口）：一条家具的完整解算结果。
 * x/z 为世界平面坐标；rotation/width/depth 沿用条目声明与目录（与旧 pointMountHostIndex
 * 同口径：width/depth 取 declaredFurnitureDims，不取 furnitureFootprint——length 型
 * 柜体的台面外伸不进挂载宿主外框）。
 */
export interface ResolvedFurnitureHost {
  id: string;
  x: number;
  z: number;
  rotation?: number;
  width?: number;
  depth?: number;
  /** 已解竖向包络（供点位 height_from=host_top 派生）。 */
  bottom?: number;
  top?: number;
}

/** 批量家具解算结果：placements 只含成功解出的 id 条目；diagnostics 逐条列出失败。 */
export interface FurniturePlacementsResolution {
  placements: Map<string, ResolvedFurnitureHost>;
  diagnostics: Array<{ id: string; diagnostic: string }>;
}

/**
 * 一次解出全部家具（issue #98 二阶段 S1）：在既有单件 resolveFurniturePlacement 之上
 * 的批量出口，点位宿主索引（pointMountHostIndexFromResolved）与 verify:furniture
 * 共用同一份解算结果，不再各跑一份。无 id 的 count-only / type-only 条目不进
 * placements、不出诊断（合法）；有 id 的条目解不出即进 diagnostics（无来源规则）。
 */
export function resolveFurniturePlacements(
  items: Iterable<PlacementItem>,
  wallSegments: Map<string, WallLike[]>,
  anchors?: PlacementAnchors,
): FurniturePlacementsResolution {
  const itemList = [...items];
  const hosts = furnitureHostIndex(itemList);
  const placements = new Map<string, ResolvedFurnitureHost>();
  const diagnostics: Array<{ id: string; diagnostic: string }> = [];
  for (const item of itemList) {
    if (item.id === undefined) continue;
    const { placement, diagnostic } = resolveFurniturePlacement(item, wallSegments, hosts, anchors);
    if (diagnostic !== undefined) {
      diagnostics.push({ id: item.id, diagnostic });
      continue;
    }
    if (!placement) continue; // 有 id 的条目无来源已在 resolveItem 出诊断，此处不可达。
    const dims = declaredFurnitureDims(item);
    let vertical: { bottom: number; top: number } | undefined;
    if (typeof item.cabinetHeight === 'number' && Number.isFinite(item.cabinetHeight) && item.cabinetHeight > 0) {
      try {
        const bottom = resolveSupportBottom(item.support, hosts);
        vertical = { bottom, top: bottom + item.cabinetHeight };
      } catch (error) {
        if (item.support?.kind === 'furniture' && item.support.surface_from === 'host_top') {
          diagnostics.push({ id: item.id, diagnostic: `furniture "${item.id}": ${(error as Error).message}` });
          continue;
        }
      }
    }
    placements.set(item.id, {
      id: item.id,
      x: placement.x,
      z: placement.z,
      ...(item.rotation !== undefined ? { rotation: item.rotation } : {}),
      ...(dims.width !== undefined ? { width: dims.width } : {}),
      ...(dims.depth !== undefined ? { depth: dims.depth } : {}),
      ...(vertical ?? {}),
    });
  }
  return { placements, diagnostics };
}

/**
 * 摆位解算 + 模型完整性门禁（2026-11-16 DDD 模型约束）：一件 placed 家具必须同时有
 * 尺寸（行内 / FURNITURE_DIMS / vanity_layout / length 任一来源）与支撑声明（support）。
 * 缺任一即诊断失败，不静默放行——尺寸缺失时 verify 的重叠/包络检查无从下手（此前只在
 * verify 侧记一条 warning 后跳过该件），支撑缺失时「不悬空」无从校验。count-only 条目
 * （placement 为 null）不受此限。递归宿主（mount/anchor 的 host）同样走本函数，宿主
 * 缺尺寸/支撑时挂件连带失败（诊断透传宿主根因）。
 */
function resolveItem(
  item: PlacementItem,
  wallSegments: Map<string, WallLike[]>,
  hosts: ReadonlyMap<string, PlacementItem> | undefined,
  anchors: PlacementAnchors | undefined,
  visited: ReadonlySet<string>,
): FurniturePlacementResolution {
  const result = resolveItemInner(item, wallSegments, hosts, anchors, visited);
  if (result.placement === null || result.diagnostic !== undefined) return result;
  // hvac/chain 锚点是 MEP/冷凝链的零维点位（借用家具解算器取位置），不是家具实体：
  // 无尺寸、无支撑，不适用 DIMS/support 强制——但豁免只给协调示意件（2026-11-16
  // Codex 四审 major：旧实现只看 anchor.source，普通家具挂个 HVAC/chain 锚点也
  // 能绕过全部 DIMS/support/数值校验）。家具锚（source: 'furniture'）与
  // mount/wall/room/绝对摆位均为家具实体，须过 DIMS/support 门。
  if (
    item.anchor !== undefined
    && (item.anchor.source === 'hvac' || item.anchor.source === 'chain')
    && COORDINATION_SCHEMATIC_FURNITURE_TYPES.has(item.type)
  ) {
    return result;
  }
  const dims = furnitureFootprint(item);
  if (dims.width === undefined || dims.depth === undefined) {
    return { placement: null, diagnostic: `no width/depth for type "${item.type}"（行内声明与 FURNITURE_DIMS 目录/length 均缺，无法定位）` };
  }
  if (item.support === undefined) {
    return { placement: null, diagnostic: `furniture "${item.id ?? item.type}" 缺少 support 支撑声明（placed 条目必填：floor/wall/furniture/inset/ceiling，见 shared/types.ts FurnishingSupport）` };
  }
  // 声明本身须在解算入口验证（2026-11-16 Codex 一审 blocking）：YAML 类型断言不验
  // 数据，`{}`、拼错的 kind、缺必填数值都会在几何比较里静默通过（NaN 比较恒 false）。
  const supportErrors: string[] = [];
  if (!validateSupportDeclaration(`furniture "${item.id ?? item.type}"`, item.support, supportErrors)) {
    return { placement: null, diagnostic: supportErrors.join('；') };
  }
  // 定位数值须在解算入口验证（2026-11-16 Codex 二审 blocking）：与 support 声明同理，
  // YAML 类型断言不验数值——room_dx/room_dz、along、x/z、anchor 偏移为 NaN/null/
  // 字符串时 undefined 检查放行，加法产出 NaN 或字符串坐标，所谓成功解算仍携带错误几何。
  const numberErrors: string[] = [];
  if (!validatePlacementNumbers(item, dims, numberErrors)) {
    return { placement: null, diagnostic: numberErrors.join('；') };
  }
  const hiddenFaceErrors: string[] = [];
  if (!validateHiddenFaces(item, hiddenFaceErrors)) {
    return { placement: null, diagnostic: hiddenFaceErrors.join('；') };
  }
  return result;
}

/**
 * hidden_faces 面名校验（fail-closed，2026-12-27）：盒式家具「不画哪些面」的声明与定位
 * 数值同一条门禁——YAML 类型断言不验数据，拼错的面名（如 `souht`、中文面名、字符串数组
 * 之外的标量）此前会一路穿到渲染层才被 fixture-geometry 抛错（DXF/verify 路径不建模则
 * 静默放行）。校验点唯一、放在解算门禁（resolveItem）里：数组形态 + 每项必须是
 * shared/types.ts BOX_FACES 六面名之一（局部坐标语义见该处注释）。空数组视为未声明
 * （等同缺省全画）。不在这里校验「该类型是否消费此字段」——声明了消费方不读的面是冗余
 * 不是错误，由渲染分支自己的必填断言兜底。
 */
export function validateHiddenFaces(
  item: Pick<PlacementItem, 'id' | 'type' | 'hidden_faces'>,
  errors: string[],
): boolean {
  const declared = item.hidden_faces;
  if (declared === undefined) return true;
  const label = `furniture "${item.id ?? item.type}"`;
  if (!Array.isArray(declared)) {
    errors.push(`${label}: hidden_faces 须为面名数组（收到 ${typeof declared === 'string' ? JSON.stringify(declared) : declared === null ? 'null' : String(declared)}）`);
    return false;
  }
  let valid = true;
  for (const face of declared) {
    if (typeof face !== 'string' || !(BOX_FACES as readonly string[]).includes(face)) {
      errors.push(`${label}: hidden_faces 非法面名「${typeof face === 'string' ? face : String(face)}」（合法：${BOX_FACES.join('/')}，按家具局部坐标 rotation 前方向）`);
      valid = false;
    }
  }
  return valid;
}

/** hidden_faces 声明的规范化出口（去重 + 类型收窄）；非法值由 resolveItem 门禁先行拦截。 */
export function normalizeHiddenFaces(declared: readonly BoxFace[] | undefined): readonly BoxFace[] {
  if (declared === undefined || declared.length === 0) return [];
  return [...new Set(declared)];
}

/**
 * 定位数值运行时校验（2026-11-16 Codex 二审 blocking）：一件 placed 家具的全部定位
 * 数值输入（绝对 x/z、墙锚 along/wall_clearance、房间偏移 room_dx/room_dz、家具锚点
 * 偏移）须为有限数；尺寸（行内 / FURNITURE_DIMS / length 任一来源）须为有限正数。
 * 校验点唯一、放在解算门禁（resolveItem）里，各分支（wall/room/absolute/anchor）
 * 不再各自补 undefined 检查——NaN 会让范围比较恒 false、加法产出 NaN、字符串产出
 * 字符串坐标，三者都曾静默通过。
 */
function validatePlacementNumbers(
  item: PlacementItem,
  dims: { width: number | undefined; depth: number | undefined },
  errors: string[],
): boolean {
  const label = `furniture "${item.id ?? item.type}"`;
  let valid = true;
  const finiteField = (field: string, value: unknown): void => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      const shown = value === null ? 'null' : typeof value === 'string' ? JSON.stringify(value) : String(value);
      errors.push(`${label}: ${field} 须为有限数（收到 ${shown}）`);
      valid = false;
    }
  };
  for (const field of ['x', 'z', 'along', 'wall_clearance', 'room_dx', 'room_dz'] as const) {
    const value = item[field];
    if (value !== undefined) finiteField(field, value);
  }
  if (item.anchor?.offset !== undefined) {
    finiteField('anchor.offset.x', item.anchor.offset.x);
    finiteField('anchor.offset.z', item.anchor.offset.z);
  }
  // 显式声明的原始尺寸须先验（2026-11-16 Codex 三审 blocking）：declaredFurnitureDims
  // 用 ?? 兜底，显式 width: null / depth: null 会被替换为目录值——门禁若只验兜底后
  // 的尺寸就会放行，而 FixtureFactory/SceneBuilder 用 !== undefined 判断后直接拿
  // null 做除数（null / 目录宽 = 0），模型被压扁、渲染与图纸分裂。length 同理
  // （furnitureFootprint 把它当 width 用）。
  for (const field of ['width', 'depth', 'length'] as const) {
    const value = item[field];
    if (value !== undefined) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        const shown = value === null ? 'null' : typeof value === 'string' ? JSON.stringify(value) : String(value);
        errors.push(`${label}: ${field} 须为有限正数（收到 ${shown}）`);
        valid = false;
      }
    }
  }
  for (const [field, value] of [
    ['width', dims.width],
    ['depth', dims.depth],
  ] as const) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      errors.push(`${label}: ${field} 须为有限正数（收到 ${String(value)}）`);
      valid = false;
    }
  }
  return valid;
}

function resolveItemInner(
  item: PlacementItem,
  wallSegments: Map<string, WallLike[]>,
  hosts: ReadonlyMap<string, PlacementItem> | undefined,
  anchors: PlacementAnchors | undefined,
  visited: ReadonlySet<string>,
): FurniturePlacementResolution {
  // 柜体分割声明先行校验：vanity 自身与挂它的家具都靠这份解果，缺声明/负净宽在此显形。
  if (item.type === 'vanity') {
    const layout = resolveVanityLayout(item.vanity_layout);
    if (!layout.ok) return { placement: null, diagnostic: layout.diagnostic };
  }

  const hasWallAnchor = item.wall !== undefined || item.wall_side !== undefined || item.along !== undefined;
  const hasAbsolute = item.x !== undefined || item.z !== undefined;
  const hasRoomAnchor = item.room !== undefined || item.room_dx !== undefined || item.room_dz !== undefined;

  if (item.mount !== undefined) {
    if (item.anchor !== undefined) {
      return { placement: null, diagnostic: 'mount 与 anchor 不得同时声明（定位来源必须唯一）' };
    }
    if (hasRoomAnchor) {
      return { placement: null, diagnostic: 'mount 与 room/room_dx/room_dz 不得同时声明（定位来源必须唯一）' };
    }
    if (hasAbsolute) {
      return { placement: null, diagnostic: 'mount 与绝对 x/z 不得同时声明（世界坐标由宿主槽位推出，禁写第二来源）' };
    }
    if (hasWallAnchor) {
      return { placement: null, diagnostic: 'mount 与 wall/wall_side/along 不得同时声明（定位来源必须唯一）' };
    }
    return resolveMounted(item, wallSegments, hosts, anchors, visited);
  }

  if (item.anchor !== undefined) {
    if (hasAbsolute) {
      return { placement: null, diagnostic: 'anchor 与绝对 x/z 不得同时声明（世界坐标由锚点推出，禁写第二来源）' };
    }
    if (hasRoomAnchor) {
      return { placement: null, diagnostic: 'anchor 与 room/room_dx/room_dz 不得同时声明（定位来源必须唯一）' };
    }
    if (hasWallAnchor) {
      return { placement: null, diagnostic: 'anchor 与 wall/wall_side/along 不得同时声明（定位来源必须唯一）' };
    }
    return resolveAnchored(item, wallSegments, hosts, anchors, visited);
  }

  if (hasWallAnchor) {
    if (hasAbsolute) {
      // issue #98 修复项 C：「已迁移对象不能合法地退回双事实源」。挂墙对象写回绝对 x/z
      // 必须当场诊断失败——此前只有 mount（宿主槽位）/ anchor（锚点派生）分支配了这条
      // 互斥，wall 分支漏配，第二份坐标源静默被墙锚优先吞掉，verify/DXF 全绿。
      return { placement: null, diagnostic: 'wall/wall_side/along 与绝对 x/z 不得同时声明（世界坐标由墙锚推出，禁写第二来源）' };
    }
    if (hasRoomAnchor) {
      return { placement: null, diagnostic: 'wall/wall_side/along 与 room/room_dx/room_dz 不得同时声明（定位来源必须唯一）' };
    }
    if (item.wall === undefined || item.wall_side === undefined || item.along === undefined) {
      return { placement: null, diagnostic: 'wall anchor requires wall, wall_side, and along' };
    }
    const wall = wallSegments.get(item.wall)?.[0];
    if (!wall) {
      return { placement: null, diagnostic: `wall "${item.wall}" not found` };
    }
    if (!WALL_SIDES.includes(item.wall_side)) {
      return { placement: null, diagnostic: `invalid wall_side "${String(item.wall_side)}"` };
    }
    const dx = wall.x2 - wall.x1;
    const dz = wall.z2 - wall.z1;
    const length = Math.hypot(dx, dz);
    if (length <= 1e-9) {
      return { placement: null, diagnostic: `wall "${item.wall}" has zero length` };
    }
    // 墙锚外框取 furnitureFootprint（不取 declaredFurnitureDims）：length 型柜体
    // （kitchen_cabinet_run / kitchen_countertop_bridge / bath_side_cabinet）
    // 只有行内 length + depth、目录无宽，旧口径直接报 no width/depth；沿墙合法域与
    // 中心偏移的 along 方向外框即 length（与 3D 建模、verify AABB、DXF 同口径）。
    // 挂载宿主外框（resolveFurniturePlacements）仍取 declaredFurnitureDims，
    // 台面外伸不进宿主外框——两者刻意不同，见 ResolvedFurnitureHost 注释。
    const dims = furnitureFootprint(item);
    if (dims.width === undefined || dims.depth === undefined) {
      return { placement: null, diagnostic: `no width/depth for type "${item.type}"（行内声明与 FURNITURE_DIMS 目录/length 均缺，无法定位）` };
    }
    // along 合法域 = 墙段内缩家具半宽——整件必须落在墙段上。
    // 该校验原为 verify-furniture-placement 的本地复算，PR-3 迁到共享解算：3D/DXF 与
    // verify 从此同一口径，越界返回诊断而非静默跳过。
    //
    // along 语义唯一：从墙段起点顶点（x1,z1）沿墙向到锚点的距离，与 overlay.yaml
    // wall_region/paint_region 的 along 区间同一口径。2026-11-07（issue #98）删除了
    // w_mbath_east / w_mb_east 上「along = 绝对 z」的历史分支（原 ABSOLUTE_ALONG_WALLS）
    // 及其配套的 mb_vanity_pvc_box 半宽豁免与 alongStart=3.10 域收窄——那套只在绝对 z
    // 域里自洽，换成沿墙距离后会把这批墙的合法域算错。受影响条目（mb_vanity_base_cabinet /
    // mb_vanity_lower_board / mb_vanity_main_board along 3.61→2.51、mb_vanity_pvc_box
    // 3.70→2.60）已按同一世界位置改写为沿墙距离，几何零漂移（export:dxf 产物逐字节一致）；
    // 此后这些墙上 along 越界一律走本条诊断，由页面报告 / DXF 失败 / verify:furniture 显形。
    const alongHalf = dims.width / 2;
    const endpointTolerance = MB_VANITY_ENDPOINT_TOLERANCE_TYPES.has(item.type)
      && (item.wall === 'w_mbath_east' || item.wall === 'w_mb_east') ? 0.02 : 0;
    if (item.along < alongHalf - endpointTolerance - ALONG_FIT_EPS
      || item.along > length - alongHalf + endpointTolerance + ALONG_FIT_EPS) {
      return {
        placement: null,
        diagnostic: `wall anchor along=${item.along} places furniture outside wall span [${alongHalf.toFixed(3)}, ${(length - alongHalf).toFixed(3)}] on "${item.wall}"`,
      };
    }
    const tangent = { x: dx / length, z: dz / length };
    const left = { x: -tangent.z, z: tangent.x };
    const sideDirection: Record<WallSide, { x: number; z: number }> = {
      north: { x: 0, z: -1 },
      south: { x: 0, z: 1 },
      east: { x: 1, z: 0 },
      west: { x: -1, z: 0 },
    };
    const authored = sideDirection[item.wall_side];
    const right = { x: -left.x, z: -left.z };
    const normal = left.x * authored.x + left.z * authored.z >= right.x * authored.x + right.z * authored.z ? left : right;
    const wallPoint = { x: wall.x1 + tangent.x * item.along, z: wall.z1 + tangent.z * item.along };
    // 墙线基准（2026-11-06 业主口径 A）：所有 wall/wall_side/along 家具一律从完成面起算，
    // 不再按家具类型区分——原「仅 4 个 mb_vanity 类型加半墙厚」的类型清单已删（同墙镜柜
    // 曾按线=完成面贴线、穿渲染墙盒 0.06）。2026-11-29 阶段 1 起完成面距离按宿主墙声明
    // 解算（shared/wall-faces.ts faceDistance；centerline 口径 = 墙厚之半，阶段 1 = 0.06）。
    // 主体再按 authored 施工余量离开完成面，校验与预演共用同一摆位基准。
    let finishOffset: number;
    try {
      finishOffset = faceDistance(wall, item.wall_side, wallSegmentAxis(wall));
    } catch (error) {
      return {
        placement: null,
        diagnostic: `wall anchor on "${item.wall}": 完成面距离解不出（${(error as Error).message}）——宿主墙须声明 line_datum 与 thickness（shared/wall-faces.ts）`,
      };
    }
    const wallClearance = item.wall_clearance ?? 0;
    const centerOffset = finishOffset + wallClearance + dims.depth / 2;
    return {
      placement: {
        x: wallPoint.x + normal.x * centerOffset,
        z: wallPoint.z + normal.z * centerOffset,
        wallId: item.wall,
        wallSide: item.wall_side,
        anchorAlong: item.along,
      },
    };
  }

  if (hasRoomAnchor) {
    if (hasAbsolute) {
      return { placement: null, diagnostic: 'room/room_dx/room_dz 与绝对 x/z 不得同时声明（世界坐标由房间包络推出，禁写第二来源）' };
    }
    if (item.room === undefined || item.room_dx === undefined || item.room_dz === undefined) {
      return { placement: null, diagnostic: '房间相对摆位须同时声明 room、room_dx、room_dz（三者缺一即定位来源不完整）' };
    }
    const room = anchors?.rooms?.get(item.room);
    if (!room) {
      return { placement: null, diagnostic: `room "${item.room}" 未在解算上下文中找到（调用方须从 model-geometry.yaml 的 rooms 传入 PlacementAnchors.rooms）` };
    }
    // 房间包络西北角（minX, minZ）+ 东向/南向偏移；西北角不跟随房间南/东墙移动
    // （与 `along` 自墙段起点计量的语义一致），房间整体移动时家具跟随。
    return {
      placement: {
        x: room.x - room.width / 2 + item.room_dx,
        z: room.z - room.depth / 2 + item.room_dz,
      },
    };
  }

  if (hasAbsolute) {
    if (CONDENSATE_CHAIN_FURNITURE_TYPES.includes(item.type as (typeof CONDENSATE_CHAIN_FURNITURE_TYPES)[number])) {
      // 被替代的旧机制（issue #98 PR-10）：三件冷凝链家具的绝对 x/z 已废，接口坐标改由
      // 共同锚点单一解算。这里见一份手写坐标即失败，防止第二份坐标源静默回来。
      return {
        placement: null,
        diagnostic: `${item.type} 摆位改锚点派生：绝对 x/z 已废，改声明 anchor（outlet → {source: hvac, id: indoor_master}；wardrobe_entry / service_chase → {source: chain, id: wardrobe_east_band}）`,
      };
    }
    if (item.x === undefined || item.z === undefined) {
      return { placement: null, diagnostic: 'absolute placement requires both x and z' };
    }
    return { placement: { x: item.x, z: item.z } };
  }

  // count-only 条目：只喂预算/库存，无平面几何（AGENTS.md furnishings 口径）。
  // （二阶段 S1 无来源规则）但声明了稳定 id 的条目必须有位置：id 是别的消费方
  // （点位挂载、MEP 锚点、DXF、3D）定位它的唯一凭据，无来源即显式诊断，消费方
  // 不得静默跳过；无 id 的 count-only / type-only 条目仍合法 null。
  if (item.id !== undefined) {
    return { placement: null, diagnostic: `furniture "${item.id}": 无定位来源（已声明稳定 id，必须有位置）` };
  }
  return { placement: null };
}

function resolveMounted(
  item: PlacementItem,
  wallSegments: Map<string, WallLike[]>,
  hosts: ReadonlyMap<string, PlacementItem> | undefined,
  anchors: PlacementAnchors | undefined,
  visited: ReadonlySet<string>,
): FurniturePlacementResolution {
  const mount = item.mount!;
  if (!MOUNT_SLOTS.includes(mount.slot)) {
    return { placement: null, diagnostic: `unknown mount slot "${mount.slot}"（当前仅支持 ${MOUNT_SLOTS.join('/')}）` };
  }
  const hostId = mount.furniture_id;
  if (visited.has(hostId)) {
    return { placement: null, diagnostic: `mount 循环依赖：${[...visited, hostId].join(' -> ')}` };
  }
  const host = hosts?.get(hostId);
  if (!host) {
    return { placement: null, diagnostic: `mount host "${hostId}" not found in furnishings（断引用：宿主条目缺失或未声明稳定 id）` };
  }
  const hostResolved = resolveItem(host, wallSegments, hosts, anchors, new Set([...visited, hostId]));
  if (hostResolved.diagnostic !== undefined) {
    return { placement: null, diagnostic: `mount host "${hostId}": ${hostResolved.diagnostic}` };
  }
  if (!hostResolved.placement) {
    return { placement: null, diagnostic: `mount host "${hostId}" has no planar placement（count-only 条目不能当宿主）` };
  }
  if (host.type !== 'vanity') {
    return { placement: null, diagnostic: `mount slot "${mount.slot}" 只在 vanity 宿主上有定义，宿主 "${hostId}" 是 "${host.type}"` };
  }
  const hostLayout = resolveVanityLayout(host.vanity_layout);
  if (!hostLayout.ok) {
    return { placement: null, diagnostic: `mount host "${hostId}": ${hostLayout.diagnostic}` };
  }
  const layout = hostLayout.layout;
  const mountedDepth = item.depth ?? FURNITURE_DIMS[item.type]?.depth;
  if (mountedDepth === undefined) {
    return { placement: null, diagnostic: `mounted furniture "${item.type}" has no depth（行内或目录均缺，无法贴背摆放）` };
  }
  // 槽位适配校验（issue #195 第 2 条）：槽位此前只解位置、不校验「装不装得下」——仓门净宽
  // 小于基站宽度时全部门禁仍绿。robot_bay 的通过尺寸是仓门净宽
  // `vanity_layout.robot_bay_clear_width`（机器人占用要求 = 基站 410 + 两侧各 25，见
  // FixtureFactory.buildVanity 头注）；被挂物宽度超过它就是物理上装不进。这与
  // resolveVanityLayout 的「净宽 ≤ 仓内腔」是两道约束：那道保证门比内腔窄，这道保证被挂物
  // 比门窄。**只加校验，不动解算数学**——下方 localX/localZ 公式原样保持不变。
  // 失败走同一条诊断通道：页面按宽容读取跳过该件并显形，DXF / verify:furniture 按既有
  // error 通道 fail-closed（issue #98「统一诊断、严格输出」）。
  const mountedWidth = item.width ?? FURNITURE_DIMS[item.type]?.width;
  if (mountedWidth === undefined) {
    return { placement: null, diagnostic: `mounted furniture "${item.type}" has no width（行内或目录均缺，无法校验槽位净宽）` };
  }
  if (mount.slot === 'robot_bay' && mountedWidth > layout.robot_bay_clear_width + ALONG_FIT_EPS) {
    return {
      placement: null,
      diagnostic: `mount slot "${mount.slot}" 适配失败：${item.type} 宽 ${mountedWidth.toFixed(3)}m`
        + ` 超过宿主 "${hostId}" 的仓门净宽 robot_bay_clear_width ${layout.robot_bay_clear_width.toFixed(3)}m`
        + `（超出 ${(mountedWidth - layout.robot_bay_clear_width).toFixed(3)}m，物理上装不进）`,
    };
  }
  // 槽位在宿主局部系中声明（local +x = 沿墙、local +z = 柜前），再按宿主 rotation 转世界。
  // robot_bay：沿墙方向取仓区中心（贴北端），进深方向背沿贴柜体背板 + 自身半深。
  const localX = -layout.width / 2 + layout.robot_bay_width / 2;
  const localZ = -layout.depth / 2 + mountedDepth / 2;
  const theta = ((host.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    placement: {
      x: hostResolved.placement.x + localX * cos + localZ * sin,
      z: hostResolved.placement.z - localX * sin + localZ * cos,
    },
  };
}

/**
 * 锚点派生解算（issue #98 PR-10）：位置来自另一份配置的锚点对象，不写绝对坐标。
 * hvac 锚点（indoor_master 等）与链上点（unit / box_turn / wardrobe_east_band）
 * 都由调用方预解后随上下文传入——resolver 自己不读配置文件，保持纯函数。
 * （二阶段 S1）`furniture` 来源：位置 = 宿主家具中心 + 世界轴 offset，宿主由
 * resolveItem 递归解出（与 resolveMounted 同一套 visited 循环检测与诊断透传）。
 */
function resolveAnchored(
  item: PlacementItem,
  wallSegments: Map<string, WallLike[]>,
  hosts: ReadonlyMap<string, PlacementItem> | undefined,
  anchors: PlacementAnchors | undefined,
  visited: ReadonlySet<string>,
): FurniturePlacementResolution {
  const anchor = item.anchor!;
  if (anchor.offset !== undefined && anchor.source !== 'furniture' && anchor.source !== 'furniture_wall') {
    return { placement: null, diagnostic: `anchor offset 只允许 furniture / furniture_wall 来源携带（${anchor.source} 来源不得声明 offset）` };
  }
  if (anchor.source === 'masonry_wrap') {
    if (anchor.wall === undefined || anchor.wall_side === undefined
      || anchor.second_wall === undefined || anchor.second_wall_side === undefined
      || anchor.opening_wall === undefined || anchor.opening_id === undefined
      || anchor.masonry_thickness === undefined || anchor.finish_thickness === undefined) {
      return { placement: null, diagnostic: 'masonry_wrap 必须声明宿主、东/南墙、opening_wall/opening_id 与 masonry_thickness/finish_thickness' };
    }
    const hostId = anchor.id;
    if (visited.has(hostId)) return { placement: null, diagnostic: `anchor 循环依赖：${[...visited, hostId].join(' -> ')}` };
    const host = hosts?.get(hostId);
    if (!host) return { placement: null, diagnostic: `masonry_wrap host "${hostId}" not found` };
    const hostResolved = resolveItem(host, wallSegments, hosts, anchors, new Set([...visited, hostId]));
    if (hostResolved.diagnostic !== undefined || !hostResolved.placement) {
      return { placement: null, diagnostic: `masonry_wrap host "${hostId}": ${hostResolved.diagnostic ?? 'has no planar placement'}` };
    }
    const hostDims = furnitureFootprint(host), dims = furnitureFootprint(item);
    if (!hostDims.width || !hostDims.depth || !dims.width || !dims.depth) {
      return { placement: null, diagnostic: 'masonry_wrap 宿主与派生件必须有 width/depth' };
    }
    const eastWall = wallSegments.get(anchor.wall)?.[0];
    const southWall = wallSegments.get(anchor.second_wall)?.[0];
    const openingWall = wallSegments.get(anchor.opening_wall)?.[0];
    if (!eastWall || !southWall || !openingWall) return { placement: null, diagnostic: 'masonry_wrap 宿主墙或洞口墙缺失' };
    const opening = openingWall.openings?.find((entry) => entry.id === anchor.opening_id);
    if (!opening) return { placement: null, diagnostic: `masonry_wrap 洞口 "${anchor.opening_id}" 未在墙 "${anchor.opening_wall}" 的已解 openings 中找到` };
    const eastAxis = wallSegmentAxis(eastWall), southAxis = wallSegmentAxis(southWall), openingAxis = wallSegmentAxis(openingWall);
    if (eastAxis !== 'ns' || southAxis !== 'ew' || openingAxis !== 'ew') {
      return { placement: null, diagnostic: 'masonry_wrap 要求东墙南北向、南墙/洞口墙东西向' };
    }
    try {
      const sign = (side: WallSide) => side === 'east' || side === 'south' ? 1 : -1;
      const east = eastWall.x1 + sign(anchor.wall_side) * faceDistance(eastWall, anchor.wall_side, eastAxis);
      const south = southWall.z1 + sign(anchor.second_wall_side) * faceDistance(southWall, anchor.second_wall_side, southAxis);
      const hostNorth = hostResolved.placement.z - hostDims.depth / 2;
      const north = hostNorth - anchor.masonry_thickness - anchor.finish_thickness;
      const west = opening.x + opening.width / 2;
      if (Math.abs(east - west - dims.width) > 1e-6 || Math.abs(south - north - dims.depth) > 1e-6) {
        return { placement: null, diagnostic: `masonry_wrap 尺寸声明与关系解算不符：声明 ${dims.width}×${dims.depth}，关系 ${east - west}×${south - north}` };
      }
      return { placement: { x: (west + east) / 2, z: (north + south) / 2 } };
    } catch (error) {
      return { placement: null, diagnostic: `masonry_wrap 完成面解不出（${(error as Error).message}）` };
    }
  }
  if (anchor.source === 'wall_corner') {
    if (anchor.second_wall === undefined || anchor.second_wall_side === undefined) {
      return { placement: null, diagnostic: 'wall_corner 必须声明 id + second_wall 及两侧 wall_side（两道正交实体墙的完成面交点）' };
    }
    const first = wallSegments.get(anchor.id)?.[0];
    const second = wallSegments.get(anchor.second_wall)?.[0];
    if (!first || !second) return { placement: null, diagnostic: `wall_corner 宿主墙缺失：${anchor.id} / ${anchor.second_wall}` };
    const firstAxis = wallSegmentAxis(first), secondAxis = wallSegmentAxis(second);
    if (firstAxis === secondAxis || firstAxis === null || secondAxis === null) {
      return { placement: null, diagnostic: `wall_corner 两墙须轴对齐且正交：${anchor.id}(${firstAxis}) / ${anchor.second_wall}(${secondAxis})` };
    }
    if ((firstAxis === 'ns' && anchor.wall_side !== 'east' && anchor.wall_side !== 'west')
      || (firstAxis === 'ew' && anchor.wall_side !== 'north' && anchor.wall_side !== 'south')
      || (secondAxis === 'ns' && anchor.second_wall_side !== 'east' && anchor.second_wall_side !== 'west')
      || (secondAxis === 'ew' && anchor.second_wall_side !== 'north' && anchor.second_wall_side !== 'south')) {
      return { placement: null, diagnostic: `wall_corner wall_side 与墙轴不符：${anchor.id}/${anchor.wall_side} / ${anchor.second_wall}/${anchor.second_wall_side}` };
    }
    try {
      const firstFace = faceDistance(first, anchor.wall_side!, firstAxis);
      const secondFace = faceDistance(second, anchor.second_wall_side, secondAxis);
      const sign = (side: WallSide) => side === 'east' || side === 'south' ? 1 : -1;
      const dims = furnitureFootprint(item);
      if (dims.width === undefined || dims.depth === undefined) return { placement: null, diagnostic: 'wall_corner 派生件必须有 width/depth' };
      // 声明锚点 = 两个完成面的交点；实体中心从交点向房间内退半宽/半深。
      return { placement: firstAxis === 'ns'
        ? { x: first.x1 + sign(anchor.wall_side!) * (firstFace + dims.width / 2), z: second.z1 + sign(anchor.second_wall_side) * (secondFace + dims.depth / 2) }
        : { x: second.x1 + sign(anchor.second_wall_side) * (secondFace + dims.width / 2), z: first.z1 + sign(anchor.wall_side!) * (firstFace + dims.depth / 2) } };
    } catch (error) {
      return { placement: null, diagnostic: `wall_corner 完成面解不出（${(error as Error).message}）` };
    }
  }
  if (anchor.source === 'furniture_wall') {
    if (anchor.wall === undefined || anchor.wall_side === undefined) {
      return { placement: null, diagnostic: 'furniture_wall 必须声明宿主 id、wall 与 wall_side（背脸贴墙完成面）' };
    }
    const wall = wallSegments.get(anchor.wall)?.[0];
    if (!wall) return { placement: null, diagnostic: `furniture_wall wall "${anchor.wall}" not found` };
    const hostId = anchor.id;
    if (visited.has(hostId)) return { placement: null, diagnostic: `anchor 循环依赖：${[...visited, hostId].join(' -> ')}` };
    const host = hosts?.get(hostId);
    if (!host) return { placement: null, diagnostic: `anchor host "${hostId}" not found in furnishings` };
    const hostResolved = resolveItem(host, wallSegments, hosts, anchors, new Set([...visited, hostId]));
    if (hostResolved.diagnostic !== undefined || !hostResolved.placement) {
      return { placement: null, diagnostic: `anchor host "${hostId}": ${hostResolved.diagnostic ?? 'has no planar placement'}` };
    }
    const hostDims = furnitureFootprint(host), dims = furnitureFootprint(item);
    if (!hostDims.width || !hostDims.depth || !dims.width || !dims.depth) {
      return { placement: null, diagnostic: 'furniture_wall 宿主与派生件必须有 width/depth' };
    }
    const axis = wallSegmentAxis(wall);
    if (axis === null) return { placement: null, diagnostic: `furniture_wall 只支持轴对齐墙：${anchor.wall}` };
    if ((axis === 'ns' && anchor.wall_side !== 'east' && anchor.wall_side !== 'west')
      || (axis === 'ew' && anchor.wall_side !== 'north' && anchor.wall_side !== 'south')) {
      return { placement: null, diagnostic: `furniture_wall wall_side ${anchor.wall_side} 与墙轴 ${axis} 不符` };
    }
    try {
      const distance = faceDistance(wall, anchor.wall_side, axis);
      const sign = anchor.wall_side === 'east' || anchor.wall_side === 'south' ? 1 : -1;
      const alongOffset = anchor.offset?.x ?? 0;
      return { placement: axis === 'ns'
        ? { x: wall.x1 + sign * (distance + dims.depth / 2), z: hostResolved.placement.z + alongOffset }
        : { x: hostResolved.placement.x + alongOffset, z: wall.z1 + sign * (distance + dims.depth / 2) } };
    } catch (error) {
      return { placement: null, diagnostic: `furniture_wall 完成面解不出（${(error as Error).message}）` };
    }
  }
  if (anchor.source === 'furniture') {
    const hostId = anchor.id;
    if (visited.has(hostId)) {
      return { placement: null, diagnostic: `anchor 循环依赖：${[...visited, hostId].join(' -> ')}` };
    }
    const host = hosts?.get(hostId);
    if (!host) {
      return { placement: null, diagnostic: `anchor host "${hostId}" not found in furnishings（断引用：宿主条目缺失或未声明稳定 id）` };
    }
    const hostResolved = resolveItem(host, wallSegments, hosts, anchors, new Set([...visited, hostId]));
    if (hostResolved.diagnostic !== undefined) {
      return { placement: null, diagnostic: `anchor host "${hostId}": ${hostResolved.diagnostic}` };
    }
    if (!hostResolved.placement) {
      return { placement: null, diagnostic: `anchor host "${hostId}" has no planar placement（count-only 条目不能当宿主）` };
    }
    const offset = anchor.offset ?? { x: 0, z: 0 };
    return { placement: { x: hostResolved.placement.x + offset.x, z: hostResolved.placement.z + offset.z } };
  }
  if (anchor.source === 'hvac') {
    const position = anchors?.hvacAnchors?.get(anchor.id);
    if (!position) {
      return {
        placement: null,
        diagnostic: `anchor "${anchor.id}" 解析失败：hvacAnchors 上下文缺失，或 config/hvac.yaml anchors 里没有该 id（断引用）`,
      };
    }
    return { placement: { x: position.x, z: position.z } };
  }
  const chain = anchors?.condensateChain;
  if (!chain) {
    return {
      placement: null,
      diagnostic: `anchor chain:${anchor.id} 解析失败：condensateChain 上下文缺失（链几何未随解算提供，见 shared/condensate-chain.ts）`,
    };
  }
  const pointKey = CHAIN_ANCHOR_POINT_IDS[anchor.id];
  if (!pointKey) {
    return {
      placement: null,
      diagnostic: `unknown chain anchor point "${anchor.id}"（当前支持 ${Object.keys(CHAIN_ANCHOR_POINT_IDS).join(' / ')}）`,
    };
  }
  const point = chain.points[pointKey];
  return { placement: { x: point.x, z: point.z } };
}
