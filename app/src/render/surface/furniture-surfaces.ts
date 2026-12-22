import type { SurfaceProcess } from './surface-textures.js';

export interface FurnitureSurfaceRule {
  process: SurfaceProcess;
  normalScale: number;
}

const CABINET_ROLES: Record<string, FurnitureSurfaceRule> = {
  cabinet_body: { process: 'lacquer', normalScale: 0.08 },
  back_panel: { process: 'lacquer', normalScale: 0.08 },
  door_front: { process: 'lacquer', normalScale: 0.08 },
  drawer_front: { process: 'lacquer', normalScale: 0.08 },
  end_panel: { process: 'lacquer', normalScale: 0.08 },
  shelf: { process: 'lacquer', normalScale: 0.08 },
  plinth: { process: 'lacquer', normalScale: 0.08 },
  top_filler: { process: 'lacquer', normalScale: 0.08 },
  countertop: { process: 'stone', normalScale: 0.28 },
  hardware: { process: 'metal', normalScale: 0.16 },
};

const CABINET_TYPES = new Set([
  'cabinet_base', 'kitchen_cabinet_run', 'kitchen_countertop_bridge',
  'entry_half_height_cabinet', 'garden_entry_station',
  'master_bedside_cabinet_350_north', 'master_bedside_cabinet_350_south',
  'bedside_cabinet_small_250', 'bedside_cabinet_small_300', 'bedside_cabinet_wall_250', 'bedside_cabinet_wall_300', 'bedside_cabinet_floor_350', 'bedside_cabinet_floor_400',
  'master_hot_season_low_dresser', 'master_north_wall_wardrobe_950',
  'mb_washbasin_cabinet', 'mirror_cabinet_gbath', 'shoe_cabinet',
  'study_seasonal_wardrobe_wall', 'tv_display_cabinet', 'tv_wall_low', 'low_chest_closed_105',
  'low_chest_closed_105_light', 'low_chest_closed_105_niche',
  'wardrobe_180', 'wardrobe_open_niche_360', 'waterbar_low_cabinet_800_preview',
  // 源氏成品试摆衣柜走柜类漆面；书桌/梳妆/椅在 FURNITURE_SURFACES 走木纹。
  'yuanshi_wardrobe_swing', 'yuanshi_wardrobe_sliding',
]);

const ENTRY_CABINET_SURFACES: Record<string, FurnitureSurfaceRule> = {
  walnut_panel: { process: 'wood', normalScale: 0.18 },
  screen_frame: { process: 'wood', normalScale: 0.18 },
  countertop: { process: 'wood', normalScale: 0.18 },
};

const FURNITURE_SURFACES: Record<string, Record<string, FurnitureSurfaceRule>> = {
  sofa_3seat: {
    upholstery: { process: 'fabric', normalScale: 0.38 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  dining_chair: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  stool_round: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  dressing_stool: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    cabinet_body: { process: 'wood', normalScale: 0.18 },
  },
  dining_table_round: {
    countertop: { process: 'wood', normalScale: 0.18 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
  },
  coffee_table: {
    countertop: { process: 'wood', normalScale: 0.18 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
  },
  bed_200: {
    frame: { process: 'wood', normalScale: 0.18 },
    upholstery: { process: 'fabric', normalScale: 0.32 },
  },
  bed_180: {
    frame: { process: 'wood', normalScale: 0.18 },
    upholstery: { process: 'fabric', normalScale: 0.32 },
  },
  floor_lamp: { fixture_metal: { process: 'metal', normalScale: 0.16 } },
  rug_living: { upholstery: { process: 'fabric', normalScale: 0.38 } },
  gas_stove: {
    fixture_metal: { process: 'metal', normalScale: 0.14 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  water_heater: { fixture_metal: { process: 'metal', normalScale: 0.16 } },
  towel_set: { fabric: { process: 'fabric', normalScale: 0.3 } },
  sink: {
    fixture_metal: { process: 'metal', normalScale: 0.14 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  // 源氏成品试摆（深胡桃木面走 wood，不走柜类 countertop 的 stone）
  yuanshi_desk: {
    countertop: { process: 'wood', normalScale: 0.18 },
    cabinet_body: { process: 'wood', normalScale: 0.18 },
    drawer_front: { process: 'wood', normalScale: 0.18 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  yuanshi_desk_lift: {
    countertop: { process: 'wood', normalScale: 0.18 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  yuanshi_dressing_set: {
    countertop: { process: 'wood', normalScale: 0.18 },
    cabinet_body: { process: 'wood', normalScale: 0.18 },
    drawer_front: { process: 'wood', normalScale: 0.18 },
    upholstery: { process: 'fabric', normalScale: 0.34 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  yuanshi_chair_generic: {
    countertop: { process: 'wood', normalScale: 0.18 },
    cabinet_body: { process: 'wood', normalScale: 0.18 },
    upholstery: { process: 'fabric', normalScale: 0.34 },
  },
};

/** 只按 recipe 类型 + 零件 materialRole 查表；未知组合保持原材质。 */
export function furnitureSurfaceRule(furnitureType: string | undefined, materialRole: unknown): FurnitureSurfaceRule | null {
  if (!furnitureType || typeof materialRole !== 'string') return null;
  if (furnitureType === 'entry_half_height_cabinet') {
    return ENTRY_CABINET_SURFACES[materialRole] ?? CABINET_ROLES[materialRole] ?? null;
  }
  if (CABINET_TYPES.has(furnitureType)) return CABINET_ROLES[materialRole] ?? null;
  return FURNITURE_SURFACES[furnitureType]?.[materialRole] ?? null;
}
