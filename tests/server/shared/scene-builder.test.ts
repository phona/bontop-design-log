import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { buildFixture, buildFurnishingModel, buildKitchenSink, getNorthWallWardrobe950DoorAabb, getRecipeTypes, setNorthWallWardrobe950DoorState, setPartitionWardrobeDoorState } from '../../../shared/render/FixtureFactory.js';
import { buildScene, FLOOR_Y, refreshMultiPanelSlidingDoorGroup } from '../../../shared/render/SceneBuilder.js';
import { buildCliHouseScene } from '../../../scripts/render/cli-house-scene.js';
import { FURNITURE_DIMS, getPartitionWardrobeDoorAabbs } from '../../../shared/types.js';
import type { FurnishingItem, FurnishingsYaml, HvacDiagram, LightingRenderConfig, RenderLightingFixture, SceneElement, VertexLayoutYaml } from '../../../shared/types.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import { readFileSync as readTextFile } from 'node:fs';
import { load } from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { parseOverlay, parseOverlayFiles, mergeSceneElements } from '../../../server/overlay-merge.js';
import { collectPenetrationObjects } from '../../../shared/penetration/scene.js';

test('FixtureFactory exposes R5 wardrobe, bedside cabinets, and connection storage parts with material roles', () => {
  for (const type of ['master_partition_wardrobe_1600', 'master_bedside_cabinet_350_north', 'master_bedside_cabinet_350_south', 'master_dressing_connection_storage']) {
    const fixture = buildFixture(type);
    assert.ok(fixture, type);
    fixture.updateMatrixWorld(true);
    const parts: THREE.Object3D[] = [];
    fixture.traverse((object) => { if (object.userData.part) parts.push(object); });
    assert.ok(parts.length > 0, type);
    assert.ok(parts.every((part) => part.userData.materialRole), `${type} material roles`);
    assert.ok(parts.every((part) => part.userData.part), `${type} part metadata`);
    const bounds = new THREE.Box3().setFromObject(fixture);
    assert.ok(bounds.max.y > bounds.min.y && bounds.max.x > bounds.min.x && bounds.max.z > bounds.min.z, `${type} must have real mesh AABB`);
  }
  const wardrobe = buildFixture('master_partition_wardrobe_1600');
  assert.ok(wardrobe);
  const wardrobeParts: string[] = [];
  wardrobe.traverse((object) => { if (object.userData.part) wardrobeParts.push(String(object.userData.part)); });
  assert.equal(wardrobeParts.filter((part) => /^partition-door-\d+$/.test(part)).length, 4);
  assert.equal(wardrobeParts.filter((part) => part.startsWith('partition-hinge-')).length, 4);
  const partZ = new Map<string, number>();
  wardrobe.traverse((object) => { if (object.userData.part) partZ.set(String(object.userData.part), object.position.z); });
  assert.ok((partZ.get('furniture-back-panel') ?? 0) < 0, 'back panel must stay on the north/-z side');
  const doorParts = new Set(['partition-door-', 'partition-door-seam-', 'partition-handle-', 'partition-hinge-']);
  wardrobe.updateMatrixWorld(true);
  wardrobe.traverse((object) => {
    const part = String(object.userData.part ?? '');
    if (![...doorParts].some((prefix) => part.startsWith(prefix))) return;
    const box = new THREE.Box3().setFromObject(object);
    assert.ok(box.min.z >= 0.27, `${part} world geometry must stay on the south/+z face`);
  });
  const doorRoots: THREE.Object3D[] = [];
  wardrobe.traverse((object) => { if (object.userData.materialRole === 'door_root') doorRoots.push(object); });
  assert.equal(doorRoots.length, 4);
  assert.deepEqual(doorRoots.map((root) => root.userData.state), ['closed', 'closed', 'closed', 'closed']);
  assert.deepEqual(doorRoots.map((root) => root.userData.openLimitDeg), [95, 95, 95, 95]);
});

test('wardrobe_180 honors inline width in runtime geometry', () => {
  const model = buildFurnishingModel({
    type: 'wardrobe_180',
    id: 'bnw.wardrobe_180',
    room: 'bedroom_nw',
    width: 1.4,
    depth: 0.6,
    support: { kind: 'floor' },
  } as FurnishingItem);
  assert.ok(model);
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  assert.ok(Math.abs((bounds.max.x - bounds.min.x) - 1.4) < 1e-6, `runtime width must follow inline 1.4m, got ${bounds.max.x - bounds.min.x}`);
});

test('R5 partition wardrobe door AABBs keep the south-face/+z opening contract', () => {
  const closed = getPartitionWardrobeDoorAabbs('closed');
  const open = getPartitionWardrobeDoorAabbs('open');
  assert.equal(closed.length, 4);
  assert.equal(open.length, 4);
  for (const [index, door] of open.entries()) {
    assert.ok(door.minZ > closed[index].maxZ, `door ${index + 1} opens toward +z`);
    assert.ok(door.minX >= closed[index].minX - 1e-9 && door.maxX <= closed[index].maxX + 1e-9, `door ${index + 1} does not expand west/east`);
  }
});

test('R5 partition wardrobe recipe remains available for legacy data', () => {
  const wardrobe = buildFixture('master_partition_wardrobe_1600');
  assert.ok(wardrobe);
  const roots: THREE.Object3D[] = [];
  wardrobe.traverse((object) => { if (object.userData.materialRole === 'door_root') roots.push(object); });
  assert.equal(roots.length, 4);
  wardrobe.updateMatrixWorld(true);
  const closedWardrobeBox = new THREE.Box3().setFromObject(wardrobe);
  const closedBoxes = roots.map((root) => new THREE.Box3().setFromObject(root));

  for (const [index, root] of roots.entries()) {
    setPartitionWardrobeDoorState(root, 'open');
    wardrobe.updateMatrixWorld(true);
    const openBox = new THREE.Box3().setFromObject(root);
    const closedBox = closedBoxes[index];
    assert.notDeepEqual(openBox.min.toArray(), closedBox.min.toArray(), `door ${index + 1} open AABB must change`);
    assert.ok(openBox.max.z > closedBox.max.z, `door ${index + 1} must open toward south/+z`);
    assert.ok(Math.abs(root.rotation.y) > THREE.MathUtils.degToRad(90), `door ${index + 1} must rotate root`);
    assert.equal(root.userData.state, 'open');
    assert.equal(root.userData.rotationDeg, index % 2 === 0 ? -95 : 95);
    setPartitionWardrobeDoorState(root, 'closed');
  }

  setPartitionWardrobeDoorState(wardrobe, 'open', 0);
  setPartitionWardrobeDoorState(wardrobe, 'open', 1);
  wardrobe.updateMatrixWorld(true);
  assert.deepEqual(roots.map((root) => root.userData.state), ['open', 'open', 'closed', 'closed']);
  const adjacentOpenBox = new THREE.Box3().setFromObject(wardrobe);
  assert.ok(adjacentOpenBox.max.z > closedWardrobeBox.max.z, 'adjacent open doors must extend south of the closed cabinet');
  assert.ok(adjacentOpenBox.min.x >= closedWardrobeBox.min.x - 1e-6 && adjacentOpenBox.max.x <= closedWardrobeBox.max.x + 1e-6, 'adjacent open doors must stay inside the closed cabinet x envelope');

  setPartitionWardrobeDoorState(wardrobe, 'open');
  wardrobe.updateMatrixWorld(true);
  assert.deepEqual(roots.map((root) => root.userData.state), ['open', 'open', 'open', 'open']);
  const allOpenBox = new THREE.Box3().setFromObject(wardrobe);
  assert.ok(allOpenBox.max.z > adjacentOpenBox.max.z - 1e-6);
  assert.ok(allOpenBox.min.x >= closedWardrobeBox.min.x - 1e-6 && allOpenBox.max.x <= closedWardrobeBox.max.x + 1e-6, 'all open doors must stay inside the closed cabinet x envelope');
});

test('bedside centers stay fixed while real mesh height is consistent', () => {
  // （#98 Tier 2）床头柜中心改走共享解算：北柜锚床、南柜（三斗柜）锚 w_mb_east 墙，
  // 均无声明 z，直读 raw YAML 会得 undefined；钉解算中心而非声明形式。
  // 2026-12-12：mb.bedside_cabinet_south（中心 8.555）退场，改由三斗柜 mb.dressing_cabinet
  // （沿 w_mb_east、along 3.10 ⇒ 中心 z=8.33）当南床头柜；北柜随床北移到 5.895。
  // 沿革：首落盘（616699ca）along 3.39 / 中心 8.62，柜北缘与床边梁互压 10mm；验收先南移 0.06m
  // 到 8.68；同日业主裁定梳妆台坐东朝西、床北移 0.35（床 7.40→7.05），三斗柜随柜轴北移到 8.33。
  const house = load(readTextFile('config/house.yaml', 'utf8')) as { furnishings: FurnishingsYaml };
  const hosts = buildPlacementIndexes({
    geometry: { walls: resolveLayout(load(readTextFile('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml).walls },
    furnishings: house.furnishings,
  }).mountHosts;
  assert.equal(hosts.get('mb.bed_180')?.z, 6.95); // 2026-12-19 晚床换回2m北扩床心7.05→6.95（下午1.8定版作废）
  assert.ok(Math.abs((hosts.get('mb.bedside_cabinet_north')?.z ?? NaN) - 5.72) < 1e-9); // 随床换回2m北移
  assert.ok(Math.abs((hosts.get('mb.dressing_cabinet')?.z ?? NaN) - 8.33) < 1e-9);
  assert.equal(hosts.get('mb.bedside_cabinet_south'), undefined, 'old south 350mm bedside cabinet retired');
  // 2026-12-18 儿童房/客房小床头柜：客房300宽贴东墙床南中心z7.62柜顶0.50；儿童房同日晚业主改另一侧，
  // 南侧墙挂250宽中心z3.16、底0.36顶0.66（避南双联h0.3插座，床北移0.045腾南通道0.375）。
  assert.ok(Math.abs((hosts.get('bnw.bedside_cabinet')?.z ?? NaN) - 3.16) < 1e-9);
  const wallFixture = buildFixture('bedside_cabinet_wall_250'); assert.ok(wallFixture);
  wallFixture.updateMatrixWorld(true);
  const wallBox = new THREE.Box3().setFromObject(wallFixture);
  assert.ok(Math.abs(wallBox.min.y - 0.36) < 1e-6 && Math.abs(wallBox.max.y - 0.66) < 1e-6, `wall bedside y[${wallBox.min.y},${wallBox.max.y}]`);
  assert.ok(Math.abs((hosts.get('bese.bedside_cabinet')?.z ?? NaN) - 7.82) < 1e-9);
  // 2026-12-18晚客房北侧加同型墙挂柜双侧对称：中心z5.42（距床北缘5.62留50mm），衣柜最东扇限开约54°东仓低频。
  assert.ok(Math.abs((hosts.get('bese.bedside_cabinet_north')?.z ?? NaN) - 5.52) < 1e-9);
  // 2026-12-18 23:02客房改落地款当期做（老人用）：400×400×500（23:09床南移0.15加宽）、实心内退踢脚、明拉手，背板上延取消。
  const guestFloor = buildFixture('bedside_cabinet_floor_400'); assert.ok(guestFloor);
  guestFloor.updateMatrixWorld(true);
  const guestFloorBox = new THREE.Box3().setFromObject(guestFloor);
  assert.ok(Math.abs(guestFloorBox.min.y - 0) < 1e-6 && Math.abs(guestFloorBox.max.y - 0.50) < 1e-6, `guest floor bedside y[${guestFloorBox.min.y},${guestFloorBox.max.y}]`);
  for (const type of ['bedside_cabinet_small_250', 'bedside_cabinet_small_300']) {
    const f = buildFixture(type); assert.ok(f, type); f.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(f);
    assert.ok(Math.abs(b.max.y - 0.505) < 1e-6, `${type} maxY=${b.max.y}`);
  }
  const northFixture = buildFixture('master_bedside_cabinet_350_north');
  assert.ok(northFixture);
  northFixture.updateMatrixWorld(true);
  const northBox = new THREE.Box3().setFromObject(northFixture);
  assert.ok(northBox.max.y >= 0.495 && northBox.max.y <= 0.506, `north 350 maxY=${northBox.max.y}`);
  // 定制床头柜（2026-12-13 定稿）：柜体 0–0.480 + 顶板 0.480–0.500，靠墙背板删除（不再托台面），
  // rotation 270 后世界 footprint x[3.7604,4.1604] z[8.03,8.63]（平面 AABB 不变）；墙锚/床距断言读解算值。
  const southFixture = buildFixture('master_dressing_cabinet_600');
  assert.ok(southFixture);
  southFixture.updateMatrixWorld(true);
  const southBox = new THREE.Box3().setFromObject(southFixture);
  // 2026-12-13 定稿：柜顶 0.500 露出（旧 0.675、0.705 承托口径作废；台面改 750 北挑 + Ø70 圆柱承托）。
  assert.ok(Math.abs(southBox.max.y - 0.500) < 1e-6, `south dressing cabinet maxY=${southBox.max.y}（柜体 0.500，柜顶露出）`);
  // 床模型装饰边梁宽 1.86（声明 1.80）：rotation 270 后局部 x 轴落到世界 z，
  // runtime 南北缘 = 解算床心 z ∓ 半宽（床 2026-12-12 北移到 7.05，坐标从 hosts 读、不写死）。
  // 南北床头柜到床边梁的实体净空都用实际模型算（首落盘把这里写成了 `8.32 > 8.30` 的字面量比较，
  // 不读仓库任何数据、恒成立——验收换成真断言）。
  const bedFixture = buildFixture('bed_200'); // 2026-12-19 晚换回2m床边梁2.06
  assert.ok(bedFixture);
  bedFixture.updateMatrixWorld(true);
  const bedBox = new THREE.Box3().setFromObject(bedFixture);
  const bedRailHalfZ = (bedBox.max.x - bedBox.min.x) / 2;
  const bedCenterZ = hosts.get('mb.bed_180')?.z ?? NaN;
  const bedRuntimeMinZ = bedCenterZ - bedRailHalfZ;
  const bedRuntimeMaxZ = bedCenterZ + bedRailHalfZ;
  const southMinZ = (hosts.get('mb.dressing_cabinet')?.z ?? NaN) - (southBox.max.x - southBox.min.x) / 2;
  const northMaxZ = (hosts.get('mb.bedside_cabinet_north')?.z ?? NaN) + (northBox.max.z - northBox.min.z) / 2;
  assert.ok(bedRuntimeMinZ - northMaxZ >= 0.035 - 1e-9,
    `north bedside must stand >=0.035m off the bed rail (runtime ${(bedRuntimeMinZ - northMaxZ).toFixed(3)})`);
  assert.ok(southMinZ - bedRuntimeMaxZ >= 0.035 - 1e-9,
    `south bedside must stand >=0.035m off the bed rail (runtime ${(southMinZ - bedRuntimeMaxZ).toFixed(3)})`);
  // 2026-12-18 2m床北扩后南北净空不再对称（北0.04/南0.05），只守>=0.035下限，不再断言对称。
});

test('FixtureFactory keeps R6 bedside and legacy connection-storage runtime AABBs inside declared dimensions', () => {
  for (const type of ['master_bedside_cabinet_350_north', 'master_bedside_cabinet_350_south', 'master_dressing_connection_storage']) {
    const fixture = buildFixture(type);
    assert.ok(fixture, type);
    fixture.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(fixture);
    const expected = type === 'master_dressing_connection_storage'
      ? { width: 0.70, depth: 0.40 }
      : { width: 0.38, depth: 0.35 };
    assert.ok(Math.abs(bounds.max.x - bounds.min.x - expected.width) < 1e-6, `${type} runtime width`);
    if (type === 'master_dressing_connection_storage') assert.ok(Math.abs(bounds.max.z - bounds.min.z - expected.depth) < 1e-6, `${type} runtime depth`);
    else assert.ok(bounds.max.z - bounds.min.z <= expected.depth + 0.02, `${type} runtime depth`);
    assert.ok(bounds.min.z >= -expected.depth / 2 - 1e-6, `${type} runtime minZ stays within declared envelope`);
    assert.ok(bounds.max.z <= expected.depth / 2 + 1e-6, `${type} runtime maxZ stays within declared envelope`);
  }
});

test('FixtureFactory builds the R6 north wardrobe, dressing table, stool, and washbasin-only cabinet to frozen dimensions', () => {
  const table = buildFixture('master_dressing_table');
  const stool = buildFixture('dressing_stool');
  const washbasin = buildFixture('mb_washbasin_cabinet');
  assert.ok(table);
  assert.ok(stool);
  assert.ok(washbasin);

  table.updateMatrixWorld(true);
  stool.updateMatrixWorld(true);
  washbasin.updateMatrixWorld(true);
  const tableBox = new THREE.Box3().setFromObject(table);
  const stoolBox = new THREE.Box3().setFromObject(stool);
  const washbasinBox = new THREE.Box3().setFromObject(washbasin);
  // 2026-12-13 定稿口径 750W×400D×750H 台面（北挑 150 + Ø70 圆柱承托 + 南两腿）：以桌面板件包络为准
  // （圆柱渲染半径外扩整体 bbox，不作冻结口径）；旧 1200×400 四腿桌与 900×450 拉伸模型作废。
  let tableTop: THREE.Object3D | undefined;
  table.traverse((object) => { if (object.userData.part === 'rounded-top') tableTop = object; });
  assert.ok(tableTop, 'missing rounded-top part');
  const tableTopBox = new THREE.Box3().setFromObject(tableTop);
  assert.ok(Math.abs((tableTopBox.max.x - tableTopBox.min.x) - 0.75) < 1e-6);
  assert.ok(Math.abs((tableTopBox.max.z - tableTopBox.min.z) - 0.40) < 1e-6);
  assert.ok(Math.abs(tableTopBox.max.y - 0.75) < 1e-6, 'tabletop stays at the frozen 0.75m height');
  // 台面 LED 圆镜 Ø0.45（半径 0.225、圆心 y=1.055）；镜后 LED 灯环 Ø0.474 略大，整体最高 1.055+0.237=1.292
  // （首版只有镜片、最高 1.28，灯环只写在注释里；旧独立方镜 1.31 作废）
  assert.ok(Math.abs(tableBox.max.y - 1.292) < 1e-6, 'LED round mirror sits above the 0.75m table');
  // 整体 footprint 不超声明 0.75×0.40（圆柱/桌腿外沿收回声明包络内）
  assert.ok(Math.abs((tableBox.max.x - tableBox.min.x) - 0.75) < 1e-6, 'table runtime width must equal the declared 0.75');
  assert.ok(Math.abs((tableBox.max.z - tableBox.min.z) - 0.40) < 1e-6, 'table runtime depth must equal the declared 0.40');
  // 镜片必须落在镜座上、镜座必须落在台面上（首版镜底 y=0.83、座顶 0.7775，镜子悬空 5cm——验收修正）
  const partBox = (part: string): THREE.Box3 => {
    let found: THREE.Object3D | undefined;
    table.traverse((object) => { if (object.userData.part === part) found = object; });
    assert.ok(found, `missing ${part}`);
    return new THREE.Box3().setFromObject(found!);
  };
  const mirrorBox = partBox('led-round-mirror');
  const standBox = partBox('mirror-stand');
  assert.ok(standBox.max.y >= mirrorBox.min.y - 1e-9 && standBox.max.y <= mirrorBox.min.y + 0.02,
    `mirror must rest on its stand (mirror bottom ${mirrorBox.min.y}, stand top ${standBox.max.y})`);
  assert.ok(Math.abs(standBox.min.y - 0.75) < 1e-9, 'mirror stand must sit on the tabletop');
  const haloBox = partBox('led-halo');
  assert.ok(haloBox.max.x - haloBox.min.x > mirrorBox.max.x - mirrorBox.min.x, 'LED halo must show as a ring around the mirror');
  assert.ok(haloBox.max.z <= mirrorBox.min.z + 1e-9 && haloBox.max.z >= mirrorBox.min.z - 1e-6, 'LED halo must sit flush behind the mirror');
  assert.ok(Math.abs((stoolBox.max.x - stoolBox.min.x) - 0.42) < 1e-6);
  assert.ok(Math.abs((stoolBox.max.z - stoolBox.min.z) - 0.40) < 1e-6);
  assert.ok(Math.abs(stoolBox.max.y - 0.45) < 1e-6);
  // 2026-12-04 迭代 mbath-vanity-extend-south：浴室柜加长 1.05→1.50m（FURNITURE_DIMS + 配方实建，
  // 盆/龙头装配点偏北 0.35m，不靠行内 scale 拉伸）；旧 1.05 冻结值作废。
  assert.ok(Math.abs((washbasinBox.max.x - washbasinBox.min.x) - 1.50) < 1e-6);
  // 2026-12-18 主卫台盆定版：柜深 0.52→0.56、wall_clearance 0.03→0 贴墙，mesh 深 = 台面 0.56 总投影；
  // 2026-12-16 离墙整改的台面 0.52 + 柜背影缝盖板 0.03 = 0.55 作废（FURNITURE_DIMS depth 同步 0.56）。
  assert.ok(Math.abs((washbasinBox.max.z - washbasinBox.min.z) - 0.56) < 1e-6, 'washbasin mesh depth 0.56（2026-12-18 定版，旧 0.55 作废）');

  const tableParts: string[] = [];
  table.traverse((object) => { if (object.userData.part) tableParts.push(object.userData.part); });
  assert.ok(tableParts.includes('rounded-top'));
  assert.ok(tableParts.includes('thin-drawer'));
  // 2026-12-13：Ø70 圆柱 dressing-column（局部 x −0.19、世界 z 8.665）落地承托台面底 0.705。
  assert.ok(tableParts.includes('dressing-column'), 'dressing-column must support the 750-long tabletop');
  // 2026-12-12：台面方镜 tabletop-mirror + 独立 plug-in-light 合并为 LED 圆镜 led-round-mirror（Ø0.45）+ 灯环 led-halo。
  assert.ok(tableParts.includes('led-round-mirror'));
  assert.ok(tableParts.includes('led-halo'));
  assert.ok(tableParts.includes('mirror-stand'));

  const washbasinParts: string[] = [];
  washbasin.traverse((object) => { if (object.userData.part) washbasinParts.push(object.userData.part); });
  // 2026-12-18 定版深胡桃悬空柜：北段双抽 + 南段深柜，替代旧两段柜 east-storage-carcass/east-drawer-*。
  assert.ok(washbasinParts.includes('north-carcass'));
  assert.ok(washbasinParts.includes('north-drawer-upper'));
  assert.ok(washbasinParts.includes('north-drawer-lower'));
  assert.ok(washbasinParts.includes('south-carcass'));
  assert.ok(washbasinParts.includes('south-door'));
  assert.ok(!washbasinParts.some((part) => part.includes('dresser') || part.includes('knee')));
});

test('FixtureFactory builds the south-band low dresser with six drawers below the 2.07m sill', () => {
  // 2026-09-04 R1 新增：1400W×480D×850H 轻中古六抽矮柜，局部 +z 为正面
  const dresser = buildFixture('master_hot_season_low_dresser');
  assert.ok(dresser);
  dresser.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(dresser);
  // 冻结口径 1400W×480D 以台面顶板包络为准（抽屉把手五金突出不计入，与桌腿圆柱口径一致）
  let topPanel: THREE.Object3D | undefined;
  dresser.traverse((object) => { if (object.userData.part === 'top-panel') topPanel = object; });
  assert.ok(topPanel, 'missing top-panel part');
  const topBox = new THREE.Box3().setFromObject(topPanel);
  assert.ok(Math.abs((topBox.max.x - topBox.min.x) - 1.40) < 1e-6);
  assert.ok(Math.abs((topBox.max.z - topBox.min.z) - 0.48) < 1e-6);
  assert.ok(box.max.y <= 0.85 + 1e-6, 'dresser top stays at 0.85m, below the 2.07m sill');
  const parts: string[] = [];
  dresser.traverse((object) => { if (object.userData.part) parts.push(object.userData.part); });
  assert.equal(parts.filter((part) => part.startsWith('drawer-front-')).length, 6, 'six drawer fronts');
  assert.equal(parts.filter((part) => part.startsWith('leg-')).length, 4, 'four thin legs');
});

test('FixtureFactory builds the master-bedroom vanity types as independent scene objects', () => {
  const types = ['mb_vanity_base_cabinet', 'mb_vanity_lower_board', 'mb_vanity_main_board'];
  // 2026-11-07 issue #98 PR-10：冷凝链三件不再有静态配方（零件按锚点派生的链几何布件），
  // buildFixture 对它们返回 null——误走通用路径会建出空/错位件，这里钉死这个口径。
  const chainTypes = ['mb_vanity_pvc_wardrobe_entry', 'mb_vanity_pvc_service_chase', 'condensate_pipe_ac_outlet'];
  assert.deepEqual(types.every((type) => getRecipeTypes().includes(type)), true);
  assert.equal(getRecipeTypes().includes('mb_vanity_continuous_closure_cabinet'), false);
  for (const type of chainTypes) {
    assert.equal(buildFixture(type), null, `${type} must not build from the static recipe path`);
  }
  for (const type of types) {
    const fixture = buildFixture(type);
    assert.ok(fixture, type);
    assert.equal(fixture.children.length > 0, true, type);
    assert.ok(fixture.children.every((child) => child.userData.part), type);
  }

  // along 一律是「自墙段起点顶点 v_bath_ne(2.60,1.10) 沿墙向北的距离」（2026-11-07 issue #98
  // 删除 w_mbath_east「along = 绝对 z」历史特例）；锚点世界 z = 1.10 + along = 3.61。
  // 2026-11-07（issue #98 PR-11）：两块悬浮板的尺寸声明已随条目迁进 house.yaml 行内
  // width/depth（FURNITURE_DIMS 目录条目删，同一数字只留一处），本夹具按 house.yaml
  // 实况补行内声明——底柜行内仍不写（其尺寸只在目录，PR-9 口径）。
  const along = 2.51;
  const anchorZ = 3.61;
  const result = buildScene({
    rooms: [{ id: 'master_bedroom', name: '主卧', x: 2.1, z: 5.55, width: 4.2, depth: 4.25, height: 2.8, type: 'private', boundary_count: 4 }],
    // 墙夹具带 thickness/line_datum（2026-11-29 阶段 1）：墙盒渲染与挂墙解算按墙声明解算。
    walls: [{ id: 'w_mbath_east', x1: 2.6, z1: 1.1, x2: 2.6, z2: 4.3, height: 2.8, thickness: 0.12, line_datum: 'centerline' }],
    elements: [],
    furnishings: { master_bedroom: types.map((type) => ({ type, ...(type === 'mb_vanity_base_cabinet' ? {} : { width: 1.38, depth: 0.565 }), wall: 'w_mbath_east', wall_side: 'west' as const, along, rotation: 270, support: { kind: 'floor' as const } })) },
  });
  const groups = result.index.furnitureMeshes.filter((group) => types.includes(String(group.userData.objectId).split(':')[2]));
  assert.equal(groups.length, types.length);
  assert.deepEqual(groups.map((group) => group.userData.objectId), types.map((type, index) => `furniture:master_bedroom:${type}:${index}`));
  assert.equal(new Set(groups.map((group) => group.userData.objectId)).size, types.length);
  assert.deepEqual(groups.map((group) => group.position.z), types.map(() => anchorZ));
  assert.deepEqual(groups.map((group) => group.position.x).map((x) => Number(x.toFixed(4))), [2.2575, 2.2575, 2.2575]);
  assert.deepEqual(groups.map((group) => ({ wallId: group.userData.wallId, wallSide: group.userData.wallSide, anchorAlong: group.userData.anchorAlong })), types.map(() => ({ wallId: 'w_mbath_east', wallSide: 'west', anchorAlong: along })));

  result.exportRoot.updateMatrixWorld(true);
  const expectedWidths = [1.38, 1.38, 1.38];
  const expectedDepths = [0.565, 0.565, 0.565];
  const expectedYBounds = [[0.00, 0.62], [0.965, 1.035], [1.515, 1.585]];
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} !== ${expected}`);
  const boxes = groups.map((group) => new THREE.Box3().setFromObject(group));
  for (let index = 0; index < groups.length; index++) {
    close(boxes[index].min.y, expectedYBounds[index][0]);
    close(boxes[index].max.y, expectedYBounds[index][1]);
    assert.ok(boxes[index].min.z >= 2.92 - 1e-6 && boxes[index].max.z <= 4.30 + 1e-6);
    assert.ok(Math.abs(boxes[index].max.x - 2.54) < 1e-6, `${types[index]} must terminate at the w_mbath_east west finish`);
    assert.ok(Math.abs(boxes[index].min.x - 1.975) < 1e-6, `${types[index]} must start at x=1.975`);
    assert.ok(Math.abs((boxes[index].max.x - boxes[index].min.x) - expectedDepths[index]) < 1e-6);
    assert.ok(Math.abs(boxes[index].max.z - (anchorZ + expectedWidths[index] / 2)) < 1e-6);
    assert.ok(Math.abs(boxes[index].min.z - (anchorZ - expectedWidths[index] / 2)) < 1e-6);
  }
  assert.ok(boxes[0].max.y < boxes[1].min.y);
  assert.ok(boxes[1].max.y < boxes[2].min.y);

  const baseParts: THREE.Object3D[] = [];
  groups[0].traverse((object) => { if (object.userData.part) baseParts.push(object); });
  assert.deepEqual(baseParts.map((object) => object.userData.part), ['base-cabinet', 'base-plinth', 'base-front-reveal', 'base-door-seam']);
  for (const part of baseParts) {
    const partBox = new THREE.Box3().setFromObject(part);
    assert.ok(partBox.min.x >= 1.975 - 1e-6, `${part.userData.part} must not cross west side of vanity envelope: ${partBox.min.x}`);
    assert.ok(partBox.max.x <= 2.54 + 1e-6, `${part.userData.part} must not enter w_mbath_east wall/master_bath side: ${partBox.max.x}`);
    assert.ok(partBox.min.z >= 2.92 - 1e-6, `${part.userData.part} must not cross w_mbath_south bedroom finish: ${partBox.min.z}`);
    assert.ok(partBox.max.z <= 4.30 + 1e-6, `${part.userData.part} must remain aligned with the wardrobe end: ${partBox.max.z}`);
  }

  // 2026-11-07 issue #98 PR-10：链条三件改锚点派生（house.yaml anchor 声明），场景侧要把
  // hvac 锚点/候选点与 MEP 穿墙点一并喂给 buildScene；这里用合成 diagram + 合成穿墙点。
  const hvacDiagram = {
    anchors: [{ id: 'indoor_master', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_master' } }],
    terminals: [{
      id: 'condensate_master_candidate', kind: 'condensate_drain_candidate', status: 'pending', confirmed: false,
      render_interior: false, render_coordination: true, system: 'condensate', position: { x: 2.0, y: 0.1, z: 2.5 },
    }],
    routes: [],
    reference_constraints: [],
  } as unknown as HvacDiagram;
  const routeResult = buildScene({
    rooms: [{ id: 'master_bedroom', name: '主卧', x: 2.1, z: 5.55, width: 4.2, depth: 4.25, height: 2.8, type: 'private', boundary_count: 4 }],
    // 墙夹具带 thickness/line_datum（2026-11-29 阶段 1，链解算/挂墙解算按墙声明）。
    walls: [
      { id: 'w_mbath_east', x1: 2.6, z1: 1.1, x2: 2.6, z2: 4.3, height: 2.8, thickness: 0.12, line_datum: 'centerline' },
      { id: 'w_mb_east', x1: 4.2, z1: 5.55, x2: 4.2, z2: 9.8, height: 2.8, thickness: 0.12, line_datum: 'centerline' },
      { id: 'w_mbath_south', x1: 0.4, z1: 2.86, x2: 2.6, z2: 2.86, height: 2.8, thickness: 0.12, line_datum: 'centerline' },
    ],
    elements: [],
    furnishings: {
      master_bedroom: [
        { type: 'master_north_wall_wardrobe_950', id: 'mb.wardrobe_950', x: 2.45, z: 4.59, rotation: 0, support: { kind: 'floor' } },
        { type: 'condensate_pipe_ac_outlet', id: 'mb.condensate_pipe', anchor: { source: 'hvac' as const, id: 'indoor_master' }, rotation: 0 },
        // along 2.60 = 沿墙距离（自 v_bath_ne z=1.10 起算）→ 世界 z=3.70（管行 z[3.10,4.30] 中点）。
        { type: 'mb_vanity_pvc_box', id: 'mb.vanity_pvc_box', wall: 'w_mbath_east', wall_side: 'west', along: 2.60, rotation: 270, support: { kind: 'floor' } },
        { type: 'mb_vanity_pvc_wardrobe_entry', id: 'mb.vanity_pvc_wardrobe_entry', anchor: { source: 'chain' as const, id: 'wardrobe_east_band' }, rotation: 0 },
        { type: 'mb_vanity_pvc_service_chase', id: 'mb.vanity_pvc_service_chase', anchor: { source: 'chain' as const, id: 'wardrobe_east_band' }, rotation: 0 },
      ],
    },
    options: {
      hvac: { diagram: hvacDiagram, sources: { ceiling: [{ id: 'ac_master', x: 3.70, z: 5.10, height: 2.85 }] as never } },
      condensatePenetration: { x: 2.30, z: 2.86 },
    },
  });
  routeResult.exportRoot.updateMatrixWorld(true);
  const routeGroups = routeResult.index.furnitureMeshes;
  assert.deepEqual(routeResult.report.placementDiagnostics, []);
  assert.equal(routeGroups.length, 5);
  const routeAabbs = routeGroups.map((group) => new THREE.Box3().setFromObject(group));
  // 组序：衣柜、outlet、pvc_box、wardrobe_entry、service_chase。
  const wallRun = routeAabbs[2];
  let wallPipe: THREE.Object3D | undefined;
  routeGroups[2].traverse((object) => { if (object.userData.part === 'condensate-pipe-wall-run') wallPipe = object; });
  assert.ok(wallPipe, 'wall route pipe must be present under the visible trim fixture');
  wallPipe!.updateMatrixWorld(true);
  const wallPipeAabb = new THREE.Box3().setFromObject(wallPipe!);
  const entry = routeAabbs[3];
  const service = routeAabbs[4];
  assert.ok(wallPipeAabb.min.x > 2.48 && wallPipeAabb.max.x < 2.52, `wall route pipe must stay clear of w_mbath_east west finish: ${wallPipeAabb.min.x}..${wallPipeAabb.max.x}`);
  assert.ok(wallPipeAabb.min.z >= 3.10 - 0.02 && wallPipeAabb.max.z <= 4.30 + 0.02, 'wall route pipe must occupy the resolved w_mbath_east west-side band');
  assert.ok(wallRun.min.x >= 2.46 - 0.01 && wallRun.max.x <= 2.54 + 0.01, 'visible wall trim must stay within the west-finish band');
  assert.ok(entry.min.x <= 2.925 + 0.03 && entry.max.x >= 4.10 - 0.03, 'entry must run from the wall endpoint to the wardrobe east edge');
  assert.ok(entry.min.z >= 4.62 - 0.03 && entry.max.z <= 4.62 + 0.03, 'entry must be a straight westbound segment without a midpoint branch');
  assert.ok(service.min.x <= 2.0 + 0.03 && service.max.x >= 2.50 - 0.03, 'service chase must reach the wall-side short fold and candidate x=2.0');
  assert.ok(service.min.z <= 2.5 + 0.03 && service.max.z >= 4.62 - 0.03, 'service chase must connect the wardrobe service band to the master-bath candidate');
  assert.ok(service.min.y <= 0.1 + 0.03, 'candidate drop must reach the declared 0.1m endpoint instead of floating');
  const findPart = (root: THREE.Object3D, part: string): THREE.Object3D | undefined => {
    let found: THREE.Object3D | undefined;
    root.traverse((object) => { if (!found && object.userData.part === part) found = object; });
    return found;
  };
  const wallTrim = findPart(routeGroups[2], 'condensate-wall-trim');
  const shortFoldTrim = findPart(routeGroups[4], 'condensate-wall-trim-short-fold');
  const southWallTrim = findPart(routeGroups[4], 'condensate-wall-trim-to-south-wall');
  assert.ok(wallTrim && shortFoldTrim && southWallTrim, 'white wall trim must include the continuous south-wall closure');
  const wallTrimBox = new THREE.Box3().setFromObject(wallTrim!);
  const shortFoldTrimBox = new THREE.Box3().setFromObject(shortFoldTrim!);
  const southWallTrimBox = new THREE.Box3().setFromObject(southWallTrim!);
  assert.ok(shortFoldTrimBox.min.x <= 2.30 + 1e-6 && shortFoldTrimBox.max.x >= 2.50 - 1e-6, 'short-fold trim must cover the z=3.10 turn and meet the wall finish');
  assert.ok(Math.abs(southWallTrimBox.min.z - 2.92) < 1e-6, `south-wall trim must touch the bedroom-side finished face at z=2.92: ${southWallTrimBox.min.z}`);
  const boxGap = (a: THREE.Box3, b: THREE.Box3): number => Math.hypot(
    Math.max(a.min.x - b.max.x, b.min.x - a.max.x, 0),
    Math.max(a.min.y - b.max.y, b.min.y - a.max.y, 0),
    Math.max(a.min.z - b.max.z, b.min.z - a.max.z, 0),
  );
  assert.ok(boxGap(wallTrimBox, shortFoldTrimBox) < 1e-6, 'main wall trim and short-fold trim must meet');
  assert.ok(boxGap(shortFoldTrimBox, southWallTrimBox) < 1e-6, 'short-fold trim and south-wall trim must meet');
  assert.ok([wallTrim, shortFoldTrim, southWallTrim].every((object) => object!.userData.inspectionLayer === 'pipe-chase' && object!.userData.inspectionOpacity === 0.18), 'all closure trim must follow the declared inspection layer');
  assert.ok(routeGroups[2].userData.wallId === 'w_mbath_east' && routeGroups[2].userData.wallSide === 'west');
  assert.ok(routeAabbs.every((box) => box.max.y <= 2.80 + 1e-6));
  const routeParts: THREE.Object3D[] = [];
  routeResult.exportRoot.traverse((object) => { if (String(object.userData.part ?? '').startsWith('condensate-pipe-')) routeParts.push(object); });
  assert.equal(routeParts.length, 10, 'wall/wardrobe condensate route must have ten ordered pipe segments without an outlet rise branch');
  assert.equal(routeParts.some((object) => object.userData.part === 'condensate-pipe-ac-outlet-rise-to-wall-run'), false);
  assert.ok(routeParts.every((object) => object.userData.inspectionVisibleOnly === true && object.visible === false));
  const wardrobe = buildFixture('master_north_wall_wardrobe_950');
  assert.ok(wardrobe);
  const inspectionParts: THREE.Object3D[] = [];
  wardrobe!.traverse((object) => { if (object.userData.inspectionLayer === 'pipe-chase') inspectionParts.push(object); });
  assert.deepEqual(inspectionParts.map((object) => object.userData.part), ['north-wardrobe-950-carcass', 'north-wardrobe-950-back-panel', 'north-wardrobe-950-concealed-pipe-chase', 'north-wardrobe-950-fixed-top-panel']);
  assert.ok(inspectionParts.every((object) => object.userData.inspectionOpacity === 0.18));
});

test('FixtureFactory gives tv_65 frame and screen stable part metadata', () => {
  const fixture = buildFixture('tv_65');
  assert.ok(fixture);
  const parts: THREE.Object3D[] = [];
  fixture.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.deepEqual(parts.map((object) => ({
    part: object.userData.part,
    materialRole: object.userData.materialRole,
  })), [
    { part: 'frame', materialRole: 'tv_frame' },
    { part: 'screen', materialRole: 'tv_screen' },
  ]);
});

test('FixtureFactory assigns stable material roles to kitchen appliance surfaces', () => {
  const expectedRoles = {
    sink: [...Array(10).fill('fixture_metal'), ...Array(7).fill('hardware')],
    dishwasher: ['body', 'fixture_metal'],
  } as const;

  for (const [type, roles] of Object.entries(expectedRoles)) {
    const fixture = buildFixture(type);
    assert.ok(fixture);
    const parts: THREE.Object3D[] = [];
    fixture.traverse((object) => { if (object.userData.part) parts.push(object); });
    assert.deepEqual(parts.map((object) => object.userData.materialRole), roles, type);
  }
});

test('FixtureFactory fridge four-door faces preserve the HR-518WUFIPZ 3D trial envelope', () => {
  const fixture = buildFixture('fridge');
  assert.ok(fixture);
  fixture.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(fixture);
  const parts = new Set<string>();
  fixture.traverse((object) => { if (object.userData.part) parts.add(object.userData.part); });
  assert.deepEqual(FURNITURE_DIMS.fridge, { width: 0.833, depth: 0.600 });
  assert.ok(Math.abs(bounds.max.x - bounds.min.x - 0.833) < 1e-6, 'local fridge width must match the declared body width');
  assert.ok(Math.abs(bounds.max.y - bounds.min.y - 1.910) < 1e-6, 'fridge body height must match the declared body height');
  assert.ok(Math.abs(bounds.max.z - bounds.min.z - 0.600) < 1e-6, 'local fridge depth must match the declared body depth');
  assert.deepEqual([...parts].sort(), [
    'fridge-base-shadow-plinth',
    'fridge-case-core',
    'fridge-front-shadow-back',
    'fridge-lower-drawer-lower',
    'fridge-lower-drawer-upper',
    'fridge-side-skin-north',
    'fridge-side-skin-south',
    'fridge-upper-door-left',
    'fridge-upper-door-right',
  ].sort(), 'the visual recipe must expose two upper doors and two full-width drawer faces');
  assert.ok(!parts.has('fridge-recessed-pull'), 'the new visual treatment uses shadow seams instead of an exposed vertical pull');
  assert.ok(parts.has('fridge-side-skin-south') && parts.has('fridge-side-skin-north'), 'the room-facing case sides must read as finished appliance panels without adding cabinet wrap');
});

test('FixtureFactory models gas_stove with readable burners, knobs, and stable bounds', () => {
  const fixture = buildFixture('gas_stove');
  assert.ok(fixture);
  const parts: THREE.Object3D[] = [];
  fixture.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.equal(parts.length, 22);
  const burners = parts.filter((part) => String(part.userData.part).startsWith('burner-'));
  const knobs = parts.filter((part) => String(part.userData.part).startsWith('knob-'));
  const edges = parts.filter((part) => String(part.userData.part).startsWith('cooktop-edge-'));
  const base = parts.find((part) => part.userData.part === 'cooktop-base');
  const surface = parts.find((part) => part.userData.part === 'cooktop-surface');
  assert.equal(burners.length, 12);
  assert.equal(edges.length, 4);
  assert.equal(knobs.length, 4);
  assert.equal(base?.userData.materialRole, 'fixture_metal', 'stove base must retain fixture_metal role');
  assert.equal(surface?.userData.materialRole, 'cooktop_surface', 'stove top must use cooktop_surface role');
  const baseMesh = base as THREE.Mesh;
  const surfaceMesh = surface as THREE.Mesh;
  assert.deepEqual((surfaceMesh.geometry as THREE.BoxGeometry).parameters, {
    width: 0.64, height: 0.004, depth: 0.34,
    widthSegments: 1, heightSegments: 1, depthSegments: 1,
  });
  assert.deepEqual(surfaceMesh.position.toArray(), [0, 0.881, 0], 'recessed surface must keep the stove center anchor');
  const baseBox = new THREE.Box3().setFromObject(baseMesh);
  const surfaceBox = new THREE.Box3().setFromObject(surfaceMesh);
  assert.ok(Math.abs(baseBox.max.y - 0.88) < 1e-6, 'cooktop support must seat at countertop height');
  assert.ok(Math.abs(surfaceBox.min.y - 0.879) < 1e-6 && Math.abs(surfaceBox.max.y - 0.883) < 1e-6, 'glass surface must sit just above the countertop');
  assert.ok(surfaceBox.max.x - surfaceBox.min.x <= 0.70 + 1e-6 && surfaceBox.max.z - surfaceBox.min.z <= 0.40 + 1e-6);
  assert.ok(edges.every((edge) => edge.userData.materialRole === 'cooktop_surface'), 'embedded edge must use cooktop_surface role');
  const edgeBoxes = edges.map((edge) => new THREE.Box3().setFromObject(edge));
  assert.ok(edgeBoxes.every((box) => Math.abs(box.max.y - 0.8795) < 1e-6 && Math.abs(box.min.y - 0.8785) < 1e-6), 'embedded edge must remain a narrow recessed interface');
  const edgeBounds = edgeBoxes.reduce((box, edgeBox) => box.union(edgeBox), new THREE.Box3());
  assert.ok(edgeBounds.min.x >= baseBox.min.x - 1e-6 && edgeBounds.max.x <= baseBox.max.x + 1e-6);
  assert.ok(edgeBounds.min.z >= baseBox.min.z - 1e-6 && edgeBounds.max.z <= baseBox.max.z + 1e-6);
  const burnerBoxes = burners.map((burner) => new THREE.Box3().setFromObject(burner));
  const burnerBounds = burnerBoxes.reduce((box, burnerBox) => box.union(burnerBox), new THREE.Box3());
  assert.ok(surfaceBox.min.x <= burnerBounds.min.x && surfaceBox.max.x >= burnerBounds.max.x, 'surface must fully cover burner x bounds');
  assert.ok(surfaceBox.min.z <= burnerBounds.min.z && surfaceBox.max.z >= burnerBounds.max.z, 'surface must fully cover burner z bounds');
  assert.ok(burnerBoxes.every((box) => box.min.y >= surfaceBox.max.y - 1e-6), 'burner rings must remain above the flush surface');
  assert.ok(burners.every((part) => part.userData.materialRole === 'cooktop_burner'), 'burners must use cooktop_burner role');
  assert.ok(knobs.every((part) => part.userData.materialRole === 'hardware'), 'knobs must use hardware role');
  assert.ok(parts.every((part) => part.name.length <= 63), 'fixture part names must fit Blender limits');

  const burnerGroups = new Map<string, THREE.Object3D[]>();
  for (const burner of burners) {
    const burnerId = String(burner.userData.part).replace(/-(?:outer-ring|inner-ring|center-cap)$/, '');
    const group = burnerGroups.get(burnerId) ?? [];
    group.push(burner);
    burnerGroups.set(burnerId, group);
  }
  assert.equal(burnerGroups.size, 4);
  for (const burnerParts of burnerGroups.values()) {
    assert.equal(burnerParts.length, 3);
    assert.deepEqual(burnerParts.map((part) => String(part.userData.part).split('-').at(-2)), ['outer', 'inner', 'center']);
    const cylinders = burnerParts.map((part) => {
      assert.equal((part as THREE.Mesh).geometry.type, 'CylinderGeometry');
      return (part as THREE.Mesh).geometry as THREE.CylinderGeometry;
    });
    assert.deepEqual(cylinders.map((geometry) => geometry.parameters.radiusTop), [0.045, 0.032, 0.018]);
    assert.deepEqual(cylinders.map((geometry) => geometry.parameters.height), [0.008, 0.014, 0.020]);
    assert.ok(burnerParts[0].position.y < burnerParts[1].position.y && burnerParts[1].position.y < burnerParts[2].position.y);
  }

  fixture.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(fixture);
  assert.ok(Math.abs(bounds.min.x + 0.33) < 1e-6 && Math.abs(bounds.max.x - 0.33) < 1e-6);
  assert.ok(Math.abs(bounds.min.z + 0.18) < 1e-6 && Math.abs(bounds.max.z - 0.185) < 1e-6);
  assert.ok(Math.abs(bounds.max.y - 0.945) < 1e-6);
  assert.ok(bounds.max.y <= 0.95, 'burner stack must stay below the reasonable cooktop height');
});

test('FixtureFactory models the kitchen sink as a 700x400 stainless basin with a gooseneck faucet', () => {
  const fixture = buildFixture('sink');
  assert.ok(fixture);
  const parts: THREE.Object3D[] = [];
  fixture.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.deepEqual(parts.map((object) => object.userData.part), [
    'basin-rim-north', 'basin-rim-south', 'basin-rim-west', 'basin-rim-east',
    'basin-wall-north', 'basin-wall-south', 'basin-wall-west', 'basin-wall-east',
    'basin-bottom', 'basin-drain',
    'faucet-base', 'faucet-body', 'faucet-gooseneck', 'faucet-nozzle',
    'faucet-aerator', 'faucet-handle-hub', 'faucet-handle',
  ]);
  assert.ok(parts.slice(0, 10).every((part) => part.userData.materialRole === 'fixture_metal'), 'basin must read as stainless, not ceramic');
  assert.ok(parts.slice(10).every((part) => part.userData.materialRole === 'hardware'), 'faucet must use hardware role');

  fixture.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(fixture);
  const boxOf = (name: string) => new THREE.Box3().setFromObject(parts.find((part) => part.userData.part === name)!);
  const centerOf = (name: string) => boxOf(name).getCenter(new THREE.Vector3());
  // 盆开孔 700×400 与柜体 cutout 同尺寸；rim 与台面 0.89 齐平，盆底下沉 0.20。
  assert.ok(Math.abs(bounds.min.x + 0.35) < 1e-6 && Math.abs(bounds.max.x - 0.35) < 1e-6, 'basin width must match the 0.70 cutout');
  assert.ok(Math.abs(boxOf('basin-rim-north').max.y - 0.89) < 1e-6, 'rim must sit flush with the 0.89 countertop');
  assert.ok(Math.abs(bounds.min.y - 0.69) < 1e-6, 'basin bottom must hang 0.20 below the countertop');
  const interiorTop = boxOf('basin-bottom').max.y;
  assert.ok(0.89 - interiorTop >= 0.18, 'stainless interior must be visibly recessed');
  assert.ok(Math.abs(centerOf('basin-drain').x) < 1e-6 && Math.abs(centerOf('basin-drain').z) < 1e-6, 'drain must sit at basin center');
  // 龙头立在盆后沿台面（局部 -z 北侧、盆北缘以北），鹅颈前伸，出水口朝盆心偏后。
  assert.ok(centerOf('faucet-base').z < -0.20, 'faucet base must stand behind the basin north edge');
  assert.ok(Math.abs(boxOf('faucet-base').min.y - 0.89) < 1e-6, 'faucet base must sit on the countertop');
  const reach = centerOf('faucet-nozzle').z - centerOf('faucet-base').z;
  assert.ok(Math.abs(reach - 0.22) < 1e-6, `spout reach must be 0.22 (got ${reach})`);
  assert.ok(centerOf('faucet-nozzle').z < 0 && centerOf('faucet-nozzle').z > -0.20, 'outlet must land inside the basin, behind center');
  assert.ok(Math.abs(boxOf('faucet-nozzle').min.y - 1.14) < 1e-6, 'outlet must clear the countertop by 0.25');
  const faucetHeight = bounds.max.y - 0.89;
  assert.ok(faucetHeight >= 0.32 && faucetHeight <= 0.38, `gooseneck height ${faucetHeight} must stay in the 0.32-0.38 band`);
  assert.ok(boxOf('faucet-handle').min.x > 0, 'single lever must sit on the east side of the body');
  // 整体包络：宽 = 开孔，深 = 盆南缘到龙头底座北缘。
  assert.ok(Math.abs(bounds.max.z - 0.20) < 1e-6 && Math.abs(bounds.min.z + 0.288) < 1e-6);

  // 参数化：换开孔/台面高时盆体与龙头跟随，不写死 700×400@0.89。
  const raised = buildKitchenSink({ width: 0.80, depth: 0.45, countertopY: 0.94 });
  raised.updateMatrixWorld(true);
  const raisedBounds = new THREE.Box3().setFromObject(raised);
  assert.ok(Math.abs(raisedBounds.max.x - raisedBounds.min.x - 0.80) < 1e-6);
  assert.ok(Math.abs(raisedBounds.min.y - 0.74) < 1e-6, 'basin bottom must follow countertopY - basinDepth');
  assert.throws(() => buildKitchenSink({ width: 0 }), /width/);
  assert.throws(() => buildKitchenSink({ spoutHeight: 0.40, faucetHeight: 0.37 }), /出水口高/);

  // placed 条目经 inset 支撑派生台面高，与缺省规格同包络。
  const placed = buildFurnishingModel({
    type: 'sink', id: 'kitchen.sink',
    support: { kind: 'inset', host: 'kitchen.cabinet_run_north_west', surface: 0.89 },
  } as FurnishingItem);
  assert.ok(placed);
  placed.updateMatrixWorld(true);
  const placedBounds = new THREE.Box3().setFromObject(placed);
  assert.ok(Math.abs(placedBounds.min.y - bounds.min.y) < 1e-6 && Math.abs(placedBounds.max.y - bounds.max.y) < 1e-6);
});

test('shared SceneBuilder exports readable master-bedroom sockets as formal wall-projected objects', () => {
  // along 自墙段起点 (4.2,5.0) 沿墙累计（issue #98 S1 唯一定位来源；x/z 是断言字段）
  // 合成夹具：id 仅作本测试的标识，不引用 config；2026-12-13 已删除的真实 sock_master_bed_r
  // 在此仅保留合成 id 使断言清单不变（测试目的「导出插座为正式墙体投影对象」不变）。
  const electrical = [
    { id: 'sock_master_bed_l', room: 'master_bedroom', wall: 'w_mb_east', wallSide: 'west' as const, along: 1.2, type: 'socket' as const, x: 4.2, z: 6.2, height: 0.7 },
    { id: 'sock_master_bed_r_head', room: 'master_bedroom', wall: 'w_mb_east', wallSide: 'west' as const, along: 2.5, type: 'socket' as const, x: 4.2, z: 7.5, height: 0.7 },
    { id: 'sock_master_bed_r', room: 'master_bedroom', wall: 'w_mb_east', wallSide: 'west' as const, along: 4.15, type: 'socket' as const, x: 4.2, z: 9.15, height: 0.7 },
  ];
  const result = buildScene({
    rooms: [],
    walls: [{ id: 'w_mb_east', x1: 4.2, z1: 5.0, x2: 4.2, z2: 10.0, height: 2.8, line_datum: 'centerline', thickness: 0.12 }],
    elements: [],
    electrical,
  });
  assert.equal(result.report.electrical, electrical.length);
  assert.equal(result.index.electrical.size, electrical.length);
  result.exportRoot.updateMatrixWorld(true);
  const expectedZ = [6.2, 7.5, 9.15];
  for (const [index, point] of electrical.entries()) {
    const object = result.index.electrical.get(`electrical:${point.id}`);
    assert.ok(object);
    assert.equal(object.userData.objectId, `electrical:${point.id}`);
    assert.equal(object.parent, result.exportRoot);
    assert.equal(object.visible, true);
    assert.equal(object.userData.wallSide, 'west');
    assert.ok(Math.abs(object.position.x - 4.125) < 1e-9, 'socket must project 7.5cm onto the west face');
    assert.equal(object.position.y, 0.7);
    assert.ok(Math.abs(object.position.z - expectedZ[index]) < 1e-9);
    assert.ok(Math.abs(object.rotation.y + Math.PI / 2) < 1e-9, 'socket must face west');
    const bounds = new THREE.Box3().setFromObject(object);
    assert.ok(bounds.max.x - bounds.min.x > 0 && bounds.max.y - bounds.min.y > 0 && bounds.max.z - bounds.min.z > 0, 'socket placeholder must have non-zero exposed geometry');
    assert.ok(object.children.length >= 8, 'socket must expose box, faceplate, openings, and border parts without annotations');
  }
});

test('shared SceneBuilder exports configured lighting fixture geometry without lights', () => {
  const types = ['pendant', 'track_light', 'dome', 'ceiling_light', 'downlight', 'wall_lamp', 'led_strip'] as const;
  const fixtures: RenderLightingFixture[] = types.map((type, index) => ({
    id: `light-${type}-${index}`, room: 'room', type, position: { x: index, y: type === 'wall_lamp' ? 1.6 : 2.8, z: 0 }, temperatureK: 3000, enabled: true,
    ...(type === 'track_light' ? { heads: 3 } : {}), ...(type === 'downlight' ? { recessed: true } : {}),
    // wallFaceDistance（2026-11-29 阶段 1）：挂墙灯具几何按墙解算的完成面距离，
    // 生产由 shared/lighting-fixtures.ts 随解算注入；夹具按 centerline = 墙厚之半显式给出。
    ...(type === 'wall_lamp' ? { wallId: 'wall-east', wallSide: 'west' as const, wallFaceDistance: 0.06 } : {}),
  }));
  const result = buildScene({ rooms: [], walls: [], elements: [], lightingFixtures: fixtures });
  assert.equal(result.report.lightingFixtures, fixtures.length);
  assert.equal(result.index.lightingFixtures.size, fixtures.length);
  assert.equal(result.exportRoot.getObjectByName('LIGHTING_FIXTURES')?.parent, result.exportRoot);
  for (const fixture of fixtures) {
    const object = result.index.lightingFixtures.get(`electrical:${fixture.id}`);
    assert.ok(object);
    assert.equal(object.userData.type, 'lighting_fixture');
    assert.equal(object.userData.fixtureType, fixture.type);
    assert.equal(object.userData.roomId, fixture.room);
    assert.equal(object.parent, result.exportRoot.getObjectByName('LIGHTING_FIXTURES'));
  }
  const track = result.index.lightingFixtures.get('electrical:light-track_light-1')!;
  const heads = track.children.filter((object) => String(object.userData.part).startsWith('head:') && String(object.userData.part).endsWith(':lens'));
  assert.equal(heads.length, 3);
  let lights = 0;
  result.exportRoot.traverse((object) => { if (object instanceof THREE.Light) lights++; });
  assert.equal(lights, 0);
  const wallLamp = result.index.lightingFixtures.get('electrical:light-wall_lamp-5')!;
  const wallLampBounds = new THREE.Box3().setFromObject(wallLamp);
  assert.deepEqual(wallLamp.userData.mountNormal, [-1, 0, 0]);
  assert.equal(wallLamp.userData.style, 'adjustable_short_cylinder');
  assert.equal(wallLamp.userData.finish, 'matte_black');
  assert.deepEqual(wallLamp.userData.control, { kind: 'integral_push_button', location: 'backplate_bottom' });
  assert.deepEqual(wallLamp.userData.adjustability, { yawDeg: [-60, 60], tiltDeg: [-45, 45] });
  assert.deepEqual(
    wallLamp.children.map((child) => child.userData.part),
    ['backplate', 'short-arm', 'concealed-pivot', 'adjustable-head', 'recessed-lens', 'integral-button'],
  );
  assert.ok(wallLampBounds.max.x <= 5 - 0.06 + 1e-9, `wall lamp must stay west of finish face: ${wallLampBounds.max.x}`);
  assert.ok(5 - 0.06 - wallLampBounds.min.x <= 0.190 + 1e-9, `wall lamp exceeds locked projection: ${5 - 0.06 - wallLampBounds.min.x}`);
});

test('shared track fixture applies local z offsets and rail rotation to geometry', () => {
  const lighting: LightingRenderConfig = { fixtures: [{
    id: 'track-geometry-test', type: 'track_light', length: 2, heads: [{ offset: { x: 1, z: 0.25 }, target: { x: 0, y: -2.2, z: 1 }, purpose: 'sofa', role: '沙发重点照明' }],
    direction: { x: 0, y: -1, z: 0 }, beam: 0.7, energy: 9, rotation: { x: 0, y: Math.PI / 2, z: 0 },
  }] };
  const result = buildScene({
    rooms: [], walls: [], elements: [], options: { lighting },
    lightingFixtures: [{ id: 'track-geometry-test', room: 'room', type: 'track_light', position: { x: 10, y: 2.8, z: 20 }, temperatureK: 3000, enabled: true, heads: 1 }],
  });
  const track = result.index.lightingFixtures.get('electrical:track-geometry-test')!;
  assert.deepEqual(track.userData.headPurposes, [{ purpose: 'sofa', role: '沙发重点照明' }]);
  const lens = track.children.find((object) => object.userData.part === 'head:1:lens')!;
  assert.equal(lens.userData.purpose, 'sofa');
  assert.equal(lens.userData.role, '沙发重点照明');
  assert.ok(Math.abs(lens.position.x - 10.3085) < 0.01);
  assert.ok(Math.abs(lens.position.z - 19.0780) < 0.01);
  const head = track.children.find((object) => object.userData.part === 'head:1')!;
  track.updateMatrixWorld(true);
  const expected = new THREE.Vector3(0.75, -2.12, 1).normalize();
  const headAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
  const lensAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(lens.getWorldQuaternion(new THREE.Quaternion()));
  assert.ok(headAxis.dot(expected) > 1 - 1e-6);
  assert.ok(lensAxis.dot(expected) > 1 - 1e-6);
  const rail = track.children.find((object) => object.userData.part === 'track')!;
  assert.equal(rail.rotation.y, Math.PI / 2);
});

test('semantic-only room resolves ownership without implicit surfaces or synthesized walls', () => {
  const rooms = [{
    id: 'main_corridor', name: '主走廊', x: 5.7, z: 4.925, width: 3, depth: 1.25,
    height: 2.8, type: 'public' as const, semantic_only: true, boundary_count: 4,
  }];
  const noImplicitSurfaces = buildScene({ rooms, walls: [], elements: [] });
  assert.equal(noImplicitSurfaces.index.rooms.main_corridor.id, 'main_corridor');
  assert.equal(noImplicitSurfaces.exportRoot.getObjectByName('floor:main_corridor'), undefined);
  assert.equal(noImplicitSurfaces.exportRoot.getObjectByName('ceiling:main_corridor'), undefined);
  assert.equal(noImplicitSurfaces.report.rooms, 0);
  assert.equal(noImplicitSurfaces.report.ceilings, 0);
  assert.equal(noImplicitSurfaces.report.walls, 0);

  const explicitFloor = buildScene({
    rooms,
    walls: [],
    elements: [{
      type: 'floor_region', id: 'main_corridor_floor',
      points: [{ x: 4.2, z: 4.3 }, { x: 7.2, z: 4.3 }, { x: 7.2, z: 5.55 }, { x: 4.2, z: 5.55 }],
    }],
  });
  assert.ok(explicitFloor.index.floorMeshes.some((mesh) => mesh.userData.objectId === 'main_corridor_floor'));
});

test('shared SceneBuilder uses meter UVs and stable floor metadata for rooms and floor regions', () => {
  const rooms = [
    { id: 'master_bedroom', name: '主卧', x: 2, z: 2, width: 4, depth: 4, height: 2.8, type: 'private' as const, boundary_count: 4 },
    { id: 'bedroom_nw', name: '西北卧', x: 7, z: 2, width: 4, depth: 4, height: 2.8, type: 'private' as const, boundary_count: 4 },
    { id: 'bedroom_se', name: '东南卧', x: 12, z: 2, width: 4, depth: 4, height: 2.8, type: 'private' as const, boundary_count: 4 },
    { id: 'study', name: '书房', x: 2, z: 8, width: 4, depth: 3, height: 2.8, type: 'private' as const, boundary_count: 4 },
  ];
  const result = buildScene({
    rooms,
    walls: [],
    elements: [
      { type: 'floor_region', id: 'corridor_floor', points: [{ x: 0, z: 5 }, { x: 4, z: 5 }, { x: 4, z: 6 }, { x: 0, z: 6 }] },
      { type: 'floor_region', id: 'main_corridor_floor', points: [{ x: 4, z: 5 }, { x: 8, z: 5 }, { x: 8, z: 6 }, { x: 4, z: 6 }], follow: 'master_bedroom' },
      { type: 'floor_region', id: 'entry_garden_floor', points: [{ x: 10, z: 0 }, { x: 14, z: 0 }, { x: 14, z: 2 }, { x: 10, z: 2 }] },
    ],
  });
  const floors = result.index.floorMeshes;
  assert.deepEqual(floors.filter((mesh) => mesh.userData.type === 'floor').map((mesh) => mesh.userData.roomId), rooms.map((room) => room.id));
  for (const mesh of floors.filter((candidate) => candidate.userData.type === 'floor')) {
    const uv = mesh.geometry.getAttribute('uv');
    let maxU = -Infinity; let maxV = -Infinity;
    for (let i = 0; i < uv.count; i++) { maxU = Math.max(maxU, uv.getX(i)); maxV = Math.max(maxV, uv.getY(i)); }
    const room = rooms.find((candidate) => candidate.id === mesh.userData.roomId)!;
    assert.ok(Math.abs(maxU - room.width) < 1e-6);
    assert.ok(Math.abs(maxV - room.depth) < 1e-6);
  }
  assert.deepEqual(floors.filter((mesh) => mesh.userData.type === 'floor_region').map((mesh) => mesh.userData.objectId), ['corridor_floor', 'main_corridor_floor', 'entry_garden_floor']);
  assert.equal(floors.find((mesh) => mesh.userData.objectId === 'main_corridor_floor')?.userData.follow, 'master_bedroom');
});

test('shared SceneBuilder restores HEAD room-local rounded contours for floor and ceiling', () => {
  const result = buildScene({
    rooms: [{
      id: 'rounded_room', name: 'Rounded room', x: 2, z: 5, width: 4, depth: 10, height: 2.8,
      type: 'private', boundary_count: 4,
      // Input points and arc centers are absolute layout coordinates.
      points: [
        { x: 0, z: 0 },
        { x: 4, z: 0 },
        { x: 4, z: 10 },
        { x: 0, z: 9.8, radius: 0.2, cx: 0.2, cz: 9.6 },
      ],
    }],
    walls: [],
    elements: [],
  });
  const floor = result.index.floorMeshes.find((mesh) => mesh.userData.objectId === 'floor:rounded_room')!;
  const ceiling = result.index.ceilingMeshes.find((mesh) => mesh.userData.objectId === 'ceiling:rounded_room')!;
  floor.updateMatrixWorld(true);
  ceiling.updateMatrixWorld(true);
  const floorWorldBbox = new THREE.Box3().setFromObject(floor);
  const ceilingWorldBbox = new THREE.Box3().setFromObject(ceiling);
  assert.ok(Math.abs(floorWorldBbox.min.x - 0) < 1e-6 && Math.abs(floorWorldBbox.max.x - 4) < 1e-6);
  assert.ok(Math.abs(floorWorldBbox.min.z - 0) < 1e-6 && Math.abs(floorWorldBbox.max.z - 10) < 1e-6);
  assert.equal(ceilingWorldBbox.min.x, floorWorldBbox.min.x, 'ceiling must share floor world x bounds');
  assert.equal(ceilingWorldBbox.max.x, floorWorldBbox.max.x, 'ceiling must share floor world x bounds');
  assert.equal(ceilingWorldBbox.min.z, floorWorldBbox.min.z, 'ceiling must share floor world z bounds');
  assert.equal(ceilingWorldBbox.max.z, floorWorldBbox.max.z, 'ceiling must share floor world z bounds');
  assert.ok(Math.abs(floorWorldBbox.min.y - 0.005) < 1e-6);
  assert.ok(Math.abs(ceilingWorldBbox.min.y - (2.8 - 0.005)) < 1e-6);

  const floorPosition = floor.geometry.getAttribute('position') as THREE.BufferAttribute;
  const localBbox = new THREE.Box3().setFromBufferAttribute(floorPosition);
  assert.ok(Math.abs(localBbox.min.x + 2) < 1e-6 && Math.abs(localBbox.max.x - 2) < 1e-6);
  assert.ok(Math.abs(localBbox.min.y + 5) < 1e-6 && Math.abs(localBbox.max.y - 5) < 1e-6);
  for (let i = 0; i < floorPosition.count; i++) {
    assert.ok(!(Math.abs(floorPosition.getX(i) + 2) < 1e-6 && Math.abs(floorPosition.getY(i) + 4.8) < 1e-6), 'rounded corner must replace the sharp vertex');
  }
  assert.ok(floor.geometry.index && floor.geometry.index.count > 0, 'rounded contour must be triangulated');
  const triangleArea = (geometry: THREE.BufferGeometry): number => {
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const index = geometry.index!;
    let area = 0;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i); const b = index.getX(i + 1); const c = index.getX(i + 2);
      area += Math.abs((position.getX(b) - position.getX(a)) * (position.getY(c) - position.getY(a)) - (position.getY(b) - position.getY(a)) * (position.getX(c) - position.getX(a))) / 2;
    }
    return area;
  };
  assert.ok(Math.abs(triangleArea(floor.geometry) - 39.5906) < 1e-3, 'rounded area must match the shared contour');
  assert.ok(Math.abs(triangleArea(floor.geometry) - triangleArea(ceiling.geometry)) < 1e-9, 'floor and ceiling areas must match');
  assert.notEqual(floor.geometry.constructor.name, 'PlaneGeometry', 'rounded floor must not be a rectangle plane');
  assert.notEqual(ceiling.geometry.constructor.name, 'PlaneGeometry', 'rounded ceiling must not be a rectangle plane');
  assert.notEqual(floor.geometry, ceiling.geometry, 'floor and ceiling may use separate geometry instances');
  const floorUv = floor.geometry.getAttribute('uv');
  for (let i = 0; i < floorUv.count; i++) {
    assert.ok(Number.isFinite(floorUv.getX(i)) && Number.isFinite(floorUv.getY(i)));
  }
});

test('shared SceneBuilder builds rooms, split walls, overlays, ceiling zones, and furniture', () => {
  const elements: SceneElement[] = [
    { type: 'wall', id: 'wall:test', x1: 0, z1: 0, x2: 4, z2: 0, openings: [{ id: 'door', type: 'door', x: 2, z: 0, width: 1, height: 2 }] , thickness: 0.12, line_datum: 'centerline'},
    { type: 'floor_region', id: 'floor:overlay', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }] },
    // wall_run 与 model-geometry 墙一视同仁（2026-11-29 阶段 1）：thickness/line_datum 必填。
    { type: 'wall_run', id: 'run', points: [{ x: 0, z: 1 }, { x: 2, z: 1 }], height: 2.4, thickness: 0.12, line_datum: 'centerline' },
  ];
  const result = buildScene({
    rooms: [{ id: 'room', name: 'Room', x: 2, z: 2, width: 4, depth: 4, height: 2.8, type: 'public', boundary_count: 4 }],
    walls: [{ id: 'wall:test', x1: 0, z1: 0, x2: 4, z2: 0, height: 2.8 }],
    elements,
    ceilingZones: [{ id: 'drop', room: 'room', type: 'drop', thickness: 0.12, area: [0.5, 0.5, 2.5, 2.5] }],
    furnishings: { room: [{ type: 'bed_150', x: 2, z: 2, rotation: 90, support: { kind: 'floor' } }, { type: 'not-a-fixture', x: 1, z: 1 }] },
  });

  assert.equal(result.scene.getObjectByName('HOUSE_EXPORT'), result.exportRoot);
  assert.equal(result.scene.getObjectByName('HOUSE_VIEW_ONLY'), result.viewOnlyRoot);
  assert.equal(result.index.rooms.room.id, 'room');
  assert.equal(result.index.floorMeshes[0], result.exportRoot.getObjectByName('floor:room'));
  assert.equal(result.index.furnitureMeshes[0], result.exportRoot.getObjectByName('furniture:room:bed_150:0'));
  assert.equal(result.report.rooms, 1);
  assert.equal(result.report.ceilings, 1);
  assert.equal(result.report.walls, 2);
  assert.equal(result.report.ceilingZones, 1);
  assert.equal(result.report.furniture, 1);
  // not-a-fixture 无 DIMS、无配方：2026-11-16 DDD 模型约束起在解算器即失败（无尺寸），
  // 进 placementDiagnostics（定位失败通道），不再是「解出后无配方」的 skippedFurniture。
  assert.deepEqual(result.report.skippedFurniture, []);
  assert.ok(result.report.placementDiagnostics.some((line) => line.includes('not-a-fixture') && line.includes('no width/depth')),
    `not-a-fixture 须因无 DIMS 进 placementDiagnostics，实得：${JSON.stringify(result.report.placementDiagnostics)}`);
  assert.equal(result.index.curtains.size, 0);
  assert.equal(result.index.curtainRuns.size, 0);
  assert.equal(result.index.lintels.get('wall:test')?.length, 1);
  assert.ok(result.index.doorMeshes.some((object) => object.userData.objectId === 'door'));
  for (const object of result.index.doorMeshes) assert.equal(object.parent, result.exportRoot);
  for (const object of result.index.lintels.get('wall:test') ?? []) assert.equal(object.parent, result.exportRoot);

  const wallObjects: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => { if (object.userData.type === 'wall') wallObjects.push(object); });
  assert.deepEqual(wallObjects.map((object) => object.userData.objectId), ['wall:test:0', 'wall:test:1']);
  const furniture = result.exportRoot.getObjectByName('furniture:room:bed_150:0');
  assert.ok(furniture);
  assert.deepEqual(furniture.position.toArray(), [2, 0, 2]);
  assert.equal(furniture.userData.exportName, 'furniture:room:bed_150:0');

  const ceilingSolids: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => { if (object.userData.type === 'ceiling_zone_solid') ceilingSolids.push(object); });
  assert.equal(ceilingSolids.length, 5);
  assert.equal(ceilingSolids[0].userData.roomId, 'room');
  // 2026-12-15：wall_run 未声明 color/roughness 时保持默认漆色与 0.85（旧行为不变）。
  const runMesh = result.index.wallMeshes.find((mesh) => mesh.userData.objectId === 'run:0');
  assert.ok(runMesh);
  const runMaterial = runMesh.material as THREE.MeshStandardMaterial;
  assert.equal(runMaterial.color.getHexString(), 'f7f5ef');
  assert.equal(runMaterial.roughness, 0.85);
});

test('demolish walls are not rendered in the 3D scene', () => {
  const result = buildScene({
    rooms: [],
    walls: [
      { id: 'wall:keep', x1: 0, z1: 0, x2: 2, z2: 0, height: 2.8 },
      { id: 'wall:demo', x1: 0, z1: 1, x2: 2, z2: 1, height: 2.8 },
    ],
    elements: [
      { type: 'wall', id: 'wall:keep', x1: 0, z1: 0, x2: 2, z2: 0, thickness: 0.12, line_datum: 'centerline' },
      { type: 'wall', id: 'wall:demo', x1: 0, z1: 1, x2: 2, z2: 1, thickness: 0.12, line_datum: 'centerline', demolish: true },
    ],
  });
  // 待拆除墙不进渲染：拆改算量视图看拆除后的打通状态。
  assert.equal(result.report.walls, 1);
  assert.ok(result.index.wallMeshes.some((mesh) => mesh.userData.objectId === 'wall:keep'));
  assert.ok(!result.index.wallMeshes.some((mesh) => mesh.userData.objectId === 'wall:demo'));
  // 墙仍保留在 wallSegments 索引内（挂载/定位宿主不受影响）。
  assert.ok(result.index.wallSegments.has('wall:demo'));
});

test('wall-facing UVs use meters so 600×1200 tile scale survives normalized wall geometry', () => {
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [{ type: 'wall', id: 'wall:tile-scale', x1: 0, z1: 0, x2: 2.4, z2: 0, thickness: 0.12, line_datum: 'centerline' }],
  });
  const wall = result.index.wallMeshes.find((mesh) => mesh.userData.objectId === 'wall:tile-scale');
  assert.ok(wall, 'wall should be built');
  const geometry = wall.geometry;
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const broadFaceUvs: Array<[number, number]> = [];
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getZ(i)) > 0.5) broadFaceUvs.push([uv.getX(i), uv.getY(i)]);
  }
  assert.equal(broadFaceUvs.length, 8, 'both broad wall faces should have four UV vertices');
  const span = (axis: 0 | 1) => Math.max(...broadFaceUvs.map((point) => point[axis])) - Math.min(...broadFaceUvs.map((point) => point[axis]));
  assert.ok(Math.abs(span(0) - 2.4) < 1e-5, 'horizontal UV span should equal wall length in meters');
  assert.ok(Math.abs(span(1) - 3) < 1e-5, 'vertical UV span should equal default wall height in meters');
});

test('shared SceneBuilder keeps long furniture child names bounded and role-readable', () => {
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [],
    furnishings: {
      kitchen: [
        { type: 'sink', x: 9.5, z: 0.3, support: { kind: 'inset', host: 'kitchen.cabinet_run_north_east', surface: 0.89 } },
        { type: 'gas_stove', x: 10.5, z: 1.18, support: { kind: 'inset', host: 'kitchen.cabinet_run_north_east', surface: 0.89 } },
        { type: 'dishwasher', x: 8.8, z: 0.3, support: { kind: 'floor' } },
      ],
    },
  });
  const children: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => {
    if (object.userData.part && object.parent?.userData.type === 'furniture') children.push(object);
  });
  assert.ok(children.length > 0);
  assert.equal(new Set(children.map((child) => child.name)).size, children.length);
  assert.ok(children.every((child) => child.name.length <= 63));
  assert.ok(children.some((child) => child.name.includes(':part=') && child.name.endsWith(':role=hardware'))); // sink 龙头 hardware（2026-12-17 盆体改不锈钢后不再有 ceramic）
  assert.ok(children.some((child) => child.name.includes(':part=') && child.name.endsWith(':role=fixture_metal')));
  assert.ok(children.filter((child) => child.userData.materialRole && child.userData.materialRole !== 'body' && child.name.length > 63 - 1).every((child) => child.name.includes(':role=')));
  assert.ok(children.some((child) => child.userData.materialRole === 'body' && !child.name.includes(':role=body')));
  assert.ok(children.every((child) => child.name.startsWith('furniture:kitchen:')));
  assert.ok(result.exportRoot.getObjectByName('furniture:kitchen:sink:0'));
  assert.ok(result.exportRoot.getObjectByName('furniture:kitchen:gas_stove:1'));
  assert.ok(result.exportRoot.getObjectByName('furniture:kitchen:dishwasher:2'));
});

test('shared SceneBuilder places towel_set with stable metadata and local bounds', () => {
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [],
    furnishings: { master_bath: [{ type: 'towel_set', x: 0.24, z: 2.23, rotation: 90, support: { kind: 'wall', bottom: 0.825 } }] },
  });
  const towelSet = result.exportRoot.getObjectByName('furniture:master_bath:towel_set:0');
  assert.ok(towelSet);
  assert.deepEqual(towelSet.position.toArray(), [0.24, 0, 2.23]);
  const parts: THREE.Object3D[] = [];
  towelSet.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.deepEqual(parts.map((object) => ({ part: object.userData.part, materialRole: object.userData.materialRole })), [
    { part: 'towel-bar', materialRole: 'hardware' },
    { part: 'towel', materialRole: 'fabric' },
  ]);
  towelSet.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(towelSet);
  assert.ok(Math.abs(box.min.x - 0.21) < 1e-6);
  assert.ok(Math.abs(box.max.x - 0.27) < 1e-6);
  assert.ok(Math.abs(box.min.z - 2.005) < 1e-6);
  assert.ok(Math.abs(box.max.z - 2.455) < 1e-6);
});

test('shared SceneBuilder deduplicates placed toilet and washer geometry against plumbing points', () => {
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [],
    furnishings: {
      master_bath: [{ type: 'toilet', x: 2.3, z: 1.5, support: { kind: 'floor' } }],
      balcony: [{ type: 'washer', x: 5.95, z: 1.5, support: { kind: 'floor' } }],
    },
    plumbing: [
      { id: 'toilet-point', room: 'master_bath', type: 'toilet', x: 2.6, z: 1.5 },
      { id: 'washer-point', room: 'balcony', type: 'washer', x: 5.6, z: 1.5, height: 0.8 },
      { id: 'faucet-point', room: 'master_bath', type: 'faucet', x: 2.6, z: 1.5, height: 0.8 },
    ],
  });
  assert.equal(result.report.furniture, 2);
  assert.equal(result.report.plumbing, 1);
  assert.deepEqual(result.report.skippedPlumbing, [
    'toilet-point:furnishing:master_bath:toilet',
    'washer-point:furnishing:balcony:washer',
  ]);
  assert.equal(result.index.plumbing.has('plumbing:toilet-point'), false);
  assert.equal(result.index.plumbing.has('plumbing:washer-point'), false);
  assert.equal(result.index.plumbing.has('plumbing:faucet-point'), true);
  assert.ok(result.exportRoot.getObjectByName('furniture:master_bath:toilet:0'));
  assert.ok(result.exportRoot.getObjectByName('furniture:balcony:washer:0'));
});

test('shared SceneBuilder preserves legacy opening geometry and wall export metadata', () => {
  const result = buildScene({
    rooms: [{ id: 'tall', name: 'Tall', x: 0, z: 0, width: 8, depth: 4, height: 3.2, type: 'public', boundary_count: 4 }],
    walls: [
      { id: 'wall:doors', x1: 0, z1: 0, x2: 8, z2: 0, height: 3.2, thickness: 0.12, line_datum: 'centerline', rooms: ['tall', 'hall'], openings: [
        { id: 'swing', type: 'door', x: 2, z: 0, width: 1, height: 2, swing: 'inward', hinge: 'start' },
        { id: 'd_elev', type: 'door', x: 5, z: 0, width: 2, height: 2.2 },
        { id: 'slide', type: 'sliding_door', x: 7, z: 0, width: 1, height: 2 },
      ] },
    ],
    elements: [{ type: 'wall', id: 'wall:doors', x1: 0, z1: 0, x2: 8, z2: 0, thickness: 0.12, line_datum: 'centerline', rooms: ['tall', 'hall'], openings: [
      { id: 'swing', type: 'door', x: 2, z: 0, width: 1, height: 2, swing: 'inward', hinge: 'start' },
      { id: 'd_elev', type: 'door', x: 5, z: 0, width: 2, height: 2.2 },
      { id: 'slide', type: 'sliding_door', x: 7, z: 0, width: 1, height: 2 },
    ] }],
    ceilingZones: [{ id: 'tall-drop', room: 'tall', type: 'drop', thickness: 0.2, area: [0, 0, 2, 2] }],
  });

  const byId = (id: string) => result.exportRoot.getObjectByName(id)!;
  const swing = byId('swing') as THREE.Mesh;
  assert.ok(Math.abs(swing.position.x - 1.5) < 1e-9);
  assert.ok(Math.abs(swing.position.z + 0.5) < 1e-9);
  assert.equal(swing.rotation.y, Math.PI / 2);
  assert.equal(byId('swing:frame:left').userData.wallType, 'interior');
  // 2026-12-02 业主裁定删推拉门实心板：sliding_door 洞口不再补实心棕色板（doorMat），
  // 只留玻璃扇渲染；此处断言实心板对象不存在。
  assert.equal(result.exportRoot.getObjectByName('slide'), undefined);

  const elevatorIds = ['d_elev:panel:left', 'd_elev:panel:right', 'd_elev:seam', 'd_elev:frame:left', 'd_elev:frame:right', 'd_elev:frame:top'];
  for (const id of elevatorIds) {
    const object = byId(id) as THREE.Mesh;
    assert.equal(object.userData.objectId, id);
    assert.equal(object.userData.wallType, 'interior');
  }
  assert.equal((byId('d_elev:panel:left') as THREE.Mesh).geometry.getAttribute('position').count, 24);
  assert.equal((byId('d_elev:seam') as THREE.Mesh).geometry.getAttribute('position').count, 24);

  const walls: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => { if (object.userData.type === 'wall') walls.push(object); });
  assert.deepEqual(walls.map((object) => object.userData.objectId), ['wall:doors:0', 'wall:doors:1', 'wall:doors:2', 'wall:doors:3']);
  for (const wall of walls) {
    assert.equal(wall.userData.wallType, 'interior');
    assert.equal(wall.userData.exportName, `${wall.userData.objectId}:room=tall|hall`);
    assert.equal(wall.name, `${wall.userData.objectId}:room=tall|hall`);
  }

  const slab = result.exportRoot.getObjectByName('ceiling:tall-drop:slab:0');
  assert.ok(slab);
  assert.equal((slab as THREE.Mesh).position.y, 3.2 - 0.2 + 0.002);
});

// 2026-12-10 薄窗帘盒：声明 bottom 的 CeilingZone 板面/侧壁/skirt 同走完成面盒底，
// 不声明时行为与改前完全一致（上方 tall-drop 回归即隐含验证）。
test('shared SceneBuilder renders a thin ceiling zone at its declared bottom (bottom=2.049)', () => {
  const result = buildScene({
    rooms: [{ id: 'tall', name: 'Tall', x: 0, z: 0, width: 8, depth: 4, height: 2.904, type: 'private', boundary_count: 4 }],
    walls: [],
    elements: [],
    ceilingZones: [{ id: 'bay-thin', room: 'tall', type: 'drop', thickness: 0.1, bottom: 2.049, host_top: 2.149, area: [0, 0, 2, 2] }],
  });
  const slab = result.exportRoot.getObjectByName('ceiling:bay-thin:slab:0') as THREE.Mesh | undefined;
  assert.ok(slab, '薄盒板面必须生成');
  // 板面 = 完成面盒底 + SLAB_EPS(0.002)，不是房间板高 2.904−0.10+0.002。
  assert.ok(Math.abs(slab!.position.y - (2.049 + 0.002)) < 1e-9, `slab y=${slab!.position.y}`);
  // skirt 中心 = 盒顶(2.149) − 厚度/2 = 2.099，完整覆盖 2.049..2.149。
  const skirts: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => { if ((object as THREE.Mesh).userData?.part === 'skirt') skirts.push(object); });
  assert.ok(skirts.length >= 4, '薄盒四条裙边必须生成');
  for (const skirt of skirts) assert.ok(Math.abs(skirt.position.y - 2.099) < 1e-9, `skirt y=${skirt.position.y}`);
});

test('shared SceneBuilder renders d_kit_balc as thermal-break glass door (2026-12-17)', () => {
  const layout = resolveLayout(load(readTextFile('config/layout/model-geometry.yaml', 'utf8')) as never);
  const wall = layout.walls.find((candidate) => candidate.id === 'w_kit_balc_door');
  assert.ok(wall);
  const opening = wall.openings?.find((candidate) => candidate.id === 'd_kit_balc');
  assert.ok(opening);
  assert.equal((opening as { door_style?: string }).door_style, 'thermal_break_glass');
  assert.equal(opening.width, 0.82); assert.equal(opening.height, 2.4);
  assert.equal(opening.swing, 'inward'); assert.equal(opening.hinge, 'start');
  const element = { type: 'wall' as const, id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, height: wall.height, thickness: wall.thickness, line_datum: wall.line_datum, openings: wall.openings };
  const result = buildScene({ rooms: layout.rooms, walls: [wall], elements: [element] });
  assert.ok(result.exportRoot.getObjectByName('d_kit_balc:thermal-break'), '断桥铝框扇');
  assert.ok(result.exportRoot.getObjectByName('d_kit_balc:thermal-break:glass'), '通透玻璃');
  assert.equal(result.exportRoot.getObjectByName('d_kit_balc'), undefined, '不得渲染普通白扇/木门 panel');
});

test('shared SceneBuilder renders d_mbath as a 37 folding door, closed twin leaves (2026-12-17)', () => {
  const layout = resolveLayout(load(readTextFile('config/layout/model-geometry.yaml', 'utf8')) as never);
  const wall = layout.walls.find((candidate) => candidate.id === 'w_mbath_south');
  assert.ok(wall);
  const opening = wall.openings?.find((candidate) => candidate.id === 'd_mbath');
  assert.ok(opening);
  assert.equal(opening.type, 'door');
  assert.equal((opening as { door_style?: string }).door_style, 'folding_37', 'd_mbath 定型三七折叠门');
  assert.equal((opening as { door_fold_small_ratio?: number }).door_fold_small_ratio, 0.3);
  assert.equal(opening.swing, 'inward');
  assert.equal(opening.hinge, 'end');
  assert.equal(opening.room, 'master_bath');
  assert.equal(parseOverlayFiles().elements.find((candidate) => candidate.id === 'mbath_single_pocket_door'), undefined);
  const element = {
    type: 'wall' as const,
    id: wall.id,
    x1: wall.x1,
    z1: wall.z1,
    x2: wall.x2,
    z2: wall.z2,
    height: wall.height,
    thickness: wall.thickness,
    line_datum: wall.line_datum,
    openings: wall.openings,
  };
  const result = buildScene({ rooms: layout.rooms, walls: [wall], elements: [element] });
  assert.equal(result.index.singlePocketDoorGroups.size, 0, '口袋门元素退场后无口袋门分组');
  result.exportRoot.updateMatrixWorld(true);
  // 闭合态双扇：小扇在合页（东）侧约 237mm、大扇约 553mm，合计占满 790 占位宽，贴墙线 z=2.6025。
  const boxes = (['small', 'big'] as const).map((part) => {
    const leaf = result.exportRoot.getObjectByName(`d_mbath:folding:${part}`) as THREE.Mesh;
    assert.ok(leaf, `三七折叠门应渲染 ${part} 扇`);
    assert.ok(result.exportRoot.getObjectByName(`d_mbath:folding:${part}:glass`), `${part} 扇应有油砂玻璃`);
    return new THREE.Box3().setFromObject(leaf);
  });
  assert.ok(result.exportRoot.getObjectByName('d_mbath:folding:handle:in'), '磁吸锁把手（内侧）');
  const [smallBox, bigBox] = boxes as [THREE.Box3, THREE.Box3];
  assert.ok(Math.abs((smallBox.max.x - smallBox.min.x) - 0.237) < 1e-3, `小扇宽应约 0.237，实际 ${smallBox.max.x - smallBox.min.x}`);
  assert.ok(Math.abs((bigBox.max.x - bigBox.min.x) - 0.553) < 1e-3, `大扇宽应约 0.553，实际 ${bigBox.max.x - bigBox.min.x}`);
  assert.ok(smallBox.min.x >= bigBox.max.x - 1e-3, '小扇应在东（合页侧）、大扇在西');
  assert.ok(Math.abs(smallBox.max.x - 1.9504) < 1e-3, `东端应贴成品切口东沿 x≈1.9504（洞口东沿 1.9704 内收框厚），实际 ${smallBox.max.x}`);
  for (const box of boxes) {
    assert.ok(Math.abs((box.min.z + box.max.z) / 2 - 2.6025) < 0.02, `闭合双扇应贴墙线 z=2.6025，实际中心 ${(box.min.z + box.max.z) / 2}`);
    assert.ok(Math.abs(box.max.y - 2.1) < 1e-3, `门扇高应 2.1，实际 ${box.max.y}`);
  }
});

test('shared SceneBuilder 用完成态切口补实成品门周围，不再描毛坯洞口', () => {
  const layout = resolveLayout(load(readTextFile('config/layout/model-geometry.yaml', 'utf8')) as never);
  const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());
  const result = buildScene({ rooms: layout.rooms, walls: layout.walls, elements, furnishings: {},
  // 2026-12-09 合入客卫分支：场景里有客卫三联动门（带台阶）与壁龛，缺 plumbing / pointWalls 会 fail-closed。
  pointWalls: buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} }).pointWalls,
  plumbing: load(readFileSync('config/plumbing.yaml', 'utf8')) as any, });
  result.exportRoot.updateMatrixWorld(true);

  // d_bnw 毛坯洞口 x=4.7055..5.6855；成品门框切口 x=4.8355..5.6855、顶 2.25（2026-12-14 门扇高 2.2）。
  // 原锁侧回填中心 (4.7705, 1.0) 与 2026-12-14 后的门头回填中心 (5.1955, 2.3475) 都必须落在连续墙实体里；
  // 门头切口由 2.05 抬到 2.25 后原探针 y=2.2 已落入洞口，随回填中心上移。
  const sidePoint = new THREE.Vector3(4.7705, 1.0, 4.0525);
  const headerPoint = new THREE.Vector3(5.1955, 2.3475, 4.0525);
  const wallSolids = [...result.index.wallMeshes, ...(result.index.lintels.get('w_nw_south') ?? [])];
  const sideWall = wallSolids.find((mesh) => new THREE.Box3().setFromObject(mesh).containsPoint(sidePoint));
  const headerWall = wallSolids.find((mesh) => new THREE.Box3().setFromObject(mesh).containsPoint(headerPoint));
  assert.ok(sideWall, 'd_bnw 锁侧原回填位置必须有墙实体');
  assert.ok(headerWall, 'd_bnw 门头原回填位置必须有墙实体');
  const sideBox = new THREE.Box3().setFromObject(sideWall);
  assert.ok(Math.abs(sideBox.max.x - 4.8355) < 1e-6, `锁侧墙应补到成品门框切口 x=4.8355，实际 ${sideBox.max.x}`);
  assert.ok(Math.abs(sideBox.min.y) < 1e-6 && Math.abs(sideBox.max.y - 2.905) < 1e-6);

  let infillCount = 0;
  result.exportRoot.traverse((object) => { if (object.userData?.type === 'door_infill') infillCount++; });
  assert.equal(infillCount, 0, '正常场景不得再生成 door_infill');
});

test('shared SceneBuilder exports the R8 north wardrobe 950 with real hinged doors and declared dimensions', () => {
  const fixture = buildFixture('master_north_wall_wardrobe_950');
  assert.ok(fixture, 'missing master_north_wall_wardrobe_950 recipe');
  fixture.updateMatrixWorld(true);
  const closedBox = new THREE.Box3().setFromObject(fixture);
  assert.ok(Math.abs(closedBox.max.x - closedBox.min.x - 0.95) < 1e-6);
  assert.ok(Math.abs(closedBox.max.z - closedBox.min.z - 0.58) < 1e-6, `closed wardrobe full mesh depth=${closedBox.max.z - closedBox.min.z}`);
  assert.ok(Math.abs(closedBox.max.y - closedBox.min.y - 2.80) < 1e-6);
  assert.ok(Math.abs(closedBox.max.y - 2.80) < 1e-6, `wardrobe top must align with the 2.80m room clear height: ${closedBox.max.y}`);
  const roots: THREE.Object3D[] = [];
  fixture.traverse((object) => { if (object.userData.materialRole === 'door_root') roots.push(object); });
  assert.equal(roots.length, 3);
  assert.deepEqual(roots.map((root) => [root.userData.doorIndex, root.userData.hingeSide, root.userData.state, root.userData.openLimitDeg]), [[0, 'left', 'closed', 95], [1, 'right', 'closed', 95], [2, 'right', 'closed', 95]]);
  const closedDoorBoxes = roots.map((root) => new THREE.Box3().setFromObject(root));
  assert.ok(closedDoorBoxes.every((box) => box.max.z > 0.25), 'north wardrobe doors must face south/+z');
  setNorthWallWardrobe950DoorState(fixture, 'open', 0);
  fixture.updateMatrixWorld(true);
  assert.ok(Math.abs(roots[0].rotation.y) > THREE.MathUtils.degToRad(90));
  assert.equal(roots[0].userData.rotationDeg, -95);
  const openBox = new THREE.Box3().setFromObject(roots[0]);
  assert.notDeepEqual(openBox.min.toArray(), closedDoorBoxes[0].min.toArray());
  assert.ok(openBox.max.z > closedDoorBoxes[0].max.z, 'left north wardrobe door opens toward +z');
  assert.equal(getNorthWallWardrobe950DoorAabb(roots[0]).max.z, openBox.max.z);
  setNorthWallWardrobe950DoorState(fixture, 'closed');
});

function strictBoxIntersects(a: THREE.Box3, b: THREE.Box3, epsilon = 1e-6): boolean {
  return a.min.x < b.max.x - epsilon && a.max.x > b.min.x + epsilon
    && a.min.y < b.max.y - epsilon && a.max.y > b.min.y + epsilon
    && a.min.z < b.max.z - epsilon && a.max.z > b.min.z + epsilon;
}

function boxClearance(a: THREE.Box3, b: THREE.Box3): number {
  const dx = Math.max(a.min.x - b.max.x, b.min.x - a.max.x, 0);
  const dy = Math.max(a.min.y - b.max.y, b.min.y - a.max.y, 0);
  const dz = Math.max(a.min.z - b.max.z, b.min.z - a.max.z, 0);
  return Math.hypot(dx, dy, dz);
}

function furnitureByType(result: ReturnType<typeof buildCliHouseScene>, type: string): THREE.Group {
  const object = result.index.furnitureMeshes.find((candidate) => candidate.userData.furnishingType === type);
  assert.ok(object, `missing SceneBuilder furniture ${type}`);
  return object;
}

/** 同型多件时按稳定 id 取（两段北墙衣柜同为 master_north_wall_wardrobe_950）。 */
function furnitureByObjectId(result: ReturnType<typeof buildCliHouseScene>, objectId: string): THREE.Group {
  const object = result.index.furnitureMeshes.find((candidate) => candidate.userData.objectId === objectId);
  assert.ok(object, `missing SceneBuilder furniture ${objectId}`);
  return object;
}


test('R9 SceneBuilder master-bath-east-wall wardrobe follows inline width/depth edits (Codex blocking, PR #226)', () => {
  // 2026-12-02 晚：北墙两段衣柜按拆改拆除，本断言改锚主卫东墙西脸单段衣柜 mb.wardrobe_mbath_east
  // （行内声明：w_mbath_east 西脸，along 3.2975，width 2.049 / depth 0.60 / cabinetHeight 2.90；
  // 配方 master_north_wall_wardrobe_950 为 0.95×2.80×0.58，SceneBuilder 按行内/配方比缩放）。
  // 旧实现只在 FURNITURE_DIMS 有条目时缩放；参数化件改宽深后定位/DXF
  // 用新尺寸、3D 仍保持配方尺寸且无诊断。现分母取实测包络，无第二份尺寸源。
  // 改后值取收窄（width 0.88 / depth 0.50，总高随声明 2.90）：中心 x = 2.7755（墙中线）
  // − 0.125（半墙厚）− 0.0（clearance）− 0.25（半深）= 2.4005；中心 z = −0.27（墙北端）
  // + 3.2975（沿位）= 3.0275，AABB x[2.1505,2.6505] z[2.5875,3.4675]，总高 2.90。
  const tmp = mkdtempSync(join(tmpdir(), 'mb-wardrobe-parametric-'));
  try {
    const housePath = join(tmp, 'house.yaml');
    const mutated = readFileSync('config/house.yaml', 'utf8')
      .replace('width: 1.449, depth: 0.60, cabinetHeight: 2.50', 'width: 0.88, depth: 0.50, cabinetHeight: 2.50');
    assert.ok(mutated.includes('width: 0.88, depth: 0.50'), 'must mutate the wardrobe declaration');
    writeFileSync(housePath, mutated, 'utf8');
    const result = buildCliHouseScene('config/layout/model-geometry.yaml', housePath);
    result.exportRoot.updateMatrixWorld(true);
    const cabinet = furnitureByObjectId(result, 'mb.wardrobe_mbath_east');
    assert.ok(Math.abs(cabinet.position.x - 2.4005) < 1e-6, `cabinet center x=${cabinet.position.x}`);
    assert.ok(Math.abs(cabinet.position.z - 3.3275) < 1e-6, `cabinet center z=${cabinet.position.z}`);
    const box = new THREE.Box3().setFromObject(cabinet);
    assert.ok(Math.abs(box.min.x - 2.1505) < 1e-6 && Math.abs(box.max.x - 2.6505) < 1e-6, `cabinet AABB x[${box.min.x},${box.max.x}]`);
    assert.ok(Math.abs(box.min.z - 2.8875) < 1e-6 && Math.abs(box.max.z - 3.7675) < 1e-6, `cabinet AABB z[${box.min.z},${box.max.z}]`);
    assert.ok(Math.abs(box.min.y - 0) < 1e-6 && Math.abs(box.max.y - 2.50) < 1e-6, 'cabinet height must stay 2.50');
    assert.ok(Math.abs(cabinet.scale.x - 0.88 / 0.95) < 1e-6, `scale.x must be 0.88/0.95, got ${cabinet.scale.x}`);
    assert.ok(Math.abs(cabinet.scale.z - 0.50 / 0.58) < 1e-6, `scale.z must be 0.50/0.58, got ${cabinet.scale.z}`);
    assert.ok(Math.abs(cabinet.scale.y - 2.50 / 2.80) < 1e-6, `scale.y must be 2.50/2.80, got ${cabinet.scale.y}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('R11 SceneBuilder master-bath-east-wall wardrobe and every child part stay inside the west finish envelope', () => {
  const result = buildCliHouseScene();
  result.exportRoot.updateMatrixWorld(true);
  const cabinet = furnitureByObjectId(result, 'mb.wardrobe_mbath_east');
  const cabinetBox = new THREE.Box3().setFromObject(cabinet);
  // 2026-12-02 晚：北墙两段按拆改拆除，本断言改锚主卫东墙西脸单段衣柜——沿 w_mbath_east 西脸，
  // 中心 (2.3505, 3.0275)，包络 x[2.0505,2.6505] z[2.003,4.052]、高 2.90
  // （柜背 2.6505 落西完成面；西缘 2.0505 为前脸；北缘 2.003 离主卫南墙中线 0.5mm、南缘 4.052
  // 离墙端 0.5mm——原 z 2.00 穿南墙中线 2.5mm，verify-penetration 报 4 errors，见 house.yaml 注记）。
  // 零件仍按配方缩放（子件盒与整柜同包络），故逐件包络与整柜同值。
  assert.ok(Math.abs(cabinet.position.x - 2.3505) < 1e-6, `cabinet center x=${cabinet.position.x}`);
  assert.ok(Math.abs(cabinet.position.z - 3.3275) < 1e-6, `cabinet center z=${cabinet.position.z}`);
  assert.ok(Math.abs(cabinetBox.min.x - 2.0505) < 1e-6 && Math.abs(cabinetBox.max.x - 2.6505) < 1e-6, `cabinet AABB x[${cabinetBox.min.x},${cabinetBox.max.x}]`);
  assert.ok(Math.abs(cabinetBox.min.z - 2.603) < 1e-6 && Math.abs(cabinetBox.max.z - 4.052) < 1e-6, `cabinet AABB z[${cabinetBox.min.z},${cabinetBox.max.z}]`);
  const parts: THREE.Object3D[] = [];
  cabinet.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.deepEqual(parts.map((object) => object.userData.part), ['north-wardrobe-950-carcass', 'north-wardrobe-950-back-panel', 'north-wardrobe-950-concealed-pipe-chase', 'north-wardrobe-950-fixed-top-panel', 'north-wardrobe-950-plinth', 'north-wardrobe-950-shelf', 'north-wardrobe-950-hanging-rod', 'north-wardrobe-950-door-root-0', 'north-wardrobe-950-door-0', 'north-wardrobe-950-handle-0', 'north-wardrobe-950-hinge-0', 'north-wardrobe-950-door-root-1', 'north-wardrobe-950-door-1', 'north-wardrobe-950-handle-1', 'north-wardrobe-950-hinge-1', 'north-wardrobe-950-door-root-2', 'north-wardrobe-950-door-2', 'north-wardrobe-950-handle-2', 'north-wardrobe-950-hinge-2']);
  for (const part of parts) {
    const box = new THREE.Box3().setFromObject(part);
    // 单段衣柜包络：东缘 2.6505（柜背，西完成面）、西缘 2.0505（前脸）、北界 2.003（贴主卫南墙，离中线 0.5mm）、南界 4.052（离墙端 0.5mm）。
    assert.ok(box.min.x >= 2.0505 - 1e-6, `${part.userData.part} crosses west edge: ${box.min.x}`);
    assert.ok(box.max.x <= 2.6505 + 1e-6, `${part.userData.part} crosses east edge (west finish face): ${box.max.x}`);
    assert.ok(box.min.z >= 2.603 - 1e-6, `${part.userData.part} crosses north end: ${box.min.z}`);
    assert.ok(box.max.z <= 4.052 + 1e-6, `${part.userData.part} crosses south end (wall end): ${box.max.z}`);
  }
});

test('R7 master-bath-east-wall wardrobe real-mesh collision check clears declared room obstacles and HVAC geometry', () => {
  const result = buildCliHouseScene(undefined, undefined, undefined, 'data/project-render-facts.json');
  const cabinet = furnitureByObjectId(result, 'mb.wardrobe_mbath_east');
  const obstacles = new Map<string, THREE.Object3D>();
  const door = result.exportRoot.getObjectByName('d_mb');
  assert.ok(door, 'missing d_mb open door mesh');
  obstacles.set('d_mb_open_leaf', door);
  for (const type of [
    'bed_180',
    'master_bedside_cabinet_350_north',
    'master_dressing_cabinet_600',   // 2026-12-12：南床头柜改三斗柜（master_bedside_cabinet_350_south 退场）
    'master_dressing_table',
    'dressing_stool',
  ]) obstacles.set(type, furnitureByType(result, type));
  for (const id of [
    'hvac:A2:anchor:indoor_master',
    'hvac:A2:terminal:supply_master',
    'hvac:A2:terminal:return_master',
  ]) {
    const object = result.index.hvac.all.get(id);
    assert.ok(object, `missing modeled HVAC obstacle ${id}`);
    obstacles.set(id, object);
  }
  // 2026-12-02 晚：北墙两段按拆改拆除，R7 主体改为主卫东墙西脸单段衣柜（950 recipe 缩放，
  // 三扇铰链门朝西/−x，叶宽约 0.63m）。
  // 钉两件事：① 闭合态整柜实 mesh 与各障碍无交叠且有正净距；② 每扇门（约 0.63m 宽、
  // 朝西开）的摆动扫掠盒（z 取叶幅、x 自前脸 2.0505 向西伸出叶宽——铰链无论在北缘还是
  // 南缘，90° 扫掠都落在此盒内）与各障碍无交叠。
  const cabinetBox = new THREE.Box3().setFromObject(cabinet);
  let minimumClearance = Infinity;
  for (const [name, obstacle] of obstacles) {
    const obstacleBox = new THREE.Box3().setFromObject(obstacle);
    assert.equal(strictBoxIntersects(cabinetBox, obstacleBox), false, `cabinet intersects ${name}`);
    minimumClearance = Math.min(minimumClearance, boxClearance(cabinetBox, obstacleBox));
  }
  assert.ok(Number.isFinite(minimumClearance) && minimumClearance > 0, 'no positive modeled clearance');
  const leaves: THREE.Object3D[] = [];
  cabinet.traverse((object) => { if (/^north-wardrobe-950-door-[0-9]$/.test(String(object.userData.part ?? ''))) leaves.push(object); });
  assert.equal(leaves.length, 3, 'cabinet must have three swing doors');
  for (const [index, leaf] of leaves.entries()) {
    const leafBox = new THREE.Box3().setFromObject(leaf);
    const leafWidth = leafBox.max.z - leafBox.min.z;
    const sweep = new THREE.Box3(
      new THREE.Vector3(cabinetBox.min.x - leafWidth, leafBox.min.y, leafBox.min.z),
      new THREE.Vector3(leafBox.max.x, leafBox.max.y, leafBox.max.z),
    );
    for (const [name, obstacle] of obstacles) {
      const obstacleBox = new THREE.Box3().setFromObject(obstacle);
      assert.equal(strictBoxIntersects(sweep, obstacleBox), false, `door ${index + 1} swing sweep intersects ${name}`);
    }
  }
});

// hinged glass door 渲染用例已随 issue #98 第三阶段 S1 删除（overlay 0 元素死类型，
// SceneBuilder 的构建分支同步退场）。

test('shared SceneBuilder splits curtain_run parts under a metadata-only parent', () => {
  const result = buildScene({
    rooms: [], walls: [], elements: [{
      type: 'curtain_run', id: 'west_curtain', points: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }], height: 2.8,
      parts: [
        { id: 'west', points: [{ x: 0, z: 0 }, { x: 4, z: 0 }], wallRefs: ['w1'] },
        { id: 'south', points: [{ x: 4, z: 0 }, { x: 4, z: 4 }], wallRefs: ['w2'] },
      ],
    }],
  });
  const parent = result.exportRoot.getObjectByName('west_curtain');
  assert.ok(parent);
  assert.equal(parent?.userData.objectId, 'west_curtain');
  assert.equal((parent as THREE.Mesh).isMesh, undefined);
  assert.deepEqual(parent?.children.map((child) => child.name), ['west_curtain:part=west', 'west_curtain:part=south']);
  assert.deepEqual(parent?.children.map((child) => child.userData.exportName), ['west_curtain:part=west', 'west_curtain:part=south']);
  assert.deepEqual(parent?.children.map((child) => [child.userData.type, child.userData.objectId, child.userData.wallId, child.userData.partId]), [
    ['curtain_run', 'west_curtain', 'w1', 'west'],
    ['curtain_run', 'west_curtain', 'w2', 'south'],
  ]);
  assert.equal(result.index.curtainRuns.get('west_curtain')?.length, 2);
  assert.equal(result.index.glassMeshes.filter((mesh) => mesh.userData.objectId.startsWith('west_curtain')).length, 2);
});

test('shared SceneBuilder registers interactive curtains separately from curtain runs', () => {
  const elements: SceneElement[] = [
    { type: 'curtain', id: 'curtain:test', room: 'room', kind: 'sheer_blackout', points: [{ x: 0, z: 0 }, { x: 4, z: 0, radius: 1 }, { x: 4, z: 4 }], height: 2.8 },
    { type: 'curtain_run', id: 'run:test', points: [{ x: 0, z: 0 }, { x: 4, z: 0, radius: 1 }, { x: 4, z: 4 }], height: 2.8 },
  ];
  const result = buildScene({ rooms: [], walls: [], elements });
  assert.equal(result.index.curtains.size, 1);
  assert.deepEqual([...result.index.curtainRuns.keys()], ['run:test']);
  const ids: string[] = [];
  result.exportRoot.traverse((object) => {
    if (object.userData.type === 'curtain') ids.push(String(object.userData.objectId));
  });
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('curtain:test:sheer:deployed'));
  assert.ok(ids.includes('curtain:test:blackout:gathered:left'));
});

test('shared SceneBuilder owns platform geometry and browser catalog delegates to it', () => {
  const result = buildScene({
    rooms: [],
    platform: { id: 'platform', name: 'Platform', x: 5, z: 0, width: 2, depth: 1.5, height: 0.3 },
    walls: [],
    elements: [],
  });
  const exportPlatforms: THREE.Object3D[] = [];
  result.exportRoot.traverse((object) => { if (object.userData.type === 'platform') exportPlatforms.push(object); });
  const viewOnlyPlatforms: THREE.Object3D[] = [];
  result.viewOnlyRoot.traverse((object) => { if (object.userData.type === 'platform') viewOnlyPlatforms.push(object); });
  assert.equal(exportPlatforms.length, 0);
  assert.equal(viewOnlyPlatforms.length, 1);
  assert.equal(viewOnlyPlatforms[0].userData.objectId, 'platform_boundary');
  assert.equal(result.index.rooms.platform.name, 'Platform');
  assert.equal(result.index.floorMeshes.filter((mesh) => mesh.userData.objectId === 'platform_boundary').length, 0);

  const houseScene = readFileSync('app/src/render/HouseScene.ts', 'utf8');
  assert.match(houseScene, /buildScene\(/);
  assert.doesNotMatch(houseScene, /decorations\.createPlatform/);
});

test('shared SceneBuilder uses rounded platform contours with stable view-only metadata', () => {
  const height = 0.3;
  const result = buildScene({
    rooms: [],
    platform: {
      id: 'rounded_platform', name: 'Rounded Platform', x: 2, z: 1, width: 4, depth: 3, height,
      points: [
        { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3, radius: 0.5, cx: 0.5, cz: 2.5 },
      ],
    },
    walls: [],
    elements: [],
  });
  const platform = result.viewOnlyRoot.getObjectByName('platform_boundary') as THREE.Mesh;
  assert.ok(platform);
  assert.equal(platform.parent, result.viewOnlyRoot);
  assert.equal(platform.userData.type, 'platform');
  assert.equal(platform.userData.roomId, 'rounded_platform');
  assert.ok(platform.geometry instanceof THREE.ExtrudeGeometry);
  platform.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(platform);
  assert.ok(Math.abs(bbox.min.y) < 1e-6);
  assert.ok(Math.abs(bbox.max.y - height) < 1e-6);
  assert.ok(bbox.min.x >= -1e-6 && bbox.max.x <= 4 + 1e-6);
  assert.ok(bbox.min.z >= -1e-6 && bbox.max.z <= 3 + 1e-6);
  const position = platform.geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    assert.ok(!(Math.abs(position.getX(i)) < 1e-6 && Math.abs(position.getY(i) + 3) < 1e-6), 'rounded platform must replace the sharp corner');
  }
  assert.equal(result.exportRoot.getObjectByName('platform_boundary'), undefined);
});

test('shared SceneBuilder keeps export and view-only roots stable for the browser contract', () => {
  const result = buildScene({
    rooms: [{ id: 'room', name: 'Room', x: 0, z: 0, width: 4, depth: 3, height: 2.8, type: 'public', boundary_count: 4 }],
    walls: [],
    elements: [{ type: 'floor_region', id: 'region', room: 'room', points: [{ x: -1, z: -1 }, { x: 1, z: -1 }, { x: 1, z: 1 }] }],
    platform: { id: 'platform', name: 'Platform', x: 3, z: 0, width: 1, depth: 1, height: 0.15 },
  });
  assert.equal(result.scene.children.map((child) => child.name).join(','), 'HOUSE_EXPORT,HOUSE_VIEW_ONLY');
  assert.equal(result.exportRoot.getObjectByName('floor:room')?.parent, result.exportRoot);
  assert.equal(result.viewOnlyRoot.getObjectByName('platform_boundary')?.parent, result.viewOnlyRoot);
  assert.equal(result.exportRoot.getObjectByName('platform_boundary'), undefined);
  assert.equal(result.viewOnlyRoot.getObjectByName('region'), undefined);
});

test('shared SceneBuilder restores HEAD default material colors and shaft semantics', () => {
  const result = buildScene({
    rooms: [
      { id: 'room', name: 'Room', x: 0, z: 0, width: 2, depth: 2, height: 2.8, type: 'public', boundary_count: 4 },
      { id: 'elevator_shaft', name: 'Shaft', x: 4, z: 0, width: 2, depth: 2, height: 2.8, type: 'service', boundary_count: 4 },
    ],
    walls: [{ id: 'wall:normal', x1: -1, z1: -1, x2: 1, z2: -1 }, { id: 'wall:elev', x1: 3, z1: -1, x2: 5, z2: -1 }],
    elements: [
      { type: 'wall', id: 'wall:normal', x1: -1, z1: -1, x2: 1, z2: -1 , thickness: 0.12, line_datum: 'centerline'},
      { type: 'wall', id: 'wall:elev', x1: 3, z1: -1, x2: 5, z2: -1 , thickness: 0.12, line_datum: 'centerline'},
    ],
  });
  const roomFloor = result.exportRoot.getObjectByName('floor:room') as THREE.Mesh;
  const ceiling = result.exportRoot.getObjectByName('ceiling:room') as THREE.Mesh;
  // 电梯井不属于套内：不生成地面/天花（HEAD 语义，俯视留空）
  assert.equal(result.exportRoot.getObjectByName('floor:elevator_shaft'), undefined);
  assert.equal(result.exportRoot.getObjectByName('ceiling:elevator_shaft'), undefined);
  assert.equal((roomFloor.material as THREE.MeshStandardMaterial).color.getHexString(), 'e8e0d5');
  assert.equal((ceiling.material as THREE.MeshStandardMaterial).color.getHexString(), 'f5f5f5');
  assert.equal(((result.exportRoot.getObjectByName('wall:normal') as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString(), 'f7f5ef');
  assert.equal(((result.exportRoot.getObjectByName('wall:elev') as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString(), '555555');
});

test('floor regions are coplanar with room floors and railings use shared transparent parts', () => {
  const result = buildScene({
    rooms: [{ id: 'room', name: 'Room', x: 0, z: 0, width: 4, depth: 4, height: 2.8, type: 'public', boundary_count: 4 }],
    walls: [],
    elements: [{
      type: 'railing_run',
      id: 'vrv_nw_railing',
      points: [
        { x: 0, z: 1 },
        { x: 0, z: 0, radius: 1, cx: 1, cz: 1 },
        { x: 2, z: 0 },
      ],
      height: 1,
    }, {
      type: 'floor_region',
      id: 'region',
      points: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }],
    }],
  });
  const roomFloor = result.exportRoot.getObjectByName('floor:room') as THREE.Mesh;
  const region = result.exportRoot.getObjectByName('region') as THREE.Mesh;
  assert.equal(roomFloor.position.y, region.position.y);
  roomFloor.updateMatrixWorld(true);
  region.updateMatrixWorld(true);
  const roomBox = new THREE.Box3().setFromObject(roomFloor);
  const regionBox = new THREE.Box3().setFromObject(region);
  assert.ok(Math.abs(roomBox.min.y - regionBox.min.y) < 1e-9);
  assert.ok(Math.abs(roomBox.max.y - regionBox.max.y) < 1e-9);
  assert.equal((roomFloor.material as THREE.MeshStandardMaterial).polygonOffset, false);
  const regionMaterial = region.material as THREE.MeshStandardMaterial;
  assert.equal(regionMaterial.polygonOffset, true);
  assert.equal(regionMaterial.polygonOffsetFactor, -1);
  assert.equal(regionMaterial.polygonOffsetUnits, -1);

  const railing = result.exportRoot.getObjectByName('vrv_nw_railing') as THREE.Group;
  assert.equal(railing.userData.type, 'railing_run');
  assert.equal(railing.userData.objectId, 'vrv_nw_railing');
  assert.equal(railing.userData.geometrySource, 'shared_railing');
  const parts: THREE.Object3D[] = [];
  railing.traverse((object) => { if (object.userData.part) parts.push(object); });
  assert.ok(parts.some((part) => part.userData.part === 'handrail'));
  assert.ok(parts.filter((part) => String(part.userData.part).startsWith('bar:')).length >= 2);
  for (const part of parts) {
    assert.equal(part.userData.materialRole, 'railing');
    assert.equal(part.userData.type, 'railing_run');
  }
  railing.updateMatrixWorld(true);
  const railingBox = new THREE.Box3().setFromObject(railing);
  assert.ok(Math.abs(railingBox.max.y - 1) < 0.02);
  assert.ok(railingBox.min.x > -0.04 && railingBox.max.x < 2.04, `unexpected railing x bounds: ${railingBox.min.x}..${railingBox.max.x}`);
  assert.ok(parts.filter((part) => (part as THREE.Mesh).geometry).every((part) => (part as THREE.Mesh).geometry!.getAttribute('position')!.count > 0));
});


test('kitchen countertop cutouts preserve the outer slab and rotate with the furnishing run', () => {
  const cutout = { kind: 'sink', id: 'sink-test', offset: [-0.4, 0] as [number, number], size: [0.7, 0.4] as [number, number] };
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [],
    furnishings: {
      kitchen: [
        { type: 'kitchen_cabinet_run', x: 0, z: 0, rotation: 0, length: 1.68, depth: 0.6, cabinetHeight: 0.86, countertopThickness: 0.03, cutouts: [cutout], support: { kind: 'floor' } },
        { type: 'kitchen_cabinet_run', x: 10.48, z: 1, rotation: 90, length: 1.4, depth: 0.6, cabinetHeight: 0.86, countertopThickness: 0.03, cutouts: [{ kind: 'cooktop', id: 'cooktop-test', offset: [-0.18, 0.02] as [number, number], size: [0.45, 0.75] as [number, number] }], support: { kind: 'floor' } },
      ],
    },
  });
  result.exportRoot.updateMatrixWorld(true);
  const countertopPieces = result.index.countertopMeshes;
  assert.ok(countertopPieces.length > 2, 'cutouts should split both countertop slabs');
  const firstRunPieces = countertopPieces.filter((mesh) => mesh.parent?.userData.objectId === 'furniture:kitchen:kitchen_cabinet_run:0');
  const firstLocalBoxes = firstRunPieces.map((mesh) => new THREE.Box3().setFromObject(mesh));
  assert.ok(firstLocalBoxes.every((box) => box.min.x >= -0.86 - 1e-6 && box.max.x <= 0.86 + 1e-6 && box.min.z >= -0.32 - 1e-6 && box.max.z <= 0.32 + 1e-6));
  assert.ok(firstLocalBoxes.every((box) => Math.abs(box.max.y - box.min.y - 0.03) < 1e-9));
  assert.ok(Math.abs(firstLocalBoxes.reduce((area, box) => area + (box.max.x - box.min.x) * (box.max.z - box.min.z), 0) - (1.72 * 0.64 - 0.7 * 0.4)) < 1e-6);
  for (const box of firstLocalBoxes) {
    const overlapWidth = Math.min(box.max.x, -0.05) - Math.max(box.min.x, -0.75);
    const overlapDepth = Math.min(box.max.z, 0.2) - Math.max(box.min.z, -0.2);
    assert.ok(overlapWidth <= 1e-6 || overlapDepth <= 1e-6, 'countertop piece overlaps the declared cutout');
  }

  const rotatedPieces = countertopPieces.filter((mesh) => mesh.parent?.position.x === 10.48);
  rotatedPieces.forEach((mesh) => mesh.updateMatrixWorld(true));
  const rotatedBox = rotatedPieces.reduce((box, mesh) => box.union(new THREE.Box3().setFromObject(mesh)), new THREE.Box3());
  assert.ok(Math.abs(rotatedBox.min.x - (10.48 - 0.32)) < 1e-6 && Math.abs(rotatedBox.max.x - (10.48 + 0.32)) < 1e-6);
  assert.ok(Math.abs(rotatedBox.min.z - (1 - 0.72)) < 1e-6 && Math.abs(rotatedBox.max.z - (1 + 0.72)) < 1e-6);
  assert.ok(rotatedPieces.every((mesh) => mesh.userData.surface === 'countertop' && mesh.userData.materialRole === 'countertop' && typeof mesh.userData.part === 'string'));
});

test('kitchen north high window glass stops at CW2575; bay and bay tile run full length to the east wall', () => {
  const layout = resolveLayout(load(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as VertexLayoutYaml);
  const elements = mergeSceneElements(layout.walls, parseOverlayFiles());
  const result = buildScene({ rooms: layout.rooms, walls: layout.walls, elements, furnishings: {},
    pointWalls: buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: {} }).pointWalls,
    plumbing: load(readFileSync('config/plumbing.yaml', 'utf8')) as any, });
  result.scene.updateMatrixWorld(true);
  const matches: THREE.Object3D[] = [];
  result.scene.traverse((object) => {
    const id = object.userData?.objectId;
    if (id === 'win_kitchen_north' || id === 'kitchen_north_bay' || id === 'silltile_kitchen_north_bay_front' || id === 'silltile_kitchen_north_bay_underside') matches.push(object);
  });
  const glass = matches.find((object) => object.userData.windowPart === 'glass');
  assert.ok(glass, 'CW2575 高窗玻璃必须在场');
  const glassBox = new THREE.Box3().setFromObject(glass);
  assert.ok(Math.abs(glassBox.min.x - 7.5405) < 1e-6 && Math.abs(glassBox.max.x - 10.0355) < 1e-6); // 2026-12-19 A1 窗洞东移 100 对齐 DXF 窗框带
  assert.ok(Math.abs(glassBox.min.y - 2.241) < 1e-6 && Math.abs(glassBox.max.y - 2.861) < 1e-6);
  for (const id of ['kitchen_north_bay', 'silltile_kitchen_north_bay_front', 'silltile_kitchen_north_bay_underside']) {
    const object = matches.find((candidate) => candidate.userData.objectId === id);
    assert.ok(object, `${id} 必须在场`);
    const box = new THREE.Box3().setFromObject(object);
    assert.ok(Math.abs(box.min.x - 7.4005) < 1e-6 && Math.abs(box.max.x - 10.8655) < 1e-6, `${id} 须通长到东墙室内面（2026-12-16 业主裁定）}`);
  }
  const front = matches.find((object) => object.userData.objectId === 'silltile_kitchen_north_bay_front');
  assert.deepEqual(front?.userData.along?.map((v: number) => +v.toFixed(6)), [0, 3.465]);
});

test('kitchen countertop bridge is countertop-only and closes the dishwasher gap', () => {
  const result = buildScene({
    rooms: [],
    walls: [],
    elements: [],
    furnishings: {
      kitchen: [
        { type: 'kitchen_cabinet_run', x: 7.86, z: 0.32, rotation: 0, length: 1.28, depth: 0.60, cabinetHeight: 0.86, countertopThickness: 0.03, support: { kind: 'floor' } },
        { type: 'kitchen_countertop_bridge', x: 8.80, z: 0.32, rotation: 0, length: 0.60, depth: 0.60, countertopThickness: 0.03, support: { kind: 'furniture', host: ['kitchen.cabinet_run_north_west', 'kitchen.cabinet_run_north_east'], surface: 0.86 } },
        { type: 'kitchen_cabinet_run', x: 9.94, z: 0.32, rotation: 0, length: 1.68, depth: 0.60, cabinetHeight: 0.86, countertopThickness: 0.03, support: { kind: 'floor' } },
      ],
    },
  });
  result.exportRoot.updateMatrixWorld(true);
  const bridge = result.exportRoot.getObjectByName('furniture:kitchen:kitchen_countertop_bridge:1');
  assert.ok(bridge);
  assert.equal(bridge.parent, result.exportRoot);
  const bridgeMeshes: THREE.Mesh[] = [];
  bridge.traverse((object) => { if (object instanceof THREE.Mesh) bridgeMeshes.push(object); });
  assert.equal(bridgeMeshes.length, 1, 'bridge must contain only one countertop mesh');
  const mesh = bridgeMeshes[0];
  assert.equal(mesh.userData.part, 'countertop-bridge');
  assert.equal(mesh.userData.materialRole, 'countertop');
  assert.equal(mesh.userData.surface, 'countertop');
  const box = new THREE.Box3().setFromObject(bridge);
  assert.ok(Math.abs(box.min.x - 8.50) < 1e-6 && Math.abs(box.max.x - 9.10) < 1e-6);
  assert.ok(Math.abs(box.min.z - 0.02) < 1e-6 && Math.abs(box.max.z - 0.62) < 1e-6);
  assert.ok(Math.abs(box.min.y - 0.86) < 1e-6 && Math.abs(box.max.y - 0.89) < 1e-6);

  const countertopMeshes = result.index.countertopMeshes;
  assert.ok(countertopMeshes.some((candidate) => candidate.parent?.userData.objectId === 'furniture:kitchen:kitchen_cabinet_run:0' && new THREE.Box3().setFromObject(candidate).max.x >= 8.50 - 1e-6));
  assert.ok(countertopMeshes.some((candidate) => candidate.parent?.userData.objectId === 'furniture:kitchen:kitchen_cabinet_run:2' && new THREE.Box3().setFromObject(candidate).min.x <= 9.10 + 1e-6));
  assert.match(mesh.name, /^furniture:kitchen:[0-9a-f]{6}:part=countertop-bridge:role=countertop$/);
});

test('shared render builders do not depend on browser globals', () => {
  for (const file of ['SceneBuilder.ts', 'InfrastructureBuilder.ts', 'layout-bounds.ts', 'CeilingZoneBuilder.ts']) {
    const source = readFileSync(`shared/render/${file}`, 'utf8');
    assert.doesNotMatch(source, /\b(?:window|document|HTMLCanvasElement|fetch)\b\s*(?:[.\[]|\()/);
  }
});

test('multi-panel sliding door builds clear-glass panels from shared wall-face geometry and refreshes open/closed', () => {
  const walls = [
    { id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, thickness: 0.12, line_datum: 'centerline' as const },
    { id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, thickness: 0.215, line_datum: 'centerline' as const },
    { id: 'w_balc_south', x1: 5.8005, z1: 1.3575, x2: 7.4005, z2: 1.3575, thickness: 0.255, line_datum: 'centerline' as const },
  ];
  const door: SceneElement = {
    type: 'multi_panel_sliding_door_run', id: 'multi_panel_sliding_door_gbath', room: 'guest_bath',
    line_anchor: { wall: 'w_gbath_east', wall_side: 'west', along: 0.9925 },
    start_wall: { wall: 'w_gbath_west', wall_side: 'east' },
    end_wall: { wall: 'w_gbath_east', wall_side: 'west' },
    panels: 3, height: 2.10, leaf_bottom_gap: 0.005, open: true, stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
    wet_floor_step: {
      height: 0.03, bevel_width: 0.01, north_wall: 'w_balc_south', north_wall_side: 'south',
      plumbing_point_ids: ['drain_gbath_shower'],
    },
  };
  const rooms = [{
    id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74,
    height: 2.8, type: 'private' as const, boundary_count: 4,
  }];
  const glass = new THREE.MeshStandardMaterial({ color: 0xdff4ff });
  const result = buildScene({
    rooms, walls, elements: [door],
    plumbing: [{ id: 'drain_gbath_shower', room: 'guest_bath', type: 'drain', absolute: true, x: 6.30, z: 2.00, height: 0.02, drain_dn: 50 }],
    options: { materialProvider: { multiPanelSlidingDoorGlass: () => glass } },
  });
  assert.equal(result.index.multiPanelSlidingDoorGroups.size, 1);
  assert.equal(result.index.multiPanelSlidingDoorGeometries.size, 1);
  assert.equal(result.index.glassMeshes.length, 3);
  assert.ok(result.index.glassMeshes.every((mesh) => mesh.userData.type === 'multi_panel_sliding_door_run' && mesh.userData.glass === true && mesh.material === glass));
  assert.equal(collectPenetrationObjects(result, []).glass.filter((entry) => entry.type === 'multi_panel_sliding_door_run').length, 3);
  const group = result.index.multiPanelSlidingDoorGroups.get(door.id)!;
  assert.equal(group.userData.noBatch, true);
  const openPaneXs = result.index.glassMeshes.map((mesh) => mesh.parent!.position.x);
  assert.ok(openPaneXs.every((x) => Math.abs(x - 7.046733333333333) < 1e-9));

  refreshMultiPanelSlidingDoorGroup(result.exportRoot, group, { ...door, open: false }, walls, rooms, FLOOR_Y, { multiPanelSlidingDoorGlass: () => glass });
  const closedPanes: THREE.Mesh[] = [];
  group.traverse((object) => { if (object instanceof THREE.Mesh && object.userData.glass === true) closedPanes.push(object); });
  assert.deepEqual(closedPanes.map((mesh) => Number(mesh.parent!.position.x.toFixed(6))), [6.061667, 6.5542, 7.046733]);

  // 刷新必须保留台阶上下文，不能回退到无台阶的旧门高；台阶仍归宿主裸 id。
  result.exportRoot.updateMatrixWorld(true);
  const refreshedStep = group.getObjectByName(`multi_panel_sliding_door:${door.id}:wet-floor-step`) as THREE.Mesh;
  assert.ok(refreshedStep);
  assert.equal(refreshedStep.userData.objectId, door.id);
  const refreshedStepBounds = new THREE.Box3().setFromObject(refreshedStep);
  assert.ok(Math.abs(refreshedStepBounds.min.y - FLOOR_Y) < 1e-6);
  assert.ok(Math.abs(refreshedStepBounds.max.y - 0.035) < 1e-6);
  const closedBottom = group.getObjectByName(`multi_panel_sliding_door:${door.id}:bar:0:-1`) as THREE.Mesh;
  const closedBottomBounds = new THREE.Box3().setFromObject(closedBottom);
  assert.ok(Math.abs(closedBottomBounds.min.y - 0.040) < 1e-6);
  assert.equal(group.userData.multiPanelSlidingDoorVertical.leafTop, 2.140);
});
