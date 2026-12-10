// 灯具派生 parity 守门测试。
//
// 背景：渲染锚点派生曾经有两份实现——权威投影 shared/project-render-facts-projection.ts
// （喂 app 的 data/project-render-facts.json）与 shared/penetration/scene.ts 的
// renderLightingFixtures()（喂 verify:spatial / verify:penetration 的 runtime 场景）。
// 分叉的那版不做 offsetX/offsetZ 平移、高度还静默兜底 2.8m，于是 linter 校验的是
// 「位置上不存在的灯」（历史实例：light_tv_strip 的 offsetX: 0.15，该灯带已于
// DEC-2026-10-13-R5 删除）。此后 config/render/overrides.yaml 里再无带平面偏移的
// 在役 fixture，故本文件的两项 offset 覆盖改为**注入合成 fixture**——机制测试不依赖
// 「恰好有个真实灯具带偏移」，选型一变测试就假绿/假红。
//
// 现在两边共用 shared/lighting-fixtures.ts 的同一个函数。本文件钉住三件事：
// ① 同一份权威配置下，linter 侧派生结果与投影逐字段（含键序）一致；
// ② overrides 的平面偏移真的进了 linter 的 runtime 场景，而不是只进了投影；
// ③ 缺 override / 缺 height / 重复或未知 override / 非 night_light 挂家具面 → throw（fail-closed）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  buildRenderLightingFixtures,
  buildRenderLightingFixtureHeights,
  isLightingFixtureType,
} from '../../shared/lighting-fixtures.js';
import { parseElectricalPoints, parseRenderLightingOverrides } from '../../shared/project-render-facts-schema.js';
import { buildProjectRenderFactsFromFiles } from '../../scripts/project/project-render-facts-projection.js';
import { buildRuntimeScene, loadSceneInputs } from '../../shared/penetration/scene.js';
import { pointWallIndexFromElements, pointPlacementIndex, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { getNightLightMountNormal } from '../../shared/render/NightLightGeometry.js';
import { buildLightingFixtures } from '../../shared/render/LightingFixtureBuilder.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { load as parseYaml } from 'js-yaml';
import type { ElectricalPoint, FurnishingsYaml, RenderLightingFixture, RenderLightingOverride, VertexLayoutYaml } from '../../shared/types.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

/** 真实 house 的权威输入：电气点位 + 渲染挂点偏移。 */
const houseElectrical = () => parseElectricalPoints(read('config/electrical.yaml'));
const houseOverrides = () => parseRenderLightingOverrides(read('config/render/overrides.yaml'));
/**
 * mount 挂载灯（issue #98 S2 起夜灯）的宿主索引：与投影脚本/服务端同一构造
 * （buildPlacementIndexes 共享解算 + house.yaml furnishings；#98 Tier 2：直读
 * pointMountHostIndex 会把墙锚/anchor 宿主排除出表，night_corridor 即断引用）。
 */
const houseMountHosts = () => {
  const house = parseYaml(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
  return buildPlacementIndexes({
    geometry: { walls: resolveLayout(parseYaml(read('config/layout/model-geometry.yaml')) as VertexLayoutYaml).walls },
    furnishings: house.furnishings ?? {},
  }).mountHosts;
};

/**
 * 挂墙灯具的宿主墙索引（issue #98 S3）：与投影脚本/服务端/3D 同一构造
 * （resolveLayout(model-geometry) → pointWallIndexFromElements）。
 */
const housePointWalls = () => pointWallIndexFromElements(
  resolveLayout(parseYaml(read('config/layout/model-geometry.yaml')) as VertexLayoutYaml).walls,
);

const override = (id: string, extra: Partial<RenderLightingOverride> = {}): RenderLightingOverride => ({
  id,
  anchorY_offset: 0,
  basis: 'test basis',
  reason: 'test reason',
  applies_to: ['web', 'blender'],
  ...extra,
});

const point = (extra: Partial<ElectricalPoint> & Pick<ElectricalPoint, 'id' | 'type'>): ElectricalPoint => ({
  room: 'living_dining',
  x: 1,
  z: 2,
  height: 2.8,
  ...extra,
});

describe('lighting fixture derivation parity', () => {
  it('derives the same fixtures in the linter as in the authoritative projection', () => {
    const projection = buildProjectRenderFactsFromFiles(ROOT);
    const derived = buildRenderLightingFixtures(houseElectrical(), houseOverrides(), houseMountHosts(), housePointWalls());
    assert.deepEqual(derived, projection.lightingFixtures);
    // 键序也要一致：project-render-facts 的 schema 对产出键序敏感（见 project-render-facts-schema.ts）。
    assert.equal(JSON.stringify(derived), JSON.stringify(projection.lightingFixtures));
  });

  it('computes the same position for every fixture id, offset included', () => {
    const projection = buildProjectRenderFactsFromFiles(ROOT);
    const derived = new Map(buildRenderLightingFixtures(houseElectrical(), houseOverrides(), houseMountHosts(), housePointWalls()).map((fixture) => [fixture.id, fixture]));
    assert.equal(derived.size, projection.lightingFixtures.length);
    for (const expected of projection.lightingFixtures) {
      const actual = derived.get(expected.id);
      assert.ok(actual, `linter derivation is missing lighting fixture ${expected.id}`);
      assert.deepEqual(actual.position, expected.position, `position drift for ${expected.id}`);
    }
    // 合成 fixture 覆盖 offsetX：DEC-2026-10-13-R5 删电视墙灯带后，config 里再无带平面偏移的
    // 在役 fixture（light_tv_strip 的 offsetX: 0.15 曾是唯一活证据）。机制本身仍要守，
    // 故注入一个带 offsetX 的点位 + override，断言派生结果真的平移了。
    const probePoint: ElectricalPoint = { id: 'offset_probe', room: 'living_dining', type: 'dome', x: 7.2, z: 7.7, height: 2.0, temp: 3000 };
    const probeOverride: RenderLightingOverride = {
      id: 'offset_probe', anchorY_offset: 0, offsetX: 0.15,
      basis: 'probe', reason: 'probe', applies_to: ['web', 'blender'],
    };
    const probed = buildRenderLightingFixtures([probePoint], [probeOverride]);
    assert.equal(probed.length, 1);
    assert.equal(probed[0].position.x, 7.35, 'offsetX 必须真的进入派生（电气原值 7.2 + 0.15）');
    assert.equal(probed[0].position.z, 7.7, '未声明 offsetZ 时 z 不得平移');
  });

  it('feeds the offset position into the linter runtime scene', () => {
    // 同样改为合成 fixture：config 里已无带平面偏移的在役灯具（DEC-2026-10-13-R5 删灯带）。
    // runtime 场景的输入来自文件，故用临时替换的方式注入 probe，不断真实配置。
    const probePoint: ElectricalPoint = { id: 'offset_probe', room: 'living_dining', type: 'downlight', x: 7.2, z: 7.7, height: 2.0, temp: 3000 };
    const probeOverride: RenderLightingOverride = {
      id: 'offset_probe', anchorY_offset: 0, offsetX: 0.15,
      basis: 'probe', reason: 'probe', applies_to: ['web', 'blender'],
    };
    // 注意字段名是 renderOverrides（不是 lightingOverrides）——且必须与 electrical 同步替换，
    // 否则真实 overrides 会引用被替换掉的 electrical id，buildRenderLightingFixtures fail-closed 抛错。
    const inputs = { ...loadSceneInputs(), electrical: [probePoint], renderOverrides: [probeOverride] };
    const scene = buildRuntimeScene(inputs as Parameters<typeof buildRuntimeScene>[0]);
    const probe = scene.index.lightingFixtures.get('electrical:offset_probe');
    assert.ok(probe, 'runtime scene must build a lighting fixture for the offset probe');
    probe.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(probe);
    assert.ok(!box.isEmpty());
    // 锚点必须落在 7.35（电气 7.2 + offsetX 0.15），证明 offset 真的进了 runtime 而不只是投影。
    assert.ok(Math.abs((box.min.x + box.max.x) / 2 - 7.35) < 1e-6, `runtime probe center x = ${(box.min.x + box.max.x) / 2}`);
  });

  it('derives the expected anchor height table from the same formula as the render anchor', () => {
    const projection = buildProjectRenderFactsFromFiles(ROOT);
    const heights = buildRenderLightingFixtureHeights(houseElectrical(), houseOverrides());
    for (const fixture of projection.lightingFixtures) {
      assert.equal(heights.get(fixture.id), fixture.position.y, `anchor drift for ${fixture.id}`);
    }
    assert.equal(heights.size, projection.lightingFixtures.length);
  });

  it('recognises exactly the electrical schema lighting types', () => {
    for (const type of ['night_light', 'ceiling_light', 'pendant', 'dome', 'wall_lamp', 'downlight', 'led_strip', 'track_light'] as const) {
      assert.equal(isLightingFixtureType(type), true, type);
    }
    for (const type of ['socket', 'switch', 'network', 'floor_socket', 'strong_panel', 'weak_panel', 'ac_controller', 'switch_2way', 'usb'] as const) {
      assert.equal(isLightingFixtureType(type), false, type);
    }
  });

  // PR #260 第五轮修复（Codex review 5939681715 major）：灯具派生不走 along_host 分支——
  // 无 mount/wall/anchor 的派生灯具落进 else 分支按绝对灯位要求 x/z，直接抛错。修复后
  // along_host 走单一解算（与 3D/DXF/MEP 同源），位置与解算器派生值一致。宿主取真实点位
  // sock_living_tv（w_st_east，along 2.15）；派生灯沿墙 +0.5m。
  it('derives an along_host fixture from its host socket', () => {
    const host = houseElectrical().find((candidate) => candidate.id === 'sock_living_tv')!;
    const fixture = point({
      id: 'night_probe', type: 'night_light', room: 'living_dining', height: 0.3,
      wallSide: 'east', along_host: { id: 'sock_living_tv', offset: 0.5 }, x: undefined, z: undefined,
    });
    const derived = buildRenderLightingFixtures([host, fixture], [override('night_probe')], houseMountHosts(), housePointWalls());
    assert.equal(derived.length, 1);
    assert.equal(derived[0].id, 'night_probe');
    assert.equal(derived[0].position.y, 0.3);
    const expected = resolvePointPlacementInWalls(fixture, housePointWalls(), houseMountHosts(), pointPlacementIndex([host, fixture]));
    assert.ok(expected.placement && expected.placement.kind === 'wall', `host must resolve: ${expected.diagnostic ?? ''}`);
    assert.ok(Math.abs(derived[0].position.x - expected.placement.x) < 1e-6, `x drift: ${derived[0].position.x} vs ${expected.placement.x}`);
    assert.ok(Math.abs(derived[0].position.z - expected.placement.z) < 1e-6, `z drift: ${derived[0].position.z} vs ${expected.placement.z}`);
  });

  // PR #260 第六轮修复（Codex review 5940396191 major）：派生灯具丢继承的 wallSide——
  // along_host 分支只取 placement.x/z，返回对象只透传声明的 fixture.wallSide；schema
  // 允许 along_host 省略 wall_side（refine 只要求 id + offset），解算器会从宿主继承侧
  // 别，但投影把它丢了。无 wallSide 的 night_light 下游 getNightLightMountNormal 即抛
  // 错，场景构建失败。修复后：声明 wallSide 优先，否则取解算继承的 placement.wallSide。
  it('derives an along_host night_light with wall_side omitted (inherits host side)', () => {
    const host = houseElectrical().find((candidate) => candidate.id === 'sock_living_tv')!;
    const fixture = point({
      id: 'night_probe_noside', type: 'night_light', room: 'living_dining', height: 0.3,
      along_host: { id: 'sock_living_tv', offset: 0.5 }, x: undefined, z: undefined,
    });
    const derived = buildRenderLightingFixtures([host, fixture], [override('night_probe_noside')], houseMountHosts(), housePointWalls());
    assert.equal(derived.length, 1);
    const expected = resolvePointPlacementInWalls(fixture, housePointWalls(), houseMountHosts(), pointPlacementIndex([host, fixture]));
    assert.ok(expected.placement && expected.placement.kind === 'wall', `host must resolve: ${expected.diagnostic ?? ''}`);
    assert.equal(derived[0].wallSide, expected.placement.wallSide, 'along_host night_light must inherit the host wall side when wall_side is omitted');
    // 下游建场不抛错：night_light 的安装法线必须有 wallSide。
    assert.doesNotThrow(() => getNightLightMountNormal(derived[0]));
  });
});

describe('lighting fixture derivation fail-closed', () => {
  it('applies offsetX/offsetZ and keeps host wall metadata', () => {
    // issue #98 S3：挂墙灯具平面位置走解析器——合成墙 x=2、along 1 → datum (2,1)，
    // 完成面 = 2 − 半墙厚 0.06 = 1.94，再加 offsetX 0.15 → 2.09；z = 1 − 0.25 = 0.75。
    const derived = buildRenderLightingFixtures(
      [point({ id: 'lamp', type: 'wall_lamp', wall: 'w_liv_east', wallSide: 'west', along: 1 })],
      [override('lamp', { offsetX: 0.15, offsetZ: -0.25, anchorY_offset: -0.25 })],
      undefined,
      new Map([['w_liv_east', { segments: [{ x1: 2, z1: 0, x2: 2, z2: 10 }], line_datum: 'centerline', thickness: 0.12 }]]),
    );
    assert.equal(derived.length, 1);
    assert.deepEqual(derived[0].position, { x: 2.09, y: 2.55, z: 0.75 });
    assert.equal(derived[0].wallId, 'w_liv_east');
    assert.equal(derived[0].wallSide, 'west');
    assert.equal(derived[0].temperatureK, 3000);
  });

  it('rejects a night_light positioned only by a furniture anchor (no mounting orientation)', () => {
    // issue #98 二阶段 S1 收口：anchor: {source: furniture} 只表示相对位置，不提供安装
    // 朝向；夜灯渲染（NightLightGeometry）必需 wallSide 或 furniture_face mountAnchor。
    // 旧正例曾断言投影位置 (11.5, 0.4, 7.7)——那正是下游抛错的投影，改为反例。
    assert.throws(
      () => buildRenderLightingFixtures(
        [{ id: 'night-sofa', room: 'living_dining', type: 'night_light', height: 0.4, anchor: { source: 'furniture', id: 'test.sofa', offset: { x: 0.5, z: 0 } } }],
        [override('night-sofa')],
        new Map([['test.sofa', { id: 'test.sofa', x: 11.0, z: 7.7, rotation: 0, width: 2.2, depth: 1.0 }]]),
        new Map(),
      ),
      /夜灯不支持仅凭 furniture anchor 定位/,
    );
  });

  it('rejects a night_light with a furniture anchor at the config parsing entry', () => {
    // 与投影边界同款禁令，走真实解析入口 parseElectricalPoints。
    assert.throws(
      () => parseElectricalPoints([
        '- id: night-sofa',
        '  room: living_dining',
        '  type: night_light',
        '  anchor: { source: furniture, id: test.sofa, offset: { x: 0.5, z: 0 } }',
        '  height: 0.4',
      ].join('\n')),
      /夜灯 night-sofa 不支持仅凭 furniture anchor 定位/,
    );
  });

  it('surfaces the night_light anchor rejection in a full runtime scene build', () => {
    // 全场景入口 buildRuntimeScene：拒绝须在灯具派生处以可读诊断显形，而不是建成场景后
    // 由 NightLightGeometry 抛不透明的 "must have a wallSide or furniture_face anchor"。
    const nightPoint: ElectricalPoint = { id: 'night-sofa', room: 'living_dining', type: 'night_light', height: 0.4, anchor: { source: 'furniture', id: 'test.sofa', offset: { x: 0.5, z: 0 } } };
    const nightOverride: RenderLightingOverride = { id: 'night-sofa', anchorY_offset: 0, basis: 'probe', reason: 'probe', applies_to: ['web', 'blender'] };
    const inputs = { ...loadSceneInputs(), electrical: [nightPoint], renderOverrides: [nightOverride] };
    assert.throws(
      () => buildRuntimeScene(inputs as Parameters<typeof buildRuntimeScene>[0]),
      /夜灯不支持仅凭 furniture anchor 定位/,
    );
  });

  it('derives anchor fixtures of other types from the host centre + offset without declared x/z', () => {
    // anchor 只表示相对位置：非夜灯灯具不需要安装朝向，投影只需平面位置，故仍可锚定。
    // 机制测试（合成夹具）：证明收口只禁夜灯 + furniture anchor，不动其他灯具的 anchor 路径。
    const derived = buildRenderLightingFixtures(
      [{ id: 'downlight-sofa', room: 'living_dining', type: 'downlight', height: 0.4, anchor: { source: 'furniture', id: 'test.sofa', offset: { x: 0.5, z: 0 } } }],
      [override('downlight-sofa')],
      new Map([['test.sofa', { id: 'test.sofa', x: 11.0, z: 7.7, rotation: 0, width: 2.2, depth: 1.0 }]]),
      new Map(),
    );
    assert.equal(derived.length, 1);
    assert.deepEqual(derived[0].position, { x: 11.5, y: 0.4, z: 7.7 });
  });

  it('projects led_strip length/axis and ceiling_light panel dimensions into shared geometry', () => {
    const points = [
      point({ id: 'strip_x', type: 'led_strip', length: 2.53, axis: 'x' }),
      point({ id: 'strip_default', type: 'led_strip' }),
      point({ id: 'panel', type: 'ceiling_light', width: 0.60, depth: 0.30 }),
    ];
    const derived = buildRenderLightingFixtures(points, points.map((item) => override(item.id)));
    assert.equal(derived[0].length, 2.53);
    assert.equal(derived[0].axis, 'x');
    assert.equal(derived[1].length, undefined);
    assert.equal(derived[1].axis, undefined);
    assert.equal(derived[2].width, 0.60);
    assert.equal(derived[2].depth, 0.30);
    const built = buildLightingFixtures(derived);
    built.group.updateMatrixWorld(true);
    const stripBox = new THREE.Box3().setFromObject(built.fixtures.get('electrical:strip_x')!);
    assert.ok(Math.abs(stripBox.max.x - stripBox.min.x - 2.53) < 1e-6, `strip x size=${stripBox.max.x - stripBox.min.x}`);
    assert.ok(Math.abs(stripBox.max.z - stripBox.min.z - 0.02) < 1e-6);
    const defaultBox = new THREE.Box3().setFromObject(built.fixtures.get('electrical:strip_default')!);
    assert.ok(Math.abs(defaultBox.max.z - defaultBox.min.z - 2.4) < 1e-6);
    const panelBox = new THREE.Box3().setFromObject(built.fixtures.get('electrical:panel')!);
    assert.ok(Math.abs(panelBox.max.x - panelBox.min.x - 0.60) < 1e-6);
    assert.ok(Math.abs(panelBox.max.z - panelBox.min.z - 0.30) < 1e-6);
  });

  it('throws when a lighting fixture has no render override', () => {
    assert.throws(
      () => buildRenderLightingFixtures([point({ id: 'orphan', type: 'ceiling_light' })], []),
      /Missing render override for lighting fixture orphan/,
    );
  });

  it('throws when a lighting fixture has no electrical.height', () => {
    const noHeight = point({ id: 'headless', type: 'ceiling_light' });
    delete (noHeight as { height?: number }).height;
    assert.throws(
      () => buildRenderLightingFixtures([noHeight], [override('headless')]),
      /has no electrical\.height/,
    );
  });

  it('throws on duplicate, unknown and non-lighting override ids', () => {
    const electrical = [point({ id: 'lamp', type: 'ceiling_light' })];
    assert.throws(() => buildRenderLightingFixtures(electrical, [override('lamp'), override('lamp')]), /Duplicate render override/);
    assert.throws(() => buildRenderLightingFixtures(electrical, [override('ghost')]), /references an unknown electrical id/);
    assert.throws(
      () => buildRenderLightingFixtures([...electrical, point({ id: 'sock', type: 'socket' })], [override('sock')]),
      /does not reference a lighting fixture/,
    );
  });

  it('throws when a non-night_light declares a furniture-face mount anchor', () => {
    const anchor = { kind: 'furniture_face' as const, furnitureId: 'furniture:living_dining:tv_stand:0', face: 'north' as const };
    assert.throws(
      () => buildRenderLightingFixtures([point({ id: 'dome', type: 'dome', mountAnchor: anchor })], [override('dome')]),
      /mount is only supported for night_light/,
    );
    const allowed = buildRenderLightingFixtures([point({ id: 'night', type: 'night_light', mountAnchor: anchor })], [override('night')]);
    assert.deepEqual(allowed[0].mountAnchor, anchor);
  });

  it('throws when a mount fixture is derived without the furniture host index (fail-closed, no x/z fallback)', () => {
    // issue #98 S2 真挂载：mount 是定位来源，缺宿主索引必须抛错，不许回落声明 x/z。
    // 2026-11-09 疗法①：抛点从调用方（lighting-fixtures 的「解析失败」包装）下沉到解算器
    // 本身（shared/point-placement.ts 缺 mountHosts 即抛）——consumer 侧的降级路径
    // （回落 x/z / 回落原点 / 跳过模型）从此吃不到这个失败。
    const mountPoint = point({ id: 'night_mount', type: 'night_light', mount: { furniture_id: 'ld.entry_half_height_cabinet', face: 'east', along: 1.36, surface_gap: 0.003 } }) as ElectricalPoint;
    assert.throws(
      () => buildRenderLightingFixtures([mountPoint], [override('night_mount')]),
      /mount 定位要求调用方提供家具宿主索引/,
    );
  });

  it('resolves a mount fixture from its host face (host moved → light follows)', () => {
    // 宿主脸解析：entry_half_height_cabinet (11.3604,3.38,rot90,depth 0.45) 东脸，
    // along 1.36 自脸南端（z=2.65）向北 → z=4.01；face_offset 0.005 → x=11.5904。
    // 2026-12-06 矮柜加深 0.10m 全部给东侧，插座随东脸东移 0.10m 并上移到 0.95m 横带。
    // 合成点同时带 mount（解算输入）与 mountAnchor（parseElectricalPoints 的投影产出）——
    // 生产路径里两者由解析投影同源给出。
    const mountPoint = point({ id: 'night_mount', type: 'night_light', x: 11.5904, z: 4.01, mount: { furniture_id: 'ld.entry_half_height_cabinet', face: 'east', along: 1.36, face_offset: 0.005, surface_gap: 0.003 }, mountAnchor: { kind: 'furniture_face', furnitureId: 'ld.entry_half_height_cabinet', face: 'east', surfaceGap: 0.003 } }) as ElectricalPoint;
    const derived = buildRenderLightingFixtures([mountPoint], [override('night_mount')], houseMountHosts());
    assert.deepEqual(derived[0].position, { x: 11.5904, y: 2.8, z: 4.01 });
    assert.deepEqual(derived[0].mountAnchor, { kind: 'furniture_face', furnitureId: 'ld.entry_half_height_cabinet', face: 'east', surfaceGap: 0.003 });
  });

  it('omits undeclared anchors from the height table instead of inventing one', () => {
    const heights = buildRenderLightingFixtureHeights(
      [point({ id: 'lamp', type: 'ceiling_light' }), point({ id: 'headless', type: 'dome', height: undefined })],
      [override('lamp', { anchorY_offset: -0.25 })],
    );
    assert.deepEqual([...heights.entries()], [['lamp', 2.55]]);
  });
});
