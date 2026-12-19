// 主卫东墙（w_mbath_east）along 语义收口：issue #98 删除「along = 绝对 z」历史特例后，
// along 一律是「从墙段起点顶点沿墙向的距离」（与 overlay.yaml wall_region/paint_region 的
// along 区间同一口径）。本文件把受影响家具（2026-11-13 issue #116 通顶柜；2026-11-15
// #98 Tier 1 书房季节柜两腿；2026-11-27 干湿分离放弃后移入主卫的洗手柜；
// 西北卧窄桌已于 2026-12-03 移北墙，不再挂 w_mbath_east）的世界包络用手算基准钉死，
// 并证明越界的 along 不再被静默解析成绝对坐标，而是走 PR-3 已建的摆位诊断链
// （页面 / DXF / verify:furniture）。原 4 件（底柜 + 双悬浮板 + PVC 墙行包管）已随 #116 退役，
// 清单守卫现认镜柜 + 洗手柜 + 两腿 + 东墙衣柜共 5 件（2026-12-02：通顶柜删除，同墙新增镜柜
// mbath.mirror_cabinet 承接；2026-12-02 晚：新增主卫东墙单段衣柜 mb.wardrobe_mbath_east）。
//
// 期望值全部手算写死（算式见各断言旁注释），不经被测代码推导；墙几何与条目声明从
// config/layout/model-geometry.yaml、config/house.yaml 实读，防止本文件字面输入随配置漂移。
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load as loadYaml } from 'js-yaml';
import { resolveFurniturePlacement, type FurniturePlacement, type PlacementItem } from '../../shared/furniture-placement.js';
import { wallFaces } from '../../shared/wall-faces.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildProjectDxf } from '../../shared/dxf/project-dxf.js';
import type { FurnishingItem, FurnishingsYaml, HvacDiagram, ResolvedRoom, SceneElement, VertexLayoutYaml } from '../../shared/types.js';
import { FURNITURE_DIMS } from '../../shared/types.js';

const ROOT = resolve(import.meta.dirname, '../..');

interface WallLike { x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: 'centerline' }

// 手抄 config/layout/model-geometry.yaml 的宿主墙几何（下方有实读一致性断言）。
// w_mbath_east：v_bath_ne(2.90,−0.04) → v_bath_s(2.90,3.75)，长 3.79（2026-11-27 量房回填：
//   墙线 2.60→2.90、北端 1.10→−0.04、南端 4.30→3.75）；
// w_mb_east：    v_mb_ne (4.16,5.455) → v_mb_se(4.16,9.80)，长 4.345（2026-11-27 量房回填：
//   墙线 4.20→4.16、北端 5.55→5.455）；
// w_mbath_south：v_mb_sw(0.00,2.655) → v_mbath_se(2.90,2.655)，长 2.90；
// w_west_upper：v_mb_nw(0.00,5.455) → v_sw(0.00,9.80)，但 v_sw 带 radius 0.45 圆角，
// resolveLayout 的直段止于 z=9.35（9.80−0.45）——手抄值须与实读一致，取 9.35。
// 后两面是 #98 Tier 1 新增墙锚家具（洗手柜 / 梳妆台）的宿主墙：DXF 与 SceneBuilder
// 的合成场景只喂 master_bedroom 条目时须含它们，否则健康态即报 wall not found。
// thickness/line_datum（2026-11-29 阶段 1）：挂墙解算按宿主墙声明解完成面距离
//（shared/wall-faces.ts），无声明的墙 fail-closed 拒解；0.12 + centerline 与 config 一致。
// 2026-11-30 阶段 2 几何重标（B6）：w_mbath_east 中线 x 2.90→2.7755、厚 0.12→0.25、
//   起止 z −0.04..3.75 → −0.27..4.0525（长 4.3225）；w_mb_east 中线 x 4.16→4.2654、厚 0.12→0.21、
//   起止 z 5.455..9.80 → 5.23..9.61（长 4.38）；w_mbath_south 中线 z 2.655→2.6025、厚 0.12→0.105、
//   西端 x 0.00→0.1804（长 2.5951）；w_west_upper 中线 x 0.00→0.1804、厚 0.12→0.36、
//   起止 z 5.455..9.80 → 5.23..9.075（圆角切掉 0.45，长 3.845）。
// 2026-12-04 撤销主卫南墙北移：w_mbath_south 中线 z 恢复 2.6025（长 2.5951 不变）。
const WALLS: Record<string, WallLike> = {
  w_mbath_east: { x1: 2.7755, z1: -0.27, x2: 2.7755, z2: 4.0525, thickness: 0.25, line_datum: 'centerline' },
  w_mb_east: { x1: 4.2654, z1: 5.23, x2: 4.2654, z2: 9.61, thickness: 0.21, line_datum: 'centerline' },
  w_mbath_south: { x1: 0.1804, z1: 2.6025, x2: 2.7755, z2: 2.6025, thickness: 0.105, line_datum: 'centerline' },
  w_west_upper: { x1: 0.1804, z1: 5.23, x2: 0.1804, z2: 9.075, thickness: 0.36, line_datum: 'centerline' },
};

function segments(...ids: string[]): Map<string, WallLike[]> {
  return new Map(ids.map((id) => [id, [WALLS[id]]]));
}

function closeTo(actual: number, expected: number, tol = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${actual} ≈ ${expected} (±${tol})`);
}

/** 解析并断言「无诊断 + 有摆位」；诊断路径由本文件后半专测。 */
function resolveOk(item: PlacementItem, wallSegments: Map<string, WallLike[]>): FurniturePlacement {
  const resolution = resolveFurniturePlacement(item, wallSegments);
  assert.equal(resolution.diagnostic, undefined, `unexpected diagnostic: ${resolution.diagnostic ?? ''}`);
  assert.ok(resolution.placement, 'placement must resolve');
  return resolution.placement;
}

/** 实读 house.yaml 的 master_bedroom 条目（按稳定 id 取，深拷贝后可改）。 */
function masterBedroomItems(): FurnishingItem[] {
  const house = loadYaml(readFileSync(`${ROOT}/config/house.yaml`, 'utf8')) as { furnishings: { master_bedroom: FurnishingItem[] } };
  return JSON.parse(JSON.stringify(house.furnishings.master_bedroom)) as FurnishingItem[];
}

/** 实读 house.yaml 的 master_bath 条目（按稳定 id 取，深拷贝后可改）。 */
function masterBathItems(): FurnishingItem[] {
  const house = loadYaml(readFileSync(`${ROOT}/config/house.yaml`, 'utf8')) as { furnishings: { master_bath: FurnishingItem[] } };
  return JSON.parse(JSON.stringify(house.furnishings.master_bath)) as FurnishingItem[];
}

/** 实读 house.yaml 全屋 furnishings（按房间分组），供清单穷尽性守卫遍历。 */
function houseFurnishings(): Record<string, FurnishingItem[]> {
  const house = loadYaml(readFileSync(`${ROOT}/config/house.yaml`, 'utf8')) as { furnishings: Record<string, FurnishingItem[]> };
  return house.furnishings;
}

function byId(items: FurnishingItem[], id: string): FurnishingItem {
  const item = items.find((candidate) => candidate.id === id);
  assert.ok(item, `${id} must be declared in config/house.yaml`);
  return item;
}

/** 奇数 quarter-turn 旋转交换 width/depth（与 verify-furniture-placement / DXF 同一口径）。 */
function worldEnvelope(item: PlacementItem, x: number, z: number, width: number, depth: number): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const quarterTurns = Math.round((item.rotation ?? 0) / 90) % 2 !== 0;
  const [w, d] = quarterTurns ? [depth, width] : [width, depth];
  return { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 };
}

/** 主卧房间实读 model-geometry.yaml（DXF / 场景输入随配置走，不在本文件手抄第二份）。 */
function masterBedroomRoom(): ResolvedRoom {
  const layout = resolveLayout(loadYaml(readFileSync(`${ROOT}/config/layout/model-geometry.yaml`, 'utf8')) as VertexLayoutYaml);
  const room = layout.rooms.find((candidate) => candidate.id === 'master_bedroom');
  assert.ok(room, 'master_bedroom must exist in model-geometry.yaml');
  return room;
}

/** 主卫房间实读 model-geometry.yaml（通顶柜 / 洗手柜已移入主卫，见下）。 */
function masterBathRoom(): ResolvedRoom {
  const layout = resolveLayout(loadYaml(readFileSync(`${ROOT}/config/layout/model-geometry.yaml`, 'utf8')) as VertexLayoutYaml);
  const room = layout.rooms.find((candidate) => candidate.id === 'master_bath');
  assert.ok(room, 'master_bath must exist in model-geometry.yaml');
  return room;
}

describe('w_mbath_east / w_mb_east along 语义（issue #98：绝对 z 特例已删）', () => {
  it('两面宿主墙几何与 model-geometry.yaml 实读一致（沿墙距离的起算原点）', () => {
    const layout = resolveLayout(loadYaml(readFileSync(`${ROOT}/config/layout/model-geometry.yaml`, 'utf8')) as VertexLayoutYaml);
    for (const [id, wall] of Object.entries(WALLS)) {
      const declared = layout.walls.find((candidate) => candidate.id === id);
      assert.ok(declared, `${id} must exist in model-geometry.yaml`);
      closeTo(declared.x1, wall.x1);
      closeTo(declared.z1, wall.z1);
      closeTo(declared.x2, wall.x2);
      closeTo(declared.z2, wall.z2);
    }
    // 2026-11-29 阶段 1：全局 WALL_THICKNESS 常量已废，厚度唯一声明住每道墙——
    // 这里实读 config，断言宿主墙带 thickness 0.12 + line_datum centerline（阶段 1 口径）。
    for (const [id, handCopied] of Object.entries(WALLS)) {
      const declared = layout.walls.find((candidate) => candidate.id === id);
      assert.ok(declared, `${id} must exist in model-geometry.yaml`);
      assert.equal(declared.thickness, handCopied.thickness, `${id} must declare thickness: ${handCopied.thickness} (stage 1: per-wall)`);
      assert.equal(declared.line_datum, 'centerline', `${id} must declare line_datum: centerline (stage 1)`);
    }
    closeTo(wallFaces(WALLS.w_mbath_east).thickness, 0.25);
  });

  it('受影响条目清单已穷尽：这两面墙上只有这 8 件挂墙家具，且 along = 当前锚点 z − 墙起点 z', () => {
    // 清单穷尽性守卫：原特例只在 w_mbath_east / w_mb_east 上生效，house.yaml 里挂在这两面
    // 墙上的家具必须且只能是被改写的条目——新增第 7 件而不按沿墙距离书写时这里显形。
    // 右侧期望值是当前解算的世界锚点 z（along + 墙起点 z，逐件手算核对后钉死；沿墙换算
    // 算术本身由本文件后半的柜体 / 反向 / 越界测试覆盖）。
    // 2026-11-13 issue #116：底柜 + 双悬浮板 + PVC 墙行包管退役，只剩通顶柜 1 件。
    // 2026-11-15 #98 Tier 1：书房季节柜两腿（step_north / step_south）改墙锚至 w_mb_east，
    // 沿墙距离按同一口径书写（along = 世界锚点 z − 墙起点 z），清单扩为 3 件。
    // （#98 Tier 2）新增第 4 件 bnw.desk：沿墙距离书写（along 1.00 = 原绝对 z 2.10 − 起点 z 1.10），
    // 与通顶柜同一条 along 规则核对。
    // 2026-11-27 干湿分离放弃：洗手柜 mb.washbasin_cabinet 移入主卫（w_mbath_east 西脸，沿位 0.575），
    // 清单扩为 5 件。通顶柜亦同日移入主卫（沿位 2.245，宽 0.90）。
    // 2026-12-02：通顶柜删除（主卫只留浴室柜/镜柜/马桶后半高柜），同墙新增镜柜
    // mbath.mirror_cabinet（w_mbath_east 西脸，沿位 0.745，与洗手柜同轴，锚点 z=0.475），清单仍 5 件。
    // 2026-12-02 晚：北墙两段衣柜按拆改拆除，新增主卫东墙西脸单段衣柜 mb.wardrobe_mbath_east
    // （w_mbath_east 西脸，沿位 3.2975，锚点 z=3.0275），清单扩为 6 件。
    // 2026-12-03：业主澄清儿童床东西向床头朝西、书桌移北墙；bnw.desk 不再挂 w_mbath_east，清单减为 5 件。
    // 注意：step_north 的声明注记仍写旧口径——北腿注记称中心 6.289 / 止于 6.45，
    // 沿位未随墙起点重算（现解算中心 6.194 / 止于 6.355），而南腿已重算
    // （along 1.83→1.79，中心 7.245 与注记一致）。该处仍是「注记未跟墙起点走」
    // 的可疑漂移，待裁定；本测试只钉沿墙换算算术，不替注记背书。
    // 2026-11-30 阶段 2 几何重标：墙起点北移（w_mbath_east z1 −0.04→−0.27、w_mb_east z1 5.455→5.23），
    // 各件 along 已按新起点重算，世界锚点 z 随之改为下列值（与 config 实读解算一致）。
    // 2026-12-04 迭代 mbath-vanity-extend-south：柜加长 1.50m 顶南墙、沿位 1.395→2.07（锚点 z=1.80）。
    // 2026-12-04 迭代 mbath-mirror-full-width：镜柜加长成 1.5m 整片、沿位 1.72→2.07（锚点 z=1.80），
    // 与浴室柜同轴、南端同抵南墙；盆仍偏北 0.35m（盆心 z=1.45）但镜柜不再跟盆同轴。
    // 2026-12-12 业主裁定梳妆台坐东朝西：清单由 6 件扩为 7 件；三斗柜随床北移 along 3.45→3.10（锚点 z 8.68→8.33）。
    // 2026-12-13 定稿梳妆台面改 750 长：桌墙锚 w_mb_east 西脸 along 3.40→3.625（锚点 z 8.63→8.855），
    // 柜锚点 8.33 不变；世界锚点按仓库解算（along + 墙起点 5.23）现算，类型清单仍是 7 件。
    const currentAnchorZ: Record<string, number> = {
      'mbath.mirror_cabinet': 1.80,
      'mb.washbasin_cabinet': 1.80,
      'mb.wardrobe_mbath_east': 3.3275, // 2026-12-04 撤销主卫南墙北移：along 3.2975→3.5975，锚点 z 3.0275→3.3275
      'study.seasonal_wardrobe_step_north': 6.249,
      'study.seasonal_wardrobe_step_south': 7.26, // 2026-12-19 DXF 复核补西墙柱：南腿收短 80mm 避柱，along 2.07→2.03、锚点 z 7.30→7.26
      'mb.dressing_cabinet': 8.33, // 2026-12-12：三斗柜当南床头柜，墙锚 w_mb_east 西脸、along 3.10 自 z=5.23 ⇒ 锚点 z=8.33（首落盘 3.39/z 8.62 → 验收 3.45/z 8.68 → 床北移后 3.10/z 8.33）
      'mb.dressing_table': 8.855, // 2026-12-13 梳妆台面改 750 长：墙锚 w_mb_east 西脸、along 3.625 自 z=5.23 ⇒ 锚点 z=8.855（12-12 的 along 3.40/z=8.63 作废）
      'bnw.bedside_cabinet_north': 1.16, // 2026-12-18 B案北侧400落地柜 along 1.43 自 z=-0.27 ⇒ 中心 z=1.16 对中北双联
      'bnw.bedside_cabinet': 3.16, // 2026-12-18 B案南侧400落地柜 along 3.43 ⇒ 中心 z=3.16 对中南双联（书桌已挪客厅 ld.study_desk）
    };
    const anchored = Object.entries(houseFurnishings()).flatMap(([room, items]) =>
      items
        .filter((item) => item.wall === 'w_mbath_east' || item.wall === 'w_mb_east')
        .map((item) => ({ room, item })));
    assert.deepEqual(
      anchored.map(({ item }) => item.id).sort(),
      Object.keys(currentAnchorZ).sort(),
      '这两面墙上的挂墙家具必须恰好是被特例改写的 9 件（2026-12-18 B案 bnw 双侧落地柜挂 w_mbath_east 东脸、书桌挪客厅；2026-12-12 新增 mb.dressing_cabinet 与墙锚 mb.dressing_table）',
    );
    for (const { room, item } of anchored) {
      const wall = WALLS[item.wall as string];
      assert.ok(wall, `${room}/${item.type}: 宿主墙必须在本文件登记的几何里`);
      // along = 世界锚点 − 起点顶点沿墙坐标（两面墙均为竖向，沿墙向 = +z）。
      closeTo(item.along as number, currentAnchorZ[item.id as string] - wall.z1);
      // 反算回世界锚点，与当前解算值逐位相等（几何零漂移的另一半证据）。
      closeTo(wall.z1 + (item.along as number), currentAnchorZ[item.id as string]);
    }
  });

  it('全屋挂墙家具的 along 均短于宿主墙长（别处没有同类「绝对坐标当沿墙距离」写法）', () => {
    // 绝对坐标写成 along 的共性特征：数值远超墙段长度（例：w_mb_east 长 4.345，电气注释里的
    // 绝对 z=8.82 若当 along 书写就会在此显形）。合法沿墙距离必 ≤ 墙长 − 半宽 + 端部容差。
    const layout = resolveLayout(loadYaml(readFileSync(`${ROOT}/config/layout/model-geometry.yaml`, 'utf8')) as VertexLayoutYaml);
    const lengths = new Map(layout.walls.map((wall) => [wall.id, Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1)]));
    const anchored = Object.entries(houseFurnishings()).flatMap(([room, items]) =>
      items.filter((item) => item.wall !== undefined && item.along !== undefined).map((item) => ({ room, item })));
    assert.ok(anchored.length >= 4, `house.yaml 应有 ≥4 件挂墙家具，现 ${anchored.length}`);
    for (const { room, item } of anchored) {
      const length = lengths.get(item.wall as string);
      assert.ok(length !== undefined, `${room}/${item.type}: wall "${String(item.wall)}" 不在 model-geometry.yaml`);
      assert.ok(
        (item.along as number) < length,
        `${room}/${item.type}: along ${String(item.along)} 不短于墙 "${String(item.wall)} 长度 ${length.toFixed(3)}——疑似把绝对坐标当沿墙距离书写`,
      );
    }
  });

  it('mbath.mirror_cabinet：along 2.07 → 中心 (2.5805, 1.80)，行内宽 1.5/深 0.14 整片包络 x[2.5105,2.6505] z[1.05,2.55]', () => {
    // 手算：along 2.07 自起点顶点 v_bath_ne(2.7755,−0.27) 沿墙向南 → 锚点 (2.7755, 1.80)；
    // 中心 x = 2.7755 − 0.125(半墙厚) − 0(wall_clearance) − 0.14/2(行内深) = 2.5805；
    // 目录尺寸仍 0.66/0.14（FURNITURE_DIMS 单源，客卫共享配方不变），但主卫件带行内覆盖
    // width=1.5/depth=0.14（SceneBuilder 等比缩放本件，避开改共享配方连带客卫）；rotation 270
    // 交换轴 → 世界宽 = 行内深 0.14、世界深 = 行内宽 1.5。
    // 2026-12-04 迭代 mbath-mirror-full-width：镜柜整片覆盖浴室柜上方，沿位 1.72→2.07、宽 1.0→1.5m，
    // 南端 z=2.55 抵南墙北完成面，与浴室柜同轴。
    const item = byId(masterBathItems(), 'mbath.mirror_cabinet');
    assert.equal(item.wall, 'w_mbath_east');
    assert.equal(item.wall_side, 'west');
    assert.equal(item.rotation, 270);
    closeTo(item.along as number, 2.07);
    assert.equal(FURNITURE_DIMS.mirror_cabinet_gbath.width, 0.66);  // 目录尺寸不变（客卫仍用 0.66/0.14）
    assert.equal(FURNITURE_DIMS.mirror_cabinet_gbath.depth, 0.14);
    assert.equal(item.width, 1.5);   // 主卫行内覆盖（整片）
    assert.equal(item.depth, 0.14);
    closeTo(item.wall_clearance as number, 0);
    const placement = resolveOk(item, segments('w_mbath_east'));
    closeTo(placement.x, 2.5805);
    closeTo(placement.z, 1.80);
    const box = worldEnvelope(item, placement.x, placement.z, 1.5, 0.14);
    closeTo(box.minX, 2.5105);
    closeTo(box.maxX, 2.6505);
    closeTo(box.minZ, 1.05);
    closeTo(box.maxZ, 2.55);
  });

  it('along 自起点顶点沿墙向量起算：墙段反向声明时同一点落在另一端', () => {
    // 同一锚点世界 z=2.15：正向墙（z1=−0.27）along 2.42；反向声明则 along 1.9025
    // （墙长 4.3225；宽 0.90 的合法域为 [0.450, 3.8725]，两值均在域内）。
    const forward = resolveOk(
      { type: 'mb_vanity_base_cabinet', wall: 'w_mbath_east', wall_side: 'west', rotation: 270, along: 2.42, width: 0.90, depth: 0.565, wall_clearance: 0.015, support: { kind: 'floor' } },
      segments('w_mbath_east'),
    );
    const reversed = resolveOk(
      { type: 'mb_vanity_base_cabinet', wall: 'w_mbath_east', wall_side: 'west', rotation: 270, along: 1.9025, width: 0.90, depth: 0.565, wall_clearance: 0.015, support: { kind: 'floor' } },
      // 反向段夹具同样带 thickness/line_datum（2026-11-29 阶段 1：挂墙解算按墙声明）。
      new Map([['w_mbath_east', [{ x1: 2.7755, z1: 4.0525, x2: 2.7755, z2: -0.27, thickness: 0.25, line_datum: 'centerline' as const }]]]),
    );
    closeTo(forward.z, 2.15);
    closeTo(reversed.z, 2.15); // 2.15 = 4.0525(起点) − 1.9025(along)
    closeTo(reversed.x, forward.x);
  });

  it('旧绝对 z 值（3.61 / 3.70 一档）在重标后的墙上是越界沿墙距离，返回诊断而非静默按绝对坐标解析', () => {
    // 特例删除前 along 3.61/3.70 是合法绝对 z；删除后它们只能按沿墙距离解释。
    // 2026-11-30 阶段 2 重标：w_mbath_east 长 3.79→4.3225，旧 3.61/3.70 反而落进合法域
    // （宽 1.38 → [0.690, 3.632]），故本用例的越界探针整体上移到 4.61/4.70
    // （仍 > 墙长 4.3225，探针语义不变）。
    // 合法域 = [0 + 半宽, 墙长 − 半宽]：宽 1.38 → [0.690, 3.632]；宽 1.20 → [0.600, 3.722]。
    const cases: Array<{ type: string; along: number; width: number; diagnostic: string }> = [
      { type: 'mb_vanity_base_cabinet', along: 4.61, width: 1.38, diagnostic: 'wall anchor along=4.61 places furniture outside wall span [0.690, 3.632] on "w_mbath_east"' },
      { type: 'mb_vanity_lower_board', along: 4.61, width: 1.38, diagnostic: 'wall anchor along=4.61 places furniture outside wall span [0.690, 3.632] on "w_mbath_east"' },
      { type: 'mb_vanity_main_board', along: 4.61, width: 1.38, diagnostic: 'wall anchor along=4.61 places furniture outside wall span [0.690, 3.632] on "w_mbath_east"' },
      { type: 'mb_vanity_pvc_box', along: 4.70, width: 1.20, diagnostic: 'wall anchor along=4.7 places furniture outside wall span [0.600, 3.722] on "w_mbath_east"' },
    ];
    for (const { type, along, width, diagnostic } of cases) {
      const resolution = resolveFurniturePlacement(
        { type, wall: 'w_mbath_east', wall_side: 'west', rotation: 270, along, width, depth: 0.565 },
        segments('w_mbath_east'),
      );
      assert.equal(resolution.placement, null, `${type} must not silently resolve`);
      assert.equal(resolution.diagnostic, diagnostic);
    }
    // w_mb_east（原 ABSOLUTE_ALONG_WALLS 的另一员，已无任何家具消费方）同样按沿墙距离解释：
    // 合法域 = [0.690, 4.38 − 0.690 = 3.690]；电气注释里的绝对 z=8.82 越界。
    const mbEast = resolveFurniturePlacement(
      { type: 'mb_vanity_base_cabinet', wall: 'w_mb_east', wall_side: 'west', rotation: 270, along: 8.82, width: 1.38, depth: 0.565 },
      segments('w_mb_east'),
    );
    assert.equal(mbEast.placement, null);
    assert.equal(mbEast.diagnostic, 'wall anchor along=8.82 places furniture outside wall span [0.690, 3.690] on "w_mb_east"');
    // 合法沿墙距离仍可解：along 2.00 自 (4.2654,5.23) 向南 → z=7.23。
    const legal = resolveOk(
      { type: 'mb_vanity_base_cabinet', wall: 'w_mb_east', wall_side: 'west', rotation: 270, along: 2.00, width: 1.38, depth: 0.565, support: { kind: 'floor' } },
      segments('w_mb_east'),
    );
    closeTo(legal.x, 3.8779); // 4.2654 − 0.105(半墙厚) − 0 − 0.565/2
    closeTo(legal.z, 7.23);
  });

  it('DXF：越界 along 令整次导出失败，合法 along 导出改前同一组中心文字坐标', () => {
    // 2026-12-02：通顶柜删除，本测试改喂同墙现存镜柜（furnishings 键 master_bath），
    // 宿主墙只须 w_mbath_east；其余主卧条目（洗手柜 w_mbath_south、梳妆台
    // w_west_upper）由各自的沿墙测试覆盖，不在此合成场景里。
    const items = masterBathItems().filter((item) => item.id === 'mbath.mirror_cabinet');
    const walls: Array<Extract<SceneElement, { type: 'wall' }>> = (['w_mbath_east'] as const)
      .map((id) => ({ type: 'wall', id, ...WALLS[id] }));
    const dxfInput = (furnishings: FurnishingItem[]) => ({
      house: { rooms: [masterBathRoom()], furnishings: { master_bath: furnishings } as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: walls },
    });

    const healthy = buildProjectDxf(dxfInput(items));
    assert.deepEqual(healthy.errors, []);
    // 中心文字坐标（DXF x = local_x×1000、y = −local_z×1000，4 位小数）：期望值由
    // 镜柜的解算摆位换算得出，不钉手写坐标——DXF 导出须把解算出的摆位中心
    // 原样印出来（解算本身由本文件前半与 resolver-baseline 覆盖，导出只验印字）。
    // 2026-11-13 issue #116：pvc_box（冷凝水走向代理，DXF 不画、只告警）随冷凝链退役，
    // 协调示意件告警在本房已无主体。
    const cabinet = resolveOk(byId(items, 'mbath.mirror_cabinet'), segments('w_mbath_east'));
    const expectedCenterText = `10\n${(cabinet.x * 1000).toFixed(4)}\n20\n${(-cabinet.z * 1000).toFixed(4)}`;
    assert.ok(healthy.dxf.includes(expectedCenterText), '镜柜中心文字坐标应等于解算摆位的 DXF 换算');

    const broken = JSON.parse(JSON.stringify(items)) as FurnishingItem[];
    byId(broken, 'mbath.mirror_cabinet').along = 4.61;
    // 1 条 error：镜柜 along 越界即整次导出失败。
    const brokenResult = buildProjectDxf(dxfInput(broken));
    assert.equal(brokenResult.errors.length, 1);
    assert.match(brokenResult.errors[0], /master_bath:mbath_mirror_wall: wall anchor along=4\.61 places furniture outside wall span/);
  });

  it('页面（SceneBuilder）：越界 along 进 report.placementDiagnostics，坏件不进场景', () => {
    // 2026-12-02：通顶柜删除，本测试改喂同墙现存镜柜（furnishings 键 master_bath）；
    // 链解算的宿主墙与 HVAC 锚点上下文照旧喂入，覆盖「带 HVAC 图建场」路径。
    const items = masterBathItems().filter((item) => item.id === 'mbath.mirror_cabinet');
    // 链解算的三面宿主墙（shared/condensate-chain.ts 从 w_mb_east / w_mbath_east /
    // w_mbath_south 派生段端点）+ hvac 锚点/候选点与 MEP 穿墙点：2026-11-13 issue #116
    // 冷凝链退役，场景不再喂链条家具；此处仍喂 HVAC 锚点上下文（indoor_master +
    // condensate_master_candidate），覆盖「带 HVAC 图建场」路径，健康态仍须零诊断。
    // 墙夹具带 thickness/line_datum（2026-11-29 阶段 1）：场景墙与挂墙解算都按墙声明解算，
    // 无声明的墙在建场期 fail-closed 抛错；w_mbath_south 是链几何专用墙（无挂墙家具），
    // 但 SceneBuilder 的墙盒出网同样按墙解算，一并补声明。
    const chainWalls = [
      { id: 'w_mbath_east', ...WALLS.w_mbath_east, height: 2.8 },
      { id: 'w_mb_east', ...WALLS.w_mb_east, height: 2.8 },
      { id: 'w_mbath_south', x1: 0.40, z1: 2.86, x2: 2.60, z2: 2.86, height: 2.8, thickness: 0.12, line_datum: 'centerline' as const },
      // #98 Tier 1：梳妆台 + 凳墙锚至 w_west_upper，合成场景须含该墙，否则健康态即报诊断。
      { id: 'w_west_upper', ...WALLS.w_west_upper, height: 2.8 },
    ];
    const chainOptions = {
      hvac: {
        diagram: {
          anchors: [{ id: 'indoor_master', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_master' } }],
          terminals: [{
            id: 'condensate_master_candidate', kind: 'condensate_drain_candidate', status: 'pending', confirmed: false,
            render_interior: false, render_coordination: true, system: 'condensate', position: { x: 2.0, y: 0.1, z: 2.5 },
          }],
          routes: [],
          reference_constraints: [],
        } as unknown as HvacDiagram,
        sources: { ceiling: [{ id: 'ac_master', x: 3.70, z: 5.10, height: 2.85 }] as never },
      },
      condensatePenetration: { x: 2.30, z: 2.86 },
    };
    const build = (furnishings: FurnishingItem[]) => buildScene({
      rooms: [masterBathRoom()],
      walls: chainWalls,
      elements: chainWalls.map((wall) => ({ type: 'wall', ...wall }) as SceneElement),
      furnishings: { master_bath: furnishings } as FurnishingsYaml,
      options: chainOptions,
    });

    const healthy = build(items);
    assert.deepEqual(healthy.report.placementDiagnostics, []);
    const cabinet = healthy.index.furnitureMeshes.find((group) => group.userData.objectId === 'mbath.mirror_cabinet');
    assert.ok(cabinet, 'healthy config must place mbath.mirror_cabinet');
    // 2026-12-04 迭代 mbath-mirror-full-width：镜柜行内深 0.14、沿位 2.07（中心 z=1.80）→ 中心 x=2.5805。
    closeTo(cabinet!.position.x, 2.5805);
    closeTo(cabinet!.position.z, 1.80);

    const broken = JSON.parse(JSON.stringify(items)) as FurnishingItem[];
    byId(broken, 'mbath.mirror_cabinet').along = 4.61;
    const brokenResult = build(broken);
    // 1 条 = 镜柜 along 越界。2026-11-13 issue #116 冷凝链退役：链级根因不再产生
    // （wallRun 宿主已删，resolveCondensateChain 返回空几何、无诊断），越界件本身不进场景。
    assert.equal(brokenResult.report.placementDiagnostics.length, 1);
    assert.match(
      brokenResult.report.placementDiagnostics[0],
      /master_bath:mbath_mirror_wall: wall anchor along=4\.61 places furniture outside wall span/,
    );
    assert.ok(!brokenResult.index.furnitureMeshes.some((group) => group.userData.objectId === 'mbath.mirror_cabinet'), '坏件不得静默进场景');
  });

  it('verify:furniture：门扇扫掠按成品扇宽，侧边回填不在扫掠内', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'mb-door-swing-verify-'));
    try {
      cpSync(`${ROOT}/config`, join(workspace, 'config'), { recursive: true });
      const source = readFileSync(`${ROOT}/config/house.yaml`, 'utf8');
      const anchor = '  master_bedroom:\n';
      const probes = [
        '    - { type: desk, id: mb.door_leaf_probe, support: { kind: floor }, x: 3.55, z: 4.30, rotation: 0, width: 0.05, depth: 0.05 }',
        '    - { type: desk, id: mb.door_infill_probe, support: { kind: floor }, x: 4.23, z: 5.10, rotation: 0, width: 0.05, depth: 0.05 }',
      ].join('\n');
      const mutated = source.replace(anchor, `${anchor}${probes}\n`);
      assert.notEqual(mutated, source, '探针必须已插入主卧家具段');
      writeFileSync(join(workspace, 'config', 'house.yaml'), mutated, 'utf8');

      const result = spawnSync(
        process.execPath,
        [`${ROOT}/node_modules/tsx/dist/cli.mjs`, `${ROOT}/scripts/verify/placement/verify-furniture-placement.ts`],
        { cwd: workspace, encoding: 'utf8' },
      );
      const output = `${result.stdout}\n${result.stderr}`;
      assert.match(output, /master_bedroom\/desk\[0\]: intersects door swing arc/);
      assert.doesNotMatch(output, /master_bedroom\/desk\[1\]: intersects door swing/);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('verify:furniture：越界 along 令校验退出非零并点名 wall span', () => {
    // 校验器读 cwd 下的 config/，故复制 config 到临时 workspace 再改 house.yaml，
    // 脚本本体（及其对 shared/ 的相对 import）仍用仓库内那一份。
    // 2026-12-04 mbath-mirror-full-width：探针改镜柜行（along: 2.07, wall_clearance: 0.0, width: 1.5, depth: 0.14）；
    // 镜柜行内宽 1.5（沿墙方向半宽 0.75）→ 合法域 [0.750, 3.573]，along 4.61 越界。
    const workspace = mkdtempSync(join(tmpdir(), 'mb-along-verify-'));
    try {
      cpSync(`${ROOT}/config`, join(workspace, 'config'), { recursive: true });
      const mutated = readFileSync(`${ROOT}/config/house.yaml`, 'utf8')
        .replace('along: 2.07, wall_clearance: 0.0, width: 1.5, depth: 0.14', 'along: 4.61, wall_clearance: 0.0, width: 1.5, depth: 0.14');
      assert.match(mutated, /along: 4\.61, wall_clearance: 0\.0/);
      writeFileSync(join(workspace, 'config', 'house.yaml'), mutated, 'utf8');

      const result = spawnSync(
        process.execPath,
        [`${ROOT}/node_modules/tsx/dist/cli.mjs`, `${ROOT}/scripts/verify/placement/verify-furniture-placement.ts`],
        { cwd: workspace, encoding: 'utf8' },
      );
      assert.notEqual(result.status, 0, `verify:furniture must fail on out-of-range along\n${result.stdout}\n${result.stderr}`);
      assert.match(`${result.stdout}${result.stderr}`, /wall anchor along=4\.61 places furniture outside wall spans? \[[0-9.]+, [0-9.]+\] on "w_mbath_east"/);
      assert.match(`${result.stdout}${result.stderr}`, /furniture placement: \d+ error\(s\)/);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
