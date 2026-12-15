/**
 * Pure geometry and report primitives shared by the spatial verification CLI
 * and server tests.  Coordinates are metres in the project x/z frame and y is
 * the vertical axis.  This module deliberately has no Three.js dependency so
 * synthetic topology/collision cases can be tested without a renderer.
 */

import type { SceneElement, WallSide, WallTileBand } from './types.js';
import type { PointWall } from './point-placement.js';
import { multiPanelSlidingDoorGeometry } from './render/MultiPanelSlidingDoorGeometry.js';
import {
  doorLineAlongOnWall,
  NicheDoorLineOffWallError,
  pipeBoxNicheGeometry,
  pipeBoxWallFaceAt,
  pipeBoxWallGeometry,
  pipeBoxWallTangentAt,
  resolveShowerColdHotMidpoint,
  showerInterfaceEnvelope,
  type MultiPanelSlidingDoorRunElement,
  type PlanPoint,
  type ShowerInterfaceEnvelope,
  type ShowerNichePlumbingPoint,
} from './render/PipeBoxNicheGeometry.js';

const EPS = 1e-6;

export type SpatialLevel = 'error' | 'warning' | 'info';

export interface SpatialIssue {
  level: SpatialLevel;
  code: string;
  entity: string;
  source: string;
  message: string;
  evidence: Record<string, unknown>;
}

export interface Aabb3 {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface PlanSegment {
  id?: string;
  wallId: string;
  kind?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export interface JunctionSpec {
  id: string;
  type: 'l' | 't' | 'tee' | 'cross';
  walls: string[];
  x?: number;
  z?: number;
}

export interface WallTopologyOptions {
  endpointTolerance?: number;
  overlapTolerance?: number;
  nearMissTolerance?: number;
  junctions?: JunctionSpec[];
  allowedCollinearOverlaps?: Array<{ walls: string[]; max_overlap: number; reason?: string }>;
  source?: string;
}

export interface SpatialToleranceProfile {
  survey_uncertainty?: number;
  fabrication_tolerance?: number;
  installation_tolerance?: number;
  minimum_clearance?: number;
  collision_margin?: number;
  contact_tolerance?: number;
  orientation_tolerance_deg?: number;
  require_finish_face?: boolean;
  site_trim?: boolean;
  mounting_allowed?: boolean;
}

export function requiredClearance(profile: SpatialToleranceProfile): number {
  return (profile.survey_uncertainty ?? 0)
    + (profile.fabrication_tolerance ?? 0)
    + (profile.installation_tolerance ?? 0)
    + (profile.minimum_clearance ?? 0);
}

export function expandAabb(box: Aabb3, margin: number): Aabb3 {
  return {
    minX: box.minX - margin,
    maxX: box.maxX + margin,
    minY: box.minY - margin,
    maxY: box.maxY + margin,
    minZ: box.minZ - margin,
    maxZ: box.maxZ + margin,
  };
}

export function aabbIntersects(a: Aabb3, b: Aabb3, epsilon = 1e-6): boolean {
  return a.minX < b.maxX - epsilon && a.maxX > b.minX + epsilon
    && a.minY < b.maxY - epsilon && a.maxY > b.minY + epsilon
    && a.minZ < b.maxZ - epsilon && a.maxZ > b.minZ + epsilon;
}

export function aabbPlanIntersects(a: Aabb3, b: Aabb3, epsilon = 1e-6): boolean {
  return a.minX < b.maxX - epsilon && a.maxX > b.minX + epsilon
    && a.minZ < b.maxZ - epsilon && a.maxZ > b.minZ + epsilon;
}

export function aabbGap(a: Aabb3, b: Aabb3): number {
  const dx = Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX));
  const dy = Math.max(0, Math.max(a.minY - b.maxY, b.minY - a.maxY));
  const dz = Math.max(0, Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ));
  return Math.hypot(dx, dy, dz);
}

/**
 * Positive overlap depth on all three axes.  The return value is deliberately
 * `undefined` for contact, containment by tolerance, or a separating axis so
 * callers can distinguish an actual collision from two objects merely
 * touching.  This is used for runtime furniture envelopes and is kept here so
 * the CLI and focused tests share exactly the same epsilon semantics.
 */
export function aabbOverlapDepth(a: Aabb3, b: Aabb3, epsilon = 1e-6): { x: number; y: number; z: number } | undefined {
  const x = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const y = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const z = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
  if (x <= epsilon || y <= epsilon || z <= epsilon) return undefined;
  return { x, y, z };
}

/**
 * Returns the smaller plan penetration through an axis-aligned wall/glass
 * segment's centerline. A body that merely reaches the centerline returns
 * undefined; a body crossing it returns a positive penetration depth.
 */
export function segmentCrossingDepth(box: Aabb3, segment: PlanSegment, tolerance = 0.005): number | undefined {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const length = Math.hypot(dx, dz);
  if (length <= 1e-12) return undefined;

  // Project the AABB onto the segment tangent and normal.  The previous
  // dominant-axis approximation silently treated diagonal/arc chord walls as
  // horizontal or vertical, producing both false positives and missed
  // crossings.  An AABB has a closed-form projection radius, so no polygon
  // library or renderer dependency is needed here.
  const tx = dx / length;
  const tz = dz / length;
  const nx = -tz;
  const nz = tx;
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const rx = (box.maxX - box.minX) / 2;
  const rz = (box.maxZ - box.minZ) / 2;
  const originX = segment.x1;
  const originZ = segment.z1;
  const centerAlong = (cx - originX) * tx + (cz - originZ) * tz;
  const alongRadius = Math.abs(tx) * rx + Math.abs(tz) * rz;
  const alongOverlap = Math.min(centerAlong + alongRadius, length) - Math.max(centerAlong - alongRadius, 0);
  if (alongOverlap <= tolerance) return undefined;
  // A box that only touches an endpoint is legal contact, not a wall
  // crossing.  Keep this exact check separate from the installation tolerance
  // below so a real near-end collision is still reported.
  if (centerAlong + alongRadius <= 1e-9 || centerAlong - alongRadius >= length - 1e-9) return undefined;
  if (centerAlong + alongRadius <= -tolerance || centerAlong - alongRadius >= length + tolerance) return undefined;
  const centerNormal = (cx - originX) * nx + (cz - originZ) * nz;
  const normalRadius = Math.abs(nx) * rx + Math.abs(nz) * rz;
  const minNormal = centerNormal - normalRadius;
  const maxNormal = centerNormal + normalRadius;
  // `tolerance` is only for endpoint/along-span contact.  A positive normal
  // penetration, however small, is a real crossing and must not be
  // downgraded by an installation tolerance.  Keep only numerical epsilon
  // here so a shallow entity-wall penetration remains fail-closed.
  const normalEpsilon = Math.max(1e-7, tolerance);
  if (minNormal >= -normalEpsilon || maxNormal <= normalEpsilon) return undefined;
  return Math.min(-minNormal, maxNormal);
}

/**
 * Positive overlap between an AABB and the finite solid slab represented by a
 * runtime wall segment.  Unlike segmentCrossingDepth this accounts for the
 * wall's actual thickness, so an object may not hide a shallow penetration on
 * one face simply because it does not reach the centreline.
 */
export function segmentSolidOverlapDepth(box: Aabb3, segment: PlanSegment, thickness: number, tolerance = 1e-6): number | undefined {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const length = Math.hypot(dx, dz);
  if (length <= 1e-12 || thickness <= 0) return undefined;
  const tx = dx / length;
  const tz = dz / length;
  const nx = -tz;
  const nz = tx;
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const rx = (box.maxX - box.minX) / 2;
  const rz = (box.maxZ - box.minZ) / 2;
  const wallHalfLength = length / 2;
  const wallHalfThickness = thickness / 2;
  const wallCenterX = (segment.x1 + segment.x2) / 2;
  const wallCenterZ = (segment.z1 + segment.z2) / 2;
  const centerX = cx - wallCenterX;
  const centerZ = cz - wallCenterZ;

  // A projection onto only the wall tangent/normal is not a separating-axis
  // test: it reports corner false positives when an AABB's projection reaches
  // a finite wall segment without the two plan rectangles intersecting.  Test
  // both world axes and both wall axes, which is the exact SAT for an AABB
  // against this oriented rectangular wall slab.
  const axes = [
    { center: centerX, boxRadius: rx, wallRadius: Math.abs(tx) * wallHalfLength + Math.abs(nx) * wallHalfThickness },
    { center: centerZ, boxRadius: rz, wallRadius: Math.abs(tz) * wallHalfLength + Math.abs(nz) * wallHalfThickness },
    { center: centerX * tx + centerZ * tz, boxRadius: Math.abs(tx) * rx + Math.abs(tz) * rz, wallRadius: wallHalfLength },
    { center: centerX * nx + centerZ * nz, boxRadius: Math.abs(nx) * rx + Math.abs(nz) * rz, wallRadius: wallHalfThickness },
  ];
  const overlaps = axes.map((axis) => axis.boxRadius + axis.wallRadius - Math.abs(axis.center));
  if (overlaps.some((overlap) => overlap <= tolerance)) return undefined;
  return Math.min(...overlaps);
}

export interface WallLampMountInput {
  id: string;
  x: number;
  z: number;
  wall?: PlanSegment;
  wallId?: string;
  wallSide?: string;
  suppressed?: boolean;
  distanceTolerance?: number;
  normalDot?: number;
  orientationToleranceDeg?: number;
}

/** Shared wall-lamp host checks used by the renderer-facing verifier/tests. */
export function validateWallLampMount(input: WallLampMountInput, source = 'config/electrical.yaml'): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  if (!input.wall || !input.wallId || !input.wallSide) {
    issues.push({ level: 'error', code: 'lighting_mount_host_missing', entity: input.id, source, message: `wall lamp ${input.id} must declare wall, wall_side and a resolvable host`, evidence: { wall: input.wallId, wall_side: input.wallSide } });
    return issues;
  }
  if (input.suppressed) {
    issues.push({ level: 'error', code: 'lighting_mount_glass_forbidden', entity: input.id, source, message: `wall lamp ${input.id} cannot mount on a suppressed/curtain wall`, evidence: { wall: input.wallId, wall_side: input.wallSide } });
  }
  const dx = input.wall.x2 - input.wall.x1;
  const dz = input.wall.z2 - input.wall.z1;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((input.x - input.wall.x1) * dx + (input.z - input.wall.z1) * dz) / lenSq)) : 0;
  const px = input.wall.x1 + t * dx;
  const pz = input.wall.z1 + t * dz;
  const distance = Math.hypot(input.x - px, input.z - pz);
  const distanceTolerance = input.distanceTolerance ?? 0.05;
  if (distance > distanceTolerance) {
    issues.push({ level: 'error', code: 'lighting_mount_off_wall', entity: input.id, source, message: `wall lamp ${input.id} is ${distance.toFixed(3)}m away from host wall`, evidence: { wall: input.wallId, distance_m: distance, tolerance_m: distanceTolerance } });
  }
  if (input.normalDot !== undefined) {
    const threshold = Math.cos(((input.orientationToleranceDeg ?? 5) * Math.PI) / 180);
    if (input.normalDot < threshold) {
      issues.push({ level: 'error', code: 'lighting_mount_orientation_reversed', entity: input.id, source, message: `wall lamp ${input.id} faces away from its declared wall side`, evidence: { wall: input.wallId, wall_side: input.wallSide, normal_dot: input.normalDot, minimum_dot: threshold } });
    }
  }
  return issues;
}

export function segmentLength(segment: PlanSegment): number {
  return Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1);
}

function cross(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

function orient(a: PlanSegment, x: number, z: number): number {
  return cross(a.x2 - a.x1, a.z2 - a.z1, x - a.x1, z - a.z1);
}

function within(value: number, min: number, max: number, epsilon: number): boolean {
  return value >= Math.min(min, max) - epsilon && value <= Math.max(min, max) + epsilon;
}

function pointOnSegment(x: number, z: number, segment: PlanSegment, epsilon: number): boolean {
  return distancePointToLine(x, z, segment) <= epsilon
    && within(x, segment.x1, segment.x2, epsilon)
    && within(z, segment.z1, segment.z2, epsilon);
}

export function distancePointToLine(x: number, z: number, segment: PlanSegment): number {
  const length = segmentLength(segment);
  if (length <= 1e-12) return Math.hypot(x - segment.x1, z - segment.z1);
  return Math.abs(orient(segment, x, z)) / length;
}

function endpointDistance(a: PlanSegment, b: PlanSegment): number {
  const points = [[a.x1, a.z1], [a.x2, a.z2]] as const;
  const other = [[b.x1, b.z1], [b.x2, b.z2]] as const;
  let result = Infinity;
  for (const [x, z] of points) for (const [ox, oz] of other) result = Math.min(result, Math.hypot(x - ox, z - oz));
  return result;
}

function hasSharedEndpoint(a: PlanSegment, b: PlanSegment, epsilon: number): boolean {
  return endpointDistance(a, b) <= epsilon;
}

function distancePointToSegment(x: number, z: number, segment: PlanSegment): number {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-18) return Math.hypot(x - segment.x1, z - segment.z1);
  const t = Math.max(0, Math.min(1, ((x - segment.x1) * dx + (z - segment.z1) * dz) / lengthSquared));
  return Math.hypot(x - (segment.x1 + t * dx), z - (segment.z1 + t * dz));
}

export function collinearOverlapLength(a: PlanSegment, b: PlanSegment): number {
  const length = segmentLength(a);
  if (length <= 1e-12) return 0;
  // Project both segments onto a unit tangent derived from A.  Choosing the
  // dominant world axis loses metres on diagonal walls and can turn a legal
  // endpoint into a false overlap (or miss a real one).
  const tx = (a.x2 - a.x1) / length;
  const tz = (a.z2 - a.z1) / length;
  const project = (x: number, z: number) => (x - a.x1) * tx + (z - a.z1) * tz;
  const a1 = 0;
  const a2 = length;
  const b1 = project(b.x1, b.z1);
  const b2 = project(b.x2, b.z2);
  return Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));
}

export function hasInteriorIntersection(a: PlanSegment, b: PlanSegment, epsilon: number): boolean {
  const c1 = orient(a, b.x1, b.z1);
  const c2 = orient(a, b.x2, b.z2);
  const c3 = orient(b, a.x1, a.z1);
  const c4 = orient(b, a.x2, a.z2);
  return ((c1 > epsilon && c2 < -epsilon) || (c1 < -epsilon && c2 > epsilon))
    && ((c3 > epsilon && c4 < -epsilon) || (c3 < -epsilon && c4 > epsilon));
}

export function endpointOnInterior(a: PlanSegment, b: PlanSegment, epsilon: number): { x: number; z: number } | undefined {
  const candidates = [[a.x1, a.z1], [a.x2, a.z2], [b.x1, b.z1], [b.x2, b.z2]] as const;
  for (const [x, z] of candidates) {
    const onA = pointOnSegment(x, z, a, epsilon);
    const onB = pointOnSegment(x, z, b, epsilon);
    const endpointA = Math.min(Math.hypot(x - a.x1, z - a.z1), Math.hypot(x - a.x2, z - a.z2)) <= epsilon;
    const endpointB = Math.min(Math.hypot(x - b.x1, z - b.z1), Math.hypot(x - b.x2, z - b.z2)) <= epsilon;
    if (onA && onB && endpointA !== endpointB) return { x, z };
  }
  return undefined;
}

function junctionAllows(
  junctions: JunctionSpec[],
  a: PlanSegment,
  b: PlanSegment,
  relation: 'cross' | 'tee',
  point?: { x: number; z: number },
): boolean {
  return junctions.some((junction) => {
    if (!junction.walls.includes(a.wallId) || !junction.walls.includes(b.wallId)) return false;
    if (relation === 'cross' && junction.type !== 'cross') return false;
    if (relation === 'tee' && junction.type !== 't' && junction.type !== 'tee') return false;
    if (point && junction.x !== undefined && junction.z !== undefined) return Math.hypot(point.x - junction.x, point.z - junction.z) <= 0.01;
    return true;
  });
}

export function validateWallTopology(segments: PlanSegment[], options: WallTopologyOptions = {}): SpatialIssue[] {
  const endpointTolerance = options.endpointTolerance ?? 0.001;
  const overlapTolerance = options.overlapTolerance ?? 0.010;
  const nearMissTolerance = options.nearMissTolerance ?? 0.010;
  const source = options.source ?? 'config/layout/model-geometry.yaml';
  const issues: SpatialIssue[] = [];

  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    if (segmentLength(a) < endpointTolerance) continue;
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j];
      if (a.wallId === b.wallId || segmentLength(b) < endpointTolerance) continue;
      const sameLine = distancePointToLine(b.x1, b.z1, a) <= endpointTolerance
        && distancePointToLine(b.x2, b.z2, a) <= endpointTolerance;
      if (sameLine) {
        const overlap = collinearOverlapLength(a, b);
        if (overlap > overlapTolerance) {
          const allowed = options.allowedCollinearOverlaps?.find((item) => item.walls.includes(a.wallId) && item.walls.includes(b.wallId));
          if (!allowed || overlap > allowed.max_overlap + overlapTolerance) {
            issues.push({
              level: 'error', code: 'wall_collinear_overlap', entity: `${a.wallId}↔${b.wallId}`, source,
              message: `wall centerlines overlap ${overlap.toFixed(3)}m; duplicate wall geometry is not a legal junction`,
              evidence: { wallA: a.wallId, wallB: b.wallId, overlap_m: overlap, ...(allowed ? { allowed_max_overlap_m: allowed.max_overlap, reason: allowed.reason } : {}) },
            });
          }
        }
        continue;
      }
      const interior = hasInteriorIntersection(a, b, endpointTolerance);
      const tee = endpointOnInterior(a, b, endpointTolerance);
      if (interior || tee) {
        const point = tee ?? { x: (a.x1 + a.x2 + b.x1 + b.x2) / 4, z: (a.z1 + a.z2 + b.z1 + b.z2) / 4 };
        if (!junctionAllows(options.junctions ?? [], a, b, interior ? 'cross' : 'tee', point)) {
          issues.push({
            level: 'error', code: 'wall_intersection_without_junction', entity: `${a.wallId}↔${b.wallId}`, source,
            message: `${interior ? 'wall centerlines cross' : 'T junction is not declared'} at (${point.x.toFixed(3)},${point.z.toFixed(3)})`,
            evidence: { wallA: a.wallId, wallB: b.wallId, x: point.x, z: point.z, relation: interior ? 'cross' : 'tee' },
          });
        }
        continue;
      }
      const sharedEndpoint = hasSharedEndpoint(a, b, endpointTolerance);
      // Tessellated curve chords can run a few millimetres from a tangent
      // straight segment while sharing the curve's true endpoint. They are
      // topology-valid and must not become false near-miss reports.
      const curvedPair = a.kind === 'arc' || b.kind === 'arc';
      if (!sharedEndpoint && !curvedPair && endpointDistance(a, b) <= nearMissTolerance) {
        const distance = endpointDistance(a, b);
        issues.push({
          level: 'warning', code: 'wall_near_miss', entity: `${a.wallId}↔${b.wallId}`, source,
          message: `wall endpoints are ${distance.toFixed(3)}m apart without a shared node`,
          evidence: { wallA: a.wallId, wallB: b.wallId, distance_m: distance },
        });
      }
      const distances = [
        distancePointToSegment(a.x1, a.z1, b), distancePointToSegment(a.x2, a.z2, b),
        distancePointToSegment(b.x1, b.z1, a), distancePointToSegment(b.x2, b.z2, a),
      ];
      const closest = Math.min(...distances);
      if (!sharedEndpoint && !curvedPair && closest <= nearMissTolerance && endpointDistance(a, b) > nearMissTolerance) {
        issues.push({
          level: 'warning', code: 'wall_near_miss', entity: `${a.wallId}↔${b.wallId}`, source,
          message: `wall lines pass within ${closest.toFixed(3)}m without a declared junction`,
          evidence: { wallA: a.wallId, wallB: b.wallId, distance_m: closest },
        });
      }
    }
  }
  return issues;
}

export interface OverlayElementRef {
  id: string;
  type: string;
  wall?: string;
  walls?: string[];
  parts?: Array<{ id?: string; wall?: string; walls?: string[]; wallRefs?: string[] }>;
}

/**
 * 玻璃接缝声明的运行时形状。2026-11-07 issue #98 第三阶段 S3 起它不再是手写配置
 * （原 config/spatial-validation.yaml 的 overlay_replacements 镜像表已删），而是由
 * shared/suppression.ts 的 glassJoinSpecs 从 envelope 对象声明（curtain_run/railing_run
 * 根级或 part 级的 join）机械派生；字段口径不变，deriveRuntimeGlassJoins 照旧消费。
 */
export interface OverlayReplacement {
  wall: string;
  replacement: string;
  kind: string;
  join?: string;
  /** Concrete overlay part selected by this replacement mapping; root means a single-mesh element. */
  part?: string;
  /** Optional concrete structural path id when a part contains multiple paths. */
  path?: string;
  max_overlap?: number;
}

export interface GlassPathSegment extends PlanSegment {
  elementId: string;
  /** Overlay part identity is intentionally retained; duplicate references are physical duplicates. */
  partId?: string;
  refIndex?: number;
  join?: string;
}

export type RuntimeGlassJoinKind = 'continuous' | 'butt' | 'endpoint' | 't' | 'overlap';

/**
 * A runtime closure is bound to two concrete structural path ids.  Element
 * identity alone is deliberately insufficient: a multi-part curtain or
 * railing must still report a real overlap between two distinct paths.
 */
export interface RuntimeGlassJoinSpec {
  elementId: string;
  pathA: string;
  pathB: string;
  join: RuntimeGlassJoinKind;
  max_overlap?: number;
  source?: string;
}

export function glassPathIdentity(path: GlassPathSegment): string {
  if (path.id) return path.id;
  return [
    path.elementId,
    path.partId ?? 'root',
    path.refIndex ?? 0,
    path.wallId,
    path.x1.toFixed(6),
    path.z1.toFixed(6),
    path.x2.toFixed(6),
    path.z2.toFixed(6),
  ].join(':');
}

function replacementMatchesPath(replacement: OverlayReplacement, path: GlassPathSegment): boolean {
  if (replacement.replacement !== path.elementId || replacement.wall !== path.wallId) return false;
  if (replacement.part !== undefined && replacement.part !== (path.partId ?? 'root')) return false;
  if (replacement.path !== undefined && replacement.path !== glassPathIdentity(path)) return false;
  return true;
}

/**
 * Convert wall-level replacement semantics into concrete path-pair joins.
 * The generated specs are still geometry-gated at runtime; this function only
 * supplies the explicit source declaration that may authorize an exact joint.
 */
export function deriveRuntimeGlassJoins(
  paths: GlassPathSegment[],
  replacements: OverlayReplacement[] = [],
): RuntimeGlassJoinSpec[] {
  const joins: RuntimeGlassJoinSpec[] = [];
  for (let i = 0; i < paths.length; i++) {
    const a = paths[i];
    const aMappings = replacements.filter((mapping) => replacementMatchesPath(mapping, a) && mapping.join !== undefined);
    if (aMappings.length === 0) continue;
    for (let j = i + 1; j < paths.length; j++) {
      const b = paths[j];
      if (a.elementId !== b.elementId || glassPathIdentity(a) === glassPathIdentity(b)) continue;
      const bMappings = replacements.filter((mapping) => replacementMatchesPath(mapping, b) && mapping.join !== undefined);
      if (bMappings.length === 0) continue;
      // A pair is authorized only when both concrete path declarations agree
      // on the join semantic. Conflicting wall mappings remain fail-closed.
      const matching = aMappings.find((left) => bMappings.some((right) => right.join === left.join));
      if (!matching || !matching.join || !['continuous', 'butt', 'endpoint', 't', 'overlap'].includes(matching.join)) continue;
      const right = bMappings.find((candidate) => candidate.join === matching.join);
      joins.push({
        elementId: a.elementId,
        pathA: glassPathIdentity(a),
        pathB: glassPathIdentity(b),
        join: matching.join as RuntimeGlassJoinKind,
        ...(matching.max_overlap !== undefined && right?.max_overlap !== undefined
          ? { max_overlap: Math.min(matching.max_overlap, right.max_overlap) }
          : {}),
      });
    }
  }
  return joins;
}

export interface OverlayWallJunctionSpec {
  element: string;
  wall: string;
  type?: 'endpoint' | 't' | 'overlap';
  x?: number;
  z?: number;
  tolerance?: number;
  max_overlap?: number;
  reason?: string;
}

export interface RuntimeSpatialObject {
  id: string;
  type: string;
  room?: string;
  box: Aabb3;
  /** Wall id for a deliberately wall-hosted object; that host is checked separately. */
  hostWallId?: string;
  wallId?: string;
  /** Runtime wall mesh is centered on the authored wall line in SceneBuilder. */
  wallContactPolicy?: 'solid' | 'centerline';
  /** Structural element identity for runtime glass/railing joins. */
  elementId?: string;
  /** Concrete runtime part identity; sibling meshes can share a structural path. */
  partId?: string;
  /** Internal railing bars/handrail are construction pieces, not separate panes. */
  collisionRole?: 'structural' | 'internal';
  /** 顶脸与吊顶完成面共面；仅该对象跳过吊顶接触误报。 */
  ceilingContact?: 'finish';
  pathSegments?: GlassPathSegment[];
  segment?: PlanSegment;
  thickness?: number;
}

export interface RuntimeAuthorityInput {
  furniture: RuntimeSpatialObject[];
  /** Runtime instance ids every placed declaration must have produced. */
  expectedFurnitureIds?: string[];
  /** Structural element ids that must have at least one real runtime mesh. */
  expectedGlassElementIds?: string[];
  glass?: RuntimeSpatialObject[];
  source?: string;
}

export interface RelationshipSpec {
  id: string;
  type: string;
  objects?: string[];
  inner?: string;
  outer?: string;
}

/**
 * Config-level guard against silently reintroducing type-wide exemptions.
 *
 * 2026-10-09：关系声明的权威源从 `config/spatial-validation.yaml` 的 `relationships`
 * 迁到 `config/anti-penetration.yaml` 的 `waivers[]`（由
 * `shared/penetration/registry.ts` 的 `relationshipSpecsFromWaivers` 还原成这里的
 * `RelationshipSpec` 形状）。函数本身留在本文件：它做的是**声明体检**（形状 + 稳定
 * runtime id 绑定），与豁免的执行（穿透层的 waivers）不是同一件事，不随迁移搬走。
 */
export function validateRelationshipSpecs(
  relationships: RelationshipSpec[] = [],
  runtimeIds: string[] = [],
  source = 'config/anti-penetration.yaml',
): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const known = new Set(runtimeIds);
  for (const relationship of relationships) {
    const objects = relationship.objects?.length === 2
      ? relationship.objects
      : relationship.inner && relationship.outer
        ? [relationship.inner, relationship.outer]
        : [];
    if (objects.length !== 2) {
      issues.push({ level: 'error', code: 'relationship_instance_shape_invalid', entity: relationship.id, source, message: `relationship ${relationship.id} must bind exactly two runtime instances`, evidence: { relationship, object_count: objects.length } });
      continue;
    }
    for (const objectId of objects) {
      // 已知 runtime 实例（含声明的稳定 id，如 gbath.vanity，不带 ':'）直接通过；
      // 不带 ':' 又不在实例集里的才是类型名/全局名式的整类豁免。
      if (known.has(objectId)) continue;
      if (!objectId.includes(':')) {
        issues.push({ level: 'error', code: 'relationship_instance_unstable', entity: `${relationship.id}:${objectId}`, source, message: `relationship ${relationship.id} uses a type/global name instead of a stable runtime instance id`, evidence: { relationship: relationship.id, object: objectId } });
      } else if (known.size > 0) {
        issues.push({ level: 'error', code: 'relationship_object_unknown', entity: `${relationship.id}:${objectId}`, source, message: `relationship ${relationship.id} references an unknown runtime instance`, evidence: { relationship: relationship.id, object: objectId } });
      }
    }
  }
  return issues;
}

export interface ShowerNicheValidationInput {
  elements: readonly SceneElement[];
  plumbing: readonly ShowerNichePlumbingPoint[];
  walls: ReadonlyMap<string, PointWall>;
  /** 墙上的贴砖带声明（带宿主 wall id）；F5 用它核对整高砖带北端与包管南面。 */
  tileBands?: readonly (WallTileBand & { wall: string })[];
  source?: string;
}

/** 手持花洒停靠侧（罗盘方向）换成沿墙坐标的符号：+1 = 沿位增大方向，−1 = 减小方向；不沿墙返回 0。 */
function handsetAlongSign(side: WallSide, tangent: PlanPoint): number {
  const compass: Record<WallSide, PlanPoint> = {
    north: { x: 0, z: -1 }, south: { x: 0, z: 1 }, east: { x: 1, z: 0 }, west: { x: -1, z: 0 },
  };
  return compass[side].x * tangent.x + compass[side].z * tangent.z;
}

function spansOverlap(a: readonly [number, number], b: readonly [number, number]): boolean {
  return a[0] < b[1] - EPS && a[1] > b[0] + EPS;
}

/**
 * 跨对象花洒/壁龛/门关系。沿墙位置由 schema + resolver 解算，这里只判组合级净空，
 * 数字全部来自对象声明，不硬编码 z。2026-12-14 客卫砌体柱后分三段：
 * A（全 pipe_box，不依赖 niche）：
 *   - 有 column_width：柱南端 = 门线（|along_start+column_width−doorAlong| ≤ EPS），
 *     房间无多联动门线即 fail-closed；
 *   - 有 shower_mount：目标存在/唯一、同墙同面、preview.mount_standoff == 盒深、
 *     整组花洒（valve ∪ platform ∪ rail ∪ handset）落在柱范围内；手持停侧不沿墙只报一次。
 * B（有 niche 的盒）：
 *   - 升降杆与壁龛整段错开，净距 ≥ 20mm；
 *   - 未挂柱面时开关/手持不得压包管盒（挂柱面已由 A 的包含检查替代）；
 *   - 有置物台：置物台顶 + 0.10m ≤ 壁龛底；无置物台：保留旧开关顶 + 0.28m fallback；
 *   - 开关/置物台整组南端到门线 ≥ 0.07m；壁龛南边到门线 ≥ 0.075m；
 *   - F5 整高砖带北端 = 柱南端（along_start + (column_width ?? width)）。
 */
const VALVE_DOOR_MIN = 0.07;
const PLATFORM_NICHE_MIN = 0.10;
const VALVE_NICHE_FALLBACK = 0.28;

export function validateShowerNicheRelations(input: ShowerNicheValidationInput): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const source = input.source ?? 'config/model/envelope/openings.yaml + config/plumbing.yaml';
  const pipeBoxes = input.elements.filter((element): element is Extract<SceneElement, { type: 'pipe_box' }> => element.type === 'pipe_box');
  if (pipeBoxes.length === 0) return issues;
  // rooms 取全部 pipe_box（不只是带 niche 的盒）：无龛的柱也要查柱—门线。
  const rooms = new Set(pipeBoxes.map((box) => box.room));
  const doorElements = input.elements.filter(
    (element): element is MultiPanelSlidingDoorRunElement => element.type === 'multi_panel_sliding_door_run' && rooms.has(element.room),
  );
  const doors = new Map<string, ReturnType<typeof multiPanelSlidingDoorGeometry>>();
  for (const element of doorElements) {
    if (doors.has(element.room)) {
      issues.push({ level: 'error', code: 'shower_door_line_ambiguous', entity: element.id, source, message: `房间 ${element.room} 有多樘三联动门，无法确定花洒 F4 门线`, evidence: { room: element.room } });
      continue;
    }
    try {
      doors.set(element.room, multiPanelSlidingDoorGeometry(element, input.walls));
    } catch (error) {
      issues.push({ level: 'error', code: 'shower_door_geometry_invalid', entity: element.id, source, message: error instanceof Error ? error.message : String(error), evidence: { room: element.room } });
    }
  }

  // ── A：全 pipe_box 体检（柱—门线 / 挂柱面），不依赖 niche ──────────────
  const mountClaimants = new Map<string, string[]>();
  for (const box of pipeBoxes) {
    if (box.shower_mount) mountClaimants.set(box.shower_mount, [...(mountClaimants.get(box.shower_mount) ?? []), box.id]);
  }
  for (const box of pipeBoxes) {
    if (box.column_width !== undefined) {
      if (box.wall === undefined || box.wall_side === undefined || box.along_start === undefined) {
        issues.push({ level: 'error', code: 'shower_column_anchor_missing', entity: box.id, source, message: '砌体柱 column_width 要求完整 wall/wall_side/along_start（否则柱南端无法解算）', evidence: { box_id: box.id, column_width: box.column_width } });
      } else {
        const door = doors.get(box.room);
        if (!door) {
          issues.push({ level: 'error', code: 'shower_column_door_line_missing', entity: box.id, source, message: `房间 ${box.room} 缺三联动门线，砌体柱无法对齐到门线（column_width 语义 = 砌到门线）`, evidence: { room: box.room } });
        } else {
          let doorAlong: number | undefined;
          try {
            const origin = pipeBoxWallFaceAt(input.walls, box.wall, box.wall_side, 0, `包管 ${box.id}:柱北端`);
            const tangent = pipeBoxWallTangentAt(input.walls, box.wall, 0, `包管 ${box.id}:柱`);
            doorAlong = doorLineAlongOnWall(door, { x: origin.x, z: origin.z }, tangent, `包管 ${box.id}:柱门线`);
          } catch (error) {
            issues.push({ level: 'error', code: 'shower_door_wall_intersection_missing', entity: box.id, source, message: error instanceof Error ? error.message : String(error), evidence: { room: box.room, wall: box.wall } });
          }
          if (doorAlong !== undefined) {
            const columnSouth = box.along_start + box.column_width;
            if (Math.abs(columnSouth - doorAlong) > EPS) {
              issues.push({ level: 'error', code: 'shower_column_door_line_mismatch', entity: box.id, source, message: `砌体柱南端 ${columnSouth.toFixed(4)}m ≠ 门线 ${doorAlong.toFixed(4)}m（柱应砌到门线）`, evidence: { column_south_along: columnSouth, door_along: doorAlong } });
            }
          }
        }
      }
    }

    if (box.shower_mount) {
      const host = input.plumbing.find((point) => point.id === box.shower_mount);
      const claimants = mountClaimants.get(box.shower_mount) ?? [];
      if (claimants.length > 1 && claimants[0] === box.id) {
        issues.push({ level: 'error', code: 'shower_mount_ambiguous', entity: box.shower_mount, source, message: `花洒 ${box.shower_mount} 被多个包管盒声明为安装面：${claimants.join(', ')}`, evidence: { host_id: box.shower_mount, box_ids: claimants } });
      }
      if (!host) {
        issues.push({ level: 'error', code: 'shower_mount_target_missing', entity: box.shower_mount, source, message: `包管 ${box.id}.shower_mount 指向不存在的点位 ${box.shower_mount}`, evidence: { box_id: box.id, host_id: box.shower_mount } });
      } else {
        if (box.wall !== undefined && host.wall !== box.wall) {
          issues.push({ level: 'error', code: 'shower_mount_wall_mismatch', entity: host.id, source, message: `花洒宿主墙 ${host.wall} 与包管墙 ${box.wall} 不一致`, evidence: { host_wall: host.wall, box_wall: box.wall } });
        }
        if (box.wall_side !== undefined && host.wallSide !== box.wall_side) {
          issues.push({ level: 'error', code: 'shower_mount_wall_mismatch', entity: host.id, source, message: `花洒墙侧 ${host.wallSide} 与包管墙侧 ${box.wall_side} 不一致`, evidence: { host_wall_side: host.wallSide, box_wall_side: box.wall_side } });
        }
        if (!host.interface) {
          issues.push({ level: 'error', code: 'shower_mount_preview_missing', entity: host.id, source, message: 'shower_mount 目标缺 interface，无法校验安装面/包络', evidence: { box_id: box.id, host_id: host.id } });
        } else if (!host.interface.preview_geometry) {
          issues.push({ level: 'error', code: 'shower_mount_preview_missing', entity: host.id, source, message: 'shower_mount 目标缺 preview_geometry（mount_standoff），无法校验安装面', evidence: { box_id: box.id, host_id: host.id } });
        } else if (Math.abs(host.interface.preview_geometry.mount_standoff - box.depth) > EPS) {
          issues.push({ level: 'error', code: 'shower_mount_standoff_mismatch', entity: host.id, source, message: `花洒 mount_standoff ${host.interface.preview_geometry.mount_standoff} ≠ 柱深 ${box.depth}`, evidence: { mount_standoff: host.interface.preview_geometry.mount_standoff, box_depth: box.depth } });
        }

        if (host.interface) {
          try {
            const midpoint = resolveShowerColdHotMidpoint(host.id, input.plumbing, input.walls);
            const envelope = showerInterfaceEnvelope(midpoint.along, host.interface);
            const geometry = pipeBoxWallGeometry(box, input.walls);
            if (!geometry) throw new Error(`包管 ${box.id}: 墙锚不完整，无法解算柱范围`);
            const sign = handsetAlongSign(host.interface.handset_side, geometry.tangent);
            const spans: Array<readonly [number, number]> = [[envelope.fixtureNorthAlong, envelope.fixtureSouthAlong]];
            if (Math.abs(sign) < 0.5) {
              issues.push({ level: 'error', code: 'shower_handset_side_not_along_wall', entity: host.id, source, message: `手持停侧 "${host.interface.handset_side}" 不沿宿主墙方向（墙向 (${geometry.tangent.x.toFixed(3)},${geometry.tangent.z.toFixed(3)})）`, evidence: { handset_side: host.interface.handset_side, wall: box.wall } });
            } else {
              const center = envelope.railCenterAlong;
              const reach = host.interface.handset_reach_max;
              spans.push(sign > 0 ? [center, center + reach] : [center - reach, center]);
            }
            const north = Math.min(...spans.map((span) => span[0]));
            const south = Math.max(...spans.map((span) => span[1]));
            if (north < geometry.alongStart - EPS || south > geometry.alongEnd + EPS) {
              issues.push({ level: 'error', code: 'shower_mount_outside_column', entity: host.id, source, message: `花洒整组沿墙包络 [${north.toFixed(4)}, ${south.toFixed(4)}] 越出砌体柱 [${geometry.alongStart.toFixed(4)}, ${geometry.alongEnd.toFixed(4)}]`, evidence: { fixture_along: [north, south], column_along: [geometry.alongStart, geometry.alongEnd] } });
            }
          } catch (error) {
            issues.push({ level: 'error', code: 'shower_interface_invalid', entity: host.id, source, message: error instanceof Error ? error.message : String(error), evidence: { box_id: box.id, host_id: host.id } });
          }
        }
      }
    }
  }

  // ── B：有 niche 的盒，净距与 F5 ─────────────────────────────────────────
  const boxes = pipeBoxes.filter((box) => box.niche !== undefined);
  for (const box of boxes) {
    // rail_center/cold_hot_midpoint 参照边需要花洒 interface 才能解 rail_offset；
    // 先显形 shower_interface_missing，避免几何解算把它变成 shower_niche_geometry_invalid。
    const preRef = [box.niche!.along.north, box.niche!.along.south]
      .find((edge) => edge.edge === 'cold_hot_midpoint' || edge.edge === 'rail_center');
    if (preRef) {
      const preHost = input.plumbing.find((point) => point.id === preRef.host);
      if (!preHost?.interface) {
        issues.push({ level: 'error', code: 'shower_interface_missing', entity: preHost?.id ?? preRef.host, source, message: '花洒点位缺少 interface（valve_max_width/valve_top_max/rail_max_width/handset_side/handset_reach_max），无法解算杆中心/壁龛边', evidence: { box_id: box.id, host_id: preRef.host } });
        continue;
      }
    }
    let niche: ReturnType<typeof pipeBoxNicheGeometry>;
    try {
      niche = pipeBoxNicheGeometry(box, input.plumbing, input.walls, doorElements);
    } catch (error) {
      if (error instanceof NicheDoorLineOffWallError) {
        issues.push({ level: 'error', code: 'shower_door_wall_intersection_missing', entity: box.id, source, message: error.message, evidence: { room: box.room, wall: box.niche!.wall } });
      } else {
        issues.push({ level: 'error', code: 'shower_niche_geometry_invalid', entity: box.id, source, message: error instanceof Error ? error.message : String(error), evidence: { box_id: box.id, width: box.width, column_width: box.column_width } });
      }
      continue;
    }
    const columnWidth = box.column_width ?? box.width;
    const expectedTileNorth = box.along_start! + columnWidth;
    if (input.tileBands === undefined) {
      issues.push({ level: 'error', code: 'shower_tile_band_context_missing', entity: box.id, source, message: '缺墙 finish.tile_bands 上下文，无法执行 F5 整高砖带北端=砌体柱南端检查', evidence: { room: box.room, wall: niche.wallId } });
    } else {
      const fullHeightBands = input.tileBands.filter((band) => band.wall === niche.wallId && band.room === box.room && Math.abs(band.height - box.top) <= EPS);
      if (fullHeightBands.length === 0) {
        issues.push({ level: 'error', code: 'shower_tile_band_missing', entity: box.id, source, message: `房间 ${box.room} 的 ${niche.wallId} 缺整高贴砖带，无法执行 F5`, evidence: { wall: niche.wallId, top: box.top } });
      } else if (fullHeightBands.length > 1) {
        issues.push({ level: 'error', code: 'shower_tile_band_ambiguous', entity: box.id, source, message: `房间 ${box.room} 的 ${niche.wallId} 有多条整高贴砖带，无法确定 F5 检查对象`, evidence: { band_ids: fullHeightBands.map((band) => band.id) } });
      } else {
        const band = fullHeightBands[0];
        const tileNorth = Math.min(...band.along);
        if (Math.abs(tileNorth - expectedTileNorth) > EPS) {
          issues.push({ level: 'error', code: 'shower_tile_band_pipe_box_misaligned', entity: band.id, source, message: `F5 整高砖带北端 ${tileNorth.toFixed(4)}m ≠ 砌体柱 along_start+column_width ${expectedTileNorth.toFixed(4)}m（column_width=${columnWidth.toFixed(3)}m）`, evidence: { band_id: band.id, box_id: box.id, tile_north_along: tileNorth, expected_north_along: expectedTileNorth, column_width: columnWidth } });
        }
      }
    }

    // 花洒关系只对声明了 cold_hot_midpoint / rail_center 参照边的壁龛成立。
    const showerRef = [box.niche!.along.north, box.niche!.along.south].find((edge) => edge.edge === 'cold_hot_midpoint' || edge.edge === 'rail_center');
    const host = showerRef ? input.plumbing.find((point) => point.id === showerRef.host) : undefined;
    let envelope: ShowerInterfaceEnvelope | null = null;
    let hasPlatform = false;
    if (showerRef) {
      if (!host?.interface || niche.midpointAlong === null) {
        issues.push({ level: 'error', code: 'shower_interface_missing', entity: host?.id ?? showerRef.host, source, message: '花洒点位缺少 interface（valve_max_width/valve_top_max/rail_max_width/handset_side/handset_reach_max），无法校验杆区/壁龛/门框净空', evidence: { box_id: box.id, host_id: showerRef.host } });
        continue;
      }
      try {
        envelope = showerInterfaceEnvelope(niche.midpointAlong, host.interface);
      } catch (error) {
        issues.push({ level: 'error', code: 'shower_interface_invalid', entity: host.id, source, message: error instanceof Error ? error.message : String(error), evidence: { box_id: box.id, host_id: host.id } });
        continue;
      }
      const platformWidth = host.interface.platform_width;
      const platformHeight = host.interface.platform_height;
      hasPlatform = platformWidth !== undefined && platformHeight !== undefined;
      if (hasPlatform && platformWidth! < host.interface.valve_max_width - EPS) {
        issues.push({ level: 'error', code: 'shower_platform_narrower_than_valve', entity: host.id, source, message: `置物台宽 ${platformWidth} < 开关宽 ${host.interface.valve_max_width}，会留下开关顶进壁龛的空档`, evidence: { platform_width: platformWidth, valve_max_width: host.interface.valve_max_width } });
      }
      const nicheSpan = [niche.alongNorth, niche.alongSouth] as const;
      const boxSpan = [box.along_start!, expectedTileNorth] as const;
      const mountBox = pipeBoxes.find((candidate) => candidate.shower_mount === host.id);
      const mountedOnThisBox = mountBox?.id === box.id;

      const railGap = Math.max(envelope.railNorthAlong - niche.alongSouth, niche.alongNorth - envelope.railSouthAlong);
      if (railGap < 0.02 - EPS) {
        const northOfRail = niche.alongSouth <= envelope.railNorthAlong;
        issues.push({
          level: 'error', code: 'shower_rail_niche_clearance', entity: host.id, source,
          message: northOfRail
            ? `升降杆北端距壁龛南边 ${(railGap * 1000).toFixed(1)}mm < 20mm`
            : `壁龛北边距升降杆南端 ${(railGap * 1000).toFixed(1)}mm < 20mm`,
          evidence: { niche_south_of_rail: !northOfRail, rail_north_along: envelope.railNorthAlong, rail_south_along: envelope.railSouthAlong, niche_north_along: niche.alongNorth, niche_south_along: niche.alongSouth, gap_m: railGap, required_m: 0.02 },
        });
      }

      const sign = handsetAlongSign(host.interface.handset_side, niche.tangent);
      if (!mountedOnThisBox) {
        const valveBoxGap = Math.max(envelope.valveNorthAlong - boxSpan[1], boxSpan[0] - envelope.valveSouthAlong);
        if (valveBoxGap < -EPS) {
          issues.push({ level: 'error', code: 'shower_valve_pipe_box_clearance', entity: host.id, source, message: `花洒开关包络与包管盒沿墙重叠 ${(-valveBoxGap * 1000).toFixed(1)}mm`, evidence: { valve_north_along: envelope.valveNorthAlong, valve_south_along: envelope.valveSouthAlong, box_along: boxSpan, gap_m: valveBoxGap, required_m: 0 } });
        }
      }

      if (hasPlatform) {
        const platformSpan = [envelope.platformNorthAlong!, envelope.platformSouthAlong!] as const;
        if (spansOverlap(platformSpan, nicheSpan)) {
          const platformTop = host.interface.valve_top_max + host.interface.platform_height!;
          if (platformTop + PLATFORM_NICHE_MIN > niche.bottom + EPS) {
            issues.push({ level: 'error', code: 'shower_platform_niche_vertical_clearance', entity: host.id, source, message: `置物台顶 ${platformTop.toFixed(3)}m + ${PLATFORM_NICHE_MIN}m = ${(platformTop + PLATFORM_NICHE_MIN).toFixed(3)}m，侵入壁龛底 ${niche.bottom.toFixed(3)}m`, evidence: { platform_top: platformTop, required_offset_m: PLATFORM_NICHE_MIN, niche_bottom: niche.bottom } });
          }
        }
      } else if (spansOverlap([envelope.valveNorthAlong, envelope.valveSouthAlong], nicheSpan)) {
        const valveTop = host.interface.valve_top_max;
        if (valveTop + VALVE_NICHE_FALLBACK > niche.bottom + EPS) {
          issues.push({ level: 'error', code: 'shower_valve_niche_vertical_clearance', entity: host.id, source, message: `无置物台 fallback：开关顶面 ${valveTop.toFixed(3)}m + ${VALVE_NICHE_FALLBACK}m = ${(valveTop + VALVE_NICHE_FALLBACK).toFixed(3)}m，侵入壁龛底 ${niche.bottom.toFixed(3)}m`, evidence: { valve_top_max: valveTop, required_offset_m: VALVE_NICHE_FALLBACK, niche_bottom: niche.bottom } });
        }
      }

      if (Math.abs(sign) < 0.5) {
        // A 已对声明了 shower_mount 的宿主报过；这里只补未声明挂载的情况，避免重复。
        if (!mountBox) {
          issues.push({ level: 'error', code: 'shower_handset_side_not_along_wall', entity: host.id, source, message: `手持停侧 "${host.interface.handset_side}" 不沿宿主墙方向（墙向 (${niche.tangent.x.toFixed(3)},${niche.tangent.z.toFixed(3)})）`, evidence: { handset_side: host.interface.handset_side, wall: niche.wallId } });
        }
      } else {
        const center = envelope.railCenterAlong;
        const reach = host.interface.handset_reach_max;
        const handset: readonly [number, number] = sign > 0 ? [center, center + reach] : [center - reach, center];
        if (!mountedOnThisBox && spansOverlap(handset, boxSpan)) {
          issues.push({ level: 'error', code: 'shower_handset_pipe_box_clearance', entity: host.id, source, message: `手持花洒停靠包络（自杆中心向${sign > 0 ? '沿位增大' : '沿位减小'}侧 ${reach.toFixed(3)}m）压到包管盒`, evidence: { handset_along: handset, box_along: boxSpan, handset_side: host.interface.handset_side } });
        }
        if (spansOverlap(handset, nicheSpan)) {
          issues.push({ level: 'error', code: 'shower_handset_niche_clearance', entity: host.id, source, message: `手持花洒停靠包络（自杆中心向${sign > 0 ? '沿位增大' : '沿位减小'}侧 ${reach.toFixed(3)}m）压到壁龛`, evidence: { handset_along: handset, niche_along: nicheSpan, handset_side: host.interface.handset_side } });
        }
      }
    }

    const door = doors.get(box.room);
    if (!door) {
      issues.push({ level: 'error', code: 'shower_door_line_missing', entity: box.id, source, message: `房间 ${box.room} 缺三联动门线，无法校验花洒开关南端到门线的净距与壁龛门框预留`, evidence: { room: box.room } });
      continue;
    }
    let doorAlong: number;
    try {
      doorAlong = doorLineAlongOnWall(door, niche.wallOrigin, niche.tangent, `包管 ${box.id}:niche`);
    } catch (error) {
      issues.push({ level: 'error', code: 'shower_door_wall_intersection_missing', entity: box.id, source, message: error instanceof Error ? error.message : String(error), evidence: { room: box.room, wall: niche.wallId } });
      continue;
    }
    if (envelope) {
      const fixtureSouth = hasPlatform
        ? Math.max(envelope.valveSouthAlong, envelope.platformSouthAlong!)
        : envelope.valveSouthAlong;
      const valveDoorGap = doorAlong - fixtureSouth;
      if (valveDoorGap < VALVE_DOOR_MIN - EPS) {
        issues.push({ level: 'error', code: 'shower_valve_door_clearance', entity: host!.id, source, message: `开关/置物台南端距门线 ${(valveDoorGap * 1000).toFixed(1)}mm < 70mm`, evidence: { fixture_south_along: fixtureSouth, door_along: doorAlong, gap_m: valveDoorGap, required_m: VALVE_DOOR_MIN } });
      }
    }
    const nicheDoorGap = doorAlong - niche.alongSouth;
    if (nicheDoorGap < 0.075 - EPS) {
      issues.push({ level: 'error', code: 'shower_niche_door_reserve', entity: box.id, source, message: `壁龛南边距门线 ${(nicheDoorGap * 1000).toFixed(1)}mm < 75mm（门框立柱墙角预留）`, evidence: { niche_south_along: niche.alongSouth, door_along: doorAlong, gap_m: nicheDoorGap, required_m: 0.075 } });
    }
  }
  return issues;
}

export function sharedEndpointPoint(a: PlanSegment, b: PlanSegment, epsilon: number): { x: number; z: number } | undefined {
  const points = [[a.x1, a.z1], [a.x2, a.z2]] as const;
  const other = [[b.x1, b.z1], [b.x2, b.z2]] as const;
  for (const [x, z] of points) {
    for (const [ox, oz] of other) {
      if (Math.hypot(x - ox, z - oz) <= epsilon) return { x: (x + ox) / 2, z: (z + oz) / 2 };
    }
  }
  return undefined;
}

function pathEndpointOnWallInterior(path: PlanSegment, wall: PlanSegment, epsilon: number): { x: number; z: number } | undefined {
  const candidates = [[path.x1, path.z1], [path.x2, path.z2]] as const;
  for (const [x, z] of candidates) {
    if (!pointOnSegment(x, z, wall, epsilon)) continue;
    const atWallEndpoint = Math.min(
      Math.hypot(x - wall.x1, z - wall.z1),
      Math.hypot(x - wall.x2, z - wall.z2),
    ) <= epsilon;
    if (!atWallEndpoint) return { x, z };
  }
  return undefined;
}

interface GlassWallRelation {
  kind: 'overlap' | 'cross' | 'tee' | 'endpoint' | 'shared_endpoint' | 'none';
  point?: { x: number; z: number };
  overlap?: number;
}

function glassWallRelation(path: GlassPathSegment, wall: PlanSegment, epsilon = 0.001): GlassWallRelation {
  const sameLine = distancePointToLine(wall.x1, wall.z1, path) <= epsilon
    && distancePointToLine(wall.x2, wall.z2, path) <= epsilon;
  const overlap = sameLine ? collinearOverlapLength(path, wall) : 0;
  if (sameLine && overlap > 0.012) return { kind: 'overlap', overlap };
  if (!sameLine && hasInteriorIntersection(path, wall, epsilon)) return { kind: 'cross' };
  if (!sameLine) {
    const pathEndpoint = pathEndpointOnWallInterior(path, wall, epsilon);
    if (pathEndpoint) return { kind: 'endpoint', point: pathEndpoint };
    const tee = endpointOnInterior(path, wall, epsilon);
    if (tee) return { kind: 'tee', point: tee };
  }
  // A path that closes exactly at a wall endpoint is legal only when a
  // matching, coordinate-bound junction is declared.  Treat it as a distinct
  // endpoint relation rather than silently falling through to "none".
  const shared = sharedEndpointPoint(path, wall, epsilon);
  if (shared) return { kind: 'shared_endpoint', point: shared };
  return { kind: 'none', ...(overlap > 0 ? { overlap } : {}) };
}

function overlayJunctionMatches(path: GlassPathSegment, wall: PlanSegment, spec: OverlayWallJunctionSpec | undefined, epsilon = 0.001): boolean {
  if (!spec || spec.element !== path.elementId || spec.wall !== wall.wallId) return false;
  if (spec.type === undefined || !Number.isFinite(spec.x) || !Number.isFinite(spec.z)) return false;
  const relation = glassWallRelation(path, wall, epsilon);
  const tolerance = spec.tolerance ?? 0.01;
  if (relation.point && Math.hypot(relation.point.x - spec.x!, relation.point.z - spec.z!) > tolerance) return false;
  if (relation.kind === 'overlap') {
    return spec.type === 'overlap'
      && spec.max_overlap !== undefined
      && Number.isFinite(spec.max_overlap)
      && relation.overlap! <= spec.max_overlap + tolerance
      && pointOnSegment(spec.x!, spec.z!, path, tolerance)
      && pointOnSegment(spec.x!, spec.z!, wall, tolerance);
  }
  if (relation.kind === 'endpoint') {
    if (spec.type === 't') return pathEndpointOnWallInterior(path, wall, tolerance) !== undefined;
    return spec.type === 'endpoint';
  }
  if (relation.kind === 'shared_endpoint') return spec.type === 'endpoint';
  if (relation.kind === 'tee') return spec.type === 't';
  return false;
}

/** Validate explicit overlay↔wall exceptions before they can suppress a collision. */
export function validateOverlayJunctionSpecs(
  specs: OverlayWallJunctionSpec[] = [],
  paths: GlassPathSegment[],
  walls: PlanSegment[],
  source = 'config/spatial-validation.yaml',
): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  const pathElements = new Set(paths.map((path) => path.elementId));
  const wallIds = new Set(walls.map((wall) => wall.wallId));
  const allowedTypes = new Set(['endpoint', 't', 'overlap']);
  for (const spec of specs) {
    if (!pathElements.has(spec.element)) {
      issues.push({ level: 'error', code: 'overlay_junction_element_unknown', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction references unknown structural element ${spec.element}`, evidence: { element: spec.element, wall: spec.wall } });
      continue;
    }
    if (!wallIds.has(spec.wall)) {
      issues.push({ level: 'error', code: 'overlay_junction_wall_unknown', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction references unknown wall ${spec.wall}`, evidence: { element: spec.element, wall: spec.wall } });
      continue;
    }
    if (!spec.type || !allowedTypes.has(spec.type)) {
      issues.push({ level: 'error', code: 'overlay_junction_type_invalid', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction must declare endpoint, t, or overlap type`, evidence: { element: spec.element, wall: spec.wall, type: spec.type } });
      continue;
    }
    if (!Number.isFinite(spec.x) || !Number.isFinite(spec.z)) {
      issues.push({ level: 'error', code: 'overlay_junction_coordinate_missing', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction must declare finite x/z coordinates`, evidence: { element: spec.element, wall: spec.wall, x: spec.x, z: spec.z } });
      continue;
    }
    if (spec.tolerance !== undefined && (!Number.isFinite(spec.tolerance) || spec.tolerance < 0 || spec.tolerance > 0.5)) {
      issues.push({ level: 'error', code: 'overlay_junction_tolerance_invalid', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction tolerance must be finite and within [0, 0.5]m`, evidence: { element: spec.element, wall: spec.wall, tolerance: spec.tolerance } });
      continue;
    }
    if (spec.type === 'overlap' && (!Number.isFinite(spec.max_overlap) || spec.max_overlap! <= 0)) {
      issues.push({ level: 'error', code: 'overlay_junction_overlap_range_invalid', entity: `${spec.element}↔${spec.wall}`, source, message: `overlap junction must declare a positive max_overlap`, evidence: { element: spec.element, wall: spec.wall, max_overlap: spec.max_overlap } });
      continue;
    }
    const matches = paths.some((path) => path.elementId === spec.element
      && overlayJunctionMatches(path, walls.find((candidate) => candidate.wallId === spec.wall)!, spec));
    if (!matches) {
      issues.push({ level: 'error', code: 'overlay_junction_geometry_mismatch', entity: `${spec.element}↔${spec.wall}`, source, message: `overlay junction declaration does not match the referenced path geometry at its declared coordinate`, evidence: { element: spec.element, wall: spec.wall, type: spec.type, x: spec.x, z: spec.z } });
    }
  }
  return issues;
}

export function validateGlassSegments(segments: GlassPathSegment[], source = 'config/model/envelope/openings.yaml'): SpatialIssue[] {
  const issues: SpatialIssue[] = [];
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j];
      const sameLine = distancePointToLine(b.x1, b.z1, a) <= 0.001 && distancePointToLine(b.x2, b.z2, a) <= 0.001;
      if (sameLine) {
        const overlap = collinearOverlapLength(a, b);
        if (overlap > 0.012) {
          issues.push({ level: 'error', code: 'glass_duplicate_overlap', entity: `${a.elementId}↔${b.elementId}`, source, message: `glass paths overlap ${overlap.toFixed(3)}m`, evidence: { elementA: a.elementId, elementB: b.elementId, wallA: a.wallId, wallB: b.wallId, overlap_m: overlap } });
        }
        continue;
      }
      // A shared endpoint is the normal representation of a declared corner.
      // Crossing an interior point, however, means two physical glass/railing
      // paths occupy the same joint and must be fixed at the source.
      if (hasInteriorIntersection(a, b, 0.001)) {
        issues.push({ level: 'error', code: 'glass_path_intersection', entity: `${a.elementId}↔${b.elementId}`, source, message: `glass paths cross at an undeclared interior intersection`, evidence: { elementA: a.elementId, elementB: b.elementId, wallA: a.wallId, wallB: b.wallId } });
      } else {
        const tee = endpointOnInterior(a, b, 0.001);
        if (tee) {
          issues.push({ level: 'error', code: 'glass_path_t_junction', entity: `${a.elementId}↔${b.elementId}`, source, message: `glass path terminates on the interior of another path`, evidence: { elementA: a.elementId, elementB: b.elementId, wallA: a.wallId, wallB: b.wallId, x: tee.x, z: tee.z } });
        }
      }
    }
  }
  return issues;
}

/**
 * Structural overlay paths must not be drawn over a wall that remains in the
 * scene.  Suppressed wall ids are excluded because their replacement is
 * intentionally coincident with the source centerline.  Endpoint contact is
 * legal; positive overlap, crossing, and a T-junction are not.
 */
export function validateGlassAgainstWalls(
  paths: GlassPathSegment[],
  walls: PlanSegment[],
  suppressedWalls: string[] = [],
  source = 'config/layout/model-geometry.yaml + config/model/envelope/{openings,floor-zones,finish-defaults}.yaml',
  allowedJunctions: OverlayWallJunctionSpec[] = [],
): SpatialIssue[] {
  const suppressed = new Set(suppressedWalls);
  const issues: SpatialIssue[] = [];
  for (const path of paths) {
    for (const wall of walls) {
      if (suppressed.has(wall.wallId)) continue;
      const allowed = allowedJunctions.find((junction) => overlayJunctionMatches(path, wall, junction));
      const relation = glassWallRelation(path, wall);
      if (relation.kind === 'overlap') {
        if (allowed) continue;
        issues.push({ level: 'error', code: 'glass_wall_overlap', entity: `${path.elementId}↔${wall.wallId}`, source, message: `structural glass/railing path overlaps unsuppressed wall ${wall.wallId}`, evidence: { element: path.elementId, wall: wall.wallId, overlap_m: relation.overlap, ...(allowedJunctions.some((junction) => junction.element === path.elementId && junction.wall === wall.wallId) ? { declared_junction_type: allowedJunctions.find((junction) => junction.element === path.elementId && junction.wall === wall.wallId)?.type } : {}) } });
      } else if (relation.kind === 'cross') {
        // A crossing is never accepted by an endpoint/T/overlap declaration;
        // it needs an explicit wall-topology crossing declaration at the
        // source, otherwise a structural path can silently cut through a
        // real wall.
        issues.push({ level: 'error', code: 'glass_wall_intersection', entity: `${path.elementId}↔${wall.wallId}`, source, message: `structural glass/railing path crosses unsuppressed wall ${wall.wallId}`, evidence: { element: path.elementId, wall: wall.wallId } });
      } else if (relation.kind === 'endpoint' || relation.kind === 'tee') {
        if (!allowed) issues.push({ level: 'error', code: 'glass_wall_t_junction', entity: `${path.elementId}↔${wall.wallId}`, source, message: `structural glass/railing path terminates on unsuppressed wall ${wall.wallId}`, evidence: { element: path.elementId, wall: wall.wallId, ...(relation.point ? { x: relation.point.x, z: relation.point.z } : {}) } });
      }
    }
  }
  return issues;
}

/**
 * Pure runtime-authority gate: did the renderer build exactly what the
 * declarations asked for.  Pairwise penetration lives in
 * `shared/penetration/rules.ts` so an authority report never mixes "a declared
 * instance is missing from the runtime" with "two bodies occupy one space".
 */
export function validateRuntimeAuthority(input: RuntimeAuthorityInput): SpatialIssue[] {
  const source = input.source ?? 'runtime-scene';
  const issues: SpatialIssue[] = [];
  const glass = input.glass ?? [];
  const expected = input.expectedFurnitureIds ? new Set(input.expectedFurnitureIds) : undefined;
  if (expected) {
    const runtimeIds = new Set(input.furniture.map((item) => item.id));
    for (const id of expected) {
      if (!runtimeIds.has(id)) issues.push({ level: 'error', code: 'furniture_runtime_missing', entity: id, source, message: `placed furniture ${id} did not produce a runtime mesh`, evidence: { expected_id: id } });
    }
    for (const item of input.furniture) {
      if (!expected.has(item.id)) issues.push({ level: 'error', code: 'furniture_runtime_unknown', entity: item.id, source, message: `runtime furniture ${item.id} has no placed source instance`, evidence: { runtime_id: item.id } });
    }
  }
  if (input.expectedGlassElementIds) {
    const expectedGlass = new Set(input.expectedGlassElementIds);
    const runtimeGlassElements = new Set(glass.map((item) => item.elementId).filter((id): id is string => Boolean(id)));
    for (const elementId of expectedGlass) {
      if (!runtimeGlassElements.has(elementId)) issues.push({ level: 'error', code: 'glass_runtime_missing', entity: elementId, source, message: `structural glass/railing element ${elementId} did not produce a runtime mesh`, evidence: { expected_element: elementId } });
    }
    for (const elementId of runtimeGlassElements) {
      if (!expectedGlass.has(elementId)) issues.push({ level: 'error', code: 'glass_runtime_unknown', entity: elementId, source, message: `runtime glass/railing element ${elementId} has no structural overlay source`, evidence: { runtime_element: elementId } });
    }
  }
  return issues;
}

export function makeSpatialReport(issues: SpatialIssue[]): { issues: SpatialIssue[]; errors: SpatialIssue[]; warnings: SpatialIssue[]; counts: { errors: number; warnings: number; info: number } } {
  const errors = issues.filter((issue) => issue.level === 'error');
  const warnings = issues.filter((issue) => issue.level === 'warning');
  return { issues, errors, warnings, counts: { errors: errors.length, warnings: warnings.length, info: issues.length - errors.length - warnings.length } };
}
