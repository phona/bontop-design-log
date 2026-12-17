/**
 * 几何驱动渲染锁定清单生成器（2026-12-17 业主提议：通过模型几何数据生成
 * 渲染提示词，再给模型出图——替代手写 views.json lock 里可由几何派生的部分）。
 *
 * 由来：手写锁定清单靠人肉审计坐标（客厅筒灯 NDC、空调槽 x 范围、画框外
 * 判定），模型一改就过期，且已实证写错过（餐厅回字边吊被误判编造删掉）。
 * 本生成器只读 config 几何真相 + views.json 机位，自动派生：
 *   吊顶分区（ceiling.yaml area/thickness→底标高）、空调风口行
 *   （hvac.yaml terminals 按立面分组拼连续行）、灯位（electrical.yaml
 *   absolute 灯点）、家具（house.yaml 经 shared/furniture-placement 同一份
 *   解算）、玻璃幕墙段（model-geometry suppressed/curtain 墙）。
 * 每件元素按机位相机（FOV 55°、16:9、tilt，与 shoot.mjs 拍摄口径一致）
 * 投影到画面坐标，标注入画位置（画面宽/高百分比）或画框外——画框外元素
 * 只许光效/不画灯体槽体的判定由此自动得出，不再手写。
 *
 * 纪律：只读 config，不另算摆位（家具走 buildPlacementIndexes 同一解算，
 * 解算失败显形报错不静默跳过）；生成文本写回 views.json 的 lock_geo 字段，
 * shoot.mjs 拼提示词时附在手写 lock 之后。手写 lock 保留审美/材质/小物
 * 白名单等几何派生不出的部分；两者冲突时以 lock_geo（几何）为准。
 * 模型改动后重跑本命令刷新 lock_geo，禁止手改 lock_geo。
 *
 * 用法：
 *   npm run shots:gen-lock -- --only living,dining          打印生成清单与手写 lock 对照
 *   npm run shots:gen-lock -- --only living,dining --write  写回 views.json lock_geo
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import { loadCeilingConfig, loadElectricalConfig } from '../../../server/config-loader.js';
import { ceilingZoneBottomY } from '../../../shared/ceiling-takeoff.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { parseProjectHvacFacts } from '../../../shared/project-render-facts-schema.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const VIEWS_PATH = join(HERE, 'views.json');

/** 与 app 相机/shoot.mjs 一致：垂直 FOV 55°、1600×900。 */
export const CAMERA_FOV_DEG = 55;
export const CAMERA_ASPECT = 16 / 9;

export interface ViewDef {
  id: string;
  title: string;
  room: string;
  pos: [number, number, number];
  target: [number, number, number];
  tilt?: number;
  lock?: string;
  lock_geo?: string;
  [key: string]: unknown;
}

export interface Projected {
  /** NDC x：-1 左缘，+1 右缘。 */
  nx: number;
  /** NDC y：-1 下缘，+1 上缘。 */
  ny: number;
  /** 相机前方距离（米），<=0 为身后。 */
  depth: number;
  inFrame: boolean;
}

type Vec3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/**
 * 世界点 → 画面 NDC。口径与 three.js PerspectiveCamera.lookAt + rotateZ(tilt)
 * 一致（shoot.mjs 拍摄即此）：zAxis = pos-target，xAxis = up×zAxis，
 * yAxis = zAxis×xAxis；tilt 为绕相机 z 轴滚转，屏幕坐标反向旋转。
 * 已用客厅东边带筒灯手写审计值校验（NDC y +0.63..+0.78、吸顶灯 +1.30）。
 */
export function projectPoint(view: Pick<ViewDef, 'pos' | 'target' | 'tilt'>, p: Vec3): Projected {
  const zAxis = norm(sub(view.pos, view.target));
  const xAxis = norm(cross([0, 1, 0], zAxis));
  const yAxis = cross(zAxis, xAxis);
  const d = sub(p, view.pos);
  const cx = dot(d, xAxis);
  const cy = dot(d, yAxis);
  const cz = dot(d, zAxis);
  const depth = -cz;
  const t = Math.tan((CAMERA_FOV_DEG / 2) * (Math.PI / 180));
  let nx = depth !== 0 ? cx / depth / (t * CAMERA_ASPECT) : Number.POSITIVE_INFINITY;
  let ny = depth !== 0 ? cy / depth / t : Number.POSITIVE_INFINITY;
  const tilt = view.tilt ?? 0;
  if (tilt !== 0) {
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    [nx, ny] = [nx * c + ny * s, -nx * s + ny * c];
  }
  return { nx, ny, depth, inFrame: depth > 0 && Math.abs(nx) <= 1 && Math.abs(ny) <= 1 };
}

/** 画面位置描述：入画给宽/高百分比（自左/自上），画框外给方向。 */
export function frameLabel(pr: Projected): string {
  if (pr.depth <= 0) return '机位身后，不入画';
  if (pr.inFrame) {
    const w = Math.round(((pr.nx + 1) / 2) * 100);
    const h = Math.round(((1 - pr.ny) / 2) * 100);
    return `入画（画面宽约${w}%、高约${h}%处）`;
  }
  const dirs: string[] = [];
  if (pr.ny > 1) dirs.push('画框上沿外');
  if (pr.ny < -1) dirs.push('画框下沿外');
  if (pr.nx < -1) dirs.push('画框左外');
  if (pr.nx > 1) dirs.push('画框右外');
  return `${dirs.join('+')}，不入画`;
}

export interface TerminalLike {
  id: string;
  mount_face?: string;
  length?: number;
  finish?: string;
  grille_height?: number;
  position: { x: number; y: number; z: number };
}

export interface TerminalRow {
  mountFace: string;
  /** 立面平面坐标：south/north/bottom 行为 z，east/west 行为 x。 */
  plane: number;
  y: number;
  /** 沿行轴向（x 或 z）的连续覆盖区间（功能段+装饰段合并）。 */
  spans: Array<[number, number]>;
  finish?: string;
  ids: string[];
}

/**
 * 风口端子按（立面，平面坐标）分组，沿轴向把相接/重叠的功能段与装饰段
 * 合并成外观连续行——渲染口径是整条连续槽、分界不可见（侧长底短定型）。
 */
export function groupTerminalRows(terminals: TerminalLike[]): TerminalRow[] {
  const groups = new Map<string, TerminalRow & { raw: Array<[number, number]> }>();
  for (const t of terminals) {
    if (!t.mount_face || t.length === undefined) continue;
    const alongZ = t.mount_face === 'east' || t.mount_face === 'west';
    const plane = alongZ ? t.position.x : t.position.z;
    const center = alongZ ? t.position.z : t.position.x;
    const key = `${t.mount_face}@${plane.toFixed(3)}`;
    let g = groups.get(key);
    if (!g) {
      g = { mountFace: t.mount_face, plane, y: t.position.y, spans: [], raw: [], finish: t.finish, ids: [] };
      groups.set(key, g);
    }
    g.raw.push([center - t.length / 2, center + t.length / 2]);
    g.ids.push(t.id);
  }
  const rows: TerminalRow[] = [];
  for (const g of groups.values()) {
    const sorted = g.raw.sort((a, b) => a[0] - b[0]);
    const spans: Array<[number, number]> = [];
    for (const s of sorted) {
      const last = spans[spans.length - 1];
      if (last && s[0] <= last[1] + 0.01) last[1] = Math.max(last[1], s[1]);
      else spans.push([...s]);
    }
    rows.push({ mountFace: g.mountFace, plane: g.plane, y: g.y, spans, finish: g.finish, ids: g.ids });
  }
  return rows.sort((a, b) => a.mountFace.localeCompare(b.mountFace) || a.plane - b.plane);
}

const f2 = (n: number): string => n.toFixed(2);
const FACE_CN: Record<string, string> = {
  south: '南立面', north: '北立面', east: '东立面', west: '西立面', bottom: '底面',
};
/** finish 以 config 为准自动跟随（如白色线型款落地改 finish 后生成文本同步）。 */
const FINISH_CN: Record<string, string> = {
  white_louver_black_slot: '白框黑线双层百叶',
  white_linear_louver: '白色线型百叶（全白细线，无黑线黑框）',
  white_abs_matte: '全白哑光ABS',
};

function rowPoint(row: TerminalRow, along: number): Vec3 {
  return row.mountFace === 'east' || row.mountFace === 'west'
    ? [row.plane, row.y, along]
    : [along, row.y, row.plane];
}

export function describeTerminalRow(view: ViewDef, row: TerminalRow): string {
  const alongZ = row.mountFace === 'east' || row.mountFace === 'west';
  const axis = alongZ ? 'z' : 'x';
  const parts = row.spans.map(([a, b]) => {
    const pa = projectPoint(view, rowPoint(row, a));
    const pb = projectPoint(view, rowPoint(row, b));
    const anyIn = Array.from({ length: 9 }, (_, i) => a + ((b - a) * i) / 8)
      .some((v) => projectPoint(view, rowPoint(row, v)).inFrame);
    const vis = anyIn
      ? `两端${frameLabel(pa)}→${frameLabel(pb)}`
      : `整段${frameLabel(pa.depth > 0 && pb.depth > 0 ? (Math.abs(pa.ny) < Math.abs(pb.ny) ? pa : pb) : pa)}`;
    return `${axis}[${f2(a)},${f2(b)}]长${f2(b - a)}m（${vis}）`;
  });
  const planeLabel = alongZ ? `x=${f2(row.plane)}` : `z=${f2(row.plane)}`;
  const form = row.mountFace === 'bottom'
    ? '底面短回风口（全白，严禁画成灰/黑格栅、严禁挪到侧立面）'
    : '外观连续一条、分界不可见，不顶墙不绕角';
  return `${FACE_CN[row.mountFace] ?? row.mountFace}风口行（${planeLabel}，槽心高${f2(row.y)}m，${FINISH_CN[row.finish ?? ''] ?? row.finish ?? 'finish未声明'}）：${parts.join('；')}。${form}；画框外部分严禁挪进画面、严禁在其它立面/窗头/横梁面新增槽。`;
}

interface GeoContext {
  rooms: Map<string, { id: string; name: string; x: number; z: number; width: number; depth: number; height: number }>;
  ceiling: ReturnType<typeof loadCeilingConfig>;
  electrical: ReturnType<typeof loadElectricalConfig>;
  terminals: TerminalLike[];
  furniture: Map<string, { x?: number; z?: number; width?: number; depth?: number; rotation?: number }>;

  furnitureRoom: Map<string, string>;
  furnitureType: Map<string, string>;
  glassWalls: Array<{ id?: string; x1: number; z1: number; x2: number; z2: number; rooms?: string[] }>;
}

function loadContext(): GeoContext {
  const catalog = ProjectCatalog.load('.');
  const rooms = new Map(catalog.getRooms().map((r) => [r.id, r]));
  const furnishings = catalog.getFurnishings();
  const { mountHosts, furnitureDiagnostics } = buildPlacementIndexes({
    geometry: { walls: catalog.getWalls() },
    furnishings,
    anchors: { rooms },
  });
  if (furnitureDiagnostics.length) {
    throw new Error(`家具解算失败（不静默跳过）：${furnitureDiagnostics.map((d) => `${d.id}: ${d.diagnostic}`).join('; ')}`);
  }
  const furnitureRoom = new Map<string, string>();
  const furnitureType = new Map<string, string>();
  for (const [roomId, items] of Object.entries(furnishings)) {
    for (const item of items) {
      if (item.id) {
        furnitureRoom.set(item.id, roomId);
        furnitureType.set(item.id, item.type);
      }
    }
  }
  const hvac = parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8'));
  const terminals = (hvac.plans[0]?.diagram.terminals ?? []) as unknown as TerminalLike[];
  const glassWalls = catalog.getWalls()
    .filter((w) => w.structure === 'curtain' || w.suppressed !== undefined)
    .map((w) => ({ id: w.id, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, rooms: w.rooms }));
  return {
    rooms,
    ceiling: loadCeilingConfig(),
    electrical: loadElectricalConfig(),
    terminals,
    furniture: mountHosts,
    furnitureRoom,
    furnitureType,
    glassWalls,
  };
}

/** 生成单个机位的几何锁定清单（纯 config 派生，禁止手改生成结果）。 */
export function generateLockGeo(view: ViewDef, ctx: GeoContext): string {
  const room = ctx.rooms.get(view.room);
  if (!room) throw new Error(`机位 ${view.id} 的 room=${view.room} 在 model-geometry 查无`);
  const lines: string[] = [
    `【几何锁定·自动生成，源 config 几何+机位投影，与手写 lock 冲突时以本段为准】房间${room.name}（${view.room}）原顶高${f2(room.height)}m，平面 x[${f2(room.x - room.width / 2)},${f2(room.x + room.width / 2)}] z[${f2(room.z - room.depth / 2)},${f2(room.z + room.depth / 2)}]。`,
  ];

  // 吊顶分区：本房间全部 drop/铝扣板区，底标高与平面范围逐区列明；
  // 未被分区覆盖的顶面即原顶——回字边吊/服务带是否存在以此为准，不靠手写记忆。
  const zones = ctx.ceiling.filter((z) => z.room === view.room && z.area);
  if (zones.length) {
    const desc = zones.map((z) => {
      const [x1, z1, x2, z2] = z.area as [number, number, number, number];
      const bottom = ceilingZoneBottomY(z, room.height);
      const corners = z.corner_radii
        ? `，圆角${Object.entries(z.corner_radii).filter(([, v]) => v).map(([k, v]) => `${k} R${Math.round((v as number) * 1000)}`).join('/')}`
        : '';
      const samples = [x1, (x1 + x2) / 2, x2].flatMap((sx) =>
        [z1, (z1 + z2) / 2, z2].map((sz) => projectPoint(view, [sx, bottom, sz])));
      const vis = samples.some((pr) => pr.inFrame)
        ? '底面部分入画'
        : `底面${frameLabel(samples.find((pr) => pr.depth > 0) ?? samples[0])}`;
      return `${z.id}（${z.type === 'aluminum_buckle' ? '铝扣板' : '边吊/假梁'}，x[${f2(x1)},${f2(x2)}] z[${f2(z1)},${f2(z2)}]，底${f2(bottom)}m${corners}，${vis}）`;
    });
    lines.push(`吊顶分区共${zones.length}区：${desc.join('；')}。分区外顶面为原顶${f2(room.height)}m；吊顶形态只许按以上分区画，禁止新增/删除边吊、禁止把边吊画成悬浮灯槽/回字灯带。`);
  } else {
    lines.push(`本房间无吊顶分区，全顶为原顶${f2(room.height)}m，禁止编造边吊/假梁。`);
  }

  // 空调风口行：只列平面与跨度都与本房间范围真重叠的行（邻房行不混入；
  // 客餐厅设备带南北两行同属 living_dining，两行都列、入画判定自动区分）。
  const rows = groupTerminalRows(ctx.terminals).filter((row) => {
    const alongZ = row.mountFace === 'east' || row.mountFace === 'west';
    const inPlane = alongZ
      ? row.plane >= room.x - room.width / 2 && row.plane <= room.x + room.width / 2
      : row.plane >= room.z - room.depth / 2 && row.plane <= room.z + room.depth / 2;
    const inSpan = row.spans.some(([a, b]) => alongZ
      ? b >= room.z - room.depth / 2 && a <= room.z + room.depth / 2
      : b >= room.x - room.width / 2 && a <= room.x + room.width / 2);
    return inPlane && inSpan;
  });
  if (rows.length) {
    lines.push(`空调风口共${rows.length}行：${rows.map((r) => describeTerminalRow(view, r)).join(' ')}`);
  } else {
    lines.push('本房间无空调风口行，画面内出现任何长槽/格栅风口即编造。');
  }

  // 灯位：absolute 灯点逐盏计数+投影判定（入画画灯体、画框外只画光效）。
  const lights = ctx.electrical.filter(
    (p) => p.room === view.room && p.id.startsWith('light_') && p.absolute && p.x !== undefined && p.z !== undefined && p.height !== undefined,
  );
  if (lights.length) {
    const desc = lights.map((p) => {
      const pr = projectPoint(view, [p.x as number, p.height as number, p.z as number]);
      return `${p.id}（${p.type}，x=${f2(p.x as number)} z=${f2(p.z as number)} h=${f2(p.height as number)}，${p.temp ?? '?'}K，${frameLabel(pr)}）`;
    });
    lines.push(`顶面/绝对灯位共${lights.length}盏，逐盏：${desc.join('；')}。数量位置严格按此，禁止漏画入画灯、禁止把画框外灯体移进画面、禁止新增筒灯/射灯/灯带。`);
  }

  // 家具：本房间已解算家具，中心入画详列、画框外只列 id 计数（防膨胀仍锁挪入）。
  const furn = [...ctx.furniture.entries()]
    .filter(([id]) => ctx.furnitureRoom.get(id) === view.room)
    .sort(([a], [b]) => a.localeCompare(b));
  if (furn.length) {
    const inFrame: string[] = [];
    const outFrame: string[] = [];
    for (const [id, f] of furn) {
      if (f.x === undefined || f.z === undefined) throw new Error(`家具 ${id} 解算无坐标`);
      const pr = projectPoint(view, [f.x, 0.6, f.z]);
      if (pr.inFrame) {
        const dims = f.width !== undefined && f.depth !== undefined
          ? `，平面${f2(f.width)}×${f2(f.depth)}m` : '';
        inFrame.push(`${id}（${ctx.furnitureType.get(id)}，中心x=${f2(f.x)} z=${f2(f.z)}${dims}，${frameLabel(pr)}）`);
      } else {
        outFrame.push(id);
      }
    }
    lines.push(`家具共${furn.length}件（解算摆位），中心入画${inFrame.length}件：${inFrame.join('；') || '无'}。中心在画框外${outFrame.length}件（${outFrame.join('、')}）只许边缘局部露入、严禁整件挪进画面。入画家具不删除不移位不改尺寸，禁止新增大件。`);
  }

  // 玻璃幕墙段：suppressed/curtain 墙中与本房间相邻者。
  const glass = ctx.glassWalls.filter((w) => w.rooms?.includes(view.room));
  if (glass.length) {
    const desc = glass.map((w) => {
      const mid = projectPoint(view, [(w.x1 + w.x2) / 2, 1.4, (w.z1 + w.z2) / 2]);
      return `${w.id ?? '幕墙段'}（x[${f2(Math.min(w.x1, w.x2))},${f2(Math.max(w.x1, w.x2))}] z[${f2(Math.min(w.z1, w.z2))},${f2(Math.max(w.z1, w.z2))}]，段心${frameLabel(mid)}）`;
    });
    lines.push(`玻璃幕墙段共${glass.length}段：${desc.join('；')}。玻璃范围严格按此，严禁渲染成实体墙，实体段严禁改玻璃。`);
  }

  return lines.join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const argVal = (name: string): string | null => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const registry = JSON.parse(readFileSync(VIEWS_PATH, 'utf8')) as { views: ViewDef[] };
  const only = argVal('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
  const views = only ? registry.views.filter((v) => only.includes(v.id)) : registry.views;
  if (!views.length) {
    console.error('no views matched --only');
    process.exit(2);
  }
  const ctx = loadContext();
  for (const view of views) {
    const geo = generateLockGeo(view, ctx);
    console.log(`\n===== ${view.id}（${view.title}）几何锁定 ${geo.length} 字 =====`);
    console.log(geo);
    console.log(`----- 手写 lock ${view.lock?.length ?? 0} 字（对照，审美/材质/小物部分保留）-----`);
    console.log(view.lock ?? '(无)');
    if (args.includes('--write')) view.lock_geo = geo;
  }
  if (args.includes('--write')) {
    writeFileSync(VIEWS_PATH, `${JSON.stringify(registry, null, 1)}\n`);
    console.log(`\n已写回 views.json lock_geo：${views.map((v) => v.id).join(', ')}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
