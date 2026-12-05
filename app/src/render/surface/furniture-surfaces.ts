import type { SurfaceProcess } from './surface-textures.js';

export interface FurnitureSurfaceRule {
  process: SurfaceProcess;
  normalScale: number;
}

const CABINET_ROLES: Record<string, FurnitureSurfaceRule> = {
  cabinet_body: { process: 'lacquer', normalScale: 0.12 },
  back_panel: { process: 'lacquer', normalScale: 0.1 },
  door_front: { process: 'lacquer', normalScale: 0.12 },
  drawer_front: { process: 'lacquer', normalScale: 0.12 },
  end_panel: { process: 'lacquer', normalScale: 0.12 },
  shelf: { process: 'lacquer', normalScale: 0.1 },
  plinth: { process: 'lacquer', normalScale: 0.08 },
  top_filler: { process: 'lacquer', normalScale: 0.08 },
  countertop: { process: 'stone', normalScale: 0.2 },
  hardware: { process: 'metal', normalScale: 0.16 },
};

const CABINET_TYPES = new Set([
  'cabinet_base', 'cabinet_wall', 'kitchen_cabinet_run', 'kitchen_countertop_bridge',
  'entry_half_height_cabinet', 'garden_entry_station',
  'master_bedside_cabinet_350_north', 'master_bedside_cabinet_350_south',
  'master_hot_season_low_dresser', 'master_north_wall_wardrobe_950',
  'mb_washbasin_cabinet', 'mirror_cabinet_gbath', 'shoe_cabinet',
  'study_seasonal_wardrobe_wall', 'tv_display_cabinet', 'tv_wall_low',
  'wardrobe_180', 'waterbar_low_cabinet_800_preview',
]);

const FURNITURE_SURFACES: Record<string, Record<string, FurnitureSurfaceRule>> = {
  sofa_3seat: {
    upholstery: { process: 'fabric', normalScale: 0.38 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  dining_chair: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  chair: { hardware: { process: 'metal', normalScale: 0.14 } },
  stool_round: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  dressing_stool: {
    upholstery: { process: 'fabric', normalScale: 0.34 },
    cabinet_body: { process: 'wood', normalScale: 0.22 },
  },
  dining_table_round: {
    countertop: { process: 'wood', normalScale: 0.26 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
  },
  coffee_table: {
    countertop: { process: 'wood', normalScale: 0.26 },
    fixture_metal: { process: 'metal', normalScale: 0.16 },
  },
  countertop_quartz: { countertop: { process: 'stone', normalScale: 0.2 } },
  bed_180: {
    frame: { process: 'wood', normalScale: 0.24 },
    upholstery: { process: 'fabric', normalScale: 0.32 },
  },
  mattress_150: { upholstery: { process: 'fabric', normalScale: 0.3 } },
  mattress_180: { upholstery: { process: 'fabric', normalScale: 0.3 } },
  floor_lamp: { fixture_metal: { process: 'metal', normalScale: 0.16 } },
  gas_stove: {
    fixture_metal: { process: 'metal', normalScale: 0.14 },
    hardware: { process: 'metal', normalScale: 0.14 },
  },
  faucet: { hardware: { process: 'metal', normalScale: 0.16 } },
  water_heater: { fixture_metal: { process: 'metal', normalScale: 0.16 } },
  towel_set: { fabric: { process: 'fabric', normalScale: 0.3 } },
};

/** 只按 recipe 类型 + 零件 materialRole 查表；未知组合保持原材质。 */
export function furnitureSurfaceRule(furnitureType: string | undefined, materialRole: unknown): FurnitureSurfaceRule | null {
  if (!furnitureType || typeof materialRole !== 'string') return null;
  if (CABINET_TYPES.has(furnitureType)) return CABINET_ROLES[materialRole] ?? null;
  return FURNITURE_SURFACES[furnitureType]?.[materialRole] ?? null;
}
