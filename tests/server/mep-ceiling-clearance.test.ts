import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import * as THREE from 'three';
import { buildCeilingZone } from '../../shared/render/CeilingZoneBuilder.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { ceilingSurfaceY, isSolidCeilingZone, lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { endpointSourcesFromFacts, parseMepCoordination } from '../../shared/mep-hvac-coordination-schema.js';
import { pointMountHostIndex } from '../../shared/point-placement.js';import type { CeilingZone } from '../../shared/types.js';

const load = <T,>(path: string): T => yaml.load(readFileSync(path, 'utf8')) as T;
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const geometry = load<{ rooms: Array<{ id: string; height: number }>; platform: { id: string; height: number } }>('config/layout/model-geometry.yaml');
const roomHeights = new Map<string, number>([
  ...geometry.rooms.map((room) => [room.id, room.height] as const),
  [geometry.platform.id, geometry.platform.height] as const,
]);

// 2026-10-04 A1：吊顶净空探测器此前是死代码——它要求 zone.area 与 zone.height 同时存在，
// 而 config/model/envelope/ceiling.yaml 23 条里 17 条有 area 无 height（drop/aluminum）、6 条有 height
// 无 area（ac_indoor），交集为 0，规则永远不触发。现在按 thickness 反算完成面。
describe('ceiling surface derivation (A1)', () => {
  it('no solid ceiling zone relies on an undeclared height field', () => {
    const solid = ceiling.filter((zone) => isSolidCeilingZone(zone));
    assert.ok(solid.length >= 17, `expected the 17 solid zones, got ${solid.length}`);
    // 反算口径的前提是 thickness 必填；这条断言同时是「不许给实心区塞 height 出来绕反算」的哨兵
    for (const zone of solid) assert.ok(typeof zone.thickness === 'number' && zone.thickness > 0, `${zone.id} thickness`);
  });

  it('derived surface equals the single ceilingZoneBottomY source for every solid zone', () => {
    for (const zone of ceiling) {
      if (!isSolidCeilingZone(zone)) continue;
      // 2026-12-10：未声明 bottom 时 = roomHeight − thickness（回归）；声明时 = bottom（薄窗帘盒）。
      const expected = zone.bottom !== undefined
        ? zone.bottom
        : (roomHeights.get(zone.room) ?? 2.8) - (zone.thickness as number);
      assert.equal(ceilingSurfaceY(zone, roomHeights.get(zone.room) ?? 2.8), expected, `${zone.id}`);
    }
  });

  // 与渲染器逐区对账：CeilingZoneBuilder 把板下表面放在
  // `topY = ceilingHeight - zone.thickness + SLAB_EPS`，因此 slab.position.y 减去 SLAB_EPS
  // 必须正好等于反算出来的完成面。这条断言就是「反算口径 == 渲染口径」的机器证据。
  it('derived surface matches the renderer slab position for every solid zone', () => {
    for (const zone of ceiling) {
      if (!isSolidCeilingZone(zone) || !zone.area) continue;
      const roomHeight = roomHeights.get(zone.room) ?? 2.8;
      const group = buildCeilingZone(zone, roomHeight);
      assert.ok(group, `${zone.id} should build`);
      const slab = group!.children.find((child) => (child as THREE.Mesh).userData.part === 'slab') as THREE.Mesh;
      if (!slab && ((zone as { frame?: unknown }).frame || zone.arc_strip?.orientation === 'vertical')) {
        // 框实体/竖向弧板条无整板 slab：最低构件底面 = 完成面（规则）
        const box = new THREE.Box3().setFromObject(group!);
        assert.ok(Math.abs(box.min.y - ceilingSurfaceY(zone, roomHeight)!) < 0.01, `${zone.id} frame bottom ${box.min.y}`);
        continue;
      }
      assert.ok(slab, `${zone.id} slab`);
      assert.ok(
        Math.abs(slab.position.y - 0.002 - ceilingSurfaceY(zone, roomHeight)!) < 1e-9,
        `${zone.id}: renderer slab ${slab.position.y} vs derived surface ${ceilingSurfaceY(zone, roomHeight)}`,
      );
    }
  });
});

const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const electrical = load<any[]>('config/electrical.yaml');
const plumbing = load<any[]>('config/plumbing.yaml');
const hvac = load<any>('config/hvac.yaml');
const houseFurnishings = load<Record<string, unknown[]>>('config/house.yaml').furnishings ?? {};
// mountHosts 由 house.yaml furnishings 建（issue #98 疗法①）：解析器对「缺宿主索引」改为
// fail-closed 抛错，生产 routes.ts:227 两个索引都传；本测试此前只传 facts，挂载端点
// （night_living_mid 等）解算时炸在调用点上。与生产同口径补齐。
const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac }, undefined, pointMountHostIndex(Object.values(houseFurnishings).flat() as never));
describe('mep ceiling clearance lint (A1)', () => {
  it('flags a route point that dips below a drop surface inside its footprint', () => {
    const result = lintMepCoordination(
      {
        ...coordination,
        routes: [{
          id: 'probe-drop', layer: 'strong_power' as const, status: 'inferred', source_status: 'proposed',
          construction_status: 'pending', method: 'conduit', diameter: 0.02, from_height: 2.55, to_height: 2.55,
          // 下探改为同 x/z 竖直段（先平移、后竖降、再竖升）：8aef523 起「平面位移+Δy 同段」属
          // route_not_orthogonal 硬违规，旧斜降几何会给探针自身添一条 error，与本用例无关
          from: { x: 7.5, z: 4.6 }, via: [{ x: 8.0, z: 4.6, y: 2.55 }, { x: 8.0, z: 4.6, y: 2.45 }, { x: 8.0, z: 4.6, y: 2.55 }], to: { x: 8.5, z: 4.6 },
        }],
      },
      sources,
      { ceiling },
    );
    assert.ok(
      result.warnings.some((w) => w.code === 'ceiling_clearance_unverified' && w.routeId === 'probe-drop'),
      'expected a ceiling_clearance_unverified warning',
    );
    // 断言收窄到探针自身：本用例把 config.routes 整体换成探针一条，每台内机必然缺覆盖关系、
    // 产生 ~30 条全局 hvac_coverage_missing error（8aef523 起 coverage 属 must_fix 桶），与探针无关
    assert.equal(result.errors.filter((e) => e.routeId === 'probe-drop').length, 0);
  });

  it('does not flag a route that stays at or above the drop surface', () => {
    const result = lintMepCoordination(
      {
        ...coordination,
        routes: [{
          id: 'probe-ok', layer: 'strong_power' as const, status: 'inferred', source_status: 'proposed',
          construction_status: 'pending', method: 'conduit', diameter: 0.02, from_height: 2.65, to_height: 2.65, // 2026-12-25 分层变体设备带底2.60，探针高随之2.55→2.65（仍为「在完成面之上」情形）
          from: { x: 7.5, z: 4.6 }, via: [{ x: 8.0, z: 4.6, y: 2.65 }], to: { x: 8.5, z: 4.6 },
        }],
      },
      sources,
      { ceiling },
    );
    assert.equal(result.warnings.filter((w) => w.routeId === 'probe-ok').length, 0);
  });

  // 回归：曾经的实现把「任一点在 footprint 内」和「任一点低于完成面」分成两次 some 扫描，
  // 于是路线末端沿墙下引到 0.3m 插座那段（坐标根本不在任何吊顶分区里）也被算成冲突。
  it('only flags when the SAME point is inside the footprint and below the surface', () => {
    const result = lintMepCoordination(
      {
        ...coordination,
        routes: [{
          id: 'probe-mixed', layer: 'strong_power' as const, status: 'inferred', source_status: 'proposed',
          construction_status: 'pending', method: 'conduit', diameter: 0.02, from_height: 2.65, to_height: 0.3, // 2026-12-25 分层变体：高位段2.55→2.65（设备带底2.60之上）
          // (8.0,4.6)y=2.55 在 ceiling_living 的 footprint 内且高于完成面 2.50；
          // 起点也显式写 from_height=2.55，否则退回 strong_power 分层 2.45 制造假冲突。
          // (4.5,7.0)y=0.30 远低于任何完成面，但该坐标在主卧中部、不在任何吊顶分区里
          // （已逐区核对 config/model/envelope/ceiling.yaml 的 area，无任何 footprint 含 (4.5,7.0)）。
          // 2026-10-07 夹具修正（旧）：低点取 (4.5,7.0) 避开窗帘盒 footprint——但旧几何用两条长对角
          // 斜降段连接高低点，是按「只看段两端点」的旧判定写的；bf29283（DEC-2026-10-19-R25）起
          // 净空检查改为中心线 5cm 步长采样 + 管道包络，斜降段在 footprint 内的采样点确实破面，
          // 新规则下旧几何必然报 3 条。故 2026-10-23 再修夹具：高位平移到 (4.5,7.0) 正上方后
          // 同 x/z 竖直落到 0.30 作终点——「点在 footprint 内但高于完成面」与「点低于完成面但
          // 不在 footprint 内」两个情形与原不变量不变，采样路径上不再有破面点。
          from: { x: 7.5, z: 4.6 }, via: [{ x: 8.0, z: 4.6, y: 2.65 }, { x: 4.5, z: 7.0, y: 2.65 }], to: { x: 4.5, z: 7.0 },
        }],
      },
      sources,
      { ceiling },
    );
    assert.equal(result.warnings.filter((w) => w.routeId === 'probe-mixed').length, 0);
  });

  it('reports one warning per route x zone pair, not per point', () => {
    const route = {
      id: 'probe-dup', layer: 'strong_power' as const, status: 'inferred' as const, source_status: 'proposed' as const,
      construction_status: 'pending' as const, method: 'conduit' as const, diameter: 0.02, from_height: 2.45, to_height: 2.45,
      from: { x: 7.5, z: 4.6 }, via: [{ x: 8.0, z: 4.6, y: 2.45 }, { x: 9.0, z: 4.6, y: 2.45 }], to: { x: 8.5, z: 4.6 },
    };
    const result = lintMepCoordination({ ...coordination, routes: [route] }, sources, { ceiling });
    assert.equal(
      result.warnings.filter((w) => w.code === 'ceiling_clearance_unverified' && w.routeId === 'probe-dup').length,
      1,
    );
  });
});
