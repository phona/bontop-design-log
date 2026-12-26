/**
 * 门扇开向 / 铰链的单一生成地（3D 渲染、穿墙核查、平面图导出共用）。
 *
 * 2026-11-29 平面图导出复核（门扇开向判错）时建立：此前 `doorInwardNormal` 在
 * shared/render/SceneBuilder.ts 与 shared/penetration/envelopes.ts 各有一份（后者注明「复刻」），
 * 平面图若再猜一遍就是第四套。现在全仓只留这一份——三处 import。函数体逐字自 SceneBuilder 搬出，
 * 3D 行为不变（见 tests/server/floor-plan.test.ts 对 outward / 无 room 两分支的钉断）。
 *
 * 口径：「内」= `opening.room` 所属房间的中心相对**墙段中点**所在的那一侧（按墙 from→to 方向的
 * 左侧法向判别）；inward 门扇朝内、outward 朝外；铰链在 `hinge: start|end`（墙 from / to 端）。
 * 无 room 或房间中心恰在墙线上时，保持历史缺省：内侧取墙左侧法向的负向。
 *
 * 门洞有两条口径：洞口声明的 width / height（与 x/z 中心）永远是毛坯量房事实；完成状态洞口
 * 是成品门框外沿在毛坯洞口内的切口，由 finishedDoorCut 唯一换算。openingsAlongWall /
 * splitSegmentByOpenings / openingEnds / wallSolidPieces 的默认行为保持毛坯；完成状态消费方
 * 必须先用 finishedDoorOpenings(wall) 换洞口列表，或用 finishedStateWall(wall) 换整面墙。
 */

import type { ResolvedOpening, ResolvedRoom } from './types.js';
import { assertDoorCasingClosure } from './render-infrastructure.js';

export interface DoorWallSource { x1: number; z1: number; x2: number; z2: number }
export interface DoorRoomRef { id: string; x: number; z: number }

/** 普通成品门框厚（米）。3D 墙体切口、门套与拆改回填幽灵体共用这一口径。 */
export const DOOR_FRAME_THICK = 0.05;
export interface DoorOpeningRef {
  id: string;
  /** 门扇朝向声明房间（layout-resolver 透传的 opening.room）。 */
  room?: string;
  swing?: 'inward' | 'outward';
  hinge?: 'start' | 'end';
  /** 毛坯洞口宽（量房事实，米）。 */
  width: number;
  /** 成品门扇宽 / 高（米），缺省 = 毛坯洞口；3D 墙按 finishedDoorCut 补实，拆改层派生回填幽灵体。 */
  door_leaf_width?: number;
  door_leaf_height?: number;
  /** 门型：folding_37=三七折叠门（小扇在合页侧）；thermal_break_glass=断桥铝玻璃平开门；n576_grooved_warm_ivory=美心N576造型槽线木门（2026-12-24晚卧室四樘，色号#TSF1581暖象牙白）；alloy_frosted_glass=哑黑窄框油砂合金门（2026-12-24 客卫K400）；缺省普通平开。 */
  door_style?: 'folding_37' | 'thermal_break_glass' | 'n576_grooved_warm_ivory' | 'alloy_frosted_glass';
  /** 三七折叠小扇比例（0.30）；仅 folding_37 消费，assertDoorLeafSize fail-closed 校验。 */
  door_fold_small_ratio?: number;
  door_open_deg?: number;
}

/** 门扇朝「声明房间」一侧的墙法向（local，y-up）。 */
export function doorInwardNormal(source: DoorWallSource, opening: Pick<DoorOpeningRef, 'room'>, rooms: ReadonlyArray<DoorRoomRef>): { x: number; z: number } {
  const dx = source.x2 - source.x1;
  const dz = source.z2 - source.z1;
  const length = Math.hypot(dx, dz) || 1;
  const left = { x: -dz / length, z: dx / length };
  const room = opening.room ? rooms.find((candidate) => candidate.id === opening.room) : undefined;
  if (room) {
    const wallCenter = { x: (source.x1 + source.x2) / 2, z: (source.z1 + source.z2) / 2 };
    const side = (room.x - wallCenter.x) * left.x + (room.z - wallCenter.z) * left.z;
    if (Math.abs(side) > 1e-6) return side > 0 ? left : { x: -left.x, z: -left.z };
  }
  // Preserve the historical inward side when no room side can be established.
  return { x: -left.x, z: -left.z };
}

/** 洞口中心在墙段上的沿墙参数 t（米）与墙单位向量；墙段退化返回 null。 */
export function openingAlongWall(source: DoorWallSource, opening: { x: number; z: number }): { t: number; ux: number; uz: number } | null {
  const dx = source.x2 - source.x1;
  const dz = source.z2 - source.z1;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return null;
  const ux = dx / length;
  const uz = dz / length;
  return { t: (opening.x - source.x1) * ux + (opening.z - source.z1) * uz, ux, uz };
}

/**
 * 洞口在墙上的两端点（沿墙方向、宽度的两端，米，local 坐标）。洞口中心 x/z 是世界坐标，按墙
 * from→to 方向（openingAlongWall 的单位向量）左右各半宽；墙零长度返回 null。
 * 原为 shared/dxf/project-dxf.ts emitWalls 洞口封头的端点计算，现 DXF 与平面图共用。
 */
export function openingEnds(
  source: DoorWallSource,
  opening: { x: number; z: number; width: number },
): { a: { x: number; z: number }; b: { x: number; z: number }; ux: number; uz: number } | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const { ux, uz } = along;
  const half = opening.width / 2;
  return {
    a: { x: opening.x - ux * half, z: opening.z - uz * half },
    b: { x: opening.x + ux * half, z: opening.z + uz * half },
    ux,
    uz,
  };
}

/**
 * 合页点的沿墙偏移（米，相对洞口中心；负 = 墙 from 端一侧）。合页贴毛坯洞口边；`hinge: start|end` 只在
 * 声明了 swing（inward / outward）时决定合页在哪一端——未声明 swing 时保持历史缺省：合页在 from 端，
 * 此时 `hinge: end` 不改合页位置。
 * 3D 门板、门框、拆改回填幽灵体、平面图门扇、第一人称碰撞缺口、穿墙核查的门扇包络都经本函数
 * （或 doorLeafSpan）取值。此前门板与门框各写一遍三元式、门框只看 `hinge` 标志：swing 缺省 +
 * `hinge: end` 时锁侧框落到洞口外、回填落错侧（2026-12-06 门框改动评审发现）。
 */
export function doorHingeOffset(opening: Pick<DoorOpeningRef, 'width' | 'swing' | 'hinge'>): number {
  const half = opening.width / 2;
  const hingeSideDeclared = opening.swing === 'inward' || opening.swing === 'outward';
  return hingeSideDeclared && opening.hinge === 'end' ? half : -half;
}

/** 门扇沿墙范围（沿墙参数 t，米，自墙 from 端起算）：合页边、锁边与门扇宽（成品门宽）。 */
export interface DoorLeafSpan {
  hingeT: number;
  latchT: number;
  leafWidth: number;
}

/**
 * 成品门扇落在毛坯洞口里的沿墙范围（单一实现）：合页贴一侧毛坯洞口边，门扇自合页伸向洞内另一边；
 * 有侧边回填时，回填落在锁边与远端毛坯洞口边之间。门框（合页侧框 / 锁侧框 / 上框）、平面图门扇、
 * 碰撞缺口都取这同一组数；3D 墙体与拆改幽灵体再按 finishedDoorCut 外扩框厚。
 */
export function doorLeafSpan(source: DoorWallSource, opening: DoorOpeningRef & { x: number; z: number; height: number }): DoorLeafSpan | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const hingeOffset = doorHingeOffset(opening);
  const hingeT = along.t + hingeOffset;
  const leafWidth = doorLeafSize(opening).width;
  // 合页在 from 端（偏移为负）→ 门扇伸向 to 端；合页在 to 端 → 门扇伸向 from 端。
  return { hingeT, latchT: hingeT + (hingeOffset < 0 ? leafWidth : -leafWidth), leafWidth };
}

/** 成品门在墙上的切口矩形（沿墙参数自墙 from 端起算，米）。 */
export interface FinishedDoorCut {
  from: number;
  to: number;
  /** 洞顶标高（世界 Y，米）。 */
  top: number;
}

/**
 * 成品门框外沿在毛坯洞口内的切口矩形（单一实现）。
 *
 * 2026-12-06 业主裁定：普通 3D 视图只表达完成状态，不能再描一圈毛坯洞口。
 * 切口 = 门扇沿墙范围向两侧各扩一道框厚，再裁进毛坯洞口；顶标高同理。没有成品门字段的
 * 洞口原样返回毛坯矩形，保证未声明门的墙体 / 饰面 / 平面图行为不变。墙段退化返回 null。
 */
export function finishedDoorCut(
  source: DoorWallSource,
  opening: DoorOpeningRef & { x: number; z: number; height: number; sill?: number },
): FinishedDoorCut | null {
  const along = openingAlongWall(source, opening);
  if (!along) return null;
  const roughFrom = along.t - opening.width / 2;
  const roughTo = along.t + opening.width / 2;
  const bottom = opening.sill ?? 0;
  const roughTop = bottom + opening.height;
  if (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined) {
    return { from: roughFrom, to: roughTo, top: roughTop };
  }
  const span = doorLeafSpan(source, opening);
  if (!span) return null;
  assertDoorCasingClosure({
    roughFrom, roughTo, roughTop, bottom,
    leafFrom: Math.min(span.hingeT, span.latchT), leafTo: Math.max(span.hingeT, span.latchT),
    leafTop: bottom + doorLeafSize(opening).height, frameThick: DOOR_FRAME_THICK,
    label: `洞口 ${'id' in opening ? String((opening as {id?:unknown}).id) : '(无 id)'}`,
  });
  return {
    from: Math.max(roughFrom, Math.min(span.hingeT, span.latchT) - DOOR_FRAME_THICK),
    to: Math.min(roughTo, Math.max(span.hingeT, span.latchT) + DOOR_FRAME_THICK),
    top: Math.min(roughTop, bottom + doorLeafSize(opening).height + DOOR_FRAME_THICK),
  };
}

/** finishedDoorOpenings / finishedStateWall 的最小洞口契约；具体调用方的字段原样保留。 */
interface FinishedDoorOpening extends DoorOpeningRef {
  type: string;
  x: number;
  z: number;
  height: number;
  sill?: number;
}

/**
 * 洞口所属的源墙段；与门扇 / 门框出网同一选段规则。
 *
 * fail-closed（2026-12-07 独立评审）：洞口中心离每一段的线都超过 0.01m，或沿段方向超出段端 0.01m，就抛错。
 * 此前兜底取第一段（`?? segments[0]`），偏离的洞口会被悄悄投影到别的段上——3D、水电校验、点位、家具、
 * 涂料与施工图拿到的都是一个看着有效的错切口，没有任何诊断。没有 segments 的单段墙仍取墙自身
 * （零长度墙要求洞口就落在墙点上，不再对任意洞口放行）。
 */
export function openingSourceSegment(
  wall: DoorWallSource & { segments?: readonly DoorWallSource[] },
  opening: { x: number; z: number; id?: unknown },
): DoorWallSource {
  const segments = wall.segments?.length ? wall.segments : [wall];
  const found = segments.find((candidate) => {
    const dx = candidate.x2 - candidate.x1;
    const dz = candidate.z2 - candidate.z1;
    const length = Math.hypot(dx, dz);
    if (length === 0) return Math.hypot(opening.x - candidate.x1, opening.z - candidate.z1) < 0.01;
    const offset = Math.abs((opening.x - candidate.x1) * dz - (opening.z - candidate.z1) * dx) / length;
    const along = ((opening.x - candidate.x1) * dx + (opening.z - candidate.z1) * dz) / length;
    return offset < 0.01 && along >= -0.01 && along <= length + 0.01;
  });
  if (found) return found;
  const openingLabel = opening.id === undefined ? '(无 id)' : String(opening.id);
  const wallLabel = 'id' in wall ? String(wall.id) : '(无 id)';
  throw new Error(
    `door-swing: 洞口 ${openingLabel} 不在墙 ${wallLabel} 的任何一段上（离段线超过 0.01m 或超出段端），拒绝把它投影到别的墙段`,
  );
}

/**
 * 完成状态洞口列表：带成品门字段的普通 door 换成 finishedDoorCut 的等价矩形（x/z 中心、width、
 * height 改写，其余字段原样）；其余洞口原样返回。泛型保留调用方的洞口类型，ResolvedOpening、
 * PlanOpeningInput 与涂装墙输入都可直接使用。默认洞口列表仍是毛坯，不在此函数外改声明。
 */
export function finishedDoorOpenings<TOpening extends FinishedDoorOpening>(
  wall: DoorWallSource & { segments?: readonly DoorWallSource[]; openings?: readonly TOpening[] },
): TOpening[] {
  return (wall.openings ?? []).map((opening) => {
    if (opening.type !== 'door'
      || (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined)) return opening;
    const source = openingSourceSegment(wall, opening);
    const cut = finishedDoorCut(source, opening);
    const along = openingAlongWall(source, opening);
    if (!cut || !along) return opening;
    const centerT = (cut.from + cut.to) / 2;
    return {
      ...opening,
      x: source.x1 + along.ux * centerT,
      z: source.z1 + along.uz * centerT,
      width: cut.to - cut.from,
      height: cut.top - (opening.sill ?? 0),
    };
  });
}

/**
 * 把整面墙的洞口列表换成完成状态，供 openingsAlongWall / wallSolidPieces 等「传整面墙」的入口使用。
 * 只浅拷贝墙并替换 openings；原墙与其余字段不变，返回值保留调用方的墙和洞口类型。
 */
export function finishedStateWall<
  TWall extends DoorWallSource,
  TOpening extends FinishedDoorOpening = FinishedDoorOpening,
>(
  wall: TWall & { openings?: readonly TOpening[] },
): Omit<TWall, 'openings'> & { openings: TOpening[] } {
  return { ...wall, openings: finishedDoorOpenings(wall) };
}

/**
 * 门扇摆位（local，米）：铰链点、门扇方向（单位向量，自铰链指向门扇尖端）、门扇宽（成品门宽）、
 * 关闭态方向（单位向量，自铰链沿墙指向锁边）。沿墙位置与宽度取 doorLeafSpan，与 3D 门板同一组数；
 * 平面图门扇线与开启弧用它画——有侧边回填时弧线收到锁边（门框处），不再画到毛坯洞口边。
 */
export function doorLeaf(
  source: DoorWallSource,
  opening: DoorOpeningRef & { x: number; z: number; height: number },
  rooms: ReadonlyArray<DoorRoomRef>,
): { hinge: { x: number; z: number }; dir: { x: number; z: number }; closedDir: { x: number; z: number }; width: number } | null {
  const along = openingAlongWall(source, opening);
  const span = doorLeafSpan(source, opening);
  if (!along || !span) return null;
  const { ux, uz } = along;
  const wallNormal = { x: -uz, z: ux };
  return {
    hinge: { x: source.x1 + ux * span.hingeT, z: source.z1 + uz * span.hingeT },
    dir: opening.swing === 'inward' ? doorInwardNormal(source, opening, rooms) : wallNormal,
    closedDir: span.latchT > span.hingeT ? { x: ux, z: uz } : { x: -ux, z: -uz },
    width: span.leafWidth,
  };
}

/** 成品门洞：门扇尺寸（缺省 = 毛坯洞口）与回填标志。 */
export interface DoorLeafSize {
  width: number;
  height: number;
  /** 门扇矮于毛坯洞口：门头回填。 */
  infillHeader: boolean;
  /** 门扇窄于毛坯洞口：非合页侧回填。 */
  infillSide: boolean;
}

/** doorLeafSize 判「门扇小于毛坯洞口」与 assertDoorLeafSize 判「不大于毛坯洞口」共用的容差（米）。 */
const LEAF_SIZE_EPSILON = 1e-4;

/**
 * 成品门扇尺寸与回填判定（单一实现）：width/height 是毛坯洞口，door_leaf_* 是装进去的成品门扇；
 * 门扇小于洞口时，3D 墙按 finishedDoorCut 补实，拆改层按「毛坯洞口 − 切口」派生回填幽灵体。
 * SceneBuilder 与拆改检视层共用这组尺寸判定，避免门扇 / 切口 / 层显形三处漂移。
 */
export function doorLeafSize(opening: Pick<DoorOpeningRef, 'width' | 'door_leaf_width'> & { height: number; door_leaf_height?: number }): DoorLeafSize {
  const width = opening.door_leaf_width ?? opening.width;
  const height = opening.door_leaf_height ?? opening.height;
  return {
    width,
    height,
    infillHeader: height < opening.height - LEAF_SIZE_EPSILON,
    infillSide: width < opening.width - LEAF_SIZE_EPSILON,
  };
}

/**
 * door_leaf_* 的模型内校验（fail-closed；layout-resolver 的 resolveOpening 对每个洞口调用）：
 * 成品门扇必须是有限正数、不大于毛坯洞口，且只允许写在 door 类型上。装不进洞口的门、NaN / 0 / 负数、
 * 写在窗洞上的字段都在解析层拒绝——留给渲染层就是一块负宽的回填，或一个没有报错的被忽略字段。
 */
export function assertDoorLeafSize(
  opening: { id: string; type?: string; width: number; height: number; door_leaf_width?: number; door_leaf_height?: number; door_style?: string; door_fold_small_ratio?: number },
  label = 'Opening',
): void {
  if (opening.door_leaf_width === undefined && opening.door_leaf_height === undefined
    && opening.door_style === undefined && opening.door_fold_small_ratio === undefined) return;
  const name = `${label} ${opening.id}`;
  if (opening.type !== 'door') throw new Error(`${name}: door_leaf_width/door_leaf_height only apply to type door (got ${opening.type ?? 'untyped'})`);
  for (const [field, value, rough] of [
    ['door_leaf_width', opening.door_leaf_width, opening.width],
    ['door_leaf_height', opening.door_leaf_height, opening.height],
  ] as const) {
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name}: ${field} must be a finite positive number (got ${value})`);
    if (value > rough + LEAF_SIZE_EPSILON) throw new Error(`${name}: ${field} ${value} exceeds the rough opening (${rough}); the finished leaf must fit inside it`);
  }
  if (opening.door_style !== undefined && opening.door_style !== 'folding_37' && opening.door_style !== 'thermal_break_glass'
    && opening.door_style !== 'n576_grooved_warm_ivory' && opening.door_style !== 'alloy_frosted_glass') {
    throw new Error(`${name}: door_style must be folding_37, thermal_break_glass, n576_grooved_warm_ivory or alloy_frosted_glass (got ${opening.door_style})`);
  }
  if (opening.door_fold_small_ratio !== undefined && opening.door_style !== 'folding_37') {
    throw new Error(`${name}: door_fold_small_ratio only applies to door_style folding_37`);
  }
  if (opening.door_style === 'folding_37') {
    const ratio = opening.door_fold_small_ratio ?? 0.3;
    if (!Number.isFinite(ratio) || ratio < 0.2 || ratio > 0.45) {
      throw new Error(`${name}: door_fold_small_ratio must be within [0.2, 0.45] (got ${ratio})`);
    }
  }
}

/**
 * 三七折叠门分扇宽（单一实现）：小扇在合页侧、大扇折叠，比例按成品门宽分。
 * 3D 双扇、平面/DXF 分扇线、采购登记共用；非折叠门返回 null。
 * 折叠全开时双扇叠合于合页侧、平面近垂直墙面，最大内侵约大扇宽。
 */
export function foldingDoorLeafWidths(
  opening: Pick<DoorOpeningRef, 'width' | 'door_leaf_width' | 'door_style' | 'door_fold_small_ratio'>,
): { small: number; big: number; total: number } | null {
  if (opening.door_style !== 'folding_37') return null;
  const total = opening.door_leaf_width ?? opening.width;
  const small = total * (opening.door_fold_small_ratio ?? 0.3);
  return { small, big: total - small, total };
}
