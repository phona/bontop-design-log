// 吸顶灯渲染锚点迁移守门测试（DEC-2026-10-17-R12）。
//
// 背景：overrides.yaml 曾残留 5 条 Blender 时代的 anchorY_offset（-0.25/-0.5），
// 让吸顶灯可见实体悬在宿主吊顶完成面下方 0.10–0.50m，被 verify-spatial 的
// lighting_ceiling_mount_detached 检查抓出。R12 将其归零并确立口径：渲染锚点 =
// 施工安装完成面，灯体下垂由共享几何表达（与 DEC-2026-10-16-R2 / R8/R9 同源）。
//
// 本文件钉住三件事：
// ① 4 盏迁移吸顶灯 overrides 归零、basis 引 R12、派生锚点 == electrical.height
//    （2026-12-05 厨房无主灯迭代 kitchen-no-main-light：light_kitchen_panel 退役，厨房改 7 盏嵌入式筒灯，
//    其宿主面断言见下方 kitchen 用例；其余 4 盏落在原顶平顶区，各房实测板底）；
// ② dome 默认分支几何包围盒顶 == 锚点（灯体贴顶，这是 detached 检查的通过前提；
//    若未来改几何导致「顶≠锚点」，本测试先红，防止检查与渲染再次脱钩）；
// ③ 宿主面选择/容差纯函数的机制行为：多分区取最低实心面、非实心分区（ac_indoor）
//    不作宿主、上飘窗底板（bay_sill）作宿主、downlight/track 明装容差分支。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildMepBaySillCollisionVolumes } from '../../server/mep-lint-context.js';
import * as THREE from 'three';
import {
  buildRenderLightingFixtureHeights,
  CEILING_MOUNTED_LIGHT_TYPES,
  ceilingMountGapTolerance,
  selectCeilingHost,
} from '../../shared/lighting-fixtures.js';
import {
  parseCeilingZones,
  parseElectricalPoints,
  parseLightingRenderConfig,
  parseRenderLightingOverrides,
} from '../../shared/project-render-facts-schema.js';
import { buildLightingFixtures } from '../../shared/render/LightingFixtureBuilder.js';
import type { ElectricalPoint, RenderLightingFixture, ResolvedRoom } from '../../shared/types.js';

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

// 2026-12-05 厨房无主灯：light_kitchen_panel 退役，不再属迁移集合。
const MIGRATED_IDS = ['light_master_dome', 'light_parent_dome', 'light_child_dome', 'light_study_dome'] as const;
// 4 盏落在原顶平顶区（各房实测板底：主卧 2.904/灯 2.90、书房 2.909、西北次卧 2.905、东南客房 2.885；2026-11-27 业主实测回填，旧 2.80 已废）。
const MIGRATED_HEIGHTS: Record<(typeof MIGRATED_IDS)[number], number> = {
  light_master_dome: 2.9,
  light_parent_dome: 2.909,
  light_child_dome: 2.905,
  light_study_dome: 2.885,
};

const room = (id: string, height = 2.8): ResolvedRoom => ({
  id,
  name: id,
  x: 2,
  z: 2,
  width: 4,
  depth: 4,
  height,
  type: 'private',
  boundary_count: 4,
});

describe('DEC-2026-10-17-R12 吸顶灯锚点迁移', () => {
  it('4 盏迁移吸顶灯 overrides 归零、basis 引 R12、派生锚点等于 electrical.height', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const overrides = parseRenderLightingOverrides(read('config/render/overrides.yaml'));
    const byId = new Map(electrical.map((point) => [point.id, point]));
    const heights = buildRenderLightingFixtureHeights(electrical, overrides);
    for (const id of MIGRATED_IDS) {
      const override = overrides.find((candidate) => candidate.id === id);
      assert.ok(override, `${id} 的 render override 缺失`);
      assert.equal(override.anchorY_offset, 0, `${id} 必须保持 anchorY_offset=0（R12 口径）`);
      assert.ok(override.basis.includes('DEC-2026-10-17-R12'), `${id} basis 须引用 DEC-2026-10-17-R12`);
      const point = byId.get(id);
      assert.ok(point?.height !== undefined, `${id} 缺 electrical.height`);
      assert.equal(heights.get(id), point.height, `${id} 派生锚点须等于 electrical.height`);
      assert.ok(Math.abs((heights.get(id) ?? 0) - MIGRATED_HEIGHTS[id]) < 1e-9, `${id} 锚点应为 ${MIGRATED_HEIGHTS[id]}`);
    }
  });

  it('kitchen 嵌入式筒灯安装面与宿主面一致（吊顶 3 盏 → ceiling_kitchen 2.50；上飘窗底 4 盏 → kitchen_north_bay 底面 2.201）', () => {
    // 2026-12-05 迭代 kitchen-no-main-light：平板灯 light_kitchen_panel 退役（厨房无主灯）。
    // 环境层 3 盏嵌铝扣板吊顶；任务层 4 盏嵌上飘窗底板——底板以上有空腔、可开孔（业主 2026-12-05 确认），
    // 宿主面是 bay_sill 的底面而不是任何吊顶分区（ceiling_kitchen 北界已收到飘窗前缘 z=-0.215）。
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const zones = parseCeilingZones(read('config/model/envelope/ceiling.yaml'));
    const layout = resolveLayout(yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0]);
    const baySills = buildMepBaySillCollisionVolumes(layout, parseOverlayFiles());
    const rooms = [room('kitchen', 2.91)]; // 2026-11-27 业主实测厨房板底 2.910；合成房间高度须与实测一致，否则 thickness 反算的完成面漂移
    assert.equal(electrical.some((candidate) => candidate.id === 'light_kitchen_panel'), false, 'light_kitchen_panel 应已退役');
    const expectHost = (id: string, hostId: string, hostType: string, surfaceY: number): void => {
      const point = electrical.find((candidate) => candidate.id === id);
      assert.ok(point, `${id} 缺失`);
      assert.ok(point.x !== undefined && point.z !== undefined, `${id} 必须带 x/z`);
      const host = selectCeilingHost({ x: point.x, z: point.z }, zones, rooms, baySills);
      assert.ok(host, `${id} 必须有宿主面`);
      assert.equal(host.zone.id, hostId, `${id} 宿主面`);
      assert.equal(host.zone.type, hostType, `${id} 宿主面类型`);
      assert.ok(Math.abs(host.surfaceY - surfaceY) < 1e-9, `${id} 宿主完成面 ${host.surfaceY} 应为 ${surfaceY}`);
      assert.ok(Math.abs((point.height ?? 0) - surfaceY) < 1e-9, `${id} 安装完成面须等于宿主面`);
    };
    for (const id of ['light_kitchen_ceiling_1', 'light_kitchen_ceiling_2', 'light_kitchen_ceiling_3']) {
      expectHost(id, 'ceiling_kitchen', 'aluminum_buckle', 2.5);
    }
    for (const id of ['light_kitchen_soffit_1', 'light_kitchen_soffit_2', 'light_kitchen_soffit_3', 'light_kitchen_soffit_4']) {
      expectHost(id, 'kitchen_north_bay', 'bay_sill', 2.201);
    }
    // 不传 baySills 时任务层灯位没有吊顶宿主：证明底板宿主确由 baySills 参选提供，不是碰巧落在某个分区里。
    const soffit = electrical.find((candidate) => candidate.id === 'light_kitchen_soffit_1');
    assert.ok(soffit?.x !== undefined && soffit.z !== undefined);
    assert.equal(selectCeilingHost({ x: soffit.x, z: soffit.z }, zones, rooms), undefined, '飘窗底灯位不在任何吊顶分区内');
  });

  it('4 间卧室 dome 点位均不在任何吊顶分区内（宿主回退原顶，各房实测板底）', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const zones = parseCeilingZones(read('config/model/envelope/ceiling.yaml'));
    // 2026-11-27 业主实测板底：主卧 2.904、书房 2.909、西北次卧 2.905、东南客房 2.885（旧 2.80 已废）
    const rooms = (
      { master_bedroom: 2.904, study: 2.909, bedroom_nw: 2.905, bedroom_se: 2.885 } as Record<string, number>
    );
    const roomList = Object.entries(rooms).map(([id, height]) => room(id, height));
    for (const id of ['light_master_dome', 'light_parent_dome', 'light_child_dome', 'light_study_dome'] as const) {
      const point = electrical.find((candidate) => candidate.id === id);
      assert.ok(point);
      assert.ok(point.x !== undefined && point.z !== undefined, `${id} 必须带 x/z`);
      assert.equal(selectCeilingHost({ x: point.x, z: point.z }, zones, roomList), undefined, `${id} 应落在原顶平顶区`);
      assert.equal(point.height, MIGRATED_HEIGHTS[id]);
    }
  });

  it('dome 默认分支渲染包围盒顶贴锚点（detached 检查的通过前提）', () => {
    const lighting = parseLightingRenderConfig(read('config/render/lighting.yaml'));
    for (const id of ['light_master_dome', 'light_study_dome'] as const) {
      const fixture: RenderLightingFixture = {
        id,
        room: 'kitchen',
        type: 'dome',
        position: { x: 9.0, y: MIGRATED_HEIGHTS[id], z: 1.2 },
        temperatureK: 4000,
        enabled: true,
      };
      const built = buildLightingFixtures([fixture], lighting);
      const object = built.fixtures.get(`electrical:${id}`);
      assert.ok(object, `${id} 未产出渲染实体`);
      object.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(object);
      assert.ok(
        Math.abs(bounds.max.y - MIGRATED_HEIGHTS[id]) < 1e-6,
        `${id} bbox 顶 ${bounds.max.y} 应恰为锚点 ${MIGRATED_HEIGHTS[id]}（灯体贴顶）`,
      );
    }
  });

  it('selectCeilingHost 机制：多分区取最低实心面、ac_indoor 不作宿主、区外回退 undefined', () => {
    const zones = parseCeilingZones([
      '- { id: zone_thick, room: r1, type: drop, thickness: 0.30, area: [0, 0, 4, 4] }',
      '- { id: zone_shallow, room: r2, type: drop, thickness: 0.15, area: [1, 1, 3, 3] }',
      '- { id: zone_ac, room: r1, type: ac_indoor, x: 2, z: 2, height: 2.85 }',
    ].join('\n'));
    const rooms = [room('r1'), room('r2')];
    const overlap = selectCeilingHost({ x: 2, z: 2 }, zones, rooms);
    assert.ok(overlap);
    assert.equal(overlap.zone.id, 'zone_thick', '重叠覆盖时应取最低实心完成面（厚板完成面更低）');
    assert.ok(Math.abs(overlap.surfaceY - 2.50) < 1e-9);
    const onlyThick = selectCeilingHost({ x: 0.5, z: 0.5 }, zones, rooms);
    assert.ok(onlyThick && onlyThick.zone.id === 'zone_thick');
    assert.equal(selectCeilingHost({ x: 10, z: 10 }, zones, rooms), undefined, '无覆盖时返回 undefined（调用方回退原顶）');
  });

  it('selectCeilingHost 机制：上飘窗底板作宿主——区内取底板底面、取最低面、区外仍取吊顶/原顶', () => {
    // 2026-12-05 厨房无主灯：任务层筒灯嵌上飘窗底板，宿主面是 bay_sill 底面，吊顶分区不覆盖它。
    const rooms = [room('r1')];
    const zones = parseCeilingZones(['- { id: zone_drop, room: r1, type: drop, thickness: 0.30, area: [0, 0, 4, 4] }'].join('\n'));
    const baySills = [{
      id: 'bay_n', sill: 2.2,
      outline: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 }, { x: 0, z: 1 }],
    }];
    const inside = selectCeilingHost({ x: 2, z: 0.5 }, zones, rooms, baySills);
    assert.equal(inside?.zone.id, 'bay_n', '飘窗 footprint 内取底板（底面 2.20 低于吊顶 2.50）');
    assert.equal(inside?.zone.type, 'bay_sill');
    assert.ok(Math.abs((inside?.surfaceY ?? 0) - 2.2) < 1e-9, '宿主面 = 底板底面');
    const outside = selectCeilingHost({ x: 2, z: 2 }, zones, rooms, baySills);
    assert.equal(outside?.zone.id, 'zone_drop', '飘窗 footprint 外仍取吊顶分区');
    assert.ok(Math.abs((outside?.surfaceY ?? 0) - 2.5) < 1e-9);
    // 无吊顶分区覆盖时底板独自作宿主；轮廓外回退 undefined（调用方回退原顶）
    const bayOnly = selectCeilingHost({ x: 1, z: 0.5 }, [], rooms, baySills);
    assert.ok(bayOnly && bayOnly.zone.type === 'bay_sill');
    assert.equal(selectCeilingHost({ x: 1, z: 0.5 }, [], rooms), undefined);
    // 少于 3 个轮廓点的台体不参选
    const degenerate = [{ id: 'bay_bad', sill: 2.2, outline: [{ x: 0, z: 0 }, { x: 1, z: 0 }] }];
    assert.equal(selectCeilingHost({ x: 0.5, z: 0.5 }, [], rooms, degenerate), undefined);
  });

  it('ceilingMountGapTolerance 按 renderer 分支', () => {
    const point = (type: ElectricalPoint['type'], extra: Partial<ElectricalPoint> = {}): ElectricalPoint => (
      { id: 't', room: 'r', type, ...extra } as ElectricalPoint
    );
    assert.equal(ceilingMountGapTolerance(point('dome')), 0.02);
    assert.equal(ceilingMountGapTolerance(point('ceiling_light')), 0.02);
    assert.equal(ceilingMountGapTolerance(point('pendant')), 0.02);
    assert.equal(ceilingMountGapTolerance(point('downlight', { recessed: true })), 0.02);
    assert.equal(ceilingMountGapTolerance(point('downlight', { recessed: false })), 0.055);
    assert.equal(ceilingMountGapTolerance(point('track_light')), 0.05);
    assert.ok(CEILING_MOUNTED_LIGHT_TYPES.has('dome'));
    assert.ok(!CEILING_MOUNTED_LIGHT_TYPES.has('wall_lamp'));
    assert.ok(!CEILING_MOUNTED_LIGHT_TYPES.has('night_light'));
  });
});
