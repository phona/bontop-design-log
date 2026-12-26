import * as THREE from 'three';

/**
 * 拾取求交的「指着什么就是什么」口径（2026-12-26 业主裁定：默认只关心吊顶怎么走，空调内机、
 * 管线这类腔内构件等自己打开图层再关心）。
 *
 * three 的 Raycaster 不看 visible——隐藏子树（暖通协调层没开时的内机包络、机电总览没开时的
 * 路线）照样命中；线对象（风口状态发丝线、状态框）默认阈值 1m，指针离线 1m 内都算命中；
 * 再叠上 targetFromIntersects 的类别优先级让吊顶垫底，结果是指着实心吊顶提示的是腔里的空调设备。
 * 这里把命中列表先过一遍，再交给类别优先级：
 * 1. 不可见链路、完全不透明度 0 的面不算命中；
 * 2. 线/点对象只在指针真正压线（偏轴距离内）时才算命中；
 * 3. 挡在最前面的不透明面之后的命中剔除。半透明面不挡——协调层把吊顶降到 0.22 后腔内构件照常
 *    可拾取；画在最上层的诊断标记（depthTest=false）不被遮挡。
 * 嵌装灯具只对吊顶面留容差（PICK_RECESS_TOLERANCE）：沉在吊顶完成面之后的灯具沿用既有「灯具优先」
 * 口径仍可拾取。嵌在别的实心构件里的（镜柜体内的灯带）不放过——指着柜体读到的是柜体。
 */

/** 嵌装灯具沉在吊顶完成面后的最大深度（m）：范围内仍优先于挡它的吊顶面。 */
export const PICK_RECESS_TOLERANCE = 0.15;
/** 共面容差（m）：贴面件（插座面板、风口衬板）与所在面几乎共面，按在前面的算。 */
const PICK_COPLANAR_TOLERANCE = 0.01;
/** 判为遮挡面的最低不透明度；半透明面（协调层吊顶 0.22、内机包络 0.6、玻璃）不挡拾取。 */
const PICK_OCCLUDER_MIN_OPACITY = 0.9;
/** 线/点对象离指针的最大偏轴距离（m）：随距离放大（约 0.35°），近处保底 4mm。 */
const OFF_AXIS_BASE = 0.004;
const OFF_AXIS_PER_M = 0.006;

type PickHit = {
  object: THREE.Object3D;
  distance: number;
  point: THREE.Vector3;
  batchId?: number;
};
/** three r166 的 Object3D 类型上没有 isMesh / isLine / isPoints（只在各子类上），拾取按运行时标记判。 */
type PickObject = THREE.Object3D & { isMesh?: boolean; isLine?: boolean; isPoints?: boolean };

function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const material = (object as { material?: THREE.Material | THREE.Material[] }).material;
  if (!material) return [];
  return Array.isArray(material) ? material : [material];
}

/** 自身与所有祖先都 visible。 */
export function isChainVisible(object: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (current.visible === false) return false;
    current = current.parent;
  }
  return true;
}

/** 完全透明（transparent 且 opacity 0）= 不渲染的面，例如透明隐藏的内机锚点。 */
function isFullyTransparent(object: THREE.Object3D): boolean {
  if (!(object as PickObject).isMesh) return false;
  const materials = materialsOf(object);
  return materials.length > 0 && materials.every((m) => m.transparent && m.opacity <= 0);
}

/** 画在最上层的对象（depthTest=false：构件状态标记、常显标注）不被遮挡，也不遮挡别人。 */
function isAlwaysOnTop(object: THREE.Object3D): boolean {
  const materials = materialsOf(object);
  return materials.length > 0 && materials.every((m) => m.depthTest === false);
}

/** 真正会挡住视线的面：不透明、参与深度测试的网格。线、点、Sprite 与半透明面都不算。 */
function isOpaqueSurface(object: THREE.Object3D): boolean {
  if (!(object as PickObject).isMesh) return false;
  return materialsOf(object).some((m) => (!m.transparent || m.opacity >= PICK_OCCLUDER_MIN_OPACITY) && m.depthTest !== false);
}

function isLineLike(object: THREE.Object3D): boolean {
  const flags = object as PickObject;
  return Boolean(flags.isLine || flags.isPoints);
}

/**
 * 命中对象所属构件的类型：与 targetFromIntersects 同口径——自身没有就沿父链找（灯具的元数据在
 * unit 组上、网格自身没有）；合批件查批次元数据。
 */
function ownerType(hit: PickHit): string | undefined {
  const object = hit.object;
  const data = object.userData;
  if (data?.isSceneBatch) {
    const batchData = (data.batchUserData as Map<number, Record<string, unknown>> | undefined)?.get(hit.batchId ?? -1);
    return batchData?.type as string | undefined;
  }
  let current: THREE.Object3D | null = object;
  while (current) {
    const type = current.userData?.type;
    if (type !== undefined) return String(type);
    current = current.parent;
  }
  return undefined;
}

/** 吊顶面（房间原顶板 + 吊顶分区/框体）：只有它对嵌装灯具留容差。 */
function isCeilingSurface(hit: PickHit): boolean {
  const type = ownerType(hit);
  return type === 'ceiling' || type === 'ceiling_zone_solid';
}

const segmentStart = new THREE.Vector3();
const segmentEnd = new THREE.Vector3();

/**
 * 线/点命中离指针的真实偏轴距离。three 的线求交阈值是世界距离（默认 1m），且 r153 起回报的落点
 * 在射线上而不在线上，判不出「指针压没压线」——按命中的那段线（hit.index）回几何里量。
 * 量不了（没有顶点属性或命中没带 index）返回 undefined，调用方按压线处理。
 */
function lineHitOffset(ray: THREE.Ray, hit: PickHit): number | undefined {
  const object = hit.object as PickObject & THREE.Line;
  const position = object.geometry?.getAttribute?.('position');
  const index = (hit as { index?: number }).index;
  if (!position || index === undefined || index === null) return undefined;
  if (object.isPoints) {
    segmentStart.fromBufferAttribute(position, index);
    object.localToWorld(segmentStart);
    return ray.distanceToPoint(segmentStart);
  }
  if (index + 1 >= position.count) return undefined;
  segmentStart.fromBufferAttribute(position, index);
  segmentEnd.fromBufferAttribute(position, index + 1);
  object.localToWorld(segmentStart);
  object.localToWorld(segmentEnd);
  return Math.sqrt(ray.distanceSqToSegment(segmentStart, segmentEnd));
}

export function filterPickHits<T extends PickHit>(hits: T[], ray: THREE.Ray | undefined): T[] {
  const kept: T[] = [];
  for (const hit of hits) {
    // 缺距离/落点的命中判不了深度，原样保留（不因畸形命中让对象变得点不中）。
    const depthKnown = Number.isFinite(hit.distance);
    if (!isChainVisible(hit.object)) continue;
    if (isFullyTransparent(hit.object)) continue;
    if (depthKnown && ray && isLineLike(hit.object)) {
      const offset = lineHitOffset(ray, hit);
      if (offset !== undefined && offset > OFF_AXIS_BASE + OFF_AXIS_PER_M * hit.distance) continue;
    }
    kept.push(hit);
  }
  let front = Number.POSITIVE_INFINITY;
  let frontCeiling = Number.POSITIVE_INFINITY;
  for (const hit of kept) {
    if (!Number.isFinite(hit.distance) || !isOpaqueSurface(hit.object)) continue;
    if (isCeilingSurface(hit)) {
      if (hit.distance < frontCeiling) frontCeiling = hit.distance;
    } else if (hit.distance < front) {
      front = hit.distance;
    }
  }
  if (!Number.isFinite(front) && !Number.isFinite(frontCeiling)) return kept;
  return kept.filter((hit) => {
    if (isAlwaysOnTop(hit.object)) return true;
    const recess = ownerType(hit) === 'lighting_fixture' ? PICK_RECESS_TOLERANCE : PICK_COPLANAR_TOLERANCE;
    const limit = Math.min(front + PICK_COPLANAR_TOLERANCE, frontCeiling + recess);
    return !(hit.distance > limit);
  });
}
