import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { resolveCatalogPlumbingHeights } from '../../server/plumbing-height-context.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { sourceFile } from '../../shared/envelope-sources.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepEndpoint,
  resolveMepRoutes,
  validateMepCoordination,
} from '../../shared/mep-hvac-coordination-schema.js';
import { computeMepTakeoff, type MepTakeoffRules, type TakeoffCircuit, type TakeoffControl } from '../../shared/mep-takeoff.js';
import type { ElectricalPoint, FurnishingsYaml, PlumbingPoint } from '../../shared/types.js';

const rules = parseYaml(readFileSync('config/mep-takeoff.yaml', 'utf8')) as MepTakeoffRules;
const electrical = parseYaml(readFileSync(rules.sources.electrical_points, 'utf8')) as ElectricalPoint[];
const plumbing = parseYaml(readFileSync(rules.sources.plumbing_points, 'utf8')) as PlumbingPoint[];
const ceiling = parseYaml(readFileSync(sourceFile('ceiling'), 'utf8')) as Parameters<typeof endpointSourcesFromFacts>[0]['ceiling'];
const hvac = parseYaml(readFileSync(rules.sources.hvac, 'utf8')) as Parameters<typeof endpointSourcesFromFacts>[0]['hvac'];
const coordination = parseMepCoordination(readFileSync(rules.sources.routes, 'utf8'));
const topology = parseYaml(readFileSync(rules.sources.circuits, 'utf8')) as { circuits: TakeoffCircuit[]; controls?: TakeoffControl[] };
const house = parseYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: FurnishingsYaml };
const catalog = ProjectCatalog.load('.');
const indexes = buildPlacementIndexes({
  geometry: { walls: catalog.getWalls() },
  furnishings: house.furnishings ?? {},
  anchors: { rooms: new Map(catalog.getRooms().map((room) => [room.id, room])) },
});
const heightResolution = resolveCatalogPlumbingHeights(catalog, plumbing);

function sources(withHeights: boolean) {
  return endpointSourcesFromFacts(
    { electrical, plumbing, ceiling, hvac },
    indexes.pointWalls,
    indexes.mountHosts,
    withHeights ? heightResolution.heights : undefined,
  );
}

function takeoff(routeIds: string[], withHeights: boolean) {
  const endpointSources = sources(withHeights);
  validateMepCoordination(coordination, endpointSources);
  const routes = coordination.routes.filter((route) => routeIds.includes(route.id));
  const resolved = resolveMepRoutes({ ...coordination, routes }, endpointSources);
  return computeMepTakeoff({
    electrical,
    plumbing,
    circuits: topology.circuits,
    controls: topology.controls ?? [],
    routes,
    resolution: resolved,
    rules,
    penetrationWalls: catalog.getWalls(),
    plumbingHeights: withHeights ? heightResolution.heights : undefined,
  });
}

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
}

test('湿区地漏走同一派生高度：端点 y=0.055，声明 height 仍为 0.02', () => {
  assert.equal(plumbing.find((point) => point.id === 'drain_gbath_shower')?.height, 0.02);
  close(heightResolution.heights.get('drain_gbath_shower')!, 0.055, 'resolved height');
  close(resolveMepEndpoint('drain_gbath_shower', sources(true))!.y!, 0.055, 'MEP endpoint with resolution');
  close(resolveMepEndpoint('drain_gbath_shower', sources(false))!.y!, 0.02, 'legacy declaration-only endpoint');
});

test('正式 takeoff 只两条排水路线变化：总长 28.63062405992778→28.616044059927788', () => {
  // 2026-12-09 主卫/厨房立管按图纸回填、排水路线重画后按本夹具实算重钉（旧 39.0406→39.0261）；
  // 2026-12-12 阳台盆退场：drain-balcony-basin-to-riser 删除，总长 28.8102→28.2679（−0.5423）；
  // 2026-12-14 洗烘并排：drain-balcony 改挂 w_balc_south 北脸 (6.0005,1.200)、水平 1.3495m，总长 28.2679→28.510965325066145，after 与 control.yaml quantity_declared 28.49638532506615 一致。
  // 2026-12-16 走线修复（客卫台盆排水西绕、二次排水/花园排水示意改道）后总长 +0.40610030349243，after 与 control.yaml quantity_declared 29.337747228018603 一致（2026-12-16 幕墙橱柜柜排南移，厨房排水支管 +0.4352616，before/after 同增、差不变），before−after 仍只差两条湿区路线 0.01458。
  // 2026-12-17 合并 #313 幕墙橱柜（rebase 到零承重/餐厅贴墙/洗手台后 master）实算重钉：before/after 同增 0.4352616，差仍 0.01458，after 与 control.yaml quantity_declared 27.542751536260837 一致。
  const allIds = coordination.routes.map((route) => route.id);
  const before = takeoff(allIds, false).pipe.totalDrainageM;
  const after = takeoff(allIds, true).pipe.totalDrainageM;
  close(before, 28.63062405992778, 'before'); // 2026-12-20 主卫实测A=1.40墙排南移0.05，before/after同增0.054003，差仍0.01458
  close(after, 28.616044059927788, 'after'); // 与 control.yaml COST-040-02 quantity_declared 一致

  const guestBathBefore = takeoff(['drain-guest-bath'], false).pipe.totalDrainageM;
  const guestBathAfter = takeoff(['drain-guest-bath'], true).pipe.totalDrainageM;
  close(guestBathBefore - guestBathAfter, 0.00864, 'drain-guest-bath fromDrop 0.008 × 1.08');

  const riserBefore = takeoff(['drain-gbath-shower-to-riser'], false).pipe.totalDrainageM;
  const riserAfter = takeoff(['drain-gbath-shower-to-riser'], true).pipe.totalDrainageM;
  close(riserBefore - riserAfter, 0.00594, 'drain-gbath-shower-to-riser fromDrop 0.0055 × 1.08');
  close((guestBathBefore - guestBathAfter) + (riserBefore - riserAfter), before - after, 'only the two routes changed');
});
