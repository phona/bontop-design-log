import * as THREE from 'three';
import { FURNITURE_DIMS, type FurnishingCutout, type FurnishingItem, type VanityLayout, type WallSide, type YuanshiFurnitureSpec } from '../types.js';
import { resolveVanityLayout } from '../furniture-placement.js';
import { CHAIN_SCHEMATIC_Y, CONDENSATE_CHAIN_FURNITURE_TYPES, type CondensateChainGeometry } from '../condensate-chain.js';
import { createFixtureGeometry, type FixtureGeometryPart } from './fixture-geometry.js';
import { resolveSupportSurface } from '../furniture-support.js';
import { ceilingZoneBottomY } from '../ceiling-takeoff.js';
import { pointMountHostBounds } from '../point-placement.js';

interface FixturePart extends FixtureGeometryPart {
  position?: [number, number, number];
  rotation?: [number, number, number];
  color: string;
  metalness?: number;
  roughness?: number;
  name?: string;
  part?: string;
  materialRole?: string;
  inspectionLayer?: string;
  inspectionOpacity?: number;
  inspectionVisibleOnly?: boolean;
  wireframe?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  noBatch?: boolean;
  noMerge?: boolean;
  /** 家具玻璃面板的净宽；浏览器据此按米设置长虹竖纹间距。 */
  paneWidth?: number;
  /** 长虹玻璃暖色变体（十六进制色号）：浏览器按此着色，缺省为淡蓝 GLASS_COLOR。 */
  glassTint?: number;
}

/** 两卫洗手台柜背离墙影缝（2026-12-16 业主：别贴死墙面）：30mm 空腔供防潮通风、
 * 壁挂龙头/墙排软管检修与视觉呼吸；house.yaml 两卫 wall_clearance 必须与此相等（测试钉住）。
 * 台面后沿同留 30mm，缝口由可拆挡水盖板（countertop-rear-gap-flashing） recessed 封水，
 * 不灌死密封胶——盖板可掀开检修，缝内墙面贴砖/防水上翻。 */
export const VANITY_WALL_GAP_M = 0.03;

interface FixtureRecipe {
  type: string;
  parts: FixturePart[];
  /** Vertical translation for a countertop appliance relative to the room floor. */
  offsetY?: number;
}

// 洞洞板孔阵：9 列 × 8 行、间距 0.12m 的深色小凸点，在浅色板面上读出孔洞感。
function pegboardHoles(z: number): FixturePart[] {
  const parts: FixturePart[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 9; col++) {
      parts.push({
        shape: 'box',
        size: [0.028, 0.028, 0.008],
        position: [-0.48 + col * 0.12, 0.94 + row * 0.12, z],
        color: '#4a463f',
        roughness: 0.9,
      });
    }
  }
  return parts;
}

export interface KitchenCabinetRunSpec {
  length: number;
  depth: number;
  cabinetHeight?: number;
  countertopThickness?: number;
  cutouts?: FurnishingCutout[];
  /** 宿主墙侧（wall_side）：与 rotation 一起把柜体正面派生成朝房间内侧（北墙 rotation 0 朝南）；缺省维持旧口径本地 -z。 */
  wallSide?: WallSide;
  /** 家具旋转（度，绕 y）；缺省 0。 */
  rotation?: number;
  /** 幕墙橱柜柜后空腔深（m）：声明后出台面后伸、前拆纯白防潮背板、明装防溅盒与后挡水条色块。 */
  curtainCavityM?: number;
}

export interface KitchenSinkSpec {
  /** 盆体开孔宽（局部 x，m）；缺省 0.70（2026-12-03 冻结大单槽开孔）。 */
  width?: number;
  /** 盆体开孔深（局部 z，m）；缺省 0.40。局部 -z 为靠墙/龙头侧，+z 为站人侧。 */
  depth?: number;
  /** 台面完成面标高（m）；缺省 0.89（kitchen.sink support.surface）。 */
  countertopY?: number;
  /** 盆深（台面到盆底外侧，m）；缺省 0.20。 */
  basinDepth?: number;
  /** 龙头最高点高出台面（m）；缺省 0.37（常规鹅颈 0.32–0.38）。 */
  faucetHeight?: number;
  /** 出水口距台面（m）；缺省 0.25。 */
  spoutHeight?: number;
  /** 龙头立柱轴线到出水口的水平伸距（m）；缺省 0.22，落点在盆心偏后。 */
  spoutReach?: number;
}

export interface CabinetBaseSpec {
  width: number;
  depth: number;
  cabinetHeight: number;
  /** 挂墙件底标高（m）：placed 吊柜用 support.bottom 把整个柜体抬到墙上；落地件不声明(=0)。2026-12-12 加。 */
  bottomY?: number;
  back_access?: 'closed' | 'open';
  back_open_depth?: number;
  back_shelves?: number;
  drawer_rows?: number;
  front_style?: 'mixed' | 'drawers' | 'fixed';
}

export interface BathSideCabinetRunSpec {
  length: number;
  depth: number;
  cabinetHeight?: number;
}

export interface EntryHalfHeightCabinetSpec {
  /** 柜长（局部 x，rotation=90 后沿世界 z）。 */
  width: number;
  /** 柜深（局部 z，rotation=90 后沿世界 x）。 */
  depth: number;
  /** 矮柜含台面的总高（y=0→cabinetHeight）。 */
  cabinetHeight: number;
  /** 屏风顶，只来自 screen_top 指定的吊顶分区完成面底标高。 */
  screenTop: number;
}

/** 家具屏风顶解算所需的只读上下文；生产/校验入口必须提供，缺失即失败。 */
export interface FurnishingCeilingContext {
  ceilingZones: readonly {
    id: string;
    room: string;
    type: string;
    thickness?: number;
    area?: [number, number, number, number];
  }[];
  rooms: readonly { id: string; height: number }[];
}

export interface ResolvedFurnishingScreenTop {
  topY: number;
  zoneId: string;
  /** 声明脚印（不含台面外挑）的世界轴对齐包络。 */
  footprint: { minX: number; maxX: number; minZ: number; maxZ: number };
}


// 2026-12-18 小床头柜（儿童房250/客房300同族）：单抽（药/充电线）+开放下格、细腿、深胡桃、无把手（抽面顶留影缝）。
// 柜身y[0.19,0.48]、台面顶0.50；正面局部+z。宽度不同单列两型，不拉伸抽面。
function smallBedsideParts(w: number): FixturePart[] {
  const legX = w / 2 - 0.035;
  return [
    { shape: 'box', size: [w, 0.29, 0.33], position: [0, 0.335, -0.01], color: '#7a5233', roughness: 0.55, part: 'small-bedside-carcass', materialRole: 'cabinet_body' },
    { shape: 'box', size: [w - 0.04, 0.11, 0.014], position: [0, 0.415, 0.162], color: '#86603c', roughness: 0.5, part: 'small-bedside-drawer-front', materialRole: 'drawer_front' },
    { shape: 'box', size: [w - 0.04, 0.012, 0.02], position: [0, 0.476, 0.16], color: '#4a3220', roughness: 0.7, part: 'small-bedside-drawer-shadow-gap', materialRole: 'door_seam' },
    { shape: 'box', size: [w - 0.04, 0.10, 0.014], position: [0, 0.265, 0.145], color: '#5d3f27', roughness: 0.65, part: 'small-bedside-open-shelf-back', materialRole: 'back_panel' },
    { shape: 'box', size: [w, 0.025, 0.35], position: [0, 0.4925, 0], color: '#6b4527', roughness: 0.45, part: 'small-bedside-top', materialRole: 'countertop' },
    ...([-legX, legX].flatMap((x) => [-0.13, 0.13].map((z, index) => ({ shape: 'box' as const, size: [0.028, 0.19, 0.028] as [number, number, number], position: [x, 0.095, z] as [number, number, number], color: '#4a3220', roughness: 0.6, part: `small-bedside-leg-${index + 1}-${x < 0 ? 'l' : 'r'}`, materialRole: 'cabinet_foot' })))),
  ];
}

const FIXTURE_RECIPES: FixtureRecipe[] = [
  // ── Furniture ──
  {
    // R3：中浅胡桃细框架 + 暖米灰软包床头，床头板最高 0.80m。
    type: 'bed_200',
    parts: [
      { shape: 'box', size: [2.0, 0.12, 2.0], position: [0, 0.06, 0], color: '#9b7650', roughness: 0.55, part: 'walnut-bed-frame', materialRole: 'frame' },
      { shape: 'box', size: [1.88, 0.34, 1.86], position: [0, 0.29, 0], color: '#b9a99b', roughness: 0.9, part: 'warm-greige-mattress', materialRole: 'upholstery' },
      { shape: 'box', size: [2.0, 0.68, 0.08], position: [0, 0.46, -0.96], color: '#b9a99b', roughness: 0.9, part: 'warm-greige-headboard', materialRole: 'upholstery' },
      { shape: 'box', size: [2.06, 0.10, 1.92], position: [0, 0.13, 0], color: '#8a6545', roughness: 0.6, part: 'walnut-bed-rail', materialRole: 'frame' },
    ],
  },
  {
    type: 'bed_180',
    parts: [
      { shape: 'box', size: [1.8, 0.12, 2.0], position: [0, 0.06, 0], color: '#9b7650', roughness: 0.55, part: 'walnut-bed-frame', materialRole: 'frame' },
      { shape: 'box', size: [1.68, 0.34, 1.86], position: [0, 0.29, 0], color: '#b9a99b', roughness: 0.9, part: 'warm-greige-mattress', materialRole: 'upholstery' },
      { shape: 'box', size: [1.8, 0.68, 0.08], position: [0, 0.46, -0.96], color: '#b9a99b', roughness: 0.9, part: 'warm-greige-headboard', materialRole: 'upholstery' },
      { shape: 'box', size: [1.86, 0.10, 1.92], position: [0, 0.13, 0], color: '#8a6545', roughness: 0.6, part: 'walnut-bed-rail', materialRole: 'frame' },
    ],
  },
  {
    type: 'bed_150',
    parts: [
      { shape: 'box', size: [1.5, 0.4, 2.0], position: [0, 0.2, 0], color: '#888888' },
      { shape: 'box', size: [1.5, 0.6, 0.1], position: [0, 0.5, -0.95], color: '#666666' },
    ],
  },
  {
    // Floor lamp is a placed object in the living/dining plan. Keep a real
    // three-part fixture so spatial verification can inspect its complete
    // footprint instead of accepting a silently skipped type.
    type: 'floor_lamp',
    parts: [
      // 2026-12-12 东墙落地灯：170cm 布罩胡桃木色，E27 可换泡，灯泡 2700-3000K Ra>=95
      { shape: 'cylinder', size: [0.14, 0.025, 0.14], position: [0, 0.0125, 0], color: '#4a382a', roughness: 0.5, part: 'base', materialRole: 'cabinet_foot' },
      { shape: 'tube', size: [0.03, 1.42, 0.03], points: [[0, 0.025, 0], [0, 1.45, 0]], radius: 0.015, position: [0, 0, 0], color: '#5a4632', roughness: 0.5, part: 'stem', materialRole: 'cabinet_foot' },
      { shape: 'lathe', size: [0.34, 0.26, 0.34], profile: [[0, 0], [0.17, 0], [0.15, 0.26], [0, 0.26]], position: [0, 1.57, 0], color: '#f5e6c8', roughness: 0.9, emissive: '#ffe9c4', emissiveIntensity: 1.6, noBatch: true, part: 'shade', materialRole: 'lampshade' },
    ],
  },
  {
    // R3 北侧床头柜：240W×300D×500H，局部 +z 为柜前；rotation=270 后朝西。
    type: 'master_bedside_cabinet_north',
    parts: [
      { shape: 'box', size: [0.24, 0.46, 0.30], position: [0, 0.27, 0], color: '#9b7650', roughness: 0.55, part: 'walnut-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.21, 0.018, 0.27], position: [0, 0.46, 0.156], color: '#a98258', roughness: 0.5, part: 'thin-drawer-front', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.035, 0.018, 0.018], position: [0, 0.46, 0.172], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'brushed-bronze-pull', materialRole: 'hardware' },
      { shape: 'box', size: [0.20, 0.025, 0.26], position: [0, 0.505, 0], color: '#a98258', roughness: 0.5, part: 'top-panel', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.04, 0.04, 0.04], position: [-0.08, 0.02, -0.10], color: '#765334', metalness: 0.5, roughness: 0.4, part: 'hidden-support-left', materialRole: 'cabinet_support' },
      { shape: 'box', size: [0.04, 0.04, 0.04], position: [0.08, 0.02, -0.10], color: '#765334', metalness: 0.5, roughness: 0.4, part: 'hidden-support-right', materialRole: 'cabinet_support' },
    ],
  },
  {
    // R3 南侧床架集成轻托盘：200W×260D，收起态与使用态均由床内侧表达，不向窗帘墙索取支撑。
    type: 'master_bedside_tray_south',
    parts: [
      { shape: 'box', size: [0.20, 0.025, 0.26], position: [0, 0.52, 0], color: '#a98258', roughness: 0.5, part: 'walnut-tray-surface', materialRole: 'shelf' },
      { shape: 'box', size: [0.20, 0.035, 0.018], position: [0, 0.55, 0.12], color: '#9b7650', roughness: 0.55, part: 'tray-retaining-edge', materialRole: 'frame' },
      { shape: 'box', size: [0.025, 0.42, 0.025], position: [0, 0.29, -0.09], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'concealed-metal-bracket', materialRole: 'hardware' },
      { shape: 'box', size: [0.16, 0.018, 0.20], position: [0, 0.27, 0], color: '#8a6545', roughness: 0.6, part: 'fold-away-tray-leaf', materialRole: 'frame' },
    ],
  },
  {
    type: 'wardrobe_240',
    parts: [
      { shape: 'box', size: [2.4, 2.7, 0.6], position: [0, 1.35, 0], color: '#8B7355' },
    ],
  },
  {
    // 2026-08-26：定制衣柜 = 柜体 + 顶封板（同材质薄板封到目标高度，见 buildWardrobe180）。
    // 默认 2.50m：柜体 2.40 + 封板 0.10，抵边吊底（父母房/儿童房）；原顶房间用 cabinetHeight: 2.8 覆盖。
    type: 'wardrobe_180',
    parts: [
      { shape: 'box', size: [1.8, 2.40, 0.6], position: [0, 1.20, 0], color: '#8B7355' },
      { shape: 'box', size: [1.8, 0.10, 0.6], position: [0, 2.45, 0], color: '#8B7355' },
    ],
  },
  {
    // 2026-12-18晚儿童房衣柜东延镂空段：360W×350D×2500H（柜体2.40+顶封0.10抵边吊底，与主柜齐高），
    // 局部 -z 为朝北开口（rotation=0 靠南墙）。无门开放格：层板y0.50/0.95/1.55/1.95，
    // 镂空带y[0.95,1.55]无层板无背板，露出南墙开关双联h1.3（手部上下各≥0.20m净空）；
    // 背板只在镂空带上下（y[0.08,0.95]/[1.55,2.40]），开关段墙面裸露可按压可检修。
    // 收浅0.35（主柜0.60）：开关 recess 约290mm伸手可达，床尾/门侧通道不被深柜吃掉。
    type: 'wardrobe_open_niche_360',
    parts: [
      { shape: 'box', size: [0.018, 2.40, 0.35], position: [-0.171, 1.20, 0], color: '#8B7355', part: 'niche-side-west', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.018, 2.40, 0.35], position: [0.171, 1.20, 0], color: '#8B7355', part: 'niche-side-east', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.324, 0.87, 0.018], position: [0, 0.515, 0.166], color: '#967b5a', part: 'niche-back-lower', materialRole: 'back_panel' },
      { shape: 'box', size: [0.324, 0.85, 0.018], position: [0, 1.975, 0.166], color: '#967b5a', part: 'niche-back-upper', materialRole: 'back_panel' },
      { shape: 'box', size: [0.324, 0.025, 0.32], position: [0, 0.50, 0.005], color: '#a48763', part: 'niche-shelf-1', materialRole: 'shelf' },
      { shape: 'box', size: [0.324, 0.025, 0.32], position: [0, 0.95, 0.005], color: '#a48763', part: 'niche-shelf-2', materialRole: 'shelf' },
      { shape: 'box', size: [0.324, 0.025, 0.32], position: [0, 1.55, 0.005], color: '#a48763', part: 'niche-shelf-3', materialRole: 'shelf' },
      { shape: 'box', size: [0.324, 0.025, 0.32], position: [0, 1.95, 0.005], color: '#a48763', part: 'niche-shelf-4', materialRole: 'shelf' },
      { shape: 'box', size: [0.36, 0.08, 0.32], position: [0, 0.04, 0.005], color: '#604b38', part: 'niche-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.36, 0.10, 0.35], position: [0, 2.45, 0], color: '#8B7355', part: 'niche-top-filler', materialRole: 'top_filler' },
    ],
  },
  {
    // 主卧修正版高柜：2.4×0.6×2.7m，局部 -z 为朝北柜门，rotation=0 时东西向摆放。
    type: 'master_wardrobe_tall_240',
    parts: [
      { shape: 'box', size: [2.4, 2.7, 0.6], position: [0, 1.35, 0], color: '#8B7355', part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [2.34, 2.52, 0.018], position: [0, 1.35, -0.311], color: '#967b5a', part: 'door-panel', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 2.52, 0.012], position: [0, 1.35, -0.322], color: '#604b38', part: 'door-seam-center', materialRole: 'door_seam' },
      { shape: 'box', size: [2.28, 0.025, 0.52], position: [0, 1.05, 0], color: '#a48763', part: 'interior-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.018, 1.35, 0.018], position: [0, 1.85, 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'hanging-rod', materialRole: 'hardware' },
    ],
  },
  {
    // R6：主卧北墙 600W×580D×2050H，双约 300mm 平开门，关闭态柜门朝南（局部 +z）。
    // 门板/拉手/铰链由 buildNorthWallWardrobeFixture 挂到独立 hinge pivot。
    type: 'master_north_wall_wardrobe_600',
    parts: [
      { shape: 'box', size: [0.60, 2.05, 0.58], position: [0, 1.025, 0], color: '#9b7650', roughness: 0.55, part: 'north-wardrobe-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.56, 2.05, 0.02], position: [0, 1.025, -0.28], color: '#a98258', roughness: 0.5, part: 'north-wardrobe-back-panel', materialRole: 'back_panel' },
      { shape: 'box', size: [0.54, 0.025, 0.54], position: [0, 0.04, 0], color: '#8a6545', roughness: 0.6, part: 'north-wardrobe-plinth', materialRole: 'plinth' },
      ...([-0.24, 0.24].flatMap((x) => [-0.22, 0.22].map((z, index) => ({ shape: 'box' as const, size: [0.07, 0.14, 0.07] as [number, number, number], position: [x, 0.07, z] as [number, number, number], color: '#765334', roughness: 0.6, part: `north-wardrobe-leg-${index + 1}-${x < 0 ? 'l' : 'r'}`, materialRole: 'cabinet_foot' })))),
    ],
  },
  {
    // R8：历史650 recipe保留；active恢复950 recipe（见下方），两者均为北墙一体木饰面候选。
    type: 'master_north_wall_wardrobe_650',
    parts: [
      { shape: 'box', size: [0.65, 2.45, 0.58], position: [0, 1.225, 0], color: '#9b7650', roughness: 0.55, part: 'north-wardrobe-650-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.61, 2.45, 0.02], position: [0, 1.225, -0.28], color: '#a98258', roughness: 0.5, part: 'north-wardrobe-650-back-panel', materialRole: 'back_panel' },
      { shape: 'box', size: [0.61, 0.09, 0.54], position: [0, 0.045, 0], color: '#8a6545', roughness: 0.6, part: 'north-wardrobe-650-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.59, 0.025, 0.52], position: [0, 1.05, 0], color: '#a48763', roughness: 0.6, part: 'north-wardrobe-650-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.018, 0.57, 0.018], position: [0, 1.85, 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'north-wardrobe-650-hanging-rod', materialRole: 'hardware' },
    ],
  },
  {
    // 通顶衣柜顶部的薄收口（不承担 HVAC 责任）；主体固定顶板已由衣柜 recipe 表达。
    type: 'master_wardrobe_top_pelmet',
    parts: [
      { shape: 'box', size: [0.95, 0.01, 0.58], position: [0, 2.795, 0], color: '#a98258', roughness: 0.5, part: 'pelmet-top-filler', materialRole: 'top_filler' },
      { shape: 'box', size: [0.015, 0.01, 0.33], position: [0.4675, 2.795, 0.125], color: '#a98258', roughness: 0.5, part: 'pelmet-east-filler', materialRole: 'end_panel' },
    ],
  },
  {
    // 950 三扇门 recipe；位置与方案约束由 config/house.yaml 和家具校验器负责。
    type: 'master_north_wall_wardrobe_950',
    parts: [
      { shape: 'box', size: [0.95, 2.80, 0.58], position: [0, 1.40, 0], color: '#9b7650', roughness: 0.55, part: 'north-wardrobe-950-carcass', materialRole: 'cabinet_body', inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 },
      { shape: 'box', size: [0.91, 2.80, 0.02], position: [0, 1.40, -0.28], color: '#a98258', roughness: 0.5, part: 'north-wardrobe-950-back-panel', materialRole: 'back_panel', inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 },
      { shape: 'box', size: [0.91, 0.30, 0.02], position: [0, 2.65, -0.27], color: '#a98258', roughness: 0.5, part: 'north-wardrobe-950-concealed-pipe-chase', materialRole: 'back_panel', inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 },
      { shape: 'box', size: [0.91, 0.02, 0.58], position: [0, 2.79, 0], color: '#a98258', roughness: 0.5, part: 'north-wardrobe-950-fixed-top-panel', materialRole: 'top_filler', inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 },
      { shape: 'box', size: [0.91, 0.09, 0.54], position: [0, 0.045, 0], color: '#8a6545', roughness: 0.6, part: 'north-wardrobe-950-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.89, 0.025, 0.52], position: [0, 1.05, 0], color: '#a48763', roughness: 0.6, part: 'north-wardrobe-950-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.018, 0.87, 0.018], position: [0, 1.85, 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'north-wardrobe-950-hanging-rod', materialRole: 'hardware' },
    ],
  },
  {
    // 2026-09-04 R3：中浅胡桃双平板门、拉丝古铜拉手、四条 140–160mm 腿；总高 2.25m，平面不扩大。
    type: 'master_freestanding_wardrobe_062',
    parts: [
      { shape: 'box', size: [0.56, 0.08, 0.54], position: [0, 0.04, 0], color: '#8a6545', roughness: 0.6, part: 'lower-shadow-rail', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [0.62, 2.10, 0.60], position: [0, 1.21, 0], color: '#9b7650', roughness: 0.55, part: 'walnut-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.295, 1.98, 0.018], position: [-0.155, 1.21, 0.311], color: '#a98258', roughness: 0.5, part: 'walnut-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.295, 1.98, 0.018], position: [0.155, 1.21, 0.311], color: '#a98258', roughness: 0.5, part: 'walnut-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 1.98, 0.012], position: [0, 1.21, 0.322], color: '#6f5036', roughness: 0.6, part: 'door-seam-center', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.16, 0.02], position: [-0.03, 1.21, 0.326], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'brushed-bronze-handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.012, 0.16, 0.02], position: [0.03, 1.21, 0.326], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'brushed-bronze-handle-right', materialRole: 'hardware' },
      { shape: 'box', size: [0.56, 0.025, 0.52], position: [0, 1.05, 0], color: '#a98258', roughness: 0.55, part: 'interior-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.016, 0.52, 0.016], position: [0, 1.78, 0], rotation: [0, 0, Math.PI / 2], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'hanging-rod', materialRole: 'hardware' },
      ...([-0.24, 0.24].flatMap((x) => [-0.22, 0.22].map((z, index) => ({ shape: 'box' as const, size: [0.07, 0.15, 0.07] as [number, number, number], position: [x, 0.075, z] as [number, number, number], color: '#8a6545', roughness: 0.6, part: `walnut-leg-${index + 1}-${x < 0 ? 'l' : 'r'}`, materialRole: 'cabinet_foot' })))),
    ],
  },
  {
    // R5 横向隔断衣柜：完整 mesh 严格收口于 1.60W×0.60D×2.15H；关闭态南脸，门向 +z 开启。
    type: 'master_partition_wardrobe_1600',
    parts: [
      { shape: 'box', size: [1.60, 2.15, 0.60], position: [0, 1.075, 0], color: '#b8aa99', roughness: 0.62, part: 'partition-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.52, 2.05, 0.018], position: [0, 1.075, -0.291], color: '#cbbda9', roughness: 0.55, part: 'furniture-back-panel', materialRole: 'back_panel' },
      { shape: 'box', size: [1.52, 0.08, 0.54], position: [0, 0.04, 0], color: '#8f7b65', roughness: 0.65, part: 'partition-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [1.48, 0.025, 0.52], position: [0, 1.04, 0], color: '#c9b49a', roughness: 0.5, part: 'partition-interior-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.018, 1.30, 0.018], position: [0, 1.72, 0], rotation: [0, 0, Math.PI / 2], color: '#5c5147', metalness: 0.7, roughness: 0.35, part: 'partition-hanging-rod', materialRole: 'hardware' },

    ],
  },
  {
    // 2026-12-18 随2m床北扩收浅：380W×320D×500H（原350深），薄抽+下部开放层，四条细腿；runtime 最高 0.505m。
    type: 'master_bedside_cabinet_350_north',
    parts: [
      { shape: 'box', size: [0.38, 0.30, 0.32], position: [0, 0.25, 0], color: '#a98258', roughness: 0.55, part: 'bedside-350-open-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.34, 0.018, 0.012], position: [0, 0.39, 0.145], color: '#b08d5e', roughness: 0.5, part: 'bedside-350-thin-drawer-front', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.34, 0.025, 0.28], position: [0, 0.4925, 0], color: '#b08d5e', roughness: 0.5, part: 'bedside-350-top', materialRole: 'countertop' },
      { shape: 'box', size: [0.07, 0.018, 0.014], position: [0, 0.39, 0.153], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'bedside-350-pull', materialRole: 'hardware' },
      ...([-0.14, 0.14].flatMap((x) => [-0.11, 0.11].map((z, index) => ({ shape: 'box' as const, size: [0.035, 0.19, 0.035] as [number, number, number], position: [x, 0.095, z] as [number, number, number], color: '#765334', roughness: 0.6, part: `bedside-350-leg-${index + 1}-${x < 0 ? 'l' : 'r'}`, materialRole: 'cabinet_foot' })))),
    ],
  },
  {
    type: 'master_bedside_cabinet_350_south',
    parts: [
      { shape: 'box', size: [0.38, 0.30, 0.35], position: [0, 0.25, 0], color: '#a98258', roughness: 0.55, part: 'bedside-350-open-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.34, 0.018, 0.012], position: [0, 0.39, 0.160], color: '#b08d5e', roughness: 0.5, part: 'bedside-350-thin-drawer-front', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.34, 0.025, 0.31], position: [0, 0.4925, 0], color: '#b08d5e', roughness: 0.5, part: 'bedside-350-top', materialRole: 'countertop' },
      { shape: 'box', size: [0.07, 0.018, 0.014], position: [0, 0.39, 0.168], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'bedside-350-pull', materialRole: 'hardware' },
      ...([-0.14, 0.14].flatMap((x) => [-0.13, 0.13].map((z, index) => ({ shape: 'box' as const, size: [0.035, 0.19, 0.035] as [number, number, number], position: [x, 0.095, z] as [number, number, number], color: '#765334', roughness: 0.6, part: `bedside-350-leg-${index + 1}-${x < 0 ? 'l' : 'r'}`, materialRole: 'cabinet_foot' })))),
    ],
  },

  { type: 'bedside_cabinet_small_250', parts: smallBedsideParts(0.25) },
  // 儿童房南侧墙挂版：250W×250D×300H 单抽+开放下格、深胡桃、无把手、无腿（墙挂，support wall bottom=0.36，配方按绝对高度起笔 y[0.36,0.66]）。
  { type: 'bedside_cabinet_wall_250', parts: [
    { shape: 'box', size: [0.25, 0.27, 0.23], position: [0, 0.495, -0.01], color: '#7a5233', roughness: 0.55, part: 'wall-bedside-carcass', materialRole: 'cabinet_body' },
    { shape: 'box', size: [0.21, 0.11, 0.014], position: [0, 0.56, 0.112], color: '#86603c', roughness: 0.5, part: 'wall-bedside-drawer-front', materialRole: 'drawer_front' },
    { shape: 'box', size: [0.21, 0.012, 0.02], position: [0, 0.622, 0.11], color: '#4a3220', roughness: 0.7, part: 'wall-bedside-drawer-shadow-gap', materialRole: 'door_seam' },
    { shape: 'box', size: [0.21, 0.09, 0.014], position: [0, 0.425, 0.095], color: '#5d3f27', roughness: 0.65, part: 'wall-bedside-open-shelf-back', materialRole: 'back_panel' },
    { shape: 'box', size: [0.25, 0.03, 0.25], position: [0, 0.645, 0], color: '#6b4527', roughness: 0.45, part: 'wall-bedside-top', materialRole: 'countertop' },
  ] },
  { type: 'bedside_cabinet_small_300', parts: smallBedsideParts(0.30) },
  // 客房墙挂悬浮版（M4审计深化）：300W×350D，柜体y[0.15,0.50]单抽+开放下格、无腿，
  // 背板同宽上延y[0.50,0.88]（厚18贴墙），双联面板（局部x[-0.046,0.126]、y[0.707,0.793]）处开孔
  // x[-0.06,0.14]×y[0.68,0.82]露面板。形制与儿童墙挂柜统一：18壳体/齐平台面/20暗拉槽/深胡桃。
  { type: 'bedside_cabinet_wall_300', parts: [
    { shape: 'box', size: [0.30, 0.35, 0.33], position: [0, 0.325, -0.01], color: '#7a5233', roughness: 0.55, part: 'wall300-carcass', materialRole: 'cabinet_body' },
    { shape: 'box', size: [0.26, 0.11, 0.014], position: [0, 0.415, 0.162], color: '#86603c', roughness: 0.5, part: 'wall300-drawer-front', materialRole: 'drawer_front' },
    { shape: 'box', size: [0.26, 0.02, 0.02], position: [0, 0.48, 0.16], color: '#4a3220', roughness: 0.7, part: 'wall300-drawer-shadow-gap', materialRole: 'door_seam' },
    { shape: 'box', size: [0.26, 0.10, 0.014], position: [0, 0.265, 0.145], color: '#5d3f27', roughness: 0.65, part: 'wall300-open-shelf-back', materialRole: 'back_panel' },
    { shape: 'box', size: [0.30, 0.025, 0.35], position: [0, 0.4875, 0], color: '#6b4527', roughness: 0.45, part: 'wall300-top', materialRole: 'countertop' },
    { shape: 'box', size: [0.30, 0.18, 0.018], position: [0, 0.59, -0.166], color: '#7a5233', roughness: 0.55, part: 'wall300-back-panel-low', materialRole: 'back_panel' },
    { shape: 'box', size: [0.30, 0.06, 0.018], position: [0, 0.85, -0.166], color: '#7a5233', roughness: 0.55, part: 'wall300-back-panel-high', materialRole: 'back_panel' },
    { shape: 'box', size: [0.09, 0.14, 0.018], position: [-0.105, 0.75, -0.166], color: '#7a5233', roughness: 0.55, part: 'wall300-back-panel-left', materialRole: 'back_panel' },
    { shape: 'box', size: [0.01, 0.14, 0.018], position: [0.145, 0.75, -0.166], color: '#7a5233', roughness: 0.55, part: 'wall300-back-panel-right', materialRole: 'back_panel' },
  ] },
  // 客房落地版（2026-12-18 23:02业主裁定当期做、老人用，取代墙挂悬浮+背板上延）：
  // 350W×400D×500H，实心内退踢脚（高80、四边内退20）不用细腿、扶靠稳；单抽+开放下格；
  // 明拉手（老人握持易拉，暗拉槽须指尖勾、关节不便，故弃暗拉槽）；台面/抽面圆角R≥10登记于house note（配方盒体近似）。
  { type: 'bedside_cabinet_floor_350', parts: [
    { shape: 'box', size: [0.31, 0.08, 0.36], position: [0, 0.04, -0.01], color: '#4a3220', roughness: 0.65, part: 'floor350-plinth', materialRole: 'plinth' },
    { shape: 'box', size: [0.35, 0.395, 0.38], position: [0, 0.2775, -0.01], color: '#7a5233', roughness: 0.55, part: 'floor350-carcass', materialRole: 'cabinet_body' },
    { shape: 'box', size: [0.31, 0.13, 0.014], position: [0, 0.40, 0.18], color: '#86603c', roughness: 0.5, part: 'floor350-drawer-front', materialRole: 'drawer_front' },
    { shape: 'box', size: [0.16, 0.024, 0.014], position: [0, 0.40, 0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'floor350-pull', materialRole: 'hardware' },
    { shape: 'box', size: [0.31, 0.12, 0.014], position: [0, 0.20, 0.17], color: '#5d3f27', roughness: 0.65, part: 'floor350-open-shelf-back', materialRole: 'back_panel' },
    { shape: 'box', size: [0.35, 0.025, 0.40], position: [0, 0.4875, 0], color: '#6b4527', roughness: 0.45, part: 'floor350-top', materialRole: 'countertop' },
  ] },
  // 客房落地版400宽（2026-12-18 23:09业主裁定床南移0.15放松原顶约束后加宽）：
  // 400W×400D×500H，实心内退踢脚、单抽+开放下格、明拉手，形制同350版。
  { type: 'bedside_cabinet_floor_400', parts: [
    { shape: 'box', size: [0.36, 0.08, 0.36], position: [0, 0.04, -0.01], color: '#4a3220', roughness: 0.65, part: 'floor400-plinth', materialRole: 'plinth' },
    { shape: 'box', size: [0.40, 0.395, 0.38], position: [0, 0.2775, -0.01], color: '#7a5233', roughness: 0.55, part: 'floor400-carcass', materialRole: 'cabinet_body' },
    { shape: 'box', size: [0.36, 0.13, 0.014], position: [0, 0.40, 0.18], color: '#86603c', roughness: 0.5, part: 'floor400-drawer-front', materialRole: 'drawer_front' },
    { shape: 'box', size: [0.16, 0.024, 0.014], position: [0, 0.40, 0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'floor400-pull', materialRole: 'hardware' },
    { shape: 'box', size: [0.36, 0.12, 0.014], position: [0, 0.20, 0.17], color: '#5d3f27', roughness: 0.65, part: 'floor400-open-shelf-back', materialRole: 'back_panel' },
    { shape: 'box', size: [0.40, 0.025, 0.40], position: [0, 0.4875, 0], color: '#6b4527', roughness: 0.45, part: 'floor400-top', materialRole: 'countertop' },
  ] },
  {
    // 2026-12-13 业主定稿（方向/概念；坐标由本任务书给定）：主卧南床头柜按床头柜规格定制，
    // 柜体 600W×400D×500H（三层抽屉）——柜身 0–0.480 + 顶板 0.480–0.500，柜顶露出、不再托台面。
    // 上一版靠墙支撑背板 dressing-cabinet-back-riser（0.500–0.705 顶住台面底）整件删除；台面改由
    // 梳妆台 Ø70 圆柱（世界 z 8.665）落地承托。抽屉面/缝/拉手保持现有高度（0.07–0.46）。
    // 正面（抽屉面）在局部 +z；house.yaml rotation=270 后局部 +z 转朝西（世界 -x），
    // 抽屉朝西拉开约 0.35m（行程登记见 config/anti-penetration.yaml）。
    // 木色/配色沿用主卧木作同族（carcass #b08d5e、抽屉面 #a98258、拉手 #765334，与梳妆桌同系）。
    // 不拉伸 master_bedside_cabinet_350_south（会把抽屉面拉变形），故单列配方。
    // 沿革：12-12 坐东朝西定制件（柜体 500 + 靠墙背板到 0.705 托台面）→ 12-13 去背板、柜顶露出，
    // 台面改 750 长北挑 150 + Ø70 圆柱承托；包围盒 max y 0.500（旧 0.705 作废）。
    type: 'master_dressing_cabinet_600',
    parts: [
      { shape: 'box', size: [0.60, 0.48, 0.36], position: [0, 0.24, 0], color: '#b08d5e', roughness: 0.5, part: 'dressing-cabinet-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.60, 0.02, 0.40], position: [0, 0.49, 0], color: '#a47c52', roughness: 0.45, part: 'dressing-cabinet-top', materialRole: 'countertop' },
      // 抽屉面/缝/拉手全部收在台面 0.40m declared 深度内（局部 +z ≤ 0.20）：木作柜身 0.36 深、面板贴其前脸，
      // 拉手外沿正好 0.20，rotation 270 后柜体西缘 x=3.7604 与声明 AABB 一致，不越界压床（penetration 零容忍）。
      { shape: 'box', size: [0.56, 0.12, 0.018], position: [0, 0.13, 0.181], color: '#a98258', roughness: 0.45, part: 'dressing-drawer-front-1', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.56, 0.12, 0.018], position: [0, 0.265, 0.181], color: '#a98258', roughness: 0.45, part: 'dressing-drawer-front-2', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.56, 0.12, 0.018], position: [0, 0.40, 0.181], color: '#a98258', roughness: 0.45, part: 'dressing-drawer-front-3', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.012, 0.39, 0.012], position: [-0.19, 0.265, 0.190], color: '#7b5d3f', roughness: 0.5, part: 'dressing-drawer-seam-l', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.39, 0.012], position: [0.19, 0.265, 0.190], color: '#7b5d3f', roughness: 0.5, part: 'dressing-drawer-seam-r', materialRole: 'door_seam' },
      { shape: 'box', size: [0.09, 0.016, 0.014], position: [0, 0.13, 0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'dressing-drawer-pull-1', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.016, 0.014], position: [0, 0.265, 0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'dressing-drawer-pull-2', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.016, 0.014], position: [0, 0.40, 0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'dressing-drawer-pull-3', materialRole: 'hardware' },
      // 墓碑（2026-12-13 删除整件）：dressing-cabinet-back-riser（600×205×20，局部 −z，y 0.500–0.705
      // 顶住台面底）随台面改 750 长北挑 150 + Ø70 圆柱承托作废；柜顶露出、不托台面。不是放宽碰撞，
      // 是把承托职责移到梳妆台面的圆柱，柜模型 max y 从 0.705 回到 0.500。
    ],
  },
  {
    // R5 独立连接收纳段：declared 700W×400D 与真实 mesh 同口径；不承担 DEC-045/HVAC/地插固定责任，检修边界仍 site_pending。
    type: 'master_dressing_connection_storage',
    parts: [
      { shape: 'box', size: [0.70, 0.82, 0.40], position: [0, 0.41, 0], color: '#c2b3a2', roughness: 0.58, part: 'connection-storage-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.66, 0.025, 0.36], position: [0, 0.43, -0.02], color: '#d0c1ae', roughness: 0.52, part: 'connection-storage-door', materialRole: 'door_front' },
      { shape: 'box', size: [0.62, 0.025, 0.34], position: [0, 0.12, 0], color: '#9a8772', roughness: 0.65, part: 'connection-storage-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.64, 0.025, 0.34], position: [0, 0.70, 0], color: '#cdb89d', roughness: 0.5, part: 'connection-storage-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [0.07, 0.018, 0.014], position: [0, 0.43, -0.193], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'connection-storage-handle', materialRole: 'hardware' },
    ],
  },
  // DEC-045：主卫东墙收纳拆成四个独立 furnishing object；每个 recipe 的局部原点都是自身包围盒中心。
  // local x 是沿墙宽度、local y 是世界竖向高度、local z 是进深；rotation=270 后 local x 沿世界 z，local z 正向朝 west。
  // 柜体与两块板共享墙面中心 z=3.61，以 y 形成紧凑的柜体—板件层次；PVC 包边独立沿冷凝管路线定位。
  {
    type: 'mb_vanity_base_cabinet',
    parts: [
      // Total depth is 565mm, matching the two floating boards.  The local
      // +z face is the west/front face after rotation=270; keep every front
      // detail flush with that new 282.5mm half-depth.
      { shape: 'box', size: [1.38, 0.62, 0.565], position: [0, 0.31, 0], color: '#c9c1b5', roughness: 0.5, part: 'base-cabinet', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.30, 0.025, 0.025], position: [0, 0.03, 0.2700], color: '#8f877d', roughness: 0.7, part: 'base-plinth', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.30, 0.025, 0.018], position: [0, 0.32, 0.2735], color: '#e7e0d6', roughness: 0.45, part: 'base-front-reveal', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.42, 0.018], position: [0, 0.34, 0.2735], color: '#8f877d', roughness: 0.7, part: 'base-door-seam', materialRole: 'door_seam' },
    ],
  },
  {
    type: 'mb_vanity_lower_board',
    parts: [
      { shape: 'box', size: [0.90, 0.07, 0.565], position: [0, 1.00, 0], color: '#c9b29a', roughness: 0.45, part: 'lower-board', materialRole: 'shelf' },
    ],
  },
  {
    type: 'mb_vanity_main_board',
    parts: [
      { shape: 'box', size: [0.90, 0.07, 0.565], position: [0, 1.55, 0], color: '#c9b29a', roughness: 0.45, part: 'main-board', materialRole: 'shelf' },
    ],
  },
  {
    // 2026-11-13 issue #116（业主裁定，supersede DEC-045）：悬浮板位改通顶定制柜。
    // 2026-11-27 干湿分离放弃后移入主卫、收窄：宽 0.90（沿墙）× 深 0.565 × 柜身 2.48m，
    // 柜顶留 20mm 顶缝至 2.50m 铝扣板吊顶完成面（收口条封，通顶）；原 0.30m 固定顶封作废。
    // 参数化：尺寸与 config/house.yaml 的 mb.full_height_cabinet 条目同口径——现场改参数时本配方同步改数。
    // local x 是沿墙宽度、local y 是世界竖向高度、local z 是进深；rotation=270 后 local x 沿世界 z，local z 正向朝 west（柜门面）。
    // 两扇平开门 × 约 0.43m（2.10m 以下主门 + 2.10–2.48m 顶柜分门），0.90m 柜两扇是常规做法。
    type: 'mb_full_height_cabinet',
    parts: [
      { shape: 'box', size: [0.90, 2.48, 0.565], position: [0, 1.24, 0], color: '#c9c1b5', roughness: 0.5, part: 'full-height-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.82, 0.08, 0.025], position: [0, 0.04, 0.27], color: '#8f877d', roughness: 0.7, part: 'full-height-plinth', materialRole: 'cabinet_body' },
      ...([-0.225, 0.225].map((x) => ({ shape: 'box' as const, size: [0.43, 2.08, 0.018] as [number, number, number], position: [x, 1.05, 0.2735] as [number, number, number], color: '#e7e0d6', roughness: 0.45, part: 'full-height-door-lower', materialRole: 'door_front' }))),
      ...([-0.225, 0.225].map((x) => ({ shape: 'box' as const, size: [0.43, 0.36, 0.018] as [number, number, number], position: [x, 2.29, 0.2735] as [number, number, number], color: '#e7e0d6', roughness: 0.45, part: 'full-height-door-upper', materialRole: 'door_front' }))),
      { shape: 'box', size: [0.012, 2.08, 0.018], position: [0, 1.05, 0.2735], color: '#8f877d', roughness: 0.7, part: 'full-height-door-seam', materialRole: 'door_seam' },
    ],
  },
  // ── 主卫冷凝水遮蔽链（issue #98 PR-10）────────────────────────────────────
  // 三件原先在这里写死零件长度（outlet 0.40/0.48、entry 1.175、chase 0.425/0.32/0.20/0.60/0.30/2.55），
  // 与 house.yaml 的绝对 x/z、MEP via 点各写一份接口坐标：挪衣柜或改穿墙点后三处静默漂移。
  // 现改为按 shared/condensate-chain.ts 解出的链几何布件（见文件末 buildCondensate* 三个
  // 构建函数）——零件位置全部由锚点算出，配方里不再残留任何链段长度常量，
  // FIXTURE_RECIPES 也不再登记这三个 type（buildFixture 对它们返回 null）。
  {
    type: 'mb_vanity_pvc_box',
    parts: [
      // The pipe stays 40mm clear of the w_mbath_east west finish (x=2.54),
      // while the white trim terminates at that finish and remains visible in normal mode.
      { shape: 'box', size: [1.20, 0.08, 0.08], position: [0, 2.65, 0], color: '#f5f5f5', roughness: 0.9, part: 'condensate-wall-trim', materialRole: 'hvac_coordination_cover', inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 },
      { shape: 'cylinder', size: [0.0125, 1.20, 0.0125], position: [0, 2.65, 0], rotation: [0, 0, Math.PI / 2], color: '#06b6d4', roughness: 0.45, part: 'condensate-pipe-wall-run', materialRole: 'hvac_coordination_cover', inspectionLayer: 'pipe-chase', inspectionVisibleOnly: true },
    ],
  },
  {
    // DEC-023：置物架（开架，低摩擦收纳；两侧板+背板+4 层横板）
    type: 'shelf',
    parts: [
      { shape: 'box', size: [0.04, 2.0, 0.4], position: [-0.38, 1.0, 0], color: '#8B7355' },
      { shape: 'box', size: [0.04, 2.0, 0.4], position: [0.38, 1.0, 0], color: '#8B7355' },
      { shape: 'box', size: [0.8, 2.0, 0.02], position: [0, 1.0, -0.19], color: '#7d6647' },
      { shape: 'box', size: [0.72, 0.03, 0.36], position: [0, 0.3, 0], color: '#8B7355' },
      { shape: 'box', size: [0.72, 0.03, 0.36], position: [0, 0.8, 0], color: '#8B7355' },
      { shape: 'box', size: [0.72, 0.03, 0.36], position: [0, 1.3, 0], color: '#8B7355' },
      { shape: 'box', size: [0.72, 0.03, 0.36], position: [0, 1.8, 0], color: '#8B7355' },
    ],
  },
  {
    // 2026-09-02 初版（迭代 mb-washbasin-curtain-20260901，假定玻璃通高，待量房终核）：
    // 收宽 1.10→1.05（西让 5cm 百叶升降缝、东留 5cm 门套缝），盆/龙头/镜对柜体居中。
    // 2026-09-01 主卫外纯洗手柜：取消梳妆膝位与椅子，东侧完整封闭抽屉收纳。
    // 2026-12-04 迭代 mbath-vanity-extend-south：柜长 1.05→1.50m 南端顶南墙（删南墙半高柜腾位）；
    // 盆/龙头装配点从柜中心移到局部 x=-0.35（rotation 270 下局部 -x = 世界北，即盆偏北 0.35m），
    // 避让主卫门 d_mbath 内开（合页东）扫掠扇形 x[1.16,1.95]×z[1.81,2.60] 与盆前站位冲突。
    // 局部 -z 为靠墙侧，front 朝 +z。
    // 2026-12-16 洗手台离墙整改：柜/台面进深 0.50→0.52 + 柜背离墙影缝 0.03（wall_clearance，
    // 总投影 0.55）；盆 0.46×0.32→0.46×0.36、盆心局部 z 0→+0.02（距墙完成面 0.31，盆后
    // 放物带 0.10、盆前台面边 0.06）；壁挂龙头出水臂自墙面（局部 z=-0.29）伸到落点
    // z=-0.04（盆心偏后 1/3，距墙 0.25），不再只有贴墙立柱。台面后沿影缝由可拆挡水
    // 盖板封水 + 后沿 15mm 挡水翻边，缝内不灌死胶（检修/防潮通风）。
    type: 'mb_washbasin_cabinet',
    parts: [
      // 2026-12-20 实测A=1.40修正：柜长1.50→1.40（北段1.00→0.90、南段保0.50），
      // 深胡桃悬空柜底离地0.30、柜体y[0.30,0.85]，北段双抽+南段深柜；
      // 台面1400×560、y[0.85,0.87]暖白，北端z1.15顶包管南侧面、南端顶南墙：
      // 业主2026-12-20定版1.40顶死填满、无影缝开口（1380退20mm影缝口径作废）；
      // 模型零缝为设计意图，下单按净距复核、交界打胶收口、余量柜商深化。
      // 单盆偏北局部x=-0.25（北段中心，世界盆心z=1.60、
      // 距包管全高段南侧面z1.15为0.45），一体盆内凹示意；哑黑台面龙头在盆后。
      // 局部-z靠墙、+z朝西入房，rotation270后局部-x=世界北。包络x[-0.70,0.70]。
      { shape: 'box', size: [0.90, 0.55, 0.50], position: [-0.25, 0.575, -0.02], color: '#5d3f2a', roughness: 0.5, part: 'north-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.86, 0.24, 0.02], position: [-0.25, 0.71, 0.24], color: '#6b4a32', roughness: 0.45, part: 'north-drawer-upper', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.86, 0.26, 0.02], position: [-0.25, 0.45, 0.24], color: '#6b4a32', roughness: 0.45, part: 'north-drawer-lower', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.50, 0.55, 0.50], position: [0.45, 0.575, -0.02], color: '#5d3f2a', roughness: 0.5, part: 'south-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.46, 0.51, 0.02], position: [0.45, 0.575, 0.24], color: '#6b4a32', roughness: 0.45, part: 'south-door', materialRole: 'door_front' },
      { shape: 'box', size: [1.40, 0.02, 0.56], position: [0, 0.86, 0], color: '#f2ede2', roughness: 0.3, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.60, 0.015, 0.40], position: [-0.25, 0.872, 0.03], color: '#d9d4c8', roughness: 0.35, part: 'basin-recess', materialRole: 'ceramic' },
      { shape: 'box', size: [0.50, 0.02, 0.30], position: [-0.25, 0.862, 0.03], color: '#ffffff', roughness: 0.3, part: 'basin', materialRole: 'ceramic' },
      { shape: 'cylinder', size: [0.022, 0.24, 0.022], position: [-0.25, 0.99, -0.20], color: '#2b2b2e', metalness: 0.4, roughness: 0.45, part: 'faucet', materialRole: 'hardware' },
      { shape: 'box', size: [0.035, 0.03, 0.20], position: [-0.25, 1.10, -0.11], color: '#2b2b2e', metalness: 0.4, roughness: 0.45, part: 'faucet-spout-arm', materialRole: 'hardware' },
      { shape: 'box', size: [0.035, 0.06, 0.035], position: [-0.25, 1.07, -0.02], color: '#2b2b2e', metalness: 0.4, roughness: 0.45, part: 'faucet-nozzle', materialRole: 'hardware' },
      { shape: 'box', size: [0.34, 0.02, 0.22], position: [0.43, 0.88, 0.02], color: '#8a6a4a', roughness: 0.6, part: 'counter-tray', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.035, 0.16, 0.035], position: [0.37, 0.97, 0.0], color: '#e8e1d6', roughness: 0.5, part: 'tray-bottle-1', materialRole: 'ceramic' },
      { shape: 'cylinder', size: [0.03, 0.12, 0.03], position: [0.49, 0.95, 0.05], color: '#c9b8a3', roughness: 0.5, part: 'tray-bottle-2', materialRole: 'ceramic' },
    ],
  },

  {
    // 2026-12-13 业主定稿（方向/概念；坐标由本任务书给定）：梳妆台面 750W×400D×750H，
    // 墙锚 w_mb_east / west / rotation 270（局部 +z 正面/座位侧朝西、局部 −z 背朝东墙、局部 +x 端朝南）。
    // 局部 x 为 0.75m 长边、局部 z 为 0.40m 深度；台面 0.75×0.40（y 0.705–0.750），北挑 150 盖住柜体南端。
    // 承托：一根 Ø70 圆柱（半径 0.035）落地，局部 x=−0.19（世界 z 8.665），从地面到台面底 0.705，
    // part=dressing-column；南端两腿（半径 0.055）局部 x=+0.32（世界 z 9.175）、z=±0.145，0–0.705。
    // 薄抽屉 [0.50,0.09,0.34] @ [0.075,0.65,0.015]（局部 x −0.175..0.325，避圆柱局部 x −0.19）。
    // 台面 LED 圆镜 Ø0.45 + 灯环 + 镜座整体在局部 x=+0.075（世界 z 8.93）：rotation 270 后局部 −z 转朝东墙；
    // 镜底 y=0.83 嵌入座顶 0.835 5mm 不悬空；圆镜与灯环 48 段（默认 12 段实拍是一眼可见的十二边形）。
    // 模型包围盒 min[−0.375,0,−0.2] / max[0.375,1.292,0.2] / size[0.75,1.292,0.4]，与声明尺寸逐毫米相等。
    // 沿革：12-12 坐东朝西 1.20W 桌（北端无腿、靠墙背板托台面、镜组 x=+0.30；包围盒 ±0.6）作废——
    // 12-13 去背板、台面改 750 长北挑 150 + Ø70 圆柱承托（config/anti-penetration.yaml 的
    // dressing_cabinet_top_overhang stacked 豁免）；收纳凳（dressing_stool）独立物件锚桌下开放端。
    type: 'master_dressing_table',
    parts: [
      { shape: 'box', size: [0.75, 0.045, 0.40], position: [0, 0.7275, 0], color: '#b08d5e', roughness: 0.42, part: 'rounded-top', materialRole: 'countertop' },
      { shape: 'cylinder', size: [0.035, 0.705, 0.035], position: [-0.19, 0.3525, 0], color: '#7b5d3f', roughness: 0.5, part: 'dressing-column', materialRole: 'cabinet_body' },
      { shape: 'cylinder', size: [0.055, 0.705, 0.055], position: [0.32, 0.3525, -0.145], color: '#7b5d3f', roughness: 0.5, part: 'leg-south-rear', materialRole: 'cabinet_body' },
      { shape: 'cylinder', size: [0.055, 0.705, 0.055], position: [0.32, 0.3525, 0.145], color: '#7b5d3f', roughness: 0.5, part: 'leg-south-front', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.50, 0.09, 0.34], position: [0.075, 0.65, 0.015], color: '#a47c52', roughness: 0.42, part: 'thin-drawer', materialRole: 'drawer_front' },
      // LED 灯环：Ø0.474、厚 14mm，紧贴镜片背面（镜片 z[-0.141,-0.119]，灯环 z[-0.155,-0.141]），在桌深 ±0.20 之内。
      // 圆镜与灯环用 48 段（默认 12 段在实拍里是一眼可见的十二边形）。
      { shape: 'cylinder', size: [0.237, 0.014, 0.237], position: [0.075, 1.055, -0.148], rotation: [Math.PI / 2, 0, 0], segments: 48, color: '#fff4e2', emissive: '#ffe6c4', emissiveIntensity: 1.4, roughness: 0.6, part: 'led-halo', materialRole: 'lighting_fixture' },
      { shape: 'cylinder', size: [0.225, 0.022, 0.225], position: [0.075, 1.055, -0.13], rotation: [Math.PI / 2, 0, 0], segments: 48, color: '#bcd2d8', roughness: 0.1, metalness: 0.55, part: 'led-round-mirror', materialRole: 'mirror' },
      // 镜座：台面 0.75 升到 0.835，镜底 0.83 嵌入座顶 5mm，不悬空。
      { shape: 'box', size: [0.18, 0.085, 0.10], position: [0.075, 0.7925, -0.13], color: '#7b5d3f', roughness: 0.5, part: 'mirror-stand', materialRole: 'cabinet_body' },
    ],
  },
  {
    type: 'dressing_stool',
    parts: [
      { shape: 'box', size: [0.42, 0.07, 0.40], position: [0, 0.415, 0], color: '#d8c7b8', roughness: 0.8, part: 'seat', materialRole: 'upholstery' },
      { shape: 'box', size: [0.035, 0.38, 0.035], position: [-0.17, 0.19, -0.16], color: '#7b5d3f', roughness: 0.5, part: 'leg-1', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.035, 0.38, 0.035], position: [0.17, 0.19, -0.16], color: '#7b5d3f', roughness: 0.5, part: 'leg-2', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.035, 0.38, 0.035], position: [-0.17, 0.19, 0.16], color: '#7b5d3f', roughness: 0.5, part: 'leg-3', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.035, 0.38, 0.035], position: [0.17, 0.19, 0.16], color: '#7b5d3f', roughness: 0.5, part: 'leg-4', materialRole: 'cabinet_body' },
    ],
  },
  {
    // 2026-09-04 R1 主卧南侧窗带轻中古矮柜（候选未冻结）：1400W×480D×850H，六抽屉、细腿，木色与 master_dressing_table 同族。
    // 局部 x 为 1.40m 长边，局部 z 为 0.48m 进深，局部 +z 为正面（抽屉侧）；
    // house.yaml rotation=180 后正面转朝北（世界 -z）对着房间，背面贴南侧窗带下墙（柜高 0.85 < sill 2.07 不挡窗）。
    type: 'master_hot_season_low_dresser',
    parts: [
      { shape: 'cylinder', size: [0.02, 0.20, 0.02], position: [-0.62, 0.10, -0.17], color: '#7b5d3f', roughness: 0.5, part: 'leg-nw', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.02, 0.20, 0.02], position: [0.62, 0.10, -0.17], color: '#7b5d3f', roughness: 0.5, part: 'leg-ne', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.02, 0.20, 0.02], position: [-0.62, 0.10, 0.17], color: '#7b5d3f', roughness: 0.5, part: 'leg-sw', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.02, 0.20, 0.02], position: [0.62, 0.10, 0.17], color: '#7b5d3f', roughness: 0.5, part: 'leg-se', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [1.36, 0.60, 0.44], position: [0, 0.50, 0], color: '#b08d5e', roughness: 0.45, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.40, 0.04, 0.48], position: [0, 0.83, 0], color: '#a47c52', roughness: 0.42, part: 'top-panel', materialRole: 'countertop' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [-0.44, 0.365, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-1', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [0, 0.365, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-2', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [0.44, 0.365, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-3', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [-0.44, 0.635, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-4', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [0, 0.635, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-5', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.42, 0.26, 0.018], position: [0.44, 0.635, 0.229], color: '#a98258', roughness: 0.45, part: 'drawer-front-6', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.012, 0.56, 0.012], position: [-0.22, 0.50, 0.241], color: '#7b5d3f', roughness: 0.5, part: 'drawer-seam-v1', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.56, 0.012], position: [0.22, 0.50, 0.241], color: '#7b5d3f', roughness: 0.5, part: 'drawer-seam-v2', materialRole: 'door_seam' },
      { shape: 'box', size: [1.32, 0.012, 0.012], position: [0, 0.50, 0.241], color: '#7b5d3f', roughness: 0.5, part: 'drawer-seam-h', materialRole: 'door_seam' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [-0.44, 0.46, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-1', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [0, 0.46, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-2', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [0.44, 0.46, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-3', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [-0.44, 0.73, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-4', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [0, 0.73, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-5', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.018, 0.014], position: [0.44, 0.73, 0.247], color: '#503e2e', metalness: 0.5, roughness: 0.4, part: 'drawer-handle-6', materialRole: 'hardware' },
    ],
  },
  {
    // 毛巾架局部 x 为沿墙长轴 0.45m，局部 z 为凸出厚度 0.06m；rotation=90 后贴南北向墙。
    // 杆与毛巾都以局部原点为中心，Box3 包络须与 FURNITURE_DIMS 的 0.45×0.06 完全一致。
    type: 'towel_set',
    parts: [
      { shape: 'box', size: [0.45, 0.03, 0.03], position: [0, 1.25, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2, part: 'towel-bar', materialRole: 'hardware' },
      { shape: 'box', size: [0.28, 0.45, 0.06], position: [0, 1.05, 0], color: '#e8e1d6', roughness: 0.9, part: 'towel', materialRole: 'fabric' },
    ],
  },
  {
    // 2026-12-10 半去客厅化：3.2m 蓝灰直排改 2.65m 米白布面细扶手低靠背直排（靠垫顶 0.75m，70–75cm 目标上限），贵妃取消；
    // 底座 2.57×0.95m、三张 0.83m 坐垫（缝 0.02m）、扶手瘦到 0.12m、米白加暖；2026-12-10 客厅再设计：
    // 加陶土色毯（南端）+ 姜黄抱枕 + 米白抱枕（北端），按软装方案配色，不新增家具 id。结构 16 件。
    type: 'sofa_3seat',
    parts: [
      { shape: 'rounded_box', size: [2.57, 0.20, 0.95], cornerRadius: 0.035, position: [0, 0.20, 0], color: '#ece1cd', part: 'base-frame', materialRole: 'upholstery' },
      ...[-0.85, 0, 0.85].map((x, index) => ({ shape: 'rounded_box' as const, size: [0.83, 0.22, 0.77] as [number, number, number], cornerRadius: 0.055, position: [x, 0.40, 0.05] as [number, number, number], color: '#ece1cd', part: `seat-cushion-${index + 1}`, materialRole: 'upholstery' })),
      ...[-0.85, 0, 0.85].map((x, index) => ({ shape: 'rounded_box' as const, size: [0.83, 0.44, 0.18] as [number, number, number], cornerRadius: 0.045, position: [x, 0.53, -0.385] as [number, number, number], color: '#e2d7c4', part: `back-cushion-${index + 1}`, materialRole: 'upholstery' })),
      { shape: 'rounded_box', size: [0.12, 0.46, 0.95], cornerRadius: 0.06, position: [-1.27, 0.40, 0], color: '#e2d7c4', part: 'arm-left', materialRole: 'upholstery' },
      { shape: 'rounded_box', size: [0.12, 0.46, 0.95], cornerRadius: 0.06, position: [1.27, 0.40, 0], color: '#e2d7c4', part: 'arm-right', materialRole: 'upholstery' },
      ...[-1.10, 1.10].flatMap((x) => [-0.33, 0.33].map((z, index) => ({ shape: 'frustum' as const, size: [0.013, 0.12, 0.020] as [number, number, number], position: [x, 0.06, z] as [number, number, number], color: '#444444', metalness: 0.8, roughness: 0.4, part: `leg-${x < 0 ? 'left' : 'right'}-${index + 1}`, materialRole: 'hardware' }))),
      // 陶土色毯：南端（局部 +x）坐垫上，平铺不垂地；姜黄抱枕在外、米白抱枕在内，倚北端靠垫。
      // 2026-12-11 roam3 评审软装：抱枕改扁方枕 45×45cm 各一（姜黄一只、米白一只，立着靠两端扶手），
      // 另留一只圆柱枕（中部横放、靠背垫）；只改外形色块，不做缝线、毯子垂角等写实细节。
      { shape: 'rounded_box', size: [0.80, 0.03, 0.68], cornerRadius: 0.015, position: [0.85, 0.525, 0.03], color: '#b06a4a', part: 'throw-terracotta', materialRole: 'fabric' },
      { shape: 'rounded_box', size: [0.45, 0.45, 0.15], cornerRadius: 0.05, position: [-0.95, 0.72, -0.24], rotation: [-0.18, 0, 0.06], color: '#c98f3d', part: 'cushion-ochre', materialRole: 'upholstery' },
      { shape: 'rounded_box', size: [0.45, 0.45, 0.15], cornerRadius: 0.05, position: [0.95, 0.72, -0.24], rotation: [-0.18, 0, -0.06], color: '#f0e8d8', part: 'cushion-cream', materialRole: 'upholstery' },
      { shape: 'cylinder', size: [0.09, 0.42, 0.09], position: [0, 0.60, -0.28], rotation: [0, 0, Math.PI / 2], color: '#e2d7c4', part: 'cushion-cylinder', materialRole: 'upholstery' },
    ],
  },
  {
    type: 'dining_table',
    parts: [
      { shape: 'box', size: [1.4, 0.04, 0.8], position: [0, 0.75, 0], color: '#A0846B' },
      { shape: 'box', size: [0.04, 0.73, 0.04], position: [-0.6, 0.365, -0.3], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.04, 0.73, 0.04], position: [0.6, 0.365, -0.3], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.04, 0.73, 0.04], position: [-0.6, 0.365, 0.3], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.04, 0.73, 0.04], position: [0.6, 0.365, 0.3], color: '#444444', metalness: 0.8, roughness: 0.4 },
    ],
  },
  {
    // 2026-12-02 抖家图圆桌：Ø1.20m，单柱底座；与旧长方形 dining_table 同色木面。
    type: 'dining_table_round',
    parts: [
      { shape: 'lathe', size: [1.20, 0.04, 1.20], profile: [[0, 0], [0.5975, 0], [0.60, 0.0025], [0.60, 0.0375], [0.5975, 0.04], [0, 0.04]], position: [0, 0.75, 0], color: '#A0846B', part: 'tabletop', materialRole: 'countertop' },
      { shape: 'frustum', size: [0.57, 0.012, 0.58], position: [0, 0.728, 0], color: '#A0846B', roughness: 0.55, part: 'tabletop-transition', materialRole: 'countertop' },
      { shape: 'frustum', size: [0.035, 0.722, 0.0225], position: [0, 0.361, 0], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'center-column', materialRole: 'fixture_metal' },
      { shape: 'frustum', size: [0.30, 0.03, 0.32], position: [0, 0.015, 0], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'base', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-02 抖家图岛台：1.64×0.60m，高 0.90m；奶油白柜体 + 深色木/石材台面（与餐边柜木台面协调）。
    type: 'kitchen_island',
    parts: [
      { shape: 'box', size: [1.6, 0.86, 0.56], position: [0, 0.43, 0], color: '#E8E0D4' },
      { shape: 'box', size: [1.64, 0.04, 0.6], position: [0, 0.88, 0], color: '#3a2f26' },
    ],
  },
  {
    // 2026-12-04 早餐吧台无背高吧凳：Ø0.34m、座面 0.66m，配方形脚踏；
    // 与 0.91m 台面形成约 0.25m 座面差，短时早餐使用。
    type: 'stool_round',
    parts: [
      { shape: 'lathe', size: [0.34, 0.05, 0.34], profile: [[0, 0], [0.155, 0], [0.17, 0.008], [0.17, 0.042], [0.155, 0.05], [0, 0.05]], position: [0, 0.635, 0], color: '#e8e0d4', part: 'seat', materialRole: 'upholstery' },
      { shape: 'frustum', size: [0.015, 0.61, 0.011], position: [0, 0.305, 0], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'stem', materialRole: 'fixture_metal' },
      { shape: 'frustum', size: [0.14, 0.02, 0.15], position: [0, 0.01, 0], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'base', materialRole: 'fixture_metal' },
      { shape: 'tube', size: [0.232, 0.012, 0.232], points: Array.from({ length: 12 }, (_, index) => [Math.cos(index / 12 * Math.PI * 2) * 0.11, 0, Math.sin(index / 12 * Math.PI * 2) * 0.11] as [number, number, number]), radius: 0.006, closed: true, segments: 48, position: [0, 0.22, 0], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'footrest-ring', materialRole: 'hardware' },
    ],
  },
  {
    type: 'dining_chair',
    parts: [
      { shape: 'rounded_box', size: [0.45, 0.08, 0.45], cornerRadius: 0.0336, position: [0, 0.45, 0], color: '#d8cbb8', roughness: 0.9, part: 'seat', materialRole: 'upholstery' },
      { shape: 'rounded_box', size: [0.45, 0.40, 0.06], cornerRadius: 0.025, position: [0, 0.65, -0.19], color: '#cbb99f', roughness: 0.9, part: 'back', materialRole: 'upholstery' },
      { shape: 'frustum', size: [0.010, 0.43, 0.015], position: [-0.19, 0.215, -0.19], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-back-left', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.010, 0.43, 0.015], position: [0.19, 0.215, -0.19], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-back-right', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.010, 0.43, 0.015], position: [-0.19, 0.215, 0.19], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-front-left', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.010, 0.43, 0.015], position: [0.19, 0.215, 0.19], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-front-right', materialRole: 'hardware' },
    ],
  },
  {
    type: 'tv_stand',
    parts: [
      { shape: 'box', size: [1.8, 0.4, 0.4], position: [0, 0.2, 0], color: '#5A4A3A' },
    ],
  },
  {
    type: 'desk',
    parts: [
      { shape: 'box', size: [1.2, 0.03, 0.6], position: [0, 0.75, 0], color: '#A0846B' },
      { shape: 'box', size: [0.03, 0.735, 0.03], position: [-0.5, 0.368, -0.25], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.03, 0.735, 0.03], position: [0.5, 0.368, -0.25], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.03, 0.735, 0.03], position: [-0.5, 0.368, 0.25], color: '#444444', metalness: 0.8, roughness: 0.4 },
      { shape: 'box', size: [0.03, 0.735, 0.03], position: [0.5, 0.368, 0.25], color: '#444444', metalness: 0.8, roughness: 0.4 },
    ],
  },
  {
    // 开放式书架：北墙书墙使用，正面朝 +z；保留 0.8×1.8×0.3m 外轮廓。
    type: 'bookshelf',
    parts: [
      { shape: 'box', size: [0.04, 1.8, 0.3], position: [-0.38, 0.9, 0], color: '#8B7355', part: 'side-left', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.04, 1.8, 0.3], position: [0.38, 0.9, 0], color: '#8B7355', part: 'side-right', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.72, 1.72, 0.02], position: [0, 0.90, -0.14], color: '#7d6647', part: 'back-panel', materialRole: 'back_panel' },
      { shape: 'box', size: [0.72, 0.04, 0.26], position: [0, 0.02, 0], color: '#8B7355', part: 'bottom-panel', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.72, 0.04, 0.26], position: [0, 1.78, 0], color: '#8B7355', part: 'top-panel', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.72, 0.03, 0.26], position: [0, 0.42, 0], color: '#a48763', part: 'shelf-01', materialRole: 'shelf' },
      { shape: 'box', size: [0.72, 0.03, 0.26], position: [0, 0.82, 0], color: '#a48763', part: 'shelf-02', materialRole: 'shelf' },
      { shape: 'box', size: [0.72, 0.03, 0.26], position: [0, 1.22, 0], color: '#a48763', part: 'shelf-03', materialRole: 'shelf' },
      { shape: 'box', size: [0.72, 0.03, 0.26], position: [0, 1.62, 0], color: '#a48763', part: 'shelf-04', materialRole: 'shelf' },
    ],
  },
  {
    type: 'chair',
    parts: [
      { shape: 'box', size: [0.5, 0.44, 0.5], position: [0, 0.22, 0], color: '#888888' },
      { shape: 'box', size: [0.5, 0.4, 0.04], position: [0, 0.62, -0.23], color: '#666666' },
    ],
  },
  {
    type: 'fridge',
    parts: [
      // Keep the existing 0.833 × 0.600 × 1.910m trial envelope. The user image
      // supplies a French-door visual reference, not a confirmed replacement SKU.
      // The 0.827m case core plus 3mm side skins retains the declared exterior width.
      { shape: 'box', size: [0.827, 1.910, 0.596], position: [0, 0.955, 0.002], color: '#dedfdd', metalness: 0.08, roughness: 0.55, part: 'fridge-case-core', materialRole: 'appliance_case' },
      // Inset side skins and a dark backing plane create restrained shadow gaps
      // without extending the declared body envelope.
      { shape: 'box', size: [0.006, 1.820, 0.540], position: [-0.4135, 0.955, 0], color: '#d9dbd9', metalness: 0.04, roughness: 0.54, part: 'fridge-side-skin-south', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.006, 1.820, 0.540], position: [0.4135, 0.955, 0], color: '#d9dbd9', metalness: 0.04, roughness: 0.54, part: 'fridge-side-skin-north', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.803, 1.800, 0.002], position: [0, 0.955, -0.296], color: '#3b3d3e', metalness: 0.08, roughness: 0.52, part: 'fridge-front-shadow-back', materialRole: 'appliance_case' },
      // Four closed faces: paired upper doors and two full-width lower drawers.
      // Narrow dark gaps stand in for recessed pulls; no projecting handles are modeled.
      { shape: 'box', size: [0.3905, 1.080, 0.002], position: [-0.19825, 1.315, -0.299], color: '#f4f3ef', metalness: 0.02, roughness: 0.48, part: 'fridge-upper-door-left', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.3905, 1.080, 0.002], position: [0.19825, 1.315, -0.299], color: '#f4f3ef', metalness: 0.02, roughness: 0.48, part: 'fridge-upper-door-right', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.787, 0.352, 0.002], position: [0, 0.591, -0.299], color: '#f2f1ed', metalness: 0.02, roughness: 0.49, part: 'fridge-lower-drawer-upper', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.787, 0.352, 0.002], position: [0, 0.231, -0.299], color: '#f2f1ed', metalness: 0.02, roughness: 0.49, part: 'fridge-lower-drawer-lower', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.803, 0.055, 0.014], position: [0, 0.0275, -0.292], color: '#36383a', metalness: 0.08, roughness: 0.55, part: 'fridge-base-shadow-plinth', materialRole: 'appliance_case' },
    ],
  },
  {
    // De'Longhi EM450 counter model: overall envelope 220W×285D×305H mm from
    // the user's China-market listing. It is moved to the dining waterbar
    // countertop (top y=0.85m); offset the existing 0.89m appliance geometry
    // by 40mm and keep the controls toward local +z.
    type: 'coffee_machine_em450',
    offsetY: 0.01,
    parts: [
      // Four small feet and the lower drip tray establish the appliance base.
      { shape: 'box', size: [0.010, 0.008, 0.012], position: [-0.083, 0.894, -0.105], color: '#45494b', metalness: 0.45, roughness: 0.45, part: 'espresso-foot-back-left', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.010, 0.008, 0.012], position: [0.083, 0.894, -0.105], color: '#45494b', metalness: 0.45, roughness: 0.45, part: 'espresso-foot-back-right', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.010, 0.008, 0.012], position: [-0.083, 0.894, 0.090], color: '#45494b', metalness: 0.45, roughness: 0.45, part: 'espresso-foot-front-left', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.010, 0.008, 0.012], position: [0.083, 0.894, 0.090], color: '#45494b', metalness: 0.45, roughness: 0.45, part: 'espresso-foot-front-right', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.008, 0.220, 0.232], position: [-0.106, 1.025, -0.014], color: '#c2c4c3', metalness: 0.74, roughness: 0.32, part: 'espresso-left-side-skin', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.008, 0.220, 0.232], position: [0.106, 1.025, -0.014], color: '#c2c4c3', metalness: 0.74, roughness: 0.32, part: 'espresso-right-side-skin', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.170, 0.052, 0.015], position: [0, 0.965, -0.135], color: '#707577', metalness: 0.45, roughness: 0.42, part: 'espresso-rear-lower-service-skirt', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.190, 0.017, 0.074], position: [0, 0.916, 0.093], color: '#242729', metalness: 0.45, roughness: 0.38, part: 'espresso-drip-tray', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.184, 0.003, 0.068], position: [0, 0.926, 0.094], color: '#73797b', metalness: 0.78, roughness: 0.31, part: 'espresso-drip-grate', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.178, 0.008, 0.008], position: [0, 0.935, 0.1385], color: '#414547', metalness: 0.56, roughness: 0.34, part: 'espresso-drip-tray-front-lip', materialRole: 'appliance_case' },
      // Stainless-steel body, with a dark lower fascia and a smoked rear tank window.
      { shape: 'box', size: [0.204, 0.244, 0.235], position: [0, 1.027, -0.014], color: '#b8bbbc', metalness: 0.72, roughness: 0.34, part: 'espresso-stainless-body', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.190, 0.031, 0.006], position: [0, 0.951, 0.107], color: '#2d3032', metalness: 0.22, roughness: 0.32, part: 'espresso-lower-front-fascia', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.168, 0.178, 0.004], position: [0, 1.029, -0.133], color: '#51585a', metalness: 0.20, roughness: 0.42, part: 'espresso-rear-water-tank-window', materialRole: 'appliance_case' },
      // Cup-warming plate and two restrained chrome rails on the top.
      { shape: 'box', size: [0.190, 0.014, 0.258], position: [0, 1.166, -0.004], color: '#c7c9c8', metalness: 0.78, roughness: 0.30, part: 'espresso-cup-warmer', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.006, 0.008, 0.232], position: [-0.076, 1.181, -0.004], color: '#73797b', metalness: 0.82, roughness: 0.28, part: 'espresso-cup-rail-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.006, 0.008, 0.232], position: [0.076, 1.181, -0.004], color: '#73797b', metalness: 0.82, roughness: 0.28, part: 'espresso-cup-rail-right', materialRole: 'hardware' },
      // Front control fascia: pressure gauge, four small buttons, and one selector knob.
      { shape: 'box', size: [0.190, 0.076, 0.006], position: [0, 1.108, 0.107], color: '#303436', metalness: 0.30, roughness: 0.35, part: 'espresso-control-panel', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.020, 0.006, 0.020], position: [-0.053, 1.114, 0.113], rotation: [Math.PI / 2, 0, 0], color: '#25282a', metalness: 0.55, roughness: 0.28, part: 'espresso-pressure-gauge-bezel', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.016, 0.002, 0.016], position: [-0.053, 1.114, 0.117], rotation: [Math.PI / 2, 0, 0], color: '#e5e3dc', metalness: 0.12, roughness: 0.42, part: 'espresso-pressure-gauge-face', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.0015, 0.012, 0.0015], position: [-0.050, 1.114, 0.119], rotation: [0, 0, -0.48], color: '#343638', roughness: 0.45, part: 'espresso-pressure-gauge-needle', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.0055, 0.007, 0.0055], position: [-0.008, 1.119, 0.114], rotation: [Math.PI / 2, 0, 0], color: '#d8dad8', metalness: 0.80, roughness: 0.26, part: 'espresso-button-one', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0055, 0.007, 0.0055], position: [0.018, 1.119, 0.114], rotation: [Math.PI / 2, 0, 0], color: '#d8dad8', metalness: 0.80, roughness: 0.26, part: 'espresso-button-two', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0055, 0.007, 0.0055], position: [0.044, 1.119, 0.114], rotation: [Math.PI / 2, 0, 0], color: '#d8dad8', metalness: 0.80, roughness: 0.26, part: 'espresso-button-three', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0055, 0.007, 0.0055], position: [0.070, 1.119, 0.114], rotation: [Math.PI / 2, 0, 0], color: '#d8dad8', metalness: 0.80, roughness: 0.26, part: 'espresso-button-four', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.010, 0.028, 0.010], position: [0.080, 1.181, 0.090], color: '#34383a', metalness: 0.42, roughness: 0.31, part: 'espresso-steam-selector-knob', materialRole: 'hardware' },
      // Brew group, portafilter and right-side steam wand are modeled as separate serviceable pieces.
      { shape: 'cylinder', size: [0.035, 0.027, 0.035], position: [0, 0.994, 0.112], rotation: [Math.PI / 2, 0, 0], color: '#777c7d', metalness: 0.84, roughness: 0.25, part: 'espresso-brew-group', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.022, 0.006, 0.022], position: [0, 0.994, 0.130], rotation: [Math.PI / 2, 0, 0], color: '#c7c9c8', metalness: 0.86, roughness: 0.23, part: 'espresso-portafilter-collar', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.008, 0.082, 0.008], position: [0.055, 0.993, 0.132], rotation: [0, 0, Math.PI / 2], color: '#363a3c', metalness: 0.52, roughness: 0.30, part: 'espresso-portafilter-handle', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.004, 0.016, 0.004], position: [0.095, 0.993, 0.132], rotation: [0, 0, Math.PI / 2], color: '#9b7650', metalness: 0.35, roughness: 0.52, part: 'espresso-portafilter-handle-end', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0025, 0.024, 0.0025], position: [-0.012, 0.967, 0.135], color: '#9a9d9d', metalness: 0.78, roughness: 0.25, part: 'espresso-coffee-outlet-left', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0025, 0.024, 0.0025], position: [0.012, 0.967, 0.135], color: '#9a9d9d', metalness: 0.78, roughness: 0.25, part: 'espresso-coffee-outlet-right', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.004, 0.105, 0.004], position: [0.099, 0.995, 0.060], color: '#c4c7c7', metalness: 0.88, roughness: 0.21, part: 'espresso-steam-wand', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0035, 0.035, 0.0035], position: [0.099, 1.046, 0.071], rotation: [Math.PI / 2, 0, 0], color: '#c4c7c7', metalness: 0.88, roughness: 0.21, part: 'espresso-steam-wand-joint', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.004, 0.018, 0.004], position: [0.099, 0.945, 0.060], color: '#83898a', metalness: 0.76, roughness: 0.27, part: 'espresso-steam-wand-tip', materialRole: 'hardware' },
    ],
  },
  {
    // Xiaomi Mijia Instant Hot Water Dispenser S1: 312×106×280 mm from the
    // owner's dimensioned official render (2026-10-17). V6 follows that render:
    // the dispensing bay sits on the 106 mm narrow face, so with rotationY=90°
    // the 312 mm length runs along local z (local +z faces east = bay face,
    // local -z = west rear tank end) and local ±x are the two long side panels.
    // Solid monolith body: full-height south column + north pillar carry the
    // overhanging head; the bay is recessed 30 mm between them. Dark tank-handle
    // slots sit near the rear on both side panels, the top carries a transverse
    // tank-lid seam, and the cup stage/drip tray advances to the declared front
    // envelope edge. Countertop preview only; no internal water path is implied.
    type: 'mijia_instant_dispenser_s1_preview',
    offsetY: 0.90,
    parts: [
      { shape: 'rounded_box', size: [0.104, 0.014, 0.312], cornerRadius: 0.005, position: [0, 0.007, 0], color: '#dcddda', roughness: 0.58, part: 'dispenser-base-plinth', materialRole: 'appliance_case' },
      { shape: 'rounded_box', size: [0.104, 0.208, 0.237], cornerRadius: 0.004, position: [0, 0.118, -0.0375], color: '#efefeb', roughness: 0.54, part: 'dispenser-body-rear-block', materialRole: 'appliance_case' },
      { shape: 'rounded_box', size: [0.037, 0.208, 0.042], cornerRadius: 0.005, position: [-0.0335, 0.118, 0.105], color: '#f0f0ec', roughness: 0.54, part: 'dispenser-front-column-south', materialRole: 'appliance_case' },
      { shape: 'rounded_box', size: [0.012, 0.208, 0.042], cornerRadius: 0.004, position: [0.046, 0.118, 0.105], color: '#f0f0ec', roughness: 0.54, part: 'dispenser-front-pillar-north', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.047, 0.168, 0.002], position: [0.0125, 0.108, 0.085], color: '#d4d6d2', roughness: 0.60, part: 'dispenser-bay-back-panel', materialRole: 'appliance_front' },
      { shape: 'rounded_box', size: [0.013, 0.013, 0.0015], cornerRadius: 0.003, position: [0.0125, 0.082, 0.0868], color: '#3f4446', roughness: 0.50, part: 'dispenser-bay-badge-mark', materialRole: 'appliance_front' },
      { shape: 'rounded_box', size: [0.106, 0.058, 0.282], cornerRadius: 0.014, position: [0, 0.251, -0.015], color: '#f4f4f0', roughness: 0.50, part: 'dispenser-head-full-length', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.100, 0.0008, 0.0022], position: [0, 0.2799, -0.026], color: '#d5d6d2', roughness: 0.52, part: 'dispenser-top-lid-seam', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.0075, 0.003, 0.0075], position: [0.0125, 0.2205, 0.121], color: '#cfd2d0', metalness: 0.70, roughness: 0.28, part: 'dispenser-spout-collar', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.0045, 0.022, 0.0045], position: [0.0125, 0.209, 0.121], color: '#b9bdbd', metalness: 0.80, roughness: 0.25, part: 'dispenser-spout-tube', materialRole: 'hardware' },
      { shape: 'rounded_box', size: [0.098, 0.032, 0.072], cornerRadius: 0.006, position: [0, 0.020, 0.120], color: '#dcddda', roughness: 0.56, part: 'dispenser-front-cup-stage', materialRole: 'appliance_case' },
      { shape: 'rounded_box', size: [0.094, 0.016, 0.056], cornerRadius: 0.006, position: [0, 0.052, 0.128], color: '#d8d9d5', roughness: 0.55, part: 'dispenser-drip-tray', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.086, 0.002, 0.050], position: [0, 0.061, 0.128], color: '#b9bcba', metalness: 0.18, roughness: 0.56, part: 'dispenser-tray-grate', materialRole: 'hardware' },
      ...Array.from({ length: 8 }, (_, index) => ({
        shape: 'box' as const,
        size: [0.082, 0.0015, 0.0026] as [number, number, number],
        position: [0, 0.0625, 0.106 + index * 0.006286] as [number, number, number],
        color: '#565c5c',
        metalness: 0.24,
        roughness: 0.42,
        part: `dispenser-tray-drain-slot-${index + 1}`,
        materialRole: 'hardware',
      })),
      { shape: 'rounded_box', size: [0.020, 0.002, 0.014], cornerRadius: 0.004, position: [0, 0.0625, 0.128], color: '#515657', roughness: 0.52, part: 'dispenser-tray-drain-well', materialRole: 'hardware' },
      ...([-1, 1] as const).map((side) => ({
        shape: 'capsule' as const,
        size: [0.006, 0.100, 0.002] as [number, number, number],
        position: [side * 0.052, 0.135, -0.075] as [number, number, number],
        rotation: [0, Math.PI / 2, 0] as [number, number, number],
        color: '#6d655d',
        roughness: 0.50,
        part: side === -1 ? 'dispenser-side-tank-slot-south' : 'dispenser-side-tank-slot-north',
        materialRole: 'appliance_front',
      })),
    ],
  },
  {
    // Xiaomi Mijia Smart Tea Bar Pro: 310W×315D×1155H mm from the user's SKU listing.
    // This is a floor-standing, removable appliance preview, not built-in furniture.
    // White upright body, top touch panel and two dispensing heads follow the
    // published product silhouette; no logo, glass pot or installation fittings are invented.
    type: 'mijia_tea_bar_pro',
    parts: [
      { shape: 'box', size: [0.302, 0.028, 0.304], position: [0, 0.014, 0], color: '#e8e8e4', roughness: 0.55, part: 'tea-bar-base-plinth', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.300, 1.082, 0.300], position: [0, 0.567, -0.001], color: '#f3f3ef', roughness: 0.52, part: 'tea-bar-white-tower-body', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.005, 1.045, 0.268], position: [-0.1525, 0.568, -0.004], color: '#e5e6e2', roughness: 0.56, part: 'tea-bar-left-side-skin', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.005, 1.045, 0.268], position: [0.1525, 0.568, -0.004], color: '#e5e6e2', roughness: 0.56, part: 'tea-bar-right-side-skin', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.310, 0.035, 0.315], position: [0, 1.1375, 0], color: '#f5f5f1', roughness: 0.48, part: 'tea-bar-top-cap', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.116, 0.075, 0.006], position: [0, 1.036, 0.152], color: '#24282b', metalness: 0.18, roughness: 0.28, part: 'tea-bar-touchscreen-bezel', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.098, 0.058, 0.002], position: [0, 1.037, 0.156], color: '#34404a', metalness: 0.08, roughness: 0.22, part: 'tea-bar-touchscreen', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.232, 0.012, 0.006], position: [0, 0.905, 0.152], color: '#e1e1dd', roughness: 0.60, part: 'tea-bar-outlet-panel', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.009, 0.026, 0.009], position: [-0.065, 0.866, 0.139], rotation: [Math.PI / 2, 0, 0], color: '#888d8f', metalness: 0.72, roughness: 0.32, part: 'tea-bar-water-spout', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.009, 0.026, 0.009], position: [0.065, 0.866, 0.139], rotation: [Math.PI / 2, 0, 0], color: '#888d8f', metalness: 0.72, roughness: 0.32, part: 'tea-bar-tea-spout', materialRole: 'hardware' },
      { shape: 'box', size: [0.220, 0.016, 0.078], position: [0, 0.817, 0.1165], color: '#d5d6d2', roughness: 0.48, part: 'tea-bar-cup-drip-tray', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.212, 0.003, 0.070], position: [0, 0.827, 0.1165], color: '#83898b', metalness: 0.72, roughness: 0.32, part: 'tea-bar-tray-grid', materialRole: 'hardware' },
      { shape: 'box', size: [0.250, 0.010, 0.004], position: [0, 0.355, 0.151], color: '#d9dad6', roughness: 0.60, part: 'tea-bar-lower-door-seam', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.006, 0.170, 0.003], position: [0.108, 0.275, 0.152], color: '#b6b9b7', roughness: 0.62, part: 'tea-bar-lower-door-pull', materialRole: 'hardware' },
      { shape: 'box', size: [0.112, 0.005, 0.055], position: [0, 1.119, 0.112], color: '#e0e1dd', roughness: 0.50, part: 'tea-bar-upper-cup-rest', materialRole: 'appliance_case' },
    ],
  },
  {
    // Dining waterbar low cabinet preview: 800W along the wall ×420D×850H.
    // Independent furniture with a single shallow top drawer and closed lower doors.
    type: 'waterbar_low_cabinet_800_preview',
    parts: [
      { shape: 'box', size: [0.776, 0.070, 0.396], position: [0, 0.035, 0], color: '#65584b', roughness: 0.60, part: 'waterbar-800-plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.800, 0.730, 0.420], position: [0, 0.435, 0], color: '#ece9e2', roughness: 0.63, part: 'waterbar-800-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.800, 0.050, 0.420], position: [0, 0.825, 0], color: '#c8aa86', roughness: 0.48, part: 'waterbar-800-light-oak-top', materialRole: 'countertop' },
      { shape: 'box', size: [0.760, 0.112, 0.008], position: [0, 0.742, 0.206], color: '#f3f0e9', roughness: 0.55, part: 'waterbar-800-shallow-drawer-front', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.376, 0.548, 0.008], position: [-0.198, 0.354, 0.206], color: '#f0ede6', roughness: 0.58, part: 'waterbar-800-lower-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.376, 0.548, 0.008], position: [0.198, 0.354, 0.206], color: '#f0ede6', roughness: 0.58, part: 'waterbar-800-lower-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.008, 0.548, 0.006], position: [0, 0.354, 0.207], color: '#c8c0b4', roughness: 0.62, part: 'waterbar-800-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.070, 0.010, 0.006], position: [0, 0.752, 0.207], color: '#756957', roughness: 0.44, part: 'waterbar-800-drawer-pull', materialRole: 'hardware' },
    ],
  },
  {
    // Freestanding water-bar storage module preview: 390mm run × 400mm depth,
    // 920mm finished top. It is a separate movable cabinet beside the floor-standing
    // tea bar, not an appliance enclosure. The rear wall gap is geometric only, not a service aisle.
    type: 'waterbar_low_sideboard_400_preview',
    parts: [
      { shape: 'box', size: [0.376, 0.060, 0.386], position: [0, 0.030, 0], color: '#77695b', roughness: 0.58, part: 'waterbar-module-recessed-plinth', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.390, 0.820, 0.400], position: [0, 0.470, 0], color: '#e8e4dc', roughness: 0.66, part: 'waterbar-module-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.390, 0.040, 0.400], position: [0, 0.900, 0], color: '#eeeae2', roughness: 0.48, part: 'waterbar-module-countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.180, 0.690, 0.004], position: [-0.099, 0.485, 0.198], color: '#f0ece4', roughness: 0.60, part: 'waterbar-module-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.180, 0.690, 0.004], position: [0.099, 0.485, 0.198], color: '#f0ece4', roughness: 0.60, part: 'waterbar-module-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.006, 0.692, 0.003], position: [0, 0.485, 0.1985], color: '#c9c2b7', roughness: 0.62, part: 'waterbar-module-door-seam', materialRole: 'door_seam' },
    ],
  },
  {
    // Xiaomi Mijia 2-series 1400G purifier body: user supplied 163W×445D×379H mm.
    // Previewed as an under-counter body in the sink-base run; feed, drain, tap,
    // filter-service space and the internal cabinet partition remain unverified.
    type: 'mijia_ro_purifier_1400g_under_sink_preview',
    offsetY: 0.08,
    parts: [
      { shape: 'box', size: [0.163, 0.340, 0.445], position: [0, 0.189, 0], color: '#f0f0ec', roughness: 0.58, part: 'ro-purifier-main-body', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.155, 0.020, 0.432], position: [0, 0.369, 0], color: '#e3e4df', roughness: 0.54, part: 'ro-purifier-top-cap', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.002, 0.245, 0.055], position: [0.0805, 0.205, 0.134], color: '#555c5d', roughness: 0.36, part: 'ro-purifier-side-window', materialRole: 'appliance_front' },
      { shape: 'box', size: [0.045, 0.018, 0.003], position: [0, 0.315, 0.221], color: '#d7d9d6', roughness: 0.46, part: 'ro-purifier-service-indicator', materialRole: 'appliance_front' },
      { shape: 'cylinder', size: [0.008, 0.050, 0.008], position: [-0.048, 0.025, -0.180], color: '#50575a', roughness: 0.50, part: 'ro-purifier-foot-left', materialRole: 'appliance_case' },
      { shape: 'cylinder', size: [0.008, 0.050, 0.008], position: [0.048, 0.025, -0.180], color: '#50575a', roughness: 0.50, part: 'ro-purifier-foot-right', materialRole: 'appliance_case' },
    ],
  },
  {
    type: 'gas_stove',
    parts: [
      // Flush embedded support: countertop top is y=0.88, so only the glass face remains visible above the opening.
      { shape: 'box', size: [0.66, 0.004, 0.36], position: [0, 0.878, 0], color: '#222222', roughness: 0.3, part: 'cooktop-base', materialRole: 'fixture_metal' },
      // Recessed glass insert sits 1mm proud of the countertop; the front edge is no longer a thick black wall.
      { shape: 'box', size: [0.64, 0.004, 0.34], position: [0, 0.881, 0], color: '#1b2024', roughness: 0.18, part: 'cooktop-surface', materialRole: 'cooktop_surface' },
      // Narrow recessed shadow line: visible at the cutout, but not a raised perimeter frame.
      { shape: 'box', size: [0.66, 0.001, 0.006], position: [0, 0.879, -0.177], color: '#171a1d', roughness: 0.28, part: 'cooktop-edge-north', materialRole: 'cooktop_surface' },
      { shape: 'box', size: [0.66, 0.001, 0.006], position: [0, 0.879, 0.177], color: '#171a1d', roughness: 0.28, part: 'cooktop-edge-south', materialRole: 'cooktop_surface' },
      { shape: 'box', size: [0.006, 0.001, 0.348], position: [-0.327, 0.879, 0], color: '#171a1d', roughness: 0.28, part: 'cooktop-edge-west', materialRole: 'cooktop_surface' },
      { shape: 'box', size: [0.006, 0.001, 0.348], position: [0.327, 0.879, 0], color: '#171a1d', roughness: 0.28, part: 'cooktop-edge-east', materialRole: 'cooktop_surface' },
      // Three stepped low-poly cylinders per burner read as a concentric outer ring, inner ring, and center cap.
      { shape: 'cylinder', size: [0.045, 0.008, 0.045], position: [-0.14, 0.925, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fl-outer-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.032, 0.014, 0.032], position: [-0.14, 0.930, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fl-inner-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.018, 0.020, 0.018], position: [-0.14, 0.935, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fl-center-cap', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.045, 0.008, 0.045], position: [0.14, 0.925, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fr-outer-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.032, 0.014, 0.032], position: [0.14, 0.930, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fr-inner-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.018, 0.020, 0.018], position: [0.14, 0.935, -0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-fr-center-cap', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.045, 0.008, 0.045], position: [-0.14, 0.925, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rl-outer-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.032, 0.014, 0.032], position: [-0.14, 0.930, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rl-inner-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.018, 0.020, 0.018], position: [-0.14, 0.935, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rl-center-cap', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.045, 0.008, 0.045], position: [0.14, 0.925, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rr-outer-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.032, 0.014, 0.032], position: [0.14, 0.930, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rr-inner-ring', materialRole: 'cooktop_burner' },
      { shape: 'cylinder', size: [0.018, 0.020, 0.018], position: [0.14, 0.935, 0.06], color: '#171717', metalness: 0.35, roughness: 0.45, part: 'burner-rr-center-cap', materialRole: 'cooktop_burner' },
      // Four small hardware knobs sit visibly above the front control strip.
      { shape: 'cylinder', size: [0.025, 0.018, 0.025], position: [-0.15, 0.935, 0.16], color: '#9b9b9b', metalness: 0.7, roughness: 0.3, part: 'knob-left-outer', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.025, 0.018, 0.025], position: [-0.05, 0.935, 0.16], color: '#9b9b9b', metalness: 0.7, roughness: 0.3, part: 'knob-left-inner', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.025, 0.018, 0.025], position: [0.05, 0.935, 0.16], color: '#9b9b9b', metalness: 0.7, roughness: 0.3, part: 'knob-right-inner', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.025, 0.018, 0.025], position: [0.15, 0.935, 0.16], color: '#9b9b9b', metalness: 0.7, roughness: 0.3, part: 'knob-right-outer', materialRole: 'hardware' },
    ],
  },
  {
    // 建模基准 CXW-120-MJ08：896×353×573mm；侧吸形态 = 上部风机框 + 下部前倾面板。
    // 底 1.35 / 顶 1.923 为设计值，纵向尺寸仍由条目 cabinetHeight 与配方 Box3 对齐。
    type: 'range_hood',
    parts: [
      { shape: 'box', size: [0.896, 0.25, 0.353], position: [0, 1.798, 0], color: '#c7c9c8', metalness: 0.55, roughness: 0.32, part: 'hood-fan-box', materialRole: 'fixture_metal' },
      { shape: 'box', size: [0.896, 0.423, 0.12], position: [0, 1.5615, 0.1165], color: '#353a3c', metalness: 0.25, roughness: 0.25, part: 'hood-inclined-front-panel', materialRole: 'appliance_front' },
    ],
  },
  {
    // 公共烟道井：贴东/南墙的落地实心体，穿吊顶至楼板；外框为 2026-12-15 业主实测 0.410×0.460m（配方尺寸仅模板比例，渲染按声明宽深自动缩放）。
    type: 'flue_shaft',
    parts: [
      { shape: 'box', size: [0.409, 2.91, 0.37], position: [0, 1.455, 0], color: '#b9b6ae', roughness: 0.9, part: 'flue-shaft-solid', materialRole: 'ceramic' },
    ],
  },
  {
    // 烟道包管：西面红砖立砌 60mm+饰面、北面挂网抹灰贴砖约 30mm；495×490mm 为 2026-12-15 业主二次裁定完成面包络（配方尺寸仅模板比例，渲染按声明宽深自动缩放）。
    type: 'masonry_wrap',
    parts: [
      { shape: 'box', size: [0.58, 2.91, 0.455], position: [0, 1.455, 0], color: '#b9b6ae', roughness: 0.9, part: 'flue-masonry-wrap', materialRole: 'ceramic' },
    ],
  },
  {
    // 烟机装饰罩：坐在烟机顶面并贴东墙；0.32×0.28×0.577m 为待 SKU 核的设计值。
    type: 'duct_cover',
    parts: [
      { shape: 'box', size: [0.32, 0.577, 0.28], position: [0, 2.2115, 0], color: '#c7c9c8', metalness: 0.55, roughness: 0.32, part: 'hood-chimney-cover', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-03 冻结：云鲸 JX 超薄上下水版 YJCC034，410×433×280mm，立于 10mm 防漏托盘。
    // 柜内泊位朝南：基站正面门板底缝须高于机器人 95mm 机身；插座随家具锚，不另写坐标。
    type: 'robot_dock_gbath',
    parts: [
      { shape: 'box', size: [0.41, 0.01, 0.433], position: [0, 0.005, 0], color: '#9a9a9a', roughness: 0.5, part: 'dock-leak-tray', materialRole: 'fixture_body' },
      { shape: 'box', size: [0.41, 0.28, 0.433], position: [0, 0.15, 0], color: '#3a3f45', roughness: 0.5, part: 'dock-base', materialRole: 'fixture_body' },
      { shape: 'box', size: [0.39, 0.01, 0.41], position: [0, 0.295, 0], color: '#e8e9eb', roughness: 0.4, part: 'dock-lid', materialRole: 'cabinet_body' },
    ],
  },
  {
    // 客卫镜柜（候选未冻结）：0.66宽×0.90高×0.14深，底缘 y=1.10、顶缘 y=2.00。
    // 2026-12-03 随台盆挂 w_gbath_east 西完成面南段，下沿避台盆双联插座（h=1.0）；
    // rotation=270 后 width 沿墙 z、depth 朝 west（房间侧）。
    type: 'mirror_cabinet_gbath',
    parts: [
      { shape: 'box', size: [0.66, 0.90, 0.14], position: [0, 1.55, 0], color: '#f0ede6', roughness: 0.4, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.62, 0.84, 0.012], position: [0, 1.55, 0.076], color: '#bcd2d8', roughness: 0.08, metalness: 0.45, part: 'mirror-door', materialRole: 'mirror' },
    ],
  },
  {
    // 2026-12-20 实测A=1.40同步：总宽1.50→1.40深0.14，底1.15顶2.05。
    // 北段0.90镜柜（局部x[-0.70,0.20]，中心-0.25对盆）两侧竖向面光（随镜柜边缘内收：
    // 北灯-0.68→-0.63、南灯0.18→0.13，距柜边内收口径不变）；
    // 南段0.50平镜贴墙+深胡桃开放搁板（中心0.50→0.45）。
    type: 'mbath_mirror_wall',
    parts: [
      { shape: 'box', size: [0.90, 0.90, 0.14], position: [-0.25, 1.60, 0], color: '#4a3428', roughness: 0.45, part: 'mirror-cabinet-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.84, 0.84, 0.012], position: [-0.25, 1.60, 0.072], color: '#c3d5d8', roughness: 0.08, metalness: 0.45, part: 'mirror-cabinet-door', materialRole: 'mirror' },
      { shape: 'box', size: [0.03, 0.72, 0.02], position: [-0.63, 1.60, 0.075], color: '#ffe2b0', emissive: '#ffd9a0', emissiveIntensity: 1.2, roughness: 0.6, part: 'face-light-north', materialRole: 'lighting_fixture' },
      { shape: 'box', size: [0.03, 0.72, 0.02], position: [0.13, 1.60, 0.075], color: '#ffe2b0', emissive: '#ffd9a0', emissiveIntensity: 1.2, roughness: 0.6, part: 'face-light-south', materialRole: 'lighting_fixture' },
      { shape: 'box', size: [0.50, 0.90, 0.03], position: [0.45, 1.60, -0.055], color: '#4a3428', roughness: 0.45, part: 'flat-mirror-frame', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.44, 0.84, 0.012], position: [0.45, 1.60, -0.035], color: '#c3d5d8', roughness: 0.08, metalness: 0.45, part: 'flat-mirror', materialRole: 'mirror' },
      { shape: 'box', size: [0.50, 0.03, 0.16], position: [0.45, 1.165, 0.0], color: '#5d3f2a', roughness: 0.5, part: 'open-shelf', materialRole: 'shelf' },
    ],
  },

  {
    // DEC-2026-10-17-R20 客卫电热毛巾架（SKU 未选型，图示代理尺寸）：梯式 0.55(沿墙)×0.10(凸出)×0.75H，挂墙 y[1.05,1.80]。
    // 朝向验证：w_gbath_west_open_vanity 为南北向墙（v_nw_s(5.60,3.55)→v_gbath_west_s(5.60,4.30)），
    // house.yaml 用 wall_side=east（本体中心沿墙法向 +x 偏移）+ rotation=90。R_y(90°) 把 local +x 转到世界 −z、
    // local +z 转到世界 +x：0.55 长边贴墙、凸出面朝东入房。几何跟随 mirror_cabinet_gbath 挂墙约定
    // （长轴沿 local x、进深沿 local z、凸出脸朝 +z），任务规格中的 local z 轴向已整体转置 z↔x。
    // 包络核对：x[−0.275,0.275]=0.55、y[1.05,1.80]、z[−0.04,0.05]=0.09（声明深 0.10±0.02）。
    type: 'heated_towel_rack',
    parts: [
      // 两根竖轨：y[1.05,1.80]，靠墙半区（z −0.04~−0.01），给前脸挂巾留出凸出空间。
      { shape: 'box', size: [0.03, 0.75, 0.03], position: [-0.26, 1.425, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rail-1', materialRole: 'hardware' },
      { shape: 'box', size: [0.03, 0.75, 0.03], position: [0.26, 1.425, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rail-2', materialRole: 'hardware' },
      // 四根横杆（加热杆）：沿 local x 连接两轨，y 在 1.15~1.70 均布（间距 0.55/3）。
      { shape: 'box', size: [0.52, 0.03, 0.03], position: [0, 1.15, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rung-1', materialRole: 'hardware' },
      { shape: 'box', size: [0.52, 0.03, 0.03], position: [0, 1.3333, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rung-2', materialRole: 'hardware' },
      { shape: 'box', size: [0.52, 0.03, 0.03], position: [0, 1.5167, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rung-3', materialRole: 'hardware' },
      { shape: 'box', size: [0.52, 0.03, 0.03], position: [0, 1.7, -0.025], color: '#b8b8b8', metalness: 0.6, roughness: 0.3, part: 'rung-4', materialRole: 'hardware' },
      // 搭巾：搭在 rung-2（y=1.3333 落在巾 y[1.125,1.475] 内）上，向凸出侧（local +z）偏移，前脸与声明包络齐平。
      { shape: 'box', size: [0.30, 0.35, 0.05], position: [0, 1.3, 0.025], color: '#e8e1d6', roughness: 0.9, part: 'towel', materialRole: 'fabric' },
    ],
  },
  {
    // 卫浴侧柜：封闭高柜 h2.0，门板朝+z（2026-08-21 主卫干区柜带）
    type: 'bath_side_cabinet',
    parts: [
      { shape: 'box', size: [0.45, 2.0, 0.5], position: [0, 1.0, 0], color: '#e8e4dc', roughness: 0.5 },
      { shape: 'box', size: [0.41, 0.96, 0.02], position: [0, 0.5, 0.26], color: '#ded8cc', roughness: 0.5 },
      { shape: 'box', size: [0.41, 0.96, 0.02], position: [0, 1.5, 0.26], color: '#ded8cc', roughness: 0.5 },
    ],
  },
  {
    // 2026-11-12 两卫/厨房铝扣板完成面 2.65→2.50：风机中心下移 0.15m（2.50→2.35），顶缘与完成面的 0.075m 间隙与旧口径一致。
    type: 'exhaust_fan',
    parts: [
      { shape: 'box', size: [0.3, 0.15, 0.3], position: [0, 2.35, 0], color: '#dddddd', roughness: 0.5 },
    ],
  },
  {
    // 2026-11-28 用户委托助手定（圆几）：有小孩、无尖角；厅中悬浮沙发配圆几无固定朝向、
    // 好挪动。圆形台面直径 0.7m（与旧方几 0.7×0.7 同 AABB，空间校验不受影响），
    // 圆柱底座直径 0.5m。目录尺寸仍记 0.7×0.7（直径口径）。
    // 2026-12-10 半去客厅化：现役 ld.coffee_table 已删（改 ld.side_table），本配方保留供测试/历史引用。
    type: 'coffee_table',
    parts: [
      { shape: 'lathe', size: [0.70, 0.04, 0.70], profile: [[0, 0], [0.3475, 0], [0.35, 0.0025], [0.35, 0.0375], [0.3475, 0.04], [0, 0.04]], position: [0, 0.4, 0], color: '#3a2f26', part: 'tabletop', materialRole: 'countertop' },
      { shape: 'frustum', size: [0.23, 0.38, 0.25], position: [0, 0.19, 0], color: '#222222', metalness: 0.7, roughness: 0.4, part: 'base', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-10 半去客厅化：只留一只 Ø0.50m 可移小圆边几，中间地面空、铺地毯；
    // 与旧 Ø0.70 圆几同配方结构（圆角台面 + 锥形底座），按 0.50m 缩比。
    // 2026-12-10 软装换款：台面改深胡桃木面（与沙发后低斗柜同色系）。
    // 2026-12-10 客厅再设计：实心黑锥底座（像个黑鼓）改三条细腿 + 中心细柱 + Ø0.30m 薄圆底盘。
    // 2026-12-10 更丰富更高级：细腿/细柱/底盘改黄铜（与主灯薄环同色 #8a6f3e），胡桃木台面不动——
    // 米白布 + 深胡桃哑光里加一处亮面金属，材质一碰就有贵感；只加这一处，不另加皮面/针织毯。
    type: 'side_table',
    parts: [
      { shape: 'lathe', size: [0.50, 0.04, 0.50], profile: [[0, 0], [0.2475, 0], [0.25, 0.0025], [0.25, 0.0375], [0.2475, 0.04], [0, 0.04]], position: [0, 0.4, 0], color: '#5a4632', part: 'tabletop', materialRole: 'countertop' },
      { shape: 'frustum', size: [0.03, 0.38, 0.03], position: [0, 0.21, 0], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'stem', materialRole: 'fixture_metal' },
      { shape: 'frustum', size: [0.015, 0.36, 0.015], position: [0, 0.19, 0.12], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'leg-front', materialRole: 'fixture_metal' },
      { shape: 'frustum', size: [0.015, 0.36, 0.015], position: [-0.104, 0.19, -0.06], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'leg-back-left', materialRole: 'fixture_metal' },
      { shape: 'frustum', size: [0.015, 0.36, 0.015], position: [0.104, 0.19, -0.06], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'leg-back-right', materialRole: 'fixture_metal' },
      { shape: 'cylinder', size: [0.15, 0.015, 0.15], position: [0, 0.008, 0], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'foot-disc', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-10 更丰富更高级：低处暖光层——北侧低斗柜顶放一盏小台灯（黄铜底座 + 细柱 + 米白布罩 Ø0.18m，
    // 总高 0.35m，灯罩自发光暖色 #ffe9c4 即 3000K，与主灯薄环 + 筒灯洗墙统一色温、不混 4000K）。
    // 晚上主灯/筒灯/台灯三处亮度不一样，房间才立体。电源走沙发后可移插线板（sock_living_water + 3m 线），不新增电气点。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶（宿主 ld.low_chest_north 顶面 0.48m，2026-12-11 低斗柜加高 0.43m→0.48m），不声明 cabinetHeight。
    // 2026-12-11 roam3 评审 P1-2：灯罩改米白亚麻 #f5e6c8 一档、自发光色改暖白 #ffe9c4（只改罩色，不动发光强度 2、底座与细柱）。
    type: 'table_lamp_small',
    offsetY: 0.50,
    parts: [
      { shape: 'cylinder', size: [0.12, 0.02, 0.12], position: [0, 0.01, 0], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'base', materialRole: 'fixture_metal' },
      { shape: 'cylinder', size: [0.014, 0.34, 0.014], position: [0, 0.19, 0], color: '#5a4632', roughness: 0.5, part: 'stem', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.11, 0.18, 0.11], position: [0, 0.36, 0], color: '#f5e6c8', roughness: 0.9, emissive: '#ffe9c4', emissiveIntensity: 2, noBatch: true, part: 'shade', materialRole: 'lampshade' },
    ],
  },
  {
    // 2026-12-11 玄关感应开灯：吸顶式人体感应器（PIR），Ø0.09m 白盘 + 深灰感应透镜，
    // 贴 ceiling_entry_foyer 吊底（完成面 2.50m），本体挂在吊底下方 0.025m 内、不进吊顶空腔；
    // 配方原点在吊底面，件全部在 y≤0 一侧（向下挂）。
    type: 'motion_sensor',
    parts: [
      { shape: 'cylinder', size: [0.045, 0.016, 0.045], position: [0, -0.008, 0], color: '#f5f3ee', roughness: 0.6, part: 'sensor-body', materialRole: 'fixture_body' },
      { shape: 'cylinder', size: [0.02, 0.01, 0.02], position: [0, -0.02, 0], color: '#3a3f45', roughness: 0.35, part: 'sensor-lens', materialRole: 'sensor_lens' },
    ],
  },
  {
    // 2026-12-10 更丰富更高级：50×70cm 中古几何植物画，倚在北侧低斗柜顶（不挂墙、不打孔）。
    // 米白衬板薄框 + 米白底 + 橙/绿/棕几何植物，颜色呼应陶土毯与姜黄抱枕；背板亦为浅色，
    // 偶然看到背面也不再是一块深棕板。北侧柜离东墙 1.24m，画靠不上墙，
    // 故 8° 后仰；倾角按 cos 0.99027 / sin 0.13917 烘进每件位置与旋转（绕局部 x 轴 -0.1396rad，
    // 顶部向局部 -z 倒；rotation 90 后局部 -z 朝西，画顶向西后仰、画面朝东对餐厅/玄关）。关键几何：绕框底后缘着地（框底后缘贴柜顶、前缘微抬，符合实物倚放；
    // 框中心 y 取 0.3477，使最低点高于柜顶 0.06mm、不触发穿透 1e-5 容差），背后三角木楔现场另配、不进模型几何。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶（2026-12-11 低斗柜加高 0.43m→0.48m），不声明 cabinetHeight。
    // 2026-12-11 roam3 评审 P0-1：rotation 270→90（正面改朝东/东南对餐厅与进门的人），背板改浅色；只改朝向与背板色，不动画稿细节。
    type: 'wall_art_leaning',
    offsetY: 0.50,
    parts: [
      { shape: 'box', size: [0.50, 0.70, 0.015], position: [0, 0.3477, -0.0636], rotation: [-0.1396, 0, 0], color: '#e8e0cf', roughness: 0.5, part: 'frame', materialRole: 'frame' },
      { shape: 'box', size: [0.46, 0.66, 0.008], position: [0, 0.3493, -0.0369], rotation: [-0.1396, 0, 0], color: '#f2e9d8', roughness: 0.9, part: 'canvas', materialRole: 'artwork' },
      { shape: 'box', size: [0.02, 0.30, 0.006], position: [-0.10, 0.3204, -0.0268], rotation: [-0.1396, 0, 0], color: '#46653f', roughness: 0.9, part: 'stem', materialRole: 'artwork' },
      { shape: 'box', size: [0.10, 0.16, 0.006], position: [-0.13, 0.4789, -0.0491], rotation: [-0.1396, 0, 0], color: '#c98f3d', roughness: 0.9, part: 'leaf-orange', materialRole: 'artwork' },
      { shape: 'box', size: [0.09, 0.13, 0.006], position: [0.07, 0.4195, -0.0407], rotation: [-0.1396, 0, 0], color: '#58784d', roughness: 0.9, part: 'leaf-green', materialRole: 'artwork' },
      { shape: 'box', size: [0.08, 0.11, 0.006], position: [0.09, 0.2412, -0.0157], rotation: [-0.1396, 0, 0], color: '#8a5a3b', roughness: 0.9, part: 'leaf-brown', materialRole: 'artwork' },
      { shape: 'box', size: [0.13, 0.08, 0.006], position: [-0.02, 0.1125, 0.0025], rotation: [-0.1396, 0, 0], color: '#b8794e', roughness: 0.9, part: 'pot', materialRole: 'artwork' },
      { shape: 'box', size: [0.07, 0.07, 0.006], position: [0.12, 0.5581, -0.0602], rotation: [-0.1396, 0, 0], color: '#d7a461', roughness: 0.9, part: 'sun', materialRole: 'artwork' },
    ],
  },
  {
    // 2026-12-11 东墙柜顶：50×70cm 黑白花卉画，黑框 + 米白底 + 黑色花卉线条，8° 后仰倚东墙、
    // 不挂墙、不打孔。画稿为设计值，待实物选定。几何：配方原点 = 画框底边中心（贴柜顶的 pivot 线），
    // 框绕底边 +z 侧棱转 +0.1396rad（顶向东墙倒）；框中心 y 取 0.3477，使最低点高于柜顶 0.06mm、
    // 不触发穿透 1e-5 容差（与 wall_art_leaning 同口径）；顶边贴墙不穿墙（顶边 local z +0.0900，
    // 锚点 x 须使顶边距墙面 2.5mm，见 house.yaml ld.art_bw_floral 备注）。
    // 局部 +z 为墙侧；rotation=90 后局部 +z 朝东墙、画面朝西客厅。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶，不声明 cabinetHeight。
    type: 'wall_art_bw_floral',
    offsetY: 0.50,
    parts: [
      { shape: 'box', size: [0.50, 0.70, 0.015], position: [0, 0.3477, 0.0413], rotation: [0.1396, 0, 0], color: '#1c1a18', roughness: 0.5, part: 'frame', materialRole: 'frame' },
      { shape: 'box', size: [0.46, 0.66, 0.008], position: [0, 0.3493, 0.0299], rotation: [0.1396, 0, 0], color: '#f2ede2', roughness: 0.9, part: 'canvas', materialRole: 'artwork' },
      { shape: 'box', size: [0.02, 0.34, 0.006], position: [-0.08, 0.3007, 0.0160], rotation: [0.1396, 0, 0], color: '#1c1a18', roughness: 0.9, part: 'stem', materialRole: 'artwork' },
      { shape: 'box', size: [0.10, 0.14, 0.006], position: [-0.11, 0.4789, 0.0411], rotation: [0.1396, 0, 0], color: '#1c1a18', roughness: 0.9, part: 'bloom-large', materialRole: 'artwork' },
      { shape: 'box', size: [0.08, 0.12, 0.006], position: [0.08, 0.4195, 0.0327], rotation: [0.1396, 0, 0], color: '#3a3a3a', roughness: 0.9, part: 'bloom-mid', materialRole: 'artwork' },
      { shape: 'box', size: [0.07, 0.10, 0.006], position: [0.10, 0.2413, 0.0077], rotation: [0.1396, 0, 0], color: '#1c1a18', roughness: 0.9, part: 'bloom-small', materialRole: 'artwork' },
      { shape: 'box', size: [0.06, 0.06, 0.006], position: [-0.02, 0.1225, -0.0091], rotation: [0.1396, 0, 0], color: '#3a3a3a', roughness: 0.9, part: 'bud', materialRole: 'artwork' },
    ],
  },
  {
    // 2026-12-10 更丰富更高级：50×70cm 中古几何植物画，倚在北侧低斗柜顶（不挂墙、不打孔）。
    // 米白衬板薄框 + 米白底 + 橙/绿/棕几何植物，颜色呼应陶土毯与姜黄抱枕；背板亦为浅色，
    // 偶然看到背面也不再是一块深棕板。北侧柜离东墙 1.24m，画靠不上墙，
    // 故 8° 后仰；倾角按 cos 0.99027 / sin 0.13917 烘进每件位置与旋转（绕局部 x 轴 -0.1396rad，
    // 顶部向局部 -z 倒；rotation 90 后局部 -z 朝西，画顶向西后仰、画面朝东对餐厅/玄关）。关键几何：绕框底后缘着地（框底后缘贴柜顶、前缘微抬，符合实物倚放；
    // 框中心 y 取 0.3477，使最低点高于柜顶 0.06mm、不触发穿透 1e-5 容差），背后三角木楔现场另配、不进模型几何。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶（2026-12-11 低斗柜加高 0.43m→0.48m），不声明 cabinetHeight。
    // 2026-12-11 roam3 评审 P0-1：rotation 270→90（正面改朝东/东南对餐厅与进门的人），背板改浅色；只改朝向与背板色，不动画稿细节。
    type: 'wall_art_leaning_dining',
    offsetY: 0.90,
    parts: [
      { shape: 'box', size: [0.50, 0.70, 0.015], position: [0, 0.3477, -0.0636], rotation: [-0.1396, 0, 0], color: '#e8e0cf', roughness: 0.5, part: 'frame', materialRole: 'frame' },
      { shape: 'box', size: [0.46, 0.66, 0.008], position: [0, 0.3493, -0.0369], rotation: [-0.1396, 0, 0], color: '#f2e9d8', roughness: 0.9, part: 'canvas', materialRole: 'artwork' },
      { shape: 'box', size: [0.02, 0.30, 0.006], position: [-0.10, 0.3204, -0.0268], rotation: [-0.1396, 0, 0], color: '#46653f', roughness: 0.9, part: 'stem', materialRole: 'artwork' },
      { shape: 'box', size: [0.10, 0.16, 0.006], position: [-0.13, 0.4789, -0.0491], rotation: [-0.1396, 0, 0], color: '#c98f3d', roughness: 0.9, part: 'leaf-orange', materialRole: 'artwork' },
      { shape: 'box', size: [0.09, 0.13, 0.006], position: [0.07, 0.4195, -0.0407], rotation: [-0.1396, 0, 0], color: '#58784d', roughness: 0.9, part: 'leaf-green', materialRole: 'artwork' },
      { shape: 'box', size: [0.08, 0.11, 0.006], position: [0.09, 0.2412, -0.0157], rotation: [-0.1396, 0, 0], color: '#8a5a3b', roughness: 0.9, part: 'leaf-brown', materialRole: 'artwork' },
      { shape: 'box', size: [0.13, 0.08, 0.006], position: [-0.02, 0.1125, 0.0025], rotation: [-0.1396, 0, 0], color: '#b8794e', roughness: 0.9, part: 'pot', materialRole: 'artwork' },
      { shape: 'box', size: [0.07, 0.07, 0.006], position: [0.12, 0.5581, -0.0602], rotation: [-0.1396, 0, 0], color: '#d7a461', roughness: 0.9, part: 'sun', materialRole: 'artwork' },
    ],
  },
  {
    // 2026-12-10 更丰富更高级：低处暖光层——北侧低斗柜顶放一盏小台灯（黄铜底座 + 细柱 + 米白布罩 Ø0.18m，
    // 总高 0.35m，灯罩自发光暖色 #ffe9c4 即 3000K，与主灯薄环 + 筒灯洗墙统一色温、不混 4000K）。
    // 晚上主灯/筒灯/台灯三处亮度不一样，房间才立体。电源走沙发后可移插线板（sock_living_water + 3m 线），不新增电气点。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶（宿主 ld.low_chest_north 顶面 0.48m，2026-12-11 低斗柜加高 0.43m→0.48m），不声明 cabinetHeight。
    // 2026-12-11 roam3 评审 P1-2：灯罩改米白亚麻 #f5e6c8 一档、自发光色改暖白 #ffe9c4（只改罩色，不动发光强度 2、底座与细柱）。
    type: 'table_lamp_dining',
    offsetY: 0.90,
    parts: [
      { shape: 'cylinder', size: [0.12, 0.02, 0.12], position: [0, 0.01, 0], color: '#8a6f3e', metalness: 0.9, roughness: 0.35, part: 'base', materialRole: 'fixture_metal' },
      { shape: 'cylinder', size: [0.014, 0.34, 0.014], position: [0, 0.19, 0], color: '#5a4632', roughness: 0.5, part: 'stem', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.11, 0.18, 0.11], position: [0, 0.36, 0], color: '#f5e6c8', roughness: 0.9, emissive: '#ffe9c4', emissiveIntensity: 2, noBatch: true, part: 'shade', materialRole: 'lampshade' },
    ],
  },
  {
    // 2026-12-11 东墙柜顶：龟背叶玻璃花瓶——透明玻璃柱形瓶 Ø0.16×0.30m + 龟背叶 3 片、
    // 总高约 0.82m（瓶 0.30m + 叶出瓶口约 0.52m）。瓶身是素面透明玻璃、不是长虹玻璃：
    // 不走 fluted_glass（那路会进长虹竖纹 machinery、缺 paneWidth 即报诊断），走标准材质
    // transparent + opacity 0.35（transparent + opacity 快路径，不用 transmission，见 AGENTS.md
    // 渲染性能铁律）；花瓶与叶为设计值，待实物选定。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶，不声明 cabinetHeight。
    type: 'vase_dining_table',
    offsetY: 0.75, // H0750桌面0.75（旧Ø1350桌高0.77估算作废）
    parts: [
      { shape: 'cylinder', size: [0.16, 0.30, 0.16], position: [0, 0.15, 0], color: '#dfe8e4', roughness: 0.08, transparent: true, opacity: 0.35, part: 'vase' },
      { shape: 'cylinder', size: [0.012, 0.30, 0.012], position: [-0.03, 0.42, 0], rotation: [0, 0, 0.12], color: '#3a5a3a', roughness: 0.9, part: 'stem-left', materialRole: 'plant' },
      { shape: 'cylinder', size: [0.012, 0.28, 0.012], position: [0.04, 0.40, 0.01], rotation: [0, 0, -0.15], color: '#3a5a3a', roughness: 0.9, part: 'stem-right', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.20, 0.18, 0.015], cornerRadius: 0.04, position: [-0.05, 0.60, 0], rotation: [0.12, 0, 0.35], color: '#2f4a2f', roughness: 0.9, part: 'leaf-left', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.20, 0.18, 0.015], cornerRadius: 0.04, position: [0.06, 0.66, 0.02], rotation: [-0.08, 0, -0.30], color: '#3a5a3a', roughness: 0.9, part: 'leaf-right', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.17, 0.15, 0.015], cornerRadius: 0.04, position: [0.01, 0.74, -0.02], rotation: [0.18, 0, 0.08], color: '#2f4a2f', roughness: 0.9, part: 'leaf-top', materialRole: 'plant' },
    ],
  },
  {
    // 2026-12-10 半去客厅化：可移小脚凳 0.50×0.40m（常规值，待成品选定后改），躺时拉到沙发前、不躺推走；
    // 米白布面坐垫 + 四条短腿，与新沙发同色。
    type: 'footstool_movable',
    parts: [
      { shape: 'rounded_box', size: [0.50, 0.16, 0.40], cornerRadius: 0.04, position: [0, 0.26, 0], color: '#e9e2d5', part: 'cushion', materialRole: 'upholstery' },
      { shape: 'frustum', size: [0.012, 0.18, 0.016], position: [-0.20, 0.09, -0.15], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-back-left', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.012, 0.18, 0.016], position: [0.20, 0.09, -0.15], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-back-right', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.012, 0.18, 0.016], position: [-0.20, 0.09, 0.15], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-front-left', materialRole: 'hardware' },
      { shape: 'frustum', size: [0.012, 0.18, 0.016], position: [0.20, 0.09, 0.15], color: '#444444', metalness: 0.8, roughness: 0.4, part: 'leg-front-right', materialRole: 'hardware' },
    ],
  },
  {
    // 西墙实体墙北段通顶收纳柜：浅色平板门 + 一格胡桃开放格。
    // 电视不嵌入柜体，保持暖白乳胶漆墙面的留白。
    type: 'wall_cabinet_tall',
    parts: [
      { shape: 'box', size: [1.22, 0.08, 0.27], position: [0, 0.04, 0.04], color: '#d5cec2', part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [1.35, 0.97, 0.35], position: [0, 0.565, 0], color: '#f2ede2', part: 'lower-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.35, 1.14, 0.35], position: [0, 2.145, 0], color: '#f2ede2', part: 'upper-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.64, 0.84, 0.018], position: [-0.34, 0.565, -0.181], color: '#e5dfd4', part: 'lower-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.64, 0.84, 0.018], position: [0.34, 0.565, -0.181], color: '#e5dfd4', part: 'lower-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.64, 1.01, 0.018], position: [-0.34, 2.145, -0.181], color: '#e5dfd4', part: 'upper-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.64, 1.01, 0.018], position: [0.34, 2.145, -0.181], color: '#e5dfd4', part: 'upper-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.88, 0.012], position: [0, 0.565, -0.192], color: '#b9afa2', part: 'lower-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 1.05, 0.012], position: [0, 2.145, -0.192], color: '#b9afa2', part: 'upper-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.19, 0.48, 0.025], position: [0, 1.32, -0.164], color: '#503e2e', part: 'open-niche-back', materialRole: 'back_panel' },
      { shape: 'box', size: [1.19, 0.025, 0.30], position: [0, 1.08, 0], color: '#6a503b', part: 'open-niche-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [1.19, 0.018, 0.03], position: [0, 1.55, -0.185], color: '#d7a461', metalness: 0.05, roughness: 0.35, part: 'niche-light', materialRole: 'hardware' },
      { shape: 'box', size: [0.025, 2.58, 0.35], position: [-0.6625, 1.35, 0], color: '#e5dfd4', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.025, 2.58, 0.35], position: [0.6625, 1.35, 0], color: '#e5dfd4', part: 'end-panel-right', materialRole: 'end_panel' },
    ],
  },
  {
    // 西墙电视区：挂墙电视 + 带细腿低柜；不做木饰面/背板电视墙。
    // 2026-12-10 软装换款：现役 ld.tv_wall_low 已拆为两只低斗柜 ld.low_chest_south/north，配方保留供测试/历史引用。
    type: 'tv_wall_low',
    parts: [
      { shape: 'box', size: [2.1, 0.32, 0.40], position: [0, 0.31, 0], color: '#503e2e', part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [2.04, 0.25, 0.018], position: [0, 0.31, -0.206], color: '#634a36', part: 'door-front-base', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.25, 0.012], position: [-0.35, 0.31, -0.218], color: '#382b22', part: 'door-seam-left', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.25, 0.012], position: [0.35, 0.31, -0.218], color: '#382b22', part: 'door-seam-right', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.27, 0.38], position: [-1.044, 0.31, 0], color: '#634a36', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.012, 0.27, 0.38], position: [1.044, 0.31, 0], color: '#634a36', part: 'end-panel-right', materialRole: 'end_panel' },
      { shape: 'box', size: [2.10, 0.035, 0.43], position: [0, 0.4875, 0], color: '#654b37', part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.96, 0.02, 0.28], position: [0, 0.08, 0.02], color: '#382b22', part: 'lower-rail', materialRole: 'cabinet_support' },
      { shape: 'box', size: [0.08, 0.018, 0.012], position: [-0.72, 0.34, -0.222], color: '#9a7958', metalness: 0.6, roughness: 0.35, part: 'handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.08, 0.018, 0.012], position: [0, 0.34, -0.222], color: '#9a7958', metalness: 0.6, roughness: 0.35, part: 'handle-center', materialRole: 'hardware' },
      { shape: 'box', size: [0.08, 0.018, 0.012], position: [0.72, 0.34, -0.222], color: '#9a7958', metalness: 0.6, roughness: 0.35, part: 'handle-right', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.018, 0.15, 0.018], position: [-0.92, 0.075, -0.16], color: '#2f2822', metalness: 0.35, roughness: 0.5, part: 'leg-front-left', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.018, 0.15, 0.018], position: [0.92, 0.075, -0.16], color: '#2f2822', metalness: 0.35, roughness: 0.5, part: 'leg-front-right', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.018, 0.15, 0.018], position: [-0.92, 0.075, 0.16], color: '#2f2822', metalness: 0.35, roughness: 0.5, part: 'leg-back-left', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.018, 0.15, 0.018], position: [0.92, 0.075, 0.16], color: '#2f2822', metalness: 0.35, roughness: 0.5, part: 'leg-back-right', materialRole: 'cabinet_foot' },
      { shape: 'cylinder', size: [0.018, 0.15, 0.018], position: [0, 0.075, 0.16], color: '#2f2822', metalness: 0.35, roughness: 0.5, part: 'leg-back-center', materialRole: 'cabinet_foot' },
    ],
  },
  {
    // 2026-12-10 软装换款：成品低斗柜一只 1.05×0.40m、总高 0.48m（腿 0.12m + 柜身 0.36m）；
    // 深胡桃平门、按压无拉手、无开放格、细锥腿、平顶面；两只并排拼成 2.10m 放在沙发背后西侧。
    // 2026-12-11 加高：总高 0.43m→0.48m（腿不动 0.12m、身 0.31m→0.36m），不回原来 0.505m 那个被嫌高的值；
    // 柜顶台灯与画的 offsetY 随之 0.43→0.48（见 table_lamp_small / wall_art_leaning），柜下净空仍 0.12m、机器人可过。
    // 局部 -z 为正面；rotation=270 后长边沿世界 z，柜门朝东、对餐厅（2026-12-11 第三轮）；
    // rotation=90 后长边仍沿世界 z、柜门朝西（2026-12-11 电视东移版：柜子跟沙发到背后西侧、门朝西面过道）。品牌/型号/价格待选款后定。
    type: 'low_chest_closed_105',
    parts: [
      { shape: 'box', size: [1.20, 0.36, 0.40], position: [0, 0.30, 0], color: '#4a382a', part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.20, 0.02, 0.42], position: [0, 0.47, 0], color: '#654b37', part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.575, 0.33, 0.018], position: [-0.30, 0.30, -0.206], color: '#5a4632', part: 'door-front-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.575, 0.33, 0.018], position: [0.30, 0.30, -0.206], color: '#5a4632', part: 'door-front-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.33, 0.012], position: [0, 0.30, -0.218], color: '#382b22', part: 'door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [-0.594, 0.30, 0], color: '#5a4632', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [0.594, 0.30, 0], color: '#5a4632', part: 'end-panel-right', materialRole: 'end_panel' },
      ...[-0.52, 0.52].flatMap((x) => [-0.15, 0.15].map((z) => ({ shape: 'frustum' as const, size: [0.03, 0.12, 0.02] as [number, number, number], position: [x, 0.06, z] as [number, number, number], color: '#3a2f26', metalness: 0.2, roughness: 0.5, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'front' : 'back'}`, materialRole: 'cabinet_foot' }))),
    ],
  },
  {
    // 2026-12-11 roam3 评审 P0-3：东柜改浅木色——与 low_chest_closed_105 同款型同尺寸（1.05×0.40×0.48m，
    // 腿 0.12m + 柜身 0.36m），只换木色：柜身 #d9c5a5 / 门 #e2d2b6 / 台面 #cbb894（白蜡木/白橡一档，
    // 与 garden_entry_station 浅木同口径），缝 #b29b7b；北扇为固定假门（不开启，南扇可开），
    // 解决北扇 z 向与电视架重叠、开北扇须先推电视架的问题（电视回推 + 北移后架 z 已脱开柜 z，假门为双保险）。
    // 柜顶黑白花卉画与龟背叶花瓶随柜走，层叠豁免见 verify-furniture-placement。
    type: 'low_chest_closed_105_light',
    parts: [
      { shape: 'box', size: [1.05, 0.36, 0.40], position: [0, 0.30, 0], color: '#d9c5a5', part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.05, 0.02, 0.42], position: [0, 0.47, 0], color: '#cbb894', part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.50, 0.33, 0.018], position: [-0.26, 0.30, -0.206], color: '#e2d2b6', part: 'door-front-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.50, 0.33, 0.018], position: [0.26, 0.30, -0.206], color: '#e2d2b6', part: 'door-front-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.33, 0.012], position: [0, 0.30, -0.218], color: '#b29b7b', part: 'door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [-0.519, 0.30, 0], color: '#e2d2b6', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [0.519, 0.30, 0], color: '#e2d2b6', part: 'end-panel-right', materialRole: 'end_panel' },
      ...[-0.45, 0.45].flatMap((x) => [-0.15, 0.15].map((z) => ({ shape: 'frustum' as const, size: [0.03, 0.12, 0.02] as [number, number, number], position: [x, 0.06, z] as [number, number, number], color: '#503e2e', metalness: 0.2, roughness: 0.5, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'front' : 'back'}`, materialRole: 'cabinet_foot' }))),
    ],
  },
  {
    // 2026-12-11 roam3 评审 P0-3：沙发后北柜顶加一格开放格——与 low_chest_closed_105 同款型同尺寸
    // （1.05×0.40×0.48m），只改正面：下段两扇门收窄到 y 0.13–0.33，上段 y 0.33–0.46 为空口开放格
    // （深色背板 + 层板底，不放书与小摆件），打破两只并排低斗柜的平板重复；柜顶台灯与画随柜走，
    // 层叠豁免见 verify-furniture-placement。南侧一只仍用 low_chest_closed_105（封闭门），两只不再同款。
    type: 'low_chest_closed_105_niche',
    parts: [
      { shape: 'box', size: [1.20, 0.21, 0.40], position: [0, 0.225, 0], color: '#4a382a', part: 'lower-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.20, 0.02, 0.42], position: [0, 0.47, 0], color: '#654b37', part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.575, 0.20, 0.018], position: [-0.30, 0.23, -0.206], color: '#5a4632', part: 'door-front-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.575, 0.20, 0.018], position: [0.30, 0.23, -0.206], color: '#5a4632', part: 'door-front-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.20, 0.012], position: [0, 0.23, -0.218], color: '#382b22', part: 'door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.12, 0.13, 0.02], position: [0, 0.395, 0.15], color: '#503e2e', part: 'open-niche-back', materialRole: 'back_panel' },
      { shape: 'box', size: [1.12, 0.025, 0.30], position: [0, 0.3425, -0.03], color: '#6a503b', part: 'open-niche-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [0.02, 0.13, 0.36], position: [-0.59, 0.395, 0], color: '#4a382a', part: 'open-niche-side-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.02, 0.13, 0.36], position: [0.59, 0.395, 0], color: '#4a382a', part: 'open-niche-side-right', materialRole: 'end_panel' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [-0.594, 0.30, 0], color: '#5a4632', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.012, 0.33, 0.38], position: [0.594, 0.30, 0], color: '#5a4632', part: 'end-panel-right', materialRole: 'end_panel' },
      ...[-0.52, 0.52].flatMap((x) => [-0.15, 0.15].map((z) => ({ shape: 'frustum' as const, size: [0.03, 0.12, 0.02] as [number, number, number], position: [x, 0.06, z] as [number, number, number], color: '#3a2f26', metalness: 0.2, roughness: 0.5, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'front' : 'back'}`, materialRole: 'cabinet_foot' }))),
    ],
  },

  // ── 2026-12-19 源氏木语成品选型（京东产品页实核外径，色块建模看效果、未下单）──
  // 黑胡桃深色与模型现有深胡桃家具同族（柜身 #4a382a / 门面 #5a4632 / 台面 #654b37）。
  {
    // Y264N01 黑胡桃落地低柜 1160×380×500mm（落地款、无腿）；局部 -z 为正面，
    // rotation=90 后长边沿世界 z、柜门朝西（沙发后两只并排，中心距1.20m、柜间缝40mm）。
    type: 'yuanshi_low_cabinet_116',
    parts: [
      { shape: 'box', size: [1.16, 0.46, 0.36], position: [0, 0.25, 0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.16, 0.02, 0.38], position: [0, 0.49, 0], color: '#654b37', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.10, 0.04, 0.32], position: [0, 0.02, 0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.555, 0.40, 0.018], position: [-0.285, 0.26, -0.181], color: '#5a4632', roughness: 0.5, part: 'door-front-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.555, 0.40, 0.018], position: [0.285, 0.26, -0.181], color: '#5a4632', roughness: 0.5, part: 'door-front-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.40, 0.012], position: [0, 0.26, -0.188], color: '#382b22', part: 'door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.10, 0.014, 0.012], position: [0, 0.40, -0.188], color: '#382b22', part: 'drawer-seam', materialRole: 'door_seam' },
      ...[-0.285, 0.285].map((x, i) => ({ shape: 'box' as const, size: [0.10, 0.018, 0.016] as [number, number, number], position: [x, 0.43, -0.192] as [number, number, number], color: '#b08a4f', metalness: 0.8, roughness: 0.3, part: `door-pull-${i + 1}`, materialRole: 'hardware' })),
    ],
  },
  {
    // Y264N01 同系列0.58m模块 580×380×500mm，东墙单模块版；局部 -z 为正面，
    // rotation=90 后柜门朝西客厅。比原东墙浅木低柜占位（1.05m）窄近一半，大小关系如实呈现。
    type: 'yuanshi_low_module_058',
    parts: [
      { shape: 'box', size: [0.58, 0.46, 0.36], position: [0, 0.25, 0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.58, 0.02, 0.38], position: [0, 0.49, 0], color: '#654b37', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.52, 0.04, 0.32], position: [0, 0.02, 0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.52, 0.40, 0.018], position: [0, 0.26, -0.181], color: '#5a4632', roughness: 0.5, part: 'door-front', materialRole: 'door_front' },
    ],
  },
  {
    // K182F02 黑胡桃九斗柜 1600×400×755mm（3列×3行抽屉）；局部 -z 为正面，
    // rotation=270 后长边沿世界 z、抽屉朝东客厅。暂置西墙北段原高柜位（南段空位1.45m放不下）。
    type: 'yuanshi_chest_160',
    parts: [
      { shape: 'box', size: [1.60, 0.695, 0.38], position: [0, 0.3875, 0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.60, 0.02, 0.40], position: [0, 0.745, 0], color: '#654b37', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.52, 0.04, 0.34], position: [0, 0.02, 0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      ...[-0.525, 0, 0.525].flatMap((x, col) => [0.165, 0.39, 0.615].map((y, row) => ({ shape: 'box' as const, size: [0.495, 0.20, 0.018] as [number, number, number], position: [x, y, -0.191] as [number, number, number], color: '#5a4632', roughness: 0.5, part: `drawer-front-c${col + 1}r${row + 1}`, materialRole: 'drawer_front' }))),
      ...[-0.525, 0, 0.525].flatMap((x, col) => [0.165, 0.39, 0.615].map((y, row) => ({ shape: 'box' as const, size: [0.09, 0.016, 0.014] as [number, number, number], position: [x, y, -0.198] as [number, number, number], color: '#b08a4f', metalness: 0.8, roughness: 0.3, part: `drawer-pull-c${col + 1}r${row + 1}`, materialRole: 'hardware' }))),
    ],
  },
  {
    // 北美黑胡桃床头柜 400×365×475mm 带腿款（腿高0.10m为产品图比例估算、非实核）；
    // 局部 +z 为正面（客房 rotation=270 朝西、儿童房 rotation=90 朝东，与原落地占位同向）。
    type: 'yuanshi_bedside_400',
    parts: [
      ...[-0.165, 0.165].flatMap((x) => [-0.145, 0.145].map((z) => ({ shape: 'box' as const, size: [0.035, 0.10, 0.035] as [number, number, number], position: [x, 0.05, z] as [number, number, number], color: '#3a2f26', roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
      { shape: 'box', size: [0.40, 0.355, 0.345], position: [0, 0.2875, -0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.40, 0.02, 0.365], position: [0, 0.465, 0], color: '#654b37', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.34, 0.14, 0.018], position: [0, 0.375, 0.1735], color: '#5a4632', roughness: 0.5, part: 'drawer-front', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.09, 0.016, 0.014], position: [0, 0.375, 0.180], color: '#765334', metalness: 0.75, roughness: 0.3, part: 'drawer-pull', materialRole: 'hardware' },
      { shape: 'box', size: [0.34, 0.15, 0.014], position: [0, 0.205, 0.166], color: '#382b22', roughness: 0.65, part: 'open-shelf-back', materialRole: 'back_panel' },
    ],
  },
  {
    // K03LL3807 黑胡桃藤编门三门鞋柜 1200×350×1000mm；局部 +z 为正面（藤编门浅藤色），
    // rotation=270 后长边沿世界 z、柜门朝西（入户花园东侧）。
    type: 'yuanshi_shoe_120',
    parts: [
      { shape: 'box', size: [1.20, 0.94, 0.33], position: [0, 0.51, -0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.20, 0.02, 0.35], position: [0, 0.99, 0], color: '#654b37', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.12, 0.04, 0.29], position: [0, 0.02, -0.01], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      ...[-0.395, 0, 0.395].map((x, i) => ({ shape: 'box' as const, size: [0.365, 0.84, 0.018] as [number, number, number], position: [x, 0.52, 0.166] as [number, number, number], color: '#c9a86a', roughness: 0.85, part: `rattan-door-${i + 1}`, materialRole: 'door_front' })),
      ...[-0.395, 0, 0.395].map((x, i) => ({ shape: 'box' as const, size: [0.07, 0.016, 0.014] as [number, number, number], position: [x, 0.88, 0.173] as [number, number, number], color: '#765334', metalness: 0.75, roughness: 0.3, part: `door-pull-${i + 1}`, materialRole: 'hardware' })),
    ],
  },
  {
    // 泊野 K03BB3939 黑胡桃低铺 外径1819×2080mm、床头高950mm；局部 -z 为床头
    // （rotation=270 后床头朝东贴东墙，与原 bed_180 同向）。低铺平台+26cm床垫色块。
    type: 'yuanshi_bed_180_low',
    parts: [
      { shape: 'box', size: [1.819, 0.20, 2.08], position: [0, 0.10, 0], color: '#4a382a', roughness: 0.55, part: 'walnut-low-platform', materialRole: 'frame' },
      { shape: 'box', size: [1.80, 0.26, 2.00], position: [0, 0.33, 0.02], color: '#e8e2d6', roughness: 0.9, part: 'mattress-26cm', materialRole: 'upholstery' },
      { shape: 'box', size: [1.819, 0.95, 0.06], position: [0, 0.475, -1.01], color: '#5a4632', roughness: 0.5, part: 'walnut-headboard', materialRole: 'frame' },
      { shape: 'box', size: [1.70, 0.12, 0.50], position: [0, 0.50, -0.72], color: '#f2ede2', roughness: 0.95, part: 'pillows', materialRole: 'upholstery' },
    ],
  },

  {
    // K99Q03 黑胡桃岩板移门餐边柜 1500×450×900mm；局部 -z 为正面（移门），
    // rotation=90 后长边沿世界 z、门朝东餐厅。无电力轨道，墙上4插座在柜后（摆位留拉出缝）。
    type: 'yuanshi_sideboard_150',
    parts: [
      { shape: 'box', size: [1.50, 0.84, 0.43], position: [0, 0.45, -0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      // 浅色岩板台面：与深胡桃柜身拉开明度（洞石米白）
      { shape: 'box', size: [1.50, 0.035, 0.45], position: [0, 0.8825, 0], color: '#ece5d8', roughness: 0.3, part: 'rock-slab-top', materialRole: 'countertop' },
      // 上排三抽屉：抽面+深缝+黄铜拉手
      ...[-0.49, 0, 0.49].map((x, i) => ({ shape: 'box' as const, size: [0.46, 0.15, 0.018] as [number, number, number], position: [x, 0.775, 0.216] as [number, number, number], color: '#654b37', roughness: 0.5, part: `drawer-front-${i + 1}`, materialRole: 'drawer_front' })),
      ...[-0.49, 0, 0.49].map((x, i) => ({ shape: 'box' as const, size: [0.10, 0.018, 0.016] as [number, number, number], position: [x, 0.775, 0.228] as [number, number, number], color: '#b08a4f', metalness: 0.8, roughness: 0.3, part: `drawer-pull-${i + 1}`, materialRole: 'hardware' })),
      // 下排长虹玻璃移门：胡桃木框+半透浅玻璃面+竖向凹槽条（长虹纹示意），两扇错轨
      { shape: 'box', size: [0.72, 0.60, 0.016], position: [-0.37, 0.38, 0.218], color: '#cfe0da', roughness: 0.25, part: 'fluted-glass-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.72, 0.60, 0.016], position: [0.37, 0.38, 0.206], color: '#bccfc6', roughness: 0.25, part: 'fluted-glass-door-right', materialRole: 'door_front' },
      ...[-0.37, 0.37].flatMap((cx, d) => [-0.30, -0.18, -0.06, 0.06, 0.18, 0.30].map((dx, i) => ({ shape: 'box' as const, size: [0.014, 0.56, 0.008] as [number, number, number], position: [cx + dx, 0.38, d === 0 ? 0.228 : 0.216] as [number, number, number], color: '#8fa89c', roughness: 0.4, part: `fluted-rib-${d + 1}-${i + 1}`, materialRole: 'door_front' }))),
      ...[-0.37, 0.37].flatMap((cx, d) => [-0.345, 0.345].map((dx, i) => ({ shape: 'box' as const, size: [0.03, 0.60, 0.02] as [number, number, number], position: [cx + dx, 0.38, d === 0 ? 0.22 : 0.208] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `door-frame-${d + 1}-${i + 1}`, materialRole: 'frame' }))),
      { shape: 'box', size: [1.42, 0.04, 0.37], position: [0, 0.02, -0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
    ],
  },
  {
    // K182F05 八斗柜 1312×400×949mm，抽屉面黑胡桃+柜体烟熏橡木（混材，柜体灰棕深色区分）；
    // 局部 -z 为正面，rotation=270 后抽屉朝东。与九斗柜1600×755西墙高低阶梯。
    type: 'yuanshi_chest_131',
    parts: [
      { shape: 'box', size: [1.312, 0.889, 0.38], position: [0, 0.4845, 0.01], color: '#4f4238', roughness: 0.6, part: 'smoked-oak-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.312, 0.02, 0.40], position: [0, 0.939, 0], color: '#5a4632', roughness: 0.5, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.23, 0.04, 0.34], position: [0, 0.02, 0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      ...[-0.325, 0.325].flatMap((x, col) => [0.145, 0.355, 0.565, 0.775].map((y, row) => ({ shape: 'box' as const, size: [0.61, 0.19, 0.018] as [number, number, number], position: [x, y, -0.191] as [number, number, number], color: '#5a4632', roughness: 0.5, part: `walnut-drawer-c${col + 1}r${row + 1}`, materialRole: 'drawer_front' }))),
      ...[-0.325, 0.325].flatMap((x, col) => [0.145, 0.355, 0.565, 0.775].map((y, row) => ({ shape: 'box' as const, size: [0.09, 0.016, 0.014] as [number, number, number], position: [x, y, -0.198] as [number, number, number], color: '#b08a4f', metalness: 0.8, roughness: 0.3, part: `drawer-pull-c${col + 1}r${row + 1}`, materialRole: 'hardware' }))),
    ],
  },
  {
    // 黑胡桃圆边几 Ø500×540mm，沙发边。
    type: 'yuanshi_side_table_050',
    parts: [
      { shape: 'cylinder', size: [0.25, 0.03, 0.50], position: [0, 0.525, 0], color: '#5a4632', roughness: 0.5, part: 'round-top', materialRole: 'countertop' },
      { shape: 'cylinder', size: [0.03, 0.48, 0.06], position: [0, 0.27, 0], color: '#4a382a', roughness: 0.55, part: 'stem', materialRole: 'cabinet_body' },
      { shape: 'cylinder', size: [0.18, 0.03, 0.36], position: [0, 0.015, 0], color: '#382b22', roughness: 0.6, part: 'base', materialRole: 'plinth' },
    ],
  },
  {
    // Y154E03 胡桃色白蜡木衣柜 1330×570×2200mm（胡桃色非真黑胡桃，浅一档 #8a6545）；
    // 成品替代通顶定制：侧缝/顶空如实呈现、不加填缝板。局部 -z 为正面（平开门）。
    type: 'yuanshi_wardrobe_133',
    parts: [
      { shape: 'box', size: [1.33, 2.20, 0.55], position: [0, 1.10, 0.01], color: '#8a6545', roughness: 0.6, part: 'walnut-color-carcass', materialRole: 'cabinet_body' },
      ...[-0.498, -0.166, 0.166, 0.498].map((x, i) => ({ shape: 'box' as const, size: [0.315, 2.08, 0.018] as [number, number, number], position: [x, 1.12, -0.276] as [number, number, number], color: '#96754f', roughness: 0.55, part: `swing-door-${i + 1}`, materialRole: 'door_front' })),
      ...[-0.35, -0.02, 0.31].map((x, i) => ({ shape: 'box' as const, size: [0.014, 0.28, 0.014] as [number, number, number], position: [x, 1.05, -0.29] as [number, number, number], color: '#765334', metalness: 0.75, roughness: 0.3, part: `door-pull-${i + 1}`, materialRole: 'hardware' })),
    ],
  },
  {
    // Q13EE2500 胡桃色橡胶木推拉门衣柜 1800×620×2200mm（胡桃色浅一档）；局部 -z 为正面。
    type: 'yuanshi_wardrobe_slide_180',
    parts: [
      { shape: 'box', size: [1.80, 2.20, 0.60], position: [0, 1.10, 0.01], color: '#8a6545', roughness: 0.6, part: 'walnut-color-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.88, 2.08, 0.018], position: [-0.45, 1.12, -0.301], color: '#96754f', roughness: 0.55, part: 'sliding-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.88, 2.08, 0.018], position: [0.45, 1.12, -0.291], color: '#a07a52', roughness: 0.55, part: 'sliding-door-right', materialRole: 'door_front' },
    ],
  },
  {
    // 电动升降桌 黑胡桃桌面1600×650mm，桌面高按750建模（升降柱示意）；局部 +z 为座位侧。
    type: 'yuanshi_lift_desk_160',
    parts: [
      { shape: 'box', size: [1.60, 0.04, 0.65], position: [0, 0.73, 0], color: '#5a4632', roughness: 0.5, part: 'walnut-desktop', materialRole: 'countertop' },
      ...[-0.68, 0.68].map((x, i) => ({ shape: 'box' as const, size: [0.09, 0.68, 0.09] as [number, number, number], position: [x, 0.37, 0] as [number, number, number], color: '#3a3a3a', metalness: 0.6, roughness: 0.4, part: `lift-column-${i + 1}`, materialRole: 'fixture_metal' })),
      ...[-0.68, 0.68].map((x, i) => ({ shape: 'box' as const, size: [0.09, 0.03, 0.55] as [number, number, number], position: [x, 0.015, 0] as [number, number, number], color: '#3a3a3a', metalness: 0.6, roughness: 0.4, part: `lift-foot-${i + 1}`, materialRole: 'fixture_metal' })),
    ],
  },
  {
    // K182X04 黑胡桃学习桌 1200×560×750mm；局部 +z 为座位侧。
    type: 'yuanshi_desk_120',
    parts: [
      { shape: 'box', size: [1.20, 0.04, 0.56], position: [0, 0.73, 0], color: '#5a4632', roughness: 0.5, part: 'desktop', materialRole: 'countertop' },
      ...[-0.54, 0.54].flatMap((x) => [-0.22, 0.22].map((z) => ({ shape: 'box' as const, size: [0.05, 0.71, 0.05] as [number, number, number], position: [x, 0.355, z] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
      { shape: 'box', size: [1.02, 0.10, 0.02], position: [0, 0.64, -0.24], color: '#4a382a', roughness: 0.55, part: 'modesty-panel', materialRole: 'back_panel' },
    ],
  },
  {
    // 黑胡桃藤编椅 470×590×815mm；局部 -z 为椅背（与 dining_chair 同口径）。
    type: 'yuanshi_chair',
    parts: [
      ...[-0.19, 0.19].flatMap((x) => [-0.24, 0.24].map((z) => ({ shape: 'box' as const, size: [0.04, 0.45, 0.04] as [number, number, number], position: [x, 0.225, z] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
      { shape: 'box', size: [0.47, 0.05, 0.50], position: [0, 0.465, 0.02], color: '#c9a86a', roughness: 0.85, part: 'rattan-seat', materialRole: 'upholstery' },
      ...[-0.19, 0.19].map((x, i) => ({ shape: 'box' as const, size: [0.04, 0.38, 0.04] as [number, number, number], position: [x, 0.64, -0.26] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `back-post-${i + 1}`, materialRole: 'frame' })),
      { shape: 'box', size: [0.42, 0.30, 0.025], position: [0, 0.66, -0.26], color: '#dec08a', roughness: 0.9, part: 'rattan-back', materialRole: 'upholstery' },
      ...[-0.15, -0.09, -0.03, 0.03, 0.09, 0.15].map((x, i) => ({ shape: 'box' as const, size: [0.016, 0.28, 0.01] as [number, number, number], position: [x, 0.66, -0.245] as [number, number, number], color: '#b98f4e', roughness: 0.9, part: `rattan-weave-${i + 1}`, materialRole: 'upholstery' })),
      { shape: 'box', size: [0.42, 0.045, 0.04], position: [0, 0.815, -0.26], color: '#4a382a', roughness: 0.55, part: 'back-top-rail', materialRole: 'frame' },
    ],
  },
  {
    // 2026-12-20 黑胡桃伸缩梳妆台包络定版（水电定点位，家具后找）：总长1236×深400；
    // 桌面1000双抽×760高（南段局部+x），斗柜360×340×605北端（局部-x）兼床头柜，露台面236；
    // 镜560×360+置物架360×400。局部-z靠墙，rotation=270后局部-x朝北。
    type: 'yuanshi_dressing_1236',
    parts: [
      { shape: 'box', size: [0.36, 0.575, 0.32], position: [-0.438, 0.3025, -0.03], color: '#4a382a', roughness: 0.6, part: 'walnut-chest', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.36, 0.03, 0.34], position: [-0.438, 0.59, -0.03], color: '#5a4632', roughness: 0.5, part: 'chest-top', materialRole: 'countertop' },
      ...[0.12, 0.30, 0.48].map((y, i) => ({ shape: 'box' as const, size: [0.32, 0.15, 0.018] as [number, number, number], position: [-0.438, y, 0.14] as [number, number, number], color: '#5d4836', roughness: 0.55, part: `chest-drawer-${i + 1}`, materialRole: 'drawer_front' })),
      { shape: 'box', size: [1.00, 0.035, 0.40], position: [0.118, 0.7425, 0], color: '#5a4632', roughness: 0.5, part: 'walnut-desktop', materialRole: 'countertop' },
      { shape: 'box', size: [0.94, 0.14, 0.36], position: [0.118, 0.65, 0], color: '#4a382a', roughness: 0.6, part: 'desk-drawer-box', materialRole: 'cabinet_body' },
      ...[-0.12, 0.36].map((x, i) => ({ shape: 'box' as const, size: [0.44, 0.11, 0.018] as [number, number, number], position: [x, 0.65, 0.19] as [number, number, number], color: '#5d4836', roughness: 0.55, part: `desk-drawer-${i + 1}`, materialRole: 'drawer_front' })),
      ...[[0.56, 0.16], [0.56, -0.16]].map(([x, z], i) => ({ shape: 'box' as const, size: [0.045, 0.58, 0.045] as [number, number, number], position: [x, 0.29, z] as [number, number, number], color: '#4a382a', roughness: 0.6, part: `desk-leg-${i + 1}`, materialRole: 'cabinet_foot' })),
      { shape: 'box', size: [0.56, 0.36, 0.03], position: [-0.02, 0.98, -0.17], color: '#dfe8e4', roughness: 0.1, metalness: 0.4, part: 'mirror-560x360', materialRole: 'mirror' },
      { shape: 'box', size: [0.36, 0.40, 0.15], position: [0.42, 0.96, -0.11], color: '#4a382a', roughness: 0.6, part: 'shelf-360x400', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.32, 0.02, 0.13], position: [0.42, 0.96, -0.10], color: '#5d4836', roughness: 0.55, part: 'shelf-board', materialRole: 'drawer_front' },
    ],
  },
  {
    // 胡桃色橡木框雪尼尔小麦色沙发 2800×940×930mm；局部 -z 为靠背（与 sofa_3seat 同口径，
    // rotation=90 后靠背朝西、座面朝东电视）。
    type: 'yuanshi_sofa_280',
    parts: [
      { shape: 'box', size: [2.80, 0.38, 0.94], position: [0, 0.28, 0], color: '#d8c49a', roughness: 0.95, part: 'chenille-base', materialRole: 'upholstery' },
      { shape: 'box', size: [2.80, 0.52, 0.22], position: [0, 0.67, -0.36], color: '#d8c49a', roughness: 0.95, part: 'chenille-back', materialRole: 'upholstery' },
      { shape: 'box', size: [0.20, 0.30, 0.94], position: [-1.30, 0.62, 0], color: '#8a6545', roughness: 0.6, part: 'oak-arm-left', materialRole: 'frame' },
      { shape: 'box', size: [0.20, 0.30, 0.94], position: [1.30, 0.62, 0], color: '#8a6545', roughness: 0.6, part: 'oak-arm-right', materialRole: 'frame' },
      ...[-0.62, 0.62].map((x, i) => ({ shape: 'rounded_box' as const, size: [1.16, 0.16, 0.62] as [number, number, number], cornerRadius: 0.05, position: [x, 0.52, 0.10] as [number, number, number], color: '#e8dbc2', roughness: 0.95, part: `seat-cushion-${i + 1}`, materialRole: 'upholstery' })),
      ...[-0.62, 0.62].map((x, i) => ({ shape: 'rounded_box' as const, size: [1.14, 0.42, 0.16] as [number, number, number], cornerRadius: 0.06, position: [x, 0.72, -0.22] as [number, number, number], color: '#e2d2b6', roughness: 0.95, part: `back-cushion-${i + 1}`, materialRole: 'upholstery' })),
      { shape: 'box', size: [0.025, 0.14, 0.58], position: [0, 0.52, 0.10], color: '#b8a37e', roughness: 0.95, part: 'seat-cushion-seam', materialRole: 'upholstery' },
      { shape: 'box', size: [0.025, 0.40, 0.14], position: [0, 0.72, -0.22], color: '#b8a37e', roughness: 0.95, part: 'back-cushion-seam', materialRole: 'upholstery' },
      ...[-1.28, 1.28].flatMap((x) => [-0.38, 0.38].map((z) => ({ shape: 'box' as const, size: [0.06, 0.10, 0.06] as [number, number, number], position: [x, 0.05, z] as [number, number, number], color: '#8a6545', roughness: 0.6, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
    ],
  },
  {
    // 脚凳 500×500×300mm 雪尼尔小麦色。
    type: 'yuanshi_footstool_500',
    parts: [
      { shape: 'rounded_box', size: [0.50, 0.24, 0.50], cornerRadius: 0.05, position: [0, 0.18, 0], color: '#d8c49a', roughness: 0.95, part: 'chenille-ottoman', materialRole: 'upholstery' },
      ...[-0.20, 0.20].flatMap((x) => [-0.20, 0.20].map((z) => ({ shape: 'box' as const, size: [0.05, 0.07, 0.05] as [number, number, number], position: [x, 0.035, z] as [number, number, number], color: '#8a6545', roughness: 0.6, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
    ],
  },
  {
    // 源氏木语【团聚】柏林系列 H0750 胡桃色橡木圆桌 Ø1100×750mm（2026-12-20业主选定）：
    // 四条独立实木圆腿、粗约60mm、八字外撇向下收细，无中柱无下横撑；胡桃色为橡木饰面、浅于真黑胡桃一档。
    type: 'yuanshi_dining_round_110',
    parts: [
      { shape: 'cylinder', size: [0.55, 0.035, 0.55], position: [0, 0.7325, 0], segments: 48, color: '#7d5a3c', roughness: 0.5, part: 'round-top', materialRole: 'countertop' },
      { shape: 'cylinder', size: [0.42, 0.07, 0.42], position: [0, 0.68, 0], segments: 48, color: '#6f4f34', roughness: 0.55, part: 'apron', materialRole: 'frame' },
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ shape: 'frustum' as const, size: [0.02, 0.72, 0.03] as [number, number, number], position: [sx * 0.39, 0.363, sz * 0.39] as [number, number, number], rotation: [sz * 0.083, 0, -sx * 0.083] as [number, number, number], segments: 16, color: '#6f4f34', roughness: 0.55, part: `splayed-leg-${sx < 0 ? 'west' : 'east'}-${sz < 0 ? 'north' : 'south'}`, materialRole: 'cabinet_foot' }))),
    ],
  },
  {
    // 源氏木语 H00S12 胡桃色圆弧餐椅：无扶手、弧形顶靠背横档+双靠背柱、实木成型座面无软包、
    // 四条外撇收细腿；页面未公布宽深高/座高，按460×540×800mm、座高450常规包络估算建模，待客服确认。
    // 局部 -z 为椅背（与 yuanshi_chair 同口径）。
    type: 'yuanshi_arc_chair_h00s12',
    parts: [
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ shape: 'frustum' as const, size: [0.016, 0.45, 0.022] as [number, number, number], position: [sx * 0.20, 0.227, sz * 0.205] as [number, number, number], rotation: [sz * 0.06, 0, -sx * 0.045] as [number, number, number], segments: 12, color: '#6f4f34', roughness: 0.55, part: `leg-${sx < 0 ? 'left' : 'right'}-${sz < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' }))),
      { shape: 'rounded_box', size: [0.46, 0.035, 0.44], cornerRadius: 0.015, position: [0, 0.445, 0.02], color: '#7d5a3c', roughness: 0.55, part: 'solid-wood-seat', materialRole: 'frame' },
      ...[-0.19, 0.19].map((x, i) => ({ shape: 'box' as const, size: [0.035, 0.36, 0.03] as [number, number, number], position: [x, 0.61, -0.225] as [number, number, number], rotation: [-0.08, 0, 0] as [number, number, number], color: '#6f4f34', roughness: 0.55, part: `back-post-${i + 1}`, materialRole: 'frame' })),
      { shape: 'tube', size: [0.44, 0.05, 0.05], points: [[-0.21, 0.735, -0.24], [-0.10, 0.77, -0.265], [0, 0.78, -0.275], [0.10, 0.77, -0.265], [0.21, 0.735, -0.24]], radius: 0.022, segments: 24, radialSegments: 10, color: '#7d5a3c', roughness: 0.55, part: 'arc-top-rail', materialRole: 'frame' },
      { shape: 'tube', size: [0.40, 0.04, 0.04], points: [[-0.19, 0.645, -0.235], [-0.09, 0.67, -0.255], [0, 0.678, -0.262], [0.09, 0.67, -0.255], [0.19, 0.645, -0.235]], radius: 0.016, segments: 24, radialSegments: 10, color: '#6f4f34', roughness: 0.55, part: 'arc-mid-rail', materialRole: 'frame' },
    ],
  },
  {
    // 泊野1.5m 外径1519×2080mm（暂缓采购只试摆）；局部 -z 为床头（rotation=90 后床头朝西墙）。
    type: 'yuanshi_bed_150_low',
    parts: [
      { shape: 'box', size: [1.519, 0.20, 2.08], position: [0, 0.10, 0], color: '#4a382a', roughness: 0.55, part: 'walnut-low-platform', materialRole: 'frame' },
      { shape: 'box', size: [1.50, 0.22, 2.00], position: [0, 0.31, 0.02], color: '#e8e2d6', roughness: 0.9, part: 'mattress', materialRole: 'upholstery' },
      { shape: 'box', size: [1.519, 0.95, 0.06], position: [0, 0.475, -1.01], color: '#5a4632', roughness: 0.5, part: 'walnut-headboard', materialRole: 'frame' },
      { shape: 'box', size: [1.30, 0.12, 0.45], position: [0, 0.47, -0.72], color: '#f2ede2', roughness: 0.95, part: 'pillow', materialRole: 'upholstery' },
    ],
  },


  {
    // 星移K182B02 真黑胡桃宽边框2m外径2090x2170mm（天猫实核，H09BB0004同架同尺寸）；
    // 局部 -z 为床头（rotation=270 后床头朝东墙）。
    type: 'yuanshi_bed_200_wide',
    parts: [
      { shape: 'box', size: [2.09, 0.22, 2.17], position: [0, 0.11, 0], color: '#4a382a', roughness: 0.55, part: 'wide-walnut-frame', materialRole: 'frame' },
      { shape: 'box', size: [2.00, 0.24, 2.00], position: [0, 0.34, 0.03], color: '#e8e2d6', roughness: 0.9, part: 'mattress-2000', materialRole: 'upholstery' },
      { shape: 'box', size: [2.09, 0.95, 0.08], position: [0, 0.475, -1.045], color: '#5a4632', roughness: 0.5, part: 'walnut-headboard', materialRole: 'frame' },
      { shape: 'box', size: [1.60, 0.12, 0.45], position: [0, 0.52, -0.72], color: '#f2ede2', roughness: 0.95, part: 'pillows', materialRole: 'upholstery' },
    ],
  },

  {
    // K99Q03 移门下柜+上架洞洞板高柜 1500×450×2000mm（成品实核外径，不放大）；
    // 下柜与矮柜版同尺寸（台面900），上架：顶玻璃移门柜+开放层+洞洞板背板+电力轨道示意。
    // 台面净高为示意（页面未标）：开放层底1.42m，咖啡机顶1.205/饮水机顶1.18，余215/240mm待客服确认。
    type: 'yuanshi_sideboard_tall_150',
    parts: [
      { shape: 'box', size: [1.50, 0.84, 0.43], position: [0, 0.45, -0.01], color: '#4a382a', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.50, 0.035, 0.45], position: [0, 0.8825, 0], color: '#ece5d8', roughness: 0.3, part: 'rock-slab-top', materialRole: 'countertop' },
      ...[-0.49, 0, 0.49].map((x, i) => ({ shape: 'box' as const, size: [0.46, 0.15, 0.018] as [number, number, number], position: [x, 0.775, 0.216] as [number, number, number], color: '#654b37', roughness: 0.5, part: `drawer-front-${i + 1}`, materialRole: 'drawer_front' })),
      ...[-0.49, 0, 0.49].map((x, i) => ({ shape: 'box' as const, size: [0.10, 0.018, 0.016] as [number, number, number], position: [x, 0.775, 0.228] as [number, number, number], color: '#b08a4f', metalness: 0.8, roughness: 0.3, part: `drawer-pull-${i + 1}`, materialRole: 'hardware' })),
      { shape: 'box', size: [0.72, 0.60, 0.016], position: [-0.37, 0.38, 0.218], color: '#cfe0da', roughness: 0.25, part: 'fluted-glass-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.72, 0.60, 0.016], position: [0.37, 0.38, 0.206], color: '#bccfc6', roughness: 0.25, part: 'fluted-glass-door-right', materialRole: 'door_front' },
      ...[-0.37, 0.37].flatMap((cx, d) => [-0.30, -0.18, -0.06, 0.06, 0.18, 0.30].map((dx, i) => ({ shape: 'box' as const, size: [0.014, 0.56, 0.008] as [number, number, number], position: [cx + dx, 0.38, d === 0 ? 0.228 : 0.216] as [number, number, number], color: '#8fa89c', roughness: 0.4, part: `fluted-rib-${d + 1}-${i + 1}`, materialRole: 'door_front' }))),
      { shape: 'box', size: [1.42, 0.04, 0.37], position: [0, 0.02, -0.02], color: '#382b22', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      // 上架侧板/顶板（深0.32，浅于下柜450，如实退台）
      ...[-0.735, 0.735].map((x, i) => ({ shape: 'box' as const, size: [0.03, 1.10, 0.32] as [number, number, number], position: [x, 1.45, -0.065] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `upper-side-${i + 1}`, materialRole: 'end_panel' })),
      { shape: 'box', size: [1.50, 0.03, 0.32], position: [0, 1.985, -0.065], color: '#654b37', roughness: 0.5, part: 'upper-top', materialRole: 'countertop' },
      // 洞洞板背板（台面900至开放层底1.42）+孔阵示意
      { shape: 'box', size: [1.44, 0.52, 0.018], position: [0, 1.16, -0.205], color: '#6a503b', roughness: 0.7, part: 'pegboard-back', materialRole: 'back_panel' },
      ...Array.from({ length: 13 }, (_, i) => -0.66 + i * 0.11).flatMap((x, i) => [0.98, 1.08, 1.18, 1.28, 1.38].map((y, j) => ({ shape: 'box' as const, size: [0.018, 0.018, 0.006] as [number, number, number], position: [x, y, -0.194] as [number, number, number], color: '#2e2119', part: `peg-hole-${i + 1}-${j + 1}`, materialRole: 'back_panel' }))),
      // 电力轨道：开放层底下方横轨+2适配器示意
      { shape: 'box', size: [1.20, 0.035, 0.03], position: [0, 1.395, -0.16], color: '#2b2b2b', metalness: 0.5, roughness: 0.4, part: 'power-rail', materialRole: 'fixture_metal' },
      ...[-0.35, 0.25].map((x, i) => ({ shape: 'box' as const, size: [0.07, 0.07, 0.045] as [number, number, number], position: [x, 1.36, -0.155] as [number, number, number], color: '#444444', metalness: 0.4, roughness: 0.4, part: `rail-adapter-${i + 1}`, materialRole: 'fixture_metal' })),
      // 开放层板（底1.42）+顶玻璃移门柜（1.62–1.97）
      { shape: 'box', size: [1.44, 0.025, 0.30], position: [0, 1.4325, -0.065], color: '#654b37', roughness: 0.5, part: 'open-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [1.44, 0.025, 0.30], position: [0, 1.6075, -0.065], color: '#654b37', roughness: 0.5, part: 'upper-cabinet-bottom', materialRole: 'shelf' },
      { shape: 'box', size: [0.70, 0.34, 0.014], position: [-0.365, 1.795, 0.088], color: '#cfe0da', roughness: 0.25, part: 'upper-glass-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.70, 0.34, 0.014], position: [0.365, 1.795, 0.078], color: '#bccfc6', roughness: 0.25, part: 'upper-glass-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [1.30, 0.015, 0.02], position: [0, 1.635, 0.07], color: '#ffe9c4', roughness: 0.4, part: 'upper-light-strip', materialRole: 'fixture_metal' },
    ],
  },
  {
    // H05YY2002 格子柜 700×230×1770mm 开放格（南洋金檀胡桃色，非真黑胡桃，浅一档）；
    // 深230如实浅于邻柜，上墙防倾倒（标注在house.yaml note）。局部-z为正面，rotation=270朝东。
    type: 'yuanshi_grid_070',
    parts: [
      ...[-0.335, 0.335].map((x, i) => ({ shape: 'box' as const, size: [0.03, 1.77, 0.23] as [number, number, number], position: [x, 0.885, 0] as [number, number, number], color: '#8a6545', roughness: 0.6, part: `side-${i + 1}`, materialRole: 'end_panel' })),
      { shape: 'box', size: [0.70, 0.03, 0.23], position: [0, 1.755, 0], color: '#96754f', roughness: 0.55, part: 'top', materialRole: 'countertop' },
      { shape: 'box', size: [0.70, 0.03, 0.23], position: [0, 0.015, 0], color: '#8a6545', roughness: 0.6, part: 'bottom', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.64, 1.71, 0.015], position: [0, 0.885, 0.105], color: '#765334', roughness: 0.65, part: 'back', materialRole: 'back_panel' },
      ...[0.45, 0.885, 1.32].map((y, i) => ({ shape: 'box' as const, size: [0.64, 0.025, 0.20] as [number, number, number], position: [0, y, -0.005] as [number, number, number], color: '#96754f', roughness: 0.55, part: `shelf-${i + 1}`, materialRole: 'shelf' })),
      { shape: 'box', size: [0.025, 1.71, 0.20], position: [0, 0.885, -0.005], color: '#8a6545', roughness: 0.6, part: 'divider', materialRole: 'end_panel' },
    ],
  },
  {
    // H295N01 卡门柜模块组合 1160×380×500mm（2×580模块，中缝示意，橡木胡桃色浅一档）；局部-z正面
    type: 'yuanshi_module_combo_116',
    parts: [
      { shape: 'box', size: [1.16, 0.46, 0.36], position: [0, 0.25, 0.01], color: '#8a6545', roughness: 0.6, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.16, 0.02, 0.38], position: [0, 0.49, 0], color: '#96754f', roughness: 0.55, part: 'countertop', materialRole: 'countertop' },
      ...[-0.29, 0.29].map((x, i) => ({ shape: 'box' as const, size: [0.54, 0.40, 0.018] as [number, number, number], position: [x, 0.26, -0.181] as [number, number, number], color: '#96754f', roughness: 0.55, part: `module-door-${i + 1}`, materialRole: 'door_front' })),
      { shape: 'box', size: [0.016, 0.44, 0.014], position: [0, 0.26, -0.188], color: '#5f4630', part: 'module-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.08, 0.04, 0.32], position: [0, 0.02, 0.02], color: '#5f4630', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
    ],
  },
  {
    // H49L01 藤编柜 800×350×1000mm（橡木胡桃色+藤编门面）；局部-z正面
    type: 'yuanshi_rattan_cabinet_080',
    parts: [
      { shape: 'box', size: [0.80, 0.94, 0.33], position: [0, 0.51, 0.01], color: '#8a6545', roughness: 0.6, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.80, 0.02, 0.35], position: [0, 0.99, 0], color: '#96754f', roughness: 0.55, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.72, 0.08, 0.29], position: [0, 0.04, 0.02], color: '#5f4630', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      ...[-0.20, 0.20].map((x, i) => ({ shape: 'box' as const, size: [0.36, 0.84, 0.018] as [number, number, number], position: [x, 0.52, -0.166] as [number, number, number], color: '#c9a86a', roughness: 0.85, part: `rattan-door-${i + 1}`, materialRole: 'door_front' })),
      ...[-0.20, 0.20].flatMap((cx, d) => [-0.12, -0.06, 0, 0.06, 0.12].map((dx, i) => ({ shape: 'box' as const, size: [0.014, 0.80, 0.008] as [number, number, number], position: [cx + dx, 0.52, -0.178] as [number, number, number], color: '#b98f4e', roughness: 0.9, part: `rattan-weave-${d + 1}-${i + 1}`, materialRole: 'door_front' }))),
    ],
  },
  {
    // H14NN0000 藤编电视柜 1800×350×440mm（桦木胡桃色+藤编门，沙发后）；局部-z正面，rotation=90朝西
    type: 'yuanshi_rattan_tv_180',
    parts: [
      { shape: 'box', size: [1.80, 0.38, 0.33], position: [0, 0.25, 0.01], color: '#8a6545', roughness: 0.6, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [1.80, 0.02, 0.35], position: [0, 0.43, 0], color: '#96754f', roughness: 0.55, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.72, 0.12, 0.29], position: [0, 0.06, 0.02], color: '#5f4630', roughness: 0.65, part: 'plinth', materialRole: 'plinth' },
      ...[-0.60, 0, 0.60].map((x, i) => ({ shape: 'box' as const, size: [0.56, 0.32, 0.018] as [number, number, number], position: [x, 0.25, -0.166] as [number, number, number], color: '#c9a86a', roughness: 0.85, part: `rattan-door-${i + 1}`, materialRole: 'door_front' })),
      ...[-0.60, 0, 0.60].flatMap((cx, d) => [-0.18, -0.09, 0, 0.09, 0.18].map((dx, i) => ({ shape: 'box' as const, size: [0.014, 0.28, 0.008] as [number, number, number], position: [cx + dx, 0.25, -0.178] as [number, number, number], color: '#b98f4e', roughness: 0.9, part: `rattan-weave-${d + 1}-${i + 1}`, materialRole: 'door_front' }))),
    ],
  },

  {
    // 小银班Y12NN0000电视移动架 ¥1,446.30：含轮包络1270×525×1310mm保守建模
    // （SKU标1140×525×1310、尺寸图含轮总宽1270、参数表高1240不一致）；榉木柜体1080宽
    // +抽屉、不锈钢腿+4万向轮、柜背走线孔高423mm。无防倾倒带，须加装（house.yaml注）。
    // 局部-z为屏面（rotation=96后朝西偏南6°，与原A形架同位同向）。
    type: 'yuanshi_tv_stand_127',
    parts: [
      { shape: 'box', size: [1.45, 0.84, 0.04], position: [0, 0.89, -0.10], color: '#1c1c1e', roughness: 0.35, part: 'tv-screen-65', materialRole: 'fixture_metal' },
      { shape: 'box', size: [1.08, 0.155, 0.32], position: [0, 0.36, 0.02], color: '#c8a878', roughness: 0.6, part: 'beech-cabinet', materialRole: 'cabinet_body' },
      ...[-0.27, 0.27].map((x, i) => ({ shape: 'box' as const, size: [0.50, 0.12, 0.016] as [number, number, number], position: [x, 0.36, -0.148] as [number, number, number], color: '#d4b98c', roughness: 0.55, part: `drawer-front-${i + 1}`, materialRole: 'drawer_front' })),
      { shape: 'box', size: [0.16, 0.05, 0.012], position: [0, 0.423, 0.185], color: '#2e2119', part: 'cable-hole-h423', materialRole: 'back_panel' },
      ...[-0.58, 0.58].flatMap((x) => [-0.20, 0.20].map((z) => ({ shape: 'box' as const, size: [0.035, 0.28, 0.035] as [number, number, number], position: [x, 0.18, z] as [number, number, number], color: '#b8bcc0', metalness: 0.85, roughness: 0.3, part: `stainless-leg-${x < 0 ? 'l' : 'r'}-${z < 0 ? 'f' : 'b'}`, materialRole: 'fixture_metal' }))),
      ...[-0.60, 0.60].flatMap((x) => [-0.21, 0.21].map((z) => ({ shape: 'cylinder' as const, size: [0.035, 0.03, 0.07] as [number, number, number], rotation: [0, 0, Math.PI / 2] as [number, number, number], position: [x, 0.035, z] as [number, number, number], color: '#2b2b2b', roughness: 0.6, part: `caster-${x < 0 ? 'l' : 'r'}-${z < 0 ? 'f' : 'b'}`, materialRole: 'fixture_metal' }))),
      { shape: 'box', size: [0.08, 0.55, 0.05], position: [0, 0.68, 0.02], color: '#b8bcc0', metalness: 0.85, roughness: 0.3, part: 'stainless-mast', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-11 西墙台阶弱化：带腿小花架 + 一盆绿植，放在西墙薄厚段交接 jog（z=8.215）处，
    // 挡住/弱化 100mm 台阶在视线高度的存在感。架子 0.45×0.35m（局部 x 为沿墙宽，rotation=90 后
    // 长边沿世界 z）：四条深胡桃细腿（0.035×0.50m，腿下净空 0.50m、扫地机器人 95mm 可过）+
    // 顶层板 0.45×0.35m（板面 y 0.50m）；板上陶盆 Ø0.28×0.22m + 三团倾斜小叶团（总高约 1.08m，
    // 与电视架置物板小绿植同画法）。全部尺寸为设计值，待实物核对；品牌/价格待选。
    // 不挡高柜门（高柜 z≤6.90，本架 z 7.99–8.44）、不挡西墙两插座（sock_living_tv / high 在 z≈7.70，
    // 本架北缘 z 7.99，叶冠北缘约 8.09）；西过道最窄处仍 ≥0.50m（见 house.yaml 备注）。
    type: 'plant_stand_legged',
    parts: [
      ...[-0.19, 0.19].flatMap((x) => [-0.14, 0.14].map((z) => ({ shape: 'box' as const, size: [0.035, 0.50, 0.035] as [number, number, number], position: [x, 0.25, z] as [number, number, number], color: '#4a382a', roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'front' : 'back'}`, materialRole: 'cabinet_foot' }))),
      { shape: 'box', size: [0.45, 0.025, 0.35], position: [0, 0.5125, 0], color: '#5a4632', roughness: 0.5, part: 'tray', materialRole: 'countertop' },
      { shape: 'cylinder', size: [0.28, 0.22, 0.28], position: [0, 0.635, 0], color: '#c9a86a', roughness: 0.8, part: 'pot', materialRole: 'planter' },
      { shape: 'cylinder', size: [0.03, 0.30, 0.03], position: [0, 0.85, 0], color: '#3a5a3a', roughness: 0.9, part: 'stem', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.30, 0.22, 0.20], cornerRadius: 0.04, position: [0, 0.84, 0], rotation: [0, 0, 0.25], color: '#4c6b45', roughness: 0.9, part: 'plant-low', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.28, 0.22, 0.18], cornerRadius: 0.04, position: [0.06, 1.00, 0.02], rotation: [0.2, 0, -0.2], color: '#58784d', roughness: 0.9, part: 'plant-mid', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.24, 0.20, 0.16], cornerRadius: 0.04, position: [-0.05, 1.14, -0.02], rotation: [-0.2, 0, 0.3], color: '#46653f', roughness: 0.9, part: 'plant-high', materialRole: 'plant' },
    ],
  },
  {
    // 2026-12-12 东墙竖幅中古画 50x90cm，挂东墙北段与落地灯一字排开，色块口径
    type: 'wall_art_vertical_east',
    // 2026-12-14：挂高只留 support.bottom（0.85m）一处——原 offsetY 0.85 复写与声明的 bottom 重复，
    // 且挂墙件的建模底必须等于声明挂高（shared/furniture-support.ts checkSupport）。配方直接按绝对高度起笔。
    parts: [
      { shape: 'box', size: [0.50, 0.90, 0.03], position: [0, 1.30, 0], color: '#4a382a', roughness: 0.5, part: 'frame', materialRole: 'frame' },
      { shape: 'box', size: [0.44, 0.84, 0.01], position: [0, 1.30, -0.02], color: '#f2e9d8', roughness: 0.9, part: 'canvas', materialRole: 'artwork' },
      { shape: 'box', size: [0.16, 0.30, 0.01], position: [-0.08, 1.40, -0.028], color: '#58784d', roughness: 0.9, part: 'leaf-green', materialRole: 'artwork' },
      { shape: 'box', size: [0.12, 0.18, 0.01], position: [0.10, 1.15, -0.028], color: '#c98f3d', roughness: 0.9, part: 'leaf-orange', materialRole: 'artwork' },
    ],
  },
  {
    // 2026-12-11 东墙柜顶：龟背叶玻璃花瓶——透明玻璃柱形瓶 Ø0.16×0.30m + 龟背叶 3 片、
    // 总高约 0.82m（瓶 0.30m + 叶出瓶口约 0.52m）。瓶身是素面透明玻璃、不是长虹玻璃：
    // 不走 fluted_glass（那路会进长虹竖纹 machinery、缺 paneWidth 即报诊断），走标准材质
    // transparent + opacity 0.35（transparent + opacity 快路径，不用 transmission，见 AGENTS.md
    // 渲染性能铁律）；花瓶与叶为设计值，待实物选定。
    // 配方从 y=0 起笔，offsetY 0.48 抬到柜顶，不声明 cabinetHeight。
    type: 'vase_monstera_glass',
    offsetY: 0.50,
    parts: [
      { shape: 'cylinder', size: [0.16, 0.30, 0.16], position: [0, 0.15, 0], color: '#dfe8e4', roughness: 0.08, transparent: true, opacity: 0.35, part: 'vase' },
      { shape: 'cylinder', size: [0.012, 0.30, 0.012], position: [-0.03, 0.42, 0], rotation: [0, 0, 0.12], color: '#3a5a3a', roughness: 0.9, part: 'stem-left', materialRole: 'plant' },
      { shape: 'cylinder', size: [0.012, 0.28, 0.012], position: [0.04, 0.40, 0.01], rotation: [0, 0, -0.15], color: '#3a5a3a', roughness: 0.9, part: 'stem-right', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.20, 0.18, 0.015], cornerRadius: 0.04, position: [-0.05, 0.60, 0], rotation: [0.12, 0, 0.35], color: '#2f4a2f', roughness: 0.9, part: 'leaf-left', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.20, 0.18, 0.015], cornerRadius: 0.04, position: [0.06, 0.66, 0.02], rotation: [-0.08, 0, -0.30], color: '#3a5a3a', roughness: 0.9, part: 'leaf-right', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.17, 0.15, 0.015], cornerRadius: 0.04, position: [0.01, 0.74, -0.02], rotation: [0.18, 0, 0.08], color: '#2f4a2f', roughness: 0.9, part: 'leaf-top', materialRole: 'plant' },
    ],
  },
  {
    // 2026-12-10 软装：客厅编织地毯 2.5×1.8m、低绒 15mm；沙发前正中，沙发前沿压后缘约 10cm；
    // 脚凳与边几站在毯上，扫地机器人上毯待实测确认。地毯不进碰撞代理（平面重叠见 verify-furniture 的 rug 层叠豁免）。
    // 局部长边沿 x；rotation=270 后长边沿世界 z、与沙发同向。
    // 2026-12-10 客厅再设计：底色加深、加 0.08m 宽深色编织边，免得在浅色木纹砖上糊成一块浅渍。
    // 2026-12-11 roam3 评审 P1-1：2.2×1.5m → 2.5×1.8m，颜色再深一档（黄麻本色加深 + 陶土边框），只改尺寸与色块。
    type: 'rug_living',
    parts: [
      { shape: 'box', size: [2.5, 0.015, 1.8], position: [0, 0.0075, 0], color: '#d8c49a', roughness: 0.95, part: 'rug', materialRole: 'upholstery' },
      { shape: 'box', size: [2.5, 0.004, 0.08], position: [0, 0.016, 0.86], color: '#b0703f', roughness: 0.95, part: 'rug-border-north', materialRole: 'upholstery' },
      { shape: 'box', size: [2.5, 0.004, 0.08], position: [0, 0.016, -0.86], color: '#b0703f', roughness: 0.95, part: 'rug-border-south', materialRole: 'upholstery' },
      { shape: 'box', size: [0.08, 0.004, 1.64], position: [1.21, 0.016, 0], color: '#b0703f', roughness: 0.95, part: 'rug-border-east', materialRole: 'upholstery' },
      { shape: 'box', size: [0.08, 0.004, 1.64], position: [-1.21, 0.016, 0], color: '#b0703f', roughness: 0.95, part: 'rug-border-west', materialRole: 'upholstery' },
    ],
  },
  {
    // 2026-12-04 西墙电视墙高柜：1.35×0.35×1.10m，下抽屉+上开架，与南段低柜形成高低层次。
    // 局部 -z 为正面；rotation=270 后长边沿世界 z，柜门朝东客厅。
    // 2026-12-10 客厅再设计：上开架（两层板 + 中隔 + 浅棕）是客厅最丑的一件，改成两扇深胡桃平门
    // （与沙发后低斗柜同色 #5a4632 门 / #4a382a 柜身、无拉手、无开放格）；占位 1.35×0.35×1.10m、
    // id、锚链、MEP 穿线口径全不动，Dec-4 高低层次的体量保留。
    // 2026-12-11 roam3 评审 P0-3：中段开一格开放层板（y 0.63–0.93、高 0.30m，空口不放摆件），把整面棕墙断开；
    // 上段收窄为 0.17m 高一格小柜（两扇短门），下抽屉与外轮廓不动。
    type: 'tv_display_cabinet',
    parts: [
      { shape: 'box', size: [1.31, 0.08, 0.31], position: [0, 0.04, 0], color: '#4f3a2a', part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [1.35, 0.55, 0.35], position: [0, 0.355, 0], color: '#4a382a', roughness: 0.55, part: 'lower-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.64, 0.22, 0.018], position: [-0.34, 0.22, -0.166], color: '#5a4632', roughness: 0.5, part: 'drawer-front-upper', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.64, 0.22, 0.018], position: [0.34, 0.22, -0.166], color: '#5a4632', roughness: 0.5, part: 'drawer-front-upper-right', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.64, 0.22, 0.018], position: [-0.34, 0.48, -0.166], color: '#5a4632', roughness: 0.5, part: 'drawer-front-lower', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.64, 0.22, 0.018], position: [0.34, 0.48, -0.166], color: '#5a4632', roughness: 0.5, part: 'drawer-front-lower-right', materialRole: 'drawer_front' },
      { shape: 'box', size: [1.19, 0.30, 0.025], position: [0, 0.78, 0.15], color: '#503e2e', part: 'open-niche-back', materialRole: 'back_panel' },
      { shape: 'box', size: [1.19, 0.025, 0.30], position: [0, 0.645, 0], color: '#6a503b', part: 'open-niche-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [0.02, 0.30, 0.35], position: [-0.665, 0.78, 0], color: '#4a382a', roughness: 0.55, part: 'open-niche-side-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.02, 0.30, 0.35], position: [0.665, 0.78, 0], color: '#4a382a', roughness: 0.55, part: 'open-niche-side-right', materialRole: 'end_panel' },
      { shape: 'box', size: [1.35, 0.17, 0.35], position: [0, 1.015, 0], color: '#4a382a', roughness: 0.55, part: 'upper-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.64, 0.15, 0.018], position: [-0.34, 1.005, -0.166], color: '#5a4632', roughness: 0.5, part: 'upper-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.64, 0.15, 0.018], position: [0.34, 1.005, -0.166], color: '#5a4632', roughness: 0.5, part: 'upper-door-right', materialRole: 'door_front' },
      // 2026-12-14：门缝件坐回门面所在平面（原 z=-0.178 厚 0.012 前脸到 -0.184，把声明 0.35 的进深顶成 0.359）；
      // x=0 落在两扇 0.64 门之间留出的 40mm 缝里，与门面同面但不 z-fighting。
      { shape: 'box', size: [0.012, 0.15, 0.012], position: [0, 1.005, -0.166], color: '#382b22', part: 'upper-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.35, 0.04, 0.35], position: [0, 1.08, 0], color: '#654b37', roughness: 0.5, part: 'top-panel', materialRole: 'countertop' },
    ],
  },
  {
    // 65 寸挂墙电视。独立于低柜和收纳柜，明确表达“无电视背景墙”方案。
    type: 'tv_65',
    parts: [
      { shape: 'box', size: [1.45, 0.84, 0.07], position: [0, 1.52, 0], color: '#141414', metalness: 0.15, roughness: 0.25, part: 'frame', materialRole: 'tv_frame' },
      { shape: 'box', size: [1.37, 0.77, 0.012], position: [0, 1.52, -0.041], color: '#202b32', metalness: 0.05, roughness: 0.18, part: 'screen', materialRole: 'tv_screen' },
    ],
  },
  {
    // 2026-12-10 半去客厅化：65 寸上不锈钢 A 形带轮移动电视架，固定停西墙、不天天推。
    // 屏 1.45×0.84m（中心 y 1.20、底 0.78m）；两侧各一副真 A 形架：前后斜撑在进深方向张开、
    // 顶端在屏后汇合（y 1.05、z 0）、底端落在沿进深的落地脚上（z ±0.28），不是往左右外撇的两条细腿；
    // 胡桃置物板 1.10×0.34m、厚 40mm（y 0.40，板上放一盆小绿植）+ 屏后挂轨与后横档 + Ø90mm 脚轮四只；
    // 电源线一根藏在架后（x 0.42、z 0.22）。footprint 1.45×0.65m、屏中心、屏底、视距均不动；
    // 脚架深 0.65m、屏底高度为设计值，待实物电视架实测改。局部 -z 为屏面（rotation=270 后朝东客厅；
    // rotation=90 后朝西客厅，2026-12-11 电视东移版停东墙）。
    type: 'tv_65_mobile_stand',
    parts: [
      { shape: 'box', size: [1.45, 0.84, 0.07], position: [0, 1.20, 0], color: '#141414', metalness: 0.15, roughness: 0.25, part: 'frame', materialRole: 'tv_frame' },
      { shape: 'box', size: [1.37, 0.77, 0.012], position: [0, 1.20, -0.041], color: '#202b32', metalness: 0.05, roughness: 0.18, part: 'screen', materialRole: 'tv_screen' },
      // 2026-12-11 roam3 评审 P1-3：电视背面贴一块薄木背板（与改浅木后的东柜同色 #d9c5a5），
      // 只盖背板中部（1.20×0.60m，屏后 z 0.045、挂轨前方，不做满包；不做散热口细节，上下左右各留空）。
      { shape: 'box', size: [1.20, 0.60, 0.015], position: [0, 1.20, 0.045], color: '#d9c5a5', roughness: 0.6, part: 'back-panel', materialRole: 'back_panel' },
      // 屏后挂轨：两副 A 架顶端汇合处，亮不锈钢。
      { shape: 'box', size: [1.10, 0.09, 0.05], position: [0, 1.02, 0.08], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'mount-rail', materialRole: 'fixture_metal' },
      // 后横档：屏后、后斜撑之间。
      { shape: 'box', size: [1.04, 0.05, 0.05], position: [0, 0.86, 0.10], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'crossbar-rear', materialRole: 'fixture_metal' },
      // 左侧 A 架：前斜撑（顶端 z 0 → 底端 z −0.28）+ 后斜撑（顶端 z 0 → 底端 z +0.28），90×60mm 管。
      { shape: 'box', size: [0.09, 0.94, 0.06], rotation: [0.30, 0, 0], position: [-0.52, 0.60, -0.14], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'leg-left-front', materialRole: 'fixture_metal' },
      { shape: 'box', size: [0.09, 0.94, 0.06], rotation: [-0.30, 0, 0], position: [-0.52, 0.60, 0.14], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'leg-left-back', materialRole: 'fixture_metal' },
      // 右侧 A 架，同左。
      { shape: 'box', size: [0.09, 0.94, 0.06], rotation: [0.30, 0, 0], position: [0.52, 0.60, -0.14], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'leg-right-front', materialRole: 'fixture_metal' },
      { shape: 'box', size: [0.09, 0.94, 0.06], rotation: [-0.30, 0, 0], position: [0.52, 0.60, 0.14], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'leg-right-back', materialRole: 'fixture_metal' },
      // 胡桃置物板：厚 40mm、深 340mm，刚好搭在前后斜撑之间，板上放绿植。
      { shape: 'box', size: [1.10, 0.04, 0.34], position: [0, 0.40, 0], color: '#6b4a33', roughness: 0.5, part: 'shelf', materialRole: 'countertop' },
      { shape: 'cylinder', size: [0.09, 0.11, 0.09], position: [-0.32, 0.475, 0], color: '#b8794e', roughness: 0.8, part: 'shelf-plant-pot', materialRole: 'planter' },
      // 2026-12-10 客厅再设计：板上小绿植原来 2 块平绿盒子，改 3 团倾斜小叶团。
      { shape: 'rounded_box', size: [0.20, 0.12, 0.12], cornerRadius: 0.04, position: [-0.34, 0.58, 0], rotation: [0, 0, 0.25], color: '#4c6b45', roughness: 0.9, part: 'shelf-plant-low', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.18, 0.12, 0.12], cornerRadius: 0.04, position: [-0.28, 0.68, 0.02], rotation: [0.2, 0, -0.2], color: '#58784d', roughness: 0.9, part: 'shelf-plant-mid', materialRole: 'plant' },
      { shape: 'rounded_box', size: [0.14, 0.10, 0.10], cornerRadius: 0.04, position: [-0.24, 0.76, -0.02], rotation: [-0.2, 0, 0.3], color: '#46653f', roughness: 0.9, part: 'shelf-plant-high', materialRole: 'plant' },
      // 落地脚：沿进深 600mm、100×60mm，斜撑底端正好落在脚顶。
      { shape: 'box', size: [0.10, 0.06, 0.60], position: [-0.52, 0.12, 0], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'foot-left', materialRole: 'fixture_metal' },
      { shape: 'box', size: [0.10, 0.06, 0.60], position: [0.52, 0.12, 0], color: '#d8dde0', metalness: 0.9, roughness: 0.25, part: 'foot-right', materialRole: 'fixture_metal' },
      // 脚轮四只：Ø90mm 圆轮，轴沿局部 x，可读出“带轮”。
      { shape: 'cylinder', size: [0.045, 0.05, 0.045], rotation: [0, 0, Math.PI / 2], position: [-0.52, 0.045, -0.24], color: '#222222', metalness: 0.7, roughness: 0.4, part: 'caster-left-front', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.045, 0.05, 0.045], rotation: [0, 0, Math.PI / 2], position: [-0.52, 0.045, 0.24], color: '#222222', metalness: 0.7, roughness: 0.4, part: 'caster-left-back', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.045, 0.05, 0.045], rotation: [0, 0, Math.PI / 2], position: [0.52, 0.045, -0.24], color: '#222222', metalness: 0.7, roughness: 0.4, part: 'caster-right-front', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.045, 0.05, 0.045], rotation: [0, 0, Math.PI / 2], position: [0.52, 0.045, 0.24], color: '#222222', metalness: 0.7, roughness: 0.4, part: 'caster-right-back', materialRole: 'hardware' },
      // 电源线：屏底垂下、藏在架后（置物板后沿之外），停放时不露在屏前。
      { shape: 'box', size: [0.018, 0.60, 0.018], position: [0.42, 0.48, 0.22], color: '#1a1a1a', roughness: 0.6, part: 'cable', materialRole: 'cable' },
    ],
  },
  {
    // 电视柜南侧的琴叶榕：落地软装，柔化柜体与玻璃幕墙之间的转角。
    // 2026-12-10 客厅再设计：原来 3 块平绿盒子钉在细杆上、像路牌，改 6 团倾斜圆角叶团 + 一根侧枝，围着杆顶错开。
    // 2026-12-10 更丰富更高级：大绿植换藤编筐（Ø0.35×0.30m、#c9a86a + 土面），株高约 1.55m（业主 1.4–1.6m 要求），
    // 仍在客厅西南角（南窗与西墙交角），不挡电视与窗。叶团 y 按 (旧-0.36)×0.825+0.30 缩比，冠幅与南幕墙净距不动
    // （叶冠南缘约 9.57m、净距约 0.094m，要求 0.068m——上一轮修对的玻璃净距不能在本轮丢掉）。
    type: 'plant_fiddle',
    parts: [
      { shape: 'cylinder', size: [0.35, 0.30, 0.35], position: [0, 0.15, 0], color: '#c9a86a', roughness: 0.9 },
      { shape: 'cylinder', size: [0.30, 0.02, 0.30], position: [0, 0.29, 0], color: '#4a3524', roughness: 0.95 },
      { shape: 'cylinder', size: [0.035, 1.00, 0.035], position: [0, 0.80, 0], color: '#79543a', roughness: 0.85 },
      { shape: 'cylinder', size: [0.02, 0.40, 0.02], position: [0.10, 1.00, 0], rotation: [0, 0, 0.5], color: '#79543a', roughness: 0.85 },
      { shape: 'rounded_box', size: [0.34, 0.16, 0.24], cornerRadius: 0.06, position: [-0.18, 1.06, 0.06], rotation: [0.15, 0, 0.28], color: '#4c6b45', roughness: 0.9 },
      { shape: 'rounded_box', size: [0.36, 0.16, 0.22], cornerRadius: 0.06, position: [0.20, 1.17, -0.04], rotation: [-0.12, 0, -0.25], color: '#58784d', roughness: 0.9 },
      { shape: 'rounded_box', size: [0.30, 0.16, 0.24], cornerRadius: 0.06, position: [-0.12, 1.28, -0.08], rotation: [0.2, 0, 0.18], color: '#46653f', roughness: 0.9 },
      { shape: 'rounded_box', size: [0.32, 0.15, 0.22], cornerRadius: 0.06, position: [0.14, 1.37, 0.06], rotation: [-0.18, 0, -0.3], color: '#4c6b45', roughness: 0.9 },
      { shape: 'rounded_box', size: [0.28, 0.15, 0.20], cornerRadius: 0.06, position: [-0.05, 1.49, 0], rotation: [0.1, 0, 0.12], color: '#58784d', roughness: 0.9 },
      { shape: 'rounded_box', size: [0.26, 0.14, 0.20], cornerRadius: 0.06, position: [0.22, 1.26, 0.10], rotation: [0.25, 0, -0.15], color: '#46653f', roughness: 0.9 },
    ],
  },
  {
    // 玄关餐边一体柜：通顶三段式（底架空 0.15 + 浅门下柜 + 深胡桃开放格 + 浅门上柜）
    type: 'shoe_cabinet',
    parts: [
      { shape: 'box', size: [1.38, 0.08, 0.28], position: [0, 0.14, 0], color: '#503e2e', part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [1.5, 0.75, 0.35], position: [0, 0.525, 0], color: '#f2ede2', part: 'lower-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.72, 0.62, 0.018], position: [-0.375, 0.53, 0.15], color: '#e5dfd4', part: 'lower-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.72, 0.62, 0.018], position: [0.375, 0.53, 0.15], color: '#e5dfd4', part: 'lower-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.64, 0.012], position: [0, 0.53, 0.161], color: '#b9afa2', part: 'lower-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [1.5, 0.5, 0.03], position: [0, 1.15, -0.16], color: '#503e2e', part: 'open-niche-back', materialRole: 'back_panel' },
      { shape: 'box', size: [1.42, 0.025, 0.28], position: [0, 0.90, 0], color: '#6a503b', part: 'open-niche-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [1.5, 1.0, 0.35], position: [0, 1.9, 0], color: '#f2ede2', part: 'upper-carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.72, 0.86, 0.018], position: [-0.375, 1.9, 0.15], color: '#e5dfd4', part: 'upper-door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.72, 0.86, 0.018], position: [0.375, 1.9, 0.15], color: '#e5dfd4', part: 'upper-door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.88, 0.012], position: [0, 1.9, 0.161], color: '#b9afa2', part: 'upper-door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.025, 1.82, 0.35], position: [-0.7375, 1.08, 0], color: '#e5dfd4', part: 'end-panel-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.025, 1.82, 0.35], position: [0.7375, 1.08, 0], color: '#e5dfd4', part: 'end-panel-right', materialRole: 'end_panel' },
      { shape: 'box', size: [0.08, 0.018, 0.012], position: [-0.62, 0.72, 0.15], color: '#9a7958', metalness: 0.6, roughness: 0.35, part: 'lower-handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.08, 0.018, 0.012], position: [0.62, 0.72, 0.15], color: '#9a7958', metalness: 0.6, roughness: 0.35, part: 'lower-handle-right', materialRole: 'hardware' },
    ],
  },
  {
    // 入户花园可移动换鞋站：三门矮鞋柜（柜脚抬高 + 门板缝 + 暗拉手）+ 自立浅色洞洞板（孔阵），不依赖墙体固定。
    type: 'garden_entry_station',
    parts: [
      { shape: 'box', size: [0.05, 0.08, 0.05], position: [-0.48, 0.04, 0.12], color: '#503e2e', part: 'foot-front-left', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [0.05, 0.08, 0.05], position: [0.48, 0.04, 0.12], color: '#503e2e', part: 'foot-front-right', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [0.05, 0.08, 0.05], position: [-0.48, 0.04, -0.12], color: '#503e2e', part: 'foot-back-left', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [0.05, 0.08, 0.05], position: [0.48, 0.04, -0.12], color: '#503e2e', part: 'foot-back-right', materialRole: 'cabinet_foot' },
      { shape: 'box', size: [1.1, 0.72, 0.34], position: [0, 0.44, 0], color: '#d9c5a5', part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.348, 0.64, 0.018], position: [-0.36, 0.45, 0.172], color: '#e2d2b6', part: 'door-panel-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.348, 0.64, 0.018], position: [0, 0.45, 0.172], color: '#e2d2b6', part: 'door-panel-center', materialRole: 'door_front' },
      { shape: 'box', size: [0.348, 0.64, 0.018], position: [0.36, 0.45, 0.172], color: '#e2d2b6', part: 'door-panel-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.64, 0.012], position: [-0.18, 0.45, 0.185], color: '#b29b7b', part: 'door-seam-left', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.64, 0.012], position: [0.18, 0.45, 0.185], color: '#b29b7b', part: 'door-seam-right', materialRole: 'door_seam' },
      { shape: 'box', size: [0.09, 0.02, 0.015], position: [-0.36, 0.72, 0.185], color: '#503e2e', part: 'handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.02, 0.015], position: [0, 0.72, 0.185], color: '#503e2e', part: 'handle-center', materialRole: 'hardware' },
      { shape: 'box', size: [0.09, 0.02, 0.015], position: [0.36, 0.72, 0.185], color: '#503e2e', part: 'handle-right', materialRole: 'hardware' },
      { shape: 'box', size: [1.16, 0.04, 0.38], position: [0, 0.82, 0], color: '#503e2e', part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [1.04, 0.025, 0.28], position: [0, 0.16, -0.02], color: '#8d6e4e', part: 'lower-shelf', materialRole: 'shelf' },
      { shape: 'box', size: [1.1, 1.0, 0.025], position: [0, 1.34, -0.155], color: '#e8e2d6', roughness: 0.75, part: 'pegboard-back', materialRole: 'back_panel' },
      ...pegboardHoles(-0.138),
      { shape: 'box', size: [0.05, 1.85, 0.05], position: [-0.5, 0.925, -0.155], color: '#292725', metalness: 0.55, roughness: 0.45, part: 'frame-left', materialRole: 'end_panel' },
      { shape: 'box', size: [0.05, 1.85, 0.05], position: [0.5, 0.925, -0.155], color: '#292725', metalness: 0.55, roughness: 0.45, part: 'frame-right', materialRole: 'end_panel' },
    ],
  },
  {
    // 2026-12-10 玄关洞洞板（大木木视频那套，程序化建模）：整面墙洞洞板装饰墙，挂包、挂钥匙、放绿植和小东西，
    // 鞋子收纳另做封闭鞋柜，不靠它放鞋。落点：门厅东墙 w_cent_south 西脸北段（进门左手第一面墙），
    // 避开关组（z 3.135–3.375）与强弱电箱（岛台墙，不在本墙）。局部 -z 为正面；rotation=90 后正面朝西进门厅，
    // 局部 +x 朝北。尺寸均为设计值（视频没给尺寸/价格/品牌），待现场复尺 + 柜商深化后改。
    // 组成：后层米白大板 0.60×2.36m（y 0.06–2.42，顶半圆拱 R0.30）+ 孔阵 4 列 × 15 行、间距 0.17m、Ø28mm、共 60 孔（真实可数）；
    // 前层深胡桃波浪板 0.34m 宽 × 2.10m 高（上 0.34 / 中 0.26 / 下 0.34 三段拼出中间窄上下宽），叠在后板北侧；
    // 细黑框推拉全身镜 0.24×1.50m 嵌在后板中央偏南、压在波浪板南缘之上（与视频一致：镜在中央、与波浪板交叠）；
    // 两块胡桃小层板 + 编织挂篮 + 4 只彩色圆球挂钩 + 下层板上一盆小绿植。
    // 2026-12-10 截图验收修正：初版孔列（间距 0.12m）与波浪板/镜子前后层完全重合，60 孔一孔不可见，
    // 板面只读出深色条 + 镜子、不像洞洞板；现孔列间距改 0.17m、波浪板与镜子向中央靠拢交叠，
    // 南北两列（30 孔）露在前层之外，洞洞板才读得出来。板宽 0.60m 是门洞清宽卡死的上限，前层再窄镜子没法用。
    // 板宽由 0.80m 缩到 0.60m 的原因：入户门 d_ent（1.15m 宽）洞口清宽矩形（墙厚外扩后）南缘到 z=2.395，
    // 0.80m 板北缘 z=2.215 会伸进洞口清宽 0.18m、挡住东门框一侧进门（pen.furniture.opening_blocked fail-closed）；
    // 板南缘又须留出第一块开关面板（z 3.135），北段只剩 z 2.395–3.015 共 0.62m，故板取 z 2.415–3.015。
    // 备选：若用户宁可要 0.80m 宽整版，可改放东墙南段（z 3.495–4.267，0.77m 宽），但那段已不在进门第一视线内。
    type: 'entry_pegboard_wall',
    parts: [
      { shape: 'box', size: [0.60, 1.96, 0.025], position: [0, 1.04, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'pegboard-back', materialRole: 'back_panel' },
      { shape: 'cylinder', size: [0.30, 0.025, 0.30], rotation: [Math.PI / 2, 0, 0], position: [0, 2.02, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'pegboard-arch', materialRole: 'back_panel' },
      ...Array.from({ length: 15 }, (_, row) => Array.from({ length: 4 }, (_, col) => ({ shape: 'box' as const, size: [0.028, 0.028, 0.008] as [number, number, number], position: [-0.255 + col * 0.17, 0.20 + row * 0.12, 0.021] as [number, number, number], color: '#4a463f', roughness: 0.9, part: `peg-hole-r${row + 1}-c${col + 1}`, materialRole: 'pegboard_hole' }))).flat(),
      { shape: 'box', size: [0.34, 0.70, 0.02], position: [0.06, 1.90, 0], color: '#5a4632', roughness: 0.55, part: 'wavy-panel-top', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.26, 0.70, 0.02], position: [0.06, 1.20, 0], color: '#5a4632', roughness: 0.55, part: 'wavy-panel-mid', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.34, 0.70, 0.02], position: [0.06, 0.50, 0], color: '#5a4632', roughness: 0.55, part: 'wavy-panel-bottom', materialRole: 'cabinet_body' },
      // 2026-12-11 用户加改：全身镜改长虹玻璃效果——竖纹半透、米白/暖白（#f2ede2，与入户矮柜暖白同色），
      // 不再是死黑镜面；只改渲染配方（materialRole fluted_glass + paneWidth 0.24m + tint），不做写实反射/折射；
      // 细黑框不动，尺寸/位置/朝向不动。浏览器端竖纹由 furnitureGlass 按 paneWidth/12mm 间距生成。
      { shape: 'box', size: [0.24, 1.50, 0.012], position: [-0.08, 1.20, -0.012], color: '#f2ede2', materialRole: 'fluted_glass', part: 'mirror-glass', paneWidth: 0.24, glassTint: 0xf2ede2, opacity: 0.6 },
      { shape: 'box', size: [0.02, 1.54, 0.02], position: [-0.20, 1.20, -0.012], color: '#1a1a1a', roughness: 0.4, part: 'mirror-frame-left', materialRole: 'frame' },
      { shape: 'box', size: [0.02, 1.54, 0.02], position: [0.05, 1.20, -0.012], color: '#1a1a1a', roughness: 0.4, part: 'mirror-frame-right', materialRole: 'frame' },
      { shape: 'box', size: [0.28, 0.02, 0.02], position: [-0.08, 0.44, -0.012], color: '#1a1a1a', roughness: 0.4, part: 'mirror-frame-bottom', materialRole: 'frame' },
      { shape: 'box', size: [0.28, 0.02, 0.02], position: [-0.08, 1.96, -0.012], color: '#1a1a1a', roughness: 0.4, part: 'mirror-frame-top', materialRole: 'frame' },
      { shape: 'box', size: [0.20, 0.02, 0.12], position: [0.13, 1.05, -0.03], color: '#6b4a33', roughness: 0.5, part: 'shelf-lower', materialRole: 'shelf' },
      { shape: 'box', size: [0.20, 0.02, 0.12], position: [0.13, 1.45, -0.03], color: '#6b4a33', roughness: 0.5, part: 'shelf-upper', materialRole: 'shelf' },
      { shape: 'box', size: [0.14, 0.14, 0.06], position: [0.13, 0.70, -0.05], color: '#c9a86a', roughness: 0.9, part: 'hanging-basket', materialRole: 'planter' },
      { shape: 'rounded_box', size: [0.045, 0.045, 0.045], cornerRadius: 0.02, position: [0.03, 1.85, -0.05], color: '#d96f32', roughness: 0.6, part: 'ball-hook-orange', materialRole: 'hardware' },
      { shape: 'rounded_box', size: [0.045, 0.045, 0.045], cornerRadius: 0.02, position: [0.18, 1.85, -0.05], color: '#c23b2e', roughness: 0.6, part: 'ball-hook-red', materialRole: 'hardware' },
      { shape: 'rounded_box', size: [0.045, 0.045, 0.045], cornerRadius: 0.02, position: [0.03, 1.72, -0.05], color: '#e3b505', roughness: 0.6, part: 'ball-hook-yellow', materialRole: 'hardware' },
      { shape: 'rounded_box', size: [0.045, 0.045, 0.045], cornerRadius: 0.02, position: [0.18, 1.72, -0.05], color: '#8a8d90', roughness: 0.6, part: 'ball-hook-grey', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.05, 0.08, 0.05], position: [0.07, 1.10, -0.03], color: '#b8794e', roughness: 0.8, part: 'shelf-plant-pot', materialRole: 'planter' },
      { shape: 'rounded_box', size: [0.12, 0.10, 0.10], cornerRadius: 0.04, position: [0.07, 1.18, -0.03], rotation: [0, 0, 0.2], color: '#4c6b45', roughness: 0.9, part: 'shelf-plant', materialRole: 'plant' },
    ],
  },
  {
    // 2026-12-12 业主裁定：洞洞板开槽套灯控，板子是定制件。本配方是主板 entry_pegboard_wall
    // 的北延段——与主板是同一块定制板，配置上拆成两件只因 buildFurnishingModel 按行内宽 /
    // 目录宽缩放整件配方：整板 1.37m 一件缩放会把拱、波浪窄板、长虹镜的比例全拉坏，
    // 拆件后主板 0.90m 配方不动，本段只做后板 + 槽口 + 续孔阵。
    // 几何（局部 +x 朝北，y 即世界高）：2026-12-12 开关组南移 0.20m、整板南移 0.21m 后，
    // 本段 z 2.395–2.865（0.47m），南缘与主板北缘 2.865 无缝对接；槽口 z 2.407–2.763 ×
    // y 1.22–1.38，套三块开关面板（86mm，中心 z 2.455 / 2.575 / 2.695、h 1.30），
    // z 向北留 5mm、南留 25mm（总 30mm）、y 向留 37mm；北桥仅 12mm（板北缘 2.395 到槽北缘
    // 2.407），靠墙背支撑，柜商深化须确认能否不断桥开槽；南桥 102mm。
    // 顶平 2.02m（主板拱起拱线高度，拱顶 2.32m 只在主板段），本段不另起拱。
    // 孔阵与主板同一网格（列距 0.255m，列 z 2.4225 / 2.6775；行距 0.12m，行 y 0.20 + 0.12r），
    // 第 10 行（y 1.28）落在槽口内、故无孔；共 28 孔。槽底衬板 slot-reveal（暖灰 #8a8175，
    // 0.356×0.16m）贴墙面、藏在开关面板后，只露约 15mm 影缝，读作开槽阴影。
    // 开关面板西脸约 12.76m，板前脸 12.7405m——开关在槽内比板面深约 20mm，属正常嵌装。
    // 门禁已消（见 house.yaml 备注与 CHANGE-PLAN §18）：板北缘 z 2.395 恰在 d_ent 洞口清宽
    // 矩形南缘，整板退出清宽；物理门扇扫掠净空口径不变（铰链 x 11.545、叶长 1.15m，
    // 叶尖最远 x 12.695；板前脸 12.7405m、孔凸点 12.7325m）。
    type: 'entry_pegboard_slot_strip',
    parts: [
      { shape: 'box', size: [0.356, 0.16, 0.006], position: [0.045, 1.30, 0.05], color: '#8a8175', roughness: 0.9, part: 'slot-reveal', materialRole: 'back_panel' },
      { shape: 'box', size: [0.47, 0.64, 0.025], position: [0, 1.70, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'slot-strip-top', materialRole: 'back_panel' },
      { shape: 'box', size: [0.47, 1.16, 0.025], position: [0, 0.64, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'slot-strip-bottom', materialRole: 'back_panel' },
      { shape: 'box', size: [0.012, 0.16, 0.025], position: [0.229, 1.30, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'slot-strip-bridge-north', materialRole: 'back_panel' },
      { shape: 'box', size: [0.102, 0.16, 0.025], position: [-0.184, 1.30, 0.0375], color: '#efe8d8', roughness: 0.75, part: 'slot-strip-bridge-south', materialRole: 'back_panel' },
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14].flatMap((row) => [0.2075, -0.0475].map((hx, col) => ({ shape: 'box' as const, size: [0.028, 0.028, 0.008] as [number, number, number], position: [hx, 0.20 + row * 0.12, 0.021] as [number, number, number], color: '#4a463f', roughness: 0.9, part: `slot-hole-r${row + 1}-c${col + 1}`, materialRole: 'pegboard_hole' }))),
    ],
  },
  // ── Electrical ─
  {
    // Formal wall socket placeholder: a readable faceplate, recessed box, and
    // two dark receptacle openings. The local +z face is projected toward the
    // authored wall side by InfrastructureBuilder; dimensions stay conservative
    // while remaining legible in the 3D export without annotation icons.
    type: 'socket',
    parts: [
      { shape: 'box', size: [0.080, 0.080, 0.012], position: [0, 0, -0.008], color: '#dfe3e5', roughness: 0.52, part: 'socket-box', materialRole: 'fixture_body' },
      { shape: 'box', size: [0.086, 0.086, 0.018], position: [0, 0, 0], color: '#f7f8f8', roughness: 0.38, part: 'socket-faceplate', materialRole: 'faceplate' },
      { shape: 'box', size: [0.032, 0.010, 0.006], position: [-0.018, 0.005, 0.013], color: '#4b5358', roughness: 0.72, part: 'socket-five-hole-left', materialRole: 'receptacle' },
      { shape: 'box', size: [0.032, 0.010, 0.006], position: [0.018, 0.005, 0.013], color: '#4b5358', roughness: 0.72, part: 'socket-five-hole-right', materialRole: 'receptacle' },
      { shape: 'box', size: [0.010, 0.032, 0.006], position: [0, -0.014, 0.013], color: '#4b5358', roughness: 0.72, part: 'socket-five-hole-ground', materialRole: 'receptacle' },
      { shape: 'box', size: [0.008, 0.070, 0.004], position: [-0.039, 0, 0.013], color: '#aab1b5', roughness: 0.48, part: 'socket-border-left', materialRole: 'faceplate_edge' },
      { shape: 'box', size: [0.008, 0.070, 0.004], position: [0.039, 0, 0.013], color: '#aab1b5', roughness: 0.48, part: 'socket-border-right', materialRole: 'faceplate_edge' },
      { shape: 'box', size: [0.070, 0.008, 0.004], position: [0, -0.039, 0.013], color: '#aab1b5', roughness: 0.48, part: 'socket-border-bottom', materialRole: 'faceplate_edge' },
      { shape: 'box', size: [0.070, 0.008, 0.004], position: [0, 0.039, 0.013], color: '#aab1b5', roughness: 0.48, part: 'socket-border-top', materialRole: 'faceplate_edge' },
      { shape: 'box', size: [0.018, 0.008, 0.006], position: [0, 0.029, 0.013], color: '#25282b', roughness: 0.72, part: 'socket-usbc', materialRole: 'usb_c' },
    ],
  },
  {
    type: 'switch',
    parts: [
      { shape: 'box', size: [0.086, 0.086, 0.018], position: [0, 0, 0], color: '#f7f8f8', roughness: 0.38, part: 'switch-faceplate', materialRole: 'faceplate' },
      { shape: 'box', size: [0.048, 0.055, 0.008], position: [0, 0, 0.014], color: '#3f4650', roughness: 0.6, part: 'switch-rocker', materialRole: 'rocker' },
    ],
  },
  {
    type: 'switch_2way',
    parts: [
      { shape: 'box', size: [0.086, 0.086, 0.018], position: [0, 0, 0], color: '#f7f8f8', roughness: 0.38, part: 'switch-2way-faceplate', materialRole: 'faceplate' },
      { shape: 'box', size: [0.048, 0.055, 0.008], position: [0, 0, 0.014], color: '#3f4650', roughness: 0.6, part: 'switch-2way-rocker', materialRole: 'rocker' },
    ],
  },
  {
    // VRF 线控器：86 面板 + 深色小屏 + 三枚细键；仅表达底盒/面板位，信号线规格属厂商深化。
    type: 'ac_controller',
    parts: [
      { shape: 'box', size: [0.086, 0.086, 0.018], position: [0, 0, 0], color: '#f7f8f8', roughness: 0.38, part: 'ac-controller-faceplate', materialRole: 'faceplate' },
      { shape: 'box', size: [0.052, 0.030, 0.004], position: [0, 0.014, 0.013], color: '#1d2a33', roughness: 0.25, metalness: 0.35, part: 'ac-controller-screen', materialRole: 'screen' },
      { shape: 'box', size: [0.014, 0.010, 0.004], position: [-0.024, -0.022, 0.013], color: '#8a9298', roughness: 0.5, part: 'ac-controller-key-l', materialRole: 'button' },
      { shape: 'box', size: [0.014, 0.010, 0.004], position: [0, -0.022, 0.013], color: '#8a9298', roughness: 0.5, part: 'ac-controller-key-c', materialRole: 'button' },
      { shape: 'box', size: [0.014, 0.010, 0.004], position: [0.024, -0.022, 0.013], color: '#8a9298', roughness: 0.5, part: 'ac-controller-key-r', materialRole: 'button' },
    ],
  },
  {
    type: 'network',
    parts: [
      { shape: 'box', size: [0.08, 0.08, 0.02], position: [0, 0, 0], color: '#f7f8f8', roughness: 0.38, part: 'network-faceplate', materialRole: 'faceplate' },
    ],
  },
  {
    type: 'usb',
    parts: [
      { shape: 'box', size: [0.10, 0.06, 0.02], position: [0, 0, 0], color: '#e0e0e0', roughness: 0.6 },
    ],
  },
  {
    type: 'floor_socket',
    parts: [
      { shape: 'cylinder', size: [0.06, 0.02, 0.06], position: [0, 0, 0], color: '#888888', roughness: 0.8 },
    ],
  },
  {
    // Developer-reserved recessed strong-power box: body sits in the wall; door and frame are flush/slightly proud.
    type: 'strong_panel',
    parts: [
      { shape: 'box', size: [0.60, 1.00, 0.12], position: [0, 0.50, -0.02], color: '#d9dde0', metalness: 0.15, roughness: 0.45 },
      { shape: 'box', size: [0.54, 0.90, 0.025], position: [0, 0.50, 0.052], color: '#eef0f1', metalness: 0.1, roughness: 0.35 },
      { shape: 'box', size: [0.025, 0.96, 0.025], position: [-0.31, 0.50, 0.05], color: '#727a80', metalness: 0.55, roughness: 0.35 },
      { shape: 'box', size: [0.025, 0.96, 0.025], position: [0.31, 0.50, 0.05], color: '#727a80', metalness: 0.55, roughness: 0.35 },
      { shape: 'box', size: [0.46, 0.018, 0.012], position: [0, 0.22, 0.07], color: '#8e969c', metalness: 0.45, roughness: 0.4 },
      { shape: 'box', size: [0.46, 0.018, 0.012], position: [0, 0.78, 0.07], color: '#8e969c', metalness: 0.45, roughness: 0.4 },
      { shape: 'cylinder', size: [0.018, 0.018, 0.018], position: [0.18, 0.86, 0.075], color: '#d94b45', metalness: 0.2, roughness: 0.35 },
    ],
  },
  {
    // Developer-reserved recessed weak-power/network box: body sits in the wall; door and frame are flush/slightly proud.
    type: 'weak_panel',
    parts: [
      { shape: 'box', size: [0.45, 0.75, 0.10], position: [0, 0.375, -0.02], color: '#c9d2da', metalness: 0.15, roughness: 0.5 },
      { shape: 'box', size: [0.39, 0.65, 0.025], position: [0, 0.375, 0.052], color: '#e3e8ec', metalness: 0.1, roughness: 0.38 },
      { shape: 'box', size: [0.025, 0.71, 0.025], position: [-0.235, 0.375, 0.05], color: '#66727c', metalness: 0.5, roughness: 0.38 },
      { shape: 'box', size: [0.025, 0.71, 0.025], position: [0.235, 0.375, 0.05], color: '#66727c', metalness: 0.5, roughness: 0.38 },
      { shape: 'box', size: [0.30, 0.015, 0.012], position: [0, 0.18, 0.07], color: '#74818b', metalness: 0.4, roughness: 0.45 },
      { shape: 'box', size: [0.30, 0.015, 0.012], position: [0, 0.24, 0.07], color: '#74818b', metalness: 0.4, roughness: 0.45 },
      { shape: 'cylinder', size: [0.016, 0.016, 0.016], position: [0.13, 0.66, 0.075], color: '#4c9bd8', metalness: 0.2, roughness: 0.35 },
    ],
  },
  // ── Plumbing ──
  {
    // 2026-12-20 业主明示：所购惠达1021（两卫同款）无后置水箱，删旧水箱方盒，
    // 改无水箱一体机：后背平（局部-z）、座圈盖板一体、后部平盖板露出。
    // 机身进深0.68/宽0.40/座高0.47为通用值，待商家尺寸复核；坑距未核，
    // 落位暂按机身后缘距墙/包管面20mm，最终按坑距定。包络x±0.20、z±0.34、y[0,0.47]。
    type: 'toilet',
    parts: [
      { shape: 'box', size: [0.34, 0.30, 0.52], position: [0, 0.15, -0.04], color: '#ffffff', roughness: 0.3, part: 'toilet-base', materialRole: 'ceramic' },
      { shape: 'box', size: [0.40, 0.13, 0.68], position: [0, 0.365, 0], color: '#ffffff', roughness: 0.3, part: 'toilet-body', materialRole: 'ceramic' },
      { shape: 'box', size: [0.38, 0.04, 0.54], position: [0, 0.45, 0.07], color: '#f0f0f0', roughness: 0.3, part: 'toilet-seat-lid', materialRole: 'ceramic' },
    ],
  },
  {
    type: 'faucet',
    parts: [
      // Wall escutcheon and short horizontal spout; local +z points away from the wall.
      { shape: 'cylinder', size: [0.035, 0.04, 0.035], position: [0, 0.02, 0], rotation: [Math.PI / 2, 0, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2 },
      { shape: 'cylinder', size: [0.018, 0.12, 0.018], position: [0, 0.08, 0.06], rotation: [Math.PI / 2, 0, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2 },
      { shape: 'cylinder', size: [0.022, 0.04, 0.022], position: [0, 0.08, 0.13], rotation: [Math.PI / 2, 0, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2 },
    ],
  },
  {
    type: 'faucet_outdoor',
    parts: [
      { shape: 'cylinder', size: [0.02, 0.12, 0.02], position: [0, 0.06, 0], color: '#888888', metalness: 0.4, roughness: 0.4 },
      { shape: 'cylinder', size: [0.02, 0.10, 0.02], position: [0, 0.17, -0.06], color: '#888888', metalness: 0.4, roughness: 0.4 },
    ],
  },
  {
    // 给水入户阀件锚点：只表达户内总阀→减压阀→前置过滤器的推断安装区，
    // 不暗示水表或设备箱已经确定。正常 3D 隐藏，仅 MEP 检视层显示中性线框。
    type: 'water_supply',
    parts: [
      { shape: 'box', size: [0.40, 0.50, 0.18], position: [0, 0.25, 0], color: '#8a9298', metalness: 0, roughness: 0.9, wireframe: true, part: 'water-entry-valve-anchor', materialRole: 'reserve_marker', inspectionLayer: 'water-entry', inspectionVisibleOnly: true },
    ],
  },
  {
    // 增压泵只预留：中性灰线框包络，不是泵体、不是管线端点。正常 3D 隐藏，仅 MEP/预留检视层显示。
    type: 'pump_reserve',
    parts: [
      { shape: 'box', size: [0.30, 0.20, 0.25], position: [0, 0, 0], color: '#8a9298', metalness: 0, roughness: 0.9, wireframe: true, part: 'pump-reserve-envelope', materialRole: 'reserve_marker', inspectionLayer: 'pump-reserve', inspectionVisibleOnly: true },
    ],
  },
  {
    type: 'shower',
    parts: [
      { shape: 'cylinder', size: [0.015, 1.2, 0.015], position: [0, 0.6, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2 },
      { shape: 'cylinder', size: [0.10, 0.02, 0.10], position: [0, 1.2, 0], color: '#c0c0c0', metalness: 0.6, roughness: 0.2 },
    ],
  },
  {
    // 2026-12-09 客卫淋浴区方形嵌砖隐形地漏（PlumbingPoint.finish: invisible_tile）：
    // 100×100 外框、4.5mm 下沉暗缝、89mm 嵌砖盖板，顶面 y=0 由 InfrastructureBuilder
    // 按湿区完成面标高对齐；几何全部向 y<0 长出，不凸出地面。砖面颜色由场景地材 topic
    // 另行覆盖（materialRole: invisible_drain_tile），金属与暗缝一律哑光深灰、无高光。
    type: 'invisible_tile_drain',
    parts: [
      { shape: 'box', size: [0.100, 0.0018, 0.100], position: [0, -0.0009, 0], color: '#4a4f54', metalness: 0.25, roughness: 0.88, part: 'invisible-drain-outer-frame', materialRole: 'hardware', noBatch: true, noMerge: true },
      { shape: 'box', size: [0.091, 0.012, 0.091], position: [0, -0.0075, 0], color: '#232629', metalness: 0.10, roughness: 0.95, part: 'invisible-drain-recess', materialRole: 'hardware', noBatch: true, noMerge: true },
      { shape: 'rounded_box', size: [0.089, 0.0018, 0.089], cornerRadius: 0.0008, position: [0, -0.0009, 0], color: '#d9d2c5', metalness: 0, roughness: 0.62, part: 'invisible-drain-tile-cover', materialRole: 'invisible_drain_tile', noBatch: true, noMerge: true },
    ],
  },
  {
    type: 'drain',
    parts: [
      // Low-profile round floor drain: rim, recessed grate, and four radial bars.
      { shape: 'cylinder', size: [0.075, 0.012, 0.075], position: [0, 0.006, 0], color: '#555b60', metalness: 0.65, roughness: 0.45 },
      { shape: 'cylinder', size: [0.058, 0.014, 0.058], position: [0, 0.014, 0], color: '#262a2d', metalness: 0.45, roughness: 0.55 },
      { shape: 'box', size: [0.10, 0.006, 0.012], position: [0, 0.024, 0], color: '#8a9094', metalness: 0.7, roughness: 0.4 },
      { shape: 'box', size: [0.012, 0.006, 0.10], position: [0, 0.024, 0], color: '#8a9094', metalness: 0.7, roughness: 0.4 },
      { shape: 'box', size: [0.07, 0.006, 0.012], position: [0, 0.024, 0.035], color: '#8a9094', metalness: 0.7, roughness: 0.4 },
      { shape: 'box', size: [0.07, 0.006, 0.012], position: [0, 0.024, -0.035], color: '#8a9094', metalness: 0.7, roughness: 0.4 },
    ],
  },
  {
    // 2026-11-16 DDD 模型约束：洗衣机底 0.4775→0.425（0.85m 机身落地，底 0.0525→0）。
    // 旧值底缘悬空 52.5mm 且与烘干机支架口径冲突（烘干机注释「y 0.88 起」，旧机顶 0.9025
    // 会顶入烘干机 22.5mm；修后机顶 0.85，支架 0.85–0.88，烘干机底 0.88，链条自洽）。
    type: 'washer',
    parts: [
      { shape: 'box', size: [0.60, 0.85, 0.60], position: [0, 0.425, 0], color: '#eeeeee', roughness: 0.4 },
    ],
  },
  // ── 电器（house.yaml furnishings，2026-08-23 补缺员）──
  {
    // 热泵烘干机：专用支架叠放于洗衣机上方（y 0.88 起，总高 ≈1.73m）
    type: 'dryer',
    parts: [
      { shape: 'box', size: [0.60, 0.85, 0.60], position: [0, 1.305, 0], color: '#f0f0f0', roughness: 0.4 },
      { shape: 'box', size: [0.48, 0.48, 0.03], position: [0, 1.33, 0.29], color: '#222226', roughness: 0.15 },
    ],
  },
  {
    type: 'dishwasher',
    parts: [
      { shape: 'box', size: [0.60, 0.82, 0.58], position: [0, 0.41, 0], color: '#c8ccd0', metalness: 0.6, roughness: 0.35 },
      { shape: 'box', size: [0.58, 0.68, 0.02], position: [0, 0.44, 0.29], color: '#222226', roughness: 0.15, materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-05 修正：KL7PRO 实测方向为 340mm 宽 × 540mm 高 × 175mm 厚；旧 540×340 宽高写反。
    type: 'water_heater',
    parts: [
      { shape: 'box', size: [0.34, 0.54, 0.175], position: [0, 1.34, 0], color: '#f0f2f4', roughness: 0.28, part: 'water-heater-body', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.30, 0.48, 0.006], position: [0, 1.35, 0.0845], color: '#252a31', roughness: 0.16, part: 'water-heater-front-panel', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.12, 0.04, 0.002], position: [0, 1.47, 0.0865], color: '#67c7ef', roughness: 0.2, part: 'water-heater-display', materialRole: 'appliance_case' },
      { shape: 'box', size: [0.05, 0.04, 0.05], position: [0, 1.09, 0], color: '#c8ccd0', metalness: 0.6, roughness: 0.35, part: 'water-heater-lower-connection', materialRole: 'fixture_metal' },
    ],
  },
  {
    // 2026-12-03 西墙普通电器柜：600×350mm，2.0m 柜体 + 0.495m 固定顶封，总高 2.495m。
    // 按 2.50m 厨房吊顶留 5mm 竣工缝；局部 +z 为柜前，house.yaml rotation=90 后面朝东。
    // 下部/上部收纳门采用贴面滑门，中部开放通风电器层；专用电位只占位，实际点位由 MEP 后续配置落定。
    type: 'pocket_door_appliance_cabinet',
    parts: [
      { shape: 'box', size: [0.52, 0.08, 0.27], position: [0, 0.04, 0], color: '#4c4237', roughness: 0.6, part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.02, 1.92, 0.35], position: [-0.29, 1.04, 0], color: '#b79e7c', roughness: 0.55, part: 'carcass-left', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.02, 1.92, 0.35], position: [0.29, 1.04, 0], color: '#b79e7c', roughness: 0.55, part: 'carcass-right', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.56, 1.92, 0.02], position: [0, 1.04, -0.165], color: '#a98f6d', roughness: 0.6, part: 'back-panel', materialRole: 'back_panel' },
      { shape: 'box', size: [0.56, 0.02, 0.31], position: [0, 0.09, 0], color: '#a98f6d', roughness: 0.6, part: 'bottom-panel', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.56, 0.02, 0.31], position: [0, 0.78, 0], color: '#a98f6d', roughness: 0.6, part: 'lower-divider', materialRole: 'shelf' },
      { shape: 'box', size: [0.56, 0.02, 0.31], position: [0, 1.48, 0], color: '#a98f6d', roughness: 0.6, part: 'upper-divider', materialRole: 'shelf' },
      { shape: 'box', size: [0.56, 0.68, 0.018], position: [0, 0.43, 0.166], color: '#c3a986', roughness: 0.5, part: 'lower-sliding-door', materialRole: 'door_front' },
      { shape: 'box', size: [0.56, 0.50, 0.018], position: [0, 1.73, 0.166], color: '#c3a986', roughness: 0.5, part: 'upper-sliding-door', materialRole: 'door_front' },
      { shape: 'box', size: [0.56, 0.012, 0.024], position: [0, 0.775, 0.163], color: '#8d775b', roughness: 0.5, part: 'lower-door-track', materialRole: 'hardware' },
      { shape: 'box', size: [0.56, 0.012, 0.024], position: [0, 1.475, 0.163], color: '#8d775b', roughness: 0.5, part: 'upper-door-track', materialRole: 'hardware' },
      { shape: 'box', size: [0.012, 0.10, 0.008], position: [-0.20, 0.43, 0.171], color: '#6a5540', metalness: 0.35, roughness: 0.4, part: 'lower-door-handle', materialRole: 'hardware' },
      { shape: 'box', size: [0.012, 0.10, 0.008], position: [0.20, 1.73, 0.171], color: '#6a5540', metalness: 0.35, roughness: 0.4, part: 'upper-door-handle', materialRole: 'hardware' },
      { shape: 'box', size: [0.52, 0.62, 0.012], position: [0, 1.13, -0.150], color: '#3a3f45', roughness: 0.7, part: 'appliance-bay-back', materialRole: 'fixture_body' },
      ...[0.90, 1.00, 1.10, 1.20, 1.30].map((y, index) => ({ shape: 'box' as const, size: [0.44, 0.012, 0.012] as [number, number, number], position: [0, y, -0.142] as [number, number, number], color: '#202428', roughness: 0.8, part: `appliance-bay-vent-${index + 1}`, materialRole: 'fixture_body' })),
      { shape: 'box', size: [0.08, 0.08, 0.02], position: [0.20, 1.30, -0.130], color: '#d0a44c', metalness: 0.2, roughness: 0.5, wireframe: true, part: 'appliance-power-reserve', materialRole: 'reserve_marker', inspectionLayer: 'electrical', inspectionVisibleOnly: true },
      { shape: 'box', size: [0.60, 0.03, 0.35], position: [0, 1.985, 0], color: '#e8e6e0', roughness: 0.35, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.60, 0.495, 0.35], position: [0, 2.2475, 0], color: '#b79e7c', roughness: 0.55, part: 'top-filler', materialRole: 'top_filler' },
    ],
  },
  // ── Training area: freestanding, modular low-poly fixtures ──
  {
    type: 'squat_rack',
    parts: [
      { shape: 'box', size: [0.10, 2.25, 0.10], position: [-0.54, 1.125, -0.38], color: '#25282b', metalness: 0.75, roughness: 0.3, part: 'upright-left', materialRole: 'frame' },
      { shape: 'box', size: [0.10, 2.25, 0.10], position: [0.54, 1.125, -0.38], color: '#25282b', metalness: 0.75, roughness: 0.3, part: 'upright-right', materialRole: 'frame' },
      { shape: 'box', size: [1.18, 0.10, 0.95], position: [0, 0.05, 0], color: '#25282b', metalness: 0.75, roughness: 0.3, part: 'base', materialRole: 'frame' },
      { shape: 'box', size: [1.08, 0.08, 0.08], position: [0, 2.18, -0.38], color: '#25282b', metalness: 0.75, roughness: 0.3, part: 'top-crossbar', materialRole: 'frame' },
      // Safety arms sit on the left/right uprights and project forward from the rack.
      // The reversed local +Z front maps to world +X with house.yaml rotation=90;
      // they are not a crossbar between the uprights.
      { shape: 'box', size: [0.07, 0.07, 0.98], position: [-0.54, 0.82, 0.11], color: '#d05a35', metalness: 0.5, roughness: 0.35, part: 'safety-bar-lower', materialRole: 'safety_bar' },
      { shape: 'box', size: [0.07, 0.07, 0.98], position: [0.54, 0.98, 0.11], color: '#d05a35', metalness: 0.5, roughness: 0.35, part: 'safety-bar-upper', materialRole: 'safety_bar' },
      // Visible plates are stored on side pegs, not as a separate floor pile.
      { shape: 'cylinder', size: [0.21, 0.035, 0.21], position: [-0.64, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'rack-plate-left-large', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.16, 0.04, 0.16], position: [-0.69, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#343a40', metalness: 0.35, roughness: 0.65, part: 'rack-plate-left-medium', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.10, 0.045, 0.10], position: [-0.735, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#d05a35', metalness: 0.2, roughness: 0.7, part: 'rack-plate-left-small', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.21, 0.035, 0.21], position: [0.64, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'rack-plate-right-large', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.16, 0.04, 0.16], position: [0.69, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#343a40', metalness: 0.35, roughness: 0.65, part: 'rack-plate-right-medium', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.10, 0.045, 0.10], position: [0.735, 0.52, -0.38], rotation: [0, 0, Math.PI / 2], color: '#d05a35', metalness: 0.2, roughness: 0.7, part: 'rack-plate-right-small', materialRole: 'weight_plate' },
    ],
  },
  {
    type: 'barbell_olympic',
    parts: [
      { shape: 'cylinder', size: [0.025, 2.20, 0.025], position: [0, 0.12, 0], rotation: [0, 0, Math.PI / 2], color: '#9ba1a6', metalness: 0.85, roughness: 0.25, part: 'bar-shaft', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.055, 0.16, 0.055], position: [-0.78, 0.12, 0], rotation: [0, 0, Math.PI / 2], color: '#3b3f43', metalness: 0.7, roughness: 0.3, part: 'sleeve-left', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.055, 0.16, 0.055], position: [0.78, 0.12, 0], rotation: [0, 0, Math.PI / 2], color: '#3b3f43', metalness: 0.7, roughness: 0.3, part: 'sleeve-right', materialRole: 'hardware' },
      { shape: 'box', size: [0.04, 0.05, 0.04], position: [-0.48, 0.12, 0], color: '#d05a35', roughness: 0.45, part: 'knurl-mark-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.04, 0.05, 0.04], position: [0.48, 0.12, 0], color: '#d05a35', roughness: 0.45, part: 'knurl-mark-right', materialRole: 'hardware' },
    ],
  },
  {
    type: 'weight_plate_set',
    parts: [
      { shape: 'cylinder', size: [0.21, 0.035, 0.21], position: [-0.13, 0.035, 0], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'plate-large', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.16, 0.04, 0.16], position: [0.13, 0.04, 0], color: '#343a40', metalness: 0.35, roughness: 0.65, part: 'plate-medium', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.10, 0.045, 0.10], position: [0, 0.082, 0], color: '#d05a35', metalness: 0.2, roughness: 0.7, part: 'plate-small', materialRole: 'weight_plate' },
    ],
  },
  {
    type: 'bench_adjustable',
    parts: [
      { shape: 'box', size: [0.72, 0.12, 0.46], position: [0.26, 0.58, 0], color: '#33383d', roughness: 0.75, part: 'back-pad', materialRole: 'upholstery' },
      { shape: 'box', size: [0.52, 0.12, 0.46], position: [-0.36, 0.48, 0], color: '#33383d', roughness: 0.75, part: 'seat-pad', materialRole: 'upholstery' },
      { shape: 'box', size: [0.44, 0.08, 0.08], position: [0.28, 0.22, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'back-support', materialRole: 'frame' },
      { shape: 'box', size: [0.42, 0.08, 0.08], position: [-0.36, 0.21, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'seat-support', materialRole: 'frame' },
      { shape: 'box', size: [0.48, 0.06, 0.55], position: [0.28, 0.04, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'rear-foot', materialRole: 'frame' },
      { shape: 'box', size: [0.42, 0.06, 0.55], position: [-0.36, 0.04, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'front-foot', materialRole: 'frame' },
      { shape: 'box', size: [0.10, 0.28, 0.10], position: [0.28, 0.18, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'rear-leg', materialRole: 'frame' },
      { shape: 'box', size: [0.10, 0.28, 0.10], position: [-0.36, 0.18, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'front-leg', materialRole: 'frame' },
      { shape: 'box', size: [0.56, 0.06, 0.10], position: [0.28, 0.08, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'rear-base', materialRole: 'frame' },
      { shape: 'box', size: [0.50, 0.06, 0.10], position: [-0.36, 0.08, 0], color: '#25282b', metalness: 0.7, roughness: 0.35, part: 'front-base', materialRole: 'frame' },
    ],
  },
  {
    type: 'rubber_training_mat',
    parts: [
      { shape: 'box', size: [1.80, 0.035, 1.60], position: [0, 0.0175, 0], color: '#292b2e', roughness: 0.92, part: 'rubber-surface', materialRole: 'floor_protection' },
      { shape: 'box', size: [1.72, 0.012, 1.52], position: [0, 0.041, 0], color: '#3a3d40', roughness: 0.95, part: 'inner-texture', materialRole: 'floor_protection' },
    ],
  },
  {
    type: 'low_weight_storage',
    parts: [
      { shape: 'box', size: [0.95, 0.08, 0.42], position: [0, 0.04, 0], color: '#25282b', metalness: 0.65, roughness: 0.4, part: 'base', materialRole: 'frame' },
      { shape: 'box', size: [0.08, 0.62, 0.08], position: [-0.40, 0.35, 0], color: '#25282b', metalness: 0.65, roughness: 0.4, part: 'upright-left', materialRole: 'frame' },
      { shape: 'box', size: [0.08, 0.62, 0.08], position: [0.40, 0.35, 0], color: '#25282b', metalness: 0.65, roughness: 0.4, part: 'upright-right', materialRole: 'frame' },
      { shape: 'box', size: [0.86, 0.06, 0.34], position: [0, 0.28, 0], color: '#383d42', metalness: 0.45, roughness: 0.55, part: 'lower-tray', materialRole: 'shelf' },
      { shape: 'box', size: [0.86, 0.06, 0.34], position: [0, 0.64, 0], color: '#383d42', metalness: 0.45, roughness: 0.55, part: 'upper-tray', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.025, 0.38, 0.025], position: [0, 0.78, 0], rotation: [0, 0, Math.PI / 2], color: '#9ba1a6', metalness: 0.8, roughness: 0.3, part: 'storage-rod', materialRole: 'hardware' },
    ],
  },
  {
    // 普通书房低矮收纳柜：1.20×0.40×0.80m，局部 -X 为正面/柜门；沿东墙南北向摆放时 rotation=0°，柜门朝西、背面朝东。
    // 浅木色封闭柜体，含双抽屉、双柜门、台面和踢脚，独立落地，不承载训练器材。
    type: 'low_room_cabinet',
    parts: [
      { shape: 'box', size: [0.36, 0.08, 1.16], position: [0, 0.04, 0], color: '#72583f', part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [0.36, 0.68, 1.16], position: [0, 0.42, 0], color: '#c9aa7d', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.40, 0.04, 1.20], position: [0, 0.78, 0], color: '#a98258', roughness: 0.4, part: 'countertop', materialRole: 'countertop' },
      { shape: 'box', size: [0.018, 0.14, 0.56], position: [-0.186, 0.68, -0.29], color: '#d8bd91', roughness: 0.5, part: 'drawer-front-left', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.018, 0.14, 0.56], position: [-0.186, 0.68, 0.29], color: '#d8bd91', roughness: 0.5, part: 'drawer-front-right', materialRole: 'drawer_front' },
      { shape: 'box', size: [0.018, 0.44, 0.56], position: [-0.186, 0.38, -0.29], color: '#d8bd91', roughness: 0.5, part: 'door-panel-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.018, 0.44, 0.56], position: [-0.186, 0.38, 0.29], color: '#d8bd91', roughness: 0.5, part: 'door-panel-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 0.012, 0.02], position: [-0.198, 0.68, 0], color: '#8f704e', part: 'drawer-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 0.012, 0.02], position: [-0.198, 0.38, 0], color: '#8f704e', part: 'door-seam', materialRole: 'door_seam' },
      { shape: 'box', size: [0.008, 0.07, 0.012], position: [-0.201, 0.68, -0.29], color: '#6a5540', metalness: 0.35, roughness: 0.4, part: 'drawer-handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.008, 0.07, 0.012], position: [-0.201, 0.68, 0.29], color: '#6a5540', metalness: 0.35, roughness: 0.4, part: 'drawer-handle-right', materialRole: 'hardware' },
      { shape: 'box', size: [0.008, 0.07, 0.012], position: [-0.201, 0.38, -0.29], color: '#6a5540', metalness: 0.35, roughness: 0.4, part: 'door-handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.008, 0.07, 0.012], position: [-0.201, 0.38, 0.29], color: '#6a5540', metalness: 0.35, roughness: 0.35, part: 'door-handle-right', materialRole: 'hardware' },
    ],
  },
  {
    // 2026-09-03 书房东墙季节后台柜（候选未冻结）：1.70×0.55×2.40m 非通顶模块化柜。
    // 局部 x 为 1.70m 沿墙长边，局部 z 为 0.55m 进深，局部 +z 为正面/柜门；
    // house.yaml rotation=270 后长边沿世界 z、柜门朝西（-x）、背板朝东墙；
    // 浅色平板门；柜顶 2.40m 与边吊底 2.50m 间约 0.10m 灰缝（non-blocking 评审项）。
    type: 'study_seasonal_wardrobe_wall',
    parts: [
      { shape: 'box', size: [1.64, 0.08, 0.49], position: [0, 0.04, 0], color: '#c9c4ba', roughness: 0.6, part: 'plinth', materialRole: 'plinth' },
      { shape: 'box', size: [1.70, 2.40, 0.55], position: [0, 1.20, 0], color: '#e8e4dc', roughness: 0.55, part: 'carcass', materialRole: 'cabinet_body' },
      { shape: 'box', size: [0.55, 2.28, 0.018], position: [-0.565, 1.20, 0.286], color: '#efece4', roughness: 0.5, part: 'door-left', materialRole: 'door_front' },
      { shape: 'box', size: [0.55, 2.28, 0.018], position: [0, 1.20, 0.286], color: '#efece4', roughness: 0.5, part: 'door-center', materialRole: 'door_front' },
      { shape: 'box', size: [0.55, 2.28, 0.018], position: [0.565, 1.20, 0.286], color: '#efece4', roughness: 0.5, part: 'door-right', materialRole: 'door_front' },
      { shape: 'box', size: [0.012, 2.28, 0.012], position: [-0.2825, 1.20, 0.297], color: '#b9b4aa', roughness: 0.6, part: 'door-seam-left', materialRole: 'door_seam' },
      { shape: 'box', size: [0.012, 2.28, 0.012], position: [0.2825, 1.20, 0.297], color: '#b9b4aa', roughness: 0.6, part: 'door-seam-right', materialRole: 'door_seam' },
      { shape: 'box', size: [1.62, 0.025, 0.47], position: [0, 1.05, 0], color: '#dcd8ce', roughness: 0.55, part: 'interior-shelf', materialRole: 'shelf' },
      { shape: 'cylinder', size: [0.016, 1.60, 0.016], position: [0, 1.85, 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'hanging-rod', materialRole: 'hardware' },
      // 2026-12-11 业主裁定：书墙柜门加竖向长条拉手（渲染不建五金细节，立面节奏靠这四根竖条）——
      // 三门柜沿两道门缝（x=±0.2825）两侧各一根 0.30m 竖条，哑光深灰；z=0.2935 使外缘 0.3025
      // 不超过门缝件外缘 0.303，golden AABB 不变。
      { shape: 'cylinder', size: [0.009, 0.30, 0.009], position: [-0.365, 1.20, 0.2935], color: '#6b6660', metalness: 0.6, roughness: 0.4, part: 'pull-left-outer', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.009, 0.30, 0.009], position: [-0.20, 1.20, 0.2935], color: '#6b6660', metalness: 0.6, roughness: 0.4, part: 'pull-left-inner', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.009, 0.30, 0.009], position: [0.20, 1.20, 0.2935], color: '#6b6660', metalness: 0.6, roughness: 0.4, part: 'pull-right-inner', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.009, 0.30, 0.009], position: [0.365, 1.20, 0.2935], color: '#6b6660', metalness: 0.6, roughness: 0.4, part: 'pull-right-outer', materialRole: 'hardware' },
      { shape: 'cylinder', size: [0.016, 1.60, 0.016], position: [0, 1.85, 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'hanging-rod', materialRole: 'hardware' },
    ],
  },
  {
    // 2026-09-03 可调哑铃对（含底座，收纳态）：0.55×0.45m 包络；双铃并排放置在底座托盘上。
    // 局部 x 为 0.55m 宽（哑铃杆方向），局部 z 为 0.45m 深；渲染用，预算走 home_fitness 单套口径。
    type: 'adjustable_dumbbell_pair',
    parts: [
      { shape: 'box', size: [0.55, 0.06, 0.45], position: [0, 0.03, 0], color: '#25282b', metalness: 0.65, roughness: 0.4, part: 'base-tray', materialRole: 'frame' },
      { shape: 'cylinder', size: [0.02, 0.30, 0.02], position: [0, 0.14, -0.11], rotation: [0, 0, Math.PI / 2], color: '#9ba1a6', metalness: 0.85, roughness: 0.25, part: 'handle-left', materialRole: 'hardware' },
      { shape: 'box', size: [0.07, 0.14, 0.14], position: [-0.18, 0.14, -0.11], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'head-left-a', materialRole: 'weight_plate' },
      { shape: 'box', size: [0.07, 0.14, 0.14], position: [0.18, 0.14, -0.11], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'head-left-b', materialRole: 'weight_plate' },
      { shape: 'cylinder', size: [0.02, 0.30, 0.02], position: [0, 0.14, 0.11], rotation: [0, 0, Math.PI / 2], color: '#9ba1a6', metalness: 0.85, roughness: 0.25, part: 'handle-right', materialRole: 'hardware' },
      { shape: 'box', size: [0.07, 0.14, 0.14], position: [-0.18, 0.14, 0.11], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'head-right-a', materialRole: 'weight_plate' },
      { shape: 'box', size: [0.07, 0.14, 0.14], position: [0.18, 0.14, 0.11], color: '#1f2326', metalness: 0.35, roughness: 0.65, part: 'head-right-b', materialRole: 'weight_plate' },
    ],
  },
  {
    // 2026-09-03 可卷训练垫（收纳态）：卷起圆筒立放，footprint 0.25×0.25m；渲染用，不单独计价。
    // 圆筒沿局部 y 竖立（高约 1.5m），配一道捆扎带；使用时展开为使用态 AABB（专项测试验证）。
    type: 'rollable_training_mat',
    parts: [
      { shape: 'cylinder', size: [0.125, 1.50, 0.125], position: [0, 0.75, 0], color: '#3a3d40', roughness: 0.9, part: 'rolled-mat', materialRole: 'floor_protection' },
      { shape: 'cylinder', size: [0.128, 0.06, 0.128], position: [0, 0.60, 0], color: '#6b6f73', roughness: 0.7, part: 'strap', materialRole: 'fabric' },
    ],
  },
];

function addPart(
  group: THREE.Group,
  fixtureType: string,
  index: number,
  part: FixturePart,
  surface?: string,
): THREE.Mesh {
  const geo = createFixtureGeometry(part);
  const materialRole = part.materialRole ?? (surface ?? 'body');
  const isOverlaySurface = materialRole === 'door_front'
    || materialRole === 'drawer_front'
    || materialRole === 'door_seam'
    || materialRole === 'hardware';
  const isGlass = materialRole === 'fluted_glass';
  const mat = isGlass
    ? new THREE.MeshPhysicalMaterial({
      color: part.color,
      transparent: true,
      opacity: part.opacity ?? 0.3,
      roughness: 0.08,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      transmission: 0,
    })
    : new THREE.MeshStandardMaterial({
      color: part.color,
      metalness: part.metalness ?? 0.1,
      roughness: part.roughness ?? 0.6,
      wireframe: part.wireframe === true,
      transparent: part.transparent === true,
      opacity: part.opacity ?? 1,
      ...(part.emissive !== undefined ? { emissive: part.emissive, emissiveIntensity: part.emissiveIntensity ?? 1 } : {}),
      // Cabinet fronts sit against the carcass front plane. Bias only the
      // decorative overlay surfaces toward the camera to prevent z-fighting.
      polygonOffset: isOverlaySurface,
      polygonOffsetFactor: isOverlaySurface ? -1 : 0,
      polygonOffsetUnits: isOverlaySurface ? -1 : 0,
    });
  const mesh = new THREE.Mesh(geo, mat);
  if (part.position) mesh.position.set(...part.position);
  if (part.rotation) {
    mesh.rotation.x = part.rotation[0];
    mesh.rotation.y = part.rotation[1];
    mesh.rotation.z = part.rotation[2];
  }
  const partId = part.part ?? part.name ?? `part-${index}`;
  const baseName = part.name ?? `${fixtureType}:part:${index}`;
  // Keep legacy recipe names unchanged unless the part carries stable metadata;
  // tagged fixture parts remain discoverable after userData is stripped.
  mesh.name = part.part || part.name || part.materialRole || surface
    ? `${baseName}:part=${partId}:role=${materialRole}`
    : baseName;
  mesh.userData.part = partId;
  mesh.userData.materialRole = materialRole;
  if (part.paneWidth !== undefined) mesh.userData.glassPaneWidth = part.paneWidth;
  if (part.glassTint !== undefined) mesh.userData.glassTint = part.glassTint;
  if (part.noBatch === true) mesh.userData.noBatch = true;
  if (part.noMerge === true) mesh.userData.noMerge = true;
  if (part.inspectionLayer) mesh.userData.inspectionLayer = part.inspectionLayer;
  if (part.inspectionOpacity !== undefined) mesh.userData.inspectionOpacity = part.inspectionOpacity;
  if (part.inspectionVisibleOnly !== undefined) {
    mesh.userData.inspectionVisibleOnly = part.inspectionVisibleOnly;
    mesh.visible = !part.inspectionVisibleOnly;
  }
  if (surface) mesh.userData.surface = surface;
  group.add(mesh);
  return mesh;
}

function addBox(group: THREE.Group, fixtureType: string, index: number, size: [number, number, number], position: [number, number, number], color: string, options: Partial<FixturePart> = {}, surface?: string): THREE.Mesh {
  return addPart(group, fixtureType, index, { shape: 'box', size, position, color, ...options }, surface);
}

export type PartitionWardrobeDoorState = 'closed' | 'open';
export type NorthWallWardrobeDoorState = 'closed' | 'open';
export type NorthWallWardrobeDoorConfiguration = 'closed' | 'left_open' | 'right_open' | 'both_open';
export type NorthWallWardrobe950DoorState = 'closed' | 'open';
/** R7 三门 950 衣柜门态矩阵：closed + 3 单开 + 3 组合 + 全开。 */
export type NorthWallWardrobe950DoorConfiguration =
  | 'closed'
  | 'left_open'
  | 'middle_open'
  | 'right_open'
  | 'left_middle_open'
  | 'left_right_open'
  | 'middle_right_open'
  | 'all_open';
export type NorthWallWardrobe650DoorState = 'closed' | 'open';
/** R7 收窄版 650 双门衣柜门态矩阵：closed + 单开 ×2 + 全开。 */
export type NorthWallWardrobe650DoorConfiguration = 'closed' | 'left_open' | 'right_open' | 'both_open';

const PARTITION_WARDROBE_DOOR_OPEN_LIMIT_DEG = 95;
const NORTH_WALL_WARDROBE_DOOR_OPEN_LIMIT_DEG = 95;
const NORTH_WALL_WARDROBE_950_DOOR_OPEN_LIMIT_DEG = 95;
const NORTH_WALL_WARDROBE_650_DOOR_OPEN_LIMIT_DEG = 95;

const NORTH_WALL_WARDROBE_950_CONFIGURATION_OPEN: Record<NorthWallWardrobe950DoorConfiguration, [boolean, boolean, boolean]> = {
  closed: [false, false, false],
  left_open: [true, false, false],
  middle_open: [false, true, false],
  right_open: [false, false, true],
  left_middle_open: [true, true, false],
  left_right_open: [true, false, true],
  middle_right_open: [false, true, true],
  all_open: [true, true, true],
};

/** Set one or all R5 door roots, including the actual runtime hinge rotation. */
export function setPartitionWardrobeDoorState(rootOrGroup: THREE.Object3D, state: PartitionWardrobeDoorState, doorIndex?: number): void {
  rootOrGroup.traverse((object) => {
    const index = object.userData.doorIndex as number | undefined;
    if (index === undefined || (doorIndex !== undefined && index !== doorIndex)) return;
    const hingeSide = object.userData.hingeSide as 'left' | 'right';
    const angle = state === 'open'
      ? (hingeSide === 'left' ? -PARTITION_WARDROBE_DOOR_OPEN_LIMIT_DEG : PARTITION_WARDROBE_DOOR_OPEN_LIMIT_DEG)
      : 0;
    object.rotation.set(0, THREE.MathUtils.degToRad(angle), 0);
    object.userData.state = state;
    object.userData.rotationAxis = 'y';
    object.userData.rotationDeg = angle;
    const leaf = object.children.find((child) => child.userData.doorLeaf === true);
    if (leaf) leaf.rotation.y = THREE.MathUtils.degToRad(state === 'open' ? (hingeSide === 'left' ? 5 : -5) : 0);
  });
}

export function setNorthWallWardrobeDoorState(rootOrGroup: THREE.Object3D, state: NorthWallWardrobeDoorState, doorIndex?: number): void {
  rootOrGroup.traverse((object) => {
    const index = object.userData.doorIndex as number | undefined;
    if (index === undefined || (doorIndex !== undefined && doorIndex !== index)) return;
    const hingeSide = object.userData.hingeSide as 'left' | 'right';
    const angle = state === 'open'
      ? (hingeSide === 'left' ? -NORTH_WALL_WARDROBE_DOOR_OPEN_LIMIT_DEG : NORTH_WALL_WARDROBE_DOOR_OPEN_LIMIT_DEG)
      : 0;
    object.rotation.set(0, THREE.MathUtils.degToRad(angle), 0);
    object.userData.state = state;
    object.userData.rotationAxis = 'y';
    object.userData.rotationDeg = angle;
  });
}

export function setNorthWallWardrobeDoorConfiguration(root: THREE.Object3D, configuration: NorthWallWardrobeDoorConfiguration): void {
  const leftOpen = configuration === 'left_open' || configuration === 'both_open';
  const rightOpen = configuration === 'right_open' || configuration === 'both_open';
  setNorthWallWardrobeDoorState(root, leftOpen ? 'open' : 'closed', 0);
  setNorthWallWardrobeDoorState(root, rightOpen ? 'open' : 'closed', 1);
}

export function getNorthWallWardrobeDoorAabb(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

export function setNorthWallWardrobe950DoorState(rootOrGroup: THREE.Object3D, state: NorthWallWardrobe950DoorState, doorIndex?: number): void {
  rootOrGroup.traverse((object) => {
    const index = object.userData.doorIndex as number | undefined;
    if (index === undefined || (doorIndex !== undefined && doorIndex !== index)) return;
    const hingeSide = object.userData.hingeSide as 'left' | 'right';
    const angle = state === 'open'
      ? (hingeSide === 'left' ? -NORTH_WALL_WARDROBE_950_DOOR_OPEN_LIMIT_DEG : NORTH_WALL_WARDROBE_950_DOOR_OPEN_LIMIT_DEG)
      : 0;
    object.rotation.set(0, THREE.MathUtils.degToRad(angle), 0);
    object.userData.state = state;
    object.userData.rotationAxis = 'y';
    object.userData.rotationDeg = angle;
  });
}

export function setNorthWallWardrobe950DoorConfiguration(root: THREE.Object3D, configuration: NorthWallWardrobe950DoorConfiguration): void {
  const open = NORTH_WALL_WARDROBE_950_CONFIGURATION_OPEN[configuration];
  open.forEach((isOpen, index) => setNorthWallWardrobe950DoorState(root, isOpen ? 'open' : 'closed', index));
}

export function getNorthWallWardrobe950DoorAabb(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

export function setNorthWallWardrobe650DoorState(rootOrGroup: THREE.Object3D, state: NorthWallWardrobe650DoorState, doorIndex?: number): void {
  rootOrGroup.traverse((object) => {
    const index = object.userData.doorIndex as number | undefined;
    if (index === undefined || (doorIndex !== undefined && doorIndex !== index)) return;
    const hingeSide = object.userData.hingeSide as 'left' | 'right';
    const angle = state === 'open'
      ? (hingeSide === 'left' ? -NORTH_WALL_WARDROBE_650_DOOR_OPEN_LIMIT_DEG : NORTH_WALL_WARDROBE_650_DOOR_OPEN_LIMIT_DEG)
      : 0;
    object.rotation.set(0, THREE.MathUtils.degToRad(angle), 0);
    object.userData.state = state;
    object.userData.rotationAxis = 'y';
    object.userData.rotationDeg = angle;
  });
}

export function setNorthWallWardrobe650DoorConfiguration(root: THREE.Object3D, configuration: NorthWallWardrobe650DoorConfiguration): void {
  const leftOpen = configuration === 'left_open' || configuration === 'both_open';
  const rightOpen = configuration === 'right_open' || configuration === 'both_open';
  setNorthWallWardrobe650DoorState(root, leftOpen ? 'open' : 'closed', 0);
  setNorthWallWardrobe650DoorState(root, rightOpen ? 'open' : 'closed', 1);
}

export function getNorthWallWardrobe650DoorAabb(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root);
}

function buildNorthWallWardrobe650Fixture(): THREE.Group {
  const group = new THREE.Group();
  group.userData.fixtureType = 'master_north_wall_wardrobe_650';
  group.userData.defaultDoorState = 'closed';
  const recipe = FIXTURE_RECIPES.find((entry) => entry.type === 'master_north_wall_wardrobe_650');
  recipe?.parts.forEach((part, index) => addPart(group, 'master_north_wall_wardrobe_650', index, part));
  const doorWidth = 0.30;
  // 两扇约 300mm 窄平开门，铰链 [left,right]；±95° 扫掠不互碰，东缘退至 x=3.25 避 d_mb 门扇带。
  const hingeSides: Array<'left' | 'right'> = ['left', 'right'];
  [-0.155, 0.155].forEach((centerX, index) => {
    const hingeSide = hingeSides[index];
    const hingeX = centerX + (hingeSide === 'left' ? -doorWidth / 2 : doorWidth / 2);
    const pivot = new THREE.Group();
    pivot.name = `master_north_wall_wardrobe_650:door:${index + 1}`;
    pivot.position.set(hingeX, 0, 0.281);
    pivot.userData = { doorId: `master_north_wall_wardrobe_650:door:${index + 1}`, part: `north-wardrobe-650-door-root-${index}`, materialRole: 'door_root', doorIndex: index, hingeSide, state: 'closed', openLimitDeg: 95, rotationAxis: 'y', rotationDeg: 0 };
    const leaf = new THREE.Group();
    leaf.name = `master_north_wall_wardrobe_650:door-leaf:${index + 1}`;
    leaf.userData.doorLeaf = true;
    pivot.add(leaf);
    const panel = addBox(leaf, 'master_north_wall_wardrobe_650', index, [doorWidth, 2.36, 0.018], [hingeSide === 'left' ? doorWidth / 2 : -doorWidth / 2, 1.21, 0], '#a98258', { part: `north-wardrobe-650-door-${index}`, materialRole: 'door_front' });
    panel.userData.objectId = `master_north_wall_wardrobe_650:door:${index}:panel`;
    const handle = addBox(leaf, 'master_north_wall_wardrobe_650', index + 10, [0.018, 0.16, 0.018], [hingeSide === 'left' ? doorWidth - 0.055 : -doorWidth + 0.055, 1.05, 0], '#765334', { part: `north-wardrobe-650-handle-${index}`, materialRole: 'hardware', metalness: 0.75, roughness: 0.3 });
    handle.userData.objectId = `master_north_wall_wardrobe_650:door:${index}:handle`;
    const hinge = addBox(pivot, 'master_north_wall_wardrobe_650', index + 20, [0.018, 2.32, 0.018], [hingeSide === 'left' ? 0.01 : -0.01, 1.21, -0.002], '#765334', { part: `north-wardrobe-650-hinge-${index}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
    hinge.userData.objectId = `master_north_wall_wardrobe_650:door:${index}:hinge`;
    group.add(pivot);
  });
  return group;
}

function buildNorthWallWardrobe950Fixture(): THREE.Group {
  const group = new THREE.Group();
  group.userData.fixtureType = 'master_north_wall_wardrobe_950';
  group.userData.defaultDoorState = 'closed';
  const recipe = FIXTURE_RECIPES.find((entry) => entry.type === 'master_north_wall_wardrobe_950');
  recipe?.parts.forEach((part, index) => addPart(group, 'master_north_wall_wardrobe_950', index, part));
  const doorWidth = 0.29;
  // 门扇间留 40mm 缝 + 铰链 [left, right, right]：±95° 开启时铰链侧扫掠回摆约 0.036m < 门缝 0.04m，
  // 任意组合开启（含单开中间门）AABB 包络互不干涉。
  const hingeSides: Array<'left' | 'right'> = ['left', 'right', 'right'];
  [-0.33, 0, 0.33].forEach((centerX, index) => {
    const hingeSide = hingeSides[index];
    const hingeX = centerX + (hingeSide === 'left' ? -doorWidth / 2 : doorWidth / 2);
    const pivot = new THREE.Group();
    pivot.name = `master_north_wall_wardrobe_950:door:${index + 1}`;
    pivot.position.set(hingeX, 0, 0.281);
    pivot.userData = { doorId: `master_north_wall_wardrobe_950:door:${index + 1}`, part: `north-wardrobe-950-door-root-${index}`, materialRole: 'door_root', doorIndex: index, hingeSide, state: 'closed', openLimitDeg: 95, rotationAxis: 'y', rotationDeg: 0 };
    const leaf = new THREE.Group();
    leaf.name = `master_north_wall_wardrobe_950:door-leaf:${index + 1}`;
    leaf.userData.doorLeaf = true;
    pivot.add(leaf);
    const panel = addBox(leaf, 'master_north_wall_wardrobe_950', index, [doorWidth, 2.41, 0.018], [hingeSide === 'left' ? doorWidth / 2 : -doorWidth / 2, 1.235, 0], '#a98258', { part: `north-wardrobe-950-door-${index}`, materialRole: 'door_front' });
    panel.userData.objectId = `master_north_wall_wardrobe_950:door:${index}:panel`;
    const handle = addBox(leaf, 'master_north_wall_wardrobe_950', index + 10, [0.018, 0.16, 0.018], [hingeSide === 'left' ? doorWidth - 0.055 : -doorWidth + 0.055, 1.075, 0], '#765334', { part: `north-wardrobe-950-handle-${index}`, materialRole: 'hardware', metalness: 0.75, roughness: 0.3 });
    handle.userData.objectId = `master_north_wall_wardrobe_950:door:${index}:handle`;
    const hinge = addBox(pivot, 'master_north_wall_wardrobe_950', index + 20, [0.018, 2.32, 0.018], [hingeSide === 'left' ? 0.01 : -0.01, 1.21, -0.002], '#765334', { part: `north-wardrobe-950-hinge-${index}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
    hinge.userData.objectId = `master_north_wall_wardrobe_950:door:${index}:hinge`;
    group.add(pivot);
  });
  return group;
}

function buildNorthWallWardrobeFixture(): THREE.Group {
  const group = new THREE.Group();
  group.userData.fixtureType = 'master_north_wall_wardrobe_600';
  group.userData.defaultDoorState = 'closed';
  const recipe = FIXTURE_RECIPES.find((entry) => entry.type === 'master_north_wall_wardrobe_600');
  recipe?.parts.forEach((part, index) => addPart(group, 'master_north_wall_wardrobe_600', index, part));
  const doorWidth = 0.295;
  [-0.15, 0.15].forEach((centerX, index) => {
    const hingeSide = index === 0 ? 'left' : 'right' as const;
    const hingeX = centerX + (hingeSide === 'left' ? -doorWidth / 2 : doorWidth / 2);
    const pivot = new THREE.Group();
    pivot.name = `master_north_wall_wardrobe_600:door:${index + 1}`;
    pivot.position.set(hingeX, 0, 0.276);
    pivot.userData = { doorId: `master_north_wall_wardrobe_600:door:${index + 1}`, part: `north-wardrobe-door-root-${index}`, materialRole: 'door_root', doorIndex: index, hingeSide, state: 'closed', openLimitDeg: 95, rotationAxis: 'y', rotationDeg: 0 };
    const leaf = new THREE.Group();
    leaf.name = `master_north_wall_wardrobe_600:door-leaf:${index + 1}`;
    leaf.userData.doorLeaf = true;
    pivot.add(leaf);
    const panel = addBox(leaf, 'master_north_wall_wardrobe_600', index, [doorWidth, 1.95, 0.018], [hingeSide === 'left' ? doorWidth / 2 : -doorWidth / 2, 1.025, 0], '#a98258', { part: `north-wardrobe-door-${index}`, materialRole: 'door_front' });
    panel.userData.objectId = `master_north_wall_wardrobe_600:door:${index}:panel`;
    const handle = addBox(leaf, 'master_north_wall_wardrobe_600', index + 10, [0.018, 0.16, 0.018], [hingeSide === 'left' ? doorWidth - 0.055 : -doorWidth + 0.055, 1.025, 0], '#765334', { part: `north-wardrobe-handle-${index}`, materialRole: 'hardware', metalness: 0.75, roughness: 0.3 });
    handle.userData.objectId = `master_north_wall_wardrobe_600:door:${index}:handle`;
    const hinge = addBox(pivot, 'master_north_wall_wardrobe_600', index + 20, [0.018, 1.92, 0.018], [hingeSide === 'left' ? 0.01 : -0.01, 1.025, 0.005], '#765334', { part: `north-wardrobe-hinge-${index}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
    hinge.userData.objectId = `master_north_wall_wardrobe_600:door:${index}:hinge`;
    group.add(pivot);
  });
  return group;
}

function buildPartitionWardrobeFixture(): THREE.Group {
  const group = new THREE.Group();
  group.userData.fixtureType = 'master_partition_wardrobe_1600';
  group.userData.defaultDoorState = 'closed';
  const recipe = FIXTURE_RECIPES.find((entry) => entry.type === 'master_partition_wardrobe_1600');
  recipe?.parts.forEach((part, index) => addPart(group, 'master_partition_wardrobe_1600', index, part));
  const doorWidth = 0.36;
  const doorCenters = [-0.60, -0.20, 0.20, 0.60];
  doorCenters.forEach((centerX, index) => {
    const hingeSide = index % 2 === 0 ? 'left' : 'right' as const;
    const hingeX = centerX + (hingeSide === 'left' ? -doorWidth / 2 : doorWidth / 2);
    const pivot = new THREE.Group();
    pivot.name = `master_partition_wardrobe_1600:door:${index + 1}`;
    pivot.userData = {
      objectId: `master_partition_wardrobe_1600:door:${index + 1}`,
      part: `partition-door-root-${index + 1}`,
      materialRole: 'door_root',
      doorIndex: index,
      hingeSide,
      state: 'closed',
      openLimitDeg: 95,
    };
    pivot.position.set(hingeX, 0, 0.281);
    const leaf = new THREE.Group();
    leaf.name = `master_partition_wardrobe_1600:door-leaf:${index + 1}`;
    leaf.userData.doorLeaf = true;
    pivot.add(leaf);
    const panel = addBox(leaf, 'master_partition_wardrobe_1600', index, [doorWidth, 2.02, 0.018], [hingeSide === 'left' ? doorWidth / 2 : -doorWidth / 2, 1.075, 0], '#c4b39e', { part: `partition-door-${index + 1}`, materialRole: 'door_front' });
    panel.userData.objectId = `master_partition_wardrobe_1600:door:${index + 1}:panel`;
    const handle = addBox(leaf, 'master_partition_wardrobe_1600', index + 10, [0.018, 0.16, 0.018], [hingeSide === 'left' ? doorWidth - 0.055 : -doorWidth + 0.055, 1.075, 0], '#765334', { part: `partition-handle-${index + 1}`, materialRole: 'hardware', metalness: 0.75, roughness: 0.3 });
    handle.userData.objectId = `master_partition_wardrobe_1600:door:${index + 1}:handle`;
    const seam = addBox(leaf, 'master_partition_wardrobe_1600', index + 20, [0.012, 2.02, 0.012], [hingeSide === 'left' ? doorWidth - 0.01 : -doorWidth + 0.01, 1.075, 0], '#806c57', { part: `partition-door-seam-${index + 1}`, materialRole: 'door_seam' });
    seam.userData.objectId = `master_partition_wardrobe_1600:door:${index + 1}:seam`;
    const hinge = addBox(pivot, 'master_partition_wardrobe_1600', index + 30, [0.018, 2.00, 0.018], [hingeSide === 'left' ? 0.01 : -0.01, 1.075, 0.005], '#765334', { part: `partition-hinge-${index + 1}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
    hinge.userData.objectId = `master_partition_wardrobe_1600:door:${index + 1}:hinge`;
    group.add(pivot);
  });
  return group;
}

/**
 * 解家具屏风顶：只认 item.screen_top 引用的吊顶分区，完成面底 = 房间板高 − 分区厚度。
 * 声明脚印必须整只落在分区平面内；缺上下文/断引用/越界一律抛诊断，不回落、不钳位。
 */
export function resolveFurnishingScreenTop(
  item: FurnishingItem,
  context: FurnishingCeilingContext | undefined,
): ResolvedFurnishingScreenTop {
  const label = item.id ?? item.type;
  if (item.screen_top === undefined) throw new Error(`家具 ${label} 缺少 screen_top 声明`);
  if (context === undefined) throw new Error(`家具 ${label} 声明 screen_top.ceiling_zone=${item.screen_top.ceiling_zone}，但调用方未提供吊顶/房间上下文`);
  const zone = context.ceilingZones.find((candidate) => candidate.id === item.screen_top!.ceiling_zone);
  if (zone === undefined) throw new Error(`家具 ${label} 的 screen_top.ceiling_zone="${item.screen_top.ceiling_zone}" 找不到吊顶分区`);
  const room = context.rooms.find((candidate) => candidate.id === zone.room);
  if (room === undefined) throw new Error(`家具 ${label} 的屏风顶分区 "${zone.id}" 所属房间 "${zone.room}" 不在房间上下文`);
  if (!['drop', 'integrated', 'aluminum_buckle'].includes(zone.type)) {
    throw new Error(`家具 ${label} 的屏风顶分区 "${zone.id}" 不是实心吊顶（type=${zone.type}）`);
  }
  if (zone.area === undefined) throw new Error(`家具 ${label} 的屏风顶分区 "${zone.id}" 缺 area，无法校验声明脚印`);
  const [x1, z1, x2, z2] = zone.area;
  if (![x1, z1, x2, z2].every(Number.isFinite) || x2 <= x1 || z2 <= z1) {
    throw new Error(`家具 ${label} 的屏风顶分区 "${zone.id}" area 非法：[${zone.area.join(',')}]`);
  }
  const footprint = pointMountHostBounds({
    id: label,
    x: item.x,
    z: item.z,
    rotation: item.rotation,
    width: item.width,
    depth: item.depth,
  });
  if (footprint === null) {
    throw new Error(`家具 ${label} 的屏风顶校验要求已放置 x/z、width/depth 与 90° 整数倍 rotation`);
  }
  const eps = 1e-9;
  if (footprint.minX < x1 - eps || footprint.maxX > x2 + eps || footprint.minZ < z1 - eps || footprint.maxZ > z2 + eps) {
    throw new Error(`家具 ${label} 声明脚印 x[${footprint.minX},${footprint.maxX}] z[${footprint.minZ},${footprint.maxZ}] 越出屏风顶分区 "${zone.id}" x[${x1},${x2}] z[${z1},${z2}]`);
  }
  return { topY: ceilingZoneBottomY(zone, room.height), zoneId: zone.id, footprint };
}

/**
 * 入户双面矮柜 + 通顶长虹玻璃屏风。局部 x=柜长、z=柜深、+z=东脸（鞋柜门），
 * −z=西脸（抽屉）；所有主尺寸来自 spec，屏风顶来自吊顶分区解算，不写死 2.50。
 */
export function buildEntryHalfHeightCabinet(spec: EntryHalfHeightCabinetSpec): THREE.Group {
  const { width, depth, cabinetHeight, screenTop } = spec;
  if (![width, depth, cabinetHeight, screenTop].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError(`entry_half_height_cabinet width/depth/cabinetHeight/screenTop 必须为有限正数（收到 ${width}/${depth}/${cabinetHeight}/${screenTop}）`);
  }
  const countertopThickness = 0.04;
  const bodyBottom = 0.15;
  const bodyTop = cabinetHeight - countertopThickness;
  const bandHeight = 0.13;
  const doorTop = bodyTop - bandHeight;
  const doorHeight = doorTop - bodyBottom;
  const glassBottom = cabinetHeight + 0.03;
  const glassTop = screenTop - 0.03;
  const glassHeight = glassTop - glassBottom;
  if (bodyTop <= bodyBottom || doorHeight <= 0 || glassHeight <= 0) {
    throw new RangeError(`entry_half_height_cabinet 竖向尺寸不成立：bodyTop=${bodyTop}, doorHeight=${doorHeight}, glassHeight=${glassHeight}`);
  }

  const group = new THREE.Group();
  group.userData.fixtureType = 'entry_half_height_cabinet';
  let i = 0;
  const walnut = '#503e2e';
  const warmWhite = '#f2ede2';
  const doorWhite = '#e5dfd4';
  const seam = '#3a3028';

  // 南北两端胡桃木落地侧板：厚 20mm、通深、外皮与柜端齐平。
  // rotation=90 时 local -x→world +z（南）、local +x→world -z（北）。
  addBox(group, 'entry_half_height_cabinet', i++, [0.02, bodyTop, depth], [-width / 2 + 0.01, bodyTop / 2, 0], walnut, { roughness: 0.55, part: 'walnut-side-south', materialRole: 'walnut_panel' });
  addBox(group, 'entry_half_height_cabinet', i++, [0.02, bodyTop, depth], [width / 2 - 0.01, bodyTop / 2, 0], walnut, { roughness: 0.55, part: 'walnut-side-north', materialRole: 'walnut_panel' });
  // 暖白柜体从 150mm 悬空底起步，留给扫地机与常穿鞋。
  addBox(group, 'entry_half_height_cabinet', i++, [width - 0.04, bodyTop - bodyBottom, depth - 0.036], [0, (bodyBottom + bodyTop) / 2, 0], warmWhite, { part: 'carcass', materialRole: 'cabinet_body' });

  const innerWidth = width - 0.04;
  const doorGap = 0.004;
  const doorWidth = (innerWidth - 2 * doorGap) / 3;
  const frontThickness = 0.018;
  const frontZ = depth / 2 - frontThickness / 2;
  const backZ = -frontZ;
  const doorY = (bodyBottom + doorTop) / 2;
  const bandY = (doorTop + bodyTop) / 2;
  for (let door = 0; door < 3; door++) {
    const x = -innerWidth / 2 + doorWidth / 2 + door * (doorWidth + doorGap);
    addBox(group, 'entry_half_height_cabinet', i++, [doorWidth, doorHeight, frontThickness], [x, doorY, frontZ], doorWhite, { part: `lower-door-${door + 1}`, materialRole: 'door_front' });
    addBox(group, 'entry_half_height_cabinet', i++, [doorWidth, bandHeight, frontThickness], [x, bandY, backZ], doorWhite, { part: `drawer-front-${door + 1}`, materialRole: 'drawer_front' });
  }
  // 东脸横带是暖白实板，不是抽屉面；三抽只生成本地 -z 西脸。
  addBox(group, 'entry_half_height_cabinet', i++, [innerWidth, bandHeight, frontThickness], [0, bandY, frontZ], warmWhite, { part: 'east-top-band', materialRole: 'cabinet_body' });
  for (let seamIndex = 0; seamIndex < 2; seamIndex++) {
    const x = -innerWidth / 2 + doorWidth + doorGap / 2 + seamIndex * (doorWidth + doorGap);
    addBox(group, 'entry_half_height_cabinet', i++, [doorGap, doorHeight, 0.004], [x, doorY, depth / 2 - 0.002], seam, { part: `lower-door-seam-${seamIndex + 1}`, materialRole: 'door_seam' });
    addBox(group, 'entry_half_height_cabinet', i++, [doorGap, bandHeight, 0.004], [x, bandY, -depth / 2 + 0.002], seam, { part: `drawer-seam-${seamIndex + 1}`, materialRole: 'door_seam' });
  }
  // 西脸下段为整块暖白封板，上段三抽；无拉手。
  addBox(group, 'entry_half_height_cabinet', i++, [innerWidth, doorHeight, frontThickness], [0, doorY, backZ], warmWhite, { part: 'west-fixed-panel', materialRole: 'back_panel' });

  // 胡桃木台面：长 1.49m（柜长 + 2×15mm）、深 0.47m（柜深 + 2×10mm）。
  addBox(group, 'entry_half_height_cabinet', i++, [width + 0.03, countertopThickness, depth + 0.02], [0, bodyTop + countertopThickness / 2, 0], walnut, { roughness: 0.5, part: 'countertop', materialRole: 'countertop' });

  // 柜底 3500K 插电灯带：东西各一条，沿柜脸内缩 40mm；自发光且不参与合批。
  const ledY = 0.148;
  for (const [face, sign] of [['east', 1], ['west', -1]] as const) {
    const led = addBox(group, 'entry_half_height_cabinet', i++, [1.30, 0.008, 0.012], [0, ledY, sign * (depth / 2 - 0.04)], '#ffd7a0', {
      part: `led-strip-${face}`,
      materialRole: 'led_strip',
      emissive: '#ffd7a0',
      emissiveIntensity: 2,
      noBatch: true,
    });
    led.userData.colorTemperatureK = 3500;
  }

  // 屏风：柜体东西向中线（local z=0）；立柱顶抵顶轨下沿，绝不越出顶轨。
  const frameDepth = 0.028;
  const postWidth = 0.03;
  addBox(group, 'entry_half_height_cabinet', i++, [width, 0.03, frameDepth], [0, cabinetHeight + 0.015, 0], walnut, { roughness: 0.55, part: 'screen-bottom-rail', materialRole: 'screen_frame' });
  addBox(group, 'entry_half_height_cabinet', i++, [width, 0.03, frameDepth], [0, screenTop - 0.015, 0], walnut, { roughness: 0.55, part: 'screen-top-rail', materialRole: 'screen_frame' });
  for (const [post, sign] of [['south', -1], ['north', 1]] as const) {
    addBox(group, 'entry_half_height_cabinet', i++, [postWidth, glassHeight, frameDepth], [sign * (width / 2 - postWidth / 2), (glassBottom + glassTop) / 2, 0], walnut, { roughness: 0.55, part: `screen-post-${post}`, materialRole: 'screen_frame' });
  }
  addPart(group, 'entry_half_height_cabinet', i++, {
    shape: 'box',
    size: [width - 2 * postWidth, glassHeight, 0.008],
    position: [0, (glassBottom + glassTop) / 2, 0],
    color: '#dff4ff',
    materialRole: 'fluted_glass',
    part: 'screen-fluted-glass',
    paneWidth: width - 2 * postWidth,
    opacity: 0.3,
  });
  return group;
}

export interface StudySeasonalWardrobeNicheSpec {
  /** 整柜沿墙长（m，实际尺寸）。 */
  width: number;
  /** 柜深（m）。 */
  depth: number;
  /** 柜高（m），缺省为配方原高 2.40。 */
  height?: number;
  /** 东端开放格列宽度（m）：必须 0 < end_niche_width < width − 0.60，否则 fail-closed 抛错。靠门（东）一侧不设立板。 */
  end_niche_width: number;
}

/**
 * 2026-12-16 书房北墙衣柜东端开放格（AES-Z4-01 深化）：
 * 西段沿用 study_seasonal_wardrobe_wall 原配方（三门 + 门缝 + 拉手 + 内部层板/挂杆），
 * 按剩余宽度等比缩放；东端让出 end_niche_width 开放格列，进深同柜：
 * - 下部 0–0.90m 封闭抽屉柜（柜体 + 两道抽屉面 + 竖条拉手，与门同材质风格）；
 * - 0.90m 至柜顶开放：无门、无背板（直接露墙），西侧 18mm 立板 + 顶板（靠门东侧无立板，
 *   2026-12-16 业主裁定：门口伸手可及格内墙面的面板），
 *   两层 18mm 示意层板，**板面标高** 1.70m / 2.05m（板底 = 板面 − 0.018m）。
 * 不声明 end_niche_width（或 0）走原 buildFixture 配方，输出与 golden 一致。
 */
export function buildStudySeasonalWardrobeWallWithNiche(spec: StudySeasonalWardrobeNicheSpec): THREE.Group {
  const { width, depth } = spec;
  const height = spec.height ?? 2.40;
  const niche = spec.end_niche_width;
  if (![width, depth, height].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError(`study_seasonal_wardrobe_wall 开放格: width/depth/height 必须为有限正数（收到 ${width}/${depth}/${height}）`);
  }
  const panelThick = 0.018;
  const drawerMargin = 0.02;
  // 最小可行开放格宽 = 两侧板位 + 抽屉面留边（同时保证 innerWidth = niche − 2×panelThick ≥ 0.02、
  // drawerWidth = niche − drawerMargin > 0）；更小的正数无法建出合法几何，必须 fail-closed 拒绝而非钳位。
  const minNicheWidth = 2 * panelThick + drawerMargin;
  const nicheLimit = width - 0.60;
  if (!Number.isFinite(niche) || niche <= 0 || niche < minNicheWidth - 1e-9 || niche >= nicheLimit - 1e-9) {
    throw new RangeError(`study_seasonal_wardrobe_wall 开放格: end_niche_width 必须 > 0、≥ ${minNicheWidth.toFixed(3)}（两侧板位 + 抽屉面留边）且 < width − 0.60（收到 ${String(niche)}，width=${width}）`);
  }

  const group = new THREE.Group();
  const nominalWidth = 1.70;
  const nominalDepth = 0.55;
  const nominalHeight = 2.40;
  const remainingWidth = width - niche;
  const sx = remainingWidth / nominalWidth;
  const sy = height / nominalHeight;
  const sz = depth / nominalDepth;

  // 西段三门区：原配方整体等比缩放（宽按剩余宽度），西对齐到整柜西缘。
  const west = buildFixture('study_seasonal_wardrobe_wall');
  if (!west) throw new Error('study_seasonal_wardrobe_wall 原配方缺失');
  west.scale.set(sx, sy, sz);
  west.position.x = -niche / 2;
  group.add(west);

  const partType = 'study_seasonal_wardrobe_wall';
  const xBoundary = width / 2 - niche;
  const xNiche = width / 2 - niche / 2;
  // 与配方门面/拉手同比例（原配方门面中心 z=0.286、拉手 z=0.2935，柜深 0.55）。
  const frontZ = 0.286 * sz;
  const handleZ = 0.2935 * sz;
  const drawerTop = 0.90 * sy;
  const shelfTopLow = 1.70 * sy;
  const shelfTopHigh = 2.05 * sy;
  let index = 0;
  const box = (size: [number, number, number], position: [number, number, number], color: string, part: string, materialRole: string, roughness = 0.55, extra: Partial<FixturePart> = {}) =>
    addBox(group, partType,index++, size, position, color, { part, materialRole, roughness, ...extra });

  // 下部 0–0.90m 封闭抽屉柜：踢脚 + 柜体（顶面 0.90）+ 两抽面 + 两道竖条拉手。
  const plinthHeight = 0.08 * sy;
  const bodyHeight = drawerTop - plinthHeight;
  box([niche, plinthHeight, Math.max(0.02, depth - 0.06)], [xNiche, plinthHeight / 2, 0], '#c9c4ba', 'niche-plinth', 'plinth', 0.6);
  box([niche, bodyHeight, depth], [xNiche, plinthHeight + bodyHeight / 2, 0], '#e8e4dc', 'niche-drawer-cabinet-carcass', 'cabinet_body', 0.55);
  const drawerWidth = niche - drawerMargin;
  const drawerThick = 0.018;
  const lowerY = [0.12 * sy, 0.48 * sy] as const;
  const upperY = [0.52 * sy, 0.88 * sy] as const;
  for (const [name, span] of [['lower', lowerY], ['upper', upperY]] as const) {
    const bottom = span[0];
    const top = span[1];
    const centerY = (bottom + top) / 2;
    const faceHeight = top - bottom;
    box([drawerWidth, faceHeight, drawerThick], [xNiche, centerY, frontZ], '#efece4', `niche-drawer-${name}`, 'drawer_front', 0.5);
    addPart(group, partType, index++, {
      shape: 'cylinder',
      size: [0.009, Math.min(0.14, faceHeight * 0.4), 0.009],
      position: [xNiche, centerY, handleZ],
      color: '#6b6660',
      metalness: 0.6,
      roughness: 0.4,
      part: `niche-drawer-handle-${name}`,
      materialRole: 'hardware',
    });
  }

  // 0.90m 至柜顶开放段：西侧 18mm 立板 + 顶板 + 两层示意层板；无门、无背板（露墙）。
  // 2026-12-16 业主裁定：靠门（东）一侧不设立板——装了立板后从门口伸手够不到格内墙面的 86 双联；
  // 顶板与层板自西立板一直伸到柜东缘（里端固定在墙面/西立板上）。
  const openHeight = height - drawerTop;
  const openCenterY = drawerTop + openHeight / 2;
  const sidePanelWidth = panelThick;
  const innerWidth = niche - panelThick;
  const xInner = xBoundary + panelThick + innerWidth / 2;
  box([sidePanelWidth, openHeight, depth], [xBoundary + panelThick / 2, openCenterY, 0], '#e8e4dc', 'niche-side-west', 'end_panel', 0.55);
  box([innerWidth, panelThick, depth], [xInner, height - panelThick / 2, 0], '#e8e4dc', 'niche-top', 'cabinet_body', 0.55);
  for (const [name, topElevation] of [['low', shelfTopLow], ['high', shelfTopHigh]] as const) {
    box(
      [innerWidth, panelThick, Math.max(0.02, depth - 0.08)],
      [xInner, topElevation - panelThick / 2, 0],
      '#dcd8ce',
      `niche-shelf-${name}`,
      'shelf',
      0.55,
    );
  }
  return group;
}

export function buildFixture(type: string): THREE.Group | null {
  // 冷凝链三件的零件位置由锚点派生的链几何决定（见文件末 buildCondensate*），
  // 静态配方路径对它们返回 null——误走通用路径会建出一个空/错位件，立刻显形。
  if ((CONDENSATE_CHAIN_FURNITURE_TYPES as readonly string[]).includes(type)) return null;
  // 厨房水槽走参数化 buildKitchenSink（700×400 大单槽 + 鹅颈龙头）；静态配方已删，
  // buildFixture 给缺省规格，placed 条目经 buildFurnishingModel 按 support.surface 派生台面高。
  if (type === 'sink') return buildKitchenSink();
  // 源氏试摆参数化 type：buildFixture 给目录缺省包络，placed 条目经 buildFurnishingModel
  // 按行内实核外径建模（缺失即抛错，不拿目录值摆位）。
  if (type === 'yuanshi_sofa') return buildYuanshiSofa({ width: 2.65, depth: 0.95, cabinetHeight: 0.75 });
  if (type === 'yuanshi_footstool') return buildYuanshiFootstool({ width: 0.5, depth: 0.4, cabinetHeight: 0.42 });
  if (type === 'yuanshi_sideboard') return buildYuanshiSideboard({ width: 1.5, depth: 0.45, cabinetHeight: 0.85 });
  if (type === 'yuanshi_chest') return buildYuanshiChest({ width: 1.2, depth: 0.4, cabinetHeight: 0.75 });
  if (type === 'master_partition_wardrobe_1600') return buildPartitionWardrobeFixture();
  if (type === 'master_north_wall_wardrobe_600') return buildNorthWallWardrobeFixture();
  if (type === 'master_north_wall_wardrobe_950') return buildNorthWallWardrobe950Fixture();
  if (type === 'master_north_wall_wardrobe_650') return buildNorthWallWardrobe650Fixture();
  const recipe = FIXTURE_RECIPES.find((r) => r.type === type);
  if (!recipe) return null;
  const group = new THREE.Group();
  recipe.parts.forEach((part, index) => {
    if (recipe.offsetY === undefined) {
      addPart(group, type, index, part);
      return;
    }
    const [x, y, z] = part.position ?? [0, 0, 0];
    addPart(group, type, index, { ...part, position: [x, y + recipe.offsetY, z] });
  });
  return group;
}

/**
 * 为一件 furnishing 建出 3D 模型（与 SceneBuilder.buildFurniture 同分发；verify 的支撑
 * 检查与测试共用这一份，不另立第二套建模口径）。返回 null 表示该件无模型（冷凝链示意件
 * 走链几何、vanity 布局非法等——调用方按「无模型」处理，不静默发明）。
 * 注意：本函数与 SceneBuilder.buildFurniture 是两份分发，必须同步改动；支撑检查是
 * 哨兵——两路漂移时建模底/顶对不上支撑声明，verify:furniture 即红。
 */
export function buildFurnishingModel(
  item: FurnishingItem,
  hosts: ReadonlyMap<string, Pick<FurnishingItem, 'support' | 'cabinetHeight'>> = new Map(),
  ceilingContext?: FurnishingCeilingContext,
): THREE.Group | null {
  if (item.type === 'entry_half_height_cabinet') {
    if (item.width === undefined || item.depth === undefined || item.cabinetHeight === undefined) {
      throw new Error('entry_half_height_cabinet 必须声明 width/depth/cabinetHeight');
    }
    if (item.screen_top === undefined) throw new Error('entry_half_height_cabinet 必须声明 screen_top.ceiling_zone');
    const screen = resolveFurnishingScreenTop(item, ceilingContext);
    return buildEntryHalfHeightCabinet({
      width: item.width,
      depth: item.depth,
      cabinetHeight: item.cabinetHeight,
      screenTop: screen.topY,
    });
  }
  if (item.type === 'duct_cover') {
    if (item.width === undefined || item.depth === undefined || item.cabinetHeight === undefined
      || item.support?.kind !== 'furniture') {
      throw new Error('duct_cover 必须声明 width/depth/cabinetHeight 与 furniture 支撑');
    }
    const surface = resolveSupportSurface(item.support, hosts);
    // 顶面严格等于派生承托面 + 声明高度；避免 Box3 float32 缩放把完成面压到吊顶面下。
    const group = new THREE.Group();
    addBox(group, 'duct_cover', 0, [item.width, item.cabinetHeight, item.depth],
      [0, surface + item.cabinetHeight / 2, 0], '#c7c9c8',
      { metalness: 0.55, roughness: 0.32, part: 'hood-chimney-cover', materialRole: 'fixture_metal' });
    return group;
  }
  if (item.type === 'cabinet_base' && item.width !== undefined && item.depth !== undefined && item.cabinetHeight !== undefined) {
    // 2026-12-12 挂墙吊柜：support.kind=wall 时把柜底抬到声明 bottom（落地导台柜无 support.bottom，保持 0）。
    // 2026-12-16 烟机吊柜带：support.kind=furniture 时柜底由宿主承托面派生（host_top = 烟机顶面），同口径抬高。
    const bottomY = item.support?.kind === 'wall' && item.support.bottom !== undefined
      ? item.support.bottom
      : item.support?.kind === 'furniture'
        ? resolveSupportSurface(item.support, hosts)
        : undefined;
    return buildCabinetBase({
      width: item.width,
      depth: item.depth,
      cabinetHeight: item.cabinetHeight,
      ...(bottomY !== undefined ? { bottomY } : {}),
      back_access: item.back_access,
      back_open_depth: item.back_open_depth,
      back_shelves: item.back_shelves,
      drawer_rows: item.drawer_rows,
      front_style: item.front_style,
    });
  }
  if (item.type === 'kitchen_cabinet_run' && item.length !== undefined && item.depth !== undefined) {
    return buildKitchenCabinetRun({ length: item.length, depth: item.depth, cabinetHeight: item.cabinetHeight, countertopThickness: item.countertopThickness, cutouts: item.cutouts, wallSide: item.wall_side, rotation: item.rotation, curtainCavityM: item.curtain_cavity_m });
  }
  if (item.type === 'kitchen_countertop_bridge' && item.length !== undefined && item.depth !== undefined && item.countertopThickness !== undefined) {
    return buildKitchenCountertopBridge({ length: item.length, depth: item.depth, countertopThickness: item.countertopThickness, curtainCavityM: item.curtain_cavity_m });
  }
  if (item.type === 'bath_side_cabinet' && item.length !== undefined && item.depth !== undefined) {
    return buildBathSideCabinetRun({ length: item.length, depth: item.depth, cabinetHeight: item.cabinetHeight });
  }
  if (item.type === 'study_seasonal_wardrobe_wall' && item.end_niche_width !== undefined && item.end_niche_width !== 0) {
    const dims = FURNITURE_DIMS.study_seasonal_wardrobe_wall;
    const width = item.width ?? dims.width;
    const depth = item.depth ?? dims.depth;
    return buildStudySeasonalWardrobeWallWithNiche({
      width,
      depth,
      ...(item.cabinetHeight !== undefined ? { height: item.cabinetHeight } : {}),
      end_niche_width: item.end_niche_width,
    });
  }
  if (item.type === 'wardrobe_180') return buildWardrobe180(item.cabinetHeight, item.width);
  // 源氏试摆参数化 type：外径必须行内声明（实核尺寸），缺失 fail-closed；
  // 款式参数走 yuanshi_spec + 既有 drawer_rows。
  if (item.type === 'yuanshi_sofa' || item.type === 'yuanshi_footstool'
    || item.type === 'yuanshi_sideboard' || item.type === 'yuanshi_chest') {
    if (item.width === undefined || item.depth === undefined || item.cabinetHeight === undefined) {
      throw new Error(`${item.type} 必须声明 width/depth/cabinetHeight（成品实核外径）`);
    }
    const spec: YuanshiFurnitureSpec = item.yuanshi_spec ?? {};
    if (item.type === 'yuanshi_sofa') {
      return buildYuanshiSofa({
        width: item.width, depth: item.depth, cabinetHeight: item.cabinetHeight,
        seatHeight: spec.seat_height, cushionCount: spec.cushion_count, armStyle: spec.arm_style,
      });
    }
    if (item.type === 'yuanshi_footstool') {
      return buildYuanshiFootstool({ width: item.width, depth: item.depth, cabinetHeight: item.cabinetHeight });
    }
    if (item.type === 'yuanshi_sideboard') {
      return buildYuanshiSideboard({
        width: item.width, depth: item.depth, cabinetHeight: item.cabinetHeight,
        drawerRows: item.drawer_rows, doorColumns: spec.door_columns,
        countertopStyle: spec.countertop_style, legStyle: spec.leg_style, cableHole: spec.cable_hole,
      });
    }
    return buildYuanshiChest({
      width: item.width, depth: item.depth, cabinetHeight: item.cabinetHeight,
      drawerRows: item.drawer_rows, drawerColumns: spec.drawer_columns,
      legStyle: spec.leg_style, stackLevels: spec.stack_levels,
    });
  }
  // 圆餐桌参数化扩展：仅声明 yuanshi_spec 时按直径/腿型建模（深胡桃台面）；
  // 未声明保持既有静态配方 + 行内尺寸缩放不变（现役 Ø1.35 条目行为不漂移）。
  if (item.type === 'dining_table_round' && item.yuanshi_spec !== undefined) {
    const diameter = item.width ?? item.depth;
    if (diameter === undefined) {
      throw new Error('dining_table_round 参数化必须声明 width（桌面直径）');
    }
    return buildDiningTableRoundParam({
      diameter,
      ...(item.cabinetHeight !== undefined ? { height: item.cabinetHeight } : {}),
      legStyle: item.yuanshi_spec?.table_leg_style,
    });
  }
  if (item.type === 'sink') {
    // 台面高只认 inset 支撑声明（kitchen.sink surface 0.89）；行内 width/depth 若声明即盆开孔尺寸。
    return buildKitchenSink({
      ...(item.width !== undefined ? { width: item.width } : {}),
      ...(item.depth !== undefined ? { depth: item.depth } : {}),
      ...(item.support?.kind === 'inset' ? { countertopY: item.support.surface } : {}),
    });
  }
  if (item.type === 'vanity') {
    const layout = resolveVanityLayout(item.vanity_layout);
    if (!layout.ok) return null;
    return buildVanity(layout.layout);
  }
  const model = buildFixture(item.type);
  if (model && item.width !== undefined && item.depth !== undefined) {
    // 行内尺寸优先于目录尺寸（与 SceneBuilder.buildFurniture 同口径）。
    const dims = FURNITURE_DIMS[item.type];
    if (dims && dims.width > 0 && dims.depth > 0) {
      model.scale.set(item.width / dims.width, 1, item.depth / dims.depth);
    } else {
      const box = new THREE.Box3().setFromObject(model);
      const builtWidth = box.max.x - box.min.x;
      const builtDepth = box.max.z - box.min.z;
      if (builtWidth > 0 && builtDepth > 0) {
        model.scale.set(item.width / builtWidth, 1, item.depth / builtDepth);
      }
    }
  }
  if (model && item.cabinetHeight !== undefined && item.cabinetHeight > 0) {
    // 行内高度优先：先按实测总高缩放，再把支撑脸锚回声明位置。缩放围绕局部原点会把
    // 挂墙件底一起挪走（range_hood 0.573→0.673 时底从 1.35 漂到 1.586），这里显式复位。
    const box = new THREE.Box3().setFromObject(model);
    const builtHeight = box.max.y - box.min.y;
    if (builtHeight > 0) {
      model.scale.y = item.cabinetHeight / builtHeight;
      model.updateMatrixWorld(true);
      const scaled = new THREE.Box3().setFromObject(model);
      const support = item.support;
      if (support?.kind === 'wall') model.position.y += support.bottom - scaled.min.y;
      else if (support?.kind === 'floor') model.position.y += -scaled.min.y;
      else if (support?.kind === 'furniture') {
        model.position.y += resolveSupportSurface(support, hosts) - scaled.min.y;
      } else if (support?.kind === 'ceiling') {
        model.position.y += support.face - (support.drop ?? 0) - scaled.max.y;
      }
    }
  }
  return model;
}

/**
 * 一件 furnishing 的建模竖向包络（Box3 实测 y 向最小/最大值，与 SceneBuilder 渲染同口径）。
 * 支撑检查读它：floor/wall/furniture 比底，inset 比「底 < 面 ≤ 顶」，ceiling 比顶。
 * 无模型时返回 null（调用方按该件无竖向几何处理）。
 */
export function furnishingBuiltBounds(
  item: FurnishingItem,
  hosts: ReadonlyMap<string, Pick<FurnishingItem, 'support' | 'cabinetHeight'>> = new Map(),
  ceilingContext?: FurnishingCeilingContext,
): { bottom: number; top: number } | null {
  const model = buildFurnishingModel(item, hosts, ceilingContext);
  if (!model) return null;
  const box = new THREE.Box3().setFromObject(model);
  return { bottom: box.min.y, top: box.max.y };
}

/** 定制 1.8m 衣柜：保持 1.8×0.6 外轮廓，补足门板、踢脚、顶封板与内部层板；width 可收窄。 */
export function buildWardrobe180(totalHeight = 2.5, width = 1.8): THREE.Group {
  const filler = 0.1;
  const bodyHeight = totalHeight - filler;
  const group = new THREE.Group();
  let i = 0;
  addBox(group, 'wardrobe_180', i++, [1.8, bodyHeight, 0.6], [0, bodyHeight / 2, 0], '#8B7355', { part: 'carcass', materialRole: 'cabinet_body' });
  addBox(group, 'wardrobe_180', i++, [1.8, filler, 0.6], [0, bodyHeight + filler / 2, 0], '#8B7355', { part: 'top-filler', materialRole: 'top_filler' });
  // Default front is -z; the northwest bedroom wardrobe faces north into the room.
  addBox(group, 'wardrobe_180', i++, [1.72, 0.08, 0.02], [0, 0.04, -0.29], '#604b38', { part: 'plinth', materialRole: 'plinth' });
  // 2026-12-18 业主裁定全屋衣柜统一平开门：四扇铰开（1.5m 柜每扇 0.375m、1.8m 柜每扇 0.45m，
  // 局部坐标按 1.8 基准四等分、随 group.scale.x 收窄），两两对开、拉手在中缝侧。
  for (let index = 0; index < 4; index++) {
    const x = -0.675 + index * 0.45;
    addBox(group, 'wardrobe_180', i++, [0.436, bodyHeight - 0.14, 0.018], [x, (bodyHeight + 0.08) / 2, -0.291], '#967b5a', { part: `door-panel-${index + 1}`, materialRole: 'door_front' });
    const handleX = x + (index % 2 === 0 ? 0.19 : -0.19);
    addBox(group, 'wardrobe_180', i++, [0.016, 0.28, 0.016], [handleX, 1.05, -0.292], '#504b46', { part: `door-handle-${index + 1}`, materialRole: 'hardware' });
  }
  addBox(group, 'wardrobe_180', i++, [1.68, 0.025, 0.52], [0, 1.05, 0], '#a48763', { part: 'interior-shelf', materialRole: 'shelf' });
  addPart(group, 'wardrobe_180', i++, { shape: 'cylinder', size: [0.018, 0.5, 0.018], position: [0, Math.min(bodyHeight - 0.18, 1.75), 0], rotation: [0, 0, Math.PI / 2], color: '#504b46', metalness: 0.7, roughness: 0.35, part: 'hanging-rod', materialRole: 'hardware' });
  group.scale.x = width / 1.8;
  return group;
}

/**
 * 参数化无台面地柜。宽、深、高只来自 placed 条目的行内声明；本函数不提供默认尺寸。
 * 局部 -z 为统一正面，调用方 rotation=180 时正面朝南。柜体与门板控制在声明包络内。
 *
 * 早餐吧台可选构造：`back_access: open` 在本地 +z 柜背生成无门开放格；
 * `front_style: fixed` 生成无拉手固定门板，`drawers` 生成整宽多抽。
 */
export function buildCabinetBase(spec: CabinetBaseSpec): THREE.Group {
  const { width, depth, cabinetHeight } = spec;
  if (![width, depth, cabinetHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError(`cabinet_base width/depth/cabinetHeight 必须为有限正数（收到 ${width}/${depth}/${cabinetHeight}）`);
  }

  const backAccess = spec.back_access ?? 'closed';
  const drawerRows = spec.drawer_rows ?? 1;
  const frontStyle = spec.front_style ?? 'mixed';
  if (!['mixed', 'drawers', 'fixed'].includes(frontStyle)) {
    throw new RangeError(`cabinet_base front_style 必须为 mixed/drawers/fixed（收到 ${String(frontStyle)}）`);
  }
  if (!Number.isInteger(drawerRows) || drawerRows < 1) {
    throw new RangeError(`cabinet_base drawer_rows 必须为正整数（收到 ${String(drawerRows)}）`);
  }
  if (backAccess === 'open') {
    if (!Number.isFinite(spec.back_open_depth) || (spec.back_open_depth ?? 0) <= 0 || (spec.back_open_depth ?? 0) >= depth) {
      throw new RangeError(`cabinet_base back_access: open 要求 0 < back_open_depth < depth（收到 ${String(spec.back_open_depth)} / ${depth}）`);
    }
    if (!Number.isInteger(spec.back_shelves) || (spec.back_shelves ?? -1) < 0) {
      throw new RangeError(`cabinet_base back_access: open 要求 back_shelves 为非负整数（收到 ${String(spec.back_shelves)}）`);
    }
  }

  const group = new THREE.Group();
  group.userData.fixtureType = 'cabinet_base';
  // 2026-12-12 挂墙吊柜：support.kind=wall 时把柜底抬到声明 bottom（落地导台柜无 support.bottom，保持 0）。
  if (spec.bottomY !== undefined && Number.isFinite(spec.bottomY)) group.position.y = spec.bottomY;
  let i = 0;

  const plinthHeight = Math.min(0.08, cabinetHeight * 0.2);
  const plinthInsetX = Math.min(0.04, width * 0.1);
  const plinthInsetZ = Math.min(0.03, depth * 0.1);
  addBox(group, 'cabinet_base', i++, [width - 2 * plinthInsetX, plinthHeight, depth - 2 * plinthInsetZ], [0, plinthHeight / 2, 0], '#4c4237', { part: 'plinth', materialRole: 'plinth' });

  const frontThickness = Math.min(0.018, depth * 0.1);
  const panelThickness = Math.min(0.018, width * 0.08, depth * 0.08);
  const handleDepth = Math.min(0.006, frontThickness / 3);
  const panelDepth = frontThickness - handleDepth;
  const bodyHeight = cabinetHeight - plinthHeight;

  if (backAccess === 'open') {
    const openDepth = spec.back_open_depth!;
    const shelfCount = spec.back_shelves!;
    const sideX = width / 2 - panelThickness / 2;
    const bodyY = plinthHeight + bodyHeight / 2;
    addBox(group, 'cabinet_base', i++, [panelThickness, bodyHeight, depth], [-sideX, bodyY, 0], '#b79e7c', { part: 'open-back-side-west', materialRole: 'cabinet_body' });
    addBox(group, 'cabinet_base', i++, [panelThickness, bodyHeight, depth], [sideX, bodyY, 0], '#b79e7c', { part: 'open-back-side-east', materialRole: 'cabinet_body' });
    addBox(group, 'cabinet_base', i++, [width, panelThickness, depth], [0, cabinetHeight - panelThickness / 2, 0], '#b79e7c', { part: 'open-back-top', materialRole: 'cabinet_body' });
    addBox(group, 'cabinet_base', i++, [width, panelThickness, depth], [0, plinthHeight + panelThickness / 2, 0], '#b79e7c', { part: 'open-back-bottom', materialRole: 'cabinet_body' });
    const dividerZ = depth / 2 - openDepth;
    addBox(group, 'cabinet_base', i++, [width - 2 * panelThickness, bodyHeight - 2 * panelThickness, panelThickness], [0, bodyY, dividerZ], '#b79e7c', { part: 'open-back-divider', materialRole: 'cabinet_body' });
    const shelfBottom = plinthHeight + panelThickness;
    const shelfTop = cabinetHeight - panelThickness;
    for (let shelf = 1; shelf <= shelfCount; shelf++) {
      const y = shelfBottom + (shelfTop - shelfBottom) * (shelf / (shelfCount + 1));
      addBox(group, 'cabinet_base', i++, [width - 2 * panelThickness, panelThickness, openDepth - panelThickness], [0, y, depth / 2 - openDepth / 2], '#c7b49a', { part: `open-back-shelf-${shelf}`, materialRole: 'shelf' });
    }
  } else {
    addBox(group, 'cabinet_base', i++, [width, bodyHeight, depth - frontThickness], [0, plinthHeight + bodyHeight / 2, frontThickness / 2], '#b79e7c', { part: 'carcass', materialRole: 'cabinet_body' });
  }

  // 台面与柜体之间的 10mm 暗缝：几何仍共面承托，视觉上读出阴影缝。
  addBox(group, 'cabinet_base', i++, [Math.max(0.02, width - 0.02), 0.01, Math.max(0.02, depth - 0.02)], [0, cabinetHeight - 0.005, 0], '#4c4237', { part: 'shadow-gap', materialRole: 'cabinet_body' });

  const topGap = Math.min(0.01, bodyHeight * 0.05);
  const bottomGap = Math.min(0.01, bodyHeight * 0.05);
  const panelZ = -depth / 2 + handleDepth + panelDepth / 2;
  const handleZ = -depth / 2 + handleDepth / 2;

  if (frontStyle === 'fixed') {
    const bayCount = Math.max(1, Math.ceil(width / 0.6));
    const bayWidth = width / bayCount;
    const frontGap = Math.min(0.018, bayWidth * 0.05);
    const frontWidth = bayWidth - frontGap;
    const panelHeight = bodyHeight - topGap - bottomGap;
    const panelTop = plinthHeight + bottomGap + panelHeight;
    for (let bay = 0; bay < bayCount; bay++) {
      const x = -width / 2 + bayWidth * (bay + 0.5);
      addBox(group, 'cabinet_base', i++, [frontWidth, panelHeight, panelDepth], [x, plinthHeight + bottomGap + panelHeight / 2, panelZ], '#c3a986', { part: `fixed-panel-${bay + 1}`, materialRole: 'door_front' });
      addBox(group, 'cabinet_base', i++, [Math.min(0.16, frontWidth * 0.4), 0.008, 0.002], [x, panelTop - 0.035, -depth / 2 + handleDepth - 0.001], '#8d775b', { part: `fixed-handleless-slot-${bay + 1}`, materialRole: 'door_reveal' });
    }
    for (let bay = 1; bay < bayCount; bay++) {
      const x = -width / 2 + bayWidth * bay;
      addBox(group, 'cabinet_base', i++, [Math.min(0.008, bayWidth * 0.04), panelHeight, handleDepth], [x, plinthHeight + bottomGap + panelHeight / 2, handleZ], '#8d775b', { part: `fixed-seam-${bay}`, materialRole: 'door_seam' });
    }
  } else if (frontStyle === 'drawers' || drawerRows > 1) {
    const seamGap = Math.min(0.008, bodyHeight * 0.02);
    const frontWidth = width - Math.min(0.018, width * 0.05);
    const drawerHeight = (cabinetHeight - plinthHeight - topGap - bottomGap - seamGap * (drawerRows - 1)) / drawerRows;
    const handleWidth = Math.min(0.28, frontWidth * 0.3);
    const handleHeight = Math.min(0.012, drawerHeight * 0.15);
    for (let row = 0; row < drawerRows; row++) {
      const drawerTop = cabinetHeight - topGap - row * (drawerHeight + seamGap);
      const drawerBottom = drawerTop - drawerHeight;
      addBox(group, 'cabinet_base', i++, [frontWidth, drawerHeight, panelDepth], [0, (drawerBottom + drawerTop) / 2, panelZ], '#b18f68', { part: `drawer-front-${row + 1}`, materialRole: 'drawer_front' });
      addBox(group, 'cabinet_base', i++, [handleWidth, handleHeight, handleDepth], [0, drawerTop - Math.min(0.03, drawerHeight * 0.25), handleZ], '#5a4a3d', { part: `drawer-handle-${row + 1}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
      if (row < drawerRows - 1) {
        addBox(group, 'cabinet_base', i++, [frontWidth, 0.006, 0.002], [0, drawerBottom - seamGap / 2, -depth / 2 + handleDepth - 0.001], '#8d775b', { part: `drawer-shadow-reveal-${row + 1}`, materialRole: 'door_reveal' });
      }
    }
  } else {
    const bayCount = Math.max(1, Math.ceil(width / 0.6));
    const bayWidth = width / bayCount;
    const frontGap = Math.min(0.018, bayWidth * 0.05);
    const frontWidth = bayWidth - frontGap;
    const seamGap = Math.min(0.006, bodyHeight * 0.02);
    const drawerHeight = Math.min(0.16, bodyHeight * 0.25);
    const drawerTop = cabinetHeight - topGap;
    const drawerBottom = drawerTop - drawerHeight;
    const handleWidth = Math.min(0.12, frontWidth * 0.3);
    const handleHeight = Math.min(0.012, drawerHeight * 0.15);

    for (let bay = 0; bay < bayCount; bay++) {
      const x = -width / 2 + bayWidth * (bay + 0.5);
      if (bay === 0) {
        addBox(group, 'cabinet_base', i++, [frontWidth, drawerHeight, panelDepth], [x, (drawerBottom + drawerTop) / 2, panelZ], '#b18f68', { part: 'drawer-front-1', materialRole: 'drawer_front' });
        addBox(group, 'cabinet_base', i++, [handleWidth, handleHeight, handleDepth], [x, drawerTop - Math.min(0.03, drawerHeight * 0.25), handleZ], '#5a4a3d', { part: 'drawer-handle-1', materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
      }
      const doorBottom = plinthHeight + bottomGap;
      const doorTop = bay === 0 ? drawerBottom - seamGap : cabinetHeight - topGap;
      const doorHeight = doorTop - doorBottom;
      if (doorHeight > 0) {
        addBox(group, 'cabinet_base', i++, [frontWidth, doorHeight, panelDepth], [x, (doorBottom + doorTop) / 2, panelZ], '#c3a986', { part: `door-panel-${bay + 1}`, materialRole: 'door_front' });
        addBox(group, 'cabinet_base', i++, [handleWidth, handleHeight, handleDepth], [x, doorTop - Math.min(0.04, doorHeight * 0.15), handleZ], '#5a4a3d', { part: `door-handle-${bay + 1}`, materialRole: 'hardware', metalness: 0.65, roughness: 0.35 });
        if (bay === 0) {
          addBox(group, 'cabinet_base', i++, [frontWidth, 0.006, 0.002], [x, drawerBottom - seamGap / 2, -depth / 2 + handleDepth - 0.001], '#8d775b', { part: 'drawer-door-shadow-reveal', materialRole: 'door_reveal' });
        }
      }
    }
    for (let bay = 1; bay < bayCount; bay++) {
      const x = -width / 2 + bayWidth * bay;
      addBox(group, 'cabinet_base', i++, [Math.min(0.008, bayWidth * 0.04), bodyHeight - topGap - bottomGap, handleDepth], [x, plinthHeight + bottomGap + (bodyHeight - topGap - bottomGap) / 2, handleZ], '#8d775b', { part: `door-seam-${bay}`, materialRole: 'door_seam' });
    }
  }
  return group;
}

// ── 源氏木语成品家具试摆参数化配方（2026-12-19 并行预备线） ──────────────
// 色块程序化：外径只来自 placed 条目行内 width/depth/cabinetHeight，款式走
// yuanshi_spec（见 shared/types.ts YuanshiFurnitureSpec）。颜色与现役家具同口径：
// 深胡桃柜身 #4a382a / 门面 #5a4632 / 台面 #654b37（low_chest_closed_105），
// 米白布面 #ece1cd / 靠垫 #e2d7c4（sofa_3seat），浅岩板 #e8e2d6。
// 局部正面：沙发/脚凳朝 +z（与 sofa_3seat 同），餐边柜/斗柜朝 -z（与 low_chest 同）。

export interface YuanshiSofaSpec {
  /** 总长（局部 x，m）。 */
  width: number;
  /** 总深（局部 z，m）。 */
  depth: number;
  /** 靠背总高（m）。 */
  cabinetHeight: number;
  seatHeight?: number;
  cushionCount?: number;
  armStyle?: 'fabric' | 'walnut';
}

export interface YuanshiFootstoolSpec {
  width: number;
  depth: number;
  /** 凳面总高（m）。 */
  cabinetHeight: number;
}

export interface YuanshiSideboardSpec {
  width: number;
  depth: number;
  cabinetHeight: number;
  /** 上排抽屉层数；缺省 1。 */
  drawerRows?: number;
  /** 下柜门列数；缺省按宽度推导。 */
  doorColumns?: number;
  countertopStyle?: 'stone_light' | 'walnut';
  legStyle?: 'legged' | 'plinth';
  cableHole?: boolean;
}

export interface YuanshiChestSpec {
  width: number;
  depth: number;
  /** 总高（叠放时为叠后总高，m）。 */
  cabinetHeight: number;
  drawerRows?: number;
  drawerColumns?: number;
  legStyle?: 'legged' | 'plinth';
  stackLevels?: number;
}

export interface DiningTableRoundParamSpec {
  /** 桌面直径（m）。 */
  diameter: number;
  /** 桌面总高（m）；缺省 0.75。 */
  height?: number;
  legStyle?: 'pedestal' | 'four_leg' | 'trestle';
}

function assertPositiveDims(type: string, dims: Record<string, number>): void {
  for (const [name, value] of Object.entries(dims)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${type} ${name} 必须为有限正数（收到 ${value}）`);
    }
  }
}

function assertCount(type: string, name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${type} ${name} 必须为正整数（收到 ${value}）`);
  }
}

/** 布艺直排沙发：米白布面、低靠背、细扶手（布面/深胡桃木框两式），坐垫个数参数化。 */
export function buildYuanshiSofa(spec: YuanshiSofaSpec): THREE.Group {
  const { width, depth, cabinetHeight } = spec;
  assertPositiveDims('yuanshi_sofa', { width, depth, cabinetHeight });
  const seatHeight = spec.seatHeight ?? 0.45;
  if (!Number.isFinite(seatHeight) || seatHeight <= 0.2 || seatHeight >= cabinetHeight) {
    throw new RangeError(`yuanshi_sofa seat_height 必须在 0.2 与靠背总高之间（收到 ${seatHeight} / ${cabinetHeight}）`);
  }
  const cushionCount = spec.cushionCount ?? Math.max(1, Math.round(width / 0.85));
  assertCount('yuanshi_sofa', 'cushion_count', cushionCount);
  const armStyle = spec.armStyle ?? 'fabric';
  if (!['fabric', 'walnut'].includes(armStyle)) {
    throw new RangeError(`yuanshi_sofa arm_style 必须为 fabric/walnut（收到 ${String(armStyle)}）`);
  }

  const group = new THREE.Group();
  group.userData.fixtureType = 'yuanshi_sofa';
  let i = 0;
  const legHeight = 0.12;
  const armWidth = armStyle === 'walnut' ? 0.06 : 0.12;
  const seatWidth = width - 2 * armWidth;
  const cushionGap = 0.02;
  const cushionWidth = (seatWidth - cushionGap * (cushionCount + 1)) / cushionCount;
  const backDepth = 0.18;
  const seatDepth = depth - backDepth - 0.04;

  // 底座（扶手内侧净宽）+ 四条深胡桃细腿（扫地机可进）。
  addPart(group, 'yuanshi_sofa', i++, {
    shape: 'rounded_box', size: [width - 0.08, seatHeight - legHeight - 0.14, depth - 0.04],
    cornerRadius: 0.03, position: [0, legHeight + (seatHeight - legHeight - 0.14) / 2, 0],
    color: '#ece1cd', roughness: 0.92, part: 'base-frame', materialRole: 'upholstery',
  });
  for (const x of [-width / 2 + 0.12, width / 2 - 0.12]) {
    for (const z of [-depth / 2 + 0.10, depth / 2 - 0.10]) {
      addBox(group, 'yuanshi_sofa', i++, [0.04, legHeight, 0.04], [x, legHeight / 2, z], '#4a382a',
        { roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' });
    }
  }
  // 坐垫 + 靠垫（个数参数化，缝 0.02m）。
  for (let c = 0; c < cushionCount; c++) {
    const x = -seatWidth / 2 + cushionGap + cushionWidth / 2 + c * (cushionWidth + cushionGap);
    addPart(group, 'yuanshi_sofa', i++, {
      shape: 'rounded_box', size: [cushionWidth, 0.16, seatDepth], cornerRadius: 0.05,
      position: [x, seatHeight - 0.08, depth / 2 - 0.02 - seatDepth / 2],
      color: '#ece1cd', roughness: 0.92, part: `seat-cushion-${c + 1}`, materialRole: 'upholstery',
    });
    addPart(group, 'yuanshi_sofa', i++, {
      shape: 'rounded_box', size: [cushionWidth, cabinetHeight - seatHeight + 0.10, backDepth], cornerRadius: 0.045,
      position: [x, (seatHeight - 0.10 + cabinetHeight) / 2, -depth / 2 + backDepth / 2 + 0.02],
      color: '#e2d7c4', roughness: 0.92, part: `back-cushion-${c + 1}`, materialRole: 'upholstery',
    });
  }
  // 扶手：布面细扶手与坐垫同色；木框式为深胡桃侧板 + 顶横梁（源氏木框沙发常见形态）。
  for (const side of [-1, 1] as const) {
    const x = side * (width / 2 - armWidth / 2);
    const label = side < 0 ? 'left' : 'right';
    if (armStyle === 'fabric') {
      addPart(group, 'yuanshi_sofa', i++, {
        shape: 'rounded_box', size: [armWidth, cabinetHeight - 0.12, depth], cornerRadius: 0.05,
        position: [x, legHeight + (cabinetHeight - 0.12) / 2 - 0.02, 0],
        color: '#e2d7c4', roughness: 0.92, part: `arm-${label}`, materialRole: 'upholstery',
      });
    } else {
      addBox(group, 'yuanshi_sofa', i++, [armWidth, cabinetHeight - legHeight, depth - 0.06],
        [x, legHeight + (cabinetHeight - legHeight) / 2, 0], '#5a4632',
        { roughness: 0.55, part: `arm-${label}-walnut-panel`, materialRole: 'frame' });
      addBox(group, 'yuanshi_sofa', i++, [armWidth, 0.03, depth - 0.02],
        [x, cabinetHeight - 0.015, 0], '#654b37',
        { roughness: 0.5, part: `arm-${label}-walnut-rail`, materialRole: 'frame' });
    }
  }
  return group;
}

/** 可移脚凳：米白布面坐垫 + 深胡桃短腿，与 yuanshi_sofa 同布面。 */
export function buildYuanshiFootstool(spec: YuanshiFootstoolSpec): THREE.Group {
  const { width, depth, cabinetHeight } = spec;
  assertPositiveDims('yuanshi_footstool', { width, depth, cabinetHeight });
  const group = new THREE.Group();
  group.userData.fixtureType = 'yuanshi_footstool';
  let i = 0;
  const legHeight = Math.min(0.18, cabinetHeight * 0.5);
  addPart(group, 'yuanshi_footstool', i++, {
    shape: 'rounded_box', size: [width, cabinetHeight - legHeight, depth], cornerRadius: 0.04,
    position: [0, legHeight + (cabinetHeight - legHeight) / 2, 0],
    color: '#e9e2d5', roughness: 0.92, part: 'cushion', materialRole: 'upholstery',
  });
  for (const x of [-width / 2 + 0.06, width / 2 - 0.06]) {
    for (const z of [-depth / 2 + 0.06, depth / 2 - 0.06]) {
      addBox(group, 'yuanshi_footstool', i++, [0.035, legHeight, 0.035], [x, legHeight / 2, z], '#4a382a',
        { roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'cabinet_foot' });
    }
  }
  return group;
}

/**
 * 圆餐桌参数化扩展：直径/总高/桌腿型式参数化，深胡桃台面。
 * dining_table_round 缺省仍走既有静态配方（Ø1.20 单柱、浅木面），
 * 声明 yuanshi_spec 后走本配方——不新造 type。
 */
export function buildDiningTableRoundParam(spec: DiningTableRoundParamSpec): THREE.Group {
  const diameter = spec.diameter;
  const height = spec.height ?? 0.75;
  assertPositiveDims('dining_table_round', { diameter, height });
  const legStyle = spec.legStyle ?? 'pedestal';
  if (!['pedestal', 'four_leg', 'trestle'].includes(legStyle)) {
    throw new RangeError(`dining_table_round table_leg_style 必须为 pedestal/four_leg/trestle（收到 ${String(legStyle)}）`);
  }
  const group = new THREE.Group();
  group.userData.fixtureType = 'dining_table_round';
  let i = 0;
  const topThickness = 0.04;
  const radius = diameter / 2;
  addPart(group, 'dining_table_round', i++, {
    shape: 'lathe', size: [diameter, topThickness, diameter],
    profile: [[0, 0], [radius - 0.0025, 0], [radius, 0.0025], [radius, topThickness - 0.0025], [radius - 0.0025, topThickness], [0, topThickness]],
    position: [0, height - topThickness / 2, 0], color: '#5a4632', roughness: 0.5,
    part: 'tabletop', materialRole: 'countertop',
  });
  const legTop = height - topThickness;
  if (legStyle === 'pedestal') {
    addBox(group, 'dining_table_round', i++, [0.09, legTop - 0.03, 0.09], [0, (legTop + 0.03) / 2, 0], '#4a382a',
      { roughness: 0.55, part: 'center-column', materialRole: 'frame' });
    addPart(group, 'dining_table_round', i++, {
      shape: 'cylinder', size: [diameter * 0.42, 0.03, diameter * 0.42], position: [0, 0.015, 0],
      color: '#4a382a', roughness: 0.55, part: 'base', materialRole: 'frame',
    });
  } else if (legStyle === 'four_leg') {
    const inset = radius * 0.68;
    for (const x of [-inset, inset]) {
      for (const z of [-inset, inset]) {
        addBox(group, 'dining_table_round', i++, [0.05, legTop, 0.05], [x, legTop / 2, z], '#4a382a',
          { roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'back' : 'front'}`, materialRole: 'frame' });
      }
    }
    addBox(group, 'dining_table_round', i++, [inset * 2, 0.06, 0.03], [0, legTop - 0.03, -inset], '#5a4632',
      { roughness: 0.55, part: 'apron-back', materialRole: 'frame' });
    addBox(group, 'dining_table_round', i++, [inset * 2, 0.06, 0.03], [0, legTop - 0.03, inset], '#5a4632',
      { roughness: 0.55, part: 'apron-front', materialRole: 'frame' });
  } else {
    for (const x of [-radius * 0.55, radius * 0.55]) {
      addBox(group, 'dining_table_round', i++, [0.04, legTop - 0.04, diameter * 0.55],
        [x, (legTop + 0.04) / 2, 0], '#5a4632',
        { roughness: 0.55, part: `trestle-${x < 0 ? 'left' : 'right'}`, materialRole: 'frame' });
      addBox(group, 'dining_table_round', i++, [0.08, 0.04, diameter * 0.62], [x, 0.02, 0], '#4a382a',
        { roughness: 0.55, part: `trestle-foot-${x < 0 ? 'left' : 'right'}`, materialRole: 'frame' });
    }
    addBox(group, 'dining_table_round', i++, [radius * 1.1, 0.05, 0.04], [0, legTop - 0.10, 0], '#4a382a',
      { roughness: 0.55, part: 'trestle-stretcher', materialRole: 'frame' });
  }
  return group;
}

/** 柜脚段：legged 出四条深胡桃细腿，plinth 出内退踢脚；返回柜身底标高。 */
function addYuanshiCabinetBase(
  group: THREE.Group, type: string, startIndex: number,
  width: number, depth: number, legStyle: 'legged' | 'plinth',
): { bodyBottom: number; nextIndex: number } {
  let i = startIndex;
  if (legStyle === 'legged') {
    const legHeight = 0.12;
    for (const x of [-width / 2 + 0.06, width / 2 - 0.06]) {
      for (const z of [-depth / 2 + 0.06, depth / 2 - 0.06]) {
        addBox(group, type, i++, [0.035, legHeight, 0.035], [x, legHeight / 2, z], '#3a2f26',
          { roughness: 0.55, part: `leg-${x < 0 ? 'left' : 'right'}-${z < 0 ? 'front' : 'back'}`, materialRole: 'cabinet_foot' });
      }
    }
    return { bodyBottom: legHeight, nextIndex: i };
  }
  const plinthHeight = 0.08;
  addBox(group, type, i++, [width - 0.08, plinthHeight, depth - 0.06], [0, plinthHeight / 2, 0.01], '#382b22',
    { roughness: 0.65, part: 'plinth', materialRole: 'plinth' });
  return { bodyBottom: plinthHeight, nextIndex: i };
}

/**
 * 餐边柜：宽深高参数化，台面岩板浅色/深胡桃两式，上排抽屉 + 下柜门，
 * 背板线孔示意（藏线）。局部 -z 为正面，背板在 +z 面。
 */
export function buildYuanshiSideboard(spec: YuanshiSideboardSpec): THREE.Group {
  const { width, depth, cabinetHeight } = spec;
  assertPositiveDims('yuanshi_sideboard', { width, depth, cabinetHeight });
  const drawerRows = spec.drawerRows ?? 1;
  assertCount('yuanshi_sideboard', 'drawer_rows', drawerRows);
  const doorColumns = spec.doorColumns ?? Math.max(1, Math.round(width / 0.45));
  assertCount('yuanshi_sideboard', 'door_columns', doorColumns);
  const countertopStyle = spec.countertopStyle ?? 'stone_light';
  if (!['stone_light', 'walnut'].includes(countertopStyle)) {
    throw new RangeError(`yuanshi_sideboard countertop_style 必须为 stone_light/walnut（收到 ${String(countertopStyle)}）`);
  }
  const legStyle = spec.legStyle ?? 'legged';
  if (!['legged', 'plinth'].includes(legStyle)) {
    throw new RangeError(`yuanshi_sideboard leg_style 必须为 legged/plinth（收到 ${String(legStyle)}）`);
  }

  const group = new THREE.Group();
  group.userData.fixtureType = 'yuanshi_sideboard';
  let i = 0;
  const { bodyBottom, nextIndex } = addYuanshiCabinetBase(group, 'yuanshi_sideboard', i, width, depth, legStyle);
  i = nextIndex;
  const topThickness = 0.025;
  const bodyTop = cabinetHeight - topThickness;
  const bodyHeight = bodyTop - bodyBottom;
  if (bodyHeight <= 0.1) {
    throw new RangeError(`yuanshi_sideboard cabinetHeight 过低（收到 ${cabinetHeight}）`);
  }
  // 柜身 + 台面（台面微挑 5mm，与 low_chest 同口径）。
  addBox(group, 'yuanshi_sideboard', i++, [width, bodyHeight, depth], [0, bodyBottom + bodyHeight / 2, 0], '#4a382a',
    { roughness: 0.58, part: 'carcass', materialRole: 'cabinet_body' });
  addBox(group, 'yuanshi_sideboard', i++, [width + 0.01, topThickness, depth + 0.01],
    [0, cabinetHeight - topThickness / 2, 0],
    countertopStyle === 'stone_light' ? '#e8e2d6' : '#654b37',
    { roughness: countertopStyle === 'stone_light' ? 0.35 : 0.48, part: 'countertop', materialRole: 'countertop' });

  // 正面（-z）：上排抽屉（整宽分列与门同列）+ 下柜门，影缝分隔、无明拉手（暗拉槽示意）。
  const frontZ = -depth / 2 - 0.009;
  const drawerZoneHeight = Math.min(0.16 * drawerRows, bodyHeight * 0.45);
  const drawerRowHeight = drawerZoneHeight / drawerRows;
  const colWidth = width / doorColumns;
  for (let row = 0; row < drawerRows; row++) {
    const y = bodyTop - drawerRowHeight * (row + 0.5);
    for (let col = 0; col < doorColumns; col++) {
      const x = -width / 2 + colWidth * (col + 0.5);
      addBox(group, 'yuanshi_sideboard', i++, [colWidth - 0.016, drawerRowHeight - 0.012, 0.018], [x, y, frontZ], '#5a4632',
        { roughness: 0.52, part: `drawer-front-${row + 1}-${col + 1}`, materialRole: 'drawer_front' });
      addBox(group, 'yuanshi_sideboard', i++, [Math.min(0.14, colWidth * 0.4), 0.008, 0.006],
        [x, y + drawerRowHeight / 2 - 0.018, frontZ - 0.010], '#382b22',
        { roughness: 0.6, part: `drawer-pull-slot-${row + 1}-${col + 1}`, materialRole: 'door_reveal' });
    }
  }
  const doorTop = bodyTop - drawerZoneHeight;
  const doorHeight = doorTop - bodyBottom;
  for (let col = 0; col < doorColumns; col++) {
    const x = -width / 2 + colWidth * (col + 0.5);
    addBox(group, 'yuanshi_sideboard', i++, [colWidth - 0.016, doorHeight - 0.016, 0.018],
      [x, bodyBottom + doorHeight / 2, frontZ], '#5a4632',
      { roughness: 0.52, part: `door-front-${col + 1}`, materialRole: 'door_front' });
    addBox(group, 'yuanshi_sideboard', i++, [0.008, Math.min(0.14, doorHeight * 0.3), 0.006],
      [x + colWidth / 2 - 0.03, doorTop - 0.10, frontZ - 0.010], '#382b22',
      { roughness: 0.6, part: `door-pull-slot-${col + 1}`, materialRole: 'door_reveal' });
  }
  // 背板线孔示意：背面上部两只深色圆孔 + 护线圈，只表达藏线意图，不改电气配置。
  if (spec.cableHole ?? true) {
    for (const x of [-width / 4, width / 4]) {
      addPart(group, 'yuanshi_sideboard', i++, {
        shape: 'cylinder', size: [0.06, 0.006, 0.06], position: [x, bodyTop - 0.09, depth / 2 + 0.002],
        rotation: [Math.PI / 2, 0, 0], color: '#2e241c', roughness: 0.7,
        part: `cable-hole-${x < 0 ? 'left' : 'right'}`, materialRole: 'door_reveal',
      });
    }
  }
  return group;
}

/**
 * 斗柜/矮柜：宽深高 + 抽屉行列参数化，深胡桃，带腿/落地两式。
 * 覆盖西墙斗柜（宽幅多列）、主卧三斗柜（单列三行）、东墙模块叠放
 * （stack_levels>1 时 cabinetHeight 为叠后总高，层间接缝 + 背部防倾倒带示意）。
 * 局部 -z 为正面。
 */
export function buildYuanshiChest(spec: YuanshiChestSpec): THREE.Group {
  const { width, depth, cabinetHeight } = spec;
  assertPositiveDims('yuanshi_chest', { width, depth, cabinetHeight });
  const drawerRows = spec.drawerRows ?? 3;
  assertCount('yuanshi_chest', 'drawer_rows', drawerRows);
  const drawerColumns = spec.drawerColumns ?? Math.max(1, Math.round(width / 0.55));
  assertCount('yuanshi_chest', 'drawer_columns', drawerColumns);
  const legStyle = spec.legStyle ?? 'legged';
  if (!['legged', 'plinth'].includes(legStyle)) {
    throw new RangeError(`yuanshi_chest leg_style 必须为 legged/plinth（收到 ${String(legStyle)}）`);
  }
  const stackLevels = spec.stackLevels ?? 1;
  assertCount('yuanshi_chest', 'stack_levels', stackLevels);

  const group = new THREE.Group();
  group.userData.fixtureType = 'yuanshi_chest';
  let i = 0;
  const { bodyBottom, nextIndex } = addYuanshiCabinetBase(group, 'yuanshi_chest', i, width, depth, legStyle);
  i = nextIndex;
  const topThickness = 0.02;
  const bodyTop = cabinetHeight - topThickness;
  const bodyHeight = bodyTop - bodyBottom;
  if (bodyHeight <= 0.1) {
    throw new RangeError(`yuanshi_chest cabinetHeight 过低（收到 ${cabinetHeight}）`);
  }
  addBox(group, 'yuanshi_chest', i++, [width, bodyHeight, depth], [0, bodyBottom + bodyHeight / 2, 0], '#4a382a',
    { roughness: 0.58, part: 'carcass', materialRole: 'cabinet_body' });
  addBox(group, 'yuanshi_chest', i++, [width + 0.01, topThickness, depth + 0.01],
    [0, cabinetHeight - topThickness / 2, 0], '#654b37',
    { roughness: 0.48, part: 'countertop', materialRole: 'countertop' });

  // 抽屉面阵列（行×列），影缝分隔，暗拉槽在每只抽面顶边。
  const frontZ = -depth / 2 - 0.009;
  const colWidth = width / drawerColumns;
  const rowHeight = bodyHeight / drawerRows;
  for (let row = 0; row < drawerRows; row++) {
    const y = bodyTop - rowHeight * (row + 0.5);
    for (let col = 0; col < drawerColumns; col++) {
      const x = -width / 2 + colWidth * (col + 0.5);
      addBox(group, 'yuanshi_chest', i++, [colWidth - 0.016, rowHeight - 0.012, 0.018], [x, y, frontZ], '#5a4632',
        { roughness: 0.52, part: `drawer-front-${row + 1}-${col + 1}`, materialRole: 'drawer_front' });
      addBox(group, 'yuanshi_chest', i++, [Math.min(0.14, colWidth * 0.4), 0.008, 0.006],
        [x, y + rowHeight / 2 - 0.018, frontZ - 0.010], '#382b22',
        { roughness: 0.6, part: `drawer-pull-slot-${row + 1}-${col + 1}`, materialRole: 'door_reveal' });
    }
  }
  // 叠放示意：层间接缝线（正面）+ 背部防倾倒带（跨层竖带 + 顶层锚点块）。
  if (stackLevels > 1) {
    const levelHeight = cabinetHeight / stackLevels;
    for (let level = 1; level < stackLevels; level++) {
      addBox(group, 'yuanshi_chest', i++, [width - 0.02, 0.008, 0.006],
        [0, levelHeight * level, frontZ - 0.004], '#2e241c',
        { roughness: 0.65, part: `stack-seam-${level}`, materialRole: 'door_seam' });
    }
    for (const x of [-width / 2 + 0.08, width / 2 - 0.08]) {
      addBox(group, 'yuanshi_chest', i++, [0.03, cabinetHeight - bodyBottom, 0.006],
        [x, bodyBottom + (cabinetHeight - bodyBottom) / 2, depth / 2 + 0.004], '#2e241c',
        { roughness: 0.7, part: `anti-tip-strap-${x < 0 ? 'left' : 'right'}`, materialRole: 'hardware' });
      addBox(group, 'yuanshi_chest', i++, [0.05, 0.05, 0.012],
        [x, cabinetHeight - 0.06, depth / 2 + 0.006], '#503e2e',
        { metalness: 0.5, roughness: 0.4, part: `anti-tip-anchor-${x < 0 ? 'left' : 'right'}`, materialRole: 'hardware' });
    }
  }
  return group;
}

/** Builds a configurable continuous bathroom-side tall-cabinet run. */
export function buildBathSideCabinetRun(spec: BathSideCabinetRunSpec): THREE.Group {
  const cabinetHeight = spec.cabinetHeight ?? 2.0;
  const group = new THREE.Group();
  let i = 0;
  addBox(group, 'bath_side_cabinet', i++, [spec.length, cabinetHeight, spec.depth], [0, cabinetHeight / 2, 0], '#e8e4dc', { part: 'carcass', materialRole: 'cabinet_body' });
  addBox(group, 'bath_side_cabinet', i++, [Math.max(0.1, spec.length - 0.04), 0.08, Math.max(0.1, spec.depth - 0.04)], [0, 0.04, 0], '#c9c0b2', { part: 'plinth', materialRole: 'plinth' });
  addBox(group, 'bath_side_cabinet', i++, [0.012, cabinetHeight - 0.08, spec.depth], [-spec.length / 2 + 0.006, cabinetHeight / 2, 0], '#ded8cc', { part: 'end-panel-left', materialRole: 'end_panel' });
  addBox(group, 'bath_side_cabinet', i++, [0.012, cabinetHeight - 0.08, spec.depth], [spec.length / 2 - 0.006, cabinetHeight / 2, 0], '#ded8cc', { part: 'end-panel-right', materialRole: 'end_panel' });

  const panelCount = Math.max(2, Math.ceil(spec.length / 0.6));
  const panelWidth = spec.length / panelCount;
  for (let panel = 0; panel < panelCount; panel++) {
    const x = -spec.length / 2 + panelWidth * (panel + 0.5);
    addBox(group, 'bath_side_cabinet', i++, [Math.max(0.05, panelWidth - 0.018), cabinetHeight - 0.18, 0.02], [x, cabinetHeight / 2, spec.depth / 2 + 0.01], '#ded8cc', { part: `door-panel-${panel + 1}`, materialRole: 'door_front' });
    if (panel < panelCount - 1) {
      addBox(group, 'bath_side_cabinet', i++, [0.012, cabinetHeight - 0.18, 0.012], [x + panelWidth / 2, cabinetHeight / 2, spec.depth / 2 + 0.022], '#b8afa2', { part: `door-seam-${panel + 1}`, materialRole: 'door_seam' });
    }
    addBox(group, 'bath_side_cabinet', i++, [0.07, 0.012, 0.006], [x, cabinetHeight * 0.56, spec.depth / 2 + 0.017], '#756957', { part: `handle-${panel + 1}`, materialRole: 'hardware' });
  }
  addBox(group, 'bath_side_cabinet', i++, [Math.max(0.1, spec.length - 0.10), 0.025, Math.max(0.1, spec.depth - 0.04)], [0, cabinetHeight * 0.52, -0.01], '#c7b49a', { part: 'interior-shelf', materialRole: 'shelf' });
  return group;
}

/**
 * 客卫台盆柜（参数化几何保留 issue #98 PR-3 的「仓+抽屉」外形）。
 * 全部柜体尺寸来自 resolveVanityLayout 解出的声明布局（config/house.yaml
 * `gbath.vanity`.vanity_layout），本函数不持有第二套数字——原 FIXTURE_RECIPES 里写死尺寸的
 * vanity 配方已删，buildFixture('vanity') 返回 null，误走通用路径会立刻显形。
 *
 * 2026-12-03 起台盆挂客卫东墙西脸南段：local +x = 沿墙（rotation=270 后即世界 +z 南）、
 * local +z = 柜前（世界 −x 西，朝房间）。原机器人仓字段为 schema/几何兼容保留，现按通用储物区描述；
 * 机器人已迁厨房西北柜东端，不再占用本柜。仓区/抽屉区的最终内分割仍待柜商出图与 SKU 冻结。
 * 台盆墙排改由东墙接入，旧「向北穿 w_gbath_south」说明作废。
 *
 * 2026-12-16 洗手台离墙整改：进深 0.30 占位→0.48（house.yaml 声明）+ 柜背影缝
 * VANITY_WALL_GAP_M（wall_clearance，总投影 0.51）；盆 0.42×0.28→0.46×0.34，盆心
 * 由进深派生（盆后放物带 0.09、盆前边 0.05，盆心距墙完成面 0.29），不再写死
 * z=-0.05 把盆后沿挤入墙内。壁挂龙头出水臂自墙面伸到盆心偏后 1/3 落点；
 * 台面后沿影缝由可拆挡水盖板封水 + 后沿挡水翻边，缝内不灌死胶。
 *
 * 调用方（SceneBuilder.buildFurniture）只在该布局解算成功后进来。
 */
export function buildVanity(layout: VanityLayout): THREE.Group {
  const W = layout.width;
  const D = layout.depth;
  const H = layout.height;
  const BAY = layout.robot_bay_width;
  const T = layout.panel_thickness;
  const DRAWER = layout.drawer_width;

  // 固定设计值（非声明参数，均见 DEC-2026-11-05-R5 与视觉验收记录）：
  const BAY_DOOR_HEIGHT = 0.60;        // 仓门高：遮 y[0.15,0.75]（铰北侧外开）
  const BAY_DOOR_BOTTOM = 0.15;        // 底缝供机器人（高 0.095m）关门进出
  const BAY_DOOR_HANDLE_GAP = 0.035;   // 仓门竖把手距仓门东缘
  const DRAWER_CARCASS_BOTTOM = 0.03;  // 通顶双抽落地槛 y=0.03
  const DRAWER_FRONT_LOWER_HEIGHT = 0.36; // 下抽面板高
  const DRAWER_SEAM = 0.03;            // 上下抽之间 3cm 拼缝（露 carcass 同色只成发丝线，加深色阴影筋）
  const COUNTERTOP_THICKNESS = 0.04;
  const HANDLE_INSET = 0.05;           // 抽屉横把手距各抽面板上沿 5cm
  const BASIN_WIDTH = 0.46;            // 标准台上盆沿墙宽，居中于柜体（两侧各留 0.17 台面）
  const BASIN_DEPTH = 0.34;            // 台上盆进深
  const BASIN_REAR_STRIP = 0.09;       // 盆后沿到台面后沿的放物带（龙头臂下方）
  // 盆心由进深派生：台面后沿（local -D/2）+ 放物带 + 半盆深。D=0.48 时盆心 local +0.02、
  // 距墙完成面 0.03 影缝+0.26=0.29，盆前边 0.05；进深下限由 resolveVanityLayout 守 0.48。
  const basinCenterZ = -D / 2 + BASIN_REAR_STRIP + BASIN_DEPTH / 2;
  // 龙头落点 = 盆心偏后 1/3（盆深方向后三分点），溅水不砸盆后沿、不用探身够水。
  const faucetLandingZ = basinCenterZ - BASIN_DEPTH / 6;
  const wallZ = -D / 2 - VANITY_WALL_GAP_M; // 墙完成面 local z（柜背影缝之外）
  const FAUCET_SPOUT_Y = H + 0.25;     // 出水嘴高 1.00（与 plumbing faucet_gbath_vanity height 对齐）

  // 沿墙坐标：仓区 [xMin, xMin+BAY] 贴北端；抽屉 carcass 收在南端板内侧（区宽 − 板厚）。
  const xMin = -W / 2;
  const xMax = W / 2;
  const bayCenterX = xMin + BAY / 2;
  // 仓门盖住仓区开口（内腔 = 区宽 − 两侧板厚）；声明的仓净宽是机器人的占用要求，
  // 由 resolveVanityLayout 门禁保证内腔 ≥ 净宽，这里不第二遍折算。
  const bayInterior = BAY - 2 * T;
  const drawerCenterX = (xMin + BAY + xMax - T) / 2;
  const drawerPanelWidth = DRAWER - T;
  // 竖向分割：落地槛 → 下抽面板 → 3cm 拼缝 → 上抽面板 → 柜顶（通顶到盆底）。
  const lowerFrontTop = DRAWER_CARCASS_BOTTOM + DRAWER_FRONT_LOWER_HEIGHT;
  const seamBottom = lowerFrontTop;
  const seamTop = seamBottom + DRAWER_SEAM;
  const upperFrontHeight = H - seamTop;
  const lowerFrontCenterY = DRAWER_CARCASS_BOTTOM + DRAWER_FRONT_LOWER_HEIGHT / 2;
  const seamCenterY = (seamBottom + seamTop) / 2;
  const upperFrontCenterY = seamTop + upperFrontHeight / 2;
  const doorCenterY = BAY_DOOR_BOTTOM + BAY_DOOR_HEIGHT / 2;
  const handleZ = D / 2 + T / 2; // 三只把手前沿 = 柜面 + 板厚（突出柜面 20mm，装饰件突出量为声明值：校验/DXF 按 carcass depth 出口径）

  const group = new THREE.Group();
  let i = 0;
  addBox(group, 'vanity', i++, [T, H, D], [xMin + T / 2, H / 2, 0], '#e8e1d6', { roughness: 0.4, part: 'vanity-bay-north-end-panel', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [T, H, D], [xMin + BAY - T / 2, H / 2, 0], '#e8e1d6', { roughness: 0.4, part: 'vanity-bay-drawer-divider', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [T, H, D], [xMax - T / 2, H / 2, 0], '#e8e1d6', { roughness: 0.4, part: 'vanity-drawer-south-end-panel', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [bayInterior, BAY_DOOR_HEIGHT, T], [bayCenterX, doorCenterY, D / 2 - T / 2], '#e8e1d6', { roughness: 0.4, part: 'vanity-robot-bay-door', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [T, 0.18, T], [bayCenterX + bayInterior / 2 - BAY_DOOR_HANDLE_GAP, doorCenterY, handleZ], '#b8b8b8', { metalness: 0.6, roughness: 0.3, part: 'vanity-robot-bay-door-handle', materialRole: 'hardware' });
  addBox(group, 'vanity', i++, [drawerPanelWidth, H - DRAWER_CARCASS_BOTTOM, D - 2 * T], [drawerCenterX, DRAWER_CARCASS_BOTTOM + (H - DRAWER_CARCASS_BOTTOM) / 2, 0], '#e8e1d6', { roughness: 0.4, part: 'vanity-drawer-carcass', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [drawerPanelWidth, upperFrontHeight, T], [drawerCenterX, upperFrontCenterY, D / 2 - T / 2], '#e8e1d6', { roughness: 0.4, part: 'vanity-drawer-front-upper', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [0.12, T, T], [drawerCenterX, upperFrontCenterY + upperFrontHeight / 2 - HANDLE_INSET, handleZ], '#b8b8b8', { metalness: 0.6, roughness: 0.3, part: 'vanity-drawer-front-upper-handle', materialRole: 'hardware' });
  addBox(group, 'vanity', i++, [drawerPanelWidth, DRAWER_FRONT_LOWER_HEIGHT, T], [drawerCenterX, lowerFrontCenterY, D / 2 - T / 2], '#e8e1d6', { roughness: 0.4, part: 'vanity-drawer-front-lower', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [0.12, T, T], [drawerCenterX, lowerFrontCenterY + DRAWER_FRONT_LOWER_HEIGHT / 2 - HANDLE_INSET, handleZ], '#b8b8b8', { metalness: 0.6, roughness: 0.3, part: 'vanity-drawer-front-lower-handle', materialRole: 'hardware' });
  addBox(group, 'vanity', i++, [drawerPanelWidth, DRAWER_SEAM, T], [drawerCenterX, seamCenterY, D / 2 - T], '#4a4a4a', { roughness: 0.8, part: 'vanity-drawer-seam-shadow', materialRole: 'cabinet_body' });
  addBox(group, 'vanity', i++, [BASIN_WIDTH, 0.12, BASIN_DEPTH], [0, H + 0.06, basinCenterZ], '#ffffff', { roughness: 0.3, part: 'basin', materialRole: 'ceramic' });
  // DEC-2026-09-09-R2：内置平镜移出，镜面由 mirror_cabinet_gbath 镜柜承担（避免双镜）。
  addBox(group, 'vanity', i++, [W, COUNTERTOP_THICKNESS, D], [0, H + COUNTERTOP_THICKNESS / 2, 0], '#d8d2c6', { roughness: 0.3, part: 'countertop', materialRole: 'countertop' });
  // 影缝盖板：recessed 封住台面后沿与墙之间 30mm 缝口（顶面低于台面 5mm 读作暗缝），可拆检修。
  addBox(group, 'vanity', i++, [W, 0.01, VANITY_WALL_GAP_M], [0, H + COUNTERTOP_THICKNESS - 0.01, -D / 2 - VANITY_WALL_GAP_M / 2], '#3a3a3a', { roughness: 0.6, part: 'countertop-rear-gap-flashing', materialRole: 'hardware' });
  // 台面后沿挡水翻边：高出台面 15mm，溅水不进影缝。
  addBox(group, 'vanity', i++, [W, 0.015, 0.01], [0, H + COUNTERTOP_THICKNESS + 0.0075, -D / 2 + 0.005], '#d8d2c6', { roughness: 0.3, part: 'countertop-rear-upstand', materialRole: 'countertop' });
  // 壁挂龙头：墙面饰盖 + 出水臂跨影缝伸到落点 + 下出水嘴（plumbing 点位只作接口锚，
  // 通用短嘴 marker 与饰盖同位重叠，出水几何以本件为准，同主卫 mb_washbasin_cabinet 口径）。
  addBox(group, 'vanity', i++, [0.06, 0.06, 0.02], [0, FAUCET_SPOUT_Y, wallZ + 0.01], '#c8ccd0', { metalness: 0.6, roughness: 0.35, part: 'faucet', materialRole: 'hardware' });
  addBox(group, 'vanity', i++, [0.035, 0.03, faucetLandingZ - wallZ], [0, FAUCET_SPOUT_Y, (wallZ + faucetLandingZ) / 2], '#c8ccd0', { metalness: 0.6, roughness: 0.35, part: 'faucet-spout-arm', materialRole: 'hardware' });
  addBox(group, 'vanity', i++, [0.035, 0.05, 0.035], [0, FAUCET_SPOUT_Y - 0.025, faucetLandingZ], '#c8ccd0', { metalness: 0.6, roughness: 0.35, part: 'faucet-nozzle', materialRole: 'hardware' });
  return group;
}

/**
 * 厨房大单槽 + 鹅颈龙头（参数化，2026-12-17）。
 * 此前 sink 只有 0.56×0.42 陶瓷色块盆、无龙头，底图/渲染只能猜龙头形态；
 * 现按 2026-12-03 冻结开孔 700×400、台面 0.89 建不锈钢内胆可见的大单槽，
 * 龙头立在盆后沿台面上（局部 -z = 北墙侧，rotation 0 时即世界北侧）。
 * 常规尺寸：龙头高出台面 0.37、出水口距台面 0.25、伸距 0.22（落点盆心偏后，
 * 不砸盆后沿也不探身够水）；单把手在立柱东侧。材质哑光拉丝不锈钢
 * （fixture_metal / hardware，metalness 0.85、roughness 0.35–0.4）。
 * 盆体为台下盆口径：rim 与台面齐平、内胆四壁 + 盆底 + 下水口自上可见。
 */
export function buildKitchenSink(spec: KitchenSinkSpec = {}): THREE.Group {
  const width = spec.width ?? 0.70;
  const depth = spec.depth ?? 0.40;
  const countertopY = spec.countertopY ?? 0.89;
  const basinDepth = spec.basinDepth ?? 0.20;
  const faucetHeight = spec.faucetHeight ?? 0.37;
  const spoutHeight = spec.spoutHeight ?? 0.25;
  const spoutReach = spec.spoutReach ?? 0.22;
  const dims = { width, depth, countertopY, basinDepth, faucetHeight, spoutHeight, spoutReach };
  for (const [name, value] of Object.entries(dims)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`kitchen sink ${name} 必须为有限正数（收到 ${String(value)}）`);
    }
  }
  if (width <= 0.12 || depth <= 0.12) {
    throw new RangeError(`kitchen sink 开孔 ${width}×${depth} 过小，容不下 rim 与内胆壁`);
  }
  if (spoutHeight >= faucetHeight) {
    throw new RangeError(`kitchen sink 出水口高 ${spoutHeight} 须低于龙头总高 ${faucetHeight}`);
  }

  const STEEL = '#b9bec2';
  const STEEL_INNER = '#a9b0b6';
  const STEEL_DARK = '#8f979e';
  const steel = { metalness: 0.85, roughness: 0.38, materialRole: 'fixture_metal' } as const;
  const hardware = { metalness: 0.85, roughness: 0.35, materialRole: 'hardware' } as const;

  const group = new THREE.Group();
  let i = 0;

  // ── 盆体：rim 与台面齐平（顶 = countertopY），内胆壁/底下沉 basinDepth ──
  const RIM_STRIP = 0.02;   // rim 可见边宽
  const RIM_THICK = 0.008;
  const WALL_THICK = 0.01;  // 内胆壁厚（示意）
  const innerW = width - 2 * RIM_STRIP;   // 内胆外廓宽（壁外脸）
  const innerD = depth - 2 * RIM_STRIP;
  const rimY = countertopY - RIM_THICK / 2;
  addBox(group, 'sink', i++, [width, RIM_THICK, RIM_STRIP], [0, rimY, -(depth / 2 - RIM_STRIP / 2)], STEEL, { ...steel, part: 'basin-rim-north' });
  addBox(group, 'sink', i++, [width, RIM_THICK, RIM_STRIP], [0, rimY, depth / 2 - RIM_STRIP / 2], STEEL, { ...steel, part: 'basin-rim-south' });
  addBox(group, 'sink', i++, [RIM_STRIP, RIM_THICK, innerD], [-(width / 2 - RIM_STRIP / 2), rimY, 0], STEEL, { ...steel, part: 'basin-rim-west' });
  addBox(group, 'sink', i++, [RIM_STRIP, RIM_THICK, innerD], [width / 2 - RIM_STRIP / 2, rimY, 0], STEEL, { ...steel, part: 'basin-rim-east' });

  const basinBottomY = countertopY - basinDepth;
  const wallTopY = countertopY - RIM_THICK;
  const wallHeight = wallTopY - (basinBottomY + WALL_THICK);
  const wallY = basinBottomY + WALL_THICK + wallHeight / 2;
  addBox(group, 'sink', i++, [innerW, wallHeight, WALL_THICK], [0, wallY, -(innerD / 2 - WALL_THICK / 2)], STEEL_INNER, { ...steel, roughness: 0.42, part: 'basin-wall-north' });
  addBox(group, 'sink', i++, [innerW, wallHeight, WALL_THICK], [0, wallY, innerD / 2 - WALL_THICK / 2], STEEL_INNER, { ...steel, roughness: 0.42, part: 'basin-wall-south' });
  addBox(group, 'sink', i++, [WALL_THICK, wallHeight, innerD - 2 * WALL_THICK], [-(innerW / 2 - WALL_THICK / 2), wallY, 0], STEEL_INNER, { ...steel, roughness: 0.42, part: 'basin-wall-west' });
  addBox(group, 'sink', i++, [WALL_THICK, wallHeight, innerD - 2 * WALL_THICK], [innerW / 2 - WALL_THICK / 2, wallY, 0], STEEL_INNER, { ...steel, roughness: 0.42, part: 'basin-wall-east' });
  addBox(group, 'sink', i++, [innerW, WALL_THICK, innerD], [0, basinBottomY + WALL_THICK / 2, 0], STEEL_INNER, { ...steel, roughness: 0.42, part: 'basin-bottom' });
  // 下水口：盆底中心深色圆盘，读作排水孔盖。
  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.045, 0.006, 0.045], segments: 24,
    position: [0, basinBottomY + WALL_THICK + 0.003, 0],
    color: STEEL_DARK, ...steel, roughness: 0.45, part: 'basin-drain',
  });

  // ── 鹅颈龙头：立柱在盆后沿台面（盆北缘以北 60mm），弧管前伸到盆心偏后 ──
  const baseZ = -(depth / 2 + 0.06);
  const outletZ = baseZ + spoutReach;
  const outletY = countertopY + spoutHeight;
  const TUBE_RADIUS = 0.013;
  const apexCenterY = countertopY + faucetHeight - TUBE_RADIUS;
  const ARC_RISE = 0.05;
  const arcBaseY = apexCenterY - ARC_RISE;

  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.028, 0.012, 0.028], segments: 24,
    position: [0, countertopY + 0.006, baseZ],
    color: STEEL, ...hardware, part: 'faucet-base',
  });
  const BODY_HEIGHT = 0.16;
  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.025, BODY_HEIGHT, 0.025], segments: 24,
    position: [0, countertopY + BODY_HEIGHT / 2, baseZ],
    color: STEEL, ...hardware, part: 'faucet-body',
  });
  // 鹅颈弯管：立柱内起管 → 竖直段 → 椭圆弧（采样 16 段读作光滑弧）→ 出水口上方。
  const arcCenterZ = (baseZ + outletZ) / 2;
  const arcRadiusZ = spoutReach / 2;
  const tubePoints: Array<[number, number, number]> = [
    [0, countertopY + BODY_HEIGHT - 0.02, baseZ],
    [0, arcBaseY, baseZ],
  ];
  const ARC_SEGMENTS = 16;
  for (let step = 1; step <= ARC_SEGMENTS; step++) {
    const angle = Math.PI * (1 - step / ARC_SEGMENTS);
    tubePoints.push([0, arcBaseY + ARC_RISE * Math.sin(angle), arcCenterZ + arcRadiusZ * Math.cos(angle)]);
  }
  tubePoints.push([0, outletY + 0.02, outletZ]);
  addPart(group, 'sink', i++, {
    shape: 'tube', size: [TUBE_RADIUS * 2, faucetHeight, spoutReach],
    points: tubePoints, radius: TUBE_RADIUS, segments: 48, radialSegments: 16,
    position: [0, 0, 0],
    color: STEEL, ...hardware, part: 'faucet-gooseneck',
  });
  // 出水嘴 + 起泡器：底面 = outletY（距台面 spoutHeight），朝盆心下出水。
  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.016, 0.035, 0.016], segments: 24,
    position: [0, outletY + 0.0175, outletZ],
    color: STEEL, ...hardware, part: 'faucet-nozzle',
  });
  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.013, 0.006, 0.013], segments: 24,
    position: [0, outletY + 0.003, outletZ],
    color: STEEL_DARK, ...hardware, roughness: 0.45, part: 'faucet-aerator',
  });
  // 单把手：立柱东侧转轴 + 微上扬扁杆（冷热/流量一体）。
  const handleY = countertopY + 0.13;
  addPart(group, 'sink', i++, {
    shape: 'cylinder', size: [0.016, 0.03, 0.016], segments: 24,
    position: [0.03, handleY, baseZ], rotation: [0, 0, Math.PI / 2],
    color: STEEL, ...hardware, part: 'faucet-handle-hub',
  });
  addBox(group, 'sink', i++, [0.11, 0.01, 0.022], [0.09, handleY + 0.015, baseZ], STEEL, {
    ...hardware, rotation: [0, 0, 0.18], part: 'faucet-handle',
  });
  return group;
}

/** Builds an explicit countertop-only bridge; it never creates cabinet geometry. */
export function buildKitchenCountertopBridge(spec: { length: number; depth: number; countertopThickness: number; curtainCavityM?: number }): THREE.Group {
  const group = new THREE.Group();
  // 幕墙橱柜（2026-12-16）：桥位台面后伸跨过柜后空腔，后沿距墙面约 4mm 伸缩缝
  // （中性防霉耐候胶接铝框/墙面、不顶玻璃）；本地 -z 为北墙侧（rotation 0）。
  const cavity = spec.curtainCavityM ?? 0;
  if (cavity !== 0 && (!Number.isFinite(cavity) || cavity < 0.05 || cavity > 0.08)) {
    throw new RangeError(`curtain_cavity_m 须在 0.05–0.08m（收到 ${String(spec.curtainCavityM)}）`);
  }
  const extension = cavity > 0 ? cavity - 0.004 : 0;
  addBox(group, 'kitchen_countertop_bridge', 0, [spec.length, spec.countertopThickness, spec.depth + extension], [0, 0.86 + spec.countertopThickness / 2, -extension / 2], '#e8e6e0', {
    part: 'countertop-bridge',
    materialRole: 'countertop',
  }, 'countertop');
  if (cavity > 0) {
    addBox(group, 'kitchen_countertop_bridge', 1, [spec.length, 0.025, 0.015],
      [0, 0.86 + spec.countertopThickness + 0.0125, -(spec.depth / 2 + extension) + 0.01], '#d8d5cc',
      { part: 'curtain-rear-water-stop', materialRole: 'countertop' }, 'countertop');
  }
  return group;
}
/**
 * 柜体正面（本地 z 符号）：wall_side 优先、按 rotation 把本地 +z 转到世界与墙侧朝向比对；
 * 缺 wall_side 时维持旧口径本地 -z（独立调用/单测）。北墙 south/rotation 0 → +1（正面朝南），
 * 东墙 west/rotation 90 → -1（正面朝西，现有行为不变）。机器人柜口门单独写死朝南，不在此列。
 */
function kitchenRunFrontSign(spec: KitchenCabinetRunSpec): 1 | -1 {
  if (spec.wallSide === undefined) return -1;
  const theta = ((spec.rotation ?? 0) * Math.PI) / 180;
  const worldPlusZ = { x: Math.sin(theta), z: Math.cos(theta) };
  const sides: Record<WallSide, { x: number; z: number }> = {
    north: { x: 0, z: -1 },
    south: { x: 0, z: 1 },
    east: { x: 1, z: 0 },
    west: { x: -1, z: 0 },
  };
  const facing = sides[spec.wallSide];
  return worldPlusZ.x * facing.x + worldPlusZ.z * facing.z >= 0 ? 1 : -1;
}

/** Builds a configurable straight run; L-shaped kitchens declare one run per wall. */
export function buildKitchenCabinetRun(spec: KitchenCabinetRunSpec): THREE.Group {
  const cabinetHeight = spec.cabinetHeight ?? 0.86;
  const countertopThickness = spec.countertopThickness ?? 0.03;
  const frontSign = kitchenRunFrontSign(spec);
  const group = new THREE.Group();
  let i = 0;
  const robotCutouts = (spec.cutouts ?? []).filter((cutout) => cutout.kind === 'robot_dock').map((cutout) => {
    const [cx] = cutout.center ?? cutout.offset ?? [0, 0];
    const [width] = cutout.size;
    const bottom = cutout.opening_bottom_m ?? 0.08;
    const height = cutout.opening_height_m ?? 0.75;
    return { ...cutout, minX: cx - width / 2, maxX: cx + width / 2, bottom, top: bottom + height };
  });
  const ovenCutouts = (spec.cutouts ?? []).filter((cutout) => cutout.kind === 'oven' || cutout.kind === 'steam_oven').map((cutout) => {
    const [cx] = cutout.center ?? cutout.offset ?? [0, 0];
    const [width, height] = cutout.size;
    const bottom = cutout.opening_bottom_m ?? 0.15;
    return { ...cutout, minX: cx - width / 2, maxX: cx + width / 2, bottom, top: bottom + height };
  });
  const plinthWidth = Math.max(0.1, spec.length - 0.08);
  const plinthDepth = Math.max(0.1, spec.depth - 0.06);
  if (robotCutouts.length === 0) {
    addBox(group, 'kitchen_cabinet_run', i++, [plinthWidth, 0.08, plinthDepth], [0, 0.04, 0], '#4c4237', { part: 'plinth', materialRole: 'plinth' });
  } else {
    // 基站落在地面（y=0），柜口声明从 80mm 踢脚顶起算；踢脚必须在开口宽度内让位，
    // 否则会穿过基站。只切踢脚，左右柜体、端板与门板几何保持不变。
    const plinthMinX = -plinthWidth / 2;
    const plinthMaxX = plinthWidth / 2;
    let cursor = plinthMinX;
    let segment = 0;
    for (const opening of [...robotCutouts].sort((a, b) => a.minX - b.minX)) {
      const gapMinX = Math.max(plinthMinX, opening.minX);
      const gapMaxX = Math.min(plinthMaxX, opening.maxX);
      if (gapMaxX <= gapMinX) continue;
      if (gapMinX > cursor) {
        addBox(group, 'kitchen_cabinet_run', i++, [gapMinX - cursor, 0.08, plinthDepth], [(cursor + gapMinX) / 2, 0.04, 0], '#4c4237', { part: `plinth-segment-${++segment}`, materialRole: 'plinth' });
      }
      cursor = Math.max(cursor, gapMaxX);
    }
    if (cursor < plinthMaxX) {
      addBox(group, 'kitchen_cabinet_run', i++, [plinthMaxX - cursor, 0.08, plinthDepth], [(cursor + plinthMaxX) / 2, 0.04, 0], '#4c4237', { part: `plinth-segment-${++segment}`, materialRole: 'plinth' });
    }
  }
  for (const opening of robotCutouts) {
    // 真实通深柜口：只保留开口左右与顶部柜体，不能再用占满内部的 carcass 盒。
    const bodyBottom = opening.bottom;
    const bodyTop = cabinetHeight - 0.03;
    const leftWidth = opening.minX + spec.length / 2;
    const rightWidth = spec.length / 2 - opening.maxX;
    if (leftWidth > 0) addBox(group, 'kitchen_cabinet_run', i++, [leftWidth, bodyTop - bodyBottom, spec.depth], [-spec.length / 2 + leftWidth / 2, (bodyTop + bodyBottom) / 2, 0], '#b79e7c', { part: 'robot-notch-carcass-west', materialRole: 'cabinet_body' });
    if (rightWidth > 0) addBox(group, 'kitchen_cabinet_run', i++, [rightWidth, bodyTop - bodyBottom, spec.depth], [opening.maxX + rightWidth / 2, (bodyTop + bodyBottom) / 2, 0], '#b79e7c', { part: 'robot-notch-carcass-east', materialRole: 'cabinet_body' });
    addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, Math.max(0, bodyTop - opening.top), spec.depth], [(opening.minX + opening.maxX) / 2, (bodyTop + opening.top) / 2, 0], '#b79e7c', { part: 'robot-notch-header', materialRole: 'cabinet_body' });
    addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, 0.018, spec.depth - 0.04], [(opening.minX + opening.maxX) / 2, 0.56, 0], '#c7b49a', { part: 'robot-notch-activity-shelf', materialRole: 'shelf' });
    if (opening.door) {
      const door = opening.door;
      const bottom = door.bottom_opening_m[1];
      const top = door.top_m;
      const hingeX = door.hinge_side === 'east' ? opening.maxX : opening.minX;
      const direction = door.hinge_side === 'east' ? -1 : 1;
      // 门板退到基站最南缘以外 52mm；基站正面 maxZ=+0.300，门在 +0.361，关态不撞机身。
      const doorZ = spec.depth / 2 + 0.061;
      const panelCenterX = hingeX + direction * door.width_m / 2;
      addBox(group, 'kitchen_cabinet_run', i++, [door.width_m - 0.006, 0.66, 0.018], [panelCenterX, bottom + 0.33, doorZ], '#c3a986', { part: 'robot-notch-door-lower-panel', materialRole: 'door_front' });
      for (let slat = 0; slat < 3; slat++) {
        addBox(group, 'kitchen_cabinet_run', i++, [door.width_m - 0.006, 0.014, 0.018], [panelCenterX, 0.788 + slat * 0.02, doorZ], '#c3a986', { part: `robot-notch-door-vent-${slat + 1}`, materialRole: 'door_front' });
      }
      addBox(group, 'kitchen_cabinet_run', i++, [door.width_m - 0.006, Math.max(0.001, top - 0.836), 0.018], [panelCenterX, (0.836 + top) / 2, doorZ], '#c3a986', { part: 'robot-notch-door-top-rail', materialRole: 'door_front' });
      addBox(group, 'kitchen_cabinet_run', i++, [0.018, top - bottom, 0.018], [hingeX, (top + bottom) / 2, doorZ], '#8d775b', { part: 'robot-notch-door-hinge-stile', materialRole: 'hardware' });
    }
  }
  const hasRobotOpening = robotCutouts.length > 0;
  const hasOvenOpening = ovenCutouts.length > 0;
  if (!hasRobotOpening && !hasOvenOpening) {
    addBox(group, 'kitchen_cabinet_run', i++, [spec.length, cabinetHeight - 0.08, spec.depth], [0, (cabinetHeight + 0.08) / 2, 0], '#b79e7c', { part: 'carcass', materialRole: 'cabinet_body' });
  } else if (!hasRobotOpening) {
    // 烤箱/蒸烤柜：柜体只保留开口左右、上部和下部，正面形成真实设备位；台面仍连续。
    for (const opening of ovenCutouts) {
      const bodyBottom = 0.08;
      const bodyTop = cabinetHeight - 0.03;
      const leftWidth = opening.minX + spec.length / 2;
      const rightWidth = spec.length / 2 - opening.maxX;
      if (leftWidth > 0) addBox(group, 'kitchen_cabinet_run', i++, [leftWidth, bodyTop - bodyBottom, spec.depth], [-spec.length / 2 + leftWidth / 2, (bodyTop + bodyBottom) / 2, 0], '#b79e7c', { part: 'oven-carcass-west', materialRole: 'cabinet_body' });
      if (rightWidth > 0) addBox(group, 'kitchen_cabinet_run', i++, [rightWidth, bodyTop - bodyBottom, spec.depth], [opening.maxX + rightWidth / 2, (bodyTop + bodyBottom) / 2, 0], '#b79e7c', { part: 'oven-carcass-east', materialRole: 'cabinet_body' });
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, Math.max(0, bodyTop - opening.top), spec.depth], [(opening.minX + opening.maxX) / 2, (bodyTop + opening.top) / 2, 0], '#b79e7c', { part: 'oven-header', materialRole: 'cabinet_body' });
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, Math.max(0, opening.bottom - bodyBottom), spec.depth], [(opening.minX + opening.maxX) / 2, (bodyBottom + opening.bottom) / 2, 0], '#b79e7c', { part: 'oven-bottom', materialRole: 'cabinet_body' });
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, opening.top - opening.bottom, 0.04], [(opening.minX + opening.maxX) / 2, (opening.bottom + opening.top) / 2, frontSign * (0.03 - spec.depth / 2)], '#2f3336', { part: 'oven-cavity', materialRole: 'appliance_front', roughness: 0.45, metalness: 0.35 });
      const frameZ = frontSign * (spec.depth / 2 + 0.006);
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, 0.018, 0.012], [(opening.minX + opening.maxX) / 2, opening.top - 0.009, frameZ], '#3a3f42', { part: 'oven-frame-top', materialRole: 'door_front', metalness: 0.55, roughness: 0.3 });
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX, 0.018, 0.012], [(opening.minX + opening.maxX) / 2, opening.bottom + 0.009, frameZ], '#3a3f42', { part: 'oven-frame-bottom', materialRole: 'door_front', metalness: 0.55, roughness: 0.3 });
      addBox(group, 'kitchen_cabinet_run', i++, [0.018, opening.top - opening.bottom, 0.012], [opening.minX + 0.009, (opening.bottom + opening.top) / 2, frameZ], '#3a3f42', { part: 'oven-frame-left', materialRole: 'door_front', metalness: 0.55, roughness: 0.3 });
      addBox(group, 'kitchen_cabinet_run', i++, [0.018, opening.top - opening.bottom, 0.012], [opening.maxX - 0.009, (opening.bottom + opening.top) / 2, frameZ], '#3a3f42', { part: 'oven-frame-right', materialRole: 'door_front', metalness: 0.55, roughness: 0.3 });
      addBox(group, 'kitchen_cabinet_run', i++, [opening.maxX - opening.minX - 0.036, opening.top - opening.bottom - 0.036, 0.01], [(opening.minX + opening.maxX) / 2, (opening.bottom + opening.top) / 2, frameZ + frontSign * 0.006], '#20262a', { part: 'oven-door', materialRole: 'appliance_front', roughness: 0.25, metalness: 0.45 });
    }
  }
  const countertopWidth = spec.length + 0.04;
  // 幕墙橱柜（2026-12-16）：台面只向柜后伸长跨空腔（前沿外伸不变），后沿距墙面约 4mm。
  const curtainCavity = spec.curtainCavityM ?? 0;
  if (curtainCavity !== 0 && (!Number.isFinite(curtainCavity) || curtainCavity < 0.05 || curtainCavity > 0.08)) {
    throw new RangeError(`curtain_cavity_m 须在 0.05–0.08m（收到 ${String(spec.curtainCavityM)}）`);
  }
  const countertopExtension = curtainCavity > 0 ? curtainCavity - 0.024 : 0;
  const countertopDepth = spec.depth + 0.04 + countertopExtension;
  const countertopCenterZ = -frontSign * (countertopExtension / 2);
  const cutouts = (spec.cutouts ?? []).filter((cutout) => cutout.kind !== 'oven' && cutout.kind !== 'steam_oven').map((cutout) => {
    const [cx, cz] = cutout.center ?? cutout.offset ?? [0, 0];
    const [width, depth] = cutout.size;
    return { id: cutout.id, kind: cutout.kind, minX: cx - width / 2, maxX: cx + width / 2, minZ: cz - depth / 2, maxZ: cz + depth / 2 };
  }).filter((cutout) => cutout.maxX > -countertopWidth / 2 && cutout.minX < countertopWidth / 2 && cutout.maxZ > -countertopDepth / 2 && cutout.minZ < countertopDepth / 2);
  if (cutouts.length === 0) {
    addBox(group, 'kitchen_cabinet_run', i++, [countertopWidth, countertopThickness, countertopDepth], [0, cabinetHeight + countertopThickness / 2, countertopCenterZ], '#e8e6e0', { part: 'countertop', materialRole: 'countertop' }, 'countertop');
  } else {
    const xEdges = [...new Set([-countertopWidth / 2, countertopWidth / 2, ...cutouts.flatMap((cutout) => [Math.max(-countertopWidth / 2, cutout.minX), Math.min(countertopWidth / 2, cutout.maxX)])])].sort((a, b) => a - b);
    const zEdges = [...new Set([countertopCenterZ - countertopDepth / 2, countertopCenterZ + countertopDepth / 2, ...cutouts.flatMap((cutout) => [Math.max(countertopCenterZ - countertopDepth / 2, cutout.minZ), Math.min(countertopCenterZ + countertopDepth / 2, cutout.maxZ)])])].sort((a, b) => a - b);
    let piece = 0;
    for (let x = 0; x < xEdges.length - 1; x++) {
      for (let z = 0; z < zEdges.length - 1; z++) {
        const minX = xEdges[x]; const maxX = xEdges[x + 1];
        const minZ = zEdges[z]; const maxZ = zEdges[z + 1];
        const centerX = (minX + maxX) / 2; const centerZ = (minZ + maxZ) / 2;
        if (cutouts.some((cutout) => centerX > cutout.minX && centerX < cutout.maxX && centerZ > cutout.minZ && centerZ < cutout.maxZ)) continue;
        addBox(group, 'kitchen_cabinet_run', i++, [maxX - minX, countertopThickness, maxZ - minZ], [centerX, cabinetHeight + countertopThickness / 2, centerZ], '#e8e6e0', { part: `countertop-${++piece}`, materialRole: 'countertop' }, 'countertop');
      }
    }
  }
  const bayWidth = Math.min(0.6, spec.length);
  const bayCount = Math.max(1, Math.ceil(spec.length / bayWidth));
  const drawerHeight = Math.min(0.16, Math.max(0.08, cabinetHeight - 0.28));
  for (let bay = 0; bay < bayCount; bay++) {
    const width = spec.length / bayCount;
    const x = -spec.length / 2 + width * (bay + 0.5);
    if (robotCutouts.some((opening) => x + width / 2 > opening.minX && x - width / 2 < opening.maxX)) continue;
    if (ovenCutouts.some((opening) => x + width / 2 > opening.minX && x - width / 2 < opening.maxX)) continue;
    const frontZ = frontSign * (spec.depth / 2 + 0.006);
    const revealZ = frontSign * (spec.depth / 2 + 0.013);
    if (bay === 0) {
      const doorTop = cabinetHeight - 0.20 - drawerHeight;
      addBox(group, 'kitchen_cabinet_run', i++, [width - 0.018, drawerHeight, 0.012], [x, cabinetHeight - 0.08 - drawerHeight / 2, frontZ], '#b18f68', { part: 'drawer-front-1', materialRole: 'drawer_front' });
      addBox(group, 'kitchen_cabinet_run', i++, [Math.max(0.08, width - 0.018), cabinetHeight - 0.28 - drawerHeight, 0.012], [x, 0.08 + (cabinetHeight - 0.28 - drawerHeight) / 2, frontZ], '#c3a986', { part: 'door-panel-1', materialRole: 'door_front' });
      addBox(group, 'kitchen_cabinet_run', i++, [Math.min(width - 0.08, 0.28), 0.012, 0.006], [x, cabinetHeight - 0.08 - drawerHeight / 2, frontSign * (spec.depth / 2 + 0.017)], '#5a4a3d', { part: 'drawer-handle-1', materialRole: 'hardware' });
      addBox(group, 'kitchen_cabinet_run', i++, [width - 0.018, 0.006, 0.002], [x, cabinetHeight - 0.08 - drawerHeight - 0.003, revealZ], '#8d775b', { part: 'drawer-door-shadow-reveal', materialRole: 'door_reveal' });
      addBox(group, 'kitchen_cabinet_run', i++, [Math.min(0.16, (width - 0.018) * 0.4), 0.008, 0.002], [x, doorTop - 0.04, revealZ], '#8d775b', { part: 'door-handleless-slot-1', materialRole: 'door_reveal' });
    } else {
      addBox(group, 'kitchen_cabinet_run', i++, [width - 0.018, cabinetHeight - 0.18, 0.012], [x, cabinetHeight / 2, frontZ], '#c3a986', { part: `door-panel-${bay + 1}`, materialRole: 'door_front' });
      addBox(group, 'kitchen_cabinet_run', i++, [Math.min(0.16, (width - 0.018) * 0.4), 0.008, 0.002], [x, cabinetHeight - 0.13, revealZ], '#8d775b', { part: `door-handleless-slot-${bay + 1}`, materialRole: 'door_reveal' });
    }
  }
  for (let bay = 1; bay < bayCount; bay++) {
    const x = -spec.length / 2 + (spec.length / bayCount) * bay;
    addBox(group, 'kitchen_cabinet_run', i++, [0.012, cabinetHeight - 0.18, 0.012], [x, cabinetHeight / 2, frontSign * (spec.depth / 2 + 0.012)], '#8d775b', { part: `door-seam-${bay}`, materialRole: 'door_seam' });
  }
  addBox(group, 'kitchen_cabinet_run', i++, [0.012, cabinetHeight - 0.08, spec.depth], [-spec.length / 2 + 0.006, (cabinetHeight + 0.08) / 2, 0], '#b79e7c', { part: 'end-panel-left', materialRole: 'end_panel' });
  addBox(group, 'kitchen_cabinet_run', i++, [0.012, cabinetHeight - 0.08, spec.depth], [spec.length / 2 - 0.006, (cabinetHeight + 0.08) / 2, 0], '#b79e7c', { part: 'end-panel-right', materialRole: 'end_panel' });
  if (curtainCavity > 0) {
    // 幕墙橱柜构造色块（2026-12-16 业主方案，程序化表达）：前拆纯白防潮背板
    // （铝蜂窝/PVC、手拧螺丝+L 角码、向柜内前拆）贴柜背、落在柜后空腔内；
    // 明装 86 防溅盒色块贴柜内东侧固定立板内侧低位示意（离地 0.18 通用口径；
    // 实物按点位 mount 固定在柜内固定立板/侧板、不装活动背板、更不进柜后空腔，
    // 各点保留高见 electrical.yaml note）；后挡水条在
    // 台面后沿；卡扣可拆踢脚软胶条在柜脚前沿。空腔本身由 wall_clearance 表达。
    const backZ = -frontSign * (spec.depth / 2 + 0.006);
    addBox(group, 'kitchen_cabinet_run', i++, [spec.length - 0.04, cabinetHeight - 0.18, 0.012],
      [0, cabinetHeight / 2, backZ], '#f5f5f2',
      { part: 'curtain-front-removable-back-panel', materialRole: 'cabinet_body' });
    addBox(group, 'kitchen_cabinet_run', i++, [0.05, 0.09, 0.09],
      [spec.length / 2 - 0.037, 0.18, -frontSign * (spec.depth / 2 - 0.15)], '#e67e22',
      { part: 'curtain-surface-splash-box', materialRole: 'fixture_metal' });
    addBox(group, 'kitchen_cabinet_run', i++, [spec.length, 0.025, 0.015],
      [0, cabinetHeight + countertopThickness + 0.0125,
        countertopCenterZ - frontSign * (countertopDepth / 2 - 0.01)], '#d8d5cc',
      { part: 'curtain-rear-water-stop', materialRole: 'countertop' }, 'countertop');
    addBox(group, 'kitchen_cabinet_run', i++, [spec.length - 0.08, 0.02, 0.01],
      [0, 0.01, frontSign * (spec.depth / 2 - 0.02)], '#3a3a3a',
      { part: 'curtain-kick-soft-seal', materialRole: 'plinth' });
  }
  return group;
}

export function getRecipeTypes(): string[] {
  return FIXTURE_RECIPES.map((r) => r.type);
}

// ── 主卫冷凝水遮蔽链：按锚点派生的链几何布件（issue #98 PR-10）──────────────
//
// 这三件不是普通家具：x/z 是**段端点锚**不是矩形中心（house.yaml 绝对坐标时代的遗产，
// codex 十一审 blocking：wardrobe_entry 居中外框漂移 0.6m），零件长度必须与相邻段的
// 接口坐标一致。现在接口坐标由 shared/condensate-chain.ts 从共同锚点单一解算，这里只
// 负责把解果摆成 mesh——本文件不再持有任何链段长度常量。
//
// 局部系约定（与配方其余部分一致）：group 原点 = 该件摆位原点，rotation=0，
// 故世界点 (wx, wz) → 局部 (wx − origin.x, y, wz − origin.z)。

/** φ25 管芯半径（保温外色只画管芯，检视态另表达）。 */
const CHAIN_PIPE_RADIUS = 0.0125;
/** 检视态管路示意标高：与链模块同一口径（mep layers 表 condensate 层高，A 区）。 */
const CHAIN_PIPE_Y = CHAIN_SCHEMATIC_Y;
const CHAIN_PIPE_COLOR = '#06b6d4';
const CHAIN_TRIM_COLOR = '#f5f5f5';
/** L 形白色包边相对管芯的半宽外伸（0.08 包边 ÷ 2，与原配方 0.28 = 0.20 + 2×0.04 同值）。 */
const CHAIN_TRIM_OUTSET = 0.04;

function chainPipePart(part: string): FixturePart {
  return {
    shape: 'cylinder',
    size: [CHAIN_PIPE_RADIUS, 0, CHAIN_PIPE_RADIUS],
    color: CHAIN_PIPE_COLOR,
    roughness: 0.45,
    part,
    materialRole: 'hvac_coordination_cover',
    inspectionLayer: 'pipe-chase',
    inspectionVisibleOnly: true,
  };
}

function chainTrimPart(part: string): FixturePart {
  return {
    shape: 'box',
    size: [0, 0.08, 0.08],
    color: CHAIN_TRIM_COLOR,
    roughness: 0.9,
    part,
    materialRole: 'hvac_coordination_cover',
    inspectionLayer: 'pipe-chase',
    inspectionOpacity: 0.18,
  };
}

/** 沿世界 x 的水平管：worldX0 → worldX1 @ worldZ。 */
function addChainPipeX(
  group: THREE.Group,
  type: string,
  index: number,
  part: string,
  worldX0: number,
  worldX1: number,
  worldZ: number,
  originX: number,
  originZ: number,
): void {
  const mesh = chainPipePart(part);
  mesh.size = [CHAIN_PIPE_RADIUS, worldX1 - worldX0, CHAIN_PIPE_RADIUS];
  mesh.position = [(worldX0 + worldX1) / 2 - originX, CHAIN_PIPE_Y, worldZ - originZ];
  mesh.rotation = [0, 0, Math.PI / 2];
  addPart(group, type, index, mesh);
}

/** 沿世界 z 的竖直管：worldZ0 → worldZ1 @ worldX。 */
function addChainPipeZ(
  group: THREE.Group,
  type: string,
  index: number,
  part: string,
  worldZ0: number,
  worldZ1: number,
  worldX: number,
  originX: number,
  originZ: number,
): void {
  const mesh = chainPipePart(part);
  mesh.size = [CHAIN_PIPE_RADIUS, worldZ1 - worldZ0, CHAIN_PIPE_RADIUS];
  mesh.position = [worldX - originX, CHAIN_PIPE_Y, (worldZ0 + worldZ1) / 2 - originZ];
  mesh.rotation = [Math.PI / 2, 0, 0];
  addPart(group, type, index, mesh);
}

/**
 * ac_master 内机出口 → 空调盒东转点：机身锚点向东到 w_mb_east 卧室侧完成面 −40mm，
 * 再向南落入衣柜顶服务带（接 wardrobe_entry 东端）。
 */
export function buildCondensateAcOutlet(geometry: CondensateChainGeometry): THREE.Group {
  const group = new THREE.Group();
  const origin = geometry.placements.condensate_pipe_ac_outlet;
  const turnX = geometry.derived.boxTurnX;
  addChainPipeX(group, 'condensate_pipe_ac_outlet', 0, 'condensate-pipe-ac-outlet-to-wall', origin.x, turnX, origin.z, origin.x, origin.z);
  addChainPipeZ(group, 'condensate_pipe_ac_outlet', 1, 'condensate-pipe-ac-box-to-wardrobe-top', geometry.derived.serviceBandZ, origin.z, turnX, origin.x, origin.z);
  return group;
}

/** 空调盒东转点 → 通顶衣柜东缘（服务带内的西行段，接 service_chase 原点）。 */
export function buildCondensateWardrobeEntry(geometry: CondensateChainGeometry): THREE.Group {
  const group = new THREE.Group();
  const origin = geometry.placements.mb_vanity_pvc_wardrobe_entry;
  addChainPipeX(group, 'mb_vanity_pvc_wardrobe_entry', 0, 'condensate-pipe-wall-to-wardrobe-top', origin.x, geometry.derived.boxTurnX, origin.z, origin.x, origin.z);
  return group;
}

/**
 * 衣柜顶服务带 → 墙行 → 折点穿墙 → 主卫吊顶内候选点并下引。
 * 两段白色 L 形包边覆盖横折并收至南墙卧室侧完成面（不改管心、不改声明穿点）。
 */
export function buildCondensateServiceChase(geometry: CondensateChainGeometry): THREE.Group {
  const group = new THREE.Group();
  const type = 'mb_vanity_pvc_service_chase';
  const origin = geometry.placements.mb_vanity_pvc_service_chase;
  const { wallRunX, wardrobeEastX, serviceBandZ, wardrobeSouthZ, wallRunSouthZ, penetrationWallBedroomFinishZ, candidateY } = geometry.derived;
  const fold = geometry.points.fold;
  const candidate = geometry.points.candidate;

  // 服务带西行至墙行管心，再沿墙行南落至衣柜南缘（之下由 mb_vanity_pvc_box 覆盖）。
  addChainPipeX(group, type, 0, 'condensate-pipe-wardrobe-top-to-wall', wallRunX, wardrobeEastX, serviceBandZ, origin.x, origin.z);
  addChainPipeZ(group, type, 1, 'condensate-pipe-wardrobe-drop-to-wall', wardrobeSouthZ, serviceBandZ, wallRunX, origin.x, origin.z);

  // 横折白色包边：覆盖 墙行→穿墙点 水平段，两端各外伸 CHAIN_TRIM_OUTSET。
  const foldTrim = chainTrimPart('condensate-wall-trim-short-fold');
  foldTrim.size = [wallRunX - fold.x + 2 * CHAIN_TRIM_OUTSET, 0.08, 0.08];
  foldTrim.position = [(wallRunX + fold.x) / 2 - origin.x, CHAIN_PIPE_Y, wallRunSouthZ - origin.z];
  addPart(group, type, 2, foldTrim);

  // 竖段白色包边：收至 w_mbath_south 卧室侧完成面（不改管心）。
  const wallTrim = chainTrimPart('condensate-wall-trim-to-south-wall');
  wallTrim.size = [0.08, 0.08, wallRunSouthZ - penetrationWallBedroomFinishZ];
  wallTrim.position = [fold.x - origin.x, CHAIN_PIPE_Y, (wallRunSouthZ + penetrationWallBedroomFinishZ) / 2 - origin.z];
  addPart(group, type, 3, wallTrim);

  // 墙行南端 → 穿墙点（水平），穿墙点 → 候选点标高（竖直），再西行至候选点。
  addChainPipeX(group, type, 4, 'condensate-pipe-wall-to-penetration', fold.x, wallRunX, wallRunSouthZ, origin.x, origin.z);
  addChainPipeZ(group, type, 5, 'condensate-pipe-penetration-to-bath-ceiling', candidate.z, wallRunSouthZ, fold.x, origin.x, origin.z);
  addChainPipeX(group, type, 6, 'condensate-pipe-bath-ceiling-to-candidate', candidate.x, fold.x, candidate.z, origin.x, origin.z);

  // 候选点竖直下引：从示意标高落到候选接入点标高（hvac condensate_master_candidate.y）。
  const drop = chainPipePart('condensate-pipe-at-master-bath-candidate');
  drop.size = [CHAIN_PIPE_RADIUS, CHAIN_PIPE_Y - candidateY, CHAIN_PIPE_RADIUS];
  drop.position = [candidate.x - origin.x, (CHAIN_PIPE_Y + candidateY) / 2, candidate.z - origin.z];
  addPart(group, type, 7, drop);
  return group;
}
