import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlay, parseOverlayFiles } from '../../server/overlay-merge.js';
import { parseCeilingZones, parseElectricalPoints, parseLightingRenderConfig, parsePlumbingPoints, parseProjectHvacFacts, parseRenderLightingOverrides } from '../../shared/project-render-facts-schema.js';
import { endpointSourcesFromFacts, parseMepCoordination } from '../../shared/mep-hvac-coordination-schema.js';
import { deriveMepPenetrationAt } from '../../shared/condensate-chain.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { multiPanelSlidingDoorGeometry } from '../../shared/render/MultiPanelSlidingDoorGeometry.js';
import { buildRenderLightingFixtures } from '../../shared/lighting-fixtures.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { glassJoinSpecs, joinDeclarationsOf, suppressedWallIds } from '../suppression.js';
import { type FurnishingsYaml, type ElectricalPoint, type HvacDiagram, type PlumbingPoint, type VertexLayoutYaml, type SceneElement, type ResolvedRoom, type RenderLightingOverride } from '../../shared/types.js';import type { Aabb3, GlassPathSegment, OverlayElementRef, OverlayReplacement, PlanSegment, RuntimeSpatialObject } from '../spatial-validation.js';

/**
 * 场景采集层：把「权威配置 → runtime 场景 → 可判定实体」这一路收敛成**唯一实现**。
 *
 * `verify:spatial` 与 `verify:penetration` 都经过这里取场景，因此并联期的 parity
 * 由构造成立——两边不可能各自收集到不同的物体。几何坐标一律来自
 * `buildScene()` 的 runtime mesh，本模块不推导、不复制任何坐标。
 *
 * 代码自 `scripts/verify/spatial/verify-spatial.ts` 机械搬迁而来，只改位置与
 * import，不改判定逻辑与容差。
 */

export const EPS = 0.001;

export interface SpatialConfig {
  version: number;
  tolerance_profiles?: Record<string, import('../spatial-validation.js').SpatialToleranceProfile>;
  furniture_profile_overrides?: Array<{
    types: string[];
    profile: string;
    wall?: string;
    wall_side?: string;
    required_wall_clearance?: number;
    required_endpoint_clearance?: number;
    site_trim?: boolean;
  }>;
  furniture_profiles?: Record<string, { profile: string; role?: string; site_trim?: boolean }>;
  mep_coordination_types?: string[];
  // relationships 白名单已于 2026-10-09 迁入 config/anti-penetration.yaml 的 waivers，
  // 由 shared/penetration/registry.ts 的 relationshipSpecsFromWaivers 还原后消费；
  // 本文件不再从 spatial-validation.yaml 读关系声明。
  junctions?: import('../spatial-validation.js').JunctionSpec[];
  allowed_collinear_overlaps?: Array<{ walls: string[]; max_overlap: number; reason?: string }>;
  allowed_overlay_wall_junctions?: import('../spatial-validation.js').OverlayWallJunctionSpec[];
  // overlay_replacements 镜像表已删（2026-11-07 issue #98 第三阶段 S3）：suppress 改判为
  // model-geometry 墙属性，join 接缝语义上移为 envelope 对象声明，由
  // shared/suppression.ts 的 glassJoinSpecs 从对象声明机械派生（SceneInputs.replacementJoins）。
  lighting_host_overrides?: Array<{ id: string; wall: string; wall_side: string }>;
}

export interface RawHouse {
  furnishings?: FurnishingsYaml;
}

export interface BoxEntry {
  entity: string;
  type: string;
  room?: string;
  box: Aabb3;
  segment?: PlanSegment;
  wallId?: string;
  thickness?: number;
  elementId?: string;
  pathSegments?: GlassPathSegment[];
  partId?: string;
  collisionRole?: 'structural' | 'internal';
  ceilingContact?: 'finish';
  hostWallId?: string;
  object?: THREE.Object3D;
}

const ROOT = path.resolve(import.meta.dirname, '../..');

function readYaml<T>(file: string): T {
  return parseYaml(readFileSync(path.join(ROOT, file), 'utf8')) as T;
}

function toAabb(box: THREE.Box3): Aabb3 {
  return { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
}

export function objectBox(object: THREE.Object3D): Aabb3 | null {
  object.updateWorldMatrix(true, false);
  const box = new THREE.Box3().setFromObject(object);
  return box.isEmpty() ? null : toAabb(box);
}

export function objectHasMesh(object: THREE.Object3D): boolean {
  let found = false;
  object.traverse((child) => { if ((child as THREE.Mesh).isMesh) found = true; });
  return found;
}

export function overlayRefs(element: SceneElement): OverlayElementRef {
  const value = element as SceneElement & { wall?: string; walls?: string[]; parts?: Array<{ id?: string; wall?: string; walls?: string[]; wallRefs?: string[] }> };
  return { id: value.id, type: value.type, wall: value.wall, walls: value.walls, parts: value.parts };
}

// 本文件原有的私有 elementWallRefs 副本（定义后无人调用）与 spatial-validation.ts 的
// refsForElement 是同一算法的重复；S3 起"围护对象引用了哪些墙"只有 shared/suppression.ts
// 一份实现（elementWallRefs），此处不再留私有副本。

export function pathSegmentsFromOverlay(elements: SceneElement[], layout: ReturnType<typeof resolveLayout>): GlassPathSegment[] {
  const result: GlassPathSegment[] = [];
  const wallMap = new Map(layout.walls.map((wall) => [wall.id, wall]));
  for (const element of elements) {
    if (element.type === 'multi_panel_sliding_door_run') {
      const geometry = multiPanelSlidingDoorGeometry(element, wallMap.values());
      result.push({
        id: `${element.id}:root:0:${element.line_anchor.wall}:0`,
        wallId: element.line_anchor.wall,
        elementId: element.id,
        partId: 'root',
        refIndex: 0,
        x1: geometry.start.x,
        z1: geometry.start.z,
        x2: geometry.end.x,
        z2: geometry.end.z,
      });
      continue;
    }
    if (element.type !== 'curtain_run' && element.type !== 'railing_run') continue;
    const value = element as SceneElement & { wall?: string; walls?: string[]; parts?: Array<{ id: string; wall?: string; walls?: string[]; wallRefs?: string[] }> };
    const parts = value.parts ?? [];
    const refs = parts.length > 0
      ? parts.flatMap((part) => (part.wallRefs?.length ? part.wallRefs : [...(part.wall ? [part.wall] : []), ...(part.walls ?? [])]).map((wallId) => ({ wallId, partId: part.id })))
      : [...(value.wall ? [value.wall] : []), ...(value.walls ?? [])].map((wallId) => ({ wallId, partId: undefined }));
    for (const [refIndex, ref] of refs.entries()) {
      const wallId = ref.wallId;
      const wall = wallMap.get(wallId);
      if (!wall) continue;
      const segments = wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }];
      for (const [index, segment] of segments.entries()) {
        if (Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1) <= EPS) continue;
        result.push({ ...segment, id: `${element.id}:${ref.partId ?? 'root'}:${refIndex}:${wallId}:${index}`, wallId, elementId: element.id, partId: ref.partId ?? 'root', refIndex });
      }
    }
  }
  return result;
}

function segmentFromRuntimeMesh(object: THREE.Object3D, entity: string): { segment: PlanSegment; thickness: number } | undefined {
  const mesh = object as THREE.Mesh;
  const geometry = mesh.geometry;
  if (!geometry) return undefined;
  geometry.computeBoundingBox();
  const local = geometry.boundingBox;
  if (!local) return undefined;
  const length = local.max.x - local.min.x;
  const thickness = local.max.z - local.min.z;
  if (length <= EPS || thickness <= EPS) return undefined;
  object.updateWorldMatrix(true, false);
  const center = new THREE.Vector3();
  object.getWorldPosition(center);
  const worldRotation = new THREE.Euler().setFromQuaternion(object.getWorldQuaternion(new THREE.Quaternion()), 'YXZ');
  const angle = worldRotation.y;
  const ux = Math.cos(angle);
  const uz = Math.sin(angle);
  return {
    segment: { id: entity, wallId: entity.split(':')[0], x1: center.x - ux * length / 2, z1: center.z - uz * length / 2, x2: center.x + ux * length / 2, z2: center.z + uz * length / 2 },
    thickness,
  };
}

function wallBoxes(result: ReturnType<typeof buildScene>): BoxEntry[] {
  const entries: BoxEntry[] = [];
  for (const mesh of result.index.wallMeshes) {
    const box = objectBox(mesh);
    if (!box) continue;
    const entity = String(mesh.userData.objectId ?? mesh.name);
    const geometry = segmentFromRuntimeMesh(mesh, entity);
    entries.push({ entity, type: 'wall', wallId: entity.split(':')[0], room: mesh.userData.roomId as string | undefined, box, ...(geometry ? { segment: geometry.segment, thickness: geometry.thickness } : {}), object: mesh });
  }
  for (const [wallId, meshes] of result.index.lintels.entries()) for (const mesh of meshes) {
    const box = objectBox(mesh);
    if (!box) continue;
    const entity = String(mesh.userData.objectId ?? mesh.name);
    const geometry = segmentFromRuntimeMesh(mesh, entity);
    entries.push({ entity, type: 'lintel', wallId, room: mesh.userData.roomId as string | undefined, box, ...(geometry ? { segment: { ...geometry.segment, wallId } } : {}), ...(geometry ? { thickness: geometry.thickness } : {}), object: mesh });
  }
  return entries;
}

function distanceToPlanSegment(x: number, z: number, segment: PlanSegment): number {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared <= 1e-12) return Math.hypot(x - segment.x1, z - segment.z1);
  const t = Math.max(0, Math.min(1, ((x - segment.x1) * dx + (z - segment.z1) * dz) / lengthSquared));
  return Math.hypot(x - (segment.x1 + t * dx), z - (segment.z1 + t * dz));
}

/** Runtime collision authority for curtain/glass/railing geometry. */
function runtimeGlassBoxes(result: ReturnType<typeof buildScene>, structuralPaths: GlassPathSegment[]): BoxEntry[] {
  const entries: BoxEntry[] = [];
  result.exportRoot.traverse((object) => {
    const type = String(object.userData.type ?? '');
    const isMultiPanelGlass = type === 'multi_panel_sliding_door_run' && object.userData.glass === true;
    if (!(object as THREE.Mesh).isMesh || (type !== 'curtain_run' && type !== 'railing_run' && !isMultiPanelGlass)) return;
    const box = objectBox(object);
    if (!box) return;
    const rawObjectId = String(object.userData.objectId ?? object.name);
    const elementId = String(object.userData.curtainId ?? rawObjectId).split(':')[0];
    const wallRefs = Array.isArray(object.userData.wallRefs) ? object.userData.wallRefs.map(String) : undefined;
    const partId = typeof object.userData.partId === 'string'
      ? object.userData.partId
      : typeof object.userData.part === 'string'
        ? object.userData.part
      : 'root';
    const collisionRole = type === 'railing_run' && /^(handrail|bar)(:|$)/u.test(partId)
      ? 'internal' as const
      : 'structural' as const;
    let pathSegments = structuralPaths.filter((segment) => segment.elementId === elementId && (!wallRefs || wallRefs.includes(segment.wallId)));
    if (wallRefs && partId !== 'root') pathSegments = pathSegments.filter((segment) => (segment.partId ?? 'root') === partId);
    // RailingGeometryBuilder emits many handrail/bar meshes for one structural
    // path and does not copy wallRefs onto every child. Bind each child to its
    // nearest concrete path so sibling meshes on one path share identity,
    // while a real overlap between two distinct paths remains observable.
    if (!wallRefs && type === 'railing_run' && pathSegments.length > 1) {
      const cx = (box.minX + box.maxX) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const nearest = Math.min(...pathSegments.map((segment) => distanceToPlanSegment(cx, cz, segment)));
      pathSegments = pathSegments.filter((segment) => distanceToPlanSegment(cx, cz, segment) <= nearest + 0.005);
    }
    entries.push({
      entity: object.name || rawObjectId,
      type,
      elementId,
      partId,
      collisionRole,
      box,
      pathSegments,
      object,
    });
  });
  return entries;
}

function ceilingBoxes(result: ReturnType<typeof buildScene>): BoxEntry[] {
  const boxes: BoxEntry[] = [];
  result.exportRoot.traverse((object) => {
    if (object.userData.type !== 'ceiling_zone_solid') return;
    const box = objectBox(object);
    if (box) boxes.push({ entity: String(object.userData.objectId ?? object.name), type: 'ceiling', room: object.userData.roomId as string | undefined, ...(typeof object.userData.part === 'string' ? { partId: object.userData.part } : {}), box, object });
  });
  return boxes;
}

function furnitureEntries(result: ReturnType<typeof buildScene>): BoxEntry[] {
  return result.index.furnitureMeshes.flatMap((object) => {
    const box = objectBox(object);
    if (!box) return [];
    const entity = String(object.userData.objectId ?? object.name);
    const parts = entity.split(':');
    const room = object.userData.roomId as string | undefined ?? (parts[0] === 'furniture' ? parts[1] : undefined);
    const type = String(object.userData.furnishingType ?? (parts[0] === 'furniture' ? parts[2] : ''));
    const collisionRole = object.userData.collisionRole === 'structural' || object.userData.collisionRole === 'internal'
      ? object.userData.collisionRole : undefined;
    const ceilingContact = object.userData.ceilingContact === 'finish' ? 'finish' as const : undefined;
    return [{ entity, type, room, box, ...(collisionRole ? { collisionRole } : {}), ...(ceilingContact ? { ceilingContact } : {}), hostWallId: object.userData.wallId as string | undefined, object }];
  });
}

export interface SceneInputs {
  layout: ReturnType<typeof resolveLayout>;
  overlay: ReturnType<typeof parseOverlay>;
  elements: SceneElement[];
  config: SpatialConfig;
  house: RawHouse;
  ceiling: ReturnType<typeof parseCeilingZones>;
  electrical: ElectricalPoint[];
  /** config/render/overrides.yaml 的渲染挂点偏移（只存相对量，坐标/高度派生在 shared/lighting-fixtures.ts）。 */
  renderOverrides: RenderLightingOverride[];
  plumbing: PlumbingPoint[];
  lighting: ReturnType<typeof parseLightingRenderConfig>;
  suppressIds: string[];
  structuralPaths: GlassPathSegment[];
  /**
   * 玻璃接缝声明（墙↔替换对象↔part↔join）：由 shared/suppression.ts 的 glassJoinSpecs
   * 从 envelope 对象声明机械派生（2026-11-07 S3 前住在 spatial-validation.yaml 的
   * overlay_replacements 镜像表，手工维护的第二份关联）。
   */
  replacementJoins: OverlayReplacement[];
  /** 房间绕向自动纠正等 layout 期 warning，原样透传给 CLI 报告。 */
  layoutWarnings: string[];
  /** config/hvac.yaml 首个 plan 的 diagram（主卫冷凝链锚点派生用，issue #98 PR-10）。 */
  hvacDiagram?: HvacDiagram;
  /** MEP condensate-master 在 w_mbath_south 的穿墙点（service_chase 折点派生用）。 */
  condensatePenetration?: { x: number; z: number };
}

export interface LoadSceneOptions {
  /** 是否截获 layout 期 console.warn（房间绕向自动纠正等）进 layoutWarnings；默认 true。 */
  captureWarnings?: boolean;
}

/**
 * 读权威配置并解析布局。两个 CLI 共用，保证喂给规则的是同一份几何。
 * 这里不建 runtime 场景，也不吞异常：建场失败时由调用方决定出口
 * （verify:spatial 走降级分支继续跑声明层，verify:penetration fail-closed）。
 */
export function loadSceneInputs(options: LoadSceneOptions = {}): SceneInputs {
  const layoutRaw = readYaml<VertexLayoutYaml>('config/layout/model-geometry.yaml');
  const layoutWarnings: string[] = [];
  const warn = console.warn;
  if (options.captureWarnings !== false) console.warn = (...values: unknown[]) => layoutWarnings.push(values.map((value) => String(value)).join(' '));
  let layout: ReturnType<typeof resolveLayout>;
  try {
    layout = resolveLayout(layoutRaw);
  } finally {
    console.warn = warn;
  }
  const overlay = parseOverlayFiles();
  const config = readYaml<SpatialConfig>('config/spatial-validation.yaml');
  const house = readYaml<RawHouse>('config/house.yaml');
  const ceiling = parseCeilingZones(readFileSync(path.join(ROOT, 'config/model/envelope/ceiling.yaml'), 'utf8'));
  const electrical = parseElectricalPoints(readFileSync(path.join(ROOT, 'config/electrical.yaml'), 'utf8'));
  const renderOverrides = parseRenderLightingOverrides(readFileSync(path.join(ROOT, 'config/render/overrides.yaml'), 'utf8'));
  const plumbing = parsePlumbingPoints(readFileSync(path.join(ROOT, 'config/plumbing.yaml'), 'utf8'));
  const lighting = parseLightingRenderConfig(readFileSync(path.join(ROOT, 'config/render/lighting.yaml'), 'utf8'));
  // 主卫冷凝链锚点派生（issue #98 PR-10）：三件遮蔽家具的摆位从 hvac 锚点 + MEP 穿墙点
  // 解出，缺任一项链就解不出来（显形失败，不回退绝对坐标）。这里读的是同一份权威配置，
  // 与 app / verify:furniture 同口径。
  const hvacFacts = parseProjectHvacFacts(readFileSync(path.join(ROOT, 'config/hvac.yaml'), 'utf8'));
  const mepCoordination = parseMepCoordination(readFileSync(path.join(ROOT, 'config/mep-hvac-coordination.yaml'), 'utf8'));
  // 主卫冷凝链锚点派生（issue #98 PR-10；第五阶段 S3 改派生）：三件遮蔽家具的摆位从 hvac 锚点
  // + MEP 穿墙点解出，缺任一项链就解不出来（显形失败，不回退绝对坐标）。这里读的是同一份权威
  // 配置，与 app / verify:furniture 同口径。S3 起 condensate-master@w_mbath_south 的 at
  // 已删（可派生 45 条之一），穿墙点由路线几何派生——与 lint/takeoff 同一算法
  // （deriveMepPenetrationPoint）、同一端点解算源；派生失败 → 无锚，下游链条显形（fail-closed）。
  const condensatePenetration = deriveMepPenetrationAt(
    mepCoordination.routes.find((route) => route.id === 'condensate-master'),
    'w_mbath_south',
    {
      sources: endpointSourcesFromFacts({ electrical, plumbing, ceiling, hvac: hvacFacts }),
      walls: layout.walls,
    },
  ).point;
  const hvacDiagram = hvacFacts.plans[0]?.diagram;
  const elements = mergeSceneElements(layout.walls, overlay);
  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：判定读墙条目自身的 suppressed 属性
  // （layout.walls 经 resolveLayout 透传），唯一权威实现 shared/suppression.ts；
  // join 接缝语义从 envelope 对象声明机械派生（原 overlay_replacements 镜像表已删）。
  const suppressIds = suppressedWallIds(layout.walls);
  const structuralPaths = pathSegmentsFromOverlay(elements, layout);
  const replacementJoins = glassJoinSpecs(joinDeclarationsOf(overlay.elements));
  return { layout, overlay, elements, config, house, ceiling, electrical, renderOverrides, plumbing, lighting, suppressIds, structuralPaths, replacementJoins, layoutWarnings, hvacDiagram, condensatePenetration };
}

/** 构建 runtime 场景。抛错即调用方出口，这里不吞。 */
export function buildRuntimeScene(inputs: SceneInputs): ReturnType<typeof buildScene> {
  // 点位定位索引单一产地（issue #98 疗法②）：墙取 layout.walls，宿主取全量 house.furnishings。
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入，否则 `room` 条目
  // 在本批解算中失败（不回落绝对坐标）。
  const placementIndexes = buildPlacementIndexes({
    geometry: inputs.layout,
    furnishings: inputs.house.furnishings,
    anchors: { rooms: new Map(inputs.layout.rooms.map((room) => [room.id, room])) },
  });
  return buildScene({
    rooms: inputs.layout.rooms,
    platform: inputs.layout.platform,
    platforms: inputs.layout.platforms,
    walls: inputs.layout.walls,
    elements: inputs.elements,
    ceilingZones: inputs.ceiling,
    furnishings: inputs.house.furnishings,
    electrical: inputs.electrical,
    plumbing: inputs.plumbing,
    pointWalls: placementIndexes.pointWalls,
    // 灯具派生只走共享实现 shared/lighting-fixtures.ts（权威投影调用同一个函数）：
    // offset 平移、anchorY_offset 锚点、宿主墙透传、fail-closed 全部只有一份口径，
    // linter 校验的灯因此与 app 渲染的灯是同一个点位。
    // mount 挂载灯（issue #98 S2）的宿主索引从同一份 house.furnishings 建；墙索引同一构造。
    // 两项都走 shared/placement-indexes.ts 单一产地（issue #98 疗法②）。
    lightingFixtures: buildRenderLightingFixtures(
      inputs.electrical,
      inputs.renderOverrides,
      placementIndexes.mountHosts,
      placementIndexes.pointWalls,
    ),
    options: {
      lighting: inputs.lighting,
      // 冷凝链锚点（issue #98 PR-10）：只给 diagram/sources 与穿墙点，不建 HVAC 实体
      // （本路径的 HVAC 覆盖由 hvac-export-check 另行断言）。
      ...(inputs.hvacDiagram ? { hvac: { diagram: inputs.hvacDiagram, sources: { ceiling: inputs.ceiling, electrical: inputs.electrical } } } : {}),
      ...(inputs.condensatePenetration ? { condensatePenetration: inputs.condensatePenetration } : {}),
    },
  });
}

export interface PenetrationObjects {
  /** 含 mep 协调构件；规则层按 mepTypes 决定它们参与哪些对。 */
  furniture: RuntimeSpatialObject[];
  walls: RuntimeSpatialObject[];
  glass: RuntimeSpatialObject[];
  ceilings: RuntimeSpatialObject[];
  /** 带 segment/thickness 的墙条目，净距规则直接用。 */
  wallEntries: BoxEntry[];
  /** 玻璃/窗帘/栏杆条目（含 pathSegments），shadow 对照用。 */
  glassEntries: BoxEntry[];
  /** 家具 runtime 条目（含 object 引用，供 mesh 存在性检查）。 */
  furnitureEntries: BoxEntry[];
}

/** 把 runtime 场景翻译成规则层可判定的实体集合。 */
export function collectPenetrationObjects(result: ReturnType<typeof buildScene>, structuralPaths: GlassPathSegment[]): PenetrationObjects {
  const wallEntries = wallBoxes(result);
  const glassEntries = runtimeGlassBoxes(result, structuralPaths);
  const ceilingEntries = ceilingBoxes(result);
  const furniture = furnitureEntries(result);
  return {
    furniture: furniture.map((entry): RuntimeSpatialObject => ({
      id: entry.entity,
      type: entry.type,
      ...(entry.room ? { room: entry.room } : {}),
      ...(entry.collisionRole ? { collisionRole: entry.collisionRole } : {}),
      ...(entry.ceilingContact ? { ceilingContact: entry.ceilingContact } : {}),
      box: entry.box,
      ...(entry.hostWallId ? { hostWallId: entry.hostWallId } : {}),
    })),
    walls: wallEntries.map((entry): RuntimeSpatialObject => ({
      id: entry.entity,
      type: entry.type,
      box: entry.box,
      ...(entry.wallId ? { wallId: entry.wallId } : {}),
      wallContactPolicy: 'centerline',
      ...(entry.segment ? { segment: entry.segment } : {}),
      ...(entry.thickness !== undefined ? { thickness: entry.thickness } : {}),
    })),
    glass: glassEntries.map((entry): RuntimeSpatialObject => ({
      id: entry.entity,
      type: entry.type,
      box: entry.box,
      ...(entry.elementId ? { elementId: entry.elementId } : {}),
      ...(entry.partId ? { partId: entry.partId } : {}),
      ...(entry.collisionRole ? { collisionRole: entry.collisionRole } : {}),
      ...(entry.pathSegments ? { pathSegments: entry.pathSegments } : {}),
    })),
    ceilings: ceilingEntries.map((entry): RuntimeSpatialObject => ({ id: entry.entity, type: entry.type, box: entry.box, ...(entry.partId ? { partId: entry.partId } : {}) })),
    wallEntries,
    glassEntries,
    furnitureEntries: furniture,
  };
}
