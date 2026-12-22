/**
 * 门禁（独立 verifier）：家具不得挂在玻璃幕墙上；吸顶灯不得压在床 AABB 内。
 *
 * 为什么有这道门禁（2026-12-11）：全屋美学评审查出两处「位置本身要人定」的缺陷——
 * ① 儿童房书桌与开架挂在北墙玻璃幕墙上（墙被 suppress，家具没有可固定的实体墙）；
 * ② 儿童房与客房两间次卧的吸顶灯压在床 AABB 内（灯在床正上方）。
 * 这两类以前没有机器检查：verify-rules 的 wall_ref 规则只覆盖 electrical/plumbing
 * （config/verify-rules.yaml wall_ref.apply_to），家具不在范围内；灯与床的关系也没有任何
 * 断言扫过。新增这道门禁后，同类缺陷再冒出来必须带 owner 与触发条件落进
 * config/open-items.yaml，否则当 error 拦下（AGENTS.md 决策铁律第 1 条）。
 *
 * 判定口径：
 *   - 玻璃幕墙 = model-geometry.yaml 墙条目带 suppressed 属性者（权威实现 shared/suppression.ts）；
 *   - 「挂玻璃」= 家具声明了 wall 锚点（wall + wall_side + along）且该墙是玻璃幕墙，且
 *     家具**需要墙来固定**：support.kind = 'wall'（挂件）或 type ∈ 壁挂/柜体类清单
 *     （AGENTS.md「玻璃幕墙不能挂载：电视、插座、挂件、柜体」）；
 *   - 「压床」= 吸顶灯（type: dome）的平面点落在**同房间**某张床的 AABB 内
 *     （床 AABB 走 shared/furniture-placement.ts 的解算位置 + declaredFurnitureDims，旋转按 90° 换轴）。
 *
 * 处置口径：
 *   - 已在 config/open-items.yaml 登记（object_ids 命中）→ warning，指名 open-item；
 *   - 已在下面 ADJUDICATED 表里按业主既有裁定放行 → warning 并附依据出处；
 *   - 其余 → **error**（fail-closed）。
 */

import { readFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { declaredFurnitureDims, resolveFurniturePlacements } from '../../../shared/furniture-placement.js';
import { parseElectricalPoints } from '../../../shared/project-render-facts-schema.js';
import { describeOpenItem, loadOpenItems, openItemByObjectId } from '../../../shared/open-items-index.js';

const EPS = 1e-6;

/**
 * 需要墙固定的家具类型（AGENTS.md「玻璃幕墙不能挂载：电视、插座、挂件、柜体」+ 业主
 * 2026-12-11 裁定的书桌/开架）。自由落地件（四腿桌等）不在此列：它们靠玻璃只作定位，
 * 不需要墙固定 —— 主卧梳妆台（master_dressing_table）即属此列。
 */
const WALL_FIXED_FURNITURE_TYPES = new Set([
  'desk',            // 书桌（儿童房 bnw.desk）
  'shelf',           // 开架（儿童房 bnw.shelf）
  'tv_65',           // 电视
  'tv_wall_low',
  'wardrobe_180',    // 柜体
  'wardrobe_240',
  'study_seasonal_wardrobe_wall',
  'master_north_wall_wardrobe_950',
  'master_full_height_cabinet',
]);

/** 业主既有裁定放行项：不是缺陷、也不是待决，放行但要在日志里留痕。 */
const ADJUDICATED: Record<string, string> = {
  light_master_dome:
    '业主 2026-12-07 在四个候选图里凭观感选定 (2.90,6.85)（原话「感觉丙更好」），2026-12-09 复核后'
    + '记明「位于下述活动区中部附近，不是任何形心公式的解算结果」（config/electrical.yaml light_master_dome note）：'
    + '位置由业主选定，不按「压床」缺陷处理。',
  // 2026-12-11 业主裁定：两盏次卧吸顶灯按现行平顶区重算到中心后仍压床，业主接受（跟主卧一致）。
  // 位置不再是手填而是解算值（见 config/electrical.yaml 各 note）；仍压床是有意接受的现状，不是缺陷。
  light_child_dome:
    '业主 2026-12-11 裁定「两盏次卧吸顶灯压床可接受，跟主卧一致」：位置按现行平顶区（扣北飘窗投影'
    + '与南墙边吊）用解算器重算到平顶带中心（2026-12-22 跟移至 (4.288,2.026)），仍落 bnw.bed_150 AABB 内，按既有裁定放行、'
    + '不做侧吸/壁灯（config/electrical.yaml light_child_dome note；open-items OI-101 现状已同步）。',
  light_study_dome:
    '业主 2026-12-11 裁定「两盏次卧吸顶灯压床可接受，跟主卧一致」：位置按现行平顶区（扣北墙边吊'
    + '与南飘窗投影）用解算器重算到平顶带中心（2026-12-22 跟移至 (14.9605,6.433)），仍落 bese.bed_150 AABB 内，按既有裁定放行、'
    + '不做侧吸/壁灯（config/electrical.yaml light_study_dome note；open-items OI-101 现状已同步）。',
};

interface Finding {
  code: string;
  objectId: string;
  detail: string;
}

function main(): void {
  const layout = resolveLayout(loadYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as Parameters<typeof resolveLayout>[0]);
  const house = loadYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings?: Record<string, Record<string, unknown>[]> };
  const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
  const openItems = loadOpenItems();
  const registered = openItemByObjectId(openItems);

  const glassWalls = new Set((layout.walls as Array<{ id: string; suppressed?: unknown }>).filter((wall) => wall.suppressed).map((wall) => wall.id));

  const findings: Finding[] = [];

  // ── ① 家具挂玻璃幕墙 ──────────────────────────────────────────────
  for (const [room, items] of Object.entries(house.furnishings ?? {})) {
    for (const item of items) {
      const furniture = item as { id?: string; type?: string; wall?: string; wall_side?: string; along?: number; support?: { kind?: string } };
      if (!furniture.id || !furniture.wall) continue;
      if (!glassWalls.has(furniture.wall)) continue;
      const needsWall = furniture.support?.kind === 'wall' || (furniture.type !== undefined && WALL_FIXED_FURNITURE_TYPES.has(furniture.type));
      if (!needsWall) continue;
      findings.push({
        code: 'glass_anchor',
        objectId: furniture.id,
        detail: `家具 ${furniture.id}（${furniture.type}，房间 ${room}）锚在玻璃幕墙 ${furniture.wall} 上（沿位 ${furniture.along ?? '—'}）：玻璃不能固定柜体/挂件/书桌/开架`,
      });
    }
  }

  // ── ② 吸顶灯压床 AABB ────────────────────────────────────────────
  const wallSegments = new Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>();
  for (const wall of layout.walls as Array<{ id: string; x1: number; z1: number; x2: number; z2: number; segments?: Array<{ x1: number; z1: number; x2: number; z2: number }> }>) {
    wallSegments.set(wall.id, wall.segments?.length ? wall.segments : [{ x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2 }]);
  }
  const anchors = { rooms: new Map(layout.rooms.map((room) => [room.id, room])) };
  const roomByFurnitureId = new Map<string, string>();
  for (const [room, items] of Object.entries(house.furnishings ?? {})) {
    for (const item of items) {
      const id = (item as { id?: string }).id;
      if (id) roomByFurnitureId.set(id, room);
    }
  }
  const flatItems = Object.entries(house.furnishings ?? {}).flatMap(([, items]) => items.map((item) => ({ ...(item as Record<string, unknown>) })));
  const resolved = resolveFurniturePlacements(flatItems as never, wallSegments as never, anchors as never);
  const placements = resolved.placements instanceof Map ? [...resolved.placements.values()] : (resolved.placements as Array<Record<string, unknown>>);

  const beds = placements
    .filter((placement) => String(placement.id ?? '').startsWith('mb.bed') || String(placement.id ?? '').endsWith('.bed_150') || String(placement.id ?? '').endsWith('.bed_180'))
    .map((placement) => {
      const dims = declaredFurnitureDims(placement as never);
      const rotation = typeof placement.rotation === 'number' ? placement.rotation : 0;
      const quarterTurn = Math.round(rotation / 90) % 2 !== 0;
      const width = quarterTurn ? (dims.depth ?? 0) : (dims.width ?? 0);
      const depth = quarterTurn ? (dims.width ?? 0) : (dims.depth ?? 0);
      const x = placement.x as number;
      const z = placement.z as number;
      return {
        id: String(placement.id),
        room: roomByFurnitureId.get(String(placement.id)),
        minX: x - width / 2, maxX: x + width / 2,
        minZ: z - depth / 2, maxZ: z + depth / 2,
      };
    });

  for (const point of electrical) {
    if (point.type !== 'dome') continue;
    if (point.x === undefined || point.z === undefined) continue;
    const hit = beds.find((bed) => bed.room === point.room
      && point.x! >= bed.minX - EPS && point.x! <= bed.maxX + EPS
      && point.z! >= bed.minZ - EPS && point.z! <= bed.maxZ + EPS);
    if (!hit) continue;
    findings.push({
      code: 'dome_light_over_bed',
      objectId: point.id,
      detail: `吸顶灯 ${point.id} (${point.x}, ${point.z}) 落在同房间床 ${hit.id} 的 AABB 内（x[${hit.minX.toFixed(3)}, ${hit.maxX.toFixed(3)}] z[${hit.minZ.toFixed(3)}, ${hit.maxZ.toFixed(3)}]）：灯在床正上方`,
    });
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  for (const finding of findings) {
    const openItem = registered.get(finding.objectId);
    if (openItem) {
      warnings.push(`[${finding.code}] ${finding.detail}；已登记待决：${describeOpenItem(openItem)}`);
      continue;
    }
    const adjudicated = ADJUDICATED[finding.objectId];
    if (adjudicated) {
      warnings.push(`[${finding.code}] ${finding.detail}；已按既有裁定放行：${adjudicated}`);
      continue;
    }
    errors.push(`[${finding.code}] ${finding.detail}；未登记未决项（须在 config/open-items.yaml 用 object_ids 登记该对象 id，并带 owner 与触发条件）`);
  }

  for (const warning of warnings) console.warn(`WARN  ${warning}`);
  for (const error of errors) console.error(`ERROR ${error}`);

  if (errors.length > 0) {
    console.error(`\nglass anchor & lighting placement: ${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(`glass anchor & lighting placement: OK (${warnings.length} warning(s))`);
}

main();
