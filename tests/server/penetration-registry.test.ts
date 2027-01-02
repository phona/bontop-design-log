// 防穿模规则层的登记表 / 豁免 / 严重级下限 / 机电参与策略 / 洞口规则 / 兄弟 mesh 不变式。
//
// 这一层是「配置与实现互为镜像」的守门测试：申报了没实现、实现了没申报、豁免缺
// reason/owner/expires、机电类型未申报参与策略，都必须 fail-closed。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { load as parseYaml } from 'js-yaml';
import { readFileSync } from 'node:fs';
import {
  IMPLEMENTED_RULES,
  PENETRATION_LAYER_CODES,
  PENETRATION_RULE_CODES,
  applyPenetrationPolicy,
  loadAntiPenetrationConfig,
  relationshipSpecsFromWaivers,
  validateAntiPenetrationRegistry,
  validateMepParticipation,
  resolveMepParticipation,
  type MepParticipationInput,
} from '../../shared/penetration/registry.js';
import { validateFurnitureOpenings } from '../../shared/penetration/openings.js';
import { relationshipExemptsPair, validateRuntimePenetration } from '../../shared/penetration/rules.js';
import { requiredClearance } from '../../shared/spatial-validation.js';
import { loadSceneInputs, buildRuntimeScene, collectPenetrationObjects } from '../../shared/penetration/scene.js';
import { multiPanelSlidingDoorOpenObbs } from '../../shared/penetration/envelopes.js';
import { FLOOR_Y } from '../../shared/render/SceneBuilder.js';
import type { SpatialIssue } from '../../shared/spatial-validation.js';

const issue = (code: string, entity: string, level: SpatialIssue['level'] = 'error'): SpatialIssue => ({
  level, code, entity, source: 'test', message: `${code} on ${entity}`, evidence: {},
});

describe('anti-penetration registry', () => {

  it('fails closed when config declares a rule with no implementation', () => {
    const config = loadAntiPenetrationConfig();
    config.rules.push({ id: 'pen.furniture.teleport', codes: ['furniture_teleport_collision'], kinds: 'x', severity: 'error', enabled: true });
    const issues = validateAntiPenetrationRegistry(config);
    assert.ok(issues.some((item) => item.code === 'pen.rule_unimplemented' && item.entity === 'pen.furniture.teleport'));
  });

  it('fails closed when an implemented rule is missing from config', () => {
    const config = loadAntiPenetrationConfig();
    config.rules = config.rules.filter((rule) => rule.id !== 'pen.furniture.opening_blocked');
    const issues = validateAntiPenetrationRegistry(config);
    assert.ok(issues.some((item) => item.code === 'pen.rule_undeclared' && item.entity === 'pen.furniture.opening_blocked'));
  });

  it('rejects duplicate rule ids, bad severity and unknown codes', () => {
    const config = loadAntiPenetrationConfig();
    config.rules.push({ ...config.rules[0] });
    config.rules.push({ id: 'pen.bad.severity', codes: [], kinds: 'x', severity: 'fatal' as 'error', enabled: true });
    config.rules.push({ id: 'pen.bad.code', codes: ['not_a_real_code'], kinds: 'x', severity: 'error', enabled: true });
    const codes = validateAntiPenetrationRegistry(config).map((item) => item.code);
    assert.ok(codes.includes('pen.rule_duplicate'));
    assert.ok(codes.includes('pen.rule_severity_invalid'));
    assert.ok(codes.includes('pen.rule_code_unknown'));
  });
});

describe('penetration severity floor', () => {
  const config = loadAntiPenetrationConfig();

  it('lets config tighten a warning but never loosen an error', () => {
    const tightened = applyPenetrationPolicy([issue('pen.furniture.opening_blocked', 'a↔b', 'warning')], config, '2026-10-09');
    assert.equal(tightened[0].level, 'error', 'config severity is a floor and may only tighten');

    const kept = applyPenetrationPolicy([issue('furniture_wall_collision', 'a↔b', 'error')], config, '2026-10-09');
    assert.equal(kept[0].level, 'error', 'config can never盖住 a rule-level error');

    const untouched = applyPenetrationPolicy([issue('furniture_glass_clearance_insufficient', 'a↔b', 'warning')], config, '2026-10-09');
    assert.equal(untouched[0].level, 'warning', 'glass clearance stays warning: floor is warning');
  });

  it('downgrades a disabled rule to info instead of silently dropping it', () => {
    const disabled = parseYaml(readFileSync(new URL('../../config/anti-penetration.yaml', import.meta.url), 'utf8')) as typeof config;
    disabled.rules = disabled.rules.map((rule) => (rule.id === 'pen.furniture.ceiling' ? { ...rule, enabled: false } : rule));
    const issues = applyPenetrationPolicy([issue('furniture_ceiling_collision', 'a↔b', 'error')], disabled, '2026-10-09');
    assert.equal(issues.length, 1, 'a disabled rule must still be visible');
    assert.equal(issues[0].level, 'info');
    assert.match(issues[0].message, /已在配置中禁用/);
  });
});

describe('penetration waivers', () => {
  const base = loadAntiPenetrationConfig();
  const config = {
    ...base,
    waivers: [{
      id: 'w-test-01', rule: 'pen.furniture.furniture', pair: ['furniture:kitchen:fridge:5', 'furniture:kitchen:kitchen_cabinet_run:4'] as [string, string],
      reason: 'test waiver', owner: 'owner', expires: '2027-06-30',
    }],
  };

  it('suppresses only the exact declared pair, in either order', () => {
    const forward = applyPenetrationPolicy([issue('furniture_furniture_collision', 'furniture:kitchen:fridge:5↔furniture:kitchen:kitchen_cabinet_run:4')], config, '2026-10-09');
    assert.equal(forward.length, 0);
    const backward = applyPenetrationPolicy([issue('furniture_furniture_collision', 'furniture:kitchen:kitchen_cabinet_run:4↔furniture:kitchen:fridge:5')], config, '2026-10-09');
    assert.equal(backward.length, 0);
    const other = applyPenetrationPolicy([issue('furniture_furniture_collision', 'furniture:kitchen:fridge:5↔furniture:kitchen:sink:8')], config, '2026-10-09');
    assert.equal(other.length, 1, 'waivers bind stable runtime ids, never a whole type');
  });

  it('revives an expired waiver as an error carrying the waiver id', () => {
    const expired = { ...config, waivers: [{ ...config.waivers![0], expires: '2026-01-01' }] };
    const issues = applyPenetrationPolicy([issue('furniture_furniture_collision', 'furniture:kitchen:fridge:5↔furniture:kitchen:kitchen_cabinet_run:4')], expired, '2026-10-09');
    assert.equal(issues.length, 1);
    assert.equal(issues[0].level, 'error');
    assert.match(issues[0].message, /w-test-01/);
    assert.equal((issues[0].evidence as { expired_waiver?: string }).expired_waiver, 'w-test-01');
  });

  it('rejects waivers without reason/owner/expires or with an unknown rule', () => {
    const broken = {
      ...base,
      waivers: [
        { id: 'w-bad-01', rule: 'pen.furniture.furniture', pair: ['a', 'b'] as [string, string], reason: '', owner: '', expires: '' },
        { id: 'w-bad-02', rule: 'pen.nope', pair: ['a', 'b'] as [string, string], reason: 'r', owner: 'o', expires: '2027-01-01' },
      ],
    };
    const codes = validateAntiPenetrationRegistry(broken).map((item) => item.code);
    assert.ok(codes.includes('pen.waiver_incomplete'));
    assert.ok(codes.includes('pen.waiver_rule_unknown'));
  });
});

describe('relationship waiver migration (2026-10-09)', () => {
  // 历史：迁移前 `config/spatial-validation.yaml` 有13条 relationships 白名单（HEAD f6be0ab）；迁入 waivers[] 后，2026-10-14 冰箱移位使 `kitchen_fridge_corner` 成为死关系并移除（12条）；2026-10-17 提交 99c5b20 给净水器建模时新增 `kitchen_ro_purifier_inside_sink_base`（contained，水槽柜内嵌），现锁13条仍适用的关系；2026-11-05 客卫机器人仓几何落地新增 `robot_dock_in_gbath_vanity_bay`（contained，基站泊入台盆下开放格），现锁14条；2026-11-13 issue #116 退役主卫条带柜组与 950 衣柜（`vanity_layers` / `vanity_layers_upper` / `wardrobe_top_pelmet`），现锁11条；2026-11-27 干湿分离放弃、机器人泊位移至主走廊，退役 `robot_dock_in_gbath_vanity_bay`，现锁10条；2026-11-27 晚业主裁定柜体开口放基站、泊位移回 z≈0.35，新增 `kitchen_robot_dock_cabinet_notch`（contained，基站入北墙地柜开口），现锁11条；2026-12-04 厨房重排：转角关系改绑北柜↔烤箱柜，新增烤箱↔灶台 attached，现锁15条；2026-12-06 烟道包砖：新增包管包含井体 contained 与装饰罩坐烟机顶 stacked，现锁17条；2026-12-10 软装换款：新增地毯叠放 3 条 stacked（rug_living↔sofa_3seat / footstool / side_table，15mm 毯厚、脚在毯上属合法叠放），现锁20条。
  // 少一条 = 合法叠放被误报成穿模；多一条 = 悄悄放行一次真互撞；保留本历史说明供差异追溯。
  // 2026-12-12 梳妆台组首落盘（616699ca）曾加 mb_bed_south_bedside_contact（attached）：三斗柜北缘与床装饰
  // 边梁 runtime 互压 10mm，理由还把柜位写成「业主指定」，不实；同日验收把柜子南移 0.06m（到边梁实体净空
  // 0.05）后删除，仍锁 17 条。这条「多一条 = 悄悄放行一次真互撞」正是它的写照，故留档。
  // 2026-12-12 晚（梳妆台坐东朝西）：新增 dressing_cabinet_under_table（contained，柜站梳妆台台面下
  // 床头端承托台面；柜 footprint ⊂ 桌 footprint），锁 18 条。2026-12-13 业主定稿：台面改 750 长、北挑 150
  // 盖柜体南端、柜顶 0.500 露出、背板删除，柜 footprint 不再是桌 footprint 子集，「内含」语义失效——
  // 删除该 contained 条目、原位替换为 dressing_cabinet_top_overhang（stacked，同 pair，柜+台面一体构造，
  // Ø70 圆柱承托），仍锁 18 条。这是同一组关系的一对一替换（写法同 kitchen countertop_run 台面外伸），
  // 不是新增放行：条数不变、pair 不变、owner/expires 不变，只换 id/kind/reason 以匹配新构造。
  // 2026-12-14 洗烘并排：删除 laundry_stack（叠放→并排，面贴面不算重叠），18→17。
  // 2026-12-16 厨房烤箱北移 A 方案 + 吊柜带替代装饰罩（仍锁 17 条，一一替换不留死条目）：
  //   - 删除 kitchen_hood_cover_stacked（装饰罩退场，改 cabinet_base 烟机吊柜带，走质检竖向分层豁免）；
  //   - countertop_run_corner 的东端由东北柜改接北墙第 4 站烤箱柜（pair 改 north_oven，条目与条数不变）；
  //   - kitchen_cabinet_corner_join、kitchen_oven_east_join 的 pair 不变（东墙北端改普通柜、仍是同一组地柜），reason 改写；
  //   - kitchen_dishwasher_under_counter_corner 的东侧邻柜由东北柜改烤箱柜（pair 改 north_oven）；
  //   - 新增 kitchen_north_run_oven_join（第 4 站烤箱柜↔东北柜台面端部叠合 40mm，attached）。
  // 2027-01-02 导台C落模：删填板豁免、东柜台面独立、新增东凸台面/洞洞板净空/柜内路由器3条，23→25。
  // 2026-12-20 餐桌换源氏 H0750 Ø1.10 圆桌 + H00S12 椅×4（业主定版）：新增 4 条
  // dining_round110_chair_{n1,n2,s1,s2}（attached，圆桌方形 AABB 角部空缺与椅包络
  // z 向重叠 0.07m 的假阳，真几何不相碰），19→23 条。
  const CURRENT_WAIVER_RELATIONSHIPS = [
    { id: 'countertop_run', type: 'stacked', pair: ['kitchen.cabinet_run_north_west', 'kitchen.countertop_bridge'] },
    { id: 'countertop_run_corner', type: 'stacked', pair: ['kitchen.countertop_bridge', 'kitchen.cabinet_run_north_oven'] },
    { id: 'dressing_stool_storage', type: 'contained', pair: ['mb.dressing_stool', 'mb.dressing_table'] },
    { id: 'sideboard_tall_countertop_coffee', type: 'stacked', pair: ['ld.waterbar_cabinet', 'ld.coffee_machine'] },
    { id: 'sideboard_tall_countertop_dispenser', type: 'stacked', pair: ['ld.waterbar_cabinet', 'ld.dispenser_s1'] },
    { id: 'kitchen_cabinet_corner_join', type: 'attached', pair: ['kitchen.cabinet_run_north_east', 'kitchen.cabinet_run_oven'] },
    { id: 'kitchen_oven_east_join', type: 'attached', pair: ['kitchen.cabinet_run_oven', 'kitchen.cabinet_run_east'] },
    { id: 'kitchen_north_run_oven_join', type: 'attached', pair: ['kitchen.cabinet_run_north_oven', 'kitchen.cabinet_run_north_east'] },
    { id: 'island_west_cabinet_countertop', type: 'stacked', pair: ['ld.island_cabinet_w', 'ld.island'] },
    { id: 'island_east_cabinet_countertop', type: 'stacked', pair: ['ld.island_cabinet_e', 'ld.island_east_top'] },
    { id: 'island_north_east_countertop', type: 'stacked', pair: ['ld.island_cabinet_w', 'ld.island_countertop_north_east'] },
    { id: 'island_north_east_pegboard', type: 'stacked', pair: ['kitchen.flue_pegboard', 'ld.island_countertop_north_east'] },
    { id: 'island_router_contained', type: 'contained', pair: ['ld.island_cabinet_e', 'ld.island_router'] },
    { id: 'kitchen_dishwasher_under_counter', type: 'attached', pair: ['kitchen.cabinet_run_north_west', 'kitchen.dishwasher'] },
    { id: 'kitchen_dishwasher_under_counter_corner', type: 'attached', pair: ['kitchen.cabinet_run_north_oven', 'kitchen.dishwasher'] },
    { id: 'kitchen_sink_cutout', type: 'attached', pair: ['kitchen.cabinet_run_north_west', 'kitchen.sink'] },
    { id: 'kitchen_cooktop_cutout', type: 'attached', pair: ['kitchen.cabinet_run_east', 'kitchen.gas_stove'] },
    { id: 'kitchen_ro_purifier_inside_sink_base', type: 'contained', pair: ['kitchen.cabinet_run_north_west', 'kitchen.ro_purifier'] },
    { id: 'kitchen_robot_dock_cabinet_notch', type: 'contained', pair: ['kitchen.cabinet_run_north_west', 'gbath.robot_dock'] },
    { id: 'kitchen_ro_under_sink_bowl', type: 'contained', pair: ['kitchen.sink', 'kitchen.ro_purifier'] },
    { id: 'kitchen_flue_box_contains_shaft', type: 'contained', pair: ['kitchen.flue_box', 'kitchen.flue_shaft'] },
    { id: 'dining_round110_chair_n1', type: 'attached', pair: ['ld.dining_table', 'ld.dining_chair_n1'] },
    { id: 'dining_round110_chair_n2', type: 'attached', pair: ['ld.dining_table', 'ld.dining_chair_n2'] },
    { id: 'dining_round110_chair_s1', type: 'attached', pair: ['ld.dining_table', 'ld.dining_chair_s1'] },
    { id: 'dining_round110_chair_s2', type: 'attached', pair: ['ld.dining_table', 'ld.dining_chair_s2'] },
  ];

  it('keeps the 25 current migrated relationships as complete waivers carrying the original kind', () => {
    const config = loadAntiPenetrationConfig();
    const waivers = config.waivers ?? [];
    assert.equal(waivers.length, CURRENT_WAIVER_RELATIONSHIPS.length, 'one waiver per current relationship, no more no less');
    for (const expected of CURRENT_WAIVER_RELATIONSHIPS) {
      const waiver = waivers.find((item) => item.id === expected.id);
      assert.ok(waiver, `waiver ${expected.id} is missing`);
      assert.equal(waiver!.rule, 'pen.furniture.furniture', 'these waivers exempt furniture-vs-furniture only');
      assert.deepEqual([...waiver!.pair].sort(), [...expected.pair].sort(), `waiver ${expected.id} must bind the same stable runtime id pair`);
      assert.equal(waiver!.kind, expected.type, `waiver ${expected.id} must carry the original semantic type`);
      assert.ok(waiver!.reason.length > 20, `waiver ${expected.id} needs a readable reason, not a placeholder`);
      assert.ok(waiver!.owner.length > 0, `waiver ${expected.id} needs an owner`);
      assert.match(waiver!.expires, /^\d{4}-\d{2}-\d{2}$/, `waiver ${expected.id} needs a YYYY-MM-DD expiry`);
    }
    // 语义类型必须仍是原来的三种之一：kind 是留档信息，不该悄悄长出新值。
    for (const waiver of waivers) {
      assert.ok(['stacked', 'attached', 'contained'].includes(waiver.kind ?? ''), `waiver ${waiver.id} has an unknown kind`);
    }
  });

  it('derives exactly the current runtime relationship pairs from waivers', () => {
    const config = loadAntiPenetrationConfig();
    const specs = relationshipSpecsFromWaivers(config);
    const expected = new Set(CURRENT_WAIVER_RELATIONSHIPS.map((item) => [...item.pair].sort().join('|')));
    const actual = new Set(specs.map((spec) => [...(spec.objects ?? [])].sort().join('|')));
    assert.deepEqual([...actual].sort(), [...expected].sort(), 'the derived relationship set must be pair-identical');

    // 判定口径：对**全部** runtime 家具对，豁免结论与迁移前逐条一致（不是只查这 15 对）。
    const inputs = loadSceneInputs();
    const collected = collectPenetrationObjects(buildRuntimeScene(inputs), inputs.structuralPaths);
    const ids = collected.furniture.map((entry) => entry.id);
    const expectedExempts = (a: string, b: string) => CURRENT_WAIVER_RELATIONSHIPS.some((item) => {
      const [x, y] = [a, b].sort();
      const [p, q] = [...item.pair].sort();
      return x === p && y === q;
    });
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        assert.equal(
          relationshipExemptsPair(ids[i], ids[j], specs),
          expectedExempts(ids[i], ids[j]),
          `pair ${ids[i]} / ${ids[j]} changed its exemption verdict`,
        );
      }
    }
  });

  it('lets the waiver policy suppress exactly what the old relationship whitelist suppressed', () => {
    const config = loadAntiPenetrationConfig();
    const specs = relationshipSpecsFromWaivers(config);
    const inputs = loadSceneInputs();
    const collected = collectPenetrationObjects(buildRuntimeScene(inputs), inputs.structuralPaths);
    const common = {
      furniture: collected.furniture,
      walls: collected.walls,
      glass: collected.glass,
      ceilings: collected.ceilings,
      mepTypes: inputs.config.mep_coordination_types,
      collisionMargin: inputs.config.tolerance_profiles?.default?.collision_margin ?? 0.005,
      glassRequiredClearance: requiredClearance(inputs.config.tolerance_profiles?.curtain_wall ?? {}),
      source: 'test',
    };
    // 迁移前：关系白名单在 rules.ts 内部拦；迁移后：waiver 策略在 registry.ts 拦。
    // 两者的净结果必须同一个集合。
    const withWhitelist = validateRuntimePenetration({ ...common, relationships: specs });
    const withoutWhitelist = validateRuntimePenetration(common);
    const key = (issue: SpatialIssue) => `${issue.code}|${issue.entity}`;
    const whitelistKeys = new Set(withWhitelist.map(key));
    const suppressed = withoutWhitelist.filter((issue) => !whitelistKeys.has(key(issue)));
    assert.ok(suppressed.length > 0, 'the migrated whitelist must still suppress real overlaps');
    const kept = applyPenetrationPolicy(withoutWhitelist, config, '2026-10-09');
    assert.deepEqual(kept.map(key).sort(), withWhitelist.map(key).sort(), 'waiver policy must reproduce the whitelist result exactly');
  });
});

describe('mep participation policy', () => {
  const config = loadAntiPenetrationConfig();

  it('declares every placed mep coordination type', () => {
    const inputs = loadSceneInputs();
    const declared = new Set((config.mep_parts?.participation ?? []).flatMap((entry) => entry.types));
    const placed = new Set<string>();
    for (const items of Object.values(inputs.house.furnishings ?? {})) {
      for (const item of items) {
        const raw = item as unknown as Record<string, unknown>;
        if (raw.x === undefined && raw.z === undefined && raw.wall === undefined && raw.along === undefined) continue;
        placed.add(String(raw.type ?? ''));
      }
    }
    for (const type of placed) {
      if (!(inputs.config.mep_coordination_types ?? []).includes(type)) continue;
      assert.ok(declared.has(type), `placed mep type ${type} must declare a participation policy`);
    }
  });

  it('fails closed when a placed mep type has no declared policy', () => {
    const inputs: MepParticipationInput = {
      house: { furnishings: { master_bedroom: [{ type: 'mb_vanity_pvc_box', x: 1, z: 1 }] } },
      config: { mep_coordination_types: ['mb_vanity_pvc_box'] },
    };
    const issues = validateMepParticipation(inputs, { ...config, mep_parts: { participation: [] } });
    assert.ok(issues.some((item) => item.code === 'pen.mep_participation_undeclared' && item.level === 'error'));
  });

  it('resolves the declared policy per type (empty participation since the condensate chain retired)', () => {
    // 2026-11-13 issue #116：冷凝链退役，mep_parts participation 已清空——通顶柜
    // mb_full_height_cabinet 不是 MEP 协调类型（柜内不再走管），故无策略；未在任何
    // participation 里出现的类型同样无策略（sofa_3seat 对照）。
    assert.equal(resolveMepParticipation('mb_full_height_cabinet', config), undefined);
    assert.equal(resolveMepParticipation('sofa_3seat', config), undefined);
  });
});

describe('furniture vs door openings', () => {
  // 墙夹具带 thickness/line_datum（2026-11-29 阶段 1）：洞口清宽矩形按墙厚度解算
  // （shared/wall-faces.ts），无声明的墙 fail-closed 拒解。
  const wall = (id: string, x1: number, z1: number, x2: number, z2: number) => ({ id, x1, z1, x2, z2, height: 2.8, thickness: 0.12, line_datum: 'centerline' as const, openings: [] as never[] });
  const entry = (entity: string, type: string, minY: number, maxY: number, minX: number, maxX: number, minZ: number, maxZ: number) => ({
    entity, type, box: { minX, maxX, minY, maxY, minZ, maxZ },
  });

  it('reports furniture whose footprint blocks the door clear width', () => {
    const walls = [{
      ...wall('w_test', 0, 0, 3, 0),
      openings: [{ id: 'd_test', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1 }],
    }];
    const issues = validateFurnitureOpenings({
      walls: walls as never,
      furniture: [entry('furniture:room:wardrobe_180:0', 'wardrobe_180', 0, 2.4, 1.2, 1.8, -0.3, 0.3)],
      source: 'test',
    });
    assert.ok(issues.some((item) => item.code === 'pen.furniture.opening_blocked' && item.level === 'error'));
    assert.equal((issues[0].evidence as { opening?: string }).opening, 'd_test');
  });

  it('uses the finished frame cut for clear width and allows furniture in side infill', () => {
    const walls = [{
      ...wall('w_test', 0, 0, 3, 0),
      openings: [{ id: 'd_finished', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1, door_leaf_width: 0.8, door_leaf_height: 2.0, swing: 'inward', hinge: 'start' }],
    }];
    // 毛坯 x[1.05,1.95]；成品门框外沿 x[1.05,1.90]。
    const inInfill = entry('furniture:room:desk:0', 'desk', 0, 0.75, 1.92, 2.02, -0.3, 0.3);
    assert.deepEqual(validateFurnitureOpenings({ walls: walls as never, furniture: [inInfill], source: 'test' }), []);
    const inCut = entry('furniture:room:desk:1', 'desk', 0, 0.75, 1.85, 1.92, -0.3, 0.3);
    assert.ok(validateFurnitureOpenings({ walls: walls as never, furniture: [inCut], source: 'test' }).some((item) => item.code === 'pen.furniture.opening_blocked'));
  });

  it('ignores furniture entirely outside the wall thickness even inside the expanded jamb rectangle', () => {
    const walls = [{
      ...wall('w_test', 0, 0, 3, 0),
      openings: [{ id: 'd_test', type: 'pocket_door', x: 1.5, z: 0, width: 0.9, height: 2.1 }],
    }];
    const issues = validateFurnitureOpenings({
      walls: walls as never,
      furniture: [entry('furniture:room:pocket_door_appliance_cabinet:0', 'pocket_door_appliance_cabinet', 0, 2.0, 1.2, 1.8, 0.08, 0.43)],
      source: 'test',
    });
    assert.equal(issues.length, 0, '墙盒外家具不占用洞口清宽；expanded rect 不能单独判挡门');
  });

  it('ignores objects above the passage clear height, below the floor and windows', () => {
    const walls = [{
      ...wall('w_test', 0, 0, 3, 0),
      openings: [
        { id: 'd_test', type: 'door', x: 1.5, z: 0, width: 0.9, height: 2.1 },
        { id: 'w_test_win', type: 'window', x: 0.5, z: 0, width: 1.5, height: 1.4, sill: 0.9 },
      ],
    }];
    const ceilingMounted = entry('furniture:room:condensate_pipe_ac_outlet:0', 'condensate_pipe_ac_outlet', 2.63, 2.67, 1.2, 1.8, -0.3, 0.3);
    const kickboard = entry('furniture:room:skirt:0', 'skirt', 0, 0.01, 1.2, 1.8, -0.3, 0.3);
    const atWindow = entry('furniture:room:desk:0', 'desk', 0, 0.75, 0.2, 0.8, -0.4, 0.4);
    const issues = validateFurnitureOpenings({ walls: walls as never, furniture: [ceilingMounted, kickboard, atWindow], source: 'test' });
    assert.equal(issues.length, 0, 'ceiling-mounted parts, skirt boards and window openings must not count as blocking');
  });
});

describe('penetration collection invariants', () => {
  it('honours the declared sibling_policy: one runtime entry per placed furniture entity', () => {
    // config/anti-penetration.yaml 的 sibling_policy.one_entry_per_entity 是显式声明；
    // 2026-10-09 实测 60/60。复合家具一旦开始产出多条记录，家具互撞就会出现兄弟 mesh
    // 假阳——这里先红，再决定是豁免还是修几何，不加推测性规则。
    const config = loadAntiPenetrationConfig();
    assert.equal(config.sibling_policy?.one_entry_per_entity, true, 'sibling_policy must stay declared');
    const inputs = loadSceneInputs();
    const collected = collectPenetrationObjects(buildRuntimeScene(inputs), inputs.structuralPaths);
    const counts = new Map<string, number>();
    for (const item of collected.furnitureEntries) counts.set(item.entity, (counts.get(item.entity) ?? 0) + 1);
    const duplicated = [...counts.entries()].filter(([, count]) => count > 1);
    assert.deepEqual(duplicated, [], 'one runtime entity must not produce several collection entries');
  });

  it('keeps the penetration code registry free of duplicates', () => {
    assert.equal(new Set(PENETRATION_RULE_CODES).size, PENETRATION_RULE_CODES.length);
    assert.equal(new Set(PENETRATION_LAYER_CODES).size, PENETRATION_LAYER_CODES.length);
  });

  it('keeps the guest-bath door OBB vertical range identical to the rendered leaf', () => {
    const inputs = loadSceneInputs();
    const scene = buildRuntimeScene(inputs);
    scene.scene.updateMatrixWorld(true);
    const id = 'multi_panel_sliding_door_gbath';
    const element = inputs.elements.find((item) => item.id === id);
    assert.ok(element?.type === 'multi_panel_sliding_door_run');
    const group = scene.index.multiPanelSlidingDoorGroups.get(id)!;
    const bottomMesh = group.getObjectByName(`multi_panel_sliding_door:${id}:bar:0:-1`) as THREE.Mesh;
    const topMesh = group.getObjectByName(`multi_panel_sliding_door:${id}:bar:0:1`) as THREE.Mesh;
    const bounds = new THREE.Box3().setFromObject(bottomMesh);
    const topBounds = new THREE.Box3().setFromObject(topMesh);
    const obb = multiPanelSlidingDoorOpenObbs(element, inputs.layout.walls, inputs.layout.rooms, FLOOR_Y)[0];
    assert.ok(Math.abs(obb.center.y - obb.half[1] - bounds.min.y) < 1e-9);
    assert.ok(Math.abs(obb.center.y + obb.half[1] - topBounds.max.y) < 1e-9);
    assert.ok(bounds.min.y > FLOOR_Y, '台阶抬高后的门扇不得仍落在旧干区底面');
  });
});
