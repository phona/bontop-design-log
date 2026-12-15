/**
 * 全屋面板排版图生成器（docs/panel-layout.md）。
 *
 * 2026-12-14 业主裁定（权衡 8 / CROSS-02）：面板高度按房间家具定，并产出全屋面板排版图；
 * 本表必须从配置派生（每次重算，不手写表格）。
 *
 * 数据源：config/electrical.yaml（点位声明与 h）、config/electrical-topology.yaml（回路/控制组，
 * 回路归属走 shared/point-circuits.ts 单一派生）、config/layout/model-geometry.yaml（房间名、墙材质）、
 * config/house.yaml（挂载宿主）、config/materials.yaml 室内门外观色（门扇奶白 CROSS-02）。
 * 点位平面位置走 shared/point-placement.ts 单一解算（与 3D/DXF/MEP 同口径）。
 *
 * 用法：node --import tsx scripts/docs/generate-panel-layout.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { derivePointCircuits, type PointCircuitTopologyLike } from '../../shared/point-circuits.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { pointPlacementIndex, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import { suppressedWallIdSet } from '../../shared/suppression.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { loadElectricalConfig } from '../../server/config-loader.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'docs/panel-layout.md');

const PANEL_TYPES = new Set([
  'socket',
  'floor_socket',
  'switch',
  'switch_2way',
  'network',
  'ac_controller',
  'strong_panel',
  'weak_panel',
]);

const TYPE_LABEL: Record<string, string> = {
  socket: '插座',
  floor_socket: '地插',
  switch: '开关',
  switch_2way: '双控开关',
  network: '网口',
  ac_controller: '空调线控面板',
  strong_panel: '强电箱',
  weak_panel: '弱电箱',
};

const STRUCTURE_LABEL: Record<string, string> = {
  shear: '剪力墙',
  fill: '填充墙',
  curtain: '幕墙',
  new_partition: '新隔墙',
};

interface PointLike {
  id: string;
  room: string;
  type: string;
  wall?: string;
  wall_side?: string;
  along?: number;
  face_offset?: number;
  mount?: { furniture_id: string; face: string; along: number; face_offset?: number; surface_gap?: number };
  anchor?: { source: string; id: string };
  absolute?: boolean;
  x?: number;
  z?: number;
  height?: number;
  count?: number;
  status?: string;
  note?: string;
}

interface ControlLike {
  id: string;
  kind: string;
  switch_point_ids?: string[];
  sensor_point_ids?: string[];
  target_point_ids?: string[];
}

interface WallLike {
  id?: string;
  structure?: string;
  structure_status?: string;
  suppressed?: unknown;
}

interface RoomLike {
  id: string;
  name?: string;
}

function readYaml<T>(rel: string): T {
  return yaml.load(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as T;
}

function snippet(note: string | undefined, max = 90): string {
  if (!note) return '—';
  const first = note.split(/[。；]/u)[0]?.trim() ?? '';
  const text = first.length > max ? `${first.slice(0, max)}…` : first;
  return text.replace(/\|/g, '\\|');
}

function controlRoles(point: PointLike, controls: readonly ControlLike[]): string {
  const roles: string[] = [];
  for (const control of controls) {
    if ((control.switch_point_ids ?? []).includes(point.id)) {
      let role = control.kind;
      if (control.kind === 'switch_2way') role = '双控端点';
      else if (control.kind === 'switch') role = '单控';
      else if (control.kind === 'switch_multiway') {
        // 中途点位的 note 写「本点为…中途开关（一开多控）」（其后的说明不以「为」接续）；
        // 两端点位的 note 写「本点为…两端之一…中途开关为 <id>」，用 (?!为) 排除。
        role = /本点为[^。；]{0,24}中途开关(?!为)/u.test(point.note ?? '') ? '中途（一开多控）' : '两端（一开双控）';
      }
      roles.push(`${control.id}: ${role}`);
    }
    if ((control.target_point_ids ?? []).includes(point.id)) {
      roles.push(`${control.id}: 受控灯`);
    }
    if ((control.sensor_point_ids ?? []).includes(point.id)) {
      roles.push(`${control.id}: 感应器`);
    }
  }
  return roles.length > 0 ? roles.join('；') : '—';
}

export function buildPanelLayout(): { text: string; panels: number; rooms: number } {
  const electrical = loadElectricalConfig() as unknown as PointLike[];
  const topology = readYaml<PointCircuitTopologyLike & { controls?: ControlLike[] }>('config/electrical-topology.yaml');
  const geometry = readYaml<{ rooms?: RoomLike[]; walls?: unknown[] }>('config/layout/model-geometry.yaml');
  const house = readYaml<{ furnishings?: Record<string, unknown[]> }>('config/house.yaml');
  const materials = readYaml<{ materials?: Array<{ id: string; appearance?: { color?: string } }> }>(
    'config/materials.yaml',
  );
  const door = materials.materials?.find((m) => m.id === 'interior_door_01');
  const panelColor = door?.appearance?.color;
  if (!panelColor) {
    throw new Error('config/materials.yaml 缺少 interior_door_01 的外观色（门扇奶白 CROSS-02 的色值来源）');
  }

  const layout = resolveLayout(geometry as never);
  const indexes = buildPlacementIndexes({
    geometry: layout,
    furnishings: (house.furnishings ?? {}) as never,
  });
  const suppressed = suppressedWallIdSet(layout.walls as never);
  const wallById = new Map<string, WallLike>();
  for (const wall of layout.walls as unknown as WallLike[]) {
    if (wall.id) wallById.set(wall.id, wall);
  }
  const rooms = (layout.rooms as unknown as RoomLike[]) ?? (geometry.rooms ?? []);
  const roomName = new Map(rooms.map((r) => [r.id, r.name ?? r.id]));

  const panels = electrical.filter((p) => PANEL_TYPES.has(p.type));
  const siblings = pointPlacementIndex(electrical as never);
  const others = electrical.length - panels.length;
  const controls = topology.controls ?? [];
  const { pointCircuits } = derivePointCircuits(topology);

  const failures: string[] = [];
  interface Row {
    room: string;
    point: PointLike;
    x?: number;
    z?: number;
    location: string;
    world: string;
    material: string;
  }
  const rows: Row[] = [];
  for (const point of panels) {
    const res = resolvePointPlacementInWalls(point as never, indexes.pointWalls, indexes.mountHosts, siblings);
    let x: number | undefined;
    let z: number | undefined;
    let location = '';
    if (res.placement) {
      x = res.placement.x;
      z = res.placement.z;
    } else {
      failures.push(`${point.id}: ${res.diagnostic ?? '点位定位解算失败（解算器未返回诊断）'}`);
    }
    if (point.mount) {
      location = `挂载 ${point.mount.furniture_id} ${point.mount.face} along=${point.mount.along}${
        point.mount.face_offset !== undefined ? ` face_offset=${point.mount.face_offset}` : ''
      }`;
    } else if (point.wall) {
      location = `${point.wall} ${point.wall_side ?? '?'} 面 along=${point.along ?? '—'}${
        point.face_offset !== undefined ? ` face_offset=${point.face_offset}` : ''
      }`;
    } else if (point.anchor) {
      location = `anchor ${point.anchor.source}:${point.anchor.id}`;
    } else if (point.absolute || point.x !== undefined || point.z !== undefined) {
      location = `绝对定位声明 (${point.x ?? '—'}, ${point.z ?? '—'})`;
    } else {
      location = '定位来源未声明';
    }
    const world =
      x !== undefined && z !== undefined
        ? `(${Number(x.toFixed(4))}, ${Number(z.toFixed(4))})`
        : '（解算失败）';
    let material: string;
    if (point.wall) {
      const wall = wallById.get(point.wall);
      if (!wall) material = `墙 ${point.wall}（未找到）`;
      else if (suppressed.has(point.wall)) material = '不可挂（suppress）';
      else if (wall.structure) {
        material = `${STRUCTURE_LABEL[wall.structure] ?? wall.structure}${wall.structure_status ? `/${wall.structure_status}` : ''}`;
      } else material = '实体墙（结构未声明）';
    } else if (point.mount) {
      material = `柜面挂载（${point.mount.furniture_id}）`;
    } else {
      material = '—';
    }
    rows.push({ room: point.room, point, x, z, location, world, material });
  }

  if (failures.length > 0) {
    throw new Error(`docs/panel-layout.md 未生成：${failures.length} 条定位失败：\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  }

  const lines: string[] = [];
  lines.push('# 全屋面板排版图（配置派生）');
  lines.push('');
  lines.push('> 高度口径：面板高度按房间家具定（各点位 h 取自 `config/electrical.yaml` 声明，不强制全屋统一；本表由生成器派生，不手改）。');
  lines.push('> 生成命令：`node --import tsx scripts/docs/generate-panel-layout.ts`（2026-12-14 业主裁定 权衡 8 / CROSS-02）。');
  lines.push('> 数据源：`config/electrical.yaml`（点位声明与 h）、`config/electrical-topology.yaml`（回路/控制组）、`config/layout/model-geometry.yaml`（房间名与墙材质）、`config/house.yaml`（挂载宿主）、`config/materials.yaml` 室内门外观色。点位平面位置走 `shared/point-placement.ts` 单一解算，回路走 `shared/point-circuits.ts` 单一派生。');
  lines.push(
    `> 范围：面板点位 ${panels.length} 个（socket / floor_socket / switch / switch_2way / network / ac_controller / strong_panel / weak_panel）；` +
      `全屋点位总数 ${electrical.length}（其余 ${others} 个为灯具、起夜灯、感应器，另见 docs/dressing-map.md）。`,
  );
  lines.push(`> 面板采购色值：\`${panelColor}\`（门扇奶白，2026-12-14 业主裁定 CROSS-02，交底前实物对色）。`);
  lines.push('');

  const roomOrder: string[] = [];
  for (const r of rooms) if (!roomOrder.includes(r.id)) roomOrder.push(r.id);
  for (const row of rows) if (!roomOrder.includes(row.room)) roomOrder.push(row.room);

  for (const room of roomOrder) {
    const roomRows = rows.filter((r) => r.room === room);
    if (roomRows.length === 0) continue;
    lines.push(`## ${roomName.get(room) ?? room}（\`${room}\`）`);
    lines.push('');
    lines.push('| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const row of roomRows) {
      const p = row.point;
      const isSwitch = p.type === 'switch' || p.type === 'switch_2way';
      const count = p.count ?? 1;
      const panelCount = isSwitch ? `${count}${count > 1 ? ' 键' : ' 位'}` : `${count} 位`;
      const circuit = pointCircuits.get(p.id) ?? '—';
      const roles = controlRoles(p, controls);
      const statusTag = p.status === 'pending' ? 'status=pending；' : '';
      const remark = snippet(p.note);
      lines.push(
        `| ${p.id} | ${TYPE_LABEL[p.type] ?? p.type} | ${panelCount} | ${row.location} | ${row.world} | ${p.height ?? '—'} | ${circuit} | ${roles} | ${row.material} | \`${panelColor}\` | ${statusTag}${remark} |`,
      );
    }
    lines.push('');
  }

  return { text: lines.join('\n'), panels: panels.length, rooms: roomOrder.length };
}

export function buildPanelLayoutText(): string {
  return buildPanelLayout().text;
}

function main(): void {
  try {
    const { text, panels, rooms } = buildPanelLayout();
    fs.writeFileSync(OUT, text, 'utf8');
    console.log(`docs/panel-layout.md written: ${panels} panels across ${rooms} rooms`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && /generate-panel-layout\.(ts|js)$/u.test(process.argv[1])) main();
