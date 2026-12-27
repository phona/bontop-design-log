import { parseOverlayFiles } from '../../server/overlay-merge.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { suppressedWallIds } from '../../shared/suppression.js';
import {
  computeMasonryTakeoff,
  masonryPointAt,
  masonryTileableWallLength,
  masonryUnionLength,
  masonryWallLength,
  type MasonryTakeoffInput,
  type MasonryWallInput,
} from '../../shared/masonry-takeoff.js';
import { openingsAlongWall } from '../../shared/wall-segments.js';

// 瓦工算量子系统（shared/masonry-takeoff.ts）。2026-10-13「预算计算架构根治」（commit 749426e0）阶段 2 第一半。
// 四道防线：
//   ① overlay 的 wall_region / sill_region 声明能过 L2 几何交叉层（不抛错）
//   ② 数量独立复算：声明值 vs 从 model-geometry 推出的几何值，逐房对账
//   ③ fail-closed：坏输入（suppress 墙 / along 越界 / 二维重叠 / 超净高 / 盖住洞口）必须抛错
//   ④ 显形清单：没有计价归属的量（生活阳台地面、反边/开孔 extras）必须出现在 unpriced/unresolved
//
// 与 tmp/verify-wall-tile.ts 的关系：那个脚本（.gitignore 里、退出码 1）是同一套 L2 的**打印版**，
// 且它的 DEC 对账锚点停在 R11（15.33㎡ / 1.86㎡ / 4.80m）。本测试钉的是 overlay 当前声明的实算值。

const MG: any = load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
const OV: any = parseOverlayFiles();

/**
 * 被 suppress 的墙 id（玻璃幕墙 / 实体已删除）。suppress 改判（2026-11-07 issue #98
 * 第三阶段 S3）：读墙条目自身的 suppressed 属性，唯一权威实现 shared/suppression.ts
 * （原 OV.suppress 顶层清单已删）。
 */
const SUPPRESSED = new Set<string>(suppressedWallIds(resolveLayout(MG).walls));

/** config → 模块输入。与 tmp/verify-wall-tile.ts 的解析口径一致（js-yaml，不用正则）。 */
function buildInput(): MasonryTakeoffInput {
  const layout = resolveLayout(MG);
  const walls: MasonryWallInput[] = (layout.walls as any[]).map((wall) => ({
    id: wall.id,
    x1: wall.x1,
    z1: wall.z1,
    x2: wall.x2,
    z2: wall.z2,
    ...(wall.segments?.length
      ? { segments: wall.segments.map((segment: any) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 })) }
      : {}),
    ...(wall.openings?.length ? { openings: wall.openings } : {}),
    suppressed: SUPPRESSED.has(wall.id),
  }));
  const wallById = new Map(walls.map((wall) => [wall.id, wall]));
  const elements: any[] = OV.elements ?? [];

  const baySills = elements
    .filter((element) => element.type === 'bay_sill')
    .map((element) => {
      const wallIds: string[] = element.walls ?? (element.wall ? [element.wall] : []);
      const wall = wallById.get(wallIds[0]);
      return {
        id: element.id,
        wall: wallIds[0],
        height: element.height,
        depth: element.depth,
        sill: element.sill ?? 0,
        ...(element.along ? { along: element.along } : {}),
        ...(wall?.segments ? { segments: wall.segments } : {}),
      };
    });

  const rooms = (layout.rooms as any[]).filter((room) => !room.semantic_only).map((room) => ({
    id: room.id,
    areaSqm: room.area ?? room.width * room.depth,
    // 异形房给 boundary 折线；轴对齐矩形房给包围盒（resolveRoom 的 x/z/width/depth 口径）。
    // 圆角信息（radius/cx/cz）必须透传：包含判定按实际圆角边界算，剥掉它切除角内
    // 的区域会被尖角轮廓误判为房内而跳过（Codex blocking，PR #255 复审第 10 轮）。
    ...((room.points ?? []).length
      ? {
          points: room.points.map((point: any) => ({
            x: point.x,
            z: point.z,
            ...(point.radius !== undefined ? { radius: point.radius } : {}),
            ...(point.cx !== undefined ? { cx: point.cx } : {}),
            ...(point.cz !== undefined ? { cz: point.cz } : {}),
          })),
        }
      : { rect: { x: room.x, z: room.z, width: room.width, depth: room.depth } }),
  }));

  return {
    walls,
    // 面层配方下沉（2026-11-07 issue #98 第三阶段 S4）：贴砖带不再是 overlay 平级元素
    // wall_region，而是墙对象自己的 finish.tile_bands[]（model-geometry.yaml）；
    // 防水台/上飘窗贴砖不再是 sill_region，而是 bay_sill 构件的 finish.tile[]
    // （envelope/openings.yaml）。装载口径与 server/budget-calculator.ts 同源。
    wallRegions: (MG.walls ?? []).flatMap((wall: any) =>
      (wall.finish?.tile_bands ?? []).map((band: any) => ({
        id: band.id,
        wall: wall.id,
        room: band.room,
        along: band.along,
        bottom: band.bottom ?? 0,
        height: band.height,
        zone: band.zone,
      })),
    ),
    sillRegions: elements
      .filter((element) => element.type === 'bay_sill')
      .flatMap((element) =>
        (element.finish?.tile ?? []).map((band: any) => ({
          id: band.id,
          element: element.id,
          room: band.room,
          face: band.face,
          along: band.along,
          opening_id: band.opening_id,
          zone: band.zone,
        })),
      ),
    baySills,
    rooms,
    // config/tile-comparison.yaml 的 dry_room_ids（六个干区主地面）；湿区 = 两间卫生间。
    dryRoomIds: ['living_dining', 'kitchen', 'master_bedroom', 'study', 'bedroom_nw', 'bedroom_se'],
    wetRoomIds: ['master_bath', 'guest_bath'],
    floorRegions: elements
      .filter((element) => element.type === 'floor_region')
      .map((element) => ({
        id: element.id,
        // 面积为调用方责任（圆角闭式解暂在 server/budget-calculator.ts）；测试里用朴素多边形面积，
        // north_platform_floor 的圆角不计（它被 excluded，只验证「被排除」不验证面积）。
        areaSqm: Math.abs(
          (element.points ?? []).reduce((sum: number, point: any, index: number, all: any[]) => {
            const next = all[(index + 1) % all.length];
            return sum + point.x * next.z - next.x * point.z;
          }, 0) / 2,
        ),
        // 圆角信息（radius/cx/cz）必须透传：包含判定按实际圆角边界算，与生产适配器同口径
        // （Codex major，PR #255 复审第 11 轮）。
        points: (element.points ?? []).map((point: any) => ({
          x: point.x,
          z: point.z,
          ...(point.radius !== undefined ? { radius: point.radius } : {}),
          ...(point.cx !== undefined ? { cx: point.cx } : {}),
          ...(point.cz !== undefined ? { cz: point.cz } : {}),
        })),
        excluded: element.excluded === true,
        follow: element.follow,
        room: element.room,
      })),
    // 包管盒（2026-11-17）：overlay pipe_box 声明 → takeoff 输入。装载口径与
    // server/budget-calculator.ts 同源。
    pipeBoxes: elements
      .filter((element) => element.type === 'pipe_box')
      .map((element) => ({
        id: element.id,
        room: element.room,
        riser: element.riser,
        pipes: element.pipes ?? 1,
        width: element.width,
        ...(element.column_width !== undefined ? { column_width: element.column_width } : {}),
        depth: element.depth,
        faces: element.faces,
        bottom: element.bottom,
        top: element.top,
        pipeDiameterMm: element.pipeDiameterMm ?? 110,
        ...(element.niche !== undefined ? { niche: { layers: element.niche.layers } } : {}),
      })),
    // 厨卫铝扣板完成面。必填、不设默认值（阶段 4 要清掉的正是 `?? 2.65` 这类兜底）。
    clearHeight: 2.65,
  };
}

const close = (actual: number, expected: number, note?: string, tolerance = 1e-6): void => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `期望 ${expected}，实际 ${actual}（差 ${(actual - expected).toFixed(9)}）${note ? ` — ${note}` : ''}`,
  );
};

// ── ① L2 几何交叉层：现行声明必须全部通过（不抛错）────────────────────────────

test('overlay 的 42 段贴砖声明全部通过 L2 几何交叉层', () => {
  const result = computeMasonryTakeoff(buildInput());
  assert.equal(result.regions.length, 42, 'wall_region 18 + sill_region 24（2026-12-06 厨房北窗低矮墙新增 2 条 sill_region）');
  assert.equal(result.regions.filter((region) => region.kind === 'wall').length, 18);
  assert.equal(result.regions.filter((region) => region.kind === 'sill').length, 24);
  assert.deepEqual(result.unknownRoomZoneIds, [], '所有声明的 room 都在房间表里');
  assert.deepEqual(result.unknownDryRoomIds, []);
  assert.deepEqual(result.unknownWetRoomIds, []);
  assert.deepEqual(result.unresolved, [], '没有解析缺口');
  assert.equal(result.openingsProjected > 0, true, '洞口已投影，F07a 校验真的跑了');
});

// ── ② 数量独立复算 ───────────────────────────────────────────────────────────

test('wall_region 18 段实算 22.70675㎡（柱到门线），逐房拆分', () => { // 2026-12-20 主卫实测A=1.40防溅带along[1.42,2.82]，墙砖+0.0825㎡；此前2026-12-14客卫砌体柱−1.1375㎡
  const result = computeMasonryTakeoff(buildInput());
  close(result.wallTileSqm, 22.70675);
  close(result.byRoom.kitchen.wallTileSqm, 12.9125);
  close(result.byRoom.balcony.wallTileSqm, 0.84);
  close(result.byRoom.master_bath.wallTileSqm, 3.96725); // 含防溅带1.40×0.33
  close(result.byRoom.guest_bath.wallTileSqm, 4.987); // 22.70675 中的客卫段（柱南端到门线）
  close(result.byRoom.living_dining.wallTileSqm, 0, '客厅只有 sill_region（防水台），没有 wall_region');
});

test('sill_region 24 段实算 17.9721㎡（卧室/书房/厨房北矮墙已拆改 150×150 防水台，主卫 470 未确认不动）', () => {
  const result = computeMasonryTakeoff(buildInput());
  close(result.sillTileSqm, 17.972138371792916, undefined, 1e-4); // 2026-12-20 卧室/书房 7 处 -3.349㎡；2026-12-24 厨房北 370×100→150×150，3.585×0.17=-0.60945㎡
  close(result.byRoom.kitchen.sillTileSqm, 7.3125, 'kitchen_north_bay front 3.465×0.70 + underside 3.465×1.10（2026-12-16 通长到东墙）+ 厨房北防水台 front 3.585×0.15 + top 3.585×0.15（2026-12-24 原 370 矮墙已拆）');
  close(result.byRoom.master_bath.sillTileSqm, 2.981096796447299, undefined, 1e-4);
  close(result.byRoom.living_dining.sillTileSqm, 1.76847, '客厅防水台 front 5.8949×0.15 + top 5.8949×0.15');
  close(result.byRoom.master_bedroom.sillTileSqm, 3.243011575345619, '主卧 west_upper + west_mid + west_lower + south 四段，矮墙已拆，front 0.15m + top 0.15m');
  close(result.byRoom.study.sillTileSqm, 0.86553, '书房 south 2.8851m，矮墙已拆，front 0.15m + top 0.15m');
  close(result.byRoom.bedroom_nw.sillTileSqm, 0.9075, '西北次卧 north 3.025m，矮墙已拆，front 0.15m + top 0.15m');
  close(result.byRoom.bedroom_se.sillTileSqm, 0.89403, '东南客房 south 2.9801m，矮墙已拆，front 0.15m + top 0.15m；窗洞 LD115 不变');
  // 单条最大的一块：厨房上飘窗底面（DEC-2026-10-09-P09 业主裁定「底面肯定要的」）
  const underside = result.regions.find((region) => region.id === 'silltile_kitchen_north_bay_underside')!;
  close(underside.areaSqm, 3.8115); // 2026-12-16 厨房上飘窗通长到东墙：底面 +0.89×1.1
  close(underside.band, 1.1, 'underside 用 bay_sill 的 depth，不是 height');
  close(underside.planeY!, 2.201, 'underside 标高 = target.sill（与 SceneBuilder 的 position.y 同源）');
  const front = result.regions.find((region) => region.id === 'silltile_kitchen_north_bay_front')!;
  close(front.band, 0.7, 'front 用 bay_sill 的 height');
  close(front.bottom, 2.201);
  close(front.top, 2.901, 'front 是竖面，top = sill + height');
});

test('全部贴砖 44.97139㎡ = wall_region + sill_region + pipe_box', () => {
  const result = computeMasonryTakeoff(buildInput());
  close(result.totalTileSqm, 44.971388371792915, undefined, 1e-4); // 2026-12-24 厨房北防水台后 44.98539㎡；2026-12-27 厨房包管盒顶降至 2.465 -0.014㎡
  close(result.totalTileSqm, result.wallTileSqm + result.sillTileSqm + result.pipeBoxTileSqm);
  close(result.pipeBoxTileSqm, 4.2925);
  close(result.byRoom.master_bath.pipeBoxTileSqm, 1.0, '主卫盒两面 0.20m × 2.50m');
  close(result.byRoom.guest_bath.pipeBoxTileSqm, 2.6625, '客卫柱面（沿墙 0.865 + 侧 0.20）m × 2.50m');
  close(result.byRoom.kitchen.pipeBoxTileSqm, 0.630, '厨房盒两面 0.20m × 1.575m（台面以上至吊顶完成面 2.465，2026-12-27 下吊350）');
  assert.deepEqual(Object.keys(result.byZone), ['visible'], 'C18 废止杂砖后全部 zone=visible');
  // 分区汇总必须等于全量（Codex review 5938395280 minor）：包管盒面只进了
  // 总量与 byRoom、没进 byZone 时，分区合计 35.6115㎡、总量 38.2555㎡，差 2.644㎡。
  close(
    Object.values(result.byZone).reduce((sum, area) => sum + area, 0),
    result.totalTileSqm,
    '分区面积之和必须等于贴砖全量',
  );
  close(result.byZone.visible, result.totalTileSqm, '全部 zone=visible 时 visible 分区即全量');
});

test('column_width 驱动贴砖、width 驱动板材/砂浆；改柱宽必须同步墙砖带', () => {
  const base = computeMasonryTakeoff(buildInput());
  const widerColumnInput = buildInput();
  widerColumnInput.wallRegions = widerColumnInput.wallRegions.map((region) => region.id === 'walltile_gbath_east_shower'
    ? { ...region, along: [1.0275, 1.1425] }   // 北端 = 0.1275 + 0.90
    : region);
  widerColumnInput.pipeBoxes = widerColumnInput.pipeBoxes!.map((box) => box.id === 'pipe_box_gbath_riser' ? { ...box, column_width: 0.90 } : box);
  const widerColumn = computeMasonryTakeoff(widerColumnInput);
  close(widerColumn.wallTileSqm - base.wallTileSqm, -0.035 * 2.5, '柱宽 +0.035 对应墙砖带少 0.035×2.5');
  close(widerColumn.pipeBoxTileSqm - base.pipeBoxTileSqm, 0.035 * 2.5, '柱面多 0.035×2.5');
  close(widerColumn.pipeBoxBoardSqm - base.pipeBoxBoardSqm, 0, '板材按本体 width，不随 column_width 变');
  close(widerColumn.totalTileSqm - base.totalTileSqm, 0, '墙砖少的与柱面多的相抵');
  assert.equal(widerColumn.nicheCount, 1);

  const widerBodyInput = buildInput();
  widerBodyInput.pipeBoxes = widerBodyInput.pipeBoxes!.map((box) => box.id === 'pipe_box_gbath_riser' ? { ...box, width: 0.50 } : box);
  const widerBody = computeMasonryTakeoff(widerBodyInput);
  close(widerBody.pipeBoxTileSqm - base.pipeBoxTileSqm, 0, '改 width 不动贴砖（柱宽仍 0.865）');
  close(widerBody.pipeBoxBoardSqm - base.pipeBoxBoardSqm, 0.09 * 2.5, '板材按本体 width +0.09');
  assert.ok(Math.abs((widerBody.pipeBoxMortarCum - base.pipeBoxMortarCum) - (0.09 * 0.20 * 2.5)) < 1e-9, '砂浆按本体截面 +0.09×0.20×2.5');
});

// ── ②a 包管盒：pipe_box 声明派生 ────────────────────────────────────────────

test('pipe_box 3 条：逐条盒面/板材/砂浆 + 条数', () => {
  const result = computeMasonryTakeoff(buildInput());
  assert.equal(result.pipeBoxCount, 3, '主卫/客卫/厨房各 1 条');
  assert.equal(result.pipeBoxSingleCount, 2, '主卫/厨房单管');
  assert.equal(result.pipeBoxDoubleCount, 1, '客卫两根立管（业主 2026-12-07 实测）');
  assert.equal(result.nicheCount, 1, '客卫包管声明1个壁龛');
  assert.equal(result.nicheSingleCount, 0);
  assert.equal(result.nicheDoubleCount, 1, '2026-12-07 业主裁定改两层');
  close(result.pipeBoxTileSqm, 4.2925);
  close(result.pipeBoxBoardSqm, 3.155, '板材只算包管本体，多砌段不衬板；2026-12-27 厨房盒顶降至 2.465，3.169→3.155');
  close(result.pipeBoxMortarCum, 0.28175739117273474, undefined, 1e-6);
  const byId = new Map(result.pipeBoxes.map((box) => [box.id, box]));
  const mbath = byId.get('pipe_box_mbath_riser')!;
  close(mbath.heightM, 2.5);
  close(mbath.tileSqm, 1.0);
  close(mbath.mortarCum, 0.076241706, undefined, 1e-6);
  const kitchen = byId.get('pipe_box_kitchen_riser')!;
  close(kitchen.heightM, 1.575); // 2026-12-27 盒顶随吊顶降至 2.465
  close(kitchen.tileSqm, 0.630);
  close(kitchen.mortarCum, 0.048032, undefined, 1e-6);
});

test('pipe_box 双管：砂浆按管数扣除（Codex blocking①）', () => {
  const base = buildInput();
  const input: MasonryTakeoffInput = {
    ...base,
    pipeBoxes: [{
      id: 'probe-double', room: 'master_bath', riser: 'drain_riser_master_bath',
      pipes: 2, width: 0.2, depth: 0.2, faces: 2, bottom: 0, top: 2.5,
      pipeDiameterMm: 110,
    } as any],
  };
  const result = computeMasonryTakeoff(input);
  const box = result.pipeBoxes[0];
  close(box.tileSqm, 1.0, '盒面与单管同');
  // (0.04 − 2×π×0.055²) × 2.5 = 0.052483411；只扣一根管会错算成 0.076241706
  close(box.mortarCum, 0.052483411, undefined, 1e-6);
  assert.equal(result.pipeBoxDoubleCount, 1);
  // 守卫也按管数合计：双 DN110（0.0190㎡）塞不进 0.13×0.13 盒（0.0169㎡）；单管同盒合法
  const tiny: MasonryTakeoffInput = {
    ...base,
    pipeBoxes: [{ ...input.pipeBoxes![0], id: 'probe-tiny', width: 0.13, depth: 0.13 } as any],
  };
  assert.throws(() => computeMasonryTakeoff(tiny), /不小于盒截面/);
  const tinySingle: MasonryTakeoffInput = {
    ...base,
    pipeBoxes: [{ ...input.pipeBoxes![0], id: 'probe-tiny-single', pipes: 1, width: 0.13, depth: 0.13 } as any],
  };
  assert.doesNotThrow(() => computeMasonryTakeoff(tinySingle));
});

test('pipe_box fail-closed：未知房间/非法 pipes/faces/顶底倒置/管比盒粗', () => {
  const base = buildInput();
  const bad = (patch: Record<string, unknown>): MasonryTakeoffInput => ({
    ...base,
    pipeBoxes: [{
      id: 'probe', room: 'master_bath', riser: 'drain_riser_master_bath',
      pipes: 1, width: 0.2, depth: 0.2, faces: 2, bottom: 0, top: 2.5,
      pipeDiameterMm: 110, ...patch,
    } as any],
  });
  assert.throws(() => computeMasonryTakeoff(bad({ room: 'no_such_room' })), /references unknown room no_such_room/);
  assert.throws(() => computeMasonryTakeoff(bad({ pipes: 3 })), /pipes 必须是 1/);
  assert.throws(() => computeMasonryTakeoff(bad({ faces: 4 })), /faces 必须是 2/);
  assert.throws(() => computeMasonryTakeoff(bad({ top: 0 })), /must exceed bottom/);
  assert.throws(() => computeMasonryTakeoff(bad({ pipeDiameterMm: 300 })), /不小于盒截面/);
});

test('pipe_box 顶标高受净高约束：盒顶超净高即抛错，与 wall_region 同口径（Codex review 5940338419 major）', () => {
  const base = buildInput();
  // Codex 内存复现原形：净高 2.50m、盒顶 3.00m 的声明仍算出吊顶以上部分的量。
  // 盒顶与贴砖顶同口径，超净高是声明错、不是可钳位的量——与 wall_region 一样抛错，不夹取。
  const over: MasonryTakeoffInput = {
    ...base,
    clearHeight: 2.50,
    pipeBoxes: [{
      id: 'probe-over-clear', room: 'master_bath', riser: 'drain_riser_master_bath',
      pipes: 1, width: 0.2, depth: 0.2, faces: 2, bottom: 0, top: 3.00,
      pipeDiameterMm: 110,
    } as any],
  };
  assert.throws(() => computeMasonryTakeoff(over), /超净高/);
  // 边界：盒顶恰等于净高仍合法（生产口径：净高 2.50、主卫/客卫盒顶 2.50），
  // 与 wall_region「top > clearHeight + EPS 才抛」同口径。
  const atCap: MasonryTakeoffInput = { ...base, clearHeight: 2.50 };
  assert.doesNotThrow(() => computeMasonryTakeoff(atCap));
  close(computeMasonryTakeoff(atCap).pipeBoxTileSqm, 4.2925);
});

test('pipe_box 声明与给排水立管对得上：3 条已包、阳台立管与冷凝水立管未包', () => {
  const plumbing: any = load(readFileSync('config/plumbing.yaml', 'utf8'));
  const risers = new Map<string, any>(plumbing.filter((point: any) => point.type === 'drain_riser').map((riser: any) => [riser.id, riser]));
  const boxes: any[] = (OV.elements ?? []).filter((element: any) => element.type === 'pipe_box');
  assert.equal(boxes.length, 3);
  for (const box of boxes) {
    const riser = risers.get(box.riser);
    assert.ok(riser, `pipe_box ${box.id} 引用的立管 ${box.riser} 必须在 plumbing.yaml`);
    assert.equal(riser.drain_dn, 110, `立管 ${box.riser} 是 DN110，与盒的 pipeDiameterMm 一致`);
    assert.equal(box.pipeDiameterMm, 110);
  }
  const boxed = new Set(boxes.map((box) => box.riser));
  assert.ok(!boxed.has('drain_riser_balcony'), '阳台立管在室外无釉面阳台，不包');
  assert.ok(![...boxed].some((riser) => String(riser).includes('condensate')), '冷凝水立管藏在主卫浴室柜内，不包');
});

test('along 单位是米不是毫米（1.0025–3.615 = 2.6125m，除 1000 会得 0.02㎡）', () => { // 2026-11-30 阶段 2 几何重标：厨房段随厨房南界北移改锚（旧 0.60–3.00 = 2.40m）
  const result = computeMasonryTakeoff(buildInput());
  const region = result.regions.find((item) => item.id === 'walltile_kitchen_ent_west')!;
  close(region.from, 1.0025);
  close(region.to, 3.615);
  close(region.spanM, 2.6125);
  close(region.areaSqm, 2.6125 * 2.50, '6.53125㎡；若误按毫米会得到 0.024㎡'); // 2026-11-12 PR #225：砖带随吊顶下调 2.65→2.50，6.36→6.00；2026-11-30 阶段 2 重标：厨房南界北移 953mm，沿位 [0.6,3.0]→[1.0025,3.615]
});

test('干区地面 122.3688㎡ / 湿区 12.0780㎡ / 合计 134.4469㎡（2026-12-26走廊1.1m：书房+0.5845、客餐厅+0.0268）', () => { // 2026-10-25 DEC-2026-10-25-R01 重算：客餐厅 +1.725、东南房 +2.19 干（原 112.2724 / 7.936 / 120.2084）；2026-11-16 量价算法审计 D1：主卧/主卫圆角各 −0.2146㎡，干区 116.1874→115.9728、湿区 7.936→7.7214；2026-11-27 量房回填：客餐厅边界斜线改折线（房间面积 42.72→43.5618，干区 43.1734→43.56175）、厨房 8.64→9.2055、主卫北扩至 z=−0.39（湿区 4.3614→8.7870）、客卫 5.06→4.85（湿 2.235→4.1268、干 1.125→0.724）、东南房南墙 9.88→8.47（15.18→13.1276）；干区 +1.7877、湿区 +5.9164（主卫 +4.4256、客卫房间总量 +1.4908）；2026-11-30 阶段 2 几何重标：各房间随新墙线多边形重画，干区 117.7605→121.8875、湿区 13.6378→12.0780、合计 131.3984→133.9656；2026-12-04 撤销主卫南墙北移：主卫湿区 +1.593，干区 −1.557
  const result = computeMasonryTakeoff(buildInput());
  close(result.dryRoomFloorSqm, 122.3688226893184); // 2026-12-26走廊1.1m修正 +0.6113445 // 2026-12-19 DXF 复核补书房西墙柱（房间缺口 −0.1300㎡）：干区房间 121.8875→121.7575
  close(result.wetRoomFloorSqm, 12.078037363287834);
  close(result.totalRoomFloorSqm, 134.44686005260624);
  // 与 schedule/phase-1/control.yaml 的锚点逐位一致
  close(result.byRoom.living_dining.dryFloorSqm, 47.3212897); // 2026-12-26走廊分界北移 +0.0268125 // 阶段 2：客餐厅边界随新墙线重画，43.5618→47.2945
  close(result.byRoom.bedroom_se.dryFloorSqm, 13.318066900000005); // 阶段 2：东南房南墙随客房北墙新中线 4.207 重画，13.1276→13.3181
  close(result.byRoom.kitchen.dryFloorSqm, 9.9035625, '厨房归干区主地面（KT 200×1200 木纹砖）；阶段 2：厨房北带算厨房、北墙柜线北移 1.165m，9.2055→9.9036');
  close(result.byRoom.master_bath.wetFloorSqm, 7.556763363287831);
  close(result.byRoom.guest_bath.wetFloorSqm, 4.081017750000004, '客卫小花砖余区；洗漱带 0.44025625㎡ 后湿区 4.116543→4.081018');
  close(result.byRoom.guest_bath.dryFloorSqm, 0.44025625, '东墙洗漱带跟随客餐厅木纹砖');
});

test('房间内floor_region按follow转移干湿材质量且不改变全屋地面总量', () => {
  const result = computeMasonryTakeoff(buildInput());
  const internal = result.floorMaterialRegions.find((region) => region.id === 'guest_bath_open_vanity_floor');
  assert.ok(internal);
  close(internal.areaSqm, 0.44025625);
  close(result.floorRegionInternalSqm, internal.areaSqm);
  assert.deepEqual(result.floorMaterialRegions, [{
    id: 'guest_bath_open_vanity_floor',
    roomId: 'guest_bath',
    follow: 'living_dining',
    areaSqm: internal.areaSqm,
  }]);
  close(result.dryFloorSqm, 126.69288818931839, '干区总量包含客卫东墙木纹洗漱带');
  close(result.wetFloorSqm, 11.637781113287833, '湿区总量扣除客卫木纹洗漱带');
  close(result.dryFloorSqm + result.wetFloorSqm, 138.3306693026062, '内部材质区转桶不改变包含走廊extra的全屋面积');
  close(result.totalRoomFloorSqm, 134.44686005260624, '房间footprint总量随各房间重画（2026-12-26走廊1.1m +0.6113445）');
});

test('内部地面材质分区若越出声明宿主房间则fail closed', () => {
  const input = buildInput();
  const region = input.floorRegions!.find((item) => item.id === 'guest_bath_open_vanity_floor')!;
  region.points = [
    { x: 5.6, z: 3.55 },
    { x: 7.1, z: 3.55 },
    { x: 7.1, z: 4.6 },
    { x: 5.6, z: 4.6 },
  ];
  region.areaSqm = 1.575;
  assert.throws(() => computeMasonryTakeoff(input), /not wholly inside declared host room guest_bath/);
});

test('floor_region：走廊 3.884㎡ 计入，落在已计费房内的 10.153㎡ 跳过，16.600㎡ 显式排除（2026-12-26走廊1.1m）', () => { // 2026-11-27 量房回填：main_corridor_floor 随客卫南缘改线（z 4.30→4.04）与走廊东墙 x 7.15，3.75→4.67455；新增 main_corridor_floor_in_guest_bath 0.4234（整块落在客卫房内，跳过）；entry_foyer_floor 2.561→1.9173、corridor_floor 6.75→7.01155；entry_garden_floor 13.165→12.5425、north_platform_floor 1.60→2.7331（圆角消失，矩形 1.81×1.51）。2026-11-30 阶段 2 几何重标：main_corridor_floor 随走廊新墙线重画、main_corridor_floor_in_guest_bath 已删（客卫合并成一间，该条带整块进主走廊 extra），4.67455→4.49515、9.35225→9.56808、15.276→16.60015
  const result = computeMasonryTakeoff(buildInput());
  close(result.floorRegionExtraSqm, 3.88380925, 'main_corridor_floor（DEC-2026-10-09-P16）；2026-12-26南缘北移195mm：x[4.2654,5.7504]×z[4.0525,5.315] + x[5.7504,7.4005]×z[4.0975,5.315]');
  close(result.floorRegionSkippedInsideRoomSqm, 10.1526072, 'corridor_floor 7.59608（2026-12-26北缘北移195mm，整块在 study 内）+ entry_foyer_floor 1.9173（整块在 living_dining 内）');
  close(result.floorRegionExcludedSqm, 16.60015, 'entry_garden_floor 12.5425 + north_platform_floor 2.7331（矩形实算，不再按圆角 1.3854 计）');
  close(result.dryFloorSqm, 122.3688226893184 + 3.88380925 + 0.44025625, '干区含主走廊extra和客卫东墙内部木纹带');
  assert.deepEqual(result.skippedInsideRoomFloorRegionIds, ['entry_foyer_floor', 'corridor_floor']);
  assert.deepEqual(result.excludedFloorRegionIds, ['entry_garden_floor', 'north_platform_floor']);
});

test('floor_region extra 按 follow 分干/湿：外部湿区只进湿区（Codex blocking②）', () => {
  // 合成外部湿区 1㎡（房外探针位，与 straddle 对照组同址，follow 指向客卫）：
  // 混合量 +1，但干区拆分不动、湿区拆分 +1；dryFloorSqm 不动、wetFloorSqm +1。
  // 旧口径只出混合量，tile-cost-comparison 曾把它全数当干区（多算木纹砖及干区人工）。
  const input = buildInput();
  const base = computeMasonryTakeoff(input);
  const wetOutside: MasonryTakeoffInput['floorRegions'] = [{
    id: 'outside_wet_probe',
    areaSqm: 1.0,
    points: [
      { x: 14.0, z: 10.5 }, { x: 15.0, z: 10.5 },
      { x: 15.0, z: 11.5 }, { x: 14.0, z: 11.5 },
    ],
    follow: 'guest_bath',
  } as any];
  const result = computeMasonryTakeoff({ ...input, floorRegions: [...(input.floorRegions ?? []), ...wetOutside] });
  close(result.floorRegionExtraSqm, base.floorRegionExtraSqm + 1.0);
  close(result.floorRegionExtraDrySqm, base.floorRegionExtraDrySqm, '外部湿区不进干区拆分');
  close(result.floorRegionExtraWetSqm, base.floorRegionExtraWetSqm + 1.0);
  close(result.floorRegionExtraDrySqm + result.floorRegionExtraWetSqm, result.floorRegionExtraSqm, '干湿拆分之和必须等于混合量');
  close(result.dryFloorSqm, base.dryFloorSqm, '干区总量不动');
  close(result.wetFloorSqm, base.wetFloorSqm + 1.0);
});

test('防水台延长米 37.875m（按构件对 run 取并集，一条矮台只算一次台长）', () => { // 2026-12-06 厨房北墙窗洞宽定 2.575 后上飘沿位 3.585→2.575，厨房台长 −1.010（2026-12-24 纠正为落地玻璃，宽不变、台长不变）；其余见 2026-11-27 量房回填与 2026-11-30 阶段 2 几何重标
  const result = computeMasonryTakeoff(buildInput());
  close(result.extrasLinearM, 37.87513296421751); // 2026-12-16 厨房上飘窗通长到东墙 +0.89
  close(result.byRoom.living_dining.extrasLinearM, 5.8949, 'COST-060-05 的「20 元/米 × 6.20m ≈ 124 元」同口径（阶段 2：客厅防水台 6.22→5.8949）');
  close(result.byRoom.kitchen.extrasLinearM, 7.05, '厨房上飘板 3.465m（2026-12-16 通长到东墙）+ 北防水台 3.585m（2026-12-24 原 370 矮墙改 150 防水台，台长不变）');
  // 2026-11-30 阶段 2 几何重标：主卫防水台构件随宿主墙重画，并集 5.575094379732104→5.229994379732105；2026-12-04 撤销主卫南墙北移后回到 5.229994379732105。
  close(result.byRoom.master_bath.extrasLinearM, 5.229994379732105);
  close(result.byRoom.master_bedroom.extrasLinearM, 10.810038584485397, '主卧防水台取构件并集（2026-12-04 新增西下飘窗低反坎 +1.3975m）');
  close(result.byRoom.study.extrasLinearM, 2.8851000000000004);
  close(result.byRoom.bedroom_nw.extrasLinearM, 3.0250000000000004);
  close(result.byRoom.bedroom_se.extrasLinearM, 2.980100000000002);
  // 逐面 run 之和（front/top 各算各的）与去重后台长必须分开显形，否则 20 元/米会被双计
  close(result.sillFaceLinearM, 75.750265928435); // 2026-12-16 厨房上飘窗通长到东墙：两条面各 +0.89
  assert.ok(result.sillFaceLinearM > result.extrasLinearM * 1.9, 'front+top 两条面 ≈ 2× 台长');
});

test('L2 独立推导：可贴墙长 vs 声明 union（厨房 9.11 / 主卫 5.4676 / 客卫 8.6851 / 阳台 4.72）', () => { // 2026-11-27 量房回填：厨房西墙拆为 w_balc_east 1.04 + w_vrv_east 1.51、南洞口东垛 0.816、东墙 w_ent_west 2.55；主卫北扩（东墙 2.695 + 南墙 2.90，西/北均为玻璃幕墙）；客卫南缘封入口墙 w_gbath_south_entry 1.81（原 z=4.30 不封横墙作废）；阳台北墙 1.81 + 东西墙各 1.51。2026-11-30 阶段 2 几何重标：厨房北带算厨房、北墙柜线北移 1.165m；客卫合并成一间（南入口墙 1.6501、东墙 2.74、西墙 2.695）；主卫东墙 4.3225、南墙 2.5951；2026-12-04 撤销主卫南墙北移：可贴墙长 +0.6
  const result = computeMasonryTakeoff(buildInput());
  close(result.tileableWallLengthM.kitchen, 12.695, '厨房可贴墙长含 w_kit_north 全长 3.585（原 9.11 + 3.585）；落地玻璃洞口不扣可贴墙长——北墙实际不贴砖，贴砖量由 tile_bands 声明控制，本数只是墙长推导口径');
  close(result.tileableWallLengthM.master_bath, 5.4676, '阶段 2：东墙 w_mbath_east 4.3225 + 南墙 w_mbath_south 2.5951（扣洞口）；北墙 w_bath_north、西墙 w_west_lower 均为玻璃幕墙；2026-12-04 撤销主卫南墙北移：可贴墙长 +0.6');
  close(result.tileableWallLengthM.guest_bath, 8.6851, '阶段 2：北 + 东 w_gbath_east 2.74 + 南入口墙 w_gbath_south_entry 1.6501 + 西 w_gbath_west 2.695');
  close(result.tileableWallLengthM.balcony, 4.72, '阶段 2 + 2026-12-02 阳台门恢复：北 + 东 w_vrv_east 0.6825 + 西 w_balc_west 1.5175 + 门头宿主墙 w_kit_balc_door 0.82；南侧开放无墙');
  // 声明 union 必须 ⊆ 可贴墙长（union 按墙分组，多段堆叠只算一次墙长）
  for (const room of ['kitchen', 'master_bath', 'guest_bath', 'balcony', 'living_dining']) {
    const declared = result.declaredUnionLengthM[room] ?? 0;
    const tileable = result.tileableWallLengthM[room] ?? 0;
    assert.ok(declared <= tileable + 1e-9, `${room} 声明 union ${declared} 超可贴墙长 ${tileable}`);
  }
  close(result.declaredUnionLengthM.guest_bath, 5.04, '2026-12-14 柱到门线，东墙砖带北端 0.5375→0.9925，union 5.495→5.04m');
  close(result.declaredUnionLengthM.balcony, 2.8, '阳台只贴洗衣机墙 + 南墙（R04 后南墙 1.60），缺口 2.03m = 北墙未贴 0.21 + 西墙未贴 0.31 + 东墙 w_vrv_east 1.51 无声明');
  close(result.declaredUnionLengthM.kitchen, 5.165, '2026-12-03 冻结：w_vrv_east 新增厨房侧贴砖带 0.6825m，union 4.4825→5.165');
  close(result.declaredUnionLengthM.master_bath, 4.4975, '2026-12-03 台盆南移：东墙声明扩至 along[0,2.2725]，union 3.385→3.8975；2026-12-04 撤销主卫南墙北移，东墙砖带南延 0.6m，union 3.8975→4.4975；缺口为南墙门洞与未贴段');
});

test('生活阳台地面 2.7331㎡ 既不在干区也不在湿区 → 显形，不静默计入任何一档', () => {
  const result = computeMasonryTakeoff(buildInput());
  assert.deepEqual(result.unresolvedRoomIds, ['balcony', 'entry_garden', 'elevator_shaft']);
  assert.ok(!result.unresolvedRoomIds.includes('main_corridor'), 'semantic-only 走廊不作为独立房间地面计量');
  assert.ok(Math.abs(result.floorRegionExtraSqm - 3.88380925) < 1e-9, '主走廊地面仅由 main_corridor_floor(_east) 显式计量（2026-12-26走廊1.1m南缘北移195mm，4.49515→3.88381）');
  const balcony = result.unpriced.find((item) => item.id === 'balcony')!;
  close(balcony.quantity!, 2.564); // 2026-11-30 阶段 2 重标：阳台 1.5999×1.6025（2026-11-27 量房：阳台 1.81×1.51）
  // 反边/开孔无声明源必须显形；壁龛已有个数源，只剩内衬/防水/美缝展开面积未定。
  const extras = result.unpriced.find((item) => item.id === 'extras_uncovered');
  assert.ok(extras, 'extras 无声明源必须显形');
  assert.ok(!extras.reason.includes('壁龛'), '壁龛不再被误报为无声明源');
  assert.ok(result.unpriced.some((item) => item.id === 'niche_finish_uncovered' && item.quantity === null), '壁龛饰面展开面积必须显形待报价');
  // 生活阳台虽不进门地面干/湿两档，墙砖声明照算（D3=B 湿区 0.30m 口径）
  close(result.byRoom.balcony.wallTileSqm, 0.84); // R04：南墙砖段 +0.03㎡
});

test('sill_region 贴附 suppress 幕墙合法但留名；弧墙缺 along 的口径分叉必须告警', () => {
  const result = computeMasonryTakeoff(buildInput());
  const suppressed = result.regions.filter((region) => region.kind === 'sill' && region.suppressedWall);
  assert.equal(suppressed.length, 18, '18 条 sill_region 落在玻璃幕墙根部；厨房北窗恢复实体墙后 4 条不再算 suppress');
  const arcWarnings = result.warnings.filter((warning) => warning.includes('是弧墙'));
  assert.equal(arcWarnings.length, 4, 'mbath_north 与 master_bedroom_south 两座弧墙防水台的 front/top 未声明 along');
  assert.ok(
    arcWarnings[0].includes('2.9800') && arcWarnings[0].includes('2.7155'),
    '告警必须同时给出折线全长与弦长，业主才能判断补哪个 along',
  );
  assert.ok(arcWarnings.some((warning) => warning.includes('silltile_master_bedroom_south_front')),
    '主卧南墙低反坎 front 的折线/弦长分叉必须显形');
  assert.ok(arcWarnings.some((warning) => warning.includes('silltile_master_bedroom_south_top')),
    '主卧南墙低反坎 top 的折线/弦长分叉必须显形');
});

// ── ③ fail-closed：坏输入必须抛错 ────────────────────────────────────────────

test('fail-closed：wall_region 引用 suppress 的玻璃幕墙即抛错', () => {
  const input = buildInput();
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_kitchen_west_stub' ? { ...region, wall: 'w_west_lower' } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /references suppressed wall w_west_lower/);
});

test('fail-closed：wall_region 引用不存在的墙即抛错', () => {
  const input = buildInput();
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_kitchen_west_stub' ? { ...region, wall: 'w_does_not_exist' } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /references unknown wall w_does_not_exist/);
});

test('fail-closed：sill_region 引用不存在的 bay_sill 即抛错', () => {
  const input = buildInput();
  input.sillRegions = input.sillRegions.map((region) =>
    region.id === 'silltile_living_south_front' ? { ...region, element: 'no_such_ledge' } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /references unknown bay_sill no_such_ledge/);
});

test('fail-closed：along 越出墙长即抛错', () => {
  const input = buildInput();
  // 2026-11-30 阶段 2 几何重标：旧探针改 walltile_kitchen_west_stub（w_kit_west，墙长 1.17）的 along——该墙现在带
  // kitchen_dining_sliding_door 窗洞，F07a「盖住洞口」校验先于长度校验触发，探针改到无洞的
  // w_gbath_west（墙长 2.695）上，越界语义不变。
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_gbath_west' ? { ...region, along: [0, 3] as [number, number] } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /along \[0, 3\] is outside wall w_gbath_west/);
});

test('fail-closed：sill_region 的 along 越出构件 run 即抛错', () => {
  const input = buildInput();
  input.sillRegions = input.sillRegions.map((region) =>
    region.id === 'silltile_living_south_front' ? { ...region, along: [0, 99] as [number, number] } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /along \[0, 99\] is outside target run/);
});

test('fail-closed：同 (墙,房间) 沿墙+竖向同时重叠即抛错（竖直接帖合法）', () => {
  const input = buildInput();
  // 主卫南墙：淋浴段 [0,1.15]×[0,2.65] 之上再叠一段 [0.5,1.5]×[0,0.30] → 二维重叠
  input.wallRegions = [
    ...input.wallRegions,
    { id: 'walltile_probe_overlap', wall: 'w_mbath_south', room: 'master_bath', along: [0.5, 1.5] as [number, number], bottom: 0, height: 0.3 },
  ];
  assert.throws(() => computeMasonryTakeoff(input), /walltile_probe_overlap 二维重叠/);

  // 竖直接贴不算双计（R11：东墙 0.90m 带与 0.90→1.40m 挡水条同墙堆叠合法）
  const stacked = buildInput();
  stacked.wallRegions = [
    ...stacked.wallRegions,
    // 2026-11-30 阶段 2 重标：w_mbath_south 墙长 2.90→2.5951，旧沿位 [1.95,2.6] 上界越界，
    // 探针整体西移到 [1.85,2.50]（竖直接贴的语义不变）。
    { id: 'walltile_probe_stacked', wall: 'w_mbath_south', room: 'master_bath', along: [1.85, 2.5] as [number, number], bottom: 0.3, height: 0.9 },
  ];
  const stackedResult = computeMasonryTakeoff(stacked);
  assert.ok(stackedResult.regions.some((region) => region.id === 'walltile_probe_stacked'));
});

test('fail-closed：非相邻真重叠也必须抛错（旧相邻对检查漏检，2026-10-23 审计）', () => {
  const input = buildInput();
  // 主卫南墙自由带 [1.85,2.50]×[0.3,1.2]（现有 stacked 探针已证无洞口干扰）内摆三段：
  // A=[1.85,2.50]×[0.3,0.9]、B=[1.95,2.20]×[1.0,1.2]、C=[2.25,2.45]×[0.6,1.1]。
  // 排序后相邻对 A-B 竖向分离、B-C 沿墙分离，旧检查两对都放行，漏掉 A∩C
  // （沿墙 [2.25,2.45]、竖向 [0.6,0.9] 真重叠）——全对检查必须抓到。
  // 注：声明的 height 是顶标高（top），带区间 = [bottom, height]。
  // 2026-11-30 阶段 2 重标：w_mbath_south 墙长 2.90→2.5951，旧 [1.95,2.60] 上界越界，
  // 探针整体西移到 [1.85,2.50]（仍无洞口干扰）。
  input.wallRegions = [
    ...input.wallRegions,
    { id: 'walltile_probe_nonadj_a', wall: 'w_mbath_south', room: 'master_bath', along: [1.85, 2.5] as [number, number], bottom: 0.3, height: 0.9 },
    { id: 'walltile_probe_nonadj_b', wall: 'w_mbath_south', room: 'master_bath', along: [1.95, 2.2] as [number, number], bottom: 1.0, height: 1.2 },
    { id: 'walltile_probe_nonadj_c', wall: 'w_mbath_south', room: 'master_bath', along: [2.25, 2.45] as [number, number], bottom: 0.6, height: 1.1 },
  ];
  assert.throws(() => computeMasonryTakeoff(input), /walltile_probe_nonadj_a 与 walltile_probe_nonadj_c 二维重叠/);
});

test('fail-closed：竖向完全分离不得误报（旧判定式缺 top > bottom 一半）', () => {
  const input = buildInput();
  // 高带 P1=[1.85,2.50]×[1.0,1.2] 与低带 P2=[1.95,2.45]×[0.35,0.9]：沿墙相交、
  // 竖向完全分离（P2 顶 0.9 < P1 底 1.0）。旧判定式只查 P2.bottom < P1.top
  // 会误报双计；完备判定（还要 P2.top > P1.bottom）必须放行。
  // 2026-11-30 阶段 2 重标：w_mbath_south 墙长 2.90→2.5951，旧 [1.95,2.60] 上界越界，
  // 探针整体西移到 [1.85,2.50]。
  input.wallRegions = [
    ...input.wallRegions,
    { id: 'walltile_probe_vsep_high', wall: 'w_mbath_south', room: 'master_bath', along: [1.85, 2.5] as [number, number], bottom: 1.0, height: 1.2 },
    { id: 'walltile_probe_vsep_low', wall: 'w_mbath_south', room: 'master_bath', along: [1.95, 2.45] as [number, number], bottom: 0.35, height: 0.9 },
  ];
  const result = computeMasonryTakeoff(input);
  assert.ok(result.regions.some((region) => region.id === 'walltile_probe_vsep_high'));
  assert.ok(result.regions.some((region) => region.id === 'walltile_probe_vsep_low'));
});

test('fail-closed：同一 bay_sill 同一标高的水平贴砖面沿墙重叠即抛错', () => {
  const input = buildInput();
  input.sillRegions = [
    ...input.sillRegions,
    { id: 'silltile_probe_top_dup', element: 'living_south_waterproof_ledge', room: 'living_dining', face: 'top' as const, along: [1, 3] as [number, number] },
  ];
  assert.throws(() => computeMasonryTakeoff(input), /水平贴砖面沿墙重叠/);
});

test('fail-closed：贴砖带顶标高超净高即抛错（弧墙防水台按 sill 标高豁免）', () => {
  const input = buildInput();
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_mbath_south_shower' ? { ...region, height: 2.8 } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /顶标高 2\.8 超净高 2\.65/);
  // clearHeight 必填：不设默认值，缺了就直接抛（阶段 4 要清掉的 `?? 2.65`）
  const noClearHeight = buildInput();
  delete (noClearHeight as Partial<MasonryTakeoffInput>).clearHeight;
  assert.throws(() => computeMasonryTakeoff(noClearHeight as MasonryTakeoffInput), /clearHeight 必填/);
});

test('fail-closed：瓷砖声明盖住门洞即抛错（瓷砖不扣洞，DEC-2026-10-09-P11 F07a）', () => {
  const input = buildInput();
  // w_mbath_south 的门洞 d_mbath 沿墙 [1.15,1.95]；把淋浴段推回 P11 之前的 [0,1.20]
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_mbath_south_shower' ? { ...region, along: [0, 1.2] as [number, number] } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /盖住门洞 d_mbath/);
});

test('fail-closed：声明区间越出该房间侧脸即抛错（贴错脸 / 区间爬进邻居家）', () => {
  const input = buildInput();
  // w_mbath_east 全长 3.79m（z −0.04..3.75）；主卫只占沿墙 [0, 2.695]（z≤2.655），
  // 其南 z 2.655..3.75 一段属主卧侧；along 推到 3.00 就爬到邻居家
  input.wallRegions = input.wallRegions.map((region) =>
    region.id === 'walltile_mbath_east' ? { ...region, along: [0, 3.0] as [number, number] } : region,
  );
  assert.throws(() => computeMasonryTakeoff(input), /不在房间 master_bath 的 boundary 上/);
});

test('fail-closed：dryRoomIds 与 wetRoomIds 交叠即抛错', () => {
  const input = buildInput();
  input.dryRoomIds = [...input.dryRoomIds, 'master_bath'];
  assert.throws(() => computeMasonryTakeoff(input), /dryRoomIds 与 wetRoomIds 交叠/);
});

// ── ④ 纯函数 ────────────────────────────────────────────────────────────────

test('纯函数：墙长 / 沿线取点 / 洞口投影 / union', () => {
  // 2026-11-30 复核：删去真实 w_bath_north 弧墙 2.9799943797321045m 快照；
  // 纯函数规则保留在下方合成直墙/洞口 fixture 上。
  const straight: MasonryWallInput = { id: 'w_balc_west', x1: 5.6, z1: 1, x2: 5.6, z2: 2.2 };
  close(masonryWallLength(straight), 1.2);
  const mid = masonryPointAt(straight, 0.6)!;
  close(mid.x, 5.6);
  close(mid.z, 1.6);
  assert.equal(masonryPointAt(straight, 99), null, '越界返回 null 而不是外推');

  const withOpening: MasonryWallInput = {
    id: 'w_mbath_south',
    x1: 0,
    z1: 2.86,
    x2: 2.6,
    z2: 2.86,
    openings: [{ id: 'd_mbath', type: 'door', x: 1.55, z: 2.86, width: 0.8, height: 2.1 }],
  };
  const spans = openingsAlongWall(withOpening);
  assert.equal(spans.length, 1);
  close(spans[0].from, 1.15, 'offset 语义是「锚点到洞口中心」，与 layout-resolver 同口径');
  close(spans[0].to, 1.95);
  close(spans[0].bottom, 0);
  close(spans[0].top, 2.1);

  close(masonryUnionLength([[0, 1], [1, 1.2], [0.5, 2]]), 2, '相接与重叠都只算一次');
  close(masonryUnionLength([]), 0);
});

test('纯函数：masonryTileableWallLength 与 tmp/verify-wall-tile.ts 的 tileableOf 同值', () => {
  const layout = resolveLayout(MG);
  const walls: MasonryWallInput[] = (layout.walls as any[]).map((wall) => ({
    id: wall.id,
    x1: wall.x1,
    z1: wall.z1,
    x2: wall.x2,
    z2: wall.z2,
    ...(wall.segments?.length
      ? { segments: wall.segments.map((segment: any) => ({ x1: segment.x1, z1: segment.z1, x2: segment.x2, z2: segment.z2 })) }
      : {}),
    suppressed: SUPPRESSED.has(wall.id),
  }));
  const points = (id: string): Array<{ x: number; z: number }> => {
    const room = (layout.rooms as any[]).find((candidate) => candidate.id === id)!;
    if ((room.points ?? []).length) return room.points.map((point: any) => ({ x: point.x, z: point.z }));
    // 2026-10-23 R04：阳台 boundary 去重后成矩形，resolver 改走 rect 口径不产 points，按中心±宽深补四角
    const hw = room.width / 2, hd = room.depth / 2;
    return [
      { x: room.x - hw, z: room.z - hd }, { x: room.x + hw, z: room.z - hd },
      { x: room.x + hw, z: room.z + hd }, { x: room.x - hw, z: room.z + hd },
    ];
  };
  // tmp/verify-wall-tile.ts L2 的四个锚点（DEC-2026-10-07-R06 复算改判后的值；2026-11-27 量房回填重算；
  // 2026-11-30 阶段 2 几何重标：厨房西墙 w_kit_west / w_vrv_east 随新墙线改长、客卫合并成一间）
  close(masonryTileableWallLength(points('kitchen'), walls), 12.695); // 2026-12-06 北墙恢复实体：9.11 + 3.585；按墙弦长，不扣洞口
  close(masonryTileableWallLength(points('master_bath'), walls), 5.4676); // 阶段 2：东 4.3225 + 南 2.5951 − 洞口；北/西墙仍为玻璃幕墙；2026-12-04 撤销主卫南墙北移：+0.6
  close(masonryTileableWallLength(points('guest_bath'), walls), 8.6851); // 阶段 2：北 w_gbath_north + 东 w_gbath_east 2.74 + 南入口墙 w_gbath_south_entry 1.6501 + 西 w_gbath_west 2.695
  close(masonryTileableWallLength(points('balcony'), walls), 4.72); // 阶段 2 + 2026-12-02 阳台门恢复：北 + 东 w_vrv_east 0.6825 + 西 w_balc_west 1.5175 + 门头宿主墙 w_kit_balc_door 0.82
  // suppress 的墙不计：主卫北墙/西墙整段是玻璃幕墙（阶段 2：5.595→5.4676；2026-12-04 撤销主卫南墙北移后仍为 5.4676）
  close(masonryTileableWallLength(points('master_bath'), walls.filter((wall) => !wall.suppressed)), 5.4676);
});

// ── 量价算法审计：静默跳过的输入必须抛错 ───────────────────────────────────

test('洞口投影丢失即抛错：错挂到别的墙上的洞口不得静默跳过（审计 M-2）', () => {
  const input = buildInput();
  const wallWithOpenings = input.walls.find((wall) => (wall.openings?.length ?? 0) > 0)!;
  assert.ok(wallWithOpenings, '测试前提：至少有一面墙带洞口');
  // 把第一个洞口的中心挪到 100m 外：投影落不到任一墙段上。
  const moved: MasonryTakeoffInput = {
    ...input,
    walls: input.walls.map((wall) => wall.id === wallWithOpenings.id
      ? {
          ...wall,
          openings: wall.openings!.map((opening, index) => index === 0
            ? { ...opening, x: (opening as any).x + 100, z: (opening as any).z + 100 }
            : opening),
        }
      : wall),
  };
  assert.throws(() => computeMasonryTakeoff(moved), /洞口投影丢失/);
  // 对照组：未动的输入照常通过，投影数等于声明数
  const live = computeMasonryTakeoff(buildInput());
  const declared = buildInput().walls.reduce((sum, wall) => sum + (wall.openings?.length ?? 0), 0);
  assert.equal(live.openingsProjected, declared, '现行 8 个洞口全部投影，无丢失');
});

test('横跨已计费房间边界的 floor_region 不得整块按 extra 计（审计）', () => {
  const input = buildInput();
  // living_dining 东缘 x=13.40（z 4.82–9.80 段）：1×1 方块一半在房内、一半在房外。
  const straddle: MasonryTakeoffInput['floorRegions'] = [{
    id: 'straddle_probe',
    areaSqm: 1.0,
    points: [
      { x: 12.9, z: 6.5 }, { x: 13.9, z: 6.5 },
      { x: 13.9, z: 7.5 }, { x: 12.9, z: 7.5 },
    ],
  } as any];
  assert.throws(
    () => computeMasonryTakeoff({ ...input, floorRegions: [...(input.floorRegions ?? []), ...straddle] }),
    /横跨已计费房间边界/,
  );
  // 对照组：整块在房外的 extra 与整块在房内的 skip 都照常通过
  // （房外探针放在建筑轮廓以北的空地上，不在任何房间内）
  const outside: MasonryTakeoffInput['floorRegions'] = [{
    id: 'outside_probe',
    areaSqm: 1.0,
    points: [
      { x: 14.0, z: 10.5 }, { x: 15.0, z: 10.5 },
      { x: 15.0, z: 11.5 }, { x: 14.0, z: 11.5 },
    ],
  } as any];
  const outsideResult = computeMasonryTakeoff({ ...input, floorRegions: [...(input.floorRegions ?? []), ...outside] });
  close(outsideResult.floorRegionExtraSqm, computeMasonryTakeoff(buildInput()).floorRegionExtraSqm + 1.0);
});

test('横跨判定不用采样：顶点与形心全在房外的穿越仍须抛错（Codex blocking，PR #255 复审第 2 轮）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  // Codex 反例：房间 [0,1]×[0,1]，区域 [-1,5]×[0.25,0.75]——4 个顶点与形心
  // 全在房外，但区域穿过房间 0.5㎡。旧采样口径（顶点内收 5mm + 形心）全点在外、
  // 不抛错，dryFloorSqm 得 4（真实并集 3.5）。精确判定（边严格交叉）必须抛错。
  assert.throws(
    () => computeMasonryTakeoff(minimal(
      [{ id: 'room', areaSqm: 1, rect: { x: 0.5, z: 0.5, width: 1, depth: 1 } }],
      [{ id: 'cross', areaSqm: 3, points: [{ x: -1, z: 0.25 }, { x: 5, z: 0.25 }, { x: 5, z: 0.75 }, { x: -1, z: 0.75 }] } as any],
    )),
    /横跨已计费房间边界/,
  );
  // 对照：只贴边（共用一条房间边、面积全在房外）是零面积接触，不算横跨，照常计 extra。
  const touching = computeMasonryTakeoff(minimal(
    [{ id: 'room', areaSqm: 1, rect: { x: 0.5, z: 0.5, width: 1, depth: 1 } }],
    [{ id: 'touch', areaSqm: 1, points: [{ x: 1, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 1, z: 1 }] } as any],
  ));
  close(touching.dryFloorSqm, 2, '贴边区域 1㎡ 作 extra，房间 1㎡ + extra 1㎡');
  // 非凸房间缺口：L 形房（缺 [1,2]×[1,2]），三角区三顶点全在房内、但一条边
  // 切过缺口——旧顶点判会当成全在内而跳过（缺口部分 0.045㎡ 凭空消失），
  // 边交叉条件必须把它判为横跨而抛错。
  assert.throws(
    () => computeMasonryTakeoff(minimal(
      [{
        id: 'lroom',
        areaSqm: 3,
        points: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 2 }, { x: 0, z: 2 }],
      }],
      [{ id: 'notch_cut', areaSqm: 0.845, points: [{ x: 1.8, z: 0.5 }, { x: 0.5, z: 1.8 }, { x: 0.5, z: 0.5 }] } as any],
    )),
    /横跨已计费房间边界/,
  );
});

test('横跨判定覆盖共线重叠与边中点（Codex blocking，PR #255 复审第 3 轮）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  const square = [{ id: 'room', areaSqm: 1, rect: { x: 0.5, z: 0.5, width: 1, depth: 1 } }];
  // 共线重叠：区域 [0.5,1.5]×[0,1] 与房间共用南北边、重叠 0.5㎡——顶点无一
  // 严格在内、边无一严格交叉，旧判定（顶点 + 交叉）漏判，dryFloorSqm 得 2
  //（真实并集 1.5）。共线同侧重叠必须抛错。
  assert.throws(
    () => computeMasonryTakeoff(minimal(
      square,
      [{ id: 'collinear', areaSqm: 1, points: [{ x: 0.5, z: 0 }, { x: 1.5, z: 0 }, { x: 1.5, z: 1 }, { x: 0.5, z: 1 }] } as any],
    )),
    /横跨已计费房间边界/,
  );
  // 边中点：三角区两顶点压在房间南北边上、第三角在房外，一条边穿过房内——
  // 顶点与交叉都抓不到，边中点 (0.5,0.5) 严格在房内，必须抛错（共享 0.25㎡）。
  assert.throws(
    () => computeMasonryTakeoff(minimal(
      square,
      [{ id: 'edge_mid', areaSqm: 0.5, points: [{ x: 0.5, z: 0 }, { x: 0.5, z: 1 }, { x: 1.5, z: 0.5 }] } as any],
    )),
    /横跨已计费房间边界/,
  );
  // 对照：缺口盖帽——L 形房缺口上的三角区三顶点全压在缺口边线上、面积全在房外
  //（共线异侧重叠）。旧全在内判定（顶点 + 交叉）会误判为房内而跳过，0.5㎡
  // 凭空消失；共线异侧条件必须把它判为房外、照常计 extra。
  const lroom = [{
    id: 'lroom',
    areaSqm: 3,
    points: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 2 }, { x: 0, z: 2 }],
  }];
  const cap = computeMasonryTakeoff(minimal(
    lroom,
    [{ id: 'notch_cap', areaSqm: 0.5, points: [{ x: 1, z: 1 }, { x: 2, z: 1 }, { x: 1, z: 2 }] } as any],
  ));
  close(cap.dryFloorSqm, 3.5, '缺口盖帽 0.5㎡ 作 extra，房间 3㎡ + extra 0.5㎡');
});

test('横跨判定改面积比较：边经凹角顶点穿出缺口不再被整块跳过（Codex blocking，PR #255 复审第 4 轮）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  const lroom = [{
    id: 'lroom',
    areaSqm: 3,
    points: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 2 }, { x: 0, z: 2 }],
  }];
  // 三角区 (2,1),(1,2),(0,0)：三顶点全压在房间边线上、对角边穿过缺口，
  // 0.5㎡ 在房外。手写谓词（顶点 + 交叉 + 共线 + 中点）判为全在内而跳过，
  // dryFloorSqm 得 3（真实并集 3.5）；面积比较（交叠 1.0 < 轮廓 1.5）必须抛错。
  assert.throws(
    () => computeMasonryTakeoff(minimal(
      lroom,
      [{ id: 'tri', areaSqm: 1.5, points: [{ x: 2, z: 1 }, { x: 1, z: 2 }, { x: 0, z: 0 }] } as any],
    )),
    /横跨已计费房间边界/,
  );
});

test('圆角房间的包含判定须按圆角边界：切除角内的地面区不得判房内跳过（Codex blocking，PR #255 复审第 10 轮）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  // 2×2m 房间，(0,0) 角 R1（弧心 (1,1)）：房间面积已扣圆角 = 4 − (1 − π/4)
  // = 3.785398㎡。[0,0.1]×[0,0.1] 地面区完全位于圆角切除部分（距弧心最短
  // 1.273m > 半径 1m），真实并集 = 房间 3.785398 + 区域 0.01 = 3.795398㎡。
  // 旧判定用尖角轮廓求交：该区域被尖角轮廓完全包含，判房内跳过、0.01㎡
  // 静默消失（dryFloorSqm 得 3.785398）。圆角边界判定必须把它计为 extra。
  const room = [{
    id: 'room',
    areaSqm: 4 - (1 - Math.PI / 4),
    points: [
      { x: 0, z: 0, radius: 1, cx: 1, cz: 1 },
      { x: 2, z: 0 },
      { x: 2, z: 2 },
      { x: 0, z: 2 },
    ],
  }];
  const region = [{
    id: 'corner_cut',
    areaSqm: 0.01,
    points: [{ x: 0, z: 0 }, { x: 0.1, z: 0 }, { x: 0.1, z: 0.1 }, { x: 0, z: 0.1 }],
  } as any];
  const result = computeMasonryTakeoff(minimal(room as any, region));
  assert.ok(!result.skippedInsideRoomFloorRegionIds.includes('corner_cut'),
    '切除角内的地面区不得列入房内跳过清单');
  close(result.dryFloorSqm, 4 - (1 - Math.PI / 4) + 0.01,
    '切除角内 0.01㎡ 作 extra，房间 3.785398㎡ + extra 0.01㎡');
  // 对照：同一房间、整块在房内的区域仍照常跳过（圆角判定不得把房内区误判为 extra）。
  const inside = computeMasonryTakeoff(minimal(room as any, [{
    id: 'inside_probe',
    areaSqm: 0.25,
    points: [{ x: 1.5, z: 1.5 }, { x: 2, z: 1.5 }, { x: 2, z: 2 }, { x: 1.5, z: 2 }],
  } as any]));
  assert.ok(inside.skippedInsideRoomFloorRegionIds.includes('inside_probe'),
    '整块在房内的区域仍须跳过');
  close(inside.dryFloorSqm, 4 - (1 - Math.PI / 4), '房内区跳过，干区只计房间面积');
});

test('完全分离的非凸房间与地面区不得抛错阻断预算（Codex major，PR #255 跟进）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  // Codex 反例：3㎡ L 形房间（缺 [1,2]×[1,2]）+ 同形地面区向东平移 10m——
  // 包围盒完全不相交，交叠面积必为 0。旧口径 overlapArea 两边皆非凸即
  // exact=false、调用方无条件抛错，合法的非凸地面区会被远处无关的非凸房间
  // 阻断，整张预算算不出来。包围盒不相交时应直接按房外计 extra，不调 overlapArea。
  const lroom = [{
    id: 'lroom',
    areaSqm: 3,
    points: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 2 }, { x: 0, z: 2 }],
  }];
  const farRegion = [{
    id: 'far_region',
    areaSqm: 3,
    points: [{ x: 10, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 1 }, { x: 11, z: 1 }, { x: 11, z: 2 }, { x: 10, z: 2 }],
  } as any];
  const result = computeMasonryTakeoff(minimal(lroom as any, farRegion));
  close(result.floorRegionExtraSqm, 3, '分离的非凸地面区 3㎡ 作 extra');
  close(result.dryFloorSqm, 6, '房间 3㎡ + extra 3㎡，不得抛错');
  // 对照：真正相交的非凸组合仍须抛错（fail 守卫只对需要非凸求交的组合保留）。
  // 同形 L 区只平移 1m：两非凸轮廓在 [1,2]×[0,1] 相交 1㎡，包围盒不分离，
  // overlapArea 仍 exact=false，必须抛错、不得按 extra 计。
  assert.throws(
    () => computeMasonryTakeoff(minimal(lroom as any, [{
      id: 'overlap_region',
      areaSqm: 3,
      points: [{ x: 1, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 1 }, { x: 2, z: 1 }, { x: 2, z: 2 }, { x: 1, z: 2 }],
    } as any])),
    /皆为非凸多边形/,
  );
});

test('圆角地面区与同轮廓房间不得误判横跨：同为 2×2m R1 时须整块判房内（Codex major，PR #255 复审第 11 轮）', () => {
  const minimal = (rooms: MasonryTakeoffInput['rooms'], floorRegions: MasonryTakeoffInput['floorRegions']): MasonryTakeoffInput => ({
    walls: [],
    wallRegions: [],
    sillRegions: [],
    baySills: [],
    rooms,
    dryRoomIds: rooms.map((room) => room.id),
    wetRoomIds: [],
    floorRegions,
    clearHeight: 2.65,
  });
  // 2×2m 房间与地面区同一轮廓、(0,0) 角同为 R1（弧心 (1,1)）：两者真实边界
  // 完全一致、面积均为 4 − (1 − π/4) = 3.785398㎡。旧判定用地面区尖角轮廓
  // （4㎡）与房间圆角采样轮廓求交、再拿交叠 3.785398㎡ 与尖角 4㎡ 比较，
  // 误判横跨而抛错，合法的重合声明使预算算量失败。两边须用同一圆角口径比较。
  const outline = [
    { x: 0, z: 0, radius: 1, cx: 1, cz: 1 },
    { x: 2, z: 0 },
    { x: 2, z: 2 },
    { x: 0, z: 2 },
  ];
  const room = [{ id: 'room', areaSqm: 4 - (1 - Math.PI / 4), points: outline }];
  const region = [{ id: 'same_outline', areaSqm: 4 - (1 - Math.PI / 4), points: outline }];
  const result = computeMasonryTakeoff(minimal(room as any, region as any));
  assert.ok(result.skippedInsideRoomFloorRegionIds.includes('same_outline'),
    '同轮廓圆角地面区须整块判房内跳过，不得误判横跨');
  close(result.dryFloorSqm, 4 - (1 - Math.PI / 4), '房内区跳过，干区只计房间面积');
  // 对照：同轮廓但地面区向外伸出 0.5m 时仍是真横跨，须照常抛错（fail-closed 不变）。
  assert.throws(
    () => computeMasonryTakeoff(minimal(room as any, [{
      id: 'straddling_probe',
      areaSqm: 0,
      points: [
        { x: 0, z: 0, radius: 1, cx: 1, cz: 1 },
        { x: 2.5, z: 0 },
        { x: 2.5, z: 2 },
        { x: 0, z: 2 },
      ],
    } as any])),
    /横跨已计费房间边界/,
    '同轮廓向外伸出时仍须判横跨抛错',
  );
});
