/**
 * 给水 v1 干管淋浴末端立管（D4）——量价算法审计跟进。
 *
 * 四条 v1 干管（热水器→主卫热水、入户→主卫冷水、热水器→客卫热水、
 * 入户→客卫冷水）此前在 y=0.18 平面走完，淋浴花洒在高 1.00m，
 * 中间缺 0.82m 纯竖直立管一段（4 × 0.82 = 3.28m），是真实要买的管。
 * 本测试钉住：每条干管解算折线末段须为同 (x,z) 的纯竖直段，
 * y 由各自干管标高升至 1.00。
 *
 * 2026-12-02 热水器迁至厨房南墙后，冷水干管标高 0.18→0.22m，与热水
 * 干管分层 40mm；因此热水立管仍为 0.82m（0.18→1.00），冷水立管为
 * 0.78m（0.22→1.00）。本测试按路线显式钉住两类期望，不再把四条线
 * 错当成同一标高。
 *
 * 冷热立管分离（2026-11-17 D4 跟进，Codex blocking）：冷热不再共用
 * 同一根立管——冷口为混水阀冷水进水口，与热水立管间距 150mm
 * （标准混水阀间距，infer）：主卫冷口在热水西侧（x -0.15m，同 z），
 * 客卫冷口在热水南侧（z +0.15m，同 x）。热水立管保持花洒点位。
 *
 * 排除（不属于本测试、不在本 PR 计入）：
 * - 热水器端立管（2 × 1.02m）：器具自带尾段口径，不另计；
 * - 回水环路末端（0.65 + 0.85m）：回水在热水立管/热水器尾段处三通接入，
 *   不另立一根管；
 * - 需求路由（requirement）的花洒端上升：与干管立管是同一根物理立管，
 *   另作跟进发现报告，不在本 PR 修。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const RISER_ROUTES = [
  { id: 'water-v1-heater-to-mbath-hot', fromY: 0.18, rise: 0.82 },
  { id: 'water-v1-entry-to-mbath-cold', fromY: 0.22, rise: 0.78 },
  { id: 'water-v1-heater-to-gbath-hot', fromY: 0.18, rise: 0.82 },
  { id: 'water-v1-entry-to-gbath-cold', fromY: 0.22, rise: 0.78 },
] as const;

const TOL = 1e-6;

function loadResolution() {
  const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
  const electrical = parseYaml(readFileSync('config/electrical.yaml', 'utf8')) as any[];
  const plumbing = parseYaml(readFileSync('config/plumbing.yaml', 'utf8')) as any[];
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const hvac = parseYaml(readFileSync('config/hvac.yaml', 'utf8')) as any;
  const geometry = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml;
  const layout = resolveLayout(geometry);
  const pointWalls = pointWallIndexFromElements(layout.walls);
  const { mountHosts } = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
  const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac } as any, pointWalls, mountHosts);
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  return resolveMepRoutes(coordination, sources);
}

function finalRiser(points: Array<{ x: number; y?: number; z: number }>): { from: typeof points[number]; to: typeof points[number] } {
  for (let index = points.length - 2; index >= 0; index -= 1) {
    const from = points[index];
    const to = points[index + 1];
    if (Math.abs(from.x - to.x) <= TOL && Math.abs(from.z - to.z) <= TOL && Math.abs((to.y ?? 0) - (from.y ?? 0)) > TOL) {
      return { from, to };
    }
  }
  throw new Error('末段未找到纯竖直立管');
}

for (const { id: routeId, fromY, rise } of RISER_ROUTES) {
  test(`D4 立管：${routeId} 末段为 ${rise.toFixed(2)}m 纯竖直段（y ${fromY.toFixed(2)} → 1.00）`, () => {
    const resolution = loadResolution();
    const item = resolution.routes.find((r) => r.route.id === routeId);
    assert.ok(item, `路由 ${routeId} 应可解算`);
    assert.equal(item.unresolved.length, 0, `路由 ${routeId} 应无悬空端点`);
    const points = item.points ?? [];
    assert.ok(points.length >= 2, `路由 ${routeId} 应有折线`);
    const { from: prev, to: last } = finalRiser(points);
    assert.ok(prev.y !== undefined && last.y !== undefined, `${routeId} 立管两端须有标高 y`);
    assert.ok(Math.abs(prev.y - fromY) <= TOL, `${routeId} 立管起点须在 y=${fromY.toFixed(2)}，实际 ${prev.y}`);
    assert.ok(Math.abs(last.y - 1.0) <= TOL, `${routeId} 立管终点须在花洒高 y=1.00，实际 ${last.y}`);
    assert.ok(Math.abs(last.y - prev.y - rise) <= TOL, `${routeId} 立管长须为 ${rise.toFixed(2)}m`);
  });
}

function riserFoot(routeId: string): { x: number; z: number } {
  const resolution = loadResolution();
  const item = resolution.routes.find((r) => r.route.id === routeId);
  assert.ok(item, `路由 ${routeId} 应可解算`);
  const prev = finalRiser(item.points ?? []).from;
  assert.ok(prev.x !== undefined && prev.z !== undefined, `${routeId} 立管起点须有平面坐标`);
  return { x: prev.x, z: prev.z };
}

test('D4 跟进：冷热立管间距 150mm、冷口在热水规定侧（关系断言，不钉绝对坐标）', () => {
  const mbathHot = riserFoot('water-v1-heater-to-mbath-hot');
  const mbathCold = riserFoot('water-v1-entry-to-mbath-cold');
  assert.ok(Math.abs(mbathCold.z - mbathHot.z) <= TOL, `主卫冷热立管须同 z，实际热 ${mbathHot.z}、冷 ${mbathCold.z}`);
  assert.ok(Math.abs(mbathHot.x - mbathCold.x - 0.15) <= TOL, `主卫冷口须在热水西侧 0.15m，实际热 x=${mbathHot.x}、冷 x=${mbathCold.x}`);
  const gbathHot = riserFoot('water-v1-heater-to-gbath-hot');
  const gbathCold = riserFoot('water-v1-entry-to-gbath-cold');
  assert.ok(Math.abs(gbathCold.x - gbathHot.x) <= TOL, `客卫冷热立管须同 x，实际热 ${gbathHot.x}、冷 ${gbathCold.x}`);
  assert.ok(Math.abs(gbathCold.z - gbathHot.z - 0.15) <= TOL, `客卫冷口须在热水南侧 0.15m，实际热 z=${gbathHot.z}、冷 z=${gbathCold.z}`);
});
