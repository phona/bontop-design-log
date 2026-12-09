import { load as parseYaml } from 'js-yaml';
import { z } from 'zod';
import type { CeilingZone, ElectricalPoint, HvacAnchor, HvacTerminal, PlumbingPoint, VrfOutdoorUnit } from './types.js';
import { resolvePointPlacementInWalls, resolvePointHeight, pointPlacementIndex, type PointMountHost, type PointPlacementInput, type PointWall } from './point-placement.js';
import { normalizeCeilingZone } from './ceiling-zone.js';
import { outdoorConnectionPlan } from './hvac-outdoor.js';
import { BLOCKER_KINDS, BLOCKER_OWNERS } from './element-blockers.js';
import type { BlockerKind, BlockerOwner } from './types.js';

export const MepLayerSchema = z.enum([
  'strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant',
  'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue',
]);
export type MepLayer = z.infer<typeof MepLayerSchema>;
export const MepStatusSchema = z.enum(['confirmed', 'inferred', 'pending']);
export type MepStatus = z.infer<typeof MepStatusSchema>;
/** Evidence level for a proposal route. Legacy routes may omit it and default to preliminary. */
export const MepSourceStatusSchema = z.enum([
  'plan_supported', 'design_requirement', 'preliminary', 'proposed', 'inferred', 'pending',
]);
export type MepSourceStatus = z.infer<typeof MepSourceStatusSchema>;
const CoordinateSchema = z.object({
  x: z.number().finite(), z: z.number().finite(), y: z.number().finite().optional(),
  source_status: MepSourceStatusSchema.optional(), construction_status: MepStatusSchema.optional(),
}).strict();
/**
 * via 里的绝对弯点（issue #98 MEP batch 4 修 Codex major）：平面坐标仍为字面值，
 * 高度只取其一——字面 `y`，或 levels 表里的标高层 `level`（解算时取 level.y，
 * 改层即全程跟随）。二者并存即 parse 失败：字面 y 会把此前 vertical_to 升到的
 * 标高游标重置回字面值，改层后只有起升点跟随、其余段留旧高，形成无诊断的 0.10m
 * 高差（refrigerant-trunk 旧 jog (7.05,0.55,y:2.7) 即此例）。from/to 端点仍用
 * CoordinateSchema，不得声明 level。
 */
export const MepViaCoordinateSchema = CoordinateSchema.extend({
  /** 绝对弯点高度取 levels 表里的标高层 id（与 y 二选一）。 */
  level: z.string().min(1).optional(),
}).strict().superRefine((step, ctx) => {
  if (step.level !== undefined && step.y !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '绝对弯点不得同时声明 y 与 level（高度只取其一）', path: ['level'] });
  }
});
const EndpointSchema = z.union([z.string().min(1), CoordinateSchema]);
const DimensionSchema = z.number().finite().positive();
const JunctionPositionSchema = z.object({ x: z.number().finite(), z: z.number().finite(), y: z.number().finite() }).strict();
export const MepJunctionSchema = z.object({
  id: z.string().min(1),
  layer: z.literal('condensate'),
  kind: z.literal('merge'),
  position: JunctionPositionSchema,
  inlet_routes: z.array(z.string().min(1)).min(2),
  outlet_route: z.string().min(1),
  fitting: z.literal('wye'),
  /** Maximum centerline distance from the node allowed inside the physical fitting envelope. */
  fitting_overlap_m: z.number().finite().positive().max(0.1),
  reason: z.string().min(1),
}).strict();
/**
 * 关系型 via 步（issue #98 二阶段 S3 关系步最小集，Stage 1 只建模式、不迁移任何路由）：
 * - `from_face_jog`：面管横移——从 from 端点平面位置横移至竖井轴（平面目标
 *   (shaft.x, from.z)，高度只取已有 from_height，不得声明步内 y、不重复声明）；面管下降拓扑的第一步，
 *   须在 `from_drop` 之前（R-S3 裁定 Option 0：箱底先横移 0.06m 至 x=10.74 再竖降，
 *   不得静默改成在 from.x 竖降）。本步之后 `from_drop` 在当前位置竖降，不返回 from.x。
 * - `from_drop`：从**当前位置**（游标：上一关系步的平面点；首步即 from 端点）竖直落到
 *   竖井高度（平面点 = 游标，y 取竖井高度）；
 * - `shaft_corner`：竖井内拐点 = 过 from 沿 x 的线与过竖井沿 z 的线的垂线交点
 *   (shaft.x, from.z)——shaft.z 不参与拐点求解；
 * - `shaft_run`：沿竖井轴线跑到终点 z（x = shaft.x，z = to.z，y 取竖井高度）——
 *   南行段沿竖井 x 走到插座的 z，末 jog 再折向终点；shaft.z 只参一致性校验，不进拐点。
 * - `slope_run`：沿单轴（`axis` x/z）按 `route.slope` × 行程派生高度的坡度跑——
 *   目标 `to` 为该轴上的数值坐标，或字面 `'to'`（取 to 端点在该轴上的坐标，端点移动
 *   时任意步自动跟随，不仅末步）；起算标高为游标高度（首步即 `route.from_height`），不得声明步内
 *   y、不引用竖井；缺 slope / 缺起算标高 / 字面目标零行程 → 显式失败，不给半条路径。
 *   `to:'to'` 步的零行程是合法落点（端点落在当前轴线上，该腿退化、无行程无标高
 *   变化，仍输出落点——与上一落点重合的零长段，不改点数）；字面目标的零行程仍显式失败。末步为
 *   slope_run 时其落点必须平面重合 to 端点，否则整条 via 失败（终端标高由末步落点
 *   派生，`to_height` 缺省时 to 点 y 即末步 y）。
 * - `axis_jog` / `axis_run`（issue #98 MEP batch 2 强电干线切片；issue #243 统一协议
 *   后 kind 名与字段口径见下）：沿顶层 `axes` 表声明的共享轴线走——`axis_jog` 把游标
 *   正交移上命名轴线（落点为游标在轴向上的正交投影，高度取当前标高游标，不得声明步内
 *   y / shaft / to；已在轴上即零行程失败）；`axis_run` 沿该轴线跑到目标（`to` 为数值
 *   坐标或字面 `'to'`，取 to 端点在跑动轴上的坐标；命名式游标须已在轴线上，否则显式
 *   失败——上游 `axis_jog` 缺失时不静默沿错误线位跑；方向式（axis 'x'/'z'）沿游标当前
 *   线跑，不查表；不得声明步内 y / shaft）。轴线值只在 `axes` 表声明一次，各路由引用
 *   id，改一处即全跟随。轴线可声明可选层高 `y`（batch 3 弱电）：声明时 `axis_jog`
 *   入轴须同层（|游标标高 − y| ≤ 0.005m），不声明 = 平面轴，不做层高校验。
 *   给水批（issue #98 MEP batch 5）引入动机：垫层给水全程平标高（y=0.18/0.35/0.8），
 *   slope_run 须正数坡度、竖井步只能沿竖井 x 跑，都表达不了“平着沿一轴走到某坐标”；
 *   方向式 axis_run 即为此而生。
 * - `run`（issue #98 MEP batch 3 弱电遗留，仅用于既有三维斜段的原样保留——
 *   weak-master 南下段终点 y=2.4；issue #243 统一协议保留本 kind，不再新写）：
 *   方向式平跑（axis 'x'/'z'，不查表），步内 y 为终点标高声明值，缺省取游标高度；
 *   新写平跑一律用 `axis_run`（禁 y）。不得声明 shaft；缺 axis / 缺 to / 零行程
 *   → 显式失败。
 * - `level`（同批，原名 `vertical_jog`；issue #243 统一协议改名，语义不变）：游标平面点
 *   竖向移到显式 y（`y` 必填，为该步自身的声明设计值，须在路由 reason 里写清来源）；
 *   只供户外 2.55→2.70 升位与弱电箱 1.65→0.45 下引这类“标高游标必须跳变”的腿；
 *   不得声明 shaft / axis / to；缺 y / 非有限数 / 零行程 → 显式失败。
 * - `vertical_to`（issue #98 MEP batch 4 冷媒；issue #243 统一协议保留）：游标平面点不动，
 *   高度取 route.from_height / to_height（`height: 'from' / 'to'`）或 levels 表里的标高层
 *   （`level`），二者恰选其一；不得声明步内 y / shaft / axis / to；目标缺失 / 未知标高层 /
 *   零行程 → 显式失败。`level`（字面 y 的步）与 `vertical_to`（符号标高源的步）并存：
 *   前者取字面高度，后者取已声明高度，不得混用。
 * - 绝对弯点（issue #98 MEP batch 4）：平面坐标仍为字面值；高度只取其一——字面 `y`，或
 *   levels 表标高层（`level`，解算时取 level.y，改层即全程跟随；与 `y` 并存即 parse 失败）。
 * 标高层（`levels` 表）与轴线（`axes` 表）与 `shafts` 并列为顶层表：轴是平面概念，不带
 * 标高（强电 2.55 与冷媒 2.60 共用同一条 z=4.6 走廊轴时各取各的高度）；层是高度概念，
 * 只声明 y，一个已声明的恒定高度（如厨房铝扣板段既有合规带高 2.70）。
 * - `axis_corner`：轴向拐点（issue #98 batch 7 风管家族）——每轴独立取 `from` 端点 /
 *   `to` 端点 / 数值字面（如 `(from.x, to.z)`、`(to.x, from.z)`、`(from.x, 行值)`）；
 *   高度只取 `route.via_height` 单点声明，不得声明步内 y、不引用竖井、不走坡度
 *   （axis/to 均禁）；送/回风 via y 是手写中间值（送风 2.66、回风 2.70、bottom 2.62），
 *   无可声明的派生规则（from_height − 固定落差 / to_height + 固定值均不成立），故不
 *   套 from_face_jog（取 from_height 会改几何）也不套 slope_run；缺 via_height /
 *   缺 x/z → 显式失败。落点同时推进平面游标与标高游标，后续 slope_run 从 via_height 起算。
 * 三步共享同一竖井（`shaft` id 必须在顶层 `shafts` 表里）；from 端点与竖井的
 * z 必须一致（|shaft.z − from.z| ≤ 0.005m，解算器内校验——0.02m 的差恰等于
 * ORTHOGONAL_TOLERANCE，lint 拦不住，见 §10.3 R-S3）。
 */
export const MepViaStepSchema = z.object({
  kind: z.enum(['from_face_jog', 'from_drop', 'shaft_corner', 'shaft_run', 'slope_run', 'axis_jog', 'axis_run', 'run', 'vertical_to', 'level', 'axis_corner']),
  shaft: z.string().min(1).optional(),
  /** axis 字段按 kind 重载（issue #243 统一协议）：方向 'x'|'z'（slope_run / 方向式
   *  axis_run / run，沿该轴跑）或顶层 axes 表里的共享轴线 id（axis_jog / 命名式 axis_run）。
   *  每种 kind 的合法取值由下方 superRefine 按 kind 收窄；`axis` 是该字段的唯一名字，
   *  旧 `axis_id` 已退役（声明即 strict 拒绝）。 */
  axis: z.union([z.enum(['x', 'z']), z.string().min(1)]).optional(),
  /** slope_run / axis_run / run：该轴上的目标坐标；字面 'to' = to 端点在该轴上的坐标。 */
  to: z.union([z.number().finite(), z.literal('to')]).optional(),
  /** vertical_to：目标标高取 route.from_height（'from'）或 route.to_height（'to'）。 */
  height: z.enum(['from', 'to']).optional(),
  /** vertical_to：目标标高取 levels 表里的标高层 id（与 height 二选一）。 */
  level: z.string().min(1).optional(),
  /** level：竖向目标标高（必填）；run：终点标高声明值（仅弱电既有斜段遗留，缺省取
   *  游标高度）；其余 kind 禁 y。 */
  /** axis_corner：每轴的取值——字面 'from' / 'to' = 对应端点在该轴上的坐标，数值 = 手写行值。 */
  x: z.union([z.number().finite(), z.literal('from'), z.literal('to')]).optional(),
  z: z.union([z.number().finite(), z.literal('from'), z.literal('to')]).optional(),
  y: z.number().finite().optional(),
}).strict().superRefine((step, ctx) => {
  // height / level 只属于 vertical_to（目标标高源）与绝对弯点（MepViaCoordinateSchema）：
  // 其余 kind 声明即错（目标标高不由本步决定），不得静默忽略。
  if (step.kind !== 'vertical_to' && (step.height !== undefined || step.level !== undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${step.kind} 不得声明 height/level（目标标高不由本步决定）`,
      path: ['height'],
    });
  }
  // from_face_jog 是纯水平横移：高度只取 route.from_height，不得声明步内 y——
  // 否则横移段同时改高，形成可能逃过 MEP lint 的三维斜线（§10.3 R-S3 裁定）。
  if (step.kind === 'from_face_jog' && step.y !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'from_face_jog 不得声明 y：高度只取 route.from_height',
      path: ['y'],
    });
  }
  // axis_corner 是轴向拐点：高度只取 route.via_height 单点声明，不得声明步内 y、
  // 不引用竖井、不走坡度；x/z 缺一不可（缺了轴，拐点无法派生）。
  if (step.kind === 'axis_corner') {
    if (step.y !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 不得声明 y：高度只取 route.via_height',
        path: ['y'],
      });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 不引用竖井，不得声明 shaft',
        path: ['shaft'],
      });
    }
    if (step.axis !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 不走坡度，不得声明 axis',
        path: ['axis'],
      });
    }
    if (step.to !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 不走坡度，不得声明 to',
        path: ['to'],
      });
    }
    if (step.x === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 必须声明 x（\'from\' / \'to\' / 数值）',
        path: ['x'],
      });
    }
    if (step.z === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'axis_corner 必须声明 z（\'from\' / \'to\' / 数值）',
        path: ['z'],
      });
    }
  }
  // slope_run 是纯坡度派生步：高度由 route.slope × 行程算出，不得声明步内 y、不引用竖井；
  // axis / to 缺一不可（缺了目标，落点无法派生）。
  if (step.kind === 'slope_run') {
    if (step.y !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slope_run 不得声明 y：高度由 route.slope × 行程派生',
        path: ['y'],
      });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slope_run 不引用竖井，不得声明 shaft',
        path: ['shaft'],
      });
    }
    if (step.axis !== undefined && step.axis !== 'x' && step.axis !== 'z') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slope_run 的 axis 须为方向（x 或 z），不得引用轴线 id',
        path: ['axis'],
      });
    }
    if (step.axis === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slope_run 必须声明 axis（x 或 z）',
        path: ['axis'],
      });
    }
    if (step.to === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slope_run 必须声明 to（轴向目标坐标或 \'to\'）',
        path: ['to'],
      });
    }
  } else if (step.kind === 'from_face_jog' || step.kind === 'from_drop' || step.kind === 'shaft_corner' || step.kind === 'shaft_run') {
    // 四种竖井步仍须声明 shaft（原 schema 必填，改可选后由本分支接住）。
    if (step.shaft === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${step.kind} 必须声明 shaft`,
        path: ['shaft'],
      });
    }
    // 四种竖井步都不引用轴线表：axis 为全步型共用可选字段，带它会被静默忽略
    // （Codex major——竖井步的轴线关系不存在，声明即错，不是未生效的提示）。
    if (step.axis !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${step.kind} 不引用轴线表，不得声明 axis`,
        path: ['axis'],
      });
    }
  } else if (step.kind === 'axis_jog') {
    if (step.axis === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_jog 必须声明 axis（顶层 axes 表里的共享轴线 id）', path: ['axis'] });
    } else if (step.axis === 'x' || step.axis === 'z') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_jog 的 axis 须为轴线 id，不得为方向（x 或 z）', path: ['axis'] });
    }
    if (step.y !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_jog 不得声明 y：高度取当前标高游标', path: ['y'] });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_jog 不引用竖井，不得声明 shaft', path: ['shaft'] });
    }
    if (step.to !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_jog 不声明 to：落点为游标在轴向上的正交投影', path: ['to'] });
    }
  } else if (step.kind === 'axis_run') {
    // 方向式（axis 'x'|'z'，沿游标当前线跑）与命名式（axis 为 axes 表 id，沿另一维跑）
    // 两种写法共用本 kind；to 必填，y / shaft 一律禁。
    if (step.axis === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_run 必须声明 axis（方向 x/z，或顶层 axes 表里的共享轴线 id）', path: ['axis'] });
    }
    if (step.to === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_run 必须声明 to（轴向目标坐标或 \'to\'）', path: ['to'] });
    }
    if (step.y !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_run 不得声明 y：高度取当前标高游标', path: ['y'] });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'axis_run 不引用竖井，不得声明 shaft', path: ['shaft'] });
    }
  } else if (step.kind === 'run') {
    // 仅用于既有三维斜段的原样保留（weak-master 南下段终点 y=2.4）：方向式平跑，
    // 步内 y 为该步自身的终点标高声明值，缺省取游标高度；新写平跑一律用 axis_run
    // （禁 y）。axis 须为方向，不查表；shaft 禁。
    if (step.axis === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'run 必须声明 axis（x 或 z）', path: ['axis'] });
    } else if (step.axis !== 'x' && step.axis !== 'z') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'run 的 axis 须为方向（x 或 z），不得引用轴线 id', path: ['axis'] });
    }
    if (step.to === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'run 必须声明 to（轴向目标坐标或 \'to\'）', path: ['to'] });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'run 不引用竖井，不得声明 shaft', path: ['shaft'] });
    }
  } else if (step.kind === 'level') {
    if (step.y === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'level 必须声明 y（竖向目标标高）', path: ['y'] });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'level 不引用竖井，不得声明 shaft', path: ['shaft'] });
    }
    if (step.axis !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'level 不声明 axis：平面点不动，只改标高', path: ['axis'] });
    }
    if (step.to !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'level 不声明 to：平面点不动，只改标高', path: ['to'] });
    }
  } else if (step.kind === 'vertical_to') {
    // vertical_to 是竖直升/落：游标平面点不动，高度取 route.from_height / to_height
    //（height: 'from' / 'to'）或 levels 表里的标高层（level），二者恰选其一，不得声明步内 y。
    if (step.y !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'vertical_to 不得声明 y：高度取 route.from_height/to_height 或已声明的标高层', path: ['y'] });
    }
    if (step.shaft !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'vertical_to 不引用竖井，不得声明 shaft', path: ['shaft'] });
    }
    if (step.axis !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'vertical_to 不得声明 axis（竖直步不沿平面轴跑）', path: ['axis'] });
    }
    if (step.to !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'vertical_to 不得声明 to（目标标高由 height/level 决定）', path: ['to'] });
    }
    if ((step.height === undefined) === (step.level === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'vertical_to 必须声明 height（from/to）或 level（标高层 id）二者之一', path: ['height'] });
    }
  }
  // x/z 轴向取值只属于 axis_corner：其他步型声明 x/z 是未被消费的静默事实。
  if (step.kind !== 'axis_corner' && (step.x !== undefined || step.z !== undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '只有 axis_corner 步可声明 x/z',
      path: ['x'],
    });
  }
});
export type MepViaStep = z.infer<typeof MepViaStepSchema>;
export type MepVia = z.infer<typeof MepViaCoordinateSchema> | MepViaStep;

/** 共享轴线（关系型 via 的引用目标，与 shafts 并列的顶层表，issue #98 MEP batch 2 强电 /
 *  batch 3 弱电；issue #243 统一协议：`at` 改名 `value`，`y` 为可选层高——声明时
 *  axis_jog 入轴须同层（|游标标高 − y| ≤ 0.005m），不声明 = 平面轴，不做层高校验。 */
/** 一条轴线只声明一次值，各路由引用 id——改一处即全跟随。`reason` 写清该值的来源。 */
export const MepAxisSchema = z.object({
  id: z.string().min(1),
  axis: z.enum(['x', 'z']),
  value: z.number().finite(),
  /** 可选层高（batch 3 弱电）：声明时 axis_jog 入轴须同层；不声明 = 平面轴。 */
  y: z.number().finite().optional(),
  reason: z.string().min(1).optional(),
}).strict();
export type MepAxis = z.infer<typeof MepAxisSchema>;

/** 竖井（关系型 via 的引用目标，与 junctions 并列的顶层表）。 */
export const MepShaftSchema = z.object({
  id: z.string().min(1),
  x: z.number().finite(),
  z: z.number().finite(),
  y: z.number().finite(),
}).strict();
export type MepShaft = z.infer<typeof MepShaftSchema>;

/**
 * 标高层（vertical_to / 绝对弯点的引用目标，与 shafts / axes 并列的顶层表，issue #98
 * MEP batch 4 冷媒）：一个已声明的恒定高度（如厨房铝扣板段既有合规带高 2.70）。
 * reason 须写清来源与共用家族。
 */
export const MepLevelSchema = z.object({
  id: z.string().min(1),
  y: z.number().finite(),
  reason: z.string().min(1).optional(),
}).strict();
export type MepLevel = z.infer<typeof MepLevelSchema>;
/** via 步是纯坐标（绝对弯点）还是关系步。带 kind 的步一律是关系步——
 * 即使 x/z 双为数值（如 axis_corner 的行值步），也不得误判为绝对坐标
 * （否则求解器会把它当绝对点透传、丢掉 via_height 高度，见 batch 7 回归测试）。 */
export function isMepViaCoordinate(step: MepVia): step is { x: number; z: number; y?: number; level?: string; source_status?: MepSourceStatus; construction_status?: MepStatus } {
  return typeof (step as { kind?: unknown }).kind !== 'string'
    && typeof (step as { x?: unknown }).x === 'number' && typeof (step as { z?: unknown }).z === 'number';
}

/** 管线支撑站：segment 为 resolveMepRoute 输出折线的 0-based 段号，at_m 为沿该段距离。
 *  pipe_stand 用于设备平台/开放区独立支架； refrigerant 层必须声明减振与护套，避免把
 *  “声明支撑”做成裸放消音通道。 */
export const MepRouteSupportSchema = z.object({
  segment: z.number().int().nonnegative(),
  at_m: z.number().finite().nonnegative(),
  kind: z.enum(['pipe_stand', 'wall_clamp', 'ceiling_hanger', 'cabinet_clamp']),
  vibration_isolated: z.boolean().optional(),
  protective_sleeve: z.boolean().optional(),
  note: z.string().min(1),
}).strict();
export type MepRouteSupport = z.infer<typeof MepRouteSupportSchema>;

/** MEP 孔位登记沿用全仓 blocker 枚举，但不在浏览器 schema 引入 project-render-facts 的 Node 依赖。 */
const MepAlterationBlockerSchema = z.object({
  kind: z.custom<BlockerKind>((value) => typeof value === 'string' && BLOCKER_KINDS.includes(value as BlockerKind)),
  owner: z.array(z.custom<BlockerOwner>((value) => typeof value === 'string' && BLOCKER_OWNERS.includes(value as BlockerOwner))).min(1),
  trigger: z.string().trim().min(1),
  reverses_if: z.string().trim().min(1),
  rationale: z.string().trim().min(1),
}).strict();

/**
 * 实体穿墙孔/拆改孔的唯一登记。平面位置由 route_id 的路线与 wall 的唯一交点派生，
 * 不在这里重复写 x/z；hole_diameter 是墙体开孔直径，不是管线外径。
 */
export const MepAlterationPenetrationSchema = z.object({
  id: z.string().min(1),
  route_id: z.string().min(1),
  wall: z.string().min(1),
  height: z.number().finite(),
  hole_diameter: DimensionSchema,
  service: z.enum(['flue', 'gas', 'water_hot', 'water_mixed', 'water_return']),
  label: z.string().min(1),
  status: MepStatusSchema,
  source_status: MepSourceStatusSchema.default('proposed'),
  construction_status: MepStatusSchema.default('pending'),
  serves_routes: z.array(z.string().min(1)).default([]),
  seal: z.string().min(1),
  repair: z.string().min(1),
  blocker: MepAlterationBlockerSchema.optional(),
  note: z.string().min(1),
}).strict().superRefine((hole, ctx) => {
  if (hole.status === 'pending' && !hole.blocker) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `MEP alteration penetration ${hole.id} status=pending 必须声明 blocker`, path: ['blocker'] });
  }
});
export type MepAlterationPenetration = z.infer<typeof MepAlterationPenetrationSchema>;

export const MepRouteSchema = z.object({
  id: z.string().min(1), layer: MepLayerSchema, status: MepStatusSchema,
  source_status: MepSourceStatusSchema.default('preliminary'),
  construction_status: MepStatusSchema.default('pending'),
  method: z.string().min(1).optional(),
  route_kind: z.enum(['physical', 'requirement', 'candidate']).optional(),
  // DEC-2026-10-17-R16 legacy 共槽声明：列出共享干管段 route id；重叠仍以 warning 显形。
  // condensate 合流必须使用下方 junctions 的节点、入口、出口与局部接头包络，不靠此 route-id 声明放行。
  shared_trunk_with: z.array(z.string().min(1)).optional(),
  // DEC-2026-10-17-R17 台体穿越声明：端点/目标位于 bay_sill 覆盖区内时，管线以套管形式
  // 穿越建模实心台体（模型无台体开洞概念）。列出穿越的 bay_sill id，lint 跳过该对碰撞。
  sill_crossings: z.array(z.string().min(1)).optional(),
  /** 路线在设计包络内穿行的家具实体（如烟管在装饰罩/烟道井内）；lint 显式降为 warning 并保留可复核声明，不关闭碰撞规则。 */
  furniture_crossings: z.array(z.string().min(1)).optional(),
  /** 未决对象声明；pending 路线由 element-state/档案侧核四字段完整性。 */
  blocker: z.object({
    kind: z.enum(['site_measurement', 'pending_selection', 'pending_vendor_drawing', 'pending_adjudication', 'unclosed_conflict']),
    owner: z.array(z.enum(['业主', '设计', '量房', '厂家', '商家', '电工', '柜商', '运营商', '物业', '燃气公司', '经销商'])).min(1),
    trigger: z.string().min(1), reverses_if: z.string().min(1), rationale: z.string().min(1),
  }).strict().optional(),
  // 显式支撑站：把开放平台/墙面的管卡、支架纳入模型，lint 按真实站位打断无依托连续段。
  supports: z.array(MepRouteSupportSchema).optional(),
  flow_direction: z.string().min(1).optional(), slope: z.number().finite().optional(), penetration: z.unknown().optional(),
  served_indoor: z.string().min(1).optional(),
  diameter: DimensionSchema.optional(), width: DimensionSchema.optional(), depth: DimensionSchema.optional(), height: DimensionSchema.optional(),
  /** 实际配管规格文本；声明后 DXF/展示优先于 diameter（diameter 可继续作协调包络）。 */
  spec: z.string().min(1).optional(),
  insulation_thickness: z.number().finite().nonnegative().optional(),
  insulation_status: z.enum(['assumed', 'confirmed']).optional(),
  from_height: z.number().finite().optional(), to_height: z.number().finite().optional(),
  /** axis_corner 步的高度单点声明（batch 7 风管家族）：含 axis_corner 步的路由必填，
   * 不含的路由禁填——未被消费的高度声明是静默事实（见下方 superRefine）。 */
  via_height: z.number().finite().optional(),
  from: EndpointSchema, to: EndpointSchema, via: z.array(z.union([MepViaCoordinateSchema, MepViaStepSchema])).default([]),
  label: z.string().min(1).optional(), reason: z.string().min(1).optional(),
}).strict().superRefine((route, ctx) => {
  for (const [index, support] of (route.supports ?? []).entries()) {
    if (support.kind === 'pipe_stand' && route.layer === 'refrigerant'
      && (!support.vibration_isolated || !support.protective_sleeve)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `MEP route ${route.id} 的 refrigerant pipe_stand 必须声明 vibration_isolated 与 protective_sleeve`,
        path: ['supports', index],
      });
    }
  }
  const hasAxisCorner = route.via.some((step) => !isMepViaCoordinate(step) && step.kind === 'axis_corner');
  if (hasAxisCorner && route.via_height === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `MEP route ${route.id} 含 axis_corner 步，必须声明 via_height（高度只取 route.via_height 单点声明）`,
      path: ['via_height'],
    });
  }
  if (!hasAxisCorner && route.via_height !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `MEP route ${route.id} 未含 axis_corner 步，不得声明 via_height（未被消费的高度声明是静默事实）`,
      path: ['via_height'],
    });
  }
});
export const MepCoordinationSchema = z.object({
  version: z.string(), status: z.string(), note: z.string().optional(),
  // Zod 4 enum-key records are exhaustive: every route layer needs render metadata,
  // so a missing layer fails at load time instead of crashing the renderer later.
  layers: z.record(MepLayerSchema, z.object({ label: z.string(), color: z.string(), height: z.number().finite() }).strict()),
  routes: z.array(MepRouteSchema),
  alteration_penetrations: z.array(MepAlterationPenetrationSchema).default([]),
  junctions: z.array(MepJunctionSchema).default([]),
  shafts: z.array(MepShaftSchema).default([]),
  axes: z.array(MepAxisSchema).default([]),
  levels: z.array(MepLevelSchema).default([]),
}).strict();
export type MepRoute = z.infer<typeof MepRouteSchema>;
export type MepJunction = z.infer<typeof MepJunctionSchema>;
export type MepCoordination = z.infer<typeof MepCoordinationSchema>;

export interface MepEndpointSources {
  electrical: ElectricalPoint[];
  plumbing: PlumbingPoint[];
  ceiling: CeilingZone[];
  hvacAnchors: HvacAnchor[];
  hvacTerminals: HvacTerminal[];
  outdoor: VrfOutdoorUnit[];
  /**
   * 点位宿主墙索引（id → 折线段 + line_datum，issue #98 第四阶段 S1）：electrical/plumbing
   * 点位的路线端点改调 shared/point-placement.ts 单一解算，不再直读声明 x/z。缺省 = 调用方
   * 没有墙上下文（少数 takeoff 脚本），此时回落声明坐标——断言模式下两者相等
   * （解析结果 == x/z，容差 0.005m），但墙上下文的调用方必须传，否则 3D/DXF/MEP 会分叉。
   */
  pointWalls?: ReadonlyMap<string, PointWall>;
  /**
   * mount 挂载点位的家具宿主索引（issue #98 第四阶段 S2）：mount 点位（起夜灯）的路线端点
   * 由宿主脸解出（宿主移动自动跟随）。缺省 = 调用方没有家具上下文，此时与 pointWalls 同规
   * 回落声明坐标（断言模式下相等）；有家具上下文的调用方必须传。
   */
  mountHosts?: ReadonlyMap<string, PointMountHost>;
  /** 湿区给排水世界标高（台阶顶面 + 声明 height）；生产 MEP 路径必须与 3D 同源。 */
  plumbingHeights?: ReadonlyMap<string, number>;
}

export interface MepRouteSemanticMetadata {
  physicalRoute: boolean;
  routeKind?: 'physical' | 'requirement' | 'candidate';
  warning?: string;
  pendingReview?: boolean;
}

export interface ResolvedMepRoute {
  route: MepRoute;
  from?: { x: number; z: number; y?: number };
  to?: { x: number; z: number; y?: number };
  /**
   * 已解全路径点（issue #98 二阶段 S1 统一出口）：[from, ...viaPoints, to]，
   * 端点标高取 from_height/to_height（无声明时取端点 y）。未解出时为 []——
   * 不给半条路径（fail-closed，消费方不得用半条路径算长度/画折线）。
   */
  points: Array<{ x: number; y?: number; z: number }>;
  /** 已解 via 点（只含 via 步，不含端点）；via 未解出时为 []。 */
  viaPoints: Array<{ x: number; y?: number; z: number }>;
  unresolved: Array<'from' | 'to' | 'via'>;
  /** 未解原因（逐条，与 unresolved 对应）；全解出时为 []。 */
  diagnostics: string[];
  metadata: MepRouteSemanticMetadata;
}

export interface MepRouteResolutionReport {
  total: number;
  resolved: number;
  unresolved: number;
  /** 全部路由的诊断汇总（逐条，与各路由 diagnostics 同源）。 */
  diagnostics: string[];
  routes: ResolvedMepRoute[];
}

export function parseMepCoordination(raw: string): MepCoordination {
  return MepCoordinationSchema.parse(parseYaml(raw));
}

function samePlanPoint(a?: { x: number; z: number }, b?: { x: number; z: number }): boolean {
  return Boolean(a && b && a.x === b.x && a.z === b.z);
}

/**
 * 已解路由的纯投影：返回统一出口的 points（不再重算）。统一出口自身不调本函数。
 */
export function mepRoutePoints(resolved: ResolvedMepRoute): Array<{ x: number; y?: number; z: number }>;
/**
 * 兼容壳（issue #98 二阶段 S1）：只接受纯绝对 via。关系型 via 必须走统一出口
 * resolveMepRoutes / resolveMepRoute（带完整上下文：端点源 + junctions + shafts +
 * axes + levels）；关系步传进来即当场抛，不静默接受；本函数亦不调统一出口（新旧接口不互递归）。
 */
export function mepRoutePoints(route: MepRoute, from?: { x: number; z: number; y?: number }, to?: { x: number; z: number; y?: number }): Array<{ x: number; y?: number; z: number }>;
export function mepRoutePoints(
  routeOrResolved: MepRoute | ResolvedMepRoute,
  from?: { x: number; z: number; y?: number },
  to?: { x: number; z: number; y?: number },
): Array<{ x: number; y?: number; z: number }> {
  if ('points' in routeOrResolved && 'viaPoints' in routeOrResolved) return routeOrResolved.points;
  const route = routeOrResolved;
  if (route.via.some((step) => !isMepViaCoordinate(step))) {
    throw new Error(`mepRoutePoints 是纯绝对 via 兼容壳：路由 ${route.id} 含关系型 via 步，须走 resolveMepRoutes / resolveMepRoute 统一出口`);
  }
  // 带 level 的绝对弯点同样拒收（2026-11-15 修 Codex blocking）：本壳无 levels 表可解，
  // 弯点会丢高度、消费方 yOf 静默回退层高；level 须走统一出口解算。
  if (route.via.some((step) => isMepViaCoordinate(step) && typeof (step as { level?: unknown }).level === 'string')) {
    throw new Error(`mepRoutePoints 是纯绝对 via 兼容壳：路由 ${route.id} 的绝对弯点含 level，须走 resolveMepRoutes / resolveMepRoute 统一出口解算标高`);
  }
  return [
    ...(from ? [{ ...from, y: route.from_height ?? from.y }] : []),
    ...route.via.filter(isMepViaCoordinate),
    ...(to ? [{ ...to, y: route.to_height ?? to.y }] : []),
  ];
}

export type MepRouteSupportPoint = MepRouteSupport & { x: number; z: number; y: number };

/** 把声明在 route 段上的支撑站投影到统一折线；段号/越界/缺标高一律 fail-closed。 */
export function mepRouteSupportPoints(route: MepRoute, points: Array<{ x: number; y?: number; z: number }>): MepRouteSupportPoint[] {
  return (route.supports ?? []).map((support) => {
    const a = points[support.segment];
    const b = points[support.segment + 1];
    if (!a || !b) {
      throw new Error(`MEP route ${route.id} support segment ${support.segment} 越界（折线仅 ${Math.max(0, points.length - 1)} 段）`);
    }
    if (a.y === undefined || b.y === undefined) {
      throw new Error(`MEP route ${route.id} support segment ${support.segment} 缺端点标高，不能投影支撑站`);
    }
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (length < 1e-9) throw new Error(`MEP route ${route.id} support segment ${support.segment} 长度为 0`);
    if (support.at_m > length + 1e-6) {
      throw new Error(`MEP route ${route.id} support at_m=${support.at_m} 超出 segment ${support.segment} 长度 ${length}`);
    }
    const t = support.at_m / length;
    return {
      ...support,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
  });
}

export function isMepPhysicalRoute(route: MepRoute, points: Array<{ x: number; y?: number; z: number }>): boolean {
  if (route.route_kind === 'requirement' || route.route_kind === 'candidate') return false;
  if (route.source_status === 'design_requirement') return false;
  if (route.route_kind !== 'physical' && points.length >= 2 && samePlanPoint(points[0], points[points.length - 1])) return false;
  const hasPlanMovement = points.some((point, index) => index > 0 && (point.x !== points[index - 1].x || point.z !== points[index - 1].z));
  if (hasPlanMovement) return true;
  // 纯竖直段（首末平面点重合，仅高度不同）：同墙不同安装高度的点位（如电视墙 0.30/1.70/2.00m）
  // 是真实管段。只有**显式声明 route_kind: physical** 才算物理路由——由声明者断言"这是真实管段"，
  // 不由算法猜；零长度（连高度都相同）仍不算。
  return route.route_kind === 'physical'
    && points.some((point, index) => index > 0 && (point.y ?? 0) !== (points[index - 1].y ?? 0));
}

function routeMetadata(route: MepRoute, points: Array<{ x: number; y?: number; z: number }>): MepRouteSemanticMetadata {
  const isGravityDrain = (route.layer === 'condensate' || route.layer === 'drainage') && route.method?.includes('gravity');
  const warning = isGravityDrain
    ? (route.layer === 'condensate' ? '重力冷凝水候选路线：坡度、存水弯、立管接点和检修条件待确认；非施工依据。' : '重力排水候选路线：坡度、立管接点和检修条件待确认；非施工依据。')
    : undefined;
  const routeKind = route.route_kind ?? (route.source_status === 'design_requirement' ? 'requirement' : undefined);
  return {
    physicalRoute: isMepPhysicalRoute(route, points),
    routeKind,
    warning,
    pendingReview: isGravityDrain || route.construction_status === 'pending',
  };
}

/** 竖井 z 与 from 端点 z 的一致性容差（m）：0.02m 的差恰等于 ORTHOGONAL_TOLERANCE，lint 拦不住，故校验须在解算器里（§10.3 R-S3）。 */
const VIA_SHAFT_CONSISTENCY_TOLERANCE = 0.005;

/** axis_jog 入轴层高校验容差（m）：轴线声明 y 时，游标标高与轴线层高差超过
 *  0.005m 即显式失败（issue #98 MEP batch 3 弱电；issue #243 统一协议保留）。 */
const VIA_AXIS_HEIGHT_TOLERANCE = 0.005;

/**
 * 解算关系型 via 步（issue #98 二阶段 S3 关系步最小集）：
 * from_face_jog → (shaft.x, from.z)，高度取已有 from_height；from_drop → 游标平面点
 * （上一关系步的落点，首步即 from 端点），y 取竖井高度；shaft_corner → (shaft.x, from.z)
 * （垂线交点）；shaft_run → (shaft.x, to.z)（沿竖井 x 走到终点 z，末 jog 再折向终点）；
 * y 一律取步内声明或竖井高度（from_face_jog 例外：高度只取 route.from_height，
 * 不得声明步内 y；from_height 缺失或无效时显式失败）。
 * slope_run → 沿单轴按 route.slope × 行程派生高度（游标高度 − slope × |Δplan|，游标
 * 高度首步为 route.from_height）；目标 to 为数值或字面 'to'（to 端点在该轴上的坐标，
 * 任意步自动跟随）；不得声明步内 y、不引用竖井；缺 slope / 缺起算标高 / 字面目标
 * 零行程 → 显式失败。to:'to' 步的零行程是合法落点（仍输出落点，与上一落点重合
 * 的零长段，不改点数）。末步为
 * slope_run 时落点必须平面重合 to 端点，否则整条 via 失败（终端标高由末步落点派生）。
 * axis_jog → 游标正交移上命名轴线（落点为游标在轴向上的正交投影，高度取当前标高
 * 游标；轴线未知 / 缺起算标高 / 已在轴上（零行程）→ 显式失败）；axis_run → 方向式
 * 沿游标当前线（axis x/z）跑到目标，或命名式沿命名轴线跑到目标（数值或字面 'to'，
 * 取 to 端点在跑动轴上的坐标；命名式游标须已在轴线上，否则显式失败——上游 axis_jog
 * 缺失时不静默沿错误线位跑；轴线未知 / 缺 to / 缺起算标高 / 零行程 → 显式失败）；
 * run → 方向式平跑（axis x/z），步内 y 为终点标高声明值（仅 weak-master 既有
 * 三维斜段遗留，缺省取游标高度；新写平跑用 axis_run）；缺 axis / 缺 to / 零行程
 * → 显式失败。轴线声明 y 时 axis_jog 入轴须同层（差 > 0.005m 显式失败）。
 * vertical_to → 游标平面点不动，高度取 route.from_height / to_height（height:
 * 'from' / 'to'）或 levels 表标高层（level），二者恰选其一；目标缺失 / 未知标高层 /
 * 零行程 → 显式失败。目标高度不由游标派生，游标未知时仍可落点。
 * level → 游标平面点竖向移到显式 y（缺 y / 非有限数 / 缺起算标高 / 零行程 → 显式
 * 失败）。axis_jog / axis_run 一律不得声明步内 y（level 的 y 是本步的竖向目标，
 * run 的 y 是既有斜段终点标高遗留——schema 与本入口双重 fail-closed），不得引用
 * 竖井；任一步失败即整条 via 失败（fail-closed，不给半条路径）。
 * 绝对坐标步原样透传；可声明 level 取 levels 表标高层高度（解算时取 level.y，改层
 * 即全程跟随，与字面 y 二选一）；缺 y 且缺 level 的绝对步清除标高游标——后续 slope_run 不得沿用旧标高
 * axis_corner → 每轴独立取 from / to / 数值字面，高度只取 route.via_height 单点声明；
 * 不得声明步内 y、不引用竖井；缺 via_height / 缺 x/z → 显式失败。落点同时推进平面
 * 游标与标高游标（后续 slope_run 从 via_height 起算）。
 * 绝对坐标步原样透传；缺 y 的绝对步清除标高游标——后续 slope_run 不得沿用旧标高
 * （否则与下游层高回退形成虚构上坡，PR #233 二审 blocking），而以「缺少有效起算
 * 标高」显式失败；带 y 的绝对步照旧同步推进游标。任一步失败即整条 via 失败
 * （fail-closed，不给半条路径）。
 * 本函数也是 facts-lint 吊顶净空等只持端点记录的消费方复用同一求解器的出口——
 * 不得另写第二套步语义。
 */
export function resolveMepViaSteps(
  route: MepRoute,
  from: { x: number; z: number; y?: number },
  to: { x: number; z: number; y?: number },
  shafts: MepShaft[],
  axes: MepAxis[] = [],
  levels: MepLevel[] = [],
): { points: Array<{ x: number; y?: number; z: number }>; diagnostic?: string } {
  const points: Array<{ x: number; y?: number; z: number }> = [];
  // 当前平面游标：from_drop 在上一关系步的落点竖降，不返回 from.x。
  let cursor = { x: from.x, z: from.z };
  // 当前标高游标：slope_run 的起算标高（首步为 route.from_height；绝对步/竖井步
  // 落点带 y 时同步推进，坡度跑始终从上一落点的真实高度起算；绝对步缺 y 时清零——
  // 该点下游按层高回退，沿用旧游标会使后续坡度步从旧标高起算、与回退值形成虚构
  // 上坡（PR #233 二审 blocking：2.70 起算、1% 坡，1m 行程后 2.69，而前一点回退
  // 2.65，实成 40mm 上坡）；清零后后续 slope_run 以「缺少有效起算标高」显式失败）。
  let cursorY: number | undefined = typeof route.from_height === 'number' && Number.isFinite(route.from_height)
    ? route.from_height
    : undefined;
  for (const step of route.via) {
    if (isMepViaCoordinate(step)) {
      // 绝对弯点：平面坐标照旧字面；高度只取其一——字面 y，或 levels 表标高层
      // （level，解算时取 level.y，改层即跟随；与 y 并存、未知标高层 → 显式失败）。
      // 无 y 且无 level 时不推进标高游标——它没有真实高度可继承；带 y 或 level 时照旧同步。
      let stepY = step.y;
      if (step.level !== undefined) {
        if (step.y !== undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 绝对步不得同时声明 y 与 level（高度只取其一）` };
        }
        const level = levels.find((item) => item.id === step.level);
        if (!level) {
          return { points: [], diagnostic: `MEP route ${route.id} via 绝对步引用未知标高层 "${step.level}"（levels 表里没有该 id）` };
        }
        stepY = level.y;
      }
      points.push({ x: step.x, z: step.z, ...(stepY !== undefined ? { y: stepY } : {}) });
      cursor = { x: step.x, z: step.z };
      cursorY = stepY;
      continue;
    }
    if (step.kind === 'slope_run') {
      // 坡度跑：高度只由 route.slope × 行程派生，不得声明步内 y（schema 与本入口双重
      // fail-closed，与 from_face_jog 同口径）；缺 slope / 缺起算标高 / 字面目标零行程 →
      // 显式失败，不输出不完整几何。to: 'to' 取 to 端点在该轴上的坐标（端点移动时
      // 任意步自动跟随，不仅末步）。
      if (step.y !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 不得声明 y（高度由 route.slope × 行程派生）` };
      }
      if (step.axis !== undefined && step.axis !== 'x' && step.axis !== 'z') {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 的 axis 须为方向（x 或 z），不得引用轴线 id` };
      }
      if (typeof route.slope !== 'number' || !Number.isFinite(route.slope) || route.slope <= 0) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 缺少有效 slope（须声明正数坡度）` };
      }
      if (cursorY === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 缺少有效起算标高（route.from_height 或此前步骤的 y）` };
      }
      if (step.axis === undefined || step.to === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 缺少 axis/to（须声明沿哪轴跑到哪）` };
      }
      const target = step.to === 'to' ? to[step.axis] : step.to;
      const run = Math.abs(target - cursor[step.axis]);
      if (run < 1e-9) {
        // 零行程落点规则（issue #98 MEP batch 6，PR #234 major 根治，二审修正）：
        // to:'to' 步的目标即 to 端点——端点恰好落在当前轴线上时该腿退化为零行程，
        // 无行程、无标高变化，仍输出落点（与上一落点重合的零长段），不得跳过。
        // 跳过会断两条下游不变量：① derivedSlopeRunToHeight 取末点 y，全跳过时
        // viaPoints 为空、终端标高静默回退到 to.y（2.7→0.02 的虚构 2.68m 竖段，
        // 二审 blocking）；② mep-takeoff 的 pipe_route_segments 按下标分段，跳过
        // 一步即点数 −1、to_index 越界、整条路由掉出算量（二审 major）。
        // 零长段下游均已容忍：正交检查要求 dx/dz 双超公差才报；closestSegmentDistance3d
        // 有 aa/cc < 1e-12 退化分支；gravitySlopeDeficits 与 wall-drain 汇总均
        // `run < 1e-6 continue`；算量按段长求和，零长段贡献 0。字面目标的零行程仍
        // 显式失败：字面值是明确声明的转角，零行程说明声明几何退化，值得显形
        // （既有反例钉死）。
        if (step.to === 'to') {
          points.push({ x: cursor.x, z: cursor.z, y: cursorY });
          continue;
        }
        return { points: [], diagnostic: `MEP route ${route.id} via 步 slope_run 零行程（${step.axis} 目标 ${target} 与当前 ${cursor[step.axis]} 重合）` };
      }
      const nextY = cursorY - route.slope * run;
      const next = { x: cursor.x, z: cursor.z, y: nextY };
      next[step.axis] = target;
      points.push(next);
      cursor = { x: next.x, z: next.z };
      cursorY = nextY;
      continue;
    }
    if (step.kind === 'vertical_to') {
      // 竖直升/落：游标平面点不动，高度取 route.from_height / to_height（height:
      // 'from' / 'to'）或 levels 表里的标高层（level），二者恰选其一；不得声明步内 y；
      // 目标缺失 / 未知标高层 / 零行程（游标已知且与目标同高）→ 显式失败。目标高度不由
      // 游标派生，故游标未知时仍可落点（落点平面 + 目标高度均已确定），只设游标为目标值。
      if (step.y !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 vertical_to 不得声明 y（高度取 route.from_height/to_height 或已声明的标高层）` };
      }
      let targetY: number | undefined;
      if (step.height !== undefined && step.level !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 vertical_to 不得同时声明 height 与 level（二者恰选其一）` };
      }
      if (step.height === 'from') {
        targetY = route.from_height;
      } else if (step.height === 'to') {
        targetY = route.to_height;
      } else if (step.level !== undefined) {
        const level = levels.find((item) => item.id === step.level);
        if (!level) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 vertical_to 引用未知标高层 "${step.level}"（levels 表里没有该 id）` };
        }
        targetY = level.y;
      }
      if (targetY === undefined || !Number.isFinite(targetY)) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 vertical_to 缺少有效目标标高（height 须指向已声明的 from_height/to_height，level 须指向 levels 表）` };
      }
      if (cursorY !== undefined && Math.abs(targetY - cursorY) < 1e-9) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 vertical_to 零行程（目标 ${targetY} 与当前 ${cursorY} 同高）` };
      }
      points.push({ x: cursor.x, z: cursor.z, y: targetY });
      cursorY = targetY;
      continue;
    }
    if (step.kind === 'axis_jog' || step.kind === 'axis_run' || step.kind === 'run' || step.kind === 'level') {
      // 轴线步（issue #243 统一协议）：与 slope_run 同口径，schema 与本入口双重 fail-closed——
      // 越权字段（步内 y、竖井引用、错配的 axis/to）一律显式失败，不静默忽略。
      // axis 字段按 kind 重载：axis_jog 与命名式 axis_run 取 axes 表 id，方向式 axis_run
      // 与 run 取 'x'|'z'（沿该轴跑，不查表）；run 的 y 是既有斜段终点标高遗留，例外放行。
      if (step.kind !== 'level' && step.kind !== 'run' && step.y !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind} 不得声明 y（高度取当前标高游标）` };
      }
      if (step.kind === 'level') {
        if (step.shaft !== undefined || step.axis !== undefined || step.to !== undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 level 不得声明 shaft/axis/to（平面点不动，只改标高）` };
        }
        if (step.y === undefined || !Number.isFinite(step.y)) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 level 必须声明有限数 y（竖向目标标高）` };
        }
        if (cursorY === undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 level 缺少有效起算标高（route.from_height 或此前步骤的 y）` };
        }
        if (Math.abs(step.y - cursorY) < 1e-9) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 level 零行程（目标 y=${step.y} 与当前 ${cursorY} 重合）` };
        }
        points.push({ x: cursor.x, z: cursor.z, y: step.y });
        cursorY = step.y;
        continue;
      }
      if (cursorY === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind} 缺少有效起算标高（route.from_height 或此前步骤的 y）` };
      }
      if (step.axis === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind} 缺少 axis（方向 x/z，或 axes 表里的共享轴线 id）` };
      }
      if (step.kind === 'axis_jog') {
        if (step.shaft !== undefined || step.to !== undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_jog 不得声明 shaft/to（落点为游标在轴向上的正交投影）` };
        }
        if (step.axis === 'x' || step.axis === 'z') {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_jog 缺少有效 axis（须声明 axes 表里的轴线 id，不得为方向 x/z）` };
        }
        const axis = axes.find((item) => item.id === step.axis);
        if (!axis) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_jog 引用未知轴线 "${step.axis}"（axes 表里没有该 id）` };
        }
        if (axis.y !== undefined && Math.abs(cursorY - axis.y) > VIA_AXIS_HEIGHT_TOLERANCE) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_jog：入轴标高 ${cursorY} 与轴线 "${axis.id}" 层高 ${axis.y} 不一致（差 ${Math.abs(cursorY - axis.y).toFixed(3)}m，须同层入轴）` };
        }
        const next = axis.axis === 'z' ? { x: cursor.x, z: axis.value } : { x: axis.value, z: cursor.z };
        if (Math.abs(next.x - cursor.x) < 1e-9 && Math.abs(next.z - cursor.z) < 1e-9) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_jog 零行程（已在轴线 "${axis.id}" 上）` };
        }
        points.push({ ...next, y: cursorY });
        cursor = next;
        continue;
      }
      if (step.kind === 'run') {
        // 仅用于既有三维斜段的原样保留（weak-master 南下段终点 y=2.4）：
        // 方向式平跑，步内 y 为终点标高声明值，缺省取游标高度；新写平跑用 axis_run。
        if (step.shaft !== undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 run 不引用竖井，不得声明 shaft` };
        }
        if (step.to === undefined) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 run 缺少 to（须声明轴向目标坐标或 'to'）` };
        }
        if (step.axis === 'x' || step.axis === 'z') {
          const target = step.to === 'to' ? to[step.axis] : step.to;
          if (Math.abs(target - cursor[step.axis]) < 1e-9) {
            return { points: [], diagnostic: `MEP route ${route.id} via 步 run 零行程（${step.axis} 目标 ${target} 与当前 ${cursor[step.axis]} 重合）` };
          }
          const nextY = step.y ?? cursorY;
          const next = { x: cursor.x, z: cursor.z, y: nextY };
          next[step.axis] = target;
          points.push(next);
          cursor = { x: next.x, z: next.z };
          cursorY = nextY;
          continue;
        }
        return { points: [], diagnostic: `MEP route ${route.id} via 步 run 的 axis 须为方向（x 或 z），不得引用轴线 id` };
      }
      // axis_run：方向式（axis 'x'|'z'，沿游标当前线跑，不查表）与命名式
      // （axis 为 axes 表 id，须已在轴线上，沿另一维跑）两种写法。
      if (step.shaft !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 不得声明 shaft（轴向由 axis 决定）` };
      }
      if (step.to === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 缺少 to（须声明轴向目标坐标或 'to'）` };
      }
      if (step.axis === 'x' || step.axis === 'z') {
        const target = step.to === 'to' ? to[step.axis] : step.to;
        if (Math.abs(target - cursor[step.axis]) < 1e-9) {
          return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 零行程（${step.axis} 目标 ${target} 与当前 ${cursor[step.axis]} 重合）` };
        }
        const next = { x: cursor.x, z: cursor.z, y: cursorY };
        next[step.axis] = target;
        points.push(next);
        cursor = { x: next.x, z: next.z };
        continue;
      }
      const axis = axes.find((item) => item.id === step.axis);
      if (!axis) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 引用未知轴线 "${step.axis}"（axes 表里没有该 id）` };
      }
      const offAxis = axis.axis === 'z' ? Math.abs(cursor.z - axis.value) : Math.abs(cursor.x - axis.value);
      if (offAxis > 1e-9) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 不在轴线 "${axis.id}" 上（偏离 ${offAxis.toFixed(3)}m，须先 axis_jog 上轴）` };
      }
      const runAxis = axis.axis === 'z' ? 'x' : 'z';
      const target = step.to === 'to' ? to[runAxis] : step.to;
      if (Math.abs(target - cursor[runAxis]) < 1e-9) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_run 零行程（${runAxis} 目标 ${target} 与当前 ${cursor[runAxis]} 重合）` };
      }
      const next = { x: cursor.x, z: cursor.z, y: cursorY };
      next[runAxis] = target;
      points.push(next);
      cursor = { x: next.x, z: next.z };
      continue;
    }
    // 非轴线步不得声明 axis：axis 只属于 axis_jog / axis_run；竖井步带它会被
    // 静默忽略（schema 与本入口双重 fail-closed；Codex major）。
    if (step.axis !== undefined) {
      return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind} 不引用轴线表，不得声明 axis` };
    }
    if (step.kind === 'axis_corner') {
      // 轴向拐点：每轴取 from / to / 数值字面，高度只取 route.via_height 单点声明
      // （送/回风 via y 是手写中间值 2.66/2.70/2.62，无可声明派生规则，不得静默取
      // from_height）；缺 via_height / 步内 y / shaft / 缺 x/z → 显式失败。落点同时
      // 推进平面游标与标高游标——后续 slope_run 从 via_height 起算。
      if (step.y !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_corner 不得声明 y（高度只取 route.via_height）` };
      }
      if (step.shaft !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_corner 不引用竖井，不得声明 shaft` };
      }
      if (step.x === undefined || step.z === undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_corner 缺少 x/z（须声明每轴取 'from' / 'to' / 数值）` };
      }
      if (typeof route.via_height !== 'number' || !Number.isFinite(route.via_height)) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 axis_corner 缺少有效 via_height（高度只取 route.via_height 单点声明）` };
      }
      const resolveAxis = (axis: 'x' | 'z', value: number | 'from' | 'to'): number =>
        value === 'from' ? from[axis] : value === 'to' ? to[axis] : value;
      const next = { x: resolveAxis('x', step.x), z: resolveAxis('z', step.z), y: route.via_height };
      points.push(next);
      cursor = { x: next.x, z: next.z };
      cursorY = route.via_height;
      continue;
    }
    const shaft = shafts.find((item) => item.id === step.shaft);
    if (!shaft) {
      return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind} 引用未知竖井 "${step.shaft}"（shafts 表里没有该 id）` };
    }
    if (Math.abs(shaft.z - from.z) > VIA_SHAFT_CONSISTENCY_TOLERANCE) {
      return { points: [], diagnostic: `MEP route ${route.id} via 步 ${step.kind}：竖井 "${step.shaft}" z=${shaft.z} 与 from z=${from.z} 差 ${Math.abs(shaft.z - from.z).toFixed(3)}m，超过 ${VIA_SHAFT_CONSISTENCY_TOLERANCE}m（竖井 z 须与 from.z 一致，见 §10.3 R-S3）` };
    }
    const y = step.y ?? shaft.y;
    if (step.kind === 'from_face_jog') {
      // 横移步不得声明步内 y：高度只取 route.from_height；缺失或无效时显式失败，
      // 不输出不完整几何。from.y 回退已删除——横移段改高会形成三维斜线。
      if (step.y !== undefined) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 from_face_jog 不得声明 y（高度只取 route.from_height）` };
      }
      if (typeof route.from_height !== 'number' || !Number.isFinite(route.from_height)) {
        return { points: [], diagnostic: `MEP route ${route.id} via 步 from_face_jog 缺少有效 from_height（高度只取 route.from_height）` };
      }
      points.push({ x: shaft.x, z: from.z, y: route.from_height });
      cursor = { x: shaft.x, z: from.z };
      cursorY = route.from_height;
    } else if (step.kind === 'from_drop') {
      points.push({ x: cursor.x, z: cursor.z, y });
      cursorY = y;
    } else if (step.kind === 'shaft_corner') {
      points.push({ x: shaft.x, z: from.z, y });
      cursor = { x: shaft.x, z: from.z };
      cursorY = y;
    } else {
      points.push({ x: shaft.x, z: to.z, y });
      cursor = { x: shaft.x, z: to.z };
      cursorY = y;
    }
  }
  // 末步为 slope_run 时落点必须平面重合 to 端点（否则终端无落点可派生——
  // to_height 缺省时 to 点 y 即末步 y，落点不到端点就是缺一段几何，不静默补段）。
  // 每步恰输出一点，故最终游标恒等于最后输出点；以游标校验即以末点校验。
  const lastStep = route.via[route.via.length - 1];
  if (lastStep && !isMepViaCoordinate(lastStep) && lastStep.kind === 'slope_run') {
    if (Math.abs(cursor.x - to.x) > 1e-9 || Math.abs(cursor.z - to.z) > 1e-9) {
      return { points: [], diagnostic: `MEP route ${route.id} 末步 slope_run 未落到 to 端点 (${to.x},${to.z})，实际 (${cursor.x},${cursor.z})（末步 to 须取 'to' 或与 to 端点同坐标）` };
    }
  }
  return { points };
}

/**
 * 坡度派生终端标高（统一出口与 facts 门禁共用，单一实现——PR #233 blocking 修复）：
 * to_height 未声明且末步为 slope_run 时，终端标高取末步落点高度
 * （slope_run 末步已校验平面重合 to 端点——终端标高由坡度派生，不读端点 y；
 * hvac terminal 的 resolveMepEndpoint 本就不回 y，缺这一步终端点会无高度，
 * facts 门禁的 yOf 会静默回退到层高 2.65m，与统一出口分叉）。
 */
export function derivedSlopeRunToHeight(
  route: MepRoute,
  viaPoints: Array<{ x: number; y?: number; z: number }>,
): number | undefined {
  if (route.to_height !== undefined || route.via.length === 0 || viaPoints.length === 0) return undefined;
  const lastStep = route.via[route.via.length - 1];
  if (!isMepViaCoordinate(lastStep) && lastStep.kind === 'slope_run') {
    return viaPoints[viaPoints.length - 1].y;
  }
  return undefined;
}

/**
 * 单条路由统一解算出口（issue #98 二阶段 S1）：端点 + via 步 + 诊断一次解出。
 * 关系型 via 的任一步失败即整条路由 fail-closed（unresolved 含 'via'，points/viaPoints 为 []）。
 */
export function resolveMepRoute(
  route: MepRoute,
  sources: MepEndpointSources,
  junctions: MepJunction[] = [],
  shafts: MepShaft[] = [],
  axes: MepAxis[] = [],
  levels: MepLevel[] = [],
): ResolvedMepRoute {
  const from = resolveMepEndpoint(route.from, sources, junctions);
  const to = resolveMepEndpoint(route.to, sources, junctions);
  const unresolved: Array<'from' | 'to' | 'via'> = [];
  const diagnostics: string[] = [];
  if (!from) {
    unresolved.push('from');
    diagnostics.push(`MEP route ${route.id} from endpoint is unresolved`);
  }
  if (!to) {
    unresolved.push('to');
    diagnostics.push(`MEP route ${route.id} to endpoint is unresolved`);
  }
  let viaPoints: Array<{ x: number; y?: number; z: number }> = [];
  if (route.via.some((step) => !isMepViaCoordinate(step))) {
    // shaft_run 的终点是 to.z：to 未解出时关系步无终点，via 同失败（fail-closed）。
    if (!from || !to) {
      unresolved.push('via');
      diagnostics.push(`MEP route ${route.id} via 未解：${!from ? 'from' : 'to'} 端点未解析，关系步无${!from ? '起点' : '终点'}`);
    } else {
      const via = resolveMepViaSteps(route, from, to, shafts, axes, levels);
      if (via.diagnostic !== undefined) {
        unresolved.push('via');
        diagnostics.push(via.diagnostic);
      } else {
        viaPoints = via.points;
      }
    }
  } else {
    // 全绝对 via：弯点照旧直通；带 level 的弯点须在此同样解算高度（与求解器同口径），
    // 未知标高层 / y 与 level 并存 → 显式失败，不静默丢高度、不出局部几何。
    const absolutePoints: Array<{ x: number; y?: number; z: number }> = [];
    let absoluteDiagnostic: string | undefined;
    for (const step of route.via.filter(isMepViaCoordinate)) {
      let stepY = step.y;
      if (step.level !== undefined) {
        if (step.y !== undefined) {
          absoluteDiagnostic = `MEP route ${route.id} via 绝对步不得同时声明 y 与 level（高度只取其一）`;
          break;
        }
        const level = levels.find((item) => item.id === step.level);
        if (!level) {
          absoluteDiagnostic = `MEP route ${route.id} via 绝对步引用未知标高层 "${step.level}"（levels 表里没有该 id）`;
          break;
        }
        stepY = level.y;
      }
      absolutePoints.push({ x: step.x, z: step.z, ...(stepY !== undefined ? { y: stepY } : {}) });
    }
    if (absoluteDiagnostic !== undefined) {
      unresolved.push('via');
      diagnostics.push(absoluteDiagnostic);
    } else {
      viaPoints = absolutePoints;
    }
  }
  // 终端标高：to_height 声明优先；缺省且末步为 slope_run 时取末步落点高度
  // （见 derivedSlopeRunToHeight：hvac terminal 的 resolveMepEndpoint 本就不回 y）。
  const derivedToHeight = derivedSlopeRunToHeight(route, viaPoints);
  const points = unresolved.length > 0 ? [] : [
    ...(from ? [{ ...from, y: route.from_height ?? from.y }] : []),
    ...viaPoints,
    ...(to ? [{ ...to, y: route.to_height ?? derivedToHeight ?? to.y }] : []),
  ];
  if (unresolved.length === 0) mepRouteSupportPoints(route, points);
  return { route, from, to, points, viaPoints, unresolved, diagnostics, metadata: routeMetadata(route, points) };
}

export function resolveMepRoutes(config: MepCoordination, sources: MepEndpointSources): MepRouteResolutionReport {
  const routes = config.routes.map((route) => resolveMepRoute(route, sources, config.junctions, config.shafts, config.axes ?? [], config.levels ?? []));
  return {
    total: routes.length,
    resolved: routes.filter((item) => item.unresolved.length === 0).length,
    unresolved: routes.filter((item) => item.unresolved.length > 0).length,
    diagnostics: routes.flatMap((item) => item.diagnostics),
    routes,
  };
}

export function validateMepCoordination(config: MepCoordination, sources: MepEndpointSources): void {
  const ids = new Set<string>();
  const sourceKinds = new Map<string, string>();
  const plumbingIds = new Set(sources.plumbing.map((item) => item.id));
  const indoorAnchorIds = new Set(sources.hvacAnchors.filter((item) => item.id.startsWith('indoor_')).map((item) => item.id));
  const registerSources = (kind: string, items: Array<{ id: string }>): void => {
    for (const item of items) {
      const previous = sourceKinds.get(item.id);
      if (previous) throw new Error(`Duplicate MEP endpoint id ${item.id} (${previous} and ${kind})`);
      sourceKinds.set(item.id, kind);
      ids.add(item.id);
    }
  };
  registerSources('electrical', sources.electrical);
  registerSources('plumbing', sources.plumbing);
  registerSources('hvac anchor', sources.hvacAnchors);
  registerSources('hvac terminal', sources.hvacTerminals);
  registerSources('VRF outdoor', sources.outdoor);
  const junctionIds = new Set(config.junctions.map((junction) => junction.id));
  if (junctionIds.size !== config.junctions.length) throw new Error('Duplicate MEP junction id');
  const shaftIds = new Set(config.shafts.map((shaft) => shaft.id));
  if (shaftIds.size !== config.shafts.length) throw new Error('Duplicate MEP shaft id');
  const axisIds = new Set((config.axes ?? []).map((axis) => axis.id));
  if (axisIds.size !== (config.axes ?? []).length) throw new Error('Duplicate MEP axis id');
  const levelIds = new Set((config.levels ?? []).map((level) => level.id));
  if (levelIds.size !== (config.levels ?? []).length) throw new Error('Duplicate MEP level id');
  const routeIds = new Set<string>();
  for (const route of config.routes) {
    if (routeIds.has(route.id)) throw new Error(`Duplicate MEP route id: ${route.id}`);
    routeIds.add(route.id);
    for (const endpoint of [route.from, route.to]) {
      if (typeof endpoint === 'string' && !ids.has(endpoint) && !junctionIds.has(endpoint)) throw new Error(`MEP route ${route.id} references unknown endpoint: ${endpoint}`);
      if (typeof endpoint === 'string' && !resolveMepEndpoint(endpoint, sources, config.junctions)) throw new Error(`MEP route ${route.id} endpoint is unresolved: ${endpoint} (missing position or resolvable ref)`);
    }
    const from = resolveMepEndpoint(route.from, sources, config.junctions);
    const to = resolveMepEndpoint(route.to, sources, config.junctions);
    for (const step of route.via) {
      // 绝对弯点的 level 引用 levels 表（与 vertical_to 同口径）。
      if (isMepViaCoordinate(step)) {
        if (step.level !== undefined && !levelIds.has(step.level)) throw new Error(`MEP route ${route.id} via 绝对步引用未知标高层 "${step.level}"`);
        continue;
      }
      // slope_run / run / level 不引用竖井与轴线表（schema 已禁越权字段），不进
      // 存在性检查；axis_jog / 命名式 axis_run 引用 axes 表，查轴线 id；
      // 方向式 axis_run（axis 'x'/'z'）不查表。
      if (step.kind === 'slope_run' || step.kind === 'run' || step.kind === 'level') continue;
      // axis_corner 不引用竖井与轴线表（schema 已禁越权字段），不进存在性检查。
      if (step.kind === 'axis_corner') continue;
      // vertical_to 的 level 引用 levels 表；不引用竖井，不进竖井存在性检查。
      if (step.kind === 'vertical_to') {
        if (step.level !== undefined && !levelIds.has(step.level)) throw new Error(`MEP route ${route.id} via 步 vertical_to 引用未知标高层 "${step.level}"`);
        continue;
      }
      if (step.kind === 'axis_jog' || step.kind === 'axis_run') {
        if (step.axis === 'x' || step.axis === 'z') continue;
        if (step.axis === undefined || !axisIds.has(step.axis)) throw new Error(`MEP route ${route.id} via 步 ${step.kind} 引用未知轴线 "${step.axis}"`);
        continue;
      }
      if (step.shaft === undefined || !shaftIds.has(step.shaft)) throw new Error(`MEP route ${route.id} via 步 ${step.kind} 引用未知竖井 "${step.shaft}"`);
    }
    const requirementRoute = route.route_kind === 'requirement' || route.source_status === 'design_requirement';
    const candidateRoute = route.route_kind === 'candidate';
    if (from && to && samePlanPoint(from, to) && route.status === 'confirmed') {
      throw new Error(`MEP route ${route.id} is a degenerate self-connection and cannot be a confirmed physical route`);
    }
    if ((requirementRoute || candidateRoute) && route.status === 'confirmed') {
      throw new Error(`MEP route ${route.id} is marked ${requirementRoute ? 'requirement' : 'candidate'} and cannot be confirmed`);
    }
    for (const [name, value] of [['diameter', route.diameter], ['width', route.width], ['depth', route.depth], ['height', route.height]] as const) {
      if (value !== undefined && (!Number.isFinite(value) || value <= 0)) throw new Error(`MEP route ${route.id} ${name} must be positive`);
    }
    if (route.insulation_status !== undefined && route.insulation_thickness === undefined) {
      throw new Error(`MEP route ${route.id} insulation_status requires insulation_thickness`);
    }
    if (route.served_indoor !== undefined) {
      if (route.layer !== 'condensate') throw new Error(`MEP route ${route.id} served_indoor is only valid for condensate routes`);
      if (!indoorAnchorIds.has(route.served_indoor)) throw new Error(`MEP route ${route.id} references unknown indoor anchor: ${route.served_indoor}`);
    }
    if ((route.layer === 'water_supply' || route.layer === 'drainage') && route.construction_status !== 'pending') {
      throw new Error(`Plumbing route ${route.id} must remain construction_status: pending`);
    }
    if ((route.layer === 'water_supply' || route.layer === 'drainage') && !['plan_supported', 'design_requirement'].includes(route.source_status)) {
      throw new Error(`Plumbing route ${route.id} requires plan_supported or design_requirement evidence`);
    }
    if ((route.layer === 'water_supply' || route.layer === 'drainage') && requirementRoute) {
      for (const endpoint of [route.from, route.to]) {
        if (typeof endpoint === 'string' && plumbingIds.has(endpoint)) {
          throw new Error(`Requirement plumbing route ${route.id} must not imply an authoritative plumbing endpoint: ${endpoint}`);
        }
      }
    }
  }

  const routesById = new Map(config.routes.map((route) => [route.id, route]));
  const alterationIds = new Set<string>();
  for (const hole of config.alteration_penetrations ?? []) {
    if (alterationIds.has(hole.id)) throw new Error(`Duplicate MEP alteration penetration id: ${hole.id}`);
    if (routeIds.has(hole.id) || ids.has(hole.id)) throw new Error(`MEP alteration penetration id collides with route or endpoint: ${hole.id}`);
    alterationIds.add(hole.id);
    const route = routesById.get(hole.route_id);
    if (!route) throw new Error(`MEP alteration penetration ${hole.id} references unknown route: ${hole.route_id}`);
    for (const served of hole.serves_routes) {
      if (!routeIds.has(served)) throw new Error(`MEP alteration penetration ${hole.id} references unknown served route: ${served}`);
    }
    const declarations = Array.isArray(route.penetration) ? route.penetration : [];
    if (!declarations.some((entry) => typeof entry === 'object' && entry !== null && (entry as { wall?: unknown }).wall === hole.wall)) {
      throw new Error(`MEP alteration penetration ${hole.id} canonical route ${route.id} 未声明穿墙 ${hole.wall}`);
    }
    if (route.diameter !== undefined && hole.hole_diameter < route.diameter) {
      throw new Error(`MEP alteration penetration ${hole.id} 孔径小于管线直径`);
    }
  }

  for (const junction of config.junctions) {
    if (routeIds.has(junction.id)) throw new Error(`MEP junction id collides with route id: ${junction.id}`);
    const sourceKind = sourceKinds.get(junction.id);
    if (sourceKind && sourceKind !== 'hvac anchor') {
      throw new Error(`MEP junction ${junction.id} collides with ${sourceKind} endpoint`);
    }
    // The render-facts anchor is the cross-file 2D reference for diagrams and
    // operations; it must describe the same 3D node as the MEP topology.
    // x/y/z 三维 ≤1e-6（issue #98 S1 补 y：resolveMepEndpoint 的 anchor 分支原先丢 y，
    // 使下面的 y 差恒为 0——探针「anchor y+0.5 不抛、x+0.5 才抛」证实漏检，A §4.3）。
    const anchorPosition = sourceKind === 'hvac anchor' ? resolveMepEndpoint(junction.id, sources) : undefined;
    if (anchorPosition && Math.hypot(
      anchorPosition.x - junction.position.x,
      anchorPosition.z - junction.position.z,
      (anchorPosition.y ?? junction.position.y) - junction.position.y,
    ) > 1e-6) {
      throw new Error(`MEP junction ${junction.id} position does not match its HVAC anchor`);
    }
    const inlets = junction.inlet_routes.map((id) => routesById.get(id));
    const outlet = routesById.get(junction.outlet_route);
    if (inlets.some((route) => !route) || !outlet) throw new Error(`MEP junction ${junction.id} references an unknown route`);
    if (new Set(junction.inlet_routes).size !== junction.inlet_routes.length || junction.inlet_routes.includes(junction.outlet_route)) {
      throw new Error(`MEP junction ${junction.id} has duplicate inlet/outlet route references`);
    }
    for (const route of inlets) {
      if (route!.layer !== junction.layer || route!.to !== junction.id) throw new Error(`MEP junction ${junction.id} inlet ${route!.id} must end at the junction on ${junction.layer}`);
      const endpoint = resolveMepEndpoint(route!.to, sources, config.junctions)!;
      const y = route!.to_height ?? endpoint.y;
      if (Math.hypot(endpoint.x - junction.position.x, endpoint.z - junction.position.z, (y ?? 0) - junction.position.y) > 1e-6) {
        throw new Error(`MEP junction ${junction.id} inlet ${route!.id} geometry does not meet the declared position`);
      }
    }
    if (outlet!.layer !== junction.layer || outlet!.from !== junction.id) throw new Error(`MEP junction ${junction.id} outlet ${outlet!.id} must start at the junction on ${junction.layer}`);
    const outletEndpoint = resolveMepEndpoint(outlet!.from, sources, config.junctions)!;
    const outletY = outlet!.from_height ?? outletEndpoint.y;
    if (Math.hypot(outletEndpoint.x - junction.position.x, outletEndpoint.z - junction.position.z, (outletY ?? 0) - junction.position.y) > 1e-6) {
      throw new Error(`MEP junction ${junction.id} outlet ${outlet!.id} geometry does not meet the declared position`);
    }
    const declaredConnections = new Set([...junction.inlet_routes, junction.outlet_route]);
    for (const route of config.routes) {
      if ((route.from === junction.id || route.to === junction.id) && !declaredConnections.has(route.id)) {
        throw new Error(`MEP route ${route.id} attaches to undeclared junction ${junction.id}`);
      }
    }
  }
}

/**
 * 点位型端点（issue #98 S1）：调 shared/point-placement.ts 单一解算取平面位置。
 *
 * 取解算器的完成面基点（datum + 按墙解算的完成面距离 + face_offset；2026-11-29 阶段 1
 * 起走 shared/wall-faces.ts，不再经 wallFaceOffset）而不是 3D/DXF 的薄板惯例位置
 * （datum + 0.075）：管线接在底盒上，不在面盘上。迁移期断言保证该值 == 声明 x/z，故本期
 * MEP 路线几何零变化（167 个点位端点、107 条路线的穿墙点/坡度链全部机械跟随，无需人工重判）。
 * 解算失败（along 越界/断引用）返回 undefined，由 validateMepCoordination 的
 * 「endpoint is unresolved」显形——不回落声明坐标。
 */
function resolvedPointEndpoint(
  point: ElectricalPoint | PlumbingPoint,
  pointWalls: ReadonlyMap<string, PointWall> | undefined,
  y: number | undefined,
  mountHosts: ReadonlyMap<string, PointMountHost> | undefined,
  siblings?: ReadonlyMap<string, PointPlacementInput>,
  plumbingHeights?: ReadonlyMap<string, number>,
): { x: number; z: number; y?: number } | undefined {
  const resolvedY = plumbingHeights?.get(point.id)
    ?? (point.anchor?.height_from === 'host_top' ? resolvePointHeight(point, mountHosts) : y);
  const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
  if (!placement) {
    if (diagnostic === undefined) return undefined;
    // 无墙/家具上下文时（pointWalls 与 mountHosts 均缺失）退回声明坐标：断言模式下相等，
    // 且少数 takeoff 脚本不装布局；有上下文却解失败则是真错误，交回 undefined 让上层显形。
    if (pointWalls === undefined && typeof point.x === 'number' && typeof point.z === 'number') {
      return { x: point.x, z: point.z, y: resolvedY };
    }
    return undefined;
  }
  return { x: placement.x, z: placement.z, y: resolvedY };
}

export function resolveMepEndpoint(endpoint: string | { x: number; z: number; y?: number }, sources: MepEndpointSources, junctions: MepJunction[] = []): { x: number; z: number; y?: number } | undefined {
  if (typeof endpoint !== 'string') return endpoint;
  const junction = junctions.find((item) => item.id === endpoint);
  if (junction) return junction.position;
  // along_host 宿主查找用：同批点位索引（电气 + 给排水各一份来源，id 唯一）。
  const siblings = pointPlacementIndex([...sources.electrical, ...sources.plumbing]);
  const electrical = sources.electrical.find((item) => item.id === endpoint);
  if (electrical) return resolvedPointEndpoint(electrical, sources.pointWalls, electrical.height ?? electrical.mount_height, sources.mountHosts, siblings);
  const plumbing = sources.plumbing.find((item) => item.id === endpoint);
  if (plumbing) return resolvedPointEndpoint(plumbing, sources.pointWalls, plumbing.height, sources.mountHosts, siblings, sources.plumbingHeights);
  const anchor = sources.hvacAnchors.find((item) => item.id === endpoint);
  if (anchor) {
    // junction↔anchor 门禁补 y（issue #98 S1）：原先这里只回 {x,z}，使
    // validateMepCoordination 的跨文件比较 `(anchorPosition.y ?? junction.position.y)`
    // 恒等于 0——探针实证「anchor y 加 0.5 不抛、x 加 0.5 才抛」（A §4.3）。带上 y 后该
    // 比较覆盖 x/y/z 三维。现 config 引用 hvac anchor 的路线全部显式声明 from/to_height
    // （`route.from_height ?? from.y` 恒取前者），故路线几何零变化。
    if (anchor.position) return { x: anchor.position.x, y: anchor.position.y, z: anchor.position.z };
    if (anchor.ref) {
      if (anchor.ref.source === 'electrical') {
        // E2 收口（A 轨 P1 / E F-3）：电气 ref 一律委托点位分支，走 shared/point-placement.ts
        // 单一解算。原先「先直读声明 x/z、失败才回落解算器」是潜伏分叉——给 sock_child_ac
        // 加上过期 x/z=(5.0,4.3) 后本函数返回 (5,4.3)，而解算器与 HvacBuilder 都给 (5.6,4)；
        // 绝对点位的解果即声明值（迁移期断言恒等），沿墙点位本就没有 x/z 可直读。
        return resolveMepEndpoint(anchor.ref.id, sources, junctions);
      }
      const refSources = anchor.ref.source === 'ceiling' ? sources.ceiling : sources.outdoor;
      const source = refSources.find((item) => item.id === anchor.ref!.id);
      if (!source) return undefined;
      // ceiling 宿主经 shared/ceiling-zone.ts 归一（area → 中心）：与 HvacBuilder 同一实现，
      // 关 F-2 潜伏「area-only 内机对象 3D 有、DXF/MEP 圈缺」。outdoor 直读权威坐标。
      if (anchor.ref.source === 'ceiling') {
        const zone = normalizeCeilingZone(source as CeilingZone);
        if (typeof zone.x === 'number' && typeof zone.z === 'number') return { x: zone.x, z: zone.z };
        return undefined;
      }
      return outdoorConnectionPlan(source as VrfOutdoorUnit);
    }
  }
  const terminal = sources.hvacTerminals.find((item) => item.id === endpoint);
  if (terminal) return { x: terminal.position.x, z: terminal.position.z };
  const outdoor = sources.outdoor.find((item) => item.id === endpoint);
  if (outdoor) return outdoorConnectionPlan(outdoor);
  return undefined;
}

export function endpointSourcesFromFacts(facts: {
  electrical: ElectricalPoint[]; plumbing: PlumbingPoint[]; ceiling: CeilingZone[];
  hvac: { plans: Array<{ outdoor: VrfOutdoorUnit; diagram: { anchors: HvacAnchor[]; terminals: HvacTerminal[] } }> };
}, pointWalls?: ReadonlyMap<string, PointWall>, mountHosts?: ReadonlyMap<string, PointMountHost>, plumbingHeights?: ReadonlyMap<string, number>): MepEndpointSources {
  const plan = facts.hvac.plans[0];
  return {
    electrical: facts.electrical,
    plumbing: facts.plumbing,
    ceiling: facts.ceiling,
    hvacAnchors: plan?.diagram.anchors ?? [],
    hvacTerminals: plan?.diagram.terminals ?? [],
    outdoor: plan ? [plan.outdoor] : [],
    ...(pointWalls ? { pointWalls } : {}),
    ...(mountHosts ? { mountHosts } : {}),
    ...(plumbingHeights ? { plumbingHeights } : {}),
  };
}
