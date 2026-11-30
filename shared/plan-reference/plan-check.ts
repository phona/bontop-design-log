/**
 * 平面对账校验器（2026-11-30 阶段 1b，issue「plan-reanchor」）：拿装修模型回头对
 * `survey/701_plan_reference.yaml`（量房事实）。
 *
 * 两层，分两段输出：
 * - 第一层「参照文件自检」：参照文件自己必须自洽——房间净多边形（`roomClearPolygon`）
 *   对 `clear` 尺寸链（容差 20mm）、房间多边形每条边落在某道墙/玻璃中线上（1mm）、
 *   洞口所在墙存在且落在 span 内。这一层必须全绿。
 * - 第二层「模型对参照」：经 `survey/701_plan_reference_map.yaml` 的 id 对应，比墙中线位置/
 *   厚度/走向范围两端、洞口中点/宽度、房间净宽净深（容差 20mm）。几何重标完成前是红的，
 *   输出即重标工作清单。
 *
 * 本文件只算不打印；`scripts/verify/plan/verify-plan-reference.ts` 负责输出与退出码，
 * `tests/server/plan-reference.test.ts` 直接喂夹具调用。
 *
 * 单位：参照文件是毫米。模型坐标经 `frame.to_model` 换算到参照系后一律以毫米比较。
 */

import { load } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { roomClearPolygon, CORNER_ALLOWANCE, type ClearEdgeInput, type ClearSegmentInput, type ClearHost, type PlanPoint } from './room-clear.js';
import type { VertexLayoutYaml } from '../../shared/types.js';

export const TOLERANCE_MM = 20;
export const EDGE_ON_CENTRELINE_MM = 1;

/** 参照文件里标了「近似」的房间：第二层只出 warning。 */
export const APPROXIMATE_ROOMS = ['entry_garden', 'elevator_shaft', 'north_platform'] as const;

export interface RefLine {
  axis: 'ns' | 'ew';
  centre: number;
  thickness: number;
  span: [number, number];
  note?: string;
  kind?: string;
}

export interface RefOpening {
  wall: string;
  centre: number;
  width: number;
  height: number;
  kind: string;
  note?: string;
}

export interface RefClearDim {
  x?: [number, number];
  z?: [number, number];
  x_south?: [number, number];
  z_south?: number;
  note?: string;
}

/** 参照文件里的多边形顶点是 YAML 的 `[X, Z]` 数组对（js-yaml 解析成 number[]）。 */
export interface PlanReferenceYaml {
  frame: { to_model: { dx: number; dz: number } };
  glass: Record<string, RefLine>;
  walls: Record<string, RefLine>;
  openings: Record<string, RefOpening>;
  rooms: Record<string, { centreline_polygon_mm: [number, number][] }>;
  clear: Record<string, RefClearDim>;
}

/** 规范化后的参照：多边形顶点转成 { x, z }（X→x，Z→z）。参照文件本身不动。 */
export interface PlanReference {
  frame: { to_model: { dx: number; dz: number } };
  glass: Record<string, RefLine>;
  walls: Record<string, RefLine>;
  openings: Record<string, RefOpening>;
  rooms: Record<string, { centreline_polygon_mm: PlanPoint[] }>;
  clear: Record<string, RefClearDim>;
}

/** config/model/envelope/openings.yaml 的 elements：只取有 points 的 run（sliding_door_run 等）。 */
export interface EnvelopeElement {
  id: string;
  type: string;
  points?: PlanPoint[];
}

/**
 * envelope 里算「开敞边」的 element 类型（2026-11-30 复核 finding 9）：只有 sliding_door_run——
 * 它是两间之间的洞口，净多边形在那里不内收。curtain / frosted_privacy / shower_screen /
 * wall_run 也带 points，但它们是窗帘、屏风、半墙，不是开敞边；不按 type 过滤会把它们当成零厚
 * 宿主让房间在那些位置少内收。新类型要显式加进来，不默认放行。
 */
export const ENVELOPE_OPEN_TYPES: ReadonlySet<string> = new Set(['sliding_door_run']);

export interface ReferenceMap {
  walls?: Record<string, string[] | null>;
  glass?: Record<string, string[] | null>;
  openings?: Record<string, string[] | null>;
  rooms?: Record<string, string | null>;
  /**
   * 模型里有、参照里没有对应实体的墙（例：新砌 new_partition、待拆的薄隔墙、非墙的栏杆占位）。
   * 显式登记在这里才豁免「模型墙未被任何映射覆盖」的点名；不登记就报——不许静默。
   */
  model_walls_untracked?: string[];
}

export type IssueLevel = 'error' | 'warning';

export interface PlanIssue {
  level: IssueLevel;
  layer: 'reference' | 'model';
  code: string;
  subject: string;
  message: string;
}

/** 一行差异（墙 / 洞口 / 房间），表格打印用。 */
export interface DiffRow {
  kind: 'wall' | 'glass' | 'opening' | 'room';
  refId: string;
  modelId: string;
  metric: string;
  ref: string;
  model: string;
  delta: string;
  status: 'ok' | 'error' | 'warning';
}

export interface ModelOpeningFact {
  id: string;
  wallId: string;
  /** 洞口中点（模型坐标，米）。 */
  x: number;
  z: number;
  width: number;
}

export interface UnmappedEntry {
  kind: 'wall' | 'glass' | 'opening' | 'room';
  refId: string;
  reason: string;
}

export interface PlanReferenceReport {
  version: 1;
  layer1: { issues: PlanIssue[]; counts: { errors: number; warnings: number } };
  layer2: { issues: PlanIssue[]; rows: DiffRow[]; unmapped: UnmappedEntry[]; pending: string[]; counts: { errors: number; warnings: number } };
  counts: { errors: number; warnings: number };
}

function toRefMm(point: PlanPoint, frame: PlanReference['frame']): PlanPoint {
  return { x: (point.x - frame.to_model.dx) * 1000, z: (point.z - frame.to_model.dz) * 1000 };
}

function fmt(value: number): string {
  return value.toFixed(1);
}

function signed(a: number): string {
  return `${a >= 0 ? '+' : ''}${a.toFixed(1)}`;
}

function countsOf(issues: PlanIssue[]): { errors: number; warnings: number } {
  return { errors: issues.filter((i) => i.level === 'error').length, warnings: issues.filter((i) => i.level === 'warning').length };
}

/**
 * 参照文件的结构校验（2026-11-30 复核 finding 4）：顶层键写错 / 整段缺失 / 条目缺必填字段
 * 一律列为 schema error（第一层 error），**不许 `?? {}` 静默吞掉**。缺失的段用空对象继续跑
 * （其余检查照常出结果），但 schema error 让第一层不可能 0 error。
 */
export function referenceSchemaErrors(raw: unknown): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') return ['参照文件不是对象'];
  const o = raw as Record<string, unknown>;
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);

  if (!o.frame || typeof o.frame !== 'object') errors.push('缺 frame 段（或键名写错）');
  else if (!isNum((o.frame as { to_model?: { dx?: number } }).to_model?.dx) || !isNum((o.frame as { to_model?: { dz?: number } }).to_model?.dz)) errors.push('frame.to_model 缺 dx/dz');

  for (const key of ['glass', 'walls'] as const) {
    const seg = o[key];
    if (seg === undefined) { errors.push(`缺 ${key} 段（或键名写错）`); continue; }
    if (!seg || typeof seg !== 'object' || Array.isArray(seg)) { errors.push(`${key} 段不是对象`); continue; }
    for (const [id, line] of Object.entries(seg as Record<string, unknown>)) {
      const l = line as Record<string, unknown>;
      if (!l || typeof l !== 'object') { errors.push(`${key}.${id} 不是对象`); continue; }
      if (l.axis !== 'ns' && l.axis !== 'ew') errors.push(`${key}.${id} axis 非法：${String(l.axis)}`);
      if (!isNum(l.centre)) errors.push(`${key}.${id} 缺 centre`);
      if (!isNum(l.thickness) || l.thickness <= 0) errors.push(`${key}.${id} thickness 非法：${String(l.thickness)}`);
      if (!isPair(l.span)) errors.push(`${key}.${id} span 非法：${JSON.stringify(l.span)}`);
      if (key === 'walls' && l.kind !== undefined && !['solid', 'demolish', 'new'].includes(String(l.kind))) errors.push(`${key}.${id} kind 非法：${String(l.kind)}`);
    }
  }
  const openings = o.openings;
  if (openings === undefined) errors.push('缺 openings 段（或键名写错）');
  else if (!openings || typeof openings !== 'object') errors.push('openings 段不是对象');
  else for (const [id, op] of Object.entries(openings as Record<string, unknown>)) {
    const a = op as Record<string, unknown>;
    if (!a || typeof a !== 'object') { errors.push(`openings.${id} 不是对象`); continue; }
    if (typeof a.wall !== 'string' || !a.wall) errors.push(`openings.${id} 缺 wall`);
    if (!isNum(a.centre)) errors.push(`openings.${id} 缺 centre`);
    if (!isNum(a.width) || a.width <= 0) errors.push(`openings.${id} width 非法：${String(a.width)}`);
  }
  const rooms = o.rooms;
  if (rooms === undefined) errors.push('缺 rooms 段（或键名写错）');
  else if (!rooms || typeof rooms !== 'object') errors.push('rooms 段不是对象');
  else for (const [id, room] of Object.entries(rooms as Record<string, unknown>)) {
    const poly = (room as { centreline_polygon_mm?: unknown })?.centreline_polygon_mm;
    if (!Array.isArray(poly) || poly.length < 3 || !poly.every((pt) => isPair(pt))) errors.push(`rooms.${id} centreline_polygon_mm 缺或不是 ≥3 个 [x, z] 数对`);
  }
  if (o.clear !== undefined && (!o.clear || typeof o.clear !== 'object')) errors.push('clear 段不是对象');
  return errors;
}

/** 解析结果：规范化的参照 + 结构错误（结构错误由调用方列为第一层 error）。 */
export interface ParsedPlanReference { reference: PlanReference; schemaErrors: string[] }

export function parsePlanReference(text: string): ParsedPlanReference {
  const raw = load(text) as unknown as PlanReferenceYaml;
  const schemaErrors = referenceSchemaErrors(raw);
  const rooms: PlanReference['rooms'] = {};
  for (const [id, room] of Object.entries(raw?.rooms ?? {})) {
    const poly = room.centreline_polygon_mm;
    if (!Array.isArray(poly) || poly.length < 3) continue; // 已在 schemaErrors 里报
    rooms[id] = { centreline_polygon_mm: poly.filter((pt) => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])).map(([x, z]) => ({ x, z })) };
  }
  const reference: PlanReference = {
    frame: raw?.frame ?? { to_model: { dx: NaN, dz: NaN } },
    glass: (raw?.glass ?? {}) as PlanReference['glass'],
    walls: (raw?.walls ?? {}) as PlanReference['walls'],
    openings: (raw?.openings ?? {}) as PlanReference['openings'],
    rooms,
    clear: (raw?.clear ?? {}) as PlanReference['clear'],
  };
  return { reference, schemaErrors };
}

export function parseEnvelopeOpenings(text: string): EnvelopeElement[] {
  const raw = load(text) as { elements?: EnvelopeElement[] } | null;
  return raw?.elements ?? [];
}

export function parseReferenceMap(text: string): ReferenceMap {
  return (load(text) ?? {}) as unknown as ReferenceMap;
}

export function isApproximate(roomId: string): boolean {
  return (APPROXIMATE_ROOMS as readonly string[]).includes(roomId);
}

type RefHost = ClearHost & { centre: number; span: [number, number] };

/** 参照里的玻璃 + 墙合成宿主表（key = id；同名时墙覆盖玻璃）。 */
export function referenceHosts(reference: PlanReference): Map<string, RefHost> {
  const hosts = new Map<string, RefHost>();
  for (const [id, line] of Object.entries(reference.glass ?? {})) {
    hosts.set(id, { id, thickness: line.thickness, line_datum: 'centerline', axis: line.axis, span: line.span, centre: line.centre });
  }
  for (const [id, line] of Object.entries(reference.walls ?? {})) {
    hosts.set(id, { id, thickness: line.thickness, line_datum: 'centerline', axis: line.axis, span: line.span, centre: line.centre });
  }
  return hosts;
}

type AnySegment = { x1: number; z1: number; x2: number; z2: number; kind?: string };

/** 模型墙的直线段（弧段不是墙中线，排除；零长段排除）。 */
function lineSegments(wall: { x1: number; z1: number; x2: number; z2: number; segments?: unknown[] }): AnySegment[] {
  const all: AnySegment[] = wall.segments?.length
    ? wall.segments.map((segment) => segment as AnySegment)
    : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, kind: 'line' }];
  return all.filter((segment) => segment.kind === 'line');
}

function edgeAxis(from: PlanPoint, to: PlanPoint): 'ns' | 'ew' | null {
  if (Math.hypot(to.x - from.x, to.z - from.z) < 1e-9) return null;
  if (Math.abs(to.x - from.x) < 1e-9) return 'ns';
  if (Math.abs(to.z - from.z) < 1e-9) return 'ew';
  return null;
}

/** 边分类结果：每条边的各段（按边方向）+ 诊断信息。 */
export interface EdgeClassification {
  /** 三种都不是的那段（调用方报 error）；没有则不设。 */
  none?: { from: number; to: number; reason: string };
  /** 按边方向的各段（hosted 带 hostId；open / corner 不带）。 */
  segments: ClearSegmentInput[];
}

export interface ClassifyInput {
  /** 本房间多边形。 */
  polygon: PlanPoint[];
  /** 宿主表（墙 + 玻璃）。 */
  hosts: Map<string, RefHost>;
  /** 同一文件里其它房间的多边形（判 open 边用：反向覆盖同一段 = 两间之间没有墙）。 */
  otherPolygons: PlanPoint[][];
}

/** 规范化的有向边：轴向、中线坐标、沿边范围 [lo, hi]、方向符号。 */
interface NormEdge { axis: 'ns' | 'ew'; centre: number; lo: number; hi: number; sign: number }

function normEdge(from: PlanPoint, to: PlanPoint): NormEdge | null {
  const axis = edgeAxis(from, to);
  if (!axis) return null;
  const along = axis === 'ns' ? 'z' : 'x';
  return { axis, centre: axis === 'ns' ? from.x : from.z, lo: Math.min(from[along], to[along]), hi: Math.max(from[along], to[along]), sign: Math.sign(to[along] - from[along]) || 1 };
}

/** 1mm 线性容差下 [a,b] 与 [c,d] 是否有正长度重叠。 */
function overlaps(a: number, b: number, c: number, d: number): boolean {
  return Math.min(b, d) - Math.max(a, c) > EDGE_ON_CENTRELINE_MM;
}

/**
 * 每条边按**段**分类（2026-11-30 验收人裁定：按真实几何，不是放宽）。
 * 把边沿其方向切分，每一段独立判，优先级 **hosted > corner > open > none**：
 * - **hosted**：该段被某道墙/玻璃的中线段覆盖（中线坐标差 ≤1mm，且宿主 span 覆盖该段 >1mm）。
 *   按覆盖该段最长的宿主内收。
 * - **corner**：该段在宿主 span 外、在边端头 `CORNER_ALLOWANCE`（600mm）以内、**且该端头上
 *   相邻的那条边有宿主（或相邻边本身是 corner）**——角部收口：丢弃、不内收，顶点由相邻内收线
 *   求交。即使该段被邻间反向覆盖也按 corner：那是墙的 T 形交接（例：w_gbath_north 端头伸进
 *   w_nw_east 的 50mm），是墙角不是开放边。相邻边是**无宿主的开放边**、没有内收线可交时，
 *   才按 open。
 * - **open**：该段在宿主 span 外，但同一条线上另一个房间多边形的边**反向**覆盖它——两间之间
 *   没有墙的开放边 / 门洞口。不内收。真正的开放边要么长度 >600、要么不在边端头，不会被
 *   corner 抢走（例：走廊/客餐厅 X=7040 的 1412mm、厨房/生活阳台 Z 980..1800 门洞口）。
 * - **none**：span 外 + 无邻间覆盖 + 超过 600mm，三种都不是 → 调用方报 error。
 *
 * 切法：以宿主 span 端点、反向覆盖段端点为切点，把边切成小区间，相邻同状态同宿主的合并成一段。
 * corner 要看相邻边，所以分两遍：第一遍只判 hosted（不依赖邻居），第二遍判 span 外的段。
 */
export function classifyEdges(input: ClassifyInput): EdgeClassification[] {
  const { polygon, hosts, otherPolygons } = input;
  const list = [...hosts.values()];
  const n = polygon.length;

  const norm = (from: PlanPoint, to: PlanPoint) => normEdge(from, to);
  const others = otherPolygons.flatMap((poly) => poly.map((from, i) => norm(from, poly[(i + 1) % poly.length])).filter((e): e is NormEdge => e !== null));
  const own = polygon.map((from, i) => norm(from, polygon[(i + 1) % n]));

  // ── 第一遍：每条边的切点 + 每个小区间的 hosted 判定 ──────────────────────
  type Piece = { kind: 'hosted' | 'open' | 'corner' | 'none'; lo: number; hi: number; hostId?: string; reason?: string; nearEnd: boolean };
  const piecesPerEdge: Piece[][] = [];
  const reversePerEdge: NormEdge[][] = [];
  for (let i = 0; i < n; i += 1) {
    const e = own[i];
    if (!e) { piecesPerEdge.push([{ kind: 'none', lo: 0, hi: 0, nearEnd: false, reason: '斜边（墙中线多边形没有斜边）' }]); reversePerEdge.push([]); continue; }
    const collinear = list.filter((h) => h.axis === e.axis && Math.abs(h.centre - e.centre) <= EDGE_ON_CENTRELINE_MM);
    const reverse = others.filter((r) => r.axis === e.axis && Math.abs(r.centre - e.centre) <= EDGE_ON_CENTRELINE_MM && r.sign === -e.sign && overlaps(e.lo, e.hi, r.lo, r.hi));
    reversePerEdge.push(reverse);
    const cuts = new Set<number>([e.lo, e.hi]);
    for (const h of collinear) for (const v of h.span) if (v > e.lo + 1e-9 && v < e.hi - 1e-9) cuts.add(v);
    for (const r of reverse) for (const v of [r.lo, r.hi]) if (v > e.lo + 1e-9 && v < e.hi - 1e-9) cuts.add(v);
    const sorted = [...cuts].sort((a, b) => a - b);
    const pieces: Piece[] = [];
    for (let k = 0; k < sorted.length - 1; k += 1) {
      const lo = sorted[k], hi = sorted[k + 1];
      if (hi - lo <= 1e-9) continue;
      let best: RefHost | null = null;
      let bestLen = 0;
      for (const h of collinear) {
        const len = Math.min(hi, h.span[1]) - Math.max(lo, h.span[0]);
        if (len > bestLen) { bestLen = len; best = h; }
      }
      // hosted：宿主 span 几乎盖满这一段（留 2mm 给切点浮点）。
      if (best && bestLen > EDGE_ON_CENTRELINE_MM && bestLen >= (hi - lo) - 2 * EDGE_ON_CENTRELINE_MM) {
        pieces.push({ kind: 'hosted', lo, hi, hostId: best.id, nearEnd: false });
        continue;
      }
      pieces.push({ kind: 'none', lo, hi, nearEnd: Math.min(hi - e.lo, e.hi - lo) <= CORNER_ALLOWANCE + 1e-9 });
    }
    piecesPerEdge.push(pieces);
  }

  // 某条边「在端头 end 这一侧」相邻的那条边有没有宿主 / 是不是 corner。
  // 约定：own[e].sign > 0 时边的 lo 端是起点（相邻 = 前一条边 i−1），hi 端是终点（相邻 = 后一条边 i+1）；
  // sign < 0 时反过来。
  const neighbourHasHost = (i: number, end: 'lo' | 'hi'): boolean => {
    const e = own[i];
    const sign = e?.sign ?? 1;
    const atStart = (end === 'lo') === (sign > 0);
    const j = atStart ? (i - 1 + n) % n : (i + 1) % n;
    const pj = piecesPerEdge[j];
    if (!pj || pj.length === 0) return false;
    // 相邻边有宿主 = 它至少有一个 hosted 段；或者它本身就是整条 corner（短边）。
    if (pj.some((p) => p.kind === 'hosted')) return true;
    const je = own[j];
    const len = je ? je.hi - je.lo : Infinity;
    return len <= CORNER_ALLOWANCE + 1e-9;
  };

  // ── 第二遍：span 外的段判 corner / open / none ────────────────────────────
  const out: EdgeClassification[] = [];
  for (let i = 0; i < n; i += 1) {
    const e = own[i];
    const pieces = piecesPerEdge[i];
    if (!e) { out.push({ segments: [], none: { from: 0, to: 0, reason: pieces[0]?.reason ?? '斜边' } }); continue; }
    const reverse = reversePerEdge[i];
    const resolved: Piece[] = pieces.map((p) => {
      if (p.kind === 'hosted') return p;
      // corner：在端头 ≤600 且该端相邻边有宿主（或本身 corner）。
      if (p.nearEnd) {
        const endLo = (p.lo - e.lo) <= CORNER_ALLOWANCE + 1e-9;
        const endHi = (e.hi - p.hi) <= CORNER_ALLOWANCE + 1e-9;
        if ((endLo && neighbourHasHost(i, 'lo')) || (endHi && neighbourHasHost(i, 'hi'))) return { kind: 'corner', lo: p.lo, hi: p.hi, nearEnd: true };
      }
      // open：被邻间反向覆盖。
      if (reverse.some((r) => overlaps(p.lo, p.hi, r.lo, r.hi))) return { kind: 'open', lo: p.lo, hi: p.hi, nearEnd: p.nearEnd };
      if (p.nearEnd) {
        const endLo = (p.lo - e.lo) <= CORNER_ALLOWANCE + 1e-9;
        const endHi = (e.hi - p.hi) <= CORNER_ALLOWANCE + 1e-9;
        return { kind: 'none', lo: p.lo, hi: p.hi, nearEnd: true, reason: `段 ${fmt(p.lo)}..${fmt(p.hi)} 在宿主 span 外、离边端头 ≤${CORNER_ALLOWANCE}mm，但该端相邻边是无宿主的开放边（没有内收线可交）` };
      }
      return { kind: 'none', lo: p.lo, hi: p.hi, nearEnd: false, reason: `段 ${fmt(p.lo)}..${fmt(p.hi)} 在宿主 span 外、无邻间反向覆盖、离边端头超过 ${CORNER_ALLOWANCE}mm` };
    });
    // 相邻同状态（hosted 还要同宿主）合并。
    const merged: Piece[] = [];
    for (const p of resolved) {
      const last = merged[merged.length - 1];
      if (last && last.kind === p.kind && last.hostId === p.hostId && Math.abs(last.hi - p.lo) < 1e-9) { last.hi = p.hi; continue; }
      merged.push({ ...p });
    }
    const ordered = e.sign > 0 ? merged : [...merged].reverse();
    const segments: ClearSegmentInput[] = ordered.filter((p): p is Piece & { kind: 'hosted' | 'open' | 'corner' } => p.kind !== 'none')
      .map((p) => (p.kind === 'hosted' ? { kind: 'hosted', from: p.lo, to: p.hi, hostId: p.hostId as string } : { kind: p.kind, from: p.lo, to: p.hi }));
    const nonePiece = merged.find((p) => p.kind === 'none');
    out.push(nonePiece ? { segments, none: { from: nonePiece.lo, to: nonePiece.hi, reason: nonePiece.reason as string } } : { segments });
  }
  return out;
}

/** 把分类结果转成 roomClearPolygon 的输入（有 'none' 段的边直接抛错，不兜底）。 */
export function toEdgeInputs(classification: EdgeClassification[], roomId: string): ClearEdgeInput[] {
  return classification.map((c, i) => {
    if (c.none) throw new Error(`房间 ${roomId} 第 ${i} 条边有一段不是 hosted / open / corner：${c.none.reason}`);
    return c.segments;
  });
}

/** 切片法用的最小区段长度（mm）：短于它的区段是墙垛 / 转角，不是可量的净宽。 */
export const SLICE_MIN_LENGTH_MM = 500;

/**
 * 尺寸链比对（切片法，2026-11-30 验收人裁定）：
 * - 矩形房间（4 顶点）：照旧比外接净宽 / 净深。
 * - 非矩形（顶点 > 4）：把净多边形沿测量轴切成连续区段，取每个长度 ≥ SLICE_MIN_LENGTH_MM
 *   的区段在该轴上的净宽（x 方向按 z 切片，z 方向按 x 切片），尺寸链的值必须与其中某个
 *   区段的值对上 20mm，否则 error（信息里列出各区段的值和范围）。
 */
export function clearBySlices(polygon: PlanPoint[]): { x: { range: [number, number]; value: number }[]; z: { range: [number, number]; value: number }[] } {
  // 用轴线对齐多边形的顶点坐标做切片边界（区段的起止就是某条横/竖边的位置）。
  const xs = [...new Set(polygon.map((p) => Number(p.x.toFixed(6))))].sort((a, b) => a - b);
  const zs = [...new Set(polygon.map((p) => Number(p.z.toFixed(6))))].sort((a, b) => a - b);
  const x = sliceAxis(polygon, zs, 'x');
  const z = sliceAxis(polygon, xs, 'z');
  void xs; void zs;
  return { x, z };
}

/** 沿 axis 的垂直方向按 bounds 切片，取每段内多边形在该轴上的净宽。 */
function sliceAxis(polygon: PlanPoint[], bounds: number[], axis: 'x' | 'z'): { range: [number, number]; value: number }[] {
  const other = axis === 'x' ? 'z' : 'x';
  // 扫描线：对每个切片取中点，求多边形在该扫描线上的截面区间（可能有多个——L 形在切口处）。
  const out: { range: [number, number]; value: number }[] = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const lo = bounds[i];
    const hi = bounds[i + 1];
    if (hi - lo < 1e-9) continue;
    const mid = (lo + hi) / 2;
    const span = sectionAt(polygon, other, mid);
    if (!span) continue;
    // 在这个切片里，截面区间是否恒定？按切片中点取；切片边界正是多边形顶点，段内恒定。
    out.push({ range: [lo, hi], value: span[1] - span[0] });
  }
  return out;
}

/** 多边形在 other 轴 = value 处的截面区间（取最宽的那个；凹多边形在中点处只有一个连续段）。 */
function sectionAt(polygon: PlanPoint[], other: 'x' | 'z', value: number): [number, number] | null {
  const axis = other === 'x' ? 'z' : 'x';
  const hits: number[] = [];
  const n = polygon.length;
  for (let i = 0; i < n; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const av = a[other];
    const bv = b[other];
    if ((av <= value && bv > value) || (bv <= value && av > value)) {
      const t = (value - av) / (bv - av);
      hits.push(a[axis] + (b[axis] - a[axis]) * t);
    }
  }
  if (hits.length < 2) return null;
  hits.sort((p, q) => p - q);
  // 取最外一对：净多边形是简单多边形，中点切片只有一段。
  return [hits[0], hits[hits.length - 1]];
}

/** 尺寸链口径：x / x_south = 西起、东止的两条线；z = 北起、南止。 */
function clearBands(dim: RefClearDim): { x?: [number, number]; z?: [number, number] } {
  return { x: dim.x ?? dim.x_south, z: dim.z };
}

/**
 * 第一层：参照文件自检。对每个房间分类每条边（hosted / open / corner），算净多边形，
 * 矩形比外接、非矩形比切片，对 `clear` 尺寸链（容差 20mm）；洞口的 wall 必须存在且落在 span 内。
 */
export function checkReferenceSelf(reference: PlanReference, schemaErrors: string[] = []): PlanIssue[] {
  const issues: PlanIssue[] = [];
  // schema 有错时，后面的检查会读到 null / 缺字段的条目（例 thickness 被删成 null，faceDistance
  // 在 null.toFixed 上崩）——崩溃不是 fail-closed，是没交代清楚。schema error 已经让第一层不可能
  // 0 error；后面的检查只对「schema 干净」的条目跑，脏条目在 schema error 里已点名，不重复、不兜底。
  const dirty = new Set<string>();
  for (const m of schemaErrors) {
    const hit = m.match(/^(glass|walls|openings|rooms)\.([^ ]+)/);
    if (hit) dirty.add(`${hit[1]}.${hit[2]}`);
  }
  const wholeMissing = /缺 (glass|walls|openings|rooms) 段/.test(schemaErrors.join('\n'));
  if (wholeMissing) {
    // 整段缺失：房间边分类 / 净尺寸 / 洞口检查都没有足够输入，不跑（schema error 已点名）。
    return issues;
  }
  const skip = (key: 'glass' | 'walls' | 'openings' | 'rooms', id: string): boolean => dirty.has(`${key}.${id}`);
  const hosts = referenceHosts(reference);
  // 脏条目不进宿主表（thickness 为 null 会让 faceDistance 崩）。
  for (const key of ['glass', 'walls'] as const) for (const id of Object.keys(reference[key])) if (skip(key, id)) hosts.delete(id);
  const rooms = Object.entries(reference.rooms ?? {});
  const allPolygons = rooms.map(([, room]) => room.centreline_polygon_mm);

  const hostedAnywhere = new Set<string>();
  for (const [roomId, room] of rooms) {
    if (skip('rooms', roomId)) continue;
    const polygon = room.centreline_polygon_mm;
    const classification = classifyEdges({ polygon, hosts, otherPolygons: allPolygons.filter((p) => p !== polygon) });
    for (const c of classification) for (const sg of c.segments) if (sg.kind === 'hosted') hostedAnywhere.add(sg.hostId);
    let bad = false;
    classification.forEach((c, i) => {
      if (!c.none) return;
      bad = true;
      const from = polygon[i];
      const to = polygon[(i + 1) % polygon.length];
      const axis = edgeAxis(from, to);
      const segLo = axis === 'ns' ? Math.min(from.z, to.z) : Math.min(from.x, to.x);
      const segHi = axis === 'ns' ? Math.max(from.z, to.z) : Math.max(from.x, to.x);
      issues.push({
        level: isApproximate(roomId) ? 'warning' : 'error', layer: 'reference', code: 'room_edge_unclassified', subject: roomId,
        message: `第 ${i} 条边 (${from.x}, ${from.z}) → (${to.x}, ${to.z}) 的 ${axis === 'ns' ? 'Z' : 'X'} 段 ${c.none.from}..${c.none.to}（整条 ${fmt(segLo)}..${fmt(segHi)}）：${c.none.reason}`,
      });
    });
    if (bad) continue;

    let clear: ReturnType<typeof roomClearPolygon>;
    try {
      clear = roomClearPolygon({ roomId, polygon, edges: toEdgeInputs(classification, roomId), hosts });
    } catch (error) {
      issues.push({ level: 'error', layer: 'reference', code: 'room_clear_unresolved', subject: roomId, message: (error as Error).message });
      continue;
    }

    const dim = reference.clear?.[roomId];
    if (!dim) {
      issues.push({ level: 'warning', layer: 'reference', code: 'clear_not_declared', subject: roomId, message: 'clear 段没有本房间；净多边形已算出（宽 ' + fmt(clear.clearWidth) + ' 深 ' + fmt(clear.clearDepth) + '），无尺寸链可比' });
      continue;
    }
    const bands = clearBands(dim);
    const checkDim = (axisLabel: 'x' | 'z', chain: number, band: [number, number]) => {
      // 矩形：外接；非矩形：切片，尺寸链的值必须与某个 ≥ 500mm 的区段对上。
      // 「顶点数」看**净多边形**：中线是矩形但净轮廓有 open 段造成的错台（例：厨房 Z 980..1800
      // 门洞口不内收）时净多边形不是矩形，外接会多算门洞口那 100mm；切片能取到主体段的 3365。
      if (clear.polygon.length <= 4) {
        const value = axisLabel === 'x' ? clear.clearWidth : clear.clearDepth;
        const delta = value - chain;
        if (Math.abs(delta) > TOLERANCE_MM) {
          issues.push({ level: 'error', layer: 'reference', code: `clear_mismatch_${axisLabel}`, subject: roomId, message: `${roomId} ${axisLabel} 方向净宽：算出 ${fmt(value)}，尺寸链 ${fmt(chain)}（${band[0]}..${band[1]}），差 ${signed(delta)}；note：${dim.note ?? '(无)'}` });
        }
        return;
      }
      const slices = clearBySlices(clear.polygon)[axisLabel].filter((s) => s.range[1] - s.range[0] >= SLICE_MIN_LENGTH_MM);
      const hit = slices.find((s) => Math.abs(s.value - chain) <= TOLERANCE_MM);
      if (!hit) {
        const listed = slices.map((s) => `${fmt(s.value)}（${fmt(s.range[0])}..${fmt(s.range[1])}）`).join('、') || '（无 ≥500mm 的区段）';
        issues.push({ level: 'error', layer: 'reference', code: `clear_mismatch_${axisLabel}_slice`, subject: roomId, message: `${roomId} ${axisLabel} 方向切片净宽：尺寸链 ${fmt(chain)}（${band[0]}..${band[1]}），各区段 ${listed}，没有一个在 20mm 内；note：${dim.note ?? '(无)'}` });
      }
    };
    if (bands.x) checkDim('x', bands.x[1] - bands.x[0], bands.x);
    if (bands.z) checkDim('z', bands.z[1] - bands.z[0], bands.z);
    if (dim.z_south !== undefined) {
      const maxZ = Math.max(...clear.polygon.map((p) => p.z));
      const delta = maxZ - dim.z_south;
      if (Math.abs(delta) > TOLERANCE_MM) {
        issues.push({ level: 'error', layer: 'reference', code: 'clear_south_line_mismatch', subject: roomId, message: `${roomId} 南线：净多边形最南 ${fmt(maxZ)}，尺寸链 z_south ${fmt(dim.z_south)}，差 ${signed(delta)}；note：${dim.note ?? '(无)'}` });
      }
    }
  }

  // 反向断言（2026-11-30 复核 finding 5）：每道现有实体墙至少是一个房间边的宿主。不做这条，
  // 不被任何尺寸链经过的墙，其 centre / span / thickness 写错第一层抓不到（它的数值没有任何别的
  // 数能核对）。kind: new 的墙是设计的、图上没有，不在此列；glass 同样要求被某条边 hosted。
  for (const [id, line] of Object.entries({ ...reference.glass ?? {}, ...reference.walls ?? {} })) {
    if (line.kind === 'new') continue;
    if (hostedAnywhere.has(id)) continue;
    // 待拆的内隔墙（demolish）站在房间里面，不构成任何房间的边界，本来就不会是房间边的宿主——
    // 这是事实不是错，但它的数值确实没被任何尺寸链核对过，显形为 warning。solid 墙和玻璃不是
    // 任何边的宿主则是 error：要么多边形画错，要么墙是多余的。
    const demolish = line.kind === 'demolish';
    issues.push({
      level: demolish ? 'warning' : 'error', layer: 'reference', code: 'wall_not_hosted_by_any_room', subject: id,
      message: `墙/玻璃 ${id} 不是任何房间边的宿主：它的 centre / span / thickness 没有别的数能核对${demolish ? '（待拆内隔墙，站在房间里面，预期如此）' : ''}`,
    });
  }

  for (const [id, opening] of Object.entries(reference.openings ?? {})) {
    if (skip('openings', id)) continue;
    const wall = hosts.get(opening.wall);
    if (!wall) {
      issues.push({ level: 'error', layer: 'reference', code: 'opening_wall_missing', subject: id, message: `洞口 ${id} 所在墙 ${opening.wall} 不存在` });
      continue;
    }
    const lo = opening.centre - opening.width / 2;
    const hi = opening.centre + opening.width / 2;
    if (opening.centre < wall.span[0] || opening.centre > wall.span[1] || lo < wall.span[0] || hi > wall.span[1]) {
      issues.push({ level: 'error', layer: 'reference', code: 'opening_out_of_span', subject: id, message: `洞口 ${id} 中点 ${opening.centre}（${lo}..${hi}）超出墙 ${opening.wall} 的 span ${wall.span[0]}..${wall.span[1]}` });
    }
  }
  return issues;
}

/** 模型墙段（参照系 mm）。中线位置 ns 取 X、ew 取 Z。 */
export interface ModelSegment {
  wallId: string;
  axis: 'ns' | 'ew';
  centre: number;
  lo: number;
  hi: number;
  thickness: number;
}

/**
 * 模型侧墙段：经 server/layout-resolver.ts 的 resolveLayout 解析（不另写读 YAML）。
 * suppressed 墙（实体已由围护对象接管）按零厚线计，也列出来——玻璃带就是靠它们对上的。
 */
function modelSegments(layout: ReturnType<typeof resolveLayout>, frame: PlanReference['frame']): ModelSegment[] {
  const out: ModelSegment[] = [];
  for (const wall of layout.walls) {
    const segments = lineSegments(wall);
    for (const segment of segments) {
      if (segment.kind !== 'line') continue;
      const dx = Math.abs(segment.x2 - segment.x1);
      const dz = Math.abs(segment.z2 - segment.z1);
      if (Math.hypot(dx, dz) < 1e-6) continue;
      const axis: 'ns' | 'ew' | null = dx < 1e-6 ? 'ns' : dz < 1e-6 ? 'ew' : null;
      if (!axis) continue;
      const a = toRefMm({ x: segment.x1, z: segment.z1 }, frame);
      const b = toRefMm({ x: segment.x2, z: segment.z2 }, frame);
      // 不兜底：suppressed 墙（实体已由围护对象接管）在阶段 1 的机制里可以不写 thickness = 零厚线，
      // 这是 wall-faces.ts 的合法路径；非 suppressed 墙缺 thickness 由 resolveLayout 在解析层抛错，
      // 走不到这里。所以这里只在 suppressed 且未声明时取 0，其余直接用声明值。
      const thicknessM = wall.thickness ?? (wall.suppressed ? 0 : undefined);
      if (thicknessM === undefined) throw new Error(`模型墙 ${wall.id} 缺 thickness（非 suppressed 墙不该走到这里）`);
      const thickness = thicknessM * 1000;
      out.push({
        wallId: wall.id, axis, thickness,
        centre: axis === 'ns' ? a.x : a.z,
        lo: axis === 'ns' ? Math.min(a.z, b.z) : Math.min(a.x, b.x),
        hi: axis === 'ns' ? Math.max(a.z, b.z) : Math.max(a.x, b.x),
      });
    }
  }
  return out;
}

type Resolved = ReturnType<typeof resolveLayout>;

/**
 * 模型房间的边声明：宿主按几何配到就是 hosted；配不到的边不猜——短边（≤ CORNER_ALLOWANCE 换算成米）
 * 且两端都配到宿主时按 corner，其余留给 roomClearPolygon 抛错（模型侧不做 open 判定：模型房间
 * 边界墙全在 layout.walls 里，没有「两间之间无墙」的开放边声明）。
 */
function modelRoomEdges(room: { points: PlanPoint[]; hostIds: (string | null)[] }): ClearEdgeInput[] {
  // 模型是米；CORNER_ALLOWANCE 是 mm。
  const cornerM = CORNER_ALLOWANCE / 1000;
  return room.hostIds.map((id, i) => {
    const from = room.points[i];
    const to = room.points[(i + 1) % room.points.length];
    const along = Math.abs(to.x - from.x) < 1e-9 ? 'z' : 'x';
    const lo = Math.min(from[along], to[along]);
    const hi = Math.max(from[along], to[along]);
    if (id) return [{ kind: 'hosted', from: lo, to: hi, hostId: id }];
    const short = Math.hypot(to.x - from.x, to.z - from.z) <= cornerM;
    const prev = room.hostIds[(i - 1 + room.hostIds.length) % room.hostIds.length];
    const next = room.hostIds[(i + 1) % room.hostIds.length];
    if (short && prev && next) return [{ kind: 'corner', from: lo, to: hi }];
    throw new Error(`第 ${i} 条边（(${from.x}, ${from.z}) → (${to.x}, ${to.z})）在模型里找不到宿主墙`);
  });
}

function modelRooms(layout: Resolved, envelope: EnvelopeElement[]): Map<string, { points: PlanPoint[]; hostIds: (string | null)[] }> {
  // 房间边界墙由 rooms.boundary + walls 拓扑关系给出：boundary 相邻两顶点若恰是一面墙的
  // from/to（任一方向），该边宿主就是那面墙（resolveLayout 里 wall.bayRooms 同一判据）。
  const all = [...layout.rooms, ...(layout.platforms ?? []), ...(layout.platform ? [layout.platform] : [])];
  const map = new Map<string, { points: PlanPoint[]; hostIds: (string | null)[] }>();
  for (const room of all) {
    // resolveLayout 对轴对齐矩形房间不给 points（只有非矩形才有）；矩形按中心 + 宽深重建，
    // 与 scripts/verify/layout/verify-layout.ts getRoomPolygon 同一做法。
    const points: PlanPoint[] = room.points && room.points.length >= 3
      ? room.points.map((p) => ({ x: p.x, z: p.z }))
      : [
          { x: room.x - room.width / 2, z: room.z - room.depth / 2 },
          { x: room.x + room.width / 2, z: room.z - room.depth / 2 },
          { x: room.x + room.width / 2, z: room.z + room.depth / 2 },
          { x: room.x - room.width / 2, z: room.z + room.depth / 2 },
        ];
    // 有向面积 > 0 的方向（文件头注约定）；resolveLayout 已保证 CCW，这里只是防御。
    const area = points.reduce((a, p, i) => a + p.x * points[(i + 1) % points.length].z - points[(i + 1) % points.length].x * p.z, 0) / 2;
    if (area < 0) points.reverse();
    const hostIds: (string | null)[] = [];
    for (let i = 0; i < points.length; i += 1) {
      const from = points[i];
      const to = points[(i + 1) % points.length];
      const axis = edgeAxis(from, to);
      // 宿主按几何找：模型的直线墙段与本边同轴、共线（≤ 1e-6 m）、且与该边有重叠；取重叠最长的一段。
      // 不靠 boundary 顶点 id——房间的一条边可以横跨多段墙 / 玻璃 / 被 suppress 的墙。
      let best: { id: string; overlap: number } | null = null;
      if (axis) {
        const along = axis === 'ns' ? 'z' : 'x';
        const centre = axis === 'ns' ? from.x : from.z;
        const lo = Math.min(from[along], to[along]);
        const hi = Math.max(from[along], to[along]);
        // envelope 的 run（餐厨推拉门等）：开敞边，没有墙体——作为零厚度宿主参与匹配，
        // 这样房间净多边形在推拉门那一侧不内收（与事实一致：那里是洞口不是墙）。
        for (const run of envelope) {
          if (!ENVELOPE_OPEN_TYPES.has(run.type)) continue;
          const pts = run.points ?? [];
          if (pts.length < 2) continue;
          for (let k = 0; k < pts.length - 1; k += 1) {
            const a = pts[k], b = pts[k + 1];
            const sAxis = edgeAxis(a, b);
            if (sAxis !== axis) continue;
            const sCentre = axis === 'ns' ? a.x : a.z;
            if (Math.abs(sCentre - centre) > 1e-6) continue;
            const sLo = axis === 'ns' ? Math.min(a.z, b.z) : Math.min(a.x, b.x);
            const sHi = axis === 'ns' ? Math.max(a.z, b.z) : Math.max(a.x, b.x);
            const overlap = Math.min(hi, sHi) - Math.max(lo, sLo);
            if (overlap <= 1e-9) continue;
            if (!best || overlap > best.overlap) best = { id: run.id, overlap };
          }
        }
        for (const wall of layout.walls) {
          for (const segment of lineSegments(wall)) {
            const sAxis = edgeAxis({ x: segment.x1, z: segment.z1 }, { x: segment.x2, z: segment.z2 });
            if (sAxis !== axis) continue;
            const sCentre = axis === 'ns' ? segment.x1 : segment.z1;
            if (Math.abs(sCentre - centre) > 1e-6) continue;
            const sLo = axis === 'ns' ? Math.min(segment.z1, segment.z2) : Math.min(segment.x1, segment.x2);
            const sHi = axis === 'ns' ? Math.max(segment.z1, segment.z2) : Math.max(segment.x1, segment.x2);
            const overlap = Math.min(hi, sHi) - Math.max(lo, sLo);
            if (overlap <= 1e-9) continue;
            if (!best || overlap > best.overlap) best = { id: wall.id, overlap };
          }
        }
      }
      const host = best;
      hostIds.push(host?.id ?? null);
    }
    map.set(room.id, { points, hostIds });
  }
  return map;
}

function modelHosts(layout: Resolved, envelope: EnvelopeElement[]): Map<string, ClearHost & { span: [number, number]; centre: number }> {
  // roomClearPolygon 只要 thickness / line_datum / axis；span/centre 不用，填 0 占位。
  const hosts = new Map<string, ClearHost & { span: [number, number]; centre: number }>();
  for (const wall of layout.walls) {
    for (const segment of lineSegments(wall)) {
      const axis = edgeAxis({ x: segment.x1, z: segment.z1 }, { x: segment.x2, z: segment.z2 });
      if (!axis) continue;
      if (!hosts.has(wall.id)) hosts.set(wall.id, { id: wall.id, axis, thickness: wall.thickness, line_datum: wall.line_datum, suppressed: wall.suppressed, span: [0, 0], centre: 0 });
    }
  }
  // envelope run = 开敞边，零厚线（suppressed 标记让 faceDistance 按 thickness 0 处理；给 suppressed:true 即走豁免分支）。
  for (const run of envelope) {
    if (!ENVELOPE_OPEN_TYPES.has(run.type)) continue;
    const pts = run.points ?? [];
    if (pts.length < 2) continue;
    // 轴向逐段看，不只看首末两点（多段 run 首末可能不同向）。roomClearPolygon 只要
    // thickness / line_datum / axis；span/centre 不用，填 0 占位——多段 run 方向不同时按首段登记，
    // 非同向的段在 modelRooms 匹配时会被 edgeAxis 过滤掉。
    for (let k = 0; k < pts.length - 1; k += 1) {
      const axis = edgeAxis(pts[k], pts[k + 1]);
      if (!axis || hosts.has(run.id)) continue;
      hosts.set(run.id, { id: run.id, axis, suppressed: true, line_datum: 'centerline', span: [0, 0], centre: 0 });
    }
  }
  return hosts;
}

function row(
  rows: DiffRow[], issues: PlanIssue[], approximate: boolean,
  partial: Omit<DiffRow, 'status' | 'delta' | 'ref' | 'model'>, refValue: number, modelValue: number,
): void {
  const delta = modelValue - refValue;
  const ok = Math.abs(delta) <= TOLERANCE_MM;
  const status: DiffRow['status'] = ok ? 'ok' : approximate ? 'warning' : 'error';
  rows.push({ ...partial, ref: fmt(refValue), model: fmt(modelValue), delta: signed(delta), status });
  if (!ok) {
    issues.push({
      level: approximate ? 'warning' : 'error', layer: 'model',
      code: `${partial.kind}_${partial.metric}_mismatch`, subject: partial.refId,
      message: `${partial.refId} → ${partial.modelId}：${partial.metric} 参照 ${fmt(refValue)}，模型 ${fmt(modelValue)}，差 ${signed(delta)}`,
    });
  }
}

function mappedIds(map: ReferenceMap, kind: 'walls' | 'glass' | 'openings', refId: string): string[] | null | undefined {
  return map[kind]?.[refId];
}

/**
 * 第二层：模型对参照。按映射比墙（中线位置 / 厚度 / 走向两端）、洞口（中点 / 宽度）、
 * 房间（净宽 / 净深）。映射 null 的列进 unmapped；参照里 kind: new 的只记「模型里还没有」。
 */
function checkModelAgainstReference(reference: PlanReference, map: ReferenceMap, layout: Resolved, envelope: EnvelopeElement[]): {
  issues: PlanIssue[]; rows: DiffRow[]; unmapped: UnmappedEntry[]; pending: string[];
} {
  const issues: PlanIssue[] = [];
  const rows: DiffRow[] = [];
  const unmapped: UnmappedEntry[] = [];
  const pending: string[] = [];
  const segments = modelSegments(layout, reference.frame);

  const lines: { kind: 'wall' | 'glass'; id: string; line: RefLine }[] = [
    ...Object.entries(reference.walls ?? {}).map(([id, line]) => ({ kind: 'wall' as const, id, line })),
    ...Object.entries(reference.glass ?? {}).map(([id, line]) => ({ kind: 'glass' as const, id, line })),
  ];
  for (const { kind, id, line } of lines) {
    if (line.kind === 'new') {
      pending.push(`${kind} ${id}（新砌，note：${line.note ?? ''}）`);
      continue;
    }
    const ids = mappedIds(map, kind === 'wall' ? 'walls' : 'glass', id);
    if (ids === undefined || ids === null || ids.length === 0) {
      unmapped.push({ kind, refId: id, reason: ids === undefined ? '映射文件未登记' : '映射写 null：模型里对不上' });
      continue;
    }
    const mine = segments.filter((s) => ids.includes(s.wallId) && s.axis === line.axis);
    if (mine.length === 0) {
      unmapped.push({ kind, refId: id, reason: `映射到 [${ids.join(', ')}]，但模型里没有轴向 ${line.axis} 的直线段` });
      continue;
    }
    // 模型多段拼的，按段比（任务书）：中线位置、厚度**逐段**比——每一段各出一行，不拿第一段代表全体；
    // 走向范围两端取模型段的整体包络对参照 span。
    const lo = Math.min(...mine.map((s) => s.lo));
    const hi = Math.max(...mine.map((s) => s.hi));
    const modelId = ids.join(', ');
    for (const seg of mine) {
      row(rows, issues, false, { kind, refId: id, modelId: seg.wallId, metric: line.axis === 'ns' ? 'X' : 'Z' }, line.centre, seg.centre);
      row(rows, issues, false, { kind, refId: id, modelId: seg.wallId, metric: 'thickness' }, line.thickness, seg.thickness);
    }
    row(rows, issues, false, { kind, refId: id, modelId, metric: 'span_start' }, line.span[0], lo);
    row(rows, issues, false, { kind, refId: id, modelId, metric: 'span_end' }, line.span[1], hi);
  }

  for (const [id, opening] of Object.entries(reference.openings ?? {})) {
    const wallLine = (reference.walls ?? {})[opening.wall] ?? (reference.glass ?? {})[opening.wall];
    if (wallLine?.kind === 'new' || opening.wall === 'w_mb_door_jamb' || opening.wall === 'w_st_north') {
      pending.push(`洞口 ${id}（在 kind: new 的墙 ${opening.wall} 上，note：${opening.note ?? ''}）`);
      continue;
    }
    const ids = mappedIds(map, 'openings', id);
    if (ids === undefined || ids === null || ids.length === 0) {
      unmapped.push({ kind: 'opening', refId: id, reason: ids === undefined ? '映射文件未登记' : '映射写 null：模型里对不上' });
      continue;
    }
    // 洞口两处找：layout 墙上的 openings（anchor + offset 解出中点）；envelope 的 run（如餐厨推拉门
    // sliding_door_run，只有 points，中点取两端点中点、宽取两端点距）。
    const onWall = layout.walls.flatMap((w) => (w.openings ?? []).map((o) => ({ id: o.id, x: o.x, z: o.z, width: o.width, wallAxis: modelWallAxis(w), modelWallId: w.id }))).find((o) => ids.includes(o.id));
    const run = envelope.find((e) => ids.includes(e.id) && (e.points?.length ?? 0) >= 2);
    const model = onWall
      ?? (run && run.points!.length >= 2
        ? (() => {
            const a = run.points![0];
            const b = run.points![run.points!.length - 1];
            return { id: run.id, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, width: Math.hypot(b.x - a.x, b.z - a.z), wallAxis: edgeAxis(a, b) ?? 'ns' as const, modelWallId: null as string | null };
          })()
        : undefined);
    if (!model) {
      unmapped.push({ kind: 'opening', refId: id, reason: `映射到 [${ids.join(', ')}]，但模型里找不到该洞口` });
      continue;
    }
    const wallLineAxis = wallLine?.axis ?? model.wallAxis;
    // 洞口所在墙（2026-11-30 复核 finding 7）：沿墙中点和宽度对上还不算过——模型洞口挂的那道墙，
    // 必须就是参照洞口所在墙映射到的模型墙。参照墙映射 null（模型里对不上）时洞口不可能 ok：
    // 例 d_ent 参照挂在 Z 3280 的墙上，模型挂在 Z 4125 的墙上，偏 845mm，两行 centre/width 都 ok 是误报。
    const hostMapped = wallLine ? mappedIds(map, wallLine === (reference.walls ?? {})[opening.wall] ? 'walls' : 'glass', opening.wall) : undefined;
    let hostOk = false;
    let hostNote: string;
    if (!wallLine) { hostNote = '参照洞口所在墙不存在'; }
    else if (hostMapped === undefined || hostMapped === null) { hostNote = `所在墙 ${opening.wall} 映射 null / 未登记（模型里对不上）`; }
    else if (model.modelWallId === null) { hostOk = true; hostNote = `envelope run ${model.id}（不在 layout 墙上，所在墙按 run 自身计）`; }
    else if (hostMapped.includes(model.modelWallId)) { hostOk = true; hostNote = `挂在 ${model.modelWallId}`; }
    else { hostNote = `模型挂在 ${model.modelWallId}，参照墙 ${opening.wall} 映射的是 [${hostMapped.join(', ')}]`; }
    const c = toRefMm({ x: model.x, z: model.z }, reference.frame);
    const modelCentre = wallLineAxis === 'ns' ? c.z : c.x;
    row(rows, issues, false, { kind: 'opening', refId: id, modelId: model.id, metric: 'centre' }, opening.centre, modelCentre);
    row(rows, issues, false, { kind: 'opening', refId: id, modelId: model.id, metric: 'width' }, opening.width, model.width * 1000);
    if (!hostOk) {
      rows.push({ kind: 'opening', refId: id, modelId: model.id, metric: 'wall', ref: opening.wall, model: model.modelWallId ?? model.id, delta: '—', status: 'error' });
      issues.push({ level: 'error', layer: 'model', code: 'opening_wall_mismatch', subject: id, message: `洞口 ${id} 所在墙对不上：${hostNote}` });
    }
  }

  const rooms = modelRooms(layout, envelope);
  const hosts = modelHosts(layout, envelope);
  for (const roomId of Object.keys(reference.rooms ?? {})) {
    const ids = map.rooms?.[roomId];
    if (ids === undefined || ids === null || ids === '') {
      unmapped.push({ kind: 'room', refId: roomId, reason: ids === undefined ? '映射文件未登记' : '映射写 null：模型里对不上' });
      continue;
    }
    const room = rooms.get(ids);
    if (!room) {
      unmapped.push({ kind: 'room', refId: roomId, reason: `映射到 ${ids}，但模型里没有该房间的轮廓` });
      continue;
    }
    const dim = reference.clear?.[roomId];
    const approximate = isApproximate(roomId);
    if (!dim) {
      // 映射了但没有尺寸链可比：不许静默跳过，但也**不计模型 error**——参照文件没给尺寸链，
      // 模型无从比对，这不是模型的偏差（与第一层 clear_not_declared 同一口径；2026-11-30 验收人
      // 裁定 balcony 缺尺寸链报 warning 是对的）。
      void approximate;
      issues.push({
        level: 'warning', layer: 'model', code: 'room_clear_chain_missing', subject: roomId,
        message: `${roomId} → ${ids}：参照文件 clear 段没有本房间的尺寸链，模型净多边形无从比对`,
      });
      continue;
    }
    let clear: ReturnType<typeof roomClearPolygon>;
    try {
      clear = roomClearPolygon({ roomId, polygon: room.points, edges: modelRoomEdges(room), hosts });
    } catch (error) {
      issues.push({ level: isApproximate(roomId) ? 'warning' : 'error', layer: 'model', code: 'model_room_clear_unresolved', subject: roomId, message: `${roomId}（模型 ${ids}）：${(error as Error).message}` });
      continue;
    }
    const bands = clearBands(dim);
    // 模型净多边形是米，参照尺寸链是毫米：乘 1000 后再比。
    if (bands.x) row(rows, issues, approximate, { kind: 'room', refId: roomId, modelId: ids, metric: 'clearWidth' }, bands.x[1] - bands.x[0], clear.clearWidth * 1000);
    if (bands.z) row(rows, issues, approximate, { kind: 'room', refId: roomId, modelId: ids, metric: 'clearDepth' }, bands.z[1] - bands.z[0], clear.clearDepth * 1000);
    // 南线（2026-11-30 复核 finding 11）：第一层比了 z_south，第二层也要比——否则模型整体南北挪而净深
    // 碰巧相同时不会被抓到。净多边形最南点换到参照毫米系。
    if (dim.z_south !== undefined) {
      const maxZ = Math.max(...clear.polygon.map((q) => q.z));
      const refZ = (maxZ - reference.frame.to_model.dz) * 1000;
      row(rows, issues, approximate, { kind: 'room', refId: roomId, modelId: ids, metric: 'z_south' }, dim.z_south, refZ);
    }
  }

  // ── 映射文件自校验（2026-11-30 复核 finding 10）──────────────────────────
  // 映射写错不报 = 映射指向不存在的模型 id 时静默「找不到」却不算 error。这里逐条核：
  // (a) 映射 key 必须是参照里存在的 id；(b) 映射 value 里的模型 id 必须真实存在。
  const refWallIds = new Set(Object.keys(reference.walls ?? {}));
  const refGlassIds = new Set(Object.keys(reference.glass ?? {}));
  const refOpeningIds = new Set(Object.keys(reference.openings ?? {}));
  const refRoomIds = new Set(Object.keys(reference.rooms ?? {}));
  const modelWallIds = new Set(segments.map((sg) => sg.wallId));
  const modelOpeningIds = new Set(layout.walls.flatMap((w) => (w.openings ?? []).map((o) => o.id)));
  const modelEnvelopeIds = new Set(envelope.map((e) => e.id));
  const modelRoomIds = new Set(rooms.keys());
  const checkMap = (kind: 'walls' | 'glass' | 'openings' | 'rooms', refIds: Set<string>, modelIds: Set<string>) => {
    for (const [refId, target] of Object.entries(map[kind] ?? {})) {
      if (!refIds.has(refId)) issues.push({ level: 'error', layer: 'model', code: 'map_ref_unknown', subject: refId, message: `映射 ${kind}.${refId} 指向参照里不存在的 id` });
      if (target === null) continue;
      for (const mid of Array.isArray(target) ? target : [target]) {
        if (!modelIds.has(mid)) issues.push({ level: 'error', layer: 'model', code: 'map_model_unknown', subject: refId, message: `映射 ${kind}.${refId} → ${mid}：模型里没有这个 id` });
      }
    }
  };
  checkMap('walls', refWallIds, modelWallIds);
  checkMap('glass', refGlassIds, modelWallIds);
  checkMap('openings', refOpeningIds, new Set([...modelOpeningIds, ...modelEnvelopeIds]));
  checkMap('rooms', refRoomIds, modelRoomIds);

  // ── 模型墙未被任何映射覆盖（2026-11-30 复核 finding 2）────────────────────
  // 第二层按参照→模型的方向比，映射里没出现的模型墙没有任何路径被检查：整面墙挪 1m 零新增 error。
  // 这里反向点名：每道有直线段的模型墙，若不在任何映射 value 里、也没在 model_walls_untracked 显式
  // 登记，报 error。登记是显式的——「模型有、参照没有」的墙（新砌、待拆、栏杆占位）要人写进映射
  // 文件，不许静默。
  const tracked = new Set<string>();
  for (const key of ['walls', 'glass', 'openings'] as const) {
    for (const target of Object.values(map[key] ?? {})) {
      if (target === null) continue;
      for (const mid of Array.isArray(target) ? target : [target]) tracked.add(mid);
    }
  }
  // 挂了被映射洞口的墙，也算被覆盖（洞口所在墙已由 finding 7 的检查点名）。
  for (const w of layout.walls) for (const o of w.openings ?? []) if (tracked.has(o.id)) tracked.add(w.id);
  const untracked = new Set(map.model_walls_untracked ?? []);
  for (const w of layout.walls) {
    if (!modelWallIds.has(w.id) || tracked.has(w.id) || untracked.has(w.id)) continue;
    issues.push({
      level: 'error', layer: 'model', code: 'model_wall_untracked', subject: w.id,
      message: `模型墙 ${w.id} 不在任何映射条目里，也没在映射文件 model_walls_untracked 登记——它挪动了校验器看不见`,
    });
  }

  return { issues, rows, unmapped, pending };
}

function modelWallAxis(wall: { x1: number; z1: number; x2: number; z2: number }): 'ns' | 'ew' {
  return edgeAxis({ x: wall.x1, z: wall.z1 }, { x: wall.x2, z: wall.z2 }) ?? 'ns';
}

/**
 * 主入口。参照文件与映射文件以文本传入（CLI 从磁盘读；测试喂夹具），模型由 layoutYaml 给。
 */
export function runPlanReference(input: {
  referenceText: string;
  mapText: string;
  layoutYaml: VertexLayoutYaml;
  /** config/model/envelope/openings.yaml 原文；可缺省（缺省时 envelope run 类洞口会在第二层显形为找不到）。 */
  envelopeText?: string;
}): PlanReferenceReport {
  const parsed = parsePlanReference(input.referenceText);
  const reference = parsed.reference;
  const map = parseReferenceMap(input.mapText);
  const layout = resolveLayout(input.layoutYaml);
  const envelope = input.envelopeText !== undefined ? parseEnvelopeOpenings(input.envelopeText) : [];
  const layer1Issues: PlanIssue[] = [
    ...parsed.schemaErrors.map((m): PlanIssue => ({ level: 'error', layer: 'reference', code: 'reference_schema', subject: 'survey/701_plan_reference.yaml', message: m })),
    ...checkReferenceSelf(reference, parsed.schemaErrors),
  ];
  // schema 有错时第二层不跑：参照本身结构都不对，拿它比模型没有意义，结果也不可信。这不是兜底——
  // schema error 已让退出码非零且逐条点名；第二层留空是「没有可比的参照」，不是「模型对上了」。
  if (parsed.schemaErrors.length > 0) {
    return {
      version: 1,
      layer1: { issues: layer1Issues, counts: countsOf(layer1Issues) },
      layer2: { issues: [], rows: [], unmapped: [], pending: [], counts: { errors: 0, warnings: 0 } },
      counts: countsOf(layer1Issues),
    };
  }
  const model = checkModelAgainstReference(reference, map, layout, envelope);
  const layer2Issues = [...model.issues, ...model.unmapped.map((u): PlanIssue => ({
    level: 'error', layer: 'model', code: 'unmapped', subject: u.refId, message: `${u.kind} ${u.refId}：${u.reason}`,
  }))];
  return {
    version: 1,
    layer1: { issues: layer1Issues, counts: countsOf(layer1Issues) },
    layer2: { issues: layer2Issues, rows: model.rows, unmapped: model.unmapped, pending: model.pending, counts: countsOf(layer2Issues) },
    counts: { errors: countsOf(layer1Issues).errors + countsOf(layer2Issues).errors, warnings: countsOf(layer1Issues).warnings + countsOf(layer2Issues).warnings },
  };
}
