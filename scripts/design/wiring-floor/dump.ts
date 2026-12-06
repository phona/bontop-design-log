// 过程物：导出解算后的强/弱电路线几何与点位坐标，供走顶/走地分析（只读，不写 config）。
import { readFileSync, writeFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { parseOverlayFiles } from '../../../server/overlay-merge.js';
import { endpointSourcesFromFacts, parseMepCoordination, resolveMepRoutes } from '../../../shared/mep-hvac-coordination-schema.js';
import { parseElectricalPoints, parsePlumbingPoints } from '../../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { resolvePointPlacementInWalls, pointPlacementIndex } from '../../../shared/point-placement.js';

function load<T>(path: string): T { return yaml.load(readFileSync(path, 'utf8')) as T; }
const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const ceiling = load<any>('config/model/envelope/ceiling.yaml');
const hvac = load<any>('config/hvac.yaml');
const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const geometry = load<any>('config/layout/model-geometry.yaml');
const house = load<any>('config/house.yaml');
const layout = resolveLayout(geometry);
const idx = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {}, anchors: { rooms: new Map(layout.rooms.map((r: any) => [r.id, r])) } });
const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac } as any, idx.pointWalls, idx.mountHosts);
const report = resolveMepRoutes(config, sources);
const out: any = { total: report.total, resolved: report.resolved, diagnostics: report.diagnostics, routes: [], points: [], walls: layout.walls.map((w: any) => ({ id: w.id, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, thickness: w.thickness, structure: w.structure, demolish: w.demolish, suppressed: !!w.suppressed, openings: w.openings })) };
for (const r of report.routes) {
  const pts = r.points.map((p: any) => ({ ...p }));
  out.routes.push({ id: r.route.id, layer: r.route.layer, method: r.route.method, status: r.route.status, from: r.route.from, to: r.route.to, unresolved: r.unresolved, points: pts });
}
const siblings = pointPlacementIndex([...(electrical as any[]), ...(plumbing as any[])]);
for (const p of electrical as any[]) {
  const res: any = resolvePointPlacementInWalls(p as any, idx.pointWalls, idx.mountHosts, siblings);
  const pl = res.placement;
  out.points.push({ ...p, kind: pl?.kind, px: pl?.x, pz: pl?.z, wallId: pl?.wallId, wallSide: pl?.wallSide, along: pl?.along, diag: res.diagnostic });
}
for (const p of plumbing as any[]) {
  const res: any = resolvePointPlacementInWalls(p as any, idx.pointWalls, idx.mountHosts, siblings);
  const pl = res.placement;
  out.points.push({ ...p, _plumbing: true, kind: pl?.kind, px: pl?.x, pz: pl?.z, wallId: pl?.wallId, wallSide: pl?.wallSide, along: pl?.along, diag: res.diagnostic });
}
writeFileSync('tmp/capture/wiring-20261205/routes.json', JSON.stringify(out, null, 1));
console.log('routes', out.routes.length, 'resolved', report.resolved, 'points', out.points.length);
console.log('sample point keys', Object.keys(out.points[0]).join(','));
console.log('sample wall', JSON.stringify(out.walls[0]).slice(0, 400));
