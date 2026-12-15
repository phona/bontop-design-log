/**
 * 合并 CAD 几何与声明式覆盖配置。
 * 铁律：只执行 suppress 和 add 两条机械规则；禁止自动分类启发式。
 * 本文件禁止添加任何基于几何位置/边界/邻接关系的自动分类逻辑。
 *
 * suppress 改判（2026-11-07 issue #98 第三阶段 S3）：suppress 不再是 overlay 顶层清单，
 * 而是墙条目自身的 suppressed 属性（model-geometry.yaml）——这里只按属性过滤，
 * 语义权威实现与 replacement 校验都在 shared/suppression.ts。
 */
import { z } from 'zod';
import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { isWallSuppressed } from '../shared/suppression.js';
import { deriveSkirtingRegions } from '../shared/skirting-derivation.js';
import { ComponentBlockerSchema, multiPanelSlidingDoorBlockerRequired, pipeBoxBlockerRequired } from '../shared/project-render-facts-schema.js';
import { NICHE_BOTTOM_MIN } from '../shared/render/PipeBoxNicheGeometry.js';
import type { BaySillSegment, BaySillWallReference, SceneElement, WallSegment, CurtainPoint, WallPaintBand, WallTileBand } from '../shared/types.js';

const PointSchema = z.object({ x: z.number(), z: z.number() }).strict();

const CurtainPointSchema = z
  .object({
    x: z.number(),
    z: z.number(),
    radius: z.number().nonnegative().optional(),
    cx: z.number().optional(),
    cz: z.number().optional(),
  })
  .strict();

/**
 * 玻璃接缝语义（join）：同一围护对象相邻玻璃路径的交接方式——continuous=无缝延续、
 * butt=对接。2026-11-07 issue #98 第三阶段 S3 从 spatial-validation.yaml 的
 * overlay_replacements 镜像表上移为本对象声明（根级或 part 级），由
 * shared/suppression.ts 的 glassJoinSpecs 机械派生 join 规格，
 * shared/spatial-validation.ts 的 deriveRuntimeGlassJoins 消费（几何仍逐对实判）。
 */
const JoinSchema = z.enum(['continuous', 'butt', 'endpoint', 't', 'overlap']);

const CurtainRunPartSchema = z
  .object({
    id: z.string().min(1),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    join: JoinSchema.optional(),
  })
  .strict()
  .refine(d => d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify wall or walls',
  });

const CurtainRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('curtain_run'),
    points: z.array(CurtainPointSchema).min(2).optional(),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    parts: z.array(CurtainRunPartSchema).min(1).optional(),
    height: z.number().positive().default(3.0),
    closed: z.boolean().optional(),
    join: JoinSchema.optional(),
  })
  .strict()
  .refine(d => d.points || d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify points, wall, or walls',
  });

const WallRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('wall_run'),
    points: z.array(PointSchema).min(2),
    height: z.number().positive().default(3.0),
    // 厚度与线别（2026-11-29 阶段 1，与 model-geometry 墙一视同仁）：wall_run 是实体墙，
    // thickness（米，> 0）与 line_datum 必填——缺声明 schema 直接拒绝，解析层不兜底。
    // 轴线对齐校验（face:* 只能在轴对齐段上）由消费方经 shared/wall-faces.ts 在解算时执行。
    thickness: z.number().finite().positive(),
    line_datum: z.enum(['centerline', 'face:north', 'face:south', 'face:east', 'face:west']),
    // 2026-12-15：可选饰面参数（口袋门南挡板木饰面 #b79e7c / roughness 0.6 全部来自声明；
    // 未声明时渲染保持原默认漆色与 0.85）。
    color: z.string().optional(),
    roughness: z.number().min(0).max(1).optional(),
  })
  .strict();

// 贴砖检视态叠加层（DEC-2026-10-07-R05/R06/R11）：inspection-only，引用已有墙 + along 区间 + 竖向范围。
// wall 必须在 model-geometry 的墙声明中存在且未被 suppress；along 自该墙 from 端累计。
// zone: covered=橱柜后遮蔽面（走杂砖）/ visible=可见面（正砖）。
// room（R11 补）：贴砖面归属房间。共墙两侧各贴各的脸，预算/审计按 (wall, room) 去重；
// height 为贴砖带顶标高（非带高），同一墙可上下堆叠多段、二维不重叠即可。
//
// 2026-11-07 issue #98 第三阶段 S4：wall_region / paint_region / sill_region /
// paint_sill_region / paint_ceiling_region 五个**面层配方**类型已从 overlay schema 删除——
// 它们没有独立身份/状态/生命周期（issue #98 判据），下沉为宿主对象特征：
//   wall_region(18)  → model-geometry.yaml 墙条目 finish.tile_bands[]
//   paint_region(31) → 同上 finish.paint_bands[]
//   sill_region(20)  → openings.yaml bay_sill 条目 finish.tile[]
//   paint_sill_region(8) → 同上 finish.paint[]
//   paint_ceiling_region(8) → model-geometry.yaml 房间条目 ceiling_finish
// schema 15 → 10 类；SceneElement 同步删这五个联合成员，mesh 产出方从 case 分支改为
// 对象属性驱动（检视态 userData.inspectionLayer 与开关原样保留）。schema 如下。
const WallTileBandSchema = z
  .object({
    id: z.string().min(1),
    room: z.string().min(1),
    along: z.tuple([z.number().nonnegative(), z.number().positive()]),
    bottom: z.number().nonnegative().default(0),
    height: z.number().positive(),
    zone: z.enum(['visible', 'covered']).default('visible'),
    color: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

const WallPaintBandSchema = z
  .object({
    id: z.string().min(1),
    room: z.string().min(1),
    along: z.tuple([z.number().nonnegative(), z.number().positive()]),
    bottom: z.number().nonnegative().default(0),
    height: z.number().positive().optional(),
    color: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

const WallFinishSchema = z
  .object({
    tile_bands: z.array(WallTileBandSchema).default([]),
    paint_bands: z.array(WallPaintBandSchema).default([]),
  })
  .strict();

const SillTileBandSchema = z
  .object({
    id: z.string().min(1),
    face: z.enum(['front', 'top', 'underside']),
    along: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
    opening_id: z.string().min(1).optional(),
    zone: z.enum(['visible', 'covered']).default('visible'),
    color: z.string().optional(),
    room: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

const SillPaintBandSchema = z
  .object({
    id: z.string().min(1),
    room: z.string().min(1),
    faces: z.array(z.enum(['underside', 'front', 'start_end', 'end_end'])).min(1),
    finish: z.enum(['ordinary', 'anti_mold']),
    color: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

const BaySillFinishSchema = z
  .object({
    tile: z.array(SillTileBandSchema).default([]),
    paint: z.array(SillPaintBandSchema).default([]),
  })
  .strict();

// 踢脚线常显条带（DEC-2026-10-28-R02）：与墙特征面层的检视态不同，
// 本类型在正常视图里就可见。height 必填、代码与 schema 均不得给默认值——高度是可调数据。
// S5（2026-11-07）：24 段平级声明已删（finish-surfaces.yaml 随之退场），改由墙特征
// finish.paint_bands[] 派生（shared/skirting-derivation.ts），height/color 取
// config/model/envelope/finish-defaults.yaml 的 skirting 锚点；本 schema 留作**派生产物
// 的校验闸**（派生结果仍过它，height 缺失/非法即显形），SceneElement 联合成员与全部
// 消费方（SceneBuilder/DXF A-SKIRT/HouseScene 审计/碰撞豁免）零改动。
const SkirtingRegionSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('skirting_region'),
    wall: z.string().min(1),
    room: z.string().min(1),
    along: z.tuple([z.number().nonnegative(), z.number().positive()]),
    bottom: z.number().nonnegative().default(0),
    height: z.number().positive(),
    color: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();

// 淋浴玻璃隔断（独立玻璃，points-only，无碰撞；2026-08-21）
const ShowerScreenSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('shower_screen'),
    points: z.array(PointSchema).min(2),
    height: z.number().positive().default(2.0),
    sill: z.number().min(0).default(0),
  })
  .strict();

const SlidingDoorRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('sliding_door_run'),
    points: z.array(PointSchema).min(2),
    height: z.number().positive().default(2.1),
    panels: z.number().int().min(2).default(3),
    open: z.boolean().default(true),
  })
  .strict();

// 口袋门（2026-12-02）：四联动长虹玻璃口袋门。pocket_side 声明口袋所在端：
// 'start' = points[0] 端（厨房门：西端，冰箱一侧），'end' = points[1] 端。
// 渲染与穿透包络按 pocket_side 决定开态叠收方向（与 sliding_door_run 的东端叠收相反）。
const PocketDoorRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('pocket_door_run'),
    points: z.array(PointSchema).min(2),
    height: z.number().positive().default(2.1),
    panels: z.number().int().min(2).default(3),
    open: z.boolean().default(true),
    pocket_side: z.enum(['start', 'end']),
    conceal_track: z.boolean().optional(),
  })
  .strict();

// 单扇实心吊轨口袋门（2026-12-03）：与多扇长虹玻璃 pocket_door_run 分型，
// 避免把实心卫生间门误套进厨房玻璃门的渲染/碰撞语义。
const SinglePocketDoorRunSchema = z
  .object({
    id: z.string().min(1),
    opening_id: z.string().min(1),
    type: z.literal('single_pocket_door_run'),
    points: z.array(PointSchema).min(2),
    height: z.number().positive(),
    open: z.boolean().default(true),
    pocket_side: z.enum(['start', 'end']),
    mount_side: z.enum(['north', 'south', 'east', 'west']),
    leaf_thickness: z.number().positive(),
    casing_depth: z.number().positive(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((door) => door.casing_depth > door.leaf_thickness, {
    message: 'single_pocket_door_run casing_depth must be greater than leaf_thickness',
  })
  .refine((door) => !['likely', 'inferred', 'pending', 'undeclared'].includes(door.status ?? 'inferred') || door.blocker !== undefined, {
    message: 'single_pocket_door_run status 为 likely/inferred/pending/undeclared 或缺省时必须声明 blocker',
  });

// 多联动吊轨推拉门（2026-12-06）：清玻璃、轨道固定结构板或梁是类型语义，不接受 glass/track_mount。
// 位置只认墙脸锚点；panels/open/stack_side/frame_side/frame_depth/leaf_thickness/leaf_bottom_gap 全部必填。
// 台阶未决只由门顶层 blocker 承载，嵌套 blocker/bevel_blocker 均拒收，避免同一构件出两行。
const WetFloorStepSchema = z
  .object({
    height: z.number().finite().positive(),
    bevel_width: z.number().finite().positive(),
    north_wall: z.string().min(1),
    north_wall_side: z.enum(['north', 'south', 'east', 'west']),
    plumbing_point_ids: z.array(z.string().min(1)).min(1),
  })
  .strict()
  .refine((step) => new Set(step.plumbing_point_ids).size === step.plumbing_point_ids.length, {
    message: 'wet_floor_step.plumbing_point_ids 不得重复',
  });

const MultiPanelSlidingDoorRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('multi_panel_sliding_door_run'),
    room: z.string().min(1),
    line_anchor: z.object({
      wall: z.string().min(1),
      wall_side: z.enum(['north', 'south', 'east', 'west']),
      along: z.number().finite().nonnegative(),
    }).strict(),
    start_wall: z.object({
      wall: z.string().min(1),
      wall_side: z.enum(['north', 'south', 'east', 'west']),
    }).strict(),
    end_wall: z.object({
      wall: z.string().min(1),
      wall_side: z.enum(['north', 'south', 'east', 'west']),
    }).strict(),
    panels: z.number().int().min(2),
    height: z.number().finite().positive(),
    leaf_bottom_gap: z.number().finite().nonnegative(),
    open: z.boolean(),
    stack_side: z.enum(['north', 'south', 'east', 'west']),
    frame_side: z.enum(['north', 'south', 'east', 'west']),
    frame_depth: z.number().finite().positive(),
    leaf_thickness: z.number().finite().positive(),
    wet_floor_step: WetFloorStepSchema.optional(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((door) => door.wet_floor_step === undefined || door.wet_floor_step.bevel_width <= door.frame_depth + 1e-9, {
    message: 'multi_panel_sliding_door_run wet_floor_step.bevel_width 不得超过 frame_depth',
  })
  .refine((door) => multiPanelSlidingDoorBlockerRequired(door.status) === false || door.blocker !== undefined, {
    message: 'multi_panel_sliding_door_run status 为 likely/inferred/pending/undeclared 或缺省时必须声明 blocker',
  });

const FrostedPrivacySchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('frosted_privacy'),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    points: z.array(CurtainPointSchema).min(2).optional(),
    height: z.number().positive().default(2.8),
    sill: z.number().min(0).default(0),
    // 相对幕墙法向的室内/玻璃侧偏移（米）；正值按墙体内侧解算
    offset: z.number().min(0).max(0.5).default(0.06),
    finish: z.literal('frosted_privacy').default('frosted_privacy'),
  })
  .strict()
  .refine(d => d.points || d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify points, wall, or walls',
  });

const FloorRegionSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('floor_region'),
    points: z.array(CurtainPointSchema).min(3),
    room: z.string().min(1).optional(),
    reason: z.string().min(1).optional(),
    // DEC-041：过渡带跟随某房间的有效地面选材（无 follow 则跟随 floor default）
    follow: z.string().min(1).optional(),
    // DEC-2026-10-09-P16：**默认计入** floor 算量，标了才排除（opt-out）。
    // 取代 P12 的 costed opt-in——那个手工布尔量重复了几何已知的信息（这块地是不是已被某个
    // 已计费房间算过），同一事实存两处必致双计/漏计。现在「整块落在已计费房间内」由
    // shared/masonry-takeoff.ts 的 floorRegionInsideCostedRoom 按几何处理：普通过渡区跳过，
    // room + follow 内部材质区从宿主面积转入follow材质桶；server/budget-calculator.ts只装配输入。
    // excluded 只留给几何说不清的例外（开发商已铺 / 业主裁定不铺），配 reason 写清为什么。
    excluded: z.boolean().optional(),
  })
  .strict()
  .refine((region) => !region.room || Boolean(region.follow), {
    message: 'floor_region.room marks an internal material zone and must be paired with follow',
  });

const BaySillSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('bay_sill'),
    points: z.array(PointSchema).min(2).optional(),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    depth: z.number().positive(),
    sill: z.number().min(0),
    height: z.number().positive(),
    // 显式室内前缘（主卧 SW 圆角 opt-in）：墙侧边仍由 wallRefs 解算，外轮廓圆角不动。
    // 只给需要把前缘收成直角的对象声明；未声明者（含主卫）走原径向偏移路径。
    front_path: z.array(PointSchema).min(2).optional(),
    // 沿墙区间（自 from 端累计）。仅当飘窗/窗带落在**有涂装声明的实体墙**上时才必须写：
    // 涂装范围按实扣窗洞需要它定位；缺了会被 shared/paint-scope.ts 记 warning 而不是静默少扣。
    along: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
    // 面层配方（S4 下沉）：sill_region(20)/paint_sill_region(8) 不再是平级元素，
    // 而是构件自己的 finish.tile[] / finish.paint[]——元素间引用 28 → 0。
    finish: BaySillFinishSchema.optional(),
    reason: z.string().min(1).optional(),
  })
  .strict()
  .refine(d => d.points || d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify points, wall, or walls',
  })
  .refine(d => !d.front_path || d.wall || (d.walls && d.walls.length > 0), {
    message: 'front_path requires wall or walls for topology and finish ownership',
  });

const RailingRunSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('railing_run'),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    height: z.number().positive().default(1.0),
    join: JoinSchema.optional(),
  })
  .strict()
  .refine(d => d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify wall or walls',
  });

// 窗帘（声明式 add，引用墙 id 保持 vertices 联动）：kind 由配置显式指定，非几何推断
const CurtainSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('curtain'),
    wall: z.string().min(1).optional(),
    walls: z.array(z.string().min(1)).min(1).optional(),
    points: z.array(CurtainPointSchema).min(2).optional(),
    room: z.string().min(1).optional(),
    kind: z.enum(['sheer_blackout', 'blinds']).default('sheer_blackout'),
    height: z.number().positive().default(2.8),
    // 室内侧偏移（米）：默认 0.12 布帘位；百叶贴框安装时显式给小值（SceneBuilder.addCurtain 消费）
    offset: z.number().min(0).max(0.5).optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine(d => d.points || d.wall || (d.walls && d.walls.length > 0), {
    message: 'Must specify points, wall, or walls',
  });

// 包管盒壁龛（2026-12-07）：不是平级 SceneElement，位置/深度/状态全随宿主包管。
// 南北两边各挂一个参照（包管南面 / 花洒冷热水口中点 / 三联动门线），净宽由沿位差派生；
// 宿主是否存在、杆区/开关/门框净空由 resolver + spatial verifier 执法。
// 禁写独立 id/x/z/depth/status。
const PipeBoxNicheEdgeRefSchema = z
  .object({
    host: z.string().min(1),
    edge: z.enum(['south', 'cold_hot_midpoint', 'rail_center', 'door_line']),
    offset: z.number().finite(),
  })
  .strict();

const PipeBoxNicheSchema = z
  .object({
    wall: z.string().min(1),
    wall_side: z.enum(['north', 'south', 'east', 'west']),
    along: z
      .object({
        north: PipeBoxNicheEdgeRefSchema,
        south: PipeBoxNicheEdgeRefSchema,
      })
      .strict(),
    bottom: z.number().finite().nonnegative(),
    height: z.number().finite().positive(),
    layers: z.union([z.literal(1), z.literal(2)]),
    shelf_thickness: z.number().finite().positive().optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((niche) => (niche.layers === 2) === (niche.shelf_thickness !== undefined), {
    message: 'pipe_box niche layers=2 必须声明 shelf_thickness（隔板厚），单层不得声明',
  })
  .refine((niche) => niche.shelf_thickness === undefined || niche.height - niche.shelf_thickness > 0, {
    message: 'pipe_box niche height 必须大于 shelf_thickness',
  });

// 包管（pipe_box）：排水立管的贴砖包管盒。masonry-takeoff 的声明源——
// 盒面贴砖面积进 totalTileSqm（COST-060-08）、条数/板材/砂浆量由
// shared/masonry-takeoff.ts 自本声明派生；人工单价（单管 ¥200/条、双管 ¥300/条）
// 住 config/masonry-labor.yaml extras，见 COST-060-05。
// 完整墙锚盒（当前客卫）在正常视图出实体；无墙锚盒仍只出拆改幽灵体，避免把推断立管位当事实。
// 碰撞：不需要（贴墙角盒，不占通道；见 AGENTS.md「碰撞/相机修改铁律」）。
const PipeBoxSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('pipe_box'),
    room: z.string().min(1),
    /** 引用的排水立管 id（config/plumbing.yaml 的 risers）。 */
    riser: z.string().min(1),
    /** 单管 1 / 双管 2（人工按条计：单管 ¥200/条、双管 ¥300/条）。 */
    pipes: z.union([z.literal(1), z.literal(2)]).default(1),
    /** 盒截面宽（米，沿墙面方向）。 */
    width: z.number().positive(),
    /** 盒截面深（米，出墙方向）。 */
    depth: z.number().positive(),
    /** 贴砖面数：2 = 墙角盒（两面），3 = 平墙盒（正面 + 两侧）。 */
    faces: z.union([z.literal(2), z.literal(3)]),
    /** 盒底标高（米）。厨房盒自台面起：bottom = 台面完成面 0.89。 */
    bottom: z.number().min(0),
    /** 盒顶标高（米）。厨卫铝扣板完成面 2.50。 */
    top: z.number().positive(),
    /** 立管外径（毫米，DN110 = 110）：砂浆填充量 =（盒截面 − 管截面合计）× 高。 */
    pipeDiameterMm: z.number().positive().default(110),
    /** 可选墙锚：三者要么全给要么全不给；包管本体南端沿位 = along_start + width。 */
    wall: z.string().min(1).optional(),
    wall_side: z.enum(['north', 'south', 'east', 'west']).optional(),
    along_start: z.number().finite().nonnegative().optional(),
    /**
     * 可选砌体柱总宽（米，含包管本体）：砌体柱总宽 0.865 = 包管本体 0.41 + 多砌段 0.455，
     * 都是 0.20 深，沿墙从北墙完成面到门线。只在 `along_start + width` 之外再砌时声明；
     * 南端沿位 = along_start + column_width。未声明时贴砖/F5/包含检查回落 width。
     */
    column_width: z.number().finite().positive().optional(),
    /** 可选：本盒柱面是哪个花洒的安装面（plumbing 点位 id）。要求完整墙锚。 */
    shower_mount: z.string().min(1).optional(),
    /** 壁龛子声明：深度取本盒 depth，前脸齐平与状态随本盒。 */
    niche: PipeBoxNicheSchema.optional(),
    /**
     * 贴砖分区（与 wall/sill_region 的 zone 同口径，缺省 'visible'）：
     * 盒面面积进 byZone 的分区键（Codex review 5938395280 minor）。
     */
    zone: z.string().min(1).optional(),
    /**
     * 声明状态：构件状态唯一字段，词汇与 shared/types.ts 的 ComponentStatus 同源
     * （measured / likely / inferred / pending / confirmed / undeclared）。
     * 包管盒现为 inferred = 未量房推断，量房后复核（复核触发见 blocker）。
     */
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    /**
     * 未决声明（决策铁律第 1 条：每个新引入的部件必须说清卡在谁、什么事件解锁、
     * 什么条件下反转）。inferred 盒的量房复核走这里，不只写 note——note 是散文，
     * blocker 才是带 owner/trigger 的结构化声明。必填规则（Codex review 5935989455
     * blocking）：只有 measured/confirmed 的盒可以不带 blocker；pending/undeclared/
     * inferred/likely/缺省 status 一律必填，由下方 refine + pipeBoxBlockerRequired
     * 强制执行——缺了即 parse 失败，不许流进待决视图后再合成 fallback blocker。
     * 采集侧：overlay envelope 元素自本轮进 collectElements()（shared/element-sources.ts），
     * checkBlockers 门禁对 pipe_box 同样生效；pending 载体行也不再合成 blocker
     *（shared/pending-carriers.ts 的 buildPipeBoxPendingRow 缺 blocker 即抛错）。
     */
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((box) => box.top > box.bottom, {
    message: 'pipe_box top 必须高于 bottom',
  })
  .refine((box) => {
    const anchor = [box.wall, box.wall_side, box.along_start];
    return anchor.every((value) => value !== undefined) || anchor.every((value) => value === undefined);
  }, {
    message: 'pipe_box wall/wall_side/along_start 必须同时声明或同时省略',
  })
  .refine((box) => box.column_width === undefined || (box.wall !== undefined && box.wall_side !== undefined && box.along_start !== undefined), {
    message: 'pipe_box column_width 要求宿主包管声明 wall/wall_side/along_start（否则沿位为 NaN，贴砖/F5/包含检查会空掉）',
  })
  .refine((box) => box.column_width === undefined || box.column_width >= box.width, {
    message: 'pipe_box column_width 是砌体柱总宽，必须 ≥ width（包管本体）',
  })
  .refine((box) => box.shower_mount === undefined || (box.wall !== undefined && box.wall_side !== undefined && box.along_start !== undefined), {
    message: 'pipe_box shower_mount 要求宿主包管声明 wall/wall_side/along_start',
  })
  .refine((box) => !box.niche || (box.wall !== undefined && box.wall_side !== undefined && box.along_start !== undefined), {
    message: 'pipe_box niche 要求宿主包管声明 wall/wall_side/along_start',
  })
  .refine((box) => !box.niche || (box.niche.wall === box.wall && box.niche.wall_side === box.wall_side), {
    message: 'pipe_box niche 的墙与墙侧必须与宿主包管一致',
  })
  .refine((box) => !box.niche || [box.niche.along.north, box.niche.along.south].every((edge) => edge.edge !== 'south' || edge.host === box.id), {
    message: 'pipe_box niche edge=south 的宿主必须是包管自身',
  })
  .refine((box) => !box.niche || box.niche.bottom >= NICHE_BOTTOM_MIN, {
    message: `pipe_box niche 底标高必须 ≥${NICHE_BOTTOM_MIN.toFixed(2)}m（壁龛底下限）`,
  })
  .refine((box) => !box.niche || (box.niche.bottom >= box.bottom && box.niche.bottom + box.niche.height <= box.top), {
    message: 'pipe_box niche 底/顶必须落在宿主包管盒的标高范围内',
  })
  .refine((box) => !pipeBoxBlockerRequired(box.status) || box.blocker !== undefined, {
    message:
      'pipe_box status 为 pending/undeclared/inferred/likely 或缺省时必须声明 blocker（卡在谁/何时解锁/何时反转），不许留空后由视图合成',
  });

// 墙面找平/填平层（2026-12-05）：客厅西墙100mm厚度台阶的完成面补层。
// 宿主墙/房间侧/沿墙区间是唯一定位来源；bottom 为底标高，height 为顶标高（不是带高）。
// 这是饰面，不进碰撞墙表；inferred/pending/undeclared 必须带 blocker。
const WallFillSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('wall_fill'),
    wall: z.string().min(1),
    room: z.string().min(1),
    wall_side: z.enum(['north', 'south', 'east', 'west']),
    along: z.tuple([z.number().nonnegative(), z.number().positive()]),
    bottom: z.number().nonnegative(),
    height: z.number().positive(),
    thickness: z.number().positive(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((fill) => fill.height > fill.bottom, {
    message: 'wall_fill height（顶标高）必须高于 bottom',
  })
  .refine((fill) => fill.thickness > 0, {
    message: 'wall_fill thickness 必须 > 0',
  })
  .refine((fill) => {
    const required = fill.status === undefined || ['pending', 'undeclared', 'inferred', 'likely'].includes(fill.status);
    return !required || fill.blocker !== undefined;
  }, {
    message: 'wall_fill status 为 pending/undeclared/inferred/likely 或缺省时必须声明 blocker',
  });

// 表面剥离（2026-12-05）：铲防水 / 铲腻子 / 去漆改贴砖等面积类拆改活。
// 只进拆改检视层（橙色 modify），不渲染、不进碰撞/DXF/算量。墙面必须命名宿主墙
// （top 缺省取各墙自身高度），顶面只认房间、不命名墙；inferred/pending/
// undeclared 必须带 blocker。
const SurfaceStripSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('surface_strip'),
    room: z.string().min(1),
    surface: z.enum(['wall', 'ceiling']),
    walls: z.array(z.string().min(1)).min(1).optional(),
    work: z.enum(['strip_waterproof', 'strip_putty', 'strip_paint_tile']),
    bottom: z.number().nonnegative().optional(),
    top: z.number().positive().optional(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((strip) => strip.surface === 'ceiling' || (strip.walls !== undefined && strip.walls.length > 0), {
    message: 'surface_strip 墙面必须命名宿主墙 walls',
  })
  .refine((strip) => strip.surface === 'wall' || strip.walls === undefined, {
    message: 'surface_strip 顶面不命名墙 walls',
  })
  .refine((strip) => strip.top === undefined || strip.bottom === undefined || strip.top > strip.bottom, {
    message: 'surface_strip top 必须高于 bottom',
  })
  .refine((strip) => {
    const required = strip.status === undefined || ['pending', 'undeclared', 'inferred', 'likely'].includes(strip.status);
    return !required || strip.blocker !== undefined;
  }, {
    message: 'surface_strip status 为 pending/undeclared/inferred/likely 或缺省时必须声明 blocker',
  });

// 待拆门体（2026-12-05）：开发商原始门体。模型里只有新装成品门（door_leaf_*），
// 原始门体无几何声明——层里只出拆除规格、几何进 missing，不编坐标。
const DemoDoorSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('demo_door'),
    door: z.string().min(1),
    room: z.string().min(1).optional(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((item) => {
    const required = item.status === undefined || ['pending', 'undeclared', 'inferred', 'likely'].includes(item.status);
    return !required || item.blocker !== undefined;
  }, {
    message: 'demo_door status 为 pending/undeclared/inferred/likely 或缺省时必须声明 blocker',
  });

// 待拆栏杆（2026-12-05）：带玻璃外墙一圈栏杆中模型未建模的部分。已建模的两处
// railing_run 不拆（2026-12-05 用户定：生活阳台与入户花园栏杆保留），层不染红；
// 其余无几何声明——层里只出拆除规格、几何进 missing。
const DemoRailingSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal('demo_railing'),
    scope: z.string().min(1),
    room: z.string().min(1).optional(),
    status: z.enum(['measured', 'likely', 'inferred', 'pending', 'confirmed', 'undeclared']).optional(),
    blocker: ComponentBlockerSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .refine((item) => {
    const required = item.status === undefined || ['pending', 'undeclared', 'inferred', 'likely'].includes(item.status);
    return !required || item.blocker !== undefined;
  }, {
    message: 'demo_railing status 为 pending/undeclared/inferred/likely 或缺省时必须声明 blocker',
  });

const OverlaySchema = z
  .object({
    version: z.literal(1),
    elements: z
      .array(
        z.discriminatedUnion('type', [
          CurtainRunSchema,
          WallRunSchema,
          SkirtingRegionSchema,
          ShowerScreenSchema,
          SlidingDoorRunSchema,
          PocketDoorRunSchema,
          SinglePocketDoorRunSchema,
          MultiPanelSlidingDoorRunSchema,
          FrostedPrivacySchema,
          FloorRegionSchema,
          BaySillSchema,
          RailingRunSchema,
          CurtainSchema,
          PipeBoxSchema,
          WallFillSchema,
          SurfaceStripSchema,
          DemoDoorSchema,
          DemoRailingSchema,
        ])
      )
      .default([]),
  })
  .strict();

export type OverlayConfig = z.infer<typeof OverlaySchema>;

export function parseOverlay(raw: string): OverlayConfig {
  return OverlaySchema.parse(load(raw) ?? {});
}

// ── S1 搬迁（issue #98 第三阶段）：overlay 声明拆为 envelope 文件后的唯一合并点 ──
// 原 config/layout/overlay.yaml 已删，声明现住：
//   openings.yaml       围护构件 40（curtain_run/railing_run 的 join 接缝语义也住这里；
//                       version 随迁此文件；bay_sill 的 finish.tile[]/paint[] 面层配方
//                       也住这里——S4 把 sill_region/paint_sill_region 下沉为构件特征）
//   floor-zones.yaml    floor_region 6（绝对 points 的唯一聚居地）
//   finish-defaults.yaml 面层派生默认值（S5：skirting 的 height/color 锚点；declaration 已无）
// S4 把 wall_region 18 / paint_region 31 / sill_region 20 / paint_sill_region 8 /
// paint_ceiling_region 8 下沉到 model-geometry 的墙/房间与 openings 的 bay_sill；
// S5 删除 finish-surfaces.yaml 最后的 skirting_region 24 段声明，改由墙特征
// finish.paint_bands[] 派生（shared/skirting-derivation.ts），该文件退场。
// suppress 自 2026-11-07 S3 起不住本处：改判为 config/layout/model-geometry.yaml 墙条目的
// suppressed:{reason,replacement} 属性（原 overlay 顶层 8 条 wall/walls/region 选择器 +
// spatial-validation.yaml 的 overlay_replacements 镜像表随之退场），语义唯一权威实现
// shared/suppression.ts。合并必须恢复原 overlay.yaml 的元素物理顺序：产物按 elements
// 顺序生成（DXF 与已下线的 GLB 同口径），实测乱序即字节变化（2026-11-07 实验把 floor 6 条
// 移位重导出，GLB SHA 由 eba3dbda… 变 47087a67…；GLB 已随 issue #168 下线，此记录保留为
// 顺序敏感性的实测依据）。原序是「bay_sill 组(25) → floor 6 → curtain/shower 等围护(15)
// → 面层配方(109，其中 skirting 24 是唯一产可见网格的一类)」，S4/S5 后只剩派生的 skirting 24
// 还走元素表，接在原面层配方组的末尾位置（可见网格集合不变：24 段逐一对应原声明，
// tests/server/skirting.test.ts 冻结原声明逐字段断言），因此 floor 6 条仍插在 openings 内
// bay_sill 组末尾锚点之后；锚点找不到即抛错，不许静默串序。
export const OVERLAY_SOURCE_FILES = {
  openings: 'config/model/envelope/openings.yaml',
  floorZones: 'config/model/envelope/floor-zones.yaml',
  finishDefaults: 'config/model/envelope/finish-defaults.yaml',
} as const;

/** 墙特征（finish.paint_bands）的住入：skirting 的派生基数。 */
const SKIRTING_PAINT_BANDS_SOURCE = 'config/layout/model-geometry.yaml';
/** 湿区房间表的住入（房间干湿分类唯一源，design-rules.yaml:111 亦指向它）。 */
const WET_ROOM_IDS_SOURCE = 'config/tile-comparison.yaml';

/**
 * skirting 派生的额外依赖（S5）：踢脚带由 model-geometry.yaml 墙特征 finish.paint_bands[]
 * 派生，湿区判定读 config/tile-comparison.yaml 的 wet_room_ids。加载器必须把这两个文件
 * 纳入监听（server/index.ts 的 overlayLoader）——否则改漆面带/湿区表不会刷新派生结果，
 * 服务端继续吐旧踢脚线（config watch 静默失效的老问题，见 config-loader.ts 头注）。
 */
export const SKIRTING_DERIVATION_SOURCE_FILES = [SKIRTING_PAINT_BANDS_SOURCE, WET_ROOM_IDS_SOURCE] as const;

const OVERLAY_ROOT = path.resolve(import.meta.dirname, '..');
const FLOOR_ZONE_INSERT_AFTER = 'bedroom_se_south_waterproof_ledge';

/**
 * 装配 skirting 派生输入并派生（S5）。fail-closed：finish-defaults 的锚点、湿区房间表、
 * 墙特征任一读不动/不合法都抛错——不静默少生成踢脚线，也不 invent 默认高度。
 *
 * `root` 默认仓库根（模块位置推导）；issue #191 起可注入沙箱根——对象粒度指纹的
 * 反证测试要在配置副本上改一个对象，必须让合并文档也从该副本读取。
 */
function loadDerivedSkirtingRegions(root: string): unknown[] {
  const defaultsDoc = load(readFileSync(path.join(root, OVERLAY_SOURCE_FILES.finishDefaults), 'utf8')) as {
    skirting?: { height?: unknown; color?: unknown };
  } | null;
  const wetDoc = load(readFileSync(path.join(root, WET_ROOM_IDS_SOURCE), 'utf8')) as {
    wet_room_ids?: unknown;
  } | null;
  const geometryDoc = load(readFileSync(path.join(root, SKIRTING_PAINT_BANDS_SOURCE), 'utf8')) as {
    walls?: Array<{ id?: string; finish?: { paint_bands?: unknown[] } }>;
  } | null;

  const rawWet = wetDoc?.wet_room_ids;
  if (!Array.isArray(rawWet)) {
    throw new Error(
      'skirting 派生失败：config/tile-comparison.yaml 的 wet_room_ids 缺失或不是数组——'
      + '湿区判定取不到值（房间干湿分类唯一源），不按「全非湿区」放行',
    );
  }
  const wetRoomIds = new Set<string>(rawWet.filter((room): room is string => typeof room === 'string'));

  return deriveSkirtingRegions(
    // 原始 YAML 无类型：收窄由派生器自己的 fail-closed 检查 + 随后 SkirtingRegionSchema
    // 的校验闸共同保证（along 必须是两个有限数且成正区间，否则抛错）。
    (geometryDoc?.walls ?? []) as Parameters<typeof deriveSkirtingRegions>[0],
    {
      height: defaultsDoc?.skirting?.height as number,
      color: defaultsDoc?.skirting?.color as string,
    },
    wetRoomIds,
  );
}

export function loadOverlayDoc(root = OVERLAY_ROOT): { version: unknown; elements: unknown[] } {
  const readDoc = (file: string) =>
    (load(readFileSync(path.join(root, file), 'utf8')) ?? {}) as {
      version?: unknown;
      elements?: unknown[];
    };
  const openings = readDoc(OVERLAY_SOURCE_FILES.openings);
  const floorZones = readDoc(OVERLAY_SOURCE_FILES.floorZones);
  const openingElements = openings.elements ?? [];
  const anchor = openingElements.findIndex(
    (element) => (element as { id?: string })?.id === FLOOR_ZONE_INSERT_AFTER,
  );
  if (anchor < 0) {
    throw new Error(
      `envelope/openings.yaml 找不到锚点元素 ${FLOOR_ZONE_INSERT_AFTER}：floor-zones 的插入位失效，` +
        '合并顺序无法恢复原 overlay.yaml 的元素序（DXF 产物会变）。请同步更新 FLOOR_ZONE_INSERT_AFTER。',
    );
  }
  return {
    version: openings.version,
    elements: [
      ...openingElements.slice(0, anchor + 1),
      ...(floorZones.elements ?? []),
      ...openingElements.slice(anchor + 1),
      // S5：skirting 24 段由 paint_bands 派生，接在原 finish-surfaces 面层配方组的末尾。
      ...loadDerivedSkirtingRegions(root),
    ],
  };
}

export function parseOverlayFiles(): OverlayConfig {
  return OverlaySchema.parse(loadOverlayDoc());
}

/**
 * 砖漆互斥机器规则（2026-11-07 issue #98 第三阶段 S4）。
 *
 * 面层配方下沉前，同一墙脸的「漆面让出砖带」靠 7 处人工手抄 bottom（DEC-2026-10-09-P07：
 * 客卫 5 处 + 主卫 2 处，0.30/0.77/1.10 三档）。下沉后 tile_bands 与 paint_bands 同住一个
 * 墙对象，这条规则可以机器判：**同一 (墙, 房间) 脸上，贴砖带与涂装带沿墙区间相交时，
 * 竖向区间必须不相交**（允许贴面交接：paint.bottom === tile.top）。
 *
 * 为什么是「二维不重叠」而不是单句「paint.bottom ≥ tile 带顶」：客卫开放洗漱区东墙有
 * 「0.30 墙裙砖 / 0.30→0.77 漆 / 0.77→1.10 防溅砖 / 1.10→2.80 漆」四层交替，
 * 单向不等式会被上层砖带判违例——只有二维不重叠才是「一片面只属一种面层」的完整表述。
 *
 * 违反即抛错（fail-closed）：重叠意味着同一片墙既算砖又算漆，预算双计、3D 两层叠加。
 * 调用方是全部装配点（mergeSceneElements / 瓦工算量 / 涂装载入），不是某一处渲染细节。
 */
export function validateWallFinish(
  walls: Array<{ id?: string; finish?: { tile_bands?: WallTileBand[]; paint_bands?: WallPaintBand[] } }>,
): void {
  const EPS = 1e-9;
  for (const wall of walls) {
    const finish = wall.finish;
    if (!finish?.tile_bands?.length || !finish.paint_bands?.length) continue;
    const byFace = new Map<string, { tiles: WallTileBand[]; paints: WallPaintBand[] }>();
    const faceOf = (room: string) => {
      const existing = byFace.get(room);
      if (existing) return existing;
      const created = { tiles: [] as WallTileBand[], paints: [] as WallPaintBand[] };
      byFace.set(room, created);
      return created;
    };
    for (const band of finish.tile_bands) faceOf(band.room).tiles.push(band);
    for (const band of finish.paint_bands) faceOf(band.room).paints.push(band);
    for (const [room, { tiles, paints }] of byFace) {
      for (const tile of tiles) {
        const tileFrom = Math.min(tile.along[0], tile.along[1]);
        const tileTo = Math.max(tile.along[0], tile.along[1]);
        const tileBottom = tile.bottom ?? 0;
        for (const paint of paints) {
          const paintFrom = Math.min(paint.along[0], paint.along[1]);
          const paintTo = Math.max(paint.along[0], paint.along[1]);
          const hOverlap = Math.min(tileTo, paintTo) - Math.max(tileFrom, paintFrom);
          if (hOverlap <= EPS) continue;
          const paintBottom = paint.bottom ?? 0;
          const paintTop = paint.height ?? Number.POSITIVE_INFINITY;
          const paintAbove = paintBottom >= tile.height - EPS;
          const tileAbove = tileBottom >= paintTop - EPS;
          if (paintAbove || tileAbove) continue;
          throw new Error(
            `墙 ${wall.id} 房间 ${room}：贴砖带 ${tile.id}（along [${tileFrom}, ${tileTo}] × [${tileBottom}, ${tile.height}]）`
            + ` 与涂装带 ${paint.id}（along [${paintFrom}, ${paintTo}] × [${paintBottom}, ${paintTop}]）沿墙重叠 ${hOverlap.toFixed(3)}m 且竖向重叠`
            + ` → 同一片墙既贴砖又涂漆（双计）。DEC-2026-10-09-P07 起砖漆互斥改为机器校验：`
            + `让漆带 bottom ≥ 砖带顶，或把砖带移到漆带之上。`,
          );
        }
      }
    }
  }
}

export function mergeSceneElements(
  walls: WallSegment[],
  overlay: OverlayConfig | undefined
): SceneElement[] {
  // Work on copied elements/parts: resolving wall refs adds derived fields and
  // must not mutate the cached parsed overlay between API requests.
  const elements = (overlay?.elements ?? []).map((element) => ({
    ...element,
    ...(element.type === 'curtain_run' && element.parts
      ? { parts: element.parts.map((part) => ({ ...part })) }
      : {}),
  }));

  // 砖漆互斥机器规则（S4）：墙特征面层装载时即校验，违例抛错（见 validateWallFinish）。
  validateWallFinish(walls);

  // suppress 改判（issue #98 S3）：墙条目自带 suppressed 属性，实体盒不渲染；
  // 属性口径与 replacement 校验见 shared/suppression.ts（禁止在这里重写选择器逻辑）。
  const kept: SceneElement[] = [];
  walls.forEach((w, i) => {
    if (!isWallSuppressed(w)) {
      // thickness/line_datum 同路透传（2026-11-29 阶段 1）：场景墙元素必须携带厚度与线别，
      // 否则 3D 墙盒/碰撞 AABB/俯瞰 bounds 的按墙解算（shared/wall-faces.ts）拿不到声明。
      kept.push({ type: 'wall', id: w.id ?? `wall:seg:${i}`, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, ...(w.thickness !== undefined ? { thickness: w.thickness } : {}), ...(w.segments ? { segments: w.segments } : {}), ...(w.openings ? { openings: w.openings } : {}), ...(w.finish ? { finish: w.finish } : {}), ...(w.line_datum ? { line_datum: w.line_datum } : {}), ...(w.structure ? { structure: w.structure, structure_status: w.structure_status } : {}), ...(w.demolish ? { demolish: true } : {}), ...(w.rooms?.length ? { rooms: w.rooms } : {}) });
    }
  });

  // Resolve wall refs in elements (only for types that use wall as id reference)
  const resolvedWalls = walls
    .filter((w): w is WallSegment & { id: string; bayRooms?: string[] } => w.id !== undefined)
    .map(w => ({ id: w.id, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, thickness: w.thickness, segments: w.segments, fromX: w.fromX, fromZ: w.fromZ, fromRadius: w.fromRadius, arcCenterX: w.arcCenterX, arcCenterZ: w.arcCenterZ, rooms: w.rooms, bayRooms: w.bayRooms }));

  const hostThickness = (ids: string[]): number | undefined => {
    const values = ids.map((id) => resolvedWalls.find((wall) => wall.id === id)?.thickness);
    if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) return undefined;
    const declared = values as number[];
    const first = declared[0];
    if (declared.some((value) => Math.abs(value - first) > 1e-9)) {
      throw new Error(`curtain_run 宿主墙厚度不一致：${ids.join('|')} → ${declared.join('|')}；请拆成 parts 逐段声明`);
    }
    return first;
  };

  for (const el of elements) {
    if (el.type === 'curtain_run' || el.type === 'bay_sill' || el.type === 'frosted_privacy' || el.type === 'railing_run' || el.type === 'curtain') {
      const elAny = el as Record<string, unknown>;
      const wallRef = elAny.wall ?? elAny.walls;
      if (wallRef) {
        const ids = wallRef as string | string[];
        elAny.points = resolveWallRef(ids, resolvedWalls);
        if (el.type === 'bay_sill') elAny.wallRefs = resolveBaySillWallRefs(ids, resolvedWalls);
        if (el.type === 'curtain_run') {
          const wallIds = Array.isArray(ids) ? ids : [ids];
          elAny.wallRefs = wallIds;
          // 有 parts 的连续幕墙按段带厚度；无 parts 且宿主同厚时才给整体厚度。
          if (!elAny.parts) {
            const thickness = hostThickness(wallIds);
            if (thickness !== undefined) elAny.thickness = thickness;
          }
        }
      }
      if (el.type === 'curtain_run' && elAny.parts) {
        elAny.parts = (elAny.parts as Array<{ id: string; wall?: string; walls?: string[] }>).map((part) => {
          const partRef = part.wall ?? part.walls;
          const partIds = partRef as string | string[];
          const wallIds = Array.isArray(partIds) ? partIds : [partIds];
          const thickness = hostThickness(wallIds);
          return {
            id: part.id,
            points: resolveWallRef(partIds, resolvedWalls),
            wallRefs: wallIds,
            ...(thickness !== undefined ? { thickness } : {}),
          };
        });
      }
    }
  }

  return [...kept, ...elements] as SceneElement[];
}

type WallRefSegment = { x1: number; z1: number; x2: number; z2: number; kind?: 'line' | 'arc'; arcOwner?: string; radius?: number; cx?: number; cz?: number; arcStart?: { x: number; z: number }; arcEnd?: { x: number; z: number } };
type WallRefInput = { id: string; x1: number; z1: number; x2: number; z2: number; thickness?: number; segments?: WallRefSegment[]; fromX?: number; fromZ?: number; fromRadius?: number; arcCenterX?: number; arcCenterZ?: number; rooms?: string[]; bayRooms?: string[] };

function ownedSegments(wall: WallRefInput): WallRefSegment[] {
  const source = wall.segments !== undefined ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, kind: 'line' as const }];
  return source.filter((segment) => Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1) > 1e-9).map((segment) => ({ ...segment }));
}

function resolveBaySillWallRefs(wallIds: string | string[], walls: WallRefInput[]): BaySillWallReference[] {
  const ids = Array.isArray(wallIds) ? wallIds : [wallIds];
  return ids.map((id): BaySillWallReference => {
    const wall = walls.find(candidate => candidate.id === id);
    if (!wall) throw new Error(`Unknown wall id: ${id}`);
    const source = ownedSegments(wall);
    // 弧段始终保留：圆角墙（如 w_mb_south 的 v_sw 弧）是飘窗随墙转弯的依据；
    // 早前对单墙飘窗丢弧导致环幕飘窗在圆角处断开（西南角缺口）。
    const segments = source.map((segment): BaySillSegment => ({ wallId: id, rooms: wall.bayRooms ?? wall.rooms, ...segment }));
    return { wallId: id, rooms: wall.bayRooms ?? wall.rooms, segments };
  });
}

export function resolveWallRef(
  wallIds: string | string[],
  walls: WallRefInput[],
  includeArcs = true,
): CurtainPoint[] {
  const ids = Array.isArray(wallIds) ? wallIds : [wallIds];
  const pts: CurtainPoint[] = [];
  for (const id of ids) {
    const wall = walls.find(w => w.id === id);
    if (!wall) throw new Error(`Unknown wall id: ${id}`);
    if (!includeArcs && wall.fromRadius && wall.fromX !== undefined && wall.fromZ !== undefined) {
      pts.push({ x: wall.fromX, z: wall.fromZ });
      pts.push({ x: wall.x2, z: wall.z2 });
    } else if (wall.fromRadius && wall.fromX !== undefined && wall.fromZ !== undefined && wall.segments?.some(seg => seg.kind === 'arc')) {
      pts.push({ x: wall.x1, z: wall.z1 });
      pts.push({ x: wall.fromX, z: wall.fromZ, radius: wall.fromRadius, cx: wall.arcCenterX, cz: wall.arcCenterZ });
      const arcSegments = wall.segments.filter(seg => seg.kind === 'arc');
      const arcEnd = arcSegments.at(-1)?.arcEnd;
      if (arcEnd) pts.push({ x: arcEnd.x, z: arcEnd.z });
      pts.push({ x: wall.x2, z: wall.z2 });
    } else if (wall.segments && wall.segments.length > 1) {
      for (const seg of wall.segments) {
        pts.push({ x: seg.x1, z: seg.z1 });
        pts.push({ x: seg.x2, z: seg.z2 });
      }
    } else {
      pts.push({ x: wall.x1, z: wall.z1 });
      pts.push({ x: wall.x2, z: wall.z2 });
    }
  }
  const merged: CurtainPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = pts[i];
    if (Math.abs(prev.x - curr.x) < 0.001 && Math.abs(prev.z - curr.z) < 0.001) {
      if (curr.radius !== undefined && prev.radius === undefined) {
        merged[merged.length - 1] = curr;
      }
      continue;
    }
    merged.push(curr);
  }

  return merged;
}
