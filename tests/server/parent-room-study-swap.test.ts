import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'js-yaml';
import { FURNITURE_DIMS } from '../../shared/types.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

// 2026-10-05 父母房↔书房功能互换 v0（迭代 parent-room-study-swap-20261005，候选未冻结）：
// bedroom_se 书房→客房（wardrobe_180 北墙边吊下 + bed_180 床头靠东外墙，2026-12-13 业主现场裁定 1.5→1.8m）；
// study 父母房→书房（书桌椅原位 + study_seasonal_wardrobe_wall 由客房东墙平移至北墙边吊下）；
// 2026-10-26 DEC-2026-10-26-R02（墙垛建模 + 衣柜南延）：书桌椅东移至 (6.90,7.80)/(6.30,7.80)，本文件坐标同步；“原位”指互换当时位置，现已作废。
// 2026-11-27 量房回填：w_st_east 起点 (7.15,5.55)→(7.15,5.455)，along 2.25 不变 → 书桌椅 (6.85,7.705)/(6.25,7.705)（x 亦随东墙 7.20→7.15 西移 0.05）。
// 轻训练/重型器械整体删除（recipe/dims 在 shared/* 保留，预算与采购条目已移除）。
// 本文件取代原 study-seasonal-storage.test.ts（书房后台柜 + 轻训练三件套收纳态专项，已随功能互换作废）。

type Furnishing = {
  type: string; id?: string; x?: number; z?: number; rotation?: number;
  width?: number; depth?: number; cabinetHeight?: number;
  // 摆位声明字段（定位形式）：resolveRoom() 剥离，deepEqual 不钉定位形式。
  wall?: string; wall_side?: string; along?: number; wall_clearance?: number;
  anchor?: unknown; mount?: unknown;
  support?: unknown; room?: string; room_dx?: number; room_dz?: number;
};
type Aabb = { minX: number; maxX: number; minZ: number; maxZ: number };

const house = load(readFileSync('config/house.yaml', 'utf8')) as { furnishings: Record<string, Furnishing[]> };

// 全屋家具一次解算（#98 Tier 1）：关系化家具的坐标取 buildPlacementIndexes 的解算结果
// （与 3D/DXF/verify 同源）；绝对家具的解算值与声明一致。resolveRoom() 把解算坐标覆盖
// 进声明、剥离摆位声明字段，几何测试只断言几何身份、不因迁移改表达形式而逐条改期望值。
// 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入。
const STUDY_LAYOUT = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const STUDY_FURNITURE_HOSTS = buildPlacementIndexes({
  geometry: { walls: STUDY_LAYOUT.walls },
  furnishings: house.furnishings as unknown as FurnishingsYaml,
  anchors: { rooms: new Map(STUDY_LAYOUT.rooms.map((room) => [room.id, room])) },
}).mountHosts;

function resolveRoom(items: Furnishing[]): Furnishing[] {
  const round9 = (value: number): number => Math.round(value * 1e9) / 1e9;
  return items.map((item) => {
    if (item.id === undefined) return item;
    const host = STUDY_FURNITURE_HOSTS?.get(item.id);
    assert.ok(host !== undefined && Number.isFinite(host.x) && Number.isFinite(host.z),
      `${item.id}: 家具摆位解算失败（无宿主或坐标非有限数）`);
    const { wall: _wall, wall_side: _wallSide, along: _along, wall_clearance: _clearance, anchor: _anchor, mount: _mount, support: _support, room: _room, room_dx: _roomDx, room_dz: _roomDz, ...geometry } = item;
    return { ...geometry, x: round9(host.x as number), z: round9(host.z as number) };
  });
}

const guest = resolveRoom(house.furnishings.bedroom_se); // 客房（原书房）
const study = resolveRoom(house.furnishings.study);      // 书房（原父母房）

const GAP_EPS = 1e-9;

// d_bese 西门洞扇扫掠域 / d_study 北门洞扇扫掠域（权威口径）
const BESE_DOOR_SWEEP: Aabb = { minX: 13.40, maxX: 14.30, minZ: 5.65, maxZ: 6.55 };
// 2026-12-15 业主裁定 d_study 合页改东端（hinge: end）：shared/door-swing.ts 实算合页 (7.0604,5.51)、扇宽 0.8、内开朝南，扫掠包络 x[6.2604,7.0604]×z[5.51,6.31]
const STUDY_DOOR_SWEEP: Aabb = { minX: 6.2604, maxX: 7.0604, minZ: 5.51, maxZ: 6.31 };
// 客房几何边界：北墙边吊段 z[4.207,5.107]（底 2.50m；2026-11-30 阶段 2 几何重标：客房北墙中线 z 4.035→4.207、边吊深 0.90m 不变）、
// 凸窗内缘 z=7.60、南玻璃/房间南界 z=8.676（2026-11-30 阶段 2 几何重标：客房南墙中线 8.47→8.676、北完成面仍 8.47）
const GUEST_NORTH_DROP: Aabb = { minX: 13.40, maxX: 16.40, minZ: 4.207, maxZ: 5.107 };
const GUEST_SOUTH_GLASS_Z = 8.676;
const BAY_INNER_Z = 7.60;
// 书房北墙边吊段 z[5.51,6.41]（底 2.50m；2026-11-30 阶段 2 几何重标：w_st_north 中线 z 5.455→5.51）
const STUDY_NORTH_DROP: Aabb = { minX: 4.20, maxX: 7.20, minZ: 5.51, maxZ: 6.41 };

// placed() 取 resolveRoom() 已解算的条目（Tier 1）：全屋一次解算已把墙锚/anchor
// 家具的坐标解出并 round9 归一（解算器浮点噪声 ~1e-15m），直接读原始 hosts 会丢
// 归一（study.chair 会得 6.300000000000001 而非 6.3）。Tier 2 的直接读 hosts
// 写法针对旧版 placed() 的 x/z 过滤器，与 Tier 1 的 resolveRoom 同一缺口、
// 已被其覆盖，故不采用。
function placed(room: Furnishing[], type: string): Furnishing {
  const item = room.find((candidate) => candidate.type === type);
  assert.ok(item, `missing placed ${type}`);
  return item;
}

// 世界 AABB：奇数 quarter-turn 旋转交换 width/depth（与 verify-furniture-placement 同口径；
// 行内 width/depth 覆盖 catalog——R02 南延段以行内 2.21×0.55 覆盖 catalog 1.70×0.55）
function worldAabb(item: Furnishing): Aabb {
  const dims = item.width !== undefined && item.depth !== undefined
    ? { width: item.width, depth: item.depth }
    : FURNITURE_DIMS[item.type];
  assert.ok(dims, `no FURNITURE_DIMS for ${item.type}`);
  const quarterTurn = Math.round((item.rotation ?? 0) / 90) % 2 !== 0;
  const width = quarterTurn ? dims.depth : dims.width;
  const depth = quarterTurn ? dims.width : dims.depth;
  return { minX: item.x! - width / 2, maxX: item.x! + width / 2, minZ: item.z! - depth / 2, maxZ: item.z! + depth / 2 };
}

// 贴边相接（shared edge）不算重叠
function overlaps(a: Aabb, b: Aabb): boolean {
  return a.minX < b.maxX - GAP_EPS && a.maxX > b.minX + GAP_EPS && a.minZ < b.maxZ - GAP_EPS && a.maxZ > b.minZ + GAP_EPS;
}



test('guest room keeps only sleeping furniture (no desk, chair, seasonal cabinet or training equipment)', () => {
  for (const removed of ['desk', 'chair', 'study_seasonal_wardrobe_wall', 'bench_adjustable', 'adjustable_dumbbell_pair', 'rollable_training_mat', 'squat_rack', 'barbell_olympic', 'weight_plate_set', 'rubber_training_mat', 'low_room_cabinet']) {
    assert.equal(guest.some((item) => item.type === removed), false, `${removed} must not appear in bedroom_se furnishings`);
  }
  // 2026-12-24 客房衣柜改 wardrobe_180 通顶定制四扇平开（推拉试摆退役）
  for (const kept of ['wardrobe_180', 'yuanshi_bed_180_low', 'mattress_180', 'curtain_set', 'ceiling_light']) {
    assert.equal(guest.some((item) => item.type === kept), true, `${kept} must remain in bedroom_se furnishings`);
  }
});


test('training equipment recipes and dims are retained but nothing is placed or priced', () => {
  // recipe/dims 保留供历史方案兼容，仅 placed/count-only 实例退出
  for (const type of ['bench_adjustable', 'adjustable_dumbbell_pair', 'rollable_training_mat', 'squat_rack', 'barbell_olympic', 'weight_plate_set', 'rubber_training_mat']) {
    assert.ok(FURNITURE_DIMS[type], `FURNITURE_DIMS.${type} must be retained`);
    for (const [roomId, items] of Object.entries(house.furnishings)) {
      assert.equal(items.some((item) => item.type === type), false, `${type} found placed in ${roomId}`);
    }
  }
  const materials = load(readFileSync('config/materials.yaml', 'utf8')) as { materials: Array<{ id: string }> };
  assert.equal(materials.materials.some((m) => m.id === 'home_fitness_light_set_01'), false, 'home_fitness_light_set_01 must be removed from materials.yaml');
  const rules = load(readFileSync('config/design-rules.yaml', 'utf8')) as { furnishing_type_to_topic?: Record<string, string> };
  assert.equal(rules.furnishing_type_to_topic?.['home_fitness_light_set'], undefined, 'home_fitness mapping must be removed from design-rules');
});

test('no movable_adjustable_bench synonym type exists anywhere', () => {
  // 复用 bench_adjustable，不新增同义类型
  assert.equal('movable_adjustable_bench' in FURNITURE_DIMS, false);
  for (const [roomId, items] of Object.entries(house.furnishings)) {
    assert.equal(items.some((item) => item.type === 'movable_adjustable_bench'), false, `movable_adjustable_bench found in ${roomId}`);
  }
});
