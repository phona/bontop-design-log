import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import type { resolveLayout } from '../../../server/layout-resolver.js';
import type { parseCeilingZones } from '../../../shared/project-render-facts-schema.js';
import { type FurnishingsYaml, type ElectricalPoint, type RenderLightingOverride, type SceneElement, type ResolvedWall, type ResolvedRoom } from '../../../shared/types.js';
import {
  deriveRuntimeGlassJoins,
  makeSpatialReport,
  requiredClearance,
  validateGlassAgainstWalls,
  validateGlassSegments,
  validateOverlayJunctionSpecs,
  validateRelationshipSpecs,
  validateRuntimeAuthority,
  validateShowerNicheRelations,
  validateWallLampMount,
  validateWallTopology,
  type Aabb3,
  type GlassPathSegment,
  type JunctionSpec,
  type OverlayElementRef,
  type OverlayReplacement,
  type OverlayWallJunctionSpec,
  type PlanSegment,
  type RuntimeGlassJoinSpec,
  type SpatialIssue,
} from '../../../shared/spatial-validation.js';
import {
  buildRuntimeScene,
  collectPenetrationObjects,
  loadSceneInputs,
  EPS,
  objectBox,
  objectHasMesh,
  overlayRefs,
  pathSegmentsFromOverlay,
  type SceneInputs,
  type SpatialConfig,
} from '../../../shared/penetration/scene.js';
import { validateWallSuppressions } from '../../../shared/suppression.js';
import { buildRenderLightingFixtureHeights, CEILING_MOUNTED_LIGHT_TYPES, ceilingMountGapTolerance, isLightingFixtureType, selectCeilingHost, type BaySillHostSurface } from '../../../shared/lighting-fixtures.js';
import { declaredDims, profileFor } from '../../../shared/penetration/clearance.js';
import { loadAntiPenetrationConfig, relationshipSpecsFromWaivers } from '../../../shared/penetration/registry.js';
import { furnitureHostIndex, resolveFurniturePlacement, type PlacementAnchors } from '../../../shared/furniture-placement.js';
import { resolvePointPlacementInWalls } from '../../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import type { PointWallElementInput } from '../../../shared/point-placement.js';
import { mepPenetrationAt, resolveCondensatePlacementAnchors } from '../../../shared/condensate-chain.js';
import { parseMepCoordination } from '../../../shared/mep-hvac-coordination-schema.js';
import { furnitureObjectId } from '../../../shared/furniture-object-id.js';
import { buildBaySillGeometry } from '../../../shared/render/BaySillGeometry.js';
import { pointInFootprint } from '../../../shared/mep-hvac-lint.js';
import { finishedDoorOpenings } from '../../../shared/door-swing.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function resolvedWallSegments(layout: ReturnType<typeof resolveLayout>): PlanSegment[] {
  return layout.walls.flatMap((wall) => {
    const source = wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
    return source
      .filter((segment) => Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1) > EPS)
      .map((segment, index) => ({ ...segment, id: `${wall.id}:${index}`, wallId: wall.id }));
  });
}

/** Runtime collision authority for curtain/glass/railing geometry. */
function placedFurnitureRuntimeIds(
  furnishings: FurnishingsYaml,
  wallSegments: Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>,
  anchors: PlacementAnchors,
): string[] {
  const ids: string[] = [];
  // 「已放置」与 SceneBuilder.addFurniture 共用同一解算（issue #98 PR-3）：挂墙/挂载/绝对
  // 坐标/锚点派生四种定位声明都在 shared/furniture-placement.ts，手写谓词会把 mount 挂载件
  // （无 x/z/wall/along）或锚点派生件（无 x/z/wall/along/mount）漏判成 count-only，令期望
  // runtime id 整体错位。
  const hosts = furnitureHostIndex(Object.values(furnishings).flat());
  for (const [roomId, items] of Object.entries(furnishings)) {
    let runtimeIndex = 0;
    for (const item of items) {
      const { placement } = resolveFurniturePlacement(item, wallSegments, hosts, anchors);
      if (!placement) continue;
      ids.push(furnitureObjectId(roomId, item, runtimeIndex));
      runtimeIndex++;
    }
  }
  return ids;
}

function expectedWallSideForRoom(wall: ResolvedWall, room: ResolvedRoom | undefined): string | undefined {
  if (!room) return undefined;
  const midpoint = { x: (wall.x1 + wall.x2) / 2, z: (wall.z1 + wall.z2) / 2 };
  const dx = Math.abs(wall.x2 - wall.x1);
  const dz = Math.abs(wall.z2 - wall.z1);
  if (dx >= dz) return room.z < midpoint.z ? 'north' : 'south';
  return room.x < midpoint.x ? 'west' : 'east';
}

function bayMountHosts(elements: SceneElement[], rooms: ResolvedRoom[]): Map<string, { sill: number; outline: Array<{ x: number; z: number }> }> {
  const hosts = new Map<string, { sill: number; outline: Array<{ x: number; z: number }> }>();
  for (const element of elements) {
    if (element.type !== 'bay_sill' || !element.wallRefs) continue;
    hosts.set(element.id, {
      sill: element.sill,
      outline: buildBaySillGeometry(element.wallRefs, rooms, element.depth, element.front_path).outline,
    });
  }
  return hosts;
}

export function validateLighting(
  electrical: ElectricalPoint[],
  walls: ResolvedWall[],
  suppressed: Set<string>,
  ceilingZones: ReturnType<typeof parseCeilingZones>,
  rooms: ResolvedRoom[],
  hostOverrides: SpatialConfig['lighting_host_overrides'] = [],
  renderOverrides: RenderLightingOverride[],
  runtimeFixtures?: Map<string, THREE.Group>,
  bayHosts: Map<string, { sill: number; outline: Array<{ x: number; z: number }> }> = new Map(),
  baySills: readonly BaySillHostSurface[] = [],
): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const source = 'config/electrical.yaml';
  const wallMap = new Map(walls.map((wall) => [wall.id, wall]));
  const hostOverrideById = new Map((hostOverrides ?? []).map((override) => [override.id, override]));
  // 期望锚点高度与渲染锚点同源：shared/lighting-fixtures.ts 的同一派生式
  // （electrical.height + anchorY_offset），不在这里另算一遍。
  const heights = buildRenderLightingFixtureHeights(electrical, renderOverrides);
  for (const point of electrical.filter((item) => isLightingFixtureType(item.type))) {
    const runtime = runtimeFixtures?.get(`electrical:${point.id}`);
    if (runtimeFixtures && (!runtime || !objectHasMesh(runtime))) {
      issues.push({ level: 'error', code: 'lighting_runtime_missing', entity: point.id, source, message: `lighting point ${point.id} did not produce a real runtime fixture`, evidence: { object_id: `electrical:${point.id}`, type: point.type } });
    }
    if (point.type === 'wall_lamp') {
      const hostOverride = hostOverrideById.get(point.id);
      const hostWall = point.wall ?? hostOverride?.wall;
      const hostSide = point.wallSide ?? hostOverride?.wall_side;
      if (!hostWall || !hostSide) {
        issues.push({ level: 'error', code: 'lighting_mount_host_missing', entity: point.id, source, message: `wall lamp ${point.id} must declare wall and wall_side`, evidence: { type: point.type, wall: hostWall, wall_side: hostSide } });
        continue;
      }
      const wall = wallMap.get(hostWall);
      if (!wall) {
        issues.push({ level: 'error', code: 'lighting_mount_host_unknown', entity: point.id, source, message: `wall lamp ${point.id} references unknown wall ${hostWall}`, evidence: { wall: hostWall } });
        continue;
      }
      const expectedSide = expectedWallSideForRoom(wall, rooms.find((room) => room.id === point.room));
      if (expectedSide && expectedSide !== hostSide) {
        issues.push({ level: 'error', code: 'lighting_mount_wall_side_mismatch', entity: point.id, source, message: `wall lamp ${point.id} declares ${hostSide} but room ${point.room} is on the ${expectedSide} side of ${hostWall}`, evidence: { wall: hostWall, declared_wall_side: hostSide, expected_wall_side: expectedSide, room: point.room } });
      }
      // wall_lamp 平面口径（x/z + overrides）尚未迁 along（issue #98 S1 只迁电气/给排水点位解算）：
      // 缺 x/z 即显形失败，不猜坐标。现行 config 已无 wall_lamp 在役点位。
      if (point.x === undefined || point.z === undefined) {
        issues.push({ level: 'error', code: 'lighting_mount_coordinate_missing', entity: point.id, source, message: `wall lamp ${point.id} has no x/z：灯具平面口径未迁 along，缺坐标即失败`, evidence: { type: point.type } });
        continue;
      }
      issues.push(...validateWallLampMount({
        id: point.id,
        x: point.x,
        z: point.z,
        wall: { wallId: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 },
        wallId: wall.id,
        wallSide: hostSide,
        suppressed: suppressed.has(wall.id) || wall.structure === 'curtain',
      }, source));
      const dx = wall.x2 - wall.x1; const dz = wall.z2 - wall.z1; const lenSq = dx * dx + dz * dz;
      const px = point.x; const pz = point.z;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - wall.x1) * dx + (pz - wall.z1) * dz) / lenSq)) : 0;
      // 墙灯不得落在完成状态洞口内；成品门按门框外沿切口，窗/垭口等保持原声明。
      for (const opening of finishedDoorOpenings(wall)) {
        const ot = lenSq > 0 ? ((opening.x - wall.x1) * dx + (opening.z - wall.z1) * dz) / lenSq : -Infinity;
        const along = Math.sqrt(lenSq) * ot;
        if (Math.abs(along - Math.sqrt(lenSq) * t) <= opening.width / 2 + 0.05 && (point.height ?? point.mount_height ?? 1.35) < (opening.sill ?? 0) + opening.height) {
          issues.push({ level: 'error', code: 'lighting_mount_in_opening', entity: point.id, source, message: `wall lamp ${point.id} falls in opening ${opening.id}`, evidence: { wall: wall.id, opening: opening.id, mount_height: point.height ?? point.mount_height } });
        }
      }
    } else {
      const room = rooms.find((candidate) => candidate.id === point.room);
      if (!room) {
        issues.push({ level: 'error', code: 'lighting_room_unknown', entity: point.id, source, message: `lighting point ${point.id} references unknown room ${point.room}`, evidence: { room: point.room } });
        continue;
      }
      const bayMount = point.bay_mount ? bayHosts.get(point.bay_mount.bay_id) : undefined;
      if (point.bay_mount && !bayMount) {
        issues.push({ level: 'error', code: 'lighting_bay_mount_host_unknown', entity: point.id, source, message: `lighting point ${point.id} references unknown bay_sill ${point.bay_mount.bay_id}`, evidence: { bay_id: point.bay_mount.bay_id } });
        continue;
      }
      if (point.bay_mount && (point.x === undefined || point.z === undefined)) {
        issues.push({ level: 'error', code: 'lighting_bay_mount_coordinate_missing', entity: point.id, source, message: `bay-mounted lighting point ${point.id} must declare absolute x/z`, evidence: { bay_id: point.bay_mount.bay_id } });
        continue;
      }
      if (point.bay_mount && bayMount && point.x !== undefined && point.z !== undefined && !pointInFootprint({ x: point.x, z: point.z }, bayMount.outline)) {
        issues.push({ level: 'error', code: 'lighting_bay_mount_outside', entity: point.id, source, message: `bay-mounted lighting point ${point.id} lies outside ${point.bay_mount.bay_id} footprint`, evidence: { bay_id: point.bay_mount.bay_id, x: point.x, z: point.z } });
      }
      if (point.bay_mount && bayMount && (point.height === undefined || Math.abs(point.height - bayMount.sill) > 0.005)) {
        issues.push({ level: 'error', code: 'lighting_bay_mount_height_mismatch', entity: point.id, source, message: `bay-mounted lighting point ${point.id} height must equal ${point.bay_mount.bay_id} underside ${bayMount.sill.toFixed(3)}m`, evidence: { bay_id: point.bay_mount.bay_id, height: point.height, expected: bayMount.sill } });
      }
      // 顶装灯的宿主判定用平面坐标（x/z）：灯具平面口径本期不迁 along（issue #98 S1 只迁
      // 电气/给排水点位解算），缺坐标即显形跳过宿主判定，由 runtime/高度检查继续说话。
      // 上飘窗底板参选宿主（2026-12-05）：飘窗底开孔嵌入的筒灯贴的是结构底面，不是吊顶分区。
      const ceilingHost = point.x !== undefined && point.z !== undefined
        ? selectCeilingHost({ x: point.x, z: point.z }, ceilingZones, rooms, baySills)
        : undefined;
      const anchorY = heights.get(point.id) ?? point.height ?? room.height;
      const hostSurfaceY = bayMount?.sill ?? ceilingHost?.surfaceY ?? room.height;
      if (runtime) {
        const runtimeBox = objectBox(runtime);
        if (runtimeBox && (runtimeBox.minY < -0.02 || runtimeBox.maxY > room.height + 0.02)) {
          issues.push({ level: 'error', code: 'lighting_runtime_vertical_collision', entity: point.id, source, message: `runtime ceiling fixture ${point.id} lies outside room vertical envelope`, evidence: { runtime_box: runtimeBox, room_height: room.height, room: room.id } });
        }
        if (runtimeBox && CEILING_MOUNTED_LIGHT_TYPES.has(point.type)) {
          const gap = hostSurfaceY - runtimeBox.maxY;
          const tolerance = ceilingMountGapTolerance(point);
          if (gap > tolerance) {
            issues.push({
              level: 'error',
              code: 'lighting_ceiling_mount_detached',
              entity: point.id,
              source,
              message: `ceiling fixture ${point.id} is ${gap.toFixed(3)}m below its host ceiling surface`,
              evidence: {
                host_zone: point.bay_mount ? `bay:${point.bay_mount.bay_id}` : ceilingHost?.zone.id,
                host_surface_y: hostSurfaceY,
                fixture_top_y: runtimeBox.maxY,
                gap_m: gap,
                tolerance_m: tolerance,
              },
            });
          }
        }
      }
      if (anchorY > room.height + 0.02 || anchorY < 0) {
        issues.push({ level: 'error', code: 'lighting_ceiling_host_invalid', entity: point.id, source, message: `ceiling fixture ${point.id} anchorY=${anchorY.toFixed(3)} is outside room vertical range`, evidence: { room: room.id, anchor_y: anchorY, ceiling_height: room.height } });
      } else if (!point.bay_mount && ceilingHost && anchorY > hostSurfaceY + 0.10) {
        issues.push({ level: 'warning', code: 'lighting_ceiling_host_clearance', entity: point.id, source, message: `ceiling fixture ${point.id} is below the declared ceiling zone bottom by ${(anchorY - hostSurfaceY).toFixed(3)}m`, evidence: { zone: ceilingHost.zone.id, anchor_y: anchorY, zone_bottom: hostSurfaceY } });
      }
    }
  }
  return issues;
}

function validateFurnitureFaceMounts(electrical: ElectricalPoint[], furnishings: FurnishingsYaml, walls: Iterable<PointWallElementInput>): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const source = 'config/electrical.yaml + config/house.yaml';
  // （二阶段 S1）宿主索引取 buildPlacementIndexes 产物（家具由共享解算一次解出）；
  // 本函数不传 anchors（冷凝链锚点在 validateScene 另建），anchor 模式家具在此显式失败，
  // 由 verify:furniture 门禁（传 anchors）覆盖——同一根因只一处红。
  // #98 Tier 1：placed 不再由声明 x/z + FURNITURE_DIMS 手算——墙锚家具无 x/z 会被
  // 静默跳过（夜灯宿主房间错配警告漏报）；改由同一份解算结果推 bounds，解不出的宿主
  // 在 verify:furniture 显形，不在此处静默消失。
  const mountHosts = buildPlacementIndexes({ geometry: { walls }, furnishings }).mountHosts;
  const placed = new Map<string, { room: string; item: FurnishingsYaml[string][number]; bounds: { minX: number; maxX: number; minZ: number; maxZ: number } }>();

  // （二阶段 Tier 2）`placed` 的位置来源改走共享解算（与上方 mountHosts 同一份
  // buildPlacementIndexes 结果）：直读声明 x/z 会把墙锚/anchor 家具排除出本表——
  // ld.wall_cabinet_tall 关系化后，night_corridor 的房间一致性检查（host.room）
  // 会悄悄消失。解不出的宿主仍跳过，其显式失败由 verify:furniture 门禁覆盖
  // （本函数不传 anchors，见下）。只改位置来源，不改校验逻辑。
  for (const [room, items] of Object.entries(furnishings)) {
    let runtimeIndex = 0;
    for (const item of items) {
      const isPlaced = item.x !== undefined || item.z !== undefined || item.wall !== undefined || item.along !== undefined || item.mount !== undefined || item.anchor !== undefined || item.room !== undefined;
      if (!isPlaced) continue;
      const id = furnitureObjectId(room, item, runtimeIndex);
      runtimeIndex++;
      const host = mountHosts.get(id);
      if (!host || host.x === undefined || host.z === undefined || host.width === undefined || host.depth === undefined) continue;
      const radians = (host.rotation ?? 0) * Math.PI / 180;
      const widthX = Math.abs(Math.cos(radians)) * host.width + Math.abs(Math.sin(radians)) * host.depth;
      const depthZ = Math.abs(Math.sin(radians)) * host.width + Math.abs(Math.cos(radians)) * host.depth;
      placed.set(id, { room, item, bounds: {
        minX: host.x - widthX / 2,
        maxX: host.x + widthX / 2,
        minZ: host.z - depthZ / 2,
        maxZ: host.z + depthZ / 2,
      } });
    }
  }

  // mount 真挂载（issue #98 S2）：点位位置由宿主脸 + along + face_offset 经
  // shared/point-placement.ts 单一解算器解出，手写 x/z 与 0.01m 贴脸容差校验随之退役。
  // 声明层校验剩下的三件事：宿主可解（断引用/count-only/越脸在解算器诊断里显形）、
  // 安装缝合法、房间一致；迁移期另断言「解析结果 == 声明 x/z」（容差 0.005m，S3 删 x/z 后撤销）。
  for (const point of electrical) {
    const anchor = point.mountAnchor;
    if (!anchor) continue;
    // 2026-11-28：furniture-face mount 不再只限 night_light——night_living_mid 由起夜灯改普通插座
    // （用户裁定），仍吸附半高柜东脸；插座/usb 与夜灯同为可装于家具面的点位类型，挂载解算本身
    // 与类型无关（resolvePointPlacementInWalls 只读 mount），故放行 socket/usb；floor_socket 为
    // 地面绝对点位，不走挂载，不在允许集内。
    // 2026-12-14 业主裁定网络汇聚点进厨房导台柜，`net_gateway`（type: network）挂 `ld.island_cabinet_e`
    // 东侧板；挂载解算本身与类型无关（`resolvePointPlacementInWalls` 只读 `mount`），故放行 network。
    if (point.type !== 'night_light' && point.type !== 'socket' && point.type !== 'usb' && point.type !== 'network') {
      issues.push({ level: 'error', code: 'furniture_face_mount_wrong_type', entity: point.id, source, message: `furniture-face mount is only supported for night_light/socket/usb/network, got ${point.type}`, evidence: { anchor } });
      continue;
    }
    const { placement, diagnostic } = resolvePointPlacementInWalls(point, undefined, mountHosts);
    if (!placement || placement.kind !== 'mount') {
      issues.push({ level: 'error', code: 'furniture_face_mount_unresolvable', entity: point.id, source, message: `${point.type} ${point.id} mount resolution failed: ${diagnostic ?? 'resolver returned nothing'}`, evidence: { furniture_id: anchor.furnitureId, face: anchor.face } });
      continue;
    }
    if (point.x !== undefined && point.z !== undefined) {
      const drift = Math.hypot(placement.x - point.x, placement.z - point.z);
      if (drift > 0.005) {
        issues.push({ level: 'error', code: 'furniture_face_mount_outside_face', entity: point.id, source, message: `${point.type} ${point.id} resolved mount position (${placement.x.toFixed(4)}, ${placement.z.toFixed(4)}) diverges from declared x/z (${point.x}, ${point.z}) by ${(drift * 1000).toFixed(1)}mm (>5mm migration assertion)`, evidence: { resolved: { x: placement.x, z: placement.z }, declared: { x: point.x, z: point.z }, furniture_id: anchor.furnitureId, face: anchor.face } });
      }
    }
    if (anchor.surfaceGap !== undefined && (anchor.surfaceGap < 0 || anchor.surfaceGap > 0.02)) {
      issues.push({ level: 'error', code: 'furniture_face_mount_gap_invalid', entity: point.id, source, message: `${point.type} ${point.id} surface_gap must be between 0 and 0.02m`, evidence: { surface_gap: anchor.surfaceGap, furniture_id: anchor.furnitureId } });
    }
    const host = placed.get(anchor.furnitureId);
    if (host && host.room !== point.room) {
      issues.push({ level: 'warning', code: 'furniture_face_mount_room_mismatch', entity: point.id, source, message: `${point.type} ${point.id} is assigned to ${point.room} but its furniture host is in ${host.room}`, evidence: { furniture_id: anchor.furnitureId, point_room: point.room, host_room: host.room } });
    }
  }
  return issues;
}

function validateScene(inputs: SceneInputs, scene: ReturnType<typeof buildRuntimeScene>, antiConfig: ReturnType<typeof loadAntiPenetrationConfig>): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const source = 'config/house.yaml + shared/render/SceneBuilder.ts + shared/render/FixtureFactory.ts';
  const { layout, config, house } = inputs;
  const structuralPaths = inputs.structuralPaths;
  const hosts = furnitureHostIndex(Object.values(house.furnishings ?? {}).flat());
  // 主卫冷凝链锚点（issue #98 PR-10）：与 SceneBuilder 同一函数解算，声明层与 runtime 层
  // 对三件链条家具的「已放置」判定必须同源，否则期望 id 与 runtime id 错位。
  const { anchors: placementAnchors } = resolveCondensatePlacementAnchors({
    hvacDiagram: inputs.hvacDiagram,
    hvacSources: { ceiling: inputs.ceiling, electrical: inputs.electrical },
    penetration: inputs.condensatePenetration ?? mepPenetrationAt(
      parseMepCoordination(readFileSync(path.join(ROOT, 'config/mep-hvac-coordination.yaml'), 'utf8')).routes.find((route) => route.id === 'condensate-master'),
      'w_mbath_south',
    ),
    wardrobe: hosts.get('mb.wardrobe_950'),
    wallRun: hosts.get('mb.vanity_pvc_box'),
    wallSegments: scene.index.wallSegments,
    hosts,
  });
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；`room` 条目由
  // 西北角 + 偏移推出。不传时房间相对条目诊断失败（不回落绝对坐标）。
  placementAnchors.rooms = new Map(inputs.layout.rooms.map((room) => [room.id, room]));
  const collected = collectPenetrationObjects(scene, structuralPaths);
  const furnitureById = new Map(collected.furnitureEntries.map((entry) => [entry.entity, entry]));
  // 「合法重叠」白名单 2026-10-09 从本文件的 relationships 迁入
  // config/anti-penetration.yaml 的 waivers；声明体检仍在本 CLI（形状 + 稳定 runtime id
  // 绑定），豁免的执行在穿透层，两边不重复判同一件事。
  issues.push(...validateRelationshipSpecs(relationshipSpecsFromWaivers(antiConfig), collected.furniture.map((entry) => entry.id), 'config/anti-penetration.yaml'));

  // 运行时权威性（声明 ↔ runtime 是否一一对应）留在本层。
  issues.push(...validateRuntimeAuthority({
    furniture: collected.furniture,
    expectedFurnitureIds: placedFurnitureRuntimeIds(house.furnishings ?? {}, scene.index.wallSegments, placementAnchors),
    expectedGlassElementIds: [...new Set(structuralPaths.map((path) => path.elementId))],
    glass: collected.glass,
    source,
  }));

  // 「已放置」判定与 SceneBuilder 同一解算（issue #98 PR-3，详见 placedFurnitureRuntimeIds）。
  const wallSegments = scene.index.wallSegments;
  for (const [roomId, items] of Object.entries(house.furnishings ?? {})) {
    let runtimeIndex = 0;
    for (const [index, raw] of items.entries()) {
      const { placement } = resolveFurniturePlacement(raw, wallSegments, hosts, placementAnchors);
      if (!placement) continue;
      const type = String((raw as { type?: unknown }).type ?? '');
      const runtimeId = furnitureObjectId(roomId, raw, runtimeIndex);
      runtimeIndex++;
      const dims = declaredDims(raw as unknown as Record<string, unknown>, type);
      if (!dims || dims.width <= 0 || dims.depth <= 0) {
        issues.push({ level: 'error', code: 'furniture_dimensions_missing', entity: `${roomId}/${type}[${index}]`, source, message: `placed furniture ${type} has no positive declared dimensions`, evidence: { room: roomId, type, item: raw } });
        continue;
      }
      const entry = furnitureById.get(runtimeId);
      if (!entry) {
        continue;
      }
      if (!entry.object || !objectHasMesh(entry.object)) {
        issues.push({ level: 'error', code: 'furniture_child_mesh_missing', entity: entry.entity, source, message: `placed furniture ${type} has no real child mesh`, evidence: { room: roomId, type } });
      }
      // Room rectangles are semantic envelopes and may include shared/open
      // edges. Boundary crossing is checked against the authoritative wall
      // and glass solids below; an axis-aligned room-box test would reject
      // legitimate furniture at rounded/shared corners.
      const override = profileFor(type, config);
      if (!override) {
        // 配置注释声明的意图：未登记的 placed 类型 fail-closed。不猜测角色、不静默放过，
        // 也不因无法判定而跳过后续校验整条记录（该条记录作为一个真实问题上报）。
        // 该 code 的所有权在本 CLI（声明登记表体检）；穿透层因此不再重复判一遍。
        issues.push({ level: 'error', code: 'furniture_profile_unregistered', entity: entry.entity, source, message: `placed furniture type ${type} is not registered in furniture_profiles / mep_coordination_types`, evidence: { room: roomId, type } });
        continue;
      }
    }
  }

  if (scene.report.skippedFurniture.length > 0) for (const item of scene.report.skippedFurniture) issues.push({ level: 'error', code: 'furniture_runtime_skipped', entity: item, source, message: `SceneBuilder skipped a placed furniture fixture`, evidence: { item } });
  // 摆位诊断（issue #98 PR-3）：定位声明解析失败的件不在场景里——与页面/DXF/verify:furniture
  // 同一口径在此显形，verify:all 因此也能拦住断引用/负净宽。
  if (scene.report.placementDiagnostics.length > 0) {
    for (const diagnostic of scene.report.placementDiagnostics) {
      issues.push({ level: 'error', code: 'furniture_placement_diagnostic', entity: diagnostic, source, message: `SceneBuilder could not resolve a furniture placement declaration`, evidence: { diagnostic } });
    }
  }
  if (scene.report.unsupported.length > 0) for (const item of scene.report.unsupported) issues.push({ level: 'error', code: 'scene_runtime_unsupported', entity: item, source, message: `SceneBuilder reported unsupported runtime geometry`, evidence: { item } });
  return issues;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const inputs: SceneInputs = loadSceneInputs({ captureWarnings: args.has('--json') });
  // 关系声明已迁入 anti-penetration 的 waivers；读不动必须红，不能因为拿不到白名单
  // 就假装没有合法重叠（那会把 13 处叠放/咬合全数误报成穿模）。
  const antiConfig = loadAntiPenetrationConfig();
  const { layout, elements, config, house, suppressIds, structuralPaths, layoutWarnings } = inputs;
  const bayHosts = bayMountHosts(elements, layout.rooms);
  const issues: SpatialIssue[] = [];
  // 上飘窗底板宿主面：轮廓与 3D / MEP 飘窗碰撞体同一份解算（buildBaySillGeometry）；
  // points-only 的飘窗没有 wallRefs，不出轮廓、不参选（与 SceneBuilder 的 unsupported 同口径）。
  const baySills: BaySillHostSurface[] = elements.flatMap((element) => {
    if (element.type !== 'bay_sill' || !element.wallRefs?.length) return [];
    return [{ id: element.id, sill: element.sill, outline: buildBaySillGeometry(element.wallRefs, layout.rooms, element.depth, element.front_path).outline }];
  });

  issues.push(...validateWallTopology(resolvedWallSegments(layout), { junctions: config.junctions, allowedCollinearOverlaps: config.allowed_collinear_overlaps, source: 'config/layout/model-geometry.yaml' }));
  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：原 overlay_replacements 镜像表 +
  // validateOverlayReplacements（~100 行）+ overlay_suppress_region_unmatched（region 包围盒
  // 选择器随镜像表退场，迁移前 0 使用）删除，改为墙属性自带 replacement 对象 id 直引用的校验。
  issues.push(...validateWallSuppressions(layout.walls, elements.map(overlayRefs)));
  issues.push(...validateGlassSegments(structuralPaths));
  issues.push(...validateOverlayJunctionSpecs(config.allowed_overlay_wall_junctions ?? [], structuralPaths, resolvedWallSegments(layout)));
  issues.push(...validateGlassAgainstWalls(structuralPaths, resolvedWallSegments(layout), suppressIds, 'config/layout/model-geometry.yaml + config/model/envelope/{openings,floor-zones,finish-defaults}.yaml', config.allowed_overlay_wall_junctions));
  // 花洒/壁龛/门线是跨对象关系：schema + resolver 守沿墙恒等式，这里只守净空、F3/F4 与 F5。
  const { pointWalls } = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} });
  issues.push(...validateShowerNicheRelations({
    elements,
    plumbing: inputs.plumbing,
    walls: pointWalls,
    tileBands: layout.walls.flatMap((wall) => (wall.finish?.tile_bands ?? []).map((band) => ({ ...band, wall: wall.id }))),
  }));

  let scene: ReturnType<typeof buildRuntimeScene>;
  try {
    scene = buildRuntimeScene(inputs);
    issues.push(...validateLighting(inputs.electrical, layout.walls, new Set(suppressIds), inputs.ceiling, layout.rooms, config.lighting_host_overrides, inputs.renderOverrides, scene.index.lightingFixtures, bayHosts, baySills));
    issues.push(...validateFurnitureFaceMounts(inputs.electrical, house.furnishings ?? {}, layout.walls));
    issues.push(...validateScene(inputs, scene, antiConfig));
  } catch (error) {
    issues.push(...validateLighting(inputs.electrical, layout.walls, new Set(suppressIds), inputs.ceiling, layout.rooms, config.lighting_host_overrides, inputs.renderOverrides, undefined, bayHosts, baySills));
    issues.push(...validateFurnitureFaceMounts(inputs.electrical, house.furnishings ?? {}, layout.walls));
    issues.push({ level: 'error', code: 'scene_build_failed', entity: 'HOUSE_EXPORT', source: 'shared/render/SceneBuilder.ts', message: error instanceof Error ? error.message : String(error), evidence: {} });
  }

  const report = makeSpatialReport(issues.sort((a, b) => a.code.localeCompare(b.code) || a.entity.localeCompare(b.entity) || a.message.localeCompare(b.message)));
  const output = JSON.stringify({ version: 1, report, inputs: { rooms: layout.rooms.length, walls: layout.walls.length, suppressedWalls: [...new Set(suppressIds)].length, placedFurniture: Object.values(house.furnishings ?? {}).flat().filter((item) => item.x !== undefined || item.z !== undefined || item.wall !== undefined || item.along !== undefined || item.mount !== undefined || item.anchor !== undefined || item.room !== undefined).length }, ...(layoutWarnings.length > 0 ? { runtimeWarnings: layoutWarnings } : {}) }, null, 2);
  if (args.has('--json')) console.log(output);
  else {
    console.log(`Spatial validation: ${report.counts.errors} error(s), ${report.counts.warnings} warning(s), ${report.counts.info} info`);
    for (const issue of report.issues) console.log(`${issue.level === 'error' ? '✗' : issue.level === 'warning' ? '⚠' : '·'} [${issue.code}] ${issue.entity}: ${issue.message}`);
  }
  if (args.has('--out')) {
    const outIndex = process.argv.indexOf('--out');
    const target = process.argv[outIndex + 1];
    if (!target || target.startsWith('--')) {
      console.error('verify:spatial --out requires a file path');
      process.exitCode = 2;
    } else {
      writeFileSync(path.resolve(ROOT, target), `${output}\n`);
    }
  }
  if (report.errors.length > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
