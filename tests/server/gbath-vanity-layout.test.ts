// 客卫台盆柜布局（issue #98 PR-3 起；2026-12-03 台盆移东墙南段）。
// 覆盖：vanity 挂墙定位 + vanity_layout 声明驱动、断引用/负净宽诊断（页面 + DXF + verify:furniture 三处消费）、
// FixtureFactory.buildVanity 参数化几何、机器人泊位落厨房北墙地柜缺口。
// 2026-12-03：南墙东段净跨仅 0.6126m，0.69m 柜侵入东墙约 92mm；台盆/镜柜改挂 w_gbath_east 西脸，
// along=2.2825、rotation=270；2026-12-16 离墙整改进深 0.48+影缝 0.03，中心 (7.023,3.64)。旧南墙 along=1.29、rotation=180 作废。
// 期望值全部手算写死（算式见各断言旁注释），条目声明从 config/house.yaml 实读。
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { load as loadYaml } from 'js-yaml';
import * as THREE from 'three';
import {
  declaredFurnitureDims,
  furnitureFootprint,
  furnitureHostIndex,
  resolveFurniturePlacement,
  resolveVanityLayout,
  type PlacementItem,
} from '../../shared/furniture-placement.js';
import { buildFixture, buildVanity, VANITY_WALL_GAP_M } from '../../shared/render/FixtureFactory.js';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { buildProjectDxf, DXF_LAYERS } from '../../shared/dxf/project-dxf.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { doorLeaf } from '../../shared/door-swing.js';
import type { FurnishingItem, FurnishingsYaml, SceneElement, VanityLayoutDecl } from '../../shared/types.js';

// WallLike 带 thickness/line_datum（2026-11-29 阶段 1）：挂墙解算与场景墙盒都按墙声明
// 解算（shared/wall-faces.ts），无声明的墙 fail-closed 拒解；0.12 + centerline 与旧全局口径同值。
interface WallLike { x1: number; z1: number; x2: number; z2: number; thickness?: number; line_datum?: 'centerline' }

/** 手抄现行宿主墙几何（与 model-geometry.yaml 实读比对见 gbath-wall-datum.test.ts）。
 * 2026-12-03：台盆/镜柜宿主为 w_gbath_east；南墙仅保留在场景夹具中作房间边界。 */
const SOUTH_WALL: WallLike = { x1: 5.7504, z1: 4.0975, x2: 7.4005, z2: 4.0975, thickness: 0.115, line_datum: 'centerline' }; // w_gbath_south_entry（房间南界）
const EAST_WALL: WallLike = { x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' }; // w_gbath_east（台盆/镜柜宿主）
const WEST_WALL: WallLike = { x1: 5.7504, z1: 1.3575, x2: 5.7504, z2: 4.0525, thickness: 0.13, line_datum: 'centerline' }; // w_gbath_west（淋浴区毛巾架宿主）
const KITCHEN_NORTH_WALL: WallLike = { x1: 7.4005, z1: -1.315, x2: 10.9855, z2: -1.315, thickness: 0.38, line_datum: 'centerline' }; // w_kit_north（机器人泊位宿主）

function segments(walls: Record<string, WallLike>): Map<string, WallLike[]> {
  return new Map(Object.entries(walls).map(([id, wall]) => [id, [wall]]));
}

function closeTo(actual: number, expected: number, tol = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${actual} ≈ ${expected} (±${tol})`);
}

/** 实读 house.yaml 的 guest_bath 条目（深拷贝，测试可改副本来模拟配置演化）。 */
function guestBathItems(): FurnishingItem[] {
  const house = loadYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings: { guest_bath: FurnishingItem[] } };
  return JSON.parse(JSON.stringify(house.furnishings.guest_bath)) as FurnishingItem[];
}

/** 实读 house.yaml 的 kitchen 条目（机器人泊位）。 */
function kitchenItems(): FurnishingItem[] {
  const house = loadYaml(readFileSync('config/house.yaml', 'utf8')) as { furnishings: { kitchen: FurnishingItem[] } };
  return JSON.parse(JSON.stringify(house.furnishings.kitchen)) as FurnishingItem[];
}

function byId(items: FurnishingItem[], id: string): FurnishingItem {
  const item = items.find((candidate) => candidate.id === id);
  assert.ok(item, `${id} must be declared in config/house.yaml`);
  return item;
}

/** 解析并断言「无诊断 + 有摆位」。 */
function mustResolve(item: PlacementItem, hosts: ReadonlyMap<string, PlacementItem>, wallSegments: Map<string, WallLike[]>): { x: number; z: number } {
  const resolution = resolveFurniturePlacement(item, wallSegments, hosts);
  assert.equal(resolution.diagnostic, undefined, `unexpected diagnostic: ${resolution.diagnostic ?? ''}`);
  assert.ok(resolution.placement, 'placement must resolve');
  return resolution.placement;
}

const ROOM = { id: 'guest_bath', name: '客卫', x: 6.5755, z: 2.7275, width: 1.6501, depth: 2.74, height: 2.907, type: 'private' as const, boundary_count: 4 };
const GUEST_SEGMENTS = segments({ w_gbath_south_entry: SOUTH_WALL, w_gbath_east: EAST_WALL });

describe('gbath vanity layout (issue #98 PR-3)', () => {
  it('vanity 声明挂墙定位 + vanity_layout，不再写绝对 x/z', () => {
    const vanity = byId(guestBathItems(), 'gbath.vanity');
    assert.equal(vanity.type, 'vanity');
    assert.equal(vanity.x, undefined);
    assert.equal(vanity.z, undefined);
    // 2026-12-03：南墙东段净跨不足，台盆改挂东墙西脸南段。
    assert.equal(vanity.wall, 'w_gbath_east');
    assert.equal(vanity.wall_side, 'west');
    closeTo(vanity.along as number, 2.2825);
    assert.equal(vanity.rotation, 270);
    // 同一数字只留一处：目录 FURNITURE_DIMS 已不存 vanity，外框从声明取。
    assert.deepEqual(declaredFurnitureDims(vanity), { width: 0.80, depth: 0.48 });
    assert.deepEqual(furnitureFootprint(vanity), { width: 0.80, depth: 0.48 });
    // 柜背影缝两卫统一 30mm：声明 wall_clearance 必须与配方常量相等（别贴死墙面）。
    closeTo(vanity.wall_clearance as number, VANITY_WALL_GAP_M);
    const layout = resolveVanityLayout(vanity.vanity_layout);
    assert.equal(layout.ok, true);
    if (!layout.ok) return;
    closeTo(layout.layout.drawer_width, 0.30); // 抽屉区宽 = 0.80 − 0.50（剩余尺寸算出，不声明）
    // 摆位手算：z = 墙段北端 1.3575 + 沿位 2.2825 = 3.64；
    // x = 东墙西完成面 7.2930（中线 7.4005 − 半墙厚 0.1075）− 影缝 0.03 − 柜深 0.48/2 = 7.023。
    const hosts = furnitureHostIndex(guestBathItems());
    const placement = mustResolve(vanity, hosts, GUEST_SEGMENTS);
    closeTo(placement.x, 7.023);
    closeTo(placement.z, 3.64);
  });

  it('移墙后柜体跟随（墙线平移）', () => {
    const items = guestBathItems();
    const hosts = furnitureHostIndex(items);
    const before = mustResolve(byId(items, 'gbath.vanity'), hosts, GUEST_SEGMENTS);
    // 东墙东移 0.10m、南移 0.05m：沿位自新北端起算，完成面随线平移。
    const moved: WallLike = { x1: 7.5005, z1: 1.4075, x2: 7.5005, z2: 4.1475, thickness: 0.215, line_datum: 'centerline' };
    const after = mustResolve(byId(items, 'gbath.vanity'), hosts, segments({ w_gbath_south_entry: SOUTH_WALL, w_gbath_east: moved }));
    closeTo(after.x, before.x + 0.10);
    closeTo(after.z, before.z + 0.05);
  });

  it('改仓宽后抽屉宽跟随（剩余尺寸重算）', () => {
    const items = guestBathItems();
    const vanity = byId(items, 'gbath.vanity');
    // 仓区加宽 0.06m（0.50→0.56）：抽屉区 0.80−0.56 = 0.24。
    const wider = JSON.parse(JSON.stringify(vanity)) as FurnishingItem;
    (wider.vanity_layout as VanityLayoutDecl).robot_bay_width = 0.56;
    const widerLayout = resolveVanityLayout(wider.vanity_layout);
    assert.equal(widerLayout.ok, true);
    if (!widerLayout.ok) return;
    closeTo(widerLayout.layout.drawer_width, 0.24);

    // 仓区收窄 0.04m（0.50→0.46，声明净宽同步降到 0.42 以过门禁）：抽屉区 0.80−0.46 = 0.34。
    // （净宽不变时仓区最窄就只能到 0.50——内腔 0.46 是下限。）
    const narrower = JSON.parse(JSON.stringify(vanity)) as FurnishingItem;
    (narrower.vanity_layout as VanityLayoutDecl).robot_bay_width = 0.46;
    (narrower.vanity_layout as VanityLayoutDecl).robot_bay_clear_width = 0.42;
    const narrowerLayout = resolveVanityLayout(narrower.vanity_layout);
    assert.equal(narrowerLayout.ok, true);
    if (!narrowerLayout.ok) return;
    closeTo(narrowerLayout.layout.drawer_width, 0.34);
  });

  it('断引用 / 负净宽 / 缺声明 → 返回诊断而不是静默跳过', () => {
    const items = guestBathItems();
    const vanity = byId(items, 'gbath.vanity');
    const hosts = furnitureHostIndex(items);

    // ① 负净宽：仓区宽超过柜宽（剩余尺寸为负）。
    const negativeBay = JSON.parse(JSON.stringify(vanity)) as FurnishingItem;
    (negativeBay.vanity_layout as VanityLayoutDecl).robot_bay_width = 0.80;
    const negativeBayResolution = resolveFurniturePlacement(negativeBay, GUEST_SEGMENTS, hosts);
    assert.equal(negativeBayResolution.placement, null);
    assert.match(negativeBayResolution.diagnostic ?? '', /剩余尺寸为负/);

    // ② 仓门净宽超过仓区内腔。
    const fatDoor = JSON.parse(JSON.stringify(vanity)) as FurnishingItem;
    (fatDoor.vanity_layout as VanityLayoutDecl).robot_bay_clear_width = 0.60;
    const fatDoorResolution = resolveFurniturePlacement(fatDoor, GUEST_SEGMENTS, hosts);
    assert.equal(fatDoorResolution.placement, null);
    assert.match(fatDoorResolution.diagnostic ?? '', /超过仓区内腔/);

    // ③ 缺 vanity_layout 声明。
    const noLayout = JSON.parse(JSON.stringify(vanity)) as FurnishingItem;
    delete noLayout.vanity_layout;
    const noLayoutResolution = resolveFurniturePlacement(noLayout, GUEST_SEGMENTS, hosts);
    assert.equal(noLayoutResolution.placement, null);
    assert.match(noLayoutResolution.diagnostic ?? '', /缺少 vanity_layout/);

    // ④ 修复后恢复：换回合法声明即解出原位。
    const fixed = mustResolve(vanity, hosts, GUEST_SEGMENTS);
    closeTo(fixed.x, 7.023);
    closeTo(fixed.z, 3.64);
  });

  it('机器人泊位落厨房北墙地柜缺口内，不再挂台盆柜', () => {
    // 2026-11-27 干湿分离放弃：柜深 0.50→0.30m 后基站（433mm 深）放不进原机器人仓。
    // 2026-11-28 精度核对 A4：原锚墙 w_vrv_east 北段（z<0.675）无 DWG 线，改锚厨房北墙
    // w_kit_north。2026-12-03 冻结：沿位 1.0195、clearance 0.227（2026-12-16 幕墙橱柜柜排后退南移 0.10m），中心 (8.42,−0.6815)，
    // 面朝南、自南向北进站的关系不变。
    const guestItems = guestBathItems();
    assert.equal(guestItems.find((item) => item.id === 'gbath.robot_dock'), undefined, 'robot_dock must not be in guest_bath any more');
    const dock = byId(kitchenItems(), 'gbath.robot_dock');
    assert.equal(dock.type, 'robot_dock_gbath');
    assert.equal(dock.mount, undefined, 'robot_dock must not mount to the vanity any more');
    assert.equal(dock.wall, 'w_kit_north');
    assert.equal(dock.wall_side, 'south');
    closeTo(dock.along as number, 1.235); // 2026-12-19 留白150+开口480，中心x8.6355
    assert.equal(dock.rotation, 0);
    assert.equal(dock.wall_clearance, 0.227);
    // 摆位手算：x = 墙段西端 7.4005 + 沿位 1.0195 = 8.42；
    // z = 墙南完成面（中线 −1.315 + 半墙厚 0.19）−1.125 + wall_clearance 0.227 + 基站深 0.433/2 = −0.6815。
    const hosts = furnitureHostIndex([...guestItems, ...kitchenItems()]);
    const placement = mustResolve(dock, hosts, segments({ w_kit_north: KITCHEN_NORTH_WALL }));
    closeTo(placement.x, 8.6355);
    closeTo(placement.z, -0.6815);
  });

  it('resolveVanityLayout 派生抽屉区宽并拒绝非正数', () => {
    const ok = resolveVanityLayout({ width: 0.69, depth: 0.48, height: 0.75, robot_bay_width: 0.5, robot_bay_clear_width: 0.46, panel_thickness: 0.02 });
    assert.equal(ok.ok, true);
    if (!ok.ok) return;
    closeTo(ok.layout.drawer_width, 0.19);
    assert.equal(resolveVanityLayout(undefined).ok, false);
    const zero = resolveVanityLayout({ width: 0.69, depth: 0.48, height: 0.75, robot_bay_width: 0.5, robot_bay_clear_width: 0.46, panel_thickness: 0 });
    assert.equal(zero.ok, false);
    if (zero.ok) return;
    assert.match(zero.diagnostic, /panel_thickness 必须为正数/);
    // 2026-12-16 离墙整改：0.30 进深占位（盆挤贴墙）解算直接拒绝，下限 0.48。
    const shallow = resolveVanityLayout({ width: 0.80, depth: 0.30, height: 0.75, robot_bay_width: 0.5, robot_bay_clear_width: 0.46, panel_thickness: 0.02 });
    assert.equal(shallow.ok, false);
    if (shallow.ok) return;
    assert.match(shallow.diagnostic, /进深下限 0\.48/);
  });

  it('SceneBuilder：诊断进 report.placementDiagnostics，坏件不进场景；修好即恢复', () => {
    const items = guestBathItems();
    const southWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_south_entry', x1: SOUTH_WALL.x1, z1: SOUTH_WALL.z1, x2: SOUTH_WALL.x2, z2: SOUTH_WALL.z2, thickness: SOUTH_WALL.thickness, line_datum: SOUTH_WALL.line_datum };
    const eastWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_east', x1: EAST_WALL.x1, z1: EAST_WALL.z1, x2: EAST_WALL.x2, z2: EAST_WALL.z2, thickness: EAST_WALL.thickness, line_datum: EAST_WALL.line_datum };
    const westWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_west', x1: WEST_WALL.x1, z1: WEST_WALL.z1, x2: WEST_WALL.x2, z2: WEST_WALL.z2, thickness: WEST_WALL.thickness, line_datum: WEST_WALL.line_datum };
    const build = (furnishings: FurnishingItem[]) => buildScene({
      rooms: [ROOM],
      walls: [
        { id: 'w_gbath_south_entry', ...SOUTH_WALL, height: 2.907 },
        { id: 'w_gbath_east', ...EAST_WALL, height: 2.907 },
        { id: 'w_gbath_west', ...WEST_WALL, height: 2.907 },
      ],
      elements: [southWall, eastWall, westWall],
      furnishings: { guest_bath: furnishings },
    });

    const healthy = build(items);
    assert.deepEqual(healthy.report.placementDiagnostics, []);
    const healthyVanity = healthy.index.furnitureMeshes.find((group) => group.userData.objectId === 'gbath.vanity');
    const healthyMirror = healthy.index.furnitureMeshes.find((group) => group.userData.objectId === 'gbath.mirror_cabinet');
    const healthyTowel = healthy.index.furnitureMeshes.find((group) => group.userData.objectId === 'gbath.towel_set');
    const healthyToilet = healthy.index.furnitureMeshes.find((group) => group.userData.objectId === 'gbath.toilet');
    assert.ok(healthyVanity && healthyMirror && healthyTowel && healthyToilet, 'vanity、mirror、towel 与 toilet 都必须进场景');
    assert.deepEqual(declaredFurnitureDims(byId(items, 'gbath.towel_set')), { width: 0.45, depth: 0.06 });
    closeTo(healthyVanity!.position.x, 7.023);
    closeTo(healthyVanity!.position.z, 3.64);
    closeTo(healthyMirror!.position.x, 7.223);
    closeTo(healthyMirror!.position.z, 3.345); // 镜柜 2026-12-07 北扩到马桶上方
    assert.equal(byId(items, 'gbath.mirror_cabinet').width, 1.39, '镜柜关键宽度必须钉住，不能回退到默认 0.66');
    healthyMirror!.updateMatrixWorld(true);
    const mirrorBox = new THREE.Box3().setFromObject(healthyMirror!);
    closeTo(mirrorBox.min.z, healthyMirror!.position.z - 1.39 / 2, 1e-6);
    closeTo(mirrorBox.max.z, healthyMirror!.position.z + 1.39 / 2, 1e-6);
    closeTo(mirrorBox.max.z - mirrorBox.min.z, 1.39, 1e-6);
    // 2026-12-07 毛巾架落干区西墙：沿位 1.5925，rotation=90；配方宽0.45沿墙、深0.06凸出。
    // x = 5.7504 + 0.065 + 0.04 + 0.06/2 = 5.8854；z = 1.3575 + 1.5925 = 2.95。
    closeTo(healthyTowel!.position.x, 5.8854);
    closeTo(healthyTowel!.position.z, 2.95);
    closeTo(healthyTowel!.rotation.y, Math.PI / 2);
    healthyTowel!.updateMatrixWorld(true);
    const towelBox = new THREE.Box3().setFromObject(healthyTowel!);
    // 真实 mesh 包络与声明尺寸一致：x[5.8554,5.9154]、z[2.725,3.175]。
    closeTo(towelBox.min.x, 5.8554, 1e-6);
    closeTo(towelBox.max.x, 5.9154, 1e-6);
    closeTo(towelBox.min.z, 2.725, 1e-6);
    closeTo(towelBox.max.z, 3.175, 1e-6);
    closeTo(towelBox.min.x - 5.8154, 0.04, 1e-6); // 背面净距 = wall_clearance
    // 门尖按成品门宽 door_leaf_width=0.8 解算，不能拿洞口宽 0.865 冒充门扇。
    const layout = resolveLayout(loadYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as any);
    const doorWall = layout.walls.find((wall) => wall.id === 'w_gbath_south_entry');
    assert.ok(doorWall);
    const doorOpening = doorWall.openings?.find((opening) => opening.id === 'd_gbath');
    assert.ok(doorOpening);
    const leaf = doorLeaf(doorWall, doorOpening, layout.rooms);
    assert.ok(leaf);
    const leafWidth = doorOpening.door_leaf_width ?? doorOpening.width;
    closeTo(leafWidth, 0.8, 1e-6);
    const doorTipZ = leaf.hinge.z + leaf.dir.z * leafWidth;
    closeTo(doorTipZ, 3.2975, 1e-6);
    closeTo(doorTipZ - towelBox.max.z, 0.1225, 1e-6); // 成品门扇全开尖端→架南缘
    healthyToilet!.updateMatrixWorld(true);
    const toiletBox = new THREE.Box3().setFromObject(healthyToilet!);
    // 无水箱一体机（惠达1021）进深0.68、中心x6.90：西缘=6.90-0.68/2=6.56。
    closeTo(toiletBox.min.x, 6.56, 1e-6);
    closeTo(toiletBox.min.x - towelBox.max.x, 0.6446, 1e-6); // 真实马桶 mesh 西缘→毛巾架东缘
    // 机器人泊位已移出客卫，不在客卫场景里。
    assert.ok(!healthy.index.furnitureMeshes.some((group) => group.userData.objectId === 'gbath.robot_dock'));

    // 负净宽：vanity 自身诊断，不进场景；镜柜与毛巾架仍在。
    const negative = JSON.parse(JSON.stringify(items)) as FurnishingItem[];
    (negative.find((item) => item.id === 'gbath.vanity')!.vanity_layout as VanityLayoutDecl).robot_bay_width = 0.80;
    const negativeResult = build(negative);
    assert.equal(negativeResult.report.placementDiagnostics.length, 1);
    assert.match(negativeResult.report.placementDiagnostics[0], /剩余尺寸为负/);
    assert.ok(!negativeResult.index.furnitureMeshes.some((group) => group.userData.objectId === 'gbath.vanity'));
    assert.ok(negativeResult.index.furnitureMeshes.some((group) => group.userData.objectId === 'gbath.mirror_cabinet'));
    assert.ok(negativeResult.index.furnitureMeshes.some((group) => group.userData.objectId === 'gbath.towel_set'));
  });

  it('DXF 导出：摆位诊断即失败（errors 非空），健康配置导出柜体外框', () => {
    const items = guestBathItems();
    const southWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_south_entry', x1: SOUTH_WALL.x1, z1: SOUTH_WALL.z1, x2: SOUTH_WALL.x2, z2: SOUTH_WALL.z2, thickness: SOUTH_WALL.thickness, line_datum: SOUTH_WALL.line_datum };
    const eastWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_east', x1: EAST_WALL.x1, z1: EAST_WALL.z1, x2: EAST_WALL.x2, z2: EAST_WALL.z2, thickness: EAST_WALL.thickness, line_datum: EAST_WALL.line_datum };
    const westWall: Extract<SceneElement, { type: 'wall' }> = { type: 'wall', id: 'w_gbath_west', x1: WEST_WALL.x1, z1: WEST_WALL.z1, x2: WEST_WALL.x2, z2: WEST_WALL.z2, thickness: WEST_WALL.thickness, line_datum: WEST_WALL.line_datum };
    const dxfInput = (furnishings: FurnishingItem[]) => ({
      house: { rooms: [ROOM], furnishings: { guest_bath: furnishings } as FurnishingsYaml, electrical: [], ceilingZones: [], sceneElements: [southWall, eastWall, westWall] },
    });

    const healthy = buildProjectDxf(dxfInput(items));
    assert.deepEqual(healthy.errors, []);
    const furnLines = healthy.dxf.split('\n');
    assert.ok(furnLines.some((line) => line.trim() === DXF_LAYERS.FURN[0]), 'A-FURN 图层必须有家具几何');
    // 家具中心文字坐标（DXF y = −z×1000，fmt 4 位小数）：柜体 (7023.0000, −3640.0000)。
    // 组码序列：10=x、20=y（DXF y = −z×1000），fmt 4 位小数。
    assert.ok(healthy.dxf.includes('10\n7023.0000\n20\n-3640.0000'), '柜体中心文字坐标');
    // 机器人泊位已移出客卫，不在客卫 DXF 里（2026-12-03 冻结后宿主是 w_kit_north，中心 (8.42,−0.6815)）。
    assert.ok(!healthy.dxf.includes('10\n7680.5000\n20\n685.0000'), '基站中心不得出现在客卫 DXF');

    const broken = JSON.parse(JSON.stringify(items)) as FurnishingItem[];
    (broken.find((item) => item.id === 'gbath.vanity')!.vanity_layout as VanityLayoutDecl).robot_bay_width = 0.80;
    const brokenResult = buildProjectDxf(dxfInput(broken));
    assert.equal(brokenResult.errors.length, 1);
    assert.match(brokenResult.errors[0], /剩余尺寸为负/);
  });

  it('FixtureFactory：buildVanity 由声明参数生成 18 个零件，写死 recipe 已删', () => {
    // 不再有 FIXTURE_RECIPES 里的 vanity 配方：走通用路径会拿到 null（立刻显形）。
    assert.equal(buildFixture('vanity'), null);
    const vanity = byId(guestBathItems(), 'gbath.vanity');
    const layout = resolveVanityLayout(vanity.vanity_layout);
    assert.equal(layout.ok, true);
    if (!layout.ok) return;
    const group = buildVanity(layout.layout);
    const parts = group.children.map((child) => child.userData.part as string).sort();
    assert.deepEqual(parts, [
      'basin',
      'countertop',
      'countertop-rear-gap-flashing',
      'countertop-rear-upstand',
      'faucet',
      'faucet-nozzle',
      'faucet-spout-arm',
      'vanity-bay-drawer-divider',
      'vanity-bay-north-end-panel',
      'vanity-drawer-carcass',
      'vanity-drawer-front-lower',
      'vanity-drawer-front-lower-handle',
      'vanity-drawer-front-upper',
      'vanity-drawer-front-upper-handle',
      'vanity-drawer-seam-shadow',
      'vanity-drawer-south-end-panel',
      'vanity-robot-bay-door',
      'vanity-robot-bay-door-handle',
    ]);

    const partBox = (part: string): THREE.Box3 => {
      const child = group.children.find((candidate) => candidate.userData.part === part);
      assert.ok(child, `${part} must exist`);
      child.updateWorldMatrix(true, false);
      return new THREE.Box3().setFromObject(child);
    };
    // 外包络：宽 0.80（local x ±0.40）；2026-12-16 离墙整改后 min.z 由影缝盖板/龙头饰盖
    // 贴墙面决定（柜背 −0.24 − 影缝 0.03 = −0.27），max.z 由三只把手前沿 0.26 决定
    // （柜面 0.24 + 板厚 0.02）；max.y 由龙头饰盖顶 1.03 决定（出水嘴 1.00 + 半饰盖 0.03）。
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    // Box3 由矩阵实测得出，容差取 1e-6（消浮点/矩阵合成噪声）。
    closeTo(box.max.x, 0.40, 1e-6);
    closeTo(box.min.x, -0.40, 1e-6);
    closeTo(box.min.z, -0.27, 1e-6);
    closeTo(box.max.z, 0.26, 1e-6);
    closeTo(box.max.y, 1.03, 1e-6);
    // 柜体（carcass/台面）外深仍是声明的 0.48：local z ±0.24；台面宽 = 声明柜宽 0.80。
    const countertop = partBox('countertop');
    closeTo(countertop.max.z, 0.24, 1e-6);
    closeTo(countertop.min.z, -0.24, 1e-6);
    closeTo(countertop.max.x - countertop.min.x, 0.80, 1e-6);
    // 盆：0.46×0.34，盆心 local z=+0.02（距墙完成面 0.03+0.24+0.02=0.29），
    // 盆后沿离台面后沿 0.09 放物带、盆前沿离台面前沿 0.05，不再入墙。
    const basin = partBox('basin');
    closeTo(basin.max.x - basin.min.x, 0.46, 1e-6);
    closeTo(basin.max.z - basin.min.z, 0.34, 1e-6);
    closeTo((basin.min.z + basin.max.z) / 2, 0.02, 1e-6);
    closeTo(basin.min.z - countertop.min.z, 0.09, 1e-6);
    closeTo(countertop.max.z - basin.max.z, 0.05, 1e-6);
    // 龙头落点 = 盆心偏后 1/3：nozzle 中心 z = 0.02 − 0.34/6，距墙完成面约 0.233。
    const nozzle = partBox('faucet-nozzle');
    closeTo((nozzle.min.z + nozzle.max.z) / 2, 0.02 - 0.34 / 6, 1e-6);
    // 影缝盖板恰好封住柜背到墙面 30mm 缝口。
    const flashing = partBox('countertop-rear-gap-flashing');
    closeTo(flashing.min.z, -0.27, 1e-6);
    closeTo(flashing.max.z, -0.24, 1e-6);
    // 仓门按仓净宽 0.46 生成，落在仓区内腔 [xMin+0.02, xMin+0.48]。
    const door = partBox('vanity-robot-bay-door');
    closeTo(door.max.x - door.min.x, 0.46, 1e-6);
    closeTo(door.min.x, -0.38, 1e-6);
    closeTo(door.max.x, 0.08, 1e-6);
    closeTo(door.min.y, 0.15, 1e-6); // 底缝 0.15m 供机器人进出
    closeTo(door.max.y, 0.75, 1e-6); // 通高到盆底
    // 抽屉 carcass 收在南端板内侧：2026-12-07 柜宽 0.80 后宽 0.30−0.02 = 0.28，x[0.10,0.38]。
    const carcass = partBox('vanity-drawer-carcass');
    closeTo(carcass.max.x - carcass.min.x, 0.28, 1e-6);
    closeTo(carcass.min.x, 0.10, 1e-6);
    closeTo(carcass.max.x, 0.38, 1e-6);
    closeTo(carcass.min.y, 0.03, 1e-6); // 通顶双抽落地槛

    // 改仓宽即改几何：仓区 0.56 → 仓门/内腔 0.52、抽屉 carcass 0.13 且整体南移。
    const widerLayout = resolveVanityLayout({ ...(vanity.vanity_layout as VanityLayoutDecl), robot_bay_width: 0.56 });
    assert.equal(widerLayout.ok, true);
    if (!widerLayout.ok) return;
    const wider = buildVanity(widerLayout.layout);
    const widerDoor = new THREE.Box3().setFromObject(wider.children.find((child) => child.userData.part === 'vanity-robot-bay-door')!);
    closeTo(widerDoor.max.x - widerDoor.min.x, 0.52, 1e-6);
    const widerCarcass = new THREE.Box3().setFromObject(wider.children.find((child) => child.userData.part === 'vanity-drawer-carcass')!);
    closeTo(widerCarcass.max.x - widerCarcass.min.x, 0.22, 1e-6); // 0.24 − 0.02
    closeTo(widerCarcass.min.x, 0.16, 1e-6);
    closeTo(widerCarcass.max.x, 0.38, 1e-6); // 南端仍贴南端板内侧
  });
});
