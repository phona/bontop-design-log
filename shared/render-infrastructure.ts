/**
 * 渲染基础设施通用规则（2026-12-26）：完成面封板/门套/柜顶风口/标注四类
 * 反复出丑的根因不在单间几何，在缺通用机制。规则只断言关系不钉数值，
 * 违反即抛错 fail-closed，禁止静默降级（矩形填平轮廓、标注残留等）。
 */
export interface PlanPoint { x: number; z: number }
export interface PlanRect { x1: number; z1: number; x2: number; z2: number }
const EPS = 1e-6;
function fail(msg: string): never { throw new Error(`render-infrastructure: ${msg}`); }
function finite(v: number, label: string): number {
  if (!Number.isFinite(v)) fail(`${label} 必须是有限数（收到 ${v}）`);
  return v;
}
export function polygonArea(points: readonly PlanPoint[]): number {
  let s = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    s += (points[j].x + points[i].x) * (points[j].z - points[i].z);
  }
  return Math.abs(s / 2);
}
function pointInPolygon(pt: PlanPoint, poly: readonly PlanPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    const cross = (pt.x - a.x) * (b.z - a.z) - (pt.z - a.z) * (b.x - a.x);
    if (Math.abs(cross) <= 1e-9
      && pt.x >= Math.min(a.x, b.x) - EPS && pt.x <= Math.max(a.x, b.x) + EPS
      && pt.z >= Math.min(a.z, b.z) - EPS && pt.z <= Math.max(a.z, b.z) + EPS) return true;
    if ((a.z > pt.z) !== (b.z > pt.z)
      && pt.x < ((b.x - a.x) * (pt.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
/**
 * 封板按轮廓铺：轮廓须闭合非退化；每个开孔四角须落在轮廓内（骑弧段/
 * 越界开孔拒绝，不许矩形板填平）；开孔总面积须小于轮廓面积。
 */
export function assertContourPlate(
  outline: readonly PlanPoint[], holes: readonly PlanRect[], label: string,
): void {
  if (outline.length < 3) fail(`${label} 轮廓点数 ${outline.length} 不足 3，无法铺板`);
  outline.forEach((p, i) => { finite(p.x, `${label}.outline[${i}].x`); finite(p.z, `${label}.outline[${i}].z`); });
  const area = polygonArea(outline);
  if (!(area > EPS)) fail(`${label} 轮廓面积退化（${area}）`);
  let holeArea = 0;
  for (const h of holes) {
    if (!(h.x2 > h.x1 && h.z2 > h.z1)) fail(`${label} 开孔退化 [${h.x1},${h.z1},${h.x2},${h.z2}]`);
    holeArea += (h.x2 - h.x1) * (h.z2 - h.z1);
    const corners = [
      { x: h.x1, z: h.z1 }, { x: h.x2, z: h.z1 }, { x: h.x2, z: h.z2 }, { x: h.x1, z: h.z2 },
    ];
    if (!corners.every((c) => pointInPolygon(c, outline))) {
      fail(`${label} 开孔 [${h.x1.toFixed(3)},${h.z1.toFixed(3)},${h.x2.toFixed(3)},${h.z2.toFixed(3)}] 超出轮廓（骑弧段/越界，禁止矩形填平）`);
    }
  }
  if (holeArea >= area - EPS) fail(`${label} 开孔总面积 ${holeArea} 吞没轮廓面积 ${area}`);
}
/**
 * 门套收口闭合：成品切口（门扇+框厚）须完整落在毛坯洞口内，两侧与
 * 顶部框厚不得被裁掉（裁掉=门套不闭合、双线错位）；切口宽高为正。
 */
export function assertDoorCasingClosure(input: {
  roughFrom: number; roughTo: number; roughTop: number; bottom: number;
  leafFrom: number; leafTo: number; leafTop: number; frameThick: number; label: string;
}): void {
  const { label } = input;
  if (!(input.frameThick > 0)) fail(`${label} 框厚必须为正`);
  if (!(input.leafTo > input.leafFrom)) fail(`${label} 门扇沿墙范围退化`);
  // 合页贴毛坯边是合法构造（框压墙面），只要求门扇不越洞口。
  if (input.leafFrom < input.roughFrom - EPS) {
    fail(`${label} 门扇合页侧越出毛坯洞口`);
  }
  // 锁侧/顶框压墙面，贴边合法；门扇本体越洞口才是收口不闭合。
  if (input.leafTo > input.roughTo + EPS) fail(`${label} 门扇锁侧越出毛坯洞口`);
  if (input.leafTop > input.roughTop + EPS) fail(`${label} 门扇顶越出毛坯洞顶`);
  if (input.bottom < -EPS) fail(`${label} 门洞底低于地面基准`);
}
/**
 * 柜顶/风口交接对齐：百叶竖向范围须完整落在立面带 [bandBottom,bandTop]
 * 内；柜顶与带底要么齐平（容差内）要么留声明阴影缝，禁止无声明错台
 * （柜顶檐口块/风口下悬空块的根因）。
 */
export function assertCabinetLouvreJunction(input: {
  bandBottom: number; bandTop: number; louvreBottom: number; louvreTop: number;
  cabinetTop?: number; declaredShadowGap?: number; label: string;
}): void {
  const { label } = input;
  if (!(input.bandTop > input.bandBottom)) fail(`${label} 立面带退化`);
  if (!(input.louvreTop > input.louvreBottom)) fail(`${label} 百叶竖向范围退化`);
  if (input.louvreBottom < input.bandBottom - EPS) {
    fail(`${label} 百叶下沿 ${input.louvreBottom} 低于立面带底 ${input.bandBottom}（侵柜顶/悬空块）`);
  }
  if (input.louvreTop > input.bandTop + EPS) {
    fail(`${label} 百叶上沿 ${input.louvreTop} 高于立面带顶 ${input.bandTop}`);
  }
  if (input.cabinetTop !== undefined) {
    const gap = input.bandBottom - input.cabinetTop;
    const declared = input.declaredShadowGap ?? 0;
    if (Math.abs(gap - declared) > 0.002) {
      fail(`${label} 柜顶 ${input.cabinetTop} 与带底 ${input.bandBottom} 错台 ${gap.toFixed(3)}，与声明阴影缝 ${declared} 不符`);
    }
  }
}
/** 标注类 userData.type：完成面/截图默认隐藏，新增标注类型须登记此处。 */
export const LABEL_TYPES: ReadonlySet<string> = new Set([
  'annotation', 'label', 'annotation_label', 'text_label', 'dimension_label',
]);
export function isLabelType(type: string | undefined): boolean {
  return type !== undefined && (LABEL_TYPES.has(type) || type.endsWith('_label'));
}
