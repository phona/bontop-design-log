// 墙线基准语义（2026-11-06 业主口径 A，落实 pending #76）几何基准测试。
// 期望值全部手算写死（算式见各断言旁注释），不经被测代码推导；墙线声明与几何从
// config/layout/model-geometry.yaml 实读比对，家具条目从 config/house.yaml 实读，
// 防止本文件的字面输入随配置漂移。
// 口径：墙线 = 渲染墙盒中心线，完成面 = 线 ± 按墙解算的完成面距离（shared/wall-faces.ts
// faceDistance；2026-11-29 阶段 1 起墙厚按每道墙自己的 thickness 声明解算，全局
// WALL_THICKNESS 常量已废，各墙厚度 0.105–0.38 不等）；所有 wall/wall_side/along
// 家具一律从完成面起算（shared/furniture-placement.ts 单一实现）。
// 2026-11-30 阶段 2 几何重标（B6）：客卫合并成一整间（矩形 x 5.7504..7.4005 × z 1.3575..4.0975），
// 旧 w_gbath_south / open_gbath_inner / w_gbath_east_open_vanity / w_gbath_west_open_vanity
// 已删，台盆/镜柜宿主改挂客卫南缘门墙 w_gbath_south_entry；主卫东墙 w_mbath_east 中线
// x 2.90→2.7755、厚 0.12→0.25、起止 z −0.04..3.75 → −0.27..4.0525。手抄几何与全部
// 包络期望值随之重算（算式见各断言旁注释）。
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load as loadYaml } from 'js-yaml';
import { resolveFurniturePlacement, type FurniturePlacement, type PlacementItem } from '../../shared/furniture-placement.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingItem, VertexLayoutYaml } from '../../shared/types.js';

interface WallLike { x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: 'centerline' }

// 手抄 config/layout/model-geometry.yaml 的宿主墙几何（下方有实读一致性断言）。
// 2026-11-30 阶段 2 重标后：旧内卫南墙 w_gbath_south 与两段 _open_vanity 墙已删；
// 台盆/镜柜宿主是客卫南缘门墙 w_gbath_south_entry；主卫通顶柜仍贴 w_mbath_east 西脸。
// thickness/line_datum：挂墙解算按宿主墙声明解完成面距离，无声明的墙 fail-closed 拒解。
const WALLS: Record<string, WallLike> = {
  w_gbath_south_entry: { x1: 5.7504, z1: 4.0975, x2: 7.4005, z2: 4.0975, thickness: 0.115, line_datum: 'centerline' },
  w_gbath_west: { x1: 5.7504, z1: 1.3575, x2: 5.7504, z2: 4.0525, thickness: 0.13, line_datum: 'centerline' },
  w_mbath_east: { x1: 2.7755, z1: -0.27, x2: 2.7755, z2: 4.0525, thickness: 0.25, line_datum: 'centerline' },
};
const SEGMENTS = new Map(Object.entries(WALLS).map(([id, wall]) => [id, [wall]]));

function closeTo(actual: number, expected: number, tol = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${actual} ≈ ${expected} (±${tol})`);
}

/** 解析并断言「无诊断 + 有摆位」：诊断路径由 gbath-vanity-layout.test.ts 专测。 */
function resolve(item: PlacementItem): FurniturePlacement {
  const resolution = resolveFurniturePlacement(item, SEGMENTS);
  assert.equal(resolution.diagnostic, undefined, `unexpected diagnostic: ${resolution.diagnostic ?? ''}`);
  assert.ok(resolution.placement, 'placement must resolve');
  return resolution.placement;
}

/** 实读 house.yaml 的 guest_bath 条目（按稳定 id 取），防止测试输入随配置漂移。 */
function guestBathItem(id: string): FurnishingItem {
  const house = loadYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings: { guest_bath: FurnishingItem[] } };
  const item = house.furnishings.guest_bath.find((candidate) => candidate.id === id);
  assert.ok(item, `${id} must be declared in config/house.yaml`);
  return item;
}

describe('gbath wall datum (2026-11-06 口径 A)', () => {
  it('config 每道墙都声明 line_datum centerline + 自己的 thickness（2026-11-29 阶段 1：墙厚按墙声明，全局常量已废）', () => {
    // 旧断言「每道墙 thickness == 0.12」随全局常量删除改写：厚度唯一声明住 config 每道墙，
    // 各墙厚度 0.105–0.38 不等（2026-11-30 阶段 2 按参照逐墙回填），所以这里只断「必须显式
    // 声明一个正数厚度 + centerline 线别」；具体数值由下面的手抄实读一致性断言逐墙钉住。
    const layout = resolveLayout(loadYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
    assert.ok(layout.walls.length > 0);
    for (const wall of layout.walls) {
      assert.ok(typeof wall.thickness === 'number' && Number.isFinite(wall.thickness) && wall.thickness > 0,
        `${wall.id} must declare a positive thickness (stage 1: per-wall, got ${wall.thickness})`);
      assert.equal(wall.line_datum, 'centerline', `${wall.id} must declare line_datum: centerline (stage 1)`);
    }
  });

  it('every wall hosting wall-anchored furniture declares line_datum: centerline with the hand-copied geometry', () => {
    // 经 resolveLayout 解析（同时覆盖 line_datum/thickness 的 resolver 透传），再与手抄几何比对。
    const layout = resolveLayout(loadYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
    for (const [id, wall] of Object.entries(WALLS)) {
      const declared = layout.walls.find((candidate) => candidate.id === id);
      assert.ok(declared, `${id} must exist in model-geometry.yaml`);
      assert.equal(declared.line_datum, 'centerline', `${id} must declare line_datum: centerline`);
      assert.equal(declared.thickness, wall.thickness, `${id} must declare thickness: ${wall.thickness}`);
      closeTo(declared.x1, wall.x1);
      closeTo(declared.z1, wall.z1);
      closeTo(declared.x2, wall.x2);
      closeTo(declared.z2, wall.z2);
    }
  });

  it('vanity is anchored to the datum finish face: center (7.0404, 3.89), envelope x[6.6954,7.3854] z[3.74,4.04]', () => {
    // 2026-11-30 阶段 2 几何重标：客卫合并成一间，旧内卫南墙 w_gbath_south 已删，vanity 移挂
    // 客卫南缘门墙 w_gbath_south_entry 北脸（along 1.335→1.29），vanity_layout 0.69×0.30。
    // 手算：中心 x = 5.7504(墙段西端) + 1.29(along) = 7.0404；
    // 中心 z = 4.0975(墙线) − 0.0575(半墙厚 0.115) − 0.0(clearance) − 0.30/2 = 3.89，
    // 宽 0.69 → x[6.6954,7.3854]，深 0.30 → z[3.74,4.04]。
    const vanity = guestBathItem('gbath.vanity');
    assert.equal(vanity.x, undefined, 'vanity must not declare absolute x (issue #98 PR-3)');
    assert.equal(vanity.z, undefined, 'vanity must not declare absolute z (issue #98 PR-3)');
    assert.equal(vanity.wall, 'w_gbath_south_entry');
    assert.equal(vanity.wall_side, 'north');
    closeTo(vanity.along as number, 1.29);
    const placement = resolve(vanity);
    closeTo(placement.x, 7.0404);
    closeTo(placement.z, 3.89);
    closeTo(placement.z + 0.30 / 2, 4.04); // 背面（rotation=180，depth 沿世界 z，北向贴完成面）
    closeTo(placement.z - 0.30 / 2, 3.74); // 正面
    closeTo(placement.x - 0.69 / 2, 6.6954); // 西端
    closeTo(placement.x + 0.69 / 2, 7.3854); // 东端
  });

  it('mirror_cabinet_gbath back face lands on the finish face 4.04 (was on the east open-vanity wall)', () => {
    // 2026-11-30 阶段 2 几何重标：镜柜随台盆移挂客卫南缘门墙 w_gbath_south_entry 北脸，along 1.29 对齐台盆轴线。
    // 手算：中心 x = 5.7504 + 1.29 = 7.0404；中心 z = 4.0975 − 0.0575(半墙厚) − 0.0(clearance) − 0.14/2 = 3.97；
    // 背面 = 3.97 + 0.07 = 4.04；宽 0.66 → x[6.7104,7.3704]。
    const mirror = guestBathItem('gbath.mirror_cabinet');
    assert.equal(mirror.wall, 'w_gbath_south_entry');
    assert.equal(mirror.wall_side, 'north');
    closeTo(mirror.along as number, 1.29);
    const placement = resolve(mirror);
    closeTo(placement.x, 7.0404);
    closeTo(placement.z, 3.97);
    closeTo(placement.z + 0.14 / 2, 4.04); // 背面贴完成面，不再穿渲染墙盒
    closeTo(placement.z - 0.14 / 2, 3.90);
    closeTo(placement.x - 0.66 / 2, 6.7104);
    closeTo(placement.x + 0.66 / 2, 7.3704);
  });

  it('towel_set back face lands on the west wall finish face 5.8554 (was heated_towel_rack on the open-vanity wall)', () => {
    // 2026-11-27 业主裁定撤电热毛巾架：改普通毛巾架落淋浴区西墙（w_gbath_west 东脸，沿位 1.25）。
    // 2026-11-30 阶段 2 重标：w_gbath_west 中线 x 5.69→5.7504、厚 0.12→0.13、北端 z 1.36→1.3575。
    // 手算：中心 x = 5.7504 + 0.065(半墙厚) + 0.04(clearance) + 0.28/2 = 5.9954；
    // 背面 = 5.9954 − 0.14 = 5.8554；沿位 1.25 → z = 1.3575 + 1.25 = 2.6075，宽 0.04 → z[2.5875,2.6275]。
    const towel = guestBathItem('gbath.towel_set');
    assert.equal(towel.wall, 'w_gbath_west');
    assert.equal(towel.wall_side, 'east');
    closeTo(towel.along as number, 1.25);
    const placement = resolve(towel);
    closeTo(placement.x, 5.9954);
    closeTo(placement.z, 2.6075);
    closeTo(placement.x - 0.28 / 2, 5.8554); // 背面贴完成面，不再穿渲染墙盒
    closeTo(placement.x + 0.28 / 2, 6.1354);
    closeTo(placement.z - 0.04 / 2, 2.5875);
    closeTo(placement.z + 0.04 / 2, 2.6275);
  });

  it('master mb_vanity_base_cabinet placement follows the re-anchored w_mbath_east (stage 2)', () => {
    // 2026-11-30 阶段 2 重标：w_mbath_east 中线 x 2.90→2.7755、厚 0.12→0.25、南端 z −0.04→−0.27，
    // config 里通顶柜沿位 2.245→2.42（保持「柜北缘离北玻璃完成面 0.10m」原间距）。本夹具与
    // house.yaml 实读同值，几何推导本身（完成面 + clearance + 半深）不变。
    // 手算：西完成面 = 2.7755 − 0.125(半墙厚) = 2.6505；
    // 中心 x = 2.6505 − 0.015(clearance) − 0.565/2 = 2.353；
    // 沿位 2.42 自墙段起点 (2.7755,−0.27) 向北量 → z = −0.27 + 2.42 = 2.15；宽 0.90 → z[1.70,2.60]。
    const placement = resolve(
      { type: 'mb_vanity_base_cabinet', wall: 'w_mbath_east', wall_side: 'west', rotation: 270, along: 2.42, wall_clearance: 0.015, support: { kind: 'floor' } },
    );
    closeTo(placement.x, 2.353);
    closeTo(placement.z, 2.15);
    closeTo(placement.x + 0.565 / 2, 2.6355); // 背面（完成面 2.6505 前 15mm 退让）
    closeTo(placement.x - 0.565 / 2, 2.0705);
    closeTo(placement.z - 0.90 / 2, 1.70);
    closeTo(placement.z + 0.90 / 2, 2.60);
  });
});
