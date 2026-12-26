/**
 * 吊顶框实体（2026-12-26 架构重构第 1 步）：内轮廓（圆角矩形）+ 台阶环带
 * （等距偏移）+ 各边带宽（可为 0）。带体、台阶、弧面全部由轮廓派生——弧是
 * 轮廓转弯的自然结果，不再用矩形分区/台阶段/弧条拼凑（旧形态三轮皆错：
 * 凹口→搁板→贴线，删一段台阶弧线跟着消失）。
 *
 * 语义由内容解释（设计哲学，2026-12-26 业主定）：几何实体同一份，边带后面
 * 有内机风口时该边读作立面封板+百叶开孔（face: 'fascia'，带宽 0，台阶环带
 * 在该边收成贴立面的单眼皮线、百叶下边框承接同高线）；无内机时读作双眼皮
 * 边吊（face: 'band'，台阶为水平 ledge）。'flat' = 带宽 0 但背后是平顶区
 * （设备横带等），台阶仍为水平 ledge。内机入舱/终端派生是第 2 步，本模块
 * 只管框几何；fascia 边上的 openings 是框面开孔声明（属框不属机），第 2 步
 * 由设备舱终端投影派生后删除手写坐标。
 *
 * 守卫只断言通用规则，不钉具体数值/对象：轮廓合法、环带偏移不自交、
 * 带宽 >= 0、开孔落在边内且不重叠等；非法声明 resolveCeilingFrame 抛错
 * （fail-closed），渲染/算量/schema 三路共用同一解算。
 *
 * 两种形态（2026-12-26 卧室四间迁移补 body）：
 * - ring（缺省）：轮廓是开口，带体在轮廓外（餐厅/客厅回字框）；
 * - body：轮廓是实心吊顶体自身的外边界（卧室边吊/假梁/门头局部盒），
 *   无开口、无台阶环带，四边带宽恒 0、只声明读法（fascia 素面立面 /
 *   flat 贴墙贴柜面）；南/北长边可带双弧 S 波浪（wave 归轮廓所有，
 *   不再是分区 wave_edge 补丁）。内机 bay 包含在体内，百叶开孔由
 *   bay 风口投影派生注入对应 fascia 边（语义层读作空调立面）。
 */

export type CeilingFrameSide = 'west' | 'north' | 'east' | 'south';
export type CeilingFrameFace = 'band' | 'fascia' | 'flat';
export type CeilingFrameForm = 'ring' | 'body';

/**
 * body 轮廓的波浪长边：south/north 边自 start 偏移起改双圆弧 S 边界至
 * end 偏移（缺省东缘），from/to 为波浪段西/东端向内缩进（米）；start
 * 以西该边保持 from 缩进的直边，end 以东保持 to 缩进的直边（儿童房
 * 波浪在北立面中段：西直段 z3.35 + Δ900x200 波浪 + 东直段 z3.15）。
 * 几何数学在本模块（ceilingWave*），渲染/算量/footprint 共用。
 */
export interface CeilingWaveEdge { edge: 'south' | 'north'; from: number; to: number; start?: number; end?: number }

export interface CeilingFrameSideSpec {
  /** 带宽（米，可为 0）：轮廓边到外边界的距离。 */
  width: number;
  /**
   * 该边的读法：band=边吊带（width>0）；fascia=竖向立面（width 必须为 0，
   * 台阶收成贴面线）；flat=背后平顶区（width 可为 0，台阶仍水平 ledge）。
   * 省略时 width>0 读 band、width=0 读 flat。
   */
  face?: CeilingFrameFace;
  /**
   * 立面开孔（仅 fascia 边）：along 为沿边轴的绝对坐标（east/west 边取 z、
   * north/south 边取 x），台阶线在开孔段由开孔下边框承接、不重复画线条。
   */
  openings?: Array<{ along: [number, number] }>;
}

export interface CeilingFrameSpec {
  /** 形态：ring=轮廓为开口（缺省）；body=轮廓为实心体外边界。 */
  form?: CeilingFrameForm;
  /** 轮廓包围盒 [x1, z1, x2, z2]（米）：ring 为开口，body 为体外边界。 */
  contour: [number, number, number, number];
  /** 轮廓转弯半径（米，可为 0=直角框；body 恒 0，波浪走 wave）。 */
  corner_radius: number;
  /** 框底完成面标高（米）。 */
  bottom: number;
  /** 框体下吊深度（米）：框顶 = bottom + drop，须与分区 thickness 一致。 */
  drop: number;
  /** body 轮廓波浪长边（仅 body；ring 的弧是轮廓转弯，不声明 wave）。 */
  wave?: CeilingWaveEdge;
  /** 台阶环带（仅 ring 必填；body 无台阶、不得声明）。 */
  step?: {
    /** 台阶环带宽（米）：轮廓向开口内等距偏移量。 */
    width: number;
    /** 台阶高（米）：台阶底 = bottom + height。 */
    height: number;
    /** fascia 边台阶线凸出立面量（米）；有 fascia 边时必填。 */
    fascia_proud?: number;
  };
  sides: Record<CeilingFrameSide, CeilingFrameSideSpec>;
}

export interface PlanPoint { x: number; z: number }

export interface ResolvedCeilingFrame {
  form: CeilingFrameForm;
  wave?: CeilingWaveEdge;
  contour: [number, number, number, number];
  /** 外边界矩形 = 轮廓按各边带宽外扩；与分区 area 声明必须一致。 */
  outer: [number, number, number, number];
  radius: number;
  bottom: number;
  top: number;
  stepBottom: number;
  stepTop: number;
  stepWidth: number;
  stepHeight: number;
  fasciaProud: number;
  faces: Record<CeilingFrameSide, CeilingFrameFace>;
  widths: Record<CeilingFrameSide, number>;
  /** 带体净面积 = 外矩形 − 轮廓开口（圆角矩形）。 */
  bandAreaM2: number;
  /** 台阶环带净面积（水平 ledge + fascia 线条平面投影）。 */
  stepAreaM2: number;
  netAreaM2: number;
  /**
   * 展开面积口径：净面积 + 带体立面（轮廓周长 × drop）+ 台阶错台立面
   * （偏移轮廓周长 × step height）。与旧分区口径（每分区周长×厚度，含贴墙
   * 边与分区接缝的重复立面）不同，对账差须显形、不静默吞。
   */
  expandedAreaM2: number;
  /** 轮廓周长（米）。 */
  contourPerimeterM: number;
  /** 边吊计价延长米：带宽>0 的边按轮廓边长（直段+两端弧的等分）计。 */
  bandLinearM: number;
}

const SIDES: readonly CeilingFrameSide[] = ['west', 'north', 'east', 'south'];
const EPS = 1e-9;

function fail(message: string): never {
  throw new Error(`吊顶框声明非法：${message}`);
}

function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${name} 必须是有限数（收到 ${String(value)}）`);
  return value;
}

/** 双弧 S 波浪：每弧弦 (dx/2, |delta|/2)、两端切线水平，R=((dx/2)^2+(delta/2)^2)/|delta|。 */
export function ceilingWaveRadius(dx: number, delta: number): number {
  const d = Math.abs(delta); if (!(dx > 0) || !(d > 0)) return Infinity;
  return ((dx / 2) ** 2 + (d / 2) ** 2) / d;
}
export function ceilingWaveArcLength(dx: number, delta: number): number {
  const d = Math.abs(delta); if (!(dx > 0)) return 0; if (!(d > 0)) return dx;
  const r = ceilingWaveRadius(dx, d);
  const chord = Math.hypot(dx / 2, d / 2);
  return 2 * r * 2 * Math.asin(Math.min(1, chord / (2 * r)));
}
/** t∈[0,1] 处缩进量（双弧 S 插值，两端斜率 0、拐点 t=0.5）。dx 为波浪段宽。 */
export function ceilingWaveOffset(wave: CeilingWaveEdge, dx: number, t: number): number {
  const delta = wave.to - wave.from;
  if (!(dx > 0) || delta === 0) return wave.from;
  const r = ceilingWaveRadius(dx, delta);
  const s = (u: number) => (r - Math.sqrt(Math.max(0, r * r - (u * dx) ** 2))) / Math.abs(delta);
  const frac = t <= 0.5 ? s(t) : 1 - s(1 - t);
  return wave.from + delta * frac;
}
/** 波浪轮廓采样折线（sw→se→ne→nw 序）。 */
export function ceilingWaveOutline(x1: number, z1: number, x2: number, z2: number, wave: CeilingWaveEdge, steps = 24): Array<{ x: number; z: number }> {
  const start = wave.start ?? 0;
  const segX1 = x1 + start;
  const segX2 = x1 + (wave.end ?? (x2 - x1));
  const dx = segX2 - segX1;
  const pts: Array<{ x: number; z: number }> = [];
  const southZ = (t: number) => z2 - ceilingWaveOffset(wave, dx, t);
  const northZ = (t: number) => z1 + ceilingWaveOffset(wave, dx, t);
  if (wave.edge === 'south') {
    if (start > 0) pts.push({ x: x1, z: z2 - wave.from });
    for (let i = 0; i <= steps; i++) { const t = i / steps; pts.push({ x: segX1 + dx * t, z: southZ(t) }); }
    if (segX2 < x2) pts.push({ x: x2, z: z2 - wave.to });
    pts.push({ x: x2, z: z1 }, { x: x1, z: z1 });
  } else {
    pts.push({ x: x1, z: z2 }, { x: x2, z: z2 });
    if (segX2 < x2) pts.push({ x: x2, z: z1 + wave.to });
    for (let i = steps; i >= 0; i--) { const t = i / steps; pts.push({ x: segX1 + dx * t, z: northZ(t) }); }
    if (start > 0) pts.push({ x: x1, z: z1 + wave.from });
  }
  return pts;
}
export function isValidCeilingWave(wave: CeilingWaveEdge | undefined, width: number, depth: number): boolean {
  if (!wave) return true;
  const start = wave.start ?? 0;
  const end = wave.end ?? width;
  return (wave.edge === 'south' || wave.edge === 'north')
    && Number.isFinite(wave.from) && Number.isFinite(wave.to) && Number.isFinite(start) && Number.isFinite(end)
    && wave.from >= 0 && wave.to >= 0 && wave.from <= depth && wave.to <= depth
    && start >= 0 && start < end && end <= width && width > 0;
}

/** 圆角矩形面积：包围盒 − 四角切掉的 r²(1−π/4)。 */
export function roundedRectArea(width: number, depth: number, radius: number): number {
  return width * depth - 4 * radius * radius * (1 - Math.PI / 4);
}

/** 圆角矩形周长：直段 + 整圆弧。 */
export function roundedRectPerimeter(width: number, depth: number, radius: number): number {
  return 2 * (width + depth) - 8 * radius + 2 * Math.PI * radius;
}

/**
 * body 形态解算：轮廓即实心体外边界。规则（fail-closed）：无台阶环带、
 * 转角直角（弧只走 wave 双弧）、四边带宽恒 0 且读法 fascia/flat、wave
 * 缩进不吃穿体深、开孔只在 fascia 边且落在该边直段内（波浪段是弧面，
 * 百叶/开孔不得骑弧）。算量与旧矩形/wave_edge 分区同口径：净面积 =
 * 包围矩形 − 波浪缩进带，展开 = 净 + 轮廓周长 × drop，边吊延长米取
 * 长边（与旧 edge_drop longSide 同口径，不因迁移改计价）。
 */
function resolveBodyFrame(
  spec: CeilingFrameSpec,
  contour: [number, number, number, number],
  radius: number,
  bottom: number,
  drop: number,
  zoneFields?: { area?: [number, number, number, number]; thickness?: number; bottom?: number; host_top?: number },
): ResolvedCeilingFrame {
  const [x1, z1, x2, z2] = contour;
  const width = x2 - x1;
  const depth = z2 - z1;
  if (spec.step !== undefined) fail('body 框无台阶环带，不得声明 step（单眼皮/双眼皮是 ring 语义）');
  if (radius !== 0) fail(`body 框 corner_radius 必须为 0（收到 ${radius}；弧面走 wave 双弧）`);
  const wave = spec.wave;
  if (wave !== undefined) {
    if (!isValidCeilingWave(wave, width, depth)) fail(`body 框 wave 声明非法（edge/from/to/start 超出轮廓 ${width}x${depth}）`);
    if (wave.from >= depth || wave.to >= depth) fail('body 框 wave 缩进必须小于体深（缩进吃穿即轮廓自交）');
    if (wave.from === wave.to) fail('body 框 wave from==to 不是波浪（直边请删 wave 并收 contour）');
  }
  const widths = {} as Record<CeilingFrameSide, number>;
  const faces = {} as Record<CeilingFrameSide, CeilingFrameFace>;
  for (const side of SIDES) {
    const sideSpec = spec.sides?.[side];
    if (!sideSpec) fail(`sides.${side} 缺失（四边都必须声明读法）`);
    const w = finite(sideSpec.width, `sides.${side}.width`);
    if (w !== 0) fail(`body 框 sides.${side}.width 必须为 0（轮廓即外边界，收到 ${w}）`);
    const face = sideSpec.face ?? 'flat';
    if (face !== 'fascia' && face !== 'flat') fail(`body 框 sides.${side}.face 只能 fascia/flat（收到 ${String(face)}）`);
    widths[side] = 0;
    faces[side] = face;
    const openings = sideSpec.openings ?? [];
    if (openings.length > 0 && face !== 'fascia') fail(`sides.${side}.openings 只允许在 fascia 边声明`);
    const axisMin = side === 'east' || side === 'west' ? z1 : x1;
    const axisMax = side === 'east' || side === 'west' ? z2 : x2;
    // 波浪边直段：start 以西 / end 以东；开孔骑弧即百叶面不平，拒绝。
    const waveSeg: [number, number] | null = wave && wave.edge === side
      ? [x1 + (wave.start ?? 0), x1 + (wave.end ?? width)] : null;
    let prevEnd = -Infinity;
    for (const opening of openings) {
      const [a, b] = opening.along ?? [];
      finite(a, `sides.${side}.openings.along[0]`);
      finite(b, `sides.${side}.openings.along[1]`);
      if (!(b > a)) fail(`sides.${side} 开孔 along 必须递增（收到 [${a}, ${b}]）`);
      if (a < axisMin - EPS || b > axisMax + EPS
        || (waveSeg && b > waveSeg[0] + EPS && a < waveSeg[1] - EPS)) {
        fail(`sides.${side} 开孔 [${a}, ${b}] 超出该边直段范围 [${axisMin}, ${axisMax}]${waveSeg ? `（波浪弧段不得开孔 x[${waveSeg[0]}, ${waveSeg[1]}]）` : ''}`);
      }
      if (a < prevEnd - EPS) fail(`sides.${side} 开孔重叠或未按 along 排序`);
      prevEnd = b;
    }
  }
  if (zoneFields) {
    if (zoneFields.area !== undefined
      && (zoneFields.area.length !== 4 || zoneFields.area.some((v, i) => Math.abs(v - contour[i]) > 1e-6))) {
      fail(`分区 area [${zoneFields.area.join(', ')}] 与 body 轮廓 [${contour.join(', ')}] 不一致（area 即轮廓包围盒，不得双写漂移）`);
    }
    if (zoneFields.thickness !== undefined && Math.abs(zoneFields.thickness - drop) > 1e-6) {
      fail(`分区 thickness ${zoneFields.thickness} 与框 drop ${drop} 不一致`);
    }
    if (zoneFields.bottom !== undefined && Math.abs(zoneFields.bottom - bottom) > 1e-6) {
      fail(`分区 bottom ${zoneFields.bottom} 与框 bottom ${bottom} 不一致`);
    }
    if (zoneFields.host_top !== undefined && Math.abs(zoneFields.host_top - (bottom + drop)) > 1e-6) {
      fail(`分区 host_top ${zoneFields.host_top} 与框顶 bottom+drop ${bottom + drop} 不一致`);
    }
  }
  const waveSegWidth = wave ? (wave.end ?? width) - (wave.start ?? 0) : 0;
  const waveCut = wave
    ? (wave.start ?? 0) * wave.from + waveSegWidth * (wave.from + wave.to) / 2
      + (width - (wave.end ?? width)) * wave.to
    : 0;
  const bandAreaM2 = width * depth - waveCut;
  // 周长：矩形周长 − 波浪边直段换弧差 − 两短边被 from/to 缩进吃掉的段。
  const contourPerimeterM = 2 * (width + depth)
    + (wave ? ceilingWaveArcLength(waveSegWidth, wave.to - wave.from) - waveSegWidth - wave.from - wave.to : 0);
  return {
    form: 'body',
    ...(wave ? { wave } : {}),
    contour,
    outer: contour,
    radius: 0,
    bottom,
    top: bottom + drop,
    stepBottom: bottom,
    stepTop: bottom,
    stepWidth: 0,
    stepHeight: 0,
    fasciaProud: 0,
    faces,
    widths,
    bandAreaM2,
    stepAreaM2: 0,
    netAreaM2: bandAreaM2,
    expandedAreaM2: bandAreaM2 + contourPerimeterM * drop,
    contourPerimeterM,
    bandLinearM: Math.max(width, depth),
  };
}

/** body 轮廓采样闭环（波浪边双弧采样，其余直边）；ring 请用 ceilingFrameContourPoints。 */
export function ceilingFrameBodyOutline(spec: CeilingFrameSpec): PlanPoint[] {
  const resolved = resolveCeilingFrame(spec);
  if (resolved.form !== 'body') fail('ceilingFrameBodyOutline 只用于 body 框');
  const [x1, z1, x2, z2] = resolved.contour;
  if (resolved.wave) return ceilingWaveOutline(x1, z1, x2, z2, resolved.wave);
  return [{ x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 }];
}

/**
 * 解算并校验框声明。zoneFields 给出分区侧的 area/thickness/bottom/host_top
 * 时逐项对账（双写漂移 fail-closed）；不给则只校验框自身规则。
 */
export function resolveCeilingFrame(
  spec: CeilingFrameSpec,
  zoneFields?: { area?: [number, number, number, number]; thickness?: number; bottom?: number; host_top?: number },
): ResolvedCeilingFrame {
  if (!spec || typeof spec !== 'object') fail('frame 必须是对象');
  const contour = spec.contour;
  if (!Array.isArray(contour) || contour.length !== 4) fail('contour 必须是 [x1, z1, x2, z2]');
  const [x1, z1, x2, z2] = contour.map((v, i) => finite(v, `contour[${i}]`)) as [number, number, number, number];
  const width = x2 - x1;
  const depth = z2 - z1;
  if (!(width > 0) || !(depth > 0)) fail(`contour 必须 x2>x1 且 z2>z1（收到 [${contour.join(', ')}]）`);
  const radius = finite(spec.corner_radius, 'corner_radius');
  if (radius < 0) fail(`corner_radius 不得为负（收到 ${radius}）`);
  // 轮廓合法性：半径超过短边一半则对边弧相交，轮廓自交。
  if (radius > Math.min(width, depth) / 2 + EPS) {
    fail(`corner_radius ${radius} 超过轮廓短边一半 ${Math.min(width, depth) / 2}，轮廓自交`);
  }
  const bottom = finite(spec.bottom, 'bottom');
  const drop = finite(spec.drop, 'drop');
  if (!(drop > 0)) fail(`drop 必须是正数（收到 ${drop}）`);
  const form: CeilingFrameForm = spec.form ?? 'ring';
  if (form !== 'ring' && form !== 'body') fail(`form 未知形态 ${String(spec.form)}（ring/body）`);
  if (form === 'body') return resolveBodyFrame(spec, [x1, z1, x2, z2], radius, bottom, drop, zoneFields);
  if (spec.wave !== undefined) fail('ring 框不得声明 wave（弧是轮廓转弯；波浪长边只属 body 轮廓）');
  const stepWidth = finite(spec.step?.width, 'step.width');
  const stepHeight = finite(spec.step?.height, 'step.height');
  if (!(stepWidth > 0)) fail(`step.width 必须是正数（收到 ${stepWidth}）`);
  if (!(stepHeight > 0)) fail(`step.height 必须是正数（收到 ${stepHeight}）`);
  if (stepHeight >= drop) fail(`step.height ${stepHeight} 必须小于 drop ${drop}（台阶底须在框底与框顶之间）`);
  // 环带偏移不自交：偏移量达到轮廓短边一半时内偏移轮廓消失/翻转。
  if (2 * stepWidth >= Math.min(width, depth)) {
    fail(`step.width ${stepWidth} 使环带内偏移轮廓自交（轮廓短边 ${Math.min(width, depth)}）`);
  }
  // 偏移环带与轮廓同心转弯要求 step.width <= radius；直角框（radius=0）
  // 内偏移仍是直角矩形，合法。介于两者之间偏移拓扑改变，拒绝猜测。
  if (radius > 0 && stepWidth > radius + EPS) {
    fail(`step.width ${stepWidth} 超过 corner_radius ${radius}，环带偏移拓扑改变（直角框请声明 corner_radius: 0）`);
  }

  const widths = {} as Record<CeilingFrameSide, number>;
  const faces = {} as Record<CeilingFrameSide, CeilingFrameFace>;
  let hasFascia = false;
  for (const side of SIDES) {
    const sideSpec = spec.sides?.[side];
    if (!sideSpec) fail(`sides.${side} 缺失（四边都必须声明带宽，可为 0）`);
    const w = finite(sideSpec.width, `sides.${side}.width`);
    if (w < 0) fail(`sides.${side}.width 不得为负（收到 ${w}）`);
    const face = sideSpec.face ?? (w > 0 ? 'band' : 'flat');
    if (face !== 'band' && face !== 'fascia' && face !== 'flat') fail(`sides.${side}.face 未知读法 ${String(face)}`);
    if (face === 'fascia' && w > EPS) fail(`sides.${side} 读作 fascia（竖向立面）时带宽必须为 0（收到 ${w}）`);
    if (face === 'band' && w <= EPS) fail(`sides.${side} 读作 band（边吊带）时带宽必须为正（收到 ${w}）`);
    if (face === 'fascia') hasFascia = true;
    widths[side] = w;
    faces[side] = face;
    const openings = sideSpec.openings ?? [];
    if (openings.length > 0 && face !== 'fascia') fail(`sides.${side}.openings 只允许在 fascia 边声明`);
    const axisMin = side === 'east' || side === 'west' ? z1 : x1;
    const axisMax = side === 'east' || side === 'west' ? z2 : x2;
    let prevEnd = -Infinity;
    for (const opening of openings) {
      const [a, b] = opening.along ?? [];
      finite(a, `sides.${side}.openings.along[0]`);
      finite(b, `sides.${side}.openings.along[1]`);
      if (!(b > a)) fail(`sides.${side} 开孔 along 必须递增（收到 [${a}, ${b}]）`);
      if (a < axisMin - EPS || b > axisMax + EPS) {
        fail(`sides.${side} 开孔 [${a}, ${b}] 超出该边范围 [${axisMin}, ${axisMax}]`);
      }
      if (a < prevEnd - EPS) fail(`sides.${side} 开孔重叠或未按 along 排序`);
      prevEnd = b;
    }
  }
  const fasciaProud = spec.step?.fascia_proud === undefined ? 0 : finite(spec.step.fascia_proud, 'step.fascia_proud');
  if (hasFascia) {
    if (!(fasciaProud > 0)) fail('有 fascia 边时 step.fascia_proud 必须为正（台阶线凸出立面量）');
    if (fasciaProud > stepWidth + EPS) fail(`step.fascia_proud ${fasciaProud} 不得超过 step.width ${stepWidth}（线条不得凸出环带）`);
    if (radius > 0 && fasciaProud > radius + EPS) fail(`step.fascia_proud ${fasciaProud} 超过 corner_radius ${radius}，弧线带内半径为负`);
  }

  const outer: [number, number, number, number] = [
    x1 - widths.west, z1 - widths.north, x2 + widths.east, z2 + widths.south,
  ];
  if (zoneFields) {
    if (zoneFields.area !== undefined) {
      const area = zoneFields.area;
      if (area.length !== 4 || area.some((v, i) => Math.abs(v - outer[i]) > 1e-6)) {
        fail(`分区 area [${area.join(', ')}] 与框外边界 [${outer.join(', ')}] 不一致（area 由轮廓+带宽派生，不得双写漂移）`);
      }
    }
    if (zoneFields.thickness !== undefined && Math.abs(zoneFields.thickness - drop) > 1e-6) {
      fail(`分区 thickness ${zoneFields.thickness} 与框 drop ${drop} 不一致`);
    }
    if (zoneFields.bottom !== undefined && Math.abs(zoneFields.bottom - bottom) > 1e-6) {
      fail(`分区 bottom ${zoneFields.bottom} 与框 bottom ${bottom} 不一致`);
    }
    if (zoneFields.host_top !== undefined && Math.abs(zoneFields.host_top - (bottom + drop)) > 1e-6) {
      fail(`分区 host_top ${zoneFields.host_top} 与框顶 bottom+drop ${bottom + drop} 不一致`);
    }
  }

  // 算量：带体 = 外矩形 − 开口；台阶环带逐段（直段/弧段）按边读法计。
  const bandAreaM2 = (outer[2] - outer[0]) * (outer[3] - outer[1]) - roundedRectArea(width, depth, radius);
  const straight: Record<CeilingFrameSide, number> = {
    west: depth - 2 * radius, east: depth - 2 * radius,
    north: width - 2 * radius, south: width - 2 * radius,
  };
  const cornerSides: Array<[CeilingFrameSide, CeilingFrameSide]> = [
    ['north', 'west'], ['north', 'east'], ['south', 'east'], ['south', 'west'],
  ];
  let stepAreaM2 = 0;
  for (const side of SIDES) {
    if (faces[side] === 'fascia') {
      // 线条直段扣除开孔段（开孔下边框承接，不重复计线条）。
      const axisMin = side === 'east' || side === 'west' ? z1 + radius : x1 + radius;
      const axisMax = side === 'east' || side === 'west' ? z2 - radius : x2 - radius;
      let covered = 0;
      for (const opening of spec.sides[side].openings ?? []) {
        covered += Math.max(0, Math.min(opening.along[1], axisMax) - Math.max(opening.along[0], axisMin));
      }
      stepAreaM2 += fasciaProud * Math.max(0, straight[side] - covered);
    } else {
      stepAreaM2 += stepWidth * straight[side];
    }
  }
  for (const [a, b] of cornerSides) {
    if (radius === 0) {
      // 直角框：四边直段条带在角部重叠（ledge 条宽 stepWidth、fascia
      // 线条宽 fasciaProud），并集面积须扣重叠方块，否则环带多计四角。
      const stripA = faces[a] === 'fascia' ? fasciaProud : stepWidth;
      const stripB = faces[b] === 'fascia' ? fasciaProud : stepWidth;
      stepAreaM2 -= stripA * stripB;
      continue;
    }
    const fasciaCorner = faces[a] === 'fascia' || faces[b] === 'fascia';
    const inner = fasciaCorner ? radius - fasciaProud : radius - stepWidth;
    stepAreaM2 += (Math.PI / 4) * (radius * radius - inner * inner);
  }
  const contourPerimeterM = roundedRectPerimeter(width, depth, radius);
  const insetPerimeterM = roundedRectPerimeter(
    width - 2 * stepWidth, depth - 2 * stepWidth, radius === 0 ? 0 : radius - stepWidth,
  );
  const netAreaM2 = bandAreaM2 + stepAreaM2;
  const expandedAreaM2 = netAreaM2 + contourPerimeterM * drop + insetPerimeterM * stepHeight;
  // 边吊延长米：带宽>0 的边按轮廓边长计（直段 + 两端四分之一弧）。
  let bandLinearM = 0;
  for (const side of SIDES) {
    if (widths[side] > EPS) bandLinearM += straight[side] + (Math.PI * radius) / 2;
  }

  return {
    form,
    contour: [x1, z1, x2, z2],
    outer,
    radius,
    bottom,
    top: bottom + drop,
    stepBottom: bottom + stepHeight,
    stepTop: bottom + stepHeight + stepHeight, // 台阶薄板厚 = 台阶高
    stepWidth,
    stepHeight,
    fasciaProud,
    faces,
    widths,
    bandAreaM2,
    stepAreaM2,
    netAreaM2,
    expandedAreaM2,
    contourPerimeterM,
    bandLinearM,
  };
}

/** 轮廓一段：直边或转角弧，带外/内偏移采样点（渲染与 footprint 共用）。 */
export interface CeilingFrameSegment {
  kind: 'side' | 'corner';
  /** side 段的边；corner 段相邻两边。 */
  sides: CeilingFrameSide[];
  /** 轮廓上的采样点（按 north→east→south→west 顺时针，平面 x 东 z 南）。 */
  outerPoints: PlanPoint[];
  /** 向开口内偏移 step.width 的采样点（与 outerPoints 同序）。 */
  innerPoints: PlanPoint[];
  /** 台阶在该段是否水平 ledge（fascia 直边/邻 fascia 的弧段为贴面线）。 */
  ledge: boolean;
  /** corner 段弧心与起止角（度，atan2(z-cz, x-cx)）；side 段缺省。 */
  arc?: { center: PlanPoint; startDeg: number; endDeg: number };
}

const ARC_STEPS = 16;

function arcPoints(center: PlanPoint, radius: number, startDeg: number, endDeg: number): PlanPoint[] {
  const points: PlanPoint[] = [];
  for (let i = 0; i <= ARC_STEPS; i++) {
    const rad = ((startDeg + ((endDeg - startDeg) * i) / ARC_STEPS) * Math.PI) / 180;
    points.push({ x: center.x + radius * Math.cos(rad), z: center.z + radius * Math.sin(rad) });
  }
  return points;
}

/**
 * 轮廓分段（顺时针：north 直段 → NE 弧 → east 直段 → SE 弧 → south 直段
 * → SW 弧 → west 直段 → NW 弧）。全部几何由轮廓+半径+偏移派生。
 */
export function ceilingFrameSegments(spec: CeilingFrameSpec): CeilingFrameSegment[] {
  const resolved = resolveCeilingFrame(spec);
  if (resolved.form === 'body') fail('body 框无台阶环带分段（轮廓见 ceilingFrameBodyOutline）');
  const [x1, z1, x2, z2] = resolved.contour;
  const r = resolved.radius;
  const s = resolved.stepWidth;
  const innerR = r === 0 ? 0 : r - s;
  const side = (
    name: CeilingFrameSide,
    outerPoints: PlanPoint[],
    innerPoints: PlanPoint[],
  ): CeilingFrameSegment => ({
    kind: 'side', sides: [name], outerPoints, innerPoints,
    ledge: resolved.faces[name] !== 'fascia',
  });
  const corner = (
    sides: [CeilingFrameSide, CeilingFrameSide],
    center: PlanPoint,
    startDeg: number,
    endDeg: number,
  ): CeilingFrameSegment => ({
    kind: 'corner',
    sides,
    outerPoints: r === 0 ? [{ ...center }] : arcPoints(center, r, startDeg, endDeg),
    innerPoints: r === 0
      ? [{ x: center.x + (sides.includes('west') ? s : -s), z: center.z + (sides.includes('north') ? s : -s) }]
      : arcPoints(center, innerR, startDeg, endDeg),
    ledge: sides.every((name) => resolved.faces[name] !== 'fascia'),
    arc: { center, startDeg, endDeg },
  });
  return [
    side('north', [{ x: x1 + r, z: z1 }, { x: x2 - r, z: z1 }], [{ x: x1 + r, z: z1 + s }, { x: x2 - r, z: z1 + s }]),
    corner(['north', 'east'], { x: x2 - r, z: z1 + r }, -90, 0),
    side('east', [{ x: x2, z: z1 + r }, { x: x2, z: z2 - r }], [{ x: x2 - s, z: z1 + r }, { x: x2 - s, z: z2 - r }]),
    corner(['east', 'south'], { x: x2 - r, z: z2 - r }, 0, 90),
    side('south', [{ x: x2 - r, z: z2 }, { x: x1 + r, z: z2 }], [{ x: x2 - r, z: z2 - s }, { x: x1 + r, z: z2 - s }]),
    corner(['south', 'west'], { x: x1 + r, z: z2 - r }, 90, 180),
    side('west', [{ x: x1, z: z2 - r }, { x: x1, z: z1 + r }], [{ x: x1 + s, z: z2 - r }, { x: x1 + s, z: z1 + r }]),
    corner(['west', 'north'], { x: x1 + r, z: z1 + r }, 180, 270),
  ];
}

/** 轮廓采样闭环（顺时针）。 */
export function ceilingFrameContourPoints(spec: CeilingFrameSpec): PlanPoint[] {
  const points: PlanPoint[] = [];
  for (const segment of ceilingFrameSegments(spec)) {
    for (const point of segment.outerPoints) {
      const last = points[points.length - 1];
      if (!last || Math.hypot(last.x - point.x, last.z - point.z) > EPS) points.push(point);
    }
  }
  return points;
}

/**
 * 带体 footprint 多边形（外矩形 − 开口）：开口触外边界（带宽 0 边）时是
 * 简单多边形；四边带宽都 >0 时以一条零宽缝连接外/内环（point-in-polygon
 * 奇偶判定仍正确，缝本身除外）。台阶 ledge 不进 footprint（无封闭空腔，
 * 与 edge_ledge 同语义）。
 */
export function ceilingFrameFootprint(spec: CeilingFrameSpec): PlanPoint[] {
  const resolved = resolveCeilingFrame(spec);
  if (resolved.form === 'body') return ceilingFrameBodyOutline(spec);
  const [ox1, oz1, ox2, oz2] = resolved.outer;
  const outerLoop: PlanPoint[] = [
    { x: ox1, z: oz1 }, { x: ox2, z: oz1 }, { x: ox2, z: oz2 }, { x: ox1, z: oz2 },
  ];
  const innerLoop = ceilingFrameContourPoints(spec).reverse();
  // 缝锚点取外矩形西北角到轮廓西北弧中点，缝只穿带体、不穿开口。
  return [...outerLoop, outerLoop[0], innerLoop[0], ...innerLoop.slice(1), innerLoop[0]];
}
