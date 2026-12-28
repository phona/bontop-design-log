import type {
  ElectricalLintIssue,
  ElectricalPoint,
  ElectricalTopology,
  FurnishingsYaml,
  ResolvedLayout,
} from './types.js';
import * as THREE from 'three';
import { pointPlacementIndex, resolvePointPlacementInWalls, POINT_WALL_GAP, POINT_FIXTURE_HALF_THICKNESS, type PointPlacement } from './point-placement.js';
import { buildPlacementIndexes } from './placement-indexes.js';
import { derivePointCircuits } from './point-circuits.js';
import { doorSwingGeometry, doorSwingObbs } from './penetration/envelopes.js';
import { satOverlap, type Obb } from './penetration/obb.js';
import { lintPointDuctExclusions } from './point-duct-exclusion.js';

const LIGHT_TYPES = new Set(['ceiling_light', 'pendant', 'dome', 'wall_lamp', 'downlight', 'led_strip', 'track_light', 'night_light']);
const PANEL_TYPES = new Set(['strong_panel', 'weak_panel']);
const ORDINARY_POWER_TYPES = new Set(['socket', 'usb', 'floor_socket']);
// 2026-12-28 内机电源接线盒（junction_box）：固定布线的负载接线点，可作 hvac_power 等
// 专用回路成员（不加进 ORDINARY_POWER_TYPES——普通插座回路的「全员插座」规则与 ≤30mA
// RCD 规则都不该被接线盒触发）。
const POWERABLE_TYPES = new Set([...ORDINARY_POWER_TYPES, ...LIGHT_TYPES, 'motion_sensor', 'junction_box']);
// 2026-12-11 玄关感应开灯：感应器是照明回路的控制件（约 2–3W 负载、取自所控灯具同一回路的常火），
// 不是灯具本身。lighting_member_not_light 对它豁免——豁免只及控制件，插座/面板等非灯具仍照常报错。
const CONTROL_DEVICE_TYPES = new Set(['motion_sensor']);
const PANEL_KINDS = new Set(['strong', 'weak']);
const TOPOLOGY_STATUSES = new Set(['confirmed', 'proposed', 'pending']);

// ── 2026-10 电气规范 lint 的三个新规则（全部 warning 起步，不进入 error 门禁）──
// (a) GB 55038-2025 第 7.4.3-1：所有电源插座回路应装设额定剩余动作电流不超过 30mA 的 RCD。
//     breaker 字段是自由文本（"C16A+漏保"/"C32A+漏保（proposed，待厂家配电图）"），
//     因此用"是否出现 ≤30mA / 漏保 / RCBO / RCD 字样"做机器可核验的弱判据。
const SOCKET_TYPES = ORDINARY_POWER_TYPES;
const RCD_DECLARATION = /≤?\s*30\s*mA|漏保|RCBO|RCD/i;
// (b) GB 55038-2025 第 7.4.5：卫生间插座应加防溅（防水）措施；两个卫浴间按 room 字段识别。
const BATH_ROOMS = new Set(['master_bath', 'guest_bath']);
const SPLASH_BOX_DECLARATION = /防溅|防水盒/;
// (c) config/house.yaml 智能家居条目承诺"智能开关零线"，但电气 schema 长期无 neutral 字段、
//     点位 note 也不写零线 → 机器无法核验。开关点位必须显式声明 neutral 口径
//     （`neutral: true/false`，或 note 里写"零线/中性线/neutral"）。
const SWITCH_TYPES = new Set(['switch', 'switch_2way']);
const NEUTRAL_DECLARATION = /零线|中性线|neutral/i;
// (d) 2026-10-17 review 盲区加固：同坐标强电点位重叠（曾漏检 ac_panel_dining 与 switch_corridor
//     同落 (7.20,4.10) h1.3）。判据：同 room、平面距离 <0.05m、|height 差| <0.15m、双方均为强电类型。
//     豁免：① 弱电（network/weak_panel）与强电同位双联是既有设计口径（强电集合本就不含弱电，此处双保险）；
//     ② appearance.panel_group.id 相同 = 已声明的 86mm 双联面板（同组两位不是重叠错误）。
const STRONG_POWER_TYPES = new Set(['socket', 'switch', 'switch_2way', 'ac_controller', 'night_light', 'floor_socket', 'junction_box']);
const WEAK_COLOCATION_TYPES = new Set(['network', 'weak_panel']);
const POINT_COLLISION_PLANAR_M = 0.05;
const POINT_COLLISION_HEIGHT_M = 0.15;
// (e) 2026-10-17 review 盲区加固："furnishings 有 ceiling_light 预算行、electrical.yaml 无该房间任何
//     照明点位"（生活阳台复发过一次）。count>0 的 ceiling_light 行（count 缺省=1，与
//     ProjectCatalog.getFurnishingCounts 的 `count ?? 1` 同口径）要求该房间至少一个照明类点位。
//     照明集合取五类常用顶面/低位照明；wall_lamp/led_strip/track_light 不满足本检查（按 review 规格收敛）。
const FURNISHING_LIGHT_POINT_TYPES = new Set(['dome', 'downlight', 'pendant', 'ceiling_light', 'night_light']);

function distanceToSegment(point: { x: number; z: number }, segment: { x1: number; z1: number; x2: number; z2: number }): number {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared <= 1e-12) return Math.hypot(point.x - segment.x1, point.z - segment.z1);
  const t = Math.max(0, Math.min(1, ((point.x - segment.x1) * dx + (point.z - segment.z1) * dz) / lengthSquared));
  return Math.hypot(point.x - (segment.x1 + t * dx), point.z - (segment.z1 + t * dz));
}

// 86 面板与门扇扫掠是跨对象关系：点位自己守不住“门打开会不会挡住它”，
// 因此由电气 lint 统一执法。几何沿用 3D 的薄板惯例与门扇单一实现，避免
// “图上看着在墙上、实际门一开就盖住”的静默失效（2026-12-03 儿童房 review）。
const DOOR_SWEEP_PANEL_TYPES = new Set(['socket', 'switch', 'switch_2way', 'ac_controller']);
const DOOR_SWEEP_WEDGES = 36;
const PANEL_HALF_WIDTH = 0.043;
const PANEL_HALF_HEIGHT = 0.043;
const PANEL_HALF_DEPTH = 0.010;

function electricalPanelObb(point: ElectricalPoint, placement: PointPlacement): Obb | null {
  if (typeof point.height !== 'number' || !Number.isFinite(point.height)) return null;
  if (placement.kind === 'wall') {
    // 与 InfrastructureBuilder.placeModel 同一薄板口径：完成面 + 墙缝 + 半件厚。
    const offset = placement.wallFaceDistance + POINT_WALL_GAP + POINT_FIXTURE_HALF_THICKNESS;
    return {
      center: new THREE.Vector3(
        placement.datum.x + placement.normal.x * offset,
        point.height,
        placement.datum.z + placement.normal.z * offset,
      ),
      axes: [
        new THREE.Vector3(placement.normal.z, 0, -placement.normal.x),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(placement.normal.x, 0, placement.normal.z),
      ],
      half: [PANEL_HALF_WIDTH, PANEL_HALF_HEIGHT, PANEL_HALF_DEPTH],
    };
  }
  if (placement.kind === 'absolute') {
    return {
      center: new THREE.Vector3(placement.x, point.height, placement.z),
      axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
      half: [PANEL_HALF_WIDTH, PANEL_HALF_HEIGHT, PANEL_HALF_DEPTH],
    };
  }
  if (placement.kind === 'mount') {
    // 与 InfrastructureBuilder 的柜面薄件分支一致：脸面 + surface_gap + 半件厚。
    const offset = (placement.surfaceGap ?? POINT_WALL_GAP) + POINT_FIXTURE_HALF_THICKNESS;
    return {
      center: new THREE.Vector3(
        placement.x + placement.normal.x * offset,
        point.height,
        placement.z + placement.normal.z * offset,
      ),
      axes: [
        new THREE.Vector3(placement.normal.z, 0, -placement.normal.x),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(placement.normal.x, 0, placement.normal.z),
      ],
      half: [PANEL_HALF_WIDTH, PANEL_HALF_HEIGHT, PANEL_HALF_DEPTH],
    };
  }
  return null;
}

export interface ElectricalLintContext {
  layout?: ResolvedLayout;
  suppressedWallIds?: string[];
  furnishings?: FurnishingsYaml;
}

export function lintElectricalTopology(
  topology: ElectricalTopology,
  points: ElectricalPoint[],
  context: ElectricalLintContext = {},
): {
  errors: ElectricalLintIssue[];
  warnings: ElectricalLintIssue[];
  counts: {
    errors: number;
    warnings: number;
    circuits: number;
    controls: number;
    coveredPoints: number;
    uncoveredPoints: number;
    /** 附加字段（既有字段语义不变）：按 code 汇总的 issue 数，便于按规则统计命中量。 */
    byCode: Record<string, number>;
  };
} {
  const errors: ElectricalLintIssue[] = [];
  const warnings: ElectricalLintIssue[] = [];
  const pointMap = new Map(points.map((point) => [point.id, point]));
  const issue = (level: 'error' | 'warning', code: string, message: string, id?: string) => (level === 'error' ? errors : warnings).push({ level, code, message, ...(id ? { id } : {}) });
  // 点位 → 回路 单一派生（issue #98 S3，shared/point-circuits.ts）：成员关系只住
  // member_point_ids，point_uncovered / coveredPoints / 控制目标校验全部读它。
  const derived = derivePointCircuits(topology);
  const covered = derived.memberCircuits;
  // 重复成员（同一点位进两条回路）用累加集合查：derived 的 map 已预填全部成员，
  // 直接 has() 会把每个合法成员都判成重复。
  const seenMembers = new Set<string>();

  const panelIds = new Set<string>();
  for (const panel of topology.panels) {
    if (panelIds.has(panel.id)) issue('error', 'duplicate_panel', `Duplicate panel ${panel.id}`, panel.id);
    panelIds.add(panel.id);
    if (!PANEL_KINDS.has(panel.kind)) issue('error', 'invalid_panel_kind', `Panel ${panel.id} has invalid kind ${panel.kind}`, panel.id);
    if (!TOPOLOGY_STATUSES.has(panel.status)) issue('error', 'invalid_panel_status', `Panel ${panel.id} has invalid status ${panel.status}`, panel.id);
    const point = pointMap.get(panel.source_point_id);
    if (!point) issue('error', 'unknown_panel_point', `Panel ${panel.id} references unknown source point ${panel.source_point_id}`, panel.id);
    else if (!PANEL_TYPES.has(point.type) || point.type !== `${panel.kind}_panel`) issue('error', 'invalid_panel_kind', `Panel ${panel.id} source point ${panel.source_point_id} is not a ${panel.kind}_panel`, panel.id);
  }
  const circuitIds = new Set<string>();
  for (const circuit of topology.circuits) {
    if (circuitIds.has(circuit.id)) issue('error', 'duplicate_circuit', `Duplicate circuit ${circuit.id}`, circuit.id);
    circuitIds.add(circuit.id);
    if (!panelIds.has(circuit.panel_id)) issue('error', 'unknown_panel', `Circuit ${circuit.id} references unknown panel ${circuit.panel_id}`, circuit.id);
    const circuitMembers = new Set<string>();
    for (const id of circuit.member_point_ids) {
      if (circuitMembers.has(id)) issue('error', 'duplicate_member', `Point ${id} is listed more than once in circuit ${circuit.id}`, id);
      circuitMembers.add(id);
      if (!pointMap.has(id)) issue('error', 'unknown_point', `Circuit ${circuit.id} references unknown point ${id}`, id);
      if (seenMembers.has(id)) issue('error', 'duplicate_member', `Point ${id} is a member of multiple circuits`, id);
      seenMembers.add(id);
      const point = pointMap.get(id);
      if (point && !POWERABLE_TYPES.has(point.type)) issue('error', 'member_not_powerable', `Circuit ${circuit.id} member ${id} (${point.type}) is not a powerable load point`, id);
      if (circuit.purpose === 'lighting' && point && !LIGHT_TYPES.has(point.type) && !CONTROL_DEVICE_TYPES.has(point.type)) issue('error', 'lighting_member_not_light', `Lighting circuit ${circuit.id} includes non-light point ${id}`, id);
      if (circuit.purpose === 'ordinary_power' && point && !ORDINARY_POWER_TYPES.has(point.type)) issue('error', 'ordinary_member_not_socket', `Ordinary power circuit ${circuit.id} includes non-socket point ${id} (${point.type})`, id);
      // (f) 2026-10-17 review 盲区加固：删除/停用点位与回路成员联动。悬空引用与 superseded 成员
      //     是 error（回路不能再挂已废弃点位）；blocked 是 warning——blocked 属"位置待改"口径
      //     （如 sock_balcony_washer），回路仍服务该电器，不该拦交底。
      if (!point) issue('error', 'circuit_member_dangling_or_superseded', `Circuit ${circuit.id} member ${id} does not exist in config/electrical.yaml (dangling member reference; remove it from member_point_ids or recreate the point)`, id);
      else if (point.serviceability_status === 'superseded') issue('error', 'circuit_member_dangling_or_superseded', `Circuit ${circuit.id} member ${id} is serviceability_status=superseded but still listed as a circuit member; rebind the circuit to the replacement point or drop the member`, id);
      else if (point.serviceability_status === 'blocked') issue('warning', 'circuit_member_dangling_or_superseded', `Circuit ${circuit.id} member ${id} is serviceability_status=blocked (position pending relocation); circuit still serves the appliance — carry into 交底 instead of silently dropping`, id);
    }
    if (circuit.purpose === 'dedicated_load' || circuit.dedicated_load) issue('warning', 'dedicated_parameters_pending', `Dedicated load candidate ${circuit.id} needs explicit load parameters and field confirmation`, circuit.id);
    if (!circuit.capacity || !circuit.wire_size || !circuit.breaker) issue('warning', 'electrical_parameters_pending', `Circuit ${circuit.id} has no declared capacity, wire size, or breaker`, circuit.id);
    // (a) GB 55038-2025 第 7.4.3-1：含 socket 类成员的回路，breaker 必须声明 ≤30mA RCD 保护。
    const socketMembers = circuit.member_point_ids.filter((id) => {
      const point = pointMap.get(id);
      return point ? SOCKET_TYPES.has(point.type) : false;
    });
    if (socketMembers.length > 0 && !RCD_DECLARATION.test(circuit.breaker ?? '')) {
      issue('warning', 'rcd_missing_on_socket_circuit', `Circuit ${circuit.id} feeds ${socketMembers.length} socket point(s) (${socketMembers.join(', ')}) but breaker "${circuit.breaker ?? '未声明'}" declares no ≤30mA RCD/漏保/RCBO/RCD (GB 55038-2025 7.4.3-1)`, circuit.id);
    }
  }
  // ── 点位 → 回路（issue #98 S3，shared/point-circuits.ts）──────────────────
  // 点位侧 `circuit` 字段已退役（成员关系只住 member_point_ids）：原
  // `declared_circuit_uncovered` / `circuit_fact_mismatch` 两份声明间的交叉校验随双写
  // 一并删除，`source_circuit_id` 间接层同批废除。检测能力接续三点（见 point-circuits.ts
  // 头注与 tests/server/electrical-lint.test.ts 的成员关系钉断）：
  //   ① 成员完整性检查（unknown_point / duplicate_member / 类型不符 / dangling）仍在本函数，error 级；
  //   ② point_uncovered 去掉「点位声明了 circuit 就不报」的抑制——任何不进回路的 powerable 点位都显形；
  //   ③ 派生 diagnostics：受控灯具不在任何回路上 → 开关回路归属无从派生（旧 point.circuit 在控制目标点上意外承担的那半份校验）。
  for (const diagnostic of derived.diagnostics) issue('warning', 'control_target_circuit_unresolved', diagnostic);
  for (const point of points) {
    if (!derived.memberCircuits.has(point.id) && !PANEL_TYPES.has(point.type)) issue('warning', 'point_uncovered', `Electrical point ${point.id} is not covered by Phase 1 topology`, point.id);
    if (point.wall && context.suppressedWallIds?.includes(point.wall)) issue('error', 'suppressed_wall_mount', `Point ${point.id} references suppressed/glass wall ${point.wall}`, point.id);
    if (point.wall && context.layout && !context.layout.walls.some((wall) => wall.id === point.wall)) issue('warning', 'unknown_wall', `Point ${point.id} references unknown wall ${point.wall}`, point.id);
  }
  const tvSocket = pointMap.get('sock_living_tv_east');
  // 2026-12-10 半去客厅化：电视插座的服务对象由西墙低柜改为移动电视架本体（ld.tv_65，
  // 绝对坐标 (7.75,8.00)）。低柜已移位到沙发背后东侧，不再是插座的邻近目标。
  // 位置仍经共享解算取（#238 Codex major：不得只按声明 x/z 找，否则关系锚对象会被静默排除）。
  const tvStand = Object.values(context.furnishings ?? {})
    .flat()
    .find((item) => item.id === 'ld.tv_65');
  // (e) 防生活阳台式复发：ceiling_light 预算行（count>0，缺省=1）所在房间必须有至少一个照明类点位。
  const roomsWithCeilingLightBudget = new Set<string>();
  for (const [roomId, items] of Object.entries(context.furnishings ?? {})) {
    if (items.some((item) => item.type === 'ceiling_light' && (item.count ?? 1) > 0)) roomsWithCeilingLightBudget.add(roomId);
  }
  for (const roomId of roomsWithCeilingLightBudget) {
    const hasLightingPoint = points.some((point) => point.room === roomId && FURNISHING_LIGHT_POINT_TYPES.has(point.type));
    if (!hasLightingPoint) {
      issue('error', 'furnishing_light_without_point', `Furnishings declare ceiling_light (count>0) for room ${roomId}, but config/electrical.yaml has no lighting point (dome/downlight/pendant/ceiling_light/night_light) in that room; the ceiling_light budget row will install a lamp with nowhere to wire`, roomId);
    }
  }
  const curtainWalls = (context.layout?.walls ?? []).filter((wall) => context.suppressedWallIds?.includes(wall.id));
  // 平面坐标走点位解算器（issue #98 S1/S3）：与 3D/DXF/MEP 同源。S3 起沿墙/挂载点位不再
  // 声明绝对 x/z，回落分支只剩绝对点位（C/D/E/F 组）——它们本就以声明坐标为唯一事实源。
  // mount 挂载点（S2）从同一份 furnishings 建宿主索引。索引走 shared/placement-indexes.ts
  // 单一产地（issue #98 疗法②），与 3D/DXF/MEP/闭合性断言同一份构造。
  const { pointWalls, mountHosts } = buildPlacementIndexes({
    geometry: context.layout,
    furnishings: context.furnishings,
    anchors: { rooms: new Map((context.layout?.rooms ?? []).map((room) => [room.id, room])) },
  });
  // PR #260 第五轮（Codex review 5939681715 major）：沿墙派生（along_host）点位须由
  // 同批点位索引解算——缺 siblings 时解算器即诊断失败。lint 是校验入口，先把全部
  // along_host 点位解一遍：解不出的报 error（fail-closed），不许被下面三处位置检查
  // （重叠/窗帘/tv 距离）静默跳过。真实配置目前无电气 along_host 点位，本段只守将来。
  const siblings = pointPlacementIndex(points);
  // 点位不得落进烟道井 / 装饰罩：跨对象关系由 lint 执法，包络与点位坐标均复用共享解算。
  for (const hit of lintPointDuctExclusions(points, context.furnishings ?? {}, { pointWalls, mountHosts }).issues) {
    issue(hit.level, hit.code, hit.message, hit.id);
  }
  for (const point of points) {
    if (point.along_host === undefined) continue;
    const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
    if (!placement) {
      issue('error', 'point_placement_unresolved', `Electrical point ${point.id} (along_host → ${point.along_host.id}) cannot be resolved: ${diagnostic ?? '解算器未返回位置'}`, point.id);
    }
  }
  const planOf = (point: ElectricalPoint): { x: number; z: number } | undefined => {
    const { placement } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
    if (placement) return { x: placement.x, z: placement.z };
    return typeof point.x === 'number' && typeof point.z === 'number' ? { x: point.x, z: point.z } : undefined;
  };
  if (context.layout) {
    const swings = context.layout.walls.flatMap((wall) => (wall.openings ?? []).flatMap((opening) => {
      const geometry = doorSwingGeometry(wall, opening, context.layout!.rooms);
      return geometry ? [{ opening, geometry, boxes: doorSwingObbs(geometry, DOOR_SWEEP_WEDGES) }] : [];
    }));
    for (const point of points) {
      if (!DOOR_SWEEP_PANEL_TYPES.has(point.type)) continue;
      const { placement } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
      if (!placement) continue;
      const panel = electricalPanelObb(point, placement);
      if (!panel) continue;
      for (const swing of swings) {
        if (panel.center.y + panel.half[1] < swing.geometry.sill
          || panel.center.y - panel.half[1] > swing.geometry.sill + swing.geometry.height) continue;
        const hit = swing.boxes.map((box) => satOverlap(panel, box)).find((overlap) => overlap !== null);
        if (!hit) continue;
        issue('error', 'electrical_panel_door_swing_collision',
          `Electrical panel ${point.id} (${point.type}, ${point.room}) at (${panel.center.x.toFixed(3)},${panel.center.z.toFixed(3)}) intersects door ${swing.opening.id} swing by ${(hit.depth * 1000).toFixed(1)}mm; move the panel outside the leaf sweep`,
          point.id);
        break;
      }
    }
  }
  // tv 插座 ↔ 移动电视架 ld.tv_65 ≤1.5m（与 config/verify-rules.yaml 的 tv_socket_to_stand 同口径，
  // 两条门禁各自显形）。平面坐标走单一解算（issue #98 S3：tv 插座是沿墙点位，不再声明绝对 x/z）。
  // 电视架位置：绝对声明优先；关系锚家具取共享解算的宿主位置
  // （上文 buildPlacementIndexes 产物，与 verify-rules 的 furnitureItems 同源）；有 id 却解不出
  // 位置是定位失败，报 error 显形，不得静默跳过（#238 Codex major）。
  if (tvSocket && tvStand) {
    const plan = planOf(tvSocket);
    let standX = tvStand.x;
    let standZ = tvStand.z;
    if ((standX === undefined || standZ === undefined) && tvStand.id !== undefined) {
      const host = mountHosts?.get(tvStand.id);
      if (host !== undefined) {
        standX = host.x;
        standZ = host.z;
      }
    }
    if (typeof standX === 'number' && typeof standZ === 'number') {
      if (plan) {
        const separation = Math.hypot(plan.x - standX, plan.z - standZ);
        if (separation > 1.5) {
          issue('warning', 'tv_socket_near_tv_stand', `TV socket ${tvSocket.id} is ${separation.toFixed(2)}m from tv_65_mobile_stand; expected <= 1.50m`, tvSocket.id);
        }
      }
    } else if (tvStand.id !== undefined) {
      issue('error', 'tv_stand_position_unresolved', `tv_65_mobile_stand (${tvStand.id}) has no resolvable position (declared x/z missing and shared placement resolution returned none); TV-socket distance check cannot run`, tvStand.id);
    }
  }
  for (const point of points) {
    if (!/窗帘/.test(point.note ?? '')) continue;
    const plan = planOf(point);
    if (!plan) continue;
    if (curtainWalls.length === 0) {
      issue('warning', 'curtain_power_near_curtain_wall', `Curtain power point ${point.id} cannot be checked because suppressed wall geometry is unavailable`, point.id);
      continue;
    }
    const distance = Math.min(...curtainWalls.flatMap((wall) =>
      (wall.segments?.length ? wall.segments : [wall]).map((segment) => distanceToSegment(plan, segment)),
    ));
    if (distance > 2.0) {
      issue('warning', 'curtain_power_near_curtain_wall', `Curtain power point ${point.id} is ${distance.toFixed(2)}m from the nearest curtain wall; expected <= 2.00m`, point.id);
    }
  }
  // (b)(c) 点位级规范声明检查：按 config/electrical.yaml 的 room / type / note / neutral 判定。
  for (const point of points) {
    if (BATH_ROOMS.has(point.room) && SOCKET_TYPES.has(point.type) && !SPLASH_BOX_DECLARATION.test(point.note ?? '')) {
      issue('warning', 'bath_socket_splash_box_undeclared', `Bathroom socket point ${point.id} (room ${point.room}, h=${point.height ?? 'n/a'}) declares no 防溅/防水盒 measure in its note (GB 55038-2025 7.4.5)`, point.id);
    }
    if (SWITCH_TYPES.has(point.type) && point.neutral === undefined && !NEUTRAL_DECLARATION.test(point.note ?? '')) {
      issue('warning', 'switch_neutral_policy_undeclared', `Switch point ${point.id} (${point.type}) declares no neutral policy (no explicit neutral field, note without 零线/中性线/neutral) while config/house.yaml smart_home promises 智能开关零线`, point.id);
    }
  }
  // (d) 同坐标强电重叠：两个强电点位同 room、平面 <0.05m、高差 <0.15m 即视为同一底盒被两处声明。
  //     只对双方都在 STRONG_POWER_TYPES 的组合报错；弱电同位与已声明的 panel_group 双联均豁免。
  const collisionCandidates = points
    .flatMap((point) => {
      if (!STRONG_POWER_TYPES.has(point.type)) return [];
      const plan = planOf(point);
      return plan ? [{ point, plan }] : [];
    });
  for (let i = 0; i < collisionCandidates.length; i++) {
    for (let j = i + 1; j < collisionCandidates.length; j++) {
      const a = collisionCandidates[i]!;
      const b = collisionCandidates[j]!;
      if (a.point.room !== b.point.room) continue;
      if (WEAK_COLOCATION_TYPES.has(a.point.type) || WEAK_COLOCATION_TYPES.has(b.point.type)) continue;
      const panelGroupA = a.point.appearance?.panel_group?.id;
      if (panelGroupA !== undefined && panelGroupA === b.point.appearance?.panel_group?.id) continue;
      const planar = Math.hypot(a.plan.x - b.plan.x, a.plan.z - b.plan.z);
      if (planar >= POINT_COLLISION_PLANAR_M) continue;
      const heightDiff = Math.abs((a.point.height ?? 0) - (b.point.height ?? 0));
      if (heightDiff >= POINT_COLLISION_HEIGHT_M) continue;
      issue('error', 'point_coordinate_collision', `Strong-power points ${a.point.id} (${a.point.type}) and ${b.point.id} (${b.point.type}) overlap in room ${a.point.room} at (${a.plan.x.toFixed(2)}, ${a.plan.z.toFixed(2)}): planar ${planar.toFixed(3)}m < ${POINT_COLLISION_PLANAR_M.toFixed(2)}m and |height diff| ${heightDiff.toFixed(2)}m < ${POINT_COLLISION_HEIGHT_M.toFixed(2)}m — one back box cannot host both declarations`, a.point.id);
    }
  }
  const controlIds = new Set<string>();
  for (const control of topology.controls) {
    if (controlIds.has(control.id)) issue('error', 'duplicate_control', `Duplicate control ${control.id}`, control.id);
    controlIds.add(control.id);
    for (const id of control.switch_point_ids) {
      const point = pointMap.get(id);
      if (!point) issue('error', 'unknown_point', `Control ${control.id} references unknown switch ${id}`, id);
      else if (point.type !== 'switch' && point.type !== 'switch_2way') issue('error', 'invalid_switch_point', `Control ${control.id} references non-switch point ${id}`, id);
    }
    // 2026-12-11 玄关感应开灯：motion_sensor 控制组用 sensor_point_ids 触发，开关位须为空；
    // 感应触发与墙控开关并联（自动亮 + 手动备用），不是两组互不联动的手动开关。
    for (const id of control.sensor_point_ids ?? []) {
      const point = pointMap.get(id);
      if (!point) issue('error', 'unknown_point', `Control ${control.id} references unknown sensor ${id}`, id);
      else if (point.type !== 'motion_sensor') issue('error', 'invalid_sensor_point', `Control ${control.id} references non-sensor point ${id}`, id);
    }
    if (control.kind === 'motion_sensor' && (control.sensor_point_ids ?? []).length !== 1) {
      issue(control.status === 'confirmed' ? 'error' : 'warning', 'motion_sensor_count', `Motion-sensor control ${control.id} must have exactly one sensor`, control.id);
    }
    if (control.kind === 'motion_sensor' && control.switch_point_ids.length !== 0) {
      issue('error', 'motion_sensor_has_switch', `Motion-sensor control ${control.id} must not carry switch_point_ids (sensor and wall switches are parallel, not one group)`, control.id);
    }
    if (control.target_point_ids.length === 0) issue('warning', 'control_target_missing', `Control ${control.id} has no target light point`, control.id);
    for (const id of control.target_point_ids) {
      const point = pointMap.get(id);
      if (!point) issue('error', 'unknown_point', `Control ${control.id} references unknown target ${id}`, id);
      else if (!LIGHT_TYPES.has(point.type)) issue(control.status === 'confirmed' ? 'error' : 'warning', 'control_target_not_light', `Control ${control.id} target ${id} is not a light`, id);
    }
    if (control.kind === 'switch_2way' && control.switch_point_ids.length !== 2) {
      issue(control.status === 'confirmed' ? 'error' : 'warning', 'two_way_switch_count', `Two-way control ${control.id} must have exactly two switches`, control.id);
    }
    if (control.kind === 'switch_multiway' && control.switch_point_ids.length < 3) {
      issue(control.status === 'confirmed' ? 'error' : 'warning', 'multiway_switch_count', `Multi-way control ${control.id} must have at least three switches`, control.id);
    }
  }
  for (const parameter of topology.pending_parameters) issue('warning', 'pending_parameter', `Pending electrical parameter: ${parameter}`);
  const uncoveredPoints = points.filter((point) => !covered.has(point.id) && !PANEL_TYPES.has(point.type)).length;
  const byCode: Record<string, number> = {};
  for (const item of [...errors, ...warnings]) byCode[item.code] = (byCode[item.code] ?? 0) + 1;
  return { errors, warnings, counts: { errors: errors.length, warnings: warnings.length, circuits: topology.circuits.length, controls: topology.controls.length, coveredPoints: covered.size, uncoveredPoints, byCode } };
}
