import { ProjectCatalog } from '../../../server/project-catalog.js';
import { VALID_CEILING_TYPES } from '../../../server/config-loader.js';
import { FURNITURE_DIMS, type FurnishingsYaml } from '../../../shared/types.js';
import { suppressedWallIdSet } from '../../../shared/suppression.js';
import { CEILING_PANEL_GLOSSES, CEILING_TRADE_CLASSES } from '../../../shared/ceiling-takeoff.js';
import { resolvePointPlacementInWalls, pointPlacementIndex } from '../../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import * as fs from 'fs';
import * as yaml from 'js-yaml';

interface Rules {
  bounds: { apply_to: string[]; tolerance: number; severity: string };
  wall_ref: { apply_to: string[]; suppress_source: string; severity: string };
  existence: { apply_to: string[]; exempt_rooms: string[]; severity: string };
  proximity: Array<{
    id: string;
    a: { file: string; match: Record<string, string> };
    b: { file: string; match?: Record<string, string>; target?: string; same_room?: boolean };
    max_distance: number;
    severity: string;
  }>;
  clearance: { furniture_types: string[]; min_passage: number; severity: string };
  name_consistency: {
    source_a: string;
    source_b: string;
    match_by: string;
    check: string;
    exempt_ids: string[];
    severity: string;
  };
}

interface Positioned {
  id: string;
  room: string;
  wall?: string;
  /** 平面坐标（issue #98 S3 起由 shared/point-placement.ts 解算后回填，不再是配置声明值）。 */
  x?: number;
  z?: number;
  note?: string;
  type?: string;
  absolute?: boolean;
  anchor?: { source: string; id: string; offset?: { x: number; z: number } };
}

/** 吊顶平面角（area [x1,z1,x2,z2] 的四角），逐角圆角 corner_radii 的合法键。 */
const VALID_CEILING_CORNERS = ['nw', 'ne', 'se', 'sw'] as const;
const VALID_CEILING_EDGES = ['north', 'east', 'south', 'west'] as const;

function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

function matchItem(item: Positioned, match: Record<string, string>): boolean {
  if (match.id && item.id !== match.id) return false;
  if (match.id_pattern && !new RegExp(match.id_pattern).test(item.id)) return false;
  if (match.type && item.type !== match.type) return false;
  if (match.note_contains && !(item.note ?? '').includes(match.note_contains)) return false;
  return true;
}

function main(): void {
  const rules = yaml.load(fs.readFileSync('config/verify-rules.yaml', 'utf-8')) as Rules;
  const catalog = ProjectCatalog.load('.');
  const rooms = catalog.getRooms();
  const walls = catalog.getWalls();

  const electrical = yaml.load(fs.readFileSync('config/electrical.yaml', 'utf-8')) as Positioned[];
  const plumbing = yaml.load(fs.readFileSync('config/plumbing.yaml', 'utf-8')) as Positioned[];
  const ceiling = yaml.load(fs.readFileSync('config/model/envelope/ceiling.yaml', 'utf-8')) as Array<{ id: string; room: string; type: string; thickness?: number; x?: number; z?: number; area?: [number, number, number, number]; corner_radius?: number; corner_radii?: Record<string, number>; concave_fillets?: Record<string, number>; concave_fillets_open?: Record<string, string>; arc_strip?: { center: [number, number]; inner_radius: number; outer_radius: number; start_deg: number; end_deg: number; orientation?: string }; edge_ledge?: boolean; cove_fillets?: Record<string, number>; buckle_panel?: { module: number; seam_width?: number; seam_color?: string; color?: string; gloss?: string }; inspection_layer?: string; inspection_opacity?: number; trade?: string }>;
  const houseYaml = yaml.load(fs.readFileSync('config/house.yaml', 'utf-8')) as { rooms: Array<{ id: string; name: string }>; gift_areas: Array<{ id: string; name: string }> };
  const modelGeom = yaml.load(fs.readFileSync('config/layout/model-geometry.yaml', 'utf-8')) as { rooms: Array<{ id: string; name: string }> };

  const errors: string[] = [];
  const warnings: string[] = [];
  const report = (severity: string, msg: string) => {
    if (severity === 'error') errors.push(msg);
    else warnings.push(msg);
  };

  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性
  // （ProjectCatalog 经 layout-resolver 透传），唯一权威实现 shared/suppression.ts。
  const suppressedWalls = suppressedWallIdSet(walls);

  const wallIds = new Set(walls.map((w) => w.id).filter(Boolean) as string[]);
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  // === 点位平面坐标：单一解算（issue #98 第四阶段 S3）===
  // 沿墙/挂载点位不再声明绝对 x/z（S3 删除，79+2 个），bounds/proximity 若直读声明值会随
  // 字段删除**静默空转**（undefined 参与比较恒 false、NaN 距离永不越限——门禁全绿而规则
  // 已死）。一律先过 shared/point-placement.ts 单一解算器（与 3D/DXF/MEP/lint 同源），
  // 解算失败即 error 显形，不兜底、不跳过。
  const houseForMountHosts = yaml.load(fs.readFileSync('config/house.yaml', 'utf-8')) as { furnishings?: FurnishingsYaml };
  // （二阶段 S1）宿主索引一律取 buildPlacementIndexes 产物（家具由共享解算一次解出）。
  // 房间相对摆位（2026-11-16 DDD 模型约束）：房间包络随解算上下文传入；不传时 7 件
  // 房间相对家具诊断失败（不回落绝对坐标），[furniture] 校验随之 error。
  const rulesIndexes = buildPlacementIndexes({ geometry: { walls }, furnishings: houseForMountHosts.furnishings ?? {}, anchors: { rooms: roomMap } });
  const pointWalls = rulesIndexes.pointWalls;
  const mountHosts = rulesIndexes.mountHosts;
  // along_host 宿主查找用：同批点位索引（电气 + 给排水；3D/DXF/MEP/lint 同口径）。
  const pointSiblings = pointPlacementIndex([...electrical, ...plumbing]);
  for (const [source, items] of [['electrical', electrical], ['plumbing', plumbing]] as const) {
    for (const item of items) {
      const { placement, diagnostic } = resolvePointPlacementInWalls(item as never, pointWalls, mountHosts, pointSiblings);
      if (!placement) {
        report('error', `[placement] ${source}/${item.id}: 定位解算失败（${diagnostic ?? '解算器未返回结果'}）`);
        continue;
      }
      item.x = placement.x;
      item.z = placement.z;
    }
  }

  // 2026-12-19 西侧留白150定版泵位随水槽东移至 x8.2205。2026-12-18 业主裁定净水机移台盆下、东北柜改碗筷：泵位预留随移水槽柜东段。2026-12-04 增压泵预留语义：泵位曾锚定厨房东北柜、随柜移动；实体插座已删除。
  // 2026-12-16 幕墙橱柜：北墙柜排后退空腔南移 0.10m，泵位 z -0.865→-0.765 随柜。
  // 最终坐标是柜中心 + offset 的解算结果，禁止回填成第二份绝对坐标。
  const pumpReserveExpectations = [
    { source: 'plumbing', item: plumbing.find((item) => item.id === 'pump_booster_reserve'), type: 'pump_reserve', offsetX: 0.0195, x: 8.2205, z: -0.765 }, // 2026-12-19 西侧留白150随水槽东移
  ] as const;
  if (electrical.some((item) => item.id === 'sock_booster_pump_reserve')) {
    report('error', '[pump_reserve] electrical: sock_booster_pump_reserve 已删除，不得恢复实体插座点位');
  }
  for (const expected of pumpReserveExpectations) {
    const item = expected.item;
    if (!item) {
      report('error', `[pump_reserve] ${expected.source}: 缺少 ${expected.source === 'plumbing' ? 'pump_booster_reserve' : 'sock_booster_pump_reserve'}`);
      continue;
    }
    if (item.type !== expected.type) report('error', `[pump_reserve] ${expected.source}/${item.id}: type 必须为 ${expected.type}，实际 ${item.type}`);
    if (item.absolute === true) report('error', `[pump_reserve] ${expected.source}/${item.id}: 不得声明 absolute（位置只认柜体 anchor）`);
    if (item.anchor?.source !== 'furniture' || item.anchor.id !== 'kitchen.cabinet_run_north_west') {
      report('error', `[pump_reserve] ${expected.source}/${item.id}: 必须锚定 kitchen.cabinet_run_north_west（2026-12-18业主裁定移水槽柜）`);
    }
    if (item.anchor?.offset?.x !== expected.offsetX || (item.anchor?.offset?.z ?? 0) !== 0) {
      report('error', `[pump_reserve] ${expected.source}/${item.id}: anchor offset 必须为 x+${expected.offsetX}/z0`);
    }
    if (item.x === undefined || item.z === undefined || Math.abs(item.x - expected.x) > 1e-9 || Math.abs(item.z - expected.z) > 1e-9) {
      report('error', `[pump_reserve] ${expected.source}/${item.id}: 解算坐标应为 (${expected.x},${expected.z})，实际 (${item.x},${item.z})`);
    }
  }

  const allItems: Array<{ source: string; item: Positioned }> = [
    ...electrical.map((e) => ({ source: 'electrical', item: e })),
    ...plumbing.map((p) => ({ source: 'plumbing', item: p })),
  ];

  const furnishings = catalog.getFurnishings();
  const furnitureItems: Array<{ source: string; item: Positioned }> = [];
  for (const [roomId, items] of Object.entries(furnishings)) {
    for (const fi of items as Array<{ id?: string; type: string; x?: number; z?: number }>) {
      if (fi.x !== undefined && fi.z !== undefined) {
        furnitureItems.push({
          source: 'furniture',
          item: { id: `${roomId}/${fi.type}`, room: roomId, x: fi.x, z: fi.z, type: fi.type },
        });
        continue;
      }
      // 无稳定 id 的条目（count-only/type-only）本来就没有平面几何，沿用旧行为跳过
      // （与 S1 无来源规则一致：只有带 id 的条目才必须有位置）。
      if (fi.id === undefined) continue;
      // 有 id 却无声明位置：取共享解算结果（与 clearance 循环、3D/DXF/点位解算同源）；
      // 解不出即 error 显形，禁止静默退出 bounds/existence/proximity。根因：直读声明
      // x/z 会把 anchor/墙锚家具排除出本清单（ld.sofa_3seat 等三件即因此退出）。
      const host = mountHosts.get(fi.id);
      if (host === undefined || host.x === undefined || host.z === undefined) {
        const diag = rulesIndexes.furnitureDiagnostics.find((d) => d.id === fi.id)?.diagnostic;
        report('error', `[furniture] ${roomId}/${fi.type} (${fi.id}): 定位解算失败（${diag ?? '家具未解出位置'}），bounds/existence/proximity 校验无法执行`);
        continue;
      }
      furnitureItems.push({
        source: 'furniture',
        item: { id: `${roomId}/${fi.type}`, room: roomId, x: host.x, z: host.z, type: fi.type },
      });
    }
  }

  // === bounds check ===
  const boundsTargets = [...allItems, ...furnitureItems].filter((e) =>
    rules.bounds.apply_to.includes(e.source)
  );
  for (const { source, item } of boundsTargets) {
    const room = roomMap.get(item.room);
    if (!room) continue;
    if (item.x === undefined || item.z === undefined) continue; // 解算失败已在上面报 error
    const minX = room.x - room.width / 2 - rules.bounds.tolerance;
    const maxX = room.x + room.width / 2 + rules.bounds.tolerance;
    const minZ = room.z - room.depth / 2 - rules.bounds.tolerance;
    const maxZ = room.z + room.depth / 2 + rules.bounds.tolerance;
    if (item.x < minX || item.x > maxX || item.z < minZ || item.z > maxZ) {
      report(rules.bounds.severity, `[bounds] ${source}/${item.id}: (${item.x},${item.z}) 超出 ${item.room} 范围`);
    }
  }

  // === wall_ref check ===
  const wallRefTargets = allItems.filter((e) => rules.wall_ref.apply_to.includes(e.source));
  for (const { source, item } of wallRefTargets) {
    if (!item.wall) continue;
    if (!wallIds.has(item.wall)) {
      report(rules.wall_ref.severity, `[wall_ref] ${source}/${item.id}: 引用不存在的墙 "${item.wall}"`);
    } else if (suppressedWalls.has(item.wall)) {
      report(rules.wall_ref.severity, `[wall_ref] ${source}/${item.id}: 在被 suppress 的墙 "${item.wall}" 上（玻璃幕墙）`);
    }
  }

  // === existence check ===
  const existenceTargets = [...allItems, ...furnitureItems].filter((e) =>
    rules.existence.apply_to.includes(e.source)
  );
  for (const { source, item } of existenceTargets) {
    if (rules.existence.exempt_rooms.includes(item.room)) continue;
    if (!roomMap.has(item.room)) {
      report(rules.existence.severity, `[existence] ${source}/${item.id}: room "${item.room}" 不在 model-geometry 中`);
    }
  }
  for (const c of ceiling) {
    if (rules.existence.exempt_rooms.includes(c.room)) continue;
    if (!roomMap.has(c.room)) {
      report(rules.existence.severity, `[existence] ceiling/${c.id}: room "${c.room}" 不在 model-geometry 中`);
    }
    if (!VALID_CEILING_TYPES.includes(c.type as (typeof VALID_CEILING_TYPES)[number])) {
      report('error', `[ceiling_type] ceiling/${c.id}: 未知 type "${c.type}"`);
    }
    // === trade（工艺/计价类别）：算量与高亮分区的唯一归类来源，禁止与渲染类型矛盾 ===
    if (c.trade !== undefined) {
      if (!CEILING_TRADE_CLASSES.includes(c.trade as (typeof CEILING_TRADE_CLASSES)[number])) {
        report('error', `[ceiling_trade] ceiling/${c.id}: 未知 trade "${c.trade}" (expect ${CEILING_TRADE_CLASSES.join('/')})`);
      } else if (c.type === 'aluminum_buckle' && c.trade !== 'aluminum_buckle') {
        report('error', `[ceiling_trade] ceiling/${c.id}: type aluminum_buckle 的 trade 必须是 aluminum_buckle（实测 "${c.trade}"）`);
      } else if ((c.trade === 'curtain_box' || c.trade === 'drying_rack') && c.type !== 'drop' && c.type !== 'integrated') {
        report('error', `[ceiling_trade] ceiling/${c.id}: trade ${c.trade} 只能配 type drop/integrated（实测 "${c.type}"）`);
      } else if (c.trade === 'gypsum_board' && c.type !== 'drop' && c.type !== 'integrated') {
        report('error', `[ceiling_trade] ceiling/${c.id}: trade gypsum_board 只能配 type drop/integrated（实测 "${c.type}"）`);
      }
    }
    if (c.corner_radius !== undefined && (!Number.isFinite(c.corner_radius) || c.corner_radius < 0)) {
      report('error', `[ceiling_corner_radius] ceiling/${c.id}: corner_radius must be non-negative`);
    }
    if (c.corner_radii !== undefined) {
      if (typeof c.corner_radii !== 'object' || c.corner_radii === null || Array.isArray(c.corner_radii)) {
        report('error', `[ceiling_corner_radii] ceiling/${c.id}: corner_radii must be a map of corner -> radius`);
      } else {
        for (const [corner, value] of Object.entries(c.corner_radii)) {
          if (!VALID_CEILING_CORNERS.includes(corner as (typeof VALID_CEILING_CORNERS)[number])) {
            report('error', `[ceiling_corner_radii] ceiling/${c.id}: unknown corner "${corner}" (expect ${VALID_CEILING_CORNERS.join('/')})`);
            continue;
          }
          if (!Number.isFinite(value) || value < 0) {
            report('error', `[ceiling_corner_radii] ceiling/${c.id}: ${corner} radius must be non-negative`);
          }
        }
      }
    }
    if (c.buckle_panel !== undefined) {
      const panel = c.buckle_panel; // 修复 verify-rules 崩溃：buckle_panel 校验块此前漏定义 panel 引用（R01 未提交工作遗留 ReferenceError）
      if (c.type !== 'aluminum_buckle') {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: buckle_panel requires type aluminum_buckle`);
      }
      if (!Number.isFinite(panel.module) || panel.module < 0.1 || panel.module > 1.2) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: module must be within 0.1–1.2 m`);
      }
      if (panel.seam_width !== undefined && (!Number.isFinite(panel.seam_width) || panel.seam_width <= 0 || panel.seam_width >= panel.module)) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: seam_width must be > 0 and < module`);
      }
      if (panel.seam_color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(panel.seam_color)) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: seam_color must be #rrggbb`);
      }
      if (panel.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(panel.color)) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: color must be #rrggbb`);
      }
      if (panel.gloss !== undefined && !(CEILING_PANEL_GLOSSES as readonly string[]).includes(panel.gloss)) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: gloss "${panel.gloss}" is not one of ${CEILING_PANEL_GLOSSES.join(' / ')}`);
      }
      if ((c.corner_radius ?? 0) > 0 || Object.values(c.corner_radii ?? {}).some((value) => value > 0)) {
        report('error', `[ceiling_buckle_panel] ceiling/${c.id}: seams need a square footprint (corner_radius/corner_radii must stay unset)`);
      }
    }
    if (c.concave_fillets !== undefined) {
      for (const [corner, value] of Object.entries(c.concave_fillets)) {
        if (!VALID_CEILING_CORNERS.includes(corner as (typeof VALID_CEILING_CORNERS)[number])) {
          report('error', `[ceiling_concave_fillets] ceiling/${c.id}: unknown corner "${corner}" (expect ${VALID_CEILING_CORNERS.join('/')})`);
          continue;
        }
        if (!Number.isFinite(value) || value <= 0) {
          report('error', `[ceiling_concave_fillets] ceiling/${c.id}: ${corner} fillet must be positive`);
        }
        if ((c.corner_radii?.[corner] ?? c.corner_radius ?? 0) > 0) {
          report('error', `[ceiling_concave_fillets] ceiling/${c.id}: ${corner} cannot carry both a convex round and a concave fillet`);
        }
      }
    }
    if (c.cove_fillets !== undefined) {
      for (const [edge, value] of Object.entries(c.cove_fillets)) {
        if (!VALID_CEILING_EDGES.includes(edge as (typeof VALID_CEILING_EDGES)[number])) {
          report('error', `[ceiling_cove_fillets] ceiling/${c.id}: unknown edge "${edge}" (expect ${VALID_CEILING_EDGES.join('/')})`);
          continue;
        }
        if (!Number.isFinite(value) || value <= 0) {
          report('error', `[ceiling_cove_fillets] ceiling/${c.id}: ${edge} cove must be positive`);
        }
        if (value > (c.thickness ?? 0) && (c.thickness ?? 0) > 0) {
          report('error', `[ceiling_cove_fillets] ceiling/${c.id}: ${edge} cove radius ${value} exceeds fascia height ${c.thickness}`);
        }
      }
    }
  }

  // === 铝扣板饰面跨分区一致（业主 2026-12-05 裁定：厨卫三区统一哑光白）===
  // 属于组合的不变量，只能 verifier 执法：单看一个分区看不出「厨房哑光、卫生间亮光」。
  // 只在至少两个分区声明了饰面时生效；格式错误与「未声明」已在上面逐区报过，这里只比一致性。
  const panelFinishes = ceiling
    .filter((c) => c.type === 'aluminum_buckle' && c.buckle_panel?.color !== undefined && c.buckle_panel?.gloss !== undefined)
    .map((c) => ({ id: c.id, key: `${c.buckle_panel?.gloss} ${String(c.buckle_panel?.color).toLowerCase()}` }));
  const distinctFinishes = new Set(panelFinishes.map((f) => f.key));
  if (distinctFinishes.size > 1) {
    report('error', `[ceiling_buckle_finish_consistent] 铝扣板饰面须全部分区一致（业主 2026-12-05 裁定三区统一哑光白）：${panelFinishes.map((f) => `ceiling/${f.id}=${f.key}`).join('、')}`);
  }
  for (const c of ceiling) {
    if (c.type !== 'aluminum_buckle' || !c.buckle_panel) continue;
    const declaredColor = c.buckle_panel.color !== undefined;
    const declaredGloss = c.buckle_panel.gloss !== undefined;
    if (!declaredColor && !declaredGloss) {
      // 不设这条，删掉某区的 color/gloss 就会静默回到「未声明 → 渲染占位色」，一致断言也不再比较它。
      report('error', `[ceiling_buckle_panel] ceiling/${c.id}: 铝扣板分区必须声明饰面 color 与 gloss（业主 2026-12-05 裁定后饰面是必填规格；删掉即静默回到渲染占位色）`);
    } else if (declaredColor !== declaredGloss) {
      report('error', `[ceiling_buckle_panel] ceiling/${c.id}: color 与 gloss 必须同时声明（饰面 = 色 + 光泽，缺一是半句规格）`);
    }
  }

  // === ceiling area within unit bounds ===
  const unitMinX = Math.min(...rooms.map((r) => r.x - r.width / 2)) - 0.2;
  const unitMaxX = Math.max(...rooms.map((r) => r.x + r.width / 2)) + 0.2;
  const unitMinZ = Math.min(...rooms.map((r) => r.z - r.depth / 2)) - 0.2;
  const unitMaxZ = Math.max(...rooms.map((r) => r.z + r.depth / 2)) + 0.2;
  for (const c of ceiling) {
    const area = (c as { area?: [number, number, number, number] }).area;
    if (!area) continue;
    const [ax1, az1, ax2, az2] = area;
    if (ax1 < unitMinX || ax2 > unitMaxX || az1 < unitMinZ || az2 > unitMaxZ) {
      report('error', `[ceiling_area] ceiling/${c.id}: area 超出户型整体范围`);
    }
    if (c.corner_radius !== undefined && c.corner_radius > Math.min(Math.abs(ax2 - ax1), Math.abs(az2 - az1)) / 2) {
      report('error', `[ceiling_corner_radius] ceiling/${c.id}: corner_radius exceeds half of the smaller area dimension`);
    }
    for (const [corner, value] of Object.entries(c.corner_radii ?? {})) {
      if (value > Math.min(Math.abs(ax2 - ax1), Math.abs(az2 - az1)) / 2) {
        report('error', `[ceiling_corner_radii] ceiling/${c.id}: ${corner} radius exceeds half of the smaller area dimension`);
      }
    }
    for (const [corner, value] of Object.entries(c.concave_fillets ?? {})) {
      // 凹弧只吃一条邻边（默认出边/镜像入边），窄 ledge 条 40mm 宽挂 R160 合法；上限为长边，细则由下方方向性边预算兜底。
      if (value > Math.max(Math.abs(ax2 - ax1), Math.abs(az2 - az1))) {
        report('error', `[ceiling_concave_fillets] ceiling/${c.id}: ${corner} fillet exceeds the longer area dimension`);
      }
    }
    // 方向性边预算：阳角吃两条邻边；凹弧默认吃出边、镜像（concave_fillets_open）吃入边，另一切点角外延伸。
    const filletOn = (corner: string, edge: 'in' | 'out'): number => {
      const fillet = c.concave_fillets?.[corner as 'nw' | 'ne' | 'se' | 'sw'] ?? 0;
      if (fillet <= 0) return c.corner_radii?.[corner as 'nw' | 'ne' | 'se' | 'sw'] ?? c.corner_radius ?? 0;
      const mirrored = Boolean(c.concave_fillets_open?.[corner as 'nw' | 'ne' | 'se' | 'sw']);
      return (edge === 'in') === mirrored ? fillet : 0;
    };
    for (const [label, total, length] of [
      ['south', filletOn('sw', 'out') + filletOn('se', 'in'), Math.abs(ax2 - ax1)],
      ['east', filletOn('se', 'out') + filletOn('ne', 'in'), Math.abs(az2 - az1)],
      ['north', filletOn('ne', 'out') + filletOn('nw', 'in'), Math.abs(ax2 - ax1)],
      ['west', filletOn('nw', 'out') + filletOn('sw', 'in'), Math.abs(az2 - az1)],
    ] as Array<[string, number, number]>) {
      if (total > length + 1e-6) {
        report('error', `[ceiling_corner_radii] ceiling/${c.id}: ${label} edge treatments (${total.toFixed(3)}m) exceed the shared edge length ${length.toFixed(3)}m`);
      }
    }
    if (c.inspection_layer !== undefined && !c.inspection_layer.trim()) {
      report('error', `[ceiling_inspection] ceiling/${c.id}: inspection_layer must be non-empty`);
    }
    if (c.inspection_opacity !== undefined && (!Number.isFinite(c.inspection_opacity) || c.inspection_opacity < 0 || c.inspection_opacity > 1)) {
      report('error', `[ceiling_inspection] ceiling/${c.id}: inspection_opacity must be between 0 and 1`);
    }
    if (c.inspection_opacity !== undefined && c.inspection_layer === undefined) {
      report('error', `[ceiling_inspection] ceiling/${c.id}: inspection_opacity requires inspection_layer`);
    }
  }

  // === proximity check ===
  for (const rule of rules.proximity) {
    let aItems: Positioned[] = [];
    if (rule.a.file === 'electrical') aItems = electrical.filter((e) => matchItem(e, rule.a.match));
    else if (rule.a.file === 'plumbing') aItems = plumbing.filter((p) => matchItem(p, rule.a.match));

    for (const a of aItems) {
      if (a.x === undefined || a.z === undefined) continue; // 解算失败已在上面报 error
      let bItems: Positioned[] = [];
      if (rule.b.target === 'room_edge') {
        const room = roomMap.get(a.room);
        if (!room) continue;
        const minX = room.x - room.width / 2;
        const maxX = room.x + room.width / 2;
        const minZ = room.z - room.depth / 2;
        const maxZ = room.z + room.depth / 2;
        const dToEdge = Math.min(
          Math.abs(a.x! - minX), Math.abs(a.x! - maxX),
          Math.abs(a.z! - minZ), Math.abs(a.z! - maxZ)
        );
        if (dToEdge > rule.max_distance) {
          report(rule.severity, `[proximity] ${rule.id}: ${a.id} 距房间边缘 ${dToEdge.toFixed(2)}m (>${rule.max_distance}m)`);
        }
        continue;
      }

      if (rule.b.file === 'furniture') {
        bItems = furnitureItems
          .filter((f) => matchItem(f.item, rule.b.match!))
          .filter((f) => !rule.b.same_room || f.item.room === a.room)
          .map((f) => f.item);
      } else if (rule.b.file === 'ceiling') {
        const matched = ceiling
          .filter((c) => !rule.b.match?.type || c.type === rule.b.match.type)
          .filter((c) => !rule.b.same_room || c.room === a.room);
        // 匹配上却无平面位置的吊顶条目不得静默过滤：位置缺失是数据缺陷，显形为 error
        // （与点位 [placement]、家具 [furniture] 的 fail-closed 口径一致）。
        for (const c of matched) {
          if (c.x === undefined || c.z === undefined) {
            report('error', `[proximity] ${rule.id}: ceiling/${c.id} 缺少平面位置，无法参与邻近校验`);
          }
        }
        bItems = matched
          .filter((c) => c.x !== undefined && c.z !== undefined)
          .map((c) => ({ id: c.id, room: c.room, x: c.x!, z: c.z! }));
      } else if (rule.b.file === 'electrical') {
        bItems = electrical.filter((e) => matchItem(e, rule.b.match!));
      }

      if (bItems.length === 0) continue;
      const nearest = bItems.reduce((best, b) => {
        const d = dist(a.x!, a.z!, b.x!, b.z!);
        return d < best.d ? { d, b } : best;
      }, { d: Infinity, b: bItems[0] });

      if (nearest.d > rule.max_distance) {
        report(rule.severity, `[proximity] ${rule.id}: ${a.id} ↔ ${nearest.b.id} 距离 ${nearest.d.toFixed(2)}m (>${rule.max_distance}m)`);
      }
    }
  }

  // === clearance check ===
  // （二阶段 Stage 2）家具位置一律取共享解算结果（上文 buildPlacementIndexes 产物，
  // 与 3D/DXF/点位解算同源），不再直读声明 x/z：anchor/墙锚家具没有声明 x/z，直读
  // 会把它们静默排除出通道校验（ld.sofa_3seat 即因此退出 0.50m 检查）。绝对家具
  // 仍走声明值，数学/阈值/级别与修复前一致。
  for (const [roomId, items] of Object.entries(furnishings)) {
    const room = roomMap.get(roomId);
    if (!room) continue;
    const roomMinX = room.x - room.width / 2;
    const roomMaxX = room.x + room.width / 2;
    const roomMinZ = room.z - room.depth / 2;
    const roomMaxZ = room.z + room.depth / 2;

    for (const fi of items as Array<{ id?: string; type: string; x?: number; z?: number; rotation?: number }>) {
      if (!rules.clearance.furniture_types.includes(fi.type)) continue;
      // 位置来源：绝对声明优先（与修复前一致）；否则取共享解算的宿主位置。
      let px = fi.x;
      let pz = fi.z;
      if (px === undefined || pz === undefined) {
        // 无稳定 id 的条目（count-only/type-only）本来就没有平面几何，沿用旧行为跳过；
        // 有 id 却解不出位置是定位失败，显形为 error，禁止静默跳过（S1 无静默过滤规则）。
        if (fi.id === undefined) continue;
        const host = mountHosts.get(fi.id);
        if (host === undefined || host.x === undefined || host.z === undefined) {
          const diag = rulesIndexes.furnitureDiagnostics.find((d) => d.id === fi.id)?.diagnostic;
          report('error', `[clearance] ${roomId}/${fi.type} (${fi.id}): 定位解算失败（${diag ?? '家具未解出位置'}），通道校验无法执行`);
          continue;
        }
        px = host.x;
        pz = host.z;
      }
      const dims = FURNITURE_DIMS[fi.type];
      if (!dims) continue;
      const rot = fi.rotation ?? 0;
      const quarter = Math.round(rot / 90) % 2 !== 0;
      const w = quarter ? dims.depth : dims.width;
      const d = quarter ? dims.width : dims.depth;
      const fMinX = px - w / 2, fMaxX = px + w / 2;
      const fMinZ = pz - d / 2, fMaxZ = pz + d / 2;

      const gapWest = fMinX - roomMinX;
      const gapEast = roomMaxX - fMaxX;
      const gapNorth = fMinZ - roomMinZ;
      const gapSouth = roomMaxZ - fMaxZ;

      const gaps = [
        { side: 'west', gap: gapWest, flush: gapWest < 0.05 },
        { side: 'east', gap: gapEast, flush: gapEast < 0.05 },
        { side: 'north', gap: gapNorth, flush: gapNorth < 0.05 },
        { side: 'south', gap: gapSouth, flush: gapSouth < 0.05 },
      ];
      const nonFlush = gaps.filter((g) => !g.flush);
      for (const g of nonFlush) {
        if (g.gap > 0.05 && g.gap < rules.clearance.min_passage) {
          report(rules.clearance.severity, `[clearance] ${roomId}/${fi.type}: ${g.side}侧通道 ${g.gap.toFixed(2)}m (<${rules.clearance.min_passage}m)`);
        }
      }
    }
  }

  // === name_consistency check ===
  const nc = rules.name_consistency;
  const geomNames = new Map(modelGeom.rooms.map((r) => [r.id, r.name]));
  const houseRooms = [...(houseYaml.rooms ?? []), ...(houseYaml.gift_areas ?? [])];
  for (const hr of houseRooms) {
    if (nc.exempt_ids.includes(hr.id)) continue;
    const geomName = geomNames.get(hr.id);
    if (geomName === undefined) continue;
    if (geomName !== hr.name) {
      report(nc.severity, `[name] room "${hr.id}": house.yaml="${hr.name}" vs model-geometry="${geomName}"`);
    }
  }

  // === output ===
  for (const w of warnings) console.warn(`WARN  ${w}`);
  for (const e of errors) console.error(`ERROR ${e}`);

  if (errors.length > 0) {
    console.error(`\nverify-rules: ${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(`verify-rules: OK (${warnings.length} warning(s))`);
}

main();
