import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { Vector3 } from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import {
  endpointSourcesFromFacts,
  parseMepCoordination,
  resolveMepRoutes,
} from '../../shared/mep-hvac-coordination-schema.js';
import { deriveMepPenetrationPoint, lintMepCoordination } from '../../shared/mep-hvac-lint.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { resolveFurniturePlacements, type ResolvedFurnitureHost } from '../../shared/furniture-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { doorSwingGeometry, doorSwingObbs } from '../../shared/penetration/envelopes.js';
import { satOverlap, type Obb } from '../../shared/penetration/obb.js';
import { wallSolidPieces } from '../../shared/wall-segments.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import type { FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings?: FurnishingsYaml }>('config/house.yaml');
const wall = layout.walls.find((item) => item.id === 'w_kit_balc_door');
assert.ok(wall, 'w_kit_balc_door 必须在模型几何中');
const opening = wall.openings?.find((item) => item.id === 'd_kit_balc');
assert.ok(opening, 'd_kit_balc 必须挂在 w_kit_balc_door 上');
const refrigerantWall = layout.walls.find((item) => item.id === 'w_kit_west');
assert.ok(refrigerantWall, 'w_kit_west 必须在模型几何中');

function placementBox(host: ResolvedFurnitureHost, minY = 0, maxY = 2): Obb {
  assert.ok(host.width && host.depth, `${host.id} 必须有尺寸`);
  assert.ok((host.rotation ?? 0) % 90 === 0, `${host.id} 测试夹具只接受轴对齐摆位`);
  const quarterTurn = Math.abs(((host.rotation ?? 0) / 90) % 2) === 1;
  const halfX = (quarterTurn ? host.depth! : host.width!) / 2;
  const halfZ = (quarterTurn ? host.width! : host.depth!) / 2;
  return {
    center: new Vector3(host.x, (minY + maxY) / 2, host.z),
    axes: [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
    half: [halfX, (maxY - minY) / 2, halfZ],
  };
}

test('阳台门宿主只保留全宽洞口与过梁，门扇北端合页、内开朝厨房(+x)', () => {
  assert.equal(wall.demolish, undefined, '宿主墙不得拆除');
  assert.equal(wall.thickness, 0.215);
  assert.equal(wall.x1, 7.4005);
  assert.equal(wall.z1, -0.145);
  assert.equal(wall.x2, 7.4005);
  assert.equal(wall.z2, 0.675);
  assert.equal(opening.x, 7.4005);
  assert.ok(Math.abs(opening.z - 0.265) < 1e-12);
  assert.equal(opening.width, 0.82);
  assert.equal(opening.height, 2.4); // 2026-12-16 业主现场陈述：开发商既有断桥铝玻璃门高2.4m（原 2.0 作废）
  assert.equal(opening.room, 'kitchen');
  assert.equal(opening.swing, 'inward'); // 2026-12-12 业主裁定 d_kit_balc 外开→内开（推翻 12-02 外开口径）
  assert.equal(opening.hinge, 'start');
  assert.ok(opening.height < wall.height, '门顶以上必须留过梁');
  const solidPieces = wallSolidPieces(wall);
  assert.ok(solidPieces.reduce((sum, piece) => sum + Math.hypot(piece.x2 - piece.x1, piece.z2 - piece.z1), 0) < 1e-9, '全宽洞口下不得残留通天墙垛');

  const swing = doorSwingGeometry(wall, opening, layout.rooms);
  assert.ok(swing);
  assert.ok(Math.hypot(swing.hinge.x - 7.4005, swing.hinge.z + 0.145) < 1e-12);
  assert.deepEqual(swing.closedDir, { x: 0, z: 1 });
  // 2026-12-12 内开：门扇向厨房(+x)开启，推翻旧的「外开朝西南」openDir {x:-1,z:0}。
  assert.equal(swing.openDir.x, 1);
  assert.ok(Math.abs(swing.openDir.z) < 1e-12);
});

test('洗烘本体与北向开门包络均不进阳台门扫掠区；机器人进站区止于门框', () => {
  const wallSegments = new Map(layout.walls.map((item) => [item.id, [item]]));
  const { placements, diagnostics } = resolveFurniturePlacements(
    Object.values(house.furnishings ?? {}).flat(),
    wallSegments,
    { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
  );
  assert.deepEqual(diagnostics.filter((item) => ['balcony.washer', 'balcony.dryer', 'gbath.robot_dock'].includes(item.id)), []);

  const swing = doorSwingGeometry(wall, opening, layout.rooms);
  assert.ok(swing);
  const boxes = doorSwingObbs(swing, 3);
  for (const id of ['balcony.washer', 'balcony.dryer']) {
    const host = placements.get(id);
    assert.ok(host, `${id} 必须可定位`);
    const box = placementBox(host);
    assert.ok(boxes.every((swingBox) => satOverlap(swingBox, box) === null), `${id} 本体不得进入门扇扫掠区`);
  }

  // 本体净距不等于活动净距：同时检查 washer/dryer 的北向 0.50m 通用门包络。
  // 2026-12-14 业主裁定洗烘并排贴南墙面朝北：开门包络由东向改北向（minZ − swing）。
  // 门扇向厨房(+x)内开，真实扫掠区全在门平面 x=7.4005 以东；doorSwingObbs 的角楔是保守外包、
  // 会越过门平面约 0.2m（见本文件机器人进站区同口径注释），故这里按真实扫掠边界判定：
  // 包络整体留在门平面以西即零命中，不用保守盒判近门处的假阳性。
  const anti = load<{ envelopes: { furniture: Array<{ type: string; open_face?: string; swing_m?: number }> } }>('config/anti-penetration.yaml');
  for (const id of ['balcony.washer', 'balcony.dryer']) {
    const type = id.split('.')[1];
    const appliance = anti.envelopes.furniture.find((item) => item.type === type);
    assert.ok(appliance?.open_face === 'north' && appliance.swing_m === 0.5);
    const host = placements.get(id);
    assert.ok(host?.width && host.depth);
    const quarterTurn = Math.abs(((host.rotation ?? 0) / 90) % 2) === 1;
    const halfX = (quarterTurn ? host.depth : host.width) / 2;
    const halfZ = (quarterTurn ? host.width : host.depth) / 2;
    const northEdge = host.z - halfZ;
    assert.ok(northEdge - appliance.swing_m >= -0.245, `${id} 开门包络须落在阳台北开敞沿以内`);
    assert.ok(host.x + halfX <= wall.x2 + 1e-9, `${id} 开门包络整体留在门平面以西，不进入门扇扫掠区`);
  }

  const dock = placements.get('gbath.robot_dock');
  assert.ok(dock?.width && dock.depth, '机器人基站必须可定位且有尺寸');
  // doorSwingObbs 是扇形保守外包，角楔会越过合页东侧；进站区用精确径向边界判定：
  // 门扇扫掠全在 x≤7.4005，门框东伸 75mm，进站区西缘恰好止于框东缘。
  assert.ok(boxes.every((swingBox) => satOverlap(swingBox, placementBox(dock)) === null), '机器人基站本体不得与门扇外包盒相交');
  assert.ok(dock.x - dock.width / 2 >= wall.x2 + 0.075 - 1e-12, '机器人进站区应留在门框以东，不穿门洞');

  const heater = placements.get('balcony.water_heater');
  assert.ok(heater?.width && heater.depth, '迁移后的热水器必须可定位且有尺寸');
  assert.ok(Math.hypot(heater.x - 6.003, heater.z - 0.39) < 1e-12, '2026-12-15 业主裁定：热水器挂生活阳台西墙 w_balc_west 东脸 along=0.55（中心 6.003,0.39）');
  assert.equal(heater.rotation, 90);
  assert.ok(boxes.every((swingBox) => satOverlap(swingBox, placementBox(heater, 1.07, 1.61)) === null), '热水器不得进入阳台门扫掠区');
});

test('阳台内洗衣机给水为短支、不穿墙不穿阳台门洞', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const route = coordination.routes.find((item) => item.id === 'water-balcony');
  assert.ok(route);
  assert.deepEqual(route.penetration ?? [], [], '2026-12-15 热水器迁阳台西墙后给水改阳台内短支，不再穿 w_kit_west');
  const sources = endpointSourcesFromFacts(
    { electrical: [], plumbing: load('config/plumbing.yaml'), ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')), hvac: load('config/hvac.yaml') } as never,
    pointWallIndexFromElements(layout.walls),
    buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} }).mountHosts,
  );
  const resolved = resolveMepRoutes(coordination, sources).routes.find((item) => item.route.id === route.id);
  assert.ok(resolved?.from && resolved.to);
  assert.ok(Math.hypot(resolved.from.x - 6.003, resolved.from.z - 0.39) < 1e-12, '供水起点须跟随迁移后的热水器家具锚');
  assert.ok(resolved.points.every((point) => point.x < 7.4005), '给水路线全程在生活阳台内，不越 w_kit_balc_door 门洞墙线');
  const findings = lintMepCoordination({ ...coordination, routes: [route] }, sources, { layout });
  assert.deepEqual(findings.errors.filter((item) => item.routeId === route.id), [], '阳台供水短支不得产生 must-fix');
});

test('冷媒主管实际交点位于新外机侧 w_kit_west，且穿点声明可派生', () => {
  const coordination = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const route = coordination.routes.find((item) => item.id === 'refrigerant-trunk');
  assert.ok(route);
  const declaration = (route.penetration as Array<{ wall: string; height: number }> | undefined)?.find((item) => item.wall === 'w_kit_west');
  assert.ok(declaration, '冷媒主管必须声明穿 w_kit_west');
  assert.equal(declaration.height, 2.7);
  assert.ok(!(route.penetration as Array<{ wall: string }> | undefined)?.some((item) => item.wall === 'w_kit_balc_door'), '新外机路线不得再走阳台门头');

  const hvac = load<unknown>('config/hvac.yaml');
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const sources = endpointSourcesFromFacts(
    { electrical: [], plumbing: [], ceiling, hvac } as never,
    new Map(),
    new Map(),
  );
  const resolved = resolveMepRoutes(coordination, sources).routes.find((item) => item.route.id === route.id);
  assert.ok(resolved?.from && resolved.to, '冷媒主管端点必须可解');
  assert.ok(Math.hypot(resolved.from.x - 7.0755, resolved.from.z + 0.8275) < 1e-12, '起点须为新外机东侧接管点');
  const derived = deriveMepPenetrationPoint(resolved.points, refrigerantWall);
  assert.ok('point' in derived, '冷媒主管与 w_kit_west 必须有唯一交点');
  assert.ok(Math.hypot(derived.point.x - 7.4005, derived.point.z + 0.8275) < 1e-12);

  const findings = lintMepCoordination({ ...coordination, routes: [route] }, sources, { layout });
  assert.deepEqual(findings.errors.filter((item) => item.routeId === route.id), [], 'w_kit_west 穿孔不得产生 must-fix');
});

test('量房参照与映射登记阳台门宿主和洞口', () => {
  const reference = load<{ walls: Record<string, unknown>; openings: Record<string, unknown> }>('survey/701_plan_reference.yaml');
  const map = load<{ walls: Record<string, string[]>; openings: Record<string, string[]> }>('survey/701_plan_reference_map.yaml');
  assert.ok(reference.walls.w_kit_balc_door);
  assert.ok(reference.openings.d_kit_balc);
  assert.deepEqual(map.walls.w_kit_balc_door, ['w_kit_balc_door']);
  assert.deepEqual(map.openings.d_kit_balc, ['d_kit_balc']);
});
