// 走地整改工具链：导出穿墙声明钉值表（tests/server/penetration-derivation.test.ts 的 DERIVED_* / KEPT_* 字面量）。
// 只读 config；表值全部由 resolveMepRoutes 折线 ∩ 墙段的唯一交点实算，未手写任何坐标。
// 用法（cwd = 仓根）：npx tsx scripts/design/wiring-floor/export-penetration-pins.ts
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
  type MepCoordination,
  type MepRoute,
} from '../../../shared/mep-hvac-coordination-schema.js';
import { deriveMepPenetrationPoint } from '../../../shared/mep-hvac-lint.js';
import { parseElectricalPoints, parsePlumbingPoints } from '../../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import type { FurnishingsYaml, ProjectRenderFacts } from '../../../shared/types.js';

function load<T>(path: string): T { return yaml.load(readFileSync(path, 'utf8')) as T; }
const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
const ceiling = load<ProjectRenderFacts['ceiling']>('config/model/envelope/ceiling.yaml');
const hvac = load<ProjectRenderFacts['hvac']>('config/hvac.yaml');
const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
const layout = resolveLayout(load('config/layout/model-geometry.yaml') as Parameters<typeof resolveLayout>[0]);
const house = load<{ furnishings?: FurnishingsYaml }>('config/house.yaml');
ProjectCatalog.load('.'); // 与测试同口径：catalog 先于 placement 索引加载
const placementIndexes = buildPlacementIndexes({
  geometry: { walls: layout.walls },
  furnishings: house.furnishings ?? {},
  anchors: { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
});
const sources = endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac },
  placementIndexes.pointWalls, placementIndexes.mountHosts);
const resolution = resolveMepRoutes(config, sources);
const resolvedById = new Map(resolution.routes.map((item) => [item.route.id, item]));
const wallsById = new Map(layout.walls.map((wall) => [wall.id, wall]));

const derived: Array<[string, string, number, number]> = [];
const holes = new Set<string>();
const kept: Array<[string, string]> = [];
let total = 0;
const orphan: string[] = [];
for (const route of config.routes) {
  const raw = (route as unknown as { penetration?: unknown }).penetration;
  if (!Array.isArray(raw)) continue;
  for (const entry of raw as Array<Record<string, unknown>>) {
    total += 1;
    const wallId = String(entry.wall);
    if (entry.at !== undefined) {
      const at = entry.at as { x: number; z: number };
      holes.add(`${wallId}@${at.x.toFixed(3)},${at.z.toFixed(3)}`);
      kept.push([route.id, wallId]); continue;
    }
    const wall = wallsById.get(wallId);
    const resolved = resolvedById.get(route.id);
    if (!wall || !resolved?.from || !resolved.to) { orphan.push(`${route.id}@${wallId}`); continue; }
    const point = deriveMepPenetrationPoint(resolved.points as never, wall as never);
    if (!('point' in point)) { orphan.push(`${route.id}@${wallId}`); continue; }
    holes.add(`${wallId}@${point.point.x.toFixed(3)},${point.point.z.toFixed(3)}`);
    derived.push([route.id, wallId, point.point.x, point.point.z]);
  }
}
const row = ([r, w, x, z]: [string, string, number, number]) => `  ["${r}","${w}",${String(x)},${String(z)}],`;
console.log(`// 孔位（同墙同坐标去重）${holes.size}`);
console.log(`// 声明总数 ${total}：无 at 可派生 ${derived.length} / 保留手写 at ${kept.length} / 不可派生且无 at ${orphan.length}${orphan.length ? '（' + orphan.join('、') + '）' : ''}`);
console.log(`const DERIVED_${derived.length}: Array<[string, string, number, number]> = [`);
for (const item of derived) console.log(row(item));
console.log('];');
console.log(`const KEPT_${kept.length}: Array<[string, string]> = [`);
for (const item of kept) console.log(`  ["${item[0]}","${item[1]}"],`);
console.log('];');
