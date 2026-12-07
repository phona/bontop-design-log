/**
 * 成品门引线标注的共用避让实现（DXF 与带尺寸平面图唯一一份）。
 *
 * 规则（2026-12-07 主会话看图验收后裁定）：
 * - 两组图只传自己的字高；字宽估算法、摆放顺序、碰撞判定、外推 / 沿墙平移 / 回推完全共用。
 * - 按洞口 id 升序；先试 outside 外推 0..6 行；仍冲突再试沿墙 ±1..500mm + 外推 0..6 行，
 *   按「沿墙位移 + 外推行数 × 行距」取最小，并列取行偏移小者。
 * - 仍冲突时回推一个先放组 1 行（先放组自己也最多 6 行），当前组从头重试；全局回推最多 3 行。
 * - 第 1 行基准净距永远从墙完成面外 120mm 起算；outside 侧与引线目标点不因避让改变。
 * - boxes[0] 恒为靠墙的一行（净距从它起算）；阅读顺序恒为「成品门」在上、「回填」在下。
 *   标注在墙北侧（朝上堆叠）时靠墙的一行是回填行——出图一律按 texts 同序取字，不要按 boxes 下标猜
 *   （2026-12-07 二次看图：书房门标在墙北侧，成品门一行被排到了下面，与另外四扇门读法相反）。
 */

export interface DoorAnnotationSpec {
  id: string;
  line1: string;
  line2?: string;
  /** ew = 东西向墙（标注沿图纸 y 堆叠）；ns = 南北向墙（标注沿图纸 x 避让）。 */
  axis: 'ew' | 'ns';
  /** 成品门洞中点（图纸 mm）。 */
  mid: { x: number; y: number };
  /** 标注侧墙完成面 / 门头回填长边中点（图纸 mm）。 */
  face: { x: number; y: number };
  /** 门扇不开向的一侧（图纸单位向量）。 */
  outside: { x: number; y: number };
  fontHeight: number;
}

export interface AnnotationBox { minX: number; minY: number; maxX: number; maxY: number }

export interface DoorAnnotationPlacement {
  spec: DoorAnnotationSpec;
  /** outside 外推行数，0..6。 */
  push: number;
  /** 沿墙平移量，-500..500mm；正方向分别对 ew 为 +x、对 ns 为 +y。 */
  shift: number;
  /** boxes[0] 恒为靠墙的一行。 */
  boxes: AnnotationBox[];
  /** 与 boxes 同序的文字；阅读顺序恒为「成品门」在上、「回填」在下。 */
  texts: string[];
  /** 两行合并盒外扩 0.5×字高（每边 0.25×字高）。 */
  expanded: AnnotationBox;
  leader: [number, number, number, number];
  center: { x: number; y: number };
}

export interface DoorAnnotationPeerPush {
  triggerId: string;
  targetId: string;
  rows: number;
}

export interface DoorAnnotationLayoutResult {
  placements: DoorAnnotationPlacement[];
  peerPushes: DoorAnnotationPeerPush[];
  errors: string[];
}

/** 码位 > 0x7F 的字符按 1.0×字高，其余按 0.55×字高。 */
export function doorAnnotationTextWidth(text: string, height: number): number {
  let units = 0;
  for (const char of text) units += (char.codePointAt(0) ?? 0) > 0x7f ? 1 : 0.55;
  return units * height;
}

export function annotationBoxesIntersect(a: AnnotationBox, b: AnnotationBox): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

function makeLayout(spec: DoorAnnotationSpec, push: number, shift: number): DoorAnnotationPlacement {
  const h = spec.fontHeight;
  const lineHeight = 1.6 * h;
  const rowCount = spec.line2 === undefined ? 1 : 2;
  const boxes: AnnotationBox[] = [];
  const texts: string[] = [];
  let centerX: number;
  let baseline1: number;
  if (spec.axis === 'ew') {
    const outsideY = spec.outside.y >= 0 ? 1 : -1;
    centerX = spec.mid.x + shift;
    const nearEdgeY = spec.face.y + outsideY * (120 + push * lineHeight);
    baseline1 = outsideY > 0 ? nearEdgeY : nearEdgeY - h;
    for (let k = 0; k < rowCount; k += 1) {
      const baseline = baseline1 + outsideY * k * lineHeight;
      // 朝上堆叠（墙北侧）时靠墙的一行排在最下面：按阅读顺序换回，成品门永远在上。
      const text = (outsideY > 0 ? rowCount - 1 - k : k) === 0 ? spec.line1 : spec.line2!;
      const width = doorAnnotationTextWidth(text, h);
      boxes.push({ minX: centerX - width / 2, minY: baseline, maxX: centerX + width / 2, maxY: baseline + h });
      texts.push(text);
    }
  } else {
    const outsideX = spec.outside.x >= 0 ? 1 : -1;
    // 两行同轴居中、宽度不等：净距按最宽的一行起算，否则更宽的回填行会贴到墙面上
    // （2026-12-07 二次看图：主卧门回填行离墙完成面只剩 7.5mm）。
    const widest = Math.max(doorAnnotationTextWidth(spec.line1, h), spec.line2 === undefined ? 0 : doorAnnotationTextWidth(spec.line2, h));
    centerX = spec.face.x + outsideX * (120 + widest / 2 + push * lineHeight);
    baseline1 = spec.mid.y - h / 2 + shift;
    for (let k = 0; k < rowCount; k += 1) {
      const baseline = baseline1 - k * lineHeight;
      const text = k === 0 ? spec.line1 : spec.line2!;
      const width = doorAnnotationTextWidth(text, h);
      boxes.push({ minX: centerX - width / 2, minY: baseline, maxX: centerX + width / 2, maxY: baseline + h });
      texts.push(text);
    }
  }
  const union: AnnotationBox = {
    minX: Math.min(...boxes.map((box) => box.minX)),
    minY: Math.min(...boxes.map((box) => box.minY)),
    maxX: Math.max(...boxes.map((box) => box.maxX)),
    maxY: Math.max(...boxes.map((box) => box.maxY)),
  };
  const first = boxes[0]!;
  const start: [number, number] = spec.axis === 'ew'
    ? [(first.minX + first.maxX) / 2, spec.outside.y >= 0 ? first.minY : first.maxY]
    : [spec.outside.x >= 0 ? first.minX : first.maxX, (first.minY + first.maxY) / 2];
  return {
    spec,
    push,
    shift,
    boxes,
    texts,
    expanded: { minX: union.minX - h / 4, minY: union.minY - h / 4, maxX: union.maxX + h / 4, maxY: union.maxY + h / 4 },
    leader: [start[0], start[1], spec.face.x, spec.face.y],
    center: { x: (union.minX + union.maxX) / 2, y: (union.minY + union.maxY) / 2 },
  };
}

function conflicts(candidate: DoorAnnotationPlacement, placed: ReadonlyArray<DoorAnnotationPlacement>): boolean {
  return placed.some((other) => annotationBoxesIntersect(candidate.expanded, other.expanded));
}

function directPlacement(spec: DoorAnnotationSpec, placed: ReadonlyArray<DoorAnnotationPlacement>): DoorAnnotationPlacement | null {
  // 第 1 步：只沿 outside 外推，取第一个无冲突行数。
  for (let push = 0; push <= 6; push += 1) {
    const candidate = makeLayout(spec, push, 0);
    if (!conflicts(candidate, placed)) return candidate;
  }
  // 第 2 步：沿墙两个方向试 1..500mm，行偏移 0..6；总位移小者胜，并列取行偏移小者。
  const lineHeight = 1.6 * spec.fontHeight;
  let best: DoorAnnotationPlacement | null = null;
  for (let push = 0; push <= 6; push += 1) {
    for (let distance = 1; distance <= 500; distance += 1) {
      for (const sign of [-1, 1]) {
        const candidate = makeLayout(spec, push, sign * distance);
        if (conflicts(candidate, placed)) continue;
        if (best === null
          || distance + push * lineHeight < Math.abs(best.shift) + best.push * lineHeight
          || (distance + push * lineHeight === Math.abs(best.shift) + best.push * lineHeight && push < best.push)
          || (distance + push * lineHeight === Math.abs(best.shift) + best.push * lineHeight && push === best.push && distance < Math.abs(best.shift))) {
          best = candidate;
        }
      }
    }
  }
  return best;
}

function placedInternallyConsistent(placed: ReadonlyArray<DoorAnnotationPlacement>): boolean {
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      if (annotationBoxesIntersect(placed[i]!.expanded, placed[j]!.expanded)) return false;
    }
  }
  return true;
}

interface RecursivePlacement {
  placed: DoorAnnotationPlacement[];
  peerPushes: DoorAnnotationPeerPush[];
}

function placeCurrent(
  spec: DoorAnnotationSpec,
  placed: ReadonlyArray<DoorAnnotationPlacement>,
  peerPushBudget: number,
): RecursivePlacement | null {
  const direct = directPlacement(spec, placed);
  if (direct !== null) return { placed: [...placed, direct], peerPushes: [] };
  if (peerPushBudget <= 0) return null;

  // 第 3 步：找出原位与当前组相交的先放组，逐个尝试回推 1 行后让当前组从头重试。
  const base = makeLayout(spec, 0, 0);
  const peers = placed.filter((other) => annotationBoxesIntersect(base.expanded, other.expanded))
    .sort((a, b) => a.spec.id < b.spec.id ? -1 : a.spec.id > b.spec.id ? 1 : 0);
  for (const peer of peers) {
    if (peer.push >= 6) continue;
    const pushed = makeLayout(peer.spec, peer.push + 1, peer.shift);
    const nextPlaced = placed.map((item) => item.spec.id === peer.spec.id ? pushed : item);
    if (!placedInternallyConsistent(nextPlaced)) continue;
    const retry = placeCurrent(spec, nextPlaced, peerPushBudget - 1);
    if (retry === null) continue;
    return {
      placed: retry.placed,
      peerPushes: [{ triggerId: spec.id, targetId: peer.spec.id, rows: 1 }, ...retry.peerPushes],
    };
  }
  return null;
}

/** 两组图共用的最终摆放解算；无解进 errors，绝不相交交付。 */
export function layoutDoorAnnotations(specs: readonly DoorAnnotationSpec[]): DoorAnnotationLayoutResult {
  let placed: DoorAnnotationPlacement[] = [];
  const peerPushes: DoorAnnotationPeerPush[] = [];
  const errors: string[] = [];
  const ordered = [...specs].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const spec of ordered) {
    const usedPeerRows = peerPushes.reduce((sum, event) => sum + event.rows, 0);
    const result = placeCurrent(spec, placed, 3 - usedPeerRows);
    if (result === null) {
      errors.push(`洞口 ${spec.id}: 标注组在外推 6 行、沿墙 ±500mm 与全局回推 3 行内仍无无冲突位置，拒绝交付`);
      placed = [...placed, makeLayout(spec, 0, 0)];
      continue;
    }
    placed = result.placed;
    peerPushes.push(...result.peerPushes);
  }
  if (!placedInternallyConsistent(placed) && errors.length === 0) {
    errors.push('成品门标注组避让失败：最终文字盒仍相交');
  }
  return { placements: placed, peerPushes, errors };
}
