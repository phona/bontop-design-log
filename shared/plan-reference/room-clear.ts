/**
 * 净多边形派生（2026-11-30 阶段 1b，issue「plan-reanchor」）。
 *
 * 输入是房间的**墙中线多边形**（顶点落在墙/玻璃带上），加上每条边贴的宿主；输出是
 * 完成面以内的净多边形——每条边沿「指向房间内部」的法向内收 `faceDistance(host, side, axis)`，
 * 相邻两条内收后的边线**求交点**得到新顶点。不按顶点缩放：房间不是矩形时顶点缩放
 * 会把斜边、错台边整个挪错。
 *
 * ## 顶点顺序约定
 * 多边形按有向面积（鞋带公式 `Σ(x_i·z_{i+1} − x_{i+1}·z_i) / 2`）**大于 0** 的方向给出
 * （与 `server/layout-resolver.ts` 的 `ensureCCW` 同一个判据；`survey/701_plan_reference.yaml`
 * 的 `centreline_polygon_mm` 就是这个顺序）。此时房间内部在每条有向边的**左侧**，
 * 左法向 = (−dz, dx)：沿 +x 走的边内部在 +z（南），沿 +z 走的边内部在 −x（西）。
 * 传成反向（面积 < 0）时函数把多边形与 `edgeHosts` 同步反转后照常计算——两侧同时翻，
 * 内收方向不变。
 *
 * ## 单位
 * 跟随输入：多边形与宿主 `thickness` 必须同单位（参照文件是毫米，模型是米），返回值同单位。
 *
 * ## 按段分类（2026-11-30 验收人裁定：按真实几何，不是放宽）
 * 分类是按**段**做的，不是整条边一刀切：一条边落在某宿主中线上的部分分三种——
 * - `hosted`：该段在宿主 span 内，按宿主内收 `faceDistance`。
 * - `open`：该段在 span 外，但被另一个房间多边形的边**反向**覆盖——两间之间没有墙的开放边、
 *   门洞口。不内收，内收量 0。**open 的优先级高于「伸出 span」**。
 * - `corner`：该段在 span 外、没人覆盖、且在边端头 `CORNER_ALLOWANCE`（600mm）以内——角部收口。
 *   不内收。
 * 只有「span 外 + 无邻间覆盖 + 超过 600mm」才不是三种之一，由调用方报 error。
 * 一条边可以同时含多个段（例：走廊东边 X=7040：南段在 w_gbath_east 上 hosted，北段被客餐厅
 * 反向覆盖 open）。同一中线上相邻两段内收量不同 → 净轮廓在此错台，本函数**输出错台顶点**
 * （沿原中线回到中线，再沿下一段内收线走），不是按顶点缩放。
 *
 * ## fail-closed
 * 任何一条边三种状态都不是、hosted 边的宿主 id 不在 `hosts` 里、宿主缺 `thickness`、
 * 宿主轴向与边不一致、算不出侧面 → 抛错，错误信息带房间 id 和边序号。不兜底。
 */

import type { WallSide } from '../types.js';
import { faceDistance, type WallFaceInput, type WallAxis } from '../wall-faces.js';

export interface PlanPoint {
  x: number;
  z: number;
}

/** 净多边形的一条边：两端点 + 贴的宿主 + 房间在宿主的哪一侧。 */
/** 角部收口 / 端头伸出的最大长度（mm，与参照文件同单位；模型侧是米时由调用方换算单位后传入）。 */
export const CORNER_ALLOWANCE = 600;

export type ClearEdgeState = 'hosted' | 'open' | 'corner';

/** 一个段：沿边方向从 `from` 到 `to`（沿墙方向的坐标，mm 或 m 跟随输入；`hosted` 必须给 hostId）。 */
export type ClearSegmentInput = { kind: 'hosted'; from: number; to: number; hostId: string } | { kind: 'open'; from: number; to: number } | { kind: 'corner'; from: number; to: number };

/** 一条边的声明：按段给（沿边方向坐标递增，相邻段首尾相接、覆盖整条边）。 */
export type ClearEdgeInput = ClearSegmentInput[];

export interface ClearEdge {
  /** 净多边形顶点序号（与 polygon 同下标）：本边从 polygon[from] 到 polygon[to]。 */
  from: number;
  to: number;
  /** 这条边的各段状态（按沿边方向）。 */
  states: ClearEdgeState[];
  /** hosted 段的宿主（去重）；无 hosted 段为空。 */
  hostIds: string[];
  /** 净多边形在该边上的内收量（≥ 0）；有 open/corner 段时为 0，否则为宿主内收量。 */
  inset: number;
  /** 该边的中线（输入多边形的边）。 */
  centreline: { from: PlanPoint; to: PlanPoint };
}

export interface ClearHost extends WallFaceInput {
  axis: WallAxis;
}

export interface RoomClearInput {
  roomId: string;
  polygon: PlanPoint[];
  /** 与 polygon 同长同下标：polygon[i] → polygon[i+1] 这条边的分段声明（见 ClearEdgeInput）。 */
  edges: ClearEdgeInput[];
  hosts: Map<string, ClearHost>;
}

export interface RoomClearResult {
  polygon: PlanPoint[];
  edges: ClearEdge[];
  /** 净多边形在 x 方向的外接尺寸（L 形房间 = 最大净宽）。 */
  clearWidth: number;
  /** 净多边形在 z 方向的外接尺寸（L 形房间 = 最大净深）。 */
  clearDepth: number;
}

const PARALLEL_EPS = 1e-9;

function signedArea(pts: PlanPoint[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function edgeAxis(from: PlanPoint, to: PlanPoint): WallAxis {
  // 边必须是轴线对齐的（墙中线多边形没有斜边；斜边没有「指向内部」的轴向法向）。
  if (Math.abs(to.x - from.x) < 1e-9) return 'ns';
  if (Math.abs(to.z - from.z) < 1e-9) return 'ew';
  throw new Error(`房间多边形有斜边（不属于墙中线多边形）：(${from.x}, ${from.z}) → (${to.x}, ${to.z})`);
}

/**
 * 两条直线求交：L1 = p1 + t·d1，L2 = p2 + s·d2。平行（含重合）返回 null。
 */
export function intersectLines(p1: PlanPoint, d1: PlanPoint, p2: PlanPoint, d2: PlanPoint): PlanPoint | null {
  const det = d1.x * d2.z - d1.z * d2.x;
  if (Math.abs(det) < PARALLEL_EPS) return null;
  const t = ((p2.x - p1.x) * d2.z - (p2.z - p1.z) * d2.x) / det;
  return { x: p1.x + d1.x * t, z: p1.z + d1.z * t };
}

/**
 * 由房间的墙中线多边形 + 各边对应的墙，算房间完成面以内的净多边形。
 * 顶点顺序约定见文件头注（有向面积 > 0，内部在有向边左侧）。
 */
export function roomClearPolygon(input: RoomClearInput): RoomClearResult {
  const { roomId } = input;
  let polygon = input.polygon.map((p) => ({ x: p.x, z: p.z }));
  let edgesIn: ClearEdgeInput[] = [...input.edges];
  if (polygon.length < 3) throw new Error(`房间 ${roomId} 多边形顶点数 < 3`);
  if (edgesIn.length !== polygon.length) {
    throw new Error(`房间 ${roomId}：edges 长度 ${edgesIn.length} 与多边形顶点数 ${polygon.length} 不等`);
  }
  for (const p of polygon) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) throw new Error(`房间 ${roomId} 多边形含非有限坐标`);
  }
  if (signedArea(polygon) < 0) {
    polygon.reverse();
    // 顶点反转后，新边 i（新 polygon[i] → polygon[i+1]）= 原边 (n−2−i) mod n **反向**：
    // 例 n=4：新边 0 = 原边 2 反向、新边 1 = 原边 1 反向、新边 3 = 原边 0 反向。
    // 所以 edges 先 reverse 再把末位挪到首位；每条边内部的段表也反转（边的走向反了）。
    const rev = [...edgesIn].reverse();
    edgesIn = [rev[rev.length - 1], ...rev.slice(0, rev.length - 1)].map((segs) => [...segs].reverse());
  }

  const n = polygon.length;
  const edges: ClearEdge[] = [];

  type Seg = { kind: ClearEdgeState; from: number; to: number; inset: number; hostId: string | null };
  type Line = { from: PlanPoint; to: PlanPoint; dir: PlanPoint; normal: PlanPoint; lo: number; hi: number; fromAlong: number; sign: number; segs: Seg[] };
  const lines: Line[] = [];

  for (let i = 0; i < n; i += 1) {
    const from = polygon[i];
    const to = polygon[(i + 1) % n];
    const segments = edgesIn[i];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) throw new Error(`房间 ${roomId} 第 ${i} 条边长度为 0`);
    const label = `第 ${i} 条边（(${from.x}, ${from.z}) → (${to.x}, ${to.z})）`;
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new Error(`房间 ${roomId} ${label}没有分段声明（hosted / open / corner）`);
    }
    let axis: WallAxis;
    try {
      axis = edgeAxis(from, to);
    } catch (error) {
      throw new Error(`房间 ${roomId} ${label}${(error as Error).message}`);
    }
    const dir = { x: dx / len, z: dz / len };
    // 左法向 = (−dz, dx)，指向房间内部。房间在 ns 墙的东/西哪一侧看法向 x（>0 为 east），ew 墙看法向 z（>0 为 south）。
    const normal = { x: -dir.z, z: dir.x };
    const roomSide: WallSide = axis === 'ns' ? (normal.x > 0 ? 'east' : 'west') : (normal.z > 0 ? 'south' : 'north');
    // 段坐标沿「边方向」计量：seg.from/to 是沿墙方向的绝对坐标，边的走向由 sign 决定。
    const along = axis === 'ns' ? 'z' : 'x';
    const lo = Math.min(from[along], to[along]);
    const hi = Math.max(from[along], to[along]);
    const sign = Math.sign(to[along] - from[along]) || 1;

    // 分段合法性：按边方向依次首尾相接、覆盖整条边（容差 1e-6）。段坐标按边的走向给。
    let cursor = sign > 0 ? lo : hi;
    for (let k = 0; k < segments.length; k += 1) {
      const seg = segments[k];
      if (!seg || (seg.kind !== 'hosted' && seg.kind !== 'open' && seg.kind !== 'corner')) {
        throw new Error(`房间 ${roomId} ${label}第 ${k} 段不是 hosted / open / corner：${JSON.stringify(seg)}`);
      }
      const segFrom = sign > 0 ? Math.min(seg.from, seg.to) : Math.max(seg.from, seg.to);
      const segTo = sign > 0 ? Math.max(seg.from, seg.to) : Math.min(seg.from, seg.to);
      if (Math.abs(seg.from - seg.to) < 1e-9) throw new Error(`房间 ${roomId} ${label}第 ${k} 段长度为 0`);
      if (Math.abs(segFrom - cursor) > 1e-6) throw new Error(`房间 ${roomId} ${label}第 ${k} 段起点 ${segFrom} 没接上一段（应为 ${cursor}）`);
      if (sign > 0 ? segTo > hi + 1e-6 : segTo < lo - 1e-6) throw new Error(`房间 ${roomId} ${label}第 ${k} 段终点 ${segTo} 超出边端`);
      cursor = segTo;
    }
    if (Math.abs(cursor - (sign > 0 ? hi : lo)) > 1e-6) throw new Error(`房间 ${roomId} ${label}分段没覆盖整条边（止于 ${cursor}）`);

    // 每段内收量：hosted → faceDistance；open / corner → 0。
    const segs: Seg[] = segments.map((seg) => {
      if (seg.kind !== 'hosted') return { kind: seg.kind, from: seg.from, to: seg.to, inset: 0, hostId: null };
      const host = input.hosts.get(seg.hostId);
      if (!host) throw new Error(`房间 ${roomId} ${label}找不到宿主：宿主 ${seg.hostId} 不在 hosts 里`);
      if (host.axis !== axis) throw new Error(`房间 ${roomId} ${label}宿主 ${seg.hostId} 轴向 ${host.axis} 与边轴向 ${axis} 不一致`);
      // 完成面距离的唯一实现 shared/wall-faces.ts：centerline → t/2；face:* → 0 或 t。
      // 宿主缺 thickness / 算不出侧面时 faceDistance 抛错——包一层带上房间 id 与边序号。
      let inset: number;
      try {
        inset = faceDistance(host, roomSide, axis);
      } catch (error) {
        throw new Error(`房间 ${roomId} ${label}（宿主 ${seg.hostId}，房间在 ${roomSide} 侧）算不出完成面距离：${(error as Error).message}`);
      }
      if (!Number.isFinite(inset) || inset < 0) throw new Error(`房间 ${roomId} ${label}（宿主 ${seg.hostId}）内收量非法：${inset}`);
      return { kind: 'hosted', from: seg.from, to: seg.to, inset, hostId: seg.hostId };
    });

    lines.push({ from, to, dir, normal, lo, hi, fromAlong: from[along], sign, segs });
    edges.push({
      from: i, to: (i + 1) % n,
      states: segs.map((g) => g.kind),
      hostIds: [...new Set(segs.filter((g) => g.kind === 'hosted').map((g) => g.hostId as string))],
      inset: segs[0].inset,
      centreline: { from, to },
    });
  }

  /** 沿边方向坐标 s 处、内收 inset 的点：从边起点 from 沿 dir 走 |s − from 的沿向坐标|。 */
  const pointAt = (line: Line, s: number, inset: number): PlanPoint => {
    const d = (s - line.fromAlong) * line.sign;
    return { x: line.from.x + line.dir.x * d + line.normal.x * inset, z: line.from.z + line.dir.z * d + line.normal.z * inset };
  };

  /** 某条边上「按边方向」的第 k 段起点坐标。 */
  const segStart = (line: Line, seg: Seg): number => (line.sign > 0 ? Math.min(seg.from, seg.to) : Math.max(seg.from, seg.to));
  const segEnd = (line: Line, seg: Seg): number => (line.sign > 0 ? Math.max(seg.from, seg.to) : Math.min(seg.from, seg.to));

  /**
   * 每条边压成「真实段序列」：corner 段（边内局部）丢弃；整条都是 corner 的边压成一条零内收的
   * 连线段（它把两侧相邻的内收线连起来——两道平行墙中线错开处的横向错台就是这条线）。
   * 零内收连线段用 kind 'open' 表示（几何上就是：不内收、在原中线上）。
   */
  const realSegs = (line: Line): Seg[] => {
    const real = line.segs.filter((g) => g.kind !== 'corner');
    if (real.length > 0) return real;
    return [{ kind: 'open', from: line.lo, to: line.hi, inset: 0, hostId: null }];
  };
  const realLines: { line: Line; segs: Seg[] }[] = lines.map((line) => ({ line, segs: realSegs(line) }));
  const lastReal = (i: number): { line: Line; seg: Seg } => ({ line: realLines[i].line, seg: realLines[i].segs[realLines[i].segs.length - 1] });
  const firstReal = (i: number): { line: Line; seg: Seg } => ({ line: realLines[i].line, seg: realLines[i].segs[0] });

  /** 两条内收直线（各沿整条直线延长）的交点。 */
  const crossOf = (a: { line: Line; seg: Seg }, b: { line: Line; seg: Seg }): PlanPoint | null =>
    intersectLines(pointAt(a.line, segStart(a.line, a.seg), a.seg.inset), a.line.dir, pointAt(b.line, segStart(b.line, b.seg), b.seg.inset), b.line.dir);

  /**
   * 第 i 条边的起点顶点 = 「前一条边末段内收线」∩「本边首段内收线」（各沿直线延长求交）。
   * 整条 corner 的边已压成零内收连线，照常参与求交——它是净轮廓上真实的一条线。
   */
  const vertexBetween = (i: number): PlanPoint => {
    const prev = lastReal((i - 1 + n) % n);
    const curr = firstReal(i);
    const hit = crossOf(prev, curr);
    if (hit) return hit;
    // 相邻两边共线（一条中线被拆成两条边）：两线平行。内收量相同 → 顶点 = 原顶点内收；
    // 不同 → 这个错台在「边的接缝」上：两条边在同一条中线上首尾相接、内收量不同，和边内
    // 错台同一几何，输出两点（调用方在段界处补）。
    const sameDirection = prev.line.dir.x * curr.line.dir.x + prev.line.dir.z * curr.line.dir.z > 0;
    if (!sameDirection) throw new Error(`房间 ${roomId} 第 ${i} 个顶点处相邻两边折返（平行反向），净多边形退化`);
    return pointAt(curr.line, curr.line.fromAlong, curr.seg.inset);
  };

  // 以「边」为单位顺序走一圈：每条边放一个起点顶点；边内相邻真实段内收量不同 → 错台两点
  // (段界, before.inset) 与 (段界, after.inset)。corner 段不输出顶点：它被丢弃，角部顶点由两侧
  // 内收线求交得到；整条 corner 的边是零内收连线，照常参与。
  const out: PlanPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const { line, segs } = realLines[i];
    const start = vertexBetween(i);
    out.push(start);
    // 边间接缝错台：本边起点与前一边末段共线、内收量不同 → 前一边末段的内收点 + 本边首段的内收点。
    const prev = lastReal((i - 1 + n) % n);
    const collinearWithPrev = Math.abs(prev.line.dir.x * line.dir.x + prev.line.dir.z * line.dir.z) > 1 - 1e-9
      && Math.abs(prev.seg.inset - segs[0].inset) > 1e-9;
    if (collinearWithPrev) {
      out[out.length - 1] = pointAt(prev.line, segEnd(prev.line, prev.seg), prev.seg.inset);
      out.push(pointAt(line, line.fromAlong, segs[0].inset));
    }
    for (let k = 1; k < segs.length; k += 1) {
      const before = segs[k - 1];
      const after = segs[k];
      if (Math.abs(before.inset - after.inset) <= 1e-9) continue;
      const boundary = segStart(line, after); // = segEnd(line, before)
      out.push(pointAt(line, boundary, before.inset));
      out.push(pointAt(line, boundary, after.inset));
    }
  }

  const xs = out.map((p) => p.x);
  const zs = out.map((p) => p.z);
  return {
    polygon: out,
    edges,
    clearWidth: Math.max(...xs) - Math.min(...xs),
    clearDepth: Math.max(...zs) - Math.min(...zs),
  };
}
