import { suppressedWallIds as suppressedWallIdsOf } from '../../shared/suppression.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { endpointSourcesFromFacts, MepCoordinationSchema, parseMepCoordination, resolveMepRoutes } from '../../shared/mep-hvac-coordination-schema.js';
import { lintMepCoordination, type MepLintLayoutContext } from '../../shared/mep-hvac-lint.js';
import type { ElectricalPoint, FurnishingsYaml, PlumbingPoint, ProjectRenderFacts, ResolvedLayout, VertexLayoutYaml } from '../../shared/types.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildMepBaySillCollisionVolumes } from '../../server/mep-lint-context.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { buildMepFurnitureCollisionVolumes } from '../../server/mep-lint-context.js';

const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ProjectRenderFacts['electrical'];
const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as ProjectRenderFacts['plumbing'];
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as ProjectRenderFacts['hvac'];
/** 真实 layout 上下文（与 scripts/verify/mep/verify-mep-lint.ts 同一套输入），用于 (c)(d) 墙相关规则。 */
const realLayout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
// 点位宿主墙/家具索引（issue #98 S1/S3）：与 scripts/verify/mep/verify-mep-lint.ts 同一构造。
// S3 起沿墙/挂载点位不再声明绝对 x/z，不传索引则路线端点解析不出。
// 二阶段 S1 起家具宿主索引须走 buildPlacementIndexes 统一解算：anchor 家具无手写 x/z，
// 直读 x/z 的 pointMountHostIndex 会把它静默排除，锚定点位随即断引用。
const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
const { mountHosts: realMountHosts } = buildPlacementIndexes({ geometry: { walls: realLayout.walls },
  furnishings: house.furnishings ?? {},
});
const sources = endpointSourcesFromFacts(
  { electrical, plumbing, ceiling, hvac },
  pointWallIndexFromElements(realLayout.walls),
  realMountHosts,
);
const layers = Object.fromEntries(['strong_power', 'weak_power', 'water_supply', 'drainage', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust', 'gas', 'flue'].map((id) => [id, { label: id, color: '#fff', height: 2 }])) as ProjectRenderFacts extends never ? never : typeof config.layers;

// suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性，
// 唯一权威实现 shared/suppression.ts（原 parseOverlayFiles().suppress 顶层清单已删）。
const suppressedWallIds = suppressedWallIdsOf(realLayout.walls);
function realContext(): MepLintLayoutContext {
  // 2026-12-05 厨房无主灯：(f) 飞线依托的「已声明 sill_crossings 台体内」依托读 context.baySills，
  // 本 harness 必须带与 verify:mep 同源的台体（buildMepBaySillCollisionVolumes），否则厨房空腔 2.70
  // 的 6 条路线在 harness 里会假性飞线。furnitureVolumes 仍不传（家具碰撞码本口径下仍须为 0）。
  return {
    layout: realLayout, ceiling, suppressedWallIds,
    referenceConstraints: hvac.plans[0].diagram.reference_constraints,
    baySills: buildMepBaySillCollisionVolumes(realLayout, parseOverlayFiles()),
  };
}
function countByCode(result: ReturnType<typeof lintMepCoordination>, code: string): number {
  // R19 起 must_fix 桶进 errors[]：按 code 计数须两数组合计，否则分级迁移会让计数假性归零
  return [...result.errors, ...result.warnings].filter((issue) => issue.code === code).length;
}
/** 分桶汇总必填（lintMepCoordination 总是产出）；字段本身可选，只为兼容只构造 errors/warnings/counts 的调用方。 */
function bucketsOf(result: ReturnType<typeof lintMepCoordination>) {
  assert.ok(result.categories, 'lint result should carry category buckets');
  return result.categories;
}
/**
 * 规则断言取代钉死数值（2026-11-13 断言规则化第一刀）：
 * must_fix 不再钉死总数 / 分码明细——总数随几何变是正常的（#116 删 950 柜 −3、加通顶柜 +2
 * 即一例），钉死数值的代价就是 135→132→127→125→124 一路重钉。改成三条规则：
 * ① 出现的 error 代码必须是已知待决集合的子集（新代码即 fail）；
 * ② 家具相关的实例（碰撞 / 端点被家具遮挡）必须逐条落在已知待决清单里（新实例即 fail）；
 * ③ 其余代码的条数不得超过已知待决上限（只许减少、不许增长；增长须显式登记并写清原因）。
 * 已知待决集合只许显式增删、不得静默扩表；清单是 allowlist——某项消失（家具移走、路由
 * 改道）不使测试变红，复核时顺手清理即可。
 */
const KNOWN_MUST_FIX_CODES: ReadonlySet<string> = new Set([
  'route_overlap',
  'route_not_orthogonal',
  'suppressed_wall_crossing',
  'unsupported_span',
  'mep_endpoint_service_conflict',
  'route_through_elevator_shaft',
  'wall_embedded_run',
  'door_opening_collision',
  // 2026-12-07 成品门框口径显形：strong-floor-rooms-child-bed 的垫层过线距 d_bnw 成品框仅 0.0645m。
  'penetration_door_clearance',
  'route_endpoint_unusable',
  'floor_band_method_mismatch',
  'route_furniture_collision',
  'endpoint_inaccessible',
  // 2026-11-30 阶段 3.9：重标后 strong-power-mbath-service 仍穿 master_bath_west_bay（主线存量）；
  // 其余 5 条新穿越已按 DEC-2026-10-17-R17 声明 sill_crossings 迁入 envelope。
  'bay_sill_collision',
]);
// 家具碰撞实例（route ↔ furniture；穿入深度只记 note、不参与断言——柜子一动深度就变）。
const KNOWN_FURNITURE_COLLISIONS: ReadonlyArray<{ routeId: string; furnitureId: string; note: string }> = [
  // PR #226 新柜全高包络引入的两处：改路由另案 / 待改道裁定。2026-11-14 全带泵重画：
  // condensate-master 穿入 1.61m 一条已随改路由消除（登记移除），仅剩 bathheaters-mbath 一条。
  { routeId: 'strong-ded-bathheaters-mbath', furnitureId: 'mb.full_height_cabinet', note: '穿入 1.41m；待改道/开检修槽裁定' },
  { routeId: 'strong-power-living-west-wall', furnitureId: 'ld.wall_cabinet_tall', note: '穿入 1.36m' },
  { routeId: 'strong-power-living-gateway', furnitureId: 'ld.wall_cabinet_tall', note: '穿入 2.35m' },
  // 2026-11-28 用户委托助手定：儿童房书桌插座改走吊顶（strong-power-child 由垫层
  // floor_branch_candidate 改 conduit，北行穿 w_nw_south 进南墙边吊、边吊内西行、
  // 沿 w_mbath_east 贴墙下引），不再垫层东行穿 bnw.wardrobe_180——
  // strong-power-child ↔ bnw.wardrobe_180 穿入 2.49m 的登记随旧垫层走法删除。
  { routeId: 'strong-power-mbath-service', furnitureId: 'mb.washbasin_cabinet', note: '穿入 0.85m' },
  // 2026-11-28 业主裁定 A2：冰箱专线改走地面开槽（不经客卫、不走吊顶），
  // strong-ded-fridge-living ↔ gbath.vanity 穿入 0.43m 的登记随旧吊顶走法删除。
  // 2026-11-28 业主裁定 A3：主卧弱电备用线改走主卧入户门、落点床头柜北边，
  // weak-master ↔ study.seasonal_wardrobe_step_south 穿入 2.26m 的登记随旧穿书房走法删除。
  { routeId: 'weak-main-living', furnitureId: 'ld.wall_cabinet_tall', note: '穿入 1.37m' },
  { routeId: 'weak-gateway', furnitureId: 'ld.wall_cabinet_tall', note: '穿入 2.46m' },
  // 2026-12-02 外机迁 north_platform 后，refrigerant-trunk 不再经过 balcony.dryer；
  // 旧 (6.40,0.50) 起升段碰撞登记随路由替换删除。
];
// 包络桶家具碰撞实例（route ↔ furniture；需求/候选路线在包络近似桶里报 warning，
// 不进 must_fix errors——只读 errors 的旧写法会漏掉它们，见 F1。穿入深度只记 note、
// 不参与断言；两条均为 2026-11-14 实测现值。）
const KNOWN_ENVELOPE_COLLISIONS: ReadonlyArray<{ routeId: string; furnitureId: string; note: string }> = [
  { routeId: 'strong-floor-oven-kitchen-oven', furnitureId: 'kitchen.cabinet_run_north_east', note: '2026-12-18 台式烤箱专线挪东墙：垫层末段柜下穿东北柜0.91m到东墙竖升，furniture_crossings显式声明' },
  { routeId: 'strong-power-mbath-service', furnitureId: 'mbath.mirror_cabinet', note: '2026-12-16 台盆插座东墙嵌套：引线走镜柜背嵌套槽 0.92m，furniture_crossings 显式声明，包络桶 warning' },
  { routeId: 'strong-light-mbath-mirror', furnitureId: 'mbath.mirror_cabinet', note: '2026-12-20 实测A=1.40半镜柜（旧退台口径作废）：镜柜面光引线走镜柜背服务路径穿入 0.26m，furniture_crossings 显式声明，包络桶 warning' },
  { routeId: 'strong-power-kitchen-appliance-cabinet', furnitureId: 'kitchen.sw_base_cabinet', note: '2026-12-23 西南角改带台面下柜：低位插座 h0.30 供电包络穿下柜，furniture_crossings显式声明，包络桶warning' },
  { routeId: 'strong-power-kitchen-appliance-cabinet', furnitureId: 'kitchen.sw_upper_cabinet', note: '2026-12-23 乙版：低位插座竖降段 1.50–2.20 在浅柜背板后，furniture_crossings显式声明，包络桶warning' },
  { routeId: 'duct-hood-to-flue', furnitureId: 'kitchen.cabinet_hood_band', note: '2026-12-16 烟机吊柜带替代原装饰罩：带内竖升 0.67m（含顶板上段），furniture_crossings 显式声明，包络桶 warning' },
  { routeId: 'water-garden-requirement', furnitureId: 'kitchen.cabinet_run_east', note: '穿入约 1.25m；需求路线，包络桶' },
  { routeId: 'water-garden-requirement', furnitureId: 'kitchen.pocket_door_appliance_cabinet', note: '2026-12-03 普通电器柜落地后，花园需求路由包络穿入约 0.38m；需求路线，包络桶' },
  { routeId: 'condensate-living-dining-trunk', furnitureId: 'gbath.vanity', note: '穿入约 0.89m；需求路线，包络桶' },
  // 2026-11-28 业主裁定 A4：主卧热水支管改走通顶柜下地面垫层、到龙头处再竖直上来，
  // water-hot-water-mbath-requirement ↔ mb.full_height_cabinet 穿入约 0.85m 的登记随旧斜升走法删除。
];
// 端点被家具遮挡实例（route ↔ point ↔ furniture；与碰撞同源，柜子一动就变）。
const KNOWN_INACCESSIBLE_ENDPOINTS: ReadonlyArray<{ routeId: string; pointId: string; furnitureId: string }> = [
  { routeId: 'strong-power-living-gateway', pointId: 'sock_gateway', furnitureId: 'ld.wall_cabinet_tall' },
  // 2026-12-04 厨房改造：sock_kitchen_counter 删除，strong-power-kitchen 改服务东墙北区墙插；
  // strong-ded-dishwasher 改垫层地插，旧端点遮挡登记随旧点位删除。
  { routeId: 'weak-gateway', pointId: 'net_gateway', furnitureId: 'ld.wall_cabinet_tall' },
];
// must_fix 分码上限的公共底座（8 条与路线几何相关的代码；两口径现值相同）。
// 上限只许减少、不许增长；增长须显式登记并写清原因。
// 2026-11-14 全带泵重画（issue #98 MEP batch 1，verify:mep 124/226 → 117/231 实测）：
// route_overlap 63→59（儿童房 4 处 must_fix 重叠消除：ac-child 斜升段避让、bathheaters 段
// 避让、childbed/door-light 两处改 candidate 后迁入 envelope 桶）、unsupported_span 8→6
// （主卧/书房竖直下引段消除）；其余 6 码现值不变。survey/envelope 两桶的同批登记见各表上方。
// 2026-11-16 强电关系化（issue #98 MEP batch，verify:mep 117/231 → 92/232 实测）：
// route_not_orthogonal 27→0（gap-2 斜段全部拆分正交化）、route_endpoint_unusable 1→0
// （strong-ded-washer-dryer：sock_balcony_washer/dryer h 1.2→1.85、washer blocked 清除）、
// unsupported_span 6→9（新增 3 条：strong-light-master 1.13m、
// strong-light-bedrooms-master-bed-north 0.40m、strong-light-bedrooms-child-door 0.90m，
// 均为斜段拆分后正交段在开放空间无依托）；route_overlap 59→60（同日并行改动：
// strong-power-parent-child-childbed 段几何调整，与 refrigerant-master / refrigerant-child
// 各新增 1 处、与 refrigerant-child 旧 1 处消失，净 +1）。
// 2026-11-23 通长假梁改道后实算 unsupported_span 5、route_overlap 54。上限仍是 9 和 60，本轮不收紧。
const MUST_FIX_ROUTE_CEILINGS: Readonly<Record<string, number>> = {
  route_overlap: 60,
  // 2026-11-30 阶段 3.9：仅剩主线存量 strong-power-mbath-service↔master_bath_west_bay；
  // 其余 5 条重标新穿越已声明 sill_crossings。
  bay_sill_collision: 1,
  // 2026-11-30 阶段 3.9：drain-mbath-vanity-to-riser 斜段正交化会拉长管长、破坏 1%
  // 坡度（0.95%<1%），涉及立管标高/墙排路径设计裁定，暂显形登记 1 条。
  route_not_orthogonal: 1,
  suppressed_wall_crossing: 7,
  // 2026-11-30 阶段 3.9：11 条 = 主线存量 3（strong-power-parent / strong-power-mbath-service /
  // refrigerant-trunk）+ 本轮新显形登记 8（路由 reason 已逐条写 owner/trigger/reverses_if）。
  unsupported_span: 11,
  mep_endpoint_service_conflict: 2,
  // C 阶段改线后必须保持 0；重新出现即回归。
  route_through_elevator_shaft: 0,
  // H2 后两条剪力墙横槽路线已改走地，规则上限收紧为 0。
  wall_embedded_run: 0,
  door_opening_collision: 1,
  // 2026-12-07 完成状态门洞净距：仅 strong-floor-rooms-child-bed@d_bnw 一条；旧毛坯口径误判合格。
  penetration_door_clearance: 1,
  route_endpoint_unusable: 0,
  floor_band_method_mismatch: 1,
};
// realContext harness（无家具/飘窗/可达性上下文）的 must_fix 分桶上限：两家具类为 0。
const HARNESS_MUST_FIX_CEILINGS: Readonly<Record<string, number>> = {
  ...MUST_FIX_ROUTE_CEILINGS,
  route_furniture_collision: 0,
  endpoint_inaccessible: 0,
};
// verify:mep 全上下文的 must_fix 上限：两家具类由实例清单长度派生——登记新实例即同步抬上限，不另填数。
const FULL_CONTEXT_MUST_FIX_CEILINGS: Readonly<Record<string, number>> = {
  ...MUST_FIX_ROUTE_CEILINGS,
  route_furniture_collision: KNOWN_FURNITURE_COLLISIONS.length,
  endpoint_inaccessible: KNOWN_INACCESSIBLE_ENDPOINTS.length,
};
// 无 layout 用例的 must_fix 单独立上限（Codex 三审 major）：墙 / 剪力墙 / 依托类检查需要 layout
// 才运行，本口径下这些代码必须为 0。旧写法复用 HARNESS 上限（完整上下文配额：
// suppressed_wall_crossing 7、unsupported_span 8、door_opening_collision 1），墙检查一旦漏进
// 无 layout 口径会静默通过；旧 errors.length == 94 钉死值本会拦下这种漂移，新子集+上限不断言
// 总数，须由这里的 0 上限接住。家具类同 HARNESS 置 0。
const NO_LAYOUT_MUST_FIX_CEILINGS: Readonly<Record<string, number>> = {
  ...MUST_FIX_ROUTE_CEILINGS,
  suppressed_wall_crossing: 0,
  unsupported_span: 0,
  door_opening_collision: 0,
  penetration_door_clearance: 0,
  route_furniture_collision: 0,
  endpoint_inaccessible: 0,
  // 2026-11-16 强电关系化：无 layout 口径下旧 strong-power-living-robot 的斜段拆分后新增（该路由已于 2026-12-04 退役）
  // 0.70m 地面带水平段（guest-door 1.24m 仍在），floor_band_method_mismatch 1→2；
  // verify:mep 全上下文仍为 1 条（仅 guest-door），故只抬 no-layout 一侧的单独立上限。
  floor_band_method_mismatch: 4, // 2026-12-19 v17 西墙三组均布墙内串联再+1（no-layout口径实算3→4，全上下文errors仍0）；2026-12-17三段打散西墙支线墙内串联
  // 2026-11-30 阶段 3.9：无 layout 口径同样看得见 drain-mbath-vanity-to-riser 的平面斜段。
  route_not_orthogonal: 1,
};
function assertMustFixCeilings(codes: ReadonlyArray<{ code: string; count: number }>, ceilings: Readonly<Record<string, number>>, where: string): void {
  for (const { code, count } of codes) {
    const ceiling = ceilings[code];
    assert.ok(ceiling !== undefined, `${where} 出现已知待决集合外的新代码 ${code}：须显式登记并写清原因`);
    assert.ok(count <= ceiling, `${where} 代码 ${code} 由上限 ${ceiling} 增至 ${count}：须显式登记并写清原因`);
  }
}

function furnitureIdOfCollision(issue: { message: string }): string {
  const match = /inside furnishing (\S+);/.exec(issue.message);
  assert.ok(match, `route_furniture_collision 消息格式已变、解析不出家具 id：${issue.message}`);
  return match[1];
}
// 家具碰撞实例身份校验（F1：must_fix errors 与 envelope warnings 共用）。
// ① 每条实际碰撞必须落在已知待决清单里（新实例即 fail）；② 同一实例不得重复出现——
// 子集检查本身拦不住重复：两条重复顶满包络上限 2 时，子集与数量上限同时通过，
// 旧实例消失、新实例出现、总数不变的静默替换就漏网了。
function assertKnownCollisionInstances(
  issues: ReadonlyArray<{ code: string; message: string; routeId?: string }>,
  known: ReadonlyArray<{ routeId: string; furnitureId: string }>,
  where: string,
): void {
  const keys = issues
    .filter((issue) => issue.code === 'route_furniture_collision')
    .map((issue) => `${issue.routeId}↔${furnitureIdOfCollision(issue)}`)
    .sort();
  const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
  assert.equal(duplicates.length, 0, `${where} 出现重复的家具碰撞实例 ${[...new Set(duplicates)].join('、')}：重复不得顶替登记与数量约束`);
  const knownKeys = known.map((entry) => `${entry.routeId}↔${entry.furnitureId}`).sort();
  for (const key of keys) {
    assert.ok(knownKeys.includes(key), `${where} 出现已知待决清单外的新家具碰撞 ${key}：须显式登记并写清原因`);
  }
}
function inaccessibleEndpointOf(issue: { message: string }): { pointId: string; furnitureId: string } {
  const match = /Electrical endpoint (\S+) of (\S+) lies inside furnishing (\S+);/.exec(issue.message);
  assert.ok(match, `endpoint_inaccessible 消息格式已变、解析不出点位/家具：${issue.message}`);
  return { pointId: match[1], furnitureId: match[3] };
}
function assertKnownMustFixCodes(issues: ReadonlyArray<{ code: string }>, where: string): void {
  for (const issue of issues) {
    assert.ok(KNOWN_MUST_FIX_CODES.has(issue.code), `${where} 出现已知待决集合外的新 must_fix 代码 ${issue.code}：须显式登记并写清原因，不得静默扩表`);
  }
}

/**
 * 规则断言取代钉死数值（2026-11-13 断言规则化第二刀，收尾）：
 * 剩余的总数 / 分桶总数 / 分码明细断言全部改成同一套规则——
 * ① 路线 id 必须是已登记集合的子集（新路线即 fail；删路线不 fail）；
 * ② error / warning 代码必须是已知待决集合的子集（新代码即 fail）；
 * ③ 各桶分码条数不得超过上限（现值即上限，只许减少、不许增长；增长须显式登记并写清原因）。
 * 总数断言至此全部取消：总数是各桶之和，桶上限已把守住；消掉一个碰撞、一条警告，
 * 总数下降不再使测试变红（#227 Codex minor 的根因正在于此）。
 * 已知待决集合只许显式增删、不得静默扩表；某项消失（家具移走、路由改道）不使测试变红。
 */
// 路线 id 登记集（2026-12-07 算量对账后登记现存 id；2026-12-05 热水器 flue/gas 两线并入；新增路线须显式登记，删除不使测试变红）。
// 2026-12-04：新增 strong-ded-oven / strong-power-kitchen-island / strong-power-kitchen-purifier /
// strong-power-kitchen-hood / strong-power-kitchen-gas，140→145；并行撤除 strong-power-living-robot 后 144。
// 2026-12-05：新增 water-balcony-basin / drain-balcony-basin-to-riser（阳台东南角小洗手盆的
// 给水支路与墙排接客卫立管），合并后 147。
// strong-power-kitchen-hood / strong-power-kitchen-gas，140→145。
// 2026-12-05 厨房无主灯（迭代 kitchen-no-main-light）：新增任务层灯线 strong-light-kitchen-soffit
// （吊顶环境层走 strong-light-kitchen，2026-12-07 起改到 light_kitchen_panel_1）；strong-power-kitchen-east
// 随 sock_kitchen_east_counter 点位删除（东墙烟道让位），登记集内一并移除；145 条不变。
const KNOWN_ROUTE_IDS: ReadonlySet<string> = new Set([
  'duct-hood-to-flue', // 2026-12-05 厨房排烟：罩内竖升后南接公共烟道井
  'strong-main', 'strong-ac-living', 'strong-ac-dining', 'strong-ac-master',
  'strong-ac-parent', 'strong-ac-child', 'strong-ac-study', 'strong-ac-outdoor',
  'strong-light-dining', 'strong-light-living', 'strong-light-corridor', 'strong-light-entry-base',
  'strong-light-master', 'strong-light-parent', 'strong-light-child', 'strong-light-study',
  'strong-light-kitchen', 'strong-ded-dishwasher', 'strong-ded-washer-dryer', 'strong-ded-bathheaters-mbath',
  'strong-ded-bathheaters-gbath', 'strong-power-living', 'strong-power-living-west-wall', 'strong-power-living-tv-high',
  'strong-power-living-west-north', 'strong-power-living-west-south', 'strong-power-living-tv-east', 'weak-living-east', 'strong-power-living-gateway', 'strong-power-living-curtain',
  'strong-light-living-west-downlights', 'strong-light-living-east-downlights',
  'strong-power-living-water', 'strong-power-living-center', // 2026-11-28 地插方案落地：两臂地插 strong-power-living-sofa-l/r 与餐桌地插 strong-power-living-table 删除，中心地插 strong-power-living-center 接替
  'strong-power-master', 'strong-power-parent', 'strong-power-child', 'strong-power-study',
  'strong-power-kitchen', 'strong-power-kitchen-waterheater', 'strong-power-service-robot', 'strong-power-kitchen-appliance-cabinet', 'strong-ded-oven', 'strong-power-kitchen-island', 'strong-power-kitchen-purifier', 'strong-power-kitchen-hood', 'strong-power-kitchen-gas', 'strong-power-gbath', 'strong-power-mbath-service', 
  'weak-main-living', 'weak-master', 'weak-parent', 'weak-study',
  'weak-gateway', 'weak-ap', 'water-master-bath', 'water-mbath-vanity-cold-branch', 'drain-master-bath',
  'water-guest-bath', 'drain-guest-bath', 'water-balcony', 'drain-balcony',
  'water-kitchen-requirement', 'drain-kitchen-requirement', 'water-garden-requirement', 'drain-garden-requirement',
  'drain-mbath-vanity-to-riser', 'drain-gbath-vanity-to-riser', 'drain-kitchen-sink-to-riser', 'drain-kitchen-dishwasher-to-riser',
  'drain-mbath-toilet-to-riser', 'drain-mbath-shower-to-riser', 'drain-mbath-floor-to-riser', 'drain-gbath-shower-to-riser',
  'drain-gbath-floor-to-riser', 'water-water-heater-inlet-requirement', 'water-hot-water-mbath-requirement', 'water-hot-water-gbath-requirement',
  'water-water-heater-recirc-requirement', 'water-kitchen-dishwasher-branch', 'water-v1-heater-to-mbath-hot', 'water-v1-entry-to-mbath-cold',
  'water-v1-heater-to-gbath-hot', 'water-v1-entry-to-gbath-cold', 'water-purifier-branch', 'drain-balcony-floor-to-riser',
  'water-v1-recirc-loop', 'water-entry-valve-requirement', 'drain-mbath-secondary-requirement', 'drain-gbath-secondary-requirement',
  'refrigerant-trunk', 'refrigerant-master', 'refrigerant-parent', 'refrigerant-study',
  'refrigerant-child', 'condensate-living', 'condensate-master', 'condensate-study',
  'condensate-parent', 'condensate-child', 'supply-air-living', 'return-air-living',
  'supply-air-master', 'return-air-master', 'supply-air-study', 'return-air-study',
  'supply-air-parent', 'return-air-parent', 'supply-air-child', 'return-air-child',
  'refrigerant-dining', 'condensate-dining', 'condensate-living-dining-trunk', 'supply-air-dining',
  'return-air-dining', 'strong-power-parent-child-study-curtain',
  'strong-power-parent-child-childbed', 'strong-power-parent-child-guest-bed-r', 'strong-power-parent-child-guest-bed-l', 'strong-power-parent-child-guest-west',
  'strong-power-parent-child-guest-west-curtain', 'strong-power-parent-child-guest-north', 'strong-light-bedrooms-master-bed-north',
  'strong-light-bedrooms-parent-door', 'strong-light-bedrooms-study-night-side', 'strong-light-bedrooms-study-door',
  // 2026-12-10 床边对称性核查：客房北床头补灯控 switch_guest_bed_n 的供电路线（贴 w_east_upper 剪力墙北上 1.319m + 竖直下引 2.70→0.75）。
  'strong-light-bedrooms-study-guest-bed', 'strong-light-bedrooms-study-guest-bed-n', 'strong-light-bedrooms-study-guest-night', 'strong-light-bedrooms-child-door', 'strong-light-bedrooms-child-bed', 'strong-light-bedrooms-child-bed-north', // 2026-12-17 儿童房床头北侧双控供电路
  'strong-light-entry-foyer', // 2026-12-16 业主裁定删玄关感应器支线 strong-light-entry-sensor
  // strong-light-living-east-down-4-branch 已于 2026-12-15 随东柜顶第 4 盏筒灯 light_living_east_down_4 删除
  // （2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先；登记集「删除不使测试变红」，条目按语义移除）。
  'strong-light-entry-switch-corridor', 'strong-light-entry-night-living-north',
  'strong-light-entry-night-guest-door', 'strong-light-entry-night-corridor', 'strong-ded-fridge-living', 'strong-power-waterbar',
  'strong-light-kitchen-soffit', 'strong-power-weakbox', 'weak-ap-master', 'strong-light-balcony',
  'strong-light-entry-night-mid', 'water-robot-dock-supply', 'drain-robot-dock-to-riser',
  'water-balcony-basin', 'drain-balcony-basin-to-riser',
  // 2026-12-07 算量对账：主卧 2 条灯带、主卫 2 条、餐边柜 3 条端点路线；路线总数 179→178。
  // 2026-12-10 两条灯带供电路线随灯带点位退场（原 strong-light-master-bay-north/-south 已删）。
  // 2026-12-18 业主裁定删主卫马桶/淋浴 bay 筒灯：strong-light-mbath-north / -corner 随
  // light_mbath_bay_north/corner 删除，登记集同步移除（删除不使测试变红，按语义移除）；
  // 同日晚通用预留新增两卫备用漫射灯点供电 strong-light-mbath-spare / strong-light-gbath-spare
  // （自镜柜面光点 h1.85 分支至干区天花封盖点 h2.5，lighting_wet_zones，门外开关控制），登记入集。
  'strong-light-mbath-spare', 'strong-light-gbath-spare',
  'strong-light-dining-west-1-branch', 'strong-light-dining-west-2-branch', 'strong-light-dining-west-3-branch',
  // H2：旧两条主卧走顶联络管改走地，引用同步到新 id。
  'strong-floor-light-master-bed-link', 'strong-floor-light-master-door-link',
  // 2026-12-05 走地整改：低位强弱电走垫层 + 12 点位走顶支线（2026-12-06 在新基线落地：
  // sock_kitchen_east_counter 已随厨房照明并线删除，对应走地路线不再生成）。
  // 2026-12-06 落地补线：3 个无走线开关与厨房 5 盏只画了首盏的灯（并行会话遗留）。
  'strong-ded-balcony-dryer-branch',
  'strong-floor-dishwasher-kitchen-dishwasher', 'strong-floor-kitchen-gbath-robot',
  // 2026-12-14 业主裁定装垃圾处理器：水槽柜内新增带开关五孔的走地供电支线。
  'strong-floor-disposer-kitchen-disposer',
  'strong-floor-kitchen-kitchen-purifier',
  'strong-floor-living-gateway', 'strong-floor-living-living-tv',
  'strong-floor-living-living-water', 'strong-floor-living-night-living-mid', 'strong-floor-living-waterbar',
  // 2026-12-13 业主裁定取消梳妆台专用插座 sock_master_bed_r，strong-floor-master-master-bed-r 从本清单删除
  // （墓碑见 config/mep-hvac-coordination.yaml；清单只列现行路线，不放宽任何 lint 规则）。
  'strong-floor-master-master-bed-l', 'strong-floor-master-master-bed-r-head',
  'strong-floor-oven-kitchen-oven', 'strong-floor-rooms-child-bed', 'strong-floor-rooms-child-desk',
  'strong-floor-rooms-child-bed-north', // 2026-12-17 儿童房床头北侧插座走地支线
  'strong-floor-rooms-child-east', // 2026-12-16 业主裁定新增东墙通用插座 sock_child_east 的走地支线（自 child-bed 垫层折点 (4.9,0.02,1.0) 东行/南行至 x=5.645,z=2.15 竖升 0.3）
  'strong-floor-rooms-guest-bed-l', 'strong-floor-rooms-guest-bed-r', 'strong-floor-rooms-parent-bed-r',
  'strong-floor-rooms-study-desk', 'strong-floor-rooms-study-extra', 'strong-floor-study-parent-desk',
  'strong-floor-waterbar-s1-waterbar-s1', 'strong-light-dining-switch', 'strong-light-kitchen-switch',
  'strong-light-living-east-down-1-branch', 'strong-light-living-switch-corridor',
  'strong-light-gbath-mirror', // 2026-12-17 镜柜面光客卫改线（筒灯供电线作废）
  'strong-light-mbath-mirror', // 2026-12-17 镜柜面光主卫补线
  'strong-light-gbath-switch', // 2026-12-17 客卫门外开关回线
  'strong-light-dining-switch-entrance', // 2026-12-16 业主裁定：新增门边餐灯双控开关 switch_dining_entry 供电路线（bend_corridor→走廊轴→w_cent_south 西脸下引）
  'strong-light-living-switch-entrance', 'strong-light-living-west-down-1-branch',
  'strong-power-balcony-drying-branch', 'strong-power-gbath-vanity-2-branch', // 2026-12-16 四间卧室书房下出风口支管
  'strong-power-child-curtain', // 2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新走线（bend_corridor→走廊轴→过门头穿 w_nw_south→贴东墙北上→sill_crossings 穿 bedroom_nw_north_bay→下引盒内腔），+1 bay_sill_crossing_declared（envelope）、+1 penetration_door_clearance（survey）、总 warning 254→256
  'strong-power-gbath-vanity-branch', 'strong-power-master-curtain-branch',
  'strong-light-kitchen-panel-2-branch',
  'strong-light-kitchen-soffit-2-branch', 'strong-light-kitchen-soffit-3-branch',
  'strong-light-master-bay-switch-link', 'strong-light-mbath-switch',
  'strong-power-mbath-toilet-branch', 'weak-floor-gateway',
  'weak-floor-living', 'weak-floor-master',
  // 2026-12-06 浴霸线控面板追改：177→179，两条信号管从浴霸电源点下引至机器自带线控面板。
  'strong-signal-batheheater-mbath', 'strong-signal-batheheater-gbath',
  // 2026-12-05 热水器拆改：flue/gas 两条候选线（B1）；2026-12-09 走廊/玄关感应夜灯两条强电支线（远端）均并入。
  'flue-kl7pro', 'gas-kl7pro-supply',
  'strong-power-corridor-sensor-night', 'strong-power-foyer-sensor-night',
  // 2026-12-14 室内点位与开关：CTRL-03 新增 strong-power-corridor-west-sensor-night、PRIV-04 新增 strong-floor-master-bath-exit-west / strong-floor-master-entry-north。
  'strong-floor-master-bath-exit-west', 'strong-floor-master-entry-north',
  // 2026-12-19 v17：三键合并新增玄关三键回线/主卧↔主卫双控联络；书桌南移新增桌下强/弱电；
  // 主卧北墙备用+西墙网口、书房偏北备用、西南明装插座新增路线（机器实算登记）。
  'strong-light-entry-switch-entrance', 'strong-light-master-mbath-switch-link',
  'strong-floor-study-desk-south', 'weak-floor-parent',
  'strong-power-master-north-spare', 'weak-floor-master-west',
  'strong-power-study-spare-north', 'strong-floor-master-sw-lamp',
  // 2026-12-26 业主裁定入户花园给水改走垫层+柱南面假墙立管、复用门头原有孔：两条 candidate 候选线
  //（名义中心线重合、shared_trunk_with 互指，not_for_construction 非放线依据；同日删除的
  // water-garden-requirement 在 2026-12-16 已按语义从本集合移除）。
  'water-garden-cold-a', 'water-garden-cold-b',
]);
// 既定走地路线必须存在；生成器漏目标或 apply 静默跳过时立即失败。
const REQUIRED_FLOOR_ROUTE_IDS: ReadonlySet<string> = new Set([
  'strong-floor-kitchen-gbath-robot',
  'strong-floor-kitchen-kitchen-purifier', 'strong-floor-dishwasher-kitchen-dishwasher',
  'strong-floor-disposer-kitchen-disposer',
  'strong-floor-oven-kitchen-oven', 'strong-floor-living-waterbar', 'strong-floor-living-gateway', 'strong-floor-living-living-tv',
  'strong-floor-living-living-water',
  'strong-floor-master-master-bed-l', 'strong-floor-master-master-bed-r-head',
  // 2026-12-13 业主裁定：strong-floor-master-master-bed-r 随专用插座取消退场，不再 required（墓碑见 config）。
  'strong-floor-study-desk-south', // 2026-12-19 书桌南移改名（原 strong-floor-study-parent-desk）；玄关柜面插座路线已删、不再 required
  'strong-floor-rooms-study-extra', 'strong-floor-rooms-study-desk',
  'strong-floor-rooms-guest-bed-l', 'strong-floor-rooms-guest-bed-r',
  'strong-floor-rooms-child-bed',
  'strong-floor-rooms-child-desk', 'strong-floor-rooms-child-east', 'strong-floor-waterbar-s1-waterbar-s1',
  'strong-floor-light-master-bed-link', 'strong-floor-light-master-door-link',
  'weak-floor-gateway', 'weak-floor-living',
  'weak-floor-master',
]);
// 警告代码已知待决集合（survey + envelope 两桶的并集；must_fix 见 KNOWN_MUST_FIX_CODES）。
const KNOWN_WARNING_CODES: ReadonlySet<string> = new Set([
  'ceiling_clearance_unverified',
  'route_overlap',
  'route_clearance_unverified',
  'route_overlap_declared_trunk',
  'nonphysical_route',
  'route_insulation_unverified',
  'inline_endpoint_without_point_anchor',
  'route_not_orthogonal',
  'supply_return_overlap',
  'penetration_door_clearance',
  'shear_wall_penetration',
  'reference_constraint_uncertain',
  'shear_wall_parallel_route',
  'unsupported_span',
  'bay_sill_crossing_declared',
  'route_furniture_collision',
]);
// survey 分桶分码上限（现值即上限；realContext 与 verify:mep 全上下文共用）。
// 2026-11-14 全带泵重画：penetration_door_clearance 16→17、shear_wall_penetration 11→12
// （主卧新穿墙 w_strip_east 各 +1：门洞 d_mb 净距 0.05m、剪力墙 inferred）；ceiling_clearance
// 50→42（客厅/餐厅末端低于完成面与主卧/儿童房竖直段消除）、shear_wall_parallel_route 8→7
// （主卧沿 w_mbath_east 平行段消除）为减少、同步收紧上限。
// 2026-11-16 强电关系化：ceiling_clearance_unverified 42→43（study-curtain 新增 2 处、
// mbath-service 消失 1 处、weak-master 移区）、penetration_door_clearance 17→18、
// shear_wall_penetration 12→13（strong-light-child 补 w_strip_east 穿墙声明 +1）。
// 2026-11-16 Codex blocking 修复：study-curtain 升位前移（(7.20,6) 先升至 2.70 再南行），
// ceiling_clearance_unverified 43→41（2 处 110mm hit 清零），同步收紧上限。
// 2026-11-27 量房回填 + 自家设计走一轮：ceiling_clearance_unverified 41→47
// （量房回填后完成面与末端标高重算，见 guidance §0；上限同步抬至实测值）、
// shear_wall_penetration 13→16（台盆移位新增穿剪力墙声明 13→17，本轮删
// supply-air-child 旧穿墙声明 17→16；上限同步抬至实测值）。
const SURVEY_CEILINGS: Readonly<Record<string, number>> = {
  // 2026-11-30 阶段 2/3.9：重标 + MEP 跟随后的实测现值。ceiling 27 为任务书指定
  // 「不要动」的契约数（floor_branch 试改曾降至 25，已回退方法以保持 27）。
  // 2026-12-02 强弱电箱北移至岛台处（PR #272）：ceiling 27→28（+1：strong-power-weakbox
  // 箱底出线竖直下引段随强电箱/竖井北移（z 2.43→2.01）进入餐厅北服务带
  // ceiling_dining_north_band footprint，属已登记①类竖直下引末点同类残留；
  // 上限同步抬至实测值，见 facts.yaml 本契约注释链与 guidance §0）。
  // 2026-12-02 独立复核修复：热水器强电下引段进入餐厅北服务带，28→29。
  // 2026-12-04 客厅浅口字顶：新增东西边带并校正南侧完成面，带内水平供电路由抬至2.70m；
  // 双引擎实算 31→40（净 +9；另退役不可用的 strong-power-living-robot −1，见 facts/guidance 注释链）。
  // 2026-12-04 厨房电气/MEP 改造：40→45（+5：strong-power-kitchen 改吊顶墙插、电器柜补
  // terminal drop，新增微蒸烤/烟机/燃气报警三条吊顶专线；均为已登记①类竖直下引末点）。
  ceiling_clearance_unverified: 96, // 2026-12-25分层吊顶变体完成面抬升74→96（上限原76含余量，按实算96登记）；2026-12-23 台面上插座下引末点75→76； 2026-12-19儿童房北移350套管穿板76→75； // 2026-12-19 v17 实算 75→76（西墙三组均布/三键合并净 +1，已登记①类竖直下引末点同类残留）；2026-12-18 两卫备用漫射灯点供电 strong-light-mbath-spare/-gbath-spare 自镜柜面光点 h1.85 竖升至 2.55m 层，两处竖段在两卫吊顶 footprint 内低于 2.50m 完成面各 +1（已登记①类竖直下引/上引末点同类残留），上限按实算 73→75；删 north/corner 两盏 bay 筒灯路线本身无 ceiling hit、不抵减。2026-12-16 零承重墙开孔冷凝降标高 58→72 按实算放宽；上一态 59： 2026-12-16 四间卧室书房下出风口支管等 +6，53→59 按实算放宽； 2026-12-16 业主裁定：新增 strong-light-dining-switch-entrance 末段竖直下引 +1（52→53）；2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先）：支线末端下引 hit 随路线删除，上限按实算收紧 56→52（本钉数的是 realContext survey 桶 ceiling_clearance_unverified 条数上限，与 verify:facts registered_conflicts 同值）；2026-12-11 roam3 评审 P1-4 曾 +1 至 55；2026-12-09 走地第二批 strong-ded-washer-dryer 留顶贴墙新增 1 处，53→54
  // 重标后门洞/墙线移动，8 条新穿点归「过门头穿梁」survey 项（见 report.md 清单）。
  // 2026-12-02 设计变更：22→23（+1：主卧北墙新通顶衣柜盖住 w_mbath_south 实墙段，
  // strong-power-mbath-service 末段改道经主卫门洞 d_mbath 上方过梁带穿南墙，穿点 (1.55,2.00)
  // 落在门洞跨度内 0.00m、标高 2.55m 在门头 2.45m 之上，属过门头穿梁 survey 项，量房后消）。
  // 2026-12-02 外机迁移：23→24 的阳台门头穿孔随 refrigerant-trunk 改穿 w_kit_west 消失，
  // 回到 23；新穿点不是门洞，仍按普通实体墙穿孔复核。
  // 2026-12-04 主卫南墙回退 600mm：穿点随墙线南移，5 条原穿点落入门洞/门头净距带，23→28（量房后复核）。
  penetration_door_clearance: 22, // 2026-12-28 修书房空调穿柜：strong-ac-parent 过 d_study 门头 +1，21→22； // 2026-12-07 成品门框口径：31→29（strong-power-living、condensate-living 两条旧 0.14m 警告移出 0.15m 圈；strong-floor-rooms-child-bed 新入 must_fix）；同日全屋筒灯评审叠加后重算 29→25；2026-12-09 立管按图纸回填、冷凝水改排北平台后实算 25→21
  shear_wall_penetration: 6, // 2026-12-06 走地整改落地：5→6——入户花园开关、插座两条走顶支线为绕开电梯井，在井道以北各正交穿 w_be_north 一次（+2，inferred 剪力墙）；旧开关支线穿 w_cent_south 的 1 处随改线消失（−1）。穿点标高 2.55，套管与筋位交底前复核，量房后随墙体结构确认复判
  // 2026-12-03 两卫热水/回水改走西墙服务带，w_mbath_east 东侧 1.45m 平行段新增 2 条量房警告。
  // 2026-12-09 立管按图纸回填：主卫排水折线贴剪力墙段新增 1 处，实算 4→5。
  // 2026-12-10 床边对称性核查：客房北床头灯控供电路线 strong-light-bedrooms-study-guest-bed-n 贴 w_east_upper
  // 平行 1.319m（>1.0m 阈值），实算 5→6；口径与南半支 1.425m 段同源（贴墙竖槽+扫筋+薄底盒），未放宽标准。
  // 2026-12-13 合并 landing 主卧梳妆台/床头双联重排：新增 1 条贴 w_mb_east 剪力墙平行敷设（梳妆台插座支路），
  // 实算 6→7；口径与既有贴墙竖槽+扫筋+薄底盒同源，未放宽标准。
  // 2026-12-14 合并客厅半去客厅化/玄关改造：strong-light-entry-night-guest-door 竖升段贴 w_cent_south
  // （洞洞板背后）平行敷设 1 处，实算 7→8；口径不变，仍按贴墙竖槽+扫筋+薄底盒交底复核。
  shear_wall_parallel_route: 9, // 2026-12-16 业主裁定：strong-light-dining-switch-entrance 沿 w_cent_south 剪力墙平行 1.69m（8→9）
  route_insulation_unverified: 6, // 2026-12-09 客卫冷凝水候选点删除后实算 7→6
  inline_endpoint_without_point_anchor: 4, // 2026-12-09 作废冷凝水候选点删除后实算 5→4
};
// envelope 分桶分码上限（现值即上限；verify:mep 全上下文配额。realContext 与无 layout
// 用例各有单独立上限，见 REAL_CONTEXT_ENVELOPE_CEILINGS / NO_LAYOUT_ENVELOPE_CEILINGS）。
// 2026-11-14 全带泵重画：route_overlap 39→53（五管终端汇流 +9、儿童房 must_fix→envelope
// 迁移 +2、餐厅末段 jog 贴 x=6.70 浴霸/客卫强电轴 +2、客厅西行段贴餐厅送风 +1；其余 6 处
// 起点共享锚点重叠为改写措辞、净 0）、nonphysical_route 8→11（主卧/书房/儿童房改 candidate
// +3）、route_overlap_declared_trunk 14→11（R25 汇流节点删除 −3）、unsupported_span 2→0
// （客厅 3.82m / 餐厅 0.44m 斜段消除）。
// 2026-11-16 强电关系化：route_overlap 53→48（strong-light-child 斜段拆分后其 5 处近似包络
// 重叠消失，同步收紧上限）、route_clearance_unverified 35→38（gap-2 斜段拆分后同批 21 条
// 路线内实例 +3）；同日并行改动：route_overlap 48→49（strong-power-parent-child-childbed
// 段几何调整，与 condensate-master 新增 1 处）。
// 2026-11-17 量价算法审计 D4：route_overlap_declared_trunk 11→16（立管补 0.82m 后，
// 回水三通 4 处 + 客卫冷热汇流 1 处由 must_fix 转声明警告；envelope route_overlap
// 同批 45→49 为热水需求路由与干管末段重叠的 4 处新警告，现值即上限、不另抬）。
// 2026-11-27 量房回填 PR #270：route_overlap 49→50（净 +4：新增 7 处、消失 3 处）。
// 新增 7 处——weak-ap-master 标高 2.51→2.65 升入冷凝/送风带 +3（condensate-master seg#4、
// condensate-parent seg#5、supply-air-dining seg#1）；condensate-child 改道 +2
// （strong-ded-bathheaters-gbath seg#4、strong-power-gbath seg#4）；主卧灯位改道 +2
// （condensate-master seg#1 / strong-light-bedrooms-master-bed-north seg#3、
// strong-light-master seg#4 / condensate-master seg#2）。消失 3 处——主卫洗手台改道
// （drain-mbath-vanity-to-riser / water-hot-water-mbath-requirement）、儿童房空调与
// 送风改道（strong-ac-child / return-air-child、supply-air-child / child-door）。
// 三口径（无 layout / realContext / verify:mep 全上下文）实测均为 50，共享上限同步抬至 50。
// 2026-11-27 自家设计走一轮：route_overlap 50→54（儿童房末端组北移 0.5m 至
// z=3.5，儿童房 4 处新重叠：condensate-child vs strong-light-bedrooms-child-door、
// strong-ac-child vs return-air-child、strong-light-child vs supply-air-child、
// supply-air-child vs strong-light-bedrooms-child-door；三口径实测均为 54，
// 共享上限同步抬至 54）。
// 2026-11-28 业主裁定 9 条：route_overlap 54→75（净 +21：envelope 新增 23、消失 2）。
// 新增 23 处——B3 两排末端北移 0.0475m 至吊顶带新中心（探针 D 均值须等于带中心
// 4.8775，回风行落到 4.6775）+19：回风立管 #4 与客厅北缘强电干线（z=4.6，
// 中心距 0.078m，风管包络擦过线管）16 处（两回风 × 客卧/儿童房电源三线 +
// 入户灯/客厅灯/书房灯/花园电源/客厅电源五线）+ 回风 jog #2 与冷媒干线/支管
// （中心距 0.127m）3 处；A4 主卧热水支管改走柜下垫层 +2（与主卫冷水干管同线
// x=2.8 共线 1 处、立管与洗手台排水在龙头点 (2.8,0.535) 相交 1 处，均为同一
// 龙头点的建模共点，实施工艺上冷热水并行敷设、立管走墙内槽）；A5 洗碗机插座
// 东移 20cm 至 x=9.5 +1（与厨房冷水干线在插座点相交）；A1 灯线管下沉后冷凝水
// 相交段号重编 +1。消失 2 处——A1 灯线管下沉绕开风管（supply-air-child /
// child-door 中心距 0.029m 消失）、冷凝水/灯线管旧段号 1 处。另 must_fix 侧
// route_overlap 净 0（A5 净水器支管 +1、A3 弱电改道 −1 相抵），上限不动。
// 三口径（无 layout / realContext / verify:mep 全上下文）实测均为 75，共享上限同步抬至 75。
// 2026-11-28 家具/走线委托实施：route_overlap 75→77（净 +2）。新增 2 处——夜灯插座
// strong-light-entry-night-mid 改走吊顶：走廊轴 corridor_axis（z=4.6）东行段（segment #2）
// 与回风管 return-air-living / return-air-dining 的 segment #4 各 1 处（中心距 0.078m，
// 与 B3 回风行北移后 16 处同口径：平面包络擦过、标高分离——线管 y=2.55、回风管 y=2.72，
// lint 按平面包络近似报重叠，实为上下层错开）；儿童房书桌插座 strong-power-child 改走吊顶
// 未新增重叠（边吊内西行与沿墙北行段与既有儿童房管线无包络相交）。三口径实测均为 77，
// 共享上限同步抬至 77。
const ENVELOPE_CEILINGS: Readonly<Record<string, number>> = {
  // 2026-11-30 阶段 3.9 实测现值（重标 + MEP 跟随；各 code 的 disposition 见台账/report）。
  // 2026-12-03 厨房/两卫路由重画后，正常 overlap 警告 76→82；新增实例均为同层近似包络或需求支路交叉，逐条见 verify:mep 输出。
  route_overlap: 100, // 2026-12-26合入前分诊：手册修正回风功能中心东移x11.4825，端点竖降段与refrigerant-dining seg#2包络近距（中心距0.123m）新增route_overlap×1，99→100、envelope桶169→170、warnings300→301（与手册修正前5cb826e2逐条diff仅此一条）；同轮删return-air-dining冗余vertical_to步（落点与端点连续重复），supply_return_overlap计数伪影随之消失。此前2026-12-25分层变体走线段高同高化51→99按实算登记；2026-12-18 台式烤箱专线挪东墙末段+1；2026-12-16 合并后按实算 89（并入 master 删四条弱电后）； 2026-12-06 走地整改落地 81→70；2026-12-09 六台内机冷凝水改排北平台、立管按图纸回填后实算 70→95（与 verify:mep envelope 桶同值，逐条见台账）
  // 2026-12-05 客厅浅口字顶与筒灯路由：新增东西边吊/玄关重布点后，近似净空复核 24→25；
  // 新增项为 strong-light-living-east-downlights 与送回风管的近似包络，按既有 warning 口径显形登记。
  route_clearance_unverified: 18, // 2026-12-16 零承重墙开孔改道 17→18 按实算放宽；上一态： 2026-12-16 合并后按实算 17； 2026-12-09 冷凝水改排北平台后实算 21→20
  // 2026-11-30 阶段 3.9：厨房水槽/洗碗机排水共段声明 shared_trunk_with，13→14。
  // 2026-12-01 Grok blocking 修复：机器人仓排水接入厨房共用主管，14→16。
  // 2026-12-03 厨房水槽西迁、机器人西移后共段关系重画，16→15（收紧）。
  route_overlap_declared_trunk: 22, // 2026-12-26 入户花园给水两条 candidate（water-garden-cold-a/b）与冷水干管 water-v1-entry-to-gbath-cold 垫层共段、A/B 互指：shared_trunk_with 声明重叠 +3（19→22，实测逐条为 a↔干管、b↔干管、a↔b）；2026-12-17 合并 #313 幕墙橱柜柜排南移，厨房排水共段交叠 +1，18→19；2026-12-16 入户水改烟道井北侧、入户阀线与进水/热水干管北墙共段声明 +3，15→18； // 2026-12-16 主卫台盆冷热水显形共段声明 +4，11→15；2026-12-09 作废 DN32 主管删除后实算 14→11
  // 2026-12-02 外机迁移：strong-ac-outdoor 与 refrigerant-trunk 的新北平台段穿过
  // kitchen_north_bay，两条均已显式声明 sill_crossings，7→9（按声明套管复核）。
  // 2026-12-03 主卫换位与西南低反坎合并后，声明套管穿越 9→10；按声明复核，不升级 error。
  // 2026-12-04 厨房墙插专线声明穿越 kitchen_north_bay，10→15（按声明套管复核，不升级 error）。
  // 2026-12-13 合并 landing 主卧家具/点位重排：梳妆台插座支路补 bedroom_se_south_bay 套管穿越声明 +1，实算 23→24。
  bay_sill_crossing_declared: 25, // 2026-12-16 主卫淋浴筒灯改西下飘窗底明装 +1 // 2026-12-09 客房床北移 1.05m：床头开关供电路补 bedroom_se_south_bay 套管穿越声明 +1（22→23）；此前 2026-12-07 全屋筒灯评审 32→17、2026-12-09 冷凝水改排北平台穿厨房北飘窗带 17→22
  // 2026-12-06 邻户图退役：参考梁约束由邻户图 9 条换成自家图 5 条，9→5（收紧）。
  reference_constraint_uncertain: 5,
  // 2026-12-04 主卫南墙回退+口袋门改平开：浴霸/给水候选路由跨新墙线，两条既有需求转 candidate。
  // 远端作废冷凝水候选路线删除 13→12；本分支 B1 加 flue/gas 2 条 candidate 路线 12→14。实算值待 test 输出校正。
  nonphysical_route: 15, // 2026-12-26 入户花园给水两条 candidate（water-garden-cold-a/b）进显形集：名义中心线重合、coincident 合并只出一行 +1，14→15；2026-12-04 主卫南墙回退+口袋门改平开：浴霸/给水候选路由跨新墙线，两条既有需求转 candidate。远端作废冷凝水候选路线删除 13→12；本分支 B1 加 flue/gas 2 条 candidate 路线 12→14。实算值待 test 输出校正。
  // 2026-12-03 给水正交化后仅剩 1 条既有需求斜升，3→1（收紧）。
  route_not_orthogonal: 1,
  route_furniture_collision: KNOWN_ENVELOPE_COLLISIONS.length, // 由实例清单长度派生——登记新实例即同步抬上限，不另填数（与 must_fix 侧同口径）
  supply_return_overlap: 5, // 2026-12-16 四间卧室书房下出风支管与回风管包络相交（点锚近似项），1→5
  unsupported_span: 6, // 2026-12-09 六条冷凝水支管改排北平台后实算 1→6（沿冷媒主管轴的新悬空段）
};
// 无 layout 用例的 survey / envelope 单独立上限（与 must_fix 同一 Codex 三审 major）：
// 门洞 / 剪力墙 / 依托 / 参照约束类警告需要 layout 或上下文才运行，本口径下必须为 0，
// 否则墙检查漏进无 layout 口径会静默通过（旧总数钉死值本会拦下这种漂移）。
const NO_LAYOUT_SURVEY_CEILINGS: Readonly<Record<string, number>> = {
  ...SURVEY_CEILINGS,
  penetration_door_clearance: 0,
  shear_wall_penetration: 0,
  shear_wall_parallel_route: 0,
};
const NO_LAYOUT_ENVELOPE_CEILINGS: Readonly<Record<string, number>> = {
  ...ENVELOPE_CEILINGS,
  bay_sill_crossing_declared: 0,
  reference_constraint_uncertain: 0,
  route_furniture_collision: 0,
  unsupported_span: 0,
};
// realContext 用例的 envelope 单独立上限（Codex 五审 major）：realContext() 不传 furnitureVolumes，
// 家具碰撞码本口径下必须为 0；复用全上下文配额会让这类检查漏进来时静默通过（旧分码 deepEqual
// 本要求其不存在）。完整配额只用于 verify:mep 全上下文。
// 2026-12-05 厨房无主灯：realContext() 改带 baySills（(f) 飞线依托读台体，缺它厨房 6 条路线假性飞线），
// bay_sill_crossing_declared 因此与全上下文同值、改用 ENVELOPE_CEILINGS 的上限；「无台体上下文时
// 不得凭空出飘窗码」改由 (f) 台体依托规则测试直接断言。
const REAL_CONTEXT_ENVELOPE_CEILINGS: Readonly<Record<string, number>> = {
  ...ENVELOPE_CEILINGS,
  route_furniture_collision: 0,
};
// 无依托段总数上限（must_fix ≤9 + envelope ≤0；只许减少）。
// 2026-11-14 全带泵重画 10→6（客厅/餐厅斜段与主卧/书房竖直段共 4 条消除）。
// 2026-11-16 强电关系化 6→9（gap-2 斜段拆分新增 3 条：strong-light-master、
// strong-light-bedrooms-master-bed-north、strong-light-bedrooms-child-door）。
// 2026-12-01 最终：2 条 must_fix + 1 条 envelope = 3 条；refrigerant-trunk 已由显式支架消音。
// 2026-12-09 六台内机冷凝水改排北平台：六条支管沿冷媒主管轴的新悬空段各 1 条，
// 实算 3→7（must_fix 1 条 duct-hood-to-flue 0.50m + envelope 6 条 2.17–2.24m）。
const UNSUPPORTED_SPAN_CEILING = 7;
// 最长无依托段上限（只许缩短；增长须显式登记并写清原因）。
// 2026-11-14 全带泵重画 3.82m→2.04m（客厅 3.82m 斜段消除）。
// 2026-11-28 家具/走线委托实施：2.04→2.05——儿童房书桌插座 strong-power-child 改走吊顶后
// 其 2.04m 无依托段消除（新吊顶路径全程有依托），但夜灯插座 strong-light-entry-night-mid
// 改走吊顶后、由边吊 2.55m 竖直下引至半高柜东脸插座 0.30m，2.05m 竖直段无依托（lint 不建模
// 家具为依托，物理上贴柜面、有柜体依托；见该路由 reason 登记的已知缺口），成为新的最长段。
// 该 2.05m 为柜面插座吊顶供线的固有值（层高 2.55→插座 0.30），无法再缩短而不改设计。
// 2026-11-30 阶段 3.9 最终：strong-power-garden 3.96m 已改线消除；剩余最长为
// strong-power-parent 2.37m（主线既有路线，随重标几何实测显形，owner/trigger 见 route reason）。
// 2026-12-05 厨房无主灯：2.37→2.04。(f) 飞线依托新认「路线已声明 sill_crossings 的台体内」为依托后，
// strong-power-parent 末段 z 8.51–8.81 落在它自己声明的 study_south_bay 套管穿越段内，最长段 2.37→1.97m；
// 现最长为 condensate-living-dining-trunk 的 2.04m 竖直段（envelope 桶，未变）。只许缩短，收紧以锁住。
// 2026-12-09 最长无依托段：condensate-dining 2.24m（改排北平台后新悬空段），旧 2.04m 作废。
const LONGEST_UNSUPPORTED_SPAN_CEILING_M = 3.48; // 2026-12-16 零承重墙开孔：冷凝经门洞开口降标高段无吊顶依托、最长 3.48m，须局部包管/吊杆深化（guidance §2.6）
function assertKnownRouteIds(routes: ReadonlyArray<{ id: string }>, where: string): void {
  for (const route of routes) {
    assert.ok(KNOWN_ROUTE_IDS.has(route.id), `${where} 出现未登记的新路线 ${route.id}：须显式登记并写清原因`);
  }
}
function assertKnownWarningCodes(issues: ReadonlyArray<{ code: string }>, where: string): void {
  for (const issue of issues) {
    assert.ok(KNOWN_WARNING_CODES.has(issue.code), `${where} 出现已知待决集合外的新警告代码 ${issue.code}：须显式登记并写清原因，不得静默扩表`);
  }
}
function assertBucketCeilings(codes: ReadonlyArray<{ code: string; count: number }>, ceilings: Readonly<Record<string, number>>, where: string): void {
  for (const { code, count } of codes) {
    const ceiling = ceilings[code];
    assert.ok(ceiling !== undefined, `${where} 出现已知待决集合外的新代码 ${code}：须显式登记并写清原因`);
    assert.ok(count <= ceiling, `${where} 代码 ${code} 由上限 ${ceiling} 增至 ${count}：须显式登记并写清原因`);
  }
}

function sample(route: Record<string, unknown>) {
  return MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes: [route] });
}

test('real MEP configuration lints without false errors and reports warnings structurally', () => {
  const result = lintMepCoordination(config, sources);
  // 规则断言：路线 id 必须是已登记集合的子集（新路线即 fail；删路线不 fail）；lint 不得丢路线。
  assertKnownRouteIds(config.routes, 'real MEP config');
  for (const id of REQUIRED_FLOOR_ROUTE_IDS) assert.ok(config.routes.some((route) => route.id === id), `缺失既定走地路线 ${id}`);
  assert.equal(result.counts.routes, config.routes.length, 'lint 不得丢路线');
  assert.equal(result.counts.resolvedRoutes, result.counts.routes, '所有路线都必须解析出端点，悬空路线即 fail');
  const buckets = bucketsOf(result);
  // 规则断言：error 代码必须是已知待决集合的子集，分码不得超过上限；总数随几何变是正常的，不再钉死。
  assertKnownMustFixCodes(result.errors, 'no-layout harness');
  // 本口径无 layout：用单独立上限——墙 / 剪力墙 / 依托类代码置 0，漏进来的墙检查即 fail。
  assertMustFixCeilings(buckets.must_fix_before_briefing.codes, NO_LAYOUT_MUST_FIX_CEILINGS, 'no-layout must_fix 分桶');
  assert.equal(result.warnings.filter((issue) => issue.code === 'hvac_coverage_missing').length, 0);
  assert.equal(result.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified' && issue.routeId === 'strong-power-living-center'), false,
    'a floor-branch candidate is not compared against ceiling finish heights; its supports remain checked in 3D');
  // 当前无 layout：通用正交规则仍运行；墙、幕墙与剪力墙规则需要 layout 才运行。
  // 规则断言：警告代码必须是已知待决集合的子集；总数随几何变是正常的，不再钉死。
  assertKnownWarningCodes(result.warnings, 'no-layout harness');
  assertBucketCeilings(buckets.survey_dependent.codes, NO_LAYOUT_SURVEY_CEILINGS, 'no-layout survey 分桶');
  assertBucketCeilings(buckets.envelope_approximation.codes, NO_LAYOUT_ENVELOPE_CEILINGS, 'no-layout envelope 分桶');
  assert.equal(Object.values(buckets).reduce((sum, bucket) => sum + bucket.count, 0), result.errors.length + result.warnings.length);
  for (const bucket of Object.values(buckets)) assert.equal(bucket.count, bucket.codes.reduce((sum, entry) => sum + entry.count, 0));
  assert.ok(!result.warnings.some((issue) => issue.code === 'supply_return_overlap')) // 2026-12-17 内机移门头上方后送回风重叠清零;
  assert.ok(result.warnings.some((issue) => issue.code === 'nonphysical_route'));
  const balcony = config.routes.find((r) => r.id === 'drain-balcony')!;
  assert.equal(balcony.from_height, 0.613); // 2026-12-14 洗烘并排：墙排改挂 w_balc_south 北脸 (6.0005,1.200)，北行 0.85m+东行 0.4995m=1.3495m，2% 坡需 26.99mm 落差（旧 0.6085/1.1245m 作废）
  assert.equal(balcony.to_height, 0.586);
});

test('missing power relation remains a coverage finding without an equivalent endpoint route', () => {
  const withoutMasterPower = {
    ...config,
    routes: config.routes.filter((route) => route.id !== 'strong-ac-master'),
  };
  const result = lintMepCoordination(withoutMasterPower, sources);
  // hvac_coverage_missing 属 must_fix 桶，DEC-2026-10-17-R19 起进 errors[]（旧断言查 warnings 已失效）
  assert.ok(result.errors.some((issue) => issue.code === 'hvac_coverage_missing' && issue.routeId === 'indoor_master'));
});

test('self-connection is warning for pending requirement and error when confirmed', () => {
  const pending = lintMepCoordination(sample({ id: 'same', layer: 'drainage', status: 'pending', source_status: 'design_requirement', from: { x: 1, z: 1 }, to: { x: 1, z: 1 }, via: [] }), sources);
  assert.ok(pending.errors.some((i) => i.code === 'degenerate_requirement')); // must_fix 桶，R19 起进 errors[]
  const confirmed = lintMepCoordination(sample({ id: 'same', layer: 'drainage', status: 'confirmed', source_status: 'plan_supported', from: { x: 1, z: 1 }, to: { x: 1, z: 1 }, via: [] }), sources);
  assert.ok(confirmed.errors.some((i) => i.code === 'confirmed_self_connection'));
});

test('dimension semantics, missing gravity slope, and complete via route overlap are linted', () => {
  const result = lintMepCoordination(sample({ id: 'duct', layer: 'supply_air', status: 'pending', from: { x: 0, z: 0 }, via: [{ x: 1, z: 0, y: 2 }], to: { x: 2, z: 0 }, diameter: 0.2 }), sources);
  assert.ok(result.errors.some((i) => i.code === 'diameter_not_for_duct')); // 三条均属 must_fix 桶，R19 起进 errors[]
  assert.ok(result.errors.some((i) => i.code === 'duct_dimension_incomplete'));
  const gravity = lintMepCoordination(sample({ id: 'gravity', layer: 'drainage', status: 'pending', source_status: 'plan_supported', method: 'gravity_floor_drain', from: { x: 0, z: 0 }, to: { x: 1, z: 0 }, diameter: 0.075 }), sources);
  assert.ok(gravity.errors.some((i) => i.code === 'gravity_slope_pending'));
  const explicitGravity = lintMepCoordination(sample({ id: 'gravity-explicit', layer: 'drainage', status: 'pending', source_status: 'plan_supported', method: 'gravity_floor_drain', flow_direction: 'downstream', from_height: 0.1, to_height: 0.2, from: { x: 0, z: 0 }, to: { x: 1, z: 0 }, diameter: 0.075 }), sources);
  assert.ok(explicitGravity.errors.some((i) => i.code === 'gravity_direction_height_conflict'));
  const crossing = lintMepCoordination(sample({ id: 'cross', layer: 'strong_power', status: 'confirmed', source_status: 'plan_supported', diameter: 0.05, from_height: 2, to_height: 2, from: { x: 0, z: 0, y: 2 }, via: [{ x: 1, z: 0, y: 2 }], to: { x: 2, z: 0, y: 2 } }), sources);
  assert.ok([...crossing.errors, ...crossing.warnings].some((i) => i.code === 'round_dimension_missing') === false);
});

test('rectangular ducts require width, depth, and height while round routes use diameter', () => {
  const rectangular = lintMepCoordination(sample({ id: 'rect', layer: 'supply_air', status: 'pending', method: 'rectangular', width: 0.3, depth: 0.2, height: 0.15, from: { x: 0, z: 0, y: 2 }, to: { x: 1, z: 0, y: 2 } }), sources);
  assert.equal(rectangular.warnings.some((i) => i.code === 'duct_dimension_incomplete'), false);
  const round = lintMepCoordination(sample({ id: 'round', layer: 'refrigerant', status: 'pending', diameter: 0.03, from: { x: 0, z: 0, y: 2 }, to: { x: 1, z: 0, y: 2 } }), sources);
  assert.equal(round.warnings.some((i) => i.code === 'round_dimension_missing'), false);
});

test('same-anchor supply and return overlap is warning, while separated heights do not overlap', () => {
  const overlap = MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes: [
    { id: 'supply', layer: 'supply_air', status: 'inferred', source_status: 'preliminary', method: 'rectangular', width: 0.3, depth: 0.2, from_height: 2.68, to_height: 2.68, from: 'indoor_living', via: [{ x: 1, z: 0, y: 2.68 }], to: { x: 2, z: 0, y: 2.68 } },
    { id: 'return', layer: 'return_air', status: 'inferred', source_status: 'preliminary', method: 'rectangular', width: 0.3, depth: 0.2, from_height: 2.70, to_height: 2.70, from: 'indoor_living', via: [{ x: 1, z: 0, y: 2.70 }], to: { x: 2, z: 0, y: 2.70 } },
  ] });
  const overlapResult = lintMepCoordination(overlap, sources);
  assert.equal(overlapResult.errors.some((i) => i.code === 'supply_return_overlap'), false);
  assert.ok(overlapResult.warnings.some((i) => i.code === 'supply_return_overlap'));
  const separated = structuredClone(overlap);
  separated.routes[1].from_height = 3;
  separated.routes[1].to_height = 3;
  separated.routes[1].via[0].y = 3;
  const separatedResult = lintMepCoordination(separated, sources);
  assert.equal(separatedResult.warnings.some((i) => i.code === 'supply_return_overlap'), false);
});

test('coincident requirement/candidate emits one clear finding', () => {
  const result = lintMepCoordination(sample({ id: 'same-candidate', layer: 'water_supply', status: 'pending', source_status: 'design_requirement', from: { x: 1, z: 1 }, to: { x: 1, z: 1 }, via: [] }), sources);
  const routeFindings = [...result.errors, ...result.warnings].filter((i) => i.routeId === 'same-candidate');
  assert.equal(routeFindings.filter((i) => i.code === 'degenerate_requirement').length, 1); // must_fix 桶，R19 起在 errors[]
  assert.equal(routeFindings.some((i) => i.code === 'nonphysical_route'), false);
});

test('shared trunk and branch overlap is excluded from normal route-overlap warnings', () => {
  const shared = MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes: [
    { id: 'trunk', layer: 'refrigerant', status: 'inferred', source_status: 'preliminary', diameter: 0.03, from: { x: 0, z: 0, y: 2 }, to: 'indoor_living' },
    { id: 'branch', layer: 'refrigerant', status: 'inferred', source_status: 'preliminary', diameter: 0.02, from: 'indoor_living', to: { x: 1, z: 0, y: 2 } },
  ] });
  const result = lintMepCoordination(shared, sources);
  assert.equal(result.warnings.some((i) => i.code === 'route_overlap'), false);
});

test('verify:mep JSON has stable result and exit contract', () => {
  // DEC-2026-10-17-R19/R20 契约：must_fix 清零前 verify:mep 以 exit=1 退出（8aef523 起 must_fix 桶
  // 升级为 error），execFileSync 会把非零退出抛成异常——这里显式接住并钉住 exit code，
  // 让「JSON 结构稳定 + 计数显形 + 退出码契约」三条都仍然被断言，而不是回退成不跑。
  let status: number | undefined;
  let output = '';
  try {
    output = execFileSync('npx', ['tsx', 'scripts/verify/mep/verify-mep-lint.ts', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    status = 0;
  } catch (error) {
    status = (error as { status?: number }).status;
    output = (error as { stdout?: string }).stdout ?? '';
  }
  const result = JSON.parse(output) as { errors: unknown[]; warnings: unknown[]; counts: { errors: number; warnings: number; routes: number }; categories: Record<string, { count: number; codes?: Array<{ code: string; count: number }> }> };
  assert.ok(Array.isArray(result.errors));
  assert.ok(Array.isArray(result.warnings));
  // F4：退出码按 JSON 实际 errors 是否非空动态断言——must_fix 清零后 exit 0 属预期，
  // 错误仍存在时必须 exit 1（生产契约：scripts/verify/mep/verify-mep-lint.ts 末尾
  // `if (result.errors.length > 0) process.exitCode = 1`）。现值 errors 91 条，仍断言 exit 1。
  assert.equal(status, result.errors.length > 0 ? 1 : 0, `verify:mep 退出码须与 errors 是否非空一致：errors ${result.errors.length} 条时应 exit ${result.errors.length > 0 ? 1 : 0}，实际 ${status}`);
  // Codex 二审 major：删掉钉死总数后 JSON 汇总字段 counts.errors / counts.warnings 再无人读，
  // 汇总算错会静默通过。补内部一致性断言（汇总 == 数组长度），不是钉死总数：总数随几何变仍自由，
  // 但汇总与数组不一致即 fail。
  assert.equal(result.counts.errors, result.errors.length, 'verify:mep JSON 汇总 errors 须等于 errors 数组长度（汇总错算即 fail）');
  assert.equal(result.counts.warnings, result.warnings.length, 'verify:mep JSON 汇总 warnings 须等于 warnings 数组长度（汇总错算即 fail）');
  // 2026-12-10 合并树实算：HEAD 主卧吸顶灯移位 (1.70,6.00)→(2.90,6.85) 清掉 strong-light-bedrooms-master-bed-north
  // 起点 route_overlap 1 条；远端走地第二批清掉 washer/refrigerant-trunk 共段 route_overlap 1 条。
  // 门框净距项 strong-floor-rooms-child-bed@d_bnw（0.0645m）保留；两侧独立减量同在合并树，21→18。
  assert.equal(result.counts.errors, 0, 'verify:mep errors 应为 0（2026-12-16 走线修复清零末 16 条：route_overlap 14 + suppressed_wall_crossing 1 + penetration_door_clearance 1，插座开关与空调吊顶位置未动）');
  // 2026-12-10 合并树重算：门洞口径基线 263 − 全屋筒灯评审 19 − 主卧灯位重算 2 + 远端走地/删点/热水器等净增量后实算 254。
  // 2026-12-10 床边对称性核查：客房北床头灯控新增路线贴剪力墙 1.32m，shear_wall_parallel_route +1，253→254。
  // 2026-12-11 全屋排查（客房窗帘装不上）：书房/客房南飘窗降轨、两处深盒改薄盒，两条窗帘电源末段下引点随点位落到薄盒下方，
  // ceiling_clearance_unverified 54→52（survey 桶 92→90），总 warning 254→252；errors 18 不变（error 集合逐条 diff 一致）。
  // 2026-12-11 业主裁定 sock_parent_curtain 改盒内绝对点位：书房供电路线补 study_south_bay 套管声明，
  // bay_sill_crossing_declared 22→23、envelope 桶 162→163、总 warning 252→253；errors 18 不变（逐桶见 review-manifest）。
  // 2026-12-14 合并客厅半去客厅化/玄关改造：survey 桶 88→91（ceiling_clearance_unverified 50→52、shear_wall_parallel_route 7→8），
  // envelope 桶 163 与 must_fix 18 不变，总 warning 251→272；errors 仍为 18（逐桶见 review-manifest）。
  // 2026-12-14 室内点位与开关：CTRL-03 新增 strong-power-corridor-west-sensor-night 末段竖直下引在 ceiling_main_corridor footprint 内低于完成面（已登记①类），
  // ceiling_clearance_unverified 52→53、survey 桶 91→92、envelope 桶 163 不变，总 warning 254→255；errors 18 不变。
  // 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯及其支线 strong-light-living-east-down-4-branch（该灯 2026-12-11 roam3
  // 评审 P1-4 新增、无业主裁定在先）：支线末端下引 1 处低于完成面 hit 随路线删除，ceiling_clearance_unverified 53→52、
  // survey 桶 92→91、envelope 桶 163 不变，总 warning 255→254；errors 18 不变（逐桶见 review-manifest）。
  // 2026-12-15 合并 origin/master（客卫砌体柱，PR #288）：2026-12-14 客卫花洒端点移动在 envelope 侧 route_overlap −1 +2，
  // 两侧增量叠加后按合并树机器重算重钉（本分支侧 254→256、master 侧 251→252，逐桶见 review-manifest）。
  // 2026-12-16 走线修复：16 条 must_fix error 清零的同时 envelope route_overlap warning 91→84，总 warning 262→255（逐桶见 review-manifest）。
  // 2026-12-16 回退阳台孔洞借孔改道（PR #302）：热/回恢复 w_balc_south 墙脚共孔，route_overlap 83→84，总 warning 249→250。
  // 2026-12-16 删除入户花园退役给排水两点（rebase 合并树实算）：花园两条 requirement 路线删除后
  // envelope 桶 161→157，总 warning 250→246。
  // 2026-12-16 业主裁定删 weak-ap 与三条卧室弱电支线：weak-ap 两处 route_overlap warning 随路线删除，
  // envelope 桶 157→155，总 warning 246→244。
  assert.equal(result.counts.warnings, 301, 'verify:mep warnings 应为 301（2026-12-26合入前分诊：手册修正回风功能中心东移x11.4825，端点竖降段与refrigerant-dining seg#2包络近距（中心距0.123m）新增route_overlap×1，99→100、envelope桶169→170、warnings300→301（与手册修正前5cb826e2逐条diff仅此一条）；同轮删return-air-dining冗余vertical_to步（落点与端点连续重复），supply_return_overlap计数伪影随之消失。此前2026-12-25分层吊顶变体：ceiling_clearance74→96、route_overlap51→99、route_clearance6→5，231→300逐code实算；同日体验方案（42移玄关/71贴南立面，未定版）：42风管退化短接+71贴南立面、送回风via单拐点去重，route_overlap77→52、route_clearance16→6、ceiling_clearance75→74，268→231，逐code diff实算；此前268（2026-12-23 乙版上方浅柜：低位插座竖降段穿浅柜背板 +1 包络 warning，267→268；2026-12-23 西南角改带台面下柜、删台面上插座走线：270→267（机器实算）；2026-12-23 口袋门下线新增台面上插座走线+矮柜：ceiling_clearance/furniture_crossing 等 +3，master 实算 267→270（钉值 262 为既有漂移，本轮同步）；2026-12-19 v17 实算 267→264：survey 111 不变（ceiling 75→76、shear_wall_parallel 6→5）、envelope 156→153；2026-12-18 删主卫 bay 筒灯路线 strong-light-mbath-north/-corner 并新增两卫备用漫射灯点路线：逐条 diff 实算净 −4——删 north 减 bay_sill_crossing_declared 4 + penetration_door_clearance 1、删 corner 减 bay_sill 2，共 −7；新增 spare 两线 ceiling_clearance_unverified +2、strong-light-mbath-mirror 镜柜背 furniture_crossings 声明 route_furniture_collision +1，共 +3；survey 桶 110→111、envelope 桶 161→156，271→267；此前 271 = 2026-12-18 台式烤箱专线挪东墙柜下声明穿越+1，270→271；此前269（2026-12-17 内机移门头上方 271→269；2026-12-17 镜柜面光 ceiling_clearance +1、bay_sill +3，267→271；此前 267 = 2026-12-16 零承重墙开孔改道 256→271；上一态 256 = 2026-12-16 弱电不走吊顶删 weak-ap-master，264→256；上一态 264 = 2026-12-16 四间卧室书房下出风口支管 +4，175→179；上一态 175 = verify:mep warnings 应为 244（2026-12-16 删四条弱电路线后 envelope 157→155；此前 246 为删除花园两条 requirement 路线后 envelope 161→157；此前 250 为回退阳台孔洞借孔改道 route_overlap 83→84；此前 250 为水路穿承重墙整改后 shear 穿孔 4→1、贴墙平行 9→7；此前 255 为走线修复后；此前 262 为业主裁定新增 strong-light-dining-switch-entrance 与改 3 条走廊口路线后 +5 的钉值）');
  const errorCodeCounts: Record<string, number> = {};
  for (const issue of result.errors as Array<{ code: string }>) errorCodeCounts[issue.code] = (errorCodeCounts[issue.code] ?? 0) + 1;
  // 2026-12-16 走线修复后 error 侧为空：原 penetration_door_clearance（strong-floor-rooms-child-bed@d_bnw，
  // 穿点 x=4.90 落门洞内、距门框 0.0645m）已改走 x=4.65 实体墙段地面套管（距西门框 0.19m）清零。
  assert.deepEqual(errorCodeCounts, {});
  assertKnownRouteIds(config.routes, 'verify:mep');
  assert.equal(result.counts.routes, config.routes.length, 'verify:mep 路线数须与配置一致');
  // 规则断言取代钉死总数 124：error 代码必须是已知待决集合的子集；家具相关实例逐条落在清单里。
  // 总数随几何变是正常的（#116 删柜 −3、加柜 +2 即一例），不再钉死。
  const jsonErrors = result.errors as Array<{ code: string; message: string; routeId?: string }>;
  assertKnownMustFixCodes(jsonErrors, 'verify:mep');
  // F1：must_fix 家具碰撞按实例登记（helper 内含去重检查，防重复顶替登记与数量约束）。
  assertKnownCollisionInstances(jsonErrors, KNOWN_FURNITURE_COLLISIONS, 'verify:mep must_fix 家具碰撞');
  const actualInaccessible = jsonErrors
    .filter((issue) => issue.code === 'endpoint_inaccessible')
    .map((issue) => {
      const parsed = inaccessibleEndpointOf(issue);
      return `${issue.routeId}↔${parsed.pointId}↔${parsed.furnitureId}`;
    })
    .sort();
  const knownInaccessible = KNOWN_INACCESSIBLE_ENDPOINTS.map((entry) => `${entry.routeId}↔${entry.pointId}↔${entry.furnitureId}`).sort();
  for (const key of actualInaccessible) {
    assert.ok(knownInaccessible.includes(key), `verify:mep 出现已知待决清单外的新端点遮挡 ${key}：须显式登记并写清原因`);
  }
  // 各代码条数不得超过全上下文上限：家具移动会拖动挂载点位、改动路线几何（实测：通顶柜东移
  // 0.50m 使 route_not_orthogonal 27→28、unsupported_span 8→9），只断言代码子集会漏掉这类新增实例。
  const errorCounts = new Map<string, number>();
  for (const issue of jsonErrors) errorCounts.set(issue.code, (errorCounts.get(issue.code) ?? 0) + 1);
  assertMustFixCeilings([...errorCounts].map(([code, count]) => ({ code, count })), FULL_CONTEXT_MUST_FIX_CEILINGS, 'verify:mep');
  // 规则断言：警告代码必须是已知待决集合的子集，两桶分码不得超过上限；总数随几何变是正常的，不再钉死。
  assertKnownWarningCodes(result.warnings as Array<{ code: string }>, 'verify:mep');
  // F1：包络桶家具碰撞同样按实例登记——需求/候选路线在包络近似桶里报 warning，不进
  // errors；只读 errors 的旧写法会让包络实例的静默替换漏网（旧实例消失、新实例出现、
  // 总数仍为 2 时子集与上限同时通过）。不升级为 must_fix。
  const jsonEnvelopeCollisions = (result.warnings as Array<{ code: string; message: string; routeId?: string; category?: string }>)
    .filter((issue) => issue.code === 'route_furniture_collision' && issue.category === 'envelope_approximation');
  assertKnownCollisionInstances(jsonEnvelopeCollisions, KNOWN_ENVELOPE_COLLISIONS, 'verify:mep envelope 家具碰撞');
  const jsonSurveyCodes = result.categories.survey_dependent?.codes;
  assert.ok(jsonSurveyCodes, 'verify:mep JSON 须带 survey 分桶分码明细');
  assertBucketCeilings(jsonSurveyCodes, SURVEY_CEILINGS, 'verify:mep survey 分桶');
  const jsonEnvelopeCodes = result.categories.envelope_approximation?.codes;
  assert.ok(jsonEnvelopeCodes, 'verify:mep JSON 须带 envelope 分桶分码明细');
  assertBucketCeilings(jsonEnvelopeCodes, ENVELOPE_CEILINGS, 'verify:mep envelope 分桶');
  // F2：分桶内部一致性（同 no-layout / realContext harness 的分桶核算）：每桶 count ==
  // codes 计数之和，各桶合计 == errors + warnings 总数。不是钉死总数——现值（survey 98 /
  // envelope 128）只作参照，分桶汇总算错即 fail。
  for (const [bucketName, bucket] of Object.entries(result.categories)) {
    assert.ok(bucket.codes, `verify:mep JSON 分桶 ${bucketName} 须带分码明细`);
    assert.equal(bucket.count, bucket.codes.reduce((sum, entry) => sum + entry.count, 0), `verify:mep JSON 分桶 ${bucketName} 的 count ${bucket.count} 须等于分码计数之和`);
  }
  assert.equal(
    Object.values(result.categories).reduce((sum, bucket) => sum + bucket.count, 0),
    result.errors.length + result.warnings.length,
    'verify:mep JSON 各桶 count 之和须等于 errors + warnings 总数',
  );
});

// F1 永久反证：包络桶家具碰撞的“旧实例消失、新实例出现、总数不变”必须失败。
// 只断言数量上限（2）与只读 errors 的旧写法都会放过这种替换；实例身份 + 去重才拦得住。
// fixture 直接跑生产 lint：两条需求路线各穿入一个家具包络，均报 warning + envelope 桶。
test('envelope furniture collision swap fails even when the count stays the same', () => {
  const furnitureVolumes = [
    { id: 'fix-a', type: 'cabinet', bounds: { minX: 0, maxX: 1, minY: 0, maxY: 2, minZ: 0, maxZ: 1 } },
    { id: 'fix-b', type: 'cabinet', bounds: { minX: 2, maxX: 3, minY: 0, maxY: 2, minZ: 0, maxZ: 1 } },
  ];
  const requirementRoute = (id: string, x: number) => ({
    id, layer: 'strong_power', status: 'pending', source_status: 'design_requirement',
    diameter: 0.02, from_height: 1.0, to_height: 1.0,
    from: { x: x + 0.1, z: 0.5, y: 1.0 }, to: { x: x + 0.9, z: 0.5, y: 1.0 },
  });
  const swapped = lintMepCoordination(MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes: [
    requirementRoute('req-a', 0),
    requirementRoute('req-b', 2),
  ] }), sources, { furnitureVolumes });
  const envelopeCollisions = swapped.warnings.filter((issue) => issue.code === 'route_furniture_collision' && issue.category === 'envelope_approximation');
  assert.equal(envelopeCollisions.length, 2, 'fixture 须产生两条包络桶家具碰撞');
  // 只登记第一条、第二条是新实例：总数仍为 2，但身份检查必须失败。
  assert.throws(
    () => assertKnownCollisionInstances(envelopeCollisions, [{ routeId: 'req-a', furnitureId: 'fix-a' }], 'swap fixture'),
    /新家具碰撞/,
  );
  // 两条都登记：通过。
  assert.doesNotThrow(() => assertKnownCollisionInstances(envelopeCollisions, [
    { routeId: 'req-a', furnitureId: 'fix-a' },
    { routeId: 'req-b', furnitureId: 'fix-b' },
  ], 'swap fixture'));
  // 同一实例出现两次：子集与数量上限都拦不住，必须由去重断言失败。
  assert.throws(
    () => assertKnownCollisionInstances([envelopeCollisions[0], envelopeCollisions[0]], [{ routeId: 'req-a', furnitureId: 'fix-a' }], 'duplicate fixture'),
    /重复/,
  );
  // 旧实例消失：空集通过（问题已清是好事）。
  assert.doesNotThrow(() => assertKnownCollisionInstances([], [{ routeId: 'req-a', furnitureId: 'fix-a' }], 'cleared fixture'));
});

test('furniture_crossings 声明让设备/井体内穿行成为显式包络依托；未声明仍报飞线', () => {
  // 2026-12-16 装饰罩退场，改烟机吊柜带 kitchen.cabinet_hood_band（cabinet_base，bbox x[10.3705,10.8655] z[-0.215,0.850] y[1.923,2.50]）。
  const furnitureVolumes = [{ id: 'kitchen.cabinet_hood_band', type: 'cabinet_base', bounds: { minX: 10.3705, maxX: 10.8655, minY: 1.923, maxY: 2.5, minZ: -0.215, maxZ: 0.85 } }];
  const context = {
    layout: { rooms: [], vertices: [], openEdges: [], walls: [] } as unknown as ResolvedLayout,
    furnitureVolumes,
  };
  const route = {
    id: 'duct-test', layer: 'kitchen_exhaust', status: 'inferred', source_status: 'proposed',
    diameter: 0.18, from_height: 1.923, to_height: 2.62,
    from: { x: 10.7255, z: 0.365, y: 1.923 }, to: { x: 10.7255, z: 0.365, y: 2.62 },
  };
  const undeclared = lintMepCoordination(sample(route), sources, context);
  assert.ok(undeclared.errors.some((issue) => issue.code === 'unsupported_span'), '未声明包络依托时竖升段必须报飞线 error');
  assert.ok(undeclared.errors.some((issue) => issue.code === 'route_furniture_collision'), '未声明时实体包络穿行仍须报 error');
  const declared = lintMepCoordination(sample({ ...route, furniture_crossings: ['kitchen.cabinet_hood_band'] }), sources, context);
  assert.equal(declared.errors.some((issue) => issue.code === 'unsupported_span'), false, '显式声明后设备包络内段算依托');
  const collision = declared.warnings.find((issue) => issue.code === 'route_furniture_collision');
  assert.ok(collision);
  assert.equal(collision.category, 'envelope_approximation');
  assert.match(collision.message, /explicitly declared furniture_crossings/);
});

// ── 结构墙 / 梁碰撞规则（2026-09-01）──

function wallContext(wall: Record<string, unknown>, constraints?: MepLintLayoutContext['referenceConstraints']): MepLintLayoutContext {
  return {
    layout: { rooms: [], vertices: [], openEdges: [], walls: [{ id: 'w_test', x1: 1, z1: -1, x2: 1, z2: 1, height: 2.8, ...wall }] } as unknown as ResolvedLayout,
    ...(constraints ? { referenceConstraints: constraints } : {}),
  };
}
function crossingRoute(extra: Record<string, unknown> = {}) {
  return sample({ id: 'cross', layer: 'refrigerant', status: 'inferred', source_status: 'preliminary', diameter: 0.02, from_height: 2.5, to_height: 2.5, from: { x: 0, z: 0, y: 2.5 }, to: { x: 2, z: 0, y: 2.5 }, ...extra });
}

test('shear wall penetration warns when inferred and errors only when wall and route are both confirmed', () => {
  const inferred = lintMepCoordination(crossingRoute(), sources, wallContext({ structure: 'shear', structure_status: 'inferred' }));
  assert.ok(inferred.warnings.some((i) => i.code === 'shear_wall_penetration'));
  assert.equal(inferred.errors.some((i) => i.code === 'shear_wall_penetration'), false);
  const routeConfirmedOnly = lintMepCoordination(crossingRoute({ status: 'confirmed', reason: 'x' }), sources, wallContext({ structure: 'shear', structure_status: 'inferred' }));
  assert.equal(routeConfirmedOnly.errors.some((i) => i.code === 'shear_wall_penetration'), false);
  const bothConfirmed = lintMepCoordination(crossingRoute({ status: 'confirmed', reason: 'x' }), sources, wallContext({ structure: 'shear', structure_status: 'confirmed' }));
  assert.ok(bothConfirmed.errors.some((i) => i.code === 'shear_wall_penetration'));
});

test('per-wall penetration declaration is required and its point must match the actual crossing', () => {
  const missing = lintMepCoordination(crossingRoute(), sources, wallContext({}));
  assert.ok(missing.errors.some((i) => i.code === 'penetration_missing')); // penetration_missing 属 must_fix 桶，R19 起 inferred 也进 errors[]（与 shear_wall_penetration 的分级不同，系 R19 一并升级）
  const missingConfirmed = lintMepCoordination(crossingRoute({ status: 'confirmed', reason: 'x' }), sources, wallContext({}));
  assert.ok(missingConfirmed.errors.some((i) => i.code === 'penetration_missing'));
  const aligned = lintMepCoordination(crossingRoute({ penetration: [{ wall: 'w_test', at: { x: 1, z: 0 }, height: 2.5 }] }), sources, wallContext({}));
  assert.equal(aligned.warnings.some((i) => i.code === 'penetration_missing' || i.code === 'penetration_point_mismatch'), false);
  const off = lintMepCoordination(crossingRoute({ penetration: [{ wall: 'w_test', at: { x: 1, z: 0.5 }, height: 2.5 }] }), sources, wallContext({}));
  assert.ok(off.errors.some((i) => i.code === 'penetration_point_mismatch')); // 同属 must_fix 桶，R19 起进 errors[]
});

test('a penetration declared at a route vertex is treated as the actual wall crossing', () => {
  const route = sample({
    id: 'vertex-cross', layer: 'condensate', status: 'pending', source_status: 'preliminary', method: 'gravity_condensate_candidate',
    diameter: 0.025, from_height: 2.65, to_height: 0.10, flow_direction: 'down', slope: 0.01,
    from: { x: 2, z: 4, y: 2.65 },
    via: [{ x: 2, z: 2.86, y: 2.65 }, { x: 2, z: 2.5, y: 2.65 }],
    to: { x: 2, z: 2.5, y: 0.10 },
    penetration: [{ wall: 'w_test', at: { x: 2, z: 2.86 }, height: 2.65 }],
  });
  const result = lintMepCoordination(route, sources, {
    layout: { rooms: [], vertices: [], openEdges: [], walls: [{ id: 'w_test', x1: 0, z1: 2.86, x2: 2.6, z2: 2.86, height: 2.8 }] } as unknown as ResolvedLayout,
  });
  assert.equal(result.warnings.some((i) => i.code === 'penetration_missing' || i.code === 'penetration_point_mismatch'), false);
});

test('beam collision errors only for confirmed constraints with a beam bottom datum', () => {
  const constraint = { id: 'ref_beam', range: { x1: 0.5, x2: 1.5, z1: -0.5, z2: 0.5 }, status: 'confirmed', reference_beam_bottom_y: 2.4 };
  const hit = lintMepCoordination(crossingRoute(), sources, wallContext({}, [constraint]));
  assert.ok(hit.errors.some((i) => i.code === 'beam_collision'));
  const below = lintMepCoordination(crossingRoute({ from: { x: 0, z: 0, y: 2.2 }, to: { x: 2, z: 0, y: 2.2 }, from_height: 2.2, to_height: 2.2 }), sources, wallContext({}, [constraint]));
  assert.equal(below.errors.some((i) => i.code === 'beam_collision'), false);
  const inferredConstraint = lintMepCoordination(crossingRoute(), sources, wallContext({}, [{ ...constraint, status: 'inferred' }]));
  assert.equal(inferredConstraint.errors.some((i) => i.code === 'beam_collision'), false);
  assert.ok(inferredConstraint.warnings.some((i) => i.code === 'reference_constraint_uncertain'));
  const confirmedNotice = lintMepCoordination(crossingRoute({ from: { x: 0, z: 0, y: 2.2 }, to: { x: 2, z: 0, y: 2.2 }, from_height: 2.2, to_height: 2.2 }), sources, wallContext({}, [constraint]));
  assert.equal(confirmedNotice.warnings.some((i) => i.code === 'reference_constraint_uncertain'), false);
});

// ── (a) 重力管路几何：via 单调性 + 声明坡度 vs 实际落差比 ──

function gravityRoute(extra: Record<string, unknown>) {
  return lintMepCoordination(sample({
    id: 'gravity-geometry', layer: 'drainage', status: 'pending', source_status: 'plan_supported',
    method: 'gravity_floor_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.05, to_height: 0.04, from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, ...extra,
  }), sources);
}

test('gravity route via heights must be monotonic non-increasing when flowing down', () => {
  // 每段 |Δh|/水平长度 都正好 1%（0.01m / 1.00m），因此只有「上升段」这一条会命中
  const rise = gravityRoute({ from: { x: 0, z: 0, y: 0.05 }, via: [{ x: 1, z: 0, y: 0.04 }, { x: 2, z: 0, y: 0.05 }], to: { x: 3, z: 0, y: 0.04 } });
  const found = rise.errors.filter((i) => i.code === 'gravity_slope_geometry_mismatch'); // must_fix 桶，R19 起进 errors[]
  assert.equal(found.length, 1);
  assert.match(found[0].message, /segment #2 \(1,0\)→\(2,0\) rises 0\.040m → 0\.050m/);
  // confirmed 路线同样命中且只报一次（分级由类别桶决定，不随 route status 再变）
  const confirmedRise = lintMepCoordination(sample({
    id: 'gravity-confirmed-rise', layer: 'drainage', status: 'confirmed', source_status: 'plan_supported', reason: 'x',
    method: 'gravity_floor_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.05, to_height: 0.06, from: { x: 0, z: 0, y: 0.05 }, via: [{ x: 1, z: 0, y: 0.04 }], to: { x: 2, z: 0, y: 0.06 },
  }), sources); // 注：端点 y 由 from/to_height 决定（解析口径），故 to_height 须与 to.y 同为 0.06 上升才成立
  assert.equal(confirmedRise.errors.filter((i) => i.code === 'gravity_slope_geometry_mismatch').length, 1);
  assert.equal(confirmedRise.warnings.some((i) => i.code === 'gravity_slope_geometry_mismatch'), false);
});

test('declared slope is checked per segment, but wall drains are judged on the whole run', () => {
  // 地埋管：折线全平（y 恒等）却声明 1% 坡度 → 逐段判命中（bf29283 起 code 为 gravity_slope_below_design_target、进 errors[]）
  const flat = gravityRoute({ from_height: 0.02, to_height: 0.02, from: { x: 0, z: 0, y: 0.02 }, via: [{ x: 1, z: 0, y: 0.02 }], to: { x: 2, z: 0, y: 0.02 } });
  const flatIssue = flat.errors.find((i) => i.code === 'gravity_slope_below_design_target')!;
  assert.match(flatIssue.message, /segment #1 has 0\.0mm fall over 1\.00m \(0\.00%\); the declared minimum is 1\.00%/);
  // 墙排：柜内转 90° 吃掉大部分落差，逐段判会把 1.40m 平段刷成告警；按全线汇总 0.02m/1.94m≈1.03% 合格（DEC-2026-10-23-R02 恢复全线口径）
  const wallDrain = lintMepCoordination(sample({
    id: 'wall-drain-ok', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.35, to_height: 0.33,
    from: { x: 0.575, z: 2.96, y: 0.35 }, via: [{ x: 0.575, z: 2.70, y: 0.34 }, { x: 0.3, z: 2.70, y: 0.33 }], to: { x: 0.3, z: 1.3, y: 0.33 },
  }), sources);
  assert.equal([...wallDrain.errors, ...wallDrain.warnings].some((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-ok'), false);
  // 同一个墙排几何只把汇集落差改小：全线 0.44% < 声明 1% → 按全线口径命中一条（对照真实配置 drain-gbath-vanity-to-riser 的 R1 原始几何）
  const wallDrainFlat = lintMepCoordination(sample({
    id: 'wall-drain-flat', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.30, to_height: 0.29,
    from: { x: 6.9, z: 3.55, y: 0.30 }, via: [{ x: 6.9, z: 2.45, y: 0.30 }, { x: 5.8, z: 2.45, y: 0.29 }], to: { x: 5.8, z: 2.4, y: 0.29 },
  }), sources);
  const wallIssue = wallDrainFlat.errors.find((i) => i.code === 'gravity_slope_below_design_target')!;
  assert.match(wallIssue.message, /wall-drain run has 10\.0mm fall over 2\.25m \(0\.44%\); the declared minimum is 1\.00% judged on the whole run/);
  // PR #14 评审回归：全线落差必须带方向——上坡 20mm/2m 的绝对值恰为 1% 会被 abs() 误判达标。
  // down 流向净上坡（端点倒坡另有方向冲突兜底，本条专守全线判坡自身）与 up 流向墙排均须命中。
  const wallDrainUphill = lintMepCoordination(sample({
    id: 'wall-drain-uphill', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.30, to_height: 0.32,
    from: { x: 0, z: 0, y: 0.30 }, to: { x: 2, z: 0, y: 0.32 },
  }), sources);
  assert.ok(wallDrainUphill.errors.some((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-uphill'), 'down 流向墙排净上坡应按带方向落差命中');
  const wallDrainUpFlow = lintMepCoordination(sample({
    id: 'wall-drain-upflow', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'up', slope: 0.01,
    from_height: 0.30, to_height: 0.32,
    from: { x: 0, z: 0, y: 0.30 }, to: { x: 2, z: 0, y: 0.32 },
  }), sources);
  assert.ok(wallDrainUpFlow.errors.some((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-upflow'), 'up 流向墙排不得把上升算成落差');
});

test('wall drain vertical drop must not subsidize an under-sloped horizontal run', () => {
  // PR #14 评审回归：先竖直下落 0.30m、再接 2.00m 仅跌 5mm（0.25%）的横管。旧全线口径
  // 用首末点总落差 0.305m 对 2.00m 判 15.25%「达标」，竖直落差把横管欠坡补贴掉了；
  // 横管坡度只能由横管段自身落差供（与逐段口径 gravitySlopeDeficits 的 R01 原则一致：
  // 纯竖直段与近竖直段是落水不是横管，不供落差）。
  const subsidized = lintMepCoordination(sample({
    id: 'wall-drain-vertical-subsidy', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.60, to_height: 0.295,
    from: { x: 0, z: 0, y: 0.60 }, via: [{ x: 0, z: 0, y: 0.30 }], to: { x: 2, z: 0, y: 0.295 },
  }), sources);
  const issue = subsidized.errors.find((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-vertical-subsidy');
  assert.ok(issue, '竖直落差不得让欠坡横管达标');
  assert.match(issue.message, /wall-drain run has 5\.0mm fall over 2\.00m \(0\.25%\); the declared minimum is 1\.00% judged on the whole run/);
  // 近竖直斜段（平面 0.10m 跌 0.30m，>45°）同理不供落差：其后横管仍只有 5mm/2.00m
  const steep = lintMepCoordination(sample({
    id: 'wall-drain-steep-subsidy', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.60, to_height: 0.295,
    from: { x: 0, z: 0, y: 0.60 }, via: [{ x: 0.1, z: 0, y: 0.30 }], to: { x: 2.1, z: 0, y: 0.295 },
  }), sources);
  assert.ok(steep.errors.some((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-steep-subsidy'), '近竖直段落差不得让欠坡横管达标');
  // 对照：同样的竖直下落 + 横管自身达标（2.00m 跌 25mm = 1.25%）→ 不得误报
  const okRun = lintMepCoordination(sample({
    id: 'wall-drain-vertical-ok', layer: 'drainage', status: 'inferred', source_status: 'plan_supported',
    method: 'gravity_wall_drain', diameter: 0.075, flow_direction: 'down', slope: 0.01,
    from_height: 0.60, to_height: 0.275,
    from: { x: 0, z: 0, y: 0.60 }, via: [{ x: 0, z: 0, y: 0.30 }], to: { x: 2, z: 0, y: 0.275 },
  }), sources);
  assert.equal(okRun.errors.some((i) => i.code === 'gravity_slope_below_design_target' && i.routeId === 'wall-drain-vertical-ok'), false);
});

// ── (b) 相邻点斜线段 ──

test('diagonal segments are flagged across MEP layers while coordinate jitter stays quiet', () => {
  // 注：via 无 y 时按 layer 高度兜底（现行点位解析口径），夹具须显式给 via 的 y 才是纯平面几何
  const diagonal = lintMepCoordination(sample({
    id: 'diag', layer: 'water_supply', status: 'pending', source_status: 'plan_supported', method: 'floor_branch',
    diameter: 0.025, from_height: 0.18, to_height: 0.18, from: { x: 0, z: 0 }, via: [{ x: 1, z: 0.3, y: 0.18 }], to: { x: 2, z: 0 },
  }), sources);
  const found = diagonal.errors.find((i) => i.code === 'route_not_orthogonal')!; // must_fix 桶，R19 起进 errors[]；消息格式现带 y 坐标
  assert.match(found.message, /segment #1 \(0,0\.18,0\)→\(1,0\.18,0\.3\) moves Δx=1\.00m and Δz=0\.30m at once/);
  // 阈值 0.02m：0.01m 级的坐标抖动不算斜线
  const jitter = lintMepCoordination(sample({
    id: 'jitter', layer: 'water_supply', status: 'pending', source_status: 'plan_supported', method: 'floor_branch',
    diameter: 0.025, from_height: 0.18, to_height: 0.18, from: { x: 0, z: 0 }, via: [{ x: 1, z: 0.01, y: 0.18 }], to: { x: 2, z: 0 },
  }), sources);
  assert.equal([...jitter.errors, ...jitter.warnings].some((i) => i.code === 'route_not_orthogonal'), false);
  // carried layer 平面两轴各超过 0.15m 且斜长超过 0.3m 时也会显形。
  const power = lintMepCoordination(sample({
    id: 'power-diag', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.45, to_height: 2.45, from: { x: 0, z: 0 }, via: [{ x: 1, z: 0.3, y: 2.45 }], to: { x: 2, z: 0 },
  }), sources);
  assert.equal(power.errors.some((i) => i.code === 'route_not_orthogonal'), true);
});

// ── (c) 穿点与同墙门洞净距 ──

function doorWallContext(openings: unknown[]): MepLintLayoutContext {
  return {
    layout: {
      rooms: [], openEdges: [], vertices: [{ id: 'v_a', x: 1, z: -1 }, { id: 'v_b', x: 1, z: 1 }],
      walls: [{ id: 'w_test', x1: 1, z1: -1, x2: 1, z2: 1, height: 2.8, ...(openings.length ? { openings } : {}) }],
    } as unknown as ResolvedLayout,
  };
}
function doorCrossingRoute(at: { x: number; z: number }, height = 2.5) {
  return sample({
    id: 'door-cross', layer: 'condensate', status: 'inferred', source_status: 'preliminary', method: 'gravity_condensate_candidate',
    diameter: 0.025, from_height: height, to_height: height, from: { x: 0, z: at.z, y: height }, to: { x: 2, z: at.z, y: height },
    penetration: [{ wall: 'w_test', at, height }],
  });
}

test('penetration closer than 0.15m to a door opening in the same wall is flagged', () => {
  // 原始 model-geometry 结构（anchor 顶点 + 沿墙 offset + width）自行换算洞区间：v_a(1,-1) + offset 1.0 → 洞心 (1,0)，宽 0.9 → z[-0.45,0.45]
  const context = doorWallContext([{ id: 'd_test', type: 'door', anchor: 'v_a', offset: 1.0, width: 0.9, height: 2.1 }]);
  // DEC-2026-10-06-R1：declared height 2.50m > 门头 2.10m = 合法过门头穿梁 → survey_dependent
  const close = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.5 }), sources, context);
  const found = close.warnings.find((i) => i.code === 'penetration_door_clearance')!;
  assert.match(found.message, /at \(1\.00,0\.50\) is 0\.05m from door opening d_test \(z -0\.45–0\.45\)/);
  assert.match(found.message, /above the door head 2\.10m \(过门头穿梁，需核梁底与套管/);
  assert.equal(found.category, 'survey_dependent');
  assert.equal(close.errors.some((i) => i.code === 'penetration_door_clearance'), false);
  // DEC-2026-10-06-R1：declared height 1.50m 落在门洞高度带内（<门头 2.10m）且贴门垛 → must_fix_before_briefing
  const jamb = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.5 }, 1.5), sources, context);
  const jambFound = jamb.errors.find((i) => i.code === 'penetration_door_clearance')!; // must_fix 桶进 errors[]
  assert.match(jambFound.message, /is inside the door opening height 2\.10m/);
  assert.equal(jambFound.category, 'must_fix_before_briefing');
  const far = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.9 }), sources, context);
  assert.equal([...far.errors, ...far.warnings].some((i) => i.code === 'penetration_door_clearance'), false);
  // 没有可解析门洞数据的墙：静默跳过，既不报错也不误报（单路由夹具恒带全局 coverage error，故按 routeId 断言本路线无 finding）
  const noOpening = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.5 }), sources, doorWallContext([]));
  assert.equal([...noOpening.errors, ...noOpening.warnings].some((i) => i.code === 'penetration_door_clearance'), false);
  assert.equal(noOpening.errors.some((i) => i.routeId === 'door-cross' && (i.code === 'penetration_door_clearance' || i.code === 'door_opening_collision')), false); // 门洞规则静默；该夹具另有坡度/依托类 finding 与门洞无关
  const brokenOpening = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.5 }), sources, doorWallContext([{ id: 'd_broken', type: 'door' }]));
  assert.equal(brokenOpening.errors.some((i) => i.routeId === 'door-cross' && (i.code === 'penetration_door_clearance' || i.code === 'door_opening_collision')), false);
});

test('floor-branch door crossings are legal only inside the opening with 0.15m jamb clearance', () => {
  const context = doorWallContext([{ id: 'd_test', type: 'door', anchor: 'v_a', offset: 1.0, width: 0.9, height: 2.1 }]);
  const route = (z: number, method = 'floor_branch', height = 0.02, declaredZ = z) => sample({
    id: 'floor-door-cross', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method,
    diameter: 0.02, from_height: height, to_height: height,
    from: { x: 0, z, y: height }, to: { x: 2, z, y: height },
    penetration: [{ wall: 'w_test', at: { x: 1, z: declaredZ }, height }],
  });
  const findings = (result: ReturnType<typeof lintMepCoordination>) => [...result.errors, ...result.warnings]
    .filter((item) => item.routeId === 'floor-door-cross' && item.code === 'penetration_door_clearance');

  assert.equal(findings(lintMepCoordination(route(0), sources, context)).length, 0, '门洞中心走地不报');
  assert.equal(findings(lintMepCoordination(route(0.30, 'floor_branch_candidate'), sources, context)).length, 0, '距门框恰好 0.15m 合法');
  const nearJamb = findings(lintMepCoordination(route(0.31), sources, context));
  assert.equal(nearJamb.length, 1, '门洞内距门框 0.14m 仍报');
  assert.equal(nearJamb[0].category, 'must_fix_before_briefing');
  assert.equal(findings(lintMepCoordination(route(0.50), sources, context)).length, 1, '门洞外贴墙穿孔照旧');
  assert.equal(findings(lintMepCoordination(route(0.50, 'floor_branch', 0.02, 0.30), sources, context)).length, 1, '手写 at 躲在安全门洞位不能放行真实门垛穿孔');
  assert.equal(findings(lintMepCoordination(route(0, 'conduit', 2.5), sources, context)).length, 1, '吊顶路线过门洞仍报');
  assert.equal(findings(lintMepCoordination(route(0, 'floor_branch', 0.36), sources, context)).length, 1, '超过垫层带高度不豁免');
});

test('resolved finished doors use the frame cut for clearance and opening-height classification', () => {
  const context = doorWallContext([{
    id: 'd_finished', type: 'door', x: 1, z: 0, width: 0.9, height: 2.1,
    door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start',
  }]);
  // 毛坯 z[-0.45,0.45]；成品门框外沿 z[-0.45,0.40]，顶 2.05m。
  const besideCut = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0.42 }), sources, context);
  const clearance = besideCut.warnings.find((item) => item.code === 'penetration_door_clearance');
  assert.ok(clearance);
  assert.match(clearance.message, /is 0\.02m from door opening d_finished \(z -0\.45–0\.40\)/);
  // 旧毛坯门顶 2.10m 会把 2.07m 当 must_fix 门洞高度带；成品门顶 2.05m 应归 survey 过门头。
  const aboveFinishedTop = lintMepCoordination(doorCrossingRoute({ x: 1, z: 0 }, 2.07), sources, context);
  const overHeader = aboveFinishedTop.warnings.find((item) => item.code === 'penetration_door_clearance');
  assert.ok(overHeader);
  assert.equal(overHeader.category, 'survey_dependent');
  assert.match(overHeader.message, /above the door head 2\.05m \(过门头穿梁，需核梁底与套管/);
  assert.equal(aboveFinishedTop.errors.some((item) => item.code === 'penetration_door_clearance'), false);
});

test('finished door cut separates leaf collision from infill wall penetration without weakening wall-crossing checks', () => {
  const context = doorWallContext([{
    id: 'd_finished', type: 'door', x: 1, z: 0, width: 0.9, height: 2.1,
    door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start',
  }]);
  const crossing = (id: string, z: number, y: number) => sample({
    id, layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: y, to_height: y, from: { x: 0, z, y }, to: { x: 2, z, y },
  });
  const leaf = lintMepCoordination(crossing('through-finished-leaf', 0, 1.0), sources, context);
  assert.ok(leaf.errors.some((item) => item.routeId === 'through-finished-leaf' && item.code === 'door_opening_collision'));
  const sideInfill = lintMepCoordination(crossing('through-side-infill', 0.42, 1.0), sources, context);
  assert.equal(sideInfill.errors.some((item) => item.routeId === 'through-side-infill' && item.code === 'door_opening_collision'), false);
  assert.ok(sideInfill.errors.some((item) => item.routeId === 'through-side-infill' && item.code === 'penetration_missing'));
  // 2.075m 位于成品门顶 2.05m 与毛坯洞顶 2.10m 之间的门头回填区：仍按实体墙穿核，不得静默放过。
  const headerInfill = lintMepCoordination(crossing('through-header-infill', 0, 2.075), sources, context);
  assert.equal(headerInfill.errors.some((item) => item.routeId === 'through-header-infill' && item.code === 'door_opening_collision'), false);
  assert.ok(headerInfill.errors.some((item) => item.routeId === 'through-header-infill' && item.code === 'penetration_missing'));
});

test('wall support uses the finished cut so side infill counts as wall', () => {
  const opening = {
    id: 'd_wide', type: 'door', x: 1, z: 0, width: 1.4, height: 2.1,
    door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start',
  };
  const route = sample({
    id: 'infill-support', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 1.0, to_height: 1.0, from: { x: 1.1, z: 0.2, y: 1.0 }, to: { x: 1.1, z: 0.55, y: 1.0 },
  });
  const finished = lintMepCoordination(route, sources, supportContext([{ openings: [opening] }]));
  assert.equal([...finished.errors, ...finished.warnings].some((item) => item.routeId === 'infill-support' && item.code === 'unsupported_span'), false);
  const { door_leaf_width: _width, door_leaf_height: _height, ...roughOpening } = opening;
  const rough = lintMepCoordination(route, sources, supportContext([{ openings: [roughOpening] }]));
  assert.ok(rough.errors.some((item) => item.routeId === 'infill-support' && item.code === 'unsupported_span'));
});

test('only an endpoint-adjacent wall-face riser is exempt from furniture collision', () => {
  const wall = { id: 'w_wall_socket', x1: 1, z1: -1, x2: 1, z2: 1, height: 2.8, thickness: 0.12, line_datum: 'centerline' as const };
  const wallPoint: ElectricalPoint = { id: 'wall-socket', room: 'test', type: 'socket', wall: wall.id, wallSide: 'east', along: 1, height: 0.5 };
  const wallSources = { ...sources, electrical: [wallPoint], pointWalls: pointWallIndexFromElements([wall]) };
  // 柜体在墙的房间侧，仅面板安装缝附近 5mm 与完成面重叠；不跨墙。
  const furnitureVolumes = [{ id: 'wall-cabinet', type: 'cabinet', bounds: { minX: 1.05, maxX: 1.66, minY: 0, maxY: 1.5, minZ: -0.2, maxZ: 0.2 } }];
  const straddlingVolumes = [{ id: 'straddling-cabinet', type: 'cabinet', bounds: { minX: 0.5, maxX: 1.2, minY: 0, maxY: 1.5, minZ: -0.2, maxZ: 0.2 } }];
  const route = (id: string, from: { x: number; z: number; y: number }, to: string | { x: number; z: number; y: number }) => sample({
    id, layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: from.y, to_height: 0.5, from, to,
  });
  const collision = (id: string, result: ReturnType<typeof lintMepCoordination>) => [...result.errors, ...result.warnings]
    .find((item) => item.routeId === id && item.code === 'route_furniture_collision');

  const vertical = lintMepCoordination(route('wall-riser', { x: 1.06, z: 0, y: 0.02 }, 'wall-socket'), wallSources, { furnitureVolumes });
  assert.equal(collision('wall-riser', vertical), undefined, '墙完成面附近的端点竖升不报穿柜');
  const verticalFrom = lintMepCoordination(sample({
    id: 'wall-riser-from', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 0.5, to_height: 0.02, from: 'wall-socket', to: { x: 1.06, z: 0, y: 0.02 },
  }), wallSources, { furnitureVolumes });
  assert.equal(collision('wall-riser-from', verticalFrom), undefined, 'from 侧墙完成面附近的端点竖升同样不报');
  const straddling = lintMepCoordination(route('wall-riser-straddling', { x: 1.06, z: 0, y: 0.02 }, 'wall-socket'), wallSources, { furnitureVolumes: straddlingVolumes });
  assert.ok(collision('wall-riser-straddling', straddling), '柜体跨墙时竖升仍报穿柜');
  const horizontal = lintMepCoordination(route('wall-horizontal', { x: 1.5, z: 0, y: 0.5 }, 'wall-socket'), wallSources, { furnitureVolumes });
  assert.ok(collision('wall-horizontal', horizontal), '水平段进柜仍报');
  const diagonal = lintMepCoordination(route('wall-diagonal', { x: 1.5, z: -0.3, y: 0.5 }, 'wall-socket'), wallSources, { furnitureVolumes });
  assert.ok(collision('wall-diagonal', diagonal), '斜段进柜仍报');

  const midRoute = lintMepCoordination(sample({
    id: 'wall-riser-mid', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2, to_height: 0.5, from: 'wall-socket',
    via: [{ x: 1.5, z: 0, y: 2 }, { x: 1.5, z: 0, y: 1.6 }, { x: 1.06, z: 0, y: 1.6 }, { x: 1.06, z: 0, y: 0.5 }],
    to: { x: 0.5, z: 0, y: 0.5 },
  }), wallSources, { furnitureVolumes });
  assert.ok(collision('wall-riser-mid', midRoute), '非端点相邻的同平面竖升不享有豁免');

  const absolutePoint: ElectricalPoint = { id: 'absolute-socket', room: 'test', type: 'socket', absolute: true, x: 1.06, z: 0, height: 0.5 };
  const absoluteSources = { ...wallSources, electrical: [absolutePoint] };
  const absolute = lintMepCoordination(route('absolute-riser', { x: 1.06, z: 0, y: 0.02 }, 'absolute-socket'), absoluteSources, { furnitureVolumes });
  assert.ok(collision('absolute-riser', absolute), '同平面绝对点位竖升不享有挂墙豁免');

  const plumbingPoint: PlumbingPoint = { id: 'wall-faucet', room: 'test', type: 'faucet', wall: wall.id, wallSide: 'east', along: 1, height: 0.5 };
  const plumbingSources = { ...wallSources, electrical: [], plumbing: [plumbingPoint] };
  const plumbingRiser = lintMepCoordination(sample({
    id: 'plumbing-wall-riser', layer: 'water_supply', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 0.02, to_height: 0.5, from: { x: 1.06, z: 0, y: 0.02 }, to: 'wall-faucet',
  }), plumbingSources, { furnitureVolumes });
  assert.equal(collision('plumbing-wall-riser', plumbingRiser), undefined, '给排水挂墙端点同平面竖升同样不报穿柜');
});

test('routes entering the elevator shaft error at any height while boundary contact stays clear', () => {
  const context: MepLintLayoutContext = {
    layout: {
      rooms: [{ id: 'elevator_shaft', name: '电梯井', x: 1, z: 0.5, width: 2, depth: 1, height: 2.8, type: 'service', boundary_count: 4 }],
      walls: [], vertices: [], openEdges: [],
    },
  };
  const route = (id: string, z: number) => sample({
    id, layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 3, to_height: 3,
    from: { x: -1, z, y: 3 }, to: { x: 3, z, y: 3 },
  });
  const through = lintMepCoordination(route('shaft-through', 0.5), sources, context);
  const found = through.errors.find((item) => item.code === 'route_through_elevator_shaft' && item.routeId === 'shaft-through');
  assert.ok(found, '高于房间声明高度的穿井段仍须报 error');
  assert.equal(found.category, 'must_fix_before_briefing');
  assert.match(found.message, /segment #1/);
  const edge = lintMepCoordination(route('shaft-edge', 0), sources, context);
  assert.equal([...edge.errors, ...edge.warnings].some((item) => item.code === 'route_through_elevator_shaft'), false, '贴井道边不报');
});

test('wall_embedded_run flags only sub-ceiling horizontal runs inside shear walls', () => {
  const context = (structure = 'shear', extra: Record<string, unknown> = {}): MepLintLayoutContext => ({
    layout: {
      rooms: [], openEdges: [], vertices: [],
      walls: [{ id: 'w_embed', x1: 1, z1: -1, x2: 1, z2: 1, thickness: 0.2, height: 2.8, structure, ...extra }],
    } as unknown as ResolvedLayout,
  });
  const horizontal = (id: string, y = 0.75) => sample({
    id, layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.016, from_height: y, to_height: y, from: { x: 1, z: -0.9, y }, to: { x: 1, z: 0.9, y },
  });
  const findings = (route: ReturnType<typeof sample>, ctx = context()) => {
    const result = lintMepCoordination(route, sources, ctx);
    return [...result.errors, ...result.warnings]
      .filter((item) => item.code === 'wall_embedded_run' && item.routeId === route.routes[0].id);
  };
  const embedded = findings(horizontal('embedded'))[0];
  assert.ok(embedded, '剪力墙体内、吊顶完成面以下的水平段必须报');
  assert.equal(embedded.category, 'must_fix_before_briefing');
  assert.match(embedded.message, /1\.80m.*w_embed.*segment #1/);
  assert.equal(findings(horizontal('fill', 0.75), context('fill')).length, 0, '填充墙内不报');
  assert.equal(findings(horizontal('at-finish', 2.5)).length, 0, '等于吊顶完成面不报');
  assert.equal(findings(horizontal('in-screed', 0.02)).length, 0, '垫层带内不报');
  assert.equal(findings(horizontal('demolish', 0.75), context('shear', { demolish: true })).length, 0, '待拆墙不报');
  const vertical = sample({
    id: 'vertical', layer: 'weak_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 0.75, to_height: 2.2, from: { x: 1, z: 0, y: 0.75 }, to: { x: 1, z: 0, y: 2.2 },
  });
  assert.equal(findings(vertical).length, 0, '竖升不报');
  const crossing = sample({
    id: 'orthogonal', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 0.75, to_height: 0.75, from: { x: 0, z: 0, y: 0.75 }, to: { x: 2, z: 0, y: 0.75 },
  });
  assert.equal(findings(crossing).length, 0, '正交穿墙的墙内长度不足 0.30m，不报');
});

// ── (d) 与剪力墙长距离并行 ──

test('long parallel runs beside a shear wall are flagged, short ones are not', () => {
  const context = doorWallContext([]);
  const wall = (context.layout as unknown as { walls: Array<Record<string, unknown>> }).walls[0];
  wall.structure = 'shear';
  wall.structure_status = 'inferred';
  const parallel = (toZ: number) => lintMepCoordination(sample({
    id: 'parallel', layer: 'weak_power', status: 'inferred', source_status: 'proposed', method: 'low_voltage_conduit',
    diameter: 0.02, from_height: 2.5, to_height: 2.5, from: { x: 1.1, z: -0.9, y: 2.5 }, to: { x: 1.1, z: toZ, y: 2.5 },
  }), sources, context);
  const long = parallel(0.9);
  const found = long.warnings.find((i) => i.code === 'shear_wall_parallel_route')!;
  assert.match(found.message, /parallel to shear wall w_test for 1\.80m at 0\.10m/);
  // 平行且 confirmed 也不升级 error（结构数据本身仍是 inferred）
  const confirmed = lintMepCoordination(sample({
    id: 'parallel-confirmed', layer: 'weak_power', status: 'confirmed', source_status: 'plan_supported', reason: 'x',
    method: 'low_voltage_conduit', diameter: 0.02, from_height: 2.5, to_height: 2.5,
    from: { x: 1.1, z: -0.9, y: 2.5 }, to: { x: 1.1, z: 0.9, y: 2.5 },
  }), sources, context);
  assert.ok(confirmed.warnings.some((i) => i.code === 'shear_wall_parallel_route'));
  assert.equal(confirmed.errors.some((i) => i.code === 'shear_wall_parallel_route'), false); // survey 桶不升级；errors 总数断言已失效（单路由夹具恒带全局 coverage error）
  // 并行 0.50m < 1.0m 不报；贴墙 0.20m > 0.15m 也不报
  assert.equal(parallel(-0.4).warnings.some((i) => i.code === 'shear_wall_parallel_route'), false);
  const distant = lintMepCoordination(sample({
    id: 'parallel-far', layer: 'weak_power', status: 'inferred', source_status: 'proposed', method: 'low_voltage_conduit',
    diameter: 0.02, from_height: 2.5, to_height: 2.5, from: { x: 1.25, z: -0.9, y: 2.5 }, to: { x: 1.25, z: 0.9, y: 2.5 },
  }), sources, context);
  assert.equal(distant.warnings.some((i) => i.code === 'shear_wall_parallel_route'), false);
  // 垂直穿墙不算并行
  const crossing = lintMepCoordination(sample({
    id: 'parallel-cross', layer: 'weak_power', status: 'inferred', source_status: 'proposed', method: 'low_voltage_conduit',
    diameter: 0.02, from_height: 2.5, to_height: 2.5, from: { x: 0.5, z: -0.9, y: 2.5 }, to: { x: 1.5, z: 0.9, y: 2.5 },
  }), sources, context);
  assert.equal(crossing.warnings.some((i) => i.code === 'shear_wall_parallel_route'), false);
});

// ── 新规则在真实配置上的命中 + (e) 分桶 ──

test('DEC-2026-10-06-R1 geometry fixes clear slope/orthogonal and reclassify over-header penetrations', () => {
  const result = lintMepCoordination(config, sources, realContext());
  // 规则断言：路线 id 必须是已登记集合的子集（新路线即 fail；删路线不 fail）；lint 不得丢路线。
  assertKnownRouteIds(config.routes, 'realContext harness');
  for (const id of REQUIRED_FLOOR_ROUTE_IDS) assert.ok(config.routes.some((route) => route.id === id), `缺失既定走地路线 ${id}`);
  assert.equal(result.counts.routes, config.routes.length, 'lint 不得丢路线');
  assert.equal(result.counts.resolvedRoutes, result.counts.routes, '所有路线都必须解析出端点，悬空路线即 fail');
  // 规则断言取代钉死总数 110：本 harness 的 errors 必须全部来自已知待决代码集合；新代码即 fail。
  // 总数随几何变是正常的，不再钉死；分码上限由下方 must_fix 分桶断言把守。
  assertKnownMustFixCodes(result.errors, 'realContext harness');
  // (a) 重力坡度：R1 后 14 条全清（地埋全平/过陡、冷凝水候选沿程、drain-balcony 2% 回算、墙排汇总不足坡）
  assert.equal(countByCode(result, 'gravity_slope_geometry_mismatch'), 0);
  assert.equal(result.warnings.some((i) => i.code === 'gravity_slope_geometry_mismatch' && i.routeId === 'drain-gbath-vanity-to-riser'), false);
  // (b) 全专业正交检查覆盖现行强弱电、冷媒、风管和给排水折点。
  // route_not_orthogonal 总数由 must_fix 上限 27 + envelope 上限 4 把守，不再钉死 31。
  // (c) 穿点距门洞：2026-10-07 M05 声明式补路由后 15 → 19；过门头 → survey_dependent，门洞高度内贴门垛 → must_fix
  const strip = result.warnings.filter((i) => i.code === 'penetration_door_clearance' && i.routeId === 'strong-ac-master');
  assert.ok(strip.length <= 1, 'strong-ac-master 门洞穿点不得超过已知待决上限 1 处：新增即须显式登记并写清原因');
  // Codex 二审 minor：上限允许 0 条，strip[0] 无条件访问会在该警告消失时抛 TypeError。
  // 实例细节只在实例存在时查；0 条即该问题已清，是好事，不 fail。
  if (strip.length === 1) {
    // F3：穿点坐标 / 门洞范围只解析为变量、不钉死——穿点移动、净距改善（仍 < 报警阈值）
    // 时不再要求改测试。只断言身份（墙 / 门洞）+ 净距仍在报警侧 + 解析出的净距与解析出
    // 的几何一致（点到门洞区间的距离，计两位小数舍入容差 0.02m）。报警阈值仍为
    // DOOR_CLEARANCE_MIN = 0.15m（shared/mep-hvac-lint.ts），舍入容差沿用四审口径。
    // 2026-12-07 起穿点落在门洞范围里时消息写「is inside door opening <洞口>, <n>m from the nearest jamb」
    // （区间净距 0 与离最近门框外沿的距离分开写，独立评审）；两种写法都解析、各核各的几何。
    const stripMatch = /on (\S+) at \((\d+\.\d+),(\d+\.\d+)\) (?:is (\d+\.\d+)m from door opening|is inside door opening) (\S+) \((\w+) (\d+\.\d+)–(\d+\.\d+)\)(?:, (\d+\.\d+)m from the nearest jamb)?/.exec(strip[0].message);
    assert.ok(stripMatch, `门洞穿点消息格式已变、解析不出墙/穿点/净距/门洞：${strip[0].message}`);
    const [, stripWall, pointX, pointZ, outsideClearance, doorId, axis, doorFrom, doorTo, insideJamb] = stripMatch;
    assert.equal(stripWall, 'w_strip_east', '门洞穿点须在 w_strip_east 墙上');
    assert.equal(doorId, 'd_mb', '门洞穿点须对应门洞 d_mb');
    const pointCoord = axis === 'x' ? Number(pointX) : Number(pointZ);
    const from = Number(doorFrom), to = Number(doorTo);
    const geometricClearance = pointCoord < from ? from - pointCoord : pointCoord > to ? pointCoord - to : 0;
    if (insideJamb !== undefined) {
      assert.equal(outsideClearance, undefined, '洞内穿点不得再报「is 0.00m from door opening」');
      assert.equal(geometricClearance, 0, `消息说穿点在门洞内，但穿点 ${axis}=${pointCoord} 不在 ${doorFrom}–${doorTo} 里`);
      const geometricJamb = Math.min(pointCoord - from, to - pointCoord);
      assert.ok(Math.abs(Number(insideJamb) - geometricJamb) <= 0.01, `离最近门框外沿 ${insideJamb}m 与解析出的几何 ${geometricJamb} 不一致：消息口径已变`);
    } else {
      assert.ok(outsideClearance !== undefined, `洞外穿点解析不出净距：${strip[0].message}`);
      assert.ok(Math.abs(Number(outsideClearance) - geometricClearance) <= 0.02, `门洞穿点净距 ${outsideClearance}m 与解析出的几何（穿点 ${axis}=${pointCoord}，门洞 ${doorFrom}–${doorTo}）不一致：消息口径已变`);
      assert.ok(Number(outsideClearance) <= 0.15, `strong-ac-master 门洞穿点净距 ${outsideClearance}m 已 > 报警阈值 0.15m（计舍入容差）：该警告应已消失或消息口径已变`);
    }
    assert.match(strip[0].message, /过门头穿梁，需核梁底与套管/);
    assert.equal(strip[0].category, 'survey_dependent');
  }
  // penetration_door_clearance 由 survey 上限 18 把守，不再钉死 18。
  // (d) 剪力墙并行 8 → 14（2026-10-07 M04/M05 补路由贴剪力墙竖槽，见各条 reason 扫筋声明）
  // 同 strip 一样用 if 守卫：该实例消失即问题已清，不抛 TypeError。
  const masterParallel = result.warnings.find((i) => i.code === 'shear_wall_parallel_route' && i.routeId === 'strong-power-master');
  if (masterParallel) {
    // Codex 三审 minor：并行长度 / 贴墙距离不得钉死精确值——缩短改善（仍在报警侧）时消息一变即红。
    // 只断言身份（墙）+ 仍在报警侧：长度 > SHEAR_PARALLEL_MIN_RUN 1.0m、距离 ≤ SHEAR_PARALLEL_MAX_DISTANCE 0.15m
    //（shared/mep-hvac-lint.ts）。
    // Codex 四审 minor：同门洞净距，生产侧按原始精度判、消息只保留两位小数；lint 结果不暴露未舍入值，
    // 故长度用舍入容差断言：长度 1.004m 显示为 1.00m，仍是合法报警。显示值 < 1.00 即原始值 < 0.995，
    // 报警本不应触发，才 fail。距离的 <= 已是舍入容差形式（生产侧只累计原始距离 ≤ 0.15 的段，
    // 合法报警的显示值不可能超过 0.15），保持不变。
    const parts = /parallel to shear wall w_mb_east for (\d+\.\d+)m at (\d+\.\d+)m/.exec(masterParallel.message);
    assert.ok(parts, `剪力墙并行消息格式已变、解析不出长度/距离：${masterParallel.message}`);
    assert.ok(Number(parts[1]) >= 1.0, `strong-power-master 剪力墙并行长度 ${parts[1]}m 已 < 报警阈值 1.0m（计舍入容差）：该警告应已消失或消息口径已变`);
    assert.ok(Number(parts[2]) <= 0.15, `strong-power-master 剪力墙贴墙距离 ${parts[2]}m 已 > 报警阈值 0.15m：该警告应已消失或消息口径已变`);
  }
  // shear_wall_parallel_route 由 survey 上限 7 把守，不再钉死 7。
  // DEC-2026-10-13-R3 锁定改善：重画后的两条路由不得再贴 w_mb_east 长距离平行。
  // 若将来有人把几何改回贴墙（或把灯位改回 (2.60,7.60) 而不同步路由），这里立即 fail——
  // 正是本轮第一次提交时漏掉同步、导致 shear 13→11 / unsupported_span 7→9 双向漂移的那个失效模式。
  const shearRouteIds = result.warnings.filter((i) => i.code === 'shear_wall_parallel_route').map((i) => i.routeId);
  assert.equal(shearRouteIds.includes('strong-light-master'), false, 'strong-light-master 不得贴 w_mb_east 长距离平行'); // 2026-11-23：梁内 z=5.08 横穿后，南行按 w_strip_east / w_mb_east 分段，每段重叠短于 1.0m
  assert.equal(shearRouteIds.includes('strong-light-bedrooms-master-bed-north'), false, 'strong-light-bedrooms-master-bed-north 同上');
  // F4：上面两条 false 是负向保护（已消除问题不得重现），保留；“已知问题必须存在”
  // 的正向断言已删——检测规则有效的证明在合成 fixture 用例
  // 'long parallel runs beside a shear wall are flagged, short ones are not'，
  // 真实配置只断言禁止新增问题，旧警告消失即通过。
  // 分桶核算：三桶之和 == error + warning 总数，且每桶 count == 各类 count 之和
  const buckets = bucketsOf(result);
  const total = result.errors.length + result.warnings.length;
  assert.equal(Object.values(buckets).reduce((sum, bucket) => sum + bucket.count, 0), total);
  for (const bucket of Object.values(buckets)) assert.equal(bucket.count, bucket.codes.reduce((sum, entry) => sum + entry.count, 0));
  // 分桶代码明细必须与实算完全一致（gravity_slope/orthogonal 已出 must_fix；penetration_door_clearance 拆 must_fix 2 / survey 13）
  // unsupported_span：F01/F02 首轮只检查水平段；2026-10-17 R2 后按3D长度检查水平/斜向/竖直段。
  // inline_endpoint_without_point_anchor 5 条：DEC-2026-10-08-W02 端点绑定兜底（给排水无锚点端点的量房判读清单；W03 客卫热水改绑 faucet_gbath_vanity 后由 5 降为 4；DEC-2026-10-23-R03 客卫二次排水示意段两端点 +2 至 6）
  // 2026-10-23 按本 harness 现行实测整体重钉（R21 期旧表已被 R25 拓扑/R01 登记/DEC-2026-10-23-R02 墙排口径取代；与 verify:mep 全上下文的差异见 errors 断言注释）
  // 规则断言取代钉死分码明细：must_fix 分桶不得出现已知待决集合外的新代码，
  // 各代码条数不得超过上限（现值即上限，只许减少、不许增长；增长须显式登记并写清原因）。
  assertMustFixCeilings(buckets.must_fix_before_briefing.codes, HARNESS_MUST_FIX_CEILINGS, 'must_fix 分桶');
  assertBucketCeilings(buckets.survey_dependent.codes, SURVEY_CEILINGS, 'survey 分桶');
  // Codex 五审 major：本 harness 无 furnitureVolumes 上下文，家具碰撞码必须为 0，用单独立上限
  // REAL_CONTEXT_ENVELOPE_CEILINGS；全上下文配额只用于 verify:mep。
  // 2026-12-05 厨房无主灯：本 harness 改带 baySills（见 realContext 注），飘窗穿越声明码与全上下文同值。
  assertBucketCeilings(buckets.envelope_approximation.codes, REAL_CONTEXT_ENVELOPE_CEILINGS, 'envelope 分桶');
  // must_fix 总数断言已删（Codex minor）：总数是各桶之和，上限已把守住；消掉问题不再使测试变红。
  // 飞线依托检查自证：最长飞线是 strong-power-living 出边吊后的 4.16m 无依托段（reason 声称「平吊板上方敷设」
  // 但 weak-ap reason 明说客厅中部保持原顶 2.80m 无吊顶——两处自相矛盾被机器显形）
  // F01 改线批：33 条命中清至 8 条显式保留（每条 reason 带 DEC-2026-10-07-F01 归因）
  const flying = [...result.errors, ...result.warnings].filter((i) => i.code === 'unsupported_span');
  assert.ok(flying.length <= UNSUPPORTED_SPAN_CEILING, '无依托段总数不得超过已登记上限 7（2026-12-09 冷凝水改排北平台后实算，must_fix 1 + envelope 6）：增长须显式登记并写清原因');
  // Codex 二审 minor：flying.reduce 无初始值，空数组抛错；且下文曾强制 condensate-living 在飞线集里，
  // 该飞线清掉时测试反会红。空集即全部飞线已清，是好事：最长段只在非空时查，成员身份不再强制。
  if (flying.length > 0) {
    // Codex 四审 major：旧写法按字符串比较长度（'3.82' > '10.00'），两位数长度会被漏判、
    // 悄悄通过上限。逐条解析为数值并校验解析成功，再取数值最大；上限本身不变。
    const spanOf = (issue: { message: string }): number => {
      const m = issue.message.match(/for (\d+\.\d\d)m/);
      assert.ok(m, `无依托段消息格式已变、解析不出长度：${issue.message}`);
      const n = Number(m[1]);
      assert.ok(Number.isFinite(n), `无依托段长度解析失败：${issue.message}`);
      return n;
    };
    const worstSpan = Math.max(...flying.map(spanOf));
    assert.ok(worstSpan <= LONGEST_UNSUPPORTED_SPAN_CEILING_M, `最长无依托段不得超过已登记上限 2.24m（2026-12-09 冷凝水改排北平台后实算），实际 ${worstSpan}m：增长须显式登记并写清原因`);
  }
  assert.equal(flying.some((i) => i.routeId === 'strong-power-living-center'), false, '中心地插路线：箱体侧垂直段贴墙、水平段在垫层，不应报无依托（2026-11-28 地插方案落地，接替已删的两臂地插）');
  // 改线自证：strong-power-living 干线已改走 w_be_west 东脸 + 窗帘盒带（原 4.16m 横穿客厅中部已清）
  assert.equal(flying.some((i) => i.routeId === 'strong-power-living'), false);
  // 走地给排水两层不参与依托检查（与 ceiling_clearance 口径修正同源：地面管与吊顶依托无可比性）
  assert.equal(flying.some((i) => result.warnings.find((w) => w === i && w.routeId?.startsWith('drain-') === true && config.routes.find((r) => r.id === w.routeId)?.layer === 'drainage')), false);
});

// ── DEC-2026-10-06-R5：#41 分层标高升入降板空腔（A/B 分区 + 梁硬约束 + 走地分层豁免）──

/** 取一条真实路线在吊顶 footprint 内的 via 点标高（只查 via：from/to 可能是设备末点，本就该低于完成面）。
 * 只查承载段 via（y≥2.0）：R21 起部分路线在 footprint 平面范围内带下引分发段（如 strong-power-kitchen
 * 沿墙下引至台面插座，via y=0.02 是垫层点位），那不是吊顶承载段、不受带高约束。 */
/** （二阶段 S1）一条路线的已解 via 点：统一出口的 viaPoints（与声明的绝对 via 同值）。 */
let mepResolutionCache: ReturnType<typeof resolveMepRoutes> | undefined;
function viaPointsOf(routeId: string): Array<{ x: number; y?: number; z: number }> {
  mepResolutionCache ??= resolveMepRoutes(config, sources);
  return mepResolutionCache.routes.find((item) => item.route.id === routeId)?.viaPoints ?? [];
}
function viaYsInCeilings(routeId: string): Array<{ y: number; zone: string }> {
  // （二阶段 S1）via 点读统一出口的 viaPoints，不读原始 route.via。
  const out: Array<{ y: number; zone: string }> = [];
  for (const v of viaPointsOf(routeId)) {
    const zone = (ceiling as Array<{ id: string; area?: number[]; type: string; thickness?: number }>).find((z) => z.area
      && v.x >= Math.min(z.area[0], z.area[2]) && v.x <= Math.max(z.area[0], z.area[2])
      && v.z >= Math.min(z.area[1], z.area[3]) && v.z <= Math.max(z.area[1], z.area[3]));
    if (zone && typeof v.y === 'number' && v.y >= 2.0) out.push({ y: v.y, zone: zone.id });
  }
  return out;
}
/** 走廊满吊 footprint（ceiling_main_corridor，完成面 2.50 → A 区下限 2.55）。 */
const CORRIDOR: [number, number, number, number] = [4.2, 4.3, 7.2, 5.55];
/** 厨房铝扣板 footprint（ceiling_kitchen，完成面 2.65 → B 区下限 2.70）。 */
// 2026-11-30 阶段 3.9：与重标后的 ceiling_kitchen 同源，北缘 z=1.4475。
const KITCHEN: [number, number, number, number] = [7.4005, -1.315, 10.9855, 1.4475];
/** 客卫铝扣板 footprint（ceiling_guest_bath，完成面 2.65 → B 区下限 2.70）。 */
const GUEST_BATH: [number, number, number, number] = [5.6, 2.2, 7.1, 4.3];

test('DEC-2026-10-06-R5: carried layers are lifted into the drop-ceiling cavity on both A and B bands', () => {
  // A 区（完成面 2.50）：四层承载管在吊顶 footprint 内 ≥2.55 且 ≤2.75
  for (const id of ['strong-main', 'strong-light-child', 'refrigerant-master', 'refrigerant-child', 'strong-ac-parent']) {
    const pts = viaYsInCeilings(id);
    assert.ok(pts.length > 0, `${id} 应有 via 点落在吊顶 footprint 内`);
    for (const p of pts) assert.ok(p.y >= 2.55 && p.y <= 2.75, `${id} 在 ${p.zone} 内应为 2.55–2.75（A 区），实际 ${p.y}`);
  }
  // 走廊服务带参考梁底 2.65 → 带内 ≤2.60；主干必经 bend_corridor (7.2,4.3) 与 z=4.6 轴线
  for (const id of ['strong-main', 'strong-ac-living', 'refrigerant-master']) {
    const spine = viaPointsOf(id).filter((v) => v.x >= 6.9 && v.x <= 7.5 && v.z >= 3.6 && v.z <= 8).map((v) => v.y as number);
    assert.ok(spine.length > 0, `${id} 应有点落在走廊服务带梁带内`);
    for (const y of spine) assert.ok(y <= 2.60, `${id} 在走廊服务带梁带内应 ≤2.60（参考梁底 2.65 − 0.05）`);
  }
  // B 区（厨房铝扣板，完成面 2.465，2026-12-27下吊350）：承载段仍须 ≥2.70；仅 strong-light-kitchen 的终端下引段允许到 2.465。
  for (const id of ['strong-light-kitchen', 'refrigerant-trunk']) {
    if (id === 'strong-light-kitchen') {
      mepResolutionCache ??= resolveMepRoutes(config, sources);
      const points = mepResolutionCache.routes.find((route) => route.route.id === id)!.points;
      let dropTop = -1;
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]; const b = points[index];
        if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.z - b.z) < 1e-9 && Math.abs((a.y ?? 0) - (b.y ?? 0)) > 1e-9) dropTop = index - 1;
      }
      assert.ok(dropTop >= 0, 'strong-light-kitchen 须有终端竖直下引段');
      assert.ok(Math.abs((points[dropTop].y ?? 0) - 2.70) < 1e-9, 'strong-light-kitchen 下引前承载标高须为 2.70');
      assert.ok(Math.abs((points[dropTop + 1].y ?? 0) - 2.465) < 1e-9, 'strong-light-kitchen 仅终端下引可到 2.465（扣板灯完成面）');
      const carrier = points.slice(0, dropTop + 1).filter((v) => v.x >= KITCHEN[0] && v.x <= KITCHEN[2] && v.z >= KITCHEN[1] && v.z <= KITCHEN[3] && (v.y as number) >= 2.0);
      for (const y of carrier.map((v) => v.y as number)) assert.ok(y >= 2.70 && y <= 2.76, `strong-light-kitchen 厨房承载段应在 2.70–2.76，实际 ${y}`);
      continue;
    }
    const inKitchen = viaPointsOf(id).filter((v) => v.x >= KITCHEN[0] && v.x <= KITCHEN[2] && v.z >= KITCHEN[1] && v.z <= KITCHEN[3] && (v.y as number) >= 2.0).map((v) => v.y as number);
    assert.ok(inKitchen.length > 0, `${id} 应有段落进入厨房铝扣板 footprint`);
    for (const y of inKitchen) assert.ok(y >= 2.70 && y <= 2.76, `${id} 厨房段应在 2.70–2.76（B 区），实际 ${y}`);
  }
  // 客卫铝扣板：2026-11-12 完成面 2.65→2.50 后 B 区并入 A 区口径（≥2.55 且 ≤2.75，见 coordination layers 注记）；
  // 2026-12-16 走线修复取消两条客卫强电在 (6.7,4.60) 的 2.55→2.70 竖升（横穿冷媒走廊轴），客卫段全程 2.55。
  // DEC-2026-10-12-R2：strong-light-gbath（客卫照明）已随平板灯删除，故客卫只剩电源与浴霸两条
  for (const id of ['strong-power-gbath', 'strong-ded-bathheaters-gbath']) {
    const inBath = viaPointsOf(id).filter((v) => v.x >= GUEST_BATH[0] && v.x <= GUEST_BATH[2] && v.z >= GUEST_BATH[1] && v.z <= GUEST_BATH[3] && (v.y as number) >= 2.0).map((v) => v.y as number);
    assert.ok(inBath.length > 0, `${id} 应有段落进入客卫铝扣板 footprint`);
    for (const y of inBath) assert.ok(y >= 2.55 && y <= 2.75, `${id} 客卫段应在 2.55–2.75（A 区带），实际 ${y}`);
  }
  // 层间关系仍在：强电最低 → 弱电 → 冷凝水 → 冷媒 → 送风 2.68 / 回风 2.72
  const h = (layer: string) => config.layers[layer as keyof typeof config.layers].height;
  assert.ok(h('strong_power') < h('weak_power') && h('weak_power') < h('condensate') && h('condensate') < h('supply_air'));
  assert.equal(h('strong_power'), 2.55);
  assert.equal(h('weak_power'), 2.60);
  assert.equal(h('condensate'), 2.65);
  assert.equal(h('supply_air'), 2.68);
  assert.equal(h('return_air'), 2.72);
  // 穿点高度随层高同步抬升（不能低于所在吊顶承载层标高，否则穿墙段埋在墙里）
  // 具名豁免：weak-ap-master 的 2.51 穿点是 DEC-2026-10-17-R20/R25 的刻意降层（在冷媒/强电
  // 交叉下方穿行、逐项净距已在该路线 reason 里算清，且仍高于走廊完成面 2.50）——豁免按精确值钉死，改值即红。
  // 2026-11-26 量房回填后 weak-ap-master 穿点已升至 2.65（≥2.55，走高位分支），2.51 条目只留作历史口径。
  // 2026-11-28 业主裁定 A3：weak-master 不再穿主卧东墙 w_mb_east（改走主卧入户门、落点床头柜北边），
  // 其 2.40 穿点声明随旧走法删除，本豁免的 weak-master 条目同步删除（该路仅剩 w_strip_east 2.60 穿点，走正常检查）。
  const SUB_BAND_PENETRATION_EXEMPTIONS: Record<string, number> = { 'weak-ap-master': 2.51 };
  for (const route of config.routes) {
    for (const p of (route.penetration ?? []) as Array<{ height?: number }>) {
      if (typeof p.height !== 'number') continue;
      if (SUB_BAND_PENETRATION_EXEMPTIONS[route.id] !== undefined && p.height === SUB_BAND_PENETRATION_EXEMPTIONS[route.id]) continue;
      if (p.height >= 2.5) assert.ok(p.height >= 2.55, `${route.id} 穿点高度 ${p.height} 低于 A 区承载层下限 2.55`);
      else if (route.layer === 'water_supply' || route.layer === 'drainage') {
        assert.ok(p.height <= 0.8, `${route.id} 走地穿点高度应 ≤0.80m（给排水），实际 ${p.height}`);
      } else {
        // 2026-11-30 阶段 3.9：强/弱电允许设备安装高度穿墙（如阳台洗烘插座 1.85m），
        // 也允许随路线落入 ≤0.35m 垫层后的低位穿墙（如洗碗机专线 0.02m）。
        const resolved = resolveMepRoutes(config, sources).routes.find((r) => r.route.id === route.id);
        const layerH = config.layers[route.layer as keyof typeof config.layers]?.height ?? 0;
        const inFloorBand = (resolved?.points ?? []).some((pt) => (pt.y ?? layerH) <= 0.35);
        assert.ok(p.height > 0.8 || inFloorBand, `${route.id} 非给排水穿点高度 ${p.height} 既 >0.80m 又无垫层段，实际 ${p.height}`);
      }
    }
  }
  // 冷凝水坡度铁律在抬高后仍成立：全程非升 + 声明 1% 与几何一致（由 gravity_slope_geometry_mismatch = 0 兜住）
  assert.equal(countByCode(lintMepCoordination(config, sources, realContext()), 'gravity_slope_geometry_mismatch'), 0);
  for (const route of config.routes.filter((r) => r.layer === 'condensate' && r.method?.includes('gravity'))) {
    const ys = [route.from_height as number, ...(route.via ?? []).map((v) => v.y as number)];
    for (let i = 1; i < ys.length; i += 1) assert.ok(ys[i] <= ys[i - 1] + 1e-9, `${route.id} 第 ${i} 段上弯，违反重力铁律`);
  }
  // 2026-11-14 全带泵重画：绕不开梁带的 R5 残留随泵扬 2.70 + 1% 坡直达客卫而关闭——
  // 两条支管 from_height 由 2.52 改 2.70，末端低于完成面与 3.60m/1.30m 飞线一并消除；
  // R5 登记本身仍在 reason 历史段中（显式残留文字保留作审计线索，不再是现行残留）。
  for (const id of ['condensate-living', 'condensate-dining']) {
    const route = config.routes.find((r) => r.id === id)!;
    assert.equal(route.from_height, 2.70, `${id} 全带泵重画后 from_height 应为泵扬 2.70（R5 残留已关闭）`);
    assert.match(route.reason ?? '', /DEC-2026-10-06-R5 显式残留/);
    assert.match(route.reason ?? '', /随重画关闭/);
  }
});

test('DEC-2026-10-06-R5: floor-level plumbing layers are exempt from the ceiling clearance comparison', () => {
  // 走地给排水分层（water_supply 0.18 / drainage 0.10）与吊顶完成面无可比性，退出比较（DEC 明文授权）
  const result = lintMepCoordination(config, sources, realContext());
  const flagged = result.warnings.filter((issue) => issue.code === 'ceiling_clearance_unverified').map((issue) => issue.routeId);
  for (const route of config.routes) {
    if (route.layer === 'water_supply' || route.layer === 'drainage') {
      assert.equal(flagged.includes(route.id), false, `走地分层 ${route.id} 不应参与 ceiling_clearance_unverified 比较`);
    }
  }
  // 同一份配置、同一批点位：只要把 layer 换成吊顶承载层，比较立即恢复（证明不是"规则被关掉"而是"范围收窄"）
  const asCarried = structuredClone(config);
  const target = asCarried.routes.find((r) => r.id === 'water-kitchen-requirement')!;
  (target as { layer: string }).layer = 'strong_power';
  target.method = 'conduit';
  const lifted = lintMepCoordination(asCarried, sources, realContext());
  assert.ok(lifted.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified' && issue.routeId === 'water-kitchen-requirement'));
  // 六个承载层都参与；water_supply / drainage 都不参与
  for (const layer of ['strong_power', 'weak_power', 'refrigerant', 'condensate', 'supply_air', 'return_air', 'kitchen_exhaust']) {
    const probe = structuredClone(config);
    const route = probe.routes.find((r) => r.id === 'water-kitchen-requirement')!;
    (route as { layer: string }).layer = layer;
    route.method = 'conduit';
    const res = lintMepCoordination(probe, sources, realContext());
    assert.ok(res.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified' && issue.routeId === 'water-kitchen-requirement'), `${layer} 应参与 clearance 比较`);
  }
  for (const layer of ['water_supply', 'drainage']) {
    const probe = structuredClone(config);
    const route = probe.routes.find((r) => r.id === 'water-kitchen-requirement')!;
    (route as { layer: string }).layer = layer;
    const res = lintMepCoordination(probe, sources, realContext());
    assert.equal(res.warnings.some((issue) => issue.code === 'ceiling_clearance_unverified' && issue.routeId === 'water-kitchen-requirement'), false, `${layer} 应退出 clearance 比较`);
  }
});

// ── (f) 飞线依托检查（unsupported_span）：吊顶承载层的水平段必须有依托 ──

/** 支持检查专用 context：可注自定墙 / 实心吊顶分区 / suppressed 墙，不传墙时默认一面 x=1 的测试墙。 */
function supportContext(walls: Array<Record<string, unknown>> = [], zones: Array<Record<string, unknown>> = [], suppressed: string[] = []): MepLintLayoutContext {
  return {
    layout: {
      rooms: [], vertices: [], openEdges: [],
      walls: (walls.length ? walls : [{}]).map((w) => ({ id: 'w_test', x1: 1, z1: -1, x2: 1, z2: 1, height: 2.8, ...w })),
    } as unknown as ResolvedLayout,
    ...(zones.length ? { ceiling: zones as unknown as MepLintLayoutContext['ceiling'] } : {}),
    ...(suppressed.length ? { suppressedWallIds: suppressed } : {}),
  };
}
const FAR_WALL = { id: 'w_far', x1: 50, z1: 0, x2: 50, z2: 2 };
function flyingRoute(extra: Record<string, unknown> = {}) {
  // 2026-11-27 量房回填：ceiling_master_bath 北扩至 z=-0.39、东扩至 x=2.90，旧坐标 (0,0)→(3,0)
  // 落入该区空腔（完成面 2.50，管路 2.55 ≥ 2.50 即有依托）不再是“无依托开放空间”；
  // 改取客餐厅中部原顶区 (8,7)→(11,7)——DEC-2026-10-13-R4 定案客厅中部不做平吊、无吊顶分区，
  // 是现行模型里真正无吊顶的开放空间。crossed/cavity/jog 三处子用例随之平移，数值不变。
  return sample({
    id: 'fly', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.55, to_height: 2.55, from: { x: 8, z: 7, y: 2.55 }, to: { x: 11, z: 7, y: 2.55 }, ...extra,
  });
}

test('a mid-room horizontal run with no ceiling, wall, or screed support is flagged as flying', () => {
  const result = lintMepCoordination(flyingRoute(), sources, supportContext([FAR_WALL]));
  const found = result.errors.find((i) => i.code === 'unsupported_span')!; // must_fix 桶，R19 起进 errors[]
  assert.match(found.message, /flies unsupported for 3\.00m from \(8\.00,7\.00\) to \(11\.00,7\.00\) at 2\.55m/);
  assert.equal(found.category, 'must_fix_before_briefing');
  // 多段飞线：报最长一段 + 缺口统计；两段各 1.20m、共 2.40m
  const crossed = lintMepCoordination(flyingRoute(), sources, supportContext([{ id: 'w_mid', x1: 9.5, z1: 6, x2: 9.5, z2: 8 }]));
  const crossedFound = crossed.errors.find((i) => i.code === 'unsupported_span')!;
  assert.match(crossedFound.message, /flies unsupported for 1\.20m/);
  assert.match(crossedFound.message, /2 unsupported gaps totalling 2\.40m/);
});

test('runs inside a solid ceiling cavity, hugging a wall, crossing a wall, or in the screed are supported; open vertical drops are not', () => {
  // 吊顶空腔：实心分区（drop，完成面 = 2.8 − 0.3 = 2.50），管路 2.55 ≥ 2.50 即有依托
  const cavity = { id: 'cz', room: 'r', type: 'drop', thickness: 0.3, area: [7, 6, 12, 8] };
  const covered = lintMepCoordination(flyingRoute(), sources, supportContext([FAR_WALL], [cavity]));
  assert.equal([...covered.errors, ...covered.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 贴墙：0.10m ≤ 0.25m
  const hugged = lintMepCoordination(flyingRoute({ from: { x: 1.1, z: -0.9, y: 2.5 }, to: { x: 1.1, z: 0.9, y: 2.5 }, from_height: 2.5, to_height: 2.5 }), sources, supportContext());
  assert.equal([...hugged.errors, ...hugged.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 穿墙：短距穿越段全程在墙的贴墙距离内（声明缺口由 penetration_missing 另行负责）
  const crossing = lintMepCoordination(flyingRoute({ from: { x: 0.8, z: 0, y: 2.5 }, to: { x: 1.2, z: 0, y: 2.5 }, from_height: 2.5, to_height: 2.5 }), sources, supportContext());
  assert.equal([...crossing.errors, ...crossing.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 纯竖直段：开放空间里的长下引必须有依托；贴实体墙下引仍合法。
  const drop = lintMepCoordination(sample({
    id: 'drop', layer: 'strong_power', route_kind: 'physical', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.55, to_height: 0.3, from: { x: 0, z: 0 }, to: { x: 0, z: 0 },
  }), sources, supportContext([FAR_WALL]));
  assert.match(drop.errors.find((i) => i.code === 'unsupported_span')!.message, /vertical segment/);
  const wallDrop = lintMepCoordination(sample({
    id: 'wall-drop', layer: 'strong_power', route_kind: 'physical', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.55, to_height: 0.3, from: { x: 1.1, z: 0 }, to: { x: 1.1, z: 0 },
  }), sources, supportContext());
  assert.equal([...wallDrop.errors, ...wallDrop.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 0.30m 平面就位步里若高度落差穿过开放空间，也按3D长度采样，不能被短平面阈值漏掉。
  const diagonalDrop = lintMepCoordination(sample({
    id: 'diagonal-drop', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 0.02, to_height: 2.55,
    from: { x: 0, z: 0, y: 0.02 }, to: { x: 0, z: 0.3, y: 2.55 },
  }), sources, supportContext([FAR_WALL]));
  assert.match(diagonalDrop.errors.find((i) => i.code === 'unsupported_span')!.message, /diagonal segment/);
  // floor_branch_candidate is not a blanket clearance exemption: it must actually enter the floor band,
  // and its elevated portion still goes through the 3D support check.
  const mislabeledFloor = lintMepCoordination(flyingRoute({ method: 'floor_branch_candidate' }), sources, supportContext([FAR_WALL]));
  assert.ok([...mislabeledFloor.errors, ...mislabeledFloor.warnings].some((i) => i.code === 'floor_branch_missing_floor_band'));
  assert.ok([...mislabeledFloor.errors, ...mislabeledFloor.warnings].some((i) => i.code === 'unsupported_span'));
  // 垫层内水平段：floor_branch_candidate 进垫层后的平移
  const screed = lintMepCoordination(flyingRoute({ from_height: 0.02, to_height: 0.02, from: { x: 0, z: 0, y: 0.02 }, to: { x: 3, z: 0, y: 0.02 } }), sources, supportContext([FAR_WALL]));
  assert.equal([...screed.errors, ...screed.warnings].some((i) => i.code === 'unsupported_span'), false);
});

test('declared pipe stands support an exposed refrigerant run; invalid stations fail closed', () => {
  const stands = [0.15, 0.39, 0.63].map((at_m) => ({
    segment: 0,
    at_m,
    kind: 'pipe_stand',
    vibration_isolated: true,
    protective_sleeve: true,
    note: `合成平台支架 ${at_m}`,
  }));
  const route = {
    id: 'platform-refrigerant', layer: 'refrigerant', status: 'inferred', source_status: 'proposed',
    method: 'insulated_copper_trunk', diameter: 0.032, from_height: 0.70, to_height: 0.70,
    from: { x: 0, z: 0, y: 0.70 }, to: { x: 0.78, z: 0, y: 0.70 }, supports: stands,
  };
  const supported = lintMepCoordination(sample(route), sources, supportContext([FAR_WALL]));
  assert.equal([...supported.errors, ...supported.warnings].some((i) => i.code === 'unsupported_span'), false,
    '三处显式支架应把 0.78m 开放段打断为 ≤0.25m 无依托区间');
  const bare = lintMepCoordination(sample({ ...route, supports: [] }), sources, supportContext([FAR_WALL]));
  assert.ok(bare.errors.some((i) => i.code === 'unsupported_span'), '删掉支撑声明后必须重新报飞线');
  assert.throws(() => resolveMepRoutes(sample({ ...route, supports: [{ ...stands[0], at_m: 0.99 }] }), sources), /超出 segment 0 长度/);
  assert.throws(() => sample({ ...route, supports: [{ ...stands[0], vibration_isolated: false }] }), /必须声明 vibration_isolated 与 protective_sleeve/);
});

test('cabinet clamp stations support fixed-socket drops; removing them fails closed', () => {
  const route = {
    id: 'cabinet-drop', layer: 'strong_power', status: 'inferred', source_status: 'proposed',
    method: 'conduit', diameter: 0.02, from_height: 2.55, to_height: 2.55,
    from: { x: 8, z: 7, y: 2.55 }, to: { x: 11, z: 7, y: 2.55 },
    supports: [0.15, 0.45, 0.75, 1.05, 1.35, 1.65, 1.95, 2.25, 2.55, 2.85].map((at_m) => ({
      segment: 0, at_m, kind: 'cabinet_clamp', vibration_isolated: true, protective_sleeve: true, note: '合成柜侧管卡',
    })),
  };
  const supported = lintMepCoordination(sample(route), sources, supportContext([FAR_WALL]));
  assert.equal([...supported.errors, ...supported.warnings].some((issue) => issue.routeId === route.id && issue.code === 'unsupported_span'), false,
    '柜侧阻燃线槽管卡应把竖降段打断为有依托区间');
  const bare = lintMepCoordination(sample({ ...route, supports: [] }), sources, supportContext([FAR_WALL]));
  assert.ok([...bare.errors, ...bare.warnings].some((issue) => issue.routeId === route.id && issue.code === 'unsupported_span'),
    '删掉柜侧管卡声明后必须重新报飞线');
});

test('hugging a suppressed curtain wall is not support, and confirmed routes escalate to error', () => {
  // 幕墙不能挂载不能剔槽（AGENTS.md 铁律）→ 贴幕墙不构成依托
  const curtain = lintMepCoordination(flyingRoute({ from: { x: 1.1, z: -0.9, y: 2.5 }, to: { x: 1.1, z: 0.9, y: 2.5 }, from_height: 2.5, to_height: 2.5 }), sources, supportContext([], [], ['w_test']));
  assert.ok(curtain.errors.some((i) => i.code === 'unsupported_span')); // must_fix 桶，R19 起进 errors[]
  // confirmed 路由飞线升 error（与 penetration_missing 同策略）；requirement/candidate 归 envelope_approximation
  const confirmed = lintMepCoordination(flyingRoute({ status: 'confirmed', reason: 'x' }), sources, supportContext([FAR_WALL]));
  assert.ok(confirmed.errors.some((i) => i.code === 'unsupported_span'));
  const requirement = lintMepCoordination(flyingRoute({ source_status: 'design_requirement' }), sources, supportContext([FAR_WALL]));
  assert.equal(requirement.warnings.find((i) => i.code === 'unsupported_span')!.category, 'envelope_approximation');
});

test('endpoint jogs shorter than 0.3m and water layers stay out of the flying check', () => {
  // 0.25m 无依托 jog < 0.3m 阈值：不报
  const jog = lintMepCoordination(flyingRoute({ to: { x: 8.25, z: 7, y: 2.55 } }), sources, supportContext([FAR_WALL]));
  assert.equal([...jog.errors, ...jog.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 走地给排水分层不在吊顶承载层口径内（依托问题由坡度/正交规则管）
  const water = lintMepCoordination(sample({
    id: 'water-fly', layer: 'water_supply', status: 'pending', source_status: 'plan_supported', method: 'floor_branch',
    diameter: 0.025, from_height: 0.18, to_height: 0.80, from: { x: 0, z: 0, y: 0.18 }, to: { x: 3, z: 0, y: 0.8 },
  }), sources, supportContext([FAR_WALL]));
  assert.equal([...water.errors, ...water.warnings].some((i) => i.code === 'unsupported_span'), false);
});

test('fixture tail/head runs (≤2m at soffit band, endpoint on a point) count as support, mid-runs and out-of-band y do not', () => {
  // 末段+首段设备接线段：两端都是点位、各 ≤2m、y=2.70（原顶暗敷带）→ 全豁免（DEC-2026-10-07-F02）
  // sock_mbath_vanity / sock_mbath_batheheater 为 fixture 用真实点位（2026-11-27 主卫干湿分离
  // 放弃后 vanity 移入主卫内、贴 w_mbath_east 东墙北段，旧 (0.78,2.96) 坐标作废；现解算约 (2.80,0.76)）
  const tail = lintMepCoordination(sample({
    id: 'tail-ok', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.7, to_height: 2.7,
    from: 'sock_mbath_vanity', via: [{ x: 2.0, z: 1.5, y: 2.7 }], to: 'sock_mbath_batheheater',
  }), sources, supportContext([FAR_WALL]));
  assert.equal([...tail.errors, ...tail.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 首段设备起升段：from 为点位（outdoor_a2 6.4,0.5）、0.91m、y 在带内 → 豁免（外机连接管先例）
  const head = lintMepCoordination(sample({
    id: 'head-ok', layer: 'refrigerant', status: 'inferred', source_status: 'preliminary', method: 'insulated_copper_trunk',
    diameter: 0.032, from_height: 2.7, to_height: 2.7,
    from: 'outdoor_a2', via: [], to: { x: 5.5, z: 0.35, y: 2.7 },
  }), sources, supportContext([FAR_WALL]));
  assert.equal([...head.errors, ...head.warnings].some((i) => i.code === 'unsupported_span'), false);
  // 中段不豁免：中段 0.6m 横移照报。2026-12-04 主卫南墙回退后吊顶南界恢复 2.6025，
  // 新增主卧北条带平顶覆盖 z[2.6025,4.0525]，旧中段 z=2.8 落入空腔有依托；同时空调假梁
  // 南扩至 z[4.0525,5.510]。中段改走 z=5.7（两带以南的开放空间，无吊顶无墙），首段大部
  // 在空腔内、露出段 <0.3m 阈值，末段在带内且 ≤2m 仍豁免，唯中段 0.6m 飞线——断言语义不变。
  const mid = lintMepCoordination(sample({
    id: 'mid-no', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.7, to_height: 2.7,
    from: 'sock_mbath_vanity', via: [{ x: 2.0, z: 5.7, y: 2.7 }, { x: 2.6, z: 5.7, y: 2.7 }], to: 'sock_mbath_batheheater',
  }), sources, supportContext([FAR_WALL]));
  assert.ok([...mid.errors, ...mid.warnings].some((i) => i.code === 'unsupported_span'));
  // y 不在原顶暗敷带（2.66–2.85）且低于客卫完成面（2026-11-12 由 2.65 降至 2.50）：bend_corridor (7.2,4.3) 首段 1.12m ≤2m 但 y=2.40 → 照报
  // （原 y=2.55 在 2.65 完成面之下为暴露段；完成面降至 2.50 后 2.55 落入空腔有依托，改取 2.40 保持 off-band 前提）
  const offBand = lintMepCoordination(sample({
    id: 'band-no', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.4, to_height: 2.4,
    from: 'bend_corridor', via: [{ x: 6.2, z: 4.0, y: 2.4 }], to: 'net_gateway',
  }), sources, supportContext([FAR_WALL]));
  assert.ok([...offBand.errors, ...offBand.warnings].some((i) => i.code === 'unsupported_span'));
  // 超长：首段 0.85m 豁免后，末段 6.27m > 2.0m（客厅中部原顶区无依托）→ 照报
  // （sock_living_water (13.43,7.847) / net_living (7.2,7.7) 均为真实点位；z>5.2 出 ceiling_living 无吊顶；2026-12-10 批 A：中心地插 sock_living_center 删除，from 改东墙墙插 sock_living_water，首段 0.70m→0.85m，末段 3.86m→6.27m，断言语义不变）
  const tooLong = lintMepCoordination(sample({
    id: 'long-no', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.7, to_height: 2.7,
    from: 'sock_living_water', via: [{ x: 13.43, z: 7.0, y: 2.7 }], to: 'net_living',
  }), sources, supportContext([FAR_WALL]));
  assert.ok([...tooLong.errors, ...tooLong.warnings].some((i) => i.code === 'unsupported_span'));
  // 端点是内联坐标（非点位）：不构成设备接线语义，不豁免
  // 2026-11-27 量房回填：ceiling_master_bath 北扩至 z=-0.39，旧坐标 (3,0)→(1.5,0) 落入空腔；
  // 改取客餐厅中部原顶区 (11,7)→(9.5,7)（与 flyingRoute 同一无吊顶区），两段各 0.75m、共 1.5m。
  const inlineEnd = lintMepCoordination(sample({
    id: 'inline-no', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: 2.7, to_height: 2.7,
    from: { x: 11, z: 7, y: 2.7 }, via: [{ x: 10.25, z: 7, y: 2.7 }], to: { x: 9.5, z: 7, y: 2.7 },
  }), sources, supportContext([FAR_WALL]));
  assert.ok([...inlineEnd.errors, ...inlineEnd.warnings].some((i) => i.code === 'unsupported_span'));
});

// ── (e) DEC-2026-10-17-R16 共槽/汇流声明通道 ──

test('shared_trunk_with 声明对跳过 overlap；未声明的同线汇入仍报', () => {
  const base = {
    layer: 'drainage', status: 'inferred', source_status: 'plan_supported', construction_status: 'pending',
    method: 'gravity_floor_drain', diameter: 0.05, from_height: 0.02, to_height: 0.02,
    flow_direction: 'down', slope: 0.01,
  };
  // 干管沿 z=1（x 1→4）；支管沿 x=2 北来汇入 (2,1)——物理上是三通合流，不是碰撞。
  const trunk = { ...base, id: 'trunk-a', from: { x: 1, z: 1, y: 0.02 }, to: { x: 4, z: 1, y: 0.02 } };
  const branch = {
    ...base, id: 'branch-b', from: { x: 2, z: 2, y: 0.02 },
    via: [{ x: 2, z: 1.2, y: 0.016 }], to: { x: 2, z: 1, y: 0.012 },
  };
  const build = (routes: Array<Record<string, unknown>>) =>
    MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes });

  const undeclared = lintMepCoordination(build([trunk, branch]), sources);
  assert.ok(
    [...undeclared.errors, ...undeclared.warnings].some((i) => i.code === 'route_overlap'),
    '未声明的同线汇入必须保持显形',
  );

  const declared = lintMepCoordination(build([
    trunk,
    { ...branch, shared_trunk_with: ['trunk-a'], reason: '支管经三通汇入干管（DEC-2026-10-17-R16/R18 口径）' },
  ]), sources);
  assert.equal(
    declared.errors.filter((i) => i.code === 'route_overlap').length, 0,
    '声明 shared_trunk_with 后不再阻断',
  );
  // R18（业主裁定「不怕红,怕静默」）：声明不等于消失——以显形 warning 留在报告里供量房复核
  assert.ok(
    declared.warnings.some((i) => i.code === 'route_overlap_declared_trunk' && /DECLARED shared trunk/.test(i.message)),
    '声明对必须以 route_overlap_declared_trunk warning 显形',
  );
});

test('sill_crossings 声明跳过台体碰撞；未声明仍报（DEC-2026-10-17-R17）', () => {
  const route = {
    id: 'drop-through-sill', layer: 'strong_power', status: 'inferred', source_status: 'proposed',
    construction_status: 'pending', method: 'conduit', diameter: 0.02,
    from_height: 2.7, to_height: 0.3, from: { x: 3, z: 0.5, y: 2.7 },
    via: [{ x: 3, z: 0.5, y: 2.4 }], to: { x: 3, z: 0.5, y: 0.3 },
  };
  const bay = { id: 'test_bay', outline: [{ x: 2.5, z: 0 }, { x: 3.5, z: 0 }, { x: 3.5, z: 1 }, { x: 2.5, z: 1 }], sill: 2.12, height: 0.71 };
  const build = (routes: Array<Record<string, unknown>>) =>
    MepCoordinationSchema.parse({ version: '1', status: 'preliminary', layers, routes });
  const context = { baySills: [bay] };

  const undeclared = lintMepCoordination(build([route]), sources, context);
  assert.ok(undeclared.errors.some((i) => i.code === 'bay_sill_collision'), '未声明的台体穿越必须显形');

  const declared = lintMepCoordination(
    build([{ ...route, sill_crossings: ['test_bay'] }]),
    sources,
    context,
  );
  assert.equal(
    declared.errors.filter((i) => i.code === 'bay_sill_collision').length, 0,
    '声明 sill_crossings 后不再阻断',
  );
  // R18：声明以 bay_sill_crossing_declared warning 显形,不静默
  assert.ok(
    declared.warnings.some((i) => i.code === 'bay_sill_crossing_declared' && /DECLARED bay_sill/.test(i.message)),
    '声明穿越必须以 bay_sill_crossing_declared warning 显形',
  );
});

test('(f) 飞线依托：已声明 sill_crossings 的台体内算依托，未声明或超出台体标高区间仍是飞线（2026-12-05 厨房无主灯）', () => {
  // 厨房上飘窗底面 2.201、高 0.70，厨房空腔 2.70 的路线穿在台体里。ceiling_kitchen 北界收到飘窗前缘后
  // 吊顶分区不再盖住它，依托只能来自路线自己声明的 sill_crossings（管穿在台体里，与穿墙段同理）。
  // 声明对是否属实仍由 bay_sill_crossing_declared warning 显形，体碰撞由 bay_sill_collision 负责。
  const bay = { id: 'test_bay', outline: [{ x: 2.5, z: 0 }, { x: 3.5, z: 0 }, { x: 3.5, z: 1 }, { x: 2.5, z: 1 }], sill: 2.2, height: 0.7 };
  // ceiling 显式置空：不传时 lint 回退到真实配置的 sources.ceiling，测试坐标会碰巧落进真实吊顶分区。
  const context = { ...supportContext([FAR_WALL]), ceiling: [], baySills: [bay] };
  const inBay = (y: number, extra: Record<string, unknown> = {}) => sample({
    id: 'in-bay', layer: 'strong_power', status: 'inferred', source_status: 'proposed', method: 'conduit',
    diameter: 0.02, from_height: y, to_height: y, from: { x: 2.6, z: 0.5, y }, to: { x: 3.4, z: 0.5, y }, ...extra,
  });
  const flying = (result: ReturnType<typeof lintMepCoordination>): boolean => [...result.errors, ...result.warnings].some((i) => i.code === 'unsupported_span');

  const undeclared = lintMepCoordination(inBay(2.7), sources, context);
  assert.match(undeclared.errors.find((i) => i.code === 'unsupported_span')!.message, /flies unsupported for 0\.80m/, '未声明就进台体仍是飞线');
  assert.ok(undeclared.errors.some((i) => i.code === 'bay_sill_collision'), '体碰撞照报');

  const declared = lintMepCoordination(inBay(2.7, { sill_crossings: ['test_bay'] }), sources, context);
  assert.equal(flying(declared), false, '已声明穿越的台体内有依托');
  assert.ok(declared.warnings.some((i) => i.code === 'bay_sill_crossing_declared'), '声明对仍以 warning 显形');

  // 声明只覆盖 sill..sill+height：台体顶以上、底面以下都无依托
  assert.ok(flying(lintMepCoordination(inBay(2.95, { sill_crossings: ['test_bay'] }), sources, context)), '台体顶（2.90）以上仍是飞线');
  assert.ok(flying(lintMepCoordination(inBay(2.1, { sill_crossings: ['test_bay'] }), sources, context)), '底面（2.20）以下仍是飞线');
  // 声明的是别的台体（上下文里不存在），不给本台体依托
  assert.ok(flying(lintMepCoordination(inBay(2.7, { sill_crossings: ['another_bay'] }), sources, context)), '声明必须点名本台体');
  // 上下文里没有台体时不凭空出飘窗码，也不给台体依托（原 realContext harness 的「无上下文两码为 0」口径在此直接断言）
  const noBayContext = lintMepCoordination(inBay(2.7, { sill_crossings: ['test_bay'] }), sources, { ...supportContext([FAR_WALL]), ceiling: [] });
  assert.equal([...noBayContext.errors, ...noBayContext.warnings].some((i) => i.code.startsWith('bay_sill')), false, '无台体上下文不得出飘窗码');
  assert.ok(flying(noBayContext), '无台体上下文即无台体依托');
});
