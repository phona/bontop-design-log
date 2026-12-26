import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { buildMepFurnitureCollisionVolumes } from '../../server/mep-lint-context.js';
import { lintElectricalTopology } from '../../shared/electrical-lint.js';
import { lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import type { MepCoordination } from '../../shared/mep-hvac-coordination-schema.js';
import { parseElectricalTopology, parsePlumbingPoints } from '../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import {
  buildDuctExclusionVolumes,
  lintPointDuctExclusions,
  DUCT_EXCLUSION_RULE_CODE,
  DUCT_EXCLUSION_TYPES,
} from '../../shared/point-duct-exclusion.js';
import type { ElectricalPoint, FurnishingsYaml, PlumbingPoint, VertexLayoutYaml } from '../../shared/types.js';

const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as ElectricalPoint[];
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const topology = parseElectricalTopology(readFileSync('config/electrical-topology.yaml', 'utf8'), electrical);
const layout = resolveLayout(parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
const furnishings = (parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml }).furnishings ?? {};
const indexes = buildPlacementIndexes({
  geometry: { walls: layout.walls },
  furnishings,
  anchors: { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
});
assert.deepEqual(indexes.furnitureDiagnostics, []);

const lint = (points: ElectricalPoint[]) => lintElectricalTopology(topology, points, { layout, furnishings });
const hits = (points: ElectricalPoint[]) => lint(points).errors.filter((issue) => issue.code === DUCT_EXCLUSION_RULE_CODE);

// w_ent_west 自南端 z=2.45 起算：z=1.15 → along=1.30；z=0.365 → along=2.085。
// w_kit_south 自西端 x=7.4005 起算：x=10.37 → along=2.9695。
function probe(id: string, wall: string, wallSide: 'west' | 'north', along: number, height: number): ElectricalPoint {
  return {
    id,
    status: 'inferred',
    room: 'kitchen',
    wall,
    wallSide,
    along,
    type: 'socket',
    height,
    note: '测试夹具：编排脚本反向探针，勿提交',
  };
}

function plumbingProbe(id: string, type: string, along = 1.30, height = 1.15) {
  return {
    id,
    room: 'kitchen',
    type,
    status: 'inferred' as const,
    wall: 'w_ent_west',
    wallSide: 'west' as const,
    along,
    height,
  };
}

test('现状 122 个电气点位与全部给排水点位均不落入排除体，duct 类型豁免 2 条', () => {
  assert.equal(electrical.length, 122, '2026-12-26 删西筒灯 123→122；2026-12-19 v17 收口机器实算 125→123（三键合并/玄关删柜面/书房中部取消/主卧西南明装等净 −2）；2026-12-17 儿童房床头北侧补两点 122→124；2026-12-17 镜柜面光主卫补点 121→122；2026-12-16 走廊夜灯合并删西端点，121→120；上一态 121 = 2026-12-16 业主裁定删 net_ap_corridor/net_parent/net_study/net_child 四个网口，125→121；2026-12-16 删除客厅机器人退役插座 sock_living_robot，126→125；2026-12-16 业主裁定：新增门边餐灯双控开关 switch_dining_entry，124→125；2026-12-15 业主裁定儿童房加 25cm 窗帘盒并补电动窗帘预留电位：新增 sock_child_curtain，123→124；上一态 2026-12-15 业主裁定删除东柜顶第 4 盏筒灯 light_living_east_down_4（2026-12-11 roam3 评审 P1-4 新增、无业主裁定在先；东柜柜顶照明改由第 3 盏可调角灯头承担）：本钉数的是 config/electrical.yaml 的点位条目总数，124→123；2026-12-14 室内点位与开关：CTRL-03 新增 sock_corridor_west_sensor_night、PRIV-04 新增 sock_master_bath_exit_west / sock_master_entry_north、CTRL-18 删除 light_child_desk_soffit，122→124；2026-12-14 合并客厅半去客厅化/玄关改造：sock_living_tv_east / net_living_east / light_living_east_down_4 / sensor_entry_foyer 四点加入、sock_living_tv_high 退场，119→122；2026-12-14 业主裁定装垃圾处理器，新增水槽柜内带开关五孔 sock_kitchen_disposer，118→119；2026-12-11 新增儿童房书桌射灯 light_child_desk_soffit 119→120、业主裁定全屋不装地插删 sock_master_projector 120→119；2026-12-10 床边对称性核查：客房北床头补灯控 switch_guest_bed_n，117→118；同日主卫门前过道补筒灯 light_mbath_door_corridor，118→119（合并树实算=119）；批 A：删中心地插 sock_living_center，118→117；2026-12-10 主卧薄窗帘盒两条灯带点位退场，120→118；此前 2026-12-09 删入户花园两点 122→120'); // 2026-12-09 删 3 增 2（夜灯改插座改名不增减），123→122 // 2026-12-07 全屋筒灯评审：新增 10、删除 8，121→123
  assert.deepEqual(hits(electrical), []);
  const report = lintPointDuctExclusions(plumbing, furnishings, indexes);
  assert.deepEqual(report.issues, []);
  // 2026-12-16 装饰罩 kitchen.hood_chimney_cover 退场改烟机吊柜带 cabinet_base（不在 DUCT_EXCLUSION_TYPES）：
  // duct_kitchen_hood_outlet 位于烟机顶面、不再命中排除体；仅烟道接口 duct_kitchen_exhaust 仍落在包管内登记豁免。
  assert.deepEqual(report.ductInterfaceExemptions, [
    { id: 'duct_kitchen_exhaust', exclusionObjectId: 'kitchen.flue_box' },
  ]);
});

test('东墙 z=1.15/h=1.15 插座恰好命中 kitchen.flue_box（内含 kitchen.flue_shaft）', () => {
  const found = hits([...electrical, probe('sock_probe_flue', 'w_ent_west', 'west', 1.30, 1.15)]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.id, 'sock_probe_flue');
  assert.match(found[0]?.message ?? '', /kitchen\.flue_box/);
  assert.doesNotMatch(found[0]?.message ?? '', /kitchen\.flue_shaft/);
  assert.match(found[0]?.message ?? '', /10\.866, 1\.150/);
  assert.match(found[0]?.message ?? '', /h=1\.150m/);
});

test('sock_kitchen_hood 位于吊柜带内但吊柜带为 cabinet_base 不在排除集合，不报', () => {
  const point = electrical.find((entry) => entry.id === 'sock_kitchen_hood');
  assert.ok(point);
  const found = hits(electrical).filter((issue) => issue.id === point.id);
  assert.deepEqual(found, []);
});

test('南墙 x=10.37/h=1.15 插座命中包砖后才被占的原墙垛，只认井体的旧规则会漏', () => {
  const found = hits([...electrical, probe('sock_probe_wall_stub', 'w_kit_south', 'north', 2.9695, 1.15)]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.id, 'sock_probe_wall_stub');
  assert.match(found[0]?.message ?? '', /kitchen\.flue_box/);
  assert.match(found[0]?.message ?? '', /10\.370, 1\.345/);
});

test('type=duct 排烟接口落在排除体内不报，仅登记类型豁免', () => {
  const report = lintPointDuctExclusions([plumbingProbe('probe_duct', 'duct')], furnishings, indexes);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.ductInterfaceExemptions, [
    { id: 'probe_duct', exclusionObjectId: 'kitchen.flue_box' },
  ]);
});

test('同坐标改成 socket 必须命中，豁免不得扩展到其它类型', () => {
  const asSocket = plumbingProbe('probe_socket', 'socket');
  const report = lintPointDuctExclusions([asSocket], furnishings, indexes);
  assert.equal(report.issues.length, 1);
  assert.equal(report.issues[0]?.exclusionObjectId, 'kitchen.flue_box');
  assert.deepEqual(report.ductInterfaceExemptions, []);
});

test('duct 排烟接口改 socket 不得绕过 86mm 门禁；duct 接口仍只登记豁免', () => {
  const outlet = plumbing.find((point) => point.id === 'duct_kitchen_exhaust')!;
  const asSocket = { ...outlet, id: 'sock_duct_probe', type: 'socket' as const };
  const report = lintPointDuctExclusions([asSocket], furnishings, indexes);
  assert.equal(report.issues.length, 1);
  assert.equal(report.issues[0]?.id, 'sock_duct_probe');
  assert.equal(report.issues[0]?.exclusionObjectId, 'kitchen.flue_box');
  assert.deepEqual(report.ductInterfaceExemptions, []);
});

test('给排水 lint 入口与电气共用判定函数和规则码', () => {
  const config = {
    version: 'test', status: 'test', layers: {}, routes: [], junctions: [], shafts: [], axes: [], levels: [],
  } as unknown as MepCoordination;
  const result = lintMepCoordination(config, {
    electrical: [],
    plumbing: [plumbingProbe('probe_plumbing_flue', 'faucet') as PlumbingPoint],
    ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [],
    pointWalls: indexes.pointWalls,
    mountHosts: indexes.mountHosts,
  }, { furnishings });
  const found = result.errors.filter((issue) => issue.code === DUCT_EXCLUSION_RULE_CODE);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.pointId, 'probe_plumbing_flue');
  assert.match(found[0]?.message ?? '', /kitchen\.flue_box/);
  assert.match(readFileSync('docs/mep-construction-guidance.md', 'utf8'), new RegExp(DUCT_EXCLUSION_RULE_CODE));
});

test('排除体包络与家具碰撞包络同源，且类型集合包含井体、包管与装饰罩（duct_cover 类型保留）', () => {
  assert.deepEqual([...DUCT_EXCLUSION_TYPES].sort(), ['duct_cover', 'flue_shaft', 'masonry_wrap']);
  const volumes = buildDuctExclusionVolumes(furnishings, indexes.mountHosts);
  const furnitureVolumes = buildMepFurnitureCollisionVolumes();
  for (const volume of volumes) {
    const canonical = furnitureVolumes.find((entry) => entry.id === volume.id);
    assert.ok(canonical, `${volume.id} 必须进入家具碰撞包络`);
    for (const [actual, expected] of [
      [volume.minX, canonical.bounds.minX], [volume.maxX, canonical.bounds.maxX],
      [volume.minZ, canonical.bounds.minZ], [volume.maxZ, canonical.bounds.maxZ],
      [volume.minY, canonical.bounds.minY], [volume.maxY, canonical.bounds.maxY],
    ]) assert.ok(Math.abs(actual - expected) < 1e-6, `${volume.id} 包络漂移：${actual} != ${expected}`);
  }
});

test('平面命中但高度在排除体外时不报，±43mm 边界内才报', () => {
  // kitchen.flue_box 顶 2.91：沿位 1.35（z=1.10）在包管平面内；2.96 面板下沿高于 2.91 不报，2.88 面板顶 2.923 命中。
  assert.deepEqual(hits([...electrical, probe('sock_probe_above_cover', 'w_ent_west', 'west', 1.35, 2.96)]), []);
  assert.equal(hits([...electrical, probe('sock_probe_cover_edge', 'w_ent_west', 'west', 1.35, 2.88)]).length, 1);
});

test('电气面板的显式 mount_height 也参与竖向判定', () => {
  const panel: ElectricalPoint = {
    ...probe('panel_probe_cover', 'w_ent_west', 'west', 1.35, 2.3),
    type: 'strong_panel',
    height: undefined,
    mount_height: 2.3,
  };
  const found = hits([...electrical, panel]);
  assert.equal(found.length, 1);
  assert.match(found[0]?.message ?? '', /h=2\.300m/);
});

test('点位解不出平面时不重复报避让错误', () => {
  const broken: ElectricalPoint = {
    ...probe('sock_probe_unresolved', 'w_ent_west', 'west', 1.35, 2.3),
    wall: undefined,
    along: undefined,
    mount: { furniture_id: 'missing.host', face: 'west', along: 0 },
  };
  assert.deepEqual(hits([...electrical, broken]), []);
});

test('排除体缺高度声明直接抛错，不默认高度、不静默漏检', () => {
  const broken = {
    ...furnishings,
    kitchen: furnishings.kitchen.map((item) => item.id === 'kitchen.flue_box' ? { ...item, cabinetHeight: undefined } : item),
  };
  assert.throws(() => buildDuctExclusionVolumes(broken, indexes.mountHosts), /cabinetHeight/);
});
