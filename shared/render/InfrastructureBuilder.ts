import * as THREE from 'three';
import type { ElectricalPoint, PlumbingPoint, WallSide } from '../types.js';
import { buildFixture } from './FixtureFactory.js';
import {
  POINT_FIXTURE_HALF_THICKNESS,
  POINT_WALL_GAP,
  pointPlacementIndex,
  type PointMountHost,
  type PointPlacement,
  type PointPlacementInput,
  type PointWall,
  resolvePointPlacementInWalls,
} from '../point-placement.js';
import { wallFaces } from '../wall-faces.js';
import { buildShowerPreview } from './ShowerPreviewGeometry.js';
import { resolvePlumbingPointHeight, type PlumbingHeightResolution } from '../plumbing-height.js';

export interface InfrastructureInput {
  electrical: ElectricalPoint[];
  plumbing: PlumbingPoint[];
  /** 点位宿主墙索引（id → 折线段 + line_datum）：沿墙点位改调 shared/point-placement.ts 单一解算。 */
  pointWalls?: ReadonlyMap<string, PointWall>;
  /** 家具宿主索引（issue #98 二阶段 S1）：mount / anchor 点位无它即抛错（调用方接线缺陷）；与 buildScene 首帧、DXF、MEP 共用同一解算结果。 */
  mountHosts?: ReadonlyMap<string, PointMountHost>;
  /** 湿区完成面标高；生产首建/刷新必须传，成员地漏顶面按此值对齐。 */
  plumbingHeights?: PlumbingHeightResolution;
}

const FIXTURE_TYPES: Record<string, string> = {
  socket: 'socket',
  switch: 'switch',
  switch_2way: 'switch_2way',
  motion_sensor: 'motion_sensor',
  network: 'network',
  usb: 'usb',
  floor_socket: 'floor_socket',
  strong_panel: 'strong_panel',
  weak_panel: 'weak_panel',
  ac_controller: 'ac_controller',
  // 2026-12-28 内机电源接线盒：吊顶腔内固定布线接线点，无面板不用插头。
  junction_box: 'junction_box',
  faucet: 'faucet',
  faucet_outdoor: 'faucet_outdoor',
  water_supply: 'water_supply',
  pump_reserve: 'pump_reserve',
  toilet: 'toilet',
  shower: 'shower',
  drain: 'drain',
  washer: 'washer',
};

const PANEL_DIMENSIONS: Record<string, { width: number; depth: number; height: number; frontProjection: number }> = {
  // Recipe local z positions place the door slightly behind the nominal body front.
  strong_panel: { width: 0.60, depth: 0.16, height: 1.00, frontProjection: 0.08 },
  weak_panel: { width: 0.45, depth: 0.14, height: 0.75, frontProjection: 0.13 },
};

function styledPart(
  geometry: THREE.BufferGeometry,
  color: number,
  roughness: number,
  partName: string,
  materialRole: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness }));
  mesh.name = partName;
  mesh.userData = { part: partName, materialRole };
  return mesh;
}

function buildWarmWhiteModularElectrical(point: ElectricalPoint): THREE.Group {
  const appearance = point.appearance!;
  const group = new THREE.Group();
  const warmWhite = 0xf3f0e8;
  const warmWhiteInset = 0xe9e6df;
  const graphite = 0x30343a;
  const depth = appearance.projection;

  const backer = styledPart(
    new THREE.BoxGeometry(appearance.faceplate_width - 0.006, appearance.faceplate_height - 0.006, 0.012),
    0xd8d4ca,
    0.72,
    'panel-recessed-backer',
    'fixture_body',
  );
  backer.position.z = -0.006;
  const faceplate = styledPart(
    new THREE.BoxGeometry(appearance.faceplate_width, appearance.faceplate_height, depth),
    warmWhite,
    0.82,
    'warm-white-matte-faceplate',
    'faceplate',
  );
  group.add(backer, faceplate);

  const frontZ = depth / 2 + 0.0015;
  if (appearance.module === 'five_hole_replaceable_usb_c') {
    const socketField = styledPart(new THREE.BoxGeometry(0.066, 0.058, 0.002), warmWhiteInset, 0.86, 'socket-field', 'socket_module');
    socketField.position.set(0, -0.007, frontZ);
    group.add(socketField);
    const openings = [
      [-0.018, -0.001, 0.010, 0.004], [0.018, -0.001, 0.010, 0.004],
      [-0.013, -0.018, 0.005, 0.012], [0.013, -0.018, 0.005, 0.012], [0, -0.028, 0.005, 0.010],
    ] as const;
    for (const [x, y, width, height] of openings) {
      const opening = styledPart(new THREE.BoxGeometry(width, height, 0.002), graphite, 0.74, `receptacle-${group.children.length}`, 'receptacle');
      opening.position.set(x, y, frontZ + 0.002);
      group.add(opening);
    }
    const usbModule = styledPart(new THREE.BoxGeometry(0.032, 0.017, 0.003), 0xdedbd3, 0.84, 'replaceable-usb-c-module', 'replaceable_usb_c');
    usbModule.position.set(0, 0.026, frontZ + 0.001);
    const usbPort = styledPart(new THREE.BoxGeometry(0.014, 0.004, 0.002), graphite, 0.74, 'usb-c-port', 'usb_c');
    usbPort.position.set(0, 0.026, frontZ + 0.003);
    group.add(usbModule, usbPort);
  } else {
    const rocker = styledPart(new THREE.BoxGeometry(0.070, 0.070, 0.004), 0xeeece5, 0.84, 'warm-white-two-way-rocker', 'rocker');
    rocker.position.z = frontZ + 0.002;
    const lowerShadow = styledPart(new THREE.BoxGeometry(0.060, 0.002, 0.0015), 0xc9c5bc, 0.9, 'rocker-lower-shadow', 'rocker_edge');
    lowerShadow.position.set(0, -0.031, frontZ + 0.0045);
    group.add(rocker, lowerShadow);
  }
  return group;
}

/**
 * 点位平面解算（issue #98 第四阶段 S1）：沿墙点位走 shared/point-placement.ts 单一解算器
 * （along 沿折线累计 + 按墙解算的完成面距离 + 侧别法线），**不再本地写「最近段投影 + t clamp」**——
 * clamp 是 sock_weakbox 242mm 静默偏差的机制根源。解算失败（越界/断引用/缺 along）返回诊断，
 * 模型不进场景，由 SceneBuilder 的 placementDiagnostics 通道显形。
 */
function resolveInfrastructure(
  point: PointPlacementInput,
  pointWalls: ReadonlyMap<string, PointWall> | undefined,
  mountHosts?: ReadonlyMap<string, PointMountHost>,
  siblings?: ReadonlyMap<string, PointPlacementInput>,
): { placement: PointPlacement | null; diagnostic?: string } {
  const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
  if (!placement && diagnostic === undefined) {
    return { placement: null, diagnostic: `点位 ${point.id}: 定位解算未返回结果（无诊断）` };
  }
  return { placement, diagnostic };
}

/**
 * 落位并返回诊断（undefined = 已落位；字符串 = 点位解算失败，调用方应丢弃该模型）。
 *
 * 口径（2026-11-07 业主裁定「DXF 迁就 3D 投影」）：先解析出墙线上的 datum 与侧别法线，
 * **再按薄板惯例偏移**（模型线到该面距离 + 墙缝 + 半件厚；2026-11-29 阶段 1 起按墙解算，
 * 全墙 centerline 时 = 0.075m）——与 DXF 出图共用同一解算与同一偏移，施工图与模型从此按
 * 构造同点。
 * mount 柜面点位例外（issue #98 二阶段 S1，Codex 三审 blocking）：datum 已在宿主脸上，
 * 不得再叠加半墙厚；模型中心 = 解算位置（datum + 法线 × face_offset）+ 法线 ×
 * （surface_gap + 半件厚），厚件同墙口径。
 */
function placeModel(
  model: THREE.Group,
  point: PointPlacementInput,
  y: number,
  pointWalls: ReadonlyMap<string, PointWall> | undefined,
  frontProjection = 0,
  /** Recessed box (strong/weak panel): its body sits inside the wall and the door position is tuned by frontProjection, so the thin-panel convention stays. */
  recessed = false,
  mountHosts?: ReadonlyMap<string, PointMountHost>,
  siblings?: ReadonlyMap<string, PointPlacementInput>,
): string | undefined {
  const { placement, diagnostic } = resolveInfrastructure(point, pointWalls, mountHosts, siblings);
  if (diagnostic !== undefined || !placement) return diagnostic ?? `点位 ${point.id}: 定位解算失败`;
  if (placement.kind === 'absolute') {
    // 落位坐标一律取解算结果 placement.x/z：声明绝对点位时它 == point.x/z；anchor 点位
    // 无声明 x/z，坐标来自宿主中心 + offset（issue #98 二阶段 S1）。读 point.x/z 会把
    // anchor 点位误判为“绝对定位缺 x/z”而丢弃。
    model.position.set(placement.x, y, placement.z);
    return undefined;
  }
  const rotation = Math.atan2(placement.normal.x, placement.normal.z);
  const nx = Math.sin(rotation);
  const nz = Math.cos(rotation);
  // A fixture thicker than the wall cannot hang off the wall face under the thin-panel
  // convention: its wall-facing extreme is pushed straight through into the room on the
  // other side (2026-10-26: the toilet marker's tank landed inside the children's room).
  // Anchor such a fixture by its wall-facing extreme, leaving only WALL_GAP to the wall face.
  const towardWall = recessed ? 0 : Math.max(0, -new THREE.Box3().setFromObject(model).min.z);
  if (placement.kind === 'mount') {
    // 柜面挂载（Codex 三审 blocking）：datum 已在宿主脸上（placement.x/z = datum + 法线 ×
    // face_offset），0.075 的墙口径会把模型推出脸面 75mm（sock-vanity 北脸 datum z=4.75
    // 曾落在 4.675）。模型中心 = 解算位置 + 法线 ×（surface_gap + 半件厚）；厚件同墙口径，
    // 背面极值落回脸 + surface_gap。DXF 圈心取解算位置本身（face 点），与模型中心差
    // surface_gap + 半件厚——与起夜灯同口径（NightLightGeometry 灯体亦追加 surface_gap）。
    // 厚件判定阈值（2026-11-29 阶段 1）：mount 点位没有宿主墙（mount 与 wall 声明互斥，
    // 墙厚阈值无从解算），阈值取宿主家具体量（mountHosts 的 depth = 提供安装面的那件实体
    // 的世界向深度）——「比安装载体厚就锚背面极值」同一语义映射到真实载体。挂载解算成功
    // 即宿主有尺寸（pointMountHostBounds 要求 width/depth，缺了早在解算器出诊断）；
    // 现网两处 mount 点位 towardWall ≈ 0.03，旧新阈值（0.12 / 宿主柜深 ≥0.30）下同走薄件
    // 分支，行为不变。
    const mountGap = placement.surfaceGap ?? POINT_WALL_GAP;
    const hostDepth = mountHosts?.get(placement.furnitureId)?.depth;
    if (hostDepth === undefined) {
      return `点位 ${point.id}: mount 宿主 "${placement.furnitureId}" 不在家具宿主索引里（无 depth），厚件阈值解不出（调用方接线缺陷）`;
    }
    const mountOffset = towardWall > hostDepth
      ? mountGap + towardWall - frontProjection
      : mountGap + POINT_FIXTURE_HALF_THICKNESS - frontProjection;
    model.position.set(placement.x + nx * mountOffset, y, placement.z + nz * mountOffset);
    model.rotation.y = rotation;
    return undefined;
  }
  // 沿墙点位：完成面距离取解算器随 placement 暴露的 wallFaceDistance（模型线到 wall_side
  // 面的距离，shared/wall-faces.ts 按宿主墙声明解出，阶段 1 全墙 centerline 时 = 0.06）；
  // 厚件阈值 = 宿主墙 thickness（wallFaces 解出）——阶段 1 下两值与旧全局 WALL_THICKNESS
  // 口径逐值相同。
  const hostWall = pointWalls?.get(placement.wallId);
  if (!hostWall) {
    return `点位 ${point.id}: 宿主墙 "${placement.wallId}" 不在墙索引里（调用方接线缺陷），厚件阈值与薄板偏移解不出`;
  }
  let wallThickness: number;
  try {
    wallThickness = wallFaces(hostWall).thickness;
  } catch (error) {
    return `点位 ${point.id}: 宿主墙 "${placement.wallId}" 厚件阈值解不出：${(error as Error).message}`;
  }
  const offset = towardWall > wallThickness
    ? placement.wallFaceDistance + POINT_WALL_GAP + towardWall - frontProjection
    : placement.wallFaceDistance + POINT_WALL_GAP + POINT_FIXTURE_HALF_THICKNESS - frontProjection;
  model.position.set(placement.datum.x + nx * offset, y, placement.datum.z + nz * offset);
  model.rotation.y = rotation;
  return undefined;
}

function metadata(point: ElectricalPoint | PlumbingPoint, category: 'electrical' | 'plumbing', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    objectId: `${category}:${point.id}`,
    hoverable: true,
    type: category,
    roomId: point.room,
    fixtureType: point.type,
    wallSide: point.wallSide,
    ...('appearance' in point && point.appearance ? {
      appearanceStyle: point.appearance.style,
      module: point.appearance.module,
      faceplate: {
        width: point.appearance.faceplate_width,
        height: point.appearance.faceplate_height,
        projection: point.appearance.projection,
      },
      ...(point.appearance.panel_group ? { panelGroup: point.appearance.panel_group } : {}),
    } : {}),
    ...extra,
  };
}

function buildElectrical(point: ElectricalPoint, pointWalls: ReadonlyMap<string, PointWall> | undefined, mountHosts?: ReadonlyMap<string, PointMountHost>, siblings?: ReadonlyMap<string, PointPlacementInput>): { model: THREE.Group | null; diagnostic?: string } {
  const fixtureType = FIXTURE_TYPES[point.type];
  if (!fixtureType) return { model: null };
  const singlePanel = point.appearance?.style === 'warm_white_matte_modular'
    ? buildWarmWhiteModularElectrical(point)
    : buildFixture(fixtureType);
  if (!singlePanel) return { model: null };
  // 插座 count 是并排86面板数，along 为整组中心；开关 count 是同一面板键数，
  // 网口 count 是同一面板端口数，均不展开。带 panel_group 的床头五孔+USB
  // 已由相邻独立点位组成双联框，count 也不再展开，避免重复画板。
  const panelCount = point.type === 'socket' && !point.appearance?.panel_group && (point.wall || point.mount)
    ? Math.max(1, Math.floor(point.count ?? 1))
    : 1;
  let model: THREE.Group;
  if (panelCount > 1) {
    model = new THREE.Group();
    for (let index = 0; index < panelCount; index++) {
      const panel = singlePanel.clone(true);
      panel.name = `socket-panel-${index + 1}`;
      panel.position.x = (index - (panelCount - 1) / 2) * 0.086;
      panel.traverse((child) => {
        if (child !== panel) child.userData = { ...child.userData, panelIndex: index + 1 };
      });
      model.add(panel);
    }
  } else {
    model = singlePanel;
  }
  const dimensions = PANEL_DIMENSIONS[point.type];
  const panelHeight = dimensions ? (point.body_height ?? point.height ?? dimensions.height) : undefined;
  const mountHeight = dimensions ? (point.mount_height ?? 0) : undefined;
  if (dimensions) {
    model.scale.set(
      (point.width ?? dimensions.width) / dimensions.width,
      panelHeight! / dimensions.height,
      (point.depth ?? dimensions.depth) / dimensions.depth,
    );
  }
  const diagnostic = placeModel(model, point, dimensions ? mountHeight! + panelHeight! / 2 : point.type === 'floor_socket' ? 0.05 : point.height!, pointWalls, dimensions?.frontProjection ?? 0, dimensions !== undefined, mountHosts, siblings);
  if (diagnostic !== undefined) return { model: null, diagnostic };
  model.userData = metadata(point, 'electrical', {
    label: point.type === 'strong_panel' ? '强电箱' : point.type === 'weak_panel' ? '弱电箱' : point.type === 'ac_controller' ? '线控器' : point.type === 'junction_box' ? '接线盒' : undefined,
    status: point.status,
    position_status: point.position_status,
    panelCount,
    mount_height: dimensions ? mountHeight : undefined,
    body_height: dimensions ? panelHeight : undefined,
    recessed: dimensions ? true : undefined,
    developer_reserved: dimensions ? true : undefined,
    dimensions: dimensions ? { width: point.width ?? dimensions.width, depth: point.depth ?? dimensions.depth, height: panelHeight } : undefined,
  });
  model.name = String(model.userData.objectId);
  model.traverse((child) => {
    if (child === model) return;
    child.name = `${model.name}:${child.name || 'part'}`;
  });
  return { model };
}

function buildPlumbing(point: PlumbingPoint, plumbing: readonly PlumbingPoint[], pointWalls: ReadonlyMap<string, PointWall> | undefined, mountHosts?: ReadonlyMap<string, PointMountHost>, siblings?: ReadonlyMap<string, PointPlacementInput>, plumbingHeights?: PlumbingHeightResolution): { model: THREE.Group | null; diagnostic?: string } {
  const fixtureType = FIXTURE_TYPES[point.type];
  if (!fixtureType) return { model: null };
  const placementHeight = resolvePlumbingPointHeight(point, plumbingHeights, mountHosts) ?? (point.type === 'drain' ? 0 : 0.5);
  const drainTopAligned = point.type === 'drain' && plumbingHeights?.heights.has(point.id) === true;
  let model: THREE.Group;
  let diagnostic: string | undefined;
  if (point.type === 'shower' && point.interface?.preview_geometry) {
    // 专用花洒在唯一构建分发点替换通用配方；其它电气/给排水与其它花洒不受影响。
    // 平面只认冷热水口中点解算，组原点贴宿主墙完成面，不走 thin-plate 0.075m 惯例。
    if (!pointWalls) return { model: null, diagnostic: `点位 ${point.id}: 专用花洒缺 pointWalls 解算上下文` };
    try {
      model = buildShowerPreview(point, plumbing, pointWalls).group;
    } catch (error) {
      return { model: null, diagnostic: `点位 ${point.id}: ${error instanceof Error ? error.message : String(error)}` };
    }
  } else {
    // 方形嵌砖隐形地漏（2026-12-09）：声明式 finish 选择专用配方；仍是同一个湿区完成面
    // 高度解算入口，只有配方本体不同（顶面齐平、暗缝下沉、无亮面格栅）。
    const effectiveType = point.type === 'drain' && point.finish === 'invisible_tile'
      ? 'invisible_tile_drain'
      : fixtureType;
    const generic = buildFixture(effectiveType);
    if (!generic) return { model: null };
    model = generic;
    // Blender's shower anchor height is the finished-floor-to-head height. The
    // shared recipe is authored from y=0 to y=1.2, so scale that local recipe to
    // the declared top rather than placing its local origin at the top anchor.
    if (point.type === 'shower') {
      const localBounds = new THREE.Box3().setFromObject(model);
      const localHeight = Math.max(localBounds.max.y - localBounds.min.y, 1e-9);
      const scaleY = Math.max(0, placementHeight) / localHeight;
      model.scale.y = scaleY;
      // Align the recipe's actual lowest point to finished floor, preserving the
      // declared point height as the actual top of the generated fixture.
      diagnostic = placeModel(model, point, -localBounds.min.y * scaleY, pointWalls, 0, false, mountHosts, siblings);
    } else {
      // 声明 height 是安装/接口标高；只有湿区成员地漏把它解释为完成面顶标高，
      // 用配方实际局部最高点反推 group 原点，渲染层不补台阶数。
      const localTop = drainTopAligned ? new THREE.Box3().setFromObject(model).max.y : 0;
      diagnostic = placeModel(model, point, placementHeight - localTop, pointWalls, 0, false, mountHosts, siblings);
    }
  }
  if (diagnostic !== undefined) return { model: null, diagnostic };
  const pumpReserve = point.type === 'pump_reserve';
  const waterEntry = point.type === 'water_supply';
  const dedicatedShower = point.type === 'shower' && point.interface?.preview_geometry !== undefined;
  model.userData = metadata(point, 'plumbing', {
    placementHeight,
    heightMeaning: dedicatedShower ? 'preview_geometry_declared_from_finished_floor' : point.type === 'shower' ? 'finished_floor_to_shower_head' : drainTopAligned ? 'wet_floor_top_elevation' : pumpReserve ? 'reserve_envelope_center_elevation' : 'fixture_origin_elevation',
    ...(pumpReserve ? {
      label: '增压泵预留位',
      reserve_only: true,
      inspectionLayer: 'pump-reserve',
      inspectionVisibleOnly: true,
      dimensions: { width: 0.30, height: 0.20, depth: 0.25 },
    } : {}),
    ...(waterEntry ? {
      label: '入户阀件锚点',
      inspectionLayer: 'water-entry',
      inspectionVisibleOnly: true,
      dimensions: { width: 0.40, height: 0.50, depth: 0.18 },
    } : {}),
  });
  if (pumpReserve || waterEntry) model.visible = false;
  model.name = String(model.userData.objectId);
  model.traverse((child) => {
    if (child === model) return;
    child.name = `${model.name}:${child.name || 'part'}`;
  });
  return { model };
}

export interface InfrastructureBuildResult {
  electrical: THREE.Group[];
  plumbing: THREE.Group[];
  objects: THREE.Group[];
  /**
   * 点位定位解算诊断（issue #98 S1）：沿墙点位 along 越界/断引用/缺声明时不进场景，
   * 逐条显形——替代原先「投影超段就悄悄钳到端点」的静默位移（sock_weakbox 242mm）。
   */
  placementDiagnostics: string[];
}

export function buildInfrastructure(input: InfrastructureInput): InfrastructureBuildResult {
  const placementDiagnostics: string[] = [];
  const electrical: THREE.Group[] = [];
  const plumbing: THREE.Group[] = [];
  // along_host 宿主查找用：同批点位索引（电气 + 给排水各一份来源，id 唯一）。
  const siblings = pointPlacementIndex([...input.electrical, ...input.plumbing]);
  for (const point of input.electrical) {
    const built = buildElectrical(point, input.pointWalls, input.mountHosts, siblings);
    if (built.diagnostic !== undefined) placementDiagnostics.push(built.diagnostic);
    if (built.model) electrical.push(built.model);
  }
  for (const point of input.plumbing) {
    const built = buildPlumbing(point, input.plumbing, input.pointWalls, input.mountHosts, siblings, input.plumbingHeights);
    if (built.diagnostic !== undefined) placementDiagnostics.push(built.diagnostic);
    if (built.model) plumbing.push(built.model);
  }
  return { electrical, plumbing, objects: [...electrical, ...plumbing], placementDiagnostics };
}

export interface OpeningMarkerSpec {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  kind: string;
}

export function buildOpeningMarker(spec: OpeningMarkerSpec): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({
    color: spec.kind.includes('door') ? 0x3b82f6 : 0x93c5fd,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.width, spec.height), material);
  mesh.position.set(spec.x, spec.y, spec.z);
  if (Math.abs(spec.z) > Math.abs(spec.x)) mesh.rotation.y = Math.PI;
  return mesh;
}
