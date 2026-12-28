import * as THREE from 'three';
import type { HvacAnchor, HvacTerminal, ProjectRenderFactsProjection, Vec3 } from '../types.js';
import { buildHvacEntityDescriptors, type HvacBuilderSources, type HvacEntityDescriptor } from './HvacBuilder.js';
import { hvacDirectionRotation } from '../hvac-outdoor.js';
import {
  WHITE_LINEAR_LOUVER_FRAME,
  WHITE_LINEAR_LOUVER_FRAME_DEPTH,
  WHITE_LINEAR_LOUVER_GAP,
  WHITE_LINEAR_LOUVER_SEAM,
  WHITE_LINEAR_LOUVER_SHADOW_COLOR,
  WHITE_LINEAR_LOUVER_SLAT_DEPTH,
  whiteLinearLouverSlatArea,
  whiteLinearSlatCount,
} from '../hvac-louver.js';

const STATUS_COLOR: Record<HvacAnchor['status'], number> = {
  confirmed: 0x38bdf8,
  inferred: 0xf59e0b,
  pending: 0x94a3b8,
};

export interface HvacEntityIndex {
  equipment: Map<string, THREE.Object3D>;
  terminals: Map<string, THREE.Object3D>;
  all: Map<string, THREE.Object3D>;
}

export interface HvacGeometryBuildResult {
  index: HvacEntityIndex;
  descriptors: HvacEntityDescriptor[];
  /**
   * anchor 解析失败诊断（issue #98 S1，E7）：空 = 全部实体都落进场景。非空时实体数会小于
   * 声明数——调用方必须把它上浮到 placementDiagnostics 通道显形，禁止静默少件。
   */
  diagnostics: string[];
}

function metadata(object: THREE.Object3D, type: 'hvac_equipment' | 'hvac_terminal', descriptor: HvacEntityDescriptor, extra: Record<string, unknown> = {}): void {
  object.name = descriptor.objectId;
  object.userData = {
    ...object.userData,
    type,
    objectId: descriptor.objectId,
    reason: descriptor.source.reason,
    status: descriptor.status,
    system: descriptor.system,
    ...(descriptor.dimensions ? { dimensions: descriptor.dimensions } : {}),
    ...(descriptor.direction !== undefined ? { direction: descriptor.direction } : {}),
    ...(descriptor.fan_layers !== undefined ? { fan_layers: descriptor.fan_layers } : {}),
    ...(descriptor.bottom_y !== undefined ? { bottom_y: descriptor.bottom_y } : {}),
    ...extra,
  };
}

function buildAnchorGeometry(descriptor: HvacEntityDescriptor): THREE.Object3D {
  const anchor = descriptor.source as HvacAnchor;
  const isOutdoor = anchor.ref?.source === 'outdoor';
  const isIndoor = anchor.ref?.source === 'ceiling';
  if (isOutdoor && !descriptor.dimensions) throw new Error(`hvac outdoor ${descriptor.objectId}: 缺少声明尺寸，禁止写死包络`);
  const geometry = isOutdoor
    ? new THREE.BoxGeometry(descriptor.dimensions!.width, descriptor.dimensions!.height, descriptor.dimensions!.depth)
    : isIndoor
      ? new THREE.BoxGeometry(0.8, 0.12, 0.5)
      : new THREE.BoxGeometry(0.12, 0.12, 0.12);
  // 2026-12-16 侧长底短排查：内机/取电 anchor 是吊顶内辅助实体，状态色（confirmed 天蓝）会透过风槽读成蓝色方块；透明隐藏（吊顶内设备不外露；visible 保持 true 供图层开关/导出语义），外机保留状态色显示。
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: isOutdoor ? 0xd8d8d2 : 0x3a3a3a, roughness: 0.55 }));
  mesh.castShadow = isOutdoor && anchor.status === 'confirmed';
  if (!isOutdoor) { const m = mesh.material as THREE.MeshStandardMaterial; m.transparent = true; m.opacity = 0; m.depthWrite = false; return mesh; }
  // 外机正面（本地 +z，direction 旋转决定实际朝向）按 fan_layers 画上下风扇圆盘+网罩环，
  // 双层外机在模型里可辨认，不再是一块无方向色块。
  const group = new THREE.Group();
  group.add(mesh);
  const { width, depth, height } = descriptor.dimensions!;
  const layers = Math.max(1, Math.floor(descriptor.fan_layers ?? 1));
  const fanMat = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.7 });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a3, roughness: 0.6 });
  for (let i = 0; i < layers; i++) {
    const cy = -height / 2 + (height / layers) * (i + 0.5);
    const r = Math.min(width, height / layers) * 0.38;
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.02, 40), fanMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(0, cy, depth / 2 + 0.005);
    group.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 8, 40), ringMat);
    ring.position.set(0, cy, depth / 2 + 0.016);
    group.add(ring);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.18, r * 0.18, 0.03, 24), ringMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(0, cy, depth / 2 + 0.01);
    group.add(hub);
  }
  return group;
}

function frameOutline(width: number, height: number, depth: number, material: THREE.Material): THREE.Group {
  const frame = new THREE.Group();
  const t = 0.02;
  const horizontal = new THREE.BoxGeometry(width, t, depth);
  const vertical = new THREE.BoxGeometry(t, Math.max(0, height - 2 * t), depth);
  for (const [geo, x, y] of [
    [horizontal, 0, height / 2 - t / 2],
    [horizontal, 0, -height / 2 + t / 2],
    [vertical, width / 2 - t / 2, 0],
    [vertical, -width / 2 + t / 2, 0],
  ] as const) {
    const bar = new THREE.Mesh(geo, material);
    bar.position.set(x, y, 0);
    frame.add(bar);
  }
  return frame;
}

function statusFrame(width: number, height: number, material: THREE.Material): THREE.LineSegments {
  const w = width / 2 + 0.005;
  const h = height / 2 + 0.005;
  const corners = [
    new THREE.Vector3(-w, -h, 0.012), new THREE.Vector3(w, -h, 0.012),
    new THREE.Vector3(w, -h, 0.012), new THREE.Vector3(w, h, 0.012),
    new THREE.Vector3(w, h, 0.012), new THREE.Vector3(-w, h, 0.012),
    new THREE.Vector3(-w, h, 0.012), new THREE.Vector3(-w, -h, 0.012),
  ];
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(corners), material);
}

function statusHairline(width: number, height: number, material: THREE.Material, z = 0.011): THREE.LineSegments {
  // DEC-2026-10-07-R03：linear_slot 功能段的状态提示从整框方框改为槽内贴边发丝线，
  // 保留 inferred/pending 的颜色语义，不再把风口读成孤立矩形。
  const w = width / 2 - 0.004;
  const h = height / 2 - 0.004;
  const corners = [
    new THREE.Vector3(-w, -h, z), new THREE.Vector3(w, -h, z),
    new THREE.Vector3(w, -h, z), new THREE.Vector3(w, h, z),
    new THREE.Vector3(w, h, z), new THREE.Vector3(-w, h, z),
    new THREE.Vector3(-w, h, z), new THREE.Vector3(-w, -h, z),
  ];
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(corners), material);
}

/**
 * 白色线型风口（white_linear_louver）画法，口径常数在 shared/hvac-louver.ts。
 * 四边窄白框 + 白叶为主 + 叶间阴影缝：叶片是薄片，缝里与框内分界缝里透出的是中灰底板（不是叶片背面），
 * 窄白框压住底板边缘——不露底、不出黑线、不成深灰格栅。2026-12-26 业主「一长条的百叶很丑，照参考图改」。
 */
function buildWhiteLinearLouver(width: number, height: number, white: THREE.Material): THREE.Group {
  // 叶片一律顺长边：窄长槽（高 > 宽，如底面 80 宽的线槽）按「长边为 x」建好后转 90°，
  // 否则叶片排成一排排短横条（梯格），不像线型风口。四边框对称，整体转不影响外沿。
  if (height > width) {
    const transposed = buildWhiteLinearLouver(height, width, white);
    transposed.rotation.z = Math.PI / 2;
    return transposed;
  }
  const group = new THREE.Group();
  const [innerW, innerH] = [width - 2 * WHITE_LINEAR_LOUVER_FRAME, height - 2 * WHITE_LINEAR_LOUVER_FRAME];
  const [slatW, slatH] = whiteLinearLouverSlatArea(width, height);
  const shadow = new THREE.MeshStandardMaterial({ color: WHITE_LINEAR_LOUVER_SHADOW_COLOR, roughness: 0.95 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(innerW, innerH, 0.008), shadow);
  back.position.z = -0.005;
  group.add(back);
  const slatCount = whiteLinearSlatCount(slatH);
  const pitch = slatH / slatCount;
  const slatGeometry = new THREE.BoxGeometry(slatW, pitch - WHITE_LINEAR_LOUVER_GAP, WHITE_LINEAR_LOUVER_SLAT_DEPTH);
  for (let i = 0; i < slatCount; i++) {
    const slat = new THREE.Mesh(slatGeometry, white);
    slat.position.set(0, -slatH / 2 + pitch * (i + 0.5), 0.004);
    group.add(slat);
  }
  // 四边窄白框：后沿与底板齐平（z −0.005），前沿比叶片凸 5mm。
  const horizontal = new THREE.BoxGeometry(width, WHITE_LINEAR_LOUVER_FRAME, WHITE_LINEAR_LOUVER_FRAME_DEPTH);
  const vertical = new THREE.BoxGeometry(WHITE_LINEAR_LOUVER_FRAME, height - 2 * WHITE_LINEAR_LOUVER_FRAME, WHITE_LINEAR_LOUVER_FRAME_DEPTH);
  const frameZ = -0.005 + WHITE_LINEAR_LOUVER_FRAME_DEPTH / 2;
  for (const [geometry, x, y] of [
    [horizontal, 0, height / 2 - WHITE_LINEAR_LOUVER_FRAME / 2],
    [horizontal, 0, -height / 2 + WHITE_LINEAR_LOUVER_FRAME / 2],
    [vertical, width / 2 - WHITE_LINEAR_LOUVER_FRAME / 2, 0],
    [vertical, -width / 2 + WHITE_LINEAR_LOUVER_FRAME / 2, 0],
  ] as const) {
    const bar = new THREE.Mesh(geometry, white);
    bar.position.set(x, y, frameZ);
    group.add(bar);
  }
  return group;
}

/** 半宽 × 半高的矩形发丝线（状态提示用），贴在 z 平面。 */
function perimeterLine(halfWidth: number, halfHeight: number, z: number, material: THREE.Material): THREE.LineSegments {
  const corners = [
    new THREE.Vector3(-halfWidth, -halfHeight, z), new THREE.Vector3(halfWidth, -halfHeight, z),
    new THREE.Vector3(halfWidth, -halfHeight, z), new THREE.Vector3(halfWidth, halfHeight, z),
    new THREE.Vector3(halfWidth, halfHeight, z), new THREE.Vector3(-halfWidth, halfHeight, z),
    new THREE.Vector3(-halfWidth, halfHeight, z), new THREE.Vector3(-halfWidth, -halfHeight, z),
  ];
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(corners), material);
}

function terminalHeight(terminal: HvacTerminal): number {
  return terminal.grille_height ?? (terminal.system === 'return_air' ? 0.25 : 0.15);
}

function buildTerminalGeometry(terminal: HvacTerminal): THREE.Group {
  const mountFace = terminal.mount_face ?? 'bottom';
  const group = new THREE.Group();
  // DEC-2026-10-05-R16：通长隐藏式风槽黑色内衬定制（matte_black），默认仍为浅灰塑料百叶。
  const dark = terminal.finish === 'matte_black';
  // white_louver_black_slot 已退役（2026-12-16 白框黑线）；2026-12-17 业主改参考图第二款
  // 白色线型风口（white_linear_louver）：画法见 buildWhiteLinearLouver（2026-12-26 改四边窄白框 +
  // 白叶为主细影缝、叶片顺长边；取代此前「极窄横栅细密 150mm 高约 13 条」的厚叶斜置画法），
  // 不是宽叶百叶、不是 4–5 条粗线、不是黑框整面黑槽。
  // 2026-12-26 业主「一长条的百叶很丑，照参考图改」：画法改 buildWhiteLinearLouver（四边窄白框 +
  // 白叶为主细影缝），不再用厚叶斜置；本文件只留非白色款的老画法。
  const whiteLouver = terminal.finish === 'white_louver_black_slot';
  const whiteLinear = terminal.finish === 'white_linear_louver';
  // white_abs_matte：底面短回风口全白哑光 ABS，槽底不涂黑、融入白顶（2026-12-16 侧长底短）。
  const whiteAbs = terminal.finish === 'white_abs_matte';
  const blackTray = dark || whiteLouver;
  const body = new THREE.MeshStandardMaterial({ color: whiteAbs ? 0xf7f7f5 : blackTray ? 0x141414 : 0xf5f5f5, roughness: dark ? 0.85 : 0.9 });
  const frame = new THREE.MeshStandardMaterial({ color: dark ? 0x26262a : whiteLouver || whiteLinear || whiteAbs ? 0xf7f7f5 : 0xd4d4d4, roughness: dark ? 0.75 : 0.7 });
  const statusLine = new THREE.LineBasicMaterial({ color: STATUS_COLOR[terminal.status] });
  const linearSlot = terminal.render_style === 'linear_slot';
  if (terminal.kind === 'unit_panel') {
    // 内机底面板本体（2026-12-25 体验方案，尺寸推算、厂家模板未核）：全白哑光平板 + 同色窄边框，
    // 下出条/回风格栅由各自功能终端画在面板面上；面板不画状态线/状态框，避免读成检修口。
    const panelWidth = terminal.length ?? 0.6;
    const panelHeight = terminal.grille_height ?? 1.0;
    group.add(new THREE.Mesh(new THREE.BoxGeometry(panelWidth, panelHeight, 0.015), body));
    group.add(frameOutline(panelWidth, panelHeight, 0.018, frame));
  } else if (terminal.system === 'access') {
    // DEC-2026-10-27-R03：检修口按 length×grille_height 出尺寸（缺省 0.45×0.42 保持旧行为）；
    // 框线即面板缝（平时可见的缝）+ 状态框（inferred 琥珀 = 暂定、待厂家图终核）。
    const panelWidth = terminal.length ?? 0.45;
    const panelHeight = terminal.grille_height ?? 0.42;
    group.add(new THREE.Mesh(new THREE.BoxGeometry(panelWidth, panelHeight, 0.015), body));
    group.add(frameOutline(panelWidth, panelHeight, 0.02, frame));
    group.add(statusFrame(panelWidth, panelHeight, statusLine));
    // 注意：开合不靠 noBatch（合批检查只看单个 mesh 的 userData，组上标 noBatch 无效）；
    // 点口开合走 batcher.setUnitVisible（合批 unit 级显隐）+ 组 visible 双通道，合批与否都能单改。
  } else if (linearSlot && whiteLinear) {
    // 白色线型风口：四边窄白框 + 白叶为主。功能段的状态发丝线藏在框内分界缝里（凹在白框后面，
    // 正对口才看得见），不画在白框前沿——那会在白框上描一圈色线，参考图的框是干净的白边。
    const width = terminal.length ?? 0.9;
    const height = terminalHeight(terminal);
    group.add(buildWhiteLinearLouver(width, height, frame));
    if (terminal.kind !== 'decorative_louver') {
      const inset = WHITE_LINEAR_LOUVER_FRAME + WHITE_LINEAR_LOUVER_SEAM / 2;
      group.add(perimeterLine(width / 2 - inset, height / 2 - inset, 0, statusLine));
    }
  } else if (linearSlot) {
    // DEC-2026-10-07-R03：通长线性槽——满长连续叶片、无成品外框；功能段留槽内贴边状态发丝线，
    // 装饰段（kind=decorative_louver，背板封闭无风道）不画任何状态线。
    const width = terminal.length ?? 0.9;
    const height = terminalHeight(terminal);
    const back = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.01), body);
    back.position.z = -0.008;
    group.add(back);
    // white_abs_matte 底面回风格栅细密口径：42 面板回风高 0.84 若按粗栅只剩 7 根，
    // 读成大空格子框、误导面板观感判断（2026-12-25 体验方案截图验收发现）。
    const fineSlats = whiteAbs;
    const slatCount = fineSlats ? Math.max(10, Math.min(40, Math.round(height / 0.021))) : Math.max(3, Math.min(7, Math.round(height / 0.04)));
    const usable = height - (fineSlats ? 0.02 : 0.024);
    for (let i = 0; i < slatCount; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(width, fineSlats ? 0.0045 : 0.012, fineSlats ? 0.012 : 0.03), frame);
      slat.position.set(0, usable / 2 - (usable / (slatCount - 1)) * i, 0.004);
      slat.rotation.x = fineSlats ? 0.15 : 0.45;
      group.add(slat);
    }
    for (const endX of [-(width / 2), width / 2]) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.016, height, 0.018), frame);
      cap.position.set(endX, 0, 0.002);
      group.add(cap);
    }
    if (terminal.kind !== 'decorative_louver') group.add(statusHairline(width, height, statusLine));
  } else if (whiteLinear) {
    // 成品面板式（render_style 缺省 panel）的白色线型风口同一画法，另加状态框（工程视图）。
    const width = terminal.length ?? (terminal.system === 'return_air' ? 0.6 : 0.8);
    const height = terminalHeight(terminal);
    group.add(buildWhiteLinearLouver(width, height, frame));
    group.add(statusFrame(width, height, statusLine));
  } else {
    const width = terminal.length ?? (terminal.system === 'return_air' ? 0.6 : 0.8);
    const height = terminalHeight(terminal);
    const back = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.01), body);
    back.position.z = -0.008;
    group.add(back);
    const step = height / 5;
    for (let i = 1; i <= 4; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(width - 0.04, 0.012, 0.03), frame);
      slat.position.set(0, height / 2 - step * i, 0.004);
      slat.rotation.x = 0.45;
      group.add(slat);
    }
    group.add(frameOutline(width, height, 0.02, frame));
    group.add(statusFrame(width, height, statusLine));
  }
  if (mountFace === 'east') group.rotation.y = Math.PI / 2;
  else if (mountFace === 'west') group.rotation.y = -Math.PI / 2;
  else if (mountFace === 'north') group.rotation.y = Math.PI;
  else if (mountFace === 'bottom') group.rotation.x = Math.PI / 2;
  return group;
}

function addDescriptor(root: THREE.Group, descriptor: HvacEntityDescriptor, index: HvacEntityIndex): void {
  const object = descriptor.kind === 'anchor'
    ? buildAnchorGeometry(descriptor)
    : buildTerminalGeometry(descriptor.source as HvacTerminal);
  object.position.set(descriptor.position.x, descriptor.position.y, descriptor.position.z);
  if (descriptor.direction !== undefined) object.rotation.y = hvacDirectionRotation(descriptor.direction);
  const source = descriptor.source as HvacTerminal;
  const anchor = descriptor.source as HvacAnchor;
  metadata(object, descriptor.kind === 'anchor' ? 'hvac_equipment' : 'hvac_terminal', descriptor, descriptor.kind === 'terminal'
    ? { mount_face: source.mount_face ?? 'bottom', render_style: source.render_style ?? 'panel', decorative: source.kind === 'decorative_louver', ...(source.serves_unit ? { serves_unit: source.serves_unit } : {}) }
    : { hvacKind: anchor.ref?.source === 'outdoor' ? 'outdoor' : anchor.ref?.source === 'ceiling' ? 'indoor' : 'power' });
  let partIndex = 0;
  object.traverse((child) => {
    if (child === object) return;
    child.name = `${descriptor.objectId}:part:${partIndex++}`;
  });
  root.add(object);
  const target = descriptor.kind === 'anchor' ? index.equipment : index.terminals;
  target.set(descriptor.objectId, object);
  index.all.set(descriptor.objectId, object);
}

export function buildHvacGeometry(
  root: THREE.Group,
  projection: ProjectRenderFactsProjection | undefined,
  sources: HvacBuilderSources = { ceiling: [], electrical: [], outdoor: [] },
): HvacGeometryBuildResult {
  const index: HvacEntityIndex = { equipment: new Map(), terminals: new Map(), all: new Map() };
  const diagnostics: string[] = [];
  if (projection?.hvac.status !== 'implemented') return { index, descriptors: [], diagnostics };
  const descriptors = buildHvacEntityDescriptors(projection.hvac.planId, projection.hvac.diagram, sources, diagnostics);
  const entitiesRoot = new THREE.Group();
  entitiesRoot.name = 'HVAC_CONFIRMED_ENTITIES';
  root.add(entitiesRoot);
  for (const descriptor of descriptors) addDescriptor(entitiesRoot, descriptor, index);
  return { index, descriptors, diagnostics };
}

// issue #98 S1（E7）：原 `expectedHvacGeometryIds`（本文件内的重复包装，默认空 sources、
// 无调用方）已删——期望集单一实现在 shared/render/HvacBuilder.ts 的 expectedHvacExportIds，
// 且必须显式传完整 sources（默认空源只产出 34 个 id，见那里的注释）。

export type HvacGeometryPosition = Vec3;
